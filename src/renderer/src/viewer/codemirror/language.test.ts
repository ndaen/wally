import { describe, expect, it } from 'vitest'
import { describeLanguage } from './language'

const name = (filename: string) => describeLanguage(filename)?.name ?? null

describe('describeLanguage', () => {
  it('reconnaît les fichiers courants', () => {
    expect(name('index.ts')).toBe('TypeScript')
    expect(name('App.tsx')).toBe('TSX')
    expect(name('package.json')).toBe('JSON')
    expect(name('README.md')).toBe('Markdown')
    expect(name('Dockerfile')).toBe('Dockerfile')
  })
  it('complète language-data', () => {
    expect(name('tsconfig.jsonc')).toBe('JSON')
    expect(name('session.jsonl')).toBe('JSON')
    expect(name('guide.mdx')).toBe('Markdown')
    expect(name('install.zsh')).toBe('Shell')
    expect(name('.zshrc')).toBe('Shell')
    expect(name('.env.local')).toBe('Properties files')
    expect(name('Info.plist')).toBe('XML')
    expect(name('Brewfile')).toBe('Ruby')
  })
  it('rien pour un fichier inconnu', () => {
    expect(name('notes')).toBeNull()
    expect(name('data.bin')).toBeNull()
  })
})
