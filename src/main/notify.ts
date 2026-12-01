import { basename } from 'node:path'
import type { SessionSummary, SessionsUpdate } from '@shared/model'
import type { RunState } from '@shared/runner'

/** Le morceau d'`Electron.Notification` dont on se sert (remplacé par un double dans les tests). */
export interface NotificationLike {
  show(): void
  close(): void
  on(event: 'click' | 'close', listener: () => void): void
}

export interface NotifierDeps {
  create(options: { title: string; body: string }): NotificationLike
  /** Réglage « notifications » en vigueur. */
  enabled(): boolean
  /** Vrai si une fenêtre de Wally a le focus. */
  windowFocused(): boolean
  summary(sessionId: string): SessionSummary | undefined
  /** Clic sur une notification : ramener la fenêtre et sélectionner la session. */
  open(sessionId: string): void
  /** Pastille du Dock (`''` pour l'effacer). */
  setBadge(text: string): void
}

const WAITING = 'Claude attend ta réponse'
const DONE = 'Claude a fini'
const STOPPED = 'Claude s’est arrêté'

/** Raison affichée pour la demande en attente la plus récente d'un run. */
export function runWaitingReason(state: RunState): string {
  const request = state.requests.at(-1)
  if (request?.kind === 'permission') return `${WAITING} (permission : ${request.toolName})`
  if (request?.kind === 'question') return `${WAITING} (question)`
  if (request?.kind === 'plan') return `${WAITING} (plan à valider)`
  return WAITING
}

/**
 * Décide quand notifier, depuis les changements d'état (runs de Wally et sessions du terminal) :
 * transitions pures, sans effet de bord hors `deps`. Le premier état vu d'une session sert de
 * référence : jamais de notification pour ce qui existait déjà au démarrage.
 */
export class Notifier {
  /** Run → dernière phase vue et demandes déjà notifiées. */
  private readonly runs = new Map<string, { phase: RunState['phase']; seen: Set<string>; waiting: boolean }>()
  /** Session du terminal → dernier statut vu. */
  private readonly terminal = new Map<string, { status: string; waitingFor?: string }>()
  private readonly shown = new Map<string, NotificationLike>()
  /** Dernier texte posé sur la pastille (`null` : jamais posé). */
  private badge: string | null = null
  /** Sessions dont la notification visible est un « attend ta réponse ». */
  private readonly waitingShown = new Set<string>()

  constructor(private readonly deps: NotifierDeps) {}

  onRun(state: RunState): void {
    const id = state.sessionId
    if (state.phase === 'closed') {
      this.runs.delete(id)
      this.closeWaiting(id)
      this.updateBadge()
      return
    }
    const prev = this.runs.get(id)
    const seen = prev?.seen ?? new Set<string>()
    let fresh = false
    for (const request of state.requests) {
      if (seen.has(request.id)) continue
      seen.add(request.id)
      fresh = true
    }
    this.runs.set(id, { phase: state.phase, seen, waiting: state.phase === 'waiting' })
    this.updateBadge()
    if (state.requests.length === 0) this.closeWaiting(id)

    if (fresh && state.requests.length > 0) {
      this.notify(id, runWaitingReason(state), state.cwd)
      return
    }
    const turnEnded =
      prev?.phase === 'running' &&
      state.phase === 'idle' &&
      state.queue.length === 0 &&
      !state.tasks.some((task) => task.status === 'running')
    if (turnEnded) this.notify(id, state.error ? `${STOPPED} : ${state.error}` : DONE, state.cwd)
  }

  onSessions(update: SessionsUpdate): void {
    for (const id of update.removed) this.terminal.delete(id)
    for (const session of update.upserted) {
      const live = session.live
      if (live?.holder !== 'terminal') {
        this.terminal.delete(session.id)
        continue
      }
      const prev = this.terminal.get(session.id)
      this.terminal.set(session.id, { status: live.status, waitingFor: live.waitingFor })
      if (!prev) continue
      if (live.status === 'waiting' && prev.status !== 'waiting') {
        this.notify(session.id, live.waitingFor ? `${WAITING} (${live.waitingFor})` : WAITING, session.cwd)
      } else if (live.status === 'idle' && prev.status === 'busy') {
        this.notify(session.id, DONE, session.cwd)
      }
    }
    this.updateBadge()
  }

  /** Sessions qui attendent une réponse : runs de Wally en `waiting` + sessions du terminal en `waiting`. */
  waitingCount(): number {
    let count = 0
    for (const run of this.runs.values()) if (run.waiting) count++
    for (const t of this.terminal.values()) if (t.status === 'waiting') count++
    return count
  }

  /** Ferme les notifications visibles (à la fermeture de l'app). */
  dispose(): void {
    for (const n of this.shown.values()) n.close()
    this.shown.clear()
  }

  private updateBadge(): void {
    const count = this.waitingCount()
    const text = count > 0 ? String(count) : ''
    if (text === this.badge) return
    this.badge = text
    this.deps.setBadge(text)
  }

  /** La demande est traitée : la notification « attend ta réponse » n'a plus de sens. */
  private closeWaiting(sessionId: string): void {
    if (!this.waitingShown.delete(sessionId)) return
    this.shown.get(sessionId)?.close()
  }

  private notify(sessionId: string, reason: string, cwd: string): void {
    if (!this.deps.enabled() || this.deps.windowFocused()) return
    const summary = this.deps.summary(sessionId)
    const project = summary?.projectName ?? (basename(cwd) || 'Claude')
    // Une seule notification visible par session : la nouvelle ferme la précédente.
    this.shown.get(sessionId)?.close()
    const notification = this.deps.create({
      title: summary?.title ?? project,
      body: `${project} — ${reason}`,
    })
    this.shown.set(sessionId, notification)
    if (reason.startsWith(WAITING)) this.waitingShown.add(sessionId)
    else this.waitingShown.delete(sessionId)
    notification.on('click', () => this.deps.open(sessionId))
    notification.on('close', () => {
      if (this.shown.get(sessionId) === notification) this.shown.delete(sessionId)
    })
    notification.show()
  }
}
