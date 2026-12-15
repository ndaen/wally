import type { Element, ElementContent } from 'hast'
import { Check, Image as ImageIcon } from 'lucide-react'
import { createContext, memo, type ReactNode, useContext, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { isCommand } from '../lib/commandLike'
import { isAutoLoadedImage } from '../lib/format'
import { detectPath } from '../lib/paths'
import { remarkFilePaths } from '../lib/remarkFilePaths'
import { remarkFrenchSpacing } from '../lib/typography'
import { cx, ExternalLink, FileLink } from '../ui'
import { CodeBlock, MermaidBlock } from './CodeBlock'
import { InlineCommand } from './CommandActions'
import { HTML_REHYPE_PLUGINS } from './html'

const REMARK_PLUGINS = [remarkGfm, remarkFrenchSpacing, remarkFilePaths]

/** Une image du document, Markdown (`![alt](src "titre")`) ou HTML (`<img width="160" align="right">`). */
export interface MarkdownImageProps {
  src: string
  alt: string
  title?: string | undefined
  width?: string | number | undefined
  height?: string | number | undefined
  align?: string | undefined
}

/**
 * Rendu des images, remplaçable : la visionneuse de fichiers résout les chemins relatifs depuis le
 * dossier du document et remplace les images non affichables par leur texte. Sans fournisseur (le
 * chat), `ChatImage` : une image distante ne se charge qu'au clic.
 */
export const MarkdownImageContext = createContext<((image: MarkdownImageProps) => ReactNode) | null>(null)

const attribute = (value: unknown): string | number | undefined =>
  typeof value === 'string' || typeof value === 'number' ? value : undefined

function MarkdownImage({ src, alt, title, width, height, align }: Record<string, unknown>) {
  const render = useContext(MarkdownImageContext)
  if (typeof src !== 'string') return null
  const text = typeof alt === 'string' ? alt : ''
  if (render) {
    return render({
      src,
      alt: text,
      title: typeof title === 'string' ? title : undefined,
      width: attribute(width),
      height: attribute(height),
      align: typeof align === 'string' ? align : undefined,
    })
  }
  return <ChatImage src={src} alt={text} />
}

/**
 * Image du chat. Une image distante est choisie par le texte de Claude (donc potentiellement par un
 * contenu hostile) : la charger d'office enverrait une requête, avec ce qu'on y a glissé dans l'URL.
 * Elle ne part qu'au clic.
 */
export function ChatImage({ src, alt }: { src: string; alt: string }) {
  const [loadedSrc, setLoadedSrc] = useState<string>()
  if (!src) return null
  if (isAutoLoadedImage(src) || loadedSrc === src) {
    return <img src={src} alt={alt} className="my-2 max-h-80 max-w-full rounded-md border border-line" />
  }
  return (
    <button
      type="button"
      onClick={() => setLoadedSrc(src)}
      title={src}
      className="my-2 inline-flex max-w-full items-center gap-2 rounded-md border border-line bg-card px-2.5 py-1.5 text-left text-[13px] text-ink-soft hover:border-line-strong hover:text-ink"
    >
      <ImageIcon size={14} className="shrink-0" />
      <span className="min-w-0 truncate">{alt || 'Image distante'}</span>
      <span className="shrink-0 text-ink-faint">· charger</span>
    </button>
  )
}

/** Tailles relatives (em) : le même rendu sert au fil (14 px) et aux cartes (13 px). */
const INLINE_CODE =
  'rounded border border-accent-line bg-accent-bg px-1 py-px font-mono text-[0.86em] text-accent-ink'
const BLOCK_SPACING = 'my-3 first:mt-0 last:mb-0'
const HEADING = 'mt-5 mb-2 font-semibold text-ink-strong first:mt-0 last:mb-0'

function textOf(node: ElementContent | Element): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') return node.children.map(textOf).join('')
  return ''
}

function flatText(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children)
  if (Array.isArray(children)) return children.map(flatText).join('')
  return ''
}

