import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/dm-mono/latin-400.css'
import '../../styles.css'
import type { TranscriptItem } from '@shared/model'
import type {
  Activity,
  Attachment,
  ComposerCatalog,
  PendingRequest,
  RequestAnswer,
  RunSettings,
  RunState,
} from '@shared/runner'
import { StrictMode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  type AgentControls,
  AgentControlsContext,
  AgentsContext,
  ChatActionsContext,
  ExpansionContext,
  TasksStore,
} from '../../chat/context'
import { ItemView } from '../../chat/items'
import { agentStatesSample, sampleTasks } from '../../chat/sample'
import { cx } from '../../chat/ui'
import { saveDraft } from '../../state/prefs'
import type { BranchDraft } from '../lib/editRequest'
import { isTurnActive } from '../lib/format'
import { PromptArea } from '../PromptArea'
import * as D from './data'

/**
 * Bac à sable de la barre de prompt, pour le développement seulement : `composer-sandbox.html` n'est
 * pas une entrée du build. `npm run sandbox`, puis `/composer-sandbox.html?s=<scénario>`.
 * Il joue le rôle du processus principal : il tient un faux run et répond aux props de `PromptArea`.
 */

interface Scenario {
  id: string
  group: string
  label: string
  run?: () => RunState
  catalog?: ComposerCatalog | null
  settings?: RunSettings
  lockedReason?: string
  /** Brouillon posé avant l'ouverture. */
  draft?: string
  /** Le faux fil montre les cartes d'agents et de tâches de fond de `agentStatesSample`. */
  cards?: boolean
  /** Fil de trois échanges et `onBranch` : « Modifier » un message, « Repartir » d'une réponse (le texte « refus » est rejeté après 800 ms). */
  edit?: boolean
  /** Le faux run avance tout seul (activité, jetons). */
  live?: boolean
}

const EDIT_ITEMS: TranscriptItem[] = [
  { kind: 'prompt', id: 'p1', text: 'Premier message', images: [] },
  { kind: 'turn', id: 't1', blocks: [{ type: 'text', text: 'Réponse au premier message.' }] },
  { kind: 'prompt', id: 'p2', text: 'Deuxième message, modifiable @src/foo.ts', images: [] },
  { kind: 'turn', id: 't2', blocks: [{ type: 'text', text: 'Réponse au deuxième message.' }] },
]

const startedAgo = (ms: number) => Date.now() - ms

