import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { OfficeHttpServer } from "../server/http-server.js";
import { OfficeState } from "../server/office-state.js";

const costumesPath = path.resolve("config", "costumes.json");
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function startTestServer(opts: { withWeb?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pixel-office-http-"));
  tempDirs.push(dir);
  const webDistDir = path.join(dir, "dist-web");
  if (opts.withWeb) {
    fs.mkdirSync(path.join(webDistDir, "assets"), { recursive: true });
    fs.writeFileSync(
      path.join(webDistDir, "index.html"),
      "<!DOCTYPE html><html><head></head><body>ok</body></html>"
    );
    fs.writeFileSync(path.join(webDistDir, "assets", "app.js"), "console.log(1);");
  }
  const state = new OfficeState({
    costumesPath,
    breakRoomLingerMs: 30,
    serverPort: 0,
  });
  const server = new OfficeHttpServer({
    officeState: state,
    port: 0,
    runtimeFilePath: path.join(dir, "runtime.json"),
    webDistDir,
  });
  const { port, token } = await server.start();
  const base = `http://127.0.0.1:${port}`;
  return { server, state, port, token, base, dir, webDistDir };
}

describe("http-server robustness (BUG-01)", () => {
  it("returns 400 (not a crash) for malformed JSON, null bodies and bad URI escapes", async () => {
    const { server, base, token } = await startTestServer();
    try {
      const headers = { "Content-Type": "application/json", "X-Office-Token": token };

      const badJson = await fetch(`${base}/api/afk`, {
        method: "POST",
        headers,
        body: "{bad json",
      });
      expect(badJson.status).toBe(400);

      const nullBody = await fetch(`${base}/api/afk`, {
        method: "POST",
        headers,
        body: "null",
      });
      expect(nullBody.status).toBe(400);

      const badUri = await fetch(`${base}/api/agents/%E0%A4%A/stop`, {
        method: "POST",
        headers,
        body: "{}",
      });
      expect(badUri.status).toBe(400);

      // Process must still be alive and serving.
      const health = await fetch(`${base}/api/health`);
      expect(health.status).toBe(200);
      const body = (await health.json()) as { ok: boolean };
      expect(body.ok).toBe(true);
    } finally {
      await server.stop();
    }
  });

  it("rejects oversized JSON bodies with 413", async () => {
    const { server, base, token } = await startTestServer();
    try {
      const huge = JSON.stringify({ path: "x".repeat(1024 * 1024 + 16) });
      const res = await fetch(`${base}/api/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Office-Token": token },
        body: huge,
      });
      expect(res.status).toBe(413);
      const health = await fetch(`${base}/api/health`);
      expect(health.status).toBe(200);
    } finally {
      await server.stop();
    }
  });

  it("rejects malformed /api/hook payloads with 400 and leaks no phantom desks (BUG-07)", async () => {
    const { server, state, base, token } = await startTestServer();
    try {
      const headers = { "Content-Type": "application/json", "X-Office-Token": token };
      const post = (body: unknown) =>
        fetch(`${base}/api/hook`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        });

      const cases: unknown[] = [
        {},
        { conversationId: 123, hookEventName: "SessionStart" },
        { conversationId: "", hookEventName: "SessionStart" },
        { conversationId: "ghost-1", hookEventName: "BOGUS_EVENT" },
        {
          conversationId: "ghost-2",
          hookEventName: "PreToolUse",
          toolCall: { id: 123, name: 456, args: "not-obj" },
        },
        {
          conversationId: "ghost-3",
          hookEventName: "PreToolUse",
          toolCall: { id: "t1", name: "edit_file", args: "not-obj" },
        },
      ];

      for (const payload of cases) {
        const res = await post(payload);
        expect(res.status).toBe(400);
        const body = (await res.json()) as { error?: string };
        expect(typeof body.error).toBe("string");
        expect(body.error!.length).toBeGreaterThan(0);
      }

      const snap = state.getSnapshot();
      expect(snap.agents).toHaveLength(0);
      const totalOccupied = snap.floors.reduce((sum, f) => sum + f.occupiedCount, 0);
      expect(totalOccupied).toBe(0);
    } finally {
      await server.stop();
    }
  });

  it("returns 404 (never token-bearing HTML) for missing assets and /favicon.ico (BUG-21)", async () => {
    const { server, base, token } = await startTestServer({ withWeb: true });
    try {
      const favicon = await fetch(`${base}/favicon.ico`);
      expect(favicon.status).toBe(404);
      const favBody = await favicon.text();
      expect(favBody).not.toContain(token);
      expect(favBody).not.toContain("office-token");

      const missingAsset = await fetch(`${base}/assets/does-not-exist.js`);
      expect(missingAsset.status).toBe(404);
      const assetBody = await missingAsset.text();
      expect(assetBody).not.toContain(token);

      // Real index and assets still work.
      const index = await fetch(`${base}/`);
      expect(index.status).toBe(200);
      expect(await index.text()).toContain(token);
      const asset = await fetch(`${base}/assets/app.js`);
      expect(asset.status).toBe(200);
      expect(asset.headers.get("content-type")).toContain("javascript");

      // Path traversal staying inside the dist root.
      const traversal = await fetch(`${base}/..%2f..%2fetc%2fpasswd`);
      expect([403, 404]).toContain(traversal.status);
      expect(await traversal.text()).not.toContain(token);
    } finally {
      await server.stop();
    }
  });

  it("validates the Add-project folder and dedupes Windows slash variants (BUG-23)", async () => {
    const { server, state, base, token, dir } = await startTestServer();
    try {
      const headers = { "Content-Type": "application/json", "X-Office-Token": token };
      const post = (p: string) =>
        fetch(`${base}/api/projects`, {
          method: "POST",
          headers,
          body: JSON.stringify({ path: p }),
        });

      // Whitespace only -> 400 with a message.
      const blank = await post("   ");
      expect(blank.status).toBe(400);
      expect(((await blank.json()) as { error?: string }).error).toBeTruthy();

      // A file path (not a folder) -> 400.
      const filePath = path.join(dir, "runtime.json");
      fs.writeFileSync(filePath, "{}");
      const fileRes = await post(filePath);
      expect(fileRes.status).toBe(400);
      expect(((await fileRes.json()) as { error?: string }).error).toContain("folder");

      // Same folder with "\" and "/" must not duplicate the project entry.
      const slashDir = dir.replace(/\\/g, "/");
      const a = await post(dir);
      expect(a.status).toBe(200);
      const b = await post(slashDir);
      expect(b.status).toBe(200);
      const projects = state.getSnapshot().projects.filter((p) =>
        p.name === path.basename(dir)
      );
      expect(projects).toHaveLength(1);
    } finally {
      await server.stop();
    }
  });
});
