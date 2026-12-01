import type { QueuedPrompt } from '@shared/runner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadDraft, saveDraft } from '../../state/prefs'
import { mergeQueueIntoDraft, onQueueRestored, restoreNotice, restoreQueue } from './queueRestore'

const q = (id: string, text: string, attachments = 0): QueuedPrompt => ({ id, text, attachments })

describe('file d’attente remise dans la barre', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('après le texte éventuel, séparée par une ligne vide', () => {
    expect(mergeQueueIntoDraft('', [q('q1', 'un'), q('q2', 'deux')])).toBe('un\n\ndeux')
    expect(mergeQueueIntoDraft('en cours\n', [q('q1', 'un')])).toBe('en cours\n\nun')
    expect(mergeQueueIntoDraft('   ', [q('q1', ' un ')])).toBe('un')
  })

  it('avis discret, avec les pièces jointes perdues', () => {
    expect(restoreNotice([q('q1', 'a')])).toBe('Message en attente remis dans la barre')
    expect(restoreNotice([q('q1', 'a', 1), q('q2', 'b')])).toMatch(/^2 messages .*pièces jointes/)
  })

  it('la barre montée reçoit la file ; une fois démontée, plus rien ne l’écoute', () => {
    const listener = vi.fn()
    const off = onQueueRestored('s1', listener)
    restoreQueue('s1', [q('q1', 'a')])
    expect(listener).toHaveBeenCalledWith([q('q1', 'a')])
    const map = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    })
    off()
    restoreQueue('s1', [q('q2', 'b')])
    expect(listener).toHaveBeenCalledTimes(1)
    expect(loadDraft('s1')).toBe('b') // retombée sur le brouillon : plus personne n'écoute
  })

  it('sans barre montée pour la session, la file rejoint le brouillon enregistré', () => {
    const map = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    })
    saveDraft('s2', 'déjà tapé')
    restoreQueue('s2', [q('q1', 'un'), q('q2', 'deux')])
    expect(loadDraft('s2')).toBe('déjà tapé\n\nun\n\ndeux')
  })
})
