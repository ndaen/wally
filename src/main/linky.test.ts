import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tempDir, waitFor } from './files/testing'
import {
  findLinky,
  LinkyService,
  type LinkyTimeouts,
  linkyCandidates,
  linkyKeyArg,
  linkyPublishArg,
  publishArgs,
} from './linky'

/** Un faux `linky` : note ses arguments et `LINKY_NO_COPY`, puis rend la sortie prévue. */
interface Fake {
  stdout?: string
  stderr?: string
  code?: number
  /** Ne rend jamais la main (délai dépassé, arrêt). */
  hang?: boolean
}

function fakeLinky(dir: string, fake: Fake): string {
  const cli = join(dir, 'linky')
  writeFileSync(join(dir, 'stdout'), fake.stdout ?? '')
  writeFileSync(join(dir, 'stderr'), fake.stderr ?? '')
  writeFileSync(
    cli,
    [
      '#!/bin/bash',
      `printf '%s\\n' "$@" > "${dir}/args"`,
      `printf '%s' "\${LINKY_NO_COPY:-}" > "${dir}/nocopy"`,
      // Comme la vraie CLI (`$(api …)` lance `python3`) : un petit-enfant tient les tubes ouverts.
      fake.hang ? `out="$(/bin/sh -c 'echo $$ > "${dir}/child"; exec sleep 30')"` : '',
      `cat "${dir}/stdout"`,
      `cat "${dir}/stderr" >&2`,
      `exit ${fake.code ?? 0}`,
    ].join('\n'),
  )
  chmodSync(cli, 0o755)
  return cli
}

const argsOf = (dir: string): string[] | null =>
  existsSync(join(dir, 'args')) ? readFileSync(join(dir, 'args'), 'utf8').split('\n').slice(0, -1) : null

/** Le pid du petit-enfant d'un faux `linky` bloqué (`hang`). */
const childPid = (dir: string): number => Number(readFileSync(join(dir, 'child'), 'utf8'))

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Pour les seuls tests de délai : un appel qui doit réussir garde les vrais délais (machine chargée). */
const FAST: Partial<LinkyTimeouts> = { info: 300, pages: 300, publish: 300 }

describe('CLI Linky', () => {
  it('cherche dans l’ordre : installeur de Linky, Homebrew, /usr/local', () => {
    expect(linkyCandidates('/Users/x', {})).toEqual([
      '/Users/x/.local/bin/linky',
      '/opt/homebrew/bin/linky',
      '/usr/local/bin/linky',
    ])
  })

  it('WALLY_LINKY_CLI l’emporte sans repli ; vide, il impose « pas de Linky »', () => {
    expect(linkyCandidates('/Users/x', { WALLY_LINKY_CLI: '/opt/fake' })).toEqual(['/opt/fake'])
    expect(linkyCandidates('/Users/x', { WALLY_LINKY_CLI: '' })).toEqual([])
  })

  it('ne retient qu’un exécutable', () => {
    const { dir, cleanup } = tempDir('linky')
    try {
      const cli = fakeLinky(dir, {})
      expect(findLinky({ WALLY_LINKY_CLI: cli })).toBe(cli)
      expect(findLinky({ WALLY_LINKY_CLI: join(dir, 'absent') })).toBeNull()
      expect(findLinky({ WALLY_LINKY_CLI: join(dir, 'stdout') })).toBeNull() // pas exécutable
      expect(findLinky({ WALLY_LINKY_CLI: '' })).toBeNull()
    } finally {
      cleanup()
    }
  })
})

