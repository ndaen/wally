import type { AgentNode, Conversation, TranscriptItem } from '@shared/model'
import type { LiveMessage, RunState, RunTask } from '@shared/runner'
import { describe, expect, it } from 'vitest'
import { withLive, withLiveAgents } from './live'

const SID = '11111111-1111-4111-8111-111111111111'
const where = { sessionId: SID, cwd: '/p' }

const conversation = (items: TranscriptItem[]): Conversation => ({
  sessionId: SID,
  cwd: '/p',
  items,
  agents: {},
  startsAtCompaction: false,
})

const run = (extra: Partial<RunState> = {}): RunState => ({
  sessionId: SID,
  cwd: '/p',
  phase: 'running',
  settings: {},
  requests: [],
  queue: [],
  tail: [],
  tasks: [],
  ...extra,
})

const text = (index: number, value: string) => ({ index, block: { type: 'text' as const, text: value } })
const thinking = (index: number, value: string) => ({
  index,
  block: { type: 'thinking' as const, text: value },
})
const message = (messageId: string, blocks: LiveMessage['blocks'], complete = false): LiveMessage => ({
  messageId,
  blocks,
  complete,
})

const prompt = (id: string, value: string): TranscriptItem => ({
  kind: 'prompt',
  id,
  text: value,
  images: [],
})

