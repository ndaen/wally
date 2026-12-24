import { useState } from 'react'
import type { DiagnosticControls, SetupIssue } from '../state/diagnostic'

/** Commandes officielles d'Anthropic (code.claude.com/docs/en/setup et /authentication). */
const GUIDE: Record<SetupIssue, { text: string; command: string; docs: string }> = {
  missing: {
    text: 'Claude Code est introuvable sur ce Mac. Pour l’installer, lance dans un terminal :',
    command: 'curl -fsSL https://claude.ai/install.sh | bash',
    docs: 'https://code.claude.com/docs/en/setup',
  },
  disconnected: {
    text: 'Claude Code n’est pas connecté à ton compte. Pour te connecter, lance dans un terminal :',
    command: 'claude auth login',
    docs: 'https://code.claude.com/docs/en/authentication',
  },
}

const button = 'shrink-0 rounded-md px-2 py-0.5 text-[11.5px] disabled:opacity-40'

/**
 * Ce qui manque pour parler à Claude, et comment le régler dans un terminal : Wally ne connecte
 * personne elle-même. Non bloquante : les sessions restent lisibles.
 */
export function ClaudeSetupBanner({ issue, checking, recheck }: DiagnosticControls) {
  const [copied, setCopied] = useState<SetupIssue | null>(null)
  const [hidden, setHidden] = useState<SetupIssue | null>(null)
  if (!issue || hidden === issue) return null
  const { text, command, docs } = GUIDE[issue]
  return (
    <div
      data-testid="setup-banner"
      role="status"
      className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1.5 border-b border-accent-line bg-accent-bg px-3 py-1.5 text-[12px] text-ink"
    >
      <span>{text}</span>
      <code className="rounded-md border border-line-strong bg-control px-2 py-0.5 font-mono text-[11.5px] text-ink-strong select-all">
        {command}
      </code>
      <button
        type="button"
        onClick={() => {
          navigator.clipboard.writeText(command).then(
            () => setCopied(issue),
            () => {},
          )
        }}
        className={`${button} border border-line-strong hover:bg-hover`}
      >
        {copied === issue ? 'Commande copiée' : 'Copier la commande'}
      </button>
      <button
        type="button"
        disabled={checking}
        onClick={recheck}
        className={`${button} bg-accent-strong text-ink-strong hover:bg-accent`}
      >
        Vérifier à nouveau
      </button>
      <a
        href={docs}
        target="_blank"
        rel="noreferrer"
        className={`${button} text-ink-muted hover:bg-hover hover:text-ink`}
      >
        Aide
      </a>
      <button
        type="button"
        onClick={() => setHidden(issue)}
        className={`${button} text-ink-muted hover:bg-hover hover:text-ink`}
      >
        Masquer
      </button>
    </div>
  )
}
