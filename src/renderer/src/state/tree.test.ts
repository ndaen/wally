import type { DirEntry } from '@shared/files'
import { describe, expect, it } from 'vitest'
import { buildRows, type Listing } from './tree'

const dir = (path: string, extra: Partial<DirEntry> = {}): DirEntry => ({
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  kind: 'dir',
  ...extra,
})
const file = (path: string, extra: Partial<DirEntry> = {}): DirEntry => ({
  ...dir(path),
  kind: 'file',
  ...extra,
})

const listings = new Map<string, Listing>([
  ['/p', { entries: [dir('/p/src'), dir('/p/node_modules', { ignored: true }), file('/p/README.md')] }],
  ['/p/src', { entries: [file('/p/src/index.ts')] }],
])

describe('lignes de l’arborescence', () => {
  it('montre la racine puis le contenu des dossiers dépliés, en profondeur', () => {
    const rows = buildRows('/p', listings, new Set(['/p', '/p/src']))
    expect(rows.map((r) => [r.path, r.depth])).toEqual([
      ['/p', 0],
      ['/p/src', 1],
      ['/p/src/index.ts', 2],
      ['/p/node_modules', 1],
      ['/p/README.md', 1],
    ])
    expect(rows[3]?.ignored).toBe(true)
  })

  it('un dossier replié cache son contenu', () => {
    const rows = buildRows('/p', listings, new Set(['/p']))
    expect(rows.map((r) => r.path)).toEqual(['/p', '/p/src', '/p/node_modules', '/p/README.md'])
    expect(rows[1]?.expanded).toBe(false)
  })

  it('un dossier déplié pas encore lu est en chargement ; une erreur de lecture remonte', () => {
    const withError = new Map(listings).set('/p/node_modules', { error: 'Accès refusé.' })
    const rows = buildRows('/p', withError, new Set(['/p', '/p/node_modules']))
    expect(rows.find((r) => r.path === '/p/node_modules')).toMatchObject({
      expanded: true,
      error: 'Accès refusé.',
    })
    const loading = buildRows('/p', new Map(), new Set(['/p']))
    expect(loading).toEqual([expect.objectContaining({ path: '/p', loading: true })])
  })

  it('racine repliée : une seule ligne', () => {
    expect(buildRows('/p', listings, new Set())).toHaveLength(1)
  })
})
