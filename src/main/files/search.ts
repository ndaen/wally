/**
 * Recherche de fichiers façon Quick Open de VS Code. Pur Node.
 *
 * 1. `listProjectFiles` : la liste des fichiers du projet par ripgrep (`rg --files --hidden`, sans
 *    `.git/` ni `node_modules/`, `.gitignore` respecté), bornée en nombre et en durée : une session
 *    peut avoir le home pour dossier.
 * 2. `rankFiles` : score flou de chaque chemin relatif (algorithme de fzf v2 : les caractères de la
 *    requête dans l'ordre, bonus aux débuts de segment, aux majuscules internes et aux suites
 *    contiguës), le nom du fichier passant avant le reste du chemin.
 */
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { runRipgrep } from '../ripgrep'
import { nfc } from './paths'

// ─── Liste des fichiers ─────────────────────────────────────────────────────

/** Au-delà, ripgrep est arrêté et la liste marquée `truncated`. */
export const MAX_FILES = 50_000
/** Durée maximale de la liste (un home sur un disque lent) ; au-delà, liste partielle. */
export const LIST_TIMEOUT_MS = 4_000

export interface FileList {
  root: string
  /** Chemins relatifs à `root`, en NFC. */
  files: string[]
  truncated: boolean
}

export interface ListOptions {
  /** Le CLI de Claude Code, qui sert de ripgrep. */
  cliPath?: string
  /** Le home : s'il est la racine, `Library/` est écarté (bruit, et dossiers protégés de macOS). */
  homeDir?: string
  limit?: number
  timeoutMs?: number
  signal?: AbortSignal
}

