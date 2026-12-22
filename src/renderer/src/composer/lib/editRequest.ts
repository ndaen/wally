import type { ImageRef } from '@shared/model'
import type { Attachment } from '@shared/runner'
import { useSyncExternalStore } from 'react'
import { isSupportedImage } from './images'

/**
 * Bus « Modifier » : le bouton d'un message passé demande à la barre de prompt montée d'entrer en mode
 * édition (le texte et les images du message deviennent la saisie ; l'envoi crée une branche).
 * Une seule barre est montée à la fois, donc pas de clé. Sans abonné (session verrouillée, brouillon
 * vide, tour en cours), le bouton n'apparaît pas.
 */
export interface EditRequest {
  /** Uuid de l'entrée du prompt édité (`TranscriptItem.id`). */
  atUuid: string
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
