import type { GitStatus } from '@shared/files'
import { type ReactNode, useEffect } from 'react'
import { useFileContent, useFileDiff } from '../state/files'
import type { TabMode } from '../state/tabs'
import { defaultMode, FileViewer } from '../viewer/FileViewer'

interface Props {
  path: string
  mode: TabMode
  onModeChange(mode: TabMode): void
  reveal?: { line: number; nonce: number }
  /** Onglet affiché (les autres restent montés, cachés, pour garder leur défilement). */
  active: boolean
  cwd: string
  /** Dossier suivi par le processus principal (celui de la session). */
  watchedRoot: string | null
  git: GitStatus | null
  hasChanges: boolean
  onOpenFile(path: string, line?: number): void
  /** Le chemin est un dossier : l'appelant ferme l'onglet et le montre dans l'arborescence. */
  onDirectory?(path: string): void
  actions?: ReactNode
  variant?: 'tab' | 'quicklook'
}

/** Un fichier ouvert (onglet ou aperçu rapide) : lecture, diff et suivi des changements sur le disque. */
export function FileTabView({
  path,
  mode,
  onModeChange,
  reveal,
  active,
  cwd,
  watchedRoot,
  git,
  hasChanges,
  onOpenFile,
  onDirectory,
  actions,
  variant = 'tab',
}: Props) {
  const { content, error } = useFileContent(path, { active, watchedRoot })
  const diff = useFileDiff(path, active && mode === 'changes', git)

  useEffect(() => {
    if (content?.kind === 'directory') onDirectory?.(path)
  }, [content, path, onDirectory])

  // Plus de changement (commit, annulation) : le mode « Changements » n'a plus d'objet.
  useEffect(() => {
    if (mode === 'changes' && !hasChanges && git) onModeChange(defaultMode(path))
  }, [mode, hasChanges, git, onModeChange, path])

  return (
    <FileViewer
      path={path}
      content={content}
      {...(error ? { error } : {})}
      mode={mode}
      onModeChange={onModeChange}
      hasChanges={hasChanges}
      diff={diff}
      {...(reveal ? { reveal } : {})}
      cwd={cwd}
      onOpenFile={onOpenFile}
      actions={actions}
      variant={variant}
    />
  )
}