const SCENARIOS: Scenario[] = [
  { id: 'repos', group: 'Barre', label: 'Au repos', run: () => D.baseRun({ context: D.CONTEXT_OK }) },
  {
    id: 'frappe',
    group: 'Barre',
    label: 'Frappe avec @ et /',
    draft: 'Regarde @src/midd',
    settings: { model: 'sonnet', effort: 'medium', mode: 'acceptEdits' },
  },
  {
    id: 'shell',
    group: 'Barre',
    label: 'Mode shell (!commande)',
    draft: '!git status --short',
    run: () => D.baseRun({ context: D.CONTEXT_OK }),
  },
  {
    id: 'shell-tour',
    group: 'Tour',
    label: 'Mode shell refusé pendant un tour',
    draft: '!ls -la',
    live: true,
    run: () =>
      D.baseRun({
        phase: 'running',
        turnStartedAt: startedAgo(12_000),
        activity: { kind: 'tool', toolName: 'Bash' },
        outputTokens: 1234,
        context: D.CONTEXT_OK,
      }),
  },
  { id: 'pieces', group: 'Barre', label: 'Pièces jointes', draft: 'Que penses-tu de ces maquettes ?' },
  {
    id: 'chargement',
    group: 'Barre',
    label: 'Catalogue en chargement',
    catalog: null,
  },
  {
    id: 'verrou',
    group: 'Barre',
    label: 'Session verrouillée',
    lockedReason: 'Session ouverte dans le terminal : lecture seule.',
  },
  {
    id: 'tour',
    group: 'Tour',
    label: 'Tour en cours (direct)',
    live: true,
    run: () =>
      D.baseRun({
        phase: 'running',
        turnStartedAt: startedAgo(12_000),
        activity: { kind: 'tool', toolName: 'Bash' },
        outputTokens: 1234,
        context: D.CONTEXT_OK,
        rateLimits: D.LIMITS_OK,
      }),
  },
  {
    id: 'file',
    group: 'Tour',
    label: 'File d’attente',
    draft: 'Et ajoute un test pour le cas expiré',
    run: () =>
      D.baseRun({
        phase: 'running',
        turnStartedAt: startedAgo(83_000),
        activity: { kind: 'writing' },
        outputTokens: 18_420,
        context: D.CONTEXT_OK,
        queue: [
          {
            id: 'q1',
            text: 'Ensuite, mets à jour le README avec la nouvelle API de session',
            attachments: 0,
          },
          {
            id: 'q2',
            text: 'Et compare avec la maquette jointe, en particulier la colonne de gauche qui me semble trop large sur les petits écrans',
            attachments: 2,
          },
        ],
      }),
  },
  {
    id: 'compacte',
    group: 'Tour',
    label: 'Compaction',
    run: () =>
      D.baseRun({ phase: 'running', turnStartedAt: startedAgo(4_000), activity: { kind: 'compacting' } }),
  },
  {
    id: 'erreur',
    group: 'Tour',
    label: 'Erreur',
    run: () =>
      D.baseRun({
        phase: 'closed',
        error:
          'Claude n’a pas pu répondre : API Error 529 {"type":"overloaded_error","message":"Overloaded"}.\nRéessaie dans un moment.',
      }),
  },
  {
    id: 'contexte',
    group: 'Tour',
    label: 'Contexte presque plein',
    run: () =>
      D.baseRun({
        context: { usedTokens: 186_400, windowTokens: 200_000, percent: 93.2 },
        rateLimits: [
          { window: 'five_hour', percent: 88, resetsAt: Math.round((Date.now() + 47 * 60_000) / 1000) },
          { window: 'seven_day', percent: 97, resetsAt: Math.round((Date.now() + 2 * 86_400_000) / 1000) },
        ],
      }),
  },
  {
    id: 'tasks',
    group: 'Tâches de fond',
    label: 'Deux tâches (agent + Bash)',
    cards: true,
    run: () => D.baseRun({ context: D.CONTEXT_OK, tasks: sampleTasks.map((t) => ({ ...t })) }),
  },
  {
    id: 'tasks-agent-demande',
    group: 'Tâches de fond',
    label: 'Demande d’un sous-agent',
    cards: true,
    run: () =>
      D.baseRun({
        phase: 'waiting',
        turnStartedAt: startedAgo(20_000),
        context: D.CONTEXT_OK,
        tasks: sampleTasks.map((t) => ({ ...t })),
        requests: [D.PERM_EDIT_OUTSIDE_FROM_SAMPLE],
      }),
  },
  {
    id: 'edit',
    group: 'Barre',
    label: 'Modifier un message',
    edit: true,
    draft: 'brouillon en cours',
    run: () => D.baseRun({ context: D.CONTEXT_OK }),
  },
  {
    id: 'fork',
    group: 'Barre',
    label: 'Repartir d’une réponse',
    edit: true,
    run: () => D.baseRun({ context: D.CONTEXT_OK }),
  },
  {
    id: 'perm-bash',
    group: 'Demandes',
    label: 'Permission Bash',
    run: () => waiting([D.PERM_BASH]),
  },
  {
    id: 'perm-bash-long',
    group: 'Demandes',
    label: 'Permission Bash (40 lignes)',
    run: () => waiting([D.PERM_BASH_LONG]),
  },
  {
    id: 'perm-bash-oneliner',
    group: 'Demandes',
    label: 'Permission Bash (une ligne de 3000 caractères)',
    run: () => waiting([D.PERM_BASH_ONELINER]),
  },
  {
    id: 'perm-edit',
    group: 'Demandes',
    label: 'Edit hors projet (Refuser)',
    run: () => waiting([D.PERM_EDIT_OUTSIDE]),
  },
  {
    id: 'perm-pile',
    group: 'Demandes',
    label: 'Trois demandes',
    draft: 'Pense aussi à',
    run: () => waiting([D.PERM_WRITE, D.PERM_FETCH, D.PERM_BASH]),
  },
  { id: 'question', group: 'Demandes', label: 'Question simple', run: () => waiting([D.QUESTION_SIMPLE]) },
  {
    id: 'questions',
    group: 'Demandes',
    label: 'Questions, choix multiple, aperçu',
    run: () => waiting([D.QUESTIONS_MULTI]),
  },
  { id: 'plan', group: 'Demandes', label: 'Plan', run: () => waiting([D.PLAN]) },
]

