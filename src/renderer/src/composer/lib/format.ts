import type { RunPhase, RunState } from '@shared/runner'
import { shortToolName } from '../../chat/lib/group'

/** Petits libellés de la barre de prompt : jetons, chrono, activité, limites d'usage. Pur. */

const NBSP = ' '

/** Un nombre à une décimale au plus, virgule française, sans « ,0 ». */
function decimal(value: number, digits: number): string {
  const fixed = value.toFixed(digits).replace(/\.?0+$/, '')
  return fixed.replace('.', ',')
}

/** « 850 », « 1,2 k », « 45 k », « 1,5 M ». */
export function formatTokens(n: number): string {
  const value = Math.max(0, Math.round(n))
  if (value < 1000) return String(value)
  if (value < 10_000) return `${decimal(value / 1000, 1)}${NBSP}k`
  if (value < 999_500) return `${Math.round(value / 1000)}${NBSP}k`
  return `${decimal(value / 1_000_000, 1)}${NBSP}M`
}

/** Chrono d'un tour : « 0 s », « 12 s », « 1 min 05 s », « 1 h 02 min ». */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}${NBSP}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}${NBSP}min ${String(seconds % 60).padStart(2, '0')}${NBSP}s`
  return `${Math.floor(minutes / 60)}${NBSP}h ${String(minutes % 60).padStart(2, '0')}${NBSP}min`
}

/** Un tour est en cours (Stop possible, ↵ met en file). */
export function isTurnActive(phase: RunPhase | undefined): boolean {
  return phase === 'starting' || phase === 'running' || phase === 'waiting'
}

/** Ce que fait Claude, pour l'indicateur d'activité (47) ; `null` hors d'un tour. */
export function activityLabel(run: Pick<RunState, 'phase' | 'activity'> | undefined): string | null {
  if (!run || !isTurnActive(run.phase)) return null
  if (run.phase === 'waiting') return 'Attend ta réponse'
  if (run.phase === 'starting') return 'Démarrage de Claude…'
  const activity = run.activity
  switch (activity?.kind) {
    case 'thinking':
      return 'Claude réfléchit…'
    case 'writing':
      return 'Écrit…'
    case 'tool':
      return `${shortToolName(activity.toolName)}…`
    case 'compacting':
      return 'Compacte la conversation…'
    case 'retrying':
      return activity.attempt > 1 ? `Nouvel essai (${activity.attempt})…` : 'Nouvel essai…'
    default:
      return 'Claude travaille…'
  }
}

const WINDOWS: Record<string, string> = {
  five_hour: '5 h',
  seven_day: '7 jours',
  seven_day_opus: '7 jours (Opus)',
  seven_day_sonnet: '7 jours (Sonnet)',
  seven_day_overage_included: '7 jours (dépassement compris)',
  overage: 'Dépassement',
}

/** Nom d'une fenêtre de limite d'usage (`five_hour` → « 5 h ») ; inconnue : telle quelle. */
export function rateLimitLabel(window: string): string {
  return WINDOWS[window] ?? window.replace(/_/g, ' ')
}

const clock = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })
const dayMonth = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' })

/**
 * « à 18:00 » le jour même, « le 3 déc. à 09:00 » sinon. Le SDK donne des secondes : une valeur
 * sous 10¹² est lue en secondes, au-dessus en millisecondes.
 */
export function resetLabel(resetsAt: number | undefined, now: number = Date.now()): string | null {
  if (resetsAt === undefined || !Number.isFinite(resetsAt) || resetsAt <= 0) return null
  const date = new Date(resetsAt < 1e12 ? resetsAt * 1000 : resetsAt)
  const time = clock.format(date)
  if (date.toDateString() === new Date(now).toDateString()) return `à ${time}`
  return `le ${dayMonth.format(date)} à ${time}`
}

/** Teinte d'une jauge selon son remplissage. */
export function gaugeTone(percent: number): 'normal' | 'warn' | 'danger' {
  if (percent >= 90) return 'danger'
  if (percent >= 75) return 'warn'
  return 'normal'
}
