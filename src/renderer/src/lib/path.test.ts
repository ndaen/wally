import { describe, expect, it } from 'vitest'
import { absolutePath, ancestorsWithin, baseName, dirName, isInside, normalizePath, relativeTo } from './path'

describe('chemins', () => {
  it('normalise . et .. et les / en trop', () => {
    expect(normalizePath('/a//b/./c/../d/')).toBe('/a/b/d')
    expect(normalizePath('/../a')).toBe('/a')
    expect(normalizePath('/')).toBe('/')
  })

  it('développe ~ avec le dossier personnel', () => {
    expect(absolutePath('~/app/x.ts', '/Users/moi')).toBe('/Users/moi/app/x.ts')
    expect(absolutePath('~', '/Users/moi')).toBe('/Users/moi')
    expect(absolutePath('/tmp/../etc/hosts', '/Users/moi')).toBe('/etc/hosts')
  })

  it('nom et dossier', () => {
    expect(baseName('/a/b/c.ts')).toBe('c.ts')
    expect(dirName('/a/b/c.ts')).toBe('/a/b')
    expect(dirName('/c.ts')).toBe('/')
  })

  it('dedans ou dehors, sans confondre les préfixes', () => {
    expect(isInside('/p/app/src/x.ts', '/p/app')).toBe(true)
    expect(isInside('/p/app', '/p/app')).toBe(true)
    expect(isInside('/p/app-2/x.ts', '/p/app')).toBe(false)
    expect(relativeTo('/p/app/src/x.ts', '/p/app')).toBe('src/x.ts')
    expect(relativeTo('/p/app-2/x.ts', '/p/app')).toBeNull()
    expect(relativeTo('/etc/hosts', '/')).toBe('etc/hosts')
  })

  it('les dossiers à déplier pour révéler un fichier', () => {
    expect(ancestorsWithin('/p/app/src/main/x.ts', '/p/app')).toEqual([
      '/p/app',
      '/p/app/src',
      '/p/app/src/main',
    ])
    expect(ancestorsWithin('/p/app/x.ts', '/p/app')).toEqual(['/p/app'])
    expect(ancestorsWithin('/ailleurs/x.ts', '/p/app')).toEqual([])
    expect(ancestorsWithin('/etc/hosts', '/')).toEqual(['/', '/etc'])
  })
})
