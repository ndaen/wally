import { mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TrustStore } from './trust'

const dir = async () => realpath(await mkdtemp(join(tmpdir(), 'wally-trust-')))

describe('TrustStore', () => {
  it('rien d’approuvé par défaut, puis persistance et retrait', async () => {
    const root = await dir()
    const project = join(root, 'p')
    await mkdir(project)
    const file = join(root, 'sub', 'trusted.json')
    const store = new TrustStore(file)
    await store.load()
    expect(await store.isTrusted(project)).toBe(false)
    expect(await store.setTrusted(project, true)).toBe(true)
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ folders: [project] })

    const again = new TrustStore(file)
    await again.load()
    expect(await again.isTrusted(project)).toBe(true)
    await again.setTrusted(project, false)
    expect(await again.isTrusted(project)).toBe(false)
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ folders: [] })
  })

  it('un lien symbolique et le dossier réel ont la même décision', async () => {
    const root = await dir()
    const real = join(root, 'real')
    const link = join(root, 'link')
    await mkdir(real)
    await symlink(real, link)
    const store = new TrustStore(join(root, 't.json'))
    await store.setTrusted(link, true)
    expect(await store.isTrusted(real)).toBe(true)
    expect(JSON.parse(await readFile(join(root, 't.json'), 'utf8'))).toEqual({ folders: [real] })
  })

  it('la confiance ne descend pas dans un sous-dossier', async () => {
    const root = await dir()
    const sub = join(root, 'a', 'b')
    await mkdir(sub, { recursive: true })
    const store = new TrustStore(join(root, 't.json'))
    await store.setTrusted(join(root, 'a'), true)
    expect(await store.isTrusted(sub)).toBe(false)
  })

  it('lecture tolérante : fichier mal formé, entrées invalides', async () => {
    const root = await dir()
    const file = join(root, 't.json')
    const store = new TrustStore(file)
    await writeFile(file, '{ pas du json')
    await store.load()
    expect(await store.isTrusted(root)).toBe(false)
    await writeFile(file, JSON.stringify({ folders: [root, 42, 'relatif'] }))
    await store.load()
    expect(await store.isTrusted(root)).toBe(true)
  })

  it('refuse un chemin relatif ; un dossier absent n’est pas approuvé', async () => {
    const root = await dir()
    const store = new TrustStore(join(root, 't.json'))
    await expect(store.isTrusted('relatif')).rejects.toThrow()
    expect(await store.isTrusted(join(root, 'absent'))).toBe(false)
  })

  it('refuse d’approuver un dossier absent ou un fichier', async () => {
    const root = await dir()
    const file = join(root, 'f')
    await writeFile(file, '')
    const store = new TrustStore(join(root, 't.json'))
    await expect(store.setTrusted(join(root, 'absent'), true)).rejects.toThrow('introuvable')
    await expect(store.setTrusted(file, true)).rejects.toThrow('introuvable')
  })

  it('un échec d’écriture ne laisse pas le dossier approuvé en mémoire', async () => {
    const root = await dir()
    const blocker = join(root, 'fichier')
    await writeFile(blocker, '')
    const store = new TrustStore(join(blocker, 't.json'))
    await expect(store.setTrusted(root, true)).rejects.toThrow()
    expect(await store.isTrusted(root)).toBe(false)
  })
})
