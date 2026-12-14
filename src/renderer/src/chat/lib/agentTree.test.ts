import type { AgentNode } from '@shared/model'
import { describe, expect, it } from 'vitest'
import { buildAgentTree, flattenAgentTree } from './agentTree'

const node = (toolUseId: string, extra: Partial<AgentNode> = {}): AgentNode => ({
  toolUseId,
  agentId: `id-${toolUseId}`,
  status: 'done',
  depth: 1,
  background: false,
  items: [],
  ...extra,
})
const map = (...nodes: AgentNode[]) => Object.fromEntries(nodes.map((n) => [n.toolUseId, n]))
const ids = (nodes: ReturnType<typeof flattenAgentTree>) =>
  nodes.map((n) => `${n.level}:${n.agent.toolUseId}`)

describe('arbre des agents', () => {
  it('session sans agent : deux groupes vides', () => {
    const tree = buildAgentTree({})
    expect(tree.running).toEqual([])
    expect(tree.finished).toEqual([])
    expect(tree.counts).toEqual({ running: 0, finished: 0, total: 0 })
  })

  it('racines puis enfants, triés par début', () => {
    const tree = buildAgentTree(
      map(
        node('b', { startedAt: 20 }),
        node('a', { startedAt: 10 }),
        node('b2', { startedAt: 40, parentToolUseId: 'b' }),
        node('b1', { startedAt: 30, parentToolUseId: 'b' }),
      ),
    )
    expect(ids(flattenAgentTree(tree.finished))).toEqual(['0:a', '0:b', '1:b1', '1:b2'])
  })

  it('en cours / terminés, interrompu compris dans les terminés', () => {
    const tree = buildAgentTree(
      map(
        node('a', { status: 'running', startedAt: 1 }),
        node('b', { status: 'unknown', startedAt: 2 }),
        node('c', { status: 'stopped', startedAt: 3 }),
        node('d', { status: 'done', startedAt: 4 }),
      ),
    )
    expect(ids(flattenAgentTree(tree.running))).toEqual(['0:a'])
    expect(ids(flattenAgentTree(tree.finished))).toEqual(['0:b', '0:c', '0:d'])
    expect(tree.counts).toEqual({ running: 1, finished: 3, total: 4 })
  })

  it('un enfant qui tourne sous un parent fini passe en tête des agents en cours', () => {
    const tree = buildAgentTree(
      map(node('p', { startedAt: 1 }), node('c', { status: 'running', startedAt: 2, parentToolUseId: 'p' })),
    )
    expect(ids(flattenAgentTree(tree.running))).toEqual(['0:c'])
    expect(ids(flattenAgentTree(tree.finished))).toEqual(['0:p'])
  })

  it('parent inconnu ou cycle : pas de boucle infinie', () => {
    const tree = buildAgentTree(
      map(
        node('x', { parentToolUseId: 'absent' }),
        node('y', { parentToolUseId: 'z' }),
        node('z', { parentToolUseId: 'y' }),
      ),
    )
    expect(flattenAgentTree(tree.finished).map((n) => n.agent.toolUseId)).toEqual(['x', 'y', 'z'])
    expect(tree.counts.total).toBe(3)
  })

  it('une chaîne très profonde ne fait pas déborder la pile', () => {
    const N = 50_000
    const nodes = Array.from({ length: N }, (_, i) =>
      node(`n${i}`, { startedAt: i, ...(i > 0 ? { parentToolUseId: `n${i - 1}` } : {}) }),
    )
    const tree = buildAgentTree(map(...nodes))
    const flat = flattenAgentTree(tree.finished)
    expect(flat).toHaveLength(N)
    expect(flat.at(-1)?.level).toBe(N - 1)
  })
})
