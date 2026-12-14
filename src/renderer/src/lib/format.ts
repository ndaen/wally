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

/** Caractères de contrôle C0, DEL, C1 et séparateurs de ligne Unicode : jamais en clair dans un terminal. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: détection volontaire des caractères de contrôle
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

/**
 * Quotes simples : rien n'est interprété par le shell (`'` devient `'\''`). Si la valeur contient un
 * caractère de contrôle (un ESC collé dans un terminal est exécuté ou réécrit la ligne), citation ANSI-C
 * `$'…'` (zsh, bash) avec ces caractères en octets UTF-8 `\xHH`.
 */
const shellQuote = (value: string): string => {
  if (!CONTROL_RE.test(value)) return `'${value.replaceAll("'", `'\\''`)}'`
  const body = Array.from(value, (ch) => {
    if (ch === '\\' || ch === "'") return `\\${ch}`
    if (!CONTROL_RE.test(ch)) return ch
    // Octets UTF-8 : `\xHH` d'un code > 0x7F sans cela serait un octet isolé, pas le caractère.
    return Array.from(new TextEncoder().encode(ch), (b) => `\\x${b.toString(16).padStart(2, '0')}`).join('')
  }).join('')
  return `$'${body}'`
}

/** Commande à coller dans un terminal pour reprendre la session (le sélecteur `/resume` ne liste pas tout, H1). */
export const resumeCommand = (cwd: string, sessionId: string): string =>
  `cd ${shellQuote(cwd)} && claude --resume ${shellQuote(sessionId)}`
