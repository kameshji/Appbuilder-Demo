/**
 * The PA Studio assistant redesign, the parts without a database: chat titles, thinking taken out of answers, effort,
 * feedback checks, the web tools (search, read, open; only public addresses), the local model check and PA Studio AI's
 * plain errors. No network: every fetch and every command is the test's own.
 */
import { describe, expect, it } from 'vitest'
import { HttpError } from '../contracts.ts'
import { ProviderError, splitThinking } from './provider.ts'
import { DEFAULTS } from './settings.ts'
import { LOW_MAX_STEPS, withEffort, type LogEntry } from './run.ts'
import { chatTitle, titleFromText } from './title.ts'
import { checkFeedback } from './feedback.ts'
import { decodeEntities, htmlToText, parseSearch, readPage, webAddress, webGet, webSearch, MAX_REDIRECTS, READ_MAX } from './web.ts'
import { checkDevice, findLocalServers, gpus, verdictOf } from './local.ts'
import { plain } from './relay.ts'
import { receiptFor } from '../../../src/platform/assistant-ui.ts'

const at = '2026-12-05T10:00:00.000Z'
const user = (text: string): LogEntry => ({ kind: 'user', text, at })
const said = (text: string): LogEntry => ({ kind: 'assistant', text, at, model: 'm', tier: 'small' })

describe('chat titles from the first exchange', () => {
  it('greetings and polite openings go; a few words stay, starting with a capital', () => {
    expect(titleFromText('can you please list my open tasks for this week?')).toBe('List my open tasks for this week')
    expect(titleFromText('Hi! I would like to plan a trip to Goa in March with the family and friends')).toBe('Plan a trip to Goa in March')
    expect(titleFromText('  Say hello  ')).toBe('Say hello')
    expect(titleFromText('hello')).toBe('')
    expect(titleFromText('What is GST? And how do I file it?')).toBe('What is GST')
    expect(titleFromText('x'.repeat(200)).length).toBeLessThanOrEqual(48)
  })
  it('a greeting alone: what was done or said first names the chat; nothing at all: "New chat"', () => {
    expect(chatTitle([user('hi'), said('Hello! How can I help with your tasks today?')])).toBe('How can I help with your tasks')
    expect(chatTitle([user('ok'), { kind: 'tool', callId: 'c', name: 'create_task', title: 'Create a task', class: 'write', args: '{}', decision: 'approved', outcome: 'ok', note: '', at, link: { title: 'Task: Call the bank', href: '#u-tasks' } }])).toBe('Task: Call the bank')
    expect(chatTitle([user('Weekly review of my notes'), said('Sure.')])).toBe('Weekly review of my notes')
    expect(chatTitle([])).toBe('New chat')
  })
})

describe('thinking is taken out of the answer', () => {
  it('<think> blocks, an answer cut while thinking, and a lone closing tag', () => {
    expect(splitThinking('<think>The person wants a list.</think>\nHere it is.')).toEqual({ text: 'Here it is.', thinking: 'The person wants a list.' })
    expect(splitThinking('Answer <think>still going')).toEqual({ text: 'Answer', thinking: 'still going' })
    expect(splitThinking('first I check </think> Done.')).toEqual({ text: 'Done.', thinking: 'first I check' })
    expect(splitThinking('Plain answer.')).toEqual({ text: 'Plain answer.', thinking: '' })
  })
})

describe('effort', () => {
  it('low: fewer steps and shorter answers; balanced: as set; high: longer answers, never above the limits', () => {
    const low = withEffort(DEFAULTS, 'low')
    expect(low.budgets.maxSteps).toBe(Math.min(DEFAULTS.budgets.maxSteps, LOW_MAX_STEPS))
    expect(low.budgets.answerTokens).toBe(DEFAULTS.budgets.answerTokens / 2)
    expect(withEffort(DEFAULTS, 'balanced')).toBe(DEFAULTS)
    expect(withEffort(DEFAULTS, undefined)).toBe(DEFAULTS)
    const high = withEffort(DEFAULTS, 'high')
    expect(high.budgets.answerTokens).toBe(DEFAULTS.budgets.answerTokens * 1.5)
    expect(high.budgets.maxSteps).toBe(DEFAULTS.budgets.maxSteps)
    expect(high.budgets.requestTokens).toBe(DEFAULTS.budgets.requestTokens)
  })
})