describe('le direct fondu dans la conversation', () => {
  it('sans run, ou pour une autre session : la conversation telle quelle', () => {
    const c = conversation([prompt('u1', 'Salut')])
    expect(withLive(c, undefined, where)).toBe(c)
    expect(withLive(c, run({ sessionId: 'autre' }), where)).toBe(c)
    expect(withLive(c, run(), where)).toBe(c)
  })

  it('le prompt envoyé s’affiche tout de suite, puis disparaît quand le JSONL le contient', () => {
    const pendingPrompt = { uuid: 'u2', text: 'Et maintenant ?', images: [] }
    const before = withLive(conversation([prompt('u1', 'Salut')]), run({ pendingPrompt }), where)
    expect(before?.items.map((i) => i.id)).toEqual(['u1', 'u2'])

    const written = conversation([prompt('u1', 'Salut'), prompt('u2', 'Et maintenant ?')])
    expect(withLive(written, run({ pendingPrompt }), where)?.items.map((i) => i.id)).toEqual(['u1', 'u2'])
  })

  it('un message glissé dans le tour (steer) s’affiche une seule fois, jusqu’à ce que le JSONL l’ait', () => {
    const steered = [{ uuid: 's1', text: 'Plutôt en rouge', images: [] }]
    const base = conversation([prompt('u1', 'Salut')])
    expect(withLive(base, run({ steered }), where)?.items.map((i) => i.id)).toEqual(['u1', 's1'])
    expect(withLive(base, run({ steered }), where)?.items[1]).toMatchObject({ queued: true })
    const written = conversation([prompt('u1', 'Salut'), prompt('s1', 'Plutôt en rouge')])
    const result = withLive(written, run({ steered }), where)
    expect(result?.items.map((i) => i.id)).toEqual(['u1', 's1'])
    expect(result).toBe(written)
  })

  it('une commande `!` s’affiche tout de suite, puis avec sa sortie, sans doublon avec le JSONL', () => {
    const base = conversation([prompt('u1', 'Salut')])
    const running = [{ uuid: 'c1', command: 'ls', running: true }]
    expect(withLive(base, run({ phase: 'idle', shells: running }), where)?.items).toEqual([
      prompt('u1', 'Salut'),
      { kind: 'command', id: 'c1', name: '!', args: 'ls' },
    ])
    const done = [{ uuid: 'c1', command: 'ls', running: false, output: 'a.txt' }]
    const shown = withLive(base, run({ phase: 'idle', shells: done }), where)
    expect(shown?.items.at(-1)).toEqual({ kind: 'command', id: 'c1', name: '!', args: 'ls', output: 'a.txt' })
    // Le JSONL a la commande sans sa sortie : la sortie du direct la complète, sans second item.
    const half = conversation([prompt('u1', 'Salut'), { kind: 'command', id: 'c1', name: '!', args: 'ls' }])
    const merged = withLive(half, run({ phase: 'idle', shells: done }), where)
    expect(merged?.items).toHaveLength(2)
    expect(merged?.items.at(-1)).toMatchObject({ id: 'c1', output: 'a.txt' })
    // Le JSONL est complet : rien à ajouter.
    const full = conversation([
      prompt('u1', 'Salut'),
      { kind: 'command', id: 'c1', name: '!', args: 'ls', output: 'a.txt' },
    ])
    expect(withLive(full, run({ phase: 'idle', shells: done }), where)).toBe(full)
  })

  it('session neuve sans JSONL : une conversation construite à partir du run', () => {
    const live = withLive(
      null,
      run({
        pendingPrompt: { uuid: 'u1', text: 'Bonjour', images: [] },
        tail: [message('msg_1', [text(0, 'Bon')])],
      }),
      where,
    )
    expect(live?.items).toEqual([
      { kind: 'prompt', id: 'u1', text: 'Bonjour', images: [] },
      { kind: 'turn', id: 'live:msg_1', blocks: [{ type: 'text', text: 'Bon' }] },
    ])
    expect(withLive(null, run(), where)).toBeNull()
  })

  it('les blocs déjà écrits viennent du JSONL, les suivants du direct, dans le même tour', () => {
    const written = conversation([
      prompt('u1', 'Question'),
      {
        kind: 'turn',
        id: 'a1',
        blocks: [{ type: 'thinking', text: 'Je réfléchis' }],
        writtenBlocks: { msg_1: 1 },
      },
    ])
    const live = withLive(
      written,
      run({ tail: [message('msg_1', [thinking(0, 'Je réfléchis'), text(1, 'La répon')])] }),
      where,
    )
    expect(live?.items).toHaveLength(2)
    expect(live?.items[1]).toMatchObject({
      id: 'a1',
      blocks: [
        { type: 'thinking', text: 'Je réfléchis' },
        { type: 'text', text: 'La répon' },
      ],
    })
  })

  it('un message entièrement écrit ne s’affiche plus en double', () => {
    const written = conversation([
      prompt('u1', 'Question'),
      { kind: 'turn', id: 'a1', blocks: [{ type: 'text', text: 'Fini.' }], writtenBlocks: { msg_1: 1 } },
    ])
    const c = withLive(written, run({ tail: [message('msg_1', [text(0, 'Fini.')], true)] }), where)
    expect(c).toBe(written)
  })

  it('après un prompt écrit, la réponse en cours ouvre un nouveau tour ; les blocs vides sont ignorés', () => {
    const written = conversation([prompt('u1', 'Question')])
    const live = withLive(
      written,
      run({ tail: [message('msg_2', [thinking(0, '  '), text(1, 'Voilà')])] }),
      where,
    )
    expect(live?.items[1]).toEqual({
      kind: 'turn',
      id: 'live:msg_2',
      blocks: [{ type: 'text', text: 'Voilà' }],
    })
  })
})

