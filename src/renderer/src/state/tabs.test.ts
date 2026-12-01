import { describe, expect, it } from 'vitest'
import { EMPTY_TABS, type TabsAction, type TabsState, tabsBySessionReducer, tabsReducer } from './tabs'

const run = (actions: TabsAction[], from: TabsState = EMPTY_TABS) => actions.reduce(tabsReducer, from)
const open = (path: string, extra: Partial<Extract<TabsAction, { type: 'open' }>> = {}): TabsAction => ({
  type: 'open',
  path,
  initialMode: 'source',
  nonce: 1,
  ...extra,
})

describe('onglets', () => {
  it('ouvre après l’onglet actif et active le nouvel onglet', () => {
    const s = run([open('/a'), open('/b'), { type: 'activate', path: '/a' }, open('/c')])
    expect(s.tabs.map((t) => t.path)).toEqual(['/a', '/c', '/b'])
    expect(s.active).toBe('/c')
  })

  it('depuis le chat, ouvre en premier', () => {
    const s = run([open('/a'), { type: 'activate', path: null }, open('/b')])
    expect(s.tabs.map((t) => t.path)).toEqual(['/b', '/a'])
  })

  it('réouvrir ramène l’onglet sans le dupliquer, garde son mode sauf mode forcé', () => {
    let s = run([open('/a', { initialMode: 'preview' }), { type: 'activate', path: null }, open('/a')])
    expect(s.tabs).toHaveLength(1)
    expect(s.tabs[0]?.mode).toBe('preview')
    expect(s.active).toBe('/a')
    s = tabsReducer(s, open('/a', { mode: 'changes' }))
    expect(s.tabs[0]?.mode).toBe('changes')
  })

  it('un saut de ligne porte un nonce neuf', () => {
    const s = run([open('/a', { line: 12, nonce: 1 }), open('/a', { line: 12, nonce: 2 })])
    expect(s.tabs[0]?.reveal).toEqual({ line: 12, nonce: 2 })
  })

  it('fermer l’onglet actif active son voisin de droite, sinon de gauche, sinon le chat', () => {
    let s = run([open('/a'), open('/b'), open('/c'), { type: 'activate', path: '/b' }])
    s = tabsReducer(s, { type: 'close', path: '/b' })
    expect(s.active).toBe('/c')
    s = tabsReducer(s, { type: 'close', path: '/c' })
    expect(s.active).toBe('/a')
    s = tabsReducer(s, { type: 'close', path: '/a' })
    expect(s).toEqual({ tabs: [], active: null })
  })

  it('fermer un onglet inactif ne change pas l’onglet actif', () => {
    const s = run([open('/a'), open('/b'), { type: 'close', path: '/a' }])
    expect(s.active).toBe('/b')
  })

  it('parcourt les onglets en boucle, Chat compris', () => {
    let s = run([open('/a'), open('/b')])
    s = tabsReducer(s, { type: 'cycle', delta: 1 })
    expect(s.active).toBeNull()
    s = tabsReducer(s, { type: 'cycle', delta: 1 })
    expect(s.active).toBe('/a')
    s = tabsReducer(s, { type: 'cycle', delta: -1 })
    expect(s.active).toBeNull()
  })

  it('garde l’identité de l’état quand rien ne change', () => {
    const s = run([open('/a')])
    expect(tabsReducer(s, { type: 'activate', path: '/a' })).toBe(s)
    expect(tabsReducer(s, { type: 'activate', path: '/inconnu' })).toBe(s)
    const all = { s1: s }
    expect(tabsBySessionReducer(all, { sessionId: 's1', action: { type: 'close', path: '/x' } })).toBe(all)
  })
})
