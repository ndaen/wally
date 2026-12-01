import { extensionOf, formatSize } from '../lib'

/**
 * Reformatage pour l'affichage (bouton « Formater » du mode source). Le fichier n'est jamais
 * réécrit : seul le texte montré dans CodeMirror change. Logique pure, sans React ni worker.
 */

export type FormatResult = { ok: true; text: string } | { ok: false; error: string }

export type FormatPlan =
  /** JSON natif, instantané ; un JSON à commentaires (tsconfig…) passe ensuite par Prettier. */
  | { engine: 'json'; limit: number; fallbackParser: 'json' }
  /** Une valeur JSON par ligne, chacune reformatée à part. */
  | { engine: 'jsonl'; limit: number }
  /** Prettier, dans un worker. */
  | { engine: 'prettier'; limit: number; parser: PrettierParser }

export type PrettierParser =
  | 'babel'
  | 'typescript'
  | 'css'
  | 'scss'
  | 'less'
  | 'html'
  | 'yaml'
  | 'graphql'
  | 'json'
  | 'json5'
  | 'jsonc'

/** JSON natif : linéaire, une centaine de ms pour 10 Mo. */
export const JSON_LIMIT = 10 * 1024 * 1024
/** Prettier : bien plus lent (plusieurs secondes au-delà de quelques Mo de code minifié). */
export const PRETTIER_LIMIT = 2 * 1024 * 1024
/** Une ligne plus longue « tient sur une ligne » : le bouton Formater est mis en avant. */
export const LONG_LINE = 500

const PRETTIER_PARSERS: Record<string, PrettierParser> = {
  js: 'babel',
  jsx: 'babel',
  mjs: 'babel',
  cjs: 'babel',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'html',
  htm: 'html',
  yaml: 'yaml',
  yml: 'yaml',
  graphql: 'graphql',
  gql: 'graphql',
  json5: 'json5',
  jsonc: 'jsonc',
}

/** Comment reformater ce fichier, ou `null` s'il n'est pas géré. */
export function formatPlan(path: string): FormatPlan | null {
  const ext = extensionOf(path)
  if (ext === 'json' || ext === 'map' || ext === 'webmanifest' || ext === 'geojson') {
    return { engine: 'json', limit: JSON_LIMIT, fallbackParser: 'json' }
  }
  if (ext === 'jsonl' || ext === 'ndjson') return { engine: 'jsonl', limit: JSON_LIMIT }
  const parser = PRETTIER_PARSERS[ext]
  return parser ? { engine: 'prettier', limit: PRETTIER_LIMIT, parser } : null
}

/** Pourquoi ce texte ne peut pas être reformaté (trop gros), ou `null`. */
export function tooLargeToFormat(plan: FormatPlan, text: string): string | null {
  return text.length > plan.limit ? `trop gros pour être reformaté (limite ${formatSize(plan.limit)})` : null
}

/** Vrai si une ligne dépasse `limit` caractères : un fichier minifié ou compressé sur une ligne. */
export function hasLongLine(text: string, limit = LONG_LINE): boolean {
  let start = 0
  for (;;) {
    const end = text.indexOf('\n', start)
    if ((end === -1 ? text.length : end) - start > limit) return true
    if (end === -1) return false
    start = end + 1
  }
}

// ─── JSON ───────────────────────────────────────────────────────────────────

const isSpace = (code: number): boolean => code === 32 || code === 10 || code === 13 || code === 9

/**
 * Réindente un JSON **valide** sur deux espaces, sans le réinterpréter : nombres, chaînes et
 * échappements restent tels qu'écrits (un `JSON.stringify(JSON.parse(…))` arrondirait les entiers
 * au-delà de 2^53, fusionnerait les clés en double et réécrirait `1.0`, `1e3` ou `é`).
 */
