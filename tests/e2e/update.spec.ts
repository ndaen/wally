import { generateKeyPairSync, sign } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import { FIXTURE_HOME } from '../fixtures/sessions'
import { isolatedEnv } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'

let app: ElectronApplication
let home: string
let server: Server
let latest: string

/**
 * Faux serveur de release : `GET /` rend la dernière release (`latest`) avec son zip et son `.sig`.
 * Les assets ne sont jamais téléchargés ici : l'app de test n'est pas dans /Applications.
 */
test.beforeEach(async () => {
  latest = 'v99.0.0'
  server = createServer((req, res) => {
    if (req.url?.endsWith('.sig')) {
      // Signature au bon format (ed25519, base64) d'une clé de test : jamais vérifiée ici.
      const body = Buffer.from('zip factice')
      res.end(`${sign(null, body, generateKeyPairSync('ed25519').privateKey).toString('base64')}\n`)
      return
    }
    res.setHeader('content-type', 'application/json')
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    res.end(
      JSON.stringify({
        tag_name: latest,
        body: 'Notes',
        assets: [
          { name: `Wally-${latest}-arm64.zip`, browser_download_url: `${base}/asset.zip` },
          { name: `Wally-${latest}-arm64.zip.sig`, browser_download_url: `${base}/asset.zip.sig` },
        ],
      }),
    )
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  home = mkdtempSync(join(tmpdir(), 'wally-e2e-'))
  cpSync(FIXTURE_HOME, home, { recursive: true })
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  app = await electron.launch({
    args: ['.'],
    env: isolatedEnv({ CLAUDE_CONFIG_DIR: home, WALLY_UPDATE_URL: url }),
  })
})

test.afterEach(async () => {
  await app.close()
  server.close()
  rmSync(home, { recursive: true, force: true })
})

/** Lance « Rechercher une mise à jour » par la palette (la vérification automatique attend ~30 s). */
async function searchFromPalette(win: Page): Promise<void> {
  await expect(win.getByRole('navigation', { name: 'Liste des sessions' })).toBeVisible()
  await win.keyboard.press('Meta+k')
  const palette = win.getByRole('dialog', { name: 'Palette de commandes' })
  await palette.getByRole('combobox').fill('Rechercher une mise à jour')
  await palette.getByRole('option', { name: /Rechercher une mise à jour/ }).click()
}

async function window(): Promise<Page> {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  return win
}

test('la bannière propose la mise à jour, « Plus tard » la masque, l’échec reste visible', async () => {
  const win = await window()
  const banner = win.getByTestId('update-banner')
  await searchFromPalette(win)
  await expect(banner).toContainText('Wally 99.0.0 est disponible.')
  mkdirSync(SCREENSHOTS, { recursive: true })
  await win.screenshot({ path: `${SCREENSHOTS}/update-banner.png` })

  await banner.getByRole('button', { name: 'Plus tard' }).click()
  await expect(banner).toHaveCount(0)

  // Les Réglages l'annoncent encore, et « Mettre à jour » y mène à une erreur visible
  // (l'app de test n'est pas empaquetée dans /Applications).
  await win.keyboard.press('Meta+,')
  const summary = win.getByTestId('update-summary')
  await expect(summary).toContainText('Wally 99.0.0 est disponible.')
  await win.getByRole('button', { name: 'Mettre à jour' }).click()
  await expect(summary).toContainText('installée')
  await win.screenshot({ path: `${SCREENSHOTS}/update-settings-error.png` })
  await win.keyboard.press('Escape')
  await expect(banner).toContainText('impossible')
  await expect(banner.getByRole('button', { name: 'Réessayer' })).toBeVisible()
})

test('le bouton de la bannière lance l’installation, dont l’échec s’affiche', async () => {
  const win = await window()
  await searchFromPalette(win)
  const banner = win.getByTestId('update-banner')
  await expect(banner).toContainText('99.0.0')
  await banner.getByRole('button', { name: 'Mettre à jour' }).click()
  await expect(banner).toContainText('impossible')
})

test('une action manuelle rouvre la bannière fermée, erreur comprise', async () => {
  const win = await window()
  const banner = win.getByTestId('update-banner')
  await searchFromPalette(win)
  await expect(banner).toContainText('99.0.0')

  // « Plus tard », puis une recherche manuelle : la bannière revient.
  await banner.getByRole('button', { name: 'Plus tard' }).click()
  await expect(banner).toHaveCount(0)
  await searchFromPalette(win)
  await expect(banner).toContainText('99.0.0')

  // Erreur fermée, puis « Mettre à jour Wally » : l'erreur redevient visible.
  await banner.getByRole('button', { name: 'Mettre à jour' }).click()
  await expect(banner).toContainText('impossible')
  await banner.getByRole('button', { name: 'Fermer' }).click()
  await expect(banner).toHaveCount(0)
  await win.keyboard.press('Meta+k')
  const palette = win.getByRole('dialog', { name: 'Palette de commandes' })
  await palette.getByRole('combobox').fill('Mettre à jour Wally')
  await palette.getByRole('option', { name: /Mettre à jour Wally/ }).click()
  await expect(banner).toContainText('impossible')
})

test('une recherche manuelle sans nouveauté le dit', async () => {
  latest = 'v0.0.1'
  const win = await window()
  await searchFromPalette(win)
  await expect(win.getByText('Aucune mise à jour trouvée.')).toBeVisible()
  await expect(win.getByTestId('update-banner')).toHaveCount(0)
})
