import crypto from "node:crypto";
import path from "node:path";
import { EventEmitter } from "node:events";
import { MANAGER_DESK_POINT } from "../shared/layout.js";
import type {
  AfkIncident,
  AgentKind,
  AgentRecord,
  HookPayload,
  HookResponse,
  ManagerSession,
  ModelOption,
  OfficeSnapshot,
  ProjectSummary,
  ShiftLogEntry,
  SkillOrAgentInfo,
  WsServerMessage,
} from "../shared/types.js";
import { CostumeResolver } from "./costume-resolver.js";
import { FloorAllocator } from "./floor-allocator.js";
import {
  createLoopDetectorState,
  evaluateAfkAction,
  recordToolResult,
  recordToolStart,
  recordTurnInvocation,
  type LoopDetectorState,
} from "./loop-detector.js";
import {
  findChildConversationInTranscript,
  matchPendingSpawn,
  normalizeWorkspacePath,
  queryDesktopParentConversation,
  type PendingSpawn,
} from "./transcript-linker.js";

export interface OfficeStateOptions {
  costumesPath: string;
  breakRoomLingerMs?: number;
  serverPort?: number;
  initialModels?: ModelOption[];
  initialSkills?: SkillOrAgentInfo[];
  initialProjects?: ProjectSummary[];
}

interface InternalAgent {
  record: AgentRecord;
  loopState: LoopDetectorState;
  whisperQueue: string[];
  exitTimer?: NodeJS.Timeout;
}

/** Statuses that mean the agent finished its shift and is waiting to leave. */
const PARKED_STATUSES: ReadonlySet<AgentRecord["status"]> = new Set([
  "celebrating",
  "break_room",
  "leaving",
  "errored",
]);

const HOOK_EVENT_NAMES: ReadonlySet<string> = new Set([
  "SessionStart",
  "PreToolUse",
  "PostToolUse",
  "PreInvocation",
  "PostInvocation",
  "Stop",
]);

const MAX_WHISPER_QUEUE = 20;
const MAX_MANAGER_SESSIONS = 30;
const MAX_AFK_INCIDENTS = 50;
const DEFAULT_REAPER_IDLE_MS = 30 * 60 * 1000;

/** Thrown when a /api/hook payload fails schema validation (maps to HTTP 400). */
export class HookPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HookPayloadError";
  }
}

/**
 * Validate a hook payload before any state mutation.
 * Returns null when valid, otherwise a human-readable reason.
 */
export function validateHookPayload(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return "Hook payload must be a JSON object.";
  }
  const p = payload as Record<string, unknown>;
  if (typeof p.conversationId !== "string" || !p.conversationId.trim()) {
    return "conversationId must be a non-empty string.";
  }
  if (typeof p.hookEventName !== "string" || !HOOK_EVENT_NAMES.has(p.hookEventName)) {
    return `Unknown hookEventName: ${String(p.hookEventName)}`;
  }
  if (p.toolCall !== undefined) {
    const tc = p.toolCall;
    if (typeof tc !== "object" || tc === null || Array.isArray(tc)) {
      return "toolCall must be an object.";
    }
    const t = tc as Record<string, unknown>;
    if (typeof t.id !== "string" || !t.id) {
      return "toolCall.id must be a non-empty string.";
    }
    if (typeof t.name !== "string" || !t.name) {
      return "toolCall.name must be a non-empty string.";
    }
    if (
      t.args !== undefined &&
      (typeof t.args !== "object" || t.args === null || Array.isArray(t.args))
    ) {
      return "toolCall.args must be an object.";
    }
  }
  if (
    p.workspacePaths !== undefined &&
    (!Array.isArray(p.workspacePaths) ||
      p.workspacePaths.some((w) => typeof w !== "string"))
  ) {
    return "workspacePaths must be an array of strings.";
  }
  if (p.error !== undefined && typeof p.error !== "string") {
    return "error must be a string.";
  }
  if (
    p.terminationReason !== undefined &&
    typeof p.terminationReason !== "string"
  ) {
    return "terminationReason must be a string.";
  }
  return null;
}

