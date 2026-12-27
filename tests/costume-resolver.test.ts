import path from "node:path";
import { describe, expect, it } from "vitest";
import { CostumeResolver } from "../server/costume-resolver.js";

const costumesPath = path.resolve("config", "costumes.json");

describe("costume-resolver", () => {
  it("generates deterministic cute identity from conversationId", () => {
    const resolver = new CostumeResolver(costumesPath);
    const a1 = resolver.resolveCostume({ conversationId: "conv-123" });
    const a2 = resolver.resolveCostume({ conversationId: "conv-123" });
    const b = resolver.resolveCostume({ conversationId: "conv-999" });

    expect(a1.seed).toBe(a2.seed);
    expect(a1.nickname).toBe(a2.nickname);
    expect(a1.seed).not.toBe(b.seed);
  });

  it("matches exact skill, role keywords, and live tool props", () => {
    const resolver = new CostumeResolver(costumesPath);
    const fe = resolver.resolveCostume({
      conversationId: "c-fe",
      skillName: "frontend-design",
      currentTool: "edit_file",
    });
    expect(fe.hat).toBe("beret");
    expect(fe.prop).toBe("wrench");

    const dbg = resolver.resolveCostume({
      conversationId: "c-dbg",
      role: "Database Debugger",
    });
    expect(dbg.hat).toBe("goggles");
    expect(dbg.roleLabel).toBe("Debugger");
  });

  it("creates a distinct procedural fallback badge for brand-new future skills", () => {
    const resolver = new CostumeResolver(costumesPath);
    const future = resolver.resolveCostume({
      conversationId: "c-future",
      skillName: "quantum-shader-wizard",
    });

    expect(future.isFallbackSkillBadge).toBe(true);
    expect(future.outfit).toBe("cape");
    expect(future.badgeColor).toMatch(/^#[0-9A-F]{6}$/i);
    expect(future.roleLabel.toLowerCase()).toContain("quantum");
  });
});
