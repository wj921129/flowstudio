<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-light.svg" />
  <source media="(prefers-color-scheme: light)" srcset="assets/logo-dark.svg" />
  <img src="assets/logo.svg" alt="FlowStudio logo" width="80" />
</picture>

# FlowStudio

**Real-Time Collaborative Diagramming Platform for Humans & AI Agents**

[![Version](https://img.shields.io/badge/version-0.1.0-2563EB?style=flat-square&labelColor=0F172A)](#quick-start)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-22C55E?style=flat-square&logo=node.js&logoColor=white&labelColor=0F172A)](#quick-start)
[![pnpm >= 9](https://img.shields.io/badge/pnpm-%3E%3D9-F69220?style=flat-square&logo=pnpm&logoColor=white&labelColor=0F172A)](#quick-start)
[![MCP 9 Core Tools](https://img.shields.io/badge/MCP-9%20core%20tools-8B5CF6?style=flat-square&labelColor=0F172A)](#ai-agent-integration-mcp)
[![21 Node Types](https://img.shields.io/badge/nodes-21%20types%20%C2%B7%205%20paradigms-0EA5E9?style=flat-square&labelColor=0F172A)](#deterministic-rendering-paradigms)
[![Tests](https://img.shields.io/badge/tests-96%20suites%20%C2%B7%20601%20cases-10B981?style=flat-square&labelColor=0F172A)](#automated-testing)
[![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white&labelColor=0F172A)](#tech-stack)
[![React 19](https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react&logoColor=white&labelColor=0F172A)](#tech-stack)
[![Fastify 5](https://img.shields.io/badge/Fastify-5-202020?style=flat-square&logo=fastify&logoColor=white&labelColor=0F172A)](#tech-stack)

English · [简体中文](README.zh-CN.md) · [Quick Start](#quick-start) · [Paradigms](#deterministic-rendering-paradigms) · [Architecture](#architecture) · [MCP Integration](#ai-agent-integration-mcp) · [Security](#permissions--environment-variables)

</div>

<br />

**FlowStudio** is a full-stack TypeScript collaborative diagramming platform built for **flowcharts, swimlanes, call trees, system topologies, and timelines**, centered on **Human-AI Co-Governance**. Powered by Yjs CRDT, Hocuspocus v4, React 19, Fastify 5, SQLite, and a native [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) endpoint, it lets human teams and external AI agents (Antigravity, Cursor, Claude Desktop, or custom agents) edit the exact same live canvas safely—running seamlessly on a **local machine, private network, self-hosted server, or cloud deployment behind a reverse proxy**.

| Node Types | Rendering Paradigms | Core MCP Tools | Automated Tests |
| :---: | :---: | :---: | :---: |
| **21**<br><sub>Flow · Swimlane · Arch · UML · Shapes</sub> | **5**<br><sub>13 built-in presets · 3 edge routes</sub> | **9**<br><sub>Default-closed probing guard</sub> | **96 / 601**<br><sub>Unit · E2E · 5-client CRDT</sub> |

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/preview-canvas-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/preview-canvas-light.png" />
    <img src="assets/preview-canvas-light.png" alt="FlowStudio live canvas rendering a circuit-flow diagram with dual-layer nodes, early-exit wings, and AI co-governance banner" width="100%" />
  </picture>
  <br />
  <sub><em>Live editor canvas rendering the built-in <code>flowchart-circuit-code</code> preset with light/dark adaptive themes, dual-layer node details, minimap, and AI batch controls.</em></sub>
</p>

---

## Key Capabilities

| Area | What FlowStudio Provides |
| :--- | :--- |
| **Real-Time Collaboration** | Yjs CRDT + Hocuspocus v4 WebSocket sync, live remote cursors, colored collaborator avatars, selection highlights, viewport follow ("spotlight") mode, client-isolated Undo/Redo, and anchored comment threads with Review Mode. |
| **Human-AI Co-Governance** | Native Fastify `/mcp` endpoint (JSON-RPC 2.0 / Streamable HTTP) plus an auto-starting cross-platform stdio bridge. Live-first writes go through the real CRDT transaction layer, tracked by `AiBatchManager` with Visual Diff review and **field-level conflict-safe undo** that always preserves human edits. |
| **21 Node Types & Rich UX** | Single-source registry across **5 categories**: Flow (`start-end`, `process`, `decision`, `io`, `document`, `subprocess`, `database`), Swimlane (`pool`, `lane`), Cloud Architecture (`arch-microservice`, `arch-gateway`, `arch-db-shard`, `arch-cache`, `arch-k8s-pod`, `arch-docker`), UML Sequence (`uml-lifeline`, `uml-activation`, `uml-message`), and Shapes (`comment`, `group`, `rich-card`). Supports four-layer business-vs-code separated hover cards (`title` + plain-business `content` + always-visible `keyRules` summary pills + multi-business `detailItems` (reserved for non-branching homogeneous checks inside an atomic step; routing decisions must be modeled as canvas `decision` nodes) with per-item bottom-right copyable code refs + collapsible `techDetail` + node-level `sourceLocation`/`implLocation` supporting `bizLabel|file:line`, with non-truncating `:line` numbers and automatic legacy list/semicolon/inline file:line formatting), inline IME-safe text editing, pixel snapping/guides, split-insert on edges, and 3-level locking (`none` / `position` / `full`) from the property panel. |
| **Deterministic Layout & Routing** | 5 shared rendering paradigms plus `elkjs` swimlane-aware auto-layout (global causal topology first, local lane projection second to prevent cross-lane backflow). 3 routing modes (**orthogonal**, **straight**, **brace** arc convergence/divergence), 3 stroke styles (`solid` / `dashed` / `dotted`), arbitrary border anchoring (`side@0.04~0.96`), spatial-grid A* obstacle avoidance, bridge jumps, and collinear overlap widening. |
| **Workspace Organization** | Single-level shared folders (SQLite v3; deleting a folder safely returns diagrams to Uncategorized), `@dnd-kit/react` drag handles with GPU `DragOverlay` (plus menu move fallback), semantic SVG mini-thumbnails, 13 built-in templates, and a built-in **AI Setup Guide** panel with dynamic endpoint URLs and 1-click config copy. |
| **Snapshots, Export & Interop** | Lossless diff-based snapshot engine (single CRDT transaction restore with zero disconnects and save-as-new), automatic change-aware snapshots with countdown indicator, **Mermaid** bidirectional drawer, **Draw.io** & **BPMN 2.0** import/export, standalone offline **HTML**, Retina 2x **PNG**, vector **SVG**, and **JSON** export, plus full-screen Presentation Mode with dynamic watermarks. |
| **Permissions & Admin Mode** | Every diagram generates a unique random `editSign`. REST write routes and WebSocket connections enforce dual-layer authorization (links without a valid sign default to read-only, while MCP writes remain enabled by default). Share menu separates read-only vs. editable (`#/diagram/:id?sign=...`) links with one-click sign rotation that immediately downgrades old sessions. Includes a hidden super-admin mode (`Ctrl+Shift+Alt+A` or 5 clicks on the logo within 2 s) backed by SHA-256 hashed SQLite sessions. |

---

## Deterministic Rendering Paradigms

Both human interactions and AI MCP calls share the exact same layout and port-allocation core in [`packages/shared/src/render/`](packages/shared/src/render/). Every paradigm defaults to **`vertical`** orientation and supports explicit **`horizontal`** orthogonal transposition.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/paradigms-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/paradigms-light.svg" />
    <img src="assets/paradigms-light.svg" alt="FlowStudio 5 Deterministic Rendering Paradigms and 3 Edge Routing Modes" width="100%" />
  </picture>
</p>

| Paradigm | Best For | Key Layout Guarantees |
| :--- | :--- | :--- |
| **`circuit-flow`** | Business & code control flows (default) | Coaxial entry/exit, centered sibling branches, pure-straight lateral `earlyExit` wings, 2–5 parallel orthogonal branch tracks (`14px` spacing) with automatic `brace` arcs at ≥ 6 branches, adaptive semantic edge-label wrapping & dynamic spacing, obstacle-free side-corridor `jump` routing, clean `loop` return arcs, and **single-layer `groups`** (opt-in on large diagrams for cohesive complex sub-domains while keeping the main trunk and top-level decisions exposed, `collapsed: false` by default) with local compact collapse overview (aggregated `__proxy__` edges) and an isolated **Picture-in-Picture (PiP)** sub-canvas overlay supporting drag-to-reposition with auto-expanding parent bounds synced in real time via Yjs. |
| **`swimlane`** | Cross-role / cross-system processes | Frosted `pool → lane → node` hierarchy (vertical or horizontal), centered main trunk, left/right bypass for guard exits, and host-aligned annotations. |
| **`tree`** | API call chains & org charts | Straight-line hierarchical expansion by default, multi-parent shared convergence nodes, and optional per-edge orthogonal loop overrides. |
| **`tiered-dag`** | System & deployment topologies | Centered layered DAG placing gateways, services, queues, caches, and databases into crisp horizontal or vertical tiers. |
| **`timeline-annotated`** | Release plans & linear stages | Strictly linear milestone backbone with automatically aligned side callout annotations. |

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/preview-swimlane-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/preview-swimlane-light.png" />
    <img src="assets/preview-swimlane-light.png" alt="FlowStudio vertical swimlane diagram preview showing frosted multi-lane order risk review flow" width="100%" />
  </picture>
  <br />
  <sub><em>Built-in <code>swimlane-vertical-business</code> preset rendered inside FlowStudio with frosted vertical lanes, cross-lane orthogonal routing, and attached callout note.</em></sub>
</p>

---

## Quick Start

### Prerequisites

- **Node.js** `>= 20.0.0`
- **pnpm** `>= 9.0.0`

### 1. Clone, Install & Build

```bash
git clone https://github.com/wj921129/flowstudio.git
cd flowstudio

# Install workspace dependencies
pnpm install

# Build shared, server, and web packages
pnpm build
```

### 2. Single-Process Production Start (Recommended)

FlowStudio serves the built React app, REST API, Hocuspocus WebSocket (`/collaboration`), health probe (`/health`), and MCP endpoint (`/mcp`) from a **single Node.js process**:

```bash
# Option A: Interactive foreground start (builds, checks port, opens browser)
scripts\start.bat
# or:
pnpm start

# Option B: Headless background start / restart (ideal for CI, servers & agents)
pnpm restart                    # stop.bat --yes && start.bat --background
scripts\restart.bat --skip-build
scripts\start.bat --background
scripts\stop.bat --yes

# Option C: Cross-platform direct Node.js start (Linux / macOS / Docker / Cloud)
NODE_ENV=production PORT=3000 HOST=0.0.0.0 node packages/server/dist/index.js
```

Once ready, verify the health endpoint:

```bash
curl http://127.0.0.1:3000/health
# {"status":"ok","service":"flowstudio"}
```

The startup banner prints both the local URL (`http://127.0.0.1:3000`) and your host's auto-detected IPv4 address for convenient local/private-network access, while binding to `0.0.0.0` by default for remote or reverse-proxied deployments.

### 3. Development Mode

```bash
# Frontend Vite dev server (default port 5173)
pnpm dev

# Backend dev server
pnpm dev:server

# Windows dual-window dev launcher
scripts\dev-all.bat
```

---

## Architecture

FlowStudio uses a **pnpm workspace Monorepo** in full-stack TypeScript, where human browser sessions and AI MCP requests converge on the same transactional Yjs CRDT server core:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/architecture-light.svg" />
    <img src="assets/architecture-light.svg" alt="FlowStudio Human-AI Co-Governance Architecture" width="100%" />
  </picture>
</p>

### Workspace Modules

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **Shared Layer** | [`packages/shared/`](packages/shared) | Zod 4 contracts, 21-node SSOT registry, 5 deterministic rendering paradigms, port allocator, and Mermaid / Draw.io / BPMN 2.0 bridges. |
| **Server Core** | [`packages/server/`](packages/server) | Fastify 5 REST API, `/health`, native `/mcp` endpoint (9 core tools), Hocuspocus v4 WebSocket server, `DocumentWriter`, `AiBatchManager`, SQLite v3 repository, and dual-layer auth service. |
| **Web Frontend** | [`packages/web/`](packages/web) | React 19 + `@xyflow/react` 12 + Tailwind CSS v4 canvas, Yjs bridge & Awareness UI, `@dnd-kit/react` folder dashboard, built-in AI Setup Guide, snapshots, comments, presentation, and export tools. |
| **MCP Stdio Bridge** | [`mcp/flowstudio-mcp.cjs`](mcp/flowstudio-mcp.cjs) | Cross-platform stdio ↔ Streamable HTTP bridge with automatic local server launch, single-flight lock, and self-healing reconnection. |
| **Ops Scripts** | [`scripts/`](scripts) | Windows startup/stop/restart helpers (`start.bat`, `stop.bat`, `restart.bat`, `dev-all.bat`, `pull.bat`) and SVG geometry acceptance renderer (`render-acceptance-svg.mjs`). |

<details>
<summary>Expand full directory tree</summary>

```text
flowstudio/
├── packages/
│   ├── shared/
│   │   ├── src/edge-label-layout.ts # Adaptive semantic edge-label wrapping & gap sizing
│   │   ├── src/schemas/          # Unified Zod 4 schemas (diagrams, folders, ops, snapshots)
│   │   ├── src/render/           # 5 deterministic renderers + parallel-track-router + transpose + tree/circuit layouts
│   │   ├── src/spec/             # DiagramSpec normalization & 13 built-in presets
│   │   ├── src/interop/          # Draw.io / BPMN 2.0 XML bridges & safety limits
│   │   └── tests/                # Schema, routing, port allocator & render unit tests
│   ├── server/
│   │   ├── src/auth/             # editSign verification, SHA-256 admin sessions & rate limiter
│   │   ├── src/db/               # SQLite v3 repository (diagrams, folders, snapshots, sessions)
│   │   ├── src/collaboration/    # Hocuspocus v4, DocumentWriter, AiBatchManager, compaction
│   │   ├── src/mcp/              # Fastify /mcp plugin, drawing templates & decoupled op executor
│   │   ├── src/routes/           # REST routes (diagrams, folders, admin)
│   │   └── tests/                # Unit, API, auth, MCP & 5-client CRDT E2E tests
│   └── web/
│       ├── src/features/
│       │   ├── auth/             # Sign storage, URL sign stripping, secret admin trigger & modal
│       │   ├── canvas/           # 21 node types, frosted Pool/Lane, A* routing, brace/orthogonal/straight edges
│       │   ├── collaboration/    # YjsDocBridge, cursors, avatars, AI batch banner & Visual Diff
│       │   ├── comments/         # Anchored pins, threads, reactions & Review Mode
│       │   ├── dashboard/        # Folder sidebar, @dnd-kit/react drag-drop, templates & AI Setup Guide
│       │   ├── layout/           # elkjs swimlane-aware auto-layout & spacing controls
│       │   ├── snapshot/         # Timeline drawer, lossless diff restore & Visual Diff
│       │   └── theme/            # Light/dark design tokens (tokens.css)
│       └── tests/                # Frontend algorithm, interop & component tests
├── .github/workflows/            # CI prebuild & GitHub Release workflow (release.yml)
├── assets/                       # README brand logo, vector diagrams & light/dark previews
├── data/                         # Runtime SQLite database & WAL (gitignored)
├── mcp/                          # stdio <-> HTTP MCP bridge (flowstudio-mcp.cjs)
├── scripts/                      # Operational & geometry acceptance scripts
└── .work/                        # Internal PRD & chronological dev/bug logs
```

</details>

---

## AI Agent Integration (MCP)

FlowStudio exposes a native Fastify MCP server at **`/mcp`** (JSON-RPC 2.0 / Streamable HTTP) and also ships [`mcp/flowstudio-mcp.cjs`](mcp/flowstudio-mcp.cjs) for stdio-based MCP hosts. You can also view dynamic copy-ready snippets directly inside the app under **Dashboard → AI Setup Guide**.

### Mode 1: Local Stdio Bridge (Auto-Start & Self-Healing)

When `--url` points to localhost (`127.0.0.1`, `localhost`, or `::1`), `flowstudio-mcp.cjs` automatically probes `/health`, builds missing artifacts if needed, starts FlowStudio silently in the background, and transparently recovers after restarts.

Add this to your client config (`~/.gemini/config/mcp_config.json`, `~/.cursor/mcp.json`, or Claude Desktop config):

```json
{
  "mcpServers": {
    "flowstudio": {
      "command": "node",
      "args": [
        "<project-root>/mcp/flowstudio-mcp.cjs",
        "--url",
        "http://127.0.0.1:3000/mcp"
      ]
    }
  }
}
```

### Mode 2: Direct HTTP MCP (Remote / Self-Hosted / Cloud)

For deployed servers or HTTP-capable MCP clients, connect straight to your instance's `/mcp` endpoint without cloning the repository locally:

```json
{
  "mcpServers": {
    "flowstudio": {
      "url": "https://your-flowstudio-host/mcp"
    }
  }
}
```

*(In Antigravity, use `"serverUrl"` instead of `"url"` for HTTP MCP servers.)*

<details>
<summary>Bridge CLI flags & entry-guard policy</summary>

- **Bridge flags** (`mcp/flowstudio-mcp.cjs`): `--url <url>`, `--no-autostart`, `--startup-timeout <ms>`, `--request-timeout <ms>`, `--server-entry <path>`.
- **Bridge env vars**: `FLOWSTUDIO_MCP_URL`, `FLOWSTUDIO_MCP_AUTOSTART` (`0`/`false`/`no` to disable).
- **Default-closed entry guard**: To prevent AI agents from wasting tokens probing the entire database or enumerating templates, `list_diagrams` and `resources/list` / `resources/read` are **hidden by default** (returning JSON-RPC `-32601`). Enable them explicitly on the server with `FLOWSTUDIO_MCP_ENABLE_LIST=1` and/or `FLOWSTUDIO_MCP_ENABLE_RESOURCES=1`.

</details>

### The 9 Core MCP Tools

| Tool | When to Call | Description |
| :--- | :--- | :--- |
| `get_drawing_template` | **First call before drawing** | Specify `diagramType` (`flowchart` / `swimlane` / `tree` / `topology` / `timeline`), `edgeRouting` (`orthogonal` / `straight` / `brace`), and optional `orientation` (default `vertical`) to receive the single matching compact template & rules. |
| `create_diagram` | When creating a new diagram | Creates a blank diagram and returns its `diagramId` and direct browser URL; follow immediately with `scaffold_diagram`. |
| `get_diagram` | Known `diagramId`, full edit | Returns all nodes (including `title` / `content` / `keyRules` / `detailItems` / `techDetail` / `sourceLocation` / `implLocation` / `laneId` / `groupId`), edges, routing metadata, swimlanes (`lanes`), and groups (`groups`). Prefer `search_nodes` for partial lookups. |
| `search_nodes` | Targeted lookup | Filters nodes and their incident edges by keyword (`title` / `label` / `content` / `keyRules` / `detailItems` / `techDetail` / `sourceLocation` / `implLocation`), `laneId`, `groupId`, or `type` to keep context compact. |
| `get_selection` | Only when user references selection | Reads live Awareness selections for a specific collaborator or all online users. |
| `scaffold_diagram` | Initial / full-diagram render | Generates or re-renders an entire diagram from a `DiagramSpec` across all 5 paradigms with four-layer business-vs-code node details (`title`/`content`/`keyRules`/`detailItems`/`techDetail`/`sourceLocation`/`implLocation`, plus `bizLabel|file:line`; `detailItems` stays strictly atomic while routing splits into `decision` nodes; `circuit-flow` `groups` stay restrained for large cohesive sub-domains with exposed trunks and `collapsed: false` by default), early-exit wings, adaptive edge-label wrapping (`adaptiveEdgeLabels`, default `true`), parallel orthogonal tracks (2–5 branches) & auto-widened `brace` arcs (≥ 6 branches), port allocation, and soft geometry/semantic `warnings` (including overloaded-branch, coarse-granularity, and group-structure health checks). |
| `apply_ops` | Incremental edits | Executes atomic batched edits (`add_node`, `update_node`, `delete_node`, `connect`, `disconnect`, `move_node`, `move_to_lane`, `update_edge`, `add_lane`, `insert_between`) with live port avoidance and soft audit warnings. |
| `auto_layout` | Layout polish after edits | Runs server-side `circuit` (including 3-phase grouped circuit layout with lock preservation), `layered`, or `tree` layout while preserving existing `orthogonal` / `straight` / `brace` routing (unless overridden) and `manualRoute: true` edges, supporting `adaptiveEdgeLabels`, parallel orthogonal track spacing, and refreshed auto-allocated ports. |
| `undo_ai_batch` | Conflict-safe rollback | Reverts a specific or latest active AI batch at **field granularity**, preserving any concurrent edits made by humans. |

---

## Permissions & Environment Variables

### Diagram Authorization, Personal Signatures & Super-Admin Mode

- **Personal signatures (`fs_sig_...`)**: Any visitor can self-issue or bind a personal signature from the first-visit prompt or top-bar entry (`My Signature`). Servers store only SHA-256 hashes (`user_signatures`); plaintext is returned once at issuance and saved locally in the browser. Diagrams created via web or MCP record `owner_sign_hash` so one signature maintains all diagrams owned by that user across devices. Unbound visitors stay strictly read-only (create/template/duplicate/folder actions prompt to bind or issue).
- **Per-diagram `editSign` (temporary collaboration)**: Share links distinguish read-only URLs (`#/diagram/:id`) from editable links (`#/diagram/:id?sign=...`). Once verified, `sign` is immediately stripped from the browser address bar and saved locally. Collaborators can edit, save, snapshot, and revert AI batches, while only owners/admins can delete, move folders, or rotate share links. Rotating `editSign` never affects personal signatures or MCP maintenance access.
- **MCP signature auth**: `/mcp` write tools verify `x-user-sign` or `Authorization: Bearer <sign>` by default (stdio bridge forwards `FLOWSTUDIO_USER_SIGN` or `--sign`). Set `FLOWSTUDIO_MCP_ALLOW_ANONYMOUS=1` only on public zero-config trial nodes; invalid/revoked signatures are still rejected even in anonymous mode.
- **Hidden super-admin mode**: Press `Ctrl+Shift+Alt+A` (or click the top-left FlowStudio logo 5 times within 2 seconds). Admin sessions store only SHA-256 token hashes in SQLite (`admin_sessions`), expire after 12 hours, and support instant revocation on logout, plus issuing, listing, revoking (instant WebSocket disconnect & downgrade), and restoring personal signatures.
- **Public / cloud deployments**: Always set `FLOWSTUDIO_ADMIN_PASSWORD`, set `FLOWSTUDIO_PUBLIC_URL` (e.g. `https://flow.example.com`) so MCP tools return exact public `/#/diagram/:id` links, and configure `FLOWSTUDIO_TRUST_PROXY` to your trusted reverse-proxy IP/CIDR (avoid setting it blindly to `true` to prevent spoofed `X-Forwarded-For` headers).

### Environment Variables

| Variable | Scope | Default | Description |
| :--- | :--- | :--- | :--- |
| `PORT` | Server | `3000` | HTTP / WebSocket listening port. |
| `HOST` | Server | `0.0.0.0` | Network interface to bind. |
| `DB_PATH` | Server | `./data/flowstudio.sqlite` | SQLite database file path (WAL mode). |
| `WEB_DIST` | Server | `packages/web/dist` | Built frontend static directory. |
| `AUTO_SNAPSHOT_INTERVAL_MS` | Server | *(disabled)* | Optional server-side periodic change-aware snapshot interval in ms. |
| `FLOWSTUDIO_ADMIN_PASSWORD` | Server | *(dev default)* | **Required for production/cloud.** Overrides the super-admin login password. |
| `FLOWSTUDIO_PUBLIC_URL` | Server | *(derived from request)* | Optional canonical public origin (e.g. `https://flow.example.com`) used when building MCP diagram URLs (`/#/diagram/:id`). When unset, derived from `X-Forwarded-Host`/`Forwarded`/`Host` and `X-Forwarded-Proto`/`Cf-Visitor`. |
| `FLOWSTUDIO_TRUST_PROXY` | Server | `false` | Fastify `trustProxy` setting (recommended: trusted Nginx/SLB IP or CIDR) for accurate login rate limiting. |
| `FLOWSTUDIO_MCP_ALLOW_ANONYMOUS` | Server | `0` | Set to `1` to allow unauthenticated MCP writes (public trial nodes); invalid/revoked signatures are still rejected. |
| `FLOWSTUDIO_MCP_ENABLE_LIST` | Server | `0` | Set to `1` to expose `list_diagrams` in `tools/list` (filtered to caller's own diagrams when using a personal signature). |
| `FLOWSTUDIO_MCP_ENABLE_RESOURCES` | Server | `0` | Set to `1` to advertise & serve `resources/list` and `resources/read`. |
| `FLOWSTUDIO_MCP_URL` | Bridge | `http://127.0.0.1:3000/mcp` | Default MCP endpoint URL for `flowstudio-mcp.cjs`. |
| `FLOWSTUDIO_USER_SIGN` | Bridge | *(none)* | Personal signature forwarded by `flowstudio-mcp.cjs` as `x-user-sign` (also supports `--sign <sig>`, env takes priority). |
| `FLOWSTUDIO_MCP_AUTOSTART` | Bridge | `1` | Set to `0`/`false`/`no` to disable silent auto-start on localhost. |

---

## Automated Testing

The repository includes **98 test suites (618 test cases)** spanning Zod schemas, deterministic layout invariants, REST & auth APIs, Hocuspocus CRDT sync, 5-client concurrent collaboration, and MCP end-to-end co-governance:

```bash
# Run the full Vitest suite
pnpm test

# Run the unified quality gate (shared build + server/web tsc + full tests)
pnpm gate
```

---

## Tech Stack

- **Frontend**: React 19, [@xyflow/react](https://reactflow.dev/) 12, Vite 6, Tailwind CSS v4, Zustand 5, [@dnd-kit/react](https://dndkit.com/) 0.5, Lucide React
- **Backend**: Fastify 5, [@hocuspocus/server](https://tiptap.dev/docs/hocuspocus) 4, [Yjs](https://yjs.dev/) 13, [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) 13, [elkjs](https://github.com/kieler/elkjs) 0.12
- **Shared & Tooling**: TypeScript 5.7, Zod 4, Vitest 5, pnpm workspaces

## Conventions

See [AGENTS.md](AGENTS.md) for contributor & AI-agent workflow conventions, delivery rules, and architectural invariants.
