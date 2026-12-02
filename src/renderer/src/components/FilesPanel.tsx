import type { DirEntry, GitChange, GitStatus } from '@shared/files'
import type { SessionSummary } from '@shared/model'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Folder,
  FolderOpen,
  GitBranch,
  GitCompareArrows,
  Search,
  Sparkles,
} from 'lucide-react'
import {
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { baseName, dirName, relativeTo } from '../lib/path'
import { useFileSearch } from '../state/files'
import type { TabMode } from '../state/tabs'
import { collapseTree, type TreeRow, useFileTree } from '../state/tree'
import { fileIcon } from './fileIcons'
import { GIT_BADGES, type GitMarks, gitMarks } from './gitBadges'

export interface OpenRequest {
  mode?: TabMode
  /** ⌥-clic ou barre espace : aperçu rapide (modal) au lieu d'un onglet. */
  quickLook?: boolean
}

export interface FilesPanelHandle {
  focusSearch(): void
  /** Déplie l'arborescence jusqu'à `path` et le met en évidence. */
  reveal(path: string): void
}

interface Props {
  session: SessionSummary | undefined
  git: GitStatus | null
  /** Fichiers modifiés par Claude dans cette session : en tête des changements, marqués. */
  edited: ReadonlySet<string>
  /** Fichier de l'onglet actif : surligné et révélé dans l'arborescence. */
  activePath: string | null
  onOpen(path: string, request?: OpenRequest): void
  /** Clic droit sur un fichier ou un dossier (menu contextuel, décidé par l'app). */
  onContextMenu(path: string, kind: DirEntry['kind']): void
  ref?: Ref<FilesPanelHandle>
}

const ROW_HEIGHT = 24
const INDENT = 14

/** Colonne des fichiers (spec §3) : arborescence du projet, recherche, changements Git et branche. */
export function FilesPanel({ session, git, edited, activePath, onOpen, onContextMenu, ref }: Props) {
  const root = session?.cwd ?? null
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const resultsRef = useRef<ResultsHandle>(null)
  const marks = useMemo(() => gitMarks(git), [git])
  // Ce que l'arborescence doit montrer : le fichier de l'onglet actif, ou un dossier demandé.
  const [revealTarget, setRevealTarget] = useState<{ path: string; nonce: number } | null>(null)

  useEffect(() => {
    if (activePath) setRevealTarget((prev) => ({ path: activePath, nonce: (prev?.nonce ?? 0) + 1 }))
  }, [activePath])

  useImperativeHandle(ref, () => ({
    focusSearch: () => {
      searchRef.current?.focus()
      searchRef.current?.select()
    },
    reveal: (path) => {
      setQuery('')
      setRevealTarget((prev) => ({ path, nonce: (prev?.nonce ?? 0) + 1 }))
    },
  }))

  // Autre session : la recherche repart de zéro.
  useEffect(() => {
    void root
    setQuery('')
  }, [root])

  return (
    <aside aria-label="Fichiers" className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[52px] shrink-0 items-center justify-between pr-2.5 pl-4">
        <div className="min-w-0 truncate text-[12.5px] font-medium text-ink">
          {session?.projectName ?? '—'}
        </div>
        {root && (
          <button
            type="button"
            title="Tout replier"
            aria-label="Tout replier"
            onClick={() => {
              setQuery('')
              collapseTree(root)
            }}
            className="grid size-7 place-items-center rounded-md text-ink-muted hover:bg-hover hover:text-ink"
          >
            <ChevronsDownUp size={14} strokeWidth={1.75} />
          </button>
        )}
      </div>

      {root && (
        <label className="mx-2.5 mb-1.5 flex h-8 shrink-0 items-center gap-2 rounded-md border border-line bg-app px-2.5 text-ink-muted focus-within:border-line-strong">
          <Search size={13} strokeWidth={1.75} />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('')
              else if (e.key === 'ArrowDown') {
                e.preventDefault()
                resultsRef.current?.focus()
              } else if (e.key === 'Enter') resultsRef.current?.openFirst(e.altKey)
            }}
            placeholder="Rechercher un fichier…"
            aria-label="Rechercher un fichier"
            className="min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none placeholder:text-ink-muted"
          />
          <kbd className="rounded-[3px] border border-[#383a40] px-1 font-sans text-[10px] text-[#666970]">
            ⌘P
          </kbd>
        </label>
      )}

      <div className="relative min-h-0 flex-1">
        {!root ? (
          <Note>Aucune session ouverte.</Note>
        ) : query.trim() ? (
          <SearchResults
            ref={resultsRef}
            root={root}
            query={query}
            marks={marks}
            onOpen={onOpen}
            onContextMenu={onContextMenu}
            onExit={() => searchRef.current?.focus()}
          />
        ) : (
          <ProjectTree
            key={root}
            root={root}
            marks={marks}
            activePath={activePath}
            revealTarget={revealTarget}
            onOpen={onOpen}
            onContextMenu={onContextMenu}
          />
        )}
      </div>

      {git && (
        <ChangesSection
          git={git}
          root={root}
          edited={edited}
          activePath={activePath}
          onOpen={onOpen}
          onContextMenu={onContextMenu}
        />
      )}
      {git && <BranchFooter git={git} />}
    </aside>
  )
}