export class OfficeState extends EventEmitter {
  private agents = new Map<string, InternalAgent>();
  private shiftLog: ShiftLogEntry[] = [];
  private projects = new Map<string, ProjectSummary>();
  private models: ModelOption[];
  private skills: SkillOrAgentInfo[];
  private managerSessions = new Map<string, ManagerSession>();
  private pendingSpawns: PendingSpawn[] = [];
  private afkEnabled = false;
  private afkIncidents: AfkIncident[] = [];
  private floorAllocator = new FloorAllocator();
  private costumeResolver: CostumeResolver;
  private breakRoomLingerMs: number;
  private serverPort: number;
  private demoModeActive = false;
  private demoProjectIds = new Set<string>();
  private demoSeq = 0;
  private reaperTimer: NodeJS.Timeout | null = null;

  constructor(opts: OfficeStateOptions) {
    super();
    this.costumeResolver = new CostumeResolver(opts.costumesPath);
    this.breakRoomLingerMs = opts.breakRoomLingerMs ?? 45_000;
    this.serverPort = opts.serverPort ?? 4789;
    this.models = opts.initialModels ?? [];
    this.skills = opts.initialSkills ?? [];
    for (const p of opts.initialProjects ?? []) {
      this.projects.set(normalizeWorkspacePath(p.path), p);
    }
  }

  private emitWs(msg: WsServerMessage): void {
    this.emit("ws", msg);
  }

  setServerPort(port: number): void {
    this.serverPort = port;
  }

  setModels(models: ModelOption[]): void {
    this.models = models;
    this.emitWs({ type: "config_update", payload: { models } });
  }

  setSkills(skills: SkillOrAgentInfo[]): void {
    this.skills = skills;
    this.emitWs({ type: "config_update", payload: { skills } });
  }

  addProject(
    projectPath: string,
    opts: { silent?: boolean; demo?: boolean } = {}
  ): ProjectSummary {
    const id = normalizeWorkspacePath(projectPath);
    const name = path.basename(projectPath.replace(/[\\/]+$/, "")) || projectPath;
    const existing = this.projects.get(id);
    const summary: ProjectSummary = { id, name, path: projectPath };
    const changed =
      !existing || existing.name !== name || existing.path !== projectPath;
    this.projects.set(id, changed ? summary : existing);
    if (opts.demo) this.demoProjectIds.add(id);
    if (changed && !opts.silent) {
      this.emitWs({
        type: "config_update",
        payload: { projects: Array.from(this.projects.values()) },
      });
    }
    return this.projects.get(id) ?? summary;
  }

  setAfkEnabled(enabled: boolean): void {
    this.afkEnabled = enabled;
    this.emitWs({ type: "config_update", payload: { afkEnabled: this.afkEnabled } });
  }

  registerManagerSession(session: ManagerSession): void {
    if (this.managerSessions.size >= MAX_MANAGER_SESSIONS && !this.managerSessions.has(session.conversationId)) {
      const oldest = this.managerSessions.keys().next().value;
      if (oldest !== undefined) this.managerSessions.delete(oldest);
    }
    this.managerSessions.set(session.conversationId, session);
    if (session.projectPath) {
      this.addProject(session.projectPath);
    }
  }

  getManagerSession(conversationId: string): ManagerSession | undefined {
    return this.managerSessions.get(conversationId);
  }

  rekeyManagerSession(
    oldId: string,
    newId: string
  ): ManagerSession | undefined {
    if (oldId === newId) return this.managerSessions.get(newId);
    const existing = this.managerSessions.get(oldId);
    this.reconcileAgentsAfterRekey(oldId, newId);
    if (!existing) return this.managerSessions.get(newId);
    this.managerSessions.delete(oldId);
    existing.conversationId = newId;
    this.managerSessions.set(newId, existing);
    this.emitWs({
      type: "manager_rekey",
      payload: { oldId, newId, session: existing },
    });
    return existing;
  }

  /**
   * agy may report its real conversationId after the hook agent was already
   * created. Promote that agent to Manager and drop any placeholder duplicate.
   */
  private reconcileAgentsAfterRekey(oldId: string, newId: string): void {
    const placeholder = this.agents.get(oldId);
    const real = this.agents.get(newId);

    if (real) {
      if (placeholder && placeholder !== real) {
        this.cancelExitTimer(placeholder);
        this.agents.delete(oldId);
        this.floorAllocator.releaseDesk(oldId);
        this.emitWs({ type: "agent_remove", payload: { id: oldId } });
      }
      this.promoteToManager(real);
      return;
    }

    if (placeholder) {
      this.agents.delete(oldId);
      placeholder.record.id = newId;
      placeholder.record.conversationId = newId;
      this.agents.set(newId, placeholder);
      this.floorAllocator.renameAgent(oldId, newId);
      this.emitWs({ type: "agent_remove", payload: { id: oldId } });
      this.promoteToManager(placeholder);
    }
  }

