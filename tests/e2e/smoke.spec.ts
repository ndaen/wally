import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test'
import { FIXTURE_HOME, FIXTURE_TITLES } from '../fixtures/sessions'
import { isolatedEnv } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'

let app: ElectronApplication
let home: string

// L'app lit une copie des fixtures (CLAUDE_CONFIG_DIR) : test reproductible, sans toucher à ~/.claude.
test.beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'wally-e2e-'))
  cpSync(FIXTURE_HOME, home, { recursive: true })
  app = await electron.launch({ args: ['.'], env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }) })
})

test.afterEach(async () => {
  await app.close()
  rmSync(home, { recursive: true, force: true })
})

test('la fenêtre liste les sessions et affiche une conversation avec ses agents', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await expect(win).toHaveTitle('Wally')

  await expect(win.getByRole('complementary', { name: 'Sessions' })).toBeVisible()
  await expect(win.getByRole('main', { name: 'Conversation' })).toBeVisible()
  await expect(win.getByRole('complementary', { name: 'Fichiers' })).toBeVisible()

  // Le diagnostic remonte du processus principal (version du CLI dans l'infobulle).
  await expect(win.getByTestId('claude-status')).toHaveAttribute('title', /CLI : \d+\.\d+\.\d+/)

  // Liste : les sessions automatiques (`claude -p`) sont masquées par défaut.
  const list = win.getByRole('navigation', { name: 'Liste des sessions' })
  await expect(list.getByText(FIXTURE_TITLES.agents)).toBeVisible()
  await expect(list.getByText(FIXTURE_TITLES.tools)).toBeVisible()
  await expect(list.getByText(FIXTURE_TITLES.commands)).toHaveCount(0)
  await win.getByRole('button', { name: /auto · 1/ }).click()
  await expect(list.getByText(FIXTURE_TITLES.commands)).toBeVisible()

  // Conversation : titre dans l'en-tête, cartes des deux agents (premier plan et fond).
  await list.getByText(FIXTURE_TITLES.agents).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.agents)
  const chat = win.getByRole('main', { name: 'Conversation' })
  await expect(chat.getByText('Niveau 1').first()).toBeVisible()
  await expect(chat.getByText('Fond').first()).toBeVisible()

  mkdirSync(SCREENSHOTS, { recursive: true })
  await win.screenshot({ path: `${SCREENSHOTS}/phase2-e2e-agents.png` })

  // ⌘B masque la colonne des sessions, ⌘⌥B celle des fichiers.
  await win.keyboard.press('Meta+KeyB')
  await expect(win.getByRole('complementary', { name: 'Sessions' })).toHaveCount(0)
  await win.keyboard.press('Meta+Alt+KeyB')
  await expect(win.getByRole('complementary', { name: 'Fichiers' })).toHaveCount(0)
})

test('la recherche trouve une session par son contenu', async () => {
  const win = await app.firstWindow()
  const list = win.getByRole('navigation', { name: 'Liste des sessions' })
  await expect(list.getByText(FIXTURE_TITLES.tools)).toBeVisible()

  // « petite image » n'est que dans le premier prompt de la session « outils ».
  await win.getByPlaceholder('Rechercher…').fill('petite image')
  await expect(list.getByText(FIXTURE_TITLES.tools)).toBeVisible()
  await expect(list.getByText(FIXTURE_TITLES.agents)).toHaveCount(0)
})
