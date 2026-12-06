import { describe, expect, it } from 'vitest'
import { bannerKey, percent, updateSummary } from './update'

describe('mise à jour — présentation', () => {
  it('une clé de bannière par version et par message, aucune hors disponible/erreur', () => {
    const a = { status: 'available', version: '0.2.0', assetUrl: 'u', assetName: 'n', notes: '' } as const
    expect(bannerKey(a)).toBe('available:0.2.0')
    expect(bannerKey({ ...a, version: '0.3.0' })).not.toBe(bannerKey(a))
    expect(bannerKey({ status: 'error', version: '0.2.0', message: 'x' })).toBe('error:0.2.0:x')
    expect(bannerKey({ status: 'idle' })).toBeNull()
    expect(bannerKey({ status: 'downloading', version: '0.2.0', progress: 0.5 })).toBeNull()
    expect(bannerKey({ status: 'ready', version: '0.2.0', appPath: '/x' })).toBeNull()
  })

  it('le pourcentage est entier et borné', () => {
    expect(percent(0.456)).toBe(46)
    expect(percent(-1)).toBe(0)
    expect(percent(3)).toBe(100)
  })

  it('résume chaque état en français', () => {
    expect(updateSummary({ status: 'idle' }, '0.1.0')).toContain('aucune mise à jour')
    expect(updateSummary({ status: 'idle' }, undefined)).toBe('Aucune mise à jour en attente.')
    expect(updateSummary({ status: 'downloading', version: '0.2.0', progress: 0.5 }, '0.1.0')).toContain(
      '50 %',
    )
    expect(updateSummary({ status: 'error', version: '0.2.0', message: 'Échec' }, '0.1.0')).toBe(
      'Mise à jour impossible : Échec',
    )
  })
})
