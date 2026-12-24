/**
 * Un « run » : une `query()` du SDK en mode streaming pour UNE session, gardée vivante entre deux
 * tours (spec §6). Il tient l'état montré au-dessus de la barre de prompt (`RunState`) et le pousse
 * par `onState` : tout de suite pour ce qui change l'interface (phase, demandes, file), au plus une
 * fois par `emitIntervalMs` pendant le streaming.
 *
 * Ordre réel des événements (CLI 2.1.333, fixtures `tests/fixtures/runner/`) :
 * - un tour : `session_state_changed: running` → `system/init` → stream + messages → `result` →
 *   `session_state_changed: idle`. Un prompt envoyé juste après le `result` voit encore passer
 *   l'`idle` du tour d'avant : la fin d'un tour se lit donc sur `result`, jamais sur `idle` ;
 * - une permission : `requires_action`, puis `canUseTool` ; la réponse débloque le tour ;
 * - Stop (`interrupt()`) pendant une permission : le SDK annule le signal de `canUseTool` (≈ 10 ms),
 *   le CLI écrit le refus puis « [Request interrupted…] » et rend un `result` d'erreur
 *   (`terminal_reason: aborted_tools`) qui n'est pas une erreur à montrer ;
 * - le CLI peut relancer seul un tour (fin d'un agent de fond, LESSONS) : `running` hors tour ;
 * - un message `shouldQuery: false` (mode shell `!cmd`, spike H1) rend `system/init` puis `result ""`
 *   (`num_turns: 0`, aucun `assistant`) : ce n'est pas un tour de Claude, voir `quietResults`.
 * Jamais de SIGKILL : `close()` du SDK (SIGTERM après 2 s si besoin, spike H5).
 */

import { existsSync } from 'node:fs'
import type {
  CanUseTool,
  Options,
  PermissionResult,
  Query,
  SDKMessage,
  SDKResultMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import type {
  Activity,
  ContextUsage,
  PendingRequest,
  PermissionModeChoice,
  RateLimit,
  RequestAnswer,
  RunPhase,
  RunSettings,
  RunState,
  ShellEntry,
} from '@shared/runner'
import { type ShellFn, shellDisplay, shellMessages } from '../shell'
import type { BranchPoint } from './branch'
import { settingSources } from './catalog'
import { LiveTail } from './live'
import type { OutgoingPrompt } from './prompt'
import { ABANDONED, buildRequest, type PermissionCall, toPermissionResult } from './requests'
import {
  emptyTasks,
  isTaskMessage,
  reduceTasks,
  runningBackground,
  runningTasks,
  stopRunning,
  taskList,
  taskShape,
} from './tasks'

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options?: Options }) => Query

export interface RunConfig {
  sessionId: string
  cwd: string
  /** Reprise d'une session existante (`resume`), sinon nouvelle session (`sessionId` imposé). */
  resume: boolean
  /**
   * Branchement (`resume` + `forkSession`) : le CLI ouvre une NOUVELLE session coupée à ce point ; son id arrive
   * par `system/init` (même mécanisme que `/clear`), la source n'est jamais écrite. Suppose `resume`.
   * `title` : écrit dès `init`, l'emporte sur celui de la source (spike F1).
   */
  fork?: BranchPoint & { title?: string }
  /** Réglages de départ, mode compris (résolu par le service). */
  settings: RunSettings & { mode: PermissionModeChoice }
  query: QueryFn
  /** CLI du terminal (absent : le CLI embarqué du SDK, spec §6). */
  cliPath?: string
  env: Record<string, string | undefined>
  /**
   * Dossier approuvé (`TrustStore`) : hooks, MCP et réglages de projet actifs. Sinon seuls les réglages
   * de l'utilisateur comptent, sans hooks ni MCP (le CLI les lance sans confirmation en mode SDK : spike B1).
   */
  trusted: boolean
  homeDir: string
  idleCloseMs: number
  emitIntervalMs: number
  onState: (state: RunState) => void
  /** `/clear` (ou sortie du plan avec effacement) : le run continue sous un autre id de session. */
  onSessionChanged: (previous: string) => void
  onClosed: () => void
  now?: () => number
}

const MODES: readonly string[] = ['default', 'acceptEdits', 'plan', 'auto'] satisfies PermissionModeChoice[]
const isModeChoice = (mode: unknown): mode is PermissionModeChoice =>
  typeof mode === 'string' && MODES.includes(mode)

/** File d'entrée du streaming : la `query()` la lit tant que le run vit. */
class PromptChannel implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = []
  private wake: (() => void) | null = null
  private ended = false

  push(message: SDKUserMessage): void {
    this.items.push(message)
    this.wake?.()
  }

  end(): void {
    this.ended = true
    this.wake?.()
  }

  async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    for (;;) {
      const next = this.items.shift()
      if (next) {
        yield next
        continue
      }
      if (this.ended) return
      await new Promise<void>((resolve) => {
        this.wake = resolve
      })
      this.wake = null
    }
  }
}