describe('feedback on an answer', () => {
  const log: LogEntry[] = [user('hi'), said('Hello.'), { kind: 'ask', callId: 'a', element: { kind: 'choice', question: 'Which day?', options: ['Mon', 'Tue'], multiple: false }, answer: null, at }]
  it('a like, a dislike with both answers, a question of the assistant; "none" takes it back', () => {
    expect(checkFeedback({ index: 1, kind: 'like', expected: 'ignored' }, log)).toEqual({ index: 1, kind: 'like', expected: '', got: '', message: 'Hello.' })
    expect(checkFeedback({ index: 1, kind: 'dislike', expected: ' A list ', got: 'A greeting' }, log)).toMatchObject({ kind: 'dislike', expected: 'A list', got: 'A greeting' })
    expect(checkFeedback({ index: 2, kind: 'dislike' }, log)).toMatchObject({ message: 'Which day?', expected: '', got: '' })
    expect(checkFeedback({ index: 2, kind: 'none' }, log).kind).toBe('none')
  })
  it('refused: the person\'s own message, a number outside the chat, another kind, a text too long', () => {
    for (const b of [{ index: 0, kind: 'like' }, { index: 3, kind: 'like' }, { index: -1, kind: 'like' }, { index: 1.5, kind: 'like' }, { index: 1, kind: 'love' }, { index: 1, kind: 'dislike', got: 'x'.repeat(2001) }, { index: 1, kind: 'dislike', expected: 5 }]) {
      expect(() => checkFeedback(b as Record<string, unknown>, log), JSON.stringify(b).slice(0, 60)).toThrow(HttpError)
    }
  })
})

/* ------------------------------------------------------------------ the web */

const page = (body: string, o: { status?: number; type?: string; location?: string } = {}) => new Response(body, { status: o.status ?? 200, headers: { 'content-type': o.type ?? 'text/html; charset=utf-8', ...(o.location ? { location: o.location } : {}) } })
const SEARCH_HTML = `<html><body>
<div class="result"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fgst&amp;rut=x">GST <b>rates</b> 2026</a>
<a class="result__snippet" href="#">The current GST &amp; cess rates.</a></div>
<div class="result"><a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad=1">An ad</a></div>
<div class="result"><a class="result__a" href="https://gov.example.in/file">How to file</a><a class="result__snippet">Step by step.</a></div>
</body></html>`
const publicDns = async () => ['93.184.216.34']

