import type { GitStatus } from '@shared/files'
import { isHtmlPage } from '@shared/linky'
import type { Conversation, LiveState, SessionSummary } from '@shared/model'
import type { RunState } from '@shared/runner'
import {
  Check,
  Download,
  ExternalLink,
  GitBranch,
  Globe,
  MessageSquarePlus,
  PanelLeft,
  PanelRight,
  Sparkles,
  SquareTerminal,
  Terminal,
} from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { ChatTranscript } from '../chat/ChatTranscript'
import type { OpenFileOptions } from '../chat/context'
import type { SettingsControls } from '../composer/lib/settings'
import { onShellPrefillRequested } from '../composer/lib/shellPrefill'
import { modelLabel, resumeCommand, tildify } from '../lib/format'
import type { TabsAction, TabsState } from '../state/tabs'
import { ToolbarButton } from '../viewer/FileViewer'
import { FileTabView } from './FileTabView'
import { RenameInput } from './RenameInput'
import { SessionPrompt } from './SessionPrompt'
import { TabBar } from './TabBar'

interface Props {
  session: SessionSummary | undefined
  /** Session brouillon : pas encore de JSONL, le premier envoi la crée. */
  isNew: boolean
  run: RunState | undefined
  /** Claude Code est là et connecté (ou rien ne dit le contraire). */
  claudeReady: boolean
  conversation: Conversation | null
  loading: boolean
  error: string | null
  showSessions: boolean
  showFiles: boolean
  onToggleSessions: () => void
  onToggleFiles: () => void
  tabs: TabsState
  onTabs(action: TabsAction): void
  git: GitStatus | null
  /** Fichiers qui ont des changements Git. */
  changed: ReadonlySet<string>
  /** Chemin cliqué dans le chat ou dans un Markdown (absolu ou `~/…`). */
  onOpenFile(path: string, line?: number, options?: OpenFileOptions): void
  /** Un onglet ouvert sur un dossier : le montrer dans l'arborescence. */
  onDirectory(path: string): void
  /** Bouton « Ouvrir dans le navigateur » des onglets d'une page HTML. */
  onOpenInBrowser: (path: string) => void
  /** Ouvre le Terminal dans le dossier de la session. */
  onOpenTerminal: () => void
  /** Nouvelle session dans le même dossier. */
  onNewSessionHere: () => void
  /** Linky est là : le bouton « Publier » des onglets d'une page HTML. */
  onPublish?: (path: string) => void
  onPromptControls?: (controls: SettingsControls | null) => void
  /** Une branche de `source` s'est ouverte : basculer dessus. */
  onBranched?: (source: string, sessionId: string, cwd: string) => void
  /** Export de la conversation affichée ; absent s'il n'y a rien à exporter. */
  onExport?: () => void
  /** Renommer la session affichée (double-clic sur le titre) ; absent si elle ne peut pas l'être. */
  onRename?: (title: string) => void
}

