import {
  BREAK_ROOM_F1_BOUNDS,
  BREAK_ROOM_UPPER_BOUNDS,
  FRONT_DOOR_POINT,
  getElevatorPointForFloor,
  getSuitesForFloor,
  GRID_COLS,
  GRID_ROWS,
  MANAGER_DESK_POINT,
  MANAGER_DOOR_POINT,
  MANAGER_OFFICE_BOUNDS,
  TILE_SIZE,
} from "../../../shared/layout.js";
import type { FloorState } from "../../../shared/types.js";
import { OFFICE_PALETTE } from "./palette.js";
import { drawCoffeeMugWithSteam } from "./sprite-renderer.js";

export function drawTilemap(
  ctx: CanvasRenderingContext2D,
  floorIndex: number,
  floorState: FloorState | undefined,
  tick: number,
  drawSignboards = true
): void {
  const width = GRID_COLS * TILE_SIZE;
  const height = GRID_ROWS * TILE_SIZE;

  // 1. Warm honey-oak hardwood plank flooring
  const oakShades = [
    OFFICE_PALETTE.oakA,
    OFFICE_PALETTE.oakB,
    OFFICE_PALETTE.oakC,
    OFFICE_PALETTE.oakD,
  ];
  for (let y = 0; y < GRID_ROWS; y++) {
    for (let x = 0; x < GRID_COLS; x++) {
      const px = x * TILE_SIZE;
      const py = y * TILE_SIZE;
      const idx = (x * 3 + y * 5) % 4;
      ctx.fillStyle = oakShades[idx];
      ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);

      // Subtle top plank highlight & lower seam
      ctx.fillStyle = OFFICE_PALETTE.oakHighlight;
      ctx.fillRect(px, py + 1, TILE_SIZE, 1);
      ctx.fillStyle = OFFICE_PALETTE.oakSeam;
      ctx.fillRect(px, py + TILE_SIZE - 1, TILE_SIZE, 1);
      ctx.fillRect(px, py + TILE_SIZE / 2 - 1, TILE_SIZE, 1);

      // Staggered vertical plank joints
      const jointX = (y % 2 === 0 ? 11 : 23);
      ctx.fillRect(px + jointX, py, 1, TILE_SIZE / 2);
      ctx.fillRect(px + ((jointX + 14) % TILE_SIZE), py + TILE_SIZE / 2, 1, TILE_SIZE / 2);
    }
  }

  // 2. Architectural perimeter walls with 3/4 plaster face & baseboards
  drawPerimeterWalls(ctx, width, height, tick);

  // 3. Floor 1 HQ: Manager Office + Gourmet Break Room + Glass Front Doors
  if (floorIndex === 0) {
    drawRoomCarpet(
      ctx,
      MANAGER_OFFICE_BOUNDS,
      OFFICE_PALETTE.managerCarpet,
      "#C3D7CC",
      OFFICE_PALETTE.managerTrim
    );
    drawGlassRoomWalls(ctx, MANAGER_OFFICE_BOUNDS, [MANAGER_DOOR_POINT]);
    if (drawSignboards) {
      drawSignboard(
        ctx,
        MANAGER_OFFICE_BOUNDS.x * TILE_SIZE + 30,
        MANAGER_OFFICE_BOUNDS.y * TILE_SIZE - 4,
        "MANAGER OFFICE"
      );
    }
    drawWhiteboard(ctx, MANAGER_OFFICE_BOUNDS.x + 2, MANAGER_OFFICE_BOUNDS.y + 1);
    drawBookshelf(ctx, MANAGER_OFFICE_BOUNDS.x + 6, MANAGER_OFFICE_BOUNDS.y + 1);
    drawExecutiveDesk(ctx, MANAGER_DESK_POINT.x, MANAGER_DESK_POINT.y, tick);
    drawMonsteraPlant(ctx, MANAGER_OFFICE_BOUNDS.x + 10, MANAGER_OFFICE_BOUNDS.y + 2);

    // Gourmet Coffee Break Room
    drawCafeTiles(ctx, BREAK_ROOM_F1_BOUNDS);
    drawGlassRoomWalls(ctx, BREAK_ROOM_F1_BOUNDS, [
      { x: 26, y: 5 },
      { x: 31, y: 8 },
    ]);
    if (drawSignboards) {
      drawSignboard(
        ctx,
        BREAK_ROOM_F1_BOUNDS.x * TILE_SIZE + 32,
        BREAK_ROOM_F1_BOUNDS.y * TILE_SIZE - 4,
        "BREAK ROOM"
      );
    }
    drawBreakRoomFurniture(ctx, BREAK_ROOM_F1_BOUNDS.x, BREAK_ROOM_F1_BOUNDS.y, tick);

    // Double Glass Front Doors + Reception Mat + Twin Plants
    drawFrontDoors(ctx, FRONT_DOOR_POINT.x, FRONT_DOOR_POINT.y);
    drawMonsteraPlant(ctx, FRONT_DOOR_POINT.x - 2, FRONT_DOOR_POINT.y - 1);
    drawMonsteraPlant(ctx, FRONT_DOOR_POINT.x + 3, FRONT_DOOR_POINT.y - 1);
  } else {
    drawCafeTiles(ctx, BREAK_ROOM_UPPER_BOUNDS);
    drawGlassRoomWalls(ctx, BREAK_ROOM_UPPER_BOUNDS, [
      { x: 26, y: 21 },
      { x: 31, y: 18 },
    ]);
    if (drawSignboards) {
      drawSignboard(
        ctx,
        BREAK_ROOM_UPPER_BOUNDS.x * TILE_SIZE + 28,
        BREAK_ROOM_UPPER_BOUNDS.y * TILE_SIZE - 4,
        "COFFEE BAR"
      );
    }
    drawBreakRoomFurniture(
      ctx,
      BREAK_ROOM_UPPER_BOUNDS.x,
      BREAK_ROOM_UPPER_BOUNDS.y,
      tick
    );
  }

  // Brushed-steel Elevator Bank (F1 uses the north foyer tile)
  const elevatorPoint = getElevatorPointForFloor(floorIndex);
  drawElevator(ctx, elevatorPoint.x, elevatorPoint.y, floorIndex);

  // 4. Glass-Partitioned Project Suites
  const suitesGeom = getSuitesForFloor(floorIndex);
  for (const geom of suitesGeom) {
    const suiteMeta = floorState?.suites.find((s) => s.suiteId === geom.id);
    const idx = geom.suiteIndex % OFFICE_PALETTE.suiteCarpets.length;
    drawRoomCarpet(
      ctx,
      geom.bounds,
      OFFICE_PALETTE.suiteCarpets[idx],
      OFFICE_PALETTE.suiteWeave[idx],
      OFFICE_PALETTE.suiteTrim[idx]
    );
    drawGlassRoomWalls(ctx, geom.bounds, [geom.door]);

    const label = suiteMeta?.projectName || "Open Suite";
    if (drawSignboards) {
      // Center the plaque over the suite's door tile.
      drawSignboardCentered(
        ctx,
        geom.door.x * TILE_SIZE + TILE_SIZE / 2,
        geom.bounds.y * TILE_SIZE - 4,
        label.slice(0, 16)
      );
    }

    for (let dIdx = 0; dIdx < geom.desks.length; dIdx++) {
      const desk = geom.desks[dIdx];
      drawWorkerDesk(ctx, desk.x, desk.y, tick, geom.suiteIndex * 10 + dIdx);
    }
    drawMonsteraPlant(ctx, geom.bounds.x + 1, geom.bounds.y + geom.bounds.h - 2);
  }
}