interface PendingEntry {
  request: PendingRequest
  call: PermissionCall
  resolve: (result: PermissionResult) => void
}

const API_ERRORS: Record<string, string> = {
  oauth_org_not_allowed: 'Ce compte n’est pas autorisé pour cette organisation.',
  account_on_hold: 'Le compte est suspendu.',
  verification_required: 'Le compte demande une vérification.',
  billing_error: 'Problème de facturation du compte.',
  rate_limit: 'Limite d’usage atteinte.',
  overloaded: 'L’API de Claude est surchargée : réessaie dans un moment.',
  invalid_request: 'Requête refusée par l’API.',
  model_not_found: 'Modèle introuvable.',
  server_error: 'Erreur du serveur de Claude.',
  max_output_tokens: 'Réponse coupée : longueur maximale atteinte.',
}

/** L'erreur d'API en français, avec le détail du CLI. `hasToken` : la connexion vient de `CLAUDE_CODE_OAUTH_TOKEN`. */
export function apiErrorText(error: string, detail: string, hasToken: boolean): string {
  if (error === 'authentication_failed') {
    const text = hasToken
      ? 'Connexion refusée : le jeton CLAUDE_CODE_OAUTH_TOKEN est invalide ou expiré.'
      : 'Claude Code n’est pas connecté, ou sa connexion a expiré : lance `claude auth login` dans un terminal, puis réessaie.'
    // « Please run /login » : cette commande n'existe pas dans Wally, et notre texte dit déjà quoi faire.
    return detail && !detail.includes('/login') ? `${text} (${detail})` : text
  }
  return `${API_ERRORS[error] ?? 'Erreur de l’API de Claude.'}${detail ? ` (${detail})` : ''}`
}

/** Texte d'une réponse fabriquée par le CLI (le détail de l'erreur d'API). */
function messageText(message: unknown): string {
  const content = (message as { content?: unknown } | null)?.content
  if (!Array.isArray(content)) return ''
  return content
    .map((b) => (b && typeof b === 'object' && 'text' in b && typeof b.text === 'string' ? b.text : ''))
    .join(' ')
    .trim()
}

function resultError(result: SDKResultMessage): string | undefined {
  if (!result.is_error) return undefined
  if (result.subtype === 'success')
    return result.result?.trim()
      ? `Claude a rencontré une erreur : ${result.result.trim()}`
      : 'Claude a rencontré une erreur.'
  if (result.subtype === 'error_max_turns') return 'Le tour s’est arrêté : nombre maximal d’étapes atteint.'
  if (result.subtype === 'error_max_budget_usd') return 'Le tour s’est arrêté : budget atteint.'
  // `[ede_diagnostic] …` accompagne tout arrêt ; ce n'est pas un message pour l'utilisateur.
  const details = result.errors.filter((e) => !e.startsWith('[ede_diagnostic]'))
  return details.length > 0
    ? `Le tour s’est arrêté sur une erreur : ${details.join(' ; ')}`
    : 'Le tour s’est arrêté sur une erreur.'
}

/** `rate_limit_event` : un état par fenêtre (`unifiedWindows`, sinon la fenêtre du message). */
function rateLimitsOf(info: unknown): RateLimit[] {
  const o = info && typeof info === 'object' ? (info as Record<string, unknown>) : {}
  const one = (window: string, raw: unknown): RateLimit[] => {
    const w = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    if (typeof w.utilization !== 'number') return []
    // `utilization` est une fraction (0,06 = 6 %) ; `resetsAt` en secondes.
    const limit: RateLimit = { window, percent: Math.round(w.utilization * 100) }
    if (typeof w.resetsAt === 'number') limit.resetsAt = w.resetsAt * 1000
    return [limit]
  }
  if (o.unifiedWindows && typeof o.unifiedWindows === 'object')
    return Object.entries(o.unifiedWindows).flatMap(([window, w]) => one(window, w))
  return typeof o.rateLimitType === 'string' ? one(o.rateLimitType, o) : []
}

const activityFor = (started: string, toolName?: string): Activity | undefined => {
  if (started === 'thinking' || started === 'redacted_thinking') return { kind: 'thinking' }
  if (started === 'text') return { kind: 'writing' }
  if (started === 'tool_use' || started === 'server_tool_use' || started === 'mcp_tool_use')
    return { kind: 'tool', toolName: toolName ?? 'outil' }
  return undefined
}

export class Run {
  /** Change quand le CLI ouvre une nouvelle session dans le même processus (`/clear`, spike `clear`). */
  sessionId: string
  readonly cwd: string
  readonly query: Query
  /** Résolue quand le processus est arrêté et l'état `closed` envoyé. */
  readonly done: Promise<void>

