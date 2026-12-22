import {
  type Attachment,
  type ComposerCatalog,
  type RunSettings,
  type RunState,
  UNMENTIONABLE_PATH_MESSAGE,
} from '@shared/runner'
import {
  ArrowUp,
  ClipboardList,
  CornerDownRight,
  File as FileIcon,
  Folder,
  GitBranch,
  Hand,
  ListEnd,
  PencilLine,
  Plus,
  Square,
  SquareTerminal,
  X,
  Zap,
} from 'lucide-react'
import {
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { cx } from '../chat/ui'
import { ipcErrorMessage } from '../lib/ipcError'
import { baseName, dirName } from '../lib/path'
import { markParkedEdit } from '../state/drafts'
import { loadDraft, saveDraft } from '../state/prefs'
import { ContextGauge } from './ContextGauge'
import { useLatest } from './hooks'
import { type BranchDraft, onEditRequest } from './lib/editRequest'
import { isTurnActive } from './lib/format'
import { HISTORY_START, type HistoryNav, onFirstLine, onLastLine, stepHistory } from './lib/history'
import { type ImageAttachment, imagePlan, imageUrl, readImage } from './lib/images'
import { mergeQueueIntoDraft, onQueueRestored, restoreNotice } from './lib/queueRestore'
import {
  defaultModelHint,
  EFFORT_LABELS,
  effectiveMode,
  effortChoices,
  MODES,
  modeInfo,
  modelChoices,
  modelLabel,
  nextMode,
  withModel,
  withSetting,
} from './lib/settings'
import { onShellPrefill, prefillText } from './lib/shellPrefill'
import { applyCompletion, filterCommands, findTrigger, mentionFor } from './lib/triggers'
import { cycle, OptionList, type OptionRow, optionId, Picker } from './parts'

export interface ComposerBarProps {
  /** Id de session : un brouillon par session (49). Le composant est remonté quand il change. */
  draftKey: string
  lockedReason?: string
  catalog: ComposerCatalog | null
  settings: RunSettings
  onSettingsChange: (next: RunSettings) => void
  run: RunState | undefined
  /** `shell` : mode `!commande`, `text` est alors la commande sans le `!`. */
  onSend: (text: string, attachments: Attachment[], steer?: boolean, shell?: boolean) => void
  onStop: () => void
  /** Question à côté (`/btw question` ou ⌥↵) : jamais écrite dans la conversation. */
  onAside?: (question: string) => void
  /** Présente quand le panneau est ouvert : Échap le ferme avant d'arrêter Claude. */
  onAsideClose?: () => void
  /**
   * « Modifier » un message ou « Repartir » d'une réponse : l'envoi crée une branche. Résolue une fois la branche
   * ouverte (l'appelant bascule alors sur elle), rejetée si elle est refusée. Absente : pas de branche.
   */
  onBranch?: (draft: BranchDraft) => Promise<unknown>
  searchFiles: (query: string) => Promise<string[]>
  pathForFile: (file: File) => string
  history: string[]
  inputRef: RefObject<HTMLTextAreaElement | null>
}

interface Chip {
  id: number
  attachment: Attachment
}

interface Stash {
  text: string
  chips: Chip[]
}

/**
 * Le prochain envoi crée une branche. `edit` : le message visé est dans la saisie, `stash` est le brouillon
 * d'avant, rendu à la sortie. `fork` : la saisie reste le brouillon, il n'y a rien à rendre.
 */
type Editing = { kind: 'edit'; targetId: string; stash: Stash } | { kind: 'fork'; targetId: string }

/** Éditions en cours des sessions quittées sans envoyer, par `draftKey` (en mémoire : perdues à la fermeture). */
const parkedEdits = new Map<string, { editing: Editing; text: string; chips: Chip[]; lastChipId: number }>()

const MODE_ICONS = {
  default: Hand,
  acceptEdits: PencilLine,
  plan: ClipboardList,
  auto: Zap,
} as const

/** Pause de frappe avant de chercher les fichiers de `@`. */
const SEARCH_DELAY = 120
const MAX_FILE_ROWS = 50

/**
 * La barre de prompt (32-38, 48, 49) : saisie qui grandit, `@` fichiers, `/` commandes, pièces
 * jointes, historique, mode, modèle, effort, jauge, Envoyer / Stop. Tout vient des props.
 */
export function ComposerBar({
  draftKey,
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
  searchFiles,
  pathForFile,
  history,
  inputRef,
}: ComposerBarProps) {
  const locked = lockedReason !== undefined
  const busy = isTurnActive(run?.phase)
  const listId = useId()
  const shellHintId = useId()

  // Une édition laissée en changeant de session reprend où elle en était.
  const [parked] = useState(() => parkedEdits.get(draftKey))
  // Le texte d'un `fork` est le brouillon enregistré, qui a pu recevoir des messages rendus entre-temps.
  const [text, setText] = useState(() =>
    parked?.editing.kind === 'edit' ? parked.text : loadDraft(draftKey),
  )
  /** Position du curseur quand la saisie a le focus et rien de sélectionné ; sinon `null`. */
  const [caret, setCaret] = useState<number | null>(null)
  const [chips, setChips] = useState<Chip[]>(parked?.chips ?? [])
  const [reading, setReading] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const [nav, setNav] = useState<HistoryNav>(HISTORY_START)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const [found, setFound] = useState<{ query: string; paths: string[] } | null>(null)
  const [dragging, setDragging] = useState(false)
  const nextCaret = useRef<number | null>(null)
  const chipId = useRef(parked?.lastChipId ?? 0)
  const fileInput = useRef<HTMLInputElement>(null)
  const search = useLatest(searchFiles)
  const textRef = useLatest(text)
  const [editing, setEditing] = useState<Editing | null>(parked?.editing ?? null)
  const [branching, setBranching] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const editingRef = useLatest(editing)
  const chipsRef = useLatest(chips)
  const branchingRef = useLatest(branching)

  // ─── Brouillon (49) ───
  // En édition, le brouillon est celui d'avant : le texte du message édité n'y entre jamais. Une branche en
  // cours d'ouverture emporte le sien (refusée, il revient : la barre l'a encore, ou l'appelant le rend).
  const draft = editing?.kind === 'edit' ? editing.stash.text : editing && branching ? '' : text
  const draftRef = useLatest(draft)
  useEffect(() => {
    const timer = setTimeout(() => saveDraft(draftKey, draft), 300)
    return () => clearTimeout(timer)
  }, [draftKey, draft])
  useEffect(() => () => saveDraft(draftKey, draftRef.current), [draftKey, draftRef])
  // Le run est tombé avec des messages en attente : ils reviennent dans le brouillon, avec un avis.
  useEffect(
    () =>
      onQueueRestored(draftKey, (queue) => {
        setText((current) => mergeQueueIntoDraft(current, queue))
        setNotice(restoreNotice(queue))
      }),
    [draftKey],
  )

  // ─── Branches : modifier un message, repartir d'une réponse ───
  // Démontée en pleine édition, la barre la range pour son retour. Déjà envoyée : c'est à l'appelant de
  // rendre le texte en cas de refus.
  useEffect(() => {
    parkedEdits.delete(draftKey)
    markParkedEdit(draftKey, false)
    return () => {
      if (!editingRef.current || branchingRef.current) return
      parkedEdits.set(draftKey, {
        editing: editingRef.current,
        text: textRef.current,
        chips: chipsRef.current,
        lastChipId: chipId.current,
      })
      // Le texte d'un `fork` est déjà le brouillon enregistré : il signale la session à lui seul.
      markParkedEdit(draftKey, editingRef.current.kind === 'edit')
    }
  }, [draftKey, editingRef, branchingRef, textRef, chipsRef])
  const restoreStash = useLatest((stash: Stash) => {
    nextCaret.current = stash.text.length
    setText(stash.text)
    setChips(stash.chips)
  })
  // Pas d'abonné pendant un tour ou verrouillée : les boutons du fil n'apparaissent pas.
  const canBranch = onBranch !== undefined && !locked && !busy && !branching
  useEffect(() => {
    if (!canBranch) return
    return onEditRequest((request) => {
      const current = editingRef.current
      const stash = current?.kind === 'edit' ? current.stash : null
      setEditError(null)
      setNav(HISTORY_START)
      if (request.kind === 'fork') {
        if (stash) restoreStash.current(stash)
        setEditing({ kind: 'fork', targetId: request.targetId })
        requestAnimationFrame(() => inputRef.current?.focus())
        return
      }
      setEditing({
        kind: 'edit',
        targetId: request.targetId,
        stash: stash ?? { text: textRef.current, chips: chipsRef.current },
      })
      const at = request.text.length
      // Un message qui finit par `@chemin` n'ouvre pas la liste des fichiers (↵ enverrait, pas compléter).
      const recalled = findTrigger(request.text, at)
      setDismissed(recalled ? `${recalled.kind}:${recalled.start}` : null)
      nextCaret.current = at
      setText(request.text)
      setCaret(at)
      setChips(
        request.attachments.map((attachment) => {
          chipId.current += 1
          return { id: chipId.current, attachment }
        }),
      )
      requestAnimationFrame(() => inputRef.current?.focus())
    })
  }, [canBranch, editingRef, textRef, chipsRef, inputRef, restoreStash])

  /** Quitte le mode : une édition rend le brouillon d'avant, un `fork` laisse la saisie telle quelle. */
  const leaveEdit = (current: Editing) => {
    if (current.kind === 'edit') restoreStash.current(current.stash)
    setEditing(null)
    setEditError(null)
  }

  const branch = async (current: Editing) => {
    if (!onBranch) return
    setBranching(true)
    setEditError(null)
    try {
      await onBranch({
        kind: current.kind,
        targetId: current.targetId,
        text: text.trim(),
        attachments: chips.map((c) => c.attachment),
      })
      leaveEdit(current)
      if (current.kind === 'fork') restoreStash.current({ text: '', chips: [] }) // parti dans la branche
    } catch (e) {
      // Refus : le texte reste dans la barre, rien n'est perdu.
      setEditError(ipcErrorMessage(e))
    } finally {
      setBranching(false)
    }
  }

  // ─── Hauteur de la saisie et curseur après un remplacement ───
  // biome-ignore lint/correctness/useExhaustiveDependencies: la hauteur suit le texte
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
    if (nextCaret.current !== null) {
      el.setSelectionRange(nextCaret.current, nextCaret.current)
      nextCaret.current = null
    }
  }, [text, inputRef])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  // ─── `@` et `/` ───
  const trigger = caret === null || locked ? null : findTrigger(text, caret)
  const triggerId = trigger ? `${trigger.kind}:${trigger.start}` : null
  useEffect(() => {
    if (dismissed !== null && dismissed !== triggerId) setDismissed(null)
  }, [dismissed, triggerId])

  const commands =
    trigger?.kind === 'command' && catalog ? filterCommands(catalog.commands, trigger.query) : []
  const menu: 'file' | 'command' | null =
    trigger && triggerId !== dismissed
      ? trigger.kind === 'file'
        ? 'file'
        : catalog === null || commands.length > 0
          ? 'command'
          : null
      : null
  const fileQuery = menu === 'file' && trigger ? trigger.query : null

  useEffect(() => {
    // Liste fermée : on oublie les résultats, pour ne pas montrer ceux d'un autre `@` à la réouverture.
    if (fileQuery === null) {
      setFound(null)
      return
    }
    let live = true
    const timer = setTimeout(() => {
      search.current(fileQuery).then(
        (paths) => live && setFound({ query: fileQuery, paths: paths.slice(0, MAX_FILE_ROWS) }),
        () => live && setFound({ query: fileQuery, paths: [] }),
      )
    }, SEARCH_DELAY)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [fileQuery, search])

  // Une nouvelle liste repart de son premier élément.
  const rowsKey = menu === 'file' ? `f:${found?.query}` : menu === 'command' ? `c:${trigger?.query}` : ''
  useEffect(() => {
    if (rowsKey) setActive(0)
  }, [rowsKey])

  const filePaths = menu === 'file' ? (found?.paths ?? []) : []
  const searching = menu === 'file' && found?.query !== fileQuery
  const rows: OptionRow[] =
    menu === 'file'
      ? filePaths.map((path) => ({
          key: path,
          label: <FileRowLabel path={path} />,
        }))
      : commands.map((c, index) => ({
          // Le catalogue peut avoir deux lignes du même nom (commande du CLI et de l'utilisateur).
          key: `${c.name}:${index}`,
          label: (
            <span className="font-mono text-[12px]">
              /{c.name}
              {c.argumentHint && <span className="text-ink-faint"> {c.argumentHint}</span>}
            </span>
          ),
          hint: c.description,
        }))

  const complete = (index: number) => {
    if (!trigger) return
    const insert =
      menu === 'file'
        ? filePaths[index] !== undefined
          ? mentionFor(filePaths[index])
          : null
        : commands[index]
          ? `/${commands[index].name}`
          : null
    if (insert === null) {
      if (menu === 'file' && filePaths[index] !== undefined) setNotice(UNMENTIONABLE_PATH_MESSAGE)
      return
    }
    const result = applyCompletion(text, trigger, insert)
    replaceText(result.text, result.caret)
  }

  // ─── Saisie ───
  const replaceText = (value: string, at: number) => {
    nextCaret.current = at
    setText(value)
    setCaret(at)
  }

  const replaceTextRef = useLatest(replaceText)

  // Un bouton « ! » du chat ou du viewer pré-remplit `!commande` (jamais exécutée, jamais d'écrasement).
  // Verrouillée, la barre ne s'abonne pas : le bouton n'apparaît pas.
  useEffect(() => {
    if (locked) return
    return onShellPrefill((command) => {
      const next = prefillText(textRef.current, command)
      if (next === null) {
        setNotice('La barre contient déjà un brouillon : vide-la d’abord.')
        return
      }
      // Une commande `!` n'a pas de sens dans une branche à ouvrir : la saisie (vide) quitte ce mode.
      if (editingRef.current?.kind === 'fork') setEditing(null)
      replaceTextRef.current(next, next.length)
      // Après le rendu : sur un fichier ouvert, la barre vient de redevenir visible.
      requestAnimationFrame(() => inputRef.current?.focus())
    })
  }, [locked, textRef, inputRef, replaceTextRef, editingRef])

  const syncCaret = (el: HTMLTextAreaElement) => {
    setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : null)
  }

  const onChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value)
    syncCaret(e.target)
  }

  // Mode shell : un `!` en tête. La commande s'exécute entre deux tours seulement (pas pendant un tour,
  // une demande ou avec une file d'attente), sans pièce jointe ; une seule à la fois.
  const shell = editing ? null : shellInput(text)
  const shellRunning = run?.shells?.some((s) => s.running) === true
  const shellRefusal = !shell
    ? null
    : shellRunning
      ? 'Une commande est déjà en cours : attends qu’elle finisse ou arrête-la.'
      : run?.phase === 'running' ||
          run?.phase === 'waiting' ||
          (run?.phase === 'starting' && run.pendingPrompt !== undefined) ||
          (run?.queue.length ?? 0) > 0
        ? 'Le mode shell n’est disponible qu’entre deux tours : attends que Claude ait fini (ou arrête-le).'
        : chips.length > 0
          ? 'Le mode shell n’accepte pas de pièce jointe : retire-la ou enlève le « ! ».'
          : null
  // Un tour, ou une commande `!` en cours : un prompt ordinaire attend en file.
  const queueing = !editing && (busy || shellRunning)
  const canSend =
    !locked &&
    !branching &&
    reading === 0 &&
    (shell ? shell.command !== '' && shellRefusal === null : text.trim() !== '' || chips.length > 0)

  // Question à côté : `/btw question`, ou ⌥↵ sur le texte saisi. Ni pièce jointe ni mode shell.
  const asideQuestion = shell || editing ? null : asideInput(text)
  const ask = (question: string) => {
    if (!onAside) return
    onAside(question)
    replaceText('', 0)
    setNav(HISTORY_START)
    saveDraft(draftKey, '')
  }

  const send = (steer = false) => {
    if (!canSend) return
    if (editing) {
      if (editing.kind === 'fork' && (shellInput(text) || asideInput(text) !== null)) {
        setNotice('Ni commande « ! » ni « /btw » dans une nouvelle branche : Échap pour en sortir.')
        return
      }
      void branch(editing)
      return
    }
    if (asideQuestion !== null) {
      if (onAside) ask(asideQuestion)
      else setNotice('Pas de question à côté avant le premier message de la session.')
      return
    }
    if (shell) onSend(shell.command, [], false, true)
    else
      onSend(
        text.trim(),
        chips.map((c) => c.attachment),
        steer,
      )
    replaceText('', 0)
    setChips([])
    setNav(HISTORY_START)
    saveDraft(draftKey, '')
  }

  const recall = (direction: 'up' | 'down') => {
    if (editing?.kind === 'edit') return false
    const step = stepHistory(nav, history, text, direction)
    if (!step) return false
    setNav(step.nav)
    // En remontant, curseur au début d'un prompt de plusieurs lignes : ↑ continue de remonter.
    const at = direction === 'up' && step.text.includes('\n') ? 0 : step.text.length
    // Un prompt rappelé (« /review ») n'ouvre pas de liste : ↑/↓ continuent dans l'historique.
    const recalled = findTrigger(step.text, at)
    setDismissed(recalled ? `${recalled.kind}:${recalled.start}` : null)
    replaceText(step.text, at)
    return true
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Composition en cours (accents, IME) : ↵ valide la composition, pas le prompt.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    const plain = !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey

    if (menu) {
      const count = rows.length
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setActive((i) => cycle(i, count, e.key === 'ArrowDown' ? 1 : -1))
        return
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && plain && count > 0) {
        e.preventDefault()
        complete(active)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setDismissed(triggerId)
        return
      }
    }

    if (e.key === 'Tab' && e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      onSettingsChange({ ...settings, mode: nextMode(effectiveMode(settings, catalog)) })
      return
    }
    if (e.key === 'Enter' && plain) {
      e.preventDefault()
      send()
      return
    }
    // ⌥↵ : le texte saisi devient une question à côté.
    if (
      e.key === 'Enter' &&
      onAside &&
      !shell &&
      !editing &&
      e.altKey &&
      !e.metaKey &&
      !e.shiftKey &&
      !e.ctrlKey
    ) {
      e.preventDefault()
      if (!onAside || shell) return
      const question = asideInput(text) ?? (/^\/btw\s*$/.test(text.trim()) ? '' : text.trim())
      if (question) ask(question)
      return
    }
    // ⌘↵ pendant un tour : steer (le message entre dans le tour en cours) ; hors tour, un envoi ordinaire.
    if (e.key === 'Enter' && e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey) {
      e.preventDefault()
      send(busy && !shell)
      return
    }
    if (e.key === 'Escape' && editing) {
      e.preventDefault()
      if (!branching) leaveEdit(editing)
      return
    }
    if (e.key === 'Escape' && onAsideClose) {
      e.preventDefault()
      onAsideClose()
      return
    }
    if (e.key === 'Escape' && (busy || shellRunning)) {
      e.preventDefault()
      onStop()
      return
    }
    const el = e.currentTarget
    const collapsed = el.selectionStart === el.selectionEnd
    if (e.key === 'ArrowUp' && plain && collapsed && onFirstLine(text, el.selectionStart)) {
      if (recall('up')) e.preventDefault()
      return
    }
    if (e.key === 'ArrowDown' && plain && collapsed && onLastLine(text, el.selectionStart)) {
      if (recall('down')) e.preventDefault()
    }
  }

  // ─── Pièces jointes (34) ───
  const addAttachment = (attachment: Attachment) => {
    setChips((list) => {
      if (
        attachment.kind === 'file' &&
        list.some((c) => c.attachment.kind === 'file' && c.attachment.path === attachment.path)
      ) {
        return list
      }
      chipId.current += 1
      return [...list, { id: chipId.current, attachment }]
    })
  }

  const addFiles = async (files: File[]) => {
    for (const file of files) {
      if (imagePlan(file.type, file.size) === 'file') {
        const path = pathForFile(file)
        if (path) addAttachment({ kind: 'file', path })
        else setNotice(`« ${file.name} » n’a pas de chemin sur le disque : impossible de le joindre.`)
        continue
      }
      setReading((n) => n + 1)
      try {
        addAttachment(await readImage(file))
      } catch {
        // Image illisible ici (HEIC…) ou trop lourde : le CLI la lira lui-même s'il a son chemin.
        const path = pathForFile(file)
        if (path) addAttachment({ kind: 'file', path })
        else setNotice(`Impossible de lire l’image « ${file.name} ».`)
      } finally {
        setReading((n) => n - 1)
      }
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.files]
    if (files.length === 0) return
    e.preventDefault()
    void addFiles(files)
  }

  const hasFiles = (e: DragEvent) => !locked && e.dataTransfer.types.includes('Files')
  const dropHandlers = {
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      setDragging(true)
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      setDragging(false)
      if (!hasFiles(e)) return
      e.preventDefault()
      void addFiles([...e.dataTransfer.files])
      inputRef.current?.focus()
    },
  }

  // ─── Réglages ───
  const mode = effectiveMode(settings, catalog)
  const ModeIcon = MODE_ICONS[mode]
  const models = modelChoices(catalog)
  const efforts = effortChoices(settings, catalog)
  const defaultModel = defaultModelHint(catalog)
  // Le bouton montre ce qui est en vigueur ; « Par défaut » est la valeur des réglages de l'utilisateur.
  const shownModel = modelLabel(settings.model ?? catalog?.defaults.model, catalog)
  const defaultEffort = catalog?.defaults.effort ? EFFORT_LABELS[catalog.defaults.effort] : null
  const shownEffort = settings.effort ? EFFORT_LABELS[settings.effort] : defaultEffort

  const placeholder = locked
    ? lockedReason || 'Envoi impossible pour cette session.'
    : shellRunning
      ? 'Commande en cours… (Échap pour l’arrêter)'
      : run?.phase === 'waiting'
        ? 'Claude attend ta réponse ci-dessus. ↵ met un message en file, ⌘↵ le glisse dans le tour.'
        : busy
          ? 'Claude travaille : ↵ met ton message en file, ⌘↵ le glisse dans le tour.'
          : editing
            ? 'Message pour la nouvelle branche…'
            : onAside
              ? 'Demande quelque chose à Claude… (« ! » : commande shell, « /btw » ou ⌥↵ : question à côté)'
              : 'Demande quelque chose à Claude… (« ! » pour lancer une commande shell)'

  return (
    <div
      {...dropHandlers}
      className={cx(
        'relative @container w-full rounded-[9px] border bg-raised px-3 pt-3 pb-2 shadow-[0_10px_30px_rgba(0,0,0,0.27),inset_0_1px_0_rgba(255,255,255,0.02)]',
        dragging || shell || editing ? 'border-accent' : 'border-line-strong',
        locked && 'opacity-60',
      )}
    >
      {menu && (
        <OptionList
          id={listId}
          label={menu === 'file' ? 'Fichiers du projet' : 'Commandes'}
          rows={rows}
          active={active}
          onActive={setActive}
          onChoose={complete}
          empty={
            menu === 'command'
              ? 'Chargement des commandes…'
              : searching
                ? 'Recherche…'
                : trigger?.query
                  ? 'Aucun fichier trouvé'
                  : 'Tape un nom de fichier'
          }
          footer="↑↓ pour choisir · ↵ ou Tab pour insérer · Échap pour fermer"
          className="inset-x-0"
        />
      )}

      {chips.length > 0 && (
        <ul aria-label="Pièces jointes" className="mb-2 flex flex-wrap gap-1.5">
          {chips.map((chip) => (
            <AttachmentChip
              key={chip.id}
              attachment={chip.attachment}
              onRemove={() => setChips((list) => list.filter((c) => c.id !== chip.id))}
            />
          ))}
        </ul>
      )}

      {editing && (
        <div
          data-testid="edit-mode"
          className="mb-1.5 flex items-start gap-1.5 text-[11.5px] leading-[1.5] text-accent-ink"
        >
          <GitBranch size={13} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">
              {editing.kind === 'edit'
                ? 'Édition du message — nouvelle branche.'
                : 'Nouvelle branche à partir de cette réponse.'}
            </span>{' '}
            <span className="text-ink-muted">
              La session d’origine reste intacte ; les fichiers modifiés depuis{' '}
              {editing.kind === 'edit' ? 'ce message' : 'cette réponse'} ne sont pas annulés. Échap annule.
            </span>
          </span>
          <button
            type="button"
            disabled={branching}
            onClick={() => leaveEdit(editing)}
            className="shrink-0 rounded px-1.5 text-ink-muted enabled:hover:bg-hover enabled:hover:text-ink disabled:cursor-not-allowed"
          >
            Annuler
          </button>
        </div>
      )}

      {shell && (
        <p
          id={shellHintId}
          data-testid="shell-mode"
          className="mb-1.5 flex items-center gap-1.5 text-[11.5px] text-accent-ink"
        >
          <SquareTerminal size={13} strokeWidth={1.75} aria-hidden />
          <span className="rounded border border-accent-line bg-accent-bg px-1 font-medium">Shell</span>
          <span className="text-ink-muted">
            ↵ exécute la commande dans le dossier du projet ; Claude en verra la sortie.
          </span>
        </p>
      )}

      <textarea
        ref={inputRef}
        rows={2}
        value={text}
        disabled={locked}
        readOnly={branching}
        placeholder={placeholder}
        aria-label="Message pour Claude"
        aria-describedby={shell ? shellHintId : undefined}
        role="combobox"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={menu !== null}
        aria-controls={menu ? listId : undefined}
        aria-activedescendant={menu && rows.length > 0 ? optionId(listId, active) : undefined}
        spellCheck={false}
        onChange={onChange}
        onSelect={(e) => syncCaret(e.currentTarget)}
        onFocus={(e) => syncCaret(e.currentTarget)}
        onBlur={() => setCaret(null)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        className={cx(
          'block max-h-[40vh] w-full resize-none overflow-y-auto bg-transparent text-[13.5px] leading-relaxed text-[#e1e2e5] outline-none placeholder:text-ink-muted disabled:cursor-not-allowed',
          shell && 'font-mono text-[13px]',
        )}
      />

      {editError && (
        <p role="alert" className="mt-1 text-[11.5px] text-del">
          {editError}
        </p>
      )}

      {(notice || reading > 0 || shellRefusal || branching) && (
        <p role="status" className="mt-1 text-[11.5px] text-ink-muted">
          {branching
            ? 'Création de la branche…'
            : reading > 0
              ? 'Préparation de l’image…'
              : (shellRefusal ?? notice)}
        </p>
      )}

      <div className="mt-1.5 flex min-w-0 items-center gap-1">
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          onChange={(e) => {
            void addFiles([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
        <button
          type="button"
          disabled={locked}
          title="Joindre des fichiers ou des images (ou les coller, ou les déposer ici)"
          aria-label="Ajouter du contexte : fichiers ou images"
          onClick={() => fileInput.current?.click()}
          className="mr-1 flex h-[26px] shrink-0 items-center gap-1 rounded-[5px] border border-[#2f3136] bg-[#202125] px-1.5 text-[11px] text-[#7d8087] enabled:hover:text-ink disabled:cursor-not-allowed"
        >
          <Plus size={12} strokeWidth={1.75} aria-hidden />
          <span className="@max-xl:hidden">Ajouter du contexte</span>
        </button>

        <Picker
          label="Mode"
          title={`${modeInfo(mode).description} (⇧Tab pour changer)`}
          icon={<ModeIcon size={12} strokeWidth={1.75} aria-hidden className="shrink-0" />}
          text={modeInfo(mode).label}
          iconOnlyWhenNarrow
          tone={mode === 'default' ? 'normal' : 'accent'}
          disabled={locked}
          value={mode}
          options={MODES.map((m) => ({ value: m.value, label: m.label, detail: m.description }))}
          onChange={(value) => onSettingsChange({ ...settings, mode: value as typeof mode })}
          footer="⇧Tab dans la saisie pour passer au mode suivant"
          width="w-72"
        />

        <Picker
          label="Modèle"
          title={settings.model ? `Modèle : ${shownModel}` : `Modèle par défaut : ${defaultModel || '…'}`}
          text={!catalog ? '…' : (shownModel ?? 'Par défaut')}
          prefix={catalog && shownModel ? undefined : 'Modèle'}
          disabled={locked || !catalog}
          value={settings.model ?? ''}
          options={[
            { value: '', label: 'Par défaut', detail: defaultModel },
            ...models.map((m) => ({ value: m.value, label: m.label, detail: m.description })),
          ]}
          onChange={(value) => onSettingsChange(withModel(settings, value || undefined, catalog))}
          width="w-80"
        />

        {efforts.length > 0 && (
          <Picker
            label="Effort"
            title={
              settings.effort
                ? `Effort : ${EFFORT_LABELS[settings.effort]}`
                : `Effort par défaut${defaultEffort ? ` : ${defaultEffort}` : ''}`
            }
            text={shownEffort ?? 'Par défaut'}
            prefix="Effort"
            disabled={locked}
            value={settings.effort ?? ''}
            options={[
              { value: '', label: 'Par défaut', detail: defaultEffort ?? 'Selon tes réglages' },
              ...efforts.map((e) => ({ value: e, label: EFFORT_LABELS[e] })),
            ]}
            onChange={(value) =>
              onSettingsChange(withSetting(settings, 'effort', (value || undefined) as RunSettings['effort']))
            }
            width="w-52"
          />
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5 pl-1">
          {run && <ContextGauge context={run.context} rateLimits={run.rateLimits} />}
          {(busy || shellRunning) && (
            <BarButton label="Arrêter (Échap)" tone="stop" onClick={onStop}>
              <Square size={11} strokeWidth={2.5} fill="currentColor" />
            </BarButton>
          )}
          {busy && canSend && !shell && !editing && (
            <BarButton label="Glisser dans le tour en cours (⌘↵)" tone="send" onClick={() => send(true)}>
              <CornerDownRight size={14} strokeWidth={2} />
            </BarButton>
          )}
          {(!queueing || canSend) && (
            <BarButton
              label={
                shell
                  ? 'Exécuter la commande (↵)'
                  : editing
                    ? 'Envoyer dans une nouvelle branche (↵)'
                    : queueing
                      ? 'Mettre en file d’attente (↵)'
                      : 'Envoyer (↵)'
              }
              tone="send"
              disabled={!canSend}
              onClick={() => send()}
            >
              {shell ? (
                <SquareTerminal size={14} strokeWidth={2} />
              ) : queueing ? (
                <ListEnd size={14} strokeWidth={2} />
              ) : (
                <ArrowUp size={15} strokeWidth={2} />
              )}
            </BarButton>
          )}
        </div>
      </div>
    </div>
  )
}

/** `/btw question` : la question à poser à côté ; `null` si ce n'est pas un /btw ou s'il est vide. */
export function asideInput(text: string): string | null {
  const match = /^\/btw(?:\s+([\s\S]*))?$/.exec(text.trim())
  const question = match?.[1]?.trim()
  return question ? question : null
}

/** Mode shell : un `!` en première position ; la commande est ce qui suit. `null` si ce n'est pas un `!`. */
export function shellInput(text: string): { command: string } | null {
  return text.startsWith('!') ? { command: text.slice(1).trim() } : null
}

function FileRowLabel({ path }: { path: string }) {
  const dir = path.includes('/') ? `${dirName(path)}/` : ''
  return (
    <span className="flex min-w-0 items-center gap-1.5 font-mono text-[12px]">
      <FileIcon size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-faint" />
      <span className="min-w-0 truncate">
        <span className="text-ink-muted">{dir}</span>
        {baseName(path)}
      </span>
    </span>
  )
}

function BarButton({
  label,
  tone,
  disabled = false,
  onClick,
  children,
}: {
  label: string
  tone: 'send' | 'stop'
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'grid size-7 place-items-center rounded-md disabled:cursor-not-allowed',
        tone === 'send'
          ? 'bg-accent-strong text-[#ded9ff] enabled:hover:brightness-110 disabled:opacity-45'
          : 'border border-line-strong bg-control text-ink hover:bg-hover',
      )}
    >
      {children}
    </button>
  )
}

function AttachmentChip({ attachment, onRemove }: { attachment: Attachment; onRemove: () => void }) {
  const name = attachment.kind === 'image' ? attachment.name : baseName(attachment.path) || attachment.path
  const isFolder = attachment.kind === 'file' && !/\.[^/]+$/.test(attachment.path)
  return (
    <li
      title={attachment.kind === 'file' ? attachment.path : attachment.name}
      className="flex h-8 max-w-56 min-w-0 items-center gap-1.5 rounded-md border border-line bg-card pr-0.5 pl-1 text-[12px] text-ink-body"
    >
      {attachment.kind === 'image' ? (
        <ImageThumb image={attachment} />
      ) : (
        <span className="grid size-6 shrink-0 place-items-center rounded bg-control text-ink-muted">
          {isFolder ? (
            <Folder size={12} strokeWidth={1.75} aria-hidden />
          ) : (
            <FileIcon size={12} strokeWidth={1.75} aria-hidden />
          )}
        </span>
      )}
      <span className="min-w-0 truncate">{name}</span>
      <button
        type="button"
        title="Retirer"
        aria-label={`Retirer ${name}`}
        onClick={onRemove}
        className="grid size-6 shrink-0 place-items-center rounded text-ink-faint hover:bg-hover hover:text-ink"
      >
        <X size={12} strokeWidth={1.75} />
      </button>
    </li>
  )
}

function ImageThumb({ image }: { image: ImageAttachment }) {
  return <img src={imageUrl(image)} alt="" className="size-6 shrink-0 rounded object-cover" />
}
