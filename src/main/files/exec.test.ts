import { afterEach, describe, expect, it } from 'vitest'
import { run } from './exec'

describe('run : environnement', () => {
  const saved = process.env.CLAUDE_CODE_OAUTH_TOKEN
  afterEach(() => {
    if (saved === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN
    else process.env.CLAUDE_CODE_OAUTH_TOKEN = saved
  })

  it("sans `env`, l'enfant ne voit pas le jeton OAuth", async () => {
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'secret-test'
    const r = await run('/usr/bin/env', [])
    expect(r.stdout.toString()).not.toContain('CLAUDE_CODE_OAUTH_TOKEN')
    expect(r.stdout.toString()).toContain('PATH=')
  })

  it('un `env` explicite est respecté', async () => {
    const r = await run('/usr/bin/env', [], { env: { FOO: 'bar' } })
    expect(r.stdout.toString().trim()).toBe('FOO=bar')
  })
})
