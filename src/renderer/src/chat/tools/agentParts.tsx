import type { AgentNode, ToolCall } from '@shared/model'
import type { RunTask } from '@shared/runner'
import { Square } from 'lucide-react'
import { formatTokens } from '../../composer/lib/format'
import { useNow } from '../../state/useNow'
import { formatDuration, plural } from '../lib/format'
import { stateLabel, toolState } from '../lib/tools'
import { type BadgeState, cx } from '../ui'

export interface AgentDisplay {
  state: BadgeState
  label: string
}

/** Statut d'un agent d'après le seul fichier (panneau) : « interrompu » = pas fini et plus aucun processus. */
export function agentNodeDisplay(agent: AgentNode): AgentDisplay {
  switch (agent.status) {
    case 'running':
      return { state: 'running', label: 'En cours' }
    case 'stopped':
      return { state: 'stopped', label: 'Arrêté' }
    case 'unknown':
      return { state: 'stopped', label: 'Interrompu' }
    default:
      return { state: 'done', label: 'Terminé' }
  }
}

/**
 * Statut sur la carte : celui de l'agent s'il est en cours, arrêté ou interrompu. Un agent de fond
 * rend son résultat (« lancé ») tout de suite, donc un `unknown` sans run vivant est une interruption ;
 * un agent au premier plan qui a rendu son résultat est fini, même si son fichier n'a pas de fin.
 */
export function agentDisplay(call: ToolCall, agent: AgentNode | undefined): AgentDisplay {
  if (agent?.status === 'running' || agent?.status === 'stopped') return agentNodeDisplay(agent)
  // Fini dans le fichier avant que le résultat de l'outil n'arrive : pas « en cours ».
  if (agent?.status === 'done' && !call.result) return agentNodeDisplay(agent)
  if (agent?.status === 'unknown' && (agent.background || !call.result)) return agentNodeDisplay(agent)
  const state = toolState(call)
  return { state, label: stateLabel(call.name, state) }
}

/** Chrono qui avance chaque seconde (monté seulement tant que la tâche tourne). */
function LiveChrono({ since }: { since: number }) {
  const now = useNow(1000)
  return <span className="tabular-nums">{formatDuration(Math.max(0, now - since))}</span>
}

/**
 * Durée d'un agent ou d'une tâche : en direct de `startedAt` à maintenant tant qu'il tourne, sinon de
 * `startedAt` à `endedAt`, sinon la durée annoncée par le CLI.
 */
export function Chrono({
  running,
  startedAt,
  endedAt,
  durationMs,
}: {
  running: boolean
  startedAt?: number | undefined
  endedAt?: number | undefined
  durationMs?: number | undefined
}) {
  if (running && startedAt !== undefined) return <LiveChrono since={startedAt} />
  const ms = startedAt !== undefined && endedAt !== undefined ? endedAt - startedAt : durationMs
  return ms === undefined ? null : <span className="tabular-nums">{formatDuration(ms)}</span>
}

/** « 3 outils », « 12 k jetons », selon ce que le CLI a compté. */
export function UsageMeta({
  usage,
  narrowHidesTokens = false,
}: {
  usage: AgentNode['usage']
  /** Dans une carte étroite (conteneur < 640 px), les jetons passent après le reste. */
  narrowHidesTokens?: boolean
}) {
  return (
    <>
      {usage?.toolUses !== undefined && (
        <span className={narrowHidesTokens ? 'hidden @[560px]:inline' : undefined}>
          {plural(usage.toolUses, 'outil')}
        </span>
      )}
      {usage?.tokens !== undefined && (
        <span className={narrowHidesTokens ? 'hidden @[640px]:inline' : undefined}>
          {formatTokens(usage.tokens)} jetons
        </span>
      )}
    </>
  )
}

/** Bouton « Arrêter » discret (carré), pour une tâche qui tourne dans un run de Wally. */
export function StopButton({
  onStop,
  label = 'Arrêter',
  className,
}: {
  onStop: () => void
  label?: string
  className?: string
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        onStop()
      }}
      className={cx(
        'grid size-6 shrink-0 place-items-center rounded text-ink-faint hover:bg-hover hover:text-del',
        className,
      )}
    >
      <Square size={10} strokeWidth={2.25} fill="currentColor" />
    </button>
  )
}

/** Une tâche du run qui tourne encore. */
export const isRunning = (task: RunTask | undefined): task is RunTask => task?.status === 'running'
