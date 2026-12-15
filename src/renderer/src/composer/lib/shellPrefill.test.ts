import { describe, expect, it, vi } from 'vitest'
import {
  hasShellTarget,
  onShellPrefill,
  onShellPrefillRequested,
  prefillText,
  requestShellPrefill,
} from './shellPrefill'

describe('bus de pré-remplissage', () => {
  it('livre la commande à l’abonné, puis plus rien après désabonnement', () => {
    const fn = vi.fn()
    expect(hasShellTarget()).toBe(false)
    const off = onShellPrefill(fn)
    expect(hasShellTarget()).toBe(true)
    requestShellPrefill('npm run dev')
    expect(fn).toHaveBeenCalledWith('npm run dev')
    off()
    expect(hasShellTarget()).toBe(false)
    requestShellPrefill('x')
    expect(fn).toHaveBeenCalledTimes(1)
  })
  it('un ancien désabonnement n’ôte pas le nouvel abonné', () => {
    const off1 = onShellPrefill(vi.fn())
    const fn2 = vi.fn()
    const off2 = onShellPrefill(fn2)
    off1()
    requestShellPrefill('ls -la')
    expect(fn2).toHaveBeenCalled()
    off2()
  })
  it('un observateur est prévenu à chaque demande, jusqu’à son désabonnement', () => {
    const seen = vi.fn()
    const off = onShellPrefillRequested(seen)
    requestShellPrefill('ls')
    expect(seen).toHaveBeenCalledTimes(1)
    off()
    requestShellPrefill('ls')
    expect(seen).toHaveBeenCalledTimes(1)
  })
  it('prefillText refuse d’écraser un brouillon', () => {
    expect(prefillText('', 'npm test ')).toBe('!npm test')
    expect(prefillText('  \n', 'ls -a')).toBe('!ls -a')
    expect(prefillText('bonjour', 'ls')).toBeNull()
  })
})
