/**
 * `branchAndSend` : options du fork, l'appel rend l'id du fork, source intacte,
 * refus du CLI. Le `query` factice reproduit la séquence réelle du spike (`spikes/edit/RESULTAT.md`) :
 * `init` du fork, ou `result` d'erreur PUIS exception du flux.
 */
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import type { Options, Query, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { LiveState } from '@shared/model'
import type { RunState } from '@shared/runner'
import { describe, expect, it } from 'vitest'
import type { BranchPointResult } from './branch'
import { RunnerService, type RunnerSessions } from './service'

const SOURCE = '11111111-1111-4111-8111-111111111111'
const FORK = '22222222-2222-4222-8222-222222222222'
const PROMPT = '33333333-3333-4333-8333-333333333333'

class Sessions extends EventEmitter implements RunnerSessions {
  point: BranchPointResult = { ok: true, point: { resumeAt: 'parent' } }
  live: LiveState | undefined
  asked: [string, string | null][] = []
  async branchPoint(id: string, at: string | null) {
    this.asked.push([id, at])
    return this.point
  }
  async sessionCwd() {
    return tmpdir()
  }
  async liveState() {
    return this.live
  }
  async lastMessageUuid() {
    return null
  }
  summary() {
    return undefined
  }
  async renameSession() {}
  linked: [string, string][] = []
  linkFork(fork: string, source: string) {
    this.linked.push([fork, source])
  }
  replaced: [string, string][] = []
  replaceInForks(previous: string, next: string) {
    this.replaced.push([previous, next])
  }
  archived: string[] = []
  async setSessionArchived(id: string) {
    this.archived.push(id)
  }
}

type Script = (push: (m: SDKMessage) => void, fail: (e: Error) => void) => void

function fakeQuery(script: Script) {
  const calls: { options?: Options; prompts: unknown[] } = { prompts: [] }
  const query = (params: { prompt: AsyncIterable<unknown>; options?: Options }) => {
    calls.options = params.options
    void (async () => {
      for await (const p of params.prompt) calls.prompts.push(p)
    })()
    const buffer: SDKMessage[] = []
    let wake: (() => void) | null = null
    let error: Error | null = null
    let closed = false
    script(
      (m) => {
        buffer.push(m)
        wake?.()
      },
      (e) => {
        error = e
        wake?.()
      },
    )
    return {
      close: () => {
        closed = true
        wake?.()
      },
      getContextUsage: async () => ({ totalTokens: 0, maxTokens: 1, percentage: 0 }),
      async *[Symbol.asyncIterator]() {
        for (;;) {
          const m = buffer.shift()
          if (m) yield m
          else if (error) throw error
          else if (closed) return
          else await new Promise<void>((r) => (wake = r))
        }
      },
    } as unknown as Query
  }
  return { query, calls }
}

const init = (session_id: string) =>
  ({ type: 'system', subtype: 'init', session_id, permissionMode: 'default' }) as unknown as SDKMessage

function setup(script: Script, sessions = new Sessions()) {
  const { query, calls } = fakeQuery(script)
  const runner = new RunnerService({
    sessions,
    homeDir: tmpdir(),
    baseEnv: { PATH: '/usr/bin' },
    loadSdk: async () => ({ query, resolveSettings: async () => ({ effective: {} }) }) as never,
    emitIntervalMs: 0,
    idleCloseMs: 60_000,
  })
  const states: RunState[] = []
  runner.on('runUpdated', (s) => states.push(s))
  return { runner, sessions, calls, states }
}

const request = { sessionId: SOURCE, atUuid: PROMPT, text: 'édité', attachments: [], settings: {} }
const wait = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 10))
  expect(check()).toBe(true)
}

