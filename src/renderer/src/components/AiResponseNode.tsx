import { useCallback, useLayoutEffect, useRef, type UIEvent } from 'react'
import type { Node, NodeProps } from '@xyflow/react'
import type { AiResponseNodeData } from '../../../shared/graph'
import { BaseNode } from './BaseNode'

const PIN_THRESHOLD_PX = 24

export type AiResponseNodeType = Node<AiResponseNodeData, 'aiResponse'>

export function AiResponseNode(props: NodeProps<AiResponseNodeType>) {
  const { data } = props
  const contentRef = useRef<HTMLDivElement>(null)
  const isPinnedRef = useRef(true)

  const focus = useCallback(() => {
    if (document.activeElement === contentRef.current) contentRef.current?.blur()
  }, [])

  const activate = useCallback(() => {
    contentRef.current?.focus({ preventScroll: true })
  }, [])

  const handleScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    isPinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < PIN_THRESHOLD_PX
  }

  useLayoutEffect(() => {
    const el = contentRef.current
    if (el && data.status === 'streaming' && isPinnedRef.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [data.text, data.status])

  const className =
    data.status === 'error' ? 'ai-response-node ai-response-node--error' : 'ai-response-node'

  return (
    <BaseNode
      {...props}
      className={className}
      focus={focus}
      activate={activate}
      render={({ isActivated }) => (
        <div
          ref={contentRef}
          onScroll={handleScroll}
          className={
            isActivated
              ? 'nodrag nowheel ai-response-node__content'
              : 'nodrag ai-response-node__content'
          }
          tabIndex={isActivated ? 0 : -1}
        >
          {data.status === 'streaming' && data.text === '' ? (
            <span className="ai-response-node__placeholder">Thinking…</span>
          ) : (
            data.text
          )}
          {data.status === 'error' && <div className="ai-response-node__error">{data.error}</div>}
        </div>
      )}
    />
  )
}
