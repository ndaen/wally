import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { FIXTURE_PROJECT, FIXTURE_SESSIONS } from '../../../tests/fixtures/sessions'
import {
  listSubagentFiles,
  parseSubagentLines,
  parseSubagentMeta,
  readSubagents,
  SubagentCache,
} from './subagents'

const agentsDir = `${FIXTURE_PROJECT}/${FIXTURE_SESSIONS.agents}`
const temp = mkdtempSync(join(tmpdir(), 'wally-subagents-'))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

describe('lecture des sous-agents', () => {
  it('lit les trois transcriptions de la fixture et leurs meta.json', async () => {
    const subs = await readSubagents(agentsDir)
    const byId = new Map(subs.map((s) => [s.agentId, s]))
    expect([...byId.keys()].sort()).toEqual(['a67c54066bb1dc383', 'ad9749fa2a7d084ac', 'af3c6e3e35df8fe1d'])
    expect(byId.get('a67c54066bb1dc383')?.meta).toEqual({
      agentType: 'general-purpose',
      description: 'Niveau 2',
      toolUseId: 'toolu_014gZzPt57QmDaCCFnwH8kAX',
      parentAgentId: 'ad9749fa2a7d084ac',
      spawnDepth: 2,
      model: 'haiku',
      requestShape: 'foreground',
      finished: true,
    })
    // Seules les lignes user/assistant sont gardées (pas les attachments ni les métadonnées).
    for (const s of subs)
      expect(s.entries.every((e) => e.type === 'user' || e.type === 'assistant')).toBe(true)
    // La première ligne est le prompt confié au sous-agent (pas un message méta).
    const first = byId.get('ad9749fa2a7d084ac')?.entries[0]
    expect(first?.type).toBe('user')
    expect(first?.isMeta).toBeUndefined()
  })

  it('suit les liens symboliques (sessions forkées), ignore les liens cassés, descend dans les sous-dossiers', async () => {
    const project = join(temp, 'forkproj')
    const session = join(project, 'fork')
    mkdirSync(join(session, 'subagents', 'workflows'), { recursive: true })
    mkdirSync(join(project, 'origine', 'subagents'), { recursive: true })
    copyFileSync(
      join(agentsDir, 'subagents', 'agent-af3c6e3e35df8fe1d.jsonl'),
      join(project, 'origine', 'subagents', 'agent-af3c6e3e35df8fe1d.jsonl'),
    )
    symlinkSync(
      join(project, 'origine', 'subagents', 'agent-af3c6e3e35df8fe1d.jsonl'),
      join(session, 'subagents', 'agent-lien.jsonl'),
    )
    symlinkSync(join(temp, 'absent.jsonl'), join(session, 'subagents', 'agent-casse.jsonl'))
    writeFileSync(
      join(session, 'subagents', 'workflows', 'agent-rangé.jsonl'),
      `${JSON.stringify({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'Bonjour' } })}\n`,
    )
    writeFileSync(join(session, 'subagents', 'notes.txt'), 'pas un agent')

    const files = await listSubagentFiles(session)
    expect(files.map((f) => f.agentId).sort()).toEqual(['lien', 'rangé'])
    const subs = await readSubagents(session)
    expect(subs.map((s) => s.agentId).sort()).toEqual(['lien', 'rangé'])
    expect(subs.find((s) => s.agentId === 'lien')?.entries.length).toBeGreaterThan(0)
    expect(subs.find((s) => s.agentId === 'lien')?.meta).toBeUndefined()
  })

  it('session sans sous-agents : liste vide', async () => {
    expect(await readSubagents(join(temp, 'rien'))).toEqual([])
  })
})

describe('parseSubagentLines / parseSubagentMeta', () => {
  it('garde l’ordre des lignes, saute les lignes abîmées et les doublons d’uuid', () => {
    const line = (o: object) => JSON.stringify(o)
    const text = [
      line({ type: 'user', uuid: 'a', message: { content: 'Q' } }),
      '{"type":"assistant","uuid":"b","message":{"content":[', // ligne coupée par un crash
      line({ type: 'attachment', uuid: 'c', attachment: { type: 'date' } }),
      line({ type: 'assistant', uuid: 'd', message: { content: [] } }),
      line({ type: 'assistant', uuid: 'd', message: { content: [] } }),
      line({ type: 'api-request', message: { type: 'user' } }),
      '',
    ].join('\n')
    expect(parseSubagentLines(text).map((e) => e.uuid)).toEqual(['a', 'd'])
  })

  it('meta.json : champs connus seulement, JSON invalide → undefined', () => {
    expect(
      parseSubagentMeta('{"toolUseId":"t","spawnDepth":1,"finished":true,"isBuiltIn":true,"model":3}'),
    ).toEqual({
      toolUseId: 't',
      spawnDepth: 1,
      finished: true,
    })
    expect(parseSubagentMeta('{')).toBeUndefined()
    expect(parseSubagentMeta('null')).toBeUndefined()
  })
})

