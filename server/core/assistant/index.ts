/**
 * The assistant of Appbuilder Personal (docs/plan/personal-spec.md section 7, package P6; docs/dev/personal.md).
 * A chat that works with the person's tables, tasks, notes, clipboard and community messages through tools (tools.ts;
 * the inventory: docs/plan/personal-assistant-tools.md), and proactive notices in the bell (notices.ts), on a model of the person's
 * choice: Ollama on this device, or their own key for an OpenAI-compatible service. Nothing is sent anywhere but to
 * that provider. Parts: settings.ts (what can be configured, kept across updates), provider.ts (the model client),
 * run.ts (the loop and its rules), tools.ts, skills.ts, rag.ts (the knowledge index).
 *
 *   GET    /api/v1/assistant                      settings, tools, skills, today's usage, the knowledge index
 *   PUT    /api/v1/assistant/settings             a change of some settings (settings.ts applyChange)
 *   POST   /api/v1/assistant/models               asks the provider for its models (tests the address and the key)
 *   POST   /api/v1/assistant/skills               a skill of the person's own; PUT and DELETE /assistant/skills/:id
 *   POST   /api/v1/assistant/knowledge/rebuild    brings the knowledge index up to date now
 *   POST   /api/v1/assistant/knowledge/search     { query } -> what the assistant would find
 *   GET    /api/v1/assistant/chats                the chats; POST a new one; GET and DELETE /assistant/chats/:id
 *   POST   /api/v1/assistant/chats/:id/messages   { text, skill?, large?, effort?, web? }: runs until the answer, or until a
 *                                                  tool call waits. effort: low | balanced | high (run.ts withEffort);
 *                                                  web: the person asked to search the web. The first exchange names the chat
 *   POST   /api/v1/assistant/chats/:id/feedback   { index, kind: like | dislike | none, expected?, got? } (feedback.ts)
 *   GET    /api/v1/assistant/local                this device (memory, graphics) and the local inference apps found (local.ts)
 *   POST   /api/v1/assistant/chats/:id/decision   { callId, decision: 'approve' | 'reject', confirm? } (confirm: the typed
 *                                                  word of a delete or a message, required to approve those)
 *   GET    /api/v1/assistant/audit?limit=         every model call and tool call, newest first
 *
 * Changing the settings, the skills and the index is done on the computer (pass: 'full'): a paired phone chats, approves
 * and reads, it does not configure. Personal only: outside Personal every route answers 404.
 */