function drawPerimeterWalls(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  tick: number
): void {
  // Top wall cap + cream plaster + baseboard + floor AO shadow
  ctx.fillStyle = OFFICE_PALETTE.wallCap;
  ctx.fillRect(0, 0, width, 12);
  ctx.fillStyle = OFFICE_PALETTE.wallCapHi;
  ctx.fillRect(0, 0, width, 3);
  ctx.fillStyle = OFFICE_PALETTE.wallPlaster;
  ctx.fillRect(TILE_SIZE, 12, width - TILE_SIZE * 2, 16);
  ctx.fillStyle = OFFICE_PALETTE.wallBaseboard;
  ctx.fillRect(TILE_SIZE, 28, width - TILE_SIZE * 2, 4);
  ctx.fillStyle = OFFICE_PALETTE.shadowSoft;
  ctx.fillRect(TILE_SIZE, TILE_SIZE, width - TILE_SIZE * 2, 8);

  // Side & bottom walls
  ctx.fillStyle = OFFICE_PALETTE.wallCap;
  ctx.fillRect(0, height - TILE_SIZE, width, TILE_SIZE);
  ctx.fillRect(0, 0, TILE_SIZE, height);
  ctx.fillRect(width - TILE_SIZE, 0, TILE_SIZE, height);

  // Subtle architectural outline along interior perimeter
  ctx.strokeStyle = OFFICE_PALETTE.outline;
  ctx.lineWidth = 2;
  ctx.strokeRect(TILE_SIZE, TILE_SIZE, width - TILE_SIZE * 2, height - TILE_SIZE * 2);

  // Tall sunlit studio windows along north corridor + diagonal sunlight shafts
  const windowXs = [15, 19, 22];
  for (const wx of windowXs) {
    const px = wx * TILE_SIZE;
    ctx.fillStyle = OFFICE_PALETTE.outline;
    ctx.fillRect(px + 2, 7, 28, 20);
    ctx.fillStyle = OFFICE_PALETTE.windowFrame;
    ctx.fillRect(px + 3, 8, 26, 18);
    ctx.fillStyle = OFFICE_PALETTE.windowSkyTop;
    ctx.fillRect(px + 5, 10, 22, 7);
    ctx.fillStyle = OFFICE_PALETTE.windowSkyBot;
    ctx.fillRect(px + 5, 17, 22, 7);
    // Tiny cloud pixel
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.fillRect(px + 8, 12, 7, 3);
    ctx.fillRect(px + 10, 11, 4, 1);
    // Center mullion
    ctx.fillStyle = OFFICE_PALETTE.windowFrame;
    ctx.fillRect(px + 15, 10, 2, 14);

    // Warm diagonal golden sunbeam across hardwood floor
    ctx.fillStyle = OFFICE_PALETTE.sunbeam;
    ctx.beginPath();
    ctx.moveTo(px + 4, TILE_SIZE);
    ctx.lineTo(px + 28, TILE_SIZE);
    ctx.lineTo(px + 44, TILE_SIZE + 54);
    ctx.lineTo(px + 16, TILE_SIZE + 54);
    ctx.closePath();
    ctx.fill();
  }

  // Pixel wall clock in north hallway
  const clkX = 18 * TILE_SIZE + 8;
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(clkX, 11, 14, 14);
  ctx.fillStyle = "#F8FAFC";
  ctx.fillRect(clkX + 2, 13, 10, 10);
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(clkX + 6, 15, 2, 4);
  ctx.fillStyle = OFFICE_PALETTE.coral;
  const handOffset = Math.floor(tick / 60) % 2;
  ctx.fillRect(clkX + 7, 17 + handOffset, 3, 1);
}

