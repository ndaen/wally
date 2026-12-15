import { Check, Copy } from 'lucide-react'
import { type MouseEvent, type ReactNode, useEffect, useState } from 'react'
import { requestShellPrefill, useHasShellTarget } from '../../composer/lib/shellPrefill'
import { cx } from '../ui'

const BUTTON =
  'flex h-5 min-w-5 items-center justify-center rounded px-1 font-mono text-[11px] text-ink-muted hover:bg-hover hover:text-ink'

/** Un bouton posé dans un lien (`[`npm run dev`](https://…)`) ne doit jamais suivre ce lien. */
const alone = (e: MouseEvent, action: () => void) => {
  e.preventDefault()
  e.stopPropagation()
  action()
}

/** Copie la commande dans le presse-papier ; l'icône devient une coche un instant. */
export function CommandCopyButton({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <button
      type="button"
      className={BUTTON}
      aria-label={copied ? 'Commande copiée' : 'Copier la commande'}
      title={copied ? 'Copié' : 'Copier la commande'}
      onClick={() =>
        navigator.clipboard.writeText(command).then(
          () => setCopied(true),
          () => {},
        )
      }
    >
      {copied ? (
        <Check size={12} strokeWidth={2} className="text-ok" />
      ) : (
        <Copy size={12} strokeWidth={1.75} />
      )}
    </button>
  )
}

/**
 * « ! » : met `!commande` dans la barre de prompt sans l'exécuter. Absent si la commande tient sur
 * plusieurs lignes ou si aucune barre n'accepte de saisie (session verrouillée).
 */
export function CommandPrefillButton({ command, className }: { command: string; className?: string }) {
  const hasTarget = useHasShellTarget()
  if (!hasTarget || command.includes('\n')) return null
  return (
    <button
      type="button"
      className={cx(BUTTON, className)}
      aria-label="Pré-remplir la barre de prompt avec cette commande"
      title="Pré-remplir la barre (sans exécuter)"
      onClick={(e) => alone(e, () => requestShellPrefill(command))}
    >
      !
    </button>
  )
}

/** Code en ligne qui est une commande : boutons au survol et au focus clavier. */
export function InlineCommand({ command, children }: { command: string; children: ReactNode }) {
  return (
    <span className="group/cmd relative inline-block">
      {children}
      <span className="pointer-events-none absolute top-1/2 left-full z-10 flex -translate-y-1/2 pl-1 opacity-0 group-focus-within/cmd:pointer-events-auto group-focus-within/cmd:opacity-100 group-hover/cmd:pointer-events-auto group-hover/cmd:opacity-100">
        <span className="flex items-center gap-px rounded-md border border-line bg-card p-px shadow-sm">
          <CommandCopyButton command={command} />
          <CommandPrefillButton command={command} />
        </span>
      </span>
    </span>
  )
}
