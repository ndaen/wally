// Spike : que fait le SDK sur `/clear` envoyé dans un run en streaming ? Jetable.
// Usage (depuis la racine) : spikes/clean-env.sh node spikes/clear/clear.mjs
// CLAUDE_CONFIG_DIR et projet temporaires, modèle haiku. Aucun secret journalisé.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { query } from '../../node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wally-clear-'))
const configDir = path.join(root, 'config')
const project = path.join(root, 'projet')
fs.mkdirSync(configDir)
fs.mkdirSync(project)
const sessionId = randomUUID()
const t0 = Date.now()
const log = (...a) => console.log(String(Date.now() - t0).padStart(6), ...a)

const queue = []
let wake
const input = (async function* () {
  for (;;) {
    while (queue.length) yield queue.shift()
    await new Promise((r) => (wake = r))
  }
})()
const send = (text) => {
  log('→ envoi', JSON.stringify(text))
  queue.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null })
  wake?.()
}

const q = query({
  prompt: input,
  options: {
    cwd: project,
    sessionId,
    model: 'haiku',
    permissionMode: 'default',
    pathToClaudeCodeExecutable: path.join(os.homedir(), '.local/bin/claude'),
    settingSources: [],
    env: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
  },
})

const steps = ['Réponds uniquement : ok1', '/clear', 'Réponds uniquement : ok2']
let step = 0
send(steps[step++])
const timeout = setTimeout(() => {
  log('TIMEOUT')
  q.close()
}, 120000)
for await (const m of q) {
  if (m.type === 'stream_event') continue
  log('←', m.type, m.subtype ?? '', 'session_id=' + (m.session_id ?? '-').slice(0, 8), m.type === 'result' ? `result=${JSON.stringify(m.result)}` : '')
  if (m.type === 'result' || (m.type === 'system' && m.subtype === 'session_state_changed' && m.state === 'idle')) {
    if (step < steps.length) {
      await new Promise((r) => setTimeout(r, 1500))
      send(steps[step++])
    } else if (m.type === 'result') break
  }
}
clearTimeout(timeout)
q.close()
log('initial=' + sessionId.slice(0, 8))
for (const f of fs.readdirSync(path.join(configDir, 'projects'), { recursive: true })) log('fichier', f)
