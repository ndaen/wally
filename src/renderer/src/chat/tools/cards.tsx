import type { ToolCall } from '@shared/model'
import type { RunTask } from '@shared/runner'
import { Check, Circle, CircleCheck, CircleDot } from 'lucide-react'
import { memo, useMemo } from 'react'
import { useAgentControls, useChatActions, useExpanded, useTask } from '../context'
import { type DiffLine, diffLines, diffStats, type FoldedLine, foldContext, splitLines } from '../lib/diff'
import { cleanToolText, plural } from '../lib/format'
import { linkify, shortenPath } from '../lib/paths'
import {
  mcpServer,
  type NumberedLine,
  num,
  parseAskAnswers,
  parseEdits,
  parseNumberedLines,
  parseQuestions,
  parseSearchOutput,
  parseTodos,
  parseWebSearch,
  str,
  toolState,
  toolTarget,
} from '../lib/tools'
import {
  type BadgeState,
  Chevron,
  cx,
  ExternalLink,
  FileLink,
  ImageStrip,
  OutputBlock,
  ShowAllButton,
} from '../ui'
import { Chrono, isRunning, StopButton } from './agentParts'
import { FoldableList, FoldableMarkdown, ToolCard } from './shell'

const PAD = 'px-3 py-2.5'
const FILE_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

/** Fond des lignes de diff, repris de la maquette (6 % d'opacité). */
const DIFF_ROW: Record<DiffLine['kind'], string> = {
  add: 'bg-[rgba(61,162,88,0.06)] text-add',
  del: 'bg-[rgba(189,61,74,0.06)] text-del',
  same: 'text-ink-code',
}
const DIFF_SIGN: Record<DiffLine['kind'], string> = { add: '+', del: '−', same: ' ' }

/** Chemin du fichier dans l'en-tête, raccourci, cliquable. */
function PathTarget({ path }: { path: string | undefined }) {
  const { cwd } = useChatActions()
  if (!path) return null
  return (
    <FileLink path={path} variant="quiet">
      {shortenPath(path, cwd)}
    </FileLink>
  )
}

/** Texte d'erreur ou de résultat brut quand la carte n'a rien de mieux à montrer. */
function ResultText({ call, maxLines = 8 }: { call: ToolCall; maxLines?: number }) {
  const text = useMemo(() => (call.result ? cleanToolText(call.result.text) : ''), [call.result])
  if (!call.result) return null
  // Le message du CLI s'adresse au modèle (« STOP what you are doing… ») : on le dit simplement.
  if (toolState(call) === 'rejected') {
    return (
      <p className={cx(PAD, 'text-[12px] text-del')}>
        {FILE_TOOLS.has(call.name)
          ? 'Refusé : le fichier n’a pas été modifié.'
          : 'Refusé : l’action n’a pas été exécutée.'}
      </p>
    )
  }
  return (
    <div className={PAD}>
      {text ? (
        <OutputBlock
          text={text}
          stateKey={`result:${call.id}`}
          maxLines={maxLines}
          tone={call.result.isError ? 'error' : 'normal'}
          links
        />
      ) : (
        <p className="text-[11.5px] text-ink-faint">Aucune sortie</p>
      )}
      {call.result.images && call.result.images.length > 0 && (
        <ImageStrip images={call.result.images} className="mt-2" />
      )}
      <PersistedOutput call={call} />
    </div>
  )
}

/** « Sortie complète : <chemin> » quand le CLI a déporté une sortie trop longue. */
function PersistedOutput({ call }: { call: ToolCall }) {
  const { cwd } = useChatActions()
  const path = call.result?.persistedPath
  if (!path) return null
  return (
    <p className="mt-2 text-[11.5px] text-ink-muted">
      Sortie complète :{' '}
      <FileLink path={path} variant="quiet" className="text-[11.5px]">
        {shortenPath(path, cwd)}
      </FileLink>
    </p>
  )
}

// ─── Read ───────────────────────────────────────────────────────────────────

