import type { Plugin } from 'prettier'
import type { PrettierParser } from './format'

/**
 * Worker de Prettier (bouton « Formater ») : le formatage tourne hors du fil de l'interface, qui ne
 * se fige jamais. Prettier et ses greffons ne sont chargés qu'au premier fichier à reformater.
 */

export interface PrettierRequest {
  id: number
  text: string
  parser: PrettierParser
}

export type PrettierResponse =
  | { id: number; ok: true; text: string }
  | { id: number; ok: false; message: string; line?: number; column?: number }

type Loaded = Promise<Plugin[]>

const babel: () => Loaded = () =>
  Promise.all([import('prettier/plugins/babel'), import('prettier/plugins/estree')])
const PLUGINS: Record<PrettierParser, () => Loaded> = {
  babel,
  json: babel,
  json5: babel,
  jsonc: babel,
  typescript: () => Promise.all([import('prettier/plugins/typescript'), import('prettier/plugins/estree')]),
  css: () => Promise.all([import('prettier/plugins/postcss')]),
  scss: () => Promise.all([import('prettier/plugins/postcss')]),
  less: () => Promise.all([import('prettier/plugins/postcss')]),
  // Le HTML embarque des scripts et des styles : leurs greffons servent aussi.
  html: () =>
    Promise.all([
      import('prettier/plugins/html'),
      import('prettier/plugins/postcss'),
      import('prettier/plugins/babel'),
      import('prettier/plugins/estree'),
    ]),
  yaml: () => Promise.all([import('prettier/plugins/yaml')]),
  graphql: () => Promise.all([import('prettier/plugins/graphql')]),
}

/** La portée du worker (le `lib` DOM de TypeScript ne décrit que la fenêtre). */
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PrettierRequest>) => void) | null
  postMessage(message: PrettierResponse): void
}

scope.onmessage = async ({ data: { id, text, parser } }) => {
  try {
    const [{ format }, plugins] = await Promise.all([import('prettier/standalone'), PLUGINS[parser]()])
    scope.postMessage({ id, ok: true, text: await format(text, { parser, plugins }) })
  } catch (error) {
    const loc = (error as { loc?: { start?: { line?: number; column?: number } } }).loc?.start
    scope.postMessage({
      id,
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      ...(loc?.line ? { line: loc.line } : {}),
      ...(loc?.column ? { column: loc.column } : {}),
    })
  }
}
