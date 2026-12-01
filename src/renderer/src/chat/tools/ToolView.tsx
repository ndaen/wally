import type { ToolCall } from '@shared/model'
import { memo } from 'react'
import { AgentCard } from './AgentCard'
import {
  BashCard,
  EditCard,
  GenericCard,
  PlanCard,
  QuestionsCard,
  ReadCard,
  SearchCard,
  TodoCard,
  WebFetchCard,
  WebSearchCard,
  WriteCard,
} from './cards'
import { RenderBoundary } from './shell'

function Card({ call }: { call: ToolCall }) {
  switch (call.name) {
    case 'Read':
      return <ReadCard call={call} />
    case 'Edit':
    case 'MultiEdit':
      return <EditCard call={call} />
    case 'Write':
      return <WriteCard call={call} />
    case 'Bash':
      return <BashCard call={call} />
    case 'Grep':
    case 'Glob':
      return <SearchCard call={call} />
    case 'TodoWrite':
      return <TodoCard call={call} />
    case 'WebFetch':
      return <WebFetchCard call={call} />
    case 'WebSearch':
      return <WebSearchCard call={call} />
    case 'AskUserQuestion':
      return <QuestionsCard call={call} />
    case 'ExitPlanMode':
      return <PlanCard call={call} />
    case 'Agent':
    case 'Task':
      return <AgentCard call={call} />
    default:
      return <GenericCard call={call} />
  }
}

/** Carte d'un appel d'outil ; une carte qui échoue à s'afficher se rabat sur la carte générique. */
export const ToolView = memo(function ToolView({ call }: { call: ToolCall }) {
  return (
    <RenderBoundary fallback={() => <GenericCard call={call} />}>
      <Card call={call} />
    </RenderBoundary>
  )
})