  private readonly config: RunConfig
  private readonly now: () => number
  private readonly input = new PromptChannel()
  private readonly tail = new LiveTail()
  private settings: RunSettings & { mode: PermissionModeChoice }
  /** Mode d'avant la planification : celui que reprend « Approuver » le plan. */
  private prePlanMode: Exclude<PermissionModeChoice, 'plan'> = 'default'
  /** `system/init` reçu : le CLI a démarré (ou repris) la session. */
  private ready = false
  private turnActive = false
  /** Uuids des messages vus par ce processus : un message inconnu dans le JSONL vient d'ailleurs. */
  private readonly seenUuids = new Set<string>()
  private stopRequested = false
  private turnStartedAt: number | undefined
  private activity: Activity | undefined
  /** Le premier `system/init` a donné son id à la session (fork : l'id du fork). */
  private adopted = false
  private pendingPrompt: OutgoingPrompt['pending'] | undefined
  private queue: { id: string; prompt: OutgoingPrompt }[] = []
  /** Commandes `!` (en cours, ou finies et pas encore relues dans le JSONL). */
  private shells: ShellEntry[] = []
  /** Arrêt de la commande `!` en cours (Stop). */
  private shellAbort: AbortController | null = null
  /** `result ""` à attendre pour des messages `shouldQuery: false` déjà poussés (2 par `!cmd`). */
  private quietResults = 0
  /** Messages d'une commande `!` finie pendant un tour : poussés à la fin de ce tour. */
  private deferredShell: SDKUserMessage[] = []
  /** Le tour courant a déjà montré du stream ou un message `assistant` : un `result` vide n'est alors pas muet. */
  private turnSawOutput = false
  /** Messages glissés dans le tour (steer) que le JSONL ne contient pas encore. */
  private steered: OutgoingPrompt['pending'][] = []
  /** Demandes en attente, dans l'ordre d'arrivée. */
  private requests = new Map<string, PendingEntry>()
  /** Tâches du run (agents, Bash) : voir `tasks.ts`. */
  private tasks = emptyTasks()
  private context: ContextUsage | undefined
  private rateLimits = new Map<string, RateLimit>()
  private error: string | undefined
  /** Ce que la dernière conversation relue contient déjà (élagage de `tail` et `pendingPrompt`). */
  private written: Record<string, number> = {}
  private writtenIds = new Set<string>()
  /** Commandes `!` que le JSONL contient déjà (`true` : avec leur sortie). */
  private writtenShells = new Map<string, boolean>()
  private stderrTail: string[] = []
  private isClosing = false
  private closed = false
  /** Id d'avant un `/clear`, annoncé une seule fois au renderer (le prochain état émis). */
  private replacedFrom: string | undefined
  private emitTimer: NodeJS.Timeout | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private queueSeq = 0

  constructor(config: RunConfig) {
    this.config = config
    this.now = config.now ?? Date.now
    this.sessionId = config.sessionId
    this.cwd = config.cwd
    this.settings = { ...config.settings }
    if (this.settings.mode === 'plan') this.prePlanMode = 'default'
    const { settings } = config
    const options: Options = {
      cwd: config.cwd,
      ...(config.resume ? { resume: config.sessionId } : { sessionId: config.sessionId }),
      ...(config.fork
        ? {
            forkSession: true,
            ...(config.fork.resumeAt ? { resumeSessionAt: config.fork.resumeAt } : {}),
            ...(config.fork.title ? { title: config.fork.title } : {}),
          }
        : {}),
      ...(config.cliPath ? { pathToClaudeCodeExecutable: config.cliPath } : {}),
      // Dossier approuvé : comme au terminal (CLAUDE.md, hooks, agents, skills, MCP : 83). Sinon la
      // couche « flag » coupe les hooks et `strictMcpConfig` les MCP du projet (spike B1).
      settingSources: settingSources(config.trusted),
      ...(config.trusted ? {} : { settings: { disableAllHooks: true }, strictMcpConfig: true }),
      thinking: { type: 'adaptive', display: 'summarized' },
      includePartialMessages: true,
      forwardSubagentText: true,
      perTaskStopAffordance: true,
      // Toujours explicite : omis, le SDK partirait en `auto` (et non en `default` comme le terminal).
      permissionMode: settings.mode,
      ...(settings.model ? { model: settings.model } : {}),
      ...(settings.effort ? { effort: settings.effort } : {}),
      // Jamais d'`allowedTools` : il court-circuiterait `canUseTool` (LESSONS).
      canUseTool: this.canUseTool,
      env: config.env,
      stderr: (data) => {
        const lines = data.split('\n').filter((l) => l.trim())
        this.stderrTail = [...this.stderrTail, ...lines].slice(-5)
      },
    }
    this.query = config.query({ prompt: this.input, options })
    this.done = this.pump()
  }

