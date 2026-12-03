import type { AgentNode, Conversation } from '@shared/model'
import { ArrowLeft, Bot } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  AgentsContext,
  type ChatActions,
  ChatActionsContext,
  ExpansionContext,
  type OpenFileOptions,
  useAgentControls,
  useTask,
} from '../chat/context'
import { NestedItems } from '../chat/items'
import { type AgentTreeNode, buildAgentTree, flattenAgentTree } from '../chat/lib/agentTree'
import { formatModel } from '../chat/lib/format'
import { resolvePath } from '../chat/lib/paths'
import { skipRepeatedPrompt } from '../chat/lib/tools'
import { Markdown } from '../chat/markdown/Markdown'
import { agentNodeDisplay, Chrono, isRunning, StopButton, UsageMeta } from '../chat/tools/agentParts'
import { FoldableMarkdown, SectionLabel } from '../chat/tools/shell'
import { cx, StatusBadge } from '../chat/ui'

interface Props {
  conversation: Conversation | null
  /** `toolUseId` de l'agent ouvert en détail ; `null` : la liste. */
  selected: string | null
  onSelect(toolUseId: string | null): void
  onOpenFile(path: string, line?: number, options?: OpenFileOptions): void
}

const DOT: Record<string, string> = {
  running: 'bg-warn',
  done: 'bg-ok',
  stopped: 'bg-ink-faint',
  error: 'bg-del',
  rejected: 'bg-del',
}

/** Panneau Agents de la colonne de droite : l'arbre des agents de la session, puis le détail de l'un d'eux. */
export function AgentsPanel({ conversation, selected, onSelect, onOpenFile }: Props) {
  const agents = conversation?.agents
  const agent = selected && agents ? agents[selected] : undefined
  const tree = useMemo(() => buildAgentTree(agents ?? {}), [agents])
  // État déplié des éléments du fil (cartes, consignes), conservé tant que le panneau est monté.
  const [expansion] = useState(() => new Map<string, boolean>())
  const cwd = conversation?.cwd ?? ''
  const actions = useMemo<ChatActions>(
    () => ({
      cwd,
      resolve: (path) => resolvePath(path, cwd),
      openFile: (path, line, options) => onOpenFile(resolvePath(path, cwd), line, options),
      contentResized: () => {},
    }),
    [cwd, onOpenFile],
  )

  return (
    <ChatActionsContext.Provider value={actions}>
      <AgentsContext.Provider value={agents ?? {}}>
        <ExpansionContext.Provider value={expansion}>
          <aside aria-label="Agents" className="flex min-h-0 flex-1 flex-col">
            {agent ? (
              <AgentDetail agent={agent} onBack={() => onSelect(null)} />
            ) : tree.counts.total === 0 ? (
              <p className="px-4 pt-3 text-[12px] text-ink-faint">Aucun agent dans cette session.</p>
            ) : (
              <AgentList tree={tree} onSelect={onSelect} />
            )}
          </aside>
        </ExpansionContext.Provider>
      </AgentsContext.Provider>
    </ChatActionsContext.Provider>
  )
}

function AgentList({
  tree,
  onSelect,
}: {
  tree: ReturnType<typeof buildAgentTree>
  onSelect(id: string): void
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      <Group title="En cours" nodes={tree.running} count={tree.counts.running} onSelect={onSelect} />
      <Group title="Terminés" nodes={tree.finished} count={tree.counts.finished} onSelect={onSelect} />
    </div>
  )
}

function Group({
  title,
  nodes,
  count,
  onSelect,
}: {
  title: string
  nodes: AgentTreeNode[]
  count: number
  onSelect(id: string): void
}) {
  if (count === 0) return null
  return (
    <section aria-label={title} className="mt-2">
      <h2 className="px-2 pt-1 pb-1 text-[10px] font-medium tracking-[0.11em] text-ink-faint uppercase">
        {title} · {count}
      </h2>
      <ul>
        {flattenAgentTree(nodes).map((node) => (
          <AgentRow key={node.agent.toolUseId} node={node} onSelect={onSelect} />
        ))}
      </ul>
    </section>
  )
}

