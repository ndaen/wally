/**
 * Les demandes de Claude (`canUseTool`) et leurs réponses. Conversion PURE, sans état : tout se
 * teste sans SDK. Formats vérifiés en réel (CLI 2.1.333, `spikes/p4-runner/`) :
 *
 * - en headless, le SDK ne donne ni `title` ni phrase lisible : on la construit (LESSONS) ;
 *   `description` vaut le chemin relatif (« a.txt ») et `suggestions` la règle de « Toujours » ;
 * - AskUserQuestion : `allow` + `updatedInput.answers` (clé = texte de la question) ;
 * - ExitPlanMode : le plan est dans `input.plan`, son fichier dans `input.planFilePath` ;
 *   l'approuver = `allow` + `updatedPermissions` `setMode` (sinon la session resterait en plan) ;
 * - un refus reprend les phrases du terminal : le chat les reconnaît (`humanizeRejection`).
 */
import type { PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import type { PendingRequest, PermissionModeChoice, Question, RequestAnswer } from '@shared/runner'

// ─── Refus : les mots du terminal ───────────────────────────────────────────

const REJECTED =
  "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file)."

/** Refus sec (Échap au terminal) : le tour s'arrête et Claude attend l'utilisateur. */
const STOP: PermissionResult = {
  behavior: 'deny',
  message: `${REJECTED} STOP what you are doing and wait for the user to tell you how to proceed.`,
  interrupt: true,
}

/** Refus avec consigne : le tour continue, Claude tient compte de la consigne. */
const rejectWith = (feedback: string): PermissionResult => ({
  behavior: 'deny',
  message: `${REJECTED} To tell you how to proceed, the user said:\n${feedback}`,
})

/** Réponse donnée quand une demande disparaît sans réponse (signal annulé) : le SDK l'ignore. */
export const ABANDONED: PermissionResult = STOP

// ─── Ce que `canUseTool` reçoit (sous-ensemble utile de ses options) ────────

export interface PermissionCall {
  toolName: string
  input: Record<string, unknown>
  toolUseID: string
  agentID?: string
  suggestions?: PermissionUpdate[]
  blockedPath?: string
  decisionReason?: string
  title?: string
  displayName?: string
  description?: string
  defaultToNo?: boolean
  suppressAlwaysAllowRule?: boolean
}

export interface RequestContext {
  /** Dossier de la session : les chemins dedans s'affichent en relatif. */
  cwd: string
  homeDir: string
  now: number
  /** Le fichier existe-t-il déjà (Write : « créer » ou « écrire dans ») ? */
  exists?: (path: string) => boolean
}

// ─── Texte ──────────────────────────────────────────────────────────────────

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)

/** Chemin lisible : relatif au projet, `~/…` sous le dossier personnel, sinon absolu. */
export function displayPath(path: string, cwd: string, homeDir: string): string {
  if (path === cwd) return 'le dossier du projet'
  if (path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1)
  if (homeDir && path.startsWith(`${homeDir}/`)) return `~/${path.slice(homeDir.length + 1)}`
  return path
}

/** Borne un texte venu de l'agent dans un titre. */
const clip = (text: string, max = 80): string => (text.length > max ? `${text.slice(0, max)}…` : text)

const MCP_RE = /^mcp__(.+?)__(.+)$/

