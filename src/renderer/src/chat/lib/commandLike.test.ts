import { describe, expect, it } from 'vitest'
import { isCommand, shellCommandOf } from './commandLike'

describe('isCommand', () => {
  it.each([
    'npm run dev',
    'git status',
    'cd ~/app',
    './scripts/publish-draft.sh 1.5.2',
    './run.sh',
    '  npx vitest  ',
  ])('reconnaît %s', (t) => expect(isCommand(t)).toBe(true))
  it.each([
    'npm',
    'src/main/index.ts',
    './README.md',
    'https://x.dev/a',
    'npm run\ndev',
    'useState',
    '',
    'le cat dort',
  ])('refuse %s', (t) => expect(isCommand(t)).toBe(false))
})

describe('shellCommandOf', () => {
  it('retire le $ de tête et les sauts finaux', () => {
    expect(shellCommandOf('$ npm test\n', 'bash')).toBe('npm test')
  })
  it('garde un commentaire de tête, qui n’est pas une commande', () => {
    expect(shellCommandOf('# install\nnpm i', 'bash')).toBe('# install\nnpm i')
    expect(isCommand(shellCommandOf('# rm -rf x', 'bash') ?? '')).toBe(false)
  })
  it('retire chaque $ de tête d’un bloc à plusieurs invites', () => {
    expect(shellCommandOf('$ npm install\n$ npm test', 'sh')).toBe('npm install\nnpm test')
  })
  it('garde le multi-ligne', () => {
    expect(shellCommandOf('cd a\nnpm i\n', 'sh')).toBe('cd a\nnpm i')
  })
  it('refuse un autre langage ou aucun', () => {
    expect(shellCommandOf('npm test', 'ts')).toBeNull()
    expect(shellCommandOf('npm test', undefined)).toBeNull()
  })
})
