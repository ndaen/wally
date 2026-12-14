import type { Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { RunState } from '@shared/runner'
import { describe, expect, it } from 'vitest'
import type { ShellFn, ShellResult } from '../shell'
import { buildPrompt } from './prompt'
import { Run } from './run'

/** `query` factice (comme `steer.test.ts`) : lit le prompt en streaming, sert les messages poussés. */
function fakeQuery() {
  const waiting: ((m: SDKMessage | null) => void)[] = []
  const buffer: (SDKMessage | null)[] = []
  const push = (m: SDKMessage | null) => (waiting.shift() ?? ((x) => buffer.push(x)))(m)
  const sent: SDKUserMessage[] = []
  const query = (config: { prompt: AsyncIterable<SDKUserMessage> }) => {
    void (async () => {
      for await (const message of config.prompt) sent.push(message)
    })()
    return {
      close: () => push(null),
      interrupt: async () => {},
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
  return { query, push, sent }
}

const init = { type: 'system', subtype: 'init', session_id: 's1', permissionMode: 'default' } as SDKMessage
/** Ce que le vrai CLI rend pour un message `shouldQuery: false` (spike H1) : 0 tour, aucun assistant. */
const quietResult = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: '',
  num_turns: 0,
  session_id: 's1',
} as unknown as SDKMessage
const realResult = { ...quietResult, num_turns: 1, result: 'ok' } as unknown as SDKMessage
const running = { type: 'system', subtype: 'session_state_changed', state: 'running' } as SDKMessage
const tick = () => new Promise((r) => setTimeout(r, 10))

function start() {
  const fake = fakeQuery()
  const states: RunState[] = []
  const run = new Run({
    sessionId: 's1',
    cwd: '/tmp/projet',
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

const ok = (stdout: string, stderr = ''): ShellResult => ({
  stdout,
  stderr,
  code: 0,
  aborted: false,
  timedOut: false,
})
const instant =
  (result: ShellResult): ShellFn =>
  async () =>
    result

describe('Run — mode shell', () => {
  it('pousse deux messages shouldQuery:false (sans priority), sans tour, ni phase running, ni jetons', async () => {
    const t = start()
    t.push(init)
    await tick()
    let cwdSeen = ''
    await t.run.shell('echo ZEBRE', ['i1', 'o1'], async (_c, o) => {
      cwdSeen = o.cwd
      return ok('ZEBRE\n')
    })
    await tick()
    expect(cwdSeen).toBe('/tmp/projet')
    expect(t.sent.map((m) => [m.uuid, m.shouldQuery, m.priority, m.message.content])).toEqual([
      ['i1', false, undefined, '<bash-input>echo ZEBRE</bash-input>'],
      ['o1', false, undefined, '<bash-stdout>ZEBRE\n</bash-stdout><bash-stderr></bash-stderr>'],
    ])
    expect(t.last().shells).toEqual([{ uuid: 'i1', command: 'echo ZEBRE', running: false, output: 'ZEBRE' }])
    expect(t.run.knows('i1') && t.run.knows('o1')).toBe(true)

    // Le CLI répond par init + result "" pour chacun : le run n'y voit aucun tour.
    const before = t.states.length
    t.push(init)
    t.push(quietResult)
    t.push(init)
    t.push(quietResult)
    await tick()
    const after = t.states.slice(before)
    expect(after.every((s) => s.phase === 'idle')).toBe(true)
    expect(after.every((s) => s.turnStartedAt === undefined && s.outputTokens === undefined)).toBe(true)
    expect(t.last().error).toBeUndefined()

    // Un vrai tour ensuite : ses `result` comptent, les deux muets sont déjà consommés.
    t.run.send(buildPrompt({ text: 'Suite', attachments: [] }, 'u2'))
    await tick()
    expect(t.last().phase).toBe('running')
    t.push(realResult)
    await tick()
    expect(t.last().phase).toBe('idle')
    t.run.close()
    await t.run.done
  })

  it('un `running` émis pour un message muet n’ouvre pas de tour', async () => {
    const t = start()
    t.push(init)
    await tick()
    await t.run.shell('ls', ['i1', 'o1'], instant(ok('a')))
    t.push(running)
    await tick()
    expect(t.last().phase).toBe('idle')
    t.push(quietResult)
    t.push(quietResult)
    await tick()
    expect(t.last().phase).toBe('idle')
    // Hors shell, un `running` relance bien un tour (CLI qui reprend seul).
    t.push(running)
    await tick()
    expect(t.last().phase).toBe('running')
    t.run.close()
    await t.run.done
  })

  it('refusé pendant un tour', async () => {
    const t = start()
    t.push(init)
    t.run.send(buildPrompt({ text: 'Long', attachments: [] }, 'u1'))
    await tick()
    await expect(t.run.shell('ls', ['i1', 'o1'], instant(ok('')))).rejects.toThrow(/entre deux tours/)
    expect(t.sent.map((m) => m.uuid)).toEqual(['u1'])
    expect(t.last().shells).toBeUndefined()
    t.run.close()
    await t.run.done
  })

  it('affiche la commande tout de suite (running), puis la sortie ; Stop arrête la commande', async () => {
    const t = start()
    t.push(init)
    await tick()
    const exec: ShellFn = (_c, o) =>
      new Promise((resolve) => {
        o.signal?.addEventListener('abort', () =>
          resolve({ ...ok('partiel'), stderr: '[commande interrompue]', aborted: true, code: null }),
        )
      })
    const done = t.run.shell('sleep 99', ['i1', 'o1'], exec)
    await tick()
    expect(t.last().shells).toEqual([{ uuid: 'i1', command: 'sleep 99', running: true }])
    expect(t.run.quiet).toBe(false)
    await expect(t.run.shell('ls', ['i2', 'o2'], exec)).rejects.toThrow(/déjà en cours/)
    await t.run.stop()
    await done
    await tick()
    expect(t.last().shells?.[0]).toMatchObject({ running: false, output: 'partiel\n[commande interrompue]' })
    expect(t.sent.at(-1)?.message.content).toContain('[commande interrompue]')
    t.run.close()
    await t.run.done
  })

  it('la relecture du JSONL (même uuid, avec sortie) retire la commande du direct', async () => {
    const t = start()
    t.push(init)
    await tick()
    await t.run.shell('echo A', ['i1', 'o1'], instant(ok('A')))
    t.run.applyConversation([{ id: 'i1', kind: 'command' }])
    expect(t.last().shells).toHaveLength(1) // commande écrite, sortie pas encore
    t.run.applyConversation([{ id: 'i1', kind: 'command', output: 'A' }])
    expect(t.last().shells).toBeUndefined()
    // Sortie vide : la commande seule suffit.
    await t.run.shell('true', ['i2', 'o2'], instant(ok('')))
    t.run.applyConversation([{ id: 'i2', kind: 'command' }])
    expect(t.last().shells).toBeUndefined()
    t.run.close()
    await t.run.done
  })

  it('run qui se ferme pendant la commande : rien n’est envoyé', async () => {
    const t = start()
    t.push(init)
    await tick()
    const exec: ShellFn = (_c, o) =>
      new Promise((resolve) => o.signal?.addEventListener('abort', () => resolve(ok('x'))))
    const done = t.run.shell('sleep 9', ['i1', 'o1'], exec)
    await tick()
    t.run.close()
    await done
    await t.run.done
    expect(t.sent).toEqual([])
  })
})

const streamEvent = {
  type: 'stream_event',
  parent_tool_use_id: null,
  event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
} as unknown as SDKMessage

describe('Run — mode shell : cas limites', () => {
  it('après un vrai tour, les result muets d’un !cmd restent muets et un /clear finit son tour', async () => {
    const t = start()
    t.push(init)
    t.run.send(buildPrompt({ text: 'Bonjour', attachments: [] }, 'u1'))
    await tick()
    t.push(streamEvent)
    t.push(realResult)
    await tick()
    expect(t.last().phase).toBe('idle')
    await t.run.shell('ls', ['i1', 'o1'], instant(ok('a')))
    t.push(init)
    t.push(quietResult)
    t.push(init)
    t.push(quietResult)
    await tick()
    expect(t.last().phase).toBe('idle')
    expect(t.last().error).toBeUndefined()
    // `/clear` : un `result ""` sans assistant, dont le tour doit se terminer.
    t.run.send(buildPrompt({ text: '/clear', attachments: [] }, 'u2'))
    await tick()
    expect(t.last().phase).toBe('running')
    t.push(quietResult)
    await tick()
    expect(t.last().phase).toBe('idle')
    t.run.close()
    await t.run.done
  })

  it('un prompt envoyé pendant la commande attend en file ; les messages muets partent d’abord', async () => {
    const t = start()
    t.push(init)
    await tick()
    let release: (r: ShellResult) => void = () => {}
    const done = t.run.shell(
      'sleep 1',
      ['i1', 'o1'],
      () => new Promise<ShellResult>((resolve) => (release = resolve)),
    )
    await tick()
    t.run.send(buildPrompt({ text: 'Pendant', attachments: [] }, 'u1'))
    await tick()
    expect(t.last().queue.map((q) => q.text)).toEqual(['Pendant'])
    expect(t.sent).toEqual([])
    release(ok('x'))
    await done
    await tick()
    expect(t.sent.map((m) => m.uuid)).toEqual(['i1', 'o1', 'u1'])
    expect(t.last().queue).toEqual([])
    t.run.close()
    await t.run.done
  })

  it('un tour démarré par le CLI pendant la commande : rien n’est poussé avant son result', async () => {
    const t = start()
    t.push(init)
    await tick()
    let release: (r: ShellResult) => void = () => {}
    const done = t.run.shell(
      'sleep 1',
      ['i1', 'o1'],
      () => new Promise<ShellResult>((resolve) => (release = resolve)),
    )
    await tick()
    t.push(streamEvent)
    await tick()
    release(ok('x'))
    await done
    await tick()
    expect(t.sent).toEqual([])
    t.push(realResult)
    await tick()
    expect(t.sent.map((m) => m.uuid)).toEqual(['i1', 'o1'])
    t.run.close()
    await t.run.done
  })

  it('un exec qui rejette ne laisse pas de commande « en cours »', async () => {
    const t = start()
    t.push(init)
    await tick()
    await expect(
      t.run.shell('x', ['i1', 'o1'], async () => {
        throw new Error('boum')
      }),
    ).rejects.toThrow('boum')
    expect(t.last().shells).toBeUndefined()
    await t.run.shell('ls', ['i2', 'o2'], instant(ok('a')))
    expect(t.last().shells).toHaveLength(1)
    t.run.close()
    await t.run.done
  })
})
