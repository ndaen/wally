import type { TurnBlock } from '@shared/model'
import { describe, expect, it } from 'vitest'
import { groupBlocks, groupLabel, shortToolName } from './group'

let seq = 0
const tool = (name: string): TurnBlock => ({ type: 'tool', call: { id: `t${++seq}`, name, input: {} } })
const text: TurnBlock = { type: 'text', text: 'Je regarde.' }
const thinking: TurnBlock = { type: 'thinking', text: 'Hmm.' }

/** Résumé lisible : « text », « Read », ou « [Read Grep Read] » pour un groupe. */
const shape = (blocks: TurnBlock[]) =>
  groupBlocks(blocks).map((e) =>
    e.kind === 'group'
      ? `[${e.blocks.map(({ block }) => (block.type === 'tool' ? block.call.name : block.type)).join(' ')}]`
      : e.block.type === 'tool'
        ? e.block.call.name
        : e.block.type,
  )

describe('groupBlocks', () => {
  it('moins de 3 outils consécutifs : pas de groupe', () => {
    expect(shape([text, tool('Read'), tool('Grep'), text])).toEqual(['text', 'Read', 'Grep', 'text'])
  })
  it('3 outils et plus : un groupe, coupé par un texte', () => {
    expect(shape([tool('Read'), tool('Read'), tool('Grep'), text, tool('Bash')])).toEqual([
      '[Read Read Grep]',
      'text',
      'Bash',
    ])
  })
  it('les réflexions entre deux outils restent dans le groupe, pas celles du bord', () => {
    expect(shape([thinking, tool('Read'), thinking, tool('Grep'), tool('Glob'), thinking, text])).toEqual([
      'thinking',
      '[Read thinking Grep Glob]',
      'thinking',
      'text',
    ])
  })
  it('les réflexions ne comptent pas comme des outils', () => {
    expect(shape([tool('Read'), thinking, tool('Grep'), thinking])).toEqual([
      'Read',
      'thinking',
      'Grep',
      'thinking',
    ])
  })
  it('Agent, AskUserQuestion, ExitPlanMode et TodoWrite ne sont jamais regroupés et coupent la suite', () => {
    expect(
      shape([tool('Read'), tool('Read'), tool('Agent'), tool('Grep'), tool('Grep'), tool('Grep')]),
    ).toEqual(['Read', 'Read', 'Agent', '[Grep Grep Grep]'])
    expect(shape([tool('TodoWrite'), tool('Task'), tool('AskUserQuestion')])).toEqual([
      'TodoWrite',
      'Task',
      'AskUserQuestion',
    ])
  })
  it('garde les positions d’origine et une clé stable (premier outil)', () => {
    const blocks = [text, tool('Read'), tool('Read'), tool('Read')]
    const [, group] = groupBlocks(blocks)
    expect(group?.kind).toBe('group')
    if (group?.kind !== 'group') return
    expect(group.blocks.map((b) => b.index)).toEqual([1, 2, 3])
    expect(group.key).toBe(group.calls[0]?.id)
  })
})

describe('groupLabel', () => {
  it('compte par outil, dans l’ordre d’apparition', () => {
    const calls = ['Read', 'Grep', 'Read', 'Read', 'Grep', 'Read'].map((n) => ({ id: n, name: n, input: {} }))
    expect(groupLabel(calls)).toBe('6 actions · Read ×4 · Grep ×2')
    expect(groupLabel(calls.slice(0, 1))).toBe('1 action · Read')
  })
  it('raccourcit les outils MCP', () => {
    expect(shortToolName('mcp__linear__create_issue')).toBe('create_issue')
    expect(shortToolName('Bash')).toBe('Bash')
  })
})