function drawRoomCarpet(
  ctx: CanvasRenderingContext2D,
  b: { x: number; y: number; w: number; h: number },
  fill: string,
  weave: string,
  trim: string
): void {
  const px = b.x * TILE_SIZE;
  const py = b.y * TILE_SIZE;
  const pw = b.w * TILE_SIZE;
  const ph = b.h * TILE_SIZE;
  ctx.fillStyle = fill;
  ctx.fillRect(px, py, pw, ph);

  // Subtle woven rug texture dots
  ctx.fillStyle = weave;
  for (let ry = py + 12; ry < py + ph - 10; ry += 8) {
    for (let rx = px + 12; rx < px + pw - 10; rx += 12) {
      ctx.fillRect(rx, ry, 4, 2);
    }
  }

  // Stitched inner border
  ctx.strokeStyle = trim;
  ctx.lineWidth = 2;
  ctx.strokeRect(px + 10, py + 10, pw - 20, ph - 20);
}

function drawCafeTiles(
  ctx: CanvasRenderingContext2D,
  b: { x: number; y: number; w: number; h: number }
): void {
  for (let y = b.y; y < b.y + b.h; y++) {
    for (let x = b.x; x < b.x + b.w; x++) {
      ctx.fillStyle =
        (x + y) % 2 === 0
          ? OFFICE_PALETTE.breakTileA
          : OFFICE_PALETTE.breakTileB;
      ctx.fillRect(x * TILE_SIZE, y * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    }
  }
}

function drawGlassRoomWalls(
  ctx: CanvasRenderingContext2D,
  b: { x: number; y: number; w: number; h: number },
  doors: Array<{ x: number; y: number }>
): void {
  const isDoor = (tx: number, ty: number) =>
    doors.some((d) => (d.x === tx || d.x - 1 === tx) && d.y === ty);

  for (let x = b.x; x < b.x + b.w; x++) {
    if (!isDoor(x, b.y)) drawGlassHorizontal(ctx, x, b.y);
    else drawDoorThreshold(ctx, x, b.y);
    if (!isDoor(x, b.y + b.h - 1)) drawGlassHorizontal(ctx, x, b.y + b.h - 1);
    else drawDoorThreshold(ctx, x, b.y + b.h - 1);
  }
  for (let y = b.y + 1; y < b.y + b.h - 1; y++) {
    if (!isDoor(b.x, y)) drawGlassVertical(ctx, b.x, y);
    if (!isDoor(b.x + b.w - 1, y)) drawGlassVertical(ctx, b.x + b.w - 1, y);
  }
}

function drawGlassHorizontal(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number
): void {
  const px = tx * TILE_SIZE;
  const py = ty * TILE_SIZE;
  ctx.fillStyle = OFFICE_PALETTE.shadowSoft;
  ctx.fillRect(px, py + 22, TILE_SIZE, 6);
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px, py + 8, TILE_SIZE, 14);
  ctx.fillStyle = OFFICE_PALETTE.glassSteel;
  ctx.fillRect(px + 1, py + 9, TILE_SIZE - 2, 12);
  ctx.fillStyle = OFFICE_PALETTE.glassPane;
  ctx.fillRect(px + 3, py + 11, TILE_SIZE - 6, 8);
  ctx.fillStyle = OFFICE_PALETTE.glassGlare;
  ctx.fillRect(px + 6, py + 12, 6, 2);
  ctx.fillRect(px + 10, py + 14, 4, 2);
}

