import { describe, expect, it } from 'vitest'
import { type Aside, asideReducer } from './aside'

const pending: Aside = { askId: 'a', question: 'q', status: 'pending' }

describe('asideReducer', () => {
  it('ouvre en attente', () => {
    expect(asideReducer(null, { type: 'ask', askId: 'a', question: 'q' })).toEqual(pending)
  })
  it('affiche la réponse de la question courante', () => {
    expect(asideReducer(pending, { type: 'answer', askId: 'a', text: 'ok' })).toEqual({
      askId: 'a',
      question: 'q',
      status: 'done',
      text: 'ok',
    })
  })
  it('ignore la réponse d’une question remplacée ou fermée', () => {
    const next = asideReducer(pending, { type: 'ask', askId: 'b', question: 'q2' })
    expect(asideReducer(next, { type: 'answer', askId: 'a', text: 'vieux' })).toBe(next)
    expect(asideReducer(null, { type: 'answer', askId: 'a', text: 'x' })).toBeNull()
  })
  it('garde l’erreur à l’écran et se ferme', () => {
    const failed = asideReducer(pending, { type: 'fail', askId: 'a', message: 'boom' })
    expect(failed).toMatchObject({ status: 'error', message: 'boom' })
    expect(asideReducer(failed, { type: 'close' })).toBeNull()
  })
})
