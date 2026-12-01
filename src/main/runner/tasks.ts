/**
 * Les tâches d'un run (agents et Bash, de fond ou non), tirées des événements `system` du SDK.
 * Réducteur pur : `reduceTasks(état, message, maintenant)` rend le nouvel état (le même objet si
 * rien ne change). Le CONTENU des agents n'est pas ici (il vient des fichiers, décision B).
 *
 * Indépendant de l'ordre (spike p5-agents, séquences réelles `agents.json` / `arret.json`) :
 * - `background_tasks_changed` précède `task_started` pour une tâche de fond, et la suit à la fin ;
 *   un agent de fond peut tout envoyer avant OU après le `result` du tour ;
 * - `background_tasks_changed` est l'état COMPLET des tâches de fond en cours : il remplace ;
 *   une tâche listée mais inconnue est créée depuis la liste, `task_started` la complète ensuite ;
 * - un `task_id` relancé (reprise d'un agent) a un nouveau `run_id` : la tâche repasse en cours ;
 *   une trame d'un `run_id` plus ancien que celui connu est en retard et ignorée ;
 * - les tâches `ambient` (guetteurs, ménage) ne sont jamais montrées.
 * Les tâches finies restent (les `FINISHED_KEPT` plus récentes) : la fenêtre s'en sert pour corriger
 * le statut tant que les fichiers ne le disent pas.
 */
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentUsage } from '@shared/model'
import type { RunTask } from '@shared/runner'

type SystemMessage = Extract<SDKMessage, { type: 'system' }>
type OfSubtype<S extends string> = Extract<SystemMessage, { subtype: S }>

/** Les messages que le réducteur lit ; tout autre message est ignoré. */
export type TaskMessage =
  | OfSubtype<'task_started'>
  | OfSubtype<'task_progress'>
  | OfSubtype<'task_updated'>
  | OfSubtype<'task_notification'>
  | OfSubtype<'background_tasks_changed'>

const TASK_SUBTYPES: readonly string[] = [
  'task_started',
  'task_progress',
  'task_updated',
  'task_notification',
  'background_tasks_changed',
] satisfies TaskMessage['subtype'][]

export const isTaskMessage = (m: SystemMessage): m is TaskMessage => TASK_SUBTYPES.includes(m.subtype)

/** Nombre de tâches finies gardées (les plus récentes). */
export const FINISHED_KEPT = 50

export interface TaskState {
  /** Dans l'ordre de première apparition. */
  readonly tasks: ReadonlyMap<string, RunTask>
  /** `run_id` connu de chaque tâche (absent : CLI sans `run_id`). */
  readonly runIds: ReadonlyMap<string, string>
  /** Tâches `ambient` vues : leurs événements suivants sont ignorés. */
  readonly ambient: ReadonlySet<string>
}

export const emptyTasks = (): TaskState => ({ tasks: new Map(), runIds: new Map(), ambient: new Set() })

const kindOf = (taskType: string | undefined): RunTask['kind'] =>
  taskType === 'local_agent' ? 'agent' : taskType === 'local_bash' ? 'bash' : 'other'

const usageOf = (u: { total_tokens: number; tool_uses: number; duration_ms: number }): AgentUsage => ({
  tokens: u.total_tokens,
  toolUses: u.tool_uses,
  durationMs: u.duration_ms,
})

const isFinished = (t: RunTask) => t.status !== 'running'

/** Copie de travail : on modifie, puis `done()` rend l'original si rien n'a bougé. */
class Draft {
  readonly tasks: Map<string, RunTask>
  readonly runIds: Map<string, string>
  readonly ambient: Set<string>
  private dirty = false

  constructor(private readonly base: TaskState) {
    this.tasks = new Map(base.tasks)
    this.runIds = new Map(base.runIds)
    this.ambient = new Set(base.ambient)
  }

  /** Remplace la tâche si un champ change. Vrai si elle a changé. */
  set(task: RunTask): boolean {
    const before = this.tasks.get(task.id)
    if (before && JSON.stringify(before) === JSON.stringify(task)) return false
    this.tasks.set(task.id, task)
    this.dirty = true
    return true
  }

