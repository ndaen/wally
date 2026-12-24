import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClaudeCli, type ClaudeCliDeps, cliCandidates, parseAuthStatus, parseShellLookup } from './claudeCli'
import type { RunOptions, RunResult } from './files/exec'

const OFFICIAL = '/Users/x/.local/bin/claude'
const NVM = '/Users/x/.nvm/versions/node/v24.0.0/bin/claude'

const result = (stdout: string, code: number | null = 0): RunResult => ({
  code,
  stdout: Buffer.from(stdout),
  stderr: Buffer.alloc(0),
  overflow: false,
  timedOut: code === null,
})

/** Un `ClaudeCli` sur un disque simulé ; `calls` note chaque programme lancé. */
function fake(present: string[], answer: (args: string[]) => RunResult, extra: Partial<ClaudeCliDeps> = {}) {
  const disk = new Set(present)
  const calls: { file: string; args: string[]; options: RunOptions }[] = []
  const cli = new ClaudeCli({
    home: '/Users/x',
    env: { SHELL: '/bin/sh', CLAUDE_CODE_OAUTH_TOKEN: 'secret', CLAUDECODE: '1' },
    exists: (path) => disk.has(path),
    run: async (file, args, options) => {
      calls.push({ file, args, options })
      return answer(args)
    },
    ...extra,
  })
  return { cli, disk, calls }
}

describe('chemin du CLI', () => {
  it('cherche dans l’ordre : installeur officiel, installation locale, Homebrew, /usr/local', () => {
    expect(cliCandidates('/Users/x')).toEqual([
      OFFICIAL,
      '/Users/x/.claude/local/claude',
      '/opt/homebrew/bin/claude',
      '/usr/local/bin/claude',
    ])
  })

  it('prend le premier qui existe, sans interroger le shell', async () => {
    const { cli, calls } = fake(['/opt/homebrew/bin/claude', '/usr/local/bin/claude'], () => result(''))
    expect(cli.path).toBe('/opt/homebrew/bin/claude')
    expect(await cli.locate()).toBe('/opt/homebrew/bin/claude')
    expect(calls).toEqual([])
  })

  it('demande au shell sinon (nvm…), sans lui donner le jeton', async () => {
    const { cli, calls } = fake([NVM], () =>
      result(`Bienvenue !\n__WALLY_CLI__${NVM}__WALLY_CLI__\nau revoir`),
    )
    expect(cli.path).toBe(OFFICIAL)
    expect(await cli.locate()).toBe(NVM)
    expect(cli.path).toBe(NVM)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.options.env).not.toHaveProperty('CLAUDE_CODE_OAUTH_TOKEN')
    expect(calls[0]?.options.timeoutMs).toBeGreaterThan(0)
  })

  it('reste introuvable si le shell ne sait pas, échoue ou donne un chemin absent', async () => {
    const answers = ['', '__WALLY_CLI____WALLY_CLI__', '__WALLY_CLI__/pas/la/claude__WALLY_CLI__']
    for (const text of answers) expect(await fake([], () => result(text)).cli.locate()).toBeNull()
    const broken = fake([], () => {
      throw new Error('ENOENT')
    })
    expect(await broken.cli.locate()).toBeNull()
    expect(await broken.cli.version()).toBeNull()
    expect(await broken.cli.auth()).toBe('unknown')
  })

  it('voit un CLI installé, puis déplacé, pendant que Wally tourne', async () => {
    const { cli, disk } = fake([], () => result(''))
    expect(await cli.locate()).toBeNull()
    disk.add(OFFICIAL)
    expect(await cli.locate()).toBe(OFFICIAL)
    disk.delete(OFFICIAL)
    disk.add('/usr/local/bin/claude')
    expect(await cli.locate()).toBe('/usr/local/bin/claude')
  })

  it('un chemin imposé est le seul essayé', async () => {
    const { cli, calls } = fake([OFFICIAL], () => result(''), { forced: '/faux/claude' })
    expect(cli.path).toBe('/faux/claude')
    expect(await cli.locate()).toBeNull()
    expect(calls).toEqual([])
  })

  it('refuse un alias, un chemin relatif ou plusieurs lignes', () => {
    const wrap = (s: string) => `__WALLY_CLI__${s}__WALLY_CLI__`
    expect(parseShellLookup(wrap('/a/claude'))).toBe('/a/claude')
    for (const s of ["alias claude='/a/claude'", 'claude', '/a\n/b', ''])
      expect(parseShellLookup(wrap(s))).toBeNull()
    expect(parseShellLookup('/a/claude')).toBeNull()
  })
})

describe('avec un vrai zsh', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'wally-zsh-'))
    mkdirSync(join(dir, 'bin'))
    writeFileSync(join(dir, 'bin/claude'), '#!/bin/sh\n')
    chmodSync(join(dir, 'bin/claude'), 0o755)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const locate = (zshrc: string, shellTimeoutMs = 5_000) => {
    writeFileSync(join(dir, '.zshrc'), zshrc)
    const cli = new ClaudeCli({
      home: join(dir, 'vide'),
      env: { SHELL: '/bin/zsh', ZDOTDIR: dir, HOME: dir, PATH: '/usr/bin:/bin' },
      exists: (path) => path === join(dir, 'bin/claude'),
      shellTimeoutMs,
    })
    return cli.locate()
  }

  it.each([
    ['le PATH du .zshrc', ''],
    ['un alias du même nom', "alias claude='claude --verbose'"],
    ['une fonction du même nom', 'claude() { command claude "$@" }'],
    ['un .zshrc bavard', 'echo Bonjour'],
  ])('trouve le CLI malgré %s', async (_, extra) => {
    expect(await locate(`export PATH="${dir}/bin:$PATH"\n${extra}\n`)).toBe(join(dir, 'bin/claude'))
  })

  it('un .zshrc sans fin est coupé au délai', async () => {
    const start = Date.now()
    expect(await locate('while true; do sleep 0.2; done', 700)).toBeNull()
    expect(Date.now() - start).toBeLessThan(4_000)
  })
})

describe('état de la connexion', () => {
  it('lit `loggedIn`, même quand le CLI sort en code 1', async () => {
    const out = fake([OFFICIAL], () => result('{ "loggedIn": false, "authMethod": "none" }', 1))
    expect(await out.cli.auth()).toBe('disconnected')
    const on = fake([OFFICIAL], () => result('{ "loggedIn": true }'))
    expect(await on.cli.auth()).toBe('connected')
    // Le même environnement que les sessions : le jeton y est, pas la session Claude parente.
    expect(on.calls[0]?.options.env).toMatchObject({ CLAUDE_CODE_OAUTH_TOKEN: 'secret' })
    expect(on.calls[0]?.options.env).not.toHaveProperty('CLAUDECODE')
    expect(on.calls[0]?.options.cwd).toBe('/Users/x')
  })

  it('ne conclut rien d’une réponse inexploitable (vieux CLI, délai dépassé)', async () => {
    for (const text of ['', 'error: unknown command', 'null', '[]', '{"loggedIn":"oui"}', '{}'])
      expect(parseAuthStatus(text)).toBe('unknown')
    expect(await fake([OFFICIAL], () => result('', null)).cli.auth()).toBe('unknown')
  })
})
