/**
 * Suivi du dossier de projet ouvert : `fs.watch` récursif (FSEvents sur macOS) sur la racine, plus
 * les dossiers Git qui sont hors de la racine (racine dans un sous-dossier du dépôt, worktree).
 * Les événements sont regroupés dans une fenêtre fixe (pas un anti-rebond qui repousserait sans
 * fin pendant une compilation). Pur Node, sans Electron.
 */
import { type FSWatcher, watch } from 'node:fs'
import { join, sep } from 'node:path'
import { nfc } from './paths'

export type ChangeKind = 'ignore' | 'file' | 'git'

/** Les fichiers d'un dossier Git dont dépend le statut : HEAD, index, branches et étiquettes. */
export function isGitStateFile(parts: readonly string[]): boolean {
  const [first] = parts
  if (parts.length === 1) return first === 'HEAD' || first === 'index' || first === 'packed-refs'
  return first === 'refs'
}

/**
 * Ce que signifie un changement à `relPath` (relatif à la racine suivie) :
 * - `git` : l'état du dépôt (`.git/HEAD`, `.git/index`, `.git/refs/**`) ;
 * - `ignore` : le reste de `.git` (objets, journaux), tout `node_modules`, les `.git` des dépôts
 *   imbriqués, `.DS_Store`, et `Library/` quand la racine est le home ;
 * - `file` : un fichier du projet.
 */
export function classifyChange(relPath: string, rootIsHome = false): ChangeKind {
  const parts = relPath.split(sep).filter(Boolean)
  if (parts[0] === '.git') return isGitStateFile(parts.slice(1)) ? 'git' : 'ignore'
  if (parts.includes('node_modules') || parts.includes('.git')) return 'ignore'
  if (rootIsHome && parts[0] === 'Library') return 'ignore'
  if (parts.at(-1) === '.DS_Store') return 'ignore'
  return 'file'
}

export interface ProjectWatcherOptions {
  root: string
  /** Le home : s'il est la racine, `Library/` est écarté. */
  homeDir?: string
  /** Dossiers Git hors de la racine à suivre aussi (seuls HEAD, index et refs comptent). */
  gitDirs?: readonly string[]
  /**
   * Fichiers du projet changés (chemins absolus sous `root`), `null` s'ils sont trop nombreux ;
   * `structural` : au moins une création, suppression ou un renommage.
   */
  onFiles: (paths: string[] | null, structural: boolean) => void
  /** Le statut Git est peut-être à recalculer. */
  onGit: () => void
  filesWindowMs?: number
  gitWindowMs?: number
  /** Au-delà, `paths` vaut `null` : tout relire. */
  maxPaths?: number
}

export class ProjectWatcher {
  private readonly watchers: FSWatcher[] = []
  private paths = new Set<string>()
  private overflow = false
  private structural = false
  private filesTimer: NodeJS.Timeout | null = null
  private gitTimer: NodeJS.Timeout | null = null
  private stopped = false
  private readonly rootIsHome: boolean
  private readonly filesWindowMs: number
  private readonly gitWindowMs: number
  private readonly maxPaths: number

  constructor(private readonly options: ProjectWatcherOptions) {
    this.rootIsHome = options.homeDir !== undefined && options.root === options.homeDir
    this.filesWindowMs = options.filesWindowMs ?? 200
    this.gitWindowMs = options.gitWindowMs ?? 300
    this.maxPaths = options.maxPaths ?? 500
  }

  /** `false` si la racine n'existe pas (rien n'est suivi, sans erreur). */
  start(): boolean {
    if (this.stopped) return false
    const root = this.add(this.options.root, (event, filename) => this.onRootEvent(event, filename))
    if (!root) return false
    for (const dir of this.options.gitDirs ?? [])
      this.add(dir, (_event, filename) => {
        if (filename === null || isGitStateFile(filename.split(sep).filter(Boolean))) this.scheduleGit()
      })
    return true
  }

  stop(): void {
    this.stopped = true
    for (const w of this.watchers) w.close()
    this.watchers.length = 0
    if (this.filesTimer) clearTimeout(this.filesTimer)
    if (this.gitTimer) clearTimeout(this.gitTimer)
    this.filesTimer = this.gitTimer = null
    this.paths.clear()
  }

  private add(dir: string, listener: (event: string, filename: string | null) => void): FSWatcher | null {
    try {
      const w = watch(dir, { recursive: true }, (event, filename) =>
        listener(event, filename === null ? null : filename.toString()),
      )
      // Dossier supprimé, volume démonté… : on arrête ce watcher et on fait tout relire.
      w.on('error', () => {
        w.close()
        if (this.stopped) return
        this.overflow = true
        this.structural = true
        this.scheduleFiles()
        this.scheduleGit()
      })
      this.watchers.push(w)
      return w
    } catch {
      return null
    }
  }

  private onRootEvent(event: string, filename: string | null): void {
    if (this.stopped) return
    // Le système n'a pas dit quel fichier : tout relire.
    if (filename === null) {
      this.overflow = true
      this.structural = true
      this.scheduleFiles()
      this.scheduleGit()
      return
    }
    const kind = classifyChange(filename, this.rootIsHome)
    if (kind === 'ignore') return
    if (kind === 'file') {
      if (!this.overflow) {
        this.paths.add(nfc(join(this.options.root, filename)))
        if (this.paths.size > this.maxPaths) {
          this.overflow = true
          this.paths.clear()
        }
      }
      if (event === 'rename') this.structural = true
      this.scheduleFiles()
    }
    // Un fichier du projet ou l'état du dépôt : le statut Git peut avoir changé.
    this.scheduleGit()
  }

  private scheduleFiles(): void {
    if (this.filesTimer || this.stopped) return
    this.filesTimer = setTimeout(() => {
      this.filesTimer = null
      const paths = this.overflow ? null : [...this.paths]
      const structural = this.structural
      this.paths = new Set()
      this.overflow = false
      this.structural = false
      if (paths === null || paths.length > 0) this.options.onFiles(paths, structural)
    }, this.filesWindowMs)
  }

  private scheduleGit(): void {
    if (this.gitTimer || this.stopped) return
    this.gitTimer = setTimeout(() => {
      this.gitTimer = null
      this.options.onGit()
    }, this.gitWindowMs)
  }
}
