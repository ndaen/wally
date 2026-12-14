/** Mise en forme des petits libellés du chat : modèle, heure, durée, nettoyage des sorties. */

const FAMILIES: Record<string, string> = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable' }

/**
 * Libellé court d'un modèle : `claude-opus-4-5-20251101` → « Opus 4.5 », `claude-3-7-sonnet-20250219`
 * → « Sonnet 3.7 », `haiku` → « Haiku ». `null` pour les modèles à ne pas afficher (`<synthetic>`, `inherit`).
 */
export function formatModel(model: string | undefined | null): string | null {
  if (!model) return null
  const raw = model.trim()
  if (!raw || raw === '<synthetic>' || raw === 'inherit' || raw === 'default') return null
  const long = /\[1m\]$/i.test(raw) ? ' (1M)' : ''
  const id = raw.replace(/\[1m\]$/i, '').toLowerCase()
  if (FAMILIES[id]) return `${FAMILIES[id]}${long}`

  const modern = /^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2})(?=$|-))?/.exec(id)
  if (modern?.[1] && modern[2]) {
    return `${FAMILIES[modern[1]]} ${modern[2]}${modern[3] ? `.${modern[3]}` : ''}${long}`
  }
  const legacy = /^claude-(\d+)(?:-(\d{1,2}))?-(opus|sonnet|haiku)/.exec(id)
  if (legacy?.[1] && legacy[3]) {
    return `${FAMILIES[legacy[3]]} ${legacy[1]}${legacy[2] ? `.${legacy[2]}` : ''}${long}`
  }
  return raw
}

const clock = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })
const dayMonth = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' })
const dayMonthYear = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })

/** « 10:42 » le jour même, « 28 nov. 10:42 » sinon, l'année si elle diffère. */
export function formatClock(timestamp: number | undefined, now: number = Date.now()): string | null {
  if (timestamp === undefined || !Number.isFinite(timestamp)) return null
  const date = new Date(timestamp)
  const today = new Date(now)
  const time = clock.format(date)
  if (date.toDateString() === today.toDateString()) return time
  if (date.getFullYear() === today.getFullYear()) return `${dayMonth.format(date)} ${time}`
  return `${dayMonthYear.format(date)} ${time}`
}

/** « 850 ms », « 45 s », « 2 min 05 s », « 1 h 02 min ». */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min ${String(seconds % 60).padStart(2, '0')} s`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`
}

export function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n > 1 ? pluralForm : singular}`
}

const ESC = String.fromCharCode(27)
const BEL = String.fromCharCode(7)
/** Séquences ANSI : couleurs (CSI) et titres/liens de terminal (OSC). */
const ANSI_RE = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]|${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, 'g')

export function stripAnsi(text: string): string {
  return text.includes(ESC) ? text.replace(ANSI_RE, '') : text
}

/**
 * Texte d'un résultat d'outil tel qu'on veut le lire : sans les `<system-reminder>` ajoutés par le
 * CLI, sans les balises `<tool_use_error>`, sans codes ANSI, sans blancs de fin.
 */
export function cleanToolText(text: string): string {
  return stripReminders(stripAnsi(text))
    .replace(/<\/?tool_use_error>/g, '')
    .trimEnd()
}

/** Retire les `<system-reminder>…</system-reminder>` ; une balise non fermée reste. Linéaire. */
export function stripReminders(text: string): string {
  const open = '<system-reminder>'
  const close = '</system-reminder>'
  let out = ''
  let from = 0
  for (;;) {
    const start = text.indexOf(open, from)
    if (start < 0) break
    const end = text.indexOf(close, start + open.length)
    if (end < 0) break
    out += text.slice(from, start)
    from = end + close.length
  }
  return from === 0 ? text : out + text.slice(from)
}

/** Les `max` premières lignes d'un texte, et le nombre de lignes au total. */
export function headLines(text: string, max: number): { head: string; total: number } {
  let index = -1
  let lines = 0
  while (lines < max) {
    index = text.indexOf('\n', index + 1)
    if (index < 0) break
    lines++
  }
  if (index < 0) return { head: text, total: countLines(text) }
  return { head: text.slice(0, index), total: countLines(text) }
}

export function countLines(text: string): number {
  if (!text) return 0
  let n = 1
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) n++
  return n
}

/** Première ligne non vide, pour les aperçus d'une ligne. */
export function firstLine(text: string): string {
  for (const line of text.split('\n', 20)) {
    const trimmed = line.trim()
    if (trimmed) return trimmed
  }
  return ''
}

/** Seules les images locales (`wally-file:`) et incorporées (`data:`) se chargent d'elles-mêmes. */
export const isAutoLoadedImage = (src: string): boolean => /^(wally-file|data):/i.test(src)
