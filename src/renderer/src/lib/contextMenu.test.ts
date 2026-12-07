import { describe, expect, it } from 'vitest'
import { sessionMenuEntries } from './contextMenu'

describe('sessionMenuEntries', () => {
  it('propose renommer, épingler, archiver', () => {
    const entries = sessionMenuEntries({ archived: false, pinned: false, lockedByTerminal: false })
    expect(entries.map((e) => e.label)).toEqual(['Renommer', 'Épingler', 'Archiver'])
  })
  it('bascule les libellés', () => {
    const entries = sessionMenuEntries({ archived: true, pinned: true, lockedByTerminal: false })
    expect(entries.map((e) => e.label)).toEqual(['Renommer', 'Désépingler', 'Désarchiver'])
  })
  it('tenue par le terminal : seule l’épingle (locale) reste', () => {
    const entries = sessionMenuEntries({ archived: false, pinned: false, lockedByTerminal: true })
    expect(entries.map((e) => e.id)).toEqual(['pin'])
  })
})
