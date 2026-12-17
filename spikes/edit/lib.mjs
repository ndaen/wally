// Utilitaires du spike 1.7 (jetable). Réel, haiku, CLAUDE_CONFIG_DIR jetable.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { query } from '../../node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs'

export const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wally-edit-'))
export const configDir = path.join(root, 'config')
export const project = path.join(root, 'projet')
fs.mkdirSync(configDir)
fs.mkdirSync(project)
fs.writeFileSync(path.join(project, 'a.txt'), 'contenu-de-a\n')
process.env.CLAUDE_CONFIG_DIR = configDir
const t0 = Date.now()
export const log = (...a) => console.log(String(Date.now() - t0).padStart(6), ...a)
export const opts = (extra = {}) => ({
  cwd: project,
  model: 'haiku',
  permissionMode: 'bypassPermissions',
  allowDangerouslySkipPermissions: true,
  pathToClaudeCodeExecutable: path.join(os.homedir(), '.local/bin/claude'),
  settingSources: [],
  env: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
  ...extra,
})
export async function run(prompt, extra = {}) {
  let sid, text = '', result, error
  try {
    for await (const m of query({ prompt, options: opts(extra) })) {
      if (m.type === 'system' && m.subtype === 'init') sid = m.session_id
      if (m.type === 'assistant') for (const b of m.message.content) if (b.type === 'text') text += b.text
      if (m.type === 'result') result = m
    }
  } catch (e) { error = e.message }
  return { sid, text, result, error }
}
export const jsonlPath = (sid) => {
  const d = path.join(configDir, 'projects')
  const f = fs.readdirSync(d, { recursive: true }).find((x) => x.endsWith(sid + '.jsonl'))
  return f && path.join(d, f)
}
export const entries = (sid) => {
  const p = jsonlPath(sid)
  return p ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
}
export const hash = (sid) => { const p = jsonlPath(sid); return p ? crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex').slice(0, 8) : null }
export const brief = (e) => {
  const c = e.message?.content
  const t = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => b.type === 'text' ? b.text : b.type === 'tool_use' ? 'tool_use:' + b.name : b.type === 'tool_result' ? 'tool_result' : b.type).join('|') : (e.subtype ?? '')
  return `${(e.uuid ?? '-').slice(0, 8)} <-${(e.parentUuid ?? '-').slice(0, 8)} ${e.type}${e.isCompactSummary ? '[compact]' : ''}${e.subtype ? '/' + e.subtype : ''} ${JSON.stringify(t).slice(0, 70)}`
}
export const dumpEntries = (sid) => entries(sid).forEach((e) => log('   ', brief(e)))
