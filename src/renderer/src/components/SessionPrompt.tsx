import type { Conversation, SessionSummary } from '@shared/model'
import type { Attachment, ComposerCatalog, RequestAnswer, RunSettings, RunState } from '@shared/runner'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { OpenFileOptions } from '../chat/context'
import type { SettingsControls } from '../composer/lib/settings'
import { PromptArea } from '../composer/PromptArea'
import { ipcErrorMessage } from '../lib/ipcError'
import { relativeTo } from '../lib/path'
import { initialSettings, rememberSettings } from '../state/prefs'

interface Props {
  session: SessionSummary
  /** Brouillon de session : le premier envoi la crée dans `session.cwd`. */
  isNew: boolean
  run: RunState | undefined
  conversation: Conversation | null
  onOpenFile(path: string, line?: number, options?: OpenFileOptions): void
  /** Réglages courants et moyen de les changer (palette ⌘K), ou `null` quand la barre est verrouillée ou démontée. */
  onControls?: (controls: SettingsControls | null) => void
}

/**
 * La barre de prompt branchée sur une session : catalogue du dossier, réglages (mémorisés par
 * projet), envoi, Stop, réponses aux demandes. À monter avec `key={session.id}`.
 */
export function SessionPrompt({ session, isNew, run, conversation, onOpenFile, onControls }: Props) {
  const { id: sessionId, cwd } = session
  const catalog = useComposerCatalog(cwd)
  const [settings, setSettings] = useState<RunSettings>(() => run?.settings ?? initialSettings(cwd))
  const [error, setError] = useState<string | null>(null)

  // Le run fait foi : un plan approuvé passe en acceptEdits, un changement peut être refusé.
  const runSettings = run?.phase === 'closed' ? undefined : run?.settings
  // Clé texte : chaque état du run est un nouvel objet, seul un vrai changement compte.
  const runKey = runSettings ? JSON.stringify(runSettings) : null
  useEffect(() => {
    if (runKey) setSettings(JSON.parse(runKey) as RunSettings)
  }, [runKey])

  const lockedReason =
    session.live?.holder === 'terminal'
      ? 'Session ouverte dans le terminal : lecture seule. Tu pourras la reprendre ici une fois quittée là-bas.'
      : session.live?.holder === 'other'
        ? 'Session en cours dans un autre programme : lecture seule.'
        : undefined

  const report = useCallback((promise: Promise<unknown>) => {
    setError(null)
    promise.catch((e: unknown) => setError(ipcErrorMessage(e)))
  }, [])

  const onSettingsChange = useCallback(
    (next: RunSettings) => {
      setSettings(next)
      rememberSettings(cwd, next)
      if (runSettings) report(window.wally.updateRunSettings(sessionId, next))
    },
    [cwd, sessionId, runSettings, report],
  )

  const locked = session.live?.holder === 'terminal' || session.live?.holder === 'other'
  useEffect(() => {
    onControls?.(locked ? null : { settings, catalog, change: onSettingsChange })
  }, [onControls, locked, settings, catalog, onSettingsChange])
  useEffect(() => () => onControls?.(null), [onControls])

  const onSend = useCallback(
    (text: string, attachments: Attachment[], steer?: boolean, shell?: boolean) =>
      report(
        window.wally.sendPrompt({
          sessionId,
          ...(isNew ? { newSession: true, cwd } : {}),
          text,
          attachments,
          settings,
          ...(steer ? { steer: true } : {}),
          ...(shell ? { shell: true } : {}),
        }),
      ),
    [sessionId, isNew, cwd, settings, report],
  )

  const searchFiles = useCallback(
    (query: string) =>
      window.wally
        .searchFiles(cwd, query)
        .then((result) => result.paths.map((path) => relativeTo(path, cwd) ?? path)),
    [cwd],
  )

  const history = useMemo(() => promptHistory(conversation), [conversation])

  return (
    <>
      {error && (
        <p role="alert" className="mx-auto mb-2 w-full max-w-[760px] text-[12px] text-del">
          {error}
        </p>
      )}
      <PromptArea
        draftKey={sessionId}
        cwd={cwd}
        {...(lockedReason ? { lockedReason } : {})}
        catalog={catalog}
        settings={settings}
        onSettingsChange={onSettingsChange}
        run={run}
        onSend={onSend}
        onStop={() => report(window.wally.stopRun(sessionId))}
        onRemoveQueued={(id) => report(window.wally.removeQueued(sessionId, id))}
        onAnswer={(requestId: string, answer: RequestAnswer) =>
          report(window.wally.answerRequest(sessionId, requestId, answer))
        }
        searchFiles={searchFiles}
        pathForFile={(file) => window.wally.pathForFile(file)}
        history={history}
        onOpenFile={onOpenFile}
      />
    </>
  )
}

/** Les prompts de la conversation, le plus récent d'abord, sans doublon. */
function promptHistory(conversation: Conversation | null): string[] {
  if (!conversation) return []
  const seen = new Set<string>()
  for (let i = conversation.items.length - 1; i >= 0; i--) {
    const item = conversation.items[i]
    if (item?.kind === 'prompt' && item.text.trim()) seen.add(item.text)
    // Une commande `!` se rappelle comme un prompt (↑), avec son `!`.
    else if (item?.kind === 'command' && item.name === '!' && item.args?.trim()) seen.add(`!${item.args}`)
  }
  return [...seen]
}

/** Catalogue du dossier (modèles, commandes `/`), mis en cache par le processus principal. */
function useComposerCatalog(cwd: string): ComposerCatalog | null {
  const [catalog, setCatalog] = useState<ComposerCatalog | null>(null)
  useEffect(() => {
    let alive = true
    setCatalog(null)
    window.wally.getComposerCatalog(cwd).then(
      (value) => alive && setCatalog(value),
      // Sans catalogue, la barre marche quand même : réglages par défaut, pas de menu `/`.
      () => alive && setCatalog({ cwd, models: [], commands: [], defaults: {} }),
    )
    return () => {
      alive = false
    }
  }, [cwd])
  return catalog
}
