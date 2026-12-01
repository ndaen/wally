const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' })
const dayMonth = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' })
const dayMonthYear = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })

function startOfDay(t: number): number {
  const d = new Date(t)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/**
 * Date relative courte pour la liste des sessions, façon maquette :
 * « à l'instant », « 18 min », « 3 h », « hier », « lun. », « 12 nov. », « 12 nov. 2025 ».
 */
export function relativeTime(timestamp: number, now: number = Date.now()): string {
  const diff = now - timestamp
  if (diff < MINUTE) return 'à l’instant'
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min`
  const days = Math.round((startOfDay(now) - startOfDay(timestamp)) / DAY)
  if (days === 0) return `${Math.floor(diff / HOUR)} h`
  if (days === 1) return 'hier'
  if (days < 7) return weekday.format(timestamp)
  if (new Date(timestamp).getFullYear() === new Date(now).getFullYear()) return dayMonth.format(timestamp)
  return dayMonthYear.format(timestamp)
}
