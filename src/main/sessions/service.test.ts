/**
 * Test d'intégration : le vrai SDK lit une copie de `tests/fixtures/claude-home` désignée par
 * `CLAUDE_CONFIG_DIR` (le SDK la respecte : il en déduit `projects/`). Les écritures (renommer,
 * archiver) se font sur la copie, jamais sur les fixtures.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Conversation, SessionsUpdate } from '@shared/model'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  FIXTURE_CWD,
  FIXTURE_FOLDER,
  FIXTURE_HOME,
  FIXTURE_SESSIONS,
  FIXTURE_TITLES,
  fixtureMessages,
} from '../../../tests/fixtures/sessions'
import { ForkStore } from './forks'
import { SessionService } from './service'
import { readSubagents } from './subagents'
import { buildConversation, type TranscriptEntry } from './transcript'

const home = mkdtempSync(join(tmpdir(), 'wally-home-'))
const project = join(home, 'projects', FIXTURE_FOLDER)
let service: SessionService
const updates: SessionsUpdate[] = []
const conversations: Conversation[] = []

const waitFor = async (check: () => boolean, timeoutMs = 5000) => {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('délai dépassé')
    await new Promise((r) => setTimeout(r, 25))
  }
}
const lstartOf = (pid: number) =>
  execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
    env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
    encoding: 'utf8',
  }).trim()

beforeAll(async () => {
  cpSync(FIXTURE_HOME, home, { recursive: true })
  process.env.CLAUDE_CONFIG_DIR = home
  service = new SessionService({ registryPeriodMs: 300 })
  service.on('sessionsUpdated', (u) => updates.push(u))
  service.on('conversationUpdated', (c) => conversations.push(c))
  await service.start()
})

afterAll(() => {
  service.stop()
  delete process.env.CLAUDE_CONFIG_DIR
  rmSync(home, { recursive: true, force: true })
})

describe('SessionService sur les fixtures (SDK réel)', () => {
  it('liste les sessions : titres, origines, projet, sans état vivant', async () => {
    const list = await service.listSessions()
    expect(list.map((s) => s.id).sort()).toEqual(Object.values(FIXTURE_SESSIONS).sort())
    for (const [key, id] of Object.entries(FIXTURE_SESSIONS)) {
      const s = list.find((x) => x.id === id)
      expect(s?.title).toBe(FIXTURE_TITLES[key as keyof typeof FIXTURE_SESSIONS])
      expect(s).toMatchObject({ cwd: FIXTURE_CWD, projectName: 'wally-fixture-sandbox', archived: false })
      expect(s?.live).toBeUndefined()
      expect(s?.lastActivity).toBeGreaterThan(0)
    }
    expect(list.find((s) => s.id === FIXTURE_SESSIONS.commands)?.origin).toBe('automatic') // claude -p
    expect(list.find((s) => s.id === FIXTURE_SESSIONS.tools)?.origin).toBe('other') // SDK
    // Plus récente d'abord.
    expect([...list].sort((a, b) => b.lastActivity - a.lastActivity)).toEqual(list)
  })

  it('la conversation relue par le SDK est celle des messages capturés', async () => {
    const c = await service.getConversation(FIXTURE_SESSIONS.agents)
    const expected = buildConversation({
      sessionId: FIXTURE_SESSIONS.agents,
      cwd: FIXTURE_CWD,
      main: fixtureMessages<TranscriptEntry>('agents'),
      subagents: await readSubagents(join(project, FIXTURE_SESSIONS.agents)),
      live: false,
    })
    expect(c).toEqual(expected)
    expect(Object.keys(c?.agents ?? {})).toHaveLength(3)
  })

  it('session inconnue ou identifiant invalide : null', async () => {
    expect(await service.getConversation('00000000-0000-4000-8000-000000000000')).toBeNull()
    expect(await service.getConversation('../../etc/passwd')).toBeNull()
  })

  it('recherche dans le contenu (ripgrep du CLI ou repli Node)', async () => {
    const hits = await service.searchSessions('couleur dominante')
    expect(hits).toEqual([
      { sessionId: FIXTURE_SESSIONS.tools, snippet: expect.stringMatching(/couleur dominante/i) },
    ])
    expect(await service.searchSessions('x')).toEqual([]) // moins de deux caractères
  })

  it('renommer : écrit au même endroit que le CLI et pousse la session à jour', async () => {
    updates.length = 0
    await service.renameSession(FIXTURE_SESSIONS.tools, '  Nouveau   titre ')
    const jsonl = readFileSync(join(project, `${FIXTURE_SESSIONS.tools}.jsonl`), 'utf8')
    expect(jsonl).toContain('{"type":"custom-title","customTitle":"Nouveau titre"')
    expect(updates.flatMap((u) => u.upserted).find((s) => s.id === FIXTURE_SESSIONS.tools)?.title).toBe(
      'Nouveau titre',
    )
    const list = await service.listSessions()
    expect(list.find((s) => s.id === FIXTURE_SESSIONS.tools)?.title).toBe('Nouveau titre')
    await expect(service.renameSession(FIXTURE_SESSIONS.tools, '   ')).rejects.toThrow(/vide/)
  })

  it('archiver puis désarchiver', async () => {
    await service.setSessionArchived(FIXTURE_SESSIONS.interruption, true)
    expect((await service.listSessions()).find((s) => s.id === FIXTURE_SESSIONS.interruption)?.archived).toBe(
      true,
    )
    await service.setSessionArchived(FIXTURE_SESSIONS.interruption, false)
    expect((await service.listSessions()).find((s) => s.id === FIXTURE_SESSIONS.interruption)?.archived).toBe(
      false,
    )
  })

  it('session tenue par le terminal : pastille, puis refus de renommer et d’archiver', async () => {
    const registry = join(home, 'sessions')
    mkdirSync(registry, { recursive: true })
    const record = join(registry, `${process.pid}.json`)
    updates.length = 0
    writeFileSync(
      record,
      JSON.stringify({
        pid: process.pid,
        sessionId: FIXTURE_SESSIONS.commands,
        procStart: lstartOf(process.pid),
        entrypoint: 'cli',
        status: 'waiting',
        waitingFor: 'permission prompt',
      }),
    )
    try {
      await waitFor(() =>
        updates.some((u) =>
          u.upserted.some((s) => s.id === FIXTURE_SESSIONS.commands && s.live?.holder === 'terminal'),
        ),
      )
      const live = (await service.listSessions()).find((s) => s.id === FIXTURE_SESSIONS.commands)?.live
      expect(live).toEqual({
        holder: 'terminal',
        status: 'waiting',
        waitingFor: 'permission prompt',
        pid: process.pid,
      })
      await expect(service.renameSession(FIXTURE_SESSIONS.commands, 'Interdit')).rejects.toThrow(/terminal/)
      await expect(service.setSessionArchived(FIXTURE_SESSIONS.commands, true)).rejects.toThrow(/terminal/)
    } finally {
      rmSync(record, { force: true })
    }
    await waitFor(() =>
      updates.some((u) => u.upserted.some((s) => s.id === FIXTURE_SESSIONS.commands && s.live === undefined)),
    )
  })

  it('suit la conversation ouverte et la liste en direct', async () => {
    const id = FIXTURE_SESSIONS.interruption
    await service.watchConversation(id)
    expect(service.watchedSessionId).toBe(id)
    conversations.length = 0
    updates.length = 0
    appendFileSync(
      join(project, `${id}.jsonl`),
      `${JSON.stringify({
        parentUuid: '4ad9f923-e170-486a-856d-420a64fc532f',
        isSidechain: false,
        type: 'user',
        message: { role: 'user', content: 'Nouveau prompt écrit par le terminal' },
        uuid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        timestamp: new Date().toISOString(),
        entrypoint: 'cli',
        cwd: FIXTURE_CWD,
        sessionId: id,
      })}\n`,
    )
    await waitFor(() =>
      conversations.some((c) =>
        c.items.some((i) => i.kind === 'prompt' && i.text.startsWith('Nouveau prompt')),
      ),
    )
    // La liste aussi (dernière activité) : la surveillance des projets a vu l'écriture.
    await waitFor(() => updates.some((u) => u.upserted.some((s) => s.id === id)))
    await service.watchConversation(null)
    expect(service.watchedSessionId).toBeNull()
  })
})

describe('filiation des forks', () => {
  const { tools, agents, commands } = FIXTURE_SESSIONS
  const NEXT = 'aaaaaaaa-0000-4000-8000-000000000000'
  const build = (file: string) => {
    const forked = new SessionService({ forks: new ForkStore(file) })
    const pushed: SessionsUpdate[] = []
    forked.on('sessionsUpdated', (u) => pushed.push(u))
    return { forked, pushed }
  }
  const forkOf = async (s: SessionService, id: string) =>
    (await s.listSessions()).find((x) => x.id === id)?.forkOf

  it('le lien est poussé, listé, et gardé à la relecture de la session', async () => {
    const { forked, pushed } = build(join(home, 'forks.json'))
    expect(await forkOf(forked, tools)).toBeUndefined()
    forked.linkFork(tools, agents)
    expect(pushed).toMatchObject([{ upserted: [{ id: tools, forkOf: agents }], removed: [] }])
    expect(await forkOf(forked, tools)).toBe(agents)
    pushed.length = 0
    await forked.renameSession(tools, 'Branche renommée')
    expect(pushed.at(-1)?.upserted[0]).toMatchObject({ title: 'Branche renommée', forkOf: agents })
  })

  it('/clear : la nouvelle place est poussée pour l’ancienne session et ses forks', async () => {
    const { forked, pushed } = build(join(home, 'forks-clear.json'))
    await forked.listSessions()
    forked.linkFork(tools, agents)
    forked.linkFork(commands, tools)
    pushed.length = 0
    forked.replaceInForks(tools, NEXT)
    const byId = new Map(pushed.flatMap((u) => u.upserted).map((s) => [s.id, s]))
    expect(byId.get(commands)?.forkOf).toBe(NEXT)
    expect(byId.get(tools)).not.toHaveProperty('forkOf')
  })

  it('un échec d’écriture est journalisé, jamais levé ; le lien reste affiché', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const blocker = join(home, 'bloqueur')
    writeFileSync(blocker, '')
    const { forked } = build(join(blocker, 'forks.json'))
    forked.linkFork(tools, agents)
    await waitFor(() => warn.mock.calls.length > 0)
    expect(await forkOf(forked, tools)).toBe(agents)
    warn.mockRestore()
  })

  it('point de coupe : `null` garde toute la session ; session inconnue refusée', async () => {
    const { forked } = build(join(home, 'forks.json'))
    expect(await forked.branchPoint(tools, null)).toEqual({ ok: true, point: {} })
    expect(await forked.branchPoint(NEXT, null)).toMatchObject({ ok: false, reason: 'unknown' })
  })
})
