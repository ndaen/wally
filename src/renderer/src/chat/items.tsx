import type { TranscriptItem } from '@shared/model'
import { GitBranch, Info, ListCollapse, PencilLine, Sparkles, SquareTerminal, UserRound } from 'lucide-react'
import { memo, type ReactNode, useMemo } from 'react'
import { imageAttachments, requestEdit, useHasEditTarget } from '../composer/lib/editRequest'
import { TurnBlocks } from './blocks'
import { useChatActions, useExpanded } from './context'
import { formatClock, formatModel, headLines, stripAnsi } from './lib/format'
import { turnMarkdown } from './lib/tools'
import { Markdown } from './markdown/Markdown'
import { RenderBoundary } from './tools/shell'
import { Chevron, CopyButton, ImageStrip, LinkifiedText, OutputBlock, ShowAllButton } from './ui'

type Item<K extends TranscriptItem['kind']> = Extract<TranscriptItem, { kind: K }>

function Meta({
  who,
  timestamp,
  model,
  children,
}: {
  who: string
  timestamp?: number | undefined
  model?: string | null
  children?: ReactNode
}) {
  const time = formatClock(timestamp)
  return (
    <div className="flex items-center gap-2 leading-7">
      <span className="text-[13px] font-semibold text-ink-strong">{who}</span>
      {time && <time className="text-[11px] text-ink-faint">{time}</time>}
      {model && (
        <span className="rounded border border-line px-1.5 text-[10.5px] leading-4 text-ink-muted">
          {model}
        </span>
      )}
      {children}
    </div>
  )
}

/** Texte tapé par l'utilisateur : retours à la ligne gardés, liens cliquables, replié s'il est très long. */
function PromptText({ text, stateKey }: { text: string; stateKey: string }) {
  const [all, toggle] = useExpanded(`all:${stateKey}`)
  const max = 24
  const { head, total } = useMemo(() => headLines(text, max), [text])
  const foldable = total > max + 4
  return (
    <>
      <p className="text-[14px] leading-[1.7] whitespace-pre-wrap text-ink-body [overflow-wrap:anywhere]">
        <LinkifiedText text={all || !foldable ? text : head} />
      </p>
      {foldable && <ShowAllButton open={all} hidden={total - max} onClick={toggle} />}
    </>
  )
}

function PromptItem({ item, nested }: { item: Item<'prompt'>; nested: boolean }) {
  const body = (
    <>
      {item.text.trim() && <PromptText text={item.text} stateKey={item.id} />}
      {item.images.length > 0 && <ImageStrip images={item.images} className="mt-2.5" />}
    </>
  )
  // Dans un agent, un « prompt » est un message de l'agent parent.
  if (nested) {
    return (
      <div>
        <div className="mb-1 text-[11.5px] font-medium text-ink-muted">Message reçu</div>
        {body}
      </div>
    )
  }
  return (
    <article className="group flex gap-3.5">
      <div className="grid size-7 shrink-0 place-items-center rounded-[7px] border border-user-line bg-user text-[11px] font-semibold text-user-ink">
        <UserRound size={14} strokeWidth={1.75} aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <Meta who="Toi" timestamp={item.timestamp}>
          <EditButton item={item} />
        </Meta>
        <div className="mt-1">{body}</div>
      </div>
    </article>
  )
}

/**
 * « Modifier » : met ce message dans la barre de prompt, dont l'envoi crée une branche (la session
 * d'origine reste intacte). Absent sans barre qui l'accepte (session verrouillée, tour en cours, brouillon)
 * et sur le premier message (une nouvelle session fait la même chose) ou glissé dans un tour (`queued`).
 */
function EditButton({ item }: { item: Item<'prompt'> }) {
  const hasTarget = useHasEditTarget()
  const { firstPromptId } = useChatActions()
  if (!hasTarget || item.queued || item.id === firstPromptId) return null
  return (
    <button
      type="button"
      aria-label="Modifier ce message"
      title="Modifier ce message (crée une nouvelle branche)"
      onClick={() =>
        requestEdit({
          kind: 'edit',
          targetId: item.id,
          text: item.text,
          attachments: imageAttachments(item.images),
        })
      }
      className="ml-1 flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-ink-muted opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-ink focus-visible:opacity-100"
    >
      <PencilLine size={12} strokeWidth={1.75} aria-hidden />
      Modifier
    </button>
  )
}

/**
 * « Repartir d'ici » : le prochain message partira dans une nouvelle session gardée jusqu'à cette réponse.
 * Mêmes absences que « Modifier », plus une réponse pas encore écrite (`live:`) ou suivie d'autre chose
 * qu'un message (`unbranchable`).
 */
function BranchButton({ turnId }: { turnId: string }) {
  const hasTarget = useHasEditTarget()
  const { unbranchable } = useChatActions()
  if (!hasTarget || turnId.startsWith('live:') || unbranchable?.has(turnId)) return null
  return (
    <button
      type="button"
      title="Continuer dans une nouvelle branche à partir de cette réponse"
      onClick={() => requestEdit({ kind: 'fork', targetId: turnId })}
      className="flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11.5px] text-ink-muted hover:bg-hover hover:text-ink"
    >
      <GitBranch size={12} strokeWidth={1.75} aria-hidden />
      Repartir d’ici
    </button>
  )
}

