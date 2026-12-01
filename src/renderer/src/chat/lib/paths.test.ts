import { describe, expect, it } from 'vitest'
import { detectPath, linkify, looksLikePath, resolvePath, shortenPath, trimUrl } from './paths'

/** Ne garde que les liens, pour des attentes lisibles. */
const links = (text: string) =>
  linkify(text)
    .filter((s) => s.kind !== 'text')
    .map((s) =>
      s.kind === 'path' ? `${s.path}${s.line ? `@${s.line}` : ''}` : s.kind === 'url' ? s.href : '',
    )

describe('looksLikePath', () => {
  it('chemins absolus : deux segments au moins, ou une extension', () => {
    expect(looksLikePath('/Users/ndaen/app-idea/wally')).toBe(true)
    expect(looksLikePath('/etc/hosts')).toBe(true)
    expect(looksLikePath('/notes.txt')).toBe(true)
    expect(looksLikePath('/compact')).toBe(false)
    expect(looksLikePath('/1/2')).toBe(false)
  })
  it('~/… et ./…, ../…', () => {
    expect(looksLikePath('~/app-idea/wally/docs/spec.md')).toBe(true)
    expect(looksLikePath('~/.claude')).toBe(true)
    expect(looksLikePath('./scripts/build')).toBe(true)
    expect(looksLikePath('../shared/model.ts')).toBe(true)
    expect(looksLikePath('~')).toBe(false)
  })
  it('relatifs : un dossier et une extension', () => {
    expect(looksLikePath('src/main/index.ts')).toBe(true)
    expect(looksLikePath('app/[id]/page.tsx')).toBe(true)
    expect(looksLikePath('src/.env')).toBe(true)
    expect(looksLikePath('docs/maquette-validée.png')).toBe(true)
    expect(looksLikePath('and/or')).toBe(false)
    expect(looksLikePath('TCP/IP')).toBe(false)
    expect(looksLikePath('src/components/')).toBe(false)
    expect(looksLikePath('github.com/anthropics/claude-code.git')).toBe(false)
    expect(looksLikePath('1.5/2.0')).toBe(false)
  })
  it('noms seuls : extensions connues, pas les bibliothèques ni le code', () => {
    expect(looksLikePath('package.json')).toBe(true)
    expect(looksLikePath('README.md')).toBe(true)
    expect(looksLikePath('App.js', { prose: false })).toBe(true)
    expect(looksLikePath('App.js')).toBe(false)
    expect(looksLikePath('Makefile')).toBe(true)
    expect(looksLikePath('.gitignore')).toBe(true)
    expect(looksLikePath('.env.local')).toBe(true)
    expect(looksLikePath('Next.js')).toBe(false)
    expect(looksLikePath('console.log')).toBe(false)
    expect(looksLikePath('process.env')).toBe(false)
    expect(looksLikePath('example.com')).toBe(false)
    expect(looksLikePath('v1.2')).toBe(false)
    expect(looksLikePath('3.14')).toBe(false)
    expect(looksLikePath('.NET')).toBe(false)
  })
})

