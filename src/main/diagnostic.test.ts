import { describe, expect, it } from 'vitest'
import { cliCandidates, pickCliPath } from './diagnostic'

describe('chemin du CLI', () => {
  it('cherche dans l’ordre : variable, installeur officiel, installation locale, Homebrew, /usr/local', () => {
    expect(cliCandidates('/Users/x', { WALLY_CLAUDE_CLI: '/opt/claude' })).toEqual([
      '/opt/claude',
      '/Users/x/.local/bin/claude',
      '/Users/x/.claude/local/claude',
      '/opt/homebrew/bin/claude',
      '/usr/local/bin/claude',
    ])
    expect(cliCandidates('/Users/x', {})[0]).toBe('/Users/x/.local/bin/claude')
  })

  it('prend le premier qui existe, sinon le premier candidat', () => {
    const candidates = cliCandidates('/Users/x', {})
    expect(pickCliPath(candidates, (p) => p === '/opt/homebrew/bin/claude')).toBe('/opt/homebrew/bin/claude')
    expect(pickCliPath(candidates, () => false)).toBe('/Users/x/.local/bin/claude')
  })
})
