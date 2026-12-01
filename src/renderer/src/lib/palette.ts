/** Classement des entrées de la palette ⌘K (pur, testé). */

/** Minuscules sans accents : « Écran » et « ecran » se valent. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('fr')
}

/**
 * Pertinence d'un texte pour une requête, 0 si rien ne correspond. Début du texte > début de mot >
 * sous-chaîne > lettres dans l'ordre (frappe abrégée).
 */
export function matchScore(text: string, query: string): number {
  const q = normalize(query.trim())
  if (!q) return 1
  const t = normalize(text)
  if (t.startsWith(q)) return 4
  if (new RegExp(`(^|[^\\p{L}\\p{N}])${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').test(t)) return 3
  if (t.includes(q)) return 2
  let from = 0
  for (const ch of q) {
    const at = t.indexOf(ch, from)
    if (at < 0) return 0
    from = at + 1
  }
  return 1
}

/** Garde les éléments qui correspondent, les plus pertinents d'abord (ordre d'origine à égalité). */
export function rankBy<T>(items: T[], query: string, text: (item: T) => string): T[] {
  if (!query.trim()) return items
  return items
    .map((item, index) => ({ item, index, score: matchScore(text(item), query) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((r) => r.item)
}
