/**
 * Le service qui pilote Claude, derrière les méthodes « Piloter Claude » de `WallyInvokeApi`
 * (src/shared/ipc.ts, contrat src/shared/runner.ts). Pur Node comme SessionService :
 * `src/main/index.ts` fait le lien avec Electron. Un run (src/main/runner/run.ts) par session pilotée.
 */
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { Conversation, LiveState, SessionsUpdate } from '@shared/model'
import type {
  AsideAnswer,
  AsideRequest,
  BranchRequest,
  ComposerCatalog,
  PermissionModeChoice,
  RequestAnswer,
  RunSettings,
  RunState,
  SendRequest,
} from '@shared/runner'
import { runShellCommand, type ShellFn } from '../shell'
import { askEphemeral, askOnRun, MAX_ASIDE_QUESTION } from './aside'
import { type BranchPoint, type BranchPointResult, forkTitle } from './branch'
import { type CatalogSdk, type InitInfo, probeInit, readDefaults, toCatalog } from './catalog'
import { buildPrompt, runnerEnv } from './prompt'
import { Run } from './run'

/** Ce que le runner demande au service des sessions (SessionService l'implémente). */
export interface RunnerSessions {
  /** Le `cwd` d'une session, celui à repasser à la reprise (LESSONS) ; `null` si elle n'existe pas. */
  sessionCwd(sessionId: string): Promise<string | null>
  /** Relit le registre, puis dit qui tient la session en ce moment (absent : personne). */
  liveState(sessionId: string): Promise<LiveState | undefined>
  /** Uuid du dernier message du fil dans le JSONL ; `null` si la session n'a aucun message. */
  lastMessageUuid(sessionId: string): Promise<string | null>
  /** Où couper la session pour la garder jusque juste avant `atUuid` (`null` : en entier), ou pourquoi c'est impossible. */
  branchPoint(sessionId: string, atUuid: string | null): Promise<BranchPointResult>
  /** Note que `fork` descend de `source` ; un échec d'écriture est journalisé, jamais levé. */
  linkFork(fork: string, source: string): void
  /** `/clear` : `next` prend la place de `previous` dans l'arbre des forks (mêmes garanties). */
  replaceInForks(previous: string, next: string): void
  /** Résumé d'une session déjà indexée (son titre) ; `undefined` sinon. */
  summary(sessionId: string): { title: string } | undefined
  renameSession(sessionId: string, title: string): Promise<void>
  setSessionArchived(sessionId: string, archived: boolean): Promise<void>
  /** Chaque relecture d'une conversation, changée ou non (SessionService `conversationRead`). */
  on(event: 'conversationRead', listener: (conversation: Conversation) => void): unknown
  /** Les changements de la liste, dont l'état vivant (`live`) venu du registre. */
  on(event: 'sessionsUpdated', listener: (update: SessionsUpdate) => void): unknown
}

export interface RunnerServiceOptions {
  sessions: RunnerSessions
  /** CLI du terminal de Noah (absent du disque : CLI embarqué du SDK). */
  cliPath?: string
  /** Cherche à nouveau le CLI avant de démarrer un processus ; `null` : introuvable, l'envoi est refusé. */
  locateCli?: () => Promise<string | null>
  homeDir: string
  /** Le SDK (chargé paresseusement dans l'app ; un double dans les tests). */
  loadSdk: () => Promise<CatalogSdk>
  /** Environnement de base du CLI (défaut : celui du processus). */
  baseEnv?: NodeJS.ProcessEnv
  /** Inactivité avant de rendre la session au terminal (défaut : 10 min). */
  idleCloseMs?: number
  /** Intervalle minimal entre deux envois pendant le streaming (défaut : 50 ms). */
  emitIntervalMs?: number
  catalogTtlMs?: number
  probeTimeoutMs?: number
  newUuid?: () => string
  /** Le dossier est-il approuvé (hooks et MCP du projet) ? Absent : aucun dossier ne l'est. */
  isTrusted?: (cwd: string) => Promise<boolean>
  /** Une nouvelle session peut-elle démarrer dans ce dossier ? (choisi dans le sélecteur, ou déjà connu). Absent : oui. */
  canStartIn?: (cwd: string) => Promise<boolean>
  /** Exécute une commande `!` (défaut : le shell de l'utilisateur, `src/main/shell.ts`). */
  shell?: ShellFn
}

