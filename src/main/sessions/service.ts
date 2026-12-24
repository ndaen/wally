/**
 * Le service des sessions, derrière les handlers IPC de `WallyInvokeApi` (src/shared/ipc.ts) :
 * liste, conversation, recherche, renommage/archivage, et suivi en direct (projets, registre,
 * conversation ouverte). Pur Node : `src/main/index.ts` fait le lien avec Electron.
 */
import { EventEmitter } from 'node:events'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Conversation, LiveState, SearchHit, SessionSummary, SessionsUpdate } from '@shared/model'
import { type BranchPointResult, findBranchPoint } from '../runner/branch'
import { errorMessage, mapLimit } from './files'
import type { ForkStore } from './forks'
import { type IndexedSession, listAllSessions, projectCwd, readOneSession, type SessionHead } from './list'
import { isClaudeMemFolder, isSessionId, projectsRoot, registryRoot } from './paths'
import { LiveRegistry } from './registry'
import { loadSdk } from './sdk'
import { type SearchTarget, searchTargets } from './search'
import { listSubagentFiles, readSubagents, SubagentCache } from './subagents'
import { buildConversation, type TranscriptEntry } from './transcript'
import { ConversationWatcher, ProjectsWatcher, type SessionTouch } from './watch'

export interface SessionServiceOptions {
  /** Le CLI de Claude Code (sert aussi de ripgrep pour la recherche). */
  cliPath?: string
  /** pid du processus principal de Wally : ses enfants sont des sessions « wally ». */
  selfPid?: number
  /** Dossier `projects` (défaut : celui de `CLAUDE_CONFIG_DIR` ou `~/.claude`). */
  projectsDir?: () => string
  registryDir?: () => string
  registryPeriodMs?: number
  /** Filiation des forks créés par Wally ; absent : aucune. */
  forks?: ForkStore
}

type Events = {
  sessionsUpdated: [update: SessionsUpdate]
  conversationUpdated: [conversation: Conversation]
  /**
   * Chaque relecture d'une conversation (ouverture par la fenêtre, relecture du suivi), même sans
   * changement visible : le runner y élague son direct, ce que le JSONL contient déjà.
   */
  conversationRead: [conversation: Conversation]
}

interface Watched {
  sessionId: string
  watcher: ConversationWatcher
  reloading: boolean
  dirty: boolean
  /** Dernière version poussée (JSON) : une relecture sans changement visible ne repart pas vers la fenêtre. */
  lastPushed: string | null
}

export class SessionService extends EventEmitter<Events> {
  private readonly options: SessionServiceOptions
  private readonly root: () => string
  private readonly registry: LiveRegistry
  private readonly forks: ForkStore | undefined
  private index = new Map<string, IndexedSession>()
  private heads = new Map<string, SessionHead>()
  /** Dossier projet → `cwd` d'origine (le `dir` du SDK). */
  private projectDirs = new Map<string, string>()
  private listing: Promise<SessionSummary[]> | null = null
  private projectsWatcher: ProjectsWatcher | null = null
  private watched: Watched | null = null
  private watchRequest = 0
  /** Sous-agents déjà parsés de la session lue en dernier (vidé quand on change de session). */
  private readonly subagentCache = new SubagentCache()
  private searchAbort: AbortController | null = null
  private started = false

  constructor(options: SessionServiceOptions = {}) {
    super()
    this.options = options
    this.root = options.projectsDir ?? projectsRoot
    this.forks = options.forks
    this.registry = new LiveRegistry(
      options.registryDir ?? registryRoot,
      options.selfPid,
      options.registryPeriodMs,
    )
    this.registry.on('changed', (ids) => void this.onLiveChanged(ids))
  }