  setRun(id: string, runId: string | undefined): void {
    if (runId !== undefined && this.runIds.get(id) !== runId) {
      this.runIds.set(id, runId)
      this.dirty = true
    }
  }

  markAmbient(id: string): void {
    if (!this.ambient.has(id)) {
      this.ambient.add(id)
      this.dirty = true
    }
  }

  /** Une trame d'un `run_id` plus ancien que celui connu est en retard. */
  isLate(id: string, runId: string | undefined): boolean {
    const known = this.runIds.get(id)
    return runId !== undefined && known !== undefined && runId < known
  }

  /** Une trame d'un `run_id` plus récent (ou sans `run_id` connu des deux côtés : non). */
  isNewerRun(id: string, runId: string | undefined): boolean {
    const known = this.runIds.get(id)
    return runId !== undefined && known !== undefined && runId > known
  }

  done(): TaskState {
    if (!this.dirty) return this.base
    return { tasks: capFinished(this.tasks), runIds: this.runIds, ambient: this.ambient }
  }
}

/** Garde toutes les tâches en cours et les `FINISHED_KEPT` finies les plus récentes. */
function capFinished(tasks: Map<string, RunTask>): Map<string, RunTask> {
  const finished = [...tasks.values()].filter(isFinished)
  if (finished.length <= FINISHED_KEPT) return tasks
  const drop = finished
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (a.t.endedAt ?? 0) - (b.t.endedAt ?? 0) || a.i - b.i)
    .slice(0, finished.length - FINISHED_KEPT)
  for (const { t } of drop) tasks.delete(t.id)
  return tasks
}

const finish = (task: RunTask, status: RunTask['status'], now: number): RunTask => ({
  ...task,
  status,
  endedAt: task.endedAt ?? now,
})

const relaunch = (task: RunTask, now: number): RunTask => {
  const { endedAt: _end, ...rest } = task
  return { ...rest, status: 'running', startedAt: now }
}

/** Une tâche inconnue, créée depuis ce qu'un événement en dit (le reste arrive avec `task_started`). */
const stub = (id: string, now: number, fields: Partial<RunTask>): RunTask => ({
  id,
  kind: 'other',
  description: '',
  status: 'running',
  background: false,
  startedAt: now,
  ...fields,
})

const defined = <T extends object>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>

