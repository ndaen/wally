import { fileUrl } from '@shared/files'
import { ImageOff } from 'lucide-react'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { type ChatActions, ChatActionsContext } from '../chat/context'
import { resolvePath } from '../chat/lib/paths'
import { CodeBlock } from '../chat/markdown/CodeBlock'
import { Markdown, MarkdownImageContext, type MarkdownImageProps } from '../chat/markdown/Markdown'
import { cx } from '../chat/ui'
import { dirName, resolveMarkdownImage, splitFrontmatter } from './lib'

/**
 * Titres d'un document : le Markdown du chat les garde petits (une réponse n'est pas un document) ;
 * un README ou une spec a besoin d'une vraie hiérarchie. Sélecteurs descendants : ils l'emportent
 * sur les tailles du composant sans toucher au rendu du chat.
 */
const DOCUMENT = cx(
  '[&_h1]:mt-9 [&_h1]:mb-3 [&_h1]:border-b [&_h1]:border-line [&_h1]:pb-2 [&_h1]:text-[1.55em] [&_h1]:tracking-[-0.01em]',
  '[&_h2]:mt-8 [&_h2]:mb-2.5 [&_h2]:border-b [&_h2]:border-line [&_h2]:pb-1.5 [&_h2]:text-[1.25em]',
  '[&_h3]:mt-6 [&_h3]:text-[1.08em]',
)

const noop = () => {}

/**
 * Image d'un document, Markdown ou HTML : locale via `wally-file:`, distante en `https:` telle quelle ;
 * en `http:` (non chiffrée, bloquée par la CSP), introuvable ou illisible, son texte à la place.
 * Les dimensions (`width="160"`) et l'alignement (`align="right"`) du HTML sont gardés.
 */
function DocumentImage({ image, dir }: { image: MarkdownImageProps; dir: string }) {
  const { src, alt, title, width, height, align } = image
  // `window.wally` n'existe que dans l'app (pas dans le bac à sable du navigateur).
  const home = typeof window !== 'undefined' ? window.wally?.homeDir : undefined
  const source = useMemo(() => resolveMarkdownImage(src, dir, home), [src, dir, home])
  const [failed, setFailed] = useState(false)

  if (source.kind === 'blocked' || source.kind === 'invalid' || failed) {
    let host = ''
    if (source.kind === 'blocked') {
      try {
        host = new URL(source.url).host
      } catch {}
    }
    const reason =
      source.kind === 'blocked'
        ? `Image en http (non chiffré) non chargée : ${source.url}`
        : `Image introuvable ou illisible : ${src}`
    return (
      <span
        title={reason}
        className="mx-px inline-flex max-w-full items-center gap-1.5 rounded border border-line bg-card px-1.5 py-px align-middle text-[0.82em] leading-[1.5] text-ink-muted"
      >
        <ImageOff size={12} strokeWidth={1.75} className="shrink-0 text-ink-faint" aria-hidden />
        <span className="truncate">{alt || title || 'Image'}</span>
        {host && <span className="shrink-0 text-ink-faint">· {host}</span>}
      </span>
    )
  }
  return (
    <img
      src={source.kind === 'file' ? fileUrl(source.path) : source.url}
      alt={alt}
      title={title}
      width={width}
      height={height}
      // `align` (déprécié en HTML5, absent des types de React, courant dans les README) : React le
      // transmet au DOM et Chromium le respecte toujours.
      {...(align ? { align } : {})}
      onError={() => setFailed(true)}
      className="inline-block max-w-full rounded-md align-middle"
    />
  )
}

/**
 * Markdown rendu comme dans le chat (GFM, code coloré, Mermaid), dans une colonne de lecture.
 * Les liens Markdown (`[spec](./spec.md)`, `../x`) et les images se résolvent depuis le dossier du
 * fichier, comme sur GitHub ; un chemin simplement cité dans le texte (`src/main/index.ts`) se
 * résout depuis la session, comme dans le chat : c'est ainsi que les docs d'un projet les écrivent.
 */
export function MarkdownPreview({
  text,
  path,
  cwd,
  onOpenFile,
  compact = false,
}: {
  text: string
  path: string
  /** Dossier de la session. */
  cwd: string
  onOpenFile: (path: string, line?: number) => void
  compact?: boolean
}) {
  const dir = dirName(path)
  const openFileRef = useRef(onOpenFile)
  useLayoutEffect(() => {
    openFileRef.current = onOpenFile
  })
  const actions = useMemo<ChatActions>(() => {
    const resolve = (target: string) =>
      resolvePath(target, target.startsWith('./') || target.startsWith('../') ? dir : cwd || dir)
    return {
      cwd,
      resolve,
      openFile: (target, line) => openFileRef.current(resolve(target), line),
      contentResized: noop,
    }
  }, [dir, cwd])
  const renderImage = useCallback(
    (image: MarkdownImageProps) => <DocumentImage image={image} dir={dir} />,
    [dir],
  )
  const { frontmatter, body } = useMemo(() => splitFrontmatter(text), [text])

  return (
    <div className="selectable h-full overflow-y-auto">
      <article
        className={cx('mx-auto max-w-[780px]', compact ? 'px-7 pt-6 pb-10' : 'px-10 pt-9 pb-16', DOCUMENT)}
      >
        <ChatActionsContext.Provider value={actions}>
          <MarkdownImageContext.Provider value={renderImage}>
            {frontmatter !== null && (
              <div className="mb-6">
                <CodeBlock code={frontmatter} lang="yaml" />
              </div>
            )}
            <Markdown text={body} html />
          </MarkdownImageContext.Provider>
        </ChatActionsContext.Provider>
      </article>
    </div>
  )
}
