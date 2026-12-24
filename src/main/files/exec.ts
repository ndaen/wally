/**
 * Lancement d'un programme sans shell (aucun échappement possible), avec un délai maximal, un
 * plafond de sortie et une annulation : aucun processus ne survit à l'app. Pur Node.
 */
import { spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { childEnv } from '../childEnv'

/** Vrai si `path` existe et peut être exécuté. */
export function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Ce qu'on garde au plus de la sortie d'erreur : la fin, où sont les messages. */
const STDERR_TAIL_BYTES = 64 * 1024

export interface RunOptions {
  env?: NodeJS.ProcessEnv
  /** Dossier de travail ; défaut : celui de l'app. */
  cwd?: string
  /** Envoyé sur l'entrée standard, puis fermée. */
  input?: string
  /** Au-delà, le processus est tué (`timedOut`). */
  timeoutMs?: number
  /** Au-delà de ce nombre d'octets lus, le processus est tué (`overflow`). */
  maxBytes?: number
  /** Annulation (arrêt de l'app) : le processus est tué. */
  signal?: AbortSignal
  /** Lit aussi la sortie d'erreur (sa fin) ; sinon elle est jetée. */
  stderr?: boolean
  /**
   * Le programme et tout ce qu'il lance forment un groupe, tué d'un bloc. Pour un script : tuer le
   * seul shell laisserait ses enfants travailler (et tenir les tubes, donc la promesse) jusqu'au bout.
   */
  group?: boolean
  /** Signal d'arrêt (défaut `SIGTERM`). Un shell interactif ignore `SIGTERM` : lui passer `SIGKILL`. */
  killSignal?: NodeJS.Signals
}

export interface RunResult {
  /** `null` si le processus a été tué. */
  code: number | null
  stdout: Buffer
  /** Fin de la sortie d'erreur si `stderr` est demandé ; vide sinon. */
  stderr: Buffer
  overflow: boolean
  timedOut: boolean
}

/** Lance `file` avec `args` et lit sa sortie. Sans `env`, l'enfant reçoit `childEnv()` (jamais le jeton Claude).  Rejette seulement si le programme ne démarre pas. */
export function run(file: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  const {
    env = childEnv(),
    cwd,
    input,
    timeoutMs,
    maxBytes = Number.POSITIVE_INFINITY,
    signal,
    stderr = false,
    group = false,
    killSignal = 'SIGTERM',
  } = options
  return new Promise((resolve, reject) => {
    if (signal?.aborted)
      return resolve({
        code: null,
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        overflow: false,
        timedOut: false,
      })
    const child = spawn(file, args, {
      env,
      cwd,
      // `detached` : un nouveau groupe de processus, dont le programme est le chef (pgid = pid).
      detached: group,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', stderr ? 'pipe' : 'ignore'],
    })
    const chunks: Buffer[] = []
    const errChunks: Buffer[] = []
    let errBytes = 0
    let bytes = 0
    let overflow = false
    let timedOut = false
    const kill = () => {
      if (group && child.pid !== undefined) {
        // Tout le groupe, même si le chef est déjà fini : un enfant peut encore tenir les tubes.
        try {
          process.kill(-child.pid, killSignal)
        } catch {
          // ESRCH : le groupe a déjà fini
        }
      } else if (child.exitCode === null && child.signalCode === null) child.kill(killSignal)
    }
    const timer =
      timeoutMs === undefined
        ? null
        : setTimeout(() => {
            timedOut = true
            kill()
          }, timeoutMs)
    signal?.addEventListener('abort', kill, { once: true })
    const cleanup = () => {
      if (timer) clearTimeout(timer)
      signal?.removeEventListener('abort', kill)
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      if (overflow) return
      bytes += chunk.length
      if (bytes > maxBytes) {
        overflow = true
        kill()
        return
      }
      chunks.push(chunk)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      errChunks.push(chunk)
      errBytes += chunk.length
      while (errBytes > STDERR_TAIL_BYTES && errChunks.length > 1) errBytes -= errChunks.shift()?.length ?? 0
    })
    if (input !== undefined && child.stdin) {
      // Le programme peut se terminer sans tout lire (dossier hors dépôt) : EPIPE n'est pas une erreur.
      child.stdin.on('error', () => {})
      child.stdin.end(input)
    }
    child.on('error', (e) => {
      cleanup()
      reject(e)
    })
    child.on('close', (code) => {
      cleanup()
      resolve({ code, stdout: Buffer.concat(chunks), stderr: Buffer.concat(errChunks), overflow, timedOut })
    })
  })
}
