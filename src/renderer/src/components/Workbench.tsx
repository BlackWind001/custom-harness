import { useCallback } from 'react'
import type { FocusEvent } from 'react'
import { Background, Controls, ReactFlow } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useShallow } from 'zustand/react/shallow'
import { TextInputNode } from './TextInputNode'
import { useGraphStore } from '../store/graphStore'

const nodeTypes = {
  textInput: TextInputNode,
}

/** Returns the React Flow node id that contains `el`, or null. */
function nodeIdOf(el: EventTarget | null): string | null {
  if (!(el instanceof Element)) return null
  const nodeEl = el.closest<HTMLElement>('.react-flow__node')
  return nodeEl?.dataset.id ?? null
}

export function Workbench() {
  const { nodes, edges, onNodesChange, onEdgesChange, onConnect } = useGraphStore(
    useShallow((s) => ({
      nodes: s.nodes,
      edges: s.edges,
      onNodesChange: s.onNodesChange,
      onEdgesChange: s.onEdgesChange,
      onConnect: s.onConnect,
    })),
  )
  const setFocusedNodeId = useGraphStore((s) => s.setFocusedNodeId)

  // React's onFocus/onBlur bubble (focusin/focusout), so a single listener on
  // the container tracks focus moving into, between, and out of nodes.
  const handleFocus = useCallback(
    (e: FocusEvent) => setFocusedNodeId(nodeIdOf(e.target)),
    [setFocusedNodeId],
  )
  const handleBlur = useCallback(
    (e: FocusEvent) => setFocusedNodeId(nodeIdOf(e.relatedTarget)),
    [setFocusedNodeId],
  )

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
        fitView
        fitViewOptions={{ maxZoom: 1 }}
      >
        <Background />
        <Controls />
      </ReactFlow>
    </div>
  )
}