export function NumberedCode({
  lines,
  stateKey,
  preview,
  wrap = false,
}: {
  lines: NumberedLine[]
  stateKey: string
  preview: number
  /** Retour à la ligne des lignes longues (aperçu de permission : rien ne doit rester hors de vue). */
  wrap?: boolean
}) {
  const [all, toggle] = useExpanded(`all:${stateKey}`)
  const foldable = lines.length > preview + 2
  const shown = all || !foldable ? lines : lines.slice(0, preview)
  const digits = String(lines[lines.length - 1]?.n ?? 1).length
  return (
    <div className="py-2">
      <pre className="overflow-x-auto font-mono text-[12px] leading-[1.8] text-ink-code">
        <div className={wrap ? 'min-w-0' : 'w-max min-w-full'}>
          {shown.map((line) => (
            <div key={line.n} className="flex px-3">
              <span
                className="shrink-0 pr-4 text-right text-ink-faint select-none"
                style={{ minWidth: `${digits + 2}ch` }}
              >
                {line.n}
              </span>
              <span
                className={wrap ? 'min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre'}
              >
                {line.text || ' '}
              </span>
            </div>
          ))}
        </div>
      </pre>
      {foldable && (
        <div className="px-2">
          <ShowAllButton open={all} hidden={lines.length - preview} onClick={toggle} />
        </div>
      )}
    </div>
  )
}

export function ReadCard({ call }: { call: ToolCall }) {
  const path = str(call.input.file_path)
  const offset = num(call.input.offset)
  const limit = num(call.input.limit)
  const lines = useMemo(
    () => (call.result && !call.result.isError ? parseNumberedLines(call.result.text) : null),
    [call.result],
  )
  const first = lines?.[0]?.n
  const last = lines?.[lines.length - 1]?.n
  const meta =
    first !== undefined && last !== undefined
      ? offset || limit
        ? `lignes ${first}–${last}`
        : plural(lines?.length ?? 0, 'ligne')
      : offset
        ? `dès la ligne ${offset}`
        : null
  const images = call.result?.images ?? []
  return (
    <ToolCard call={call} target={<PathTarget path={path} />} meta={meta}>
      {lines ? (
        <NumberedCode lines={lines} stateKey={call.id} preview={6} />
      ) : images.length > 0 ? (
        <div className={PAD}>
          <ImageStrip images={images} />
        </div>
      ) : call.result ? (
        <ResultText call={call} />
      ) : null}
    </ToolCard>
  )
}

// ─── Edit / MultiEdit ───────────────────────────────────────────────────────

export function DiffView({
  hunks,
  stateKey,
  maxRows = 24,
  wrap = false,
}: {
  hunks: DiffLine[][]
  stateKey: string
  maxRows?: number
  /** Retour à la ligne des lignes longues (aperçu de permission). */
  wrap?: boolean
}) {
  const [all, toggle] = useExpanded(`all:${stateKey}`)
  const folded = useMemo(() => hunks.map((hunk) => foldContext(hunk, 3)), [hunks])
  const total = folded.reduce((n, hunk) => n + hunk.length, 0)
  const foldable = total > maxRows + 2
  let budget = all || !foldable ? Number.POSITIVE_INFINITY : maxRows

  const rows: Array<{ key: string; line: FoldedLine | 'separator' }> = []
  folded.forEach((hunk, h) => {
    if (h > 0 && budget > 0) rows.push({ key: `${h}-sep`, line: 'separator' })
    for (let i = 0; i < hunk.length && budget > 0; i++, budget--) {
      const line = hunk[i]
      if (line) rows.push({ key: `${h}-${i}`, line })
    }
  })

  return (
    <div className="py-2">
      <pre className="overflow-x-auto font-mono text-[12px] leading-[1.8]">
        <div className={wrap ? 'min-w-0' : 'w-max min-w-full'}>
          {rows.map(({ key, line }) =>
            line === 'separator' ? (
              <div key={key} className="my-1 border-t border-dashed border-line" />
            ) : line.kind === 'fold' ? (
              <div key={key} className="px-3 text-ink-faint select-none">
                ⋯ {plural(line.count, 'ligne inchangée', 'lignes inchangées')}
              </div>
            ) : (
              <div
                key={key}
                className={cx(
                  'px-3',
                  wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre',
                  DIFF_ROW[line.kind],
                )}
              >
                <span className="select-none">{DIFF_SIGN[line.kind]} </span>
                {line.text || ' '}
              </div>
            ),
          )}
        </div>
      </pre>
      {foldable && (
        <div className="px-2">
          <ShowAllButton open={all} hidden={total - maxRows} onClick={toggle} />
        </div>
      )}
    </div>
  )
}

