/**
 * Lecteur maison des sous-agents : `<dossier projet>/<sessionId>/subagents/agent-<id>.jsonl`
 * (dans l'ordre des lignes) et `agent-<id>.meta.json`.
 *
 * Pourquoi pas le SDK : `getSubagentMessages()` ne suit qu'une branche de la chaîne `parentUuid`
 * et perd les appels d'outils parallèles ; `listSubagents()` ignore les liens symboliques des
 * sessions forkées ; le `meta.json` n'est pas exposé (spikes H3 et H7).
 */
import type { Dirent, Stats } from 'node:fs'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import type { SubagentMeta, SubagentTranscript, TranscriptEntry } from './transcript'

const AGENT_FILE_RE = /^agent-(.+)\.jsonl$/
/** Les transcriptions imbriquées sont à plat, mais le CLI peut ranger des agents dans des sous-dossiers. */
const MAX_DEPTH = 4

/**
 * Dans un fichier de sous-agent, une notification arrive en pièce jointe `queued_command` ; on la
 * convertit comme le SDK le fait pour le fil principal (message `user` `isQueuedCommand`).
 */
function queuedNotification(entry: { [k: string]: unknown }): TranscriptEntry | undefined {
  const a = entry.attachment as { [k: string]: unknown } | null | undefined
  if (a?.type !== 'queued_command' || typeof a.prompt !== 'string') return undefined
  const origin = a.origin as { kind?: unknown } | undefined
  if (origin?.kind !== 'task-notification') return undefined
  const uuid = typeof a.source_uuid === 'string' ? a.source_uuid : (entry.uuid as string | undefined)
  const converted: TranscriptEntry = {
    type: 'user',
    isQueuedCommand: true,
    origin,
    message: { role: 'user', content: a.prompt },
  }
  if (uuid) converted.uuid = uuid
  if (typeof entry.timestamp === 'string') converted.timestamp = entry.timestamp
  return converted
}

/** Lignes `user`/`assistant` (et notifications mises en file) d'un JSONL de sous-agent, dans l'ordre, sans doublon d'`uuid`. */
export function parseSubagentLines(text: string): TranscriptEntry[] {
  const entries: TranscriptEntry[] = []
  const seen = new Set<string>()
  for (const line of text.split('\n')) {
    // Préfiltre bon marché : la plupart des lignes (attachments, api-request…) ne sont pas des messages.
    if (
      !line.includes('"type":"user"') &&
      !line.includes('"type":"assistant"') &&
      !line.includes('"queued_command"')
    )
      continue
    let entry: TranscriptEntry
    try {
      entry = JSON.parse(line) as TranscriptEntry
    } catch {
      continue // ligne en cours d'écriture ou abîmée par un crash
    }
    if (entry.type === 'attachment') {
      const converted = queuedNotification(entry as unknown as Record<string, unknown>)
      if (!converted) continue
      entry = converted
    }
    if (entry.type !== 'user' && entry.type !== 'assistant') continue
    if (entry.uuid) {
      if (seen.has(entry.uuid)) continue
      seen.add(entry.uuid)
    }
    entries.push(entry)
  }
  return entries
}

export function parseSubagentMeta(text: string): SubagentMeta | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return undefined
  }
  if (raw === null || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  const meta: SubagentMeta = {}
  for (const key of [
    'agentType',
    'description',
    'toolUseId',
    'parentAgentId',
    'model',
    'requestShape',
  ] as const)
    if (typeof o[key] === 'string') meta[key] = o[key] as string
  if (typeof o.spawnDepth === 'number') meta.spawnDepth = o.spawnDepth
  if (o.finished === true) meta.finished = true
  if (o.stoppedByUser === true) meta.stoppedByUser = true
  return meta
}

/**
 * `stat` d'un fichier de sous-agent, avec son chemin réel. Un lien symbolique n'est suivi que s'il
 * reste dans le dossier `projects/` (sessions forkées) : un lien vers `~/.ssh/…` serait sinon lu et
 * son contenu affiché dans le chat. `null` si absent, cassé ou hors du dossier.
 */
async function confinedStat(path: string, root: string): Promise<{ real: string; st: Stats } | null> {
  const l = await lstat(path).catch(() => null)
  if (!l) return null
  if (!l.isSymbolicLink()) return l.isFile() ? { real: path, st: l } : null
  const real = await realpath(path).catch(() => null)
  if (!real?.startsWith(root + sep)) return null
  const st = await stat(real).catch(() => null)
  return st?.isFile() ? { real, st } : null
}

/** Racine du confinement : `projects/` (un fork depuis un autre worktree vit dans un autre dossier du même `projects/`). */
const confinementRoot = (sessionDir: string) => realpath(dirname(dirname(sessionDir))).catch(() => null)

