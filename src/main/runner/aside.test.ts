import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import type { Query } from '@anthropic-ai/claude-agent-sdk'
import type { LiveState } from '@shared/model'
import { describe, expect, it } from 'vitest'
import { asideRequestArg } from './args'
import { askEphemeral } from './aside'
import type { BranchPointResult } from './branch'
import { RunnerService, type RunnerSessions } from './service'

const UUID = '11111111-1111-4111-8111-111111111111'

interface Ask {
  question: string
  signal?: AbortSignal
}

/**
 * `query` factice fidèle à la séquence réelle (spike Q1) : le flux doit être lu, `initializationResult()`
 * précède la question, `close()` ferme le flux et fait échouer toute question en attente
 * (« Query closed before response received »).
 */
function fakeQuery(answer: (ask: Ask) => Promise<unknown> | unknown = () => ({ response: 'PAPAYE' })) {
  const calls = { options: undefined as Record<string, unknown> | undefined, asks: [] as Ask[], closed: 0 }
  let closed = false
  const pendingRejects: ((e: Error) => void)[] = []
  const query = (config: { options?: Record<string, unknown> }) => {
    calls.options = config.options
    return {
      initializationResult: async () => ({ models: [], commands: [] }),
      askSideQuestion: (question: string, options?: { signal?: AbortSignal }) =>
        new Promise((resolve, reject) => {
          const ask = { question, ...(options?.signal ? { signal: options.signal } : {}) }
          calls.asks.push(ask)
          if (closed) return reject(new Error('Query closed before response received'))
          pendingRejects.push(reject)
          Promise.resolve(answer(ask)).then(resolve, reject)
        }),
      close: () => {
        calls.closed++
        closed = true
        for (const r of pendingRejects.splice(0)) r(new Error('Query closed before response received'))
      },
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          while (!closed) await new Promise((r) => setTimeout(r, 5))
          return { value: undefined, done: true as const }
        },
      }),
    } as unknown as Query
  }
  return { query, calls }
}

const options = { sessionId: UUID, cwd: tmpdir(), env: {}, trusted: true }

describe('askEphemeral (sans run vivant)', () => {
  it('répond, avec la recette de la sonde, puis ferme le CLI', async () => {
    const fake = fakeQuery()
    const out = await askEphemeral(fake.query as never, options, 'Quel mot ?', new AbortController().signal)
    expect(out).toEqual({ text: 'PAPAYE' })
    expect(fake.calls.options).toMatchObject({
      resume: UUID,
      persistSession: false,
      strictMcpConfig: true,
      settings: { disableAllHooks: true },
    })
    expect(fake.calls.asks.map((a) => a.question)).toEqual(['Quel mot ?'])
    expect(fake.calls.closed).toBeGreaterThanOrEqual(1)
  })

  it('dossier non approuvé : seulement les réglages de l’utilisateur', async () => {
    const fake = fakeQuery()
    await askEphemeral(fake.query as never, { ...options, trusted: false }, 'q', new AbortController().signal)
    expect(fake.calls.options?.settingSources).toEqual(['user'])
  })

  it('réponse vide, null ou absente : text null', async () => {
    for (const reply of [{ response: null }, { response: '  ' }, null, undefined]) {
      const fake = fakeQuery(() => reply)
      const out = await askEphemeral(fake.query as never, options, 'q', new AbortController().signal)
      expect(out).toEqual({ text: null })
    }
  })

  it('annulation pendant l’attente : text null, CLI fermé, pas d’erreur', async () => {
    const fake = fakeQuery(() => new Promise(() => {}))
    const controller = new AbortController()
    const pending = askEphemeral(fake.query as never, options, 'q', controller.signal)
    await new Promise((r) => setTimeout(r, 30))
    controller.abort()
    await expect(pending).resolves.toEqual({ text: null })
    expect(fake.calls.closed).toBeGreaterThanOrEqual(1)
  })

  it('annulée avant le démarrage : aucun CLI lancé', async () => {
    const fake = fakeQuery()
    const c = new AbortController()
    c.abort()
    await expect(askEphemeral(fake.query as never, options, 'q', c.signal)).resolves.toEqual({ text: null })
    expect(fake.calls.options).toBeUndefined()
  })

  it('une erreur du CLI remonte', async () => {
    const fake = fakeQuery(() => Promise.reject(new Error('boum')))
    await expect(
      askEphemeral(fake.query as never, options, 'q', new AbortController().signal),
    ).rejects.toThrow('boum')
    expect(fake.calls.closed).toBeGreaterThanOrEqual(1)
  })

  it('version de Claude sans askSideQuestion : message clair', async () => {
    const query = () =>
      ({
        initializationResult: async () => ({}),
        close: () => {},
        [Symbol.asyncIterator]: () => ({ next: async () => ({ value: undefined, done: true as const }) }),
      }) as unknown as Query
    await expect(askEphemeral(query as never, options, 'q', new AbortController().signal)).rejects.toThrow(
      /ne sait pas répondre/,
    )
  })
})

