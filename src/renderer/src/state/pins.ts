import { useCallback, useEffect, useState } from 'react'
import { loadPinned, savePinned } from './prefs'
import type { FilteredSession } from './sessions'

export function togglePin(pinned: readonly string[], id: string): string[] {
  return pinned.includes(id) ? pinned.filter((p) => p !== id) : [...pinned, id]
}

/** `/clear` : la nouvelle session prend la place de l'ancienne dans les épingles. */
export function followClearPin(pinned: readonly string[], previous: string, next: string): readonly string[] {
  if (!pinned.includes(previous)) return pinned
  return [...new Set(pinned.map((id) => (id === previous ? next : id)))]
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
    (previous: string, next: string) => setPinned((ids) => followClearPin(ids, previous, next)),
    [],
  )
  return { pinned, toggle, follow }
}
