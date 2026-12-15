import { create } from 'zustand'
import { addEdge } from '@xyflow/react'
import type { Connection, Edge, OnEdgesChange, OnNodesChange } from '@xyflow/react'
import type { TextInputNodeType } from '../components/TextInputNode'
import { applyLayout, computeLayout } from '../layout'

// Union of all node types in the app. Extend as new node types are added.
export type AppNode = TextInputNodeType

/** A node as passed to `addNode`; its position is assigned by the layout engine. */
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
   * Adds a node. Positions of all nodes are recomputed by the layout engine
   * (see layout/index.ts) and the node is inserted already laid out.
   * With `focus: true`, the node is focused once it renders.
   * With `connectFrom`, an edge from that node to the new node is added in the same update.
   */
  addNode: (node: NewAppNode, options?: { focus?: boolean; connectFrom?: string }) => Promise<void>
  /** Recomputes all node positions with the layout engine. */
  relayout: () => Promise<void>
  /** Requests that the given node be focused once it is mounted and visible. */
  requestFocus: (id: string) => void
  /** Clears the pending focus request if it targets `id`. */
  consumePendingFocus: (id: string) => void
}

const initialNodes: AppNode[] = [
  {
    id: '1',
    type: 'textInput',
    position: { x: 0, y: 0 }, // replaced by the initial relayout below
    data: { value: '' },
  },
]
const initialEdges: Edge[] = []

/**
 * Incremented on every layout request. Layout engines may be async, so a
 * result is only applied if no newer request has started in the meantime.
 */
let layoutRequest = 0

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
    if (removed.length > 0) void get().relayout()
    // Only structural changes affect the layout. Dimension changes are ignored
    // on purpose: every node is laid out at its max size (see layout/index.ts),
    // so it can't grow into a neighbour. addNode lays out on its own; 'add'
    // covers nodes added any other way (e.g. React Flow's addNodes).
    if (removed.length > 0 || changes.getByType('add').length > 0) void get().relayout()
  },

  onEdgesChange: (changes) => {
    set({ edges: changes.applyTo(get().edges) })
    const structural = changes.getByType('remove').length + changes.getByType('add').length
    if (structural > 0) void get().relayout()
  },

  onConnect: (connection) => {
    set({ edges: addEdge(connection, get().edges) })
    void get().relayout()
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

  addNode: async (newNode, options) => {
    const { connectFrom, focus } = options ?? {}
    const node = { ...newNode, position: { x: 0, y: 0 } } as AppNode
    const withNewNode = (nodes: AppNode[], edges: Edge[]) => ({
      nodes: [...nodes, node],
      edges: connectFrom
        ? addEdge({ source: connectFrom, target: node.id, sourceHandle: null, targetHandle: null }, edges)
        : edges,
    })

    // Lay out the prospective graph first so the node never renders at a
    // placeholder position (which would also break the focus pan).
    const request = ++layoutRequest
    const prospective = withNewNode(get().nodes, get().edges)
    const layout = await computeLayout(prospective.nodes, prospective.edges)

    // Re-derive from current state in case it changed while the layout ran.
    const next = withNewNode(get().nodes, get().edges)
    set({
      nodes: applyLayout(next.nodes, layout),
      edges: next.edges,
      ...(focus ? { pendingFocusNodeId: node.id } : {}),
    })
    if (request !== layoutRequest) void get().relayout()
  },

  relayout: async () => {
    const request = ++layoutRequest
    const layout = await computeLayout(get().nodes, get().edges)
    if (request !== layoutRequest) return
    set({ nodes: applyLayout(get().nodes, layout) })
  },

  requestFocus: (id) => {
    set({ pendingFocusNodeId: id })
  },

  consumePendingFocus: (id) => {
    if (get().pendingFocusNodeId === id) set({ pendingFocusNodeId: null })
  },
}))

void useGraphStore.getState().relayout()
