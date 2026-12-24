/**
 * RunnerService sur des séquences RÉELLES rejouées (src/main/runner/replay.ts) : nouvelle session,
 * reprise, streaming → tail → élagage, demandes (permission, question, plan), Stop, file d'attente,
 * verrou, réglages, catalogue, fermeture. Le vrai Claude ne tourne que dans `runner.real.test.ts`.
 */
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ResolvedSettings } from '@anthropic-ai/claude-agent-sdk'
import type { Conversation, LiveState, SessionSummary, SessionsUpdate } from '@shared/model'
import type { RunState, SendRequest } from '@shared/runner'
import { afterEach, describe, expect, it } from 'vitest'
import type { BranchPointResult } from './branch'
import type { CatalogSdk } from './catalog'
import { loadFixture, type ReplayRecord, replay } from './replay'
import { apiErrorText } from './run'
import { RunnerService, type RunnerServiceOptions, type RunnerSessions } from './service'

class FakeSessions
  extends EventEmitter<{ conversationRead: [Conversation]; sessionsUpdated: [SessionsUpdate] }>
  implements RunnerSessions
{
  cwds = new Map<string, string>()
  live = new Map<string, LiveState>()
  lastUuids = new Map<string, string>()
  async lastMessageUuid(id: string) {
    return this.lastUuids.get(id) ?? null
  }
  async sessionCwd(id: string) {
    return this.cwds.get(id) ?? null
  }
  async liveState(id: string) {
    return this.live.get(id)
  }
  async branchPoint(): Promise<BranchPointResult> {
    return { ok: false, reason: 'unknown', message: 'non utilisé' }
  }
  linkFork() {}
  replaceInForks() {}
  summary() {
    return undefined
  }
  async renameSession() {}
  async setSessionArchived() {}
}

const ENV = {
  PATH: '/usr/bin',
  HOME: '/Users/test',
  CLAUDECODE: '1',
  CLAUDE_CODE_SESSION_ID: 'session-du-terminal',
  CLAUDE_CODE_ENTRYPOINT: 'cli',
  CLAUDE_CODE_OAUTH_TOKEN: 'jeton-de-test',
  CLAUDE_CONFIG_DIR: '/tmp/config-de-test',
}

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

interface Harness {
  sessionId: string
  cwd: string
  record: ReplayRecord
  sessions: FakeSessions
  runner: RunnerService
  states: RunState[]
  last: () => RunState
  waitFor: (check: (s: RunState) => boolean, what?: string) => Promise<RunState>
  send: (text: string, extra?: Partial<SendRequest>) => Promise<void>
}

function setup(
  fixtureName: string,
  options: Partial<RunnerServiceOptions> & { defaults?: ResolvedSettings['effective'] } = {},
): Harness {
  const fixture = loadFixture(fixtureName)
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'wally-runner-')))
  const { query, record } = replay(fixture, cwd)
  const sessions = new FakeSessions()
  const sdk: CatalogSdk = {
    query,
    resolveSettings: (async () =>
      ({
        effective: options.defaults ?? {},
        provenance: {},
        sources: [],
      }) as unknown as ResolvedSettings) as never,
    filterEscalatingDefaultMode: (resolved) => resolved.effective,
  }
  const runner = new RunnerService({
    sessions,
    homeDir: '/Users/test',
    loadSdk: async () => sdk,
    baseEnv: ENV,
    isTrusted: async () => true,
    emitIntervalMs: 0,
    idleCloseMs: 60_000,
    ...options,
  })
  const states: RunState[] = []
  runner.on('runUpdated', (s) => states.push(s))
  cleanups.push(() => {
    runner.closeAll()
    rmSync(cwd, { recursive: true, force: true })
    expect(record.failures).toEqual([])
  })
  const last = () => {
    const s = states.at(-1)
    if (!s) throw new Error('aucun état émis')
    return s
  }
  const waitFor = async (check: (s: RunState) => boolean, what = 'état attendu') => {
    const start = Date.now()
    for (;;) {
      const found = states.find(check)
      if (found) return found
      if (record.failures.length > 0) throw new Error(record.failures.join(' / '))
      if (Date.now() - start > 5000)
        throw new Error(`${what} : jamais vu (dernier : ${JSON.stringify(states.at(-1))})`)
      await new Promise((r) => setTimeout(r, 10))
    }
  }
  const send = (text: string, extra: Partial<SendRequest> = {}) =>
    runner.sendPrompt({ sessionId: fixture.sessionId, text, attachments: [], settings: {}, ...extra })
  return { sessionId: fixture.sessionId, cwd, record, sessions, runner, states, last, waitFor, send }
}

/** Attend un nouvel état (émis après `from`) qui vérifie `check`. */
async function waitAfter(h: Harness, from: number, check: (s: RunState) => boolean, what?: string) {
  return h.waitFor((s) => h.states.indexOf(s) >= from && check(s), what)
}

const texts = (s: RunState) =>
  s.tail.flatMap((m) => m.blocks.flatMap((b) => (b.block.type === 'text' ? [b.block.text] : [])))

const writePrompt = (cwd: string) =>
  `Crée le fichier ${cwd}/a.txt contenant exactement OK, avec l'outil Write. Ne fais rien d'autre.`

const conversation = (sessionId: string, cwd: string, items: Conversation['items']): Conversation => ({
  sessionId,
  cwd,
  items,
  agents: {},
  startsAtCompaction: false,
})