describe('arguments venus de la fenêtre', () => {
  const valid = {
    path: '/tmp/site/',
    duration: '7d',
    lock: false,
    folder: false,
    spa: true,
    domain: 'ndaen.xyz',
  }

  it('garde les champs connus et normalise le chemin', () => {
    expect(linkyPublishArg({ ...valid, extra: 'x' })).toEqual({ ...valid, path: '/tmp/site' })
  })

  it('refuse un chemin relatif, une durée, un domaine ou une option invalides', () => {
    expect(() => linkyPublishArg(null)).toThrow('Demande de publication invalide.')
    expect(() => linkyPublishArg({ ...valid, path: 'site' })).toThrow('Chemin absolu attendu')
    expect(() => linkyPublishArg({ ...valid, duration: '2h' })).toThrow('Durée invalide.')
    expect(() => linkyPublishArg({ ...valid, domain: '--folder' })).toThrow('Domaine invalide.')
    expect(() => linkyPublishArg({ ...valid, domain: 'ndaen' })).toThrow('Domaine invalide.')
    expect(() => linkyPublishArg({ ...valid, lock: 'oui' })).toThrow('Mot de passe invalide.')
  })

  it('une clé : 8 caractères hexadécimaux', () => {
    expect(linkyKeyArg('3fa2c91b')).toBe('3fa2c91b')
    for (const bad of ['3FA2C91B', '3fa2c91', '--json', 12345678]) expect(() => linkyKeyArg(bad)).toThrow()
  })

  it('construit la ligne de commande, `--lock` en dernier avant `--json`', () => {
    expect(
      publishArgs({ path: '/p', duration: 'never', lock: false, folder: false, spa: false, domain: 'd.xyz' }),
    ).toEqual(['/p', '--on', 'd.xyz', '--json'])
    expect(
      publishArgs({ path: '/p.html', duration: '1h', lock: true, folder: true, spa: true, domain: 'd.xyz' }),
    ).toEqual(['/p.html', '--for', '1h', '--on', 'd.xyz', '--folder', '--spa', '--lock', '--json'])
  })
})

