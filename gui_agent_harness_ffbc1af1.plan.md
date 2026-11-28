---
name: GUI Agent Harness
overview: "Desktop GUI agent harness: Electron + React Flow. A conversation is a graph of message nodes. Workbench comes first; context bar and sidebar come after."
todos:
  - id: p0-tooling
    content: "Phase 0 (S1-S5): tooling, secure window, CSP, composition root"
    status: pending
  - id: p1-shared
    content: "Phase 1 (S6-S10): shared types + typed channel map"
    status: pending
  - id: p2-ipc
    content: "Phase 2 (S11-S13): preload transport, window typing, typedIpc"
    status: pending
  - id: p3-graph
    content: "Phase 3 (S14-S16): graphOperations, graphStore, selectionStore"
    status: pending
  - id: p4-render
    content: "Phase 4 (S17-S28): flow derivation, layout, node components, Workbench, AppLayout"
    status: pending
  - id: p5-llm
    content: "Phase 5 (S29-S31): modelCatalog, LLMProvider, AiSdkProvider"
    status: pending
  - id: p6-settings
    content: "Phase 6 (S32-S41): SettingsStore/Service, ModelService, channels, settings UI, minimal sidebar"
    status: pending
  - id: p7-chat
    content: "Phase 7 (S42-S49): StreamSession, ChatService, ChatChannel, DeltaBatcher, applyChatEvent, ChatController"
    status: pending
  - id: p8-model-picker
    content: "Phase 8 (S50-S51): /model slash command + ModelPicker"
    status: pending
  - id: p9-nav
    content: "Phase 9 (S52-S53): keyboard navigation"
    status: pending
  - id: p10-secondary
    content: "Phase 10 (S54-S56): ContextBar, GraphList"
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
  - If an `aborted` node already has an auto-spawned user child, retrying it reuses the node only if that child is still empty (`idle`). Otherwise retry **creates a new AI sibling** (fork) with the user node's current model, and the original node and its child stay untouched.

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

## 9. Execution Steps

Decided: electron-vite, TypeScript strict, zustand, vitest (pure modules), npm, dagre, react-markdown.

### 9.0 Folder structure

```
src/
  shared/                         # pure TS, no electron/react imports; used by all 3 processes
    types/  graph.ts  model.ts  chat.ts  settings.ts
    ipc/    channels.ts
  main/
    index.ts                      # composition root only
    window/   createMainWindow.ts
    ipc/      typedIpc.ts
    llm/      LLMProvider.ts  AiSdkProvider.ts  modelCatalog.ts
    settings/ SettingsStore.ts  SettingsService.ts
    models/   ModelService.ts
    chat/     StreamSession.ts  ChatService.ts
  preload/
    index.ts
  renderer/
    index.html
    src/
      main.tsx  App.tsx
      types/    window.d.ts
      ipc/      ChatChannel.ts  SettingsChannel.ts  ModelChannel.ts
      store/    graphOperations.ts  graphStore.ts  selectionStore.ts  settingsStore.ts
      chat/     DeltaBatcher.ts  applyChatEvent.ts  ChatController.ts
      components/ Markdown.tsx
      layout/   AppLayout.tsx
      features/
        workbench/
          Workbench.tsx
          flow/       toFlowElements.ts  computeLayout.ts  nodeDimensions.ts
          nodes/      UserInputNode.tsx  AIOutputNode.tsx  NodeStatusBadge.tsx  CappedContent.tsx  NodeActions.tsx
          model-picker/ ModelPicker.tsx  useSlashCommand.ts
          navigation/ navigate.ts  useKeyboardNavigation.ts
        settings/   SettingsModal.tsx  ProviderKeyField.tsx  DefaultModelSelect.tsx
        sidebar/    Sidebar.tsx  GraphList.tsx
        context-bar/ ContextBar.tsx
```

Rules: `shared/` never imports from main or renderer. Only `renderer/src/ipc/*` touches `window.ipc`, and only `main/ipc/typedIpc.ts` touches `ipcMain` / `webContents.send`. Pure logic (`graphOperations`, `navigate`, `toFlowElements`, `computeLayout`, `DeltaBatcher`, `StreamSession`) gets unit tests.

---

### Phase 0: Tooling

**S1. Scaffold electron-vite (React + TS)**: replaces the placeholder `package.json`. One build tool for main, preload and renderer.

