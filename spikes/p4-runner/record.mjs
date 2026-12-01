// Phase 4 : enregistre des séquences RÉELLES du SDK (messages, appels de canUseTool, réponses,
// appels de contrôle) pour les fixtures des tests du runner. Jetable, pas du code de l'app.
//
// Usage (depuis ce dossier) :
//   WALLY_REC_DIR=<dossier hors dépôt> ../clean-env.sh node record.mjs <scénario>
// Scénarios : sonde, nouvelle, permission, refus, question, plan, reprise, agents, arret
// (agents et arret : phase 5, sous-agents ; ils mesurent aussi le délai flux → fichier).
// Tout tourne avec un CLAUDE_CONFIG_DIR temporaire (rien dans ~/.claude) et le modèle haiku.
// Le journal brut (non nettoyé) reste dans WALLY_REC_DIR ; `reduce.mjs` en tire les fixtures.
// Le token n'est jamais journalisé : on ne logge ni `env` ni les options complètes.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { query } from '../../node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs'

const REC = process.env.WALLY_REC_DIR
if (!REC) throw new Error('WALLY_REC_DIR manquant')
fs.mkdirSync(REC, { recursive: true })
const STATE_FILE = path.join(REC, 'state.json')
const CLI = path.join(os.homedir(), '.local/bin/claude')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ─── Dossiers jetables, gardés d'un scénario à l'autre (la reprise en a besoin) ───
function loadState() {
  if (fs.existsSync(STATE_FILE)) {
    const previous = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    if (fs.existsSync(previous.configDir) && fs.existsSync(previous.project)) return previous
  }
  const configDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wally-rec-config-')))
  const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wally-rec-projet-')))
  // Un hook SessionStart témoin : dit si une session (ou une sonde) déclenche les hooks de l'utilisateur.
  const hookLog = path.join(REC, 'hook-sessionstart.log')
  fs.writeFileSync(
    path.join(configDir, 'settings.json'),
    JSON.stringify(
      { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `cat >> ${hookLog}; echo >> ${hookLog}` }] }] } },
      null,
      2,
    ),
  )
  const state = { configDir, project, sessions: {} }
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))
  return state
}
const state = loadState()
const saveState = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))

const env = {
  ...process.env,
  CLAUDE_CONFIG_DIR: state.configDir,
  CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
}

const COMMON = {
  pathToClaudeCodeExecutable: CLI,
  settingSources: ['user', 'project', 'local'],
  thinking: { type: 'adaptive', display: 'summarized' },
  includePartialMessages: true,
  forwardSubagentText: true,
  perTaskStopAffordance: true,
  model: 'haiku',
  cwd: state.project,
}

// ─── Journal ───
function makeLog(name) {
  const file = path.join(REC, `${name}.raw.jsonl`)
  fs.writeFileSync(file, '')
  const t0 = Date.now()
  return (obj) => {
    const line = JSON.stringify({ ms: Date.now() - t0, at: Date.now(), ...obj })
    fs.appendFileSync(file, `${line}\n`)
    const short = line.length > 260 ? `${line.slice(0, 260)}…` : line
    if (obj.t !== 'msg' || obj.m?.type !== 'stream_event') console.log(short)
  }
}

function snapshot(label, log) {
  const list = (dir) => {
    try {
      return fs.readdirSync(dir, { recursive: true }).map(String)
    } catch {
      return []
    }
  }
  log({
    t: 'snapshot',
    label,
    projects: list(path.join(state.configDir, 'projects')),
    registry: list(path.join(state.configDir, 'sessions')).filter((f) => /^\d+\.json$/.test(f)),
    hookLines: fs.existsSync(path.join(REC, 'hook-sessionstart.log'))
      ? fs.readFileSync(path.join(REC, 'hook-sessionstart.log'), 'utf8').split('\n').filter(Boolean).length
      : 0,
  })
}