  /** Make sure a Manager agent is kind "manager" and sits in the Manager Office. */
  private promoteToManager(internal: InternalAgent): void {
    const record = internal.record;
    const inManagerOffice =
      record.kind === "manager" && record.desk.suiteId === "f1-manager";
    if (inManagerOffice) return;

    record.kind = "manager";
    record.role = "Office Manager";
    this.floorAllocator.releaseDesk(record.id);
    record.desk = this.floorAllocator.assignDesk(
      record.id,
      record.projectId,
      record.projectName,
      "manager"
    );
    record.avatar = this.costumeResolver.resolveCostume({
      conversationId: record.conversationId,
      role: "Office Manager",
      skillName: "office-manager",
      agentType: record.typeName,
    });
    this.emitWs({ type: "agent_upsert", payload: record });
    this.emitWs({
      type: "config_update",
      payload: { floors: this.floorAllocator.getFloors() },
    });
  }

  listManagerSessions(): ManagerSession[] {
    return Array.from(this.managerSessions.values());
  }

  private ensureProjectFromPaths(paths?: string[], cwd?: string): ProjectSummary {
    const raw = (paths && paths[0]) || cwd || process.cwd();
    const id = normalizeWorkspacePath(raw);
    const existing = this.projects.get(id);
    if (existing) return existing;
    return this.addProject(raw);
  }

  private ensureAgent(
    payload: HookPayload,
    now: number,
    matchedSpawn?: PendingSpawn
  ): InternalAgent {
    const existing = this.agents.get(payload.conversationId);
    if (existing) return existing;

    const project = this.ensureProjectFromPaths(payload.workspacePaths, payload.cwd);
    const isManager = this.managerSessions.has(payload.conversationId);
    const kind: AgentKind = isManager
      ? "manager"
      : matchedSpawn
      ? "subagent"
      : "standalone";

    const role = isManager
      ? "Office Manager"
      : matchedSpawn?.role || "Agent";

    // Resolve the costume before allocating a desk: a throw here must not leak
    // a phantom desk in the FloorAllocator.
    const avatar = this.costumeResolver.resolveCostume({
      conversationId: payload.conversationId,
      role,
      skillName: isManager ? "office-manager" : undefined,
      agentType: matchedSpawn?.typeName,
    });

    const desk = this.floorAllocator.assignDesk(
      payload.conversationId,
      project.id,
      project.name,
      kind
    );

    const record: AgentRecord = {
      id: payload.conversationId,
      conversationId: payload.conversationId,
      kind,
      parentId: matchedSpawn?.parentId,
      role: role === "Agent" ? avatar.nickname : role,
      typeName: matchedSpawn?.typeName,
      projectId: project.id,
      projectName: project.name,
      modelName: payload.modelName || matchedSpawn?.model || "auto",
      status: "entering",
      activityText: isManager ? "At the helm" : "Walking to desk",
      startedAt: now,
      updatedAt: now,
      invocationNum: 0,
      stepCount: 0,
      transcriptPath: payload.transcriptPath,
      desk,
      avatar,
      loopAlert: { severity: "none", repeatCount: 0 },
      toolHistory: [],
      stopRequested: false,
      pendingWhispers: 0,
    };

    const internal: InternalAgent = {
      record,
      loopState: createLoopDetectorState(),
      whisperQueue: [],
    };
    this.agents.set(record.id, internal);
    this.emitWs({ type: "agent_upsert", payload: record });
    this.emitWs({
      type: "config_update",
      payload: { floors: this.floorAllocator.getFloors() },
    });
    return internal;
  }

  /**
   * SessionStart may resolve its parent (Desktop query) after a PreToolUse
   * already created the agent. Patch the richer metadata onto the live agent.
   */
  private applyLateSpawnMetadata(
    internal: InternalAgent,
    matched: PendingSpawn
  ): void {
    const r = internal.record;
    let changed = false;
    if (!r.parentId) {
      r.parentId = matched.parentId;
      changed = true;
    }
    if (r.kind === "standalone") {
      r.kind = "subagent";
      changed = true;
    }
    const roleIsPlaceholder = r.role === "Agent" || r.role === r.avatar.nickname;
    if (matched.role && roleIsPlaceholder) {
      r.role = matched.role;
      changed = true;
    }
    if (matched.typeName && !r.typeName) {
      r.typeName = matched.typeName;
      changed = true;
    }
    if (changed) {
      r.avatar = this.costumeResolver.resolveCostume({
        conversationId: r.conversationId,
        role: r.role,
        agentType: r.typeName,
      });
      this.emitWs({ type: "agent_upsert", payload: r });
    }
  }

