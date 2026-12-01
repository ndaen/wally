import type { ToolCall, TurnBlock } from '@shared/model'

/**
 * Regroupement des outils qui se suivent dans un tour (fonction 26) : à partir de `GROUP_MIN`
 * outils consécutifs, une seule ligne repliable « 6 actions · Read ×4 · Grep ×2 ».
 *
 * - Les réflexions glissées entre deux outils restent dans le groupe (thinking entrelacé) ;
 *   un texte de Claude, lui, coupe le groupe.
 * - Les outils qui parlent à l'utilisateur ou lancent un agent ne sont jamais regroupés.
 */

export const GROUP_MIN = 3

const NEVER_GROUPED = new Set(['Agent', 'Task', 'AskUserQuestion', 'ExitPlanMode', 'TodoWrite'])

export interface IndexedBlock {
  block: TurnBlock
  /** Position dans `turn.blocks` : clé stable, les blocs ne font que s'ajouter. */
  index: number
}

export type BlockEntry =
  | ({ kind: 'block' } & IndexedBlock)
  | { kind: 'group'; key: string; blocks: IndexedBlock[]; calls: ToolCall[] }

export function isGroupable(block: TurnBlock): block is Extract<TurnBlock, { type: 'tool' }> {
  return block.type === 'tool' && !NEVER_GROUPED.has(block.call.name)
}

export function groupBlocks(blocks: TurnBlock[], min = GROUP_MIN): BlockEntry[] {
  const out: BlockEntry[] = []
  let i = 0
  while (i < blocks.length) {
    const first = blocks[i]
    if (!first) break
    if (!isGroupable(first)) {
      out.push({ kind: 'block', block: first, index: i })
      i++
      continue
    }
    // La suite s'étend sur les outils regroupables et les réflexions, et finit sur un outil.
    let lastTool = i
    const calls: ToolCall[] = []
    for (let j = i; j < blocks.length; j++) {
      const block = blocks[j]
      if (!block) break
      if (isGroupable(block)) {
        calls.push(block.call)
        lastTool = j
      } else if (block.type !== 'thinking') break
    }
    const run: IndexedBlock[] = []
    for (let j = i; j <= lastTool; j++) {
      const block = blocks[j]
      if (block) run.push({ block, index: j })
    }
    if (calls.length >= min) out.push({ kind: 'group', key: calls[0]?.id ?? String(i), blocks: run, calls })
    else for (const item of run) out.push({ kind: 'block', ...item })
    i = lastTool + 1
  }
  return out
}

/** Nom court d'un outil MCP : `mcp__linear__create_issue` → `create_issue`. */
export function shortToolName(name: string): string {
  const mcp = /^mcp__.+?__(.+)$/.exec(name)
  return mcp?.[1] ?? name
}

/** « 6 actions · Read ×4 · Grep ×2 », les outils dans l'ordre de leur première apparition. */
export function groupLabel(calls: ToolCall[]): string {
  const counts = new Map<string, number>()
  for (const call of calls) {
    const name = shortToolName(call.name)
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const parts = [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name))
  return [`${calls.length} ${calls.length > 1 ? 'actions' : 'action'}`, ...parts].join(' · ')
}
