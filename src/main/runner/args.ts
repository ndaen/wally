/**
 * Arguments des méthodes « Piloter Claude » venus de la fenêtre : jamais dignes de confiance, on
 * vérifie chaque champ (types, UUID, chemins absolus) et on ne garde que les champs connus.
 */
import {
  type AsideRequest,
  type Attachment,
  type BranchRequest,
  type Effort,
  type ImageMediaType,
  isMentionablePath,
  type PermissionModeChoice,
  type RequestAnswer,
  type RunSettings,
  type SendRequest,
  UNMENTIONABLE_PATH_MESSAGE,
} from '@shared/runner'
import { absolutePathArg } from '../files/paths'
import { isSessionId } from '../sessions/paths'

const MODES: readonly string[] = ['default', 'acceptEdits', 'plan', 'auto'] satisfies PermissionModeChoice[]
const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max'] satisfies Effort[]
const IMAGE_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
] satisfies ImageMediaType[]
/** Un prompt très long reste possible ; au-delà, c'est une erreur de la fenêtre. */
const MAX_TEXT = 1_000_000
/** Limite de l'API pour une image (5 Mo), en base64. */
const MAX_IMAGE_BASE64 = Math.ceil((5 * 1024 * 1024 * 4) / 3)
const MAX_ATTACHMENTS = 20

type Rec = Record<string, unknown>

function record(value: unknown, what: string): Rec {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${what} invalide.`)
  return value as Rec
}

function text(value: unknown, what: string, max = MAX_TEXT): string {
  if (typeof value !== 'string' || value.length > max) throw new Error(`${what} invalide.`)
  return value
}

export function runSettingsArg(value: unknown): RunSettings {
  const o = record(value, 'Réglages')
  const settings: RunSettings = {}
  if (o.model !== undefined) settings.model = text(o.model, 'Modèle', 200)
  if (o.effort !== undefined) {
    if (typeof o.effort !== 'string' || !EFFORTS.includes(o.effort)) throw new Error('Effort invalide.')
    settings.effort = o.effort as Effort
  }
  if (o.mode !== undefined) {
    if (typeof o.mode !== 'string' || !MODES.includes(o.mode)) throw new Error('Mode invalide.')
    settings.mode = o.mode as PermissionModeChoice
  }
  return settings
}

function attachmentArg(value: unknown): Attachment {
  const o = record(value, 'Pièce jointe')
  if (o.kind === 'file') {
    const path = absolutePathArg(o.path)
    if (!isMentionablePath(path)) throw new Error(UNMENTIONABLE_PATH_MESSAGE)
    return { kind: 'file', path }
  }
  if (o.kind === 'image') {
    if (typeof o.mediaType !== 'string' || !IMAGE_TYPES.includes(o.mediaType))
      throw new Error('Type d’image non pris en charge.')
    const data = text(o.data, 'Image', MAX_IMAGE_BASE64)
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data))
      throw new Error('Image invalide (base64 attendu, sans préfixe data:).')
    return {
      kind: 'image',
      name: text(o.name, 'Nom d’image', 1000),
      mediaType: o.mediaType as ImageMediaType,
      data,
    }
  }
  throw new Error('Pièce jointe invalide.')
}

export function asideRequestArg(value: unknown): AsideRequest {
  const o = record(value, 'Question')
  if (!isSessionId(o.sessionId)) throw new Error('Identifiant de session invalide.')
  if (typeof o.askId !== 'string' || o.askId.length === 0 || o.askId.length > 200)
    throw new Error('Identifiant invalide.')
  return { askId: o.askId, sessionId: o.sessionId, question: text(o.question, 'Question') }
}

export function sendRequestArg(value: unknown): SendRequest {
  const o = record(value, 'Envoi')
  if (!isSessionId(o.sessionId)) throw new Error('Identifiant de session invalide.')
  if (!Array.isArray(o.attachments) || o.attachments.length > MAX_ATTACHMENTS)
    throw new Error('Pièces jointes invalides.')
  const request: SendRequest = {
    sessionId: o.sessionId,
    text: text(o.text, 'Message'),
    attachments: o.attachments.map(attachmentArg),
    settings: runSettingsArg(o.settings ?? {}),
  }
  if (o.newSession !== undefined) {
    if (typeof o.newSession !== 'boolean') throw new Error('Envoi invalide.')
    request.newSession = o.newSession
  }
  if (o.steer !== undefined) {
    if (typeof o.steer !== 'boolean') throw new Error('Envoi invalide.')
    request.steer = o.steer
  }
  if (o.shell !== undefined) {
    if (typeof o.shell !== 'boolean') throw new Error('Envoi invalide.')
    request.shell = o.shell
  }
  if (o.cwd !== undefined) request.cwd = absolutePathArg(o.cwd)
  return request
}

export function branchRequestArg(value: unknown): BranchRequest {
  const o = record(value, 'Branche')
  if (!isSessionId(o.sessionId)) throw new Error('Identifiant de session invalide.')
  // L'uuid d'une entrée du JSONL a la forme d'un identifiant de session. `null` (tout garder) est explicite.
  if (o.atUuid !== null && !isSessionId(o.atUuid)) throw new Error('Identifiant de message invalide.')
  if (!Array.isArray(o.attachments) || o.attachments.length > MAX_ATTACHMENTS)
    throw new Error('Pièces jointes invalides.')
  return {
    sessionId: o.sessionId,
    atUuid: o.atUuid,
    text: text(o.text, 'Message'),
    attachments: o.attachments.map(attachmentArg),
    settings: runSettingsArg(o.settings ?? {}),
  }
}

export function requestAnswerArg(value: unknown): RequestAnswer {
  const o = record(value, 'Réponse')
  switch (o.kind) {
    case 'permission': {
      if (o.decision !== 'allow' && o.decision !== 'allow-always' && o.decision !== 'deny')
        throw new Error('Réponse invalide.')
      return o.message === undefined
        ? { kind: 'permission', decision: o.decision }
        : { kind: 'permission', decision: o.decision, message: text(o.message, 'Consigne', 100_000) }
    }
    case 'question': {
      if (o.cancelled === true) return { kind: 'question', cancelled: true }
      const raw = record(o.answers, 'Réponses')
      const answers: Record<string, string> = {}
      for (const [question, answer] of Object.entries(raw))
        answers[question] = text(answer, 'Réponse', 100_000)
      return { kind: 'question', answers }
    }
    case 'plan': {
      if (o.decision !== 'approve-edits' && o.decision !== 'approve' && o.decision !== 'keep-planning')
        throw new Error('Réponse invalide.')
      return o.feedback === undefined
        ? { kind: 'plan', decision: o.decision }
        : { kind: 'plan', decision: o.decision, feedback: text(o.feedback, 'Consigne', 100_000) }
    }
    default:
      throw new Error('Réponse invalide.')
  }
}