  /** Cancel any pending Break Room exit timer so a stale timer can never fire. */
  private cancelExitTimer(internal: InternalAgent): void {
    if (internal.exitTimer) {
      clearTimeout(internal.exitTimer);
      internal.exitTimer = undefined;
    }
  }

  /** Cap the AFK incident feed so it cannot grow without bound. */
  private trimAfkIncidents(): void {
    if (this.afkIncidents.length > MAX_AFK_INCIDENTS) {
      this.afkIncidents.length = MAX_AFK_INCIDENTS;
    }
  }

  /** Start the idle-agent reaper. Safe to call more than once. */
  startReaper(intervalMs = 60_000, idleMs = DEFAULT_REAPER_IDLE_MS): void {
    this.stopReaper();
    this.reaperTimer = setInterval(() => {
      this.reapStaleAgents(Date.now(), idleMs);
    }, intervalMs);
    this.reaperTimer.unref?.();
  }

  stopReaper(): void {
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
  }

  /**
   * Remove non-demo agents that have sent no hook events for `idleMs`
   * (crashed external sessions that never send a Stop hook).
   */
  reapStaleAgents(now: number, idleMs = DEFAULT_REAPER_IDLE_MS): number {
    let removed = 0;
    for (const [id, internal] of Array.from(this.agents.entries())) {
      if (internal.record.kind === "demo") continue;
      if (now - internal.record.updatedAt <= idleMs) continue;
      this.cancelExitTimer(internal);
      this.agents.delete(id);
      this.floorAllocator.releaseDesk(id);
      this.emitWs({ type: "agent_remove", payload: { id } });
      removed += 1;
    }
    if (removed > 0) {
      this.emitWs({
        type: "config_update",
        payload: { floors: this.floorAllocator.getFloors() },
      });
    }
    return removed;
  }

  /** Release every timer and listener. Called when the HTTP server stops. */
  dispose(): void {
    this.stopReaper();
    for (const internal of this.agents.values()) {
      this.cancelExitTimer(internal);
    }
    this.removeAllListeners("ws");
  }

