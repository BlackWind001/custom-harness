import { create } from 'zustand'
import { addEdge } from '@xyflow/react'
import type { Connection, Edge, OnEdgesChange, OnNodesChange } from '@xyflow/react'
import type { TextInputNodeType } from '../components/TextInputNode'

// Union of all node types in the app. Extend as new node types are added.
export type AppNode = TextInputNodeType

export type GraphState = {
  nodes: AppNode[]
  edges: Edge[]
  /** Id of the node containing the currently DOM-focused element, or null. */
  focusedNodeId: string | null
  /**
   * Id of a node that should receive DOM focus once it is mounted and visible.
   * Consumed (cleared) by the node component after it focuses itself.
   */
  pendingFocusNodeId: string | null

  onNodesChange: OnNodesChange<AppNode>
  onEdgesChange: OnEdgesChange<Edge>
  onConnect: (connection: Connection) => void
  updateNodeData: (id: string, data: Partial<AppNode['data']>) => void
  setFocusedNodeId: (id: string | null) => void
  /**
   * Adds a node. With `focus: true`, the node is focused once it renders.
   * With `connectFrom`, an edge from that node to the new node is added in the same update.
   */
  addNode: (node: AppNode, options?: { focus?: boolean; connectFrom?: string }) => void
  /** Requests that the given node be focused once it is mounted and visible. */
  requestFocus: (id: string) => void
  /** Clears the pending focus request if it targets `id`. */
  consumePendingFocus: (id: string) => void
}

const initialNodes: AppNode[] = [
  {
    id: '1',
    type: 'textInput',
    position: { x: 0, y: 0 },
    data: { value: '' },
  },
]
const initialEdges: Edge[] = []

export const useGraphStore = create<GraphState>()((set, get) => ({
  nodes: initialNodes,
  edges: initialEdges,
  focusedNodeId: null,
  pendingFocusNodeId: null,

  onNodesChange: (changes) => {
    const { focusedNodeId } = get()
    // A removed element doesn't reliably fire focusout, so clear focus here.
    const { pendingFocusNodeId } = get()
    const removed = changes.getByType('remove')
    const focusedRemoved =
      focusedNodeId !== null && removed.some((c) => c.id === focusedNodeId)
    const pendingRemoved =
      pendingFocusNodeId !== null && removed.some((c) => c.id === pendingFocusNodeId)

    set({
      nodes: changes.applyTo(get().nodes),
      ...(focusedRemoved ? { focusedNodeId: null } : {}),
      ...(pendingRemoved ? { pendingFocusNodeId: null } : {}),
    })
  },

  onEdgesChange: (changes) => {
    set({ edges: changes.applyTo(get().edges) })
  },

  onConnect: (connection) => {
    set({ edges: addEdge(connection, get().edges) })
  },

  updateNodeData: (id, data) => {
    set({
      nodes: get().nodes.map((node) =>
        node.id === id ? { ...node, data: { ...node.data, ...data } } : node,
      ),
    })
  },

  setFocusedNodeId: (id) => {
    if (get().focusedNodeId !== id) set({ focusedNodeId: id })
  },

  addNode: (node, options) => {
    const { connectFrom, focus } = options ?? {}
    set({
      nodes: [...get().nodes, node],
      ...(connectFrom
        ? { edges: addEdge(
            { source: connectFrom, target: node.id, sourceHandle: null, targetHandle: null },
            get().edges,
          ) }
        : {}),
      ...(focus ? { pendingFocusNodeId: node.id } : {}),
    })
  },

  requestFocus: (id) => {
    set({ pendingFocusNodeId: id })
  },

  consumePendingFocus: (id) => {
    if (get().pendingFocusNodeId === id) set({ pendingFocusNodeId: null })
  },
}))
