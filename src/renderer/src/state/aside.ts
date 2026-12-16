import type { AsideAnswer, AsideRequest } from '@shared/runner'
import { useCallback, useEffect, useReducer, useRef } from 'react'
import { ipcErrorMessage } from '../lib/ipcError'

/** Une question à côté (/btw) : éphémère, jamais écrite dans la conversation. */
export type Aside =
  | { askId: string; question: string; status: 'pending' }
  | { askId: string; question: string; status: 'done'; text: string | null }
  | { askId: string; question: string; status: 'error'; message: string }

export type AsideAction =
  | { type: 'ask'; askId: string; question: string }
  | { type: 'answer'; askId: string; text: string | null }
  | { type: 'fail'; askId: string; message: string }
  | { type: 'close' }

/** Une réponse qui arrive pour une autre question que celle affichée (remplacée, fermée) est ignorée. */
export function asideReducer(state: Aside | null, action: AsideAction): Aside | null {
  switch (action.type) {
    case 'ask':
      return { askId: action.askId, question: action.question, status: 'pending' }
    case 'answer':
      return state?.askId === action.askId && state.status === 'pending'
        ? { askId: state.askId, question: state.question, status: 'done', text: action.text }
        : state
    case 'fail':
      return state?.askId === action.askId && state.status === 'pending'
        ? { askId: state.askId, question: state.question, status: 'error', message: action.message }
        : state
    case 'close':
      return null
  }
}

interface Api {
  askAside(request: AsideRequest): Promise<AsideAnswer>
  cancelAside(askId: string): Promise<void>
}

/**
 * Le panneau de question à côté d'une session. Fermer ou poser une autre question annule la
 * précédente ; démonter (changement de session) aussi.
 */
export function useAside(sessionId: string, api: () => Api = () => window.wally) {
  const [aside, dispatch] = useReducer(asideReducer, null)
  const pending = useRef<string | null>(null)
  const apiRef = useRef(api)
  apiRef.current = api

  const cancel = useCallback(() => {
    const askId = pending.current
    pending.current = null
    if (askId)
      apiRef
        .current()
        .cancelAside(askId)
        .catch(() => {})
  }, [])

  const ask = useCallback(
    (question: string) => {
      cancel()
      const askId = crypto.randomUUID()
      pending.current = askId
      dispatch({ type: 'ask', askId, question })
      apiRef
        .current()
        .askAside({ askId, sessionId, question })
        .then(
          (answer) => dispatch({ type: 'answer', askId, text: answer.text }),
          (e: unknown) => dispatch({ type: 'fail', askId, message: ipcErrorMessage(e) }),
        )
        .finally(() => {
          if (pending.current === askId) pending.current = null
        })
    },
    [sessionId, cancel],
  )

  const close = useCallback(() => {
    cancel()
    dispatch({ type: 'close' })
  }, [cancel])

  useEffect(() => cancel, [cancel])

  return { aside, ask, close }
}
