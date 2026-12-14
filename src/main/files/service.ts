/**
 * Le service des fichiers, derrière les handlers IPC de `WallyInvokeApi` (src/shared/ipc.ts) :
 * arborescence, recherche, lecture, Git en lecture seule et suivi du projet ouvert.
 * Pur Node : `src/main/index.ts` fait le lien avec Electron (IPC, protocole `wally-file:`).
 *
 * Les chemins reçus sont déjà validés et normalisés par `absolutePathArg` (src/main/files/paths.ts).
 */
import { EventEmitter } from 'node:events'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  DirEntry,
  FileContent,
  FileDiff,
  FileSearchResult,
  GitStatus,
  GitStatusUpdate,
  ProjectChange,
} from '@shared/files'
import { type GitOptions, getGitStatus, repoInfo } from './git'
import { listDirectory } from './list'
import { getFileDiff, readFile } from './read'
import { type FileList, listProjectFiles, type PreparedFiles, prepareFiles, rankFiles } from './search'
import { ProjectWatcher } from './watch'

export interface FilesServiceOptions {
  /** Le CLI de Claude Code, qui sert de ripgrep. */
  cliPath?: string
  homeDir?: string
  /** Binaire git (défaut : `findGit()`), `null` pour s'en passer. */
  git?: string | null
  /**
   * Le dossier est-il approuvé ? `git status` peut exécuter des filtres de la config du dépôt : il ne
   * part que pour un dossier approuvé. Défaut : non approuvé (pas de statut Git).
   */
  isTrusted?: (dir: string) => Promise<boolean>
  /** Durée de validité de la liste des fichiers d'un dossier qui n'est pas suivi. */
  unwatchedListTtlMs?: number
  filesWindowMs?: number
  gitWindowMs?: number
  listLimit?: number
  listTimeoutMs?: number
}

type Events = {
  projectChanged: [change: ProjectChange]
  gitStatusUpdated: [update: GitStatusUpdate]
}

interface CachedList {
  at: number
  list: Promise<{ list: FileList; prepared: PreparedFiles }>
}

interface Watched {
  root: string
  watcher: ProjectWatcher | null
  gitRunning: boolean
  gitDirty: boolean
  /** Dernier statut connu de la fenêtre (JSON) : un recalcul identique ne repart pas. */
  lastStatus: string | undefined
}

/** Listes de fichiers gardées en mémoire (une par racine récemment cherchée). */
const MAX_CACHED_LISTS = 4

export class FilesService extends EventEmitter<Events> {
  private readonly options: FilesServiceOptions
  private lifetime = new AbortController()
  private readonly lists = new Map<string, CachedList>()
  private watched: Watched | null = null
  private watchRequest = 0
  /** Derniers renommages vus par dépôt (nouveau chemin → ancien), pour le diff d'un fichier renommé. */
  private renames = new Map<string, Map<string, string>>()

  constructor(options: FilesServiceOptions = {}) {
    super()
    this.options = options
  }

  private get git(): GitOptions {
    return { git: this.options.git, signal: this.lifetime.signal }
  }

  /** Arrête tout : suivi, minuteurs, processus git et ripgrep en cours. */
  stop(): void {
    this.stopWatching()
    this.lifetime.abort()
    this.lifetime = new AbortController()
    this.lists.clear()
    this.renames.clear()
  }

  // ─── Lecture ──────────────────────────────────────────────────────────────

  listDirectory(dir: string): Promise<DirEntry[]> {
    return listDirectory(dir, this.git)
  }

  readFile(path: string): Promise<FileContent> {
    return readFile(path)
  }

  /** Le statut Git, seulement pour un dossier approuvé (sinon `null`, comme hors dépôt). */
  private async trustedGitStatus(root: string): Promise<GitStatus | null> {
    if (!(await this.options.isTrusted?.(root).catch(() => false))) return null
    return getGitStatus(root, this.git)
  }

  async getGitStatus(root: string): Promise<GitStatus | null> {
    const status = await this.trustedGitStatus(root)
    this.remember(status)
    if (this.watched?.root === root) this.watched.lastStatus = JSON.stringify(status)
    return status
  }

  getFileDiff(path: string): Promise<FileDiff> {
    let oldPath: string | undefined
    for (const renames of this.renames.values()) oldPath ??= renames.get(path)
    return getFileDiff(path, { ...this.git, oldPath })
  }

  private remember(status: GitStatus | null): void {
    if (!status) return
    const renames = new Map<string, string>()
    for (const c of status.changes) if (c.oldPath) renames.set(c.path, c.oldPath)
    this.renames.delete(status.repoRoot)
    this.renames.set(status.repoRoot, renames)
    while (this.renames.size > MAX_CACHED_LISTS)
      this.renames.delete(this.renames.keys().next().value as string)
  }

