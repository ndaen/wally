import type { SessionSummary } from '@shared/model'
import type { PendingRequest, RunState, RunTask } from '@shared/runner'
import { describe, expect, it } from 'vitest'
import { type NotificationLike, Notifier } from './notify'

class FakeNotification implements NotificationLike {
  shown = false
  closed = false
  private listeners: Record<string, () => void> = {}
  constructor(readonly options: { title: string; body: string }) {}
  show() {
    this.shown = true
  }
  close() {
    this.closed = true
    this.listeners.close?.()
  }
  on(event: string, listener: () => void) {
    this.listeners[event] = listener
  }
  click() {
    this.listeners.click?.()
  }
}

function setup(opts: { enabled?: boolean; focused?: boolean } = {}) {
  const state = { enabled: opts.enabled ?? true, focused: opts.focused ?? false }
  const created: FakeNotification[] = []
  const opened: string[] = []
  const badges: string[] = []
  const summaries = new Map<string, Partial<SessionSummary>>([
    ['a', { title: 'Ma session', projectName: 'wally' }],
  ])
  const notifier = new Notifier({
    create: (o) => {
      const n = new FakeNotification(o)
      created.push(n)
      return n
    },
    enabled: () => state.enabled,
    windowFocused: () => state.focused,
    summary: (id) => summaries.get(id) as SessionSummary | undefined,
    open: (id) => opened.push(id),
    setBadge: (t) => badges.push(t),
  })
  return { notifier, state, created, opened, badges }
}

const perm = (id: string, toolName = 'Bash') =>
  ({ id, kind: 'permission', toolName, createdAt: 0 }) as unknown as PendingRequest
const run = (extra: Partial<RunState> = {}): RunState =>
  ({
    sessionId: 'a',
    cwd: '/p/wally',
    phase: 'running',
    settings: {},
    requests: [],
    queue: [],
    tail: [],
    tasks: [],
    ...extra,
  }) as RunState
const task = (status: RunTask['status']) => ({ id: 't', status }) as RunTask

const term = (status: 'busy' | 'waiting' | 'idle', holder = 'terminal', waitingFor?: string, id = 'a') => ({
  upserted: [
    {
      id,
      title: 'T',
      cwd: '/p/x',
      projectName: 'x',
      live: { holder, status, waitingFor, pid: 1 },
    } as unknown as SessionSummary,
  ],
  removed: [],
})

describe('runs de Wally', () => {
  it('notifie une nouvelle demande, pas la même deux fois', () => {
    const { notifier, created } = setup()
    notifier.onRun(run())
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1')] }))
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1')] }))
    expect(created).toHaveLength(1)
    expect(created[0]?.options).toEqual({
      title: 'Ma session',
      body: 'wally — Claude attend ta réponse (permission : Bash)',
    })
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1'), perm('r2', 'Edit')] }))
    expect(created).toHaveLength(2)
  })

  it('fin de tour : running -> idle, file vide, aucune tâche de fond', () => {
    const { notifier, created } = setup()
    notifier.onRun(run())
    notifier.onRun(run({ phase: 'idle' }))
    expect(created).toHaveLength(1)
    expect(created[0]?.options.body).toBe('wally — Claude a fini')
  })

  it('pas de fin de tour avec une file ou une tâche de fond', () => {
    const { notifier, created } = setup()
    notifier.onRun(run())
    notifier.onRun(run({ phase: 'idle', queue: [{ id: 'q', text: 'x', attachments: 0 }] }))
    notifier.onRun(run())
    notifier.onRun(run({ phase: 'idle', tasks: [task('running')] }))
    expect(created).toHaveLength(0)
    notifier.onRun(run())
    notifier.onRun(run({ phase: 'idle', tasks: [task('done')] }))
    expect(created).toHaveLength(1)
  })

  it('pas de notification pour un premier état idle ou après une attente', () => {
    const { notifier, created } = setup()
    notifier.onRun(run({ phase: 'idle' }))
    notifier.onRun(run({ phase: 'waiting', requests: [] }))
    notifier.onRun(run({ phase: 'idle' }))
    expect(created).toHaveLength(0)
  })
})

