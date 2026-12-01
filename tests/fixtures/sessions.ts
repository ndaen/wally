/**
 * Fixtures des tests du processus principal.
 *
 * Cinq sessions jetables (quatre du 30 nov. 2026, une du 1er déc.) pour ces tests (modèle haiku, aucun réglage
 * utilisateur chargé, `CLAUDE_CONFIG_DIR` temporaire, cwd `~/wally-fixture-sandbox`), puis
 * nettoyées : lignes `api-request*` retirées (prompt système, définitions d'outils, hors de la
 * chaîne `parentUuid`), prompt système vidé dans les lignes `prompt_snapshot`, `/Users/ndaen` → `/Users/demo`, adresses e-mail remplacées, sorties
 * déportées (`tool-results/`) non copiées. Aucune conversation privée.
 *
 * - `claude-home/` : un `CLAUDE_CONFIG_DIR` minimal (le SDK le respecte).
 * - `messages/<nom>.json` : `getSessionMessages(id, { includeSystemMessages: true })` sur `claude-home/`.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const FIXTURES_DIR = fileURLToPath(new URL('./', import.meta.url))
export const FIXTURE_HOME = `${FIXTURES_DIR}claude-home`
export const FIXTURE_FOLDER = '-Users-demo-wally-fixture-sandbox'
export const FIXTURE_PROJECT = `${FIXTURE_HOME}/projects/${FIXTURE_FOLDER}`
export const FIXTURE_CWD = '/Users/demo/wally-fixture-sandbox'

export const FIXTURE_SESSIONS = {
  /** `claude -p` : prompt, `/rename`, `/compact`, prompt (entrypoint `sdk-cli`). */
  commands: '67f3bf28-05c8-4a8c-8254-e6939dddfcdf',
  /** SDK : image, deux Bash en parallèle, sortie déportée, Read en erreur, raisonnement résumé. */
  tools: '6ab96756-bf3e-4116-aa88-c26242051c69',
  /** SDK : agent → agent imbriqué (premier plan) + agent de fond et sa notification. */
  agents: 'ebbbb479-e4d9-42f3-8e51-db42f36c9c7a',
  /** SDK : Bash interrompu par `interrupt()`. */
  interruption: '66dcb5f0-6ada-4205-920e-f278b5eb79dc',
  /**
   * SDK (phase 5, 1er déc. 2026) : deux agents parallèles dont l'un lance un agent de niveau 2,
   * puis un agent de fond (`echo gamma`) et le tour relancé par sa notification. Enregistrée par
   * `spikes/p4-runner/record.mjs agents`, copiée par `spikes/p5-agents/copy-session.mjs`.
   */
  agentsMulti: '9f9a4d05-e6c9-42c0-90b6-0d3205c435ab',
} as const

export const FIXTURE_TITLES: Record<keyof typeof FIXTURE_SESSIONS, string> = {
  commands: 'Fixture commandes',
  tools: 'Test fixture parallèle image',
  agents: "Imbrication d'agents parallèles Bash",
  interruption: 'Boucle for avec sleep Bash',
  agentsMulti: 'Test multi-agents parallèles',
}

const MESSAGE_FILES: Record<keyof typeof FIXTURE_SESSIONS, string> = {
  commands: 'commandes-compaction',
  tools: 'outils-image',
  agents: 'agents',
  interruption: 'interruption',
  agentsMulti: 'agents-multi',
}

/** Les messages capturés d'une session (forme `SessionMessage` du SDK). */
export function fixtureMessages<T>(name: keyof typeof FIXTURE_SESSIONS): T[] {
  return JSON.parse(readFileSync(`${FIXTURES_DIR}messages/${MESSAGE_FILES[name]}.json`, 'utf8')) as T[]
}