  /** Démarré avec les hooks et MCP du projet ? */
  get trusted(): boolean {
    return this.config.trusted
  }

  /** `close()` demandé ou processus arrêté : le run n'accepte plus rien. */
  get closing(): boolean {
    return this.isClosing
  }

  /** Rien en cours ni en attente : le processus peut être fermé sans rien perdre. */
  get quiet(): boolean {
    return (
      !this.isClosing &&
      !this.turnActive &&
      this.requests.size === 0 &&
      this.queue.length === 0 &&
      this.shellAbort === null &&
      runningBackground(this.tasks) === 0
    )
  }

  /** Vrai si ce processus a vu passer ce message (le sien ou celui d'un tour qu'il a mené). */
  knows(uuid: string): boolean {
    return this.seenUuids.has(uuid)
  }

  // ─── Commandes ────────────────────────────────────────────────────────────

  /** Envoie le prompt, ou le met en file d'attente pendant un tour (spec 38). */
  send(prompt: OutgoingPrompt): void {
    if (this.isClosing) throw new Error('Cette session vient de se fermer : renvoie le message.')
    if (this.turnActive || this.queue.length > 0 || this.shellAbort) {
      this.queue.push({ id: `q${++this.queueSeq}`, prompt })
      this.changed(true)
      return
    }
    this.startTurn(prompt)
  }

  /**
   * Steer : glisse le message dans le tour en cours, sans l'interrompre (`priority: 'next'`, vérifié en
   * réel : le CLI l'absorbe à la prochaine frontière d'outil, en pièce jointe `queued_command`, et le SDK
   * le relit comme un message `isQueuedCommand` de même uuid). Hors tour, c'est un envoi ordinaire. La file d'attente n'y change rien : elle
   * vise l'après-tour, le steer le tour présent.
   */
  steer(prompt: OutgoingPrompt): void {
    if (this.isClosing) throw new Error('Cette session vient de se fermer : renvoie le message.')
    if (!this.turnActive) {
      this.send(prompt)
      return
    }
    this.seenUuids.add(prompt.pending.uuid)
    this.steered.push(prompt.pending)
    this.input.push(prompt.message)
    this.changed(true)
  }

  /**
   * Mode shell (`!commande`) : exécute la commande (`exec`, dans le dossier de la session) puis envoie au
   * CLI DEUX messages `shouldQuery: false` (`<bash-input>`, `<bash-stdout>…`) : le CLI les écrit dans le JSONL
   * comme au terminal et Claude les voit au tour suivant, sans qu'aucun tour ne parte. Refusé pendant un
   * tour, une demande ou avec une file d'attente (décision de Noah : pas de `priority`, rien n'est mêlé au
   * tour). Rend la main quand la commande est finie.
   */
  async shell(command: string, ids: readonly [string, string], exec: ShellFn): Promise<void> {
    if (this.isClosing) throw new Error('Cette session vient de se fermer : renvoie la commande.')
    if (this.turnActive || this.requests.size > 0 || this.queue.length > 0)
      throw new Error(
        'Le mode shell n’est disponible qu’entre deux tours : attends que Claude ait fini (ou arrête-le).',
      )
    if (this.shellAbort) throw new Error('Une commande shell est déjà en cours.')
    const [inputId, outputId] = ids
    const abort = new AbortController()
    this.shellAbort = abort
    this.cancelIdle()
    this.seenUuids.add(inputId)
    this.seenUuids.add(outputId)
    this.shells.push({ uuid: inputId, command, running: true })
    this.changed(true)
    try {
      const result = await exec(command, { cwd: this.cwd, signal: abort.signal })
      if (this.isClosing) {
        this.shells = this.shells.filter((s) => s.uuid !== inputId)
        return
      }
      const [input, output] = shellMessages(command, result)
      this.shells = this.shells.map((s) =>
        s.uuid === inputId ? { ...s, running: false, output: shellDisplay(result) } : s,
      )
      const messages = [this.quietMessage(inputId, input), this.quietMessage(outputId, output)]
      // Un tour a démarré pendant la commande (prompt, relance du CLI) : les messages muets attendent sa
      // fin, jamais en plein tour (décision de Noah : pas de `priority`).
      if (this.turnActive) this.deferredShell.push(...messages)
      else this.pushQuiet(messages)
    } catch (e) {
      this.shells = this.shells.filter((s) => s.uuid !== inputId)
      throw e
    } finally {
      this.shellAbort = null
      const next = !this.isClosing && !this.turnActive ? this.queue.shift() : undefined
      if (next) this.startTurn(next.prompt)
      else {
        this.changed(true)
        this.scheduleIdle()
      }
    }
  }

  private pushQuiet(messages: SDKUserMessage[]): void {
    this.quietResults += messages.length
    for (const message of messages) this.input.push(message)
  }

