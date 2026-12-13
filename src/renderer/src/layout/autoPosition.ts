import type { XYPosition } from '@xyflow/react'

/**
 * Automatic node placement on a fixed grid.
 *
 * A node's position is computed exactly once, when it is added, and never
 * recomputed afterwards — adding nodes never moves existing ones.
 *
 * Children are placed in the column to the right of their parent, in the first
 * free row at or below the parent's row. Root nodes go in column 0.
 */

/** Keep in sync with `--node-width` in index.css. */
export const NODE_WIDTH = 250
/** Keep in sync with `--node-max-height` in index.css. */
export const NODE_MAX_HEIGHT = 100

const GAP_X = 80
const GAP_Y = 40

export const COLUMN_STEP = NODE_WIDTH + GAP_X
export const ROW_STEP = NODE_MAX_HEIGHT + GAP_Y

type Positioned = { id: string; position: XYPosition }

/** Returns the position for a new node, given the existing nodes and an optional parent. */
export function computeNewNodePosition(
  existing: readonly Positioned[],
  parentId?: string,
): XYPosition {
  const parent = parentId ? existing.find((n) => n.id === parentId) : undefined

  const x = parent ? parent.position.x + COLUMN_STEP : 0
  const startY = parent ? parent.position.y : 0

  const columnYs = existing
    .filter((n) => n.position.x === x)
    .map((n) => n.position.y)
  const isFree = (y: number) => columnYs.every((cy) => Math.abs(cy - y) >= ROW_STEP)

  let y = startY
  while (!isFree(y)) y += ROW_STEP
  return { x, y }
}
