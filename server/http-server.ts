import { type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import type {
  HookPayload,
  ManagerMessage,
  ManagerSession,
  PermissionMode,
  WsServerMessage,
} from "../shared/types.js";
import {
  compactAgyConversation,
  fetchAgyAgents,
  fetchAgyConversations,
  fetchAgyModels,
  fetchAgyUsageJson,
  getDefaultSkillDirs,
  runManagerTurn,
  scanSkillsFromDisk,
} from "./agy-bridge.js";
import { OfficeState, HookPayloadError } from "./office-state.js";
import { executeSlashCommand } from "./slash-commands.js";
import {
  getRuntimeFilePath,
  removeRuntimeInfo,
  writeRuntimeInfo,
} from "./runtime-file.js";

export interface OfficeHttpServerOptions {
  officeState: OfficeState;
  port?: number;
  runtimeFilePath?: string;
  webDistDir?: string;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

/** Hard cap for JSON request bodies. Prevents unbounded memory growth. */
const MAX_JSON_BODY_BYTES = 1024 * 1024;

/** Error that carries an HTTP status code for the top-level error responder. */
class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class OfficeHttpServer {
  private server: http.Server;
  private wss: WebSocketServer;
  private officeState: OfficeState;
  private port: number;
  private runtimeFilePath: string;
  private webDistDir: string;
  private token: string;
  private activeManagerProcs = new Map<string, Set<ChildProcess>>();
  private onOfficeWs: (msg: WsServerMessage) => void;

  constructor(opts: OfficeHttpServerOptions) {
    this.officeState = opts.officeState;
    this.port = opts.port ?? 4789;
    this.runtimeFilePath = opts.runtimeFilePath ?? getRuntimeFilePath();
    this.webDistDir = opts.webDistDir ?? path.resolve("dist", "web");
    this.token = crypto.randomBytes(24).toString("hex");

    this.server = http.createServer((req, res) => {
      // Top-level catch: a rejected handler must never crash the process.
      this.handleRequest(req, res).catch((err: unknown) => {
        this.respondToError(res, err);
      });
    });

    this.wss = new WebSocketServer({ noServer: true });
    this.server.on("upgrade", (req, socket, head) => {
      const origin = req.headers.origin;
      if (
        origin &&
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)
      ) {
        socket.destroy();
        return;
      }
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      if (
        reqUrl.pathname !== "/ws" ||
        reqUrl.searchParams.get("token") !== this.token
      ) {
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit("connection", ws);
        ws.send(
          JSON.stringify({
            type: "snapshot",
            payload: this.officeState.getSnapshot(),
          } satisfies WsServerMessage)
        );
      });
    });

    this.onOfficeWs = (msg: WsServerMessage) => {
      this.broadcast(msg);
    };
    this.officeState.on("ws", this.onOfficeWs);
  }

  private broadcast(msg: WsServerMessage): void {
    const raw = JSON.stringify(msg);
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    }
  }

  private isAuthorized(req: http.IncomingMessage): boolean {
    const header = req.headers["x-office-token"];
    return typeof header === "string" && header === this.token;
  }

  private async readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
    const declared = Number(req.headers["content-length"] ?? "0");
    if (Number.isFinite(declared) && declared > MAX_JSON_BODY_BYTES) {
      throw new HttpError(413, "Request body too large.");
    }

    const chunks: Buffer[] = [];
    let total = 0;
    let tooLarge = false;
    for await (const chunk of req) {
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      total += buf.length;
      if (total > MAX_JSON_BODY_BYTES) {
        // Keep draining the stream so the 413 response can be delivered.
        tooLarge = true;
        chunks.length = 0;
        continue;
      }
      if (!tooLarge) chunks.push(buf);
    }
    if (tooLarge) {
      throw new HttpError(413, "Request body too large.");
    }

    const text = Buffer.concat(chunks).toString("utf8");
    if (!text.trim()) return {} as T;
    const parsed = JSON.parse(text) as unknown;
    if (!isPlainObject(parsed)) {
      throw new HttpError(400, "Request body must be a JSON object.");
    }
    return parsed as T;
  }

  private sendJson(
    res: http.ServerResponse,
    status: number,
    data: unknown
  ): void {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
  }

  private respondToError(res: http.ServerResponse, err: unknown): void {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (err instanceof HttpError) {
      this.sendJson(res, err.status, { error: err.message });
      return;
    }
    if (err instanceof HookPayloadError) {
      this.sendJson(res, 400, { error: err.message });
      return;
    }
    if (err instanceof SyntaxError || err instanceof URIError) {
      this.sendJson(res, 400, { error: "Malformed request." });
      return;
    }
    this.sendJson(res, 500, { error: "Internal server error." });
  }

  private trackManagerProc(convId: string, child: ChildProcess): void {
    let set = this.activeManagerProcs.get(convId);
    if (!set) {
      set = new Set<ChildProcess>();
      this.activeManagerProcs.set(convId, set);
    }
    set.add(child);
  }

  private moveManagerProcs(oldId: string, newId: string): void {
    if (oldId === newId) return;
    const set = this.activeManagerProcs.get(oldId);
    if (!set) return;
    this.activeManagerProcs.delete(oldId);
    const target = this.activeManagerProcs.get(newId);
    if (target) {
      for (const proc of set) target.add(proc);
    } else {
      this.activeManagerProcs.set(newId, set);
    }
  }

  private killManagerProcs(convId: string): void {
    const set = this.activeManagerProcs.get(convId);
    if (!set) return;
    for (const proc of set) {
      if (!proc.killed) proc.kill();
    }
    this.activeManagerProcs.delete(convId);
  }

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;

    if (req.method === "GET" && pathname === "/api/health") {
      this.sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        port: this.port,
        agentsCount: this.officeState.getSnapshot().agents.length,
      });
      return;
    }

    if (pathname.startsWith("/api/")) {
      if (!this.isAuthorized(req)) {
        this.sendJson(res, 401, { error: "Unauthorized" });
        return;
      }

      if (req.method === "GET" && pathname === "/api/state") {
        this.sendJson(res, 200, this.officeState.getSnapshot());
        return;
      }

      if (req.method === "GET" && pathname === "/api/conversations") {
        const conversations = await fetchAgyConversations(20);
        this.sendJson(res, 200, { conversations });
        return;
      }

      if (req.method === "POST" && pathname === "/api/hook") {
        const payload = await this.readJsonBody<HookPayload>(req);
        const hookRes = await this.officeState.handleHook(payload);
        this.sendJson(res, 200, hookRes);
        return;
      }

      if (req.method === "POST" && pathname === "/api/afk") {
        const body = await this.readJsonBody<{ enabled?: boolean }>(req);
        this.officeState.setAfkEnabled(Boolean(body.enabled));
        this.sendJson(res, 200, { afkEnabled: Boolean(body.enabled) });
        return;
      }

      if (req.method === "POST" && pathname === "/api/projects") {
        const body = await this.readJsonBody<{ path?: unknown }>(req);
        const dirPath = typeof body.path === "string" ? body.path.trim() : "";
        if (!dirPath) {
          this.sendJson(res, 400, { error: "Folder path is required." });
          return;
        }
        let stat: fs.Stats;
        try {
          stat = fs.statSync(dirPath);
        } catch {
          this.sendJson(res, 400, { error: "Project directory not found." });
          return;
        }
        if (!stat.isDirectory()) {
          this.sendJson(res, 400, {
            error: "Path must be a folder, not a file.",
          });
          return;
        }
        const project = this.officeState.addProject(dirPath);
        this.sendJson(res, 200, { project });
        return;
      }

      if (req.method === "POST" && pathname === "/api/models/refresh") {
        const [models, agents] = await Promise.all([
          fetchAgyModels(),
          fetchAgyAgents(),
        ]);
        const projectPaths = this.officeState
          .getSnapshot()
          .projects.map((p) => p.path);
        const diskSkills = scanSkillsFromDisk(getDefaultSkillDirs(projectPaths));
        const skills = [...agents, ...diskSkills];
        if (models.length > 0) this.officeState.setModels(models);
        this.officeState.setSkills(skills);
        this.sendJson(res, 200, { models, skills });
        return;
      }

      if (req.method === "POST" && pathname === "/api/demo") {
        const body = await this.readJsonBody<{ action?: string }>(req);
        switch (body.action) {
          case "spawn5":
            this.officeState.spawnDemoAgents(5);
            break;
          case "spawn50":
            this.officeState.spawnDemoAgents(50);
            break;
          case "trigger_loop":
            this.officeState.triggerDemoLoop();
            break;
          case "finish_one":
            this.officeState.finishOneDemoAgent();
            break;
          case "clear":
            this.officeState.clearDemoAgents();
            break;
        }
        this.sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === "POST" && pathname === "/api/manager/send") {
        const body = await this.readJsonBody<{
          projectPath: string;
          conversationId?: string;
          prompt: string;
          model: string;
          effort?: string;
          mode?: PermissionMode;
        }>(req);

        if (!body.prompt?.trim()) {
          this.sendJson(res, 400, { error: "Prompt is required." });
          return;
        }

        const convId = body.conversationId || crypto.randomUUID();
        const project = this.officeState.addProject(
          body.projectPath || process.cwd()
        );
        const mode: PermissionMode = body.mode ?? "accept-edits";
        const effort = body.effort ?? "default";
        const snapshot = this.officeState.getSnapshot();

        const slash = await executeSlashCommand(body.prompt.trim(), {
          conversationId: body.conversationId,
          currentModel: body.model,
          currentEffort: effort,
          currentMode: mode,
          models: snapshot.models,
          skills: snapshot.skills,
          compactConversation: compactAgyConversation,
          fetchUsage: fetchAgyUsageJson,
          listConversations: () => fetchAgyConversations(20),
        });

        if (slash.handled) {
          if (slash.uiAction?.type === "clear_thread") {
            this.sendJson(res, 200, { cleared: true, slashResult: slash });
            return;
          }

          const targetConvId =
            slash.uiAction?.type === "resume_thread" && slash.uiAction.value
              ? slash.uiAction.value
              : convId;

          let session = this.officeState.getManagerSession(targetConvId);
          if (!session) {
            session = {
              conversationId: targetConvId,
              projectPath: project.path,
              projectName: project.name,
              title:
                slash.uiAction?.title ||
                (slash.uiAction?.type === "resume_thread"
                  ? "Resumed Thread"
                  : "Office Console"),
              model:
                slash.uiAction?.type === "set_model" && slash.uiAction.value
                  ? slash.uiAction.value
                  : body.model,
              effort:
                slash.uiAction?.type === "set_effort" && slash.uiAction.value
                  ? slash.uiAction.value
                  : effort,
              mode:
                slash.uiAction?.type === "set_mode" && slash.uiAction.value
                  ? (slash.uiAction.value as PermissionMode)
                  : mode,
              running: false,
              messages: [],
            };
            this.officeState.registerManagerSession(session);
          }

          const cmdMsg: ManagerMessage = {
            id: crypto.randomUUID(),
            role: "user",
            text: body.prompt.trim(),
            timestamp: Date.now(),
            model: session.model,
            effort: session.effort,
          };
          const replyMsg: ManagerMessage = {
            id: crypto.randomUUID(),
            role: "system",
            text: slash.replyText,
            timestamp: Date.now(),
            streaming: false,
          };
          session.messages.push(cmdMsg, replyMsg);

          this.broadcast({
            type: "manager_done",
            payload: {
              conversationId: targetConvId,
              messageId: replyMsg.id,
              session,
            },
          });

          this.sendJson(res, 200, {
            conversationId: targetConvId,
            session,
            slashResult: slash,
          });
          return;
        }

        let session = this.officeState.getManagerSession(convId);
        if (session?.running) {
          this.sendJson(res, 409, {
            error: "This Manager thread is already running a turn.",
          });
          return;
        }
        if (!session) {
          session = {
            conversationId: convId,
            projectPath: project.path,
            projectName: project.name,
            title: body.prompt.trim().slice(0, 42),
            model: body.model,
            effort,
            mode,
            running: true,
            messages: [],
          };
          this.officeState.registerManagerSession(session);
        }

        session.model = body.model;
        session.effort = effort;
        session.mode = mode;
        session.running = true;

        const userMsg: ManagerMessage = {
          id: crypto.randomUUID(),
          role: "user",
          text: body.prompt.trim(),
          timestamp: Date.now(),
          model: body.model,
          effort,
        };
        const assistantMsg: ManagerMessage = {
          id: crypto.randomUUID(),
          role: "assistant",
          text: "",
          timestamp: Date.now(),
          model: body.model,
          effort,
          streaming: true,
        };
        session.messages.push(userMsg, assistantMsg);

        this.sendJson(res, 200, { conversationId: convId, session });

        let activeConvId = convId;
        const activeSession = session;
        void runManagerTurn({
          prompt: body.prompt.trim(),
          model: body.model,
          effort,
          mode,
          resumeId: body.conversationId,
          projectPath: project.path,
          onSpawn: (child) => {
            this.trackManagerProc(activeConvId, child);
          },
          onChunk: (chunk) => {
            if (chunk.conversationId && chunk.conversationId !== activeConvId) {
              const oldId = activeConvId;
              activeConvId = chunk.conversationId;
              this.moveManagerProcs(oldId, activeConvId);
              this.officeState.rekeyManagerSession(oldId, activeConvId);
            }
            if (chunk.textDelta) {
              assistantMsg.text += chunk.textDelta;
              this.broadcast({
                type: "manager_chunk",
                payload: {
                  conversationId: activeConvId,
                  messageId: assistantMsg.id,
                  delta: chunk.textDelta,
                },
              });
            }
          },
        })
          .then((result) => {
            assistantMsg.streaming = false;
            if (!assistantMsg.text && result.fullText) {
              assistantMsg.text = result.fullText;
            }
            if (result.conversationId && result.conversationId !== activeConvId) {
              this.officeState.rekeyManagerSession(activeConvId, result.conversationId);
              this.moveManagerProcs(activeConvId, result.conversationId);
              activeConvId = result.conversationId;
            }
            activeSession.running = false;
            this.broadcast({
              type: "manager_done",
              payload: {
                conversationId: activeSession.conversationId,
                messageId: assistantMsg.id,
                session: activeSession,
              },
            });
          })
          .catch((err: unknown) => {
            // A failed agy turn must release the session lock, not crash Node.
            assistantMsg.streaming = false;
            if (!assistantMsg.text) {
              assistantMsg.text = `Manager turn failed: ${
                err instanceof Error ? err.message : String(err)
              }`;
            }
            activeSession.running = false;
            this.broadcast({
              type: "manager_done",
              payload: {
                conversationId: activeSession.conversationId,
                messageId: assistantMsg.id,
                session: activeSession,
              },
            });
          })
          .finally(() => {
            this.activeManagerProcs.delete(activeConvId);
          });
        return;
      }

      const agentActionMatch = pathname.match(
        /^\/api\/agents\/([^/]+)\/(whisper|ask-next|stop)$/
      );
      if (req.method === "POST" && agentActionMatch) {
        const agentId = decodeURIComponent(agentActionMatch[1]);
        const action = agentActionMatch[2];
        if (action === "whisper") {
          const body = await this.readJsonBody<{ text?: string }>(req);
          const ok = this.officeState.queueWhisper(agentId, body.text ?? "");
          this.sendJson(res, ok ? 200 : 404, { ok });
          return;
        }
        if (action === "ask-next") {
          const ok = this.officeState.queueAskMeNext(agentId);
          this.sendJson(res, ok ? 200 : 404, { ok });
          return;
        }
        if (action === "stop") {
          const ok = this.officeState.requestHardStop(agentId);
          this.killManagerProcs(agentId);
          this.sendJson(res, ok ? 200 : 404, { ok });
          return;
        }
      }

      this.sendJson(res, 404, { error: "Not found" });
      return;
    }

    // Serve built web frontend
    if (req.method === "GET") {
      this.serveStaticWeb(pathname, res);
      return;
    }

    res.writeHead(404);
    res.end();
  }

  private serveStaticWeb(pathname: string, res: http.ServerResponse): void {
    const rootResolved = path.resolve(this.webDistDir);
    const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const resolved = path.resolve(rootResolved, rel);
    if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    let target: string | null = null;
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      target = resolved;
    } else {
      const ext = path.extname(rel).toLowerCase();
      const isAssetRequest = rel.startsWith("assets/") || ext !== "";
      if (!isAssetRequest) {
        // Extensionless route -> SPA entry point.
        target = path.join(rootResolved, "index.html");
      }
    }

    if (!target) {
      // Missing asset or /favicon.ico: real 404, never HTML with the token.
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    if (!fs.existsSync(target)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!DOCTYPE html><html lang="en"><body><h1>Pixel Office</h1><p>Frontend not built yet. Run <code>npm run build</code>.</p><meta name="office-token" content="${this.token}"></body></html>`
      );
      return;
    }

    const ext = path.extname(target).toLowerCase();
    const mime = MIME_TYPES[ext] ?? "application/octet-stream";
    let content = fs.readFileSync(target);
    if (path.basename(target) === "index.html") {
      const html = content
        .toString("utf8")
        .replace(
          "</head>",
          `  <meta name="office-token" content="${this.token}">\n  </head>`
        );
      content = Buffer.from(html, "utf8");
    }

    res.writeHead(200, { "Content-Type": mime });
    res.end(content);
  }

  async start(): Promise<{ port: number; token: string }> {
    await new Promise<void>((resolve) => {
      this.server.listen(this.port, "127.0.0.1", resolve);
    });
    const addr = this.server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind TCP port");
    }
    this.port = addr.port;
    this.officeState.setServerPort(this.port);
    this.officeState.startReaper();
    writeRuntimeInfo(this.runtimeFilePath, {
      port: this.port,
      pid: process.pid,
      token: this.token,
      startedAt: Date.now(),
    });
    return { port: this.port, token: this.token };
  }

  async stop(): Promise<void> {
    removeRuntimeInfo(this.runtimeFilePath, process.pid);
    this.officeState.off("ws", this.onOfficeWs);
    this.officeState.dispose();
    for (const procs of this.activeManagerProcs.values()) {
      for (const proc of procs) {
        if (!proc.killed) proc.kill();
      }
    }
    this.activeManagerProcs.clear();
    for (const client of this.wss.clients) {
      client.close();
    }
    await new Promise<void>((resolve) => {
      this.wss.close(() => {
        this.server.close(() => resolve());
      });
    });
  }
}
