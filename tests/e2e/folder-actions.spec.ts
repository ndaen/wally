/** Depuis une session : ouvrir le Terminal dans son dossier, et y commencer une nouvelle session. */
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test'
import { FIXTURE_CWD, FIXTURE_HOME, FIXTURE_TITLES } from '../fixtures/sessions'
import { isolatedEnv, removeDir } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'
let app: ElectronApplication
let home: string

test.beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'wally-e2e-folder-'))
  cpSync(FIXTURE_HOME, home, { recursive: true }) // le CLI écrit dans son dossier de configuration
  app = await electron.launch({ args: ['.'], env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }) })
})
test.afterEach(async () => {
  await app.close()
  removeDir(home)
})

test('le bouton et ⌘K ouvrent le Terminal dans le dossier de la session', async () => {
  const win = await app.firstWindow()
  // Le vrai handler ouvrirait une fenêtre chez Noah : on note le dossier reçu (logique testée dans terminal.test.ts).
  await app.evaluate(({ ipcMain }) => {
    const opened: string[] = []
    ;(globalThis as { terminals?: string[] }).terminals = opened
    ipcMain.removeHandler('wally:open-terminal')
    ipcMain.handle('wally:open-terminal', (_event, cwd: string) => void opened.push(cwd))
  })
  const opened = () => app.evaluate(() => (globalThis as { terminals?: string[] }).terminals ?? [])
  await win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(FIXTURE_TITLES.tools).click()
  await win.getByRole('button', { name: 'Ouvrir le Terminal dans ce dossier' }).click()
  await expect.poll(opened).toEqual([FIXTURE_CWD])
  await win.keyboard.press('Meta+k')
  const palette = win.getByRole('dialog', { name: 'Palette de commandes' })
  await palette.getByRole('combobox').fill('terminal dans ce dossier')
  await palette.getByRole('option', { name: /Ouvrir le Terminal/ }).click()
  await expect.poll(opened).toEqual([FIXTURE_CWD, FIXTURE_CWD])
})

test('nouvelle session dans le même dossier : sans dialogue, prompt prêt, un texte en cours est gardé', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  const main = win.getByRole('main', { name: 'Conversation' })
  const input = win.getByRole('combobox', { name: 'Message pour Claude' })
  const here = win.getByRole('button', { name: /Nouvelle session dans ce dossier/ })
  await win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(FIXTURE_TITLES.tools).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.tools)
  mkdirSync(SCREENSHOTS, { recursive: true })
  await win.screenshot({ path: `${SCREENSHOTS}/dossier-boutons.png`, animations: 'disabled' })

  await here.click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Nouvelle session')
  await expect(main.getByText(/Claude travaillera dans .*wally-fixture-sandbox/)).toBeVisible()
  await expect(win.getByRole('dialog')).toHaveCount(0)
  await expect(input).toBeFocused()

  // Déjà sur une session neuve : ⌘⇧N ne la remplace pas.
  await input.fill('texte en cours')
  await win.keyboard.press('Meta+Shift+n')
  await expect(input).toHaveValue('texte en cours')
  await expect(input).toBeFocused()

  // Depuis une autre session, ⌘⇧N en ouvre une neuve.
  await win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(FIXTURE_TITLES.tools).click()
  await win.keyboard.press('Meta+Shift+n')
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Nouvelle session')
  await expect(input).toHaveValue('')
})
