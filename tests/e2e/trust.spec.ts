import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test'
import type { WallyApi } from '@shared/ipc'
import { FIXTURE_CWD, FIXTURE_FOLDER, FIXTURE_HOME, FIXTURE_TITLES } from '../fixtures/sessions'
import { isolatedEnv } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'

let app: ElectronApplication
let home: string
let project: string
let userData: string

/** Remplace le dossier des sessions de fixture par `project`, dans les fichiers de session. */
function retarget(dir: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) retarget(path)
    else if (/\.(jsonl|json)$/.test(name)) {
      const text = readFileSync(path, 'utf8')
      if (text.includes(FIXTURE_CWD)) writeFileSync(path, text.replaceAll(FIXTURE_CWD, project))
    }
  }
}

test.beforeEach(async () => {
  project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-trust-')))
  userData = mkdtempSync(join(tmpdir(), 'wally-e2e-trust-data-'))
  home = mkdtempSync(join(tmpdir(), 'wally-e2e-trust-home-'))
  cpSync(FIXTURE_HOME, home, { recursive: true })
  retarget(home)
  renameSync(
    join(home, 'projects', FIXTURE_FOLDER),
    join(home, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-')),
  )
  app = await electron.launch({ args: ['.'], env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }, { userData }) })
})

test.afterEach(async () => {
  await app.close()
  for (const dir of [home, project, userData]) rmSync(dir, { recursive: true, force: true })
})

test('dossier inconnu : le premier envoi demande la confiance, Échap annule sans rien mémoriser', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(FIXTURE_TITLES.tools).click()

  await win.getByRole('combobox').fill('bonjour')
  await win.keyboard.press('Enter')

  const dialog = win.getByRole('dialog', { name: 'Faire confiance à ce dossier ?' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText(project.split('/').pop() ?? project)
  // Le bouton par défaut est le plus prudent.
  await expect(dialog.getByRole('button', { name: 'Continuer sans confiance' })).toBeFocused()
  mkdirSync(SCREENSHOTS, { recursive: true })
  await win.screenshot({ path: `${SCREENSHOTS}/trust-dialog.png` })

  await win.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(existsSync(join(userData, 'trusted.json'))).toBe(false)
  // Annulé : le prompt revient dans la barre.
  await expect(win.getByRole('combobox')).toHaveValue('bonjour')

  // Une commande `!` démarre aussi le processus Claude : même dialogue.
  await win.getByRole('combobox').fill('!echo hi')
  await win.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await win.keyboard.press('Escape')
  await expect(win.getByRole('combobox')).toHaveValue('!echo hi')
})

test('la mémoire de confiance passe par l’IPC et survit à un relancement', async () => {
  const win = await app.firstWindow()
  expect(
    await win.evaluate(
      (cwd) => (globalThis as unknown as { wally: WallyApi }).wally.isFolderTrusted(cwd),
      project,
    ),
  ).toBe(false)
  expect(
    await win.evaluate(
      (cwd) => (globalThis as unknown as { wally: WallyApi }).wally.setFolderTrusted(cwd, true),
      project,
    ),
  ).toBe(true)
  expect(JSON.parse(readFileSync(join(userData, 'trusted.json'), 'utf8'))).toEqual({ folders: [project] })

  await app.close()
  app = await electron.launch({ args: ['.'], env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }, { userData }) })
  const again = await app.firstWindow()
  expect(
    await again.evaluate(
      (cwd) => (globalThis as unknown as { wally: WallyApi }).wally.isFolderTrusted(cwd),
      project,
    ),
  ).toBe(true)
  // Un chemin relatif venu de la fenêtre est refusé.
  await expect(
    again.evaluate(() => (globalThis as unknown as { wally: WallyApi }).wally.isFolderTrusted('relatif')),
  ).rejects.toThrow()
})
