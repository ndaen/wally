import { describe, expect, it } from 'vitest'
import { BRANCH_REFUSAL, findBranchPoint, isBranchRefusal } from './branch'

const line = (o: object) => JSON.stringify(o)
const user = (uuid: string, parentUuid: string | null, content: unknown, extra: object = {}) =>
  line({ type: 'user', uuid, parentUuid, message: { role: 'user', content }, ...extra })
const assistant = (uuid: string, parentUuid: string) =>
  line({ type: 'assistant', uuid, parentUuid, message: { role: 'assistant', content: [] } })

const session = [
  user('u1', null, [{ type: 'text', text: 'un' }]),
  assistant('a1', 'u1'),
  user('u2', 'a1', 'deux'), // chaîne : forme du terminal
  assistant('a2', 'u2'),
  user('t1', 'a2', [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }]),
  user('u3', 'a2', [
    { type: 'text', text: 'trois' },
    { type: 'image', source: {} },
  ]),
  assistant('a3', 'u3'),
].join('\n')

describe('findBranchPoint', () => {
  it('coupe sur le parentUuid du prompt, texte en tableau de blocs ou en chaîne', () => {
    expect(findBranchPoint(session, 'u3')).toEqual({ ok: true, point: { resumeAt: 'a2', dropsTurn: 'u3' } })
    expect(findBranchPoint(session, 'u2')).toEqual({ ok: true, point: { resumeAt: 'a1', dropsTurn: 'u2' } })
  })

  it('premier prompt (parentUuid null) : pas de fork possible', () => {
    expect(findBranchPoint(session, 'u1')).toMatchObject({ ok: false, reason: 'first' })
  })

  it('introuvable, tool_result, méta ou sous-agent : refusé', () => {
    expect(findBranchPoint(session, 'zz')).toMatchObject({ ok: false, reason: 'unknown' })
    expect(findBranchPoint(session, 't1')).toMatchObject({ ok: false, reason: 'unknown' })
    expect(findBranchPoint(user('m', 'a1', 'x', { isMeta: true }), 'm')).toMatchObject({ reason: 'unknown' })
    expect(findBranchPoint(user('s', 'a1', 'x', { isSidechain: true }), 's')).toMatchObject({
      reason: 'unknown',
    })
  })

  it('compaction écrite après le prompt : refusé ; avant : accepté', () => {
    const summary = user('c1', 'a3', 'résumé', { isCompactSummary: true })
    const boundary = line({ type: 'system', subtype: 'compact_boundary', uuid: 'b1', parentUuid: null })
    expect(findBranchPoint(`${session}\n${boundary}\n${summary}`, 'u3')).toMatchObject({
      ok: false,
      reason: 'compacted',
    })
    const after = `${session}\n${boundary}\n${summary}\n${user('u4', 'c1', 'quatre')}`
    expect(findBranchPoint(after, 'u4')).toEqual({ ok: true, point: { resumeAt: 'c1', dropsTurn: 'u4' } })
  })

  it('ignore une dernière ligne tronquée', () => {
    expect(findBranchPoint(`${session}\n{"type":"user","uu`, 'u3')).toMatchObject({ ok: true })
  })
})

describe('isBranchRefusal', () => {
  it('reconnaît le refus dans le result comme dans l’exception préfixée', () => {
    expect(isBranchRefusal(`${BRANCH_REFUSAL} range contains a compaction summary`)).toBe(true)
    expect(isBranchRefusal(`Claude Code returned an error result: ${BRANCH_REFUSAL} x`)).toBe(true)
    expect(isBranchRefusal('autre erreur')).toBe(false)
  })
})
