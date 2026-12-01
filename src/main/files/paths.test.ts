import { describe, expect, it } from 'vitest'
import { absolutePathArg, fsErrorMessage } from './paths'

describe('absolutePathArg', () => {
  it('normalise un chemin absolu', () => {
    expect(absolutePathArg('/Users/demo/p')).toBe('/Users/demo/p')
    expect(absolutePathArg('/Users/demo/p/')).toBe('/Users/demo/p')
    expect(absolutePathArg('/Users//demo/./p/../q')).toBe('/Users/demo/q')
    expect(absolutePathArg('/')).toBe('/')
    // NFD (e + accent combinant) → NFC
    expect(absolutePathArg('/tmp/café'.normalize('NFD'))).toBe('/tmp/café'.normalize('NFC'))
  })

  it('refuse ce qui n’est pas un chemin absolu', () => {
    for (const bad of [
      '',
      'relatif/x',
      '~/x',
      './x',
      42,
      null,
      undefined,
      {},
      '/a\0b',
      `/${'a'.repeat(5000)}`,
    ])
      expect(() => absolutePathArg(bad)).toThrow(/Chemin/)
  })
})

describe('fsErrorMessage', () => {
  it('donne un message français selon le code', () => {
    const err = (code: string) => Object.assign(new Error('x'), { code })
    expect(fsErrorMessage(err('ENOENT'), '/a')).toBe('Introuvable : /a')
    expect(fsErrorMessage(err('ENOTDIR'), '/a')).toBe('Ce n’est pas un dossier : /a')
    expect(fsErrorMessage(err('EACCES'), '/a')).toBe('Accès refusé : /a')
    expect(fsErrorMessage(err('EIO'), '/a')).toBe('Lecture impossible (EIO) : /a')
  })
})
