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

export type NodeMode = 'focus' | 'activate'

export type PendingNodeRequest = {
  id: string
  mode: NodeMode
  pan: boolean
}

export type GraphState = {
  nodes: AppNode[]
  edges: Edge[]
  /** Id of the currently focused node (in either focus or activate mode), or null. */
  focusedNodeId: string | null
  /**
   * Interaction mode of `focusedNodeId`:
   * - `'focus'`: the node shell itself holds focus (for navigation / node actions).
   * - `'activate'`: the node has been Entered upon (e.g. input mode for TextInputNode).
   * - `null`: no node currently has focus.
   */
  nodeMode: NodeMode | null
  /**
   * Pending focus/activate command to be fulfilled by `BaseNode` once the target
   * node is mounted and measured.
   */
  pendingNodeRequest: PendingNodeRequest | null

  onNodesChange: OnNodesChange<AppNode>
  onEdgesChange: OnEdgesChange<Edge>
  onConnect: (connection: Connection) => void
  updateNodeData: (id: string, data: Partial<AppNode['data']>) => void
  setFocusedNode: (id: string | null, mode?: NodeMode) => void
  /**
   * Adds a node. Positions of all nodes are recomputed by the layout engine
   * (see layout/index.ts) and the node is inserted already laid out.
   * With `mode`, the node enters `'focus'` or `'activate'` mode once it renders.
   * With `connectFrom`, an edge from that node to the new node is added in the same update.
   */
  addNode: (node: NewAppNode, options?: { mode?: NodeMode; connectFrom?: string }) => Promise<void>
  /** Recomputes all node positions with the layout engine. */
  relayout: () => Promise<void>
  /** Requests that the given node enter focus mode once mounted and visible. */
  requestFocus: (id: string, options?: { pan?: boolean }) => void
  /** Requests that the given node enter activate mode once mounted and visible. */
  requestActivate: (id: string, options?: { pan?: boolean }) => void
  /** Clears `pendingNodeRequest` if it still matches `request`. */
  consumePendingNodeRequest: (request: PendingNodeRequest) => void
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
  nodeMode: null,
  pendingNodeRequest: null,

  onNodesChange: (changes) => {
    // A removed element doesn't reliably fire focusout, so clear focus here.
    const { focusedNodeId, pendingNodeRequest } = get()
    const removed = changes.getByType('remove')
    const focusedRemoved =
      focusedNodeId !== null && removed.some((c) => c.id === focusedNodeId)
    const pendingRemoved =
      pendingNodeRequest !== null && removed.some((c) => c.id === pendingNodeRequest.id)

    set({
      nodes: changes.applyTo(get().nodes),
      ...(focusedRemoved ? { focusedNodeId: null, nodeMode: null } : {}),
      ...(pendingRemoved ? { pendingNodeRequest: null } : {}),
    })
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

  setFocusedNode: (id, mode = 'focus') => {
    const nextMode = id === null ? null : mode
    if (get().focusedNodeId !== id || get().nodeMode !== nextMode) {
      set({ focusedNodeId: id, nodeMode: nextMode })
    }
  },

  addNode: async (newNode, options) => {
    const { connectFrom, mode } = options ?? {}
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
      ...(mode ? { pendingNodeRequest: { id: node.id, mode, pan: true } } : {}),
    })
    if (request !== layoutRequest) void get().relayout()
  },

  relayout: async () => {
    const request = ++layoutRequest
    const layout = await computeLayout(get().nodes, get().edges)
    if (request !== layoutRequest) return
    set({ nodes: applyLayout(get().nodes, layout) })
  },

  requestFocus: (id, options) => {
    set({ pendingNodeRequest: { id, mode: 'focus', pan: options?.pan ?? true } })
  },

  requestActivate: (id, options) => {
    set({ pendingNodeRequest: { id, mode: 'activate', pan: options?.pan ?? true } })
  },

  consumePendingNodeRequest: (request) => {
    if (get().pendingNodeRequest === request) set({ pendingNodeRequest: null })
  },
}))

void useGraphStore.getState().relayout()