describe('apiErrorText', () => {
  it('non connecté : dit quoi faire, sans renvoyer à un /login absent de Wally', () => {
    const text = apiErrorText('authentication_failed', 'Not logged in · Please run /login', false)
    expect(text).toContain('claude auth login')
    expect(text).not.toContain('/login')
    expect(apiErrorText('authentication_failed', 'Login expired', false)).toContain('(Login expired)')
    expect(apiErrorText('authentication_failed', '', true)).toContain('CLAUDE_CODE_OAUTH_TOKEN')
  })

  it('autres erreurs : texte français et détail, même pour un code inconnu', () => {
    expect(apiErrorText('rate_limit', 'x', false)).toBe('Limite d’usage atteinte. (x)')
    expect(apiErrorText('nouveau', '', false)).toBe('Erreur de l’API de Claude.')
  })
})

describe('RunnerService — nouvelle session et streaming', () => {
  it('dossier non approuvé : réglages utilisateur seuls, sans hooks ni MCP du projet', async () => {
    const h = setup('nouvelle', { isTrusted: async () => false })
    await h.send('Réfléchis brièvement : combien font 17 × 23 ? Réponds avec le nombre seul.', {
      newSession: true,
      cwd: h.cwd,
      settings: { model: 'haiku' },
    })
    expect(h.record.options[0]).toMatchObject({
      settingSources: ['user'],
      settings: { disableAllHooks: true },
      strictMcpConfig: true,
    })
  })

  it('nouvelle session : refusée dans un dossier que le sélecteur n’a pas rendu', async () => {
    const h = setup('nouvelle', { canStartIn: async () => false })
    await expect(
      h.send('bonjour', { newSession: true, cwd: h.cwd, settings: { model: 'haiku' } }),
    ).rejects.toThrow('sélecteur')
  })

  it('la confiance change : le run au repos est fermé et repart avec les réglages du projet', async () => {
    let trusted = false
    const h = setup('reprise', { isTrusted: async () => trusted })
    h.sessions.cwds.set(h.sessionId, h.cwd)
    await h.send('Premier message.')
    await h.waitFor((s) => s.phase === 'idle', 'repos')
    expect(h.record.options[0]?.settingSources).toEqual(['user'])
    trusted = true
    await h.runner.folderTrustChanged()
    expect(h.record.calls.map((c) => c.name)).toContain('close')
    await h.send('Second message.')
    expect(h.record.options).toHaveLength(2)
    expect(h.record.options[1]?.settingSources).toEqual(['user', 'project', 'local'])
    expect(h.record.options[1]?.strictMcpConfig).toBeUndefined()
  })

  it('Claude Code vient d’être connecté : le run au repos est fermé, le suivant repart de zéro', async () => {
    const h = setup('reprise')
    h.sessions.cwds.set(h.sessionId, h.cwd)
    await h.send('Premier message.')
    await h.waitFor((s) => s.phase === 'idle', 'repos')
    h.runner.credentialsChanged()
    expect(h.record.calls.map((c) => c.name)).toContain('close')
    await h.send('Second message.')
    expect(h.record.options).toHaveLength(2)
  })

  it('CLI introuvable : refus clair, sans rien lancer ; installé ensuite, l’envoi passe', async () => {
    let found: string | null = null
    const h = setup('reprise', { locateCli: async () => found })
    h.sessions.cwds.set(h.sessionId, h.cwd)
    await expect(h.send('Premier message.')).rejects.toThrow('introuvable')
    expect(h.record.options).toHaveLength(0)
    found = '/x/claude'
    await h.send('Premier message.')
    expect(h.record.options).toHaveLength(1)
  })

  it('sans isTrusted : aucun dossier n’est approuvé', async () => {
    const h = setup('nouvelle', { isTrusted: undefined })
    await h.send('Réfléchis brièvement : combien font 17 × 23 ? Réponds avec le nombre seul.', {
      newSession: true,
      cwd: h.cwd,
      settings: { model: 'haiku' },
    })
    expect(h.record.options[0]?.settingSources).toEqual(['user'])
  })

  it('démarre avec le sessionId imposé et les options du terminal, sans allowedTools', async () => {
    const h = setup('nouvelle')
    await h.send('Réfléchis brièvement : combien font 17 × 23 ? Réponds avec le nombre seul.', {
      newSession: true,
      cwd: h.cwd,
      settings: { model: 'haiku' },
    })
    const options = h.record.options[0]
    expect(options).toMatchObject({
      cwd: h.cwd,
      sessionId: h.sessionId,
      model: 'haiku',
      permissionMode: 'default',
      settingSources: ['user', 'project', 'local'],
      thinking: { type: 'adaptive', display: 'summarized' },
      includePartialMessages: true,
      forwardSubagentText: true,
      perTaskStopAffordance: true,
    })
    expect(options?.resume).toBeUndefined()
    expect(options?.allowedTools).toBeUndefined()
    expect(typeof options?.canUseTool).toBe('function')
    // Environnement : sans les variables CLAUDE* héritées, sauf le jeton et le dossier de config.
    expect(options?.env).toEqual({
      PATH: '/usr/bin',
      HOME: '/Users/test',
      CLAUDE_CODE_OAUTH_TOKEN: 'jeton-de-test',
      CLAUDE_CONFIG_DIR: '/tmp/config-de-test',
      CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
    })
    // Tout de suite : le prompt parti, avec le uuid que portera l'entrée du JSONL.
    const first = h.states[0]
    const uuid = first?.pendingPrompt?.uuid
    expect(first).toMatchObject({ phase: 'starting', sessionId: h.sessionId, cwd: h.cwd })
    expect(first?.pendingPrompt?.text).toBe(
      'Réfléchis brièvement : combien font 17 × 23 ? Réponds avec le nombre seul.',
    )
    await h.waitFor((s) => s.phase === 'idle', 'fin du tour')
    expect(h.record.sent[0]?.uuid).toBe(uuid)
    expect(h.record.sent[0]?.message.content).toBe(first?.pendingPrompt?.text)
  })

  it('stream → tail : réflexion puis texte partiels, activité, jetons, contexte et limites', async () => {
    const h = setup('nouvelle')
    await h.send('Réfléchis brièvement : combien font 17 × 23 ? Réponds avec le nombre seul.', {
      newSession: true,
      cwd: h.cwd,
    })
    await h.waitFor((s) => s.phase === 'running', 'running après init')
    const partial = await h.waitFor(
      (s) => s.tail[0]?.complete === false && s.tail[0].blocks[0]?.block.type === 'thinking',
      'réflexion partielle',
    )
    expect(partial.activity).toEqual({ kind: 'thinking' })
    expect(partial.turnStartedAt).toBeTypeOf('number')
    expect(partial.outputTokens).toBeGreaterThan(0)
    await h.waitFor((s) => s.activity?.kind === 'writing', 'écriture')
    const done = await h.waitFor(
      (s) => s.phase === 'idle' && s.context !== undefined,
      'contexte après le tour',
    )
    expect(done.tail).toHaveLength(1)
    const message = done.tail[0]
    expect(message?.complete).toBe(true)
    expect(message?.messageId).toMatch(/^msg_/)
    // Les deux blocs, à leur index dans le message API (le CLI écrit un bloc par ligne du JSONL).
    expect(message?.blocks.map((b) => [b.index, b.block.type])).toEqual([
      [0, 'thinking'],
      [1, 'text'],
    ])
    expect(texts(done)).toEqual(['391'])
    expect(done.activity).toBeUndefined()
    expect(done.turnStartedAt).toBeUndefined()
    expect(done.context).toEqual({ usedTokens: 17176, windowTokens: 1_000_000, percent: 2 })
    expect(done.rateLimits).toEqual([{ window: 'seven_day', percent: 6, resetsAt: 1796695200_000 }])
    expect(done.error).toBeUndefined()
  })

  it('élague pendingPrompt par uuid et un message quand tous ses blocs sont écrits', async () => {
    const h = setup('nouvelle')
    await h.send('Réfléchis brièvement : combien font 17 × 23 ? Réponds avec le nombre seul.', {
      newSession: true,
      cwd: h.cwd,
    })
    const done = await h.waitFor((s) => s.phase === 'idle', 'fin du tour')
    const uuid = done.pendingPrompt?.uuid as string
    const messageId = done.tail[0]?.messageId as string
    const prompt = { kind: 'prompt' as const, id: uuid, text: 'x', images: [] }
    const turn = (written: number) => ({
      kind: 'turn' as const,
      id: 't',
      blocks: [],
      writtenBlocks: { [messageId]: written },
    })

    // Une autre session relue : rien ne change.
    h.sessions.emit('conversationRead', conversation(randomUUID(), h.cwd, [prompt, turn(2)]))
    expect(h.last().pendingPrompt?.uuid).toBe(uuid)
    // Le prompt et le premier bloc seulement : le message reste (la fenêtre masque le bloc écrit).
    h.sessions.emit('conversationRead', conversation(h.sessionId, h.cwd, [prompt, turn(1)]))
    expect(h.last().pendingPrompt).toBeUndefined()
    expect(h.last().tail).toHaveLength(1)
    // Tous les blocs écrits : le message part.
    h.sessions.emit('conversationRead', conversation(h.sessionId, h.cwd, [prompt, turn(2)]))
    expect(h.last().tail).toEqual([])
  })

  it('limite les envois pendant le streaming (≈ un toutes les 50 ms)', async () => {
    const h = setup('nouvelle', { emitIntervalMs: 50 })
    await h.send('Réfléchis brièvement : combien font 17 × 23 ? Réponds avec le nombre seul.', {
      newSession: true,
      cwd: h.cwd,
    })
    const done = await h.waitFor((s) => s.phase === 'idle' && s.context !== undefined, 'fin du tour')
    expect(texts(done)).toEqual(['391'])
    // La séquence a 20 stream events et 10 messages thinking_tokens : la plupart sont regroupés.
    expect(h.states.length).toBeLessThan(12)
  })
})

