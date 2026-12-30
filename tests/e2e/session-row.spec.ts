/** Ligne d'une session : la date et les icônes (épingler, archiver) ne sont jamais visibles ensemble. */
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
  home = mkdtempSync(join(tmpdir(), 'wally-e2e-row-'))
  cpSync(FIXTURE_HOME, home, { recursive: true }) // le CLI écrit dans son dossier de configuration
  app = await electron.launch({ args: ['.'], env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }) })
})
test.afterEach(async () => {
  await app.close()
  removeDir(home)
})

test('la date laisse la place aux icônes au survol et au clavier, et revient après un clic', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  const list = win.getByRole('navigation', { name: 'Liste des sessions' })
  const row = list.getByRole('button', { name: new RegExp(`^${FIXTURE_TITLES.tools}`) })
  const date = row.getByTestId('session-date')
  const pin = list.getByRole('button', { name: `Épingler « ${FIXTURE_TITLES.tools} »` })
  const archive = list.getByRole('button', { name: `Archiver « ${FIXTURE_TITLES.tools} »` })
  mkdirSync(SCREENSHOTS, { recursive: true })

  // Le diagnostic peut ajouter une bannière, qui décale les lignes sous la souris : on l'attend.
  await expect(win.getByTestId('claude-status')).toBeVisible()

  // Survol : les icônes, sans la date ; le titre s'arrête avant l'épingle, même avec une date courte.
  await date.evaluate((el) => {
    el.textContent = 'hier'
  })
  await row.hover()
  await expect(archive).toHaveCSS('opacity', '1')
  await expect(date).toHaveCSS('opacity', '0')
  const title = await row.getByTestId('session-title').boundingBox()
  const icon = await pin.boundingBox()
  expect((title?.x ?? 0) + (title?.width ?? 0)).toBeLessThanOrEqual(icon?.x ?? 0)
  await win.screenshot({ path: `${SCREENSHOTS}/ligne-survol.png`, animations: 'disabled' })

  // Clic puis souris ailleurs : la ligne garde le focus, mais montre la date seule.
  await row.click()
  await win.mouse.move(800, 400)
  await expect(date).toHaveCSS('opacity', '1')
  await expect(archive).toHaveCSS('opacity', '0')
  await win.screenshot({ path: `${SCREENSHOTS}/ligne-apres-clic.png`, animations: 'disabled' })

  // Au clavier : les icônes restent atteignables, sans la date.
  // Depuis la ligne cliquée : son épingle est l'arrêt suivant.
  await win.keyboard.press('Tab')
  await expect(pin).toBeFocused()
  await expect(archive).toHaveCSS('opacity', '1')
  await expect(date).toHaveCSS('opacity', '0')
})
