import { spawn } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  type AppSettings,
  type ClaudeAuth,
  type Diagnostic,
  EVENTS,
  HOME_DIR_ARG,
  INVOKE,
  type PopupMenuItem,
  type WallyInvokeApi,
} from '@shared/ipc'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, Notification, session, shell } from 'electron'
import { openInBrowser } from './browser'
import { childEnv } from './childEnv'
import { claudeCli, getDiagnostic } from './diagnostic'
import { run } from './files/exec'
import { absolutePathArg, nfc } from './files/paths'
import { FilesService } from './files/service'
import { findLinky, LinkyService, linkyKeyArg, linkyPublishArg } from './linky'
import { buildAppMenu } from './menu'
import { Notifier } from './notify'
import { handleFileScheme, registerFileSchemePrivileges } from './protocol'
import {
  asideRequestArg,
  branchRequestArg,
  requestAnswerArg,
  runSettingsArg,
  sendRequestArg,
} from './runner/args'
import { RunnerService } from './runner/service'
import { hasForbiddenLaunchArg, isPermissionAllowed, isTrustedSender } from './security'
import { ForkStore } from './sessions/forks'
import { isSessionId } from './sessions/paths'
import { loadSdk } from './sessions/sdk'
import { SessionService } from './sessions/service'
import { SettingsStore } from './settings'
import { openTerminal } from './terminal'
import { testEnv } from './testEnv'
import { TrustStore } from './trust'
import { BUNDLE_ID, countActiveRuns, runInstallFlow, startUpdateChecks, Updater } from './updater'

// Packagée, pas de débogage à distance ni de `userData` redirigé par la ligne de commande : on quitte
// avant tout le reste (les tests e2e lancent l'Electron de node_modules, non packagé).
if (app.isPackaged && hasForbiddenLaunchArg(process.argv)) app.exit(1)

// Jamais le dossier de la vraie Wally hors paquet : tests → `WALLY_USER_DATA`, dev → `Wally-dev`.
// À poser avant tout usage de `userData` (`localStorage`, réglages, verrou d'instance).
// Packagée, les variables d'environnement de test (`WALLY_USER_DATA`, `WALLY_UPDATE_URL`,
// `ELECTRON_RENDERER_URL`) sont ignorées : un environnement hostile ne redirige ni données, ni mises à jour, ni page.
const userData =
  testEnv.WALLY_USER_DATA || (app.isPackaged ? undefined : join(app.getPath('appData'), 'Wally-dev'))
if (userData) app.setPath('userData', userData)

// Le verrou d'instance suit `userData` : demandé APRÈS le `setPath` ci-dessus, les tests (dossier à
// part) ne sont pas bloqués par la vraie Wally.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()

/** Session à afficher dès que la fenêtre sera chargée (clic sur une notification sans fenêtre). */
let pendingSelection: string | null = null

/** Fenêtre principale (la première créée), pour la ramener au premier plan. */
let mainWindow: BrowserWindow | null = null

