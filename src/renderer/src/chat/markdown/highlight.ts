import { useEffect, useMemo, useState } from 'react'
import type { HighlighterCore, LanguageInput, ThemedToken, ThemeRegistration } from 'shiki/core'

/**
 * Coloration syntaxique par Shiki, chargée à la demande :
 * - un seul highlighter pour toute l'app, créé au premier bloc de code rencontré ;
 * - moteur d'expressions régulières JavaScript (pas de WebAssembly : la CSP n'a pas `wasm-unsafe-eval`) ;
 * - chaque grammaire est un morceau séparé du bundle, chargé quand un bloc la demande ;
 * - résultats en cache, pour qu'un bloc remonté par la liste virtualisée s'affiche coloré tout de suite.
 */

const THEME_NAME = 'wally-dark'

/** Thème sombre accordé à la palette de la maquette (violet, bleu, vert, ambre, sarcelle). */
const THEME: ThemeRegistration = {
  name: THEME_NAME,
  type: 'dark',
  colors: { 'editor.background': '#17181b', 'editor.foreground': '#c3c5cb' },
  tokenColors: [
    {
      scope: ['comment', 'punctuation.definition.comment'],
      settings: { foreground: '#6c6f77', fontStyle: 'italic' },
    },
    {
      scope: [
        'keyword',
        'storage',
        'keyword.control',
        'keyword.operator.new',
        'keyword.operator.expression',
        'variable.language',
      ],
      settings: { foreground: '#b7aaff' },
    },
    { scope: ['punctuation', 'meta.brace', 'keyword.operator'], settings: { foreground: '#8b8e95' } },
    {
      scope: ['string', 'punctuation.definition.string', 'markup.inline.raw'],
      settings: { foreground: '#8fc79a' },
    },
    { scope: ['string.regexp', 'constant.character.escape'], settings: { foreground: '#e0939a' } },
    {
      scope: [
        'constant.numeric',
        'constant.language',
        'constant.character',
        'constant.other',
        'support.constant',
      ],
      settings: { foreground: '#d9ab5f' },
    },
    {
      scope: ['entity.name.function', 'support.function', 'variable.function', 'meta.function-call.generic'],
      settings: { foreground: '#9cc2f7' },
    },
    {
      scope: [
        'entity.name.type',
        'entity.name.class',
        'support.type',
        'support.class',
        'entity.other.inherited-class',
      ],
      settings: { foreground: '#7fcfc4' },
    },
    { scope: ['entity.name.tag'], settings: { foreground: '#e0939a' } },
    { scope: ['entity.other.attribute-name'], settings: { foreground: '#d9ab5f' } },
    {
      scope: [
        'variable.other.property',
        'support.type.property-name',
        'meta.object-literal.key',
        'variable.other.object.property',
      ],
      settings: { foreground: '#cfd1d7' },
    },
    { scope: ['variable.parameter'], settings: { foreground: '#d7d8dc' } },
    {
      scope: ['markup.heading', 'entity.name.section'],
      settings: { foreground: '#b7aaff', fontStyle: 'bold' },
    },
    { scope: ['markup.bold'], settings: { fontStyle: 'bold' } },
    { scope: ['markup.italic'], settings: { fontStyle: 'italic' } },
    { scope: ['markup.inserted', 'punctuation.definition.inserted'], settings: { foreground: '#7dc38d' } },
    { scope: ['markup.deleted', 'punctuation.definition.deleted'], settings: { foreground: '#d58a91' } },
    { scope: ['markup.changed', 'punctuation.definition.changed'], settings: { foreground: '#d3a351' } },
    {
      scope: ['meta.diff.header', 'meta.diff.range', 'meta.diff.index'],
      settings: { foreground: '#8e7be9' },
    },
  ],
}

