import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { isSessionId } from './paths'

/**
 * Filiation des forks créés par Wally (`<userData>/forks.json`, fork → session source) : le CLI n'en garde
 * aucune trace dans le JSONL. La mémoire change tout de suite et reste juste si l'écriture échoue (la
 * suivante rattrape) ; écriture atomique, écritures chaînées (comme `TrustStore`).
 */
export class ForkStore {
  private links = new Map<string, string>()
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly file: string) {}

  /** Lit le fichier ; absent, illisible ou mal formé → aucun lien ; une entrée invalide est ignorée. */
  async load(): Promise<void> {
    this.links = new Map()
    try {
      const parsed: unknown = JSON.parse(await readFile(this.file, 'utf8'))
      const forks = parsed && typeof parsed === 'object' && 'forks' in parsed ? parsed.forks : null
      if (!forks || typeof forks !== 'object' || Array.isArray(forks)) return
      for (const [fork, source] of Object.entries(forks))
        if (isSessionId(fork) && isSessionId(source) && fork !== source) this.links.set(fork, source)
    } catch {
      // Premier lancement ou fichier abîmé : la liste s'affiche à plat.
    }
  }

  sourceOf(sessionId: string): string | undefined {
    return this.links.get(sessionId)
  }

  /** Note que `fork` descend de `source`. Rejet : ids invalides, ou écriture impossible. */
  async link(fork: string, source: string): Promise<void> {
    if (!isSessionId(fork) || !isSessionId(source) || fork === source)
      throw new Error('Lien de branche invalide.')
    this.links.set(fork, source)
    await this.persist()
  }

  /**
   * `/clear` : `next` prend la place de `previous`, comme fork et comme source. Rend aussitôt les sessions
   * dont le lien a changé, et l'écriture en cours.
   */
  replace(previous: string, next: string): { changed: string[]; saved: Promise<void> } {
    if (!isSessionId(previous) || !isSessionId(next) || previous === next)
      return { changed: [], saved: Promise.resolve() }
    const changed: string[] = []
    for (const [fork, source] of this.links)
      if (source === previous && fork !== next) {
        this.links.set(fork, next)
        changed.push(fork)
      }
    const source = this.links.get(previous)
    if (source) {
      this.links.delete(previous)
      this.links.set(next, source)
      changed.push(previous, next)
    }
    return { changed, saved: changed.length > 0 ? this.persist() : Promise.resolve() }
  }

  private persist(): Promise<void> {
    const json = `${JSON.stringify({ forks: Object.fromEntries(this.links) }, null, 2)}\n`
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