/** La phrase de la demande, construite par nous : le SDK n'en donne pas en headless. */
export function permissionTitle(call: PermissionCall, ctx: RequestContext): string {
  const { toolName, input } = call
  const path = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path)
  const shown = path ? displayPath(path, ctx.cwd, ctx.homeDir) : undefined
  switch (toolName) {
    case 'Bash':
    case 'PowerShell':
      return 'Claude veut exécuter une commande'
    case 'Write':
      if (!shown) return 'Claude veut écrire un fichier'
      return ctx.exists?.(path as string) ? `Claude veut remplacer ${shown}` : `Claude veut créer ${shown}`
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return shown ? `Claude veut modifier ${shown}` : 'Claude veut modifier un fichier'
    case 'Read':
      return shown ? `Claude veut lire ${shown}` : 'Claude veut lire un fichier'
    case 'Glob':
    case 'Grep': {
      const pattern = str(input.pattern)
      if (!pattern)
        return shown ? `Claude veut chercher dans ${shown}` : 'Claude veut chercher dans les fichiers'
      const what = `« ${clip(pattern)} »`
      return shown ? `Claude veut chercher ${what} dans ${shown}` : `Claude veut chercher ${what}`
    }
    case 'WebFetch': {
      let url: URL | undefined
      try {
        const raw = str(input.url)
        url = raw ? new URL(raw) : undefined
      } catch {
        url = undefined
      }
      if (!url?.hostname) return 'Claude veut ouvrir une page web'
      const where = url.pathname && url.pathname !== '/' ? ` (${clip(url.pathname)})` : ''
      return `Claude veut ouvrir une page de ${url.hostname}${where}`
    }
    case 'WebSearch': {
      const q = str(input.query)
      return q ? `Claude veut chercher sur le web : « ${q} »` : 'Claude veut chercher sur le web'
    }
    case 'Agent':
    case 'Task':
      return 'Claude veut lancer un agent'
    case 'Skill': {
      const skill = str(input.skill) ?? str(input.command)
      return skill ? `Claude veut utiliser le skill ${skill}` : 'Claude veut utiliser un skill'
    }
    case 'EnterPlanMode':
      return 'Claude veut passer en mode plan'
    default: {
      const mcp = toolName.match(MCP_RE)
      if (mcp) return `Claude veut utiliser ${mcp[2]} (${mcp[1]})`
      return `Claude veut utiliser ${call.displayName ?? toolName}`
    }
  }
}

const DESTINATION: Record<PermissionUpdate['destination'], string> = {
  session: 'pour cette session',
  cliArg: 'pour cette session',
  localSettings: 'dans ce projet',
  projectSettings: 'dans ce projet',
  userSettings: 'partout',
}

const MODE_LABEL: Record<string, string> = {
  acceptEdits: 'les modifications de fichiers',
  bypassPermissions: 'toutes les actions',
  plan: 'le mode plan',
  auto: 'le mode auto',
  dontAsk: 'le mode sans demande',
  default: 'le mode normal',
}

/**
 * Ce que « Toujours » autoriserait, en français (ex. « Bash(npm test:*) dans ce projet »).
 * `undefined` si une suggestion n'est pas décrite fidèlement (règle de refus, remplacement,
 * retrait…) : l'appelant refuse alors « Toujours », on n'applique jamais ce qu'on ne sait pas dire.
 */
export function alwaysLabel(
  suggestions: readonly PermissionUpdate[],
  ctx: RequestContext,
): string | undefined {
  const parts: string[] = []
  for (const s of suggestions) {
    const described =
      (s.type === 'addRules' && s.behavior === 'allow' && s.rules.length > 0) ||
      s.type === 'setMode' ||
      (s.type === 'addDirectories' && s.directories.length > 0)
    if (!described) return undefined
    if (!Object.hasOwn(DESTINATION, s.destination)) return undefined
    const where = DESTINATION[s.destination]
    if (s.type === 'addRules') {
      const rules = s.rules.map((r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName))
      parts.push(`${rules.join(', ')} ${where}`)
    } else if (s.type === 'setMode') {
      parts.push(`${MODE_LABEL[s.mode] ?? `le mode ${s.mode}`} ${where}`)
    } else if (s.type === 'addDirectories') {
      const dirs = s.directories.map((d) => displayPath(d, ctx.cwd, ctx.homeDir))
      parts.push(`l’accès à ${dirs.join(', ')} ${where}`)
    }
  }
  return parts.length > 0 ? parts.join(' et ').trim() : undefined
}

// ─── Demande → `PendingRequest` ─────────────────────────────────────────────

