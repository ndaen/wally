import type { RunState } from '@shared/runner'
import { useEffect, useRef, useState } from 'react'
import { restoreQueue } from '../composer/lib/queueRestore'

export type RunsBySession = ReadonlyMap<string, RunState>

/** Applique un état reçu. Un run fermé n'est gardé que s'il a une erreur à montrer. */
export function applyRunState(runs: RunsBySession, state: RunState): RunsBySession {
  const next = new Map(runs)
  if (state.replaces) next.delete(state.replaces) // `/clear` : le run vit désormais sous un autre id
  if (state.phase === 'closed' && !state.error) next.delete(state.sessionId)
  else next.set(state.sessionId, state)
  return next
}

/** Un run tombé avec des messages en attente : ils reviennent dans la barre de prompt, pas à la poubelle. */
function rescueQueue(state: RunState): void {
  if (state.phase !== 'closed') return
  const lost = (state.steered ?? []).map((s) => ({ id: s.uuid, text: s.text, attachments: s.images.length }))
  const all = [...lost, ...state.queue]
  if (all.length > 0) restoreQueue(state.sessionId, all)
}

/** Vrai si un tour tourne ou attend une réponse : un envoi part alors en file d'attente. */
export const isBusy = (run: RunState | undefined): boolean =>
  run?.phase === 'starting' || run?.phase === 'running' || run?.phase === 'waiting'

/** Les runs pilotés par l'app, chargés une fois puis tenus à jour par `runUpdated`. */
export function useRuns(onReplaced?: (previous: string, next: RunState) => void): RunsBySession {
  const replaced = useRef(onReplaced)
  replaced.current = onReplaced
  const [runs, setRuns] = useState<RunsBySession>(() => new Map())

  useEffect(() => {
    let alive = true
    let loaded = false
    const early: RunState[] = []
    // S'abonner avant de charger : aucun état ne se perd entre les deux.
    const unsubscribe = window.wally.onRunUpdated((state) => {
      rescueQueue(state)
      if (state.replaces) replaced.current?.(state.replaces, state)
      if (!loaded) early.push(state)
      else setRuns((current) => applyRunState(current, state))
    })
    window.wally
      .getRuns()
      .catch(() => [] as RunState[])
      .then((list) => {
        if (!alive) return
        let next: RunsBySession = new Map()
        for (const state of [...list, ...early]) next = applyRunState(next, state)
        loaded = true
        setRuns(next)
      })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [])

  return runs
}
