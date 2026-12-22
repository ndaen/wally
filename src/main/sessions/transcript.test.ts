import type { TranscriptItem, TurnBlock } from '@shared/model'
import { describe, expect, it } from 'vitest'
import {
  FIXTURE_CWD,
  FIXTURE_PROJECT,
  FIXTURE_SESSIONS,
  fixtureMessages,
} from '../../../tests/fixtures/sessions'
import { readSubagents } from './subagents'
import {
  buildConversation,
  buildTranscript,
  cleanAgentResultText,
  humanizeRejection,
  parsePersistedOutput,
  parseTaskNotification,
  parseUsage,
  type SubagentTranscript,
  safePersistedPath,
  stripBlocks,
  type TranscriptEntry,
} from './transcript'

const messages = (name: keyof typeof FIXTURE_SESSIONS) => fixtureMessages<TranscriptEntry>(name)

const kinds = (items: TranscriptItem[]) => items.map((i) => i.kind)
const turnOf = (item: TranscriptItem | undefined) => {
  if (item?.kind !== 'turn') throw new Error(`tour attendu, reçu ${item?.kind}`)
  return item
}
const toolOf = (block: TurnBlock | undefined) => {
  if (block?.type !== 'tool') throw new Error(`outil attendu, reçu ${block?.type}`)
  return block.call
}

// ─── Petits constructeurs d'entrées synthétiques ────────────────────────────

let n = 0
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
const user = (content: unknown, extra: Partial<TranscriptEntry> = {}): TranscriptEntry => ({
  type: 'user',
  uuid: uid(),
  timestamp: '2026-11-30T10:00:00.000Z',
  message: { role: 'user', content },
  ...extra,
})
const assistant = (content: unknown[], extra: { model?: string; id?: string } = {}): TranscriptEntry => ({
  type: 'assistant',
  uuid: uid(),
  timestamp: '2026-11-30T10:00:01.000Z',
  message: { role: 'assistant', model: extra.model ?? 'claude-opus-5-5', id: extra.id ?? 'msg_1', content },
})
const toolUse = (id: string, name: string, input: Record<string, unknown> = {}) => ({
  type: 'tool_use',
  id,
  name,
  input,
})
const toolResult = (id: string, content: unknown, isError = false) => ({
  type: 'tool_result',
  tool_use_id: id,
  content,
  is_error: isError,
})

describe('conversion des fixtures réelles', () => {
  it('session compactée avec commandes : résumé, /compact et sa sortie, puis la suite', () => {
    const t = buildTranscript(messages('commands'))
    expect(t.startsAtCompaction).toBe(true)
    expect(kinds(t.items)).toEqual(['compaction', 'command', 'prompt', 'turn'])
    const [compaction, command, prompt, turn] = t.items
    if (compaction?.kind !== 'compaction' || command?.kind !== 'command' || prompt?.kind !== 'prompt')
      throw new Error('forme inattendue')
    expect(compaction.summary).toMatch(/^This session is being continued/)
    expect(compaction.summary).not.toContain('<system-reminder>')
    expect(compaction.summary).not.toMatch(/\n{3}/)
    expect(command).toMatchObject({ name: '/compact', output: 'Compacted (ctrl+o to see full summary)' })
    expect(command.args).toBeUndefined()
    expect(prompt.text).toBe('Réponds uniquement par le mot : fin')
    expect(turnOf(turn)).toMatchObject({ model: 'claude-haiku-5-5', blocks: [{ type: 'text', text: 'fin' }] })
    // Les `id` sont les `uuid` du JSONL (stables entre relecture et direct).
    expect(compaction.id).toBe('a89e814e-f879-4b64-8f15-65c676907cd8')
  })

  it('outils en parallèle, image, sortie déportée et erreur dans un seul tour', () => {
    const t = buildTranscript(messages('tools'))
    expect(kinds(t.items)).toEqual(['prompt', 'turn'])
    const prompt = t.items[0]
    if (prompt?.kind !== 'prompt') throw new Error('prompt attendu')
    expect(prompt.images).toHaveLength(1)
    expect(prompt.images[0]?.mediaType).toBe('image/png')
    expect(prompt.images[0]?.dataUrl).toMatch(/^data:image\/png;base64,iVBOR/)

    const turn = turnOf(t.items[1])
    expect(turn.blocks.map((b) => b.type)).toEqual(['thinking', 'tool', 'tool', 'tool', 'text'])
    // Ordre des appels conservé même si les résultats sont arrivés dans l'autre ordre.
    const seq = toolOf(turn.blocks[1])
    const echo = toolOf(turn.blocks[2])
    const read = toolOf(turn.blocks[3])
    expect(seq.input).toMatchObject({ command: 'seq 1 40000' })
    expect(seq.result?.persistedPath).toMatch(/\/tool-results\/bomq9upu8\.txt$/)
    expect(seq.result?.text).toMatch(/^1\n2\n3\n/)
    expect(seq.result?.text).not.toContain('persisted-output')
    expect(echo.result).toEqual({ isError: false, text: 'fixture-ok' })
    expect(read.name).toBe('Read')
    expect(read.result?.isError).toBe(true)
    expect(turn.blocks[4]).toEqual({ type: 'text', text: "La couleur dominante de l'image est le rouge." })
  })

  it('interruption pendant un outil : résultat lisible et ligne d’avis', () => {
    const t = buildTranscript(messages('interruption'))
    expect(kinds(t.items)).toEqual(['prompt', 'turn', 'notice'])
    const bash = toolOf(turnOf(t.items[1]).blocks[0])
    expect(bash.result).toEqual({ isError: true, text: 'Interrompu par l’utilisateur.' })
    expect(t.items[2]).toMatchObject({
      kind: 'notice',
      text: 'Interrompu par l’utilisateur pendant un outil',
    })
  })

  it('agents imbriqués et agent de fond : arbre, profondeurs, statuts, notification absorbée', async () => {
    const subagents = await readSubagents(`${FIXTURE_PROJECT}/${FIXTURE_SESSIONS.agents}`)
    const c = buildConversation({
      sessionId: FIXTURE_SESSIONS.agents,
      cwd: FIXTURE_CWD,
      main: messages('agents'),
      subagents,
      live: false,
    })
    // La <task-notification> de l'agent de fond n'est ni un prompt ni une ligne : la réponse continue.
    expect(kinds(c.items)).toEqual(['prompt', 'turn'])
    const turn = turnOf(c.items[1])
    expect(turn.blocks.map((b) => b.type)).toEqual(['tool', 'tool', 'text'])
    const level1 = toolOf(turn.blocks[0])
    const background = toolOf(turn.blocks[1])
    expect(level1.result?.text).toBe('FIN1') // rapport du sous-agent, sans l'enveloppe du harness
    expect(background.result?.text).toBe('Agent lancé en arrière-plan.')

    expect(Object.keys(c.agents)).toHaveLength(3)
    const a1 = c.agents[level1.id]
    const bg = c.agents[background.id]
    expect(a1).toMatchObject({
      agentId: 'ad9749fa2a7d084ac',
      depth: 1,
      status: 'done',
      agentType: 'general-purpose',
      description: 'Niveau 1',
      model: 'claude-haiku-5-5',
    })
    expect(bg).toMatchObject({ agentId: 'af3c6e3e35df8fe1d', depth: 1, status: 'done', description: 'Fond' })

    // Le niveau 2 est lancé depuis le fil du niveau 1 : sa clé est l'appel Agent qui s'y trouve.
    const nested = toolOf(turnOf(a1?.items[1]).blocks[0])
    expect(nested.name).toBe('Agent')
    expect(nested.result?.text).toBe('FIN2')
    const a2 = c.agents[nested.id]
    expect(a2).toMatchObject({
      agentId: 'a67c54066bb1dc383',
      depth: 2,
      status: 'done',
      description: 'Niveau 2',
    })
    expect(kinds(a2?.items ?? [])).toEqual(['prompt', 'turn'])
    const a2Turn = turnOf(a2?.items[1])
    expect(a2Turn.blocks.filter((b) => b.type === 'tool').map((b) => toolOf(b).result?.text)).toEqual([
      'alpha',
      'beta',
    ])
  })
})

