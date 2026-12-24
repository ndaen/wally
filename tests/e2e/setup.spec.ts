/**
 * Premier lancement : Claude Code absent, puis non connecté, puis prêt. Un faux CLI (`WALLY_CLAUDE_CLI`)
 * répond à `--version` et `auth status` ; aucun appel réseau.
 */
import { chmodSync, cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import { FIXTURE_HOME, FIXTURE_TITLES } from '../fixtures/sessions'
import { isolatedEnv, removeDir } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'

let app: ElectronApplication
let dir: string
let cli: string

function installCli(loggedIn: boolean): void {
  const script = `#!/bin/sh
case "$1" in
  --version) echo "2.1.999 (Claude Code)" ;;
  auth) echo '{ "loggedIn": ${loggedIn}, "email": "secret@example.com" }'; exit ${loggedIn ? 0 : 1} ;;
esac
`
  rmSync(cli, { force: true })
  writeFileSync(cli, script)
  chmodSync(cli, 0o755)
}

async function launch(): Promise<Page> {
  const home = join(dir, 'config')
  cpSync(FIXTURE_HOME, home, { recursive: true })
  app = await electron.launch({
    args: ['.'],
    env: isolatedEnv({ CLAUDE_CONFIG_DIR: home, WALLY_CLAUDE_CLI: cli }),
  })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  return win
}

test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wally-e2e-setup-'))
  cli = join(dir, 'claude')
})

test.afterEach(async () => {
  await app?.close()
  removeDir(dir)
})

test('guide du premier lancement : installer, se connecter, puis plus rien', async () => {
  const win = await launch()
  const banner = win.getByTestId('setup-banner')
  const status = win.getByTestId('claude-status')
  await expect(banner).toContainText('introuvable sur ce Mac')
  await expect(banner).toContainText('https://claude.ai/install.sh')
  await expect(status).toHaveText('CLI introuvable')
  // Non bloquante : une session se lit quand même.
  await win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(FIXTURE_TITLES.tools).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.tools)
  await win.screenshot({ path: `${SCREENSHOTS}/setup-1-introuvable.png` })

  installCli(false)
  await banner.getByRole('button', { name: 'Vérifier à nouveau' }).click()
  await expect(banner).toContainText('claude auth login')
  await expect(status).toHaveText('Non connecté')
  await win.screenshot({ path: `${SCREENSHOTS}/setup-2-non-connecte.png` })

  // Retour du terminal : la fenêtre reprend le focus, sans clic.
  installCli(true)
  await win.evaluate('window.dispatchEvent(new Event("focus"))')
  await expect(banner).toHaveCount(0)
  await expect(status).toHaveText('Claude prêt')

  // Le compte ne quitte pas le processus principal.
  expect(JSON.stringify(await win.evaluate('window.wally.getDiagnostic()'))).not.toContain('secret@')
})

test('la bannière se masque, le voyant reste', async () => {
  installCli(false)
  const win = await launch()
  await win.getByTestId('setup-banner').getByRole('button', { name: 'Masquer' }).click()
  await expect(win.getByTestId('setup-banner')).toHaveCount(0)
  await expect(win.getByTestId('claude-status')).toHaveText('Non connecté')
})