export function ChatPane({
  session,
  isNew,
  run,
  claudeReady,
  conversation,
  loading,
  error,
  showSessions,
  showFiles,
  onToggleSessions,
  onToggleFiles,
  tabs,
  onTabs,
  git,
  changed,
  onOpenFile,
  onDirectory,
  onOpenInBrowser,
  onOpenTerminal,
  onNewSessionHere,
  onPublish,
  onPromptControls,
  onBranched,
  onExport,
  onRename,
}: Props) {
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const model = useMemo(() => modelLabel(lastModel(conversation)), [conversation])
  const chatActive = tabs.active === null
  // Un « ! » cliqué dans un fichier ouvert : la barre de prompt n'est visible que sur le chat.
  useEffect(
    () => (chatActive ? undefined : onShellPrefillRequested(() => onTabs({ type: 'activate', path: null }))),
    [chatActive, onTabs],
  )

  return (
    <main aria-label="Conversation" className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-[57px] shrink-0 items-center gap-3 border-b border-line pr-3 pl-4">
        <IconToggle
          label={showSessions ? 'Masquer les sessions (⌘B)' : 'Afficher les sessions (⌘B)'}
          onClick={onToggleSessions}
        >
          <PanelLeft size={15} strokeWidth={1.75} />
        </IconToggle>
        <div className="min-w-0 flex-1">
          {renamingId === session?.id && session && onRename ? (
            <RenameInput
              key={session.id}
              initial={session.title}
              className="-my-0.5"
              inputClassName="px-1.5 py-0.5 text-[14px] font-semibold"
              onCancel={() => setRenamingId(null)}
              onSubmit={(title) => {
                setRenamingId(null)
                if (title && title !== session.title) onRename(title)
              }}
            />
          ) : (
            <h1
              onDoubleClick={() => onRename && session && setRenamingId(session.id)}
              title={onRename && session ? `${session.title} — double-clic pour renommer` : undefined}
              className="truncate text-[14px] leading-tight font-semibold text-ink-strong"
            >
              {session?.title ?? 'Aucune session'}
            </h1>
          )}
          {session && (
            <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-ink-muted">
              <LiveDot live={session.live} />
              {session.gitBranch && session.gitBranch !== 'HEAD' && (
                <>
                  <GitBranch size={11} strokeWidth={1.75} />
                  <span>{session.gitBranch}</span>
                  <span className="text-ink-faint">·</span>
                </>
              )}
              <span className="truncate font-mono text-[11px]">{tildify(session.cwd)}</span>
            </div>
          )}
        </div>
        {session && !isNew && <ResumeInTerminal cwd={session.cwd} sessionId={session.id} />}
        {session && (
          <>
            <IconToggle label="Ouvrir le Terminal dans ce dossier" onClick={onOpenTerminal}>
              <Terminal size={15} strokeWidth={1.75} />
            </IconToggle>
            <IconToggle label="Nouvelle session dans ce dossier (⌘⇧N)" onClick={onNewSessionHere}>
              <MessageSquarePlus size={15} strokeWidth={1.75} />
            </IconToggle>
          </>
        )}
        {onExport && (
          <IconToggle label="Exporter la conversation" onClick={onExport}>
            <Download size={15} strokeWidth={1.75} />
          </IconToggle>
        )}
        {model && (
          <span className="flex h-7 items-center gap-1.5 rounded-[7px] border border-[#303239] bg-control px-2 text-[11.5px] text-ink-body">
            <Sparkles size={13} strokeWidth={1.75} className="text-accent-ink" />
            {model}
          </span>
        )}
        <IconToggle
          label={showFiles ? 'Masquer les fichiers (⌘⌥B)' : 'Afficher les fichiers (⌘⌥B)'}
          onClick={onToggleFiles}
        >
          <PanelRight size={15} strokeWidth={1.75} />
        </IconToggle>
      </header>

      <TabBar
        tabs={tabs.tabs}
        active={tabs.active}
        changed={changed}
        onActivate={(path) => onTabs({ type: 'activate', path })}
        onClose={(path) => onTabs({ type: 'close', path })}
      />

      {/* Tous les onglets restent montés (cachés) : chacun garde son défilement. */}
      <div className="selectable relative min-h-0 flex-1">
        <div className={`absolute inset-0 ${chatActive ? '' : 'invisible'}`} aria-hidden={!chatActive}>
          {error ? (
            <CenteredNote>{error}</CenteredNote>
          ) : loading && !conversation ? (
            <CenteredNote>Lecture de la conversation…</CenteredNote>
          ) : (
            <ChatTranscript
              conversation={conversation}
              onOpenFile={onOpenFile}
              {...(isNew && session
                ? {
                    empty: {
                      title: 'Nouvelle session',
                      hint: `Claude travaillera dans ${tildify(session.cwd)}. Écris ton premier message ci-dessous.`,
                    },
                  }
                : {})}
            />
          )}
        </div>
        {session &&
          tabs.tabs.map((tab) => {
            const active = tab.path === tabs.active
            return (
              <div
                key={tab.path}
                role="tabpanel"
                aria-hidden={!active}
                className={`absolute inset-0 flex flex-col bg-app ${active ? '' : 'invisible'}`}
              >
                <FileTabView
                  path={tab.path}
                  mode={tab.mode}
                  onModeChange={(mode) => onTabs({ type: 'setMode', path: tab.path, mode })}
                  {...(tab.reveal ? { reveal: tab.reveal } : {})}
                  active={active}
                  cwd={session.cwd}
                  watchedRoot={session.cwd}
                  git={git}
                  hasChanges={changed.has(tab.path)}
                  onOpenFile={onOpenFile}
                  onDirectory={onDirectory}
                  {...(isHtmlPage(tab.path)
                    ? {
                        actions: (
                          <>
                            <ToolbarButton
                              icon={ExternalLink}
                              label="Ouvrir dans le navigateur"
                              onClick={() => onOpenInBrowser(tab.path)}
                            />
                            {onPublish && (
                              <ToolbarButton
                                icon={Globe}
                                label="Publier avec Linky…"
                                onClick={() => onPublish(tab.path)}
                              />
                            )}
                          </>
                        ),
                      }
                    : {})}
                />
              </div>
            )
          })}
      </div>

      {/* La barre de prompt appartient au chat : un fichier ouvert prend toute la hauteur. */}
      {/* Toujours montée (cachée sur un fichier) : brouillon, pièces jointes et menus survivent. */}
      {session && (
        <div className={`shrink-0 px-6 pb-5 ${chatActive ? '' : 'hidden'}`}>
          <SessionPrompt
            claudeReady={claudeReady}
            key={session.id}
            session={session}
            isNew={isNew}
            run={run}
            conversation={conversation}
            onOpenFile={onOpenFile}
            {...(onPromptControls ? { onControls: onPromptControls } : {})}
            {...(onBranched ? { onBranched } : {})}
          />
        </div>
      )}
    </main>
  )
}

