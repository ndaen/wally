/**
 * « Modifier » un message, sans Claude : `wally:branch-and-send` est remplacé par un double que le test
 * résout ou rejette lui-même. Le parcours réel est dans `edit.real.spec.ts`.
 */
import { cpSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import { FIXTURE_HOME, FIXTURE_TITLES } from '../fixtures/sessions'
import { isolatedEnv, removeDir } from './isolated'

const MESSAGE = 'Réponds uniquement par le mot : fin'
const EDITED = 'Réponds uniquement par le mot : suite'

/** Le double, dans le processus principal : les appels reçus et de quoi finir le dernier. */
interface Fake {
  calls: { sessionId: string; text: string }[]
  settle?: { resolve(id: string): void; reject(error: Error): void }
}
type WithFake = typeof globalThis & { fakeBranch: Fake }

let app: ElectronApplication
let win: Page
let home: string

test.beforeEach(async () => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-edit-home-')))
  cpSync(FIXTURE_HOME, home, { recursive: true })
  app = await electron.launch({ args: ['.'], env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }) })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await app.evaluate(({ ipcMain }) => {
    const fake: Fake = { calls: [] }
    ;(globalThis as WithFake).fakeBranch = fake
    ipcMain.removeHandler('wally:branch-and-send')
    ipcMain.handle('wally:branch-and-send', (_event, request) => {
      fake.calls.push(request)
      return new Promise<string>((resolve, reject) => {
        fake.settle = { resolve, reject }
      })
    })
  })
})

test.afterEach(async () => {
  await app.close()
  removeDir(home)
})

const input = () => win.getByRole('combobox', { name: 'Message pour Claude' })
const banner = () => win.getByTestId('edit-mode')
const dialog = () => win.getByRole('dialog', { name: 'Faire confiance à ce dossier ?' })
const open = (title: string) =>
  win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(title).click()
const calls = () => app.evaluate(() => (globalThis as WithFake).fakeBranch.calls.length)
const resolveBranch = () =>
  app.evaluate(() =>
    (globalThis as WithFake).fakeBranch.settle?.resolve('00000000-0000-4000-8000-000000000001'),
  )
const rejectBranch = () =>
  app.evaluate(() => (globalThis as WithFake).fakeBranch.settle?.reject(new Error('refus du double')))

/** Ouvre la session (automatique, masquée par défaut), modifie son dernier message et l'envoie : le dialogue de confiance s'affiche. */
async function submitEdit() {
  await win.getByRole('button', { name: /^auto/ }).click()
  await open(FIXTURE_TITLES.commands)
  await win.getByRole('button', { name: 'Modifier ce message' }).click()
  await expect(input()).toHaveValue(MESSAGE)
  await input().fill(EDITED)
  await input().press('Enter')
  await expect(dialog()).toBeVisible()
}

async function submitEditOnce() {
  await submitEdit()
  await dialog().getByRole('button', { name: 'Continuer sans confiance' }).click()
  await expect.poll(calls).toBe(1)
}

test('dossier inconnu : la branche demande la confiance ; annulée, le texte édité reste dans la barre', async () => {
  await submitEdit()
  expect(await calls()).toBe(0)
  await win.keyboard.press('Escape')
  await expect(dialog()).toHaveCount(0)
  await expect(banner()).toBeVisible()
  await expect(input()).toHaveValue(EDITED)
  expect(await calls()).toBe(0)
})

test('refus sur place : le texte édité et l’erreur restent affichés', async () => {
  await submitEditOnce()
  await expect(win.getByRole('status').getByText('Création de la branche…')).toBeVisible()
  await rejectBranch()
  await expect(win.getByRole('alert')).toContainText('refus du double')
  await expect(banner()).toBeVisible()
  await expect(input()).toHaveValue(EDITED)
})

test('branche ouverte : l’onglet bascule dessus', async () => {
  await submitEditOnce()
  await resolveBranch()
  await expect(win.getByRole('main', { name: 'Conversation' }).getByText(MESSAGE)).toHaveCount(0)
  await expect(banner()).toHaveCount(0)
})

test('session changée pendant l’appel : la branche ouverte ne prend pas l’écran', async () => {
  await submitEditOnce()
  await open(FIXTURE_TITLES.tools)
  await input().fill('je tape ici')
  await resolveBranch()
  await win.waitForTimeout(500) // laisse le temps à une bascule fautive
  await expect(input()).toHaveValue('je tape ici')
})

test('session changée pendant l’appel : un texte refusé revient dans le brouillon de sa session', async () => {
  await submitEditOnce()
  await open(FIXTURE_TITLES.tools)
  await expect(input()).toHaveValue('')
  await rejectBranch()
  await open(FIXTURE_TITLES.commands)
  await expect(input()).toHaveValue(EDITED)
})

test('session changée en pleine édition, sans envoyer : l’édition reprend au retour', async () => {
  await win.getByRole('button', { name: /^auto/ }).click()
  await open(FIXTURE_TITLES.commands)
  await input().fill('brouillon')
  await win.getByRole('button', { name: 'Modifier ce message' }).click()
  await input().fill(EDITED)
  await open(FIXTURE_TITLES.tools)
  await expect(banner()).toHaveCount(0)
  await expect(input()).toHaveValue('')
  await expect(
    win.getByRole('navigation', { name: 'Liste des sessions' }).getByText('Brouillon'),
  ).toHaveCount(1)
  await open(FIXTURE_TITLES.commands)
  await expect(banner()).toBeVisible()
  await expect(input()).toHaveValue(EDITED)
  await input().press('Escape')
  await expect(banner()).toHaveCount(0)
  await expect(input()).toHaveValue('brouillon')
})
