import type { AppNode, NodeMode } from '../store/graphStore'
import { parseKeys } from './keys'
import type { KeyCombo } from './keys'
import type { Shortcut } from './types'

export type RegisteredShortcut = Shortcut & { combo: KeyCombo }

let registry: RegisteredShortcut[] = []

function comboId(c: KeyCombo): string {
  return [c.ctrl && 'ctrl', c.meta && 'meta', c.alt && 'alt', c.shift && 'shift', c.key]
    .filter(Boolean)
    .join('+')
}

function overlaps(a: Shortcut, b: Shortcut): boolean {
  if (a.scope !== b.scope) return false
  if (a.scope === 'global') return true
  if (a.nodeTypes && b.nodeTypes && !a.nodeTypes.some((t) => b.nodeTypes!.includes(t))) {
    return false
  }
  if (a.nodeModes && b.nodeModes && !a.nodeModes.some((m) => b.nodeModes!.includes(m))) {
    return false
  }
  return true
}

/** Registers shortcuts. Returns a function that unregisters them. */
export function registerShortcuts(shortcuts: Shortcut[]): () => void {
  const added = shortcuts.map((s) => ({ ...s, combo: parseKeys(s.keys) }))

  // Vite specific boolean. Will need to be changed if the bundler is changed
  if (import.meta?.env?.DEV) {
    for (const s of added) {
      for (const existing of registry) {
        if (existing.id === s.id) {
          console.warn(`[shortcuts] duplicate id "${s.id}"`)
        } else if (comboId(existing.combo) === comboId(s.combo) && overlaps(existing, s)) {
          console.warn(
            `[shortcuts] "${s.id}" and "${existing.id}" both bind "${s.keys}" in scope "${s.scope}"`,
          )
        }
      }
    }
  }

  registry = [...registry, ...added]
  return () => {
    registry = registry.filter((s) => !added.includes(s))
  }
}

export function getShortcuts(): readonly RegisteredShortcut[] {
  return registry
}

/** Shortcuts applicable for the given focused node & mode, in priority order (node first, then global). */
export function getApplicableShortcuts(
  activeNode: AppNode | null,
  nodeMode: NodeMode | null,
): RegisteredShortcut[] {
  const global = registry.filter((s) => s.scope === 'global')
  if (!activeNode) return global
  const node = registry.filter(
    (s) =>
      s.scope === 'node' &&
      (!s.nodeTypes || s.nodeTypes.includes(activeNode.type)) &&
      (!s.nodeModes || (nodeMode !== null && s.nodeModes.includes(nodeMode))),
  )
  return [...node, ...global]
}