const NO_BRANCH = 'Claude Code s’est arrêté avant de créer la branche.'

/** Le branchement demandé à `startRun` : la coupe, le titre, et ce qu'il devient. */
interface ForkStart {
  point: BranchPoint
  title: string | undefined
  adopted: (id: string) => void
  failed: (run: Run) => void
}

type Events = { runUpdated: [state: RunState] }

const isDirectory = async (path: string) => (await stat(path).catch(() => null))?.isDirectory() === true

export class RunnerService extends EventEmitter<Events> {
  private readonly options: RunnerServiceOptions
  private readonly runs = new Map<string, Run>()
  private readonly starting = new Map<string, Promise<Run>>()
  private readonly catalogs = new Map<
    string,
    { at: number; trusted: boolean; catalog: Promise<ComposerCatalog> }
  >()
  /** Derniers modèles connus : repli du catalogue si la sonde échoue. */
  private lastModels: InitInfo['models'] = []
  /** Questions à côté en cours, par `askId` (annulation). */
  private readonly asides = new Map<string, AbortController>()

  constructor(options: RunnerServiceOptions) {
    super()
    this.options = options
    // La conversation relue (JSONL) contient-elle déjà le direct ? On l'élague. Toute relecture
    // compte : l'ouverture par la fenêtre ne pousse rien, et le JSONL peut précéder le direct.
    options.sessions.on('conversationRead', (conversation) =>
      this.runs.get(conversation.sessionId)?.applyConversation(conversation.items),
    )
    // Le terminal (ou un autre programme) reprend une session que notre processus tient au repos :
    // on la lui laisse. Notre processus garderait sinon un historique périmé (deux écrivains, H6).
    options.sessions.on('sessionsUpdated', ({ upserted }) => {
      for (const session of upserted) {
        const run = this.runs.get(session.id)
        if (run?.quiet && session.live && session.live.holder !== 'wally') run.close()
      }
    })
  }

  private get env() {
    return runnerEnv(this.options.baseEnv ?? process.env)
  }

  /** Le CLI de Noah s'il est là, sinon rien : le SDK prend alors son CLI embarqué. */
  private get cliPath(): { cliPath?: string } {
    const path = this.options.cliPath
    return path && existsSync(path) ? { cliPath: path } : {}
  }

  /**
   * La confiance d'un dossier a changé : les processus au repos qui y travaillent sont fermés, le prochain
   * envoi les relance sous le bon régime (hooks et MCP du projet chargés ou non).
   */
  async folderTrustChanged(): Promise<void> {
    for (const run of this.runs.values())
      if (run.quiet && run.trusted !== (await this.trusted(run.cwd))) run.close()
  }

  /** Claude Code vient d'être connecté : les processus au repos et le catalogue datent d'avant. */
  credentialsChanged(): void {
    this.catalogs.clear()
    for (const run of this.runs.values()) if (run.quiet) run.close()
  }

  getRuns(): RunState[] {
    return [...this.runs.values()].map((run) => run.state())
  }

  // ─── Envoi ────────────────────────────────────────────────────────────────

  async sendPrompt(request: SendRequest): Promise<void> {
    if (!request.text.trim() && request.attachments.length === 0) throw new Error('Le message est vide.')
    if (request.shell) return this.sendShell(request)
    const run = await this.runFor(request)
    const prompt = buildPrompt(request, (this.options.newUuid ?? randomUUID)())
    if (request.steer) run.steer(prompt)
    else run.send(prompt)
  }

