import type { Node, NodeProps } from '@xyflow/react'
import type { AiResponseNodeData } from '../../../shared/graph'
import { isRecord, isString } from '../../../shared/validation'
import { useStickToBottom } from '../hooks/useStickToBottom'
import type { NodePanelProps } from '../nodes/types'
import { BaseNode } from './BaseNode'

export type AiResponseNodeType = Node<AiResponseNodeData, 'aiResponse'>

/** Lists the bash commands the agent ran during the turn. */
function getCommands({ messages }: AiResponseNodeData): string[] {
  return messages.flatMap(({ content }) =>
    typeof content === 'string'
      ? []
      : content.flatMap((part) =>
          part.type === 'tool-call' && isRecord(part.input) && isString(part.input.command)
            ? [part.input.command]
            : [],
        ),
  )
}

function AiResponseText({ data }: { data: AiResponseNodeData }) {
  const commands = getCommands(data)
  return (
    <>
      {commands.length > 0 && (
        <details className="ai-response__commands">
          <summary>Commands run ({commands.length})</summary>
          {commands.map((command, i) => (
            <code key={i}>$ {command}</code>
          ))}
        </details>
      )}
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
