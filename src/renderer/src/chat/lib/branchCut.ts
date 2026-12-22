import type { TranscriptItem } from '@shared/model'

/**
 * « Repartir » de la réponse `turnId` : le premier message à écarter (`BranchRequest.atUuid`), `null` si rien
 * ne la suit (tout garder), `undefined` si on ne peut pas couper juste après elle : réponse absente, suivie
 * d'une autre réponse ou d'un message glissé dans le tour (`queued`). Les lignes d'événement ne comptent pas.
 */
export function branchCut(items: readonly TranscriptItem[], turnId: string): string | null | undefined {
  const at = items.findIndex((item) => item.kind === 'turn' && item.id === turnId)
  if (at < 0) return undefined
  const next = items.slice(at + 1).find((item) => item.kind !== 'notice')
  if (!next) return null
  if (next.kind === 'command' || (next.kind === 'prompt' && !next.queued)) return next.id
  return undefined
}

/**
 * Les réponses dont on ne peut pas repartir, en une clé texte : presque toujours vide, elle ne change pas
 * pendant qu'une réponse grandit, donc les lignes du fil ne se redessinent pas.
 */
export function unbranchableTurns(items: readonly TranscriptItem[]): string {
  const ids: string[] = []
  let previous: string | null = null
  for (const item of items) {
    if (item.kind === 'notice') continue
    const cuttable = item.kind === 'command' || (item.kind === 'prompt' && !item.queued)
    if (previous && !cuttable) ids.push(previous)
    previous = item.kind === 'turn' ? item.id : null
  }
  return ids.join(' ')
}
