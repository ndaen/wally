import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import type { GitChange } from '@shared/files'
import { afterAll, describe, expect, it } from 'vitest'
import { getGitStatus, gitCandidates, gitIgnoredNames, MAX_CHANGES, parseStatus } from './git'
import { GIT, git, makeRepo, tempDir, write } from './testing'

const { dir: temp, cleanup } = tempDir('git')
afterAll(cleanup)

const byRel = (changes: GitChange[]) =>
  Object.fromEntries(changes.map((c) => [c.relPath, c.oldPath ? `${c.status}<${c.oldPath}` : c.status]))

describe('choix du binaire git', () => {
  it('jamais le relais /usr/bin/git, Homebrew d’abord', () => {
    const list = gitCandidates()
    expect(list[0]).toBe('/opt/homebrew/bin/git')
    expect(list).not.toContain('/usr/bin/git')
    expect(list.every((p) => p.startsWith('/'))).toBe(true)
  })
})

describe('parseStatus', () => {
  const z = (...records: string[]) => `${records.join('\0')}\0`
  const H = '0'.repeat(40)

  it('branche, avance et retard, entrées de chaque type', () => {
    const status = parseStatus(
      z(
        `# branch.oid 1234567890abcdef${'0'.repeat(24)}`,
        '# branch.head feature/x',
        '# branch.upstream origin/feature/x',
        '# branch.ab +2 -3',
        `1 .M N... 100644 100644 100644 ${H} ${H} src/a b.ts`,
        `1 A. N... 000000 100644 100644 ${H} ${H} added.ts`,
        `1 AM N... 000000 100644 100644 ${H} ${H} added2.ts`,
        `1 D. N... 100644 000000 000000 ${H} ${H} staged-del.ts`,
        `1 .D N... 100644 100644 000000 ${H} ${H} del.ts`,
        `1 .T N... 100644 100644 120000 ${H} ${H} link`,
        `1 .A N... 000000 000000 100644 ${H} ${H} intent.ts`,
        `2 RM N... 100644 100644 100644 ${H} ${H} R95 new name.ts`,
        'old name.ts',
        `2 C. N... 100644 100644 100644 ${H} ${H} C100 copy.ts`,
        'orig.ts',
        `u UU N... 100644 100644 100644 100644 ${H} ${H} ${H} conflict.ts`,
        '? untracked dir/f.txt',
      ),
      '/r',
    )
    expect(status).toMatchObject({
      repoRoot: '/r',
      branch: 'feature/x',
      head: '1234567',
      ahead: 2,
      behind: 3,
    })
    expect(status.truncated).toBe(false)
    expect(byRel(status.changes)).toEqual({
      'src/a b.ts': 'modified',
      'added.ts': 'added',
      'added2.ts': 'added',
      'staged-del.ts': 'deleted',
      'del.ts': 'deleted',
      link: 'typechange',
      'intent.ts': 'added',
      'new name.ts': 'renamed</r/old name.ts',
      'copy.ts': 'added',
      'conflict.ts': 'conflicted',
      'untracked dir/f.txt': 'untracked',
    })
    expect(status.changes[0]).toEqual({ path: '/r/src/a b.ts', relPath: 'src/a b.ts', status: 'modified' })
  })

  it('HEAD détachée, dépôt sans commit, sans amont', () => {
    expect(parseStatus(z(`# branch.oid ${'a'.repeat(40)}`, '# branch.head (detached)'), '/r')).toMatchObject({
      branch: null,
      head: 'aaaaaaa',
      ahead: 0,
      behind: 0,
    })
    const initial = parseStatus(z('# branch.oid (initial)', '# branch.head main', '? f'), '/r')
    expect(initial.branch).toBe('main')
    expect('head' in initial).toBe(false)
  })

  it('suppression indexée puis fichier recréé : modifié', () => {
    const s = parseStatus(z(`1 D. N... 100644 000000 000000 ${H} ${H} f.ts`, '? f.ts'), '/r')
    expect(byRel(s.changes)).toEqual({ 'f.ts': 'modified' })
  })

  it('coupe au-delà de MAX_CHANGES, et quand la sortie a été tronquée', () => {
    const many = Array.from({ length: MAX_CHANGES + 5 }, (_, i) => `? f${i}`)
    const s = parseStatus(z('# branch.head main', ...many), '/r')
    expect(s.changes).toHaveLength(MAX_CHANGES)
    expect(s.truncated).toBe(true)
    // Sortie coupée au milieu d'un enregistrement : le dernier est écarté.
    const cut = parseStatus('# branch.head main\0? a\0? b\0? partiel-', '/r', true)
    expect(cut.changes.map((c) => c.relPath)).toEqual(['a', 'b'])
    expect(cut.truncated).toBe(true)
  })
})

