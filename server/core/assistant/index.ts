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
 *   POST   /api/v1/assistant/chats/:id/decision   { callId, decision: 'approve' | 'reject', confirm?, note? } (confirm: the
 *                                                  typed word of a delete or a message, required to approve those); all:
 *                                                  true also runs the same changes listed with it (pending.same); note:
 *                                                  the person's comment (at most 500 characters), read by the model
 *   POST   /api/v1/assistant/chats/:id/undo       { callId } takes back one change of this chat once (undo.ts)
 *   POST   /api/v1/assistant/chats/:id/rewind     { index, to: answer | before } takes the chat back to one of the
 *                                                  person's messages (run.ts rewindTo); data changes already made stay
 *   GET    /api/v1/assistant/audit?limit=         every model call and tool call, newest first
 *   GET    /api/v1/assistant/links                the links saved for the assistant (links.ts); DELETE /assistant/links/:id
 *
 * A message "/save-link <address> <what it is>" is a command, not a question: the link is saved at once (no model call,
 * so it works without a provider), the chat shows it with an Undo, and the model reads it with the next message.
 *
 * messages, decision and answer with stream: true in the body answer as NDJSON (application/x-ndjson, one JSON object a
 * line, sent as it happens): the run's events (run.ts RunEvent: status, thinking, text, reset, entry), then
 * { t: 'done', chat } with the chat as the JSON answer has it, or { t: 'error', message, status }. A problem found
 * before the first event (a wrong body, a busy chat) is an ordinary error answer.
 *
 * Changing the settings, the skills and the index is done on the computer (pass: 'full'): a paired phone chats, approves
 * and reads, it does not configure. Personal only: outside Personal every route answers 404.
 */
import { PassThrough } from 'node:stream'
import { HttpError } from '../contracts.ts'
import type { Ctx, RawResponse, Router, SqlDb } from '../contracts.ts'
import { toHttpError } from '../router.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { personalFor } from '../personal/edition.ts'
import { applyChange, businessPrompt, type AssistantSettings } from './settings.ts'
import { UndoProblem, undoCall } from './undo.ts'
import { ProviderError, type Provider } from './provider.ts'
import { RELAY_SYSTEM } from './relay.ts'
import { assistantDayUsage, assistantProviderOf, assistantSettingsOf, storedAssistantSettings } from './access.ts'
import { AnswerProblem, BASE_SYSTEM, EFFORTS, NOTE_MAX, advance, answerAsk, decide, newChatState, rewindTo, startRequest, withEffort, type AuditEntry, type ChatState, type Effort, type RunDeps, type RunEvent } from './run.ts'
import { checkFeedback, dropFeedbackFrom, feedbackOf, saveFeedback } from './feedback.ts'
import { chatTitle, DEFAULT_TITLE } from './title.ts'
import { deleteLink, linkAddress, listLinks, nameFrom, pageAbout, parseSaveLink, saveLink } from './links.ts'
import { receiptFor, viewFor } from '../../../src/platform/assistant-ui.ts'
import { HELP_TEXT, splitCommand, type ChatCommand } from '../../../src/platform/assistant-commands.ts'
import { parseWhen } from '../../../src/platform/when.ts'
import { listMentions, mentionContext, mentionsOf } from './mentions.ts'
import { checkDevice, findLocalServers } from './local.ts'
import { TOOL_LIST, nowText, toolInfo, toolsFor, type UndoPlan } from './tools.ts'
import { focusContext, focusOf } from './focus.ts'
import { allSkills, createSkill, deleteSkill, findSkill, skillText, skillsPrompt, updateSkill, type Skill } from './skills.ts'
import { createKnowledge, sourceWord } from './rag.ts'
import { registerNotices } from './notices.ts'

export { ASSISTANT_TABLES, assistantEnvironmentDdl } from './ddl.ts'

export const MESSAGE_MAX = 20_000
export const AUDIT_PAGE_MAX = 500
const TOOL_NAMES = TOOL_LIST.map((t) => t.name)