export function reindentJson(text: string): string {
  const out: string[] = []
  const indents = ['\n']
  const newline = (depth: number): string => {
    while (indents.length <= depth) indents.push(`${indents[indents.length - 1]}  `)
    return indents[depth] as string
  }
  let depth = 0
  let i = 0
  const n = text.length
  while (i < n) {
    const code = text.charCodeAt(i)
    if (isSpace(code)) {
      i++
    } else if (code === 34 /* " */) {
      let end = i + 1
      for (;;) {
        end = text.indexOf('"', end)
        if (end === -1) {
          end = n
          break
        }
        // Guillemet échappé si précédé d'un nombre impair de barres obliques inverses.
        let backslashes = 0
        while (text.charCodeAt(end - 1 - backslashes) === 92) backslashes++
        if (backslashes % 2 === 0) break
        end++
      }
      out.push(text.slice(i, end + 1))
      i = end + 1
    } else if (code === 123 /* { */ || code === 91 /* [ */) {
      // Objet ou tableau vide : `{}` et `[]` sur place.
      let j = i + 1
      while (j < n && isSpace(text.charCodeAt(j))) j++
      const close = code === 123 ? 125 : 93
      if (text.charCodeAt(j) === close) {
        out.push(code === 123 ? '{}' : '[]')
        i = j + 1
      } else {
        depth++
        out.push(text[i] as string, newline(depth))
        i++
      }
    } else if (code === 125 /* } */ || code === 93 /* ] */) {
      depth--
      out.push(newline(depth), text[i] as string)
      i++
    } else if (code === 44 /* , */) {
      out.push(',', newline(depth))
      i++
    } else if (code === 58 /* : */) {
      out.push(': ')
      i++
    } else {
      // Nombre, `true`, `false`, `null` : jusqu'au prochain séparateur.
      let j = i + 1
      while (j < n) {
        const c = text.charCodeAt(j)
        if (c === 44 || c === 58 || c === 93 || c === 125 || isSpace(c)) break
        j++
      }
      out.push(text.slice(i, j))
      i = j
    }
  }
  return out.join('')
}

/** Message d'une erreur de `JSON.parse`, en français, avec la ligne et la colonne. */
export function jsonErrorMessage(error: unknown, text: string): string {
  const message = error instanceof Error ? error.message : String(error)
  const lineColumn = /line (\d+) column (\d+)/.exec(message)
  if (lineColumn) return `JSON invalide à la ligne ${lineColumn[1]}, colonne ${lineColumn[2]}`
  const position = /position (\d+)/.exec(message)
  if (position) {
    const offset = Number(position[1])
    const before = text.slice(0, offset)
    const line = before.split('\n').length
    const column = offset - before.lastIndexOf('\n')
    return `JSON invalide à la ligne ${line}, colonne ${column}`
  }
  return /end of (JSON|data) input/i.test(message)
    ? 'JSON invalide : le texte est incomplet'
    : 'JSON invalide'
}

/** JSON validé par `JSON.parse`, puis réindenté tel qu'écrit. */
export function formatJson(text: string): FormatResult {
  try {
    JSON.parse(text)
  } catch (error) {
    return { ok: false, error: jsonErrorMessage(error, text) }
  }
  return { ok: true, text: `${reindentJson(text)}\n` }
}

/** JSONL : chaque ligne reformatée à part ; une ligne vide ou invalide reste telle quelle. */
export function formatJsonl(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      if (!line.trim()) return line
      try {
        JSON.parse(line)
      } catch {
        return line
      }
      return reindentJson(line)
    })
    .join('\n')
}

// ─── Prettier ───────────────────────────────────────────────────────────────

/** Message d'une erreur de Prettier, en français : `Unexpected token (3:5)` + extrait → ligne et colonne. */
export function prettierErrorMessage(error: { message: string; line?: number; column?: number }): string {
  const first = (error.message.split('\n')[0] ?? '').replace(/\s*\(\d+:\d+\)\s*$/, '').trim()
  const where = error.line
    ? ` à la ligne ${error.line}${error.column ? `, colonne ${error.column}` : ''}`
    : ''
  return `erreur de syntaxe${where}${first ? ` (${first})` : ''}`
}
