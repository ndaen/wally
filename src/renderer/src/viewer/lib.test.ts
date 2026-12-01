import type { FileContent } from '@shared/files'
import { describe, expect, it } from 'vitest'
import {
  availableModes,
  countLines,
  defaultMode,
  displayPath,
  effectiveMode,
  extensionOf,
  formatLines,
  formatSize,
  MAX_MARKDOWN_PREVIEW,
  resolveMarkdownImage,
  splitFrontmatter,
  wrapsLines,
} from './lib'

const base = { size: 10, mtimeMs: 0 }
const text = (path: string, value = 'x'): FileContent => ({ ...base, path, kind: 'text', text: value })

describe('extensionOf', () => {
  it('en minuscules, sans le point', () => {
    expect(extensionOf('/a/README.MD')).toBe('md')
    expect(extensionOf('/a/archive.tar.gz')).toBe('gz')
  })
  it('vide sans extension, ou pour un fichier caché', () => {
    expect(extensionOf('/a/Makefile')).toBe('')
    expect(extensionOf('/a/.env')).toBe('')
    expect(extensionOf('/a.b/Dockerfile')).toBe('')
  })
})

describe('defaultMode', () => {
  it('aperçu pour le Markdown, le SVG, les images et les PDF', () => {
    expect(defaultMode('/p/README.md')).toBe('preview')
    expect(defaultMode('/p/docs/guide.mdx')).toBe('preview')
    expect(defaultMode('/p/logo.svg')).toBe('preview')
    expect(defaultMode('/p/shot.PNG')).toBe('preview')
    expect(defaultMode('/p/facture.pdf')).toBe('preview')
  })
  it('source pour le reste', () => {
    expect(defaultMode('/p/src/index.ts')).toBe('source')
    expect(defaultMode('/p/package.json')).toBe('source')
    expect(defaultMode('/p/Makefile')).toBe('source')
  })
})

describe('availableModes', () => {
  it('Markdown : aperçu et source, puis changements si Git en voit', () => {
    expect(availableModes('/p/a.md', text('/p/a.md'), undefined, false)).toEqual(['preview', 'source'])
    expect(availableModes('/p/a.md', text('/p/a.md'), undefined, true)).toEqual([
      'preview',
      'source',
      'changes',
    ])
  })
  it("un très gros Markdown n'a plus d'aperçu", () => {
    const big = text('/p/a.md', 'x'.repeat(MAX_MARKDOWN_PREVIEW + 1))
    expect(availableModes('/p/a.md', big, undefined, false)).toEqual(['source'])
  })
  it('SVG lu comme texte : aperçu et source', () => {
    expect(availableModes('/p/i.svg', text('/p/i.svg'), undefined, false)).toEqual(['preview', 'source'])
  })
  it('code : source seule', () => {
    expect(availableModes('/p/a.ts', text('/p/a.ts'), undefined, false)).toEqual(['source'])
  })
  it('image et PDF : aperçu seul', () => {
    const image: FileContent = { ...base, path: '/p/i.png', kind: 'image', mediaType: 'image/png', url: 'u' }
    const pdf: FileContent = { ...base, path: '/p/d.pdf', kind: 'pdf', url: 'u' }
    expect(availableModes('/p/i.png', image, undefined, false)).toEqual(['preview'])
    expect(availableModes('/p/d.pdf', pdf, undefined, true)).toEqual(['preview', 'changes'])
  })
  it('fichier supprimé : seulement ses changements', () => {
    const missing: FileContent = { kind: 'missing', path: '/p/old.ts' }
    expect(availableModes('/p/old.ts', missing, undefined, true)).toEqual(['changes'])
    expect(availableModes('/p/old.ts', missing, undefined, false)).toEqual([])
  })
  it("pendant la lecture, d'après le nom", () => {
    expect(availableModes('/p/a.md', undefined, undefined, false)).toEqual(['preview', 'source'])
    expect(availableModes('/p/a.png', undefined, undefined, false)).toEqual(['preview'])
    expect(availableModes('/p/a.ts', undefined, undefined, true)).toEqual(['source', 'changes'])
  })
  it('erreur de lecture : le message tient lieu de source', () => {
    expect(availableModes('/p/a.md', undefined, 'Accès refusé', false)).toEqual(['source'])
  })
})

describe('effectiveMode', () => {
  it('le mode demandé s’il est proposé, sinon le premier', () => {
    expect(effectiveMode('source', ['preview', 'source'])).toBe('source')
    expect(effectiveMode('preview', ['source'])).toBe('source')
    expect(effectiveMode('source', ['changes'])).toBe('changes')
    expect(effectiveMode('changes', [])).toBeNull()
  })
})

describe('wrapsLines', () => {
  it('prose oui, code et données non', () => {
    expect(wrapsLines('/p/README.md', 100)).toBe(true)
    expect(wrapsLines('/p/notes.txt', 100)).toBe(true)
    expect(wrapsLines('/p/a.ts', 100)).toBe(false)
    expect(wrapsLines('/p/log.jsonl', 100)).toBe(false)
  })
  it('jamais sur un très gros fichier', () => {
    expect(wrapsLines('/p/notes.txt', 5_000_000)).toBe(false)
  })
})

