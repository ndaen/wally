/**
 * Lecture d'un fichier pour la visionneuse (texte, image, PDF…) et diff par rapport au HEAD.
 * Pur Node, sans Electron : le protocole `wally-file:` (src/main/protocol.ts) réutilise
 * `viewableMediaType` pour ne servir que les images et les PDF.
 */
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { extname } from 'node:path'
import { type FileContent, type FileDiff, fileUrl } from '@shared/files'
import { type GitOptions, readAtHead } from './git'
import { errorCode, fsErrorMessage } from './paths'

/**
 * Lecture seule, non bloquante : ouvrir une fifo en lecture attendrait un écrivain indéfiniment.
 * Sans effet sur un fichier ordinaire ; le `stat` qui suit écarte tout ce qui n'en est pas un.
 */
const OPEN_FLAGS = constants.O_RDONLY | constants.O_NONBLOCK

/** Au-delà, un texte n'est pas lu (`too-large`) ni comparé (`binary` dans un diff). */
export const MAX_TEXT_BYTES = 10 * 1024 * 1024
/** Un octet nul dans ce début de fichier : binaire (même règle que git). */
const SNIFF_BYTES = 8 * 1024

/** Formats que Chromium affiche lui-même, par extension. */
const MEDIA_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.pdf': 'application/pdf',
}

/** Type MIME d'une image ou d'un PDF affichable ; `null` pour tout le reste. */
export function viewableMediaType(path: string): string | null {
  return MEDIA_TYPES[extname(path).toLowerCase()] ?? null
}

/**
 * Chemin réel (liens suivis) d'une image ou d'un PDF, avec son type : le type se juge sur la cible,
 * pas sur le nom du lien (`leurre.png` → `~/.ssh/id_rsa` ne passe pas). `null` si absent ou refusé.
 */
export async function realViewablePath(path: string): Promise<{ path: string; mediaType: string } | null> {
  const real = await realpath(path).catch(() => null)
  if (!real) return null
  const mediaType = viewableMediaType(real)
  return mediaType ? { path: real.normalize('NFC'), mediaType } : null
}

export const isBinary = (bytes: Buffer): boolean => bytes.subarray(0, SNIFF_BYTES).includes(0)

/** UTF-8, caractères invalides remplacés, BOM retiré (CodeMirror l'afficherait). */
export function decodeText(bytes: Buffer): string {
  const text = bytes.toString('utf8')
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/**
 * Lit `path` (absolu et normalisé). `missing` et `directory` sont des réponses, pas des erreurs ;
 * toute autre erreur (accès refusé…) se lève avec un message français.
 */
export async function readFile(path: string, limit = MAX_TEXT_BYTES): Promise<FileContent> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(path, OPEN_FLAGS)
  } catch (e) {
    const code = errorCode(e)
    if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'missing', path }
    if (code === 'EISDIR') return { kind: 'directory', path }
    throw new Error(fsErrorMessage(e, path))
  }
  try {
    // Le stat du descripteur ouvert : taille et date de ce qu'on lit vraiment.
    const s = await handle.stat()
    if (s.isDirectory()) return { kind: 'directory', path }
    const base = { path, size: s.size, mtimeMs: s.mtimeMs }
    // Fifo, socket, périphérique : les lire bloquerait.
    if (!s.isFile()) return { ...base, kind: 'binary' }
    const mediaType = viewableMediaType(path)
    if (mediaType === 'application/pdf') return { ...base, kind: 'pdf', url: fileUrl(path, s.mtimeMs) }
    if (mediaType) return { ...base, kind: 'image', mediaType, url: fileUrl(path, s.mtimeMs) }
    const head = await readUpTo(handle, Math.min(s.size, SNIFF_BYTES))
    if (isBinary(head)) return { ...base, kind: 'binary' }
    if (s.size > limit) return { ...base, kind: 'too-large', limit }
    const bytes =
      s.size <= head.length ? head : Buffer.concat([head, await readUpTo(handle, s.size - head.length)])
    return { ...base, size: bytes.length, kind: 'text', text: decodeText(bytes) }
  } catch (e) {
    throw new Error(fsErrorMessage(e, path))
  } finally {
    await handle.close().catch(() => {})
  }
}

/** Lit au plus `length` octets à la position courante (moins si le fichier a raccourci). */
async function readUpTo(handle: Awaited<ReturnType<typeof open>>, length: number): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(Math.max(0, length))
  let read = 0
  while (read < length) {
    const { bytesRead } = await handle.read(buffer, read, length - read, null)
    if (bytesRead === 0) break
    read += bytesRead
  }
  return buffer.subarray(0, read)
}

/**
 * Le côté « disque » d'un diff : `null` si absent, `binary` si binaire, trop gros ou image (le SVG,
 * du texte, garde un diff lisible).
 */
async function diskSide(path: string, limit: number): Promise<string | null | 'binary'> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(path, OPEN_FLAGS)
  } catch (e) {
    const code = errorCode(e)
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return null
    throw new Error(fsErrorMessage(e, path))
  }
  try {
    const s = await handle.stat()
    if (s.isDirectory()) return null
    const mediaType = viewableMediaType(path)
    if (!s.isFile() || s.size > limit || (mediaType && mediaType !== 'image/svg+xml')) return 'binary'
    const bytes = await readUpTo(handle, s.size)
    return isBinary(bytes) ? 'binary' : decodeText(bytes)
  } catch (e) {
    throw new Error(fsErrorMessage(e, path))
  } finally {
    await handle.close().catch(() => {})
  }
}

/**
 * Le fichier au HEAD et sur le disque. Hors dépôt : `original` à `null`. Si un des deux côtés est
 * binaire ou dépasse `limit`, `binary` et les deux côtés à `null`.
 * `oldPath` : l'ancien chemin d'un fichier renommé (le HEAD le connaît sous ce nom).
 */
export async function getFileDiff(
  path: string,
  options: GitOptions & { oldPath?: string; limit?: number } = {},
): Promise<FileDiff> {
  const limit = options.limit ?? MAX_TEXT_BYTES
  const [head, disk] = await Promise.all([readAtHead(path, limit, options), diskSide(path, limit)])
  let original: string | null = null
  if (head.kind === 'too-large') return { path, original: null, modified: null, binary: true }
  if (head.kind === 'content') {
    if (isBinary(head.bytes)) return { path, original: null, modified: null, binary: true }
    original = decodeText(head.bytes)
  }
  if (disk === 'binary') return { path, original: null, modified: null, binary: true }
  return { path, original, modified: disk, binary: false }
}