const schema = (): string => `"${currentEnvironment().schema}"`
const S = (): string => `${schema()}."ab_assistant_settings"`
const C = (): string => `${schema()}."ab_assistant_chats"`
const A = (): string => `${schema()}."ab_assistant_audit"`
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const notFound = () => new HttpError(404, 'not-found', 'Chat not found.')

/**
 * Phase 3 (docs/plan/ai-first-restructure.md): the person's business kept by talking. Short, so it costs little with
 * every call; the tools' own descriptions say the details.
 */
export const RECORDS_PROMPT = [
  `Keeping the business by talking: the person's lists (tables) hold their customers, stock, bills and the like.`,
  '- A sentence about money or stock ("Ramesh ne 500 diye", "50 kg chawal aaya", "Asha bought 2 shirts for 900") is an entry: find the list (list_tables), find the row with read_rows find, then add_to_row for a running number or create_row for a new entry. If the person or item is not there, offer to add them. Never guess between two rows: ask.',
  '- A question about numbers ("kis kis ka paisa baaki hai", "is mahine kitna becha") is answered with summarize_table or read_rows with filters, so the person sees a chart or a table; then say the answer in one or two sentences with the total.',
  '- A question is answered first from the lists there are, even in part (no paid column: the jobs or orders not done, with their amounts), with one line on what is missing. Never answer a question with set_up_lists alone; offer new lists after the answer, as an action.',
  '- When they describe their business or something new to keep track of and no list fits, propose lists with set_up_lists; keep it small and in their words.',
].join('\n')

type Emit = (ev: RunEvent) => void
/**
 * The answer of a chat route: as JSON (want is not true), or streamed as NDJSON: work gets an emit for the run's
 * events, and the response starts with the first of them. Until then nothing is sent, so a problem found first (a wrong
 * body, a busy chat) is an ordinary error answer; after that it is the last line, { t: 'error', message, status }.
 * The run goes on and is saved when the page stops reading.
 */
