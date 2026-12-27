import { describe, expect, it } from "vitest";
import {
  BREAK_ROOM_F1_SPOTS,
  BREAK_ROOM_UPPER_SPOTS,
  ELEVATOR_POINT,
  F1_SUITES,
  FRONT_DOOR_POINT,
  MANAGER_DESK_POINT,
  UPPER_SUITES,
  getBreakSpotsForFloor,
  getElevatorPointForFloor,
  getSpawnPointForFloor,
  TILE_SIZE,
} from "../shared/layout.js";
import { buildWalkableGrid, findPath } from "../web/src/canvas/pathfinding.js";

describe("pathfinding", () => {
  it("routes from Front Door to Manager Office and every F1 suite desk", () => {
    const grid = buildWalkableGrid(0);

    const mgrPath = findPath(grid, FRONT_DOOR_POINT, MANAGER_DESK_POINT);
    expect(mgrPath.length).toBeGreaterThan(2);
    expect(mgrPath[mgrPath.length - 1]).toEqual(MANAGER_DESK_POINT);

    for (const suite of F1_SUITES) {
      for (const desk of suite.desks) {
        const path = findPath(grid, FRONT_DOOR_POINT, desk);
        expect(path.length).toBeGreaterThan(2);
        expect(path[path.length - 1]).toEqual(desk);
      }
    }

    for (const spot of BREAK_ROOM_F1_SPOTS) {
      const path = findPath(grid, FRONT_DOOR_POINT, spot);
      expect(path.length).toBeGreaterThan(2);
      expect(path[path.length - 1]).toEqual(spot);
    }
  });

  it("routes from Elevator to every Upper Floor suite desk and Break Room spot", () => {
    const grid = buildWalkableGrid(1);

    for (const suite of UPPER_SUITES) {
      for (const desk of suite.desks) {
        const path = findPath(grid, ELEVATOR_POINT, desk);
        expect(path.length).toBeGreaterThan(2);
        expect(path[path.length - 1]).toEqual(desk);
      }
    }

    for (const spot of BREAK_ROOM_UPPER_SPOTS) {
      const path = findPath(grid, ELEVATOR_POINT, spot);
      expect(path.length).toBeGreaterThan(2);
      expect(path[path.length - 1]).toEqual(spot);
    }
  });

  it("blocks interior furniture, keeps seats reachable and paths off desks/sofas/counters (BUG-11)", () => {
    for (const floorIndex of [0, 1]) {
      const grid = buildWalkableGrid(floorIndex);
      const spawn = getSpawnPointForFloor(floorIndex);
      const suites = floorIndex === 0 ? F1_SUITES : UPPER_SUITES;

      // Desk tables (one tile above the chair) are solid.
      for (const suite of suites) {
        for (const desk of suite.desks) {
          expect(grid[desk.y - 1]?.[desk.x]).toBe(false);
          expect(grid[desk.y]?.[desk.x]).toBe(true);
          const path = findPath(grid, spawn, desk);
          expect(path[path.length - 1]).toEqual(desk);
        }
      }

      if (floorIndex === 0) {
        // F1 espresso counter and sofa tiles are solid.
        expect(grid[3][29]).toBe(false);
        expect(grid[4][33]).toBe(false);
      } else {
        expect(grid[19][29]).toBe(false);
        expect(grid[20][33]).toBe(false);
      }

      // No break-room spot sits on a furniture tile, and all spots are unique.
      const spots = getBreakSpotsForFloor(floorIndex);
      expect(new Set(spots.map((s) => `${s.x},${s.y}`)).size).toBe(spots.length);
      for (const spot of spots) {
        expect(grid[spot.y][spot.x]).toBe(true);
      }
    }
  });

  it("keeps every spawned path off furniture tiles", () => {
    for (const floorIndex of [0, 1]) {
      const grid = buildWalkableGrid(floorIndex);
      const spawn = getSpawnPointForFloor(floorIndex);
      const suites = floorIndex === 0 ? F1_SUITES : UPPER_SUITES;
      for (const suite of suites) {
        for (const desk of suite.desks) {
          const path = findPath(grid, spawn, desk);
          for (let i = 0; i < path.length - 1; i++) {
            const t = path[i];
            const isDeskTable = suites.some((s) =>
              s.desks.some((d) => d.x === t.x && d.y - 1 === t.y)
            );
            expect(isDeskTable).toBe(false);
          }
        }
      }
    }
  });

  it("places the Floor 1 elevator in an unobstructed hallway tile (BUG-12)", () => {
    const grid = buildWalkableGrid(0);
    const f1Elevator = getElevatorPointForFloor(0);
    expect(grid[f1Elevator.y][f1Elevator.x]).toBe(true);

    // Drawn elevator footprint (64x46 px) must not overlap any F1 suite rect.
    const elev = {
      x: f1Elevator.x * TILE_SIZE - 16,
      y: f1Elevator.y * TILE_SIZE - 8,
      w: 64,
      h: 46,
    };
    for (const suite of F1_SUITES) {
      const rect = {
        x: suite.bounds.x * TILE_SIZE,
        y: suite.bounds.y * TILE_SIZE,
        w: suite.bounds.w * TILE_SIZE,
        h: suite.bounds.h * TILE_SIZE,
      };
      const overlaps =
        elev.x < rect.x + rect.w &&
        elev.x + elev.w > rect.x &&
        elev.y < rect.y + rect.h &&
        elev.y + elev.h > rect.y;
      expect(overlaps).toBe(false);
    }

    // Upper floors keep their original bottom-left elevator tile.
    expect(getElevatorPointForFloor(1)).toEqual(ELEVATOR_POINT);
  });
});