function showWindow(): void {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : BrowserWindow.getAllWindows()[0]
  if (!win) {
    createWindow()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  app.focus({ steal: true })
}

/** La page de Wally dans Réglages Système > Notifications. */
const NOTIFICATION_SETTINGS_URL = `x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=${BUNDLE_ID}`

const isWebUrl = (url: string) => /^https?:\/\//i.test(url)

/** Filiation des branches créées par Wally (`<userData>/forks.json`). */
const forks = new ForkStore(join(app.getPath('userData'), 'forks.json'))
/** Les sessions Claude Code (liste, conversation, recherche, suivi en direct). Pur Node. */
const sessions = new SessionService({
  // Un accesseur, ici et plus bas : Claude Code peut être installé pendant que Wally tourne.
  get cliPath() {
    return claudeCli.path
  },
  forks,
})
/** Les fichiers des projets, en lecture seule (arborescence, recherche, Git, suivi). Pur Node. */
const files = new FilesService({
  get cliPath() {
    return claudeCli.path
  },
  homeDir: homedir(),
  isTrusted: (dir) => trust.isTrusted(dir),
})
/** Les sessions pilotées depuis la barre de prompt (une `query()` du SDK par session). Pur Node. */
const runner = new RunnerService({
  sessions,
  get cliPath() {
    return claudeCli.path
  },
  locateCli: () => claudeCli.locate(),
  homeDir: homedir(),
  loadSdk,
  isTrusted: (cwd) => trust.isTrusted(cwd),
  // Le renderer ne fournit pas un dossier de son cru : celui du sélecteur, ou celui d'une session connue.
  canStartIn: isKnownFolder,
})
/** Linky (facultatif) : publier un dossier ou une page HTML. Pur Node. */
const linky = new LinkyService({ cli: findLinky(testEnv) })

/** Réglages (`<userData>/settings.json`). Hors paquet (tests, dev), le démarrage de session reste en mémoire. */
const settings = new SettingsStore(
  join(app.getPath('userData'), 'settings.json'),
  app.isPackaged
    ? {
        get: () => app.getLoginItemSettings().openAtLogin,
        set: (openAtLogin) => app.setLoginItemSettings({ openAtLogin }),
      }
    : null,
)

/** Dossiers approuvés (`<userData>/trusted.json`) : hooks et MCP de projet. */
const trust = new TrustStore(join(app.getPath('userData'), 'trusted.json'))

/** Mise à jour depuis GitHub Releases. `WALLY_UPDATE_URL` : faux serveur des tests e2e. */
const updater = new Updater({
  currentVersion: app.getVersion(),
  fetch: globalThis.fetch,
  url: testEnv.WALLY_UPDATE_URL || undefined,
  log: (message) => console.warn(message),
  onChange: (state) => broadcast(EVENTS.updateState, state),
  install: {
    updatesDir: join(app.getPath('userData'), 'updates'),
    isPackaged: app.isPackaged,
    appBundlePath: resolve(app.getPath('exe'), '../../..'),
    pid: process.pid,
    fetch: globalThis.fetch,
    run: (file, args, signal) => run(file, args, { signal }),
    spawnDetached: (file, args) => {
      const child = spawn(file, args, { detached: true, stdio: 'ignore', env: childEnv() })
      child.on('error', (e) => console.error('[updater] script d’installation impossible :', e))
      child.unref()
    },
  },
})
let stopUpdateChecks: (() => void) | null = null

/**
 * Confirmation native (boîte système) d'une action à fort impact : le renderer ne peut ni la voir ni la
 * cliquer, donc un contenu qui y exécuterait du script ne peut pas approuver à ta place. Bouton par
 * défaut : Annuler. Les e2e (`WALLY_E2E_AUTO_CONFIRM=1`, ignoré une fois packagée) l'acceptent d'office.
 */
async function confirmNative(
  message: string,
  detail: string,
  accept: string,
  type: 'warning' | 'question' = 'warning',
) {
  if (testEnv.WALLY_E2E_AUTO_CONFIRM === '1') return true
  const options: Electron.MessageBoxOptions = {
    type,
    message,
    detail,
    buttons: [accept, 'Annuler'],
    defaultId: 1,
    cancelId: 1,
  }
  const win = requestingWindow()
  const result = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
  return result.response === 0
}

/** « Mettre à jour » : confirmation native toujours, avec l'avertissement si Claude travaille encore. */
function installUpdate(): Promise<boolean> {
  return runInstallFlow({
    updater,
    activeRuns: () => countActiveRuns(runner.getRuns()),
    confirm: (count) =>
      confirmNative(
        count > 0 ? 'Claude travaille encore' : 'Redémarrer pour mettre à jour ?',
        count > 0
          ? `${count > 1 ? `${count} sessions sont` : 'Une session est'} en cours. Redémarrer ${count > 1 ? 'les ' : 'l’'}interrompt ; tu pourras ${count > 1 ? 'les' : 'la'} reprendre ensuite.`
          : 'Wally va se fermer, remplacer l’app par la nouvelle version, puis se rouvrir.',
        'Redémarrer et mettre à jour',
      ),
    quit: () => app.quit(),
  })
}

const notifier = new Notifier({
  create: (options) => new Notification(options),
  enabled: () => settings.notificationsEnabled && Notification.isSupported(),
  windowFocused: () => BrowserWindow.getFocusedWindow() !== null,
  summary: (id) => sessions.summary(id),
  open: (sessionId) => {
    // Fenêtre fermée (app dans le Dock) : le renderer n'écoute pas encore, il réclamera la sélection.
    const loaded = BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && !w.webContents.isLoading())
    showWindow()
    if (loaded) broadcast(EVENTS.selectSession, { sessionId })
    else pendingSelection = sessionId
  },
  setBadge: (text) => app.dock?.setBadge(text),
})