describe('règles de conversion (cas synthétiques)', () => {
  it('masque les messages méta (forme SDK et forme brute)', () => {
    const t = buildTranscript([
      user('contenu de skill', { is_meta: true }),
      user('Caveat: …', { isMeta: true }),
      user('affiché seulement au terminal', { isVisibleInTranscriptOnly: true }),
      user('Bonjour'),
    ])
    expect(t.items).toHaveLength(1)
    expect(t.items[0]).toMatchObject({ kind: 'prompt', text: 'Bonjour', images: [] })
  })

  it('un tour regroupe plusieurs messages API et leurs résultats ; un prompt ouvre un nouveau tour', () => {
    const t = buildTranscript([
      user('Q1'),
      assistant([{ type: 'text', text: 'Je regarde.' }], { id: 'msg_a' }),
      assistant([toolUse('t1', 'Read', { file_path: '/a' })], { id: 'msg_a' }),
      user([toolResult('t1', 'contenu')]),
      assistant([{ type: 'text', text: 'Voilà.' }], { id: 'msg_b' }),
      user('Q2'),
      assistant([{ type: 'text', text: 'Ok.' }], { id: 'msg_c' }),
    ])
    expect(kinds(t.items)).toEqual(['prompt', 'turn', 'prompt', 'turn'])
    const first = turnOf(t.items[1])
    expect(first.blocks.map((b) => b.type)).toEqual(['text', 'tool', 'text'])
    expect(toolOf(first.blocks[1]).result).toEqual({ isError: false, text: 'contenu' })
  })

  it('ignore les raisonnements vides et retire un tour resté vide', () => {
    const t = buildTranscript([
      user('Q'),
      assistant([{ type: 'thinking', thinking: '', signature: 'x' }]),
      user([{ type: 'text', text: '[Request interrupted by user]' }]),
      user('Q bis'),
      assistant([{ type: 'thinking', thinking: 'Je réfléchis.' }]),
    ])
    expect(kinds(t.items)).toEqual(['prompt', 'notice', 'prompt', 'turn'])
    expect(t.items[1]).toMatchObject({ text: 'Interrompu par l’utilisateur' })
    expect(turnOf(t.items[3]).blocks).toEqual([{ type: 'thinking', text: 'Je réfléchis.' }])
  })

  it('messages synthétiques : « No response requested. » ignoré, erreur d’API en avis', () => {
    const t = buildTranscript([
      user('Q'),
      assistant([{ type: 'text', text: 'No response requested.' }], { model: '<synthetic>' }),
      assistant([{ type: 'text', text: 'API Error: 529 overloaded' }], { model: '<synthetic>' }),
    ])
    expect(kinds(t.items)).toEqual(['prompt', 'notice'])
    expect(t.items[1]).toMatchObject({ text: 'API Error: 529 overloaded' })
    expect(t.firstModel).toBeUndefined()
  })

  it('commande slash locale et sa sortie (codes ANSI retirés)', () => {
    const t = buildTranscript([
      user(
        '<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>sonnet</command-args>',
        { isCompletedLocalCommand: true },
      ),
      user('<local-command-stdout>Set model to \u001b[1msonnet\u001b[22m</local-command-stdout>', {
        isCompletedLocalCommand: true,
      }),
    ])
    expect(t.items).toHaveLength(1)
    expect(t.items[0]).toMatchObject({
      kind: 'command',
      name: '/model',
      args: 'sonnet',
      output: 'Set model to sonnet',
    })
  })

  it('commande de skill : la commande, puis la réponse de Claude ; le prompt développé reste masqué', () => {
    const t = buildTranscript([
      user('<command-message>review</command-message>\n<command-name>/review</command-name>', {
        origin: { kind: 'human' },
      }),
      user('# Review\nInstructions de la skill…', { is_meta: true }),
      assistant([{ type: 'text', text: 'Je relis.' }]),
    ])
    expect(kinds(t.items)).toEqual(['command', 'turn'])
    expect(t.items[0]).toMatchObject({ name: '/review' })
  })

  it('mode shell du terminal (!) : commande et sortie', () => {
    const t = buildTranscript([
      user('<bash-input>ls</bash-input>'),
      user('<bash-stdout>a.txt\nb.txt</bash-stdout><bash-stderr></bash-stderr>'),
    ])
    expect(t.items).toEqual([
      expect.objectContaining({ kind: 'command', name: '!', args: 'ls', output: 'a.txt\nb.txt' }),
    ])
  })

  it('mode shell : entrée fusionnée (commande et sortie dans la même entrée) garde la sortie', () => {
    const t = buildTranscript([
      user(
        '<bash-input>echo ZEBRE</bash-input>\n<bash-stdout>ZEBRE</bash-stdout><bash-stderr>oups</bash-stderr>',
      ),
    ])
    expect(t.items).toEqual([
      expect.objectContaining({ kind: 'command', name: '!', args: 'echo ZEBRE', output: 'ZEBRE\noups' }),
    ])
  })

  it('mode shell : une sortie neutralisée (zéro-largeur) ne crée pas d’item parasite', () => {
    const t = buildTranscript([
      user('<bash-input>cat f</bash-input>'),
      user(
        '<bash-stdout>avant <\u200b/bash-stdout> <\u200bbash-input>x</bash-input> après</bash-stdout><bash-stderr></bash-stderr>',
      ),
    ])
    expect(t.items).toHaveLength(1)
    expect(t.items[0]).toMatchObject({ kind: 'command', args: 'cat f' })
    expect((t.items[0] as { output: string }).output).toContain('après')
  })

  it('un prompt mis en file pendant un tour reste un prompt', () => {
    const t = buildTranscript([user('Et aussi ça', { isQueuedCommand: true, origin: { kind: 'human' } })])
    expect(t.items[0]).toMatchObject({ kind: 'prompt', text: 'Et aussi ça', queued: true })
  })

  it('notification d’une tâche de fond qui n’est pas un agent : `completion` sur sa carte, ni prompt ni ligne d’avis', () => {
    const notification =
      '<task-notification>\n<task-id>b1x2</task-id>\n<tool-use-id>t-bash</tool-use-id>\n<status>completed</status>\n<summary>Background command "npm test" completed (exit code 0)</summary>\n</task-notification>'
    const t = buildTranscript([
      user('Lance les tests en fond'),
      assistant([toolUse('t-bash', 'Bash', { command: 'npm test', run_in_background: true })]),
      user([toolResult('t-bash', 'Command running in background with ID: b1x2')]),
      user(notification, { isQueuedCommand: true, origin: { kind: 'task-notification' } }),
      assistant([{ type: 'text', text: 'Les tests passent.' }], { id: 'msg_2' }),
    ])
    expect(kinds(t.items)).toEqual(['prompt', 'turn'])
    expect(toolOf(turnOf(t.items[1]).blocks[0]).completion).toEqual({
      status: 'completed',
      summary: 'Background command "npm test" completed (exit code 0)',
    })
    expect(t.notifications).toMatchObject([{ taskId: 'b1x2', toolUseId: 't-bash', status: 'completed' }])
  })

  it('images dans un résultat d’outil, erreur d’outil sans balise, sortie de ToolSearch', () => {
    const t = buildTranscript([
      assistant([toolUse('r1', 'Read'), toolUse('r2', 'Edit'), toolUse('r3', 'ToolSearch')]),
      user([
        toolResult('r1', [
          { type: 'text', text: 'capture' },
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } },
        ]),
        toolResult('r2', '<tool_use_error>String to replace not found</tool_use_error>', true),
        toolResult('r3', [
          { type: 'tool_reference', tool_name: 'WebFetch' },
          { type: 'tool_reference', tool_name: 'WebSearch' },
        ]),
      ]),
    ])
    const [r1, r2, r3] = turnOf(t.items[0]).blocks.map(toolOf)
    expect(r1?.result).toEqual({
      isError: false,
      text: 'capture',
      images: [{ mediaType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AAAA' }],
    })
    expect(r2?.result).toEqual({ isError: true, text: 'String to replace not found' })
    expect(r3?.result?.text).toBe('WebFetch\nWebSearch')
  })

  it('un résultat sans appel connu (appel avant la compaction) est ignoré', () => {
    const t = buildTranscript([user([toolResult('inconnu', 'x')]), user('Q')])
    expect(kinds(t.items)).toEqual(['prompt'])
  })
})