export function streamed<R>(want: unknown, work: (emit?: Emit) => Promise<R>): Promise<R | RawResponse> {
  if (want !== true) return work()
  return new Promise((resolve, reject) => {
    let out: PassThrough | null = null
    const write = (o: unknown): void => {
      if (!out) {
        out = new PassThrough()
        resolve({ raw: true, status: 200, headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' }, body: out })
      }
      if (!out.writableEnded) out.write(JSON.stringify(o) + '\n')
    }
    work(write).then(
      (chat) => {
        write({ t: 'done', chat })
        out?.end()
      },
      (e: unknown) => {
        if (!out) return reject(e)
        const h = toHttpError(e)
        write({ t: 'error', message: h.message, status: h.status })
        out.end()
      },
    )
  })
}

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

  const stored = storedAssistantSettings
  const settingsOf = (d: SqlDb): Promise<{ settings: AssistantSettings; raw: unknown }> => assistantSettingsOf(services, d)
  /** the provider with the person's key (unsealed for this call only); null when nothing is set (access.ts) */
  const providerOf = (s: AssistantSettings, raw: unknown): Provider | null => assistantProviderOf(services, s, raw)
  const dayUsage = assistantDayUsage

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
      pending: p ? { callId: p.call.id, name: p.call.name, title: tool?.title ?? p.call.name, args: p.call.args, more: p.queue.length, ...(p.preview ? { preview: p.preview } : {}), ...(p.consequence ? { consequence: p.consequence } : {}), ...(p.ask ? { ask: p.ask } : {}), ...(tool?.alwaysAsk ? { alwaysAsk: true } : {}), ...(tool?.confirmWord ? { confirmWord: tool.confirmWord } : {}), ...(p.same?.length ? { same: p.same } : {}) } : null,
      // the request goes on after the person's answer
      waiting: !!p,
      // the like or dislike given to each answer, by its number in the log
      feedback,
    }
  }
  const view = async (d: SqlDb, row: ChatRow, state: ChatState, title = row.title) => chatView(row, state, title, await feedbackOf(d, schema(), row.id))

  /** everything a run needs, for this person and this chat */
  const WEB_TOOLS = ['web_search', 'read_web_page', 'open_web_page']
  /** skills and provider: what the route needs again (read once per request) */
  async function depsFor(d: SqlDb, ctx: Ctx, chatId: string, state: ChatState, emit?: Emit): Promise<RunDeps & { skills: Skill[]; provider: Provider | null }> {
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
      `${nowText()} The person is ${ctx.user!.user.name || 'the owner of this workspace'}.`,
      businessPrompt(settings.business),
      tools.some((t) => t.name === 'set_up_lists' || t.name === 'add_to_row') ? RECORDS_PROMPT : '',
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
      settings, system, tools, audit, dayUsage: () => dayUsage(d), skills, provider, ...(emit ? { emit } : {}),
      chat: (req) => {
        if (!provider) throw new ProviderError('No provider address is set. Open the assistant\'s settings.')
        return provider.chat(req)
      },
    }
  }
  /**
   * The chat's "/" commands (src/platform/assistant-commands.ts): done here at once, without the model; what was made
   * is shown with its chip and an Undo, and the exchange is kept for the model as a user message and an answer.
   */
  async function chatCommand(d: SqlDb, ctx: Ctx, row: ChatRow, state: ChatState, text: string, cmd: { command: ChatCommand; rest: string }) {
    const at = new Date().toISOString()
    const first = !state.log.some((e) => e.kind === 'user')
    state.log.push({ kind: 'user', text, at })
    let named = ''
    const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v))
    const { settings, raw } = await settingsOf(d)
    const provider = providerOf(settings, raw)
    // runs one of the assistant's tools as the person asked it, with its chip and Undo as in a run
    const runTool = async (name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const tool = toolsFor({ services, db: d, user: ctx.user!, settings, knowledge, provider, skills: [] }).find((t) => t.name === name)
      if (!tool) throw new HttpError(409, 'conflict', 'This is switched off in the assistant\'s settings (Tools).')
      const { _undo, ...result } = (await tool.run(args)) as Record<string, unknown>
      const callId = services.uid('call')
      if (_undo) state.undo = { ...(state.undo ?? {}), [callId]: _undo as UndoPlan }
      const link = receiptFor(name, result)
      const shown = viewFor(name, result)
      state.log.push({ kind: 'tool', callId, name, title: tool.title, class: tool.class, args: JSON.stringify(args).slice(0, 500), decision: 'approved', outcome: 'ok', note: '', at, ...(_undo ? { undo: 'can' as const } : {}), ...(link ? { link } : {}), ...(shown ? { view: shown } : {}) })
      knowledge.stale()
      return result
    }
    const usage = (example: string) => `Type ${cmd.command.name}, then ${cmd.command.args.replace(/\s{2,}/g, ' and ')}. For example: ${cmd.command.name} ${example}`
    let answer: string
    try {
      const rest = cmd.rest
      switch (cmd.command.name) {
        case '/save-link': {
          const command = parseSaveLink(text)!
          if ('problem' in command) { answer = command.problem; break }
          const url = linkAddress(command.url)
          // the page is read only when the person did not say what it is
          const about = command.description ? { title: '', description: '' } : await pageAbout(url)
          const r = await saveLink(d, services.uid('link'), { url, title: nameFrom(command.description) || about.title, description: command.description || about.description })
          const callId = services.uid('call')
          state.undo = { ...(state.undo ?? {}), [callId]: { op: 'link', table: '', id: r.link.id, before: r.before ? { title: r.before.title, description: r.before.description } : null } }
          const link = receiptFor('save_link', { title: r.link.title, address: r.link.url })
          state.log.push({ kind: 'tool', callId, name: 'save_link', title: 'Save a link', class: 'write', args: JSON.stringify({ url, description: command.description }), decision: 'approved', outcome: 'ok', note: '', at, undo: 'can', ...(link ? { link } : {}) })
          named = `Saved link: ${r.link.title}`
          answer = `${r.made ? 'Saved' : 'Saved again, with the new words:'} "${r.link.title}" (${r.link.host}).${r.link.description ? ` ${r.link.description}.` : ''} Ask for it by name to open it, for example "open ${r.link.title}".`.replace(/\.\./g, '.')
          knowledge.stale()
          break
        }
        case '/note': {
          if (!rest) { answer = usage('Ravi wants 50 chairs by Friday, blue ones'); break }
          // a first line of its own is the title; else the first words
          const lines = rest.split('\n')
          const title = (lines.length > 1 ? lines[0]! : nameFrom(rest) || rest).trim().slice(0, 200)
          const body = lines.length > 1 ? lines.slice(1).join('\n').trim() || rest : rest
          const r = await runTool('write_note', { title, text: body })
          named = `Note: ${str(r.title)}`
          answer = `Note "${str(r.title)}" saved.`
          break
        }
        case '/task': {
          if (!rest) { answer = usage('call Ravi kal 5 baje'); break }
          const w = parseWhen(rest)
          const subject = (w.text || rest).slice(0, 200)
          const args: Record<string, unknown> = { subject }
          if (w.date && w.time) { args.due = `${w.date}T${w.time}`; args.remind_at = `${w.date}T${w.time}` } else if (w.date) args.due = w.date
          const r = await runTool('create_task', args)
          const when = w.date ? ` for ${new Date(`${w.date}T${w.time ?? '00:00'}`).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', ...(w.time ? { hour: 'numeric', minute: '2-digit' } : {}) })}${w.time ? ', with a reminder' : ''}` : ''
          named = `Task: ${str(r.subject)}`
          answer = `Task "${str(r.subject)}" added${when}.`
          break
        }
        case '/clip': {
          if (!rest) { answer = usage('Bank account for Gupta Traders, see the bill'); break }
          const r = await runTool('add_clip', { text: rest })
          named = 'Kept on the clipboard'
          answer = r.already ? 'This text was already on your clipboard page; it is at the top now.' : 'Kept on your clipboard page.'
          break
        }
        case '/find': {
          if (!rest) { answer = usage('GST'); break }
          await knowledge.refreshIfStale(d, ctx.user!, settings, provider)
          const r = await knowledge.search(d, settings, provider, [rest], 8, { wait: true })
          named = `Find: ${rest}`.slice(0, 48)
          answer = r.hits.length
            ? [`Found for "${rest}":`, ...r.hits.map((h) => `- ${sourceWord(h.kind)} "${h.title}"${h.on ? ` (${h.on.slice(0, 10)})` : ''}: ${h.text.replace(/\s+/g, ' ').slice(0, 160)}`)].join('\n')
            : `Nothing found for "${rest}" in your notes, tasks, clips, lists or saved links.${r.problem ? ` ${r.problem}` : ''}`
          break
        }
        case '/help': answer = HELP_TEXT; named = 'Shortcuts'; break
        default: answer = `${cmd.command.name} works in the message box of the app.`
      }
    } catch (e) {
      answer = e instanceof HttpError || e instanceof Error ? e.message : 'That could not be done.'
    }
    // the next message finds what was made: the index is brought up to date now
    if (['/save-link', '/note', '/task', '/clip'].includes(cmd.command.name)) await knowledge.refresh(d, ctx.user!, settings, provider, { embedMax: 64 }).catch(() => {})
    state.log.push({ kind: 'notice', text: answer, at })
    state.messages.push({ role: 'user', content: text }, { role: 'assistant', content: answer })
    const title = first || row.title === DEFAULT_TITLE ? (named ? named.slice(0, 48) : chatTitle(state.log)) : row.title
    await saveChat(d, row.id, title, state)
    return view(d, row, state, title)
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
    // waiting: the chat stops at a change for the person's OK ('approve') or a question of the model ('answer'); '' when not
    const rows = await db().query<ChatRow & { waiting: string }>(`SELECT id, title, '' AS state, created_on, modified_on,
        CASE WHEN jsonb_typeof(state::jsonb -> 'pending') IS DISTINCT FROM 'object' THEN ''
             WHEN jsonb_typeof(state::jsonb -> 'pending' -> 'ask') = 'object' THEN 'answer' ELSE 'approve' END AS waiting
      FROM ${C()} ORDER BY modified_on DESC, id LIMIT 100`)
    return { chats: rows.map((r) => ({ id: r.id, title: r.title, createdOn: iso(r.created_on), modifiedOn: iso(r.modified_on), waiting: r.waiting })) }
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
    return streamed(b.stream, (emit) => withChat(d, ctx.params.id, async (row, state) => {
      if (state.pending) throw new HttpError(409, 'conflict', 'A tool call is waiting for your answer first.')
      const command = splitCommand(text)
      if (command) return chatCommand(d, ctx, row, state, text, command)
      state.skill = typeof b.skill === 'string' && b.skill.trim() ? b.skill.trim() : undefined
      state.effort = b.effort as Effort | undefined
      state.web = b.web === true ? true : undefined
      const deps = await depsFor(d, ctx, row.id, state, emit)
      if (state.skill && !findSkill(deps.skills, state.skill)) throw new HttpError(422, 'invalid', 'This skill does not exist or is switched off.', 'skill')
      const first = !state.log.some((e) => e.kind === 'user')
      // the index follows what the person wrote since the last request: brought up to date beside the run, not before
      // the first model call (a knowledge search waits for it: rag.ts); never fails the request
      const fresh = knowledge.refreshIfStale(d, ctx.user!, deps.settings, deps.provider)
      // focus: what is open beside the chat (an app, a list, a dashboard, an automation): "this app" and so on mean it
      const focus = focusOf(b)
      // recall: what the person wrote that fits this message well goes with it (rag.ts), so it is answered from that
      const recalled = await knowledge.recall(d, deps.settings, deps.provider, text)
      // what the person named with "@" (mentions.ts): one line each, so the question is answered about it
      const named = await Promise.all(mentionsOf(b).map((m) => mentionContext(services, d, m).catch(() => undefined)))
      const context = [focus ? await focusContext(services, focus) : undefined, ...named, recalled].filter(Boolean).join('\n\n') || undefined
      startRequest(state, deps, text, { large: b.large === true, effort: state.effort, ...(context ? { context } : {}) })
      // the first exchange names the chat (title.ts): a short title from the person's words or what was done
      let title = row.title
      try {
        await advance(state, deps)
      } finally {
        if (first || row.title === DEFAULT_TITLE) title = chatTitle(state.log)
        await saveChat(d, row.id, title, state)
      }
      // the JSON answer comes with the index up to date, as before; a stream does not wait for it
      if (!emit) await fresh
      return view(d, row, state, title)
    }))
  }, { auth: 'user' })

  router.add('POST', '/assistant/chats/:id/decision', async (ctx) => {
    const d = db()
    const b = body(ctx)
    if (typeof b.callId !== 'string' || (b.decision !== 'approve' && b.decision !== 'reject')) throw new HttpError(422, 'invalid', 'Give callId and decision ("approve" or "reject").')
    // edits: the fields the person changed before approving ({ path: text }); checked in run.ts decide
    if (b.edits !== undefined && (!b.edits || typeof b.edits !== 'object' || Array.isArray(b.edits))) throw new HttpError(422, 'invalid', 'edits are field names with texts.', 'edits')
    if (b.note !== undefined && (typeof b.note !== 'string' || b.note.length > NOTE_MAX)) throw new HttpError(422, 'invalid', `A comment has at most ${NOTE_MAX} characters.`, 'note')
    return streamed(b.stream, (emit) => withChat(d, ctx.params.id, async (row, state) => {
      if (!state.pending || state.pending.call.id !== b.callId || state.pending.ask) throw new HttpError(409, 'conflict', 'This tool call is not waiting any more.')
      // a delete or a message: the typed word, every time (a click alone is not enough; the call keeps waiting)
      const word = TOOL_LIST.find((t) => t.name === state.pending!.call.name)?.confirmWord
      if (word && b.decision === 'approve' && (typeof b.confirm !== 'string' || b.confirm.trim().toLowerCase() !== word)) throw new HttpError(422, 'invalid', `Type "${word}" to approve this.`, 'confirm')
      const deps = await depsFor(d, ctx, row.id, state, emit)
      try {
        await decide(state, deps, b.callId as string, b.decision as 'approve' | 'reject', b.edits as Record<string, unknown> | undefined, { all: b.all === true, ...(typeof b.note === 'string' ? { note: b.note } : {}) })
      } catch (e) {
        if (e instanceof AnswerProblem) throw new HttpError(422, 'invalid', e.message, 'edits')
        throw e
      } finally {
        await saveChat(d, row.id, row.title, state)
      }
      return view(d, row, state)
    }))
  }, { auth: 'user' })

  // Undo on a receipt: takes back one change the assistant made in this chat (undo.ts); not while it waits for the person
  router.add('POST', '/assistant/chats/:id/undo', async (ctx) => {
    const d = db()
    const b = body(ctx)
    if (typeof b.callId !== 'string') throw new HttpError(422, 'invalid', 'Give callId.')
    return withChat(d, ctx.params.id, async (row, state) => {
      if (state.pending) throw new HttpError(409, 'conflict', 'Answer the question in the chat first.')
      try {
        await undoCall(state, services, ctx.user!, b.callId as string)
      } catch (e) {
        if (e instanceof UndoProblem) throw new HttpError(409, 'conflict', e.message)
        throw e
      }
      knowledge.stale()
      await saveChat(d, row.id, row.title, state)
      return view(d, row, state)
    })
  }, { auth: 'user' })

  router.add('POST', '/assistant/chats/:id/rewind', async (ctx) => {
    const d = db()
    const b = body(ctx)
    if (typeof b.index !== 'number' || !Number.isInteger(b.index) || (b.to !== 'answer' && b.to !== 'before')) throw new HttpError(422, 'invalid', 'Give index (a message of yours) and to ("answer" or "before").')
    return withChat(d, ctx.params.id, async (row, state) => {
      let cut: number
      try {
        cut = rewindTo(state, b.index as number, b.to as 'answer' | 'before')
      } catch (e) {
        throw new HttpError(422, 'invalid', e instanceof Error ? e.message : 'This message cannot be gone back to.', 'index')
      }
      await dropFeedbackFrom(d, schema(), row.id, cut)
      await saveChat(d, row.id, row.title, state)
      return view(d, row, state)
    })
  }, { auth: 'user' })

  // the person's answer to a question of the model; skip: true leaves it unanswered. Answered once (409 after that)
  router.add('POST', '/assistant/chats/:id/answer', async (ctx) => {
    const d = db()
    const b = body(ctx)
    if (typeof b.callId !== 'string' || (b.answer === undefined && b.skip !== true)) throw new HttpError(422, 'invalid', 'Give callId and answer (or skip).')
    return streamed(b.stream, (emit) => withChat(d, ctx.params.id, async (row, state) => {
      if (!state.pending || state.pending.call.id !== b.callId || !state.pending.ask) throw new HttpError(409, 'conflict', 'This question is not waiting any more.')
      const deps = await depsFor(d, ctx, row.id, state, emit)
      try {
        await answerAsk(state, deps, b.callId as string, b.skip === true ? null : b.answer)
      } catch (e) {
        if (e instanceof AnswerProblem) throw new HttpError(422, 'invalid', e.message, 'answer')
        throw e
      } finally {
        await saveChat(d, row.id, row.title, state)
      }
      return view(d, row, state)
    }))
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
  // "@" in the message box: what can be named (mentions.ts)
  router.add('GET', '/assistant/mentions', async (ctx) => ({ items: await listMentions(services, db(), ctx.user!) }), { auth: 'user' })

  router.add('GET', '/assistant/links', async () => ({ links: await listLinks(db()) }), { auth: 'user' })
  router.add('DELETE', '/assistant/links/:id', async (ctx) => {
    const l = await deleteLink(db(), ctx.params.id)
    knowledge.stale()
    return { ok: true, link: l }
  }, { auth: 'user', pass: 'full' })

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
