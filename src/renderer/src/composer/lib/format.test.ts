import { describe, expect, it } from 'vitest'
import {
  activityLabel,
  formatElapsed,
  formatTokens,
  gaugeTone,
  isTurnActive,
  rateLimitLabel,
  resetLabel,
} from './format'

/** Les espaces insécables deviennent des espaces simples pour la lisibilité des attentes. */
const plain = (text: string | null) => text?.replace(/ /g, ' ') ?? null

describe('formatTokens', () => {
  it('écrit « 1,2 k » à la française', () => {
    expect(formatTokens(850)).toBe('850')
    expect(plain(formatTokens(1234))).toBe('1,2 k')
    expect(plain(formatTokens(2000))).toBe('2 k')
    expect(plain(formatTokens(9_960))).toBe('10 k')
    expect(plain(formatTokens(45_200))).toBe('45 k')
    expect(plain(formatTokens(200_000))).toBe('200 k')
    expect(plain(formatTokens(1_000_000))).toBe('1 M')
    expect(plain(formatTokens(1_534_000))).toBe('1,5 M')
    expect(formatTokens(-3)).toBe('0')
  })
})

describe('formatElapsed', () => {
  it('donne le chrono d’un tour', () => {
    expect(plain(formatElapsed(400))).toBe('0 s')
    expect(plain(formatElapsed(12_900))).toBe('12 s')
    expect(plain(formatElapsed(65_000))).toBe('1 min 05 s')
    expect(plain(formatElapsed(3_725_000))).toBe('1 h 02 min')
    expect(plain(formatElapsed(-5))).toBe('0 s')
  })
})

describe('activityLabel', () => {
  it('dit ce que fait Claude pendant un tour', () => {
    expect(activityLabel({ phase: 'running', activity: { kind: 'thinking' } })).toBe('Claude réfléchit…')
    expect(activityLabel({ phase: 'running', activity: { kind: 'writing' } })).toBe('Écrit…')
    expect(activityLabel({ phase: 'running', activity: { kind: 'tool', toolName: 'Bash' } })).toBe('Bash…')
    expect(
      activityLabel({ phase: 'running', activity: { kind: 'tool', toolName: 'mcp__linear__create_issue' } }),
    ).toBe('create_issue…')
    expect(activityLabel({ phase: 'running', activity: { kind: 'compacting' } })).toBe(
      'Compacte la conversation…',
    )
    expect(activityLabel({ phase: 'running', activity: { kind: 'retrying', attempt: 1 } })).toBe(
      'Nouvel essai…',
    )
    expect(activityLabel({ phase: 'running', activity: { kind: 'retrying', attempt: 3 } })).toBe(
      'Nouvel essai (3)…',
    )
    expect(activityLabel({ phase: 'running' })).toBe('Claude travaille…')
    expect(activityLabel({ phase: 'waiting', activity: { kind: 'thinking' } })).toBe('Attend ta réponse')
    expect(activityLabel({ phase: 'starting' })).toBe('Démarrage de Claude…')
  })

  it('ne dit rien hors d’un tour', () => {
    expect(activityLabel(undefined)).toBeNull()
    expect(activityLabel({ phase: 'idle', activity: { kind: 'writing' } })).toBeNull()
    expect(activityLabel({ phase: 'closed' })).toBeNull()
  })
})

describe('isTurnActive', () => {
  it('vaut vrai du démarrage à la fin du tour', () => {
    expect(
      ['starting', 'running', 'waiting', 'idle', 'closed', undefined].map((p) => isTurnActive(p as never)),
    ).toEqual([true, true, true, false, false, false])
  })
})

describe('limites d’usage', () => {
  it('nomme les fenêtres du SDK', () => {
    expect(rateLimitLabel('five_hour')).toBe('5 h')
    expect(rateLimitLabel('seven_day')).toBe('7 jours')
    expect(rateLimitLabel('seven_day_opus')).toBe('7 jours (Opus)')
    expect(rateLimitLabel('nouvelle_fenetre')).toBe('nouvelle fenetre')
  })

  it('lit la remise à zéro en secondes comme en millisecondes', () => {
    const now = new Date(2026, 11, 1, 10, 0).getTime()
    const today = new Date(2026, 11, 1, 18, 30).getTime()
    const later = new Date(2026, 11, 3, 9, 5).getTime()
    expect(resetLabel(today / 1000, now)).toBe('à 18:30')
    expect(resetLabel(today, now)).toBe('à 18:30')
    expect(resetLabel(later / 1000, now)).toBe('le 3 déc. à 09:05')
    expect(resetLabel(undefined, now)).toBeNull()
    expect(resetLabel(0, now)).toBeNull()
  })

  it('colore la jauge selon son remplissage', () => {
    expect([10, 75, 89, 90, 100].map(gaugeTone)).toEqual(['normal', 'warn', 'warn', 'danger', 'danger'])
  })
})
