/**
 * RÉEL : « Repartir d'ici » sous la 1re puis la dernière réponse d'une session de trois tours. Chaque branche a
 * le bon historique, son titre et sa place sous la source ; le JSONL de la source reste identique.
 *
 *   npm run build && WALLY_E2E_REAL=1 spikes/clean-env.sh npx playwright test tests/e2e/fork.real.spec.ts
 *
 * Sauté sauf si `WALLY_E2E_REAL=1` (quota de Noah) ; haiku, 5 tours. Rien n'est écrit dans `~/.claude`.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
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
let userData: string

async function start() {
  app = await electron.launch({
    args: ['.'],
    env: isolatedEnv({ CLAUDE_CONFIG_DIR: config }, { userData, trusted: [project] }),
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
}

test.beforeAll(async () => {
  if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) throw new Error('lancer via spikes/clean-env.sh (jeton absent)')
  config = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-real-config-')))
  project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-real-project-')))
  writeFileSync(join(project, 'README.md'), '# Projet témoin\n')
  userData = mkdtempSync(join(tmpdir(), 'wally-e2e-real-data-'))
  await start()
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [dir],
    })) as typeof dialog.showOpenDialog
  }, project)
  await win.evaluate((dir) => {
    localStorage.setItem('wally.model', 'haiku')
    localStorage.removeItem('wally.effort')
    localStorage.setItem(`wally.mode:${dir}`, 'default')
  }, project)
})

test.afterAll(async () => {
  await app?.close()
  removeDir(config)
  removeDir(project)
  removeDir(userData)
})

function sessionFiles(): string[] {
  const folder = readdirSync(join(config, 'projects')).find((name) => !name.includes('claude-mem'))
  if (!folder) throw new Error('dossier projet introuvable')
  const dir = join(config, 'projects', folder)
  return readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => join(dir, f))
}

const digest = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

test('Repartir de la 1re réponse, puis de la dernière ; relance : l’arbre est gardé', async () => {
  const chat = () => win.getByRole('main', { name: 'Conversation' })
  const input = () => win.getByRole('combobox', { name: 'Message pour Claude' })
  const list = () => win.getByRole('navigation', { name: 'Liste des sessions' })
  const rows = () => list().locator('.group')
  const answer = (text: string) => chat().getByText(text, { exact: true })
  const ask = async (text: string, expected: string) => {
    await input().fill(text)
    await input().press('Enter')
    await expect(answer(expected)).toBeVisible({ timeout: 60_000 })
    await expect(win.getByRole('button', { name: /^Arrêter/ })).toBeHidden({ timeout: 30_000 })
  }
  const from = () => win.getByRole('button', { name: 'Repartir d’ici' })

  await win.getByRole('button', { name: 'Nouvelle session', exact: true }).click()
  await win.getByRole('option', { name: 'Autre dossier…' }).click()
  await ask('Combien font 6 fois 7 ? Réponds seulement par le nombre.', '42')
  await ask('Combien font 8 fois 9 ? Réponds seulement par le nombre.', '72')
  await ask('Combien font 9 fois 9 ? Réponds seulement par le nombre.', '81')
  const [source] = sessionFiles()
  if (!source || sessionFiles().length !== 1) throw new Error('une seule session attendue')
  const before = digest(source)
  const written = readFileSync(source, 'utf8')
  const sourceId = basename(source, '.jsonl')

  // 1re réponse : seul le premier échange est gardé (deux tours écartés).
  await expect(from()).toHaveCount(3)
  await from().first().click()
  await ask('Première branche : combien font 5 fois 5 ? Réponds par le nombre.', '25')
  await expect(answer('42')).toBeVisible()
  await expect(answer('72')).toHaveCount(0)
  await expect(answer('81')).toHaveCount(0)
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(/^Première branche/)
  await expect(rows()).toHaveCount(2)

  // Retour à la source (première ligne de l'arbre), puis dernière réponse : tout est gardé.
  await rows().first().click()
  await expect(from()).toHaveCount(3)
  await from().last().click()
  await ask('Seconde branche : combien font 4 fois 4 ? Réponds par le nombre.', '16')
  for (const kept of ['42', '72', '81']) await expect(answer(kept)).toHaveCount(1)
  await expect(rows()).toHaveCount(3)

  const checkTree = async () => {
    const boxes = await Promise.all([0, 1, 2].map((n) => rows().nth(n).boundingBox()))
    expect(boxes.map((b) => (b?.x ?? 0) - (boxes[0]?.x ?? 0))).toEqual([0, 12, 12])
    // Sans l'ordre des deux branches : en s'arrêtant, chaque CLI touche son fichier.
    await expect(rows().filter({ hasText: 'Première branche' })).toHaveCount(1)
    await expect(rows().filter({ hasText: 'Seconde branche' })).toHaveCount(1)
  }
  await checkTree()
  await win.screenshot({ path: `${SCREENSHOTS}/fork-real.png` })
  expect(digest(source)).toBe(before)

  // Relance : l'arbre et les titres sont toujours là (le CLI ré-écrit son titre en s'arrêtant).
  await app.close()
  await start()
  await expect(rows()).toHaveCount(3)
  await checkTree()
  const links = JSON.parse(readFileSync(join(userData, 'forks.json'), 'utf8')).forks as Record<string, string>
  expect(Object.values(links)).toEqual([sourceId, sourceId])
  // Le processus de la source, resté au repos, ajoute ses métadonnées en s'arrêtant : jamais un message.
  const after = readFileSync(source, 'utf8')
  expect(after.startsWith(written)).toBe(true)
  const added = after.slice(written.length).split('\n').filter(Boolean)
  expect(added.filter((line) => JSON.parse(line).uuid)).toEqual([])
})
