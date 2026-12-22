import type { TranscriptItem } from '@shared/model'
import { describe, expect, it } from 'vitest'
import { branchCut, unbranchableTurns } from './branchCut'

const prompt = (id: string, queued?: true): TranscriptItem => ({
  kind: 'prompt',
  id,
  text: id,
  images: [],
  ...(queued ? { queued } : {}),
})
const turn = (id: string): TranscriptItem => ({ kind: 'turn', id, blocks: [] })
const notice = (id: string): TranscriptItem => ({ kind: 'notice', id, text: id })
const command: TranscriptItem = { kind: 'command', id: 'c', name: '/context' }
const compaction: TranscriptItem = { kind: 'compaction', id: 'k', summary: '' }

describe('branchCut', () => {
  it('dernière réponse : tout garder, même suivie d’un événement', () => {
    expect(branchCut([prompt('p'), turn('t')], 't')).toBeNull()
    expect(branchCut([prompt('p'), turn('t'), notice('n')], 't')).toBeNull()
  })
  it('réponse suivie d’un message ou d’une commande : couper avant', () => {
    expect(branchCut([turn('t'), prompt('p'), turn('u')], 't')).toBe('p')
    expect(branchCut([turn('t'), notice('n'), prompt('p')], 't')).toBe('p')
    expect(branchCut([turn('t'), command], 't')).toBe('c')
  })
  it('message glissé, autre réponse, compaction ou réponse absente : impossible', () => {
    for (const next of [prompt('q', true), turn('u'), compaction])
      expect(branchCut([turn('t'), next], 't')).toBeUndefined()
    expect(branchCut([prompt('p')], 'p')).toBeUndefined()
    expect(branchCut([], 't')).toBeUndefined()
  })
})

describe('unbranchableTurns', () => {
  it('dit la même chose que branchCut', () => {
    const items = [turn('a'), prompt('p'), turn('b'), prompt('q', true), turn('c'), notice('n'), turn('d')]
    const blocked = items.filter((i) => i.kind === 'turn' && branchCut(items, i.id) === undefined)
    expect(unbranchableTurns(items)).toBe(blocked.map((i) => i.id).join(' '))
    expect(unbranchableTurns(items)).toBe('b c')
  })
})