describe('RunnerService — file d’attente', () => {
  it('un envoi pendant un tour attend la fin du tour ; on peut le retirer', async () => {
    const h = setup('nouvelle')
    const second = 'Quel mot suit MOT-SECRET dans @/tmp/wally-projet/note.txt ? Réponds avec le mot seul.'
    await h.send('Réfléchis brièvement : combien font 17 × 23 ? Réponds avec le nombre seul.', {
      newSession: true,
      cwd: h.cwd,
    })
    await h.send(second)
    await h.send('Un troisième message, retiré avant de partir.')
    expect(h.last().queue.map((q) => q.text)).toEqual([
      second,
      'Un troisième message, retiré avant de partir.',
    ])
    await h.runner.removeQueued(h.sessionId, h.last().queue[1]?.id as string)
    expect(h.last().queue.map((q) => q.text)).toEqual([second])
    expect(h.record.sent).toHaveLength(1)

    // Fin du premier tour : le message en attente part tout seul.
    const next = await h.waitFor((s) => s.pendingPrompt?.text === second, 'second prompt parti')
    expect(next.queue).toEqual([])
    expect(next.phase).not.toBe('idle')
    const done = await h.waitFor((s) => s.phase === 'idle' && texts(s).includes('GIRAFE'), 'second tour')
    expect(done.tail.map((m) => m.messageId)).toHaveLength(1) // le tour d'avant est effacé
    expect(h.record.sent).toHaveLength(2)
    expect(h.record.sent[1]?.uuid).toBe(done.pendingPrompt?.uuid)
  })
})

