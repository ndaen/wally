import type { FileContent } from '@shared/files'
import { resolvePath, shortenPath } from '../chat/lib/paths'

/**
 * Logique pure de la visionneuse de fichiers (spec §4 « Fichiers ») : modes proposés, chemin
 * affiché, tailles en français, résolution des images d'un Markdown. Sans React ni CodeMirror.
 */

export type ViewerMode = 'preview' | 'source' | 'changes'

export const MODE_LABELS: Record<ViewerMode, string> = {
  preview: 'Aperçu',
  source: 'Source',
  changes: 'Changements',
}

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdx'])
/** Formats que Chromium affiche en image (le processus principal tranche : ce n'est qu'une supposition). */
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'apng'])
const PROSE_EXTENSIONS = new Set([...MARKDOWN_EXTENSIONS, 'txt', 'text', 'rst', 'adoc', 'org', 'tex'])

/** Au-delà, un Markdown ne propose plus d'aperçu : le rendu complet bloquerait l'interface. */
export const MAX_MARKDOWN_PREVIEW = 1_000_000
/** Au-delà, pas de retour à la ligne même pour de la prose : les lignes repliées coûtent cher à mesurer. */
const MAX_WRAP = 1_000_000

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

export function dirName(path: string): string {
  const i = path.lastIndexOf('/')
  return i <= 0 ? '/' : path.slice(0, i)
}

/** Extension en minuscules, sans le point ; vide pour `Makefile` ou `.env`. */
export function extensionOf(path: string): string {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export const isMarkdownPath = (path: string): boolean => MARKDOWN_EXTENSIONS.has(extensionOf(path))
export const isSvgPath = (path: string): boolean => extensionOf(path) === 'svg'

/** Mode d'ouverture d'un fichier : rendu pour le Markdown, le SVG, les images et les PDF ; source sinon. */
export function defaultMode(path: string): ViewerMode {
  const ext = extensionOf(path)
  if (MARKDOWN_EXTENSIONS.has(ext) || ext === 'svg' || ext === 'pdf' || IMAGE_EXTENSIONS.has(ext)) {
    return 'preview'
  }
  return 'source'
}

/** Modes propres au contenu, avant les changements Git. */
function contentModes(
  path: string,
  content: FileContent | undefined,
  error: string | undefined,
): ViewerMode[] {
  if (error) return ['source']
  if (!content) {
    // Lecture en cours : on suppose d'après le nom, pour que le sélecteur ne saute pas à l'arrivée.
    const ext = extensionOf(path)
    if (isMarkdownPath(path) || ext === 'svg') return ['preview', 'source']
    return ext === 'pdf' || IMAGE_EXTENSIONS.has(ext) ? ['preview'] : ['source']
  }
  switch (content.kind) {
    case 'text':
      if (isSvgPath(path)) return ['preview', 'source']
      if (isMarkdownPath(path) && content.text.length <= MAX_MARKDOWN_PREVIEW) return ['preview', 'source']
      return ['source']
    case 'image':
    case 'pdf':
      return ['preview']
    // Binaire, trop gros : un message à la place de la source.
    case 'binary':
    case 'too-large':
      return ['source']
    // Dossier, fichier absent : rien à montrer, sauf ses changements (fichier supprimé).
    case 'directory':
    case 'missing':
      return []
  }
}

/** Modes proposés dans le sélecteur, dans l'ordre d'affichage. */
export function availableModes(
  path: string,
  content: FileContent | undefined,
  error: string | undefined,
  hasChanges: boolean,
): ViewerMode[] {
  const modes = contentModes(path, content, error)
  return hasChanges ? [...modes, 'changes'] : modes
}

/** Mode réellement affiché : celui demandé s'il est proposé, sinon le premier proposé ; `null` si aucun. */
export function effectiveMode(requested: ViewerMode, available: ViewerMode[]): ViewerMode | null {
  return available.includes(requested) ? requested : (available[0] ?? null)
}

/**
 * Retour à la ligne : oui pour la prose (Markdown, texte), dont les lignes sont des paragraphes ;
 * non pour le code et les données, où l'alignement et les numéros de ligne priment, et où le
 * défilement horizontal permet à CodeMirror de ne dessiner que la partie visible des très longues
 * lignes (JSONL, JSON minifié).
 */
export function wrapsLines(path: string, length: number): boolean {
  return PROSE_EXTENSIONS.has(extensionOf(path)) && length <= MAX_WRAP
}

// ─── Affichage ──────────────────────────────────────────────────────────────

/** Chemin affiché : relatif au dossier de la session s'il est dedans, sinon avec `~`. */
export function displayPath(path: string, cwd: string): { dir: string; name: string } {
  const short = shortenPath(path, cwd)
  const slash = short.lastIndexOf('/')
  return slash < 0
    ? { dir: '', name: short }
    : { dir: short.slice(0, slash + 1), name: short.slice(slash + 1) }
}

const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })
const integer = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })

