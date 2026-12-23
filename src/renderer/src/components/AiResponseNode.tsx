import type { Node, NodeProps } from '@xyflow/react'
import type { AiResponseNodeData } from '../../../shared/graph'
import { useStickToBottom } from '../hooks/useStickToBottom'
import type { NodePanelProps } from '../nodes/types'
import { BaseNode } from './BaseNode'

export type AiResponseNodeType = Node<AiResponseNodeData, 'aiResponse'>

function AiResponseText({ data }: { data: AiResponseNodeData }) {
  return (
    <>
      {data.status === 'streaming' && data.text === '' ? (
        <span className="node-preview__placeholder">Thinking…</span>
      ) : (
        data.text
      )}
      {data.status === 'error' && <div className="ai-response__error">{data.error}</div>}
    </>
  )
}

/** Compact preview shown in the graph. */
export function AiResponseNode(props: NodeProps<AiResponseNodeType>) {
  const { data } = props
  const { ref, onScroll } = useStickToBottom<HTMLDivElement>(data.status === 'streaming', data.text)

  const className =
    data.status === 'error' ? 'ai-response-node ai-response-node--error' : 'ai-response-node'

  return (
    <BaseNode
      {...props}
      className={className}
      render={() => (
        <div ref={ref} onScroll={onScroll} className="node-preview node-preview--scroll">
          <AiResponseText data={data} />
        </div>
      )}
    />
  )
}

/** Shown in the side panel while the node is activated. */
export function AiResponsePanel({ data }: NodePanelProps<AiResponseNodeType>) {
  const { ref, onScroll } = useStickToBottom<HTMLDivElement>(data.status === 'streaming', data.text)
  return (
    <div
      ref={ref}
      onScroll={onScroll}
      // Focusable so the arrow / Page keys scroll the response.
      tabIndex={0}
      data-autofocus=""
      className="ai-response-panel__content"
    >
      <AiResponseText data={data} />
    </div>
  )
}
