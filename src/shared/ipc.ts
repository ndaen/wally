/**
 * Contrat IPC entre le processus principal et la fenêtre.
 * - Les méthodes de `WallyInvokeApi` sont des `ipcMain.handle` (canal dans `INVOKE`).
 * - Les `on…` de `WallyApi` écoutent des événements poussés par le processus principal (canal dans `EVENTS`).
 */

import type {
  DirEntry,
  FileContent,
  FileDiff,
  FileSearchResult,
  GitStatus,
  GitStatusUpdate,
  ProjectChange,
} from './files'
import type { LinkyInfo, LinkyPage, LinkyPublished, LinkyPublishRequest, LinkyPushed } from './linky'
import type { Conversation, SearchHit, SessionSummary, SessionsUpdate } from './model'
import type {
  AsideAnswer,
  AsideRequest,
  BranchRequest,
  ComposerCatalog,
  RequestAnswer,
  RunSettings,
  RunState,
  SendRequest,
} from './runner'
import type { UpdateState } from './update'

/** Connexion de Claude Code. `unknown` : pas su le lire (CLI absent, trop ancien, trop lent). */
export type ClaudeAuth = 'connected' | 'disconnected' | 'unknown'

export interface Diagnostic {
  appVersion: string
  electronVersion: string
  platform: string
  /** Vrai si `CLAUDE_CODE_OAUTH_TOKEN` est présent. La valeur ne quitte jamais le processus principal. */
  tokenPresent: boolean
  cli: { path: string; version: string | null }
  /** Seul l'état est transmis : ni compte, ni email, ni organisation. */
  auth: ClaudeAuth
}

/** Un élément d'un menu contextuel natif (`popupMenu`). */
export interface PopupMenuItem {
  id: string
  label: string
}

/** Réglages de l'app (écran Réglages) : persistés par le processus principal. */
export interface AppSettings {
  /** Notifications « Claude attend / a fini » quand Wally n'est pas au premier plan. */
  notifications: boolean
  /** Lancer Wally à l'ouverture de session macOS. */
  openAtLogin: boolean
}

export interface WallyInvokeApi {
  getDiagnostic(): Promise<Diagnostic>
  /** Toutes les sessions hors claude-mem, archivées et automatiques comprises (la fenêtre filtre). */
  listSessions(): Promise<SessionSummary[]>
  /** `null` si la session n'existe plus. */
  getConversation(sessionId: string): Promise<Conversation | null>
  searchSessions(query: string): Promise<SearchHit[]>
  /** Refusé si la session est tenue par le terminal. */
  renameSession(sessionId: string, title: string): Promise<void>
  /** Refusé si la session est tenue par le terminal. */
  setSessionArchived(sessionId: string, archived: boolean): Promise<void>
  /** Suit une seule conversation à la fois (`null` pour arrêter) : chaque changement pousse `conversationUpdated`. */
  watchConversation(sessionId: string | null): Promise<void>

  // ─── Fichiers (lecture seule, phase 3) : chemins absolus et normalisés ───

  /** Contenu d'un dossier, dossiers d'abord ; `.git` et `.DS_Store` exclus. Lève si ce n'est pas un dossier. */
  listDirectory(dir: string): Promise<DirEntry[]>
  /** Recherche floue sur les noms des fichiers du projet (non ignorés par Git). */
  searchFiles(root: string, query: string): Promise<FileSearchResult>
  readFile(path: string): Promise<FileContent>
  /** `null` si `root` n'est pas dans un dépôt Git. */
  getGitStatus(root: string): Promise<GitStatus | null>
  /** Le fichier au HEAD et sur le disque, pour l'afficher en diff. */
  getFileDiff(path: string): Promise<FileDiff>
  /** Suit un seul dossier de projet à la fois (`null` pour arrêter) : pousse `projectChanged` et `gitStatusUpdated`. */
  watchProject(root: string | null): Promise<void>

  // ─── Piloter Claude (phase 4, src/shared/runner.ts) ───

