import type { RunState } from '@shared/runner'
import { describe, expect, it } from 'vitest'
import { applyRunState } from './runs'

const state = (sessionId: string, over: Partial<RunState> = {}): RunState => ({
  sessionId,
  cwd: '/tmp',
  phase: 'idle',
  settings: {},
  requests: [],
  queue: [],
  tail: [],
  tasks: [],
  ...over,
})

describe('applyRunState', () => {
  it('un run qui remplace une session (/clear) retire l’ancienne entrée', () => {
    const before = applyRunState(new Map(), state('a'))
    const after = applyRunState(before, state('b', { replaces: 'a' }))
    expect([...after.keys()]).toEqual(['b'])
  })
})
