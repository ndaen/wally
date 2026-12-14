import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FIXTURE_CWD, FIXTURE_PROJECT, FIXTURE_SESSIONS } from '../../../tests/fixtures/sessions'
import { firstStringField } from './files'
import {
  continuedInId,
  isPlainAbsolutePath,
  originFromEntrypoint,
  pickTitle,
  readSessionHead,
  toSummary,
} from './list'
import { folderMatchesCwd, isClaudeMemFolder, isSessionId, lastSegment, projectFolderName } from './paths'

describe('lecture de la tête des JSONL', () => {
  it('firstStringField : premier champ, échappements JSON, espace après les deux-points', () => {
    expect(firstStringField('{"cwd":"/a"}\n{"cwd":"/b"}', 'cwd')).toBe('/a')
    expect(firstStringField('{"cwd":"/Users/x/dossier \\"cité\\" \\u00e9"}', 'cwd')).toBe(
      '/Users/x/dossier "cité" é',
    )
    expect(firstStringField('{"cwd": "/espace"}', 'cwd')).toBe('/espace')
    expect(firstStringField('{"autre":"x"}', 'cwd')).toBeUndefined()
    expect(firstStringField('{"cwd":"/coupé', 'cwd')).toBeUndefined()
  })

  it('readSessionHead sur les fixtures : cwd d’origine et entrypoint de la première entrée', async () => {
    const head = (id: string) => readSessionHead(join(FIXTURE_PROJECT, `${id}.jsonl`))
    expect(await head(FIXTURE_SESSIONS.commands)).toEqual({ cwd: FIXTURE_CWD, entrypoint: 'sdk-cli' })
    expect(await head(FIXTURE_SESSIONS.tools)).toEqual({ cwd: FIXTURE_CWD, entrypoint: 'sdk-ts' })
    expect(await readSessionHead(join(FIXTURE_PROJECT, 'absent.jsonl'))).toEqual({})
  })
})

describe('règles de la liste', () => {
  it('origine d’après l’entrypoint', () => {
    expect(originFromEntrypoint('cli')).toBe('terminal')
    expect(originFromEntrypoint('sdk-cli')).toBe('automatic')
    expect(originFromEntrypoint('sdk-ts')).toBe('other')
    expect(originFromEntrypoint('claude-desktop')).toBe('other')
    expect(originFromEntrypoint(undefined)).toBe('other')
  })

  it('titre : /rename ou titre de Claude, sinon le PREMIER prompt, sinon le résumé du SDK', () => {
    expect(pickTitle({ customTitle: 'Titre', firstPrompt: 'Premier', summary: 'Dernier' })).toBe('Titre')
    expect(pickTitle({ customTitle: '', firstPrompt: 'Premier\n  prompt', summary: 'Dernier' })).toBe(
      'Premier prompt',
    )
    expect(pickTitle({ summary: '/compact' })).toBe('/compact')
    // Un premier prompt qui ne dit rien du sujet laisse la place au résumé du SDK.
    expect(pickTitle({ firstPrompt: '/clear', summary: 'Refaire le header' })).toBe('Refaire le header')
    expect(pickTitle({ firstPrompt: '-', summary: 'Corriger le build' })).toBe('Corriger le build')
    expect(pickTitle({ firstPrompt: '/career-ops scan', summary: 'oui' })).toBe('/career-ops scan')
    expect(pickTitle({ firstPrompt: '/clear', summary: '' })).toBe('/clear')
    expect(pickTitle({ summary: '   ' })).toBe('Session sans titre')
  })

  it('continuation : ligne continued-in après le dernier message', () => {
    const msg = '{"type":"user","message":{}}'
    const cont = '{"type":"continued-in","continuedInSessionId":"abc"}'
    expect(continuedInId(`${msg}\n${cont}\n{"type":"cost-state"}\n`)).toBe('abc')
    expect(continuedInId(`${cont}\n${msg}\n`)).toBeUndefined()
    expect(continuedInId(msg)).toBeUndefined()
  })

  it('dossiers projets et identifiants', () => {
    expect(projectFolderName('/Users/demo/mon projet.v2')).toBe('-Users-demo-mon-projet-v2')
    expect(folderMatchesCwd('-Users-demo-wally-fixture-sandbox', FIXTURE_CWD)).toBe(true)
    expect(folderMatchesCwd('-Users-demo-autre', FIXTURE_CWD)).toBe(false)
    const long = `/Users/demo/${'tres-long/'.repeat(25)}fin`
    expect(folderMatchesCwd(`${projectFolderName(long).slice(0, 200)}-1a2b3c`, long)).toBe(true)
    expect(isClaudeMemFolder('-Users-ndaen--claude-mem-observer-sessions')).toBe(true)
    expect(isClaudeMemFolder('-Users-demo-projet')).toBe(false)
    expect(isSessionId(FIXTURE_SESSIONS.agents)).toBe(true)
    expect(isSessionId('../../etc/passwd')).toBe(false)
    expect(lastSegment('/Users/demo/wally/')).toBe('wally')
  })
})

describe('isPlainAbsolutePath', () => {
  it('refuse le relatif et les caractères de contrôle', () => {
    expect(isPlainAbsolutePath('/Users/x/mon projet')).toBe(true)
    expect(isPlainAbsolutePath('relatif/x')).toBe(false)
    expect(isPlainAbsolutePath('/a\u001b[201~b')).toBe(false)
    expect(isPlainAbsolutePath('/a\u0000b')).toBe(false)
    expect(isPlainAbsolutePath('/a\u009b31mb')).toBe(false)
    expect(isPlainAbsolutePath('/a\u2028b')).toBe(false)
    expect(isPlainAbsolutePath('/a\u2029b')).toBe(false)
    expect(isPlainAbsolutePath('/a\u007fb')).toBe(false)
  })
})

describe('toSummary : cwd du transcript', () => {
  it('un cwd relatif ou avec caractère de contrôle est remplacé par le repli', () => {
    const info = (cwd: string) => ({ sessionId: 's', summary: 't', lastModified: 1, cwd }) as never
    expect(toSummary(info('/x\u001b[201~y'), '/ok', 'terminal', undefined).cwd).toBe('/ok')
    expect(toSummary(info('relatif'), '/ok', 'terminal', undefined).cwd).toBe('/ok')
    expect(toSummary(info('/bon'), '/ok', 'terminal', undefined).cwd).toBe('/bon')
  })
})
