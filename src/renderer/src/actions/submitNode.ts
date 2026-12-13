import { useGraphStore } from '../store/graphStore'

/**
 * Submit handler for a node. For now it creates a new empty text node as a
 * child of the submitted node, connects the two, and moves focus into it.
 * The new node's position is assigned automatically by the store.
 */
export function submitNode(nodeId: string): void {
  const { nodes, addNode } = useGraphStore.getState()
  if (!nodes.some((n) => n.id === nodeId)) return

  addNode(
    { id: crypto.randomUUID(), type: 'textInput', data: { value: '' } },
    { focus: true, connectFrom: nodeId },
  )
}
