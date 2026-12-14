/**
 * Git, en lecture seule : statut du dépôt, fichiers ignorés, contenu au HEAD. Pur Node.
 *
 * - Jamais de shell : les chemins passent tels quels en arguments ou sur l'entrée standard.
 * - `GIT_OPTIONAL_LOCKS=0` : `git status` ne prend jamais `index.lock` (il rafraîchirait l'index),
 *   donc ne gêne pas un commit lancé au même moment par Noah ou par Claude.
 * - Les chemins renvoyés sont logiques (calculés depuis le dossier demandé et `--show-cdup`), pas
 *   ceux résolus par git : `/tmp/x` reste `/tmp/x` et ne devient pas `/private/tmp/x`.
 */
import { readlinkSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import type { GitChange, GitChangeStatus, GitStatus } from '@shared/files'
import { childEnv } from '../childEnv'
import { isExecutable, type RunOptions, type RunResult, run } from './exec'
import { nfc } from './paths'

// ─── Binaire et environnement ───────────────────────────────────────────────

/** Le dossier développeur choisi par `xcode-select` (Xcode ou les Command Line Tools). */
const DEVELOPER_DIR_LINK = '/var/db/xcode_select_link'

/**
 * Les git possibles, du préféré au dernier recours. L'app lancée du Dock n'a que
 * `/usr/bin:/bin:/usr/sbin:/sbin` dans son PATH, d'où des chemins absolus.
 * `/usr/bin/git` n'en fait pas partie : c'est un relais `xcrun` (~10 ms de plus par appel) qui,
 * sans outils développeur installés, ouvre à chaque appel la fenêtre d'installation de macOS.
 */
export function gitCandidates(): string[] {
  const list = ['/opt/homebrew/bin/git', '/usr/local/bin/git']
  try {
    list.push(join(readlinkSync(DEVELOPER_DIR_LINK), 'usr/bin/git'))
  } catch {
    // pas de `xcode-select` configuré
  }
  list.push(
    '/Library/Developer/CommandLineTools/usr/bin/git',
    '/Applications/Xcode.app/Contents/Developer/usr/bin/git',
  )
  return list
}

let foundGit: string | null | undefined

/** Le premier git exécutable (cherché une fois) ; `null` si aucun : les fonctions Git sont alors muettes. */
export function findGit(): string | null {
  foundGit ??= gitCandidates().find(isExecutable) ?? null
  return foundGit
}

/**
 * L'environnement de l'app (`childEnv` : sans le jeton Claude), sans aucune variable `GIT_*` héritée
 * (un `GIT_DIR` ou un `GIT_INDEX_FILE` ferait lire un autre dépôt), plus les nôtres.
 */
function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(childEnv())) if (!key.startsWith('GIT_')) env[key] = value
  env.GIT_OPTIONAL_LOCKS = '0'
  env.GIT_TERMINAL_PROMPT = '0'
  // Jamais de réseau : dans un clone partiel, un objet absent déclencherait un fetch paresseux qui
  // exécute la config de transport du dépôt (`core.sshCommand`, `credential.helper`…).
  env.GIT_NO_LAZY_FETCH = '1'
  return env
}

export interface GitOptions {
  /** Binaire git ; défaut : `findGit()`. `null` : pas de git (tests). */
  git?: string | null
  /** Annulation : tout processus en cours est tué (arrêt de l'app). */
  signal?: AbortSignal
}

const TIMEOUT_MS = 10_000

/**
 * Réglages passés à chaque appel : la config du dépôt lu est celle d'un tiers. Pas de démon
 * `fsmonitor` (il survivrait à l'app et exécute un programme du dépôt), pas de hooks. Les filtres
 * (`filter.*.clean`) que `git status` lance sur les fichiers modifiés ne se coupent pas ainsi :
 * `getGitStatus` n'est appelé que pour un dossier approuvé (voir `FilesService`).
 */
export const HARDENING_ARGS = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null']

/** `git -C <cwd> …` ; `null` si git est introuvable. */
async function git(
  cwd: string,
  args: string[],
  options: GitOptions,
  extra: Omit<RunOptions, 'env' | 'signal'> = {},
): Promise<RunResult | null> {
  const bin = options.git === undefined ? findGit() : options.git
  if (!bin) return null
  return run(bin, [...HARDENING_ARGS, '-C', cwd, ...args], {
    timeoutMs: TIMEOUT_MS,
    ...extra,
    env: gitEnv(),
    signal: options.signal,
  })
}

// ─── Dépôt ──────────────────────────────────────────────────────────────────

export interface RepoInfo {
  /**
   * Racine du dépôt, dans la forme du dossier demandé : si `/var/folders/…/p` est demandé,
   * c'est `/var/folders/…/p` et non `/private/var/folders/…/p` (le chemin réel que donne git).
   */
  root: string
  /** Chemin de `dir` dans le dépôt (`src/` ou vide), comme `--show-prefix`. */
  prefix: string
  /** Chemin absolu, dans la forme du dossier demandé, d'un chemin relatif à la racine du dépôt. */
  toPath: (relPath: string) => string
  /** Dossier Git de ce worktree (`HEAD`, `index`), chemin réel. */
  gitDir: string
  /** Dossier Git commun (`refs`, `packed-refs`) : le même hors worktree. */
  commonDir: string
}

