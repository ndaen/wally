/**
 * La réponse de Claude en cours d'arrivée (`RunState.tail`), fil principal seulement. PUR : on lui
 * donne les messages du SDK, il tient les blocs et les jetons du tour.
 *
 * Ordre réel (CLI 2.1.333, `tests/fixtures/runner/`) pour un message API :
 *   stream `message_start` → par bloc : `content_block_start` (son `index`), deltas, puis le message
 *   `assistant` qui porte CE bloc complet, puis `content_block_stop` → `message_delta` (jetons
 *   définitifs) → `message_stop`.
 * Le CLI écrit aussi un bloc par ligne du JSONL : la fenêtre masque les blocs dont l'`index` est
 * sous `turn.writtenBlocks[messageId]`, et le main retire un message entier quand il est complet
 * et tout écrit (`prune`).
 */
import type { TurnBlock } from '@shared/model'
import type { LiveMessage } from '@shared/runner'

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : undefined
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

interface Building {
  messageId: string
  blocks: Map<number, TurnBlock>
  /** Nombre de blocs du message (index max + 1), vides compris. */
  total: number
  /** Blocs complets reçus en messages `assistant` (leur position suit l'ordre d'arrivée). */
  received: number
  complete: boolean
}

interface Tokens {
  /** Jetons définitifs (`message_delta`). */
  final?: number
  /** Caractères reçus en deltas, pour une estimation (≈ 4 caractères par jeton). */
  chars: number
}

export class LiveTail {
  private messages: Building[] = []
  private tokens = new Map<string, Tokens>()
  private current: string | null = null

  /** Nouveau tour : tout repart de zéro. */
  clear(): void {
    this.messages = []
    this.tokens.clear()
    this.current = null
  }

  private entry(messageId: string): Building {
    let m = this.messages.find((x) => x.messageId === messageId)
    if (!m) {
      m = { messageId, blocks: new Map(), total: 0, received: 0, complete: false }
      this.messages.push(m)
    }
    return m
  }

  private tokensOf(messageId: string): Tokens {
    let t = this.tokens.get(messageId)
    if (!t) {
      t = { chars: 0 }
      this.tokens.set(messageId, t)
    }
    return t
  }

  /**
   * Un `stream_event` du fil principal. Rend le type du bloc qui commence (`text`, `thinking`,
   * `tool_use`…) pour l'indicateur d'activité, `null` sinon.
   */
  onStreamEvent(event: unknown): { started?: string; toolName?: string } | null {
    const e = rec(event)
    if (!e) return null
    if (e.type === 'message_start') {
      const id = rec(e.message)?.id
      if (typeof id !== 'string') return null
      this.current = id
      this.entry(id)
      return null
    }
    const id = this.current
    if (!id) return null
    const m = this.entry(id)
    const index = num(e.index)
    switch (e.type) {
      case 'content_block_start': {
        const block = rec(e.content_block)
        if (index === undefined || !block) return null
        m.total = Math.max(m.total, index + 1)
        if (block.type === 'text') m.blocks.set(index, { type: 'text', text: String(block.text ?? '') })
        else if (block.type === 'thinking')
          m.blocks.set(index, { type: 'thinking', text: String(block.thinking ?? '') })
        const started = typeof block.type === 'string' ? block.type : undefined
        const toolName = typeof block.name === 'string' ? block.name : undefined
        return { ...(started ? { started } : {}), ...(toolName ? { toolName } : {}) }
      }
      case 'content_block_delta': {
        const delta = rec(e.delta)
        if (index === undefined || !delta) return null
        const piece =
          delta.type === 'text_delta'
            ? delta.text
            : delta.type === 'thinking_delta'
              ? delta.thinking
              : delta.type === 'input_json_delta'
                ? delta.partial_json
                : undefined
        if (typeof piece !== 'string') return null
        this.tokensOf(id).chars += piece.length
        const block = m.blocks.get(index)
        if (block && (block.type === 'text' || block.type === 'thinking')) block.text += piece
        return null
      }
      case 'message_delta': {
        const out = num(rec(e.usage)?.output_tokens)
        if (out !== undefined) this.tokensOf(id).final = out
        return null
      }
      case 'message_stop':
        m.complete = true
        this.current = null
        return null
      default:
        return null
    }
  }

  /** Un message `assistant` du fil principal : ses blocs complets remplacent le texte partiel. */
  onAssistant(message: unknown): void {
    const msg = rec(message)
    const id = msg?.id
    if (typeof id !== 'string' || !Array.isArray(msg?.content)) return
    // Réponse fabriquée par le CLI (erreur d'API) : jamais écrite comme un tour, elle n'a rien à faire ici.
    if (msg.model === '<synthetic>') return
    const m = this.entry(id)
    for (const raw of msg.content) {
      const b = rec(raw)
      const index = m.received++
      m.total = Math.max(m.total, m.received)
      if (!b) continue
      if (b.type === 'text' && typeof b.text === 'string') m.blocks.set(index, { type: 'text', text: b.text })
      else if (b.type === 'thinking' && typeof b.thinking === 'string')
        m.blocks.set(index, { type: 'thinking', text: b.thinking })
      else if (b.type === 'tool_use' && typeof b.id === 'string')
        m.blocks.set(index, {
          type: 'tool',
          call: { id: b.id, name: typeof b.name === 'string' ? b.name : 'outil', input: rec(b.input) ?? {} },
        })
    }
  }

  /** Jetons produits pendant le tour : définitifs quand connus, sinon estimés. */
  outputTokens(): number {
    let total = 0
    for (const t of this.tokens.values()) total += t.final ?? Math.ceil(t.chars / 4)
    return total
  }

  /**
   * Retire les messages complets dont tous les blocs sont écrits dans le JSONL (`written` = somme
   * des `turn.writtenBlocks` de la conversation relue). Vrai si quelque chose a changé.
   */
  prune(written: Readonly<Record<string, number>>): boolean {
    const before = this.messages.length
    this.messages = this.messages.filter((m) => !(m.complete && (written[m.messageId] ?? 0) >= m.total))
    return this.messages.length !== before
  }

  /** Les messages à montrer, blocs vides écartés (un raisonnement vide n'a rien à afficher). */
  snapshot(): LiveMessage[] {
    return this.messages
      .map((m) => ({
        messageId: m.messageId,
        complete: m.complete,
        blocks: [...m.blocks]
          .sort(([a], [b]) => a - b)
          .filter(([, block]) => block.type === 'tool' || block.text.trim() !== '')
          .map(([index, block]) => ({
            index,
            block: block.type === 'tool' ? { type: 'tool' as const, call: { ...block.call } } : { ...block },
          })),
      }))
      .filter((m) => m.blocks.length > 0)
  }
}
