import { describe, expect, it } from "vitest";
import {
  executeSlashCommand,
  parseSlashCommand,
  type SlashCommandContext,
  type SlashCommandResult,
} from "../server/slash-commands.js";

function asHandled(res: SlashCommandResult) {
  expect(res.handled).toBe(true);
  if (!res.handled) throw new Error("Expected handled slash command");
  return res;
}

function makeContext(overrides: Partial<SlashCommandContext> = {}): SlashCommandContext {
  return {
    conversationId: "11111111-2222-3333-4444-555555555555",
    currentModel: "gemini-4-neon-high",
    currentEffort: "default",
    currentMode: "accept-edits",
    models: [
      { id: "gemini-4-neon-high", label: "Gemini Neon (High)", family: "Gemini Neon", tier: "High" },
      { id: "claude-opus-5-5-medium", label: "Claude Opus 5.5 (Medium)", family: "Claude Opus 5.5", tier: "Medium" },
    ],
    skills: [
      { name: "frontend-design", description: "UI design", kind: "skill", source: "user" },
    ],
    compactConversation: async (id, undo) => ({
      ok: true,
      output: undo ? `Restored ${id}` : `Compacted ${id}`,
    }),
    fetchUsage: async () => ({
      ok: true,
      markdown: "**Gemini Models** — 5h: **81%**, Weekly: **95%**",
    }),
    listConversations: async () => [
      {
        id: "6d1dfa22-3595-4b40-8459-a3b3b299f55b",
        size: "110 MB",
        modified: "2026-11-12 14:37",
        status: "idle",
        title: "DeadHook 3D WebGL",
      },
    ],
    ...overrides,
  };
}

describe("slash-commands", () => {
  it("parses leading /command tokens and ignores normal prompts", () => {
    expect(parseSlashCommand("hello world")).toBeNull();
    expect(parseSlashCommand("/COMPACT --undo")).toEqual({
      name: "compact",
      args: "--undo",
    });
  });

  it("handles /compact with active conversation, --undo, and missing ID", async () => {
    const res1 = asHandled(await executeSlashCommand("/compact", makeContext()));
    expect(res1.replyText).toContain("Compacted 11111111-2222-3333-4444-555555555555");

    const resUndo = asHandled(await executeSlashCommand("/compact --undo", makeContext()));
    expect(resUndo.replyText).toContain("Restored 11111111-2222-3333-4444-555555555555");

    const resMissing = asHandled(
      await executeSlashCommand("/compact", makeContext({ conversationId: undefined }))
    );
    expect(resMissing.replyText.toLowerCase()).toContain("active");
  });

  it("handles /usage, /model, /effort, /mode, /clear, /new, /resume, and /help", async () => {
    const usage = asHandled(await executeSlashCommand("/usage", makeContext()));
    expect(usage.replyText).toContain("81%");

    const modelList = asHandled(await executeSlashCommand("/model", makeContext()));
    expect(modelList.replyText).toContain("claude-opus-5-5-medium");

    const modelSet = asHandled(await executeSlashCommand("/model opus medium", makeContext()));
    expect(modelSet.uiAction).toEqual({
      type: "set_model",
      value: "claude-opus-5-5-medium",
    });

    const modelBad = asHandled(await executeSlashCommand("/model nonexistent-xyz", makeContext()));
    expect(modelBad.uiAction).toBeUndefined();

    const effort = asHandled(await executeSlashCommand("/effort high", makeContext()));
    expect(effort.uiAction).toEqual({ type: "set_effort", value: "high" });

    const mode = asHandled(await executeSlashCommand("/mode plan", makeContext()));
    expect(mode.uiAction).toEqual({ type: "set_mode", value: "plan" });

    const clr = asHandled(await executeSlashCommand("/clear", makeContext()));
    expect(clr.uiAction).toEqual({ type: "clear_thread" });

    const nw = asHandled(await executeSlashCommand("/new", makeContext()));
    expect(nw.uiAction).toEqual({ type: "clear_thread" });

    const resList = asHandled(await executeSlashCommand("/resume", makeContext()));
    expect(resList.replyText).toContain("DeadHook 3D WebGL");

    const resMatch = asHandled(await executeSlashCommand("/resume 6d1dfa22", makeContext()));
    expect(resMatch.uiAction).toEqual({
      type: "resume_thread",
      value: "6d1dfa22-3595-4b40-8459-a3b3b299f55b",
      title: "DeadHook 3D WebGL",
    });

    const help = asHandled(await executeSlashCommand("/help", makeContext()));
    expect(help.replyText).toContain("/compact");
    expect(help.replyText).toContain("/frontend-design");
  });

  it("passes skill and workflow slash commands through to agy -p", async () => {
    expect((await executeSlashCommand("/goal build feature", makeContext())).handled).toBe(false);
    expect((await executeSlashCommand("/grill-me", makeContext())).handled).toBe(false);
    expect((await executeSlashCommand("/quantum-future-skill do magic", makeContext())).handled).toBe(false);
  });
});
