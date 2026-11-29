---
name: GUI Agent Harness
overview: "Desktop GUI agent harness: Electron + React Flow. A conversation is a graph of message nodes. Workbench comes first; context bar and sidebar come after."
todos:
  - id: p0-tooling
    content: "Phase 0 (S1-S5): tooling, secure window, CSP, composition root"
    status: pending
  - id: p1-graph
    content: "Phase 1 (S6-S9): graph types, graphOperations, graphStore, selectionStore"
    status: pending
  - id: p2-render
    content: "Phase 2 (S10-S21): flow derivation, layout, node components, Workbench, AppLayout"
    status: pending
  - id: p3-llm
    content: "Phase 3 (S22-S25): LLM types, modelCatalog, LLMProvider, AiSdkProvider"
    status: pending
  - id: p4-ipc
    content: "Phase 4 (S26-S29): channel map scaffold, preload transport, window typing, typedIpc"
    status: pending
  - id: p5-settings
    content: "Phase 5 (S30-S40): settings types + channels, SettingsStore/Service, ModelService, renderer channels, settings UI, minimal sidebar"
    status: pending
  - id: p6-chat
    content: "Phase 6 (S41-S49): chat event types + channels, StreamSession, ChatService, ChatChannel, DeltaBatcher, applyChatEvent, ChatController"
    status: pending
  - id: p7-model-picker
    content: "Phase 7 (S50-S51): /model slash command + ModelPicker"
    status: pending
  - id: p8-nav
    content: "Phase 8 (S52-S53): keyboard navigation"
    status: pending
  - id: p9-secondary
    content: "Phase 9 (S54-S56): ContextBar, GraphList"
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

**Diagram: UI regions and their data sources**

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

**Diagram: Example conversation tree with a fork**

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

**Diagram: Channel abstraction layers (renderer to main)**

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

**Diagram: Request lifecycle, send to final or error**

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

**Diagram: Provider abstraction, LLMProvider to SDK packages**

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

**Diagram: Model change on a non-leaf user node creates a fork**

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

### 9.1 Phase roadmap

Each phase has a **Purpose**, **Requirements** (R-numbers), a diagram of **what exists after the phase**, and a **Done when** checklist. A phase is only started once the previous phase's checklist passes.

**Types are built with the part that needs them.** There is no up-front contracts phase. Each phase's first step creates or extends the `shared/` types (and channel map entries) that phase uses, and nothing else. A type is only added when its first consumer is built in the same phase.

**Diagram: Phase dependencies**

```mermaid
flowchart LR
    P0["P0 Tooling"] --> P1["P1 Graph state"]
    P1 --> P2["P2 Workbench UI"]
    P0 --> P3["P3 LLM layer"]
    P0 --> P4["P4 IPC transport"]
    P3 --> P5["P5 Settings + keys"]
    P4 --> P5
    P2 --> P6["P6 Chat streaming"]
    P5 --> P6
    P6 --> P7["P7 Model picker"]
    P2 --> P8["P8 Keyboard nav"]
    P2 --> P9["P9 Context bar + sidebar"]
```

Where each `shared/` file is created or extended:
- `types/graph.ts`, plus `types/model.ts` (`ModelRef`, `ProviderId`): P1 (S6)
- `types/model.ts` + `ModelInfo`, and `types/chat.ts` (`Msg`, `StreamEvent`): P3 (S22)
- `ipc/channels.ts` (map scaffold, no channels yet): P4 (S26)
- `types/settings.ts`, plus `settings:*` / `models:list` channels: P5 (S30)
- `types/chat.ts` + `ChatStartRequest`, `ChatEvent`, plus `chat:*` channels: P6 (S41)

Milestones the user can feel:
- After P2: you can see and type into a conversation tree (no AI yet).
- After P5: you can save API keys and pick a default model.
- After P6: v1 core works end to end (send, stream, stop, retry, forks).
- After P9: v1 complete.

---

### Phase 0: Tooling

**Purpose:** a runnable, secure, empty Electron app where every quality rule (types, lint boundaries, tests) is enforced from the first commit, so later phases can't drift.

**Requirements**
- R0.1 One command starts main, preload and renderer with hot reload.
- R0.2 The window is secure by default: context isolation, sandbox, no node integration, strict CSP.
- R0.3 TypeScript strict in all three processes, with `@shared` / `@renderer` aliases.
- R0.4 Lint enforces process boundaries (no `electron` in renderer or shared) and bans `any`.
- R0.5 The test runner works for pure modules.

**What exists after this phase**

**Diagram: Phase 0 end state, dev command to empty secure window**

```mermaid
flowchart LR
    npmDev["npm run dev"] --> mainIndex["main/index.ts"]
    mainIndex --> createMainWindow
    createMainWindow --> preloadEmpty["preload (empty)"]
    createMainWindow --> placeholder["renderer placeholder page"]
    lintTypecheckTest["lint + typecheck + test"] -.->|guard| allCode[all code]
```

**Done when**
- [ ] `npm run dev` opens a window showing the placeholder page.
- [ ] `npm run build`, `npm run typecheck`, `npm run lint` and `npm test` (one smoke test) all pass.
- [ ] In renderer DevTools, `window.require` and `process` are undefined, and the console shows no CSP violations.
- [ ] Adding `import ... from 'electron'` to a renderer file fails lint.

**Steps**

**S1. Scaffold electron-vite (React + TS)**: replaces the placeholder `package.json`. One build tool for main, preload and renderer.

**S2. Configure TS strict, path aliases, ESLint, Prettier, vitest**: `tsconfig.*.json` (node + web), aliases `@shared`, `@renderer`. Lint rules that matter: `no-explicit-any`, `consistent-type-imports`, and `no-restricted-imports` (blocks `electron` imports in renderer/shared).

**Diagram: S2, which config governs which process**

