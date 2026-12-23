import type { AppNode, GraphState, NodeMode } from './graphStore'

/**
 * Id of the node that currently holds focus (in either `'focus'` or `'activate'`
 * mode) and therefore receives node-scoped shortcuts, or null.
 */
export const selectActiveNodeId = (s: GraphState): string | null => s.focusedNodeId

/** The currently focused node object, or null. */
export const selectActiveNode = (s: GraphState): AppNode | null => {
  const id = selectActiveNodeId(s)
  return id === null ? null : (s.nodes.find((n) => n.id === id) ?? null)
}

/** The node whose panel is open (the focused node, when in `'activate'` mode), or null. */
export const selectActivatedNode = (s: GraphState): AppNode | null =>
  s.nodeMode === 'activate' ? selectActiveNode(s) : null

/** Current interaction mode (`'focus' | 'activate'`) of the focused node, or null. */
export const selectNodeMode = (s: GraphState): NodeMode | null =>
  s.focusedNodeId === null ? null : s.nodeMode
