/** Service de détection de mise à jour : GitHub Releases, `fetch` injecté, sans état réseau persistant. */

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

export interface UpdaterDeps {
  currentVersion: string
  fetch: FetchLike
  /** Surcharge de l'URL de l'API (faux serveur des tests e2e). */
  url?: string
  log?: (message: string) => void
  onChange?: (state: UpdateState) => void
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
}
