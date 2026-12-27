import {
  BREAK_ROOM_F1_BOUNDS,
  BREAK_ROOM_UPPER_BOUNDS,
  getFurnitureRectsPx,
  getSuitesForFloor,
  GRID_COLS,
  GRID_ROWS,
  MANAGER_DOOR_POINT,
  MANAGER_OFFICE_BOUNDS,
  TILE_SIZE,
  type TilePoint,
} from "../../../shared/layout.js";

/**
 * Mark interior furniture (desk tables, counters, sofas, plants, bookshelves)
 * as solid. A tile is blocked when the furniture covers the tile center.
 */
function blockFurnitureTiles(grid: boolean[][], floorIndex: number): void {
  for (const rect of getFurnitureRectsPx(floorIndex)) {
    const minX = Math.max(0, Math.floor(rect.x / TILE_SIZE));
    const maxX = Math.min(GRID_COLS - 1, Math.floor((rect.x + rect.w) / TILE_SIZE));
    const minY = Math.max(0, Math.floor(rect.y / TILE_SIZE));
    const maxY = Math.min(GRID_ROWS - 1, Math.floor((rect.y + rect.h) / TILE_SIZE));
    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        const cx = tx * TILE_SIZE + TILE_SIZE / 2;
        const cy = ty * TILE_SIZE + TILE_SIZE / 2;
        if (
          cx >= rect.x &&
          cx <= rect.x + rect.w &&
          cy >= rect.y &&
          cy <= rect.y + rect.h
        ) {
          grid[ty][tx] = false;
        }
      }
    }
  }
}

export function buildWalkableGrid(floorIndex: number): boolean[][] {
  const grid: boolean[][] = Array.from({ length: GRID_ROWS }, (_, y) =>
    Array.from({ length: GRID_COLS }, (__, x) => {
      // Outer perimeter walls
      return x >= 1 && x <= GRID_COLS - 2 && y >= 1 && y <= GRID_ROWS - 2;
    })
  );

  const carveRoomWalls = (
    bounds: { x: number; y: number; w: number; h: number },
    doors: TilePoint[]
  ) => {
    const { x, y, w, h } = bounds;
    for (let cx = x; cx < x + w; cx++) {
      grid[y][cx] = false;
      grid[y + h - 1][cx] = false;
    }
    for (let cy = y; cy < y + h; cy++) {
      grid[cy][x] = false;
      grid[cy][x + w - 1] = false;
    }
    for (const door of doors) {
      if (door.y >= 0 && door.y < GRID_ROWS && door.x >= 0 && door.x < GRID_COLS) {
        grid[door.y][door.x] = true;
        grid[door.y][door.x - 1] = true;
      }
    }
  };

  if (floorIndex === 0) {
    carveRoomWalls(MANAGER_OFFICE_BOUNDS, [MANAGER_DOOR_POINT]);
    carveRoomWalls(BREAK_ROOM_F1_BOUNDS, [{ x: 26, y: 5 }, { x: 31, y: 8 }]);
  } else {
    carveRoomWalls(BREAK_ROOM_UPPER_BOUNDS, [{ x: 26, y: 21 }, { x: 31, y: 18 }]);
  }

  for (const suite of getSuitesForFloor(floorIndex)) {
    carveRoomWalls(suite.bounds, [suite.door]);
    // Ensure desk chair spots remain walkable
    for (const desk of suite.desks) {
      grid[desk.y][desk.x] = true;
    }
  }

  // Interior furniture is solid; 1-tile aisles stay open around every chair.
  blockFurnitureTiles(grid, floorIndex);
  // Seat tiles must stay walkable even if a desk footprint grazes them.
  for (const suite of getSuitesForFloor(floorIndex)) {
    for (const desk of suite.desks) {
      grid[desk.y][desk.x] = true;
    }
  }

  return grid;
}

interface OpenNode {
  x: number;
  y: number;
  g: number;
  f: number;
}

/** Tiny binary min-heap keyed by f-score (keeps A* O(log n) per pop). */
class MinHeap {
  private items: OpenNode[] = [];

  get size(): number {
    return this.items.length;
  }

  push(node: OpenNode): void {
    const items = this.items;
    items.push(node);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent].f <= items[i].f) break;
      const tmp = items[parent];
      items[parent] = items[i];
      items[i] = tmp;
      i = parent;
    }
  }

  pop(): OpenNode | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop() as OpenNode;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < items.length && items[l].f < items[smallest].f) smallest = l;
        if (r < items.length && items[r].f < items[smallest].f) smallest = r;
        if (smallest === i) break;
        const tmp = items[smallest];
        items[smallest] = items[i];
        items[i] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

export function findPath(
  grid: boolean[][],
  start: TilePoint,
  goal: TilePoint
): TilePoint[] {
  if (start.x === goal.x && start.y === goal.y) {
    return [{ ...goal }];
  }

  const key = (x: number, y: number) => `${x},${y}`;
  const startH = Math.abs(goal.x - start.x) + Math.abs(goal.y - start.y);
  const open = new MinHeap();
  open.push({ x: start.x, y: start.y, g: 0, f: startH });
  const cameFrom = new Map<string, TilePoint>();
  const gScore = new Map<string, number>([[key(start.x, start.y), 0]]);
  const closed = new Set<string>();

  const dirs: TilePoint[] = [
    { x: 1, y: 0 },
    { x: -1, y: 0 },
    { x: 0, y: 1 },
    { x: 0, y: -1 },
  ];

  while (open.size > 0) {
    const current = open.pop()!;
    const currKey = key(current.x, current.y);
    if (closed.has(currKey)) continue;
    // Skip stale heap entries superseded by a cheaper path.
    if (current.g > (gScore.get(currKey) ?? Infinity)) continue;

    if (current.x === goal.x && current.y === goal.y) {
      const path: TilePoint[] = [];
      let trace: TilePoint | undefined = { x: goal.x, y: goal.y };
      while (trace) {
        path.unshift(trace);
        trace = cameFrom.get(key(trace.x, trace.y));
      }
      return path;
    }

    closed.add(currKey);

    for (const d of dirs) {
      const nx = current.x + d.x;
      const ny = current.y + d.y;
      if (ny < 0 || ny >= grid.length || nx < 0 || nx >= grid[0].length) {
        continue;
      }
      const isGoal = nx === goal.x && ny === goal.y;
      if (!grid[ny][nx] && !isGoal) continue;

      const nKey = key(nx, ny);
      if (closed.has(nKey)) continue;

      const tentativeG = current.g + 1;
      const prevG = gScore.get(nKey);
      if (prevG === undefined || tentativeG < prevG) {
        cameFrom.set(nKey, { x: current.x, y: current.y });
        gScore.set(nKey, tentativeG);
        const h = Math.abs(goal.x - nx) + Math.abs(goal.y - ny);
        open.push({ x: nx, y: ny, g: tentativeG, f: tentativeG + h });
      }
    }
  }

  // Graceful fallback if blocked
  return [{ ...start }, { ...goal }];
}
