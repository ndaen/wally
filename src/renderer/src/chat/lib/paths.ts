/**
 * Liens dans du texte brut : URL web et chemins de fichiers (spec §4 « Chat », fonction 52).
 *
 * Chemins reconnus : absolus (`/Users/…`, au moins deux segments ou une extension), `~/…`,
 * `./…`, `../…`, relatifs avec au moins un dossier et une extension (`src/main/index.ts`), et
 * noms de fichiers seuls dont l'extension est connue (`package.json`). Un suffixe de ligne
 * (`:42`, `:42:7`, `#L42`, `(42,7)`) est rattaché au lien.
 */

export type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'url'; text: string; href: string }
  | { kind: 'path'; text: string; path: string; line?: number }

export interface PathMatch {
  path: string
  line?: number
}

const URL_RE = /https?:\/\/[^\s<>"'`]+/g
/** Suite maximale de caractères possibles d'un chemin (sans deux-points ni espace). */
const TOKEN_RE = /[\p{L}\p{N}_\-./~@+[\]#]+/gu
const LINE_SUFFIX_RE = /^(?::(\d+)(?:[:-]\d+)?|\((\d+),\d+\))/
const ANCHOR_LINE_RE = /^L(\d+)(?:-L?\d+)?$/

/** Extensions acceptées pour un nom de fichier seul (sans dossier), choisies pour éviter `console.log`, `process.env`… */
const BARE_EXTENSIONS = new Set(
  (
    'ts tsx mts cts js jsx mjs cjs json jsonc json5 md mdx txt css scss sass less html htm xml svg yml yaml ' +
    'toml ini cfg conf csv tsv sql py rb go rs swift kt kts java c h cpp hpp cc cs php lua sh bash zsh fish ' +
    'ps1 vue svelte astro graphql gql proto prisma tf hcl png jpg jpeg gif webp ico pdf mp4 mov mp3 wav zip ' +
    'gz tgz dmg plist entitlements xcconfig pbxproj storyboard xib strings ipynb wasm patch diff jsonl ndjson'
  ).split(' '),
)
const BARE_NAMES = new Set(
  (
    'Dockerfile Makefile Gemfile Brewfile Procfile Podfile yarn.lock Cargo.lock Gemfile.lock bun.lock ' +
    'bun.lockb poetry.lock Podfile.lock composer.lock flake.lock uv.lock'
  ).split(' '),
)
const DOTFILES = new Set(
  (
    '.gitignore .gitattributes .gitmodules .npmrc .nvmrc .node-version .editorconfig .prettierrc ' +
    '.prettierignore .eslintrc .eslintignore .dockerignore .babelrc .mcp.json .zshrc .bashrc .zprofile'
  ).split(' '),
)
/** Bibliothèques nommées comme des fichiers (`Next.js`…). */
const LIBRARY_NAMES =
  /^(node|next|nuxt|vue|react|express|three|d3|chart|ember|alpine|day|moment|anime|paper|pixi|backbone|knockout|angular|preact|solid|electron|deno|bun|p5|tone|matter|leaflet|popper|swiper|video|highlight|prism|socket|ml5)\.js$/i
const DOMAIN_RE = /^[\w-]+(\.[\w-]+)*\.(com|org|net|io|dev|app|xyz|fr|co|ai|sh|me|ly|gg|tv|uk|de|eu|us|ca)$/i
const EXTENSION_RE = /^[^.].*\.\p{L}[\p{L}\p{N}]{0,11}$/u
const DOTFILE_SEGMENT_RE = /^\.\p{L}[\p{L}\p{N}_.-]*$/u

function hasExtension(segment: string): boolean {
  return EXTENSION_RE.test(segment) || DOTFILE_SEGMENT_RE.test(segment)
}

/**
 * Dans la prose, « Auth.js », « Vue.js » désignent des bibliothèques : un nom seul en un mot
 * capitalisé + `.js` n'y est pas pris pour un fichier (il l'est dans du code en ligne).
 */
const PROSE_LIBRARY_RE = /^\p{Lu}[\p{Ll}\p{N}]*\.js$/u

export interface PathOptions {
  /** Texte libre (vrai par défaut) : plus prudent sur les noms seuls. Faux pour du code en ligne. */
  prose?: boolean
}

/** Vrai si `core` (sans suffixe de ligne ni ancre) ressemble à un chemin de fichier. */
export function looksLikePath(core: string, { prose = true }: PathOptions = {}): boolean {
  if (!core || core.includes('//') || !/\p{L}/u.test(core)) return false
  if (core.startsWith('~/')) return core.length > 2
  if (core.startsWith('./') || core.startsWith('../')) return /\p{L}/u.test(core.replace(/^(\.\.?\/)+/, ''))
  const segments = core.split('/')
  if (core.startsWith('/')) {
    const parts = segments.filter(Boolean)
    if (parts.length >= 2) return /\p{L}/u.test(parts[0] ?? '')
    return parts.length === 1 && hasExtension(parts[0] ?? '')
  }
  if (segments.length > 1) {
    const last = segments[segments.length - 1] ?? ''
    if (DOMAIN_RE.test(segments[0] ?? '')) return false
    if (segments.slice(0, -1).some((s) => s === '')) return false
    return hasExtension(last)
  }
  if (BARE_NAMES.has(core)) return true
  if (core.startsWith('.')) return DOTFILES.has(core) || /^\.env(\.[\w-]+)*$/.test(core)
  const ext = /^[\p{L}\p{N}_\-.@+]+\.([A-Za-z0-9]+)$/u.exec(core)?.[1]
  if (!ext || !BARE_EXTENSIONS.has(ext.toLowerCase()) || LIBRARY_NAMES.test(core)) return false
  return !(prose && PROSE_LIBRARY_RE.test(core))
}

function count(text: string, char: string): number {
  let n = 0
  for (const c of text) if (c === char) n++
  return n
}

/** Retire la ponctuation finale d'une URL (point, virgule, parenthèse fermante orpheline…). */
export function trimUrl(url: string): string {
  let end = url.length
  for (;;) {
    const c = url[end - 1]
    const body = url.slice(0, end)
    if (c && '.,;:!?\'"*_'.includes(c)) end--
    else if (c === ')' && count(body, ')') > count(body, '(')) end--
    else if (c === ']' && count(body, ']') > count(body, '[')) end--
    else if (c === '}' && count(body, '}') > count(body, '{')) end--
    else break
  }
  return url.slice(0, end)
}

/** Essaie de lire un chemin dans `text[start, end)` ; renvoie les bornes retenues (suffixe de ligne compris). */
function matchPathToken(
  text: string,
  start: number,
  end: number,
  options: PathOptions,
): { start: number; end: number; path: string; line?: number } | null {
  // Ponctuation autour du jeton : crochets orphelins, points de fin de phrase, mention `@` du terminal.
  for (;;) {
    const token = text.slice(start, end)
    const first = token[0]
    const last = token[token.length - 1]
    if (last === '.' || last === '#' || last === '-' || last === '_') end--
    else if (first === '[' && last === ']') {
      start++
      end--
    } else if (last === ']' && count(token, ']') > count(token, '[')) end--
    else if (first === '[' && count(token, '[') > count(token, ']')) start++
    else if (first === '@' && token.length > 1) start++
    else break
    if (end <= start) return null
  }
  const token = text.slice(start, end)
  const hash = token.indexOf('#')
  const core = hash >= 0 ? token.slice(0, hash) : token
  if (!looksLikePath(core, options)) return null

  let line: number | undefined
  if (hash >= 0) {
    const anchor = ANCHOR_LINE_RE.exec(token.slice(hash + 1))
    if (anchor) line = Number(anchor[1])
  }
  const suffix = LINE_SUFFIX_RE.exec(text.slice(end, end + 24))
  if (suffix) {
    line = Number(suffix[1] ?? suffix[2])
    end += suffix[0].length
  }
  return line === undefined ? { start, end, path: core } : { start, end, path: core, line }
}

function pushText(out: Segment[], text: string): void {
  if (!text) return
  const prev = out[out.length - 1]
  if (prev?.kind === 'text') prev.text += text
  else out.push({ kind: 'text', text })
}

function scanPaths(text: string, from: number, to: number, out: Segment[], options: PathOptions): void {
  let cursor = from
  TOKEN_RE.lastIndex = from
  for (let m = TOKEN_RE.exec(text); m && m.index < to; m = TOKEN_RE.exec(text)) {
    const found = matchPathToken(text, m.index, Math.min(m.index + m[0].length, to), options)
    if (!found) continue
    pushText(out, text.slice(cursor, found.start))
    const segment: Segment = { kind: 'path', text: text.slice(found.start, found.end), path: found.path }
    if (found.line !== undefined) segment.line = found.line
    out.push(segment)
    cursor = found.end
    TOKEN_RE.lastIndex = found.end
  }
  pushText(out, text.slice(cursor, to))
}

/** Découpe un texte en morceaux : texte, URL web, chemins de fichiers. */
export function linkify(text: string, options: PathOptions = {}): Segment[] {
  const out: Segment[] = []
  let last = 0
  for (const m of text.matchAll(URL_RE)) {
    const url = trimUrl(m[0])
    if (url.length <= 'https://'.length) continue
    scanPaths(text, last, m.index, out, options)
    out.push({ kind: 'url', text: url, href: url })
    last = m.index + url.length
  }
  scanPaths(text, last, text.length, out, options)
  return out
}

/** Le texte entier est-il un seul chemin (code en ligne, lien Markdown) ? */
export function detectPath(text: string): PathMatch | null {
  const segments = linkify(text.trim(), { prose: false })
  const only = segments.length === 1 ? segments[0] : undefined
  if (only?.kind !== 'path') return null
  return only.line === undefined ? { path: only.path } : { path: only.path, line: only.line }
}

function normalize(absolute: string): string {
  const out: string[] = []
  for (const segment of absolute.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') out.pop()
    else out.push(segment)
  }
  return `/${out.join('/')}`
}

/** Chemin absolu à partir du dossier de la session ; `~/…` est laissé tel quel (le processus principal le résout). */
export function resolvePath(path: string, cwd: string): string {
  if (path === '~' || path.startsWith('~/')) return path
  if (path.startsWith('/')) return normalize(path)
  return normalize(`${cwd}/${path}`)
}

/** Raccourcit un chemin pour l'affichage : relatif au dossier de la session, sinon `~/…`. */
export function shortenPath(path: string, cwd: string): string {
  const base = cwd.replace(/\/+$/, '')
  if (base && path.startsWith(`${base}/`)) return path.slice(base.length + 1)
  const home = /^\/(?:Users|home)\/[^/]+/.exec(base)?.[0]
  if (home && (path === home || path.startsWith(`${home}/`))) return `~${path.slice(home.length)}`
  return path
}
