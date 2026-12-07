/**
 * Mode shell (`!commande`) : exécute UNE commande de Noah dans le dossier d'une session, sans pty ni
 * stdin, puis fabrique les deux messages que le CLI du terminal écrit pour un `!cmd` (spike H1,
 * `spikes/h-shell/RESULTAT.md`) : `<bash-input>` puis `<bash-stdout>…</bash-stdout><bash-stderr>…`.
 *
 * Choix du shell : celui de Noah (`$SHELL`, sinon `/bin/zsh`), lancé en `-l -c`. Une app du Dock n'a
 * qu'un `PATH` minimal (pas de Homebrew) : le mode « login » lit `/etc/zprofile` et `~/.zprofile`, là
 * où se pose le `PATH` d'un terminal, sans charger `~/.zshrc` (interactif, lent, parfois bavard). Un
 * `/bin/zsh -c` nu verrait un autre `PATH` que le terminal ; un shell interactif (`-i`) n'a pas de tty.
 *
 * Pur Node, `spawn` injectable pour les tests.
 */
import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'

/** Plafond de chaque flux (stdout, stderr), comme l'outil Bash (30 000 caractères). */
export const SHELL_MAX_CHARS = 30_000
/** Délai maximal d'une commande (celui de l'outil Bash). */
export const SHELL_TIMEOUT_MS = 120_000
/** Après SIGTERM, le groupe de processus a ce délai avant SIGKILL. */
const KILL_GRACE_MS = 3000
/** Après SIGKILL, dernier délai avant de couper les tubes d'un processus qui s'est détaché. */
const FORCE_MS = 1000

export interface ShellResult {
  stdout: string
  /** stderr, plus les remarques de Wally (code de sortie, arrêt, délai). */
  stderr: string
  code: number | null
  aborted: boolean
  timedOut: boolean
}

export type ShellFn = (
  command: string,
  options: { cwd: string; signal?: AbortSignal },
) => Promise<ShellResult>

export interface ShellOptions {
  cwd: string
  signal?: AbortSignal
  timeoutMs?: number
  maxChars?: number
  /** Surcharge du shell (tests) ; défaut : `$SHELL` s'il existe, sinon `/bin/zsh`. */
  shell?: string
  env?: NodeJS.ProcessEnv
  spawn?: typeof nodeSpawn
  killGraceMs?: number
  forceMs?: number
}

