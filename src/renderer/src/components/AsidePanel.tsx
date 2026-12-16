import { Loader2, X } from 'lucide-react'
import { useMemo } from 'react'
import { type ChatActions, ChatActionsContext, type OpenFileOptions } from '../chat/context'
import { resolvePath } from '../chat/lib/paths'
import { Markdown } from '../chat/markdown/Markdown'
import type { Aside } from '../state/aside'

interface Props {
  aside: Aside
  onClose(): void
  cwd: string
  onOpenFile(path: string, line?: number, options?: OpenFileOptions): void
}

/**
 * Panneau latéral éphémère d'une question à côté (/btw) : la réponse arrive d'un bloc, rien n'est
 * écrit dans la conversation. Fermer (✕ ou Échap) annule la question en cours.
 */
export function AsidePanel({ aside, onClose, cwd, onOpenFile }: Props) {
  const actions = useMemo<ChatActions>(
    () => ({
      cwd,
      resolve: (path) => resolvePath(path, cwd),
      openFile: (path, line, options) => onOpenFile(resolvePath(path, cwd), line, options),
      contentResized: () => {},
    }),
    [cwd, onOpenFile],
  )
  return (
    <aside
      aria-label="Question à côté"
      data-testid="aside-panel"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
      className="fixed top-[104px] right-3 bottom-28 z-30 flex w-[360px] max-w-[calc(100vw-24px)] flex-col rounded-[9px] border border-line-strong bg-raised shadow-[0_10px_30px_rgba(0,0,0,0.35)]"
    >
      <header className="flex shrink-0 items-start gap-2 border-b border-line px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="text-[10.5px] font-medium text-ink-faint">À côté · pas dans la conversation</p>
          <p className="mt-0.5 line-clamp-3 text-[12.5px] text-ink">{aside.question}</p>
        </div>
        <button
          type="button"
          title="Fermer (Échap)"
          aria-label="Fermer la question à côté"
          // Un clic ne prend pas le focus : la saisie continue dans la barre de prompt.
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClose}
          className="grid size-6 shrink-0 place-items-center rounded text-ink-faint hover:bg-hover hover:text-ink"
        >
          <X size={13} strokeWidth={1.75} />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5" aria-live="polite">
        {aside.status === 'pending' && (
          <p role="status" className="flex items-center gap-2 text-[12px] text-ink-muted">
            <Loader2 size={13} className="animate-spin" aria-hidden />
            Claude réfléchit…
          </p>
        )}
        {aside.status === 'error' && (
          <p role="alert" className="text-[12px] text-del">
            {aside.message}
          </p>
        )}
        {aside.status === 'done' &&
          (aside.text?.trim() ? (
            <ChatActionsContext.Provider value={actions}>
              <Markdown text={aside.text} tone="soft" size="sm" />
            </ChatActionsContext.Provider>
          ) : (
            <p className="text-[12px] text-ink-muted">Claude n’a rien répondu.</p>
          ))}
      </div>
    </aside>
  )
}
