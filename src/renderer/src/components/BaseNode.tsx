import { useEffect, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Handle, Position, useReactFlow } from '@xyflow/react'
import type { Node, NodeProps } from '@xyflow/react'
import { useGraphStore } from '../store/graphStore'
import type { NodeMode } from '../store/graphStore'

const PAN_DURATION_MS = 200

export type BaseNodeRenderContext = {
  /** Current interaction mode of this node, or null when unfocused. */
  mode: NodeMode | null
  /** True when this node is in focus mode (the node shell holds focus). */
  isFocused: boolean
  /** True when this node is in activate mode (its panel is open). */
  isActivated: boolean
}

/**
 * Contract that every node variant's in-graph preview builds upon.
 *
 * `BaseNode` owns the outer node shell, connection handles, viewport panning,
 * and focus/activate state transitions, while each node variant provides its
 * concrete `render`. The activated view lives in the variant's panel (see
 * `nodes/registry.ts`), not in the graph.
 */
export type BaseNodeProps<TNode extends Node = Node> = NodeProps<TNode> & {
  /** Optional variant class name appended to the common `.base-node` shell. */
  className?: string
  /** Renders the variant's inner UI inside the node shell. */
  render: (ctx: BaseNodeRenderContext) => ReactNode
}

export function BaseNode<TNode extends Node = Node>({
  id,
  width,
  height,
  positionAbsoluteX,
  positionAbsoluteY,
  className,
  render,
}: BaseNodeProps<TNode>) {
  const shellRef = useRef<HTMLDivElement>(null)
  const { setCenter, getZoom } = useReactFlow()

  const mode = useGraphStore((s) => (s.focusedNodeId === id ? s.nodeMode : null))
  const pendingRequest = useGraphStore((s) =>
    s.pendingNodeRequest?.id === id ? s.pendingNodeRequest : null,
  )
  const setFocusedNode = useGraphStore((s) => s.setFocusedNode)
  const requestActivate = useGraphStore((s) => s.requestActivate)
  const consumePendingNodeRequest = useGraphStore((s) => s.consumePendingNodeRequest)

  // React Flow renders nodes with `visibility: hidden` until they are measured,
  // and hidden elements can't receive focus, so wait for dimensions.
  const isMeasured = (width ?? 0) > 0 && (height ?? 0) > 0

  const latestRef = useRef({ width, height, positionAbsoluteX, positionAbsoluteY, setCenter, getZoom })

  useLayoutEffect(() => {
    latestRef.current = { width, height, positionAbsoluteX, positionAbsoluteY, setCenter, getZoom }
  })

  useEffect(() => {
    if (!pendingRequest || !isMeasured) return

    const {
      width: w,
      height: h,
      positionAbsoluteX: x,
      positionAbsoluteY: y,
      setCenter: centerViewport,
      getZoom: currentZoom,
    } = latestRef.current

    if (pendingRequest.mode === 'focus') {
      // preventScroll stops the browser from scrolling React Flow's
      // overflow-hidden container, which would desync it from the viewport.
      shellRef.current?.focus({ preventScroll: true })
    }
    // In activate mode `NodePanel` opens and moves DOM focus into itself.
    setFocusedNode(id, pendingRequest.mode)

    if (pendingRequest.pan && w !== undefined && h !== undefined) {
      void centerViewport(x + w / 2, y + h / 2, {
        zoom: currentZoom(), // setCenter otherwise zooms to maxZoom
        duration: PAN_DURATION_MS,
      })
    }

    consumePendingNodeRequest(pendingRequest)
  }, [pendingRequest, isMeasured, id, setFocusedNode, consumePendingNodeRequest])

  const isFocused = mode === 'focus'
  const isActivated = mode === 'activate'
  const shellClassName = [
    'base-node',
    isFocused && 'base-node--focused',
    isActivated && 'base-node--activated',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      ref={shellRef}
      className={shellClassName}
      tabIndex={0}
      data-node-shell=""
      data-node-mode={mode ?? undefined}
      onDoubleClick={() => requestActivate(id, { pan: false })}
    >
      <Handle type="target" position={Position.Left} />
      {render({ mode, isFocused, isActivated })}
      <Handle type="source" position={Position.Right} />
    </div>
  )
}
