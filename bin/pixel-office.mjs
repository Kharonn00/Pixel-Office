import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const serverEntry = path.join(rootDir, "dist", "server", "index.js");

if (!fs.existsSync(serverEntry)) {
  console.error("Pixel Office is not built yet. Run: npm run build");
  process.exit(1);
}

const port = Number(process.env.PIXEL_OFFICE_PORT ?? "4789");
const noOpen = process.argv.includes("--no-open");

const child = spawn(process.execPath, [serverEntry], {
  cwd: rootDir,
  stdio: "inherit",
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});

async function waitAndOpen() {
  if (noOpen) return;
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) {
        if (process.platform === "win32") {
          spawn("cmd", ["/c", "start", "", url], {
            detached: true,
            stdio: "ignore",
            windowsHide: true,
          }).unref();
        } else if (process.platform === "darwin") {
          spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
        } else {
          spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
        }
        return;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}

void waitAndOpen();