```mermaid
flowchart LR
    tsconfig["tsconfig.node / tsconfig.web"] --> mainProc[main + preload]
    tsconfig --> rendererProc[renderer]
    eslint[eslint config] -->|"no-restricted-imports"| sharedDir[shared]
    vitest[vitest config] --> pureModules[pure modules]
```

**S3. Create `main/window/createMainWindow.ts`** (function): creates the `BrowserWindow` with the security defaults `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, and sets the preload path.

**Diagram: S3, createMainWindow and its callers**

```mermaid
flowchart LR
    mainIndex["main/index.ts"] --> createMainWindow
    createMainWindow -->|preload path| preloadIndex["preload/index.ts"]
    createMainWindow -->|loads| indexHtml["renderer/index.html"]
```

**S4. Create `renderer/index.html`**: adds a strict CSP: `default-src 'self'`, with `style-src 'self' 'unsafe-inline'` for React Flow's inline styles.

**Diagram: S4, window loads the CSP-protected index.html**

```mermaid
flowchart LR
    createMainWindow --> indexHtml["index.html (CSP)"]
    indexHtml --> mainTsx["src/main.tsx"]
```

**S5. Create `main/index.ts`** (composition root): app lifecycle plus wiring services together. It holds no logic of its own and grows in later steps.

**Diagram: S5, composition root wiring at app start**

```mermaid
flowchart LR
    electronApp[Electron app ready] --> mainIndex["main/index.ts"]
    mainIndex --> createMainWindow
    mainIndex -.->|later| services["Settings / Model / Chat services"]
```

### Phase 1: Graph state (renderer)

**Purpose:** the conversation tree as plain data, with its types and every tree rule in one pure, tested module that knows nothing about the UI, IPC or LLMs.

**Requirements**
- R1.1 The graph types (`MessageNode`, `Graph`, `NodeStatus`, `ModelRef`, `ProviderId`) are created here, because the graph is their first consumer. Nothing else gets added to `shared/` in this phase.
- R1.2 A new graph has one root user node carrying the global default model. Until P5 provides a real default, it's passed in by the caller.
- R1.3 Strict alternation (3a): a user node only gets assistant children and vice versa. Violations are rejected.
- R1.4 Forks are simply multiple children. Nothing is ever deleted.
- R1.5 Content can be appended (streaming) or replaced (final). Status follows the lifecycle below.
- R1.6 `buildHistory` returns only the root-to-node path of `MessageNode`s, so sibling forks never leak into a prompt. Converting that path to the LLM `Msg` type happens in P6, where `Msg` first matters.
- R1.7 Model inheritance follows Q18. Retry-in-place vs new sibling follows Q23.
- R1.8 Stores are thin wrappers. Selection is UI state, kept apart from graph data.

**What exists after this phase** (AI node status lifecycle enforced by `graphOperations`)

**Diagram: Phase 1 end state, AI node status lifecycle**

```mermaid
stateDiagram-v2
    [*] --> submitted: send
    submitted --> streaming: first delta
    submitted --> error
    streaming --> ready: final
    streaming --> error
    streaming --> aborted: stop
    submitted --> aborted: stop
    error --> submitted: retry in place
    aborted --> submitted: "retry in place (child still idle)"
```

**Done when**
- [ ] `graphOperations.test.ts` covers every operation, including rejected alternation, `buildHistory` order on a forked tree, `resolveInheritedModel` across several levels, and both outcomes of `canRetryInPlace`.
- [ ] `graphOperations.ts` imports no React, zustand or IPC code.
- [ ] Every `graphStore` action is a one-line delegation to a `graphOperations` function.
- [ ] `shared/` contains only `types/graph.ts` and `types/model.ts`, and `model.ts` contains only `ModelRef` and `ProviderId`.

**Steps**

**S6. Create `shared/types/graph.ts` + `shared/types/model.ts`**: `MessageNode`, `Graph`, `NodeStatus` (section 3, 4d) in `graph.ts`. `ModelRef` and `ProviderId` in `model.ts`, because `MessageNode.model` needs them. `ModelInfo` is added in P3.

**Diagram: S6, graph and model types and their consumers**

```mermaid
flowchart LR
    modelTypes["model.ts: ModelRef, ProviderId"] --> graphTypes["graph.ts: MessageNode, Graph, NodeStatus"]
    graphTypes --> graphOperations
    graphTypes --> graphStore
    graphTypes -.->|"P2, P8"| laterUsers["toFlowElements, navigate"]
```

**S7. Create `store/graphOperations.ts`** (pure functions, plus tests). Operations:
- `createGraph(defaultModel)`, `addAssistantChild`, `addUserChild`
- `updateContent`, `appendContent`, `setStatus`
- `resetForRetry`, `canRetryInPlace` (false when an aborted node's child is no longer `idle`), `setUserModel`
- `buildHistory` (walks parents to the root, returns the `MessageNode` path), `resolveInheritedModel`

Every alternation rule from 3a lives here and only here.

**Diagram: S7, graphOperations dependencies and callers**

```mermaid
flowchart LR
    graphOperations --> graphTypes["shared/types/graph.ts"]
    graphStore --> graphOperations
    ChatController -->|buildHistory| graphOperations
    tests["graphOperations.test.ts"] --> graphOperations
```

**S8. Create `store/graphStore.ts`** (zustand): holds `graphs` + `activeGraphId`. Its actions are thin wrappers that apply `graphOperations`. No logic beyond that.

**Diagram: S8, graphStore wrapping graphOperations**

```mermaid
flowchart LR
    graphStore --> graphOperations
    Workbench -->|select| graphStore
    applyChatEvent -->|mutate| graphStore
    ChatController -->|mutate| graphStore
    Sidebar -.->|later| graphStore
