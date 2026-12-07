import type { SessionSummary } from '@shared/model'
import { beforeEach, describe, expect, it } from 'vitest'
import { followClearPin, splitPinned, togglePin } from './pins'
import { loadPinned, savePinned } from './prefs'

const s = (id: string, archived = false): SessionSummary => ({
  id,
  title: id,
  cwd: '/p',
  projectName: 'p',
  lastActivity: 0,
  archived,
  origin: 'terminal',
})

describe('épingles', () => {
  it('épingle puis désépingle', () => {
    expect(togglePin([], 'a')).toEqual(['a'])
    expect(togglePin(['a', 'b'], 'a')).toEqual(['b'])
  })

  it('suit /clear : la nouvelle session remplace l’ancienne, sans doublon', () => {
    expect(followClearPin(['x', 'old', 'y'], 'old', 'new')).toEqual(['x', 'new', 'y'])
    expect(followClearPin(['x'], 'old', 'new')).toEqual(['x'])
    expect(followClearPin(['old', 'new'], 'old', 'new')).toEqual(['new'])
  })

  it('met les épinglées dans leur section, ordre conservé', () => {
    const items = ['a', 'b', 'c', 'd'].map((id) => ({ session: s(id) }))
    const out = splitPinned(items, ['d', 'b'])
    expect(out.pinned.map((i) => i.session.id)).toEqual(['b', 'd'])
    expect(out.rest.map((i) => i.session.id)).toEqual(['a', 'c'])
  })
})

describe('prefs épingles', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as unknown as Storage
  })

  it('aller-retour, vide, et valeur corrompue', () => {
    expect(loadPinned()).toEqual([])
    savePinned(['a', 'b'])
    expect(loadPinned()).toEqual(['a', 'b'])
    savePinned([])
    expect(loadPinned()).toEqual([])
    localStorage.setItem('wally.pinned', '{oups')
    expect(loadPinned()).toEqual([])
    localStorage.setItem('wally.pinned', '[1,"a"]')
    expect(loadPinned()).toEqual(['a'])
  })
})
