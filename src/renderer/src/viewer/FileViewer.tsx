import type { FileContent, FileDiff } from '@shared/files'
import {
  Binary,
  Braces,
  Check,
  Copy,
  FileWarning,
  FileX,
  Folder,
  GitCompareArrows,
  type LucideIcon,
  TriangleAlert,
  X,
} from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { cx } from '../chat/ui'
import type { DiffStats } from './codemirror'
import { DiffView, SourceView } from './editor'
import { type DisplayFormat, useDisplayFormat } from './format/useDisplayFormat'
import { ImageView } from './ImageView'
import {
  availableModes,
  baseName,
  countLines,
  displayPath,
  effectiveMode,
  formatLines,
  formatSize,
  isSvgPath,
  MODE_LABELS,
  type ViewerMode,
} from './lib'
import { MarkdownPreview } from './MarkdownPreview'
import { PdfView } from './PdfView'
import { LoadingState, StateMessage } from './states'

export { defaultMode, type ViewerMode } from './lib'

export interface FileViewerProps {
  /** Chemin absolu. */
  path: string
  /** `undefined` : lecture en cours. */
  content: FileContent | undefined
  /** Lecture impossible (message déjà en français). */
  error?: string | undefined
  mode: ViewerMode
  onModeChange(mode: ViewerMode): void
  /** Le fichier a des changements Git : le mode « Changements » est proposé. */
  hasChanges: boolean
  /** Diff du fichier quand `mode === 'changes'` ; `undefined` : chargement. */
  diff: FileDiff | undefined
  /** Aller à la ligne (1-based) en mode source ; un nouveau `nonce` relance le saut. */
  reveal?: { line: number; nonce: number } | undefined
  /** Dossier de la session : chemin affiché relatif à lui s'il est dedans, sinon avec `~`. */
  cwd: string
  /** Liens de fichiers d'un Markdown rendu (chemin absolu, ou `~/…` comme dans le chat). */
  onOpenFile(path: string, line?: number): void
  /** Boutons ajoutés à droite de la barre d'outils. */
  actions?: ReactNode
  variant?: 'tab' | 'quicklook'
  /** Donne le focus à l'éditeur dès qu'il est prêt (⌘F et ⌘A marchent sans clic préalable). */
  autoFocus?: boolean
}

/**
 * Visionneuse d'un fichier, en lecture seule (spec §4 « Fichiers ») : barre d'outils fine (chemin,
 * modes, copier le chemin, taille), puis la source (CodeMirror), l'aperçu (Markdown, SVG, image,
 * PDF) ou le diff Git. Elle ne fait aucun appel au processus principal : tout arrive en props.
 */
export function FileViewer({
  path,
  content,
  error,
  mode,
  onModeChange,
  hasChanges,
  diff,
  reveal,
  cwd,
  onOpenFile,
  actions,
  variant = 'tab',
  autoFocus = false,
}: FileViewerProps) {
  const compact = variant === 'quicklook'
  const modes = useMemo(
    () => availableModes(path, content, error, hasChanges),
    [path, content, error, hasChanges],
  )
  const shown = effectiveMode(mode, modes)
  // Dernier saut fait (`chemin#nonce`) : il n'est pas rejoué au retour en mode source.
  const revealed = useRef<string | undefined>(undefined)
  const [stats, setStats] = useState<{ diff: FileDiff; stats: DiffStats } | null>(null)

  const text = content?.kind === 'text' ? content.text : null
  const lines = useMemo(() => (text !== null ? countLines(text) : null), [text])
  const diffStats = shown === 'changes' && diff && stats?.diff === diff ? stats.stats : null
  // Bouton « Formater » (mode source) : seul l'affichage change, jamais le fichier.
  const format = useDisplayFormat(path, text, shown === 'source', reveal?.nonce)

  let meta: ReactNode = null
  if (shown === 'changes' && diff && !diff.binary) {
    meta = <DiffSummary diff={diff} stats={diffStats} />
  } else if (content && 'size' in content) {
    const size =
      lines !== null ? `${formatLines(lines)} · ${formatSize(content.size)}` : formatSize(content.size)
    meta = format.active ? (
      <>
        <span className="text-accent-ink">Affichage reformaté</span> · {size}
      </>
    ) : (
      size
    )
  }

  return (
    // `contain: inline-size` : la largeur des longues lignes de code ne remonte jamais aux conteneurs
    // de la visionneuse, quelle que soit la mise en page autour (CodeMirror défile seul, dedans).
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-app [contain:inline-size]">
      <Toolbar
        path={path}
        cwd={cwd}
        meta={meta}
        modes={modes}
        shown={shown}
        onModeChange={onModeChange}
        format={format}
        actions={actions}
        compact={compact}
      />
      {format.error && <FormatNotice message={format.error} onClose={format.dismissError} />}
      <div className="relative min-h-0 flex-1">
        <Body
          path={path}
          content={content}
          displayText={format.text}
          error={error}
          shown={shown}
          diff={diff}
          reveal={reveal}
          revealed={revealed}
          onOpenFile={onOpenFile}
          cwd={cwd}
          onStats={(next) => diff && setStats({ diff, stats: next })}
          compact={compact}
          autoFocus={autoFocus}
        />
      </div>
    </div>
  )
}