/** Les fichiers de `root`, comme les lit ripgrep (ordre non garanti : ripgrep travaille en parallèle). */
export async function listProjectFiles(root: string, options: ListOptions = {}): Promise<FileList> {
  const { cliPath, homeDir, limit = MAX_FILES, timeoutMs = LIST_TIMEOUT_MS, signal } = options
  if (!cliPath || !existsSync(cliPath))
    throw new Error(
      'Recherche de fichiers indisponible : le CLI Claude Code (qui fournit ripgrep) est introuvable.',
    )
  // ripgrep travaille dans `root` (chemins relatifs, glob `/Library` ancré) : il doit exister.
  const s = await stat(root).catch(() => null)
  if (!s?.isDirectory()) throw new Error(`Dossier introuvable : ${root}`)

  const args = [
    '--files',
    '--hidden',
    '--no-messages',
    '-g',
    '!.git',
    '-g',
    '!node_modules',
    '-g',
    '!.DS_Store',
  ]
  if (homeDir && root === homeDir) args.push('-g', '!/Library')
  const files: string[] = []
  let truncated = false
  const stopper = new AbortController()
  const timer = setTimeout(() => {
    truncated = true
    stopper.abort()
  }, timeoutMs)
  const onAbort = () => {
    truncated = true // liste interrompue (arrêt de l'app) : jamais présentée comme complète
    stopper.abort()
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    await runRipgrep(
      cliPath,
      args,
      stopper.signal,
      (line, stop) => {
        if (files.length >= limit) {
          truncated = true
          stop()
          return
        }
        if (line) files.push(nfc(line))
      },
      root,
    )
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
  return { root, files, truncated }
}

// ─── Score flou ─────────────────────────────────────────────────────────────

const SCORE_MATCH = 16
const GAP_START = -3
const GAP_EXTENSION = -1
/** Après `-`, `_`, `.`… */
const BONUS_BOUNDARY = 8
/** Après `/` : début d'un segment du chemin (et début du texte). */
const BONUS_DELIMITER = 9
const BONUS_WHITE = 10
/** `fooBar` sur le `B`, `file2` sur le `2`. */
const BONUS_CAMEL = 7
/** Minimum accordé dans une suite contiguë. */
const BONUS_CONSECUTIVE = 4
const FIRST_CHAR_MULTIPLIER = 2

// Classes de caractères (l'ordre compte : les trois dernières sont des « mots »).
const WHITE = 0
const DELIMITER = 1
const NON_WORD = 2
const LOWER = 3
const UPPER = 4
const NUMBER = 5

function charClass(ch: string): number {
  if (ch >= 'a' && ch <= 'z') return LOWER
  if (ch >= 'A' && ch <= 'Z') return UPPER
  if (ch >= '0' && ch <= '9') return NUMBER
  if (ch === '/') return DELIMITER
  if (ch === ' ' || ch === '\t') return WHITE
  // Lettres accentuées et autres alphabets : des lettres, pas des séparateurs.
  return ch.toLowerCase() !== ch.toUpperCase() ? LOWER : NON_WORD
}

function bonusFor(prev: number, current: number): number {
  if (current >= LOWER) {
    if (prev === WHITE) return BONUS_WHITE
    if (prev === DELIMITER) return BONUS_DELIMITER
    if (prev === NON_WORD) return BONUS_BOUNDARY
  }
  if (prev === LOWER && current === UPPER) return BONUS_CAMEL
  if (prev !== NUMBER && current === NUMBER) return BONUS_CAMEL
  if (current === NON_WORD || current === DELIMITER) return BONUS_BOUNDARY
  if (current === WHITE) return BONUS_WHITE
  return 0
}

const NONE = Number.NEGATIVE_INFINITY

// Tampons réutilisés d'un appel à l'autre (le score est calculé des dizaines de milliers de fois).
let bonus = new Float64Array(256)
let prevRow = new Float64Array(256)
let row = new Float64Array(256)
let prevRun = new Float64Array(256)
let run = new Float64Array(256)

function ensureCapacity(n: number): void {
  if (bonus.length >= n) return
  const size = Math.max(n, bonus.length * 2)
  bonus = new Float64Array(size)
  prevRow = new Float64Array(size)
  row = new Float64Array(size)
  prevRun = new Float64Array(size)
  run = new Float64Array(size)
}

/**
 * Meilleur score de `query` (déjà en minuscules) dans `text[from…]`, ou `null` si ses caractères
 * n'y sont pas tous dans l'ordre. `lower` est `text` en minuscules (même longueur).
 * Programmation dynamique en O(zone × requête) : `row[j]` est le meilleur score quand le
 * caractère courant de la requête tombe exactement sur `text[j]`. La zone va de la première
 * occurrence du premier caractère à la dernière du dernier (comme fzf) : rien ne peut s'apparier
 * en dehors.
 */
export function fuzzyScore(text: string, lower: string, from: number, query: string): number | null {
  const m = query.length
  if (m === 0) return 0
  // Rejet rapide : sous-séquence ?
  let at = from
  let first = from
  for (let i = 0; i < m; i++) {
    at = lower.indexOf(query[i] as string, at)
    if (at < 0) return null
    if (i === 0) first = at
    at++
  }
  const end = lower.lastIndexOf(query[m - 1] as string) + 1
  ensureCapacity(end)
  // Le caractère avant la zone compte pour le bonus de son premier caractère ; le début du texte
  // (ou du nom, après un `/`) vaut un début de segment.
  let prevClass = first > 0 ? charClass(text[first - 1] as string) : DELIMITER
  for (let j = first; j < end; j++) {
    const c = charClass(text[j] as string)
    bonus[j] = bonusFor(prevClass, c)
    prevClass = c
  }
  // Première ligne : le premier caractère de la requête.
  const q0 = query[0]
  for (let j = first; j < end; j++) {
    if (lower[j] === q0) {
      prevRow[j] = SCORE_MATCH + (bonus[j] as number) * FIRST_CHAR_MULTIPLIER
      prevRun[j] = bonus[j] as number
    } else prevRow[j] = NONE
  }
  for (let i = 1; i < m; i++) {
    const qi = query[i]
    // Meilleur score d'un appariement précédent suivi d'un trou jusqu'à j (exclu j-1).
    let gap = NONE
    for (let j = first; j < end; j++) {
      if (j - 2 >= first) gap = Math.max(gap + GAP_EXTENSION, (prevRow[j - 2] as number) + GAP_START)
      if (lower[j] !== qi) {
        row[j] = NONE
        continue
      }
      const b = bonus[j] as number
      let best = gap === NONE ? NONE : gap + SCORE_MATCH + b
      let bestRun = b
      const diag = j > first ? (prevRow[j - 1] as number) : NONE
      if (diag !== NONE) {
        // Suite contiguë : elle garde le bonus de son premier caractère (un début de mot).
        const runBonus = Math.max(b, prevRun[j - 1] as number, BONUS_CONSECUTIVE)
        const contiguous = diag + SCORE_MATCH + runBonus
        if (contiguous >= best) {
          best = contiguous
          bestRun = runBonus
        }
      }
      row[j] = best
      run[j] = bestRun
    }
    // Échange des lignes.
    ;[prevRow, row] = [row, prevRow]
    ;[prevRun, run] = [run, prevRun]
  }
  let max = NONE
  for (let j = first; j < end; j++) if ((prevRow[j] as number) > max) max = prevRow[j] as number
  return max === NONE ? null : max
}

// ─── Classement ─────────────────────────────────────────────────────────────

export const MAX_RESULTS = 100
const MAX_QUERY = 200

/** Chemins préparés pour le score (calculés une fois par liste). */
export interface PreparedFiles {
  paths: string[]
  lower: string[]
  /** Indice du début du nom de fichier dans le chemin. */
  nameStart: number[]
}

/** Minuscules de même longueur que l'original (rares lettres dont la minuscule s'allonge, comme `İ`). */
function lowerSameLength(text: string): string {
  const lower = text.toLowerCase()
  if (lower.length === text.length) return lower
  return Array.from(text, (ch) => {
    const l = ch.toLowerCase()
    return l.length === ch.length ? l : ch
  }).join('')
}

export function prepareFiles(paths: string[]): PreparedFiles {
  return {
    paths,
    lower: paths.map(lowerSameLength),
    nameStart: paths.map((p) => p.lastIndexOf('/') + 1),
  }
}

interface Ranked {
  index: number
  /** 1 : toute la requête dans le nom du fichier ; 0 : dans le chemin. */
  tier: number
  score: number
  length: number
}

/** Les `limit` meilleurs, triés, sans trier toute la liste (des dizaines de milliers d'entrées). */
class Best {
  readonly items: Ranked[] = []
  constructor(
    private readonly limit: number,
    private readonly paths: readonly string[],
  ) {}

  /** Négatif si `a` passe avant `b`. */
  private compare(a: Ranked, b: Ranked): number {
    return (
      b.tier - a.tier ||
      b.score - a.score ||
      a.length - b.length ||
      ((this.paths[a.index] as string) < (this.paths[b.index] as string) ? -1 : 1)
    )
  }

  push(r: Ranked): void {
    const items = this.items
    if (items.length >= this.limit && this.compare(r, items[items.length - 1] as Ranked) >= 0) return
    let lo = 0
    let hi = items.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.compare(items[mid] as Ranked, r) <= 0) lo = mid + 1
      else hi = mid
    }
    items.splice(lo, 0, r)
    if (items.length > this.limit) items.pop()
  }
}

