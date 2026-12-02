import {
  LINKY_DURATIONS,
  type LinkyInfo,
  type LinkyPage,
  type LinkyPublished,
  type LinkyPushed,
} from '@shared/linky'
import { ExternalLink as ExternalIcon, FileCode2, Folder, Globe, Lock } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { CopyButton } from '../chat/ui'
import { ActionButton } from '../composer/parts'
import { tildify } from '../lib/format'
import { ipcErrorMessage } from '../lib/ipcError'
import {
  DURATION_LABELS,
  expiryLabel,
  filesLabel,
  hostOf,
  initialForm,
  type LinkyForm,
  type LinkyTarget,
  offersFolder,
  offersSpa,
  publishRequest,
  pushSummary,
  viewsLabel,
} from '../lib/linky'
import { baseName, dirName } from '../lib/path'
import { Row } from './SettingsDialog'

interface Props {
  target: LinkyTarget
  info: LinkyInfo
  onClose(): void
}

type Outcome = { kind: 'published'; result: LinkyPublished } | { kind: 'pushed'; result: LinkyPushed }

/**
 * Publier un dossier ou une page HTML avec Linky : les pages déjà en ligne pour ce chemin (à mettre
 * à jour), sinon une nouvelle publication. Le processus principal copie l'URL dès qu'elle existe.
 * Pendant l'envoi, la modal ne se ferme pas : rien ne l'annule, et un mot de passe généré ne se
 * montre qu'une fois.
 */