// ─── Corps ──────────────────────────────────────────────────────────────────

/** SVG lu comme texte : affiché en image (un `<img>` n'exécute aucun script du SVG). */
const svgDataUrl = (text: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`

function Body({
  path,
  content,
  displayText,
  error,
  shown,
  diff,
  reveal,
  revealed,
  onOpenFile,
  cwd,
  onStats,
  compact,
  autoFocus,
}: {
  path: string
  content: FileContent | undefined
  /** Texte montré en mode source : celui du fichier, ou sa version reformatée. */
  displayText: string | null
  error: string | undefined
  shown: ViewerMode | null
  diff: FileDiff | undefined
  reveal: FileViewerProps['reveal']
  revealed: RefObject<string | undefined>
  onOpenFile: FileViewerProps['onOpenFile']
  cwd: string
  onStats: (stats: DiffStats) => void
  compact: boolean
  autoFocus: boolean
}) {
  if (shown === 'changes') {
    if (!diff) return <LoadingState />
    if (diff.binary) {
      return (
        <StateMessage
          icon={Binary}
          title="Pas de diff texte"
          detail="Ce fichier est binaire ou trop volumineux pour être comparé ligne à ligne."
        />
      )
    }
    if (diff.original === diff.modified) {
      return (
        <StateMessage
          icon={GitCompareArrows}
          title="Aucun changement"
          detail="Le fichier est identique à sa version du dernier commit."
        />
      )
    }
    return <DiffView key={path} diff={diff} onStats={onStats} />
  }

  if (error)
    return <StateMessage icon={TriangleAlert} tone="error" title="Lecture impossible" detail={error} />
  if (!content) return <LoadingState />

  const name = baseName(path)
  switch (content.kind) {
    case 'text':
      if (shown === 'preview' && isSvgPath(path)) {
        return (
          <ImageView
            key={`${path}@${content.mtimeMs}`}
            src={svgDataUrl(content.text)}
            alt={name}
            compact={compact}
          />
        )
      }
      if (shown === 'preview') {
        return (
          <MarkdownPreview
            text={content.text}
            path={path}
            cwd={cwd}
            onOpenFile={onOpenFile}
            compact={compact}
          />
        )
      }
      return (
        <SourceView
          key={path}
          path={path}
          text={displayText ?? content.text}
          reveal={reveal}
          revealed={revealed}
          autoFocus={autoFocus}
        />
      )
    case 'image':
      return <ImageView key={content.url} src={content.url} alt={name} compact={compact} />
    case 'pdf':
      return <PdfView url={content.url} title={name} />
    case 'binary':
      return (
        <StateMessage
          icon={Binary}
          title="Fichier binaire"
          detail={`${formatSize(content.size)} · aucun aperçu possible dans Wally.`}
        />
      )
    case 'too-large':
      return (
        <StateMessage
          icon={FileWarning}
          title="Fichier trop volumineux"
          detail={`${formatSize(content.size)}, au-delà de la limite de ${formatSize(content.limit)} pour l'affichage.`}
        />
      )
    case 'directory':
      return (
        <StateMessage
          icon={Folder}
          title="C'est un dossier"
          detail="Son contenu se parcourt dans la colonne Fichiers."
        />
      )
    case 'missing':
      return (
        <StateMessage
          icon={FileX}
          title="Fichier introuvable"
          detail="Il a peut-être été supprimé, renommé ou déplacé."
        />
      )
  }
}

// ─── Barre d'outils ─────────────────────────────────────────────────────────

function DiffSummary({ diff, stats }: { diff: FileDiff; stats: DiffStats | null }) {
  const label =
    diff.original === null ? 'Nouveau fichier' : diff.modified === null ? 'Fichier supprimé' : null
  return (
    <span className="flex items-center gap-1.5">
      {label && <span>{label}</span>}
      {label && stats && <span aria-hidden>·</span>}
      {stats && (
        <span className="font-mono text-[11px]">
          {stats.added > 0 && <span className="text-add">+{stats.added}</span>}
          {stats.added > 0 && stats.removed > 0 && ' '}
          {stats.removed > 0 && <span className="text-del">−{stats.removed}</span>}
        </span>
      )}
    </span>
  )
}

