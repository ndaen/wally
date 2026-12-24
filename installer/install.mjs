/**
 * `npx wally-app` : télécharge la dernière release de Wally, vérifie sa signature, la copie dans
 * `/Applications` et l'ouvre. Aucune dépendance, pas de `sudo`. Mêmes règles que `src/main/updater.ts`.
 */
import { execFile } from 'node:child_process'
import { createPublicKey, verify } from 'node:crypto'
import { existsSync } from 'node:fs'
import { access, constants, mkdir, mkdtemp, open, readFile, rename, rm } from 'node:fs/promises'
import { release, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/** Identiques à celles de `src/main/updater.ts` (un test le vérifie). */
export const PUBLIC_KEY = 'MCowBQYDK2VwAyEAEcvXFW+g0VsMMvLb9OcHvri1E0sC/0pUoQQCJRZPWwI='
export const BUNDLE_ID = 'com.ndaen.wally'
export const RELEASES_URL = 'https://api.github.com/repos/ndaen/wally/releases/latest'
export const TARGET = '/Applications/Wally.app'

const ASSET_PREFIX = '/ndaen/wally/releases/download/'
const ASSET_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']
const MAX_JSON = 1_000_000
const MAX_SIG = 1024
const MAX_ZIP = 500_000_000
const MIN_NODE = 20
/** macOS 13 = Darwin 22 (le minimum de Wally). */
const MIN_DARWIN = 22
const LSREGISTER =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'

/** Lance un programme sans shell ; ne rejette jamais. */
function runProgram(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { maxBuffer: 1_000_000 }, (error, stdout) =>
      resolve({
        code: error ? (typeof error.code === 'number' ? error.code : -1) : 0,
        stdout: String(stdout),
      }),
    )
  })
}

/** Ce qui touche au système, remplaçable dans les tests. */
const defaults = {
  target: TARGET,
  publicKey: PUBLIC_KEY,
  platform: process.platform,
  arch: process.arch,
  osRelease: release(),
  nodeVersion: process.versions.node,
  fetch: (url, init) => globalThis.fetch(url, init),
  run: runProgram,
  log: (message) => console.log(message),
  progress: (percent) => {
    if (process.stdout.isTTY) process.stdout.write(`\r  ${percent} %${percent === 100 ? '\n' : ''}`)
  },
}

/** `v1.2.3` ou `1.2.3` → `[1, 2, 3]` ; autre forme → `null`. */
export function parseVersion(raw) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(raw).trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** Vrai si `a` est au moins aussi récente que `b`. */
export function atLeast(a, b) {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!x || !y) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return true
}

/** Signature ed25519 (64 octets, base64) du contenu. */
export function verifySignature(data, sigText, publicKey) {
  const text = sigText.trim()
  if (!/^[A-Za-z0-9+/]{85}[AQgw]==$/.test(text)) return false
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' })
    return key.asymmetricKeyType === 'ed25519' && verify(null, data, key, Buffer.from(text, 'base64'))
  } catch {
    return false
  }
}

function urlAllowed(raw, hosts, prefix = '/') {
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && hosts.includes(url.hostname) && url.pathname.startsWith(prefix)
  } catch {
    return false
  }
}

/** Les morceaux du corps ; une coupure du réseau devient un message lisible (les autres erreurs passent). */
async function* readBody(body) {
  const chunks = body[Symbol.asyncIterator]()
  try {
    for (;;) {
      const { done, value } = await chunks.next().catch(() => {
        throw new Error('téléchargement interrompu. Vérifie ta connexion, puis réessaie.')
      })
      if (done) return
      yield value
    }
  } finally {
    await chunks.return?.().catch(() => {})
  }
}

