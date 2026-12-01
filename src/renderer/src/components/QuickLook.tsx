import type { GitStatus } from '@shared/files'
import { PanelTop, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { TabMode } from '../state/tabs'
import { ToolbarButton } from '../viewer/FileViewer'
import { FileTabView } from './FileTabView'

export interface QuickLookTarget {
  path: string
  mode: TabMode
  line?: number
}

interface Props {
  target: QuickLookTarget
  cwd: string
  watchedRoot: string | null
  git: GitStatus | null
  hasChanges: boolean
  onClose(): void
  /** « Ouvrir dans un onglet » : ferme l'aperçu et ouvre l'onglet dans le mode affiché. */
  onOpenInTab(path: string, mode: TabMode, line?: number): void
  onOpenFile(path: string, line?: number): void
}

/**
 * Aperçu rapide (spec §3) : le fichier dans une modal, sans créer d'onglet. Échap ou la barre
 * espace la ferment, comme le coup d'œil du Finder.
 */
export function QuickLook({
  target,
  cwd,
  watchedRoot,
  git,
  hasChanges,
  onClose,
  onOpenInTab,
  onOpenFile,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<TabMode>(target.mode)

  useEffect(() => setMode(target.mode), [target])

  // `showModal` : focus piégé dans la modal, fond inerte, Échap géré par le navigateur. À la
  // fermeture, le focus revient là où il était (l'arborescence, pour enchaîner les aperçus).
  useEffect(() => {
    const previous = document.activeElement
    const el = dialog.current
    if (el && !el.open) el.showModal()
    // Le focus sur la modal elle-même (pas sur son premier bouton) : la barre espace la referme.
    el?.focus()
    return () => {
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-label="Aperçu rapide"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement
        const typing = target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)
        if (e.key === ' ' && !typing && !e.metaKey && !e.ctrlKey) {
          e.preventDefault()
          onClose()
        }
      }}
      // Clic sur le fond (hors du cadre) : fermer.
      onMouseDown={(e) => {
        if (e.target === dialog.current) onClose()
      }}
      className="m-auto h-[82vh] outline-none max-h-none w-[min(1100px,86vw)] max-w-none overflow-hidden rounded-[10px] border border-line-strong bg-app p-0 text-ink shadow-[0_24px_80px_rgba(0,0,0,0.55)] backdrop:bg-black/45 backdrop:backdrop-blur-[2px]"
    >
      <div className="selectable flex h-full flex-col">
        <FileTabView
          path={target.path}
          mode={mode}
          onModeChange={setMode}
          {...(target.line ? { reveal: { line: target.line, nonce: 1 } } : {})}
          active
          cwd={cwd}
          watchedRoot={watchedRoot}
          git={git}
          hasChanges={hasChanges}
          onOpenFile={onOpenFile}
          variant="quicklook"
          actions={
            <>
              <button
                type="button"
                onClick={() => onOpenInTab(target.path, mode, target.line)}
                className="flex h-6 items-center gap-1.5 rounded-md px-2 text-[11.5px] text-ink-muted hover:bg-hover hover:text-ink"
              >
                <PanelTop size={12} strokeWidth={1.75} />
                Ouvrir dans un onglet
              </button>
              <ToolbarButton icon={X} label="Fermer (Échap ou espace)" onClick={onClose} />
            </>
          }
        />
      </div>
    </dialog>
  )
}
