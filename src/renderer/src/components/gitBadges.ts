import type { GitChangeStatus, GitStatus } from '@shared/files'
import { dirName } from '../lib/path'

export const GIT_BADGES: Record<GitChangeStatus, { letter: string; label: string; className: string }> = {
  modified: { letter: 'M', label: 'Modifié', className: 'text-warn' },
  added: { letter: 'A', label: 'Ajouté', className: 'text-add' },
  untracked: { letter: 'U', label: 'Non suivi', className: 'text-add' },
  deleted: { letter: 'D', label: 'Supprimé', className: 'text-del' },
  renamed: { letter: 'R', label: 'Renommé', className: 'text-accent-ink' },
  conflicted: { letter: '!', label: 'En conflit', className: 'text-del' },
  typechange: { letter: 'T', label: 'Type changé', className: 'text-warn' },
}

export interface GitMarks {
  /** Statut de chaque fichier changé. */
  files: Map<string, GitChangeStatus>
  /** Dossiers qui contiennent au moins un changement (jusqu'à la racine du dépôt). */
  dirs: Set<string>
}

export function gitMarks(git: GitStatus | null): GitMarks {
  const files = new Map<string, GitChangeStatus>()
  const dirs = new Set<string>()
  for (const change of git?.changes ?? []) {
    files.set(change.path, change.status)
    for (
      let d = dirName(change.path);
      d.length >= (git?.repoRoot.length ?? 1) && !dirs.has(d);
      d = dirName(d)
    ) {
      dirs.add(d)
      if (d === '/') break
    }
  }
  return { files, dirs }
}