**S2. Configure TS strict, path aliases, ESLint, Prettier, vitest**: `tsconfig.*.json` (node + web), aliases `@shared`, `@renderer`. Lint rules that matter: `no-explicit-any`, `consistent-type-imports`, and `no-restricted-imports` (blocks `electron` imports in renderer/shared).

```mermaid
flowchart LR
    tsconfig["tsconfig.node / tsconfig.web"] --> mainProc[main + preload]
    tsconfig --> rendererProc[renderer]
    eslint[eslint config] -->|"no-restricted-imports"| sharedDir[shared]
    vitest[vitest config] --> pureModules[pure modules]
```

**S3. Create `main/window/createMainWindow.ts`** (function): creates the `BrowserWindow` with the security defaults `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, and sets the preload path.

```mermaid
flowchart LR
    mainIndex["main/index.ts"] --> createMainWindow
    createMainWindow -->|preload path| preloadIndex["preload/index.ts"]
    createMainWindow -->|loads| indexHtml["renderer/index.html"]
```

**S4. Create `renderer/index.html`**: adds a strict CSP: `default-src 'self'`, with `style-src 'self' 'unsafe-inline'` for React Flow's inline styles.

```mermaid
flowchart LR
    createMainWindow --> indexHtml["index.html (CSP)"]
    indexHtml --> mainTsx["src/main.tsx"]
```

**S5. Create `main/index.ts`** (composition root): app lifecycle plus wiring services together. It holds no logic of its own and grows in later steps.

```mermaid
flowchart LR
    electronApp[Electron app ready] --> mainIndex["main/index.ts"]
    mainIndex --> createMainWindow
    mainIndex -.->|later| services["Settings / Model / Chat services"]
```

### Phase 1: Shared types and contracts

**S6. Create `shared/types/graph.ts`**: `MessageNode`, `Graph`, `NodeStatus`. This is the single definition of the data model (section 3).

```mermaid
flowchart LR
    graphTypes["shared/types/graph.ts"] --> graphOperations
    graphTypes --> graphStore
    graphTypes --> toFlowElements
    graphTypes --> navigate
```

**S7. Create `shared/types/model.ts`**: `ModelRef`, `ModelInfo`, `ProviderId`.

```mermaid
flowchart LR
    modelTypes["shared/types/model.ts"] --> graphTypes["graph.ts (MessageNode.model)"]
    modelTypes --> LLMProvider
    modelTypes --> ModelPicker
```

**S8. Create `shared/types/chat.ts`**: `Msg`, `StreamEvent` (provider to ChatService), `ChatStartRequest`, and `ChatEvent` (main to renderer: `append`, `final`, `error`, `aborted`, each with `nodeId` + `seq`).

```mermaid
flowchart LR
    chatTypes["shared/types/chat.ts"] --> LLMProvider
    chatTypes --> StreamSession
    chatTypes --> ChatChannel
    chatTypes --> applyChatEvent
```

**S9. Create `shared/types/settings.ts`**: `SettingsSnapshot` = `{ hasKey: Record<ProviderId, boolean>; defaultModel: ModelRef | null }`. It never contains keys.

```mermaid
flowchart LR
    settingsTypes["shared/types/settings.ts"] --> SettingsService
    settingsTypes --> SettingsChannel
    settingsTypes --> settingsStore
```

**S10. Create `shared/ipc/channels.ts`**: the typed channel map. Invoke channels: `chat:start`, `chat:abort`, `settings:get`, `settings:setKey`, `settings:clearKey`, `settings:setDefaultModel`, `models:list`. Event channels: `chat:event`. It also exports the allowlist arrays used by preload.

```mermaid
flowchart LR
    channels["shared/ipc/channels.ts"] --> preload["preload/index.ts (allowlist)"]
    channels --> typedIpc["main/ipc/typedIpc.ts"]
    channels --> rendererChannels["renderer/src/ipc/*Channel"]
```

### Phase 2: IPC plumbing

**S11. Create `preload/index.ts`**: exposes `window.ipc = { invoke, on }` via `contextBridge`. Rejects channels not in the allowlist. `on` returns an unsubscribe function.

```mermaid
flowchart LR
    rendererChannels["renderer *Channel classes"] --> windowIpc["window.ipc"]
    windowIpc --> preloadIndex["preload/index.ts"]
    preloadIndex -->|allowlist check| channels
    preloadIndex --> ipcRenderer