function drawGlassVertical(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number
): void {
  const px = tx * TILE_SIZE;
  const py = ty * TILE_SIZE;
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px + 10, py, 12, TILE_SIZE);
  ctx.fillStyle = OFFICE_PALETTE.glassSteel;
  ctx.fillRect(px + 11, py + 1, 10, TILE_SIZE - 2);
  ctx.fillStyle = OFFICE_PALETTE.glassPane;
  ctx.fillRect(px + 13, py + 3, 6, TILE_SIZE - 6);
  ctx.fillStyle = OFFICE_PALETTE.glassGlare;
  ctx.fillRect(px + 14, py + 7, 2, 6);
}

function drawDoorThreshold(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number
): void {
  const px = tx * TILE_SIZE;
  const py = ty * TILE_SIZE;
  ctx.fillStyle = OFFICE_PALETTE.birchShadow;
  ctx.fillRect(px + 2, py + 13, TILE_SIZE - 4, 5);
}

export interface SignLabel {
  /** Logical px. Left edge when align="left", center when align="center". */
  x: number;
  /** Logical px, top edge of the plaque. */
  y: number;
  text: string;
  align: "left" | "center";
}

/**
 * Logical positions of every signboard plaque on a floor.
 * The canvas draws these in a crisp screen-space pass so the text keeps a
 * readable CSS font size at every zoom level.
 */
