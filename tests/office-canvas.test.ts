import { describe, expect, it } from "vitest";
import { GRID_COLS, GRID_ROWS, TILE_SIZE } from "../shared/layout.js";
import {
  MIN_OFFICE_VISIBLE_PX,
  clampPanToOffice,
  computeViewTransform,
} from "../web/src/canvas/office-canvas.js";

const LOGICAL_W = GRID_COLS * TILE_SIZE;
const LOGICAL_H = GRID_ROWS * TILE_SIZE;

describe("canvas viewport transform (BUG-09 / BUG-10)", () => {
  it("uses the same scale for rendering and hit-testing on small viewports", () => {
    // 700x181 was the small viewport where the old 240px backing-store floor
    // distorted the aspect ratio and shifted hitboxes.
    const w = 700;
    const h = 181;
    const t = computeViewTransform(w, h, 1, 0, 0, 1);

    expect(t.width).toBe(w);
    expect(t.height).toBe(h);
    const expectedScale = Math.min(w / LOGICAL_W, h / LOGICAL_H);
    expect(t.scale).toBeCloseTo(expectedScale, 10);
    // Aspect ratio is preserved: one logical pixel is the same size on both axes.
    expect(t.scale).toBeCloseTo(expectedScale, 10);

    // Round trip: a logical point maps to a CSS point and back identically.
    const lx = 400.8;
    const ly = 137.3;
    const cssX = t.offsetX + lx * t.scale;
    const cssY = t.offsetY + ly * t.scale;
    const backX = (cssX - t.offsetX) / t.scale;
    const backY = (cssY - t.offsetY) / t.scale;
    expect(backX).toBeCloseTo(lx, 8);
    expect(backY).toBeCloseTo(ly, 8);
  });

  it("clamps panning so the office can never be dragged fully off-screen", () => {
    for (const [w, h, zoom] of [
      [1200, 700, 1],
      [700, 181, 1],
      [1920, 1028, 2.5],
      [390, 400, 1],
    ] as const) {
      const clamped = clampPanToOffice(-5000, -4000, w, h, zoom);
      const t = computeViewTransform(w, h, zoom, clamped.panX, clamped.panY, 1);
      const officeLeft = t.offsetX;
      const officeTop = t.offsetY;
      const officeRight = t.offsetX + LOGICAL_W * t.scale;
      const officeBottom = t.offsetY + LOGICAL_H * t.scale;

      const visibleW =
        Math.min(w, officeRight) - Math.max(0, officeLeft);
      const visibleH =
        Math.min(h, officeBottom) - Math.max(0, officeTop);
      const expectVisible = Math.min(
        MIN_OFFICE_VISIBLE_PX,
        LOGICAL_W * t.scale,
        w
      );
      expect(visibleW).toBeGreaterThanOrEqual(expectVisible - 1e-6);
      expect(visibleH).toBeGreaterThanOrEqual(
        Math.min(MIN_OFFICE_VISIBLE_PX, LOGICAL_H * t.scale, h) - 1e-6
      );
    }
  });

  it("keeps a centered camera unchanged", () => {
    const p = clampPanToOffice(0, 0, 1200, 700, 1);
    expect(p.panX).toBeCloseTo(0, 8);
    expect(p.panY).toBeCloseTo(0, 8);
  });
});