describe('LinkyService avec un faux linky', () => {
  let dir: string
  let cleanup: () => void
  let bin: string
  const service = (fake: Fake, timeouts?: Partial<LinkyTimeouts>) =>
    new LinkyService({ cli: fakeLinky(bin, fake), ...(timeouts ? { timeouts } : {}) })

  beforeEach(() => {
    ;({ dir, cleanup } = tempDir('linky'))
    bin = join(dir, 'bin')
    mkdirSync(bin)
  })
  afterEach(() => cleanup())

  it('info : les domaines, sans presse-papier', async () => {
    const linky = service({
      stdout: '[{"domain":"ndaen.xyz","default":true},{"domain":"x.com","default":false}]',
    })
    expect(await linky.info()).toEqual({
      domains: [
        { domain: 'ndaen.xyz', default: true },
        { domain: 'x.com', default: false },
      ],
    })
    expect(argsOf(bin)).toEqual(['domain', 'ls', '--json'])
    expect(readFileSync(join(bin, 'nocopy'), 'utf8')).toBe('1')
  })

  it('info : `null` sans CLI, sans domaine ou en panne', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await new LinkyService({ cli: null }).info()).toBeNull()
      expect(await service({ stdout: '[]' }).info()).toBeNull()
      expect(await service({ stderr: 'boum', code: 1 }).info()).toBeNull()
      expect(await service({ stdout: 'pas du json' }).info()).toBeNull()
    } finally {
      quiet.mockRestore()
    }
  })

  it('publie un dossier et lit la réponse', async () => {
    const site = join(dir, 'site')
    mkdirSync(site)
    const reply = {
      key: '3fa2c91b',
      url: 'https://3fa2c91b.ndaen.xyz',
      domain: 'ndaen.xyz',
      target: site,
      files: 2,
      expiresAt: 1764600000,
      password: 'abcd-efgh-jkmn',
      warnings: [],
    }
    const linky = service({ stdout: `${JSON.stringify(reply)}\n` })
    const request = {
      path: site,
      duration: '7d',
      lock: true,
      folder: false,
      spa: false,
      domain: 'ndaen.xyz',
    } as const
    expect(await linky.publish(request)).toEqual(reply)
    expect(argsOf(bin)).toEqual(publishArgs(request))
  })

  it('publie une page HTML ; refuse un autre fichier ou un chemin absent sans lancer la CLI', async () => {
    writeFileSync(join(dir, 'page.HTML'), '<p>x</p>')
    writeFileSync(join(dir, 'notes.txt'), 'x')
    const reply = {
      key: 'aaaa0000',
      url: 'u',
      domain: 'd',
      target: 't',
      files: 1,
      expiresAt: null,
      password: null,
    }
    const linky = service({ stdout: JSON.stringify(reply) })
    const request = { duration: 'never', lock: false, folder: true, spa: false, domain: 'd.xyz' } as const
    expect(await linky.publish({ ...request, path: join(dir, 'page.HTML') })).toEqual({
      ...reply,
      warnings: [],
    })

    const other = service({ stdout: JSON.stringify(reply) })
    await expect(other.publish({ ...request, path: join(dir, 'notes.txt') })).rejects.toThrow(
      'Linky publie un dossier ou une page HTML',
    )
    await expect(other.publish({ ...request, path: join(dir, 'absent') })).rejects.toThrow('Introuvable')
    expect(argsOf(bin)).toEqual(publishArgs({ ...request, path: join(dir, 'page.HTML') }))
  })

  it('une erreur de la CLI remonte avec son message', async () => {
    const stderr = 'Avertissement sans intérêt\nDomaine non branché : x.com (voir linky domain ls)\n'
    await expect(service({ stderr, code: 1 }).push('3fa2c91b')).rejects.toThrow(
      'Domaine non branché : x.com (voir linky domain ls)',
    )
    await expect(service({ code: 3 }).push('3fa2c91b')).rejects.toThrow('Linky a échoué (code 3).')
  })

  it('une réponse illisible ou mal typée est une erreur', async () => {
    await expect(service({ stdout: 'https://x.ndaen.xyz' }).push('3fa2c91b')).rejects.toThrow(
      'Réponse de Linky illisible.',
    )
    await expect(
      service({ stdout: '{"key":"k","url":"u","sent":"2","removed":0,"unchanged":0}' }).push('3fa2c91b'),
    ).rejects.toThrow('Réponse de Linky illisible.')
  })

  it('met à jour une page', async () => {
    const reply = { key: '3fa2c91b', url: 'https://3fa2c91b.ndaen.xyz', sent: 2, removed: 1, unchanged: 4 }
    expect(await service({ stdout: JSON.stringify(reply) }).push('3fa2c91b')).toEqual(reply)
    expect(argsOf(bin)).toEqual(['push', '3fa2c91b', '--json'])
  })

  it('retire une page ; la réponse doit nommer la même clé', async () => {
    await expect(service({ stdout: '{"key": "3fa2c91b"}\n' }).remove('3fa2c91b')).resolves.toBeUndefined()
    expect(argsOf(bin)).toEqual(['rm', '3fa2c91b', '--json'])
    await expect(service({ stdout: '{"key": "aaaa0000"}' }).remove('3fa2c91b')).rejects.toThrow(
      'Réponse de Linky illisible.',
    )
    await expect(service({ stdout: '' }).remove('3fa2c91b')).rejects.toThrow('Réponse de Linky illisible.')
    await expect(
      service({ stderr: 'API de ndaen.xyz injoignable\n', code: 1 }).remove('3fa2c91b'),
    ).rejects.toThrow('API de ndaen.xyz injoignable')
  })

  it('pages d’un chemin : comparées liens résolus, comme Linky les enregistre', async () => {
    const site = join(dir, 'site')
    mkdirSync(site)
    symlinkSync(site, join(dir, 'lien'))
    const real = realpathSync(site)
    const page = (key: string, target: string) => ({
      key,
      url: `https://${key}.ndaen.xyz`,
      domain: 'ndaen.xyz',
      target,
      protected: false,
      expiresAt: null,
      views: 3,
      online: true,
    })
    const linky = service({
      stdout: JSON.stringify([page('11111111', real), page('22222222', `${real}/page.html`)]),
    })
    expect(await linky.pagesFor(join(dir, 'lien'))).toEqual([page('11111111', real)])
    expect(argsOf(bin)).toEqual(['ls', '--json'])
  })

  it('délai dépassé : la CLI et ce qu’elle a lancé sont tués', async () => {
    const started = Date.now()
    await expect(service({ hang: true }, FAST).push('3fa2c91b')).rejects.toThrow('Linky ne répond pas')
    expect(Date.now() - started).toBeLessThan(2000)
    // Le groupe tué, plus rien ne peut écrire `child` : absent, le petit-enfant n'a jamais été lancé.
    await waitFor(() => !existsSync(join(bin, 'child')) || !alive(childPid(bin)))
  })

  it('arrêt de l’app : l’appel en cours est tué avec ses enfants, les suivants refusés', async () => {
    const linky = new LinkyService({ cli: fakeLinky(bin, { hang: true }) })
    const started = Date.now()
    const pending = linky.push('3fa2c91b')
    await waitFor(() => existsSync(join(bin, 'child')))
    linky.stop()
    await expect(pending).rejects.toThrow('Linky arrêté.')
    expect(Date.now() - started).toBeLessThan(2000)
    await waitFor(() => !alive(childPid(bin)))
    await expect(linky.push('3fa2c91b')).rejects.toThrow('Linky arrêté.')
  })

  it('sans CLI, publier est refusé', async () => {
    await expect(new LinkyService({ cli: null }).push('3fa2c91b')).rejects.toThrow(
      'Linky n’est pas installé.',
    )
  })
})
