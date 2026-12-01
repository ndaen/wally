import { Bot } from 'lucide-react'
import type { ReactNode, Ref } from 'react'
import { useAgentControls } from '../../chat/context'
import { cx } from '../../chat/ui'

/** Place de la demande affichée parmi celles en attente (« 1 sur 3 »). */
export interface RequestPosition {
  index: number
  total: number
}

/**
 * Coque des cartes de demandes au-dessus de la barre : en-tête (icône, phrase, badges, « 1 sur 3 »),
 * corps défilant à hauteur bornée, pied avec les actions.
 */
export function RequestShell({
  cardRef,
  label,
  icon,
  tone = 'normal',
  title,
  agentId,
  position,
  children,
  footer,
}: {
  cardRef?: Ref<HTMLElement>
  /** Nom accessible de la carte (« Demande de permission »). */
  label: string
  icon: ReactNode
  tone?: 'normal' | 'warn'
  title: ReactNode
  agentId?: string | undefined
  position: RequestPosition
  children?: ReactNode
  footer: ReactNode
}) {
  const { agentLabel } = useAgentControls()
  const from = agentId ? agentLabel(agentId) : undefined
  return (
    <section
      ref={cardRef}
      aria-label={label}
      className="@container min-w-0 overflow-hidden rounded-[9px] border border-line-strong bg-raised shadow-[0_10px_30px_rgba(0,0,0,0.27),inset_0_1px_0_rgba(255,255,255,0.02)]"
    >
      <header className="flex min-w-0 items-start gap-2 px-3.5 pt-3">
        <span className={cx('mt-[2px] shrink-0', tone === 'warn' ? 'text-warn' : 'text-accent-ink')}>
          {icon}
        </span>
        <h2 className="min-w-0 flex-1 text-[13px] leading-snug font-medium text-ink-strong [overflow-wrap:anywhere]">
          {title}
        </h2>
        {agentId && (
          <span
            title={`Demandé par un sous-agent : ${from ?? agentId}`}
            className="flex max-w-[55%] min-w-0 items-center gap-1 rounded bg-control px-1.5 py-px text-[10.5px] text-ink-muted"
          >
            <Bot size={11} strokeWidth={1.75} aria-hidden className="shrink-0" />
            <span className="truncate">{from ? `Demandé par ${from}` : 'sous-agent'}</span>
          </span>
        )}
        {position.total > 1 && (
          <span className="mt-px shrink-0 text-[11px] text-ink-faint tabular-nums">
            {position.index} sur {position.total}
          </span>
        )}
      </header>
      {children && (
        <div className="max-h-[42vh] min-w-0 space-y-2.5 overflow-y-auto px-3.5 pt-2 pb-3">{children}</div>
      )}
      <footer className={cx('space-y-2 border-t border-line px-3.5 py-2.5', !children && 'mt-2.5')}>
        {footer}
      </footer>
    </section>
  )
}
