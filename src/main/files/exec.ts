/**
 * Lancement d'un programme sans shell (aucun échappement possible), avec un délai maximal, un
 * plafond de sortie et une annulation : aucun processus ne survit à l'app. Pur Node.
 */
import { spawn } from 'node:child_process'

export interface RunOptions {
  env?: NodeJS.ProcessEnv
  /** Envoyé sur l'entrée standard, puis fermée. */
  input?: string
  /** Au-delà, le processus est tué (`timedOut`). */
  timeoutMs?: number
  /** Au-delà de ce nombre d'octets lus, le processus est tué (`overflow`). */
  maxBytes?: number
  /** Annulation (arrêt de l'app) : le processus est tué. */
  signal?: AbortSignal
}

export interface RunResult {
  /** `null` si le processus a été tué. */
  code: number | null
  stdout: Buffer
  overflow: boolean
  timedOut: boolean
}

/** Lance `file` avec `args` et lit sa sortie. Rejette seulement si le programme ne démarre pas. */
export function run(file: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  const { env, input, timeoutMs, maxBytes = Number.POSITIVE_INFINITY, signal } = options
  return new Promise((resolve, reject) => {
    if (signal?.aborted)
      return resolve({ code: null, stdout: Buffer.alloc(0), overflow: false, timedOut: false })
    const child = spawn(file, args, {
      env,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'],
    })
    const chunks: Buffer[] = []
    let bytes = 0
    let overflow = false
    let timedOut = false
    const kill = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill()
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
      resolve({ code, stdout: Buffer.concat(chunks), overflow, timedOut })
    })
  })
}
