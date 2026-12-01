import type { SessionSummary } from '@shared/model'
import { describe, expect, it } from 'vitest'
import { applySessionsUpdate, filterSessions } from './sessions'

const s = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  title: `Session ${id}`,
  cwd: `/Users/demo/${id}`,
  projectName: `projet-${id}`,
  lastActivity: 0,
  archived: false,
  origin: 'terminal',
  ...over,
})

describe('applySessionsUpdate', () => {
  it('ajoute, remplace, retire et trie du plus récent au plus ancien', () => {
    const list = [s('a', { lastActivity: 1 }), s('b', { lastActivity: 2 })]
    const next = applySessionsUpdate(list, {
      upserted: [s('a', { lastActivity: 5, title: 'Renommée' }), s('c', { lastActivity: 3 })],
      removed: ['b'],
    })
    expect(next.map((x) => x.id)).toEqual(['a', 'c'])
    expect(next[0]?.title).toBe('Renommée')
  })
})

describe('filterSessions', () => {
  const all = [
    s('a', { title: 'Refonte du login' }),
    s('b', { origin: 'automatic', title: 'Script nocturne' }),
    s('c', { archived: true, title: 'Vieille session' }),
    s('d', { title: 'Autre chose', projectName: 'wally' }),
  ]
  const base = { view: 'recent' as const, showAutomatic: false, query: '', contentHits: [] }

  it('masque les sessions automatiques et archivées par défaut', () => {
    expect(filterSessions(all, base).map((f) => f.session.id)).toEqual(['a', 'd'])
  })
  it('montre les automatiques sur demande, et les archivées dans leur vue', () => {
    expect(filterSessions(all, { ...base, showAutomatic: true }).map((f) => f.session.id)).toEqual([
      'a',
      'b',
      'd',
    ])
    expect(filterSessions(all, { ...base, view: 'archived' }).map((f) => f.session.id)).toEqual(['c'])
  })
  it('cherche dans le titre et le projet, puis ajoute les sessions trouvées par leur contenu', () => {
    const r = filterSessions(all, {
      ...base,
      query: 'WALLY',
      contentHits: [
        { sessionId: 'a', snippet: '…parle de wally…' },
        { sessionId: 'd', snippet: 'ignoré' },
      ],
    })
    expect(r).toEqual([{ session: all[3] }, { session: all[0], snippet: '…parle de wally…' }])
  })

  it('la recherche ignore les accents ; la vue « all » inclut les archivées', () => {
    const accented = [
      s('x', { title: 'Écran de réglages' }),
      s('y', { archived: true, title: 'Ancien écran' }),
    ]
    expect(filterSessions(accented, { ...base, query: 'ecran' }).map((f) => f.session.id)).toEqual(['x'])
    expect(
      filterSessions(accented, { ...base, view: 'all', query: 'ecran' }).map((f) => f.session.id),
    ).toEqual(['x', 'y'])
  })
})
