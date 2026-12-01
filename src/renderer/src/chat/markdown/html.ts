import type { Options } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema, type Options as Schema } from 'rehype-sanitize'

/**
 * HTML brut d'un document Markdown (README, docs) : interprété par `rehype-raw`, puis désinfecté par
 * `rehype-sanitize` avec le schéma de GitHub, étendu à ce qu'un README utilise vraiment. Réservé à
 * l'aperçu des fichiers : dans le chat, un `<div>` cité sans backticks par Claude disparaîtrait.
 */

const base = defaultSchema.attributes ?? {}
const tagNames = defaultSchema.tagNames ?? []

export const sanitizeSchema: Schema = {
  ...defaultSchema,
  // `hr` (le `---` du Markdown) et `center` manquent au schéma de GitHub. `source` est retiré : son
  // `srcset` ne passerait pas par la résolution des chemins ; l'`img` de repli du `<picture>` s'affiche.
  tagNames: [...tagNames.filter((tag) => tag !== 'source'), 'hr', 'center'],
  // Retirés avec leur contenu (le reste des balises inconnues est déballé : seul leur texte reste).
  strip: ['script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed'],
  attributes: {
    ...base,
    // Liens de fichiers posés par `remarkFilePaths` (voir chat/lib/remarkFilePaths.ts).
    a: [...(base.a ?? []), 'dataFilePath', 'dataFileLine'],
    // `align`, `width`, `height`, `title`, `alt` sont déjà permis partout (`*`) par le schéma de GitHub.
  },
}

export const HTML_REHYPE_PLUGINS: NonNullable<Options['rehypePlugins']> = [
  rehypeRaw,
  [rehypeSanitize, sanitizeSchema],
]
