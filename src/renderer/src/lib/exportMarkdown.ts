import type { AgentNode, Conversation, ToolCall, TranscriptItem } from '@shared/model'
import { firstLine, plural } from '../chat/lib/format'
import { stateLabel, toolDisplayName, toolState, toolTarget } from '../chat/lib/tools'
import { agentDisplay } from '../chat/tools/agentParts'

/**
 * Export d'une conversation en Markdown : messages, blocs de code (tels qu'écrits par Claude),
 * une ligne par appel d'outil. Ni pensées internes, ni résultats d'outils, ni images.
 * Pur : prend le modèle `Conversation` du chat, rend du texte.
 */

const DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' })

/** `` `texte` `` avec assez de backticks (et des espaces de garde) pour contenir ceux du texte. */
function inlineCode(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const fence = '`'.repeat(longest + 1)
  return longest ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`
}

/** Texte libre (titre) rendu inerte : aucun lien, balise, emphase ni titre de plus. */
const escapeInline = (text: string): string => text.replace(/[\\`*_{}[\]()<>#+!|~]/g, '\\$&')

/** Bloc de code dont la clôture est plus longue que toute suite de backticks du contenu. */
function codeBlock(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}\n${text}\n${fence}`
}

/** Fin d'un Bash de fond, lue dans sa notification (le « lancé » du résultat ne dit rien de sa fin). */
const COMPLETION_LABELS = { completed: 'Terminé', failed: 'Échec', stopped: 'Arrêté' } as const

/** Même statut que dans le chat : celui de l'agent ou de la tâche de fond, pas le « lancé » du résultat. */
export function statusLabel(call: ToolCall, agents: Record<string, AgentNode>): string {
  if (call.name === 'Agent' || call.name === 'Task') return agentDisplay(call, agents[call.id]).label
  if (call.name === 'Bash' && call.input.run_in_background === true && call.completion)
    return COMPLETION_LABELS[call.completion.status]
  return stateLabel(call.name, toolState(call))
}

function toolLine(call: ToolCall, cwd: string, agents: Record<string, AgentNode>): string {
  const target = toolTarget(call, cwd)
  const name = toolDisplayName(call.name)
  const detail = target ? ` ${target.mono ? inlineCode(target.text) : firstLine(target.text)}` : ''
  return `- **${name}**${detail} — ${statusLabel(call, agents).toLowerCase()}`
}

function itemMarkdown(item: TranscriptItem, cwd: string, agents: Record<string, AgentNode>): string | null {
  switch (item.kind) {
    case 'prompt': {
      const images = item.images.length
        ? `\n\n*${plural(item.images.length, 'image jointe', 'images jointes')}*`
        : ''
      return `## Vous\n\n${item.text.trim()}${images}`
    }
    case 'turn': {
      const parts: string[] = []
      let tools: string[] = []
      const flush = () => {
        if (tools.length) parts.push(tools.join('\n'))
        tools = []
      }
      for (const block of item.blocks) {
        if (block.type === 'text' && block.text.trim()) {
          flush()
          parts.push(block.text.trim())
        } else if (block.type === 'tool') tools.push(toolLine(block.call, cwd, agents))
      }
      flush()
      return parts.length ? `## Claude\n\n${parts.join('\n\n')}` : null
    }
    case 'compaction':
      return `> **Conversation compactée.** ${firstLine(item.summary)}`
    case 'command': {
      const line = inlineCode(`${item.name}${item.args ? ` ${item.args}` : ''}`)
      return item.output?.trim()
        ? `**Commande** ${line}\n\n${codeBlock(item.output.trim())}`
        : `**Commande** ${line}`
    }
    case 'notice':
      return `*${item.text.trim()}*`
  }
}

/** La conversation au complet, en Markdown, titrée et datée. */
export function conversationMarkdown(
  conversation: Conversation,
  options: { title: string; now?: number },
): string {
  const head = [
    `# ${escapeInline(options.title.replace(/\s+/g, ' ').trim()) || 'Conversation'}`,
    `*Exportée de Wally le ${DATE.format(options.now ?? Date.now())} · ${inlineCode(conversation.cwd.replace(/\s+/g, ' '))}*`,
  ]
  if (conversation.startsAtCompaction) head.push('*L’historique commence à une compaction.*')
  const body = conversation.items.flatMap(
    (item) => itemMarkdown(item, conversation.cwd, conversation.agents) ?? [],
  )
  return `${[...head, ...body].join('\n\n')}\n`
}

/** Nom de fichier proposé : `<8 premiers caractères de l'id>-<dossier>.<ext>`, le dossier sans caractère gênant. */
export function exportFileName(sessionId: string, cwd: string, ext: 'md' | 'html' | 'json' = 'md'): string {
  const folder = (cwd.split('/').filter(Boolean).at(-1) ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|-+$/g, '')
  return `${sessionId.slice(0, 8)}${folder ? `-${folder}` : ''}.${ext}`
}
