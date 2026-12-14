/**
 * La liste des sessions : `listSessions({ dir })` du SDK, projet par projet (jamais sans `dir`,
 * qui coûte 1,5 s à cause de claude-mem, spike H7), plus ce que le SDK ne donne pas :
 * l'origine (entrypoint de la première entrée) et l'état vivant (registre).
 * Pur Node, sans Electron.
 */
import type { Dirent } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk'
import type { LiveState, SessionOrigin, SessionSummary } from '@shared/model'
import { firstStringField, mapLimit, readHead, readTail } from './files'
import { folderMatchesCwd, isClaudeMemFolder, isSessionId, lastSegment } from './paths'
import { loadSdk } from './sdk'

/** Une session de la liste et de quoi la relire (le SDK veut le `cwd` d'origine du projet). */
export interface IndexedSession {
  summary: SessionSummary
  /** Chemin absolu du JSONL. */
  file: string
  /** `~/.claude/projects/<dossier>`. */
  projectDir: string
  /** Le `dir` à passer au SDK : le `cwd` qui a donné son nom au dossier projet. */
  sdkDir: string
}

export interface SessionHead {
  cwd?: string
  entrypoint?: string
}

interface ProjectFolder {
  folder: string
  dir: string
  /** `cwd` d'origine du dossier, lu dans la tête d'un de ses JSONL. */
  cwd: string
  heads: Map<string, SessionHead>
}

const HEAD_SMALL = 16 * 1024
const HEAD_FULL = 64 * 1024

/** Origine d'une session d'après l'`entrypoint` de sa première entrée (spikes H1 et H6). */
export function originFromEntrypoint(entrypoint: string | undefined): SessionOrigin {
  if (entrypoint === 'cli') return 'terminal'
  if (entrypoint === 'sdk-cli') return 'automatic'
  return 'other'
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: contrôle C0, DEL, C1 (U+009B = CSI) et séparateurs de ligne Unicode
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
/** Un `cwd` lu dans un transcript n'est repris que s'il est absolu et sans caractère de contrôle (ESC au collage de `resumeCommand`, NUL). */
export const isPlainAbsolutePath = (path: string): boolean =>
  path.startsWith('/') && !CONTROL_CHAR_RE.test(path)

/** Premier `cwd` et premier `entrypoint` d'un JSONL (16 Ko suffisent presque toujours, sinon 64 Ko). */
export async function readSessionHead(file: string): Promise<SessionHead> {
  const parse = (text: string): SessionHead => {
    const head: SessionHead = {}
    const cwd = firstStringField(text, 'cwd')
    const entrypoint = firstStringField(text, 'entrypoint')
    if (cwd && isPlainAbsolutePath(cwd)) head.cwd = cwd
    if (entrypoint) head.entrypoint = entrypoint
    return head
  }
  const small = await readHead(file, HEAD_SMALL)
  if (small === null) return {}
  const head = parse(small)
  if (head.cwd && head.entrypoint) return head
  const full = await readHead(file, HEAD_FULL)
  return full === null ? head : parse(full)
}

/** Premiers prompts qui ne disent rien du sujet : une commande sans argument (`/clear`…), ou un signe isolé. */
const UNINFORMATIVE_PROMPT =
  /^(?:\/(?:clear|compact|resume|continue|model|config|help|exit|status|cost|login|logout|init)|.)$/i

/**
 * Le titre affiché : le `/rename` ou le titre généré par Claude, sinon le PREMIER prompt (spec §4) —
 * sauf s'il ne dit rien du sujet (« /clear », « - »), auquel cas le résumé du SDK (dernier prompt).
 */
export function pickTitle(info: Pick<SDKSessionInfo, 'customTitle' | 'firstPrompt' | 'summary'>): string {
  const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
  const first = clean(info.firstPrompt)
  const usefulFirst = first && !UNINFORMATIVE_PROMPT.test(first) ? first : ''
  return clean(info.customTitle) || usefulFirst || clean(info.summary) || first || 'Session sans titre'
}

export function toSummary(
  info: SDKSessionInfo,
  fallbackCwd: string,
  origin: SessionOrigin,
  live: LiveState | undefined,
): SessionSummary {
  const cwd = info.cwd && isPlainAbsolutePath(info.cwd) ? info.cwd : fallbackCwd
  const summary: SessionSummary = {
    id: info.sessionId,
    title: pickTitle(info),
    cwd,
    projectName: lastSegment(cwd),
    lastActivity: info.lastModified,
    archived: info.archived === true,
    origin,
  }
  if (info.gitBranch) summary.gitBranch = info.gitBranch
  if (info.createdAt !== undefined) summary.createdAt = info.createdAt
  if (live) summary.live = live
  return summary
}

/**
 * Id de la session qui continue celle-ci (ligne `continued-in` en fin de fichier, après le
 * dernier message) : `listSessions` l'écarte au profit de la continuation (spike H7).
 */
export function continuedInId(tail: string): string | undefined {
  if (!tail.includes('"type":"continued-in"')) return undefined
  const lines = tail.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? ''
    if (line.includes('"type":"continued-in"')) {
      try {
        const id = (JSON.parse(line) as { continuedInSessionId?: unknown }).continuedInSessionId
        return typeof id === 'string' ? id : undefined
      } catch {
        return undefined
      }
    }
    if (line.includes('"type":"user"') || line.includes('"type":"assistant"')) return undefined
  }
  return undefined
}

