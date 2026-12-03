import { Handle, Position, useReactFlow } from '@xyflow/react'
import type { Node, NodeProps } from '@xyflow/react'

export type TextInputNodeData = {
  value: string
}

export type TextInputNodeType = Node<TextInputNodeData, 'textInput'>

export function TextInputNode({ id, data }: NodeProps<TextInputNodeType>) {
  const { updateNodeData } = useReactFlow()

  return (
    <div className="text-input-node">
      <Handle type="target" position={Position.Left} />
      <input
        type="text"
        className="nodrag text-input-node__input"
        value={data.value}
        onChange={(e) => updateNodeData(id, { value: e.target.value })}
        placeholder="Enter text..."
      />
      <Handle type="source" position={Position.Right} />
    </div>
  )
}
