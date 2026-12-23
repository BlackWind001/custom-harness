import type { ComponentType } from 'react'
import type { NodeProps } from '@xyflow/react'
import type { AppNode } from '../store/graphStore'

/** Props passed to a node type's panel view while that node is activated. */
export type NodePanelProps<TNode extends AppNode = AppNode> = {
  id: string
  data: TNode['data']
}

/**
 * Everything the workbench needs to know about a node type.
 *
 * - `component` is the compact preview rendered inside the graph.
 * - `panel` is the full view rendered in the floating side panel while the node
 *   is activated. The element that should receive focus when the panel opens can
 *   be marked with a `data-autofocus` attribute; otherwise the panel itself is focused.
 */
export type NodeDefinition<TNode extends AppNode> = {
  /** Human-readable name shown in the panel header. */
  title: string
  component: ComponentType<NodeProps<TNode>>
  panel: ComponentType<NodePanelProps<TNode>>
}

/** One definition per node type. Adding a node type without a definition is a type error. */
export type NodeDefinitions = {
  [K in AppNode['type']]: NodeDefinition<Extract<AppNode, { type: K }>>
}
