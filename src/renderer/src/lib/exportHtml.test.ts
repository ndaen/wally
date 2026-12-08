import type { Conversation, TranscriptItem } from '@shared/model'
import { describe, expect, it } from 'vitest'
import { conversationHtml } from './exportHtml'
import { conversationJson } from './exportJson'
import { exportFileName } from './exportMarkdown'

const NOW = new Date('2026-12-06T10:00:00').getTime()
const conv = (items: TranscriptItem[], extra: Partial<Conversation> = {}): Conversation => ({
  sessionId: 's',
  cwd: '/p/app',
  items,
  agents: {},
  startsAtCompaction: false,
  ...extra,
})
const opts = { title: 'Ma <session>', now: NOW }

describe('conversationHtml', () => {
  it('page autonome, titre échappé, sans script', () => {
    const html = conversationHtml(conv([]), opts)
    expect(html.startsWith('<!doctype html>')).toBe(true)
    expect(html).toContain('<title>Ma &lt;session&gt;</title>')
    expect(html).not.toContain('<script')
    expect(html).toContain('prefers-color-scheme:dark')
  })

  it('conversation vide : titre seul', () => {
    const html = conversationHtml(conv([]), { title: '  ', now: NOW })
    expect(html).toContain('<h1>Conversation</h1>')
    expect(html).not.toContain('class="msg')
  })

  it('échappe tout contenu', () => {
    const html = conversationHtml(
      conv([
        { kind: 'prompt', id: '1', text: '<img src=x onerror=alert(1)>', images: [] },
        {
          kind: 'turn',
          id: '2',
          blocks: [
            { type: 'thinking', text: '<b>pensée</b>' },
            { type: 'text', text: 'Voir :\n\n```html\n<script>x()</script>\n```\n\nfin & <i>' },
          ],
        },
        { kind: 'notice', id: '3', text: '<u>stop</u>' },
      ]),
      opts,
    )
    expect(html).not.toMatch(/<img|<script|<b>|<i>|<u>/)
    expect(html).toContain('<pre><code>&lt;script&gt;x()&lt;/script&gt;</code></pre>')
    expect(html).toContain('<details class="thinking">')
    expect(html).toContain('fin &amp; &lt;i&gt;')
  })

  it('bloc de code de plusieurs lignes, puis bloc non fermé', () => {
    const one = conversationHtml(
      conv([
        {
          kind: 'turn',
          id: '1',
          blocks: [{ type: 'text', text: 'Avant\n\n```ts\nconst a = 1\nconst b = 2\n```\n\nAprès' }],
        },
      ]),
      opts,
    )
    expect(one).toContain('<pre><code>const a = 1\nconst b = 2</code></pre>')
    expect(one).toContain('<p>Après</p>')
    expect(one.match(/<pre>/g)).toHaveLength(1)
    const open = conversationHtml(
      conv([{ kind: 'turn', id: '1', blocks: [{ type: 'text', text: 'Avant\n\n```\nl1\nl2' }] }]),
      opts,
    )
    expect(open).toContain('<pre><code>l1\nl2</code></pre>')
  })

  it('outils sur une ligne, agents repliés avec leur rapport', () => {
    const html = conversationHtml(
      conv(
        [
          {
            kind: 'turn',
            id: '1',
            blocks: [
              { type: 'tool', call: { id: 't1', name: 'Read', input: { file_path: '/p/app/a.ts' } } },
              { type: 'tool', call: { id: 'ag', name: 'Agent', input: { description: 'x' } } },
            ],
          },
        ],
        {
          agents: {
            ag: {
              toolUseId: 'ag',
              agentId: 'a',
              status: 'done',
              depth: 1,
              background: false,
              report: 'Rapport <final>',
              items: [{ kind: 'turn', id: 'i', blocks: [{ type: 'text', text: 'dans l’agent' }] }],
            },
          },
        },
      ),
      opts,
    )
    expect(html).toContain('<strong>Read</strong>')
    expect(html).toContain('<details><summary>')
    expect(html).toContain('dans l’agent')
    expect(html).toContain('Rapport &lt;final&gt;')
  })
})

describe('conversationJson', () => {
  it('JSON valide, sans état interne', () => {
    const json = conversationJson(
      conv([{ kind: 'turn', id: '1', blocks: [], writtenBlocks: { msg_1: 2 } }]),
      opts,
    )
    const data = JSON.parse(json)
    expect(data.title).toBe('Ma <session>')
    expect(data.items).toHaveLength(1)
    expect(json).not.toContain('writtenBlocks')
  })
})

describe('exportFileName (extension)', () => {
  it('prend l’extension demandée', () => {
    expect(exportFileName('66dcb5f0-aaaa', '/p/wally', 'html')).toBe('66dcb5f0-wally.html')
    expect(exportFileName('66dcb5f0-aaaa', '/p/wally', 'json')).toBe('66dcb5f0-wally.json')
  })
})
