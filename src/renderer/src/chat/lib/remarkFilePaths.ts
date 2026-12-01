import { linkify, type Segment } from './paths'

/**
 * Plugin remark : rend cliquables les chemins de fichiers écrits en texte simple dans une
 * réponse de Claude. Les URL nues sont déjà des liens grâce à remark-gfm ; le code en ligne
 * est traité au rendu (composant `code`), le code en bloc jamais.
 *
 * Un chemin devient un nœud `link` marqué `data-file-path` (et `data-file-line`) : le composant
 * `a` du rendu Markdown le reconnaît et appelle `openFile` au lieu de naviguer.
 */

/** Sous-ensemble de mdast utile ici (évite de dépendre des types de mdast). */
export interface MdNode {
  type: string
  value?: string
  url?: string
  children?: MdNode[]
  data?: { hProperties?: Record<string, string | number> }
}

const SKIPPED = new Set(['link', 'linkReference', 'inlineCode', 'code', 'html', 'definition'])

function toNode(segment: Segment): MdNode {
  if (segment.kind === 'text') return { type: 'text', value: segment.text }
  const children = [{ type: 'text', value: segment.text }]
  if (segment.kind === 'url') return { type: 'link', url: segment.href, children }
  const hProperties: Record<string, string | number> = { dataFilePath: segment.path }
  if (segment.line !== undefined) hProperties.dataFileLine = segment.line
  return { type: 'link', url: segment.path, data: { hProperties }, children }
}

function visit(node: MdNode): void {
  if (!node.children || SKIPPED.has(node.type)) return
  let changed = false
  const next: MdNode[] = []
  for (const child of node.children) {
    if (child.type === 'text' && child.value) {
      const segments = linkify(child.value)
      if (segments.length === 1 && segments[0]?.kind === 'text') {
        next.push(child)
        continue
      }
      changed = true
      for (const segment of segments) next.push(toNode(segment))
    } else {
      visit(child)
      next.push(child)
    }
  }
  if (changed) node.children = next
}

export function remarkFilePaths() {
  return (tree: MdNode) => {
    visit(tree)
  }
}