  /** Modèles et commandes `/` pour un dossier (mis en cache par le main). */
  getComposerCatalog(cwd: string): Promise<ComposerCatalog>
  /**
   * Envoie un prompt : démarre ou reprend la session si besoin, sinon le met en file d'attente
   * pendant un tour. Refusé si la session est tenue par le terminal ou un autre programme.
   */
  sendPrompt(request: SendRequest): Promise<void>
  /**
   * Envoie un message dans une branche : nouvelle session (fork) coupée avant `atUuid`, ou gardée en entier.
   * Rend l'id du fork une fois la branche créée. Rejet si la session source a un tour en cours, si on ne
   * peut pas couper là (premier message, avant une compaction) ou si le CLI refuse la coupe.
   * Rien n'est écrit dans la source.
   */
  branchAndSend(request: BranchRequest): Promise<string>
  /** Arrête le tour en cours (Stop / Échap). Les agents de fond continuent (phase 5). */
  stopRun(sessionId: string): Promise<void>
  /** Arrête une tâche du run (agent ou Bash) sans toucher au tour. */
  stopTask(sessionId: string, taskId: string): Promise<void>
  /** Arrête le tour (si besoin) puis chaque tâche en cours. */
  stopAllTasks(sessionId: string): Promise<void>
  answerRequest(sessionId: string, requestId: string, answer: RequestAnswer): Promise<void>
  removeQueued(sessionId: string, queuedId: string): Promise<void>
  /**
   * Question à côté (/btw) : réponse d'un bloc, rien n'est écrit dans la conversation. Refusée si la session est
   * tenue par le terminal ou un autre programme. Annulée (`cancelAside`) : `{ text: null }`.
   */
  askAside(request: AsideRequest): Promise<AsideAnswer>
  cancelAside(askId: string): Promise<void>
  /** Change modèle, effort ou mode d'un run vivant ; sans run, rien à faire (la fenêtre garde le choix). */
  updateRunSettings(sessionId: string, settings: RunSettings): Promise<void>
  /** Les runs vivants (au chargement de la fenêtre) ; ensuite, `onRunUpdated`. */
  getRuns(): Promise<RunState[]>
  /** Sélecteur de dossier natif pour une nouvelle session ; `null` si annulé. */
  chooseFolder(): Promise<string | null>
  /** Menu contextuel natif sous la souris : l'`id` de l'élément choisi, `null` si fermé sans choix. */
  popupMenu(items: PopupMenuItem[]): Promise<string | null>

  // ─── Réglages (phase 6) ───
  getAppSettings(): Promise<AppSettings>
  /** Applique les champs donnés et retourne les réglages complets. */
  setAppSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  /** Le dossier est-il approuvé (hooks et serveurs MCP du projet autorisés) ? Chemin comparé en `realpath`. */
  isFolderTrusted(cwd: string): Promise<boolean>
  /** Approuve ou retire un dossier ; renvoie son état final. */
  setFolderTrusted(cwd: string, trusted: boolean): Promise<boolean>
  /** Session choisie par un clic sur une notification pendant que la fenêtre n'était pas chargée ; vidée à la lecture. */
  takePendingSelection(): Promise<string | null>

  /** Ouvre la page de Wally dans Réglages Système > Notifications (c'est macOS qui autorise ou non). */
  openNotificationSettings(): Promise<void>
  /** Ouvre un fichier `.html` / `.htm` local dans le navigateur par défaut. */
  openInBrowser(path: string): Promise<void>
  /** Ouvre une fenêtre du Terminal dans le dossier d'une session. */
  openTerminal(cwd: string): Promise<void>

  // ─── Linky (facultatif, src/shared/linky.ts) ───

  /** `null` : Linky absent, sans domaine ou en panne ; la fenêtre n'en montre alors rien. */
  getLinky(): Promise<LinkyInfo | null>
  /** Les pages en ligne publiées depuis ce chemin. Lent (réseau) et fait le ménage de Linky. */
  linkyPagesFor(path: string): Promise<LinkyPage[]>
  /** Copie l'URL dans le presse-papier. Lève si le chemin n'est ni un dossier ni une page HTML. */
  linkyPublish(request: LinkyPublishRequest): Promise<LinkyPublished>
  /** Renvoie les fichiers modifiés d'une page publiée (l'URL ne change pas) et copie l'URL. */
  linkyPush(key: string): Promise<LinkyPushed>
  /** Met une page hors ligne (404) et la fait oublier à Linky ; les fichiers restent sur le Mac. */
  linkyRemove(key: string): Promise<void>

  // ─── Mise à jour de Wally (src/shared/update.ts) ───

  getUpdateState(): Promise<UpdateState>
  /** Interroge GitHub maintenant ; une erreur de détection reste silencieuse (l'état revient inchangé). */
  checkForUpdate(): Promise<UpdateState>
  /** Télécharge si besoin, confirme si Claude travaille, puis quitte pour installer. `true` : l'app quitte. */
  installUpdate(): Promise<boolean>

  // ─── Export de la conversation ───

  /** Boîte d'enregistrement native puis écriture du texte ; renvoie le chemin écrit, `null` si annulé. */
  saveText(suggestedName: string, content: string): Promise<string | null>
}

