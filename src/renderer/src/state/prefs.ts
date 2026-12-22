import type { Effort, PermissionModeChoice, RunSettings } from '@shared/runner'

/**
 * Préférences de la barre de prompt, dans le `localStorage` de la fenêtre (persisté dans le dossier
 * de l'app, TODO phase 4) : mode par projet (31), dernier modèle et effort choisis (32), brouillons
 * par session (49). Toute lecture ou écriture peut échouer (stockage plein, absent dans les tests) :
 * on retombe alors sur la valeur par défaut, sans erreur.
 */

const PREFIX = 'wally.'
const MODES: readonly string[] = ['default', 'acceptEdits', 'plan', 'auto']
const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']

function read(key: string): string | null {
  try {
    return localStorage.getItem(PREFIX + key)
  } catch {
    return null
  }
}

/** `undefined` ou vide : la clé est retirée. */
function write(key: string, value: string | undefined): void {
  try {
    if (value === undefined || value === '') localStorage.removeItem(PREFIX + key)
    else localStorage.setItem(PREFIX + key, value)
  } catch {
    // Préférence perdue : sans gravité.
  }
}

// ─── Mode par projet ────────────────────────────────────────────────────────

export function modeForProject(cwd: string): PermissionModeChoice | undefined {
  const value = read(`mode:${cwd}`)
  return value && MODES.includes(value) ? (value as PermissionModeChoice) : undefined
}

/** `undefined` : le projet revient au mode de ses réglages. */
export function setModeForProject(cwd: string, mode: PermissionModeChoice | undefined): void {
  write(`mode:${cwd}`, mode)
}

// ─── Dernier modèle et effort ───────────────────────────────────────────────

export function lastModel(): string | undefined {
  return read('model') ?? undefined
}

export function setLastModel(model: string | undefined): void {
  write('model', model)
}

export function lastEffort(): Effort | undefined {
  const value = read('effort')
  return value && EFFORTS.includes(value) ? (value as Effort) : undefined
}

export function setLastEffort(effort: Effort | undefined): void {
  write('effort', effort)
}

/** Réglages de départ d'une session du dossier `cwd` : mode du projet, dernier modèle et effort. */
export function initialSettings(cwd: string): RunSettings {
  const settings: RunSettings = {}
  const mode = modeForProject(cwd)
  const model = lastModel()
  const effort = lastEffort()
  if (mode) settings.mode = mode
  if (model) settings.model = model
  if (effort) settings.effort = effort
  return settings
}

/** Mémorise un choix de la barre : le mode pour le projet, le modèle et l'effort pour tous. */
export function rememberSettings(cwd: string, settings: RunSettings): void {
  setModeForProject(cwd, settings.mode)
  setLastModel(settings.model)
  setLastEffort(settings.effort)
}

// ─── Sessions automatiques ──────────────────────────────────────────────────

export function loadShowAutomatic(): boolean {
  return read('showAutomatic') === '1'
}

export function saveShowAutomatic(value: boolean): void {
  write('showAutomatic', value ? '1' : undefined)
}

// ─── Épingles ───────────────────────────────────────────────────────────────

/** Ids des sessions épinglées. Pas de `tagSession` : un tag SDK est unique et écrit dans le JSONL du terminal. */
export const loadPinned = (): string[] => readIds('pinned')
export const savePinned = (ids: readonly string[]): void => writeIds('pinned', ids)

// ─── Branches repliées ──────────────────────────────────────────────────────

/** Ids des sessions dont les branches sont repliées dans la liste. */
export const loadCollapsedForks = (): string[] => readIds('collapsedForks')
export const saveCollapsedForks = (ids: readonly string[]): void => writeIds('collapsedForks', ids)

function readIds(key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(read(key) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function writeIds(key: string, ids: readonly string[]): void {
  write(key, ids.length ? JSON.stringify(ids) : undefined)
}

// ─── Brouillons ─────────────────────────────────────────────────────────────

export function loadDraft(key: string): string {
  return read(`draft:${key}`) ?? ''
}

/** Un brouillon vide (ou fait de blancs) est retiré. */
export function saveDraft(key: string, text: string): void {
  const had = loadDraft(key) !== ''
  write(`draft:${key}`, text.trim() ? text : undefined)
  if (had !== (loadDraft(key) !== '')) for (const listener of draftListeners) listener()
}

const draftListeners = new Set<() => void>()

/** Prévient quand une session gagne ou perd son brouillon (pas à chaque frappe). */
export function onDraftsChange(listener: () => void): () => void {
  draftListeners.add(listener)
  return () => {
    draftListeners.delete(listener)
  }
}
