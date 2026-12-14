import type { PendingRequest, RequestAnswer } from '@shared/runner'
import { ShieldExclamationPoint, ShieldQuestionMark, TriangleExclamationPoint } from 'lucide-react'
import { type ReactNode, useMemo, useRef, useState } from 'react'
import { useChatActions } from '../../chat/context'
import { diffLines, splitLines } from '../../chat/lib/diff'
import { plural } from '../../chat/lib/format'
import { shortenPath } from '../../chat/lib/paths'
import { parseEdits, str } from '../../chat/lib/tools'
import { DiffView, NumberedCode } from '../../chat/tools/cards'
import { FileLink, ShowAllButton } from '../../chat/ui'
import { visibleControls } from '../../lib/visibleControls'
import { useCardKeys } from '../hooks'
import { ActionButton, CardInput } from '../parts'
import { type RequestPosition, RequestShell } from './shell'

type PermissionRequest = Extract<PendingRequest, { kind: 'permission' }>

/** Raisons connues du CLI (en anglais), dites en français ; les autres restent telles quelles. */
function reasonText(reason: string): string {
  if (/outside (of )?(the )?allowed working director/i.test(reason)) {
    return 'Le chemin est en dehors des dossiers autorisés pour cette session.'
  }
  return reason
}

/** L'action porte hors du projet : chemin bloqué, ou raison qui le dit. */
export function isOutsideProject(request: PermissionRequest): boolean {
  return request.blockedPath !== undefined || /outside/i.test(request.decisionReason ?? '')
}

/**
 * Demande de permission (27) : ce que Claude veut faire, aperçu de l'entrée de l'outil, Autoriser /
 * Toujours autoriser / Refuser avec une consigne. `defaultToNo` ou commande Bash longue (repliée par
 * `foldCommand`) : le focus va sur Refuser, et aucune touche seule n'accepte.
 */
export function PermissionCard({
  request,
  position,
  onAnswer,
}: {
  request: PermissionRequest
  position: RequestPosition
  onAnswer: (answer: RequestAnswer) => void
}) {
  const card = useRef<HTMLElement>(null)
  const [message, setMessage] = useState('')
  const [sent, setSent] = useState(false)
  // Une commande Bash longue est repliée ; replié ou non, elle n'a jamais le focus sur Autoriser ni
  // les touches 1 et 2 : on ne valide pas à l'aveugle ce qu'on n'a pas lu en entier.
  const [expanded, setExpanded] = useState(false)
  const command = request.toolName === 'Bash' ? visibleControls(str(request.input.command) ?? '') : ''
  const fold = useMemo(() => foldCommand(command), [command])
  const careful = request.defaultToNo || fold !== null
  const always = request.canAlwaysAllow
  const alwaysLabel = request.alwaysLabel ? visibleControls(request.alwaysLabel) : undefined

  const answer = (decision: 'allow' | 'allow-always' | 'deny') => {
    if (sent) return
    setSent(true)
    const text = message.trim()
    onAnswer(
      decision === 'deny' && text
        ? { kind: 'permission', decision, message: text }
        : { kind: 'permission', decision },
    )
  }

  useCardKeys(card, {
    '1': careful ? undefined : () => answer('allow'),
    '2': careful || !always ? undefined : () => answer('allow-always'),
    '3': () => answer('deny'),
  })

  const outside = isOutsideProject(request)
  // Le chemin du fichier est déjà dans l'aperçu : on ne le répète pas dans la description ni l'alerte.
  const { cwd } = useChatActions()
  const target = str(request.input.file_path) ?? str(request.input.notebook_path)
  const repeats = (text: string | undefined) =>
    text !== undefined && target !== undefined && (text === target || text === shortenPath(target, cwd))
  const description =
    request.description && request.description !== request.title && !repeats(request.description)
      ? clip(visibleControls(request.description), DESCRIPTION_MAX)
      : null
  const Icon = outside ? ShieldExclamationPoint : ShieldQuestionMark

  return (
    <RequestShell
      cardRef={card}
      label="Demande de permission"
      icon={<Icon size={15} strokeWidth={1.75} aria-hidden />}
      tone={outside ? 'warn' : 'normal'}
      title={visibleControls(request.title)}
      agentId={request.agentId}
      position={position}
      footer={
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ActionButton
              variant={careful ? 'secondary' : 'primary'}
              shortcut={careful ? undefined : '1'}
              data-autofocus={careful ? undefined : true}
              disabled={sent}
              onClick={() => answer('allow')}
            >
              Autoriser
            </ActionButton>
            {always && (
              <ActionButton
                shortcut={careful ? undefined : '2'}
                title={alwaysLabel ? `Toujours autoriser : ${alwaysLabel}` : undefined}
                disabled={sent}
                onClick={() => answer('allow-always')}
              >
                Toujours autoriser
              </ActionButton>
            )}
            {always && alwaysLabel && (
              <span className="min-w-0 text-[11.5px] text-ink-faint [overflow-wrap:anywhere]">
                {alwaysLabel}
              </span>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <CardInput
              aria-label="Dire à Claude quoi faire à la place (facultatif)"
              placeholder="Ou dis à Claude quoi faire à la place…"
              value={message}
              disabled={sent}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  answer('deny')
                }
              }}
              className="flex-1"
            />
            <ActionButton
              variant={careful ? 'primary' : 'secondary'}
              shortcut="3"
              data-autofocus={careful ? true : undefined}
              disabled={sent}
              onClick={() => answer('deny')}
            >
              Refuser
            </ActionButton>
          </div>
        </>
      }
    >
      {description && <p className="text-[12px] text-ink-muted [overflow-wrap:anywhere]">{description}</p>}
      <PermissionPreview
        toolName={request.toolName}
        input={request.input}
        fold={fold}
        expanded={expanded}
        onToggle={() => setExpanded((v) => !v)}
      />
      {outside ? (
        <OutsideWarning
          path={repeats(request.blockedPath) ? undefined : request.blockedPath}
          reason={request.decisionReason}
        />
      ) : (
        request.decisionReason && (
          <p className="text-[11.5px] text-ink-faint">
            Raison : {visibleControls(reasonText(request.decisionReason))}
          </p>
        )
      )}
    </RequestShell>
  )
}

