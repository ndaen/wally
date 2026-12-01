import type { Conversation } from '@shared/model'
import { useEffect, useState } from 'react'
import { ipcErrorMessage } from '../lib/ipcError'

interface ConversationState {
  conversation: Conversation | null
  loading: boolean
  error: string | null
}

/**
 * La conversation de la session ouverte, tenue à jour en direct : le processus principal suit
 * son fichier et pousse chaque nouvelle version (une seule session suivie à la fois).
 */
export function useConversation(sessionId: string | null): ConversationState {
  const [state, setState] = useState<ConversationState>({ conversation: null, loading: false, error: null })

  useEffect(() => {
    if (!sessionId) {
      setState({ conversation: null, loading: false, error: null })
      void window.wally.watchConversation(null).catch(() => {})
      return
    }
    let alive = true
    setState({ conversation: null, loading: true, error: null })
    const unsubscribe = window.wally.onConversationUpdated((conversation) => {
      if (alive && conversation.sessionId === sessionId)
        setState({ conversation, loading: false, error: null })
    })
    void window.wally.watchConversation(sessionId).catch(() => {})
    window.wally
      .getConversation(sessionId)
      .then((conversation) => {
        if (!alive) return
        // Une version poussée entre-temps est plus récente que celle-ci : on la garde.
        setState((prev) =>
          prev.conversation?.sessionId === sessionId
            ? prev
            : { conversation, loading: false, error: conversation ? null : 'Cette session n’existe plus.' },
        )
      })
      .catch((e: unknown) => {
        if (alive) setState({ conversation: null, loading: false, error: ipcErrorMessage(e) })
      })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [sessionId])

  return state
}
