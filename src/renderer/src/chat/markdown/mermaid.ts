import type { Mermaid, MermaidConfig } from 'mermaid'
import { useEffect, useReducer } from 'react'

/**
 * Diagrammes Mermaid, chargés à la demande (`import()` dynamique : Mermaid pèse plusieurs
 * centaines de Ko et n'est utile qu'au premier diagramme rencontré).
 * Les SVG sont gardés en cache : un diagramme remonté par la liste s'affiche sans nouveau rendu.
 */

export type MermaidResult = { svg: string } | { error: string }

const FONT = 'Inter, -apple-system, system-ui, sans-serif'

/** Thème `base` réglé sur la palette sombre de la maquette. */
const CONFIG: MermaidConfig = {
  startOnLoad: false,
  securityLevel: 'strict',
  suppressErrorRendering: true,
  theme: 'base',
  darkMode: true,
  fontFamily: FONT,
  fontSize: 13,
  themeVariables: {
    darkMode: true,
    fontFamily: FONT,
    fontSize: '13px',
    background: '#17181b',
    primaryColor: '#29233c',
    primaryBorderColor: '#6759a9',
    primaryTextColor: '#e2e3e6',
    secondaryColor: '#1f2024',
    secondaryBorderColor: '#3c3e45',
    secondaryTextColor: '#d7d8dc',
    tertiaryColor: '#1a1b1f',
    tertiaryBorderColor: '#34363d',
    tertiaryTextColor: '#d7d8dc',
    lineColor: '#7d8088',
    textColor: '#c9cbd0',
    mainBkg: '#29233c',
    nodeBorder: '#6759a9',
    clusterBkg: '#1a1b1f',
    clusterBorder: '#34363d',
    titleColor: '#ececef',
    edgeLabelBackground: '#1f2024',
    noteBkgColor: '#2b2717',
    noteBorderColor: '#6b5a2e',
    noteTextColor: '#e2d6b5',
    actorBkg: '#29233c',
    actorBorder: '#6759a9',
    actorTextColor: '#e2e3e6',
    actorLineColor: '#4a4c54',
    signalColor: '#b9bbc0',
    signalTextColor: '#d7d8dc',
    labelBoxBkgColor: '#1f2024',
    labelBoxBorderColor: '#3c3e45',
    labelTextColor: '#d7d8dc',
    loopTextColor: '#b9bbc0',
    activationBkgColor: '#2f2945',
    activationBorderColor: '#6759a9',
    sequenceNumberColor: '#111214',
  },
}

const MAX_CACHE = 100
const results = new Map<string, MermaidResult>()
const pending = new Map<string, Promise<MermaidResult>>()
let mermaid: Promise<Mermaid> | null = null
let sequence = 0

function loadMermaid(): Promise<Mermaid> {
  mermaid ??= import('mermaid').then(({ default: instance }) => {
    instance.initialize(CONFIG)
    return instance
  })
  return mermaid
}

function remember(source: string, result: MermaidResult): void {
  if (results.size >= MAX_CACHE) {
    const oldest = results.keys().next().value
    if (oldest !== undefined) results.delete(oldest)
  }
  results.set(source, result)
}

function renderMermaid(source: string): Promise<MermaidResult> {
  const known = results.get(source)
  if (known) return Promise.resolve(known)
  let job = pending.get(source)
  if (!job) {
    const id = `wally-mermaid-${++sequence}`
    job = loadMermaid()
      .then((instance) => instance.render(id, source))
      .then(
        ({ svg }): MermaidResult => ({ svg }),
        (e: unknown): MermaidResult => ({ error: e instanceof Error ? e.message : String(e) }),
      )
      .then((result) => {
        // Mermaid peut laisser son conteneur de travail dans le document après une erreur.
        document.getElementById(id)?.remove()
        document.getElementById(`d${id}`)?.remove()
        remember(source, result)
        pending.delete(source)
        return result
      })
    pending.set(source, job)
  }
  return job
}

/** Résultat du rendu, `null` pendant le chargement. */
export function useMermaid(source: string): MermaidResult | null {
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (results.has(source)) return
    let alive = true
    renderMermaid(source).then(() => {
      if (alive) rerender()
    })
    return () => {
      alive = false
    }
  }, [source])
  return results.get(source) ?? null
}
