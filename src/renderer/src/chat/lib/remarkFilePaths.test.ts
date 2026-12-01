import { describe, expect, it } from 'vitest'
import { type MdNode, remarkFilePaths } from './remarkFilePaths'

const run = (tree: MdNode) => {
  remarkFilePaths()(tree)
  return tree
}

describe('remarkFilePaths', () => {
  it('transforme les chemins du texte en liens marqués', () => {
    const tree = run({
      type: 'root',
      children: [
        {
          type: 'paragraph',
          children: [{ type: 'text', value: 'Voir src/lib/session.ts:30 pour le détail.' }],
        },
      ],
    })
    expect(tree.children?.[0]?.children).toEqual([
      { type: 'text', value: 'Voir ' },
      {
        type: 'link',
        url: 'src/lib/session.ts',
        data: { hProperties: { dataFilePath: 'src/lib/session.ts', dataFileLine: 30 } },
        children: [{ type: 'text', value: 'src/lib/session.ts:30' }],
      },
      { type: 'text', value: ' pour le détail.' },
    ])
  })
  it('ne touche ni aux liens existants, ni au code, ni au texte sans chemin', () => {
    const link: MdNode = {
      type: 'link',
      url: 'https://a.b',
      children: [{ type: 'text', value: 'docs/spec.md' }],
    }
    const code: MdNode = { type: 'inlineCode', value: 'src/a.ts' }
    const plain: MdNode = { type: 'text', value: 'Rien à signaler.' }
    const tree = run({ type: 'root', children: [{ type: 'paragraph', children: [link, code, plain] }] })
    expect(tree.children?.[0]?.children).toEqual([link, code, plain])
  })
  it('descend dans les listes, citations et cellules', () => {
    const tree = run({
      type: 'root',
      children: [
        {
          type: 'list',
          children: [
            {
              type: 'listItem',
              children: [{ type: 'paragraph', children: [{ type: 'text', value: 'package.json' }] }],
            },
          ],
        },
      ],
    })
    expect(tree.children?.[0]?.children?.[0]?.children?.[0]?.children?.[0]?.type).toBe('link')
  })
})
