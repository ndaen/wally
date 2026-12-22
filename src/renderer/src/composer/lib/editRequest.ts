import type { ImageRef } from '@shared/model'
import type { Attachment } from '@shared/runner'
import { useSyncExternalStore } from 'react'
import { isSupportedImage } from './images'

/**
 * Bus des branches : un bouton du fil demande à la barre de prompt montée de préparer une branche, que l'envoi
 * crée. « Modifier » (`edit`) : le texte et les images du message deviennent la saisie. « Repartir d'ici »
 * (`fork`) : la saisie ne change pas, elle partira à la suite de cette réponse.
 * Une seule barre est montée à la fois, donc pas de clé. Sans abonné (session verrouillée, brouillon
 * vide, tour en cours), le bouton n'apparaît pas.
 */
export type EditRequest =
  /** `targetId` : le message modifié (`TranscriptItem.id`). */
  | { kind: 'edit'; targetId: string; text: string; attachments: Attachment[] }
  /** `targetId` : la réponse dont on repart ; la coupe se calcule à l'envoi (la session a pu avancer). */
  | { kind: 'fork'; targetId: string }

/** Ce que la barre envoie dans la branche. */
export interface BranchDraft {
  kind: EditRequest['kind']
  targetId: string
  text: string
  attachments: Attachment[]
}

type Listener = (request: EditRequest) => void

let listener: Listener | null = null
const watchers = new Set<() => void>()
const notify = () => {
  for (const w of watchers) w()
}

export function onEditRequest(next: Listener): () => void {
  listener = next
  notify()
  return () => {
    if (listener === next) {
      listener = null
      notify()
    }
  }
}

export function requestEdit(request: EditRequest): void {
  listener?.(request)
}

function subscribe(cb: () => void): () => void {
  watchers.add(cb)
  return () => watchers.delete(cb)
}

export function useHasEditTarget(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => listener !== null,
    () => false,
  )
}

/** Les images d'un message passé, redevenues des pièces jointes (celles que l'API ne lit pas sont écartées). */
export function imageAttachments(images: readonly ImageRef[]): Attachment[] {
  const result: Attachment[] = []
  for (const image of images) {
    const marker = 'base64,'
    const at = image.dataUrl.indexOf(marker)
    if (at < 0 || !isSupportedImage(image.mediaType)) continue
    result.push({
      kind: 'image',
      name: `image-${result.length + 1}`,
      mediaType: image.mediaType,
      data: image.dataUrl.slice(at + marker.length),
    })
  }
  return result
}
