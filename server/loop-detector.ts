import crypto from "node:crypto";
import type { LoopAlertState, ToolCallRecord } from "../shared/types.js";

export interface LoopDetectorState {
  window: ToolCallRecord[];
  alert: LoopAlertState;
  sameSignatureErrorStreak: number;
  lastErrorSignature?: string;
  nudgedSignatures: Set<string>;
  /** True after an AFK emergency stop was issued for the current streak. */
  emergencyStopped: boolean;
}

export type AfkDecision =
  | { action: "none" }
  | { action: "auto_whisper"; signature: string; text: string }
  | { action: "emergency_stop"; reason: string };

const WINDOW_LIMIT = 20;
const MAX_NUDGED_SIGNATURES = 50;

export function createLoopDetectorState(): LoopDetectorState {
  return {
    window: [],
    alert: { severity: "none", repeatCount: 0 },
    sameSignatureErrorStreak: 0,
    nudgedSignatures: new Set(),
    emergencyStopped: false,
  };
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

/**
 * Compact, collision-resistant signature: tool name plus a short SHA-256 hash
 * of the canonical args. Keeps WS payloads small even for huge file writes.
 */
export function buildToolSignature(
  toolName: string,
  args?: Record<string, unknown>
): string {
  const canonical = stableStringify(args ?? {});
  const digest = crypto
    .createHash("sha256")
    .update(canonical)
    .digest("hex")
    .slice(0, 16);
  return `${toolName}:${digest}`;
}

export function extractTargetStem(
  toolName: string,
  args?: Record<string, unknown>
): string {
  if (!args) return toolName;
  const cmd = args.CommandLine ?? args.commandLine ?? args.command;
  if (typeof cmd === "string" && cmd.trim()) {
    const firstToken = cmd.trim().split(/\s+/)[0] ?? "";
    return `${toolName}:${firstToken}`;
  }
  const pathVal = args.Path ?? args.path ?? args.TargetFile ?? args.file;
  if (typeof pathVal === "string" && pathVal.trim()) {
    return `${toolName}:${pathVal.trim()}`;
  }
  return toolName;
}

export function summarizeArgs(args?: Record<string, unknown>): string {
  if (!args) return "";
  const candidate =
    args.CommandLine ??
    args.Path ??
    args.Role ??
    args.query ??
    args.Url ??
    args.url;
  if (typeof candidate === "string") {
    return candidate.length > 80 ? `${candidate.slice(0, 77)}...` : candidate;
  }
  const raw = stableStringify(args);
  return raw.length > 80 ? `${raw.slice(0, 77)}...` : raw;
}

function evaluateWindow(state: LoopDetectorState, now: number): LoopAlertState {
  // Ping-pong oscillation: A -> B -> A -> B -> A with at least one error
  if (state.window.length >= 5) {
    const tail5 = state.window.slice(-5);
    const [c0, c1, c2, c3, c4] = tail5;
    const hasError = tail5.some((c) => Boolean(c.error));
    if (
      hasError &&
      c0.signature !== c1.signature &&
      c0.signature === c2.signature &&
      c2.signature === c4.signature &&
      c1.signature === c3.signature
    ) {
      for (const call of tail5) {
        call.isLoopRepeat = true;
      }
      state.alert = {
        severity: "red",
        pattern: "ping_pong",
        repeatCount: 3,
        reason: `Ping-pong oscillation between ${c0.name} and ${c1.name} with errors.`,
        triggeredAt: state.alert.triggeredAt ?? now,
      };
      return state.alert;
    }
  }

  const recent6 = state.window.slice(-6);
  const counts = new Map<string, number>();
  for (const call of recent6) {
    counts.set(call.signature, (counts.get(call.signature) ?? 0) + 1);
  }

  let maxRepeat = 0;
  let maxSig = "";
  for (const [sig, count] of counts.entries()) {
    if (count > maxRepeat) {
      maxRepeat = count;
      maxSig = sig;
    }
  }

  if (maxRepeat >= 3) {
    const toolName = maxSig.split(":")[0] ?? "tool";
    for (const call of recent6) {
      if (call.signature === maxSig) call.isLoopRepeat = true;
    }
    state.alert = {
      severity: "red",
      pattern: "exact_repeat",
      repeatCount: maxRepeat,
      reason: `Exact repeat: ${toolName} called ${maxRepeat} times with identical args in last 6 calls.`,
      triggeredAt: state.alert.triggeredAt ?? now,
    };
    return state.alert;
  }

  // Failure streak: >= 4 consecutive COMPLETED errors targeting the same stem.
  // In-flight calls (no finishedAt) must not clear an active red alert.
  const completed = state.window.filter((c) => c.finishedAt !== undefined);
  if (completed.length >= 4) {
    const tail4 = completed.slice(-4);
    const stems = new Set<string>();
    let allErrored = true;
    for (const c of tail4) {
      if (!c.error) {
        allErrored = false;
        break;
      }
      const parsedArgs = c.rawArgsPreview
        ? safeParseObject(c.rawArgsPreview)
        : undefined;
      stems.add(c.targetStem ?? extractTargetStem(c.name, parsedArgs));
    }
    if (allErrored && stems.size === 1) {
      state.alert = {
        severity: "red",
        pattern: "error_streak",
        repeatCount: 4,
        reason: `4 consecutive failing calls targeting ${Array.from(stems)[0]}.`,
        triggeredAt: state.alert.triggeredAt ?? now,
      };
      return state.alert;
    }
  }

  // Amber: 2 consecutive identical calls
  if (state.window.length >= 2) {
    const prev = state.window[state.window.length - 2];
    const curr = state.window[state.window.length - 1];
    if (prev.signature === curr.signature) {
      state.alert = {
        severity: "amber",
        pattern: "exact_repeat",
        repeatCount: 2,
        reason: `Repeated ${curr.name} twice in a row.`,
        triggeredAt: state.alert.triggeredAt ?? now,
      };
      return state.alert;
    }
  }

  state.alert = { severity: "none", repeatCount: 0 };
  return state.alert;
}

function safeParseObject(json: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(json);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore
  }
  return undefined;
}

