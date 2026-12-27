import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const relayPath = path.resolve("hook-relay.mjs");
const tempFiles: string[] = [];

function makeTempRuntimePath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pixel-office-relay-"));
  tempFiles.push(dir);
  return path.join(dir, "runtime.json");
}

afterEach(() => {
  while (tempFiles.length > 0) {
    fs.rmSync(tempFiles.pop()!, { recursive: true, force: true });
  }
});

describe("hook-relay.mjs", () => {
  it("fails open with {} and exit 0 when runtime.json does not exist", () => {
    const rtPath = path.join(os.tmpdir(), "nonexistent-pixel-office-rt-12345.json");
    const res = spawnSync(process.execPath, [relayPath], {
      input: JSON.stringify({ hookEventName: "SessionStart", conversationId: "c1" }),
      env: { ...process.env, PIXEL_OFFICE_RUNTIME_FILE: rtPath },
      encoding: "utf8",
      timeout: 3000,
    });

    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toBe("{}");
  });

  it("fails open with {} and exit 0 when runtime.json points to a dead PID", () => {
    const rtPath = makeTempRuntimePath();
    fs.writeFileSync(
      rtPath,
      JSON.stringify({ port: 49999, pid: 99999999, token: "dead" }),
      "utf8"
    );

    const res = spawnSync(process.execPath, [relayPath], {
      input: JSON.stringify({ hookEventName: "PreToolUse", conversationId: "c1" }),
      env: { ...process.env, PIXEL_OFFICE_RUNTIME_FILE: rtPath },
      encoding: "utf8",
      timeout: 3000,
    });

    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toBe("{}");
  });

  it("forwards stdin payload with X-Office-Token and outputs server hook response", async () => {
    const rtPath = makeTempRuntimePath();
    let receivedToken = "";
    let receivedBody = "";

    const server = http.createServer((req, res) => {
      receivedToken = String(req.headers["x-office-token"] ?? "");
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        receivedBody = Buffer.concat(chunks).toString("utf8");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ decision: "deny", reason: "Stopped by user" }));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Expected numeric port");

    fs.writeFileSync(
      rtPath,
      JSON.stringify({ port: addr.port, pid: process.pid, token: "secret-tok" }),
      "utf8"
    );

    const payload = { hookEventName: "PreToolUse", conversationId: "c2", stepIdx: 4 };
    const { spawn } = await import("node:child_process");
    const result = await new Promise<{ status: number | null; stdout: string }>((resolve) => {
      const child = spawn(process.execPath, [relayPath], {
        env: { ...process.env, PIXEL_OFFICE_RUNTIME_FILE: rtPath },
      });
      let out = "";
      child.stdout.on("data", (d) => (out += d.toString("utf8")));
      child.on("close", (status) => resolve({ status, stdout: out }));
      child.stdin.end(JSON.stringify(payload));
    });

    await new Promise<void>((resolve) => server.close(() => resolve()));

    expect(result.status).toBe(0);
    expect(receivedToken).toBe("secret-tok");
    expect(JSON.parse(receivedBody)).toEqual(payload);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      decision: "deny",
      reason: "Stopped by user",
    });
  });

  it("fails open with {} when server returns HTTP 500", async () => {
    const rtPath = makeTempRuntimePath();
    const server = http.createServer((_req, res) => {
      res.writeHead(500);
      res.end("boom");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Expected numeric port");

    fs.writeFileSync(
      rtPath,
      JSON.stringify({ port: addr.port, pid: process.pid, token: "tok" }),
      "utf8"
    );

    const { spawn } = await import("node:child_process");
    const result = await new Promise<{ status: number | null; stdout: string }>((resolve) => {
      const child = spawn(process.execPath, [relayPath], {
        env: { ...process.env, PIXEL_OFFICE_RUNTIME_FILE: rtPath },
      });
      let out = "";
      child.stdout.on("data", (d) => (out += d.toString("utf8")));
      child.on("close", (status) => resolve({ status, stdout: out }));
      child.stdin.end(JSON.stringify({ hookEventName: "Stop", conversationId: "c3" }));
    });

    await new Promise<void>((resolve) => server.close(() => resolve()));

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("{}");
  });
});
