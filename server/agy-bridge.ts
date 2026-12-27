import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { ModelOption, PermissionMode, SkillOrAgentInfo } from "../shared/types.js";

const execFileAsync = promisify(execFile);

export interface AgyConversationRow {
  id: string;
  size: string;
  modified: string;
  status: string;
  title: string;
}

export interface StreamJsonChunk {
  conversationId?: string;
  textDelta?: string;
  done: boolean;
}

export interface ManagerTurnOptions {
  prompt: string;
  model: string;
  effort?: string;
  mode: PermissionMode;
  resumeId?: string;
  projectPath?: string;
  onChunk?: (chunk: StreamJsonChunk) => void;
  onSpawn?: (child: ChildProcess) => void;
}

export function getAgyBinary(): string {
  return process.platform === "win32" ? "agy.exe" : "agy";
}

export function parseAgyModelsOutput(stdout: string): ModelOption[] {
  const models: ModelOption[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("Fetching ")) continue;

    let id = "";
    let label = "";
    const tabIdx = line.indexOf("\t");
    if (tabIdx !== -1) {
      id = line.slice(0, tabIdx).trim();
      label = line.slice(tabIdx + 1).trim();
    } else {
      const match = line.match(/^(\S+)\s+(.+)$/);
      if (!match) continue;
      id = match[1];
      label = match[2].trim();
    }

    if (!id) continue;
    const parenMatch = label.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
    const family = parenMatch ? parenMatch[1].trim() : label;
    const tier = parenMatch ? parenMatch[2].trim() : "Default";
    models.push({ id, label, family, tier });
  }
  return models;
}

export function parseAgyAgentsOutput(stdout: string): SkillOrAgentInfo[] {
  const agents: SkillOrAgentInfo[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("Fetching ") || line.startsWith("No ")) continue;
    const tabIdx = line.indexOf("\t");
    if (tabIdx !== -1) {
      const name = line.slice(0, tabIdx).trim();
      const description = line.slice(tabIdx + 1).trim();
      if (name) {
        agents.push({ name, description, kind: "agent", source: "agy agents" });
      }
    } else {
      const parts = line.split(/\s{2,}/);
      const name = parts[0]?.trim();
      if (name) {
        agents.push({
          name,
          description: parts[1]?.trim() ?? "",
          kind: "agent",
          source: "agy agents",
        });
      }
    }
  }
  return agents;
}

export function parseAgyConversationsOutput(stdout: string): AgyConversationRow[] {
  const rows: AgyConversationRow[] = [];
  const rowRegex =
    /^([0-9a-f-]{36})\s+([\d.]+\s+\w+)\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s+(\S+)\s+(.*)$/i;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = rawLine.trim().match(rowRegex);
    if (!match) continue;
    rows.push({
      id: match[1],
      size: match[2],
      modified: match[3],
      status: match[4],
      title: match[5].trim(),
    });
  }
  return rows;
}