describe('les tâches du run posées sur les agents', () => {
  const node = (extra: Partial<AgentNode> = {}): AgentNode => ({
    toolUseId: 'toolu_a',
    agentId: 'a1',
    status: 'unknown',
    depth: 1,
    background: false,
    items: [],
    ...extra,
  })
  const task = (extra: Partial<RunTask> = {}): RunTask => ({
    id: 'a1',
    kind: 'agent',
    toolUseId: 'toolu_a',
    description: 'Chercher',
    status: 'running',
    background: false,
    startedAt: 1000,
    ...extra,
  })
  const withAgents = (agents: Record<string, AgentNode>): Conversation => ({ ...conversation([]), agents })

  it('sans tâche d’agent ou pour une autre session : la conversation telle quelle', () => {
    const c = withAgents({ toolu_a: node() })
    expect(withLiveAgents(c, undefined)).toBe(c)
    expect(withLiveAgents(c, run({ tasks: [] }))).toBe(c)
    expect(withLiveAgents(c, run({ sessionId: 'autre', tasks: [task()] }))).toBe(c)
    expect(withLiveAgents(c, run({ tasks: [task({ kind: 'bash' })] }))).toBe(c)
    expect(withLiveAgents(null, run({ tasks: [task()] }))).toBeNull()
  })

  it('le statut de la tâche prime sur « interrompu » et « en cours » du fichier', () => {
    const c = withAgents({ toolu_a: node() })
    expect(withLiveAgents(c, run({ tasks: [task()] }))?.agents.toolu_a?.status).toBe('running')
    expect(
      withLiveAgents(c, run({ tasks: [task({ status: 'done', endedAt: 5000 })] }))?.agents.toolu_a,
    ).toMatchObject({
      status: 'done',
      endedAt: 5000,
    })
    for (const status of ['stopped', 'failed'] as const) {
      expect(withLiveAgents(c, run({ tasks: [task({ status })] }))?.agents.toolu_a?.status).toBe('stopped')
    }
  })

  it('un fichier qui dit déjà fini fait foi', () => {
    const c = withAgents({ toolu_a: node({ status: 'done', endedAt: 4000 }) })
    const next = withLiveAgents(c, run({ tasks: [task({ status: 'stopped', endedAt: 9000 })] }))
    expect(next?.agents.toolu_a).toMatchObject({ status: 'done', endedAt: 4000, startedAt: 1000 })
  })

  it('complète usage et début seulement s’ils manquent', () => {
    const usage = { tokens: 10, toolUses: 2 }
    const c = withAgents({ toolu_a: node({ startedAt: 500 }) })
    expect(withLiveAgents(c, run({ tasks: [task({ usage })] }))?.agents.toolu_a).toMatchObject({
      startedAt: 500,
      usage,
    })
    const own = withAgents({ toolu_a: node({ usage: { tokens: 99 } }) })
    expect(withLiveAgents(own, run({ tasks: [task({ usage })] }))?.agents.toolu_a?.usage).toEqual({
      tokens: 99,
    })
  })

  it('crée un nœud provisoire pour un agent pas encore dans le fichier, rattaché à son parent', () => {
    const c = withAgents({ toolu_a: node() })
    const next = withLiveAgents(
      c,
      run({
        tasks: [
          task(),
          task({
            id: 'b2',
            toolUseId: 'toolu_b',
            parentTaskId: 'a1',
            agentType: 'Explore',
            background: true,
          }),
        ],
      }),
    )
    expect(next?.agents.toolu_b).toMatchObject({
      agentId: 'b2',
      agentType: 'Explore',
      description: 'Chercher',
      status: 'running',
      depth: 2,
      parentToolUseId: 'toolu_a',
      background: true,
      items: [],
    })
  })

  it('un agent relancé (autre toolUseId) ne se double pas : une tâche en cours l’emporte', () => {
    const c = withAgents({ toolu_a: node({ status: 'done', endedAt: 4000 }) })
    const next = withLiveAgents(c, run({ tasks: [task({ toolUseId: 'toolu_send' })] }))
    expect(Object.keys(next?.agents ?? {})).toEqual(['toolu_a'])
    expect(next?.agents.toolu_a?.status).toBe('running')
    expect(next?.agents.toolu_a?.endedAt).toBeUndefined()
  })

  it('un run fermé : les fichiers font foi', () => {
    const c = withAgents({ toolu_a: node() })
    expect(withLiveAgents(c, run({ phase: 'closed', tasks: [task({ status: 'stopped' })] }))).toBe(c)
  })

  it('ne touche ni à l’objet ni à ses voisins quand rien ne change', () => {
    const c = withAgents({ toolu_a: node({ status: 'running', startedAt: 1000 }) })
    expect(withLiveAgents(c, run({ tasks: [task()] }))).toBe(c)
  })
})
