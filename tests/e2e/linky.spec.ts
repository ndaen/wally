import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, type Page, test } from '@playwright/test'
import {
  FIXTURE_CWD,
  FIXTURE_FOLDER,
  FIXTURE_HOME,
  FIXTURE_SESSIONS,
  FIXTURE_TITLES,
} from '../fixtures/sessions'
import { isolatedEnv, removeDir } from './isolated'

const SCREENSHOTS = '.claude/screenshots/playwright'

let app: ElectronApplication | undefined
let home: string
let project: string
let fake: string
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

/**
 * Un faux `linky` qui suit le contrat `--json` : deux domaines, `ls` rend la dernière page publiée,
 * `push` la met à jour, `rm` vide la liste (ou échoue si `$dir/rm-fails` existe). Chaque appel est
 * noté dans `calls` (arguments séparés par des tabulations).
 */
function fakeLinky(dir: string): string {
  const cli = join(dir, 'linky')
  writeFileSync(
    cli,
    `#!/bin/bash
dir='${dir}'
{ printf '%s\\t' "$@"; echo; } >> "$dir/calls"
case "$1" in
  domain) echo '[{"domain": "ndaen.test", "default": true}, {"domain": "autre.test", "default": false}]' ;;
  ls) cat "$dir/pages.json" 2>/dev/null || echo '[]' ;;
  push) printf '{"key": "%s", "url": "https://%s.ndaen.test", "sent": 1, "removed": 0, "unchanged": 2}\\n' "$2" "$2" ;;
  rm)
    if [ -f "$dir/rm-fails" ]; then echo 'Suppression refusée (500) : erreur interne' >&2; exit 1; fi
    echo '[]' > "$dir/pages.json"
    printf '{"key": "%s"}\\n' "$2" ;;
  *)
    [ -f "$dir/slow" ] && sleep 2 # envoi qui dure : la modal doit tenir
    target="$1"; domain=ndaen.test; expires=null; password=null; protected=false; folder=''; prev=''
    for arg in "$@"; do
      case "$prev" in
        --on) domain="$arg" ;;
        --for) case "$arg" in 1h) s=3600 ;; 24h) s=86400 ;; *) s=604800 ;; esac; expires=$(( $(date +%s) + s )) ;;
      esac
      case "$arg" in --lock) password='"mdp-genere-42"'; protected=true ;; --folder) folder=1 ;; esac
      prev="$arg"
    done
    warnings='[]'
    if [ -f "$target" ] && [ -z "$folder" ]; then warnings='["rapport.html utilise 1 fichier voisin non publié (style.css)."]'; fi
    url="https://a1b2c3d4.$domain"
    printf '[{"key": "a1b2c3d4", "url": "%s", "domain": "%s", "target": "%s", "protected": %s, "expiresAt": %s, "views": 3, "online": true}]\\n' \\
      "$url" "$domain" "$target" "$protected" "$expires" > "$dir/pages.json"
    printf '{"key": "a1b2c3d4", "url": "%s", "domain": "%s", "target": "%s", "files": 1, "expiresAt": %s, "password": %s, "warnings": %s}\\n' \\
      "$url" "$domain" "$target" "$expires" "$password" "$warnings" ;;
esac
`,
  )
  chmodSync(cli, 0o755)
  return cli
}

