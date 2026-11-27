---
name: GUI Agent Harness
overview: "Desktop GUI agent harness: Electron + React Flow. A conversation is a graph of message nodes. Workbench comes first; context bar and sidebar come after."
todos:
  - id: scaffold
    content: Scaffold Electron + React + React Flow app
    status: pending
  - id: model
    content: Implement Graph/MessageNode model + in-memory GraphStore
    status: pending
  - id: render
    content: Derive React Flow nodes/edges from graph (dagre/elkjs auto-layout); user input + AI output node components
    status: pending
  - id: stream
    content: ChatChannel/ChatService streaming (append + final), auto-spawn user node on finish
    status: pending
  - id: cancel-retry
    content: Cancel button (AbortSignal) + retry on errored AI node (same node)
    status: pending
  - id: providers
    content: LLMProvider interface + AiSdkProvider (Anthropic, OpenAI), curated model list; /model dropdown
    status: pending
  - id: keys
    content: Settings modal (keys + default model) + safeStorage store in userData (main only)
    status: pending
  - id: nav
    content: Keyboard navigation
    status: pending
  - id: cap
    content: Node size cap
    status: pending
  - id: contextbar
    content: Context bar (secondary)
    status: pending
  - id: sidebar
    content: Sidebar (secondary)
    status: pending
isProject: false
---

# GUI Agent Harness - Living Plan

## 1. Stack
- Electron (main + renderer), React, React Flow (`@xyflow/react`)
- AI: Vercel AI SDK core, running in main (see 4a, 4b)
- Providers: Anthropic, OpenAI, behind an `LLMProvider` interface (AI SDK implementation) (4g)
- Keys: Electron `safeStorage`, main only (4h)
- Layout: dagre or elkjs auto-layout, left-to-right
- Persistence: in-memory for v1 (graphs). Only keys and settings go to a file (4h)
- Open: state lib (zustand fits React Flow well)

## 2. UI Layout

```mermaid
flowchart LR
    Sidebar["Sidebar (secondary): graph list"] --> Workbench
    Workbench["Workbench (primary): React Flow canvas"] --> ContextBar
    ContextBar["Context Bar (secondary): full view of selected node"]
    GraphStore[(GraphStore)] --> Sidebar
    GraphStore --> Workbench
    Workbench -->|selectedNodeId| ContextBar
```

## 3. Data Model

Your hashmap idea is correct. Strictly speaking it's a **tree**, not a linked list (forks = multiple children). The usual way to store it is a normalized adjacency map.

```ts
type MessageNode = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  parentId: string | null;   // keep it: needed for Left-arrow nav + building API history
  childIds: string[];        // ordered; >1 = fork
  status: NodeStatus;        // see 4d
  error?: string;
  model?: ModelRef;          // user node: model for the next AI child (editable)
                             // AI node: model that actually generated it (see 4g)
  createdAt: number;
};

type Graph = {
  id: string;
  title: string;
  rootId: string;            // separate field, not a "root" key inside the map
  nodes: Record<string, MessageNode>;
  activeChildId?: Record<string, string>; // last-visited child per fork (for nav)
  createdAt: number;
  updatedAt: number;
};

type GraphStore = { graphs: Record<string, Graph> };   // in-memory for v1
```

Notes:
- `parentId` is **not optional in practice**. The API call needs history = walk parent pointers from the current node to the root. Left-arrow needs it too.
- React Flow wants `nodes[]` and `edges[]` arrays. **Derive** them from `Graph.nodes`, don't store them twice. Edges = `parentId -> id`.
- Positions: auto-layout (dagre/elkjs) computed from the tree. No stored `x,y`.

```mermaid
flowchart LR
    root["U: root"] --> a1["AI"]
    a1 --> u2["U"]
    a1 --> u2b["U (fork)"]
    u2 --> a2["AI"]
    u2b --> a2b["AI"]
```

### 3a. Node Rules (strict alternation)
- A node's children are always the opposite role: `user -> assistant`, `assistant -> user`.
- Root: always a user node.
- Fork from an AI node: alternate user prompts (siblings are user nodes).
- Fork from a user node: an additional AI response to the same prompt (siblings are AI nodes).
- Up/Down navigation is identical in both cases (moves between siblings).
- When an AI node ends `ready` or `aborted`, an empty user node (`idle`) auto-spawns as its child and inherits the model. On `error`, nothing spawns.
- Retry on an `error` or `aborted` AI node: **reuses the same node**. Content and error are cleared, the status goes back to `submitted`, and it gets the user node's current model.
  - If an `aborted` node already has an auto-spawned user child, retrying it keeps that child only if it is still empty (`idle`). Otherwise the retry has to fork (Q23).

