import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  initialSettings,
  lastEffort,
  lastModel,
  loadDraft,
  modeForProject,
  rememberSettings,
  saveDraft,
  setModeForProject,
} from './prefs'

/** `localStorage` en mémoire : Vitest tourne sous Node, sans DOM. */
function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => void map.delete(key),
    setItem: (key, value) => void map.set(key, String(value)),
  }
}

describe('prefs', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('mémorise le mode par projet', () => {
    setModeForProject('/p/a', 'plan')
    expect(modeForProject('/p/a')).toBe('plan')
    expect(modeForProject('/p/b')).toBeUndefined()
    setModeForProject('/p/a', undefined)
    expect(modeForProject('/p/a')).toBeUndefined()
  })

  it('ignore une valeur stockée inconnue', () => {
    localStorage.setItem('wally.mode:/p/a', 'bypassPermissions')
    localStorage.setItem('wally.effort', 'énorme')
    expect(modeForProject('/p/a')).toBeUndefined()
    expect(lastEffort()).toBeUndefined()
  })

  it('retient le dernier modèle et effort pour tous les projets', () => {
    rememberSettings('/p/a', { model: 'sonnet', effort: 'medium', mode: 'acceptEdits' })
    expect(lastModel()).toBe('sonnet')
    expect(lastEffort()).toBe('medium')
    expect(initialSettings('/p/a')).toEqual({ model: 'sonnet', effort: 'medium', mode: 'acceptEdits' })
    expect(initialSettings('/p/b')).toEqual({ model: 'sonnet', effort: 'medium' })
    rememberSettings('/p/a', {})
    expect(initialSettings('/p/a')).toEqual({})
  })

  it('garde un brouillon par session et retire les brouillons vides', () => {
    saveDraft('s1', 'Regarde @src/a.ts')
    saveDraft('s2', '   ')
    expect(loadDraft('s1')).toBe('Regarde @src/a.ts')
    expect(loadDraft('s2')).toBe('')
    expect(localStorage.getItem('wally.draft:s2')).toBeNull()
    saveDraft('s1', '')
    expect(loadDraft('s1')).toBe('')
  })

  it('ne lève jamais quand le stockage est absent ou plein', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(() => saveDraft('s1', 'x')).not.toThrow()
    expect(loadDraft('s1')).toBe('')
    expect(modeForProject('/p')).toBeUndefined()
    const full = memoryStorage()
    full.setItem = () => {
      throw new DOMException('plein', 'QuotaExceededError')
    }
    vi.stubGlobal('localStorage', full)
    expect(() => rememberSettings('/p', { model: 'opus' })).not.toThrow()
  })
})
