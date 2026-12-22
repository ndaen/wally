import type { AgentNode, AgentStatus, Conversation, TranscriptItem, TurnBlock } from '@shared/model'
import type { RunState, RunTask } from '@shared/runner'

type Turn = Extract<TranscriptItem, { kind: 'turn' }>

/**
 * La conversation lue dans le JSONL, complétée par ce que le run n'y a pas encore écrit : le prompt
 * qui vient de partir et les blocs de la réponse en cours. Ce qui est déjà écrit vient toujours du
 * JSONL (un bloc par ligne : `turn.writtenBlocks`), si bien que le direct se fond dans l'historique
 * sans saut ni doublon, quel que soit l'ordre d'arrivée des deux mises à jour.
 *
 * Pure. `conversation` peut être `null` (session neuve dont le JSONL n'existe pas encore).
 */
export function withLive(
  conversation: Conversation | null,
  run: RunState | undefined,
  fallback: { sessionId: string; cwd: string },
): Conversation | null {
  if (!run || run.sessionId !== fallback.sessionId) return conversation
  const base: Conversation = conversation ?? {
    sessionId: fallback.sessionId,
    cwd: run.cwd || fallback.cwd,
    items: [],
    agents: {},
    startsAtCompaction: false,
  }

  const items = base.items
  const written = writtenCounts(items)
  const pending =
    run.pendingPrompt && !items.some((item) => item.id === run.pendingPrompt?.uuid) ? run.pendingPrompt : null

  const blocks: TurnBlock[] = []
  let firstMessageId: string | undefined
  for (const message of run.tail) {
    const already = written.get(message.messageId) ?? 0
    for (const { index, block } of message.blocks) {
      if (index < already || isEmpty(block)) continue
      blocks.push(block)
      firstMessageId ??= message.messageId
    }
  }

  // Commandes `!` : la commande tout de suite, sa sortie dès qu'elle est finie, jusqu'à ce que le JSONL l'ait.
  const shells = (run.shells ?? []).flatMap((s) => {
    const shown: TranscriptItem = {
      kind: 'command',
      id: s.uuid,
      name: '!',
      args: s.command,
      ...(s.output ? { output: s.output } : {}),
    }
    const written = items.find((item) => item.id === s.uuid)
    if (!written) return [shown]
    return written.kind === 'command' && written.output === undefined && s.output ? [shown] : []
  })

  const steers = (run.steered ?? []).filter((s) => !items.some((item) => item.id === s.uuid))

  if (!pending && blocks.length === 0 && steers.length === 0 && shells.length === 0) return conversation

  const known = new Set(items.map((item) => item.id))
  const next = items.map((item) => shells.find((s) => s.id === item.id) ?? item)
  if (pending) {
    next.push({ kind: 'prompt', id: pending.uuid, text: pending.text, images: pending.images })
  }
  if (blocks.length > 0) {
    const last = next[next.length - 1]
    if (!pending && last?.kind === 'turn') {
      // La réponse en cours prolonge le tour déjà écrit : même élément, même clé de rendu.
      next[next.length - 1] = { ...last, blocks: [...last.blocks, ...blocks] } satisfies Turn
    } else {
      next.push({ kind: 'turn', id: `live:${firstMessageId}`, blocks })
    }
  }
  // Messages glissés dans le tour (steer) : après ce que Claude a déjà écrit, avant la suite.
  for (const s of steers)
    next.push({ kind: 'prompt', id: s.uuid, text: s.text, images: s.images, queued: true })
  for (const s of shells) if (!known.has(s.id)) next.push(s)
  return { ...base, items: next }
}

/** Blocs déjà écrits par message API, sur tous les tours (un message peut chevaucher deux tours). */
function writtenCounts(items: readonly TranscriptItem[]): Map<string, number> {
  const counts = new Map<string, number>()
  // Seuls les derniers tours peuvent concerner le direct : inutile de tout parcourir.
  for (let i = items.length - 1, seen = 0; i >= 0 && seen < 4; i--) {
    const item = items[i]
    if (item?.kind !== 'turn') continue
    seen++
    for (const [id, n] of Object.entries(item.writtenBlocks ?? {})) counts.set(id, (counts.get(id) ?? 0) + n)
  }
  return counts
}

