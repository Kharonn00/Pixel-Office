import { describe, expect, it } from "vitest";
import {
  buildToolSignature,
  createLoopDetectorState,
  evaluateAfkAction,
  recordToolResult,
  recordToolStart,
  recordTurnInvocation,
} from "../server/loop-detector.js";

describe("loop-detector", () => {
  it("stays none on normal varied tool calls", () => {
    const state = createLoopDetectorState();
    recordToolStart(state, "1", "read_file", { Path: "a.ts" }, 100);
    recordToolResult(state, "1", undefined, 110);
    recordToolStart(state, "2", "edit_file", { Path: "a.ts" }, 120);
    recordToolResult(state, "2", undefined, 130);
    const alert = recordToolStart(state, "3", "run_command", { CommandLine: "npm test" }, 140);

    expect(alert.severity).toBe("none");
  });

  it("flags amber on 2 consecutive identical calls or long shift >= 25 invocations", () => {
    const state = createLoopDetectorState();
    recordToolStart(state, "1", "run_command", { CommandLine: "npm test" }, 100);
    const second = recordToolStart(state, "2", "run_command", { CommandLine: "npm test" }, 200);
    expect(second.severity).toBe("amber");

    const longState = createLoopDetectorState();
    const longAlert = recordTurnInvocation(longState, 25, 300);
    expect(longAlert.severity).toBe("amber");
    expect(longAlert.pattern).toBe("long_shift");
  });

  it("flags red on 3 exact repeats within last 6 calls", () => {
    const state = createLoopDetectorState();
    recordToolStart(state, "1", "read_file", { Path: "x.ts", StartLine: 1 }, 100);
    recordToolStart(state, "2", "read_file", { StartLine: 1, Path: "x.ts" }, 200);
    const third = recordToolStart(state, "3", "read_file", { Path: "x.ts", StartLine: 1 }, 300);

    expect(third.severity).toBe("red");
    expect(third.pattern).toBe("exact_repeat");
    expect(third.repeatCount).toBe(3);
  });

  it("flags red on ping-pong oscillation A-B-A-B-A with errors", () => {
    const state = createLoopDetectorState();
    const seq = [
      ["edit_file", { Path: "a.ts" }, undefined],
      ["run_command", { CommandLine: "npm test" }, "exit 1"],
      ["edit_file", { Path: "a.ts" }, undefined],
      ["run_command", { CommandLine: "npm test" }, "exit 1"],
      ["edit_file", { Path: "a.ts" }, undefined],
    ] as const;

    let alert = createLoopDetectorState().alert;
    seq.forEach(([name, args, err], idx) => {
      const id = String(idx);
      alert = recordToolStart(state, id, name, { ...args }, 100 + idx * 10);
      if (err) {
        alert = recordToolResult(state, id, err, 105 + idx * 10);
      }
    });

    expect(alert.severity).toBe("red");
    expect(alert.pattern).toBe("ping_pong");
  });

  it("flags red on 4 consecutive failing calls targeting the same command stem", () => {
    const state = createLoopDetectorState();
    for (let i = 0; i < 4; i++) {
      const id = `cmd-${i}`;
      recordToolStart(state, id, "run_command", { CommandLine: `pytest tests/test_${i}.py` }, i * 10);
      recordToolResult(state, id, "AssertionError", i * 10 + 5);
    }
    expect(state.alert.severity).toBe("red");
    expect(state.alert.pattern).toBe("error_streak");
  });

  it("never triggers AFK actions in Warn-Only mode, and triggers whisper at 4 and stop at 10 in AFK mode", () => {
    const state = createLoopDetectorState();
    const args = { CommandLine: "npm test" };
    const sig = buildToolSignature("run_command", args);

    for (let i = 0; i < 10; i++) {
      const id = `f-${i}`;
      recordToolStart(state, id, "run_command", args, i * 10);
      recordToolResult(state, id, "exit 1", i * 10 + 5);

      // Warn-Only always returns none
      expect(evaluateAfkAction(state, false)).toEqual({ action: "none" });

      if (i === 3) {
        const afkAt4 = evaluateAfkAction(state, true);
        expect(afkAt4.action).toBe("auto_whisper");
        // Calling again for same signature does not duplicate whisper
        expect(evaluateAfkAction(state, true)).toEqual({ action: "none" });
      }
      if (i === 9) {
        const afkAt10 = evaluateAfkAction(state, true);
        expect(afkAt10.action).toBe("emergency_stop");
        expect(sig.length).toBeGreaterThan(0);
      }
    }
  });

  it("hashes signatures and computes targetStem from full args (BUG-13)", () => {
    const huge = buildToolSignature("write_file", { Content: "x".repeat(100_000) });
    expect(huge.startsWith("write_file:")).toBe(true);
    expect(huge.length).toBeLessThan(64);

    // 4 failing calls on 4 DIFFERENT files with >500-char args must NOT alert.
    const distinct = createLoopDetectorState();
    for (let i = 0; i < 4; i++) {
      const id = `d-${i}`;
      recordToolStart(
        distinct,
        id,
        "edit_file",
        { Path: `src/file_${i}.ts`, Replacement: "y".repeat(600) },
        i * 10
      );
      recordToolResult(distinct, id, "patch failed", i * 10 + 5);
    }
    expect(distinct.alert.severity).not.toBe("red");
    expect(distinct.alert.pattern).not.toBe("error_streak");

    // The same 4 failures on ONE file (with >500-char args) must alert red.
    const same = createLoopDetectorState();
    for (let i = 0; i < 4; i++) {
      const id = `s-${i}`;
      recordToolStart(
        same,
        id,
        "edit_file",
        { Path: "src/target.ts", Replacement: `${String(i).repeat(1)}${"z".repeat(600)}` },
        i * 10
      );
      recordToolResult(same, id, "patch failed", i * 10 + 5);
    }
    expect(same.alert.severity).toBe("red");
    expect(same.alert.pattern).toBe("error_streak");
  });

  it("issues exactly one AFK emergency_stop per error streak (BUG-13)", () => {
    const state = createLoopDetectorState();
    const args = { CommandLine: "npm test" };
    let stops = 0;
    for (let i = 0; i < 12; i++) {
      const id = `e-${i}`;
      recordToolStart(state, id, "run_command", args, i * 10);
      recordToolResult(state, id, "exit 1", i * 10 + 5);
      const decision = evaluateAfkAction(state, true);
      if (decision.action === "emergency_stop") stops += 1;
    }
    // One unmatched error-free PostToolUse must not re-arm the brake either.
    recordToolResult(state, "e-11", undefined, 500);
    expect(evaluateAfkAction(state, true)).toEqual({ action: "none" });
    expect(stops).toBe(1);
  });

  it("keeps a red error_streak alert while a new call is in flight (BUG-14)", () => {
    const state = createLoopDetectorState();
    // Distinct commands sharing one stem so the alert is error_streak, not exact_repeat.
    for (let i = 0; i < 4; i++) {
      const id = `st-${i}`;
      recordToolStart(state, id, "run_command", { CommandLine: `pytest tests/test_${i}.py` }, i * 10);
      recordToolResult(state, id, "exit 1", i * 10 + 5);
    }
    expect(state.alert.severity).toBe("red");
    expect(state.alert.pattern).toBe("error_streak");

    // 5th PreToolUse (no result yet) must not clear the alert.
    const alert = recordToolStart(state, "st-4", "run_command", { CommandLine: "npm run build" }, 100);
    expect(alert.severity).toBe("red");
    expect(alert.pattern).toBe("error_streak");
  });

  it("records an orphan PostToolUse in the tool window (BUG-14)", () => {
    const state = createLoopDetectorState();
    recordToolResult(state, "orphan-1", "boom", 100, {
      name: "edit_file",
      args: { Path: "src/app.ts" },
    });
    const rec = state.window.find((c) => c.id === "orphan-1");
    expect(rec).toBeDefined();
    expect(rec?.error).toBe("boom");
    expect(rec?.finishedAt).toBe(100);
  });
});
