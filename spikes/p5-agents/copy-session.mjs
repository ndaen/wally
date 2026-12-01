// Copie une session jetable (JSONL principal + subagents/) d'un CLAUDE_CONFIG_DIR temporaire vers
// tests/fixtures/claude-home, en la nettoyant comme les sessions de phase 1 : lignes `api-request*`
// retirées, chemins du projet jetable → /Users/demo/wally-fixture-sandbox, e-mails remplacés.
//
// Usage : node copy-session.mjs <state.json de record.mjs> <sessionId>
import fs from 'node:fs'
import path from 'node:path'

const [stateFile, sessionId] = process.argv.slice(2)
const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
const FOLDER = '-Users-demo-wally-fixture-sandbox'
const CWD = '/Users/demo/wally-fixture-sandbox'
const slug = (p) => p.replace(/[^a-zA-Z0-9]/g, '-')
const strip = (p) => p.replace(/^\/private/, '')
const OUT = new URL('../../tests/fixtures/claude-home/projects/', import.meta.url).pathname + FOLDER

function scrub(text) {
  let s = text
  for (const p of [state.project, strip(state.project)]) s = s.split(p).join(CWD)
  for (const p of [state.project, strip(state.project)]) s = s.split(slug(p)).join(FOLDER)
  s = s.split(state.configDir).join('/Users/demo/.claude').split(strip(state.configDir)).join('/Users/demo/.claude')
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, 'utilisateur@example.com')
  return s.replace(/\/Users\/ndaen/g, '/Users/demo')
}

// Le prompt système du CLI voyage aussi dans les lignes `prompt_snapshot` : on le vide sans retirer la
// ligne (elle fait partie de la chaîne `uuid` / `parentUuid`).
function withoutSystemPrompt(line) {
  const entry = JSON.parse(line)
  if (entry.attachment?.type !== 'prompt_snapshot') return line
  entry.attachment.systemPrompt = []
  return JSON.stringify(entry)
}

function cleanJsonl(file) {
  const kept = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .filter((line) => !JSON.parse(line).type?.startsWith('api-request'))
    .map(withoutSystemPrompt)
  return `${kept.map(scrub).join('\n')}\n`
}

const srcProject = path.join(state.configDir, 'projects', slug(state.project))
fs.mkdirSync(OUT, { recursive: true })
fs.writeFileSync(path.join(OUT, `${sessionId}.jsonl`), cleanJsonl(path.join(srcProject, `${sessionId}.jsonl`)))
const subDir = path.join(srcProject, sessionId, 'subagents')
const outSub = path.join(OUT, sessionId, 'subagents')
fs.mkdirSync(outSub, { recursive: true })
for (const f of fs.readdirSync(subDir)) {
  const text = f.endsWith('.jsonl') ? cleanJsonl(path.join(subDir, f)) : scrub(fs.readFileSync(path.join(subDir, f), 'utf8'))
  fs.writeFileSync(path.join(outSub, f), text)
}
console.log(`copié : ${sessionId} (${fs.readdirSync(outSub).length} fichiers de sous-agents)`)
