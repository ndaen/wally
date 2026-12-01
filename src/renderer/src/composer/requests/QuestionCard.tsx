import type { PendingRequest, Question, RequestAnswer } from '@shared/runner'
import { Check, MessageCircleQuestionMark } from 'lucide-react'
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { Markdown } from '../../chat/markdown/Markdown'
import { cx } from '../../chat/ui'
import {
  answerFor,
  buildAnswers,
  EMPTY_DRAFT,
  type QuestionDraft,
  toggleOption,
  toggleOther,
} from '../lib/answers'
import { ActionButton, CardInput } from '../parts'
import { type RequestPosition, RequestShell } from './shell'

type QuestionRequest = Extract<PendingRequest, { kind: 'question' }>

/**
 * Questions de Claude (AskUserQuestion, 28) : une question par onglet (étiquette `header`), options à
 * choix unique ou multiple, « Autre » en texte libre, aperçu de l'option qui a le focus.
 * Clavier : ↑/↓ entre les options, Espace coche, ↵ coche et passe à la suite, chiffres 1-5.
 */
export function QuestionCard({
  request,
  position,
  onAnswer,
}: {
  request: QuestionRequest
  position: RequestPosition
  onAnswer: (answer: RequestAnswer) => void
}) {
  const questions = request.questions
  const ids = useId()
  const card = useRef<HTMLElement>(null)
  const [step, setStep] = useState(0)
  const [drafts, setDrafts] = useState<Record<string, QuestionDraft>>({})
  const [sent, setSent] = useState(false)
  const focusOnStep = useRef(false)

  const question = questions[step]
  const answers = buildAnswers(questions, drafts)
  const last = step >= questions.length - 1
  const answered = (q: Question) => answerFor(q, drafts[q.question]) !== null

  useEffect(() => {
    if (!focusOnStep.current) return
    focusOnStep.current = false
    card.current
      ?.querySelector<HTMLElement>('[role="radio"][tabindex="0"], [role="checkbox"][tabindex="0"]')
      ?.focus()
  })

  const goTo = (index: number) => {
    focusOnStep.current = true
    setStep(index)
  }
  /** Après un choix au clavier : la question suivante, ou le bouton Envoyer. */
  const advance = () => {
    if (!last) goTo(step + 1)
    else card.current?.querySelector<HTMLElement>('[data-submit]')?.focus()
  }
  const submit = () => {
    if (sent || !answers) return
    setSent(true)
    onAnswer({ kind: 'question', answers })
  }
  const cancel = () => {
    if (sent) return
    setSent(true)
    onAnswer({ kind: 'question', cancelled: true })
  }

  if (!question) return null
  const draft = drafts[question.question] ?? EMPTY_DRAFT
  const setDraft = (next: QuestionDraft) => setDrafts((all) => ({ ...all, [question.question]: next }))

  const panel = (
    <QuestionPanel
      key={question.question}
      question={question}
      draft={draft}
      onDraft={setDraft}
      onAdvance={advance}
      disabled={sent}
      autofocus={step === 0}
      showHeader={questions.length === 1}
    />
  )

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const next = (step + (e.key === 'ArrowRight' ? 1 : -1) + questions.length) % questions.length
    setStep(next)
    card.current?.querySelector<HTMLElement>(`[id="${ids}-tab-${next}"]`)?.focus()
  }

  return (
    <RequestShell
      cardRef={card}
      label="Question de Claude"
      icon={<MessageCircleQuestionMark size={15} strokeWidth={1.75} aria-hidden />}
      title={questions.length > 1 ? `Claude a ${questions.length} questions` : 'Claude a une question'}
      agentId={request.agentId}
      position={position}
      footer={
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ActionButton
            variant="quiet"
            disabled={sent}
            onClick={cancel}
            title="Ne pas répondre : Claude continue sans"
          >
            Ignorer
          </ActionButton>
          <span className="ml-auto" />
          {step > 0 && (
            <ActionButton disabled={sent} onClick={() => goTo(step - 1)}>
              Précédent
            </ActionButton>
          )}
          {last ? (
            <ActionButton
              variant="primary"
              data-submit
              disabled={sent || !answers}
              title={answers ? undefined : 'Réponds à toutes les questions'}
              onClick={submit}
            >
              Envoyer
            </ActionButton>
          ) : (
            <ActionButton
              variant="primary"
              disabled={sent || !answered(question)}
              onClick={() => goTo(step + 1)}
            >
              Suivant
            </ActionButton>
          )}
        </div>
      }
    >
      {questions.length > 1 && (
        <div role="tablist" aria-label="Questions" className="flex min-w-0 flex-wrap gap-1">
          {questions.map((q, index) => (
            <button
              key={q.question}
              id={`${ids}-tab-${index}`}
              type="button"
              role="tab"
              aria-selected={index === step}
              aria-controls={`${ids}-panel`}
              tabIndex={index === step ? 0 : -1}
              onClick={() => setStep(index)}
              onKeyDown={onTabKey}
              className={cx(
                'flex h-6 max-w-40 min-w-0 items-center gap-1 rounded-md px-2 text-[11.5px]',
                index === step ? 'bg-active text-ink-strong' : 'text-ink-muted hover:bg-hover hover:text-ink',
              )}
            >
              {answered(q) ? (
                <Check
                  size={11}
                  strokeWidth={2.25}
                  aria-label="répondu"
                  className="shrink-0 text-accent-ink"
                />
              ) : (
                <span className="shrink-0 text-ink-faint tabular-nums">{index + 1}</span>
              )}
              <span className="truncate">{q.header || `Question ${index + 1}`}</span>
            </button>
          ))}
        </div>
      )}
      {questions.length > 1 ? (
        <div id={`${ids}-panel`} role="tabpanel" aria-labelledby={`${ids}-tab-${step}`}>
          {panel}
        </div>
      ) : (
        panel
      )}
    </RequestShell>
  )
}

