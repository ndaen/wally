import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ConversationWatcher, ProjectsWatcher, type SessionTouch, sessionOfPath } from './watch'

const ID = '11111111-2222-4333-8444-555555555555'
const temp = mkdtempSync(join(tmpdir(), 'wally-watch-'))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const waitFor = async (check: () => boolean, timeoutMs = 4000) => {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('délai dépassé')
    await sleep(20)
  }
}

describe('sessionOfPath', () => {
  it('reconnaît le JSONL d’une session et les fichiers de son dossier', () => {
    expect(sessionOfPath(`-Users-demo-p/${ID}.jsonl`)).toEqual({ folder: '-Users-demo-p', sessionId: ID })
    expect(sessionOfPath(`-Users-demo-p/${ID}/subagents/agent-a1.jsonl`)).toEqual({
      folder: '-Users-demo-p',
      sessionId: ID,
    })
    expect(sessionOfPath(`-Users-demo-p/${ID}/archived.json`)).toEqual({
      folder: '-Users-demo-p',
      sessionId: ID,
    })
  })

  it('ignore claude-mem, les sorties déportées, memory/ et le reste', () => {
    expect(sessionOfPath(`-Users-ndaen--claude-mem-observer-sessions/${ID}.jsonl`)).toBeNull()
    expect(sessionOfPath(`-Users-demo-p/${ID}/tool-results/x.txt`)).toBeNull()
    expect(sessionOfPath('-Users-demo-p/memory/MEMORY.md')).toBeNull()
    expect(sessionOfPath('-Users-demo-p')).toBeNull()
    expect(sessionOfPath('-Users-demo-p/sessions-index.json')).toBeNull()
    expect(sessionOfPath('.DS_Store')).toBeNull()
  })
})

describe('ConversationWatcher', () => {
  it('signale les ajouts au JSONL, regroupe les écritures rapprochées, puis les sous-agents', async () => {
    const dir = join(temp, 'conversation')
    mkdirSync(join(dir, ID), { recursive: true })
    const file = join(dir, `${ID}.jsonl`)
    writeFileSync(file, '{"type":"user"}\n')
    let changes = 0
    const watcher = new ConversationWatcher(file, join(dir, ID), () => changes++, 100, 300)
    watcher.start()
    try {
      await sleep(150)
      // Trois lots à quelques ms d'écart (comme le CLI en fin de tour) : un seul recalcul.
      appendFileSync(file, '{"type":"assistant"}\n')
      appendFileSync(file, '{"type":"last-prompt"}\n')
      appendFileSync(file, '{"type":"ai-title"}\n')
      await waitFor(() => changes >= 1)
      await sleep(250)
      expect(changes).toBe(1)

      // Le dossier subagents/ naît après le début du suivi : le stat de secours le rattrape.
      mkdirSync(join(dir, ID, 'subagents'))
      writeFileSync(join(dir, ID, 'subagents', 'agent-a1.jsonl'), '{"type":"user"}\n')
      await waitFor(() => changes >= 2)
    } finally {
      watcher.stop()
    }
    const after = changes
    appendFileSync(file, '{"type":"user"}\n')
    await sleep(500)
    expect(changes).toBe(after)
  })
})

describe('ProjectsWatcher', () => {
  it('signale la session touchée, jamais claude-mem', async () => {
    const root = join(temp, 'projects')
    mkdirSync(join(root, '-Users-demo-p'), { recursive: true })
    mkdirSync(join(root, '-Users-demo--claude-mem-observer-sessions'), { recursive: true })
    const touches: SessionTouch[] = []
    const watcher = new ProjectsWatcher(
      root,
      (t) => touches.push(t),
      () => {},
      100,
    )
    expect(watcher.start()).toBe(true)
    try {
      await sleep(200) // FSEvents démarre de façon asynchrone
      writeFileSync(join(root, '-Users-demo--claude-mem-observer-sessions', `${ID}.jsonl`), '{}\n')
      writeFileSync(join(root, '-Users-demo-p', `${ID}.jsonl`), '{}\n')
      appendFileSync(join(root, '-Users-demo-p', `${ID}.jsonl`), '{}\n')
      await waitFor(() => touches.length >= 1)
      await sleep(300)
      expect(touches).toEqual([{ folder: '-Users-demo-p', sessionId: ID }])
    } finally {
      watcher.stop()
    }
  })

  it('dossier absent : start() renvoie false sans lever', () => {
    expect(
      new ProjectsWatcher(
        join(temp, 'absent'),
        () => {},
        () => {},
      ).start(),
    ).toBe(false)
  })
})