  /**
   * « Modifier » un message ou « Repartir » d'une réponse : un nouveau processus reprend la session source en
   * `forkSession`, coupée avant `atUuid` (ou entière), et reçoit le texte. La source n'est jamais écrite : pas de verrou terminal (lecture
   * seule), mais refusée si SON run a un tour en cours. Le run du fork n'est connu qu'à `system/init` : la
   * promesse rend alors l'id du fork (aucun état n'est émis avant, et `replaces` reste réservé à `/clear`).
   * Le lien de parenté est noté à ce moment-là. Tout refus (coupe impossible, refus du CLI) est un rejet.
   */
  async branchAndSend(request: BranchRequest): Promise<string> {
    if (!request.text.trim() && request.attachments.length === 0) throw new Error('Le message est vide.')
    const source = this.runs.get(request.sessionId)
    if ((source && !source.closing && !source.quiet) || this.starting.has(request.sessionId))
      throw new Error('Cette session travaille encore : attends la fin du tour ou arrête-le.')
    const found = await this.options.sessions.branchPoint(request.sessionId, request.atUuid)
    if (!found.ok) throw new Error(found.message)
    const prompt = buildPrompt(request, (this.options.newUuid ?? randomUUID)())
    return new Promise<string>((resolve, reject) => {
      this.startRun(
        { sessionId: request.sessionId, text: request.text, attachments: [], settings: request.settings },
        {
          point: found.point,
          title: forkTitle(prompt.pending.text),
          adopted: (id) => {
            this.options.sessions.linkFork(id, request.sessionId)
            resolve(id)
          },
          failed: (run) => reject(new Error(run.state().error ?? NO_BRANCH)),
        },
      )
        .then((run) => run.send(prompt))
        .catch(reject)
    })
  }

  /**
   * Mode shell : `request.text` est la commande (sans le `!`). Hors tour seulement ; sur une session tenue
   * par le terminal, `runFor` refuse comme pour un prompt. Sans run vivant, un processus démarre (aucun appel à l'API).
   */
  private async sendShell(request: SendRequest): Promise<void> {
    const command = request.text.trim()
    if (!command) throw new Error('La commande est vide.')
    if (request.attachments.length > 0 || request.steer)
      throw new Error('Le mode shell n’accepte ni pièce jointe ni steer.')
    const run = await this.runFor(request)
    const newUuid = this.options.newUuid ?? randomUUID
    const exec =
      this.options.shell ??
      ((c, o) => runShellCommand(c, { cwd: o.cwd, ...(o.signal ? { signal: o.signal } : {}) }))
    await run.shell(command, [newUuid(), newUuid()], exec)
  }

  /** Le run de la session : celui qui vit, celui qui démarre, ou un nouveau. */
  private async runFor(request: SendRequest): Promise<Run> {
    const live = this.runs.get(request.sessionId)
    if (live && !live.closing) {
      const trustChanged = live.trusted !== (await this.trusted(live.cwd))
      if (!trustChanged && (!live.quiet || (await this.upToDate(live, request.sessionId)))) return live
      if (trustChanged && !live.quiet) return live // un tour en cours finit sous son régime ; le prochain repartira
      // Quelqu'un a écrit dans la session depuis notre dernier tour (reprise au terminal) : un
      // nouveau processus la reprend avec tout son historique. `startRun` attend la fin de l'ancien.
      live.close()
    }
    let starting = this.starting.get(request.sessionId)
    if (!starting) {
      starting = this.startRun(request).finally(() => this.starting.delete(request.sessionId))
      this.starting.set(request.sessionId, starting)
    }
    return starting
  }

  private async trusted(cwd: string): Promise<boolean> {
    return (await this.options.isTrusted?.(cwd).catch(() => false)) ?? false
  }