  async handleHook(payload: HookPayload): Promise<HookResponse> {
    const invalidReason = validateHookPayload(payload);
    if (invalidReason) {
      throw new HookPayloadError(invalidReason);
    }
    const now = Date.now();
    const id = payload.conversationId;

    if (payload.hookEventName === "SessionStart") {
      // A new session for an existing agent cancels a pending Break Room exit
      // and clears any old stop request (this is a fresh shift).
      const existing = this.agents.get(id);
      if (existing) {
        this.cancelExitTimer(existing);
        existing.record.stopRequested = false;
      }
      let matched = matchPendingSpawn(
        this.pendingSpawns,
        payload.workspacePaths ?? (payload.cwd ? [payload.cwd] : []),
        now
      );
      if (!matched) {
        const parentId = await queryDesktopParentConversation(id);
        if (parentId) {
          matched = {
            parentId,
            role: "Subagent",
            workspacePaths: payload.workspacePaths ?? [],
            timestamp: now,
          };
        }
      }
      const internal = this.ensureAgent(payload, now, matched);
      if (matched) {
        this.applyLateSpawnMetadata(internal, matched);
      }
      return {};
    }

    const internal = this.agents.get(id) ?? this.ensureAgent(payload, now);
    const agent = internal.record;
    agent.updatedAt = now;

    // Any non-Stop hook means the agent is active again. Cancel a pending
    // Break Room exit so an orphaned timer cannot hijack or delete it mid-turn.
    if (payload.hookEventName !== "Stop") {
      this.cancelExitTimer(internal);
      if (PARKED_STATUSES.has(agent.status)) {
        agent.stopRequested = false;
      }
    }

    if (payload.modelName) agent.modelName = payload.modelName;
    if (payload.transcriptPath) agent.transcriptPath = payload.transcriptPath;
    if (typeof payload.stepIdx === "number") {
      agent.stepCount = Math.max(agent.stepCount, payload.stepIdx);
    }

    switch (payload.hookEventName) {
      case "PreToolUse": {
        if (agent.stopRequested) {
          agent.status = "stopped";
          agent.activityText = "Stopped by user";
          this.emitWs({ type: "agent_upsert", payload: agent });
          return {
            decision: "deny",
            reason: "Stopped by user from Pixel Office.",
          };
        }

        const tool = payload.toolCall;
        if (tool) {
          if (tool.name === "invoke_subagent") {
            const args = tool.args ?? {};
            const role = typeof args.Role === "string" ? args.Role : "Subagent";
            const typeName =
              typeof args.TypeName === "string" ? args.TypeName : undefined;
            const model = typeof args.Model === "string" ? args.Model : undefined;
            this.pendingSpawns.push({
              parentId: id,
              role,
              typeName,
              model,
              workspacePaths:
                payload.workspacePaths ?? (payload.cwd ? [payload.cwd] : []),
              timestamp: now,
            });
            this.emitWs({
              type: "dispatch_fx",
              payload: {
                managerId: id,
                role,
                floorIndex: agent.desk.floorIndex,
                x: agent.desk.tileX,
                y: agent.desk.tileY,
              },
            });
          }

          const alert = recordToolStart(
            internal.loopState,
            tool.id,
            tool.name,
            tool.args,
            now,
            payload.stepIdx
          );
          agent.toolHistory = [...internal.loopState.window];
          agent.loopAlert = alert;
          agent.status =
            alert.severity === "red"
              ? "loop_red"
              : alert.severity === "amber"
              ? "loop_amber"
              : "working";

          const recentFile =
            typeof tool.args?.Path === "string" ? tool.args.Path : undefined;
          agent.avatar = this.costumeResolver.resolveCostume({
            conversationId: agent.conversationId,
            role: agent.role,
            skillName: agent.skillName,
            agentType: agent.typeName,
            currentTool: tool.name,
            recentFilePath: recentFile,
          });
          agent.activityText = `${this.costumeResolver.getToolVerb(tool.name)} ${
            internal.loopState.window[internal.loopState.window.length - 1]
              ?.argsSummary || tool.name
          }`.trim();
        }
        this.emitWs({ type: "agent_upsert", payload: agent });
        return {};
      }

      case "PostToolUse": {
        const tool = payload.toolCall;
        if (tool) {
          const alert = recordToolResult(
            internal.loopState,
            tool.id,
            payload.error,
            now,
            { name: tool.name, args: tool.args }
          );
          agent.toolHistory = [...internal.loopState.window];
          agent.loopAlert = alert;
          if (payload.error) {
            agent.lastError = payload.error;
          }
          // A delayed in-flight PostToolUse must never un-stop a hard-stopped agent.
          if (agent.stopRequested) {
            agent.status = "stopped";
            agent.activityText = "Stopped by user";
          } else {
            agent.status =
              alert.severity === "red"
                ? "loop_red"
                : alert.severity === "amber"
                ? "loop_amber"
                : "working";
          }

          if (tool.name === "invoke_subagent" && payload.transcriptPath) {
            const childIds = findChildConversationInTranscript(
              payload.transcriptPath
            );
            for (const childId of childIds) {
              const child = this.agents.get(childId);
              if (child && !child.record.parentId) {
                child.record.parentId = id;
                child.record.kind = "subagent";
                this.emitWs({ type: "agent_upsert", payload: child.record });
              }
            }
          }

          const afkDecision =
            payload.error && !agent.stopRequested
              ? evaluateAfkAction(internal.loopState, this.afkEnabled)
              : ({ action: "none" } as const);
          if (afkDecision.action === "auto_whisper") {
            internal.whisperQueue.push(`[AFK Watchdog]: ${afkDecision.text}`);
            agent.pendingWhispers = internal.whisperQueue.length;
            const incident: AfkIncident = {
              id: crypto.randomUUID(),
              agentId: agent.id,
              agentLabel: agent.role,
              projectName: agent.projectName,
              action: "auto_whisper",
              reason: afkDecision.text,
              timestamp: now,
            };
            this.afkIncidents.unshift(incident);
            this.trimAfkIncidents();
            this.emitWs({ type: "afk_incident", payload: incident });
          } else if (afkDecision.action === "emergency_stop") {
            agent.stopRequested = true;
            const incident: AfkIncident = {
              id: crypto.randomUUID(),
              agentId: agent.id,
              agentLabel: agent.role,
              projectName: agent.projectName,
              action: "emergency_stop",
              reason: afkDecision.reason,
              timestamp: now,
            };
            this.afkIncidents.unshift(incident);
            this.trimAfkIncidents();
            this.emitWs({ type: "afk_incident", payload: incident });
          }
        }
        this.emitWs({ type: "agent_upsert", payload: agent });
        return {};
      }

      case "PreInvocation": {
        if (agent.stopRequested) {
          agent.status = "stopped";
          agent.activityText = "Stopped by user";
          this.emitWs({ type: "agent_upsert", payload: agent });
          return {
            terminationBehavior: "terminate",
            injectSteps: [
              {
                errorMessage: {
                  userMessage: "Stopped by user from Pixel Office.",
                },
              },
            ],
          };
        }

        const invNum = payload.invocationNum ?? agent.invocationNum + 1;
        agent.invocationNum = invNum;
        const alert = recordTurnInvocation(internal.loopState, invNum, now);
        agent.loopAlert = alert;
        agent.status =
          alert.severity === "red"
            ? "loop_red"
            : alert.severity === "amber"
            ? "loop_amber"
            : "thinking";
        agent.activityText = "Thinking...";

        if (internal.whisperQueue.length > 0) {
          const messages = internal.whisperQueue.splice(0);
          agent.pendingWhispers = 0;
          this.emitWs({ type: "agent_upsert", payload: agent });
          return {
            injectSteps: messages.map((msg) => ({
              systemMessage: { systemMessage: msg },
            })),
          };
        }

        this.emitWs({ type: "agent_upsert", payload: agent });
        return {};
      }

      case "PostInvocation": {
        if (agent.stopRequested) {
          agent.status = "stopped";
          agent.activityText = "Stopped by user";
          this.emitWs({ type: "agent_upsert", payload: agent });
          return {
            terminationBehavior: "terminate",
            injectSteps: [
              {
                errorMessage: {
                  userMessage: "Stopped by user from Pixel Office.",
                },
              },
            ],
          };
        }
        return {};
      }

      case "Stop": {
        const term = payload.terminationReason ?? "NO_TOOL_CALL";
        // Duplicate Stop while an exit sequence is already running is a no-op:
        // it must never walk a break-room agent back to its desk.
        if (internal.exitTimer && PARKED_STATUSES.has(agent.status)) {
          return {};
        }
        const isStopped =
          agent.stopRequested ||
          term === "USER_CANCELED" ||
          term === "TERMINAL_CUSTOM_HOOK";
        const isError = term === "ERROR" || Boolean(payload.error);

        const finalStatus: ShiftLogEntry["finalStatus"] = isStopped
          ? "stopped"
          : isError
          ? "errored"
          : "completed";

        agent.status =
          finalStatus === "completed"
            ? "celebrating"
            : finalStatus === "stopped"
            ? "stopped"
            : "errored";
        agent.activityText =
          finalStatus === "completed"
            ? "Task complete! Heading to Break Room"
            : finalStatus === "stopped"
            ? "Shift stopped"
            : "Ended with error";
        this.emitWs({ type: "agent_upsert", payload: agent });

        if (finalStatus === "completed") {
          this.scheduleBreakRoomExit(internal, finalStatus);
        } else {
          // Stopped / errored shifts leave without sipping coffee.
          this.scheduleWalkOut(internal, finalStatus);
        }
        return {};
      }

      default:
        return {};
    }
  }

