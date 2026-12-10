import { useEffect } from 'react'
import { Workbench } from './components/Workbench'
import { globalShortcuts, nodeShortcuts } from './shortcuts/definitions'
import { registerShortcuts } from './shortcuts/registry'
import { useShortcutListener } from './shortcuts/useShortcutListener'

export function App() {
  useEffect(() => registerShortcuts([...nodeShortcuts, ...globalShortcuts]), [])
  useShortcutListener()

  return <Workbench />
}
