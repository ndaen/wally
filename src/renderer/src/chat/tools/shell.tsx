import type { ToolCall } from '@shared/model'
import {
  Ban,
  Bot,
  Check,
  CircleDashed,
  ClipboardList,
  FilePlus,
  FolderSearch,
  Globe,
  ListTodo,
  MessageCircleQuestionMark,
  Pencil,
  Plug,
  Search,
  SquareTerminal,
  TextSearch,
  Wrench,
  X,
} from 'lucide-react'
import { Component, type ReactNode, useMemo } from 'react'
import { useExpanded } from '../context'
import { countLines } from '../lib/format'
import { stateLabel, type ToolState, toolDisplayName, toolState } from '../lib/tools'
import { Markdown } from '../markdown/Markdown'
import { type BadgeState, cx, ShowAllButton, StatusBadge } from '../ui'

const ICON = { size: 12, strokeWidth: 1.75 } as const

/** Icône d'un outil (en-têtes de cartes et lignes compactes des groupes). */
export function toolIcon(name: string): ReactNode {
  switch (name) {
    case 'Read':
      return <Search {...ICON} />
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return <Pencil {...ICON} />
    case 'Write':
      return <FilePlus {...ICON} />
    case 'Bash':
      return <SquareTerminal {...ICON} />
    case 'Grep':
      return <TextSearch {...ICON} />
    case 'Glob':
      return <FolderSearch {...ICON} />
    case 'TodoWrite':
      return <ListTodo {...ICON} />
    case 'WebFetch':
    case 'WebSearch':
      return <Globe {...ICON} />
    case 'AskUserQuestion':
      return <MessageCircleQuestionMark {...ICON} />
    case 'ExitPlanMode':
      return <ClipboardList {...ICON} />
    case 'Agent':
    case 'Task':
      return <Bot {...ICON} />
    default:
      return name.startsWith('mcp__') ? <Plug {...ICON} /> : <Wrench {...ICON} />
  }
}

/** Statut réduit à son icône, pour les lignes compactes. */
export function StateIcon({ state }: { state: ToolState }) {
  const title = { running: 'En cours', done: 'Fait', error: 'Erreur', rejected: 'Refusé' }[state]
  return (
    <span title={title} className="flex shrink-0">
      {state === 'running' && <CircleDashed size={11} strokeWidth={2} className="text-warn" />}
      {state === 'done' && <Check size={11} strokeWidth={2} className="text-ok" />}
      {state === 'error' && <X size={11} strokeWidth={2} className="text-del" />}
      {state === 'rejected' && <Ban size={11} strokeWidth={2} className="text-del" />}
    </span>
  )
}

/**
 * Coque commune des cartes d'outils, au style de la maquette : icône, nom, cible (chemin,
 * commande…), informations courtes, statut à droite, puis le corps.
 */
export function ToolCard({
  call,
  title,
  target,
  meta,
  status,
  children,
}: {
  call: ToolCall
  title?: string
  target?: ReactNode
  meta?: ReactNode
  /** Remplace le statut déduit de l'appel (badge et bordure) : tâche de fond, dont la fin vient d'ailleurs. */
  status?: { state: BadgeState; label: string }
  children?: ReactNode
}) {
  const shown = status ?? { state: toolState(call), label: stateLabel(call.name, toolState(call)) }
  const state = shown.state
  return (
    <section
      className={cx(
        'overflow-hidden rounded-lg border bg-card',
        state === 'error' || state === 'rejected' ? 'border-del/25' : 'border-line',
      )}
    >
      <header className="flex min-w-0 items-center gap-2 px-3 py-2 text-[12px]">
        <span className="shrink-0 text-ink-muted">{toolIcon(call.name)}</span>
        <span className="shrink-0 font-medium text-ink">{title ?? toolDisplayName(call.name)}</span>
        {target && <span className="min-w-0 truncate text-[11.5px] text-ink-muted">{target}</span>}
        <span className="ml-auto flex shrink-0 items-center gap-2.5 pl-1">
          {meta && <span className="flex items-center gap-2 text-[11px] text-ink-faint">{meta}</span>}
          <StatusBadge state={state} label={shown.label} />
        </span>
      </header>
      {children && <div className="border-t border-line">{children}</div>}
    </section>
  )
}

/** Petit intertitre dans un corps de carte (« Consigne », « Entrée »…). */
export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="mb-1.5 text-[10px] font-medium tracking-[0.11em] text-ink-faint uppercase">
      {children}
    </div>
  )
}

/**
 * Markdown replié au-delà d'une certaine longueur (plan, consigne d'agent, page web résumée) :
 * hauteur bornée, « Tout afficher » en dessous.
 */
export function FoldableMarkdown({
  text,
  stateKey,
  maxLines = 14,
  small = false,
  className,
}: {
  text: string
  stateKey: string
  maxLines?: number
  /** 13 px au lieu de 14 : texte secondaire d'une carte (consigne, page web résumée). */
  small?: boolean
  className?: string
}) {
  const [all, toggle] = useExpanded(`all:${stateKey}`)
  const lines = useMemo(() => countLines(text), [text])
  const foldable = lines > maxLines + 3 || text.length > maxLines * 110
  return (
    <div className={className}>
      <div className={cx(foldable && !all && 'max-h-[300px] overflow-hidden')}>
        <Markdown text={text} size={small ? 'sm' : 'md'} />
      </div>
      {foldable && (
        <button
          type="button"
          onClick={toggle}
          className="mt-1.5 rounded px-1 py-0.5 text-[11.5px] text-ink-muted hover:bg-hover hover:text-ink"
        >
          {all ? 'Réduire' : 'Tout afficher'}
        </button>
      )}
    </div>
  )
}

/** Liste repliée au-delà de `max` éléments. */
export function FoldableList<T>({
  items,
  stateKey,
  max = 8,
  render,
  unit = 'résultat',
  className,
}: {
  items: T[]
  stateKey: string
  max?: number
  render: (item: T, index: number) => ReactNode
  unit?: string
  className?: string
}) {
  const [all, toggle] = useExpanded(`all:${stateKey}`)
  const foldable = items.length > max + 2
  const shown = all || !foldable ? items : items.slice(0, max)
  return (
    <div className={className}>
      {shown.map(render)}
      {foldable && <ShowAllButton open={all} hidden={items.length - max} onClick={toggle} unit={unit} />}
    </div>
  )
}

/**
 * Rattrape une carte ou un élément qui n'arrive pas à s'afficher (forme de données inattendue) :
 * le reste du fil continue de s'afficher.
 */
export class RenderBoundary extends Component<
  { fallback: (error: Error) => ReactNode; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  render() {
    return this.state.error ? this.props.fallback(this.state.error) : this.props.children
  }
}
