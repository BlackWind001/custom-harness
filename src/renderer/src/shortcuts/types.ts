import type { AppNode, NodeMode } from '../store/graphStore'

export type ShortcutScope = 'global' | 'node'

export type ShortcutContext = {
  event: KeyboardEvent
  activeNodeId: string | null
  activeNode: AppNode | null
  nodeMode: NodeMode | null
}

export type Shortcut = {
  /** Unique id, e.g. 'node.submit'. */
  id: string
  /** Key combo, e.g. 'Enter', 'Shift+Enter', 'Mod+K'. `Mod` = Cmd on macOS, Ctrl elsewhere. */
  keys: string
  scope: ShortcutScope
  description: string
  /** Node scope only: restrict to these node types. Omit for all types. */
  nodeTypes?: AppNode['type'][]
  /** Node scope only: restrict to these interaction modes ('focus' | 'activate'). Omit for both. */
  nodeModes?: NodeMode[]
  /** Fire even when the event target is an input/textarea/contenteditable. Default false. */
  allowInEditable?: boolean
  /** Call event.preventDefault() when the shortcut runs. Default true. */
  preventDefault?: boolean
  /** Extra runtime condition. */
  when?: (ctx: ShortcutContext) => boolean
  run: (ctx: ShortcutContext) => void
}
