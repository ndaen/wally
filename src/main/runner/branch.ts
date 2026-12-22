/**
 * Branchement d'une session : « Modifier » un message (1.7.0) ou « Repartir d'ici » après une réponse
 * (1.8.0). PUR : aucune E/S. Mécanisme mesuré en réel (`spikes/edit/RESULTAT.md`, `spikes/fork/RESULTAT.md`) :
 * `query({ resume: S, forkSession: true, title, resumeSessionAt: <parentUuid du message écarté> })`, sans
 * `resumeSessionAt` pour tout garder. Jamais `resumeDropsTurn` : il refuse dès que plus d'un tour est jeté.
 * La session source n'est jamais touchée ; le fork prend un nouvel id (annoncé par `system/init`, comme `/clear`).
 */

export interface BranchPoint {
  /** Dernière entrée gardée (`resumeSessionAt`) ; absente : toute la session est gardée. */
  resumeAt?: string
}

export type BranchPointResult =
  | { ok: true; point: BranchPoint }
  | { ok: false; reason: 'unknown' | 'first' | 'compacted'; message: string }

const REFUSALS = {
  unknown: 'Impossible de créer une branche ici : le message est introuvable dans la session.',
  first:
    'Impossible de créer une branche ici : rien ne précède ce message. Démarre plutôt une nouvelle session.',
  compacted: 'Impossible de créer une branche ici : la conversation a été compactée depuis.',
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

/** Sorties de commandes et notifications : des entrées `user` que l'utilisateur n'a pas tapées. */
const NOT_TYPED = /^\s*<(?:local-command-std(?:out|err)|bash-std(?:out|err)|task-notification)>/

/** Texte d'une entrée faite seulement de texte ou d'images ; `null` sinon (un `tool_result`, par exemple). */
function plainText(entry: Entry): string | null {
  const content = entry.message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content) || content.length === 0) return null
  if (!content.every((b) => b && typeof b === 'object' && (b.type === 'text' || b.type === 'image')))
    return null
  return content.map((b) => (typeof b.text === 'string' ? b.text : '')).join('')
}

/** Un message tapé par l'utilisateur : prompt, `/commande` ou `!commande`. */
function isTyped(entry: Entry): boolean {
  if (entry.type !== 'user' || entry.isMeta || entry.isSidechain || entry.isCompactSummary) return false
  const text = plainText(entry)
  return text !== null && !NOT_TYPED.test(text)
}

/** L'avertissement que le CLI écrit juste avant une commande locale : il va avec elle, pas avec ce qui précède. */
const isCaveat = (entry: Entry | undefined): boolean =>
  entry?.isMeta === true && plainText(entry)?.trimStart().startsWith('<local-command-caveat>') === true

const isCompaction = (entry: Entry): boolean =>
  entry.isCompactSummary === true || (entry.type === 'system' && entry.subtype === 'compact_boundary')

/**
 * Où couper pour garder la session jusque juste avant `atUuid` (prompt, `/commande` ou `!commande`) ? Au
 * `parentUuid` de cette entrée, quel qu'il soit (assistant, attachment…), ou au-dessus de l'avertissement qui
 * précède une commande locale. Sans parent (premier message) : rien à garder. Une compaction écrite après :
 * refusé (le CLI l'accepterait). Un message « steer » n'est pas une entrée `user` ordinaire : introuvable, donc refusé.
 */
export function findBranchPoint(jsonl: string, atUuid: string): BranchPointResult {
  const caveats = new Map<string, Entry>()
  let target: Entry | undefined
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue
    let entry: Entry
    try {
      entry = JSON.parse(line) as Entry
    } catch {
      continue // dernière ligne en cours d'écriture
    }
    if (!target) {
      if (entry.uuid === atUuid && isTyped(entry)) target = entry
      else if (entry.uuid && isCaveat(entry)) caveats.set(entry.uuid, entry)
      continue
    }
    if (isCompaction(entry)) return { ok: false, reason: 'compacted', message: REFUSALS.compacted }
  }
  if (!target) return { ok: false, reason: 'unknown', message: REFUSALS.unknown }
  const caveat = target.parentUuid ? caveats.get(target.parentUuid) : undefined
  const resumeAt = (caveat ?? target).parentUuid
  if (!resumeAt) return { ok: false, reason: 'first', message: REFUSALS.first }
  return { ok: true, point: { resumeAt } }
}

const TITLE_LENGTH = 60

/** Titre d'un fork : le début de son premier message (sinon il porterait celui de la source) ; `undefined` sans texte. */
export function forkTitle(text: string): string | undefined {
  const chars = [...text.replace(/\s+/g, ' ').trim()] // par caractère : jamais un emoji coupé en deux
  if (chars.length <= TITLE_LENGTH) return chars.join('') || undefined
  const cut = chars.slice(0, TITLE_LENGTH).join('')
  const space = cut.lastIndexOf(' ')
  return `${(space > TITLE_LENGTH / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}