// Avant `ready` : les images et les PDF de la visionneuse passent par `wally-file:`.
registerFileSchemePrivileges()

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows())
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
}

// La fenêtre n'est pas digne de confiance par principe : on vérifie chaque argument reçu.
function sessionIdArg(value: unknown): string {
  if (!isSessionId(value)) throw new Error('Identifiant de session invalide.')
  return value
}
function stringArg(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Texte attendu.')
  return value
}
function booleanArg(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Booléen attendu.')
  return value
}
function shortIdArg(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200)
    throw new Error('Identifiant invalide.')
  return value
}

/** La fenêtre d'où vient une demande (dialogue, menu) : la fenêtre active, sinon la seule ouverte. */
const requestingWindow = (): BrowserWindow | undefined =>
  BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]

/** Dossiers rendus par le sélecteur : seuls (avec ceux des sessions connues) à pouvoir ouvrir une nouvelle session. */
const chosenFolders = new Set<string>()

async function isKnownFolder(cwd: string): Promise<boolean> {
  return chosenFolders.has(cwd) || (await sessions.listSessions()).some((session) => nfc(session.cwd) === cwd)
}

/** Sélecteur de dossier natif, attaché à la fenêtre qui le demande. */
async function chooseFolder(): Promise<string | null> {
  const win = requestingWindow()
  const options: Electron.OpenDialogOptions = {
    title: 'Dossier de la nouvelle session',
    buttonLabel: 'Choisir',
    properties: ['openDirectory', 'createDirectory'],
  }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths[0]) return null
  const folder = absolutePathArg(result.filePaths[0])
  chosenFolders.add(folder)
  return folder
}

const SAVE_FILTERS: Record<string, Electron.FileFilter> & { md: Electron.FileFilter } = {
  md: { name: 'Markdown', extensions: ['md'] },
  html: { name: 'Page HTML', extensions: ['html'] },
  json: { name: 'JSON', extensions: ['json'] },
}

/** Boîte d'enregistrement native (dossier Documents par défaut), puis écriture UTF-8 ; le filtre suit l'extension du nom. */
async function saveText(name: unknown, content: unknown): Promise<string | null> {
  if (typeof name !== 'string' || !name || name.length > 200 || /[\\/\0]/.test(name))
    throw new Error('Nom de fichier invalide.')
  if (typeof content !== 'string') throw new Error('Contenu invalide.')
  const ext = extname(name).slice(1)
  const win = requestingWindow()
  const options: Electron.SaveDialogOptions = {
    title: 'Exporter la conversation',
    buttonLabel: 'Enregistrer',
    defaultPath: join(app.getPath('documents'), name),
    filters: [(Object.hasOwn(SAVE_FILTERS, ext) && SAVE_FILTERS[ext]) || SAVE_FILTERS.md],
  }
  const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return null
  await writeFile(result.filePath, content, 'utf8')
  return result.filePath
}

/** Quelques éléments `{ id, label }` courts ; rien d'autre ne passe (pas de rôle ni d'accélérateur). */
function popupMenuArg(value: unknown): PopupMenuItem[] {
  const text = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) throw new Error('Menu invalide.')
  return value.map((item: unknown) => {
    const { id, label } = (item ?? {}) as Record<string, unknown>
    if (!text(id, 100) || !text(label, 200)) throw new Error('Élément de menu invalide.')
    return { id: id as string, label: label as string }
  })
}

