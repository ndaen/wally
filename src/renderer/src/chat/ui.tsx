import type { ImageRef } from '@shared/model'
import { Ban, Check, ChevronRight, CircleDashed, Copy, Image as ImageIcon, Square, X } from 'lucide-react'
import { type MouseEvent, memo, type ReactNode, useContext, useEffect, useMemo, useState } from 'react'
import { FileMenuContext, useChatActions, useExpanded } from './context'
import { headLines, isAutoLoadedImage } from './lib/format'
import { linkify } from './lib/paths'
import type { ToolState } from './lib/tools'

export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ')
}

// ─── Liens ──────────────────────────────────────────────────────────────────

const FILE_LINK_STYLES = {
  /** Dans la prose : lien violet souligné discrètement. */
  prose:
    'text-accent-ink underline decoration-accent-line underline-offset-[3px] hover:decoration-accent-ink',
  /** Code en ligne de la maquette, cliquable. */
  code: 'rounded border border-accent-line bg-accent-bg px-1 py-px font-mono text-[0.86em] text-accent-ink hover:border-accent hover:underline hover:underline-offset-2',
  /** En-têtes de cartes et listes de résultats : gris, violet au survol. */
  quiet: 'font-mono text-ink-muted hover:text-accent-ink hover:underline hover:underline-offset-2',
  /** Chemin en tête d'une ligne de résultat (Grep, Glob) : plus clair que le texte trouvé. */
  result: 'font-mono text-ink-body hover:text-accent-ink hover:underline hover:underline-offset-2',
} as const

export function FileLink({
  path,
  line,
  variant = 'prose',
  className,
  children,
}: {
  path: string
  line?: number | undefined
  variant?: keyof typeof FILE_LINK_STYLES
  className?: string
  children?: ReactNode
}) {
  const { openFile, resolve } = useChatActions()
  const fileMenu = useContext(FileMenuContext)
  const onClick = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    openFile(path, line, { quickLook: e.altKey })
  }
  const onContextMenu = fileMenu
    ? (e: MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        fileMenu(resolve(path))
      }
    : undefined
  return (
    <a
      href={path}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title={`${line ? `Ouvrir ${path}, ligne ${line}` : `Ouvrir ${path}`} (⌥-clic : aperçu rapide)`}
      className={cx('cursor-pointer', FILE_LINK_STYLES[variant], className)}
    >
      {children ?? path}
    </a>
  )
}

/** Lien web : le processus principal refuse l'ouverture dans l'app et passe l'URL au navigateur. */
export function ExternalLink({
  href,
  className,
  children,
}: {
  href: string
  className?: string
  children: ReactNode
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={href}
      className={cx(
        className ??
          'text-accent-ink underline decoration-accent-line underline-offset-[3px] hover:decoration-accent-ink',
      )}
    >
      {children}
    </a>
  )
}

/** Texte brut avec ses URL et ses chemins de fichiers cliquables. */
export const LinkifiedText = memo(function LinkifiedText({
  text,
  pathVariant = 'prose',
}: {
  text: string
  pathVariant?: keyof typeof FILE_LINK_STYLES
}) {
  const parts = useMemo(() => {
    let offset = 0
    return linkify(text).map((segment) => {
      const start = offset
      offset += segment.text.length
      return { segment, start }
    })
  }, [text])
  return (
    <>
      {parts.map(({ segment, start }) =>
        segment.kind === 'text' ? (
          <span key={start}>{segment.text}</span>
        ) : segment.kind === 'url' ? (
          <ExternalLink key={start} href={segment.href}>
            {segment.text}
          </ExternalLink>
        ) : (
          <FileLink key={start} path={segment.path} line={segment.line} variant={pathVariant}>
            {segment.text}
          </FileLink>
        ),
      )}
    </>
  )
})

// ─── Boutons ────────────────────────────────────────────────────────────────

export function CopyButton({
  getText,
  label = 'Copier',
  className,
}: {
  getText: () => string
  label?: string
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = () => {
    navigator.clipboard.writeText(getText()).then(
      () => setCopied(true),
      () => {},
    )
  }
  return (
    <button
      type="button"
      onClick={copy}
      className={cx(
        'flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11.5px] text-ink-muted hover:bg-hover hover:text-ink',
        className,
      )}
    >
      {copied ? (
        <Check size={12} strokeWidth={2} className="text-ok" />
      ) : (
        <Copy size={12} strokeWidth={1.75} />
      )}
      {copied ? 'Copié' : label}
    </button>
  )
}

export function Chevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <ChevronRight
      size={13}
      strokeWidth={1.75}
      aria-hidden
      className={cx('shrink-0 text-ink-faint', open && 'rotate-90', className)}
    />
  )
}

