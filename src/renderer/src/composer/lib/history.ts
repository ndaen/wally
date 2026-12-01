/**
 * Historique des prompts avec ↑/↓ (48), comme au terminal. Pur.
 *
 * `index` vaut -1 sur le brouillon, 0 sur le prompt le plus récent, etc. Le brouillon est mis de côté
 * à la première remontée et rendu quand on redescend tout en bas.
 */

export interface HistoryNav {
  index: number
  draft: string
}

export const HISTORY_START: HistoryNav = { index: -1, draft: '' }

/**
 * Un pas dans l'historique ; `null` s'il n'y a rien de ce côté (la touche garde alors son effet
 * normal). `history` : le plus récent d'abord.
 */
export function stepHistory(
  nav: HistoryNav,
  history: readonly string[],
  current: string,
  direction: 'up' | 'down',
): { nav: HistoryNav; text: string } | null {
  if (direction === 'up') {
    const index = nav.index + 1
    const text = history[index]
    if (text === undefined) return null
    return { nav: { index, draft: nav.index === -1 ? current : nav.draft }, text }
  }
  if (nav.index < 0) return null
  const index = nav.index - 1
  if (index === -1) return { nav: { index, draft: '' }, text: nav.draft }
  return { nav: { index, draft: nav.draft }, text: history[index] ?? '' }
}

/** Le curseur est sur la première ligne du texte. */
export function onFirstLine(text: string, caret: number): boolean {
  return !text.slice(0, caret).includes('\n')
}

/** Le curseur est sur la dernière ligne du texte. */
export function onLastLine(text: string, caret: number): boolean {
  return !text.slice(caret).includes('\n')
}
