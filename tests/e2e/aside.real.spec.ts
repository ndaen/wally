/**
 * Questions à côté (/btw) en RÉEL : vraie app, vrai CLI, haiku, 1 tour + 2 questions. Sauté sauf si
 * `WALLY_E2E_REAL=1` (quota de Noah). Rien n'est écrit dans `~/.claude` (dossier de config jetable).
 *
 *   npm run build && WALLY_E2E_REAL=1 spikes/clean-env.sh npx playwright test tests/e2e/aside.real.spec.ts
 *
 * Parcours : un tour ordinaire, `/btw` (panneau, réponse, rien dans le fil), ⌥↵, fermeture pendant l'attente.
 */
import { mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import { isolatedEnv, removeDir } from './isolated'

const REAL = process.env.WALLY_E2E_REAL === '1'
const SCREENSHOTS = '.claude/screenshots/playwright'

test.skip(!REAL, 'test réel : WALLY_E2E_REAL=1 (consomme du quota)')
test.setTimeout(240_000)

let app: ElectronApplication
let win: Page
let config: string
let project: string
let savedPrefs: Record<string, string> = {}

test.beforeAll(async () => {
  if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) throw new Error('lancer via spikes/clean-env.sh (jeton absent)')
  config = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-aside-config-')))
  project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-aside-project-')))
  writeFileSync(join(project, 'README.md'), '# Projet témoin\n')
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
  savedPrefs = await win.evaluate((dir) => {
    const saved: Record<string, string> = {}
    for (const key of Object.keys(localStorage))
      if (key.startsWith('wally.')) saved[key] = localStorage.getItem(key) ?? ''
    localStorage.setItem('wally.model', 'haiku')
    localStorage.removeItem('wally.effort')
    localStorage.setItem(`wally.mode:${dir}`, 'default')
    return saved
  }, project)
})

test.afterAll(async () => {
  await win
    ?.evaluate((saved) => {
      for (const key of Object.keys(localStorage)) if (key.startsWith('wally.')) localStorage.removeItem(key)
      for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value)
    }, savedPrefs)
    .catch(() => {})
  await app?.close()
  removeDir(config)
  removeDir(project)
})

const transcript = () => {
  const folder = readdirSync(join(config, 'projects'))[0]
  if (!folder) return ''
  return readdirSync(join(config, 'projects', folder))
    .filter((name) => name.endsWith('.jsonl'))
    .map((name) => readFileSync(join(config, 'projects', folder, name), 'utf8'))
    .join('\n')
    .split('\n')
    .filter((line) => !line.includes('"ai-title"'))
    .join('\n')
}

test('question à côté : panneau éphémère, rien dans le fil ni dans le JSONL', async () => {
  const chat = win.getByRole('main', { name: 'Conversation' })
  const input = win.getByRole('combobox', { name: 'Message pour Claude' })
  const panel = win.getByTestId('aside-panel')

  await win.getByRole('button', { name: 'Nouvelle session', exact: true }).click()
  await win.getByRole('option', { name: 'Autre dossier…' }).click()
  await input.fill('Combien font 6 fois 7 ? Réponds seulement par le nombre.')
  await input.press('Enter')
  await expect(chat.getByText('42', { exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(
    win
      .getByRole('navigation', { name: 'Liste des sessions' })
      .getByRole('button', { name: /wally-e2e-aside-project-/ }),
  ).toBeVisible({ timeout: 30_000 })
  const before = transcript()

  // /btw : la barre se vide, le panneau attend puis répond.
  await input.fill('/btw Quel nombre ai-je demandé de multiplier par 6 ? Réponds en une phrase.')
  await input.press('Enter')
  await expect(input).toHaveValue('')
  await expect(panel).toBeVisible()
  await expect(input).toBeFocused()
  await expect(panel.getByText('Claude réfléchit…')).toBeVisible()
  await expect(panel.getByText(/\b7\b|sept/i).first()).toBeVisible({ timeout: 90_000 })
  await win.screenshot({ path: `${SCREENSHOTS}/aside-real-01-reponse.png` })
  await expect(chat.locator('article').getByText('Quel nombre ai-je demandé')).toBeHidden()
  await panel.getByRole('button', { name: 'Fermer la question à côté' }).click()
  await expect(panel).toBeHidden()

  // ⌥↵ sur le texte saisi, puis fermeture par Échap pendant l'attente.
  await input.fill('Dis bonjour en trois mots.')
  await input.press('Alt+Enter')
  await expect(input).toHaveValue('')
  await expect(panel).toBeVisible()
  await input.press('Escape')
  await expect(panel).toBeHidden()
  await expect(input).toBeFocused()

  // Rien n'a été écrit dans la session.
  expect(transcript()).toBe(before)
})
