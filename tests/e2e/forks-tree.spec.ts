/** Les branches dans la liste des sessions, avec un `forks.json` préparé (sans Claude). */
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import type { WallyApi } from '../../src/shared/ipc'
import { FIXTURE_HOME, FIXTURE_SESSIONS, FIXTURE_TITLES } from '../fixtures/sessions'
import { isolatedEnv, removeDir } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'
const { tools, agents, interruption } = FIXTURE_SESSIONS

let app: ElectronApplication
let win: Page
let home: string
let userData: string

async function launch() {
  app = await electron.launch({
    args: ['.'],
    env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }, { userData }),
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await expect(row('agents')).toBeVisible()
}

test.beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'wally-e2e-tree-'))
  userData = mkdtempSync(join(tmpdir(), 'wally-e2e-tree-data-'))
  cpSync(FIXTURE_HOME, home, { recursive: true })
  // agents → tools → interruption
  writeFileSync(
    join(userData, 'forks.json'),
    JSON.stringify({ forks: { [tools]: agents, [interruption]: tools } }),
  )
  await launch()
})

test.afterEach(async () => {
  await app.close()
  removeDir(home)
  removeDir(userData)
})

const list = () => win.getByRole('navigation', { name: 'Liste des sessions' })
const row = (name: keyof typeof FIXTURE_TITLES) =>
  list().locator('.group').filter({ hasText: FIXTURE_TITLES[name] })
const left = async (name: keyof typeof FIXTURE_TITLES) => (await row(name).boundingBox())?.x ?? -1
const fold = (name: keyof typeof FIXTURE_TITLES) =>
  list().getByRole('button', { name: new RegExp(`branches? de « ${FIXTURE_TITLES[name]} »`) })

test('branches en retrait sous leur source ; repli gardé après relance', async () => {
  const root = await left('agents')
  expect(await left('tools')).toBe(root + 12)
  expect(await left('interruption')).toBe(root + 24)
  expect(await left('agentsMulti')).toBe(root)
  const titles = (await list().locator('.group').allInnerTexts()).map((t) => t.split('\n')[0])
  const at = titles.indexOf(FIXTURE_TITLES.agents)
  expect(titles.slice(at, at + 3)).toEqual([
    FIXTURE_TITLES.agents,
    FIXTURE_TITLES.tools,
    FIXTURE_TITLES.interruption,
  ])
  mkdirSync(SCREENSHOTS, { recursive: true })
  await win.screenshot({ path: `${SCREENSHOTS}/forks-tree.png` })

  await expect(fold('agents')).toHaveText('2 branches')
  await expect(fold('agents')).toHaveAttribute('aria-expanded', 'true')
  await fold('agents').click()
  await expect(fold('agents')).toHaveAttribute('aria-expanded', 'false')
  await expect(row('tools')).toHaveCount(0)
  await expect(row('interruption')).toHaveCount(0)

  await app.close()
  await launch()
  await expect(fold('agents')).toHaveAttribute('aria-expanded', 'false')
  await expect(row('tools')).toHaveCount(0)
})

test('recherche à plat ; ouvrir une branche cachée déplie ses sources', async () => {
  const root = await left('agents')
  await fold('agents').click()
  await win.getByPlaceholder('Rechercher…').fill(FIXTURE_TITLES.interruption)
  await expect(row('interruption')).toBeVisible()
  expect(await left('interruption')).toBe(root)
  await expect(fold('agents')).toHaveCount(0)

  await row('interruption').getByText(FIXTURE_TITLES.interruption).click()
  await win.getByPlaceholder('Rechercher…').fill('')
  await expect(fold('agents')).toHaveAttribute('aria-expanded', 'true')
  await expect(row('interruption')).toHaveAttribute('aria-current', 'true')

  // Renommer par ⌘K la session ouverte, cachée par un repli : la ligne revient, en édition.
  await fold('agents').click()
  await expect(row('interruption')).toHaveCount(0)
  await win.keyboard.press('Meta+k')
  await win.getByRole('dialog', { name: 'Palette de commandes' }).getByRole('combobox').fill('renommer')
  await win.keyboard.press('Enter')
  await expect(list().getByRole('textbox', { name: 'Nouveau titre de la session' })).toBeVisible()
})

test('source archivée : la branche passe sous l’ancêtre visible, puis à la racine', async () => {
  const root = await left('agents')
  const archive = (id: string) =>
    win.evaluate((s) => (globalThis as unknown as { wally: WallyApi }).wally.setSessionArchived(s, true), id)
  await archive(tools)
  await expect(row('tools')).toHaveCount(0)
  await expect.poll(() => left('interruption')).toBe(root + 12)
  await archive(agents)
  await expect(row('agents')).toHaveCount(0)
  await expect.poll(() => left('interruption')).toBe(root)
  await expect(list().getByRole('button', { name: /branches? de/ })).toHaveCount(0)
})

test('épingler la source emmène ses branches', async () => {
  await row('agents').hover()
  await row('agents')
    .getByRole('button', { name: /^Épingler/ })
    .click()
  await expect(win.getByText('ÉPINGLÉES', { exact: true })).toBeVisible()
  const titles = (await list().locator('.group').allInnerTexts()).map((t) => t.split('\n')[0])
  expect(titles).toEqual([
    FIXTURE_TITLES.agents,
    FIXTURE_TITLES.tools,
    FIXTURE_TITLES.interruption,
    FIXTURE_TITLES.agentsMulti,
  ])
})

test('une branche épinglée seule va seule dans « Épinglées »', async () => {
  const root = await left('agents')
  await row('interruption').hover()
  await row('interruption')
    .getByRole('button', { name: /^Épingler/ })
    .click()
  await expect(list().locator('.group').first()).toContainText(FIXTURE_TITLES.interruption)
  expect(await left('interruption')).toBe(root)
  await expect(fold('agents')).toHaveText('1 branche')
})

test('notification cliquée avant le chargement de la liste : la branche cachée est dépliée', async () => {
  await fold('agents').click()
  await expect(row('interruption')).toHaveCount(0)
  await app.evaluate(({ ipcMain }, id) => {
    ipcMain.removeHandler('wally:take-pending-selection')
    ipcMain.handle('wally:take-pending-selection', () => id)
  }, interruption)
  await win.reload()
  await expect(row('interruption')).toHaveAttribute('aria-current', 'true')
  await expect(fold('agents')).toHaveAttribute('aria-expanded', 'true')
})
