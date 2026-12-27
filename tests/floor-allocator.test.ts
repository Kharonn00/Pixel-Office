import { describe, expect, it } from "vitest";
import { FloorAllocator } from "../server/floor-allocator.js";

describe("floor-allocator", () => {
  it("starts with Floor 1 and groups same-project agents in the same suite", () => {
    const allocator = new FloorAllocator();
    expect(allocator.getFloors()).toHaveLength(1);

    const mgr = allocator.assignDesk("mgr-1", "proj-a", "Deadhook", "manager");
    expect(mgr.floorIndex).toBe(0);
    expect(mgr.suiteId).toBe("f1-manager");

    const w1 = allocator.assignDesk("w1", "proj-a", "Deadhook", "subagent");
    const w2 = allocator.assignDesk("w2", "proj-a", "Deadhook", "subagent");
    expect(w1.floorIndex).toBe(0);
    expect(w2.floorIndex).toBe(0);
    expect(w1.suiteId).toBe(w2.suiteId);
    expect(`${w1.tileX},${w1.tileY}`).not.toBe(`${w2.tileX},${w2.tileY}`);
  });

  it("scales dynamically past 50 agents across multiple floors with unique desks", () => {
    const allocator = new FloorAllocator();
    const seenCoords = new Set<string>();

    for (let i = 0; i < 55; i++) {
      const proj = `proj-${i % 4}`;
      const desk = allocator.assignDesk(`agent-${i}`, proj, `Project ${i % 4}`, "subagent");
      const key = `${desk.floorIndex}:${desk.tileX},${desk.tileY}`;
      expect(seenCoords.has(key)).toBe(false);
      seenCoords.add(key);
    }

    const floors = allocator.getFloors();
    // F1 holds 16 worker desks, F2 holds 20, F3 holds 20 => 56 total capacity -> 3 floors
    expect(floors.length).toBeGreaterThanOrEqual(3);
  });

  it("releases desks and collapses trailing empty upper floors", () => {
    const allocator = new FloorAllocator();
    for (let i = 0; i < 20; i++) {
      allocator.assignDesk(`a-${i}`, "p1", "P1", "subagent");
    }
    expect(allocator.getFloors().length).toBe(2);

    for (let i = 16; i < 20; i++) {
      allocator.releaseDesk(`a-${i}`);
    }
    expect(allocator.getFloors().length).toBe(1);
  });

  it("recomputes suite signage from remaining occupants after overflow departs (BUG-26)", () => {
    const allocator = new FloorAllocator();
    allocator.assignDesk("a-0", "proj-a", "ProjA", "subagent");
    allocator.assignDesk("a-1", "proj-a", "ProjA", "subagent");
    for (let i = 0; i < 4; i++) allocator.assignDesk(`b-${i}`, "proj-b", "ProjB", "subagent");
    for (let i = 0; i < 4; i++) allocator.assignDesk(`c-${i}`, "proj-c", "ProjC", "subagent");
    for (let i = 0; i < 4; i++) allocator.assignDesk(`d-${i}`, "proj-d", "ProjD", "subagent");

    // ProjE overflows into ProjA's suite (it has free desks).
    const e0 = allocator.assignDesk("e-0", "proj-e", "ProjE", "subagent");
    expect(e0.suiteId).toBe("f1-suite-0");

    // ProjA leaves: the suite is now occupied only by ProjE.
    allocator.releaseDesk("a-0");
    allocator.releaseDesk("a-1");

    const suite = allocator
      .getFloors()[0]
      .suites.find((s) => s.suiteId === "f1-suite-0");
    expect(suite?.occupiedCount).toBe(1);
    expect(suite?.projectName).toBe("ProjE");
  });
});