describe.runIf(GIT)('getGitStatus sur de vrais dépôts', () => {
  const repo = join(temp, 'repo')
  makeRepo(repo, {
    'src/a.ts': 'a\n',
    'src/b.ts': 'b\n',
    'gone.ts': 'g\n',
    'move/from.ts': 'déplacé, assez long pour être reconnu\n',
    'img.bin': Buffer.from([0, 1, 2, 3]),
    '.gitignore': 'out/\n',
  })

  it('hors dépôt : null', async () => {
    mkdirSync(join(temp, 'plain'), { recursive: true })
    expect(await getGitStatus(join(temp, 'plain'))).toBeNull()
    expect(await getGitStatus(join(temp, 'absent'))).toBeNull()
  })

  it('propre : branche, HEAD court, aucun changement', async () => {
    const status = await getGitStatus(repo)
    expect(status).toMatchObject({ repoRoot: repo, branch: 'main', ahead: 0, behind: 0, changes: [] })
    expect(status?.head).toBe(git(repo, 'rev-parse', 'HEAD').trim().slice(0, 7))
  })

  it('modifié, indexé, supprimé, renommé, non suivi, binaire ; ignorés écartés', async () => {
    write(repo, {
      'src/a.ts': 'a modifié\n',
      'src/c.ts': 'nouveau indexé\n',
      'new dir/n.txt': 'non suivi\n',
      'img.bin': Buffer.from([0, 9, 9]),
      'out/build.js': 'ignoré\n',
    })
    git(repo, 'add', 'src/c.ts')
    rmSync(join(repo, 'gone.ts'))
    git(repo, 'mv', 'move/from.ts', 'move/to.ts')
    const status = await getGitStatus(repo)
    expect(byRel(status?.changes ?? [])).toEqual({
      'src/a.ts': 'modified',
      'src/c.ts': 'added',
      'gone.ts': 'deleted',
      'img.bin': 'modified',
      'move/to.ts': `renamed<${join(repo, 'move/from.ts')}`,
      'new dir/n.txt': 'untracked',
    })
    expect(status?.changes.find((c) => c.relPath === 'new dir/n.txt')?.path).toBe(join(repo, 'new dir/n.txt'))
  })

  it('depuis un sous-dossier : le dépôt entier, racine dans la forme reçue', async () => {
    const status = await getGitStatus(join(repo, 'src'))
    expect(status?.repoRoot).toBe(repo)
    expect(status?.changes.map((c) => c.relPath)).toContain('gone.ts')
    expect(status?.changes.find((c) => c.relPath === 'src/a.ts')?.path).toBe(join(repo, 'src/a.ts'))
  })

  it('chemins dans la forme reçue, pas le chemin réel (/var → /private/var, liens)', async () => {
    // os.tmpdir() est un lien sous macOS : le chemin réel diffère de celui reçu.
    expect(realpathSync(repo)).not.toBe(repo)
    const viaReal = await getGitStatus(realpathSync(repo))
    expect(viaReal?.repoRoot).toBe(realpathSync(repo))
    // Lien vers le dépôt.
    symlinkSync(repo, join(temp, 'link-to-repo'))
    const viaLink = await getGitStatus(join(temp, 'link-to-repo', 'src'))
    expect(viaLink?.repoRoot).toBe(join(temp, 'link-to-repo'))
    expect(viaLink?.changes.find((c) => c.relPath === 'move/to.ts')).toMatchObject({
      path: join(temp, 'link-to-repo/move/to.ts'),
      oldPath: join(temp, 'link-to-repo/move/from.ts'),
    })
    // Lien vers un sous-dossier : ce qui est sous le lien garde sa forme, le reste est réel.
    symlinkSync(join(repo, 'src'), join(temp, 'link-to-src'))
    const viaSub = await getGitStatus(join(temp, 'link-to-src'))
    expect(viaSub?.changes.find((c) => c.relPath === 'src/a.ts')?.path).toBe(join(temp, 'link-to-src/a.ts'))
    expect(viaSub?.changes.find((c) => c.relPath === 'gone.ts')?.path).toBe(
      join(realpathSync(repo), 'gone.ts'),
    )
  })

  it('avance et retard sur l’amont, puis HEAD détachée', async () => {
    const r = join(temp, 'ab')
    makeRepo(r, { 'f.txt': '1\n' })
    git(r, 'branch', 'base')
    git(r, 'branch', '--set-upstream-to=base')
    write(r, { 'f.txt': '2\n' })
    git(r, 'commit', '-qam', 'local')
    git(r, 'checkout', '-q', 'base')
    write(r, { 'g.txt': '1\n' })
    git(r, 'add', 'g.txt')
    git(r, 'commit', '-qm', 'amont 1')
    write(r, { 'g.txt': '2\n' })
    git(r, 'commit', '-qam', 'amont 2')
    git(r, 'checkout', '-q', 'main')
    expect(await getGitStatus(r)).toMatchObject({ branch: 'main', ahead: 1, behind: 2 })
    git(r, 'checkout', '-q', '--detach')
    const detached = await getGitStatus(r)
    expect(detached).toMatchObject({ branch: null, ahead: 0, behind: 0 })
    expect(detached?.head).toMatch(/^[0-9a-f]{7}$/)
  })

  it('dépôt sans commit : branche sans HEAD, fichiers non suivis', async () => {
    const r = join(temp, 'empty')
    mkdirSync(r)
    git(r, 'init', '-q', '-b', 'main')
    write(r, { 'f.txt': 'x' })
    const status = await getGitStatus(r)
    expect(status).toMatchObject({ branch: 'main', ahead: 0, behind: 0, truncated: false })
    expect(status?.head).toBeUndefined()
    expect(byRel(status?.changes ?? [])).toEqual({ 'f.txt': 'untracked' })
  })

  it('conflit de fusion', async () => {
    const r = join(temp, 'conflict')
    makeRepo(r, { 'f.txt': 'base\n' })
    git(r, 'checkout', '-q', '-b', 'other')
    write(r, { 'f.txt': 'autre\n' })
    git(r, 'commit', '-qam', 'autre')
    git(r, 'checkout', '-q', 'main')
    write(r, { 'f.txt': 'principal\n' })
    git(r, 'commit', '-qam', 'principal')
    expect(() => git(r, 'merge', '-q', 'other')).toThrow()
    expect(byRel((await getGitStatus(r))?.changes ?? [])).toEqual({ 'f.txt': 'conflicted' })
  })

  it('ne réécrit jamais l’index (GIT_OPTIONAL_LOCKS=0), contrairement à un git status ordinaire', async () => {
    const r = join(temp, 'locks')
    makeRepo(r, { 'f.txt': 'x\n' })
    const index = join(r, '.git/index')
    const digest = () => createHash('sha1').update(readFileSync(index)).digest('hex')
    // Date du fichier changée sans son contenu : l'index a des infos de stat périmées.
    const later = new Date(Date.now() + 60_000)
    utimesSync(join(r, 'f.txt'), later, later)
    const before = digest()
    expect(byRel((await getGitStatus(r))?.changes ?? [])).toEqual({})
    expect(digest()).toBe(before)
    // Preuve que le test a du sens : un `git status` ordinaire rafraîchit et réécrit l'index.
    git(r, 'status', '--porcelain')
    expect(digest()).not.toBe(before)
  })
})