describe('RunnerService — reprise et verrou', () => {
  it('reprend avec `resume` et le cwd DE LA SESSION, image jointe en bloc base64', async () => {
    const h = setup('reprise')
    h.sessions.cwds.set(h.sessionId, h.cwd)
    await h.send('De quelle couleur est cette image ? Et quel était le mot secret ? Réponds en deux mots.', {
      cwd: '/un/autre/dossier', // celui de la fenêtre : ignoré pour une reprise
      attachments: [{ kind: 'image', name: 'rouge.png', mediaType: 'image/png', data: 'iVBORw0KGgo=' }],
    })
    const options = h.record.options[0]
    expect(options).toMatchObject({ resume: h.sessionId, cwd: h.cwd, permissionMode: 'default' })
    expect(options?.sessionId).toBeUndefined()
    const first = h.states[0]
    expect(first?.pendingPrompt?.images).toEqual([
      { mediaType: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
    ])
    const done = await h.waitFor((s) => s.phase === 'idle', 'fin du tour')
    expect(h.record.sent[0]?.message.content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
      {
        type: 'text',
        text: 'De quelle couleur est cette image ? Et quel était le mot secret ? Réponds en deux mots.',
      },
    ])
    expect(texts(done)).toEqual(['Rouge GIRAFE'])
  })

  it('refuse une session tenue par le terminal ou un autre programme, sans lancer de CLI', async () => {
    const h = setup('reprise')
    h.sessions.cwds.set(h.sessionId, h.cwd)
    h.sessions.live.set(h.sessionId, { holder: 'terminal', status: 'idle', pid: 4242 })
    await expect(h.send('Bonjour')).rejects.toThrow(/en cours dans le terminal/)
    h.sessions.live.set(h.sessionId, { holder: 'other', status: 'busy', pid: 4242 })
    await expect(h.send('Bonjour')).rejects.toThrow(/en cours dans un autre programme/)
    expect(h.record.options).toHaveLength(0)
    expect(h.runner.getRuns()).toEqual([])
    // Tenue par Wally elle-même (un processus qui finit de s'arrêter) : autorisé.
    h.sessions.live.set(h.sessionId, { holder: 'wally', status: 'idle', pid: 4242 })
    await h.send('De quelle couleur est cette image ? Et quel était le mot secret ? Réponds en deux mots.')
    expect(h.record.options).toHaveLength(1)
  })

  it('mode shell : refusé sur une session tenue par le terminal, ou vide, sans rien lancer', async () => {
    const ran: string[] = []
    const h = setup('reprise', {
      shell: async (command) => {
        ran.push(command)
        return { stdout: '', stderr: '', code: 0, aborted: false, timedOut: false }
      },
    })
    h.sessions.cwds.set(h.sessionId, h.cwd)
    h.sessions.live.set(h.sessionId, { holder: 'terminal', status: 'idle', pid: 4242 })
    await expect(h.send('ls', { shell: true })).rejects.toThrow(/en cours dans le terminal/)
    await expect(h.send('   ', { shell: true })).rejects.toThrow(/vide/)
    await expect(h.send('ls', { shell: true, steer: true })).rejects.toThrow(/Le mode shell/)
    expect(ran).toEqual([])
    expect(h.record.options).toHaveLength(0)
  })

  it('refuse un envoi vide, une session inconnue ou un dossier disparu', async () => {
    const h = setup('reprise')
    await expect(h.send('   ')).rejects.toThrow(/vide/)
    await expect(h.send('Bonjour')).rejects.toThrow(/n’existe plus/)
    await expect(h.send('Bonjour', { newSession: true })).rejects.toThrow(/Choisis le dossier/)
    await expect(h.send('Bonjour', { newSession: true, cwd: join(h.cwd, 'absent') })).rejects.toThrow(
      /Ce dossier n’existe pas/,
    )
    h.sessions.cwds.set(h.sessionId, join(h.cwd, 'parti'))
    await expect(h.send('Bonjour')).rejects.toThrow(/Le dossier de cette session n’existe plus/)
    expect(h.record.options).toHaveLength(0)
  })
})

