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

const bidi = String.fromCodePoint(0x202e)
const isolate = String.fromCodePoint(0x2066)
const zeroWidth = String.fromCodePoint(0x200b)
const bell = String.fromCodePoint(7)

describe('PermissionCard : caractères trompeurs', () => {
  it('rend visibles bidi et contrôles dans commande, description, titre et libellé', () => {
    const html = renderToStaticMarkup(
      createElement(PermissionCard, {
        request: {
          ...request(`echo ${bidi}evil${bell}`),
          title: `T${isolate}itre`,
          input: { command: `echo ${bidi}evil${bell}`, description: `d${zeroWidth}esc` },
          alwaysLabel: `Bash(x${bidi})`,
        },
        position: { index: 0, total: 1 },
        onAnswer: () => {},
      }),
    )
    expect(html).toContain('echo ⟦U+202E⟧evil⟦U+0007⟧')
    expect(html).toContain('T⟦U+2066⟧itre')
    expect(html).toContain('d⟦U+200B⟧esc')
    expect(html).toContain('Bash(x⟦U+202E⟧)')
    for (const c of [bidi, isolate, zeroWidth, bell]) expect(html.includes(c)).toBe(false)
  })

  it('le repli compte sur la chaîne transformée', () => {
    const html = render(bidi.repeat(100))
    expect(html).toContain('Tout afficher')
    expect(html.includes(bidi)).toBe(false)
  })

  it("l'aperçu Edit passe à la ligne au lieu de masquer les lignes longues", () => {
    const html = renderToStaticMarkup(
      createElement(PermissionCard, {
        request: {
          ...request(''),
          toolName: 'Edit',
          input: { file_path: '/tmp/a.txt', old_string: 'a', new_string: `${'w'.repeat(500)}QUEUE` },
        },
        position: { index: 0, total: 1 },
        onAnswer: () => {},
      }),
    )
    expect(html).toContain('whitespace-pre-wrap')
    expect(html).not.toContain('w-max')
    expect(html).toContain('QUEUE')
  })

  it('borne la description du modèle à 300 caractères', () => {
    const html = renderToStaticMarkup(
      createElement(PermissionCard, {
        request: { ...request('ls'), input: { command: 'ls', description: `${'z'.repeat(400)}FIN` } },
        position: { index: 0, total: 1 },
        onAnswer: () => {},
      }),
    )
    expect(html).toContain(`${'z'.repeat(300)}…`)
    expect(html).not.toContain('FIN')
  })

  it("l'aperçu Write passe à la ligne au lieu de masquer les lignes longues", () => {
    const html = renderToStaticMarkup(
      createElement(PermissionCard, {
        request: {
          ...request(''),
          toolName: 'Write',
          input: { file_path: '/tmp/a.txt', content: `${'w'.repeat(500)}QUEUE` },
        },
        position: { index: 0, total: 1 },
        onAnswer: () => {},
      }),
    )
    expect(html).toContain('whitespace-pre-wrap')
    expect(html).toContain('QUEUE')
  })
})
