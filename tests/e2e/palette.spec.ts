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
import { basename, join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test'
import { FIXTURE_CWD, FIXTURE_FOLDER, FIXTURE_HOME, FIXTURE_TITLES } from '../fixtures/sessions'
import { isolatedEnv, removeDir } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'

let app: ElectronApplication
let home: string
let project: string
/** Presse-papier de Noah, rendu après le test d'export. */
let savedClipboard: string | undefined

/** Remplace le dossier des sessions de fixture par `project`, dans les fichiers de session. */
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

test.beforeEach(async () => {
  project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-palette-')))
  mkdirSync(join(project, 'src'))
  writeFileSync(join(project, 'src', 'palette-cible.ts'), 'export const cible = 1\n')
  home = mkdtempSync(join(tmpdir(), 'wally-e2e-palette-home-'))
  cpSync(FIXTURE_HOME, home, { recursive: true })
  retarget(home)
  renameSync(
    join(home, 'projects', FIXTURE_FOLDER),
    join(home, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-')),
  )
  app = await electron.launch({ args: ['.'], env: isolatedEnv({ CLAUDE_CONFIG_DIR: home }) })
})

test.afterEach(async () => {
  if (savedClipboard !== undefined)
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), savedClipboard)
  savedClipboard = undefined
  await app.close()
  removeDir(home)
  removeDir(project)
})

test('palette ⌘K : action, session (titre puis contenu), fichier ; Réglages ; notification cliquée', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 900 })
  const list = win.getByRole('navigation', { name: 'Liste des sessions' })
  await list.getByText(FIXTURE_TITLES.agentsMulti).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.agentsMulti)

  const palette = win.getByRole('dialog', { name: 'Palette de commandes' })
  const input = palette.getByRole('combobox')
  mkdirSync(SCREENSHOTS, { recursive: true })

  // ⌘K ouvre la palette, avec les actions courantes ; Échap la ferme.
  await win.keyboard.press('Meta+k')
  await expect(palette).toBeVisible()
  await expect(input).toBeFocused()
  await expect(palette.getByRole('option', { name: 'Nouvelle session ⌘N' })).toBeVisible()
  await win.screenshot({ path: `${SCREENSHOTS}/phase6-palette.png` })
  await win.keyboard.press('Escape')
  await expect(palette).toBeHidden()

  // Une action : masquer la barre des sessions.
  await win.keyboard.press('Meta+k')
  await input.fill('masquer la barre')
  await palette.getByRole('option', { name: /barre des sessions/ }).click()
  await expect(palette).toBeHidden()
  await expect(win.getByRole('complementary', { name: 'Sessions' })).toHaveCount(0)

  // Une session par son titre (la barre est masquée : la palette la sélectionne seule).
  await win.keyboard.press('Meta+k')
  await input.fill(FIXTURE_TITLES.tools)
  await expect(palette.getByRole('option', { name: new RegExp(FIXTURE_TITLES.tools) })).toBeVisible()
  await win.keyboard.press('Enter')
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.tools)

  // Une session par son contenu : extrait affiché.
  await win.keyboard.press('Meta+k')
  await input.fill('couleur dominante')
  const hit = palette.getByRole('option', { name: new RegExp(FIXTURE_TITLES.tools) })
  await expect(hit).toBeVisible()
  await expect(hit).toContainText(/couleur dominante/i)
  await win.screenshot({ path: `${SCREENSHOTS}/phase6-palette-contenu.png` })
  await win.keyboard.press('Escape')
  await win.keyboard.press('Meta+k')
  await input.fill(FIXTURE_TITLES.agentsMulti)
  await palette.getByRole('option', { name: new RegExp(FIXTURE_TITLES.agentsMulti) }).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.agentsMulti)

  // Un fichier du projet : s'ouvre en onglet.
  await win.keyboard.press('Meta+k')
  await input.fill('palette-cible')
  const file = palette.getByRole('option', { name: /palette-cible\.ts/ })
  await expect(file).toBeVisible()
  await win.screenshot({ path: `${SCREENSHOTS}/phase6-palette-fichier.png` })
  await file.click()
  await expect(win.getByRole('tablist', { name: 'Onglets' }).getByText('palette-cible.ts')).toBeVisible()

  // Réglages : ⌘, puis Échap.
  await win.keyboard.press('Meta+,')
  const settings = win.getByRole('dialog', { name: 'Réglages' })
  await expect(settings).toBeVisible()
  await expect(settings.getByRole('switch', { name: /Notifications du bureau/ })).toBeVisible()
  await expect(settings.getByText('Autorisation de macOS')).toBeVisible()
  await expect(settings.getByTestId('diag-cli')).toBeVisible()
  await win.screenshot({ path: `${SCREENSHOTS}/phase6-reglages.png` })
  await win.keyboard.press('Escape')
  await expect(settings).toBeHidden()

  // Notification cliquée : le main envoie la session à sélectionner ; la barre masquée est révélée.
  await app.evaluate(({ BrowserWindow }, sessionId) => {
    BrowserWindow.getAllWindows()[0]?.webContents.send('wally:select-session', { sessionId })
  }, '6ab96756-bf3e-4116-aa88-c26242051c69')
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.tools)
  await expect(win.getByRole('complementary', { name: 'Sessions' })).toBeVisible()
})