describe('RunnerService — demandes de Claude', () => {
  it('permission : titre français, « Toujours » d’après les suggestions, réponse Autoriser', async () => {
    const h = setup('permission')
    await h.send(writePrompt(h.cwd), { newSession: true, cwd: h.cwd })
    const waiting = await h.waitFor((s) => s.requests.length > 0, 'demande')
    expect(waiting.phase).toBe('waiting')
    expect(waiting.activity).toEqual({ kind: 'tool', toolName: 'Write' })
    expect(waiting.requests).toEqual([
      {
        id: expect.stringMatching(/^toolu_/),
        createdAt: expect.any(Number),
        kind: 'permission',
        toolName: 'Write',
        title: 'Claude veut créer a.txt',
        description: 'a.txt',
        input: { file_path: `${h.cwd}/a.txt`, content: 'OK' },
        canAlwaysAllow: true,
        alwaysLabel: 'les modifications de fichiers pour cette session',
        defaultToNo: false,
      },
    ])
    await h.runner.answerRequest(h.sessionId, waiting.requests[0]?.id as string, {
      kind: 'permission',
      decision: 'allow',
    })
    expect(h.last().requests).toEqual([])
    expect(h.last().phase).toBe('running')
    await h.waitFor((s) => s.phase === 'idle', 'fin du tour')
    expect(h.record.answers.map((a) => a.result)).toEqual([{ behavior: 'allow' }])
    await expect(
      h.runner.answerRequest(h.sessionId, waiting.requests[0]?.id as string, {
        kind: 'permission',
        decision: 'allow',
      }),
    ).rejects.toThrow(/plus en attente/)
  })

  it('permission « Toujours » : les suggestions telles quelles, le mode suit', async () => {
    const h = setup('permission')
    await h.send(writePrompt(h.cwd), { newSession: true, cwd: h.cwd })
    const waiting = await h.waitFor((s) => s.requests.length > 0, 'demande')
    await h.runner.answerRequest(h.sessionId, waiting.requests[0]?.id as string, {
      kind: 'permission',
      decision: 'allow-always',
    })
    expect(h.last().settings.mode).toBe('acceptEdits')
    await h.waitFor((s) => s.phase === 'idle', 'fin du tour')
    expect(h.record.answers[0]?.result).toEqual({
      behavior: 'allow',
      updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    })
  })

  it('refus avec consigne (le tour continue), puis Stop pendant une permission', async () => {
    const h = setup('refus')
    await h.send(`Crée le fichier ${h.cwd}/b.txt contenant B, avec l'outil Write.`, {
      newSession: true,
      cwd: h.cwd,
    })
    const first = await h.waitFor((s) => s.requests.length > 0, 'première demande')
    await h.runner.answerRequest(h.sessionId, first.requests[0]?.id as string, {
      kind: 'permission',
      decision: 'deny',
      message: 'Ne crée pas ce fichier, réponds juste NON.',
    })
    const refused = await h.waitFor((s) => s.phase === 'idle', 'fin du premier tour')
    expect(texts(refused)).toEqual(['NON'])
    const deny = h.record.answers[0]?.result
    expect(deny).toEqual({
      behavior: 'deny',
      message:
        "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\nNe crée pas ce fichier, réponds juste NON.",
    })

    // Stop pendant la deuxième demande : elle disparaît, le tour finit sans erreur.
    const from = h.states.length
    await h.send(`Crée le fichier ${h.cwd}/c.txt contenant C, avec l'outil Write.`)
    const second = await waitAfter(h, from, (s) => s.requests.length > 0, 'deuxième demande')
    await h.runner.stopRun(h.sessionId)
    expect(h.record.calls.map((c) => c.name)).toContain('interrupt')
    const stopped = await waitAfter(h, from, (s) => s.phase === 'idle', 'fin après Stop')
    expect(stopped.requests).toEqual([])
    expect(stopped.error).toBeUndefined()
    expect(second.requests[0]?.id).not.toBe(first.requests[0]?.id)
    expect(h.record.answers).toHaveLength(1) // la demande annulée n'a jamais reçu de réponse attendue
  })

  it('question AskUserQuestion : réponses dans updatedInput, puis annulation', async () => {
    const h = setup('question')
    await h.send(
      "Utilise l'outil AskUserQuestion pour me demander ma couleur préférée, avec les options Rouge et Bleu. Ensuite réponds avec la couleur choisie, seule.",
      { newSession: true, cwd: h.cwd },
    )
    const asked = await h.waitFor((s) => s.requests.length > 0, 'question')
    const request = asked.requests[0]
    expect(request).toMatchObject({
      kind: 'question',
      questions: [
        {
          question: 'Quelle est ta couleur préférée ?',
          header: 'Couleur',
          multiSelect: false,
          options: [
            { label: 'Rouge', description: 'La couleur rouge' },
            { label: 'Bleu', description: 'La couleur bleue' },
          ],
        },
      ],
    })
    await h.runner.answerRequest(h.sessionId, request?.id as string, {
      kind: 'question',
      answers: { 'Quelle est ta couleur préférée ?': 'Bleu' },
    })
    const answered = await h.waitFor((s) => s.phase === 'idle', 'fin du premier tour')
    expect(texts(answered)).toEqual(['Bleu'])
    expect(h.record.answers[0]?.result).toMatchObject({
      behavior: 'allow',
      updatedInput: {
        answers: { 'Quelle est ta couleur préférée ?': 'Bleu' },
        questions: [{ header: 'Couleur' }],
      },
    })

    const from = h.states.length
    await h.send(
      "Utilise l'outil AskUserQuestion pour me demander ma saison préférée (Été ou Hiver), puis réponds avec la saison choisie.",
    )
    const second = await waitAfter(h, from, (s) => s.requests.length > 0, 'deuxième question')
    // Une réponse qui ne va pas avec la demande : erreur, et la demande ne reste pas en suspens
    // (refus sec, comme l'annulation : c'est ce que la séquence enregistrée attend).
    await expect(
      h.runner.answerRequest(h.sessionId, second.requests[0]?.id as string, {
        kind: 'plan',
        decision: 'approve',
      }),
    ).rejects.toThrow(/ne correspond pas/)
    expect(h.last().requests).toEqual([])
    const cancelled = await waitAfter(h, from, (s) => s.phase === 'idle', 'fin après annulation')
    expect(cancelled.error).toBeUndefined()
    expect(h.record.answers[1]?.result).toMatchObject({ behavior: 'deny', interrupt: true })
  })

  it('plan : continuer à planifier avec une consigne, puis approuver en acceptEdits', async () => {
    const h = setup('plan')
    await h.send(
      `Prépare un plan très court pour créer le fichier ${h.cwd}/plan.txt contenant PLAN. Présente-le avec ExitPlanMode sans explorer le projet, puis exécute-le une fois approuvé.`,
      { newSession: true, cwd: h.cwd, settings: { mode: 'plan' } },
    )
    expect(h.record.options[0]?.permissionMode).toBe('plan')
    const first = await h.waitFor((s) => s.requests.length > 0, 'premier plan')
    expect(first.settings.mode).toBe('plan')
    expect(first.requests[0]).toMatchObject({
      kind: 'plan',
      plan: expect.stringContaining('# Plan'),
      planFilePath: expect.stringMatching(/\/plans\/.+\.md$/),
    })
    await h.runner.answerRequest(h.sessionId, first.requests[0]?.id as string, {
      kind: 'plan',
      decision: 'keep-planning',
      feedback: 'Ajoute une étape : vérifier que le fichier existe.',
    })
    const from = h.states.length
    const second = await waitAfter(h, from, (s) => s.requests.length > 0, 'deuxième plan')
    expect(second.requests[0]?.kind === 'plan' && second.requests[0].plan).toContain(
      'Vérifier que le fichier existe',
    )
    await h.runner.answerRequest(h.sessionId, second.requests[0]?.id as string, {
      kind: 'plan',
      decision: 'approve-edits',
    })
    expect(h.last().settings.mode).toBe('acceptEdits')
    const done = await waitAfter(h, from, (s) => s.phase === 'idle', 'fin du tour')
    expect(done.settings.mode).toBe('acceptEdits')
    expect(h.states.some((s) => s.activity?.kind === 'tool' && s.activity.toolName === 'Write')).toBe(true)
    expect(h.record.answers.map((a) => a.result)).toEqual([
      {
        behavior: 'deny',
        message: expect.stringMatching(
          /the user said:\nAjoute une étape : vérifier que le fichier existe\.$/,
        ),
      },
      {
        behavior: 'allow',
        updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
      },
    ])
  })
})

