/**
 * RÉEL : « Modifier » un message passé ouvre une branche (nouvelle session coupée avant ce message,
 * texte édité), la session d'origine reste intacte (JSONL identique).
 *
 *   npm run build && WALLY_E2E_REAL=1 spikes/clean-env.sh npx playwright test tests/e2e/edit.real.spec.ts
 *
 * Sauté sauf si `WALLY_E2E_REAL=1` (quota de Noah) ; haiku, ~3 tours. Rien n'est écrit dans `~/.claude`.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import { isolatedEnv, removeDir } from './isolated'

const REAL = process.env.WALLY_E2E_REAL === '1'
const SCREENSHOTS = '.claude/screenshots/playwright'

test.skip(!REAL, 'test réel : WALLY_E2E_REAL=1 (consomme du quota)')
test.setTimeout(420_000)

let app: ElectronApplication
let win: Page
let config: string
let project: string
let savedPrefs: Record<string, string> = {}

test.beforeAll(async () => {
  if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) throw new Error('lancer via spikes/clean-env.sh (jeton absent)')
  config = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-real-config-')))
  project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-real-project-')))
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

const shot = (name: string) => win.screenshot({ path: `${SCREENSHOTS}/${name}.png` })

function sessionFiles(): string[] {
  const folder = readdirSync(join(config, 'projects')).find((name) => !name.includes('claude-mem'))
  if (!folder) throw new Error('dossier projet introuvable')
  const dir = join(config, 'projects', folder)
  return readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => join(dir, f))
}

const digest = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

test('Modifier un message ouvre une branche ; l’original reste identique', async () => {
  const chat = win.getByRole('main', { name: 'Conversation' })
  const input = win.getByRole('combobox', { name: 'Message pour Claude' })
  const send = async (text: string) => {
    await input.fill(text)
    await input.press('Enter')
  }
  await win.getByRole('button', { name: 'Nouvelle session', exact: true }).click()
  await win.getByRole('option', { name: 'Autre dossier…' }).click()
  await send('Combien font 6 fois 7 ? Réponds seulement par le nombre.')
  await expect(chat.getByText('42', { exact: true })).toBeVisible({ timeout: 60_000 })
  await send('Combien font 8 fois 9 ? Réponds seulement par le nombre.')
  await expect(chat.getByText('72', { exact: true })).toBeVisible({ timeout: 60_000 })
  // Le tour est fini quand le bouton « Arrêter » disparaît.
  await expect(win.getByRole('button', { name: /^Arrêter/ })).toBeHidden({ timeout: 30_000 })

  const [original] = sessionFiles()
  if (!original || sessionFiles().length !== 1) throw new Error('une seule session attendue avant la branche')
  const before = digest(original)

  // Pas de « Modifier » sur le premier message (rien avant lui) ; sur le second, oui.
  await expect(chat.getByRole('button', { name: 'Modifier ce message' })).toHaveCount(1)
  await chat.getByRole('button', { name: 'Modifier ce message' }).click()
  const banner = win.getByTestId('edit-mode')
  await expect(banner).toContainText('nouvelle branche')
  await expect(input).toHaveValue('Combien font 8 fois 9 ? Réponds seulement par le nombre.')
  await shot('edit-01-mode-edition')

  // Échap annule et rend la barre vide (brouillon d'avant).
  await input.press('Escape')
  await expect(banner).toBeHidden()
  await expect(input).toHaveValue('')

  await chat.getByRole('button', { name: 'Modifier ce message' }).click()
  await input.fill('Combien font 5 fois 5 ? Réponds seulement par le nombre.')
  await input.press('Enter')

  // Une 2ᵉ session apparaît ; l'onglet bascule dessus : historique coupé + texte édité + réponse.
  await expect.poll(() => sessionFiles().length, { timeout: 60_000 }).toBe(2)
  await expect(chat.getByText('25', { exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(chat.getByText('42', { exact: true })).toBeVisible()
  await expect(chat.getByText('72', { exact: true })).toBeHidden()
  await expect(chat.getByText('Combien font 8 fois 9 ?')).toBeHidden()
  // Dans le fil : l'en-tête montre aussi ce texte, devenu le titre de la branche.
  await expect(chat.getByRole('article').getByText('Combien font 5 fois 5 ?')).toHaveCount(1)
  await expect(banner).toBeHidden()
  await shot('edit-02-branche')

  // La session d'origine n'a pas bougé d'un octet.
  expect(digest(original)).toBe(before)
})
