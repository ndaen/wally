/**
 * Linky (facultatif) : publier un dossier ou une page HTML sur `https://<clé>.<domaine>` avec la
 * CLI `linky`, que le processus principal appelle en `--json`. Sans la CLI, Wally n'en montre rien.
 */

/** Durées proposées (`linky --for`) ; `never` : pas d'échéance. */
export type LinkyDuration = '1h' | '24h' | '7d' | 'never'

export const LINKY_DURATIONS: readonly LinkyDuration[] = ['1h', '24h', '7d', 'never']

export interface LinkyDomain {
  domain: string
  /** Le domaine utilisé sans `--on`. */
  default: boolean
}

/** Linky est installé et a au moins un domaine branché. */
export interface LinkyInfo {
  domains: LinkyDomain[]
}

/** Une page en ligne publiée depuis ce Mac (`linky ls`). */
export interface LinkyPage {
  /** 8 caractères hexadécimaux. */
  key: string
  url: string
  domain: string
  /** Chemin publié (dossier, ou fichier HTML), liens résolus au moment de la publication. */
  target: string
  /** Protégée par un mot de passe. */
  protected: boolean
  /** Échéance en secondes depuis l'epoch ; `null` : jamais. */
  expiresAt: number | null
  views: number
  /** `false` : l'API du domaine n'a pas répondu (les autres champs sont alors inconnus). */
  online: boolean
}

export interface LinkyPublishRequest {
  /** Chemin absolu : un dossier, ou un fichier `.html` / `.htm`. */
  path: string
  duration: LinkyDuration
  /** Mot de passe généré par Linky (jamais choisi : il passerait en argument, visible dans `ps`). */
  lock: boolean
  /** Fichier HTML : publier tout son dossier, la page en devient l'accueil. */
  folder: boolean
  /** Application monopage : toute route sans fichier sert l'accueil. */
  spa: boolean
  domain: string
}

export interface LinkyPublished {
  key: string
  url: string
  domain: string
  target: string
  files: number
  expiresAt: number | null
  /** Le mot de passe généré, à montrer une seule fois ; `null` sans `lock`. */
  password: string | null
  /** Par exemple : fichiers voisins utilisés par la page mais non publiés. */
  warnings: string[]
}

export interface LinkyPushed {
  key: string
  url: string
  sent: number
  removed: number
  unchanged: number
}

/** Une page que Linky sait publier seule : un fichier `.html` ou `.htm`. */
export const isHtmlPage = (path: string): boolean => /\.html?$/i.test(path)
