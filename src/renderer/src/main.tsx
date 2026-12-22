import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'
import { initGraphSync } from './store/graphStore'

const stopGraphSync = initGraphSync()
// Drop the IPC subscription when this module is hot-replaced, so listeners don't pile up.
import.meta.hot?.dispose(stopGraphSync)

const root = document.getElementById('root')
if (root === null) {
  throw new Error('Root element #root not found')
}

createRoot(root).render(<App />)
