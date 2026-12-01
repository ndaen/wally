/**
 * Fichiers des projets, en lecture seule (spec §4 « Fichiers », phase 3).
 *
 * Tous les chemins échangés sont **absolus et normalisés** : pas de `~`, pas de `..`, pas de `/`
 * final. La fenêtre développe `~/` avec `window.wally.homeDir` avant d'appeler le processus principal.
 */

// ─── Arborescence et recherche ──────────────────────────────────────────────

export interface DirEntry {
  name: string
  path: string
  /** Un lien symbolique prend le type de sa cible ; `other` : lien cassé, socket, fifo… */
  kind: 'dir' | 'file' | 'other'
  symlink?: boolean
  /** Ignoré par Git (`.gitignore`) : affiché en retrait, comme dans un IDE. */
  ignored?: boolean
}

export interface FileSearchResult {
  /** Chemins absolus, les meilleurs d'abord (100 au plus). */
  paths: string[]
  /** Vrai si le projet compte plus de fichiers que la limite indexée : des résultats peuvent manquer. */
  truncated: boolean
}

// ─── Lecture ────────────────────────────────────────────────────────────────

interface FileBase {
  path: string
  size: number
  mtimeMs: number
}

export type FileContent =
  /** Texte UTF-8 (caractères invalides remplacés). */
  | (FileBase & { kind: 'text'; text: string })
  /** Image affichable par Chromium : `url` pointe vers le protocole `wally-file:`. */
  | (FileBase & { kind: 'image'; mediaType: string; url: string })
  | (FileBase & { kind: 'pdf'; url: string })
  /** Ni texte ni format affichable. */
  | (FileBase & { kind: 'binary' })
  /** Texte plus gros que `limit` octets : non lu. */
  | (FileBase & { kind: 'too-large'; limit: number })
  | { kind: 'directory'; path: string }
  | { kind: 'missing'; path: string }

// ─── Git (lecture seule) ────────────────────────────────────────────────────

export type GitChangeStatus =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'untracked'
  | 'conflicted'
  | 'typechange'

export interface GitChange {
  path: string
  /** Relatif à la racine du dépôt, pour l'affichage. */
  relPath: string
  status: GitChangeStatus
  /** Renommage : l'ancien chemin. */
  oldPath?: string
}

export interface GitStatus {
  /** Racine du dépôt (peut être un parent du dossier de la session). */
  repoRoot: string
  /** `null` en HEAD détachée. */
  branch: string | null
  /** SHA court du HEAD ; absent dans un dépôt sans commit. */
  head?: string
  ahead: number
  behind: number
  /** Changements du dépôt entier par rapport au HEAD (indexés ou non), non suivis compris. */
  changes: GitChange[]
  /** Vrai si la liste a été coupée (trop de changements). */
  truncated: boolean
}

export interface FileDiff {
  path: string
  /** Contenu au HEAD ; `null` si le fichier n'y existe pas (nouveau, non suivi). */
  original: string | null
  /** Contenu actuel sur le disque ; `null` si le fichier a été supprimé. */
  modified: string | null
  /** Un des deux côtés est binaire ou trop gros : pas de diff texte (`original`/`modified` à `null`). */
  binary: boolean
}

// ─── Suivi du projet ouvert ─────────────────────────────────────────────────

export interface ProjectChange {
  /** Le dossier suivi (`watchProject`). */
  root: string
  /** Chemins créés, modifiés ou supprimés ; `null` s'ils sont trop nombreux : tout relire. */
  paths: string[] | null
}

export interface GitStatusUpdate {
  root: string
  status: GitStatus | null
}

// ─── Protocole des fichiers affichés par Chromium (images, PDF) ─────────────

export const FILE_SCHEME = 'wally-file'

/** URL `wally-file:` d'un fichier local ; `version` (mtime) contourne le cache après une modification. */
export function fileUrl(path: string, version?: number): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  return `${FILE_SCHEME}://local${encoded}${version === undefined ? '' : `?v=${Math.round(version)}`}`
}

/** Inverse de `fileUrl` (processus principal) ; `null` si l'URL n'est pas une URL de fichier valide. */
export function pathFromFileUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${FILE_SCHEME}:` || parsed.host !== 'local') return null
  try {
    const path = decodeURIComponent(parsed.pathname)
    return path.startsWith('/') && !path.includes('\0') ? path : null
  } catch {
    return null
  }
}
