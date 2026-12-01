import { describe, expect, it } from 'vitest'
import { relativeTime } from './relativeTime'

// Lundi 30 novembre 2026, 15:00 (heure locale).
const now = new Date(2026, 10, 30, 15, 0, 0).getTime()
const at = (...args: [number, number, number, number?, number?]) =>
  new Date(args[0], args[1], args[2], args[3] ?? 12, args[4] ?? 0).getTime()

describe('relativeTime', () => {
  it('moins d’une minute → « à l’instant »', () => {
    expect(relativeTime(now - 30_000, now)).toBe('à l’instant')
  })
  it('minutes puis heures le même jour', () => {
    expect(relativeTime(now - 18 * 60_000, now)).toBe('18 min')
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3 h')
  })
  it('la veille → « hier », même à moins de 24 h', () => {
    expect(relativeTime(at(2026, 10, 29, 23, 30), now)).toBe('hier')
  })
  it('dans la semaine → jour abrégé', () => {
    expect(relativeTime(at(2026, 10, 26), now)).toBe('jeu.')
  })
  it('au-delà d’une semaine → jour et mois, l’année si elle diffère', () => {
    expect(relativeTime(at(2026, 10, 12), now)).toBe('12 nov.')
    expect(relativeTime(at(2025, 10, 12), now)).toBe('12 nov. 2025')
  })
})