// ─── Arborescence ───────────────────────────────────────────────────────────

function ProjectTree({
  root,
  marks,
  activePath,
  revealTarget,
  onOpen,
  onContextMenu,
}: {
  root: string
  marks: GitMarks
  activePath: string | null
  revealTarget: { path: string; nonce: number } | null
  onOpen: Props['onOpen']
  onContextMenu: Props['onContextMenu']
}) {
  const { rows, toggle, reveal } = useFileTree(root)
  const [focused, setFocused] = useState<string | null>(null)
  const list = useRef<VirtuosoHandle>(null)
  const pendingScroll = useRef<string | null>(null)

  // Onglet actif ou dossier demandé : déplier jusqu'à lui, puis le faire défiler à l'écran.
  useEffect(() => {
    if (!revealTarget) return
    reveal(revealTarget.path)
    pendingScroll.current = revealTarget.path
  }, [revealTarget, reveal])

  useEffect(() => {
    const target = pendingScroll.current
    if (!target) return
    const index = rows.findIndex((r) => r.path === target)
    if (index < 0) return
    pendingScroll.current = null
    list.current?.scrollIntoView({ index, align: 'center' })
    setFocused(target)
  }, [rows])

  const focusIndex = Math.max(
    0,
    rows.findIndex((r) => r.path === focused),
  )

  const moveTo = (index: number) => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, index))]
    if (!row) return
    setFocused(row.path)
    list.current?.scrollIntoView({ index: rows.indexOf(row) })
  }

  const activate = (row: TreeRow, e: { altKey: boolean }) => {
    setFocused(row.path)
    if (row.kind === 'dir') toggle(row.path)
    else onOpen(row.path, { quickLook: e.altKey })
  }

  // Navigation au clavier d'un arbre ARIA : flèches, Entrée, et barre espace pour l'aperçu rapide.
  const onKeyDown = (e: KeyboardEvent) => {
    const row = rows[focusIndex]
    if (!row) return
    const parentIndex = () => rows.findIndex((r) => r.path === dirName(row.path))
    switch (e.key) {
      case 'ArrowDown':
        moveTo(focusIndex + 1)
        break
      case 'ArrowUp':
        moveTo(focusIndex - 1)
        break
      case 'Home':
        moveTo(0)
        break
      case 'End':
        moveTo(rows.length - 1)
        break
      case 'ArrowRight':
        if (row.kind !== 'dir') return
        if (!row.expanded) toggle(row.path, true)
        else moveTo(focusIndex + 1)
        break
      case 'ArrowLeft':
        if (row.kind === 'dir' && row.expanded) toggle(row.path, false)
        else if (row.depth > 0) moveTo(parentIndex())
        break
      case 'Enter':
        activate(row, e)
        break
      case ' ':
        if (row.kind === 'dir') toggle(row.path)
        else onOpen(row.path, { quickLook: true })
        break
      default:
        return
    }
    e.preventDefault()
  }

  return (
    <div className="flex h-full flex-col">
      <div
        role="tree"
        aria-label="Arborescence du projet"
        tabIndex={0}
        onKeyDown={onKeyDown}
        aria-activedescendant={rows[focusIndex] ? rowId(rows[focusIndex].path) : undefined}
        className="group/tree min-h-0 flex-1 outline-none"
      >
        <Virtuoso
          ref={list}
          data={rows}
          fixedItemHeight={ROW_HEIGHT}
          computeItemKey={(_, row) => row.path}
          className="h-full"
          itemContent={(_, row) => (
            <TreeItem
              row={row}
              focused={row.path === rows[focusIndex]?.path}
              active={row.path === activePath}
              mark={
                row.kind === 'dir'
                  ? marks.dirs.has(row.path)
                    ? 'dir'
                    : undefined
                  : marks.files.get(row.path)
              }
              onClick={(e) => activate(row, e)}
              onContextMenu={(e) => {
                e.preventDefault()
                setFocused(row.path)
                onContextMenu(row.path, row.kind)
              }}
            />
          )}
        />
      </div>
    </div>
  )
}

