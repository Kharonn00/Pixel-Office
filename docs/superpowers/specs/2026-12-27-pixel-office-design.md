# Pixel Office — Antigravity 2D Visual Harness Design

**Date:** 2026-12-27  
**Status:** Draft (Pending User Approval)  
**Project Size:** Full Project  
**Proposed Repository Path (once approved):** `C:\Users\A2\Documents\python projects\pixel-office`

---

## 1. Intent & Why

Managing multiple active coding agents across several terminal windows and projects makes it hard to tell at a glance who is working on what, which subagents were spawned, and whether an agent has quietly fallen into a repetitive tool-call loop burning quota.

**Pixel Office** turns your live Google Antigravity workspace into a cute, lively, top-down 2D pixelated office building running in your browser:

- You chat with a **Manager** right inside the office, choose which **model & thinking effort** to use (just like `agy`'s `/model`), and watch the Manager delegate tasks to subagents.
- Every newly invoked subagent **walks through the front doors**, claims a desk in the right project suite, and displays a **unique cute/funny pixel character** plus live outfits, props, and animations reflecting what it is currently doing.
- You get immediate, visual **anti-loop observability** across all your running projects (both sessions started from inside the office and normal Antigravity sessions running in other terminals/Desktop windows), with **Warn-Only** alerts by default plus direct intervention controls (**Whisper**, **Ask Me Next**, **Hard Stop**) and an optional **Step-Away (AFK)** safety switch.

### Goals
1. **Native Antigravity Integration:** Plug directly into the user's existing Antigravity sign-in, quota, projects, skills, and sessions (`agy` CLI and Antigravity Desktop App) — zero separate API keys or reimplemented LLM loops.
2. **Interactive Manager → Subagent Gameplay:** Send prompts to a Manager in-game, pick model + effort per turn, and watch subagents walk in, work, and celebrate completion.
3. **Personality-Rich Visuals:** Every agent has a distinct, charming, funny pixel look (seeded deterministically) plus dynamic task/skill/tool costumes and props.
4. **Cozy-to-Large Scalability:** Top-down 3/4 office floorplan that feels lively with 3–6 active agents and scales smoothly to **50+ seated agents** (and beyond) via dynamic multi-floor tabs and an always-visible All-Floors Radar.
5. **Anti-Loop Visibility & Control:** Clearly surface repeated tool calls, error streaks, and oscillations in **Warn-Only** mode by default, with live **Whisper** steering, soft interrupt, **Hard Stop**, and an opt-in **Step-Away (AFK)** safety mode.
6. **Future-Proof Skills & Agents:** Automatically execute and visualize new skills, plugins, and custom agents added to Antigravity later without touching core game code.

### Non-Goals
- **Not a replacement LLM harness:** Pixel Office never replaces Antigravity's agent loop, tool execution, sandboxing, or billing/auth.
- **Not a full IDE or code editor:** You inspect tool streams, transcripts, and chat here; deep code editing stays in your editor/terminal.
- **Not multiplayer or cloud-hosted:** Strictly local (`127.0.0.1`) on the user's Windows machine.
- **Not a heavy native game engine build:** No Unity/Godot/Pygame native window requirement.

### Anti-Goals (What Would Make This Fail Even If It Technically Works)
- **Silent slowdown or breakage when closed:** If the Pixel Office server isn't running, Antigravity CLI/Desktop hooks must add near-zero latency (`< 5–10ms`) and fail open silently.
- **Polluting normal Antigravity chats:** Normal terminal `agy` sessions must never be hijacked into game roleplay by a global Manager prompt.
- **False-positive auto-pauses:** Default mode must NEVER block legitimate long-running work while the user is away from the desk.
- **Empty warehouse syndrome:** A 50-desk room must not look barren when only 3 agents are active, nor turn into unreadable ants when 50 are active.
- **Hardcoded skill/model lists:** Adding a new Antigravity skill, custom agent, or model tier must never break the UI or require manual code updates to invoke.

---

## 2. Approaches Considered

| Approach | Summary | Tradeoffs | Verdict |
| :--- | :--- | :--- | :--- |
| **A. Unified Native Antigravity Plugin + Local Web Server + HTML5 Pixel Canvas** | One native Antigravity plugin (`plugin.json`, root `hooks.json`, on-demand Manager skill, Desktop `sidecar.json`) paired with a local Node.js HTTP/WebSocket office server and browser-based 2D pixel Canvas UI. Uses `agy` CLI (`--output-format stream-json`, `--model`, `--effort`, `--resume`, `agy models`, `agy agents`) and Desktop `ConversationService` when available. | Works natively in both `agy` CLI (user's primary interface) and Antigravity Desktop App; uses existing sign-in & quota; browser delivers crisp prompt boxes, model picker, and searchable log drawers alongside retro pixel art. Requires starting one local launcher command in CLI mode (since `agy` CLI does not auto-run sidecars). | **Selected** |
| **B. Standalone Python SDK (`google-antigravity`) Agent Harness** | Build a custom orchestrator using the Python SDK. | Requires a separate `GEMINI_API_KEY` and billing; cannot observe or control existing Antigravity CLI/Desktop sessions or use the user's Antigravity plan quota. | Rejected |
| **C. Native Desktop Game Engine (Pygame / Godot)** | Render the office in a standalone native window rather than a browser canvas. | Clunkier text inputs, Markdown rendering, copy-paste, and scrollable tool inspection drawers compared to HTML/CSS framing an HTML5 Canvas; harder to pair with Antigravity Desktop `aux_pane`. | Rejected |

---

## 3. Verified Antigravity Platform Constraints

All integration points are anchored to verified local Antigravity contracts on this machine (Windows, PowerShell 5.1, Node.js `v24.13.1`, Python `3.12.10`):

1. **CLI vs. Desktop Sidecars:** Antigravity Desktop App auto-starts global sidecars (`sidecars/<id>/sidecar.json` inside a global plugin or `~/.gemini/config/sidecars/`) and injects `ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN`. **`agy` CLI does not run sidecars.** Therefore, the exact same local Office Server runs either via Desktop sidecar auto-start OR via a single CLI command (`pixel-office` / `npm start`).
2. **Plugin Layout (`plugins.md`):** Native plugins (`plugin.json`) **must** place `hooks.json` directly at the plugin root (`<plugin_dir>/hooks.json`). `agy plugin validate --strict` validates the bundle.
3. **Hook Execution Contract (`hooks.md`):**
   - Only `"type": "command"` (synchronous shell command, executed via `cmd /c` on Windows with working directory = directory containing `hooks.json`, receiving `PLUGIN_ROOT` and `PLUGIN_DATA` env vars) is supported.
   - Payloads on `stdin`/`stdout` use strict **camelCase protojson**.
   - **Critical error semantics:** User/workspace hooks **fail open** on non-zero exit code, timeout, or invalid JSON (do NOT use exit code `2`).
     - To block a tool in `PreToolUse`, exit `0` and output `{"decision": "deny", "reason": "..."}`.
     - To inject a live steering message in `PreInvocation`, exit `0` and output `{"injectSteps": [{"systemMessage": {"systemMessage": "..."}}]}`.
     - To terminate a turn immediately in `PreInvocation` (or `PostInvocation`), exit `0` and output `{"terminationBehavior": "terminate", "injectSteps": [{"errorMessage": {"userMessage": "..."}}]}`.
   - Event shapes: `SessionStart`, `PreInvocation`, `PostInvocation`, and `Stop` use **flat** handler arrays; `PreToolUse` and `PostToolUse` use **grouped** `{ "matcher": "*", "hooks": [...] }` arrays.
4. **Windows Loopback Fail-Open Constraint:** Opening a TCP connection to a closed `127.0.0.1` port on Windows incurs a ~1–2s SYN-retry delay. The hook relay must NEVER attempt an HTTP connection when the office server is not running (solved via a tiny runtime lockfile + PID liveness check, detailed below).
5. **CLI Bridge (`agy`):** Verified flags: `-p`, `--output-format stream-json`, `--input-format stream-json`, `--model`, `--effort` (`none|low|medium|high|xhigh|max`), `--mode` (`accept-edits|auto|plan`), `--resume`, `--project`, `--agent`; subcommands: `agy models`, `agy agents`, `agy conversations list`, `agy server`, `agy usage`.
6. **Desktop ConversationService (`conversations/SKILL.md`):** Connect HTTP+JSON on `http://$ANTIGRAVITY_LS_ADDRESS/product.v1.ConversationService/<Method>` with `x-antigravity-csrf-token` header (`CreateConversation`, `ListConversations`, `GetConversation`, `UpdateConversation`), exposing `metadata.parentConversationId`, `metadata.rootConversationId`, and `state.runState`.

---

## 4. System Architecture

```text
+-------------------------------------------------------------------------+
|                   Antigravity Sessions (CLI & Desktop)                  |
|  - Manager session (spawned from Pixel Office via `agy -p --resume ...`)|
|  - Subagents (spawned by Manager via `invoke_subagent`)                 |
|  - Any other active `agy` CLI / Desktop sessions across your projects   |
+------------------------------------+------------------------------------+
                                     |
        Global Plugin `hooks.json`   |  stdin/stdout camelCase protojson
        (SessionStart, Pre/PostTool, |  via ultra-fast `hook-relay.mjs`
         Pre/PostInvocation, Stop)   v
+-------------------------------------------------------------------------+
|              Pixel Office Local Server (Node.js / TypeScript)           |
|                      127.0.0.1:4789 (loopback only)                     |
|                                                                         |
|  1. Hook Ingestion & Intervention Queue (Whisper / Soft Interrupt / Stop)|
|  2. Transcript & ConversationService Linker (Parent -> Subagent match)  |
|  3. Loop Detection Engine (Warn-Only default + optional AFK switch)     |
|  4. CLI Bridge (`agy models`, `agy agents`, `agy -p --resume ...`)      |
|  5. Floor & Desk Allocator (dynamic F1, F2, F3... suites for 50+ seats) |
|  6. WebSocket State Broadcaster + REST API                              |
+------------------------------------+------------------------------------+
                                     |
                               HTTP + WebSocket
                                     v
+-------------------------------------------------------------------------+
|               Browser Client (TypeScript + HTML5 Canvas 2D)             |
|                                                                         |
|  [Top HUD: Floor Tabs F1/F2/F3 | All-Floors Radar | AFK Toggle | Mute]  |
|  [Center: Top-Down 3/4 Pixel Office Canvas + A* Walk Animations]        |
|  [Right/Bottom Drawers: Manager Chat (/model + effort) | Agent Inspector]|
+-------------------------------------------------------------------------+
```

### 4.1 Plugin Structure (Unified Approach A)
```text
pixel-office/
├── plugin.json                  # Antigravity plugin manifest
├── hooks.json                   # MUST live at plugin root; invokes hook-relay.mjs
├── hook-relay.mjs               # Zero-dependency fast Node.js hook bridge (<10ms offline)
├── skills/
│   └── office-manager/
│       └── SKILL.md             # On-demand Manager delegation guidance (never pollutes normal chats)
├── sidecars/
│   └── office/
│       └── sidecar.json         # Optional Desktop App auto-start entrypoint
├── server/                      # Node.js + TypeScript local HTTP/WS server & CLI bridge
├── web/                         # Vite + TypeScript + HTML5 Canvas 2D pixel office client
└── config/
    └── costumes.json            # Data-driven skill/role/tool -> pixel costume & prop mapping
```

*(Proposed call — editable)*: **Tech stack** is Node.js 24 + TypeScript for server, hook relay, and browser frontend (one language, fast hook startup, native Canvas 2D pixel rendering). Normal terminal sessions are kept completely unaffected because Manager guidance lives in an on-demand skill (`skills/office-manager/SKILL.md`) passed only to office Manager chats rather than an `always_on` global `rules/AGENTS.md`.

### 4.2 Fast Offline-Safe Hook Relay (`hook-relay.mjs`)
1. When the Office Server starts, it binds `127.0.0.1:4789` (configurable via `PIXEL_OFFICE_PORT`), generates a random per-session local bearer token, and writes a small runtime discovery file (`%LOCALAPPDATA%\pixel-office\runtime.json`, falling back to `PLUGIN_DATA/runtime.json`) containing `{ "port", "pid", "token" }`. It removes this file on graceful shutdown.
2. When Antigravity invokes `hook-relay.mjs`:
   - Reads `runtime.json`. If missing, or if `process.kill(pid, 0)` reports the server PID is not alive, immediately prints `{}` to `stdout` and exits `0` (**< 5ms**, avoiding Windows' 1–2s closed-port TCP retry delay).
   - Otherwise, reads `stdin` JSON and POSTs it to `http://127.0.0.1:<port>/api/hook` with header `X-Office-Token: <token>` and a strict **2-second timeout**.
   - On any network error or timeout, fails open by printing `{}` and exiting `0`.
   - On HTTP 200, writes the validated protojson hook response verbatim to `stdout` and exits `0`.

### 4.3 Linking Managers, Subagents, and Standalone Sessions
When a session fires `SessionStart`, the server needs to know whether it is a **Manager**, a **subagent** spawned by a Manager (plus its `Role`, `TypeName`, and task), or an **independent external session** (e.g., an `agy` terminal the user opened in `Deadhook`).

Three-tier deterministic resolution:
1. **Manager registration:** Sessions spawned by the Office Server's Manager Chat are explicitly tagged as `kind: "manager"` with their `conversationId` and target project.
2. **Parent → Subagent correlation:**
   - When a Manager's `PreToolUse` fires for `invoke_subagent`, the server records a pending spawn `{ parentId, role: args.Role, typeName: args.TypeName, prompt: args.Prompt, model: args.Model, workspacePaths, timestamp }` and triggers the Manager's **"Dispatching!"** animation.
   - **Tier 1 (Desktop / Language Server):** If `ANTIGRAVITY_LS_ADDRESS` is present, query `ConversationService.GetConversation(conversationId)` for authoritative `metadata.parentConversationId`.
   - **Tier 2 (Transcript exact match — CLI & Desktop):** Tail the parent Manager's `transcriptPath` (`transcript.jsonl`) when `PostToolUse` for `invoke_subagent` completes to read the exact child `conversationId` returned by the tool, locking in the 100% deterministic parent/child + `Role` + `TypeName` mapping.
   - **Tier 3 (Instant walk-in heuristic before `PostToolUse`):** If a new `SessionStart` arrives within 5 seconds of a pending `invoke_subagent` in the same workspace, tentatively link it immediately so the sprite walks through the front door with its role costume right away, then reconcile once Tier 1/2 confirms.
3. **Standalone / External sessions:** Any `SessionStart` with no matching parent walks into the suite matching its normalized `workspacePaths[0]` / `cwd` as an independent worker agent.

### 4.4 Manager Chat, Live `/model` Picker, and Permission Modes
- **Dynamic Model & Effort Discovery:** On startup (and via a Refresh button), the server runs `agy models` to populate the clickable `/model` picker, paired with Antigravity's effort levels (`none`, `low`, `medium`, `high`, `xhigh`, `max`). *(Note for builder: verify exact `agy models` stdout formatting outside the sandbox during initial setup and include a graceful fallback to free-text model ID / hook-reported `modelName`.)*
- **Mid-Conversation Model Switching:** Each Manager prompt executes `agy -p --output-format stream-json --model <selectedModel> --effort <selectedEffort> --mode <selectedMode>` (adding `--resume <managerConversationId>` on subsequent turns, with `cwd` set to the chosen project directory). Because `--model` and `--effort` are passed per turn while resuming the same conversation ID, **clicking a new model in the chat bar takes effect immediately on the next message** without losing conversation history.
- **Permission Mode Pill** *(Proposed call — editable)*: Displayed right next to the `/model` pill in the Manager Chat bar, mirroring `agy`'s modes (`plan`, `accept-edits`, `auto`), defaulting to `accept-edits` so Manager tasks can edit files cleanly without silently running unrestricted shell commands unless the user switches to `auto`.
- **Project Roster:** Auto-populated from live hook workspaces + recent conversations (`agy conversations list` / `ConversationService.ListConversations`), plus a **"+ Add Project Folder"** button for starting Manager threads in any workspace (e.g., `Deadhook`, `Model`, `Protocol_Zero`, `Sellhealth 2`).

### 4.5 Future-Proof Skills, Plugins & Custom Agents
1. **Invocation (Zero Maintenance):** Antigravity natively discovers all skills, plugins, and custom agents. The Office Server periodically scans `agy agents` plus skill frontmatter under `~/.gemini/config/` and active project `.agents/` folders to offer autocomplete chips and a roster preview in the Manager Chat Drawer — nothing is hardcoded.
2. **Visual Costumes (Data-Driven + Smart Fallback):**
   - `config/costumes.json` maps skill names, agent types, role keywords, tool names, and touched file extensions to pixel hats, outfits, and desk props.
   - **Fallback for brand-new future skills:** Any unknown skill or custom agent automatically receives a cute, uniquely colored badge/cape/hat derived deterministically from hashing its name, plus live tool-driven props (e.g., hard hat when running commands, magnifying glass when searching, wrench when editing). Adding a bespoke costume later is a one-block JSON edit in `costumes.json`.

---

## 5. Anti-Loop Engine & Intervention Controls

### 5.1 Detection Rules (Per-Agent Rolling Window of Last 20 Tool Calls)
| Severity | Trigger | Visual & HUD Signal |
| :--- | :--- | :--- |
| **Amber ("Spinning?")** | 2 consecutive identical tool+args calls, OR `invocationNum >= 25` in a single turn (long shift). | Sweat drop sprite animation, amber status dot, soft note in Inspector. |
| **Red ("Looping!")** | Any of: (a) **Exact Repeat:** same `toolCall.name` + normalized args hash `>= 3` times in last 6 calls; (b) **Ping-Pong Oscillation:** repeating `A → B → A → B → A` cycle (`>= 3` cycles) with errors; (c) **Failure Streak:** `>= 4` consecutive failing `PostToolUse` calls targeting the same file or command stem. | Spinning dizzy stars over head, tiny pixel flaming trashcan beside desk, pulsing red pill on the **All-Floors Radar** (clickable to jump straight to that floor/desk), optional sound blip. |

### 5.2 Default Mode: Warn-Only (User Decision)
- By default, Pixel Office **never blocks, pauses, or alters** an agent automatically. Alerts are purely visual/audio so unattended work never stalls on a false positive.

### 5.3 Manual Intervention Controls (Available on Any Active Agent)
1. **Whisper (Live Nudge):** Type a short hint (or click a 1-click Quick-Nudge chip such as *"Step back and try a different approach"*, *"Read the full error before retrying"*, *"Stop looping and report the blocker to the Manager"*).
   - Delivered on the agent's very next `PreInvocation` hook via `injectSteps: [{ systemMessage: { systemMessage: "[Whisper from User]: <text>" } }]`.
   - Visual feedback: a tiny pixel paper airplane zips from the Manager's office to that agent's desk!
2. **Soft Interrupt ("Ask Me Next")** *(Proposed enhancement)*: Sends a structured whisper instructing the agent to stop calling tools immediately, summarize what is stuck, and wait for direction — halting runaway loops cleanly without throwing an error into the conversation.
3. **Hard Stop (Emergency Brake):** Marks the agent `STOP_REQUESTED`.
   - Next `PreToolUse` returns `{"decision": "deny", "reason": "Stopped by user from Pixel Office."}` (exit `0`).
   - Next `PreInvocation` / `PostInvocation` returns `{"terminationBehavior": "terminate", "injectSteps": [{"errorMessage": {"userMessage": "Stopped by user from Pixel Office."}}]}`.
   - If it is a server-spawned Manager CLI process, the server also terminates the child process cleanly.

### 5.4 Optional "Step Away (AFK)" Safety Toggle *(Proposed enhancement — OFF by default)*
A single toggle button on the top HUD that the user can optionally flip ON when walking away from the desk:
- At **4 identical failed repeats**: automatically sends **one** gentle, deduplicated self-nudge whisper (*"You've repeated the same failing call 4 times; pause, inspect the error, and try another approach or report the blocker"*). Does not halt good work.
- At **10 identical failed repeats**: triggers an **Emergency Hard Stop** and leaves an *"AFK Brake Triggered"* summary card in the HUD so a runaway agent cannot drain quota unattended.

---

## 6. 2D Top-Down Pixel Office Design

### 6.1 Floorplan & Scaling to 50+ Agents (User Decision: Top-Down / 3/4)
```text
+-------------------------------------------------------------------------+
| [F1: HQ (6)] [F2: Suites (14)] [F3: Suites (8)]  | RADAR: [!] Debugger  |
|                                                  | [AFK: OFF] [Sound]   |
+-------------------------------------------------------------------------+
|  +-----------------+   Main Corridor   +-----------------------------+  |
|  | MANAGER OFFICE  |                   |      COFFEE BREAK ROOM      |  |
|  | [Desk][Manager] |                   |  [Espresso] [Couch] [Donuts]|  |
|  |   (glass wall)  +--- [Door] --------+--- [Door] ------------------+  |
|  +-----------------+                                                    |
|                                                                         |
|  +------ SUITE: Deadhook ------+   +----- SUITE: Protocol_Zero -----+   |
|  |  [Desk 1]  [Desk 2]         |   |  [Desk 5]  [Desk 6]            |   |
|  |   (beret)   (goggles)       |   |  (hard hat) (nerdy glasses)    |   |
|  |  [Desk 3]  [Desk 4]         |   |  [Desk 7]  [Desk 8]  [!]🔥     |   |
|  +------------[Door]-----------+   +------------[Door]--------------+   |
|                                                                         |
|           [Elevator to F2+]        [GLASS FRONT DOORS]                  |
|                                      ^ new agents walk in here          |
+-------------------------------------------------------------------------+
```

- **Floor 1 (HQ — ~16–20 desks):** Glass Manager Office, Coffee Break Room, Front Entrance Doors, Elevator to upper floors, and the first 2–4 walled Project Suites.
- **Dynamic Upper Floors (`F2`, `F3`, `F4`...):** Automatically spawned whenever active projects or agents overflow the current floor (~16–20 desks per floor, scaling seamlessly past **50+ seated agents** without shrinking sprites into unreadable specks or leaving huge empty rooms when only 3 agents are active).
- **Project Grouping:** Each project gets a dedicated glass-walled suite with a pixel signboard (e.g., `Deadhook`, `Sellhealth 2`). If a single project spawns > 8 agents, it expands into adjacent suites or overflows neatly onto the next floor.
- **Elevator Handoff:** Agents assigned to `F2+` walk through the `F1` front doors into the elevator, then step out of the `F2` elevator and walk to their desk via grid A* pathfinding.
- **All-Floors Radar:** Always pinned in the top HUD. Shows every amber/red alert across all floors; clicking any alert jumps straight to that floor, pans/spotlights the desk, and opens the Agent Inspector.

### 6.2 Cute, Funny, Personality-Driven Sprites
- **Deterministic Unique Identity:** Hashing `conversationId` selects a base character (hairstyle/ears/headwear, eye style, color palette, fun quirky desk ornament like a rubber duck, tiny cactus, or energy drink stack, plus a playful display handle if no `Role` is provided).
- **Dynamic Role & Live-Action Layer (via `costumes.json`):**
  - *Frontend / UI:* Artist beret + pixel paintbrush / color palette.
  - *Debugger / Testing:* Giant magnifying glass + bug net / lab goggles.
  - *Research / Docs:* Oversized nerd glasses + teetering stack of books.
  - *Terminal / DevOps:* Yellow hard hat + clacking terminal sparks.
  - *Backend / DB:* Cozy hoodie + glowing server rack + oversized mug.
  - *Thinking (`PreInvocation`):* Floating animated `...` thought bubble, tapping chin.
  - *Looping (Red):* Spinning dizzy stars + miniature flaming pixel trashcan beside desk.
  - *Finished (`Stop`):* Burst of pixel confetti (on success) or dramatic slump (on error) → walks to the Break Room, holds a steaming coffee cup for **~45 seconds** *(Proposed call — configurable)* so the user can see them celebrate and read their summary → strolls out the front doors / elevator into the **Recent Shift Log**.

### 6.3 Side UI Panels (Crisp Modern Controls Framing the Pixel Canvas)
1. **Manager Chat Drawer:** Project selector, active Manager conversation switcher, clickable **`/model` + Effort selector**, **Permission Mode pill**, auto-discovered skill/agent quick chips, streaming Markdown replies, and clickable subagent badges (click a badge to focus that agent's desk!).
2. **Agent Inspector Drawer (click any agent or radar alert):** Pixel portrait, Role/Name, Project, Model, elapsed time, step count, live scrolling **Tool Call Feed** (color-coded ok/error, duration, expandable args, repeated-call highlights), **Whisper** box + 1-click Quick-Nudge chips, **Ask Me Next**, **Hard Stop**, and clickable transcript path.
3. **Recent Shift Log:** Compact collapsible list of agents who finished and walked out during the session, keeping their final status and transcript accessible.

---

## 7. Security, Privacy & Reliability Guardrails

- **Loopback-Only Binding:** Server binds strictly to `127.0.0.1` (never `0.0.0.0`).
- **Local Per-Session Token:** `/api/hook` and WebSocket/control endpoints require the random token generated at server startup in `runtime.json` (the browser client receives its session auth from the local origin served by the same server).
- **Zero-Impact Offline Guarantee:** Hook relay fails open in `< 5ms` via lockfile + PID check when Pixel Office is closed.
- **No Secret Leakage in UI:** Tool args shown in the live feed are truncated/sanitized for huge payloads and avoid rendering raw environment dumps by default.

---

## 8. What's Left to the Builder

The following implementation details are intentionally left to the engineer writing the implementation plan and code:
- Exact sprite pixel dimensions (`16x16` vs `32x32` tiles) and integer scaling / camera zoom math.
- Exact internal state store / WebSocket delta protocol and React vs. vanilla TypeScript for the side drawers.
- Exact parser details for `agy models`, `agy agents`, and `agy conversations list` (must be verified directly against live `agy` CLI output outside the sandbox during setup).
- Exact `sidecar.json` schema verification against Antigravity Desktop App documentation when wiring Desktop auto-start.
- Exact sound synthesis (tiny Web Audio API chiptune blips vs. small bundled WAV/OGG assets, unlocked after first user interaction with a 1-click Mute button in the top HUD).
- Unit/integration test layout (including simulated hook event replay harness so all animations, 50-agent multi-floor scaling, loop triggers, whispers, and stops can be tested deterministically without burning live LLM tokens!).
