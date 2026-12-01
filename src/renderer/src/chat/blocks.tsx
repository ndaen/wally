import type { ToolCall, TurnBlock } from '@shared/model'
import { Brain, Layers } from 'lucide-react'
import { memo, useMemo } from 'react'
import { useChatActions, useExpanded } from './context'
import { firstLine, plural } from './lib/format'
import { type BlockEntry, groupBlocks, groupLabel } from './lib/group'
import { toolDisplayName, toolState, toolTarget } from './lib/tools'
import { Markdown } from './markdown/Markdown'
import { StateIcon, toolIcon } from './tools/shell'
import { ToolView } from './tools/ToolView'
import { Chevron, cx, StatusBadge } from './ui'

/**
 * Réflexion de Claude : repliée par défaut, aperçu d'une ligne. `row` : ligne compacte d'un
 * groupe d'outils (sans cadre, le groupe en a déjà un).
 */
export function ThinkingBlock({
  text,
  stateKey,
  variant = 'card',
}: {
  text: string
  stateKey: string
  variant?: 'card' | 'row'
}) {
  const [open, toggle] = useExpanded(`thinking:${stateKey}`)
  const row = variant === 'row'
  return (
    <div className={row ? 'border-t border-line first:border-t-0' : 'rounded-lg border border-line'}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className={cx(
          'flex w-full min-w-0 items-center gap-2 text-left text-[12px] hover:bg-hover',
          row ? 'px-3 py-[5px]' : 'rounded-lg px-3 py-1.5',
        )}
      >
        <Brain size={12} strokeWidth={1.75} className="shrink-0 text-ink-faint" />
        <span className={cx('shrink-0', row ? 'text-ink-muted' : 'font-medium text-ink-muted')}>
          Réflexion
        </span>
        {!open && <span className="min-w-0 truncate text-ink-faint italic">{firstLine(text)}</span>}
        <Chevron open={open} className="ml-auto" />
      </button>
      {open && (
        <div className={cx('px-3.5 py-2.5', !row && 'border-t border-line')}>
          <Markdown text={text} tone="soft" size="sm" />
        </div>
      )}
    </div>
  )
}

/** Ligne compacte d'un outil dans un groupe ; un clic la déplie en carte complète. */
function CompactTool({ call }: { call: ToolCall }) {
  const { cwd } = useChatActions()
  const [open, toggle] = useExpanded(`row:${call.id}`)
  const target = toolTarget(call, cwd)
  return (
    <div className="border-t border-line first:border-t-0">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-2 px-3 py-[5px] text-left text-[12px] hover:bg-hover"
      >
        <span className="shrink-0 text-ink-faint">{toolIcon(call.name)}</span>
        <span className="shrink-0 text-ink-body">{toolDisplayName(call.name)}</span>
        {target && (
          <span className={cx('min-w-0 truncate text-ink-muted', target.mono && 'font-mono text-[11.5px]')}>
            {target.text}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-2 pl-1">
          <StateIcon state={toolState(call)} />
          <Chevron open={open} />
        </span>
      </button>
      {open && (
        <div className="px-2 pb-2">
          <ToolView call={call} />
        </div>
      )}
    </div>
  )
}

/** Plusieurs outils à la suite : « 6 actions · Read ×4 · Grep ×2 », replié par défaut. */
function ToolGroup({ entry, itemId }: { entry: Extract<BlockEntry, { kind: 'group' }>; itemId: string }) {
  const [open, toggle] = useExpanded(`group:${entry.key}`)
  const { cwd } = useChatActions()
  const [count, ...names] = groupLabel(entry.calls).split(' · ')
  const states = entry.calls.map(toolState)
  const running = entry.calls.find((c) => !c.result)
  const errors = states.filter((s) => s === 'error' || s === 'rejected').length
  const runningTarget = running ? toolTarget(running, cwd) : null
  return (
    <section className="overflow-hidden rounded-lg border border-line bg-card">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-[12px] hover:bg-hover"
      >
        <Layers size={12} strokeWidth={1.75} className="shrink-0 text-ink-muted" />
        <span className="shrink-0 font-medium text-ink">{count}</span>
        <span className="min-w-0 truncate text-ink-muted">
          {names.join(' · ')}
          {running && runningTarget && <span className="text-ink-faint"> — {runningTarget.text}</span>}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2.5 pl-1">
          {running ? (
            <StatusBadge state="running" label="En cours" />
          ) : errors > 0 ? (
            <StatusBadge state="error" label={plural(errors, 'erreur')} />
          ) : (
            <StatusBadge state="done" label="Fait" />
          )}
          <Chevron open={open} />
        </span>
      </button>
      {open && (
        <div className="border-t border-line">
          {entry.blocks.map(({ block, index }) =>
            block.type === 'tool' ? (
              <CompactTool key={block.call.id} call={block.call} />
            ) : block.type === 'thinking' && block.text.trim() ? (
              <ThinkingBlock
                key={`b:${index}`}
                text={block.text}
                stateKey={`${itemId}:${index}`}
                variant="row"
              />
            ) : null,
          )}
        </div>
      )}
    </section>
  )
}

function Block({ block, stateKey }: { block: TurnBlock; stateKey: string }) {
  if (block.type === 'text') return block.text.trim() ? <Markdown text={block.text} /> : null
  if (block.type === 'thinking')
    return block.text.trim() ? <ThinkingBlock text={block.text} stateKey={stateKey} /> : null
  return <ToolView call={block.call} />
}

/** Les blocs d'un tour dans l'ordre, les outils consécutifs regroupés. */
export const TurnBlocks = memo(function TurnBlocks({
  blocks,
  itemId,
}: {
  blocks: TurnBlock[]
  itemId: string
}) {
  const entries = useMemo(() => groupBlocks(blocks), [blocks])
  return (
    <>
      {entries.map((entry) =>
        entry.kind === 'group' ? (
          <ToolGroup key={`g:${entry.key}`} entry={entry} itemId={itemId} />
        ) : (
          <Block
            key={entry.block.type === 'tool' ? `t:${entry.block.call.id}` : `b:${entry.index}`}
            block={entry.block}
            stateKey={`${itemId}:${entry.index}`}
          />
        ),
      )}
    </>
  )
})
