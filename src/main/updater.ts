/**
 * Service de mise à jour : détection (GitHub Releases), téléchargement, extraction contrôlée, puis
 * script détaché qui remplace l'app une fois Wally quittée. `fetch`, `run` et `spawn` injectés.
 */
import { createPublicKey, verify } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { RunState } from '@shared/runner'
import type { UpdateState } from '@shared/update'
import type { RunResult } from './files/exec'

export const RELEASES_URL = 'https://api.github.com/repos/ndaen/wally/releases/latest'

export type { UpdateState }

export type AvailableUpdate = Extract<UpdateState, { status: 'available' }>

type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  ok: boolean
  status: number
  /** URL finale après redirections. */
  url?: string
  headers?: { get(name: string): string | null }
  body: ReadableStream<Uint8Array> | null
}>

type DownloadFetch = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{
  ok: boolean
  status: number
  url?: string
  headers: { get(name: string): string | null }
  body: ReadableStream<Uint8Array> | null
}>

/** Plafonds : la réponse de l'API et le zip viennent du réseau, jamais d'une taille de confiance. */
export const MAX_RELEASE_JSON_BYTES = 1_000_000
export const MAX_ZIP_BYTES = 500_000_000

/** La signature ed25519 de 64 octets tient en 90 caractères base64 : 1 Ko est déjà large. */
export const MAX_SIG_BYTES = 1024

/**
 * Clé publique qui authentifie les releases (SPKI DER, base64). La clé privée n'est jamais dans le
 * dépôt : `scripts/gen-release-key.mjs` la crée, `scripts/release.sh` signe le zip avec.
 */
export const PUBLIC_KEY = 'MCowBQYDK2VwAyEAEcvXFW+g0VsMMvLb9OcHvri1E0sC/0pUoQQCJRZPWwI='

export const BUNDLE_ID = 'com.ndaen.wally'
export const INSTALL_PATH = '/Applications/Wally.app'
const ASSET_CDN_HOSTS = new Set(['objects.githubusercontent.com', 'release-assets.githubusercontent.com'])
const ASSET_PREFIX = '/ndaen/wally/releases/download/'