describe('arbre des agents', () => {
  const agentCall = (id: string, extra: Record<string, unknown> = {}) =>
    toolUse(id, 'Agent', { description: 'Explorer', subagent_type: 'Explore', prompt: 'Cherche', ...extra })
  const sub = (
    agentId: string,
    entries: TranscriptEntry[],
    meta?: SubagentTranscript['meta'],
  ): SubagentTranscript => (meta ? { agentId, entries, meta } : { agentId, entries })

  it('statut : arrêté par l’utilisateur, en cours si la session vit, inconnu sinon', () => {
    const main = [user('Q'), assistant([agentCall('a1', { run_in_background: true }), agentCall('a2')])]
    const subagents = [
      sub('x1', [user('Cherche')], { toolUseId: 'a1', stoppedByUser: true }),
      sub('x2', [user('Cherche')], { toolUseId: 'a2', requestShape: 'background' }),
    ]
    const dead = buildConversation({ sessionId: 's', cwd: '/p', main, subagents, live: false })
    expect(dead.agents.a1?.status).toBe('stopped')
    expect(dead.agents.a2?.status).toBe('unknown')
    const alive = buildConversation({ sessionId: 's', cwd: '/p', main, subagents, live: true })
    expect(alive.agents.a2?.status).toBe('running')
  })

  it('statut tiré de la notification quand le meta.json ne dit rien', () => {
    const main = [
      user('Q'),
      assistant([agentCall('a1', { run_in_background: true })]),
      user([
        toolResult('a1', [{ type: 'text', text: 'Async agent launched successfully.\nagentId: x1 (…)' }]),
      ]),
      user('<task-notification><tool-use-id>a1</tool-use-id><status>killed</status></task-notification>', {
        origin: { kind: 'task-notification' },
      }),
    ]
    const c = buildConversation({
      sessionId: 's',
      cwd: '/p',
      main,
      subagents: [sub('x1', [user('Cherche')])],
      live: true,
    })
    // Sans meta.json, la clé vient de l'agentId cité dans le résultat de l'outil.
    expect(c.agents.a1).toMatchObject({ agentId: 'x1', status: 'stopped', depth: 1, agentType: 'Explore' })
    expect(kinds(c.items)).toEqual(['prompt', 'turn'])
  })

  it('agent au premier plan sans meta.json : fini quand son outil a rendu son résultat', () => {
    const main = [user('Q'), assistant([agentCall('a1')]), user([toolResult('a1', 'Rapport\nagentId: x1')])]
    const c = buildConversation({ sessionId: 's', cwd: '/p', main, subagents: [sub('x1', [])], live: true })
    expect(c.agents.a1?.status).toBe('done')
  })

  it('profondeur : la structure d’abord, puis parentAgentId / spawnDepth du meta.json', () => {
    const subagents = [
      // Parent avant la compaction : appel introuvable, on garde le spawnDepth du meta.json.
      sub('x1', [user('Cherche'), assistant([agentCall('a2')])], { toolUseId: 'a1', spawnDepth: 1 }),
      sub('x2', [user('Sous-tâche'), assistant([agentCall('a3')])], { toolUseId: 'a2' }),
      sub('x3', [user('Encore')], { toolUseId: 'a3', parentAgentId: 'x2' }),
      sub('x4', [], {}),
    ]
    const c = buildConversation({ sessionId: 's', cwd: '/p', main: [], subagents, live: false })
    expect(c.agents.a1?.depth).toBe(1)
    expect(c.agents.a2?.depth).toBe(2)
    expect(c.agents.a3?.depth).toBe(3)
    // Ni meta.json utile ni appel retrouvé : l'agent reste visible sous une clé de repli.
    expect(c.agents['agent-x4']).toMatchObject({ agentId: 'x4', depth: 1 })
  })
})

