import { type RefObject, useEffect, useRef } from 'react'

/** La dernière valeur d'une prop, lue dans un effet ou un écouteur sans les relancer à chaque rendu. */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value)
  ref.current = value
  return ref
}

/**
 * Raccourcis d'une touche dans une carte de demande (`1`, `2`, `3`…), actifs quand le focus est dans
 * la carte mais pas dans un champ de saisie. Une touche absente ou `undefined` ne fait rien.
 */
export function useCardKeys(
  ref: RefObject<HTMLElement | null>,
  keys: Record<string, (() => void) | undefined>,
): void {
  const latest = useLatest(keys)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      if (e.target instanceof Element && e.target.closest('input, textarea')) return
      const action = latest.current[e.key]
      if (!action) return
      e.preventDefault()
      action()
    }
    el.addEventListener('keydown', onKey)
    return () => el.removeEventListener('keydown', onKey)
  }, [ref, latest])
}

/**
 * Ferme un menu ou un panneau quand le focus quitte `ref` (clic ailleurs, Tab) : c'est le focus qui
 * fait foi, le menu ouvert ayant toujours le focus.
 */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, onDismiss: () => void): void {
  const latest = useLatest(onDismiss)
  useEffect(() => {
    const el = ref.current
    if (!open || !el) return
    const onFocusOut = (e: FocusEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) latest.current()
    }
    el.addEventListener('focusout', onFocusOut)
    return () => el.removeEventListener('focusout', onFocusOut)
  }, [ref, open, latest])
}