describe('the web tools: search, read, open; only public pages', () => {
  it('search results: unwrapped addresses, no ads, entities decoded', async () => {
    expect(parseSearch(SEARCH_HTML)).toEqual([
      { title: 'GST rates 2026', url: 'https://example.com/gst', snippet: 'The current GST & cess rates.' },
      { title: 'How to file', url: 'https://gov.example.in/file', snippet: 'Step by step.' },
    ])
    const urls: string[] = []
    const hits = await webSearch('  gst   rates ', { fetchImpl: (async (u: string) => { urls.push(u); return page(SEARCH_HTML) }) as typeof fetch, lookup: publicDns })
    expect(hits).toHaveLength(2)
    expect(urls).toEqual(['https://html.duckduckgo.com/html/?q=gst+rates'])
    await expect(webSearch('   ')).rejects.toThrow(/words to search/)
  })
  it('a page as text: no scripts, styles or menus; the title; cut at the limit', async () => {
    const html = `<html><head><title>Tea &amp; Co</title><style>p{}</style></head><body><nav>Menu</nav><h1>Green tea</h1><p>Brew at 80&deg;C.<br>Wait 2 minutes.</p><script>alert(1)</script><ul><li>Cups</li></ul><footer>Copyright</footer></body></html>`
    expect(htmlToText(html)).toEqual({ title: 'Tea & Co', text: 'Green tea\nBrew at 80°C.\nWait 2 minutes.\n- Cups' })
    expect(decodeEntities('&#39;a&#x27; &lt;b&gt; &unknown;')).toBe(`'a' <b> &unknown;`)
    const long = await readPage('example.com/long', { fetchImpl: (async () => page(`<p>${'word '.repeat(3000)}</p>`)) as typeof fetch, lookup: publicDns })
    expect(long.url).toBe('https://example.com/long')
    expect(long.text.length).toBe(READ_MAX)
    expect(long.cut).toBe(true)
  })
  it('only public pages: not this computer, the home network, other schemes, or a name that points inside', async () => {
    for (const a of ['http://localhost:5174/', 'http://127.0.0.1/', 'http://192.168.1.10/', 'http://[::1]/', 'http://169.254.169.254/latest', 'file:///c:/x', 'ftp://example.com', 'http://router/', 'http://nas.local/', 'https://user:pw@example.com/']) {
      expect('problem' in webAddress(a), a).toBe(true)
    }
    expect('url' in webAddress('https://example.com/a?b=1')).toBe(true)
    let fetched = 0
    const f = (async () => { fetched++; return page('x') }) as unknown as typeof fetch
    await expect(readPage('https://inside.example.com/', { fetchImpl: f, lookup: async () => ['10.0.0.5'] })).rejects.toThrow(/Only public web pages/)
    await expect(readPage('https://mixed.example.com/', { fetchImpl: f, lookup: async () => ['93.184.216.34', '127.0.0.1'] })).rejects.toThrow(/Only public web pages/)
    expect(fetched).toBe(0)
  })
  it('redirects are checked one by one; a redirect inside is refused; too many redirects end it; a non-text answer is refused', async () => {
    const hops: string[] = []
    const f = (async (u: string) => {
      hops.push(u)
      if (u.endsWith('/a')) return page('', { status: 302, location: '/b' })
      if (u.endsWith('/b')) return page('<p>B</p>')
      if (u.endsWith('/in')) return page('', { status: 301, location: 'http://127.0.0.1:5433/' })
      if (u.endsWith('/pdf')) return page('%PDF', { type: 'application/pdf' })
      return page('', { status: 302, location: u + 'x' })
    }) as unknown as typeof fetch
    expect((await webGet(new URL('https://example.com/a'), { fetchImpl: f, lookup: publicDns })).url).toBe('https://example.com/b')
    await expect(webGet(new URL('https://example.com/in'), { fetchImpl: f, lookup: publicDns })).rejects.toThrow(/Only public web pages/)
    expect(hops).not.toContain('http://127.0.0.1:5433/')
    hops.length = 0
    await expect(webGet(new URL('https://example.com/loop'), { fetchImpl: f, lookup: publicDns })).rejects.toThrow(/too many redirects/)
    expect(hops).toHaveLength(MAX_REDIRECTS + 1)
    await expect(readPage('https://example.com/pdf', { fetchImpl: f, lookup: publicDns })).rejects.toThrow(/not a page of text/)
  })
  it('a page opened in the browser gets a chip to it; nothing else that only reads does', () => {
    expect(receiptFor('open_web_page', { opened: 'https://example.com/x', host: 'example.com' })).toEqual({ title: 'Web page: example.com', href: 'https://example.com/x' })
    expect(receiptFor('open_web_page', { opened: 'javascript:alert(1)' })).toBeNull()
    expect(receiptFor('web_search', { results: [] })).toBeNull()
  })
})

/* ------------------------------------------------------------------ local models */

