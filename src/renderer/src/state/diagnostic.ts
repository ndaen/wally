import type { Diagnostic } from '@shared/ipc'
import { useCallback, useEffect, useRef, useState } from 'react'

/** Ce qui manque pour parler à Claude ; `null` : rien, ou état inconnu (pas d'alerte sans certitude). */
export type SetupIssue = 'missing' | 'disconnected'

export function setupIssue(diag: Diagnostic | null): SetupIssue | null {
  if (!diag) return null
  if (diag.cli.version === null) return 'missing'
  return diag.auth === 'disconnected' ? 'disconnected' : null
}

export function authLabel(diag: Diagnostic): string {
  if (diag.auth === 'disconnected') return 'Claude Code n’est pas connecté'
  if (diag.tokenPresent) return 'jeton OAuth (variable d’environnement)'
  return diag.auth === 'connected' ? 'celle de Claude Code' : 'état inconnu'
}

export interface DiagnosticControls {
  diag: Diagnostic | null
  issue: SetupIssue | null
  checking: boolean
  recheck: () => void
}

/**
 * Le diagnostic (CLI, connexion), partagé par la bannière, le voyant et les réglages. Tant qu'il manque
 * quelque chose, revérifié au retour dans la fenêtre : l'utilisateur revient du terminal.
 */
export function useDiagnostic(): DiagnosticControls {
  const [diag, setDiag] = useState<Diagnostic | null>(null)
  const [checking, setChecking] = useState(false)
  const running = useRef(false)

  const recheck = useCallback(() => {
    if (running.current) return
    running.current = true
    setChecking(true)
    window.wally
      .getDiagnostic()
      .then(setDiag, () => {}) // le dernier état connu reste
      .finally(() => {
        running.current = false
        setChecking(false)
      })
  }, [])

  useEffect(recheck, [recheck])

  const issue = setupIssue(diag)
  useEffect(() => {
    if (!issue) return
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [issue, recheck])

  return { diag, issue, checking, recheck }
}