/** Taille lisible, en unités binaires comme les outils de développement : « 842 octets », « 12,4 Ko », « 3,2 Mo ». */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} octet${bytes > 1 ? 's' : ''}`
  const units = ['Ko', 'Mo', 'Go', 'To']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  // Une décimale sous 100 (« 12,4 Ko »), aucune au-delà (« 842 Ko »).
  const rounded = value < 100 ? decimal.format(value) : integer.format(value)
  return `${rounded} ${units[unit]}`
}

/** « 1 ligne », « 12 345 lignes » (espace fine insécable de l'usage français). */
export function formatLines(count: number): string {
  return `${integer.format(count)} ligne${count > 1 ? 's' : ''}`
}

/** Nombre de lignes affichées par l'éditeur (un saut de ligne final ouvre une dernière ligne vide). */
export function countLines(text: string): number {
  let lines = 1
  let at = text.indexOf('\n')
  while (at !== -1) {
    lines++
    at = text.indexOf('\n', at + 1)
  }
  return lines
}

// ─── Markdown ───────────────────────────────────────────────────────────────

/** En-tête YAML (`---` … `---`) des fichiers d'agents, de skills ou de sites statiques. */
export function splitFrontmatter(text: string): { frontmatter: string | null; body: string } {
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!match) return { frontmatter: null, body: text }
  return { frontmatter: match[1] ?? '', body: text.slice(match[0].length) }
}

export type ImageSource =
  /** Fichier local, à afficher par le protocole `wally-file:` (`fileUrl`). */
  | { kind: 'file'; path: string }
  /** Image intégrée (`data:`) ou distante en `https:` : affichable telle quelle. */
  | { kind: 'url'; url: string }
  /** Image distante en `http:` : non chiffrée, bloquée par la CSP ; son texte s'affiche à la place. */
  | { kind: 'blocked'; url: string }
  | { kind: 'invalid' }

/**
 * Source d'une image d'un Markdown, résolue depuis le dossier du fichier (`baseDir`).
 * `homeDir` développe `~/` ; sans lui, une image `~/…` n'est pas affichable.
 */
export function resolveMarkdownImage(src: string, baseDir: string, homeDir?: string): ImageSource {
  const raw = src.trim()
  if (!raw) return { kind: 'invalid' }
  if (/^data:image\//i.test(raw) || /^https:\/\//i.test(raw)) return { kind: 'url', url: raw }
  // `//cdn…` : GitHub le charge en https, comme le ferait une page web.
  if (raw.startsWith('//')) return { kind: 'url', url: `https:${raw}` }
  if (/^http:\/\//i.test(raw)) return { kind: 'blocked', url: raw }

  let target = raw
  if (/^file:\/\//i.test(raw)) target = raw.slice('file://'.length)
  else if (/^[a-z][\w+.-]*:/i.test(raw)) return { kind: 'invalid' }

  // `img.png?raw=true#ancre` : seul le chemin compte ; `%20` et consorts sont décodés.
  target = target.replace(/[?#].*$/, '')
  try {
    target = decodeURI(target)
  } catch {
    return { kind: 'invalid' }
  }
  if (!target) return { kind: 'invalid' }

  if (target === '~' || target.startsWith('~/')) {
    if (!homeDir) return { kind: 'invalid' }
    target = `${homeDir}${target.slice(1)}`
  }
  return { kind: 'file', path: resolvePath(target, baseDir) }
}
