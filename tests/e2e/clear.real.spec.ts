/**
 * RÉEL : `/clear` dans la barre de prompt garde l'onglet (le run passe sur la nouvelle session).
 *
 *   npm run build && WALLY_E2E_REAL=1 spikes/clean-env.sh npx playwright test tests/e2e/clear.real.spec.ts
 *
 * (Dérivé de runner.spec.ts : bout en bout RÉEL de la phase 4 : la vraie app, le vrai CLI, le vrai modèle (haiku), ~6 tours.
 * Sauté sauf si `WALLY_E2E_REAL=1` (quota de Noah). Rien n'est écrit dans `~/.claude` : dossier de
 * configuration et projet temporaires (chemins réels, LESSONS). Le jeton vient de l'environnement :
 *
 *   npm run build && WALLY_E2E_REAL=1 spikes/clean-env.sh npx playwright test tests/e2e/runner.spec.ts
 *
 * Parcours : nouvelle session (choix du dossier), réponse en direct, permission acceptée, question,
 * Stop en plein streaming, tour joué au terminal pendant que Wally est au repos, puis reprise dans
 * Wally avec tout l'historique.)
 */
import { mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import { isolatedEnv } from './isolated'

const REAL = process.env.WALLY_E2E_REAL === '1'
const SCREENSHOTS = '.claude/screenshots/playwright'

test.skip(!REAL, 'test réel : WALLY_E2E_REAL=1 (consomme du quota)')
test.setTimeout(420_000)

let app: ElectronApplication
let win: Page
let config: string
let project: string
/** Préférences de la barre avant le test, remises à la fin (même dossier de l'app que celle de Noah). */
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
  // Le sélecteur de dossier natif ne se pilote pas : il répond le projet de test.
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
  rmSync(config, { recursive: true, force: true })
  rmSync(project, { recursive: true, force: true })
})

const shot = (name: string) => win.screenshot({ path: `${SCREENSHOTS}/${name}.png` })

test('/clear garde l’onglet : la nouvelle session vide remplace l’ancienne à l’écran', async () => {
  const chat = win.getByRole('main', { name: 'Conversation' })
  const input = win.getByRole('combobox', { name: 'Message pour Claude' })
  const list = win.getByRole('navigation', { name: 'Liste des sessions' })
  const send = async (text: string) => {
    await input.fill(text)
    await input.press('Enter')
  }
  await win.getByRole('button', { name: 'Nouvelle session' }).click()
  await win.getByRole('option', { name: 'Autre dossier…' }).click()
  await send('Combien font 6 fois 7 ? Réponds seulement par le nombre.')
  await expect(chat.getByText('42', { exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(list.getByRole('button', { name: /wally-e2e-real-project-/ })).toBeVisible({ timeout: 30_000 })
  const title = ((await win.getByRole('heading', { level: 1 }).textContent()) ?? '').trim()
  const before = readdirSync(join(config, 'projects', projectFolder())).filter((f) => f.endsWith('.jsonl'))
  expect(before).toHaveLength(1)

  // Le menu des commandes s'ouvre sur « / » : Échap le ferme, Entrée envoie la commande telle quelle.
  await input.fill('/clear')
  await input.press('Escape')
  await input.press('Enter')
  // Une seconde session existe (celle du /clear) ; l'onglet est dessus : l'ancienne conversation a disparu de l'écran.
  await expect
    .poll(
      () => readdirSync(join(config, 'projects', projectFolder())).filter((f) => f.endsWith('.jsonl')).length,
      {
        timeout: 30_000,
      },
    )
    .toBe(2)
  await expect(chat.getByText('42', { exact: true })).toBeHidden({ timeout: 15_000 })
  // Une seule entrée dans la liste, sous le titre d'avant ; l'ancienne session est partie aux archives.
  await expect(list.getByRole('button', { name: /wally-e2e-real-project-/ })).toHaveCount(1, {
    timeout: 15_000,
  })
  await expect(list.getByRole('button', { name: title })).toHaveCount(1)
  await expect(win.getByRole('heading', { level: 1, name: title })).toBeVisible()
  await shot('clear-01-apres-clear')

  // Le run continue sur la nouvelle session, dans l'onglet courant.
  await send('Combien font 8 fois 9 ? Réponds seulement par le nombre.')
  await expect(chat.getByText('72', { exact: true })).toBeVisible({ timeout: 60_000 })
  expect(
    readdirSync(join(config, 'projects', projectFolder())).filter((f) => f.endsWith('.jsonl')),
  ).toHaveLength(2)
  await shot('clear-02-suite')
})

function projectFolder(): string {
  const folder = readdirSync(join(config, 'projects')).find((name) => !name.includes('claude-mem'))
  if (!folder) throw new Error('dossier projet introuvable')
  return folder
}