  private quietMessage(uuid: string, text: string): SDKUserMessage {
    return {
      type: 'user',
      message: { role: 'user', content: text },
      parent_tool_use_id: null,
      uuid: uuid as NonNullable<SDKUserMessage['uuid']>,
      origin: { kind: 'human' },
      shouldQuery: false,
    }
  }

  removeQueued(queuedId: string): void {
    const before = this.queue.length
    this.queue = this.queue.filter((q) => q.id !== queuedId)
    if (this.queue.length !== before) this.changed(true)
  }

  /** Stop / Échap : arrête le tour seulement (les agents de fond continuent, `perTaskStopAffordance`). */
  async stop(): Promise<void> {
    // Une commande `!` en cours : Stop l'arrête (la sortie déjà reçue part quand même, marquée interrompue).
    this.shellAbort?.abort()
    if (!this.turnActive || this.isClosing) return
    this.stopRequested = true
    try {
      await this.query.interrupt()
    } catch {
      // Processus déjà arrêté : la fin du run le dira.
    }
  }

  /** Arrête une tâche en cours (agent ou Bash) sans toucher au tour ; sans effet si elle est finie. */
  async stopTask(taskId: string): Promise<void> {
    if (this.isClosing) return
    if (!runningTasks(this.tasks).some((t) => t.id === taskId)) return
    try {
      await this.query.stopTask(taskId)
    } catch {
      // Déjà finie ou processus arrêté : l'état suivra les événements.
    }
  }

  /** « Tout arrêter » : le tour s'il tourne (`interrupt()`), puis chaque tâche encore en cours. */
  async stopAll(): Promise<void> {
    await this.stop()
    for (const task of runningTasks(this.tasks)) await this.stopTask(task.id)
  }

  answer(requestId: string, answer: RequestAnswer): void {
    const entry = this.requests.get(requestId)
    if (!entry) throw new Error('Cette demande n’est plus en attente.')
    this.requests.delete(requestId)
    let result: PermissionResult
    try {
      result = toPermissionResult(entry.request, answer, entry.call, this.prePlanMode)
    } catch (e) {
      // La fenêtre a déjà grisé la carte : la demande ne doit pas rester en suspens. Refus sec
      // (le tour s'arrête, comme Échap), plutôt qu'un Claude bloqué sur une demande sans carte.
      entry.resolve(ABANDONED)
      this.changed(true)
      throw e
    }
    entry.resolve(result)
    // Un changement de mode accepté (plan approuvé, « Toujours » en acceptEdits) : le CLI le
    // confirmera par un `status`, on l'affiche sans attendre.
    if (result.behavior === 'allow')
      for (const update of result.updatedPermissions ?? [])
        if (update.type === 'setMode' && update.destination === 'session') this.applyMode(update.mode)
    this.changed(true)
  }