  // ─── Recherche ────────────────────────────────────────────────────────────

  async searchFiles(root: string, query: string): Promise<FileSearchResult> {
    if (!query.trim()) return { paths: [], truncated: false }
    const { list, prepared } = await this.fileList(root)
    return { paths: rankFiles(prepared, query).map((rel) => join(root, rel)), truncated: list.truncated }
  }

  /**
   * La liste des fichiers de `root`, en cache : jusqu'au prochain fichier créé ou supprimé si
   * `root` est suivi, quelques secondes sinon (rien ne dirait qu'elle a vieilli).
   */
  private fileList(root: string): CachedList['list'] {
    const cached = this.lists.get(root)
    const ttl = this.options.unwatchedListTtlMs ?? 10_000
    if (cached && (this.watched?.root === root || Date.now() - cached.at < ttl)) return cached.list
    const list = listProjectFiles(root, {
      cliPath: this.options.cliPath,
      homeDir: this.options.homeDir,
      limit: this.options.listLimit,
      timeoutMs: this.options.listTimeoutMs,
      signal: this.lifetime.signal,
    }).then((l) => ({ list: l, prepared: prepareFiles(l.files) }))
    const entry: CachedList = { at: Date.now(), list }
    this.lists.delete(root)
    this.lists.set(root, entry)
    while (this.lists.size > MAX_CACHED_LISTS) this.lists.delete(this.lists.keys().next().value as string)
    // Un échec n'est pas mis en cache.
    list.catch(() => {
      if (this.lists.get(root) === entry) this.lists.delete(root)
    })
    return list
  }

  // ─── Suivi du projet ouvert ───────────────────────────────────────────────

  /** Suit un seul dossier à la fois (`null` pour arrêter) ; pousse `projectChanged` et `gitStatusUpdated`. */
  async watchProject(root: string | null): Promise<void> {
    const request = ++this.watchRequest
    if (this.watched?.root === root) return
    this.stopWatching()
    if (!root) return
    const gitDirs = await this.externalGitDirs(root)
    // Une autre demande est arrivée pendant ce temps : c'est elle qui compte.
    if (request !== this.watchRequest) return
    // Une liste faite avant le suivi a pu manquer des créations : elle sera refaite.
    this.lists.delete(root)
    const watched: Watched = {
      root,
      watcher: null,
      gitRunning: false,
      gitDirty: false,
      lastStatus: undefined,
    }
    watched.watcher = new ProjectWatcher({
      root,
      homeDir: this.options.homeDir,
      gitDirs,
      filesWindowMs: this.options.filesWindowMs,
      gitWindowMs: this.options.gitWindowMs,
      onFiles: (paths, structural) => {
        if (this.watched !== watched) return
        if (structural) this.lists.delete(root)
        this.emit('projectChanged', { root, paths })
      },
      onGit: () => void this.refreshGit(watched),
    })
    this.watched = watched
    // Dossier absent : rien à suivre, sans erreur (la fenêtre le saura en le lisant).
    watched.watcher.start()
  }

  /** Les dossiers Git que le suivi de `root` ne couvre pas (racine dans un sous-dossier, worktree). */
  private async externalGitDirs(root: string): Promise<string[]> {
    const info = await repoInfo(root, this.git).catch(() => null)
    if (!info) return []
    const inside = await stat(join(root, '.git')).catch(() => null)
    if (info.root === root && inside?.isDirectory()) return []
    return [...new Set([info.gitDir, info.commonDir])]
  }

  private stopWatching(): void {
    this.watched?.watcher?.stop()
    this.watched = null
  }

  /** Recalcule le statut du projet suivi ; jamais deux à la fois (un seul de rattrapage). */
  private async refreshGit(watched: Watched): Promise<void> {
    if (watched.gitRunning) {
      watched.gitDirty = true
      return
    }
    watched.gitRunning = true
    try {
      do {
        watched.gitDirty = false
        let status: GitStatus | null
        try {
          status = await this.trustedGitStatus(watched.root)
        } catch {
          continue // git trop lent : on garde le dernier statut poussé
        }
        if (this.watched !== watched) return
        this.remember(status)
        const json = JSON.stringify(status)
        if (json === watched.lastStatus) continue
        watched.lastStatus = json
        this.emit('gitStatusUpdated', { root: watched.root, status })
      } while (watched.gitDirty && this.watched === watched)
    } finally {
      watched.gitRunning = false
    }
  }

  /** La confiance d'un dossier a changé : le statut du projet suivi est recalculé. */
  folderTrustChanged(): void {
    if (this.watched) void this.refreshGit(this.watched)
  }

  /** Pour les tests et le diagnostic. */
  get watchedRoot(): string | null {
    return this.watched?.root ?? null
  }
}