function Toolbar({
  path,
  cwd,
  meta,
  modes,
  shown,
  onModeChange,
  format,
  actions,
  compact,
}: {
  path: string
  cwd: string
  meta: ReactNode
  modes: ViewerMode[]
  shown: ViewerMode | null
  onModeChange: (mode: ViewerMode) => void
  format: DisplayFormat
  actions: ReactNode
  compact: boolean
}) {
  const { dir, name } = displayPath(path, cwd)
  return (
    <div
      className={cx(
        'flex shrink-0 items-center gap-3 border-b border-line',
        compact ? 'h-[34px] pr-2 pl-3' : 'h-[38px] pr-2.5 pl-4',
      )}
    >
      <span title={path} className="flex min-w-0 items-baseline font-mono text-[11.5px]">
        {/* Le dossier se tronque par la gauche : on garde les dossiers les plus proches du fichier. */}
        {dir && (
          <span className="min-w-0 truncate text-ink-faint [direction:rtl]">
            <bdi>{dir}</bdi>
          </span>
        )}
        <span className="shrink-0 text-ink">{name}</span>
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        {meta && (
          <span className="mr-1.5 text-[11px] whitespace-nowrap text-ink-faint tabular-nums">{meta}</span>
        )}
        {format.available && <FormatButton format={format} />}
        {modes.length > 1 && shown && <ModeSwitch modes={modes} shown={shown} onChange={onModeChange} />}
        <CopyPathButton path={path} />
        {actions}
      </div>
    </div>
  )
}

function ModeSwitch({
  modes,
  shown,
  onChange,
}: {
  modes: ViewerMode[]
  shown: ViewerMode
  onChange: (mode: ViewerMode) => void
}) {
  return (
    <div role="tablist" aria-label="Affichage" className="flex items-center rounded-[7px] bg-control p-[2px]">
      {modes.map((m) => (
        <button
          key={m}
          type="button"
          role="tab"
          aria-selected={m === shown}
          onClick={() => onChange(m)}
          className={cx(
            'h-[22px] rounded-[5px] px-2 text-[11.5px] leading-none',
            m === shown
              ? 'bg-active text-ink-strong shadow-[0_0_0_1px_var(--color-line-strong)]'
              : 'text-ink-muted hover:text-ink',
          )}
        >
          {MODE_LABELS[m]}
        </button>
      ))}
    </div>
  )
}

/**
 * « Formater » : bascule entre le texte du fichier et sa version indentée. Enfoncé quand c'est actif ;
 * mis en avant (violet) quand le fichier tient sur une ligne, sans jamais reformater d'office.
 */
function FormatButton({ format }: { format: DisplayFormat }) {
  const title = format.disabledReason
    ? `Formater : ${format.disabledReason}`
    : format.active
      ? "Revenir au texte d'origine"
      : format.suggested
        ? "Ce fichier tient sur une ligne : l'afficher indenté (le fichier n'est pas modifié)"
        : "Afficher le texte indenté (le fichier n'est pas modifié)"
  return (
    <button
      type="button"
      aria-pressed={format.active}
      disabled={format.disabledReason !== null}
      onClick={format.toggle}
      title={title}
      className={cx(
        'flex h-[26px] items-center gap-1.5 rounded-md px-2 text-[11.5px] disabled:opacity-40',
        format.active
          ? 'bg-active text-ink-strong shadow-[0_0_0_1px_var(--color-line-strong)]'
          : format.suggested
            ? 'bg-accent-bg text-accent-ink shadow-[0_0_0_1px_var(--color-accent-line)] hover:text-ink-strong'
            : 'text-ink-muted hover:bg-hover hover:text-ink',
      )}
    >
      <Braces size={13} strokeWidth={1.75} aria-hidden />
      {format.pending ? 'Formatage…' : 'Formater'}
    </button>
  )
}

/** Échec du formatage : une bande discrète sous la barre d'outils, qui s'efface d'elle-même. */
function FormatNotice({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onClose, 8000)
    return () => clearTimeout(timer)
  }, [onClose])
  return (
    <div
      role="alert"
      className="flex h-8 shrink-0 items-center gap-2 border-b border-line bg-[rgba(189,61,74,0.07)] pr-2 pl-4 text-[12px] text-del"
    >
      <TriangleAlert size={13} strokeWidth={1.75} className="shrink-0" aria-hidden />
      <span className="selectable min-w-0 truncate">Impossible de reformater : {message}.</span>
      <button
        type="button"
        aria-label="Fermer"
        title="Fermer"
        onClick={onClose}
        className="ml-auto grid size-6 shrink-0 place-items-center rounded-md text-del/80 hover:bg-hover hover:text-del"
      >
        <X size={13} strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  )
}

/** Bouton icône de la barre d'outils, au style des autres boutons discrets de l'app. */
export function ToolbarButton({
  icon: Icon,
  label,
  onClick,
  tone = 'normal',
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
  tone?: 'normal' | 'ok'
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={cx(
        'grid size-[26px] place-items-center rounded-md hover:bg-hover',
        tone === 'ok' ? 'text-ok' : 'text-ink-muted hover:text-ink',
      )}
    >
      <Icon size={14} strokeWidth={1.75} aria-hidden />
    </button>
  )
}

function CopyPathButton({ path }: { path: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <ToolbarButton
      icon={copied ? Check : Copy}
      label={copied ? 'Chemin copié' : 'Copier le chemin'}
      tone={copied ? 'ok' : 'normal'}
      onClick={() => {
        navigator.clipboard.writeText(path).then(
          () => setCopied(true),
          () => {},
        )
      }}
    />
  )
}