class Sessions extends EventEmitter implements RunnerSessions {
  cwd: string | null = tmpdir()
  live: LiveState | undefined
  async sessionCwd() {
    return this.cwd
  }
  async liveState() {
    return this.live
  }
  async lastMessageUuid() {
    return null
  }
  async branchPoint(): Promise<BranchPointResult> {
    return { ok: false, reason: 'unknown', message: 'non utilisé' }
  }
  linkFork() {}
  replaceInForks() {}
  summary() {
    return undefined
  }
  async renameSession() {}
  async setSessionArchived() {}
}

function service(query: ReturnType<typeof fakeQuery>['query'], sessions = new Sessions()) {
  const runner = new RunnerService({
    sessions,
    homeDir: tmpdir(),
    baseEnv: { PATH: '/usr/bin' },
    loadSdk: async () => ({ query }) as never,
  })
  return { runner, sessions }
}

describe('RunnerService.askAside', () => {
  const req = { askId: 'a1', sessionId: UUID, question: ' Quel mot ? ' }

  it('sans run vivant : CLI jetable, question nettoyée', async () => {
    const fake = fakeQuery()
    const { runner } = service(fake.query)
    await expect(runner.askAside(req)).resolves.toEqual({ text: 'PAPAYE' })
    expect(fake.calls.asks[0]?.question).toBe('Quel mot ?')
    expect(runner.getRuns()).toEqual([])
  })

  it('refuse une session tenue par le terminal ou un autre programme, sans lancer de CLI', async () => {
    for (const holder of ['terminal', 'other'] as const) {
      const fake = fakeQuery()
      const { runner, sessions } = service(fake.query)
      sessions.live = { holder } as LiveState
      await expect(runner.askAside(req)).rejects.toThrow(/terminal|autre programme/)
      expect(fake.calls.asks).toEqual([])
    }
  })

  it('session inconnue, question vide ou trop longue : refusées', async () => {
    const { runner, sessions } = service(fakeQuery().query)
    await expect(runner.askAside({ ...req, question: '   ' })).rejects.toThrow(/vide/)
    await expect(runner.askAside({ ...req, question: 'x'.repeat(8_001) })).rejects.toThrow(/longue/)
    sessions.cwd = null
    await expect(runner.askAside(req)).rejects.toThrow(/n’existe plus/)
  })

  it('cancelAside annule la question en cours', async () => {
    const fake = fakeQuery(() => new Promise(() => {}))
    const { runner } = service(fake.query)
    const pending = runner.askAside(req)
    await new Promise((r) => setTimeout(r, 30))
    await runner.cancelAside('a1')
    await expect(pending).resolves.toEqual({ text: null })
  })
})

describe('asideRequestArg', () => {
  it('garde les champs connus et refuse le reste', () => {
    expect(asideRequestArg({ askId: 'a', sessionId: UUID, question: 'q', extra: 1 })).toEqual({
      askId: 'a',
      sessionId: UUID,
      question: 'q',
    })
    for (const bad of [
      null,
      { askId: '', sessionId: UUID, question: 'q' },
      { askId: 'a', sessionId: 'x', question: 'q' },
      { askId: 'a', sessionId: UUID, question: 3 },
    ])
      expect(() => asideRequestArg(bad)).toThrow()
  })
})