function QuestionPanel({
  question,
  draft,
  onDraft,
  onAdvance,
  disabled,
  autofocus,
  showHeader,
}: {
  question: Question
  draft: QuestionDraft
  onDraft: (draft: QuestionDraft) => void
  onAdvance: () => void
  disabled: boolean
  /** Première question : sa première option reçoit le focus à l'arrivée de la carte. */
  autofocus: boolean
  /** L'étiquette de la question, quand aucun onglet ne la montre déjà. */
  showHeader: boolean
}) {
  const multi = question.multiSelect
  const count = question.options.length + 1 // + « Autre »
  const otherIndex = question.options.length
  const firstChecked = draft.other
    ? otherIndex
    : question.options.findIndex((o) => draft.selected.includes(o.label))
  const [focus, setFocus] = useState(Math.max(0, firstChecked))
  const [hover, setHover] = useState<number | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const otherInput = useRef<HTMLInputElement>(null)
  const focusOther = useRef(false)

  useEffect(() => {
    if (focusOther.current && draft.other) {
      focusOther.current = false
      otherInput.current?.focus()
    }
  })

  const checked = (index: number) =>
    index === otherIndex ? draft.other : draft.selected.includes(question.options[index]?.label ?? '')

  const choose = (index: number, then?: 'advance') => {
    if (disabled) return
    if (index === otherIndex) {
      const next = toggleOther(question, draft)
      onDraft(next)
      // « Autre » coché : la réponse s'écrit dans le champ, qui prend le focus.
      if (next.other) focusOther.current = true
      return
    }
    const label = question.options[index]?.label
    if (label === undefined) return
    const next = toggleOption(question, draft, label)
    onDraft(next)
    if (then === 'advance' && answerFor(question, next) !== null) onAdvance()
  }

  const moveFocus = (index: number) => {
    setFocus(index)
    list.current?.querySelector<HTMLElement>(`[data-option="${index}"]`)?.focus()
  }

  const onOptionKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      moveFocus((index + (e.key === 'ArrowDown' ? 1 : -1) + count) % count)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      // Choix unique : ↵ choisit et passe à la suite ; choix multiple : ↵ coche ou décoche.
      choose(index, multi ? undefined : 'advance')
    } else if (/^[1-9]$/.test(e.key) && Number(e.key) <= count) {
      e.preventDefault()
      moveFocus(Number(e.key) - 1)
      choose(Number(e.key) - 1)
    }
  }

  const shown = hover ?? focus
  const hasPreview = question.options.some((o) => o.preview)
  const preview =
    question.options[shown]?.preview ??
    question.options.find((o) => draft.selected.includes(o.label) && o.preview)?.preview

  const options = (
    <div ref={list} {...groupRole(multi, question.question)} className="flex min-w-0 flex-col gap-1">
      {[...question.options, { label: 'Autre…', description: 'Écrire ma propre réponse' }].map(
        (option, index) => {
          const on = checked(index)
          return (
            <button
              key={option.label}
              type="button"
              {...optionRole(multi, on)}
              data-option={index}
              data-autofocus={autofocus && index === focus ? true : undefined}
              tabIndex={index === focus ? 0 : -1}
              disabled={disabled}
              onFocus={() => setFocus(index)}
              onMouseEnter={() => setHover(index)}
              onMouseLeave={() => setHover(null)}
              onClick={() => choose(index)}
              onKeyDown={(e) => onOptionKey(e, index)}
              className={cx(
                'flex w-full min-w-0 items-start gap-2.5 rounded-md border px-2.5 py-1.5 text-left',
                on ? 'border-accent-line bg-accent-bg' : 'border-line enabled:hover:bg-hover',
              )}
            >
              <Indicator multi={multi} on={on} />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className={cx('block text-[12.5px]', on ? 'text-ink-strong' : 'text-ink')}>
                  {option.label}
                </span>
                {option.description && (
                  <span className="block text-[11.5px] leading-snug text-ink-muted">
                    {option.description}
                  </span>
                )}
              </span>
              <kbd aria-hidden className="mt-px shrink-0 font-sans text-[10.5px] text-ink-faint">
                {index + 1}
              </kbd>
            </button>
          )
        },
      )}
      {draft.other && (
        <CardInput
          ref={otherInput}
          aria-label={`Ta réponse : ${question.question}`}
          placeholder="Ta réponse…"
          value={draft.otherText}
          disabled={disabled}
          onChange={(e) => onDraft({ ...draft, otherText: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && draft.otherText.trim()) {
              e.preventDefault()
              onAdvance()
            }
          }}
          className="mt-0.5 w-full"
        />
      )}
    </div>
  )

  return (
    <div className="min-w-0 space-y-2">
      <p className="text-[13px] leading-[1.55] text-ink-strong [overflow-wrap:anywhere]">
        {showHeader && question.header && (
          <span className="mr-2 inline-block rounded bg-control px-1.5 py-px align-[1px] text-[10.5px] text-ink-muted">
            {question.header}
          </span>
        )}
        {question.question}
      </p>
      {multi && <p className="text-[11.5px] text-ink-faint">Plusieurs choix possibles.</p>}
      {hasPreview ? (
        <div className="grid min-w-0 gap-2 @xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          {options}
          <OptionPreview text={preview} />
        </div>
      ) : (
        options
      )}
    </div>
  )
}