/** « Tout afficher » / « Réduire » sous un contenu replié. */
export function ShowAllButton({
  open,
  hidden,
  onClick,
  unit = 'ligne',
}: {
  open: boolean
  hidden: number
  onClick: () => void
  unit?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      className="mt-1 rounded px-1 py-0.5 text-[11.5px] text-ink-muted hover:bg-hover hover:text-ink"
    >
      {open ? 'Réduire' : `Tout afficher · ${hidden} ${unit}${hidden > 1 ? 's' : ''} de plus`}
    </button>
  )
}

// ─── Statut d'un outil ──────────────────────────────────────────────────────

export type BadgeState = ToolState | 'stopped'

const BADGE_TONES: Record<BadgeState, string> = {
  running: 'text-warn',
  done: 'text-ok',
  error: 'text-del',
  rejected: 'text-del',
  stopped: 'text-ink-muted',
}

/** Statut à droite des en-têtes : en cours (sans animation), fait, erreur, refusé, arrêté. */
export function StatusBadge({ state, label }: { state: BadgeState; label: string }) {
  const icon = {
    running: <CircleDashed size={11} strokeWidth={2} />,
    done: <Check size={11} strokeWidth={2} />,
    error: <X size={11} strokeWidth={2} />,
    rejected: <Ban size={11} strokeWidth={2} />,
    stopped: <Square size={9} strokeWidth={2.25} />,
  }[state]
  return (
    <span
      className={cx('flex shrink-0 items-center gap-1 text-[11px] whitespace-nowrap', BADGE_TONES[state])}
    >
      {icon}
      {label}
    </span>
  )
}

// ─── Sorties ────────────────────────────────────────────────────────────────

/**
 * Sortie texte à chasse fixe, repliée au-delà de `maxLines` lignes (« Tout afficher »).
 * `stateKey` garde le dépliage quand la liste démonte puis remonte l'élément.
 */
export function OutputBlock({
  text,
  stateKey,
  maxLines = 12,
  tone = 'normal',
  links = false,
  className,
}: {
  text: string
  stateKey: string
  maxLines?: number
  tone?: 'normal' | 'error'
  links?: boolean
  className?: string
}) {
  const [all, toggle] = useExpanded(`all:${stateKey}`)
  const { head, total } = useMemo(() => headLines(text, maxLines), [text, maxLines])
  // Replier pour une ou deux lignes ne vaut pas le bouton.
  const foldable = total > maxLines + 2
  const shown = all || !foldable ? text : head
  return (
    <div className={className}>
      <pre
        className={cx(
          'font-mono text-[12px] leading-[1.7] whitespace-pre-wrap [overflow-wrap:anywhere]',
          tone === 'error' ? 'text-del' : 'text-ink-code',
        )}
      >
        {links ? <LinkifiedText text={shown} pathVariant="quiet" /> : shown}
      </pre>
      {foldable && <ShowAllButton open={all} hidden={total - maxLines} onClick={toggle} />}
    </div>
  )
}

/** Vignettes d'images (prompts, résultats de Read) ; un clic agrandit dans le fil. */
export function ImageStrip({ images, className }: { images: ImageRef[]; className?: string }) {
  const { contentResized } = useChatActions()
  const [zoomed, setZoomed] = useState<number | null>(null)
  // Une image distante (URL http(s) d'un transcript) ne se charge qu'au clic, comme `ChatImage`.
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(new Set())
  return (
    <div className={cx('flex flex-wrap gap-2', className)}>
      {images.map((image, index) => {
        if (!isAutoLoadedImage(image.dataUrl) && !loaded.has(image.dataUrl)) {
          return (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: images figées d'un message, la position est leur identité
              key={index}
              type="button"
              title={image.dataUrl}
              onClick={() => setLoaded((s) => new Set(s).add(image.dataUrl))}
              className="inline-flex max-w-full items-center gap-2 rounded-md border border-line bg-card px-2.5 py-1.5 text-left text-[13px] text-ink-soft hover:border-line-strong hover:text-ink"
            >
              <ImageIcon size={14} className="shrink-0" aria-hidden />
              <span className="min-w-0 truncate">Image distante</span>
              <span className="shrink-0 text-ink-faint">· charger</span>
            </button>
          )
        }
        const big = zoomed === index
        return (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: images figées d'un message, la position est leur identité
            key={index}
            type="button"
            title={big ? 'Réduire' : 'Agrandir'}
            onClick={() => setZoomed(big ? null : index)}
            className={cx(
              'overflow-hidden rounded-md border border-line bg-card hover:border-line-strong',
              big && 'w-full',
            )}
          >
            <img
              src={image.dataUrl}
              alt=""
              onLoad={contentResized}
              className={cx(
                'block',
                big ? 'max-h-[480px] w-full object-contain' : 'h-24 w-auto max-w-56 object-cover',
              )}
            />
          </button>
        )
      })}
    </div>
  )
}
