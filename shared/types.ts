export type HookEventName =
  | "SessionStart"
  | "PreToolUse"
  | "PostToolUse"
  | "PreInvocation"
  | "PostInvocation"
  | "Stop";

export interface HookToolCall {
  id: string;
  name: string;
  args?: Record<string, unknown>;
}

export interface HookPayload {
  conversationId: string;
  workspacePaths?: string[];
  transcriptPath?: string;
  artifactDirectoryPath?: string;
  modelName?: string;
  lastUserInput?: string;
  hookEventName: HookEventName;
  cwd?: string;
  toolCall?: HookToolCall;
  stepIdx?: number;
  error?: string;
  invocationNum?: number;
  initialNumSteps?: number;
  executionNum?: number;
  terminationReason?: string;
  fullyIdle?: boolean;
  continuationActive?: boolean;
}

export interface HookInjectedStep {
  systemMessage?: {
    systemMessage: string;
    metadata?: Record<string, unknown>;
  };
  userMessage?: string;
  errorMessage?: {
    userMessage: string;
  };
}

export interface HookResponse {
  decision?: "allow" | "deny" | "ask" | "force_ask" | "continue";
  reason?: string;
  injectSteps?: HookInjectedStep[];
  terminationBehavior?: "" | "terminate" | "force_continue";
}

export type AgentKind = "manager" | "subagent" | "standalone" | "demo";

export type AgentStatus =
  | "entering"
  | "working"
  | "thinking"
  | "loop_amber"
  | "loop_red"
  | "celebrating"
  | "break_room"
  | "leaving"
  | "stopped"
  | "errored";

export interface ToolCallRecord {
  id: string;
  name: string;
  argsSummary: string;
  rawArgsPreview: string;
  signature: string;
  /** Tool + target stem derived from the full raw args (never truncated). */
  targetStem?: string;
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  error?: string;
  isLoopRepeat?: boolean;
  stepIdx?: number;
}

export type LoopPattern =
  | "exact_repeat"
  | "ping_pong"
  | "error_streak"
  | "long_shift";

export interface LoopAlertState {
  severity: "none" | "amber" | "red";
  reason?: string;
  pattern?: LoopPattern;
  repeatCount: number;
  triggeredAt?: number;
}

export type DeskOrnament =
  | "rubber_duck"
  | "tiny_cactus"
  | "coffee_tower"
  | "pixel_cat"
  | "lava_lamp"
  | "sticky_notes";

export interface AvatarAppearance {
  seed: number;
  skinTone: string;
  hairStyle: number;
  hairColor: string;
  eyeStyle: number;
  shirtColor: string;
  deskOrnament: DeskOrnament;
  nickname: string;
  hat: string;
  outfit: string;
  prop: string;
  badgeColor: string;
  roleLabel: string;
  isFallbackSkillBadge?: boolean;
}

export interface DeskAssignment {
  floorIndex: number;
  suiteId: string;
  suiteName: string;
  deskIndex: number;
  tileX: number;
  tileY: number;
}

export interface AgentRecord {
  id: string;
  conversationId: string;
  kind: AgentKind;
  parentId?: string;
  role: string;
  typeName?: string;
  skillName?: string;
  projectId: string;
  projectName: string;
  modelName: string;
  status: AgentStatus;
  activityText: string;
  startedAt: number;
  updatedAt: number;
  invocationNum: number;
  stepCount: number;
  transcriptPath?: string;
  desk: DeskAssignment;
  avatar: AvatarAppearance;
  loopAlert: LoopAlertState;
  toolHistory: ToolCallRecord[];
  stopRequested: boolean;
  pendingWhispers: number;
  lastError?: string;
}

export interface ShiftLogEntry {
  id: string;
  conversationId: string;
  role: string;
  nickname: string;
  projectName: string;
  modelName: string;
  finalStatus: "completed" | "stopped" | "errored";
  startedAt: number;
  finishedAt: number;
  stepCount: number;
  transcriptPath?: string;
  summary?: string;
}

export interface ProjectSuiteState {
  suiteId: string;
  floorIndex: number;
  projectId: string;
  projectName: string;
  capacity: number;
  occupiedCount: number;
  isManagerOffice?: boolean;
}

export interface FloorState {
  floorIndex: number;
  label: string;
  suites: ProjectSuiteState[];
  capacity: number;
  occupiedCount: number;
}

export interface ModelOption {
  id: string;
  label: string;
  family: string;
  tier: string;
}

export interface SkillOrAgentInfo {
  name: string;
  description: string;
  kind: "skill" | "agent";
  source: string;
}

export interface ManagerMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  timestamp: number;
  model?: string;
  effort?: string;
  spawnedSubagents?: string[];
  streaming?: boolean;
}

export type PermissionMode = "plan" | "accept-edits" | "auto";

export interface SlashUiAction {
  type: "clear_thread" | "set_model" | "set_effort" | "set_mode" | "resume_thread";
  value?: string;
  title?: string;
}

export interface SlashCommandCatalogItem {
  command: string;
  description: string;
  category: "cli" | "skill" | "agent";
}

export interface ManagerSession {
  conversationId: string;
  projectPath: string;
  projectName: string;
  title: string;
  model: string;
  effort: string;
  mode: PermissionMode;
  running: boolean;
  messages: ManagerMessage[];
}

export interface AfkIncident {
  id: string;
  agentId: string;
  agentLabel: string;
  projectName: string;
  action: "auto_whisper" | "emergency_stop";
  reason: string;
  timestamp: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  path: string;
}

export interface OfficeSnapshot {
  agents: AgentRecord[];
  floors: FloorState[];
  shiftLog: ShiftLogEntry[];
  projects: ProjectSummary[];
  models: ModelOption[];
  skills: SkillOrAgentInfo[];
  managerSessions: ManagerSession[];
  afkEnabled: boolean;
  afkIncidents: AfkIncident[];
  serverPort: number;
  demoModeActive: boolean;
}

export type WsServerMessage =
  | { type: "snapshot"; payload: OfficeSnapshot }
  | { type: "agent_upsert"; payload: AgentRecord }
  | { type: "agent_remove"; payload: { id: string } }
  | {
      type: "whisper_fx";
      payload: {
        fromFloor: number;
        fromX: number;
        fromY: number;
        toAgentId: string;
        toFloor: number;
        toX: number;
        toY: number;
        text: string;
      };
    }
  | {
      type: "dispatch_fx";
      payload: {
        managerId: string;
        role: string;
        floorIndex: number;
        x: number;
        y: number;
      };
    }
  | {
      type: "manager_chunk";
      payload: {
        conversationId: string;
        messageId: string;
        delta: string;
      };
    }
  | {
      type: "manager_done";
      payload: {
        conversationId: string;
        messageId: string;
        session: ManagerSession;
      };
    }
  | { type: "afk_incident"; payload: AfkIncident }
  | {
      type: "manager_rekey";
      payload: { oldId: string; newId: string; session: ManagerSession };
    }
  | {
      type: "config_update";
      payload: {
        afkEnabled?: boolean;
        projects?: ProjectSummary[];
        models?: ModelOption[];
        skills?: SkillOrAgentInfo[];
        floors?: FloorState[];
        shiftLog?: ShiftLogEntry[];
        demoModeActive?: boolean;
      };
    };