```

**S12. Create `renderer/src/types/window.d.ts`**: types `window.ipc` against the channel map, so wrong channel names or payloads fail at compile time.

```mermaid
flowchart LR
    channels --> windowDts["window.d.ts"]
    windowDts --> rendererChannels["renderer *Channel classes"]
```

**S13. Create `main/ipc/typedIpc.ts`** (functions `handle`, `sendEvent`): typed wrappers over `ipcMain.handle` and `webContents.send`. They're the only main-side IPC touchpoint.

```mermaid
flowchart LR
    services["Chat / Settings / Model services"] --> typedIpc
    typedIpc --> ipcMain
    typedIpc --> webContents["webContents.send"]
    channels --> typedIpc
```

### Phase 3: Graph state (renderer)

**S14. Create `store/graphOperations.ts`** (pure functions, plus tests). Operations:
- `createGraph(defaultModel)`, `addAssistantChild`, `addUserChild`
- `updateContent`, `appendContent`, `setStatus`
- `resetForRetry`, `canRetryInPlace` (false when an aborted node's child is no longer `idle`), `setUserModel`
- `buildHistory` (walks parents to the root), `resolveInheritedModel`

Every alternation rule from 3a lives here and only here.

```mermaid
flowchart LR
    graphOperations --> graphTypes["shared/types/graph.ts"]
    graphStore --> graphOperations
    ChatController -->|buildHistory| graphOperations
    tests["graphOperations.test.ts"] --> graphOperations
```

**S15. Create `store/graphStore.ts`** (zustand): holds `graphs` + `activeGraphId`. Its actions are thin wrappers that apply `graphOperations`. No logic beyond that.

```mermaid
flowchart LR
    graphStore --> graphOperations
    Workbench -->|select| graphStore
    applyChatEvent -->|mutate| graphStore
    ChatController -->|mutate| graphStore
    Sidebar -.->|later| graphStore
```

**S16. Create `store/selectionStore.ts`** (zustand): `selectedNodeId` only. It's UI state, kept out of graph data.

```mermaid
flowchart LR
    useKeyboardNavigation -->|set| selectionStore
    Workbench -->|"click: set"| selectionStore
    ContextBar -.->|read| selectionStore
```

### Phase 4: Workbench rendering

**S17. Create `features/workbench/flow/nodeDimensions.ts`**: node width / max-height constants. Layout and `CappedContent` share them, so the two never disagree.

```mermaid
flowchart LR
    nodeDimensions --> computeLayout
    nodeDimensions --> CappedContent
```

**S18. Create `features/workbench/flow/toFlowElements.ts`** (pure, plus tests): `Graph` -> React Flow `nodes[]` + `edges[]` (`parentId -> id`).

```mermaid
flowchart LR
    Workbench --> toFlowElements
    toFlowElements --> graphTypes
    toFlowElements --> computeLayout
```

**S19. Create `features/workbench/flow/computeLayout.ts`** (pure, plus tests): dagre, left-to-right, assigns positions.

```mermaid
flowchart LR
    toFlowElements --> computeLayout
    computeLayout --> dagre
    computeLayout --> nodeDimensions
```

**S20. Create `components/Markdown.tsx`**: renders markdown via react-markdown, with **no raw HTML** (closes the XSS path from LLM output).

```mermaid
flowchart LR
    AIOutputNode --> Markdown
    ContextBar -.-> Markdown
```

**S21. Create `features/workbench/nodes/CappedContent.tsx`**: clamps children to max size, shows the head, fade + "truncated" indicator.

```mermaid
flowchart LR
    UserInputNode --> CappedContent
    AIOutputNode --> CappedContent
    CappedContent --> nodeDimensions
```

**S22. Create `features/workbench/nodes/NodeStatusBadge.tsx`**: renders a `NodeStatus` visually.

```mermaid
flowchart LR
    AIOutputNode --> NodeStatusBadge
    NodeStatusBadge --> graphTypes["NodeStatus"]
```

**S23. Create `features/workbench/nodes/NodeActions.tsx`**: stop / retry buttons, shown according to status. Purely presentational: it gets callbacks as props.

```mermaid
flowchart LR
    AIOutputNode --> NodeActions
    NodeActions -->|onStop / onRetry| AIOutputNode
