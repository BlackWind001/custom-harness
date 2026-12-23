import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { AI_IPC_CHANNELS } from '../shared/ai'
import type { RendererApi } from '../shared/api'
import { GRAPH_IPC_CHANNELS, type GraphEvent } from '../shared/graph'

const api: RendererApi = {
  graph: {
    getSnapshot: () => ipcRenderer.invoke(GRAPH_IPC_CHANNELS.getSnapshot),
    dispatch: (command) => ipcRenderer.invoke(GRAPH_IPC_CHANNELS.dispatch, command),
    onEvent: (listener) => {
      const handler = (_event: IpcRendererEvent, graphEvent: GraphEvent) => listener(graphEvent)
      ipcRenderer.on(GRAPH_IPC_CHANNELS.event, handler)
      return () => {
        ipcRenderer.removeListener(GRAPH_IPC_CHANNELS.event, handler)
      }
    },
  },
  ai: {
    submit: (request) => ipcRenderer.invoke(AI_IPC_CHANNELS.submit, request),
  },
}

contextBridge.exposeInMainWorld('api', api)
