import { describe, expect, it } from 'vitest'
import { ipcErrorMessage } from './ipcError'

describe('ipcErrorMessage', () => {
  it('retire le préfixe ajouté par Electron', () => {
    const e = new Error(
      "Error invoking remote method 'wally:rename-session': Error: Session ouverte dans le terminal : renomme-la depuis le terminal.",
    )
    expect(ipcErrorMessage(e)).toBe('Session ouverte dans le terminal : renomme-la depuis le terminal.')
  })
  it('laisse un message ordinaire intact', () => {
    expect(ipcErrorMessage(new Error('Boum'))).toBe('Boum')
    expect(ipcErrorMessage('texte')).toBe('texte')
  })
})
