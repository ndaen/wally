/**
 * Réducteur des tâches (`tasks.ts`) : chaque événement, l'indépendance de l'ordre, le remplacement par
 * `background_tasks_changed`, les tâches `ambient`, la relance d'un même `task_id`, le plafond.
 */
import { describe, expect, it } from 'vitest'
import {
  emptyTasks,
  FINISHED_KEPT,
  reduceTasks,
  runningBackground,
  stopRunning,
  type TaskMessage,
  type TaskState,
  taskList,
} from './tasks'

const base = { uuid: 'u', session_id: 's' }
const started = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    type: 'system',
    subtype: 'task_started',
    task_id: id,
    run_id: 'r1',
    tool_use_id: `tu-${id}`,
    description: `desc ${id}`,
    subagent_type: 'general-purpose',
    is_backgrounded: false,
    task_type: 'local_agent',
    ...base,
    ...extra,
  }) as unknown as TaskMessage
const progress = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    type: 'system',
    subtype: 'task_progress',
    task_id: id,
    run_id: 'r1',
    description: 'Running',
    usage: { total_tokens: 100, tool_uses: 2, duration_ms: 500 },
    last_tool_name: 'Bash',
    ...base,
    ...extra,
  }) as unknown as TaskMessage
const updated = (id: string, patch: Record<string, unknown>, run_id = 'r1') =>
  ({ type: 'system', subtype: 'task_updated', task_id: id, run_id, patch, ...base }) as unknown as TaskMessage
const notified = (id: string, status: string, extra: Record<string, unknown> = {}) =>
  ({
    type: 'system',
    subtype: 'task_notification',
    task_id: id,
    run_id: 'r1',
    tool_use_id: `tu-${id}`,
    status,
    summary: 'fini',
    output_file: '/x',
    usage: { total_tokens: 300, tool_uses: 3, duration_ms: 900 },
    ...base,
    ...extra,
  }) as unknown as TaskMessage
const listing = (...tasks: Record<string, unknown>[]) =>
  ({ type: 'system', subtype: 'background_tasks_changed', tasks, ...base }) as unknown as TaskMessage
const entry = (id: string, extra: Record<string, unknown> = {}) => ({
  task_id: id,
  run_id: 'r1',
  task_type: 'local_agent',
  description: `desc ${id}`,
  ...extra,
})

const run = (messages: TaskMessage[], from: TaskState = emptyTasks(), t0 = 1000): TaskState =>
  messages.reduce((s, m, i) => reduceTasks(s, m, t0 + i), from)
const only = (s: TaskState, id: string) => {
  const t = s.tasks.get(id)
  if (!t) throw new Error(`tâche ${id} absente`)
  return t
}

describe('tasks — événements', () => {
  it('task_started crée la tâche (agent, parent, fond, horloge du main)', () => {
    const s = run(
      [started('a', { parent_task_id: 'p', is_backgrounded: true, spawn_depth: 2 })],
      emptyTasks(),
      5,
    )
    expect(only(s, 'a')).toEqual({
      id: 'a',
      kind: 'agent',
      toolUseId: 'tu-a',
      parentTaskId: 'p',
      description: 'desc a',
      agentType: 'general-purpose',
      status: 'running',
      background: true,
      startedAt: 5,
    })
    expect(only(run([started('b', { task_type: 'local_bash', subagent_type: undefined })]), 'b').kind).toBe(
      'bash',
    )
    expect(only(run([started('c', { task_type: 'monitor' })]), 'c').kind).toBe('other')
  })

  it('task_progress : usage et dernier outil', () => {
    const s = run([started('a'), progress('a')])
    expect(only(s, 'a').usage).toEqual({ tokens: 100, toolUses: 2, durationMs: 500 })
    expect(only(s, 'a').lastTool).toBe('Bash')
  })

  it('task_updated : completed, failed, killed, is_backgrounded', () => {
    const end = (status: string) => only(run([started('a'), updated('a', { status })]), 'a')
    expect(end('completed')).toMatchObject({ status: 'done', endedAt: 1001 })
    expect(end('failed').status).toBe('failed')
    expect(end('killed').status).toBe('stopped')
    expect(only(run([started('a'), updated('a', { is_backgrounded: true })]), 'a')).toMatchObject({
      background: true,
      status: 'running',
    })
  })

  it('task_notification : statuts et usage ; sans changement, le même objet', () => {
    const s = run([started('a'), notified('a', 'stopped')])
    expect(only(s, 'a')).toMatchObject({
      status: 'stopped',
      usage: { tokens: 300, toolUses: 3, durationMs: 900 },
    })
    expect(only(run([started('a'), notified('a', 'failed')]), 'a').status).toBe('failed')
    expect(reduceTasks(s, notified('a', 'stopped'), 9999)).toBe(s)
    expect(reduceTasks(s, updated('inconnue', { status: 'killed' }), 1)).toBe(s)
  })
})

