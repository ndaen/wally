import { Check, ChevronDown } from 'lucide-react'
import {
  type ComponentPropsWithRef,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { cx } from '../chat/ui'
import { useDismiss } from './hooks'

/** Petits composants de la barre de prompt : listes déroulantes, sélecteurs, boutons. */

// ─── Liste d'options (listbox) ──────────────────────────────────────────────

export interface OptionRow {
  key: string
  label: ReactNode
  /** Seconde ligne (description). */
  detail?: ReactNode
  /** À droite (indice d'argument, raccourci…). */
  hint?: ReactNode
  /** Valeur en vigueur (sélecteurs) : coche à gauche. */
  checked?: boolean
}

export const optionId = (listId: string, index: number): string => `${listId}-${index}`

/**
 * Liste d'options au-dessus de son déclencheur. Le focus reste où il est (le champ de saisie pour
 * `@` et `/`, la liste elle-même pour les sélecteurs) : l'option active passe par
 * `aria-activedescendant`, donné par le porteur du focus.
 */
export function OptionList({
  id,
  label,
  rows,
  active,
  onActive,
  onChoose,
  empty,
  footer,
  checks = false,
  className,
  focusable = false,
  onKeyDown,
  listRef,
}: {
  id: string
  label: string
  rows: OptionRow[]
  active: number
  onActive: (index: number) => void
  onChoose: (index: number) => void
  /** Affiché quand `rows` est vide (« Recherche… », « Aucun fichier »). */
  empty?: ReactNode
  footer?: ReactNode
  /** Réserve la colonne des coches (sélecteurs). */
  checks?: boolean
  className?: string
  /** La liste reçoit le focus (sélecteurs) ; sinon le focus reste dans le champ. */
  focusable?: boolean
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
  listRef?: Ref<HTMLDivElement>
}) {
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    scroller.current?.querySelector(`[id="${optionId(id, active)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [id, active])
  return (
    <div
      className={cx(
        'absolute bottom-full z-30 mb-1.5 overflow-hidden rounded-lg border border-line-strong bg-raised shadow-[0_12px_32px_rgba(0,0,0,0.45)]',
        className,
      )}
    >
      <div
        ref={(node) => {
          scroller.current = node
          if (typeof listRef === 'function') listRef(node)
          else if (listRef) listRef.current = node
        }}
        id={id}
        role="listbox"
        aria-label={label}
        tabIndex={focusable ? -1 : undefined}
        aria-activedescendant={focusable && rows.length > 0 ? optionId(id, active) : undefined}
        onKeyDown={onKeyDown}
        className="max-h-[min(26rem,55vh)] overflow-y-auto py-1 outline-none"
      >
        {rows.length === 0 && empty && <div className="px-3 py-1.5 text-[12px] text-ink-faint">{empty}</div>}
        {rows.map((row, index) => (
          // Les options se choisissent au clavier depuis le porteur du focus (champ ou liste).
          // biome-ignore lint/a11y/useKeyWithClickEvents: clavier géré par le porteur du focus
          <div
            key={row.key}
            id={optionId(id, index)}
            role="option"
            aria-selected={index === active}
            tabIndex={-1}
            onMouseMove={() => index !== active && onActive(index)}
            // Garde le focus dans le champ : sans ça, le clic le ferait perdre avant le choix.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChoose(index)}
            className={cx(
              'flex min-w-0 cursor-default items-start gap-2 px-2.5 py-1.5',
              index === active && 'bg-active',
            )}
          >
            {checks && (
              <span className="mt-[3px] grid size-3.5 shrink-0 place-items-center text-accent-ink">
                {row.checked && <Check size={12} strokeWidth={2.25} aria-hidden />}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[12.5px] text-ink">{row.label}</span>
              {row.detail && (
                <span className="block text-[11.5px] leading-snug text-ink-muted">{row.detail}</span>
              )}
            </span>
            {row.hint && (
              <span className="mt-px max-w-[45%] shrink-0 truncate text-[11.5px] text-ink-faint">
                {row.hint}
              </span>
            )}
          </div>
        ))}
      </div>
      {footer && (
        <div className="border-t border-line px-2.5 py-1.5 text-[10.5px] text-ink-faint">{footer}</div>
      )}
    </div>
  )
}

/** Index suivant ou précédent dans une liste de `count` éléments, en bouclant. */
export function cycle(index: number, count: number, step: number): number {
  if (count === 0) return 0
  return (index + step + count) % count
}

// ─── Sélecteur (bouton + liste) ─────────────────────────────────────────────

export interface PickerOption {
  /** `''` : « Par défaut ». */
  value: string
  label: string
  detail?: string
}

/**
 * Bouton discret de la barre qui ouvre une liste de choix au-dessus de lui (modèle, effort, mode).
 * Clavier : ↑/↓ ou ↵ ouvrent ; dans la liste ↑/↓, Début/Fin, ↵ ou Espace choisissent, Échap ferme.
 */
export function Picker({
  label,
  title,
  icon,
  text,
  options,
  value,
  onChange,
  disabled = false,
  footer,
  tone = 'normal',
  width = 'w-64',
  iconOnlyWhenNarrow = false,
  prefix,
}: {
  /** Nom accessible du bouton et de la liste (« Modèle »). */
  label: string
  title: string
  icon?: ReactNode
  /** Valeur en vigueur, sur le bouton. */
  text: string
  options: PickerOption[]
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  footer?: ReactNode
  tone?: 'normal' | 'accent'
  width?: string
  /** Barre étroite : l'icône seule (le nom reste dans l'info-bulle et le nom accessible). */
  iconOnlyWhenNarrow?: boolean
  /** Mot devant la valeur (« Effort »), masqué quand la barre est étroite. */
  prefix?: string
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const wrapper = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (open) list.current?.focus()
  }, [open])

  const show = () => {
    if (disabled) return
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    )
    setOpen(true)
  }
  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) button.current?.focus()
  }
  const choose = (index: number) => {
    const option = options[index]
    if (option && option.value !== value) onChange(option.value)
    close(true)
  }

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      close(false)
      return
    }
    switch (e.key) {
      case 'ArrowDown':
        setActive((i) => cycle(i, options.length, 1))
        break
      case 'ArrowUp':
        setActive((i) => cycle(i, options.length, -1))
        break
      case 'Home':
        setActive(0)
        break
      case 'End':
        setActive(options.length - 1)
        break
      case 'Enter':
      case ' ':
        choose(active)
        break
      case 'Escape':
        close(true)
        break
      default:
        return
    }
    e.preventDefault()
    e.stopPropagation()
  }

  useDismiss(wrapper, open, () => setOpen(false))

  return (
    <div ref={wrapper} className="relative min-w-0">
      <button
        ref={button}
        type="button"
        title={title}
        aria-label={`${label} : ${text}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            show()
          }
        }}
        className={cx(
          'flex h-[26px] max-w-full min-w-0 items-center gap-1.5 rounded-[5px] px-1.5 text-[11.5px] enabled:hover:bg-hover disabled:cursor-not-allowed',
          open && 'bg-hover',
          tone === 'accent' ? 'text-accent-ink' : 'text-ink-muted enabled:hover:text-ink',
        )}
      >
        {icon}
        <span className={cx('min-w-0 truncate', iconOnlyWhenNarrow && '@max-lg:hidden')}>
          {prefix && <span className="@max-lg:hidden">{prefix} </span>}
          {prefix ? text.toLowerCase() : text}
        </span>
        <ChevronDown size={11} strokeWidth={2} aria-hidden className="shrink-0 opacity-70" />
      </button>
      {open && (
        <OptionList
          id={id}
          label={label}
          rows={options.map((o) => ({
            key: o.value || 'défaut',
            label: o.label,
            detail: o.detail,
            checked: o.value === value,
          }))}
          active={active}
          onActive={setActive}
          onChoose={choose}
          footer={footer}
          checks
          focusable
          onKeyDown={onListKey}
          listRef={list}
          className={cx('left-0', width)}
        />
      )}
    </div>
  )
}

