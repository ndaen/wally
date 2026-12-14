import { fileURLToPath } from 'node:url'

/**
 * Politique de confiance d'Electron, en fonctions pures (testables sans Electron) :
 * qui peut appeler l'IPC, quelles permissions du navigateur sont accordées.
 */

/** Ce que l'on sait de l'appelant d'un `ipcMain.handle` (`event.senderFrame`, `event.sender`). */
export interface IpcSender {
  /** URL de la frame appelante ; `null` si la frame a disparu ou n'est pas connue. */
  url: string | null
  /** La frame est la frame principale de sa page (pas une iframe). */
  isMainFrame: boolean
  /** La page appartient à la fenêtre principale de Wally. */
  isMainWindow: boolean
}

/** La page que le renderer a le droit d'avoir : fichier du paquet, ou serveur de dev (hors paquet). */
export interface ExpectedPage {
  /** `file://…/renderer/index.html` */
  fileUrl: string
  /** Origine du serveur Vite (`http://localhost:5173`), seulement hors paquet. */
  devOrigin?: string
}

/** La page (URL) est celle que le renderer a le droit d'avoir. Le `#hash` et la `?query` ne comptent pas. */
function isExpectedPage(rawUrl: string, expected: ExpectedPage): boolean {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }
  if (url.protocol === 'file:')
    return url.host === '' && fileURLToPath(url) === fileURLToPath(expected.fileUrl)
  if (expected.devOrigin && (url.protocol === 'http:' || url.protocol === 'https:'))
    return url.origin === new URL(expected.devOrigin).origin
  return false
}

/** Seule la frame principale de la fenêtre principale, sur l'URL attendue, peut appeler le main. */
export function isTrustedSender(sender: IpcSender | null, expected: ExpectedPage): boolean {
  if (!sender?.url || !sender.isMainFrame || !sender.isMainWindow) return false
  return isExpectedPage(sender.url, expected)
}

/**
 * Permissions du navigateur : tout est refusé (caméra, micro, position, notifications web,
 * capteurs, USB…), sauf l'écriture « sanitized » du presse-papiers (les boutons « Copier » du
 * renderer passent par `navigator.clipboard.writeText`, qui échoue sans elle), et seulement pour
 * la frame principale de la page attendue.
 */
export function isPermissionAllowed(
  permission: string,
  requester: { url: string | null; isMainFrame: boolean } | null,
  expected: ExpectedPage,
): boolean {
  if (permission !== 'clipboard-sanitized-write') return false
  if (!requester?.url || !requester.isMainFrame) return false
  return isExpectedPage(requester.url, expected)
}

/**
 * Arguments de ligne de commande que l'app packagée refuse : les fuses n'ouvrent ni débogage à distance
 * ni redirection de `userData`, mais Chromium les accepte quand même, avec le préfixe `--` comme `-` (démontré : `-remote-debugging-port=9556` ouvre le port) (port de débogage = exécution de
 * code dans l'app, donc accès au jeton ; `--user-data-dir` = données et mises à jour redirigées).
 */
const FORBIDDEN_LAUNCH_ARGS = /^--?(remote-debugging-(port|pipe)|user-data-dir|inspect[a-z-]*|js-flags)(=|$)/

export function hasForbiddenLaunchArg(argv: readonly string[]): boolean {
  return argv.some((arg) => FORBIDDEN_LAUNCH_ARGS.test(arg))
}
