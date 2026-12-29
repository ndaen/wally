import type { AppSettings } from '@shared/ipc'
import { useEffect, useId, useRef, useState } from 'react'
import { ipcErrorMessage } from '../lib/ipcError'
import { updateSummary } from '../lib/update'
import type { UpdateControls } from '../lib/useUpdate'
import { authLabel, type DiagnosticControls } from '../state/diagnostic'

interface Props {
  showAutomatic: boolean
  onShowAutomatic: (value: boolean) => void
  update: UpdateControls
  diagnostic: DiagnosticControls
  onClose: () => void
}

/** Réglages de l'app : notifications, démarrage, sessions automatiques, diagnostic. */
export function SettingsDialog({ showAutomatic, onShowAutomatic, update, diagnostic, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const { diag, recheck } = diagnostic
  const [error, setError] = useState<string | null>(null)
  /** Un envoi en cours : les interrupteurs attendent sa réponse (pas de double envoi). */
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const previous = document.activeElement
    const el = dialog.current
    if (el && !el.open) el.showModal()
    window.wally.getAppSettings().then(setSettings, (e: unknown) => setError(ipcErrorMessage(e)))
    recheck()
    return () => {
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [recheck])

  const change = (patch: Partial<AppSettings>) => {
    if (!settings || saving) return
    const previous = settings
    setError(null)
    setSaving(true)
    setSettings({ ...settings, ...patch }) // optimiste : l'interrupteur bouge tout de suite
    window.wally
      .setAppSettings(patch)
      .then(setSettings, (e: unknown) => {
        setSettings(previous)
        setError(ipcErrorMessage(e))
      })
      .finally(() => setSaving(false))
  }

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-labelledby="settings-title"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => {
        if (e.target === dialog.current) onClose()
      }}
      className="m-auto w-[min(480px,90vw)] overflow-hidden rounded-[10px] border border-line-strong bg-panel p-0 text-ink shadow-[0_24px_80px_rgba(0,0,0,0.55)] outline-none backdrop:bg-black/45 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex items-center justify-between border-b border-line px-4 pt-3.5 pb-3">
        <h2 id="settings-title" className="text-[13.5px] font-semibold text-ink-strong">
          Réglages
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-2 py-1 text-[11.5px] text-ink-muted hover:bg-hover hover:text-ink"
        >
          Fermer
        </button>
      </div>
      <div className="divide-y divide-line px-4">
        <Row
          title="Notifications du bureau"
          hint="Quand Claude attend ta réponse ou a fini, si Wally n’est pas au premier plan."
          checked={settings?.notifications ?? false}
          disabled={!settings}
          onChange={(notifications) => change({ notifications })}
        />
        <div className="flex items-center justify-between gap-4 py-3">
          <div className="min-w-0">
            <div className="text-[12.5px] text-ink">Autorisation de macOS</div>
            <div className="mt-0.5 text-[11.5px] leading-snug text-ink-muted">
              Rien ne s’affiche ? Autorise les notifications de Wally dans les Réglages Système, et regarde si
              un mode Concentration est actif.
            </div>
          </div>
          <button
            type="button"
            aria-label="Ouvrir les réglages de notifications de macOS"
            onClick={() =>
              window.wally.openNotificationSettings().catch((e: unknown) => setError(ipcErrorMessage(e)))
            }
            className="shrink-0 rounded-md border border-line-strong px-2.5 py-1 text-[11.5px] text-ink hover:bg-hover"
          >
            Ouvrir
          </button>
        </div>
        <Row
          title="Ouvrir Wally au démarrage de la session"
          hint="Lance l’app à l’ouverture de ta session macOS."
          checked={settings?.openAtLogin ?? false}
          disabled={!settings}
          onChange={(openAtLogin) => change({ openAtLogin })}
        />
        <Row
          title="Afficher les sessions automatiques"
          hint="Les sessions lancées par des scripts (claude -p), masquées par défaut."
          checked={showAutomatic}
          onChange={onShowAutomatic}
        />
        <div className="flex items-center justify-between gap-4 py-3">
          <div className="min-w-0">
            <div className="text-[12.5px] text-ink">Mises à jour</div>
            <div
              data-testid="update-summary"
              className={`mt-0.5 text-[11.5px] leading-snug ${update.state.status === 'error' ? 'text-del' : 'text-ink-muted'}`}
            >
              {updateSummary(update.state, diag?.appVersion)}
            </div>
          </div>
          {update.state.status === 'available' ||
          update.state.status === 'ready' ||
          update.state.status === 'error' ? (
            <button
              type="button"
              disabled={update.busy}
              onClick={() => update.install(setError)}
              className="shrink-0 rounded-md bg-accent-strong px-2.5 py-1 text-[11.5px] text-ink-strong hover:bg-accent disabled:opacity-40"
            >
              {update.state.status === 'error'
                ? 'Réessayer'
                : update.state.status === 'ready'
                  ? 'Redémarrer'
                  : 'Mettre à jour'}
            </button>
          ) : (
            <button
              type="button"
              disabled={update.busy || update.state.status === 'downloading'}
              onClick={() => update.check(setError)}
              className="shrink-0 rounded-md border border-line-strong px-2.5 py-1 text-[11.5px] text-ink hover:bg-hover disabled:opacity-40"
            >
              Rechercher
            </button>
          )}
        </div>
        <div className="py-3">
          <div className="text-[12.5px] text-ink">Diagnostic</div>
          {diag ? (
            <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11.5px]">
              <dt className="text-ink-muted">CLI Claude</dt>
              <dd data-testid="diag-cli" className="min-w-0 truncate font-mono text-[11px] text-ink-soft">
                {diag.cli.version ? `${diag.cli.version} · ` : 'introuvable · '}
                {diag.cli.path}
              </dd>
              <dt className="text-ink-muted">Connexion</dt>
              <dd data-testid="diag-auth" className="text-ink-soft">
                {authLabel(diag)}
              </dd>
              <dt className="text-ink-muted">Wally</dt>
              <dd className="text-ink-soft">
                {diag.appVersion} · Electron {diag.electronVersion}
              </dd>
            </dl>
          ) : (
            <p className="mt-1 text-[11.5px] text-ink-faint">Lecture…</p>
          )}
        </div>
      </div>
      {error && <p className="border-t border-line px-4 py-2 text-[12px] text-del">{error}</p>}
    </dialog>
  )
}

/** Une ligne de réglage : titre, aide, interrupteur. */
export function Row({
  title,
  hint,
  checked,
  disabled,
  onChange,
}: {
  title: string
  hint: string
  checked: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
}) {
  const hintId = useId()
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <div className="text-[12.5px] text-ink">{title}</div>
        <div id={hintId} className="mt-0.5 text-[11.5px] leading-snug text-ink-muted">
          {hint}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        aria-describedby={hintId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-[18px] w-8 shrink-0 rounded-full border transition-colors disabled:opacity-40 ${
          checked ? 'border-accent-line bg-accent-strong' : 'border-line-strong bg-control'
        }`}
      >
        <span
          className={`absolute top-[2px] left-[2px] size-3 rounded-full bg-ink-strong transition-transform ${
            checked ? 'translate-x-[14px]' : ''
          }`}
        />
      </button>
    </div>
  )
}
