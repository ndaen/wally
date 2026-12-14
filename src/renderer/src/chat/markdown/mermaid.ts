import { useEffect, useReducer } from 'react'

/**
 * Diagrammes Mermaid. Le rendu se fait dans une iframe sans réseau (`mermaid-frame.html`, CSP
 * `img-src data:`) : Mermaid charge des images pendant la mise en page (`img:`, `icon:`), ce qui,
 * dans le document de l'app (CSP `img-src https:`), enverrait des requêtes choisies par le texte du
 * diagramme. Mermaid pèse plusieurs centaines de Ko : il n'est chargé qu'au premier diagramme.
 * Les SVG sont gardés en cache : un diagramme remonté par la liste s'affiche sans nouveau rendu.
 */

/** `src` : le SVG en URL `data:`, à afficher dans un `<img>` (aucune ressource externe ne s'y charge). */
export type MermaidResult = { src: string; width?: number; height?: number } | { error: string }

const MAX_CACHE = 100
const results = new Map<string, MermaidResult>()
const pending = new Map<string, Promise<MermaidResult>>()
let sequence = 0

/**
 * Le SVG est affiché dans un `<img>` : dans ce mode le navigateur n'exécute ni script ni
 * chargement externe (images, CSS `url()`), quoi que le diagramme ait réussi à y glisser.
 */
export function svgResult(svg: string): MermaidResult {
  // Mermaid écrit `xlink:href` sans déclarer le préfixe : sans lui l'image SVG est cassée.
  svg = svg.includes('xlink:')
    ? svg.replace(/^<svg(?![^>]*\sxmlns:xlink=)/, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"')
    : svg
  const box = /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(svg)
  const width = box ? Number(box[1]) : Number.NaN
  const height = box ? Number(box[2]) : Number.NaN
  return {
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.toWellFormed())}`,
    ...(width > 0 && height > 0 ? { width, height } : {}),
  }
}

interface FrameReply {
  id?: number
  ready?: boolean
  svg?: string
  error?: string
}

/** Délai au-delà duquel un rendu est abandonné (iframe bloquée, Mermaid planté). */
const RENDER_TIMEOUT_MS = 30_000

let frame: Promise<HTMLIFrameElement> | null = null
const waiting = new Map<number, (reply: FrameReply) => void>()

/**
 * L'iframe de rendu, créée une fois. Hors écran mais pas `display:none` : Mermaid mesure le texte
 * (`getBBox`), qui vaut 0 dans un élément non affiché.
 */
function renderFrame(): Promise<HTMLIFrameElement> {
  frame ??= new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe')
    // Iframe jamais prête (introuvable, bloquée, module en erreur) : on abandonne et on réessaiera.
    const timer = setTimeout(() => {
      iframe.remove()
      frame = null
      reject(new Error('Rendu indisponible'))
    }, RENDER_TIMEOUT_MS)
    iframe.src = './mermaid-frame.html'
    iframe.setAttribute('aria-hidden', 'true')
    iframe.tabIndex = -1
    iframe.style.cssText =
      'position:fixed;left:-10000px;top:0;width:1200px;height:800px;border:0;visibility:hidden;pointer-events:none'
    window.addEventListener('message', (event: MessageEvent<FrameReply>) => {
      if (event.source !== iframe.contentWindow) return
      const reply = event.data
      if (reply?.ready) {
        clearTimeout(timer)
        resolve(iframe)
      } else if (typeof reply?.id === 'number') waiting.get(reply.id)?.(reply)
    })
    document.body.append(iframe)
  })
  return frame
}

async function renderInFrame(source: string): Promise<string> {
  const iframe = await renderFrame()
  const id = ++sequence
  const reply = await new Promise<FrameReply>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Rendu trop long')), RENDER_TIMEOUT_MS)
    waiting.set(id, (r) => {
      clearTimeout(timer)
      resolve(r)
    })
    iframe.contentWindow?.postMessage({ id, source }, '*')
  }).finally(() => waiting.delete(id))
  if (reply.error !== undefined || reply.svg === undefined) throw new Error(reply.error ?? 'Rendu vide')
  return reply.svg
}

function remember(source: string, result: MermaidResult): void {
  if (results.size >= MAX_CACHE) {
    const oldest = results.keys().next().value
    if (oldest !== undefined) results.delete(oldest)
  }
  results.set(source, result)
}

export function renderMermaid(source: string): Promise<MermaidResult> {
  const known = results.get(source)
  if (known) return Promise.resolve(known)
  let job = pending.get(source)
  if (!job) {
    job = renderInFrame(source)
      .then(svgResult)
      .catch((e: unknown): MermaidResult => ({ error: e instanceof Error ? e.message : String(e) }))
      .then((result) => {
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
