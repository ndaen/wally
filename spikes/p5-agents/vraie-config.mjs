// Preuve manuelle phase 5 : vraie config (sans CLAUDE_CONFIG_DIR). Lancer via spikes/clean-env.sh.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from '@playwright/test'

const SHOTS = '.claude/screenshots/playwright'
mkdirSync(SHOTS, { recursive: true })
const project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-vraie-')))
const ticks = join(project, 'ticks')
const lines = () => { try { return readFileSync(ticks, 'utf8').split('\n').filter(Boolean).length } catch { return 0 } }
const pg = (f) => { try { return execFileSync('pgrep', ['-f', f]).toString().trim().split('\n').length } catch { return 0 } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await electron.launch({ args: ['.'], env: { ...process.env } })
const win = await app.firstWindow()
await win.setViewportSize({ width: 1500, height: 950 })
await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }) }, project)
const saved = await win.evaluate(() => { const s = {}; for (const k of Object.keys(localStorage)) if (k.startsWith('wally.')) s[k] = localStorage.getItem(k); localStorage.setItem('wally.model', 'haiku'); return s })
await win.reload()
const out = (...a) => console.log(...a)
try {
  await win.getByRole('button', { name: 'Nouvelle session' }).click()
  await win.getByRole('option', { name: 'Autre dossier…' }).click()
  const input = win.getByRole('combobox', { name: 'Message pour Claude' })
  await input.fill(`Utilise l'outil Agent. Dans UN seul message lance 3 agents (subagent_type general-purpose, model haiku) : A « Agent alpha » run_in_background false : exécute Bash echo a. B « Agent beta » run_in_background false : il lance lui-même un agent de niveau 2 (description « Agent beta2 », Bash echo b) et attend. C « Boucle ticks » run_in_background true : exécute Bash exactement : for i in $(seq 1 40); do date >> ${ticks}; sleep 1; done. Puis réponds seulement FIN.`)
  await input.press('Enter')
  const strip = win.getByRole('region', { name: 'Tâches de fond' })
  const card = (d) => win.getByRole('main', { name: 'Conversation' }).locator('article section', { hasText: d }).last()
  const t0 = Date.now()
  let stripSeen = false
  while (Date.now() - t0 < 150000) {
    for (const b of await win.getByRole('button', { name: /^Autoriser/ }).all()) await b.click({ timeout: 1000 }).catch(() => {})
    if (await strip.count()) { stripSeen = true; if (await card('Agent beta2').count()) break }
    await sleep(1000)
  }
  await sleep(3000)
  out('bandeau vu', stripSeen, 'cartes', await card('Agent alpha').count(), await card('Agent beta').count(), await card('Agent beta2').count(), await card('Boucle ticks').count())
  const texts = async () => [await card('Agent alpha').innerText().catch(() => ''), await card('Boucle ticks').innerText().catch(() => '')].map((t) => t.replace(/\s+/g, ' ').slice(0, 130))
  out('avant', await texts())
  await win.screenshot({ path: `${SHOTS}/phase5-vraie-config-01-direct.png` })
  await win.getByRole('tab', { name: /Agents \(/ }).click()
  const rows = async () => (await win.getByRole('complementary', { name: 'Agents' }).getByRole('listitem').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '))
  out('panneau', await rows())
  await win.screenshot({ path: `${SHOTS}/phase5-vraie-config-02-panneau.png` })
  await win.reload()
  await strip.waitFor({ timeout: 20000 }).catch(() => out('BANDEAU ABSENT après reload'))
  await win.getByRole('tab', { name: /Agents \(/ }).click()
  out('après reload', await texts(), await rows(), 'bandeau', await strip.count())
  await win.screenshot({ path: `${SHOTS}/phase5-vraie-config-03-reload.png` })
  const s0 = Date.now()
  await strip.getByRole('button', { name: /^Arrêter : / }).first().click()
  await card('Boucle ticks').getByText('Arrêté').first().waitFor({ timeout: 5000 })
  out('Arrêté après ms', Date.now() - s0, 'bandeau', await strip.count())
  await win.screenshot({ path: `${SHOTS}/phase5-vraie-config-04-arrete.png` })
  await sleep(6500); const f = lines(); await sleep(3000)
  out('ticks', f, '->', lines(), 'processus', pg(ticks))
} catch (e) { out('ECHEC', e.message.split('\n')[0]); await win.screenshot({ path: `${SHOTS}/phase5-vraie-config-echec.png` }).catch(() => {}) }
await win.evaluate((s) => { for (const k of Object.keys(localStorage)) if (k.startsWith('wally.')) localStorage.removeItem(k); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v) }, saved).catch(() => {})
await app.close()
try { execFileSync('pkill', ['-f', project]) } catch {}
out('PROJECT', project)
