import type { Edge } from '@xyflow/react'
import { useGraphStore } from '../store/graphStore'
import type { AppNode } from '../store/graphStore'

export type NavigationDirection = 'left' | 'right' | 'up' | 'down'

type IndexedNode = {
  node: AppNode
  index: number
}

/** Orders nodes top-to-bottom (by y, then x, with array order as tie-breaker). */
function compareVertical(a: IndexedNode, b: IndexedNode): number {
  if (a.node.position.y !== b.node.position.y) {
    return a.node.position.y - b.node.position.y
  }
  if (a.node.position.x !== b.node.position.x) {
    return a.node.position.x - b.node.position.x
  }
  return a.index - b.index
}

function uniqueSortedNodes(
  ids: Iterable<string>,
  nodeById: ReadonlyMap<string, IndexedNode>,
): IndexedNode[] {
  const seen = new Set<string>()
  const result: IndexedNode[] = []
  for (const id of ids) {
    if (seen.has(id)) continue
    const entry = nodeById.get(id)
    if (!entry) continue
    seen.add(id)
    result.push(entry)
  }
  return result.sort(compareVertical)
}

/**
 * Finds the target node id for arrow-key navigation in the horizontal (LR) graph:
 * - `'left'`: parent node
 * - `'right'`: first (topmost) child node
 * - `'up'` / `'down'`: sibling node immediately above or below (sharing a parent)
 */
export function findAdjacentNodeId(
  nodes: readonly AppNode[],
  edges: readonly Pick<Edge, 'source' | 'target'>[],
  nodeId: string,
  direction: NavigationDirection,
): string | null {
  const nodeById = new Map<string, IndexedNode>(
    nodes.map((node, index) => [node.id, { node, index }]),
  )
  if (!nodeById.has(nodeId)) return null

  if (direction === 'right') {
    const childIds = edges.filter((e) => e.source === nodeId).map((e) => e.target)
    const children = uniqueSortedNodes(childIds, nodeById)
    return children[0]?.node.id ?? null
  }

  const parentIds = edges.filter((e) => e.target === nodeId).map((e) => e.source)
  const parents = uniqueSortedNodes(parentIds, nodeById)

  if (direction === 'left') {
    return parents[0]?.node.id ?? null
  }

  // Root nodes have no parent, so they have no siblings in the horizontal layout.
  if (parents.length === 0) return null

  const parentIdSet = new Set(parents.map((p) => p.node.id))
  const siblingIds = edges.filter((e) => parentIdSet.has(e.source)).map((e) => e.target)
  const siblings = uniqueSortedNodes(siblingIds, nodeById)
  const currentIndex = siblings.findIndex((s) => s.node.id === nodeId)
  if (currentIndex === -1) return null

  const target =
    direction === 'up' ? siblings[currentIndex - 1] : siblings[currentIndex + 1]
  return target?.node.id ?? null
}

/** Moves focus (in focus mode) to the adjacent node in `direction`, if one exists. */
export function navigateNode(nodeId: string, direction: NavigationDirection): void {
  const { nodes, edges, requestFocus } = useGraphStore.getState()
  const targetId = findAdjacentNodeId(nodes, edges, nodeId, direction)
  if (targetId !== null) {
    requestFocus(targetId)
  }
}
