/**
 * Conversion PURE des entrées d'une session (messages du SDK ou lignes brutes des JSONL de
 * sous-agents) vers le modèle commun `Conversation` (src/shared/model.ts).
 *
 * Règles (vérifiées sur des sessions réelles, CLI 2.1.332) :
 * - les messages méta (`is_meta` du SDK, `isMeta` des lignes brutes) sont masqués ;
 * - un `tool_result` est rattaché à son `tool_use` (`ToolCall.result`), jamais affiché seul ;
 * - un `turn` regroupe toute la réponse de Claude entre deux prompts (plusieurs messages API) ;
 * - résumé de compaction (`isCompactSummary`) → item `compaction` ;
 * - commandes slash (`<command-name>`…) et mode shell (`<bash-input>`) → item `command`,
 *   leur sortie (`<local-command-stdout>`, `<bash-stdout>`) dans `output` ;
 * - interruption (« [Request interrupted by user…] ») et messages synthétiques → `notice` ;
 * - `<task-notification>` (y compris `isQueuedCommand`) n'est jamais un prompt : il met à jour
 *   l'agent visé (statut, rapport, usage) ou la carte de l'outil de fond visé (`completion`) ;
 *   `notice` seulement si l'appel visé est introuvable ;
 * - images → `dataUrl` ; sortie déportée (`<persisted-output>`) → `persistedPath` + aperçu.
 *
 * Aucun accès disque ici : tout se teste sur des fixtures.
 */
import { basename, dirname } from 'node:path'
import type {
  AgentNode,
  AgentStatus,
  AgentUsage,
  Conversation,
  ImageRef,
  ToolCall,
  ToolResult,
  TranscriptItem,
} from '@shared/model'
import { absolutePathArg } from '../files/paths'
import { isSessionId } from './paths'

// ─── Entrées ────────────────────────────────────────────────────────────────

/** Une entrée de transcription : `SessionMessage` du SDK ou ligne brute d'un JSONL de sous-agent. */
export interface TranscriptEntry {
  type: string
  uuid?: string
  timestamp?: string
  message?: unknown
  /** Forme du SDK (`getSessionMessages`). */
  is_meta?: boolean
  /** Forme des lignes brutes. */
  isMeta?: boolean
  isVisibleInTranscriptOnly?: boolean
  isCompactSummary?: boolean
  isQueuedCommand?: boolean
  isCompletedLocalCommand?: boolean
  origin?: unknown
}

/** Le `.meta.json` d'un sous-agent (non exposé par le SDK, spike H7). */
export interface SubagentMeta {
  agentType?: string
  description?: string
  toolUseId?: string
  parentAgentId?: string
  spawnDepth?: number
  model?: string
  requestShape?: string
  finished?: boolean
  stoppedByUser?: boolean
}

export interface SubagentTranscript {
  agentId: string
  meta?: SubagentMeta
  entries: TranscriptEntry[]
}

export interface ConversationInput {
  sessionId: string
  cwd: string
  main: readonly TranscriptEntry[]
  subagents: readonly SubagentTranscript[]
  /** Session tenue par un processus vivant : un agent sans statut final est alors « en cours ». */
  live: boolean
}

export interface TaskNotification {
  taskId?: string
  toolUseId?: string
  status?: string
  summary?: string
  /** `<result>` : le rapport final d'un agent de fond. */
  result?: string
  usage?: AgentUsage
  /** Horodatage (ms) de l'entrée qui porte la notification. */
  at?: number
}

export interface TranscriptBuild {
  items: TranscriptItem[]
  startsAtCompaction: boolean
  /** Tous les appels d'outils du fil, par id de `tool_use`. */
  toolCalls: Map<string, ToolCall>
  /** `agentId` → id du `tool_use` Agent/Task qui l'a lancé (lu dans le résultat de l'outil). */
  launchedAgents: Map<string, string>
  /** Usage lu dans le résultat d'un Agent/Task (avant nettoyage), par id de `tool_use`. */
  agentUsage: Map<string, AgentUsage>
  notifications: TaskNotification[]
  /** Premier modèle réel (hors `<synthetic>`) qui a répondu. */
  firstModel?: string
}

// ─── Petits outils de texte ─────────────────────────────────────────────────