export function EditCard({ call }: { call: ToolCall }) {
  const edits = useMemo(() => parseEdits(call.input), [call.input])
  const hunks = useMemo(() => edits.map((e) => diffLines(e.oldString, e.newString)), [edits])
  const stats = useMemo(() => diffStats(hunks.flat()), [hunks])
  const replaceAll = edits.some((e) => e.replaceAll)
  const failed = call.result?.isError
  return (
    <ToolCard
      call={call}
      target={<PathTarget path={str(call.input.file_path)} />}
      meta={
        <>
          {replaceAll && <span>toutes les occurrences</span>}
          {edits.length > 1 && <span>{plural(edits.length, 'modification')}</span>}
          <span className="font-mono">
            <span className="text-add">+{stats.added}</span>{' '}
            <span className="text-del">−{stats.removed}</span>
          </span>
        </>
      }
    >
      {failed && <ResultText call={call} />}
      {hunks.length > 0 && (
        <div className={cx(failed && 'opacity-55')}>
          <DiffView hunks={hunks} stateKey={call.id} />
        </div>
      )}
    </ToolCard>
  )
}

// ─── Write ──────────────────────────────────────────────────────────────────

export function WriteCard({ call }: { call: ToolCall }) {
  const content = str(call.input.content) ?? ''
  const lines = useMemo(() => splitLines(content).map((text, i) => ({ n: i + 1, text })), [content])
  return (
    <ToolCard
      call={call}
      target={<PathTarget path={str(call.input.file_path)} />}
      meta={plural(lines.length, 'ligne')}
    >
      {call.result?.isError && <ResultText call={call} />}
      {lines.length > 0 && (
        <div className={cx(call.result?.isError && 'opacity-55')}>
          <NumberedCode lines={lines} stateKey={call.id} preview={10} />
        </div>
      )}
    </ToolCard>
  )
}

// ─── Bash ───────────────────────────────────────────────────────────────────

const COMPLETION: Record<
  NonNullable<ToolCall['completion']>['status'],
  { state: BadgeState; label: string }
> = {
  completed: { state: 'done', label: 'Terminé' },
  failed: { state: 'error', label: 'Échec' },
  stopped: { state: 'stopped', label: 'Arrêté' },
}

/** Pied d'une commande de fond : chrono et Arrêter tant qu'elle tourne, sinon le résumé de sa fin. */
function BackgroundStatus({
  live,
  completion,
}: {
  live?: RunTask | undefined
  completion?: ToolCall['completion']
}) {
  const { canStop, stopAgent } = useAgentControls()
  if (!live && !completion?.summary) return null
  return (
    <div className="flex min-w-0 items-center gap-2.5 border-t border-line px-3 py-1.5 text-[11.5px]">
      {live ? (
        <>
          <span className="text-ink-faint">
            <Chrono running startedAt={live.startedAt} />
          </span>
          {canStop && <StopButton className="ml-auto" onStop={() => stopAgent(live.id)} />}
        </>
      ) : (
        <span className="min-w-0 truncate text-ink-muted">{completion?.summary}</span>
      )}
    </div>
  )
}

/** Commande et sortie : mémoïsé sur l'appel, pour que le chrono ou le statut de la carte ne le redessinent pas. */
const BashBody = memo(function BashBody({ call }: { call: ToolCall }) {
  const command = str(call.input.command) ?? ''
  const output = useMemo(() => (call.result ? cleanToolText(call.result.text) : ''), [call.result])
  return (
    <>
      <div className="flex gap-2 px-3 py-2">
        <span className="font-mono text-[12px] leading-[1.7] text-ink-faint select-none">$</span>
        <pre className="min-w-0 flex-1 font-mono text-[12px] leading-[1.7] whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
          {command}
        </pre>
      </div>
      {call.result && (
        <div className="border-t border-line px-3 py-2">
          {output ? (
            <OutputBlock
              text={output}
              stateKey={`out:${call.id}`}
              tone={call.result.isError ? 'error' : 'normal'}
              links
            />
          ) : (
            <p className="text-[11.5px] text-ink-faint">Aucune sortie</p>
          )}
          <PersistedOutput call={call} />
        </div>
      )}
    </>
  )
})