/** Les appels reçus par le faux `linky`, un tableau d'arguments par appel. */
const calls = (): string[][] => {
  try {
    return readFileSync(join(fake, 'calls'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t').slice(0, -1))
  } catch {
    return []
  }
}

const BROWSER_ITEM = { id: 'browser', label: 'Ouvrir dans le navigateur' }
const LINKY_ITEM = { id: 'linky', label: 'Publier avec Linky…' }

/** Les menus contextuels natifs ne se pilotent pas : `popupMenu` note sa demande et choisit `pick`, s'il y est. */
async function stubPopupMenu(
  electronApp: ElectronApplication,
  pick = 'linky',
): Promise<() => Promise<unknown[]>> {
  await electronApp.evaluate(({ ipcMain }, id) => {
    const shown: unknown[] = []
    ;(globalThis as { shownMenus?: unknown[] }).shownMenus = shown
    ipcMain.removeHandler('wally:popup-menu')
    ipcMain.handle('wally:popup-menu', (_event, items: { id: string }[]) => {
      shown.push(items)
      return items.some((item) => item.id === id) ? id : null
    })
  }, pick)
  return () => electronApp.evaluate(() => (globalThis as { shownMenus?: unknown[] }).shownMenus ?? [])
}

/** Remplace l'ouverture dans le navigateur : rend les chemins demandés. */
async function stubOpenInBrowser(electronApp: ElectronApplication): Promise<() => Promise<string[]>> {
  await electronApp.evaluate(({ ipcMain }) => {
    const opened: string[] = []
    ;(globalThis as { openedPages?: string[] }).openedPages = opened
    ipcMain.removeHandler('wally:open-in-browser')
    ipcMain.handle('wally:open-in-browser', (_event, path: string) => void opened.push(path))
  })
  return () => electronApp.evaluate(() => (globalThis as { openedPages?: string[] }).openedPages ?? [])
}

/** Ajoute en fin de session un dernier message de Claude, pour avoir des liens de fichier dans le chat. */
function addAssistantMessage(file: string, text: string): void {
  const last = readFileSync(file, 'utf8').trimEnd().split('\n').at(-1) ?? '{}'
  const parentUuid = (JSON.parse(last) as { uuid?: string }).uuid ?? null
  const line = {
    parentUuid,
    isSidechain: false,
    type: 'assistant',
    uuid: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    sessionId: FIXTURE_SESSIONS.agents,
    cwd: project,
    message: { role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text }] },
  }
  writeFileSync(file, `${readFileSync(file, 'utf8').trimEnd()}\n${JSON.stringify(line)}\n`)
}

async function launch(env: Record<string, string>): Promise<Page> {
  app = await electron.launch({ args: ['.'], env: isolatedEnv({ CLAUDE_CONFIG_DIR: home, ...env }) })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await win.getByRole('navigation', { name: 'Liste des sessions' }).getByText(FIXTURE_TITLES.agents).click()
  return win
}

test.beforeEach(() => {
  project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-e2e-linky-')))
  writeFileSync(join(project, 'rapport.html'), '<link rel="stylesheet" href="style.css"><h1>Rapport</h1>\n')
  writeFileSync(join(project, 'style.css'), 'h1 { color: tomato }\n')
  writeFileSync(join(project, 'notes.txt'), 'Pas une page.\n')
  mkdirSync(join(project, 'docs'))
  writeFileSync(join(project, 'docs', 'page.html'), '<h1>Page</h1>\n')
  writeFileSync(join(project, 'docs', 'guide.md'), '[La page](page.html)\n')
  home = mkdtempSync(join(tmpdir(), 'wally-e2e-linky-home-'))
  cpSync(FIXTURE_HOME, home, { recursive: true })
  retarget(home)
  renameSync(
    join(home, 'projects', FIXTURE_FOLDER),
    join(home, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-')),
  )
  fake = mkdtempSync(join(tmpdir(), 'wally-e2e-linky-cli-'))
  addAssistantMessage(
    join(home, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'), `${FIXTURE_SESSIONS.agents}.jsonl`),
    'Le rapport est prêt : `rapport.html`, les notes : `notes.txt`, le guide : `docs/guide.md`.',
  )
})

test.afterEach(async () => {
  if (app) {
    // La copie de l'URL passe par le vrai presse-papier : on rend à Noah ce qu'il contenait.
    if (savedClipboard !== undefined)
      await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), savedClipboard)
    await app.close()
  }
  app = undefined
  savedClipboard = undefined
  for (const dir of [home, project, fake]) removeDir(dir)
})

