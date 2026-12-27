import { describe, expect, it } from "vitest";
import type { ManagerSession } from "../shared/types.js";
import { mergeCommandText, pickActiveSession } from "../web/src/ui/manager-drawer.js";

function session(conversationId: string): ManagerSession {
  return {
    conversationId,
    projectPath: "C:\\proj\\Model",
    projectName: "Model",
    title: conversationId,
    model: "gemini-4-neon-high",
    effort: "default",
    mode: "accept-edits",
    running: false,
    messages: [],
  };
}

describe("manager-drawer session selection (BUG-05)", () => {
  const sessions = [session("session-a"), session("session-b")];

  it("treats an explicit blank selection as a new thread, never an old session", () => {
    expect(pickActiveSession(sessions, "")).toBeUndefined();
  });

  it("adopts the newest session only when no explicit choice exists", () => {
    expect(pickActiveSession(sessions, null)?.conversationId).toBe("session-a");
  });

  it("resolves an explicit existing thread id", () => {
    expect(pickActiveSession(sessions, "session-b")?.conversationId).toBe("session-b");
  });
});

describe("manager-drawer command insertion (BUG-25)", () => {
  it("keeps trailing arguments when inserting a command", () => {
    expect(mergeCommandText("/usage extra args", "/compact ")).toBe("/compact extra args");
    expect(mergeCommandText("   /usage extra args", "/compact ")).toBe("/compact extra args");
    expect(mergeCommandText("", "/compact ")).toBe("/compact ");
    expect(mergeCommandText("plain text", "/compact ")).toBe("/compact plain text");
  });
});
