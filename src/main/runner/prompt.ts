/**
 * Ce qui part vers le CLI : le message utilisateur et son environnement. PUR.
 *
 * Vérifié en réel (CLI 2.1.333) :
 * - le `uuid` posé sur le `SDKUserMessage` est celui de l'entrée du JSONL : `pendingPrompt` se
 *   masque donc par ce `uuid` ;
 * - un `@chemin` dans le texte est développé par le CLI en mode SDK comme au terminal (pièce
 *   jointe `file` dans le JSONL, Claude répond sans outil Read) : les fichiers joints passent par là ;
 * - `@"chemin avec espaces"` est lu aussi (1er déc. 2026, 1 tour haiku : le modèle cite le contenu
 *   du fichier sans outil Read) : la forme entre guillemets de `mention` est la bonne ;
 * - une image part en bloc `image` base64 ; le JSONL garde l'image dans l'entrée du prompt.
 */
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ImageRef } from '@shared/model'
import {
  type Attachment,
  isMentionablePath,
  type SendRequest,
  UNMENTIONABLE_PATH_MESSAGE,
} from '@shared/runner'

export interface OutgoingPrompt {
  uuid: string
  message: SDKUserMessage
  /** Ce que la fenêtre montre tant que le JSONL ne contient pas le prompt. */
  pending: { uuid: string; text: string; images: ImageRef[] }
  attachments: number
}

/** Mention `@` d'un fichier ; entre guillemets si le chemin contient un blanc (syntaxe du CLI). */
export function mention(path: string): string {
  if (!isMentionablePath(path)) throw new Error(UNMENTIONABLE_PATH_MESSAGE)
  return /\s/.test(path) ? `@"${path}"` : `@${path}`
}

export function buildPrompt(
  request: Pick<SendRequest, 'text' | 'attachments' | 'steer'>,
  uuid: string,
): OutgoingPrompt {
  const files = request.attachments.filter(
    (a): a is Extract<Attachment, { kind: 'file' }> => a.kind === 'file',
  )
  const images = request.attachments.filter(
    (a): a is Extract<Attachment, { kind: 'image' }> => a.kind === 'image',
  )
  const text = [request.text.trim(), ...files.map((f) => mention(f.path))].filter(Boolean).join(' ')
  // Sans image, le texte seul (une chaîne, comme le terminal) ; sinon les images puis le texte.
  const content: SDKUserMessage['message']['content'] =
    images.length === 0
      ? text
      : [
          ...images.map((i) => ({
            type: 'image' as const,
            source: { type: 'base64' as const, media_type: i.mediaType, data: i.data },
          })),
          ...(text ? [{ type: 'text' as const, text }] : []),
        ]
  return {
    uuid,
    // `origin: human` : c'est bien l'utilisateur qui a tapé ce message (le SDK le demande aux hôtes).
    message: {
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      uuid: uuid as NonNullable<SDKUserMessage['uuid']>,
      origin: { kind: 'human' },
      // Steer : « next » = le CLI le glisse dans le tour en cours à la prochaine frontière d'outil, sans
      // rien interrompre. « now » arrête l'outil en cours (Bash « aborted »), ce qui n'est pas un steer.
      ...(request.steer ? { priority: 'next' as const } : {}),
    },
    pending: {
      uuid,
      text,
      images: images.map((i) => ({
        mediaType: i.mediaType,
        dataUrl: `data:${i.mediaType};base64,${i.data}`,
      })),
    },
    attachments: request.attachments.length,
  }
}

/**
 * Environnement du CLI : celui de l'app SANS les variables `CLAUDE*` héritées (une Wally lancée
 * depuis un terminal Claude Code hériterait de sa session : `CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`…),
 * sauf le jeton et le dossier de configuration, plus les événements d'état de session (LESSONS).
 */
export function runnerEnv(base: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(base)) {
    if (key.startsWith('CLAUDE') && key !== 'CLAUDE_CODE_OAUTH_TOKEN' && key !== 'CLAUDE_CONFIG_DIR') continue
    env[key] = value
  }
  env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS = '1'
  return env
}
