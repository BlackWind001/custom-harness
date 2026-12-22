import { BrowserWindow, ipcMain } from 'electron'
import { GRAPH_IPC_CHANNELS, isGraphCommand } from '../shared/graph'
import { dispatchGraphCommand, getGraph, onGraphEvent } from './graphStore'

/** Registers graph IPC handlers and broadcasts graph events to all windows. Call once. */
export function registerGraphIpc(): void {
  ipcMain.handle(GRAPH_IPC_CHANNELS.getSnapshot, () => getGraph())

  ipcMain.handle(GRAPH_IPC_CHANNELS.dispatch, (_event, command: unknown) => {
    if (!isGraphCommand(command)) {
      throw new Error(`Invalid graph command: ${JSON.stringify(command)}`)
    }
    return dispatchGraphCommand(command)
  })

  onGraphEvent((event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.webContents.isDestroyed()) {
        win.webContents.send(GRAPH_IPC_CHANNELS.event, event)
      }
    }
  })
}
