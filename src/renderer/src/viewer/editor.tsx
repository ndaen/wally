import type { FileDiff } from '@shared/files'
import { TriangleAlert } from 'lucide-react'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DiffEditor, DiffStats, SourceEditor } from './codemirror'
import { baseName, wrapsLines } from './lib'
import { LoadingState, StateMessage } from './states'

/**
 * Vues CodeMirror (source et diff). CodeMirror n'est chargé qu'au premier fichier ouvert en source :
 * le module `./codemirror` et chaque grammaire sont des morceaux séparés du bundle.
 */

type CodeMirrorModule = typeof import('./codemirror')

let loading: Promise<CodeMirrorModule> | null = null
let loaded: CodeMirrorModule | null = null

function useCodeMirror(): { cm: CodeMirrorModule | null; failed: boolean } {
  const [cm, setCm] = useState(loaded)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (cm) return
    let alive = true
    loading ??= import('./codemirror')
    loading.then(
      (module) => {
        loaded = module
        if (alive) setCm(module)
      },
      () => {
        loading = null
        if (alive) setFailed(true)
      },
    )
    return () => {
      alive = false
    }
  }, [cm])
  return { cm, failed }
}

function EditorFailed() {
  return (
    <StateMessage
      icon={TriangleAlert}
      tone="error"
      title="Éditeur indisponible"
      detail="Le module d'affichage du code n'a pas pu être chargé."
    />
  )
}

/** Le dernier contenu, lisible par un effet sans en faire une dépendance. */
function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value)
  useLayoutEffect(() => {
    ref.current = value
  })
  return ref
}

// ─── Source ─────────────────────────────────────────────────────────────────

export function SourceView({
  path,
  text,
  reveal,
  revealed,
  autoFocus = false,
}: {
  path: string
  text: string
  reveal?: { line: number; nonce: number } | undefined
  /** Dernier saut fait (`chemin#nonce`), gardé par la visionneuse : pas rejoué au retour en source. */
  revealed: RefObject<string | undefined>
  autoFocus?: boolean
}) {
  const { cm, failed } = useCodeMirror()
  const host = useRef<HTMLDivElement>(null)
  const latestText = useLatest(text)
  const [editor, setEditor] = useState<SourceEditor | null>(null)

  // L'éditeur naît une fois par fichier, avec sa grammaire déjà chargée (pas de texte qui se
  // colore après coup) ; les nouveaux contenus du même fichier passent ensuite par `setText`.
  useEffect(() => {
    if (!cm) return
    let alive = true
    let created: SourceEditor | null = null
    const length = latestText.current.length
    cm.languageFor(baseName(path), length).then((language) => {
      if (!alive || !host.current) return
      created = cm.createSourceEditor(host.current, {
        text: latestText.current,
        language,
        wrap: wrapsLines(path, length),
      })
      setEditor(created)
    })
    return () => {
      alive = false
      created?.destroy()
      setEditor(null)
    }
  }, [cm, path, latestText])

  useEffect(() => {
    editor?.setText(text)
  }, [editor, text])

  const revealLine = reveal?.line
  const revealKey = reveal ? `${path}#${reveal.nonce}` : undefined
  useEffect(() => {
    if (!editor || revealLine === undefined || revealKey === revealed.current) return
    revealed.current = revealKey
    editor.reveal(revealLine)
    editor.focus()
  }, [editor, revealLine, revealKey, revealed])

  useEffect(() => {
    if (editor && autoFocus) editor.focus()
  }, [editor, autoFocus])

  return (
    <div className="relative h-full min-h-0">
      <div ref={host} className="selectable h-full" />
      {!editor && (failed ? <EditorFailed /> : <LoadingState />)}
    </div>
  )
}

// ─── Diff ───────────────────────────────────────────────────────────────────

export function DiffView({ diff, onStats }: { diff: FileDiff; onStats?: (stats: DiffStats) => void }) {
  const { cm, failed } = useCodeMirror()
  const host = useRef<HTMLDivElement>(null)
  const latestStats = useLatest(onStats)
  const [editor, setEditor] = useState<DiffEditor | null>(null)
  const { path } = diff
  const original = diff.original ?? ''
  const modified = diff.modified ?? ''

  useEffect(() => {
    if (!cm) return
    let alive = true
    let created: DiffEditor | null = null
    const length = Math.max(original.length, modified.length)
    cm.languageFor(baseName(path), length).then((language) => {
      if (!alive || !host.current) return
      created = cm.createDiffEditor(host.current, {
        original,
        modified,
        language,
        wrap: wrapsLines(path, length),
      })
      latestStats.current?.(created.stats)
      setEditor(created)
    })
    return () => {
      alive = false
      created?.destroy()
      setEditor(null)
    }
  }, [cm, path, original, modified, latestStats])

  return (
    <div className="relative h-full min-h-0">
      <div ref={host} className="selectable h-full" />
      {!editor && (failed ? <EditorFailed /> : <LoadingState />)}
    </div>
  )
}
