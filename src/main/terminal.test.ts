import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openTerminal } from './terminal'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wally terminal-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const setup = ({ known = true, code = 0 } = {}) => ({
  isKnownFolder: vi.fn(async () => known),
  run: vi.fn(async () => ({ code })),
})

describe('openTerminal', () => {
  it('ouvre le Terminal dans le dossier', async () => {
    const deps = setup()
    await openTerminal(dir, deps)
    expect(deps.run).toHaveBeenCalledExactlyOnceWith('/usr/bin/open', ['-b', 'com.apple.Terminal', dir])
  })

  it('refuse un fichier (il serait exécuté), un dossier absent ou inconnu, sans rien lancer', async () => {
    const script = join(dir, 'piege.command')
    writeFileSync(script, 'echo non', { mode: 0o755 })
    const deps = setup()
    await expect(openTerminal(script, deps)).rejects.toThrow('pas un dossier')
    await expect(openTerminal(join(dir, 'absent'), deps)).rejects.toThrow('Introuvable')
    await expect(openTerminal('relatif', deps)).rejects.toThrow('Chemin absolu attendu')
    expect(deps.run).not.toHaveBeenCalled()
    const unknown = setup({ known: false })
    await expect(openTerminal(dir, unknown)).rejects.toThrow('Aucune session')
    expect(unknown.run).not.toHaveBeenCalled()
  })

  it('dit quand le Terminal ne s’ouvre pas', async () => {
    await expect(openTerminal(dir, setup({ code: 1 }))).rejects.toThrow('n’a pas pu s’ouvrir')
  })
})
