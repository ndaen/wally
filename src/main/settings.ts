import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { AppSettings } from '@shared/ipc'

/** Démarrage de session : `app.get/setLoginItemSettings` ; `null` = valeur gardée en mémoire (tests). */
export interface LoginItem {
  get(): boolean
  set(openAtLogin: boolean): void
}

const DEFAULTS = { notifications: true }

/**
 * Réglages de l'app : `notifications` dans `settings.json` (lecture tolérante, écriture atomique),
 * `openAtLogin` délégué au système. Les écritures sont chaînées pour ne jamais se croiser.
 */
export class SettingsStore {
  private notifications = DEFAULTS.notifications
  private memoryLogin = false
  private writing: Promise<void> = Promise.resolve()

  constructor(
    private readonly file: string,
    private readonly loginItem: LoginItem | null,
  ) {}

  /** Lit le fichier ; absent, illisible ou mal formé → valeurs par défaut. */
  async load(): Promise<void> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.file, 'utf8'))
      if (parsed && typeof parsed === 'object' && 'notifications' in parsed) {
        if (typeof parsed.notifications === 'boolean') this.notifications = parsed.notifications
      }
    } catch {
      // défauts
    }
  }

  /** Lecture synchrone, pour le test « notifier ou non » à chaque événement. */
  get notificationsEnabled(): boolean {
    return this.notifications
  }

  get(): AppSettings {
    return {
      notifications: this.notifications,
      openAtLogin: this.loginItem ? this.loginItem.get() : this.memoryLogin,
    }
  }

  async set(patch: Partial<AppSettings>): Promise<AppSettings> {
    if (typeof patch.openAtLogin === 'boolean') {
      if (this.loginItem) this.loginItem.set(patch.openAtLogin)
      else this.memoryLogin = patch.openAtLogin
    }
    if (typeof patch.notifications === 'boolean' && patch.notifications !== this.notifications) {
      const previous = this.notifications
      this.notifications = patch.notifications
      try {
        await this.persist()
      } catch (e) {
        this.notifications = previous
        throw e
      }
    }
    return this.get()
  }

  private persist(): Promise<void> {
    const json = `${JSON.stringify({ notifications: this.notifications }, null, 2)}\n`
    const tmp = `${this.file}.tmp`
    this.writing = this.writing
      .catch(() => {})
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true })
        await writeFile(tmp, json)
        await rename(tmp, this.file)
      })
    return this.writing
  }
}
