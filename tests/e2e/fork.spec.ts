/**
 * « Repartir d'ici » sous une réponse, sans Claude : `wally:branch-and-send` est remplacé par un double (comme
 * dans `edit.spec.ts`). Le parcours réel est dans `fork.real.spec.ts`.
 */
import { appendFileSync, cpSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import {
  FIXTURE_CWD,
  FIXTURE_FOLDER,
  FIXTURE_HOME,
  FIXTURE_SESSIONS,
  FIXTURE_TITLES,
} from '../fixtures/sessions'
import { isolatedEnv, removeDir } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'
const PROMPT_ID = 'aaaaaaaa-0000-4000-8000-000000000001'
const REPLY_ID = 'aaaaaaaa-0000-4000-8000-000000000002'
/** Dernière entrée du fil de la fixture (la réponse « fin »). */
const LAST_ID = '5bc8476b'

interface Fake {
  calls: { sessionId: string; atUuid: string | null; text: string }[]
  settle?: { resolve(id: string): void; reject(error: Error): void }
}
type WithFake = typeof globalThis & { fakeBranch: Fake }

let app: ElectronApplication
let win: Page
let home: string
let file: string

const entry = (o: object) =>
  `${JSON.stringify({
    isSidechain: false,
    timestamp: new Date().toISOString(),
    cwd: FIXTURE_CWD,
    sessionId: FIXTURE_SESSIONS.commands,
    ...o,
  })}\n`
const exchange = (parentUuid: string, ids: [string, string], text: string) =>
  entry({ type: 'user', uuid: ids[0], parentUuid, message: { role: 'user', content: text } }) +
  entry({
    type: 'assistant',
    uuid: ids[1],
    parentUuid: ids[0],
    message: {
      id: `msg_${ids[1]}`,
      role: 'assistant',
      model: 'claude-haiku-4-5',
      content: [{ type: 'text', text: `Réponse à ${text}` }],
    },
  })

test.beforeEach(async () => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-fork-home-')))
  cpSync(FIXTURE_HOME, home, { recursive: true })
  file = join(home, 'projects', FIXTURE_FOLDER, `${FIXTURE_SESSIONS.commands}.jsonl`)
  const last = readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l).uuid as string | undefined)
    .find((uuid) => uuid?.startsWith(LAST_ID))
  if (!last) throw new Error('fixture changée : dernière réponse introuvable')
  appendFileSync(file, exchange(last, [PROMPT_ID, REPLY_ID], 'encore'))
  // Dossier approuvé d'avance : la confiance est testée dans `edit.spec.ts`.
  app = await electron.launch({
    args: ['.'],
    env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }, { trusted: [FIXTURE_CWD] }),
  })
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
  await win.getByRole('button', { name: /^auto/ }).click()
  await open(FIXTURE_TITLES.commands)
  await expect(buttons()).toHaveCount(2)
})

test.afterEach(async () => {
  await app.close()
  removeDir(home)
})

const input = () => win.getByRole('combobox', { name: 'Message pour Claude' })
const banner = () => win.getByTestId('edit-mode')
const buttons = () => win.getByRole('button', { name: 'Repartir d’ici' })
const open = (title: string) =>
  win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(title).click()
const calls = () => app.evaluate(() => (globalThis as WithFake).fakeBranch.calls)
const settle = (error?: string) =>
  app.evaluate((_, message) => {
    const s = (globalThis as WithFake).fakeBranch.settle
    if (message) s?.reject(new Error(message))
    else s?.resolve('00000000-0000-4000-8000-000000000001')
  }, error)
const submit = async (text: string) => {
  await input().fill(text)
  await input().press('Enter')
  await expect.poll(async () => (await calls()).length).toBe(1)
}

test('réponse au milieu : coupe avant le message suivant, l’onglet bascule', async () => {
  await buttons().first().click()
  await expect(banner()).toContainText('Nouvelle branche à partir de cette réponse')
  await win.screenshot({ path: `${SCREENSHOTS}/fork-mode.png` })
  await submit('autre piste')
  expect(await calls()).toMatchObject([
    { sessionId: FIXTURE_SESSIONS.commands, atUuid: PROMPT_ID, text: 'autre piste' },
  ])
  await settle()
  await expect(banner()).toHaveCount(0)
  await expect(input()).toHaveValue('')
  // Le texte est parti dans la branche : la source ne le garde pas en brouillon.
  await open(FIXTURE_TITLES.commands)
  await expect(input()).toHaveValue('')
})

test('dernière réponse : toute la session est gardée', async () => {
  await buttons().last().click()
  await submit('la suite')
  expect((await calls())[0]?.atUuid).toBeNull()
})

test('la session avance entre le clic et l’envoi : la coupe suit', async () => {
  await buttons().last().click()
  const next = 'aaaaaaaa-0000-4000-8000-000000000003'
  appendFileSync(file, exchange(REPLY_ID, [next, 'aaaaaaaa-0000-4000-8000-000000000004'], 'ailleurs'))
  await expect(buttons()).toHaveCount(3)
  await submit('la suite')
  expect((await calls())[0]?.atUuid).toBe(next)
})

test('le brouillon reste dans la saisie ; Échap quitte le mode sans le perdre', async () => {
  await input().fill('déjà tapé')
  await buttons().first().click()
  await expect(input()).toHaveValue('déjà tapé')
  await expect(input()).toBeFocused()
  await input().pressSequentially(' et la suite')
  await input().press('Escape')
  await expect(banner()).toHaveCount(0)
  await expect(input()).toHaveValue('déjà tapé et la suite')
  expect(await calls()).toEqual([])
})

test('d’une édition à « Repartir d’ici » : le brouillon d’avant revient', async () => {
  await input().fill('mon brouillon')
  await win.getByRole('button', { name: 'Modifier ce message' }).last().click()
  await expect(input()).toHaveValue('encore')
  await buttons().first().click()
  await expect(banner()).toContainText('à partir de cette réponse')
  await expect(input()).toHaveValue('mon brouillon')
})

test('commande « ! » : jamais envoyée comme un message ; Échap rend le mode shell', async () => {
  await input().fill('!ls')
  await buttons().first().click()
  await input().press('Enter')
  await expect(win.getByText(/Ni commande « ! »/)).toBeVisible()
  expect(await calls()).toEqual([])
  await input().press('Escape')
  await expect(win.getByTestId('shell-mode')).toBeVisible()
  await expect(input()).toHaveValue('!ls')
})

test('refus sur place : le texte et l’erreur restent affichés', async () => {
  await buttons().first().click()
  await submit('refusé')
  await settle('refus du double')
  await expect(win.getByRole('alert')).toContainText('refus du double')
  await expect(banner()).toBeVisible()
  await expect(input()).toHaveValue('refusé')
})

test('session changée pendant l’appel : un texte refusé revient, une seule fois', async () => {
  await buttons().first().click()
  await submit('refusé ailleurs')
  await open(FIXTURE_TITLES.tools)
  await expect(input()).toHaveValue('')
  await settle('refus du double')
  await open(FIXTURE_TITLES.commands)
  await expect(input()).toHaveValue('refusé ailleurs')
})

test('session changée sans envoyer : le mode et le texte reprennent au retour', async () => {
  await buttons().first().click()
  await input().fill('en attente')
  await open(FIXTURE_TITLES.tools)
  await expect(banner()).toHaveCount(0)
  await expect(input()).toHaveValue('')
  await open(FIXTURE_TITLES.commands)
  await expect(banner()).toContainText('à partir de cette réponse')
  await expect(input()).toHaveValue('en attente')
})