function waiting(requests: PendingRequest[]): RunState {
  return D.baseRun({
    phase: 'waiting',
    turnStartedAt: startedAgo(41_000),
    outputTokens: 3_870,
    requests,
    context: D.CONTEXT_OK,
    rateLimits: D.LIMITS_OK,
  })
}

const LIVE_STEPS: Activity[] = [
  { kind: 'thinking' },
  { kind: 'writing' },
  { kind: 'tool', toolName: 'Read' },
  { kind: 'tool', toolName: 'mcp__linear__create_issue' },
  { kind: 'retrying', attempt: 2 },
  { kind: 'writing' },
]

function initialId(): string {
  const id = new URLSearchParams(location.search).get('s')
  return SCENARIOS.some((s) => s.id === id) ? (id as string) : 'repos'
}

function Stage({ scenario }: { scenario: Scenario }) {
  const draftKey = `bac-a-sable-${scenario.id}`
  // Le brouillon du scénario est posé avant le premier rendu de la barre.
  const [seeded] = useState(() => {
    saveDraft(draftKey, scenario.draft ?? '')
    return true
  })
  const [run, setRun] = useState<RunState | undefined>(() => scenario.run?.())
  const [settings, setSettings] = useState<RunSettings>(scenario.settings ?? {})
  const [log, setLog] = useState<string[]>([])
  const prompts = useRef(D.HISTORY)
  const note = useCallback((line: string) => setLog((l) => [line, ...l].slice(0, 40)), [])
  const [expansion] = useState(() => new Map<string, boolean>())
  const tasksStore = useMemo(() => new TasksStore(), [])
  useLayoutEffect(() => tasksStore.set(run?.tasks ?? []), [tasksStore, run?.tasks])
  const controls = useMemo<AgentControls>(
    () => ({
      tasks: tasksStore,
      canStop: true,
      stopAgent: (id) => {
        note(`stopTask(${id})`)
        setRun((r) =>
          r
            ? {
                ...r,
                tasks: r.tasks.map((t) =>
                  t.id === id ? { ...t, status: 'stopped', endedAt: Date.now() } : t,
                ),
              }
            : r,
        )
      },
      stopAll: () => {
        note('stopAllTasks()')
        setRun((r) =>
          r ? { ...r, tasks: r.tasks.map((t) => ({ ...t, status: 'stopped', endedAt: Date.now() })) } : r,
        )
      },
      openAgentPanel: (id) => note(`openAgentPanel(${id})`),
      agentStartedAt: (agentId) =>
        Object.values(agentStatesSample.agents).find((a) => a.agentId === agentId)?.startedAt,
      agentLabel: (agentId) => {
        const agent = Object.values(agentStatesSample.agents).find((a) => a.agentId === agentId)
        return agent ? [agent.agentType, agent.description].filter(Boolean).join(' · ') : undefined
      },
    }),
    [note, tasksStore],
  )

  const live = scenario.live || run?.phase === 'running'
  const step = useRef(0)
  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => {
      setRun((r) => {
        if (r?.phase !== 'running') return r
        // Un tour lancé depuis la barre s'arrête seul au bout de quelques secondes.
        if (!scenario.live && Date.now() - (r.turnStartedAt ?? 0) > 8000) {
          return {
            ...r,
            phase: 'idle',
            activity: undefined,
            turnStartedAt: undefined,
            queue: r.queue.slice(1),
          }
        }
        step.current = (step.current + 1) % LIVE_STEPS.length
        return {
          ...r,
          activity: LIVE_STEPS[step.current],
          outputTokens: (r.outputTokens ?? 0) + 180 + Math.round(Math.random() * 400),
        }
      })
    }, 1800)
    return () => clearInterval(timer)
  }, [live, scenario.live])

  const onSend = (text: string, attachments: Attachment[], steer?: boolean, shell?: boolean) => {
    const kinds = attachments.map((a) =>
      a.kind === 'image' ? `image ${a.name} (${a.data.length} car.)` : a.path,
    )
    note(
      `onSend(${JSON.stringify(text)}, [${kinds.join(', ')}]${steer ? ', steer' : ''}${shell ? ', shell' : ''})`,
    )
    if (shell) {
      // Comme le vrai run : la commande apparaît, puis sa sortie ; aucun tour ne démarre.
      const uuid = `sh${Date.now()}`
      prompts.current = [`!${text}`, ...prompts.current]
      setRun((r) => ({
        ...(r ?? D.baseRun()),
        shells: [{ uuid, command: text, running: true }],
      }))
      setTimeout(
        () =>
          setRun((r) =>
            r ? { ...r, shells: [{ uuid, command: text, running: false, output: 'ZEBRE-0000' }] } : r,
          ),
        600,
      )
      return
    }
    prompts.current = [text, ...prompts.current]
    setRun((r) => {
      if (r && isTurnActive(r.phase) && steer) return r // glissé dans le tour : rien en file
      if (r && isTurnActive(r.phase)) {
        return {
          ...r,
          queue: [...r.queue, { id: `q${Date.now()}`, text, attachments: attachments.length }],
        }
      }
      return {
        ...(r ?? D.baseRun()),
        phase: 'running',
        error: undefined,
        turnStartedAt: Date.now(),
        activity: { kind: 'thinking' },
        outputTokens: 0,
      }
    })
  }

  const onAnswer = (id: string, answer: RequestAnswer) => {
    note(`onAnswer(${id}, ${JSON.stringify(answer)})`)
    setRun((r) => {
      if (!r) return r
      const requests = r.requests.filter((q) => q.id !== id)
      return requests.length === 0
        ? { ...r, requests, phase: 'running', activity: { kind: 'thinking' } }
        : { ...r, requests }
    })
  }

  return (
    <AgentControlsContext.Provider value={controls}>
      <div className="flex min-w-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col">
          <Toolbar />
          <div className="selectable relative min-h-0 flex-1 overflow-y-auto">
            {scenario.edit ? (
              <ChatActionsContext.Provider
                value={{
                  cwd: D.ROOT,
                  openFile: () => {},
                  resolve: (p) => p,
                  contentResized: () => {},
                  firstPromptId: EDIT_ITEMS[0]?.id ?? null,
                }}
              >
                <ExpansionContext.Provider value={expansion}>
                  <div className="mx-auto w-full max-w-[760px] space-y-3 px-6 py-6">
                    {EDIT_ITEMS.map((item) => (
                      <ItemView key={item.id} item={item} />
                    ))}
                  </div>
                </ExpansionContext.Provider>
              </ChatActionsContext.Provider>
            ) : scenario.cards ? (
              <ChatActionsContext.Provider
                value={{
                  cwd: agentStatesSample.cwd,
                  openFile: () => {},
                  resolve: (p) => p,
                  contentResized: () => {},
                }}
              >
                <AgentsContext.Provider value={agentStatesSample.agents}>
                  <ExpansionContext.Provider value={expansion}>
                    <div className="mx-auto w-full max-w-[760px] space-y-3 px-6 py-6">
                      {agentStatesSample.items.map((item) => (
                        <ItemView key={item.id} item={item} />
                      ))}
                    </div>
                  </ExpansionContext.Provider>
                </AgentsContext.Provider>
              </ChatActionsContext.Provider>
            ) : (
              <FakeChat />
            )}
          </div>
          <div className="shrink-0 px-6 pb-5">
            {seeded && (
              <PromptArea
                draftKey={draftKey}
                cwd={D.ROOT}
                lockedReason={scenario.lockedReason}
                catalog={scenario.catalog === undefined ? D.CATALOG : scenario.catalog}
                settings={settings}
                onSettingsChange={(next) => {
                  note(`onSettingsChange(${JSON.stringify(next)})`)
                  setSettings(next)
                }}
                run={run}
                onSend={onSend}
                onAside={(question) => note(`onAside(${JSON.stringify(question)})`)}
                {...(scenario.edit
                  ? {
                      onBranch: async (request: BranchDraft) => {
                        note(
                          `onBranch(${request.kind}, ${request.targetId}, ${JSON.stringify(request.text)})`,
                        )
                        await new Promise((resolve) => setTimeout(resolve, 800))
                        if (request.text.includes('refus')) throw new Error('Branche refusée (simulation).')
                      },
                    }
                  : {})}
                onStop={() => {
                  note('onStop()')
                  setRun((r) =>
                    r
                      ? { ...r, phase: 'idle', activity: undefined, turnStartedAt: undefined, requests: [] }
                      : r,
                  )
                }}
                onRemoveQueued={(id) => {
                  note(`onRemoveQueued(${id})`)
                  setRun((r) => (r ? { ...r, queue: r.queue.filter((q) => q.id !== id) } : r))
                }}
                onAnswer={onAnswer}
                searchFiles={D.fakeSearch}
                pathForFile={(file) => `/Users/demo/Bureau/${file.name}`}
                history={prompts.current}
                onOpenFile={(path, line) => note(`onOpenFile(${path}${line ? `, ${line}` : ''})`)}
              />
            )}
          </div>
        </main>
        <aside className="flex w-72 shrink-0 flex-col border-l border-line bg-panel">
          <p className="border-b border-line px-3 py-2 text-[10px] font-medium tracking-[0.11em] text-ink-faint uppercase">
            Réglages
          </p>
          <pre
            data-testid="settings"
            className="px-3 py-2 font-mono text-[11px] whitespace-pre-wrap text-ink-code"
          >
            {JSON.stringify(settings, null, 1)}
          </pre>
          <p className="border-y border-line px-3 py-2 text-[10px] font-medium tracking-[0.11em] text-ink-faint uppercase">
            Appels (le plus récent en haut)
          </p>
          <ol
            data-testid="log"
            className="min-h-0 flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] text-ink-code"
          >
            {log.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: journal en ajout seul
              <li key={`${log.length - i}`} className="mb-1.5 [overflow-wrap:anywhere]">
                {line}
              </li>
            ))}
          </ol>
        </aside>
      </div>
    </AgentControlsContext.Provider>
  )
}

