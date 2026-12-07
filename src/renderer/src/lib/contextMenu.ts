import type { PopupMenuItem } from '@shared/ipc'

/** Entrées du menu d'une ligne de session. Renommer et archiver sont absents d'une session tenue par le terminal. */
export function sessionMenuEntries(session: {
  archived: boolean
  pinned: boolean
  lockedByTerminal: boolean
}): PopupMenuItem[] {
  const entries: PopupMenuItem[] = []
  if (!session.lockedByTerminal) entries.push({ id: 'rename', label: 'Renommer' })
  entries.push({ id: 'pin', label: session.pinned ? 'Désépingler' : 'Épingler' })
  if (!session.lockedByTerminal)
    entries.push({ id: 'archive', label: session.archived ? 'Désarchiver' : 'Archiver' })
  return entries
}
