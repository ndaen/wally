/**
 * Modèle commun au processus principal et à la fenêtre (spec §6, « un seul moteur de rendu »).
 *
 * - Indépendant du SDK : seul le processus principal connaît les types du SDK et les convertit.
 * - Alimenté par deux sources qui produisent la même chose : la relecture (SDK
 *   `getSessionMessages` + fichiers des sous-agents) et, plus tard, le flux direct de `query()`.
 * - Les `id` sont les `uuid` des entrées du JSONL (stables entre historique et direct, spike H7),
 *   ce qui permet à React de garder le DOM quand une conversation est relue.
 */

// ─── Liste des sessions ─────────────────────────────────────────────────────

/** D'où vient la session, d'après l'`entrypoint` de sa première entrée. */
export type SessionOrigin =
  /** `cli` : lancée dans le terminal. */
  | 'terminal'
  /** Créée par Wally. */
  | 'app'
  /** `sdk-cli` : `claude -p` lancé par un script. Masquée par défaut (décision de Noah). */
  | 'automatic'
  /** Autre programme (`sdk-ts`, `sdk-py`, Claude Desktop…). */
  | 'other'

/** Session tenue en ce moment par un processus Claude Code (registre `~/.claude/sessions/`, spike H6). */
export interface LiveState {
  holder: 'terminal' | 'wally' | 'other'
  status: 'busy' | 'waiting' | 'idle'
  /** Quand `status` vaut `waiting` : « permission prompt », « input needed », « dialog open »… */
  waitingFor?: string
  pid: number
}

export interface SessionSummary {
  id: string
  /** Le `/rename` ou le titre généré par Claude, sinon le premier prompt. */
  title: string
  cwd: string
  /** Dernier segment du `cwd`. */
  projectName: string
  gitBranch?: string
  /** Dernière modification du fichier de la session (ms). */
  lastActivity: number
  createdAt?: number
  archived: boolean
  origin: SessionOrigin
  /** Session dont celle-ci est une branche, si Wally l'a créée (elle peut ne plus exister). */
  forkOf?: string
  /** Présent seulement si un processus tient la session. */
  live?: LiveState
}

export interface SessionsUpdate {
  upserted: SessionSummary[]
  removed: string[]
}

export interface SearchHit {
  sessionId: string
  /** Extrait lisible autour du terme trouvé (texte, jamais du JSON brut). */
  snippet: string
}

// ─── Conversation ───────────────────────────────────────────────────────────

export interface ImageRef {
  mediaType: string
  dataUrl: string
}

export interface ToolResult {
  isError: boolean
  /** Texte du résultat ; un aperçu si le CLI a déporté la sortie complète. */
  text: string
  /** Fichier de la sortie complète quand le CLI l'a déportée dans `tool-results/` (`<persisted-output>`). */
  persistedPath?: string
  images?: ImageRef[]
}

export interface ToolCall {
  /** id du `tool_use`. */
  id: string
  /** Nom de l'outil tel qu'écrit par le modèle : `Read`, `Edit`, `Bash`, `Agent`… */
  name: string
  input: Record<string, unknown>
  /** Absent tant que l'outil n'a pas rendu son résultat. */
  result?: ToolResult
  /** Fin d'une tâche de fond autre qu'un agent (Bash…), lue dans sa `<task-notification>` ; celle d'un agent va sur `AgentNode`. */
  completion?: { status: 'completed' | 'failed' | 'stopped'; summary?: string }
}

export type TurnBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool'; call: ToolCall }

export type TranscriptItem =
  /** Ce que l'utilisateur a tapé. `queued` : glissé dans un tour en cours, on ne peut pas brancher avant lui. */
  | { kind: 'prompt'; id: string; timestamp?: number; text: string; images: ImageRef[]; queued?: true }
  /** La réponse de Claude entre deux prompts : textes, réflexions et outils, dans l'ordre. */
  | {
      kind: 'turn'
      id: string
      timestamp?: number
      model?: string
      blocks: TurnBlock[]
      /**
       * Par id de message API (`msg_…`), nombre de blocs de contenu déjà écrits dans le JSONL (vides
       * compris) : le CLI écrit un bloc par ligne, le direct (`RunState.tail`) montre les suivants.
       */
      writtenBlocks?: Record<string, number>
    }
  /** Résumé de compaction (l'historique affiché commence là, comme au terminal). */
  | { kind: 'compaction'; id: string; timestamp?: number; summary: string }
  /** Commande slash tapée par l'utilisateur (`/compact`, `/model`…) et sa sortie éventuelle. */
  | { kind: 'command'; id: string; timestamp?: number; name: string; args?: string; output?: string }
  /** Événement à signaler sur une ligne : interruption, erreur… */
  | { kind: 'notice'; id: string; timestamp?: number; text: string }

export type AgentStatus = 'running' | 'done' | 'stopped' | 'unknown'

/** Ce que le CLI compte d'un agent : bloc `<usage>` du résultat de l'outil ou de la notification. */
export interface AgentUsage {
  tokens?: number
  toolUses?: number
  durationMs?: number
}

export interface AgentNode {
  /** id du `tool_use` `Agent`/`Task` qui a lancé l'agent : sa clé dans `Conversation.agents`. */
  toolUseId: string
  agentId: string
  agentType?: string
  description?: string
  model?: string
  status: AgentStatus
  /** 1 = lancé par le fil principal, 2 = par un agent de profondeur 1, etc. */
  depth: number
  /** `toolUseId` de l'agent parent ; absent = lancé par le fil principal. */
  parentToolUseId?: string
  /** Agent de fond (le CLI l'a lancé sans attendre) : jamais déduit de `input.run_in_background`. */
  background: boolean
  /** Début (ms) : horodatage de la première entrée du fichier de l'agent. */
  startedAt?: number
  /** Fin (ms), absente tant que l'agent tourne : dernière entrée du fichier, ou notification si plus tardive. */
  endedAt?: number
  usage?: AgentUsage
  /** Rapport final : `<result>` de la notification, ou résultat de l'outil pour un agent au premier plan. */
  report?: string
  /** La conversation de l'agent, dans le même format que le fil principal (récursif via `agents`). */
  items: TranscriptItem[]
}

export interface Conversation {
  sessionId: string
  cwd: string
  items: TranscriptItem[]
  /** Tous les agents de la session, imbriqués compris, indexés par `toolUseId`. */
  agents: Record<string, AgentNode>
  /** Vrai si l'historique commence à une compaction (décision de Noah : comme le terminal). */
  startsAtCompaction: boolean
}
