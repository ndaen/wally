import { useCallback, useEffect, useState } from 'react'
import { loadPinned, savePinned } from './prefs'
import type { FilteredSession } from './sessions'

export function togglePin(pinned: readonly string[], id: string): string[] {
  return pinned.includes(id) ? pinned.filter((p) => p !== id) : [...pinned, id]
}

/** `/clear` : la nouvelle session prend la place de l'ancienne dans une liste d'ids (épingles, replis). */
export function replaceId(ids: readonly string[], previous: string, next: string): readonly string[] {
  if (!ids.includes(previous)) return ids
  return [...new Set(ids.map((id) => (id === previous ? next : id)))]
}

/** Section « Épinglées » en tête, le reste dans l'ordre reçu. */
export function splitPinned(
  items: FilteredSession[],
  pinned: readonly string[],
): { pinned: FilteredSession[]; rest: FilteredSession[] } {
  const set = new Set(pinned)
  return {
    pinned: items.filter((i) => set.has(i.session.id)),
    rest: items.filter((i) => !set.has(i.session.id)),
  }
}

/** Épingles persistées dans le `localStorage`. */
export function usePins() {
  const [pinned, setPinned] = useState<readonly string[]>(loadPinned)
  useEffect(() => savePinned(pinned), [pinned])
  const toggle = useCallback((id: string) => setPinned((ids) => togglePin(ids, id)), [])
  const follow = useCallback(
    (previous: string, next: string) => setPinned((ids) => replaceId(ids, previous, next)),
    [],
  )
  return { pinned, toggle, follow }
}
