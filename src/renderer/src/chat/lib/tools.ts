import type { ToolCall, TranscriptItem, TurnBlock } from '@shared/model'
import { cleanToolText, firstLine } from './format'
import { shortToolName } from './group'
import { shortenPath } from './paths'

/**
 * Lecture des entrées et des résultats d'outils de Claude Code, tels que le CLI les écrit.
 * Tout est tolérant : une forme inattendue donne `null` ou une liste vide, et la carte se rabat
 * sur l'affichage générique.
 */

// ─── Accès sûrs à `input` (Record<string, unknown>) ─────────────────────────

export function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record).filter((r) => r !== undefined) : []
}

// ─── État ───────────────────────────────────────────────────────────────────

export type ToolState = 'running' | 'done' | 'error' | 'rejected'

/** Le message que le CLI renvoie au modèle quand l'utilisateur refuse ou interrompt l'outil. */
export function isRejection(text: string): boolean {
  return /The user doesn't want to (proceed with|take) this|tool use was rejected|Request interrupted by user/i.test(
    text,
  )
}

export function toolState(call: ToolCall): ToolState {
  if (!call.result) return 'running'
  if (!call.result.isError) return 'done'
  return isRejection(call.result.text) ? 'rejected' : 'error'
}

const DONE_LABELS: Record<string, string> = {
  Edit: 'Appliqué',
  MultiEdit: 'Appliqué',
  Write: 'Appliqué',
  NotebookEdit: 'Appliqué',
  ExitPlanMode: 'Approuvé',
  AskUserQuestion: 'Répondu',
  Agent: 'Terminé',
  Task: 'Terminé',
}

const RUNNING_LABELS: Record<string, string> = {
  AskUserQuestion: 'Attend ta réponse',
  ExitPlanMode: 'Attend ta validation',
}

export function stateLabel(name: string, state: ToolState): string {
  if (state === 'running') return RUNNING_LABELS[name] ?? 'En cours'
  if (state === 'error') return 'Erreur'
  if (state === 'rejected') return 'Refusé'
  return DONE_LABELS[name] ?? 'Fait'
}

// ─── Résultats ──────────────────────────────────────────────────────────────

export interface NumberedLine {
  n: number
  text: string
}

/** Sortie de Read (`     1→texte`, ou l'ancien `cat -n` avec tabulation). `null` si ce n'en est pas une. */
export function parseNumberedLines(text: string): NumberedLine[] | null {
  const cleaned = cleanToolText(text)
  if (!cleaned) return null
  const out: NumberedLine[] = []
  for (const line of cleaned.split('\n')) {
    const m = /^\s*(\d+)(?:→|\t)(.*)$/.exec(line)
    if (m) out.push({ n: Number(m[1]), text: m[2] ?? '' })
    else if (out.length === 0) return null
  }
  return out.length > 0 ? out : null
}

export interface SearchOutput {
  /** Une entrée par ligne de résultat (chemin, `chemin:ligne:texte` ou `chemin:compte`). */
  lines: string[]
  /** Nombre annoncé par le CLI (« Found 4 files ») ou nombre de lignes. */
  count: number
  /** Ligne de bilan ou d'avertissement à afficher à part (« Results are truncated… »). */
  note?: string
}

/** Sortie de Grep ou de Glob. */
export function parseSearchOutput(text: string): SearchOutput {
  const lines: string[] = []
  let count: number | null = null
  let note: string | undefined
  for (const raw of cleanToolText(text).split('\n')) {
    const line = raw.trimEnd()
    if (!line) continue
    const found = /^Found (\d+) (?:files?|total occurrences?|matches?|lines?)\b/i.exec(line)
    if (found) {
      count = Number(found[1])
      if (lines.length > 0) note = line
      continue
    }
    if (/^No (files|matches) found/i.test(line)) return { lines: [], count: 0 }
    if (/^\(Results are truncated/i.test(line)) {
      note = 'Résultats tronqués par Claude Code.'
      continue
    }
    lines.push(line)
  }
  return note ? { lines, count: count ?? lines.length, note } : { lines, count: count ?? lines.length }
}

/** Réponses d'AskUserQuestion : `"Question ?"="Réponse"`, séparées par des virgules. */
export function parseAskAnswers(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of text.matchAll(/"((?:[^"\\]|\\.)*)"\s*=\s*"((?:[^"\\]|\\.)*)"/g)) {
    if (m[1] !== undefined && m[2] !== undefined) out[m[1]] = m[2]
  }
  return out
}

export interface WebLink {
  title: string
  url: string
}

/** Résultat de WebSearch : la ligne `Links: [{"title","url"}…]` et le reste du texte. */
export function parseWebSearch(text: string): { links: WebLink[]; rest: string } {
  const links: WebLink[] = []
  const rest: string[] = []
  for (const line of cleanToolText(text).split('\n')) {
    const m = /^\s*Links:\s*(\[.*\])\s*$/.exec(line)
    if (m?.[1]) {
      try {
        for (const item of records(JSON.parse(m[1]))) {
          const url = str(item.url)
          if (url) links.push({ title: str(item.title) || url, url })
        }
        continue
      } catch {
        // Ligne mal formée : on la laisse dans le texte.
      }
    }
    if (/^Web search results for query:/i.test(line)) continue
    rest.push(line)
  }
  return { links, rest: rest.join('\n').trim() }
}

export interface AgentResult {
  report: string
  agentId?: string
}

/**
 * Résultat d'un Agent/Task : le rapport, puis `agentId: …` ajouté par le CLI. L'usage n'est pas lu ici :
 * le processus principal le met sur `AgentNode.usage` (le bloc `<usage>` est retiré avant d'arriver).
 */
