import type { AiBridgeApi } from './ai'
import type { GraphBridgeApi } from './graph'

/** The API the preload script exposes to the renderer as `window.api`. */
export type RendererApi = {
  graph: GraphBridgeApi
  ai: AiBridgeApi
}
