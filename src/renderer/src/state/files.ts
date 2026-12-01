import type { FileContent, FileDiff, FileSearchResult, GitStatus } from '@shared/files'
import { useEffect, useRef, useState } from 'react'
import { ipcErrorMessage } from '../lib/ipcError'
import { isInside } from '../lib/path'
import { onProjectChange, touches } from './project'

interface Loaded<T> {
  /** Garde la valeur précédente pendant une relecture : pas de clignotement. */
  value?: T
  error?: string
}

/**
 * Contenu d'un fichier ouvert, relu quand il change sur le disque. Hors du dossier suivi, aucun
 * événement n'arrive : il est relu à chaque fois que son onglet redevient actif.
 */
export function useFileContent(
  path: string,
  { active, watchedRoot }: { active: boolean; watchedRoot: string | null },
) {
  const [state, setState] = useState<Loaded<FileContent>>({})
  const [version, setVersion] = useState(0)

  useEffect(() => {
    void version
    let alive = true
    window.wally.readFile(path).then(
      (value) => alive && setState({ value }),
      (e: unknown) => alive && setState({ error: ipcErrorMessage(e) }),
    )
    return () => {
      alive = false
    }
  }, [path, version])

  useEffect(() => onProjectChange((change) => touches(change, path) && setVersion((v) => v + 1)), [path])

  const wasActive = useRef(active)
  useEffect(() => {
    const outside = !watchedRoot || !isInside(path, watchedRoot)
    if (active && !wasActive.current && outside) setVersion((v) => v + 1)
    wasActive.current = active
  }, [active, path, watchedRoot])

  return { content: state.value, error: state.error }
}

/** Diff HEAD ↔ disque d'un fichier, lu seulement quand il est affiché, relu à chaque changement. */
export function useFileDiff(path: string, enabled: boolean, git: GitStatus | null): FileDiff | undefined {
  const [diff, setDiff] = useState<FileDiff>()
  const [version, setVersion] = useState(0)

  useEffect(() => {
    void version
    void git
    if (!enabled) return
    let alive = true
    window.wally.getFileDiff(path).then(
      (value) => alive && setDiff(value),
      () => alive && setDiff({ path, original: null, modified: null, binary: true }),
    )
    return () => {
      alive = false
    }
  }, [path, enabled, version, git])

  useEffect(() => onProjectChange((change) => touches(change, path) && setVersion((v) => v + 1)), [path])

  return diff?.path === path ? diff : undefined
}

const EMPTY_SEARCH: FileSearchResult = { paths: [], truncated: false }

/** Recherche floue des fichiers du projet, lancée après une courte pause de frappe. */
export function useFileSearch(root: string | null, query: string) {
  const [state, setState] = useState<{ key: string; result: FileSearchResult; error?: string }>({
    key: '',
    result: EMPTY_SEARCH,
  })
  const q = query.trim()
  const key = `${root ?? ''}\0${q}`

  useEffect(() => {
    if (!root || !q) return
    let alive = true
    const timer = setTimeout(() => {
      window.wally.searchFiles(root, q).then(
        (result) => alive && setState({ key, result }),
        (e: unknown) => alive && setState({ key, result: EMPTY_SEARCH, error: ipcErrorMessage(e) }),
      )
    }, 90)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [root, q, key])

  const fresh = state.key === key
  return {
    result: q && fresh ? state.result : EMPTY_SEARCH,
    error: fresh ? state.error : undefined,
    searching: Boolean(q) && !fresh,
  }
}
