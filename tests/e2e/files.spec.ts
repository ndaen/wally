import { execFileSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test'
import { FIXTURE_CWD, FIXTURE_FOLDER, FIXTURE_HOME, FIXTURE_TITLES } from '../fixtures/sessions'
import { isolatedEnv, removeDir } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'

let app: ElectronApplication
let home: string
let project: string

/** Remplace le dossier des sessions de fixture par `project`, dans tous les fichiers et dans le nom du dossier projet. */
function retarget(dir: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) retarget(path)
    else if (/\.(jsonl|json)$/.test(name)) {
      const text = readFileSync(path, 'utf8')
      if (text.includes(FIXTURE_CWD)) writeFileSync(path, text.replaceAll(FIXTURE_CWD, project))
    }
  }
}

/** Un PDF minimal valide d'une page (offsets de la table xref calculés). */
function minimalPdf(text: string): Buffer {
  const stream = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = pdf.length
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const at of offsets) pdf += `${String(at).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

/** PNG de 2×1 pixels. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR42mP8z8DwnwEIGGEMAEgEBP8cBHsAAAAASUVORK5CYII=',
  'base64',
)

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
    cwd: project,
  })

test.beforeEach(async () => {
  // Un vrai petit dépôt : un fichier modifié, un non suivi, un Markdown.
  // Chemin réel (`/private/var/…`) : le SDK range les sessions sous le nom du chemin réel du projet.
  project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-project-')))
  mkdirSync(join(project, 'src'))
  // Le motif des README de Noah : logo centré en HTML, image relative avec une largeur.
  writeFileSync(
    join(project, 'README.md'),
    '<p align="center"><img src="docs/logo.png" alt="Logo HTML" width="64"></p>\n\n# Projet témoin\n\nUn paragraphe **en gras**.\n',
  )
  // Fichiers sur une ligne, à reformater : JSON (natif) et JS minifié (Prettier, dans un worker).
  writeFileSync(join(project, 'donnees.json'), '{"nom":"témoin","liste":[1,2,3],"objet":{"cle":"valeur"}}')
  writeFileSync(
    join(project, 'mini.js'),
    'function somme(a,b){return a+b}const total=somme(1,2);console.log(total)\n',
  )
  writeFileSync(join(project, 'src', 'index.ts'), 'export const valeur = 1\n')
  writeFileSync(join(project, 'notes.txt'), 'Note rapide pour l’aperçu.\n')
  mkdirSync(join(project, 'docs'))
  writeFileSync(join(project, 'docs', 'logo.png'), PNG)
  writeFileSync(join(project, 'docs', 'guide.md'), '# Guide\n\n![Logo du projet](./logo.png)\n')
  writeFileSync(join(project, 'docs', 'fiche.pdf'), minimalPdf('Fiche PDF'))
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-q', '-m', 'initial')
  writeFileSync(join(project, 'src', 'index.ts'), 'export const valeur = 2\nexport const ajout = true\n')
  writeFileSync(join(project, 'nouveau.ts'), 'export {}\n')

  home = mkdtempSync(join(tmpdir(), 'wally-e2e-'))
  cpSync(FIXTURE_HOME, home, { recursive: true })
  retarget(home)
  renameSync(
    join(home, 'projects', FIXTURE_FOLDER),
    join(home, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-')),
  )

  app = await electron.launch({
    args: ['.'],
    env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }, { trusted: [project] }),
  })
})

test.afterEach(async () => {
  await app.close()
  removeDir(home)
  removeDir(project)
})

test('fichiers : arborescence, onglets, aperçu rapide, changements Git et suivi en direct', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(FIXTURE_TITLES.agents).click()

  const panel = win.getByRole('complementary', { name: 'Fichiers' })
  const tree = panel.getByRole('tree', { name: 'Arborescence du projet' })
  await expect(tree.getByRole('treeitem', { name: /README\.md/ })).toBeVisible()
  await expect(tree.getByRole('treeitem', { name: /^src/ })).toBeVisible()

  // Changements Git : le fichier modifié et le non suivi, la branche en pied de colonne.
  const changes = panel.getByRole('region', { name: 'Changements' })
  await expect(changes.getByRole('button', { name: /index\.ts/ })).toBeVisible()
  await expect(changes.getByRole('button', { name: /nouveau\.ts/ })).toBeVisible()
  await expect(panel.getByText('main', { exact: true })).toBeVisible()

  // Clic sur un fichier : un onglet, le Markdown rendu.
  await tree.getByRole('treeitem', { name: /README\.md/ }).click()
  const tabs = win.getByRole('tablist', { name: 'Onglets' })
  await expect(tabs.getByRole('tab', { name: /README\.md/ })).toHaveAttribute('aria-selected', 'true')
  const main = win.getByRole('main', { name: 'Conversation' })
  await expect(main.getByRole('heading', { name: 'Projet témoin' })).toBeVisible()
  // Le HTML du README est rendu : le logo relatif s'affiche à la largeur demandée.
  const htmlLogo = main.getByRole('img', { name: 'Logo HTML' })
  await expect(htmlLogo).toBeVisible()
  await expect.poll(() => htmlLogo.evaluate((img) => (img as { naturalWidth: number }).naturalWidth)).toBe(2)
  expect((await htmlLogo.boundingBox())?.width).toBe(64)

  // « Formater » : le JSON sur une ligne s'affiche indenté, le JS minifié passe par Prettier.
  await tree.getByRole('treeitem', { name: /donnees\.json/ }).click()
  const format = main.getByRole('button', { name: /Formater/ })
  await format.click()
  await expect(format).toHaveAttribute('aria-pressed', 'true')
  await expect(main.getByText('"liste": [')).toBeVisible()
  await tree.getByRole('treeitem', { name: /mini\.js/ }).click()
  const formatJs = main
    .getByRole('tabpanel')
    .filter({ hasText: 'mini.js' })
    .getByRole('button', { name: /Formater/ })
  await formatJs.click()
  await expect(formatJs).toHaveAttribute('aria-pressed', 'true', { timeout: 10000 })
  await expect(main.getByText('return a + b')).toBeVisible()
  await win.screenshot({ path: `${SCREENSHOTS}/phase3-e2e-formater.png` })

  // Un changement Git s'ouvre en mode « Changements ».
  await changes.getByRole('button', { name: /index\.ts/ }).click()
  await expect(tabs.getByRole('tab', { name: /index\.ts/ })).toHaveAttribute('aria-selected', 'true')
  await expect(main.getByText('export const ajout = true')).toBeVisible()

  // ⌥-clic : aperçu rapide, sans onglet ; Échap le ferme.
  await tree.getByRole('treeitem', { name: /notes\.txt/ }).click({ modifiers: ['Alt'] })
  const dialog = win.getByRole('dialog', { name: 'Aperçu rapide' })
  await expect(dialog.getByText('Note rapide pour l’aperçu.')).toBeVisible()
  mkdirSync(SCREENSHOTS, { recursive: true })
  await win.screenshot({ path: `${SCREENSHOTS}/phase3-e2e-quicklook.png` })
  await win.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(tabs.getByRole('tab', { name: /notes\.txt/ })).toHaveCount(0)

  // ⌘P : recherche de fichier.
  await win.keyboard.press('Meta+KeyP')
  await expect(panel.getByRole('searchbox', { name: 'Rechercher un fichier' })).toBeFocused()
  await win.keyboard.type('nouv')
  await expect(panel.getByRole('option', { name: /nouveau\.ts/ })).toBeVisible()
  await win.keyboard.press('Escape')

  // Suivi en direct : un fichier créé apparaît dans l'arborescence.
  writeFileSync(join(project, 'ajout-en-direct.md'), '# Ajouté\n')
  await expect(tree.getByRole('treeitem', { name: /ajout-en-direct\.md/ })).toBeVisible({ timeout: 5000 })

  await win.screenshot({ path: `${SCREENSHOTS}/phase3-e2e-files.png` })

  // Images et PDF passent par le protocole `wally-file:` : l'image d'un Markdown se charge, le PDF aussi.
  await tree.getByRole('treeitem', { name: /^docs/ }).click()
  await tree.getByRole('treeitem', { name: /guide\.md/ }).click()
  const logo = main.getByRole('img', { name: 'Logo du projet' })
  await expect(logo).toBeVisible()
  await expect.poll(() => logo.evaluate((img) => (img as { naturalWidth: number }).naturalWidth)).toBe(2)
  await tree.getByRole('treeitem', { name: /fiche\.pdf/ }).click()
  const pdf = main.locator('iframe[src^="wally-file:"]')
  await expect(pdf).toBeVisible()
  // Le lecteur PDF de Chromium tourne dans son propre cadre (illisible d'ici) : on vérifie ce que sert
  // le protocole, puis la capture montre le rendu.
  const src = (await pdf.getAttribute('src')) ?? ''
  const served = await app.evaluate(async ({ net }, url) => {
    const r = await net.fetch(url)
    return `${r.status} ${r.headers.get('content-type')}`
  }, src)
  expect(served).toBe('200 application/pdf')
  // La capture de Playwright (CDP) ne voit pas le cadre du lecteur PDF : capture native de la fenêtre.
  await win.waitForTimeout(2000)
  const capture = await app.evaluate(async ({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows()
    return window ? (await window.webContents.capturePage()).toPNG().toString('base64') : ''
  })
  writeFileSync(`${SCREENSHOTS}/phase3-e2e-pdf.png`, Buffer.from(capture, 'base64'))

  // ⌘W ferme l'onglet actif, puis son voisin de gauche prend le relais. Onglets ouverts, dans
  // l'ordre (chacun s'ouvre après l'actif) : README, donnees.json, mini.js, index.ts, guide.md, fiche.pdf.
  await win.keyboard.press('Meta+KeyW')
  await win.keyboard.press('Meta+KeyW')
  await win.keyboard.press('Meta+KeyW')
  for (const closed of [/fiche\.pdf/, /guide\.md/, /index\.ts/])
    await expect(tabs.getByRole('tab', { name: closed })).toHaveCount(0)
  await expect(tabs.getByRole('tab', { name: /mini\.js/ })).toHaveAttribute('aria-selected', 'true')
  await expect(tabs.getByRole('tab', { name: 'Chat' })).toBeVisible()
})

test('commandes : copier et « ! » depuis un Markdown ouvert, sans rien exécuter', async () => {
  writeFileSync(
    join(project, 'commandes.md'),
    '# Commandes\n\nLancer : `npm run dev`\n\n```bash\n$ npm install\n$ npm test\n```\n',
  )
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(FIXTURE_TITLES.agents).click()
  const tree = win
    .getByRole('complementary', { name: 'Fichiers' })
    .getByRole('tree', { name: 'Arborescence du projet' })
  await tree.getByRole('treeitem', { name: /commandes\.md/ }).click({ timeout: 10000 })
  const main = win.getByRole('main', { name: 'Conversation' })
  const command = main.locator('code', { hasText: 'npm run dev' })
  await expect(command).toBeVisible()

  // Copier : le presse-papier reçoit la commande.
  await command.hover()
  await main.getByRole('button', { name: 'Copier la commande' }).click()
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('npm run dev')

  // « ! » depuis le fichier : retour sur le chat, la barre contient `!npm run dev`, rien n'est exécuté (aucune commande en cours).
  const bar = win.getByRole('combobox', { name: 'Message pour Claude' })
  await command.hover()
  await main.getByRole('button', { name: /Pré-remplir la barre/ }).click()
  await expect(bar).toHaveValue('!npm run dev')
  await expect(bar).toBeFocused()

  // Un brouillon n'est jamais écrasé (on revient sur le fichier : le « ! » ramène sur le chat).
  await bar.fill('mon brouillon')
  await win
    .getByRole('tablist', { name: 'Onglets' })
    .getByRole('tab', { name: /commandes\.md/ })
    .click()
  await command.hover()
  await main.getByRole('button', { name: /Pré-remplir la barre/ }).click()
  await expect(bar).toHaveValue('mon brouillon')
  await expect(win.getByText(/contient déjà un brouillon/)).toBeVisible()

  // Bloc multi-ligne : pas de « ! » (le seul « ! » du fichier est celui du code en ligne).
  await win
    .getByRole('tablist', { name: 'Onglets' })
    .getByRole('tab', { name: /commandes\.md/ })
    .click()
  await expect(main.locator('pre')).toBeVisible()
  await expect(main.getByRole('button', { name: /Pré-remplir la barre/ })).toHaveCount(1)
  mkdirSync(SCREENSHOTS, { recursive: true })
  await win.screenshot({ path: `${SCREENSHOTS}/b3-e2e-commandes.png` })
})
