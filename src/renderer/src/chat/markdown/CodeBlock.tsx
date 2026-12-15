import { memo, useEffect, useState } from 'react'
import { useChatActions } from '../context'
import { isCommand, shellCommandOf } from '../lib/commandLike'
import { CopyButton, cx } from '../ui'
import { CommandPrefillButton } from './CommandActions'
import { useHighlighted } from './highlight'
import { useMermaid } from './mermaid'

const BLOCK = 'my-3 overflow-hidden rounded-lg border border-line bg-card first:mt-0 last:mb-0'
const HEADER = 'flex h-8 items-center gap-2 border-b border-line pr-1.5 pl-3'
const LABEL = 'font-mono text-[11px] text-ink-faint'
const CODE = 'overflow-x-auto px-3.5 py-2.5 font-mono text-[12px] leading-[1.7] text-ink-body'

/** Bloc de code d'une réponse : étiquette du langage, bouton copier, coloration Shiki. */
export const CodeBlock = memo(function CodeBlock({
  code,
  lang,
}: {
  code: string
  lang?: string | undefined
}) {
  const tokens = useHighlighted(code, lang)
  const command = shellCommandOf(code, lang)
  return (
    <div className={BLOCK}>
      <div className={HEADER}>
        <span className={LABEL}>{lang || 'texte'}</span>
        <span className="ml-auto flex items-center gap-1">
          {command && isCommand(command) && <CommandPrefillButton command={command} />}
          <CopyButton getText={() => command ?? code} />
        </span>
      </div>
      <pre className={CODE}>
        <code>
          {tokens
            ? tokens.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: lignes figées d'un bloc de code, la position est leur identité
                <span key={i}>
                  {line.map((token) => (
                    <span
                      key={token.offset}
                      style={{
                        color: token.color,
                        // Drapeaux Shiki : 1 = italique, 2 = gras.
                        fontStyle: token.fontStyle && token.fontStyle & 1 ? 'italic' : undefined,
                        fontWeight: token.fontStyle && token.fontStyle & 2 ? 600 : undefined,
                      }}
                    >
                      {token.content}
                    </span>
                  ))}
                  {i < tokens.length - 1 ? '\n' : null}
                </span>
              ))
            : code}
        </code>
      </pre>
    </div>
  )
})

/** Diagramme Mermaid rendu à la demande ; la source reste consultable (bouton « Code »). */
export const MermaidBlock = memo(function MermaidBlock({ source }: { source: string }) {
  const result = useMermaid(source)
  const { contentResized } = useChatActions()
  const [showCode, setShowCode] = useState(false)
  // Image que le navigateur n'a pas pu décoder : on retombe sur la source, jamais d'image cassée.
  // (liée à l'image : un diagramme qui change pendant le streaming repart d'un état sain).
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null)
  const broken = result !== null && 'src' in result && result.src === brokenSrc
  const diagram = result && 'src' in result && !broken ? result : null

  // Le diagramme remplace la source : la hauteur change, la liste recolle au bas si elle y était.
  useEffect(() => {
    if (result) contentResized()
  }, [result, contentResized])

  return (
    <div className={BLOCK}>
      <div className={HEADER}>
        <span className={LABEL}>mermaid</span>
        {!result && <span className="text-[11px] text-ink-faint">rendu…</span>}
        {((result && 'error' in result) || broken) && (
          <span className="text-[11px] text-del">diagramme invalide</span>
        )}
        {diagram && (
          <button
            type="button"
            onClick={() => setShowCode((v) => !v)}
            className="ml-auto rounded px-1.5 py-0.5 text-[11.5px] text-ink-muted hover:bg-hover hover:text-ink"
          >
            {showCode ? 'Diagramme' : 'Code'}
          </button>
        )}
        <CopyButton getText={() => source} className={cx(!diagram && 'ml-auto')} />
      </div>
      {diagram && !showCode ? (
        <div className="flex justify-center overflow-x-auto px-4 py-5">
          <img
            src={diagram.src}
            alt="Diagramme Mermaid"
            width={diagram.width}
            height={diagram.height}
            onLoad={diagram.width ? undefined : contentResized}
            onError={() => {
              setBrokenSrc(result && 'src' in result ? result.src : null)
              contentResized()
            }}
            className="h-auto max-w-full"
          />
        </div>
      ) : (
        <pre className={CODE}>{source}</pre>
      )}
    </div>
  )
})
