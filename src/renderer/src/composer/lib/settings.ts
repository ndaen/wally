import type { ComposerCatalog, Effort, ModelOption, PermissionModeChoice, RunSettings } from '@shared/runner'

/** Modes, modèles et efforts tels que la barre les présente (31, 32). Pur. */

export interface ModeInfo {
  value: PermissionModeChoice
  label: string
  description: string
}

/** Dans l'ordre du ⇧Tab du terminal. */
export const MODES: readonly ModeInfo[] = [
  {
    value: 'default',
    label: 'Demander',
    description: 'Claude demande avant de modifier un fichier ou de lancer une commande.',
  },
  {
    value: 'acceptEdits',
    label: 'Modifs acceptées',
    description: 'Les modifications de fichiers passent sans demande ; les commandes demandent encore.',
  },
  {
    value: 'plan',
    label: 'Plan',
    description: 'Claude explore et propose un plan, sans rien modifier.',
  },
  {
    value: 'auto',
    label: 'Auto',
    description: 'Claude agit seul ; les actions risquées sont bloquées ou demandées.',
  },
]

export function modeInfo(mode: PermissionModeChoice): ModeInfo {
  return MODES.find((m) => m.value === mode) ?? (MODES[0] as ModeInfo)
}

/** Le mode suivant, pour ⇧Tab. */
export function nextMode(mode: PermissionModeChoice): PermissionModeChoice {
  const index = MODES.findIndex((m) => m.value === mode)
  return (MODES[(index + 1) % MODES.length] as ModeInfo).value
}

export function effectiveMode(settings: RunSettings, catalog: ComposerCatalog | null): PermissionModeChoice {
  return settings.mode ?? catalog?.defaults.mode ?? 'default'
}

export const EFFORT_LABELS: Record<Effort, string> = {
  low: 'Faible',
  medium: 'Moyen',
  high: 'Élevé',
  xhigh: 'Très élevé',
  max: 'Maximum',
}

/** La ligne `default` du SDK est couverte par l'entrée « Par défaut » de la barre. */
export function modelChoices(catalog: ComposerCatalog | null): ModelOption[] {
  return catalog ? catalog.models.filter((m) => m.value !== 'default') : []
}

function findModel(catalog: ComposerCatalog, value: string): ModelOption | undefined {
  return catalog.models.find((m) => m.value === value)
}

/** Le modèle en vigueur : choisi, sinon celui des réglages, sinon la ligne `default` du SDK. */
export function effectiveModel(
  settings: RunSettings,
  catalog: ComposerCatalog | null,
): ModelOption | undefined {
  if (!catalog) return undefined
  const value = settings.model ?? catalog.defaults.model ?? 'default'
  return findModel(catalog, value)
}

/** Nom court d'un modèle pour le bouton : son libellé, ou la valeur brute s'il n'est pas au catalogue. */
export function modelLabel(value: string | undefined, catalog: ComposerCatalog | null): string | null {
  if (!value) return null
  return (catalog && findModel(catalog, value)?.label) ?? value
}

/** Ce que « Par défaut » donne pour le modèle : le modèle des réglages, sinon la description du SDK. */
export function defaultModelHint(catalog: ComposerCatalog | null): string {
  if (!catalog) return ''
  if (catalog.defaults.model) return modelLabel(catalog.defaults.model, catalog) ?? ''
  return findModel(catalog, 'default')?.description ?? ''
}

/** Les efforts proposés : ceux du modèle en vigueur (vide : pas de sélecteur). */
export function effortChoices(settings: RunSettings, catalog: ComposerCatalog | null): Effort[] {
  return effectiveModel(settings, catalog)?.efforts ?? []
}

/** Change de modèle ; l'effort choisi est oublié si le nouveau modèle ne le connaît pas. */
export function withModel(
  settings: RunSettings,
  model: string | undefined,
  catalog: ComposerCatalog | null,
): RunSettings {
  const next: RunSettings = { ...settings, model }
  if (next.model === undefined) delete next.model
  if (settings.effort && !effortChoices(next, catalog).includes(settings.effort)) delete next.effort
  return next
}

/** Retire une clé (le réglage revient à sa valeur par défaut) sans laisser de `undefined` explicite. */
export function withSetting<K extends keyof RunSettings>(
  settings: RunSettings,
  key: K,
  value: RunSettings[K] | undefined,
): RunSettings {
  const next = { ...settings }
  if (value === undefined) delete next[key]
  else next[key] = value
  return next
}

export interface SettingsControls {
  settings: RunSettings
  catalog: ComposerCatalog | null
  /** Même chemin que le choix dans la barre : run vivant mis à jour et préférence mémorisée. */
  change: (next: RunSettings) => void
}

export interface SettingsAction {
  id: string
  label: string
  /** La valeur courante : l'action est marquée. */
  current: boolean
  run: () => void
}

/** Les actions Mode / Modèle / Effort de la palette, avec les mêmes choix et le même effet que la barre. */
export function settingsActions({ settings, catalog, change }: SettingsControls): SettingsAction[] {
  const list: SettingsAction[] = []
  const mode = effectiveMode(settings, catalog)
  for (const m of MODES) {
    list.push({
      id: `mode:${m.value}`,
      label: `Mode : ${m.label}`,
      current: m.value === mode,
      run: () => change({ ...settings, mode: m.value }),
    })
  }
  if (catalog) {
    const models: Array<{ value: string | undefined; label: string }> = [
      { value: undefined, label: 'Par défaut' },
      ...modelChoices(catalog),
    ]
    for (const m of models) {
      list.push({
        id: `model:${m.value ?? ''}`,
        label: `Modèle : ${m.label}`,
        current: m.value === settings.model,
        run: () => change(withModel(settings, m.value, catalog)),
      })
    }
    const efforts: Array<Effort | undefined> = [undefined, ...effortChoices(settings, catalog)]
    if (efforts.length > 1) {
      for (const e of efforts) {
        list.push({
          id: `effort:${e ?? ''}`,
          label: `Effort : ${e ? EFFORT_LABELS[e] : 'Par défaut'}`,
          current: e === settings.effort,
          run: () => change(withSetting(settings, 'effort', e)),
        })
      }
    }
  }
  return list
}
