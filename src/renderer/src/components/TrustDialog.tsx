import { ShieldAlert } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { ActionButton } from '../composer/parts'
import { tildify } from '../lib/format'

/** `trust` : approuver et s'en souvenir ; `once` : envoyer sans approuver ; `cancel` : ne rien envoyer. */
export type TrustChoice = 'trust' | 'once' | 'cancel'

interface Props {
  cwd: string
  onChoose(choice: TrustChoice): void
}

/**
 * Premier envoi dans un dossier inconnu : ses hooks et serveurs MCP s'exécutent avec les droits de
 * Noah, sans autre confirmation (spike B1). Le bouton par défaut est le plus prudent.
 */
export function TrustDialog({ cwd, onChoose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const safeButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const previous = document.activeElement
    const el = dialog.current
    if (el && !el.open) {
      el.showModal()
      // Après `showModal()` : un `autoFocus` passerait avant, dans un dialogue encore fermé.
      safeButton.current?.focus()
    }
    return () => {
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-labelledby="trust-title"
      aria-describedby="trust-detail"
      onClose={() => onChoose('cancel')}
      onCancel={(e) => {
        e.preventDefault()
        onChoose('cancel')
      }}
      className="m-auto w-[min(480px,90vw)] overflow-hidden rounded-[10px] border border-line-strong bg-panel p-0 text-ink shadow-[0_24px_80px_rgba(0,0,0,0.55)] outline-none backdrop:bg-black/45 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex items-start gap-3 px-4 pt-4 pb-3">
        <ShieldAlert size={18} strokeWidth={1.75} className="mt-0.5 shrink-0 text-ink-muted" />
        <div className="min-w-0">
          <h2 id="trust-title" className="text-[13.5px] font-semibold text-ink-strong">
            Faire confiance à ce dossier ?
          </h2>
          <p className="mt-1 break-all font-mono text-[11px] text-ink-faint" title={cwd}>
            {tildify(cwd)}
          </p>
          <p id="trust-detail" className="mt-2 text-[12px] leading-relaxed text-ink-muted">
            Ce dossier peut contenir des hooks et des serveurs MCP qui s’exécutent sur ton Mac avec tes
            droits, sans autre confirmation. N’approuve que les projets dont tu connais le contenu.
          </p>
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
        <ActionButton onClick={() => onChoose('cancel')}>Annuler</ActionButton>
        <ActionButton ref={safeButton} onClick={() => onChoose('once')}>
          Continuer sans confiance
        </ActionButton>
        <ActionButton variant="primary" onClick={() => onChoose('trust')}>
          Faire confiance
        </ActionButton>
      </div>
    </dialog>
  )
}