function OutsideWarning({ path, reason }: { path?: string | undefined; reason?: string | undefined }) {
  const { cwd } = useChatActions()
  return (
    <div className="flex min-w-0 gap-2 rounded-md border border-warn/30 bg-warn/[0.06] px-2.5 py-2 text-[12px] leading-[1.5]">
      <TriangleExclamationPoint
        size={13}
        strokeWidth={1.75}
        aria-hidden
        className="mt-[2px] shrink-0 text-warn"
      />
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="text-warn">
          <span className="font-medium">Hors du projet</span>
          {path && (
            <>
              {' · '}
              <FileLink path={path} variant="quiet">
                {visibleControls(shortenPath(path, cwd))}
              </FileLink>
            </>
          )}
        </p>
        {reason && <p className="text-ink-muted">{visibleControls(reasonText(reason))}</p>}
      </div>
    </div>
  )
}

// ─── Aperçu de l'entrée de l'outil ──────────────────────────────────────────

/** Longueur maximale de la `description` du modèle, affichée au-dessus de la commande. */
const DESCRIPTION_MAX = 300

const clip = (text: string, max: number): string => {
  const chars = Array.from(text)
  return chars.length > max ? `${chars.slice(0, max).join('')}…` : text
}

/** Lignes et caractères de commande visibles tant que l'aperçu est replié. */
const COMMAND_PREVIEW_LINES = 8
const COMMAND_PREVIEW_CHARS = 500

/** Aperçu replié d'une commande longue (lignes ou caractères), `null` si elle tient en entier. */
export function foldCommand(
  command: string,
): { preview: string; hidden: number; unit: 'ligne' | 'caractère' } | null {
  const lines = splitLines(command)
  const head = lines.slice(0, COMMAND_PREVIEW_LINES).join('\n')
  if (lines.length <= COMMAND_PREVIEW_LINES && head.length <= COMMAND_PREVIEW_CHARS) return null
  const cut = head.slice(0, COMMAND_PREVIEW_CHARS)
  const preview = head.length > COMMAND_PREVIEW_CHARS ? `${cut}…` : head
  // Lignes réellement montrées : la coupe aux caractères peut en retirer parmi les 8 premières.
  const shown = splitLines(cut).length
  return lines.length > shown
    ? { preview, hidden: lines.length - shown, unit: 'ligne' }
    : { preview, hidden: command.length - cut.length, unit: 'caractère' }
}

