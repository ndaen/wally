/**
 * Service de mise à jour : détection (GitHub Releases), téléchargement, extraction contrôlée, puis
 * script détaché qui remplace l'app une fois Wally quittée. `fetch`, `run` et `spawn` injectés.
 */
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { RunResult } from './files/exec'

export const RELEASES_URL = 'https://api.github.com/repos/ndaen/wally/releases/latest'

export type UpdateState =
  | { status: 'idle' }
  | { status: 'available'; version: string; assetUrl: string; assetName: string; notes: string }
  | { status: 'downloading'; version: string; progress: number }
  | { status: 'ready'; version: string; appPath: string }
  | { status: 'error'; version: string; message: string }

export type AvailableUpdate = Extract<UpdateState, { status: 'available' }>

type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
}>

type DownloadFetch = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  body: ReadableStream<Uint8Array> | null
}>

export const BUNDLE_ID = 'com.ndaen.wally'
export const INSTALL_PATH = '/Applications/Wally.app'
const ASSET_PREFIX = '/ndaen/wally/releases/download/'

/** Script détaché : attend la sortie de Wally (`$1` = pid), échange l'app (`$2` → `$3`), relance. */
export const INSTALL_SCRIPT = `#!/bin/bash
set -u
pid="$1"; src="$2"; target="$3"
for _ in $(seq 1 120); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
kill -0 "$pid" 2>/dev/null && exit 1
tmp="$(dirname "$target")/.Wally.app.new"
rm -rf "$tmp"
ditto "$src" "$tmp" || { rm -rf "$tmp"; open "$target"; exit 1; }
old="$(dirname "$target")/.Wally.app.old"
rm -rf "$old"
mv "$target" "$old" && mv "$tmp" "$target" || { [ -d "$target" ] || mv "$old" "$target"; open "$target"; exit 1; }
rm -rf "$old"
touch "$target"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$target"
open "$target"
rm -rf "$(dirname "$src")"
`

export interface UpdaterDeps {
  currentVersion: string
  fetch: FetchLike
  /** Surcharge de l'URL de l'API (faux serveur des tests e2e). */
  url?: string
  log?: (message: string) => void
  /** Téléchargement/installation : absents → `download()` et `install()` refusent. */
  install?: InstallDeps
  onChange?: (state: UpdateState) => void
}

export interface InstallDeps {
  /** `userData/updates/`. */
  updatesDir: string
  /** `app.isPackaged` et chemin réel du bundle courant. */
  isPackaged: boolean
  appBundlePath: string
  pid: number
  fetch: DownloadFetch
  run: (file: string, args: string[]) => Promise<RunResult>
  /** Lance le script sans attendre ; ne doit pas lever. */
  spawnDetached: (file: string, args: string[]) => void
}

/** HTTPS et release de `ndaen/wally` ; avec une surcharge d'URL (tests), même origine qu'elle. */
export function isTrustedAssetUrl(raw: string, override?: string): boolean {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  if (override) {
    try {
      return u.origin === new URL(override).origin
    } catch {
      return false
    }
  }
  return u.protocol === 'https:' && u.hostname === 'github.com' && u.pathname.startsWith(ASSET_PREFIX)
}

