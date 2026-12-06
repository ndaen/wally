import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { run } from './files/exec'
import { INSTALL_SCRIPT, isNewer, parseVersion, Updater, type UpdateState } from './updater'

const release = (over: Record<string, unknown> = {}) => ({
  tag_name: 'v0.2.0',
  body: 'Notes',
  assets: [
    { name: 'Wally-0.2.0-arm64.zip.blockmap', browser_download_url: 'https://x/b' },
    { name: 'Wally-0.2.0-arm64.zip', browser_download_url: 'https://x/w.zip' },
  ],
  ...over,
})

function setup(response: () => Promise<unknown>, currentVersion = '0.1.0') {
  const logs: string[] = []
  const changes: UpdateState[] = []
  const updater = new Updater({
    currentVersion,
    fetch: response as never,
    log: (m) => logs.push(m),
    onChange: (s) => changes.push(s),
  })
  return { updater, logs, changes }
}
const ok = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body })
const fail = (status: number) => async () => ({ ok: false, status, json: async () => ({}) })

describe('versions', () => {
  it('parse et compare', () => {
    expect(parseVersion('v1.2.3')).toEqual([1, 2, 3])
    expect(parseVersion('nope')).toBeNull()
    expect(isNewer('0.10.0', '0.9.9')).toBe(true)
    expect(isNewer('0.1.0', '0.1.0')).toBe(false)
    expect(isNewer('0.0.9', '0.1.0')).toBe(false)
    expect(isNewer('x', '0.1.0')).toBe(false)
  })
})

describe('Updater.check', () => {
  it('release plus récente → available avec l’asset .zip', async () => {
    const { updater, changes } = setup(ok(release()))
    const s = await updater.check()
    expect(s).toMatchObject({
      status: 'available',
      version: '0.2.0',
      assetUrl: 'https://x/w.zip',
      notes: 'Notes',
    })
    expect(changes).toHaveLength(1)
  })

  it('un second check identique n’émet rien de plus', async () => {
    const { updater, changes } = setup(ok(release()))
    await updater.check()
    await updater.check()
    expect(changes).toHaveLength(1)
  })

  it('version identique ou plus ancienne → idle', async () => {
    expect((await setup(ok(release({ tag_name: 'v0.1.0' }))).updater.check()).status).toBe('idle')
    expect((await setup(ok(release({ tag_name: 'v0.0.5' }))).updater.check()).status).toBe('idle')
  })

  it('sans asset .zip, brouillon ou préversion → idle', async () => {
    expect((await setup(ok(release({ assets: [] }))).updater.check()).status).toBe('idle')
    expect((await setup(ok(release({ draft: true }))).updater.check()).status).toBe('idle')
    expect((await setup(ok(release({ prerelease: true }))).updater.check()).status).toBe('idle')
  })

  it.each([404, 403])('HTTP %i → silencieux, état inchangé', async (code) => {
    const { updater, logs, changes } = setup(fail(code))
    expect((await updater.check()).status).toBe('idle')
    expect(logs[0]).toContain(String(code))
    expect(changes).toHaveLength(0)
  })

  it('JSON invalide et hors ligne → silencieux', async () => {
    const bad = setup(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('bad json')
      },
    }))
    expect((await bad.updater.check()).status).toBe('idle')
    const off = setup(async () => {
      throw new TypeError('fetch failed')
    })
    expect((await off.updater.check()).status).toBe('idle')
    expect(off.logs[0]).toContain('fetch failed')
  })

  it('une erreur ne fait pas oublier une mise à jour déjà détectée', async () => {
    let n = 0
    const { updater } = setup(async () => (n++ === 0 ? ok(release())() : fail(403)()))
    await updater.check()
    expect((await updater.check()).status).toBe('available')
  })

  it('ne touche pas à un téléchargement en cours', async () => {
    const { updater } = setup(ok(release()))
    updater.setState({ status: 'downloading', version: '0.2.0', progress: 0.5 })
    expect((await updater.check()).status).toBe('downloading')
  })

  it('appels simultanés partagés', async () => {
    let calls = 0
    const { updater } = setup(async () => {
      calls++
      return ok(release())()
    })
    await Promise.all([updater.check(), updater.check()])
    expect(calls).toBe(1)
  })

  it.each(['v0.2.0', 'v0.1.0'])(
    'un téléchargement lancé pendant la requête (%s) n’est pas écrasé',
    async (tag) => {
      const holder: { u?: Updater } = {}
      const { updater, changes } = setup(async () => {
        holder.u?.setState({ status: 'downloading', version: '0.2.0', progress: 0 })
        return ok(release({ tag_name: tag }))()
      })
      holder.u = updater
      updater.setState({ status: 'available', version: '0.2.0', assetUrl: 'u', assetName: 'n', notes: '' })
      expect((await updater.check()).status).toBe('downloading')
      expect(changes.at(-1)?.status).toBe('downloading')
    },
  )
})

