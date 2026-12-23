import { create } from 'zustand'
import { EdgeChangeset, NodeChangeset } from '@xyflow/react'
import type {
  Connection,
  Edge,
  EdgeChange,
  NodeChange,
  OnEdgesChange,
  OnNodesChange,
} from '@xyflow/react'
import { applyGraphEvent, withData } from '../../../shared/graph'
import type {
  DomainEdge,
  DomainNode,
  DomainNodeData,
  DomainNodeDataPatch,
  GraphBridgeApi,
  GraphCommand,
  GraphEvent,
  GraphSnapshot,
} from '../../../shared/graph'
import type { AiResponseNodeType } from '../components/AiResponseNode'
import type { TextInputNodeType } from '../components/TextInputNode'
import { computeLayout } from '../layout'
import type { LayoutResult } from '../layout'

// Union of all React Flow node types in the app. Extend alongside DomainNode.
export type AppNode = TextInputNodeType | AiResponseNodeType

export type NodeMode = 'focus' | 'activate'

export type PendingNodeRequest = {
  id: string
  mode: NodeMode
  pan: boolean
}

export type GraphState = {
  /** Mirror of the canonical graph owned by the main process. Null until the first snapshot arrives. */
  graph: GraphSnapshot | null
  /** True once `graph` has first been laid out into `nodes` / `edges`. */
  isHydrated: boolean
  /** React Flow view of `graph`: laid-out positions plus view-only fields (measured, selected). */
  nodes: AppNode[]
  edges: Edge[]
  /** Id of the currently focused node (in either focus or activate mode), or null. */
  focusedNodeId: string | null
  /**
   * Interaction mode of `focusedNodeId`:
   * - `'focus'`: the node shell itself holds focus (for navigation / node actions).
   * - `'activate'`: the node has been Entered upon; its panel view is open in the
   *   side panel (`NodePanel`), which holds DOM focus.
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
  updateNodeData: (id: string, data: DomainNodeDataPatch) => void
  setFocusedNode: (id: string | null, mode?: NodeMode) => void
  /**
   * Asks main to add a node. Its position is assigned by the layout engine once
   * main confirms it. With `mode`, the node enters `'focus'` or `'activate'` mode
   * once it renders. With `connectFrom`, an edge from that node to the new node is
   * added in the same change.
   */
  addNode: (node: DomainNode, options?: { mode?: NodeMode; connectFrom?: string }) => void
  /** Pre-registers the focus/activate mode for a node id about to be added by main. */
  expectNodeMode: (id: string, mode: NodeMode) => void
  /** Clears a pre-registered focus/activate mode for a node id. */
  forgetNodeMode: (id: string) => void
  /** Requests that the given node enter focus mode once mounted and visible. */
  requestFocus: (id: string, options?: { pan?: boolean }) => void
  /** Requests that the given node enter activate mode once mounted and visible. */
  requestActivate: (id: string, options?: { pan?: boolean }) => void
  /** Clears `pendingNodeRequest` if it still matches `request`. */
  consumePendingNodeRequest: (request: PendingNodeRequest) => void
}

function getGraphBridge(): GraphBridgeApi {
  const bridge = (window as Partial<Window>).api?.graph
  if (!bridge) {
    throw new Error('window.api.graph is missing. Is the preload script loaded?')
  }
  return bridge
}

const graphBridge = getGraphBridge()

/** Identifies this renderer in `updateNodeData` origins, to recognize echoes of its own edits. */
const CLIENT_ID = crypto.randomUUID()
let nextMutationSeq = 0

/**
 * Latest unconfirmed `updateNodeData` seq per node. While a node has an entry,
 * its view data is ahead of `graph` and must not be overwritten by older echoes.
 */
const pendingDataSeqByNode = new Map<string, number>()

/** Focus/activate modes requested via `addNode`, applied once the node is laid out. */
const pendingModeByNode = new Map<string, NodeMode>()

/** Events received before the first snapshot. Applied on top of it in `hydrate`. */
const eventsBeforeHydration: GraphEvent[] = []

/** Layout is async; only the result of the latest request is committed. */
let layoutRequest = 0

/** Sends a command to main. If it fails, the view may have diverged, so resync from a fresh snapshot. */
function dispatch(command: GraphCommand, onConfirmed?: () => void): void {
  graphBridge.dispatch(command).then(onConfirmed, (err: unknown) => {
    console.error('[graphStore] Graph command failed; resyncing', command, err)
    void resync()
  })
}

function toDomainNode(node: AppNode): DomainNode {
  return { id: node.id, type: node.type, data: node.data } as DomainNode
}

function toConnection(connection: Connection | Edge): GraphCommand {
  return {
    type: 'connect',
    connection: {
      source: connection.source,
      target: connection.target,
      sourceHandle: connection.sourceHandle ?? null,
      targetHandle: connection.targetHandle ?? null,
    },
  }
}