const isEmpty = (block: TurnBlock): boolean =>
  (block.type === 'text' || block.type === 'thinking') && !block.text.trim()

/**
 * Les tâches du run posées sur les agents lus dans les fichiers : ce que le flux sait avant le
 * fichier (statut, jetons, début), et un nœud provisoire pour un agent que le fichier n'a pas encore.
 * Une tâche en cours l'emporte toujours (un agent relancé retravaille alors que son fichier dit « fini ») ;
 * une tâche finie cède au fichier quand il dit déjà « fini » ou « arrêté », et prime sinon (y compris sur
 * « interrompu », qui ne veut rien dire tant que le run est vivant).
 *
 * Pure. Renvoie `conversation` telle quelle s'il n'y a rien à changer.
 */
export function withLiveAgents(
  conversation: Conversation | null,
  run: RunState | undefined,
): Conversation | null {
  // Un run fermé (sur erreur) ne dit plus rien d'un agent : les fichiers font foi.
  if (!conversation || !run || run.phase === 'closed' || run.sessionId !== conversation.sessionId) {
    return conversation
  }
  const agentTasks = run.tasks.filter((t) => t.kind === 'agent' && t.toolUseId)
  if (agentTasks.length === 0) return conversation
  const byId = new Map(run.tasks.map((t) => [t.id, t]))

  let agents = conversation.agents
  const set = (node: AgentNode) => {
    if (agents === conversation.agents) agents = { ...agents }
    agents[node.toolUseId] = node
  }

  for (const task of agentTasks) {
    const toolUseId = task.toolUseId as string
    // Un agent relancé (SendMessage) ou repris dans un autre processus porte un autre `toolUseId` :
    // le nœud du fichier se reconnaît à son `agentId`.
    const file = agents[toolUseId] ?? Object.values(agents).find((a) => a.agentId === task.id)
    if (!file) {
      const parentToolUseId = task.parentTaskId ? byId.get(task.parentTaskId)?.toolUseId : undefined
      const parent = parentToolUseId ? agents[parentToolUseId] : undefined
      set({
        toolUseId,
        agentId: task.id,
        ...(task.agentType ? { agentType: task.agentType } : {}),
        description: task.description,
        status: taskStatus(task),
        depth: parent ? parent.depth + 1 : 1,
        ...(parentToolUseId ? { parentToolUseId } : {}),
        background: task.background,
        startedAt: task.startedAt,
        ...(task.endedAt !== undefined ? { endedAt: task.endedAt } : {}),
        ...(task.usage ? { usage: task.usage } : {}),
        items: [],
      })
      continue
    }
    // Une tâche en cours l'emporte toujours ; un fichier fini ne fait foi que face à une tâche finie.
    const settled = file.status === 'done' || file.status === 'stopped'
    const status: AgentStatus =
      task.status === 'running' ? 'running' : settled ? file.status : taskStatus(task)
    const endedAt = status === 'running' ? undefined : (file.endedAt ?? task.endedAt)
    const usage = file.usage ?? task.usage
    const startedAt = file.startedAt ?? task.startedAt
    const background = file.background || task.background
    if (
      status === file.status &&
      endedAt === file.endedAt &&
      usage === file.usage &&
      startedAt === file.startedAt &&
      background === file.background
    ) {
      continue
    }
    const { endedAt: _previousEnd, ...rest } = file
    set({
      ...rest,
      status,
      background,
      startedAt,
      ...(endedAt !== undefined ? { endedAt } : {}),
      ...(usage ? { usage } : {}),
    })
  }
  return agents === conversation.agents ? conversation : { ...conversation, agents }
}

const taskStatus = (task: RunTask): AgentStatus =>
  task.status === 'running' ? 'running' : task.status === 'done' ? 'done' : 'stopped'
