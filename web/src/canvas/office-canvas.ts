import {
  getBreakRoomBoundsForFloor,
  getBreakSpotsForFloor,
  getSpawnPointForFloor,
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  type TilePoint,
} from "../../../shared/layout.js";
import type { AgentRecord, FloorState } from "../../../shared/types.js";
import { OFFICE_PALETTE } from "./palette.js";
import { buildWalkableGrid, findPath } from "./pathfinding.js";
import {
  drawAgentSprite,
  drawCoffeeMugWithSteam,
  drawDeskOrnament,
} from "./sprite-renderer.js";
import { drawTilemap, getSignLabels } from "./tilemap.js";

interface AnimatedSpriteState {
  pixelX: number;
  pixelY: number;
  path: TilePoint[];
  targetKey: string;
}

interface FlyingProjectile {
  floorIndex: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  progress: number;
  kind: "whisper" | "dispatch";
}

export const MIN_ZOOM = 0.75;
export const MAX_ZOOM = 2.5;
/** At least this many CSS pixels of the office must stay on-canvas. */
export const MIN_OFFICE_VISIBLE_PX = 160;

export interface ViewportTransform {
  /** Canvas size in CSS pixels. */
  width: number;
  height: number;
  dpr: number;
  /** Logical (world) pixels -> CSS pixels. */
  scale: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Single source of truth for canvas scale and offset.
 * Both rendering and pointer hit-testing call this, so they can never drift.
 */
export function computeViewTransform(
  viewWidth: number,
  viewHeight: number,
  zoom: number,
  panX: number,
  panY: number,
  dpr: number
): ViewportTransform {
  const logicalW = GRID_COLS * TILE_SIZE;
  const logicalH = GRID_ROWS * TILE_SIZE;
  const width = Math.max(1, viewWidth);
  const height = Math.max(1, viewHeight);
  const scale = Math.min(width / logicalW, height / logicalH) * zoom;
  return {
    width,
    height,
    dpr,
    scale,
    offsetX: (width - logicalW * scale) / 2 + panX,
    offsetY: (height - logicalH * scale) / 2 + panY,
  };
}

/** Keep at least MIN_OFFICE_VISIBLE_PX of the office inside the viewport. */
export function clampPanToOffice(
  panX: number,
  panY: number,
  viewWidth: number,
  viewHeight: number,
  zoom: number
): { panX: number; panY: number } {
  const logicalW = GRID_COLS * TILE_SIZE;
  const logicalH = GRID_ROWS * TILE_SIZE;
  const w = Math.max(1, viewWidth);
  const h = Math.max(1, viewHeight);
  const scale = Math.min(w / logicalW, h / logicalH) * zoom;
  const officeW = logicalW * scale;
  const officeH = logicalH * scale;

  const visibleW = Math.min(MIN_OFFICE_VISIBLE_PX, officeW, w);
  const visibleH = Math.min(MIN_OFFICE_VISIBLE_PX, officeH, h);

  const centeredX = (w - officeW) / 2;
  const minOffsetX = visibleW - officeW;
  const maxOffsetX = w - visibleW;
  const offsetX = Math.min(maxOffsetX, Math.max(minOffsetX, centeredX + panX));

  const centeredY = (h - officeH) / 2;
  const minOffsetY = visibleH - officeH;
  const maxOffsetY = h - visibleH;
  const offsetY = Math.min(maxOffsetY, Math.max(minOffsetY, centeredY + panY));

  return { panX: offsetX - centeredX, panY: offsetY - centeredY };
}

export class OfficeCanvasController {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private agents: AgentRecord[] = [];
  private floors: FloorState[] = [];
  private currentFloor = 0;
  private selectedAgentId: string | null = null;
  private hoveredAgentId: string | null = null;
  private spriteStates = new Map<string, AnimatedSpriteState>();
  private breakSpots = new Map<string, TilePoint>();
  private grids = new Map<number, boolean[][]>();
  private projectiles: FlyingProjectile[] = [];
  private spotlightAgentId: string | null = null;
  private spotlightFrames = 0;
  private tick = 0;
  private zoom = 1;
  private panX = 0;
  private panY = 0;
  private dpr = 1;
  private viewWidth = GRID_COLS * TILE_SIZE;
  private viewHeight = GRID_ROWS * TILE_SIZE;
  private resizeObserver: ResizeObserver | null = null;
  private lastFrameTs = 0;
  private tileCache: HTMLCanvasElement | null = null;
  private tileCacheKey = "";
  private dragging = false;
  private lastDragX = 0;
  private lastDragY = 0;
  private didDrag = false;
  private dragDistance = 0;
  private listeners = new AbortController();
  private rafId = 0;
  private onSelectAgent: (agentId: string | null) => void;

