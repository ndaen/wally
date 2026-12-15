/**
 * Lance chaque instance de test avec son propre dossier de données (`WALLY_USER_DATA`) : sans ça,
 * l'app de test partage le `localStorage` (LevelDB) de la vraie Wally, ouverte ou non. Et sans Linky
 * (`WALLY_LINKY_CLI` vide) : un test n'a jamais accès au Linky de Noah, sauf s'il donne le sien.
 * Fenêtre cachée (`WALLY_E2E_HIDDEN=1`) : les tests ne prennent pas l'écran de Noah ; `WALLY_E2E_HIDDEN=0` la montre.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Variables héritées par l'app de test (liste blanche) : le reste de `process.env` (jetons, clés, session Claude parente) n'y entre pas. */
const ALLOWED =
  /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|LANG|LC_[A-Z_]+|TERM|__CF_USER_TEXT_ENCODING|WALLY_[A-Z0-9_]+)$/
/** Le jeton OAuth n'est transmis qu'aux specs réelles (`WALLY_E2E_REAL=1`, lancées via `spikes/clean-env.sh`). */
const REAL_ONLY = ['CLAUDE_CODE_OAUTH_TOKEN']

/** `rmSync` récursif tolérant : l'app peut encore écrire dans le dossier à sa fermeture (`ENOTEMPTY`). */
export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}

const created: string[] = []
// Les dossiers jetables disparaissent avec le processus de test.
process.on('exit', () => {
  for (const dir of created) removeDir(dir)
})

/**
 * Un dossier de données jetable par lancement ; `options.userData` (ou `WALLY_USER_DATA` dans `extra`) le réutilise
 * pour une relance. `options.trusted` : dossiers (chemins réels) déjà approuvés, pour qu'un test qui envoie un prompt
 * ne tombe pas sur le dialogue de confiance.
 */
export function isolatedEnv(
  extra: Record<string, string>,
  options: { userData?: string; trusted?: string[] } = {},
): Record<string, string> {
  let userData = options.userData
  if (!userData) {
    userData = mkdtempSync(join(tmpdir(), 'wally-e2e-data-'))
    created.push(userData)
  }
  if (options.trusted)
    writeFileSync(join(userData, 'trusted.json'), JSON.stringify({ folders: options.trusted }))
  const env: Record<string, string> = {}
  const real = process.env.WALLY_E2E_REAL === '1'
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue
    if (ALLOWED.test(key) || (real && REAL_ONLY.includes(key))) env[key] = value
  }
  return {
    ...env,
    WALLY_USER_DATA: userData,
    WALLY_LINKY_CLI: '',
    WALLY_E2E_HIDDEN: '1',
    WALLY_E2E_AUTO_CONFIRM: '1',
    ...extra,
  }
}
