import type { LucideIcon } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { cx } from '../chat/ui'

/** Vrai après `delay` ms : un chargement rapide ne fait rien apparaître, donc ne clignote pas. */
function useDelayed(delay: number): boolean {
  const [elapsed, setElapsed] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setElapsed(true), delay)
    return () => clearTimeout(timer)
  }, [delay])
  return elapsed
}

/** Largeurs des lignes du squelette, en % : l'allure d'un fichier de code, sans prétendre plus. */
const SKELETON = [34, 58, 47, 0, 66, 72, 41, 0, 52, 61, 28]

/** Squelette discret pendant une lecture, visible seulement si elle dure ; il ne s'anime pas. */
export function LoadingState({ label = 'Chargement…' }: { label?: string }) {
  const visible = useDelayed(220)
  return (
    <div
      role="status"
      aria-label={label}
      className={cx(
        'pointer-events-none absolute inset-0 overflow-hidden bg-app px-4 py-[14px] transition-opacity duration-300',
        visible ? 'opacity-100' : 'opacity-0',
      )}
    >
      {SKELETON.map((width, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lignes figées du squelette
        <div key={i} className="flex h-[21px] items-center gap-5">
          <span className="h-[7px] w-5 shrink-0 rounded-full bg-line/70" />
          {width > 0 && <span className="h-[7px] rounded-full bg-line/70" style={{ width: `${width}%` }} />}
        </div>
      ))}
    </div>
  )
}

/** Message centré, sobre : fichier absent, dossier, binaire, trop gros, erreur, pas de diff… */
export function StateMessage({
  icon: Icon,
  title,
  detail,
  tone = 'normal',
  children,
}: {
  icon: LucideIcon
  title: string
  detail?: ReactNode
  tone?: 'normal' | 'error'
  children?: ReactNode
}) {
  return (
    <div className="flex h-full items-center justify-center overflow-auto p-8">
      <div className="flex max-w-sm flex-col items-center text-center">
        <div
          className={cx(
            'mb-3.5 grid size-10 place-items-center rounded-[9px] border border-line bg-card',
            tone === 'error' ? 'text-del' : 'text-ink-muted',
          )}
        >
          <Icon size={18} strokeWidth={1.6} aria-hidden />
        </div>
        <p className="text-[13px] font-medium text-ink">{title}</p>
        {detail && (
          <p className="selectable mt-1 text-[12px] leading-[1.6] text-ink-muted [overflow-wrap:anywhere]">
            {detail}
          </p>
        )}
        {children}
      </div>
    </div>
  )
}
