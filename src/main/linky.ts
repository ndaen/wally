/**
 * Linky, facultatif : la CLI `linky` publie un dossier ou une page HTML sur `https://<clé>.<domaine>`.
 * Wally l'appelle sans shell, en `--json` (sortie stable), et jamais vers le presse-papier
 * (`LINKY_NO_COPY=1` : la fenêtre copie l'URL elle-même). Sans CLI, tout est muet. Pur Node.
 *
 * - L'app lancée du Dock n'a que `/usr/bin:/bin:/usr/sbin:/sbin` dans son PATH : la CLI est cherchée
 *   par chemin absolu, et elle tourne alors avec `/usr/bin/python3`.
 * - `linky ls` fait le ménage (oublie les pages disparues, supprime les échues) et peut attendre une
 *   API injoignable : la fenêtre ne l'attend pas pour publier.
 */
import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  isHtmlPage,
  LINKY_DURATIONS,
  type LinkyDomain,
  type LinkyDuration,
  type LinkyInfo,
  type LinkyPage,
  type LinkyPublished,
  type LinkyPublishRequest,
  type LinkyPushed,
} from '@shared/linky'
import { childEnv } from './childEnv'
import { isExecutable, run } from './files/exec'
import { absolutePathArg, errorCode, fsErrorMessage, nfc } from './files/paths'

// ─── Binaire ────────────────────────────────────────────────────────────────

/**
 * Les emplacements possibles de la CLI, du préféré au dernier recours. `WALLY_LINKY_CLI` (tests)
 * l'emporte sans repli sur celle de Noah ; vide, il impose « pas de Linky ».
 */
export function linkyCandidates(home: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const forced = env.WALLY_LINKY_CLI
  if (forced !== undefined) return forced ? [forced] : []
  return [join(home, '.local/bin/linky'), '/opt/homebrew/bin/linky', '/usr/local/bin/linky']
}

/** La première CLI exécutable ; `null` si aucune. */
export function findLinky(env: NodeJS.ProcessEnv = process.env, home = homedir()): string | null {
  return linkyCandidates(home, env).find(isExecutable) ?? null
}

// ─── Arguments venus de la fenêtre (jamais dignes de confiance) ─────────────

const KEY = /^[0-9a-f]{8}$/
const DOMAIN =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i

export function linkyKeyArg(value: unknown): string {
  if (typeof value !== 'string' || !KEY.test(value)) throw new Error('Clé Linky invalide.')
  return value
}

