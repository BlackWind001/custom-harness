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
export const nodeShortcuts: Shortcut[] = []