export function getSignLabels(
  floorIndex: number,
  floorState: FloorState | undefined
): SignLabel[] {
  const labels: SignLabel[] = [];
  if (floorIndex === 0) {
    labels.push({
      x: MANAGER_OFFICE_BOUNDS.x * TILE_SIZE + 30,
      y: MANAGER_OFFICE_BOUNDS.y * TILE_SIZE - 4,
      text: "MANAGER OFFICE",
      align: "left",
    });
    labels.push({
      x: BREAK_ROOM_F1_BOUNDS.x * TILE_SIZE + 32,
      y: BREAK_ROOM_F1_BOUNDS.y * TILE_SIZE - 4,
      text: "BREAK ROOM",
      align: "left",
    });
  } else {
    labels.push({
      x: BREAK_ROOM_UPPER_BOUNDS.x * TILE_SIZE + 28,
      y: BREAK_ROOM_UPPER_BOUNDS.y * TILE_SIZE - 4,
      text: "COFFEE BAR",
      align: "left",
    });
  }
  for (const geom of getSuitesForFloor(floorIndex)) {
    const suiteMeta = floorState?.suites.find((s) => s.suiteId === geom.id);
    const label = suiteMeta?.projectName || "Open Suite";
    labels.push({
      x: geom.door.x * TILE_SIZE + TILE_SIZE / 2,
      y: geom.bounds.y * TILE_SIZE - 4,
      text: label.slice(0, 16),
      align: "center",
    });
  }
  return labels;
}

function drawSignboardCentered(
  ctx: CanvasRenderingContext2D,
  cx: number,
  py: number,
  text: string
): void {
  ctx.font = 'bold 10px "Segoe UI", sans-serif';
  const w = Math.max(76, Math.ceil(ctx.measureText(text).width) + 18);
  drawSignboard(ctx, Math.round(cx - w / 2), py, text);
}

function drawSignboard(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  text: string
): void {
  ctx.font = 'bold 10px "Segoe UI", sans-serif';
  const metrics = ctx.measureText(text);
  const w = Math.max(76, Math.ceil(metrics.width) + 18);
  const h = 18;

  // Drop shadow
  ctx.fillStyle = OFFICE_PALETTE.shadow;
  ctx.fillRect(px + 2, py + 2, w, h);

  // Plaque body + brass trim
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px, py, w, h);
  ctx.fillStyle = "#252D3A";
  ctx.fillRect(px + 1, py + 1, w - 2, h - 2);
  ctx.strokeStyle = OFFICE_PALETTE.amber;
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 2.5, py + 2.5, w - 5, h - 5);

  ctx.fillStyle = "#F3EFE6";
  ctx.textAlign = "center";
  ctx.fillText(text, px + w / 2, py + 12.5);
  ctx.textAlign = "left";
}

function drawExecutiveDesk(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  tick: number
): void {
  const px = tx * TILE_SIZE - 22;
  const py = ty * TILE_SIZE - 26;

  // Ambient floor shadow
  ctx.fillStyle = OFFICE_PALETTE.shadow;
  ctx.fillRect(px + 3, py + 26, 76, 8);

  // Executive ergonomic leather chair behind desk
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(tx * TILE_SIZE + 5, ty * TILE_SIZE + 2, 22, 16);
  ctx.fillStyle = "#4A352E";
  ctx.fillRect(tx * TILE_SIZE + 7, ty * TILE_SIZE + 4, 18, 12);

  // Walnut desk body + 3/4 modesty panel + beveled desktop
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px, py, 76, 28);
  ctx.fillStyle = OFFICE_PALETTE.walnutFront;
  ctx.fillRect(px + 2, py + 18, 72, 8);
  ctx.fillStyle = OFFICE_PALETTE.walnutTop;
  ctx.fillRect(px + 2, py + 2, 72, 16);
  ctx.fillStyle = OFFICE_PALETTE.walnutHi;
  ctx.fillRect(px + 2, py + 2, 72, 3);

  // Dual monitors
  drawModernMonitor(ctx, px + 10, py - 6, tick);
  drawModernMonitor(ctx, px + 36, py - 6, tick + 25);

  // Warm banker's lamp on left corner
  ctx.fillStyle = "rgba(242, 169, 59, 0.22)";
  ctx.beginPath();
  ctx.arc(px + 66, py + 8, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px + 62, py + 2, 8, 10);
  ctx.fillStyle = "#4DC591";
  ctx.fillRect(px + 63, py + 3, 6, 4);
  ctx.fillStyle = "#D4AF37";
  ctx.fillRect(px + 65, py + 7, 2, 4);

  // Manager's steaming ceramic coffee mug
  drawCoffeeMugWithSteam(ctx, px + 4, py + 8, "#F8F4EC", tick, 3);
}

