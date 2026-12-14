import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { fileUrl, pathFromFileUrl } from '@shared/files'
import { afterAll, describe, expect, it } from 'vitest'
import { getFileDiff, readFile, realViewablePath, viewableMediaType } from './read'
import { GIT, git, makeRepo, tempDir, write } from './testing'

const { dir: temp, cleanup } = tempDir('read')
afterAll(cleanup)

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

describe('realViewablePath', () => {
  it('suit les liens et refuse une cible qui n’est pas une image ou un PDF', async () => {
    const dir = join(temp, 'rvp')
    mkdirSync(dir, { recursive: true })
    write(dir, { 'secret.txt': 'x', 'a.png': 'x' })
    symlinkSync(join(dir, 'secret.txt'), join(dir, 'leurre.png'))
    symlinkSync(join(dir, 'a.png'), join(dir, 'lien.png'))
    expect(await realViewablePath(join(dir, 'leurre.png'))).toBeNull()
    expect(await realViewablePath(join(dir, 'absent.png'))).toBeNull()
    expect(await realViewablePath(join(dir, 'lien.png'))).toEqual({
      path: realpathSync(join(dir, 'a.png')),
      mediaType: 'image/png',
    })
  })
})

describe('readFile', () => {
  it('texte UTF-8, BOM retiré, caractères invalides remplacés', async () => {
    write(temp, {
      'a.ts': 'const é = 1\n',
      'bom.txt': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('salut')]),
      'bad.txt': Buffer.from([0x61, 0xff, 0x62]),
    })
    const a = await readFile(join(temp, 'a.ts'))
    expect(a).toMatchObject({ kind: 'text', text: 'const é = 1\n', path: join(temp, 'a.ts'), size: 13 })
    expect(await readFile(join(temp, 'bom.txt'))).toMatchObject({ kind: 'text', text: 'salut' })
    expect(await readFile(join(temp, 'bad.txt'))).toMatchObject({ kind: 'text', text: 'a�b' })
  })

  it('un octet nul au début : binaire ; trop gros : too-large avec la limite', async () => {
    write(temp, { 'bin.dat': Buffer.from([1, 2, 0, 3]), 'big.txt': 'x'.repeat(2000) })
    expect(await readFile(join(temp, 'bin.dat'))).toMatchObject({ kind: 'binary', size: 4 })
    expect(await readFile(join(temp, 'big.txt'), 1000)).toMatchObject({
      kind: 'too-large',
      limit: 1000,
      size: 2000,
    })
    // Texte de plus de 8 Ko (lu en deux fois).
    write(temp, { 'long.txt': `${'ligne\n'.repeat(3000)}fin` })
    const long = await readFile(join(temp, 'long.txt'))
    expect(long.kind === 'text' && long.text.endsWith('ligne\nfin')).toBe(true)
  })

  it('images et PDF : URL wally-file versionnée par la date', async () => {
    write(temp, { 'img/logo.PNG': PNG, 'doc.pdf': '%PDF-1.4\n', 'icon.svg': '<svg/>' })
    const path = join(temp, 'img/logo.PNG')
    const img = await readFile(path)
    const { mtimeMs } = statSync(path)
    expect(img).toEqual({
      kind: 'image',
      path,
      size: PNG.length,
      mtimeMs,
      mediaType: 'image/png',
      url: fileUrl(path, mtimeMs),
    })
    expect(img.kind === 'image' && pathFromFileUrl(img.url)).toBe(path)
    expect(await readFile(join(temp, 'doc.pdf'))).toMatchObject({ kind: 'pdf' })
    expect(await readFile(join(temp, 'icon.svg'))).toMatchObject({
      kind: 'image',
      mediaType: 'image/svg+xml',
    })
  })

  it('dossier, absent, lien cassé, fifo', async () => {
    mkdirSync(join(temp, 'sub'), { recursive: true })
    expect(await readFile(join(temp, 'sub'))).toEqual({ kind: 'directory', path: join(temp, 'sub') })
    expect(await readFile(join(temp, 'nope.txt'))).toEqual({ kind: 'missing', path: join(temp, 'nope.txt') })
    expect(await readFile(join(temp, 'a.ts/x'))).toMatchObject({ kind: 'missing' })
    symlinkSync(join(temp, 'gone'), join(temp, 'broken'))
    expect(await readFile(join(temp, 'broken'))).toMatchObject({ kind: 'missing' })
    // Une fifo ne doit jamais être lue (la lecture bloquerait).
    execFileSync('/usr/bin/mkfifo', [join(temp, 'pipe')])
    expect(await readFile(join(temp, 'pipe'))).toMatchObject({ kind: 'binary' })
  })

  it('accès refusé : erreur en français', async () => {
    write(temp, { 'secret.txt': 'x' })
    chmodSync(join(temp, 'secret.txt'), 0o000)
    try {
      await expect(readFile(join(temp, 'secret.txt'))).rejects.toThrow(/^Accès refusé : /)
    } finally {
      chmodSync(join(temp, 'secret.txt'), 0o644)
    }
  })

  it('types affichables par extension', () => {
    expect(viewableMediaType('/a/b.JPG')).toBe('image/jpeg')
    expect(viewableMediaType('/a/b.avif')).toBe('image/avif')
    expect(viewableMediaType('/a/b.pdf')).toBe('application/pdf')
    expect(viewableMediaType('/a/b.ts')).toBeNull()
    expect(viewableMediaType('/a/png')).toBeNull()
  })
})

