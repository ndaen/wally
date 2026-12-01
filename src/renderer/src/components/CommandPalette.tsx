import type { SessionSummary } from '@shared/model'
import { File as FileIcon, GitBranch, type LucideIcon, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { tildify } from '../lib/format'
import { rankBy } from '../lib/palette'
import { baseName } from '../lib/path'
import { useFileSearch } from '../state/files'
import { filterSessions, useContentSearch } from '../state/sessions'

export interface PaletteAction {
  id: string
  label: string
  /** Raccourci affiché tel quel (« ⌘B »). */
  shortcut?: string
  icon: LucideIcon
  run: () => void
}

interface Props {
  actions: PaletteAction[]
  sessions: SessionSummary[]
  activeId: string | null
  /** Sessions automatiques (`claude -p`) montrées dans la barre : elles le sont aussi ici. */
  showAutomatic: boolean
  /** Racine du projet de la session active (recherche de fichiers), ou `null`. */
  root: string | null
  onClose: () => void
  onSelectSession: (id: string) => void
  onOpenFile: (path: string) => void
}

type Entry =
  | { kind: 'action'; key: string; action: PaletteAction }
  | { kind: 'session'; key: string; session: SessionSummary; snippet?: string }
  | { kind: 'file'; key: string; path: string }

const GROUP_LABEL = { action: 'ACTIONS', session: 'SESSIONS', file: 'FICHIERS' } as const
const LIMITS = { idleActions: 6, idleSessions: 5, sessions: 8, files: 8 }

/** Palette ⌘K : actions, sessions (titre puis contenu) et fichiers du projet, dans une seule liste au clavier. */
export function CommandPalette({
  actions,
  sessions,
  activeId,
  showAutomatic,
  root,
  onClose,
  onSelectSession,
  onOpenFile,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const contentHits = useContentSearch(query)
  const { result: files } = useFileSearch(root, query)
  const searching = query.trim().length > 0

  useEffect(() => {
    const previous = document.activeElement
    const el = dialog.current
    if (el && !el.open) el.showModal()
    return () => {
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  const entries = useMemo<Entry[]>(() => {
    const shownActions = rankBy(actions, query, (a) => a.label).slice(
      0,
      searching ? undefined : LIMITS.idleActions,
    )
    const shownSessions = filterSessions(sessions, {
      view: 'all',
      showAutomatic,
      query,
      contentHits,
    }).slice(0, searching ? LIMITS.sessions : LIMITS.idleSessions)
    return [
      ...shownActions.map((action): Entry => ({ kind: 'action', key: `a:${action.id}`, action })),
      ...shownSessions.map(
        ({ session, snippet }): Entry => ({
          kind: 'session',
          key: `s:${session.id}`,
          session,
          ...(snippet ? { snippet } : {}),
        }),
      ),
      ...files.paths.slice(0, LIMITS.files).map((path): Entry => ({ kind: 'file', key: `f:${path}`, path })),
    ]
  }, [actions, sessions, query, contentHits, files, searching, showAutomatic])

  // Le curseur reste dans la liste quand elle raccourcit.
  const active = Math.min(cursor, Math.max(entries.length - 1, 0))
  const activeKey = entries[active]?.key
  useEffect(() => {
    if (!activeKey) return
    const el = list.current?.querySelector(`[data-key="${CSS.escape(activeKey)}"]`)
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [activeKey])

  const activate = (entry: Entry | undefined) => {
    if (!entry) return
    onClose()
    // Après la fermeture : le focus rendu par la palette ne doit pas voler celui de l'action.
    requestAnimationFrame(() => {
      if (entry.kind === 'action') entry.action.run()
      else if (entry.kind === 'session') onSelectSession(entry.session.id)
      else onOpenFile(entry.path)
    })
  }

  const optionId = (index: number) => `palette-option-${index}`
  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-label="Palette de commandes"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => {
        if (e.target === dialog.current) onClose()
      }}
      className="mx-auto mt-[11vh] mb-auto w-[min(600px,92vw)] overflow-hidden rounded-[10px] border border-line-strong bg-panel p-0 text-ink shadow-[0_24px_80px_rgba(0,0,0,0.55)] outline-none backdrop:bg-black/45 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex h-12 items-center gap-2.5 border-b border-line px-4 text-ink-muted">
        <Search size={15} strokeWidth={1.75} />
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-autocomplete="list"
          aria-label="Rechercher une action, une session ou un fichier"
          aria-activedescendant={activeKey ? optionId(active) : undefined}
          value={query}
          placeholder="Une action, une session, un fichier…"
          onChange={(e) => {
            setQuery(e.target.value)
            setCursor(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (entries.length)
                setCursor((active + (e.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              activate(entries[active])
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-faint"
        />
        <kbd className="rounded-[3px] border border-[#383a40] px-1 font-sans text-[10px] text-[#666970]">
          esc
        </kbd>
      </div>
      <div
        ref={list}
        id="palette-list"
        role="listbox"
        aria-label="Résultats"
        className="max-h-[52vh] overflow-y-auto p-1.5"
      >
        {entries.length === 0 && (
          <p className="px-3 py-8 text-center text-[12px] text-ink-faint">Aucun résultat.</p>
        )}
        {entries.map((entry, index) => {
          const header = index === 0 || entries[index - 1]?.kind !== entry.kind
          return (
            <div key={entry.key} role="presentation">
              {header && (
                <div
                  role="presentation"
                  className="px-2.5 pt-2 pb-1 text-[10px] font-semibold tracking-[0.11em] text-ink-faint"
                >
                  {GROUP_LABEL[entry.kind]}
                </div>
              )}
              {/* Les options se choisissent au clavier depuis le champ (combobox), qui garde le focus. */}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: clavier géré par le champ combobox */}
              <div
                id={optionId(index)}
                data-key={entry.key}
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                onMouseMove={() => index !== active && setCursor(index)}
                onClick={() => activate(entry)}
                className={`flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-1.5 ${
                  index === active ? 'bg-selected' : ''
                }`}
              >
                <EntryRow entry={entry} current={entry.kind === 'session' && entry.session.id === activeId} />
              </div>
            </div>
          )
        })}
      </div>
      <div className="flex items-center gap-3 border-t border-line px-4 py-2 text-[10.5px] text-ink-faint">
        <span>↑↓ naviguer</span>
        <span>↵ ouvrir</span>
        <span>esc fermer</span>
      </div>
    </dialog>
  )
}

function EntryRow({ entry, current }: { entry: Entry; current: boolean }) {
  if (entry.kind === 'action') {
    const Icon = entry.action.icon
    return (
      <>
        <Icon size={14} strokeWidth={1.75} className="shrink-0 text-ink-muted" />
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{entry.action.label}</span>
        {entry.action.shortcut && (
          <kbd className="rounded-[3px] border border-[#383a40] px-1 font-sans text-[10px] text-[#666970]">
            {entry.action.shortcut}
          </kbd>
        )}
      </>
    )
  }
  if (entry.kind === 'session') {
    return (
      <>
        <GitBranch size={14} strokeWidth={1.75} className="shrink-0 text-ink-muted" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] text-ink">{entry.session.title}</span>
          {entry.snippet && (
            <span className="block truncate text-[11px] text-ink-faint">{entry.snippet}</span>
          )}
        </span>
        <span className="max-w-[34%] shrink-0 truncate text-[11px] text-ink-muted">
          {entry.session.archived ? 'archivée · ' : current ? 'ouverte · ' : ''}
          {entry.session.projectName}
        </span>
      </>
    )
  }
  return (
    <>
      <FileIcon size={14} strokeWidth={1.75} className="shrink-0 text-ink-muted" />
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{baseName(entry.path)}</span>
      <span className="max-w-[55%] shrink-0 truncate font-mono text-[10.5px] text-ink-faint">
        {tildify(entry.path.slice(0, entry.path.length - baseName(entry.path).length).replace(/\/$/, ''))}
      </span>
    </>
  )
}
