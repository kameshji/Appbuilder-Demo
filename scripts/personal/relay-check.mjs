// One short live call per tier through PA Studio's AI service (llm-relay), with the same request shaping the app uses.
//   node scripts/personal/relay-check.mjs [secrets-file]
// Secrets: env PA_RELAY_KEY (normal, relay client priority 3) and PA_RELAY_PRIORITY_KEY (priority, relay client
// priority 1), or KEY=value lines in the file given. Never printed.
import fs from 'node:fs'
import { RELAY_SYSTEM, createRelayProvider } from '../../server/core/assistant/relay.ts'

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
process.exit(failed ? 1 : 0)