describe('displayPath', () => {
  it('relatif au dossier de la session, dossier et nom séparés', () => {
    expect(displayPath('/Users/n/app/src/main/index.ts', '/Users/n/app')).toEqual({
      dir: 'src/main/',
      name: 'index.ts',
    })
    expect(displayPath('/Users/n/app/README.md', '/Users/n/app')).toEqual({ dir: '', name: 'README.md' })
  })
  it('hors de la session : avec ~', () => {
    expect(displayPath('/Users/n/.claude/settings.json', '/Users/n/app')).toEqual({
      dir: '~/.claude/',
      name: 'settings.json',
    })
  })
  it('hors du dossier personnel : absolu', () => {
    expect(displayPath('/etc/hosts', '/Users/n/app')).toEqual({ dir: '/etc/', name: 'hosts' })
  })
})

describe('formatSize', () => {
  it('octets, au singulier jusqu’à 1', () => {
    expect(formatSize(0)).toBe('0 octet')
    expect(formatSize(1)).toBe('1 octet')
    expect(formatSize(842)).toBe('842 octets')
  })
  it('Ko et Mo à la française', () => {
    expect(formatSize(1024)).toBe('1 Ko')
    expect(formatSize(12_700)).toBe('12,4 Ko')
    expect(formatSize(862_000)).toBe('842 Ko')
    expect(formatSize(3.2 * 1024 * 1024)).toBe('3,2 Mo')
    expect(formatSize(5 * 1024 * 1024)).toBe('5 Mo')
    expect(formatSize(2.5 * 1024 ** 3)).toBe('2,5 Go')
  })
})

describe('formatLines et countLines', () => {
  it('accorde et sépare les milliers', () => {
    expect(formatLines(1)).toBe('1 ligne')
    expect(formatLines(342)).toBe('342 lignes')
    expect(formatLines(12_345)).toBe('12 345 lignes')
  })
  it('compte comme l’éditeur', () => {
    expect(countLines('')).toBe(1)
    expect(countLines('a')).toBe(1)
    expect(countLines('a\nb')).toBe(2)
    expect(countLines('a\nb\n')).toBe(3)
  })
})

describe('splitFrontmatter', () => {
  it('sépare l’en-tête YAML', () => {
    expect(splitFrontmatter('---\nname: x\ndescription: y\n---\n# Titre\n')).toEqual({
      frontmatter: 'name: x\ndescription: y',
      body: '# Titre\n',
    })
  })
  it('laisse un document sans en-tête intact', () => {
    expect(splitFrontmatter('# Titre\n\n---\n\nsuite')).toEqual({
      frontmatter: null,
      body: '# Titre\n\n---\n\nsuite',
    })
  })
})

describe('resolveMarkdownImage', () => {
  const dir = '/Users/n/app/docs'
  it('relative au dossier du fichier', () => {
    expect(resolveMarkdownImage('./img/shot.png', dir)).toEqual({
      kind: 'file',
      path: '/Users/n/app/docs/img/shot.png',
    })
    expect(resolveMarkdownImage('../maquette.png', dir)).toMatchObject({ path: '/Users/n/app/maquette.png' })
  })
  it('décode les espaces et ignore la requête', () => {
    expect(resolveMarkdownImage('mon%20image.png?raw=true', dir)).toEqual({
      kind: 'file',
      path: '/Users/n/app/docs/mon image.png',
    })
  })
  it('chemins absolus, file:// et ~/', () => {
    expect(resolveMarkdownImage('/tmp/a.png', dir)).toMatchObject({ path: '/tmp/a.png' })
    expect(resolveMarkdownImage('file:///tmp/a.png', dir)).toMatchObject({ path: '/tmp/a.png' })
    expect(resolveMarkdownImage('~/Desktop/a.png', dir, '/Users/n')).toMatchObject({
      path: '/Users/n/Desktop/a.png',
    })
    expect(resolveMarkdownImage('~/Desktop/a.png', dir)).toEqual({ kind: 'invalid' })
  })
  it('images distantes : https affichée, http bloquée', () => {
    expect(resolveMarkdownImage('https://img.shields.io/badge.svg', dir)).toEqual({
      kind: 'url',
      url: 'https://img.shields.io/badge.svg',
    })
    expect(resolveMarkdownImage('//cdn.example.com/a.png', dir)).toEqual({
      kind: 'url',
      url: 'https://cdn.example.com/a.png',
    })
    expect(resolveMarkdownImage('http://example.com/a.png', dir)).toEqual({
      kind: 'blocked',
      url: 'http://example.com/a.png',
    })
  })
  it('data: gardée telle quelle, autres protocoles refusés', () => {
    expect(resolveMarkdownImage('data:image/png;base64,AAAA', dir)).toEqual({
      kind: 'url',
      url: 'data:image/png;base64,AAAA',
    })
    expect(resolveMarkdownImage('javascript:alert(1)', dir)).toEqual({ kind: 'invalid' })
    expect(resolveMarkdownImage('  ', dir)).toEqual({ kind: 'invalid' })
  })
})
