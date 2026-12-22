import type { SessionSummary } from '@shared/model'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLatest } from '../composer/hooks'
import { replaceId } from './pins'
import { loadCollapsedForks, saveCollapsedForks } from './prefs'

/** Une ligne de la liste, hors recherche. */
export interface ForkRow {
  session: SessionSummary
  /** 0 : pas de source visible. */
  depth: number
  /** Nombre de branches sous elle, à tous les niveaux. */
  forks: number
  collapsed: boolean
  /** Repliée, et une de ses branches attend une réponse. */
  hiddenWaiting: boolean
}

/**
 * La source visible la plus proche de chaque session (une source archivée, masquée ou disparue est sautée).
 * `forkOf` vient d'un fichier : une session prise dans un cycle devient une racine.
 */
function visibleParents(
  visible: readonly SessionSummary[],
  all: readonly SessionSummary[],
): Map<string, string> {
  const sources = new Map(all.map((s) => [s.id, s.forkOf]))
  const shown = new Set(visible.map((s) => s.id))
  const parents = new Map<string, string>()
  for (const { id } of visible) {
    const seen = new Set([id])
    let nearest: string | undefined
    let source = sources.get(id)
    while (source && !seen.has(source)) {
      seen.add(source)
      if (shown.has(source)) nearest ??= source
      source = sources.get(source)
    }
    if (nearest && source !== id) parents.set(id, nearest)
  }
  return parents
}

/**
 * La liste en arbre : chaque branche sous sa source, groupes et frères classés par leur activité la plus
 * récente (branches comprises). Une session épinglée emmène ses branches dans « Épinglées » ; une branche
 * épinglée seule y va seule, avec les siennes.
 */
export function forkRows(
  visible: readonly SessionSummary[],
  all: readonly SessionSummary[],
  pinnedIds: readonly string[],
  collapsedIds: readonly string[],
): { pinned: ForkRow[]; rest: ForkRow[] } {
  const parents = visibleParents(visible, all)
  const pins = new Set(pinnedIds)
  const collapsed = new Set(collapsedIds)
  const underPin = (id: string): boolean => {
    for (let p = parents.get(id); p; p = parents.get(p)) if (pins.has(p)) return true
    return false
  }
  const roots: SessionSummary[] = []
  const children = new Map<string, SessionSummary[]>()
  for (const s of visible) {
    const parent = parents.get(s.id)
    if (!parent || (pins.has(s.id) && !underPin(s.id))) roots.push(s)
    else children.set(parent, [...(children.get(parent) ?? []), s])
  }

  interface Group {
    rows: ForkRow[]
    activity: number
    waiting: boolean
  }
  const byActivity = (a: Group, b: Group) => b.activity - a.activity
  const group = (session: SessionSummary, depth: number): Group => {
    const below = (children.get(session.id) ?? []).map((s) => group(s, depth + 1)).sort(byActivity)
    const forks = below.reduce((n, g) => n + 1 + (g.rows[0]?.forks ?? 0), 0)
    const waitingBelow = below.some((g) => g.waiting)
    const folded = forks > 0 && collapsed.has(session.id)
    const row = { session, depth, forks, collapsed: folded, hiddenWaiting: folded && waitingBelow }
    return {
      rows: folded ? [row] : [row, ...below.flatMap((g) => g.rows)],
      activity: Math.max(session.lastActivity, ...below.map((g) => g.activity)),
      waiting: waitingBelow || session.live?.status === 'waiting',
    }
  }
  const section = (sessions: SessionSummary[]) =>
    sessions
      .map((s) => group(s, 0))
      .sort(byActivity)
      .flatMap((g) => g.rows)
  return {
    pinned: section(roots.filter((s) => pins.has(s.id))),
    rest: section(roots.filter((s) => !pins.has(s.id))),
  }
}

/**
 * Ce qu'il faut déplier pour voir `id` : toutes ses sources. Sans s'arrêter aux épinglées : archivées,
 * masquées ou vues dans « Archivées », elles ne sont pas des racines.
 */
export function sourcesToReveal(sessions: readonly SessionSummary[], id: string): string[] {
  const sources = new Map(sessions.map((s) => [s.id, s.forkOf]))
  const chain = [id]
  for (let s = sources.get(id); s && !chain.includes(s); s = sources.get(s)) chain.push(s)
  return chain.slice(1)
}

/** Groupes de branches repliés, persistés dans le `localStorage`. Toutes les actions sont stables. */
export function useForkGroups(sessions: readonly SessionSummary[]) {
  const [collapsed, setCollapsed] = useState<readonly string[]>(loadCollapsedForks)
  useEffect(() => saveCollapsedForks(collapsed), [collapsed])
  const latest = useLatest(sessions)
  const toggle = useCallback(
    (id: string) => setCollapsed((ids) => (ids.includes(id) ? ids.filter((c) => c !== id) : [...ids, id])),
    [],
  )
  /** Session à montrer mais pas encore listée (clic sur une notification avant la fin du chargement). */
  const awaited = useRef<string | null>(null)
  /** Déplie les sources de cette session ; `self` : elle aussi (une branche vient de s'ouvrir sous elle). */
  const reveal = useCallback(
    (id: string, self = false) => {
      awaited.current = latest.current.some((s) => s.id === id) ? null : id
      const open = new Set(sourcesToReveal(latest.current, id))
      if (self) open.add(id)
      setCollapsed((ids) => (ids.some((c) => open.has(c)) ? ids.filter((c) => !open.has(c)) : ids))
    },
    [latest],
  )
  useEffect(() => {
    const id = awaited.current
    if (id && sessions.some((s) => s.id === id)) reveal(id)
  }, [sessions, reveal])
  /** `/clear` : le groupe de l'ancienne session devient celui de la nouvelle. */
  const follow = useCallback(
    (previous: string, next: string) => setCollapsed((ids) => replaceId(ids, previous, next)),
    [],
  )
  return { collapsed, toggle, reveal, follow }
}