/** Faux fil de conversation : le chat sous les menus qui s'ouvrent vers le haut. */
function FakeChat() {
  return (
    <div className="mx-auto w-full max-w-[760px] space-y-6 px-6 py-9 text-[14px] leading-[1.7] text-ink-body">
      <p>
        <span className="font-medium text-ink-strong">Toi</span> — Peux-tu refactorer le middleware d’auth
        pour utiliser le nouveau helper de validation de session ? Les routes d’API existantes doivent
        continuer à marcher.
      </p>
      <p>
        <span className="font-medium text-ink-strong">Claude</span> — Je regarde d’abord le middleware actuel
        et les helpers de session, puis je fais le changement en gardant le comportement des routes publiques.
      </p>
      <p className="text-ink-faint">(faux fil de conversation du bac à sable)</p>
    </div>
  )
}

/** Outils de test : coller une image, en coller une lourde, déposer des fichiers. */
function Toolbar() {
  const textarea = () =>
    document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message pour Claude"]')
  const paste = async (width: number, height: number, noisy: boolean) => {
    const file = await sampleImage(width, height, noisy)
    const data = new DataTransfer()
    data.items.add(file)
    textarea()?.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }
  const drop = () => {
    const data = new DataTransfer()
    data.items.add(new File(['# Notes\n'], 'notes de réunion.md', { type: 'text/markdown' }))
    data.items.add(new File(['create table users();'], 'schema.sql', { type: 'application/sql' }))
    textarea()?.parentElement?.dispatchEvent(
      new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }),
    )
  }
  const button = 'rounded px-1.5 py-0.5 text-accent-ink hover:bg-hover'
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-panel px-4 text-[11.5px] text-ink-muted">
      <span>Tests :</span>
      <button type="button" className={button} onClick={() => void paste(1200, 760, false)}>
        Coller une image
      </button>
      <button type="button" className={button} onClick={() => void paste(3600, 2400, true)}>
        Coller une image lourde
      </button>
      <button type="button" className={button} onClick={drop}>
        Déposer deux fichiers
      </button>
    </div>
  )
}