/** Le shell de Noah ; `$SHELL` n'est pas toujours posé pour une app du Dock. */
export function userShell(env: NodeJS.ProcessEnv = process.env): string {
  const own = env.SHELL
  return own && isAbsolute(own) && existsSync(own) ? own : '/bin/zsh'
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: séquences d'échappement ANSI
const ANSI_RE = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g

// biome-ignore lint/suspicious/noControlCharactersInRegex: caractères de contrôle C0
const CONTROL_RE = /\u001b[()][0-9A-Za-z]|[\u0000-\u0008\u000b-\u001f\u007f]/g

/** Sortie lisible : couleurs et titres de fenêtre retirés, retours chariot (barres de progression) aplatis. */
export function cleanOutput(text: string): string {
  return (
    text
      .replace(ANSI_RE, '')
      .replace(/\r\n/g, '\n')
      // Ancré en début de ligne : sans `^`, le motif est quadratique sur une longue ligne sans `\r`.
      .replace(/^[^\n]*\r(?!\n)/gm, '')
      // ESC isolés (`ESC ( B`…) et autres caractères de contrôle, sauf retour à la ligne et tabulation.
      .replace(CONTROL_RE, '')
  )
}

/**
 * Les balises que le CLI et `transcript.ts` interprètent : une sortie qui en contient fermerait la
 * nôtre trop tôt ou créerait des items parasites (spike H1, scénario F). Un zéro-largeur après `<` les
 * désarme sans gêner la lecture, côté fenêtre comme côté modèle.
 */
export function neutralizeTags(text: string): string {
  return text.replace(
    /<(\/?)(bash-|local-command-|command-|system-reminder|task-notification|user-prompt-submit-hook)/g,
    '<​$1$2',
  )
}

/** Lance la commande ; ne rejette jamais (une erreur de lancement devient un `stderr`). */
export function runShellCommand(command: string, options: ShellOptions): Promise<ShellResult> {
  const max = options.maxChars ?? SHELL_MAX_CHARS
  const spawn = options.spawn ?? nodeSpawn
  // Comme `runnerEnv` : rien de `CLAUDE*` hérité (session du terminal, jeton du CLI), sauf le dossier de config.
  const env: NodeJS.ProcessEnv = { NO_COLOR: '1', TERM: 'dumb' }
  for (const [key, value] of Object.entries(options.env ?? process.env))
    if (!key.startsWith('CLAUDE') || key === 'CLAUDE_CONFIG_DIR') env[key] = value
  env.NO_COLOR = '1'
  env.TERM = 'dumb'
  return new Promise<ShellResult>((resolve) => {
    const out = { stdout: '', stderr: '' }
    const dropped = { stdout: 0, stderr: 0 }
    let aborted = false
    let timedOut = false
    let settled = false
    let killTimer: NodeJS.Timeout | undefined
    let timeout: NodeJS.Timeout | undefined
    const timeoutMs = options.timeoutMs ?? SHELL_TIMEOUT_MS
    let child: ReturnType<typeof nodeSpawn> | undefined

    function onAbort() {
      aborted = true
      stop()
    }

    const finish = (code: number | null, launchError?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      clearTimeout(killTimer)
      options.signal?.removeEventListener('abort', onAbort)
      const clean = (key: 'stdout' | 'stderr') => {
        const text = cleanOutput(out[key])
        return dropped[key] > 0
          ? `${text}\n… sortie tronquée (${dropped[key].toLocaleString('fr-FR')} caractères en plus)`
          : text
      }
      const notes: string[] = []
      if (launchError) notes.push(launchError)
      if (timedOut) notes.push(`[délai dépassé : commande arrêtée après ${Math.round(timeoutMs / 1000)} s]`)
      else if (aborted) notes.push('[commande interrompue]')
      else if (code !== null && code !== 0) notes.push(`[code de sortie ${code}]`)
      const stderr = [clean('stderr'), ...notes].filter(Boolean).join('\n')
      resolve({ stdout: clean('stdout'), stderr, code, aborted, timedOut })
    }

    try {
      child = spawn(options.shell ?? userShell(options.env), ['-l', '-c', command], {
        cwd: options.cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        // Son propre groupe : l'arrêt vise la commande ET ses enfants, pas Wally.
        detached: true,
      })
    } catch (e) {
      // Le dossier ou le shell n'existent pas : `spawn` lève (ou signale `error`).
      finish(null, `Impossible de lancer la commande : ${e instanceof Error ? e.message : String(e)}`)
      return
    }

    const proc = child as ReturnType<typeof nodeSpawn>
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (proc.pid) process.kill(-proc.pid, signal)
        else proc.kill(signal)
      } catch {
        // Déjà sorti.
      }
    }
    function stop() {
      kill('SIGTERM')
      killTimer = setTimeout(() => {
        kill('SIGKILL')
        // Un processus sorti du groupe (`setsid`, `ssh -fN`) peut garder les tubes ouverts : `close` ne
        // viendrait jamais. On coupe les tubes et on rend la main avec ce qu'on a.
        killTimer = setTimeout(() => {
          proc.stdout?.destroy()
          proc.stderr?.destroy()
          finish(null)
        }, options.forceMs ?? FORCE_MS)
        killTimer.unref?.()
      }, options.killGraceMs ?? KILL_GRACE_MS)
      killTimer.unref?.()
    }
    timeout = setTimeout(() => {
      timedOut = true
      stop()
    }, timeoutMs)
    timeout.unref?.()
    if (options.signal?.aborted) onAbort()
    else options.signal?.addEventListener('abort', onAbort, { once: true })

    const collect = (key: 'stdout' | 'stderr') => {
      const stream = proc[key]
      stream?.setEncoding('utf8')
      stream?.on('data', (chunk: string) => {
        const room = max - out[key].length
        if (room > 0) out[key] += chunk.slice(0, room)
        if (chunk.length > Math.max(room, 0)) dropped[key] += chunk.length - Math.max(room, 0)
      })
    }
    collect('stdout')
    collect('stderr')
    proc.on('error', (e) => finish(null, `Impossible de lancer la commande : ${e.message}`))
    // `close` : après la fin des flux, donc toute la sortie est là.
    proc.on('close', (code) => finish(code))
  })
}

/** Les deux textes d'un `!cmd` tels que le CLI les écrit (les deux balises de sortie toujours présentes). */
export function shellMessages(
  command: string,
  result: Pick<ShellResult, 'stdout' | 'stderr'>,
): [string, string] {
  return [
    `<bash-input>${neutralizeTags(command)}</bash-input>`,
    `<bash-stdout>${neutralizeTags(result.stdout)}</bash-stdout><bash-stderr>${neutralizeTags(result.stderr)}</bash-stderr>`,
  ]
}

/** Ce que la fenêtre montre en attendant le JSONL : comme `attachOutput` de `transcript.ts`. */
export const shellDisplay = (result: Pick<ShellResult, 'stdout' | 'stderr'>): string =>
  neutralizeTags([result.stdout, result.stderr].filter(Boolean).join('\n')).trim()
