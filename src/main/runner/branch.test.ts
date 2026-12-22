import { describe, expect, it } from 'vitest'
import { findBranchPoint, forkTitle } from './branch'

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
    expect(findBranchPoint(session, 'u3')).toEqual({ ok: true, point: { resumeAt: 'a2' } })
  })

  it('message suivi de plusieurs tours : même coupe (refusée par le CLI en 1.7)', () => {
    expect(findBranchPoint(session, 'u2')).toEqual({ ok: true, point: { resumeAt: 'a1' } })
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
    expect(findBranchPoint(after, 'u4')).toEqual({ ok: true, point: { resumeAt: 'c1' } })
  })

  it('ignore une dernière ligne tronquée', () => {
    expect(findBranchPoint(`${session}\n{"type":"user","uu`, 'u3')).toMatchObject({ ok: true })
  })
})

describe('findBranchPoint : commandes', () => {
  const COMMAND = '<command-name>/context</command-name>'
  const caveat = user('m1', 'a3', '<local-command-caveat>Caveat: …</local-command-caveat>', { isMeta: true })
  const at = (lines: string[], uuid: string) => findBranchPoint([session, ...lines].join('\n'), uuid)

  it('`/commande` et `!commande` : coupe au parent', () => {
    expect(at([user('k1', 'a3', COMMAND)], 'k1')).toEqual({ ok: true, point: { resumeAt: 'a3' } })
    expect(at([user('k2', 'a3', '<bash-input>ls</bash-input>')], 'k2')).toEqual({
      ok: true,
      point: { resumeAt: 'a3' },
    })
  })

  it('remonte au-dessus de l’avertissement d’une commande locale, et de lui seul', () => {
    expect(at([caveat, user('k1', 'm1', COMMAND)], 'k1')).toEqual({ ok: true, point: { resumeAt: 'a3' } })
    const body = user('m2', 'a3', [{ type: 'text', text: 'corps d’une commande' }], { isMeta: true })
    expect(at([body, user('u4', 'm2', 'quatre')], 'u4')).toEqual({ ok: true, point: { resumeAt: 'm2' } })
  })

  it('avertissement en tête de session : rien à garder', () => {
    const lone = user('m0', null, '<local-command-caveat>…', { isMeta: true })
    expect(findBranchPoint(`${lone}\n${user('k0', 'm0', COMMAND)}`, 'k0')).toMatchObject({ reason: 'first' })
  })

  it('une sortie de commande ou une notification n’est pas un point de coupe', () => {
    for (const text of ['<local-command-stdout>x', '<bash-stdout>x', '<task-notification>x'])
      expect(at([user('o1', 'a3', text)], 'o1')).toMatchObject({ ok: false, reason: 'unknown' })
  })
})

describe('forkTitle', () => {
  it('garde un texte court, espaces réduits ; sans texte, pas de titre', () => {
    expect(forkTitle('  Bonjour\n  à toi ')).toBe('Bonjour à toi')
    expect(forkTitle(' \n ')).toBeUndefined()
  })
  it('coupe un texte long à un mot, sinon net, sans casser un emoji', () => {
    const title = forkTitle('mot '.repeat(40)) ?? ''
    expect(title).toMatch(/^(mot )+mot…$/)
    expect(title.length).toBeLessThanOrEqual(61)
    expect(forkTitle('🦦'.repeat(80))).toBe(`${'🦦'.repeat(60)}…`)
  })
})
