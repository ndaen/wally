import type { GitStatus } from '@shared/files'
import { describe, expect, it } from 'vitest'
import { gitMarks } from './gitBadges'

const status = (paths: string[]): GitStatus => ({
  repoRoot: '/r',
  branch: 'main',
  ahead: 0,
  behind: 0,
  truncated: false,
  changes: paths.map((path) => ({ path, relPath: path.slice(3), status: 'modified' })),
})

describe('marques Git de l’arborescence', () => {
  it('marque les fichiers et chaque dossier parent jusqu’à la racine du dépôt', () => {
    const marks = gitMarks(status(['/r/src/main/a.ts', '/r/b.ts']))
    expect([...marks.files.keys()]).toEqual(['/r/src/main/a.ts', '/r/b.ts'])
    expect([...marks.dirs].sort()).toEqual(['/r', '/r/src', '/r/src/main'])
  })

  it('ne remonte pas au-dessus du dépôt', () => {
    expect(gitMarks(status(['/r/x.ts'])).dirs.has('/')).toBe(false)
  })

  it('sans dépôt : rien', () => {
    const marks = gitMarks(null)
    expect(marks.files.size + marks.dirs.size).toBe(0)
  })
})