function PermissionPreview({
  toolName,
  input,
  fold,
  expanded,
  onToggle,
}: {
  toolName: string
  input: Record<string, unknown>
  fold: ReturnType<typeof foldCommand>
  expanded: boolean
  onToggle: () => void
}) {
  switch (toolName) {
    case 'Bash':
      return <CommandPreview input={input} fold={fold} expanded={expanded} onToggle={onToggle} />
    case 'Edit':
    case 'MultiEdit':
      return <EditPreview input={input} />
    case 'Write':
      return <WritePreview input={input} />
    default:
      return <GenericPreview input={input} />
  }
}

function CommandPreview({
  input,
  fold,
  expanded,
  onToggle,
}: {
  input: Record<string, unknown>
  fold: ReturnType<typeof foldCommand>
  expanded: boolean
  onToggle: () => void
}) {
  const full = visibleControls(str(input.command) ?? '')
  const command = fold && !expanded ? fold.preview : full
  const raw = str(input.description)
  const description = raw ? clip(visibleControls(raw), DESCRIPTION_MAX) : undefined
  return (
    <div className="space-y-1.5">
      {description && <p className="text-[12px] text-ink-body">{description}</p>}
      <div className="flex gap-2 rounded-md border border-line bg-card px-3 py-2">
        <span className="font-mono text-[12px] leading-[1.7] text-ink-faint select-none">$</span>
        <pre className="selectable min-w-0 flex-1 font-mono text-[12px] leading-[1.7] whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
          {command}
        </pre>
      </div>
      {fold && <ShowAllButton open={expanded} hidden={fold.hidden} unit={fold.unit} onClick={onToggle} />}
      {input.run_in_background === true && (
        <p className="text-[11.5px] text-ink-faint">Lancée en arrière-plan.</p>
      )}
    </div>
  )
}

function FileBox({
  path,
  meta,
  children,
}: {
  path?: string | undefined
  meta?: ReactNode
  children: ReactNode
}) {
  const { cwd } = useChatActions()
  return (
    <div className="overflow-hidden rounded-md border border-line bg-card">
      {path && (
        <div className="flex min-w-0 items-center gap-2 border-b border-line px-3 py-1.5 text-[11.5px]">
          <FileLink path={path} variant="quiet" className="min-w-0 truncate">
            {visibleControls(shortenPath(path, cwd))}
          </FileLink>
          {meta && <span className="ml-auto shrink-0 text-ink-faint">{meta}</span>}
        </div>
      )}
      <div className="selectable">{children}</div>
    </div>
  )
}

function EditPreview({ input }: { input: Record<string, unknown> }) {
  const edits = useMemo(
    () =>
      parseEdits(input).map((e) => ({
        ...e,
        oldString: visibleControls(e.oldString),
        newString: visibleControls(e.newString),
      })),
    [input],
  )
  const hunks = useMemo(() => edits.map((e) => diffLines(e.oldString, e.newString)), [edits])
  if (hunks.length === 0) return <GenericPreview input={input} />
  return (
    <FileBox
      path={str(input.file_path)}
      meta={edits.length > 1 ? plural(edits.length, 'modification') : undefined}
    >
      <DiffView hunks={hunks} stateKey={`permission:${str(input.file_path)}`} maxRows={16} wrap />
    </FileBox>
  )
}

function WritePreview({ input }: { input: Record<string, unknown> }) {
  const content = str(input.content)
  const lines = useMemo(
    () => splitLines(visibleControls(content ?? '')).map((text, i) => ({ n: i + 1, text })),
    [content],
  )
  if (content === undefined) return <GenericPreview input={input} />
  return (
    <FileBox path={str(input.file_path)} meta={plural(lines.length, 'ligne')}>
      <NumberedCode lines={lines} stateKey={`permission:${str(input.file_path)}`} preview={10} wrap />
    </FileBox>
  )
}

/** Tout autre outil : le fichier visé s'il y en a un, puis l'entrée en JSON. */
function GenericPreview({ input }: { input: Record<string, unknown> }) {
  const path = str(input.file_path) ?? str(input.notebook_path)
  const json = useMemo(
    () => (Object.keys(input).length > 0 ? visibleControls(JSON.stringify(input, null, 2)) : ''),
    [input],
  )
  if (!json) return null
  return (
    <FileBox path={path}>
      <pre className="max-h-40 overflow-auto px-3 py-2 font-mono text-[12px] leading-[1.65] whitespace-pre-wrap text-ink-code [overflow-wrap:anywhere]">
        {json}
      </pre>
    </FileBox>
  )
}