// ─── Une session pilotée : entrée streaming, canUseTool scripté, appels journalisés ───
async function run(name, options, script, log = makeLog(name)) {
  const queue = []
  let wake = null
  let closed = false
  const prompt = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        while (queue.length > 0) yield queue.shift()
        if (closed) return
        await new Promise((r) => {
          wake = r
        })
        wake = null
      }
    },
  }
  let onPermission = async () => ({ behavior: 'deny', message: 'pas prévu' })
  const permissionSeen = []
  const canUseTool = async (toolName, input, opts) => {
    const { signal, ...rest } = opts
    log({ t: 'permission', toolName, input, options: rest })
    signal.addEventListener('abort', () => log({ t: 'signal-aborted', toolUseID: opts.toolUseID }))
    for (const w of permissionSeen.splice(0)) w(toolName)
    const answer = await onPermission(toolName, input, opts)
    log({ t: 'answer', toolUseID: opts.toolUseID, answer })
    return answer
  }
  const q = query({
    prompt,
    options: { ...COMMON, ...options, canUseTool, env, stderr: (d) => log({ t: 'stderr', d: d.slice(0, 500) }) },
  })
  log({ t: 'options', options: { ...COMMON, ...options } })
  const waiters = []
  // État tenu à jour pour les scénarios de la phase 5 : fin réelle = idle ET plus aucune tâche de fond.
  const track = { results: 0, state: null, stateSince: 0, tasks: [], taskStarted: [], notifications: [] }
  const pump = (async () => {
    try {
      for await (const m of q) {
        log({ t: 'msg', m })
        // Mesure du délai flux → fichier : heure de réception de chaque message de sous-agent.
        if (m.parent_tool_use_id && m.uuid) log({ t: 'sub', uuid: m.uuid, type: m.type, parent: m.parent_tool_use_id })
        if (m.type === 'result') track.results++
        if (m.type === 'system' && m.subtype === 'session_state_changed') {
          track.state = m.state
          track.stateSince = Date.now()
        }
        if (m.type === 'system' && m.subtype === 'background_tasks_changed') track.tasks = m.tasks
        if (m.type === 'system' && m.subtype === 'task_started') track.taskStarted.push(m)
        if (m.type === 'system' && m.subtype === 'task_notification') track.notifications.push(m)
        for (const w of [...waiters])
          if (w.pred(m)) {
            waiters.splice(waiters.indexOf(w), 1)
            w.resolve(m)
          }
      }
      log({ t: 'end' })
    } catch (e) {
      log({ t: 'end', error: String(e?.message ?? e) })
    }
  })()
  const waitFor = (pred, ms = 180_000) =>
    new Promise((resolve, reject) => {
      waiters.push({ pred, resolve })
      setTimeout(() => reject(new Error('délai dépassé')), ms).unref()
    })
  const call = async (method, ...args) => {
    log({ t: 'call-start', name: method, args })
    try {
      const result = await q[method](...args)
      log({ t: 'call', name: method, args, result: result ?? null })
      return result
    } catch (e) {
      log({ t: 'call', name: method, args, error: String(e?.message ?? e) })
      return undefined
    }
  }
  const sent = []
  const send = (content, extra = {}) => {
    const uuid = randomUUID()
    const msg = { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, uuid, ...extra }
    log({ t: 'input', uuid, m: msg })
    sent.push(uuid)
    queue.push(msg)
    wake?.()
    return uuid
  }
  const isResult = (m) => m.type === 'result'
  let closeDone = false
  const closeNow = () => {
    closeDone = true
    log({ t: 'call-start', name: 'close', args: [] })
    q.close()
    closed = true
    wake?.()
  }
  const nextPermission = () => new Promise((r) => permissionSeen.push(r))
  try {
    await script({
      q,
      call,
      send,
      waitFor,
      isResult,
      log,
      nextPermission,
      track,
      closeNow,
      setPermission: (fn) => {
        onPermission = fn
      },
    })
  } finally {
    if (!closeDone) closeNow()
    await pump
  }
  return { log, sent }
}