## 4. Workbench Engine

### 4a. AI SDK choice
- **Vercel AI SDK core (`ai` + `@ai-sdk/<provider>`)**: recommended. Provider-agnostic `streamText`, typed stream parts, abort support, tools/agent loop built in (relevant for 4i, post-v1).
- Use **core only** (`streamText`). Skip `useChat`/UI hooks: they assume a linear message array + HTTP transport, which doesn't fit our tree.
- Alternatives:
  - LangChain.js: heavy, too much abstraction.
  - OpenRouter: one API for all models, but it's a service, not a library, and it pairs fine with the AI SDK anyway.
  - TanStack AI / pi-ai: newer and smaller ecosystems.

### 4b. Main vs Renderer: suggest **Main**
Reasons, in order of weight:
1. **API keys.** A renderer is a web page. Keys there are readable via devtools or any XSS, and we will render LLM-generated markdown, so XSS is a real surface.
2. **Agent harness future.** Tools like file system, shell and MCP need Node anyway. Putting the SDK in main avoids a later migration.
3. **CORS.** Some providers block browser-origin calls or need opt-in headers. Node has no CORS.
4. **Survives renderer reload.** In-flight requests aren't killed by a refresh or HMR.

Renderer's only win: no IPC. That is outweighed.

### 4c. Channel abstraction
**Goal:** no scattered `ipcRenderer.*` calls. Every communication goes through a dedicated class or instance.

- **Preload:** expose **one generic transport** only, e.g. `window.ipc = { invoke, send, on }`. This is not per-domain. `window` is unavoidable here (`contextBridge`).
- **Renderer:** one class per communication (e.g. `ChatChannel`, static methods or a singleton). It's the only thing that calls `window.ipc`. The store and components import the class.
- **Main:** a mirror class per communication (`ChatService`) that owns its `ipcMain` handlers.
- **Shared typed channel map** (`channels.ts`), imported by all three sides. Channel names and payload types are defined once, so there are no stringly-typed calls.
- **Security:** preload rejects any channel not in the map. A generic `invoke` with no allowlist lets compromised renderer code hit any handler.

**Which primitive to use:**
- Request/response (start, abort, load graph): `ipcRenderer.invoke` + `ipcMain.handle`. It's promise-based and errors propagate. Prefer this over `send`.
- Main-to-renderer push (stream deltas): `webContents.send` + `ipcRenderer.on`. Cheap one-way events.
- Stream events carry `nodeId`. `ChatChannel` holds one `ipcRenderer.on` listener and dispatches to per-node handlers. No `MessagePort`.

```mermaid
flowchart LR
    Comp["Store / Components"] --> Svc["ChatChannel"]
    Svc --> Transport["window.ipc (generic, allowlisted)"]
    Transport --> MainSvc["Main: ChatService"]
    Channels["channels.ts (typed map)"] -.-> Svc
    Channels -.-> Transport
    Channels -.-> MainSvc
```

### 4d. Node status (built on SDK types)
```ts
// Own type, mirroring the AI SDK's ChatStatus ('submitted' | 'streaming' | 'ready' | 'error').
// Not imported from the SDK; AiSdkProvider maps to it (4g).
type NodeStatus = 'idle' | 'submitted' | 'streaming' | 'ready' | 'error' | 'aborted'; // idle = unsent user draft
```
- `submitted`: sent, waiting for the first token
- `streaming`: receiving text deltas
- `ready`: finished
- `error`: show the error on that AI node, with a retry action (same node)
- `aborted`: user cancelled. Partial content is kept.

**Cancel:** a stop button on `submitted`/`streaming` AI nodes. `ChatChannel.abort(nodeId)` goes to `ChatService`, which aborts that node's `AbortController`. The status becomes `aborted`.

### 4e. Request lifecycle