describe('notifications dans les fichiers de sous-agents', () => {
  it('une pièce jointe queued_command de notification devient un message user isQueuedCommand', () => {
    const prompt =
      '<task-notification>\n<task-id>bx</task-id>\n<status>stopped</status>\n</task-notification>'
    const origin = { kind: 'task-notification', producer: 'session-task' }
    const attachment = JSON.stringify({
      type: 'attachment',
      uuid: 'att1',
      timestamp: '2026-12-01T15:51:00.000Z',
      attachment: {
        type: 'queued_command',
        prompt,
        origin,
        commandMode: 'task-notification',
        source_uuid: 'src1',
      },
    })
    const human = JSON.stringify({
      type: 'attachment',
      uuid: 'att2',
      attachment: { type: 'queued_command', prompt: 'salut', origin: { kind: 'human' } },
    })
    const entries = parseSubagentLines(`${attachment}\n${attachment}\n${human}\n`)
    expect(entries).toEqual([
      {
        type: 'user',
        uuid: 'src1',
        timestamp: '2026-12-01T15:51:00.000Z',
        isQueuedCommand: true,
        origin,
        message: { role: 'user', content: prompt },
      },
    ])
  })
})

describe('cache des sous-agents', () => {
  const line = (uuid: string, text: string) =>
    `${JSON.stringify({ type: 'user', uuid, message: { role: 'user', content: text } })}\n`
  const setup = (name: string) => {
    const session = join(temp, name)
    mkdirSync(join(session, 'subagents'), { recursive: true })
    const a = join(session, 'subagents', 'agent-a.jsonl')
    const b = join(session, 'subagents', 'agent-b.jsonl')
    writeFileSync(a, line('a1', 'un'))
    writeFileSync(b, line('b1', 'un'))
    return { session, a, b }
  }

  it('un fichier inchangé n’est pas reparsé, un fichier qui grossit l’est, un fichier supprimé sort du cache', async () => {
    const { session, a, b } = setup('cache')
    const cache = new SubagentCache()
    const first = await readSubagents(session, cache)
    const entriesOf = (subs: typeof first, id: string) => subs.find((s) => s.agentId === id)?.entries
    expect(cache.size).toBe(2)

    const second = await readSubagents(session, cache)
    expect(entriesOf(second, 'a')).toBe(entriesOf(first, 'a')) // même tableau : ni relu ni reparsé
    expect(entriesOf(second, 'b')).toBe(entriesOf(first, 'b'))

    appendFileSync(a, line('a2', 'deux'))
    const third = await readSubagents(session, cache)
    expect(entriesOf(third, 'a')).not.toBe(entriesOf(second, 'a'))
    expect(entriesOf(third, 'a')).toHaveLength(2)
    expect(entriesOf(third, 'b')).toBe(entriesOf(first, 'b'))

    rmSync(b)
    const fourth = await readSubagents(session, cache)
    expect(fourth.map((s) => s.agentId)).toEqual(['a'])
    expect(cache.size).toBe(1)
  })

  it('le meta.json qui change est relu ; changer de session vide le cache', async () => {
    const { session } = setup('cache-meta')
    const cache = new SubagentCache()
    await readSubagents(session, cache)
    writeFileSync(join(session, 'subagents', 'agent-a.meta.json'), '{"finished":true}')
    const subs = await readSubagents(session, cache)
    expect(subs.find((s) => s.agentId === 'a')?.meta).toEqual({ finished: true })
    await readSubagents(join(temp, 'rien'), cache)
    expect(cache.size).toBe(0)
  })
})

describe('confinement des liens symboliques', () => {
  const line = `${JSON.stringify({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'Bonjour' } })}\n`

  it('un lien hors de projects/ est ignoré (lecture et liste), un lien vers un autre projet est suivi', async () => {
    const base = join(temp, 'confine')
    const projects = join(base, 'projects')
    const session = join(projects, 'projet-a', 'fork')
    mkdirSync(join(session, 'subagents'), { recursive: true })
    mkdirSync(join(projects, 'projet-b', 'origine', 'subagents'), { recursive: true })
    writeFileSync(join(projects, 'projet-b', 'origine', 'subagents', 'agent-ok.jsonl'), line)
    writeFileSync(join(base, 'externe.jsonl'), line)
    symlinkSync(
      join(projects, 'projet-b', 'origine', 'subagents', 'agent-ok.jsonl'),
      join(session, 'subagents', 'agent-interne.jsonl'),
    )
    symlinkSync(join(base, 'externe.jsonl'), join(session, 'subagents', 'agent-externe.jsonl'))
    expect((await readSubagents(session)).map((s) => s.agentId)).toEqual(['interne'])
    expect((await listSubagentFiles(session)).map((a) => a.agentId)).toEqual(['interne'])
  })

  it('un meta.json lié hors de projects/ n’est pas lu', async () => {
    const base = join(temp, 'confine2')
    const session = join(base, 'projects', 'p', 's')
    mkdirSync(join(session, 'subagents'), { recursive: true })
    writeFileSync(join(session, 'subagents', 'agent-x.jsonl'), line)
    writeFileSync(join(base, 'meta.json'), JSON.stringify({ agentType: 'pirate' }))
    symlinkSync(join(base, 'meta.json'), join(session, 'subagents', 'agent-x.meta.json'))
    const [sub] = await readSubagents(session)
    expect(sub?.meta).toBeUndefined()
  })

  it('un meta.json qui est une fifo n’est pas lu, l’agent l’est', async () => {
    const session = join(temp, 'confine3', 'projects', 'p', 's')
    mkdirSync(join(session, 'subagents'), { recursive: true })
    writeFileSync(join(session, 'subagents', 'agent-x.jsonl'), line)
    execFileSync('mkfifo', [join(session, 'subagents', 'agent-x.meta.json')])
    const subs = await readSubagents(session)
    expect(subs.map((s) => s.agentId)).toEqual(['x'])
    expect(subs[0]?.meta).toBeUndefined()
  })
})