export function BashCard({ call }: { call: ToolCall }) {
  const command = str(call.input.command) ?? ''
  const description = str(call.input.description)
  // Pour Bash, seul un `run_in_background` explicite lance en fond (défaut : premier plan).
  const background = call.input.run_in_background === true
  const task = useTask(call.id)
  const live = background && task?.kind === 'bash' && isRunning(task) ? task : undefined
  const completion = background && !live ? call.completion : undefined
  // Le statut de la commande de fond vient de sa tâche ou de sa notification, pas du « lancé » du résultat.
  const status = live
    ? { state: 'running' as const, label: 'En cours' }
    : completion
      ? COMPLETION[completion.status]
      : undefined
  return (
    <ToolCard
      call={call}
      target={description ?? <span className="font-mono">{command.split('\n')[0]}</span>}
      meta={background ? 'arrière-plan' : null}
      {...(status ? { status } : {})}
    >
      <BashBody call={call} />
      <BackgroundStatus live={live} completion={completion} />
    </ToolCard>
  )
}

// ─── Grep / Glob ────────────────────────────────────────────────────────────

/** Une ligne de résultat : chemins raccourcis et cliquables (`chemin:ligne:texte` compris). */
function ResultLine({ line }: { line: string }) {
  const { cwd } = useChatActions()
  const parts = useMemo(() => {
    let offset = 0
    return linkify(line).map((segment) => {
      const start = offset
      offset += segment.text.length
      return { segment, start }
    })
  }, [line])
  return (
    <div className="truncate font-mono text-[12px] leading-[1.75] text-ink-code">
      {parts.map(({ segment, start }) => {
        if (segment.kind === 'path') {
          const suffix = segment.text.slice(segment.text.indexOf(segment.path) + segment.path.length)
          return (
            <FileLink key={start} path={segment.path} line={segment.line} variant="result">
              {shortenPath(segment.path, cwd)}
              {suffix}
            </FileLink>
          )
        }
        return <span key={start}>{segment.text}</span>
      })}
    </div>
  )
}

export function SearchCard({ call }: { call: ToolCall }) {
  const { cwd } = useChatActions()
  const pattern = str(call.input.pattern) ?? ''
  const path = str(call.input.path)
  const filter = str(call.input.glob) ?? str(call.input.type)
  const mode = str(call.input.output_mode) ?? 'files_with_matches'
  const out = useMemo(
    () => (call.result && !call.result.isError ? parseSearchOutput(call.result.text) : null),
    [call.result],
  )
  const unit = call.name === 'Grep' && mode === 'content' ? 'ligne' : 'fichier'
  return (
    <ToolCard
      call={call}
      target={
        <>
          <span className="font-mono text-ink-body">{pattern}</span>
          {filter && <span className="font-mono"> · {filter}</span>}
          {path && (
            <>
              {' '}
              dans{' '}
              <FileLink path={path} variant="quiet">
                {shortenPath(path, cwd)}
              </FileLink>
            </>
          )}
        </>
      }
      meta={out ? (out.count === 0 ? 'aucun résultat' : plural(out.count, unit)) : null}
    >
      {out && out.lines.length > 0 ? (
        <div className={PAD}>
          <FoldableList
            items={out.lines}
            stateKey={call.id}
            render={(line, i) => <ResultLine key={`${i}:${line}`} line={line} />}
          />
          {out.note && <p className="mt-1.5 text-[11.5px] text-ink-faint">{out.note}</p>}
        </div>
      ) : call.result?.isError ? (
        <ResultText call={call} />
      ) : null}
    </ToolCard>
  )
}

// ─── TodoWrite ──────────────────────────────────────────────────────────────

