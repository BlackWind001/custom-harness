// Graph contract shared by the main process (owner of the canonical graph),
// the preload bridge, and the renderer (which mirrors it).

export type TextInputNodeData = {
  value: string
}

export type DomainTextInputNode = {
  id: string
  type: 'textInput'
  data: TextInputNodeData
}

/** Union of all node types. Extend as new node types are added. */
export type DomainNode = DomainTextInputNode

export type DomainNodeType = DomainNode['type']
export type DomainNodeData = DomainNode['data']

type DistributivePartial<T> = T extends unknown ? Partial<T> : never
export type DomainNodeDataPatch = DistributivePartial<DomainNodeData>

export type DomainEdge = {
  id: string
  source: string
  target: string
  sourceHandle: string | null
  targetHandle: string | null
}

export type DomainConnection = {
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
}

/**
 * Identifies the renderer edit behind a `nodeDataUpdated` event, so the renderer
 * can ignore echoes of its own edits that it has already moved past.
 */
export type MutationOrigin = {
  clientId: string
  seq: number
}

export type GraphSnapshot = {
  version: number
  nodes: DomainNode[]
  edges: DomainEdge[]
}

/** A request from the renderer to change the graph. Main validates and resolves it. */
export type GraphCommand =
  | { type: 'addNode'; node: DomainNode; connectFrom?: string }
  | { type: 'connect'; connection: DomainConnection }
  | { type: 'removeElements'; nodeIds?: string[]; edgeIds?: string[] }
  | { type: 'updateNodeData'; id: string; data: DomainNodeDataPatch; origin?: MutationOrigin }

/** A change main has accepted. Fully resolved: ids generated, cascades included. */
export type GraphChange =
  | { type: 'nodeAdded'; node: DomainNode; edge?: DomainEdge }
  | { type: 'edgeAdded'; edge: DomainEdge }
  | { type: 'elementsRemoved'; nodeIds: string[]; edgeIds: string[] }
  | { type: 'nodeDataUpdated'; id: string; data: DomainNodeData; origin?: MutationOrigin }

/** A change stamped with the graph version it produces. Broadcast by main in version order. */
export type GraphEvent = GraphChange & { version: number }

/**
 * Applies an event to a graph. Pure, and the only place graph mutations are
 * implemented: main uses it to update the canonical graph, the renderer to update its mirror.
 */
export function applyGraphEvent(graph: GraphSnapshot, event: GraphEvent): GraphSnapshot {
  const { version } = event
  switch (event.type) {
    case 'nodeAdded':
      return {
        version,
        nodes: [...graph.nodes, event.node],
        edges: event.edge ? [...graph.edges, event.edge] : graph.edges,
      }
    case 'edgeAdded':
      return { version, nodes: graph.nodes, edges: [...graph.edges, event.edge] }
    case 'elementsRemoved': {
      const nodeIds = new Set(event.nodeIds)
      const edgeIds = new Set(event.edgeIds)
      return {
        version,
        nodes: graph.nodes.filter((n) => !nodeIds.has(n.id)),
        edges: graph.edges.filter((e) => !edgeIds.has(e.id)),
      }
    }
    case 'nodeDataUpdated':
      return {
        version,
        nodes: graph.nodes.map((n) => (n.id === event.id ? { ...n, data: event.data } : n)),
        edges: graph.edges,
      }
  }
}

// ---------------------------------------------------------------------------
// Runtime validation. TypeScript types do not survive IPC, so main checks
// every incoming command with these guards.
// ---------------------------------------------------------------------------

type UnknownRecord = Record<string, unknown>

const isRecord = (v: unknown): v is UnknownRecord => typeof v === 'object' && v !== null
const isString = (v: unknown): v is string => typeof v === 'string'
const isOptionalString = (v: unknown) => v === undefined || isString(v)
const isHandle = (v: unknown) => v === undefined || v === null || isString(v)
const isOptionalStringArray = (v: unknown) =>
  v === undefined || (Array.isArray(v) && v.every(isString))

const isDomainNodeType = (v: unknown): v is DomainNodeType => v === 'textInput'

/** Checks that `data` is complete, valid data for a node of type `type`. */
export function isDomainNodeData(type: DomainNodeType, data: unknown): data is DomainNodeData {
  switch (type) {
    case 'textInput':
      return isRecord(data) && Object.keys(data).every((k) => k === 'value') && isString(data.value)
  }
}

function isDomainNode(v: unknown): v is DomainNode {
  return (
    isRecord(v) && isString(v.id) && isDomainNodeType(v.type) && isDomainNodeData(v.type, v.data)
  )
}

function isConnection(v: unknown): v is DomainConnection {
  return (
    isRecord(v) &&
    isString(v.source) &&
    isString(v.target) &&
    isHandle(v.sourceHandle) &&
    isHandle(v.targetHandle)
  )
}

function isMutationOrigin(v: unknown): v is MutationOrigin {
  return isRecord(v) && isString(v.clientId) && typeof v.seq === 'number'
}

/**
 * Checks the shape of a command. `updateNodeData` patches are only checked to be
 * objects here; main validates the merged result against the target node's type.
 */
export function isGraphCommand(v: unknown): v is GraphCommand {
  if (!isRecord(v)) return false
  switch (v.type) {
    case 'addNode':
      return isDomainNode(v.node) && isOptionalString(v.connectFrom)
    case 'connect':
      return isConnection(v.connection)
    case 'removeElements':
      return isOptionalStringArray(v.nodeIds) && isOptionalStringArray(v.edgeIds)
    case 'updateNodeData':
      return (
        isString(v.id) &&
        isRecord(v.data) &&
        (v.origin === undefined || isMutationOrigin(v.origin))
      )
    default:
      return false
  }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

export const GRAPH_IPC_CHANNELS = {
  getSnapshot: 'graph:getSnapshot',
  dispatch: 'graph:dispatch',
  event: 'graph:event',
} as const

export type GraphBridgeApi = {
  getSnapshot: () => Promise<GraphSnapshot>
  /** Resolves with the graph version after the command (unchanged if it was a no-op). */
  dispatch: (command: GraphCommand) => Promise<number>
  /** Subscribes to graph events. Returns an unsubscribe function. */
  onEvent: (listener: (event: GraphEvent) => void) => () => void
}