function drawWorkerDesk(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  tick: number,
  seed: number
): void {
  const px = tx * TILE_SIZE - 14;
  const py = ty * TILE_SIZE - 24;

  // Ambient floor shadow
  ctx.fillStyle = OFFICE_PALETTE.shadow;
  ctx.fillRect(px + 2, py + 24, 58, 7);

  // Modern ergonomic swivel chair at seat tile
  const chX = tx * TILE_SIZE + 6;
  const chY = ty * TILE_SIZE + 3;
  ctx.fillStyle = OFFICE_PALETTE.shadowSoft;
  ctx.fillRect(chX - 1, chY + 12, 22, 4);
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(chX, chY, 20, 14);
  ctx.fillStyle = OFFICE_PALETTE.chairMesh;
  ctx.fillRect(chX + 2, chY + 2, 16, 10);
  ctx.fillStyle = OFFICE_PALETTE.chairHi;
  ctx.fillRect(chX + 3, chY + 2, 14, 3);

  // 3/4 Birchwood Desk with outline, top highlight, and modesty panel
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px, py, 58, 25);
  ctx.fillStyle = OFFICE_PALETTE.birchFront;
  ctx.fillRect(px + 2, py + 17, 54, 6);
  ctx.fillStyle = OFFICE_PALETTE.birchTop;
  ctx.fillRect(px + 2, py + 2, 54, 15);
  ctx.fillStyle = OFFICE_PALETTE.birchHi;
  ctx.fillRect(px + 2, py + 2, 54, 2);

  // Subtle ambient monitor light glow on desktop
  ctx.fillStyle = OFFICE_PALETTE.monitorGlow;
  ctx.fillRect(px + 14, py + 8, 28, 8);

  // Modern monitor + mechanical keyboard + mouse pad
  drawModernMonitor(ctx, px + 16, py - 6, tick + seed * 11);

  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px + 18, py + 11, 20, 5);
  ctx.fillStyle = "#E2E8F0";
  ctx.fillRect(px + 19, py + 12, 18, 3);
  ctx.fillStyle = "#94A3B8";
  ctx.fillRect(px + 21, py + 13, 14, 1);

  // Mousepad & mouse
  ctx.fillStyle = "#334155";
  ctx.fillRect(px + 41, py + 10, 7, 6);
  ctx.fillStyle = "#CBD5E1";
  ctx.fillRect(px + 43, py + 11, 3, 4);
}

function drawModernMonitor(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  tick: number
): void {
  // Stand
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px + 9, py + 13, 6, 4);
  ctx.fillStyle = OFFICE_PALETTE.monitorStand;
  ctx.fillRect(px + 10, py + 13, 4, 3);

  // Sleek dark bezel
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px, py, 24, 14);
  ctx.fillStyle = OFFICE_PALETTE.monitorBezel;
  ctx.fillRect(px + 1, py + 1, 22, 12);
  ctx.fillStyle = OFFICE_PALETTE.monitorScreen;
  ctx.fillRect(px + 2, py + 2, 20, 10);

  // Tiny syntax-highlighted code lines (calm slow cursor blink)
  ctx.fillStyle = OFFICE_PALETTE.codeSky;
  ctx.fillRect(px + 4, py + 4, 7, 1);
  ctx.fillStyle = OFFICE_PALETTE.codeMint;
  ctx.fillRect(px + 5, py + 6, 11, 1);
  ctx.fillStyle = OFFICE_PALETTE.codeAmber;
  ctx.fillRect(px + 5, py + 8, 8, 1);
  if (Math.floor(tick / 35) % 2 === 0) {
    ctx.fillStyle = OFFICE_PALETTE.codeCoral;
    ctx.fillRect(px + 14, py + 8, 2, 1);
  }
}

function drawWhiteboard(ctx: CanvasRenderingContext2D, tx: number, ty: number): void {
  const px = tx * TILE_SIZE;
  const py = ty * TILE_SIZE + 4;
  ctx.fillStyle = OFFICE_PALETTE.shadowSoft;
  ctx.fillRect(px + 2, py + 20, 62, 4);
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px, py, 62, 20);
  ctx.fillStyle = "#F8FAFC";
  ctx.fillRect(px + 2, py + 2, 58, 16);
  // Colorful sticky notes & flowchart
  ctx.fillStyle = "#FDE047";
  ctx.fillRect(px + 6, py + 5, 8, 7);
  ctx.fillStyle = "#F472B6";
  ctx.fillRect(px + 18, py + 5, 8, 7);
  ctx.fillStyle = "#38BDF8";
  ctx.fillRect(px + 30, py + 5, 8, 7);
  ctx.fillStyle = "#64748B";
  ctx.fillRect(px + 42, py + 7, 14, 2);
  ctx.fillRect(px + 42, py + 11, 10, 2);
}

