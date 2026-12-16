// Spike Q1 : questions à côté (/btw). Jetable. Réel, haiku, CLAUDE_CONFIG_DIR jetable.
// Usage (depuis la racine) : spikes/clean-env.sh node spikes/btw/btw.mjs
// Aucun secret journalisé. Dossier temporaire supprimé à la fin sauf KEEP=1.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto, { randomUUID } from 'node:crypto'
import { query, forkSession } from '../../node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wally-btw-'))
const configDir = path.join(root, 'config')
const project = path.join(root, 'projet')
fs.mkdirSync(configDir)
fs.mkdirSync(project)
process.env.CLAUDE_CONFIG_DIR = configDir
const t0 = Date.now()
const log = (...a) => console.log(String(Date.now() - t0).padStart(6), ...a)
const opts = (extra = {}) => ({
  cwd: project,
  model: 'haiku',
  permissionMode: 'default',
  pathToClaudeCodeExecutable: path.join(os.homedir(), '.local/bin/claude'),
  settingSources: [],
  env: { ...process.env, CLAUDE_CONFIG_DIR: configDir },
  ...extra,
})
const files = () => {
  const d = path.join(configDir, 'projects')
  if (!fs.existsSync(d)) return {}
  const out = {}
  for (const f of fs.readdirSync(d, { recursive: true })) {
    const p = path.join(d, f)
    if (fs.statSync(p).isFile()) out[f] = crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex').slice(0, 8) + ' ' + fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).length + 'l'
  }
  return out
}
let seen = 0
const delta = () => {
  const d = path.join(configDir, 'projects')
  const f = fs.readdirSync(d, { recursive: true }).find((x) => x.endsWith(origin + '.jsonl'))
  if (!f) return
  const lines = fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean)
  for (const l of lines.slice(seen)) {
    try { const j = JSON.parse(l); log('   +ligne', j.type, j.subtype ?? '', j.isSidechain ? 'sidechain' : '', JSON.stringify(j.message?.content ?? j.content ?? j.data ?? '').slice(0, 90)) } catch { log('   +ligne ?') }
  }
  seen = lines.length
}
const dump = (label) => { log('--', label); delta() }

// Run vivant en streaming
function live(sessionId, extra = {}) {
  const queue = []
  let wake
  const input = (async function* () {
    for (;;) {
      while (queue.length) yield queue.shift()
      await new Promise((r) => (wake = r))
    }
  })()
  const send = (text) => {
    queue.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null })
    wake?.()
  }
  const q = query({ prompt: input, options: opts({ sessionId, ...extra }) })
  return { q, send }
}
// Consomme TOUT le flux en arrière-plan (un break fermerait le run) ; résout à chaque result.
function pump(q, label) {
  const waiters = []
  const state = { sid: undefined, done: false }
  const p = (async () => {
    for await (const m of q) {
      if (m.session_id) state.sid = m.session_id
      if (m.type === 'stream_event') continue
      log(`  [${label}] ←`, m.type, m.subtype ?? '', m.type === 'result' ? JSON.stringify(m.result).slice(0, 60) + ' cost=' + m.total_cost_usd : '')
      if (m.type === 'result') waiters.splice(0).forEach((w) => w())
    }
    state.done = true
    waiters.splice(0).forEach((w) => w())
  })()
  state.nextResult = (ms = 90000) => new Promise((r) => { waiters.push(r); setTimeout(r, ms) })
  state.p = p
  return state
}

// ---------- 0. session d'origine ----------
const origin = randomUUID()
log('== 0. origine', origin.slice(0, 8))
const o = live(origin)
const op = pump(o.q, 'origine')
o.send('Retiens le mot PAPAYE. Réponds uniquement : ok')
await op.nextResult()
dump('après origine')
const before = JSON.stringify(files())

// ---------- (b1) askSideQuestion en idle, run vivant ----------
log('== b1. side question idle (run vivant, tour fini)')
let t = Date.now()
try {
  const r = await o.q.askSideQuestion('Quel mot t\'ai-je demandé de retenir ? Réponds en un mot.')
  log('b1 réponse', JSON.stringify(r), `(${Date.now() - t} ms)`)
} catch (e) { log('b1 ERREUR', e.message) }
dump('après b1')
log('b1 JSONL origine inchangé ?', JSON.stringify(files()) === before)

// ---------- (b2) pendant un tour actif ----------
log('== b2. side question pendant un tour actif')
const tourFini = op.nextResult(60000)
o.send('Écris une liste numérotée de 25 fruits, un par ligne, avec une phrase de description chacun.')
await new Promise((r) => setTimeout(r, 2500))
t = Date.now()
try {
  const r = await Promise.race([
    o.q.askSideQuestion('Combien font 2+2 ? Réponds en un chiffre.'),
    new Promise((_, rej) => setTimeout(() => rej(new Error('pas de réponse en 60 s')), 60000)),
  ])
  log('b2 réponse', JSON.stringify(r), `(${Date.now() - t} ms)`)
} catch (e) { log('b2 ERREUR', e.message) }
await tourFini
dump('après b2 + fin du tour (le tour principal a-t-il abouti ? voir result ci-dessus)')
o.q.close()
await op.p.catch(() => {})