/** Le modèle du dernier tour de Claude. */
function lastModel(conversation: Conversation | null): string | undefined {
  if (!conversation) return undefined
  for (let i = conversation.items.length - 1; i >= 0; i--) {
    const item = conversation.items[i]
    if (item?.kind === 'turn' && item.model && !item.model.startsWith('<')) return item.model
  }
  return undefined
}

function LiveDot({ live }: { live?: LiveState }) {
  if (!live) return null
  const label =
    live.status === 'busy' ? 'Claude travaille' : live.status === 'waiting' ? 'Attend ta réponse' : 'En pause'
  const where = live.holder === 'terminal' ? ' dans le terminal' : ''
  return (
    <span
      role="img"
      aria-label={`${label}${where}`}
      title={`${label}${where}`}
      className={`size-1.5 shrink-0 rounded-full ${
        live.status === 'busy' ? 'bg-ok' : live.status === 'waiting' ? 'bg-warn' : 'bg-ink-faint'
      }`}
    />
  )
}

/** Copie la commande qui reprend la session dans un terminal (le sélecteur `/resume` ne liste pas tout). */
function ResumeInTerminal({ cwd, sessionId }: { cwd: string; sessionId: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      title={`Copier la commande : ${resumeCommand(cwd, sessionId)}`}
      onClick={() => {
        void navigator.clipboard.writeText(resumeCommand(cwd, sessionId)).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
      }}
      className="flex h-7 items-center gap-1.5 rounded-[7px] px-2 text-[11.5px] text-ink-muted hover:bg-hover hover:text-ink"
    >
      {copied ? (
        <Check size={13} strokeWidth={2} className="text-ok" />
      ) : (
        <SquareTerminal size={13} strokeWidth={1.75} />
      )}
      {copied ? 'Commande copiée' : 'Reprendre au terminal'}
    </button>
  )
}

function CenteredNote({ children }: { children: ReactNode }) {
  return (
    <div className="grid h-full place-items-center px-8 text-center text-[12.5px] text-ink-faint">
      {children}
    </div>
  )
}

function IconToggle({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="grid size-7 shrink-0 place-items-center rounded-md text-ink-muted hover:bg-hover hover:text-ink"
    >
      {children}
    </button>
  )
}