  /** Notre processus au repos connaît-il encore toute la session ? */
  private async upToDate(run: Run, sessionId: string): Promise<boolean> {
    const holder = (await this.options.sessions.liveState(sessionId))?.holder
    if (holder === 'terminal' || holder === 'other') return false
    const last = await this.options.sessions.lastMessageUuid(sessionId).catch(() => null)
    return last === null || run.knows(last)
  }

  /** `fork` : branchement de `request.sessionId` (lue seulement) ; le run n'est pas enregistré sous son id. */
  private async startRun(request: SendRequest, fork?: ForkStart): Promise<Run> {
    const { sessionId } = request
    // Un processus de cette session finit de s'arrêter (inactivité) : jamais deux écrivains.
    // (Un fork n'écrit pas la source : un processus au repos peut rester.)
    if (!fork) await this.runs.get(sessionId)?.done
    const known = await this.options.sessions.sessionCwd(sessionId)
    let cwd: string
    if (known) {
      // Une reprise travaille TOUJOURS dans le dossier de la session, jamais celui de la fenêtre.
      cwd = known
      if (!(await isDirectory(cwd))) throw new Error(`Le dossier de cette session n’existe plus : ${cwd}`)
      const live = fork ? undefined : await this.options.sessions.liveState(sessionId)
      if (live?.holder === 'terminal')
        throw new Error(
          'Cette session est en cours dans le terminal : continue-la là-bas, ou quitte-la au terminal pour la reprendre ici.',
        )
      if (live?.holder === 'other')
        throw new Error(
          'Cette session est en cours dans un autre programme : réessaie quand elle sera terminée.',
        )
    } else {
      if (!request.newSession) throw new Error('Cette session n’existe plus.')
      if (!request.cwd) throw new Error('Choisis le dossier de la nouvelle session.')
      cwd = request.cwd
      if (!(await isDirectory(cwd))) throw new Error(`Ce dossier n’existe pas : ${cwd}`)
      if (this.options.canStartIn && !(await this.options.canStartIn(cwd)))
        throw new Error('Choisis le dossier de la nouvelle session avec le sélecteur.')
    }
    if (this.options.locateCli && !(await this.options.locateCli()))
      throw new Error('Claude Code est introuvable sur ce Mac : installe-le, puis réessaie.')
    const sdk = await this.options.loadSdk()
    const trusted = await this.trusted(cwd)
    const mode: PermissionModeChoice =
      request.settings.mode ?? (await readDefaults(sdk, cwd, trusted)).mode ?? 'default'
    // Une nouvelle session : dès que son JSONL existe, la liste doit la connaître, sans attendre
    // la surveillance des dossiers (absente si `projects` n'existait pas encore). `sessionCwd`
    // la cherche sur le disque et la pousse à la fenêtre.
    let announced = known !== null
    let looking = false
    const announce = () => {
      if (announced || looking) return
      looking = true
      this.options.sessions
        .sessionCwd(run.sessionId)
        .then((found) => {
          if (found) announced = true
        })
        .catch(() => {})
        .finally(() => {
          looking = false
        })
    }
    // Un fork se tait et ne remplace rien tant qu'il n'a pas son id ; ensuite c'est un run ordinaire (`/clear` compris).
    let forking = fork !== undefined
    const run = new Run({
      sessionId,
      cwd,
      resume: known !== null,
      ...(fork ? { fork: { ...fork.point, ...(fork.title ? { title: fork.title } : {}) } } : {}),
      settings: { ...request.settings, mode },
      query: sdk.query,
      ...this.cliPath,
      env: this.env,
      trusted,
      homeDir: this.options.homeDir,
      idleCloseMs: this.options.idleCloseMs ?? 10 * 60_000,
      emitIntervalMs: this.options.emitIntervalMs ?? 50,
      onState: (state) => {
        // Fork : avant `system/init`, ce run porte encore l'id de la source, qui ne le concerne pas.
        if (forking) return
        this.emit('runUpdated', state)
        if (state.phase !== 'starting') announce()
      },
      onSessionChanged: (previous) => {
        if (this.runs.get(previous) === run) this.runs.delete(previous)
        this.runs.set(run.sessionId, run)
        announced = false // le JSONL de la nouvelle session : la liste doit la connaître
        // `/clear` : la nouvelle session remplace l'ancienne dans la liste. Un fork, lui, s'y ajoute.
        if (forking) {
          forking = false
          fork?.adopted(run.sessionId)
        } else void this.carryOver(previous, run.sessionId)
      },
      onClosed: () => {
        if (this.runs.get(run.sessionId) === run) this.runs.delete(run.sessionId)
        if (forking) fork?.failed(run)
      },
    })
    if (!fork) this.runs.set(sessionId, run)
    return run
  }

