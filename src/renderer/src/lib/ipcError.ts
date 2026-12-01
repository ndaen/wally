/**
 * Message lisible d'une erreur remontée par un handler IPC : Electron la préfixe par
 * « Error invoking remote method 'wally:…': Error: ».
 */
export function ipcErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']*':\s*(?:[A-Za-z]*Error:\s*)?/, '')
}
