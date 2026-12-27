import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { OfficeHttpServer } from "../server/http-server.js";
import { OfficeState } from "../server/office-state.js";

const costumesPath = path.resolve("config", "costumes.json");
const relayPath = path.resolve("hook-relay.mjs");
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("server-integration", () => {
  it("enforces token auth, receives hook-relay events, and broadcasts WebSocket updates", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pixel-office-int-"));
    tempDirs.push(dir);
    const rtPath = path.join(dir, "runtime.json");

    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 0,
    });

    const server = new OfficeHttpServer({
      officeState: state,
      port: 0,
      runtimeFilePath: rtPath,
      webDistDir: path.join(dir, "no-web"),
    });

    const { port, token } = await server.start();
    expect(fs.existsSync(rtPath)).toBe(true);

    // Unauthenticated request rejected with 401
    const unauth = await fetch(`http://127.0.0.1:${port}/api/state`);
    expect(unauth.status).toBe(401);

    // Connect WebSocket with token
    const wsMessages: unknown[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${token}`);
    await new Promise<void>((resolve, reject) => {
      ws.on("open", resolve);
      ws.on("error", reject);
    });
    ws.on("message", (buf) => {
      wsMessages.push(JSON.parse(buf.toString("utf8")));
    });

    // Pipe SessionStart through real hook-relay.mjs
    const relayRes = await new Promise<{ status: number | null; stdout: string }>((resolve) => {
      const child = spawn(process.execPath, [relayPath], {
        env: { ...process.env, PIXEL_OFFICE_RUNTIME_FILE: rtPath },
      });
      let out = "";
      child.stdout.on("data", (d) => (out += d.toString("utf8")));
      child.on("close", (status) => resolve({ status, stdout: out }));
      child.stdin.end(
        JSON.stringify({
          hookEventName: "SessionStart",
          conversationId: "int-agent-1",
          workspacePaths: ["C:\\proj\\Deadhook"],
          modelName: "gemini-4-neon-high",
        })
      );
    });

    expect(relayRes.status).toBe(0);
    expect(JSON.parse(relayRes.stdout.trim())).toEqual({});

    await new Promise((r) => setTimeout(r, 40));
    expect(
      wsMessages.some(
        (m) =>
          typeof m === "object" &&
          m !== null &&
          (m as { type?: string }).type === "agent_upsert"
      )
    ).toBe(true);

    ws.close();
    await server.stop();
    expect(fs.existsSync(rtPath)).toBe(false);
  });

  it("handles /help, /model, /effort, /mode, and /clear via POST /api/manager/send without spawning agy", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pixel-office-slash-"));
    tempDirs.push(dir);
    const rtPath = path.join(dir, "runtime.json");

    const state = new OfficeState({
      costumesPath,
      breakRoomLingerMs: 30,
      serverPort: 0,
      initialModels: [
        { id: "gemini-4-neon-high", label: "Gemini Neon (High)", family: "Gemini Neon", tier: "High" },
        { id: "claude-opus-5-5-medium", label: "Claude Opus 5.5 (Medium)", family: "Claude Opus 5.5", tier: "Medium" },
      ],
    });
    const server = new OfficeHttpServer({
      officeState: state,
      port: 0,
      runtimeFilePath: rtPath,
      webDistDir: path.join(dir, "no-web"),
    });
    const { port, token } = await server.start();
    try {
      const headers = { "Content-Type": "application/json", "X-Office-Token": token };

      const send = async (prompt: string, conversationId?: string) => {
        const r = await fetch(`http://127.0.0.1:${port}/api/manager/send`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            projectPath: dir,
            conversationId,
            prompt,
            model: "gemini-4-neon-high",
            effort: "default",
            mode: "accept-edits",
          }),
        });
        expect(r.status).toBe(200);
        return (await r.json()) as any;
      };

      const helpRes = await send("/help");
      expect(helpRes.slashResult.handled).toBe(true);
      expect(helpRes.slashResult.replyText).toContain("/compact");

      const modelRes = await send("/model opus medium", helpRes.conversationId);
      expect(modelRes.slashResult.uiAction).toEqual({
        type: "set_model",
        value: "claude-opus-5-5-medium",
      });

      const effortRes = await send("/effort high", helpRes.conversationId);
      expect(effortRes.slashResult.uiAction).toEqual({
        type: "set_effort",
        value: "high",
      });

      const modeRes = await send("/mode plan", helpRes.conversationId);
      expect(modeRes.slashResult.uiAction).toEqual({
        type: "set_mode",
        value: "plan",
      });

      const clearRes = await send("/clear", helpRes.conversationId);
      expect(clearRes.cleared).toBe(true);
      expect(clearRes.slashResult.uiAction).toEqual({ type: "clear_thread" });
    } finally {
      await server.stop();
    }
  });
});