test('Linky : publier une page depuis la colonne Fichiers, la mettre à jour, publier depuis ⌘K', async () => {
  const win = await launch({ WALLY_LINKY_CLI: fakeLinky(fake) })
  savedClipboard = await app?.evaluate(({ clipboard }) => clipboard.readText())
  const shownMenus = await stubPopupMenu(app as ElectronApplication)
  const tree = win.getByRole('tree', { name: 'Arborescence du projet' })
  const dialog = win.getByRole('dialog', { name: /Publier avec Linky|Page en ligne|Page mise à jour/ })
  const palette = win.getByRole('dialog', { name: 'Palette de commandes' })
  mkdirSync(SCREENSHOTS, { recursive: true })

  // Linky est lu au lancement : ⌘K propose de publier le projet, pas de fichier sans onglet de page HTML.
  await win.keyboard.press('Meta+k')
  await palette.getByRole('combobox').fill('linky')
  await expect(palette.getByRole('option', { name: /Publier le projet avec Linky/ })).toBeVisible()
  await expect(palette.getByRole('option', { name: /Publier le fichier avec Linky/ })).toHaveCount(0)
  await win.keyboard.press('Escape')

  // Un fichier qui n'est pas une page : pas de menu. Une page HTML : « Publier avec Linky… ».
  await tree.getByRole('treeitem', { name: /notes\.txt/ }).click({ button: 'right' })
  await tree.getByRole('treeitem', { name: /rapport\.html/ }).click({ button: 'right' })
  await expect(dialog).toBeVisible()
  expect(await shownMenus()).toEqual([[BROWSER_ITEM, LINKY_ITEM]])
  // Le bouton par défaut a le focus : Entrée publierait.
  await expect(dialog.getByRole('button', { name: 'Publier' })).toBeFocused()

  // Aucune page en ligne pour ce chemin : la section disparaît une fois `ls` lu.
  await expect.poll(() => calls().some((c) => c[0] === 'ls')).toBe(true)
  await expect(dialog.getByRole('region', { name: 'Déjà en ligne' })).toHaveCount(0)
  // Une page seule : « tout le dossier » proposé ; la monopage seulement si le dossier part.
  const monopage = dialog.getByRole('switch', { name: 'Application monopage' })
  await expect(monopage).toHaveCount(0)
  await dialog.getByRole('switch', { name: 'Publier tout le dossier de la page' }).click()
  await expect(monopage).toBeVisible()
  await dialog.getByRole('switch', { name: 'Publier tout le dossier de la page' }).click()
  await expect(monopage).toHaveCount(0)
  await expect(dialog.getByRole('combobox')).toHaveValue('ndaen.test')
  await expect(dialog.getByRole('radio', { name: '7 j' })).toBeChecked()

  // ⌘K ne passe pas par-dessus la modal Linky.
  await win.keyboard.press('Meta+k')
  await expect(palette).toHaveCount(0)

  // 1 h, mot de passe, puis Publier.
  await dialog.getByText('1 h', { exact: true }).click()
  await expect(dialog.getByRole('radio', { name: '1 h' })).toBeChecked()
  await dialog.getByRole('switch', { name: 'Mot de passe' }).click()
  await expect(dialog.getByRole('switch', { name: 'Mot de passe' })).toBeChecked()
  await win.screenshot({ path: `${SCREENSHOTS}/linky-modal.png`, animations: 'disabled' })
  writeFileSync(join(fake, 'slow'), '')
  await dialog.getByRole('button', { name: 'Publier' }).click()
  // Pendant l'envoi, Échap répétée ne ferme pas la modal (Chromium la fermerait à la 2e ou 3e).
  await expect(dialog.getByRole('button', { name: 'Publication…' })).toBeDisabled()
  for (let i = 0; i < 4; i++) await win.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  rmSync(join(fake, 'slow'))

  await expect(dialog).toHaveAccessibleName('Page en ligne')
  await expect(dialog.getByTestId('linky-url')).toHaveText('https://a1b2c3d4.ndaen.test')
  await expect(dialog.getByTestId('linky-password')).toHaveText('mdp-genere-42')
  await expect(dialog.getByText('URL copiée dans le presse-papier.', { exact: false })).toBeVisible()
  await expect(dialog.getByText('1 fichier en ligne, expire dans 1 h.', { exact: false })).toBeVisible()
  await expect(dialog.getByText(/utilise 1 fichier voisin non publié/)).toBeVisible()
  const publish = calls().find((c) => c[0] === join(project, 'rapport.html'))
  expect(publish).toEqual([
    join(project, 'rapport.html'),
    '--for',
    '1h',
    '--on',
    'ndaen.test',
    '--lock',
    '--json',
  ])
  expect(await app?.evaluate(({ clipboard }) => clipboard.readText())).toBe('https://a1b2c3d4.ndaen.test')
  await win.screenshot({ path: `${SCREENSHOTS}/linky-publiee.png`, animations: 'disabled' })
  await dialog.getByRole('button', { name: 'Fermer' }).click()
  await expect(dialog).toHaveCount(0)

  // Même chemin : la page publiée est proposée à la mise à jour (`linky push`).
  await tree.getByRole('treeitem', { name: /rapport\.html/ }).click({ button: 'right' })
  const online = dialog.getByRole('region', { name: 'Déjà en ligne' })
  await expect(online.getByText('a1b2c3d4.ndaen.test')).toBeVisible()
  await expect(online.getByText('3 vues · expire dans 1 h')).toBeVisible()
  await expect(online.getByLabel('Protégée par un mot de passe')).toBeVisible()
  await expect(
    online.getByText('« Mettre à jour » garde l’adresse ; « Publier » en crée une autre.'),
  ).toBeVisible()
  await win.screenshot({ path: `${SCREENSHOTS}/linky-deja-en-ligne.png`, animations: 'disabled' })
  await online.getByRole('button', { name: 'Mettre à jour a1b2c3d4.ndaen.test' }).click()
  await expect(dialog).toHaveAccessibleName('Page mise à jour')
  await expect(dialog.getByText('1 fichier envoyé, 2 inchangés.', { exact: false })).toBeVisible()
  expect(calls().at(-1)).toEqual(['push', 'a1b2c3d4', '--json'])
  await win.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // La racine du projet (un dossier) : monopage proposée, pas « tout le dossier ».
  await tree.getByRole('treeitem').first().click({ button: 'right' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('switch', { name: 'Application monopage' })).toBeVisible()
  await expect(dialog.getByRole('switch', { name: 'Publier tout le dossier de la page' })).toHaveCount(0)
  await win.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // ⌘K : le fichier quand l'onglet actif est une page HTML.
  await tree.getByRole('treeitem', { name: /rapport\.html/ }).click()
  await win.keyboard.press('Meta+k')
  await palette.getByRole('combobox').fill('linky')
  await palette.getByRole('option', { name: /Publier le fichier avec Linky/ }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('rapport.html', { exact: true })).toBeVisible()
})

test('Linky : retirer une page déjà en ligne, après confirmation', async () => {
  const cli = fakeLinky(fake)
  const page = (key: string, domain: string, online: boolean) => ({
    key,
    url: `https://${key}.${domain}`,
    domain,
    target: join(project, 'rapport.html'),
    protected: false,
    expiresAt: null,
    views: 5,
    online,
  })
  writeFileSync(
    join(fake, 'pages.json'),
    JSON.stringify([page('a1b2c3d4', 'ndaen.test', true), page('e5f6a7b8', 'autre.test', false)]),
  )
  const win = await launch({ WALLY_LINKY_CLI: cli })
  await stubPopupMenu(app as ElectronApplication)
  const tree = win.getByRole('tree', { name: 'Arborescence du projet' })
  const dialog = win.getByRole('dialog', { name: 'Publier avec Linky' })
  const online = dialog.getByRole('region', { name: 'Déjà en ligne' })
  const removes = () => calls().filter((c) => c[0] === 'rm')
  mkdirSync(SCREENSHOTS, { recursive: true })

  // Linky est lu au lancement : pas de menu tant que sa réponse n'est pas arrivée.
  await expect(async () => {
    await tree.getByRole('treeitem', { name: /rapport\.html/ }).click({ button: 'right' })
    await expect(dialog).toBeVisible({ timeout: 500 })
  }).toPass()
  // Domaine injoignable : ni mise à jour ni retrait.
  await expect(online.getByText('Domaine injoignable pour l’instant')).toBeVisible()
  await expect(online.getByRole('button', { name: 'Retirer e5f6a7b8.autre.test' })).toBeDisabled()
  await expect(online.getByRole('button', { name: 'Mettre à jour e5f6a7b8.autre.test' })).toBeDisabled()

  // 1er clic : confirmation sur place, qui tombe dès que le bouton perd le focus.
  const remove = online.getByRole('button', { name: 'Retirer a1b2c3d4.ndaen.test' })
  const confirm = online.getByRole('button', { name: 'Retirer pour de bon ? a1b2c3d4.ndaen.test' })
  await remove.click()
  await expect(confirm).toBeFocused()
  await win.keyboard.press('Shift+Tab')
  await expect(remove).toBeVisible()
  await expect(confirm).toHaveCount(0)
  expect(removes()).toEqual([])
  // Un double clic arme la confirmation, il ne retire rien.
  await remove.dblclick()
  await expect(confirm).toBeFocused()
  expect(removes()).toEqual([])
  await win.keyboard.press('Shift+Tab')
  await expect(remove).toBeVisible()

  // Un échec : message en pied, la page reste.
  writeFileSync(join(fake, 'rm-fails'), '')
  await remove.click()
  await confirm.click()
  await expect(dialog.getByRole('alert')).toHaveText('Suppression refusée (500) : erreur interne')
  await expect(remove).toBeVisible()
  rmSync(join(fake, 'rm-fails'))

  // 2e clic confirmé : la ligne disparaît, la modal reste ouverte (on peut republier).
  await remove.click()
  await win.screenshot({ path: `${SCREENSHOTS}/linky-retirer-confirmation.png`, animations: 'disabled' })
  await confirm.click()
  await expect(dialog.getByRole('status')).toHaveText('Page retirée : son adresse répond désormais 404.')
  await expect(online.getByText('a1b2c3d4.ndaen.test')).toHaveCount(0)
  await expect(online.getByText('e5f6a7b8.autre.test')).toBeVisible()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Publier' })).toBeFocused()
  expect(removes()).toEqual([
    ['rm', 'a1b2c3d4', '--json'],
    ['rm', 'a1b2c3d4', '--json'],
  ])
  await win.screenshot({ path: `${SCREENSHOTS}/linky-retiree.png`, animations: 'disabled' })

  // Rouverte : plus rien en ligne pour ce chemin.
  await win.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await tree.getByRole('treeitem', { name: /rapport\.html/ }).click({ button: 'right' })
  await expect(dialog).toBeVisible()
  await expect.poll(() => calls().filter((c) => c[0] === 'ls').length).toBe(2)
  await expect(online).toHaveCount(0)
})

test("Linky : clic droit sur un lien du chat et bouton « Publier » de l'onglet", async () => {
  const win = await launch({ WALLY_LINKY_CLI: fakeLinky(fake) })
  savedClipboard = await app?.evaluate(({ clipboard }) => clipboard.readText())
  const shownMenus = await stubPopupMenu(app as ElectronApplication)
  const dialog = win.getByRole('dialog', { name: /Publier avec Linky|Page en ligne|Page mise à jour/ })
  const main = win.getByRole('main')

  // Un lien vers une page HTML : même menu ; un lien vers autre chose : rien.
  await main.getByRole('link', { name: 'notes.txt' }).last().click({ button: 'right' })
  expect(await shownMenus()).toEqual([])
  await main.getByRole('link', { name: 'rapport.html' }).last().click({ button: 'right' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTitle(join(project, 'rapport.html'))).toBeVisible()
  expect(await shownMenus()).toEqual([[BROWSER_ITEM, LINKY_ITEM]])
  await win.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // L'onglet d'une page HTML a son bouton ; celui d'un autre fichier, non.
  await main.getByRole('link', { name: 'notes.txt' }).last().click()
  await expect(win.getByRole('button', { name: 'Copier le chemin' }).last()).toBeVisible()
  await expect(win.getByRole('button', { name: 'Publier avec Linky…' })).toHaveCount(0)
  // Un lien relatif d'un Markdown part du dossier du document, comme à l'ouverture.
  await win.getByRole('tab', { name: 'Chat' }).click()
  await main.getByRole('link', { name: 'docs/guide.md' }).last().click()
  await win
    .getByRole('tabpanel')
    .and(win.locator(':not([aria-hidden="true"])'))
    .getByRole('link', { name: 'La page' })
    .click({ button: 'right' })
  await expect(dialog.getByTitle(join(project, 'docs', 'page.html'))).toBeVisible()
  await win.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await win.getByRole('tab', { name: 'Chat' }).click()
  await main.getByRole('link', { name: 'rapport.html' }).last().click()
  await win.getByRole('button', { name: 'Publier avec Linky…' }).click()
  await expect(dialog).toBeVisible()
  expect(await shownMenus()).toHaveLength(2) // les deux clics droits ; le bouton n'est pas passé par un menu
  await win.screenshot({ path: `${SCREENSHOTS}/linky-onglet.png`, animations: 'disabled' })
})

test('sans Linky : une page HTML s’ouvre dans le navigateur, rien ne montre Linky', async () => {
  const win = await launch({}) // `isolatedEnv` vide `WALLY_LINKY_CLI` : pas de Linky.
  const shownMenus = await stubPopupMenu(app as ElectronApplication, 'browser')
  // Le vrai handler ouvrirait un onglet chez Noah : on note le chemin reçu (la logique est testée dans browser.test.ts).
  const opened = await stubOpenInBrowser(app as ElectronApplication)
  const page = join(project, 'rapport.html')
  const tree = win.getByRole('tree', { name: 'Arborescence du projet' })
  await tree.getByRole('treeitem', { name: /rapport\.html/ }).click({ button: 'right' })
  await tree.getByRole('treeitem').first().click({ button: 'right' })
  await expect.poll(opened).toEqual([page])
  await win.getByRole('main').getByRole('link', { name: 'rapport.html' }).last().click({ button: 'right' })
  await expect.poll(opened).toEqual([page, page])
  await tree.getByRole('treeitem', { name: /rapport\.html/ }).dblclick()
  await expect(win.getByRole('button', { name: 'Copier le chemin' }).last()).toBeVisible()
  await expect(win.getByRole('button', { name: 'Publier avec Linky…' })).toHaveCount(0)

  const palette = win.getByRole('dialog', { name: 'Palette de commandes' })
  await win.keyboard.press('Meta+k')
  await palette.getByRole('combobox').fill('linky')
  await expect(palette.getByRole('option', { name: /Linky/ })).toHaveCount(0)
  await palette.getByRole('combobox').fill('navigateur')
  await palette.getByRole('option', { name: /Ouvrir le fichier dans le navigateur/ }).click()
  await expect.poll(opened).toEqual([page, page, page])
  await win.getByRole('button', { name: 'Ouvrir dans le navigateur' }).click()
  await expect.poll(opened).toEqual([page, page, page, page])
  await win.screenshot({ path: `${SCREENSHOTS}/navigateur-onglet.png`, animations: 'disabled' })
  // Le dossier (dernier clic droit) n'a pas de menu sans Linky ; la page n'a que le navigateur.
  expect(await shownMenus()).toEqual([[BROWSER_ITEM], [BROWSER_ITEM]])
  // Le navigateur par défaut se trouve sur ce Mac.
  const browser = await app?.evaluate(
    async ({ app }) => (await app.getApplicationInfoForProtocol('https://')).path,
  )
  expect(browser).toMatch(/\.app\/?$/)
  expect(calls()).toEqual([])
})
