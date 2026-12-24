import { homedir } from 'node:os'
import type { Diagnostic } from '@shared/ipc'
import { app } from 'electron'
import { ClaudeCli } from './claudeCli'
import { testEnv } from './testEnv'

/** Le CLI que pilote Wally. `WALLY_CLAUDE_CLI` force un chemin, hors paquet seulement (`testEnv`). */
export const claudeCli = new ClaudeCli({ home: homedir(), forced: testEnv.WALLY_CLAUDE_CLI || undefined })

export async function getDiagnostic(): Promise<Diagnostic> {
  // La version d'abord : elle cherche le CLI, l'état de connexion réutilise le chemin trouvé.
  const version = await claudeCli.version()
  return {
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    platform: `${process.platform}-${process.arch}`,
    tokenPresent: Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN),
    cli: { path: claudeCli.path, version },
    auth: version ? await claudeCli.auth() : 'unknown',
  }
}
