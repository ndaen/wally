/**
 * ripgrep, sans dépendance : le CLI de Claude Code embarque ripgrep et se comporte comme lui
 * quand il est lancé sous le nom `rg` (`argv0`). Sert à la recherche dans les sessions et à la
 * liste des fichiers d'un projet. Pur Node, sans Electron.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { childEnv } from './childEnv'

/**
 * Lance ripgrep et passe chaque ligne de sa sortie à `onLine`, qui peut l'arrêter (`stop`).
 * Se résout à la fin du processus (normale, arrêtée ou annulée par `signal`) ; ne rejette que si
 * le processus ne peut pas démarrer. La sortie d'erreur est ignorée.
 */
export function runRipgrep(
  cliPath: string,
  args: string[],
  signal: AbortSignal | undefined,
  onLine: (line: string, stop: () => void) => void,
  /** Dossier de travail (les chemins affichés et les globs ancrés `/…` en dépendent). */
  cwd?: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return resolve()
    const child: ChildProcess = spawn(cliPath, args, {
      argv0: 'rg',
      cwd,
      env: childEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let stopped = false
    const stop = () => {
      if (stopped) return
      stopped = true
      child.kill()
    }
    const onAbort = () => stop()
    signal?.addEventListener('abort', onAbort, { once: true })
    const lines = createInterface({
      input: child.stdout as NodeJS.ReadableStream,
      crlfDelay: Number.POSITIVE_INFINITY,
    })
    lines.on('line', (line) => {
      if (!stopped) onLine(line, stop)
    })
    child.on('error', (e) => {
      signal?.removeEventListener('abort', onAbort)
      reject(e)
    })
    child.on('close', () => {
      signal?.removeEventListener('abort', onAbort)
      lines.close()
      resolve()
    })
  })
}
