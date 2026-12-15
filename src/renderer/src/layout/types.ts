import type { XYPosition } from '@xyflow/react'

/**
 * Library-agnostic auto-layout contract.
 *
 * The rest of the app only depends on these types and on `layoutEngine`
 * (see ./index.ts), so swapping Dagre for ELK, d3-hierarchy, etc. means
 * writing another adapter that implements `LayoutEngine` and selecting it there.
 */

export type LayoutNode = {
  id: string
  width: number
  height: number
}

export type LayoutEdge = {
  source: string
  target: string
}

export type LayoutDirection = 'LR' | 'TB'

export type LayoutOptions = {
  direction: LayoutDirection
  /** Gap between nodes in the same rank (perpendicular to `direction`). */
  nodeSpacing: number
  /** Gap between ranks (along `direction`). */
  rankSpacing: number
}

/** Top-left positions keyed by node id (React Flow's coordinate convention). */
export type LayoutResult = Map<string, XYPosition>

export interface LayoutEngine {
  readonly name: string
  /** Async so that engines like ELK (which run in a worker / return promises) fit too. */
  layout(nodes: LayoutNode[], edges: LayoutEdge[], options: LayoutOptions): Promise<LayoutResult>
}
