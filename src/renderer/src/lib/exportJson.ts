import type { Conversation, TranscriptItem } from '@shared/model'

/** Export JSON : le modèle du chat tel quel, sans l'état interne du direct (`writtenBlocks`). */

function publicItem(item: TranscriptItem): TranscriptItem {
  if (item.kind !== 'turn') return item
  const { writtenBlocks: _internal, ...rest } = item
  return rest
}

export function conversationJson(
  conversation: Conversation,
  options: { title: string; now?: number },
): string {
  const agents = Object.fromEntries(
    Object.entries(conversation.agents).map(([id, agent]) => [
      id,
      { ...agent, items: agent.items.map(publicItem) },
    ]),
  )
  const data = {
    title: options.title.replace(/\s+/g, ' ').trim() || 'Conversation',
    exportedAt: new Date(options.now ?? Date.now()).toISOString(),
    sessionId: conversation.sessionId,
    cwd: conversation.cwd,
    startsAtCompaction: conversation.startsAtCompaction,
    items: conversation.items.map(publicItem),
    agents,
  }
  return `${JSON.stringify(data, null, 2)}\n`
}