/**
 * Menu contextuel natif. Sous macOS, Electron annonce la fermeture du menu (`callback`) par une tâche
 * postée après le clic : le `resolve(id)` du clic passe donc avant le `resolve(null)` de la fermeture.
 */
function popupMenu(items: PopupMenuItem[]): Promise<string | null> {
  return new Promise((resolve) => {
    const menu = Menu.buildFromTemplate(items.map(({ id, label }) => ({ label, click: () => resolve(id) })))
    const win = requestingWindow()
    menu.popup({ ...(win ? { window: win } : {}), callback: () => resolve(null) })
  })
}

/** Seuls les champs booléens connus passent. */
function appSettingsPatchArg(value: unknown): Partial<AppSettings> {
  if (typeof value !== 'object' || value === null) throw new Error('Réglages invalides.')
  const { notifications, openAtLogin } = value as Record<string, unknown>
  const patch: Partial<AppSettings> = {}
  if (notifications !== undefined) patch.notifications = booleanArg(notifications)
  if (openAtLogin !== undefined) patch.openAtLogin = booleanArg(openAtLogin)
  return patch
}

/**
 * Copie l'URL d'une page publiée. Côté main : `navigator.clipboard` exige que la fenêtre ait le focus,
 * perdu si l'on est passé à une autre app pendant un long envoi.
 */
function copyUrl<T extends { url: string }>(result: T): T {
  try {
    clipboard.writeText(result.url)
  } catch (e) {
    // La page est en ligne : un échec de copie ne doit pas faire perdre le résultat (ni le mot de passe).
    console.error('[linky] copie de l’URL impossible :', e)
  }
  return result
}

let lastAuth: ClaudeAuth = 'unknown'

/** Le diagnostic ; quand Claude Code vient d'être connecté, les processus au repos repartent de zéro. */
async function diagnose(): Promise<Diagnostic> {
  const diagnostic = await getDiagnostic()
  if (lastAuth === 'disconnected' && diagnostic.auth === 'connected') runner.credentialsChanged()
  if (diagnostic.auth !== 'unknown') lastAuth = diagnostic.auth
  return diagnostic
}

type Handler<K extends keyof WallyInvokeApi> = (...args: unknown[]) => ReturnType<WallyInvokeApi[K]>

