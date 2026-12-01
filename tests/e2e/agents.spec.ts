import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test'
import { FIXTURE_HOME, FIXTURE_TITLES } from '../fixtures/sessions'
import { isolatedEnv } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'

let app: ElectronApplication
let home: string

test.beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'wally-e2e-agents-'))
  cpSync(FIXTURE_HOME, home, { recursive: true })
  app = await electron.launch({ args: ['.'], env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }) })
})

test.afterEach(async () => {
  await app.close()
  rmSync(home, { recursive: true, force: true })
})

test('cartes des agents, panneau Agents (arbre, détail, retour)', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1500, height: 950 })
  const list = win.getByRole('navigation', { name: 'Liste des sessions' })
  await list.getByText(FIXTURE_TITLES.agentsMulti).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.agentsMulti)

  // Les quatre cartes, l'imbriquée comprise : « Terminé », jamais « Interrompu » (le CLI a tout fini).
  const chat = win.getByRole('main', { name: 'Conversation' })
  const card = (description: string) => chat.locator('section', { hasText: description }).last()
  for (const description of ['Test alpha agent', 'Test beta relay agent', 'Test gamma background agent']) {
    await expect(card(description)).toBeVisible()
    await expect(card(description).getByText('Terminé').first()).toBeVisible()
    await expect(card(description).getByText('Interrompu')).toHaveCount(0)
  }
  // Étiquette « arrière-plan » : seulement sur l'agent de fond (gamma), d'après le fichier.
  await expect(card('Test gamma background agent').getByText('arrière-plan').first()).toBeVisible()
  await expect(card('Test alpha agent').getByText('arrière-plan')).toHaveCount(0)
  // Durée et outils depuis `usage`.
  await expect(
    card('Test alpha agent')
      .getByText(/\d+ (s|ms|min)/)
      .first(),
  ).toBeVisible()
  await expect(
    card('Test alpha agent')
      .getByText(/\d+ outils?/)
      .first(),
  ).toBeVisible()

  // L'agent imbriqué (B → B2) : dans la carte de B, une fois dépliée.
  await card('Test beta relay agent').getByRole('button', { expanded: false }).first().click()
  await expect(chat.getByText('Exécuter echo beta').first()).toBeVisible()

  mkdirSync(SCREENSHOTS, { recursive: true })
  await win.screenshot({ path: `${SCREENSHOTS}/phase5-cartes.png` })

  // Bascule Agents : 4 agents, B2 sous B.
  await win.getByRole('tab', { name: /Agents \(4\)/ }).click()
  const panel = win.getByRole('complementary', { name: 'Agents' })
  await expect(panel.getByText('Terminés · 4')).toBeVisible()
  const rows = panel.getByRole('listitem')
  await expect(rows).toHaveCount(4)
  const texts = await rows.allInnerTexts()
  const beta = texts.findIndex((t) => t.includes('Test beta relay agent'))
  const echo = texts.findIndex((t) => t.includes('Exécuter echo beta'))
  expect(echo).toBe(beta + 1)
  const indent = (name: string) =>
    rows
      .filter({ hasText: name })
      .evaluate((el) =>
        Number.parseFloat((el as unknown as { style: { paddingLeft: string } }).style.paddingLeft || '0'),
      )
  expect(await indent('Exécuter echo beta')).toBeGreaterThan(await indent('Test beta relay agent'))
  await win.screenshot({ path: `${SCREENSHOTS}/phase5-panneau-liste.png` })

  // Détail : en-tête, consigne, fil, puis retour.
  await rows.filter({ hasText: 'Test alpha agent' }).getByRole('button').click()
  await expect(panel.getByRole('button', { name: 'Retour à la liste des agents' })).toBeVisible()
  await expect(panel.getByText('Test alpha agent')).toBeVisible()
  await expect(panel.getByText('Consigne')).toBeVisible()
  await expect(panel.getByText('Fil de l’agent')).toBeVisible()
  await expect(panel.getByText('Terminé').first()).toBeVisible()
  await win.screenshot({ path: `${SCREENSHOTS}/phase5-panneau-detail.png` })
  await panel.getByRole('button', { name: 'Retour à la liste des agents' }).click()
  await expect(panel.getByText('Terminés · 4')).toBeVisible()

  // Retour aux fichiers : le panneau Fichiers est toujours là.
  await win.getByRole('tab', { name: 'Fichiers' }).click()
  await expect(win.getByRole('complementary', { name: 'Fichiers' })).toBeVisible()
})