describe('sessions du terminal', () => {
  it('waiting et busy -> idle, sans notifier au premier état vu', () => {
    const { notifier, created } = setup()
    notifier.onSessions(term('waiting'))
    expect(created).toHaveLength(0)
    notifier.onSessions(term('busy'))
    notifier.onSessions(term('waiting', 'terminal', 'permission prompt'))
    expect(created).toHaveLength(1)
    expect(created[0]?.options.body).toBe('wally — Claude attend ta réponse (permission prompt)')
    notifier.onSessions(term('busy'))
    notifier.onSessions(term('idle'))
    expect(created).toHaveLength(2)
    expect(created[1]?.options.body).toBe('wally — Claude a fini')
  })

  it('ignore les holders wally et other', () => {
    const { notifier, created } = setup()
    for (const holder of ['wally', 'other']) {
      notifier.onSessions(term('busy', holder))
      notifier.onSessions(term('waiting', holder))
      notifier.onSessions(term('idle', holder))
    }
    expect(created).toHaveLength(0)
  })
})

describe('conditions', () => {
  it('fenêtre focalisée ou réglage coupé : rien, mais la pastille suit', () => {
    const { notifier, state, created, badges } = setup({ focused: true })
    notifier.onRun(run())
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1')] }))
    expect(created).toHaveLength(0)
    expect(badges.at(-1)).toBe('1')
    state.focused = false
    state.enabled = false
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1'), perm('r2')] }))
    expect(created).toHaveLength(0)
  })

  it('une notification par session : la nouvelle ferme la précédente', () => {
    const { notifier, created } = setup()
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1')] }))
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1'), perm('r2')] }))
    expect(created[0]?.closed).toBe(true)
    expect(created[1]?.closed).toBe(false)
  })

  it('le clic ouvre la session', () => {
    const { notifier, created, opened } = setup()
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1')] }))
    created[0]?.click()
    expect(opened).toEqual(['a'])
  })
})

describe('pastille du Dock', () => {
  it('compte runs et sessions du terminal en attente, vide à 0', () => {
    const { notifier, badges } = setup()
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1')] }))
    notifier.onSessions(term('busy', 'terminal', undefined, 'b'))
    notifier.onSessions(term('waiting', 'terminal', undefined, 'b'))
    expect(notifier.waitingCount()).toBe(2)
    expect(badges.at(-1)).toBe('2')
    notifier.onRun(run({ phase: 'running' }))
    notifier.onSessions({ upserted: [], removed: ['b'] })
    expect(badges.at(-1)).toBe('')
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r3')] }))
    notifier.onRun(run({ phase: 'closed' }))
    expect(badges.at(-1)).toBe('')
  })
})

describe('cas ajoutés en review', () => {
  it('amorçage : une session déjà en attente compte mais ne notifie pas', () => {
    const { notifier, created, badges } = setup()
    notifier.onSessions(term('waiting', 'terminal', undefined, 'b'))
    expect(created).toHaveLength(0)
    expect(badges.at(-1)).toBe('1')
  })

  it('la pastille n’est posée que si le texte change', () => {
    const { notifier, badges } = setup()
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1')] }))
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1')] }))
    expect(badges).toEqual(['1'])
  })

  it('fin de tour sur erreur : « s’est arrêté » avec la raison', () => {
    const { notifier, created } = setup()
    notifier.onRun(run())
    notifier.onRun(run({ phase: 'idle', error: 'Erreur X' }))
    expect(created[0]?.options.body).toBe('wally — Claude s’est arrêté : Erreur X')
  })

  it('demande traitée : la notification « attend » se ferme', () => {
    const { notifier, created } = setup()
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1')] }))
    notifier.onRun(run({ phase: 'running' }))
    expect(created[0]?.closed).toBe(true)
  })

  it('run fermé : ferme « attend », laisse « a fini » ouverte', () => {
    const { notifier, created } = setup()
    notifier.onRun(run({ phase: 'waiting', requests: [perm('r1')] }))
    notifier.onRun(run({ phase: 'closed' }))
    expect(created[0]?.closed).toBe(true)
    notifier.onRun(run())
    notifier.onRun(run({ phase: 'idle' }))
    notifier.onRun(run({ phase: 'idle' }))
    expect(created[1]?.closed).toBe(false)
  })
})
