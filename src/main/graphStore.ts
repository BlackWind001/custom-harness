import { randomUUID } from 'node:crypto'
import {
  applyGraphEvent,
  isDomainNodeData,
  type DomainConnection,
  type DomainEdge,
  type GraphChange,
  type GraphCommand,
  type GraphEvent,
  type GraphSnapshot,
} from '../shared/graph'

// The canonical graph. Only `dispatchGraphCommand` changes it.
let graph: GraphSnapshot = {
  version: 0,
  nodes: [{ id: '1', type: 'textInput', data: { value: '' } }],
  edges: [],
}

const listeners = new Set<(event: GraphEvent) => void>()

export function getGraph(): GraphSnapshot {
  return graph
}

/** Subscribes to accepted graph changes. Returns an unsubscribe function. */
export function onGraphEvent(listener: (event: GraphEvent) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Applies a command to the canonical graph and broadcasts the resulting event.
 * Returns the graph version afterwards (unchanged if the command was a no-op).
 */
export function dispatchGraphCommand(command: GraphCommand): number {
  const change = resolveCommand(command)
  if (change === null) return graph.version

  const event: GraphEvent = { ...change, version: graph.version + 1 }
  graph = applyGraphEvent(graph, event)
  for (const listener of listeners) listener(event)
  return graph.version
}

/** Turns a command into the change it causes, or null if it changes nothing. */
function resolveCommand(command: GraphCommand): GraphChange | null {
  switch (command.type) {
    case 'addNode': {
      const { node, connectFrom } = command
      if (hasNode(node.id)) return null
      // The node is new, so an edge to it can't already exist.
      const edge =
        connectFrom !== undefined && hasNode(connectFrom)
          ? newEdge({ source: connectFrom, target: node.id })
          : undefined
      return { type: 'nodeAdded', node, edge }
    }

    case 'connect': {
      const { connection } = command
      const canConnect =
        hasNode(connection.source) && hasNode(connection.target) && !hasEdge(connection)
      return canConnect ? { type: 'edgeAdded', edge: newEdge(connection) } : null
    }

    case 'removeElements': {
      const requestedNodeIds = new Set(command.nodeIds)
      const requestedEdgeIds = new Set(command.edgeIds)
      const nodeIds = graph.nodes.filter((n) => requestedNodeIds.has(n.id)).map((n) => n.id)
      const removedNodeIds = new Set(nodeIds)
      // Also remove edges attached to removed nodes, so the graph never has dangling edges.
      const edgeIds = graph.edges
        .filter(
          (e) =>
            requestedEdgeIds.has(e.id) ||
            removedNodeIds.has(e.source) ||
            removedNodeIds.has(e.target),
        )
        .map((e) => e.id)
      if (nodeIds.length === 0 && edgeIds.length === 0) return null
      return { type: 'elementsRemoved', nodeIds, edgeIds }
    }

    case 'updateNodeData': {
      const node = graph.nodes.find((n) => n.id === command.id)
      if (!node) return null
      const data = { ...node.data, ...command.data }
      if (!isDomainNodeData(node.type, data)) {
        throw new Error(`Invalid data for ${node.type} node ${node.id}`)
      }
      return { type: 'nodeDataUpdated', id: node.id, data, origin: command.origin }
    }
  }
}

function hasNode(id: string): boolean {
  return graph.nodes.some((n) => n.id === id)
}

function hasEdge(connection: DomainConnection): boolean {
  const sourceHandle = connection.sourceHandle ?? null
  const targetHandle = connection.targetHandle ?? null
  return graph.edges.some(
    (e) =>
      e.source === connection.source &&
      e.target === connection.target &&
      e.sourceHandle === sourceHandle &&
      e.targetHandle === targetHandle,
  )
}

function newEdge(connection: DomainConnection): DomainEdge {
  return {
    id: randomUUID(),
    source: connection.source,
    target: connection.target,
    sourceHandle: connection.sourceHandle ?? null,
    targetHandle: connection.targetHandle ?? null,
  }
}
