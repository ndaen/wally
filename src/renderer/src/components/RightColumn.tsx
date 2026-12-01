import type { ReactNode } from 'react'
import { cx } from '../chat/ui'

export type RightPanel = 'files' | 'agents'

interface Props {
  panel: RightPanel
  onPanel(panel: RightPanel): void
  /** Nombre d'agents de la session, et combien tournent. */
  agentCount: number
  runningCount: number
  /** Le panneau Fichiers reste monté (caché) : recherche, dépliage et défilement survivent à la bascule. */
  files: ReactNode
  /** Le panneau Agents, monté seulement quand il est affiché. */
  agents: ReactNode
}

const tabId = (panel: RightPanel) => `right-tab-${panel}`
const panelId = (panel: RightPanel) => `right-panel-${panel}`

/** Colonne de droite : bascule « Fichiers | Agents (n) » au-dessus du panneau actif, élargie pour les agents. */
export function RightColumn({ panel, onPanel, agentCount, runningCount, files, agents }: Props) {
  return (
    <div
      className={cx(
        'flex shrink-0 flex-col border-l border-line bg-panel',
        panel === 'agents' ? 'w-[380px]' : 'w-[258px]',
      )}
    >
      <div role="tablist" aria-label="Panneau de droite" className="flex h-9 shrink-0 items-end gap-1 px-2.5">
        <Tab panel="files" active={panel === 'files'} onClick={() => onPanel('files')}>
          Fichiers
        </Tab>
        <Tab panel="agents" active={panel === 'agents'} onClick={() => onPanel('agents')}>
          Agents ({agentCount})
          {runningCount > 0 && (
            <span
              role="img"
              aria-label={`${runningCount} en cours`}
              className="size-1.5 rounded-full bg-warn"
            />
          )}
        </Tab>
      </div>
      <div
        role="tabpanel"
        id={panelId('files')}
        aria-labelledby={tabId('files')}
        className={cx('min-h-0 flex-1 flex-col', panel === 'files' ? 'flex' : 'hidden')}
      >
        {files}
      </div>
      {panel === 'agents' && (
        <div
          role="tabpanel"
          id={panelId('agents')}
          aria-labelledby={tabId('agents')}
          className="flex min-h-0 flex-1 flex-col"
        >
          {agents}
        </div>
      )}
    </div>
  )
}

function Tab({
  panel,
  active,
  onClick,
  children,
}: {
  panel: RightPanel
  active: boolean
  onClick(): void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="tab"
      id={tabId(panel)}
      aria-selected={active}
      aria-controls={panelId(panel)}
      onClick={onClick}
      className={cx(
        'flex h-8 items-center gap-1.5 border-b-2 px-2 text-[12px] font-medium',
        active ? 'border-accent text-ink-strong' : 'border-transparent text-ink-muted hover:text-ink',
      )}
    >
      {children}
    </button>
  )
}