```

**S9. Create `store/selectionStore.ts`** (zustand): `selectedNodeId` only. It's UI state, kept out of graph data.

**Diagram: S9, who reads and writes selectionStore**

```mermaid
flowchart LR
    useKeyboardNavigation -->|set| selectionStore
    Workbench -->|"click: set"| selectionStore
    ContextBar -.->|read| selectionStore
```

### Phase 2: Workbench rendering

**Purpose:** see the conversation tree on the canvas and type into it. There's no AI yet; this phase is purely "graph data in, pixels out".

**Requirements**
- R2.1 A three-region shell: sidebar, workbench and context bar (the side regions are empty placeholders).
- R2.2 The graph renders left to right with dagre, with no overlapping nodes, including forks.
- R2.3 User nodes take multi-line input, and the draft is saved to the store.
- R2.4 AI nodes show markdown content, a status badge, and stop / retry actions based on status.
- R2.5 Nodes are capped in size, showing the head plus a "truncated" indicator (Q5).
- R2.6 Clicking a node selects it.
- R2.7 LLM output can never inject HTML.
- R2.8 No new `shared/` types. Flow-specific types (React Flow node data) are local to `features/workbench/flow/`.

**What exists after this phase**

**Diagram: Phase 2 end state, graph data rendered on the canvas**

```mermaid
flowchart LR
    graphStore --> toFlowElements
    toFlowElements --> computeLayout
    computeLayout --> reactFlow[React Flow canvas]
    reactFlow --> UserInputNode
    reactFlow --> AIOutputNode
    UserInputNode -->|draft| graphStore
    reactFlow -->|click| selectionStore
```

**Done when**
- [ ] The app opens into a new graph with one empty user node, and typed text survives re-renders.
- [ ] `toFlowElements` and `computeLayout` tests pass on a forked fixture: one edge per parent-child pair, x increases with depth, and no two nodes overlap.
- [ ] Markdown containing `<script>` or `<img onerror>` renders as inert text.
- [ ] Long content is visibly capped, with the truncated indicator.
- [ ] Send / stop / retry are visible but are no-ops until P6.

**Steps**

**S10. Create `features/workbench/flow/nodeDimensions.ts`**: node width / max-height constants. Layout and `CappedContent` share them, so the two never disagree.

**Diagram: S10, shared node size constants and their users**

```mermaid
flowchart LR
    nodeDimensions --> computeLayout
    nodeDimensions --> CappedContent
```

**S11. Create `features/workbench/flow/toFlowElements.ts`** (pure, plus tests): `Graph` -> React Flow `nodes[]` + `edges[]` (`parentId -> id`).

**Diagram: S11, graph to React Flow elements conversion**

```mermaid
flowchart LR
    Workbench --> toFlowElements
    toFlowElements --> graphTypes
    toFlowElements --> computeLayout
```

**S12. Create `features/workbench/flow/computeLayout.ts`** (pure, plus tests): dagre, left-to-right, assigns positions.

**Diagram: S12, dagre layout step in the render pipeline**

```mermaid
flowchart LR
    toFlowElements --> computeLayout
    computeLayout --> dagre
    computeLayout --> nodeDimensions
```

**S13. Create `components/Markdown.tsx`**: renders markdown via react-markdown, with **no raw HTML** (closes the XSS path from LLM output).

**Diagram: S13, Markdown renderer and its users**

```mermaid
flowchart LR
    AIOutputNode --> Markdown
    ContextBar -.-> Markdown
```

**S14. Create `features/workbench/nodes/CappedContent.tsx`**: clamps children to max size, shows the head, fade + "truncated" indicator.

**Diagram: S14, CappedContent and its users**

```mermaid
flowchart LR
    UserInputNode --> CappedContent
    AIOutputNode --> CappedContent
    CappedContent --> nodeDimensions
```

**S15. Create `features/workbench/nodes/NodeStatusBadge.tsx`**: renders a `NodeStatus` visually.

**Diagram: S15, NodeStatusBadge and its inputs**

```mermaid
flowchart LR
    AIOutputNode --> NodeStatusBadge
    NodeStatusBadge --> graphTypes["NodeStatus"]
```

**S16. Create `features/workbench/nodes/NodeActions.tsx`**: stop / retry buttons, shown according to status. Purely presentational: it gets callbacks as props.

**Diagram: S16, NodeActions buttons and their callbacks**

```mermaid
flowchart LR
    AIOutputNode --> NodeActions
    NodeActions -->|onStop / onRetry| AIOutputNode
```

**S17. Create `features/workbench/nodes/UserInputNode.tsx`**: multi-line input, submits on send. It shows the model label. Draft text goes to the store.

**Diagram: S17, UserInputNode composition and store access**

```mermaid
flowchart LR
    Workbench -->|nodeTypes| UserInputNode
    UserInputNode -->|draft| graphStore
    UserInputNode --> CappedContent
    UserInputNode -.->|"send (S49)"| ChatController
```

**S18. Create `features/workbench/nodes/AIOutputNode.tsx`**: renders content, status and actions.

**Diagram: S18, AIOutputNode composition**

```mermaid
flowchart LR
    Workbench -->|nodeTypes| AIOutputNode
    AIOutputNode --> CappedContent
    AIOutputNode --> Markdown
    AIOutputNode --> NodeStatusBadge
    AIOutputNode --> NodeActions
    AIOutputNode -.->|"stop / retry (S49)"| ChatController
```

**S19. Create `features/workbench/Workbench.tsx`**: the React Flow canvas. It reads the active graph, derives elements and registers `nodeTypes`.

**Diagram: S19, Workbench canvas inputs and node types**

```mermaid
flowchart LR
    AppLayout --> Workbench
    Workbench --> graphStore
    Workbench --> toFlowElements
    Workbench --> UserInputNode
    Workbench --> AIOutputNode
    Workbench --> selectionStore
