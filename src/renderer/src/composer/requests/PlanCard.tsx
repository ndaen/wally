import type { PendingRequest, RequestAnswer } from '@shared/runner'
import { ClipboardList } from 'lucide-react'
import { useRef, useState } from 'react'
import { useChatActions } from '../../chat/context'
import { shortenPath } from '../../chat/lib/paths'
import { Markdown } from '../../chat/markdown/Markdown'
import { FileLink } from '../../chat/ui'
import { useCardKeys } from '../hooks'
import { ActionButton, CardInput } from '../parts'
import { type RequestPosition, RequestShell } from './shell'

type PlanRequest = Extract<PendingRequest, { kind: 'plan' }>

/**
 * Validation du plan (30) : le plan rendu en Markdown, puis Approuver en acceptant les modifications,
 * Approuver (Claude demandera encore), ou Continuer à planifier avec une consigne.
 */
export function PlanCard({
  request,
  position,
  onAnswer,
}: {
  request: PlanRequest
  position: RequestPosition
  onAnswer: (answer: RequestAnswer) => void
}) {
  const { cwd } = useChatActions()
  const card = useRef<HTMLElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [feedback, setFeedback] = useState('')
  const [sent, setSent] = useState(false)

  const decide = (decision: 'approve-edits' | 'approve' | 'keep-planning') => {
    if (sent) return
    setSent(true)
    const text = feedback.trim()
    onAnswer(
      decision === 'keep-planning' && text
        ? { kind: 'plan', decision, feedback: text }
        : { kind: 'plan', decision },
    )
  }

  useCardKeys(card, {
    '1': () => decide('approve-edits'),
    '2': () => decide('approve'),
    '3': () => input.current?.focus(),
  })

  return (
    <RequestShell
      cardRef={card}
      label="Plan de Claude"
      icon={<ClipboardList size={15} strokeWidth={1.75} aria-hidden />}
      title="Claude propose un plan"
      agentId={request.agentId}
      position={position}
      footer={
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ActionButton
              variant="primary"
              shortcut="1"
              data-autofocus
              disabled={sent}
              title="Approuver le plan ; les modifications de fichiers passeront sans demande"
              onClick={() => decide('approve-edits')}
            >
              Approuver et accepter les modifications
            </ActionButton>
            <ActionButton
              shortcut="2"
              disabled={sent}
              title="Approuver le plan ; Claude demandera avant chaque modification"
              onClick={() => decide('approve')}
            >
              Approuver
            </ActionButton>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <CardInput
              ref={input}
              aria-label="Ce qu’il faut revoir dans le plan (facultatif)"
              placeholder="Ce qu’il faut revoir dans le plan…"
              value={feedback}
              disabled={sent}
              onChange={(e) => setFeedback(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  decide('keep-planning')
                }
              }}
              className="flex-1"
            />
            <ActionButton shortcut="3" disabled={sent} onClick={() => decide('keep-planning')}>
              Continuer à planifier
            </ActionButton>
          </div>
        </>
      }
    >
      {request.planFilePath && (
        <p className="text-[11.5px] text-ink-faint">
          Enregistré dans{' '}
          <FileLink path={request.planFilePath} variant="quiet">
            {shortenPath(request.planFilePath, cwd)}
          </FileLink>
        </p>
      )}
      <div className="selectable rounded-md border border-line bg-app px-4 py-3">
        <Markdown text={request.plan} size="sm" />
      </div>
    </RequestShell>
  )
}