describe('branchAndSend', () => {
  it('reprend la source en fork coupé au parent, envoie le texte édité et rend le nouvel id', async () => {
    const { runner, sessions, calls, states } = setup((push) => push(init(FORK)))
    expect(await runner.branchAndSend(request)).toBe(FORK)
    expect(sessions.asked).toEqual([[SOURCE, PROMPT]])
    expect(calls.options).toMatchObject({
      resume: SOURCE,
      forkSession: true,
      resumeSessionAt: 'parent',
      title: 'édité',
    })
    // Il refuse dès que plus d'un tour est jeté (spike F1).
    expect(calls.options).not.toHaveProperty('resumeDropsTurn')
    expect(sessions.linked).toEqual([[FORK, SOURCE]])
    await wait(() => calls.prompts.length === 1)
    expect(JSON.stringify(calls.prompts[0])).toContain('édité')
    await wait(() => states.length > 0)
    // Rien sous l'id de la source, `replaces` réservé à `/clear`, le prompt édité suit le fork.
    expect(states.filter((s) => s.sessionId === SOURCE)).toEqual([])
    expect(states.some((s) => s.replaces)).toBe(false)
    expect(states[0]?.sessionId).toBe(FORK)
    expect(states[0]?.pendingPrompt?.text).toBe('édité')
    expect(runner.getRuns().map((r) => r.sessionId)).toEqual([FORK])
    runner.closeAll()
  })

  it('`atUuid: null` : fork complet, sans point de coupe', async () => {
    const sessions = new Sessions()
    sessions.point = { ok: true, point: {} }
    const { runner, calls } = setup((push) => push(init(FORK)), sessions)
    expect(await runner.branchAndSend({ ...request, atUuid: null })).toBe(FORK)
    expect(sessions.asked).toEqual([[SOURCE, null]])
    expect(calls.options).toMatchObject({ resume: SOURCE, forkSession: true, title: 'édité' })
    expect(calls.options).not.toHaveProperty('resumeSessionAt')
    runner.closeAll()
  })

  it('image seule : pas de titre imposé', async () => {
    const { runner, calls } = setup((push) => push(init(FORK)))
    const image = { kind: 'image' as const, name: 'a.png', mediaType: 'image/png' as const, data: 'AAAA' }
    await runner.branchAndSend({ ...request, text: '', attachments: [image] })
    expect(calls.options).not.toHaveProperty('title')
    runner.closeAll()
  })

  it('ne pose aucun verrou terminal : la source est seulement lue', async () => {
    const sessions = new Sessions()
    sessions.live = { holder: 'terminal' } as LiveState
    const { runner } = setup((push) => push(init(FORK)), sessions)
    expect(await runner.branchAndSend(request)).toBe(FORK)
    runner.closeAll()
  })

  it('un /clear dans le fork reporte le titre et la place dans l’arbre', async () => {
    const sessions = new Sessions()
    const THIRD = '44444444-4444-4444-8444-444444444444'
    let push: (m: SDKMessage) => void = () => {}
    const { runner } = setup((p) => {
      push = p
      p(init(FORK))
    }, sessions)
    await runner.branchAndSend(request)
    push(init(THIRD))
    await wait(() => sessions.archived.includes(FORK))
    expect(sessions.replaced).toEqual([[FORK, THIRD]])
    expect(sessions.linked).toEqual([[FORK, SOURCE]])
    runner.closeAll()
  })

  it('refuse sans lancer de processus si on ne peut pas couper là', async () => {
    const sessions = new Sessions()
    sessions.point = { ok: false, reason: 'first', message: 'Premier message.' }
    const { runner, calls } = setup(() => {}, sessions)
    await expect(runner.branchAndSend(request)).rejects.toThrow('Premier message.')
    expect(calls.options).toBeUndefined()
  })

  it('refuse un message vide', async () => {
    const { runner } = setup(() => {})
    await expect(runner.branchAndSend({ ...request, text: '  ' })).rejects.toThrow(/vide/)
  })

  it('refuse si le run de la source a un tour en cours', async () => {
    const { runner } = setup((push) => push(init(SOURCE)))
    await runner.sendPrompt({ sessionId: SOURCE, text: 'bonjour', attachments: [], settings: {} })
    await expect(runner.branchAndSend(request)).rejects.toThrow(/travaille encore/)
    runner.closeAll()
  })

  it('refus du CLI (result d’erreur puis exception) : rejet clair, aucun état, aucun run', async () => {
    const { runner, states, sessions } = setup((push, fail) => {
      push({
        type: 'result',
        subtype: 'error_during_execution',
        is_error: true,
        num_turns: 0,
        errors: ['No message found with message.uuid'],
      } as unknown as SDKMessage)
      fail(new Error('Claude Code returned an error result: No message found with message.uuid'))
    })
    await expect(runner.branchAndSend(request)).rejects.toThrow(/No message found/)
    expect(states).toEqual([])
    expect(sessions.linked).toEqual([])
    expect(runner.getRuns()).toEqual([])
  })

  it('la source encore vivante au repos reste pilotée, sans rien émettre sous son id', async () => {
    let n = 0
    const pushes: ((m: SDKMessage) => void)[] = []
    const { runner, states } = setup((push) => {
      pushes.push(push)
      push(init(n++ === 0 ? SOURCE : FORK))
    })
    await runner.sendPrompt({ sessionId: SOURCE, text: 'bonjour', attachments: [], settings: {} })
    pushes[0]?.({
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 1,
      result: '',
    } as unknown as SDKMessage)
    await wait(() => runner.getRuns().every((r) => r.phase === 'idle'))
    const before = states.length
    expect(await runner.branchAndSend(request)).toBe(FORK)
    expect(
      runner
        .getRuns()
        .map((r) => r.sessionId)
        .sort(),
    ).toEqual([FORK, SOURCE].sort())
    expect(states.slice(before).filter((s) => s.sessionId === SOURCE)).toEqual([])
    runner.closeAll()
  })
})
