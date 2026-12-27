import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildAgyTurnArgs,
  buildCompactArgs,
  formatAgyUsageJson,
  parseAgyAgentsOutput,
  parseAgyConversationsOutput,
  parseAgyModelsOutput,
  parseStreamJsonLine,
  scanSkillsFromDisk,
} from "../server/agy-bridge.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("agy-bridge", () => {
  it("parses real agy models stdout into grouped ModelOption entries", () => {
    const sample = [
      "Fetching available models...",
      "gemini-4-neon-high\tGemini Neon (High)",
      "gemini-4-neon-xhigh\tGemini Neon (XHigh)",
      "gemini-pro-orchestrator\tOrchestrator (Carbon)",
      "claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)",
    ].join("\n");

    const models = parseAgyModelsOutput(sample);
    expect(models).toEqual([
      { id: "gemini-4-neon-high", label: "Gemini Neon (High)", family: "Gemini Neon", tier: "High" },
      { id: "gemini-4-neon-xhigh", label: "Gemini Neon (XHigh)", family: "Gemini Neon", tier: "XHigh" },
      { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)", family: "Orchestrator", tier: "Carbon" },
      { id: "claude-opus-5-5-medium", label: "Claude Opus 5.5 (Medium)", family: "Claude Opus 5.5", tier: "Medium" },
    ]);
  });

  it("handles empty agy agents output gracefully and parses custom agents when present", () => {
    expect(parseAgyAgentsOutput("")).toEqual([]);
    expect(parseAgyAgentsOutput("\n  \n")).toEqual([]);
    expect(
      parseAgyAgentsOutput("security-auditor\tReviews auth and input validation")
    ).toEqual([
      {
        name: "security-auditor",
        description: "Reviews auth and input validation",
        kind: "agent",
        source: "agy agents",
      },
    ]);
  });

  it("parses real agy conversations list table", () => {
    const sample = [
      "Saved conversations: 637 (total 2.10 GB)",
      "",
      "ID                                    SIZE      MODIFIED          STATUS  TITLE",
      "6d1dfa22-3595-4b40-8459-a3b3b299f55b  110.4 MB  2026-11-12 14:37  idle    DeadHook 3D WebGL Experience Architecture",
      "ea6fb9e2-e011-4932-b344-03537cc130a4  90.3 MB   2026-11-12 21:03  idle    DeadHook Multi-Plane Compositing Pipeline",
      "",
      "Showing 2 of 637 conversations (use --limit 0 to show all).",
    ].join("\n");

    const rows = parseAgyConversationsOutput(sample);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      id: "6d1dfa22-3595-4b40-8459-a3b3b299f55b",
      size: "110.4 MB",
      modified: "2026-11-12 14:37",
      status: "idle",
      title: "DeadHook 3D WebGL Experience Architecture",
    });
  });

  it("scans SKILL.md frontmatter from disk and ignores missing directories", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pixel-office-skills-"));
    tempDirs.push(dir);
    const skillDir = path.join(dir, "quantum-wizard");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      `---\nname: quantum-wizard\ndescription: "Casts quantum refactors."\n---\n# Body\n`,
      "utf8"
    );

    const skills = scanSkillsFromDisk([dir, path.join(dir, "missing-dir")]);
    expect(skills).toHaveLength(1);
    expect(skills[0].name).toBe("quantum-wizard");
    expect(skills[0].description).toBe("Casts quantum refactors.");
    expect(skills[0].kind).toBe("skill");
  });

  it("parses stream-json NDJSON lines and builds agy CLI arguments cleanly", () => {
    expect(
      parseStreamJsonLine(
        JSON.stringify({
          event: "step_update",
          conversation_id: "conv-abc",
          step_update: { text_delta: "Hello " },
        })
      )
    ).toEqual({
      conversationId: "conv-abc",
      textDelta: "Hello ",
      done: false,
    });

    expect(parseStreamJsonLine("not-json")).toEqual({ done: false });

    const args = buildAgyTurnArgs({
      prompt: "Check tests",
      model: "gemini-4-neon-high",
      effort: "high",
      mode: "accept-edits",
      resumeId: "conv-abc",
    });
    expect(args).toEqual([
      "-p",
      "Check tests",
      "--output-format",
      "stream-json",
      "--model",
      "gemini-4-neon-high",
      "--mode",
      "accept-edits",
      "--effort",
      "high",
      "--resume",
      "conv-abc",
    ]);
  });

  it("builds compact CLI args and formats agy usage --json output", () => {
    expect(buildCompactArgs("conv-123")).toEqual([
      "conversations",
      "compact",
      "--yes",
      "conv-123",
    ]);
    expect(buildCompactArgs("conv-123", true)).toEqual([
      "conversations",
      "compact",
      "--yes",
      "--undo",
      "conv-123",
    ]);

    const usageSample = JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                { name: "Weekly Limit Remaining", remaining_fraction: 0.9469 },
                { name: "Five Hour Limit Remaining", remaining_fraction: 0.8069 },
              ],
            },
            {
              name: "Claude and GPT models",
              buckets: [
                { name: "Weekly Limit Remaining", remaining_fraction: 1 },
              ],
            },
          ],
        },
      },
    });
    const formatted = formatAgyUsageJson(usageSample);
    expect(formatted).toContain("Gemini Models");
    expect(formatted).toContain("95%");
    expect(formatted).toContain("81%");
    expect(formatted).toContain("Claude and GPT models");
    expect(formatted).toContain("100%");
  });
});
