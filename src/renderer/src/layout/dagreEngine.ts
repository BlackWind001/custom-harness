import dagre from '@dagrejs/dagre'
import type { LayoutEngine, LayoutResult } from './types'

/** Dagre adapter. See https://reactflow.dev/examples/layout/dagre */
export const dagreEngine: LayoutEngine = {
  name: 'dagre',

  async layout(nodes, edges, { direction, nodeSpacing, rankSpacing }) {
    const g = new dagre.graphlib.Graph()
    g.setGraph({ rankdir: direction, nodesep: nodeSpacing, ranksep: rankSpacing })
    g.setDefaultEdgeLabel(() => ({}))

    for (const n of nodes) g.setNode(n.id, { width: n.width, height: n.height })
    for (const e of edges) g.setEdge(e.source, e.target)

    dagre.layout(g)

    const result: LayoutResult = new Map()
    for (const n of nodes) {
      // Dagre returns node centers; React Flow positions are top-left.
      const { x, y } = g.node(n.id)
      result.set(n.id, { x: x - n.width / 2, y: y - n.height / 2 })
    }
    return result
  },
}