const rowId = (path: string) => `tree-${encodeURIComponent(path)}`

function TreeItem({
  row,
  focused,
  active,
  mark,
  onClick,
  onContextMenu,
}: {
  row: TreeRow
  focused: boolean
  active: boolean
  mark: GitChange['status'] | 'dir' | undefined
  onClick: (e: MouseEvent) => void
  onContextMenu: (e: MouseEvent) => void
}) {
  const isDir = row.kind === 'dir'
  const { Icon, tint } = isDir
    ? { Icon: row.expanded ? FolderOpen : Folder, tint: 'text-ink-muted' }
    : fileIcon(row.path)
  const badge = mark && mark !== 'dir' ? GIT_BADGES[mark] : undefined
  return (
    // biome-ignore lint/a11y/useFocusableInteractive: le focus est porté par l'arbre (aria-activedescendant).
    // biome-ignore lint/a11y/useKeyWithClickEvents: le clavier est géré par l'arbre.
    <div
      id={rowId(row.path)}
      role="treeitem"
      aria-level={row.depth + 1}
      aria-expanded={isDir ? row.expanded : undefined}
      aria-selected={active}
      title={row.error ?? (row.symlink ? `${row.path} (lien symbolique)` : row.path)}
      onClick={onClick}
      onContextMenu={onContextMenu}
      style={{ height: ROW_HEIGHT, paddingLeft: 8 + row.depth * INDENT }}
      className={`relative flex cursor-default items-center gap-1.5 pr-2.5 text-[12px] ${
        active ? 'bg-selected text-ink-strong' : 'text-ink-body hover:bg-hover'
      } ${focused ? 'group-focus/tree:outline group-focus/tree:outline-1 group-focus/tree:-outline-offset-1 group-focus/tree:outline-accent/60' : ''}`}
    >
      {active && <span className="absolute inset-y-0 left-0 w-[2px] bg-accent" />}
      <span className="grid w-3 shrink-0 place-items-center text-ink-faint">
        {isDir &&
          (row.expanded ? (
            <ChevronDown size={12} strokeWidth={2} />
          ) : (
            <ChevronRight size={12} strokeWidth={2} />
          ))}
      </span>
      <Icon size={13} strokeWidth={1.6} className={`shrink-0 ${tint}`} />
      <span
        className={`min-w-0 flex-1 truncate ${row.ignored ? 'text-ink-faint' : ''} ${badge ? badge.className : ''} ${
          row.symlink ? 'italic' : ''
        }`}
      >
        {row.name}
      </span>
      {row.loading && <span className="text-[10px] text-ink-faint">…</span>}
      {row.error && <span className="text-[10px] text-del">!</span>}
      {badge && (
        <span title={badge.label} className={`shrink-0 font-mono text-[10px] ${badge.className}`}>
          {badge.letter}
        </span>
      )}
      {mark === 'dir' && !row.expanded && <span className="size-1 shrink-0 rounded-full bg-warn/70" />}
    </div>
  )
}

