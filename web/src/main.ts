import { MANAGER_DESK_POINT } from "../../shared/layout.js";
import type { OfficeSnapshot, WsServerMessage } from "../../shared/types.js";
import { OfficeAudio } from "./audio.js";
import { OfficeCanvasController } from "./canvas/office-canvas.js";
import { CommandsDrawer } from "./ui/commands-drawer.js";
import { renderFloorTabs, renderRadarStrip } from "./ui/hud.js";
import { InspectorDrawer } from "./ui/inspector-drawer.js";
import { ManagerDrawer } from "./ui/manager-drawer.js";

function readOfficeToken(): string {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="office-token"]');
  return meta?.content ?? "";
}

interface PostResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

/** POST JSON with full error handling: never rejects, never loses the caller's state. */
async function postJson<T>(
  token: string,
  path: string,
  body: unknown
): Promise<PostResult<T>> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Office-Token": token,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let error = `Request failed (${res.status}).`;
      try {
        const data = (await res.json()) as { error?: string };
        if (data && typeof data.error === "string" && data.error) {
          error = data.error;
        }
      } catch {
        // Error body was not JSON.
      }
      return { ok: false, status: res.status, error };
    }
    const data = (await res.json()) as T;
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, error: "Cannot reach the Pixel Office server." };
  }
}

