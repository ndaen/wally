/**
 * Registre des sessions vivantes : `~/.claude/sessions/<pid>.json`, tenu par chaque processus
 * Claude Code (recette du spike H6, `spikes/h2-h6-terminal/RESULTAT.md`).
 *
 * 1. Ne lire que `^\d+\.json$` (jamais les `<pid>.<hash>.key`, qui sont des secrets).
 * 2. JSON invalide → relire après ~40 ms (le CLI réécrit le fichier en place).
 * 3. Écarter `spare: true` (processus de réserve) et `parkedJobId` (session confiée à un job).
 * 4. Vivant = `kill(pid, 0)` passe ET `LC_ALL=C TZ=UTC ps -o lstart= -p <pid>` = `procStart`
 *    (protège d'un pid recyclé après un `kill -9`, qui laisse le fichier en place).
 *
 * Pur Node, sans Electron.
 */
import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { type FSWatcher, watch } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { LiveState } from '@shared/model'
import { childEnv } from '../childEnv'

const execFileAsync = promisify(execFile)

export interface RegistryRecord {
  pid: number
  sessionId: string
  procStart?: string
  entrypoint?: string
  kind?: string
  status?: string
  waitingFor?: string
  statusUpdatedAt?: number
  spare?: boolean
  parkedJobId?: unknown
}

export interface ProcessProbe {
  ppid: number
  lstart: string
}

/** Un enregistrement fait quelques centaines d'octets : au-delà, le fichier n'est pas de nous. */
const MAX_RECORD_BYTES = 64 * 1024
/** `waitingFor` s'affiche tel quel dans la fenêtre. */
const MAX_WAITING_FOR = 200
const RECORD_NAME_RE = /^\d+\.json$/
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function asRecord(raw: unknown): RegistryRecord | null {
  if (raw === null || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (typeof o.pid !== 'number' || typeof o.sessionId !== 'string') return null
  return o as unknown as RegistryRecord
}

/** Lit tous les enregistrements du registre (dossier absent → aucun). */
export async function readRegistry(dir: string, retryDelayMs = 40): Promise<RegistryRecord[]> {
  let names: string[]
  try {
    names = (await readdir(dir)).filter((name) => RECORD_NAME_RE.test(name))
  } catch {
    return []
  }
  const records = await Promise.all(
    names.map(async (name) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        let text: string
        try {
          const s = await stat(join(dir, name))
          if (!s.isFile() || s.size > MAX_RECORD_BYTES) return null // fifo, périphérique : jamais lus
          text = await readFile(join(dir, name), 'utf8')
        } catch {
          return null // disparu entre readdir et readFile : le processus vient de sortir
        }
        try {
          return asRecord(JSON.parse(text))
        } catch {
          await sleep(retryDelayMs) // lecture déchirée : le CLI réécrit en place
        }
      }
      return null
    }),
  )
  return records.filter((r): r is RegistryRecord => r !== null)
}

function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM' // existe, mais pas à nous
  }
}

/** `ppid` et date de démarrage de chaque pid vivant, en un seul appel à `ps`. */
export async function probeProcesses(pids: readonly number[]): Promise<Map<number, ProcessProbe>> {
  const probes = new Map<number, ProcessProbe>()
  const alive = [...new Set(pids)].filter(pidExists)
  if (alive.length === 0) return probes
  let stdout = ''
  try {
    ;({ stdout } = await execFileAsync('/bin/ps', ['-o', 'pid=,ppid=,lstart=', '-p', alive.join(',')], {
      env: { ...childEnv(), LC_ALL: 'C', TZ: 'UTC' },
      timeout: 2000,
    }))
  } catch (e) {
    // `ps` sort en 1 si l'un des pid vient de mourir, mais imprime quand même les autres.
    stdout = (e as { stdout?: string }).stdout ?? ''
  }
  for (const line of stdout.split('\n')) {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/)
    if (match) probes.set(Number(match[1]), { ppid: Number(match[2]), lstart: (match[3] ?? '').trim() })
  }
  return probes
}

/** Coupe par points de code (jamais au milieu d'une paire de substitution). */
function truncateWaiting(text: unknown): string {
  const chars = [...String(text)]
  return chars.length > MAX_WAITING_FOR ? `${chars.slice(0, MAX_WAITING_FOR).join('')}…` : chars.join('')
}

const sameStart = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()

const HOLDER_RANK: Record<LiveState['holder'], number> = { terminal: 0, other: 1, wally: 2 }

/**
 * Sessions tenues en ce moment, à partir des enregistrements et des processus sondés.
 * Plusieurs processus peuvent tenir la même session (spike H6) : le terminal passe devant
 * (c'est lui qui bloque l'écriture), puis le statut le plus récent.
 */
