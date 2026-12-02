import type { LinkyInfo } from '@shared/linky'
import { describe, expect, it } from 'vitest'
import {
  defaultDomain,
  expiryLabel,
  hostOf,
  initialForm,
  offersSpa,
  publishRequest,
  publishTarget,
  pushSummary,
  viewsLabel,
} from './linky'

const info: LinkyInfo = {
  domains: [
    { domain: 'ndaen.xyz', default: false },
    { domain: 'agency-juno.com', default: true },
  ],
}

describe('publishTarget', () => {
  it('un dossier, ou une page .html / .htm ; rien d’autre', () => {
    expect(publishTarget('/p', 'dir')).toEqual({ path: '/p', kind: 'dir' })
    expect(publishTarget('/p/rapport.html', 'file')).toEqual({ path: '/p/rapport.html', kind: 'file' })
    expect(publishTarget('/p/VIEUX.HTM', 'file')).toEqual({ path: '/p/VIEUX.HTM', kind: 'file' })
    expect(publishTarget('/p/notes.md', 'file')).toBeNull()
    expect(publishTarget('/p/page.html', 'other')).toBeNull() // lien cassé, fifo…
  })
})

describe('formulaire', () => {
  it('part sur 7 jours, sans mot de passe, sur le domaine par défaut de Linky', () => {
    expect(defaultDomain(info)).toBe('agency-juno.com')
    expect(defaultDomain({ domains: [{ domain: 'a.test', default: false }] })).toBe('a.test')
    expect(initialForm(info)).toEqual({
      duration: '7d',
      lock: false,
      folder: false,
      spa: false,
      domain: 'agency-juno.com',
    })
  })

  it('une option masquée ne part jamais : dossier pour une page, monopage pour un dossier publié', () => {
    const file = { path: '/p/index.html', kind: 'file' } as const
    const dir = { path: '/p', kind: 'dir' } as const
    const form = { ...initialForm(info), folder: true, spa: true, lock: true, duration: '1h' } as const
    expect(publishRequest(dir, form)).toEqual({
      path: '/p',
      duration: '1h',
      lock: true,
      folder: false,
      spa: true,
      domain: 'agency-juno.com',
    })
    expect(publishRequest(file, form)).toMatchObject({ folder: true, spa: true })
    // Page seule : pas de monopage, même si l'interrupteur était resté allumé.
    expect(offersSpa(file, { ...form, folder: false })).toBe(false)
    expect(publishRequest(file, { ...form, folder: false })).toMatchObject({ folder: false, spa: false })
  })
})

describe('libellés', () => {
  const now = 1_800_000_000_000
  const at = (seconds: number) => now / 1000 + seconds

  it('échéance', () => {
    expect(expiryLabel(null, now)).toBe('sans échéance')
    expect(expiryLabel(at(-5), now)).toBe('échue')
    expect(expiryLabel(at(20), now)).toBe('expire dans 1 min')
    expect(expiryLabel(at(45 * 60), now)).toBe('expire dans 45 min')
    expect(expiryLabel(at(3600), now)).toBe('expire dans 1 h')
    expect(expiryLabel(at(3599.2), now)).toBe('expire dans 1 h') // à peine publiée
    expect(expiryLabel(at(7 * 86_400 - 3), now)).toBe('expire dans 7 j')
    expect(expiryLabel(at(24 * 3600), now)).toBe('expire dans 24 h')
    expect(expiryLabel(at(7 * 86_400), now)).toBe('expire dans 7 j')
  })

  it('vues, hôte', () => {
    expect(viewsLabel(0)).toBe('0 vue')
    expect(viewsLabel(1)).toBe('1 vue')
    expect(viewsLabel(12)).toBe('12 vues')
    expect(hostOf('https://a1b2c3d4.ndaen.xyz')).toBe('a1b2c3d4.ndaen.xyz')
  })

  it('compte rendu d’une mise à jour', () => {
    const base = { key: 'a1b2c3d4', url: 'https://a1b2c3d4.ndaen.xyz' }
    expect(pushSummary({ ...base, sent: 0, removed: 0, unchanged: 4 })).toBe(
      'Rien à envoyer : la page en ligne était déjà à jour.',
    )
    expect(pushSummary({ ...base, sent: 1, removed: 0, unchanged: 3 })).toBe('1 fichier envoyé, 3 inchangés.')
    expect(pushSummary({ ...base, sent: 2, removed: 1, unchanged: 0 })).toBe('2 fichiers envoyés, 1 retiré.')
  })
})
