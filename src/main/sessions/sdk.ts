/**
 * Accès paresseux au Claude Agent SDK : son module pèse 1,4 Mo et ne doit pas retarder
 * l'ouverture de la fenêtre. Seul le processus principal le charge.
 */
export type Sdk = typeof import('@anthropic-ai/claude-agent-sdk')

let loading: Promise<Sdk> | null = null

export function loadSdk(): Promise<Sdk> {
  loading ??= import('@anthropic-ai/claude-agent-sdk')
  return loading
}
