/**
 * Lance chaque instance de test avec son propre dossier de données (`WALLY_USER_DATA`) : sans ça,
 * l'app de test partage le `localStorage` (LevelDB) de la vraie Wally, ouverte ou non. Et sans Linky
 * (`WALLY_LINKY_CLI` vide) : un test n'a jamais accès au Linky de Noah, sauf s'il donne le sien.
 * Fenêtre cachée (`WALLY_E2E_HIDDEN=1`) : les tests ne prennent pas l'écran de Noah ; `WALLY_E2E_HIDDEN=0` la montre.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const created: string[] = []
// Les dossiers jetables disparaissent avec le processus de test.
process.on('exit', () => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true })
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
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value
  return { ...env, WALLY_USER_DATA: userData, WALLY_LINKY_CLI: '', WALLY_E2E_HIDDEN: '1', ...extra }
}
