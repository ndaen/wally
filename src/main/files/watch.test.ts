import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { sleep, tempDir, waitFor, write } from './testing'
import { classifyChange, isGitStateFile, ProjectWatcher } from './watch'

const { dir: temp, cleanup } = tempDir('watch')
afterAll(cleanup)

describe('classifyChange', () => {
  it('fichiers du projet', () => {
    expect(classifyChange('src/a.ts')).toBe('file')
    expect(classifyChange('README.md')).toBe('file')
    expect(classifyChange('Library/x', false)).toBe('file')
  })

  it('état du dépôt : HEAD, index, refs, packed-refs', () => {
    expect(classifyChange('.git/HEAD')).toBe('git')
    expect(classifyChange('.git/index')).toBe('git')
    expect(classifyChange('.git/refs/heads/main')).toBe('git')
    expect(classifyChange('.git/packed-refs')).toBe('git')
    expect(isGitStateFile(['refs'])).toBe(false)
  })

  it('bruit : reste de .git, node_modules, .git imbriqués, .DS_Store, Library du home', () => {
    for (const rel of [
      '.git/objects/ab/cdef',
      '.git/logs/HEAD',
      '.git/index.lock',
      '.git/FETCH_HEAD',
      '.git',
      'node_modules/x/index.js',
      'packages/a/node_modules/y.js',
      'sub/.git/index',
      'src/.DS_Store',
    ])
      expect(classifyChange(rel), rel).toBe('ignore')
    expect(classifyChange('Library/Caches/x', true)).toBe('ignore')
    expect(classifyChange('notes/Library/x', true)).toBe('file')
  })
})

interface Recorder {
  files: { paths: string[] | null; structural: boolean }[]
  git: number
}

function watcherOn(root: string, extra: Partial<ConstructorParameters<typeof ProjectWatcher>[0]> = {}) {
  const rec: Recorder = { files: [], git: 0 }
  const watcher = new ProjectWatcher({
    root,
    onFiles: (paths, structural) => rec.files.push({ paths: paths?.sort() ?? null, structural }),
    onGit: () => rec.git++,
    filesWindowMs: 100,
    gitWindowMs: 150,
    ...extra,
  })
  /**
   * Démarre sur un dossier au calme : FSEvents peut livrer après le démarrage des écritures faites
   * juste avant (la préparation du test), et démarre lui-même de façon asynchrone.
   */
  const start = async () => {
    await sleep(300)
    const started = watcher.start()
    await sleep(300)
    rec.files.length = 0
    rec.git = 0
    return started
  }
  return { rec, watcher, start }
}

describe('ProjectWatcher', () => {
  it('regroupe les écritures rapprochées en un seul envoi, chemins absolus sous la racine', async () => {
    const root = join(temp, 'batch')
    write(root, { 'a.ts': '1', 'src/b.ts': '1' })
    const { rec, watcher, start } = watcherOn(root)
    expect(await start()).toBe(true)
    try {
      appendFileSync(join(root, 'a.ts'), '2')
      appendFileSync(join(root, 'src/b.ts'), '2')
      writeFileSync(join(root, 'src/c.ts'), 'nouveau')
      await waitFor(() => rec.files.length >= 1 && rec.git >= 1)
      await sleep(300)
      expect(rec.files).toHaveLength(1)
      expect(rec.files[0]).toEqual({
        paths: [join(root, 'a.ts'), join(root, 'src/b.ts'), join(root, 'src/c.ts')],
        structural: true,
      })
      expect(rec.git).toBe(1)
    } finally {
      watcher.stop()
    }
  })

  it('node_modules et objets Git : rien ; HEAD et index : statut seulement', async () => {
    const root = join(temp, 'filter')
    write(root, { 'node_modules/x/i.js': '', '.git/objects/ab/c': '', '.git/HEAD': 'ref: refs/heads/main\n' })
    const { rec, watcher, start } = watcherOn(root)
    await start()
    try {
      writeFileSync(join(root, 'node_modules/x/i.js'), 'bruit')
      writeFileSync(join(root, '.git/objects/ab/d'), 'objet')
      mkdirSync(join(root, '.git/logs'), { recursive: true })
      writeFileSync(join(root, '.git/logs/HEAD'), 'journal')
      await sleep(400)
      expect(rec).toEqual({ files: [], git: 0 })
      writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/autre\n')
      writeFileSync(join(root, '.git/index'), 'index')
      await waitFor(() => rec.git >= 1)
      await sleep(300)
      expect(rec).toEqual({ files: [], git: 1 })
    } finally {
      watcher.stop()
    }
  })

  it('trop de chemins : paths à null, puis de nouveau la liste', async () => {
    const root = join(temp, 'overflow')
    write(root, Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i}.txt`, ''])))
    const { rec, watcher, start } = watcherOn(root, { maxPaths: 5 })
    await start()
    try {
      for (let i = 0; i < 12; i++) appendFileSync(join(root, `f${i}.txt`), 'x')
      await waitFor(() => rec.files.length >= 1)
      expect(rec.files[0]?.paths).toBeNull()
      await sleep(300)
      rec.files.length = 0
      appendFileSync(join(root, 'f0.txt'), 'y')
      await waitFor(() => rec.files.length >= 1)
      // Pas d'assertion sur `structural` : FSEvents garde le drapeau « créé » d'un fichier récent,
      // une simple écriture peut remonter comme un renommage (en excès, jamais en défaut).
      expect(rec.files[0]?.paths).toEqual([join(root, 'f0.txt')])
    } finally {
      watcher.stop()
    }
  })

  it('dossiers Git externes : seuls HEAD, index et refs comptent', async () => {
    const root = join(temp, 'ext/work')
    const gitDir = join(temp, 'ext/gitdir')
    write(root, { 'a.ts': '' })
    write(gitDir, { HEAD: '', 'objects/x': '' })
    const { rec, watcher, start } = watcherOn(root, { gitDirs: [gitDir] })
    await start()
    try {
      writeFileSync(join(gitDir, 'objects/y'), 'objet')
      await sleep(400)
      expect(rec.git).toBe(0)
      mkdirSync(join(gitDir, 'refs/heads'), { recursive: true })
      writeFileSync(join(gitDir, 'refs/heads/main'), 'sha')
      await waitFor(() => rec.git >= 1)
      expect(rec.files).toEqual([])
    } finally {
      watcher.stop()
    }
  })

  it('racine absente : start() vaut false ; racine supprimée : pas de plantage ; stop() coupe tout', async () => {
    expect(watcherOn(join(temp, 'absent')).watcher.start()).toBe(false)
    const root = join(temp, 'doomed')
    write(root, { 'a.ts': '' })
    const { rec, watcher, start } = watcherOn(root)
    await start()
    rmSync(root, { recursive: true, force: true })
    await sleep(400)
    watcher.stop()
    const seen = rec.files.length + rec.git
    // Plus rien après stop(), même si le dossier renaît.
    write(root, { 'b.ts': '' })
    await sleep(400)
    expect(rec.files.length + rec.git).toBe(seen)
  })
})
