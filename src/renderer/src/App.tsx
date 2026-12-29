import type { DirEntry } from '@shared/files'
import type { MenuCommand } from '@shared/ipc'
import { isHtmlPage, type LinkyInfo } from '@shared/linky'
import type { SessionSummary } from '@shared/model'
import type { RunState } from '@shared/runner'
import {
  Archive,
  ArchiveRestore,
  Bot,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Gauge,
  Globe,
  type LucideIcon,
  MessageSquarePlus,
  Octagon,
  PanelLeft,
  PanelRight,
  PenLine,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  SquareTerminal,
  Terminal,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import {
  type AgentControls,
  AgentControlsContext,
  FileMenuContext,
  type OpenFileOptions,
  TasksStore,
} from './chat/context'
import { AgentsPanel } from './components/AgentsPanel'
import { ChatPane } from './components/ChatPane'
import { ClaudeSetupBanner } from './components/ClaudeSetupBanner'
import { CommandPalette, type PaletteAction } from './components/CommandPalette'
import { FilesPanel, type FilesPanelHandle, type OpenRequest } from './components/FilesPanel'
import { gitMarks } from './components/gitBadges'
import { LinkyDialog } from './components/LinkyDialog'
import { NewSessionDialog } from './components/NewSessionDialog'
import { QuickLook, type QuickLookTarget } from './components/QuickLook'
import { RightColumn, type RightPanel } from './components/RightColumn'
import { SessionsSidebar } from './components/SessionsSidebar'
import { SettingsDialog } from './components/SettingsDialog'
import { TitleBar } from './components/TitleBar'
import { UpdateBanner } from './components/UpdateBanner'
import { type SettingsControls, settingsActions } from './composer/lib/settings'
import { conversationHtml } from './lib/exportHtml'
import { conversationJson } from './lib/exportJson'
import { conversationMarkdown, exportFileName } from './lib/exportMarkdown'
import { resumeCommand } from './lib/format'
import { ipcErrorMessage } from './lib/ipcError'
import { type LinkyTarget, publishTarget } from './lib/linky'
import { absolutePath, baseName } from './lib/path'
import { useUpdate } from './lib/useUpdate'
import { useConversation } from './state/conversation'
import { useDiagnostic } from './state/diagnostic'
import { useForkGroups } from './state/forks'
import { withLive, withLiveAgents } from './state/live'
import { usePins } from './state/pins'
import { loadShowAutomatic, saveShowAutomatic } from './state/prefs'
import { useGitStatus, useWatchProject } from './state/project'
import { isBusy, useRuns } from './state/runs'
import { sessionEditedPaths } from './state/sessionEdits'
import { useSessions } from './state/sessions'
import { EMPTY_TABS, type TabMode, type TabsAction, tabsBySessionReducer } from './state/tabs'
import { defaultMode } from './viewer/FileViewer'

export function App() {
  const [showSessions, setShowSessions] = useState(true)
  const [showFiles, setShowFiles] = useState(true)
  /** Panneau de la colonne de droite, et agent ouvert en détail (global, remis à zéro au changement de session). */
  const [panel, setPanel] = useState<RightPanel>('files')
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null)
  const { sessions, status, error } = useSessions()
  const [activeId, setActiveId] = useState<string | null>(null)
  const [tabsBySession, dispatchTabs] = useReducer(tabsBySessionReducer, {})
  const [quickLook, setQuickLook] = useState<QuickLookTarget | null>(null)
  /** `/clear` dans la barre de prompt : l'onglet suit le run sur la nouvelle session. */
  /** Session neuve pas encore écrite sur le disque (jusqu'à ce que son JSONL apparaisse). */
  const [draft, setDraft] = useState<{ sessionId: string; cwd: string } | null>(null)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const followClear = useCallback((previous: string, next: RunState) => {
    if (activeIdRef.current !== previous) return
    // Le JSONL de la nouvelle session peut ne pas être encore listé : un brouillon tient la place.
    setDraft({ sessionId: next.sessionId, cwd: next.cwd })
    setActiveId(next.sessionId)
    setSelectedAgent(null)
  }, [])
  /**
   * Branche ouverte (message modifié, réponse reprise) : l'onglet passe sur elle, comme pour `/clear`
   * (son JSONL peut tarder à être listé). Si Noah a changé de session pendant l'ouverture, il y reste : la branche apparaît dans la liste.
   */
  const { pinned: pinnedIds, toggle: togglePinned, follow: followPin } = usePins()
  const forkGroups = useForkGroups(sessions)
  const { reveal: revealFork, follow: followForkGroup } = forkGroups
  const followBranch = useCallback(
    (source: string, sessionId: string, cwd: string) => {
      if (activeIdRef.current !== source) return
      revealFork(source, true) // la branche n'est pas encore listée : c'est sa source qu'on déplie
      setDraft({ sessionId, cwd })
      setActiveId(sessionId)
      setSelectedAgent(null)
    },
    [revealFork],
  )
  const onReplaced = useCallback(
    (previous: string, next: RunState) => {
      followPin(previous, next.sessionId) // l'épingle et le repli suivent /clear, onglet actif ou non
      followForkGroup(previous, next.sessionId)
      followClear(previous, next)
    },
    [followPin, followForkGroup, followClear],
  )
  const runs = useRuns(onReplaced)
  // Pas de nettoyage des épingles orphelines : la liste peut être incomplète (erreurs avalées au listage).
  const [choosingFolder, setChoosingFolder] = useState(false)
  const filesPanel = useRef<FilesPanelHandle>(null)
  const nonce = useRef(0)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const update = useUpdate()
  const diagnostic = useDiagnostic()
  const [showAutomatic, setShowAutomaticState] = useState(loadShowAutomatic)
  const setShowAutomatic = useCallback((value: boolean) => {
    setShowAutomaticState(value)
    saveShowAutomatic(value)
  }, [])
  /** Retour bref d'une action de la palette (copie réussie ou erreur). */
  const [flash, setFlash] = useState<{ text: string; error: boolean } | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const showFlash = useCallback((text: string, error = false) => {
    setFlash({ text, error })
    clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlash(null), error ? 4000 : 1800)
  }, [])
  useEffect(() => () => clearTimeout(flashTimer.current), [])
  const onRenameHandled = useCallback(() => setRenameRequest(null), [])
  /** Après un choix dans la palette : le focus va à la barre de prompt de la session ouverte. */
  const [focusPrompt, setFocusPrompt] = useState(0)
  const [renameRequest, setRenameRequest] = useState<{ id: string; nonce: number } | null>(null)
  /** Linky (facultatif) : `null` s'il est absent, et alors rien ne le montre. */
  const [linky, setLinky] = useState<LinkyInfo | null>(null)
  /** Ce que la modal Linky publie (ouverte tant que non `null`). */
  const [linkyTarget, setLinkyTarget] = useState<LinkyTarget | null>(null)

  useEffect(() => {
    window.wally.getLinky().then(setLinky, (e: unknown) => console.error('[linky] état illisible :', e))
  }, [])

  // À l'ouverture, la session la plus récente (hors archivées et automatiques).
  useEffect(() => {
    if (activeId || status !== 'ready') return
    const first = sessions.find((s) => !s.archived && s.origin !== 'automatic')
    if (first) setActiveId(first.id)
  }, [activeId, status, sessions])

  const listed = sessions.find((s) => s.id === activeId)
  const active = useMemo(
    () => listed ?? (draft && draft.sessionId === activeId ? draftSummary(draft) : undefined),
    [listed, draft, activeId],
  )
  // Le brouillon a son JSONL : c'est désormais une session comme les autres.
  useEffect(() => {
    if (draft && sessions.some((s) => s.id === draft.sessionId)) setDraft(null)
  }, [draft, sessions])

  const root = active?.cwd.normalize('NFC') ?? null
  const {
    conversation: written,
    loading,
    error: conversationError,
  } = useConversation(listed ? activeId : null)
  const run = activeId ? runs.get(activeId) : undefined
  // Ce que le run n'a pas encore écrit (prompt parti, réponse en cours) s'ajoute à la conversation.
  const conversation = useMemo(
    () =>
      active
        ? withLiveAgents(withLive(written, run, { sessionId: active.id, cwd: active.cwd }), run)
        : written,
    [active, written, run],
  )
  /** Changer de session referme le détail d'agent ouvert et déplie les branches qui la cachent. */
  const selectSession = useCallback(
    (id: string) => {
      setActiveId(id)
      setSelectedAgent(null)
      revealFork(id)
    },
    [revealFork],
  )
  // Clic sur une notification : la session s'ouvre, barre des sessions révélée si elle était masquée.
  useEffect(() => {
    const open = (sessionId: string) => {
      setShowSessions(true)
      selectSession(sessionId)
    }
    const off = window.wally.onSelectSession(({ sessionId }) => open(sessionId))
    // Un clic arrivé avant le chargement de la fenêtre attend côté main : on le reprend ici.
    window.wally
      .takePendingSelection()
      .then((id) => id && open(id))
      .catch((e: unknown) => console.error('[notifications] sélection en attente illisible :', e))
    return off
  }, [selectSession])

  const agentCounts = useMemo(() => {
    const all = Object.values(conversation?.agents ?? {})
    return { total: all.length, running: all.filter((a) => a.status === 'running').length }
  }, [conversation])
  const openAgentPanel = useCallback((toolUseId: string) => {
    setSelectedAgent(toolUseId)
    setPanel('agents')
    setShowFiles(true)
  }, [])
  // Les actions des cartes sont stables (lecture par réf) ; les tâches passent par `tasksStore`.
  const live = useRef({ activeId, run, conversation })
  live.current = { activeId, run, conversation }
  const tasksStore = useMemo(() => new TasksStore(), [])
  useLayoutEffect(() => tasksStore.set(run?.tasks ?? []), [tasksStore, run?.tasks])
  const canStop = Boolean(run) && run?.phase !== 'closed'
  const controls = useMemo<AgentControls>(() => {
    const report = (promise: Promise<unknown> | undefined) => void promise?.catch(() => {})
    const agents = () => Object.values(live.current.conversation?.agents ?? {})
    return {
      tasks: tasksStore,
      canStop,
      stopAgent: (taskId) => {
        const id = live.current.activeId
        if (id) report(window.wally.stopTask(id, taskId))
      },
      stopAll: () => {
        const id = live.current.activeId
        if (id) report(window.wally.stopAllTasks(id))
      },
      openAgentPanel,
      agentStartedAt: (agentId) => agents().find((a) => a.agentId === agentId)?.startedAt,
      agentLabel: (agentId) => {
        const agent = agents().find((a) => a.agentId === agentId)
        const task = live.current.run?.tasks.find((t) => t.id === agentId)
        const type = agent?.agentType ?? task?.agentType
        const description = agent?.description ?? task?.description
        return [type, description].filter(Boolean).join(' · ') || undefined
      },
    }
  }, [canStop, openAgentPanel, tasksStore])
  const recentFolders = useMemo(() => recentCwds(sessions), [sessions])
  useWatchProject(root)
  const git = useGitStatus(root)
  const changed = useMemo(() => new Set(gitMarks(git).files.keys()), [git])
  const edited = useMemo(() => sessionEditedPaths(conversation, window.wally.homeDir), [conversation])
  const tabs = (activeId && tabsBySession[activeId]) || EMPTY_TABS
  const activePath = tabs.active

  const onTabs = useCallback(
    (action: TabsAction) => {
      if (activeId) dispatchTabs({ sessionId: activeId, action })
    },
    [activeId],
  )

  /** Ouvre un fichier dans un onglet, ou en aperçu rapide. */
  const openPath = useCallback(
    (
      rawPath: string,
      { line, mode, quickLook: peek }: { line?: number; mode?: TabMode; quickLook?: boolean },
    ) => {
      const path = absolutePath(rawPath, window.wally.homeDir)
      // Un numéro de ligne n'a de sens qu'en source (un Markdown s'ouvre sinon en aperçu).
      if (line && !mode) mode = 'source'
      if (peek) {
        setQuickLook({ path, mode: mode ?? defaultMode(path), ...(line ? { line } : {}) })
        return
      }
      setQuickLook(null)
      onTabs({
        type: 'open',
        path,
        initialMode: defaultMode(path),
        ...(mode ? { mode } : {}),
        ...(line ? { line } : {}),
        nonce: ++nonce.current,
      })
    },
    [onTabs],
  )

  const onOpenFromChat = useCallback(
    (path: string, line?: number, options?: OpenFileOptions) =>
      openPath(path, { ...(line ? { line } : {}), ...(options?.quickLook ? { quickLook: true } : {}) }),
    [openPath],
  )
  const onOpenFromPanel = useCallback(
    (path: string, request?: OpenRequest) =>
      openPath(path, {
        ...(request?.mode ? { mode: request.mode } : {}),
        ...(request?.quickLook ? { quickLook: true } : {}),
      }),
    [openPath],
  )

  const openInBrowser = useCallback(
    (path: string) => {
      window.wally.openInBrowser(path).catch((e: unknown) => showFlash(ipcErrorMessage(e), true))
    },
    [showFlash],
  )

  // Clic droit dans la colonne Fichiers : le navigateur pour une page HTML, Linky pour ce qu'il sait publier.
  const onFileContextMenu = useCallback(
    (path: string, kind: DirEntry['kind']) => {
      const target = linky ? publishTarget(path, kind) : null
      const items = [
        ...(kind === 'file' && isHtmlPage(path)
          ? [{ id: 'browser', label: 'Ouvrir dans le navigateur' }]
          : []),
        ...(target ? [{ id: 'linky', label: 'Publier avec Linky…' }] : []),
      ]
      if (items.length === 0) return
      window.wally.popupMenu(items).then(
        (choice) => {
          if (choice === 'browser') openInBrowser(path)
          else if (choice === 'linky') setLinkyTarget(target)
        },
        (e: unknown) => showFlash(ipcErrorMessage(e), true),
      )
    },
    [linky, showFlash, openInBrowser],
  )

  // Clic droit sur un lien de fichier du chat : même menu (chemin résolu comme à l'ouverture).
  const onLinkContextMenu = useCallback(
    (raw: string) => onFileContextMenu(absolutePath(raw, window.wally.homeDir), 'file'),
    [onFileContextMenu],
  )
  // Bouton « Publier » de la barre d'outils d'un onglet : sans menu, la modal s'ouvre directement.
  const onPublishTab = useCallback((path: string) => {
    const target = publishTarget(path, 'file')
    if (target) setLinkyTarget(target)
  }, [])

  // Export de la conversation affichée (direct compris) : fichier choisi dans la boîte native, ou presse-papier.
  const canExport = Boolean(active && conversation && conversation.items.length > 0)
  const exportConversation = useCallback(
    (mode: 'save' | 'copy' | 'html' | 'json') => {
      if (!active || !conversation) return
      const options = { title: active.title }
      const format = mode === 'html' || mode === 'json' ? mode : 'md'
      const content =
        format === 'html'
          ? conversationHtml(conversation, options)
          : format === 'json'
            ? conversationJson(conversation, options)
            : conversationMarkdown(conversation, options)
      const done =
        mode === 'copy'
          ? navigator.clipboard.writeText(content).then(() => showFlash('Conversation copiée'))
          : window.wally
              .saveText(exportFileName(active.id, active.cwd, format), content)
              .then((path) => path && showFlash('Conversation exportée'))
      done.catch((e: unknown) => showFlash(ipcErrorMessage(e), true))
    },
    [active, conversation, showFlash],
  )
  const listedId = listed?.id
  const listedLocked = listed?.live?.holder === 'terminal'
  const onRenameActive = useCallback(
    (title: string) => {
      if (!listedId) return
      window.wally.renameSession(listedId, title).catch((e: unknown) => showFlash(ipcErrorMessage(e), true))
    },
    [listedId, showFlash],
  )
  const onExportMenu = useCallback(() => {
    window.wally
      .popupMenu([
        { id: 'save', label: 'Enregistrer en Markdown…' },
        { id: 'html', label: 'Enregistrer en HTML…' },
        { id: 'json', label: 'Enregistrer en JSON…' },
        { id: 'copy', label: 'Copier en Markdown' },
      ])
      .then(
        (choice) =>
          (choice === 'save' || choice === 'copy' || choice === 'html' || choice === 'json') &&
          exportConversation(choice),
        (e: unknown) => showFlash(ipcErrorMessage(e), true),
      )
  }, [exportConversation, showFlash])

  // Un lien vers un dossier : pas d'onglet, on le montre dans l'arborescence.
  const onDirectory = useCallback(
    (path: string) => {
      onTabs({ type: 'close', path })
      setShowFiles(true)
      setPanel('files')
      requestAnimationFrame(() => filesPanel.current?.reveal(path))
    },
    [onTabs],
  )

  /** Session neuve dans `cwd` : un brouillon jusqu'au premier envoi. */
  const startSession = useCallback((cwd: string) => {
    const sessionId = crypto.randomUUID()
    setDraft({ sessionId, cwd: cwd.normalize('NFC') })
    setActiveId(sessionId)
    setSelectedAgent(null)
  }, [])
  // Déjà sur une session neuve et vide : on la garde (et le texte en cours avec), le focus va au prompt.
  const untouched = Boolean(active) && !listed && !run
  const newSessionHere = useCallback(() => {
    if (!root) return setChoosingFolder(true)
    if (untouched) onTabs({ type: 'activate', path: null })
    else startSession(root)
    setFocusPrompt((n) => n + 1)
  }, [root, untouched, startSession, onTabs])
  const openTerminal = useCallback(() => {
    if (root) window.wally.openTerminal(root).catch((e: unknown) => showFlash(ipcErrorMessage(e), true))
  }, [root, showFlash])

  // Une commande, qu'elle vienne du clavier ou du menu de l'app.
  const runCommand = useCallback(
    (command: MenuCommand) => {
      // La modal Linky garde toute la main : elle peut envoyer, ou montrer un mot de passe affiché une fois.
      if (linkyTarget) return
      // Une modale ouverte garde la main : seules ⌘K et ⌘, agissent (et ferment l'autre modale).
      if (command === 'open-palette' || command === 'open-settings') {
        setChoosingFolder(false)
        if (command === 'open-palette') {
          setSettingsOpen(false)
          return setPaletteOpen((v) => !v)
        }
        setPaletteOpen(false)
        return setSettingsOpen((v) => !v)
      }
      if (paletteOpen || settingsOpen || choosingFolder) return
      switch (command) {
        case 'toggle-sessions':
          return setShowSessions((v) => !v)
        case 'toggle-files':
          return setShowFiles((v) => !v)
        case 'search-file':
          // Colonne affichée : focus tout de suite (la frappe qui suit ne doit pas se perdre).
          if (filesPanel.current && panel === 'files') return filesPanel.current.focusSearch()
          setShowFiles(true)
          setPanel('files')
          return requestAnimationFrame(() => filesPanel.current?.focusSearch())
        case 'next-tab':
          return onTabs({ type: 'cycle', delta: 1 })
        case 'previous-tab':
          return onTabs({ type: 'cycle', delta: -1 })
        case 'new-session':
          return setChoosingFolder(true)
        case 'new-session-here':
          return newSessionHere()
        case 'close-tab':
          // ⌘W ferme l'onglet du fichier ; sur le chat, il ferme la fenêtre, comme partout sur Mac.
          if (activePath) return onTabs({ type: 'close', path: activePath })
          return window.close()
      }
    },
    [onTabs, activePath, panel, paletteOpen, settingsOpen, choosingFolder, linkyTarget, newSessionHere],
  )

  useEffect(() => window.wally.onMenuCommand(runCommand), [runCommand])

  // Raccourcis (affichés dans le menu, gérés ici) : ⌘B, ⌘⌥B (e.code, car ⌥B donne « ∫ » en
  // e.key), ⌘P, ⌘W, ⌃Tab / ⌘⇧] et ⌃⇧Tab / ⌘⇧[. L'aperçu rapide ouvert garde le clavier pour lui.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const command = keyCommand(e)
      if (!command) return
      if (quickLook) {
        // Pendant l'aperçu rapide : ⌘W le ferme, ⌘P le ferme et ouvre la recherche, le reste attend.
        if (command !== 'close-tab' && command !== 'search-file') return
        e.preventDefault()
        setQuickLook(null)
        if (command === 'search-file') runCommand(command)
        return
      }
      e.preventDefault()
      runCommand(command)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [runCommand, quickLook])

  // La barre de prompt de la session choisie dans la palette prend le focus une fois montée.
  useEffect(() => {
    if (!focusPrompt) return
    const frame = requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message pour Claude"]')?.focus()
      setFocusPrompt(0)
    })
    return () => cancelAnimationFrame(frame)
  }, [focusPrompt])

  const [promptControls, setPromptControls] = useState<SettingsControls | null>(null)

  const paletteActions = useMemo<PaletteAction[]>(() => {
    const list: PaletteAction[] = []
    const add = (id: string, label: string, icon: LucideIcon, run: () => void, shortcut?: string) =>
      list.push({ id, label, icon, run, ...(shortcut ? { shortcut } : {}) })
    const report = (promise: Promise<unknown>) =>
      void promise.catch((e: unknown) => showFlash(ipcErrorMessage(e), true))
    const sessionId = active?.id
    const written = Boolean(listed)
    const locked = listed?.live?.holder === 'terminal'
    // Ce qui arrête un travail en cours passe en tête.
    if (sessionId && isBusy(run))
      add('stop', 'Arrêter le tour', Octagon, () => report(window.wally.stopRun(sessionId)))
    if (sessionId && run?.tasks.some((t) => t.status === 'running')) {
      add('stop-all', 'Tout arrêter', Octagon, () => report(window.wally.stopAllTasks(sessionId)))
    }
    add('new', 'Nouvelle session', Plus, () => setChoosingFolder(true), '⌘N')
    if (root) {
      add('new-here', 'Nouvelle session dans ce dossier', MessageSquarePlus, newSessionHere, '⌘⇧N')
      add('terminal', 'Ouvrir le Terminal dans ce dossier', Terminal, openTerminal)
    }
    add(
      'toggle-sessions',
      'Afficher / masquer la barre des sessions',
      PanelLeft,
      () => setShowSessions((v) => !v),
      '⌘B',
    )
    add(
      'toggle-files',
      'Afficher / masquer la colonne de droite',
      PanelRight,
      () => setShowFiles((v) => !v),
      '⌘⌥B',
    )
    add('agents', 'Panneau Agents', Bot, () => {
      setPanel('agents')
      setShowFiles(true)
    })
    if (listed) {
      const isPinned = pinnedIds.includes(listed.id)
      add('pin', isPinned ? 'Désépingler la session' : 'Épingler la session', isPinned ? PinOff : Pin, () =>
        togglePinned(listed.id),
      )
    }
    if (listed && !locked) {
      add('rename', 'Renommer la session', PenLine, () => {
        setShowSessions(true)
        revealFork(listed.id)
        setRenameRequest({ id: listed.id, nonce: ++nonce.current })
      })
      add(
        'archive',
        listed.archived ? 'Désarchiver la session' : 'Archiver la session',
        listed.archived ? ArchiveRestore : Archive,
        () => report(window.wally.setSessionArchived(listed.id, !listed.archived)),
      )
    }
    if (sessionId && written && active) {
      add('resume', 'Reprendre au terminal (copier la commande)', SquareTerminal, () =>
        report(
          navigator.clipboard
            .writeText(resumeCommand(active.cwd, sessionId))
            .then(() => showFlash('Commande copiée')),
        ),
      )
    }
    if (sessionId && promptControls) {
      const icons = { mode: Shield, model: Cpu, effort: Gauge }
      for (const a of settingsActions(promptControls))
        add(
          a.id,
          a.current ? `${a.label} ✓` : a.label,
          icons[a.id.split(':')[0] as keyof typeof icons],
          a.run,
        )
    }
    if (canExport) {
      add('export-save', 'Exporter la conversation en Markdown…', Download, () => exportConversation('save'))
      add('export-html', 'Exporter la conversation en HTML…', Download, () => exportConversation('html'))
      add('export-json', 'Exporter la conversation en JSON…', Download, () => exportConversation('json'))
      add('export-copy', 'Copier la conversation en Markdown', Copy, () => exportConversation('copy'))
    }
    if (activePath && isHtmlPage(activePath)) {
      add('open-browser', 'Ouvrir le fichier dans le navigateur', ExternalLink, () =>
        openInBrowser(activePath),
      )
    }
    if (linky && activePath && isHtmlPage(activePath)) {
      add('linky-file', 'Publier le fichier avec Linky', Globe, () =>
        setLinkyTarget({ path: activePath, kind: 'file' }),
      )
    }
    if (linky && root) {
      add('linky-project', 'Publier le projet avec Linky', Globe, () =>
        setLinkyTarget({ path: root, kind: 'dir' }),
      )
    }
    const failure = (message: string) => showFlash(message, true)
    const up = update.state
    if (up.status === 'available' || up.status === 'ready' || up.status === 'error')
      add('update-install', 'Mettre à jour Wally', Download, () => update.install(failure))
    add('update-check', 'Rechercher une mise à jour', RefreshCw, () => {
      update.check(failure, (s) => {
        if (s.status === 'idle') showFlash('Aucune mise à jour trouvée.')
      })
      showFlash('Recherche d’une mise à jour…')
    })
    add('settings', 'Réglages…', Settings, () => setSettingsOpen(true), '⌘,')
    return list
  }, [
    update,
    active,
    listed,
    run,
    promptControls,
    showFlash,
    openInBrowser,
    newSessionHere,
    openTerminal,
    linky,
    activePath,
    root,
    canExport,
    exportConversation,
    pinnedIds,
    togglePinned,
    revealFork,
  ])

  return (
    <AgentControlsContext.Provider value={controls}>
      <FileMenuContext.Provider value={onLinkContextMenu}>
        <div className="flex h-full flex-col">
          <TitleBar />
          <ClaudeSetupBanner {...diagnostic} />
          <UpdateBanner
            state={update.state}
            busy={update.busy}
            dismissed={update.dismissed}
            onInstall={() => update.install((message) => showFlash(message, true))}
            onDismiss={update.dismiss}
          />
          <div className="flex min-h-0 flex-1">
            {showSessions && (
              <SessionsSidebar
                sessions={sessions}
                status={status}
                error={error}
                activeId={activeId}
                onSelect={selectSession}
                onNew={() => setChoosingFolder(true)}
                showAutomatic={showAutomatic}
                onShowAutomatic={setShowAutomatic}
                diagnostic={diagnostic}
                onOpenSettings={() => setSettingsOpen(true)}
                renameRequest={renameRequest}
                onRenameHandled={onRenameHandled}
                pinned={pinnedIds}
                onTogglePin={togglePinned}
                collapsedForks={forkGroups.collapsed}
                onToggleForks={forkGroups.toggle}
              />
            )}
            <ChatPane
              session={active}
              isNew={Boolean(active) && !listed}
              run={run}
              claudeReady={diagnostic.issue === null}
              conversation={conversation}
              loading={loading}
              error={conversationError}
              showSessions={showSessions}
              showFiles={showFiles}
              onToggleSessions={() => setShowSessions((v) => !v)}
              onToggleFiles={() => setShowFiles((v) => !v)}
              tabs={tabs}
              onTabs={onTabs}
              git={git}
              changed={changed}
              onOpenFile={onOpenFromChat}
              onDirectory={onDirectory}
              onOpenInBrowser={openInBrowser}
              onOpenTerminal={openTerminal}
              onNewSessionHere={newSessionHere}
              {...(linky ? { onPublish: onPublishTab } : {})}
              onPromptControls={setPromptControls}
              onBranched={followBranch}
              {...(listedId && !listedLocked ? { onRename: onRenameActive } : {})}
              {...(canExport ? { onExport: onExportMenu } : {})}
            />
            {showFiles && (
              <RightColumn
                panel={panel}
                onPanel={setPanel}
                agentCount={agentCounts.total}
                runningCount={agentCounts.running}
                files={
                  <FilesPanel
                    ref={filesPanel}
                    session={active}
                    git={git}
                    edited={edited}
                    activePath={activePath}
                    onOpen={onOpenFromPanel}
                    onContextMenu={onFileContextMenu}
                  />
                }
                agents={
                  <AgentsPanel
                    conversation={conversation}
                    selected={selectedAgent}
                    onSelect={setSelectedAgent}
                    onOpenFile={onOpenFromChat}
                  />
                }
              />
            )}
          </div>
          {choosingFolder && (
            <NewSessionDialog
              recent={recentFolders}
              onClose={() => setChoosingFolder(false)}
              onChoose={(cwd) => {
                startSession(cwd)
                setChoosingFolder(false)
              }}
            />
          )}
          {paletteOpen && (
            <CommandPalette
              actions={paletteActions}
              sessions={sessions}
              activeId={activeId}
              showAutomatic={showAutomatic}
              root={root}
              onClose={() => setPaletteOpen(false)}
              onSelectSession={(id) => {
                selectSession(id)
                setFocusPrompt((n) => n + 1)
              }}
              onOpenFile={(path) => openPath(path, {})}
            />
          )}
          {settingsOpen && (
            <SettingsDialog
              showAutomatic={showAutomatic}
              onShowAutomatic={setShowAutomatic}
              update={update}
              diagnostic={diagnostic}
              onClose={() => setSettingsOpen(false)}
            />
          )}
          {linkyTarget && linky && (
            <LinkyDialog target={linkyTarget} info={linky} onClose={() => setLinkyTarget(null)} />
          )}
          {flash && (
            <div
              role={flash.error ? 'alert' : 'status'}
              className={`pointer-events-none fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-md border border-line-strong bg-raised px-3 py-1.5 text-[12px] shadow-lg ${
                flash.error ? 'text-del' : 'text-ink'
              }`}
            >
              {flash.text}
            </div>
          )}
          {quickLook && active && (
            <QuickLook
              target={quickLook}
              cwd={active.cwd}
              watchedRoot={root}
              git={git}
              hasChanges={changed.has(quickLook.path)}
              onClose={() => setQuickLook(null)}
              onOpenInTab={(path, mode, line) => openPath(path, { mode, ...(line ? { line } : {}) })}
              onOpenFile={(path, line) => openPath(path, line ? { line } : {})}
            />
          )}
        </div>
      </FileMenuContext.Provider>
    </AgentControlsContext.Provider>
  )
}

