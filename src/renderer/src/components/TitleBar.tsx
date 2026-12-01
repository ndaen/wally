import { SquareTerminal } from 'lucide-react'

/** Barre de titre : zone de glisser de la fenêtre, feux macOS natifs à gauche. */
export function TitleBar() {
  return (
    <header className="drag flex h-[38px] shrink-0 items-center justify-center border-b border-line bg-panel">
      <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-soft">
        <SquareTerminal size={14} strokeWidth={1.75} />
        Wally
      </div>
    </header>
  )
}
