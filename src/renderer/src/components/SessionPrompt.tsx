import type { Conversation, SessionSummary } from '@shared/model'
import type { Attachment, ComposerCatalog, RequestAnswer, RunSettings, RunState } from '@shared/runner'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OpenFileOptions } from '../chat/context'
import { branchCut } from '../chat/lib/branchCut'
import { useLatest } from '../composer/hooks'
import type { BranchDraft } from '../composer/lib/editRequest'
import { restoreQueue } from '../composer/lib/queueRestore'
import type { SettingsControls } from '../composer/lib/settings'
import { PromptArea } from '../composer/PromptArea'
import { ipcErrorMessage } from '../lib/ipcError'
import { relativeTo } from '../lib/path'
import { useAside } from '../state/aside'
import { initialSettings, rememberSettings } from '../state/prefs'
import { AsidePanel } from './AsidePanel'
import { type TrustChoice, TrustDialog } from './TrustDialog'

interface Props {
  session: SessionSummary
  /** Brouillon de session : le premier envoi la crée dans `session.cwd`. */
  isNew: boolean
  run: RunState | undefined
  claudeReady: boolean
  conversation: Conversation | null
  onOpenFile(path: string, line?: number, options?: OpenFileOptions): void
  /** Réglages courants et moyen de les changer (palette ⌘K), ou `null` quand la barre est verrouillée ou démontée. */
  onControls?: (controls: SettingsControls | null) => void
  /** Une branche de `source` vient d'être ouverte : l'appelant bascule dessus. */
  onBranched?: (source: string, sessionId: string, cwd: string) => void
}

/**
 * La barre de prompt branchée sur une session : catalogue du dossier, réglages (mémorisés par
 * projet), envoi, Stop, réponses aux demandes. À monter avec `key={session.id}`.
 */
export function SessionPrompt({
  session,
  isNew,
  run,
  claudeReady,
  conversation,
  onOpenFile,
  onControls,
  onBranched,
}: Props) {
  const { id: sessionId, cwd } = session
  const catalog = useComposerCatalog(cwd, claudeReady)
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

  const send = useCallback(
    (text: string, attachments: Attachment[], steer?: boolean, shell?: boolean) =>
      window.wally.sendPrompt({
        sessionId,
        ...(isNew ? { newSession: true, cwd } : {}),
        text,
        attachments,
        settings,
        ...(steer ? { steer: true } : {}),
        ...(shell ? { shell: true } : {}),
      }),
    [sessionId, isNew, cwd, settings],
  )

  // La barre peut être démontée (changement de session) pendant un appel : un texte refusé va alors dans le brouillon.
  const mounted = useRef(true)
  const restore = useCallback(
    (id: string, text: string, attachments: Attachment[]) =>
      restoreQueue(sessionId, [{ id, text, attachments: attachments.length }]),
    [sessionId],
  )

  // Confiance du dossier : demandée une fois par session affichée, avant le premier envoi (même une
  // commande `!` ou une branche démarre le processus Claude, donc ses hooks et MCP). Rend `false` si annulé.
  const trustDecided = useRef(false)
  const trustCheck = useRef<Promise<boolean> | null>(null)
  const answerTrust = useRef<((choice: TrustChoice) => void) | null>(null)
  const [askingTrust, setAskingTrust] = useState(false)
  const onTrustChoice = useCallback((choice: TrustChoice) => {
    setAskingTrust(false)
    answerTrust.current?.(choice)
    answerTrust.current = null
  }, [])
  const ensureTrust = useCallback((): Promise<boolean> => {
    const check = async () => {
      if (trustDecided.current || (await window.wally.isFolderTrusted(cwd))) return true
      if (!mounted.current) return false
      const choice = await new Promise<TrustChoice>((resolve) => {
        answerTrust.current = resolve
        setAskingTrust(true)
      })
      if (choice === 'trust') await window.wally.setFolderTrusted(cwd, true)
      return choice !== 'cancel'
    }
    // Deux envois rapprochés attendent la même réponse.
    trustCheck.current ??= check()
      .then((ok) => {
        trustDecided.current = ok
        return ok
      })
      .finally(() => {
        trustCheck.current = null
      })
    return trustCheck.current
  }, [cwd])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      onTrustChoice('cancel')
    }
  }, [onTrustChoice])

  // Le prompt part après le choix ; annulé ou en échec, il revient dans la barre (elle l'a déjà vidée à l'envoi).
  const onSend = useCallback(
    (...args: Parameters<typeof send>) => {
      const [text, attachments, , shell] = args
      const giveBack = () => restore('trust', shell ? `!${text}` : text, attachments)
      report(
        ensureTrust().then(
          (ok) => (ok ? send(...args) : giveBack()),
          (e: unknown) => {
            giveBack()
            throw e
          },
        ),
      )
    },
    [send, report, restore, ensureTrust],
  )

  // « Modifier » ou « Repartir d'ici » : le texte part dans une nouvelle session ; l'onglet bascule sur elle une fois ouverte.
  // Un refus rejette l'appel : la barre garde le texte et affiche l'erreur.
  // La coupe après une réponse se calcule au dernier moment : la session a pu avancer depuis le clic.
  const items = useLatest(conversation?.items)
  const branch = useCallback(
    async ({ kind, targetId, text, attachments }: BranchDraft) => {
      try {
        if (!(await ensureTrust())) throw new Error('Envoi annulé.')
        const atUuid = kind === 'edit' ? targetId : branchCut(items.current ?? [], targetId)
        if (atUuid === undefined)
          throw new Error('Impossible de repartir de cette réponse : le fil a changé.')
        const id = await window.wally.branchAndSend({ sessionId, atUuid, text, attachments, settings })
        onBranched?.(sessionId, id, cwd)
      } catch (e) {
        if (!mounted.current) restore('branch', text, attachments)
        throw e
      }
    },
    [sessionId, cwd, settings, onBranched, ensureTrust, restore, items],
  )

  const searchFiles = useCallback(
    (query: string) =>
      window.wally
        .searchFiles(cwd, query)
        .then((result) => result.paths.map((path) => relativeTo(path, cwd) ?? path)),
    [cwd],
  )

  const { aside, ask, close: closeAside } = useAside(sessionId)

  const history = useMemo(() => promptHistory(conversation), [conversation])

  return (
    <>
      {askingTrust && <TrustDialog cwd={cwd} onChoose={onTrustChoice} />}
      {aside && <AsidePanel aside={aside} onClose={closeAside} cwd={cwd} onOpenFile={onOpenFile} />}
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
        // Un brouillon n'a pas encore de fichier de session : rien à interroger.
        {...(isNew || locked ? {} : { onAside: ask })}
        {...(aside ? { onAsideClose: closeAside } : {})}
        {...(isNew || locked || !onBranched ? {} : { onBranch: branch })}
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
/** `claudeReady` : redemandé quand Claude Code vient d'être installé ou connecté. */
function useComposerCatalog(cwd: string, claudeReady: boolean): ComposerCatalog | null {
  const [catalog, setCatalog] = useState<ComposerCatalog | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `claudeReady` relance la demande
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
  }, [cwd, claudeReady])
  return catalog
}
