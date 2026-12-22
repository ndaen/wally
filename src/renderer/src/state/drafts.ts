import { useSyncExternalStore } from 'react'
import { loadDraft, onDraftsChange } from './prefs'

/**
 * Quelles sessions ont du texte pas encore envoyé : un brouillon enregistré, ou l'édition d'un message
 * laissée en changeant de session (en mémoire seulement). La liste des sessions l'affiche.
 */

const edits = new Set<string>()
const watchers = new Set<() => void>()

/** La barre de prompt range (ou reprend) une édition en cours pour cette session. */
export function markParkedEdit(key: string, parked: boolean): void {
  if (edits.has(key) === parked) return
  if (parked) edits.add(key)
  else edits.delete(key)
  for (const w of watchers) w()
}

export function hasDraft(key: string): boolean {
  return edits.has(key) || loadDraft(key) !== ''
}

export function subscribeDrafts(cb: () => void): () => void {
  watchers.add(cb)
  const off = onDraftsChange(cb)
  return () => {
    watchers.delete(cb)
    off()
  }
}

export function useHasDraft(key: string): boolean {
  return useSyncExternalStore(subscribeDrafts, () => hasDraft(key))
}
