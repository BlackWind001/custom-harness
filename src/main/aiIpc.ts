import { ipcMain } from 'electron'
import { AI_IPC_CHANNELS, isAiSubmitRequest } from '../shared/ai'
import { submitAiTurn } from './aiService'

/** Registers AI IPC handlers in the main process. Call once. */
export function registerAiIpc(): void {
  ipcMain.handle(AI_IPC_CHANNELS.submit, (_event, request: unknown) => {
    if (!isAiSubmitRequest(request)) {
      throw new Error(`Invalid AI submit request: ${JSON.stringify(request)}`)
    }
    return submitAiTurn(request)
  })
}
