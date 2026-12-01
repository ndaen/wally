/**
 * POUR LES TESTS : double de `query()` qui REJOUE une séquence réelle enregistrée
 * (`tests/fixtures/runner/*.json`, produites par `spikes/p4-runner/record.mjs` puis `reduce.mjs`).
 *
 * LESSONS : un double qui ne reproduit pas l'ordre réel donne des verts menteurs. Celui-ci rejoue
 * les étapes dans l'ordre exact de l'enregistrement et s'y synchronise :
 * - `input` : attend que le runner envoie un prompt (son `uuid` remplace celui de l'enregistrement
 *   dans les messages suivants) ;
 * - `permission` : appelle le vrai `canUseTool` du runner ; `answer` attend sa réponse et lève si
 *   elle n'est pas de la même nature que celle enregistrée (la suite n'aurait plus de sens) ;
 * - `call interrupt` / `call stopTask` : attend que le runner appelle `interrupt()` / `stopTask(id)`
 *   (l'identifiant doit être celui enregistré) ; `signal-aborted` annule le
 *   signal de la demande, comme le SDK ;
 * - `close()` : plus rien n'arrive (comme le vrai, spike H5).
 * Une session ou un dossier différents de l'enregistrement lèvent aussi.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type {
  Options,
  PermissionResult,
  Query,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import type { QueryFn } from './run'

export type FixtureStep =
  | { t: 'input'; uuid: string; text: string; images: number }
  | { t: 'msg'; m: Record<string, unknown> }
  | { t: 'permission'; toolName: string; input: Record<string, unknown>; options: Record<string, unknown> }
  | { t: 'answer'; toolUseID: string; answer: PermissionResult }
  | { t: 'signal-aborted'; toolUseID: string }
  | { t: 'call'; name: string; args: unknown[]; result?: unknown; error?: string }
  | { t: 'end'; error?: string }

export interface Fixture {
  scenario: string
  sessionId: string
  /** Le dossier du projet tel qu'écrit dans la fixture (`/tmp/wally-projet`). */
  cwd: string
  steps: FixtureStep[]
}

const FIXTURES = fileURLToPath(new URL('../../../tests/fixtures/runner/', import.meta.url))

export function loadFixture(name: string): Fixture {
  return JSON.parse(readFileSync(`${FIXTURES}${name}.json`, 'utf8')) as Fixture
}

/** Ce que le runner a fait du double : à vérifier dans les tests. */
export interface ReplayRecord {
  options: Options[]
  calls: { name: string; args: unknown[] }[]
  sent: SDKUserMessage[]
  answers: { toolUseID: string; result: PermissionResult }[]
  /** Écarts avec l'enregistrement : un test doit finir avec une liste vide. */
  failures: string[]
}

const CLOSED = Symbol('closed')

class ReplayQuery {
  private closed = false
  private release: () => void = () => {}
  private readonly closedSignal = new Promise<typeof CLOSED>((resolve) => {
    this.release = () => resolve(CLOSED)
  })
  private readonly waiters: { name: string; resolve: (args: unknown[]) => void }[] = []
  private readonly unconsumed = new Map<string, unknown[][]>()
  private readonly used = new Map<string, number>()
  private readonly iterator: AsyncGenerator<SDKMessage, void>

  constructor(
    private readonly fixture: Fixture,
    private readonly prompt: AsyncIterable<SDKUserMessage>,
    private readonly options: Options,
    private readonly record: ReplayRecord,
    private readonly rewrite: (json: string) => string,
  ) {
    this.iterator = this.play()
  }

  // ─── Itération ────────────────────────────────────────────────────────────

  [Symbol.asyncIterator]() {
    return this
  }
  next() {
    return this.iterator.next()
  }
  return() {
    this.close()
    return this.iterator.return()
  }
  throw(e: unknown) {
    return this.iterator.throw(e)
  }

  private race<T>(promise: Promise<T>): Promise<T | typeof CLOSED> {
    return Promise.race([promise, this.closedSignal])
  }

