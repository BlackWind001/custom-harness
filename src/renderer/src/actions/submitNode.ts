import type { AiBridgeApi, AiSubmitResult } from '../../../shared/ai'
import { useGraphStore } from '../store/graphStore'

function getAiBridge(): AiBridgeApi {
  const bridge = (window as Partial<Window>).api?.ai
  if (!bridge) {
    throw new Error('window.api.ai is missing. Is the preload script loaded?')
  }
  return bridge
}

function activateFollowUpIfStillFocused(result: AiSubmitResult): void {
  if (result.status !== 'done' || !result.followUpNodeId) return
  // const { focusedNodeId, requestActivate } = useGraphStore.getState()
  // if (focusedNodeId === result.responseNodeId || focusedNodeId === null) {
  //   requestActivate(result.followUpNodeId, { pan: true })
  // }
}

/**
 * Submits a user input node: asks the main process to stream an AI response into
 * a new `aiResponse` child node, and activates the spawned follow-up `textInput`
 * node once streaming finishes (unless the user moved focus elsewhere in the meantime).
 */
export function submitNode(nodeId: string): void {
  const responseNodeId = crypto.randomUUID()
  const { expectNodeMode, forgetNodeMode } = useGraphStore.getState()
  expectNodeMode(responseNodeId, 'focus')

  getAiBridge()
    .submit({ sourceNodeId: nodeId, responseNodeId })
    .then(activateFollowUpIfStillFocused, (err: unknown) => {
      console.error('[submitNode] AI request failed', err)
    })
    .finally(() => forgetNodeMode(responseNodeId))
}
