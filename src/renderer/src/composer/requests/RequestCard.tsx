import type { PendingRequest, RequestAnswer } from '@shared/runner'
import { PermissionCard } from './PermissionCard'
import { PlanCard } from './PlanCard'
import { QuestionCard } from './QuestionCard'

/**
 * Les demandes de Claude, une à la fois : la plus ancienne, avec « 1 sur 3 » s'il y en a d'autres.
 * Chaque carte est remontée quand la demande change (`key`) : rien ne passe de l'une à l'autre.
 */
export function RequestCard({
  requests,
  onAnswer,
}: {
  requests: PendingRequest[]
  onAnswer: (requestId: string, answer: RequestAnswer) => void
}) {
  const request = requests[0]
  if (!request) return null
  const position = { index: 1, total: requests.length }
  const answer = (value: RequestAnswer) => onAnswer(request.id, value)
  switch (request.kind) {
    case 'permission':
      return <PermissionCard key={request.id} request={request} position={position} onAnswer={answer} />
    case 'question':
      return <QuestionCard key={request.id} request={request} position={position} onAnswer={answer} />
    case 'plan':
      return <PlanCard key={request.id} request={request} position={position} onAnswer={answer} />
  }
}
