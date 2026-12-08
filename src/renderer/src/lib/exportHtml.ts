import type { AgentNode, Conversation, ToolCall, TranscriptItem } from '@shared/model'
import { firstLine, plural } from '../chat/lib/format'
import { toolDisplayName, toolTarget } from '../chat/lib/tools'
import { statusLabel } from './exportMarkdown'

/**
 * Export d'une conversation en page HTML autonome (CSS en ligne, thème clair/sombre suivant le
 * système, aucun script). Mêmes blocs que le Markdown, plus les pensées et les sous-agents, repliés.
 * Tout contenu est échappé. Pur : prend le modèle `Conversation`, rend du texte.
 */

const DATE = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' })

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c)

/** Texte de Claude : blocs ``` en <pre>, le reste en paragraphes qui gardent leurs retours à la ligne. */
function richText(text: string): string {
  const out: string[] = []
  const fence = /^(`{3,})[^\n]*\n([\s\S]*?)(?:\n\1`*[ \t]*(?:\n|$)|(?![\s\S]))/gm
  let last = 0
  for (const m of text.matchAll(fence)) {
    out.push(...paragraphs(text.slice(last, m.index)))
    out.push(`<pre><code>${esc(m[2] ?? '')}</code></pre>`)
    last = (m.index ?? 0) + m[0].length
  }
  out.push(...paragraphs(text.slice(last)))
  return out.join('\n')
}

function paragraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p)}</p>`)
}

function toolHtml(
  block: { call: ToolCall },
  cwd: string,
  agents: Record<string, AgentNode>,
  depth: number,
): string {
  const { call } = block
  const target = toolTarget(call, cwd)
  const detail = target
    ? ` ${target.mono ? `<code>${esc(target.text)}</code>` : esc(firstLine(target.text))}`
    : ''
  const line = `<strong>${esc(toolDisplayName(call.name))}</strong>${detail} <span class="muted">— ${esc(statusLabel(call, agents).toLowerCase())}</span>`
  const agent = agents[call.id]
  if (!agent || depth > 8) return `<li>${line}</li>`
  const inner = [
    agent.description ? `<p class="muted">${esc(agent.description)}</p>` : '',
    ...agent.items.map((i) => itemHtml(i, cwd, agents, depth + 1)),
    agent.report ? `<h4>Rapport</h4>${richText(agent.report)}` : '',
  ].join('\n')
  return `<li><details><summary>${line}</summary><div class="nested">${inner}</div></details></li>`
}

function itemHtml(item: TranscriptItem, cwd: string, agents: Record<string, AgentNode>, depth = 0): string {
  switch (item.kind) {
    case 'prompt': {
      const images = item.images.length
        ? `<p class="muted"><em>${esc(plural(item.images.length, 'image jointe', 'images jointes'))}</em></p>`
        : ''
      return `<section class="msg user"><h2>Vous</h2>${richText(item.text)}${images}</section>`
    }
    case 'turn': {
      const parts: string[] = []
      let tools: string[] = []
      const flush = () => {
        if (tools.length) parts.push(`<ul class="tools">${tools.join('')}</ul>`)
        tools = []
      }
      for (const block of item.blocks) {
        if (block.type === 'text' && block.text.trim()) {
          flush()
          parts.push(richText(block.text))
        } else if (block.type === 'thinking' && block.text.trim()) {
          flush()
          parts.push(
            `<details class="thinking"><summary>Réflexion</summary>${richText(block.text)}</details>`,
          )
        } else if (block.type === 'tool') tools.push(toolHtml(block, cwd, agents, depth))
      }
      flush()
      return parts.length ? `<section class="msg claude"><h2>Claude</h2>${parts.join('\n')}</section>` : ''
    }
    case 'compaction':
      return `<blockquote><strong>Conversation compactée.</strong> ${esc(firstLine(item.summary))}</blockquote>`
    case 'command': {
      const line = `<code>${esc(`${item.name}${item.args ? ` ${item.args}` : ''}`)}</code>`
      const output = item.output?.trim() ? `<pre><code>${esc(item.output.trim())}</code></pre>` : ''
      return `<div class="cmd"><strong>Commande</strong> ${line}${output}</div>`
    }
    case 'notice':
      return `<p class="muted"><em>${esc(item.text.trim())}</em></p>`
  }
}

const CSS = `
:root{color-scheme:light dark;--bg:#fff;--fg:#1c1c1e;--muted:#6e6e73;--card:#f5f5f7;--user:#e8f0fe;--line:#d9d9de}
@media(prefers-color-scheme:dark){:root{--bg:#1c1c1e;--fg:#f2f2f7;--muted:#98989f;--card:#2c2c2e;--user:#1f2d44;--line:#3a3a3c}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:46rem;margin:0 auto;padding:2rem 1rem 4rem}
h1{font-size:1.5rem;margin:0 0 .25rem}h2{font-size:.8rem;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);margin:0 0 .5rem}
h4{margin:.75rem 0 .25rem}
.meta,.muted{color:var(--muted)}.meta{margin:0 0 2rem;font-size:.85rem}
.msg{border-radius:12px;padding:.9rem 1.1rem;margin:1rem 0;background:var(--card)}.msg.user{background:var(--user)}
p{margin:.4rem 0;white-space:pre-wrap;overflow-wrap:anywhere}
pre{background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:.7rem;overflow-x:auto;font-size:.82rem}
code{font:.85em ui-monospace,SFMono-Regular,Menlo,monospace}
ul.tools{list-style:none;padding:0;margin:.5rem 0}ul.tools li{margin:.2rem 0}
details>summary{cursor:pointer}.nested{border-left:2px solid var(--line);margin:.4rem 0 .4rem .3rem;padding-left:.8rem}
blockquote{margin:1rem 0;padding:.5rem 1rem;border-left:3px solid var(--line);color:var(--muted)}
.cmd{margin:1rem 0}
`

/** La conversation au complet, en page HTML autonome, titrée et datée. */
export function conversationHtml(
  conversation: Conversation,
  options: { title: string; now?: number },
): string {
  const title = options.title.replace(/\s+/g, ' ').trim() || 'Conversation'
  const meta = `Exportée de Wally le ${DATE.format(options.now ?? Date.now())} · ${conversation.cwd}`
  const body = conversation.items
    .map((item) => itemHtml(item, conversation.cwd, conversation.agents))
    .filter(Boolean)
  if (conversation.startsAtCompaction)
    body.unshift('<p class="muted"><em>L’historique commence à une compaction.</em></p>')
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<p class="meta">${esc(meta)}</p>
${body.join('\n')}
</main>
</body>
</html>
`
}
