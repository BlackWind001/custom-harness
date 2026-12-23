import type { Node, NodeProps } from '@xyflow/react'
import type { TextInputNodeData } from '../../../shared/graph'
import type { NodePanelProps } from '../nodes/types'
import { useGraphStore } from '../store/graphStore'
import { BaseNode } from './BaseNode'

export type TextInputNodeType = Node<TextInputNodeData, 'textInput'>

/** Read-only preview shown in the graph. Editing happens in the panel. */
export function TextInputNode(props: NodeProps<TextInputNodeType>) {
  const { data } = props
  return (
    <BaseNode
      {...props}
      className="text-input-node"
      render={() => (
        <div className="node-preview">
          {data.value === '' ? (
            <span className="node-preview__placeholder">Empty. Press Enter to edit</span>
          ) : (
            data.value
          )}
        </div>
      )}
    />
  )
}

/** Shown in the side panel while the node is activated. */
export function TextInputPanel({ id, data }: NodePanelProps<TextInputNodeType>) {
  const updateNodeData = useGraphStore((s) => s.updateNodeData)
  return (
    <textarea
      data-autofocus=""
      className="text-input-panel__input"
      value={data.value}
      onChange={(e) => updateNodeData(id, { value: e.target.value })}
      placeholder="Enter text..."
    />
  )
}