/**
 * Les `limit` meilleurs chemins (relatifs) pour `query`. Sans `/`, chaque morceau de la requête
 * (séparés par des espaces) est cherché d'abord dans le nom du fichier, qui l'emporte toujours
 * sur un appariement dans le reste du chemin. À score égal, le chemin le plus court passe devant.
 */
export function rankFiles(prepared: PreparedFiles, query: string, limit = MAX_RESULTS): string[] {
  const pieces = query.slice(0, MAX_QUERY).normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean)
  if (pieces.length === 0 || limit <= 0) return []
  const { paths, lower, nameStart } = prepared
  const best = new Best(limit, paths)

  // 1. Toute la requête dans le nom du fichier (le premier rang).
  const inName = new Uint8Array(paths.length)
  let nameHits = 0
  if (pieces.every((p) => !p.includes('/')))
    for (let index = 0; index < paths.length; index++) {
      const path = paths[index] as string
      const low = lower[index] as string
      let score = 0
      for (const piece of pieces) {
        const s = fuzzyScore(path, low, nameStart[index] as number, piece)
        if (s === null) {
          score = NONE
          break
        }
        score += s
      }
      if (score === NONE) continue
      inName[index] = 1
      nameHits++
      best.push({ index, tier: 1, score, length: path.length })
    }

  // 2. Dans le chemin : inutile si les noms remplissent déjà la liste (ils passent toujours avant).
  if (nameHits < limit)
    for (let index = 0; index < paths.length; index++) {
      if (inName[index]) continue
      const path = paths[index] as string
      const low = lower[index] as string
      let score = 0
      for (const piece of pieces) {
        const s =
          (piece.includes('/') ? null : fuzzyScore(path, low, nameStart[index] as number, piece)) ??
          fuzzyScore(path, low, 0, piece)
        if (s === null) {
          score = NONE
          break
        }
        score += s
      }
      if (score !== NONE) best.push({ index, tier: 0, score, length: path.length })
    }

  return best.items.map((r) => paths[r.index] as string)
}