/** Image PNG d'exemple ; `noisy` : du bruit, incompressible, pour dépasser 3,5 Mo. */
async function sampleImage(width: number, height: number, noisy: boolean): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas indisponible')
  const gradient = ctx.createLinearGradient(0, 0, width, height)
  gradient.addColorStop(0, '#29233c')
  gradient.addColorStop(1, '#6759a9')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#ececef'
  ctx.font = `${Math.round(height / 8)}px sans-serif`
  ctx.fillText('Maquette', width / 10, height / 2)
  if (noisy) {
    const pixels = ctx.getImageData(0, 0, width, height)
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] = Math.random() * 255
      pixels.data[i + 1] = Math.random() * 255
    }
    ctx.putImageData(pixels, 0, 0)
  }
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png'),
  )
  return new File([blob], noisy ? 'capture-lourde.png' : 'maquette.png', { type: 'image/png' })
}

function Sandbox() {
  const [id, setId] = useState(initialId)
  const scenario = SCENARIOS.find((s) => s.id === id) ?? (SCENARIOS[0] as Scenario)
  const groups = [...new Set(SCENARIOS.map((s) => s.group))]
  const choose = (next: string) => {
    setId(next)
    history.replaceState(null, '', `?s=${next}`)
  }
  return (
    <div className="flex h-full">
      <nav className="w-52 shrink-0 overflow-y-auto border-r border-line bg-panel px-2 py-3">
        <p className="px-2 pb-3 text-[12px] font-semibold text-ink-strong">Barre de prompt · bac à sable</p>
        {groups.map((group) => (
          <div key={group} className="mb-3">
            <p className="px-2 pb-1 text-[10px] font-medium tracking-[0.11em] text-ink-faint uppercase">
              {group}
            </p>
            {SCENARIOS.filter((s) => s.group === group).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => choose(s.id)}
                className={cx(
                  'block w-full rounded-md px-2 py-1 text-left text-[12.5px]',
                  s.id === id ? 'bg-active text-ink-strong' : 'text-ink-soft hover:bg-hover',
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <Stage key={scenario.id} scenario={scenario} />
    </div>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('#root introuvable')
createRoot(root).render(
  <StrictMode>
    <Sandbox />
  </StrictMode>,
)