describe('petites fonctions', () => {
  it('parsePersistedOutput', () => {
    const text =
      '<persisted-output>\nOutput too large (223.5KB). Full output saved to: /tmp/11111111-2222-3333-4444-555555555555/tool-results/b.txt\n\nPreview (first 2KB):\n1\n2\n</persisted-output>'
    expect(parsePersistedOutput(text)).toEqual({
      path: '/tmp/11111111-2222-3333-4444-555555555555/tool-results/b.txt',
      preview: '1\n2',
    })
    expect(parsePersistedOutput('rien')).toBeUndefined()
  })

  it('parseTaskNotification', () => {
    expect(
      parseTaskNotification(
        '<task-notification><task-id>a1</task-id><status>failed</status></task-notification>',
      ),
    ).toEqual({
      taskId: 'a1',
      status: 'failed',
    })
    expect(parseTaskNotification('Bonjour')).toBeUndefined()
  })

  it('parseUsage : lignes du résultat d’outil et balises de la notification', () => {
    expect(parseUsage('x\n<usage>subagent_tokens: 12794\ntool_uses: 1\nduration_ms: 2727</usage>')).toEqual({
      tokens: 12794,
      toolUses: 1,
      durationMs: 2727,
    })
    expect(
      parseUsage(
        '<usage><subagent_tokens>11204</subagent_tokens><tool_uses>1</tool_uses><duration_ms>1988</duration_ms></usage>',
      ),
    ).toEqual({ tokens: 11204, toolUses: 1, durationMs: 1988 })
    expect(parseUsage('<usage>total_tokens: 5</usage>')).toEqual({ tokens: 5 })
    expect(parseUsage('rien')).toBeUndefined()
  })

  it('cleanAgentResultText', () => {
    expect(cleanAgentResultText('Async agent launched successfully. (internal)\nagentId: a1')).toBe(
      'Agent lancé en arrière-plan.',
    )
    expect(
      cleanAgentResultText(
        '  <tools-used-before-summary>Bash</tools-used-before-summary>\n[Subagent hand-back] … The report follows:\n  Ligne 1\n    code\nagentId: a1 (use SendMessage…)\n<usage>subagent_tokens: 1\nduration_ms: 2</usage>',
      ),
    ).toBe('Ligne 1\n  code')
    expect(cleanAgentResultText('Rapport ancien format\nagentId: a1 (…)')).toBe('Rapport ancien format')
    expect(cleanAgentResultText('Texte libre')).toBe('Texte libre')
  })

  it('humanizeRejection', () => {
    const base = "The user doesn't want to proceed with this tool use. The tool use was rejected."
    expect(humanizeRejection(`${base} STOP what you are doing.`)).toBe('Refusé par l’utilisateur.')
    expect(humanizeRejection(`${base} To tell you how to proceed, the user said:\nUtilise pnpm`)).toBe(
      'Refusé par l’utilisateur : Utilise pnpm',
    )
    expect(humanizeRejection('Exit code 1')).toBe('Exit code 1')
  })
})