function drawBookshelf(ctx: CanvasRenderingContext2D, tx: number, ty: number): void {
  const px = tx * TILE_SIZE + 6;
  const py = ty * TILE_SIZE + 2;
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px, py, 44, 22);
  ctx.fillStyle = OFFICE_PALETTE.walnutFront;
  ctx.fillRect(px + 2, py + 2, 40, 18);
  const bookColors = ["#E85A4F", "#F2A93B", "#4DC591", "#5B8DEF", "#A78BFA", "#F472B6"];
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = bookColors[i];
    ctx.fillRect(px + 5 + i * 6, py + 4, 4, 6);
    ctx.fillStyle = bookColors[(i + 2) % bookColors.length];
    ctx.fillRect(px + 5 + i * 6, py + 12, 4, 6);
  }
}

function drawMonsteraPlant(ctx: CanvasRenderingContext2D, tx: number, ty: number): void {
  const px = tx * TILE_SIZE + 6;
  const py = ty * TILE_SIZE + 2;
  // Soft shadow
  ctx.fillStyle = OFFICE_PALETTE.shadow;
  ctx.beginPath();
  ctx.ellipse(px + 10, py + 24, 10, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // Terracotta pot with shading
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px + 4, py + 14, 12, 11);
  ctx.fillStyle = OFFICE_PALETTE.potBase;
  ctx.fillRect(px + 5, py + 15, 10, 9);
  ctx.fillStyle = OFFICE_PALETTE.potHi;
  ctx.fillRect(px + 5, py + 15, 3, 8);
  ctx.fillStyle = OFFICE_PALETTE.potShade;
  ctx.fillRect(px + 12, py + 16, 3, 8);

  // Multi-layered lush leaves
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px, py + 5, 20, 11);
  ctx.fillRect(px + 3, py + 1, 14, 7);
  ctx.fillStyle = OFFICE_PALETTE.leafDark;
  ctx.fillRect(px + 1, py + 6, 18, 9);
  ctx.fillStyle = OFFICE_PALETTE.leafMid;
  ctx.fillRect(px + 2, py + 4, 16, 8);
  ctx.fillStyle = OFFICE_PALETTE.leafHi;
  ctx.fillRect(px + 5, py + 2, 10, 5);
}

