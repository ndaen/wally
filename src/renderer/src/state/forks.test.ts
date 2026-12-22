import type { LiveState, SessionSummary } from '@shared/model'
import { describe, expect, it } from 'vitest'
import { type ForkRow, forkRows, sourcesToReveal } from './forks'

const s = (id: string, lastActivity: number, forkOf?: string, extra: Partial<SessionSummary> = {}) =>
  ({
    id,
    title: id,
    cwd: '/p',
    projectName: 'p',
    lastActivity,
    archived: false,
    origin: 'app',
    ...(forkOf ? { forkOf } : {}),
    ...extra,
  }) satisfies SessionSummary
/** `--c` : la session `c` à la profondeur 2. */
const show = (rows: ForkRow[]) => rows.map((r) => '-'.repeat(r.depth) + r.session.id)
const rest = (list: SessionSummary[], collapsed: string[] = []) => forkRows(list, list, [], collapsed).rest

describe('forkRows', () => {
  it('sans branche : la liste ne change pas', () => {
    expect(show(rest([s('a', 3), s('b', 2), s('c', 1)]))).toEqual(['a', 'b', 'c'])
  })

  it('branches sous leur source, groupes et frères classés par activité, branches comprises', () => {
    const list = [s('a', 1), s('b', 5), s('a1', 2, 'a'), s('a2', 3, 'a'), s('a1x', 9, 'a1')]
    const rows = rest(list)
    expect(show(rows)).toEqual(['a', '-a1', '--a1x', '-a2', 'b'])
    expect(rows.map((r) => r.forks)).toEqual([3, 1, 0, 0, 0])
  })

  it('source masquée ou disparue : ancêtre visible le plus proche, sinon racine', () => {
    const [a, b, c, d] = [s('a', 4), s('b', 3, 'a', { archived: true }), s('c', 2, 'b'), s('d', 1, 'perdue')]
    expect(show(forkRows([a, c, d], [a, b, c, d], [], []).rest)).toEqual(['a', '-c', 'd'])
  })

  it('cycle : racines, rien ne se perd', () => {
    const list = [s('a', 3, 'b'), s('b', 2, 'a'), s('c', 1, 'a')]
    expect(show(rest(list))).toEqual(['a', '-c', 'b'])
    expect(show(rest([s('x', 1, 'x')]))).toEqual(['x'])
  })

  it('replié : les branches disparaissent, le compte reste, une attente se voit', () => {
    const live = { holder: 'wally', status: 'waiting', pid: 1 } satisfies LiveState
    const list = [s('a', 1), s('a1', 2, 'a'), s('a1x', 3, 'a1', { live }), s('b', 0)]
    const rows = rest(list, ['a', 'b'])
    expect(show(rows)).toEqual(['a', 'b'])
    expect(rows[0]).toMatchObject({ forks: 2, collapsed: true, hiddenWaiting: true })
    expect(rows[1]).toMatchObject({ forks: 0, collapsed: false, hiddenWaiting: false })
    expect(rest(list)[0]).toMatchObject({ collapsed: false, hiddenWaiting: false })
  })

  it('épingles : la source emmène ses branches ; une branche épinglée seule part avec les siennes', () => {
    const list = [s('a', 1), s('a1', 2, 'a'), s('a1x', 3, 'a1'), s('b', 0)]
    const pin = (...ids: string[]) => {
      const { pinned, rest } = forkRows(list, list, ids, [])
      return [show(pinned), show(rest)]
    }
    expect(pin('a')).toEqual([['a', '-a1', '--a1x'], ['b']])
    expect(pin('a1')).toEqual([
      ['a1', '-a1x'],
      ['a', 'b'],
    ])
    expect(pin('a', 'a1x')).toEqual([['a', '-a1', '--a1x'], ['b']])
  })
})

describe('sourcesToReveal', () => {
  const list = [s('a', 1), s('b', 1, 'a'), s('c', 1, 'b')]
  it('toutes les sources, qu’elles soient affichées, archivées ou épinglées', () => {
    expect(sourcesToReveal(list, 'c')).toEqual(['b', 'a'])
    expect(sourcesToReveal(list, 'a')).toEqual([])
  })
  it('suffit à montrer une branche dont la source épinglée est archivée', () => {
    const all = [s('a', 1), s('b', 1, 'a', { archived: true }), s('c', 1, 'b')]
    const visible = all.filter((x) => !x.archived)
    expect(show(forkRows(visible, all, ['b'], ['a']).rest)).toEqual(['a'])
    const open = ['a'].filter((id) => !sourcesToReveal(all, 'c').includes(id))
    expect(show(forkRows(visible, all, ['b'], open).rest)).toEqual(['a', '-c'])
  })
  it('session inconnue ou cycle : s’arrête', () => {
    expect(sourcesToReveal(list, 'z')).toEqual([])
    expect(sourcesToReveal([s('a', 1, 'b'), s('b', 1, 'a')], 'a')).toEqual(['b'])
  })
})