// ─── Modèle lu dans les fichiers (phase 5, tâche 2) ─────────────────────────

describe('agentsMulti : parents, fond, usage, chrono', () => {
  it('quatre agents avec parent, fond, usage, rapport et horodatages', async () => {
    const subagents = await readSubagents(`${FIXTURE_PROJECT}/${FIXTURE_SESSIONS.agentsMulti}`)
    const c = buildConversation({
      sessionId: FIXTURE_SESSIONS.agentsMulti,
      cwd: FIXTURE_CWD,
      main: messages('agentsMulti'),
      subagents,
      live: false,
    })
    expect(kinds(c.items)).toEqual(['prompt', 'turn'])
    const byDescription = (d: string) => Object.values(c.agents).find((a) => a.description === d)
    const alpha = byDescription('Test alpha agent')
    const beta = byDescription('Test beta relay agent')
    const beta2 = byDescription('Exécuter echo beta')
    const gamma = byDescription('Test gamma background agent')
    expect(Object.keys(c.agents)).toHaveLength(4)

    // Agents parallèles du fil principal : pas de parent, premier plan.
    expect(alpha).toMatchObject({ depth: 1, background: false, status: 'done', report: 'alpha' })
    expect(alpha?.parentToolUseId).toBeUndefined()
    expect(alpha?.usage).toEqual({ tokens: 12794, toolUses: 1, durationMs: 2727 })
    expect(beta).toMatchObject({ depth: 1, background: false, status: 'done', report: 'beta' })
    expect(beta?.usage).toEqual({ tokens: 13367, toolUses: 1, durationMs: 6372 })
    // Imbrication B -> B2.
    expect(beta2).toMatchObject({ depth: 2, parentToolUseId: beta?.toolUseId, background: false })
    // Agent de fond : rapport et usage viennent de la notification.
    expect(gamma).toMatchObject({ depth: 1, background: true, status: 'done', report: 'gamma' })
    expect(gamma?.usage).toEqual({ tokens: 11204, toolUses: 1, durationMs: 1988 })
    // La notification n'est ni prompt ni ligne d'avis.
    expect(
      c.items.some(
        (i) => i.kind === 'notice' || (i.kind === 'prompt' && i.text.includes('task-notification')),
      ),
    ).toBe(false)

    // Chrono : début = 1re entrée du fichier, fin = dernière entrée (ou notification si plus tardive).
    expect(alpha?.startedAt).toBe(Date.parse('2026-12-01T15:26:35.086Z'))
    expect(alpha?.endedAt).toBe(Date.parse('2026-12-01T15:26:37.764Z'))
    expect(gamma?.startedAt).toBe(Date.parse('2026-12-01T15:26:44.163Z'))
    expect(gamma?.endedAt).toBe(Date.parse('2026-12-01T15:26:46.498Z'))
  })

  it('agent sans statut final : en cours si la session vit, sans fin', async () => {
    const subagents = (await readSubagents(`${FIXTURE_PROJECT}/${FIXTURE_SESSIONS.agentsMulti}`)).map((s) => {
      const { finished: _f, ...meta } = s.meta ?? {}
      return { ...s, meta }
    })
    const c = buildConversation({
      sessionId: FIXTURE_SESSIONS.agentsMulti,
      cwd: FIXTURE_CWD,
      main: messages('agentsMulti').filter((m) => !JSON.stringify(m).includes('task-notification>')),
      subagents: subagents.filter((s) => s.meta.requestShape === 'background'),
      live: true,
    })
    const [gamma] = Object.values(c.agents)
    expect(gamma).toMatchObject({ status: 'running', background: true })
    expect(gamma?.endedAt).toBeUndefined()
  })
})

