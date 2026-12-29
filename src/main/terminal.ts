import { stat } from 'node:fs/promises'
import type { RunResult } from './files/exec'
import { absolutePathArg, fsErrorMessage } from './files/paths'

export interface TerminalDeps {
  /** Le dossier est celui d'une session connue, ou vient du sélecteur. */
  isKnownFolder(path: string): Promise<boolean>
  run(file: string, args: string[]): Promise<Pick<RunResult, 'code'>>
}

/**
 * Ouvre une fenêtre du Terminal de macOS dans un dossier (et le Terminal, s'il est fermé). Un dossier
 * seulement : donné à `open -b com.apple.Terminal`, un fichier exécutable serait lancé.
 */
export async function openTerminal(value: unknown, deps: TerminalDeps): Promise<void> {
  const path = absolutePathArg(value)
  const info = await stat(path).catch((e: unknown) => {
    throw new Error(fsErrorMessage(e, path))
  })
  if (!info.isDirectory()) throw new Error(`Ce n’est pas un dossier : ${path}`)
  if (!(await deps.isKnownFolder(path))) throw new Error(`Aucune session dans ce dossier : ${path}`)
  const { code } = await deps.run('/usr/bin/open', ['-b', 'com.apple.Terminal', path])
  if (code !== 0) throw new Error('Le Terminal n’a pas pu s’ouvrir.')
}
