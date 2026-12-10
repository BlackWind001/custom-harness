import { useEffect, useRef } from 'react'
import { Handle, Position, useReactFlow } from '@xyflow/react'
import type { Node, NodeProps } from '@xyflow/react'
import { useGraphStore } from '../store/graphStore'

export type TextInputNodeData = {
  value: string
}

export type TextInputNodeType = Node<TextInputNodeData, 'textInput'>

const PAN_DURATION_MS = 200

export function TextInputNode({
  id,
  data,
  width,
  height,
  positionAbsoluteX,
  positionAbsoluteY,
}: NodeProps<TextInputNodeType>) {
  const updateNodeData = useGraphStore((s) => s.updateNodeData)
  const consumePendingFocus = useGraphStore((s) => s.consumePendingFocus)
  const shouldFocus = useGraphStore((s) => s.pendingFocusNodeId === id)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const { setCenter, getZoom } = useReactFlow()

  // React Flow renders nodes with `visibility: hidden` until they are measured,
  // and hidden elements can't receive focus, so wait for dimensions.
  const isMeasured = (width ?? 0) > 0 && (height ?? 0) > 0

  useEffect(() => {
    if (!shouldFocus || !isMeasured) return
    // preventScroll stops the browser from scrolling React Flow's
    // overflow-hidden container, which would desync it from the viewport.
    // We pan the viewport to the node ourselves instead.
    inputRef.current?.focus({ preventScroll: true })
    void setCenter(positionAbsoluteX + width! / 2, positionAbsoluteY + height! / 2, {
      zoom: getZoom(), // setCenter otherwise zooms to maxZoom
      duration: PAN_DURATION_MS,
    })
    consumePendingFocus(id)
    // Positions are read at focus time only; moving the node later shouldn't re-pan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldFocus, isMeasured, id, consumePendingFocus])

  return (
    <div className="text-input-node">
      <Handle type="target" position={Position.Left} />
      <textarea
        ref={inputRef}
        className="nodrag nowheel text-input-node__input"
        value={data.value}
        onChange={(e) => updateNodeData(id, { value: e.target.value })}
        placeholder="Enter text..."
      />
      <Handle type="source" position={Position.Right} />
    </div>
  )
}