describe('local models: the device and the local apps', () => {
  it('the verdict from memory and graphics memory', () => {
    expect(verdictOf(16, [{ name: 'RTX 4060', memoryMB: 8192 }], false).verdict).toBe('good')
    expect(verdictOf(16, [], true).verdict).toBe('good')
    expect(verdictOf(16, [], false).verdict).toBe('ok')
    expect(verdictOf(8, [{ name: 'GTX 1650', memoryMB: 4096 }], false).verdict).toBe('ok')
    expect(verdictOf(8, [], false).verdict).toBe('slow')
    expect(verdictOf(4, [], false)).toMatchObject({ verdict: 'no', say: expect.stringMatching(/too little memory/) })
  })
  it('graphics cards: nvidia-smi first; else what Windows lists (not the basic display driver)', async () => {
    const nvidia = await gpus({ run: async (cmd) => (cmd === 'nvidia-smi' ? 'NVIDIA GeForce RTX 3060, 12288\n' : '') })
    expect(nvidia).toEqual([{ name: 'NVIDIA GeForce RTX 3060', memoryMB: 12288 }])
    const win = await gpus({ platform: 'win32', run: async (cmd) => { if (cmd === 'nvidia-smi') throw new Error('not found'); return 'Intel(R) UHD Graphics|1073741824\r\nMicrosoft Basic Display Adapter|0\r\n' } })
    expect(win).toEqual([{ name: 'Intel(R) UHD Graphics', memoryMB: 1024 }])
    expect(await gpus({ platform: 'linux', run: async () => { throw new Error('no') } })).toEqual([])
    const d = await checkDevice({ run: async () => { throw new Error('no') }, platform: 'linux', totalmem: () => 17179869184, cpus: () => 8 })
    expect(d).toMatchObject({ memoryGB: 16, cpus: 8, gpus: [], verdict: 'ok' })
  })
  it('local apps on their usual ports of 127.0.0.1 only, with their models; nothing else answers', async () => {
    const asked: string[] = []
    const f = (async (u: string) => {
      asked.push(u)
      if (u === 'http://127.0.0.1:11434/api/tags') return Response.json({ models: [{ name: 'llama3.2:3b' }, { name: 'qwen3:4b' }] })
      if (u === 'http://127.0.0.1:1234/v1/models') return Response.json({ data: [{ id: 'google/gemma-3-4b' }] })
      if (u === 'http://127.0.0.1:8080/v1/models') return Response.json({ data: [{ id: 'model.gguf', owned_by: 'llamacpp' }] })
      if (u === 'http://127.0.0.1:8000/v1/models') return new Response('<html>not a model server</html>', { status: 200 })
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    expect(await findLocalServers({ fetchImpl: f })).toEqual([
      { app: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', models: ['llama3.2:3b', 'qwen3:4b'] },
      { app: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1', models: ['google/gemma-3-4b'] },
      { app: 'llama.cpp server', baseUrl: 'http://127.0.0.1:8080/v1', models: ['model.gguf'] },
    ])
    expect(asked.every((u) => u.startsWith('http://127.0.0.1:'))).toBe(true)
    expect(asked.some((u) => /:(5174|5433)\//.test(u))).toBe(false)
  })
})

describe('PA Studio AI: what the person reads when it fails', () => {
  it('no address, host or model name; the status and the time-out stay', () => {
    const e = plain(new ProviderError('The model provider at kameshji.com cannot be reached. Is it running?', 0))
    expect(e.message).toBe('PA Studio AI cannot be reached. Check the internet connection.')
    expect(plain(new ProviderError('The model did not answer in time.', 0, true))).toMatchObject({ timeout: true, message: expect.stringMatching(/in time/) })
    expect(plain(new ProviderError('The model provider answered 429: client pa-studio over quota', 429)).message).toBe('PA Studio AI is busy. Try again in a moment.')
    expect(plain(new ProviderError('The model provider answered 401: bad key', 401)).message).toBe('PA Studio AI is not set up on this device.')
    for (const m of [plain(new Error('x')).message, plain(new ProviderError('answered 500: openrouter/nemotron failed', 500)).message]) expect(m).not.toMatch(/kameshji|relay|openrouter|nemotron|haiku/i)
  })
})
