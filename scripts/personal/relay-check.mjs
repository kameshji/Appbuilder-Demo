// One short live call per tier through PA Studio's AI service (llm-relay), with the same request shaping the app uses.
//   node scripts/personal/relay-check.mjs [secrets-file]
// Secrets: env PA_RELAY_KEY (normal, relay client priority 3) and PA_RELAY_PRIORITY_KEY (priority, relay client
// priority 1), or KEY=value lines in the file given. Never printed.
import fs from 'node:fs'
import { RELAY_SYSTEM, createRelayProvider } from '../../server/core/assistant/relay.ts'
import { normalizeResult, toTextMode } from '../../server/core/assistant/toolcall.ts'
import { argsProblem } from '../../server/core/assistant/run.ts'

const env = { ...process.env }
if (process.argv[2]) {
  for (const line of fs.readFileSync(process.argv[2], 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}
const keys = { normal: env.PA_RELAY_KEY ?? '', priority: env.PA_RELAY_PRIORITY_KEY ?? '' }
if (!keys.normal || !keys.priority) {
  console.error('Set PA_RELAY_KEY and PA_RELAY_PRIORITY_KEY (env or file).')
  process.exit(2)
}
const p = createRelayProvider({ baseUrl: env.PA_RELAY_URL, keys })
let failed = 0
for (const model of ['priority', 'normal']) {
  const t = Date.now()
  try {
    const r = await p.chat({ model, messages: [{ role: 'system', content: RELAY_SYSTEM }, { role: 'user', content: 'Say hello in five words.' }], tools: [], maxTokens: 800 })
    console.log(`${model}: ok in ${Date.now() - t} ms, ${r.tokensIn} tokens in, ${r.tokensOut} out: ${JSON.stringify(r.text.slice(0, 80))}`)
  } catch (e) {
    failed++
    console.log(`${model}: FAILED: ${e instanceof Error ? e.message : e}`)
  }
}
// tool choice: the call most model calls exist for; checked the way the run loop checks it
const obj = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false })
const tools = [
  { name: 'search_notes', description: 'Search the person’s notes by words.', parameters: obj({ query: { type: 'string', maxLength: 200 }, top: { type: 'integer', minimum: 1, maximum: 12 } }, ['query']) },
  { name: 'create_task', description: 'Create a task with a subject and an optional due date (YYYY-MM-DD).', parameters: obj({ subject: { type: 'string', maxLength: 200 }, due: { type: 'string', maxLength: 10 } }, ['subject']) },
  { name: 'read_table', description: 'Read rows of a table.', parameters: obj({ table: { type: 'string', maxLength: 100 }, top: { type: 'integer', minimum: 1, maximum: 50 } }, ['table']) },
]
// 'normal text': the free tier in text mode (no native tools), the path a model without tool calling takes
for (const [label, model, textMode] of [['priority', 'priority', false], ['normal', 'normal', false], ['normal text', 'normal', true]]) {
  const t = Date.now()
  try {
    const msgs = [{ role: 'system', content: RELAY_SYSTEM }, { role: 'user', content: 'Add a task: call the plumber, due 2026-12-10.' }]
    const raw = await p.chat({ model, messages: textMode ? toTextMode(msgs, tools) : msgs, tools: textMode ? [] : tools, maxTokens: 800 })
    const r = normalizeResult(raw, tools)
    const c = r.toolCalls[0]
    const tool = c && tools.find((x) => x.name === c.name)
    let problem = !c ? 'no tool chosen' : !tool ? `unknown tool ${c.name}` : null
    if (!problem) {
      try { problem = argsProblem(tool.parameters, JSON.parse(c.args)) } catch { problem = 'arguments are not JSON' }
    }
    if (problem || c.name !== 'create_task') failed++
    console.log(`${label} tool: ${problem ? 'FAILED: ' + problem : 'ok'} in ${Date.now() - t} ms (${r.fromText ? 'JSON text' : 'native'}), ${raw.tokensIn} in, ${raw.tokensOut} out: ${c ? c.name + ' ' + c.args : JSON.stringify(r.text.slice(0, 80))}`)
  } catch (e) {
    failed++
    console.log(`${label} tool: FAILED: ${e instanceof Error ? e.message : e}`)
  }
}
process.exit(failed ? 1 : 0)
