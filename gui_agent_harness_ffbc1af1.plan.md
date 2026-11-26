---
name: GUI Agent Harness
overview: "Desktop GUI agent harness: Electron + React Flow. A conversation is a graph of message nodes. Workbench comes first; context bar and sidebar come after."
todos:
  - id: scaffold
    content: Scaffold Electron + React + React Flow app
    status: pending
  - id: model
    content: Implement Graph/MessageNode model + GraphStore
    status: pending
  - id: render
    content: Derive React Flow nodes/edges from graph; user input + AI output node components
    status: pending
  - id: stream
    content: Stream AI response into output node (data flow TBD)
    status: pending
  - id: providers
    content: LLMProvider interface + AiSdkProvider (Anthropic, OpenAI); /model dropdown
    status: pending
  - id: keys
    content: Settings modal + safeStorage key store (main only)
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
- AI: Vercel AI SDK core, running in main (see 4a, 4b; pending your call)
- Providers: Anthropic, OpenAI, behind an `LLMProvider` interface (AI SDK implementation) (4g)
- Keys: Electron `safeStorage`, main only (4h)
- Open: state lib (zustand fits React Flow well), persistence (next iteration)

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
                             // AI node: model that actually generated it (immutable, see 4g)
  createdAt: number;
};

type Graph = {
  id: string;
  title: string;
  rootId: string;            // suggestion: separate field, not a "root" key inside the map
  nodes: Record<string, MessageNode>;
  activeChildId?: Record<string, string>; // last-visited child per fork (for nav)
  createdAt: number;
  updatedAt: number;
};

type GraphStore = { graphs: Record<string, Graph> };
```

Notes:
- `parentId` is **not optional in practice**. The API call needs history = walk parent pointers from the current node to the root. Left-arrow needs it too.
- React Flow wants `nodes[]` and `edges[]` arrays. **Derive** them from `Graph.nodes`, don't store them twice. Edges = `parentId -> id`.
- Positions: either auto-layout from tree structure (dagre/elkjs) or store `x,y` per node. See Q3.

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
- Fork from an AI node: alternate user prompts (siblings are user nodes).
- Fork from a user node: an additional AI response to the same prompt (siblings are AI nodes).
- Up/Down navigation is identical in both cases (moves between siblings).
- Root: user node (Q9).

## 4. Workbench Engine

### 4a. AI SDK choice
- **Vercel AI SDK core (`ai` + `@ai-sdk/<provider>`)**: recommended. Provider-agnostic `streamText`, typed stream parts, abort support, tools/agent loop built in (relevant for Q7).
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
- Stream events carry `nodeId`. `ChatChannel` holds one `ipcRenderer.on` listener and dispatches to per-node handlers. No `MessagePort` (Q13 resolved).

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
- `error`: show the error on that AI node
- `aborted`: user cancelled (Q10)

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

```mermaid
flowchart LR
    ChatService --> LLMProvider["LLMProvider (interface)"]
    LLMProvider --> AiSdkProvider["AiSdkProvider (v1)"]
    AiSdkProvider --> Anthropic["@ai-sdk/anthropic"]
    AiSdkProvider --> OpenAI["@ai-sdk/openai"]
```

**Model on nodes (your design, reviewed):**
- Changing a leaf user node's model: the next AI child uses that model.
- Changing a non-leaf user node's model, or resubmitting: a new AI sibling (fork) gets generated with the user node's current model.
- No deletion for now.
- Suggestion: also stamp `model` on **AI nodes**. The user node's model can change later, so without this you lose which model produced each existing response.
- Suggestion: a new user node **inherits** its model from the nearest ancestor user node. That gives each fork its own active model without any graph-level field.
- `/model` slash command inside the user input node: opens a dropdown of `listModels()` across providers that have keys.

```mermaid
flowchart LR
    U1["U1 (model: A)"] --> AI1["AI (gen by A)"]
    U1 -->|"model changed to B, non-leaf: fork"| AI1b["AI (gen by B)"]
    AI1 --> U2["U2 (inherits A)"]
    AI1b --> U2b["U2' (inherits B)"]
```

### 4h. API Keys
- A settings modal, with its CTA in the sidebar (so a minimal sidebar is now needed earlier). It holds one key field per provider.
- Main encrypts keys with `safeStorage`. The ciphertext gets written to a small file in `userData`, which is separate from graph persistence. `safeStorage` only encrypts, so the ciphertext has to be stored somewhere.
- **Keys never go back to the renderer.** The settings channel exposes `setKey`, `clearKey` and `hasKey(provider)` only. The modal shows "set" or "not set".
- Main decrypts lazily per request, or caches in memory. Providers with no key are hidden from `/model`.

## 5. Keyboard Navigation (left-to-right layout)
- Left: go to `parentId`
- Right: go to `activeChildId[current]` (fallback: `childIds[0]`)
- Up/Down: only when `parent.childIds.length > 1`. Moves to the previous/next sibling in `parent.childIds`. No-op otherwise.
- Updates `activeChildId` on every move. Calls `fitView` / `setCenter` on the focused node.
- Typing inside an input node must not trigger nav. Esc exits the input, Enter focuses it (suggestion).

## 6. Node Size Cap
- Fixed `max-width`/`max-height` + `overflow: hidden` + fade, with a "truncated" indicator. The full content goes to the context bar.
- Streaming into a capped node: auto-scroll to the tail, or keep showing the head? (Q5)

## 7. Context Bar (secondary)
- v1: read-only full render of the selected node (markdown).
- Ideas for later: metadata (tokens, model, latency), raw request, a "fork from here" action.

## 8. Sidebar (secondary)
- Keep `Record<id, Graph>` as the source of truth and display `Object.values().sort(by updatedAt desc)`. Bumping `updatedAt` on activity moves a chat to the top. You don't need a separate queue structure.

## Open Questions
- ~~Q1: Layout direction~~ RESOLVED: left-to-right.
- ~~Q2: Node creation rules~~ RESOLVED: strict alternation (see 3a).
- Q3: Auto-layout (dagre/elkjs) or manually draggable node positions (positions then get persisted)?
- Q4: After an AI response finishes, does a new empty user input node auto-spawn as its child?
- Q5: Streaming into a capped node: show the head or the tail?
- Q6: Persistence: JSON files per graph in `userData`, or SQLite? Can be deferred for v1, in-memory is enough.
- Q7: Will the harness later have tools/agent loops? That changes the node types: tool-call nodes? (Providers resolved in 4g.)
- Q8: Up/Down at the first or last sibling: wrap around or stop?
- Q9: Is the root always a user node? (assumed yes)
- Q10: Cancel/stop button for an in-flight request? (AI SDK supports `AbortSignal`)
- Q11: Retry on an errored AI node: reuse the same node, or create a new sibling AI node (that would make it a fork)?
- ~~Q12: Model selection~~ RESOLVED: `model` on user nodes (4g).
- ~~Q13: MessagePort vs shared channel~~ RESOLVED: shared channel with `nodeId` routing.
- Q14: Multiple concurrent streams (e.g. two forks generating at once)? The design supports it; confirm it's wanted.
- ~~Q15: Cursor integration~~ RESOLVED: Cursor dropped.
- Q16: Default model for the root / first user node: a global default in settings, or the last used?
- Q17: Model list source: live provider APIs (`/v1/models`), or a curated static list? Live lists are long and noisy, especially OpenAI's.
- Q18: Inheritance: does a user node inherit its model from the nearest ancestor user node (suggested), or start empty?
- Q19: Since keys need a file in `userData` now, is that OK ahead of the persistence iteration?
