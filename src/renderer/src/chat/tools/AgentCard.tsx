import type { ToolCall } from '@shared/model'
import { Bot, CornerDownRight, PanelRight } from 'lucide-react'
import { useMemo } from 'react'
import { useAgent, useAgentControls, useChatActions, useExpanded, useTask } from '../context'
import { NestedItems } from '../items'
import { formatModel } from '../lib/format'
import { lastStep, parseAgentResult, skipRepeatedPrompt, str } from '../lib/tools'
import { Markdown } from '../markdown/Markdown'
import { Chevron, cx, StatusBadge } from '../ui'
import { agentDisplay, Chrono, isRunning, StopButton, UsageMeta } from './agentParts'
import { FoldableMarkdown, SectionLabel } from './shell'

/**
 * Carte d'un sous-agent (Agent/Task) : type, description, modèle, statut, chrono. Dépliée : la
 * consigne puis la conversation de l'agent, en retrait, avec ses propres agents à l'intérieur.
 */
export function AgentCard({ call }: { call: ToolCall }) {
  const agent = useAgent(call.id)
  const { cwd } = useChatActions()
  const [open, toggle] = useExpanded(`agent:${call.id}`)
  const input = call.input
  const type = agent?.agentType ?? str(input.subagent_type) ?? 'general-purpose'
  const description = agent?.description ?? str(input.description)
  const model = formatModel(agent?.model ?? str(input.model))
  const prompt = str(input.prompt)
  const result = useMemo(() => (call.result ? parseAgentResult(call.result.text) : null), [call.result])
  const { state, label } = agentDisplay(call, agent)
  const { canStop, stopAgent, openAgentPanel } = useAgentControls()
  const task = useTask(call.id, agent?.agentId)
  const report = agent?.report ?? result?.report
  const step = state === 'running' && agent ? lastStep(agent.items, cwd) : null
  const items = useMemo(() => (agent ? skipRepeatedPrompt(agent.items, prompt) : []), [agent, prompt])

  return (
    <section
      className={cx(
        '@container overflow-hidden rounded-lg border bg-card',
        state === 'error' || state === 'rejected' ? 'border-del/25' : 'border-line',
      )}
    >
      <div className="flex items-center pr-1.5 hover:bg-hover">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 py-2 pl-3 text-left text-[12px]"
        >
          <Bot size={13} strokeWidth={1.75} className="shrink-0 text-accent-ink" />
          <span className="shrink-0 font-medium text-ink">Agent</span>
          <span className="shrink-0 rounded border border-accent-line bg-accent-bg px-1.5 font-mono text-[11px] leading-[18px] text-accent-ink">
            {type}
          </span>
          {description && <span className="min-w-0 truncate text-ink-body">{description}</span>}
          <span className="ml-auto flex shrink-0 items-center gap-2.5 pl-1 text-[11px] text-ink-faint">
            {model && <span className="hidden @[640px]:inline">{model}</span>}
            {agent?.background && <span>arrière-plan</span>}
            <UsageMeta usage={agent?.usage} narrowHidesTokens />
            <Chrono
              running={state === 'running'}
              startedAt={agent?.startedAt}
              endedAt={agent?.endedAt}
              durationMs={agent?.usage?.durationMs}
            />
            <StatusBadge state={state} label={label} />
            <Chevron open={open} />
          </span>
        </button>
        {agent && (
          <button
            type="button"
            title="Voir dans le panneau Agents"
            aria-label="Voir dans le panneau Agents"
            onClick={() => openAgentPanel(call.id)}
            className="grid size-6 shrink-0 place-items-center rounded text-ink-faint hover:bg-hover hover:text-ink"
          >
            <PanelRight size={12} strokeWidth={1.75} />
          </button>
        )}
        {canStop && isRunning(task) && <StopButton onStop={() => stopAgent(task.id)} />}
      </div>

      {!open && step && (
        <div className="flex min-w-0 items-center gap-1.5 px-3 pb-2 pl-[34px] text-[11.5px] text-ink-muted">
          <CornerDownRight size={11} strokeWidth={1.75} className="shrink-0 text-ink-faint" />
          <span className="truncate">{step}</span>
        </div>
      )}

      {open && (
        <div className="space-y-4 border-t border-line bg-app/60 px-3.5 py-3.5">
          {prompt && (
            <div>
              <SectionLabel>Consigne</SectionLabel>
              <FoldableMarkdown text={prompt} stateKey={`prompt:${call.id}`} maxLines={8} small />
            </div>
          )}
          {agent?.background && agent.report && (
            <div>
              <SectionLabel>Rapport final</SectionLabel>
              <Markdown text={agent.report} />
            </div>
          )}
          {items.length > 0 ? (
            <div>
              <SectionLabel>Travail de l’agent</SectionLabel>
              <div className="border-l border-line-strong pl-3.5">
                <NestedItems items={items} />
              </div>
            </div>
          ) : report && !agent?.background ? (
            <div>
              <SectionLabel>Rapport</SectionLabel>
              <Markdown text={report} />
            </div>
          ) : (
            <p className="text-[12px] text-ink-faint">
              {state === 'running' ? 'L’agent démarre…' : 'Le fil de cet agent n’est pas disponible.'}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