```mermaid
sequenceDiagram
    participant Node as UserInputNode
    participant Store as GraphStore
    participant Bridge as "ChatChannel (over preload bridge)"
    participant Main as "Main: ChatService"
    participant SDK as "LLMProvider"
    Node->>Store: send(userNodeId)
    Store->>Store: create AI child, status=submitted
    Store->>Bridge: start(aiNodeId, history root to user node)
    Bridge->>Main: start
    Main->>SDK: stream(model, history, signal)
    alt error
        SDK-->>Main: error
        Main-->>Store: error(aiNodeId, err)
    else stream
        loop deltas
            SDK-->>Main: text-delta
            Main->>Main: buffer += delta (original copy)
            Main-->>Store: append(seq, delta)
        end
        Main-->>Store: final(fullText, finishReason, usage)
        Store->>Store: replace content, status=ready
        Store->>Store: auto-spawn empty user child (inherits model)
    end
```

### 4f. Review: your append + final "update" design
- Agree with the design. Main holds the original copy, sends `append` deltas, and the final event reconciles.
- Electron IPC is ordered and doesn't drop messages, so the final update is a cheap safety net, not a necessity. Keep it.
- Add a **`seq` number** to each append. The store can detect a gap and ignore further appends until the final event, so you never show corrupted text.
- Inside the renderer, "append vs full copy" doesn't matter. Store and component share memory, so passing the full string costs nothing. The append-only design only matters **across IPC**, where data gets serialized.
- **Batch deltas.** Token rate can exceed the frame rate, so flush to the store once per animation frame (or every ~16ms) to avoid a React re-render per token.

### 4g. Providers and Models
Providers for v1: Anthropic, OpenAI. The design must stay provider-universal.

**Abstraction:** ChatService talks only to `LLMProvider`. The AI SDK is an implementation detail behind it, which makes it the single swap point.
```ts
type ModelRef = { provider: string; modelId: string };   // e.g. { provider: 'anthropic', modelId: '...' }

interface LLMProvider {
  listModels(): Promise<ModelInfo[]>;
  stream(req: { model: ModelRef; history: Msg[]; signal: AbortSignal }): AsyncIterable<StreamEvent>;
}
```
- v1 implementation: `AiSdkProvider`. It wraps `streamText` + the provider registry and covers both Anthropic and OpenAI, so one class serves all providers.
- `StreamEvent`, `NodeStatus`, `Msg` and `ModelInfo` are **our own types**, modelled on the AI SDK's (4d). No AI SDK type leaks past the provider. That's what makes the swap real.
- Adding a provider means registering one more `@ai-sdk/<provider>` inside `AiSdkProvider`. Swapping the SDK means writing a new `LLMProvider` implementation, and nothing else changes.
- `listModels()` returns a **curated static list** per provider, filtered to providers that have keys.

```mermaid
flowchart LR
    ChatService --> LLMProvider["LLMProvider (interface)"]
    LLMProvider --> AiSdkProvider["AiSdkProvider (v1)"]
    AiSdkProvider --> Anthropic["@ai-sdk/anthropic"]
    AiSdkProvider --> OpenAI["@ai-sdk/openai"]
```

**Model on nodes:**
- Changing a leaf user node's model: the next AI child uses that model.
- Changing a non-leaf user node's model, or resubmitting: a new AI sibling (fork) gets generated with the user node's current model.
- No deletion for now.
- `model` is also stamped on **AI nodes** (the model that generated them).
- Root user node: gets the **global default model** from settings.
- Every other user node **inherits** from the nearest ancestor user node.
- `/model` slash command inside the user input node: opens a dropdown of `listModels()`.

```mermaid
flowchart LR
    U1["U1 (model: A)"] --> AI1["AI (gen by A)"]
    U1 -->|"model changed to B, non-leaf: fork"| AI1b["AI (gen by B)"]
    AI1 --> U2["U2 (inherits A)"]
    AI1b --> U2b["U2' (inherits B)"]
```

### 4h. API Keys and Settings
- A settings modal, with its CTA in the sidebar (so a minimal sidebar is now needed earlier). It holds one key field per provider and the **global default model**.
- Main encrypts keys with `safeStorage`. The ciphertext and settings go to a small file in `userData`, which is separate from graph persistence (approved ahead of the persistence iteration).
- **Keys never go back to the renderer.** The settings channel exposes `setKey`, `clearKey` and `hasKey(provider)` only. The modal shows "set" or "not set".
- Main decrypts lazily per request, or caches in memory. Providers with no key are hidden from `/model`.

