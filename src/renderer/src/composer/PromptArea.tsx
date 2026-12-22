import type { Attachment, ComposerCatalog, RequestAnswer, RunSettings, RunState } from '@shared/runner'
import { useEffect, useMemo, useRef } from 'react'
import { type ChatActions, ChatActionsContext, type OpenFileOptions } from '../chat/context'
import { resolvePath } from '../chat/lib/paths'
import { ComposerBar, type ComposerBarProps } from './ComposerBar'
import { useLatest } from './hooks'
import { RequestCard } from './requests/RequestCard'
import { ActivityLine, BackgroundTasks, QueueList, RunError } from './StatusStrip'

export interface PromptAreaProps {
  /** Id de session : un brouillon par session (49) ; la barre repart de zéro quand il change. */
  draftKey: string
  /** Dossier de la session : chemins affichés relatifs, liens des demandes résolus depuis lui. */
  cwd: string
  /** Envoi impossible (session ouverte au terminal…) : barre désactivée, ce message à la place. */
  lockedReason?: string
  /** `null` : en chargement. */
  catalog: ComposerCatalog | null
  /** Choix courant ; une clé absente = la valeur de `catalog.defaults`. */
  settings: RunSettings
  onSettingsChange: (next: RunSettings) => void
  /** Absent : aucun run (session au repos). */
  run: RunState | undefined
  /** Pendant un tour, l'intégration met le prompt en file d'attente. */
  /** `steer` : pendant un tour, glisser le message dans ce tour au lieu de le mettre en file. */
  /** `shell` : mode `!commande`, `text` est alors la commande sans le `!`. */
  onSend: (text: string, attachments: Attachment[], steer?: boolean, shell?: boolean) => void
  onStop: () => void
  /** Question à côté (`/btw`, ⌥↵). Absente : la fonction n'est pas offerte. */
  onAside?: (question: string) => void
  /** Présente quand le panneau est ouvert : Échap le ferme avant d'arrêter Claude. */
  onAsideClose?: () => void
  /** « Modifier » un message ou « Repartir » d'une réponse (voir `ComposerBar`). Absente : pas de branche. */
  onBranch?: ComposerBarProps['onBranch']
  onRemoveQueued: (id: string) => void
  onAnswer: (requestId: string, answer: RequestAnswer) => void
  /** Chemins relatifs au `cwd`, pour `@`. */
  searchFiles: (query: string) => Promise<string[]>
  /** Chemin absolu d'un fichier déposé ou choisi ; `''` s'il n'en a pas. */
  pathForFile: (file: File) => string
  /** Prompts précédents, le plus récent d'abord (48). */
  history: string[]
  /** Chemin cliqué dans une demande ou le plan : absolu (résolu depuis `cwd`) ou `~/…`. */
  onOpenFile?: (path: string, line?: number, options?: OpenFileOptions) => void
}

/**
 * Tout ce qui pilote Claude, sous le chat (spec §4 « Barre de prompt ») : de haut en bas, la demande
 * de Claude en attente, la file d'attente, l'indicateur d'activité (ou l'erreur), la barre de prompt.
 * Composant pur : tout passe par les props, rien ne parle au processus principal.
 */
export function PromptArea({
  draftKey,
  cwd,
  lockedReason,
  catalog,
  settings,
  onSettingsChange,
  run,
  onSend,
  onStop,
  onAside,
  onAsideClose,
  onBranch,
  onRemoveQueued,
  onAnswer,
  searchFiles,
  pathForFile,
  history,
  onOpenFile,
}: PromptAreaProps) {
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const openFile = useLatest(onOpenFile)

  // Les liens des cartes (FileLink, Markdown du plan) passent par le même contexte que le chat.
  const actions = useMemo<ChatActions>(
    () => ({
      cwd,
      resolve: (path) => resolvePath(path, cwd),
      openFile: (path, line, options) => openFile.current?.(resolvePath(path, cwd), line, options),
      contentResized: () => {},
    }),
    [cwd, openFile],
  )

  // Une nouvelle demande prend le focus, sauf si l'utilisateur est en train d'écrire ou travaille
  // ailleurs dans la fenêtre ; une fois la dernière traitée, le focus revient à la saisie.
  const requestId = run?.requests[0]?.id
  useEffect(() => {
    const area = root.current
    if (!area) return
    const focused = document.activeElement
    const lost = !focused || focused === document.body
    const inside = focused instanceof Node && area.contains(focused)
    const typing = focused === input.current && (input.current?.value.trim() ?? '') !== ''
    if (!lost && (!inside || typing)) return
    if (requestId) area.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    else if (!lockedReason) input.current?.focus()
  }, [requestId, lockedReason])

  const requests = run?.requests ?? []
  // Un run tombé a rendu sa file à la barre (state/runs.ts) : plus rien à afficher en attente.
  const queue = run && run.phase !== 'closed' ? run.queue : []

  return (
    <ChatActionsContext.Provider value={actions}>
      <div ref={root} className="mx-auto flex w-full max-w-[760px] min-w-0 flex-col gap-2">
        {requests.length > 0 && <RequestCard requests={requests} onAnswer={onAnswer} />}
        {queue.length > 0 && <QueueList queue={queue} onRemove={onRemoveQueued} />}
        {run?.error && <RunError message={run.error} />}
        {run && <ActivityLine run={run} />}
        {run && <BackgroundTasks run={run} />}
        <ComposerBar
          key={draftKey}
          draftKey={draftKey}
          lockedReason={lockedReason}
          catalog={catalog}
          settings={settings}
          onSettingsChange={onSettingsChange}
          run={run}
          onSend={onSend}
          onStop={onStop}
          {...(onAside ? { onAside } : {})}
          {...(onAsideClose ? { onAsideClose } : {})}
          {...(onBranch ? { onBranch } : {})}
          searchFiles={searchFiles}
          pathForFile={pathForFile}
          history={history}
          inputRef={input}
        />
      </div>
    </ChatActionsContext.Provider>
  )
}
