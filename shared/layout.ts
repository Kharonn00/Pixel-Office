export const TILE_SIZE = 32;
export const GRID_COLS = 40;
export const GRID_ROWS = 26;

export interface TilePoint {
  x: number;
  y: number;
}

export interface SuiteGeometry {
  suiteIndex: number;
  id: string;
  bounds: { x: number; y: number; w: number; h: number };
  door: TilePoint;
  desks: TilePoint[];
}

export const FRONT_DOOR_POINT: TilePoint = { x: 19, y: 24 };
export const ELEVATOR_POINT: TilePoint = { x: 4, y: 22 };

export const MANAGER_OFFICE_BOUNDS = { x: 2, y: 2, w: 12, h: 7 };
export const MANAGER_DOOR_POINT: TilePoint = { x: 8, y: 8 };
export const MANAGER_DESK_POINT: TilePoint = { x: 7, y: 5 };

export const BREAK_ROOM_F1_BOUNDS = { x: 26, y: 2, w: 12, h: 7 };
/**
 * Clear cafe floor spots (no furniture, no door tiles). 8 spots cover a full
 * F1 shift finishing at once.
 */
export const BREAK_ROOM_F1_SPOTS: TilePoint[] = [
  { x: 28, y: 5 },
  { x: 29, y: 5 },
  { x: 30, y: 5 },
  { x: 35, y: 4 },
  { x: 35, y: 5 },
  { x: 31, y: 6 },
  { x: 33, y: 6 },
  { x: 36, y: 6 },
];

export const BREAK_ROOM_UPPER_BOUNDS = { x: 26, y: 18, w: 12, h: 6 };
/** Clear cafe floor spots for upper floors. */
export const BREAK_ROOM_UPPER_SPOTS: TilePoint[] = [
  { x: 27, y: 21 },
  { x: 28, y: 21 },
  { x: 29, y: 21 },
  { x: 35, y: 20 },
  { x: 35, y: 21 },
  { x: 33, y: 22 },
];

/**
 * 4 Suites x 4 Desks = 16 worker desks on Floor 1 (HQ).
 * Hallways run at y = 9..10, y = 16..17, x = 19..20.
 */
export const F1_SUITES: SuiteGeometry[] = [
  {
    suiteIndex: 0,
    id: "f1-suite-0",
    bounds: { x: 2, y: 10, w: 16, h: 6 },
    door: { x: 10, y: 10 },
    desks: [
      { x: 5, y: 12 },
      { x: 9, y: 12 },
      { x: 13, y: 12 },
      { x: 5, y: 14 },
    ],
  },
  {
    suiteIndex: 1,
    id: "f1-suite-1",
    bounds: { x: 22, y: 10, w: 16, h: 6 },
    door: { x: 30, y: 10 },
    desks: [
      { x: 25, y: 12 },
      { x: 29, y: 12 },
      { x: 33, y: 12 },
      { x: 25, y: 14 },
    ],
  },
  {
    suiteIndex: 2,
    id: "f1-suite-2",
    bounds: { x: 2, y: 17, w: 16, h: 6 },
    door: { x: 10, y: 17 },
    desks: [
      { x: 5, y: 19 },
      { x: 9, y: 19 },
      { x: 13, y: 19 },
      { x: 13, y: 21 },
    ],
  },
  {
    suiteIndex: 3,
    id: "f1-suite-3",
    bounds: { x: 22, y: 17, w: 16, h: 6 },
    door: { x: 30, y: 17 },
    desks: [
      { x: 25, y: 19 },
      { x: 29, y: 19 },
      { x: 33, y: 19 },
      { x: 33, y: 21 },
    ],
  },
];

/**
 * 5 Suites x 4 Desks = 20 worker desks per Upper Floor (F2, F3, ...).
 */
export const UPPER_SUITES: SuiteGeometry[] = [
  {
    suiteIndex: 0,
    id: "upper-suite-0",
    bounds: { x: 2, y: 2, w: 11, h: 6 },
    door: { x: 7, y: 7 },
    desks: [
      { x: 4, y: 4 },
      { x: 9, y: 4 },
      { x: 4, y: 6 },
      { x: 9, y: 6 },
    ],
  },
  {
    suiteIndex: 1,
    id: "upper-suite-1",
    bounds: { x: 15, y: 2, w: 11, h: 6 },
    door: { x: 20, y: 7 },
    desks: [
      { x: 17, y: 4 },
      { x: 22, y: 4 },
      { x: 17, y: 6 },
      { x: 22, y: 6 },
    ],
  },
  {
    suiteIndex: 2,
    id: "upper-suite-2",
    bounds: { x: 27, y: 2, w: 11, h: 6 },
    door: { x: 32, y: 7 },
    desks: [
      { x: 29, y: 4 },
      { x: 34, y: 4 },
      { x: 29, y: 6 },
      { x: 34, y: 6 },
    ],
  },
  {
    suiteIndex: 3,
    id: "upper-suite-3",
    bounds: { x: 2, y: 10, w: 16, h: 6 },
    door: { x: 10, y: 10 },
    desks: [
      { x: 5, y: 12 },
      { x: 9, y: 12 },
      { x: 13, y: 12 },
      { x: 5, y: 14 },
    ],
  },
  {
    suiteIndex: 4,
    id: "upper-suite-4",
    bounds: { x: 22, y: 10, w: 16, h: 6 },
    door: { x: 30, y: 10 },
    desks: [
      { x: 25, y: 12 },
      { x: 29, y: 12 },
      { x: 33, y: 12 },
      { x: 25, y: 14 },
    ],
  },
];

