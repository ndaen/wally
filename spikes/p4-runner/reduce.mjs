// Réduit les journaux bruts de `record.mjs` en fixtures nettoyées pour les tests du runner :
// tests/fixtures/runner/<scénario>.json. Jamais de chemin personnel, d'e-mail, de compte, de
// signature de réflexion ni de résultat de getSettings (il contient le chemin du hook témoin).
//
// Les `task_*`, `background_tasks_changed` et les messages à `parent_tool_use_id` non nul (phase 5) sont
// gardés comme tous les messages ; les appels de contrôle (dont `stopTask`) sont enregistrés comme les autres.
//
// Usage : WALLY_REC_DIR=<dossier des journaux> node reduce.mjs [scénario…]
// Ensuite : `./node_modules/.bin/biome format --write tests/fixtures/runner` (les fixtures sont formatées par Biome).
import fs from 'node:fs'
import path from 'node:path'

const REC = process.env.WALLY_REC_DIR
const OUT = new URL('../../tests/fixtures/runner/', import.meta.url).pathname
fs.mkdirSync(OUT, { recursive: true })
const state = JSON.parse(fs.readFileSync(path.join(REC, 'state.json'), 'utf8'))

const PROJECT = '/tmp/wally-projet'
const CONFIG = '/tmp/wally-config'
const slug = (p) => p.replace(/[^a-zA-Z0-9]/g, '-')
const strip = (p) => p.replace(/^\/private/, '')