type Rec = Record<string, unknown>
const asRecord = (v: unknown): Rec | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : undefined
const asString = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** Contenu du premier `<tag>…</tag>` (balise fermante absente : jusqu'à la fin). */
export function tagContent(text: string, tag: string): string | undefined {
  const open = `<${tag}>`
  const start = text.indexOf(open)
  if (start < 0) return undefined
  const from = start + open.length
  const end = text.indexOf(`</${tag}>`, from)
  return end < 0 ? text.slice(from) : text.slice(from, end)
}

/** Retire les `<tag>…</tag>` ; une balise ouvrante sans fermeture reste telle quelle. Linéaire (pas de regex). */
export function stripBlocks(text: string, tag: string): string {
  const open = `<${tag}>`
  const close = `</${tag}>`
  let out = ''
  let from = 0
  for (;;) {
    const start = text.indexOf(open, from)
    if (start < 0) break
    const end = text.indexOf(close, start + open.length)
    // Sans fermeture, plus aucune ne viendra : le reste est gardé.
    if (end < 0) break
    out += text.slice(from, start)
    from = end + close.length
  }
  return from === 0 ? text : out + text.slice(from)
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: les séquences ANSI commencent par ESC.
const ANSI_RE = /\u001b\[[0-?]*[ -/]*[@-~]/g
export const stripAnsi = (text: string): string => text.replace(ANSI_RE, '')

export const isAgentTool = (name: string): boolean => name === 'Agent' || name === 'Task'

const toTimestamp = (value: string | undefined): number | undefined => {
  if (!value) return undefined
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? undefined : ms
}

function toImageRef(block: Rec): ImageRef | undefined {
  const source = asRecord(block.source)
  if (!source) return undefined
  const mediaType = asString(source.media_type) ?? 'image/png'
  if (source.type === 'base64' && typeof source.data === 'string')
    return { mediaType, dataUrl: `data:${mediaType};base64,${source.data}` }
  // Seules les URL http(s) sont gardées (le renderer ne les charge qu'au clic) ; ni `file:` ni `javascript:`.
  if (source.type === 'url' && typeof source.url === 'string' && /^https?:\/\//i.test(source.url))
    return { mediaType, dataUrl: source.url }
  return undefined
}

/** Chemin déporté fiable : absolu, `…/<sessionId>/tool-results/<fichier>`. */
export function safePersistedPath(raw: string): string | undefined {
  let path: string
  try {
    path = absolutePathArg(raw)
  } catch {
    return undefined
  }
  // `absolutePathArg` normalise (`..` résolus) : il reste à exiger un fichier dans un `tool-results/`.
  return basename(dirname(path)) === 'tool-results' && isSessionId(basename(dirname(dirname(path))))
    ? path
    : undefined
}

/** `<persisted-output>` : le CLI a déporté la sortie complète dans `tool-results/` (spike H2). */
export function parsePersistedOutput(text: string): { path?: string; preview: string } | undefined {
  const inner = tagContent(text, 'persisted-output')
  if (inner === undefined) return undefined
  const rawPath = inner.match(/Full output saved to: (.+)$/m)?.[1]?.trim()
  const path = rawPath ? safePersistedPath(rawPath) : undefined
  const previewAt = inner.search(/Preview \([^)]*\):\n/)
  const preview = previewAt >= 0 ? inner.slice(inner.indexOf('\n', previewAt) + 1) : inner
  return { ...(path ? { path } : {}), preview: preview.replace(/\n+$/, '') }
}

/**
 * Bloc `<usage>` d'un résultat d'Agent (`subagent_tokens: 12794` sur des lignes) ou d'une notification
 * (`<subagent_tokens>11204</subagent_tokens>`). La clé des jetons est `subagent_tokens` (`total_tokens` accepté).
 */
export function parseUsage(text: string): AgentUsage | undefined {
  const block = tagContent(text, 'usage')
  if (block === undefined) return undefined
  const field = (names: string[]): number | undefined => {
    for (const name of names) {
      const m = new RegExp(`(?:<${name}>|\\b${name}:)\\s*(\\d+)`).exec(block)
      if (m?.[1]) return Number(m[1])
    }
    return undefined
  }
  const usage: AgentUsage = {}
  const tokens = field(['subagent_tokens', 'total_tokens'])
  const toolUses = field(['tool_uses'])
  const durationMs = field(['duration_ms'])
  if (tokens !== undefined) usage.tokens = tokens
  if (toolUses !== undefined) usage.toolUses = toolUses
  if (durationMs !== undefined) usage.durationMs = durationMs
  return Object.keys(usage).length > 0 ? usage : undefined
}

export function parseTaskNotification(text: string): TaskNotification | undefined {
  const inner = tagContent(text, 'task-notification')
  if (inner === undefined) return undefined
  const field = (tag: string) => tagContent(inner, tag)?.trim() || undefined
  const n: TaskNotification = {}
  const taskId = field('task-id')
  const toolUseId = field('tool-use-id')
  const status = field('status')
  const summary = field('summary')
  if (taskId) n.taskId = taskId
  if (toolUseId) n.toolUseId = toolUseId
  if (status) n.status = status
  if (summary) n.summary = summary
  // `<result>` précède `<usage>` : le rapport est lu sur la partie avant `<usage>` (il peut en parler).
  const usageAt = inner.lastIndexOf('<usage>')
  // Jusqu'au DERNIER `</result>` : un rapport qui cite la balise ne doit pas être tronqué.
  const body = usageAt >= 0 ? inner.slice(0, usageAt) : inner
  const resultStart = body.indexOf('<result>')
  if (resultStart >= 0) {
    const from = resultStart + '<result>'.length
    const end = body.lastIndexOf('</result>')
    const result = (end >= from ? body.slice(from, end) : body.slice(from)).trim()
    if (result) n.result = result
  }
  const usage = usageAt >= 0 ? parseUsage(inner.slice(usageAt)) : undefined
  if (usage) n.usage = usage
  return n
}

/** Texte que `cleanAgentResultText` met à la place du résultat « Async agent launched… ». */
const AGENT_LAUNCHED_TEXT = 'Agent lancé en arrière-plan.'

/**
 * Retire la fin `agentId: …` (+ `<usage>…</usage>`) d'un résultat d'agent. Équivaut à
 * `/\n?agentId: [^\n]*(?:\n<usage>[\s\S]*?<\/usage>)?\s*$/` mais reste linéaire.
 */
function stripAgentTrailer(text: string): string {
  const body = text.trimEnd()
  const marker = 'agentId: '
  // Le verdict ne dépend que de la fin de la ligne : après un échec, on reprend après elle (un
  // `agentId: ` répété sur une seule ligne ne relance pas la recherche du `\n`).
  for (let at = body.indexOf(marker); at >= 0; ) {
    const lineEnd = body.indexOf('\n', at)
    const trailer =
      lineEnd < 0 ||
      (body.startsWith('\n<usage>', lineEnd) &&
        body.endsWith('</usage>') &&
        lineEnd + '\n<usage>'.length <= body.length - '</usage>'.length)
    if (trailer) return text.slice(0, at > 0 && text[at - 1] === '\n' ? at - 1 : at)
    at = body.indexOf(marker, lineEnd + 1)
  }
  return text
}

/**
 * Résultat lisible d'un outil Agent/Task : le rapport final du sous-agent, sans l'enveloppe
 * du harness (« [Subagent hand-back] … The report follows: », lignes indentées) ni la fin
 * `agentId: …` / `<usage>`. Si le format est inconnu, le texte est rendu tel quel.
 */
export function cleanAgentResultText(text: string): string {
  if (text.startsWith('Async agent launched successfully')) return AGENT_LAUNCHED_TEXT
  const marker = 'The report follows:\n'
  const at = text.indexOf(marker)
  if (at >= 0) {
    const report = stripAgentTrailer(text.slice(at + marker.length))
      .split('\n')
      .map((line) => (line.startsWith('  ') ? line.slice(2) : line))
      .join('\n')
      .trim()
    return report || text
  }
  return stripAgentTrailer(text).trim() || text
}

const INTERRUPT_RE = /^\[Request interrupted by user( for tool use)?\]/

const isMeta = (e: TranscriptEntry): boolean =>
  e.is_meta === true || e.isMeta === true || e.isVisibleInTranscriptOnly === true

const originKind = (e: TranscriptEntry): string | undefined => asString(asRecord(e.origin)?.kind)

/** Statut d'une notification, ramené à celui d'une fin de tâche (inconnu : aucun). */
function completionStatus(
  status: string | undefined,
): NonNullable<ToolCall['completion']>['status'] | undefined {
  if (status === 'completed' || status === 'failed') return status
  if (status === 'stopped' || status === 'killed') return 'stopped'
  return undefined
}

function taskNoticeText(n: TaskNotification): string {
  const label =
    n.status === 'completed'
      ? 'Tâche de fond terminée'
      : n.status === 'failed'
        ? 'Tâche de fond en échec'
        : n.status === 'stopped' || n.status === 'killed'
          ? 'Tâche de fond arrêtée'
          : 'Tâche de fond'
  return n.summary ? `${label} : ${n.summary}` : label
}

// ─── Résultats d'outils ─────────────────────────────────────────────────────

const REJECTED_PREFIX = "The user doesn't want to proceed with this tool use."

/**
 * Le texte que le CLI renvoie au modèle quand l'utilisateur refuse ou interrompt un outil est
 * long et en anglais : on n'en garde que le sens (et la consigne de l'utilisateur s'il en a donné une).
 */
export function humanizeRejection(text: string): string {
  if (!text.startsWith(REJECTED_PREFIX)) return text
  if (text.includes('stopped while running')) return 'Interrompu par l’utilisateur.'
  const feedback = text.match(/the user said:\n([\s\S]+)$/)?.[1]?.trim()
  return feedback ? `Refusé par l’utilisateur : ${feedback}` : 'Refusé par l’utilisateur.'
}

function toToolResult(block: Rec): ToolResult {
  const content = block.content
  const texts: string[] = []
  const images: ImageRef[] = []
  if (typeof content === 'string') texts.push(content)
  else if (Array.isArray(content)) {
    for (const raw of content) {
      const item = asRecord(raw)
      if (!item) continue
      if (item.type === 'text' && typeof item.text === 'string') texts.push(item.text)
      else if (item.type === 'image') {
        const image = toImageRef(item)
        if (image) images.push(image)
      } else if (item.type === 'tool_reference' && typeof item.tool_name === 'string')
        texts.push(item.tool_name)
    }
  }
  let text = texts.join('\n')
  let persistedPath: string | undefined
  const persisted = parsePersistedOutput(text)
  if (persisted) {
    text = persisted.preview
    persistedPath = persisted.path
  }
  const toolError = tagContent(text, 'tool_use_error')
  if (toolError !== undefined) text = toolError.trim()
  const isError = block.is_error === true
  if (isError) text = humanizeRejection(text)
  const result: ToolResult = { isError, text }
  if (persistedPath) result.persistedPath = persistedPath
  if (images.length > 0) result.images = images
  return result
}

// ─── Fil de conversation ────────────────────────────────────────────────────

type TurnItem = Extract<TranscriptItem, { kind: 'turn' }>
type CommandItem = Extract<TranscriptItem, { kind: 'command' }>

/** Texte d'un message utilisateur (chaîne, ou blocs `text` joints). */
function userText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((b) => asRecord(b))
    .filter((b): b is Rec => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string)
    .join('\n')
}

/** Construit les items d'un fil (principal ou sous-agent) à partir de ses entrées, dans l'ordre. */
export function buildTranscript(entries: readonly TranscriptEntry[]): TranscriptBuild {
  const items: TranscriptItem[] = []
  const toolCalls = new Map<string, ToolCall>()
  const launchedAgents = new Map<string, string>()
  const agentUsage = new Map<string, AgentUsage>()
  const notifications: TaskNotification[] = []
  let firstModel: string | undefined
  let turn: TurnItem | null = null
  let lastCommand: CommandItem | null = null
  let fallbackId = 0

  const idOf = (e: TranscriptEntry) => e.uuid ?? `entry-${fallbackId++}`
  const base = (e: TranscriptEntry) => {
    const timestamp = toTimestamp(e.timestamp)
    return timestamp === undefined ? { id: idOf(e) } : { id: idOf(e), timestamp }
  }
  /** Ajoute un item qui coupe la réponse en cours (tout sauf la suite d'un tour). */
  const push = (item: TranscriptItem) => {
    items.push(item)
    turn = null
    lastCommand = item.kind === 'command' ? item : null
  }

  for (const entry of entries) {
    const message = asRecord(entry.message)

    if (entry.type === 'assistant') {
      if (!message) continue
      const model = asString(message.model)
      const rawContent = message.content
      const blocks = typeof rawContent === 'string' ? [{ type: 'text', text: rawContent }] : rawContent
      if (!Array.isArray(blocks)) continue

      if (model === '<synthetic>') {
        // Réponse fabriquée par le CLI (erreur d'API, « No response requested. ») : pas du Claude.
        const text = userText(blocks).trim()
        if (text && text !== 'No response requested.') push({ kind: 'notice', ...base(entry), text })
        continue
      }
      if (model && !firstModel) firstModel = model

      const messageId = asString(message.id)
      for (const raw of blocks) {
        const block = asRecord(raw)
        if (!block) continue
        if (!turn) {
          turn = { kind: 'turn', ...base(entry), blocks: [] }
          if (model) turn.model = model
          items.push(turn)
          lastCommand = null
        }
        // Le direct (`RunState.tail`) ne montre que les blocs pas encore écrits.
        if (messageId) {
          turn.writtenBlocks ??= {}
          turn.writtenBlocks[messageId] = (turn.writtenBlocks[messageId] ?? 0) + 1
        }
        if (block.type === 'text' && typeof block.text === 'string') {
          if (block.text.trim()) turn.blocks.push({ type: 'text', text: block.text })
        } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
          // Sans `display: 'summarized'`, le raisonnement arrive vide : rien à montrer.
          if (block.thinking.trim()) turn.blocks.push({ type: 'thinking', text: block.thinking })
        } else if (block.type === 'tool_use' && typeof block.id === 'string') {
          if (toolCalls.has(block.id)) continue
          const call: ToolCall = {
            id: block.id,
            name: asString(block.name) ?? 'outil',
            input: asRecord(block.input) ?? {},
          }
          toolCalls.set(call.id, call)
          turn.blocks.push({ type: 'tool', call })
        }
      }
      continue
    }

    if (entry.type !== 'user' || !message) continue
    const content = message.content

    if (entry.isCompactSummary) {
      const summary = stripBlocks(userText(content), 'system-reminder')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
      push({ kind: 'compaction', ...base(entry), summary })
      continue
    }

    // Résultats d'outils : rattachés à leur appel, ils font partie de la réponse en cours.
    if (Array.isArray(content) && content.some((b) => asRecord(b)?.type === 'tool_result')) {
      for (const raw of content) {
        const block = asRecord(raw)
        if (block?.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
        const call = toolCalls.get(block.tool_use_id)
        if (!call) continue
        const result = toToolResult(block)
        if (isAgentTool(call.name)) {
          const agentId = result.text.match(/agentId: ([\w-]+)/)?.[1]
          if (agentId) launchedAgents.set(agentId, call.id)
          // L'usage est dans la fin du texte, que le nettoyage retire.
          const usage = parseUsage(result.text)
          if (usage) agentUsage.set(call.id, usage)
          result.text = cleanAgentResultText(result.text)
        }
        call.result = result
      }
      const interrupted = userText(content).trim().match(INTERRUPT_RE)
      if (interrupted) push({ kind: 'notice', ...base(entry), text: interruptText(interrupted) })
      continue
    }

    if (isMeta(entry)) continue
    const text = userText(content)
    const trimmed = text.trim()

    // Fin d'une tâche de fond : jamais un message de l'utilisateur.
    if (originKind(entry) === 'task-notification' || trimmed.startsWith('<task-notification>')) {
      const n = parseTaskNotification(text)
      if (!n) continue
      const at = toTimestamp(entry.timestamp)
      if (at !== undefined) n.at = at
      notifications.push(n)
      const call = n.toolUseId ? toolCalls.get(n.toolUseId) : undefined
      // Notification d'agent : appel Agent/Task, ou `SendMessage` qui l'a relancé (même task-id =
      // agentId, tool-use-id de l'appel SendMessage), ou task-id d'un agent lancé dans ce fil.
      const forAgent =
        (call !== undefined && (isAgentTool(call.name) || call.name === 'SendMessage')) ||
        (n.taskId !== undefined && launchedAgents.has(n.taskId))
      if (!call && !forAgent) push({ kind: 'notice', ...base(entry), text: taskNoticeText(n) })
      else if (call && !forAgent) {
        // Fin d'une tâche de fond (Bash…) : elle va sur sa carte ; la dernière notification l'emporte.
        const status = completionStatus(n.status)
        if (status) call.completion = n.summary ? { status, summary: n.summary } : { status }
      }
      continue
    }

    const interrupted = trimmed.match(INTERRUPT_RE)
    if (interrupted) {
      push({ kind: 'notice', ...base(entry), text: interruptText(interrupted) })
      continue
    }

    const commandName = tagContent(text, 'command-name')?.trim()
    if (commandName) {
      const args = tagContent(text, 'command-args')?.trim()
      push({ kind: 'command', ...base(entry), name: commandName, ...(args ? { args } : {}) })
      continue
    }

    const stdout = tagContent(text, 'local-command-stdout')
    const stderr = tagContent(text, 'local-command-stderr')
    if (stdout !== undefined || stderr !== undefined) {
      attachOutput(stripAnsi([stdout, stderr].filter(Boolean).join('\n')).trim(), entry, false)
      continue
    }

    const bashInput = tagContent(text, 'bash-input')
    if (bashInput !== undefined) {
      push({ kind: 'command', ...base(entry), name: '!', args: bashInput.trim() })
      // Entrée fusionnée (`input\nstdout` en une seule, `priority: 'later'`, spike H1) : la sortie suit.
      const mergedOut = tagContent(text, 'bash-stdout')
      const mergedErr = tagContent(text, 'bash-stderr')
      if (mergedOut !== undefined || mergedErr !== undefined)
        attachOutput(stripAnsi([mergedOut, mergedErr].filter(Boolean).join('\n')).trim(), entry, true)
      continue
    }
    const bashOut = tagContent(text, 'bash-stdout')
    const bashErr = tagContent(text, 'bash-stderr')
    if (bashOut !== undefined || bashErr !== undefined) {
      attachOutput(stripAnsi([bashOut, bashErr].filter(Boolean).join('\n')).trim(), entry, true)
      continue
    }

    const images = Array.isArray(content)
      ? content
          .map((b) => asRecord(b))
          .filter((b): b is Rec => b?.type === 'image')
          .map(toImageRef)
          .filter((i): i is ImageRef => i !== undefined)
      : []
    const promptText = stripBlocks(text, 'system-reminder').trim()
    if (!promptText && images.length === 0) continue
    push({
      kind: 'prompt',
      ...base(entry),
      text: promptText,
      images,
      ...(entry.isQueuedCommand ? { queued: true } : {}),
    })
  }

  function attachOutput(output: string, entry: TranscriptEntry, shell: boolean): void {
    const target = lastCommand as CommandItem | null
    if (target && target.output === undefined && (target.name === '!') === shell) {
      if (output) target.output = output
      return
    }
    if (output) push({ kind: 'notice', ...base(entry), text: output })
  }

  // Un tour réduit à un raisonnement vide (interrompu juste après) n'a rien à montrer.
  const visible = items.filter((item) => item.kind !== 'turn' || item.blocks.length > 0)
  const build: TranscriptBuild = {
    items: visible,
    startsAtCompaction: visible[0]?.kind === 'compaction',
    toolCalls,
    launchedAgents,
    agentUsage,
    notifications,
  }
  if (firstModel) build.firstModel = firstModel
  return build
}

const interruptText = (match: RegExpMatchArray): string =>
  match[1] ? 'Interrompu par l’utilisateur pendant un outil' : 'Interrompu par l’utilisateur'

// ─── Conversation complète (fil principal + arbre des sous-agents) ─────────

/**
 * Agent de fond : `requestShape` du meta, sinon le résultat « lancé en arrière-plan ». Jamais
 * `input.run_in_background` : un paramètre omis veut dire « de fond » pour ce CLI.
 */
const isBackground = (meta: SubagentMeta | undefined, call: ToolCall | undefined): boolean =>
  meta?.requestShape === 'background' || call?.result?.text === AGENT_LAUNCHED_TEXT

/** La dernière entrée de l'agent est « [Request interrupted by user for tool use] ». */
function endsInterrupted(entries: readonly TranscriptEntry[]): boolean {
  // Une notification mise en file après l'interruption n'est pas une reprise du travail.
  let end = entries.length
  while (end > 0 && entries[end - 1]?.isQueuedCommand === true) end--
  const last = entries[end - 1]
  if (last?.type !== 'user') return false
  return INTERRUPT_RE.test(userText(asRecord(last.message)?.content).trim())
}

/**
 * Horodatage (ms) du dernier travail de l'agent : les pièces jointes (hooks, notifications en file)
 * ne comptent pas, elles peuvent suivre la fin d'une tâche de quelques secondes.
 */
const lastWorkTimestamp = (entries: readonly TranscriptEntry[]): number | undefined => {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    if (!entry || entry.type === 'attachment' || entry.isQueuedCommand === true) continue
    const t = toTimestamp(entry.timestamp)
    if (t !== undefined) return t
  }
  return undefined
}

/** Marge entre la dernière entrée de travail et sa notification de fin (écrite juste après, mesuré : 0 à 12 s après la fin). */
const STALE_MARGIN_MS = 500

/**
 * Relance par `SendMessage` : le CLI laisse `meta.finished` à vrai (7 cas réels, 1er déc. 2026) mais
 * le fichier de l'agent reprend après la notification de fin ; celle-ci est alors périmée.
 */
const isStale = (
  notification: TaskNotification | undefined,
  entries: readonly TranscriptEntry[],
): boolean => {
  if (notification?.at === undefined) return false
  const work = lastWorkTimestamp(entries)
  return work !== undefined && work > notification.at + STALE_MARGIN_MS
}

const lastTimestamp = (entries: readonly TranscriptEntry[]): number | undefined => {
  for (let i = entries.length - 1; i >= 0; i--) {
    const t = toTimestamp(entries[i]?.timestamp)
    if (t !== undefined) return t
  }
  return undefined
}

function agentStatus(
  meta: SubagentMeta | undefined,
  notification: TaskNotification | undefined,
  call: ToolCall | undefined,
  live: boolean,
  interrupted: boolean,
  stale = false,
): AgentStatus {
  if (meta?.stoppedByUser) return 'stopped'
  // Notification périmée (agent relancé) : ni elle ni `meta.finished` ne disent plus rien de l'état actuel.
  if (!stale && notification?.status === 'completed') return 'done'
  if (!stale && notification?.status && ['stopped', 'killed', 'failed'].includes(notification.status))
    return 'stopped'
  if (!stale && meta?.finished) return 'done'
  // Tué par `interrupt()` : ni `finished` ni `stoppedByUser` dans le meta, mais le fichier finit par l'interruption.
  if (interrupted) return 'stopped'
  // Agent au premier plan : son outil a rendu son résultat, il est donc fini.
  if (!stale && call?.result && !isBackground(meta, call)) return call.result.isError ? 'stopped' : 'done'
  // Ni fini ni arrêté : en cours si la session vit, sinon interrompu par la mort du processus (H3/H6).
  return live ? 'running' : 'unknown'
}

export function buildConversation(input: ConversationInput): Conversation {
  const main = buildTranscript(input.main)
  const subs = input.subagents.map((s) => ({ s, t: buildTranscript(s.entries) }))

  // Où se trouve chaque appel Agent/Task : `null` = fil principal, sinon l'agentId qui l'a émis.
  const callOwner = new Map<string, string | null>()
  const calls = new Map<string, ToolCall>()
  const launched = new Map<string, string>()
  const usages = new Map<string, AgentUsage>()
  const allNotifications: TaskNotification[] = []
  const collect = (t: TranscriptBuild, owner: string | null) => {
    for (const [id, call] of t.toolCalls) {
      calls.set(id, call)
      if (isAgentTool(call.name)) callOwner.set(id, owner)
    }
    for (const [agentId, toolUseId] of t.launchedAgents) launched.set(agentId, toolUseId)
    for (const [id, usage] of t.agentUsage) usages.set(id, usage)
    allNotifications.push(...t.notifications)
  }
  collect(main, null)
  for (const { s, t } of subs) collect(t, s.agentId)

  const keyOf = new Map<string, string>()
  for (const { s } of subs)
    keyOf.set(s.agentId, s.meta?.toolUseId ?? launched.get(s.agentId) ?? `agent-${s.agentId}`)
  // Une notification vise un agent par son task-id (= agentId, y compris celles d'une relance par
  // `SendMessage`, dont le tool-use-id est celui de l'appel SendMessage), sinon par son tool-use-id.
  // Par cible, la plus récente (`at`) l'emporte ; à égalité, la dernière dans l'ordre des fils.
  const notifications = new Map<string, TaskNotification>()
  for (const n of allNotifications) {
    const target = (n.taskId ? keyOf.get(n.taskId) : undefined) ?? n.toolUseId
    if (!target) continue
    const current = notifications.get(target)
    if (!current || (n.at ?? 0) >= (current.at ?? 0)) notifications.set(target, n)
  }
  const metaOf = new Map(subs.map(({ s }) => [s.agentId, s.meta]))

  const depthCache = new Map<string, number>()
  const depthOf = (agentId: string, seen: Set<string>): number => {
    const cached = depthCache.get(agentId)
    if (cached !== undefined) return cached
    const key = keyOf.get(agentId)
    const meta = metaOf.get(agentId)
    let depth: number
    // Le parent se lit d'abord dans la structure (qui a émis l'appel Agent), sinon dans le meta.json.
    const owner = key === undefined ? undefined : callOwner.get(key)
    const parent = owner !== undefined ? owner : meta?.parentAgentId
    if (owner === null) depth = 1
    else if (parent && keyOf.has(parent) && !seen.has(parent))
      depth = depthOf(parent, new Set(seen).add(agentId)) + 1
    else depth = meta?.spawnDepth ?? 1
    depthCache.set(agentId, depth)
    return depth
  }

  const agents: Record<string, AgentNode> = {}
  for (const { s, t } of subs) {
    const key = keyOf.get(s.agentId) as string
    const call = calls.get(key)
    const callInput = call?.input ?? {}
    const notification = notifications.get(key)
    const status = agentStatus(
      s.meta,
      notification,
      call,
      input.live,
      endsInterrupted(s.entries),
      isStale(notification, s.entries),
    )
    const background = isBackground(s.meta, call)
    const node: AgentNode = {
      toolUseId: key,
      agentId: s.agentId,
      status,
      depth: depthOf(s.agentId, new Set()),
      background,
      items: t.items,
    }
    // Parent : celui qui a émis l'appel Agent, sinon le meta.json ; absent = lancé par le fil principal.
    const owner = callOwner.get(key)
    const parentAgentId = owner !== undefined ? owner : s.meta?.parentAgentId
    const parentKey = parentAgentId ? keyOf.get(parentAgentId) : undefined
    if (parentKey && parentKey !== key) node.parentToolUseId = parentKey
    const startedAt = toTimestamp(s.entries.find((e) => e.timestamp)?.timestamp)
    if (startedAt !== undefined) node.startedAt = startedAt
    if (status !== 'running') {
      const endedAt = Math.max(lastTimestamp(s.entries) ?? 0, notification?.at ?? 0)
      if (endedAt > 0) node.endedAt = endedAt
    }
    const usage = notification?.usage ?? usages.get(key)
    if (usage) node.usage = usage
    const report =
      notification?.result ??
      (!background && call?.result && !call.result.isError ? call.result.text : undefined)
    if (report) node.report = report
    const agentType = s.meta?.agentType ?? asString(callInput.subagent_type)
    const description = s.meta?.description ?? asString(callInput.description)
    const model = t.firstModel ?? s.meta?.model ?? asString(callInput.model)
    if (agentType) node.agentType = agentType
    if (description) node.description = description
    if (model) node.model = model
    agents[key] = node
  }
  return {
    sessionId: input.sessionId,
    cwd: input.cwd,
    items: main.items,
    agents,
    startsAtCompaction: main.startsAtCompaction,
  }
}