import { HttpError } from '../contracts.ts'
import type { Ctx, Router, SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { personalFor } from '../personal/edition.ts'
import { applyChange, effective, sealedKey, type AssistantSettings } from './settings.ts'
import { ProviderError, createProvider, type Provider } from './provider.ts'
import { RELAY_SYSTEM, createRelayProvider, relayDefaultFor } from './relay.ts'
import { AnswerProblem, BASE_SYSTEM, EFFORTS, advance, answerAsk, decide, newChatState, startRequest, withEffort, type AuditEntry, type ChatState, type Effort, type RunDeps } from './run.ts'
import { checkFeedback, feedbackOf, saveFeedback } from './feedback.ts'
import { chatTitle, DEFAULT_TITLE } from './title.ts'
import { checkDevice, findLocalServers } from './local.ts'
import { KNOWN_TOOLS, TOOL_LIST, toolInfo, toolsFor } from './tools.ts'
import { BUILTIN_SKILLS, allSkills, createSkill, deleteSkill, findSkill, skillText, skillsPrompt, updateSkill, type Skill } from './skills.ts'
import { createKnowledge } from './rag.ts'
import { registerNotices } from './notices.ts'

export { ASSISTANT_TABLES, assistantEnvironmentDdl } from './ddl.ts'

export const MESSAGE_MAX = 20_000
export const AUDIT_PAGE_MAX = 500
const KNOWN = { tools: KNOWN_TOOLS, skills: BUILTIN_SKILLS.map((s) => s.id) }
const TOOL_NAMES = TOOL_LIST.map((t) => t.name)

const schema = (): string => `"${currentEnvironment().schema}"`
const S = (): string => `${schema()}."ab_assistant_settings"`
const C = (): string => `${schema()}."ab_assistant_chats"`
const A = (): string => `${schema()}."ab_assistant_audit"`
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const notFound = () => new HttpError(404, 'not-found', 'Chat not found.')

export function assistantRoutes(router: Router, services: CoreServices): void {
  const knowledge = createKnowledge(services)
  // proactive notices in the bell (no model): the job, and in PA Studio its schedule
  registerNotices(services)
  /** one run per chat at a time */
  const running = new Set<string>()

  const db = (): SqlDb => {
    // Personal only: in the suite these routes do not exist
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const d = services.state.db
    if (!d) throw new HttpError(503, 'unavailable', 'The database is not configured yet.')
    return d
  }
  const body = (ctx: Ctx): Record<string, unknown> => {
    const b = ctx.body
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(422, 'invalid', 'Request body must be a JSON object.')
    return b as Record<string, unknown>
  }

  async function stored(d: SqlDb): Promise<unknown> {
    const rows = await d.query<{ data: string }>(`SELECT data FROM ${S()} WHERE id = 'settings'`)
    if (!rows.length) return {}
    try {
      return JSON.parse(rows[0]!.data)
    } catch {
      return {}
    }
  }
  const relayIsDefault = (): boolean => relayDefaultFor(personalFor(services).edition)
  /** the relay's secrets given to this install in its environment (used when none is stored) */
  const relayEnv = () => ({ normal: process.env.PA_RELAY_KEY ?? '', priority: process.env.PA_RELAY_PRIORITY_KEY ?? '' })
  const settingsOf = async (d: SqlDb): Promise<{ settings: AssistantSettings; raw: unknown }> => {
    const raw = await stored(d)
    const env = relayEnv()
    // PA Studio AI is the default only for Hero and Super Hero; Free starts on this device (owner, 4 Dec 2026)
    return { settings: effective(raw, KNOWN, { relayDefault: relayIsDefault(), relayEnv: { normal: !!env.normal, priority: !!env.priority } }), raw }
  }
  /** the provider with the person's key (unsealed here, used for this call only); null when nothing is set */
  function providerOf(s: AssistantSettings, raw: unknown): Provider | null {
    if (!s.provider.baseUrl) return null
    const unseal = (sealed: string): string => {
      if (!sealed) return ''
      try {
        return services.secrets.decrypt(sealed)
      } catch {
        throw new HttpError(422, 'invalid', 'The stored key cannot be read (the workspace\'s secret key changed). Enter the key again in the assistant\'s settings.')
      }
    }
    // PA Studio's AI service: normal calls with the normal secret, priority calls with the priority one (relay.ts)
    if (s.provider.kind === 'relay') return createRelayProvider({ baseUrl: s.provider.baseUrl, keys: { normal: unseal(sealedKey(raw)) || relayEnv().normal, priority: unseal(sealedKey(raw, 'priorityKeySealed')) || relayEnv().priority } })
    return createProvider({ baseUrl: s.provider.baseUrl, key: unseal(sealedKey(raw)) })
  }
  const dayUsage = async (d: SqlDb): Promise<{ tokens: number; cost: number; calls: number }> => {
    const r = await d.query<{ tokens: string; cost: string; calls: number }>(`SELECT COALESCE(sum(tokens_in + tokens_out), 0) AS tokens, COALESCE(sum(cost), 0) AS cost, count(*)::int AS calls FROM ${A()} WHERE kind = 'turn' AND at >= date_trunc('day', now())`)
    return { tokens: Number(r[0]!.tokens), cost: Number(r[0]!.cost), calls: r[0]!.calls }
  }

  async function overview(d: SqlDb) {
    const { settings } = await settingsOf(d)
    return {
      // PA Studio AI is one choice on the page: its address is not shown anywhere
      settings: settings.provider.kind === 'relay' ? { ...settings, provider: { ...settings.provider, baseUrl: '' } } : settings,
      tools: toolInfo(settings), skills: await allSkills(d, settings), today: await dayUsage(d),
      knowledge: await knowledge.status(d, settings),
    }
  }

  interface ChatRow { id: string; title: string; state: string; created_on: unknown; modified_on: unknown }
  async function loadChat(d: SqlDb, id: string): Promise<{ row: ChatRow; state: ChatState }> {
    const rows = await d.query<ChatRow>(`SELECT id, title, state, created_on, modified_on FROM ${C()} WHERE id = $1`, [id])
    if (!rows.length) throw notFound()
    let state: ChatState
    try {
      state = JSON.parse(rows[0]!.state) as ChatState
    } catch {
      throw new HttpError(500, 'storage', 'This chat cannot be read.')
    }
    return { row: rows[0]!, state }
  }
  const saveChat = (d: SqlDb, id: string, title: string, state: ChatState) => d.exec(`UPDATE ${C()} SET title = $2, state = $3, modified_on = now() WHERE id = $1`, [id, title, JSON.stringify(state)])
  /** a chat as the page gets it: what was said and done, and the tool call that waits */
  function chatView(row: ChatRow, state: ChatState, title = row.title, feedback: Record<number, string> = {}) {
    const p = state.pending
    const tool = p ? TOOL_LIST.find((t) => t.name === p.call.name) : null
    return {
      id: row.id, title, createdOn: iso(row.created_on), log: state.log,
      // preview: what will happen, in plain words (the recipient and the whole text of a message, the row that is deleted)
      // confirmWord: a delete or a message is approved only with this word typed (personal-spec.md 7.4)
      // ask: a question of the model (a choice or a small form), answered on the answer route; consequence: one line
      // for a delete or a send
      pending: p ? { callId: p.call.id, name: p.call.name, title: tool?.title ?? p.call.name, args: p.call.args, more: p.queue.length, ...(p.preview ? { preview: p.preview } : {}), ...(p.consequence ? { consequence: p.consequence } : {}), ...(p.ask ? { ask: p.ask } : {}), ...(tool?.alwaysAsk ? { alwaysAsk: true } : {}), ...(tool?.confirmWord ? { confirmWord: tool.confirmWord } : {}) } : null,
      // the request goes on after the person's answer
      waiting: !!p,
      // the like or dislike given to each answer, by its number in the log
      feedback,
    }
  }
  const view = async (d: SqlDb, row: ChatRow, state: ChatState, title = row.title) => chatView(row, state, title, await feedbackOf(d, schema(), row.id))

  /** everything a run needs, for this person and this chat */
  const WEB_TOOLS = ['web_search', 'read_web_page', 'open_web_page']
  async function depsFor(d: SqlDb, ctx: Ctx, chatId: string, state: ChatState): Promise<RunDeps> {
    const { settings: base, raw } = await settingsOf(d)
    // the effort the person chose for this request: shorter or longer answers, fewer steps (run.ts withEffort)
    const settings = withEffort(base, state.effort)
    const provider = providerOf(settings, raw)
    const skills: Skill[] = await allSkills(d, settings)
    const picked = state.skill ? findSkill(skills, state.skill) : null
    // a skill the person picked for the request that names its tools gets only those (an agent with its own tools),
    // and the web tools when the person also asked to search the web
    const allowed = picked && picked.tools.length ? new Set([...picked.tools, ...(state.web ? WEB_TOOLS : [])]) : null
    const tools = toolsFor({ services, db: d, user: ctx.user!, settings, knowledge, provider, skills }).filter((t) => !allowed || allowed.has(t.name))
    const system = [
      // the relay gets the short rules: they go with every call
      settings.provider.kind === 'relay' ? RELAY_SYSTEM : BASE_SYSTEM,
      `Today is ${new Date().toISOString().slice(0, 10)}. The person is ${ctx.user!.user.name || 'the owner of this workspace'}.`,
      tools.some((t) => t.name === 'use_skill') ? skillsPrompt(skills) : '',
      picked ? `The person chose this skill for the request. Follow it:\n${skillText(picked)}` : '',
      state.web && tools.some((t) => t.name === 'web_search') ? 'The person asked you to search the web for this request: use web_search, then read_web_page where needed, and name the pages you used.' : '',
    ].filter(Boolean).join('\n\n')
    const audit = async (e: AuditEntry): Promise<void> => {
      await d.exec(
        `INSERT INTO ${A()} (chat_id, kind, provider, model, tokens_in, tokens_out, cost, tool, args, decision, outcome, result_bytes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [chatId, e.kind, settings.provider.kind, e.model ?? '', e.tokensIn ?? 0, e.tokensOut ?? 0, e.cost ?? 0, e.tool ?? '', e.args ?? '', e.decision ?? '', e.outcome, e.resultBytes ?? 0],
      )
    }
    return {
      settings, system, tools, audit, dayUsage: () => dayUsage(d),
      chat: (req) => {
        if (!provider) throw new ProviderError('No provider address is set. Open the assistant\'s settings.')
        return provider.chat(req)
      },
    }
  }
  /** runs fn on a chat that is not already running; saves the chat whatever happens */
  async function withChat<R>(d: SqlDb, id: string, fn: (row: ChatRow, state: ChatState) => Promise<R>): Promise<R> {
    if (running.has(id)) throw new HttpError(409, 'conflict', 'The assistant is still working on this chat.')
    running.add(id)
    try {
      const { row, state } = await loadChat(d, id)
      return await fn(row, state)
    } finally {
      running.delete(id)
    }
  }

  router.add('GET', '/assistant', async () => overview(db()), { auth: 'user' })

  router.add('PUT', '/assistant/settings', async (ctx) => {
    const d = db()
    const next = applyChange(await stored(d), body(ctx), (plain) => services.secrets.encrypt(plain))
    await d.exec(`INSERT INTO ${S()} (id, data) VALUES ('settings', $1) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, modified_on = now()`, [JSON.stringify(next)])
    knowledge.forget()
    return overview(d)
  }, { auth: 'user', pass: 'full' })

  router.add('POST', '/assistant/models', async () => {
    const d = db()
    const { settings, raw } = await settingsOf(d)
    const provider = providerOf(settings, raw)
    if (!provider) return { ok: false, problem: 'No provider address is set.', models: [] }
    try {
      return { ok: true, problem: '', models: await provider.listModels() }
    } catch (e) {
      return { ok: false, problem: e instanceof Error ? e.message : 'The provider cannot be reached.', models: [] }
    }
  }, { auth: 'user', pass: 'full' })

  router.add('POST', '/assistant/skills', async (ctx) => createSkill(db(), services.uid('skill'), body(ctx), TOOL_NAMES), { auth: 'user', pass: 'full' })
  router.add('PUT', '/assistant/skills/:id', async (ctx) => updateSkill(db(), ctx.params.id, body(ctx), TOOL_NAMES), { auth: 'user', pass: 'full' })
  router.add('DELETE', '/assistant/skills/:id', async (ctx) => {
    await deleteSkill(db(), ctx.params.id)
    return { ok: true }
  }, { auth: 'user', pass: 'full' })

  router.add('POST', '/assistant/knowledge/rebuild', async (ctx) => {
    const d = db()
    const { settings, raw } = await settingsOf(d)
    return knowledge.refresh(d, ctx.user!, settings, providerOf(settings, raw), { embedMax: 2000 })
  }, { auth: 'user', pass: 'full' })

  router.add('POST', '/assistant/knowledge/search', async (ctx) => {
    const d = db()
    const q = body(ctx).query
    if (typeof q !== 'string' || !q.trim()) throw new HttpError(422, 'invalid', 'Type something to search for.', 'query')
    const { settings, raw } = await settingsOf(d)
    await knowledge.refreshIfStale(d, ctx.user!, settings, providerOf(settings, raw))
    return knowledge.search(d, settings, providerOf(settings, raw), q.slice(0, 500))
  }, { auth: 'user' })

  router.add('GET', '/assistant/chats', async () => {
    const rows = await db().query<ChatRow>(`SELECT id, title, '' AS state, created_on, modified_on FROM ${C()} ORDER BY modified_on DESC, id LIMIT 100`)
    return { chats: rows.map((r) => ({ id: r.id, title: r.title, createdOn: iso(r.created_on), modifiedOn: iso(r.modified_on) })) }
  }, { auth: 'user' })

  router.add('POST', '/assistant/chats', async (ctx) => {
    const d = db()
    const id = services.uid('chat')
    const rows = await d.query<ChatRow>(`INSERT INTO ${C()} (id, title, state, owner_id) VALUES ($1, 'New chat', $2, $3) RETURNING id, title, state, created_on, modified_on`, [id, JSON.stringify(newChatState()), ctx.user!.user.id])
    return chatView(rows[0]!, newChatState())
  }, { auth: 'user' })

  router.add('GET', '/assistant/chats/:id', async (ctx) => {
    const d = db()
    const { row, state } = await loadChat(d, ctx.params.id)
    return view(d, row, state)
  }, { auth: 'user' })

  router.add('DELETE', '/assistant/chats/:id', async (ctx) => {
    const r = await db().exec(`DELETE FROM ${C()} WHERE id = $1`, [ctx.params.id])
    if (!r.affectedRows) throw notFound()
    return { ok: true }
  }, { auth: 'user' })

  router.add('POST', '/assistant/chats/:id/messages', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const text = typeof b.text === 'string' ? b.text.trim() : ''
    if (!text) throw new HttpError(422, 'invalid', 'Type a message.', 'text')
    if (text.length > MESSAGE_MAX) throw new HttpError(422, 'invalid', `A message has at most ${MESSAGE_MAX} characters.`, 'text')
    if (b.skill !== undefined && typeof b.skill !== 'string') throw new HttpError(422, 'invalid', 'skill is the name of a skill.', 'skill')
    if (b.effort !== undefined && !EFFORTS.includes(b.effort as Effort)) throw new HttpError(422, 'invalid', 'effort is "low", "balanced" or "high".', 'effort')
    return withChat(d, ctx.params.id, async (row, state) => {
      if (state.pending) throw new HttpError(409, 'conflict', 'A tool call is waiting for your answer first.')
      state.skill = typeof b.skill === 'string' && b.skill.trim() ? b.skill.trim() : undefined
      state.effort = b.effort as Effort | undefined
      state.web = b.web === true ? true : undefined
      const deps = await depsFor(d, ctx, row.id, state)
      if (state.skill && !findSkill(await allSkills(d, deps.settings), state.skill)) throw new HttpError(422, 'invalid', 'This skill does not exist or is switched off.', 'skill')
      const first = !state.log.some((e) => e.kind === 'user')
      // the index follows what the person wrote since the last request
      const { settings, raw } = await settingsOf(d)
      await knowledge.refreshIfStale(d, ctx.user!, settings, providerOf(settings, raw))
      startRequest(state, deps, text, { large: b.large === true, effort: state.effort })
      // the first exchange names the chat (title.ts): a short title from the person's words or what was done
      let title = row.title
      try {
        await advance(state, deps)
      } finally {
        if (first || row.title === DEFAULT_TITLE) title = chatTitle(state.log)
        await saveChat(d, row.id, title, state)
      }
      return view(d, row, state, title)
    })
  }, { auth: 'user' })

  router.add('POST', '/assistant/chats/:id/decision', async (ctx) => {
    const d = db()
    const b = body(ctx)
    if (typeof b.callId !== 'string' || (b.decision !== 'approve' && b.decision !== 'reject')) throw new HttpError(422, 'invalid', 'Give callId and decision ("approve" or "reject").')
    // edits: the fields the person changed before approving ({ path: text }); checked in run.ts decide
    if (b.edits !== undefined && (!b.edits || typeof b.edits !== 'object' || Array.isArray(b.edits))) throw new HttpError(422, 'invalid', 'edits are field names with texts.', 'edits')
    return withChat(d, ctx.params.id, async (row, state) => {
      if (!state.pending || state.pending.call.id !== b.callId || state.pending.ask) throw new HttpError(409, 'conflict', 'This tool call is not waiting any more.')
      // a delete or a message: the typed word, every time (a click alone is not enough; the call keeps waiting)
      const word = TOOL_LIST.find((t) => t.name === state.pending!.call.name)?.confirmWord
      if (word && b.decision === 'approve' && (typeof b.confirm !== 'string' || b.confirm.trim().toLowerCase() !== word)) throw new HttpError(422, 'invalid', `Type "${word}" to approve this.`, 'confirm')
      const deps = await depsFor(d, ctx, row.id, state)
      try {
        await decide(state, deps, b.callId as string, b.decision as 'approve' | 'reject', b.edits as Record<string, unknown> | undefined)
      } catch (e) {
        if (e instanceof AnswerProblem) throw new HttpError(422, 'invalid', e.message, 'edits')
        throw e
      } finally {
        await saveChat(d, row.id, row.title, state)
      }
      return view(d, row, state)
    })
  }, { auth: 'user' })

  // the person's answer to a question of the model; skip: true leaves it unanswered. Answered once (409 after that)
  router.add('POST', '/assistant/chats/:id/answer', async (ctx) => {
    const d = db()
    const b = body(ctx)
    if (typeof b.callId !== 'string' || (b.answer === undefined && b.skip !== true)) throw new HttpError(422, 'invalid', 'Give callId and answer (or skip).')
    return withChat(d, ctx.params.id, async (row, state) => {
      if (!state.pending || state.pending.call.id !== b.callId || !state.pending.ask) throw new HttpError(409, 'conflict', 'This question is not waiting any more.')
      const deps = await depsFor(d, ctx, row.id, state)
      try {
        await answerAsk(state, deps, b.callId as string, b.skip === true ? null : b.answer)
      } catch (e) {
        if (e instanceof AnswerProblem) throw new HttpError(422, 'invalid', e.message, 'answer')
        throw e
      } finally {
        await saveChat(d, row.id, row.title, state)
      }
      return view(d, row, state)
    })
  }, { auth: 'user' })

  // a like or a dislike of an answer (a dislike with what was expected and what came instead); kind none takes it back
  router.add('POST', '/assistant/chats/:id/feedback', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const { row, state } = await loadChat(d, ctx.params.id)
    const f = checkFeedback(b, state.log)
    await saveFeedback(d, schema(), { id: services.uid('afb'), chatId: row.id, chatTitle: row.title, userId: ctx.user!.user.id, ...f })
    return { ok: true, feedback: await feedbackOf(d, schema(), row.id) }
  }, { auth: 'user' })

  // can this device run a model, and is a local inference app running (the page asks whether to connect it)
  router.add('GET', '/assistant/local', async () => {
    db()
    const [device, servers] = await Promise.all([checkDevice(), findLocalServers()])
    return { device, servers }
  }, { auth: 'user', pass: 'full' })

  router.add('GET', '/assistant/audit', async (ctx) => {
    const limit = Math.min(AUDIT_PAGE_MAX, Math.max(1, Math.floor(Number(ctx.query.get('limit')) || 100)))
    const rows = await db().query<Record<string, unknown>>(`SELECT id, at, chat_id, kind, provider, model, tokens_in, tokens_out, cost, tool, args, decision, outcome, result_bytes FROM ${A()} ORDER BY id DESC LIMIT ${limit}`)
    return {
      entries: rows.map((r) => ({
        id: Number(r.id), at: iso(r.at), chatId: r.chat_id, kind: r.kind, provider: r.provider, model: r.model, tokensIn: Number(r.tokens_in), tokensOut: Number(r.tokens_out), cost: Number(r.cost),
        tool: r.tool, args: r.args, decision: r.decision, outcome: r.outcome, resultBytes: Number(r.result_bytes),
      })),
    }
  }, { auth: 'user' })
}
