import { useGraphStore } from '../store/graphStore'

/**
 * Submit handler for a node. For now it creates a new empty text node as a
 * child of the submitted node, connects the two, and activates it for input.
 * Positions are assigned by the layout engine (see layout/index.ts).
 */
export function submitNode(nodeId: string): void {
  const { nodes, addNode } = useGraphStore.getState()
  if (!nodes.some((n) => n.id === nodeId)) return

  void addNode(
    { id: crypto.randomUUID(), type: 'textInput', data: { value: '' } },
    { mode: 'activate', connectFrom: nodeId },
  )
}
