import { useCallback, useRef } from 'react'
import type { Node, NodeProps } from '@xyflow/react'
import type { TextInputNodeData } from '../../../shared/graph'
import { useGraphStore } from '../store/graphStore'
import { BaseNode } from './BaseNode'

export type TextInputNodeType = Node<TextInputNodeData, 'textInput'>

export function TextInputNode(props: NodeProps<TextInputNodeType>) {
  const { id, data } = props
  const updateNodeData = useGraphStore((s) => s.updateNodeData)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const focus = useCallback(() => {
    if (document.activeElement === inputRef.current) {
      inputRef.current?.blur()
    }
  }, [])

  const activate = useCallback(() => {
    const el = inputRef.current
    if (!el) return
    const wasActive = document.activeElement === el
    el.focus({ preventScroll: true })
    if (!wasActive) {
      const end = el.value.length
      el.setSelectionRange(end, end)
    }
  }, [])

  return (
    <BaseNode
      {...props}
      className="text-input-node"
      focus={focus}
      activate={activate}
      render={({ isActivated }) => (
        <textarea
          ref={inputRef}
          className={
            isActivated ? 'nodrag nowheel text-input-node__input' : 'nodrag text-input-node__input'
          }
          value={data.value}
          tabIndex={isActivated ? 0 : -1}
          onChange={(e) => updateNodeData(id, { value: e.target.value })}
          placeholder="Enter text..."
        />
      )}
    />
  )
}
