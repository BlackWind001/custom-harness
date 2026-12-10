import { submitNode } from '../actions/submitNode'
import type { Shortcut } from './types'

/** Shortcuts available when no node shortcut claims the key. */
export const globalShortcuts: Shortcut[] = [
  {
    id: 'global.save',
    keys: 'Mod+S',
    scope: 'global',
    description: 'Save',
    allowInEditable: true,
    run: ({ activeNodeId }) => {
      console.log('[shortcuts] Mod+S pressed', { activeNodeId })
    },
  },
]

/** Shortcuts available while a node is active. */
export const nodeShortcuts: Shortcut[] = [
  {
    id: 'node.submit',
    keys: 'Shift+Enter',
    scope: 'node',
    description: 'Submit the node',
    nodeTypes: ['textInput'],
    allowInEditable: true,
    // Only submit once something has been typed.
    when: ({ activeNode }) => !!activeNode && activeNode.data.value.trim() !== '',
    run: ({ activeNodeId }) => {
      if (activeNodeId) submitNode(activeNodeId)
    },
  },
]
