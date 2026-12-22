/**
 * Contrat de la phase 4 : piloter Claude depuis la barre de prompt (spec §4 « Barre de prompt »).
 *
 * - Le processus principal tient un « run » par session pilotée par l'app (une `query()` du SDK en
 *   mode streaming, gardée vivante entre deux tours). La fenêtre ne connaît pas les types du SDK.
 * - La conversation elle-même vient TOUJOURS du JSONL (`conversationUpdated`, comme en phase 2) :
 *   le run ne fait qu'y ajouter ce qui n'est pas encore écrit — le prompt qui vient de partir
 *   (`pendingPrompt`) et les messages de Claude en cours d'arrivée (`tail`), que la fenêtre masque
 *   dès que la conversation les contient (par `uuid` pour le prompt, par id de message API pour la
 *   réponse : par bloc, `turn.writtenBlocks`). Un seul moteur de rendu, aucun clignotement.
 * - Toutes les demandes de Claude (permission, question, plan) remontent dans `RunState.requests`
 *   et attendent sans délai (LESSONS : `canUseTool` peut attendre indéfiniment).
 */

import type { AgentUsage, ImageRef, TurnBlock } from './model'

// ─── Réglages ───────────────────────────────────────────────────────────────

/** Les modes proposés (spec §4) : pas de `bypassPermissions` ni de `dontAsk` dans l'UI. */
export type PermissionModeChoice = 'default' | 'acceptEdits' | 'plan' | 'auto'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** Réglages d'un run. Absent = la valeur par défaut des réglages de l'utilisateur (comme au terminal). */
export interface RunSettings {
  /** Valeur passée au SDK (`ModelOption.value`). */
  model?: string
  effort?: Effort
  mode?: PermissionModeChoice
}

export interface ModelOption {
  /** Valeur pour le SDK (`'default'`, `'opus'`, `'sonnet'`, `'haiku'`, un id complet…). */
  value: string
  /** Nom affiché (`displayName` du SDK). */
  label: string
  description: string
  /** Vide si le modèle n'a pas de niveaux d'effort. */
  efforts: Effort[]
}

export interface CommandOption {
  /** Sans la barre oblique. */
  name: string
  description: string
  /** Ex. `<fichier>` ; vide si aucun argument. */
  argumentHint: string
  aliases?: string[]
}

/** Ce que propose la barre de prompt pour un dossier : modèles et commandes `/` (selon le projet). */
export interface ComposerCatalog {
  cwd: string
  models: ModelOption[]
  commands: CommandOption[]
  /** Réglages en vigueur quand l'utilisateur n'a rien choisi (lus dans ses settings). */
  defaults: { model?: string; effort?: Effort; mode?: PermissionModeChoice }
}

// ─── Envoi ──────────────────────────────────────────────────────────────────

export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

export type Attachment =
  /** Image collée, déposée ou choisie : envoyée comme bloc image (base64, sans préfixe `data:`). */
  | { kind: 'image'; name: string; mediaType: ImageMediaType; data: string }
  /** Autre fichier : mentionné dans le texte (`@chemin`), le CLI le lit lui-même. Chemin absolu. */
  | { kind: 'file'; path: string }

/** Une commande `!` : sa sortie arrive quand elle est finie (`running: false`). */
export interface ShellEntry {
  uuid: string
  command: string
  running: boolean
  output?: string
}

export interface SendRequest {
  /** Session existante, ou nouvelle session (UUID tiré par la fenêtre, `newSession: true`). */
  sessionId: string
  /** Pour une nouvelle session seulement : son dossier. Une reprise prend TOUJOURS le `cwd` de la session (LESSONS). */
  cwd?: string
  newSession?: boolean
  text: string
  attachments: Attachment[]
  settings: RunSettings
  /** Pendant un tour : glisser le message dans ce tour (steer, ⌘↵) au lieu de le mettre en file. */
  steer?: boolean
  /** Mode shell (`!commande`) : `text` est la commande, exécutée dans le dossier de la session, hors tour. */
  shell?: boolean
}

/**
 * Brancher : le texte part dans une NOUVELLE session, coupée juste avant un message (« Modifier » ce message,
 * ou « Repartir » de la réponse qui le précède) ou gardée en entier ; la source reste intacte. L'appel rend l'id du fork (`replaces` reste réservé à `/clear`).
 * Les fichiers modifiés par les tours écartés ne sont pas restaurés.
 */