/** Try to read a rotated token from the served HTML after a server restart. */
async function fetchFreshToken(): Promise<string | null> {
  try {
    const res = await fetch("/", { cache: "no-store" });
    if (!res.ok) return null;
    const html = await res.text();
    const match = html.match(/<meta name="office-token" content="([^"]+)"/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

type UiPart =
  | "canvas"
  | "hud"
  | "afk"
  | "manager"
  | "commands"
  | "inspector"
  | "shifts";

function main(): void {
  const audio = new OfficeAudio();
  let snapshot: OfficeSnapshot | null = null;
  let currentFloor = 0;
  let selectedAgentId: string | null = null;
  let officeToken = readOfficeToken();

  const toastEl = document.getElementById("hud-toast");
  let toastTimer = 0;
  function notify(text: string): void {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      if (toastEl) toastEl.hidden = true;
    }, 4000);
  }

  const connPill = document.getElementById("conn-pill")!;
  const floorTabsEl = document.getElementById("floor-tabs")!;
  const radarEl = document.getElementById("radar-strip")!;
  const afkToggle = document.getElementById("afk-toggle")!;
  const soundToggle = document.getElementById("sound-toggle")!;
  const helpBtn = document.getElementById("help-btn")!;
  const resetViewBtn = document.getElementById("reset-view-btn")!;

  const tabManager = document.getElementById("tab-manager")!;
  const tabInspector = document.getElementById("tab-inspector")!;
  const tabCommands = document.getElementById("tab-commands")!;
  const tabShifts = document.getElementById("tab-shifts")!;
  const panelManager = document.getElementById("panel-manager")!;
  const panelInspector = document.getElementById("panel-inspector")!;
  const panelCommands = document.getElementById("panel-commands")!;
  const panelShifts = document.getElementById("panel-shifts")!;

  const addProjDialog = document.getElementById("add-project-dialog") as HTMLDialogElement;
  const addProjForm = document.getElementById("add-project-form") as HTMLFormElement;
  const projPathInput = document.getElementById("project-path-input") as HTMLInputElement;
  const projDialogErr = document.getElementById("project-dialog-error")!;
  const closeProjDialog = document.getElementById("close-project-dialog")!;

  const helpDialog = document.getElementById("help-dialog") as HTMLDialogElement;
  const closeHelpDialog = document.getElementById("close-help-dialog")!;

  // ---------------------------------------------------------------------
  // Granular, rAF-batched UI updates (BUG-03)
  // ---------------------------------------------------------------------
  const dirtyParts = new Set<UiPart>();
  let rafId = 0;

  function markDirty(...parts: UiPart[]): void {
    for (const part of parts) dirtyParts.add(part);
    if (!rafId) {
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        applyDirtyParts();
      });
    }
  }

  function applyDirtyParts(): void {
    if (!snapshot) {
      dirtyParts.clear();
      return;
    }
    const parts = new Set(dirtyParts);
    dirtyParts.clear();

    if (currentFloor >= snapshot.floors.length) currentFloor = 0;

    if (parts.has("canvas")) {
      canvasCtrl.setFloor(currentFloor);
      canvasCtrl.setState(snapshot.agents, snapshot.floors);
    }
    if (parts.has("hud")) {
      renderFloorTabs(floorTabsEl, snapshot.floors, currentFloor, (idx) => {
        currentFloor = idx;
        markDirty("canvas", "hud");
      });
      renderRadarStrip(radarEl, snapshot.agents, (agentId) => {
        selectedAgentId = agentId;
        canvasCtrl.focusAgent(agentId);
        const target = snapshot?.agents.find((a) => a.id === agentId);
        if (target) currentFloor = target.desk.floorIndex;
        switchTab("inspector");
        markDirty("canvas", "hud", "inspector");
      });
    }
    if (parts.has("afk")) {
      afkToggle.textContent = snapshot.afkEnabled
        ? "Step-Away: On"
        : "Step-Away: Off";
      afkToggle.setAttribute("aria-pressed", String(snapshot.afkEnabled));
      afkToggle.classList.toggle("active-on", snapshot.afkEnabled);
    }
    if (parts.has("manager")) {
      managerDrawer.updateData({
        projects: snapshot.projects,
        models: snapshot.models,
        skills: snapshot.skills,
        sessions: snapshot.managerSessions,
        agents: snapshot.agents,
      });
    }
    if (parts.has("commands")) {
      commandsDrawer.updateSkills(snapshot.skills);
    }
    if (parts.has("inspector")) {
      const selected = snapshot.agents.find((a) => a.id === selectedAgentId);
      inspectorDrawer.renderAgent(selected);
    }
    if (parts.has("shifts")) {
      inspectorDrawer.renderShiftLog(snapshot.shiftLog, snapshot.afkIncidents);
    }

    // Hidden tabs may have deferred work; paint them if they are visible now.
    inspectorDrawer.flush();
    commandsDrawer.flush();
  }

  function flushUiNow(): void {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    applyDirtyParts();
  }

  function switchTab(tab: "manager" | "inspector" | "commands" | "shifts"): void {
    const map = [
      { key: "manager", btn: tabManager, panel: panelManager },
      { key: "inspector", btn: tabInspector, panel: panelInspector },
      { key: "commands", btn: tabCommands, panel: panelCommands },
      { key: "shifts", btn: tabShifts, panel: panelShifts },
    ] as const;
    for (const item of map) {
      const active = item.key === tab;
      item.btn.classList.toggle("active", active);
      item.btn.setAttribute("aria-selected", String(active));
      item.panel.hidden = !active;
    }
    // Render anything that was deferred while its panel was hidden.
    inspectorDrawer.flush();
    commandsDrawer.flush();
  }

  tabManager.addEventListener("click", () => switchTab("manager"));
  tabInspector.addEventListener("click", () => switchTab("inspector"));
  tabCommands.addEventListener("click", () => switchTab("commands"));
  tabShifts.addEventListener("click", () => switchTab("shifts"));

  const canvasEl = document.getElementById("office-canvas") as HTMLCanvasElement;
  const canvasCtrl = new OfficeCanvasController(canvasEl, (agentId) => {
    selectedAgentId = agentId;
    if (agentId !== null) switchTab("inspector");
    markDirty("inspector");
  });

  const managerDrawer = new ManagerDrawer(panelManager, {
    onOpenAddProject: () => {
      projDialogErr.hidden = true;
      addProjDialog.showModal();
    },
    onRefreshModels: () => {
      void postJson(officeToken, "/api/models/refresh", {}).then((result) => {
        if (!result.ok) notify(result.error ?? "Could not refresh models.");
      });
    },
    onSendPrompt: async (params) => {
      const result = await postJson<{
        conversationId?: string;
        session?: OfficeSnapshot["managerSessions"][number];
        slashResult?: {
          handled: boolean;
          uiAction?: import("../../shared/types.js").SlashUiAction;
        };
      }>(officeToken, "/api/manager/send", params);
      if (!result.ok || !result.data) {
        return { ok: false, error: result.error };
      }
      const data = result.data;
      if (snapshot && data.session) {
        const idx = snapshot.managerSessions.findIndex(
          (s) => s.conversationId === data.session!.conversationId
        );
        if (idx >= 0) {
          snapshot.managerSessions[idx] = data.session;
        } else {
          snapshot.managerSessions.push(data.session);
        }
        managerDrawer.setActiveConversation(data.session.conversationId);
        markDirty("manager");
      }
      if (data.slashResult?.uiAction) {
        managerDrawer.applySlashUiAction(data.slashResult.uiAction);
      }
      flushUiNow();
      return { ok: true };
    },
    onFocusAgent: (agentId) => {
      selectedAgentId = agentId;
      canvasCtrl.focusAgent(agentId);
      const agent = snapshot?.agents.find((a) => a.id === agentId);
      if (agent) currentFloor = agent.desk.floorIndex;
      switchTab("inspector");
      markDirty("canvas", "hud", "inspector");
      flushUiNow();
    },
  });

  const commandsDrawer = new CommandsDrawer(panelCommands, (cmd) => {
    managerDrawer.insertCommand(cmd);
    switchTab("manager");
  });

  const inspectorDrawer = new InspectorDrawer(panelInspector, panelShifts, {
    onWhisper: async (agentId, text) => {
      const result = await postJson(
        officeToken,
        `/api/agents/${encodeURIComponent(agentId)}/whisper`,
        { text }
      );
      if (result.ok) {
        audio.playWhisper();
        return { ok: true };
      }
      return { ok: false, error: result.error ?? "Could not send whisper." };
    },
    onAskNext: async (agentId) => {
      const result = await postJson(
        officeToken,
        `/api/agents/${encodeURIComponent(agentId)}/ask-next`,
        {}
      );
      if (result.ok) return { ok: true };
      return { ok: false, error: result.error };
    },
    onHardStop: async (agentId) => {
      const result = await postJson(
        officeToken,
        `/api/agents/${encodeURIComponent(agentId)}/stop`,
        {}
      );
      if (result.ok) return { ok: true };
      return { ok: false, error: result.error };
    },
  });

  // HUD Controls
  let afkInFlight = false;
  afkToggle.addEventListener("click", () => {
    if (!snapshot || afkInFlight) return;
    const next = !snapshot.afkEnabled;
    afkInFlight = true;
    (afkToggle as HTMLButtonElement).disabled = true;
    // Optimistic local state: rapid clicks never read a stale enabled flag.
    snapshot.afkEnabled = next;
    markDirty("afk");
    void postJson(officeToken, "/api/afk", { enabled: next }).then((result) => {
      afkInFlight = false;
      (afkToggle as HTMLButtonElement).disabled = false;
      if (!result.ok) {
        if (snapshot) {
          snapshot.afkEnabled = !next;
          markDirty("afk");
        }
        notify(result.error ?? "Could not change Step-Away.");
      }
    });
  });

  soundToggle.addEventListener("click", () => {
    const nextMuted = !audio.isMuted();
    audio.setMuted(nextMuted);
    soundToggle.textContent = nextMuted ? "Sound: Off" : "Sound: On";
    soundToggle.setAttribute("aria-pressed", String(!nextMuted));
  });

  helpBtn.addEventListener("click", () => helpDialog.showModal());
  closeHelpDialog.addEventListener("click", () => helpDialog.close());
  closeProjDialog.addEventListener("click", () => addProjDialog.close());
  resetViewBtn.addEventListener("click", () => canvasCtrl.resetView());

  const addProjSubmitBtn = addProjForm.querySelector<HTMLButtonElement>(
    'button[type="submit"]'
  );
  let addingProject = false;
  addProjForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (addingProject) return;
    const p = projPathInput.value.trim();
    if (!p) {
      projDialogErr.textContent = "Enter a folder path.";
      projDialogErr.hidden = false;
      return;
    }
    addingProject = true;
    if (addProjSubmitBtn) addProjSubmitBtn.disabled = true;
    projDialogErr.hidden = true;
    void postJson<{ project?: { name: string } }>(
      officeToken,
      "/api/projects",
      { path: p }
    ).then((result) => {
      addingProject = false;
      if (addProjSubmitBtn) addProjSubmitBtn.disabled = false;
      if (!result.ok) {
        projDialogErr.textContent = result.error ?? "Could not add folder.";
        projDialogErr.hidden = false;
        return;
      }
      projPathInput.value = "";
      addProjDialog.close();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-demo]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.demo;
      if (action) {
        void postJson(officeToken, "/api/demo", { action }).then((result) => {
          if (!result.ok) notify(result.error ?? "Demo action failed.");
        });
      }
      document.getElementById("demo-popover")?.hidePopover();
    });
  });

  let ws: WebSocket | null = null;
  let reconnectDelay = 1000;
  let reconnectTimer = 0;
  let failedAttempts = 0;

  function setConnPill(text: string, online: boolean): void {
    connPill.textContent = text;
    connPill.className = online ? "conn-pill conn-online" : "conn-pill conn-offline";
  }

  function scheduleReconnect(): void {
    if (reconnectTimer) return;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = 0;
      connectWs();
    }, reconnectDelay);
    reconnectDelay = Math.min(10000, reconnectDelay * 2);
  }

  function handleWsMessage(msg: WsServerMessage): void {
      if (msg.type === "snapshot") {
        snapshot = msg.payload;
        markDirty("canvas", "hud", "afk", "manager", "commands", "inspector", "shifts");
        return;
      }
      if (!snapshot) return;

      switch (msg.type) {
        case "agent_upsert": {
          const idx = snapshot.agents.findIndex((a) => a.id === msg.payload.id);
          const prev = idx >= 0 ? snapshot.agents[idx] : undefined;
          const isNew = idx < 0;
          if (idx >= 0) {
            snapshot.agents[idx] = msg.payload;
          } else {
            snapshot.agents.push(msg.payload);
            audio.playWalkIn();
          }
          if (
            msg.payload.loopAlert.severity === "red" &&
            prev?.loopAlert.severity !== "red"
          ) {
            audio.playLoopWarning();
          }
          if (
            msg.payload.status === "celebrating" &&
            prev?.status !== "celebrating"
          ) {
            audio.playCelebrate();
          }
          markDirty("canvas", "hud", "manager");
          // Only touch the Inspector for the selected agent (or a new arrival).
          if (isNew || msg.payload.id === selectedAgentId) {
            markDirty("inspector");
          }
          break;
        }
        case "agent_remove":
          snapshot.agents = snapshot.agents.filter(
            (a) => a.id !== msg.payload.id
          );
          if (selectedAgentId === msg.payload.id) selectedAgentId = null;
          markDirty("canvas", "hud", "manager", "inspector");
          break;
        case "whisper_fx":
          canvasCtrl.addProjectile({
            floorIndex: msg.payload.toFloor,
            fromX:
              msg.payload.toFloor === 0 ? MANAGER_DESK_POINT.x : 4,
            fromY:
              msg.payload.toFloor === 0 ? MANAGER_DESK_POINT.y : 22,
            toX: msg.payload.toX,
            toY: msg.payload.toY,
            kind: "whisper",
          });
          break;
        case "dispatch_fx":
          canvasCtrl.addProjectile({
            floorIndex: msg.payload.floorIndex,
            fromX: msg.payload.x,
            fromY: msg.payload.y,
            toX: 19,
            toY: 23,
            kind: "dispatch",
          });
          break;
        case "manager_chunk":
          managerDrawer.appendStreamDelta(
            msg.payload.conversationId,
            msg.payload.messageId,
            msg.payload.delta
          );
          break;
        case "manager_done": {
          const sIdx = snapshot.managerSessions.findIndex(
            (s) => s.conversationId === msg.payload.session.conversationId
          );
          if (sIdx >= 0) {
            snapshot.managerSessions[sIdx] = msg.payload.session;
          } else {
            snapshot.managerSessions.push(msg.payload.session);
          }
          markDirty("manager");
          break;
        }
        case "manager_rekey": {
          const { oldId, newId, session } = msg.payload;
          snapshot.managerSessions = snapshot.managerSessions.filter(
            (s) => s.conversationId !== oldId && s.conversationId !== newId
          );
          snapshot.managerSessions.push(session);
          managerDrawer.handleRekey(oldId, newId);
          markDirty("manager");
          break;
        }
        case "afk_incident":
          snapshot.afkIncidents.unshift(msg.payload);
          markDirty("shifts");
          break;
        case "config_update":
          if (msg.payload.afkEnabled !== undefined) {
            snapshot.afkEnabled = msg.payload.afkEnabled;
            markDirty("afk");
          }
          if (msg.payload.projects) {
            snapshot.projects = msg.payload.projects;
            markDirty("manager");
          }
          if (msg.payload.models) {
            snapshot.models = msg.payload.models;
            markDirty("manager");
          }
          if (msg.payload.skills) {
            snapshot.skills = msg.payload.skills;
            markDirty("manager", "commands");
          }
          if (msg.payload.floors) {
            snapshot.floors = msg.payload.floors;
            markDirty("canvas", "hud");
          }
          if (msg.payload.shiftLog) {
            snapshot.shiftLog = msg.payload.shiftLog;
            markDirty("shifts");
          }
          if (msg.payload.demoModeActive !== undefined)
            snapshot.demoModeActive = msg.payload.demoModeActive;
          break;
      }
  }

  function connectWs(): void {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const token = encodeURIComponent(officeToken);
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${proto}//${location.host}/ws?token=${token}`);
    } catch {
      scheduleReconnect();
      return;
    }
    ws = socket;
    let opened = false;

    socket.addEventListener("open", () => {
      opened = true;
      failedAttempts = 0;
      reconnectDelay = 1000;
      setConnPill("Connected", true);
    });

    socket.addEventListener("close", () => {
      // Ignore closes of sockets already replaced by a newer attempt.
      if (ws !== socket) return;
      ws = null;
      if (!opened) failedAttempts += 1;

      if (!navigator.onLine) {
        setConnPill("Offline", false);
        return; // Wait for the "online" event.
      }

      if (failedAttempts === 3) {
        // Server restarted and rotated its token: fetch the new one.
        void fetchFreshToken().then((fresh) => {
          if (fresh && fresh !== officeToken) {
            officeToken = fresh;
            failedAttempts = 0;
            reconnectDelay = 500;
            notify("Reconnected to the restarted server.");
          }
        });
      }

      setConnPill(
        failedAttempts >= 3 ? "Server restarted — retrying" : "Reconnecting",
        false
      );
      scheduleReconnect();
    });

    socket.addEventListener("message", (evt) => {
      let msg: WsServerMessage;
      try {
        msg = JSON.parse(String(evt.data)) as WsServerMessage;
      } catch {
        return; // Ignore malformed frames.
      }
      handleWsMessage(msg);
    });
  }

  window.addEventListener("offline", () => {
    setConnPill("Offline", false);
  });

  window.addEventListener("online", () => {
    reconnectDelay = 500;
    failedAttempts = 0;
    if (reconnectTimer) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = 0;
    }
    if (ws) {
      const stale = ws;
      ws = null; // Mark as superseded before closing.
      try {
        stale.close();
      } catch {
        // ignore
      }
    }
    setConnPill("Reconnecting", false);
    connectWs();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (ws || reconnectTimer || !navigator.onLine) return;
    connectWs();
  });

  connectWs();
}

main();