// ─── Boutons ────────────────────────────────────────────────────────────────

const BUTTON_STYLES = {
  primary: 'bg-accent-strong text-[#ded9ff] enabled:hover:brightness-110',
  secondary: 'border border-line-strong bg-control text-ink enabled:hover:bg-hover',
  quiet: 'text-ink-muted enabled:hover:bg-hover enabled:hover:text-ink',
  /** Une action sans retour, au moment de la confirmer. */
  danger: 'border border-del/50 bg-del/10 text-del enabled:hover:bg-del/20',
} as const

/** Bouton d'action d'une carte de demande ; `shortcut` : la touche qui le déclenche, affichée à droite. */
export function ActionButton({
  variant = 'secondary',
  shortcut,
  className,
  children,
  ...props
}: ComponentPropsWithRef<'button'> & {
  variant?: keyof typeof BUTTON_STYLES
  shortcut?: string
}) {
  return (
    <button
      type="button"
      aria-keyshortcuts={shortcut}
      {...props}
      className={cx(
        'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50',
        BUTTON_STYLES[variant],
        className,
      )}
    >
      {children}
      {shortcut && (
        <kbd
          aria-hidden
          className={cx(
            'font-sans text-[10.5px]',
            variant === 'primary' ? 'text-[#ded9ff]/60' : 'text-ink-faint',
          )}
        >
          {shortcut}
        </kbd>
      )}
    </button>
  )
}

/** Petit champ texte des cartes (consigne de refus, retour sur un plan, réponse libre). */
export function CardInput({ className, ...props }: ComponentPropsWithRef<'input'>) {
  return (
    <input
      type="text"
      autoComplete="off"
      spellCheck={false}
      {...props}
      className={cx(
        'h-7 min-w-0 rounded-md border border-line bg-app px-2.5 text-[12.5px] text-ink outline-none placeholder:text-ink-faint focus:border-accent-line disabled:opacity-50',
        className,
      )}
    />
  )
}
