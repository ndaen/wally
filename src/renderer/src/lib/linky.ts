/** Linky côté fenêtre : ce qui se publie, la demande construite depuis la modal, les libellés (pur, testé). */
import {
  isHtmlPage,
  type LinkyDuration,
  type LinkyInfo,
  type LinkyPublishRequest,
  type LinkyPushed,
} from '@shared/linky'

/** Ce que la modal publie : un dossier, ou une page HTML. */
export interface LinkyTarget {
  path: string
  kind: 'file' | 'dir'
}

/** La cible si Linky sait la publier (un dossier, un fichier `.html` / `.htm`), sinon `null`. */
export function publishTarget(path: string, kind: 'file' | 'dir' | 'other'): LinkyTarget | null {
  if (kind === 'dir') return { path, kind }
  if (kind === 'file' && isHtmlPage(path)) return { path, kind }
  return null
}

export const DURATION_LABELS: Record<LinkyDuration, string> = {
  '1h': '1 h',
  '24h': '24 h',
  '7d': '7 j',
  never: 'Jamais',
}

/** Les réglages de la modal. */
export interface LinkyForm {
  duration: LinkyDuration
  lock: boolean
  /** Fichier HTML : publier tout son dossier. */
  folder: boolean
  spa: boolean
  domain: string
}

/** Le domaine par défaut de Linky (sinon le premier). */
export function defaultDomain(info: LinkyInfo): string {
  return (info.domains.find((d) => d.default) ?? info.domains[0])?.domain ?? ''
}

/** 7 jours : la durée d'une démo, comme le conseille le skill Linky. */
export const initialForm = (info: LinkyInfo): LinkyForm => ({
  duration: '7d',
  lock: false,
  folder: false,
  spa: false,
  domain: defaultDomain(info),
})

/** « Publier tout le dossier de la page » : pour un fichier seulement. */
export const offersFolder = (target: LinkyTarget): boolean => target.kind === 'file'

/** Application monopage : seulement quand c'est un dossier qui part en ligne. */
export const offersSpa = (target: LinkyTarget, form: LinkyForm): boolean =>
  target.kind === 'dir' || form.folder

/** La demande envoyée au processus principal ; une option masquée ne part jamais. */
export function publishRequest(target: LinkyTarget, form: LinkyForm): LinkyPublishRequest {
  return {
    path: target.path,
    duration: form.duration,
    lock: form.lock,
    folder: offersFolder(target) && form.folder,
    spa: offersSpa(target, form) && form.spa,
    domain: form.domain,
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`

/** « sans échéance », « échue », « expire dans 45 min / 5 h / 3 j ». */
export function expiryLabel(expiresAt: number | null, now: number = Date.now()): string {
  if (expiresAt === null) return 'sans échéance'
  const seconds = expiresAt - now / 1000
  if (seconds <= 0) return 'échue'
  // Arrondi d'unité en unité : une page d'une heure à peine publiée affiche « 1 h », pas « 60 min ».
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes < 60) return `expire dans ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `expire dans ${hours} h`
  return `expire dans ${Math.round(hours / 24)} j`
}

export const viewsLabel = (views: number): string => plural(views, 'vue', 'vues')

export const filesLabel = (files: number): string => plural(files, 'fichier', 'fichiers')

/** Le compte rendu d'une mise à jour (`linky push`). */
export function pushSummary({ sent, removed, unchanged }: LinkyPushed): string {
  if (sent === 0 && removed === 0) return 'Rien à envoyer : la page en ligne était déjà à jour.'
  const parts = [plural(sent, 'fichier envoyé', 'fichiers envoyés')]
  if (removed > 0) parts.push(plural(removed, 'retiré', 'retirés'))
  if (unchanged > 0) parts.push(plural(unchanged, 'inchangé', 'inchangés'))
  return `${parts.join(', ')}.`
}

/** `https://a1b2c3d4.ndaen.xyz` → `a1b2c3d4.ndaen.xyz`. */
export const hostOf = (url: string): string => url.replace(/^https?:\/\//, '').replace(/\/$/, '')