// ─── Vérifications sur le JSONL écrit ───
function jsonlOf(sessionId) {
  const root = path.join(state.configDir, 'projects')
  for (const folder of fs.readdirSync(root)) {
    const file = path.join(root, folder, `${sessionId}.jsonl`)
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  }
  return []
}

function checkJsonl(sessionId, sent, log) {
  const lines = jsonlOf(sessionId)
  const users = lines.filter((l) => l.type === 'user')
  log({
    t: 'check',
    what: 'uuid des prompts dans le JSONL',
    sent,
    found: sent.map((u) => users.some((l) => l.uuid === u)),
    userLines: users.map((l) => ({
      uuid: l.uuid,
      content:
        typeof l.message?.content === 'string'
          ? l.message.content.slice(0, 120)
          : (l.message?.content ?? []).map((b) => b.type + (b.text ? `:${b.text.slice(0, 80)}` : '')),
      origin: l.origin,
      isMeta: l.isMeta,
    })),
    types: lines.map((l) => (l.type === 'attachment' ? `attachment:${l.attachment?.type}` : l.type)),
    assistantBlocks: lines
      .filter((l) => l.type === 'assistant')
      .map((l) => `${l.message?.id}:${(l.message?.content ?? []).map((b) => b.type).join('+')}`),
  })
}

// Petit PNG uni (16×16), pour la pièce jointe image.
function solidPng(r, g, b, size = 16) {
  const crc = (buf) => zlib.crc32(buf)
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(td) >>> 0)
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3).map((_, i) => [r, g, b][i % 3])])
  const raw = Buffer.concat(Array.from({ length: size }, () => row))
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
}

const REJECT = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file)."


// ─── Phase 5 : guetteur de fichiers, attentes et vérifications de processus ───
const slug = (p) => p.replace(/[^a-zA-Z0-9]/g, '-')

/** Attend qu'un prédicat soit vrai (sondage 100 ms). */
async function until(pred, ms = 120_000, what = 'condition') {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await pred()) return true
    await sleep(100)
  }
  throw new Error(`délai dépassé : ${what}`)
}

/** Fin réelle : idle ET background_tasks_changed vide, stable 3 s, après au moins `results` résultats. */
const untilDone = (track, results, ms = 180_000) =>
  until(
    () => track.results >= results && track.state === 'idle' && track.tasks.length === 0 && Date.now() - track.stateSince > 3000,
    ms,
    `fin réelle (results >= ${results}, idle, aucune tâche)`,
  )

/** Attend le `result` suivant (tour interrompu ou relancé), puis la fin réelle. */
async function settle(track, resultsBefore) {
  await until(() => track.results > resultsBefore, 60_000, 'result suivant')
  await untilDone(track, track.results)
}

const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0)

/** PIDs dont la ligne de commande contient `needle` (le chemin unique des ticks). */
function pidsOf(needle) {
  try {
    return execFileSync('pgrep', ['-f', needle], { encoding: 'utf8' }).split('\n').filter(Boolean)
  } catch {
    return []
  }
}

/**
 * Guetteur de la session : fs.watch + sondage 50 ms sur le dossier du projet. Journalise
 * - `write` : chaque changement de taille d'un JSONL (principal ou sous-agent) ou d'un .meta.json ;
 * - `uuid-file` : la première heure où chaque uuid apparaît dans un `agent-*.jsonl`.
 */
