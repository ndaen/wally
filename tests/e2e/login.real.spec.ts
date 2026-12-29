/**
 * Bout en bout RÉEL de la connexion : Wally sans `CLAUDE_CODE_OAUTH_TOKEN`, comme chez quelqu'un qui s'est
 * connecté par `claude auth login` et ouvre l'app depuis le Dock (PATH minimal). Un tour de haiku.
 * Sauté sauf si `WALLY_E2E_REAL=1`. Se lance SANS le jeton, donc sans `spikes/clean-env.sh` :
 *
 *   npm run build && WALLY_E2E_REAL=1 npx playwright test tests/e2e/login.real.spec.ts
 *
 * La connexion du Trousseau est liée au dossier de configuration : le premier test utilise donc le vrai
 * `~/.claude`. Projet jetable et non approuvé (ni hooks ni MCP) ; son dossier de sessions est supprimé à la fin.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import { isolatedEnv, removeDir } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'
/** Le PATH d'une app lancée depuis le Dock. */
const DOCK_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'

test.skip(process.env.WALLY_E2E_REAL !== '1', 'test réel : WALLY_E2E_REAL=1 (consomme du quota)')
test.setTimeout(120_000)

let app: ElectronApplication
let project: string
let config: string | null = null

function childrenOf(pid: number | undefined): number[] {
  try {
    return execFileSync('/usr/bin/pgrep', ['-P', String(pid)])
      .toString()
      .trim()
      .split('\n')
      .map(Number)
  } catch {
    return [] // aucun enfant
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function launch(extra: Record<string, string>): Promise<Page> {
  const env = isolatedEnv({ PATH: DOCK_PATH, ...extra })
  // Le but du test : ni jeton ni clé dans l'environnement de l'app.
  delete env.CLAUDE_CODE_OAUTH_TOKEN
  app = await electron.launch({ args: ['.'], env })
  expect(
    await app.evaluate(() =>
      Object.keys(process.env).filter((k) => /^(CLAUDE_CODE_OAUTH|ANTHROPIC_)/.test(k)),
    ),
  ).toEqual([])
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [dir],
    })) as typeof dialog.showOpenDialog
  }, project)
  await win.evaluate(() => localStorage.setItem('wally.model', 'haiku'))
  return win
}

async function ask(win: Page, text: string): Promise<void> {
  await win.getByRole('button', { name: 'Nouvelle session', exact: true }).click()
  await win.getByRole('option', { name: 'Autre dossier…' }).click()
  const input = win.getByRole('combobox', { name: 'Message pour Claude' })
  await input.fill(text)
  await input.press('Enter')
  await win.getByRole('button', { name: 'Continuer sans' }).click()
}

test.beforeEach(() => {
  project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-login-')))
})

test.afterEach(async () => {
  const children = childrenOf(app.process().pid)
  await app.close()
  // Le CLI écrit encore ses métadonnées en s'arrêtant, et recréerait le dossier supprimé trop tôt.
  await expect.poll(() => children.filter(isAlive), { timeout: 15_000 }).toEqual([])
  // Seulement le dossier de sessions de CE projet jetable (nom aléatoire de `mkdtemp`).
  const projects = join(homedir(), '.claude/projects')
  const suffix = basename(project).replace(/[^A-Za-z0-9]/g, '-')
  const left = () => readdirSync(projects).filter((name) => name.endsWith(`-${suffix}`))
  for (const name of left()) removeDir(join(projects, name))
  expect(left()).toEqual([])
  removeDir(project)
  if (config) removeDir(config)
  config = null
})

test('connexion classique, sans jeton : Claude répond', async () => {
  const win = await launch({})
  await ask(win, 'Combien font 6 fois 7 ? Réponds seulement par le nombre.')
  const chat = win.getByRole('main', { name: 'Conversation' })
  await expect(chat.getByText('42', { exact: true })).toBeVisible({ timeout: 60_000 })
})

test('Claude Code non connecté : l’erreur le dit', async () => {
  config = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-login-config-')))
  const win = await launch({ CLAUDE_CONFIG_DIR: config })
  await ask(win, 'Bonjour')
  const chat = win.getByRole('main', { name: 'Conversation' })
  await expect(chat.getByText('Claude Code n’est pas connecté', { exact: false }).first()).toBeVisible({
    timeout: 60_000,
  })
  await win.screenshot({ path: `${SCREENSHOTS}/login-non-connecte.png` })
})
