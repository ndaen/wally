import { describe, expect, it } from 'vitest'
import {
  formatJson,
  formatJsonl,
  formatPlan,
  hasLongLine,
  jsonErrorMessage,
  prettierErrorMessage,
  reindentJson,
  tooLargeToFormat,
} from './format'

describe('formatPlan', () => {
  it('JSON natif, JSONL ligne à ligne', () => {
    expect(formatPlan('/p/package.json')).toMatchObject({ engine: 'json', fallbackParser: 'json' })
    expect(formatPlan('/p/tsconfig.json')).toMatchObject({ engine: 'json' })
    expect(formatPlan('/p/session.jsonl')).toMatchObject({ engine: 'jsonl' })
  })
  it('Prettier pour le code, les styles, le HTML, YAML, GraphQL, JSON5 et JSONC', () => {
    expect(formatPlan('/p/a.min.js')).toMatchObject({ engine: 'prettier', parser: 'babel' })
    expect(formatPlan('/p/a.tsx')).toMatchObject({ parser: 'typescript' })
    expect(formatPlan('/p/a.scss')).toMatchObject({ parser: 'scss' })
    expect(formatPlan('/p/index.html')).toMatchObject({ parser: 'html' })
    expect(formatPlan('/p/ci.yml')).toMatchObject({ parser: 'yaml' })
    expect(formatPlan('/p/schema.gql')).toMatchObject({ parser: 'graphql' })
    expect(formatPlan('/p/a.json5')).toMatchObject({ parser: 'json5' })
    expect(formatPlan('/p/settings.jsonc')).toMatchObject({ parser: 'jsonc' })
  })
  it('rien pour le reste', () => {
    expect(formatPlan('/p/README.md')).toBeNull()
    expect(formatPlan('/p/main.py')).toBeNull()
    expect(formatPlan('/p/Makefile')).toBeNull()
  })
  it('limite de taille', () => {
    const plan = formatPlan('/p/a.ts')
    if (!plan) throw new Error('plan attendu')
    expect(tooLargeToFormat(plan, 'x')).toBeNull()
    expect(tooLargeToFormat(plan, 'x'.repeat(plan.limit + 1))).toBe(
      'trop gros pour être reformaté (limite 2 Mo)',
    )
  })
})

describe('hasLongLine', () => {
  it('repère un fichier sur une ligne', () => {
    expect(hasLongLine(`{"a":"${'x'.repeat(600)}"}`)).toBe(true)
    expect(hasLongLine(`a\n${'x'.repeat(501)}\nb`)).toBe(true)
    expect(hasLongLine(`a\n${'x'.repeat(500)}\nb`)).toBe(false)
    expect(hasLongLine('')).toBe(false)
  })
})

describe('reindentJson', () => {
  it('indente sur deux espaces, vides en place', () => {
    expect(reindentJson('{"a":1,"b":[true,null,{}],"c":{},"d":[]}')).toBe(
      '{\n  "a": 1,\n  "b": [\n    true,\n    null,\n    {}\n  ],\n  "c": {},\n  "d": []\n}',
    )
  })
  it('garde les valeurs telles qu’écrites', () => {
    const text = '{"id":12345678901234567890,"x":1.0,"e":1e3,"s":"\\u00e9 \\"q\\" \\\\","k":1,"k":2}'
    expect(reindentJson(text)).toBe(
      '{\n  "id": 12345678901234567890,\n  "x": 1.0,\n  "e": 1e3,\n  "s": "\\u00e9 \\"q\\" \\\\",\n  "k": 1,\n  "k": 2\n}',
    )
  })
  it('ne touche pas aux signes de ponctuation dans les chaînes', () => {
    expect(reindentJson('["a,b:{c}[d]", " x "]')).toBe('[\n  "a,b:{c}[d]",\n  " x "\n]')
  })
  it('réindente un JSON déjà indenté autrement', () => {
    expect(reindentJson('{\n\t"a" :  [ 1 ,2 ]\n}')).toBe('{\n  "a": [\n    1,\n    2\n  ]\n}')
  })
})

describe('formatJson', () => {
  it('JSON valide', () => {
    expect(formatJson('{"a":[1,2]}')).toEqual({ ok: true, text: '{\n  "a": [\n    1,\n    2\n  ]\n}\n' })
  })
  it('JSON invalide : message en français avec la position', () => {
    const result = formatJson('{\n  "a": 1,\n  "b" 2\n}')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/^JSON invalide à la ligne 3, colonne \d+$/)
  })
  it('JSON tronqué', () => {
    const result = formatJson('{"a": [1, 2')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/^JSON invalide/)
  })
})

describe('jsonErrorMessage', () => {
  it('lit la position des deux formes de message de V8', () => {
    expect(jsonErrorMessage(new SyntaxError('Unexpected token } in JSON at position 9'), '{\n"a": 1,}')).toBe(
      'JSON invalide à la ligne 2, colonne 8',
    )
    expect(jsonErrorMessage(new SyntaxError("Expected ',' (line 4 column 2)"), '')).toBe(
      'JSON invalide à la ligne 4, colonne 2',
    )
  })
})

describe('formatJsonl', () => {
  it('chaque ligne à part ; vide ou invalide gardée telle quelle', () => {
    expect(formatJsonl('{"a":1}\n\nnot json\n[1]')).toBe('{\n  "a": 1\n}\n\nnot json\n[\n  1\n]')
  })
})

describe('prettierErrorMessage', () => {
  it('ligne, colonne et message d’origine, sans l’extrait de code', () => {
    expect(
      prettierErrorMessage({
        message: 'Unexpected token (3:5)\n> 3 | const = 1\n    |     ^',
        line: 3,
        column: 5,
      }),
    ).toBe('erreur de syntaxe à la ligne 3, colonne 5 (Unexpected token)')
    expect(prettierErrorMessage({ message: 'Oups' })).toBe('erreur de syntaxe (Oups)')
  })
})
