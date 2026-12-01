/**
 * Petits outils de lecture des JSONL : tête et fin de fichier, champ texte sans tout parser,
 * parallélisme borné. Pur Node, sans Electron.
 */
import { open } from 'node:fs/promises'

/** Lit au plus `bytes` octets depuis `position` ; `null` si le fichier est illisible ou absent. */
async function readSlice(path: string, position: 'head' | 'tail', bytes: number): Promise<string | null> {
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(path, 'r')
    const { size } = await handle.stat()
    const length = Math.min(bytes, size)
    if (length === 0) return ''
    const buffer = Buffer.allocUnsafe(length)
    const start = position === 'head' ? 0 : size - length
    let read = 0
    while (read < length) {
      const { bytesRead } = await handle.read(buffer, read, length - read, start + read)
      if (bytesRead === 0) break
      read += bytesRead
    }
    return buffer.toString('utf8', 0, read)
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => {})
  }
}

export const readHead = (path: string, bytes: number) => readSlice(path, 'head', bytes)
export const readTail = (path: string, bytes: number) => readSlice(path, 'tail', bytes)

/**
 * Première valeur de `"field":"…"` dans un morceau de JSONL, sans parser les lignes
 * (même lecture que le SDK pour `cwd`, `entrypoint`…). Les échappements JSON sont décodés.
 */
export function firstStringField(text: string, field: string): string | undefined {
  for (const marker of [`"${field}":"`, `"${field}": "`]) {
    const at = text.indexOf(marker)
    if (at < 0) continue
    const start = at + marker.length
    let end = start
    while (end < text.length) {
      const ch = text[end]
      if (ch === '\\') end += 2
      else if (ch === '"') break
      else end++
    }
    if (end >= text.length) return undefined
    const raw = text.slice(start, end)
    if (!raw.includes('\\')) return raw
    try {
      return JSON.parse(`"${raw}"`) as string
    } catch {
      return raw
    }
  }
  return undefined
}

/** `Promise.all` avec au plus `limit` tâches à la fois (lectures de fichiers en rafale). */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/** Message d'erreur lisible, quel que soit ce qui a été levé. */
export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))
