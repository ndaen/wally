import type { LiveState, SessionSummary } from '@shared/model'
import {
  Archive,
  ArchiveRestore,
  Bot,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  SquareTerminal,
} from 'lucide-react'
import { memo, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { sessionMenuEntries } from '../lib/contextMenu'
import { ipcErrorMessage } from '../lib/ipcError'
import { relativeTime } from '../lib/relativeTime'
import { authLabel, type DiagnosticControls } from '../state/diagnostic'
import { useHasDraft } from '../state/drafts'
import { type ForkRow, forkRows } from '../state/forks'
import { splitPinned } from '../state/pins'
import { type FilteredSession, filterSessions, type SessionsView, useContentSearch } from '../state/sessions'
import { useNow } from '../state/useNow'
import { RenameInput } from './RenameInput'

interface Props {
  sessions: SessionSummary[]
  status: 'loading' | 'ready' | 'error'
  error: string | null
  activeId: string | null
  onSelect: (id: string) => void
  /** « + » : nouvelle session (choix du dossier). */
  onNew: () => void
  /** Sessions automatiques (`claude -p`) visibles ; l'état vit dans l'App (aussi réglable dans les Réglages). */
  showAutomatic: boolean
  onShowAutomatic: (value: boolean) => void
  onOpenSettings: () => void
  diagnostic: DiagnosticControls
  /** Demande de renommage venue de la palette : passe la ligne de la session en édition. */
  renameRequest: { id: string; nonce: number } | null
  /** La demande a été prise en compte (ligne passée en édition) ou ne peut plus l'être. */
  onRenameHandled: () => void
  /** Ids des sessions épinglées (section « Épinglées » de la vue Récentes). */
  pinned: readonly string[]
  onTogglePin: (id: string) => void
  /** Ids des sessions dont les branches sont repliées. */
  collapsedForks: readonly string[]
  onToggleForks: (id: string) => void
}

/** Retrait d'une branche, par niveau ; au-delà de trois, la colonne est trop étroite. */
const FORK_INDENT = 12
const MAX_FORK_DEPTH = 3

export function SessionsSidebar({
  sessions,
  status,
  error,
  activeId,
  onSelect,
  onNew,
  showAutomatic,
  onShowAutomatic,
  onOpenSettings,
  diagnostic,
  renameRequest,
  onRenameHandled,
  pinned,
  onTogglePin,
  collapsedForks,
  onToggleForks,
}: Props) {
  const [view, setView] = useState<SessionsView>('recent')
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  /** Demande de renommage venue du menu clic droit. */
  const [menuRename, setMenuRename] = useState<{ id: string; nonce: number } | null>(null)
  const renameHandled = useCallback(() => {
    onRenameHandled()
    setMenuRename(null)
  }, [onRenameHandled])
  const contentHits = useContentSearch(query)
  const now = useNow()

  const visible = useMemo(
    () => filterSessions(sessions, { view, showAutomatic, query, contentHits }),
    [sessions, view, showAutomatic, query, contentHits],
  )
  // Une recherche donne une liste à plat ; sinon, chaque branche est sous sa source.
  const searching = query.trim() !== ''
  const sections = useMemo((): { pinned: Line[]; rest: Line[] } => {
    const pins = view === 'recent' ? pinned : []
    if (searching) return splitPinned(visible, pins)
    return forkRows(
      visible.map((v) => v.session),
      sessions,
      pins,
      collapsedForks,
    )
  }, [searching, visible, sessions, view, pinned, collapsedForks])
  const automaticCount = useMemo(
    () => sessions.filter((s) => s.origin === 'automatic' && s.archived === (view === 'archived')).length,
    [sessions, view],
  )
  // Une demande de renommage est consommée par la ligne ; si elle n'est pas montrée, on la rend visible.
  useEffect(() => {
    if (!renameRequest) return
    const target = sessions.find((s) => s.id === renameRequest.id)
    if (!target || target.live?.holder === 'terminal') return onRenameHandled()
    if (visible.some((v) => v.session.id === target.id)) return
    setQuery('')
    setView(target.archived ? 'archived' : 'recent')
    if (target.origin === 'automatic' && !showAutomatic) onShowAutomatic(true)
  }, [renameRequest, sessions, visible, showAutomatic, onShowAutomatic, onRenameHandled])
  const archivedCount = useMemo(() => sessions.filter((s) => s.archived).length, [sessions])

  const run = useCallback(async (action: () => Promise<void>) => {
    try {
      setNotice(null)
      await action()
    } catch (e) {
      setNotice(ipcErrorMessage(e))
    }
  }, [])
  const onRename = useCallback(
    (id: string, title: string) => run(() => window.wally.renameSession(id, title)),
    [run],
  )
  const onToggleArchive = useCallback(
    (session: SessionSummary) => run(() => window.wally.setSessionArchived(session.id, !session.archived)),
    [run],
  )

  // Menu natif (comme les autres clics droits) ; callback stable pour garder `SessionItem` mémoïsé.
  const openMenu = useCallback(
    (session: SessionSummary, isPinned: boolean) => {
      window.wally
        .popupMenu(
          sessionMenuEntries({
            archived: session.archived,
            pinned: isPinned,
            lockedByTerminal: session.live?.holder === 'terminal',
          }),
        )
        .then(
          (choice) => {
            if (choice === 'rename') setMenuRename({ id: session.id, nonce: Date.now() })
            else if (choice === 'pin') onTogglePin(session.id)
            else if (choice === 'archive') void onToggleArchive(session)
          },
          (e: unknown) => setNotice(ipcErrorMessage(e)),
        )
    },
    [onTogglePin, onToggleArchive],
  )

  const renderItem = ({ session, snippet, depth, forks, collapsed, hiddenWaiting }: Line) => (
    <SessionItem
      key={session.id}
      session={session}
      snippet={snippet}
      now={now}
      active={session.id === activeId}
      onSelect={onSelect}
      renameNonce={
        renameRequest?.id === session.id
          ? renameRequest.nonce
          : menuRename?.id === session.id
            ? menuRename.nonce
            : 0
      }
      onRenameHandled={renameHandled}
      onContextMenu={openMenu}
      onRename={onRename}
      onToggleArchive={onToggleArchive}
      pinned={pinned.includes(session.id)}
      onTogglePin={onTogglePin}
      depth={depth ?? 0}
      forks={forks ?? 0}
      forksCollapsed={collapsed ?? false}
      hiddenWaiting={hiddenWaiting ?? false}
      onToggleForks={onToggleForks}
    />
  )

  return (
    <aside aria-label="Sessions" className="flex w-[244px] shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-[52px] items-center justify-between pr-2.5 pl-4">
        <span className="text-[13px] font-semibold text-ink">Sessions</span>
        <button
          type="button"
          title="Nouvelle session (⌘N)"
          aria-label="Nouvelle session"
          onClick={onNew}
          className="grid size-7 place-items-center rounded-md text-ink-muted enabled:hover:bg-hover enabled:hover:text-ink disabled:opacity-40"
        >
          <Plus size={15} strokeWidth={1.75} />
        </button>
      </div>

      <label className="mx-2.5 flex h-8 items-center gap-2 rounded-md border border-line bg-app px-2.5 text-ink-muted focus-within:border-line-strong">
        <Search size={13} strokeWidth={1.75} />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('')
          }}
          placeholder="Rechercher…"
          className="min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none placeholder:text-ink-muted"
        />
      </label>

      <div className="flex items-center justify-between pt-4 pr-2.5 pb-1.5 pl-4">
        <span className="text-[10px] font-semibold tracking-[0.11em] text-ink-faint">
          {view === 'archived' ? 'ARCHIVÉES' : sections.pinned.length > 0 ? 'ÉPINGLÉES' : 'RÉCENTES'}
        </span>
        {automaticCount > 0 && (
          <button
            type="button"
            aria-pressed={showAutomatic}
            onClick={() => onShowAutomatic(!showAutomatic)}
            title={
              showAutomatic
                ? 'Masquer les sessions lancées par des scripts (claude -p)'
                : 'Afficher les sessions lancées par des scripts (claude -p)'
            }
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] ${
              showAutomatic ? 'bg-active text-ink' : 'text-ink-faint hover:text-ink-muted'
            }`}
          >
            <Bot size={11} strokeWidth={1.75} />
            auto · {automaticCount}
          </button>
        )}
      </div>

      {notice && (
        <div
          role="alert"
          className="mx-2.5 mb-1.5 rounded-md border border-line bg-app px-2.5 py-1.5 text-[11px] text-del"
        >
          {notice}
        </div>
      )}

      <nav aria-label="Liste des sessions" className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {status === 'loading' && <EmptyLine>Lecture des sessions…</EmptyLine>}
        {status === 'error' && <EmptyLine>Impossible de lire les sessions : {error}</EmptyLine>}
        {status === 'ready' && visible.length === 0 && (
          <EmptyLine>
            {query
              ? 'Aucune session ne correspond.'
              : view === 'archived'
                ? 'Aucune session archivée.'
                : 'Aucune session.'}
          </EmptyLine>
        )}
        {sections.pinned.map(renderItem)}
        {sections.pinned.length > 0 && sections.rest.length > 0 && (
          <p className="px-2 pt-3 pb-1.5 text-[10px] font-semibold tracking-[0.11em] text-ink-faint">
            RÉCENTES
          </p>
        )}
        {sections.rest.map(renderItem)}
      </nav>

      <footer className="flex items-center justify-between border-t border-line px-2.5 py-2">
        <button
          type="button"
          aria-pressed={view === 'archived'}
          onClick={() => setView((v) => (v === 'archived' ? 'recent' : 'archived'))}
          className={`flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[11.5px] hover:bg-hover hover:text-ink ${
            view === 'archived' ? 'bg-active text-ink' : 'text-ink-muted'
          }`}
        >
          <Archive size={13} strokeWidth={1.75} />
          Archivées{archivedCount > 0 ? ` · ${archivedCount}` : ''}
        </button>
        <div className="flex items-center gap-1">
          <ClaudeStatus diagnostic={diagnostic} />
          <button
            type="button"
            title="Réglages (⌘,)"
            aria-label="Réglages"
            onClick={onOpenSettings}
            className="grid size-7 place-items-center rounded-md text-ink-muted hover:bg-hover hover:text-ink"
          >
            <Settings size={14} strokeWidth={1.75} />
          </button>
        </div>
      </footer>
    </aside>
  )
}

function EmptyLine({ children }: { children: ReactNode }) {
  return <p className="px-3 py-6 text-center text-[11.5px] leading-relaxed text-ink-faint">{children}</p>
}

/** Une ligne : résultat de recherche (à plat) ou session dans l'arbre des branches. */
type Line = FilteredSession & Partial<ForkRow>

interface ItemProps {
  session: SessionSummary
  snippet?: string
  now: number
  active: boolean
  onSelect: (id: string) => void
  /** Change quand la palette demande de renommer cette session. */
  renameNonce: number
  onRenameHandled: () => void
  /** Clic droit sur la ligne : position du menu. */
  onContextMenu: (session: SessionSummary, pinned: boolean) => void
  onRename: (id: string, title: string) => Promise<void>
  onToggleArchive: (session: SessionSummary) => Promise<void>
  pinned: boolean
  onTogglePin: (id: string) => void
  depth: number
  /** Nombre de branches sous cette session ; 0 : pas de bouton de repli. */
  forks: number
  forksCollapsed: boolean
  /** Repliée alors qu'une branche attend une réponse. */
  hiddenWaiting: boolean
  onToggleForks: (id: string) => void
}

const SessionItem = memo(function SessionItem({
  session,
  snippet,
  now,
  active,
  onSelect,
  renameNonce,
  onRenameHandled,
  onContextMenu,
  onRename,
  onToggleArchive,
  pinned,
  onTogglePin,
  depth,
  forks,
  forksCollapsed,
  hiddenWaiting,
  onToggleForks,
}: ItemProps) {
  const [editing, setEditing] = useState(false)
  const hasDraft = useHasDraft(session.id)
  // Une session tenue par le terminal ne se modifie pas depuis Wally (spec §4-§5).
  const lockedByTerminal = session.live?.holder === 'terminal'
  useEffect(() => {
    if (!renameNonce) return
    if (!lockedByTerminal) setEditing(true)
    onRenameHandled()
  }, [renameNonce, lockedByTerminal, onRenameHandled])

  const forksLabel = forks > 1 ? `${forks} branches` : '1 branche'
  const row = (
    <div
      className={`group relative mb-px rounded-md ${active ? 'bg-active' : 'hover:bg-hover'}`}
      aria-current={active ? 'true' : undefined}
    >
      {active && <span className="absolute top-2.5 bottom-2.5 left-0 w-[2px] rounded-full bg-accent" />}
      {editing ? (
        <RenameInput
          initial={session.title}
          onCancel={() => setEditing(false)}
          onSubmit={async (title) => {
            setEditing(false)
            if (title && title !== session.title) await onRename(session.id, title)
          }}
        />
      ) : (
        <button
          type="button"
          // Un double-clic renomme : son 2ᵉ clic ne rouvre pas la session une seconde fois.
          onContextMenu={(e) => {
            e.preventDefault()
            onContextMenu(session, pinned)
          }}
          onClick={(e) => e.detail < 2 && onSelect(session.id)}
          onDoubleClick={() => !lockedByTerminal && setEditing(true)}
          title={lockedByTerminal ? undefined : 'Double-clic pour renommer'}
          className="block w-full py-2.5 pr-2.5 pl-3 text-left"
        >
          <span className="flex items-baseline justify-between gap-2">
            <span
              data-testid="session-title"
              className={`truncate text-[13px] font-medium ${active ? 'text-ink-strong' : 'text-[#c8c9cd]'}`}
            >
              {session.title}
            </span>
            {/* Même condition que les icônes, qui prennent sa place (largeur minimale : la leur). Elles sont
                transparentes, pas retirées : en `display: none`, Tab les perdrait en y entrant. */}
            <span
              data-testid="session-date"
              className="shrink-0 text-[11px] text-[#63666d] group-hover:min-w-[50px] group-hover:opacity-0 group-has-focus-visible:min-w-[50px] group-has-focus-visible:opacity-0"
            >
              {relativeTime(session.lastActivity, now)}
            </span>
          </span>
          <span className="mt-1 flex items-center gap-1.5 text-[11.5px] text-ink-muted">
            <GitBranch size={11} strokeWidth={1.75} className="shrink-0" />
            <span className="truncate">{session.projectName}</span>
            {/* Le retrait ne se voit pas à VoiceOver. */}
            {depth > 0 && <span className="sr-only">branche, niveau {depth}</span>}
            {session.origin === 'automatic' && (
              <span className="shrink-0 text-[10px] text-ink-faint">auto</span>
            )}
            {/* Session affichée : son texte est déjà sous les yeux, dans la barre. */}
            {hasDraft && !active && (
              <span title="Texte écrit, pas encore envoyé" className="shrink-0 text-[10.5px] text-accent-ink">
                Brouillon
              </span>
            )}
            <LiveBadge live={session.live} />
          </span>
          {snippet && (
            <span className="mt-1 line-clamp-2 block text-[11px] leading-snug text-ink-faint">{snippet}</span>
          )}
        </button>
      )}
      {!editing && (
        <button
          type="button"
          onClick={() => onTogglePin(session.id)}
          title={pinned ? 'Désépingler' : 'Épingler'}
          aria-label={pinned ? `Désépingler « ${session.title} »` : `Épingler « ${session.title} »`}
          className={`absolute top-2 grid size-6 place-items-center rounded text-ink-muted opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 hover:bg-selected hover:text-ink ${
            lockedByTerminal ? 'right-2' : 'right-9'
          }`}
        >
          {pinned ? <PinOff size={13} strokeWidth={1.75} /> : <Pin size={13} strokeWidth={1.75} />}
        </button>
      )}
      {!editing && !lockedByTerminal && (
        <button
          type="button"
          onClick={() => void onToggleArchive(session)}
          title={session.archived ? 'Désarchiver' : 'Archiver'}
          aria-label={session.archived ? `Désarchiver « ${session.title} »` : `Archiver « ${session.title} »`}
          className="absolute top-2 right-2 grid size-6 place-items-center rounded text-ink-muted opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 hover:bg-selected hover:text-ink"
        >
          {session.archived ? (
            <ArchiveRestore size={13} strokeWidth={1.75} />
          ) : (
            <Archive size={13} strokeWidth={1.75} />
          )}
        </button>
      )}
    </div>
  )
  return (
    <div style={depth > 0 ? { marginLeft: Math.min(depth, MAX_FORK_DEPTH) * FORK_INDENT } : undefined}>
      {row}
      {forks > 0 && (
        <button
          type="button"
          aria-expanded={!forksCollapsed}
          aria-label={`${forksLabel} de « ${session.title} »${hiddenWaiting ? ', une attend ta réponse' : ''}`}
          title={hiddenWaiting ? 'Une branche attend ta réponse' : undefined}
          onClick={() => onToggleForks(session.id)}
          className="mb-1 ml-2 flex items-center gap-1 rounded px-1 py-0.5 text-[11px] text-ink-faint hover:bg-hover hover:text-ink"
        >
          {forksCollapsed ? (
            <ChevronRight size={12} strokeWidth={1.75} aria-hidden />
          ) : (
            <ChevronDown size={12} strokeWidth={1.75} aria-hidden />
          )}
          {forksLabel}
          {hiddenWaiting && <span aria-hidden className="ml-0.5 size-1.5 rounded-full bg-warn" />}
        </button>
      )}
    </div>
  )
})

const WAITING_FOR: Record<string, string> = {
  'permission prompt': 'permission',
  'input needed': 'question',
  'dialog open': 'menu ouvert',
}

function liveLabel(live: LiveState): string {
  const where =
    live.holder === 'terminal'
      ? 'Ouverte dans le terminal'
      : live.holder === 'wally'
        ? 'Ouverte dans Wally'
        : 'Ouverte dans un autre programme'
  const what =
    live.status === 'busy'
      ? 'Claude travaille'
      : live.status === 'waiting'
        ? `attend ta réponse${live.waitingFor ? ` (${WAITING_FOR[live.waitingFor] ?? live.waitingFor})` : ''}`
        : 'en pause'
  return `${where} — ${what}`
}

function LiveBadge({ live }: { live?: LiveState }) {
  if (!live) return null
  const label = liveLabel(live)
  const tone = live.status === 'waiting' ? 'warn' : live.status === 'busy' ? 'ok' : 'idle'
  if (live.holder === 'terminal') {
    return (
      <span
        title={label}
        className={`ml-auto flex items-center ${tone === 'warn' ? 'text-warn' : tone === 'ok' ? 'text-ok' : 'text-ink-muted'}`}
      >
        <SquareTerminal size={12} strokeWidth={1.75} aria-label={label} />
      </span>
    )
  }
  return (
    <span
      title={label}
      role="img"
      aria-label={label}
      className={`ml-auto size-1.5 shrink-0 rounded-full ${tone === 'warn' ? 'bg-warn' : tone === 'ok' ? 'bg-ok' : 'bg-ink-faint'}`}
    />
  )
}

/** Petit voyant : CLI trouvé et connecté (diagnostic du processus principal). */
function ClaudeStatus({ diagnostic: { diag, issue } }: { diagnostic: DiagnosticControls }) {
  if (!diag) return null
  const ready = issue === null
  const title = [
    diag.cli.version ? `CLI : ${diag.cli.version}` : `CLI introuvable (${diag.cli.path})`,
    `Connexion : ${authLabel(diag)}`,
    `Wally ${diag.appVersion} · Electron ${diag.electronVersion}`,
  ].join('\n')
  return (
    <span
      data-testid="claude-status"
      data-ready={ready}
      title={title}
      className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[11px] whitespace-nowrap text-ink-muted"
    >
      <span className={`size-1.5 rounded-full ${ready ? 'bg-ok' : 'bg-warn'}`} />
      {ready ? 'Claude prêt' : issue === 'missing' ? 'CLI introuvable' : 'Non connecté'}
    </span>
  )
}