  constructor(
    canvas: HTMLCanvasElement,
    onSelectAgent: (agentId: string | null) => void
  ) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas context unavailable");
    this.ctx = ctx;
    this.onSelectAgent = onSelectAgent;
    this.dpr =
      typeof window !== "undefined"
        ? Math.max(1, window.devicePixelRatio || 1)
        : 1;
    this.syncViewSize();
    this.observeResize();

    this.bindInput();
    this.startLoop();
  }

  private getGrid(floorIndex: number): boolean[][] {
    let g = this.grids.get(floorIndex);
    if (!g) {
      g = buildWalkableGrid(floorIndex);
      this.grids.set(floorIndex, g);
    }
    return g;
  }

  /** Cache the CSS-pixel viewport size instead of reading layout every frame. */
  private syncViewSize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.viewWidth = Math.max(1, rect.width);
    this.viewHeight = Math.max(1, rect.height);
    this.dpr =
      typeof window !== "undefined"
        ? Math.max(1, window.devicePixelRatio || 1)
        : 1;
    const clamped = clampPanToOffice(
      this.panX,
      this.panY,
      this.viewWidth,
      this.viewHeight,
      this.zoom
    );
    this.panX = clamped.panX;
    this.panY = clamped.panY;
  }

  private observeResize(): void {
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        this.viewWidth = Math.max(1, entry.contentRect.width);
        this.viewHeight = Math.max(1, entry.contentRect.height);
        this.dpr =
          typeof window !== "undefined"
            ? Math.max(1, window.devicePixelRatio || 1)
            : 1;
        const clamped = clampPanToOffice(
          this.panX,
          this.panY,
          this.viewWidth,
          this.viewHeight,
          this.zoom
        );
        this.panX = clamped.panX;
        this.panY = clamped.panY;
      });
      this.resizeObserver.observe(this.canvas);
      return;
    }
    if (typeof window !== "undefined") {
      window.addEventListener("resize", () => this.syncViewSize());
    }
  }

  /** Static tilemap layer rendered once per (floor, suite labels) and blitted. */
  private getTilemapCache(
    floorIndex: number,
    floorState: FloorState | undefined
  ): HTMLCanvasElement | null {
    const labelsKey = (floorState?.suites ?? [])
      .map((s) => `${s.suiteId}:${s.projectName}`)
      .join("|");
    const key = `${floorIndex}|${labelsKey}`;
    if (this.tileCache && this.tileCacheKey === key) return this.tileCache;

    const cache = document.createElement("canvas");
    cache.width = GRID_COLS * TILE_SIZE;
    cache.height = GRID_ROWS * TILE_SIZE;
    const cctx = cache.getContext("2d");
    if (!cctx) return null;
    cctx.imageSmoothingEnabled = false;
    drawTilemap(cctx, floorIndex, floorState, 0, false);
    this.tileCache = cache;
    this.tileCacheKey = key;
    return cache;
  }

  setState(agents: AgentRecord[], floors: FloorState[]): void {
    this.agents = agents;
    this.floors = floors;

    const activeIds = new Set(agents.map((a) => a.id));
    for (const id of Array.from(this.spriteStates.keys())) {
      if (!activeIds.has(id)) {
        this.spriteStates.delete(id);
      }
    }
    // Release break-room spot reservations for agents that left the room.
    for (const id of Array.from(this.breakSpots.keys())) {
      const agent = agents.find((a) => a.id === id);
      if (!agent || agent.status !== "break_room") {
        this.breakSpots.delete(id);
      }
    }

    for (const agent of agents) {
      const target = this.getTargetTile(agent);
      const targetKey = `${agent.desk.floorIndex}:${target.x},${target.y}`;
      let anim = this.spriteStates.get(agent.id);

      if (!anim) {
        // Hydrate non-"entering" agents (e.g. after a page reload) directly at
        // their target tile; only brand-new "entering" agents walk in.
        const spawn =
          agent.status !== "entering"
            ? target
            : getSpawnPointForFloor(agent.desk.floorIndex);
        anim = {
          pixelX: spawn.x * TILE_SIZE + TILE_SIZE / 2,
          pixelY: spawn.y * TILE_SIZE + TILE_SIZE / 2,
          path:
            spawn.x === target.x && spawn.y === target.y
              ? []
              : findPath(this.getGrid(agent.desk.floorIndex), spawn, target),
          targetKey,
        };
        this.spriteStates.set(agent.id, anim);
      } else if (anim.targetKey !== targetKey) {
        const currentTile: TilePoint = {
          x: Math.floor(anim.pixelX / TILE_SIZE),
          y: Math.floor(anim.pixelY / TILE_SIZE),
        };
        anim.path = findPath(
          this.getGrid(agent.desk.floorIndex),
          currentTile,
          target
        );
        anim.targetKey = targetKey;
      }
    }
  }

  private getTargetTile(agent: AgentRecord): TilePoint {
    if (agent.status === "break_room") {
      return this.allocateBreakSpot(agent);
    }
    if (agent.status === "leaving") {
      return getSpawnPointForFloor(agent.desk.floorIndex);
    }
    return { x: agent.desk.tileX, y: agent.desk.tileY };
  }

  /**
   * Give every resting agent its own walkable break-room tile.
   * Known spots are handed out first; overflow spills to the nearest free
   * walkable cafe floor tile so sprites never stack on one tile.
   */
  private allocateBreakSpot(agent: AgentRecord): TilePoint {
    const existing = this.breakSpots.get(agent.id);
    if (existing) return existing;

    const floorIndex = agent.desk.floorIndex;
    const taken = new Set<string>();
    for (const [id, spot] of this.breakSpots) {
      const other = this.agents.find((a) => a.id === id);
      if (other && other.status === "break_room") {
        taken.add(`${spot.x},${spot.y}`);
      }
    }

    const spots = getBreakSpotsForFloor(floorIndex);
    const free = spots.find((s) => !taken.has(`${s.x},${s.y}`));
    const spot = free ?? this.findOverflowBreakSpot(floorIndex, taken);
    this.breakSpots.set(agent.id, spot);
    return spot;
  }

  private findOverflowBreakSpot(floorIndex: number, taken: Set<string>): TilePoint {
    const bounds = getBreakRoomBoundsForFloor(floorIndex);
    const grid = this.getGrid(floorIndex);
    const cx = bounds.x + bounds.w / 2;
    const cy = bounds.y + bounds.h / 2;
    let best: TilePoint | null = null;
    let bestDist = Infinity;
    for (let y = bounds.y; y < bounds.y + bounds.h; y++) {
      for (let x = bounds.x; x < bounds.x + bounds.w; x++) {
        if (!grid[y]?.[x]) continue;
        if (taken.has(`${x},${y}`)) continue;
        const dist = Math.abs(x + 0.5 - cx) + Math.abs(y + 0.5 - cy);
        if (dist < bestDist) {
          bestDist = dist;
          best = { x, y };
        }
      }
    }
    return best ?? getSpawnPointForFloor(floorIndex);
  }

  setFloor(floorIndex: number): void {
    this.currentFloor = floorIndex;
  }

  setSelectedAgent(agentId: string | null): void {
    this.selectedAgentId = agentId;
  }

  focusAgent(agentId: string): void {
    const agent = this.agents.find((a) => a.id === agentId);
    if (!agent) return;
    this.currentFloor = agent.desk.floorIndex;
    this.selectedAgentId = agentId;
    this.spotlightAgentId = agentId;
    this.spotlightFrames = 90;

    const anim = this.spriteStates.get(agent.id);
    const lx = anim
      ? anim.pixelX
      : agent.desk.tileX * TILE_SIZE + TILE_SIZE / 2;
    const ly = anim
      ? anim.pixelY
      : agent.desk.tileY * TILE_SIZE + TILE_SIZE / 2;
    this.centerOn(lx, ly);
  }

  /** Center the camera on a logical point, then clamp so the office stays visible. */
  private centerOn(lx: number, ly: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const t = computeViewTransform(rect.width, rect.height, this.zoom, 0, 0, this.dpr);
    this.panX = t.width / 2 - lx * t.scale - (t.width - GRID_COLS * TILE_SIZE * t.scale) / 2;
    this.panY = t.height / 2 - ly * t.scale - (t.height - GRID_ROWS * TILE_SIZE * t.scale) / 2;
    this.clampPan();
  }

  private clampPan(): void {
    const rect = this.canvas.getBoundingClientRect();
    const clamped = clampPanToOffice(
      this.panX,
      this.panY,
      rect.width,
      rect.height,
      this.zoom
    );
    this.panX = clamped.panX;
    this.panY = clamped.panY;
  }

  private getMaxZoom(viewWidth: number, viewHeight: number): number {
    const logicalW = GRID_COLS * TILE_SIZE;
    const logicalH = GRID_ROWS * TILE_SIZE;
    const base = Math.min(
      Math.max(1, viewWidth) / logicalW,
      Math.max(1, viewHeight) / logicalH
    );
    // Allow zooming past 1:1 world scale on small screens.
    return Math.max(MAX_ZOOM, 1.15 / Math.max(0.01, base));
  }

  addProjectile(proj: Omit<FlyingProjectile, "progress">): void {
    // Never queue bursts while the tab is hidden (they would all fire at once).
    if (typeof document !== "undefined" && document.hidden) return;
    if (this.projectiles.length >= 24) this.projectiles.shift();
    this.projectiles.push({ ...proj, progress: 0 });
  }

  resetView(): void {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
  }

  private screenToLogical(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const t = computeViewTransform(
      rect.width,
      rect.height,
      this.zoom,
      this.panX,
      this.panY,
      this.dpr
    );
    return {
      x: (clientX - rect.left - t.offsetX) / t.scale,
      y: (clientY - rect.top - t.offsetY) / t.scale,
    };
  }

  private findAgentAt(lx: number, ly: number): AgentRecord | undefined {
    // Frontmost (largest Y) sprites win hit-testing, matching draw order.
    const floorAgents = this.agents
      .filter((a) => a.desk.floorIndex === this.currentFloor)
      .sort((a, b) => {
        const ay =
          this.spriteStates.get(a.id)?.pixelY ??
          a.desk.tileY * TILE_SIZE + TILE_SIZE / 2;
        const by =
          this.spriteStates.get(b.id)?.pixelY ??
          b.desk.tileY * TILE_SIZE + TILE_SIZE / 2;
        return by - ay;
      });
    for (const agent of floorAgents) {
      const anim = this.spriteStates.get(agent.id);
      const ax = anim ? anim.pixelX : agent.desk.tileX * TILE_SIZE + TILE_SIZE / 2;
      const ay = anim ? anim.pixelY : agent.desk.tileY * TILE_SIZE + TILE_SIZE / 2;
      if (Math.abs(lx - ax) <= 18 && Math.abs(ly - (ay - 8)) <= 22) {
        return agent;
      }
    }
    return undefined;
  }

  private bindInput(): void {
    const signal = this.listeners.signal;
    const capture = (e: PointerEvent) => (e.pointerId !== undefined ? e.pointerId : 0);

    this.canvas.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0) return; // Primary button only (no right-click drag/select).
        this.dragging = true;
        this.didDrag = false;
        this.dragDistance = 0;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
        try {
          this.canvas.setPointerCapture(capture(e));
        } catch {
          // Pointer capture is best-effort.
        }
      },
      { signal }
    );

    // Hover hit-testing stays on the canvas only (no global layout reads).
    this.canvas.addEventListener(
      "pointermove",
      (e) => {
        if (this.dragging) return;
        const pt = this.screenToLogical(e.clientX, e.clientY);
        const hit = this.findAgentAt(pt.x, pt.y);
        this.hoveredAgentId = hit?.id ?? null;
        this.canvas.style.cursor = hit ? "pointer" : "grab";
      },
      { signal }
    );

    // Panning follows the pointer even when it leaves the canvas.
    window.addEventListener(
      "pointermove",
      (e) => {
        if (!this.dragging) return;
        const dx = e.clientX - this.lastDragX;
        const dy = e.clientY - this.lastDragY;
        this.dragDistance += Math.hypot(dx, dy);
        if (this.dragDistance > 4) {
          this.didDrag = true;
        }
        this.panX += dx;
        this.panY += dy;
        this.clampPan();
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
      },
      { signal }
    );

    const endDrag = (e: PointerEvent | null, cancelled: boolean) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (cancelled || this.didDrag) return;
      const pt = e ? this.screenToLogical(e.clientX, e.clientY) : null;
      const hit = pt ? this.findAgentAt(pt.x, pt.y) : undefined;
      if (hit) {
        this.selectedAgentId = hit.id;
        this.onSelectAgent(hit.id);
      } else if (pt) {
        // Clicking empty floor clears the selection.
        this.selectedAgentId = null;
        this.onSelectAgent(null);
      }
    };

    window.addEventListener(
      "pointerup",
      (e) => {
        if (e.button !== 0) return;
        endDrag(e, false);
      },
      { signal }
    );
    window.addEventListener(
      "pointercancel",
      () => endDrag(null, true),
      { signal }
    );
    window.addEventListener(
      "blur",
      () => {
        // Losing window focus must never leave a drag stuck on.
        this.dragging = false;
        this.didDrag = false;
      },
      { signal }
    );

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const w = Math.max(1, rect.width);
        const h = Math.max(1, rect.height);
        const before = computeViewTransform(w, h, this.zoom, this.panX, this.panY, this.dpr);
        // Logical point under the cursor must stay under the cursor after zoom.
        const logicalX = (e.clientX - rect.left - before.offsetX) / before.scale;
        const logicalY = (e.clientY - rect.top - before.offsetY) / before.scale;

        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        this.zoom = Math.max(
          MIN_ZOOM,
          Math.min(this.getMaxZoom(w, h), this.zoom * factor)
        );

        const logicalW = GRID_COLS * TILE_SIZE;
        const logicalH = GRID_ROWS * TILE_SIZE;
        const scale = Math.min(w / logicalW, h / logicalH) * this.zoom;
        this.panX =
          e.clientX - rect.left - logicalX * scale - (w - logicalW * scale) / 2;
        this.panY =
          e.clientY - rect.top - logicalY * scale - (h - logicalH * scale) / 2;
        this.clampPan();
      },
      { passive: false, signal }
    );
  }

  private startLoop(): void {
    const frame = (now: number) => {
      const last = this.lastFrameTs || now;
      const dtSec = Math.min(0.05, Math.max(0, (now - last) / 1000));
      this.lastFrameTs = now;
      // 60Hz-equivalent tick: blink/steam cadence stays frame-rate independent.
      this.tick = Math.floor(now / (1000 / 60));
      this.stepAnimations(dtSec);
      this.render();
      this.rafId = requestAnimationFrame(frame);
    };
    this.rafId = requestAnimationFrame(frame);
  }

  destroy(): void {
    cancelAnimationFrame(this.rafId);
    this.listeners.abort();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  private stepAnimations(dtSec: number): void {
    const frameScale = dtSec * 60; // 1.0 at 60 FPS
    for (const anim of this.spriteStates.values()) {
      if (anim.path.length > 0) {
        const next = anim.path[0];
        const tx = next.x * TILE_SIZE + TILE_SIZE / 2;
        const ty = next.y * TILE_SIZE + TILE_SIZE / 2;
        const dx = tx - anim.pixelX;
        const dy = ty - anim.pixelY;
        const dist = Math.hypot(dx, dy);
        // 2.2 logical px per 60Hz frame, normalised by real elapsed time.
        const speed = 2.2 * frameScale;
        if (dist <= speed) {
          anim.pixelX = tx;
          anim.pixelY = ty;
          anim.path.shift();
        } else {
          anim.pixelX += (dx / dist) * speed;
          anim.pixelY += (dy / dist) * speed;
        }
      }
    }

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      this.projectiles[i].progress += 0.035 * frameScale;
      if (this.projectiles[i].progress >= 1) {
        this.projectiles.splice(i, 1);
      }
    }

    if (this.spotlightFrames > 0) {
      this.spotlightFrames = Math.max(0, this.spotlightFrames - frameScale);
      if (this.spotlightFrames === 0) this.spotlightAgentId = null;
    }
  }

  private render(): void {
    const t = computeViewTransform(
      this.viewWidth,
      this.viewHeight,
      this.zoom,
      this.panX,
      this.panY,
      this.dpr
    );
    const targetW = Math.max(1, Math.round(t.width * t.dpr));
    const targetH = Math.max(1, Math.round(t.height * t.dpr));
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    ctx.setTransform(t.dpr, 0, 0, t.dpr, 0, 0);
    ctx.save();
    ctx.fillStyle = "#181E27";
    ctx.fillRect(0, 0, t.width, t.height);

    // --- World-space pass (logical pixels) ---
    ctx.translate(t.offsetX, t.offsetY);
    ctx.scale(t.scale, t.scale);
    ctx.imageSmoothingEnabled = false;

    const floorState = this.floors[this.currentFloor];
    const tileLayer = this.getTilemapCache(this.currentFloor, floorState);
    if (tileLayer) {
      ctx.drawImage(tileLayer, 0, 0);
    } else {
      drawTilemap(ctx, this.currentFloor, floorState, this.tick);
    }

    const visibleAgents = this.agents
      .filter((a) => a.desk.floorIndex === this.currentFloor)
      .sort((a, b) => {
        const ay =
          this.spriteStates.get(a.id)?.pixelY ??
          a.desk.tileY * TILE_SIZE + TILE_SIZE / 2;
        const by =
          this.spriteStates.get(b.id)?.pixelY ??
          b.desk.tileY * TILE_SIZE + TILE_SIZE / 2;
        return ay - by;
      });

    // Draw desk ornaments & steaming ceramic coffee mugs beside every occupied worker desk
    for (const agent of visibleAgents) {
      if (agent.kind !== "manager") {
        const deskLeftX = agent.desk.tileX * TILE_SIZE - 14;
        const deskTopY = agent.desk.tileY * TILE_SIZE - 24;

        // Cute desk ornament on far right corner
        drawDeskOrnament(ctx, agent.avatar.deskOrnament, deskLeftX + 46, deskTopY + 1);

        // Steaming ceramic coffee mug on left corner next to monitor
        const mugColor =
          OFFICE_PALETTE.mugColors[
            agent.avatar.seed % OFFICE_PALETTE.mugColors.length
          ];
        drawCoffeeMugWithSteam(
          ctx,
          deskLeftX + 5,
          deskTopY + 8,
          mugColor,
          this.tick,
          agent.avatar.seed
        );
      }
    }

    // Draw agents (sprites only; nameplates are a crisp top-layer pass below)
    const labelTargets: Array<{ agent: AgentRecord; ax: number; ay: number }> = [];
    for (const agent of visibleAgents) {
      const anim = this.spriteStates.get(agent.id);
      const ax = anim
        ? anim.pixelX
        : agent.desk.tileX * TILE_SIZE + TILE_SIZE / 2;
      const ay = anim
        ? anim.pixelY
        : agent.desk.tileY * TILE_SIZE + TILE_SIZE / 2;
      const isWalking = Boolean(anim && anim.path.length > 0);
      const isSelected = agent.id === this.selectedAgentId;

      if (agent.id === this.spotlightAgentId && this.spotlightFrames % 12 < 6) {
        ctx.strokeStyle = "#E85A4F";
        ctx.lineWidth = 2.5;
        ctx.strokeRect(ax - 18, ay - 30, 36, 44);
      }

      drawAgentSprite(ctx, agent, ax, ay, this.tick, isWalking, isSelected);
      labelTargets.push({ agent, ax, ay });
    }

    // Flying projectiles (paper airplane whispers)
    for (const proj of this.projectiles) {
      if (proj.floorIndex !== this.currentFloor) continue;
      const px =
        (proj.fromX + (proj.toX - proj.fromX) * proj.progress) * TILE_SIZE +
        TILE_SIZE / 2;
      const py =
        (proj.fromY + (proj.toY - proj.fromY) * proj.progress) * TILE_SIZE -
        Math.sin(proj.progress * Math.PI) * 34;
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(Math.round(px) - 6, Math.round(py) - 4, 12, 7);
      ctx.fillStyle = proj.kind === "whisper" ? "#F8FAFC" : "#F2A93B";
      ctx.fillRect(Math.round(px) - 5, Math.round(py) - 3, 10, 5);
      ctx.fillStyle = "#38BDF8";
      ctx.fillRect(Math.round(px) - 2, Math.round(py) - 1, 4, 2);
    }

    ctx.restore(); // back to CSS-pixel space (still DPR-scaled)

    // --- Screen-space text pass: crisp labels at every zoom level ---
    this.drawScreenSignboards(ctx, t, this.currentFloor, floorState);
    this.drawScreenNameplates(ctx, t, labelTargets);
  }

  private drawScreenSignboards(
    ctx: CanvasRenderingContext2D,
    t: ViewportTransform,
    floorIndex: number,
    floorState: FloorState | undefined
  ): void {
    for (const label of getSignLabels(floorIndex, floorState)) {
      const sx = t.offsetX + label.x * t.scale;
      const sy = t.offsetY + label.y * t.scale;
      drawSignboardScreen(ctx, sx, sy, label.text, label.align);
    }
  }

  private drawScreenNameplates(
    ctx: CanvasRenderingContext2D,
    t: ViewportTransform,
    targets: Array<{ agent: AgentRecord; ax: number; ay: number }>
  ): void {
    const isHighlighted = (a: AgentRecord) =>
      a.id === this.selectedAgentId || a.id === this.hoveredAgentId;

    // Draw highlighted nameplates last so they always sit on top.
    const ordered = [...targets].sort(
      (l, r) => Number(isHighlighted(l.agent)) - Number(isHighlighted(r.agent))
    );

    for (const { agent, ax, ay } of ordered) {
      const show =
        isHighlighted(agent) ||
        agent.loopAlert.severity !== "none" ||
        agent.kind === "manager";
      if (!show) continue;
      const sx = t.offsetX + ax * t.scale;
      const sy = t.offsetY + (ay + 15) * t.scale;
      drawNamePillScreen(ctx, sx, sy, agent);
    }
  }
}

