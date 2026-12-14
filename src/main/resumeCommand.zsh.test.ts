import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resumeCommand } from '../renderer/src/lib/format'

describe('resumeCommand dans zsh', () => {
  it.each(['a\u001b[31mb', "a'b\u001bc", 'a\u009bb', 'a\u2028b'])(
    'atteint le dossier %j tel quel',
    (name) => {
      const base = realpathSync(mkdtempSync(join(tmpdir(), 'wally-')))
      try {
        const dir = join(base, name)
        mkdirSync(dir)
        const cmd = resumeCommand(dir, 'abc').replace('&& claude --resume', '&& pwd #')
        expect(execFileSync('/bin/zsh', ['-c', cmd]).toString().trim()).toBe(dir)
      } finally {
        rmSync(base, { recursive: true, force: true })
      }
    },
  )
})
