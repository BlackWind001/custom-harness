import { useEffect } from 'react'
import { useGraphStore } from '../store/graphStore'
import { selectActiveNode, selectNodeMode } from '../store/selectors'
import { matchesEvent } from './keys'
import { getApplicableShortcuts } from './registry'
import type { ShortcutContext } from './types'

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  )
}

function handleKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.defaultPrevented) return

  const state = useGraphStore.getState()
  const activeNode = selectActiveNode(state)
  const nodeMode = selectNodeMode(state)
  const ctx: ShortcutContext = {
    event,
    activeNodeId: activeNode?.id ?? null,
    activeNode,
    nodeMode,
  }
  const editable = isEditable(event.target)

  const match = getApplicableShortcuts(activeNode, nodeMode).find(
    (s) =>
      matchesEvent(s.combo, event) &&
      (!editable || s.allowInEditable) &&
      (!s.when || s.when(ctx)),
  )
  if (!match) return

  if (match.preventDefault !== false) event.preventDefault()
  match.run(ctx)
}

/** Installs the single app-wide keydown listener. Mount once, in <App/>. */
export function useShortcutListener(): void {
  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])
}