/** Bloc ` ``` ` : coloré par Shiki, ou diagramme si l'étiquette est `mermaid`. */
function Pre({ node }: { node?: Element | undefined }) {
  const code = node?.children.find((c): c is Element => c.type === 'element' && c.tagName === 'code')
  if (!code) return null
  const classes = code.properties.className
  const lang = (Array.isArray(classes) ? classes.map(String) : [])
    .find((c) => c.startsWith('language-'))
    ?.slice('language-'.length)
  const text = textOf(code).replace(/\n$/, '')
  if (lang?.toLowerCase() === 'mermaid') return <MermaidBlock source={text} />
  return <CodeBlock code={text} lang={lang} />
}

/**
 * La cible d'un lien Markdown est relative au document qui le contient : on le dit avec `./`. Dans le
 * chat, `./x` et `x` se résolvent pareil (depuis la session) ; la visionneuse, elle, résout `./` et
 * `../` depuis le dossier du fichier, et les chemins simplement cités (`src/…`) depuis la session.
 */
const explicitlyRelative = (path: string): string => (/^(\.{1,2}\/|\/|~)/.test(path) ? path : `./${path}`)

const COMPONENTS: Components = {
  p: ({ node: _node, ...props }) => <p {...props} className={BLOCK_SPACING} />,
  h1: ({ node: _node, ...props }) => <h1 {...props} className={cx(HEADING, 'text-[1.2em]')} />,
  h2: ({ node: _node, ...props }) => <h2 {...props} className={cx(HEADING, 'text-[1.1em]')} />,
  h3: ({ node: _node, ...props }) => <h3 {...props} className={cx(HEADING, 'text-[1.03em]')} />,
  h4: ({ node: _node, ...props }) => <h4 {...props} className={cx(HEADING, 'text-[1em]')} />,
  h5: ({ node: _node, ...props }) => <h5 {...props} className={cx(HEADING, 'text-[1em]')} />,
  h6: ({ node: _node, ...props }) => <h6 {...props} className={cx(HEADING, 'text-[1em] text-ink')} />,
  ul: ({ node: _node, className, ...props }) => (
    <ul
      className={cx(
        BLOCK_SPACING,
        className?.includes('contains-task-list') ? 'list-none pl-0.5' : 'list-disc pl-5',
        'marker:text-ink-faint [&_ol]:my-1 [&_ul]:my-1',
      )}
      {...props}
    />
  ),
  ol: ({ node: _node, ...props }) => (
    <ol
      {...props}
      className={cx(BLOCK_SPACING, 'list-decimal pl-5 marker:text-ink-muted [&_ol]:my-1 [&_ul]:my-1')}
    />
  ),
  li: ({ node: _node, className, ...props }) => (
    <li
      {...props}
      className={cx('my-1', className?.includes('task-list-item') ? 'relative list-none pl-6' : 'pl-0.5')}
    />
  ),
  // Cases des listes de tâches GFM : non cliquables, au style de l'app, dans la marge de l'élément.
  input: ({ checked, type }) =>
    type === 'checkbox' ? (
      <span
        className={cx(
          'absolute top-[0.36em] left-0.5 grid size-3.5 place-items-center rounded-[3px] border',
          checked ? 'border-accent-strong bg-accent-strong text-white' : 'border-line-strong',
        )}
      >
        {checked && <Check size={10} strokeWidth={3} />}
      </span>
    ) : null,
  blockquote: ({ node: _node, ...props }) => (
    <blockquote
      {...props}
      className={cx(BLOCK_SPACING, 'border-l-2 border-line-strong pl-3.5 text-ink-soft')}
    />
  ),
  hr: () => <hr className="my-5 border-line" />,
  strong: ({ node: _node, ...props }) => <strong {...props} className="font-semibold text-ink-strong" />,
  del: ({ node: _node, ...props }) => <del {...props} className="text-ink-muted" />,
  table: ({ node: _node, ...props }) => (
    <div className={cx(BLOCK_SPACING, 'overflow-x-auto rounded-lg border border-line')}>
      <table {...props} className="w-full border-collapse text-[0.93em] leading-[1.55]" />
    </div>
  ),
  thead: ({ node: _node, ...props }) => <thead {...props} className="bg-card" />,
  th: ({ node: _node, ...props }) => (
    <th {...props} className="border-b border-line px-3 py-2 text-left text-[0.92em] font-medium text-ink" />
  ),
  td: ({ node: _node, ...props }) => (
    <td {...props} className="border-t border-line px-3 py-1.5 align-top first:text-ink" />
  ),
  img: ({ node: _node, ...props }) => <MarkdownImage {...props} />,
  // Balises HTML d'un document (option `html`) : jamais produites par le Markdown du chat.
  kbd: ({ node: _node, ...props }) => (
    <kbd
      {...props}
      className="rounded border border-b-2 border-line-strong bg-card px-1.5 py-px font-mono text-[0.82em] text-ink"
    />
  ),
  details: ({ node: _node, ...props }) => (
    <details {...props} className={cx(BLOCK_SPACING, 'rounded-lg border border-line bg-card px-3.5 py-2')} />
  ),
  summary: ({ node: _node, ...props }) => (
    <summary {...props} className="cursor-pointer font-medium text-ink marker:text-ink-faint" />
  ),
  a: ({ node, href, children }) => {
    const filePath = node?.properties.dataFilePath
    if (typeof filePath === 'string') {
      const line = Number(node?.properties.dataFileLine)
      return (
        <FileLink path={filePath} line={line > 0 ? line : undefined}>
          {children}
        </FileLink>
      )
    }
    if (href && /^(https?|mailto):/i.test(href)) return <ExternalLink href={href}>{children}</ExternalLink>
    // Lien Markdown relatif (`[auth](src/middleware/auth.ts#L12)`) : un fichier du projet.
    if (href && !href.startsWith('#') && !/^[a-z][\w+.-]*:/i.test(href)) {
      const match = detectPath(href)
      return (
        <FileLink path={explicitlyRelative(match?.path ?? href.split('#')[0] ?? href)} line={match?.line}>
          {children}
        </FileLink>
      )
    }
    return <span className="text-accent-ink">{children}</span>
  },
  code: ({ children }) => {
    const text = flatText(children)
    const match = detectPath(text)
    if (match) {
      return (
        <FileLink path={match.path} line={match.line} variant="code">
          {text}
        </FileLink>
      )
    }
    if (/^https?:\/\/\S+$/.test(text)) {
      return (
        <ExternalLink href={text} className={cx(INLINE_CODE, 'hover:underline')}>
          {text}
        </ExternalLink>
      )
    }
    if (isCommand(text)) {
      return (
        <InlineCommand command={text.trim()}>
          <code className={INLINE_CODE}>{children}</code>
        </InlineCommand>
      )
    }
    return <code className={INLINE_CODE}>{children}</code>
  },
  pre: Pre,
}

/**
 * Markdown d'une réponse (GFM : tableaux, listes de tâches, barré, liens nus), au style de la
 * maquette. Mémoïsé sur le texte : un tour qui ne change pas ne se re-parse pas.
 */
export const Markdown = memo(function Markdown({
  text,
  tone = 'body',
  size = 'md',
  html = false,
  className,
}: {
  text: string
  tone?: 'body' | 'soft'
  /** `md` : 14 px, le texte des messages ; `sm` : 13 px, le texte secondaire (réflexion, cartes). */
  size?: 'md' | 'sm'
  /**
   * HTML brut interprété (désinfecté) : pour les documents (README), jamais pour le chat, où une
   * balise citée sans backticks par Claude disparaîtrait au lieu de s'afficher en texte.
   */
  html?: boolean
  className?: string
}) {
  return (
    <div
      className={cx(
        'min-w-0 [overflow-wrap:anywhere]',
        size === 'sm' ? 'text-[13px] leading-[1.65]' : 'text-[14px] leading-[1.7]',
        tone === 'soft' ? 'text-ink-soft' : 'text-ink-body',
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={html ? HTML_REHYPE_PLUGINS : undefined}
        components={COMPONENTS}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})