/** Grammaires disponibles ; les imports littéraux permettent à Vite d'en faire des morceaux séparés. */
const LANGS: Record<string, LanguageInput> = {
  typescript: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  jsonc: () => import('shiki/langs/jsonc.mjs'),
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  shellsession: () => import('shiki/langs/shellsession.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  lua: () => import('shiki/langs/lua.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  svelte: () => import('shiki/langs/svelte.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  ini: () => import('shiki/langs/ini.mjs'),
  dotenv: () => import('shiki/langs/dotenv.mjs'),
  docker: () => import('shiki/langs/docker.mjs'),
  make: () => import('shiki/langs/make.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  graphql: () => import('shiki/langs/graphql.mjs'),
  prisma: () => import('shiki/langs/prisma.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  'objective-c': () => import('shiki/langs/objective-c.mjs'),
  applescript: () => import('shiki/langs/applescript.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
}

const ALIASES: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  node: 'javascript',
  json5: 'jsonc',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  shell: 'shellscript',
  console: 'shellsession',
  terminal: 'shellsession',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  kt: 'kotlin',
  'c++': 'cpp',
  cs: 'csharp',
  htm: 'html',
  svg: 'xml',
  plist: 'xml',
  yml: 'yaml',
  env: 'dotenv',
  dockerfile: 'docker',
  makefile: 'make',
  md: 'markdown',
  gql: 'graphql',
  patch: 'diff',
  objc: 'objective-c',
  ps1: 'powershell',
}

/** Nom de grammaire Shiki pour l'étiquette d'un bloc de code, ou `null` si on ne la colore pas. */
export function resolveLanguage(lang: string | undefined): string | null {
  if (!lang) return null
  const id = lang.trim().toLowerCase()
  const canonical = ALIASES[id] ?? id
  return canonical in LANGS ? canonical : null
}

/** Au-delà, le bloc reste en texte simple : la tokenisation se fait sur le fil de l'interface. */
const MAX_CODE_LENGTH = 50_000
const MAX_CACHE = 400

let highlighter: Promise<HighlighterCore> | null = null
const loadingLangs = new Map<string, Promise<void>>()
const cache = new Map<string, ThemedToken[][]>()

function getHighlighter(): Promise<HighlighterCore> {
  highlighter ??= Promise.all([import('shiki/core'), import('shiki/engine/javascript')]).then(
    ([core, engine]) =>
      core.createHighlighterCore({
        themes: [THEME],
        langs: [],
        engine: engine.createJavaScriptRegexEngine({ forgiving: true }),
      }),
  )
  return highlighter
}

function remember(key: string, tokens: ThemedToken[][]): void {
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, tokens)
}

async function highlight(key: string, code: string, lang: string): Promise<ThemedToken[][]> {
  const hit = cache.get(key)
  if (hit) return hit
  const instance = await getHighlighter()
  if (!instance.getLoadedLanguages().includes(lang)) {
    let loading = loadingLangs.get(lang)
    if (!loading) {
      const input = LANGS[lang]
      if (!input) throw new Error(`Langage inconnu : ${lang}`)
      loading = instance.loadLanguage(input)
      loadingLangs.set(lang, loading)
      loading.catch(() => loadingLangs.delete(lang))
    }
    await loading
  }
  const tokens = instance.codeToTokensBase(code, { lang, theme: THEME_NAME })
  remember(key, tokens)
  return tokens
}

/** Lignes de jetons colorés, `null` tant que la coloration n'est pas prête (ou pas prévue). */
export function useHighlighted(code: string, lang: string | undefined): ThemedToken[][] | null {
  const id = resolveLanguage(lang)
  const key = useMemo(() => (id && code.length <= MAX_CODE_LENGTH ? `${id}\u0000${code}` : null), [id, code])
  const [state, setState] = useState<{ key: string; tokens: ThemedToken[][] } | null>(null)

  useEffect(() => {
    if (!key || !id || cache.has(key)) return
    let alive = true
    highlight(key, code, id).then(
      (tokens) => {
        if (alive) setState({ key, tokens })
      },
      () => {},
    )
    return () => {
      alive = false
    }
  }, [key, id, code])

  if (!key) return null
  return cache.get(key) ?? (state?.key === key ? state.tokens : null)
}