function AgentRow({ node, onSelect }: { node: AgentTreeNode; onSelect(id: string): void }) {
  const { agent, level } = node
  const { canStop, stopAgent } = useAgentControls()
  const task = useTask(agent.toolUseId, agent.agentId)
  const { state, label } = agentNodeDisplay(agent)
  const running = state === 'running'
  return (
    <li className="group relative" style={{ paddingLeft: level * 14 }}>
      <button
        type="button"
        onClick={() => onSelect(agent.toolUseId)}
        title={agent.description}
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[12px] hover:bg-hover"
      >
        <span
          role="img"
          aria-label={label}
          title={label}
          className={cx('size-1.5 shrink-0 rounded-full', DOT[state])}
        />
        <span className="shrink-0 font-medium text-ink">{agent.agentType ?? 'agent'}</span>
        <span className="min-w-0 flex-1 truncate text-ink-muted">{agent.description}</span>
        <span className="shrink-0 text-[11px] text-ink-faint group-focus-within:invisible group-hover:invisible">
          <Chrono
            running={running}
            startedAt={agent.startedAt}
            endedAt={agent.endedAt}
            durationMs={agent.usage?.durationMs}
          />
        </span>
      </button>
      {canStop && isRunning(task) && (
        <StopButton
          onStop={() => stopAgent(task.id)}
          className="absolute top-1 right-3 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
        />
      )}
    </li>
  )
}

function AgentDetail({ agent, onBack }: { agent: AgentNode; onBack(): void }) {
  const { canStop, stopAgent } = useAgentControls()
  const task = useTask(agent.toolUseId, agent.agentId)
  const { state, label } = agentNodeDisplay(agent)
  const first = agent.items[0]
  const prompt = first?.kind === 'prompt' ? first.text : undefined
  const items = useMemo(() => skipRepeatedPrompt(agent.items, prompt), [agent.items, prompt])
  const model = formatModel(agent.model)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-line px-3 pb-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onBack}
            title="Retour à la liste"
            aria-label="Retour à la liste des agents"
            className="-ml-1 grid size-6 shrink-0 place-items-center rounded text-ink-muted hover:bg-hover hover:text-ink"
          >
            <ArrowLeft size={14} strokeWidth={1.75} />
          </button>
          <Bot size={13} strokeWidth={1.75} className="shrink-0 text-accent-ink" />
          <span className="min-w-0 truncate rounded border border-accent-line bg-accent-bg px-1.5 font-mono text-[11px] leading-[18px] text-accent-ink">
            {agent.agentType ?? 'agent'}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {canStop && isRunning(task) && <StopButton onStop={() => stopAgent(task.id)} />}
          </span>
        </div>
        {agent.description && (
          <p className="mt-2 text-[12.5px] leading-snug text-ink-body">{agent.description}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-faint">
          <StatusBadge state={state} label={label} />
          {model && <span>{model}</span>}
          {agent.background && <span>arrière-plan</span>}
          <Chrono
            running={state === 'running'}
            startedAt={agent.startedAt}
            endedAt={agent.endedAt}
            durationMs={agent.usage?.durationMs}
          />
          <UsageMeta usage={agent.usage} />
        </div>
      </div>
      <div className="selectable min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
        {prompt && (
          <div>
            <SectionLabel>Consigne</SectionLabel>
            <FoldableMarkdown text={prompt} stateKey={`panel-prompt:${agent.toolUseId}`} maxLines={6} small />
          </div>
        )}
        {agent.report && (
          <div>
            <SectionLabel>Rapport</SectionLabel>
            <Markdown text={agent.report} size="sm" />
          </div>
        )}
        <div>
          <SectionLabel>Fil de l’agent</SectionLabel>
          {items.length > 0 ? (
            <NestedItems items={items} />
          ) : (
            <p className="text-[12px] text-ink-faint">
              {state === 'running' ? 'L’agent démarre…' : 'Le fil de cet agent n’est pas disponible.'}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
