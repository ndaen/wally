import type { ToolCall, TranscriptItem } from '@shared/model'
import { describe, expect, it } from 'vitest'
import {
  isRejection,
  lastStep,
  parseAgentResult,
  parseAskAnswers,
  parseEdits,
  parseNumberedLines,
  parseQuestions,
  parseSearchOutput,
  parseTodos,
  parseWebSearch,
  skipRepeatedPrompt,
  stateLabel,
  toolState,
  toolTarget,
  turnMarkdown,
} from './tools'

const cwd = '/Users/ndaen/dev/horizon-web'
const call = (name: string, input: Record<string, unknown>, result?: ToolCall['result']): ToolCall =>
  result ? { id: 'x', name, input, result } : { id: 'x', name, input }

describe('état des outils', () => {
  it('en cours, fait, erreur, refusé', () => {
    expect(toolState(call('Bash', {}))).toBe('running')
    expect(toolState(call('Bash', {}, { isError: false, text: 'ok' }))).toBe('done')
    expect(toolState(call('Bash', {}, { isError: true, text: 'Exit code 1' }))).toBe('error')
    const refus =
      "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file)."
    expect(isRejection(refus)).toBe(true)
    expect(toolState(call('Edit', {}, { isError: true, text: refus }))).toBe('rejected')
  })
  it('libellés selon l’outil', () => {
    expect(stateLabel('Edit', 'done')).toBe('Appliqué')
    expect(stateLabel('Read', 'done')).toBe('Fait')
    expect(stateLabel('AskUserQuestion', 'running')).toBe('Attend ta réponse')
    expect(stateLabel('Bash', 'error')).toBe('Erreur')
  })
})

describe('parseNumberedLines', () => {
  it('format flèche du CLI, lignes vides comprises', () => {
    expect(parseNumberedLines("     1→import { a } from 'b'\n     2→\n     3→export {}")).toEqual([
      { n: 1, text: "import { a } from 'b'" },
      { n: 2, text: '' },
      { n: 3, text: 'export {}' },
    ])
  })
  it('ancien format cat -n, et rappel système retiré', () => {
    expect(parseNumberedLines('    10\tconst a = 1\n<system-reminder>x</system-reminder>')).toEqual([
      { n: 10, text: 'const a = 1' },
    ])
  })
  it('null si ce n’est pas une sortie numérotée', () => {
    expect(parseNumberedLines('File does not exist.')).toBeNull()
    expect(parseNumberedLines('')).toBeNull()
  })
})

describe('parseSearchOutput', () => {
  it('Grep en mode fichiers', () => {
    expect(parseSearchOutput('Found 2 files\n/a/b.ts\n/a/c.ts')).toEqual({
      lines: ['/a/b.ts', '/a/c.ts'],
      count: 2,
    })
  })
  it('aucun résultat', () => {
    expect(parseSearchOutput('No files found')).toEqual({ lines: [], count: 0 })
    expect(parseSearchOutput('No matches found')).toEqual({ lines: [], count: 0 })
  })
  it('Glob tronqué', () => {
    expect(
      parseSearchOutput(
        '/a.ts\n/b.ts\n(Results are truncated. Consider using a more specific path or pattern.)',
      ),
    ).toEqual({
      lines: ['/a.ts', '/b.ts'],
      count: 2,
      note: 'Résultats tronqués par Claude Code.',
    })
  })
  it('mode compte : bilan en fin de sortie', () => {
    expect(parseSearchOutput('src/a.ts:3\nsrc/b.ts:1\n\nFound 4 total occurrences across 2 files.')).toEqual({
      lines: ['src/a.ts:3', 'src/b.ts:1'],
      count: 4,
      note: 'Found 4 total occurrences across 2 files.',
    })
  })
})

describe('parseAskAnswers / parseQuestions', () => {
  it('réponses de l’utilisateur', () => {
    const text =
      'User has answered your questions: "Quelle stratégie ?"="Migrer route par route", "Garder l’ancien helper ?"="Non". You can now continue with the user\'s answers in mind.'
    expect(parseAskAnswers(text)).toEqual({
      'Quelle stratégie ?': 'Migrer route par route',
      'Garder l’ancien helper ?': 'Non',
    })
  })
  it('questions et options', () => {
    const input = {
      questions: [
        {
          question: 'Q ?',
          header: 'Choix',
          multiSelect: false,
          options: [{ label: 'A', description: 'a' }, { label: 'B' }],
        },
        { header: 'sans question' },
      ],
    }
    expect(parseQuestions(input)).toEqual([
      {
        question: 'Q ?',
        header: 'Choix',
        multiSelect: false,
        options: [{ label: 'A', description: 'a' }, { label: 'B' }],
      },
    ])
  })
})

