import mermaid from 'mermaid'
import { CONFIG } from './mermaidConfig'

/**
 * Côté iframe de `mermaid-frame.html` : un document sans réseau (CSP `img-src data:`), où Mermaid
 * fait sa mise en page. Reçoit `{ id, source }` de la page parente (et d'elle seule) et répond
 * `{ id, svg }` ou `{ id, error }`.
 */
mermaid.initialize(CONFIG)

window.addEventListener('message', (event: MessageEvent<{ id?: unknown; source?: unknown }>) => {
  if (event.source !== window.parent) return
  const { id, source } = event.data ?? {}
  if (typeof id !== 'number' || typeof source !== 'string') return
  const domId = `wally-mermaid-${id}`
  mermaid
    .render(domId, source)
    .then(
      ({ svg }) => window.parent.postMessage({ id, svg }, '*'),
      (e: unknown) =>
        window.parent.postMessage({ id, error: e instanceof Error ? e.message : String(e) }, '*'),
    )
    .finally(() => {
      // Mermaid peut laisser son conteneur de travail dans le document après une erreur.
      document.getElementById(domId)?.remove()
      document.getElementById(`d${domId}`)?.remove()
    })
})

window.parent.postMessage({ ready: true }, '*')