  /**
   * Stopped / errored agents keep their label for a beat, then walk out
   * through the "leaving" phase instead of idling in the Break Room.
   */
  private scheduleWalkOut(
    internal: InternalAgent,
    finalStatus: ShiftLogEntry["finalStatus"]
  ): void {
    this.cancelExitTimer(internal);
    const holdMs = Math.min(1200, Math.floor(this.breakRoomLingerMs / 3));
    const walkMs = Math.min(1500, this.breakRoomLingerMs);

    internal.exitTimer = setTimeout(() => {
      internal.exitTimer = undefined;
      if (this.agents.get(internal.record.id) !== internal) return;
      const parkedStatus = internal.record.status;
      if (parkedStatus !== "stopped" && parkedStatus !== "errored") return;

      internal.record.status = "leaving";
      internal.record.activityText = "Heading out";
      this.emitWs({ type: "agent_upsert", payload: internal.record });

      internal.exitTimer = setTimeout(() => {
        internal.exitTimer = undefined;
        if (this.agents.get(internal.record.id) !== internal) return;
        if (internal.record.status !== "leaving") return;
        this.finalizeAgentShift(internal.record.id, finalStatus);
      }, walkMs);
    }, holdMs);
  }

  private scheduleBreakRoomExit(
    internal: InternalAgent,
    finalStatus: ShiftLogEntry["finalStatus"]
  ): void {
    if (internal.exitTimer) clearTimeout(internal.exitTimer);
    const celebrateDelay = Math.min(1200, Math.floor(this.breakRoomLingerMs / 3));

    internal.exitTimer = setTimeout(() => {
      internal.exitTimer = undefined;
      if (this.agents.get(internal.record.id) !== internal) return;
      // Only park celebrating agents; a resumed agent must keep working.
      if (internal.record.status !== "celebrating") return;
      internal.record.status = "break_room";
      internal.record.activityText = "Sipping coffee in Break Room";
      this.emitWs({ type: "agent_upsert", payload: internal.record });

      internal.exitTimer = setTimeout(() => {
        internal.exitTimer = undefined;
        if (this.agents.get(internal.record.id) !== internal) return;
        if (internal.record.status !== "break_room") return;
        this.finalizeAgentShift(internal.record.id, finalStatus);
      }, this.breakRoomLingerMs);
    }, celebrateDelay);
  }

