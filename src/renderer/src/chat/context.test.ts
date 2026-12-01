import type { RunTask } from '@shared/runner'
import { describe, expect, it, vi } from 'vitest'
import { TasksStore } from './context'

const task = (id: string, extra: Partial<RunTask> = {}): RunTask => ({
  id,
  kind: 'agent',
  toolUseId: `tu-${id}`,
  description: id,
  status: 'running',
  background: false,
  startedAt: 1,
  ...extra,
})

describe('TasksStore', () => {
  it('garde l’identité des tâches inchangées quand le run est renvoyé en entier', () => {
    const store = new TasksStore()
    store.set([task('a'), task('b')])
    const [a, b] = store.get()
    store.set([task('a'), task('b', { status: 'done' })])
    const [a2, b2] = store.get()
    expect(a2).toBe(a)
    expect(b2).not.toBe(b)
  })

  it('ne prévient personne quand rien n’a changé', () => {
    const store = new TasksStore()
    store.set([task('a')])
    const listener = vi.fn()
    const off = store.subscribe(listener)
    store.set([task('a')])
    expect(listener).not.toHaveBeenCalled()
    store.set([task('a', { lastTool: 'Read' })])
    expect(listener).toHaveBeenCalledTimes(1)
    off()
    store.set([])
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