  /**
   * `/clear` : la nouvelle session prend la place de l'ancienne dans la liste (même titre) et dans l'arbre
   * des forks ; l'ancienne part aux archives, intacte. Sans effet bloquant : si le titre ou l'archivage
   * échoue, les deux sessions restent dans la liste.
   */
  private async carryOver(previous: string, next: string): Promise<void> {
    try {
      const title = this.options.sessions.summary(previous)?.title
      // Le JSONL de la nouvelle session n'existe peut-être pas encore : on l'attend un peu.
      for (let attempt = 0; attempt < 20; attempt++) {
        if (await this.options.sessions.sessionCwd(next)) {
          this.options.sessions.replaceInForks(previous, next)
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
      if (title) await this.options.sessions.renameSession(next, title)
      await this.options.sessions.setSessionArchived(previous, true)
    } catch (e) {
      console.warn('[runner] /clear : le titre n’a pas pu passer à la nouvelle session :', e)
    }
  }

  // ─── Pendant un run ───────────────────────────────────────────────────────

  private liveRun(sessionId: string): Run {
    const run = this.runs.get(sessionId)
    if (!run || run.closing) throw new Error('Cette session n’est plus pilotée par Wally.')
    return run
  }

  async stopRun(sessionId: string): Promise<void> {
    await this.runs.get(sessionId)?.stop()
  }

  /** Arrête une tâche (agent ou Bash) du run ; sans effet s'il n'y a pas de run ou si elle est finie. */
  async stopTask(sessionId: string, taskId: string): Promise<void> {
    await this.runs.get(sessionId)?.stopTask(taskId)
  }

  /** Le tour (s'il tourne) puis chaque tâche en cours ; sans effet sans run. */
  async stopAllTasks(sessionId: string): Promise<void> {
    await this.runs.get(sessionId)?.stopAll()
  }

  async answerRequest(sessionId: string, requestId: string, answer: RequestAnswer): Promise<void> {
    this.liveRun(sessionId).answer(requestId, answer)
  }

  async removeQueued(sessionId: string, queuedId: string): Promise<void> {
    this.runs.get(sessionId)?.removeQueued(queuedId)
  }

  /** Sans run vivant, rien à faire : la fenêtre garde le choix pour le prochain envoi. */
  async updateRunSettings(sessionId: string, settings: RunSettings): Promise<void> {
    const run = this.runs.get(sessionId)
    if (run && !run.closing) await run.updateSettings(settings)
  }

  /** En quittant l'app : chaque CLI s'arrête proprement (le SDK envoie SIGTERM, jamais SIGKILL de notre part). */
  closeAll(): void {
    for (const aside of this.asides.values()) aside.abort()
    for (const run of this.runs.values()) run.close()
  }

  // ─── Questions à côté (/btw) ──────────────────────────────────────────────

  /**
   * Répond à une question sans rien écrire dans la conversation. Run vivant : dessus ; sinon un CLI jetable.
   * Refusée sur une session tenue par le terminal ou un autre programme (comme un envoi).
   */
  async askAside(request: AsideRequest): Promise<AsideAnswer> {
    const question = request.question.trim()
    if (!question) throw new Error('La question est vide.')
    if (question.length > MAX_ASIDE_QUESTION) throw new Error('La question est trop longue.')
    const controller = new AbortController()
    this.asides.get(request.askId)?.abort()
    this.asides.set(request.askId, controller)
    try {
      const run = this.runs.get(request.sessionId)
      if (run && !run.closing) return await askOnRun(run, question, controller.signal)
      await run?.done // un processus qui finit de s'arrêter écrit encore : jamais deux CLI en même temps
      const cwd = await this.options.sessions.sessionCwd(request.sessionId)
      if (!cwd) throw new Error('Cette session n’existe plus.')
      if (!(await isDirectory(cwd))) throw new Error(`Le dossier de cette session n’existe plus : ${cwd}`)
      const holder = (await this.options.sessions.liveState(request.sessionId))?.holder
      if (holder === 'terminal')
        throw new Error('Cette session est en cours dans le terminal : pose ta question là-bas.')
      if (holder === 'other')
        throw new Error(
          'Cette session est en cours dans un autre programme : réessaie quand elle sera terminée.',
        )
      const sdk = await this.options.loadSdk()
      return await askEphemeral(
        sdk.query,
        {
          sessionId: request.sessionId,
          cwd,
          ...this.cliPath,
          env: this.env,
          trusted: await this.trusted(cwd),
        },
        question,
        controller.signal,
      )
    } finally {
      if (this.asides.get(request.askId) === controller) this.asides.delete(request.askId)
    }
  }

  /** Ferme le panneau : la question en cours est annulée (sans effet si elle est finie). */
  async cancelAside(askId: string): Promise<void> {
    this.asides.get(askId)?.abort()
  }

  // ─── Catalogue de la barre de prompt ──────────────────────────────────────

  async getComposerCatalog(cwd: string): Promise<ComposerCatalog> {
    const ttl = this.options.catalogTtlMs ?? 10 * 60_000
    const trusted = await this.trusted(cwd)
    const live = [...this.runs.values()].find((r) => r.cwd === cwd && !r.closing && r.trusted === trusted)
    if (live) {
      try {
        const sdk = await this.options.loadSdk()
        const [init, defaults] = await Promise.all([
          live.query.initializationResult(),
          readDefaults(sdk, cwd, trusted),
        ])
        this.lastModels = init.models
        const catalog = toCatalog(cwd, init, defaults)
        this.catalogs.set(cwd, { at: Date.now(), trusted, catalog: Promise.resolve(catalog) })
        return catalog
      } catch {
        // Run en train de s'arrêter : la sonde ou le cache prennent le relais.
      }
    }
    const cached = this.catalogs.get(cwd)
    if (cached && cached.trusted === trusted && Date.now() - cached.at < ttl) return cached.catalog
    const catalog = this.probeCatalog(cwd, trusted)
    this.catalogs.set(cwd, { at: Date.now(), trusted, catalog })
    return catalog
  }

  private async probeCatalog(cwd: string, trusted: boolean): Promise<ComposerCatalog> {
    const sdk = await this.options.loadSdk()
    const defaults = readDefaults(sdk, cwd, trusted)
    try {
      const init = await probeInit(sdk.query, {
        cwd,
        ...this.cliPath,
        env: this.env,
        trusted,
        timeoutMs: this.options.probeTimeoutMs ?? 20_000,
      })
      this.lastModels = init.models
      return toCatalog(cwd, init, await defaults)
    } catch (e) {
      // Sonde impossible : pas de cache (on réessaiera), les derniers modèles connus, aucune commande.
      this.catalogs.delete(cwd)
      console.warn('[runner] catalogue indisponible :', e instanceof Error ? e.message : e)
      return toCatalog(cwd, { models: this.lastModels, commands: [] }, await defaults)
    }
  }
}