  /** Change modèle, effort ou mode du processus vivant (sans attendre le prochain tour). */
  async updateSettings(next: RunSettings): Promise<void> {
    if (this.isClosing) return
    try {
      await this.applySettings(next)
    } catch (e) {
      throw new Error(`Claude Code a refusé ce réglage : ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      this.changed(true)
    }
  }

  private async applySettings(next: RunSettings): Promise<void> {
    if (next.model !== undefined && next.model !== this.settings.model) {
      await this.query.setModel(next.model)
      this.settings.model = next.model
    }
    if (next.effort !== undefined && next.effort !== this.settings.effort) {
      // En cours de session, l'effort passe par la couche « flag » des réglages (vérifié en réel :
      // `getSettings().applied.effort` suit aussitôt, sans redémarrer le processus).
      await this.query.applyFlagSettings({ effortLevel: next.effort })
      this.settings.effort = next.effort
    }
    if (next.mode !== undefined && next.mode !== this.settings.mode) {
      const answer = await this.query.setPermissionMode(next.mode)
      this.applyMode(answer?.mode ?? next.mode)
    }
  }

  /** Arrête le processus (inactivité, fermeture de l'app) ; l'état `closed` suit. */
  close(): void {
    if (this.isClosing) return
    this.isClosing = true
    this.cancelIdle()
    this.shellAbort?.abort()
    this.input.end()
    this.query.close()
  }

  /** La conversation relue par SessionService : retire du direct ce que le JSONL contient déjà. */
  applyConversation(
    items: readonly { id: string; kind: string; output?: string; writtenBlocks?: Record<string, number> }[],
  ): void {
    const written: Record<string, number> = {}
    const ids = new Set<string>()
    const shellDone = new Map<string, boolean>()
    for (const item of items) {
      ids.add(item.id)
      if (item.kind === 'command') shellDone.set(item.id, item.output !== undefined)
      if (item.kind === 'turn' && item.writtenBlocks)
        for (const [id, n] of Object.entries(item.writtenBlocks)) written[id] = (written[id] ?? 0) + n
    }
    this.written = written
    this.writtenIds = ids
    this.writtenShells = shellDone
    if (this.prune()) this.changed(false)
  }

  // ─── État ─────────────────────────────────────────────────────────────────

  get phase(): RunPhase {
    if (this.closed) return 'closed'
    if (!this.ready) return 'starting'
    if (this.requests.size > 0) return 'waiting'
    return this.turnActive ? 'running' : 'idle'
  }

  state(): RunState {
    const state: RunState = {
      sessionId: this.sessionId,
      cwd: this.cwd,
      phase: this.phase,
      settings: { ...this.settings },
      requests: [...this.requests.values()].map((e) => e.request),
      queue: this.queue.map((q) => ({
        id: q.id,
        text: q.prompt.pending.text,
        attachments: q.prompt.attachments,
      })),
      tail: this.tail.snapshot(),
      tasks: taskList(this.tasks),
    }
    if (this.turnActive) {
      if (this.turnStartedAt !== undefined) state.turnStartedAt = this.turnStartedAt
      if (this.activity) state.activity = this.activity
      state.outputTokens = this.tail.outputTokens()
    }
    if (this.pendingPrompt) state.pendingPrompt = this.pendingPrompt
    if (this.steered.length > 0) state.steered = [...this.steered]
    if (this.shells.length > 0) state.shells = this.shells.map((s) => ({ ...s }))
    if (this.context) state.context = this.context
    if (this.rateLimits.size > 0) state.rateLimits = [...this.rateLimits.values()]
    if (this.error) state.error = this.error
    if (this.replacedFrom) state.replaces = this.replacedFrom
    return state
  }

  private changed(urgent: boolean): void {
    if (this.closed) return
    if (urgent || this.config.emitIntervalMs <= 0) this.flush()
    else this.emitTimer ??= setTimeout(() => this.flush(), this.config.emitIntervalMs)
  }

  private flush(): void {
    if (this.emitTimer) clearTimeout(this.emitTimer)
    this.emitTimer = null
    this.config.onState(this.state())
    this.replacedFrom = undefined
  }

  // ─── Tours ────────────────────────────────────────────────────────────────

  private startTurn(prompt: OutgoingPrompt): void {
    this.beginTurn()
    this.pendingPrompt = prompt.pending
    this.seenUuids.add(prompt.pending.uuid)
    this.input.push(prompt.message)
    this.changed(true)
  }

  /** Début d'un tour, lancé par nous ou relancé seul par le CLI. */
  private beginTurn(): void {
    this.cancelIdle()
    this.turnActive = true
    this.stopRequested = false
    this.turnStartedAt = this.now()
    this.activity = undefined
    this.error = undefined
    // Au plus tard au tour suivant, le direct du tour d'avant s'efface (le JSONL l'a depuis longtemps).
    this.tail.clear()
    this.pendingPrompt = undefined
    this.turnSawOutput = false
    // Un steer encore non écrit à la fin du tour précédent ne le sera sans doute jamais : on l'oublie.
    this.steered = []
  }

  private endTurn(result: SDKResultMessage): void {
    const aborted = result.terminal_reason?.startsWith('aborted') === true
    if (!this.stopRequested && !aborted) this.error ??= resultError(result)
    this.turnActive = false
    this.stopRequested = false
    this.activity = undefined
    this.turnStartedAt = undefined
    this.turnSawOutput = false
    void this.refreshContext()
    // Les messages d'une commande `!` finie pendant ce tour passent avant la file.
    if (this.deferredShell.length > 0 && !this.isClosing) this.pushQuiet(this.deferredShell.splice(0))
    // Une commande `!` en cours garde la file : `shell()` la dépilera à sa fin.
    const next = this.isClosing || this.shellAbort ? undefined : this.queue.shift()
    if (next) {
      this.startTurn(next.prompt)
      return
    }
    this.changed(true)
    this.scheduleIdle()
  }

  private async refreshContext(): Promise<void> {
    try {
      // `summary` : calculé sur l'usage du dernier appel, sans appel de comptage à l'API.
      const usage = await this.query.getContextUsage({ detail: 'summary' })
      this.context = {
        usedTokens: usage.totalTokens,
        windowTokens: usage.maxTokens,
        percent: Math.round(usage.percentage),
      }
      this.changed(false)
    } catch {
      // Processus arrêté entre-temps : on garde la dernière jauge.
    }
  }

  // ─── Messages du SDK ──────────────────────────────────────────────────────

  private async pump(): Promise<void> {
    try {
      for await (const message of this.query) this.handle(message)
      if (!this.isClosing && !this.error)
        this.error = `Claude Code s’est arrêté de lui-même.${this.stderrDetail()}`
    } catch (e) {
      if (!this.isClosing)
        this.error = `Claude Code s’est arrêté : ${e instanceof Error ? e.message : String(e)}${this.stderrDetail()}`
    } finally {
      this.finish()
    }
  }

  private stderrDetail(): string {
    const last = this.stderrTail.at(-1)?.trim()
    return last ? ` (${last.slice(0, 300)})` : ''
  }

  private handle(m: SDKMessage): void {
    // Les messages du fil ont le même uuid en direct et dans le JSONL (spike H7).
    if ((m.type === 'user' || m.type === 'assistant') && typeof m.uuid === 'string')
      this.seenUuids.add(m.uuid)
    switch (m.type) {
      case 'system':
        this.onSystem(m)
        return
      case 'stream_event': {
        if (m.parent_tool_use_id !== null) return // sous-agents : phase 5
        if (!this.turnActive) this.beginTurn()
        this.turnSawOutput = true
        const started = this.tail.onStreamEvent(m.event)
        if (started?.started) this.activity = activityFor(started.started, started.toolName) ?? this.activity
        this.prune()
        this.changed(false)
        return
      }
      case 'assistant': {
        if (m.parent_tool_use_id !== null) return
        if (!this.turnActive) this.beginTurn()
        this.turnSawOutput = true
        this.tail.onAssistant(m.message)
        if (m.error) {
          this.error = apiErrorText(
            m.error,
            messageText(m.message),
            Boolean(this.config.env.CLAUDE_CODE_OAUTH_TOKEN),
          )
        }
        for (const block of m.message.content)
          if (block.type === 'tool_use') this.activity = { kind: 'tool', toolName: block.name }
        this.prune()
        this.changed(false)
        return
      }
      case 'user': {
        // Résultat d'un outil du fil principal : Claude reprend la main, plus d'outil en cours.
        const content = m.message.content
        if (
          m.parent_tool_use_id === null &&
          Array.isArray(content) &&
          content.some((b) => b.type === 'tool_result')
        ) {
          this.activity = undefined
          this.changed(false)
        }
        return
      }
      case 'result':
        // `result ""` d'un message `shouldQuery: false` : ni tour, ni notification, ni jetons.
        if (this.quietResults > 0 && m.num_turns === 0 && !this.turnSawOutput) {
          this.quietResults--
          return
        }
        this.endTurn(m)
        return
      case 'rate_limit_event':
        for (const limit of rateLimitsOf(m.rate_limit_info)) this.rateLimits.set(limit.window, limit)
        this.changed(false)
        return
      default:
        return
    }
  }

  private onSystem(m: Extract<SDKMessage, { type: 'system' }>): void {
    switch (m.subtype) {
      case 'init':
        if (m.session_id !== this.sessionId) this.adoptSession(m.session_id)
        this.ready = true
        this.applyMode(m.permissionMode)
        this.changed(true)
        return
      case 'status':
        if (m.permissionMode) this.applyMode(m.permissionMode)
        if (m.status === 'compacting') this.activity = { kind: 'compacting' }
        else if (this.activity?.kind === 'compacting') this.activity = undefined
        this.changed(true)
        return
      case 'api_retry':
        this.activity = { kind: 'retrying', attempt: m.attempt }
        this.changed(false)
        return
      case 'session_state_changed':
        // Tour relancé par le CLI lui-même (fin d'un agent de fond) : il compte comme un tour.
        if (m.state === 'running' && this.ready && !this.turnActive && this.quietResults === 0) {
          this.beginTurn()
          this.changed(true)
        }
        return
      default:
        if (isTaskMessage(m)) this.onTask(m)
        return
    }
  }

  private onTask(m: Parameters<typeof reduceTasks>[1]): void {
    const before = this.tasks
    const hadBackground = runningBackground(before) > 0
    this.tasks = reduceTasks(before, m, this.now())
    if (this.tasks === before) return
    const bg = runningBackground(this.tasks)
    if (bg > 0) this.cancelIdle()
    else if (hadBackground || m.subtype === 'background_tasks_changed') this.scheduleIdle()
    // Début ou fin de tâche : tout de suite ; une simple progression suit le rythme normal.
    this.changed(taskShape(before) !== taskShape(this.tasks))
  }

  /** Nouvelle session dans le même processus : l'historique de l'ancienne ne vaut plus pour celle-ci. */
  private adoptSession(next: string): void {
    const previous = this.sessionId
    // Un fork démarre avec le prompt édité déjà parti : il appartient à la nouvelle session.
    const wasAdopted = this.adopted
    const forked = this.config.fork && !wasAdopted ? this.pendingPrompt : undefined
    this.adopted = true
    this.sessionId = next
    // `replaces` reste réservé à `/clear` : un fork s'ajoute à la source, il ne la remplace pas.
    this.replacedFrom = this.config.fork && !wasAdopted ? undefined : previous
    this.written = {}
    this.writtenIds = new Set()
    this.writtenShells = new Map()
    this.seenUuids.clear()
    this.pendingPrompt = forked
    if (forked) this.seenUuids.add(forked.uuid)
    this.steered = []
    this.shells = this.shells.filter((s) => s.running)
    this.config.onSessionChanged(previous)
  }

  private applyMode(mode: unknown): void {
    if (!isModeChoice(mode) || mode === this.settings.mode) return
    if (mode === 'plan' && this.settings.mode !== 'plan') this.prePlanMode = this.settings.mode
    this.settings.mode = mode
  }

  /** Retire `pendingPrompt` et les messages déjà écrits dans le JSONL. Vrai si ça a changé. */
  private prune(): boolean {
    let changed = this.tail.prune(this.written)
    if (this.pendingPrompt && this.writtenIds.has(this.pendingPrompt.uuid)) {
      this.pendingPrompt = undefined
      changed = true
    }
    const left = this.steered.filter((s) => !this.writtenIds.has(s.uuid))
    if (left.length !== this.steered.length) {
      this.steered = left
      changed = true
    }
    // Sortie vide : le JSONL n'a jamais de sortie à montrer, la commande seule suffit.
    const shells = this.shells.filter(
      (s) => s.running || !(this.writtenShells.get(s.uuid) || (this.writtenShells.has(s.uuid) && !s.output)),
    )
    if (shells.length !== this.shells.length) {
      this.shells = shells
      changed = true
    }
    return changed
  }

  // ─── Demandes ─────────────────────────────────────────────────────────────

  /** Une promesse sans délai : la demande attend l'utilisateur aussi longtemps qu'il faut (LESSONS). */
  private readonly canUseTool: CanUseTool = (toolName, input, options) =>
    new Promise<PermissionResult>((resolve) => {
      const { signal } = options
      if (signal.aborted) {
        resolve(ABANDONED)
        return
      }
      const call: PermissionCall = {
        toolName,
        input,
        toolUseID: options.toolUseID,
        ...(options.agentID ? { agentID: options.agentID } : {}),
        ...(options.suggestions ? { suggestions: options.suggestions } : {}),
        ...(options.blockedPath ? { blockedPath: options.blockedPath } : {}),
        ...(options.decisionReason ? { decisionReason: options.decisionReason } : {}),
        ...(options.title ? { title: options.title } : {}),
        ...(options.displayName ? { displayName: options.displayName } : {}),
        ...(options.description ? { description: options.description } : {}),
        ...(options.defaultToNo ? { defaultToNo: true } : {}),
        ...(options.suppressAlwaysAllowRule ? { suppressAlwaysAllowRule: true } : {}),
      }
      const request = buildRequest(call, {
        cwd: this.cwd,
        homeDir: this.config.homeDir,
        now: this.now(),
        exists: existsSync,
      })
      const entry: PendingEntry = { request, call, resolve }
      this.requests.set(request.id, entry)
      this.cancelIdle()
      // Stop, fin du processus : la demande disparaît (sa réponse tardive serait ignorée par le SDK).
      signal.addEventListener(
        'abort',
        () => {
          if (this.requests.get(request.id) !== entry) return
          this.requests.delete(request.id)
          resolve(ABANDONED)
          this.changed(true)
          this.scheduleIdle()
        },
        { once: true },
      )
      this.changed(true)
    })

  // ─── Fermeture ────────────────────────────────────────────────────────────

  /** Après une inactivité complète, le processus s'arrête : la session redevient libre au terminal. */
  private scheduleIdle(): void {
    this.cancelIdle()
    if (this.isClosing || this.turnActive || this.requests.size > 0 || runningBackground(this.tasks) > 0)
      return
    if (this.queue.length > 0 || this.shellAbort) return
    this.idleTimer = setTimeout(() => this.close(), this.config.idleCloseMs)
    this.idleTimer.unref?.()
  }

  private cancelIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  private finish(): void {
    this.isClosing = true
    this.cancelIdle()
    for (const entry of this.requests.values()) entry.resolve(ABANDONED)
    this.requests.clear()
    // La file et les steers non écrits restent dans l'état final : la fenêtre les rend à la barre de prompt.
    this.turnActive = false
    this.shellAbort?.abort()
    this.shells = this.shells.filter((s) => !s.running)
    // Plus aucun événement ne viendra (spike M3) : les tâches en cours sont arrêtées.
    this.tasks = stopRunning(this.tasks, this.now())
    this.input.end()
    this.closed = true
    if (this.emitTimer) clearTimeout(this.emitTimer)
    this.emitTimer = null
    // Le dernier état : `closed`, avec l'erreur éventuelle. Ensuite le run est oublié.
    this.config.onState(this.state())
    this.config.onClosed()
  }
}
