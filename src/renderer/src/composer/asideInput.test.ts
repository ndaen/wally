import { describe, expect, it } from 'vitest'
import { asideInput } from './ComposerBar'

describe('asideInput', () => {
  it('extrait la question d’un /btw', () => {
    expect(asideInput('/btw c’est quoi un mutex ?')).toBe('c’est quoi un mutex ?')
    expect(asideInput('  /btw   a\nb ')).toBe('a\nb')
  })
  it('ignore ce qui n’est pas un /btw ou n’a pas de question', () => {
    expect(asideInput('/btw')).toBeNull()
    expect(asideInput('/btw   ')).toBeNull()
    expect(asideInput('/btwx question')).toBeNull()
    expect(asideInput('dis /btw question')).toBeNull()
  })
})