describe.runIf(GIT)('gitIgnoredNames', () => {
  it('motifs du .gitignore, dossiers avec /, fichiers suivis jamais ignorés, hors dépôt vide', async () => {
    const r = join(temp, 'ignored')
    makeRepo(r, { '.gitignore': 'out/\n*.log\n/build\n', 'src/k.ts': '' })
    // Suivi malgré le motif `*.log` : jamais « ignoré ».
    write(r, { 'tracked.log': 'suivi' })
    git(r, 'add', '-f', 'tracked.log')
    git(r, 'commit', '-qm', 'suivi')
    write(r, {
      'x.log': '',
      ':(top)z.log': '',
      'out/a.js': '',
      'build/b': '',
      'src/build/c.ts': '',
      'src/y.log': '',
    })
    const entries = [
      { name: 'out', isDir: true },
      { name: 'build', isDir: true },
      { name: 'src', isDir: true },
      { name: 'x.log', isDir: false },
      { name: ':(top)z.log', isDir: false },
      { name: 'tracked.log', isDir: false },
      { name: '.gitignore', isDir: false },
    ]
    expect([...(await gitIgnoredNames(r, entries))].sort()).toEqual([':(top)z.log', 'build', 'out', 'x.log'])
    // `/build` n'est ancré qu'à la racine.
    expect([
      ...(await gitIgnoredNames(join(r, 'src'), [
        { name: 'build', isDir: true },
        { name: 'y.log', isDir: false },
      ])),
    ]).toEqual(['y.log'])
    // Dans un dossier ignoré, tout est ignoré.
    expect([...(await gitIgnoredNames(join(r, 'out'), [{ name: 'a.js', isDir: false }]))]).toEqual(['a.js'])
    mkdirSync(join(temp, 'plain2'), { recursive: true })
    expect((await gitIgnoredNames(join(temp, 'plain2'), [{ name: 'a', isDir: false }])).size).toBe(0)
  })
})