test('renommer par la palette : la demande est consommée, ⌘B deux fois ne rouvre pas le champ ; focus sur le prompt', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 900 })
  await win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(FIXTURE_TITLES.tools).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.tools)

  const palette = win.getByRole('dialog', { name: 'Palette de commandes' })
  await win.keyboard.press('Meta+k')
  await palette.getByRole('combobox').fill('renommer')
  await win.keyboard.press('Enter')
  const rename = win.getByRole('textbox', { name: 'Nouveau titre de la session' })
  await expect(rename).toBeVisible()
  await win.keyboard.press('Escape')
  await expect(rename).toHaveCount(0)

  // La ligne se démonte puis se remonte : la demande déjà consommée ne rouvre rien.
  await win.keyboard.press('Meta+b')
  await expect(win.getByRole('complementary', { name: 'Sessions' })).toHaveCount(0)
  await win.keyboard.press('Meta+b')
  await expect(win.getByRole('complementary', { name: 'Sessions' })).toBeVisible()
  await expect(rename).toHaveCount(0)

  // Choisir une session dans la palette met le focus sur la barre de prompt.
  await win.keyboard.press('Meta+k')
  await palette.getByRole('combobox').fill(FIXTURE_TITLES.agentsMulti)
  await win.keyboard.press('Enter')
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.agentsMulti)
  await expect(win.getByRole('combobox', { name: 'Message pour Claude' })).toBeFocused()
})

test('épingles : ⌘K épingle en tête de la liste, le bouton survolé désépingle, le choix survit au rechargement', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 900 })
  const list = win.getByRole('navigation', { name: 'Liste des sessions' })
  const rows = list.locator('[aria-current], .group')
  await list.getByText(FIXTURE_TITLES.tools).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.tools)

  const palette = win.getByRole('dialog', { name: 'Palette de commandes' })
  await win.keyboard.press('Meta+k')
  await palette.getByRole('combobox').fill('épingler')
  await win.keyboard.press('Enter')
  await expect(win.getByText('ÉPINGLÉES', { exact: true })).toBeVisible()
  await expect(rows.first()).toContainText(FIXTURE_TITLES.tools)
  mkdirSync(SCREENSHOTS, { recursive: true })
  await win.screenshot({ path: `${SCREENSHOTS}/pins-section.png` })

  // Le choix est dans le localStorage : il survit au rechargement de la fenêtre.
  await win.reload()
  await expect(win.getByText('ÉPINGLÉES', { exact: true })).toBeVisible()
  await expect(list.locator('.group').first()).toContainText(FIXTURE_TITLES.tools)

  // Bouton au survol : désépingle.
  const row = list.locator('.group').filter({ hasText: FIXTURE_TITLES.tools })
  await row.hover()
  await row.getByRole('button', { name: /^Désépingler/ }).click()
  await expect(win.getByText('ÉPINGLÉES', { exact: true })).toHaveCount(0)
})

