import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/dm-mono/latin-400.css'
import '../../styles.css'
import type { FileContent, FileDiff } from '@shared/files'
import { ExternalLink } from 'lucide-react'
import { StrictMode, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { cx } from '../../chat/ui'
import { defaultMode, FileViewer, ToolbarButton, type ViewerMode } from '../FileViewer'
import * as S from './samples'

/**
 * Bac à sable de la visionneuse, pour le développement seulement : `viewer-sandbox.html` n'est pas
 * une entrée du build (electron-vite ne construit que `index.html`), il n'est servi que par le
 * serveur Vite (`npm run dev -- --rendererOnly`, puis `/viewer-sandbox.html?s=<scénario>`).
 */

interface Scenario {
  id: string
  group: string
  label: string
  path: string
  content: () => FileContent | undefined
  error?: string
  hasChanges?: boolean
  diff?: () => FileDiff | undefined
  mode?: ViewerMode
  reveal?: number
  quicklook?: boolean
}

const SCENARIOS: Scenario[] = [
  {
    id: 'ts',
    group: 'Source',
    label: 'TypeScript + ligne 120',
    path: S.TS_PATH,
    content: () => S.tsFile,
    reveal: 120,
  },
  {
    id: 'json',
    group: 'Source',
    label: 'JSON de plusieurs Mo',
    path: `${S.ROOT}/data/events.json`,
    content: S.bigJson,
  },
  {
    id: 'jsonl',
    group: 'Source',
    label: 'JSONL, lignes longues',
    path: `${S.ROOT}/data/session.jsonl`,
    content: S.bigJsonl,
  },
  {
    id: 'svg-src',
    group: 'Source',
    label: 'SVG (source)',
    path: S.SVG_PATH,
    content: () => S.svgFile,
    mode: 'source',
  },
  {
    id: 'json-min',
    group: 'Formater',
    label: 'JSON sur une ligne',
    path: `${S.ROOT}/data/api-response.json`,
    content: S.minifiedJson,
  },
  {
    id: 'js-min',
    group: 'Formater',
    label: 'JS minifié (Prettier)',
    path: S.minifiedJs.path,
    content: () => S.minifiedJs,
  },
  {
    id: 'jsonc',
    group: 'Formater',
    label: 'JSON à commentaires',
    path: S.tsconfigFile.path,
    content: () => S.tsconfigFile,
  },
  {
    id: 'json-broken',
    group: 'Formater',
    label: 'JSON invalide',
    path: S.brokenJson.path,
    content: () => S.brokenJson,
  },
  { id: 'readme', group: 'Aperçu', label: 'README (HTML)', path: S.README_PATH, content: () => S.readmeFile },
  {
    id: 'md',
    group: 'Aperçu',
    label: 'Markdown',
    path: S.MD_PATH,
    content: () => S.mdFile,
    hasChanges: true,
    diff: () => ({
      path: S.MD_PATH,
      original:
        S.mdFile.kind === 'text' ? S.mdFile.text.replace('**en lecture seule**', 'en lecture seule') : '',
      modified: S.mdFile.kind === 'text' ? S.mdFile.text : '',
      binary: false,
    }),
  },
  { id: 'svg', group: 'Aperçu', label: 'SVG (aperçu)', path: S.SVG_PATH, content: () => S.svgFile },
  {
    id: 'image',
    group: 'Aperçu',
    label: 'Grande image',
    path: `${S.ROOT}/assets/hero.png`,
    content: () => S.pngFile(2400, 1500, 'hero.png'),
  },
  {
    id: 'icon',
    group: 'Aperçu',
    label: 'Petite image',
    path: `${S.ROOT}/assets/icon.png`,
    content: () => S.pngFile(160, 120, 'icon.png'),
  },
  {
    id: 'pdf',
    group: 'Aperçu',
    label: 'PDF (à voir dans Electron)',
    path: S.pdfFile.path,
    content: () => S.pdfFile,
  },
  {
    id: 'diff',
    group: 'Changements',
    label: 'Fichier modifié',
    path: S.TS_PATH,
    content: () => S.tsFile,
    hasChanges: true,
    diff: () => S.diffModified,
    mode: 'changes',
  },
  {
    id: 'diff-new',
    group: 'Changements',
    label: 'Nouveau fichier',
    path: S.diffNew.path,
    content: () => S.textFileOf(S.diffNew),
    hasChanges: true,
    diff: () => S.diffNew,
    mode: 'changes',
  },
  {
    id: 'diff-deleted',
    group: 'Changements',
    label: 'Fichier supprimé',
    path: S.missingFile.path,
    content: () => S.missingFile,
    hasChanges: true,
    diff: () => S.diffDeleted,
    mode: 'changes',
  },
  {
    id: 'diff-binary',
    group: 'Changements',
    label: 'Binaire',
    path: S.diffBinary.path,
    content: () => S.binaryFile,
    hasChanges: true,
    diff: () => S.diffBinary,
    mode: 'changes',
  },
  {
    id: 'diff-loading',
    group: 'Changements',
    label: 'Diff en chargement',
    path: S.TS_PATH,
    content: () => S.tsFile,
    hasChanges: true,
    diff: () => undefined,
    mode: 'changes',
  },
  { id: 'loading', group: 'États', label: 'Lecture en cours', path: S.TS_PATH, content: () => undefined },
  {
    id: 'missing',
    group: 'États',
    label: 'Introuvable',
    path: S.missingFile.path,
    content: () => S.missingFile,
  },
  {
    id: 'directory',
    group: 'États',
    label: 'Dossier',
    path: S.directoryFile.path,
    content: () => S.directoryFile,
  },
  { id: 'binary', group: 'États', label: 'Binaire', path: S.binaryFile.path, content: () => S.binaryFile },
  {
    id: 'too-large',
    group: 'États',
    label: 'Trop gros',
    path: S.tooLargeFile.path,
    content: () => S.tooLargeFile,
  },
  {
    id: 'error',
    group: 'États',
    label: 'Erreur',
    path: `${S.ROOT}/secret.key`,
    content: () => undefined,
    error: 'Accès refusé : Wally n’a pas le droit de lire ce fichier (EACCES).',
  },
  {
    id: 'ql-md',
    group: 'Aperçu rapide',
    label: 'Markdown',
    path: S.MD_PATH,
    content: () => S.mdFile,
    quicklook: true,
  },
  {
    id: 'ql-ts',
    group: 'Aperçu rapide',
    label: 'TypeScript',
    path: S.TS_PATH,
    content: () => S.tsFile,
    quicklook: true,
  },
  {
    id: 'ql-image',
    group: 'Aperçu rapide',
    label: 'Image',
    path: `${S.ROOT}/assets/hero.png`,
    content: () => S.pngFile(2400, 1500, 'hero.png'),
    quicklook: true,
  },
]

function initialId(): string {
  const id = new URLSearchParams(location.search).get('s')
  return SCENARIOS.some((s) => s.id === id) ? (id as string) : 'ts'
}

function Stage({ scenario }: { scenario: Scenario }) {
  const content = useMemo(() => {
    const start = performance.now()
    const value = scenario.content()
    const ms = performance.now() - start
    if (ms > 20) console.info(`[bac à sable] ${scenario.id} : contenu généré en ${Math.round(ms)} ms`)
    return value
  }, [scenario])
  const diff = useMemo(() => scenario.diff?.(), [scenario])
  const [mode, setMode] = useState<ViewerMode>(scenario.mode ?? defaultMode(scenario.path))
  const [nonce, setNonce] = useState(1)
  const [opened, setOpened] = useState<string | null>(null)

  const viewer = (
    <FileViewer
      path={scenario.path}
      content={content}
      error={scenario.error}
      mode={mode}
      onModeChange={setMode}
      hasChanges={scenario.hasChanges ?? false}
      diff={diff}
      reveal={scenario.reveal ? { line: scenario.reveal, nonce } : undefined}
      cwd={S.ROOT}
      onOpenFile={(path, line) => setOpened(line ? `${path}:${line}` : path)}
      variant={scenario.quicklook ? 'quicklook' : 'tab'}
      actions={
        scenario.quicklook ? (
          <ToolbarButton
            icon={ExternalLink}
            label="Ouvrir dans un onglet"
            onClick={() => setOpened(scenario.path)}
          />
        ) : undefined
      }
    />
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-3 border-b border-line bg-panel px-4 text-[11.5px] text-ink-muted">
        <span>
          Mode demandé : <span className="text-ink">{mode}</span>
        </span>
        {scenario.reveal && (
          <button
            type="button"
            onClick={() => setNonce((n) => n + 1)}
            className="rounded px-1.5 py-0.5 text-accent-ink hover:bg-hover"
          >
            Aller à la ligne {scenario.reveal}
          </button>
        )}
        <span data-testid="opened" className="ml-auto truncate font-mono">
          {opened ? `onOpenFile → ${opened}` : ''}
        </span>
      </div>
      {scenario.quicklook ? (
        <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black/55 p-10">
          <div className="flex h-full max-h-[640px] w-full max-w-[920px] flex-col overflow-hidden rounded-xl border border-line-strong bg-app shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
            {viewer}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1">{viewer}</div>
      )}
    </div>
  )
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
        <p className="px-2 pb-3 text-[12px] font-semibold text-ink-strong">Visionneuse · bac à sable</p>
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
