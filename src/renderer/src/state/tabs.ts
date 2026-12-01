/**
 * Onglets façon IDE (spec §3) : « Chat » toujours premier et jamais fermé, puis un onglet par
 * fichier ouvert. Chaque session garde ses onglets tant que l'app est ouverte.
 */

/** Même union que `ViewerMode` de la visionneuse. */
export type TabMode = 'preview' | 'source' | 'changes'

export interface FileTab {
  /** Chemin absolu : l'identité de l'onglet. */
  path: string
  mode: TabMode
  /** Dernier saut de ligne demandé ; un nouveau `nonce` relance le saut même vers la même ligne. */
  reveal?: { line: number; nonce: number }
}

export interface TabsState {
  tabs: FileTab[]
  /** `null` : l'onglet Chat. */
  active: string | null
}

export const EMPTY_TABS: TabsState = { tabs: [], active: null }

export type TabsAction =
  /** Ouvre (ou ramène) un onglet. `mode` force un mode ; sinon un onglet neuf prend `initialMode`. */
  | { type: 'open'; path: string; initialMode: TabMode; mode?: TabMode; line?: number; nonce: number }
  | { type: 'close'; path: string }
  | { type: 'activate'; path: string | null }
  | { type: 'setMode'; path: string; mode: TabMode }
  /** Onglet suivant ou précédent, Chat compris, en boucle. */
  | { type: 'cycle'; delta: 1 | -1 }

export function tabsReducer(state: TabsState, action: TabsAction): TabsState {
  switch (action.type) {
    case 'open': {
      const reveal = action.line ? { line: action.line, nonce: action.nonce } : undefined
      const existing = state.tabs.find((t) => t.path === action.path)
      if (existing) {
        const updated: FileTab = {
          ...existing,
          mode: action.mode ?? existing.mode,
          ...(reveal ? { reveal } : {}),
        }
        return { tabs: state.tabs.map((t) => (t === existing ? updated : t)), active: action.path }
      }
      const tab: FileTab = {
        path: action.path,
        mode: action.mode ?? action.initialMode,
        ...(reveal ? { reveal } : {}),
      }
      // Comme un IDE : le nouvel onglet s'ouvre juste après l'onglet actif.
      const at = state.active === null ? 0 : state.tabs.findIndex((t) => t.path === state.active) + 1
      return { tabs: [...state.tabs.slice(0, at), tab, ...state.tabs.slice(at)], active: action.path }
    }
    case 'close': {
      const index = state.tabs.findIndex((t) => t.path === action.path)
      if (index < 0) return state
      const tabs = state.tabs.filter((_, i) => i !== index)
      if (state.active !== action.path) return { ...state, tabs }
      // L'onglet fermé était actif : son voisin de droite, sinon de gauche, sinon le chat.
      const next = tabs[index] ?? tabs[index - 1]
      return { tabs, active: next?.path ?? null }
    }
    case 'activate':
      if (action.path !== null && !state.tabs.some((t) => t.path === action.path)) return state
      return state.active === action.path ? state : { ...state, active: action.path }
    case 'setMode':
      return {
        ...state,
        tabs: state.tabs.map((t) => (t.path === action.path ? { ...t, mode: action.mode } : t)),
      }
    case 'cycle': {
      const order = [null, ...state.tabs.map((t) => t.path)]
      const current = order.indexOf(state.active)
      const next = order[(current + action.delta + order.length) % order.length] ?? null
      return next === state.active ? state : { ...state, active: next }
    }
  }
}

/** Les onglets de toutes les sessions. */
export type TabsBySession = Record<string, TabsState>

export function tabsBySessionReducer(
  state: TabsBySession,
  { sessionId, action }: { sessionId: string; action: TabsAction },
): TabsBySession {
  const current = state[sessionId] ?? EMPTY_TABS
  const next = tabsReducer(current, action)
  return next === current ? state : { ...state, [sessionId]: next }
}
