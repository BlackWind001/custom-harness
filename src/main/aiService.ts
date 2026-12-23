import { randomUUID } from 'node:crypto'
import { createAnthropic } from '@ai-sdk/anthropic'
import { streamText } from 'ai'
import type { AiSubmitRequest, AiSubmitResult } from '../shared/ai'
import type { DomainEdge, DomainNode } from '../shared/graph'
import { dispatchGraphCommand, getGraph, onGraphEvent } from './graphStore'

const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-6'
const STREAM_FLUSH_INTERVAL_MS = 50

type AiMessage = {
  role: 'user' | 'assistant'
  content: string
}

/**
 * Walks all ancestors of `targetNodeId` in cycle-safe topological order and
 * converts non-empty nodes into AI messages.
 */
function buildConversationMessages(
  nodes: readonly DomainNode[],
  edges: readonly Pick<DomainEdge, 'source' | 'target'>[],
  targetNodeId: string,
): AiMessage[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  if (!nodeById.has(targetNodeId)) return []

  const incomingByTarget = new Map<string, string[]>()
  for (const edge of edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue
    const parents = incomingByTarget.get(edge.target)
    if (parents) {
      parents.push(edge.source)
    } else {
      incomingByTarget.set(edge.target, [edge.source])
    }
  }

  const visited = new Set<string>()
  const orderedNodes: DomainNode[] = []

  const visit = (id: string): void => {
    if (visited.has(id)) return
    visited.add(id)
    for (const parentId of incomingByTarget.get(id) ?? []) {
      visit(parentId)
    }
    const node = nodeById.get(id)
    if (node) orderedNodes.push(node)
  }

  visit(targetNodeId)

  const messages: AiMessage[] = []
  for (const node of orderedNodes) {
    if (node.type === 'textInput') {
      if (node.data.value.trim() !== '') {
        messages.push({ role: 'user', content: node.data.value })
      }
    } else if (node.type === 'aiResponse') {
      if (node.data.text.trim() !== '') {
        messages.push({ role: 'assistant', content: node.data.text })
      }
    }
  }

  return messages
}

function formatAiError(err: unknown): string {
  if (err instanceof Error && err.message.trim() !== '') {
    return err.message
  }
  if (typeof err === 'string' && err.trim() !== '') {
    return err
  }
  return 'Failed to generate AI response.'
}

/**
 * Adds an `aiResponse` child node connected from `request.sourceNodeId`, streams
 * tokens from Anthropic into it via graph events, and spawns an empty child
 * `textInput` node once streaming finishes cleanly.
 */
export async function submitAiTurn(request: AiSubmitRequest): Promise<AiSubmitResult> {
  const { sourceNodeId, responseNodeId } = request
  const { nodes, edges } = getGraph()

  if (!nodes.some((n) => n.id === sourceNodeId) || nodes.some((n) => n.id === responseNodeId)) {
    return { responseNodeId, followUpNodeId: null, status: 'aborted' }
  }

  const messages = buildConversationMessages(nodes, edges, sourceNodeId)
  if (messages.length === 0) {
    return { responseNodeId, followUpNodeId: null, status: 'aborted' }
  }

  dispatchGraphCommand({
    type: 'addNode',
    node: {
      id: responseNodeId,
      type: 'aiResponse',
      data: { text: '', status: 'streaming', error: null },
    },
    connectFrom: sourceNodeId,
  })

  const abortController = new AbortController()
  const unsubscribeRemoval = onGraphEvent((event) => {
    if (event.type === 'elementsRemoved' && event.nodeIds.includes(responseNodeId)) {
      abortController.abort()
    }
  })

  let text = ''
  let lastFlushAt = 0
  const flush = (): void => {
    // REVIEW: This is sending the entire text every 50ms.
    // Ideally, we can probably send only the stuff that needs to be appended.
    // Later, once the entire response has streamed, we can sync the entire text.
    // This is going to be a problem once I start handling multiple graphs and also when the conversations
    // get long.
    // TODO: Fix this.
    dispatchGraphCommand({ type: 'updateNodeData', id: responseNodeId, data: { text } })
    lastFlushAt = Date.now()
  }

  try {
    const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
    if (!apiKey) {
      throw new Error(
        'ANTHROPIC_API_KEY is not set. Export it in your shell or add it to a .env file.',
      )
    }

    const modelId = process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL
    const anthropic = createAnthropic({ apiKey })

    const result = streamText({
      model: anthropic(modelId),
      messages,
      abortSignal: abortController.signal,
    })

    for await (const part of result.fullStream) {
      if (part.type === 'text-delta') {
        text += part.text
        if (Date.now() - lastFlushAt >= STREAM_FLUSH_INTERVAL_MS) flush()
      } else if (part.type === 'error') {
        throw part.error
      }
    }

    if (abortController.signal.aborted) {
      return { responseNodeId, followUpNodeId: null, status: 'aborted' }
    }

    dispatchGraphCommand({
      type: 'updateNodeData',
      id: responseNodeId,
      data: { text, status: 'done', error: null },
    })

    const followUpNodeId = randomUUID()
    dispatchGraphCommand({
      type: 'addNode',
      node: { id: followUpNodeId, type: 'textInput', data: { value: '' } },
      connectFrom: responseNodeId,
    })

    return { responseNodeId, followUpNodeId, status: 'done' }
  } catch (err) {
    if (abortController.signal.aborted) {
      return { responseNodeId, followUpNodeId: null, status: 'aborted' }
    }

    dispatchGraphCommand({
      type: 'updateNodeData',
      id: responseNodeId,
      data: { text, status: 'error', error: formatAiError(err) },
    })
    return { responseNodeId, followUpNodeId: null, status: 'error' }
  } finally {
    unsubscribeRemoval()
  }
}