// ---------- b3. tour LONG : la réponse arrive-t-elle avant la fin du tour ? ----------
log('== b3. side question pendant un tour long (run vivant neuf, resume)')
const l = live(undefined, { resume: origin })
const lp = pump(l.q, 'long')
l.send('Écris un texte de 1200 mots sur l\'histoire de la cartographie.')
const fin = lp.nextResult(120000)
let tourFiniA = null
fin.then(() => { tourFiniA = Date.now() - t0 })
await new Promise((r) => setTimeout(r, 4000))
const tq = Date.now() - t0
try {
  const r = await l.q.askSideQuestion('Quel mot t\'ai-je demandé de retenir au début ? Un mot.')
  const rep = Date.now() - t0
  log('b3 réponse', JSON.stringify(r), `envoyée à ${tq} ms, reçue à ${rep} ms ; fin du tour principal : ${tourFiniA ?? 'pas encore'} → ${tourFiniA === null || rep < tourFiniA ? 'PARALLÈLE' : 'APRÈS le tour (mise en file ?)'}`)
} catch (e) { log('b3 ERREUR', e.message) }
await fin
dump('après b3')
l.q.close()
await lp.p.catch(() => {})

// ---------- c. session SANS tour : resume + askSideQuestion immédiat ----------
log('== c. run neuf sur resume, aucun prompt envoyé, askSideQuestion direct')
const c = live(undefined, { resume: origin })
const cp = pump(c.q, 'c')
await new Promise((r) => setTimeout(r, 1500))
try {
  const r = await c.q.askSideQuestion('Quel mot t\'ai-je demandé de retenir au début ? Un mot.')
  log('c réponse', JSON.stringify(r))
} catch (e) { log('c ERREUR', e.message) }
dump('après c')
c.q.close()
await cp.p.catch(() => {})
log('c fichiers :', Object.keys(files()).length, 'fichier(s)')

// ---------- d. isolé : resume + persistSession:false + hooks/MCP coupés ----------
log('== d. run éphémère isolé (persistSession:false, recette de la sonde)')
await new Promise((r) => setTimeout(r, 3000))
const avant = files()
const d = live(undefined, { resume: origin, persistSession: false, settings: { disableAllHooks: true }, strictMcpConfig: true })
const dp = pump(d.q, 'd')
await new Promise((r) => setTimeout(r, 1500))
try {
  const r = await d.q.askSideQuestion('Quel mot t\'ai-je demandé de retenir au début ? Un mot.')
  log('d réponse', JSON.stringify(r))
} catch (e) { log('d ERREUR', e.message) }
d.q.close()
await dp.p.catch(() => {})
await new Promise((r) => setTimeout(r, 3000))
const apres = files()
const diff = Object.keys({ ...avant, ...apres }).filter((k) => avant[k] !== apres[k])
log('d fichiers NOUVEAUX/MODIFIÉS :', diff.length ? diff.join(', ') : 'aucun')
seen = fs.readFileSync(path.join(configDir, 'projects', fs.readdirSync(path.join(configDir, 'projects'), { recursive: true }).find((x) => x.endsWith(origin + '.jsonl'))), 'utf8').split('\n').filter(Boolean).length

// ---------- (a1) fork par option, non persisté ----------
log('== a1. query resume + forkSession:true + persistSession:false')
const filesBefore = JSON.stringify(files())
const f1 = query({ prompt: 'Quel mot t\'ai-je demandé de retenir ? Un mot.', options: opts({ resume: origin, forkSession: true, persistSession: false }) })
const p1 = pump(f1, 'a1')
await p1.p
const sid1 = p1.sid
log('a1 session du fork =', sid1?.slice(0, 8), 'différent de l\'origine :', sid1 !== origin)
dump('après a1')
log('a1 aucun nouveau fichier :', JSON.stringify(files()) === filesBefore)

// ---------- (a2) fork via la fonction forkSession() ----------
log('== a2. forkSession() (fonction)')
const fr = await forkSession(origin, { dir: project })
log('a2 nouveau id', fr.sessionId.slice(0, 8), '| fichiers :', Object.keys(files()).length)
dump('après forkSession()')

// ---------- origine intacte ----------
const final = files()
const ofile = Object.keys(final).find((k) => k.includes(origin))
log('origine finale', ofile, final[ofile], '(avant tout fork : voir « après origine » ; b2 ajoute des lignes légitimement)')
log('dossier', root)
if (!process.env.KEEP) fs.rmSync(root, { recursive: true, force: true })
process.exit(0)