export const useGraphStore = create<GraphState>()((set, get) => ({
  graph: null,
  isHydrated: false,
  nodes: [],
  edges: [],
  focusedNodeId: null,
  nodeMode: null,
  pendingNodeRequest: null,

  onNodesChange: (changes) => {
    const viewChanges: NodeChange<AppNode>[] = []
    const removedIds: string[] = []

    for (const change of changes) {
      switch (change.type) {
        case 'dimensions':
        case 'select':
          viewChanges.push(change)
          break
        case 'position':
          break // positions are owned by the layout engine
        case 'remove':
          removedIds.push(change.id)
          break
        case 'add':
          dispatch({ type: 'addNode', node: toDomainNode(change.item) })
          break
        case 'data':
          get().updateNodeData(change.id, change.data)
          break
        default:
          console.warn('[graphStore] Ignoring unsupported node change', change)
      }
    }

    if (viewChanges.length > 0) {
      set({ nodes: new NodeChangeset(viewChanges).applyTo(get().nodes) })
    }
    if (removedIds.length > 0) {
      dispatch({ type: 'removeElements', nodeIds: removedIds })
    }
  },

  onEdgesChange: (changes) => {
    const viewChanges: EdgeChange<Edge>[] = []
    const removedIds: string[] = []

    for (const change of changes) {
      switch (change.type) {
        case 'select':
          viewChanges.push(change)
          break
        case 'remove':
          removedIds.push(change.id)
          break
        case 'add':
          dispatch(toConnection(change.item))
          break
        default:
          console.warn('[graphStore] Ignoring unsupported edge change', change)
      }
    }

    if (viewChanges.length > 0) {
      set({ edges: new EdgeChangeset(viewChanges).applyTo(get().edges) })
    }
    if (removedIds.length > 0) {
      dispatch({ type: 'removeElements', edgeIds: removedIds })
    }
  },

  onConnect: (connection) => {
    dispatch(toConnection(connection))
  },

  updateNodeData: (id, data) => {
    const seq = ++nextMutationSeq
    pendingDataSeqByNode.set(id, seq)

    // Update the view synchronously so controlled inputs keep their caret
    // position and shortcut guards observe keystrokes immediately.
    set({
      nodes: get().nodes.map((node) =>
        node.id === id ? withData(node, { ...node.data, ...data } as DomainNodeData) : node,
      ),
    })

    dispatch({ type: 'updateNodeData', id, data, origin: { clientId: CLIENT_ID, seq } }, () => {
      // Main has processed this edit, so the view is no longer ahead of `graph`
      // (unless a newer edit has been made since).
      if (pendingDataSeqByNode.get(id) === seq) pendingDataSeqByNode.delete(id)
    })
  },

  setFocusedNode: (id, mode = 'focus') => {
    const nextMode = id === null ? null : mode
    if (get().focusedNodeId !== id || get().nodeMode !== nextMode) {
      set({ focusedNodeId: id, nodeMode: nextMode })
    }
  },

  addNode: (node, options) => {
    if (options?.mode) pendingModeByNode.set(node.id, options.mode)
    dispatch({ type: 'addNode', node, connectFrom: options?.connectFrom })
  },

  expectNodeMode: (id, mode) => {
    pendingModeByNode.set(id, mode)
  },

  forgetNodeMode: (id) => {
    pendingModeByNode.delete(id)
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

// ---------------------------------------------------------------------------
// Sync with the main process
// ---------------------------------------------------------------------------

/** Starts mirroring the main-process graph. Returns a function that stops it. */
export function initGraphSync(): () => void {
  // Subscribe before requesting the snapshot so no event in between is missed.
  const unsubscribe = graphBridge.onEvent(handleGraphEvent)
  graphBridge.getSnapshot().then(hydrate, (err: unknown) => {
    console.error('[graphStore] Failed to load the initial graph', err)
  })
  return unsubscribe
}

/** Re-fetches the canonical graph and discards all local state that may be ahead of it. */
async function resync(): Promise<void> {
  pendingDataSeqByNode.clear()
  pendingModeByNode.clear()
  try {
    hydrate(await graphBridge.getSnapshot())
  } catch (err) {
    console.error('[graphStore] Failed to resync the graph', err)
  }
}

/** Replaces the mirror with `snapshot` (plus any newer buffered events) and lays it out. */
function hydrate(snapshot: GraphSnapshot): void {
  const state = useGraphStore.getState()
  if (state.graph && state.graph.version > snapshot.version) return

  const graph = eventsBeforeHydration
    .splice(0)
    .filter((event) => event.version > snapshot.version)
    .reduce(applyGraphEvent, snapshot)

  useGraphStore.setState({ graph, ...pruneView(state, graph) })
  void commitLayout()
}

function handleGraphEvent(event: GraphEvent): void {
  const state = useGraphStore.getState()
  if (state.graph === null) {
    eventsBeforeHydration.push(event)
    return
  }
  if (event.version <= state.graph.version) return // already included in the mirror

  const graph = applyGraphEvent(state.graph, event)

  if (event.type === 'nodeDataUpdated') {
    useGraphStore.setState({
      graph,
      nodes: isStaleOwnEcho(event)
        ? state.nodes
        : state.nodes.map((n) => (n.id === event.id ? withData(n, event.data) : n)),
    })
    return
  }

  if (event.type === 'elementsRemoved') {
    for (const id of event.nodeIds) pendingModeByNode.delete(id)
  }
  // Removals show up immediately; additions wait for the layout so they never
  // render at a placeholder position.
  useGraphStore.setState({ graph, ...pruneView(state, graph) })
  void commitLayout()
}

/**
 * True for an echo of one of this renderer's own edits that a newer local edit
 * has already superseded. Applying it would briefly revert the input.
 */
function isStaleOwnEcho(event: Extract<GraphEvent, { type: 'nodeDataUpdated' }>): boolean {
  const pendingSeq = pendingDataSeqByNode.get(event.id)
  return (
    event.origin?.clientId === CLIENT_ID &&
    pendingSeq !== undefined &&
    event.origin.seq < pendingSeq
  )
}

/** Removes view nodes, edges and focus state that refer to elements no longer in `graph`. */
function pruneView(state: GraphState, graph: GraphSnapshot): Partial<GraphState> {
  const nodeIds = new Set(graph.nodes.map((n) => n.id))
  const edgeIds = new Set(graph.edges.map((e) => e.id))
  const focusGone = state.focusedNodeId !== null && !nodeIds.has(state.focusedNodeId)
  const requestGone =
    state.pendingNodeRequest !== null && !nodeIds.has(state.pendingNodeRequest.id)

  return {
    nodes: state.nodes.filter((n) => nodeIds.has(n.id)),
    edges: state.edges.filter((e) => edgeIds.has(e.id)),
    focusedNodeId: focusGone ? null : state.focusedNodeId,
    nodeMode: focusGone ? null : state.nodeMode,
    pendingNodeRequest: requestGone ? null : state.pendingNodeRequest,
  }
}

/**
 * Lays out the current graph and commits the view in a single update, together
 * with any focus request for newly added nodes.
 */
async function commitLayout(): Promise<void> {
  const request = ++layoutRequest
  const graphToLayOut = useGraphStore.getState().graph
  if (!graphToLayOut) return

  const layout = await computeLayout(graphToLayOut.nodes, graphToLayOut.edges)
  if (request !== layoutRequest) return // superseded by a newer structural change

  // Only data can have changed during the layout (structural changes start a new
  // request), so the latest graph has the same shape and the freshest data.
  const state = useGraphStore.getState()
  const graph = state.graph ?? graphToLayOut
  useGraphStore.setState({
    isHydrated: true,
    nodes: projectNodes(graph.nodes, state.nodes, layout),
    edges: projectEdges(graph.edges, state.edges),
    pendingNodeRequest: takeNewNodeRequest(graph.nodes) ?? state.pendingNodeRequest,
  })
}

/**
 * Builds view nodes from domain nodes, positioned by `layout`, keeping view-only
 * fields of existing nodes. A node with an unconfirmed local edit keeps its local data.
 */
function projectNodes(
  domainNodes: readonly DomainNode[],
  viewNodes: readonly AppNode[],
  layout: LayoutResult,
): AppNode[] {
  const viewById = new Map(viewNodes.map((n) => [n.id, n]))
  return domainNodes.map((node) => {
    const existing = viewById.get(node.id)
    const data = existing && pendingDataSeqByNode.has(node.id) ? existing.data : node.data
    const position = layout.get(node.id) ?? existing?.position ?? { x: 0, y: 0 }
    return { ...existing, id: node.id, type: node.type, data, position } as AppNode
  })
}

/** Builds view edges from domain edges, keeping existing view edges (and their selection). */
function projectEdges(domainEdges: readonly DomainEdge[], viewEdges: readonly Edge[]): Edge[] {
  const viewById = new Map(viewEdges.map((e) => [e.id, e]))
  return domainEdges.map((edge) => viewById.get(edge.id) ?? { ...edge })
}

/** Removes and returns the focus request for a node added via `addNode` that is now present. */
function takeNewNodeRequest(nodes: readonly DomainNode[]): PendingNodeRequest | null {
  let request: PendingNodeRequest | null = null
  for (const { id } of nodes) {
    const mode = pendingModeByNode.get(id)
    if (mode !== undefined) {
      pendingModeByNode.delete(id)
      request = { id, mode, pan: true }
    }
  }
  return request
}
