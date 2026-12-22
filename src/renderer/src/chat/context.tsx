import type { AgentNode } from '@shared/model'
import type { RunTask } from '@shared/runner'
import { createContext, useCallback, useContext, useState, useSyncExternalStore } from 'react'
import { replaceEqualDeep } from './lib/stable'

/**
 * Contextes du chat, séparés pour que chacun ne réveille que ses lecteurs :
 * - `ChatActions` est stable pour toute la vie de la conversation (ouvrir un fichier, signaler
 *   qu'un contenu a grandi) ;
 * - `Agents` change quand un sous-agent avance : seules les cartes d'agents le lisent ;
 * - `Expansion` garde l'état déplié/replié hors des composants, car la liste virtualisée
 *   démonte les éléments sortis de l'écran.
 */

export interface OpenFileOptions {
  quickLook?: boolean
}

export interface ChatActions {
  /** Dossier de la session, pour raccourcir les chemins affichés. */
  cwd: string
  /**
   * Ouvre un fichier : chemin absolu (résolu depuis `cwd`) ou `~/…`, ligne éventuelle ;
   * `quickLook` (⌥-clic) l'ouvre en aperçu rapide au lieu d'un onglet.
   */
  openFile: (path: string, line?: number, options?: OpenFileOptions) => void
  /** Le chemin que `openFile` ouvrirait pour ce lien (absolu ou `~/…`). */
  resolve: (path: string) => string
  /** Un contenu chargé après coup (diagramme, image) a pu grandir : la liste recolle au bas si elle y était. */
  contentResized: () => void
  /** Le premier message de la session (avant toute compaction) : pas de « Modifier » (une nouvelle session fait la même chose). */
  firstPromptId?: string | null
  /** Réponses dont on ne peut pas repartir (`lib/branchCut.ts`) ; stable tant que la liste ne change pas. */
  unbranchable?: ReadonlySet<string>
}

const noop = () => {}

export const ChatActionsContext = createContext<ChatActions>({
  cwd: '',
  openFile: noop,
  resolve: (path) => path,
  contentResized: noop,
})
/**
 * Clic droit sur un lien de fichier (chemin rendu par `ChatActions.resolve`) : l'appelant décide s'il y a un menu (Linky, facultatif).
 * `null` hors de l'app (bacs à sable) : le lien n'écoute pas le clic droit.
 */
export const FileMenuContext = createContext<((path: string) => void) | null>(null)
export const AgentsContext = createContext<Record<string, AgentNode>>({})
/**
 * Ce que les cartes savent du run vivant de la session : l'arrêt d'une tâche et l'ouverture du
 * panneau Agents. Ces actions sont stables ; les tâches, qui changent sans cesse, vivent à part
 * (`TasksStore`) pour qu'une carte ne se redessine qu'au changement de SA tâche.
 * Hors run de Wally (session du terminal), `canStop` est faux.
 */
export interface AgentControls {
  /** Les tâches du run vivant (stable : seul son contenu change). */
  tasks: TasksStore
  /** La session est tenue par un run de Wally : on peut arrêter ses tâches. */
  canStop: boolean
  stopAgent: (taskId: string) => void
  stopAll: () => void
  openAgentPanel: (toolUseId: string) => void
  /** « type · description » de l'agent qui porte cet `agentId`, pour dire d'où vient une demande. */
  agentLabel: (agentId: string) => string | undefined
  /** Début (ms) de l'agent d'après son fichier, pour que puce et carte affichent le même chrono. */
  agentStartedAt: (agentId: string) => number | undefined
}

/**
 * Les tâches du run vivant, hors de React : `useTask` s'y abonne par sélection. Le partage structurel
 * garde l'identité d'une tâche inchangée quand le run est renvoyé en entier par IPC.
 */
export class TasksStore {
  private tasks: readonly RunTask[] = []
  private readonly listeners = new Set<() => void>()
  get = (): readonly RunTask[] => this.tasks
  set(next: readonly RunTask[]): void {
    const shared = replaceEqualDeep(this.tasks, next)
    if (shared === this.tasks) return
    this.tasks = shared
    for (const listener of this.listeners) listener()
  }
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
}

const NO_CONTROLS: AgentControls = {
  tasks: new TasksStore(),
  canStop: false,
  stopAgent: noop,
  stopAll: noop,
  openAgentPanel: noop,
  agentLabel: () => undefined,
  agentStartedAt: () => undefined,
}

export const AgentControlsContext = createContext<AgentControls>(NO_CONTROLS)
export const ExpansionContext = createContext<Map<string, boolean> | null>(null)

export function useChatActions(): ChatActions {
  return useContext(ChatActionsContext)
}

export function useAgent(toolUseId: string): AgentNode | undefined {
  return useContext(AgentsContext)[toolUseId]
}

export function useAgentControls(): AgentControls {
  return useContext(AgentControlsContext)
}

/** La tâche du run qui correspond à un outil (`toolUseId`) ou à un agent (`agentId` = `task_id`). */
export function useTask(toolUseId: string, agentId?: string): RunTask | undefined {
  const store = useContext(AgentControlsContext).tasks
  return useSyncExternalStore(store.subscribe, () => {
    const tasks = store.get()
    return (
      tasks.find((t) => t.toolUseId === toolUseId) ??
      (agentId ? tasks.find((t) => t.id === agentId) : undefined)
    )
  })
}

/** État déplié d'un élément, conservé quand la liste le démonte puis le remonte. */
export function useExpanded(key: string, initial = false): [boolean, () => void] {
  const store = useContext(ExpansionContext)
  const [open, setOpen] = useState(() => store?.get(key) ?? initial)
  const toggle = useCallback(() => {
    const next = !open
    store?.set(key, next)
    setOpen(next)
  }, [open, store, key])
  return [open, toggle]
}
