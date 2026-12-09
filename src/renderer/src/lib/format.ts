/** `/Users/<nom>/…` → `~/…` pour l'affichage. */
export const tildify = (path: string): string => path.replace(/^\/Users\/[^/]+(?=\/|$)/, '~')

/**
 * Nom court d'un modèle Claude : `claude-opus-4-5-20251101` → « Opus 4.5 ».
 * Un identifiant inconnu est rendu tel quel.
 */
export function modelLabel(model: string | undefined): string | null {
  if (!model) return null
  const m = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(model)
  if (!m?.[1] || !m[2]) return model
  const family = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase()
  return m[3] ? `${family} ${m[2]}.${m[3]}` : `${family} ${m[2]}`
}

/** Quotes simples : rien n'est interprété par le shell (`'` devient `'\''`). */
const shellQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`

/** Commande à coller dans un terminal pour reprendre la session (le sélecteur `/resume` ne liste pas tout, H1). */
export const resumeCommand = (cwd: string, sessionId: string): string =>
  `cd ${shellQuote(cwd)} && claude --resume ${shellQuote(sessionId)}`
