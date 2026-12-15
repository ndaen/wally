import { createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { run } from './files/exec'
import {
  countActiveRuns,
  INSTALL_SCRIPT,
  isNewer,
  MAX_RELEASE_JSON_BYTES,
  MAX_SIG_BYTES,
  MAX_ZIP_BYTES,
  PUBLIC_KEY,
  parseVersion,
  RELEASES_URL,
  runInstallFlow,
  startUpdateChecks,
  Updater,
  type UpdateState,
} from './updater'

const release = (over: Record<string, unknown> = {}) => ({
  tag_name: 'v0.2.0',
  body: 'Notes',
  assets: [
    { name: 'Wally-0.2.0-arm64.zip.blockmap', browser_download_url: 'https://x/b' },
    { name: 'Wally-0.2.0-arm64.zip', browser_download_url: 'https://x/w.zip' },
    { name: 'Wally-0.2.0-arm64.zip.sig', browser_download_url: 'https://x/w.zip.sig' },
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
const ok =
  (body: unknown, extra: Record<string, unknown> = {}) =>
  async () => ({ ok: true, status: 200, body: new Response(JSON.stringify(body)).body, ...extra })
const fail = (status: number) => async () => ({ ok: false, status, body: null })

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
      sigUrl: 'https://x/w.zip.sig',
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
      body: new Response('{pas du json').body,
    }))
    expect((await bad.updater.check()).status).toBe('idle')
    const off = setup(async () => {
      throw new TypeError('fetch failed')
    })
    expect((await off.updater.check()).status).toBe('idle')
    expect(off.logs[0]).toContain('fetch failed')
  })

  it('refuse une réponse redirigée hors de GitHub, ou trop grosse', async () => {
    for (const extra of [
      { url: 'https://evil.com/repos/ndaen/wally/releases/latest' },
      { url: 'http://api.github.com/repos/ndaen/wally/releases/latest' },
      { headers: { get: () => String(MAX_RELEASE_JSON_BYTES + 1) } },
      { url: 'https://github.com.evil.com/x' },
      { url: 'https://evilgithubusercontent.com/x' },
      // Flux sans fin : le plafond doit couper la lecture.
      { body: new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(65_536)) }) },
    ]) {
      const { updater, logs } = setup(ok(release(), extra))
      expect((await updater.check()).status).toBe('idle')
      expect(logs).toHaveLength(1)
    }
    const good = setup(ok(release(), { url: RELEASES_URL }))
    expect((await good.updater.check()).status).toBe('available')
  })

  it('une surcharge d’URL non loopback est ignorée ; loopback, suivie', async () => {
    const seen: string[] = []
    const make = (url: string) =>
      new Updater({
        currentVersion: '0.1.0',
        url,
        fetch: (async (u: string) => {
          seen.push(u)
          return ok(release())()
        }) as never,
        log: () => {},
      })
    await make('https://evil.com/').check()
    await make('http://localhost.evil.com/').check()
    await make('http://127.0.0.1.evil.com/').check()
    await make('http://127.0.0.1:5555/').check()
    expect(seen).toEqual([RELEASES_URL, RELEASES_URL, RELEASES_URL, 'http://127.0.0.1:5555/'])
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

type DownloadFetch = NonNullable<ConstructorParameters<typeof Updater>[0]['install']>['fetch']

describe('download + install', () => {
  const dirs: string[] = []
  afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))))
  const tmp = async () => {
    const d = await mkdtemp(join(tmpdir(), 'wally-upd-'))
    dirs.push(d)
    return d
  }
  const URL_OK = 'https://github.com/ndaen/wally/releases/download/v0.2.0/Wally-0.2.0-arm64.zip'
  const SIG_URL = `${URL_OK}.sig`
  const testKey = generateKeyPairSync('ed25519')
  const otherKey = generateKeyPairSync('ed25519')
  const testPub = testKey.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  /** Ajoute au faux `fetch` la réponse du `.sig` valide de `zip`. */
  const withSig =
    (zip: Buffer, inner: DownloadFetch) => async (url: string, init?: { signal?: AbortSignal }) => {
      if (!url.endsWith('.sig')) return inner(url, init)
      const sig = signWith(zip)
      return {
        ok: true,
        status: 200,
        url,
        headers: { get: () => String(sig.length) },
        body: new Response(new Uint8Array(sig)).body,
      }
    }
  const signWith = (zip: Buffer, key = testKey.privateKey) =>
    Buffer.from(`${sign(null, zip, key).toString('base64')}\n`)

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
    resUrl?: string
    length?: number
    packaged?: boolean
    bundle?: string
    status?: number
    /** Contenu du `.sig` ; défaut : signature valide de `zip`. `null` : asset introuvable (404). */
    sig?: Buffer | null
    /** `false` : la release n'annonce pas de `.sig`. */
    withSigUrl?: boolean
    sigUrl?: string
    /** Clé publique de vérification ; défaut : celle de test. */
    publicKey?: string
  }) {
    const updatesDir = await tmp()
    const spawned: string[][] = []
    const runs: string[] = []
    const updater = new Updater({
      currentVersion: '0.1.0',
      fetch: (async () => ({ ok: true, status: 200, json: async () => ({}) })) as never,
      log: () => {},
      install: {
        updatesDir,
        isPackaged: opts.packaged ?? true,
        appBundlePath: opts.bundle ?? '/Applications/Wally.app',
        pid: 4242,
        publicKey:
          opts.publicKey ?? testKey.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
        fetch: async (url: string) => {
          if (url.endsWith('.sig')) {
            const sig = opts.sig === undefined ? signWith(opts.zip) : opts.sig
            return {
              ok: sig !== null,
              status: sig ? 200 : 404,
              url,
              headers: { get: () => String(sig?.length ?? 0) },
              body: sig ? new Response(new Uint8Array(sig)).body : null,
            }
          }
          return {
            ok: (opts.status ?? 200) === 200,
            status: opts.status ?? 200,
            url: opts.resUrl ?? opts.url ?? URL_OK,
            headers: { get: () => String(opts.length ?? opts.zip.length) },
            body: new Response(new Uint8Array(opts.zip)).body,
          }
        },
        run: (f, a) => {
          runs.push(f)
          return run(f, a)
        },
        spawnDetached: (f, a) => spawned.push([f, ...a]),
      },
    })
    updater.setState({
      status: 'available',
      version: '0.2.0',
      assetUrl: opts.url ?? URL_OK,
      assetName: 'w.zip',
      ...(opts.withSigUrl === false ? {} : { sigUrl: opts.sigUrl ?? SIG_URL }),
      notes: '',
    })
    return { updater, updatesDir, spawned, runs }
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

  it('signature : zip altéré, signature absente, d’une autre clé ou illisible → error, rien installé', async () => {
    const zip = await makeZip()
    const tampered = Buffer.concat([zip, Buffer.from('x')])
    const flipped = Buffer.from(zip)
    const mid = Math.floor(flipped.length / 2)
    flipped[mid] = (flipped[mid] ?? 0) ^ 0xff
    const cases: [string, Parameters<typeof ready>[0], RegExp][] = [
      ['altéré', { zip: tampered, sig: signWith(zip) }, /[Ss]ignature/],
      ['octet modifié au milieu', { zip: flipped, sig: signWith(zip) }, /[Ss]ignature/],
      ['autre clé', { zip, sig: signWith(zip, otherKey.privateKey) }, /[Ss]ignature/],
      ['.sig 404', { zip, sig: null }, /[Ss]ignature/],
      ['release sans .sig', { zip, withSigUrl: false }, /[Ss]ignature/],
      ['.sig illisible', { zip, sig: Buffer.from('pas de la base64 !') }, /[Ss]ignature/],
      ['.sig vide', { zip, sig: Buffer.alloc(0) }, /[Ss]ignature/],
      ['.sig énorme', { zip, sig: Buffer.alloc(MAX_SIG_BYTES + 1, 65) }, /[Ss]ignature/],
      [
        'URL du .sig refusée',
        { zip, sigUrl: 'https://evil.com/ndaen/wally/releases/download/v/x.sig' },
        /[Ss]ignature/,
      ],
      ['mauvaise clé publique', { zip, publicKey: PUBLIC_KEY }, /[Ss]ignature/],
    ]
    for (const [label, opts, msg] of cases) {
      const { updater, runs } = await ready(opts)
      const s = await updater.download()
      expect(s.status, label).toBe('error')
      if (s.status === 'error') expect(s.message, label).toMatch(msg)
      // Vérifié avant l'extraction : `ditto` n'a jamais été lancé.
      expect(runs, label).not.toContain('/usr/bin/ditto')
    }
    const valid = await ready({ zip })
    expect((await valid.updater.download()).status).toBe('ready')
    expect(valid.runs).toContain('/usr/bin/ditto')
  })

  it('la clé publique embarquée est une clé ed25519 valide', () => {
    const key = createPublicKey({ key: Buffer.from(PUBLIC_KEY, 'base64'), format: 'der', type: 'spki' })
    expect(key.asymmetricKeyType).toBe('ed25519')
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

  it('refuse une redirection hors GitHub et un zip plus gros que le plafond', async () => {
    const zip = await makeZip()
    for (const resUrl of [
      'https://evil.com/w.zip',
      'http://github.com/w.zip',
      'https://evilgithubusercontent.com/w.zip',
      'https://github.com.evil.com/w.zip',
    ]) {
      expect((await (await ready({ zip, resUrl })).updater.download()).status).toBe('error')
    }
    const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/w.zip'
    expect((await (await ready({ zip, resUrl: cdn })).updater.download()).status).toBe('ready')
    const big = await ready({ zip, length: MAX_ZIP_BYTES + 1 })
    const s = await big.updater.download()
    expect(s.status).toBe('error')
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
    expect(await readFile(join(d, 'install.log'), 'utf8')).toContain('apps/Wally.app')
  })

  it('progression : un événement par pourcent entier, jamais en arrière', async () => {
    const zip = await makeZip()
    const progress: number[] = []
    const seen = new Updater({
      currentVersion: '0.1.0',
      fetch: (async () => ({})) as never,
      log: () => {},
      onChange: (st) => st.status === 'downloading' && progress.push(st.progress),
      install: {
        updatesDir: await tmp(),
        isPackaged: true,
        appBundlePath: '/Applications/Wally.app',
        pid: 1,
        publicKey: testPub,
        fetch: withSig(zip, async () => ({
          ok: true,
          status: 200,
          headers: { get: () => String(zip.length) },
          // Petits morceaux : bien plus d'événements de données que de pourcents.
          body: new ReadableStream({
            start(c) {
              for (let o = 0; o < zip.length; o += 16) c.enqueue(new Uint8Array(zip.subarray(o, o + 16)))
              c.close()
            },
          }),
        })),
        run: (f, a) => run(f, a),
        spawnDetached: () => {},
      },
    })
    seen.setState({
      status: 'available',
      version: '0.2.0',
      assetUrl: URL_OK,
      assetName: 'w.zip',
      sigUrl: SIG_URL,
      notes: '',
    })
    expect((await seen.download()).status).toBe('ready')
    expect(progress.length).toBeLessThanOrEqual(101)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
    expect(new Set(progress).size).toBe(progress.length)
  })

  it('dispose coupe un téléchargement en cours, sans état d’erreur ni zip laissé', async () => {
    const updatesDir = await tmp()
    const changes: UpdateState[] = []
    let aborted = false
    const updater = new Updater({
      currentVersion: '0.1.0',
      fetch: (async () => ({})) as never,
      log: () => {},
      onChange: (st) => changes.push(st),
      install: {
        updatesDir,
        isPackaged: true,
        appBundlePath: '/Applications/Wally.app',
        pid: 1,
        publicKey: testPub,
        fetch: withSig(Buffer.alloc(0), async (_url, init) => ({
          ok: true,
          status: 200,
          headers: { get: () => '1000' },
          // Ne se termine jamais : seul l'abandon le fait échouer.
          body: new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(10))
              init?.signal?.addEventListener('abort', () => {
                aborted = true
                c.error(new Error('abort'))
              })
            },
          }),
        })),
        run: (f, a) => run(f, a),
        spawnDetached: () => {},
      },
    })
    updater.setState({
      status: 'available',
      version: '0.2.0',
      assetUrl: URL_OK,
      assetName: 'w.zip',
      sigUrl: SIG_URL,
      notes: '',
    })
    const pending = updater.download()
    await new Promise((r) => setTimeout(r, 50))
    updater.dispose()
    expect((await pending).status).toBe('downloading')
    expect(aborted).toBe(true)
    expect(changes.some((c) => c.status === 'error')).toBe(false)
    await expect(stat(join(updatesDir, '0.2.0'))).rejects.toThrow()
  })

  it('dispose pendant l’extraction : ditto est abandonné, ni erreur ni dossier laissé', async () => {
    const zip = await makeZip()
    const updatesDir = await tmp()
    const changes: UpdateState[] = []
    let sawSignal: AbortSignal | undefined
    const updater = new Updater({
      currentVersion: '0.1.0',
      fetch: (async () => ({})) as never,
      log: () => {},
      onChange: (st) => changes.push(st),
      install: {
        updatesDir,
        isPackaged: true,
        appBundlePath: '/Applications/Wally.app',
        pid: 1,
        publicKey: testPub,
        fetch: withSig(zip, async () => ({
          ok: true,
          status: 200,
          headers: { get: () => String(zip.length) },
          body: new Response(new Uint8Array(zip)).body,
        })),
        // `ditto` factice qui ne rend la main qu'à l'abandon, comme `run` tué par son signal.
        run: (_f, _a, signal) =>
          new Promise((resolve) => {
            sawSignal = signal
            signal.addEventListener('abort', () =>
              resolve({ code: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) } as never),
            )
          }),
        spawnDetached: () => {},
      },
    })
    updater.setState({
      status: 'available',
      version: '0.2.0',
      assetUrl: URL_OK,
      assetName: 'w.zip',
      sigUrl: SIG_URL,
      notes: '',
    })
    const pending = updater.download()
    await vi.waitFor(() => expect(sawSignal).toBeDefined())
    updater.dispose()
    await pending
    expect(changes.some((c) => c.status === 'error' || c.status === 'ready')).toBe(false)
    await expect(stat(join(updatesDir, '0.2.0'))).rejects.toThrow()
  })

  it('cleanup vide updates/ mais garde le journal', async () => {
    const { updater, updatesDir } = await ready({ zip: await makeZip() })
    await mkdir(join(updatesDir, '0.2.0/app'), { recursive: true })
    await writeFile(join(updatesDir, 'install.sh'), 'x')
    await writeFile(join(updatesDir, 'install.log'), 'journal')
    await updater.cleanup()
    expect(await readdir(updatesDir)).toEqual(['install.log'])
  })
})

