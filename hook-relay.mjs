import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function resolveRuntimePath() {
  if (process.env.PIXEL_OFFICE_RUNTIME_FILE) {
    return process.env.PIXEL_OFFICE_RUNTIME_FILE;
  }
  if (process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "pixel-office", "runtime.json");
  }
  if (process.env.PLUGIN_DATA) {
    return path.join(process.env.PLUGIN_DATA, "runtime.json");
  }
  return path.join(os.tmpdir(), "pixel-office-runtime.json");
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === "EPERM";
  }
}

function failOpen() {
  process.stdout.write("{}\n");
  process.exit(0);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const runtimePath = resolveRuntimePath();
  let info;
  try {
    const raw = fs.readFileSync(runtimePath, "utf8");
    info = JSON.parse(raw);
  } catch {
    failOpen();
    return;
  }

  if (
    !info ||
    typeof info.port !== "number" ||
    typeof info.pid !== "number" ||
    typeof info.token !== "string" ||
    !isPidAlive(info.pid)
  ) {
    failOpen();
    return;
  }

  const stdinText = await readStdin();
  if (!stdinText.trim()) {
    failOpen();
    return;
  }

  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/api/hook`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Office-Token": info.token,
      },
      body: stdinText,
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) {
      failOpen();
      return;
    }
    const text = await res.text();
    JSON.parse(text);
    process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
  } catch {
    failOpen();
  }
}

main().catch(failOpen);