/** `v1.2.3` ou `1.2.3` (suffixe `-beta` ignoré) → `[1, 2, 3]` ; autre forme → `null`. */
export function parseVersion(raw: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(raw.trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** `true` si `candidate` est strictement plus récente que `current`. */
export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate)
  const b = parseVersion(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x > y
  }
  return false
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

/** Extrait la mise à jour d'une réponse `releases/latest` ; `null` si absente ou inexploitable. */
export function pickUpdate(payload: unknown, currentVersion: string): AvailableUpdate | null {
  if (!payload || typeof payload !== 'object') return null
  const release = payload as Record<string, unknown>
  if (release.draft === true || release.prerelease === true) return null
  const tag = str(release.tag_name)
  if (!tag || !isNewer(tag, currentVersion)) return null
  const assets = Array.isArray(release.assets) ? release.assets : []
  for (const asset of assets) {
    if (!asset || typeof asset !== 'object') continue
    const name = str((asset as Record<string, unknown>).name)
    const assetUrl = str((asset as Record<string, unknown>).browser_download_url)
    if (name?.endsWith('.zip') && assetUrl) {
      return {
        status: 'available',
        version: parseVersion(tag)?.join('.') ?? '',
        assetUrl,
        assetName: name,
        notes: str(release.body) ?? '',
      }
    }
  }
  return null
}

export class Updater {
  private current: UpdateState = { status: 'idle' }
  private installing = false
  private checking: Promise<UpdateState> | null = null

  constructor(private readonly deps: UpdaterDeps) {}

  /** Relecture non rétrécie par TypeScript : l'état change pendant les `await`. */
  private statusNow(): UpdateState['status'] {
    return this.current.status
  }

  private log(message: string): void {
    ;(this.deps.log ?? console.warn)(message)
  }

  get state(): UpdateState {
    return this.current
  }

  setState(state: UpdateState): void {
    this.current = state
    this.deps.onChange?.(state)
  }

  /**
   * Interroge GitHub. Toute erreur (réseau, 403/404, JSON invalide) est silencieuse : l'état reste
   * inchangé, un message part dans le log. Sans effet pendant un téléchargement ou une mise à jour prête.
   */
  check(): Promise<UpdateState> {
    this.checking ??= this.run().finally(() => {
      this.checking = null
    })
    return this.checking
  }

  private async run(): Promise<UpdateState> {
    const status = this.current.status
    if (status === 'downloading' || status === 'ready') return this.current
    try {
      const res = await this.deps.fetch(this.deps.url ?? RELEASES_URL, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Wally' },
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) {
        this.log(`[updater] GitHub a répondu ${res.status}`)
        return this.current
      }
      const update = pickUpdate(await res.json(), this.deps.currentVersion)
      // L'état a pu changer pendant l'attente (téléchargement lancé entre-temps) : on le relit.
      const now = this.statusNow()
      if (now === 'downloading' || now === 'ready') return this.current
      if (update) {
        const known = this.current.status === 'available' && this.current.version === update.version
        if (!known) this.setState(update)
      } else if (now === 'available') {
        this.setState({ status: 'idle' })
      }
    } catch (e) {
      this.log(`[updater] vérification impossible : ${e instanceof Error ? e.message : String(e)}`)
    }
    return this.current
  }

  /** `true` si l'app tourne packagée depuis `/Applications` (seul cas où on remplace quoi que ce soit). */
  get canInstall(): boolean {
    const i = this.deps.install
    return !!i && i.isPackaged && i.appBundlePath === INSTALL_PATH
  }

  private fail(version: string, message: string): UpdateState {
    this.log(`[updater] ${message}`)
    this.setState({ status: 'error', version, message })
    return this.current
  }

  /** Télécharge, extrait et contrôle le zip de la mise à jour détectée ; aboutit à `ready` ou `error`. */
  async download(): Promise<UpdateState> {
    const cur = this.current
    const i = this.deps.install
    if (!i || cur.status !== 'available') return cur
    const { version, assetUrl } = cur
    if (!this.canInstall) return this.fail(version, 'Wally doit être installée dans /Applications.')
    if (!isTrustedAssetUrl(assetUrl, this.deps.url))
      return this.fail(version, 'Adresse de téléchargement refusée.')
    this.setState({ status: 'downloading', version, progress: 0 })
    const dir = join(i.updatesDir, version)
    try {
      await rm(dir, { recursive: true, force: true })
      await mkdir(dir, { recursive: true })
      const zip = join(dir, 'Wally.zip')
      const res = await i.fetch(assetUrl, {})
      if (!res.ok || !res.body) throw new Error(`téléchargement refusé (HTTP ${res.status})`)
      const total = Number(res.headers.get('content-length')) || 0
      let got = 0
      const body = Readable.fromWeb(res.body as never)
      body.on('data', (chunk: Buffer) => {
        got += chunk.length
        if (total && this.statusNow() === 'downloading') {
          this.setState({ status: 'downloading', version, progress: Math.min(got / total, 1) })
        }
      })
      await pipeline(body, createWriteStream(`${zip}.part`))
      if (total && got !== total) throw new Error('fichier incomplet')
      await rename(`${zip}.part`, zip)
      const out = join(dir, 'app')
      await mkdir(out)
      const ditto = await i.run('/usr/bin/ditto', ['-x', '-k', zip, out])
      if (ditto.code !== 0) throw new Error('archive illisible')
      const app = (await readdir(out)).find((n) => n === 'Wally.app')
      if (!app) throw new Error('Wally.app absente de l’archive')
      const appPath = join(out, app)
      const plist = join(appPath, 'Contents/Info.plist')
      const read = async (key: string) => {
        const r = await i.run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])
        return r.code === 0 ? r.stdout.toString().trim() : null
      }
      if ((await read('CFBundleIdentifier')) !== BUNDLE_ID) throw new Error('identifiant d’app inattendu')
      if ((await read('CFBundleShortVersionString')) !== version)
        throw new Error('version inattendue dans l’archive')
      await rm(zip, { force: true })
      this.setState({ status: 'ready', version, appPath })
    } catch (e) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      return this.fail(version, e instanceof Error ? e.message : String(e))
    }
    return this.current
  }

  /**
   * Lance le script détaché qui remplacera l'app dès que ce processus aura quitté. L'appelant doit
   * quitter Wally ensuite (tâche 4). `false` si rien n'est prêt.
   */
  async install(): Promise<boolean> {
    const i = this.deps.install
    const cur = this.current
    if (!i || cur.status !== 'ready' || !this.canInstall || this.installing) return false
    this.installing = true
    try {
      const script = join(i.updatesDir, 'install.sh')
      await writeFile(script, INSTALL_SCRIPT, { mode: 0o700 })
      i.spawnDetached('/bin/bash', [script, String(i.pid), cur.appPath, INSTALL_PATH])
      return true
    } catch (e) {
      this.installing = false
      this.fail(cur.version, e instanceof Error ? e.message : String(e))
      return false
    }
  }
}
