import { describe, expect, it } from 'vitest'
import { visibleControls } from './visibleControls'

const c = (...codes: number[]) => String.fromCodePoint(...codes)

describe('visibleControls', () => {
  it('rend visibles bidi, largeur nulle, C0, DEL et C1', () => {
    expect(visibleControls(`a${c(0x202e)}b`)).toBe('a⟦U+202E⟧b')
    expect(visibleControls(c(0x2066, 0x2069, 0x200e, 0x200f, 0x061c))).toBe(
      '⟦U+2066⟧⟦U+2069⟧⟦U+200E⟧⟦U+200F⟧⟦U+061C⟧',
    )
    expect(visibleControls(`x${c(0x200b)}y${c(0x200d)}z${c(0xfeff)}`)).toBe('x⟦U+200B⟧y⟦U+200D⟧z⟦U+FEFF⟧')
    expect(visibleControls(`${c(0x1b)}[201~${c(7, 0x7f, 0x85)}`)).toBe(
      '⟦U+001B⟧[201~⟦U+0007⟧⟦U+007F⟧⟦U+0085⟧',
    )
  })

  it('couvre tout Cf, Zl et Zp ; épargne \\r\\n mais pas un CR isolé', () => {
    expect(visibleControls(`a${c(0x2028)}b${c(0x2029)}${c(0xad)}${c(0x2060)}`)).toBe(
      'a⟦U+2028⟧b⟦U+2029⟧⟦U+00AD⟧⟦U+2060⟧',
    )
    expect(visibleControls('a\r\nb')).toBe('a\r\nb')
    expect(visibleControls('a\rb')).toBe('a⟦U+000D⟧b')
  })

  it('laisse intacts texte ordinaire, retours à la ligne, tabulations et accents', () => {
    const text = 'echo "été"\n\tls -la 日本語 🙂'
    expect(visibleControls(text)).toBe(text)
  })
})
