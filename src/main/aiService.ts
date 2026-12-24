import { randomUUID } from 'node:crypto'
import { createAnthropic } from '@ai-sdk/anthropic'
import { stepCountIs, streamText, type ModelMessage } from 'ai'
import type { AiSubmitRequest, AiSubmitResult } from '../shared/ai'
import type { DomainEdge, DomainNode } from '../shared/graph'
import { createAgentTools } from './agentTools'
import { dispatchGraphCommand, getGraph, onGraphEvent } from './graphStore'
import { getDefaultWorkspace } from './sandboxConfig'
import { ensureSandboxManager } from './sandboxService'

const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-6'
const MAX_AGENT_STEPS = 25
const STREAM_FLUSH_INTERVAL_MS = 50

/**
 * Walks all ancestors of `targetNodeId` in cycle-safe topological order and
 * converts non-empty nodes into AI messages.
 */
function buildConversationMessages(
  nodes: readonly DomainNode[],
  edges: readonly Pick<DomainEdge, 'source' | 'target'>[],
  targetNodeId: string,
): ModelMessage[] {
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

  const messages: ModelMessage[] = []
  for (const node of orderedNodes) {
    if (node.type === 'textInput') {
      if (node.data.value.trim() !== '') {
        messages.push({ role: 'user', content: node.data.value })
      }
    } else if (node.type === 'aiResponse') {
      if (node.data.messages.length > 0) {
        messages.push(...node.data.messages)
      } else if (node.data.text.trim() !== '') {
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

/** Separates text from different steps with a blank line. */
function joinSteps(text: string, nextStepText: string): string {
  if (text === '') return nextStepText
  return `${text.replace(/\n+$/, '')}\n\n${nextStepText.replace(/^\n+/, '')}`
}

/**
 * Adds an `aiResponse` child node connected from `request.sourceNodeId` and runs the
 * agent for up to `MAX_AGENT_STEPS` steps, running tools and streaming text into the
 * node via graph events. Spawns an empty child `textInput` node once it finishes cleanly.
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
      data: { text: '', status: 'streaming', error: null, messages: [] },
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

    // Start the sandbox up front: a failure inside a tool call would go to the model,
    // which would keep retrying, instead of failing the turn.
    await ensureSandboxManager()

    const modelId = process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL
    const anthropic = createAnthropic({ apiKey })

    const result = streamText({
      model: anthropic(modelId),
      messages,
      tools: createAgentTools(getDefaultWorkspace()),
      stopWhen: stepCountIs(MAX_AGENT_STEPS),
      abortSignal: abortController.signal,
    })

    let startsNewStep = false
    for await (const part of result.fullStream) {
      if (part.type === 'text-delta') {
        if (part.text === '') continue
        text = startsNewStep ? joinSteps(text, part.text) : text + part.text
        startsNewStep = false
        if (Date.now() - lastFlushAt >= STREAM_FLUSH_INTERVAL_MS) flush()
      } else if (part.type === 'finish-step') {
        startsNewStep = true
      } else if (part.type === 'error') {
        throw part.error
      }
    }

    if (abortController.signal.aborted) {
      return { responseNodeId, followUpNodeId: null, status: 'aborted' }
    }

    // Still wanting to call tools at the end means the step limit cut the agent off.
    if ((await result.finishReason) === 'tool-calls') {
      text = joinSteps(text, `Stopped after ${MAX_AGENT_STEPS} steps.`)
    }
    const { messages: responseMessages } = await result.response

    dispatchGraphCommand({
      type: 'updateNodeData',
      id: responseNodeId,
      data: { text, status: 'done', error: null, messages: responseMessages },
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