```

**S24. Create `features/workbench/nodes/UserInputNode.tsx`**: multi-line input, submits on send. It shows the model label. Draft text goes to the store.

```mermaid
flowchart LR
    Workbench -->|nodeTypes| UserInputNode
    UserInputNode -->|draft| graphStore
    UserInputNode --> CappedContent
    UserInputNode -.->|"send (S49)"| ChatController
```

**S25. Create `features/workbench/nodes/AIOutputNode.tsx`**: renders content, status and actions.

```mermaid
flowchart LR
    Workbench -->|nodeTypes| AIOutputNode
    AIOutputNode --> CappedContent
    AIOutputNode --> Markdown
    AIOutputNode --> NodeStatusBadge
    AIOutputNode --> NodeActions
    AIOutputNode -.->|"stop / retry (S49)"| ChatController
```

**S26. Create `features/workbench/Workbench.tsx`**: the React Flow canvas. It reads the active graph, derives elements and registers `nodeTypes`.

```mermaid
flowchart LR
    AppLayout --> Workbench
    Workbench --> graphStore
    Workbench --> toFlowElements
    Workbench --> UserInputNode
    Workbench --> AIOutputNode
    Workbench --> selectionStore
```

**S27. Create `layout/AppLayout.tsx`**: a three-region shell (sidebar | workbench | context bar). Layout only.

```mermaid
flowchart LR
    App --> AppLayout
    AppLayout --> Sidebar
    AppLayout --> Workbench
    AppLayout --> ContextBar
```

**S28. Create `renderer/src/main.tsx` + `App.tsx`**: React root. `App` creates the initial graph on mount and renders `AppLayout`.

```mermaid
flowchart LR
    indexHtml --> mainTsx["main.tsx"]
    mainTsx --> App
    App --> AppLayout
    App -->|createGraph| graphStore
```

### Phase 5: LLM layer (main)

**S29. Create `main/llm/modelCatalog.ts`**: the curated static model list per provider (Q17).

```mermaid
flowchart LR
    AiSdkProvider -->|listModels| modelCatalog
```

**S30. Create `main/llm/LLMProvider.ts`** (interface): the single swap point for the SDK (4g).

```mermaid
flowchart LR
    ChatService --> LLMProvider
    ModelService --> LLMProvider
    AiSdkProvider -->|implements| LLMProvider