function watchSession(sessionId, log) {
  const projectDir = path.join(state.configDir, 'projects', slug(state.project))
  const sessionDir = path.join(projectDir, sessionId)
  const sizes = new Map()
  const offsets = new Map()
  const rest = new Map()
  const seen = new Set()
  const files = () => {
    const out = [path.join(projectDir, `${sessionId}.jsonl`)]
    const sub = path.join(sessionDir, 'subagents')
    try {
      for (const f of fs.readdirSync(sub)) if (/\.(jsonl|meta\.json)$/.test(f)) out.push(path.join(sub, f))
    } catch {}
    return out
  }
  const check = () => {
    const at = Date.now()
    for (const f of files()) {
      let size
      try {
        size = fs.statSync(f).size
      } catch {
        continue
      }
      if (sizes.get(f) === size) continue
      sizes.set(f, size)
      const name = path.relative(projectDir, f)
      log({ t: 'write', file: name, size, at })
      if (!/agent-.*\.jsonl$/.test(f)) continue
      const from = offsets.get(f) ?? 0
      if (size <= from) continue
      const fd = fs.openSync(f, 'r')
      const buf = Buffer.alloc(size - from)
      fs.readSync(fd, buf, 0, buf.length, from)
      fs.closeSync(fd)
      offsets.set(f, size)
      const text = (rest.get(f) ?? '') + buf.toString('utf8')
      const parts = text.split('\n')
      rest.set(f, parts.pop() ?? '')
      for (const line of parts) {
        const m = line.match(/"uuid":"([0-9a-f-]{36})"/)
        if (!m || seen.has(m[1])) continue
        seen.add(m[1])
        const type = line.match(/"type":"(\w+)"/)?.[1]
        log({ t: 'uuid-file', uuid: m[1], file: name, type, at })
      }
    }
  }
  const timer = setInterval(check, 50)
  const watchers = []
  const arm = () => {
    for (const dir of [projectDir, sessionDir]) {
      try {
        watchers.push(fs.watch(dir, { recursive: true }, check))
      } catch {}
    }
  }
  arm()
  // Les dossiers naissent avec la session : on réarme une fois créés.
  const rearm = setTimeout(() => {
    for (const w of watchers.splice(0)) w.close()
    arm()
  }, 3000)
  return () => {
    clearInterval(timer)
    clearTimeout(rearm)
    for (const w of watchers) w.close()
    check()
  }
}

/** Instantané des .meta.json de tous les agents de la session (meta complet journalisé : les journaux bruts restent hors dépôt). */
function metaSnapshot(sessionId, log, label) {
  const sub = path.join(state.configDir, 'projects', slug(state.project), sessionId, 'subagents')
  const metas = {}
  try {
    for (const f of fs.readdirSync(sub).filter((n) => n.endsWith('.meta.json')))
      metas[f.replace('.meta.json', '')] = JSON.parse(fs.readFileSync(path.join(sub, f), 'utf8'))
  } catch {}
  log({ t: 'metas', label, metas })
}

const allow = async () => ({ behavior: 'allow' })

