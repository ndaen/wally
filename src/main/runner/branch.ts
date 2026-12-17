/**
 * Branchement d'une session pour « éditer et renvoyer » (1.7.0). PUR : aucune E/S.
 * Mécanisme mesuré en réel (`spikes/edit/RESULTAT.md`) : `query({ resume: S, forkSession: true,
 * resumeSessionAt: <parentUuid du prompt>, resumeDropsTurn: <uuid du prompt> })`. La session
 * source n'est jamais touchée ; le fork prend un nouvel id (annoncé par `system/init`, comme `/clear`).
 */

/** Préfixe du refus de `resumeDropsTurn` (contrat de `sdk.d.ts`), dans `result.errors[0]` puis dans l'exception. */
export const BRANCH_REFUSAL = 'Resume rejected by --resume-drops-turn:'

/** Le refus est déterministe (la conversation a changé ou contient une compaction) : on n'insiste pas. */
export const BRANCH_REFUSED_MESSAGE =
  'Impossible de brancher ici : la conversation a changé depuis ce message, ou une compaction a eu lieu après lui. Rouvre la session et réessaie.'

/** Vrai si ce texte (erreur d'un `result` ou message d'exception) est le refus de `resumeDropsTurn`. */
export const isBranchRefusal = (text: string): boolean => text.includes(BRANCH_REFUSAL)

export interface BranchPoint {
  /** Dernière entrée de la chaîne qui précède le prompt : `resumeSessionAt`. */
  resumeAt: string
  /** Le prompt édité : `resumeDropsTurn`. */
  dropsTurn: string
}

export type BranchPointResult =
  | { ok: true; point: BranchPoint }
  | { ok: false; reason: 'unknown' | 'first' | 'compacted'; message: string }

const REFUSALS = {
  unknown: 'Ce message ne peut pas être modifié (introuvable dans la session).',
  first: 'Le premier message d’une session ne peut pas être modifié : démarre une nouvelle session.',
  compacted: 'Ce message précède une compaction : il ne peut plus être modifié.',
} as const

interface Entry {
  type?: string
  subtype?: string
  uuid?: string
  parentUuid?: string | null
  isMeta?: boolean
  isSidechain?: boolean
  isCompactSummary?: boolean
  message?: { content?: unknown }
}

/** Un vrai message de l'utilisateur : texte ou images (stockés en tableau de blocs), jamais un `tool_result`. */
function isHumanPrompt(entry: Entry): boolean {
  if (entry.type !== 'user' || entry.isMeta || entry.isSidechain || entry.isCompactSummary) return false
  const content = entry.message?.content
  if (typeof content === 'string') return true
  return (
    Array.isArray(content) &&
    content.length > 0 &&
    content.every((b) => b && typeof b === 'object' && (b.type === 'text' || b.type === 'image'))
  )
}

const isCompaction = (entry: Entry): boolean =>
  entry.isCompactSummary === true || (entry.type === 'system' && entry.subtype === 'compact_boundary')

/**
 * Où couper pour rejouer la session jusque juste avant `promptUuid` ? `parentUuid` de l'entrée du prompt,
 * quelle qu'elle soit (assistant, attachment…). Sans parent (premier prompt) : rien à garder. Une
 * compaction écrite après le prompt : le CLI refuse, on le dit avant de lancer quoi que ce soit.
 * Un message « steer » n'est pas une entrée `user` ordinaire : il est introuvable ici, donc refusé.
 */
export function findBranchPoint(jsonl: string, promptUuid: string): BranchPointResult {
  let prompt: Entry | undefined
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue
    let entry: Entry
    try {
      entry = JSON.parse(line) as Entry
    } catch {
      continue // dernière ligne en cours d'écriture
    }
    if (!prompt) {
      if (entry.uuid === promptUuid && isHumanPrompt(entry)) prompt = entry
      continue
    }
    if (isCompaction(entry)) return { ok: false, reason: 'compacted', message: REFUSALS.compacted }
  }
  if (!prompt) return { ok: false, reason: 'unknown', message: REFUSALS.unknown }
  if (!prompt.parentUuid) return { ok: false, reason: 'first', message: REFUSALS.first }
  return { ok: true, point: { resumeAt: prompt.parentUuid, dropsTurn: promptUuid } }
}
