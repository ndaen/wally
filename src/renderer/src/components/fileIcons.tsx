import {
  Braces,
  File,
  FileCode,
  FileCog,
  FileImage,
  FileLock,
  FileTerminal,
  FileText,
  type LucideIcon,
} from 'lucide-react'
import { baseName } from '../lib/path'

const CODE = new Set(
  (
    'ts tsx mts cts js jsx mjs cjs py rb go rs swift kt kts java c h cpp hpp cc cs php lua vue svelte astro ' +
    'html htm css scss sass less sql graphql gql proto prisma dart scala ex exs erl clj hs ml zig'
  ).split(' '),
)
const DATA = new Set('json jsonc json5 jsonl ndjson yml yaml toml xml plist csv tsv'.split(' '))
const TEXT = new Set('md mdx markdown txt rst adoc org log'.split(' '))
const IMAGE = new Set('png jpg jpeg gif webp svg avif ico bmp heic tiff'.split(' '))
const SHELL = new Set('sh bash zsh fish ps1 command'.split(' '))
const LOCK = /(?:\.lock|-lock\.json|\.lockb)$/

/** Icône et teinte d'un fichier d'après son nom (les JSON en ambre, comme sur la maquette). */
export function fileIcon(path: string): { Icon: LucideIcon; tint: string } {
  const name = baseName(path).toLowerCase()
  if (LOCK.test(name)) return { Icon: FileLock, tint: 'text-ink-faint' }
  if (name.startsWith('.') && !name.slice(1).includes('.')) return { Icon: FileCog, tint: 'text-ink-muted' }
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
  if (DATA.has(ext)) return { Icon: Braces, tint: 'text-warn/80' }
  if (CODE.has(ext)) return { Icon: FileCode, tint: 'text-ink-muted' }
  if (TEXT.has(ext)) return { Icon: FileText, tint: 'text-ink-muted' }
  if (IMAGE.has(ext)) return { Icon: FileImage, tint: 'text-accent-ink/70' }
  if (SHELL.has(ext)) return { Icon: FileTerminal, tint: 'text-ink-muted' }
  return { Icon: File, tint: 'text-ink-muted' }
}
