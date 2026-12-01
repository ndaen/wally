import type { QueuedPrompt, RunState } from '@shared/runner'
import { Bot, CircleExclamationPoint, CornerDownRight, Paperclip, SquareTerminal, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useAgentControls } from '../chat/context'
import { Chrono } from '../chat/tools/agentParts'
import { cx } from '../chat/ui'
import { useNow } from '../state/useNow'
import { activityLabel, formatElapsed, formatTokens, isTurnActive } from './lib/format'

/** File d'attente (38) : les prompts tapés pendant un tour, retirables un par un. */
export function QueueList({ queue, onRemove }: { queue: QueuedPrompt[]; onRemove: (id: string) => void }) {
  return (
    <ul aria-label="File d’attente : partira à la fin du tour" className="flex flex-col gap-1">
      {queue.map((item) => (
        <li
          key={item.id}
          className="flex min-w-0 items-center gap-2 rounded-md border border-line bg-card py-1 pr-1 pl-2.5 text-[12px]"
        >
          <span title="Partira à la fin du tour en cours" className="flex shrink-0">
            <CornerDownRight size={12} strokeWidth={1.75} aria-hidden className="text-ink-faint" />
          </span>
          <span className="min-w-0 flex-1 truncate text-ink-body" title={item.text}>
            {item.text || <span className="text-ink-faint">(pièces jointes seulement)</span>}
          </span>
          {item.attachments > 0 && (
            <span
              className="flex shrink-0 items-center gap-0.5 text-[11px] text-ink-faint"
              title={`${item.attachments} pièce${item.attachments > 1 ? 's' : ''} jointe${item.attachments > 1 ? 's' : ''}`}
            >
              <Paperclip size={11} strokeWidth={1.75} aria-hidden />
              {item.attachments}
            </span>
          )}
          <button
            type="button"
            title="Retirer de la file"
            aria-label={`Retirer de la file : ${item.text.slice(0, 60)}`}
            onClick={() => onRemove(item.id)}
            className="grid size-6 shrink-0 place-items-center rounded text-ink-faint hover:bg-hover hover:text-ink"
          >
            <X size={13} strokeWidth={1.75} />
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Indicateur d'activité (47) : ce que fait Claude, depuis combien de temps, combien de jetons. */
export function ActivityLine({ run }: { run: RunState }) {
  const label = activityLabel(run)
  if (!label) return null
  return <ActiveLine run={run} label={label} />
}

function ActiveLine({ run, label }: { run: RunState; label: string }) {
  const now = useNow(1000)
  const waiting = run.phase === 'waiting'
  const elapsed = run.turnStartedAt !== undefined ? formatElapsed(now - run.turnStartedAt) : null
  const tokens = run.outputTokens ? formatTokens(run.outputTokens) : null
  return (
    <div className="flex min-w-0 items-center gap-2 px-1 text-[11.5px] text-ink-muted">
      <span
        aria-hidden
        className={cx(
          'size-1.5 shrink-0 rounded-full',
          waiting ? 'bg-warn' : 'bg-accent motion-safe:animate-pulse',
        )}
      />
      <span role="status" className={cx('truncate', waiting ? 'text-warn' : 'text-ink-soft')}>
        {label}
      </span>
      {elapsed && <span className="shrink-0 tabular-nums">· {elapsed}</span>}
      {tokens && (
        <span className="shrink-0 tabular-nums" title="Jetons produits pendant ce tour">
          · ↓ {tokens} jetons
        </span>
      )}
      {isTurnActive(run.phase) && (
        <span className="ml-auto shrink-0 pl-2 text-ink-faint">Échap pour arrêter</span>
      )}
    </div>
  )
}

/** Dernière erreur du run (démarrage impossible, erreur d'API…), effacée au prochain envoi. */
export function RunError({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex min-w-0 gap-2 rounded-lg border border-del/30 bg-del/[0.06] px-3 py-2 text-[12.5px] leading-[1.55] text-del"
    >
      <CircleExclamationPoint size={14} strokeWidth={1.75} aria-hidden className="mt-[2px] shrink-0" />
      <p className="max-h-32 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
        {message}
      </p>
    </div>
  )
}

/** Les tâches de fond du run qui tournent encore : agents et commandes lancés sans attendre. */
const backgroundChips = (run: RunState | undefined) =>
  (run?.tasks ?? []).filter(
    (t) => t.background && t.status === 'running' && (t.kind === 'agent' || t.kind === 'bash'),
  )

function confirmLabel(count: number, turn: boolean): string {
  if (turn) return count > 1 ? `Arrêter le tour et les ${count} tâches ?` : 'Arrêter le tour et la tâche ?'
  return `Arrêter les ${count} tâches ?`
}

/**
 * Bandeau des tâches de fond : une puce par tâche (type, description, chrono, × pour l'arrêter), et
 * « Tout arrêter » (confirmation d'un clic de plus dès qu'un tour tourne ou qu'il y a plusieurs tâches). Un clic sur
 * la puce d'un agent ouvre le panneau Agents sur lui. Échap et Stop n'arrêtent que le tour.
 */
export function BackgroundTasks({ run }: { run: RunState }) {
  const { stopAgent, stopAll, openAgentPanel, agentStartedAt } = useAgentControls()
  const tasks = backgroundChips(run)
  const [confirming, setConfirming] = useState(false)
  useEffect(() => {
    if (!confirming) return
    const timer = setTimeout(() => setConfirming(false), 3000)
    return () => clearTimeout(timer)
  }, [confirming])
  const count = tasks.length
  // « Tout arrêter » interrompt aussi le tour en cours : on confirme dès qu'il y a plus que cette seule tâche.
  const turn = isTurnActive(run.phase)
  useEffect(() => {
    if (count === 0) setConfirming(false)
  }, [count])
  if (count === 0) return null
  return (
    <section aria-label="Tâches de fond" className="flex min-w-0 items-start gap-2 px-1">
      <ul className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {tasks.map((task) => {
          const agent = task.kind === 'agent'
          const Icon = agent ? Bot : SquareTerminal
          const label = task.description || (agent ? 'Agent' : 'Commande')
          const body = (
            <>
              <Icon size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-muted" />
              <span className="max-w-[200px] truncate text-ink-body">{label}</span>
              <span className="shrink-0 text-ink-faint">
                <Chrono running startedAt={(agent && agentStartedAt(task.id)) || task.startedAt} />
              </span>
            </>
          )
          return (
            <li
              key={task.id}
              className="flex h-6 min-w-0 items-center rounded-md border border-line bg-card pr-0.5 text-[11.5px]"
            >
              {agent && task.toolUseId ? (
                <button
                  type="button"
                  title="Voir dans le panneau Agents"
                  onClick={() => task.toolUseId && openAgentPanel(task.toolUseId)}
                  className="flex h-full min-w-0 items-center gap-1.5 rounded-l-md pl-2 hover:bg-hover"
                >
                  {body}
                </button>
              ) : (
                <span className="flex min-w-0 items-center gap-1.5 pl-2">{body}</span>
              )}
              <button
                type="button"
                title="Arrêter cette tâche"
                aria-label={`Arrêter : ${label}`}
                onClick={() => stopAgent(task.id)}
                className="ml-1 grid size-5 shrink-0 place-items-center rounded text-ink-faint hover:bg-hover hover:text-del"
              >
                <X size={12} strokeWidth={1.75} />
              </button>
            </li>
          )
        })}
      </ul>
      <button
        type="button"
        onClick={() => {
          if ((count > 1 || turn) && !confirming) return setConfirming(true)
          setConfirming(false)
          stopAll()
        }}
        className={cx(
          'h-6 shrink-0 rounded-md px-2 text-[11.5px] hover:bg-hover',
          confirming ? 'text-del' : 'text-ink-muted hover:text-ink',
        )}
      >
        {confirming ? confirmLabel(count, turn) : 'Tout arrêter'}
      </button>
    </section>
  )
}
