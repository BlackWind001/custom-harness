import type { AppNode, GraphState } from './graphStore'

/**
 * Id of the node the app currently treats as "active", or null.
 * Single source of truth for active-node semantics; currently mirrors focus.
 */
export const selectActiveNodeId = (s: GraphState): string | null => s.focusedNodeId

/** The active node object, or null. */
export const selectActiveNode = (s: GraphState): AppNode | null => {
  const id = selectActiveNodeId(s)
  return id === null ? null : (s.nodes.find((n) => n.id === id) ?? null)
}
