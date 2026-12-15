/**
 * Reconnaît une commande shell dans un texte affiché (code en ligne, bloc de code), pour lui
 * proposer « copier » et « ! ». Volontairement prudent : mieux vaut rater une commande que
 * proposer d'exécuter un nom de fichier. Pur.
 */

/** Exécutables courants ; la liste est courte et s'étend ici. */
const EXECUTABLES = new Set([
  'npm', 'npx', 'pnpm', 'yarn', 'bun', 'node', 'deno', 'git', 'gh', 'brew', 'cd', 'ls', 'cat', 'curl',
  'docker', 'make', 'python', 'python3', 'pip', 'pip3', 'cargo', 'go', 'swift', 'xcodebuild', 'claude',
  'rtk', 'sudo', 'mkdir', 'rm', 'cp', 'mv', 'chmod', 'open', 'echo', 'export', 'tsc', 'vitest', 'biome',
]) // biome-ignore format: liste compacte

const SHELL_LANGS = new Set(['bash', 'sh', 'zsh', 'shell', 'console', 'terminal'])

/** Caractères de contrôle et de direction (bidi) invisibles : le texte affiché pourrait mentir (Trojan Source). */
const HIDDEN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: détecter justement ces caractères
  /[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\u00ad\u2028\u2029\u2060-\u2064\ufeff\u{e0000}-\u{e007f}]/u
const SCRIPT_EXT = /\.(sh|bash|zsh|command|py|rb|pl|mjs|cjs)$/i

/** Une seule ligne qui commence par un exécutable connu suivi d'un argument, ou par un `./script`. */
export function isCommand(text: string): boolean {
  const line = text.trim()
  if (!line || line.includes('\n') || HIDDEN.test(line) || /^[a-z][\w+.-]*:\/\//i.test(line)) return false
  const [first = '', ...rest] = line.split(/\s+/)
  if (/^\.\/[\w./-]*\w$/.test(first)) return rest.length > 0 || SCRIPT_EXT.test(first)
  return EXECUTABLES.has(first) && rest.length > 0
}

/**
 * La commande d'un bloc de code, ou `null` s'il n'est pas un bloc shell. Retire le `$ ` de tête.
 * Une commande multi-ligne est renvoyée telle quelle (copiable) ; seul `isCommand` dit si elle
 * peut aller dans la barre de prompt.
 */
export function shellCommandOf(code: string, lang: string | undefined): string | null {
  if (!lang || !SHELL_LANGS.has(lang.toLowerCase())) return null
  const text = code.trimEnd().replace(/^[ \t]*\$[ \t]+/gm, '')
  return text.trim() ? text : null
}