export function parseAgentResult(text: string): AgentResult {
  const out: AgentResult = { report: '' }
  let body = cleanToolText(text)
  const agentLine = /^agentId:\s*([\w-]+).*$/m.exec(body)
  if (agentLine?.[1]) {
    out.agentId = agentLine[1]
    body = body.replace(agentLine[0], '')
  }
  out.report = body.trim()
  return out
}

// ─── Entrées ────────────────────────────────────────────────────────────────

export interface Todo {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  activeForm?: string
}

export function parseTodos(input: Record<string, unknown>): Todo[] {
  return records(input.todos).flatMap((t) => {
    const content = str(t.content)
    if (!content) return []
    const status: Todo['status'] =
      t.status === 'completed' ? 'completed' : t.status === 'in_progress' ? 'in_progress' : 'pending'
    const activeForm = str(t.activeForm)
    return [activeForm ? { content, status, activeForm } : { content, status }]
  })
}

export interface Question {
  question: string
  header?: string
  multiSelect: boolean
  options: Array<{ label: string; description?: string }>
}

export function parseQuestions(input: Record<string, unknown>): Question[] {
  return records(input.questions).flatMap((q) => {
    const question = str(q.question)
    if (!question) return []
    const options = records(q.options).flatMap((o) => {
      const label = str(o.label)
      if (!label) return []
      const description = str(o.description)
      return [description ? { label, description } : { label }]
    })
    const header = str(q.header)
    const base = { question, multiSelect: q.multiSelect === true, options }
    return [header ? { ...base, header } : base]
  })
}

export interface EditPair {
  oldString: string
  newString: string
  replaceAll: boolean
}

/** Edit (une paire) ou MultiEdit (`edits`). */
export function parseEdits(input: Record<string, unknown>): EditPair[] {
  const list = Array.isArray(input.edits) ? records(input.edits) : [input]
  return list.flatMap((e) => {
    const oldString = str(e.old_string)
    const newString = str(e.new_string)
    if (oldString === undefined || newString === undefined) return []
    return [{ oldString, newString, replaceAll: e.replace_all === true }]
  })
}

// ─── Résumés d'une ligne ────────────────────────────────────────────────────

export interface ToolTarget {
  /** Texte court à afficher (chemin raccourci, commande, motif…). */
  text: string
  /** Chemin à ouvrir au clic, tel qu'écrit par le modèle. */
  path?: string
  /** Vrai si le texte est du code (police à chasse fixe). */
  mono: boolean
}

/** Ce sur quoi porte l'outil, pour l'en-tête des cartes et les lignes compactes des groupes. */
export function toolTarget(call: ToolCall, cwd: string): ToolTarget | null {
  const input = call.input
  const path = str(input.file_path) ?? str(input.notebook_path)
  switch (call.name) {
    case 'Read':
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return path ? { text: shortenPath(path, cwd), path, mono: true } : null
    case 'Bash': {
      const description = str(input.description)
      const command = str(input.command)
      if (description) return { text: description, mono: false }
      return command ? { text: firstLine(command), mono: true } : null
    }
    case 'Grep':
    case 'Glob': {
      const pattern = str(input.pattern)
      return pattern ? { text: pattern, mono: true } : null
    }
    case 'WebFetch': {
      const url = str(input.url)
      return url ? { text: url.replace(/^https?:\/\//, ''), mono: false } : null
    }
    case 'WebSearch': {
      const query = str(input.query)
      return query ? { text: query, mono: false } : null
    }
    case 'TodoWrite': {
      const todos = parseTodos(input)
      return { text: `${todos.length} tâche${todos.length > 1 ? 's' : ''}`, mono: false }
    }
    case 'Agent':
    case 'Task': {
      const description = str(input.description)
      return description ? { text: description, mono: false } : null
    }
    default: {
      if (path) return { text: shortenPath(path, cwd), path, mono: true }
      const first = Object.values(input).find((v): v is string => typeof v === 'string' && v.trim() !== '')
      return first ? { text: firstLine(first), mono: false } : null
    }
  }
}

/** Libellé d'outil affiché : nom court pour les outils MCP. */
export function toolDisplayName(name: string): string {
  return shortToolName(name)
}

/** Serveur d'un outil MCP (`mcp__linear__create_issue` → `linear`). */
export function mcpServer(name: string): string | null {
  return /^mcp__(.+?)__/.exec(name)?.[1] ?? null
}

// ─── Tours ──────────────────────────────────────────────────────────────────

/** Le texte d'un tour en Markdown, pour le bouton « Copier ». */
export function turnMarkdown(blocks: TurnBlock[]): string {
  return blocks.flatMap((b) => (b.type === 'text' && b.text.trim() ? [b.text.trim()] : [])).join('\n\n')
}

/** Dernière étape visible d'une conversation d'agent, pour la carte repliée d'un agent en cours. */
export function lastStep(items: TranscriptItem[], cwd: string): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item?.kind !== 'turn') continue
    for (let j = item.blocks.length - 1; j >= 0; j--) {
      const block = item.blocks[j]
      if (!block) continue
      if (block.type === 'tool') {
        const target = toolTarget(block.call, cwd)
        const name = toolDisplayName(block.call.name)
        return target ? `${name} · ${target.text}` : name
      }
      if (block.type === 'text' && block.text.trim()) return firstLine(block.text)
    }
  }
  return null
}

/** Le premier prompt d'un agent répète sa consigne (déjà affichée par la carte) : on le saute. */
export function skipRepeatedPrompt(items: TranscriptItem[], prompt: string | undefined): TranscriptItem[] {
  const first = items[0]
  if (first?.kind === 'prompt' && prompt && first.text.trim() === prompt.trim()) return items.slice(1)
  return items
}
