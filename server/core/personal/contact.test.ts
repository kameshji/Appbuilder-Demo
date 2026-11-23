/**
 * The program's side of feedback and support (contact.ts): what it checks, what it hands to the licence server (and
 * nothing more), and how the answers come back. The licence server is played by a fake fetch; its own side is
 * server/core/cloud/contact.php.test.ts.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('./edition.ts', () => ({ personalFor: () => ({ personal: true, edition: 'hero' }) }))
const { contactRoutes, contactUrl } = await import('./contact.ts')

type Handler = (ctx: { body: unknown }) => Promise<unknown>
function setup(env: NodeJS.ProcessEnv, answer: (body: URLSearchParams) => unknown) {
  const routes = new Map<string, { h: Handler; opts: unknown }>()
  const router = { add: (m: string, p: string, h: Handler, opts: unknown) => routes.set(`${m} ${p}`, { h, opts }) }
  const sent: { url: string; body: URLSearchParams }[] = []
  const fakeFetch = (async (url: string, init: { body: URLSearchParams }) => {
    sent.push({ url, body: init.body })
    const a = answer(init.body)
    if (a instanceof Error) throw a
    return { json: async () => a }
  }) as unknown as typeof fetch
  contactRoutes(router as never, {} as never, { env, fetch: fakeFetch })
  const route = routes.get('POST /personal/contact')!
  return { sent, route, call: (body: unknown) => route.h({ body }) }
}
const env = { APPBUILDER_LICENCE_URL: 'https://cloud.example.com/' }
const refusal = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return e as { status: number; message: string } } }

describe('feedback and support from the program', () => {
  it('the licence server address: https only (or this computer, for tests)', () => {
    expect(contactUrl({ APPBUILDER_LICENCE_URL: 'https://cloud.example.com/api' })).toBe('https://cloud.example.com/contact')
    expect(contactUrl({ APPBUILDER_LICENCE_URL: 'http://127.0.0.1:9000' })).toBe('http://127.0.0.1:9000/contact')
    expect(contactUrl({ APPBUILDER_LICENCE_URL: 'http://cloud.example.com' })).toBeNull()
    expect(contactUrl({})).toBeNull()
  })

  it('hands over only what the person wrote, with the version and edition; any signed-in page may send', async () => {
    const t = setup(env, () => ({ state: 'sent', message: 'Thank you.' }))
    expect(t.route.opts).toEqual({ auth: 'user', noEnvironment: true })
    expect(await t.call({ kind: 'support', topic: 'phone', email: 'a@example.com', message: '  It does not connect.  ', rating: 9, secret: 'x' })).toEqual({ state: 'sent', message: 'Thank you.' })
    expect(t.sent[0]!.url).toBe('https://cloud.example.com/contact')
    expect(Object.fromEntries(t.sent[0]!.body)).toEqual({ kind: 'support', message: 'It does not connect.', email: 'a@example.com', via: 'app', from: 'app', topic: 'phone', rating: '', version: 'development', edition: 'hero' })
  })

  it('refuses before sending: no kind, no message, too long, support without an address, no licence server', async () => {
    const t = setup(env, () => ({ state: 'sent', message: '' }))
    expect((await refusal(t.call({ kind: 'praise', message: 'hi' })))?.status).toBe(422)
    expect((await refusal(t.call({ kind: 'feedback', message: ' ' })))?.message).toContain('write a message')
    expect((await refusal(t.call({ kind: 'feedback', message: 'x'.repeat(4001) })))?.message).toContain('under 4000')
    expect((await refusal(t.call({ kind: 'support', message: 'help' })))?.message).toContain('so we can answer')
    expect(t.sent).toHaveLength(0)
    const none = setup({}, () => ({ state: 'sent' }))
    expect((await refusal(none.call({ kind: 'feedback', message: 'hi' })))?.status).toBe(503)
  })

  it("the licence server's refusals and an unreachable server come back as messages to show", async () => {
    expect(await refusal(setup(env, () => ({ state: 'invalid', message: 'Please give a valid e-mail address.' })).call({ kind: 'feedback', email: 'x@y', message: 'hi' }))).toMatchObject({ status: 422, message: 'Please give a valid e-mail address.' })
    expect((await refusal(setup(env, () => ({ state: 'wait', message: 'Too many.' })).call({ kind: 'feedback', message: 'hi' })))?.status).toBe(429)
    expect((await refusal(setup(env, () => new Error('offline')).call({ kind: 'feedback', message: 'hi' })))).toMatchObject({ status: 503, message: expect.stringContaining('could not be reached') })
  })
})