describe('parseWebSearch', () => {
  it('liens et texte restant', () => {
    const text =
      'Web search results for query: "next-auth"\n\nLinks: [{"title":"Auth.js","url":"https://authjs.dev"},{"url":"https://x.dev"}]\n\nRésumé.'
    expect(parseWebSearch(text)).toEqual({
      links: [
        { title: 'Auth.js', url: 'https://authjs.dev' },
        { title: 'https://x.dev', url: 'https://x.dev' },
      ],
      rest: 'Résumé.',
    })
  })
})

describe('parseAgentResult', () => {
  it('sépare le rapport et l’agentId ; l’usage n’est plus lu ici (AgentNode.usage)', () => {
    const text =
      "Trois routes à migrer.\n\nagentId: a1b2c3 (for resuming to continue this agent's work if needed)"
    expect(parseAgentResult(text)).toEqual({ report: 'Trois routes à migrer.', agentId: 'a1b2c3' })
  })
  it('rapport seul', () => {
    expect(parseAgentResult('Fini.')).toEqual({ report: 'Fini.' })
  })
})

describe('entrées', () => {
  it('todos avec statuts', () => {
    expect(
      parseTodos({
        todos: [
          { content: 'a', status: 'completed' },
          { content: 'b', status: 'bizarre', activeForm: 'B…' },
          {},
        ],
      }),
    ).toEqual([
      { content: 'a', status: 'completed' },
      { content: 'b', status: 'pending', activeForm: 'B…' },
    ])
  })
  it('Edit et MultiEdit', () => {
    expect(parseEdits({ old_string: 'a', new_string: 'b' })).toEqual([
      { oldString: 'a', newString: 'b', replaceAll: false },
    ])
    expect(
      parseEdits({ edits: [{ old_string: 'x', new_string: 'y', replace_all: true }, { old_string: 'z' }] }),
    ).toEqual([{ oldString: 'x', newString: 'y', replaceAll: true }])
  })
})

describe('toolTarget', () => {
  it('chemin raccourci pour les fichiers, description ou commande pour Bash', () => {
    expect(toolTarget(call('Read', { file_path: `${cwd}/src/a.ts` }), cwd)).toEqual({
      text: 'src/a.ts',
      path: `${cwd}/src/a.ts`,
      mono: true,
    })
    expect(toolTarget(call('Bash', { command: 'npm test', description: 'Lance les tests' }), cwd)).toEqual({
      text: 'Lance les tests',
      mono: false,
    })
    expect(toolTarget(call('Bash', { command: 'npm test\nnpm run lint' }), cwd)).toEqual({
      text: 'npm test',
      mono: true,
    })
  })
  it('outil inconnu : première valeur texte', () => {
    expect(
      toolTarget(call('mcp__linear__create_issue', { title: 'Migrer les routes', priority: 2 }), cwd),
    ).toEqual({
      text: 'Migrer les routes',
      mono: false,
    })
  })
})

describe('tours et agents', () => {
  it('texte du tour en Markdown, sans outils ni réflexion', () => {
    expect(
      turnMarkdown([
        { type: 'thinking', text: 'secret' },
        { type: 'text', text: 'Un.' },
        { type: 'tool', call: call('Read', {}) },
        { type: 'text', text: '  Deux.  ' },
      ]),
    ).toBe('Un.\n\nDeux.')
  })
  it('dernière étape d’un agent', () => {
    const items: TranscriptItem[] = [
      { kind: 'prompt', id: 'p', text: 'Audite', images: [] },
      {
        kind: 'turn',
        id: 't',
        blocks: [
          { type: 'text', text: 'Je commence.' },
          { type: 'tool', call: call('Grep', { pattern: 'verifyToken' }) },
        ],
      },
    ]
    expect(lastStep(items, cwd)).toBe('Grep · verifyToken')
    expect(skipRepeatedPrompt(items, ' Audite ')).toHaveLength(1)
    expect(skipRepeatedPrompt(items, 'Autre chose')).toHaveLength(2)
  })
})
