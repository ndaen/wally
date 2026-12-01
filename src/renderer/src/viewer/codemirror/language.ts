import { LanguageDescription, type LanguageSupport } from '@codemirror/language'
import { languages } from '@codemirror/language-data'

/**
 * Grammaire d'un fichier d'après son nom (`@codemirror/language-data`), chargée à la demande :
 * chaque langage est un morceau séparé du bundle.
 */

/** Extensions et noms que `language-data` ne connaît pas, vers le nom d'un langage qu'il connaît. */
const EXTRA_EXTENSIONS: Record<string, string> = {
  jsonc: 'JSON',
  json5: 'JSON',
  jsonl: 'JSON',
  ndjson: 'JSON',
  webmanifest: 'JSON',
  mdx: 'Markdown',
  zsh: 'Shell',
  fish: 'Shell',
  command: 'Shell',
  plist: 'XML',
  entitlements: 'XML',
  storyboard: 'XML',
  xib: 'XML',
  conf: 'Properties files',
  cfg: 'Properties files',
  xcconfig: 'Properties files',
}

const EXTRA_NAMES: Array<[RegExp, string]> = [
  [/^\.(zshrc|zprofile|zshenv|bashrc|bash_profile|profile)$/, 'Shell'],
  [/^\.env(\..+)?$/, 'Properties files'],
  [/^\.(npmrc|editorconfig|gitconfig)$/, 'Properties files'],
  [/^\.(prettierrc|eslintrc|babelrc|swcrc)$/, 'JSON'],
  [/^(Brewfile|Gemfile|Podfile|Rakefile|Fastfile)$/, 'Ruby'],
]

export function describeLanguage(filename: string): LanguageDescription | null {
  const known = LanguageDescription.matchFilename(languages, filename)
  if (known) return known
  const dot = filename.lastIndexOf('.')
  const ext = dot > 0 ? filename.slice(dot + 1).toLowerCase() : ''
  const name = EXTRA_EXTENSIONS[ext] ?? EXTRA_NAMES.find(([re]) => re.test(filename))?.[1]
  return name ? (languages.find((l) => l.name === name) ?? null) : null
}

/**
 * Markdown : blocs de code colorés selon leur langage, et en-tête YAML (`---` … `---`) lu comme du
 * YAML, au lieu d'un titre souligné comme le voudrait CommonMark.
 */
async function loadMarkdown(): Promise<LanguageSupport> {
  const [{ markdown }, { yamlFrontmatter }] = await Promise.all([
    import('@codemirror/lang-markdown'),
    import('@codemirror/lang-yaml'),
  ])
  return yamlFrontmatter({ content: markdown({ codeLanguages: languages }) })
}

/** Le support du langage, ou `null` si le fichier n'en a pas (ou si le chargement échoue). */
export async function loadLanguage(filename: string): Promise<LanguageSupport | null> {
  const description = describeLanguage(filename)
  if (!description) return null
  try {
    return await (description.name === 'Markdown' ? loadMarkdown() : description.load())
  } catch {
    return null
  }
}
