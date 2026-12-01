/**
 * Emplacements des fichiers de Claude Code et règles de nommage, comme le CLI et le SDK.
 * Pur Node : aucun import d'Electron.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Dossier de configuration de Claude Code : `CLAUDE_CONFIG_DIR`, sinon `~/.claude`.
 * Relu à chaque appel, comme le fait le SDK (les tests d'intégration le pointent sur les fixtures).
 */
export function claudeHome(): string {
  const dir = process.env.CLAUDE_CONFIG_DIR?.trim()
  return (dir ? dir : join(homedir(), '.claude')).normalize('NFC')
}

/** `~/.claude/projects` : un dossier par projet, un JSONL par session. */
export const projectsRoot = (): string => join(claudeHome(), 'projects')

/** `~/.claude/sessions` : le registre des processus Claude Code vivants (spike H6). */
export const registryRoot = (): string => join(claudeHome(), 'sessions')

/** Les sessions de claude-mem, écartées par nom de dossier avant toute lecture (spec §4). */
export const isClaudeMemFolder = (name: string): boolean => name.includes('claude-mem-observer')

export const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isSessionId = (value: unknown): value is string =>
  typeof value === 'string' && SESSION_ID_RE.test(value)

/** Au-delà, le CLI tronque le nom du dossier projet et ajoute un hachage. */
const MAX_FOLDER_NAME = 200

/** Nom du dossier projet d'un `cwd`, comme le CLI : tout caractère non alphanumérique devient `-`. */
export const projectFolderName = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-')

/** Vrai si `folder` est bien le dossier projet du `cwd` (nom exact, ou nom long tronqué + hachage). */
export function folderMatchesCwd(folder: string, cwd: string): boolean {
  const name = projectFolderName(cwd)
  if (name.length <= MAX_FOLDER_NAME) return folder === name
  return folder.startsWith(`${name.slice(0, MAX_FOLDER_NAME)}-`)
}

/** Dernier segment d'un chemin, pour le nom de projet affiché. */
export function lastSegment(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts.at(-1) ?? path
}