function toQuestions(raw: unknown): Question[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((q): Question[] => {
    if (q === null || typeof q !== 'object') return []
    const o = q as Record<string, unknown>
    const question = str(o.question)
    if (!question) return []
    const options = Array.isArray(o.options)
      ? o.options.flatMap((opt) => {
          if (opt === null || typeof opt !== 'object') return []
          const p = opt as Record<string, unknown>
          const label = str(p.label)
          if (!label) return []
          const preview = str(p.preview)
          return [{ label, description: str(p.description) ?? '', ...(preview ? { preview } : {}) }]
        })
      : []
    return [{ question, header: str(o.header) ?? '', options, multiSelect: o.multiSelect === true }]
  })
}

export function buildRequest(call: PermissionCall, ctx: RequestContext): PendingRequest {
  const base = {
    id: call.toolUseID,
    createdAt: ctx.now,
    ...(call.agentID ? { agentId: call.agentID } : {}),
  }
  if (call.toolName === 'AskUserQuestion')
    return { ...base, kind: 'question', questions: toQuestions(call.input.questions) }
  if (call.toolName === 'ExitPlanMode') {
    const planFilePath = str(call.input.planFilePath)
    return {
      ...base,
      kind: 'plan',
      plan: str(call.input.plan) ?? '',
      ...(planFilePath ? { planFilePath } : {}),
    }
  }
  const suggestions = call.suggestions ?? []
  const label =
    suggestions.length > 0 && call.suppressAlwaysAllowRule !== true
      ? alwaysLabel(suggestions, ctx)
      : undefined
  // Pas de libellé fidèle = pas de « Toujours » : on n'applique pas ce qu'on ne sait pas décrire.
  const canAlwaysAllow = label !== undefined
  return {
    ...base,
    kind: 'permission',
    toolName: call.toolName,
    title: permissionTitle(call, ctx),
    ...(call.description ? { description: call.description } : {}),
    ...(call.decisionReason ? { decisionReason: call.decisionReason } : {}),
    ...(call.blockedPath ? { blockedPath: call.blockedPath } : {}),
    input: call.input,
    canAlwaysAllow,
    ...(label ? { alwaysLabel: label } : {}),
    defaultToNo: call.defaultToNo === true,
  }
}

// ─── Réponse → `PermissionResult` ───────────────────────────────────────────

const setMode = (mode: PermissionModeChoice): PermissionResult => ({
  behavior: 'allow',
  updatedPermissions: [{ type: 'setMode', mode, destination: 'session' }],
})

/**
 * Traduit la réponse de la fenêtre pour le SDK. `prePlanMode` : le mode d'avant la planification,
 * repris par « Approuver » (jamais `plan`).
 */
export function toPermissionResult(
  request: PendingRequest,
  answer: RequestAnswer,
  call: Pick<PermissionCall, 'input' | 'suggestions'>,
  prePlanMode: Exclude<PermissionModeChoice, 'plan'>,
): PermissionResult {
  if (answer.kind !== request.kind) throw new Error('Cette réponse ne correspond pas à la demande.')
  switch (answer.kind) {
    case 'permission':
      if (answer.decision === 'deny') return answer.message?.trim() ? rejectWith(answer.message.trim()) : STOP
      // « Toujours » = les suggestions telles quelles (LESSONS), si la demande l'autorise.
      if (answer.decision === 'allow-always' && request.kind === 'permission' && request.canAlwaysAllow)
        return { behavior: 'allow', updatedPermissions: call.suggestions ?? [] }
      return { behavior: 'allow' }
    case 'question':
      if ('cancelled' in answer) return STOP
      return { behavior: 'allow', updatedInput: { ...call.input, answers: answer.answers } }
    case 'plan':
      if (answer.decision === 'approve-edits') return setMode('acceptEdits')
      if (answer.decision === 'approve') return setMode(prePlanMode)
      return answer.feedback?.trim() ? rejectWith(answer.feedback.trim()) : STOP
  }
}
