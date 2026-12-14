/**
 * Caractères qui trompent l'œil : contrôles `Cc` (C0, DEL, C1) et de format `Cf` (bidi, largeur nulle,
 * BOM…), séparateurs de ligne et de paragraphe `Zl`/`Zp`. `\t` et `\n` restent ; `\r` aussi quand il
 * précède `\n` (seul un CR isolé réécrit la ligne). Uniquement des classes `\p{…}` : aucun caractère
 * invisible brut dans ce fichier.
 */
const HIDDEN = /\r(?!\n)|(?![\t\n\r])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu

/**
 * Rend visibles ces caractères dans un texte venu du modèle (commande, chemin, description) :
 * chacun devient `⟦U+202E⟧`.
 */
export function visibleControls(text: string): string {
  return text.replace(HIDDEN, (c) => {
    const hex = (c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')
    return `⟦U+${hex}⟧`
  })
}