  private finalizeAgentShift(
    agentId: string,
    finalStatus: ShiftLogEntry["finalStatus"]
  ): void {
    const internal = this.agents.get(agentId);
    if (!internal) return;
    const r = internal.record;

    this.shiftLog.unshift({
      id: r.id,
      conversationId: r.conversationId,
      role: r.role,
      nickname: r.avatar.nickname,
      projectName: r.projectName,
      modelName: r.modelName,
      finalStatus,
      startedAt: r.startedAt,
      finishedAt: Date.now(),
      stepCount: r.stepCount,
      transcriptPath: r.transcriptPath,
    });
    if (this.shiftLog.length > 50) this.shiftLog.pop();

    this.agents.delete(agentId);
    this.floorAllocator.releaseDesk(agentId);

    this.emitWs({ type: "agent_remove", payload: { id: agentId } });
    this.emitWs({
      type: "config_update",
      payload: {
        floors: this.floorAllocator.getFloors(),
        shiftLog: this.shiftLog,
      },
    });
  }

  queueWhisper(agentId: string, text: string): boolean {
    const internal = this.agents.get(agentId);
    if (!internal || !text.trim()) return false;
    if (internal.whisperQueue.length >= MAX_WHISPER_QUEUE) {
      internal.whisperQueue.shift();
    }
    internal.whisperQueue.push(`[Whisper from User]: ${text.trim()}`);
    internal.record.pendingWhispers = internal.whisperQueue.length;
    this.emitWs({ type: "agent_upsert", payload: internal.record });
    this.emitWs({
      type: "whisper_fx",
      payload: {
        fromFloor: 0,
        fromX: MANAGER_DESK_POINT.x,
        fromY: MANAGER_DESK_POINT.y,
        toAgentId: agentId,
        toFloor: internal.record.desk.floorIndex,
        toX: internal.record.desk.tileX,
        toY: internal.record.desk.tileY,
        text: text.trim(),
      },
    });
    return true;
  }

  queueAskMeNext(agentId: string): boolean {
    return this.queueWhisper(
      agentId,
      "Please pause calling tools right now, summarize what is stuck or unclear, and ask the user how to proceed."
    );
  }

  requestHardStop(agentId: string): boolean {
    const internal = this.agents.get(agentId);
    if (!internal) return false;
    internal.record.stopRequested = true;
    internal.record.activityText = "Stop requested...";
    this.emitWs({ type: "agent_upsert", payload: internal.record });
    return true;
  }

