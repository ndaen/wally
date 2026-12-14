import { describe, expect, it } from 'vitest'
import {
  cleanToolText,
  countLines,
  firstLine,
  formatClock,
  formatDuration,
  formatModel,
  headLines,
  stripAnsi,
} from './format'

describe('formatModel', () => {
  it('identifiants récents', () => {
    expect(formatModel('claude-opus-4-5-20251101')).toBe('Opus 4.5')
    expect(formatModel('claude-sonnet-4-5')).toBe('Sonnet 4.5')
    expect(formatModel('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
    expect(formatModel('claude-opus-4-20250514')).toBe('Opus 4')
    expect(formatModel('claude-opus-5-5')).toBe('Opus 5.5')
    expect(formatModel('claude-opus-4-6[1m]')).toBe('Opus 4.6 (1M)')
  })
  it('anciens identifiants et alias', () => {
    expect(formatModel('claude-3-7-sonnet-20250219')).toBe('Sonnet 3.7')
    expect(formatModel('claude-3-haiku-20240307')).toBe('Haiku 3')
    expect(formatModel('haiku')).toBe('Haiku')
  })
  it('rien pour les modèles à ne pas afficher, tel quel pour un inconnu', () => {
    expect(formatModel('<synthetic>')).toBeNull()
    expect(formatModel('inherit')).toBeNull()
    expect(formatModel(undefined)).toBeNull()
    expect(formatModel('gpt-oss-120b')).toBe('gpt-oss-120b')
  })
})

describe('formatClock', () => {
  const now = new Date(2026, 10, 30, 15, 0).getTime()
  it('heure seule le jour même, date courte sinon', () => {
    expect(formatClock(new Date(2026, 10, 30, 10, 42).getTime(), now)).toBe('10:42')
    expect(formatClock(new Date(2026, 10, 28, 9, 5).getTime(), now)).toBe('28 nov. 09:05')
    expect(formatClock(new Date(2025, 0, 3, 18, 0).getTime(), now)).toBe('3 janv. 2025 18:00')
    expect(formatClock(undefined, now)).toBeNull()
  })
})

describe('formatDuration', () => {
  it('durées lisibles', () => {
    expect(formatDuration(850)).toBe('850 ms')
    expect(formatDuration(45_200)).toBe('45 s')
    expect(formatDuration(125_000)).toBe('2 min 05 s')
    expect(formatDuration(3_720_000)).toBe('1 h 02 min')
  })
})

describe('nettoyage des sorties', () => {
  it('retire les codes ANSI (couleurs, liens OSC)', () => {
    const esc = String.fromCharCode(27)
    expect(stripAnsi(`${esc}[32m✓${esc}[0m 18 tests`)).toBe('✓ 18 tests')
    expect(stripAnsi(`${esc}]8;;https://a.b${esc}\\lien${esc}]8;;${esc}\\`)).toBe('lien')
  })
  it('retire les rappels système et les balises d’erreur', () => {
    expect(cleanToolText('ok\n<system-reminder>\nNe pas afficher\n</system-reminder>\n')).toBe('ok')
    expect(cleanToolText('<tool_use_error>File does not exist.</tool_use_error>')).toBe(
      'File does not exist.',
    )
  })
})

describe('lignes', () => {
  it('compte et coupe', () => {
    expect(countLines('')).toBe(0)
    expect(countLines('a\nb\nc')).toBe(3)
    expect(headLines('a\nb\nc\nd', 2)).toEqual({ head: 'a\nb', total: 4 })
    expect(headLines('a\nb', 5)).toEqual({ head: 'a\nb', total: 2 })
    expect(firstLine('\n  \n  Bonjour  \nsuite')).toBe('Bonjour')
  })
})

describe('cleanToolText : system-reminder', () => {
  it('retire les blocs fermés, garde une balise non fermée', () => {
    expect(cleanToolText('a<system-reminder>x</system-reminder>b  \n')).toBe('ab')
    expect(cleanToolText('a<system-reminder>sans fin')).toBe('a<system-reminder>sans fin')
  })

  it('reste linéaire sur 80 000 balises non fermées', () => {
    const text = '<system-reminder>a'.repeat(80_000)
    const t0 = performance.now()
    cleanToolText(text)
    expect(performance.now() - t0).toBeLessThan(200)
  })
})
