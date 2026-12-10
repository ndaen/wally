import { describe, expect, it } from 'vitest'
import { requestAnswerArg, runSettingsArg, sendRequestArg } from './args'
import { buildPrompt, mention, runnerEnv } from './prompt'

const UUID = '0feb80cb-ea9c-4f59-83c7-d25c7edac458'

describe('buildPrompt', () => {
  it('texte seul : une chaîne, le uuid sur le message et dans pendingPrompt', () => {
    const p = buildPrompt({ text: '  Bonjour  ', attachments: [] }, UUID)
    expect(p.message).toEqual({
      type: 'user',
      message: { role: 'user', content: 'Bonjour' },
      parent_tool_use_id: null,
      uuid: UUID,
      origin: { kind: 'human' },
    })
    expect(p.pending).toEqual({ uuid: UUID, text: 'Bonjour', images: [] })
  })

  it('steer : priorité « next » (jamais « now », qui interrompt l’outil en cours) ; sinon aucune priorité', () => {
    expect(buildPrompt({ text: 'Oui', attachments: [], steer: true }, UUID).message.priority).toBe('next')
    expect('priority' in buildPrompt({ text: 'Oui', attachments: [] }, UUID).message).toBe(false)
    expect('priority' in buildPrompt({ text: 'Oui', attachments: [], steer: false }, UUID).message).toBe(
      false,
    )
  })

  it('fichiers mentionnés avec @ (guillemets si blanc), images en blocs base64 avant le texte', () => {
    const p = buildPrompt(
      {
        text: 'Compare',
        attachments: [
          { kind: 'file', path: '/a/b.ts' },
          { kind: 'file', path: '/a/mon fichier.md' },
          { kind: 'image', name: 'x.png', mediaType: 'image/png', data: 'AAAA' },
        ],
      },
      UUID,
    )
    const text = 'Compare @/a/b.ts @"/a/mon fichier.md"'
    expect(p.message.message.content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
      { type: 'text', text },
    ])
    expect(p.pending).toEqual({
      uuid: UUID,
      text,
      images: [{ mediaType: 'image/png', dataUrl: 'data:image/png;base64,AAAA' }],
    })
    expect(p.attachments).toBe(3)
    expect(mention('/x')).toBe('@/x')
  })

  it('refuse une mention avec guillemet ou saut de ligne', () => {
    for (const path of [
      '/a"b',
      '/a\nb',
      '/a\rb',
      '/a" /etc/passwd @"/b',
      '/a @/etc/hosts',
      '/a b。@/etc/hosts',
    ])
      expect(() => mention(path)).toThrow(/guillemet/)
    expect(mention('/a@b c.md')).toBe('@"/a@b c.md"')
    expect(() => buildPrompt({ text: 'x', attachments: [{ kind: 'file', path: '/a"b' }] }, UUID)).toThrow()
  })
})

describe('runnerEnv', () => {
  it('retire les variables CLAUDE* héritées sauf le jeton et le dossier de config', () => {
    expect(
      runnerEnv({
        PATH: '/bin',
        CLAUDECODE: '1',
        CLAUDE_CODE_SESSION_ID: 'x',
        CLAUDE_CODE_OAUTH_TOKEN: 't',
        CLAUDE_CONFIG_DIR: '/c',
        ANTHROPIC_MODEL: 'm',
      }),
    ).toEqual({
      PATH: '/bin',
      CLAUDE_CODE_OAUTH_TOKEN: 't',
      CLAUDE_CONFIG_DIR: '/c',
      ANTHROPIC_MODEL: 'm',
      CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
    })
  })
})

describe('arguments venus de la fenêtre', () => {
  it('envoi : UUID, chemins absolus normalisés, champs inconnus écartés', () => {
    expect(
      sendRequestArg({
        sessionId: UUID,
        newSession: true,
        cwd: '/a/./b/',
        text: 'x',
        attachments: [{ kind: 'file', path: '/a/../c.ts' }],
        settings: { model: 'haiku', effort: 'max', mode: 'plan', extra: 1 },
        extra: true,
      }),
    ).toEqual({
      sessionId: UUID,
      newSession: true,
      cwd: '/a/b',
      text: 'x',
      attachments: [{ kind: 'file', path: '/c.ts' }],
      settings: { model: 'haiku', effort: 'max', mode: 'plan' },
    })
    expect(() =>
      sendRequestArg({ sessionId: 'pas-un-uuid', text: '', attachments: [], settings: {} }),
    ).toThrow()
    expect(() =>
      sendRequestArg({ sessionId: UUID, text: 'x', attachments: [{ kind: 'file', path: 'rel' }] }),
    ).toThrow(/absolu/)
    expect(() =>
      sendRequestArg({
        sessionId: UUID,
        text: 'x',
        attachments: [{ kind: 'image', name: 'a', mediaType: 'image/png', data: 'data:image/png;base64,AA' }],
      }),
    ).toThrow(/base64/)
    expect(() => runSettingsArg({ mode: 'bypassPermissions' })).toThrow(/Mode/)
    const base = { sessionId: UUID, text: 'x', attachments: [], settings: {} }
    expect(sendRequestArg({ ...base, steer: true }).steer).toBe(true)
    expect('steer' in sendRequestArg(base)).toBe(false)
    expect(sendRequestArg({ ...base, shell: true }).shell).toBe(true)
    expect('shell' in sendRequestArg(base)).toBe(false)
    expect(() => sendRequestArg({ ...base, shell: 'oui' })).toThrow()
    expect(() => sendRequestArg({ ...base, steer: 'oui' })).toThrow()
  })

  it('réponses : forme vérifiée', () => {
    expect(requestAnswerArg({ kind: 'permission', decision: 'deny', message: 'non' })).toEqual({
      kind: 'permission',
      decision: 'deny',
      message: 'non',
    })
    expect(requestAnswerArg({ kind: 'question', answers: { 'Q ?': 'A' } })).toEqual({
      kind: 'question',
      answers: { 'Q ?': 'A' },
    })
    expect(requestAnswerArg({ kind: 'question', cancelled: true })).toEqual({
      kind: 'question',
      cancelled: true,
    })
    expect(requestAnswerArg({ kind: 'plan', decision: 'approve-edits' })).toEqual({
      kind: 'plan',
      decision: 'approve-edits',
    })
    expect(() => requestAnswerArg({ kind: 'permission', decision: 'peut-être' })).toThrow()
    expect(() => requestAnswerArg({ kind: 'question', answers: { q: 1 } })).toThrow()
  })
})