/** Télécharge `url` en passant chaque morceau à `onChunk` ; hôte final contrôlé, taille plafonnée. */
async function download(io, url, { hosts, max, headers, onChunk }) {
  let res
  try {
    res = await io.fetch(url, { headers: { 'User-Agent': 'wally-app', ...headers } })
  } catch {
    throw new Error('GitHub est injoignable. Vérifie ta connexion, puis réessaie.')
  }
  if (res.status === 403 || res.status === 429)
    throw new Error('GitHub limite les téléchargements depuis ta connexion. Réessaie dans une heure.')
  if (!res.ok || !res.body) throw new Error(`GitHub a répondu ${res.status}. Réessaie plus tard.`)
  if (!urlAllowed(res.url, hosts)) throw new Error('téléchargement redirigé hors de GitHub.')
  const total = Number(res.headers.get('content-length')) || 0
  let got = 0
  // Sortir de la boucle par une erreur annule le flux.
  for await (const chunk of readBody(res.body)) {
    got += chunk.byteLength
    if (total > max || got > max) throw new Error('fichier trop volumineux.')
    await onChunk(chunk, got, total)
  }
  // `content-length` est la taille compressée si la réponse l'est.
  if (total && !res.headers.get('content-encoding') && got !== total)
    throw new Error('téléchargement incomplet. Réessaie.')
}

async function downloadText(io, url, options) {
  const chunks = []
  await download(io, url, { ...options, onChunk: (chunk) => void chunks.push(chunk) })
  return Buffer.concat(chunks).toString('utf8')
}

async function downloadFile(io, url, path, options) {
  const file = await open(path, 'wx')
  let shown = -1
  try {
    await download(io, url, {
      ...options,
      onChunk: async (chunk, got, total) => {
        await file.writeFile(chunk)
        const percent = total ? Math.floor((got / total) * 100) : 0
        if (percent !== shown) io.progress(percent)
        shown = percent
      },
    })
  } finally {
    await file.close()
  }
}

/** La dernière release : version, zip et signature. */
async function latestRelease(io) {
  const text = await downloadText(io, RELEASES_URL, {
    hosts: ['api.github.com'],
    max: MAX_JSON,
    headers: { Accept: 'application/vnd.github+json' },
  })
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    throw new Error('réponse de GitHub illisible.')
  }
  const version = parseVersion(payload?.tag_name)?.join('.')
  if (!version || payload.draft || payload.prerelease) throw new Error('aucune version publiée de Wally.')
  const assets = Array.isArray(payload.assets) ? payload.assets : []
  const urlOf = (name) => {
    const url = assets.find((asset) => asset?.name === name)?.browser_download_url
    if (!urlAllowed(url, ['github.com'], ASSET_PREFIX))
      throw new Error(`fichier ${name} absent de la version publiée.`)
    return url
  }
  const zip = `Wally-${version}-arm64.zip`
  return { version, zipUrl: urlOf(zip), sigUrl: urlOf(`${zip}.sig`) }
}

async function checkMac(io) {
  if (io.platform !== 'darwin') throw new Error('Wally ne fonctionne que sur Mac.')
  if (io.arch !== 'arm64') {
    // Un Node x86 sous Rosetta se dit x64 sur un Mac Apple Silicon.
    const { stdout } = await io.run('/usr/sbin/sysctl', ['-n', 'hw.optional.arm64'])
    if (stdout.trim() !== '1') throw new Error('Wally demande un Mac Apple Silicon (M1 ou plus récent).')
  }
  if (Number.parseInt(io.osRelease, 10) < MIN_DARWIN)
    throw new Error('Wally demande macOS 13 ou plus récent.')
}

async function plistValue(io, app, key) {
  const { code, stdout } = await io.run('/usr/bin/plutil', [
    '-extract',
    key,
    'raw',
    '-o',
    '-',
    join(app, 'Contents/Info.plist'),
  ])
  return code === 0 ? stdout.trim() : null
}

async function refuseIfOpen(io) {
  const { code } = await io.run('/usr/bin/pgrep', ['-f', `^${io.target}/Contents/MacOS/Wally`])
  if (code === 0) throw new Error('Wally est ouverte. Quitte-la (⌘Q), puis relance la commande.')
}

function explainWrite(error, folder) {
  if (error?.code !== 'EACCES' && error?.code !== 'EPERM') return error
  return new Error(
    `macOS refuse l’écriture dans ${folder}. Utilise un compte administrateur ou, si macOS le demande, autorise ton terminal dans Réglages Système > Confidentialité et sécurité > Gestion des apps.`,
  )
}

