# Pixel Office

![Pixel Office](assets/logo.svg)

A small, cute 2D top-down pixel office for **Google Antigravity** (`agy`).

Pixel Office watches your Antigravity agents through the plugin hook system and draws
them as little pixel workers at desks in a sunny studio. Every project gets a floor
suite, every agent gets a desk, completed work earns a coffee break, and long error
streaks show up on the radar strip. You can talk to a Manager chat, whisper guidance to
a worker, ask for a follow-up, or stop a run — all from the same window. All model
calls still run through your normal `agy` CLI login, quota, models, and skills.

The server is local only (`127.0.0.1`) and does nothing when it is not running: the hook
relay exits in under 10 ms with `{}` when the office is closed.

---

## Features

- **Live office canvas** — 32 px tiles, per-project floor suites, manager office on
  Floor 1, dynamic upper floors, break room with coffee spots, working elevator,
  screens, whiteboards, and plants. Pan, zoom (wheel, cursor anchored, view reset),
  click a worker to select it.
- **Hooks as telemetry** — `hooks.json` forwards `SessionStart`, `PreToolUse`,
  `PostToolUse`, `PreInvocation`, `PostInvocation`, and `Stop` to the local server.
  Agents appear when they start, show their current tool, go to the Break Room when a
  turn completes, and walk out when stopped.
- **Manager chat** — send prompts to a project Manager through `agy -p --output-format
  stream-json` with model, effort, and mode controls, streamed token by token. Supports
  `/compact`, `/usage`, `/model`, `/effort`, `/mode`, `/resume`, `/clear`, `/new`, and
  `/help`. Unknown `/skill` or `/workflow` text is passed straight to `agy`.