  private async *play(): AsyncGenerator<SDKMessage, void> {
    const input = this.prompt[Symbol.asyncIterator]()
    const uuids = new Map<string, string>()
    const pending = new Map<string, Promise<PermissionResult | null>>()
    const controllers = new Map<string, AbortController>()
    const substitute = (m: unknown): SDKMessage => {
      let json = this.rewrite(JSON.stringify(m))
      for (const [recorded, actual] of uuids) json = json.split(recorded).join(actual)
      return JSON.parse(json) as SDKMessage
    }
    for (const step of this.fixture.steps) {
      if (this.closed) return
      switch (step.t) {
        case 'msg':
          yield substitute(step.m)
          break
        case 'input': {
          const next = await this.race(input.next())
          if (next === CLOSED || next.done) return
          this.record.sent.push(next.value)
          if (next.value.uuid) uuids.set(step.uuid, next.value.uuid)
          break
        }
        case 'permission': {
          const id = String(step.options.toolUseID)
          const controller = new AbortController()
          controllers.set(id, controller)
          const canUseTool = this.options.canUseTool
          if (!canUseTool) {
            this.record.failures.push('canUseTool absent')
            return
          }
          const input = JSON.parse(this.rewrite(JSON.stringify(step.input))) as Record<string, unknown>
          const options = JSON.parse(this.rewrite(JSON.stringify(step.options)))
          pending.set(
            id,
            Promise.resolve(canUseTool(step.toolName, input, { ...options, signal: controller.signal })),
          )
          break
        }
        case 'answer': {
          // Demande annulée (Stop) : la réponse tardive n'est jamais attendue par le SDK.
          if (controllers.get(step.toolUseID)?.signal.aborted) break
          const promise = pending.get(step.toolUseID)
          if (!promise) break
          const result = await this.race(promise)
          if (result === CLOSED) return
          if (!result) {
            this.record.failures.push(`canUseTool a rendu null pour ${step.toolUseID}`)
            return
          }
          this.record.answers.push({ toolUseID: step.toolUseID, result })
          const expected = step.answer
          const sameKind =
            result.behavior === expected.behavior &&
            (result.behavior !== 'deny' ||
              Boolean(result.interrupt) === Boolean(expected.behavior === 'deny' && expected.interrupt))
          if (!sameKind) {
            this.record.failures.push(
              `réponse ${JSON.stringify(result)} ; la séquence a été enregistrée avec ${JSON.stringify(expected)}`,
            )
            return
          }
          break
        }
        case 'signal-aborted':
          controllers.get(step.toolUseID)?.abort()
          break
        case 'call':
          if (step.name === 'interrupt') {
            if ((await this.race(this.waitCall('interrupt'))) === CLOSED) return
          } else if (step.name === 'stopTask') {
            const args = await this.race(this.waitCall('stopTask'))
            if (args === CLOSED) return
            if (args[0] !== step.args[0])
              this.record.failures.push(
                `stopTask(${String(args[0])}) ; la séquence a été enregistrée avec stopTask(${String(step.args[0])})`,
              )
          } else if (step.name === 'close') {
            await this.closedSignal
            return
          }
          break
        case 'end':
          if (step.error) throw new Error(step.error)
          return
      }
    }
  }

  // ─── Appels de contrôle ───────────────────────────────────────────────────

  private waitCall(name: string): Promise<unknown[]> {
    const ready = this.unconsumed.get(name)?.shift()
    if (ready) return Promise.resolve(ready)
    return new Promise((resolve) => this.waiters.push({ name, resolve }))
  }

  private called(name: string, args: unknown[]): unknown {
    this.record.calls.push({ name, args })
    const waiter = this.waiters.findIndex((w) => w.name === name)
    if (waiter >= 0) this.waiters.splice(waiter, 1)[0]?.resolve(args)
    else this.unconsumed.set(name, [...(this.unconsumed.get(name) ?? []), args])
    // Le résultat enregistré pour ce nom d'appel (le suivant non utilisé, sinon le dernier).
    const recorded = this.fixture.steps.filter(
      (s): s is Extract<FixtureStep, { t: 'call' }> => s.t === 'call' && s.name === name && 'result' in s,
    )
    const index = this.used.get(name) ?? 0
    this.used.set(name, index + 1)
    const step = recorded[Math.min(index, recorded.length - 1)]
    return step ? JSON.parse(this.rewrite(JSON.stringify(step.result))) : undefined
  }

  async interrupt() {
    if (this.closed) throw new Error('Query closed')
    return (this.called('interrupt', []) as { still_queued: string[] } | undefined) ?? { still_queued: [] }
  }
  async stopTask(taskId: string) {
    if (this.closed) throw new Error('Query closed')
    this.called('stopTask', [taskId])
  }
  async initializationResult() {
    return this.called('initializationResult', [])
  }
  async getContextUsage(opts?: unknown) {
    return this.called('getContextUsage', [opts])
  }
  async setModel(model?: string) {
    this.called('setModel', [model])
  }
  async applyFlagSettings(settings: unknown) {
    this.called('applyFlagSettings', [settings])
  }
  async setPermissionMode(mode: string) {
    this.called('setPermissionMode', [mode])
    return { mode }
  }
  close() {
    if (this.closed) return
    this.closed = true
    this.record.calls.push({ name: 'close', args: [] })
    this.release()
  }
}

/**
 * Un `query()` de remplacement qui rejoue `fixture`. `cwd` : le vrai dossier du test, mis à la place
 * de celui de la fixture dans tout ce qui est rejoué.
 */
export function replay(fixture: Fixture, cwd: string): { query: QueryFn; record: ReplayRecord } {
  const record: ReplayRecord = { options: [], calls: [], sent: [], answers: [], failures: [] }
  const rewrite = (json: string) => json.split(fixture.cwd).join(cwd)
  const query: QueryFn = ({ prompt, options = {} }) => {
    record.options.push(options)
    const target = options.resume ?? options.sessionId
    // Le vrai CLI lèverait sur une autre session ; une sonde (sans session) rejoue sa fixture.
    if (target !== undefined && target !== fixture.sessionId)
      record.failures.push(`session ${target} ; la séquence a été enregistrée pour ${fixture.sessionId}`)
    if (options.cwd !== cwd) record.failures.push(`dossier ${options.cwd} ; attendu ${cwd}`)
    return new ReplayQuery(fixture, prompt, options, record, rewrite) as unknown as Query
  }
  return { query, record }
}