describe('startUpdateChecks', () => {
  it('vérifie après le délai, puis à chaque période, et s’arrête', () => {
    vi.useFakeTimers()
    try {
      const check = vi.fn()
      const stop = startUpdateChecks({ check } as never, { firstMs: 100, everyMs: 1000 })
      expect(check).not.toHaveBeenCalled()
      vi.advanceTimersByTime(100)
      expect(check).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(2000)
      expect(check).toHaveBeenCalledTimes(3)
      stop()
      vi.advanceTimersByTime(5000)
      expect(check).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('countActiveRuns', () => {
  const runState = (over: Record<string, unknown>) =>
    ({ phase: 'idle', queue: [], tasks: [], requests: [], ...over }) as never
  it('compte tour, attente, file et tâche de fond ; pas le repos ni le fermé', () => {
    expect(countActiveRuns([runState({})])).toBe(0)
    expect(countActiveRuns([runState({ phase: 'closed' })])).toBe(0)
    expect(
      countActiveRuns([
        runState({ tasks: [{ status: 'done' }, { status: 'stopped' }, { status: 'failed' }] }),
      ]),
    ).toBe(0)
    expect(countActiveRuns([runState({ tasks: [{ status: 'running' }] })])).toBe(1)
    expect(countActiveRuns([runState({ phase: 'waiting' })])).toBe(1)
    expect(
      countActiveRuns([runState({ phase: 'running' }), runState({ phase: 'starting' }), runState({})]),
    ).toBe(2)
    expect(countActiveRuns([runState({ queue: [{}] })])).toBe(1)
    // Une commande `!` en cours compte aussi (un `!npm test` ne doit pas être coupé sans confirmation).
    expect(countActiveRuns([runState({ shells: [{ running: true }] })])).toBe(1)
    expect(countActiveRuns([runState({ shells: [{ running: false }] })])).toBe(0)
  })
})

describe('runInstallFlow', () => {
  function flow(state: UpdateState, active: number, answer = true) {
    const calls: string[] = []
    const updater = {
      state,
      check: vi.fn(async () => {
        calls.push('check')
        updater.state = available
        return updater.state
      }),
      download: vi.fn(async () => {
        calls.push('download')
        updater.state = { status: 'ready', version: '0.2.0', appPath: '/x' }
        return updater.state
      }),
      install: vi.fn(async () => {
        calls.push('install')
        return true
      }),
    }
    const confirm = vi.fn(async () => {
      calls.push('confirm')
      return answer
    })
    const quit = vi.fn(() => calls.push('quit'))
    const result = runInstallFlow({ updater, activeRuns: () => active, confirm, quit })
    return { result, calls, confirm }
  }
  const available: UpdateState = {
    status: 'available',
    version: '0.2.0',
    assetUrl: 'u',
    assetName: 'n',
    notes: '',
  }
  const ready: UpdateState = { status: 'ready', version: '0.2.0', appPath: '/x' }

  it('aucun run actif : confirme quand même (boîte native), puis quitte', async () => {
    const f = flow(ready, 0)
    expect(await f.result).toBe(true)
    expect(f.confirm).toHaveBeenCalledWith(0)
    expect(f.calls).toEqual(['confirm', 'install', 'quit'])
  })

  it('aucun run actif : refus → rien ne part', async () => {
    const f = flow(ready, 0, false)
    expect(await f.result).toBe(false)
    expect(f.calls).toEqual(['confirm'])
  })

  it('available : télécharge d’abord', async () => {
    const f = flow(available, 0)
    expect(await f.result).toBe(true)
    expect(f.calls).toEqual(['download', 'confirm', 'install', 'quit'])
  })

  it('après une erreur : redétecte puis télécharge', async () => {
    const f = flow({ status: 'error', version: '0.2.0', message: 'x' }, 0)
    expect(await f.result).toBe(true)
    expect(f.calls).toEqual(['check', 'download', 'confirm', 'install', 'quit'])
  })

  it('run actif : confirmation, refus → rien ne part', async () => {
    const f = flow(ready, 2, false)
    expect(await f.result).toBe(false)
    expect(f.confirm).toHaveBeenCalledWith(2)
    expect(f.calls).toEqual(['confirm'])
  })

  it('run actif : confirmation acceptée → installe puis quitte', async () => {
    const f = flow(ready, 1)
    expect(await f.result).toBe(true)
    expect(f.calls).toEqual(['confirm', 'install', 'quit'])
  })

  it('rien de prêt (idle, erreur au téléchargement) → ne quitte pas', async () => {
    expect(await flow({ status: 'idle' }, 0).result).toBe(false)
  })
})
