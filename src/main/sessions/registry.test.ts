import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  computeLiveStates,
  LiveRegistry,
  type ProcessProbe,
  probeProcesses,
  type RegistryRecord,
  readRegistry,
} from './registry'

const temp = mkdtempSync(join(tmpdir(), 'wally-registry-'))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

/** La date de démarrage exactement comme le CLI l'enregistre (`procStart`). */
const lstartOf = (pid: number) =>
  execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
    env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
    encoding: 'utf8',
  }).trim()

const waitFor = async (check: () => boolean, timeoutMs = 3000) => {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('délai dépassé')
    await new Promise((r) => setTimeout(r, 20))
  }
}

describe('computeLiveStates (pur)', () => {
  const SELF = 1000
  const start = 'Mon Nov 30 18:11:34 2026'
  const probes = new Map<number, ProcessProbe>([
    [1, { ppid: 50, lstart: start }],
    [2, { ppid: SELF, lstart: start }],
    [3, { ppid: 50, lstart: start }],
    [4, { ppid: 50, lstart: 'Tue Dec  1 08:00:00 2026' }],
    [5, { ppid: 50, lstart: start }],
    [6, { ppid: 50, lstart: start }],
  ])
  const rec = (pid: number, sessionId: string, extra: Partial<RegistryRecord> = {}): RegistryRecord => ({
    pid,
    sessionId,
    procStart: start,
    ...extra,
  })

  it('terminal, Wally, autre ; statut et attente', () => {
    const states = computeLiveStates(
      [
        rec(1, 'terminal', { entrypoint: 'cli', status: 'waiting', waitingFor: 'permission prompt' }),
        rec(2, 'wally', { entrypoint: 'sdk-ts', status: 'busy' }),
        rec(3, 'script', { entrypoint: 'sdk-cli', status: 'idle', waitingFor: 'ignoré hors attente' }),
      ],
      probes,
      SELF,
    )
    expect(states.get('terminal')).toEqual({
      holder: 'terminal',
      status: 'waiting',
      waitingFor: 'permission prompt',
      pid: 1,
    })
    expect(states.get('wally')).toEqual({ holder: 'wally', status: 'busy', pid: 2 })
    expect(states.get('script')).toEqual({ holder: 'other', status: 'idle', pid: 3 })
  })

  it('écarte pid recyclé, processus mort, réserve, job parké, procStart absent', () => {
    const states = computeLiveStates(
      [
        rec(4, 'recycle', { entrypoint: 'cli' }),
        rec(99, 'mort', { entrypoint: 'cli' }),
        rec(5, 'reserve', { spare: true }),
        rec(6, 'parke', { parkedJobId: 'job-1', entrypoint: 'cli' }),
        { pid: 1, sessionId: 'sans-date', entrypoint: 'cli' },
      ],
      probes,
      SELF,
    )
    expect(states.size).toBe(0)
  })

  it('statut absent ou inconnu → au repos ; deux processus sur une session : le terminal passe devant', () => {
    const states = computeLiveStates(
      [
        rec(2, 'partagee', { entrypoint: 'sdk-ts', status: 'busy', statusUpdatedAt: 20 }),
        rec(1, 'partagee', { entrypoint: 'cli', statusUpdatedAt: 10 }),
        rec(3, 'neuve', { entrypoint: 'sdk-cli', status: 'bizarre' }),
      ],
      probes,
      SELF,
    )
    expect(states.get('partagee')).toEqual({ holder: 'terminal', status: 'idle', pid: 1 })
    expect(states.get('neuve')?.status).toBe('idle')
  })
})

