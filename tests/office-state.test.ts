import path from "node:path";
import { describe, expect, it } from "vitest";
import type { WsServerMessage } from "../shared/types.js";
import { OfficeState } from "../server/office-state.js";

const costumesPath = path.resolve("config", "costumes.json");

describe("office-state", () => {
  it("handles SessionStart -> PreToolUse -> PostToolUse -> Stop -> Break Room -> Shift Log", async () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 4789,
    });

    const resStart = await state.handleHook({
      hookEventName: "SessionStart",
      conversationId: "worker-1",
      workspacePaths: ["C:\\Users\\A2\\Documents\\python projects\\Deadhook"],
      modelName: "gemini-4-neon-high",
    });
    expect(resStart).toEqual({});

    let snap = state.getSnapshot();
    expect(snap.agents).toHaveLength(1);
    expect(snap.agents[0].projectName).toBe("Deadhook");
    expect(snap.agents[0].status).toBe("entering");

    await state.handleHook({
      hookEventName: "PreToolUse",
      conversationId: "worker-1",
      toolCall: { id: "t1", name: "edit_file", args: { Path: "src/app.css" } },
      stepIdx: 1,
    });
    snap = state.getSnapshot();
    expect(snap.agents[0].status).toBe("working");
    expect(snap.agents[0].avatar.prop).toBe("wrench");

    await state.handleHook({
      hookEventName: "PostToolUse",
      conversationId: "worker-1",
      toolCall: { id: "t1", name: "edit_file", args: { Path: "src/app.css" } },
      stepIdx: 1,
    });

    await state.handleHook({
      hookEventName: "Stop",
      conversationId: "worker-1",
      terminationReason: "NO_TOOL_CALL",
      fullyIdle: true,
    });

    snap = state.getSnapshot();
    expect(["celebrating", "break_room"]).toContain(snap.agents[0].status);

    await new Promise((r) => setTimeout(r, 80));
    snap = state.getSnapshot();
    expect(snap.agents).toHaveLength(0);
    expect(snap.shiftLog).toHaveLength(1);
    expect(snap.shiftLog[0].finalStatus).toBe("completed");
  });

  it("correlates Manager invoke_subagent to child SessionStart and delivers Whisper & Hard Stop", async () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 4789,
    });

    state.registerManagerSession({
      conversationId: "mgr-1",
      projectPath: "C:\\proj\\Model",
      projectName: "Model",
      title: "Model Manager",
      model: "gemini-4-neon-high",
      effort: "high",
      mode: "accept-edits",
      running: true,
      messages: [],
    });

    await state.handleHook({
      hookEventName: "SessionStart",
      conversationId: "mgr-1",
      workspacePaths: ["C:\\proj\\Model"],
      modelName: "gemini-4-neon-high",
    });

    await state.handleHook({
      hookEventName: "PreToolUse",
      conversationId: "mgr-1",
      toolCall: {
        id: "inv-1",
        name: "invoke_subagent",
        args: { Role: "Database Debugger", TypeName: "research", Prompt: "Check SQL" },
      },
    });

    await state.handleHook({
      hookEventName: "SessionStart",
      conversationId: "sub-1",
      workspacePaths: ["C:\\proj\\Model"],
      modelName: "gemini-4-carbon-medium",
    });

    const sub = state.getSnapshot().agents.find((a) => a.id === "sub-1");
    expect(sub?.kind).toBe("subagent");
    expect(sub?.parentId).toBe("mgr-1");
    expect(sub?.role).toBe("Database Debugger");

    // Queue Whisper and verify delivery on PreInvocation
    expect(state.queueWhisper("sub-1", "Check index on users.email")).toBe(true);
    const whisperRes = await state.handleHook({
      hookEventName: "PreInvocation",
      conversationId: "sub-1",
      invocationNum: 1,
    });
    expect(whisperRes.injectSteps?.[0]?.systemMessage?.systemMessage).toContain(
      "Check index on users.email"
    );

    // Queue Hard Stop and verify PreToolUse deny + PreInvocation terminate
    expect(state.requestHardStop("sub-1")).toBe(true);
    const denyRes = await state.handleHook({
      hookEventName: "PreToolUse",
      conversationId: "sub-1",
      toolCall: { id: "t2", name: "run_command", args: { CommandLine: "pytest" } },
    });
    expect(denyRes.decision).toBe("deny");

    const termRes = await state.handleHook({
      hookEventName: "PreInvocation",
      conversationId: "sub-1",
      invocationNum: 2,
    });
    expect(termRes.terminationBehavior).toBe("terminate");
  });

  it("spawns 50 demo agents cleanly across multiple floors and clears them", () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 4789,
    });
    state.spawnDemoAgents(50);
    const snap = state.getSnapshot();
    expect(snap.agents.length).toBeGreaterThanOrEqual(50);
    expect(snap.floors.length).toBeGreaterThanOrEqual(3);

    state.clearDemoAgents();
    expect(state.getSnapshot().agents).toHaveLength(0);
  });

  it("rekeys a Manager session when agy assigns a real conversationId", () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 4789,
    });

    state.registerManagerSession({
      conversationId: "temp-id",
      projectPath: "C:\\proj\\Model",
      projectName: "Model",
      title: "Test",
      model: "gemini-4-neon-high",
      effort: "default",
      mode: "accept-edits",
      running: true,
      messages: [
        { id: "m1", role: "user", text: "hi", timestamp: 1 },
      ],
    });

    const moved = state.rekeyManagerSession("temp-id", "real-agy-id");
    expect(moved?.conversationId).toBe("real-agy-id");
    expect(state.getManagerSession("temp-id")).toBeUndefined();
    expect(state.getManagerSession("real-agy-id")?.messages).toHaveLength(1);
  });

  it("cancels a pending Break Room exit when the agent resumes work (BUG-02)", async () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 300,
      serverPort: 4789,
    });

    await state.handleHook({
      hookEventName: "SessionStart",
      conversationId: "resurrect-1",
      workspacePaths: ["C:\\proj\\Model"],
    });
    await state.handleHook({
      hookEventName: "PreToolUse",
      conversationId: "resurrect-1",
      toolCall: { id: "t1", name: "edit_file", args: { Path: "a.ts" } },
    });
    await state.handleHook({
      hookEventName: "Stop",
      conversationId: "resurrect-1",
      terminationReason: "NO_TOOL_CALL",
    });
    expect(state.getSnapshot().agents[0].status).toBe("celebrating");

    // Follow-up turn arrives while the celebrate/break-room timers are pending.
    await state.handleHook({
      hookEventName: "PreInvocation",
      conversationId: "resurrect-1",
      invocationNum: 2,
    });
    await state.handleHook({
      hookEventName: "PreToolUse",
      conversationId: "resurrect-1",
      toolCall: { id: "t2", name: "edit_file", args: { Path: "b.ts" } },
    });

    await new Promise((r) => setTimeout(r, 500));
    const snap = state.getSnapshot();
    expect(snap.agents).toHaveLength(1);
    expect(snap.agents[0].status).toBe("working");
    expect(snap.shiftLog).toHaveLength(0);
  });

  it("promotes a re-keyed Manager agent into the Manager Office and emits manager_rekey (BUG-06)", async () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 4789,
    });
    const events: WsServerMessage[] = [];
    state.on("ws", (msg: WsServerMessage) => events.push(msg));

    state.registerManagerSession({
      conversationId: "placeholder-id",
      projectPath: "C:\\proj\\Model",
      projectName: "Model",
      title: "Re-key test",
      model: "gemini-4-neon-high",
      effort: "default",
      mode: "accept-edits",
      running: true,
      messages: [],
    });

    // agy reports its real id through SessionStart before the placeholder re-key.
    await state.handleHook({
      hookEventName: "SessionStart",
      conversationId: "real-agy-id",
      workspacePaths: ["C:\\proj\\Model"],
    });
    const before = state.getSnapshot().agents.find((a) => a.id === "real-agy-id");
    expect(before?.kind).toBe("standalone");

    state.rekeyManagerSession("placeholder-id", "real-agy-id");

    const snap = state.getSnapshot();
    const after = snap.agents.find((a) => a.id === "real-agy-id");
    expect(after?.kind).toBe("manager");
    expect(after?.desk.suiteId).toBe("f1-manager");
    const managerOffice = snap.floors[0].suites.find((s) => s.suiteId === "f1-manager");
    expect(managerOffice?.occupiedCount).toBe(1);
    expect(events.some((e) => e.type === "manager_rekey")).toBe(true);
  });

  it("keeps a hard-stopped agent stopped after a delayed in-flight PostToolUse (BUG-14)", async () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 4789,
    });
    await state.handleHook({
      hookEventName: "SessionStart",
      conversationId: "stop-1",
      workspacePaths: ["C:\\proj\\Model"],
    });
    await state.handleHook({
      hookEventName: "PreToolUse",
      conversationId: "stop-1",
      toolCall: { id: "t1", name: "run_command", args: { CommandLine: "npm test" } },
    });
    expect(state.requestHardStop("stop-1")).toBe(true);
    const deny = await state.handleHook({
      hookEventName: "PreToolUse",
      conversationId: "stop-1",
      toolCall: { id: "t2", name: "run_command", args: { CommandLine: "ls" } },
    });
    expect(deny.decision).toBe("deny");

    // Delayed result from the tool that was already running.
    await state.handleHook({
      hookEventName: "PostToolUse",
      conversationId: "stop-1",
      toolCall: { id: "t1", name: "run_command", args: { CommandLine: "npm test" } },
      error: "killed",
    });
    const agent = state.getSnapshot().agents.find((a) => a.id === "stop-1");
    expect(agent?.status).toBe("stopped");
    expect(agent?.stopRequested).toBe(true);
  });

  it("records an orphan PostToolUse into toolHistory (BUG-14)", async () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 4789,
    });
    await state.handleHook({
      hookEventName: "PostToolUse",
      conversationId: "orphan-agent",
      toolCall: { id: "o1", name: "edit_file", args: { Path: "a.ts" } },
      error: "ENOENT",
    });
    const agent = state.getSnapshot().agents.find((a) => a.id === "orphan-agent");
    expect(agent?.toolHistory).toHaveLength(1);
    expect(agent?.toolHistory[0].id).toBe("o1");
    expect(agent?.lastError).toBe("ENOENT");
  });

  it("patches late SessionStart subagent metadata onto an already-created agent (BUG-14)", async () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 4789,
    });
    await state.handleHook({
      hookEventName: "SessionStart",
      conversationId: "mgr-x",
      workspacePaths: ["C:\\proj\\Model"],
    });
    await state.handleHook({
      hookEventName: "PreToolUse",
      conversationId: "mgr-x",
      toolCall: {
        id: "inv",
        name: "invoke_subagent",
        args: { Role: "Database Debugger", TypeName: "research" },
      },
    });
    // Child tool call arrives BEFORE the child SessionStart resolves its parent.
    await state.handleHook({
      hookEventName: "PreToolUse",
      conversationId: "child-x",
      workspacePaths: ["C:\\proj\\Model"],
      toolCall: { id: "c1", name: "read_file", args: { Path: "a.ts" } },
    });
    expect(
      state.getSnapshot().agents.find((a) => a.id === "child-x")?.kind
    ).toBe("standalone");

    await state.handleHook({
      hookEventName: "SessionStart",
      conversationId: "child-x",
      workspacePaths: ["C:\\proj\\Model"],
    });
    const child = state.getSnapshot().agents.find((a) => a.id === "child-x");
    expect(child?.kind).toBe("subagent");
    expect(child?.parentId).toBe("mgr-x");
    expect(child?.role).toBe("Database Debugger");
    expect(child?.typeName).toBe("research");
  });

  it("spawns demo batches without broadcast storms, clone managers or leaked projects (BUG-16)", () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 4789,
    });
    const events: WsServerMessage[] = [];
    state.on("ws", (msg: WsServerMessage) => events.push(msg));

    state.spawnDemoAgents(50);
    expect(events.filter((e) => e.type === "config_update")).toHaveLength(0);
    expect(events.filter((e) => e.type === "snapshot")).toHaveLength(1);

    const snap = state.getSnapshot();
    const f1 = snap.floors[0];
    expect(f1.capacity).toBe(17);
    expect(f1.occupiedCount).toBe(17);
    expect(f1.occupiedCount).toBeLessThanOrEqual(f1.capacity);

    // Three same-tick spawn5 calls: one Manager only, no colliding ids.
    state.spawnDemoAgents(5);
    state.spawnDemoAgents(5);
    state.spawnDemoAgents(5);
    const after = state.getSnapshot();
    expect(after.agents.filter((a) => a.kind === "manager")).toHaveLength(1);
    const ids = after.agents.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);

    state.clearDemoAgents();
    const cleared = state.getSnapshot();
    expect(cleared.agents).toHaveLength(0);
    const demoProjectNames = cleared.projects.map((p) => p.name);
    expect(demoProjectNames).not.toContain("Deadhook");
    expect(demoProjectNames).not.toContain("Protocol_Zero");
    expect(demoProjectNames).not.toContain("Sellhealth 2");
    expect(demoProjectNames).not.toContain("Model");
  });

  it("reaps stale non-demo agents and caps the whisper queue (BUG-22)", async () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 4789,
    });
    await state.handleHook({
      hookEventName: "SessionStart",
      conversationId: "stale-1",
      workspacePaths: ["C:\\proj\\Model"],
    });

    for (let i = 0; i < 40; i++) {
      state.queueWhisper("stale-1", `note ${i}`);
    }
    expect(state.getSnapshot().agents[0].pendingWhispers).toBeLessThanOrEqual(20);

    // 20 minutes idle: still kept.
    expect(state.reapStaleAgents(Date.now() + 20 * 60 * 1000)).toBe(0);
    // 31 minutes idle: reaped, desk released.
    expect(state.reapStaleAgents(Date.now() + 31 * 60 * 1000)).toBe(1);
    const snap = state.getSnapshot();
    expect(snap.agents).toHaveLength(0);
    const occupied = snap.floors.reduce((sum, f) => sum + f.occupiedCount, 0);
    expect(occupied).toBe(0);
  });

  it("keeps a duplicate Stop idempotent while the agent is in the Break Room (BUG-26)", async () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 300,
      serverPort: 4789,
    });
    await state.handleHook({
      hookEventName: "SessionStart",
      conversationId: "dup-stop",
      workspacePaths: ["C:\\proj\\Model"],
    });
    await state.handleHook({
      hookEventName: "Stop",
      conversationId: "dup-stop",
      terminationReason: "NO_TOOL_CALL",
    });
    // celebrateDelay = min(1200, 300/3) = 100ms -> Break Room
    await new Promise((r) => setTimeout(r, 150));
    expect(state.getSnapshot().agents[0].status).toBe("break_room");

    // Second Stop must not walk the agent back to "celebrating".
    await state.handleHook({
      hookEventName: "Stop",
      conversationId: "dup-stop",
      terminationReason: "NO_TOOL_CALL",
    });
    expect(state.getSnapshot().agents[0].status).toBe("break_room");
  });

  it("never sends errored or stopped agents to sip coffee in the Break Room (BUG-26)", async () => {
    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 300,
      serverPort: 4789,
    });
    const statuses: string[] = [];
    state.on("ws", (msg: WsServerMessage) => {
      if (msg.type === "agent_upsert") statuses.push(msg.payload.status);
    });

    await state.handleHook({
      hookEventName: "SessionStart",
      conversationId: "err-1",
      workspacePaths: ["C:\\proj\\Model"],
    });
    await state.handleHook({
      hookEventName: "Stop",
      conversationId: "err-1",
      terminationReason: "ERROR",
    });
    expect(state.getSnapshot().agents[0].status).toBe("errored");

    await new Promise((r) => setTimeout(r, 500));
    expect(statuses).not.toContain("break_room");
    expect(state.getSnapshot().agents).toHaveLength(0);
    expect(state.getSnapshot().shiftLog[0].finalStatus).toBe("errored");
  });
});
