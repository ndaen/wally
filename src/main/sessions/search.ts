/**
 * Recherche dans le contenu des sessions (le SDK n'en a pas, spike H7) :
 * 1. ripgrep (celui du CLI de Noah, lancé sous le nom `rg`) liste les JSONL qui contiennent le
 *    terme, en littéral et sans casse : ~20 ms pour 300 Mo ;
 * 2. dans ces fichiers, de la session la plus récente à la plus ancienne, chaque ligne trouvée
 *    est vérifiée en JSON : le terme doit être dans du texte lisible (prompt, texte ou
 *    raisonnement de Claude), pas dans un rappel système, un blob de requête ou une sortie d'outil.
 * Une seule session par résultat, avec un extrait lisible autour du terme. Repli sur un scan
 * Node si le CLI manque. Pur Node, sans Electron.
 */
import { createReadStream, existsSync } from 'node:fs'
import { runRipgrep } from '../ripgrep'
import { stripBlocks } from './transcript'

export interface SearchTarget {
  sessionId: string
  path: string
}

export interface SearchOptions {
  /** Le CLI de Claude Code, qui sert de ripgrep (`argv0: 'rg'`). */
  cliPath?: string
  /** Nombre maximal de sessions renvoyées. */
  limit?: number
  signal?: AbortSignal
}

type Rec = Record<string, unknown>
const asRecord = (v: unknown): Rec | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : undefined
const inner = (text: string, tag: string): string | undefined => {
  const start = text.indexOf(`<${tag}>`)
  if (start < 0) return undefined
  const from = start + tag.length + 2
  const end = text.indexOf(`</${tag}>`, from)
  return end < 0 ? text.slice(from) : text.slice(from, end)
}

function userText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((b) => asRecord(b))
    .filter((b): b is Rec => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string)
    .join('\n')
}

/** Le texte qu'un humain lit dans une entrée brute du JSONL (vide si rien de lisible). */
export function readableText(raw: unknown): string {
  const o = asRecord(raw)
  if (!o) return ''
  // Prompt tapé pendant que Claude travaillait : il n'existe que dans la file d'attente.
  if (o.type === 'queue-operation')
    return o.operation === 'enqueue' &&
      typeof o.content === 'string' &&
      !o.content.trimStart().startsWith('<')
      ? o.content
      : ''
  if (o.type !== 'user' && o.type !== 'assistant') return ''
  if (o.isMeta === true || o.isCompactSummary === true || o.isVisibleInTranscriptOnly === true) return ''
  const kind = asRecord(o.origin)?.kind
  if (kind === 'task-notification' || kind === 'peer') return ''
  const message = asRecord(o.message)
  const content = message?.content
  if (o.type === 'assistant') {
    if (message?.model === '<synthetic>' || !Array.isArray(content)) return ''
    return content
      .map((b) => asRecord(b))
      .map((b) => (b?.type === 'text' ? b.text : b?.type === 'thinking' ? b.thinking : undefined))
      .filter((t): t is string => typeof t === 'string')
      .join('\n')
  }
  if (Array.isArray(content) && content.some((b) => asRecord(b)?.type === 'tool_result')) return ''
  const text = userText(content)
  const trimmed = text.trimStart()
  if (trimmed.startsWith('<task-notification>')) return ''
  const command = inner(text, 'command-name')
  if (command !== undefined) return `${command.trim()} ${inner(text, 'command-args')?.trim() ?? ''}`.trim()
  if (text.includes('<local-command-stdout>') || text.includes('<bash-stdout>')) return ''
  const bash = inner(text, 'bash-input')
  if (bash !== undefined) return bash
  return stripBlocks(text, 'system-reminder')
}

