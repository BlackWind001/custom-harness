import { useLayoutEffect, useRef } from 'react'
import type { ComponentType } from 'react'
import { nodeDefinitions } from '../nodes/registry'
import type { NodePanelProps } from '../nodes/types'
import { useGraphStore } from '../store/graphStore'
import { selectActivatedNode } from '../store/selectors'

/**
 * Floating panel on the right that shows the activated node's panel view.
 *
 * It is mounted only while a node is in activate mode. DOM focus inside the
 * panel keeps that node activated (see `Workbench`), and leaving activate mode
 * (Escape, the close button, focusing a node in the graph) closes it.
 */
export function NodePanel() {
  const node = useGraphStore(selectActivatedNode)
  const requestFocus = useGraphStore((s) => s.requestFocus)
  const panelRef = useRef<HTMLElement>(null)
  const nodeId = node?.id ?? null

  // Move focus into the panel when it opens for a node.
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel || panel.contains(document.activeElement)) return
    const target = panel.querySelector<HTMLElement>('[data-autofocus]') ?? panel
    target.focus({ preventScroll: true })
    if (target instanceof HTMLTextAreaElement) {
      const end = target.value.length
      target.setSelectionRange(end, end)
    }
  }, [nodeId])

  if (!node) return null

  const definition = nodeDefinitions[node.type]
  // The definition is looked up by `node.type`, so its panel accepts this node's data.
  const Panel = definition.panel as ComponentType<NodePanelProps>

  return (
    <aside
      ref={panelRef}
      className="node-panel"
      data-node-panel=""
      data-node-id={node.id}
      // Clicks on non-focusable parts of the panel land focus here, keeping the node activated.
      tabIndex={-1}
      aria-label={definition.title}
    >
      <header className="node-panel__header">
        <span className="node-panel__title">{definition.title}</span>
        <button
          type="button"
          className="node-panel__close"
          onClick={() => requestFocus(node.id, { pan: false })}
          aria-label="Close panel"
          title="Close (Esc)"
        >
          ×
        </button>
      </header>
      <div className="node-panel__body">
        <Panel key={node.id} id={node.id} data={node.data} />
      </div>
    </aside>
  )
}
