import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openInBrowser } from './browser'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wally-browser-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const setup = (code = 0) => ({
  browserPath: vi.fn(async () => '/Applications/Arc.app'),
  run: vi.fn(async () => ({ code })),
})

describe('openInBrowser', () => {
  it('ouvre la page dans le navigateur par défaut, par son chemin absolu', async () => {
    const page = join(dir, 'mon rapport #1.html')
    writeFileSync(page, '<h1>Rapport</h1>')
    const deps = setup()
    await openInBrowser(page, deps)
    expect(deps.run).toHaveBeenCalledExactlyOnceWith('/usr/bin/open', ['-a', '/Applications/Arc.app', page])
  })

  it('refuse tout ce qui n’est pas un fichier HTML existant, sans rien lancer', async () => {
    writeFileSync(join(dir, 'notes.txt'), '')
    mkdirSync(join(dir, 'dossier.html'))
    const deps = setup()
    await expect(openInBrowser(join(dir, 'notes.txt'), deps)).rejects.toThrow('page HTML')
    await expect(openInBrowser(join(dir, 'dossier.html'), deps)).rejects.toThrow('pas un fichier')
    await expect(openInBrowser(join(dir, 'absent.html'), deps)).rejects.toThrow('Introuvable')
    await expect(openInBrowser('page.html', deps)).rejects.toThrow('Chemin absolu attendu')
    await expect(openInBrowser(undefined, deps)).rejects.toThrow('Chemin invalide')
    expect(deps.run).not.toHaveBeenCalled()
  })

  it('dit quand le navigateur manque ou refuse', async () => {
    const page = join(dir, 'page.htm')
    writeFileSync(page, '')
    await expect(openInBrowser(page, setup(1))).rejects.toThrow('n’a pas pu ouvrir')
    const deps = { ...setup(), browserPath: () => Promise.reject(new Error('none')) }
    await expect(openInBrowser(page, deps)).rejects.toThrow('Aucun navigateur')
  })
})
