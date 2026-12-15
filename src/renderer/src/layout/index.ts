import type { Edge, XYPosition } from '@xyflow/react'
import { dagreEngine } from './dagreEngine'
import type { LayoutEngine, LayoutOptions, LayoutResult } from './types'

export type { LayoutEngine, LayoutOptions, LayoutResult } from './types'

/** The active layout engine. Swap this line to try a different library. */
export const layoutEngine: LayoutEngine = dagreEngine

/** Keep in sync with `--node-width` in index.css. */
const NODE_WIDTH = 250
/** Keep in sync with `--node-max-height` in index.css. */
const NODE_MAX_HEIGHT = 100

export const layoutOptions: LayoutOptions = {
  direction: 'LR', // matches the left (target) / right (source) handles
  nodeSpacing: 40,
  rankSpacing: 80,
}

/**
 * Lays out the given graph with the active engine.
 *
 * Every node is laid out at a fixed size (width x max height) rather than its
 * measured size, so the layout only changes when the graph's structure changes,
 * not while a node grows as the user types.
 */
export function computeLayout(
  nodes: readonly { id: string }[],
  edges: readonly Pick<Edge, 'source' | 'target'>[],
): Promise<LayoutResult> {
  const ids = new Set(nodes.map((n) => n.id))
  return layoutEngine.layout(
    nodes.map((n) => ({ id: n.id, width: NODE_WIDTH, height: NODE_MAX_HEIGHT })),
    edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({ source: e.source, target: e.target })),
    layoutOptions,
  )
}

/** Returns `nodes` with positions from `layout` applied (nodes not in it are kept as-is). */
export function applyLayout<N extends { id: string; position: XYPosition }>(
  nodes: N[],
  layout: LayoutResult,
): N[] {
  return nodes.map((n) => {
    const p = layout.get(n.id)
    return p && (p.x !== n.position.x || p.y !== n.position.y) ? { ...n, position: p } : n
  })
}
