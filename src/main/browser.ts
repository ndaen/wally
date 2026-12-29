import { stat } from 'node:fs/promises'
import { isHtmlPage } from '@shared/linky'
import type { RunResult } from './files/exec'
import { absolutePathArg, fsErrorMessage } from './files/paths'

export interface BrowserDeps {
  /** Chemin de l'app qui ouvre les liens `https:` (le navigateur par défaut). */
  browserPath(): Promise<string>
  run(file: string, args: string[]): Promise<Pick<RunResult, 'code'>>
}

/**
 * Ouvre une page HTML locale dans le navigateur par défaut. Pas `shell.openPath` : il suit l'app
 * associée aux `.html`, qui peut être un éditeur. Le navigateur est nommé (`open -a`) : un chemin
 * venu de la fenêtre ne peut donc rien lancer d'autre.
 */
export async function openInBrowser(value: unknown, deps: BrowserDeps): Promise<void> {
  const path = absolutePathArg(value)
  if (!isHtmlPage(path)) throw new Error(`Ce n’est pas une page HTML : ${path}`)
  const info = await stat(path).catch((e: unknown) => {
    throw new Error(fsErrorMessage(e, path))
  })
  if (!info.isFile()) throw new Error(`Ce n’est pas un fichier : ${path}`)
  const browser = await deps.browserPath().catch(() => {
    throw new Error('Aucun navigateur par défaut trouvé.')
  })
  const { code } = await deps.run('/usr/bin/open', ['-a', browser, path])
  if (code !== 0) throw new Error(`Le navigateur n’a pas pu ouvrir ${path}`)
}