export function computeLiveStates(
  records: readonly RegistryRecord[],
  probes: ReadonlyMap<number, ProcessProbe>,
  selfPid: number,
): Map<string, LiveState> {
  const best = new Map<string, { state: LiveState; updatedAt: number }>()
  for (const r of records) {
    if (r.spare === true || r.parkedJobId !== undefined) continue
    const probe = probes.get(r.pid)
    if (!probe || !r.procStart || !sameStart(probe.lstart, r.procStart)) continue
    const holder: LiveState['holder'] =
      probe.ppid === selfPid ? 'wally' : r.entrypoint === 'cli' ? 'terminal' : 'other'
    const status: LiveState['status'] = r.status === 'busy' || r.status === 'waiting' ? r.status : 'idle'
    const state: LiveState = { holder, status, pid: r.pid }
    if (status === 'waiting' && r.waitingFor) state.waitingFor = truncateWaiting(r.waitingFor)
    const updatedAt = r.statusUpdatedAt ?? 0
    const current = best.get(r.sessionId)
    if (
      !current ||
      HOLDER_RANK[holder] < HOLDER_RANK[current.state.holder] ||
      (HOLDER_RANK[holder] === HOLDER_RANK[current.state.holder] && updatedAt > current.updatedAt)
    )
      best.set(r.sessionId, { state, updatedAt })
  }
  return new Map([...best].map(([id, { state }]) => [id, state]))
}

const sameLive = (a: LiveState | undefined, b: LiveState | undefined) =>
  a?.holder === b?.holder && a?.status === b?.status && a?.waitingFor === b?.waitingFor && a?.pid === b?.pid

/**
 * Suit le registre : `fs.watch` sur le dossier (réactif) + relecture périodique (un processus
 * tué au `kill -9` ne supprime pas son fichier). Émet `changed` avec les sessions concernées.
 */
export class LiveRegistry extends EventEmitter<{ changed: [sessionIds: string[]] }> {
  private states = new Map<string, LiveState>()
  private watcher: FSWatcher | null = null
  private timer: NodeJS.Timeout | null = null
  private debounce: NodeJS.Timeout | null = null
  private running: Promise<void> | null = null
  private rerun = false
  /** Suivi lancé par `start()` (minuteur et fs.watch). */
  private started = false
  /** `stop()` appelé : plus rien n'est appliqué ni émis. */
  private disposed = false

  constructor(
    private readonly dir: () => string,
    private readonly selfPid = process.pid,
    private readonly periodMs = 2000,
  ) {
    super()
  }

  get(sessionId: string): LiveState | undefined {
    return this.states.get(sessionId)
  }

  /** Démarre le suivi et attend une première lecture complète. */
  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    this.disposed = false
    this.timer = setInterval(() => void this.refresh(), this.periodMs)
    this.timer.unref?.()
    await this.refresh()
  }

  stop(): void {
    this.started = false
    this.disposed = true
    if (this.timer) clearInterval(this.timer)
    if (this.debounce) clearTimeout(this.debounce)
    this.watcher?.close()
    this.timer = this.debounce = this.watcher = null
  }

  private ensureWatcher(): void {
    if (this.watcher || !this.started) return
    try {
      this.watcher = watch(this.dir(), () => {
        if (this.debounce) return
        this.debounce = setTimeout(() => {
          this.debounce = null
          void this.refresh()
        }, 50)
      })
      this.watcher.on('error', () => {
        this.watcher?.close()
        this.watcher = null // recréé au prochain passage périodique
      })
    } catch {
      this.watcher = null // dossier absent : on réessaiera au prochain passage
    }
  }

  /**
   * Relit le registre ; un seul passage à la fois (un appel pendant un passage en relance un).
   * Utilisable sans `start()` : une lecture ponctuelle (avant d'écrire dans une session, par exemple).
   */
  refresh(): Promise<void> {
    if (this.running) {
      this.rerun = true
      return this.running
    }
    this.running = (async () => {
      try {
        do {
          this.rerun = false
          this.ensureWatcher()
          const records = await readRegistry(this.dir())
          const probes = await probeProcesses(records.map((r) => r.pid))
          if (this.disposed) return
          this.apply(computeLiveStates(records, probes, this.selfPid))
        } while (this.rerun && !this.disposed)
      } catch {
        // Registre illisible ce coup-ci : on garde l'état précédent.
      } finally {
        this.running = null
      }
    })()
    return this.running
  }

  private apply(next: Map<string, LiveState>): void {
    const changed: string[] = []
    for (const [id, state] of next) if (!sameLive(this.states.get(id), state)) changed.push(id)
    for (const id of this.states.keys()) if (!next.has(id)) changed.push(id)
    this.states = next
    if (changed.length > 0) this.emit('changed', changed)
  }
}