export interface BranchRequest {
  /** La session source. */
  sessionId: string
  /** Premier message écarté (`TranscriptItem.id` d'un item `prompt` ou `command`) ; `null` : tout garder. */
  atUuid: string | null
  text: string
  attachments: Attachment[]
  settings: RunSettings
}

// ─── Demandes de Claude (au-dessus de la barre) ────────────────────────────

export interface QuestionOption {
  label: string
  description: string
  /** Aperçu (maquette, code…) à montrer quand l'option a le focus. */
  preview?: string
}

export interface Question {
  question: string
  /** Étiquette courte (≤ 12 caractères). */
  header: string
  options: QuestionOption[]
  multiSelect: boolean
}

interface RequestBase {
  /** Unique dans le run (`toolUseID` du SDK). */
  id: string
  createdAt: number
  /** Demande venue d'un sous-agent. */
  agentId?: string
}

export type PendingRequest =
  | (RequestBase & {
      kind: 'permission'
      toolName: string
      /** Phrase lisible (« Claude veut modifier src/a.ts ») : celle du SDK, sinon construite par le main. */
      title: string
      /** Sous-titre du SDK (« ~/note.txt », accès accordé…). */
      description?: string
      /** Pourquoi la demande (ex. chemin hors du projet) : à signaler visuellement. */
      decisionReason?: string
      blockedPath?: string
      /** Entrée brute de l'outil (commande Bash, chemin, contenu…) pour l'aperçu. */
      input: Record<string, unknown>
      /** Faux : pas de bouton « Toujours autoriser » (`suppressAlwaysAllowRule` ou aucune suggestion). */
      canAlwaysAllow: boolean
      /** Libellé de ce que « Toujours » autoriserait (ex. « Bash(npm test:*) dans ce projet »). */
      alwaysLabel?: string
      /** La demande ne doit pas s'accepter d'une seule touche : focus sur « Refuser ». */
      defaultToNo: boolean
    })
  | (RequestBase & { kind: 'question'; questions: Question[] })
  | (RequestBase & { kind: 'plan'; plan: string; planFilePath?: string })

export type RequestAnswer =
  | {
      kind: 'permission'
      decision: 'allow' | 'allow-always' | 'deny'
      /** Pour « deny » : ce que Claude doit faire à la place. */
      message?: string
    }
  /** Clé : le texte de la question ; valeur : le libellé choisi, plusieurs séparés par « , », ou le texte libre. */
  | { kind: 'question'; answers: Record<string, string> }
  | { kind: 'question'; cancelled: true }
  | {
      kind: 'plan'
      /** `approve-edits` : approuver et passer en acceptEdits ; `approve` : approuver, garder le mode d'avant. */
      decision: 'approve-edits' | 'approve' | 'keep-planning'
      feedback?: string
    }

// ─── État d'un run ──────────────────────────────────────────────────────────

/**
 * - `starting` : le CLI démarre (ou reprend la session).
 * - `running` : un tour est en cours.
 * - `waiting` : le tour attend une réponse de l'utilisateur (`requests` non vide).
 * - `idle` : processus vivant, rien en cours (« tout fini » = idle ET aucune tâche de fond).
 * - `closed` : processus arrêté (fin, inactivité, erreur) ; l'état disparaît ensuite.
 */
export type RunPhase = 'starting' | 'running' | 'waiting' | 'idle' | 'closed'

export type Activity =
  | { kind: 'thinking' }
  | { kind: 'writing' }
  | { kind: 'tool'; toolName: string }
  | { kind: 'compacting' }
  /** Nouvel essai de l'API après une erreur (surcharge…). */
  | { kind: 'retrying'; attempt: number }

export interface QueuedPrompt {
  id: string
  text: string
  /** Nombre de pièces jointes (le contenu reste dans le main). */
  attachments: number
}

/** Un bloc de contenu reçu en direct, à sa place dans le message API. */
export interface LiveBlock {
  /** Position du bloc dans `message.content` (vides compris) : comparée à `turn.writtenBlocks`. */
  index: number
  block: TurnBlock
}