function parseFrontmatter(content: string): { name?: string; description?: string } {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const block = match[1];
  const nameMatch = block.match(/^name:\s*(.+)$/m);
  const descMatch = block.match(/^description:\s*["']?(.+?)["']?\s*$/m);
  return {
    name: nameMatch?.[1]?.trim().replace(/^["']|["']$/g, ""),
    description: descMatch?.[1]?.trim(),
  };
}

export function scanSkillsFromDisk(dirs: string[]): SkillOrAgentInfo[] {
  const seen = new Set<string>();
  const results: SkillOrAgentInfo[] = [];

  for (const baseDir of dirs) {
    if (!baseDir) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(baseDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillFile = path.join(baseDir, entry.name, "SKILL.md");
      if (!fs.existsSync(skillFile)) continue;
      try {
        const content = fs.readFileSync(skillFile, "utf8");
        const fm = parseFrontmatter(content);
        const name = fm.name || entry.name;
        if (seen.has(name)) continue;
        seen.add(name);
        results.push({
          name,
          description: fm.description ?? "",
          kind: "skill",
          source: baseDir,
        });
      } catch {
        // ignore unreadable skill
      }
    }
  }

  return results;
}

export function getDefaultSkillDirs(projectPaths: string[] = []): string[] {
  const home = os.homedir();
  const dirs = [
    path.join(home, ".gemini", "config", "skills"),
    path.join(home, ".gemini", "skills"),
    path.join(home, ".gemini", "antigravity-cli", "builtin", "skills"),
  ];
  for (const proj of projectPaths) {
    dirs.push(path.join(proj, ".agents", "skills"));
    dirs.push(path.join(proj, ".agent", "skills"));
  }
  return dirs;
}

export function parseStreamJsonLine(line: string): StreamJsonChunk {
  const trimmed = line.trim();
  if (!trimmed) return { done: false };
  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    const conversationId =
      (typeof obj.conversation_id === "string" && obj.conversation_id) ||
      (typeof obj.conversationId === "string" && obj.conversationId) ||
      (typeof obj.session_id === "string" && obj.session_id) ||
      undefined;

    let textDelta: string | undefined;
    const stepUpdate = obj.step_update as Record<string, unknown> | undefined;
    if (stepUpdate && typeof stepUpdate.text_delta === "string") {
      textDelta = stepUpdate.text_delta;
    } else if (typeof obj.text_delta === "string") {
      textDelta = obj.text_delta;
    } else if (typeof obj.delta === "string") {
      textDelta = obj.delta;
    }

    const done =
      obj.event === "done" ||
      obj.event === "result" ||
      obj.type === "result" ||
      obj.done === true;

    if (!textDelta && done && typeof obj.result === "string") {
      textDelta = obj.result;
    }

    return { conversationId, textDelta, done };
  } catch {
    return { done: false };
  }
}

export function buildAgyTurnArgs(opts: {
  prompt: string;
  model: string;
  effort?: string;
  mode: PermissionMode;
  resumeId?: string;
}): string[] {
  const args = [
    "-p",
    opts.prompt,
    "--output-format",
    "stream-json",
    "--model",
    opts.model,
    "--mode",
    opts.mode,
  ];
  if (opts.effort && opts.effort !== "default") {
    args.push("--effort", opts.effort);
  }
  if (opts.resumeId) {
    args.push("--resume", opts.resumeId);
  }
  return args;
}

export function buildCompactArgs(conversationId: string, undo = false): string[] {
  const args = ["conversations", "compact", "--yes"];
  if (undo) args.push("--undo");
  args.push(conversationId);
  return args;
}

export function formatAgyUsageJson(rawStdout: string): string {
  try {
    const parsed = JSON.parse(rawStdout) as {
      response?: string;
      command?: {
        data?: {
          groups?: Array<{
            name?: string;
            buckets?: Array<{
              name?: string;
              remaining_fraction?: number;
              reset_time?: string;
            }>;
          }>;
        };
      };
    };
    const groups = parsed.command?.data?.groups;
    if (Array.isArray(groups) && groups.length > 0) {
      const lines = ["**Antigravity Quota Usage**", ""];
      for (const grp of groups) {
        const parts: string[] = [];
        for (const b of grp.buckets ?? []) {
          const pct =
            typeof b.remaining_fraction === "number"
              ? `${Math.round(b.remaining_fraction * 100)}%`
              : "?";
          parts.push(`${b.name ?? "Limit"}: **${pct}**`);
        }
        lines.push(`- **${grp.name ?? "Models"}** — ${parts.join(", ")}`);
      }
      return lines.join("\n");
    }
    if (parsed.response) {
      return parsed.response;
    }
  } catch {
    // fallback to raw text
  }
  return rawStdout.trim() || "No usage data returned.";
}

export async function fetchAgyUsageJson(): Promise<{ ok: boolean; markdown: string }> {
  try {
    const { stdout } = await execFileAsync(getAgyBinary(), ["usage", "--json"], {
      timeout: 8000,
      windowsHide: true,
    });
    return { ok: true, markdown: formatAgyUsageJson(stdout) };
  } catch (err) {
    return { ok: false, markdown: `Could not fetch usage: ${String(err)}` };
  }
}

export async function compactAgyConversation(
  conversationId: string,
  undo = false
): Promise<{ ok: boolean; output: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(
      getAgyBinary(),
      buildCompactArgs(conversationId, undo),
      { timeout: 30_000, windowsHide: true }
    );
    const output = (stdout || stderr || "").trim();
    return {
      ok: true,
      output: output || (undo ? `Restored ${conversationId}.` : `Compacted ${conversationId}.`),
    };
  } catch (err) {
    return { ok: false, output: `Compact failed: ${String(err)}` };
  }
}

export async function fetchAgyModels(): Promise<ModelOption[]> {
  try {
    const { stdout } = await execFileAsync(getAgyBinary(), ["models"], {
      timeout: 8000,
      windowsHide: true,
    });
    return parseAgyModelsOutput(stdout);
  } catch {
    return [];
  }
}

export async function fetchAgyAgents(): Promise<SkillOrAgentInfo[]> {
  try {
    const { stdout } = await execFileAsync(getAgyBinary(), ["agents"], {
      timeout: 8000,
      windowsHide: true,
    });
    return parseAgyAgentsOutput(stdout);
  } catch {
    return [];
  }
}

export async function fetchAgyConversations(limit = 25): Promise<AgyConversationRow[]> {
  try {
    const { stdout } = await execFileAsync(
      getAgyBinary(),
      ["conversations", "list", "--sort", "age", "--limit", String(limit)],
      { timeout: 8000, windowsHide: true }
    );
    return parseAgyConversationsOutput(stdout);
  } catch {
    return [];
  }
}

export async function runManagerTurn(
  opts: ManagerTurnOptions
): Promise<{ conversationId?: string; exitCode: number | null; fullText: string }> {
  const args = buildAgyTurnArgs(opts);
  const child = spawn(getAgyBinary(), args, {
    cwd: opts.projectPath || process.cwd(),
    shell: false,
    windowsHide: true,
  });
  opts.onSpawn?.(child);

  let buffer = "";
  let fullText = "";
  let conversationId = opts.resumeId;

  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let nl = buffer.indexOf("\n");
    while (nl !== -1) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      const parsed = parseStreamJsonLine(line);
      if (parsed.conversationId) {
        conversationId = parsed.conversationId;
      }
      if (parsed.textDelta) {
        fullText += parsed.textDelta;
      }
      if (parsed.textDelta || parsed.conversationId || parsed.done) {
        opts.onChunk?.(parsed);
      }
      nl = buffer.indexOf("\n");
    }
  });

  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });

  const exitCode = await new Promise<number | null>((resolve) => {
    child.on("close", resolve);
    child.on("error", () => resolve(1));
  });

  if (buffer.trim()) {
    const parsed = parseStreamJsonLine(buffer);
    if (parsed.conversationId) conversationId = parsed.conversationId;
    if (parsed.textDelta) {
      fullText += parsed.textDelta;
      opts.onChunk?.(parsed);
    }
  }

  if (!fullText && exitCode !== 0 && stderr.trim()) {
    fullText = `Error (exit ${exitCode}): ${stderr.trim()}`;
  }

  return { conversationId, exitCode, fullText };
}
