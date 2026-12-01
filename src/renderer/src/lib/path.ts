/**
 * Chemins POSIX côté fenêtre (pas de `node:path` dans le renderer).
 * Le processus principal n'accepte que des chemins absolus normalisés (`src/shared/files.ts`).
 */

/** Résout `.` et `..` et retire les `/` en trop. */
export function normalizePath(absolute: string): string {
  const out: string[] = []
  for (const segment of absolute.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') out.pop()
    else out.push(segment)
  }
  return `/${out.join('/')}`
}

/**
 * Chemin absolu normalisé, en Unicode NFC comme ceux du processus principal ; `~` et `~/…` sont
 * développés avec le dossier personnel.
 */
export function absolutePath(path: string, homeDir: string): string {
  const expanded = path === '~' || path.startsWith('~/') ? `${homeDir}${path.slice(1)}` : path
  return normalizePath(expanded.normalize('NFC'))
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

export function dirName(path: string): string {
  const i = path.lastIndexOf('/')
  return i <= 0 ? '/' : path.slice(0, i)
}

/** Vrai si `path` est `root` ou se trouve dessous. */
export function isInside(path: string, root: string): boolean {
  return root === '/' ? path.startsWith('/') : path === root || path.startsWith(`${root}/`)
}

/** Chemin relatif à `root` ; `null` si `path` n'est pas dessous. */
export function relativeTo(path: string, root: string): string | null {
  if (!isInside(path, root)) return null
  if (path === root) return ''
  return path.slice(root === '/' ? 1 : root.length + 1)
}

/** Dossiers à déplier pour montrer `path` dans l'arborescence de `root`, du plus haut au plus bas (`root` compris). */
export function ancestorsWithin(path: string, root: string): string[] {
  const rel = relativeTo(path, root)
  if (rel === null || rel === '') return []
  const parts = rel.split('/').slice(0, -1)
  const dirs = [root]
  for (const part of parts) dirs.push(`${dirs[dirs.length - 1] === '/' ? '' : dirs[dirs.length - 1]}/${part}`)
  return dirs
}
