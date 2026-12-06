import type { UpdateState } from '@shared/update'
import { bannerKey, percent } from '../lib/update'

interface Props {
  state: UpdateState
  busy: boolean
  /** Clé de la bannière masquée par « Plus tard » (voir `bannerKey`). */
  dismissed: string | null
  onInstall: () => void
  onDismiss: (key: string) => void
}

const button = 'rounded-md px-2 py-0.5 text-[11.5px] disabled:opacity-40'

/** Bannière discrète sous la barre de titre : mise à jour disponible, progression, erreur. */
export function UpdateBanner({ state, busy, dismissed, onInstall, onDismiss }: Props) {
  const key = bannerKey(state)
  if (state.status === 'idle' || (key !== null && key === dismissed)) return null
  const dismiss = key ? (
    <button
      type="button"
      onClick={() => onDismiss(key)}
      className={`${button} text-ink-muted hover:bg-hover hover:text-ink`}
    >
      {state.status === 'error' ? 'Fermer' : 'Plus tard'}
    </button>
  ) : null
  const primary = (label: string) => (
    <button
      type="button"
      disabled={busy}
      onClick={onInstall}
      className={`${button} bg-accent-strong text-ink-strong hover:bg-accent`}
    >
      {label}
    </button>
  )

  return (
    <div
      data-testid="update-banner"
      role={state.status === 'error' ? 'alert' : 'status'}
      className="flex shrink-0 items-center justify-center gap-3 border-b border-accent-line bg-accent-bg px-3 py-1.5 text-[12px] text-ink"
    >
      {state.status === 'available' && (
        <>
          <span>Wally {state.version} est disponible.</span>
          {primary('Mettre à jour')}
          {dismiss}
        </>
      )}
      {state.status === 'downloading' && (
        <>
          <span>Téléchargement de Wally {state.version}…</span>
          <div
            role="progressbar"
            aria-label="Téléchargement de la mise à jour"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent(state.progress)}
            className="h-1 w-40 overflow-hidden rounded-full bg-control"
          >
            <div className="h-full bg-accent" style={{ width: `${percent(state.progress)}%` }} />
          </div>
          <span className="tabular-nums text-ink-muted">{percent(state.progress)} %</span>
        </>
      )}
      {state.status === 'ready' && (
        <>
          <span>Wally {state.version} est prêt.</span>
          {primary('Redémarrer')}
        </>
      )}
      {state.status === 'error' && (
        <>
          <span className="text-del">
            Mise à jour de Wally {state.version} impossible : {state.message}
          </span>
          {primary('Réessayer')}
          {dismiss}
        </>
      )}
    </div>
  )
}
