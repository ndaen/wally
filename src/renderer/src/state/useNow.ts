import { useEffect, useState } from 'react'

interface Ticker {
  listeners: Set<(now: number) => void>
  timer: ReturnType<typeof setInterval>
}

/** Un seul minuteur par période, partagé par tous les abonnés (cartes, liste, bandeau). */
const tickers = new Map<number, Ticker>()

export function subscribeNow(intervalMs: number, listener: (now: number) => void): () => void {
  let ticker = tickers.get(intervalMs)
  if (!ticker) {
    const listeners = new Set<(now: number) => void>()
    ticker = {
      listeners,
      timer: setInterval(() => {
        const now = Date.now()
        for (const l of listeners) l(now)
      }, intervalMs),
    }
    tickers.set(intervalMs, ticker)
  }
  ticker.listeners.add(listener)
  return () => {
    const t = tickers.get(intervalMs)
    if (!t) return
    t.listeners.delete(listener)
    if (t.listeners.size === 0) {
      clearInterval(t.timer)
      tickers.delete(intervalMs)
    }
  }
}

/** Heure courante rafraîchie périodiquement (dates relatives de la liste, chronos). */
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => subscribeNow(intervalMs, setNow), [intervalMs])
  return now
}