describe.runIf(GIT)('getFileDiff', () => {
  const repo = join(temp, 'repo')
  makeRepo(repo, {
    'src/a.ts': 'avant\n',
    'gone.ts': 'supprimé\n',
    'dir/old/x.ts': 'dans un dossier supprimé\n',
    'img.png': PNG,
    'move/from.ts': 'déplacé\n',
    'logo.svg': '<svg>1</svg>',
  })
  write(repo, { 'src/a.ts': 'après\n', 'new.ts': 'nouveau\n', 'logo.svg': '<svg>2</svg>' })
  rmSync(join(repo, 'gone.ts'))
  rmSync(join(repo, 'dir'), { recursive: true })
  git(repo, 'mv', 'move/from.ts', 'move/to.ts')

  it('modifié, nouveau, supprimé (même avec son dossier)', async () => {
    expect(await getFileDiff(join(repo, 'src/a.ts'))).toEqual({
      path: join(repo, 'src/a.ts'),
      original: 'avant\n',
      modified: 'après\n',
      binary: false,
    })
    expect(await getFileDiff(join(repo, 'new.ts'))).toMatchObject({ original: null, modified: 'nouveau\n' })
    expect(await getFileDiff(join(repo, 'gone.ts'))).toMatchObject({ original: 'supprimé\n', modified: null })
    expect(await getFileDiff(join(repo, 'dir/old/x.ts'))).toMatchObject({
      original: 'dans un dossier supprimé\n',
      modified: null,
    })
  })

  it('depuis un sous-dossier : le chemin dans le dépôt est le bon', async () => {
    expect(await getFileDiff(join(repo, 'src/a.ts'))).toMatchObject({ original: 'avant\n' })
  })

  it('binaire ou trop gros : pas de diff texte ; le SVG garde un diff', async () => {
    expect(await getFileDiff(join(repo, 'img.png'))).toEqual({
      path: join(repo, 'img.png'),
      original: null,
      modified: null,
      binary: true,
    })
    expect(await getFileDiff(join(repo, 'src/a.ts'), { limit: 3 })).toMatchObject({ binary: true })
    expect(await getFileDiff(join(repo, 'logo.svg'))).toMatchObject({
      original: '<svg>1</svg>',
      modified: '<svg>2</svg>',
    })
  })

  it('renommé : le HEAD est lu sous l’ancien nom', async () => {
    const to = join(repo, 'move/to.ts')
    expect(await getFileDiff(to)).toMatchObject({ original: null, modified: 'déplacé\n' })
    expect(await getFileDiff(to, { oldPath: join(repo, 'move/from.ts') })).toMatchObject({
      original: 'déplacé\n',
      modified: 'déplacé\n',
    })
  })

  it('hors dépôt : original à null', async () => {
    write(temp, { 'outside/f.txt': 'libre' })
    expect(await getFileDiff(join(temp, 'outside/f.txt'))).toEqual({
      path: join(temp, 'outside/f.txt'),
      original: null,
      modified: 'libre',
      binary: false,
    })
  })

  it('sans git : original à null', async () => {
    expect(await getFileDiff(join(repo, 'src/a.ts'), { git: null })).toMatchObject({
      original: null,
      modified: 'après\n',
    })
  })
})
