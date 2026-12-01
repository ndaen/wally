/**
 * Contenu d'un dossier pour l'arborescence. Pur Node.
 * Coût : un `readdir`, un `stat` par lien symbolique et un `git check-ignore` (~10 ms) pour le
 * marquage des fichiers ignorés.
 */
import type { Dirent } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DirEntry } from '@shared/files'
import { type GitOptions, gitIgnoredNames } from './git'
import { fsErrorMessage, nfc } from './paths'

/** Jamais affichés. */
const HIDDEN = new Set(['.git', '.DS_Store'])

const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'accent' })

/**
 * Dossiers d'abord, puis le reste ; ordre naturel (`fichier2` avant `fichier10`), sans casse.
 * `A` et `a` se départagent par code : l'ordre reste stable.
 */
export function compareEntries(a: DirEntry, b: DirEntry): number {
  const rank = (e: DirEntry) => (e.kind === 'dir' ? 0 : 1)
  return (
    rank(a) - rank(b) || collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  )
}

/** Type d'une entrée ; un lien prend celui de sa cible, un lien cassé (ou en boucle) est `other`. */
async function entryKind(dir: string, d: Dirent): Promise<Pick<DirEntry, 'kind' | 'symlink'>> {
  if (d.isDirectory()) return { kind: 'dir' }
  if (d.isFile()) return { kind: 'file' }
  if (!d.isSymbolicLink()) return { kind: 'other' }
  const target = await stat(join(dir, d.name)).catch(() => null)
  return { kind: target?.isDirectory() ? 'dir' : target?.isFile() ? 'file' : 'other', symlink: true }
}

/** Entrées de `dir`, triées ; lève (message français) si `dir` n'existe pas ou n'est pas un dossier. */
export async function listDirectory(dir: string, options: GitOptions = {}): Promise<DirEntry[]> {
  let dirents: Dirent[]
  try {
    dirents = await readdir(dir, { withFileTypes: true })
  } catch (e) {
    throw new Error(fsErrorMessage(e, dir))
  }
  const visible = dirents.filter((d) => !HIDDEN.has(d.name))
  const entries = await Promise.all(
    visible.map(async (d): Promise<DirEntry> => {
      const name = nfc(d.name)
      return { name, path: join(dir, name), ...(await entryKind(dir, d)) }
    }),
  )
  const ignored = await gitIgnoredNames(
    dir,
    entries.map((e) => ({ name: e.name, isDir: e.kind === 'dir' })),
    options,
  )
  for (const e of entries) if (ignored.has(e.name)) e.ignored = true
  return entries.sort(compareEntries)
}
