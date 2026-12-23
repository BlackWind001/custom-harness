import type { NodeTypes } from '@xyflow/react'
import { AiResponseNode, AiResponsePanel } from '../components/AiResponseNode'
import { TextInputNode, TextInputPanel } from '../components/TextInputNode'
import type { NodeDefinitions } from './types'

export const nodeDefinitions: NodeDefinitions = {
  textInput: {
    title: 'Text input',
    component: TextInputNode,
    panel: TextInputPanel,
  },
  aiResponse: {
    title: 'AI response',
    component: AiResponseNode,
    panel: AiResponsePanel,
  },
}

/** React Flow `nodeTypes`, derived from `nodeDefinitions`. Module-level so its identity is stable. */
export const nodeTypes = Object.fromEntries(
  Object.entries(nodeDefinitions).map(([type, definition]) => [type, definition.component]),
) as NodeTypes
