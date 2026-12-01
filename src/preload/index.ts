import { contextBridge } from 'electron'

// ponytail: empty bridge, add methods when the renderer needs main-process IPC
contextBridge.exposeInMainWorld('api', {})