describe('arrêts et tâches de fond (messages de arret.json)', () => {
  const AGENT = 'toolu_01PeJMsgZHmYv6Cr4zvDw8Z6'
  const BASH = 'toolu_01MV5RvczNPoJ9BJXbvUh3fW'
  const agentCall = toolUse(AGENT, 'Agent', {
    description: 'Write 30 timestamps to ticks-a',
    subagent_type: 'general-purpose',
  })
  const notification = (taskId: string, toolUseId: string, status: string, summary: string, extra = '') =>
    `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>${toolUseId}</tool-use-id>\n<status>${status}</status>\n<summary>${summary}</summary>\n${extra}</task-notification>`
  const asNotification = (text: string, extra: Partial<TranscriptEntry> = {}) =>
    user(text, { origin: { kind: 'task-notification', producer: 'session-task' }, ...extra })
  const agentFile = (last: string, meta: NonNullable<SubagentTranscript['meta']>): SubagentTranscript => {
    const first = user('Ta seule tâche : exécute Bash.', { timestamp: '2026-12-01T15:50:48.196Z' })
    const reply = {
      ...assistant([toolUse('toolu_b', 'Bash', { command: 'sleep 1' })]),
      parentUuid: first.uuid,
    }
    const end = user([{ type: 'text', text: last }], { timestamp: '2026-12-01T15:51:10.146Z' })
    return { agentId: 'acf05f03b02a9a3f4', meta: { toolUseId: AGENT, ...meta }, entries: [first, reply, end] }
  }
  const convo = (main: TranscriptEntry[], subagents: SubagentTranscript[], live = false) =>
    buildConversation({ sessionId: 's', cwd: '/p', main, subagents, live })

  it('agent de fond arrêté par stopTask : stoppedByUser, notification stopped', () => {
    const c = convo(
      [
        user('Go'),
        assistant([agentCall]),
        user([toolResult(AGENT, 'Async agent launched successfully.\nagentId: acf05f03b02a9a3f4 (x)')]),
        asNotification(notification('acf05f03b02a9a3f4', AGENT, 'stopped', 'Write 30 timestamps to ticks-a')),
      ],
      [
        agentFile('[Request interrupted by user for tool use]', {
          requestShape: 'background',
          stoppedByUser: true,
        }),
      ],
    )
    expect(c.agents[AGENT]).toMatchObject({ status: 'stopped', background: true })
    expect(c.agents[AGENT]?.endedAt).toBe(Date.parse('2026-12-01T15:51:10.146Z'))
    expect(c.agents[AGENT]?.report).toBeUndefined()
    expect(kinds(c.items)).toEqual(['prompt', 'turn'])
  })

  it('agent au premier plan tué par interrupt() : dernière ligne « Request interrupted » -> stopped', () => {
    const c = convo(
      [user('Go'), assistant([agentCall])],
      [agentFile('[Request interrupted by user for tool use]', { requestShape: 'foreground' })],
      true,
    )
    expect(c.agents[AGENT]).toMatchObject({ status: 'stopped', background: false })
    // Sans l'interruption, la même session vivante serait « en cours ».
    const running = convo(
      [user('Go'), assistant([agentCall])],
      [agentFile('Encore là.', { requestShape: 'foreground' })],
      true,
    )
    expect(running.agents[AGENT]?.status).toBe('running')
  })

  it('run_in_background omis ne fait pas un agent de premier plan sans meta : le résultat « lancé » décide', () => {
    const c = convo(
      [
        user('Go'),
        assistant([agentCall]),
        user([toolResult(AGENT, 'Async agent launched successfully.\nagentId: acf05f03b02a9a3f4 (x)')]),
      ],
      [agentFile('Encore là.', {})],
      true,
    )
    expect(c.agents[AGENT]).toMatchObject({ background: true, status: 'running' })
    expect(c.agents[AGENT]?.report).toBeUndefined()
  })

  it('Bash de fond arrêté (stopTask) : completion « stopped » sur sa carte, pas de notice', () => {
    const bash = toolUse(BASH, 'Bash', {
      command: 'for i in $(seq 1 30); do date; sleep 1; done',
      run_in_background: true,
    })
    const t = buildTranscript([
      user('Go'),
      assistant([bash]),
      user([toolResult(BASH, 'Command running in background with ID: b7sl7ws3z')]),
      asNotification(
        notification('b7sl7ws3z', BASH, 'stopped', 'Write 30 timestamps to ticks-b in background'),
      ),
    ])
    expect(kinds(t.items)).toEqual(['prompt', 'turn'])
    expect(toolOf(turnOf(t.items[1]).blocks[0]).completion).toEqual({
      status: 'stopped',
      summary: 'Write 30 timestamps to ticks-b in background',
    })
  })

  it('notification dont l’appel est introuvable : une notice', () => {
    const t = buildTranscript([
      user('Go'),
      asNotification(
        notification('b7sl7ws3z', 'toolu_inconnu', 'stopped', 'Write 30 timestamps to ticks-b in background'),
      ),
    ])
    expect(kinds(t.items)).toEqual(['prompt', 'notice'])
    expect(t.items[1]).toMatchObject({
      text: 'Tâche de fond arrêtée : Write 30 timestamps to ticks-b in background',
    })
  })

  it('une notification mise en file (forme réelle) n’est jamais un prompt ; un prompt humain en file le reste', () => {
    const t = buildTranscript([
      asNotification(notification('t1', 'toolu_inconnu', 'completed', 'Fini'), { isQueuedCommand: true }),
      user('Et aussi ça', { isQueuedCommand: true, origin: { kind: 'human' } }),
    ])
    expect(kinds(t.items)).toEqual(['notice', 'prompt'])
  })

  it('agent de fond relancé par SendMessage : la dernière notification (task-id = agentId) fait foi, rien sur la carte SendMessage', () => {
    const SEND = 'toolu_send'
    const usage = (n: number) =>
      `<usage><subagent_tokens>${n}</subagent_tokens><tool_uses>1</tool_uses><duration_ms>${n}</duration_ms></usage>\n`
    const bgCall = toolUse(AGENT, 'Agent', { description: 'Fond', subagent_type: 'general-purpose' })
    const at = (time: string) => ({ timestamp: `2026-12-01T15:5${time}Z` })
    const main = [
      user('Go'),
      assistant([bgCall]),
      user([toolResult(AGENT, 'Async agent launched successfully.\nagentId: acf05f03b02a9a3f4 (x)')]),
      asNotification(
        notification(
          'acf05f03b02a9a3f4',
          AGENT,
          'completed',
          'Fond fini',
          `<result>R1</result>\n${usage(100)}`,
        ),
        at('1:00.000'),
      ),
      assistant([toolUse(SEND, 'SendMessage', { to: 'acf05f03b02a9a3f4', message: 'encore' })], {
        id: 'msg_2',
      }),
      user([toolResult(SEND, 'Message envoyé')]),
      asNotification(
        notification(
          'acf05f03b02a9a3f4',
          SEND,
          'completed',
          'Fond refini',
          `<result>R2</result>\n${usage(200)}`,
        ),
        at('2:00.000'),
      ),
    ]
    const c = convo(main, [agentFile('Encore là.', { requestShape: 'background', finished: true })])
    expect(c.agents[AGENT]).toMatchObject({
      status: 'done',
      report: 'R2',
      usage: { tokens: 200, toolUses: 1, durationMs: 200 },
      endedAt: Date.parse('2026-12-01T15:52:00.000Z'),
    })
    expect(kinds(c.items)).toEqual(['prompt', 'turn'])
    const send = turnOf(c.items[1])
      .blocks.map((b) => (b.type === 'tool' ? b.call : null))
      .find((x) => x?.name === 'SendMessage')
    expect(send?.completion).toBeUndefined()
  })

  it('agent relancé par SendMessage, relance en cours : running (meta.finished resté vrai), rapport et usage gardés ; sans session vivante : unknown', () => {
    const SEND = 'toolu_send'
    const bgCall = toolUse(AGENT, 'Agent', { description: 'Fond', subagent_type: 'general-purpose' })
    const main = [
      user('Go'),
      assistant([bgCall]),
      user([toolResult(AGENT, 'Async agent launched successfully.\nagentId: acf05f03b02a9a3f4 (x)')]),
      asNotification(
        notification(
          'acf05f03b02a9a3f4',
          AGENT,
          'completed',
          'Fond fini',
          '<result>R1</result>\n<usage><subagent_tokens>100</subagent_tokens></usage>',
        ),
        { timestamp: '2026-12-01T15:51:00.000Z' },
      ),
      assistant([toolUse(SEND, 'SendMessage', { to: 'acf05f03b02a9a3f4', message: 'encore' })], {
        id: 'msg_2',
      }),
      user([toolResult(SEND, 'Message envoyé')]),
    ]
    const at = (e: TranscriptEntry, time: string): TranscriptEntry => ({
      ...e,
      timestamp: `2026-12-01T${time}Z`,
    })
    // Forme réelle : travail du 1er passage, hook (pièce jointe) après la notification, puis la reprise.
    const work = [
      at(user('Ta tâche.'), '15:50:00.000'),
      at(assistant([{ type: 'text', text: 'R1' }]), '15:50:59.000'),
      { type: 'attachment', uuid: uid(), timestamp: '2026-12-01T15:51:03.000Z' } as TranscriptEntry,
    ]
    const resumed = [
      ...work,
      at(user('encore'), '15:52:00.000'),
      at(assistant([{ type: 'text', text: '…' }]), '15:52:10.000'),
    ]
    const meta = { requestShape: 'background', finished: true }
    const alive = buildConversation({
      sessionId: 's',
      cwd: '/p',
      main,
      subagents: [{ agentId: 'acf05f03b02a9a3f4', entries: resumed, meta }],
      live: true,
    })
    expect(alive.agents[AGENT]).toMatchObject({ status: 'running', report: 'R1', usage: { tokens: 100 } })
    expect(alive.agents[AGENT]?.endedAt).toBeUndefined()
    const dead = buildConversation({
      sessionId: 's',
      cwd: '/p',
      main,
      subagents: [{ agentId: 'acf05f03b02a9a3f4', entries: resumed, meta }],
      live: false,
    })
    expect(dead.agents[AGENT]?.status).toBe('unknown')
    // Sans reprise (pièce jointe seulement après la notification) : toujours fini.
    const idle = buildConversation({
      sessionId: 's',
      cwd: '/p',
      main,
      subagents: [{ agentId: 'acf05f03b02a9a3f4', entries: work, meta }],
      live: true,
    })
    expect(idle.agents[AGENT]?.status).toBe('done')
  })

  it('notification dans le fil d’un agent : le Bash de fond de cet agent reçoit sa completion', () => {
    const inner = toolUse('toolu_inner', 'Bash', { command: 'sleep 9', run_in_background: true })
    const first = user('Ta tâche.', { timestamp: '2026-12-01T15:50:48.196Z' })
    const entries = [
      first,
      assistant([inner]),
      user([toolResult('toolu_inner', 'Command running in background with ID: bx')]),
      asNotification(notification('bx', 'toolu_inner', 'stopped', 'Boucle'), {
        isQueuedCommand: true,
        timestamp: '2026-12-01T15:51:00.000Z',
      }),
    ]
    const c = convo(
      [user('Go'), assistant([agentCall])],
      [{ agentId: 'acf05f03b02a9a3f4', meta: { toolUseId: AGENT, requestShape: 'foreground' }, entries }],
      true,
    )
    const call = toolOf(turnOf(c.agents[AGENT]?.items.find((i) => i.kind === 'turn')).blocks[0])
    expect(call.completion).toEqual({ status: 'stopped', summary: 'Boucle' })
    expect(kinds(c.agents[AGENT]?.items ?? [])).toEqual(['prompt', 'turn'])
    // Une notification en file après l'interruption ne masque pas l'interruption.
    const interrupted = convo(
      [user('Go'), assistant([agentCall])],
      [
        {
          agentId: 'acf05f03b02a9a3f4',
          meta: { toolUseId: AGENT, requestShape: 'foreground' },
          entries: [
            ...entries.slice(0, 3),
            user([{ type: 'text', text: '[Request interrupted by user for tool use]' }]),
            entries[3] as TranscriptEntry,
          ],
        },
      ],
      true,
    )
    expect(interrupted.agents[AGENT]?.status).toBe('stopped')
  })

  it('un agent sans fin connue (« unknown ») a une fin : son chrono ne tourne pas', () => {
    const c = convo(
      [user('Go'), assistant([agentCall])],
      [agentFile('Encore là.', { requestShape: 'foreground' })],
      false,
    )
    expect(c.agents[AGENT]).toMatchObject({
      status: 'unknown',
      endedAt: Date.parse('2026-12-01T15:51:10.146Z'),
    })
  })

  it('parseTaskNotification : le rapport va jusqu’au dernier </result>', () => {
    const n = parseTaskNotification(
      '<task-notification><task-id>a</task-id><result>Voir <result>x</result> ici</result><usage><tool_uses>2</tool_uses></usage></task-notification>',
    )
    expect(n?.result).toBe('Voir <result>x</result> ici')
    expect(n?.usage).toEqual({ toolUses: 2 })
  })
})