export function TodoCard({ call }: { call: ToolCall }) {
  const todos = useMemo(() => parseTodos(call.input), [call.input])
  const done = todos.filter((t) => t.status === 'completed').length
  return (
    <ToolCard call={call} title="Tâches" meta={`${done}/${todos.length} faites`}>
      <ul className="space-y-1 px-3 py-2.5">
        {todos.map((todo, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: liste figée d'un appel d'outil, la position est l'identité
          <li key={i} className="flex items-start gap-2 text-[13px] leading-[1.55]">
            {todo.status === 'completed' ? (
              <CircleCheck size={13} strokeWidth={1.75} className="mt-[3px] shrink-0 text-ok" />
            ) : todo.status === 'in_progress' ? (
              <CircleDot size={13} strokeWidth={1.75} className="mt-[3px] shrink-0 text-accent-ink" />
            ) : (
              <Circle size={13} strokeWidth={1.75} className="mt-[3px] shrink-0 text-ink-faint" />
            )}
            <span
              className={cx(
                todo.status === 'completed' && 'text-ink-muted line-through decoration-ink-faint',
                todo.status === 'in_progress' && 'text-ink-strong',
                todo.status === 'pending' && 'text-ink-body',
              )}
            >
              {todo.status === 'in_progress' && todo.activeForm ? todo.activeForm : todo.content}
            </span>
          </li>
        ))}
      </ul>
    </ToolCard>
  )
}

// ─── WebFetch / WebSearch ───────────────────────────────────────────────────