function draftSummary(draft: { sessionId: string; cwd: string }): SessionSummary {
  return {
    id: draft.sessionId,
    title: 'Nouvelle session',
    cwd: draft.cwd,
    projectName: baseName(draft.cwd),
    lastActivity: Date.now(),
    archived: false,
    origin: 'app',
  }
}

/** Les dossiers des sessions récentes (hors automatiques), sans doublon, le plus récent d'abord. */
function recentCwds(sessions: SessionSummary[], limit = 8): string[] {
  const seen = new Set<string>()
  for (const s of sessions) {
    if (s.origin === 'automatic' || seen.has(s.cwd)) continue
    seen.add(s.cwd)
    if (seen.size === limit) break
  }
  return [...seen]
}

function keyCommand(e: KeyboardEvent): MenuCommand | null {
  if (e.metaKey && !e.shiftKey && !e.altKey && e.code === 'KeyN') return 'new-session'
  if (e.metaKey && e.shiftKey && !e.altKey && e.code === 'KeyN') return 'new-session-here'
  if (e.metaKey && e.code === 'KeyB') return e.altKey ? 'toggle-files' : 'toggle-sessions'
  if (e.metaKey && !e.shiftKey && !e.altKey && e.code === 'KeyP') return 'search-file'
  if (e.metaKey && !e.shiftKey && !e.altKey && e.code === 'KeyW') return 'close-tab'
  if (e.metaKey && !e.shiftKey && !e.altKey && e.code === 'KeyK') return 'open-palette'
  if (e.metaKey && !e.shiftKey && !e.altKey && e.code === 'Comma') return 'open-settings'
  if (e.ctrlKey && e.key === 'Tab') return e.shiftKey ? 'previous-tab' : 'next-tab'
  if (e.metaKey && e.shiftKey && e.code === 'BracketRight') return 'next-tab'
  if (e.metaKey && e.shiftKey && e.code === 'BracketLeft') return 'previous-tab'
  return null
}
