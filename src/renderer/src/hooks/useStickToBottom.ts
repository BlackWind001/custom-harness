import { useCallback, useLayoutEffect, useRef } from 'react'
import type { UIEvent } from 'react'

const PIN_THRESHOLD_PX = 24

/**
 * Keeps a scroll container pinned to its bottom while `enabled` and `content`
 * changes, unless the user has scrolled up away from the bottom.
 */
export function useStickToBottom<T extends HTMLElement>(enabled: boolean, content: unknown) {
  const ref = useRef<T>(null)
  const isPinnedRef = useRef(true)

  const onScroll = useCallback((e: UIEvent<T>) => {
    const el = e.currentTarget
    isPinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < PIN_THRESHOLD_PX
  }, [])

  useLayoutEffect(() => {
    const el = ref.current
    if (el && enabled && isPinnedRef.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [enabled, content])

  return { ref, onScroll }
}
