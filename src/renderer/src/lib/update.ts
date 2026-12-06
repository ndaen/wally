import type { UpdateState } from '@shared/update'

/** Clé d'une bannière : « Plus tard » la masque jusqu'à un changement de version ou de message. */
export function bannerKey(state: UpdateState): string | null {
  switch (state.status) {
    case 'available':
      return `available:${state.version}`
    case 'error':
      return `error:${state.version}:${state.message}`
    case 'idle':
    case 'downloading':
    case 'ready':
      return null
  }
}

/** Pourcentage entier, borné à 0..100. */
export function percent(progress: number): number {
  return Math.min(100, Math.max(0, Math.round(progress * 100)))
}

/** Phrase d'état pour les Réglages. */
export function updateSummary(state: UpdateState, current: string | undefined): string {
  switch (state.status) {
    case 'idle':
      return current ? `Wally ${current} : aucune mise à jour en attente.` : 'Aucune mise à jour en attente.'
    case 'available':
      return `Wally ${state.version} est disponible.`
    case 'downloading':
      return `Téléchargement de Wally ${state.version} : ${percent(state.progress)} %`
    case 'ready':
      return `Wally ${state.version} est prêt à être installé.`
    case 'error':
      return `Mise à jour impossible : ${state.message}`
  }
}