function flag(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${what} invalide.`)
  return value
}

/** Seuls les champs connus passent ; un domaine ne peut pas ressembler à une option (`--…`). */
export function linkyPublishArg(value: unknown): LinkyPublishRequest {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Demande de publication invalide.')
  const o = value as Record<string, unknown>
  if (typeof o.duration !== 'string' || !(LINKY_DURATIONS as readonly string[]).includes(o.duration))
    throw new Error('Durée invalide.')
  if (typeof o.domain !== 'string' || !DOMAIN.test(o.domain)) throw new Error('Domaine invalide.')
  return {
    path: absolutePathArg(o.path),
    duration: o.duration as LinkyDuration,
    lock: flag(o.lock, 'Mot de passe'),
    folder: flag(o.folder, 'Option dossier'),
    spa: flag(o.spa, 'Option monopage'),
    domain: o.domain,
  }
}

/** La ligne de commande d'une publication. */
export function publishArgs(request: LinkyPublishRequest): string[] {
  const args = [request.path]
  if (request.duration !== 'never') args.push('--for', request.duration)
  args.push('--on', request.domain)
  if (request.folder) args.push('--folder')
  if (request.spa) args.push('--spa')
  // `--lock` prend l'argument suivant pour mot de passe s'il n'est ni une option ni un chemin existant :
  // il vient en dernier (la CLI retire `--json` avant de lire les options), rien ne le suit.
  if (request.lock) args.push('--lock')
  args.push('--json')
  return args
}

// ─── Lecture des réponses `--json` ──────────────────────────────────────────

type Rec = Record<string, unknown>

const unreadable = () => new Error('Réponse de Linky illisible.')

function rec(v: unknown): Rec {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw unreadable()
  return v as Rec
}
function list(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw unreadable()
  return v
}
function str(v: unknown): string {
  if (typeof v !== 'string') throw unreadable()
  return v
}
function num(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw unreadable()
  return v
}
function bool(v: unknown): boolean {
  if (typeof v !== 'boolean') throw unreadable()
  return v
}
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : num(v))

export function parseDomains(json: unknown): LinkyDomain[] {
  return list(json).map((item) => {
    const o = rec(item)
    return { domain: str(o.domain), default: bool(o.default) }
  })
}

export function parsePages(json: unknown): LinkyPage[] {
  return list(json).map((item) => {
    const o = rec(item)
    return {
      key: str(o.key),
      url: str(o.url),
      domain: str(o.domain),
      target: str(o.target),
      protected: bool(o.protected),
      expiresAt: numOrNull(o.expiresAt),
      views: num(o.views),
      online: bool(o.online),
    }
  })
}

export function parsePublished(json: unknown): LinkyPublished {
  const o = rec(json)
  return {
    key: str(o.key),
    url: str(o.url),
    domain: str(o.domain),
    target: str(o.target),
    files: num(o.files),
    expiresAt: numOrNull(o.expiresAt),
    password: o.password === null || o.password === undefined ? null : str(o.password),
    warnings: list(o.warnings ?? []).map(str),
  }
}

export function parsePushed(json: unknown): LinkyPushed {
  const o = rec(json)
  return {
    key: str(o.key),
    url: str(o.url),
    sent: num(o.sent),
    removed: num(o.removed),
    unchanged: num(o.unchanged),
  }
}

/** La dernière ligne non vide : c'est là que la CLI (et une trace Python) dit ce qui ne va pas. */
function lastLine(output: Buffer): string | undefined {
  return output
    .toString('utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1)
}

// ─── Service ────────────────────────────────────────────────────────────────

export interface LinkyTimeouts {
  /** `domain ls` : local, sans réseau. */
  info: number
  /** `ls` : une requête par domaine, jusqu'à 60 s chacune si l'API ne répond pas. */
  pages: number
  /** Publier, mettre à jour ou retirer : jusqu'à 2 000 fichiers et 100 Mo à envoyer. */
  publish: number
}

const TIMEOUTS: LinkyTimeouts = { info: 10_000, pages: 180_000, publish: 600_000 }
/** Plafond de la sortie lue (une liste de pages tient en quelques Ko). */
const MAX_OUTPUT = 5 * 1024 * 1024

export interface LinkyServiceOptions {
  /** La CLI (`findLinky()`) ; `null` : Linky absent. */
  cli: string | null
  /** Environnement de base ; défaut : celui de l'app. */
  env?: NodeJS.ProcessEnv
  timeouts?: Partial<LinkyTimeouts>
}

export class LinkyService {
  private readonly cli: string | null
  private readonly env: NodeJS.ProcessEnv
  private readonly timeouts: LinkyTimeouts
  private readonly abort = new AbortController()

  constructor(options: LinkyServiceOptions) {
    this.cli = options.cli
    this.env = { ...childEnv(options.env ?? process.env), LINKY_NO_COPY: '1' }
    this.timeouts = { ...TIMEOUTS, ...options.timeouts }
  }

  /** Les domaines branchés ; `null` si Linky est absent, sans domaine ou en panne (alors masqué). */
  async info(): Promise<LinkyInfo | null> {
    if (!this.cli) return null
    try {
      const domains = parseDomains(await this.call(['domain', 'ls', '--json'], this.timeouts.info))
      return domains.length > 0 ? { domains } : null
    } catch (e) {
      console.error('[linky] domaines illisibles, Linky masqué :', e)
      return null
    }
  }

  /** Les pages publiées depuis ce chemin (comparé liens résolus, comme Linky l'a enregistré). */
  async pagesFor(path: string): Promise<LinkyPage[]> {
    const real = await realPath(path)
    const pages = parsePages(await this.call(['ls', '--json'], this.timeouts.pages))
    return pages.filter((page) => nfc(page.target) === real)
  }

  async publish(request: LinkyPublishRequest): Promise<LinkyPublished> {
    await assertPublishable(request.path)
    return parsePublished(await this.call(publishArgs(request), this.timeouts.publish))
  }

  async push(key: string): Promise<LinkyPushed> {
    return parsePushed(await this.call(['push', key, '--json'], this.timeouts.publish))
  }

  /** Retire une page : son adresse répond 404, Linky l'oublie ; les fichiers restent sur le Mac. */
  async remove(key: string): Promise<void> {
    const reply = rec(await this.call(['rm', key, '--json'], this.timeouts.publish))
    if (str(reply.key) !== key) throw unreadable()
  }

  /** Arrêt de l'app : tout appel en cours est tué, les suivants refusés. */
  stop(): void {
    this.abort.abort()
  }

  private async call(args: string[], timeoutMs: number): Promise<unknown> {
    if (!this.cli) throw new Error('Linky n’est pas installé.')
    if (this.abort.signal.aborted) throw new Error('Linky arrêté.')
    let result: Awaited<ReturnType<typeof run>>
    try {
      result = await run(this.cli, args, {
        env: this.env,
        timeoutMs,
        maxBytes: MAX_OUTPUT,
        signal: this.abort.signal,
        stderr: true,
        // `linky` est un script bash qui lance `python3` : tuer le seul bash laisserait Python envoyer
        // la page sans que Linky l'enregistre (ni `ls`, ni `push`, ni Wally ne la connaîtraient).
        group: true,
      })
    } catch (e) {
      throw new Error(`Linky ne se lance pas (${errorCode(e) ?? 'erreur'}) : ${this.cli}`)
    }
    if (result.timedOut) throw new Error('Linky ne répond pas (délai dépassé).')
    if (this.abort.signal.aborted) throw new Error('Linky arrêté.')
    if (result.overflow) throw new Error('Réponse de Linky trop longue.')
    if (result.code !== 0) throw new Error(lastLine(result.stderr) ?? `Linky a échoué (code ${result.code}).`)
    try {
      return JSON.parse(result.stdout.toString('utf8'))
    } catch {
      throw unreadable()
    }
  }
}

async function realPath(path: string): Promise<string> {
  try {
    return nfc(await realpath(path))
  } catch (e) {
    throw new Error(fsErrorMessage(e, path))
  }
}

/** Linky publie un dossier, ou une page HTML ; rien d'autre. */
async function assertPublishable(path: string): Promise<void> {
  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(path)
  } catch (e) {
    throw new Error(fsErrorMessage(e, path))
  }
  if (info.isDirectory() || (info.isFile() && isHtmlPage(path))) return
  throw new Error(`Linky publie un dossier ou une page HTML : ${path}`)
}
