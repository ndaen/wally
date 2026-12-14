import { describe, expect, it } from 'vitest'
import { childEnv } from './childEnv'

describe('childEnv', () => {
  it('retire le jeton Claude et garde le reste', () => {
    const env = childEnv({ CLAUDE_CODE_OAUTH_TOKEN: 'secret', PATH: '/bin', HOME: '/h' })
    expect(env).toEqual({ PATH: '/bin', HOME: '/h' })
  })

  it('ne modifie pas l’environnement reçu', () => {
    const base = { CLAUDE_CODE_OAUTH_TOKEN: 'secret' }
    childEnv(base)
    expect(base.CLAUDE_CODE_OAUTH_TOKEN).toBe('secret')
  })
})