const realOrNull = (path: string) =>
  realpath(path).then(
    (p) => nfc(p),
    () => null,
  )

/**
 * La racine du dépôt (chemin réel, celui de git) exprimée dans la forme de `dir` : le premier
 * ancêtre logique de `dir` dont le chemin réel est cette racine. Sinon (lien symbolique vers un
 * sous-dossier du dépôt), seuls les chemins sous `dir` gardent sa forme, les autres restent réels.
 */
async function logicalForm(dir: string, realTop: string): Promise<Pick<RepoInfo, 'root' | 'toPath'>> {
  for (let candidate = dir; ; candidate = dirname(candidate)) {
    if ((await realOrNull(candidate)) === realTop)
      return { root: candidate, toPath: (rel) => nfc(join(candidate, rel)) }
    if (dirname(candidate) === candidate) break
  }
  const realDir = await realOrNull(dir)
  return {
    root: realTop,
    toPath: (rel) => {
      const real = nfc(join(realTop, rel))
      return realDir && real.startsWith(`${realDir}/`) ? join(dir, real.slice(realDir.length + 1)) : real
    },
  }
}

/** Le dépôt qui contient `dir` ; `null` hors dépôt (ou dossier absent, ou dans `.git`). */
export async function repoInfo(dir: string, options: GitOptions = {}): Promise<RepoInfo | null> {
  const r = await git(
    dir,
    ['rev-parse', '--show-toplevel', '--show-prefix', '--absolute-git-dir', '--git-common-dir'],
    options,
  )
  if (r?.code !== 0) return null
  const [top, prefix, gitDir, commonDir] = r.stdout.toString('utf8').split('\n')
  if (!top || prefix === undefined || !gitDir || !commonDir) return null
  return {
    ...(await logicalForm(dir, nfc(top))),
    prefix: nfc(prefix),
    gitDir,
    commonDir: resolve(dir, commonDir),
  }
}

// ─── Fichiers ignorés ───────────────────────────────────────────────────────

/**
 * Noms des entrées de `dir` ignorées par Git (`.gitignore`, `info/exclude`, exclusions globales).
 * Un seul `git check-ignore` pour tout le dossier ; les dossiers sont passés avec un `/` final pour
 * que les motifs `dossier/` s'appliquent. Les fichiers suivis ne sont jamais « ignorés ».
 * Ensemble vide hors dépôt ou en cas d'échec : le marquage est un confort, pas une erreur.
 */
