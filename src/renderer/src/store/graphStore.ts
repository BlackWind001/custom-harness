import { create } from 'zustand'
import { addEdge } from '@xyflow/react'
import type { Connection, Edge, OnEdgesChange, OnNodesChange } from '@xyflow/react'
import type { TextInputNodeType } from '../components/TextInputNode'
import { computeNewNodePosition } from '../layout/autoPosition'

// Union of all node types in the app. Extend as new node types are added.
export type AppNode = TextInputNodeType

/** A node as passed to `addNode`; its position is assigned automatically. */
// Distributes over the AppNode union so each member keeps its own type/data pairing.
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
export type NewAppNode = DistributiveOmit<AppNode, 'position'>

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
   * Adds a node at an automatically computed position (see layout/autoPosition).
   * The position is assigned once and never changes afterwards.
   * With `focus: true`, the node is focused once it renders.
   * With `connectFrom`, the node is placed as a child of that node and an edge
   * from it to the new node is added in the same update.
   */
  addNode: (node: NewAppNode, options?: { focus?: boolean; connectFrom?: string }) => void
  /** Requests that the given node be focused once it is mounted and visible. */
  requestFocus: (id: string) => void
  /** Clears the pending focus request if it targets `id`. */
  consumePendingFocus: (id: string) => void
}

const initialNodes: AppNode[] = [
  {
    id: '1',
    type: 'textInput',
    position: computeNewNodePosition([]),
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

    addNode: (newNode, options) => {
      const { connectFrom, focus } = options ?? {}
      const { nodes } = get()
      const node = { ...newNode, position: computeNewNodePosition(nodes, connectFrom) } as AppNode
      set({
        nodes: [...nodes, node],
        ...(connectFrom
          ? {
            edges: addEdge(
              { source: connectFrom, target: node.id, sourceHandle: null, targetHandle: null },
              get().edges,
            )
          }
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