export function LinkyDialog({ target, info, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [form, setForm] = useState<LinkyForm>(() => initialForm(info))
  /** `null` : liste en cours de lecture (elle ne bloque pas la publication). */
  const [pages, setPages] = useState<LinkyPage[] | null>(null)
  const [pagesError, setPagesError] = useState<string | null>(null)
  /** `'publish'`, ou la clé de la page en cours de mise à jour. */
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const publishButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const previous = document.activeElement
    const el = dialog.current
    if (el && !el.open) {
      el.showModal()
      // Après `showModal()` (un `autoFocus` passerait avant, dans un dialogue encore fermé) : Entrée
      // publie, comme le bouton par défaut d'une feuille macOS.
      publishButton.current?.focus()
    }
    return () => {
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  useEffect(() => {
    let live = true
    window.wally.linkyPagesFor(target.path).then(
      (found) => live && setPages(found),
      (e: unknown) => {
        if (!live) return
        setPages([])
        setPagesError(ipcErrorMessage(e))
      },
    )
    return () => {
      live = false
    }
  }, [target.path])

  // Chromium ferme un <dialog> à la 2e ou 3e Échap d'affilée, même si `cancel` est annulé : pendant
  // un envoi, Échap est arrêtée dès le keydown, avant toute demande de fermeture.
  useEffect(() => {
    if (!busy) return
    const hold = (e: KeyboardEvent) => {
      if (e.key === 'Escape') e.preventDefault()
    }
    window.addEventListener('keydown', hold, true)
    return () => window.removeEventListener('keydown', hold, true)
  }, [busy])

  // Après un échec, le bouton désactivé pendant l'envoi a perdu le focus : il le reprend.
  useEffect(() => {
    if (error) publishButton.current?.focus()
  }, [error])

  const close = () => {
    if (!busy) onClose()
  }

  /** Lance la publication ou la mise à jour (l'URL est copiée par le main), puis montre le résultat. */
  const run = async (key: string, action: () => Promise<Outcome>) => {
    setBusy(key)
    setError(null)
    try {
      setOutcome(await action())
    } catch (e) {
      setError(ipcErrorMessage(e))
    } finally {
      setBusy(null)
    }
  }
  const publish = () =>
    run('publish', async () => ({
      kind: 'published',
      result: await window.wally.linkyPublish(publishRequest(target, form)),
    }))
  const push = (key: string) =>
    run(key, async () => ({ kind: 'pushed', result: await window.wally.linkyPush(key) }))

  const set = (patch: Partial<LinkyForm>) => setForm((f) => ({ ...f, ...patch }))
  const TargetIcon = target.kind === 'dir' ? Folder : FileCode2

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-labelledby="linky-title"
      aria-busy={busy !== null}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onMouseDown={(e) => {
        if (e.target === dialog.current) close()
      }}
      className="m-auto w-[min(520px,90vw)] overflow-hidden rounded-[10px] border border-line-strong bg-panel p-0 text-ink shadow-[0_24px_80px_rgba(0,0,0,0.55)] outline-none backdrop:bg-black/45 backdrop:backdrop-blur-[2px]"
    >
      <div className="border-b border-line px-4 pt-3.5 pb-3">
        <h2 id="linky-title" className="text-[13.5px] font-semibold text-ink-strong">
          {outcome?.kind === 'pushed' ? 'Page mise à jour' : outcome ? 'Page en ligne' : 'Publier avec Linky'}
        </h2>
        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px]" title={target.path}>
          <TargetIcon size={13} strokeWidth={1.6} className="shrink-0 text-ink-muted" />
          <span className="shrink-0 text-ink">{baseName(target.path)}</span>
          <span className="min-w-0 truncate font-mono text-[10.5px] text-ink-faint">
            {tildify(dirName(target.path))}
          </span>
        </div>
      </div>

      {outcome ? (
        <Result outcome={outcome} />
      ) : (
        <div className="px-4">
          <OnlinePages pages={pages} error={pagesError} busy={busy} onPush={(key) => void push(key)} />
          <fieldset className="py-3">
            <legend className="float-left mb-2 text-[12.5px] text-ink">Durée</legend>
            <div className="clear-left flex gap-1 rounded-md border border-line bg-app p-0.5">
              {LINKY_DURATIONS.map((duration) => (
                <label
                  key={duration}
                  className="flex h-6 flex-1 cursor-default items-center justify-center rounded-[5px] text-[12px] text-ink-muted hover:text-ink has-checked:bg-active has-checked:text-ink-strong has-focus-visible:outline has-focus-visible:outline-accent/60"
                >
                  <input
                    type="radio"
                    name="linky-duration"
                    value={duration}
                    checked={form.duration === duration}
                    onChange={() => set({ duration })}
                    className="sr-only"
                  />
                  {DURATION_LABELS[duration]}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="divide-y divide-line border-t border-line">
            <Row
              title="Mot de passe"
              hint="Généré par Linky et affiché une seule fois, après la publication."
              checked={form.lock}
              onChange={(lock) => set({ lock })}
            />
            {info.domains.length > 1 && (
              <label className="flex items-center justify-between gap-4 py-3">
                <span className="text-[12.5px] text-ink">Domaine</span>
                <select
                  value={form.domain}
                  onChange={(e) => set({ domain: e.target.value })}
                  className="h-7 rounded-md border border-line-strong bg-control px-2 text-[12px] text-ink outline-none focus:border-accent-line"
                >
                  {info.domains.map(({ domain }) => (
                    <option key={domain} value={domain}>
                      {domain}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {offersFolder(target) && (
              <Row
                title="Publier tout le dossier de la page"
                hint="Images, styles et scripts voisins compris (sauf fichiers cachés) ; la page devient l’accueil."
                checked={form.folder}
                onChange={(folder) => set({ folder })}
              />
            )}
            {offersSpa(target, form) && (
              <Row
                title="Application monopage"
                hint="Toute adresse sans fichier sert l’accueil (routeur côté navigateur)."
                checked={form.spa}
                onChange={(spa) => set({ spa })}
              />
            )}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-line px-4 py-3">
        <p role={error ? 'alert' : undefined} className="min-w-0 flex-1 text-[12px] leading-snug text-del">
          {error}
        </p>
        {outcome ? (
          // Le contenu vient de changer : « Fermer » est l'action suivante.
          <ActionButton variant="primary" autoFocus onClick={onClose}>
            Fermer
          </ActionButton>
        ) : (
          <>
            <ActionButton variant="quiet" disabled={busy !== null} onClick={onClose}>
              Annuler
            </ActionButton>
            <ActionButton
              ref={publishButton}
              variant="primary"
              disabled={busy !== null}
              onClick={() => void publish()}
            >
              {busy === 'publish' ? 'Publication…' : 'Publier'}
            </ActionButton>
          </>
        )}
      </div>
    </dialog>
  )
}

/** Les pages déjà en ligne pour ce chemin ; rien tant qu'il n'y en a pas. */
function OnlinePages({
  pages,
  error,
  busy,
  onPush,
}: {
  pages: LinkyPage[] | null
  error: string | null
  busy: string | null
  onPush(key: string): void
}) {
  if (pages && pages.length === 0 && !error) return null
  return (
    <section aria-label="Déjà en ligne" className="pt-3 pb-1">
      <h3 className="mb-1.5 text-[12.5px] text-ink">Déjà en ligne</h3>
      {pages === null && <Hint>Recherche des pages publiées depuis ce chemin…</Hint>}
      {error && <Hint>Pages en ligne illisibles : {error}</Hint>}
      {pages && pages.length > 0 && (
        <ul className="divide-y divide-line rounded-md border border-line">
          {pages.map((page) => (
            <li key={page.key} className="flex items-center gap-2 px-2.5 py-1.5">
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  {page.protected && (
                    <Lock
                      size={11}
                      strokeWidth={2}
                      aria-label="Protégée par un mot de passe"
                      className="shrink-0 text-ink-muted"
                    />
                  )}
                  <a
                    href={page.url}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 truncate font-mono text-[11.5px] text-accent-ink hover:underline"
                  >
                    {hostOf(page.url)}
                  </a>
                </div>
                <div className="text-[11px] text-ink-faint">
                  {page.online
                    ? `${viewsLabel(page.views)} · ${expiryLabel(page.expiresAt)}`
                    : 'Domaine injoignable pour l’instant'}
                </div>
              </div>
              <ActionButton
                disabled={busy !== null || !page.online}
                onClick={() => onPush(page.key)}
                aria-label={`Mettre à jour ${hostOf(page.url)}`}
              >
                {busy === page.key ? 'Envoi…' : 'Mettre à jour'}
              </ActionButton>
            </li>
          ))}
        </ul>
      )}
      {pages && pages.length > 0 && (
        <p className="mt-1.5 text-[11px] leading-snug text-ink-faint">
          « Mettre à jour » garde l’adresse ; « Publier » en crée une autre.
        </p>
      )}
    </section>
  )
}

function Result({ outcome }: { outcome: Outcome }) {
  const { url } = outcome.result
  const published = outcome.kind === 'published' ? outcome.result : null
  const summary =
    outcome.kind === 'published'
      ? `${filesLabel(outcome.result.files)} en ligne, ${expiryLabel(outcome.result.expiresAt)}.`
      : pushSummary(outcome.result)
  return (
    <div role="status" className="space-y-3 px-4 py-3.5">
      <div className="flex items-center gap-2 rounded-md border border-line bg-app py-1 pr-1 pl-2.5">
        <Globe size={13} strokeWidth={1.75} className="shrink-0 text-accent-ink" />
        <span
          data-testid="linky-url"
          className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-strong select-text"
        >
          {url}
        </span>
        <CopyButton getText={() => url} />
        <ActionButton variant="quiet" onClick={() => window.open(url, '_blank', 'noopener')}>
          <ExternalIcon size={12} strokeWidth={1.75} />
          Ouvrir
        </ActionButton>
      </div>
      <Hint>URL copiée dans le presse-papier. {summary}</Hint>
      {published?.password && (
        <div className="rounded-md border border-warn/40 bg-warn/5 px-2.5 py-2">
          <div className="flex items-center gap-2">
            <Lock size={12} strokeWidth={2} className="shrink-0 text-warn" />
            <span className="text-[12px] text-ink">Mot de passe</span>
            <code
              data-testid="linky-password"
              className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-ink-strong select-text"
            >
              {published.password}
            </code>
            <CopyButton getText={() => published.password ?? ''} />
          </div>
          <p className="mt-1 text-[11px] text-ink-muted">Affiché une seule fois : note-le avant de fermer.</p>
        </div>
      )}
      {published && published.warnings.length > 0 && (
        <ul className="space-y-1">
          {published.warnings.map((warning) => (
            <li key={warning} className="text-[11.5px] leading-snug text-warn">
              {warning}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-[11.5px] leading-snug text-ink-muted">{children}</p>
}
