import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import type { PendingRequest } from '@shared/runner'
import { describe, expect, it } from 'vitest'
import {
  alwaysLabel,
  buildRequest,
  displayPath,
  type PermissionCall,
  permissionTitle,
  toPermissionResult,
} from './requests'

const ctx = {
  cwd: '/Users/test/projet',
  homeDir: '/Users/test',
  now: 1000,
  exists: (p: string) => p.endsWith('existe.ts'),
}
const call = (
  toolName: string,
  input: Record<string, unknown>,
  extra: Partial<PermissionCall> = {},
): PermissionCall => ({
  toolName,
  input,
  toolUseID: 'toolu_1',
  ...extra,
})
const REJECTED =
  "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file)."

describe('textes des demandes', () => {
  it('chemins : relatif au projet, ~ sous le dossier personnel, absolu ailleurs', () => {
    expect(displayPath('/Users/test/projet/src/a.ts', ctx.cwd, ctx.homeDir)).toBe('src/a.ts')
    expect(displayPath('/Users/test/note.txt', ctx.cwd, ctx.homeDir)).toBe('~/note.txt')
    expect(displayPath('/etc/hosts', ctx.cwd, ctx.homeDir)).toBe('/etc/hosts')
    expect(displayPath('/Users/test/projet-voisin/a', ctx.cwd, ctx.homeDir)).toBe('~/projet-voisin/a')
  })

  it('titre français selon l’outil', () => {
    const t = (name: string, input: Record<string, unknown>) => permissionTitle(call(name, input), ctx)
    expect(t('Write', { file_path: '/Users/test/projet/neuf.ts' })).toBe('Claude veut créer neuf.ts')
    expect(t('Write', { file_path: '/Users/test/projet/existe.ts' })).toBe('Claude veut remplacer existe.ts')
    expect(t('Edit', { file_path: '/Users/test/projet/src/a.ts' })).toBe('Claude veut modifier src/a.ts')
    expect(t('Read', { file_path: '/Users/test/.zshrc' })).toBe('Claude veut lire ~/.zshrc')
    expect(t('Bash', { command: 'rm -rf build' })).toBe('Claude veut exécuter une commande')
    expect(t('WebFetch', { url: 'https://example.com/doc' })).toBe(
      'Claude veut ouvrir une page de example.com (/doc)',
    )
    expect(t('WebFetch', { url: 'https://example.com/a/b' })).toBe(
      'Claude veut ouvrir une page de example.com (/a/b)',
    )
    expect(t('Grep', { pattern: 'TODO', path: '/Users/test/projet/src' })).toBe(
      'Claude veut chercher « TODO » dans src',
    )
    expect(t('Grep', { pattern: 'x'.repeat(200) })).toBe(`Claude veut chercher « ${'x'.repeat(80)}… »`)
    expect(t('Glob', { pattern: '**/*.ts' })).toBe('Claude veut chercher « **/*.ts »')
    expect(t('WebSearch', { query: 'vitest' })).toBe('Claude veut chercher sur le web : « vitest »')
    expect(t('mcp__arc__open_url', {})).toBe('Claude veut utiliser open_url (arc)')
    expect(permissionTitle(call('Inconnu', {}, { displayName: 'Outil X' }), ctx)).toBe(
      'Claude veut utiliser Outil X',
    )
  })

  it('libellé de « Toujours » : règles, mode, dossiers, avec leur portée', () => {
    const rules: PermissionUpdate = {
      type: 'addRules',
      rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }],
      behavior: 'allow',
      destination: 'localSettings',
    }
    const mode: PermissionUpdate = { type: 'setMode', mode: 'acceptEdits', destination: 'session' }
    const dirs: PermissionUpdate = {
      type: 'addDirectories',
      directories: ['/Users/test/autre'],
      destination: 'userSettings',
    }
    expect(alwaysLabel([rules], ctx)).toBe('Bash(npm test:*) dans ce projet')
    expect(alwaysLabel([mode], ctx)).toBe('les modifications de fichiers pour cette session')
    expect(alwaysLabel([dirs], ctx)).toBe('l’accès à ~/autre partout')
    expect(alwaysLabel([rules, mode], ctx)).toBe(
      'Bash(npm test:*) dans ce projet et les modifications de fichiers pour cette session',
    )
    expect(alwaysLabel([], ctx)).toBeUndefined()
  })

  it('libellé de « Toujours » : une suggestion non décrite le refuse', () => {
    const deny: PermissionUpdate = {
      type: 'addRules',
      rules: [{ toolName: 'Bash' }],
      behavior: 'deny',
      destination: 'userSettings',
    }
    const replace: PermissionUpdate = {
      type: 'replaceRules',
      rules: [{ toolName: 'Bash' }],
      behavior: 'allow',
      destination: 'userSettings',
    }
    const removeDirs: PermissionUpdate = {
      type: 'removeDirectories',
      directories: ['/Users/test/autre'],
      destination: 'userSettings',
    }
    const mode: PermissionUpdate = { type: 'setMode', mode: 'acceptEdits', destination: 'session' }
    const removeRules: PermissionUpdate = {
      type: 'removeRules',
      rules: [{ toolName: 'Bash' }],
      behavior: 'allow',
      destination: 'userSettings',
    }
    const ask: PermissionUpdate = {
      type: 'addRules',
      rules: [{ toolName: 'Bash' }],
      behavior: 'ask',
      destination: 'userSettings',
    }
    const noRules: PermissionUpdate = {
      type: 'addRules',
      rules: [],
      behavior: 'allow',
      destination: 'userSettings',
    }
    const noDirs: PermissionUpdate = { type: 'addDirectories', directories: [], destination: 'userSettings' }
    const unknownType = { type: 'inconnu', destination: 'session' } as unknown as PermissionUpdate
    const unknownDest = {
      type: 'addRules',
      rules: [{ toolName: 'Bash' }],
      behavior: 'allow',
      destination: 'policySettings',
    } as unknown as PermissionUpdate
    for (const s of [
      deny,
      replace,
      removeDirs,
      removeRules,
      ask,
      noRules,
      noDirs,
      unknownType,
      unknownDest,
    ]) {
      expect(alwaysLabel([s], ctx)).toBeUndefined()
      expect(alwaysLabel([mode, s], ctx)).toBeUndefined()
      expect(buildRequest(call('Bash', {}, { suggestions: [mode, s] }), ctx)).toMatchObject({
        canAlwaysAllow: false,
      })
    }
  })
})

