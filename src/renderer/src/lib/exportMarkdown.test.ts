import type { Conversation, TranscriptItem } from '@shared/model'
import { describe, expect, it } from 'vitest'
import { conversationMarkdown, exportFileName } from './exportMarkdown'

const NOW = new Date('2026-12-06T10:00:00').getTime()

function conv(items: TranscriptItem[], extra: Partial<Conversation> = {}): Conversation {
  return { sessionId: 's', cwd: '/p/app', items, agents: {}, startsAtCompaction: false, ...extra }
}

const opts = { title: 'Ma session', now: NOW }

describe('conversationMarkdown', () => {
  it('titre, date, dossier, puis les messages dans l’ordre', () => {
    const md = conversationMarkdown(
      conv([
        { kind: 'prompt', id: '1', text: ' Bonjour ', images: [] },
        { kind: 'turn', id: '2', blocks: [{ type: 'text', text: 'Salut !' }] },
      ]),
      opts,
    )
    expect(md.startsWith('# Ma session\n\n*Exportée de Wally le ')).toBe(true)
    expect(md).toContain('`/p/app`*')
    expect(md.indexOf('## Vous\n\nBonjour')).toBeLessThan(md.indexOf('## Claude\n\nSalut !'))
    expect(md.endsWith('\n')).toBe(true)
  })

  it('garde les blocs de code tels quels et exclut les pensées', () => {
    const text = 'Voici :\n\n```ts\nconst a = 1\n```'
    const md = conversationMarkdown(
      conv([
        {
          kind: 'turn',
          id: '1',
          blocks: [
            { type: 'thinking', text: 'secret de réflexion' },
            { type: 'text', text },
          ],
        },
      ]),
      opts,
    )
    expect(md).toContain(text)
    expect(md).not.toContain('secret de réflexion')
  })

  it('résume chaque outil en une ligne, sans son résultat', () => {
    const md = conversationMarkdown(
      conv([
        {
          kind: 'turn',
          id: '1',
          blocks: [
            {
              type: 'tool',
              call: {
                id: 't1',
                name: 'Read',
                input: { file_path: '/p/app/src/a.ts' },
                result: { isError: false, text: 'CONTENU_LONG' },
              },
            },
            { type: 'tool', call: { id: 't2', name: 'Bash', input: { command: 'npm test' } } },
            { type: 'text', text: 'Fini.' },
          ],
        },
      ]),
      opts,
    )
    expect(md).toContain('- **Read** `src/a.ts` — fait\n- **Bash** `npm test` — en cours\n\nFini.')
    expect(md).not.toContain('CONTENU_LONG')
  })

  it('statut réel des agents et tâches de fond, pas le « lancé » du résultat', () => {
    const launched = { isError: false, text: 'launched' }
    const call = (id: string, name: string, input: Record<string, unknown> = {}) =>
      ({ type: 'tool', call: { id, name, input, result: launched } }) as const
    const node = (toolUseId: string, status: 'running' | 'stopped'): Conversation['agents'][string] => ({
      toolUseId,
      agentId: toolUseId,
      status,
      depth: 1,
      background: true,
      items: [],
    })
    const md = conversationMarkdown(
      conv(
        [
          {
            kind: 'turn',
            id: '1',
            blocks: [
              call('a1', 'Agent', { description: 'Un' }),
              call('a2', 'Agent', { description: 'Deux' }),
              {
                type: 'tool',
                call: {
                  id: 'b1',
                  name: 'Bash',
                  input: { command: 'make', run_in_background: true },
                  result: launched,
                  completion: { status: 'failed' },
                },
              },
            ],
          },
        ],
        { agents: { a1: node('a1', 'running'), a2: node('a2', 'stopped') } },
      ),
      opts,
    )
    expect(md).toContain('Un — en cours')
    expect(md).toContain('Deux — arrêté')
    expect(md).toContain('`make` — échec')
  })

  it('un tour sans texte ni outil n’apparaît pas ; les images sont comptées', () => {
    const md = conversationMarkdown(
      conv([
        { kind: 'turn', id: '1', blocks: [{ type: 'thinking', text: 'x' }] },
        {
          kind: 'prompt',
          id: '2',
          text: 'Regarde',
          images: [{ mediaType: 'image/png', dataUrl: 'data:AAA' }],
        },
      ]),
      opts,
    )
    expect(md).not.toContain('## Claude')
    expect(md).toContain('*1 image jointe*')
    expect(md).not.toContain('data:AAA')
  })

  it('compaction, commande (sortie dans un bloc sûr), avis', () => {
    const md = conversationMarkdown(
      conv(
        [
          { kind: 'compaction', id: '1', summary: 'Résumé court\nsuite' },
          { kind: 'command', id: '2', name: '/model', args: 'opus', output: 'avec ``` dedans' },
          { kind: 'notice', id: '3', text: 'Interrompu' },
        ],
        { startsAtCompaction: true },
      ),
      opts,
    )
    expect(md).toContain('*L’historique commence à une compaction.*')
    expect(md).toContain('> **Conversation compactée.** Résumé court')
    expect(md).toContain('**Commande** `/model opus`\n\n````\navec ``` dedans\n````')
    expect(md).toContain('*Interrompu*')
  })

  it('titre vide : « Conversation »', () => {
    expect(conversationMarkdown(conv([]), { title: '  ', now: NOW })).toMatch(/^# Conversation\n/)
  })
})

describe('exportFileName', () => {
  const id = '66dcb5f0-6ada-4205-920e-f278b5eb79dc'

  it('<8 premiers caractères de l’id>-<dossier>.md', () => {
    expect(exportFileName(id, '/Users/ndaen/app-idea/wally')).toBe(`66dcb5f0-wally.md`)
    expect(exportFileName(id, '/Users/ndaen/app-idea/wally/')).toBe(`66dcb5f0-wally.md`)
  })

  it('dossier sans espace, accent ni caractère interdit ; sans dossier : l’id seul', () => {
    expect(exportFileName(id, '/p/Mon projet été')).toBe(`66dcb5f0-Mon-projet-ete.md`)
    expect(exportFileName(id, '/p/.cache')).toBe(`66dcb5f0-cache.md`)
    expect(exportFileName(id, '/')).toBe(`66dcb5f0.md`)
  })
})

describe('échappement du titre et du dossier', () => {
  it('le titre ne produit ni lien, ni HTML, ni titre de plus', () => {
    const md = conversationMarkdown(conv([]), {
      title: '[clic](javascript:alert(1)) <img src=x onerror=1> `x` *a* _b_\n# autre',
      now: NOW,
    })
    const heading = md.split('\n')[0] ?? ''
    expect(heading).toBe(
      '# \\[clic\\]\\(javascript:alert\\(1\\)\\) \\<img src=x onerror=1\\> \\`x\\` \\*a\\* \\_b\\_ \\# autre',
    )
  })

  it('le dossier est en code en ligne, même avec des backticks', () => {
    const md = conversationMarkdown(conv([], { cwd: '/p/[a](b)`c`<i>' }), opts)
    expect(md).toContain('`` /p/[a](b)`c`<i> ``')
  })
})
