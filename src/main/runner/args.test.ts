import { describe, expect, it } from 'vitest'
import { branchRequestArg, sendRequestArg } from './args'

const UUID = '11111111-1111-4111-8111-111111111111'
const req = (path: string) => ({
  sessionId: UUID,
  text: 'x',
  attachments: [{ kind: 'file', path }],
})

describe('pièces jointes fichier', () => {
  it('accepte un chemin ordinaire, même avec des espaces', () => {
    expect(sendRequestArg(req('/tmp/a b.md')).attachments).toEqual([{ kind: 'file', path: '/tmp/a b.md' }])
  })
  it('refuse guillemet, saut de ligne et retour chariot', () => {
    for (const p of ['/tmp/a"b', '/tmp/a\nb', '/tmp/a\rb', '/tmp/x @~/.ssh/id_rsa'])
      expect(() => sendRequestArg(req(p))).toThrow(/guillemet/)
  })
})

describe('branche', () => {
  const branch = (atUuid: unknown) => ({ sessionId: UUID, atUuid, text: 'x', attachments: [] })
  it('accepte un message ou `null` (tout garder)', () => {
    expect(branchRequestArg(branch(UUID)).atUuid).toBe(UUID)
    expect(branchRequestArg(branch(null)).atUuid).toBeNull()
  })
  it('refuse tout le reste : absent, vide, mal formé', () => {
    for (const at of [undefined, '', 'abc', 0, false, {}, [UUID]])
      expect(() => branchRequestArg(branch(at))).toThrow(/message invalide/)
  })
})