/** Un handler par méthode du contrat : le type garantit qu'aucune n'est oubliée. */
const handlers: { [K in keyof WallyInvokeApi]: Handler<K> } = {
  getDiagnostic: () => diagnose(),
  listSessions: () => sessions.listSessions(),
  getConversation: (id) => sessions.getConversation(sessionIdArg(id)),
  searchSessions: (query) => sessions.searchSessions(stringArg(query)),
  renameSession: (id, title) => sessions.renameSession(sessionIdArg(id), stringArg(title)),
  setSessionArchived: (id, archived) => sessions.setSessionArchived(sessionIdArg(id), booleanArg(archived)),
  watchConversation: (id) => sessions.watchConversation(id === null ? null : sessionIdArg(id)),
  // Fichiers : chemins absolus, normalisés par `absolutePathArg`.
  listDirectory: (dir) => files.listDirectory(absolutePathArg(dir)),
  searchFiles: (root, query) => files.searchFiles(absolutePathArg(root), stringArg(query)),
  readFile: (path) => files.readFile(absolutePathArg(path)),
  getGitStatus: (root) => files.getGitStatus(absolutePathArg(root)),
  getFileDiff: (path) => files.getFileDiff(absolutePathArg(path)),
  watchProject: (root) => files.watchProject(root === null ? null : absolutePathArg(root)),
  // Piloter Claude (phase 4).
  getComposerCatalog: (cwd) => runner.getComposerCatalog(absolutePathArg(cwd)),
  sendPrompt: (request) => runner.sendPrompt(sendRequestArg(request)),
  branchAndSend: (request) => runner.branchAndSend(branchRequestArg(request)),
  stopRun: (id) => runner.stopRun(sessionIdArg(id)),
  stopTask: (id, taskId) => runner.stopTask(sessionIdArg(id), shortIdArg(taskId)),
  stopAllTasks: (id) => runner.stopAllTasks(sessionIdArg(id)),
  answerRequest: (id, requestId, answer) =>
    runner.answerRequest(sessionIdArg(id), shortIdArg(requestId), requestAnswerArg(answer)),
  removeQueued: (id, queuedId) => runner.removeQueued(sessionIdArg(id), shortIdArg(queuedId)),
  askAside: (request) => runner.askAside(asideRequestArg(request)),
  cancelAside: (askId) => runner.cancelAside(shortIdArg(askId)),
  updateRunSettings: (id, settings) => runner.updateRunSettings(sessionIdArg(id), runSettingsArg(settings)),
  getRuns: async () => runner.getRuns(),
  chooseFolder: () => chooseFolder(),
  popupMenu: (items) => popupMenu(popupMenuArg(items)),
  takePendingSelection: async () => {
    const id = pendingSelection
    pendingSelection = null
    return id
  },
  isFolderTrusted: (cwd) => trust.isTrusted(absolutePathArg(cwd)),
  setFolderTrusted: async (cwd, trusted) => {
    const dir = absolutePathArg(cwd)
    // Approuver un dossier active ses hooks et ses serveurs MCP (code exécuté) : confirmation native.
    // Retirer la confiance est sans risque : pas de confirmation.
    if (
      booleanArg(trusted) &&
      !(await confirmNative(
        'Approuver ce dossier ?',
        `${dir}\n\nSes hooks et ses serveurs MCP pourront s’exécuter sur ton Mac. N’approuve que tes propres projets.`,
        'Approuver',
      ))
    )
      return trust.isTrusted(dir)
    const state = await trust.setTrusted(dir, booleanArg(trusted))
    files.folderTrustChanged()
    await runner.folderTrustChanged()
    return state
  },
  getAppSettings: async () => settings.get(),
  setAppSettings: (patch) => settings.set(appSettingsPatchArg(patch)),
  openNotificationSettings: () => shell.openExternal(NOTIFICATION_SETTINGS_URL),
  openInBrowser: (path) =>
    openInBrowser(path, {
      browserPath: async () => (await app.getApplicationInfoForProtocol('https://')).path,
      run: (file, args) => run(file, args, { timeoutMs: 10_000 }),
    }),
  openTerminal: (cwd) =>
    openTerminal(cwd, { isKnownFolder, run: (file, args) => run(file, args, { timeoutMs: 10_000 }) }),
  getLinky: () => linky.info(),
  linkyPagesFor: (path) => linky.pagesFor(absolutePathArg(path)),
  linkyPublish: (request) => linky.publish(linkyPublishArg(request)).then(copyUrl),
  linkyPush: (key) => linky.push(linkyKeyArg(key)).then(copyUrl),
  linkyRemove: (key) => linky.remove(linkyKeyArg(key)),
  getUpdateState: async () => updater.state,
  checkForUpdate: () => updater.check(),
  installUpdate: () => installUpdate(),
  saveText: (name, content) => saveText(name, content),
}

/** La page que la fenêtre principale a le droit d'afficher (voir `loadURL`/`loadFile` de `createWindow`). */
const rendererIndex = join(import.meta.dirname, '../renderer/index.html')
const expectedPage = {
  fileUrl: pathToFileURL(rendererIndex).href,
  devOrigin: testEnv.ELECTRON_RENDERER_URL || undefined,
}

/** Seule la frame principale de la fenêtre principale, sur la page attendue, peut appeler l'IPC. */
function isTrustedIpcEvent(event: Electron.IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame
  return isTrustedSender(
    frame
      ? {
          url: frame.url,
          isMainFrame: frame === event.sender.mainFrame,
          isMainWindow:
            mainWindow !== null && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents,
        }
      : null,
    expectedPage,
  )
}

