import type { Question } from '@shared/runner'
import { describe, expect, it } from 'vitest'
import { answerFor, buildAnswers, EMPTY_DRAFT, toggleOption, toggleOther } from './answers'

const single: Question = {
  question: 'Quelle base ?',
  header: 'Base',
  multiSelect: false,
  options: [
    { label: 'Postgres', description: '' },
    { label: 'SQLite', description: '' },
  ],
}

const multi: Question = {
  question: 'Quels tests ?',
  header: 'Tests',
  multiSelect: true,
  options: [
    { label: 'Unitaires', description: '' },
    { label: 'Intégration', description: '' },
    { label: 'De bout en bout', description: '' },
  ],
}

describe('choix unique', () => {
  it('remplace le choix précédent', () => {
    const draft = toggleOption(single, toggleOption(single, EMPTY_DRAFT, 'Postgres'), 'SQLite')
    expect(answerFor(single, draft)).toBe('SQLite')
  })

  it('« Autre » remplace les options et demande un texte', () => {
    const other = toggleOther(single, toggleOption(single, EMPTY_DRAFT, 'Postgres'))
    expect(other.selected).toEqual([])
    expect(answerFor(single, other)).toBeNull()
    expect(answerFor(single, { ...other, otherText: '  MySQL  ' })).toBe('MySQL')
  })

  it('une option rechoisie oublie « Autre »', () => {
    const back = toggleOption(single, { ...toggleOther(single, EMPTY_DRAFT), otherText: 'x' }, 'SQLite')
    expect(answerFor(single, back)).toBe('SQLite')
  })

  it('sans choix, pas de réponse', () => {
    expect(answerFor(single, EMPTY_DRAFT)).toBeNull()
    expect(answerFor(single, undefined)).toBeNull()
  })
})

describe('choix multiple', () => {
  it('joint les libellés par « , » dans l’ordre des options', () => {
    let draft = toggleOption(multi, EMPTY_DRAFT, 'De bout en bout')
    draft = toggleOption(multi, draft, 'Unitaires')
    expect(answerFor(multi, draft)).toBe('Unitaires, De bout en bout')
  })

  it('décoche au second clic', () => {
    const draft = toggleOption(multi, toggleOption(multi, EMPTY_DRAFT, 'Unitaires'), 'Unitaires')
    expect(answerFor(multi, draft)).toBeNull()
  })

  it('ajoute le texte libre en dernier, et attend qu’il soit écrit', () => {
    const draft = toggleOther(multi, toggleOption(multi, EMPTY_DRAFT, 'Intégration'))
    expect(answerFor(multi, draft)).toBeNull()
    expect(answerFor(multi, { ...draft, otherText: 'Visuels' })).toBe('Intégration, Visuels')
    expect(answerFor(multi, toggleOther(multi, draft))).toBe('Intégration')
  })
})

describe('buildAnswers', () => {
  it('rend les réponses par texte de question, ou rien s’il en manque une', () => {
    const drafts = {
      [single.question]: toggleOption(single, EMPTY_DRAFT, 'Postgres'),
      [multi.question]: toggleOption(multi, EMPTY_DRAFT, 'Unitaires'),
    }
    expect(buildAnswers([single, multi], drafts)).toEqual({
      'Quelle base ?': 'Postgres',
      'Quels tests ?': 'Unitaires',
    })
    expect(
      buildAnswers([single, multi], { [single.question]: drafts[single.question] ?? EMPTY_DRAFT }),
    ).toBeNull()
  })
})
