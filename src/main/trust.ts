import { mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { absolutePathArg, nfc } from './files/paths'

/**
 * Mémoire de confiance par dossier : les dossiers dont Noah a accepté que Claude exécute les hooks et
 * serveurs MCP du projet (spike B1 : le CLI les lance sans confirmation en mode SDK). Chemins en
 * `realpath` (un lien symbolique ou une casse différente ne contourne pas la décision), `trusted.json`
 * dans `userData`, écriture atomique, écritures chaînées. Dossier exact : la confiance ne descend pas
 * dans les sous-dossiers.
 */
export class TrustStore {
  private folders = new Set<string>()
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {}

  /** Lit le fichier ; absent, illisible ou mal formé → aucun dossier approuvé. */
  async load(): Promise<void> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.file, 'utf8'))
      const list = parsed && typeof parsed === 'object' && 'folders' in parsed ? parsed.folders : null
      this.folders = new Set(
        Array.isArray(list)
          ? list.filter((f): f is string => typeof f === 'string' && f.startsWith('/'))
          : [],
      )
    } catch {
      this.folders = new Set()
    }
  }

  async isTrusted(folder: string): Promise<boolean> {
    return this.folders.has(await canonical(folder))
  }

  /** Approuve (`true`) ou retire (`false`) un dossier ; renvoie son état final. */
  async setTrusted(folder: string, trusted: boolean): Promise<boolean> {
    const key = await canonical(folder)
    if (
      trusted &&
      !(await stat(key).then(
        (s) => s.isDirectory(),
        () => false,
      ))
    )
      throw new Error(`Dossier introuvable : ${key}`)
    if (this.folders.has(key) === trusted) return trusted
    if (trusted) this.folders.add(key)
    else this.folders.delete(key)
    try {
      await this.persist()
    } catch (e) {
      if (trusted) this.folders.delete(key)
      else this.folders.add(key)
      throw e
    }
    return trusted
  }

  private persist(): Promise<void> {
    const json = `${JSON.stringify({ folders: [...this.folders].sort() }, null, 2)}\n`
    const tmp = `${this.file}.tmp`
    this.writing = this.writing
      .catch(() => {})
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true })
        await writeFile(tmp, json, { mode: 0o600 })
        await rename(tmp, this.file)
      })
    return this.writing
  }
}

/** Chemin réel et normalisé ; un dossier absent garde son chemin normalisé (`isTrusted` y répond `false` : `setTrusted` refuse un dossier absent). */
async function canonical(folder: string): Promise<string> {
  const path = absolutePathArg(folder)
  try {
    return nfc(await realpath(path))
  } catch {
    return path
  }
}