describe('download + install', () => {
  const dirs: string[] = []
  afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))))
  const tmp = async () => {
    const d = await mkdtemp(join(tmpdir(), 'wally-upd-'))
    dirs.push(d)
    return d
  }
  const URL_OK = 'https://github.com/ndaen/wally/releases/download/v0.2.0/Wally-0.2.0-arm64.zip'

  /** Un zip contenant `Wally.app` avec le plist voulu (vrai `ditto`, vrai `plutil`). */
  async function makeZip(id = 'com.ndaen.wally', version = '0.2.0') {
    const d = await tmp()
    const contents = join(d, 'Wally.app/Contents')
    await mkdir(contents, { recursive: true })
    await writeFile(
      join(contents, 'Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`,
    )
    const zip = join(d, 'w.zip')
    await run('/usr/bin/ditto', ['-c', '-k', '--keepParent', join(d, 'Wally.app'), zip])
    return readFile(zip)
  }

  async function ready(opts: {
    zip: Buffer
    url?: string
    packaged?: boolean
    bundle?: string
    status?: number
  }) {
    const updatesDir = await tmp()
    const spawned: string[][] = []
    const updater = new Updater({
      currentVersion: '0.1.0',
      fetch: (async () => ({ ok: true, status: 200, json: async () => ({}) })) as never,
      log: () => {},
      install: {
        updatesDir,
        isPackaged: opts.packaged ?? true,
        appBundlePath: opts.bundle ?? '/Applications/Wally.app',
        pid: 4242,
        fetch: async () => ({
          ok: (opts.status ?? 200) === 200,
          status: opts.status ?? 200,
          headers: { get: () => String(opts.zip.length) },
          body: new Response(new Uint8Array(opts.zip)).body,
        }),
        run: (f, a) => run(f, a),
        spawnDetached: (f, a) => spawned.push([f, ...a]),
      },
    })
    updater.setState({
      status: 'available',
      version: '0.2.0',
      assetUrl: opts.url ?? URL_OK,
      assetName: 'w.zip',
      notes: '',
    })
    return { updater, updatesDir, spawned }
  }

  it('télécharge, extrait, contrôle → ready ; install lance le script', async () => {
    const { updater, updatesDir, spawned } = await ready({ zip: await makeZip() })
    const s = await updater.download()
    expect(s.status).toBe('ready')
    if (s.status === 'ready') expect(s.appPath).toMatch(/0\.2\.0\/app\/Wally\.app$/)
    expect(await updater.install()).toBe(true)
    expect(spawned[0]).toEqual([
      '/bin/bash',
      join(updatesDir, 'install.sh'),
      '4242',
      expect.stringContaining('Wally.app'),
      '/Applications/Wally.app',
    ])
  })

  it.each([
    ['http://github.com/ndaen/wally/releases/download/v/x.zip'],
    ['https://evil.com/ndaen/wally/releases/download/v/x.zip'],
    ['https://github.com/autre/wally/releases/download/v/x.zip'],
    ['pas une url'],
  ])('refuse l’URL %s', async (url) => {
    const { updater } = await ready({ zip: await makeZip(), url })
    expect((await updater.download()).status).toBe('error')
  })

  it('refuse hors /Applications ou non packagée', async () => {
    expect((await (await ready({ zip: await makeZip(), packaged: false })).updater.download()).status).toBe(
      'error',
    )
    expect(
      (await (await ready({ zip: await makeZip(), bundle: '/tmp/Wally.app' })).updater.download()).status,
    ).toBe('error')
  })

  it('mauvais identifiant, mauvaise version, archive illisible, HTTP 404 → error', async () => {
    for (const zip of [
      await makeZip('com.autre.app'),
      await makeZip('com.ndaen.wally', '9.9.9'),
      Buffer.from('pas un zip'),
    ]) {
      expect((await (await ready({ zip })).updater.download()).status).toBe('error')
    }
    expect((await (await ready({ zip: await makeZip(), status: 404 })).updater.download()).status).toBe(
      'error',
    )
  })

  it('install appelé deux fois : un seul script', async () => {
    const { updater, spawned } = await ready({ zip: await makeZip() })
    await updater.download()
    const r = await Promise.all([updater.install(), updater.install()])
    expect(r.filter(Boolean)).toHaveLength(1)
    expect(spawned).toHaveLength(1)
  })

  it('install sans ready → false', async () => {
    const { updater, spawned } = await ready({ zip: await makeZip() })
    expect(await updater.install()).toBe(false)
    expect(spawned).toHaveLength(0)
  })

  it('le script échange l’app et relance (pid mort, open/lsregister factices)', async () => {
    const d = await tmp()
    await mkdir(join(d, 'src/Wally.app'), { recursive: true })
    await writeFile(join(d, 'src/Wally.app/new'), 'v2')
    await mkdir(join(d, 'apps/Wally.app'), { recursive: true })
    await writeFile(join(d, 'apps/Wally.app/old'), 'v1')
    await mkdir(join(d, 'bin'))
    await writeFile(join(d, 'bin/open'), `#!/bin/bash\necho "$@" > "${d}/opened"\n`, { mode: 0o755 })
    const script = join(d, 'install.sh')
    const patched = INSTALL_SCRIPT.replace(/^\/System.*lsregister.*$/m, 'true')
    expect(patched).not.toContain('lsregister')
    await writeFile(script, patched, { mode: 0o755 })
    const r = await run(
      '/bin/bash',
      [script, '999999', join(d, 'src/Wally.app'), join(d, 'apps/Wally.app')],
      {
        env: { PATH: `${join(d, 'bin')}:/usr/bin:/bin` },
        timeoutMs: 20_000,
      },
    )
    expect(r.code).toBe(0)
    expect(await readFile(join(d, 'apps/Wally.app/new'), 'utf8')).toBe('v2')
    await expect(stat(join(d, 'apps/Wally.app/old'))).rejects.toThrow()
    expect((await readFile(join(d, 'opened'), 'utf8')).trim()).toBe(join(d, 'apps/Wally.app'))
  })
})