function drawBreakRoomFurniture(
  ctx: CanvasRenderingContext2D,
  rx: number,
  ry: number,
  tick: number
): void {
  // Espresso counter
  const cx = (rx + 2) * TILE_SIZE;
  const cy = (ry + 1) * TILE_SIZE + 8;
  ctx.fillStyle = OFFICE_PALETTE.shadow;
  ctx.fillRect(cx + 2, cy + 24, 92, 6);
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(cx, cy, 92, 25);
  ctx.fillStyle = OFFICE_PALETTE.walnutFront;
  ctx.fillRect(cx + 2, cy + 16, 88, 7);
  ctx.fillStyle = OFFICE_PALETTE.birchTop;
  ctx.fillRect(cx + 2, cy + 2, 88, 14);

  // Dual-group Chrome Espresso Machine
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(cx + 8, cy - 10, 26, 20);
  ctx.fillStyle = OFFICE_PALETTE.espressoBody;
  ctx.fillRect(cx + 10, cy - 8, 22, 16);
  ctx.fillStyle = OFFICE_PALETTE.espressoChrome;
  ctx.fillRect(cx + 12, cy - 6, 18, 6);
  ctx.fillStyle = OFFICE_PALETTE.amber;
  ctx.fillRect(cx + 26, cy - 4, 2, 2);
  drawCoffeeMugWithSteam(ctx, cx + 16, cy + 3, "#F8F4EC", tick, 99);

  // Glass pastry display with iced donuts
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(cx + 46, cy - 4, 34, 16);
  ctx.fillStyle = "rgba(224, 242, 254, 0.55)";
  ctx.fillRect(cx + 48, cy - 2, 30, 12);
  ctx.fillStyle = "#F472B6";
  ctx.fillRect(cx + 51, cy + 3, 7, 5);
  ctx.fillStyle = "#78350F";
  ctx.fillRect(cx + 61, cy + 3, 7, 5);
  ctx.fillStyle = "#FACC15";
  ctx.fillRect(cx + 71, cy + 3, 5, 5);

  // Mid-century tufted teal sofa with mustard throw pillows
  const sx = (rx + 6) * TILE_SIZE + 8;
  const sy = (ry + 2) * TILE_SIZE + 6;
  ctx.fillStyle = OFFICE_PALETTE.shadow;
  ctx.fillRect(sx + 2, sy + 28, 76, 6);
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(sx, sy, 76, 29);
  ctx.fillStyle = OFFICE_PALETTE.couchShadow;
  ctx.fillRect(sx + 2, sy + 18, 72, 9);
  ctx.fillStyle = OFFICE_PALETTE.couchTeal;
  ctx.fillRect(sx + 2, sy + 2, 72, 18);
  ctx.fillStyle = OFFICE_PALETTE.couchHi;
  ctx.fillRect(sx + 6, sy + 4, 64, 6);
  // Mustard throw pillows
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(sx + 6, sy + 8, 12, 10);
  ctx.fillRect(sx + 58, sy + 8, 12, 10);
  ctx.fillStyle = OFFICE_PALETTE.pillowGold;
  ctx.fillRect(sx + 7, sy + 9, 10, 8);
  ctx.fillRect(sx + 59, sy + 9, 10, 8);
}

function drawFrontDoors(ctx: CanvasRenderingContext2D, tx: number, ty: number): void {
  const px = (tx - 1) * TILE_SIZE;
  const py = ty * TILE_SIZE;

  // Woven welcome mat
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px + 10, py - 24, 76, 18);
  ctx.fillStyle = "#C45D4E";
  ctx.fillRect(px + 12, py - 22, 72, 14);
  ctx.fillStyle = "#F3EFE6";
  ctx.font = 'bold 9px "Segoe UI", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText("WELCOME", px + 48, py - 12);
  ctx.textAlign = "left";

  // Double glass entrance doors
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px, py - 2, 96, 26);
  ctx.fillStyle = OFFICE_PALETTE.glassSteel;
  ctx.fillRect(px + 2, py, 92, 22);
  ctx.fillStyle = OFFICE_PALETTE.glassPane;
  ctx.fillRect(px + 5, py + 3, 40, 16);
  ctx.fillRect(px + 51, py + 3, 40, 16);
  ctx.fillStyle = OFFICE_PALETTE.glassGlare;
  ctx.fillRect(px + 10, py + 5, 10, 4);
  ctx.fillRect(px + 56, py + 5, 10, 4);
}

function drawElevator(
  ctx: CanvasRenderingContext2D,
  tx: number,
  ty: number,
  floorIndex: number
): void {
  const px = tx * TILE_SIZE - 16;
  const py = ty * TILE_SIZE - 8;
  ctx.fillStyle = OFFICE_PALETTE.shadow;
  ctx.fillRect(px + 3, py + 44, 64, 6);
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px, py, 64, 46);
  ctx.fillStyle = "#475569";
  ctx.fillRect(px + 2, py + 2, 60, 42);
  // Brushed steel sliding doors
  ctx.fillStyle = "#94A3B8";
  ctx.fillRect(px + 8, py + 13, 22, 29);
  ctx.fillRect(px + 34, py + 13, 22, 29);
  ctx.fillStyle = "#CBD5E1";
  ctx.fillRect(px + 11, py + 15, 4, 25);
  ctx.fillRect(px + 37, py + 15, 4, 25);
  // Glowing digital floor panel
  ctx.fillStyle = "#111827";
  ctx.fillRect(px + 20, py + 3, 24, 9);
  ctx.fillStyle = OFFICE_PALETTE.mint;
  ctx.font = "bold 8px monospace";
  ctx.textAlign = "center";
  ctx.fillText(`F${floorIndex + 1}`, px + 32, py + 10);
  ctx.textAlign = "left";
}
