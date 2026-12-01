/**
 * Protocole `wally-file:` : les images et les PDF affichés par la fenêtre (`<img>`, `<iframe>`),
 * qui n'a pas accès au disque. Rien d'autre n'est servi : 403 pour tout autre type, 404 si absent.
 */
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { FILE_SCHEME, pathFromFileUrl } from '@shared/files'
import { net, protocol } from 'electron'
import { viewableMediaType } from './files/read'

/** À appeler avant `app.whenReady()`. */
export function registerFileSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: FILE_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
  ])
}

/** À appeler une fois l'app prête. */
export function handleFileScheme(): void {
  protocol.handle(FILE_SCHEME, serveFile)
}

const refuse = (status: number, message: string) =>
  new Response(message, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } })

async function serveFile(request: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405, 'Méthode non permise.')
  const decoded = pathFromFileUrl(request.url)
  if (!decoded) return refuse(400, 'Adresse de fichier invalide.')
  const path = resolve(decoded).normalize('NFC')
  const mediaType = viewableMediaType(path)
  if (!mediaType) return refuse(403, 'Seuls les images et les PDF sont servis.')
  const s = await stat(path).catch(() => null)
  if (!s?.isFile()) return refuse(404, 'Fichier introuvable.')
  // Le chargeur de fichiers de Chromium sait servir une plage (la visionneuse PDF en demande).
  const range = request.headers.get('range')
  const response = await net.fetch(pathToFileURL(path).toString(), range ? { headers: { range } } : undefined)
  const headers = new Headers(response.headers)
  headers.set('content-type', mediaType)
  headers.set('x-content-type-options', 'nosniff')
  // Un SVG ouvert seul (et non dans un `<img>`) pourrait exécuter du script : interdit.
  if (mediaType === 'image/svg+xml')
    headers.set('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:")
  return new Response(request.method === 'HEAD' ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
