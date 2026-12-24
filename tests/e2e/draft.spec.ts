/** « Brouillon » dans la liste : une session quittée avec du texte non envoyé se repère, même après un rechargement. */
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test'
import { FIXTURE_HOME, FIXTURE_TITLES } from '../fixtures/sessions'
import { isolatedEnv, removeDir } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'
let app: ElectronApplication
let home: string

test.beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'wally-e2e-draft-'))
  cpSync(FIXTURE_HOME, home, { recursive: true }) // le CLI écrit dans son dossier de configuration
  app = await electron.launch({ args: ['.'], env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }) })
})
test.afterEach(async () => {
  await app.close()
  removeDir(home)
})

test('une session avec du texte non envoyé porte « Brouillon » dans la liste', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  const list = win.getByRole('navigation', { name: 'Liste des sessions' })
  const row = list.getByRole('button', { name: new RegExp(`^${FIXTURE_TITLES.tools}`) })
  const input = win.getByRole('combobox', { name: 'Message pour Claude' })

  await row.click()
  await input.fill('à finir plus tard')
  await expect(list.getByText('Brouillon')).toHaveCount(0) // session affichée : le texte est sous les yeux
  await list.getByText(FIXTURE_TITLES.agents).click()
  await expect(row).toContainText('Brouillon')
  await expect(list.getByText('Brouillon')).toHaveCount(1)
  mkdirSync(SCREENSHOTS, { recursive: true })
  await win.screenshot({ path: `${SCREENSHOTS}/draft-liste.png` })

  await win.reload()
  await expect(row).toContainText('Brouillon')

  await row.click()
  await expect(input).toHaveValue('à finir plus tard')
  await input.fill('')
  await list.getByText(FIXTURE_TITLES.agents).click()
  await expect(list.getByText('Brouillon')).toHaveCount(0)
})
