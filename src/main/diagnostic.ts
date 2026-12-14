import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Diagnostic } from '@shared/ipc'
import { app } from 'electron'
import { childEnv } from './childEnv'
import { testEnv } from './testEnv'

const execFileAsync = promisify(execFile)

/**
 * Où chercher le CLI de Claude Code, dans l'ordre. Une app lancée depuis le Dock n'a pas le PATH du
 * terminal (spike H1) : on vise des chemins absolus. `WALLY_CLAUDE_CLI` force un chemin (hors paquet seulement : packagée, l'environnement ne redirige pas le CLI).
 */
export function cliCandidates(home: string, env: NodeJS.ProcessEnv = process.env): string[] {
  return [
    env.WALLY_CLAUDE_CLI,
    join(home, '.local/bin/claude'), // installeur officiel
    join(home, '.claude/local/claude'), // ancienne installation locale
    '/opt/homebrew/bin/claude', // npm global ou Homebrew (Apple Silicon)
    '/usr/local/bin/claude', // npm global ou Homebrew (Intel)
  ].filter((path): path is string => Boolean(path))
}

/** Le premier candidat qui existe, sinon le premier (le diagnostic dira « introuvable »). */
export function pickCliPath(candidates: string[], exists: (path: string) => boolean): string {
  return candidates.find(exists) ?? candidates[0] ?? ''
}

/** Le CLI que pilote Wally : celui du terminal de l'utilisateur, par chemin absolu. */
export const CLAUDE_CLI_PATH = pickCliPath(cliCandidates(homedir(), testEnv), existsSync)

async function readCliVersion(): Promise<string | null> {
  if (!existsSync(CLAUDE_CLI_PATH)) return null
  try {
    const { stdout } = await execFileAsync(CLAUDE_CLI_PATH, ['--version'], {
      timeout: 10_000,
      env: childEnv(),
    })
    return stdout.trim() || null
  } catch {
    return null
  }
}

export async function getDiagnostic(): Promise<Diagnostic> {
  return {
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    platform: `${process.platform}-${process.arch}`,
    tokenPresent: Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN),
    cli: { path: CLAUDE_CLI_PATH, version: await readCliVersion() },
  }
}
