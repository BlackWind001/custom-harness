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
- Open: state lib (zustand fits React Flow well), LLM provider, persistence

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
  status?: 'streaming' | 'done' | 'error';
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

## 4. Workbench Flow

```mermaid
flowchart LR
    GraphStore[(GraphStore)] -->|load graph| Workbench
    Workbench --> UserInputNode["UserInputNode (multi-line)"]
    UserInputNode -->|submit| AI["AI (data flow: TBD by you)"]
    AI -->|stream| AIOutputNode["AIOutputNode (connected child)"]
```
- The LLM-to-main-to-renderer data flow is left for your later iteration.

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
- Q9: Is the root always a user node? (assumed yes)
- Q3: Auto-layout (dagre/elkjs) or manually draggable node positions (positions then get persisted)?
- Q4: After an AI response finishes, does a new empty user input node auto-spawn as its child?
- Q5: Streaming into a capped node: show the head or the tail?
- Q6: Persistence: JSON files per graph in `userData`, or SQLite? Can be deferred for v1, in-memory is enough.
- Q7: LLM provider(s) and whether the harness will later have tools/agent loops. That changes the node types: tool-call nodes?
- Q8: Up/Down at the first or last sibling: wrap around or stop?
