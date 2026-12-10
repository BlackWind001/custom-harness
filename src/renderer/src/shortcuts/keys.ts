export type KeyCombo = {
  key: string // lowercased event.key
  ctrl: boolean
  meta: boolean
  alt: boolean
  shift: boolean
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent)

const MODIFIERS = new Set(['mod', 'ctrl', 'meta', 'alt', 'shift'])

/** Parses 'Mod+Shift+Enter' style strings. Throws on malformed input. */
export function parseKeys(keys: string): KeyCombo {
  const parts = keys.split('+').map((p) => p.trim())
  // Allow a literal '+' key, e.g. 'Shift++'.
  if (keys.endsWith('++')) parts.splice(parts.length - 2, 2, '+')

  const combo: KeyCombo = { key: '', ctrl: false, meta: false, alt: false, shift: false }

  parts.forEach((raw, i) => {
    const part = raw.toLowerCase()
    const isLast = i === parts.length - 1
    if (!part) throw new Error(`Invalid shortcut keys "${keys}": empty segment`)

    if (!isLast) {
      if (!MODIFIERS.has(part)) {
        throw new Error(`Invalid shortcut keys "${keys}": unknown modifier "${raw}"`)
      }
      if (part === 'mod') combo[isMac ? 'meta' : 'ctrl'] = true
      else combo[part as 'ctrl' | 'meta' | 'alt' | 'shift'] = true
      return
    }

    if (MODIFIERS.has(part)) {
      throw new Error(`Invalid shortcut keys "${keys}": missing non-modifier key`)
    }
    combo.key = part
  })

  return combo
}

/** Exact match: every modifier must be in the expected state. */
export function matchesEvent(combo: KeyCombo, e: KeyboardEvent): boolean {
  return (
    e.key.toLowerCase() === combo.key &&
    e.ctrlKey === combo.ctrl &&
    e.metaKey === combo.meta &&
    e.altKey === combo.alt &&
    e.shiftKey === combo.shift
  )
}