describe('linkify', () => {
  it('rend le texte intact une fois recollé', () => {
    const text = 'Voir (src/main/index.ts:12), puis https://example.com/a_(b). Fin.'
    expect(
      linkify(text)
        .map((s) => s.text)
        .join(''),
    ).toBe(text)
  })
  it('URL : ponctuation finale retirée, parenthèses équilibrées gardées', () => {
    expect(links('Doc : https://nextjs.org/docs/app.')).toEqual(['https://nextjs.org/docs/app'])
    expect(links('(https://fr.wikipedia.org/wiki/Diff_(Unix))')).toEqual([
      'https://fr.wikipedia.org/wiki/Diff_(Unix)',
    ])
  })
  it('un chemin dans une URL reste dans l’URL', () => {
    expect(links('https://github.com/x/y/blob/main/src/index.ts')).toEqual([
      'https://github.com/x/y/blob/main/src/index.ts',
    ])
  })
  it('suffixes de ligne : :42, :42:7, #L42, (12,7)', () => {
    expect(links('Erreur dans src/a.ts:42:7 et src/b.ts#L10-L20')).toEqual(['src/a.ts@42', 'src/b.ts@10'])
    expect(links('src/app/api/users/route.ts(14,7): error TS2304')).toEqual(['src/app/api/users/route.ts@14'])
    const [first] = linkify('src/a.ts:12:const x = 1')
    expect(first).toEqual({ kind: 'path', text: 'src/a.ts:12', path: 'src/a.ts', line: 12 })
  })
  it('ponctuation, guillemets, élision, mention @', () => {
    expect(links('J’ai lu l’index.ts, « docs/spec.md » et `CLAUDE.md`.')).toEqual([
      'index.ts',
      'docs/spec.md',
      'CLAUDE.md',
    ])
    expect(links('Regarde @src/renderer/src/App.tsx')).toEqual(['src/renderer/src/App.tsx'])
    expect(links('[src/a.ts](lien)')).toEqual(['src/a.ts'])
  })
  it('ne prend pas les faux amis', () => {
    expect(links('Avec Next.js et Node.js, A/B testing, 1/2, et/ou, e.g. la commande /compact.')).toEqual([])
    expect(links('Écris à ada@example.org ou va sur example.com')).toEqual([])
  })
  it('dans la prose, « Auth.js » est une bibliothèque, pas un fichier', () => {
    expect(links('La doc d’Auth.js et celle de Vue.js recommandent App.config.js.')).toEqual([
      'App.config.js',
    ])
    expect(links('Ouvre index.js puis App.tsx.')).toEqual(['index.js', 'App.tsx'])
  })
  it('absolus et ~/ au milieu d’une phrase', () => {
    expect(
      links('Fichier /Users/ndaen/app-idea/wally/src/main/index.ts modifié, voir ~/.claude/settings.json.'),
    ).toEqual(['/Users/ndaen/app-idea/wally/src/main/index.ts', '~/.claude/settings.json'])
  })
})

describe('trimUrl', () => {
  it('retire la ponctuation et les fermantes orphelines', () => {
    expect(trimUrl('https://a.b/c).')).toBe('https://a.b/c')
    expect(trimUrl('https://a.b/c?d=1,')).toBe('https://a.b/c?d=1')
    expect(trimUrl('https://a.b/(c)')).toBe('https://a.b/(c)')
  })
})

describe('detectPath', () => {
  it('le texte entier doit être un chemin', () => {
    expect(detectPath('src/lib/session.ts')).toEqual({ path: 'src/lib/session.ts' })
    expect(detectPath(' src/lib/session.ts:30 ')).toEqual({ path: 'src/lib/session.ts', line: 30 })
    expect(detectPath('validateSession')).toBeNull()
    expect(detectPath('res.json()')).toBeNull()
    expect(detectPath('npm run build')).toBeNull()
  })
  it('en code en ligne, un nom capitalisé en .js reste un fichier', () => {
    expect(detectPath('App.js')).toEqual({ path: 'App.js' })
    expect(detectPath('Next.js')).toBeNull()
  })
})

describe('resolvePath', () => {
  const cwd = '/Users/ndaen/dev/horizon-web'
  it('relatif → absolu depuis le dossier de la session', () => {
    expect(resolvePath('src/a.ts', cwd)).toBe('/Users/ndaen/dev/horizon-web/src/a.ts')
    expect(resolvePath('./src/../docs/b.md', cwd)).toBe('/Users/ndaen/dev/horizon-web/docs/b.md')
    expect(resolvePath('../autre/c.ts', cwd)).toBe('/Users/ndaen/dev/autre/c.ts')
  })
  it('absolu normalisé, ~/ laissé au processus principal', () => {
    expect(resolvePath('/tmp//x/./y.txt', cwd)).toBe('/tmp/x/y.txt')
    expect(resolvePath('~/notes.md', cwd)).toBe('~/notes.md')
  })
})

describe('shortenPath', () => {
  const cwd = '/Users/ndaen/dev/horizon-web'
  it('relatif au projet, sinon ~/…, sinon tel quel', () => {
    expect(shortenPath('/Users/ndaen/dev/horizon-web/src/a.ts', cwd)).toBe('src/a.ts')
    expect(shortenPath('/Users/ndaen/.claude/settings.json', cwd)).toBe('~/.claude/settings.json')
    expect(shortenPath('/etc/hosts', cwd)).toBe('/etc/hosts')
    expect(shortenPath('src/a.ts', cwd)).toBe('src/a.ts')
  })
})
