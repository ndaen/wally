/**
 * Test d'intégration RÉEL : le vrai CLI, le vrai modèle (haiku), cinq tours en tout. Sauté sauf si
 * `WALLY_E2E_REAL=1` (quota de Noah, LESSONS). Rien n'est écrit dans `~/.claude` : dossier de
 * configuration et projet temporaires (chemins réels, LESSONS). Le jeton vient de l'environnement :
 *
 *   WALLY_E2E_REAL=1 spikes/clean-env.sh npx vitest run src/main/runner/runner.real.test.ts
 *
 * Couvre : nouvelle session (stream reçu, JSONL écrit, `pendingPrompt` puis `tail` élagués), une
 * permission (Write d'un fichier du projet) acceptée, la fermeture puis la reprise (nouveau
 * processus, même session), un Stop en plein streaming, la sonde du catalogue, un steer (message glissé pendant
 * un `sleep` : pris en compte dans le même tour, outil non interrompu) et le mode shell (`!commande` : aucun
 * tour, JSONL comme au terminal, sortie citée par Claude au tour suivant, y compris après reprise).
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Attachment, RunState } from '@shared/runner'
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
  const send = (text: string, extra: { newSession?: boolean; cwd?: string; steer?: boolean } = {}) =>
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

  it('steer : le message glissé pendant un outil est pris en compte dans le MÊME tour, sans interrompre l’outil', async () => {
    await sessions.watchConversation(sessionId)
    const from = states.length
    await send('Lance avec Bash la commande `sleep 15`, puis réponds exactement : FINI-A')
    // Attend que l'outil soit lancé (en répondant à la permission si le mode la demande).
    const started = await waitFor(
      (s) => s.requests.length > 0 || s.tasks.some((t) => t.status === 'running'),
      'outil lancé',
      from,
    )
    if (started.requests[0]) {
      await runner.answerRequest(sessionId, started.requests[0].id, { kind: 'permission', decision: 'allow' })
      await waitFor((s) => s.tasks.some((t) => t.status === 'running'), 'outil en cours', from)
    }
    await send('Ajoute ZEBRE à la fin de ta réponse.', { steer: true })
    const steered = await waitFor((s) => (s.steered ?? []).length > 0, 'steer en vol', from)
    expect(steered.queue).toEqual([])
    const steerUuid = steered.steered?.[0]?.uuid as string
    const done = await waitFor(
      (s) => s.phase === 'idle' && states.indexOf(s) > states.indexOf(steered),
      'fin du tour',
      from,
      120_000,
    )
    expect(done.error).toBeUndefined()
    // Le tour est bien fini : rien ne repart après (pas de second tour déclenché par le steer).
    const doneAt = states.indexOf(done)
    await waitFor(
      (s) => !s.steered && !s.pendingPrompt && s.tail.length === 0,
      'direct élagué',
      doneAt,
      15_000,
    )
    await new Promise((r) => setTimeout(r, 3000))
    expect(states.slice(doneAt + 1).some((s) => s.phase === 'running' || s.phase === 'waiting')).toBe(false)
    const conversation = await sessions.getConversation(sessionId)
    const items = conversation?.items ?? []
    // Le message est dans le JSONL sous son propre uuid (relu en `isQueuedCommand`), une seule fois.
    expect(items.filter((i) => i.id === steerUuid && i.kind === 'prompt')).toHaveLength(1)
    const at = items.findIndex((i) => i.id === steerUuid)
    const textOf = (list: typeof items) =>
      list
        .flatMap((i) =>
          i.kind === 'turn' ? i.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])) : [],
        )
        .join(' ')
    // Discriminant : la réponse « FINI-A » vient APRÈS le steer (la même réponse porte donc ZEBRE),
    // c'est-à-dire que le steer a été lu avant la fin du tour et non traité comme un tour à part.
    expect(textOf(items.slice(0, at))).not.toContain('FINI-A')
    expect(textOf(items.slice(at))).toContain('FINI-A')
    expect(textOf(items.slice(at))).toContain('ZEBRE')
    // L'outil n'a pas été interrompu : pas de « Command was aborted » dans le tour.
    const aborted = items.some(
      (i) =>
        i.kind === 'turn' &&
        i.blocks.some((b) => b.type === 'tool' && /abort/i.test(b.call.result?.text ?? '')),
    )
    expect(aborted).toBe(false)
    await sessions.watchConversation(null)
  })

  it('mode shell : `!commande` sans tour modèle, sortie dans le JSONL, citée par Claude après reprise', async () => {
    // Une session à part (le test se lance seul) : ses propres états.
    const sid = randomUUID()
    const mine: RunState[] = []
    runner.on('runUpdated', (s) => {
      if (s.sessionId === sid) mine.push(s)
    })
    const until = async (check: (s: RunState) => boolean, what: string, from = 0, timeoutMs = 90_000) => {
      const start = Date.now()
      for (;;) {
        const found = mine.slice(from).find(check)
        if (found) return found
        if (Date.now() - start > timeoutMs)
          throw new Error(`${what} : jamais vu (dernier : ${JSON.stringify(mine.at(-1)).slice(0, 2000)})`)
        await new Promise((r) => setTimeout(r, 50))
      }
    }
    const request = {
      sessionId: sid,
      attachments: [],
      settings: { model: 'haiku', mode: 'default' } as const,
    }
    await sessions.watchConversation(sid).catch(() => {})
    const token = `ZEBRE-${Math.floor(1000 + Math.random() * 9000)}`
    // Le jeton n'est PAS dans le texte de la commande (`$(echo E)` le fabrique) : Claude ne peut le citer
    // que s'il a vu la SORTIE.
    const command = `echo ZEBR$(echo E)-${token.slice(-4)} && pwd`
    await runner.sendPrompt({ ...request, text: command, shell: true, newSession: true, cwd: project })
    const done = await until(
      (s) => s.shells?.some((x) => !x.running && x.output?.includes(token)) === true,
      'sortie de la commande',
    )
    expect(done.shells?.[0]?.output).toBe(`${token}\n${project}`)
    // Aucun tour : ni phase running/waiting, ni jetons, ni erreur, avant comme après les `result ""` du CLI.
    await new Promise((r) => setTimeout(r, 4000))
    expect(mine.some((s) => s.phase === 'running' || s.phase === 'waiting')).toBe(false)
    expect(mine.some((s) => s.turnStartedAt !== undefined || (s.outputTokens ?? 0) > 0)).toBe(false)
    expect(mine.some((s) => s.error)).toBe(false)
    expect(mine.at(-1)?.phase).toBe('idle')
    // Le JSONL a les deux entrées, comme au terminal : l'item `command` porte la sortie.
    const written = (await sessions.getConversation(sid))?.items ?? []
    const item = written.find((i) => i.kind === 'command' && i.name === '!' && i.args === command)
    expect(item).toMatchObject({ output: `${token}\n${project}` })
    await until((s) => !s.shells, 'commande élaguée par la relecture', 0, 10_000)

    // Reprise dans un nouveau processus : Claude voit encore la sortie (rejouée depuis le JSONL).
    runner.closeAll()
    await until((s) => s.phase === 'closed', 'fermeture')
    const afterClose = mine.length
    await runner.sendPrompt({
      ...request,
      text: 'Quelle valeur la commande ! a-t-elle affichée en premier ? Réponds avec cette valeur seule.',
    })
    const answered = await until((s) => s.phase === 'idle', 'fin du tour', afterClose)
    expect(answered.error).toBeUndefined()
    const reply = mine
      .slice(afterClose)
      .map((s) => texts(s).join(''))
      .join(' ')
    expect(reply).toContain(token)
    await sessions.watchConversation(null)
  })

  it('tour → !commande → tour dans le MÊME processus : les result muets ne ferment aucun tour', async () => {
    const sid = randomUUID()
    const mine: RunState[] = []
    runner.on('runUpdated', (s) => {
      if (s.sessionId === sid) mine.push(s)
    })
    const until = async (check: (s: RunState) => boolean, what: string, from = 0, timeoutMs = 90_000) => {
      const start = Date.now()
      for (;;) {
        const found = mine.slice(from).find(check)
        if (found) return found
        if (Date.now() - start > timeoutMs)
          throw new Error(`${what} : jamais vu (dernier : ${JSON.stringify(mine.at(-1)).slice(0, 2000)})`)
        await new Promise((r) => setTimeout(r, 50))
      }
    }
    const base = {
      sessionId: sid,
      attachments: [] as Attachment[],
      settings: { model: 'haiku', mode: 'default' } as const,
    }
    await runner.sendPrompt({
      ...base,
      text: 'Réponds exactement : PREMIER',
      newSession: true,
      cwd: project,
    })
    await until((s) => s.phase === 'idle' && texts(s).join('').includes('PREMIER'), 'premier tour')
    const token = `ZEBRE-${Math.floor(1000 + Math.random() * 9000)}`
    const afterFirst = mine.length
    await runner.sendPrompt({ ...base, text: `echo ZEBR$(echo E)-${token.slice(-4)}`, shell: true })
    await until((s) => s.shells?.some((x) => !x.running && x.output === token) === true, 'sortie', afterFirst)
    await new Promise((r) => setTimeout(r, 4000))
    // Aucune fin de tour fantôme : aucun état running/waiting, et le run est toujours le même (jamais fermé).
    expect(mine.slice(afterFirst).some((s) => s.phase === 'running' || s.phase === 'waiting')).toBe(false)
    expect(mine.slice(afterFirst).some((s) => s.phase === 'closed' || s.error)).toBe(false)
    const afterShell = mine.length
    await runner.sendPrompt({
      ...base,
      text: 'Quelle valeur la commande ! a-t-elle affichée ? Réponds avec cette valeur seule.',
    })
    // Le PREMIER état `idle` du tour doit déjà porter la réponse : un `result ""` muet pris pour une fin
    // de tour le ferait apparaître vide, avant la réponse.
    const idle = await until((s) => s.phase === 'idle', 'fin du second tour', afterShell)
    expect(idle.error).toBeUndefined()
    expect(texts(idle).join('')).toContain(token)
  })
  it('question à côté : sans run vivant puis pendant un tour, rien n’est écrit dans la session', async () => {
    const sid = randomUUID()
    const file = () => {
      for (const f of readdirSync(join(configDir, 'projects'))) {
        const p = join(configDir, 'projects', f, `${sid}.jsonl`)
        if (existsSync(p)) return p
      }
      throw new Error('JSONL introuvable')
    }
    const base = {
      sessionId: sid,
      attachments: [] as Attachment[],
      settings: { model: 'haiku', mode: 'default' } as const,
    }
    const mine: RunState[] = []
    runner.on('runUpdated', (s) => {
      if (s.sessionId === sid) mine.push(s)
    })
    const idle = async (from: number) => {
      const start = Date.now()
      for (;;) {
        if (mine.slice(from).some((s) => s.phase === 'idle')) return
        if (Date.now() - start > 90_000) throw new Error('idle jamais vu')
        await new Promise((r) => setTimeout(r, 50))
      }
    }
    // Une session avec un mot à retenir, puis plus aucun run (processus fermé).
    await runner.sendPrompt({
      ...base,
      text: 'Retiens le mot PAPAYE. Réponds uniquement : ok',
      newSession: true,
      cwd: project,
    })
    await idle(0)
    runner.closeAll()
    for (let i = 0; i < 100 && runner.getRuns().length > 0; i++) await new Promise((r) => setTimeout(r, 100))
    expect(runner.getRuns()).toEqual([])
    await new Promise((r) => setTimeout(r, 6000)) // le processus fini d'écrire (LESSONS : ~2 s après close)
    const before = readFileSync(file(), 'utf8')

    // (1) Sans run vivant : CLI jetable, JSONL strictement inchangé, aucun run créé.
    const cold = await runner.askAside({
      askId: 'a1',
      sessionId: sid,
      question: 'Quel mot t’ai-je demandé de retenir ? Réponds en un mot.',
    })
    expect(cold.text ?? '').toMatch(/papaye/i)
    await new Promise((r) => setTimeout(r, 4000))
    expect(readFileSync(file(), 'utf8')).toBe(before)
    expect(runner.getRuns()).toEqual([])

    // (2) Pendant un tour actif : la réponse arrive avant la fin du tour, le tour aboutit.
    const from = mine.length
    await runner.sendPrompt({
      ...base,
      text: 'Écris un texte de 600 mots sur l’histoire de la cartographie.',
    })
    for (let i = 0; i < 200 && !mine.slice(from).some((s) => s.phase === 'running'); i++)
      await new Promise((r) => setTimeout(r, 50))
    const hot = await runner.askAside({
      askId: 'a2',
      sessionId: sid,
      question: 'Quel mot t’ai-je demandé de retenir au début ? Réponds en un mot.',
    })
    expect(hot.text ?? '').toMatch(/papaye/i)
    const stillRunning = !mine.slice(from).some((s) => s.phase === 'idle')
    await idle(from)
    expect(stillRunning).toBe(true)
    // La question et la réponse ne figurent jamais dans la conversation.
    const conversation = await sessions.getConversation(sid)
    const dump = JSON.stringify(conversation?.items)
    expect(dump).not.toContain('Quel mot t’ai-je demandé')
    expect(mine.at(-1)?.error).toBeUndefined()
  })
})
