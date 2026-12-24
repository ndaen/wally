import { execFileSync } from 'node:child_process'
import { generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as updater from '../src/main/updater'
import { atLeast, BUNDLE_ID, install, PUBLIC_KEY, RELEASES_URL, TARGET } from './install.mjs'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const PUBLIC = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const CDN = 'https://release-assets.githubusercontent.com/x'
const base = 'https://github.com/ndaen/wally/releases/download/v2.0.0/'

let dir
let target
let ran
let logs

/** Un vrai petit bundle : seul son Info.plist compte. */
function makeApp(path, version, id = BUNDLE_ID) {
  mkdirSync(join(path, 'Contents'), { recursive: true })
  writeFileSync(
    join(path, 'Contents/Info.plist'),
    `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>`,
  )
}

function makeZip(version, id) {
  const src = mkdtempSync(join(dir, 'src-'))
  makeApp(join(src, 'Wally.app'), version, id)
  const zip = join(src, 'w.zip')
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', join(src, 'Wally.app'), zip])
  return readFileSync(zip)
}

const signed = (data) => Buffer.from(sign(null, data, privateKey).toString('base64'))
const versionAt = (path) =>
  /ShortVersionString<\/key><string>([^<]+)/.exec(readFileSync(join(path, 'Contents/Info.plist')))?.[1]

function options({
  zip = makeZip('2.0.0'),
  sig = signed(zip),
  tag = 'v2.0.0',
  assets,
  finalUrl = CDN,
  ...rest
} = {}) {
  const name = 'Wally-2.0.0-arm64.zip'
  const release = {
    tag_name: tag,
    assets: assets ?? [
      { name, browser_download_url: base + name },
      { name: `${name}.sig`, browser_download_url: `${base}${name}.sig` },
    ],
  }
  const reply = (body, url) => {
    const res = new Response(body, { headers: { 'content-length': String(body.length) } })
    Object.defineProperty(res, 'url', { value: url })
    return res
  }
  const real = async (file, args) => {
    try {
      return { code: 0, stdout: execFileSync(file, args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString() }
    } catch (e) {
      return { code: e.status ?? -1, stdout: '' }
    }
  }
  return {
    target,
    publicKey: PUBLIC,
    platform: 'darwin',
    arch: 'arm64',
    osRelease: '25.0.0',
    log: (m) => logs.push(m),
    progress: () => {},
    fetch: async (url) => {
      if (url === RELEASES_URL) return reply(Buffer.from(JSON.stringify(release)), url)
      return url.endsWith('.sig') ? reply(sig, finalUrl) : reply(zip, finalUrl)
    },
    run: async (file, args) => {
      ran.push([file, ...args])
      // Ni ouverture d'app ni inscription dans LaunchServices pendant les tests.
      return /open$|lsregister$/.test(file) ? { code: 0, stdout: '' } : real(file, args)
    },
    ...rest,
  }
}

const opened = () => ran.some(([file]) => file === '/usr/bin/open')
const extracted = () => ran.some(([file, flag]) => file.endsWith('ditto') && flag === '-x')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wally-installer-'))
  mkdirSync(join(dir, 'Applications'))
  target = join(dir, 'Applications/Wally.app')
  ran = []
  logs = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe.skipIf(process.platform !== 'darwin')('npx wally-app', () => {
  it('partage la clé, l’identifiant et les adresses de l’updater', () => {
    expect(PUBLIC_KEY).toBe(updater.PUBLIC_KEY)
    expect(BUNDLE_ID).toBe(updater.BUNDLE_ID)
    expect(RELEASES_URL).toBe(updater.RELEASES_URL)
    expect(TARGET).toBe(updater.INSTALL_PATH)
  })

  it('compare les versions', () => {
    expect(atLeast('1.10.0', '1.9.9')).toBe(true)
    expect(atLeast('1.9.0', '1.9.0')).toBe(true)
    expect(atLeast('1.9.0', '1.10.0')).toBe(false)
    expect(atLeast('n’importe quoi', '1.0.0')).toBe(false)
  })

  it('installe, puis ouvre ; rien ne traîne à côté', async () => {
    expect(await install(options())).toBe('2.0.0')
    expect(versionAt(target)).toBe('2.0.0')
    expect(readdirSync(join(dir, 'Applications'))).toEqual(['Wally.app'])
    expect(opened()).toBe(true)
  })

  it('remplace une version plus ancienne', async () => {
    makeApp(target, '1.0.0')
    await install(options())
    expect(versionAt(target)).toBe('2.0.0')
    expect(readdirSync(join(dir, 'Applications'))).toEqual(['Wally.app'])
  })

  it('déjà à jour ou plus récente : ouvre sans rien télécharger', async () => {
    makeApp(target, '2.1.0')
    expect(await install(options())).toBe('2.1.0')
    expect(versionAt(target)).toBe('2.1.0')
    expect(extracted()).toBe(false)
    expect(opened()).toBe(true)
  })

  it.each([
    ['fausse', () => ({ sig: signed(Buffer.from('autre')) }), 'signature'],
    ['illisible', () => ({ sig: Buffer.from('pas une signature') }), 'signature'],
    [
      'absente',
      () => ({
        assets: [{ name: 'Wally-2.0.0-arm64.zip', browser_download_url: `${base}Wally-2.0.0-arm64.zip` }],
      }),
      'absent',
    ],
    ['trop grosse', () => ({ sig: Buffer.alloc(2000, 'A') }), 'volumineux'],
  ])('signature %s : refus avant toute extraction, la version en place reste', async (_, extra, message) => {
    makeApp(target, '1.0.0')
    await expect(install(options(extra()))).rejects.toThrow(message)
    expect(extracted()).toBe(false)
    expect(versionAt(target)).toBe('1.0.0')
  })

  it('refuse une adresse ou une redirection hors de GitHub', async () => {
    const name = 'Wally-2.0.0-arm64.zip'
    for (const url of [
      'https://evil.example/w.zip',
      `http://github.com/ndaen/wally/releases/download/${name}`,
      'https://github.com/autre/depot/releases/download/w.zip',
    ])
      await expect(install(options({ assets: [{ name, browser_download_url: url }] }))).rejects.toThrow(
        'absent',
      )
    await expect(install(options({ finalUrl: 'https://evil.example/w.zip' }))).rejects.toThrow(
      'hors de GitHub',
    )
    expect(existsSync(target)).toBe(false)
  })

  it('refuse une archive signée qui n’est pas la version annoncée, ou pas Wally', async () => {
    await expect(install(options({ zip: makeZip('1.5.0') }))).rejects.toThrow('version annoncée')
    await expect(install(options({ zip: makeZip('2.0.0', 'com.autre') }))).rejects.toThrow(
      'ne contient pas Wally',
    )
    expect(existsSync(target)).toBe(false)
  })

  it('refuse un Mac Intel, un vieux macOS, un autre système ; accepte Node sous Rosetta', async () => {
    const arm = (value) => {
      const io = options({ arch: 'x64' })
      return {
        ...io,
        run: (f, a) => (f.endsWith('sysctl') ? { code: 0, stdout: `${value}\n` } : io.run(f, a)),
      }
    }
    await expect(install(arm('0'))).rejects.toThrow('Apple Silicon')
    await expect(install(options({ osRelease: '21.6.0' }))).rejects.toThrow('macOS 13')
    await expect(install(options({ platform: 'linux' }))).rejects.toThrow('Mac')
    expect(await install(arm('1'))).toBe('2.0.0')
  })

  it('Wally ouverte : demande de la quitter, sans télécharger', async () => {
    makeApp(target, '1.0.0')
    const io = options()
    const run = (f, a) => (f.endsWith('pgrep') ? { code: 0, stdout: '1' } : io.run(f, a))
    await expect(install({ ...io, run })).rejects.toThrow('Quitte-la')
    expect(versionAt(target)).toBe('1.0.0')
    expect(logs).toEqual([])
  })

  it('copie impossible : l’ancienne version reste en place', async () => {
    makeApp(target, '1.0.0')
    const io = options()
    const run = (f, a) => (f.endsWith('ditto') && a[0] !== '-x' ? { code: 1, stdout: '' } : io.run(f, a))
    await expect(install({ ...io, run })).rejects.toThrow('copie')
    expect(versionAt(target)).toBe('1.0.0')
    expect(readdirSync(join(dir, 'Applications'))).toEqual(['Wally.app'])
  })

  it('échange impossible : l’ancienne version est remise', async () => {
    makeApp(target, '1.0.0')
    const io = options()
    // La copie « réussit » sans rien écrire : le second `rename` échoue.
    const run = (f, a) => (f.endsWith('ditto') && a[0] !== '-x' ? { code: 0, stdout: '' } : io.run(f, a))
    await expect(install({ ...io, run })).rejects.toThrow()
    expect(versionAt(target)).toBe('1.0.0')
    expect(readdirSync(join(dir, 'Applications'))).toEqual(['Wally.app'])
  })

  it('ne remplace pas une autre app du même nom', async () => {
    makeApp(target, '0.1.0', 'com.autre.wally')
    await expect(install(options())).rejects.toThrow('une autre app')
    expect(versionAt(target)).toBe('0.1.0')
  })

  it('coupure en plein téléchargement : message lisible, rien d’installé', async () => {
    const io = options()
    const fetch = async (url) => {
      if (!url.endsWith('.zip')) return io.fetch(url)
      let sent = false
      const body = new ReadableStream({
        pull(c) {
          if (sent) c.error(new TypeError('terminated'))
          else c.enqueue(new Uint8Array(10))
          sent = true
        },
      })
      const res = new Response(body)
      Object.defineProperty(res, 'url', { value: CDN })
      return res
    }
    await expect(install({ ...io, fetch })).rejects.toThrow('interrompu')
    expect(existsSync(target)).toBe(false)
  })

  it('Node trop ancien : le dit', async () => {
    await expect(install(options({ nodeVersion: '18.20.0' }))).rejects.toThrow('Node.js 20')
  })

  it('réseau coupé ou GitHub saturé : message lisible', async () => {
    const down = async () => {
      throw new TypeError('fetch failed')
    }
    await expect(install(options({ fetch: down }))).rejects.toThrow('injoignable')
    await expect(install(options({ fetch: async () => new Response('', { status: 403 }) }))).rejects.toThrow(
      'limite',
    )
  })
})
