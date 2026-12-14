import type { Query, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { RunState } from '@shared/runner'
import { describe, expect, it } from 'vitest'
import { Run } from './run'

/** `query` factice : sert les messages poussés par le test, ferme proprement à `close()`. */
function fakeQuery() {
  const waiting: ((m: SDKMessage | null) => void)[] = []
  const buffer: (SDKMessage | null)[] = []
  const push = (m: SDKMessage | null) => (waiting.shift() ?? ((x) => buffer.push(x)))(m)
  const query = {
    close: () => push(null),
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
  return { query, push }
}

const init = (session_id: string) =>
  ({ type: 'system', subtype: 'init', session_id, permissionMode: 'default' }) as unknown as SDKMessage

describe('Run — /clear', () => {
  it('adopte le nouvel id de session, le signale une fois et reste dans le même processus', async () => {
    const { query, push } = fakeQuery()
    const states: RunState[] = []
    const changed: string[] = []
    const run = new Run({
      sessionId: 'ancienne',
      cwd: '/tmp',
      resume: false,
      settings: { mode: 'default' },
      query: () => query,
      env: {},
      trusted: true,
      homeDir: '/tmp',
      idleCloseMs: 60_000,
      emitIntervalMs: 0,
      onState: (s) => states.push(s),
      onSessionChanged: (previous) => changed.push(previous),
      onClosed: () => {},
    })
    push(init('ancienne'))
    await new Promise((r) => setTimeout(r, 10))
    expect(run.sessionId).toBe('ancienne')
    expect(changed).toEqual([])
    expect(states.at(-1)?.replaces).toBeUndefined()

    push({
      type: 'conversation_reset',
      new_conversation_id: 'nouvelle',
      session_id: 'ancienne',
    } as unknown as SDKMessage)
    push(init('nouvelle'))
    await new Promise((r) => setTimeout(r, 10))
    expect(run.sessionId).toBe('nouvelle')
    expect(changed).toEqual(['ancienne'])
    const announced = states.filter((s) => s.replaces)
    expect(announced).toHaveLength(1)
    expect(announced[0]).toMatchObject({ sessionId: 'nouvelle', replaces: 'ancienne' })

    // Un nouvel `init` du même id (tour suivant) ne ré-annonce rien.
    push(init('nouvelle'))
    await new Promise((r) => setTimeout(r, 10))
    expect(changed).toEqual(['ancienne'])
    expect(states.filter((s) => s.replaces)).toHaveLength(1)
    run.close()
    await run.done
  })
})