export interface WallyApi extends WallyInvokeApi {
  /** Dossier personnel de l'utilisateur, pour développer les chemins `~/…`. */
  readonly homeDir: string
  /** Retourne la fonction de désabonnement. */
  onSessionsUpdated(listener: (update: SessionsUpdate) => void): () => void
  onConversationUpdated(listener: (conversation: Conversation) => void): () => void
  onProjectChanged(listener: (change: ProjectChange) => void): () => void
  onGitStatusUpdated(listener: (update: GitStatusUpdate) => void): () => void
  onMenuCommand(listener: (command: MenuCommand) => void): () => void
  /** Chaque changement d'un run ; `phase: 'closed'` est le dernier envoi pour ce run. */
  onRunUpdated(listener: (state: RunState) => void): () => void
  /** Chaque changement de l'état de la mise à jour (progression comprise). */
  onUpdateState(listener: (state: UpdateState) => void): () => void
  /** Clic sur une notification : la session à afficher. */
  onSelectSession(listener: (payload: { sessionId: string }) => void): () => void
  /** Chemin absolu d'un fichier déposé ou choisi (`webUtils.getPathForFile`) ; vide s'il n'en a pas. */
  pathForFile(file: File): string
}

/**
 * Commandes du menu de l'app. Leurs raccourcis sont affichés dans le menu mais gérés par la fenêtre
 * (`registerAccelerator: false`) : un seul chemin pour le clavier, et les tests peuvent les taper.
 */
export type MenuCommand =
  | 'close-tab'
  | 'search-file'
  | 'toggle-sessions'
  | 'toggle-files'
  | 'next-tab'
  | 'previous-tab'
  | 'new-session'
  | 'new-session-here'
  | 'open-settings'
  | 'open-palette'

export const INVOKE = {
  getDiagnostic: 'wally:get-diagnostic',
  listSessions: 'wally:list-sessions',
  getConversation: 'wally:get-conversation',
  searchSessions: 'wally:search-sessions',
  renameSession: 'wally:rename-session',
  setSessionArchived: 'wally:set-session-archived',
  watchConversation: 'wally:watch-conversation',
  listDirectory: 'wally:list-directory',
  searchFiles: 'wally:search-files',
  readFile: 'wally:read-file',
  getGitStatus: 'wally:get-git-status',
  getFileDiff: 'wally:get-file-diff',
  watchProject: 'wally:watch-project',
  getComposerCatalog: 'wally:get-composer-catalog',
  sendPrompt: 'wally:send-prompt',
  branchAndSend: 'wally:branch-and-send',
  stopRun: 'wally:stop-run',
  stopTask: 'wally:stop-task',
  stopAllTasks: 'wally:stop-all-tasks',
  answerRequest: 'wally:answer-request',
  removeQueued: 'wally:remove-queued',
  askAside: 'wally:ask-aside',
  cancelAside: 'wally:cancel-aside',
  updateRunSettings: 'wally:update-run-settings',
  getRuns: 'wally:get-runs',
  chooseFolder: 'wally:choose-folder',
  popupMenu: 'wally:popup-menu',
  getAppSettings: 'wally:get-app-settings',
  setAppSettings: 'wally:set-app-settings',
  isFolderTrusted: 'wally:is-folder-trusted',
  setFolderTrusted: 'wally:set-folder-trusted',
  takePendingSelection: 'wally:take-pending-selection',
  openNotificationSettings: 'wally:open-notification-settings',
  openInBrowser: 'wally:open-in-browser',
  openTerminal: 'wally:open-terminal',
  getLinky: 'wally:get-linky',
  linkyPagesFor: 'wally:linky-pages-for',
  linkyPublish: 'wally:linky-publish',
  linkyPush: 'wally:linky-push',
  linkyRemove: 'wally:linky-remove',
  getUpdateState: 'wally:get-update-state',
  checkForUpdate: 'wally:check-for-update',
  installUpdate: 'wally:install-update',
  saveText: 'wally:save-text',
} as const satisfies Record<keyof WallyInvokeApi, string>

export const EVENTS = {
  sessionsUpdated: 'wally:sessions-updated',
  conversationUpdated: 'wally:conversation-updated',
  projectChanged: 'wally:project-changed',
  gitStatusUpdated: 'wally:git-status-updated',
  menuCommand: 'wally:menu-command',
  runUpdated: 'wally:run-updated',
  selectSession: 'wally:select-session',
  updateState: 'wally:update-state',
} as const

/** Argument de ligne de commande par lequel le processus principal passe `homeDir` au preload. */
export const HOME_DIR_ARG = '--wally-home-dir='
