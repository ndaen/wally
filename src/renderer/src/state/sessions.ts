import type { SearchHit, SessionSummary, SessionsUpdate } from '@shared/model'
import { useEffect, useState } from 'react'
import { ipcErrorMessage } from '../lib/ipcError'
import { normalize } from '../lib/palette'

/** Applique un lot de mises à jour et garde l'ordre « plus récente d'abord ». */
export function applySessionsUpdate(list: SessionSummary[], update: SessionsUpdate): SessionSummary[] {
  const removed = new Set(update.removed)
  const byId = new Map(list.filter((s) => !removed.has(s.id)).map((s) => [s.id, s]))
  for (const s of update.upserted) byId.set(s.id, s)
  return [...byId.values()].sort((a, b) => b.lastActivity - a.lastActivity)
}

export type SessionsView = 'recent' | 'archived'

export interface SessionsFilter {
  /** `all` : récentes et archivées (palette). */
  view: SessionsView | 'all'
  showAutomatic: boolean
  query: string
  /** Sessions dont le contenu contient la recherche (résultat de `searchSessions`). */
  contentHits: SearchHit[]
}

export interface FilteredSession {
  session: SessionSummary
  /** Extrait du contenu quand la session ne correspond que par son contenu. */
  snippet?: string
}

/**
 * Ce que montre la colonne : la vue (récentes / archivées), sans les sessions automatiques sauf
 * demande (décision de Noah), puis la recherche — titres et projets d'abord, contenu ensuite.
 */
export function filterSessions(sessions: SessionSummary[], filter: SessionsFilter): FilteredSession[] {
  const inView = sessions.filter(
    (s) =>
      (filter.view === 'all' || s.archived === (filter.view === 'archived')) &&
      (filter.showAutomatic || s.origin !== 'automatic'),
  )
  const q = normalize(filter.query.trim())
  if (!q) return inView.map((session) => ({ session }))

  const byTitle = inView.filter((s) => normalize(s.title).includes(q) || normalize(s.projectName).includes(q))
  const titleIds = new Set(byTitle.map((s) => s.id))
  const snippets = new Map(filter.contentHits.map((h) => [h.sessionId, h.snippet]))
  const byContent = inView
    .filter((s) => !titleIds.has(s.id) && snippets.has(s.id))
    .map((session) => ({ session, snippet: snippets.get(session.id) }))
  return [...byTitle.map((session) => ({ session })), ...byContent]
}

/** Toutes les sessions, chargées une fois puis tenues à jour par les événements du processus principal. */
export function useSessions() {
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    let loaded = false
    const pending: SessionsUpdate[] = []
    // S'abonner avant de charger : rien ne se perd entre la liste et les premiers événements.
    const unsubscribe = window.wally.onSessionsUpdated((update) => {
      if (!loaded) pending.push(update)
      else setSessions((list) => applySessionsUpdate(list, update))
    })
    window.wally
      .listSessions()
      .then((list) => {
        if (!alive) return
        let next = applySessionsUpdate([], { upserted: list, removed: [] })
        for (const update of pending) next = applySessionsUpdate(next, update)
        loaded = true
        setSessions(next)
        setStatus('ready')
      })
      .catch((e: unknown) => {
        if (!alive) return
        setError(ipcErrorMessage(e))
        setStatus('error')
      })
    return () => {
      alive = false
      unsubscribe()
    }
  }, [])

  return { sessions, status, error }
}

/** Recherche dans le contenu des sessions, avec anti-rebond ; ignore les réponses dépassées. */
export function useContentSearch(query: string, delayMs = 250): SearchHit[] {
  const [state, setState] = useState<{ query: string; hits: SearchHit[] }>({ query: '', hits: [] })
  const q = query.trim()
  useEffect(() => {
    if (q.length < 2) return
    let current = true
    const timer = setTimeout(() => {
      window.wally
        .searchSessions(q)
        .then((hits) => current && setState({ query: q, hits }))
        .catch(() => current && setState({ query: q, hits: [] }))
    }, delayMs)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [q, delayMs])
  // Les résultats d'une requête précédente ne sont jamais rendus pour la suivante.
  return q.length >= 2 && state.query === q ? state.hits : NO_HITS
}

const NO_HITS: SearchHit[] = []