describe('lecture du registre', () => {
  it('ne lit que <pid>.json (jamais les .key) et relit un fichier déchiré', async () => {
    const dir = join(temp, 'lecture')
    rmSync(dir, { recursive: true, force: true })
    execFileSync('/bin/mkdir', ['-p', dir])
    writeFileSync(join(dir, '123.json'), JSON.stringify({ pid: 123, sessionId: 's1' }))
    writeFileSync(join(dir, '456.json'), '{"pid":456,"sessionId":"s2"') // réécriture en cours
    writeFileSync(join(dir, '789.abcdef.key'), 'secret')
    writeFileSync(join(dir, 'notes.json'), JSON.stringify({ pid: 1, sessionId: 'x' }))
    writeFileSync(join(dir, '321.json'), JSON.stringify({ pid: 'pas un nombre', sessionId: 's3' }))
    setTimeout(() => writeFileSync(join(dir, '456.json'), JSON.stringify({ pid: 456, sessionId: 's2' })), 15)
    const records = await readRegistry(dir, 40)
    expect(records.map((r) => r.sessionId).sort()).toEqual(['s1', 's2'])
  })

  it('dossier absent : aucun enregistrement', async () => {
    expect(await readRegistry(join(temp, 'absent'))).toEqual([])
  })

  it('sonde ps : ppid et date de démarrage identiques à ceux du CLI', async () => {
    const probes = await probeProcesses([process.pid, 999_999])
    const self = probes.get(process.pid)
    expect(self?.ppid).toBe(process.ppid)
    expect(self?.lstart.replace(/\s+/g, ' ')).toBe(lstartOf(process.pid).replace(/\s+/g, ' '))
    expect(probes.has(999_999)).toBe(false)
  })
})

describe('LiveRegistry', () => {
  it('signale l’apparition puis la disparition d’une session vivante', async () => {
    const dir = join(temp, 'suivi')
    execFileSync('/bin/mkdir', ['-p', dir])
    // `selfPid` = parent du processus de test : il passe pour un enfant de Wally.
    const registry = new LiveRegistry(() => dir, process.ppid, 200)
    const changes: string[][] = []
    registry.on('changed', (ids) => changes.push(ids))
    await registry.start()
    try {
      expect(registry.get('session-test')).toBeUndefined()
      const file = join(dir, `${process.pid}.json`)
      writeFileSync(
        file,
        JSON.stringify({
          pid: process.pid,
          sessionId: 'session-test',
          procStart: lstartOf(process.pid),
          entrypoint: 'sdk-ts',
          status: 'busy',
        }),
      )
      await waitFor(() => registry.get('session-test') !== undefined)
      expect(registry.get('session-test')).toEqual({ holder: 'wally', status: 'busy', pid: process.pid })
      unlinkSync(file)
      await waitFor(() => registry.get('session-test') === undefined)
      expect(changes.flat().filter((id) => id === 'session-test')).toHaveLength(2)
    } finally {
      registry.stop()
    }
  })
})

describe('registre : entrées hostiles', () => {
  it('ignore un fichier trop gros', async () => {
    const dir = join(temp, 'gros')
    mkdirSync(dir)
    writeFileSync(join(dir, '1.json'), JSON.stringify({ pid: 1, sessionId: 'a', pad: 'x'.repeat(200_000) }))
    writeFileSync(join(dir, '2.json'), JSON.stringify({ pid: 2, sessionId: 'b' }))
    expect((await readRegistry(dir)).map((r) => r.sessionId)).toEqual(['b'])
  })

  it('ignore une fifo nommée comme un enregistrement', async () => {
    const dir = join(temp, 'fifo')
    mkdirSync(dir)
    writeFileSync(join(dir, '2.json'), JSON.stringify({ pid: 2, sessionId: 'b' }))
    execFileSync('mkfifo', [join(dir, '3.json')])
    expect((await readRegistry(dir)).map((r) => r.sessionId)).toEqual(['b'])
  })

  it('tronque waitingFor', () => {
    const probes = new Map([[7, { ppid: 1, lstart: 'x' }]])
    const states = computeLiveStates(
      [{ pid: 7, sessionId: 's', procStart: 'x', status: 'waiting', waitingFor: 'a'.repeat(5000) }],
      probes,
      99,
    )
    expect(states.get('s')?.waitingFor?.length).toBeLessThanOrEqual(201)
  })
})