describe('tasks — indépendance de l’ordre', () => {
  it('liste avant task_started (tâche de fond) : une seule tâche, complétée', () => {
    const s = run([listing(entry('g')), started('g', { is_backgrounded: true })])
    expect(taskList(s)).toHaveLength(1)
    expect(only(s, 'g')).toMatchObject({
      toolUseId: 'tu-g',
      background: true,
      status: 'running',
      startedAt: 1000,
    })
    expect(runningBackground(s)).toBe(1)
  })

  it('fin : updated, notification puis liste vide, ou liste vide d’abord', () => {
    const a = run([
      listing(entry('g')),
      started('g', { is_backgrounded: true }),
      updated('g', { status: 'completed' }),
      notified('g', 'completed'),
      listing(),
    ])
    const b = run([
      listing(entry('g')),
      started('g', { is_backgrounded: true }),
      listing(),
      updated('g', { status: 'completed' }),
      notified('g', 'completed'),
    ])
    for (const s of [a, b]) {
      expect(only(s, 'g').status).toBe('done')
      expect(only(s, 'g').usage?.tokens).toBe(300)
      expect(runningBackground(s)).toBe(0)
    }
  })

  it('une liste qui retire une tâche de fond la termine ; la notification précise ensuite', () => {
    const s = run([listing(entry('g')), listing(), notified('g', 'stopped')])
    expect(only(s, 'g').status).toBe('stopped')
  })

  it('une notification peut précéder task_started : la tâche se complète', () => {
    const s = run([notified('a', 'completed'), started('a')])
    expect(only(s, 'a')).toMatchObject({ status: 'done', kind: 'agent', agentType: 'general-purpose' })
  })
})

describe('tasks — liste complète, ambient, relance, plafond', () => {
  it('background_tasks_changed remplace : jamais additionner', () => {
    const s = run([listing(entry('a'), entry('b')), listing(entry('b')), listing(entry('b'))])
    expect(only(s, 'a').status).toBe('done')
    expect(only(s, 'b').status).toBe('running')
    expect(runningBackground(s)).toBe(1)
  })

  it('une tâche au premier plan n’est pas touchée par la liste', () => {
    const s = run([started('a'), listing()])
    expect(only(s, 'a').status).toBe('running')
    expect(runningBackground(s)).toBe(0)
  })

  it('écarte les tâches ambient (liste, task_started) et leurs événements suivants', () => {
    const s = run([
      listing(entry('w', { ambient: true }), entry('a')),
      started('x', { ambient: true }),
      progress('x'),
      notified('x', 'completed'),
    ])
    expect([...s.tasks.keys()]).toEqual(['a'])
    expect(runningBackground(s)).toBe(1)
  })

  it('relance du même task_id : nouveau run_id, la tâche repasse en cours', () => {
    const done = run([started('a'), notified('a', 'completed')])
    const again = run([started('a', { run_id: 'r2', is_backgrounded: true })], done, 5000)
    expect(only(again, 'a')).toMatchObject({ status: 'running', background: true, startedAt: 5000 })
    expect(only(again, 'a').endedAt).toBeUndefined()
    // La notification de l'ancien run, en retard, ne la termine pas.
    expect(only(reduceTasks(again, notified('a', 'completed'), 6000), 'a').status).toBe('running')
    // Une notification en double du même run (déjà finie) ne rouvre rien.
    expect(only(reduceTasks(done, started('a'), 6000), 'a').status).toBe('done')
    expect(only(run([notified('a', 'completed', { run_id: 'r2' })], again), 'a').status).toBe('done')
  })

  it('une relance par SendMessage (autre tool_use_id) garde l’appel Agent d’origine', () => {
    const done = run([started('a'), notified('a', 'completed')])
    const again = run([started('a', { run_id: 'r2', tool_use_id: 'tu-send' })], done, 5000)
    expect(only(again, 'a')).toMatchObject({ status: 'running', toolUseId: 'tu-a' })
  })

  it('garde les 50 plus récentes finies et toutes celles en cours', () => {
    const msgs: TaskMessage[] = [started('vivante')]
    for (let i = 0; i < FINISHED_KEPT + 10; i++) msgs.push(started(`t${i}`), notified(`t${i}`, 'completed'))
    const s = run(msgs)
    const ids = [...s.tasks.keys()]
    expect(ids).toHaveLength(FINISHED_KEPT + 1)
    expect(ids).toContain('vivante')
    expect(ids).not.toContain('t0')
    expect(ids).toContain(`t${FINISHED_KEPT + 9}`)
  })

  it('stopRunning arrête les tâches en cours seulement', () => {
    const s = stopRunning(run([started('a'), started('b'), notified('b', 'completed')]), 9000)
    expect(only(s, 'a')).toMatchObject({ status: 'stopped', endedAt: 9000 })
    expect(only(s, 'b').status).toBe('done')
    expect(stopRunning(s, 1)).toBe(s)
  })
})