  /** Lance la surveillance (registre et projets). Les erreurs de lecture ne bloquent pas l'app. */
  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    this.startProjectsWatcher()
    await this.registry.start()
  }

  stop(): void {
    this.started = false
    this.registry.stop()
    this.projectsWatcher?.stop()
    this.projectsWatcher = null
    this.watched?.watcher.stop()
    this.watched = null
    this.subagentCache.clear()
    this.searchAbort?.abort()
  }

  private startProjectsWatcher(): void {
    if (this.projectsWatcher || !this.started) return
    const watcher = new ProjectsWatcher(
      this.root(),
      (touch) => void this.onTouch(touch),
      () => void this.rescan(),
    )
    if (watcher.start()) this.projectsWatcher = watcher
  }

  // ─── Liste ────────────────────────────────────────────────────────────────

  /** Toutes les sessions hors claude-mem (relit tout : ~200-400 ms, pas de cache à invalider). */
  listSessions(): Promise<SessionSummary[]> {
    this.listing ??= (async () => {
      try {
        const { sessions, heads } = await listAllSessions(this.root(), (id) => this.registry.get(id))
        for (const s of sessions) s.summary = this.withFork(s.summary)
        this.index = new Map(sessions.map((s) => [s.summary.id, s]))
        this.heads = heads
        for (const s of sessions) this.projectDirs.set(s.projectDir, s.sdkDir)
        this.startProjectsWatcher() // le dossier `projects` peut être né depuis le démarrage
        return sessions.map((s) => s.summary)
      } finally {
        this.listing = null
      }
    })()
    return this.listing
  }

  /** Le système n'a pas dit quel fichier a changé : on relit tout et on pousse les différences. */
  private async rescan(): Promise<void> {
    const before = new Map([...this.index].map(([id, s]) => [id, s.summary]))
    const after = await this.listSessions().catch(() => null)
    if (!after) return
    const upserted = after.filter((s) => JSON.stringify(before.get(s.id)) !== JSON.stringify(s))
    const ids = new Set(after.map((s) => s.id))
    const removed = [...before.keys()].filter((id) => !ids.has(id))
    if (upserted.length > 0 || removed.length > 0) this.emit('sessionsUpdated', { upserted, removed })
  }

  /** Un fichier d'une session a bougé : on relit cette session seule et on pousse le résultat. */
  private async onTouch(touch: SessionTouch): Promise<void> {
    await this.listing?.catch(() => {})
    if (this.watched?.sessionId === touch.sessionId) this.watched.watcher.touch()
    const projectDir = join(this.root(), touch.folder)
    const update = await this.refreshSession(projectDir, touch.folder, touch.sessionId).catch(() => null)
    if (update) this.emit('sessionsUpdated', update)
  }

  private async refreshSession(
    projectDir: string,
    folder: string,
    sessionId: string,
  ): Promise<SessionsUpdate | null> {
    const known = this.index.get(sessionId)
    const file = join(projectDir, `${sessionId}.jsonl`)
    let sdkDir = known?.sdkDir ?? this.projectDirs.get(projectDir)
    if (!sdkDir) {
      sdkDir = (await projectCwd(projectDir, folder, file)) ?? undefined
      if (!sdkDir) return known ? this.removeFromIndex(sessionId) : null
      this.projectDirs.set(projectDir, sdkDir)
    }
    const fresh = await readOneSession(
      projectDir,
      sessionId,
      sdkDir,
      this.heads.get(sessionId),
      this.registry.get(sessionId),
    )
    if (!fresh) return known ? this.removeFromIndex(sessionId) : null
    this.heads.set(sessionId, fresh.head)
    fresh.session.summary = this.withFork(fresh.session.summary)
    if (known && JSON.stringify(known.summary) === JSON.stringify(fresh.session.summary)) return null
    this.index.set(sessionId, fresh.session)
    return { upserted: [fresh.session.summary], removed: [] }
  }

  private removeFromIndex(sessionId: string): SessionsUpdate {
    this.index.delete(sessionId)
    return { upserted: [], removed: [sessionId] }
  }

  /** Le registre a changé : on met à jour la pastille des sessions concernées. */
  private async onLiveChanged(ids: string[]): Promise<void> {
    await this.listing?.catch(() => {})
    const upserted: SessionSummary[] = []
    for (const id of ids) {
      const entry = this.index.get(id)
      if (!entry) continue // session encore sans JSONL (enregistrée avant son premier prompt)
      const live = this.registry.get(id)
      const summary: SessionSummary = { ...entry.summary }
      if (live) summary.live = live
      else delete summary.live
      entry.summary = summary
      upserted.push(summary)
    }
    if (upserted.length > 0) this.emit('sessionsUpdated', { upserted, removed: [] })
    // La conversation suivie dépend aussi de l'état vivant (agent « en cours » ou interrompu),
    // sans qu'aucun fichier ne change : relecture forcée.
    if (this.watched && ids.includes(this.watched.sessionId)) void this.reloadWatched(this.watched)
  }

  // ─── Filiation des forks ──────────────────────────────────────────────────

  /** Le résumé avec son lien de parenté à jour (`live` reste en dernier : les résumés se comparent en JSON). */
  private withFork(summary: SessionSummary): SessionSummary {
    const { live, forkOf: _stale, ...rest } = summary
    const source = this.forks?.sourceOf(summary.id)
    return { ...rest, ...(source ? { forkOf: source } : {}), ...(live ? { live } : {}) }
  }

  /** Note que `fork` descend de `source` ; un échec d'écriture est journalisé, jamais levé. */
  linkFork(fork: string, source: string): void {
    if (!this.forks) return
    const saved = this.forks.link(fork, source)
    this.pushForks([fork])
    this.logUnsaved(saved)
  }

  /** `/clear` : `next` prend la place de `previous`, comme fork et comme source. */
  replaceInForks(previous: string, next: string): void {
    if (!this.forks) return
    const { changed, saved } = this.forks.replace(previous, next)
    this.pushForks(changed)
    this.logUnsaved(saved)
  }

  /** Repousse les sessions listées dont le lien a changé (un fork tout neuf ne l'est pas encore). */
  private pushForks(ids: string[]): void {
    const upserted: SessionSummary[] = []
    for (const id of ids) {
      const entry = this.index.get(id)
      if (!entry) continue
      entry.summary = this.withFork(entry.summary)
      upserted.push(entry.summary)
    }
    if (upserted.length > 0) this.emit('sessionsUpdated', { upserted, removed: [] })
  }

  private logUnsaved(saved: Promise<void>): void {
    saved.catch((e) => console.warn('[sessions] filiation des forks non enregistrée :', errorMessage(e)))
  }

  // ─── Conversation ─────────────────────────────────────────────────────────

  /** Retrouve une session : l'index, sinon une recherche dans les dossiers projets (session toute neuve). */
  private async locate(sessionId: string): Promise<IndexedSession | null> {
    await this.listing?.catch(() => {})
    this.startProjectsWatcher() // le dossier `projects` peut être né depuis (première session)
    const known = this.index.get(sessionId)
    if (known) return known
    const root = this.root()
    const folders = await readdir(root).catch(() => [] as string[])
    for (const folder of folders) {
      if (isClaudeMemFolder(folder)) continue
      const projectDir = join(root, folder)
      if (!(await stat(join(projectDir, `${sessionId}.jsonl`)).catch(() => null))) continue
      const update = await this.refreshSession(projectDir, folder, sessionId).catch(() => null)
      if (update) this.emit('sessionsUpdated', update)
      return this.index.get(sessionId) ?? null
    }
    return null
  }

  /** `null` si la session n'existe plus. */
  async getConversation(sessionId: string): Promise<Conversation | null> {
    if (!isSessionId(sessionId)) return null
    const session = await this.locate(sessionId)
    if (!session) return null
    const sdk = await loadSdk()
    const sessionDir = join(session.projectDir, sessionId)
    const [main, subagents] = await Promise.all([
      sdk.getSessionMessages(sessionId, { dir: session.sdkDir, includeSystemMessages: true }),
      readSubagents(sessionDir, this.subagentCache),
    ])
    // Fichier effacé entre-temps (purge du CLI) : la session n'existe plus.
    if (main.length === 0 && subagents.length === 0 && !(await stat(session.file).catch(() => null)))
      return null
    const conversation = buildConversation({
      sessionId,
      cwd: session.summary.cwd,
      main: main as unknown as TranscriptEntry[],
      subagents,
      live: this.registry.get(sessionId) !== undefined,
    })
    this.emit('conversationRead', conversation)
    return conversation
  }

  /** Suit une seule conversation à la fois ; chaque changement pousse `conversationUpdated`. */
  async watchConversation(sessionId: string | null): Promise<void> {
    const request = ++this.watchRequest
    if (this.watched?.sessionId === sessionId) return
    this.watched?.watcher.stop()
    this.watched = null
    if (!sessionId) this.subagentCache.clear()
    if (!sessionId || !isSessionId(sessionId)) return
    const session = await this.locate(sessionId)
    // Une autre demande est arrivée pendant `locate` : c'est elle qui compte.
    if (!session || request !== this.watchRequest) return
    const watched: Watched = {
      sessionId,
      reloading: false,
      dirty: false,
      lastPushed: null,
      watcher: new ConversationWatcher(
        session.file,
        join(session.projectDir, sessionId),
        () => void this.reloadWatched(watched),
      ),
    }
    this.watched = watched
    watched.watcher.start()
  }

  /** Recharge la conversation suivie ; jamais deux relectures à la fois (une seule de rattrapage). */
  private async reloadWatched(watched: Watched): Promise<void> {
    if (watched.reloading) {
      watched.dirty = true
      return
    }
    watched.reloading = true
    try {
      do {
        watched.dirty = false
        const conversation = await this.getConversation(watched.sessionId).catch(() => null)
        if (this.watched !== watched || !conversation) return
        // Beaucoup d'écritures du CLI sont invisibles (titre, coûts, pièces jointes) : on ne pousse
        // que si la conversation a changé (quelques ms, contre un envoi IPC et un rendu complet).
        const json = JSON.stringify(conversation)
        if (json === watched.lastPushed) continue
        watched.lastPushed = json
        this.emit('conversationUpdated', conversation)
      } while (watched.dirty && this.watched === watched)
    } finally {
      watched.reloading = false
    }
  }

  // ─── Recherche ────────────────────────────────────────────────────────────

  async searchSessions(query: string): Promise<SearchHit[]> {
    this.searchAbort?.abort() // la fenêtre ignore les réponses dépassées : inutile de les finir
    const abort = new AbortController()
    this.searchAbort = abort
    const term = query.trim().slice(0, 200)
    if (term.length < 2) return []
    if (this.index.size === 0) await this.listSessions().catch(() => [])
    const sessions = [...this.index.values()].sort((a, b) => b.summary.lastActivity - a.summary.lastActivity)
    const perSession = await mapLimit(sessions, 16, async (s): Promise<SearchTarget[]> => {
      const agents = await listSubagentFiles(join(s.projectDir, s.summary.id))
      return [s.file, ...agents.map((a) => a.path)].map((path) => ({ sessionId: s.summary.id, path }))
    })
    const hits = await searchTargets(perSession.flat(), term, {
      cliPath: this.options.cliPath,
      limit: 50,
      signal: abort.signal,
    })
    if (abort.signal.aborted) return []
    return [...hits].map(([sessionId, snippet]) => ({ sessionId, snippet }))
  }

  // ─── Écritures partagées avec le CLI ──────────────────────────────────────

  /**
   * Refuse d'écrire dans une session tenue par un autre processus : le CLI ré-écrit son titre
   * en fin de tour et effacerait le nôtre (spike H7) ; le terminal a la main (spec §5).
   */
  private async writable(sessionId: string): Promise<IndexedSession> {
    if (!isSessionId(sessionId)) throw new Error('Identifiant de session invalide.')
    const live = await this.liveState(sessionId)
    if (live?.holder === 'terminal')
      throw new Error(
        'Cette session est en cours dans le terminal : renomme-la ou archive-la depuis le terminal.',
      )
    if (live?.holder === 'other')
      throw new Error(
        'Cette session est en cours dans un autre programme : réessaie quand elle sera terminée.',
      )
    const session = await this.locate(sessionId)
    if (!session) throw new Error('Cette session n’existe plus.')
    return session
  }

  async renameSession(sessionId: string, title: string): Promise<void> {
    const clean = title.replace(/\s+/g, ' ').trim()
    if (!clean) throw new Error('Le titre ne peut pas être vide.')
    const session = await this.writable(sessionId)
    const sdk = await loadSdk()
    await sdk.renameSession(sessionId, clean, { dir: session.sdkDir })
    await this.afterWrite(session)
  }

  async setSessionArchived(sessionId: string, archived: boolean): Promise<void> {
    const session = await this.writable(sessionId)
    const sdk = await loadSdk()
    if (archived) await sdk.archiveSession(sessionId, { dir: session.sdkDir })
    else await sdk.unarchiveSession(sessionId, { dir: session.sdkDir })
    await this.afterWrite(session)
  }

  /** Pousse tout de suite la session modifiée (la surveillance des fichiers suivrait de toute façon). */
  private async afterWrite(session: IndexedSession): Promise<void> {
    try {
      const update = await this.refreshSession(
        session.projectDir,
        basename(session.projectDir),
        session.summary.id,
      )
      if (update) this.emit('sessionsUpdated', update)
    } catch (e) {
      console.warn('[sessions] relecture après écriture impossible :', errorMessage(e))
    }
  }

  // ─── Pour le runner (src/main/runner) ─────────────────────────────────────

  /** Le `cwd` d'une session, celui à repasser à la reprise (LESSONS) ; `null` si elle n'existe pas. */
  async sessionCwd(sessionId: string): Promise<string | null> {
    if (!isSessionId(sessionId)) return null
    return (await this.locate(sessionId))?.summary.cwd ?? null
  }

  /** Uuid du dernier message du fil (sans les messages système) ; `null` si aucun. */
  async lastMessageUuid(sessionId: string): Promise<string | null> {
    if (!isSessionId(sessionId)) return null
    const session = await this.locate(sessionId)
    if (!session) return null
    const sdk = await loadSdk()
    const messages = await sdk.getSessionMessages(sessionId, { dir: session.sdkDir })
    return messages.at(-1)?.uuid ?? null
  }

  /** Où couper la session pour la garder jusque juste avant `atUuid` ; `null` : en entier (lecture seule du JSONL). */
  async branchPoint(sessionId: string, atUuid: string | null): Promise<BranchPointResult> {
    const session = isSessionId(sessionId) ? await this.locate(sessionId) : null
    if (!session) return { ok: false, reason: 'unknown', message: 'Cette session n’existe plus.' }
    if (atUuid === null) return { ok: true, point: {} }
    return findBranchPoint(await readFile(session.file, 'utf8'), atUuid)
  }

  /** Relit le registre (lecture ponctuelle), puis dit qui tient la session en ce moment. */
  async liveState(sessionId: string): Promise<LiveState | undefined> {
    await this.registry.refresh()
    return this.registry.get(sessionId)
  }

  /** Résumé d'une session déjà indexée (titre et projet des notifications) ; `undefined` sinon. */
  summary(sessionId: string): SessionSummary | undefined {
    return this.index.get(sessionId)?.summary
  }

  /** Pour les tests et le diagnostic. */
  get watchedSessionId(): string | null {
    return this.watched?.sessionId ?? null
  }
}
