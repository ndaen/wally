import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { fuzzyScore, listProjectFiles, MAX_RESULTS, prepareFiles, rankFiles } from './search'
import { GIT, makeRepo, tempDir, write } from './testing'

const { dir: temp, cleanup } = tempDir('search')
afterAll(cleanup)

const CLI = join(homedir(), '.local/bin/claude')
const score = (text: string, query: string, from = 0) => fuzzyScore(text, text.toLowerCase(), from, query)
const rank = (paths: string[], query: string) => rankFiles(prepareFiles(paths), query)

describe('fuzzyScore', () => {
  it('caractères dans l’ordre, sans casse ; null sinon', () => {
    expect(score('src/FileTree.tsx', 'ftree')).not.toBeNull()
    expect(score('src/FileTree.tsx', 'eerf')).toBeNull()
    expect(score('abc', 'abcd')).toBeNull()
    expect(score('abc', '')).toBe(0)
  })

  it('contigu > dispersé ; début de segment > milieu de mot ; majuscule interne récompensée', () => {
    expect(score('main.ts', 'main')).toBeGreaterThan(score('m_a_i_n.ts', 'main') as number)
    expect(score('src/index.ts', 'index')).toBeGreaterThan(score('src/reindex.ts', 'index') as number)
    expect(score('FileTree.tsx', 'ft')).toBeGreaterThan(score('soft.tsx', 'ft') as number)
    expect(score('file-tree.tsx', 'ft')).toBeGreaterThan(score('after.tsx', 'ft') as number)
  })

  it('à partir d’un indice (le nom du fichier)', () => {
    expect(score('main/src/x.ts', 'main', 9)).toBeNull()
    expect(score('src/main.ts', 'main', 4)).not.toBeNull()
  })

  it('lettres accentuées et minuscules qui changent de longueur', () => {
    expect(rank(['docs/Été.md', 'docs/ete.md'], 'été')).toEqual(['docs/Été.md'])
    // `İ` devient deux caractères en minuscule : l'alignement des indices tient.
    expect(rank(['İstanbul/plan.md'], 'plan')).toEqual(['İstanbul/plan.md'])
  })
})

describe('rankFiles', () => {
  const paths = [
    'src/main/sessions/service.ts',
    'src/main/files/service.ts',
    'src/renderer/src/components/FilesPanel.tsx',
    'docs/spec.md',
    'src/shared/files.ts',
    'src/main/files/search.ts',
    'README.md',
    'tests/e2e/files.spec.ts',
    'node/legacy/index.ts',
    'src/index.ts',
  ]

  it('le nom du fichier passe avant le chemin, le plus court d’abord à score égal', () => {
    expect(rank(paths, 'files')).toEqual([
      'src/shared/files.ts',
      'tests/e2e/files.spec.ts',
      'src/renderer/src/components/FilesPanel.tsx',
      // `files` seulement dans le dossier :
      'src/main/files/search.ts',
      'src/main/files/service.ts',
    ])
    expect(rank(paths, 'index')).toEqual(['src/index.ts', 'node/legacy/index.ts'])
  })

  it('requête avec / : sur le chemin ; morceaux séparés par des espaces', () => {
    expect(rank(paths, 'files/serv')).toEqual(['src/main/files/service.ts'])
    expect(rank(paths, 'service files')).toEqual(['src/main/files/service.ts'])
    expect(rank(paths, 'fp')[0]).toBe('src/renderer/src/components/FilesPanel.tsx')
    expect(rank(paths, 'readme')).toEqual(['README.md'])
  })

  it('vide ou sans résultat : rien ; au plus MAX_RESULTS', () => {
    expect(rank(paths, '   ')).toEqual([])
    expect(rank(paths, 'zzz')).toEqual([])
    const many = Array.from({ length: 300 }, (_, i) => `dir/file${i}.ts`)
    expect(rank(many, 'file')).toHaveLength(MAX_RESULTS)
  })

  it('50 000 chemins : quelques dizaines de ms', () => {
    const big = Array.from(
      { length: 50_000 },
      (_, i) => `packages/pkg${i % 97}/src/module${i}/component-${i}.tsx`,
    )
    const prepared = prepareFiles(big)
    const start = performance.now()
    for (const q of ['comp', 'pkg12mod', 'c', 'src/module4999']) rankFiles(prepared, q)
    expect(performance.now() - start).toBeLessThan(2000)
  })
})

describe.runIf(existsSync(CLI))('listProjectFiles (ripgrep du CLI)', () => {
  it('fichiers cachés compris ; sans .git, node_modules, .DS_Store ; .gitignore respecté dans un dépôt', async () => {
    const root = join(temp, 'project')
    write(root, {
      'src/a.ts': '',
      '.env.example': '',
      '.github/workflows/ci.yml': '',
      'node_modules/x/index.js': '',
      '.DS_Store': '',
      'out/build.js': '',
      '.gitignore': 'out/\n',
    })
    if (GIT) makeRepo(root, {})
    const list = await listProjectFiles(root, { cliPath: CLI })
    expect(list.truncated).toBe(false)
    expect(list.files.sort()).toEqual(
      [
        '.env.example',
        '.github/workflows/ci.yml',
        '.gitignore',
        'src/a.ts',
        ...(GIT ? [] : ['out/build.js']),
      ].sort(),
    )
  })

  it('home : Library/ écarté à la racine seulement', async () => {
    const home = join(temp, 'home')
    write(home, { 'Library/Caches/x': '', 'notes/Library/y.md': '', 'z.txt': '' })
    const list = await listProjectFiles(home, { cliPath: CLI, homeDir: home })
    expect(list.files.sort()).toEqual(['notes/Library/y.md', 'z.txt'])
    const notHome = await listProjectFiles(home, { cliPath: CLI, homeDir: '/ailleurs' })
    expect(notHome.files).toContain('Library/Caches/x')
  })

  it('limite et délai : ripgrep arrêté, liste marquée tronquée', async () => {
    const root = join(temp, 'many')
    write(root, Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}.txt`, ''])))
    const limited = await listProjectFiles(root, { cliPath: CLI, limit: 10 })
    expect(limited).toMatchObject({ truncated: true })
    expect(limited.files).toHaveLength(10)
    const timedOut = await listProjectFiles(root, { cliPath: CLI, timeoutMs: 0 })
    expect(timedOut.truncated).toBe(true)
  })

  it('dossier absent ou CLI manquant : erreur lisible', async () => {
    await expect(listProjectFiles(join(temp, 'absent'), { cliPath: CLI })).rejects.toThrow(
      /^Dossier introuvable/,
    )
    mkdirSync(join(temp, 'x'), { recursive: true })
    await expect(listProjectFiles(join(temp, 'x'), { cliPath: '/nulle/part' })).rejects.toThrow(
      /indisponible/,
    )
  })
})
