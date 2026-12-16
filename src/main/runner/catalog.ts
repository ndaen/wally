/**
 * Ce que propose la barre de prompt pour un dossier : modèles (avec leurs niveaux d'effort),
 * commandes `/` et réglages par défaut de l'utilisateur.
 *
 * Source : l'`initializationResult()` d'un run vivant du même dossier, sinon une « sonde ».
 * Mesuré en réel (CLI 2.1.333) : une `query()` sans prompt, `initializationResult()` puis `close()`
 * ne crée aucun JSONL (`persistSession: false`), n'appelle pas le modèle (aucun `result`), prend
 * ~0,45 s jusqu'à la réponse et ~1 s en tout ; son entrée de registre (session au hasard, sans JSONL)
 * disparaît avec elle. MAIS elle déclenche les hooks SessionStart de l'utilisateur (claude-mem…) et
 * lance ses serveurs MCP : la sonde coupe donc les hooks (`disableAllHooks` dans la couche « flag »)
 * et les MCP (`strictMcpConfig`). Les commandes des plugins et des skills restent ; seules les
 * commandes venues d'un serveur MCP manquent (elles arrivent avec le premier run du dossier).
 */
import type {
  filterEscalatingDefaultMode,
  resolveSettings,
  SDKUserMessage,
  SlashCommand,
} from '@anthropic-ai/claude-agent-sdk'
import type {
  CommandOption,
  ComposerCatalog,
  Effort,
  ModelOption,
  PermissionModeChoice,
} from '@shared/runner'
import type { QueryFn } from './run'

export interface CatalogSdk {
  query: QueryFn
  resolveSettings: typeof resolveSettings
  filterEscalatingDefaultMode: typeof filterEscalatingDefaultMode
}

/** Ce que la barre de prompt lit dans un `initializationResult()` (sonde ou run vivant). */
export interface InitInfo {
  models: {
    value: string
    displayName: string
    description: string
    supportedEffortLevels?: Effort[]
  }[]
  commands: SlashCommand[]
}

const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
const MODES: readonly PermissionModeChoice[] = ['default', 'acceptEdits', 'plan', 'auto']

export function toCatalog(
  cwd: string,
  init: InitInfo,
  defaults: ComposerCatalog['defaults'],
): ComposerCatalog {
  const models: ModelOption[] = init.models.map((m) => ({
    value: m.value,
    label: m.displayName,
    description: m.description,
    efforts: (m.supportedEffortLevels ?? []).filter((e) => EFFORTS.includes(e)),
  }))
  const commands: CommandOption[] = init.commands.map((c) => ({
    name: c.name,
    description: c.description,
    argumentHint: c.argumentHint,
    ...(c.aliases && c.aliases.length > 0 ? { aliases: c.aliases } : {}),
  }))
  return { cwd, models, commands, defaults }
}

/**
 * Sources de réglages d'un dossier : celles du projet (hooks, `apiKeyHelper`, MCP…) ne comptent que s'il est
 * approuvé. Le CLI exécute le `apiKeyHelper` d'un projet même sous `disableAllHooks` (revue B3).
 */
export const settingSources = (trusted: boolean): ('user' | 'project' | 'local')[] =>
  trusted ? ['user', 'project', 'local'] : ['user']

/**
 * Réglages en vigueur quand l'utilisateur n'a rien choisi, lus dans SES settings comme le ferait le
 * CLI (le mode d'un fichier versionné du projet n'est pas pris s'il élargit les droits).
 */
export async function readDefaults(
  sdk: CatalogSdk,
  cwd: string,
  trusted: boolean,
): Promise<ComposerCatalog['defaults']> {
  try {
    const resolved = await sdk.resolveSettings({ cwd, settingSources: settingSources(trusted) })
    const effective = sdk.filterEscalatingDefaultMode(resolved)
    const mode = effective.permissions?.defaultMode
    const effort = effective.effortLevel
    return {
      ...(effective.model ? { model: effective.model } : {}),
      ...(effort && EFFORTS.includes(effort) ? { effort } : {}),
      ...(mode && (MODES as readonly string[]).includes(mode) ? { mode: mode as PermissionModeChoice } : {}),
    }
  } catch {
    return {}
  }
}

export interface ProbeOptions {
  cwd: string
  cliPath?: string
  env: Record<string, string | undefined>
  trusted: boolean
  timeoutMs: number
}

/** Entrée ouverte mais vide jusqu'à `released` : aucun tour, aucun appel au modèle (sonde, question à côté). */
export function idlePrompt(released: Promise<void>): AsyncIterable<SDKUserMessage> {
  return {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        await released
        return { done: true, value: undefined }
      },
    }),
  }
}

/** La sonde : démarre le CLI dans `cwd` sans prompt, lit son initialisation, l'arrête (sans SIGKILL). */
export async function probeInit(query: QueryFn, options: ProbeOptions): Promise<InitInfo> {
  let release = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const prompt = idlePrompt(released)
  const q = query({
    prompt,
    options: {
      cwd: options.cwd,
      ...(options.cliPath ? { pathToClaudeCodeExecutable: options.cliPath } : {}),
      settingSources: settingSources(options.trusted),
      settings: { disableAllHooks: true },
      strictMcpConfig: true,
      persistSession: false,
      env: options.env,
    },
  })
  // Le flux doit être lu pour que les réponses de contrôle avancent ; il ne contient rien d'utile.
  const drain = (async () => {
    try {
      for await (const _ of q) {
        // rien
      }
    } catch {
      // arrêt de la sonde
    }
  })()
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      q.initializationResult(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('La sonde du catalogue ne répond pas.')), options.timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
    q.close()
    release()
    void drain
  }
}
