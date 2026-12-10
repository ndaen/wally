import { type CommandOption, isMentionablePath } from '@shared/runner'

/**
 * Déclencheurs de la barre de prompt : `@` ouvre la liste des fichiers (35), `/` celle des commandes
 * (36). Pur : tout se calcule à partir du texte et de la position du curseur.
 */

export type TriggerKind = 'file' | 'command'

export interface Trigger {
  kind: TriggerKind
  /** Position du `@` ou du `/`. */
  start: number
  /** Fin du mot (premier blanc après le curseur, ou fin du texte) : ce que la complétion remplace. */
  end: number
  /** Ce qui est tapé entre le déclencheur et le curseur. */
  query: string
}

const isBlank = (char: string | undefined): boolean => char !== undefined && /\s/.test(char)

/**
 * Le déclencheur sous le curseur, s'il y en a un :
 * - `@` en début de mot (début du texte ou après un blanc) : une adresse `a@b` ne déclenche rien ;
 * - `/` au tout début du prompt seulement, comme au terminal.
 * Le curseur doit être après le signe, dans le même mot.
 */
export function findTrigger(text: string, caret: number): Trigger | null {
  if (caret <= 0 || caret > text.length) return null
  let start = caret
  while (start > 0 && !isBlank(text[start - 1])) start--
  if (start === caret) return null
  let end = caret
  while (end < text.length && !isBlank(text[end])) end++
  const sign = text[start]
  if (sign === '@') {
    // `@"chemin avec espaces"` déjà inséré (guillemet fermant plus loin, même ligne) : le curseur est
    // dans une mention complète, pas devant un mot partiel à compléter.
    if (text[start + 1] === '"') {
      // Le guillemet fermant est le premier suivant, et seulement s'il termine le mot (blanc ou fin).
      const close = text.indexOf('"', start + 2)
      if (
        close !== -1 &&
        (close + 1 === text.length || isBlank(text[close + 1])) &&
        !text.slice(start, close).includes('\n')
      )
        return null
    }
    return { kind: 'file', start, end, query: text.slice(start + 1, caret) }
  }
  if (sign === '/' && start === 0) return { kind: 'command', start, end, query: text.slice(1, caret) }
  return null
}

/** Remplace le mot du déclencheur par `insert` suivi d'un espace ; rend le texte et le curseur. */
export function applyCompletion(
  text: string,
  trigger: Trigger,
  insert: string,
): { text: string; caret: number } {
  const before = text.slice(0, trigger.start)
  const after = text.slice(trigger.end)
  const spaced = after.startsWith(' ') ? insert : `${insert} `
  return { text: `${before}${spaced}${after}`, caret: before.length + insert.length + 1 }
}

/** `@chemin`, entre guillemets si le chemin contient un blanc (le CLI accepte `@"…"`) ; `null` si le chemin n'est pas mentionnable (voir `isMentionablePath`). */
export function mentionFor(path: string): string | null {
  if (!isMentionablePath(path)) return null
  return /\s/.test(path) ? `@"${path}"` : `@${path}`
}

/**
 * Commandes dont le nom (ou un alias) commence par la saisie, puis celles qui la contiennent ;
 * l'ordre du catalogue est gardé dans chaque groupe.
 */
export function filterCommands(commands: CommandOption[], query: string): CommandOption[] {
  const q = query.toLowerCase()
  if (!q) return commands
  const names = (c: CommandOption) => [c.name, ...(c.aliases ?? [])].map((n) => n.toLowerCase())
  const prefix = commands.filter((c) => names(c).some((n) => n.startsWith(q)))
  const inside = commands.filter((c) => !prefix.includes(c) && names(c).some((n) => n.includes(q)))
  return [...prefix, ...inside]
}
