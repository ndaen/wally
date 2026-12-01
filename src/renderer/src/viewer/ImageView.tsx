import { ImageOff } from 'lucide-react'
import { type MouseEvent, useLayoutEffect, useRef, useState } from 'react'
import { cx } from '../chat/ui'
import { StateMessage } from './states'

/** Damier discret derrière l'image : la transparence se voit sans attirer l'œil. */
const CHECKERBOARD = {
  backgroundColor: '#1b1c20',
  backgroundImage: 'conic-gradient(#222328 25%, transparent 0 50%, #222328 0 75%, transparent 0)',
  backgroundSize: '16px 16px',
}

const integer = new Intl.NumberFormat('fr-FR')

/**
 * Image centrée, ajustée à la zone sans jamais être agrandie ; un clic bascule en taille réelle
 * (avec défilement) et inversement, en gardant sous le pointeur le point cliqué.
 */
export function ImageView({ src, alt, compact = false }: { src: string; alt: string; compact?: boolean }) {
  const scroller = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [actual, setActual] = useState(false)
  /** Échelle de l'image ajustée (1 si elle tient en taille réelle). */
  const [scale, setScale] = useState(1)
  /** Point cliqué, en fraction de l'image et en position dans la zone, à garder sous le pointeur. */
  const anchor = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null)

  useLayoutEffect(() => {
    const el = image.current
    if (!el || !natural || actual) return
    const measure = () => setScale(natural.width > 0 ? Math.min(1, el.clientWidth / natural.width) : 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [natural, actual])

  useLayoutEffect(() => {
    const box = scroller.current
    const point = anchor.current
    if (!actual || !box || !point || !natural) return
    anchor.current = null
    box.scrollLeft = point.fx * natural.width - point.x
    box.scrollTop = point.fy * natural.height - point.y
  }, [actual, natural])

  if (failed) {
    return (
      <StateMessage
        icon={ImageOff}
        title="Image illisible"
        detail="Chromium ne sait pas afficher ce fichier."
      />
    )
  }

  const zoomable = actual || scale < 0.995
  const onClick = (e: MouseEvent<HTMLImageElement>) => {
    if (!zoomable) return
    if (!actual && scroller.current) {
      const rect = e.currentTarget.getBoundingClientRect()
      const box = scroller.current.getBoundingClientRect()
      // Le padding de la zone décale l'image en taille réelle : on le compte dans la position visée.
      const pad = compact ? 16 : 24
      anchor.current = {
        fx: (e.clientX - rect.left) / rect.width,
        fy: (e.clientY - rect.top) / rect.height,
        x: e.clientX - box.left - pad,
        y: e.clientY - box.top - pad,
      }
    }
    setActual(!actual)
  }

  const status = natural
    ? natural.width > 0
      ? `${integer.format(natural.width)} × ${integer.format(natural.height)} px`
      : 'Image vectorielle'
    : null
  const zoom = actual || scale >= 0.995 ? 'Taille réelle' : `${Math.round(scale * 100)} %`

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scroller} className={cx('min-h-0 flex-1', actual ? 'overflow-auto' : 'overflow-hidden')}>
        <div
          className={cx(
            'flex items-center justify-center',
            compact ? 'p-4' : 'p-6',
            actual ? 'min-h-full w-max min-w-full' : 'h-full',
          )}
        >
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: le zoom au clic double le bouton implicite de la barre ; l'image reste lisible au clavier */}
          <img
            ref={image}
            src={src}
            alt={alt}
            draggable={false}
            onClick={onClick}
            onLoad={(e) =>
              setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })
            }
            onError={() => setFailed(true)}
            style={CHECKERBOARD}
            className={cx(
              'block rounded-[3px] shadow-[0_0_0_1px_var(--color-line)]',
              actual ? 'max-w-none' : 'max-h-full max-w-full object-contain',
              // Un SVG sans dimensions propres prend toute la zone.
              natural?.width === 0 && !actual && 'h-full w-full',
              zoomable ? (actual ? 'cursor-zoom-out' : 'cursor-zoom-in') : 'cursor-default',
            )}
          />
        </div>
      </div>
      <div className="flex h-7 shrink-0 items-center justify-center gap-2 border-t border-line text-[11px] text-ink-faint tabular-nums">
        {status ? (
          <>
            <span className="text-ink-muted">{status}</span>
            {natural && natural.width > 0 && (
              <>
                <span aria-hidden>·</span>
                <span>{zoom}</span>
              </>
            )}
            {zoomable && (
              <>
                <span aria-hidden>·</span>
                <span>{actual ? 'Cliquer pour ajuster' : 'Cliquer pour la taille réelle'}</span>
              </>
            )}
          </>
        ) : (
          <span>Chargement…</span>
        )}
      </div>
    </div>
  )
}
