import type { GitStatus, ProjectChange } from '@shared/files'
import { useEffect, useState } from 'react'

/**
 * Le dossier de la session affichée, suivi par le processus principal (`watchProject`).
 *
 * Un seul abonnement IPC pour toute la fenêtre, redistribué ici : chaque dossier déplié et chaque
 * onglet écoute les changements sans multiplier les écouteurs d'`ipcRenderer`.
 */

type ChangeListener = (change: ProjectChange) => void
const changeListeners = new Set<ChangeListener>()
let stopIpc: (() => void) | null = null

export function onProjectChange(listener: ChangeListener): () => void {
  changeListeners.add(listener)
  stopIpc ??= window.wally.onProjectChanged((change) => {
    for (const fn of changeListeners) fn(change)
  })
  return () => {
    changeListeners.delete(listener)
    if (changeListeners.size === 0) {
      stopIpc?.()
      stopIpc = null
    }
  }
}

/** Vrai si le changement touche `path` (ou s'il faut tout relire). */
export function touches(change: ProjectChange, path: string): boolean {
  return change.paths === null || change.paths.includes(path)
}

/**
 * Fait suivre `root` par le processus principal tant que la session est affichée. Un seul appel
 * par changement (pas de `null` intermédiaire) : le processus principal remplace le suivi en cours,
 * et l'arrête de lui-même quand la fenêtre se ferme.
 */
export function useWatchProject(root: string | null): void {
  useEffect(() => {
    void window.wally.watchProject(root).catch(() => {})
  }, [root])
}

/** Statut Git du dossier : lu une fois, puis poussé par le processus principal à chaque changement. */
export function useGitStatus(root: string | null): GitStatus | null {
  const [state, setState] = useState<{ root: string | null; status: GitStatus | null }>({
    root: null,
    status: null,
  })

  useEffect(() => {
    if (!root) return
    let alive = true
    let pushed = false
    const stop = window.wally.onGitStatusUpdated((update) => {
      if (update.root !== root) return
      pushed = true
      setState({ root, status: update.status })
    })
    window.wally
      .getGitStatus(root)
      .then((status) => {
        if (alive && !pushed) setState({ root, status })
      })
      .catch(() => {
        if (alive && !pushed) setState({ root, status: null })
      })
    return () => {
      alive = false
      stop()
    }
  }, [root])

  // Le statut d'un autre dossier ne s'affiche jamais, même un instant après un changement de session.
  return state.root === root ? state.status : null
}