describe('RunnerService — réglages, catalogue, fermeture', () => {
  it('change modèle, effort et mode du processus vivant', async () => {
    const h = setup('nouvelle')
    await h.send('Réfléchis brièvement : combien font 17 × 23 ? Réponds avec le nombre seul.', {
      newSession: true,
      cwd: h.cwd,
    })
    await h.waitFor((s) => s.phase === 'idle', 'fin du tour')
    await h.runner.updateRunSettings(h.sessionId, { model: 'sonnet', effort: 'low', mode: 'acceptEdits' })
    const calls = h.record.calls.filter((c) =>
      ['setModel', 'applyFlagSettings', 'setPermissionMode'].includes(c.name),
    )
    expect(calls).toEqual([
      { name: 'setModel', args: ['sonnet'] },
      { name: 'applyFlagSettings', args: [{ effortLevel: 'low' }] },
      { name: 'setPermissionMode', args: ['acceptEdits'] },
    ])
    expect(h.last().settings).toEqual({ model: 'sonnet', effort: 'low', mode: 'acceptEdits' })
    // Sans run : rien à faire, pas d'erreur.
    await h.runner.updateRunSettings(randomUUID(), { model: 'opus' })
  })

  it('catalogue : dossier non approuvé, la sonde ne lit que les réglages utilisateur', async () => {
    const h = setup('sonde', { isTrusted: async () => false })
    await h.runner.getComposerCatalog(h.cwd)
    expect(h.record.options[0]).toMatchObject({
      settingSources: ['user'],
      settings: { disableAllHooks: true },
      strictMcpConfig: true,
    })
  })

  it('catalogue : la sonde (sans hooks ni MCP), mise en cache, et les défauts des settings', async () => {
    const h = setup('sonde', {
      defaults: { model: 'opus', effortLevel: 'high', permissions: { defaultMode: 'plan' } },
    })
    const catalog = await h.runner.getComposerCatalog(h.cwd)
    expect(h.record.options[0]).toMatchObject({
      cwd: h.cwd,
      settings: { disableAllHooks: true },
      strictMcpConfig: true,
      persistSession: false,
    })
    expect(h.record.options[0]?.sessionId).toBeUndefined()
    expect(h.record.calls.map((c) => c.name)).toEqual(['initializationResult', 'close'])
    expect(catalog.models.find((m) => m.value === 'haiku')).toEqual({
      value: 'haiku',
      label: 'Haiku',
      description: expect.any(String),
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    })
    expect(catalog.commands.map((c) => c.name)).toContain('compact')
    expect(catalog.defaults).toEqual({ model: 'opus', effort: 'high', mode: 'plan' })
    await h.runner.getComposerCatalog(h.cwd)
    expect(h.record.options).toHaveLength(1)
  })

  it('catalogue d’un dossier où un run vit : son initialisation, pas de sonde', async () => {
    const h = setup('nouvelle')
    await h.send('Réfléchis brièvement : combien font 17 × 23 ? Réponds avec le nombre seul.', {
      newSession: true,
      cwd: h.cwd,
    })
    const catalog = await h.runner.getComposerCatalog(h.cwd)
    expect(h.record.options).toHaveLength(1)
    expect(catalog.models.map((m) => m.value)).toContain('haiku')
    expect(catalog.defaults).toEqual({})
  })

  it('au repos, rend la session au terminal qui la reprend', async () => {
    const h = setup('reprise')
    h.sessions.cwds.set(h.sessionId, h.cwd)
    await h.send('De quelle couleur est cette image ? Et quel était le mot secret ? Réponds en deux mots.')
    await h.waitFor((s) => s.phase === 'idle', 'repos')
    const summary = { id: h.sessionId, live: { holder: 'terminal', status: 'busy', pid: 1 } }
    h.sessions.emit('sessionsUpdated', { upserted: [summary as SessionSummary], removed: [] })
    await h.waitFor((s) => s.phase === 'closed', 'fermeture')
    expect(h.runner.getRuns()).toEqual([])
  })

  it('un envoi après une écriture venue d’ailleurs relance un processus qui reprend tout', async () => {
    const h = setup('reprise')
    h.sessions.cwds.set(h.sessionId, h.cwd)
    const prompt = 'De quelle couleur est cette image ? Et quel était le mot secret ? Réponds en deux mots.'
    await h.send(prompt)
    await h.waitFor((s) => s.phase === 'idle', 'repos')
    expect(h.record.options).toHaveLength(1)

    h.sessions.lastUuids.set(h.sessionId, randomUUID()) // un tour joué au terminal entre-temps
    await h.send(prompt)
    expect(h.record.calls.map((c) => c.name)).toContain('close')
    expect(h.record.options).toHaveLength(2)
    expect(h.record.options[1]).toMatchObject({ resume: h.sessionId, cwd: h.cwd })
  })

  it('se ferme après une inactivité complète : dernier état `closed`, puis oubli', async () => {
    const h = setup('reprise', { idleCloseMs: 30 })
    h.sessions.cwds.set(h.sessionId, h.cwd)
    await h.send('De quelle couleur est cette image ? Et quel était le mot secret ? Réponds en deux mots.')
    const closed = await h.waitFor((s) => s.phase === 'closed', 'fermeture')
    expect(closed.error).toBeUndefined()
    expect(h.record.calls.map((c) => c.name)).toContain('close')
    expect(h.runner.getRuns()).toEqual([])
    expect(h.states.at(-1)?.phase).toBe('closed')
  })

  it('la file d’attente survit à la fermeture : elle reste dans l’état `closed`', async () => {
    const h = setup('permission')
    await h.send(writePrompt(h.cwd), { newSession: true, cwd: h.cwd })
    await h.waitFor((s) => s.requests.length > 0, 'demande')
    await h.send('Message en attente, à ne pas perdre.')
    expect(h.last().queue.map((q) => q.text)).toEqual(['Message en attente, à ne pas perdre.'])
    h.runner.closeAll()
    const closed = await h.waitFor((s) => s.phase === 'closed', 'fermeture')
    expect(closed.queue.map((q) => q.text)).toEqual(['Message en attente, à ne pas perdre.'])
  })

  it('en quittant, closeAll ferme les runs, demandes en attente comprises', async () => {
    const h = setup('permission')
    await h.send(writePrompt(h.cwd), { newSession: true, cwd: h.cwd })
    await h.waitFor((s) => s.requests.length > 0, 'demande')
    expect(h.runner.getRuns().map((r) => r.phase)).toEqual(['waiting'])
    h.runner.closeAll()
    const closed = await h.waitFor((s) => s.phase === 'closed', 'fermeture')
    expect(closed.requests).toEqual([])
    expect(h.runner.getRuns()).toEqual([])
    await expect(
      h.runner.answerRequest(h.sessionId, 'toolu_x', { kind: 'permission', decision: 'allow' }),
    ).rejects.toThrow(/plus pilotée/)
  })
})

