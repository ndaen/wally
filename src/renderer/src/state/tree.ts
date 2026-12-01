import type { DirEntry } from '@shared/files'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ipcErrorMessage } from '../lib/ipcError'
import { ancestorsWithin, baseName, dirName, isInside } from '../lib/path'
import { onProjectChange } from './project'

/**
 * Arborescence du projet, lue dossier par dossier quand on le déplie (spec §4, fonction 62).
 * Les dossiers lus sont relus quand le processus principal signale un changement dedans.
 */

export interface Listing {
  entries?: DirEntry[]
  error?: string
}

export interface TreeRow {
  path: string
  name: string
  depth: number
  kind: DirEntry['kind']
  ignored: boolean
  symlink: boolean
  /** Dossiers seulement. */
  expanded: boolean
  /** Dossier déplié dont le contenu n'est pas encore arrivé. */
  loading: boolean
  error?: string
}

/** Les lignes visibles : la racine puis, en profondeur, le contenu des dossiers dépliés. */
export function buildRows(
  root: string,
  listings: ReadonlyMap<string, Listing>,
  expanded: ReadonlySet<string>,
) {
  const rows: TreeRow[] = []
  const visit = (dir: string, depth: number) => {
    const listing = listings.get(dir)
    for (const entry of listing?.entries ?? []) {
      const isDir = entry.kind === 'dir'
      const open = isDir && expanded.has(entry.path)
      const child = listings.get(entry.path)
      rows.push({
        path: entry.path,
        name: entry.name,
        depth,
        kind: entry.kind,
        ignored: entry.ignored ?? false,
        symlink: entry.symlink ?? false,
        expanded: open,
        loading: open && !child,
        ...(open && child?.error ? { error: child.error } : {}),
      })
      if (open) visit(entry.path, depth + 1)
    }
  }
  const rootListing = listings.get(root)
  const rootOpen = expanded.has(root)
  rows.push({
    path: root,
    name: baseName(root) || root,
    depth: 0,
    kind: 'dir',
    ignored: false,
    symlink: false,
    expanded: rootOpen,
    loading: rootOpen && !rootListing,
    ...(rootOpen && rootListing?.error ? { error: rootListing.error } : {}),
  })
  if (rootOpen) visit(root, 1)
  return rows
}

/** Dossiers dépliés de chaque projet, gardés quand on passe d'une session à l'autre. */
const expandedByRoot = new Map<string, Set<string>>()
const collapseListeners = new Map<string, () => void>()

/** « Tout replier » : vaut aussi pour une arborescence pas affichée en ce moment (recherche en cours). */
export function collapseTree(root: string): void {
  expandedByRoot.set(root, new Set([root]))
  collapseListeners.get(root)?.()
}

/**
 * L'état d'une arborescence. Le composant qui l'utilise prend `key={root}` : un autre projet
 * repart d'un état neuf, sans mélanger les dossiers lus des deux.
 */
export function useFileTree(root: string) {
  const [listings, setListings] = useState<Map<string, Listing>>(() => new Map())
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(expandedByRoot.get(root) ?? [root]))
  const listingsRef = useRef(listings)
  listingsRef.current = listings
  const inFlight = useRef(new Set<string>())
  const readAgain = useRef(new Set<string>())
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    expandedByRoot.set(root, expanded)
  }, [root, expanded])

  useEffect(() => {
    collapseListeners.set(root, () => setExpanded(new Set([root])))
    return () => {
      collapseListeners.delete(root)
    }
  }, [root])

  const load = useCallback((dir: string) => {
    // Déjà en cours de lecture : la relire à la fin, la lecture en cours a pu manquer le changement.
    if (inFlight.current.has(dir)) {
      readAgain.current.add(dir)
      return
    }
    inFlight.current.add(dir)
    window.wally
      .listDirectory(dir)
      .then(
        (entries): Listing => ({ entries }),
        (e: unknown): Listing => ({ error: ipcErrorMessage(e) }),
      )
      .then((listing) => {
        inFlight.current.delete(dir)
        if (!alive.current) return
        setListings((prev) => new Map(prev).set(dir, listing))
        if (readAgain.current.delete(dir)) load(dir)
      })
  }, [])

  // Tout dossier déplié sans contenu est lu.
  useEffect(() => {
    for (const dir of expanded) if (!listings.has(dir)) load(dir)
  }, [expanded, listings, load])

  // Changement sur le disque : relire les dossiers déjà lus qui sont concernés.
  useEffect(
    () =>
      onProjectChange((change) => {
        if (change.root !== root) return
        const loaded = listingsRef.current
        const stale = new Set<string>()
        if (change.paths === null) for (const dir of loaded.keys()) stale.add(dir)
        else
          for (const path of change.paths) {
            if (loaded.has(dirName(path))) stale.add(dirName(path))
            if (loaded.has(path)) stale.add(path)
          }
        for (const dir of stale) load(dir)
      }),
    [root, load],
  )

  const toggle = useCallback((dir: string, open?: boolean) => {
    setExpanded((prev) => {
      const willOpen = open ?? !prev.has(dir)
      if (willOpen === prev.has(dir)) return prev
      const next = new Set(prev)
      if (willOpen) next.add(dir)
      else next.delete(dir)
      return next
    })
  }, [])

  /** Déplie les dossiers qui mènent à `path` (sans effet hors du projet). */
  const reveal = useCallback(
    (path: string) => {
      if (!isInside(path, root)) return
      const dirs = ancestorsWithin(path, root)
      setExpanded((prev) => (dirs.every((d) => prev.has(d)) ? prev : new Set([...prev, ...dirs])))
    },
    [root],
  )

  const rows = useMemo(() => buildRows(root, listings, expanded), [root, listings, expanded])

  return { rows, toggle, reveal }
}