/** Les dossiers projets hors claude-mem qui ont au moins une session, avec leur `cwd` d'origine. */
async function scanProjectFolders(root: string): Promise<ProjectFolder[]> {
  let dirents: Dirent[]
  try {
    dirents = await readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  // claude-mem est écarté par son nom AVANT toute lecture (1 437 fichiers sur le Mac de Noah).
  const folders = dirents.filter((d) => d.isDirectory() && !isClaudeMemFolder(d.name))
  const scanned = await mapLimit(folders, 8, async (d): Promise<ProjectFolder | null> => {
    const dir = join(root, d.name)
    let names: string[]
    try {
      names = await readdir(dir)
    } catch {
      return null
    }
    const ids = names.filter((n) => n.endsWith('.jsonl')).map((n) => n.slice(0, -'.jsonl'.length))
    const sessionIds = ids.filter(isSessionId)
    if (sessionIds.length === 0) return null
    const heads = new Map<string, SessionHead>()
    await mapLimit(sessionIds, 16, async (id) => {
      heads.set(id, await readSessionHead(join(dir, `${id}.jsonl`)))
    })
    const cwds = [...heads.values()].map((h) => h.cwd).filter((c): c is string => Boolean(c))
    const cwd = cwds.find((c) => folderMatchesCwd(d.name, c)) ?? cwds[0]
    return cwd ? { folder: d.name, dir, cwd, heads } : null
  })
  return scanned.filter((p): p is ProjectFolder => p !== null)
}

/** Toutes les sessions hors claude-mem, archivées et automatiques comprises, dédoublonnées par id. */
export async function listAllSessions(
  root: string,
  liveOf: (sessionId: string) => LiveState | undefined,
): Promise<{ sessions: IndexedSession[]; heads: Map<string, SessionHead> }> {
  const [sdk, projects] = await Promise.all([loadSdk(), scanProjectFolders(root)])
  const perProject = await mapLimit(projects, 6, async (p) => {
    const infos = await sdk.listSessions({ dir: p.cwd, includeWorktrees: false }).catch(() => [])
    return infos.map((info) => ({ info, p }))
  })
  const byId = new Map<string, IndexedSession>()
  const heads = new Map<string, SessionHead>()
  for (const { info, p } of perProject.flat()) {
    const head = p.heads.get(info.sessionId)
    if (!head) continue // listée depuis un autre dossier (cwd ambigu) : ce dossier-là s'en charge
    heads.set(info.sessionId, head)
    const current = byId.get(info.sessionId)
    if (current && current.summary.lastActivity >= info.lastModified) continue
    byId.set(info.sessionId, {
      summary: toSummary(info, p.cwd, originFromEntrypoint(head.entrypoint), liveOf(info.sessionId)),
      file: join(p.dir, `${info.sessionId}.jsonl`),
      projectDir: p.dir,
      sdkDir: p.cwd,
    })
  }
  const sessions = [...byId.values()].sort((a, b) => b.summary.lastActivity - a.summary.lastActivity)
  return { sessions, heads }
}

/**
 * Relit une seule session après un changement (`getSessionInfo`, ~1 ms). `null` si elle ne doit
 * pas (ou plus) figurer dans la liste : fichier disparu, pas encore de prompt, continuée ailleurs.
 */
export async function readOneSession(
  projectDir: string,
  sessionId: string,
  sdkDir: string,
  head: SessionHead | undefined,
  live: LiveState | undefined,
): Promise<{ session: IndexedSession; head: SessionHead } | null> {
  const file = join(projectDir, `${sessionId}.jsonl`)
  const sdk = await loadSdk()
  const info = await sdk.getSessionInfo(sessionId, { dir: sdkDir }).catch(() => undefined)
  if (!info) return null
  const tail = await readTail(file, HEAD_FULL)
  const continuation = tail ? continuedInId(tail) : undefined
  if (continuation && (await stat(join(projectDir, `${continuation}.jsonl`)).catch(() => null))) return null
  const knownHead = head?.entrypoint ? head : await readSessionHead(file)
  return {
    session: {
      summary: toSummary(info, sdkDir, originFromEntrypoint(knownHead.entrypoint), live),
      file,
      projectDir,
      sdkDir,
    },
    head: knownHead,
  }
}

/** Le `cwd` d'origine d'un dossier projet (pour une session apparue après la liste). */
export async function projectCwd(
  projectDir: string,
  folder: string,
  hintFile?: string,
): Promise<string | null> {
  const candidates: string[] = []
  if (hintFile) candidates.push(hintFile)
  try {
    for (const n of await readdir(projectDir)) if (n.endsWith('.jsonl')) candidates.push(join(projectDir, n))
  } catch {
    // dossier disparu
  }
  let fallback: string | null = null
  for (const file of candidates.slice(0, 8)) {
    const { cwd } = await readSessionHead(file)
    if (!cwd) continue
    if (folderMatchesCwd(folder, cwd)) return cwd
    fallback ??= cwd
  }
  return fallback
}
