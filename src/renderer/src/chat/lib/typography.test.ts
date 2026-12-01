import { describe, expect, it } from 'vitest'
import type { MdNode } from './remarkFilePaths'
import { frenchSpacing, remarkFrenchSpacing } from './typography'

describe('frenchSpacing', () => {
  it('rend insécable l’espace avant : ; ! ? » et après «', () => {
    expect(frenchSpacing('Avant de corriger, deux questions : la première ?')).toBe(
      'Avant de corriger, deux questions : la première ?',
    )
    expect(frenchSpacing('« Réponse » ; fin !')).toBe('« Réponse » ; fin !')
  })
  it('ne touche pas au reste', () => {
    expect(frenchSpacing('Note: rien à faire.')).toBe('Note: rien à faire.')
    expect(frenchSpacing('https://a.b/c?d=1')).toBe('https://a.b/c?d=1')
  })
  it('le plugin épargne le code', () => {
    const tree: MdNode = {
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [
            { type: 'text', value: 'Voir ceci :' },
            { type: 'inlineCode', value: 'a ? b : c' },
          ],
        },
        { type: 'code', value: 'x ? y : z' },
      ],
    }
    remarkFrenchSpacing()(tree)
    expect(tree.children?.[0]?.children?.[0]?.value).toBe('Voir ceci :')
    expect(tree.children?.[0]?.children?.[1]?.value).toBe('a ? b : c')
    expect(tree.children?.[1]?.value).toBe('x ? y : z')
  })
})
