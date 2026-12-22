/**
 * RÉEL (haiku, ~7 tours) : brancher au milieu (« Modifier » un message suivi de plusieurs tours), brancher
 * après la dernière réponse, puis `/clear` dans un fork titré. Sauté sauf si `WALLY_E2E_REAL=1` :
 *
 *   WALLY_E2E_REAL=1 spikes/clean-env.sh npx vitest run src/main/runner/fork.real.test.ts
 *
 * La preuve d'une coupe se lit dans le JSONL du fork ; la source doit garder le même hash.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunState } from '@shared/runner'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ForkStore } from '../sessions/forks'
import { loadSdk } from '../sessions/sdk'
import { SessionService } from '../sessions/service'
import { RunnerService } from './service'

const REAL = process.env.WALLY_E2E_REAL === '1'
const CLI = join(homedir(), '.local/bin/claude')
// Mots sans suite logique (LESSONS) : haiku ne peut pas les deviner.
const WORDS = ['ZINC', 'PAVOT', 'OTARIE'] as const

describe.skipIf(!REAL)('Branches avec le vrai Claude (haiku)', { timeout: 180_000 }, () => {
  const source = randomUUID()
  const settings = { model: 'haiku', mode: 'default' } as const
  let root: string
  let project: string
  let sessions: SessionService
  let runner: RunnerService
  const states: RunState[] = []

  const until = async <T>(
    what: string,
    check: () => T | undefined | false | Promise<T | undefined | false>,
  ) => {
    const end = Date.now() + 90_000
    for (;;) {
      const value = await check()
      if (value) return value
      if (Date.now() > end) throw new Error(`${what} : jamais vu (${JSON.stringify(states.at(-1))})`)
      await new Promise((r) => setTimeout(r, 50))
    }
  }
  /** Attend la fin du tour lancé par `act` dans la session `id`. */
  const turn = async (id: () => string, act: () => Promise<unknown>) => {
    const from = states.length
    await act()
    const done = await until('fin du tour', () => {
      const own = states.slice(from).filter((s) => s.sessionId === id())
      const started = own.findIndex((s) => s.phase === 'running' || s.phase === 'starting')
      return started >= 0 && own.slice(started).find((s) => s.phase === 'idle' || s.phase === 'closed')
    })
    expect(done.error).toBeUndefined()
  }
  const send = (sessionId: string, text: string, extra = {}) =>
    turn(
      () => sessionId,
      () => runner.sendPrompt({ sessionId, text, attachments: [], settings, ...extra }),
    )
  const branch = async (atUuid: string | null, text: string) => {
    let id = ''
    await turn(
      () => id,
      async () => {
        id = await runner.branchAndSend({ sessionId: source, atUuid, text, attachments: [], settings })
      },
    )
    return id
  }
  const jsonl = (id: string) => {
    const projects = join(root, 'projects')
    for (const folder of readdirSync(projects))
      if (readdirSync(join(projects, folder)).includes(`${id}.jsonl`))
        return readFileSync(join(projects, folder, `${id}.jsonl`), 'utf8')
    throw new Error(`JSONL introuvable : ${id}`)
  }
  const hash = () => createHash('sha256').update(jsonl(source)).digest('hex')
  const kept = (id: string) => WORDS.filter((w) => jsonl(id).includes(w))
  const listed = async (id: string) => (await sessions.listSessions()).find((s) => s.id === id)

  beforeAll(async () => {
    if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) throw new Error('lancer via spikes/clean-env.sh (jeton absent)')
    root = realpathSync(mkdtempSync(join(tmpdir(), 'wally-real-config-')))
    project = realpathSync(mkdtempSync(join(tmpdir(), 'wally-real-projet-')))
    mkdirSync(join(root, 'projects'))
    process.env.CLAUDE_CONFIG_DIR = root
    const forks = new ForkStore(join(root, 'forks.json'))
    sessions = new SessionService({ cliPath: CLI, registryPeriodMs: 500, forks })
    runner = new RunnerService({ sessions, cliPath: CLI, homeDir: homedir(), loadSdk })
    runner.on('runUpdated', (s) => states.push(s))
    for (const [i, word] of WORDS.entries())
      await send(
        source,
        `Le mot secret ${i + 1} est ${word}. Réponds seulement « ok ».`,
        i === 0 ? { newSession: true, cwd: project } : {},
      )
  }, 180_000)

  afterAll(async () => {
    runner?.closeAll()
    sessions?.stop()
    await new Promise((r) => setTimeout(r, 3000))
    delete process.env.CLAUDE_CONFIG_DIR
    rmSync(root, { recursive: true, force: true })
    rmSync(project, { recursive: true, force: true })
  })

  it('au milieu, avec deux tours après la coupe : seul le premier mot reste', async () => {
    const before = hash()
    const items = (await sessions.getConversation(source))?.items ?? []
    const second = items.find((i) => i.kind === 'prompt' && i.text.includes(WORDS[1]))
    const fork = await branch(second?.id ?? '', 'Branche du milieu : réponds seulement « ok ».')
    expect(kept(fork)).toEqual([WORDS[0]])
    expect(hash()).toBe(before)
    expect(await listed(fork)).toMatchObject({
      title: 'Branche du milieu : réponds seulement « ok ».',
      forkOf: source,
    })
  })

  it('après la dernière réponse, puis /clear : titre et place dans l’arbre suivent', async () => {
    const before = hash()
    const title = 'Branche de la fin : réponds seulement « ok ».'
    const fork = await branch(null, title)
    expect(kept(fork)).toEqual([...WORDS])
    expect(hash()).toBe(before)
    expect(await listed(fork)).toMatchObject({ title, forkOf: source })

    // Un renommage fait à la main : c'est lui qui doit passer à la suite, pas le titre du lancement.
    await sessions.renameSession(fork, 'Renommée à la main')
    await runner.sendPrompt({ sessionId: fork, text: '/clear', attachments: [], settings })
    const next = (await until('nouvelle session', () => states.find((s) => s.replaces === fork))).sessionId
    await until('ancienne archivée', async () => (await listed(fork))?.archived)
    await send(next, 'Réponds seulement « ok ».')
    expect(await listed(next)).toMatchObject({ title: 'Renommée à la main', forkOf: source, archived: false })
    expect(await listed(fork)).not.toHaveProperty('forkOf')
    expect(kept(next)).toEqual([])

    // Le CLI ré-écrit son titre en s'arrêtant : celui du lancement ne doit pas revenir.
    runner.closeAll()
    await until('processus arrêtés', () => runner.getRuns().length === 0)
    await new Promise((r) => setTimeout(r, 3000))
    expect((await listed(next))?.title).toBe('Renommée à la main')
  })
})
