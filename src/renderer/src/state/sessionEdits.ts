import type { Conversation, TranscriptItem } from '@shared/model'
import { absolutePath, normalizePath } from '../lib/path'

const EDIT_TOOLS: Record<string, string> = {
  Edit: 'file_path',
  MultiEdit: 'file_path',
  Write: 'file_path',
  NotebookEdit: 'notebook_path',
}

/**
 * Fichiers que Claude a modifiés dans cette session (Edit, Write… du fil principal et des
 * sous-agents), pour les distinguer dans les changements Git (spec §4 « Fichiers »).
 */
export function sessionEditedPaths(conversation: Conversation | null, homeDir: string): Set<string> {
  const paths = new Set<string>()
  if (!conversation) return paths
  const resolve = (raw: string) =>
    raw.startsWith('/') || raw.startsWith('~')
      ? absolutePath(raw, homeDir)
      : normalizePath(`${conversation.cwd}/${raw}`)
  const visit = (items: TranscriptItem[]) => {
    for (const item of items) {
      if (item.kind !== 'turn') continue
      for (const block of item.blocks) {
        if (block.type !== 'tool') continue
        const key = EDIT_TOOLS[block.call.name]
        const raw = key ? block.call.input[key] : undefined
        if (typeof raw === 'string' && raw && !block.call.result?.isError) paths.add(resolve(raw))
      }
    }
  }
  visit(conversation.items)
  for (const agent of Object.values(conversation.agents)) visit(agent.items)
  return paths
}
