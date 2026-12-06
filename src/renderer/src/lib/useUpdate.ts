import type { UpdateState } from '@shared/update'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ipcErrorMessage } from './ipcError'

export interface UpdateControls {
  state: UpdateState
  /** Une action est en cours (vérification, ou attente de la confirmation d'installation). */
  busy: boolean
  /** Clé de la bannière fermée par « Plus tard » (voir `bannerKey`) ; une action manuelle la rouvre. */
  dismissed: string | null
  dismiss: (key: string) => void
  /** Vérifie maintenant ; `onError` reçoit un échec de l'IPC, `onResult` l'état trouvé. */
  check: (onError?: (message: string) => void, onResult?: (state: UpdateState) => void) => void
  /** « Mettre à jour » : télécharge puis installe ; l'app se ferme si tout va bien. */
  install: (onError?: (message: string) => void) => void
}

/** État de la mise à jour : lu au montage, puis poussé par le processus principal. */
export function useUpdate(): UpdateControls {
  const [state, setState] = useState<UpdateState>({ status: 'idle' })
  const [busy, setBusy] = useState(false)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const busyRef = useRef(false)

  useEffect(() => {
    let received = false
    const off = window.wally.onUpdateState((next) => {
      received = true
      setState(next)
    })
    window.wally.getUpdateState().then(
      (initial) => {
        // Un événement arrivé entre-temps est plus récent que cette lecture.
        if (!received) setState(initial)
      },
      (e: unknown) => console.error('[update] état illisible :', e),
    )
    return off
  }, [])

  const run = useCallback((action: () => Promise<unknown>, onError?: (message: string) => void) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    action()
      .catch((e: unknown) => onError?.(ipcErrorMessage(e)))
      .finally(() => {
        busyRef.current = false
        setBusy(false)
      })
  }, [])

  const check = useCallback(
    (onError?: (message: string) => void, onResult?: (state: UpdateState) => void) => {
      setDismissed(null)
      run(
        () =>
          window.wally.checkForUpdate().then((next) => {
            setState(next)
            onResult?.(next)
          }),
        onError,
      )
    },
    [run],
  )
  const install = useCallback(
    (onError?: (message: string) => void) => {
      setDismissed(null)
      run(() => window.wally.installUpdate(), onError)
    },
    [run],
  )
  return useMemo(
    () => ({ state, busy, dismissed, dismiss: setDismissed, check, install }),
    [state, busy, dismissed, check, install],
  )
}
