import type { QueuedPrompt } from '@shared/runner'
import { loadDraft, saveDraft } from '../../state/prefs'

/**
 * File d'attente d'un run tombé : ses messages reviennent dans la barre de prompt (le brouillon de
 * la session) plutôt que d'être perdus. Pur sauf `restoreQueue`, qui écrit le brouillon.
 */

/** Le brouillon, puis chaque message en attente, séparés par une ligne vide. */
export function mergeQueueIntoDraft(draft: string, queue: readonly QueuedPrompt[]): string {
  const texts = queue.map((q) => q.text.trim()).filter(Boolean)
  return [draft.trim() ? draft.trimEnd() : '', ...texts].filter(Boolean).join('\n\n')
}

export function restoreNotice(queue: readonly QueuedPrompt[]): string {
  const files = queue.reduce((sum, q) => sum + q.attachments, 0)
  const base =
    queue.length > 1
      ? `${queue.length} messages en attente remis dans la barre`
      : 'Message en attente remis dans la barre'
  return files > 0 ? `${base} (les pièces jointes sont à rajouter)` : base
}

type Listener = (queue: readonly QueuedPrompt[]) => void
const listeners = new Map<string, Listener>()

/** La barre de prompt montée pour cette session reçoit la file elle-même (elle tient le texte à jour). */
export function onQueueRestored(sessionId: string, listener: Listener): () => void {
  listeners.set(sessionId, listener)
  return () => {
    if (listeners.get(sessionId) === listener) listeners.delete(sessionId)
  }
}

/** Remet la file dans la barre montée, sinon dans le brouillon enregistré de la session. */
export function restoreQueue(sessionId: string, queue: readonly QueuedPrompt[]): void {
  if (queue.length === 0) return
  const listener = listeners.get(sessionId)
  if (listener) listener(queue)
  else saveDraft(sessionId, mergeQueueIntoDraft(loadDraft(sessionId), queue))
}