// ─── Recherche ──────────────────────────────────────────────────────────────

interface ResultsHandle {
  focus(): void
  openFirst(quickLook: boolean): void
}

function SearchResults({
  root,
  query,
  marks,
  onOpen,
  onContextMenu,
  onExit,
  ref,
}: {
  root: string
  query: string
  marks: GitMarks
  onOpen: Props['onOpen']
  onContextMenu: Props['onContextMenu']
  onExit(): void
  ref: Ref<ResultsHandle>
}) {
  const { result, error, searching } = useFileSearch(root, query)
  const [selected, setSelected] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void result
    setSelected(0)
  }, [result])

  useImperativeHandle(ref, () => ({
    focus: () => listRef.current?.focus(),
    openFirst: (quickLook) => {
      const first = result.paths[0]
      if (first) onOpen(first, { quickLook })
    },
  }))

  const onKeyDown = (e: KeyboardEvent) => {
    const path = result.paths[selected]
    if (e.key === 'ArrowDown') setSelected((i) => Math.min(result.paths.length - 1, i + 1))
    else if (e.key === 'ArrowUp') {
      if (selected === 0) onExit()
      else setSelected((i) => i - 1)
    } else if (e.key === 'Enter' && path) onOpen(path, { quickLook: e.altKey })
    else if (e.key === ' ' && path) onOpen(path, { quickLook: true })
    else if (e.key === 'Escape') onExit()
    else return
    e.preventDefault()
  }

  if (error) return <Note>{error}</Note>
  if (!searching && result.paths.length === 0) return <Note>Aucun fichier ne correspond.</Note>

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label="Fichiers trouvés"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="group/results h-full overflow-y-auto pb-2 outline-none"
    >
      {result.paths.map((path, i) => {
        const rel = relativeTo(path, root) ?? path
        const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
        const { Icon, tint } = fileIcon(path)
        const status = marks.files.get(path)
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: le clavier est géré par la liste.
          <div
            key={path}
            role="option"
            tabIndex={-1}
            aria-selected={i === selected}
            title={path}
            onClick={(e) => onOpen(path, { quickLook: e.altKey })}
            onContextMenu={(e) => {
              e.preventDefault()
              setSelected(i)
              onContextMenu(path, 'file')
            }}
            onMouseMove={() => setSelected(i)}
            className={`flex h-[26px] cursor-default items-center gap-1.5 px-3 text-[12px] ${
              i === selected ? 'bg-hover group-focus/results:bg-active' : ''
            }`}
          >
            <Icon size={13} strokeWidth={1.6} className={`shrink-0 ${tint}`} />
            <span className={`shrink-0 ${status ? GIT_BADGES[status].className : 'text-ink-body'}`}>
              {baseName(path)}
            </span>
            <span className="min-w-0 truncate font-mono text-[10.5px] text-ink-faint">{dir}</span>
          </div>
        )
      })}
      {result.truncated && (
        <p className="px-3 pt-2 text-[10.5px] leading-snug text-ink-faint">
          Projet très volumineux : la recherche ne couvre qu’une partie des fichiers.
        </p>
      )}
    </div>
  )
}

// ─── Changements Git ────────────────────────────────────────────────────────

