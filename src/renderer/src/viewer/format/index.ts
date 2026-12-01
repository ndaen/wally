import {
  type FormatResult,
  formatJson,
  formatJsonl,
  formatPlan,
  PRETTIER_LIMIT,
  type PrettierParser,
  prettierErrorMessage,
  tooLargeToFormat,
} from './format'
import type { PrettierRequest, PrettierResponse } from './prettier.worker'

/**
 * Reformatage pour l'affichage : JSON natif sur place, le reste par Prettier dans un worker, créé au
 * premier besoin. Un formatage trop long arrête le worker (un nouveau naîtra à la demande suivante).
 */

export { type FormatResult, formatPlan, hasLongLine, tooLargeToFormat } from './format'

const TIMEOUT_MS = 10_000

let worker: Worker | null = null
let sequence = 0
const pending = new Map<number, (response: PrettierResponse | { ok: false; internal: string }) => void>()

function stopWorker(reason: string): void {
  worker?.terminate()
  worker = null
  for (const settle of pending.values()) settle({ ok: false, internal: reason })
  pending.clear()
}

function getWorker(): Worker {
  if (worker) return worker
  const created = new Worker(new URL('./prettier.worker.ts', import.meta.url), { type: 'module' })
  created.onmessage = (event: MessageEvent<PrettierResponse>) => {
    const settle = pending.get(event.data.id)
    pending.delete(event.data.id)
    settle?.(event.data)
  }
  created.onerror = (event) => {
    event.preventDefault()
    stopWorker("le formateur n'a pas pu démarrer")
  }
  worker = created
  return created
}

function runPrettier(text: string, parser: PrettierParser): Promise<FormatResult> {
  return new Promise((resolve) => {
    const id = ++sequence
    const timer = setTimeout(() => stopWorker(`délai dépassé (${TIMEOUT_MS / 1000} s)`), TIMEOUT_MS)
    pending.set(id, (response) => {
      clearTimeout(timer)
      if (response.ok) {
        resolve({ ok: true, text: response.text })
        return
      }
      const error = 'internal' in response ? response.internal : prettierErrorMessage(response)
      resolve({ ok: false, error })
    })
    const request: PrettierRequest = { id, text, parser }
    getWorker().postMessage(request)
  })
}

/** Le texte reformaté pour l'affichage, ou la raison de l'échec (en français, sans préfixe). */
export async function formatForDisplay(path: string, text: string): Promise<FormatResult> {
  const plan = formatPlan(path)
  if (!plan) return { ok: false, error: "ce type de fichier n'est pas géré" }
  const tooLarge = tooLargeToFormat(plan, text)
  if (tooLarge) return { ok: false, error: tooLarge }
  if (plan.engine === 'jsonl') return { ok: true, text: formatJsonl(text) }
  if (plan.engine === 'json') {
    const result = formatJson(text)
    if (result.ok || text.length > PRETTIER_LIMIT) return result
    // JSON à commentaires ou à virgules finales (tsconfig, réglages d'éditeur) : Prettier le lit.
    const relaxed = await runPrettier(text, plan.fallbackParser)
    return relaxed.ok ? relaxed : result
  }
  return runPrettier(text, plan.parser)
}