/** Extrait lisible autour de `text[index…index+length]`, coupé aux mots, sur une ligne. */
export function makeSnippet(text: string, index: number, length: number, before = 60, after = 100): string {
  const start = Math.max(0, index - before)
  const end = Math.min(text.length, index + length + after)
  let s = text.slice(start, end)
  if (start > 0) {
    const space = s.search(/\s/)
    if (space >= 0 && space < Math.min(20, index - start)) s = s.slice(space + 1)
  }
  if (end < text.length) {
    const space = s.search(/\s\S*$/)
    if (space > s.length - 20) s = s.slice(0, space)
  }
  s = s.replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${s}${end < text.length ? '…' : ''}`
}

/** Extrait si la ligne JSONL contient le terme (déjà en minuscules) dans du texte lisible. */
export function matchLine(line: string, termLower: string): string | null {
  let entry: unknown
  try {
    entry = JSON.parse(line)
  } catch {
    return null // ligne tronquée par ripgrep (trop longue) ou en cours d'écriture
  }
  const text = readableText(entry)
  if (!text) return null
  const at = text.toLowerCase().indexOf(termLower)
  return at < 0 ? null : makeSnippet(text, at, termLower.length)
}

/** Forme du terme telle qu'écrite dans le JSONL (guillemets et barres obliques échappés). */
const jsonEscaped = (term: string) => JSON.stringify(term).slice(1, -1)

/** Lignes plus longues ignorées par ripgrep : des sorties d'outils, jamais du texte tapé. */
const MAX_LINE_BYTES = 1_000_000

/**
 * Préfiltre bon marché avant le parse JSON : seules les lignes `user`, `assistant` et
 * `queue-operation` peuvent porter du texte lisible, et une ligne qui contient un bloc
 * `tool_result` ou `tool_use` (une ligne par bloc depuis le CLI 2.x) n'en porte pas.
 * Dans une chaîne JSON, ces motifs seraient échappés (\"type\") : pas de faux négatif.
 */
export function mayBeReadable(line: string): boolean {
  if (
    !line.includes('"type":"user"') &&
    !line.includes('"type":"assistant"') &&
    !line.includes('"type":"queue-operation"')
  )
    return false
  return !line.includes('"type":"tool_result"') && !line.includes('"type":"tool_use"')
}

/**
 * Lignes d'un fichier, sans jamais garder en mémoire une ligne de plus de `MAX_LINE_BYTES` :
 * `readline` accumulerait toute la ligne avant de l'émettre ; ici, la suite d'une ligne trop
 * longue est jetée dès qu'elle passe le plafond (compté en unités UTF-16, pas en octets).
 */
async function* boundedLines(file: string, signal?: AbortSignal): AsyncGenerator<string> {
  const stream = createReadStream(file, { encoding: 'utf8', highWaterMark: 64 * 1024 })
  let pending = ''
  let skipping = false
  try {
    for await (const chunk of stream as AsyncIterable<string>) {
      if (signal?.aborted) return
      let rest = chunk
      for (;;) {
        const nl = rest.indexOf('\n')
        const part = nl < 0 ? rest : rest.slice(0, nl)
        if (!skipping) {
          pending += part
          if (pending.length > MAX_LINE_BYTES) {
            pending = ''
            skipping = true
          }
        }
        if (nl < 0) break
        if (!skipping && pending) yield pending.endsWith('\r') ? pending.slice(0, -1) : pending
        pending = ''
        skipping = false
        rest = rest.slice(nl + 1)
      }
    }
    if (!skipping && pending) yield pending
  } finally {
    stream.destroy()
  }
}

/** Repli sans CLI : lecture ligne à ligne en Node, arrêtée à la première ligne lisible trouvée. */
async function firstHitNode(file: string, term: string, signal?: AbortSignal): Promise<string | null> {
  const termLower = term.toLowerCase()
  const rawLower = jsonEscaped(term).toLowerCase()
  try {
    for await (const line of boundedLines(file, signal)) {
      if (signal?.aborted) return null
      if (!line.toLowerCase().includes(rawLower) || !mayBeReadable(line)) continue
      const snippet = matchLine(line, termLower)
      if (snippet) return snippet
    }
    return null
  } catch {
    return null
  }
}

/** Par paquets de fichiers, pour rester loin de la limite de taille d'une ligne de commande. */
const BATCH = 400

/** Les fichiers qui contiennent le terme quelque part (préfiltre ripgrep, sans casse). */
async function candidateFiles(cliPath: string, files: string[], term: string, signal?: AbortSignal) {
  const found = new Set<string>()
  for (let i = 0; i < files.length; i += BATCH) {
    await runRipgrep(
      cliPath,
      ['-l', '-i', '-F', '--no-messages', '--', jsonEscaped(term), ...files.slice(i, i + BATCH)],
      signal,
      (line) => {
        found.add(line)
      },
    )
  }
  return found
}

/**
 * ripgrep en deux temps : les fichiers candidats (~20 ms), puis leurs lignes qui contiennent le
 * terme, en un seul processus. Les lignes de plus de 1 Mo (sorties d'outils) sont écartées par
 * ripgrep, les autres par `mayBeReadable` avant toute vérification JSON.
 */
async function searchWithRipgrep(
  cliPath: string,
  targets: readonly SearchTarget[],
  term: string,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const sessionOf = new Map(targets.map((t) => [t.path, t.sessionId]))
  const files = [...sessionOf.keys()]
  const candidates = await candidateFiles(cliPath, files, term, signal)
  const ordered = files.filter((f) => candidates.has(f))
  const remaining = new Set(ordered.map((f) => sessionOf.get(f)))
  const termLower = term.toLowerCase()
  const found = new Map<string, string>()
  for (let i = 0; i < ordered.length && remaining.size > 0; i += BATCH) {
    await runRipgrep(
      cliPath,
      [
        '-i',
        '-F',
        '-H',
        '--null',
        '--no-messages',
        `--max-columns=${MAX_LINE_BYTES}`,
        '--',
        jsonEscaped(term),
        ...ordered.slice(i, i + BATCH),
      ],
      signal,
      (line, stop) => {
        const nul = line.indexOf('\0')
        const sessionId = nul < 0 ? undefined : sessionOf.get(line.slice(0, nul))
        if (!sessionId || found.has(sessionId)) return
        const content = line.slice(nul + 1)
        if (!mayBeReadable(content)) return
        const snippet = matchLine(content, termLower)
        if (!snippet) return
        found.set(sessionId, snippet)
        remaining.delete(sessionId)
        if (remaining.size === 0) stop() // toutes les sessions candidates ont leur extrait
      },
    )
  }
  return found
}

async function searchWithNode(
  targets: readonly SearchTarget[],
  term: string,
  limit: number,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  for (const t of targets) {
    if (signal?.aborted || found.size >= limit) break
    if (found.has(t.sessionId)) continue
    const snippet = await firstHitNode(t.path, term, signal)
    if (snippet) found.set(t.sessionId, snippet)
  }
  return found
}

/**
 * Cherche `term` dans les cibles (triées de la session la plus récente à la plus ancienne).
 * Renvoie au plus `limit` sessions, dans cet ordre, chacune avec un extrait lisible.
 */
export async function searchTargets(
  targets: readonly SearchTarget[],
  term: string,
  options: SearchOptions = {},
): Promise<Map<string, string>> {
  const { cliPath, limit = 50, signal } = options
  const query = term.trim()
  if (!query || targets.length === 0) return new Map()
  let found: Map<string, string> | null = null
  if (cliPath && existsSync(cliPath)) {
    try {
      found = await searchWithRipgrep(cliPath, targets, query, signal)
    } catch {
      found = null // CLI inutilisable comme ripgrep : repli Node
    }
  }
  found ??= await searchWithNode(targets, query, limit, signal)
  const order = [...new Set(targets.map((t) => t.sessionId))]
  const hits = new Map<string, string>()
  for (const sessionId of order) {
    const snippet = found.get(sessionId)
    if (snippet) hits.set(sessionId, snippet)
    if (hits.size >= limit) break
  }
  return hits
}
