import { MessageSquare, X } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import { baseName, dirName } from '../lib/path'
import type { FileTab } from '../state/tabs'
import { fileIcon } from './fileIcons'

interface Props {
  tabs: FileTab[]
  /** `null` : le chat. */
  active: string | null
  onActivate(path: string | null): void
  onClose(path: string): void
  /** Fichiers qui ont des changements Git : pastille sur l'onglet. */
  changed: ReadonlySet<string>
}

/** Onglets façon IDE (spec §3) : « Chat » toujours premier et non fermable, puis un onglet par fichier. */
export function TabBar({ tabs, active, onActivate, onClose, changed }: Props) {
  const activeRef = useRef<HTMLDivElement>(null)

  // L'onglet actif reste visible quand la barre déborde.
  useEffect(() => {
    void active
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  // Deux onglets au même nom : on ajoute le dossier pour les distinguer.
  const labels = useMemo(() => {
    const count = new Map<string, number>()
    for (const t of tabs) count.set(baseName(t.path), (count.get(baseName(t.path)) ?? 0) + 1)
    return new Map(
      tabs.map((t) => [
        t.path,
        (count.get(baseName(t.path)) ?? 0) > 1 ? baseName(dirName(t.path)) : undefined,
      ]),
    )
  }, [tabs])

  return (
    <div
      role="tablist"
      aria-label="Onglets"
      className="flex h-9 shrink-0 items-stretch gap-px overflow-x-auto border-b border-line bg-panel px-2 [scrollbar-width:none]"
    >
      <button
        type="button"
        role="tab"
        aria-selected={active === null}
        onClick={() => onActivate(null)}
        className={`relative flex shrink-0 items-center gap-1.5 px-3 text-[12px] font-medium ${
          active === null ? 'text-ink-strong' : 'text-ink-muted hover:text-ink'
        }`}
      >
        <MessageSquare size={13} strokeWidth={1.75} className={active === null ? 'text-accent-ink' : ''} />
        Chat
        {active === null && <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-accent" />}
      </button>

      {tabs.map((tab) => {
        const selected = tab.path === active
        const { Icon, tint } = fileIcon(tab.path)
        const hint = labels.get(tab.path)
        return (
          <div
            key={tab.path}
            ref={selected ? activeRef : undefined}
            role="tab"
            aria-selected={selected}
            tabIndex={0}
            title={tab.path}
            onClick={() => onActivate(tab.path)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onActivate(tab.path)
              }
            }}
            // Clic du milieu : fermer, comme dans un navigateur ou un IDE.
            onAuxClick={(e) => {
              if (e.button === 1) onClose(tab.path)
            }}
            className={`group relative flex max-w-[220px] shrink-0 cursor-default items-center gap-1.5 pr-1.5 pl-3 text-[12px] ${
              selected ? 'bg-app text-ink-strong' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Icon size={13} strokeWidth={1.6} className={`shrink-0 ${tint}`} />
            <span className="truncate">{baseName(tab.path)}</span>
            {hint && <span className="shrink-0 text-[10.5px] text-ink-faint">{hint}</span>}
            {changed.has(tab.path) && (
              <span
                title="Modifié depuis le dernier commit"
                className="size-1.5 shrink-0 rounded-full bg-warn/80"
              />
            )}
            <button
              type="button"
              aria-label={`Fermer ${baseName(tab.path)}`}
              title="Fermer (⌘W)"
              onClick={(e) => {
                e.stopPropagation()
                onClose(tab.path)
              }}
              className={`grid size-5 shrink-0 place-items-center rounded text-ink-faint hover:bg-hover hover:text-ink ${
                selected ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
              }`}
            >
              <X size={12} strokeWidth={2} />
            </button>
            {selected && <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-accent" />}
          </div>
        )
      })}
    </div>
  )
}
