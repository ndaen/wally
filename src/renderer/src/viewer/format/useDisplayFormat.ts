import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { formatForDisplay, formatPlan, hasLongLine, tooLargeToFormat } from './index'

/** État du bouton « Formater » et texte à afficher. Le fichier n'est jamais réécrit. */
export interface DisplayFormat {
  /** Proposé : mode source, type de fichier géré. */
  available: boolean
  /** Fichier trop gros : bouton grisé, avec cette explication. */
  disabledReason: string | null
  /** Le fichier tient sur une ligne : le bouton est mis en avant (sans reformater d'office). */
  suggested: boolean
  active: boolean
  /** Actif, mais le texte reformaté n'est pas encore prêt (Prettier travaille). */
  pending: boolean
  /** Le texte à montrer : reformaté s'il est prêt, sinon celui du fichier. */
  text: string | null
  /** Dernier échec, en français, sans le préfixe « Impossible de reformater ». */
  error: string | null
  toggle(): void
  dismissError(): void
}

/**
 * `revealNonce` : un saut à une ligne (`fichier:42`) parle des lignes du fichier, pas de l'affichage
 * reformaté ; un nouveau saut revient donc au texte d'origine.
 */
export function useDisplayFormat(
  path: string,
  text: string | null,
  inSource: boolean,
  revealNonce: number | undefined,
): DisplayFormat {
  const plan = useMemo(() => formatPlan(path), [path])
  const available = inSource && text !== null && plan !== null
  const disabledReason = useMemo(
    () => (available && plan && text !== null ? tooLargeToFormat(plan, text) : null),
    [available, plan, text],
  )
  const suggested = useMemo(
    () => available && !disabledReason && text !== null && hasLongLine(text),
    [available, disabledReason, text],
  )

  const [on, setOn] = useState<{ path: string; reveal: number | undefined } | null>(null)
  const [result, setResult] = useState<{ path: string; source: string; text: string } | null>(null)
  const [error, setError] = useState<{ path: string; message: string } | null>(null)
  const latest = useRef(result)
  useLayoutEffect(() => {
    latest.current = result
  })

  const active = available && !disabledReason && on?.path === path && on.reveal === revealNonce
  const ready = active && result?.path === path && result.source === text

  // Reformate à l'activation, et à chaque nouveau contenu du fichier tant que c'est actif.
  useEffect(() => {
    if (!active || text === null) return
    const known = latest.current
    if (known?.path === path && known.source === text) return
    let alive = true
    formatForDisplay(path, text).then((formatted) => {
      if (!alive) return
      if (formatted.ok) {
        setResult({ path, source: text, text: formatted.text })
      } else {
        setOn(null)
        setError({ path, message: formatted.error })
      }
    })
    return () => {
      alive = false
    }
  }, [active, path, text])

  const toggle = useCallback(() => {
    if (active) {
      setOn(null)
    } else {
      setError(null)
      setOn({ path, reveal: revealNonce })
    }
  }, [active, path, revealNonce])
  const dismissError = useCallback(() => setError(null), [])

  return {
    available,
    disabledReason,
    suggested,
    active,
    pending: active && !ready,
    text: ready && result ? result.text : text,
    error: error?.path === path ? error.message : null,
    toggle,
    dismissError,
  }
}