export function reduceTasks(state: TaskState, m: TaskMessage, now: number): TaskState {
  const d = new Draft(state)
  switch (m.subtype) {
    case 'task_started': {
      if (m.ambient || m.skip_transcript || d.ambient.has(m.task_id)) {
        d.markAmbient(m.task_id)
        return d.done()
      }
      if (d.isLate(m.task_id, m.run_id)) return d.done()
      const before = d.tasks.get(m.task_id)
      const fields = defined({
        kind: kindOf(m.task_type),
        // Une relance (SendMessage, même task_id) porte un autre tool_use_id : on garde l'appel Agent d'origine.
        toolUseId: before?.toolUseId ?? m.tool_use_id,
        parentTaskId: m.parent_task_id,
        description: m.description,
        agentType: m.subagent_type,
        background: m.is_backgrounded,
      })
      let task = before ? { ...before, ...fields } : stub(m.task_id, now, fields)
      // Une tâche finie qui redémarre (nouveau `run_id`, ou aucun moyen de dire que c'est le même) repart.
      if (before && isFinished(before) && (d.isNewerRun(m.task_id, m.run_id) || m.run_id === undefined))
        task = relaunch(task, now)
      d.set(task)
      d.setRun(m.task_id, m.run_id)
      return d.done()
    }
    case 'task_progress': {
      if (d.ambient.has(m.task_id) || d.isLate(m.task_id, m.run_id)) return d.done()
      const before =
        d.tasks.get(m.task_id) ??
        stub(m.task_id, now, {
          kind: m.subagent_type ? 'agent' : 'other',
          ...defined({ toolUseId: m.tool_use_id, description: m.description, agentType: m.subagent_type }),
        })
      d.set({ ...before, usage: usageOf(m.usage), ...defined({ lastTool: m.last_tool_name }) })
      d.setRun(m.task_id, m.run_id)
      return d.done()
    }
    case 'task_updated': {
      const before = d.tasks.get(m.task_id)
      if (!before || d.isLate(m.task_id, m.run_id)) return d.done()
      const { status, is_backgrounded: background, description } = m.patch
      let task: RunTask = {
        ...before,
        ...defined({ background, description }),
      }
      // La notification fait foi sur la fin : un patch ne change pas une tâche déjà finie.
      if (!isFinished(before)) {
        if (status === 'completed') task = finish(task, 'done', now)
        else if (status === 'failed') task = finish(task, 'failed', now)
        else if (status === 'killed') task = finish(task, 'stopped', now)
      }
      d.set(task)
      return d.done()
    }
    case 'task_notification': {
      if (m.skip_transcript || m.ambient || d.ambient.has(m.task_id)) {
        d.markAmbient(m.task_id)
        return d.done()
      }
      if (d.isLate(m.task_id, m.run_id)) return d.done()
      const before =
        d.tasks.get(m.task_id) ??
        stub(m.task_id, now, defined({ toolUseId: m.tool_use_id, description: m.summary }))
      const status = m.status === 'completed' ? 'done' : m.status === 'failed' ? 'failed' : 'stopped'
      d.set({ ...finish(before, status, now), ...(m.usage ? { usage: usageOf(m.usage) } : {}) })
      d.setRun(m.task_id, m.run_id)
      return d.done()
    }
    case 'background_tasks_changed': {
      const listed = new Set<string>()
      for (const entry of m.tasks) {
        if (entry.ambient) {
          d.markAmbient(entry.task_id)
          continue
        }
        if (d.isLate(entry.task_id, entry.run_id)) continue
        const before = d.tasks.get(entry.task_id)
        const fields = defined({
          kind: kindOf(entry.task_type),
          description: entry.description,
          agentType: entry.subagent_type,
          parentTaskId: entry.parent_task_id,
        })
        if (!before) {
          d.set(stub(entry.task_id, now, { ...fields, background: true }))
        } else if (isFinished(before) && d.isNewerRun(entry.task_id, entry.run_id)) {
          d.set(relaunch({ ...before, ...fields, background: true }, now))
        } else if (isFinished(before)) {
          continue // un reste d'avant la fin : la fin fait foi
        } else {
          d.set({ ...before, ...fields, background: true })
        }
        d.setRun(entry.task_id, entry.run_id)
        listed.add(entry.task_id)
      }
      // Remplacer : une tâche de fond en cours qui n'est plus listée est partie (sa notification,
      // si elle arrive, précisera si elle a échoué ou été arrêtée).
      for (const task of d.tasks.values())
        if (task.status === 'running' && task.background && !listed.has(task.id))
          d.set(finish(task, 'done', now))
      return d.done()
    }
  }
}

// ─── Lectures ───────────────────────────────────────────────────────────────

export const taskList = (state: TaskState): RunTask[] => [...state.tasks.values()]

export const runningTasks = (state: TaskState): RunTask[] =>
  taskList(state).filter((t) => t.status === 'running')

/** Les tâches de fond en cours : ce qui empêche le run de s'endormir. */
export const runningBackground = (state: TaskState): number =>
  runningTasks(state).filter((t) => t.background).length

/** Début ou fin de tâche (et non une simple progression) : de quoi décider d'une émission urgente. */
export const taskShape = (state: TaskState): string =>
  taskList(state)
    .map((t) => `${t.id}:${t.status}:${t.background ? 'b' : 'f'}`)
    .join('|')

/** Plus aucun événement ne viendra (`close()`, processus arrêté) : les tâches en cours sont arrêtées. */
export function stopRunning(state: TaskState, now: number): TaskState {
  if (runningTasks(state).length === 0) return state
  const d = new Draft(state)
  for (const task of d.tasks.values()) if (task.status === 'running') d.set(finish(task, 'stopped', now))
  return d.done()
}