/** Copie à côté, puis échange : jamais de dossier sans Wally si la copie échoue. */
async function swap(io, source) {
  const folder = dirname(io.target)
  const fresh = join(folder, '.Wally.app.new')
  const old = join(folder, '.Wally.app.old')
  try {
    await rm(fresh, { recursive: true, force: true })
    if ((await io.run('/usr/bin/ditto', [source, fresh])).code !== 0) {
      await access(folder, constants.W_OK)
      throw new Error(`copie dans ${folder} impossible (espace disque ?).`)
    }
    // Un échange interrompu a pu laisser `.old` comme seule copie : on la remet d'abord.
    if (!existsSync(io.target) && existsSync(old)) await rename(old, io.target)
    await rm(old, { recursive: true, force: true })
    const replacing = existsSync(io.target)
    if (replacing) await rename(io.target, old)
    try {
      await rename(fresh, io.target)
    } catch (e) {
      if (replacing) await rename(old, io.target)
      throw e
    }
  } catch (e) {
    await rm(fresh, { recursive: true, force: true }).catch(() => {})
    throw explainWrite(e, folder)
  }
  // Wally est en place : un reste de l'ancienne version n'est pas un échec.
  await rm(old, { recursive: true, force: true }).catch(() => {})
}

async function launch(io) {
  await io.run(LSREGISTER, ['-f', io.target])
  if ((await io.run('/usr/bin/open', [io.target])).code !== 0)
    io.log(`Ouvre Wally depuis ${dirname(io.target)}.`)
}

/** Installe la dernière version ; rend la version en place. */
export async function install(overrides = {}) {
  const io = { ...defaults, ...overrides }
  if (Number.parseInt(io.nodeVersion, 10) < MIN_NODE)
    throw new Error(`Node.js ${MIN_NODE} ou plus récent est nécessaire (ici : ${io.nodeVersion}).`)
  await checkMac(io)
  const { version, zipUrl, sigUrl } = await latestRelease(io)

  if (existsSync(io.target)) {
    if ((await plistValue(io, io.target, 'CFBundleIdentifier')) !== BUNDLE_ID)
      throw new Error(`une autre app occupe déjà ${io.target}.`)
    const installed = await plistValue(io, io.target, 'CFBundleShortVersionString')
    if (installed && atLeast(installed, version)) {
      io.log(`Wally ${installed} est déjà installée et à jour.`)
      await launch(io)
      return installed
    }
  }
  // Avant de télécharger 130 Mo pour rien.
  await refuseIfOpen(io)
  await access(dirname(io.target), constants.W_OK).catch((e) => {
    throw explainWrite(e, dirname(io.target))
  })

  const work = await mkdtemp(join(tmpdir(), 'wally-app-'))
  try {
    io.log(`Téléchargement de Wally ${version}…`)
    const zip = join(work, 'Wally.zip')
    const signature = await downloadText(io, sigUrl, { hosts: ASSET_HOSTS, max: MAX_SIG })
    await downloadFile(io, zipUrl, zip, { hosts: ASSET_HOSTS, max: MAX_ZIP })
    // Avant toute extraction : une archive que Wally n'a pas signée ne touche pas `ditto`.
    if (!verifySignature(await readFile(zip), signature, io.publicKey))
      throw new Error('la signature du téléchargement est invalide. Rien n’a été installé.')
    io.log('Signature vérifiée.')

    const out = join(work, 'app')
    await mkdir(out)
    if ((await io.run('/usr/bin/ditto', ['-x', '-k', zip, out])).code !== 0)
      throw new Error('archive illisible.')
    const app = join(out, 'Wally.app')
    if ((await plistValue(io, app, 'CFBundleIdentifier')) !== BUNDLE_ID)
      throw new Error('l’archive ne contient pas Wally.')
    if ((await plistValue(io, app, 'CFBundleShortVersionString')) !== version)
      throw new Error('l’archive ne contient pas la version annoncée.')

    await refuseIfOpen(io)
    await swap(io, app)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  io.log(`Wally ${version} est installée dans ${dirname(io.target)}.`)
  await launch(io)
  return version
}