/*
 * Rôles choisis à l'exécution (choix unique ou multiple) : passés en objet, l'analyse statique de
 * Biome ne sachant pas que `radio` et `checkbox` acceptent tous deux `aria-checked`.
 */
function groupRole(multi: boolean, label: string): { role: 'group' | 'radiogroup'; 'aria-label': string } {
  return { role: multi ? 'group' : 'radiogroup', 'aria-label': label }
}

function optionRole(multi: boolean, on: boolean): { role: 'checkbox' | 'radio'; 'aria-checked': boolean } {
  return { role: multi ? 'checkbox' : 'radio', 'aria-checked': on }
}

function Indicator({ multi, on }: { multi: boolean; on: boolean }) {
  return (
    <span
      aria-hidden
      className={cx(
        'mt-[3px] grid size-3.5 shrink-0 place-items-center border',
        multi ? 'rounded-[3px]' : 'rounded-full',
        on ? 'border-accent bg-accent-strong' : 'border-line-strong',
      )}
    >
      {on &&
        (multi ? (
          <Check size={10} strokeWidth={3} className="text-white" />
        ) : (
          <span className="size-1.5 rounded-full bg-white" />
        ))}
    </span>
  )
}

/** Aperçu d'une option (maquette, code) : Markdown s'il contient des blocs de code, sinon tel quel. */
function OptionPreview({ text }: { text: string | undefined }) {
  return (
    <div
      aria-live="polite"
      className="selectable max-h-64 min-h-16 min-w-0 overflow-auto rounded-md border border-line bg-app px-3 py-2"
    >
      {text === undefined ? (
        <p className="text-[11.5px] text-ink-faint">Pas d’aperçu pour cette option.</p>
      ) : text.includes('```') ? (
        <Markdown text={text} size="sm" />
      ) : (
        <pre className="font-mono text-[12px] leading-[1.6] whitespace-pre text-ink-code">{text}</pre>
      )}
    </div>
  )
}
