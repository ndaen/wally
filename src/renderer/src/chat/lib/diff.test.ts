import { describe, expect, it } from 'vitest'
import { type DiffLine, diffLines, diffStats, foldContext, splitLines } from './diff'

const show = (lines: Array<DiffLine | { kind: 'fold'; count: number }>) =>
  lines.map((l) =>
    l.kind === 'fold' ? `… ${l.count}` : `${{ same: ' ', add: '+', del: '-' }[l.kind]}${l.text}`,
  )

describe('splitLines', () => {
  it('vide → aucune ligne ; le saut de ligne final ne crée pas de ligne vide', () => {
    expect(splitLines('')).toEqual([])
    expect(splitLines('a\nb\n')).toEqual(['a', 'b'])
    expect(splitLines('a\n\nb')).toEqual(['a', '', 'b'])
  })
})

describe('diffLines', () => {
  it('remplacement d’une ligne au milieu, contexte gardé', () => {
    const before = "import { verifyToken } from '../lib/jwt'\n\nconst payload = await verifyToken(token)"
    const after =
      "import { validateSession } from '../lib/session'\n\nconst session = await validateSession(req)"
    expect(show(diffLines(before, after))).toEqual([
      "-import { verifyToken } from '../lib/jwt'",
      "+import { validateSession } from '../lib/session'",
      ' ',
      '-const payload = await verifyToken(token)',
      '+const session = await validateSession(req)',
    ])
  })
  it('ajout pur et suppression pure', () => {
    expect(show(diffLines('a\nc', 'a\nb\nc'))).toEqual([' a', '+b', ' c'])
    expect(show(diffLines('a\nb\nc', 'a\nc'))).toEqual([' a', '-b', ' c'])
    expect(show(diffLines('', 'x\ny'))).toEqual(['+x', '+y'])
  })
  it('les suppressions d’un bloc passent avant ses ajouts', () => {
    expect(show(diffLines('a\nb\nz', 'c\nd\nz'))).toEqual(['-a', '-b', '+c', '+d', ' z'])
  })
  it('lignes déplacées : la sous-suite commune la plus longue est gardée', () => {
    expect(show(diffLines('1\n2\n3\n4', '1\n3\n4\n2'))).toEqual([' 1', '-2', ' 3', ' 4', '+2'])
  })
  it('compte les lignes ajoutées et supprimées', () => {
    expect(diffStats(diffLines('a\nb\nc', 'a\nB\nc\nd'))).toEqual({ added: 2, removed: 1 })
  })
  it('très gros milieu : tout supprimé puis tout ajouté, sans exploser', () => {
    const a = Array.from({ length: 1000 }, (_, i) => `a${i}`).join('\n')
    const b = Array.from({ length: 1000 }, (_, i) => `b${i}`).join('\n')
    const lines = diffLines(a, b)
    expect(lines).toHaveLength(2000)
    expect(lines[0]?.kind).toBe('del')
    expect(lines[1999]?.kind).toBe('add')
  })
})

describe('foldContext', () => {
  it('replie le contexte éloigné des changements', () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${i}`)
    const after = [...before]
    after[10] = 'changé'
    expect(show(foldContext(diffLines(before.join('\n'), after.join('\n')), 2))).toEqual([
      '… 8',
      ' l8',
      ' l9',
      '-l10',
      '+changé',
      ' l11',
      ' l12',
      '… 7',
    ])
  })
  it('ne replie pas une plage courte ni un diff sans changement', () => {
    expect(show(foldContext(diffLines('a\nb\nc', 'a\nB\nc'), 3))).toEqual([' a', '-b', '+B', ' c'])
    expect(foldContext(diffLines('a\nb', 'a\nb'))).toHaveLength(2)
  })
})
