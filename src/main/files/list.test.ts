import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { DirEntry } from '@shared/files'
import { afterAll, describe, expect, it } from 'vitest'
import { compareEntries, listDirectory } from './list'
import { GIT, makeRepo, tempDir, write } from './testing'

const { dir: temp, cleanup } = tempDir('list')
afterAll(cleanup)

describe('compareEntries', () => {
  it('dossiers d’abord, ordre naturel, sans casse, stable', () => {
    const e = (name: string, kind: DirEntry['kind'] = 'file'): DirEntry => ({ name, path: `/${name}`, kind })
    const sorted = [
      e('b.ts'),
      e('fichier10.txt'),
      e('Zeta', 'dir'),
      e('fichier2.txt'),
      e('a', 'dir'),
      e('B.ts'),
      e('été.md'),
      e('ete.md'),
      e('socket', 'other'),
    ].sort(compareEntries)
    expect(sorted.map((x) => x.name)).toEqual([
      'a',
      'Zeta',
      'B.ts',
      'b.ts',
      'ete.md',
      'été.md',
      'fichier2.txt',
      'fichier10.txt',
      'socket',
    ])
  })
})

describe('listDirectory', () => {
  const root = join(temp, 'plain')
  write(root, {
    'src/index.ts': '',
    'README.md': '',
    '.env': '',
    '.DS_Store': '',
    '.git/HEAD': '',
    'file2.txt': '',
    'file10.txt': '',
    ['café.txt'.normalize('NFD')]: '', // nom stocké en NFD
  })
  symlinkSync(join(root, 'src'), join(root, 'link-dir'))
  symlinkSync(join(root, 'README.md'), join(root, 'link-file'))
  symlinkSync(join(root, 'nowhere'), join(root, 'broken'))

  it('trie, exclut .git et .DS_Store, suit les liens, NFC', async () => {
    const entries = await listDirectory(root)
    expect(entries).toEqual([
      { name: 'link-dir', path: join(root, 'link-dir'), kind: 'dir', symlink: true },
      { name: 'src', path: join(root, 'src'), kind: 'dir' },
      { name: '.env', path: join(root, '.env'), kind: 'file' },
      { name: 'broken', path: join(root, 'broken'), kind: 'other', symlink: true },
      { name: 'café.txt'.normalize('NFC'), path: join(root, 'café.txt'.normalize('NFC')), kind: 'file' },
      { name: 'file2.txt', path: join(root, 'file2.txt'), kind: 'file' },
      { name: 'file10.txt', path: join(root, 'file10.txt'), kind: 'file' },
      { name: 'link-file', path: join(root, 'link-file'), kind: 'file', symlink: true },
      { name: 'README.md', path: join(root, 'README.md'), kind: 'file' },
    ])
    // Hors dépôt : aucune marque « ignoré ».
    expect(entries.some((e) => e.ignored)).toBe(false)
  })

  it('dossier vide, absent ou fichier : erreurs en français', async () => {
    mkdirSync(join(temp, 'empty'))
    expect(await listDirectory(join(temp, 'empty'))).toEqual([])
    await expect(listDirectory(join(temp, 'absent'))).rejects.toThrow(`Introuvable : ${join(temp, 'absent')}`)
    await expect(listDirectory(join(root, 'README.md'))).rejects.toThrow(
      `Ce n’est pas un dossier : ${join(root, 'README.md')}`,
    )
  })

  it.runIf(GIT)('dans un dépôt : marque les entrées ignorées par Git', async () => {
    const repo = join(temp, 'repo')
    makeRepo(repo, { '.gitignore': 'out/\n*.log\n', 'src/a.ts': '' })
    write(repo, { 'out/main.js': '', 'debug.log': '', 'src/b.log': '' })
    const top = await listDirectory(repo)
    expect(top.map((e) => [e.name, e.ignored ?? false])).toEqual([
      ['out', true],
      ['src', false],
      ['.gitignore', false],
      ['debug.log', true],
    ])
    expect((await listDirectory(join(repo, 'src'))).map((e) => [e.name, e.ignored ?? false])).toEqual([
      ['a.ts', false],
      ['b.log', true],
    ])
    expect((await listDirectory(join(repo, 'out')))[0]).toMatchObject({ name: 'main.js', ignored: true })
    // Sans git : la liste reste juste, sans marque.
    expect((await listDirectory(repo, { git: null })).some((e) => e.ignored)).toBe(false)
  })
})
