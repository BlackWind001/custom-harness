import { useGraphStore } from '../store/graphStore'
import type { AppNode } from '../store/graphStore'

/** Horizontal gap between a submitted node and the node created to its right. */
const NEW_NODE_GAP_X = 80
/** Fallback width when the source node hasn't been measured yet. */
const FALLBACK_NODE_WIDTH = 200

/**
 * Submit handler for a node. For now it creates a new empty text node to the
 * right of the submitted node, connects the two, and moves focus into it.
 */
export function submitNode(nodeId: string): void {
  const { nodes, addNode } = useGraphStore.getState()
  const source = nodes.find((n) => n.id === nodeId)
  if (!source) return

  const width = source.measured?.width ?? source.width ?? FALLBACK_NODE_WIDTH

  const newNode: AppNode = {
    id: crypto.randomUUID(),
    type: 'textInput',
    position: {
      x: source.position.x + width + NEW_NODE_GAP_X,
      y: source.position.y,
    },
    data: { value: '' },
  }

  addNode(newNode, { focus: true, connectFrom: source.id })
}