function previewArgs(args?: Record<string, unknown>): string {
  const rawPreview = JSON.stringify(args ?? {});
  return rawPreview.length > 500 ? `${rawPreview.slice(0, 497)}...` : rawPreview;
}

function buildCallRecord(
  id: string,
  name: string,
  args: Record<string, unknown> | undefined,
  now: number,
  stepIdx?: number
): ToolCallRecord {
  return {
    id,
    name,
    argsSummary: summarizeArgs(args),
    rawArgsPreview: previewArgs(args),
    signature: buildToolSignature(name, args),
    // Stem is computed from the FULL args, so >500-char previews cannot
    // collapse distinct files/commands into one false-positive alert.
    targetStem: extractTargetStem(name, args),
    startedAt: now,
    stepIdx,
  };
}

export function recordToolStart(
  state: LoopDetectorState,
  id: string,
  name: string,
  args: Record<string, unknown> | undefined,
  now: number,
  stepIdx?: number
): LoopAlertState {
  const record = buildCallRecord(id, name, args, now, stepIdx);
  state.window.push(record);
  if (state.window.length > WINDOW_LIMIT) {
    state.window.shift();
  }
  return evaluateWindow(state, now);
}

export function recordToolResult(
  state: LoopDetectorState,
  id: string,
  error: string | undefined,
  now: number,
  tool?: { name: string; args?: Record<string, unknown> }
): LoopAlertState {
  let target = [...state.window].reverse().find((c) => c.id === id);
  if (!target && tool) {
    // Orphan PostToolUse without a PreToolUse: synthesize the call record so
    // the result still lands in tool history and loop detection.
    target = buildCallRecord(id, tool.name, tool.args, now);
    state.window.push(target);
    if (state.window.length > WINDOW_LIMIT) {
      state.window.shift();
    }
  }
  if (target) {
    target.finishedAt = now;
    target.durationMs = Math.max(0, now - target.startedAt);
    if (error) {
      target.error = error;
      if (state.lastErrorSignature === target.signature) {
        state.sameSignatureErrorStreak += 1;
      } else {
        state.lastErrorSignature = target.signature;
        state.sameSignatureErrorStreak = 1;
      }
    } else {
      state.sameSignatureErrorStreak = 0;
      state.lastErrorSignature = undefined;
      state.emergencyStopped = false;
    }
  }
  return evaluateWindow(state, now);
}

export function recordTurnInvocation(
  state: LoopDetectorState,
  invocationNum: number,
  now: number
): LoopAlertState {
  if (state.alert.severity === "red") {
    return state.alert;
  }
  if (invocationNum >= 25) {
    state.alert = {
      severity: "amber",
      pattern: "long_shift",
      repeatCount: invocationNum,
      reason: `Long turn (${invocationNum} model calls so far).`,
      triggeredAt: state.alert.triggeredAt ?? now,
    };
  }
  return state.alert;
}

export function evaluateAfkAction(
  state: LoopDetectorState,
  afkEnabled: boolean
): AfkDecision {
  if (!afkEnabled) {
    return { action: "none" };
  }
  const streak = state.sameSignatureErrorStreak;
  const sig = state.lastErrorSignature;
  if (!sig) return { action: "none" };

  if (streak >= 10) {
    // One emergency stop per error streak: never spam duplicate incidents.
    if (state.emergencyStopped) return { action: "none" };
    state.emergencyStopped = true;
    return {
      action: "emergency_stop",
      reason: `AFK Brake Triggered: ${streak} identical failing tool calls in a row.`,
    };
  }

  if (streak >= 4 && !state.nudgedSignatures.has(sig)) {
    if (state.nudgedSignatures.size >= MAX_NUDGED_SIGNATURES) {
      const oldest = state.nudgedSignatures.values().next().value;
      if (oldest !== undefined) state.nudgedSignatures.delete(oldest);
    }
    state.nudgedSignatures.add(sig);
    return {
      action: "auto_whisper",
      signature: sig,
      text: "You've repeated the same failing call 4 times; pause, inspect the error, and try another approach or report the blocker.",
    };
  }

  return { action: "none" };
}
