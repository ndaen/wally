import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasDraft, markParkedEdit, subscribeDrafts } from './drafts'
import { saveDraft } from './prefs'

describe('sessions avec du texte non envoyé', () => {
  beforeEach(() => {
    const map = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('prévient quand un brouillon apparaît ou disparaît, pas à chaque frappe', () => {
    const seen = vi.fn()
    const off = subscribeDrafts(seen)
    saveDraft('s1', 'a')
    saveDraft('s1', 'ab')
    expect(hasDraft('s1')).toBe(true)
    expect(hasDraft('s2')).toBe(false)
    expect(seen).toHaveBeenCalledTimes(1)
    saveDraft('s1', '  ')
    expect(hasDraft('s1')).toBe(false)
    expect(seen).toHaveBeenCalledTimes(2)
    off()
    saveDraft('s1', 'a')
    expect(seen).toHaveBeenCalledTimes(2)
  })

  it('compte aussi une édition laissée en changeant de session', () => {
    markParkedEdit('s1', true)
    expect(hasDraft('s1')).toBe(true)
    markParkedEdit('s1', false)
    expect(hasDraft('s1')).toBe(false)
  })
})
