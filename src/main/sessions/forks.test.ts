import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ForkStore } from './forks'

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`
const [A, B, C, D] = [id(1), id(2), id(3), id(4)]
const tmp = () => mkdtemp(join(tmpdir(), 'wally-forks-'))
const read = async (file: string) => JSON.parse(await readFile(file, 'utf8'))

describe('ForkStore', () => {
  it('note un lien et le retrouve après relance', async () => {
    const file = join(await tmp(), 'sous-dossier', 'forks.json')
    const store = new ForkStore(file)
    await store.load()
    expect(store.sourceOf(B)).toBeUndefined()
    await store.link(B, A)
    expect(await read(file)).toEqual({ forks: { [B]: A } })
    const again = new ForkStore(file)
    await again.load()
    expect(again.sourceOf(B)).toBe(A)
  })

  it('lecture tolérante : fichier mal formé, entrées invalides', async () => {
    const file = join(await tmp(), 'forks.json')
    const store = new ForkStore(file)
    for (const text of ['{ pas du json', 'null', '[]', '{"forks":[1]}', '{"forks":null}']) {
      await writeFile(file, text)
      await store.load()
      expect(store.sourceOf(B)).toBeUndefined()
    }
    await writeFile(file, JSON.stringify({ forks: { [B]: A, [C]: 42, [D]: D, '../x': A } }))
    await store.load()
    expect([B, C, D, '../x'].map((s) => store.sourceOf(s))).toEqual([A, undefined, undefined, undefined])
  })

  it('refuse un id invalide ou un fork de lui-même', async () => {
    const store = new ForkStore(join(await tmp(), 'forks.json'))
    await expect(store.link('../x', A)).rejects.toThrow()
    await expect(store.link(A, 'x')).rejects.toThrow()
    await expect(store.link(A, A)).rejects.toThrow()
    expect(store.sourceOf(A)).toBeUndefined()
  })

  it('écritures simultanées : chaînées, toutes gardées, sans fichier temporaire oublié', async () => {
    const dir = await tmp()
    const store = new ForkStore(join(dir, 'forks.json'))
    await Promise.all([store.link(B, A), store.link(C, A), store.link(D, B)])
    expect(await read(join(dir, 'forks.json'))).toEqual({ forks: { [B]: A, [C]: A, [D]: B } })
    expect(await readdir(dir)).toEqual(['forks.json'])
  })

  it('échec d’écriture : rejet, mais le lien vaut jusqu’à la fermeture', async () => {
    const blocker = join(await tmp(), 'fichier')
    await writeFile(blocker, '')
    const store = new ForkStore(join(blocker, 'forks.json'))
    await expect(store.link(B, A)).rejects.toThrow()
    expect(store.sourceOf(B)).toBe(A)
  })

  it('/clear : la nouvelle session prend la place, comme fork et comme source', async () => {
    const file = join(await tmp(), 'forks.json')
    const store = new ForkStore(file)
    await store.link(B, A)
    await store.link(C, B)
    const { changed, saved } = store.replace(B, D)
    await saved
    expect(changed.sort()).toEqual([B, C, D].sort())
    expect(await read(file)).toEqual({ forks: { [C]: D, [D]: A } })
  })

  it('/clear d’une session sans lien : rien ne change, rien n’est écrit', async () => {
    const dir = await tmp()
    const { changed, saved } = new ForkStore(join(dir, 'forks.json')).replace(A, B)
    await saved
    expect(changed).toEqual([])
    expect(await readdir(dir)).toEqual([])
  })
})
