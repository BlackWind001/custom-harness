import { navigateNode } from '../actions/navigateNode'
import { submitNode } from '../actions/submitNode'
import { useGraphStore } from '../store/graphStore'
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

/** Shortcuts available while a node is focused or activated. */
export const nodeShortcuts: Shortcut[] = [
  {
    id: 'node.activate',
    keys: 'Enter',
    scope: 'node',
    description: 'Activate the focused node',
    nodeModes: ['focus'],
    run: ({ activeNodeId }) => {
      if (activeNodeId) useGraphStore.getState().requestActivate(activeNodeId, { pan: false })
    },
  },
  {
    id: 'node.focus',
    keys: 'Escape',
    scope: 'node',
    description: 'Return node to focus mode',
    nodeModes: ['activate'],
    allowInEditable: true,
    run: ({ activeNodeId }) => {
      if (activeNodeId) useGraphStore.getState().requestFocus(activeNodeId, { pan: false })
    },
  },
  {
    id: 'node.navigateParent',
    keys: 'ArrowLeft',
    scope: 'node',
    description: 'Focus parent node',
    nodeModes: ['focus'],
    run: ({ activeNodeId }) => {
      if (activeNodeId) navigateNode(activeNodeId, 'left')
    },
  },
  {
    id: 'node.navigateFirstChild',
    keys: 'ArrowRight',
    scope: 'node',
    description: 'Focus first child node',
    nodeModes: ['focus'],
    run: ({ activeNodeId }) => {
      if (activeNodeId) navigateNode(activeNodeId, 'right')
    },
  },
  {
    id: 'node.navigateSiblingAbove',
    keys: 'ArrowUp',
    scope: 'node',
    description: 'Focus sibling node above',
    nodeModes: ['focus'],
    run: ({ activeNodeId }) => {
      if (activeNodeId) navigateNode(activeNodeId, 'up')
    },
  },
  {
    id: 'node.navigateSiblingBelow',
    keys: 'ArrowDown',
    scope: 'node',
    description: 'Focus sibling node below',
    nodeModes: ['focus'],
    run: ({ activeNodeId }) => {
      if (activeNodeId) navigateNode(activeNodeId, 'down')
    },
  },
  {
    id: 'node.submit',
    keys: 'Shift+Enter',
    scope: 'node',
    description: 'Submit the node',
    nodeTypes: ['textInput'],
    allowInEditable: true,
    // Only submit once something has been typed.
    when: ({ activeNode }) =>
      activeNode?.type === 'textInput' && activeNode.data.value.trim() !== '',
    run: ({ activeNodeId }) => {
      if (activeNodeId) submitNode(activeNodeId)
    },
  },
]