// ─── Scénarios ───
const scenarios = {
  // Sonde du catalogue : aucune entrée, initializationResult, close. Coûte-t-elle quelque chose ?
  async sonde() {
    const log = makeLog('sonde-avant')
    snapshot('avant', log)
    const t0 = Date.now()
    const { log: l2 } = await run('sonde', { permissionMode: 'default', persistSession: false }, async ({ call, log }) => {
      await call('initializationResult')
      log({ t: 'mesure', initMs: Date.now() - t0 })
      snapshot('pendant', log)
      await call('supportedModels')
      await call('supportedCommands')
    })
    l2({ t: 'mesure', totalMs: Date.now() - t0 })
    await sleep(3000)
    snapshot('après', l2)
  },

  // Sonde sans effets : hooks coupés par la couche « flag », aucun serveur MCP lancé.
  async sonde2() {
    const t0 = Date.now()
    const { log } = await run(
      'sonde2',
      { persistSession: false, settings: { disableAllHooks: true }, strictMcpConfig: true },
      async ({ call, log }) => {
        snapshot('avant', log)
        await call('initializationResult')
        log({ t: 'mesure', initMs: Date.now() - t0 })
        snapshot('pendant', log)
      },
    )
    log({ t: 'mesure', totalMs: Date.now() - t0 })
    await sleep(3000)
    snapshot('après', log)
  },

  async nouvelle() {
    const sessionId = randomUUID()
    state.sessions.nouvelle = sessionId
    saveState()
    fs.writeFileSync(path.join(state.project, 'note.txt'), 'MOT-SECRET: GIRAFE\n')
    const { log, sent } = await run(
      'nouvelle',
      { sessionId, permissionMode: 'default' },
      async ({ call, send, waitFor, isResult, log }) => {
        await call('initializationResult')
        snapshot('init', log)
        send('Réfléchis brièvement : combien font 17 × 23 ? Réponds avec le nombre seul.')
        await waitFor(isResult)
        await call('getContextUsage', { detail: 'summary' })
        await call('applyFlagSettings', { effortLevel: 'low' })
        await call('getSettings')
        await call('setModel', 'haiku')
        send(`Quel mot suit MOT-SECRET dans @${state.project}/note.txt ? Réponds avec le mot seul.`)
        await waitFor(isResult)
        await call('getContextUsage', { detail: 'summary' })
        await call('getSettings')
      },
    )
    await sleep(500)
    checkJsonl(sessionId, sent, log)
  },

  // Permission Write acceptée en « Toujours » (updatedPermissions = suggestions, sans updatedInput).
  async permission() {
    const sessionId = randomUUID()
    state.sessions.permission = sessionId
    saveState()
    const { log, sent } = await run(
      'permission',
      { sessionId, permissionMode: 'default' },
      async ({ send, waitFor, isResult, setPermission, call }) => {
        setPermission(async (_tool, _input, opts) => {
          await sleep(400)
          return { behavior: 'allow', updatedPermissions: opts.suggestions ?? [] }
        })
        send(`Crée le fichier ${state.project}/a.txt contenant exactement OK, avec l'outil Write. Ne fais rien d'autre.`)
        await waitFor(isResult)
        await call('getContextUsage', { detail: 'summary' })
      },
    )
    log({ t: 'check', what: 'a.txt', exists: fs.existsSync(path.join(state.project, 'a.txt')) })
    checkJsonl(sessionId, sent, log)
  },

  // Refus avec consigne (le tour continue), puis Stop pendant une permission.
  async refus() {
    const sessionId = randomUUID()
    state.sessions.refus = sessionId
    saveState()
    const { log, sent } = await run(
      'refus',
      { sessionId, permissionMode: 'default' },
      async ({ send, waitFor, isResult, setPermission, call, nextPermission, log }) => {
        setPermission(async () => {
          await sleep(400)
          return {
            behavior: 'deny',
            message: `${REJECT} To tell you how to proceed, the user said:\nNe crée pas ce fichier, réponds juste NON.`,
          }
        })
        send(`Crée le fichier ${state.project}/b.txt contenant B, avec l'outil Write.`)
        await waitFor(isResult)
        // Stop pendant une permission : on ne répond pas, on interrompt.
        setPermission(
          (_tool, _input, opts) =>
            new Promise((resolve) => {
              opts.signal.addEventListener('abort', () => {
                // Réponse tardive, après l'annulation : le SDK doit l'ignorer sans erreur.
                setTimeout(() => resolve({ behavior: 'deny', message: 'trop tard' }), 200)
              })
            }),
        )
        const seen = nextPermission()
        send(`Crée le fichier ${state.project}/c.txt contenant C, avec l'outil Write.`)
        await seen
        await sleep(800)
        await call('interrupt')
        await waitFor(isResult)
        await sleep(1500)
        log({ t: 'check', what: 'c.txt', exists: fs.existsSync(path.join(state.project, 'c.txt')) })
      },
    )
    checkJsonl(sessionId, sent, log)
  },

  // AskUserQuestion : réponse (allow + updatedInput.answers), puis annulation (deny + interrupt).
  async question() {
    const sessionId = randomUUID()
    state.sessions.question = sessionId
    saveState()
    const { log, sent } = await run(
      'question',
      { sessionId, permissionMode: 'default' },
      async ({ send, waitFor, isResult, setPermission }) => {
        setPermission(async (tool, input) => {
          await sleep(400)
          if (tool !== 'AskUserQuestion') return { behavior: 'deny', message: 'Utilise AskUserQuestion.' }
          const q = input.questions[0]
          const choice = q.options.find((o) => /bleu/i.test(o.label)) ?? q.options[q.options.length - 1]
          return { behavior: 'allow', updatedInput: { ...input, answers: { [q.question]: choice.label } } }
        })
        send(
          "Utilise l'outil AskUserQuestion pour me demander ma couleur préférée, avec les options Rouge et Bleu. Ensuite réponds avec la couleur choisie, seule.",
        )
        await waitFor(isResult)
        setPermission(async () => {
          await sleep(400)
          return {
            behavior: 'deny',
            message: `${REJECT} STOP what you are doing and wait for the user to tell you how to proceed.`,
            interrupt: true,
          }
        })
        send(
          "Utilise l'outil AskUserQuestion pour me demander ma saison préférée (Été ou Hiver), puis réponds avec la saison choisie.",
        )
        await waitFor(isResult)
        await sleep(1500)
      },
    )
    checkJsonl(sessionId, sent, log)
  },

  // Mode plan : ExitPlanMode refusé avec consigne (continuer à planifier), puis approuvé en acceptEdits.
  async plan() {
    const sessionId = randomUUID()
    state.sessions.plan = sessionId
    saveState()
    let exits = 0
    const { log, sent } = await run(
      'plan',
      { sessionId, permissionMode: 'plan' },
      async ({ send, waitFor, isResult, setPermission, call }) => {
        setPermission(async (tool, _input, opts) => {
          await sleep(400)
          if (tool === 'ExitPlanMode') {
            exits++
            if (exits === 1)
              return {
                behavior: 'deny',
                message: `${REJECT} To tell you how to proceed, the user said:\nAjoute une étape : vérifier que le fichier existe.`,
              }
            return {
              behavior: 'allow',
              updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
            }
          }
          return { behavior: 'allow', updatedPermissions: opts.suggestions ?? [] }
        })
        send(
          `Prépare un plan très court pour créer le fichier ${state.project}/plan.txt contenant PLAN. Présente-le avec ExitPlanMode sans explorer le projet, puis exécute-le une fois approuvé.`,
        )
        await waitFor(isResult)
        await sleep(1500)
        await call('getSettings')
      },
    )
    log({ t: 'check', what: 'plan.txt', exists: fs.existsSync(path.join(state.project, 'plan.txt')) })
    checkJsonl(sessionId, sent, log)
  },

  // Reprise de la session « nouvelle » avec une image en pièce jointe.
  async reprise() {
    const sessionId = state.sessions.nouvelle
    if (!sessionId) throw new Error('lancer « nouvelle » d’abord')
    const { log, sent } = await run(
      'reprise',
      { resume: sessionId, permissionMode: 'default' },
      async ({ send, waitFor, isResult, call }) => {
        send([
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: solidPng(220, 20, 20) } },
          { type: 'text', text: 'De quelle couleur est cette image ? Et quel était le mot secret ? Réponds en deux mots.' },
        ])
        await waitFor(isResult)
        await call('getContextUsage', { detail: 'summary' })
      },
    )
    checkJsonl(sessionId, sent, log)
  },
  // Phase 5 : deux agents en parallèle (B en lance un de niveau 2), puis un agent de fond. Un seul prompt.
  async agents() {
    const sessionId = randomUUID()
    state.sessions.agents = sessionId
    saveState()
    const P = state.project
    const log = makeLog('agents')
    const stopWatch = watchSession(sessionId, log)
    const { sent } = await run(
      'agents',
      { sessionId, permissionMode: 'default' },
      async ({ call, send, setPermission, track, log }) => {
        setPermission(allow)
        await call('initializationResult')
        send(
          `Test très court. Ton dossier de travail est ${P} : ne crée ni ne modifie aucun fichier. ` +
            "Étape 1 : dans UN SEUL message, lance deux agents EN PARALLÈLE avec l'outil Agent (subagent_type general-purpose, model haiku, premier plan). " +
            "Agent A : il exécute avec Bash exactement `echo alpha` puis répond « alpha ». " +
            "Agent B : donne-lui mot pour mot ce prompt : « N'exécute JAMAIS Bash toi-même. Appelle l'outil Agent (subagent_type general-purpose, model haiku, premier plan) avec ce prompt : Exécute avec Bash exactement `echo beta`, puis réponds : beta. Une fois cet agent revenu, réponds : beta. » " +
            "Étape 2 : une fois A et B revenus, lance UN agent de fond (outil Agent avec run_in_background: true, subagent_type general-purpose, model haiku) qui exécute avec Bash exactement `echo gamma` puis répond « gamma ». " +
            'Étape 3 : réponds exactement « FIN ».',
        )
        // Fin réelle : 2 `result` (le CLI relance seul un tour après l'agent de fond), idle ET plus aucune tâche.
        await untilDone(track, 2)
        metaSnapshot(sessionId, log, 'fin')
      },
      log,
    )
    await sleep(1500)
    stopWatch()
    checkJsonl(sessionId, sent, log)
  },

  // Phase 5 : arrêts. (1) stopTask d'un agent de fond ; (2) interrupt + stopTask d'un Bash de fond
  // pendant qu'un agent tourne au premier plan ; (3) agent de fond puis close().
  async arret() {
    const sessionId = randomUUID()
    state.sessions.arret = sessionId
    saveState()
    const P = state.project
    const needle = `${P}/ticks-`
    const loop = (n, f) => `for i in $(seq 1 ${n}); do date >> ${P}/${f}; sleep 1; done`
    for (const f of ['a', 'b', 'c', 'd']) fs.rmSync(`${P}/ticks-${f}`, { force: true }) // dossier réutilisé d'un essai à l'autre
    const log = makeLog('arret')
    const stopWatch = watchSession(sessionId, log)
    const frozen = async (label, files, ms = 4000) => {
      const before = files.map((f) => lines(`${P}/${f}`))
      await sleep(ms)
      const after = files.map((f) => lines(`${P}/${f}`))
      log({ t: 'mark', what: `${label} : lignes avant/après ${ms} ms`, files, before, after, pids: pidsOf(needle) })
    }
    const { sent } = await run(
      'arret',
      { sessionId, permissionMode: 'default' },
      async ({ call, send, setPermission, track, closeNow, log }) => {
        setPermission(allow)
        await call('initializationResult')

        let mark = 0
        // (2, joué en premier) Bash de fond + agent au premier plan → interrupt() puis stopTask(Bash).
        mark = track.taskStarted.length
        const resultsBefore = track.results
        send(
          `Test très court, dossier de travail ${P}. Fais ces DEUX appels d'outils dans le MÊME message, dans cet ordre, sans attendre le résultat du premier : ` +
            `(1) Bash avec run_in_background: true et la commande exacte : ${loop(30, 'ticks-b')} ; ` +
            `(2) outil Agent avec run_in_background: false (écris-le explicitement), subagent_type general-purpose, model haiku, qui exécute avec Bash exactement : ${loop(20, 'ticks-c')} puis répond « FIN-C ». ` +
            'Ensuite réponds « OK ».',
        )
        const bgBash = () =>
          track.taskStarted.slice(mark).find((t) => t.task_type === 'local_bash' && t.is_backgrounded && !t.parent_task_id)
        await until(() => bgBash() && lines(`${P}/ticks-b`) >= 2 && lines(`${P}/ticks-c`) >= 2, 120_000, 'Bash de fond B et agent C')
        log({ t: 'mark', what: 'agent C au démarrage', agents: track.taskStarted.slice(mark).filter((t) => t.task_type === 'local_agent').map((t) => ({ id: t.task_id, bg: t.is_backgrounded })), tasks: track.tasks.map((t) => ({ id: t.task_id, type: t.task_type })) })
        const bash = bgBash()
        log({
          t: 'mark',
          what: 'avant interrupt (tâches vivantes)',
          bashTaskId: bash.task_id,
          tasks: track.tasks.map((t) => ({ id: t.task_id, type: t.task_type, parent: t.parent_task_id })),
          ticksB: lines(`${P}/ticks-b`),
          ticksC: lines(`${P}/ticks-c`),
        })
        await call('interrupt')
        log({ t: 'mark', what: 'après interrupt', ticksB: lines(`${P}/ticks-b`), ticksC: lines(`${P}/ticks-c`) })
        await call('stopTask', bash.task_id)
        log({ t: 'mark', what: 'après stopTask(Bash)', ticksB: lines(`${P}/ticks-b`), ticksC: lines(`${P}/ticks-c`) })
        await settle(track, resultsBefore)
        await frozen('(2) Bash de fond + agent premier plan', ['ticks-b', 'ticks-c'], 8000)
        metaSnapshot(sessionId, log, '(2)')

        // (1, joué en deuxième) agent de fond en boucle → stopTask dès 3 lignes.
        mark = track.taskStarted.length
        send(
          `Test très court, dossier de travail ${P}. Lance UN agent de fond (outil Agent avec run_in_background: true, subagent_type general-purpose, model haiku) ` +
            `dont la seule tâche est d'exécuter avec Bash, au premier plan dans l'agent, exactement : ${loop(30, 'ticks-a')} puis de répondre « FIN-A ». ` +
            'Après avoir lancé cet agent, réponds seulement « LANCÉ ».',
        )
        await until(() => track.taskStarted.slice(mark).some((t) => t.task_type === 'local_agent'), 120_000, 'agent de fond A')
        const agentA = track.taskStarted.slice(mark).find((t) => t.task_type === 'local_agent')
        await until(() => lines(`${P}/ticks-a`) >= 3, 120_000, '3 ticks-a')
        log({ t: 'mark', what: 'avant stopTask(agent A)', taskId: agentA.task_id, ticksA: lines(`${P}/ticks-a`) })
        const resultsAtStop = track.results
        await call('stopTask', agentA.task_id)
        await until(() => track.notifications.some((n) => n.task_id === agentA.task_id), 30_000, 'notification de A')
        await settle(track, resultsAtStop) // le CLI relance un tour après l'arrêt
        await frozen('(1) agent de fond arrêté', ['ticks-a'])
        metaSnapshot(sessionId, log, '(1)')

        // (3) agent de fond puis close().
        mark = track.taskStarted.length
        send(
          `Test très court, dossier de travail ${P}. Lance UN agent de fond (outil Agent avec run_in_background: true, subagent_type general-purpose, model haiku) ` +
            `dont la seule tâche est d'exécuter avec Bash, au premier plan dans l'agent, exactement : ${loop(30, 'ticks-d')} puis de répondre « FIN-D ». ` +
            'Après avoir lancé cet agent, réponds seulement « LANCÉ ».',
        )
        await until(() => track.taskStarted.slice(mark).some((t) => t.task_type === 'local_agent'), 120_000, 'agent de fond D')
        await until(() => lines(`${P}/ticks-d`) >= 2, 120_000, '2 ticks-d')
        metaSnapshot(sessionId, log, '(3) avant close')
        log({ t: 'mark', what: 'avant close', ticksD: lines(`${P}/ticks-d`), pids: pidsOf(needle) })
        closeNow()
      },
      log,
    )
    // Après close() : plus aucun événement (le journal le montre), fichiers figés, processus disparus ?
    await frozen('(3) après close', ['ticks-d'], 6000)
    metaSnapshot(sessionId, log, '(3) après close')
    const survivors = pidsOf(needle)
    if (survivors.length > 0) {
      log({ t: 'mark', what: 'processus survivants, nettoyés par SIGTERM', survivors })
      for (const pid of survivors) {
        try {
          process.kill(Number(pid), 'SIGTERM')
        } catch {}
      }
    }
    stopWatch()
    checkJsonl(sessionId, sent, log)
  },
}

const name = process.argv[2]
if (!scenarios[name]) throw new Error(`scénario inconnu : ${name}`)
await scenarios[name]()
console.log(`fini : ${name}`)
