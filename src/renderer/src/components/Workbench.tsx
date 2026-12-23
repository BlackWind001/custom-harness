import { useCallback } from 'react'
import type { FocusEvent } from 'react'
import { Background, Controls, ReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useShallow } from 'zustand/react/shallow'
import { NodePanel } from './NodePanel'
import { nodeTypes } from '../nodes/registry'
import { useGraphStore } from '../store/graphStore'

/** Returns the id of the graph node or node panel that contains `el`, or null. */
function nodeIdOf(el: EventTarget | null): string | null {
  if (!(el instanceof Element)) return null
  const panelEl = el.closest<HTMLElement>('[data-node-panel]')
  if (panelEl) return panelEl.dataset.nodeId ?? null
  const nodeEl = el.closest<HTMLElement>('.react-flow__node')
  return nodeEl?.dataset.id ?? null
}

/** True when `el` is inside the node panel (activate mode) rather than the graph (focus mode). */
function isInNodePanel(el: EventTarget | null): boolean {
  return el instanceof Element && el.closest('[data-node-panel]') !== null
}

/**
 * True when a blur is caused by the window losing focus (e.g. switching apps).
 * The element keeps focus in that case and regains it when the window returns,
 * so it must not reset the focused node (which would close the panel).
 */
function isWindowBlur(e: FocusEvent): boolean {
  return !document.hasFocus() || document.activeElement === e.target
}

export function Workbench() {
  const { isHydrated, nodes, edges, onNodesChange, onEdgesChange, onConnect } =
    useGraphStore(
      useShallow((s) => ({
        isHydrated: s.isHydrated,
        nodes: s.nodes,
        edges: s.edges,
        onNodesChange: s.onNodesChange,
        onEdgesChange: s.onEdgesChange,
        onConnect: s.onConnect,
      })),
    )
  const setFocusedNode = useGraphStore((s) => s.setFocusedNode)

  // React's onFocus/onBlur bubble (focusin/focusout), so a single listener on
  // the container tracks focus moving into, between, and out of nodes.
  const handleFocus = useCallback(
    (e: FocusEvent) => {
      const id = nodeIdOf(e.target)
      if (id === null) {
        setFocusedNode(null)
      } else {
        setFocusedNode(id, isInNodePanel(e.target) ? 'activate' : 'focus')
      }
    },
    [setFocusedNode],
  )
  const handleBlur = useCallback(
    (e: FocusEvent) => {
      if (nodeIdOf(e.relatedTarget) === null && !isWindowBlur(e)) {
        setFocusedNode(null)
      }
    },
    [setFocusedNode],
  )

  if (!isHydrated) {
    return <div style={{ width: '100%', height: '100%' }} />
  }

  return (
    <div
      style={{ position: 'relative', width: '100%', height: '100%' }}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        // Positions are owned by the layout engine (see layout/index.ts).
        nodesDraggable={false}
        // Focus is owned by BaseNode so React Flow's wrapper doesn't intercept Enter/Escape.
        nodesFocusable={false}
        fitView
        fitViewOptions={{ maxZoom: 1 }}
        panOnScroll
        // Double-clicking a node activates it.
        zoomOnDoubleClick={false}
      >
        <Background />
        <Controls />
      </ReactFlow>
      {/* Outside <ReactFlow> so wheel and pointer events don't reach the canvas. */}
      <NodePanel />
    </div>
  )
}