```

**S20. Create `layout/AppLayout.tsx`**: a three-region shell (sidebar | workbench | context bar). Layout only.

**Diagram: S20, AppLayout's three regions**

```mermaid
flowchart LR
    App --> AppLayout
    AppLayout --> Sidebar
    AppLayout --> Workbench
    AppLayout --> ContextBar
```

**S21. Create `renderer/src/main.tsx` + `App.tsx`**: React root. `App` creates the initial graph on mount and renders `AppLayout`. Until P5, the root model is `null`.

**Diagram: S21, renderer boot from index.html to AppLayout**

```mermaid
flowchart LR
    indexHtml --> mainTsx["main.tsx"]
    mainTsx --> App
    App --> AppLayout
    App -->|createGraph| graphStore
```

### Phase 3: LLM layer (main)

**Purpose:** main can talk to Anthropic and OpenAI through one interface the app owns, with the SDK confined to a single file so swapping it later touches nothing else.

**Requirements**
- R3.1 The LLM-facing types are created here: `ModelInfo` (added to `model.ts`), and `Msg` + `StreamEvent` (new `chat.ts`). Renderer-facing chat types wait for P6.
- R3.2 `LLMProvider` is the only LLM type the rest of main depends on.
- R3.3 The curated static model list covers Anthropic and OpenAI (Q17).
- R3.4 SDK stream parts are mapped to the app's own `StreamEvent`. SDK types never leave `AiSdkProvider`.
- R3.5 An `AbortSignal` cancels the request. Provider failures become an `error` event, not a thrown crash.
- R3.6 Keys arrive through an injected `getKey`. There's no settings dependency.

**What exists after this phase**

**Diagram: Phase 3 end state, LLM layer in main**

```mermaid
flowchart LR
    futureServices["ChatService / ModelService (P5, P6)"] -.-> LLMProvider
    AiSdkProvider -->|implements| LLMProvider
    AiSdkProvider --> aiSdk["ai + @ai-sdk/*"]
    AiSdkProvider --> modelCatalog
    getKeyStub["getKey (injected)"] --> AiSdkProvider
