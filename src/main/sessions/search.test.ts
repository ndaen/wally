import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { FIXTURE_PROJECT, FIXTURE_SESSIONS } from '../../../tests/fixtures/sessions'
import {
  makeSnippet,
  matchLine,
  mayBeReadable,
  readableText,
  type SearchTarget,
  searchTargets,
} from './search'

const temp = mkdtempSync(join(tmpdir(), 'wally-search-'))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

const line = (o: object) => JSON.stringify(o)
const userLine = (content: unknown, extra: object = {}) => ({
  type: 'user',
  message: { role: 'user', content },
  ...extra,
})
const assistantLine = (content: unknown[], model = 'claude-opus-5-5') => ({
  type: 'assistant',
  message: { role: 'assistant', model, content },
})

describe('texte lisible d’une ligne brute', () => {
  it('prompts, texte et raisonnement de Claude, commandes', () => {
    expect(readableText(userLine('Bonjour'))).toBe('Bonjour')
    expect(
      readableText(
        userLine([
          { type: 'text', text: 'A' },
          { type: 'image', source: {} },
        ]),
      ),
    ).toBe('A')
    expect(
      readableText(
        assistantLine([
          { type: 'thinking', thinking: 'Je pense' },
          { type: 'text', text: 'Réponse' },
        ]),
      ),
    ).toBe('Je pense\nRéponse')
    expect(
      readableText(userLine('<command-name>/model</command-name><command-args>sonnet</command-args>')),
    ).toBe('/model sonnet')
    expect(readableText(userLine('<bash-input>ls -la</bash-input>'))).toBe('ls -la')
    expect(readableText({ type: 'queue-operation', operation: 'enqueue', content: 'Et aussi ça' })).toBe(
      'Et aussi ça',
    )
    expect(readableText(userLine('Q <system-reminder>caché</system-reminder>'))).toBe('Q ')
  })

  it('reste linéaire sur 80 000 <system-reminder> non fermés', () => {
    const line = userLine('<system-reminder>a'.repeat(80_000))
    const t0 = performance.now()
    readableText(line)
    expect(performance.now() - t0).toBeLessThan(200)
  })

  it('rien de lisible : méta, résultats et appels d’outils, notifications, synthétique, autres types', () => {
    expect(readableText(userLine('skill', { isMeta: true }))).toBe('')
    expect(readableText(userLine('résumé', { isCompactSummary: true }))).toBe('')
    expect(readableText(userLine([{ type: 'tool_result', tool_use_id: 't', content: 'sortie' }]))).toBe('')
    expect(
      readableText(assistantLine([{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'x' } }])),
    ).toBe('')
    expect(readableText(userLine('<task-notification><status>completed</status></task-notification>'))).toBe(
      '',
    )
    expect(readableText(userLine('fin', { origin: { kind: 'task-notification' } }))).toBe('')
    expect(readableText(userLine('rapport', { origin: { kind: 'peer' } }))).toBe('')
    expect(readableText(userLine('<local-command-stdout>ok</local-command-stdout>'))).toBe('')
    expect(readableText(assistantLine([{ type: 'text', text: 'API Error' }], '<synthetic>'))).toBe('')
    expect(readableText({ type: 'attachment', attachment: { content: 'x' } })).toBe('')
    expect(
      readableText({ type: 'queue-operation', operation: 'enqueue', content: '<task-notification>' }),
    ).toBe('')
    expect(readableText(null)).toBe('')
  })
})

describe('extrait et vérification', () => {
  it('extrait sur une ligne, coupé aux mots, avec points de suspension', () => {
    const text = `${'mot '.repeat(40)}le terme Recherché ici\n${'suite '.repeat(40)}`
    const at = text.toLowerCase().indexOf('recherché')
    const snippet = makeSnippet(text, at, 'recherché'.length)
    expect(snippet).toContain('terme Recherché ici')
    expect(snippet.startsWith('…')).toBe(true)
    expect(snippet.endsWith('…')).toBe(true)
    expect(snippet).not.toContain('\n')
    expect(snippet.length).toBeLessThan(200)
    expect(makeSnippet('court', 0, 5)).toBe('court')
  })

  it('matchLine : terme dans du texte lisible seulement', () => {
    expect(matchLine(line(userLine('Peux-tu lire le README ?')), 'readme')).toBe('Peux-tu lire le README ?')
    expect(
      matchLine(line(userLine([{ type: 'tool_result', tool_use_id: 't', content: 'README.md' }])), 'readme'),
    ).toBeNull()
    expect(matchLine('[Omitted long line with 3 matches]', 'readme')).toBeNull()
  })

  it('mayBeReadable : préfiltre avant le parse JSON', () => {
    expect(mayBeReadable(line(userLine('Q')))).toBe(true)
    expect(mayBeReadable(line(assistantLine([{ type: 'text', text: 'R' }])))).toBe(true)
    expect(mayBeReadable(line({ type: 'queue-operation', operation: 'enqueue', content: 'Q' }))).toBe(true)
    expect(mayBeReadable(line(userLine([{ type: 'tool_result', tool_use_id: 't', content: 'x' }])))).toBe(
      false,
    )
    expect(mayBeReadable(line(assistantLine([{ type: 'tool_use', id: 't', name: 'Bash', input: {} }])))).toBe(
      false,
    )
    expect(mayBeReadable(line({ type: 'attachment' }))).toBe(false)
    // Le motif tapé dans un prompt est échappé dans le JSONL : pas de faux négatif.
    expect(mayBeReadable(line(userLine('cherche "type":"tool_use" dans les logs')))).toBe(true)
  })
})

