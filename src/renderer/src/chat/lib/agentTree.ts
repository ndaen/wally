import type { AgentNode } from '@shared/model'

export interface AgentTreeNode {
  agent: AgentNode
  /** Retrait : 0 pour une racine. */
  level: number
  children: AgentTreeNode[]
}

export interface AgentTree {
  /** Agents en cours, arbre aplati dans l'ordre d'affichage. */
  running: AgentTreeNode[]
  /** Agents finis, arrêtés ou interrompus. */
  finished: AgentTreeNode[]
  /** Nombre d'agents en cours, de terminés (interrompus compris), et au total. */
  counts: { running: number; finished: number; total: number }
}

const byStart = (a: AgentNode, b: AgentNode): number =>
  (a.startedAt ?? Number.MAX_SAFE_INTEGER) - (b.startedAt ?? Number.MAX_SAFE_INTEGER) ||
  a.toolUseId.localeCompare(b.toolUseId)

/**
 * L'arbre des agents d'une session, depuis `Conversation.agents` (map plate) : le parent d'un agent
 * est `parentToolUseId` ; sans parent connu, l'agent est une racine. Deux groupes : en cours
 * (`running`) et terminés (le reste). Un agent reste dans le groupe de son statut, avec ses enfants
 * du même groupe seulement : un parent fini dont l'enfant tourne encore voit cet enfant en tête du
 * groupe « en cours », comme une racine.
 */
export function buildAgentTree(agents: Record<string, AgentNode>): AgentTree {
  const all = Object.values(agents)
  const isRunning = (a: AgentNode) => a.status === 'running'
  const group = (pick: (a: AgentNode) => boolean): AgentTreeNode[] => {
    const members = all.filter(pick)
    const ids = new Set(members.map((a) => a.toolUseId))
    const childrenOf = new Map<string, AgentNode[]>()
    const roots: AgentNode[] = []
    for (const agent of members) {
      const parent = agent.parentToolUseId
      if (parent && parent !== agent.toolUseId && ids.has(parent)) {
        const list = childrenOf.get(parent) ?? []
        list.push(agent)
        childrenOf.set(parent, list)
      } else roots.push(agent)
    }
    const seen = new Set<string>()
    // Parcours en profondeur avec une pile explicite : une chaîne d'agents très profonde (données
    // d'un transcript, non fiables) ne doit pas faire déborder la pile d'appels.
    const build = (root: AgentNode): AgentTreeNode => {
      const top: AgentTreeNode = { agent: root, level: 0, children: [] }
      const stack: AgentTreeNode[] = [top]
      seen.add(root.toolUseId)
      for (let node = stack.pop(); node; node = stack.pop()) {
        const kids = (childrenOf.get(node.agent.toolUseId) ?? [])
          .filter((c) => !seen.has(c.toolUseId))
          .sort(byStart)
        for (const c of kids) seen.add(c.toolUseId)
        node.children = kids.map((c) => ({ agent: c, level: node.level + 1, children: [] }))
        for (let k = node.children.length - 1; k >= 0; k--) stack.push(node.children[k] as AgentTreeNode)
      }
      return top
    }
    const nodes = roots.sort(byStart).map((r) => (seen.has(r.toolUseId) ? null : build(r)))
    const built = nodes.filter((n): n is AgentTreeNode => n !== null)
    // Un cycle de parents (données incohérentes) : ce qui reste devient racine plutôt que de disparaître.
    for (const agent of members.sort(byStart)) if (!seen.has(agent.toolUseId)) built.push(build(agent))
    return built
  }
  const running = group(isRunning)
  const finished = group((a) => !isRunning(a))
  const nRunning = all.filter(isRunning).length
  return {
    running,
    finished,
    counts: { running: nRunning, finished: all.length - nRunning, total: all.length },
  }
}

/** L'arbre aplati dans l'ordre d'affichage (parent puis enfants), sans récursion. */
export function flattenAgentTree(nodes: readonly AgentTreeNode[]): AgentTreeNode[] {
  const out: AgentTreeNode[] = []
  const stack = [...nodes].reverse()
  for (let n = stack.pop(); n; n = stack.pop()) {
    out.push(n)
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i] as AgentTreeNode)
  }
  return out
}
