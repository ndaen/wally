/**
 * Outils des tests de `src/main/files/` : dossiers et dépôts Git temporaires.
 * Les commandes de préparation ignorent la config Git de l'utilisateur (signature des commits,
 * hooks…) ; le code testé, lui, la lit comme dans l'app.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { findGit } from './git'

export const GIT = findGit()

/** Un dossier temporaire sous `os.tmpdir()` : sous macOS, un lien (`/var` → `/private/var`). */
export function tempDir(prefix: string): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), `wally-${prefix}-`))
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

export function git(cwd: string, ...args: string[]): string {
  if (!GIT) throw new Error('git introuvable')
  return execFileSync(GIT, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH,
      HOME: cwd,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  })
}

/** Écrit des fichiers (chemins relatifs à `root`), dossiers compris. */
export function write(root: string, files: Record<string, string | Buffer>): void {
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), content)
  }
}

/** Un dépôt avec un premier commit de `files`. */
export function makeRepo(root: string, files: Record<string, string | Buffer>): void {
  mkdirSync(root, { recursive: true })
  git(root, 'init', '-q', '-b', 'main')
  write(root, files)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'init')
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function waitFor(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('délai dépassé')
    await sleep(20)
  }
}