test('export Markdown : ⌘K copie la conversation (sans pensées), le bouton d’en-tête est là', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 900 })
  await win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(FIXTURE_TITLES.tools).click()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.tools)
  await expect(win.getByRole('button', { name: 'Exporter la conversation' })).toBeVisible()

  savedClipboard = await app.evaluate(({ clipboard }) => clipboard.readText())
  await app.evaluate(({ clipboard }) => clipboard.clear())
  const palette = win.getByRole('dialog', { name: 'Palette de commandes' })
  await win.keyboard.press('Meta+k')
  await palette.getByRole('combobox').fill('exporter')
  await expect(palette.getByRole('option', { name: /Exporter la conversation en Markdown/ })).toBeVisible()
  await win.screenshot({ path: `${SCREENSHOTS}/export-palette.png` })
  await palette.getByRole('combobox').fill('copier la conversation')
  await win.keyboard.press('Enter')
  await expect(win.getByText('Conversation copiée')).toBeVisible()

  const markdown = await app.evaluate(({ clipboard }) => clipboard.readText())
  expect(markdown).toContain(`# ${FIXTURE_TITLES.tools}`)
  expect(markdown).toContain('## Vous')
  expect(markdown).toContain('## Claude')
  expect(markdown).toMatch(/^- \*\*\w+\*\*/m)
  expect(markdown).not.toContain("I'm working through the request")

  // Bouton d'en-tête : menu natif (doublure : choisit « Enregistrer »), boîte d'enregistrement (doublure : renvoie un fichier).
  const target = join(project, 'export.md')
  await app.evaluate(({ ipcMain, dialog }, file) => {
    const g = globalThis as { shownMenus?: unknown[]; saveArgs?: unknown[] }
    g.shownMenus = []
    ipcMain.removeHandler('wally:popup-menu')
    ipcMain.handle('wally:popup-menu', (_e, items: { id: string }[]) => {
      g.shownMenus?.push(items)
      return items[0]?.id ?? null
    })
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      g.saveArgs = args
      return { canceled: false, filePath: file }
    }) as typeof dialog.showSaveDialog
  }, target)
  await win.getByRole('button', { name: 'Exporter la conversation' }).click()
  await expect(win.getByText('Conversation exportée')).toBeVisible()
  const seen = await app.evaluate(() => {
    const g = globalThis as { shownMenus?: unknown[]; saveArgs?: { defaultPath?: string }[] }
    return { menus: g.shownMenus, options: g.saveArgs?.at(-1) }
  })
  expect(seen.menus).toEqual([
    [
      { id: 'save', label: 'Enregistrer en Markdown…' },
      { id: 'html', label: 'Enregistrer en HTML…' },
      { id: 'json', label: 'Enregistrer en JSON…' },
      { id: 'copy', label: 'Copier en Markdown' },
    ],
  ])
  // <8 premiers caractères de l'id>-<dossier>.md : la session « tools » de la fixture.
  expect(basename(seen.options?.defaultPath ?? '')).toMatch(/^6ab96756-[\w.-]+\.md$/)
  const file = readFileSync(target, 'utf8')
  expect(file).toContain(`# ${FIXTURE_TITLES.tools}`)
  expect(file).toContain('## Claude')
})

