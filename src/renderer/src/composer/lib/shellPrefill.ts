import { useSyncExternalStore } from 'react'

/**
 * Bus de pré-remplissage : un bouton « ! » (chat, viewer) demande à la barre de prompt montée de
 * recevoir `!commande`. Une seule barre est montée à la fois, donc pas de clé. Verrouillée, la barre
 * ne s'abonne pas : le bouton n'apparaît pas.
 */
type Listener = (command: string) => void

let listener: Listener | null = null
const watchers = new Set<() => void>()
const notify = () => {
  for (const w of watchers) w()
}

export function onShellPrefill(next: Listener): () => void {
  listener = next
  notify()
  return () => {
    if (listener === next) {
      listener = null
      notify()
    }
  }
}

const observers = new Set<() => void>()

/** Prévenu à chaque demande (la fenêtre repasse sur le chat si un fichier est ouvert : la barre y est cachée). */
export function onShellPrefillRequested(observer: () => void): () => void {
  observers.add(observer)
  return () => observers.delete(observer)
}

export function requestShellPrefill(command: string): void {
  for (const observer of observers) observer()
  listener?.(command)
}

export function hasShellTarget(): boolean {
  return listener !== null
}

function subscribe(cb: () => void): () => void {
  watchers.add(cb)
  return () => watchers.delete(cb)
}

export function useHasShellTarget(): boolean {
  return useSyncExternalStore(subscribe, hasShellTarget, () => false)
}

/** Le texte à mettre dans la barre, ou `null` si elle contient déjà un brouillon (jamais écrasé). */
export function prefillText(current: string, command: string): string | null {
  return current.trim() || command.includes('\n') ? null : `!${command.trim()}`
}