describe('RunnerService — tâches (agents et Bash)', () => {
  const gammaDone = (s: RunState) =>
    s.tasks.some((t) => t.kind === 'agent' && t.background && t.status === 'done')
  const byDescription = (s: RunState, text: string) => s.tasks.find((t) => t.description.includes(text))

  /** Autorise la prochaine demande de permission. */
  async function allowNext(h: Harness, from: number) {
    const s = await waitAfter(h, from, (x) => x.requests.length > 0, 'demande de permission')
    await h.runner.answerRequest(h.sessionId, s.requests[0]?.id as string, {
      kind: 'permission',
      decision: 'allow',
    })
  }

  it('agents.json : kinds, toolUseId, parent, agent de fond, toutes terminées', async () => {
    const h = setup('agents')
    await h.send('Lance les agents', { newSession: true, cwd: h.cwd })
    await h.waitFor((s) => gammaDone(s) && s.phase === 'idle', 'fin des agents')
    expect(h.states.every((s) => Array.isArray(s.tasks))).toBe(true)

    // L'état le plus complet vu : les quatre agents.
    const full = h.states.find((s) => s.tasks.length === 4)
    expect(full).toBeDefined()
    const alpha = byDescription(full as RunState, 'alpha')
    const beta = byDescription(full as RunState, 'beta relay')
    const beta2 = byDescription(full as RunState, 'echo beta')
    const gamma = byDescription(full as RunState, 'gamma')
    expect(alpha).toMatchObject({
      id: 'a51f18cfe8440b317',
      kind: 'agent',
      toolUseId: 'toolu_01HkULrWjN4NC7scvLNnG5iW',
      background: false,
    })
    expect(beta?.id).toBe('a7623d4c07b8fe871')
    expect(beta2).toMatchObject({ id: 'a42a8818166527e37', parentTaskId: 'a7623d4c07b8fe871' })
    expect(gamma).toMatchObject({ id: 'a0824946e0ddc87c3', background: true, agentType: 'general-purpose' })
    // Le fond n'apparaît qu'avec gamma : A, B, B2 sont au premier plan.
    expect(h.states.some((s) => s.tasks.some((t) => t.background && t.status === 'running'))).toBe(true)
    expect(h.states.some((s) => s.tasks.filter((t) => t.background).length > 1)).toBe(false)

    const end = await h.waitFor(
      (s) => s.tasks.length === 4 && s.tasks.every((t) => t.status === 'done'),
      'tout terminé',
    )
    expect(end.tasks.every((t) => t.endedAt !== undefined && t.usage?.tokens !== undefined)).toBe(true)
    expect(h.record.calls.map((c) => c.name)).not.toContain('stopTask')
  })

  it('arret.json : stopTask d’un agent de fond → stopped', async () => {
    const h = setup('arret')
    await h.send('Premier tour', { newSession: true, cwd: h.cwd })
    await allowNext(h, 0)
    await allowNext(h, h.states.length)
    await h.waitFor(
      (s) => s.tasks.length === 2 && s.tasks.every((t) => t.status === 'running'),
      'bash + agent en cours',
    )
    await h.runner.stopRun(h.sessionId)
    await h.runner.stopTask(h.sessionId, 'b7sl7ws3z')
    await h.waitFor((s) => s.phase === 'idle' && s.tasks.every((t) => t.status === 'stopped'), 'tout arrêté')
    const calls = h.record.calls.map((c) => [c.name, ...c.args])
    expect(calls.filter((c) => c[0] === 'interrupt' || c[0] === 'stopTask')).toEqual([
      ['interrupt'],
      ['stopTask', 'b7sl7ws3z'],
    ])
    const bash = h.last().tasks.find((t) => t.id === 'b7sl7ws3z')
    const agent = h.last().tasks.find((t) => t.id === 'a622fccf5e8a69688')
    expect([bash?.kind, agent?.kind, agent?.background]).toEqual(['bash', 'agent', false])

    // Tâche finie : stopTask sans effet (aucun appel au SDK).
    await h.runner.stopTask(h.sessionId, 'b7sl7ws3z')
    expect(h.record.calls.filter((c) => c.name === 'stopTask')).toHaveLength(1)

    // Deuxième tour : un agent de fond, arrêté à la demande.
    const from = h.states.length
    await h.send('Deuxième tour')
    await allowNext(h, from)
    const fond = await waitAfter(
      h,
      from,
      (s) => s.tasks.some((t) => t.id === 'acf05f03b02a9a3f4' && t.status === 'running'),
      'agent de fond',
    )
    expect(fond.tasks.find((t) => t.id === 'acf05f03b02a9a3f4')).toMatchObject({
      kind: 'agent',
      background: true,
    })
    await h.runner.stopTask(h.sessionId, 'acf05f03b02a9a3f4')
    const stopped = await waitAfter(
      h,
      from,
      (s) => s.tasks.find((t) => t.id === 'acf05f03b02a9a3f4')?.status === 'stopped',
      'agent de fond arrêté',
    )
    expect(stopped.tasks.find((t) => t.id === 'acf05f03b02a9a3f4')?.endedAt).toBeDefined()
    expect(h.record.calls.filter((c) => c.name === 'stopTask').at(-1)?.args).toEqual(['acf05f03b02a9a3f4'])

    // Troisième tour : close() avec un agent de fond en cours → stopped dans le dernier état, rien après.
    const from3 = h.states.length
    await h.send('Troisième tour')
    await allowNext(h, from3)
    await waitAfter(
      h,
      from3,
      (s) => s.tasks.some((t) => t.id === 'aecd84ea8906ff26a' && t.status === 'running'),
      'dernier agent de fond',
    )
    h.runner.closeAll()
    const closed = await waitAfter(h, from3, (s) => s.phase === 'closed', 'fermeture')
    expect(closed.tasks.find((t) => t.id === 'aecd84ea8906ff26a')?.status).toBe('stopped')
    expect(closed.tasks.every((t) => t.status !== 'running')).toBe(true)
    const count = h.states.length
    await new Promise((r) => setTimeout(r, 100))
    expect(h.states).toHaveLength(count)
    expect(h.states.at(-1)).toBe(closed)
  })

  it('stopAllTasks : interrupt, puis stopTask sur chaque tâche en cours', async () => {
    const h = setup('arret')
    await h.send('Premier tour', { newSession: true, cwd: h.cwd })
    await allowNext(h, 0)
    await allowNext(h, h.states.length)
    await h.waitFor(
      (s) => s.tasks.length === 2 && s.tasks.every((t) => t.status === 'running'),
      'bash + agent en cours',
    )
    await h.runner.stopAllTasks(h.sessionId)
    const calls = h.record.calls
      .map((c) => [c.name, ...c.args])
      .filter((c) => c[0] === 'interrupt' || c[0] === 'stopTask')
    expect(calls).toEqual([['interrupt'], ['stopTask', 'b7sl7ws3z'], ['stopTask', 'a622fccf5e8a69688']])
  })

  it('stopTask et stopAllTasks sans run : sans effet', async () => {
    const h = setup('arret')
    await h.runner.stopTask(randomUUID(), 'x')
    await h.runner.stopAllTasks(randomUUID())
    expect(h.record.calls).toEqual([])
  })
})