/**
 * Message de Claude reçu en direct. Le CLI écrit un bloc par ligne du JSONL : la fenêtre ne montre
 * que les blocs dont `index` ≥ `turn.writtenBlocks[messageId]` (src/shared/model.ts).
 */
export interface LiveMessage {
  /** Id du message API (`msg_…`). */
  messageId: string
  blocks: LiveBlock[]
  /** Faux tant que le message arrive encore (texte partiel). */
  complete: boolean
}

export interface ContextUsage {
  usedTokens: number
  windowTokens: number
  /** 0-100. */
  percent: number
}

export interface RateLimit {
  /** `five_hour`, `seven_day`… tel que donné par le SDK. */
  window: string
  /** 0-100. */
  percent: number
  /** Fin de la fenêtre, en MILLISECONDES (le SDK la donne en secondes : convertie par le main). */
  resetsAt?: number
}

/** Une tâche du run : un agent ou un Bash (de fond ou non), tirée des événements `task_*` du SDK. */
export interface RunTask {
  /** `task_id` (= agentId pour un agent). */
  id: string
  /** `task_type` : local_agent / local_bash / autre. */
  kind: 'agent' | 'bash' | 'other'
  toolUseId?: string
  parentTaskId?: string
  description: string
  /** `subagent_type`. */
  agentType?: string
  status: 'running' | 'done' | 'failed' | 'stopped'
  background: boolean
  /** Horloge du main (ms). */
  startedAt: number
  endedAt?: number
  /** `task_progress`, puis `task_notification`. */
  usage?: AgentUsage
  /** `task_progress.last_tool_name`. */
  lastTool?: string
}

export interface RunState {
  sessionId: string
  /** Présent une seule fois, juste après un `/clear` : l'ancien id de session, que ce run remplace. */
  replaces?: string
  cwd: string
  phase: RunPhase
  /** Réglages en vigueur (après application). */
  settings: RunSettings
  /** Début du tour en cours (ms) : chrono de l'indicateur d'activité. */
  turnStartedAt?: number
  activity?: Activity
  /** Jetons produits pendant le tour en cours. */
  outputTokens?: number
  /** Demandes en attente, la plus ancienne d'abord. */
  requests: PendingRequest[]
  /** Prompts tapés pendant un tour : partent un par un à la fin du tour (spec 38). */
  queue: QueuedPrompt[]
  /** Le prompt envoyé, tant que le JSONL ne le contient pas (`uuid` = celui de l'entrée JSONL). */
  pendingPrompt?: { uuid: string; text: string; images: ImageRef[] }
  /** Messages glissés dans le tour en cours (steer), tant que le JSONL ne les contient pas. */
  steered?: { uuid: string; text: string; images: ImageRef[] }[]
  /** Commandes shell (`!cmd`) en cours ou pas encore dans le JSONL (`uuid` = celui de l'entrée `bash-input`). */
  shells?: ShellEntry[]
  /** Réponse en cours d'arrivée. */
  tail: LiveMessage[]
  context?: ContextUsage
  rateLimits?: RateLimit[]
  /** Tâches du run (agents et Bash), hors tâches `ambient`. Les finies restent pendant la vie du run. */
  tasks: RunTask[]
  /** Dernière erreur à montrer (démarrage impossible, erreur d'API…), effacée au prochain envoi. */
  error?: string
}

/**
 * Un chemin ne peut être mentionné par `@` sans injection que s'il n'a ni `"`, ni saut de ligne,
 * ni `@` précédé d'un blanc ou de `。、？！` : le CLI (2.1.333) relit comme mention tout `@` ainsi
 * placé, même à l'intérieur de `@"…"`.
 */
export const isMentionablePath = (path: string): boolean => !/["\n\r]|[\s。、？！]@/.test(path)

export const UNMENTIONABLE_PATH_MESSAGE =
  'Ce chemin contient un guillemet, un saut de ligne ou un « @ » après un blanc : il ne peut pas être joint.'

// ─── Questions à côté (/btw, spike Q1) ─────────────────────────────────────

/** Une question posée à côté du fil : jamais écrite dans la conversation. */
export interface AsideRequest {
  /** Identifie la question pour l'annuler (`cancelAside`). */
  askId: string
  sessionId: string
  question: string
}

/** La réponse arrive d'un bloc ; `null` : le CLI n'a rien répondu. */
export interface AsideAnswer {
  text: string | null
}
