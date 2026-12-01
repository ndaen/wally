import type { ComposerCatalog } from '@shared/runner'
import { describe, expect, it, vi } from 'vitest'
import {
  defaultModelHint,
  effectiveMode,
  effortChoices,
  modelChoices,
  modelLabel,
  nextMode,
  settingsActions,
  withModel,
  withSetting,
} from './settings'

const CATALOG: ComposerCatalog = {
  cwd: '/p',
  models: [
    { value: 'default', label: 'Défaut', description: 'Opus 4.5 · recommandé', efforts: ['low', 'high'] },
    { value: 'opus', label: 'Opus 4.5', description: '', efforts: ['low', 'medium', 'high', 'max'] },
    { value: 'sonnet', label: 'Sonnet 4.5', description: '', efforts: ['low', 'medium', 'high'] },
    { value: 'haiku', label: 'Haiku 4.5', description: '', efforts: [] },
  ],
  commands: [],
  defaults: { effort: 'high' },
}

describe('modes', () => {
  it('⇧Tab fait le tour des modes comme au terminal', () => {
    expect(nextMode('default')).toBe('acceptEdits')
    expect(nextMode('acceptEdits')).toBe('plan')
    expect(nextMode('plan')).toBe('auto')
    expect(nextMode('auto')).toBe('default')
  })

  it('prend le choix, sinon les réglages, sinon « default »', () => {
    expect(effectiveMode({ mode: 'plan' }, CATALOG)).toBe('plan')
    expect(effectiveMode({}, { ...CATALOG, defaults: { mode: 'acceptEdits' } })).toBe('acceptEdits')
    expect(effectiveMode({}, null)).toBe('default')
  })
})

describe('modèles et efforts', () => {
  it('la ligne « default » du SDK devient l’entrée « Par défaut »', () => {
    expect(modelChoices(CATALOG).map((m) => m.value)).toEqual(['opus', 'sonnet', 'haiku'])
    expect(defaultModelHint(CATALOG)).toBe('Opus 4.5 · recommandé')
    expect(defaultModelHint({ ...CATALOG, defaults: { model: 'sonnet' } })).toBe('Sonnet 4.5')
  })

  it('nomme un modèle hors catalogue par sa valeur', () => {
    expect(modelLabel('sonnet', CATALOG)).toBe('Sonnet 4.5')
    expect(modelLabel('claude-opus-4-5-20251101', CATALOG)).toBe('claude-opus-4-5-20251101')
    expect(modelLabel(undefined, CATALOG)).toBeNull()
  })

  it('propose les efforts du modèle en vigueur', () => {
    expect(effortChoices({ model: 'sonnet' }, CATALOG)).toEqual(['low', 'medium', 'high'])
    expect(effortChoices({ model: 'haiku' }, CATALOG)).toEqual([])
    expect(effortChoices({}, CATALOG)).toEqual(['low', 'high'])
    expect(effortChoices({}, { ...CATALOG, defaults: { model: 'opus' } })).toHaveLength(4)
    expect(effortChoices({}, null)).toEqual([])
  })

  it('oublie un effort que le nouveau modèle ne connaît pas', () => {
    expect(withModel({ model: 'opus', effort: 'max', mode: 'plan' }, 'sonnet', CATALOG)).toEqual({
      model: 'sonnet',
      mode: 'plan',
    })
    expect(withModel({ model: 'opus', effort: 'medium' }, 'sonnet', CATALOG)).toEqual({
      model: 'sonnet',
      effort: 'medium',
    })
    expect(withModel({ model: 'opus' }, undefined, CATALOG)).toEqual({})
  })

  it('retire une clé remise par défaut', () => {
    expect(withSetting({ effort: 'low', mode: 'plan' }, 'effort', undefined)).toEqual({ mode: 'plan' })
    expect(withSetting({}, 'effort', 'max')).toEqual({ effort: 'max' })
  })
})

describe('settingsActions (palette)', () => {
  it('propose modes, modèles et efforts, la valeur courante marquée, avec l’effet de la barre', () => {
    const change = vi.fn()
    const actions = settingsActions({ settings: { model: 'opus', mode: 'plan' }, catalog: CATALOG, change })
    const current = actions.filter((a) => a.current).map((a) => a.label)
    expect(current).toEqual(['Mode : Plan', 'Modèle : Opus 4.5', 'Effort : Par défaut'])
    expect(actions.filter((a) => a.id.startsWith('mode:'))).toHaveLength(4)
    actions.find((a) => a.label === 'Modèle : Haiku 4.5')?.run()
    expect(change).toHaveBeenLastCalledWith({ mode: 'plan', model: 'haiku' })
    actions.find((a) => a.label === 'Effort : Maximum')?.run()
    expect(change).toHaveBeenLastCalledWith({ model: 'opus', mode: 'plan', effort: 'max' })
  })

  it('sans catalogue, seulement les modes', () => {
    const actions = settingsActions({ settings: {}, catalog: null, change: () => {} })
    expect(actions.map((a) => a.id)).toEqual(['mode:default', 'mode:acceptEdits', 'mode:plan', 'mode:auto'])
  })
})