### 4i. Future: tools / agent loops (out of scope for v1)
v1 is text-only (`content: string`). Decided direction for later:
- **One AI node = one full agent turn.** Steps live inside the node as `parts[]` (text, tool-call, tool-result). Alternation and the tree stay intact, nav is unchanged, and you can't fork mid-turn.
- **Migration later:**
  - `content` becomes `parts[]`.
  - `append` targets a part (`partIndex`).
  - `LLMProvider.stream` gets `tools`.
  - Tools run in main, which is already where the SDK runs.
  - A `NodeStatus` for tool approval.
- The v1 design doesn't block this. The `LLMProvider` + own-types boundary contains the change.

## 5. Keyboard Navigation (left-to-right layout)
- Left: go to `parentId`
- Right: go to `activeChildId[current]` (fallback: `childIds[0]`)
- Up/Down: only when `parent.childIds.length > 1`. Moves to the previous/next sibling in `parent.childIds`. **Stops at the first/last sibling, no wrap.** No-op otherwise.
- Updates `activeChildId` on every move. Calls `fitView` / `setCenter` on the focused node.
- Typing inside an input node must not trigger nav. Esc exits the input, Enter focuses it (suggestion).

## 6. Node Size Cap
- Fixed `max-width`/`max-height` + `overflow: hidden` + fade, with a "truncated" indicator. The full content goes to the context bar.
- Streaming into a capped node: **show the head** (no auto-scroll).

## 7. Context Bar (secondary)
- v1: read-only full render of the selected node (markdown).
- Ideas for later: metadata (tokens, model, latency), raw request, a "fork from here" action.

## 8. Sidebar (secondary)
- Keep `Record<id, Graph>` as the source of truth and display `Object.values().sort(by updatedAt desc)`. Bumping `updatedAt` on activity moves a chat to the top. You don't need a separate queue structure.
- Hosts the settings CTA (4h).

## Open Questions
- ~~Q1: Layout direction~~ RESOLVED: left-to-right.
- ~~Q2: Node creation rules~~ RESOLVED: strict alternation (3a).
- ~~Q3: Layout~~ RESOLVED: dagre/elkjs auto-layout.
- ~~Q4: Auto-spawn~~ RESOLVED: yes, an empty user node after the AI finishes (3a).
- ~~Q5: Capped streaming~~ RESOLVED: show the head.
- ~~Q6: Persistence~~ RESOLVED: in-memory for v1.
- ~~Q7: Tools/agent loops~~ RESOLVED: yes, later. Impact in 4i, follow-up in Q20.
- ~~Q8: Sibling nav at the edges~~ RESOLVED: stop, no wrap.
- ~~Q9: Root~~ RESOLVED: always a user node.
- ~~Q10: Cancel~~ RESOLVED: yes, a stop button (4d).
- ~~Q11: Retry~~ RESOLVED: reuse the same node (3a).
- ~~Q12: Model selection~~ RESOLVED: `model` on user nodes (4g).
- ~~Q13: MessagePort vs shared channel~~ RESOLVED: shared channel with `nodeId` routing.
- ~~Q14: Concurrent streams~~ RESOLVED: allowed. `ChatService` keeps a `Map<nodeId, AbortController>`, and events are routed by `nodeId`.
- ~~Q15: Cursor integration~~ RESOLVED: Cursor dropped.
- ~~Q16: Default model~~ RESOLVED: global default in settings.
- ~~Q17: Model list~~ RESOLVED: curated static list.
- ~~Q18: Inheritance~~ RESOLVED: from the nearest ancestor user node.
- ~~Q19: Keys file before persistence~~ RESOLVED: yes.
- ~~Q20: Tools representation~~ RESOLVED: one AI node per agent turn, `parts[]`, post-v1 (4i).
- ~~Q21: Auto-spawn~~ RESOLVED: on `ready` and `aborted`.
- ~~Q22: Retry aborted~~ RESOLVED: same as error, reuse the node.
- Q23: Retrying an `aborted` node whose spawned user child already has typed or sent content. Rewriting the AI node would make that child's conversation history stale. Options:
  - (a) Retry creates a new AI sibling (fork) in this case only (suggested).
  - (b) Disable retry once the child has content.