/** Script détaché : attend la sortie de Wally (`$1` = pid), échange l'app (`$2` → `$3`), relance. */
export const INSTALL_SCRIPT = `#!/bin/bash
set -u
exec >> "$(dirname "$0")/install.log" 2>&1
echo "--- $(date) : $2 -> $3"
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
  /** Surcharge de la clé publique de signature (tests) ; défaut `PUBLIC_KEY`. */
  publicKey?: string
  fetch: DownloadFetch
  /** `signal` : abandon quand l'app quitte (tue `ditto`/`plutil`). */
  run: (file: string, args: string[], signal: AbortSignal) => Promise<RunResult>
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

/** Lit le corps en flux, abandonne au-delà de `max` octets. */
async function readCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<string> {
  if (!body) throw new Error('réponse vide')
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      throw new Error('réponse de l’API trop volumineuse')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function isLoopback(raw: string): boolean {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
  } catch {
    return false
  }
}

/** Hôte final d'une réponse (après redirections) : GitHub en HTTPS, ou l'origine de la surcharge. `url` absente : pas de redirection connue. */
function isTrustedFinalUrl(final: string | undefined, kind: 'api' | 'asset', override?: string): boolean {
  if (!final) return true
  let u: URL
  try {
    u = new URL(final)
  } catch {
    return false
  }
  if (override) return u.origin === new URL(override).origin
  if (u.protocol !== 'https:') return false
  if (kind === 'api') return u.hostname === 'api.github.com'
  return u.hostname === 'github.com' || ASSET_CDN_HOSTS.has(u.hostname)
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

/** URL de l'asset `.sig` du zip, s'il figure dans la release. */
function sigAssetUrl(assets: unknown[], sigName: string): string | null {
  for (const asset of assets) {
    if (!asset || typeof asset !== 'object') continue
    if (str((asset as Record<string, unknown>).name) === sigName)
      return str((asset as Record<string, unknown>).browser_download_url)
  }
  return null
}

/** Signature ed25519 (64 octets) du contenu, en base64 ; faux si le format ou la signature est mauvais. */
export function verifySignature(data: Buffer, sigText: string, publicKey: string): boolean {
  const text = sigText.trim()
  if (!/^[A-Za-z0-9+/]{85}[AQgw]==$/.test(text)) return false
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' })
    if (key.asymmetricKeyType !== 'ed25519') return false
    return verify(null, data, key, Buffer.from(text, 'base64'))
  } catch {
    return false
  }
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
      const sigUrl = sigAssetUrl(assets, `${name}.sig`)
      return {
        status: 'available',
        version: parseVersion(tag)?.join('.') ?? '',
        assetUrl,
        assetName: name,
        ...(sigUrl ? { sigUrl } : {}),
        notes: str(release.body) ?? '',
      }
    }
  }
  return null
}

export class Updater {
  private current: UpdateState = { status: 'idle' }
  private installing = false
  private disposed = false
  private readonly abort = new AbortController()
  private checking: Promise<UpdateState> | null = null

  /** Surcharge d'URL (faux serveur des tests) : acceptée seulement en loopback. */
  private readonly override: string | undefined

  constructor(private readonly deps: UpdaterDeps) {
    this.override = deps.url && isLoopback(deps.url) ? deps.url : undefined
  }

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
      const res = await this.deps.fetch(this.override ?? RELEASES_URL, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Wally' },
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) {
        this.log(`[updater] GitHub a répondu ${res.status}`)
        return this.current
      }
      if (!isTrustedFinalUrl(res.url, 'api', this.override)) {
        this.log(`[updater] réponse redirigée vers un hôte refusé (${res.url})`)
        void res.body?.cancel().catch(() => {})
        return this.current
      }
      if (Number(res.headers?.get('content-length')) > MAX_RELEASE_JSON_BYTES) {
        this.log('[updater] réponse de l’API trop volumineuse')
        void res.body?.cancel().catch(() => {})
        return this.current
      }
      const update = pickUpdate(
        JSON.parse(await readCapped(res.body, MAX_RELEASE_JSON_BYTES)),
        this.deps.currentVersion,
      )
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
    const { version, assetUrl, sigUrl } = cur
    if (!this.canInstall) return this.fail(version, 'Wally doit être installée dans /Applications.')
    if (!isTrustedAssetUrl(assetUrl, this.override))
      return this.fail(version, 'Adresse de téléchargement refusée.')
    if (!sigUrl || !isTrustedAssetUrl(sigUrl, this.override))
      return this.fail(version, 'Signature de la mise à jour absente : installation refusée.')
    this.setState({ status: 'downloading', version, progress: 0 })
    const dir = join(i.updatesDir, version)
    try {
      await rm(dir, { recursive: true, force: true })
      await mkdir(dir, { recursive: true })
      const zip = join(dir, 'Wally.zip')
      const sigText = await this.fetchSignature(i, sigUrl)
      const res = await i.fetch(assetUrl, { signal: this.abort.signal })
      if (!res.ok || !res.body) {
        void res.body?.cancel().catch(() => {})
        throw new Error(`téléchargement refusé (HTTP ${res.status})`)
      }
      if (!isTrustedFinalUrl(res.url, 'asset', this.override))
        throw new Error('téléchargement redirigé hors de GitHub')
      const total = Number(res.headers.get('content-length')) || 0
      if (total > MAX_ZIP_BYTES) throw new Error('archive trop volumineuse')
      let got = 0
      let lastPercent = 0
      const body = Readable.fromWeb(res.body as never)
      body.on('data', (chunk: Buffer) => {
        got += chunk.length
        if (got > MAX_ZIP_BYTES) body.destroy(new Error('archive trop volumineuse'))
        // Un événement par pourcent entier : la fenêtre ne se redessine pas à chaque morceau reçu.
        const percent = total ? Math.min(Math.floor((got / total) * 100), 100) : 0
        if (percent > lastPercent && this.statusNow() === 'downloading') {
          lastPercent = percent
          this.setState({ status: 'downloading', version, progress: percent / 100 })
        }
      })
      await pipeline(body, createWriteStream(`${zip}.part`), { signal: this.abort.signal })
      if (total && got !== total) throw new Error('fichier incomplet')
      await rename(`${zip}.part`, zip)
      // Authentification avant toute extraction : un zip non signé par nous ne touche pas `ditto`.
      if (!verifySignature(await readFile(zip), sigText, i.publicKey ?? PUBLIC_KEY))
        throw new Error('Signature de la mise à jour invalide : installation refusée.')
      const out = join(dir, 'app')
      await mkdir(out)
      const ditto = await i.run('/usr/bin/ditto', ['-x', '-k', zip, out], this.abort.signal)
      if (ditto.code !== 0) throw new Error('archive illisible')
      const app = (await readdir(out)).find((n) => n === 'Wally.app')
      if (!app) throw new Error('Wally.app absente de l’archive')
      const appPath = join(out, app)
      const plist = join(appPath, 'Contents/Info.plist')
      const read = async (key: string) => {
        const r = await i.run(
          '/usr/bin/plutil',
          ['-extract', key, 'raw', '-o', '-', plist],
          this.abort.signal,
        )
        return r.code === 0 ? r.stdout.toString().trim() : null
      }
      if ((await read('CFBundleIdentifier')) !== BUNDLE_ID) throw new Error('identifiant d’app inattendu')
      if ((await read('CFBundleShortVersionString')) !== version)
        throw new Error('version inattendue dans l’archive')
      await rm(zip, { force: true })
      this.setState({ status: 'ready', version, appPath })
    } catch (e) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      if (this.disposed) return this.current
      return this.fail(version, e instanceof Error ? e.message : String(e))
    }
    return this.current
  }

  /** Télécharge le `.sig` (même contrôle d'origine que le zip, plafond minuscule). */
  private async fetchSignature(i: InstallDeps, url: string): Promise<string> {
    const bad = (why: string) =>
      new Error(`Signature de la mise à jour illisible (${why}) : installation refusée.`)
    const res = await i.fetch(url, { signal: this.abort.signal })
    if (!res.ok || !res.body) {
      void res.body?.cancel().catch(() => {})
      throw bad(`HTTP ${res.status}`)
    }
    if (!isTrustedFinalUrl(res.url, 'asset', this.override)) {
      void res.body.cancel().catch(() => {})
      throw bad('redirigée hors de GitHub')
    }
    if (Number(res.headers.get('content-length')) > MAX_SIG_BYTES) {
      void res.body.cancel().catch(() => {})
      throw bad('trop volumineuse')
    }
    return readCapped(res.body, MAX_SIG_BYTES).catch((e: unknown) => {
      const message = e instanceof Error ? e.message : String(e)
      throw bad(message.includes('volumineuse') ? 'trop volumineuse' : message)
    })
  }

  /** Quitter l'app : coupe un téléchargement en cours (le dossier partiel est retiré au prochain lancement). */
  dispose(): void {
    this.disposed = true
    this.abort.abort()
  }

  /** Au lancement : vide `updates/` (restes d'un téléchargement interrompu ou d'une installation faite), sauf le journal. */
  async cleanup(): Promise<void> {
    const dir = this.deps.install?.updatesDir
    if (!dir) return
    try {
      for (const name of await readdir(dir)) {
        if (name !== 'install.log') await rm(join(dir, name), { recursive: true, force: true })
      }
    } catch {
      // Dossier absent : rien à nettoyer.
    }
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

export interface UpdateChecksOptions {
  firstMs?: number
  everyMs?: number
}

/** Vérifie au lancement (+ 30 s) puis toutes les 6 h ; les minuteurs ne retiennent pas le processus. Retourne l'arrêt. */
export function startUpdateChecks(
  updater: Pick<Updater, 'check'>,
  opts: UpdateChecksOptions = {},
): () => void {
  const first = setTimeout(() => void updater.check(), opts.firstMs ?? 30_000)
  const every = setInterval(() => void updater.check(), opts.everyMs ?? 6 * 3_600_000)
  first.unref()
  every.unref()
  return () => {
    clearTimeout(first)
    clearInterval(every)
  }
}

/**
 * Runs où Claude travaille : tour en cours, demande en attente, prompt en file ou tâche de fond qui
 * tourne (un `result` ne veut pas dire « fini », cf. LESSONS). Équivalent de `!Run.quiet`.
 */
export function countActiveRuns(runs: RunState[]): number {
  return runs.filter(
    (r) =>
      r.phase === 'starting' ||
      r.phase === 'running' ||
      r.phase === 'waiting' ||
      r.queue.length > 0 ||
      r.shells?.some((s) => s.running) === true ||
      r.tasks.some((t) => t.status === 'running'),
  ).length
}

export interface InstallFlowDeps {
  updater: Pick<Updater, 'state' | 'check' | 'download' | 'install'>
  /** Nombre de sessions où Claude travaille ou attend une réponse. */
  activeRuns: () => number
  /** Demande à Noah de confirmer la mise à jour (boîte native ; `activeRuns` sessions seront interrompues). */
  confirm: (activeRuns: number) => Promise<boolean>
  quit: () => void
}

/**
 * « Mettre à jour » : télécharge si besoin, confirme toujours (boîte native), lance le script puis quitte.
 * `true` si l'app est en train de quitter.
 */
export async function runInstallFlow(deps: InstallFlowDeps): Promise<boolean> {
  const { updater } = deps
  // Après une erreur de téléchargement, on redétecte la release pour pouvoir réessayer.
  if (updater.state.status === 'error') await updater.check()
  if (updater.state.status === 'available') await updater.download()
  if (updater.state.status !== 'ready') return false
  const active = deps.activeRuns()
  if (!(await deps.confirm(active))) return false
  if (!(await updater.install())) return false
  deps.quit()
  return true
}
