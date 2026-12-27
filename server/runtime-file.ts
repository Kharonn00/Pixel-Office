import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface RuntimeInfo {
  port: number;
  pid: number;
  token: string;
  startedAt: number;
}

export function getRuntimeFilePath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.PIXEL_OFFICE_RUNTIME_FILE) {
    return env.PIXEL_OFFICE_RUNTIME_FILE;
  }
  if (env.LOCALAPPDATA) {
    return path.join(env.LOCALAPPDATA, "pixel-office", "runtime.json");
  }
  if (env.PLUGIN_DATA) {
    return path.join(env.PLUGIN_DATA, "runtime.json");
  }
  return path.join(os.tmpdir(), "pixel-office-runtime.json");
}

export function writeRuntimeInfo(filePath: string, info: RuntimeInfo): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify(info);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmpPath, payload, "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup failure
    }
    fs.writeFileSync(filePath, payload, "utf8");
  }
}

export function readRuntimeInfo(filePath: string): RuntimeInfo | null {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<RuntimeInfo>;
    if (
      typeof parsed.port === "number" &&
      typeof parsed.pid === "number" &&
      typeof parsed.token === "string"
    ) {
      return {
        port: parsed.port,
        pid: parsed.pid,
        token: parsed.token,
        startedAt: typeof parsed.startedAt === "number" ? parsed.startedAt : 0,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === "EPERM";
  }
}

export function removeRuntimeInfo(filePath: string, expectedPid?: number): void {
  try {
    if (expectedPid !== undefined) {
      const current = readRuntimeInfo(filePath);
      if (current && current.pid !== expectedPid) return;
    }
    fs.rmSync(filePath, { force: true });
  } catch {
    // ignore
  }
}
