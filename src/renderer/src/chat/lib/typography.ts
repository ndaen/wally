import type { MdNode } from './remarkFilePaths'

const NBSP = ' '

/**
 * Espaces insécables de la typographie française (avant `: ; ! ? »`, après `«`) : la ponctuation
 * ne se retrouve jamais seule en début de ligne. La largeur ne change pas (même espace, insécable).
 */
export function frenchSpacing(text: string): string {
  if (!/ [:;!?»]|« /.test(text)) return text
  return text.replace(/ ([:;!?»])/g, `${NBSP}$1`).replace(/« /g, `«${NBSP}`)
}

function visit(node: MdNode): void {
  if (node.type === 'text' && node.value) node.value = frenchSpacing(node.value)
  if (node.type === 'inlineCode' || node.type === 'code') return
  for (const child of node.children ?? []) visit(child)
}

/** Plugin remark : applique `frenchSpacing` au texte d'une réponse (jamais au code). */
export function remarkFrenchSpacing() {
  return (tree: MdNode) => {
    visit(tree)
  }
}
