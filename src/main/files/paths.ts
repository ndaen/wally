/**
 * Chemins reçus de la fenêtre et messages d'erreur du système de fichiers. Pur Node.
 *
 * Tous les chemins échangés sont absolus, normalisés et en Unicode NFC : git précompose les noms
 * (`core.precomposeUnicode`), alors que `readdir`, ripgrep et FSEvents rendent la forme stockée
 * sur le disque (parfois NFD). Sans NFC partout, un fichier au nom accentué n'aurait pas le même
 * chemin dans l'arborescence et dans les changements Git. APFS ignore la forme à la lecture.
 */
import { resolve } from 'node:path'

const MAX_PATH = 4096

/** Valide un chemin venu de la fenêtre (pas de confiance) : absolu, sans octet nul ; le normalise. */
export function absolutePathArg(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH || value.includes('\0'))
    throw new Error('Chemin invalide.')
  if (!value.startsWith('/')) throw new Error(`Chemin absolu attendu : ${value}`)
  // `resolve` d'un chemin absolu : retire `..`, `.`, les `/` doublés et le `/` final.
  return nfc(resolve(value))
}

export const nfc = (path: string): string => path.normalize('NFC')

export const errorCode = (e: unknown): string | undefined =>
  e !== null && typeof e === 'object' && 'code' in e && typeof e.code === 'string' ? e.code : undefined

/** Message français lisible pour une erreur du système de fichiers sur `path`. */
export function fsErrorMessage(e: unknown, path: string): string {
  switch (errorCode(e)) {
    case 'ENOENT':
      return `Introuvable : ${path}`
    case 'ENOTDIR':
      return `Ce n’est pas un dossier : ${path}`
    case 'EISDIR':
      return `C’est un dossier : ${path}`
    case 'EACCES':
    case 'EPERM':
      return `Accès refusé : ${path}`
    case 'ELOOP':
      return `Lien symbolique en boucle : ${path}`
    case 'ENAMETOOLONG':
      return `Chemin trop long : ${path}`
    default:
      return `Lecture impossible (${errorCode(e) ?? (e instanceof Error ? e.message : String(e))}) : ${path}`
  }
}
