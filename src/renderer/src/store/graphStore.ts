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

  onNodesChange: OnNodesChange<AppNode>
  onEdgesChange: OnEdgesChange<Edge>
  onConnect: (connection: Connection) => void
  updateNodeData: (id: string, data: Partial<AppNode['data']>) => void
  setFocusedNodeId: (id: string | null) => void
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

  onNodesChange: (changes) => {
    const { focusedNodeId } = get()
    // A removed element doesn't reliably fire focusout, so clear focus here.
    const focusedRemoved =
      focusedNodeId !== null &&
      changes.getByType('remove').some((c) => c.id === focusedNodeId)

    set({
      nodes: changes.applyTo(get().nodes),
      ...(focusedRemoved ? { focusedNodeId: null } : {}),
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
}))
