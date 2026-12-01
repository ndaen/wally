import type { Conversation, TurnBlock } from '@shared/model'
import { describe, expect, it } from 'vitest'
import { sessionEditedPaths } from './sessionEdits'

const tool = (name: string, input: Record<string, unknown>, isError = false): TurnBlock => ({
  type: 'tool',
  call: { id: `${name}-${JSON.stringify(input)}`, name, input, result: { isError, text: '' } },
})

const conversation: Conversation = {
  sessionId: 's',
  cwd: '/p/app',
  startsAtCompaction: false,
  items: [
    {
      kind: 'turn',
      id: 't1',
      blocks: [
        tool('Edit', { file_path: '/p/app/src/a.ts' }),
        tool('Write', { file_path: 'docs/b.md' }),
        tool('Read', { file_path: '/p/app/c.ts' }),
        tool('Edit', { file_path: '/p/app/raté.ts' }, true),
        tool('NotebookEdit', { notebook_path: '~/n.ipynb' }),
      ],
    },
  ],
  agents: {
    x: {
      toolUseId: 'x',
      agentId: 'a',
      status: 'done',
      depth: 1,
      background: false,
      items: [{ kind: 'turn', id: 't2', blocks: [tool('MultiEdit', { file_path: '/p/app/src/../d.ts' })] }],
    },
  },
}

describe('fichiers modifiés par la session', () => {
  it('rassemble Edit, Write, MultiEdit et NotebookEdit, sous-agents compris, sans les échecs ni les lectures', () => {
    expect([...sessionEditedPaths(conversation, '/Users/moi')].sort()).toEqual([
      '/Users/moi/n.ipynb',
      '/p/app/d.ts',
      '/p/app/docs/b.md',
      '/p/app/src/a.ts',
    ])
  })

  it('sans conversation : rien', () => {
    expect(sessionEditedPaths(null, '/Users/moi').size).toBe(0)
  })
})