/** Crisp screen-space nameplate (CSS pixels, >= 10px font floor). */
function drawNamePillScreen(
  ctx: CanvasRenderingContext2D,
  cx: number,
  topY: number,
  agent: AgentRecord
): void {
  const label = agent.role.slice(0, 18);
  const fontSize = 11;
  ctx.font = `bold ${fontSize}px "Segoe UI", sans-serif`;
  ctx.textBaseline = "alphabetic";
  const w = Math.max(54, Math.ceil(ctx.measureText(label).width) + 14);
  const h = 17;
  const rx = Math.round(cx - w / 2);
  const ry = Math.round(topY);

  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(rx - 1, ry - 1, w + 2, h + 2);
  ctx.fillStyle =
    agent.loopAlert.severity === "red"
      ? "#991B1B"
      : agent.loopAlert.severity === "amber"
      ? "#92400E"
      : "rgba(37, 45, 58, 0.94)";
  ctx.fillRect(rx, ry, w, h);

  ctx.fillStyle = "#F3EFE6";
  ctx.textAlign = "center";
  ctx.fillText(label, Math.round(cx), ry + 12.5);
  ctx.textAlign = "left";
}

/** Crisp screen-space signboard plaque (CSS pixels, >= 10px font floor). */
function drawSignboardScreen(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  align: "left" | "center"
): void {
  const fontSize = 11;
  ctx.font = `bold ${fontSize}px "Segoe UI", sans-serif`;
  ctx.textBaseline = "alphabetic";
  const w = Math.max(76, Math.ceil(ctx.measureText(text).width) + 18);
  const h = 18;
  const px = Math.round(align === "center" ? x - w / 2 : x);
  const py = Math.round(y);

  ctx.fillStyle = OFFICE_PALETTE.shadow;
  ctx.fillRect(px + 2, py + 2, w, h);
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px, py, w, h);
  ctx.fillStyle = "#252D3A";
  ctx.fillRect(px + 1, py + 1, w - 2, h - 2);
  ctx.strokeStyle = OFFICE_PALETTE.amber;
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 2.5, py + 2.5, w - 5, h - 5);

  ctx.fillStyle = "#F3EFE6";
  ctx.textAlign = "center";
  ctx.fillText(text, px + w / 2, py + 13);
  ctx.textAlign = "left";
}
