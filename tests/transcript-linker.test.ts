import { describe, expect, it } from "vitest";
import {
  matchPendingSpawn,
  normalizeWorkspacePath,
  type PendingSpawn,
} from "../server/transcript-linker.js";

describe("transcript-linker pending spawns (BUG-22)", () => {
  it("prunes expired pendingSpawns instead of leaving them forever", () => {
    const pending: PendingSpawn[] = [];
    for (let i = 0; i < 50; i++) {
      pending.push({
        parentId: `p-${i}`,
        role: "Subagent",
        workspacePaths: ["C:\\proj\\A"],
        timestamp: 1000,
      });
    }
    const matched = matchPendingSpawn(pending, ["C:\\proj\\A"], 7000);
    expect(matched).toBeUndefined();
    expect(pending).toHaveLength(0);
  });

  it("matches and consumes a fresh pending spawn", () => {
    const pending: PendingSpawn[] = [
      {
        parentId: "p1",
        role: "Database Debugger",
        workspacePaths: ["C:\\proj\\A"],
        timestamp: 1000,
      },
    ];
    const matched = matchPendingSpawn(pending, ["C:\\proj\\A"], 3000);
    expect(matched?.parentId).toBe("p1");
    expect(pending).toHaveLength(0);
  });

  it("normalizes Windows backslashes and forward slashes to one project id (BUG-23)", () => {
    expect(normalizeWorkspacePath("C:\\Users\\A2\\Documents\\Pixel-Office\\")).toBe(
      normalizeWorkspacePath("c:/users/a2/documents/pixel-office")
    );
    // Mixed-slash pending spawn still matches the workspace.
    const pending: PendingSpawn[] = [
      {
        parentId: "p2",
        role: "Subagent",
        workspacePaths: ["C:\\Users\\A2\\Proj\\Model"],
        timestamp: 1000,
      },
    ];
    const matched = matchPendingSpawn(pending, ["C:/Users/A2/Proj/Model"], 2000);
    expect(matched?.parentId).toBe("p2");
  });
});