describe('chemin de sortie déportée', () => {
  const persisted = (path: string) =>
    `<persisted-output>\nOutput too large (1KB). Full output saved to: ${path}\n\nPreview (first 2KB):\nx\n</persisted-output>`
  it('ne garde que les chemins absolus de tool-results/', () => {
    expect(
      safePersistedPath('/h/.claude/projects/p/11111111-2222-3333-4444-555555555555/tool-results/b.txt'),
    ).toBe('/h/.claude/projects/p/11111111-2222-3333-4444-555555555555/tool-results/b.txt')
    expect(safePersistedPath('/h/s/tool-results/b.txt')).toBeUndefined() // pas un identifiant de session
    expect(safePersistedPath('/etc/passwd')).toBeUndefined()
    expect(safePersistedPath('/h/s/tool-results/../../../etc/passwd')).toBeUndefined()
    expect(safePersistedPath('tool-results/b.txt')).toBeUndefined()
    expect(safePersistedPath('/h/s/tool-results/')).toBeUndefined()
  })
  it('parsePersistedOutput applique le confinement', () => {
    expect(parsePersistedOutput(persisted('/etc/passwd'))).toEqual({ preview: 'x' })
  })
})

describe('stripBlocks', () => {
  it('retire les blocs fermés, garde une balise non fermée', () => {
    expect(stripBlocks('a<x>1</x>b<x>2</x>c', 'x')).toBe('abc')
    expect(stripBlocks('a<x>1</x>b<x>sans fin', 'x')).toBe('ab<x>sans fin')
    expect(stripBlocks('<x><x>1</x>2</x>', 'x')).toBe('2</x>')
    expect(stripBlocks('rien', 'x')).toBe('rien')
  })

  it('reste linéaire sur 80 000 balises non fermées', () => {
    const text = '<system-reminder>a'.repeat(80_000)
    const t0 = performance.now()
    expect(stripBlocks(text, 'system-reminder')).toBe(text)
    expect(performance.now() - t0).toBeLessThan(200)
  })
})

