import type { PendingRequest } from '@shared/runner'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { foldCommand, PermissionCard } from './PermissionCard'

type PermissionRequest = Extract<PendingRequest, { kind: 'permission' }>

const request = (command: string): PermissionRequest => ({
  kind: 'permission',
  id: 't1',
  createdAt: 0,
  toolName: 'Bash',
  title: 'Claude veut exécuter une commande',
  input: { command },
  canAlwaysAllow: true,
  alwaysLabel: 'Bash(npm test:*) dans ce projet',
  defaultToNo: false,
})

const render = (command: string) =>
  renderToStaticMarkup(
    createElement(PermissionCard, {
      request: request(command),
      position: { index: 0, total: 1 },
      onAnswer: () => {},
    }),
  )

const longLines = Array.from({ length: 40 }, (_, i) =>
  i === 29 ? 'echo MARQUEUR_LIGNE_30' : `echo ${i + 1}`,
).join('\n')
const oneLiner = `${'a'.repeat(3000)}QUEUE_MARQUEE`

describe('foldCommand', () => {
  it('une commande courte ne se replie pas', () => {
    expect(foldCommand('a\nb\nc')).toBeNull()
  })

  it('40 lignes : 32 masquées', () => {
    expect(foldCommand(longLines)).toMatchObject({ hidden: 32, unit: 'ligne' })
  })

  it('une seule ligne de 3000 caractères se replie par caractères', () => {
    const fold = foldCommand('x'.repeat(3000))
    expect(fold?.unit).toBe('caractère')
    expect(fold?.preview.length).toBeLessThanOrEqual(501)
    expect(fold?.preview.endsWith('…')).toBe(true)
  })

  it('le compteur compte aussi les lignes cachées par la coupe aux caractères', () => {
    const command = ['x'.repeat(3000), ...Array.from({ length: 8 }, (_, i) => `echo ${i}`)].join('\n')
    const fold = foldCommand(command)
    expect(fold).toMatchObject({ hidden: 8, unit: 'ligne' })
    expect(fold?.preview.endsWith('…')).toBe(true)
  })

  it('500 caractères suivis d’un saut de ligne tiennent en entier', () => {
    expect(foldCommand(`${'y'.repeat(500)}\n`)).toBeNull()
  })
})

describe('PermissionCard : commande longue', () => {
  for (const [nom, command, marqueur] of [
    ['40 lignes', longLines, 'MARQUEUR_LIGNE_30'],
    ['une ligne de 3000 caractères', oneLiner, 'QUEUE_MARQUEE'],
  ] as const) {
    it(`${nom} : repliée, focus sur Refuser, ni 1 ni 2`, () => {
      const html = render(command)
      expect(html).toContain('Tout afficher')
      expect(html).not.toContain(marqueur)
      expect(html).not.toContain('aria-keyshortcuts="1"')
      expect(html).not.toContain('aria-keyshortcuts="2"')
      expect(html.match(/data-autofocus/g)).toHaveLength(1)
      const refuser = html.slice(html.lastIndexOf('<button', html.indexOf('Refuser')))
      expect(refuser).toContain('data-autofocus')
    })
  }

  it('commande courte : focus et raccourci 1 sur Autoriser, pas de repli', () => {
    const html = render('npm test')
    expect(html).not.toContain('Tout afficher')
    expect(html).toContain('aria-keyshortcuts="1"')
    const autoriser = html.slice(html.lastIndexOf('<button', html.indexOf('Autoriser')))
    expect(autoriser).toContain('data-autofocus')
  })
})
