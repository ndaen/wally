import type { Diagnostic } from '@shared/ipc'
import { describe, expect, it } from 'vitest'
import { setupIssue } from './diagnostic'

const diag = (version: string | null, auth: Diagnostic['auth']): Diagnostic => ({
  appVersion: '1.9.0',
  electronVersion: '45.0.0',
  platform: 'darwin-arm64',
  tokenPresent: false,
  cli: { path: '/x/claude', version },
  auth,
})

describe('setupIssue', () => {
  it('ne signale que ce qui est certain', () => {
    expect(setupIssue(null)).toBeNull()
    expect(setupIssue(diag('2.1.0', 'connected'))).toBeNull()
    expect(setupIssue(diag('2.1.0', 'unknown'))).toBeNull()
    expect(setupIssue(diag('2.1.0', 'disconnected'))).toBe('disconnected')
    expect(setupIssue(diag(null, 'unknown'))).toBe('missing')
  })
})