describe('images d’URL', () => {
  it('garde les URL http(s), écarte file: et javascript:', () => {
    const t = buildTranscript([
      assistant([toolUse('r1', 'Read')]),
      user([
        toolResult('r1', [
          { type: 'image', source: { type: 'url', url: 'https://e.test/a.png' } },
          { type: 'image', source: { type: 'url', url: 'file:///etc/passwd' } },
          { type: 'image', source: { type: 'url', url: 'javascript:alert(1)' } },
        ]),
      ]),
    ])
    const [r1] = turnOf(t.items[0]).blocks.map(toolOf)
    expect(r1?.result?.images).toEqual([{ mediaType: 'image/png', dataUrl: 'https://e.test/a.png' }])
  })
})

describe('cleanAgentResultText : fin agentId', () => {
  it('retire agentId et usage, comme avant', () => {
    expect(cleanAgentResultText('rapport\nagentId: a1\n<usage>\nx\n</usage>\n')).toBe('rapport')
    expect(cleanAgentResultText('rapport\nagentId: a1  \n')).toBe('rapport')
    expect(cleanAgentResultText('rapport sans fin')).toBe('rapport sans fin')
    expect(cleanAgentResultText('a\nagentId: a1\n<usage>sans fermeture')).toBe(
      'a\nagentId: a1\n<usage>sans fermeture',
    )
  })

  it('reste linéaire sur 40 000 <usage> non fermés', () => {
    const text = 'agentId: x\n<usage>'.repeat(40_000)
    const t0 = performance.now()
    cleanAgentResultText(text)
    expect(performance.now() - t0).toBeLessThan(200)
  })

  it('`agentId: ` répété sur une seule ligne reste linéaire', () => {
    const t = `${'agentId: '.repeat(110_000)}\nx`
    const start = performance.now()
    expect(cleanAgentResultText(t)).toBe(t.trim())
    expect(performance.now() - start).toBeLessThan(200)
  })
})