export function WebFetchCard({ call }: { call: ToolCall }) {
  const url = str(call.input.url)
  const prompt = str(call.input.prompt)
  const result = call.result && !call.result.isError ? cleanToolText(call.result.text) : ''
  return (
    <ToolCard
      call={call}
      target={
        url ? (
          <ExternalLink href={url} className="text-ink-muted hover:text-accent-ink hover:underline">
            {url.replace(/^https?:\/\//, '')}
          </ExternalLink>
        ) : null
      }
    >
      {(prompt || result) && (
        <div className={cx(PAD, 'space-y-2.5')}>
          {prompt && <p className="text-[12.5px] text-ink-muted italic">« {prompt} »</p>}
          {result && <FoldableMarkdown text={result} stateKey={call.id} maxLines={10} small />}
        </div>
      )}
      {call.result?.isError && <ResultText call={call} />}
    </ToolCard>
  )
}

export function WebSearchCard({ call }: { call: ToolCall }) {
  const query = str(call.input.query) ?? ''
  const parsed = useMemo(
    () => (call.result && !call.result.isError ? parseWebSearch(call.result.text) : null),
    [call.result],
  )
  return (
    <ToolCard
      call={call}
      target={<span className="text-ink-body">« {query} »</span>}
      meta={parsed ? plural(parsed.links.length, 'lien') : null}
    >
      {parsed && (parsed.links.length > 0 || parsed.rest) ? (
        <div className={cx(PAD, 'space-y-2')}>
          {parsed.links.length > 0 && (
            <FoldableList
              items={parsed.links}
              stateKey={call.id}
              max={5}
              unit="lien"
              render={(link) => (
                <div key={link.url} className="flex min-w-0 items-baseline gap-2 py-0.5 text-[12.5px]">
                  <ExternalLink
                    href={link.url}
                    className="truncate text-ink-body hover:text-accent-ink hover:underline"
                  >
                    {link.title}
                  </ExternalLink>
                  <span className="shrink-0 text-[11px] text-ink-faint">{hostOf(link.url)}</span>
                </div>
              )}
            />
          )}
          {parsed.rest && (
            <FoldableMarkdown text={parsed.rest} stateKey={`rest:${call.id}`} maxLines={8} small />
          )}
        </div>
      ) : call.result?.isError ? (
        <ResultText call={call} />
      ) : null}
    </ToolCard>
  )
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// ─── AskUserQuestion ────────────────────────────────────────────────────────

export function QuestionsCard({ call }: { call: ToolCall }) {
  const questions = useMemo(() => parseQuestions(call.input), [call.input])
  const answers = useMemo(() => {
    const given = call.input.answers
    const fromInput =
      given && typeof given === 'object' && !Array.isArray(given)
        ? Object.fromEntries(
            Object.entries(given).filter((e): e is [string, string] => typeof e[1] === 'string'),
          )
        : {}
    return { ...(call.result ? parseAskAnswers(call.result.text) : {}), ...fromInput }
  }, [call.input, call.result])
  return (
    <ToolCard call={call} title="Questions" meta={plural(questions.length, 'question')}>
      <div className="divide-y divide-line">
        {questions.map((q) => {
          const answer = answers[q.question]
          const chosen = new Set(answer ? answer.split(/,\s*/) : [])
          const free =
            answer && !q.options.some((o) => o.label === answer || chosen.has(o.label)) ? answer : null
          return (
            <div key={q.question} className={PAD}>
              <div className="flex items-baseline gap-2">
                {q.header && (
                  <span className="shrink-0 rounded bg-control px-1.5 py-px text-[10.5px] text-ink-muted">
                    {q.header}
                  </span>
                )}
                <p className="text-[13px] leading-[1.55] text-ink">{q.question}</p>
              </div>
              <ul className="mt-2 space-y-1">
                {q.options.map((o) => {
                  const picked = o.label === answer || chosen.has(o.label)
                  return (
                    <li
                      key={o.label}
                      className={cx(
                        'flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-[12.5px]',
                        picked
                          ? 'border-accent-line bg-accent-bg text-ink-strong'
                          : 'border-line text-ink-muted',
                      )}
                    >
                      <span className="mt-[3px] grid size-3 shrink-0 place-items-center">
                        {picked && <Check size={12} strokeWidth={2.25} className="text-accent-ink" />}
                      </span>
                      <span>
                        {o.label}
                        {o.description && <span className="text-ink-faint"> — {o.description}</span>}
                      </span>
                    </li>
                  )
                })}
              </ul>
              {free && (
                <p className="mt-2 text-[12.5px] text-ink-body">
                  <span className="text-ink-faint">Réponse libre : </span>
                  {free}
                </p>
              )}
            </div>
          )
        })}
      </div>
      {call.result?.isError && <ResultText call={call} />}
    </ToolCard>
  )
}

// ─── ExitPlanMode ───────────────────────────────────────────────────────────

export function PlanCard({ call }: { call: ToolCall }) {
  const plan = str(call.input.plan)
  return (
    <ToolCard call={call} title="Plan">
      {plan && (
        <div className="px-4 py-3">
          <FoldableMarkdown text={plan} stateKey={call.id} maxLines={18} />
        </div>
      )}
      {toolState(call) === 'error' && <ResultText call={call} />}
    </ToolCard>
  )
}

// ─── Tout autre outil ───────────────────────────────────────────────────────

export function GenericCard({ call }: { call: ToolCall }) {
  const { cwd } = useChatActions()
  const [showInput, toggleInput] = useExpanded(`input:${call.id}`)
  const target = toolTarget(call, cwd)
  const server = mcpServer(call.name)
  const hasInput = Object.keys(call.input).length > 0
  const json = useMemo(() => (showInput ? JSON.stringify(call.input, null, 2) : ''), [showInput, call.input])
  return (
    <ToolCard
      call={call}
      target={target ? <span className={cx(target.mono && 'font-mono')}>{target.text}</span> : null}
      meta={server}
    >
      {hasInput && (
        <div className="px-3 py-1.5">
          <button
            type="button"
            onClick={toggleInput}
            className="flex items-center gap-1 rounded py-0.5 text-[11.5px] text-ink-muted hover:text-ink"
          >
            <Chevron open={showInput} />
            Entrée
          </button>
          {showInput && (
            <pre className="mt-1 mb-1 overflow-x-auto rounded-md bg-app px-3 py-2 font-mono text-[12px] leading-[1.65] text-ink-code">
              {json}
            </pre>
          )}
        </div>
      )}
      {call.result && (
        <div className={cx(hasInput && 'border-t border-line')}>
          <ResultText call={call} />
        </div>
      )}
    </ToolCard>
  )
}
