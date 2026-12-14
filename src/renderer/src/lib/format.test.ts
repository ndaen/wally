import { describe, expect, it } from 'vitest'
import { modelLabel, resumeCommand, tildify } from './format'

describe('tildify', () => {
  it('abrège le dossier personnel', () => {
    expect(tildify('/Users/noah/app-idea/wally')).toBe('~/app-idea/wally')
    expect(tildify('/Users/noah')).toBe('~')
    expect(tildify('/tmp/x')).toBe('/tmp/x')
  })
})

describe('modelLabel', () => {
  it('donne un nom court', () => {
    expect(modelLabel('claude-opus-4-5-20251101')).toBe('Opus 4.5')
    expect(modelLabel('claude-haiku-4-5')).toBe('Haiku 4.5')
    expect(modelLabel('claude-sonnet-4-20250514')).toBe('Sonnet 4')
    expect(modelLabel('claude-fable-5-2')).toBe('Fable 5.2')
  })
  it('rend un identifiant inconnu tel quel, et rien sans modèle', () => {
    expect(modelLabel('<synthetic>')).toBe('<synthetic>')
    expect(modelLabel(undefined)).toBeNull()
  })
})

describe('resumeCommand', () => {
  it('cite le dossier et la session entre quotes simples', () => {
    expect(resumeCommand('/Users/noah/mon projet', 'abc')).toBe(
      "cd '/Users/noah/mon projet' && claude --resume 'abc'",
    )
  })

  it.each(['/tmp/x$(touch MARK)', '/tmp/`id`', '/tmp/$HOME', '/tmp/a"b'])('laisse %s littéral', (cwd) => {
    expect(resumeCommand(cwd, 'abc')).toBe(`cd '${cwd}' && claude --resume 'abc'`)
  })

  it("échappe l'apostrophe", () => {
    expect(resumeCommand("/tmp/l'a", "s'1")).toBe("cd '/tmp/l'\\''a' && claude --resume 's'\\''1'")
  })

  it.each(['/tmp/a\u001b[31mb', '/tmp/a\u009bb', '/tmp/a\u2028b', "/tmp/a\u001b'b\\c"])(
    'ne laisse aucun caractère de contrôle en clair pour %j',
    (cwd) => {
      const cmd = resumeCommand(cwd, 'abc')
      expect(cmd).toMatch(/^cd \$'/)
      // biome-ignore lint/suspicious/noControlCharactersInRegex: vérification volontaire
      expect(cmd).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/)
    },
  )
})