async function listAgentFiles(
  dir: string,
  depth: number,
  root: string,
): Promise<{ agentId: string; path: string }[]> {
  let dirents: Dirent[]
  try {
    dirents = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const found: { agentId: string; path: string }[] = []
  for (const d of dirents) {
    const match = d.name.match(AGENT_FILE_RE)
    // Un lien symbolique (session forkée) pointe vers la transcription de la session d'origine.
    if (match?.[1] && (d.isFile() || d.isSymbolicLink())) {
      const path = join(dir, d.name)
      // Un lien (fork) n'est listé que s'il mène à un fichier ordinaire sous la racine.
      if (d.isFile() || (await confinedStat(path, root))) found.push({ agentId: match[1], path })
    } else if (d.isDirectory() && depth < MAX_DEPTH)
      found.push(...(await listAgentFiles(join(dir, d.name), depth + 1, root)))
  }
  return found
}

/** Les JSONL de sous-agents d'une session (liens symboliques compris). */
export async function listSubagentFiles(sessionDir: string): Promise<{ agentId: string; path: string }[]> {
  const root = await confinementRoot(sessionDir)
  return root ? listAgentFiles(join(sessionDir, 'subagents'), 0, root) : []
}

/** Un agent déjà lu : clé `taille + mtimeMs` du JSONL et du meta, pour savoir s'il a bougé. */
interface CachedAgent {
  size: number
  mtimeMs: number
  entries: TranscriptEntry[]
  metaSize: number
  metaMtimeMs: number
  meta: SubagentMeta | undefined
}

/**
 * Cache des transcriptions de sous-agents d'UNE session (le service n'en suit qu'une à la fois) :
 * un agent inchangé n'est ni relu ni reparsé (une session à 87 Mo de sous-agents se relit en
 * 224 ms sans, spike M2). Les entrées en cache sont partagées entre les lectures et ne sont JAMAIS
 * modifiées (`buildTranscript` les lit seulement). Les fichiers disparus sortent du cache ; changer de session le vide.
 */
export class SubagentCache {
  private dir: string | null = null
  private files = new Map<string, CachedAgent>()

  /** Nombre d'agents gardés. */
  get size(): number {
    return this.files.size
  }

  /** @internal Réservé à `readSubagents`. */
  open(sessionDir: string): Map<string, CachedAgent> {
    if (this.dir !== sessionDir) this.files.clear()
    this.dir = sessionDir
    return this.files
  }

  /** @internal Réservé à `readSubagents` : ne garde que les fichiers encore présents (ignoré si la session a changé entre-temps). */
  commit(sessionDir: string, kept: Map<string, CachedAgent>): void {
    if (this.dir === sessionDir) this.files = kept
  }

  clear(): void {
    this.dir = null
    this.files.clear()
  }
}

/**
 * Toutes les transcriptions de sous-agents d'une session (`sessionDir` = `<dossier projet>/<sessionId>`).
 * Avec un `cache`, les agents dont taille et mtime n'ont pas changé sont repris tels quels.
 */
export async function readSubagents(
  sessionDir: string,
  cache?: SubagentCache,
): Promise<SubagentTranscript[]> {
  const root = await confinementRoot(sessionDir)
  if (!root) return []
  const files = await listSubagentFiles(sessionDir)
  const previous = cache?.open(sessionDir)
  const kept = new Map<string, CachedAgent>()
  const transcripts = await Promise.all(
    files.map(async ({ agentId, path }): Promise<SubagentTranscript | null> => {
      const metaPath = path.replace(/\.jsonl$/, '.meta.json')
      const [file, metaFile] = await Promise.all([confinedStat(path, root), confinedStat(metaPath, root)])
      if (!file) return null // lien cassé (session d'origine purgée) ou sorti du projet
      const st = file.st
      const metaSt = metaFile?.st
      const old = previous?.get(path)
      const sameFile = old !== undefined && old.size === st.size && old.mtimeMs === st.mtimeMs
      const sameMeta =
        old !== undefined &&
        old.metaSize === (metaSt?.size ?? -1) &&
        old.metaMtimeMs === (metaSt?.mtimeMs ?? -1)
      let entries = old?.entries as TranscriptEntry[]
      let meta = old?.meta
      if (!sameFile) {
        const text = await readFile(file.real, 'utf8').catch(() => null)
        if (text === null) return null
        entries = parseSubagentLines(text)
      }
      if (!sameMeta) {
        const metaText = metaFile ? await readFile(metaFile.real, 'utf8').catch(() => null) : null
        meta = metaText === null ? undefined : parseSubagentMeta(metaText)
      }
      kept.set(path, {
        size: st.size,
        mtimeMs: st.mtimeMs,
        entries,
        metaSize: metaSt?.size ?? -1,
        metaMtimeMs: metaSt?.mtimeMs ?? -1,
        meta,
      })
      const transcript: SubagentTranscript = { agentId, entries }
      if (meta) transcript.meta = meta
      return transcript
    }),
  )
  cache?.commit(sessionDir, kept)
  return transcripts.filter((t): t is SubagentTranscript => t !== null)
}