/** Aucune permission du navigateur (caméra, position, notifications web…) ; aucun `<webview>`. */
function lockDownWebContents(): void {
  const allowed = (permission: string, details: { requestingUrl?: string; isMainFrame?: boolean }): boolean =>
    isPermissionAllowed(
      permission,
      { url: details.requestingUrl ?? null, isMainFrame: details.isMainFrame === true },
      expectedPage,
    )
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) =>
    callback(allowed(permission, details)),
  )
  session.defaultSession.setPermissionCheckHandler((_wc, permission, _origin, details) =>
    allowed(permission, details),
  )
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault())
  })
}

function registerIpc(): void {
  for (const key of Object.keys(INVOKE) as (keyof WallyInvokeApi)[])
    ipcMain.handle(INVOKE[key], (event, ...args: unknown[]) => {
      if (!isTrustedIpcEvent(event)) throw new Error('Appel IPC refusé : appelant non reconnu.')
      return handlers[key](...args)
    })
  sessions.on('sessionsUpdated', (update) => {
    broadcast(EVENTS.sessionsUpdated, update)
    notifier.onSessions(update)
  })
  sessions.on('conversationUpdated', (conversation) => broadcast(EVENTS.conversationUpdated, conversation))
  files.on('projectChanged', (change) => broadcast(EVENTS.projectChanged, change))
  files.on('gitStatusUpdated', (update) => broadcast(EVENTS.gitStatusUpdated, update))
  runner.on('runUpdated', (state) => {
    broadcast(EVENTS.runUpdated, state)
    notifier.onRun(state)
  })
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 600,
    title: 'Wally',
    backgroundColor: '#111214',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 12 },
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      additionalArguments: [`${HOME_DIR_ARG}${homedir()}`],
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
    },
  })

  mainWindow ??= win
  // Tests e2e (`WALLY_E2E_HIDDEN=1`) : la fenêtre reste cachée, elle ne vole ni l'écran ni le focus.
  if (testEnv.WALLY_E2E_HIDDEN !== '1') win.once('ready-to-show', () => win.show())
  // Plus de fenêtre pour l'afficher : inutile de suivre la conversation ni le projet.
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
    if (BrowserWindow.getAllWindows().length > 0) return
    void sessions.watchConversation(null)
    void files.watchProject(null)
  })

  // Les liens web s'ouvrent dans le navigateur, jamais dans la fenêtre de l'app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url === win.webContents.getURL()) return
    event.preventDefault()
    if (isWebUrl(url)) void shell.openExternal(url)
  })

  const devServerUrl = testEnv.ELECTRON_RENDERER_URL
  if (devServerUrl) void win.loadURL(devServerUrl)
  else void win.loadFile(rendererIndex)
}

app.on('second-instance', () => showWindow())

app.whenReady().then(async () => {
  if (!gotLock) return
  await settings.load()
  await trust.load()
  await forks.load()
  // Hors paquet (dev, tests), le Dock montrerait l'icône d'Electron : le paquet, lui, prend build/icon.icns.
  if (!app.isPackaged) app.dock?.setIcon(join(import.meta.dirname, '../../build/icon.png'))
  handleFileScheme()
  Menu.setApplicationMenu(buildAppMenu(showWindow))
  lockDownWebContents()
  registerIpc()
  createWindow()
  // Pas de vérification hors paquet (dev, tests) sauf avec un faux serveur de release.
  if (app.isPackaged || testEnv.WALLY_UPDATE_URL) {
    void updater.cleanup().then(() => {
      stopUpdateChecks = startUpdateChecks(updater)
    })
  }
  // Après la fenêtre : la surveillance démarre pendant que l'interface se charge.
  sessions
    .start()
    // Amorce : les sessions déjà en attente comptent pour la pastille, sans notification.
    .then(() => sessions.listSessions())
    .then((list) => notifier.onSessions({ upserted: list, removed: [] }))
    .catch((e: unknown) => console.error('[sessions] démarrage ou amorçage de la pastille impossible :', e))
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// Aucun watcher, minuteur, ripgrep, git, CLI de Claude ni Linky ne doit survivre à l'app.
app.on('will-quit', () => {
  stopUpdateChecks?.()
  updater.dispose()
  notifier.dispose()
  runner.closeAll()
  sessions.stop()
  files.stop()
  linky.stop()
})
