/**
 * Bout en bout RÉEL de la phase 5 : vrai app, vrai CLI, haiku. Sauté sauf si `WALLY_E2E_REAL=1`.
 * Rien n'est écrit dans `~/.claude` : dossier de configuration et projet temporaires.
 *
 *   npm run build && WALLY_E2E_REAL=1 spikes/clean-env.sh npx playwright test tests/e2e/agents.real.spec.ts
 *
 * Parcours : un agent de fond (boucle de ticks) + un agent court au premier plan, cartes, bandeau,
 * panneau Agents, rechargement de la fenêtre en plein run, Arrêter (statut, ticks figés, processus
 * disparus), puis un second agent de fond interrompu par `app.close()` et relu après relance.
 */
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import { isolatedEnv } from './isolated'

const REAL = process.env.WALLY_E2E_REAL === '1'
const SCREENSHOTS = '.claude/screenshots/playwright'
const execFileAsync = promisify(execFile)

test.skip(!REAL, 'test réel : WALLY_E2E_REAL=1 (consomme du quota)')
test.setTimeout(600_000)

let app: ElectronApplication
let win: Page
let config: string
let project: string

const ticks = () => join(project, 'ticks')
const ticks2 = () => join(project, 'ticks2')
const lines = (file: string) => {
  try {
    return readFileSync(file, 'utf8').split('\n').filter(Boolean).length
  } catch {
    return 0
  }
}
const alive = async (file: string) => {
  try {
    const { stdout } = await execFileAsync('pgrep', ['-f', file])
    return stdout.trim().split('\n').filter(Boolean).length
  } catch {
    return 0
  }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
const shot = (name: string) => win.screenshot({ path: `${SCREENSHOTS}/${name}.png` })

// Le même dossier de données pour la relance (section 4).
const userData = mkdtempSync(join(tmpdir(), 'wally-e2e-data-'))

async function launch() {
  app = await electron.launch({
    args: ['.'],
    env: isolatedEnv({ CLAUDE_CONFIG_DIR: config }, { userData, trusted: [project] }),
  })
  win = await app.firstWindow()
  await win.setViewportSize({ width: 1500, height: 950 })
}

async function prepare() {
  if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) throw new Error('lancer via spikes/clean-env.sh (jeton absent)')
  config = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-agents-config-')))
  project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-agents-project-')))
  // Les outils sont autorisés d'avance : le test ne porte pas sur les demandes de permission.
  writeFileSync(join(config, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash', 'Agent'] } }))
  mkdirSync(SCREENSHOTS, { recursive: true })
  await setup()
}

/** Lance l'app sur le dossier de configuration et le projet courants. */
async function setup() {
  await launch()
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
}

test.beforeAll(async () => {
  await prepare()
})

test.afterAll(async () => {
  await app?.close().catch(() => {})
  await execFileAsync('pkill', ['-f', project]).catch(() => {})
  rmSync(config, { recursive: true, force: true })
  rmSync(project, { recursive: true, force: true })
})

const loop = (file: string) => `for i in $(seq 1 40); do date >> ${file}; sleep 1; done`

test('agent de fond et agent court : direct, rechargement, arrêt réel, interruption', async () => {
  const input = win.getByRole('combobox', { name: 'Message pour Claude' })
  const strip = win.getByRole('region', { name: 'Tâches de fond' })
  // Les cartes sont dans les messages (`article`) ; le bandeau, lui, est une `section` hors des messages.
  // `win` est relu à chaque appel : la fenêtre change à la relance de l'app.
  const card = (description: string) =>
    win
      .getByRole('main', { name: 'Conversation' })
      .locator('article section', { hasText: description })
      .last()
  const send = async (text: string) => {
    await input.fill(text)
    await input.press('Enter')
  }
  const openPanel = async (n: number) => {
    await win.getByRole('tab', { name: new RegExp(`Agents \\(${n}\\)`) }).click()
    return win.getByRole('complementary', { name: 'Agents' })
  }
  const survey = async (n: number) => {
    const panel = await openPanel(n)
    const rows = panel.getByRole('listitem')
    const items = await rows.evaluateAll((els) =>
      els.map((el) => {
        const dot = el.querySelector('[role=img]')?.getAttribute('aria-label') ?? ''
        const text = (el.textContent ?? '').replace(/\d+\s*(ms|s|min)/g, '')
        return `${dot}|${text.replace(/\s+/g, ' ').trim()}`
      }),
    )
    // Fil de l'agent de fond : nombre d'éléments dans le détail.
    await rows.filter({ hasText: 'Boucle ticks' }).getByRole('button').first().click()
    await expect(panel.getByText('Fil de l’agent')).toBeVisible()
    const thread = await panel.locator('section').count()
    await panel.getByRole('button', { name: 'Retour à la liste des agents' }).click()
    return { items, thread }
  }

  // 1. Nouvelle session et prompt : un agent de fond + un agent court au premier plan.
  await win.getByRole('button', { name: 'Nouvelle session' }).click()
  await win.getByRole('option', { name: 'Autre dossier…' }).click()
  await expect(
    win.getByRole('main', { name: 'Conversation' }).getByRole('heading', { name: 'Nouvelle session' }),
  ).toBeVisible()
  await send(
    `Lance DEUX agents avec l'outil Agent, dans le même message. 1) subagent_type general-purpose, model haiku, run_in_background true, description « Boucle ticks », qui exécute avec Bash exactement : ${loop(ticks())} 2) subagent_type general-purpose, model haiku, run_in_background false (explicite), description « Agent court », qui exécute avec Bash exactement : echo court. Ensuite réponds seulement FIN.`,
  )
  const loopCard = card('Boucle ticks')
  await expect(loopCard.getByText('En cours').first()).toBeVisible({ timeout: 90_000 })
  await expect(strip.getByText('Boucle ticks')).toBeVisible()
  await expect(card('Agent court').getByText('Terminé').first()).toBeVisible({ timeout: 90_000 })
  await expect.poll(() => lines(ticks()), { timeout: 60_000 }).toBeGreaterThan(1)

  // Le chrono avance.
  const chrono = () =>
    strip
      .getByText(/^\d+\s*(s|min)/)
      .first()
      .textContent()
  const c1 = await chrono()
  await pause(3500)
  const c2 = await chrono()
  expect(c2).not.toBe(c1)
  await shot('phase5-reel-01-en-cours')

  // Panneau : les deux agents.
  const before = await survey(2)
  expect(before.items).toHaveLength(2)
  expect(before.items.some((t) => t.includes('Boucle ticks') && t.startsWith('En cours'))).toBe(true)
  expect(before.items.some((t) => t.includes('Agent court'))).toBe(true)
  console.log('RELEVE avant reload', JSON.stringify(before))

  // 2. Rechargement de la fenêtre en plein run.
  await win.reload()
  await win.waitForLoadState('domcontentloaded')
  const t0 = Date.now()
  await expect(strip.getByText('Boucle ticks')).toBeVisible({ timeout: 30_000 })
  await expect(loopCard.getByText('En cours').first()).toBeVisible({ timeout: 30_000 })
  console.log(`RELOAD: bandeau + carte « En cours » après ${Date.now() - t0} ms`)
  const after = await survey(2)
  console.log('RELEVE après reload', JSON.stringify(after))
  expect(after.items).toEqual(before.items)
  expect(after.thread).toBeGreaterThanOrEqual(before.thread)
  await shot('phase5-reel-02-apres-reload')

  // 3. Arrêter depuis la carte : « Arrêté » en moins de 3 s, bandeau vide, ticks figés, plus de processus.
  const stopAt = Date.now()
  await loopCard.getByRole('button', { name: 'Arrêter', exact: true }).click()
  await expect(loopCard.getByText('Arrêté').first()).toBeVisible({ timeout: 3000 })
  const stopMs = Date.now() - stopAt
  console.log(`ARRET: « Arrêté » après ${stopMs} ms`)
  await expect(strip).toHaveCount(0, { timeout: 3000 })
  await shot('phase5-reel-03-arrete')
  await pause(6500)
  const frozen = lines(ticks())
  await pause(3000)
  expect(lines(ticks())).toBe(frozen)
  expect(await alive(ticks())).toBe(0)
  console.log(`TICKS figés à ${frozen}, processus restants : 0`)

  // 4. Second agent de fond, puis app.close() en plein run.
  await send(
    `Lance UN agent avec l'outil Agent : subagent_type general-purpose, model haiku, run_in_background true, description « Boucle deux », qui exécute avec Bash exactement : ${loop(ticks2())} Ensuite réponds seulement FIN.`,
  )
  await expect(card('Boucle deux').getByText('En cours').first()).toBeVisible({ timeout: 90_000 })
  await expect.poll(() => lines(ticks2()), { timeout: 60_000 }).toBeGreaterThan(0)
  await app.close()

  // 5. Relance sur le même dossier de configuration : la carte dit « Interrompu ».
  await launch()
  await win
    .getByRole('navigation', { name: 'Liste des sessions' })
    .getByRole('button', { name: /wally-e2e-agents-project-/ })
    .first()
    .click()
  const interrupted = Date.now()
  await expect(card('Boucle deux').getByText('Interrompu').first()).toBeVisible({ timeout: 60_000 })
  console.log(`INTERROMPU après relance : ${Date.now() - interrupted} ms`)
  await shot('phase5-reel-04-interrompu')
  await pause(6500)
  const frozen2 = lines(ticks2())
  await pause(2000)
  console.log(`ticks2 après close : ${frozen2} → ${lines(ticks2())}, processus ${await alive(ticks2())}`)
})

test('agent au premier plan : Arrêter depuis sa carte', async () => {
  // Fenêtre neuve (le test précédent a fermé l'app) : même dossier de configuration, nouvelle session.
  await app.close().catch(() => {})
  await setup()
  const fg = join(project, 'ticks-fg')
  const input = win.getByRole('combobox', { name: 'Message pour Claude' })
  const card = win
    .getByRole('main', { name: 'Conversation' })
    .locator('article section', { hasText: 'Boucle premier plan' })
    .last()

  await win.getByRole('button', { name: 'Nouvelle session' }).click()
  await win.getByRole('option', { name: 'Autre dossier…' }).click()
  await expect(
    win.getByRole('main', { name: 'Conversation' }).getByRole('heading', { name: 'Nouvelle session' }),
  ).toBeVisible()
  await input.fill(
    `Lance UN agent avec l'outil Agent : subagent_type general-purpose, model haiku, run_in_background false (explicite, au premier plan), description « Boucle premier plan », qui exécute avec Bash exactement : ${loop(fg)} Ensuite réponds seulement FIN.`,
  )
  await input.press('Enter')
  await expect(card.getByText('En cours').first()).toBeVisible({ timeout: 90_000 })
  await expect.poll(() => lines(fg), { timeout: 60_000 }).toBeGreaterThanOrEqual(3)
  await shot('phase6-reel-fg-01-en-cours')

  const stopAt = Date.now()
  await card.getByRole('button', { name: 'Arrêter', exact: true }).click()
  await expect(card.getByText('Arrêté').first()).toBeVisible({ timeout: 3000 })
  console.log(`ARRET premier plan : « Arrêté » après ${Date.now() - stopAt} ms`)
  await shot('phase6-reel-fg-02-arrete')

  // Le tour principal se termine : plus d'indicateur d'activité (bouton Arrêter de la barre) ou réponse finale.
  const turnStart = Date.now()
  await expect(win.getByRole('button', { name: /Arrêter \(Échap\)/ }).first()).toBeHidden({
    timeout: 60_000,
  })
  console.log(`TOUR principal terminé ${Date.now() - turnStart} ms après l'arrêt de la carte`)
  await shot('phase6-reel-fg-03-tour-fini')

  await pause(6500)
  const frozen = lines(fg)
  await pause(3000)
  expect(lines(fg)).toBe(frozen)
  expect(await alive(fg)).toBe(0)
  console.log(`TICKS premier plan figés à ${frozen}, processus restants : 0`)
})