```

**Done when**
- [ ] Lint confirms `ai` / `@ai-sdk/*` are imported only in `AiSdkProvider.ts`.
- [ ] *(Proposed addition)* A unit test feeds a stubbed SDK stream and asserts the mapped `StreamEvent` sequence (text, finish, error, abort).
- [ ] `npm run typecheck` passes. Live calls are first exercised in P6.
- [ ] `chat.ts` contains only `Msg` and `StreamEvent`.

**Steps**

**S22. Extend `shared/types/model.ts` + create `shared/types/chat.ts`**: adds `ModelInfo` to `model.ts`. Creates `chat.ts` with `Msg` (role + content) and `StreamEvent` (provider to main: `text-delta`, `finish`, `error`). These are the provider contract's types, so they're created alongside it.

**Diagram: S22, LLM contract types and their consumers**

```mermaid
flowchart LR
    modelTypes["model.ts + ModelInfo"] --> LLMProvider
    chatTypes["chat.ts: Msg, StreamEvent"] --> LLMProvider
    chatTypes -.->|P6| StreamSession
```

**S23. Create `main/llm/modelCatalog.ts`**: the curated static model list per provider (Q17).

**Diagram: S23, static model catalog source**

```mermaid
flowchart LR
    AiSdkProvider -->|listModels| modelCatalog
```

**S24. Create `main/llm/LLMProvider.ts`** (interface): the single swap point for the SDK (4g).

**Diagram: S24, LLMProvider interface callers and implementer**

```mermaid
flowchart LR
    ChatService --> LLMProvider
    ModelService --> LLMProvider
    AiSdkProvider -->|implements| LLMProvider
```

**S25. Create class `AiSdkProvider`** (`main/llm/AiSdkProvider.ts`): implements `LLMProvider` with the AI SDK. It's the only file that imports `ai` / `@ai-sdk/*`, and it maps SDK stream parts to our `StreamEvent`. Keys come from an injected `getKey(provider)` function, so it has no dependency on `SettingsStore`.

**Diagram: S25, AiSdkProvider dependencies**

```mermaid
flowchart LR
    AiSdkProvider -->|implements| LLMProvider
    AiSdkProvider --> aiSdk["ai + @ai-sdk/anthropic + @ai-sdk/openai"]
    AiSdkProvider --> modelCatalog
    mainIndex["main/index.ts"] -->|"inject getKey"| AiSdkProvider
```

### Phase 4: IPC transport

**Purpose:** a single secure, typed transport between renderer and main. After this phase, no other code ever touches raw IPC. It's built right before Settings, its first consumer, and it ships with **no channels**: each later phase adds its own entries to the map.

**Requirements**
- R4.1 `channels.ts` provides the map shape and derives the preload allowlist from it. It starts empty. P5 adds `settings:*` / `models:list`, and P6 adds `chat:*`.
- R4.2 Preload exposes only `window.ipc = { invoke, on }`.
- R4.3 Calls on channels outside the allowlist are rejected at runtime.
- R4.4 `on` returns an unsubscribe function (no leaked listeners).
- R4.5 A wrong channel name or payload is a compile error on both sides.
- R4.6 Raw IPC APIs appear in exactly two files: `preload/index.ts` and `main/ipc/typedIpc.ts`.

**What exists after this phase**

**Diagram: Phase 4 end state, typed IPC transport**

```mermaid
flowchart LR
    futureChannels["renderer *Channel (P5, P6)"] -.-> windowIpc["window.ipc (typed)"]
    windowIpc --> preloadIndex["preload: allowlist check"]
    preloadIndex --> typedIpc["main typedIpc: handle / sendEvent"]
    typedIpc -.-> futureServices["main services (P5, P6)"]
    channelMap["channels.ts (empty map)"] -.-> windowIpc
    channelMap -.-> preloadIndex
    channelMap -.-> typedIpc
```

**Done when**
- [ ] Invoking any channel from DevTools throws (the allowlist is empty).
- [ ] Lint (`no-restricted-imports`) confirms `ipcRenderer` is only in preload and `ipcMain` / `webContents.send` only in `typedIpc.ts`.
- [ ] `npm run typecheck` passes.
- Note: typed round trips and the wrong-payload compile check are verified in P5 with the first real channel (`settings:get`).

**Steps**

**S26. Create `shared/ipc/channels.ts`**: the channel map shape (invoke channels: request + response types; event channels: payload type) and the allowlist derived from it. It contains no channels yet.

**Diagram: S26, channel map imported by all three processes**

```mermaid
flowchart LR
    channels["shared/ipc/channels.ts"] --> preload["preload/index.ts (allowlist)"]
    channels --> typedIpc["main/ipc/typedIpc.ts"]
    channels --> windowDts["window.d.ts"]
    laterPhases["P5, P6"] -.->|add entries| channels
```

**S27. Create `preload/index.ts`**: exposes `window.ipc = { invoke, on }` via `contextBridge`. Rejects channels not in the allowlist. `on` returns an unsubscribe function.

**Diagram: S27, preload bridge between renderer and main**

```mermaid
flowchart LR
    rendererChannels["renderer *Channel classes"] --> windowIpc["window.ipc"]
    windowIpc --> preloadIndex["preload/index.ts"]
    preloadIndex -->|allowlist check| channels
    preloadIndex --> ipcRenderer
```

**S28. Create `renderer/src/types/window.d.ts`**: types `window.ipc` against the channel map, so wrong channel names or payloads fail at compile time.

**Diagram: S28, window.ipc typing derived from the channel map**

```mermaid
flowchart LR
    channels --> windowDts["window.d.ts"]
    windowDts --> rendererChannels["renderer *Channel classes"]
```

**S29. Create `main/ipc/typedIpc.ts`** (functions `handle`, `sendEvent`): typed wrappers over `ipcMain.handle` and `webContents.send`. They're the only main-side IPC touchpoint.

**Diagram: S29, typedIpc as the only main-side IPC touchpoint**

```mermaid
flowchart LR
    services["Chat / Settings / Model services"] --> typedIpc
    typedIpc --> ipcMain
    typedIpc --> webContents["webContents.send"]
    channels --> typedIpc
```

### Phase 5: Settings and keys

**Purpose:** the user can store provider keys securely and choose a global default model, while the renderer never sees a key.

**Requirements**
- R5.1 The settings types (`SettingsSnapshot`) and the `settings:*` / `models:list` channel entries are created here, with the services that use them.
- R5.2 Keys are encrypted with `safeStorage` and stored in `userData/settings.json` (Q19).
- R5.3 The renderer only ever receives a `SettingsSnapshot` (`hasKey` + `defaultModel`).
- R5.4 Keys can be set and cleared per provider from a settings modal opened from the sidebar.
- R5.5 `models:list` only returns models for providers that have a key.
- R5.6 The chosen default model is used for the root node of new graphs (Q16).

**What exists after this phase**

**Diagram: Phase 5 end state, saving a key and reading the settings snapshot**

```mermaid
sequenceDiagram
    participant Modal as SettingsModal
    participant RStore as settingsStore
    participant Chan as SettingsChannel
    participant Svc as SettingsService
    participant Store as SettingsStore
    Modal->>RStore: setKey(provider, key)
    RStore->>Chan: setKey
    Chan->>Svc: "settings:setKey"
    Svc->>Store: encrypt + write
    Svc-->>Chan: SettingsSnapshot (no keys)
    Chan-->>RStore: snapshot
    RStore-->>Modal: provider shows "set"
```

**Done when**
- [ ] Entering a key shows "set", and the provider is still "set" after restarting the app.
- [ ] `settings.json` contains no plaintext key.
- [ ] No IPC response contains a key (checked in the DevTools IPC log or a test on `SettingsService`).
- [ ] Clearing a key flips it to "not set" and removes that provider's models from `models:list`.
- [ ] A new graph's root node shows the chosen default model.
- [ ] `SettingsStore` tests cover read, write and the cache, with `safeStorage` stubbed.
- [ ] A `@ts-expect-error` type test proves a wrong channel name or payload fails to compile (first real channels exist now).

**Steps**

**S30. Create `shared/types/settings.ts` + add settings and model channels to `channels.ts`**: `SettingsSnapshot` = `{ hasKey: Record<ProviderId, boolean>; defaultModel: ModelRef | null }`, which never contains keys. Channel entries: `settings:get`, `settings:setKey`, `settings:clearKey`, `settings:setDefaultModel`, `models:list`.

**Diagram: S30, settings types and channel entries**

```mermaid
flowchart LR
    settingsTypes["settings.ts: SettingsSnapshot"] --> channels["channels.ts + settings / models entries"]
    channels --> SettingsService
    channels --> ModelService
    channels --> SettingsChannel
    channels --> ModelChannel
```

**S31. Create class `SettingsStore`** (`main/settings/SettingsStore.ts`): owns the encrypted settings file in `userData`. It handles reads and writes, `safeStorage` encrypt/decrypt, and an in-memory cache. Kept separate from IPC so it's testable and reusable by `AiSdkProvider` (`getKey`).

**Diagram: S31, SettingsStore callers and storage**

```mermaid
flowchart LR
    SettingsService --> SettingsStore
    mainIndex -->|getKey| SettingsStore
    SettingsStore --> safeStorage
    SettingsStore --> settingsFile[("userData/settings.json")]
```

**S32. Create class `SettingsService`** (`main/settings/SettingsService.ts`): registers the `settings:*` handlers. It returns only a `SettingsSnapshot`, never keys.

**Diagram: S32, SettingsService handler registration**

```mermaid
flowchart LR
    mainIndex -->|register| SettingsService
    SettingsService --> typedIpc
    SettingsService --> SettingsStore
```

**S33. Create class `ModelService`** (`main/models/ModelService.ts`): registers `models:list`. It returns `provider.listModels()` filtered to providers with keys. It's its own class because model listing is neither chat nor settings.

**Diagram: S33, ModelService handler and model filtering**

```mermaid
flowchart LR
    mainIndex -->|register| ModelService
    ModelService --> typedIpc
    ModelService --> LLMProvider
    ModelService -->|hasKey| SettingsStore
```

**S34. Create classes `SettingsChannel` + `ModelChannel`** (`renderer/src/ipc/`): static-method wrappers over `window.ipc`, one per communication (4c).

**Diagram: S34, renderer settings and model channels**

```mermaid
flowchart LR
    settingsStore --> SettingsChannel
    ModelPicker --> ModelChannel
    DefaultModelSelect --> ModelChannel
    SettingsChannel --> windowIpc["window.ipc"]
    ModelChannel --> windowIpc
```

**S35. Create `store/settingsStore.ts`** (zustand): mirrors the `SettingsSnapshot` for the UI. Its actions call `SettingsChannel` and refresh the snapshot.

**Diagram: S35, settingsStore readers and channel**

```mermaid
flowchart LR
    SettingsModal --> settingsStore
    App -->|"load on mount"| settingsStore
    settingsStore --> SettingsChannel
```

**S36. Create `features/settings/ProviderKeyField.tsx`**: one provider's key input with a set / not-set indicator and clear. Write-only.

**Diagram: S36, ProviderKeyField placement and actions**

```mermaid
flowchart LR
    SettingsModal --> ProviderKeyField
    ProviderKeyField -->|"setKey / clearKey"| settingsStore
```

**S37. Create `features/settings/DefaultModelSelect.tsx`**: picks the global default model.

**Diagram: S37, DefaultModelSelect placement and data**

```mermaid
flowchart LR
    SettingsModal --> DefaultModelSelect
    DefaultModelSelect --> ModelChannel
    DefaultModelSelect -->|setDefaultModel| settingsStore
```

**S38. Create `features/settings/SettingsModal.tsx`**: the modal shell that composes the fields above.

**Diagram: S38, SettingsModal composition**

```mermaid
flowchart LR
    Sidebar -->|open| SettingsModal
    SettingsModal --> ProviderKeyField
    SettingsModal --> DefaultModelSelect
```

**S39. Create `features/sidebar/Sidebar.tsx`** (minimal): settings CTA only for now. The graph list comes in S55.

**Diagram: S39, minimal Sidebar with settings CTA**

```mermaid
flowchart LR
    AppLayout --> Sidebar
    Sidebar --> SettingsModal
    Sidebar -.->|later| GraphList
```

**S40. Wire settings into `main/index.ts`**: instantiate `SettingsStore`, `AiSdkProvider(getKey)`, `SettingsService`, `ModelService`.

**Diagram: S40, main wiring for settings, provider and models**

```mermaid
flowchart LR
    mainIndex --> SettingsStore
    mainIndex --> AiSdkProvider
    mainIndex --> SettingsService
    mainIndex --> ModelService
```

### Phase 6: Chat streaming

**Purpose:** the v1 core loop working end to end: send a message, watch it stream, stop it, retry it, and run several forks at once.

**Requirements**
- R6.1 The renderer-facing chat types (`ChatStartRequest`, `ChatEvent`) and the `chat:start` / `chat:abort` / `chat:event` channel entries are created here.
- R6.2 Sending from a user node creates an AI child and streams into it.
- R6.3 Main holds the original copy. The renderer applies `append` deltas, batched once per frame, and `final` reconciles the full text (4f).
- R6.4 A `seq` gap is detected, and `final` repairs it.
- R6.5 Errors are shown on the failing node.
- R6.6 Stop aborts the request and keeps the partial content.
- R6.7 On `ready` or `aborted`, an empty user child is auto-spawned (Q21).
- R6.8 Retry works in place, or creates a new AI sibling when the spawned child is no longer idle (Q22, Q23).
- R6.9 Concurrent streams on different forks are independent (Q14).
- R6.10 The prompt history is the root-to-node path only. `ChatController` maps the `MessageNode` path from `buildHistory` to `Msg[]`.

**What exists after this phase**

**Diagram: Phase 6 end state, end-to-end send and stream across processes**

```mermaid
sequenceDiagram
    participant UI as UserInputNode
    participant Ctrl as ChatController
    participant Chan as ChatChannel
    participant Svc as ChatService
    participant Sess as StreamSession
    participant Batch as DeltaBatcher
    UI->>Ctrl: send(userNodeId)
    Ctrl->>Ctrl: buildHistory + addAssistantChild
    Ctrl->>Chan: start(aiNodeId, model, history)
    Chan->>Svc: "chat:start"
    Svc->>Sess: create
    loop tokens
        Sess-->>Chan: append(seq, delta)
        Chan-->>Batch: buffer
        Batch-->>Ctrl: flush per frame to graphStore
    end
    Sess-->>Chan: final(full text)
    Chan-->>Ctrl: reconcile, ready, spawn user child
```

**Done when**
- [ ] `StreamSession` tests: event order, `seq` increments, abort stops emission, provider error leads to an `error` event.
- [ ] `DeltaBatcher` tests: multiple deltas within one frame mean one flush, and a `seq` gap is flagged.
- [ ] Manual check, with real keys: send streams visibly, and after `ready` an empty user node appears.
- [ ] Manual check: an invalid key produces a visible error on the node, and retry reuses that node.
- [ ] Manual check: stop keeps the partial text and spawns a user node. Retry before typing reuses the node; retry after typing creates an AI sibling.
- [ ] Manual check: two forks stream at the same time without mixing content.
- [ ] Manual check: a branch's request contains only its own path (verified in a main-side debug log or test).

**Steps**

**S41. Extend `shared/types/chat.ts` + add chat channels to `channels.ts`**: adds `ChatStartRequest` and `ChatEvent` (main to renderer: `append`, `final`, `error`, `aborted`, each with `nodeId` + `seq`). Channel entries: invoke `chat:start`, `chat:abort`; event `chat:event`.

**Diagram: S41, chat IPC types and channel entries**

```mermaid
flowchart LR
    chatTypes["chat.ts + ChatStartRequest, ChatEvent"] --> channels["channels.ts + chat entries"]
    channels --> ChatService
    channels --> ChatChannel
    chatTypes --> StreamSession
    chatTypes --> applyChatEvent
```

**S42. Create class `StreamSession`** (`main/chat/StreamSession.ts`, plus tests): one per in-flight AI node. It owns the `AbortController`, the original-copy buffer and the `seq` counter. It consumes the provider stream and emits `ChatEvent`s through a callback. Isolating per-request state is what makes concurrent streams (Q14) trivial.

**Diagram: S42, StreamSession per in-flight AI node**

```mermaid
flowchart LR
    ChatService -->|"create / abort"| StreamSession
    StreamSession --> LLMProvider
    StreamSession -->|"emit ChatEvent"| ChatService
```

**S43. Create class `ChatService`** (`main/chat/ChatService.ts`): registers `chat:start` / `chat:abort` and keeps `Map<nodeId, StreamSession>`. It forwards events to the sender's `webContents` and removes the session when it ends.

**Diagram: S43, ChatService handlers and session map**

```mermaid
flowchart LR
    mainIndex -->|register| ChatService
    ChatService --> typedIpc
    ChatService --> StreamSession
    ChatService -->|"chat:event"| rendererProc[renderer]
```

**S44. Wire `ChatService` into `main/index.ts`**.

**Diagram: S44, main wiring for ChatService**

```mermaid
flowchart LR
    mainIndex --> ChatService
    ChatService --> AiSdkProvider
```

**S45. Create class `ChatChannel`** (`renderer/src/ipc/ChatChannel.ts`): static `start`, `abort`, `subscribe(nodeId, handler)`. It holds one `chat:event` listener and dispatches by `nodeId` (4c).

**Diagram: S45, ChatChannel routing events by nodeId**

```mermaid
flowchart LR
    ChatController --> ChatChannel
    ChatChannel --> windowIpc["window.ipc"]
    ChatChannel -->|"per-node handler"| ChatController
```

**S46. Create class `DeltaBatcher`** (`renderer/src/chat/DeltaBatcher.ts`, plus tests): buffers `append` deltas per node and flushes once per animation frame. It also validates `seq` and flags gaps (4f). It's a class because it holds per-node buffers and the scheduled frame.

**Diagram: S46, DeltaBatcher per-frame flush**

```mermaid
flowchart LR
    ChatController -->|append events| DeltaBatcher
    DeltaBatcher -->|"flush(nodeId, text)"| applyChatEvent
```

**S47. Create `renderer/src/chat/applyChatEvent.ts`** (function): maps one `ChatEvent` to store mutations. On `final` it replaces the content and sets `ready`. On `error` it sets the error. On `aborted` it keeps the partial content. On `ready` / `aborted` it auto-spawns the user child (Q21).

**Diagram: S47, chat events mapped to store mutations**

```mermaid
flowchart LR
    DeltaBatcher --> applyChatEvent
    ChatController -->|"final / error / aborted"| applyChatEvent
    applyChatEvent --> graphStore
```

**S48. Create class `ChatController`** (`renderer/src/chat/ChatController.ts`): the renderer-side orchestrator for the commands `send(userNodeId)`, `stop(aiNodeId)` and `retry(aiNodeId)`. It builds history, creates or resets the AI node, subscribes, and starts. `retry` resets in place if `canRetryInPlace`, and otherwise creates a new AI sibling (3a). It's a class because it holds active subscriptions and owns the `DeltaBatcher` instance.

**Diagram: S48, ChatController commands and collaborators**

```mermaid
flowchart LR
    UserInputNode -->|send| ChatController
    AIOutputNode -->|"stop / retry"| ChatController
    ChatController -->|buildHistory, addAssistantChild| graphStore
    ChatController --> ChatChannel
    ChatController --> DeltaBatcher
    ChatController --> applyChatEvent
```

**S49. Wire `UserInputNode` send and `AIOutputNode` stop / retry to `ChatController`**: replaces the dashed links from S17 / S18.

### Phase 7: Model selection

**Purpose:** each branch can run its own model, chosen with `/model` from the user node.

**Requirements**
- R7.1 Typing `/model` in a user node opens a dropdown of the models available with the user's keys.
- R7.2 On a leaf user node, selecting a model only sets the model for the next send.
- R7.3 On a non-leaf user node, selecting a model sets it and forks: a new AI sibling is created with that model (4g).
- R7.4 The node shows its model label. New user nodes inherit their model (Q18).
- R7.5 No new `shared/` types or channels: it reuses `ModelInfo` and `models:list` from P3 / P5.

**What exists after this phase**

**Diagram: Phase 7 end state, /model selection to leaf send or fork**

```mermaid
flowchart LR
    slash["/model typed"] --> picker[ModelPicker]
    picker --> select{selected}
    select --> setModel["setUserModel"]
    setModel --> isLeaf{"leaf node?"}
    isLeaf -->|yes| waitSend["used on next send"]
    isLeaf -->|no| fork["ChatController.send: new AI sibling"]
```

**Done when**
- [ ] `/model` opens the picker. Esc or a selection closes it and removes the `/model` text.
- [ ] A leaf node change has no side effects until send.
- [ ] A non-leaf node change immediately produces a new AI sibling streaming from the new model.
- [ ] A user node spawned under that branch shows the inherited model.

**Steps**

**S50. Create `features/workbench/model-picker/useSlashCommand.ts`** (hook): detects `/model` in the input and exposes open/close state. Detection only.

**Diagram: S50, slash command detection hook**

```mermaid
flowchart LR
    UserInputNode --> useSlashCommand
    useSlashCommand -->|open| ModelPicker
```

**S51. Create `features/workbench/model-picker/ModelPicker.tsx`**: a dropdown of `models:list`. `onSelect` calls `graphStore.setUserModel`. If the user node is non-leaf, it then calls `ChatController.send` (fork, 4g).

**Diagram: S51, ModelPicker data and selection effects**

```mermaid
flowchart LR
    UserInputNode --> ModelPicker
    ModelPicker --> ModelChannel
    ModelPicker -->|setUserModel| graphStore
    ModelPicker -->|"non-leaf: send"| ChatController
```

### Phase 8: Keyboard navigation

**Purpose:** move around the tree without the mouse, following section 5.

**Requirements**
- R8.1 Left goes to the parent. Right goes to the active child, or the first child if none is active.
- R8.2 Up / Down move between siblings and stop at the edges, without wrapping (Q8).
- R8.3 Navigating to a sibling records it as the parent's active child.
- R8.4 Keys are ignored while a text input is focused.
- R8.5 The view centres on the newly selected node.
- R8.6 `Direction` is a local type in `navigation/`, not `shared/`, because only the renderer uses it.

**What exists after this phase**

**Diagram: Phase 8 end state, arrow-key moves across the tree**

```mermaid
flowchart LR
    U1[user root] -->|Right| A1[AI 1]
    A1 -->|Left| U1
    A1 -->|Down| A2["AI 2 (fork)"]
    A2 -->|Up| A1
    A2 -->|Right| U2["user child of AI 2"]
```

**Done when**
- [ ] `navigate.test.ts` covers all four directions, root (Left returns null), leaf (Right returns null), first / last sibling (no wrap), and active-child memory.
- [ ] Manual check: arrows move the selection and the view follows. Typing arrows inside a user node only moves the text cursor.

**Steps**

**S52. Create `features/workbench/navigation/navigate.ts`** (pure, plus tests): `(graph, nodeId, direction) -> nodeId | null`. It implements the rules in section 5, including stopping at the edges.

**Diagram: S52, pure navigate function and its inputs**

```mermaid
flowchart LR
    useKeyboardNavigation --> navigate
    navigate --> graphTypes
    tests["navigate.test.ts"] --> navigate
```

**S53. Create `features/workbench/navigation/useKeyboardNavigation.ts`** (hook): listens for arrow keys when no input is focused. It calls `navigate`, updates the selection and `activeChildId`, and centres the view.

**Diagram: S53, keyboard hook wiring to selection and view**

```mermaid
flowchart LR
    Workbench --> useKeyboardNavigation
    useKeyboardNavigation --> navigate
    useKeyboardNavigation --> selectionStore
    useKeyboardNavigation -->|setActiveChild| graphStore
    useKeyboardNavigation -->|setCenter| reactFlow[React Flow instance]
```

### Phase 9: Secondary

**Purpose:** see a selected node in full, and switch between conversations.

**Requirements**
- R9.1 The context bar shows the selected node uncapped, as markdown, and updates live while that node streams.
- R9.2 The sidebar lists graphs with the most recently updated first, has a new-graph button, and clicking a graph switches the workbench to it.
- R9.3 Switching graphs doesn't interrupt streams running in other graphs. Their results land in the right graph.

**What exists after this phase**

**Diagram: Phase 9 end state, context bar and graph list data flow**

```mermaid
flowchart LR
    selectionStore --> ContextBar
    graphStore --> ContextBar
    graphStore --> GraphList
    GraphList -->|"setActiveGraph / createGraph"| graphStore
    graphStore --> Workbench
```

**Done when**
- [ ] Selecting a truncated node shows its full text in the context bar, and that text grows live during streaming.
- [ ] Creating a second graph lists it at the top, and switching back restores the first graph intact.
- [ ] Starting a stream, switching graphs, and returning shows the completed response in the original graph.
- [ ] Every checklist from P0 to P8 still passes (regression).

**Steps**

**S54. Create `features/context-bar/ContextBar.tsx`**: full, uncapped render of the selected node.

**Diagram: S54, ContextBar placement and data**

```mermaid
flowchart LR
    AppLayout --> ContextBar
    ContextBar --> selectionStore
    ContextBar --> graphStore
    ContextBar --> Markdown
```

**S55. Create `features/sidebar/GraphList.tsx`**: lists graphs sorted by `updatedAt`, a new-graph button, and switches `activeGraphId`.

**Diagram: S55, GraphList placement and data**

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
- ~~Q23: Retry aborted node with a non-empty child~~ RESOLVED: create a new AI sibling, in this case only (S7, S48).
- ~~Q24: Build tooling~~ RESOLVED: electron-vite.
- ~~Q25: State library~~ RESOLVED: zustand.
- ~~Q26: Package manager~~ RESOLVED: npm.
- ~~Q27: Tests~~ RESOLVED: vitest, pure modules only.
- Q28: Some Done-when checks propose tests outside "pure modules only" (Q27): the `AiSdkProvider` stream mapping (P3), `SettingsStore` with `safeStorage` stubbed (P5), and the no-key-leak check on `SettingsService` (P5). Keep them, or switch those checks to manual?
- Q29: Done-when checks also add two lint rules not in S2: `ai` / `@ai-sdk/*` only in `AiSdkProvider.ts`, and `ipcRenderer` / `ipcMain` only in their single files. Fold them into S2?
