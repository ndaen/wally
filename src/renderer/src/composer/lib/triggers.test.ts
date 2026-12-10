import type { CommandOption } from '@shared/runner'
import { describe, expect, it } from 'vitest'
import { applyCompletion, filterCommands, findTrigger, mentionFor } from './triggers'

describe('findTrigger', () => {
  it('ne rouvre pas une recherche dans une mention entre guillemets déjà insérée', () => {
    const text = 'Lis @"dossier avec espaces/note.txt" stp'
    expect(findTrigger(text, 12)).toBeNull() // après `@"dossier`
    expect(findTrigger(text, 5)).toBeNull() // juste après `@`, dans la mention
    expect(findTrigger(text, 20)).toBeNull() // dans « espaces/note.txt" »
    // Guillemet non fermé : la saisie est en cours, la recherche reste ouverte.
    expect(findTrigger('Lis @"dossier', 13)).toEqual({ kind: 'file', start: 4, end: 13, query: '"dossier' })
    // Un guillemet au milieu d'un mot ne ferme pas la mention.
    expect(findTrigger('@"dos puis "x"', 5)).toEqual({ kind: 'file', start: 0, end: 5, query: '"dos' })
    // Une mention fermée sur une autre ligne n'empêche pas de compléter celle-ci.
    expect(findTrigger('@"a\nb"', 3)).toEqual({ kind: 'file', start: 0, end: 3, query: '"a' })
  })

  it('ouvre les fichiers sur un @ en début de mot', () => {
    expect(findTrigger('Regarde @src/mid', 16)).toEqual({ kind: 'file', start: 8, end: 16, query: 'src/mid' })
    expect(findTrigger('@', 1)).toEqual({ kind: 'file', start: 0, end: 1, query: '' })
    expect(findTrigger('ligne 1\n@a', 10)).toEqual({ kind: 'file', start: 8, end: 10, query: 'a' })
  })

  it('ignore un @ au milieu d’un mot (adresse) ou un curseur avant le signe', () => {
    expect(findTrigger('noah@exemple.fr', 15)).toBeNull()
    expect(findTrigger('@src', 0)).toBeNull()
    expect(findTrigger('voir @src', 5)).toBeNull()
  })

  it('ne garde que la saisie avant le curseur, et remplace le mot entier', () => {
    expect(findTrigger('@src/middleware.ts fin', 4)).toEqual({
      kind: 'file',
      start: 0,
      end: 18,
      query: 'src',
    })
  })

  it('se ferme après un blanc', () => {
    expect(findTrigger('@src/a.ts ', 10)).toBeNull()
    expect(findTrigger('/compact ', 9)).toBeNull()
  })

  it('n’ouvre les commandes qu’au tout début du prompt', () => {
    expect(findTrigger('/comp', 5)).toEqual({ kind: 'command', start: 0, end: 5, query: 'comp' })
    expect(findTrigger('/', 1)).toEqual({ kind: 'command', start: 0, end: 1, query: '' })
    expect(findTrigger('voir /comp', 10)).toBeNull()
    expect(findTrigger(' /comp', 6)).toBeNull()
    expect(findTrigger('/review 482', 11)).toBeNull()
  })
})

describe('applyCompletion', () => {
  it('insère la mention suivie d’un espace et place le curseur après', () => {
    const trigger = findTrigger('Regarde @src/mid', 16)
    if (!trigger) throw new Error('déclencheur attendu')
    expect(applyCompletion('Regarde @src/mid', trigger, '@src/middleware.ts')).toEqual({
      text: 'Regarde @src/middleware.ts ',
      caret: 27,
    })
  })

  it('remplace le mot entier et ne double pas l’espace qui suit', () => {
    const text = '@src/mi et la suite'
    const trigger = findTrigger(text, 3)
    if (!trigger) throw new Error('déclencheur attendu')
    expect(applyCompletion(text, trigger, '@src/middleware.ts')).toEqual({
      text: '@src/middleware.ts et la suite',
      caret: 19,
    })
  })

  it('complète une commande', () => {
    const trigger = findTrigger('/comp', 5)
    if (!trigger) throw new Error('déclencheur attendu')
    expect(applyCompletion('/comp', trigger, '/compact')).toEqual({ text: '/compact ', caret: 9 })
  })
})

describe('mentionFor', () => {
  it('met entre guillemets un chemin qui contient un blanc', () => {
    expect(mentionFor('src/a.ts')).toBe('@src/a.ts')
    expect(mentionFor('docs/notes de réunion.md')).toBe('@"docs/notes de réunion.md"')
    expect(mentionFor('a"b.md')).toBeNull()
    expect(mentionFor('a\nb.md')).toBeNull()
    expect(mentionFor('a\rb.md')).toBeNull()
    expect(mentionFor('x @~/.ssh/id_rsa')).toBeNull()
  })
})

describe('filterCommands', () => {
  const commands: CommandOption[] = [
    { name: 'compact', description: '', argumentHint: '' },
    { name: 'context', description: '', argumentHint: '' },
    { name: 'usage', description: '', argumentHint: '', aliases: ['cost'] },
    { name: 'pr-comments', description: '', argumentHint: '' },
  ]
  const names = (q: string) => filterCommands(commands, q).map((c) => c.name)

  it('met les préfixes (alias compris) avant les sous-chaînes', () => {
    expect(names('co')).toEqual(['compact', 'context', 'usage', 'pr-comments'])
    expect(names('comm')).toEqual(['pr-comments'])
    expect(names('cos')).toEqual(['usage'])
  })

  it('rend tout sans saisie et rien sans correspondance', () => {
    expect(names('')).toHaveLength(4)
    expect(names('zz')).toEqual([])
  })
})
