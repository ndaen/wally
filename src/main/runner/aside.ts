/**
 * Questions à côté (/btw) : `Query.askSideQuestion` (spike Q1, `spikes/btw/RESULTAT.md`).
 * La question et la réponse ne sont jamais écrites dans la conversation. Run vivant : on pose la question
 * dessus, même pendant un tour (réponse en parallèle). Sinon : une `Query` éphémère sur `resume`
 * (`persistSession:false`, hooks et MCP coupés comme la sonde), fermée aussitôt — le JSONL reste intact.
 * La méthode est absente de `sdk.d.ts` : on la type à la main. La réponse arrive d'un bloc.
 */
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AsideAnswer } from '@shared/runner'
import { idlePrompt, settingSources } from './catalog'
import type { QueryFn } from './run'

/** Ce que `Query` offre en plus de `sdk.d.ts` (SDK 0.3.332). */
export interface SideQuestionQuery {
  askSideQuestion?: (
    question: string,
    options?: { signal?: AbortSignal },
  ) => Promise<{ response?: string | null } | null | undefined>
  initializationResult(): Promise<unknown>
  close(): void
}

/** Plafond d'une question (un message de chat, pas un document). */
export const MAX_ASIDE_QUESTION = 8_000

async function ask(query: SideQuestionQuery, question: string, signal: AbortSignal): Promise<AsideAnswer> {
  if (typeof query.askSideQuestion !== 'function')
    throw new Error('Cette version de Claude ne sait pas répondre aux questions à côté.')
  try {
    const answer = await query.askSideQuestion(question, { signal })
    const text = answer?.response
    return { text: typeof text === 'string' && text.trim() ? text : null }
  } catch (e) {
    // Annulée par l'utilisateur (panneau fermé) ou run fermé pendant l'attente : rien à montrer.
    if (signal.aborted) return { text: null }
    if (e instanceof Error && /closed before response/i.test(e.message))
      throw new Error('La session s’est arrêtée avant la réponse.')
    throw e
  }
}

/** Question sur un run vivant (au repos ou en plein tour). */
export const askOnRun = (run: { query: unknown }, question: string, signal: AbortSignal) =>
  ask(run.query as SideQuestionQuery, question, signal)

export interface EphemeralOptions {
  sessionId: string
  cwd: string
  cliPath?: string
  env: Record<string, string | undefined>
  trusted: boolean
}

/** Sans run vivant : un CLI jetable qui reprend la session, répond, puis s'arrête (sans SIGKILL). */
export async function askEphemeral(
  query: QueryFn,
  options: EphemeralOptions,
  question: string,
  signal: AbortSignal,
): Promise<AsideAnswer> {
  // Annulée avant le départ (panneau fermé, app qui quitte) : aucun CLI à lancer.
  if (signal.aborted) return { text: null }
  let release = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const prompt: AsyncIterable<SDKUserMessage> = idlePrompt(released)
  const q = query({
    prompt,
    options: {
      cwd: options.cwd,
      resume: options.sessionId,
      ...(options.cliPath ? { pathToClaudeCodeExecutable: options.cliPath } : {}),
      settingSources: settingSources(options.trusted),
      settings: { disableAllHooks: true },
      strictMcpConfig: true,
      persistSession: false,
      env: options.env,
    },
  }) as unknown as SideQuestionQuery
  // Un seul consommateur du flux, jamais de `break` (il fermerait la Query : LESSONS).
  const drain = (async () => {
    try {
      for await (const _ of q as unknown as AsyncIterable<unknown>) {
        // rien : seules les réponses de contrôle comptent
      }
    } catch {
      // arrêt
    }
  })()
  const onAbort = () => q.close()
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    await q.initializationResult()
    return await ask(q, question, signal)
  } catch (e) {
    if (signal.aborted) return { text: null }
    throw e
  } finally {
    signal.removeEventListener('abort', onAbort)
    q.close()
    release()
    void drain
  }
}
