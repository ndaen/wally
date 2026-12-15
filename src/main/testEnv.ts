import { app } from 'electron'

/**
 * Les variables d'environnement de test (`WALLY_USER_DATA`, `WALLY_UPDATE_URL`, `ELECTRON_RENDERER_URL`,
 * `WALLY_LINKY_CLI`, `WALLY_CLAUDE_CLI`, `WALLY_E2E_HIDDEN`, `WALLY_E2E_AUTO_CONFIRM`) : ignorées une fois packagée, pour qu'un
 * environnement hostile ne redirige ni données, ni mises à jour, ni page, ni CLI.
 * `app` est absent sous Vitest (import d'`electron` hors Electron) : alors, pas packagée.
 */
export const testEnv: NodeJS.ProcessEnv = app?.isPackaged ? {} : process.env
