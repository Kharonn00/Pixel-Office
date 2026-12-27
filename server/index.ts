import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelOption } from "../shared/types.js";
import {
  fetchAgyAgents,
  fetchAgyModels,
  getDefaultSkillDirs,
  scanSkillsFromDisk,
} from "./agy-bridge.js";
import { OfficeHttpServer } from "./http-server.js";
import { OfficeState } from "./office-state.js";

function findPackageRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i++) {
    if (fs.existsSync(path.join(dir, "plugin.json"))) {
      return dir;
    }
    dir = path.resolve(dir, "..");
  }
  return process.cwd();
}

const FALLBACK_MODELS: ModelOption[] = [
  { id: "gemini-4-neon-high", label: "Gemini Neon (High)", family: "Gemini Neon", tier: "High" },
  { id: "gemini-4-carbon-medium", label: "Gemini Carbon (Medium)", family: "Gemini Carbon", tier: "Medium" },
  { id: "gemini-4-hydrogen-low", label: "Gemini Hydrogen (Low)", family: "Gemini Hydrogen", tier: "Low" },
  { id: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)", family: "Orchestrator", tier: "Neon" },
];

async function main(): Promise<void> {
  const packageRoot = findPackageRoot();
  const costumesPath = path.join(packageRoot, "config", "costumes.json");
  const webDistDir = path.join(packageRoot, "dist", "web");

  const port = Number(process.env.PIXEL_OFFICE_PORT ?? "4789");
  const breakRoomLingerMs = Number(
    process.env.PIXEL_OFFICE_LINGER_MS ?? "45000"
  );

  const initialProjects = [{ id: "workspace", name: path.basename(process.cwd()), path: process.cwd() }];
  const officeState = new OfficeState({
    costumesPath,
    breakRoomLingerMs,
    serverPort: port,
    initialModels: FALLBACK_MODELS,
    initialProjects,
  });

  const server = new OfficeHttpServer({
    officeState,
    port,
    runtimeFilePath: process.env.PIXEL_OFFICE_RUNTIME_FILE,
    webDistDir,
  });

  const info = await server.start();
  console.log(`Pixel Office listening at http://127.0.0.1:${info.port}`);

  // Hydrate models, agents, and skills asynchronously without blocking startup
  void Promise.all([fetchAgyModels(), fetchAgyAgents()])
    .then(([models, agents]) => {
      if (models.length > 0) {
        officeState.setModels(models);
      }
      const diskSkills = scanSkillsFromDisk(
        getDefaultSkillDirs(
          officeState.getSnapshot().projects.map((p) => p.path)
        )
      );
      officeState.setSkills([...agents, ...diskSkills]);
    })
    .catch((err: unknown) => {
      console.error("Pixel Office hydration failed (continuing with defaults):", err);
    });

  const shutdown = async () => {
    await server.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  console.error("Failed to start Pixel Office:", err);
  process.exit(1);
});
