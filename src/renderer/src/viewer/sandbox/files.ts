/**
 * `@shared/files` pour le bac à sable seulement (alias de `vite.sandbox.config.ts`) : tout est repris
 * tel quel, sauf `fileUrl`, qui sert les fichiers du projet par le serveur Vite au lieu du protocole
 * `wally-file:` que seule l'app connaît.
 */
export * from '../../../../shared/files'

export function fileUrl(path: string): string {
  return `/@fs${path.split('/').map(encodeURIComponent).join('/')}`
}