describe('buildRequest', () => {
  it('permission : « Toujours » impossible sans suggestion ou si le SDK l’interdit', () => {
    const suggestions: PermissionUpdate[] = [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]
    const base = call(
      'Bash',
      { command: 'ls /' },
      { suggestions, decisionReason: 'hors du projet', blockedPath: '/' },
    )
    expect(buildRequest(base, ctx)).toMatchObject({
      kind: 'permission',
      canAlwaysAllow: true,
      alwaysLabel: 'les modifications de fichiers pour cette session',
      decisionReason: 'hors du projet',
      blockedPath: '/',
      defaultToNo: false,
    })
    const suppressed = buildRequest({ ...base, suppressAlwaysAllowRule: true, defaultToNo: true }, ctx)
    expect(suppressed).toMatchObject({ canAlwaysAllow: false, defaultToNo: true })
    expect(suppressed).not.toHaveProperty('alwaysLabel')
    expect(buildRequest(call('Bash', {}), ctx)).toMatchObject({ canAlwaysAllow: false })
  })

  it('question et plan, demande d’un sous-agent', () => {
    const question = buildRequest(
      call(
        'AskUserQuestion',
        {
          questions: [
            {
              question: 'Laquelle ?',
              header: 'Choix',
              multiSelect: true,
              options: [{ label: 'A', description: 'a', preview: '<b>A</b>' }, { label: 'B' }, 'invalide'],
            },
          ],
        },
        { agentID: 'agent-1' },
      ),
      ctx,
    )
    expect(question).toEqual({
      id: 'toolu_1',
      createdAt: 1000,
      agentId: 'agent-1',
      kind: 'question',
      questions: [
        {
          question: 'Laquelle ?',
          header: 'Choix',
          multiSelect: true,
          options: [
            { label: 'A', description: 'a', preview: '<b>A</b>' },
            { label: 'B', description: '' },
          ],
        },
      ],
    })
    expect(buildRequest(call('ExitPlanMode', { plan: '# Plan', planFilePath: '/p/plan.md' }), ctx)).toEqual({
      id: 'toolu_1',
      createdAt: 1000,
      kind: 'plan',
      plan: '# Plan',
      planFilePath: '/p/plan.md',
    })
  })
})

