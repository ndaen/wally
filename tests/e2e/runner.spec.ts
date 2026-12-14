/**
 * Bout en bout RÉEL de la phase 4 : la vraie app, le vrai CLI, le vrai modèle (haiku), ~6 tours.
 * Sauté sauf si `WALLY_E2E_REAL=1` (quota de Noah). Rien n'est écrit dans `~/.claude` : dossier de
 * configuration et projet temporaires (chemins réels, LESSONS). Le jeton vient de l'environnement :
 *
 *   npm run build && WALLY_E2E_REAL=1 spikes/clean-env.sh npx playwright test tests/e2e/runner.spec.ts
 *
 * Parcours : nouvelle session (choix du dossier), réponse en direct, permission acceptée, question,
 * Stop en plein streaming, tour joué au terminal pendant que Wally est au repos, puis reprise dans
 * Wally avec tout l'historique.
 */
import { execFile } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import { isolatedEnv } from './isolated'

const REAL = process.env.WALLY_E2E_REAL === '1'
const CLI = join(homedir(), '.local/bin/claude')
const SCREENSHOTS = '.claude/screenshots/playwright'
const execFileAsync = promisify(execFile)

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

test('piloter Claude : nouvelle session, permission, question, Stop, reprise croisée avec le terminal', async () => {
  const chat = win.getByRole('main', { name: 'Conversation' })
  const input = win.getByRole('combobox', { name: 'Message pour Claude' })
  const send = async (text: string) => {
    await input.fill(text)
    await input.press('Enter')
  }

  // 1. Nouvelle session dans un dossier choisi, première réponse en direct.
  await win.getByRole('button', { name: 'Nouvelle session' }).click()
  await win.getByRole('option', { name: 'Autre dossier…' }).click()
  await expect(chat.getByRole('heading', { name: 'Nouvelle session' })).toBeVisible()
  await send('Combien font 6 fois 7 ? Réponds seulement par le nombre.')
  await expect(chat.getByText('Combien font 6 fois 7 ?', { exact: false })).toBeVisible()
  await expect(chat.getByText('42', { exact: true })).toBeVisible({ timeout: 60_000 })
  // Le JSONL écrit, la session rejoint la liste (titre généré par Claude ou premier prompt).
  await expect(
    win
      .getByRole('navigation', { name: 'Liste des sessions' })
      .getByRole('button', { name: /wally-e2e-real-project-/ }),
  ).toBeVisible({ timeout: 30_000 })
  await shot('phase4-real-01-nouvelle-session')

  // 2. Permission : écrire un fichier du projet, autorisé depuis la carte.
  const note = join(project, 'note.txt')
  await send(`Crée le fichier ${note} contenant exactement ok, avec l'outil Write. Ne fais rien d'autre.`)
  const permission = win.getByRole('region', { name: 'Demande de permission' })
  await expect(permission).toBeVisible({ timeout: 60_000 })
  await shot('phase4-real-02-permission')
  await permission.getByRole('button', { name: /^Autoriser/ }).click()
  await expect(permission).toBeHidden()
  await expect
    .poll(() => existsSync(note) && readFileSync(note, 'utf8').trim(), { timeout: 60_000 })
    .toBe('ok')

  // 3. Question de Claude (AskUserQuestion), réponse depuis la carte.
  await send(
    'Utilise l’outil AskUserQuestion pour me demander ma couleur préférée, avec exactement deux options : Rouge et Bleu. Ensuite réponds seulement par la couleur choisie, en majuscules.',
  )
  const question = win.getByRole('region', { name: 'Question de Claude' })
  await expect(question).toBeVisible({ timeout: 90_000 })
  await shot('phase4-real-03-question')
  await question.getByText('Bleu', { exact: true }).click()
  await question.getByRole('button', { name: /^Envoyer/ }).click()
  await expect(chat.getByText('BLEU', { exact: true })).toBeVisible({ timeout: 60_000 })

  // 4. Stop en plein streaming.
  await send('Écris les nombres de 1 à 400 en toutes lettres, un par ligne, sans rien d’autre.')
  // La liste suit la réponse qui grandit : le texte en cours reste à l'écran.
  await expect(chat.getByText(/\bcinq\b/i).first()).toBeInViewport({ timeout: 60_000 })
  await shot('phase4-real-04-streaming')
  await win.getByRole('button', { name: 'Arrêter (Échap)' }).click()
  await expect(chat.getByText(/Interrompu/).first()).toBeVisible({ timeout: 30_000 })
  await expect(win.getByRole('button', { name: 'Arrêter (Échap)' })).toBeHidden({ timeout: 30_000 })

  // 5. Un tour joué au terminal pendant que Wally est au repos : il s'affiche, et Wally lâche la main.
  const folder = readdirSync(join(config, 'projects')).find((name) => !name.includes('claude-mem'))
  if (!folder) throw new Error('dossier projet introuvable')
  const file = readdirSync(join(config, 'projects', folder)).find((name) => name.endsWith('.jsonl'))
  const sessionId = file?.replace(/\.jsonl$/, '')
  if (!sessionId) throw new Error('session introuvable')
  await execFileAsync(
    CLI,
    [
      '-p',
      '--resume',
      sessionId,
      '--model',
      'haiku',
      'Réponds seulement par le mot TERMINAL, en majuscules.',
    ],
    { cwd: project, env: isolatedEnv({ CLAUDE_CONFIG_DIR: config }), timeout: 120_000 },
  )
  await expect(chat.getByText('TERMINAL', { exact: true })).toBeVisible({ timeout: 30_000 })

  // 6. Retour dans Wally : un nouveau processus reprend tout l'historique, tour du terminal compris.
  await send('Répète exactement ta toute dernière réponse, suivie de !!!, sans rien d’autre.')
  await expect(chat.getByText('TERMINAL!!!', { exact: true })).toBeInViewport({ timeout: 90_000 })
  await shot('phase4-real-05-reprise')
})
