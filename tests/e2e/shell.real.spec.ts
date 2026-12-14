/**
 * Bout en bout du mode shell (`!commande`) : la vraie app et le vrai CLI, mais AUCUN tour modèle (le CLI
 * démarre, aucun appel à l'API n'est fait). Sauté sauf si `WALLY_E2E_REAL=1`, comme `runner.spec.ts` :
 *
 *   npm run build && WALLY_E2E_REAL=1 spikes/clean-env.sh npx playwright test tests/e2e/shell.real.spec.ts
 *
 * Parcours : nouvelle session dans un dossier jetable, `!echo WALLY-<n>` puis ↵, l'item `!` montre la
 * sortie, un seul item après relecture du JSONL, aucun indicateur de tour (Stop, « Claude travaille »).
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import { isolatedEnv } from './isolated'

const REAL = process.env.WALLY_E2E_REAL === '1'
const SCREENSHOTS = '.claude/screenshots/playwright'

test.skip(!REAL, 'test réel : WALLY_E2E_REAL=1 (lance le CLI, sans tour modèle)')
test.setTimeout(120_000)

let app: ElectronApplication
let win: Page
let config: string
let project: string

test.beforeAll(async () => {
  if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) throw new Error('lancer via spikes/clean-env.sh (jeton absent)')
  config = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-shell-config-')))
  project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-shell-project-')))
  app = await electron.launch({
    args: ['.'],
    env: isolatedEnv({ CLAUDE_CONFIG_DIR: config }, { trusted: [project] }),
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [dir],
    })) as typeof dialog.showOpenDialog
  }, project)
})

test.afterAll(async () => {
  await app?.close()
  rmSync(config, { recursive: true, force: true })
  rmSync(project, { recursive: true, force: true })
})

test('!commande : sortie dans le chat, un seul item après relecture, aucun tour', async () => {
  const chat = win.getByRole('main', { name: 'Conversation' })
  const input = win.getByRole('combobox', { name: 'Message pour Claude' })
  const token = `WALLY-${Math.floor(1000 + Math.random() * 9000)}`

  await win.getByRole('button', { name: 'Nouvelle session' }).click()
  await win.getByRole('option', { name: 'Autre dossier…' }).click()
  await expect(chat.getByRole('heading', { name: 'Nouvelle session' })).toBeVisible()

  await input.fill(`!echo ${token}`)
  await expect(win.getByTestId('shell-mode')).toBeVisible()
  await win.screenshot({ path: `${SCREENSHOTS}/shell-e2e-saisie.png` })
  await input.press('Enter')

  // L'item `!` apparaît avec la sortie (le chip porte la commande, le bloc la sortie seule).
  await expect(chat.getByText(`echo ${token}`, { exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(chat.getByText(token, { exact: true })).toBeVisible({ timeout: 30_000 })
  // Aucun tour : pas de bouton Stop, la barre reste utilisable.
  await expect(win.getByRole('button', { name: /^Arrêter/ })).toHaveCount(0)
  // La session rejoint la liste (JSONL écrit), puis la relecture ne doit pas dupliquer l'item.
  await expect(
    win.getByRole('navigation', { name: 'Liste des sessions' }).getByRole('button', {
      name: /wally-e2e-shell-project-/,
    }),
  ).toBeVisible({ timeout: 30_000 })
  await win.waitForTimeout(4000)
  await expect(chat.getByText(token, { exact: true })).toHaveCount(1)
  await expect(chat.getByText(`echo ${token}`, { exact: true })).toHaveCount(1)
  await expect(win.getByRole('button', { name: /^Arrêter/ })).toHaveCount(0)
  await win.screenshot({ path: `${SCREENSHOTS}/shell-e2e-sortie.png` })
})
