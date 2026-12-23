import { useCallback } from 'react'
import type { FocusEvent } from 'react'
import { Background, Controls, ReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useShallow } from 'zustand/react/shallow'
import { AiResponseNode } from './AiResponseNode'
import { TextInputNode } from './TextInputNode'
import { useGraphStore } from '../store/graphStore'

const nodeTypes = {
  textInput: TextInputNode,
  aiResponse: AiResponseNode,
}

/** Returns the React Flow node id that contains `el`, or null. */
function nodeIdOf(el: EventTarget | null): string | null {
  if (!(el instanceof Element)) return null
  const nodeEl = el.closest<HTMLElement>('.react-flow__node')
  return nodeEl?.dataset.id ?? null
}

/** True when `el` is the outer `BaseNode` shell (focus mode) rather than an inner control. */
function isNodeShell(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && el.hasAttribute('data-node-shell')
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
        setFocusedNode(id, isNodeShell(e.target) ? 'focus' : 'activate')
      }
    },
    [setFocusedNode],
  )
  const handleBlur = useCallback(
    (e: FocusEvent) => {
      if (nodeIdOf(e.relatedTarget) === null) {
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
      style={{ width: '100%', height: '100%' }}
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
      >
        <Background />
        <Controls />
      </ReactFlow>
    </div>
  )
}
