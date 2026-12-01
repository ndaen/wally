import { describe, expect, it } from 'vitest'
import { replaceEqualDeep } from './stable'

describe('replaceEqualDeep', () => {
  it('identique en profondeur → l’ancien objet', () => {
    const prev = { items: [{ id: 'a', text: 'x' }], agents: {} }
    const next = structuredClone(prev)
    expect(replaceEqualDeep(prev, next)).toBe(prev)
  })
  it('un élément ajouté : nouveau tableau, anciens éléments réutilisés', () => {
    const prev = { items: [{ id: 'a' }, { id: 'b' }] }
    const next = { items: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }
    const out = replaceEqualDeep(prev, next)
    expect(out).not.toBe(prev)
    expect(out.items).not.toBe(prev.items)
    expect(out.items[0]).toBe(prev.items[0])
    expect(out.items[1]).toBe(prev.items[1])
    expect(out.items[2]).toEqual({ id: 'c' })
  })
  it('un résultat d’outil arrivé : seul le chemin modifié est neuf', () => {
    const prev = {
      items: [
        { id: 'p', text: 'Bonjour' },
        {
          id: 't',
          blocks: [
            { type: 'text', text: 'Je lis' },
            { type: 'tool', call: { id: 'c1' } },
          ],
        },
      ],
    }
    const next = {
      items: [
        { id: 'p', text: 'Bonjour' },
        {
          id: 't',
          blocks: [
            { type: 'text', text: 'Je lis' },
            { type: 'tool', call: { id: 'c1', result: { isError: false, text: 'ok' } } },
          ],
        },
      ],
    }
    const out = replaceEqualDeep(prev, next)
    expect(out.items[0]).toBe(prev.items[0])
    expect(out.items[1]).not.toBe(prev.items[1])
    expect(out.items[1]?.blocks?.[0]).toBe(prev.items[1]?.blocks?.[0])
    expect(out.items[1]?.blocks?.[1]).toEqual(next.items[1]?.blocks?.[1])
  })
  it('clé retirée ou valeur primitive changée → objet neuf', () => {
    expect(replaceEqualDeep({ a: 1, b: 2 }, { a: 1 })).toEqual({ a: 1 })
    const prev = { a: 1 }
    expect(replaceEqualDeep(prev, { a: 2 })).toEqual({ a: 2 })
    expect(replaceEqualDeep({ a: undefined }, { b: undefined })).toEqual({ b: undefined })
  })
})
