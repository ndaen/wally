import type { ContextUsage, RateLimit } from '@shared/runner'
import { useEffect, useId, useRef, useState } from 'react'
import { cx } from '../chat/ui'
import { useDismiss } from './hooks'
import { formatTokens, gaugeTone, rateLimitLabel, resetLabel } from './lib/format'

const TONE_TEXT = { normal: 'text-ink-muted', warn: 'text-warn', danger: 'text-del' } as const
const TONE_STROKE = { normal: 'stroke-ink-soft', warn: 'stroke-warn', danger: 'stroke-del' } as const
const TONE_BAR = { normal: 'bg-ink-soft', warn: 'bg-warn', danger: 'bg-del' } as const

function Ring({ percent, tone }: { percent: number; tone: keyof typeof TONE_STROKE }) {
  const r = 5
  const length = 2 * Math.PI * r
  const filled = (Math.min(100, Math.max(0, percent)) / 100) * length
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden className="shrink-0 -rotate-90">
      <circle cx="7" cy="7" r={r} fill="none" strokeWidth="2" className="stroke-line-strong" />
      <circle
        cx="7"
        cy="7"
        r={r}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={`${filled} ${length}`}
        className={TONE_STROKE[tone]}
      />
    </svg>
  )
}

function Meter({ label, percent, detail }: { label: string; percent: number; detail?: string | null }) {
  const tone = gaugeTone(percent)
  return (
    <div>
      <div className="flex items-baseline gap-2 text-[12px]">
        <span className="text-ink">{label}</span>
        <span className={cx('ml-auto tabular-nums', TONE_TEXT[tone])}>{Math.round(percent)} %</span>
      </div>
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-line">
        <div
          className={cx('h-full rounded-full', TONE_BAR[tone])}
          style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
        />
      </div>
      {detail && <p className="mt-1 text-[11px] text-ink-faint">{detail}</p>}
    </div>
  )
}

function contextDetail(context: ContextUsage): string {
  return `${formatTokens(context.usedTokens)} / ${formatTokens(context.windowTokens)} jetons`
}

/**
 * Jauge de contexte et d'usage (45), discrète dans la barre : le remplissage du contexte en anneau,
 * le détail (jetons, limites 5 h et 7 jours) au survol et dans un petit panneau au clic.
 */
export function ContextGauge({ context, rateLimits }: { context?: ContextUsage; rateLimits?: RateLimit[] }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const wrapper = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open) panel.current?.focus()
  }, [open])
  useDismiss(wrapper, open, () => setOpen(false))

  const limits = rateLimits ?? []
  if (!context && limits.length === 0) return null
  // Sans contexte connu, l'anneau montre la limite d'usage la plus entamée.
  const percent = context?.percent ?? Math.max(...limits.map((l) => l.percent))
  const tone = gaugeTone(percent)
  const tooltip = [
    context ? `Contexte : ${Math.round(context.percent)} % (${contextDetail(context)})` : null,
    ...limits.map((l) => `Limite ${rateLimitLabel(l.window)} : ${Math.round(l.percent)} %`),
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <div ref={wrapper} className="relative">
      <button
        ref={button}
        type="button"
        title={tooltip}
        aria-label={`Contexte et usage. ${tooltip.replace(/\n/g, '. ')}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          'flex h-[26px] items-center gap-1.5 rounded-[5px] px-1.5 text-[11px] tabular-nums hover:bg-hover',
          TONE_TEXT[tone],
        )}
      >
        <Ring percent={percent} tone={tone} />
        {context ? `${Math.round(context.percent)} %` : 'Usage'}
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label="Contexte et usage"
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              setOpen(false)
              button.current?.focus()
            }
          }}
          className="absolute right-0 bottom-full z-30 mb-1.5 w-64 space-y-3 rounded-lg border border-line-strong bg-raised p-3 shadow-[0_12px_32px_rgba(0,0,0,0.45)] outline-none"
        >
          {context && (
            <Meter
              label="Contexte"
              percent={context.percent}
              detail={
                context.percent >= 85
                  ? `${contextDetail(context)} · bientôt compacté (/compact pour le faire maintenant)`
                  : contextDetail(context)
              }
            />
          )}
          {limits.map((limit) => {
            const reset = resetLabel(limit.resetsAt)
            return (
              <Meter
                key={limit.window}
                label={`Limite ${rateLimitLabel(limit.window)}`}
                percent={limit.percent}
                detail={reset ? `Remise à zéro ${reset}` : null}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