- **Inspector** — per-agent portrait, status, active tool, recent tool feed, and shift
  log. Actions: **Whisper** (injected into the agent's next invocation), **Ask me next**
  (follow-up prompt), and **Hard stop** (terminates the run).
- **Loop detection with Step-Away (OFF by default)** — a 20-call window detects repeated
  or failing tool calls. Alerts are warn-only by default. When you turn Step-Away on,
  the office sends one auto-nudge at an error streak of 4 and one emergency stop at 10.
- **Commands tab** — searchable list of built-in commands, models, and installed skills.
  Future skills get a generated pixel costume, so the list is never hardcoded.
- **Demo mode** — the header Demo menu spawns 5 or 50 fake workers, triggers a loop
  alert, finishes one, or clears them. Demo agents never touch real sessions.
- **Offline tolerant front end** — inputs keep your text until the server confirms,
  WebSocket reconnects with backoff, and the connection pill shows Connected /
  Reconnecting / Offline.

---

## Requirements

- **Node.js 20+** and npm (ESM project; `fetch` is used by the launcher and the relay).
- **Google Antigravity CLI** (`agy`, `agy.exe` on Windows) on `PATH` for Manager turns,
  model/skill listing, and `npm run validate-plugin`.
- Windows, macOS, or Linux. The hooks and launcher are plain Node scripts.

---

## Quick Start

```bash
npm install
npm run build          # dist/server (TypeScript) + dist/web (Vite bundle)
npm run register-plugin  # adds this folder to ~/.gemini/config/plugins.json
npm start              # starts the server and opens http://127.0.0.1:4789
```

Then start (or continue) an `agy` session in any project. Workers appear as the agent
starts work and as the hooks fire. Open the **Manager** tab, pick a project, and send a
prompt to drive work from the office.

Useful variants:

```bash
npm start -- --no-open              # start the server without opening a browser
PIXEL_OFFICE_PORT=4790 npm start    # use a different port
```

`npm run register-plugin` adds `{ "path": "<parent folder>", "include_only":
["pixel-office"] }` to `~/.gemini/config/plugins.json`. Run it once; it is idempotent.

> The built web bundle is served by the server. Run `npm run build` again after editing
> anything under `web/`, `shared/`, or `server/`.

---

## How It Works

```text
agy session
  └─ hooks.json  ──►  node ./hook-relay.mjs            (plugin side, fail-open, <10 ms offline)
                          │ reads runtime.json: port, pid, token
                          ▼
                    POST /api/hook  (127.0.0.1, X-Office-Token)
                          │
                    server/http-server.ts  ◄── REST API + browser WebSocket (/ws)
                          │
                    server/office-state.ts  ── state machine: agents, desks, floors,
                          │                    break room, loop detector, manager turns
                          ├─ server/agy-bridge.ts     (agy models / agents / conversations /
                          │                            usage / compact / stream-json turns)
                          ├─ server/floor-allocator.ts (suites, desks, signage)
                          ├─ server/loop-detector.ts   (repeated or failing tool calls)
                          └─ server/transcript-linker.ts (Manager subagent correlation)
                          │
                    web/  (Canvas 2D office + tabs: Manager, Inspector, Commands, Shifts)
```

**Offline behavior.** The relay looks for `runtime.json` in this order: the path in
`PIXEL_OFFICE_RUNTIME_FILE`, then `%LOCALAPPDATA%\pixel-office\runtime.json` (when
`LOCALAPPDATA` is set, as on Windows), then `%PLUGIN_DATA%\runtime.json`, then
`<OS temp dir>/pixel-office-runtime.json`. If the file is missing, or the PID inside it
is dead, the relay prints `{}` and exits `0` without opening a socket. On Windows this
avoids the 1–2 second delay that connecting to a closed loopback port would add to
every hook. (If `LOCALAPPDATA` is set, for example on Wine or a MSYS shell, that path
wins over `PLUGIN_DATA`.)

**State machine per agent.** `entering` → `working` in a desk seat. `Stop` with a normal
completion plays a short celebration, then the agent sips coffee in the Break Room and
walks out. Stopped or errored agents leave directly, without coffee. Stale agents are
reaped after 30 minutes of idleness. All timers are cancelled when the agent resumes.

**The Manager skill** (`skills/office-manager/SKILL.md`) is on demand only. It is never
attached to your normal sessions, so ordinary `agy` runs stay unaffected.

---

## Using the Office

| Area | What it does |
|---|---|
| Top HUD | Connection pill, floor tabs, radar strip (loop alerts — click to focus the worker), Demo menu, Step-Away toggle, sound toggle, Help |
| Canvas | Click a worker to select it. Drag to pan. Wheel to zoom. **Reset view** returns zoom and pan to the fit view. Click empty floor to deselect. |
| Manager tab | Project picker, **+ Add folder**, thread picker, model / effort / mode rows, model refresh, streaming chat, inline `/` autocomplete |
| Inspector tab | Selected worker: portrait, role, status, alert, active tool, Whisper / Ask me next / Hard stop, tool feed, shift log |
| Commands tab | Built-in slash commands plus installed skills and custom agents from `agy` |
| Shifts tab | Completed shifts log |

Step-Away (AFK) is **OFF** by default. While off, loop alerts are shown but no action is
taken. While on, the office sends at most one automatic nudge (`auto_whisper`) at an
error streak of 4 and at most one `emergency_stop` per streak at 10.

---

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PIXEL_OFFICE_PORT` | `4789` | Loopback HTTP/WS port used by the server, the launcher, and the relay |
| `PIXEL_OFFICE_RUNTIME_FILE` | per-user data folder | Override `runtime.json` path (used by tests and by the relay) |
| `PIXEL_OFFICE_LINGER_MS` | `45000` | How long agents linger in the Break Room before leaving |
| `PLUGIN_DATA` | unset | If set, the relay looks for `runtime.json` inside this folder |

---

## HTTP API

All `/api/*` routes except `/api/health` need the header `X-Office-Token` with the
current per-run token. The page gets the token from `<meta name="office-token">`, which
the server injects into `index.html`. The WebSocket accepts `GET /ws?token=<token>` from
a loopback origin only.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Liveness probe (no auth): `{ ok, pid, port, agentsCount }` |
| `GET` | `/api/state` | Full office snapshot |
| `GET` | `/api/conversations` | Known Manager conversations |
| `POST` | `/api/hook` | Hook payload from `hook-relay.mjs` (validated before any state change) |
| `POST` | `/api/afk` | `{ enabled: boolean }` — Step-Away switch |
| `POST` | `/api/projects` | `{ path }` — add a project folder (must exist) |
| `POST` | `/api/models/refresh` | Re-read models and skills from `agy` |
| `POST` | `/api/demo` | `{ action: "spawn5" \| "spawn50" \| "trigger_loop" \| "finish_one" \| "clear" }` |
| `POST` | `/api/manager/send` | Run a Manager turn (returns `409` if a turn is already running) |
| `POST` | `/api/agents/:id/whisper` | `{ text }` — queue guidance for the agent's next invocation |
| `POST` | `/api/agents/:id/ask-next` | Queue a follow-up prompt |
| `POST` | `/api/agents/:id/stop` | Hard stop the run |

JSON bodies are limited to 1 MiB. Invalid hook payloads return `400` and never create
agents or desks. Missing static assets return a plain `404` (never the token-bearing
`index.html`).

---

## Security Model

- The server binds to `127.0.0.1` only.
- A random token is generated at every server start (24 random bytes as hex). It is
  written to `runtime.json`, served inside `index.html`, and checked on every API call
  and WebSocket connection.
- Incoming WebSocket connections from non-loopback origins are dropped.
- No API keys, credentials, or tokens are stored in this repository. The only state
  file is the local `runtime.json` (`port`, `pid`, `token`), and the server removes it
  when it stops.
- Static file serving blocks path traversal and does not serve `index.html` for missing
  assets.
- Markdown in chat messages is rendered with DOM nodes only (`web/src/ui/markdown.ts`
  has no `innerHTML`).

---

## Development

```bash
npm run dev:server     # tsx watch server/index.ts (API only)
npm run dev:web        # vite dev server for web/
npm run typecheck      # tsc --noEmit
npm test               # vitest run — 15 suites, 72 tests
npm run build          # tsc -p tsconfig.server.json && vite build
npm run validate-plugin  # agy plugin validate --strict .
```

For UI work, run `npm run dev:server` and `npm run dev:web` in two terminals. Vite
serves `web/` on port 5173 and proxies `/api` and `/ws` to the server on
`127.0.0.1:4789`.

Project layout:

```text
plugin.json / hooks.json / hook-relay.mjs   Antigravity plugin manifest, hooks, relay
assets/logo.svg                            Plugin icon
bin/                                       CLI launcher and plugin registration
config/costumes.json                       Skill / role / tool → pixel costume data
skills/office-manager/SKILL.md             On-demand Manager skill
sidecars/office/sidecar.json               Desktop sidecar descriptor
shared/types.ts, shared/layout.ts          Shared types and all office geometry
server/                                    HTTP + WebSocket server, state machine, agy bridge
web/                                       Canvas 2D renderer and UI drawers
tests/                                     Vitest suites
docs/                                      Design notes (local only; git-ignored)
```

Conventions:

- ESM with **`NodeNext` imports**: keep the `.js` extension on every relative TypeScript
  import in `server/`, `shared/`, `web/`, and `tests/`.
- `TILE_SIZE = 32` lives in `shared/layout.ts` and is the single source for tile geometry.
- All furniture footprint geometry comes from `getFurnitureRectsPx()` in
  `shared/layout.ts`; pathfinding and the tilemap both read it.
- Seated working agents have `bob = 0` (no vertical jitter).
- The canvas tilemap is cached offscreen; text labels are drawn in screen space so they
  stay legible at any zoom level.
- `game canvas` rendering is DPR aware (`canvas.width = round(cssWidth * dpr)`).

---

## Troubleshooting

- **Workers do not appear.** Check that `npm start` is running. Hooks fail open by
  design, so a closed office is silent. Verify with `curl http://127.0.0.1:4789/api/health`.
- **Hooks feel slow.** Confirm `runtime.json` exists at the expected path and the PID
  inside it is alive. A stale file whose PID is reused by an unrelated process is rare;
  delete `runtime.json` if in doubt.
- **The page says "Reconnecting" after a restart.** The token rotates when the server
  starts. The page refreshes its token automatically from `/`; if it does not, reload
  the tab.
- **`npm start` says "Pixel Office is not built yet".** Run `npm run build` first.
- **`npm run validate-plugin` fails.** `plugin.json` needs `name`, `version`, and
  `logo`; keep the dev context doc inside `docs/`, not at the plugin root.
- **Manager turn returns 409.** Wait for the current turn to finish or press Stop.

---

## License

No license file is included in this repository.