describe('toPermissionResult', () => {
  const permission = buildRequest(
    call('Write', {}, { suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] }),
    ctx,
  )
  const noAlways: PendingRequest = { ...permission, canAlwaysAllow: false } as PendingRequest
  const plan = buildRequest(call('ExitPlanMode', { plan: 'p' }), ctx)
  const question = buildRequest(call('AskUserQuestion', { questions: [] }), ctx)
  const callOf = {
    input: { questions: [] },
    suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] as PermissionUpdate[],
  }

  it('permission : Autoriser, Toujours, Refuser (sec ou avec consigne)', () => {
    expect(
      toPermissionResult(permission, { kind: 'permission', decision: 'allow' }, callOf, 'default'),
    ).toEqual({
      behavior: 'allow',
    })
    expect(
      toPermissionResult(permission, { kind: 'permission', decision: 'allow-always' }, callOf, 'default'),
    ).toEqual({
      behavior: 'allow',
      updatedPermissions: callOf.suggestions,
    })
    // Toujours sur une demande qui ne l'autorise pas : simple autorisation.
    expect(
      toPermissionResult(noAlways, { kind: 'permission', decision: 'allow-always' }, callOf, 'default'),
    ).toEqual({
      behavior: 'allow',
    })
    expect(
      toPermissionResult(permission, { kind: 'permission', decision: 'deny' }, callOf, 'default'),
    ).toEqual({
      behavior: 'deny',
      message: `${REJECTED} STOP what you are doing and wait for the user to tell you how to proceed.`,
      interrupt: true,
    })
    expect(
      toPermissionResult(
        permission,
        { kind: 'permission', decision: 'deny', message: ' Utilise pnpm. ' },
        callOf,
        'default',
      ),
    ).toEqual({
      behavior: 'deny',
      message: `${REJECTED} To tell you how to proceed, the user said:\nUtilise pnpm.`,
    })
  })

  it('question : réponses ajoutées à l’entrée, annulation = refus sec', () => {
    expect(
      toPermissionResult(question, { kind: 'question', answers: { 'Laquelle ?': 'A' } }, callOf, 'default'),
    ).toEqual({
      behavior: 'allow',
      updatedInput: { questions: [], answers: { 'Laquelle ?': 'A' } },
    })
    expect(
      toPermissionResult(question, { kind: 'question', cancelled: true }, callOf, 'default'),
    ).toMatchObject({
      behavior: 'deny',
      interrupt: true,
    })
  })

  it('plan : approuver reprend le mode d’avant, en acceptEdits, ou continuer', () => {
    expect(toPermissionResult(plan, { kind: 'plan', decision: 'approve' }, callOf, 'auto')).toEqual({
      behavior: 'allow',
      updatedPermissions: [{ type: 'setMode', mode: 'auto', destination: 'session' }],
    })
    expect(toPermissionResult(plan, { kind: 'plan', decision: 'approve-edits' }, callOf, 'default')).toEqual({
      behavior: 'allow',
      updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    })
    expect(
      toPermissionResult(plan, { kind: 'plan', decision: 'keep-planning' }, callOf, 'default'),
    ).toMatchObject({
      behavior: 'deny',
      interrupt: true,
    })
    expect(
      toPermissionResult(
        plan,
        { kind: 'plan', decision: 'keep-planning', feedback: 'Plus court.' },
        callOf,
        'default',
      ),
    ).toEqual({
      behavior: 'deny',
      message: `${REJECTED} To tell you how to proceed, the user said:\nPlus court.`,
    })
  })

  it('une réponse d’une autre nature que la demande lève', () => {
    expect(() =>
      toPermissionResult(plan, { kind: 'permission', decision: 'allow' }, callOf, 'default'),
    ).toThrow(/ne correspond pas/)
  })
})
