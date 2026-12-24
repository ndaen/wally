/**
 * Le CLI de Claude Code que pilote Wally : où il est, et s'il est connecté. Pur Node, sans Electron.
 * Wally ne connecte personne : la connexion se fait dans Claude Code, ici on ne lit que son état.
 */
import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { ClaudeAuth } from '@shared/ipc'
import { childEnv } from './childEnv'
import { type RunOptions, type RunResult, run } from './files/exec'
import { runnerEnv } from './runner/prompt'
import { userShell } from './shell'

const SHELL_LOOKUP_MS = 5_000
const CLI_TIMEOUT_MS = 10_000
/** Alias et fonctions d'abord retirés : `command -v` les donnerait à la place du chemin. */
const LOOKUP = 'unalias claude 2>/dev/null; unset -f claude 2>/dev/null'
/** Encadre la réponse du shell : ses fichiers de démarrage peuvent écrire avant et après. */
const MARK = '__WALLY_CLI__'

export interface ClaudeCliDeps {
  home: string
  env?: NodeJS.ProcessEnv
  /** Chemin imposé (`WALLY_CLAUDE_CLI`, hors paquet) : le seul essayé. */
  forced?: string | undefined
  exists?: (path: string) => boolean
  /** Délai laissé au shell de l'utilisateur (tests). */
  shellTimeoutMs?: number
  run?: (file: string, args: string[], options: RunOptions) => Promise<RunResult>
}

/**
 * Où chercher le CLI, dans l'ordre. Une app lancée depuis le Dock n'a pas le PATH du terminal
 * (spike H1) : on vise des chemins absolus.
 */
export function cliCandidates(home: string): string[] {
  return [
    join(home, '.local/bin/claude'), // installeur officiel
    join(home, '.claude/local/claude'), // ancienne installation locale
    '/opt/homebrew/bin/claude', // npm global ou Homebrew (Apple Silicon)
    '/usr/local/bin/claude', // npm global ou Homebrew (Intel)
  ]
}

/** Le chemin donné par `command -v` ; `null` pour un alias, une fonction ou rien. */
export function parseShellLookup(stdout: string): string | null {
  const found = stdout.split(MARK)[1]?.trim()
  return found && isAbsolute(found) && !found.includes('\n') ? found : null
}

/** La sortie de `claude auth status` ; `unknown` si elle ne dit rien (CLI trop ancien, format changé). */
export function parseAuthStatus(stdout: string): ClaudeAuth {
  try {
    const status = JSON.parse(stdout) as { loggedIn?: unknown } | null
    if (status?.loggedIn === true) return 'connected'
    if (status?.loggedIn === false) return 'disconnected'
  } catch {
    // pas du JSON
  }
  return 'unknown'
}

export class ClaudeCli {
  private current: string
  private readonly candidates: string[]
  private readonly env: NodeJS.ProcessEnv
  private readonly exists: (path: string) => boolean
  private readonly run: NonNullable<ClaudeCliDeps['run']>

  constructor(private readonly deps: ClaudeCliDeps) {
    this.env = deps.env ?? process.env
    this.exists = deps.exists ?? existsSync
    this.run = deps.run ?? run
    this.candidates = deps.forced ? [deps.forced] : cliCandidates(deps.home)
    this.current = this.known() ?? this.candidates[0] ?? ''
  }

  /** Le dernier chemin connu ; s'il n'existe pas, c'est là que l'installeur officiel le mettrait. */
  get path(): string {
    return this.current
  }

  private known(): string | undefined {
    return this.candidates.find(this.exists)
  }

  /** Cherche à nouveau : Claude Code a pu être installé, déplacé ou retiré depuis. `null` : introuvable. */
  async locate(): Promise<string | null> {
    if (this.exists(this.current)) return this.current
    const found = this.known() ?? (this.deps.forced ? null : await this.askShell())
    if (found) this.current = found
    return found
  }

  /** nvm, Volta… : seul le shell de l'utilisateur, avec ses fichiers de démarrage, connaît le chemin. */
  private async askShell(): Promise<string | null> {
    try {
      const { stdout } = await this.run(
        userShell(this.env),
        ['-l', '-i', '-c', `${LOOKUP}; echo "${MARK}$(command -v claude)${MARK}"`],
        {
          env: childEnv(this.env),
          timeoutMs: this.deps.shellTimeoutMs ?? SHELL_LOOKUP_MS,
          maxBytes: 1_000_000,
          group: true,
          killSignal: 'SIGKILL',
        },
      )
      const path = parseShellLookup(stdout.toString())
      return path && this.exists(path) ? path : null
    } catch {
      return null
    }
  }

  async version(): Promise<string | null> {
    const path = await this.locate()
    if (!path) return null
    try {
      const { code, stdout } = await this.run(path, ['--version'], {
        env: childEnv(this.env),
        timeoutMs: CLI_TIMEOUT_MS,
      })
      return code === 0 ? stdout.toString().trim() || null : null
    } catch {
      return null
    }
  }

  /** Même environnement que les sessions de Wally : c'est leur connexion qu'on veut connaître. */
  async auth(): Promise<ClaudeAuth> {
    const path = await this.locate()
    if (!path) return 'unknown'
    try {
      // Non connecté : code 1, mais le JSON est là.
      const { stdout } = await this.run(path, ['auth', 'status'], {
        env: runnerEnv(this.env),
        cwd: this.deps.home,
        timeoutMs: CLI_TIMEOUT_MS,
        maxBytes: 100_000,
      })
      return parseAuthStatus(stdout.toString())
    } catch {
      return 'unknown'
    }
  }
}