describe('recherche dans les fixtures', () => {
  // Dans l'ordre de la liste (plus récente d'abord) : sessions principales puis leurs sous-agents.
  const order = [
    FIXTURE_SESSIONS.agents,
    FIXTURE_SESSIONS.tools,
    FIXTURE_SESSIONS.commands,
    FIXTURE_SESSIONS.interruption,
  ]
  const targets: SearchTarget[] = order.flatMap((id) => [
    { sessionId: id, path: join(FIXTURE_PROJECT, `${id}.jsonl`) },
  ])
  for (const agent of ['a67c54066bb1dc383', 'ad9749fa2a7d084ac', 'af3c6e3e35df8fe1d'])
    targets.push({
      sessionId: FIXTURE_SESSIONS.agents,
      path: join(FIXTURE_PROJECT, FIXTURE_SESSIONS.agents, 'subagents', `agent-${agent}.jsonl`),
    })

  const cli = join(homedir(), '.local/bin/claude')
  const engines = [
    { name: 'repli Node', cliPath: undefined, skip: false },
    { name: 'ripgrep du CLI', cliPath: cli, skip: !existsSync(cli) },
  ]

  for (const engine of engines) {
    describe(engine.name, () => {
      it.skipIf(engine.skip)('trouve le terme dans un prompt ou une réponse, sans casse', async () => {
        const hits = await searchTargets(targets, 'COULEUR dominante', { cliPath: engine.cliPath })
        expect([...hits.keys()]).toEqual([FIXTURE_SESSIONS.tools])
        expect(hits.get(FIXTURE_SESSIONS.tools)).toMatch(/couleur dominante/i)
      })

      it.skipIf(engine.skip)('rattache un terme vu dans un sous-agent à sa session', async () => {
        // Seul l'agent de fond l'écrit ; dans le fil principal il n'est que dans la <task-notification>.
        const hits = await searchTargets(targets, 'Le résultat de', { cliPath: engine.cliPath })
        expect([...hits.keys()]).toEqual([FIXTURE_SESSIONS.agents])
        expect(hits.get(FIXTURE_SESSIONS.agents)).toContain('gamma')
      })

      it.skipIf(engine.skip)('ignore les sorties et les entrées d’outils', async () => {
        // « File does not exist » : seulement dans le résultat du Read ; « Print numbers » : description d'un Bash.
        expect((await searchTargets(targets, 'File does not exist', { cliPath: engine.cliPath })).size).toBe(
          0,
        )
        expect((await searchTargets(targets, 'Print numbers 1 to', { cliPath: engine.cliPath })).size).toBe(0)
      })

      it.skipIf(engine.skip)('ordre des sessions et limite', async () => {
        const all = await searchTargets(targets, 'réponds', { cliPath: engine.cliPath })
        expect([...all.keys()]).toEqual(order)
        const one = await searchTargets(targets, 'réponds', { cliPath: engine.cliPath, limit: 1 })
        expect([...one.keys()]).toEqual([FIXTURE_SESSIONS.agents])
      })

      it.skipIf(engine.skip)('terme avec guillemets et barre oblique (échappés dans le JSONL)', async () => {
        const file = join(temp, 'guillemets.jsonl')
        writeFileSync(file, `${line(userLine('Il a dit "bonjour" puis C:\\temp'))}\n`)
        const target = [{ sessionId: 'session-guillemets', path: file }]
        expect((await searchTargets(target, '"bonjour"', { cliPath: engine.cliPath })).size).toBe(1)
        expect((await searchTargets(target, 'C:\\temp', { cliPath: engine.cliPath })).size).toBe(1)
      })
    })
  }

  it('CLI introuvable : repli Node automatique', async () => {
    const hits = await searchTargets(targets, 'fixture-ok', { cliPath: '/chemin/absent/claude' })
    expect([...hits.keys()]).toEqual([FIXTURE_SESSIONS.tools])
  })

  it('terme vide ou recherche annulée : aucun résultat', async () => {
    expect((await searchTargets(targets, '   ')).size).toBe(0)
    const abort = new AbortController()
    abort.abort()
    expect((await searchTargets(targets, 'réponds', { signal: abort.signal })).size).toBe(0)
  })
})

describe('repli Node : lignes géantes', () => {
  it('ignore une ligne au-delà du plafond sans la charger, trouve la suivante', async () => {
    const file = join(temp, 'geante.jsonl')
    const huge = line(userLine('cible '.repeat(1))).replace('cible ', `cible ${'x'.repeat(3_000_000)}`)
    writeFileSync(file, `${huge}\n${line(userLine('cible normale'))}\n`)
    const hits = await searchTargets([{ sessionId: 's1', path: file }], 'cible')
    expect(hits.get('s1')).toContain('cible normale')
  })
})
