/**
 * Surveillance des fichiers de sessions. Pur Node, sans Electron.
 *
 * - `ProjectsWatcher` : `fs.watch` récursif sur `~/.claude/projects` pour découvrir et mettre à
 *   jour les sessions ; regroupe les événements par session (au plus un signal par fenêtre).
 * - `ConversationWatcher` : la conversation ouverte. `fs.watch` sur son JSONL et sur son dossier
 *   `subagents/`, plus un stat de secours chaque seconde : chokidar rate des écritures
 *   rapprochées (LESSONS, phase 0), et un `fs.watch` peut perdre un événement.
 */
import { type FSWatcher, watch } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { isClaudeMemFolder, isSessionId } from './paths'

export interface SessionTouch {
  /** Nom du dossier projet (`-Users-…`). */
  folder: string
  sessionId: string
}

/**
 * Session concernée par un chemin relatif à `~/.claude/projects` :
 * `<dossier>/<id>.jsonl`, ou `<dossier>/<id>/…` (sous-agents, `archived.json`, `custom-title.json`).
 * `null` pour claude-mem, `memory/`, les sorties déportées (`tool-results/`) et le reste.
 */
export function sessionOfPath(relPath: string): SessionTouch | null {
  const parts = relPath.split(sep).join('/').split('/').filter(Boolean)
  const [folder, second, third] = parts
  if (!folder || !second || isClaudeMemFolder(folder)) return null
  if (parts.length === 2) {
    const id = second.endsWith('.jsonl') ? second.slice(0, -'.jsonl'.length) : second
    return isSessionId(id) ? { folder, sessionId: id } : null
  }
  if (!isSessionId(second) || third === 'tool-results') return null
  return { folder, sessionId: second }
}

/** Surveille tout `~/.claude/projects` et signale, par session, ce qui a bougé. */
export class ProjectsWatcher {
  private watcher: FSWatcher | null = null
  private pending = new Map<string, { touch: SessionTouch; timer: NodeJS.Timeout }>()
  private rescanTimer: NodeJS.Timeout | null = null

  constructor(
    private readonly root: string,
    private readonly onTouch: (touch: SessionTouch) => void,
    /** Appelé quand le système ne dit pas quel fichier a changé : tout relire. */
    private readonly onRescan: () => void,
    private readonly windowMs = 250,
  ) {}

  start(): boolean {
    if (this.watcher) return true
    try {
      this.watcher = watch(this.root, { recursive: true }, (_event, filename) => this.handle(filename))
      this.watcher.on('error', () => this.stop())
      return true
    } catch {
      return false // dossier absent (aucune session encore) : le service réessaiera
    }
  }

  stop(): void {
    this.watcher?.close()
    this.watcher = null
    for (const { timer } of this.pending.values()) clearTimeout(timer)
    this.pending.clear()
    if (this.rescanTimer) clearTimeout(this.rescanTimer)
    this.rescanTimer = null
  }

  private handle(filename: string | Buffer | null): void {
    if (filename === null) {
      this.rescanTimer ??= setTimeout(() => {
        this.rescanTimer = null
        this.onRescan()
      }, 1000)
      return
    }
    const touch = sessionOfPath(filename.toString())
    if (!touch || this.pending.has(touch.sessionId)) return
    // Fenêtre fixe (pas un anti-rebond qui repousse) : une session qui écrit sans arrêt
    // est quand même recalculée toutes les `windowMs`.
    const timer = setTimeout(() => {
      this.pending.delete(touch.sessionId)
      this.onTouch(touch)
    }, this.windowMs)
    this.pending.set(touch.sessionId, { touch, timer })
  }
}

async function signature(file: string, subagentsDir: string): Promise<string> {
  const parts: string[] = []
  try {
    const s = await stat(file)
    parts.push(`${s.size}:${s.mtimeMs}`)
  } catch {
    parts.push('absent')
  }
  try {
    const names = (await readdir(subagentsDir)).sort()
    const stats = await Promise.all(names.map((n) => stat(join(subagentsDir, n)).catch(() => null)))
    names.forEach((n, i) => {
      parts.push(`${n}:${stats[i]?.size ?? 0}:${stats[i]?.mtimeMs ?? 0}`)
    })
  } catch {
    // pas encore de sous-agents
  }
  return parts.join('|')
}

/**
 * Suit une conversation (son JSONL et ses sous-agents) et signale chaque changement.
 * Tous les signaux (fs.watch, stat de secours, surveillance des projets) passent par la même
 * fenêtre de ~100 ms, puis par une comparaison de signature (taille et date de chaque fichier) :
 * un même état des fichiers ne déclenche jamais deux relectures.
 */
export class ConversationWatcher {
  private fileWatcher: FSWatcher | null = null
  private subagentsWatcher: FSWatcher | null = null
  private poll: NodeJS.Timeout | null = null
  private debounce: NodeJS.Timeout | null = null
  /** Signature des fichiers au dernier signal émis (ou au démarrage). */
  private lastSignature: string | null = null
  private sequence = 0
  private stopped = false

  constructor(
    private readonly file: string,
    private readonly sessionDir: string,
    private readonly onChange: () => void,
    private readonly debounceMs = 100,
    private readonly pollMs = 1000,
  ) {}

  private get subagentsDir(): string {
    return join(this.sessionDir, 'subagents')
  }

  start(): void {
    this.watchFiles()
    void signature(this.file, this.subagentsDir).then((s) => {
      this.lastSignature ??= s
    })
    this.poll = setInterval(() => {
      this.watchFiles() // recrée un watcher perdu, ou celui de subagents/ quand le dossier naît
      this.schedule()
    }, this.pollMs)
  }

  stop(): void {
    this.stopped = true
    this.fileWatcher?.close()
    this.subagentsWatcher?.close()
    if (this.poll) clearInterval(this.poll)
    if (this.debounce) clearTimeout(this.debounce)
    this.fileWatcher = this.subagentsWatcher = this.poll = this.debounce = null
  }

  /** Signal venu d'ailleurs (surveillance des projets) : même traitement qu'un événement local. */
  touch(): void {
    this.schedule()
  }

  private watchFiles(): void {
    if (this.stopped) return
    if (!this.fileWatcher) {
      try {
        this.fileWatcher = watch(this.file, () => this.schedule())
        this.fileWatcher.on('error', () => {
          this.fileWatcher?.close()
          this.fileWatcher = null
        })
      } catch {
        this.fileWatcher = null
      }
    }
    if (!this.subagentsWatcher) {
      try {
        this.subagentsWatcher = watch(this.subagentsDir, { recursive: true }, () => this.schedule())
        this.subagentsWatcher.on('error', () => {
          this.subagentsWatcher?.close()
          this.subagentsWatcher = null
        })
      } catch {
        this.subagentsWatcher = null // le dossier naîtra avec le premier sous-agent
      }
    }
  }

  private schedule(): void {
    if (this.stopped || this.debounce) return
    this.debounce = setTimeout(() => {
      this.debounce = null
      // Une lecture plus récente a pu partir entre-temps : seule la dernière compte.
      const sequence = ++this.sequence
      void signature(this.file, this.subagentsDir).then((s) => {
        if (this.stopped || sequence !== this.sequence || s === this.lastSignature) return
        this.lastSignature = s
        this.onChange()
      })
    }, this.debounceMs)
  }
}