  spawnDemoAgents(count: number): void {
    this.demoModeActive = true;
    const demoProjects = ["Deadhook", "Protocol_Zero", "Sellhealth 2", "Model"];
    const demoRoles = [
      { role: "Frontend Stylist", skill: "frontend-design" },
      { role: "Database Debugger", skill: "systematic-debugging" },
      { role: "Test Runner", skill: "test-driven-development" },
      { role: "Codebase Researcher", skill: "research" },
      { role: "Quantum Shader Wizard", skill: "quantum-shader-wizard" },
      { role: "Backend Engineer", skill: "postgresql-table-design" },
    ];
    const now = Date.now();
    const hasManager = Array.from(this.agents.values()).some(
      (a) => a.record.kind === "manager"
    );

    for (let i = 0; i < count; i++) {
      // Monotonic suffix: same-millisecond calls can never collide.
      const id = `demo-${now}-${this.demoSeq++}`;
      const projName = demoProjects[i % demoProjects.length];
      const projPath = `C:\\Users\\A2\\Documents\\python projects\\${projName}`;
      // Batch mode: one snapshot at the end instead of 50 config_update frames.
      const proj = this.addProject(projPath, { silent: true, demo: true });
      const spec = demoRoles[i % demoRoles.length];
      const kind: AgentKind = i === 0 && !hasManager ? "manager" : "demo";
      const desk = this.floorAllocator.assignDesk(id, proj.id, proj.name, kind);
      const avatar = this.costumeResolver.resolveCostume({
        conversationId: id,
        role: kind === "manager" ? "Office Manager" : spec.role,
        skillName: kind === "manager" ? "office-manager" : spec.skill,
        currentTool: i % 2 === 0 ? "edit_file" : "run_command",
      });

      const record: AgentRecord = {
        id,
        conversationId: id,
        kind,
        role: kind === "manager" ? "Office Manager" : spec.role,
        skillName: spec.skill,
        projectId: proj.id,
        projectName: proj.name,
        modelName: i % 3 === 0 ? "gemini-4-neon-high" : "claude-sonnet-5-5-medium",
        status: i === 2 ? "thinking" : "working",
        activityText: i === 2 ? "Planning refactor..." : `Working on ${proj.name}`,
        startedAt: now - i * 4000,
        updatedAt: now,
        invocationNum: (i % 8) + 1,
        stepCount: (i % 15) + 2,
        desk,
        avatar,
        loopAlert: { severity: "none", repeatCount: 0 },
        toolHistory: [],
        stopRequested: false,
        pendingWhispers: 0,
      };
      this.agents.set(id, {
        record,
        loopState: createLoopDetectorState(),
        whisperQueue: [],
      });
    }

    this.emitWs({ type: "snapshot", payload: this.getSnapshot() });
  }

  triggerDemoLoop(): boolean {
    const target = Array.from(this.agents.values()).find(
      (a) => a.record.kind !== "manager" && a.record.loopAlert.severity !== "red"
    );
    if (!target) return false;
    const now = Date.now();
    for (let i = 0; i < 3; i++) {
      const callId = `demo-loop-${now}-${i}`;
      recordToolStart(
        target.loopState,
        callId,
        "run_command",
        { CommandLine: "npm test" },
        now + i * 10
      );
      recordToolResult(target.loopState, callId, "AssertionError: flaky port", now + i * 10 + 5);
    }
    target.record.toolHistory = [...target.loopState.window];
    target.record.loopAlert = target.loopState.alert;
    target.record.status = "loop_red";
    target.record.activityText = "Looping on npm test!";
    this.emitWs({ type: "agent_upsert", payload: target.record });
    return true;
  }

  finishOneDemoAgent(): boolean {
    const target = Array.from(this.agents.values()).find(
      (a) => a.record.kind === "demo"
    );
    if (!target) return false;
    target.record.status = "celebrating";
    target.record.activityText = "Task complete! Heading to Break Room";
    this.emitWs({ type: "agent_upsert", payload: target.record });
    this.scheduleBreakRoomExit(target, "completed");
    return true;
  }

  clearDemoAgents(): void {
    for (const [id, internal] of Array.from(this.agents.entries())) {
      if (internal.record.kind === "demo" || id.startsWith("demo-")) {
        this.cancelExitTimer(internal);
        this.agents.delete(id);
        this.floorAllocator.releaseDesk(id);
      }
    }
    // Remove projects that only existed for the demo spawn.
    for (const id of this.demoProjectIds) {
      this.projects.delete(id);
    }
    this.demoProjectIds.clear();
    this.demoModeActive = false;
    this.emitWs({ type: "snapshot", payload: this.getSnapshot() });
  }

  getSnapshot(): OfficeSnapshot {
    return {
      agents: Array.from(this.agents.values()).map((a) => a.record),
      floors: this.floorAllocator.getFloors(),
      shiftLog: this.shiftLog,
      projects: Array.from(this.projects.values()),
      models: this.models,
      skills: this.skills,
      managerSessions: this.listManagerSessions(),
      afkEnabled: this.afkEnabled,
      afkIncidents: this.afkIncidents,
      serverPort: this.serverPort,
      demoModeActive: this.demoModeActive,
    };
  }
}
