import type { Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { RunState } from '@shared/runner'
import { describe, expect, it } from 'vitest'
import { buildPrompt } from './prompt'
import { Run } from './run'

/** `query` factice : lit vraiment le prompt en streaming (comme le SDK) et sert les messages poussés. */
function fakeQuery() {
  const waiting: ((m: SDKMessage | null) => void)[] = []
  const buffer: (SDKMessage | null)[] = []
  const push = (m: SDKMessage | null) => (waiting.shift() ?? ((x) => buffer.push(x)))(m)
  const sent: SDKUserMessage[] = []
  const calls: string[] = []
  const query = (config: { prompt: AsyncIterable<SDKUserMessage> }) => {
    void (async () => {
      for await (const message of config.prompt) sent.push(message)
    })()
    return {
      close: () => push(null),
      interrupt: async () => {
        calls.push('interrupt')
      },
      getContextUsage: async () => ({ totalTokens: 1, maxTokens: 2, percentage: 50 }),
      [Symbol.asyncIterator]() {
        return {
          next: async () => {
            const m =
              buffer.length > 0
                ? (buffer.shift() ?? null)
                : await new Promise<SDKMessage | null>((r) => waiting.push(r))
            return m ? { value: m, done: false as const } : { value: undefined, done: true as const }
          },
        }
      },
    } as unknown as Query
  }
  return { query, push, sent, calls }
}

const init = { type: 'system', subtype: 'init', session_id: 's1', permissionMode: 'default' } as SDKMessage
const aborted = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  session_id: 's1',
  terminal_reason: 'aborted_tools',
} as unknown as SDKMessage
const tick = () => new Promise((r) => setTimeout(r, 10))

function start() {
  const fake = fakeQuery()
  const states: RunState[] = []
  const run = new Run({
    sessionId: 's1',
    cwd: '/tmp',
    resume: false,
    settings: { mode: 'default' },
    query: fake.query as never,
    env: {},
    trusted: true,
    homeDir: '/tmp',
    idleCloseMs: 60_000,
    emitIntervalMs: 0,
    onState: (s) => states.push(s),
    onSessionChanged: () => {},
    onClosed: () => {},
  })
  const last = () => states.at(-1) as RunState
  return { ...fake, run, states, last }
}

const prompt = (text: string, uuid: string, steer = false) =>
  buildPrompt({ text, attachments: [], steer }, uuid)

describe('Run — steer', () => {
  it('pendant un tour : message « next » poussé sans interrompre, ni file d’attente, ni nouveau tour', async () => {
    const t = start()
    t.push(init)
    t.run.send(prompt('Premier', 'u1'))
    await tick()
    expect(t.last().phase).toBe('running')

    t.run.steer(prompt('Et aussi ça', 'u2', true))
    await tick()
    expect(t.sent.map((m) => [m.uuid, m.priority])).toEqual([
      ['u1', undefined],
      ['u2', 'next'],
    ])
    expect(t.calls).toEqual([])
    const state = t.last()
    expect(state.phase).toBe('running')
    expect(state.queue).toEqual([])
    expect(state.pendingPrompt?.uuid).toBe('u1')
    expect(state.steered?.map((s) => [s.uuid, s.text])).toEqual([['u2', 'Et aussi ça']])
    expect(t.run.knows('u2')).toBe(true)

    // Le JSONL contient le message (le SDK le relit en `isQueuedCommand`, même uuid) : il quitte le direct.
    t.run.applyConversation([
      { id: 'u1', kind: 'prompt' },
      { id: 'u2', kind: 'prompt' },
    ])
    expect(t.last().steered).toBeUndefined()
    expect(t.last().pendingPrompt).toBeUndefined()
    t.run.close()
    await t.run.done
  })

  it('hors tour : un envoi ordinaire (pas de steer en attente)', async () => {
    const t = start()
    t.push(init)
    await tick()
    t.run.steer(prompt('Seul', 'u1', true))
    await tick()
    expect(t.last().pendingPrompt?.uuid).toBe('u1')
    expect(t.last().steered).toBeUndefined()
    t.run.close()
    await t.run.done
  })

  it('avec une file d’attente non vide, le steer entre quand même dans le tour', async () => {
    const t = start()
    t.push(init)
    t.run.send(prompt('Premier', 'u1'))
    t.run.send(prompt('En file', 'u2'))
    t.run.steer(prompt('Steer', 'u3', true))
    await tick()
    expect(t.last().queue.map((q) => q.text)).toEqual(['En file'])
    expect(t.last().steered?.map((s) => [s.uuid, s.text])).toEqual([['u3', 'Steer']])
    expect(t.sent.at(-1)).toMatchObject({ uuid: 'u3', priority: 'next' })
    t.run.close()
    await t.run.done
  })

  it('un steer jamais écrit s’efface au tour suivant ; un run tombé le garde pour la barre', async () => {
    const t = start()
    t.push(init)
    t.run.send(prompt('Premier', 'u1'))
    await tick()
    t.run.steer(prompt('Steer', 'u2', true))
    t.push(aborted)
    await tick()
    expect(t.last().steered?.map((s) => s.uuid)).toEqual(['u2'])
    t.run.send(prompt('Suite', 'u3'))
    await tick()
    expect(t.last().steered).toBeUndefined()
    t.run.steer(prompt('Autre', 'u4', true))
    t.run.close()
    await t.run.done
    expect(t.last().phase).toBe('closed')
    expect(t.last().steered?.map((s) => s.uuid)).toEqual(['u4'])
  })
})