export async function gitIgnoredNames(
  dir: string,
  entries: readonly { name: string; isDir: boolean }[],
  options: GitOptions = {},
): Promise<Set<string>> {
  if (entries.length === 0) return new Set()
  // `./` devant un nom en `:` : sinon git y lirait une « magie » de pathspec (`:(top)…`).
  const input = `${entries
    .map((e) => `${e.name.startsWith(':') ? './' : ''}${e.name}${e.isDir ? '/' : ''}`)
    .join('\0')}\0`
  const r = await git(dir, ['check-ignore', '-z', '--stdin'], options, {
    input,
    timeoutMs: 5_000,
    maxBytes: 16 * 1024 * 1024,
  }).catch(() => null)
  // 0 : au moins un ignoré ; 1 : aucun ; 128 : hors dépôt.
  if (r?.code !== 0) return new Set()
  return new Set(
    r.stdout
      .toString('utf8')
      .split('\0')
      .filter(Boolean)
      .map((name) => nfc(name.replace(/^\.\//, '').replace(/\/$/, ''))),
  )
}

// ─── Statut ─────────────────────────────────────────────────────────────────

/** Au-delà, la liste des changements est coupée (`truncated`). */
export const MAX_CHANGES = 5_000
const MAX_STATUS_BYTES = 64 * 1024 * 1024

/** Statut d'une entrée ordinaire (`1 XY …`) par rapport au HEAD, index et copie de travail confondus. */
function combinedStatus(xy: string): GitChangeStatus {
  const [x, y] = xy
  if (x === 'T' || y === 'T') return 'typechange'
  if (x === 'A' || y === 'A') return 'added' // `.A` : `git add -N`
  if (x === 'D' || y === 'D') return 'deleted'
  return 'modified'
}

/** Ce qui suit le `count`-ième espace : le chemin, qui peut lui-même contenir des espaces. */
function afterFields(record: string, count: number): string {
  let at = -1
  for (let i = 0; i < count; i++) {
    at = record.indexOf(' ', at + 1)
    if (at < 0) return ''
  }
  return record.slice(at + 1)
}

/**
 * Lit la sortie de `git status --porcelain=v2 --branch -z`. `cut` : la sortie a été coupée,
 * son dernier enregistrement est peut-être incomplet.
 */
export function parseStatus(
  output: string,
  repoRoot: string,
  cut = false,
  toPath: (relPath: string) => string = (rel) => nfc(join(repoRoot, rel)),
): GitStatus {
  const records = output.split('\0')
  if (cut) records.pop()
  let branch: string | null = null
  let head: string | undefined
  let ahead = 0
  let behind = 0
  let truncated = cut
  const changes = new Map<string, GitChange>()
  const add = (rel: string, status: GitChangeStatus, oldRel?: string) => {
    if (!rel) return
    const known = changes.get(rel)
    // Suppression indexée puis fichier recréé (non suivi) : modifié par rapport au HEAD.
    if (known?.status === 'deleted' && status === 'untracked') {
      known.status = 'modified'
      return
    }
    const change: GitChange = { path: toPath(rel), relPath: nfc(rel), status }
    if (oldRel) change.oldPath = toPath(oldRel)
    changes.set(rel, change)
  }

  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    if (!record) continue
    if (record.startsWith('# ')) {
      const space = record.indexOf(' ', 2)
      const key = space < 0 ? record.slice(2) : record.slice(2, space)
      const value = space < 0 ? '' : record.slice(space + 1)
      if (key === 'branch.oid') head = value === '(initial)' ? undefined : value.slice(0, 7)
      else if (key === 'branch.head') branch = value === '(detached)' ? null : value
      else if (key === 'branch.ab') {
        const m = /^\+(\d+) -(\d+)$/.exec(value)
        if (m) {
          ahead = Number(m[1])
          behind = Number(m[2])
        }
      }
      continue
    }
    if (changes.size >= MAX_CHANGES) {
      truncated = true
      break
    }
    const type = record[0]
    const xy = record.slice(2, 4)
    if (type === '?') add(record.slice(2), 'untracked')
    else if (type === '1') add(afterFields(record, 8), combinedStatus(xy))
    else if (type === '2') {
      // `2 XY … Rscore <chemin>\0<ancien chemin>` ; `C` (copie) : un nouveau fichier.
      const oldRel = records[++i]
      if (xy.includes('R')) add(afterFields(record, 9), 'renamed', oldRel)
      else add(afterFields(record, 9), 'added')
    } else if (type === 'u') add(afterFields(record, 10), 'conflicted')
  }

  const status: GitStatus = { repoRoot, branch, ahead, behind, changes: [...changes.values()], truncated }
  if (head) status.head = head
  return status
}

/** `git status`, avec renommages quel que soit le réglage. */
const STATUS_ARGS = ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--find-renames']

/**
 * Statut du dépôt qui contient `root` (le dépôt entier), `null` hors dépôt.
 * `rev-parse` (la racine) et `status` partent en même temps.
 */
export async function getGitStatus(root: string, options: GitOptions = {}): Promise<GitStatus | null> {
  const [info, r] = await Promise.all([
    repoInfo(root, options),
    git(root, STATUS_ARGS, options, { maxBytes: MAX_STATUS_BYTES }),
  ])
  if (!info || !r) return null
  if (r.timedOut) throw new Error('Git n’a pas répondu à temps (statut du dépôt).')
  if (r.code !== 0 && !r.overflow) return null // annulé, ou dépôt illisible
  return parseStatus(r.stdout.toString('utf8'), info.root, r.overflow, info.toPath)
}

// ─── Contenu au HEAD ────────────────────────────────────────────────────────

/** Le dossier existant le plus proche (le fichier, voire son dossier, peut avoir été supprimé). */
async function existingAncestor(path: string): Promise<string | null> {
  let dir = dirname(path)
  for (;;) {
    const s = await stat(dir).catch(() => null)
    if (s?.isDirectory()) return dir
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

export type HeadContent =
  /** Hors dépôt. */
  | { kind: 'no-repo' }
  /** Absent du HEAD (nouveau fichier, dépôt sans commit, ou pas un fichier au HEAD). */
  | { kind: 'absent' }
  | { kind: 'too-large' }
  | { kind: 'content'; bytes: Buffer }

/**
 * Le fichier tel qu'il est au HEAD (`git cat-file blob HEAD:<chemin>`, octets bruts, sans filtre :
 * pas de smudge LFS qui irait sur le réseau). `oldPath` : son ancien chemin s'il a été renommé.
 */
export async function readAtHead(
  path: string,
  maxBytes: number,
  options: GitOptions & { oldPath?: string } = {},
): Promise<HeadContent> {
  const dir = await existingAncestor(path)
  if (!dir) return { kind: 'no-repo' }
  const info = await repoInfo(dir, options)
  if (!info) return { kind: 'no-repo' }
  let rel = `${info.prefix}${relative(dir, path)}`
  if (options.oldPath) {
    const old = relative(info.root, options.oldPath)
    if (old && old !== '..' && !old.startsWith('../')) rel = old
  }
  const r = await git(dir, ['cat-file', 'blob', `HEAD:${rel}`], options, { maxBytes })
  if (!r) return { kind: 'no-repo' }
  if (r.timedOut) throw new Error('Git n’a pas répondu à temps (contenu au HEAD).')
  if (r.overflow) return { kind: 'too-large' }
  if (r.code !== 0) return { kind: 'absent' }
  return { kind: 'content', bytes: r.stdout }
}
