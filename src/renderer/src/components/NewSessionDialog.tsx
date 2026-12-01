import { Folder, FolderOpen } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { tildify } from '../lib/format'
import { ipcErrorMessage } from '../lib/ipcError'
import { baseName } from '../lib/path'

interface Props {
  /** Dossiers des sessions récentes, le plus récent d'abord. */
  recent: string[]
  onChoose(cwd: string): void
  onClose(): void
}

/**
 * Nouvelle session (spec §3) : dans quel dossier ? Les projets récents d'abord, sinon le sélecteur
 * natif. La session reste un brouillon jusqu'au premier envoi.
 */
export function NewSessionDialog({ recent, onChoose, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)

  useEffect(() => {
    const previous = document.activeElement
    const el = dialog.current
    if (el && !el.open) el.showModal()
    list.current?.focus()
    return () => {
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  const pickFolder = async () => {
    setPicking(true)
    setError(null)
    try {
      const cwd = await window.wally.chooseFolder()
      if (cwd) onChoose(cwd)
    } catch (e) {
      setError(ipcErrorMessage(e))
    } finally {
      setPicking(false)
    }
  }

  // Les dossiers récents, puis « Autre dossier… » : une seule liste au clavier.
  const count = recent.length + 1
  const activate = (index: number) => {
    const cwd = recent[index]
    if (cwd) onChoose(cwd)
    else void pickFolder()
  }

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-labelledby="new-session-title"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => {
        if (e.target === dialog.current) onClose()
      }}
      className="m-auto w-[min(480px,90vw)] overflow-hidden rounded-[10px] border border-line-strong bg-panel p-0 text-ink shadow-[0_24px_80px_rgba(0,0,0,0.55)] outline-none backdrop:bg-black/45 backdrop:backdrop-blur-[2px]"
    >
      <div className="border-b border-line px-4 pt-3.5 pb-3">
        <h2 id="new-session-title" className="text-[13.5px] font-semibold text-ink-strong">
          Nouvelle session
        </h2>
        <p className="mt-0.5 text-[12px] text-ink-muted">Dans quel dossier Claude doit-il travailler ?</p>
      </div>
      <div
        ref={list}
        role="listbox"
        aria-label="Dossiers"
        tabIndex={0}
        aria-activedescendant={`new-session-option-${cursor}`}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setCursor((c) => (c + (e.key === 'ArrowDown' ? 1 : -1) + count) % count)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            activate(cursor)
          }
        }}
        className="max-h-[50vh] overflow-y-auto p-1.5 outline-none"
      >
        {recent.map((cwd, index) => (
          <div
            key={cwd}
            id={`new-session-option-${index}`}
            role="option"
            tabIndex={-1}
            aria-selected={cursor === index}
            onMouseEnter={() => setCursor(index)}
            onClick={() => onChoose(cwd)}
            onKeyDown={() => {}}
            className={`flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-1.5 ${
              cursor === index ? 'bg-selected' : ''
            }`}
          >
            <Folder size={14} strokeWidth={1.75} className="shrink-0 text-ink-muted" />
            <span className="min-w-0">
              <span className="block truncate text-[12.5px] text-ink">{baseName(cwd)}</span>
              <span className="block truncate font-mono text-[10.5px] text-ink-faint">{tildify(cwd)}</span>
            </span>
          </div>
        ))}
        <div
          id={`new-session-option-${recent.length}`}
          role="option"
          tabIndex={-1}
          aria-selected={cursor === recent.length}
          aria-disabled={picking}
          onMouseEnter={() => setCursor(recent.length)}
          onClick={() => void pickFolder()}
          onKeyDown={() => {}}
          className={`flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-2 text-[12.5px] text-ink-soft ${
            cursor === recent.length ? 'bg-selected' : ''
          }`}
        >
          <FolderOpen size={14} strokeWidth={1.75} className="shrink-0" />
          Autre dossier…
        </div>
      </div>
      {error && <p className="border-t border-line px-4 py-2 text-[12px] text-del">{error}</p>}
    </dialog>
  )
}