test('renommer : double-clic sur le titre (liste et en-tête), menu clic droit pour chaque action', async () => {
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1400, height: 900 })
  mkdirSync(SCREENSHOTS, { recursive: true })
  const list = win.getByRole('navigation', { name: 'Liste des sessions' })
  const row = (title: string) => list.locator('.group').filter({ hasText: title })

  // Double-clic dans la liste : ouvre la session une fois, champ d'édition, Entrée renomme.
  await row(FIXTURE_TITLES.tools).getByText(FIXTURE_TITLES.tools).dblclick()
  await expect(win.getByRole('heading', { level: 1 })).toHaveText(FIXTURE_TITLES.tools)
  const field = list.getByRole('textbox', { name: 'Nouveau titre de la session' })
  await expect(field).toBeFocused()
  await field.fill('Titre double-clic liste')
  await win.keyboard.press('Enter')
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Titre double-clic liste')
  await expect(row('Titre double-clic liste')).toBeVisible()

  // Double-clic dans l'en-tête.
  await win.getByRole('heading', { level: 1 }).dblclick()
  const headField = win.getByRole('main').getByRole('textbox', { name: 'Nouveau titre de la session' })
  await expect(headField).toBeFocused()
  await headField.fill('Titre double-clic en-tête')
  await win.keyboard.press('Enter')
  await expect(win.getByRole('heading', { level: 1 })).toHaveText('Titre double-clic en-tête')
  await expect(row('Titre double-clic en-tête')).toBeVisible()

  // Menu natif : doublure qui note les items reçus et renvoie le choix réglé avant chaque clic droit.
  await app.evaluate(({ ipcMain }) => {
    const g = globalThis as { shownMenus?: unknown[]; nextChoice?: string | null }
    g.shownMenus = []
    ipcMain.removeHandler('wally:popup-menu')
    ipcMain.handle('wally:popup-menu', (_e, items: unknown[]) => {
      g.shownMenus?.push(items)
      return g.nextChoice ?? null
    })
  })
  const rightClick = async (title: string, choice: string | null) => {
    await app.evaluate((_, c) => {
      ;(globalThis as { nextChoice?: string | null }).nextChoice = c
    }, choice)
    await row(title).click({ button: 'right' })
  }
  const lastMenu = () =>
    app.evaluate(() => {
      const shown = (globalThis as { shownMenus?: unknown[] }).shownMenus ?? []
      return shown[shown.length - 1]
    })
  const base = [
    { id: 'rename', label: 'Renommer' },
    { id: 'pin', label: 'Épingler' },
    { id: 'archive', label: 'Archiver' },
  ]

  // Aucun choix (menu fermé) : rien ne change.
  await rightClick('Titre double-clic en-tête', null)
  await expect.poll(lastMenu).toEqual(base)
  await expect(list.getByRole('textbox')).toHaveCount(0)
  await expect(win.getByText('ÉPINGLÉES', { exact: true })).toHaveCount(0)

  // Renommer.
  await rightClick('Titre double-clic en-tête', 'rename')
  const menuField = list.getByRole('textbox', { name: 'Nouveau titre de la session' })
  await expect(menuField).toBeFocused()
  await menuField.fill('Titre par le menu')
  await win.keyboard.press('Enter')
  await expect(row('Titre par le menu')).toBeVisible()

  // Épingler, puis Désépingler (libellé inversé).
  await rightClick('Titre par le menu', 'pin')
  await expect(win.getByText('ÉPINGLÉES', { exact: true })).toBeVisible()
  await rightClick('Titre par le menu', 'pin')
  await expect.poll(lastMenu).toEqual([base[0], { id: 'pin', label: 'Désépingler' }, base[2]])
  await expect(win.getByText('ÉPINGLÉES', { exact: true })).toHaveCount(0)

  // Archiver, puis Désarchiver depuis la vue Archivées.
  await rightClick('Titre par le menu', 'archive')
  await expect(row('Titre par le menu')).toHaveCount(0)
  await win.getByRole('button', { name: /^Archivées/ }).click()
  await rightClick('Titre par le menu', 'archive')
  await expect.poll(lastMenu).toEqual([base[0], base[1], { id: 'archive', label: 'Désarchiver' }])
  await expect(row('Titre par le menu')).toHaveCount(0)

  // Capture : le champ de renommage de l'en-tête (un menu natif ne se capture pas).
  await win.getByRole('button', { name: /^Archivées/ }).click()
  await win.getByRole('heading', { level: 1 }).dblclick()
  await expect(
    win.getByRole('main').getByRole('textbox', { name: 'Nouveau titre de la session' }),
  ).toBeFocused()
  await win.screenshot({ path: `${SCREENSHOTS}/rename-header.png` })
})