```

**S31. Create class `AiSdkProvider`** (`main/llm/AiSdkProvider.ts`): implements `LLMProvider` with the AI SDK. It's the only file that imports `ai` / `@ai-sdk/*`, and it maps SDK stream parts to our `StreamEvent`. Keys come from an injected `getKey(provider)` function, so it has no dependency on `SettingsStore`.

```mermaid
flowchart LR
    AiSdkProvider -->|implements| LLMProvider
    AiSdkProvider --> aiSdk["ai + @ai-sdk/anthropic + @ai-sdk/openai"]
    AiSdkProvider --> modelCatalog
    mainIndex["main/index.ts"] -->|"inject getKey"| AiSdkProvider
```

### Phase 6: Settings and keys

**S32. Create class `SettingsStore`** (`main/settings/SettingsStore.ts`): owns the encrypted settings file in `userData`. It handles reads and writes, `safeStorage` encrypt/decrypt, and an in-memory cache. Kept separate from IPC so it's testable and reusable by `AiSdkProvider` (`getKey`).

```mermaid
flowchart LR
    SettingsService --> SettingsStore
    mainIndex -->|getKey| SettingsStore
    SettingsStore --> safeStorage
    SettingsStore --> settingsFile[("userData/settings.json")]
```

**S33. Create class `SettingsService`** (`main/settings/SettingsService.ts`): registers the `settings:*` handlers. It returns only a `SettingsSnapshot`, never keys.

```mermaid
flowchart LR
    mainIndex -->|register| SettingsService
    SettingsService --> typedIpc
    SettingsService --> SettingsStore
```

**S34. Create class `ModelService`** (`main/models/ModelService.ts`): registers `models:list`. It returns `provider.listModels()` filtered to providers with keys. It's its own class because model listing is neither chat nor settings.

```mermaid
flowchart LR
    mainIndex -->|register| ModelService
    ModelService --> typedIpc
    ModelService --> LLMProvider
    ModelService -->|hasKey| SettingsStore
```

**S35. Create classes `SettingsChannel` + `ModelChannel`** (`renderer/src/ipc/`): static-method wrappers over `window.ipc`, one per communication (4c).

```mermaid
flowchart LR
    settingsStore --> SettingsChannel
    ModelPicker --> ModelChannel
    DefaultModelSelect --> ModelChannel
    SettingsChannel --> windowIpc["window.ipc"]
    ModelChannel --> windowIpc
```

**S36. Create `store/settingsStore.ts`** (zustand): mirrors the `SettingsSnapshot` for the UI. Its actions call `SettingsChannel` and refresh the snapshot.

```mermaid
flowchart LR
    SettingsModal --> settingsStore
    App -->|"load on mount"| settingsStore
    settingsStore --> SettingsChannel
```

**S37. Create `features/settings/ProviderKeyField.tsx`**: one provider's key input with a set / not-set indicator and clear. Write-only.

```mermaid
flowchart LR
    SettingsModal --> ProviderKeyField
    ProviderKeyField -->|"setKey / clearKey"| settingsStore
```

**S38. Create `features/settings/DefaultModelSelect.tsx`**: picks the global default model.

```mermaid
flowchart LR
    SettingsModal --> DefaultModelSelect
    DefaultModelSelect --> ModelChannel
    DefaultModelSelect -->|setDefaultModel| settingsStore
```

**S39. Create `features/settings/SettingsModal.tsx`**: the modal shell that composes the fields above.

```mermaid
flowchart LR
    Sidebar -->|open| SettingsModal
    SettingsModal --> ProviderKeyField
    SettingsModal --> DefaultModelSelect
```

**S40. Create `features/sidebar/Sidebar.tsx`** (minimal): settings CTA only for now. The graph list comes in S55.

```mermaid
flowchart LR
    AppLayout --> Sidebar
    Sidebar --> SettingsModal
    Sidebar -.->|later| GraphList
```

**S41. Wire settings into `main/index.ts`**: instantiate `SettingsStore`, `AiSdkProvider(getKey)`, `SettingsService`, `ModelService`.

```mermaid
flowchart LR
    mainIndex --> SettingsStore
    mainIndex --> AiSdkProvider
    mainIndex --> SettingsService
    mainIndex --> ModelService
```

### Phase 7: Chat streaming

**S42. Create class `StreamSession`** (`main/chat/StreamSession.ts`, plus tests): one per in-flight AI node. It owns the `AbortController`, the original-copy buffer and the `seq` counter. It consumes the provider stream and emits `ChatEvent`s through a callback. Isolating per-request state is what makes concurrent streams (Q14) trivial.

```mermaid
flowchart LR
    ChatService -->|"create / abort"| StreamSession
    StreamSession --> LLMProvider
    StreamSession -->|"emit ChatEvent"| ChatService
```

**S43. Create class `ChatService`** (`main/chat/ChatService.ts`): registers `chat:start` / `chat:abort` and keeps `Map<nodeId, StreamSession>`. It forwards events to the sender's `webContents` and removes the session when it ends.

```mermaid
flowchart LR
    mainIndex -->|register| ChatService
    ChatService --> typedIpc
    ChatService --> StreamSession
    ChatService -->|"chat:event"| rendererProc[renderer]
```

**S44. Wire `ChatService` into `main/index.ts`**.

```mermaid
flowchart LR
    mainIndex --> ChatService
    ChatService --> AiSdkProvider
```

**S45. Create class `ChatChannel`** (`renderer/src/ipc/ChatChannel.ts`): static `start`, `abort`, `subscribe(nodeId, handler)`. It holds one `chat:event` listener and dispatches by `nodeId` (4c).

```mermaid
flowchart LR
    ChatController --> ChatChannel
    ChatChannel --> windowIpc["window.ipc"]
    ChatChannel -->|"per-node handler"| ChatController
```

**S46. Create class `DeltaBatcher`** (`renderer/src/chat/DeltaBatcher.ts`, plus tests): buffers `append` deltas per node and flushes once per animation frame. It also validates `seq` and flags gaps (4f). It's a class because it holds per-node buffers and the scheduled frame.

```mermaid
flowchart LR
    ChatController -->|append events| DeltaBatcher
    DeltaBatcher -->|"flush(nodeId, text)"| applyChatEvent
```

**S47. Create `renderer/src/chat/applyChatEvent.ts`** (function): maps one `ChatEvent` to store mutations. On `final` it replaces the content and sets `ready`. On `error` it sets the error. On `aborted` it keeps the partial content. On `ready` / `aborted` it auto-spawns the user child (Q21).

```mermaid
flowchart LR
    DeltaBatcher --> applyChatEvent
    ChatController -->|"final / error / aborted"| applyChatEvent
    applyChatEvent --> graphStore
```

**S48. Create class `ChatController`** (`renderer/src/chat/ChatController.ts`): the renderer-side orchestrator for the commands `send(userNodeId)`, `stop(aiNodeId)` and `retry(aiNodeId)`. It builds history, creates or resets the AI node, subscribes, and starts. `retry` resets in place if `canRetryInPlace`, and otherwise creates a new AI sibling (3a). It's a class because it holds active subscriptions and owns the `DeltaBatcher` instance.

```mermaid
flowchart LR
    UserInputNode -->|send| ChatController
    AIOutputNode -->|"stop / retry"| ChatController
    ChatController -->|buildHistory, addAssistantChild| graphStore
    ChatController --> ChatChannel
    ChatController --> DeltaBatcher
    ChatController --> applyChatEvent
```

**S49. Wire `UserInputNode` send and `AIOutputNode` stop / retry to `ChatController`**: replaces the dashed links from S24 / S25.

### Phase 8: Model selection

**S50. Create `features/workbench/model-picker/useSlashCommand.ts`** (hook): detects `/model` in the input and exposes open/close state. Detection only.

```mermaid
flowchart LR
    UserInputNode --> useSlashCommand
    useSlashCommand -->|open| ModelPicker
```

**S51. Create `features/workbench/model-picker/ModelPicker.tsx`**: a dropdown of `models:list`. `onSelect` calls `graphStore.setUserModel`. If the user node is non-leaf, it then calls `ChatController.send` (fork, 4g).

```mermaid
flowchart LR
    UserInputNode --> ModelPicker
    ModelPicker --> ModelChannel
    ModelPicker -->|setUserModel| graphStore
    ModelPicker -->|"non-leaf: send"| ChatController
```

### Phase 9: Keyboard navigation

**S52. Create `features/workbench/navigation/navigate.ts`** (pure, plus tests): `(graph, nodeId, direction) -> nodeId | null`. It implements the rules in section 5, including stopping at the edges.

```mermaid
flowchart LR
    useKeyboardNavigation --> navigate
    navigate --> graphTypes
    tests["navigate.test.ts"] --> navigate
```

**S53. Create `features/workbench/navigation/useKeyboardNavigation.ts`** (hook): listens for arrow keys when no input is focused. It calls `navigate`, updates the selection and `activeChildId`, and centres the view.

```mermaid
flowchart LR
    Workbench --> useKeyboardNavigation
    useKeyboardNavigation --> navigate
    useKeyboardNavigation --> selectionStore
    useKeyboardNavigation -->|setActiveChild| graphStore
    useKeyboardNavigation -->|setCenter| reactFlow[React Flow instance]
```

### Phase 10: Secondary

**S54. Create `features/context-bar/ContextBar.tsx`**: full, uncapped render of the selected node.

```mermaid
flowchart LR
    AppLayout --> ContextBar
    ContextBar --> selectionStore
    ContextBar --> graphStore
    ContextBar --> Markdown
```

**S55. Create `features/sidebar/GraphList.tsx`**: lists graphs sorted by `updatedAt`, a new-graph button, and switches `activeGraphId`.

```mermaid
flowchart LR
    Sidebar --> GraphList
    GraphList --> graphStore
```

**S56. Mount `GraphList` in `Sidebar`**.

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
- ~~Q23: Retry aborted node with a non-empty child~~ RESOLVED: create a new AI sibling, in this case only (S14, S48).
- ~~Q24: Build tooling~~ RESOLVED: electron-vite.
- ~~Q25: State library~~ RESOLVED: zustand.
- ~~Q26: Package manager~~ RESOLVED: npm.
- ~~Q27: Tests~~ RESOLVED: vitest, pure modules only.