/** Remplace tous les chemins et noms personnels dans le texte JSON. */
function scrub(text) {
  let s = text
  for (const [real, fake] of [
    [state.project, PROJECT],
    [state.configDir, CONFIG],
  ]) {
    s = s.split(real).join(fake).split(strip(real)).join(fake)
    s = s.split(slug(real)).join(slug(fake)).split(slug(strip(real))).join(slug(fake))
  }
  s = s.split(REC).join('/tmp/wally-rec')
  s = s.replace(/\/private\/tmp\/claude-\d+\/[^"\\\s]*/g, '/tmp/claude')
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, 'utilisateur@example.com')
  s = s.replace(/\bndaen\b/g, 'utilisateur').replace(/\/Users\/[^/"\\\s]+/g, '/Users/utilisateur')
  return s
}

const INIT_KEYS = ['type', 'subtype', 'cwd', 'session_id', 'tools', 'model', 'permissionMode', 'claude_code_version', 'uuid', 'effort']

/** Allège un message du SDK sans changer ce que le runner lit. */
function slim(m) {
  if (m.type === 'system' && m.subtype === 'init') return Object.fromEntries(INIT_KEYS.filter((k) => k in m).map((k) => [k, m[k]]))
  if (m.type === 'assistant') {
    for (const b of m.message.content) if (b.type === 'thinking') b.signature = 'signature-retiree'
  }
  if (m.type === 'stream_event') {
    const e = m.event
    if (e.type === 'content_block_delta' && e.delta?.type === 'signature_delta') e.delta.signature = 'signature-retiree'
    if (e.type === 'content_block_start' && e.content_block?.type === 'thinking') e.content_block.signature = ''
  }
  if (m.type === 'result') delete m.modelUsage
  return m
}

/**
 * Un chemin peut être coupé entre deux deltas du streaming : on nettoie le texte complet de chaque
 * bloc, puis on le redécoupe aux mêmes longueurs (le nombre et l'ordre des événements ne changent pas).
 */
function scrubDeltas(raw) {
  const blocks = new Map()
  let current = new Map() // parent_tool_use_id → id du message en cours
  for (const e of raw) {
    if (e.t !== 'msg' || e.m.type !== 'stream_event') continue
    const ev = e.m.event
    const parent = e.m.parent_tool_use_id ?? 'main'
    if (ev.type === 'message_start') current.set(parent, ev.message.id)
    if (ev.type !== 'content_block_delta') continue
    const field = { text_delta: 'text', thinking_delta: 'thinking', input_json_delta: 'partial_json' }[ev.delta.type]
    if (!field) continue
    const key = `${current.get(parent)}:${ev.index}`
    if (!blocks.has(key)) blocks.set(key, [])
    blocks.get(key).push({ delta: ev.delta, field })
  }
  for (const parts of blocks.values()) {
    const full = parts.map((p) => p.delta[p.field]).join('')
    let clean = scrubText(full)
    parts.forEach((p, i) => {
      const take = i === parts.length - 1 ? clean.length : Math.min(p.delta[p.field].length, clean.length)
      p.delta[p.field] = clean.slice(0, take)
      clean = clean.slice(take)
    })
  }
  current = null
}

/** Le même nettoyage que `scrub`, sur du texte brut (pas du JSON). */
function scrubText(text) {
  return JSON.parse(scrub(JSON.stringify(text)))
}

function slimCall(name, result) {
  if (result == null) return result
  if (name === 'getContextUsage') {
    const { totalTokens, maxTokens, rawMaxTokens, percentage, model } = result
    return { totalTokens, maxTokens, rawMaxTokens, percentage, model }
  }
  if (name === 'initializationResult') {
    const { commands, models, current_permission_mode, claude_code_version } = result
    return { commands, models, current_permission_mode, claude_code_version }
  }
  if (name === 'getSettings') return { applied: { effort: result.applied?.effort } }
  return result
}

function reduce(name, out = name) {
  const raw = fs
    .readFileSync(path.join(REC, `${name}.raw.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
  scrubDeltas(raw)
  const steps = []
  const pendingCalls = []
  let sessionId
  let options
  for (const e of raw) {
    switch (e.t) {
      case 'options':
        options = Object.fromEntries(Object.entries(e.options).filter(([k]) => k !== 'pathToClaudeCodeExecutable'))
        break
      case 'input': {
        const content = e.m.message.content
        const text = typeof content === 'string' ? content : content.filter((b) => b.type === 'text').map((b) => b.text).join('\n')
        const images = typeof content === 'string' ? 0 : content.filter((b) => b.type === 'image').length
        steps.push({ t: 'input', uuid: e.uuid, text, images })
        break
      }
      case 'msg':
        sessionId ??= e.m.session_id
        steps.push({ t: 'msg', m: slim(e.m) })
        break
      case 'permission':
        steps.push({ t: 'permission', toolName: e.toolName, input: e.input, options: e.options })
        break
      case 'answer':
        steps.push({ t: 'answer', toolUseID: e.toolUseID, answer: e.answer })
        break
      case 'signal-aborted':
        steps.push({ t: 'signal-aborted', toolUseID: e.toolUseID })
        break
      case 'call-start': {
        const step = { t: 'call', name: e.name, args: e.args }
        steps.push(step)
        if (e.name !== 'close') pendingCalls.push(step)
        break
      }
      case 'call': {
        const step = pendingCalls.find((s) => s.name === e.name && !('result' in s) && !('error' in s))
        if (step) {
          if ('error' in e) step.error = e.error
          else step.result = slimCall(e.name, e.result)
        }
        break
      }
      case 'end':
        steps.push(e.error ? { t: 'end', error: e.error } : { t: 'end' })
        break
      default:
        break // stderr, snapshot, check, mesure, mark, metas, sub, write, uuid-file : hors fixture
    }
  }
  const fixture = {
    scenario: out,
    note: 'Séquence réelle enregistrée par spikes/p4-runner/record.mjs (CLI 2.1.333, SDK 0.3.332, haiku), nettoyée par reduce.mjs.',
    sessionId,
    cwd: PROJECT,
    options,
    steps,
  }
  // Une étape par ligne : lisible et diffable.
  const body = [
    '{',
    ...Object.entries(fixture)
      .filter(([k]) => k !== 'steps')
      .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`),
    '  "steps": [',
    steps.map((s) => `    ${JSON.stringify(s)}`).join(',\n'),
    '  ]',
    '}',
    '',
  ].join('\n')
  const clean = scrub(body)
  JSON.parse(clean) // la fixture reste du JSON valide
  fs.writeFileSync(path.join(OUT, `${out}.json`), clean)
  console.log(`${out}.json : ${steps.length} étapes, ${Math.round(clean.length / 1024)} Ko`)
}

// Sans argument : tous les scénarios dont le journal existe. Avec arguments : ceux-là seulement
// (ex. `node reduce.mjs agents arret` pour ne pas toucher aux fixtures des phases précédentes).
// Un journal absent est signalé, jamais ignoré en silence.
const SCENARIOS = [
  ['nouvelle'],
  ['permission'],
  ['refus'],
  ['question'],
  ['plan'],
  ['reprise'],
  ['sonde2', 'sonde'],
  ['agents'],
  ['arret'],
]
const wanted = process.argv.slice(2)
for (const [name, out] of SCENARIOS) {
  if (wanted.length > 0 && !wanted.includes(out ?? name)) continue
  if (!fs.existsSync(path.join(REC, `${name}.raw.jsonl`))) {
    console.log(`${out ?? name} : journal absent, ignoré`)
    continue
  }
  reduce(name, out)
}
