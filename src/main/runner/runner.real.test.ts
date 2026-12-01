/**
 * Test d'intégration RÉEL : le vrai CLI, le vrai modèle (haiku), quatre tours en tout. Sauté sauf si
 * `WALLY_E2E_REAL=1` (quota de Noah, LESSONS). Rien n'est écrit dans `~/.claude` : dossier de
 * configuration et projet temporaires (chemins réels, LESSONS). Le jeton vient de l'environnement :
 *
 *   WALLY_E2E_REAL=1 spikes/clean-env.sh npx vitest run src/main/runner/runner.real.test.ts
 *
 * Couvre : nouvelle session (stream reçu, JSONL écrit, `pendingPrompt` puis `tail` élagués), une
 * permission (Write d'un fichier du projet) acceptée, la fermeture puis la reprise (nouveau
 * processus, même session), un Stop en plein streaming, et la sonde du catalogue.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunState } from '@shared/runner'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadSdk } from '../sessions/sdk'
import { SessionService } from '../sessions/service'
import { RunnerService } from './service'

const REAL = process.env.WALLY_E2E_REAL === '1'
const CLI = join(homedir(), '.local/bin/claude')

// Chaque test attend de vrais tours du modèle : bien plus que les 15 s par défaut.
describe.skipIf(!REAL)('RunnerService avec le vrai Claude (haiku)', { timeout: 180_000 }, () => {
  let configDir: string
  let project: string
  let sessions: SessionService
  let runner: RunnerService
  const states: RunState[] = []
  const sessionId = randomUUID()
  const homeFile = join(homedir(), 'wally.txt')
  const homeFileBefore = existsSync(homeFile)

  const waitFor = async (check: (s: RunState) => boolean, what: string, from = 0, timeoutMs = 90_000) => {
    const start = Date.now()
    for (;;) {
      const found = states.slice(from).find(check)
      if (found) return found
      if (Date.now() - start > timeoutMs)
        throw new Error(`${what} : jamais vu (dernier : ${JSON.stringify(states.at(-1)).slice(0, 2000)})`)
      await new Promise((r) => setTimeout(r, 50))
    }
  }
  const texts = (s: RunState) =>
    s.tail.flatMap((m) => m.blocks.flatMap((b) => (b.block.type === 'text' ? [b.block.text] : [])))
  const send = (text: string, extra: { newSession?: boolean; cwd?: string } = {}) =>
    runner.sendPrompt({
      sessionId,
      text,
      attachments: [],
      settings: { model: 'haiku', mode: 'default' },
      ...extra,
    })

  beforeAll(() => {
    if (!process.env.CLAUDE_CODE_OAUTH_TOKEN)
      throw new Error('CLAUDE_CODE_OAUTH_TOKEN absent : lancer via spikes/clean-env.sh')
    configDir = realpathSync(mkdtempSync(join(tmpdir(), 'wally-real-config-')))
    project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-real-projet-')))
    mkdirSync(join(configDir, 'projects'))
    process.env.CLAUDE_CONFIG_DIR = configDir
    sessions = new SessionService({ cliPath: CLI, registryPeriodMs: 500 })
    runner = new RunnerService({ sessions, cliPath: CLI, homeDir: homedir(), loadSdk })
    runner.on('runUpdated', (s) => {
      if (s.sessionId === sessionId) states.push(s)
    })
  })

  afterAll(async () => {
    runner?.closeAll()
    sessions?.stop()
    // Laisse au CLI le temps de sortir (SIGTERM du SDK) avant d'effacer ses dossiers.
    await new Promise((r) => setTimeout(r, 3000))
    delete process.env.CLAUDE_CONFIG_DIR
    rmSync(configDir, { recursive: true, force: true })
    rmSync(project, { recursive: true, force: true })
  })

  it('nouvelle session : stream, JSONL écrit, direct élagué par la relecture', async () => {
    await send('Réponds exactement : BONJOUR WALLY', { newSession: true, cwd: project })
    const started = states[0]
    expect(started?.phase).toBe('starting')
    const uuid = started?.pendingPrompt?.uuid
    expect(uuid).toBeTruthy()
    const done = await waitFor((s) => s.phase === 'idle', 'fin du premier tour')
    expect(done.error).toBeUndefined()
    expect(texts(done).join('')).toContain('BONJOUR WALLY')
    expect(states.some((s) => s.phase === 'running' && s.tail.length > 0 && (s.outputTokens ?? 0) > 0)).toBe(
      true,
    )
    expect(done.settings.mode).toBe('default')

    // Le JSONL est écrit dans le dossier de config temporaire, au nom du projet.
    expect(await sessions.sessionCwd(sessionId)).toBe(project)
    const folders = readdirSync(join(configDir, 'projects'))
    expect(folders.some((f) => existsSync(join(configDir, 'projects', f, `${sessionId}.jsonl`)))).toBe(true)

    // La fenêtre ouvre la session : la relecture contient le prompt (même uuid) et la réponse.
    const conversation = await sessions.getConversation(sessionId)
    expect(conversation?.items.some((i) => i.kind === 'prompt' && i.id === uuid)).toBe(true)
    const pruned = await waitFor((s) => !s.pendingPrompt && s.tail.length === 0, 'direct élagué', 0, 5000)
    expect(pruned.phase).toBe('idle')
  })

  it('catalogue : celui du run vivant, puis la sonde d’un autre dossier (sans JSONL)', async () => {
    const live = await runner.getComposerCatalog(project)
    expect(live.models.map((m) => m.value)).toContain('haiku')
    expect(live.commands.map((c) => c.name)).toContain('compact')
    const other = realpathSync(mkdtempSync(join(tmpdir(), 'wally-real-sonde-')))
    try {
      const probed = await runner.getComposerCatalog(other)
      expect(probed.models.find((m) => m.value === 'haiku')?.efforts.length).toBeGreaterThan(0)
      expect(probed.commands.length).toBeGreaterThan(0)
      const folders = readdirSync(join(configDir, 'projects'))
      expect(folders.some((f) => f.includes('wally-real-sonde'))).toBe(false)
    } finally {
      rmSync(other, { recursive: true, force: true })
    }
  })

  it('permission : Write d’un fichier du projet, acceptée ; le suivi élague en direct', async () => {
    await sessions.watchConversation(sessionId)
    const from = states.length
    const file = join(project, 'wally.txt')
    await send(`Crée le fichier ${file} contenant exactement OK, avec l'outil Write. Ne fais rien d'autre.`)
    const waiting = await waitFor((s) => s.requests.length > 0, 'demande de permission', from)
    const request = waiting.requests[0]
    expect(request).toMatchObject({
      kind: 'permission',
      toolName: 'Write',
      title: 'Claude veut créer wally.txt',
    })
    expect(waiting.phase).toBe('waiting')
    await runner.answerRequest(sessionId, request?.id as string, { kind: 'permission', decision: 'allow' })
    await waitFor((s) => s.phase === 'idle', 'fin du tour de la permission', from)
    expect(readFileSync(file, 'utf8')).toBe('OK')
    await waitFor((s) => !s.pendingPrompt && s.tail.length === 0, 'élagué par le suivi', from, 10_000)
    await sessions.watchConversation(null)
  })

  it('fermeture puis reprise : nouveau processus, même session, cwd de la session', async () => {
    runner.closeAll()
    await waitFor((s) => s.phase === 'closed', 'fermeture')
    expect(runner.getRuns()).toEqual([])
    const from = states.length
    await send('Quel fichier viens-tu de créer ? Réponds avec son nom seul, sans chemin.', { cwd: tmpdir() })
    expect(states[from]?.phase).toBe('starting')
    expect(states[from]?.cwd).toBe(project)
    const done = await waitFor((s) => s.phase === 'idle', 'fin de la reprise', from)
    expect(done.error).toBeUndefined()
    expect(texts(done).join('')).toContain('wally.txt')
  })

  it('Stop en plein streaming : le tour s’arrête sans erreur, la session reste vivante', async () => {
    const from = states.length
    await send('Écris un poème de quarante lignes sur la mer, sans titre.')
    await waitFor((s) => s.phase === 'running' && texts(s).join('').length > 20, 'début du streaming', from)
    await runner.stopRun(sessionId)
    const stopped = await waitFor((s) => s.phase === 'idle', 'fin après Stop', from, 30_000)
    expect(stopped.error).toBeUndefined()
    expect(runner.getRuns().map((r) => r.phase)).toEqual(['idle'])
    // Le JSONL garde la trace de l'interruption, comme au terminal.
    const conversation = await sessions.getConversation(sessionId)
    expect(conversation?.items.some((i) => i.kind === 'notice' && /Interrompu/.test(i.text))).toBe(true)
    // Rien n'a été écrit dans le dossier personnel (LESSONS : chemins absolus dans les prompts).
    expect(existsSync(homeFile)).toBe(homeFileBefore)
  })
})
