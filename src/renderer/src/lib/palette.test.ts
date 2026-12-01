import { describe, expect, it } from 'vitest'
import { matchScore, normalize, rankBy } from './palette'

describe('palette', () => {
  it('ignore accents et casse', () => {
    expect(normalize('Écran')).toBe('ecran')
    expect(matchScore('Réglages…', 'regl')).toBe(4)
  })
  it('classe début > début de mot > sous-chaîne > abrégé > rien', () => {
    expect(matchScore('Nouvelle session', 'nou')).toBe(4)
    expect(matchScore('Nouvelle session', 'ses')).toBe(3)
    expect(matchScore('Nouvelle session', 'essi')).toBe(2)
    expect(matchScore('Nouvelle session', 'nse')).toBe(1)
    expect(matchScore('Nouvelle session', 'xyz')).toBe(0)
  })
  it('ne casse pas sur les caractères spéciaux', () => {
    expect(matchScore('a (b)', '(b')).toBe(3)
  })
  it('rankBy filtre et trie, sans requête garde tout', () => {
    const items = ['Archiver', 'Nouvelle session', 'Panneau Agents']
    expect(rankBy(items, '', (s) => s)).toEqual(items)
    expect(rankBy(items, 'ag', (s) => s)).toEqual(['Panneau Agents'])
    expect(rankBy(items, 'ar', (s) => s)).toEqual(['Archiver'])
  })
})
