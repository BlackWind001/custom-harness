// AI request/response contract shared by main, preload, and renderer.

import { isNonEmptyString, isRecord } from './validation'

export type AiSubmitRequest = {
  /** The submitted user input node that starts this generation turn. */
  sourceNodeId: string
  /** Pre-assigned id for the new `aiResponse` child node so the renderer can focus it on layout. */
  responseNodeId: string
}

export type AiSubmitResult = {
  responseNodeId: string
  /** Id of the follow-up `textInput` node spawned after completion, or null on error/abort. */
  followUpNodeId: string | null
  status: 'done' | 'error' | 'aborted'
}

// ---------------------------------------------------------------------------
// Runtime validation for IPC payloads
// ---------------------------------------------------------------------------

export function isAiSubmitRequest(v: unknown): v is AiSubmitRequest {
  return isRecord(v) && isNonEmptyString(v.sourceNodeId) && isNonEmptyString(v.responseNodeId)
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

export const AI_IPC_CHANNELS = {
  submit: 'ai:submit',
} as const

export type AiBridgeApi = {
  submit: (request: AiSubmitRequest) => Promise<AiSubmitResult>
}
