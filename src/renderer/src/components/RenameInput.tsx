import { useState } from 'react'

/** Champ de renommage en ligne : Entrée valide, Échap ou la perte du focus annule. */
export function RenameInput({
  initial,
  onSubmit,
  onCancel,
  className = 'px-2 py-2',
  inputClassName = 'px-2 py-1 text-[13px]',
}: {
  initial: string
  onSubmit: (title: string) => void
  onCancel: () => void
  className?: string
  inputClassName?: string
}) {
  const [value, setValue] = useState(initial)
  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit(value.trim())
      }}
    >
      <input
        // biome-ignore lint/a11y/noAutofocus: le champ apparaît suite à un geste de l'utilisateur (double-clic, menu)
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        value={value}
        aria-label="Nouveau titre de la session"
        onChange={(e) => setValue(e.target.value)}
        onBlur={onCancel}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel()
        }}
        className={`w-full rounded border border-accent-line bg-app text-ink-strong outline-none ${inputClassName}`}
      />
    </form>
  )
}
