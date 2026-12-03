import { useCallback } from 'react'
import {
  addEdge,
  Background,
  Controls,
  ReactFlow,
  useEdgesState,
  useNodesState,
} from '@xyflow/react'
import type { Connection, Edge } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { TextInputNode } from './TextInputNode'
import type { TextInputNodeType } from './TextInputNode'

const nodeTypes = {
  textInput: TextInputNode,
}

const initialNodes: TextInputNodeType[] = [
  {
    id: '1',
    type: 'textInput',
    position: { x: 0, y: 0 },
    data: { value: '' },
  },
]
const initialEdges: Edge[] = []

export function Workbench() {
  const [nodes, , onNodesChange] = useNodesState(initialNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges)

  const onConnect = useCallback(
    (connection: Connection) => {
      setEdges((eds) => addEdge(connection, eds))
    },
    [setEdges],
  )

  return (
    <div style={{ width: '100%', height: '100%' }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        fitView
        fitViewOptions={{ maxZoom: 1 }}
      >
        <Background />
        <Controls />
      </ReactFlow>
    </div>
  )
}