function ChangesSection({
  git,
  root,
  edited,
  activePath,
  onOpen,
  onContextMenu,
}: {
  git: GitStatus
  root: string | null
  edited: ReadonlySet<string>
  activePath: string | null
  onOpen: Props['onOpen']
  onContextMenu: Props['onContextMenu']
}) {
  const [open, setOpen] = useState(true)
  const count = git.changes.length
  // Ce que la session a touché d'abord, le reste du dépôt ensuite (tri stable).
  const changes = useMemo(
    () => [...git.changes].sort((a, b) => Number(edited.has(b.path)) - Number(edited.has(a.path))),
    [git.changes, edited],
  )
  return (
    <section aria-label="Changements" className="flex max-h-[40%] shrink-0 flex-col border-t border-line">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 shrink-0 items-center gap-2 pr-3 pl-4 text-[12px] text-ink hover:text-ink-strong"
      >
        <GitCompareArrows size={13} strokeWidth={1.75} className="text-ink-muted" />
        <span className="flex-1 text-left font-medium">Changements</span>
        {count > 0 && (
          <span className="grid h-4 min-w-4 place-items-center rounded-full bg-active px-1 text-[10px] text-ink-soft">
            {git.truncated ? `${count}+` : count}
          </span>
        )}
        {open ? <ChevronDown size={12} strokeWidth={2} /> : <ChevronRight size={12} strokeWidth={2} />}
      </button>
      {open && (
        <ul className="min-h-0 overflow-y-auto pb-1.5">
          {count === 0 && <li className="px-4 pb-1 text-[11px] text-ink-faint">Aucun changement.</li>}
          {changes.map((change) => {
            const badge = GIT_BADGES[change.status]
            const shown = (root && relativeTo(change.path, root)) || change.relPath
            const dir = shown.includes('/') ? shown.slice(0, shown.lastIndexOf('/')) : ''
            const active = change.path === activePath
            return (
              <li key={change.path}>
                <button
                  type="button"
                  title={`${badge.label} : ${change.relPath}${change.oldPath ? ` (avant : ${change.oldPath})` : ''}`}
                  onClick={(e) => onOpen(change.path, { mode: 'changes', quickLook: e.altKey })}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    // Un fichier supprimé n'existe plus sur le disque : rien à en faire.
                    if (change.status !== 'deleted') onContextMenu(change.path, 'file')
                  }}
                  className={`flex h-[22px] w-full items-center gap-2 pr-3 pl-4 text-left font-mono text-[10.5px] ${
                    active ? 'bg-selected' : 'hover:bg-hover'
                  }`}
                >
                  <span className={`w-2.5 shrink-0 ${badge.className}`}>{badge.letter}</span>
                  {/* Le nom d'abord, le dossier ensuite : un long chemin ne cache jamais le fichier. */}
                  <span
                    className={`max-w-[70%] shrink-0 truncate ${
                      change.status === 'deleted' ? 'text-ink-muted line-through' : 'text-ink-body'
                    }`}
                  >
                    {baseName(shown)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-ink-faint">{dir}</span>
                  {edited.has(change.path) && (
                    <Sparkles
                      size={10}
                      strokeWidth={2}
                      aria-label="Modifié par Claude dans cette session"
                      className="shrink-0 text-accent-ink"
                    >
                      <title>Modifié par Claude dans cette session</title>
                    </Sparkles>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function BranchFooter({ git }: { git: GitStatus }) {
  const count = git.changes.length
  return (
    <div className="flex h-8 shrink-0 items-center gap-1.5 border-t border-line px-4 text-[10.5px] text-ink-faint">
      <GitBranch size={11} strokeWidth={1.75} />
      <span
        className="min-w-0 truncate text-ink-muted"
        title={git.branch ?? `HEAD détachée (${git.head ?? '?'})`}
      >
        {git.branch ?? `HEAD détachée · ${git.head ?? '?'}`}
      </span>
      {git.ahead > 0 && (
        <span title={`${git.ahead} commit(s) à pousser`} className="flex items-center">
          <ArrowUp size={10} strokeWidth={2} />
          {git.ahead}
        </span>
      )}
      {git.behind > 0 && (
        <span title={`${git.behind} commit(s) à récupérer`} className="flex items-center">
          <ArrowDown size={10} strokeWidth={2} />
          {git.behind}
        </span>
      )}
      <span className="ml-auto shrink-0">
        {count === 0 ? 'à jour' : `${git.truncated ? `${count}+` : count} changement${count > 1 ? 's' : ''}`}
      </span>
    </div>
  )
}

function Note({ children }: { children: string }) {
  return <p className="px-4 pt-3 text-[11.5px] leading-relaxed text-ink-faint">{children}</p>
}
