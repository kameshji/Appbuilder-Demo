/** skill pack 1 against PostgreSQL: who owes and who went quiet (the sample business), the inbox read by the assistant, and a report saved as a skill */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PG_URL } from '../testdb.ts'
import type { KernelHarness } from '../kernel-testkit.ts'
import { setQuiet } from '../util.ts'
import { startPersonalHarness, type PersonalHarness } from '../personal/testkit.ts'
import { runInEnvironment } from '../env-context.ts'
import { toolByName, type ToolContext } from './tools.ts'
import { allSkills, deleteSkill } from './skills.ts'
import { DEFAULTS } from './settings.ts'

setQuiet(true)

describe.skipIf(!PG_URL)('skill pack 1 (PostgreSQL)', () => {
  let p: PersonalHarness
  let h: KernelHarness
  let c: ToolContext
  const inEnv = <T>(f: () => Promise<T>) => runInEnvironment('default', f)
  const run = async (name: string, args: Record<string, unknown>) => inEnv(() => toolByName(name)!.run(c, args)) as Promise<any>
  beforeAll(async () => {
    p = await startPersonalHarness('skp1', 'free'); h = p.h
    c = { services: h.app.services, db: h.app.services.state.db!, user: { user: { id: 'u_owner' } } } as unknown as ToolContext
  }, 120_000)
  afterAll(async () => { await p?.close() }, 120_000)

  it('overdue and lapsed customers from the sample business', async () => {
    expect((await h.admin.post('/business/sample', {})).status).toBe(200)
    const o = await run('find_in_business', { what: 'overdue' })
    expect(o.items.length).toBeGreaterThan(0)
    expect(o.items.map((x: any) => x.name)).toEqual(expect.arrayContaining(['Ravi Kumar', 'Anil Joshi']))
    expect(o.items[0]).toMatchObject({ owes: expect.stringMatching(/^₹/), days_waiting: expect.any(Number), usually_pays: expect.stringMatching(/% of what was billed$/) })
    for (let i = 1; i < o.items.length; i++) expect(o.items[i - 1].days_waiting).toBeGreaterThanOrEqual(o.items[i].days_waiting)
    const all = await run('find_in_business', { what: 'lapsed', days: 7 })
    expect(all.quiet_for_at_least_days).toBe(7)
    for (const x of all.items) expect(x.days_quiet).toBeGreaterThanOrEqual(7)
    expect((await run('find_in_business', { what: 'lapsed', days: 730 })).items).toEqual([])
    expect((await run('find_in_business', { what: 'customers' })).items[0]).toHaveProperty('last_bill')
  })

  it('the inbox: listed newest first with categories, unread only, by a word; one mail read without the quoted part', async () => {
    await expect(run('list_mail', {})).rejects.toThrow(/No mail account/)
    await h.q(`INSERT INTO env_default.ab_mail_accounts (id, label, email, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username)
      VALUES ('acc1', 'Shop', 'shop@example.test', 'imap.example.test', 993, 'tls', 'smtp.example.test', 465, 'tls', 'shop@example.test')`)
    const msg = (id: string, uid: number, from: string, subject: string, hoursAgo: number, seen: boolean, body: string) => h.q(
      `INSERT INTO env_default.ab_mail_messages (id, account_id, role, uid_validity, uid, subject, from_name, from_addr, to_list, sent_on, seen, snippet, body_state, body_text, thread_key)
       VALUES ($1, 'acc1', 'inbox', 1, $2, $3, $4, $5, '[{"name":"","address":"shop@example.test"}]', now() - make_interval(hours => $6::int), $7, $8, 'full', $9, $1)`,
      [id, uid, subject, from, `${from.toLowerCase()}@example.test`, hoursAgo, seen, body.slice(0, 80), body])
    await msg('m1', 1, 'Ravi', 'Bill for December?', 2, false, 'Please send my bill for December.\n\nOn Mon, Shop wrote:\n> your order is ready')
    await msg('m2', 2, 'Offers', 'Big sale today', 5, true, 'Buy now')
    await msg('m3', 3, 'Old', 'Last month', 24 * 40, false, 'old mail')
    await h.q(`INSERT INTO env_default.ab_mail_thread_categories (thread_key, category_id) VALUES ('m1', 'mcat_lead')`)
    const l = await run('list_mail', {})
    expect(l.items.map((x: any) => x.id)).toEqual(['m1', 'm2'])
    expect(l.items[0]).toMatchObject({ from: 'Ravi <ravi@example.test>', unread: true, categories: 'Lead' })
    expect(l.unread_in_inbox).toBe(2)
    expect((await run('list_mail', { unread_only: true })).items.map((x: any) => x.id)).toEqual(['m1'])
    expect((await run('list_mail', { find: 'sale' })).items.map((x: any) => x.id)).toEqual(['m2'])
    expect((await run('list_mail', { days: 60 })).items.map((x: any) => x.id)).toEqual(['m1', 'm2', 'm3'])
    const r = await run('read_mail', { id: 'm1' })
    expect(r).toMatchObject({ subject: 'Bill for December?', reply_to: 'ravi@example.test', to: 'shop@example.test' })
    expect(r.text).toContain('Please send my bill')
    expect(r.text).not.toContain('your order is ready')
    await expect(run('read_mail', { id: 'nope' })).rejects.toThrow(/no e-mail with the id/)
  })

  it('a report saved as a skill: shown first, then saved, and its undo plan deletes it', async () => {
    const args = { name: 'Weekly sales report', description: 'Use when the person asks for the weekly sales report.', instructions: 'Call business_summary for the last 7 days and list sales, money in and the best customers.', tools: ['business_summary'] }
    const pv = await inEnv(() => toolByName('save_skill')!.preview!(c, args))
    expect(String(pv)).toMatch(/^Save the skill "Weekly sales report"/)
    await expect(inEnv(() => toolByName('save_skill')!.preview!(c, { ...args, tools: ['no_such_tool'] }))).rejects.toThrow(/no tool called no_such_tool/)
    await expect(inEnv(() => toolByName('save_skill')!.preview!(c, { ...args, name: 'Weekly brief' }))).rejects.toThrow(/built-in skill/)
    const s = await run('save_skill', args)
    expect(s._undo).toEqual({ op: 'skill', table: '', id: s.id })
    const names = async () => (await inEnv(() => allSkills(c.db, DEFAULTS))).filter((x) => !x.builtin).map((x) => x.name)
    expect(await names()).toEqual(['Weekly sales report'])
    await expect(run('save_skill', args)).rejects.toThrow(/already have a skill/)
    await inEnv(() => deleteSkill(c.db, s.id))
    expect(await names()).toEqual([])
  })
})
