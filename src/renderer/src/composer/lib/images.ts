import type { Attachment, ImageMediaType } from '@shared/runner'

/**
 * Images jointes (34) : envoyées en base64 telles quelles si elles sont assez légères, sinon réduites
 * par un canvas. L'API refuse au-delà de 5 Mo encodés ; on vise moins de 3,5 Mo.
 */

export type ImageAttachment = Extract<Attachment, { kind: 'image' }>

export const MAX_IMAGE_BASE64 = 3_500_000
/** Côté le plus long d'une image réduite (l'API redimensionne de toute façon au-delà). */
export const REDUCED_MAX_SIDE = 2048

const SUPPORTED: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

export function isSupportedImage(type: string): type is ImageMediaType {
  return SUPPORTED.includes(type)
}

/** Longueur en base64 de `bytes` octets. */
export function base64Length(bytes: number): number {
  return Math.ceil(bytes / 3) * 4
}

/**
 * Ce qu'on fait d'un fichier : l'envoyer comme image telle quelle, le réduire (trop lourd, ou format
 * d'image que l'API ne lit pas), ou le joindre comme fichier (pas une image, ou SVG : du texte).
 */
export function imagePlan(type: string, size: number): 'as-is' | 'reduce' | 'file' {
  if (!type.startsWith('image/') || type === 'image/svg+xml') return 'file'
  if (isSupportedImage(type) && base64Length(size) <= MAX_IMAGE_BASE64) return 'as-is'
  return 'reduce'
}

/** Dimensions ramenées sous `maxSide`, proportions gardées ; jamais agrandies. */
export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= maxSide || longest === 0) return { width, height }
  const ratio = maxSide / longest
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) }
}

/** Côtés successifs à essayer : 2048, puis trois quarts à chaque fois, 5 essais au plus. */
export function reductionSides(width: number, height: number): number[] {
  const sides: number[] = []
  let side = Math.min(REDUCED_MAX_SIDE, Math.max(width, height))
  for (let i = 0; i < 5 && side >= 64; i++) {
    sides.push(Math.round(side))
    side *= 0.75
  }
  return sides
}

// ─── Navigateur seulement ───────────────────────────────────────────────────

function readAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      resolve(url.slice(url.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error ?? new Error('lecture impossible'))
    reader.readAsDataURL(blob)
  })
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('encodage impossible'))), type, quality)
  })
}

/**
 * Lit une image en pièce jointe, réduite si besoin (WebP, qui garde la transparence).
 * Lève si le navigateur ne sait pas la décoder (HEIC…) ou si elle reste trop lourde.
 */
export async function readImage(file: File, name = file.name || 'image.png'): Promise<ImageAttachment> {
  if (imagePlan(file.type, file.size) === 'as-is') {
    return { kind: 'image', name, mediaType: file.type as ImageMediaType, data: await readAsBase64(file) }
  }
  const bitmap = await createImageBitmap(file)
  try {
    for (const side of reductionSides(bitmap.width, bitmap.height)) {
      const { width, height } = fitWithin(bitmap.width, bitmap.height, side)
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, height)
      const blob = await encode(canvas, 'image/webp', 0.85)
      if (base64Length(blob.size) <= MAX_IMAGE_BASE64) {
        const reduced = name.replace(/\.[^.]+$/, '') || 'image'
        return {
          kind: 'image',
          name: `${reduced}.webp`,
          mediaType: 'image/webp',
          data: await readAsBase64(blob),
        }
      }
    }
  } finally {
    bitmap.close()
  }
  throw new Error('image trop lourde, même réduite')
}

/** URL d'affichage d'une image jointe (vignette). */
export function imageUrl(image: ImageAttachment): string {
  return `data:${image.mediaType};base64,${image.data}`
}
