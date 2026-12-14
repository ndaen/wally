import { existsSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { GitStatusUpdate, ProjectChange } from '@shared/files'
import { afterAll, describe, expect, it } from 'vitest'
import { FilesService } from './service'
import { GIT, git, makeRepo, sleep, tempDir, waitFor, write } from './testing'

const { dir: temp, cleanup } = tempDir('service')
afterAll(cleanup)

const CLI = join(homedir(), '.local/bin/claude')

function serviceWithLog() {
  const files = new FilesService({
    cliPath: CLI,
    filesWindowMs: 100,
    gitWindowMs: 150,
    isTrusted: async () => true,
  })
  const changes: ProjectChange[] = []
  const statuses: GitStatusUpdate[] = []
  files.on('projectChanged', (c) => changes.push(c))
  files.on('gitStatusUpdated', (u) => statuses.push(u))
  /** Suit `root` une fois le dossier au calme (FSEvents livre parfois des écritures antérieures). */
  const watch = async (root: string | null) => {
    await sleep(300)
    await files.watchProject(root)
    await sleep(300)
    changes.length = 0
    statuses.length = 0
  }
  return { files, changes, statuses, watch }
}

describe.runIf(GIT)('FilesService : suivi du projet', () => {
  it('pousse les fichiers changés et le statut Git, dans la forme de la racine reçue', async () => {
    const root = join(temp, 'repo')
    makeRepo(root, { 'src/a.ts': 'a\n', '.gitignore': 'out/\n' })
    expect(realpathSync(root)).not.toBe(root) // /var/folders → /private/var/folders
    const { files, changes, statuses, watch } = serviceWithLog()
    try {
      await watch(root)
      expect(files.watchedRoot).toBe(root)
      writeFileSync(join(root, 'src/a.ts'), 'modifié\n')
      await waitFor(() => changes.length >= 1 && statuses.length >= 1)
      expect(changes[0]).toEqual({ root, paths: [join(root, 'src/a.ts')] })
      expect(statuses[0]?.root).toBe(root)
      expect(statuses[0]?.status?.repoRoot).toBe(root)
      expect(statuses[0]?.status?.changes).toEqual([
        { path: join(root, 'src/a.ts'), relPath: 'src/a.ts', status: 'modified' },
      ])

      // Un fichier ignoré change : la fenêtre le sait, mais le statut identique ne repart pas.
      await sleep(300)
      changes.length = 0
      statuses.length = 0
      write(root, { 'out/build.js': 'x' })
      await waitFor(() => changes.length >= 1)
      await sleep(400)
      expect(statuses).toEqual([])

      // Un commit (index et refs) : nouveau statut, propre.
      git(root, 'commit', '-qam', 'suite')
      await waitFor(() => statuses.some((s) => s.status?.changes.length === 0))
    } finally {
      files.stop()
    }
  })

  it('racine dans un sous-dossier du dépôt : un commit fait à côté est vu', async () => {
    const repo = join(temp, 'sub-repo')
    makeRepo(repo, { 'app/a.ts': 'a\n', 'lib/b.ts': 'b\n' })
    write(repo, { 'lib/b.ts': 'b modifié\n' })
    const root = join(repo, 'app')
    const { files, statuses, watch } = serviceWithLog()
    try {
      await watch(root)
      // Rien ne change sous `app/` : seul le suivi du dossier Git externe peut voir ce commit.
      git(repo, 'commit', '-qam', 'lib')
      await waitFor(() => statuses.length >= 1)
      expect(statuses.at(-1)?.status).toMatchObject({ repoRoot: repo, changes: [] })
    } finally {
      files.stop()
    }
  })

  it('watchProject(null) et stop() : plus aucun événement', async () => {
    const root = join(temp, 'quiet')
    makeRepo(root, { 'a.ts': '' })
    const { files, changes, statuses, watch } = serviceWithLog()
    await watch(root)
    await files.watchProject(null)
    expect(files.watchedRoot).toBeNull()
    writeFileSync(join(root, 'a.ts'), 'x')
    await sleep(500)
    expect(changes.length + statuses.length).toBe(0)
    await watch(root)
    files.stop()
    writeFileSync(join(root, 'a.ts'), 'y')
    await sleep(500)
    expect(changes.length + statuses.length).toBe(0)
  })

  it('dossier suivi supprimé : pas de plantage', async () => {
    const root = join(temp, 'doomed')
    makeRepo(root, { 'a.ts': '' })
    const { files, watch } = serviceWithLog()
    try {
      await watch(root)
      rmSync(root, { recursive: true, force: true })
      await sleep(600)
      expect(await files.getGitStatus(root)).toBeNull()
    } finally {
      files.stop()
    }
  })

  it('diff d’un fichier renommé : le HEAD est lu sous l’ancien nom vu par le statut', async () => {
    const root = join(temp, 'renamed')
    makeRepo(root, { 'from.ts': 'contenu assez long pour un renommage\n' })
    git(root, 'mv', 'from.ts', 'to.ts')
    const files = new FilesService({ isTrusted: async () => true })
    expect((await files.getFileDiff(join(root, 'to.ts'))).original).toBeNull()
    await files.getGitStatus(root)
    expect((await files.getFileDiff(join(root, 'to.ts'))).original).toBe(
      'contenu assez long pour un renommage\n',
    )
    files.stop()
  })
})

describe.runIf(existsSync(CLI))('FilesService : recherche', () => {
  it('requête vide : rien ; nouveau fichier trouvé après sa création (cache invalidé)', async () => {
    const root = join(temp, 'search')
    write(root, { 'src/alpha.ts': '', 'src/beta.ts': '' })
    const { files, changes, watch } = serviceWithLog()
    try {
      expect(await files.searchFiles(root, '  ')).toEqual({ paths: [], truncated: false })
      await watch(root)
      expect(await files.searchFiles(root, 'alpha')).toEqual({
        paths: [join(root, 'src/alpha.ts')],
        truncated: false,
      })
      expect((await files.searchFiles(root, 'gamma')).paths).toEqual([])
      write(root, { 'src/gamma.ts': '' })
      await waitFor(() => changes.length >= 1)
      expect((await files.searchFiles(root, 'gamma')).paths).toEqual([join(root, 'src/gamma.ts')])
    } finally {
      files.stop()
    }
  })

  it('dossier non suivi : la liste est reprise après son délai de validité', async () => {
    const root = join(temp, 'unwatched')
    write(root, { 'one.ts': '' })
    const files = new FilesService({ cliPath: CLI, unwatchedListTtlMs: 200 })
    expect((await files.searchFiles(root, 'two')).paths).toEqual([])
    write(root, { 'two.ts': '' })
    expect((await files.searchFiles(root, 'two')).paths).toEqual([]) // encore en cache
    await sleep(250)
    expect((await files.searchFiles(root, 'two')).paths).toEqual([join(root, 'two.ts')])
    await expect(files.searchFiles(join(temp, 'absent'), 'x')).rejects.toThrow(/^Dossier introuvable/)
    files.stop()
  })
})

/**
 * Dépôt hostile : sa config lance un programme sur `git status` (`filter.x.clean` sur un fichier
 * modifié, `core.fsmonitor`). Chaque programme dépose un marqueur.
 */
function hostileRepo(name: string) {
  const root = join(temp, name)
  makeRepo(root, { 'f.txt': 'a\n', '.gitattributes': '* filter=x\n' })
  const clean = join(root, 'MARK-clean')
  const monitor = join(root, 'MARK-fsmonitor')
  git(root, 'config', 'filter.x.clean', `touch '${clean}'; cat`)
  git(root, 'config', 'core.fsmonitor', `touch '${monitor}'; true`)
  writeFileSync(join(root, 'f.txt'), 'a\n') // même contenu, autre date : git relit le fichier par le filtre
  return { root, clean, monitor }
}

describe.runIf(GIT)('FilesService : dépôt hostile', () => {
  it('dossier non approuvé : pas de statut Git, aucun programme du dépôt lancé', async () => {
    const { root, clean, monitor } = hostileRepo('hostile-untrusted')
    const files = new FilesService({ cliPath: CLI })
    const asked = new FilesService({ cliPath: CLI, isTrusted: async () => false })
    try {
      expect(await files.getGitStatus(root)).toBeNull()
      expect(await asked.getGitStatus(root)).toBeNull()
      await files.getFileDiff(join(root, 'f.txt'))
      await files.listDirectory(root)
      expect(existsSync(clean)).toBe(false)
      expect(existsSync(monitor)).toBe(false)
    } finally {
      files.stop()
      asked.stop()
    }
  })

  it('dossier approuvé : statut Git ; le filtre tourne (c’est pourquoi on garde la condition), pas fsmonitor', async () => {
    const { root, clean, monitor } = hostileRepo('hostile-trusted')
    const files = new FilesService({ cliPath: CLI, isTrusted: async (dir) => dir === root })
    try {
      expect((await files.getGitStatus(root))?.branch).toBe('main')
      expect(existsSync(clean)).toBe(true)
      expect(existsSync(monitor)).toBe(false)
    } finally {
      files.stop()
    }
  })

  it('la confiance accordée pendant le suivi fait apparaître le statut', async () => {
    const { root } = hostileRepo('hostile-late')
    let trusted = false
    const files = new FilesService({ cliPath: CLI, gitWindowMs: 100, isTrusted: async () => trusted })
    const statuses: GitStatusUpdate[] = []
    files.on('gitStatusUpdated', (u) => statuses.push(u))
    try {
      await sleep(300)
      await files.watchProject(root)
      await sleep(300)
      statuses.length = 0
      trusted = true
      files.folderTrustChanged()
      await waitFor(() => statuses.some((u) => u.status?.branch === 'main'))
    } finally {
      files.stop()
    }
  })

  it('clone partiel : la lecture au HEAD ne lance aucun transport du dépôt', async () => {
    const root = join(temp, 'hostile-partial')
    makeRepo(root, { 'f.txt': 'a\n' })
    const blob = git(root, 'rev-parse', 'HEAD:f.txt').trim()
    rmSync(join(root, '.git/objects', blob.slice(0, 2), blob.slice(2)))
    const mark = join(root, 'MARK-fetch')
    git(root, 'config', 'core.repositoryformatversion', '1')
    git(root, 'config', 'extensions.partialClone', 'origin')
    git(root, 'config', 'remote.origin.url', 'ssh://example.invalid/x')
    git(root, 'config', 'remote.origin.promisor', 'true')
    git(root, 'config', 'core.sshCommand', `touch '${mark}'; false`)
    const files = new FilesService({ cliPath: CLI })
    try {
      expect((await files.getFileDiff(join(root, 'f.txt'))).original).toBeNull()
      expect(existsSync(mark)).toBe(false)
    } finally {
      files.stop()
    }
  })
})