export function getSuitesForFloor(floorIndex: number): SuiteGeometry[] {
  return floorIndex === 0 ? F1_SUITES : UPPER_SUITES;
}

/**
 * Floor 1 uses its own north-foyer elevator tile so it never overlaps the
 * Suite 2 carpet/wall/plant. Upper floors keep the bottom-left elevator.
 */
export const ELEVATOR_POINT_F1: TilePoint = { x: 19, y: 5 };

export function getElevatorPointForFloor(floorIndex: number): TilePoint {
  return floorIndex === 0 ? ELEVATOR_POINT_F1 : ELEVATOR_POINT;
}

export function getBreakSpotsForFloor(floorIndex: number): TilePoint[] {
  return floorIndex === 0 ? BREAK_ROOM_F1_SPOTS : BREAK_ROOM_UPPER_SPOTS;
}

export function getBreakRoomBoundsForFloor(floorIndex: number): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  return floorIndex === 0 ? BREAK_ROOM_F1_BOUNDS : BREAK_ROOM_UPPER_BOUNDS;
}

export function getSpawnPointForFloor(floorIndex: number): TilePoint {
  return floorIndex === 0 ? FRONT_DOOR_POINT : ELEVATOR_POINT;
}

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Solid interior furniture footprints in logical pixels.
 * Mirrors the drawing geometry in web/src/canvas/tilemap.ts so that
 * pathfinding and rendering agree on what blocks movement.
 */
export function getFurnitureRectsPx(floorIndex: number): PixelRect[] {
  const rects: PixelRect[] = [];
  const TS = TILE_SIZE;

  const breakRoomFurniture = (rx: number, ry: number): void => {
    // Espresso counter (92x25 at ((rx+2)*TS, (ry+1)*TS + 8))
    rects.push({ x: (rx + 2) * TS, y: (ry + 1) * TS + 8, w: 92, h: 25 });
    // Tufted sofa (76x29 at ((rx+6)*TS + 8, (ry+2)*TS + 6))
    rects.push({ x: (rx + 6) * TS + 8, y: (ry + 2) * TS + 6, w: 76, h: 29 });
  };
  const plant = (tx: number, ty: number): void => {
    // Monstera foliage + pot (20x26 at (tx*TS + 6, ty*TS + 2))
    rects.push({ x: tx * TS + 6, y: ty * TS + 2, w: 20, h: 26 });
  };

  if (floorIndex === 0) {
    // Manager office: executive desk, whiteboard, bookshelf, plant
    rects.push({
      x: MANAGER_DESK_POINT.x * TS - 22,
      y: MANAGER_DESK_POINT.y * TS - 26,
      w: 76,
      h: 28,
    });
    rects.push({
      x: (MANAGER_OFFICE_BOUNDS.x + 2) * TS,
      y: (MANAGER_OFFICE_BOUNDS.y + 1) * TS + 4,
      w: 62,
      h: 20,
    });
    rects.push({
      x: (MANAGER_OFFICE_BOUNDS.x + 6) * TS + 6,
      y: (MANAGER_OFFICE_BOUNDS.y + 1) * TS + 2,
      w: 44,
      h: 22,
    });
    plant(MANAGER_OFFICE_BOUNDS.x + 10, MANAGER_OFFICE_BOUNDS.y + 2);
    breakRoomFurniture(BREAK_ROOM_F1_BOUNDS.x, BREAK_ROOM_F1_BOUNDS.y);
    plant(FRONT_DOOR_POINT.x - 2, FRONT_DOOR_POINT.y - 1);
    plant(FRONT_DOOR_POINT.x + 3, FRONT_DOOR_POINT.y - 1);
  } else {
    breakRoomFurniture(BREAK_ROOM_UPPER_BOUNDS.x, BREAK_ROOM_UPPER_BOUNDS.y);
  }

  for (const suite of getSuitesForFloor(floorIndex)) {
    for (const desk of suite.desks) {
      // Worker desk body: (58x25) at (desk.x*TS - 14, desk.y*TS - 24)
      rects.push({ x: desk.x * TS - 14, y: desk.y * TS - 24, w: 58, h: 25 });
    }
    plant(suite.bounds.x + 1, suite.bounds.y + suite.bounds.h - 2);
  }

  return rects;
}