function TurnItem({ item, nested }: { item: Item<'turn'>; nested: boolean }) {
  const hasText = item.blocks.some((b) => b.type === 'text' && b.text.trim())
  if (nested) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <TurnBlocks blocks={item.blocks} itemId={item.id} />
      </div>
    )
  }
  return (
    <article className="flex gap-3.5">
      <div className="grid size-7 shrink-0 place-items-center rounded-[7px] border border-accent-line bg-accent-bg text-accent-ink">
        <Sparkles size={13} strokeWidth={1.75} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3.5">
        <Meta who="Claude" timestamp={item.timestamp} model={formatModel(item.model)} />
        <TurnBlocks blocks={item.blocks} itemId={item.id} />
        {hasText && (
          <div className="flex items-center gap-1 border-t border-line pt-2">
            <CopyButton getText={() => turnMarkdown(item.blocks)} className="-ml-1.5" />
            <BranchButton turnId={item.id} />
          </div>
        )}
      </div>
    </article>
  )
}

/** « Conversation compactée » sur une ligne ; dépliée, le résumé que Claude a gardé. */
function CompactionItem({ item }: { item: Item<'compaction'> }) {
  const [open, toggle] = useExpanded(`compaction:${item.id}`)
  return (
    <div>
      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-line" />
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] text-ink-muted hover:bg-hover hover:text-ink"
        >
          <ListCollapse size={12} strokeWidth={1.75} />
          Conversation compactée
          {formatClock(item.timestamp) && (
            <span className="text-ink-faint">· {formatClock(item.timestamp)}</span>
          )}
          <Chevron open={open} />
        </button>
        <span className="h-px flex-1 bg-line" />
      </div>
      {open && (
        <div className="mt-3 rounded-lg border border-line bg-card px-4 py-3">
          <Markdown text={item.summary} size="sm" />
        </div>
      )}
    </div>
  )
}

/** Commande slash tapée par l'utilisateur : pastille, arguments, sortie repliée si longue. */
function CommandItem({ item }: { item: Item<'command'> }) {
  const name = item.name.startsWith('/') || item.name === '!' ? item.name : `/${item.name}`
  const output = useMemo(() => (item.output ? stripAnsi(item.output).trimEnd() : ''), [item.output])
  return (
    <div className="flex gap-3.5">
      <div className="grid size-7 shrink-0 place-items-center text-ink-faint">
        <SquareTerminal size={14} strokeWidth={1.75} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-h-7 flex-wrap items-center gap-2">
          <span className="inline-flex max-w-full items-baseline gap-1.5 rounded-md border border-line bg-card px-2 py-0.5 font-mono text-[12px]">
            <span className="text-accent-ink">{name}</span>
            {item.args && <span className="truncate text-ink-body">{item.args}</span>}
          </span>
          {formatClock(item.timestamp) && (
            <time className="text-[11px] text-ink-faint">{formatClock(item.timestamp)}</time>
          )}
        </div>
        {output && (
          <div className="mt-1.5 rounded-lg border border-line bg-card px-3 py-2">
            <OutputBlock text={output} stateKey={`cmd:${item.id}`} maxLines={6} links />
          </div>
        )}
      </div>
    </div>
  )
}

function NoticeItem({ item }: { item: Item<'notice'> }) {
  return (
    <div className="flex items-center justify-center gap-1.5 text-[11.5px] text-ink-faint">
      <Info size={12} strokeWidth={1.75} className="shrink-0" />
      <span>{item.text}</span>
      {formatClock(item.timestamp) && <span>· {formatClock(item.timestamp)}</span>}
    </div>
  )
}

/** Un élément du fil, au premier niveau ou (`nested`) dans la carte d'un agent. */
export const ItemView = memo(function ItemView({
  item,
  nested = false,
}: {
  item: TranscriptItem
  nested?: boolean
}) {
  return (
    <RenderBoundary
      fallback={(error) => (
        <p className="text-center text-[11.5px] text-del">
          Élément illisible ({item.kind}) : {error.message}
        </p>
      )}
    >
      {item.kind === 'prompt' && <PromptItem item={item} nested={nested} />}
      {item.kind === 'turn' && <TurnItem item={item} nested={nested} />}
      {item.kind === 'compaction' && <CompactionItem item={item} />}
      {item.kind === 'command' && <CommandItem item={item} />}
      {item.kind === 'notice' && <NoticeItem item={item} />}
    </RenderBoundary>
  )
})

/** Conversation d'un sous-agent, affichée dans sa carte (récursif : ses agents ont leurs cartes). */
export function NestedItems({ items }: { items: TranscriptItem[] }) {
  return (
    <div className="flex flex-col gap-3.5">
      {items.map((item) => (
        <ItemView key={item.id} item={item} nested />
      ))}
    </div>
  )
}
