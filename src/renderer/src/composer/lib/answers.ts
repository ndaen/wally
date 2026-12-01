import type { Question } from '@shared/runner'

/**
 * Réponses aux questions de Claude (AskUserQuestion, 28). Pur.
 * Le SDK attend `answers` : clé = texte de la question, valeur = le libellé choisi, plusieurs
 * libellés joints par « , », ou le texte libre de « Autre ».
 */

export interface QuestionDraft {
  /** Libellés cochés (un seul pour une question à choix unique). */
  selected: string[]
  /** « Autre » est choisi. */
  other: boolean
  otherText: string
}

export const EMPTY_DRAFT: QuestionDraft = { selected: [], other: false, otherText: '' }

/** Choisit une option : remplace le choix (unique) ou le bascule (multiple). */
export function toggleOption(question: Question, draft: QuestionDraft, label: string): QuestionDraft {
  if (!question.multiSelect) return { ...draft, selected: [label], other: false }
  const selected = draft.selected.includes(label)
    ? draft.selected.filter((l) => l !== label)
    : [...draft.selected, label]
  return { ...draft, selected }
}

/** Choisit « Autre » : remplace le choix (unique) ou le bascule (multiple). */
export function toggleOther(question: Question, draft: QuestionDraft): QuestionDraft {
  if (!question.multiSelect) return { ...draft, selected: [], other: true }
  return { ...draft, other: !draft.other }
}

/** La réponse à une question, ou `null` tant qu'elle n'en a pas. */
export function answerFor(question: Question, draft: QuestionDraft | undefined): string | null {
  if (!draft) return null
  const free = draft.other ? draft.otherText.trim() : ''
  // Dans l'ordre des options, quel que soit l'ordre des clics.
  const labels = question.options.map((o) => o.label).filter((l) => draft.selected.includes(l))
  if (!question.multiSelect) {
    if (draft.other) return free || null
    return labels[0] ?? null
  }
  const parts = free ? [...labels, free] : labels
  if (draft.other && !free) return null
  return parts.length > 0 ? parts.join(', ') : null
}

/** Toutes les réponses, ou `null` s'il manque une réponse. */
export function buildAnswers(
  questions: readonly Question[],
  drafts: Readonly<Record<string, QuestionDraft>>,
): Record<string, string> | null {
  const answers: Record<string, string> = {}
  for (const question of questions) {
    const answer = answerFor(question, drafts[question.question])
    if (answer === null) return null
    answers[question.question] = answer
  }
  return answers
}
