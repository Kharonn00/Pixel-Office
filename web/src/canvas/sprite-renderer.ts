import type { AgentRecord, DeskOrnament } from "../../../shared/types.js";
import { OFFICE_PALETTE } from "./palette.js";

/**
 * Draws a cute ceramic coffee mug with slow, gentle translucent steam wisps.
 */
export function drawCoffeeMugWithSteam(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  mugColor: string,
  tick: number,
  seed: number
): void {
  const x = Math.round(px);
  const y = Math.round(py);

  // Soft mug shadow on desk
  ctx.fillStyle = OFFICE_PALETTE.shadowSoft;
  ctx.fillRect(x, y + 6, 8, 2);

  // Ceramic mug outline + body + handle
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(x, y, 7, 7);
  ctx.fillRect(x + 7, y + 1, 2, 4);

  ctx.fillStyle = mugColor;
  ctx.fillRect(x + 1, y + 1, 5, 5);
  ctx.fillRect(x + 7, y + 2, 1, 2);

  // Mug highlight + dark coffee rim
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.fillRect(x + 1, y + 2, 1, 3);
  ctx.fillStyle = OFFICE_PALETTE.coffeeDark;
  ctx.fillRect(x + 1, y + 1, 5, 1);

  // Slow, calm drifting pixel steam wisps (3 staggered puffs)
  for (let i = 0; i < 3; i++) {
    const phase = ((tick * 0.012 + i / 3 + (seed % 17) * 0.07) % 1);
    const rise = phase * 11;
    const sway = Math.sin(phase * Math.PI * 2 + i) * 1.4;
    const alpha = Math.sin(phase * Math.PI) * 0.52;
    if (alpha <= 0.04) continue;
    ctx.fillStyle = `rgba(255, 250, 242, ${alpha.toFixed(2)})`;
    const sx = Math.round(x + 2.5 + sway);
    const sy = Math.round(y - 2 - rise);
    ctx.fillRect(sx, sy, 2, 2);
  }
}

export function drawDeskOrnament(
  ctx: CanvasRenderingContext2D,
  ornament: DeskOrnament,
  px: number,
  py: number
): void {
  const x = Math.round(px);
  const y = Math.round(py);
  ctx.fillStyle = OFFICE_PALETTE.shadowSoft;
  ctx.fillRect(x, y + 8, 9, 2);

  switch (ornament) {
    case "rubber_duck":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x + 1, y + 1, 7, 7);
      ctx.fillStyle = "#FACC15";
      ctx.fillRect(x + 2, y + 2, 5, 5);
      ctx.fillStyle = "#FEF08A";
      ctx.fillRect(x + 2, y + 2, 3, 2);
      ctx.fillStyle = "#FB923C";
      ctx.fillRect(x + 7, y + 3, 2, 2);
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x + 5, y + 3, 1, 1);
      break;
    case "tiny_cactus":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x + 1, y + 4, 7, 5);
      ctx.fillRect(x + 2, y, 5, 5);
      ctx.fillStyle = OFFICE_PALETTE.potBase;
      ctx.fillRect(x + 2, y + 5, 5, 3);
      ctx.fillStyle = OFFICE_PALETTE.leafMid;
      ctx.fillRect(x + 3, y + 1, 3, 4);
      ctx.fillStyle = OFFICE_PALETTE.leafHi;
      ctx.fillRect(x + 3, y + 1, 1, 3);
      ctx.fillStyle = "#F472B6";
      ctx.fillRect(x + 4, y, 2, 1);
      break;
    case "coffee_tower":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x + 1, y + 3, 6, 6);
      ctx.fillRect(x + 2, y, 5, 4);
      ctx.fillStyle = "#F8FAFC";
      ctx.fillRect(x + 2, y + 4, 4, 4);
      ctx.fillStyle = "#E2E8F0";
      ctx.fillRect(x + 3, y + 1, 3, 2);
      break;
    case "pixel_cat":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x + 1, y + 1, 7, 7);
      ctx.fillStyle = "#F59E0B";
      ctx.fillRect(x + 2, y + 2, 5, 5);
      ctx.fillRect(x + 2, y + 1, 1, 1);
      ctx.fillRect(x + 6, y + 1, 1, 1);
      ctx.fillStyle = "#FEF3C7";
      ctx.fillRect(x + 3, y + 5, 3, 2);
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x + 3, y + 3, 1, 1);
      ctx.fillRect(x + 5, y + 3, 1, 1);
      break;
    case "lava_lamp":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x + 2, y, 5, 9);
      ctx.fillStyle = "#7C3AED";
      ctx.fillRect(x + 3, y + 1, 3, 6);
      ctx.fillStyle = "#F472B6";
      ctx.fillRect(x + 3, y + 3, 2, 2);
      ctx.fillStyle = "#94A3B8";
      ctx.fillRect(x + 3, y + 7, 3, 1);
      break;
    case "sticky_notes":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x + 1, y + 2, 7, 7);
      ctx.fillStyle = "#FDE047";
      ctx.fillRect(x + 2, y + 3, 5, 5);
      ctx.fillStyle = "#CA8A04";
      ctx.fillRect(x + 3, y + 5, 3, 1);
      break;
  }
}

/**
 * Modern 32px-scale indie chibi pixel character with selective dark outlines,
 * 2-tone shading, glossy eyes, calm seated typing animation, and role costumes.
 */
export function drawAgentSprite(
  ctx: CanvasRenderingContext2D,
  agent: AgentRecord,
  cx: number,
  cy: number,
  tick: number,
  isWalking: boolean,
  selected: boolean
): void {
  const { avatar, status } = agent;

  // CALM movement: zero jitter when seated & working!
  const walkStep = isWalking ? Math.floor(tick / 10) % 2 : 0;
  const bob = isWalking
    ? walkStep * 1
    : status === "celebrating"
    ? Math.round(Math.abs(Math.sin(tick * 0.16)) * 3)
    : 0;

  const x = Math.round(cx);
  const y = Math.round(cy - bob);

  // Selection spotlight ring
  if (selected) {
    ctx.strokeStyle = OFFICE_PALETTE.amber;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(x, cy + 9, 13, 6, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Soft contact shadow
  ctx.fillStyle = OFFICE_PALETTE.shadow;
  ctx.beginPath();
  ctx.ellipse(x, cy + 8, 9, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // Future skill procedural cape (behind body)
  if (avatar.outfit === "cape") {
    ctx.fillStyle = OFFICE_PALETTE.outline;
    ctx.fillRect(x - 10, y - 5, 20, 12);
    ctx.fillStyle = avatar.badgeColor;
    ctx.fillRect(x - 9, y - 4, 18, 10);
    ctx.fillStyle = "rgba(0,0,0,0.16)";
    ctx.fillRect(x - 9, y + 3, 18, 3);
  }

  // Legs & shaded shoes
  const leftFootDy = isWalking ? (walkStep === 0 ? -1 : 1) : 0;
  const rightFootDy = isWalking ? (walkStep === 0 ? 1 : -1) : 0;
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(x - 6, y + 4 + leftFootDy, 5, 5);
  ctx.fillRect(x + 1, y + 4 + rightFootDy, 5, 5);
  ctx.fillStyle = "#334155";
  ctx.fillRect(x - 5, y + 4 + leftFootDy, 3, 3);
  ctx.fillRect(x + 2, y + 4 + rightFootDy, 3, 3);
  ctx.fillStyle = "#1E293B";
  ctx.fillRect(x - 5, y + 7 + leftFootDy, 3, 1);
  ctx.fillRect(x + 2, y + 7 + rightFootDy, 3, 1);

  // Torso / Layered Outfit with selective outline
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(x - 8, y - 6, 16, 11);

  const torsoBase =
    avatar.outfit === "labcoat"
      ? "#EEF2F7"
      : avatar.outfit === "suit"
      ? "#334155"
      : avatar.outfit === "cardigan"
      ? "#6B7C93"
      : avatar.shirtColor;
  ctx.fillStyle = torsoBase;
  ctx.fillRect(x - 7, y - 5, 14, 9);

  // Outfit shading & details
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.fillRect(x - 7, y - 5, 14, 2);
  ctx.fillStyle = "rgba(0,0,0,0.15)";
  ctx.fillRect(x - 7, y + 2, 14, 2);

  if (avatar.outfit === "suit") {
    // Crisp white shirt V + amber/coral tie
    ctx.fillStyle = "#F8FAFC";
    ctx.fillRect(x - 2, y - 5, 4, 5);
    ctx.fillStyle = avatar.badgeColor;
    ctx.fillRect(x - 1, y - 4, 2, 6);
  } else if (avatar.outfit === "labcoat" || avatar.outfit === "cardigan") {
    ctx.fillStyle = avatar.shirtColor;
    ctx.fillRect(x - 2, y - 5, 4, 8);
  } else if (avatar.outfit === "hoodie") {
    ctx.fillStyle = "rgba(255,255,255,0.7)";
    ctx.fillRect(x - 2, y - 4, 1, 4);
    ctx.fillRect(x + 1, y - 4, 1, 4);
  } else if (avatar.outfit === "smock") {
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.fillRect(x - 4, y - 1, 8, 4);
  }

  // Calm typing hands (gentle alternating 1px keyboard tap, zero body shaking!)
  const isTyping = !isWalking && (status === "working" || status === "loop_amber");
  const tapPhase = Math.floor((tick + (avatar.seed % 11)) / 14) % 2;
  const leftHandY = isTyping ? y - 2 - (tapPhase === 0 ? 1 : 0) : y - 1;
  const rightHandY = isTyping ? y - 2 - (tapPhase === 1 ? 1 : 0) : y - 1;

  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(x - 10, leftHandY, 4, 4);
  ctx.fillRect(x + 6, rightHandY, 4, 4);
  ctx.fillStyle = avatar.skinTone;
  ctx.fillRect(x - 9, leftHandY + 1, 2, 2);
  ctx.fillRect(x + 7, rightHandY + 1, 2, 2);

  // Rounded Chibi Head with selective dark outline
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(x - 8, y - 19, 16, 13);
  ctx.fillRect(x - 7, y - 20, 14, 15);

  ctx.fillStyle = avatar.skinTone;
  ctx.fillRect(x - 7, y - 18, 14, 12);
  // Subtle warm chin shadow
  ctx.fillStyle = "rgba(92, 48, 32, 0.14)";
  ctx.fillRect(x - 7, y - 8, 14, 2);

  // Rosy chibi cheeks
  ctx.fillStyle = "rgba(244, 114, 182, 0.34)";
  ctx.fillRect(x - 6, y - 11, 2, 2);
  ctx.fillRect(x + 4, y - 11, 2, 2);

  // Shaded Hairstyle (6 modern indie styles + highlight shine)
  drawHair(ctx, avatar.hairStyle, avatar.hairColor, x, y - 20);

  // Expressive Glossy Chibi Eyes (slow natural blink)
  const isBlinking = (tick + (avatar.seed % 180)) % 210 < 5;
  if (status === "loop_red") {
    // Dizzy X_X eyes
    ctx.fillStyle = OFFICE_PALETTE.outline;
    ctx.fillRect(x - 5, y - 13, 3, 1);
    ctx.fillRect(x - 4, y - 14, 1, 3);
    ctx.fillRect(x + 2, y - 13, 3, 1);
    ctx.fillRect(x + 3, y - 14, 1, 3);
  } else if (status === "celebrating") {
    // Happy ^_^ curved eyes
    ctx.fillStyle = OFFICE_PALETTE.outline;
    ctx.fillRect(x - 5, y - 13, 3, 1);
    ctx.fillRect(x - 4, y - 14, 1, 1);
    ctx.fillRect(x + 2, y - 13, 3, 1);
    ctx.fillRect(x + 3, y - 14, 1, 1);
  } else if (isBlinking) {
    ctx.fillStyle = OFFICE_PALETTE.outline;
    ctx.fillRect(x - 5, y - 12, 3, 1);
    ctx.fillRect(x + 2, y - 12, 3, 1);
  } else {
    // 2-tone glossy anime-chibi eyes
    ctx.fillStyle = OFFICE_PALETTE.outline;
    ctx.fillRect(x - 5, y - 14, 3, 3);
    ctx.fillRect(x + 2, y - 14, 3, 3);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(x - 5, y - 14, 1, 1);
    ctx.fillRect(x + 2, y - 14, 1, 1);
  }

  // Hat / Headgear
  drawHat(ctx, avatar.hat, avatar.badgeColor, x, y - 20);

  // Role Prop or Break-Room Steaming Mug
  if (status === "break_room") {
    const mugColor =
      OFFICE_PALETTE.mugColors[avatar.seed % OFFICE_PALETTE.mugColors.length];
    drawCoffeeMugWithSteam(ctx, x - 14, y - 4, mugColor, tick, avatar.seed);
  } else {
    drawProp(ctx, avatar.prop, x + 9, y - 4);
  }

  // Status FX overlays
  if (status === "thinking") {
    // Lifted above the head so it never overlaps desk ornaments/monitors.
    drawThoughtBubble(ctx, x + 8, y - 37, tick);
  } else if (status === "loop_amber") {
    // Calm slow sweat drop
    const dropY = y - 18 + Math.floor((tick % 48) / 16);
    ctx.fillStyle = OFFICE_PALETTE.outline;
    ctx.fillRect(x + 8, dropY, 4, 5);
    ctx.fillStyle = "#38BDF8";
    ctx.fillRect(x + 9, dropY + 1, 2, 3);
    ctx.fillStyle = "#E0F2FE";
    ctx.fillRect(x + 9, dropY + 1, 1, 1);
  } else if (status === "loop_red") {
    drawLoopingFx(ctx, x, y - 26, cy, tick);
  } else if (status === "celebrating") {
    drawConfetti(ctx, x, y - 28, tick);
  }
}

function drawHair(
  ctx: CanvasRenderingContext2D,
  style: number,
  color: string,
  x: number,
  topY: number
): void {
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(x - 8, topY - 1, 16, 6);
  ctx.fillStyle = color;
  ctx.fillRect(x - 7, topY, 14, 5);

  // Specular hair shine band
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.fillRect(x - 5, topY + 1, 10, 1);

  switch (style % 6) {
    case 0: // Layered bob
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x - 9, topY + 2, 3, 9);
      ctx.fillRect(x + 6, topY + 2, 3, 9);
      ctx.fillStyle = color;
      ctx.fillRect(x - 8, topY + 2, 2, 8);
      ctx.fillRect(x + 6, topY + 2, 2, 8);
      break;
    case 1: // Tousled tuft
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x - 3, topY - 3, 6, 3);
      ctx.fillStyle = color;
      ctx.fillRect(x - 2, topY - 2, 4, 2);
      break;
    case 2: // Side ponytail
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x + 7, topY + 1, 4, 7);
      ctx.fillStyle = color;
      ctx.fillRect(x + 7, topY + 2, 3, 5);
      break;
    case 3: // Fluffy curls
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x - 9, topY, 18, 6);
      ctx.fillStyle = color;
      ctx.fillRect(x - 8, topY + 1, 16, 4);
      break;
    case 4: // Side-swept bangs
      ctx.fillStyle = color;
      ctx.fillRect(x - 6, topY + 4, 5, 2);
      ctx.fillRect(x + 2, topY + 4, 4, 1);
      break;
    case 5: // Cozy top bun
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x - 4, topY - 5, 8, 5);
      ctx.fillStyle = color;
      ctx.fillRect(x - 3, topY - 4, 6, 4);
      break;
  }
}

function drawHat(
  ctx: CanvasRenderingContext2D,
  hat: string,
  badgeColor: string,
  x: number,
  topY: number
): void {
  switch (hat) {
    case "beret":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x - 9, topY - 4, 16, 5);
      ctx.fillRect(x - 2, topY - 6, 3, 2);
      ctx.fillStyle = badgeColor;
      ctx.fillRect(x - 8, topY - 3, 14, 3);
      ctx.fillStyle = "rgba(255,255,255,0.28)";
      ctx.fillRect(x - 6, topY - 3, 8, 1);
      break;
    case "hardhat":
    case "visor": {
      const col = hat === "hardhat" ? "#FACC15" : badgeColor;
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x - 8, topY - 4, 16, 5);
      ctx.fillRect(x - 9, topY, 18, 2);
      ctx.fillStyle = col;
      ctx.fillRect(x - 7, topY - 3, 14, 4);
      ctx.fillStyle = "rgba(255,255,255,0.4)";
      ctx.fillRect(x - 2, topY - 3, 4, 2);
      break;
    }
    case "goggles":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x - 7, topY + 1, 14, 5);
      ctx.fillStyle = "#38BDF8";
      ctx.fillRect(x - 6, topY + 2, 5, 3);
      ctx.fillRect(x + 1, topY + 2, 5, 3);
      ctx.fillStyle = "#E0F2FE";
      ctx.fillRect(x - 5, topY + 2, 2, 1);
      ctx.fillRect(x + 2, topY + 2, 2, 1);
      break;
    case "glasses":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x - 6, topY + 5, 5, 5);
      ctx.fillRect(x + 1, topY + 5, 5, 5);
      ctx.fillRect(x - 1, topY + 7, 2, 1);
      ctx.fillStyle = "rgba(224, 242, 254, 0.45)";
      ctx.fillRect(x - 5, topY + 6, 3, 3);
      ctx.fillRect(x + 2, topY + 6, 3, 3);
      break;
    case "helmet":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(x - 8, topY - 4, 16, 6);
      ctx.fillStyle = "#A78BFA";
      ctx.fillRect(x - 7, topY - 3, 14, 4);
      ctx.fillStyle = "#DDD6FE";
      ctx.fillRect(x - 4, topY - 3, 8, 1);
      break;
  }
}

function drawProp(
  ctx: CanvasRenderingContext2D,
  prop: string,
  px: number,
  py: number
): void {
  switch (prop) {
    case "paintbrush":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(px, py - 5, 3, 9);
      ctx.fillStyle = "#B45309";
      ctx.fillRect(px + 1, py - 2, 1, 5);
      ctx.fillStyle = "#E85A4F";
      ctx.fillRect(px + 1, py - 4, 1, 2);
      break;
    case "magnifying_glass":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(px, py - 4, 6, 6);
      ctx.fillRect(px + 2, py + 2, 2, 3);
      ctx.fillStyle = "#7DD3FC";
      ctx.fillRect(px + 1, py - 3, 4, 4);
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(px + 1, py - 3, 1, 1);
      break;
    case "wrench":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(px, py - 4, 4, 8);
      ctx.fillStyle = "#CBD5E1";
      ctx.fillRect(px + 1, py - 3, 2, 6);
      break;
    case "clipboard":
      ctx.fillStyle = OFFICE_PALETTE.outline;
      ctx.fillRect(px, py - 4, 6, 8);
      ctx.fillStyle = "#D97706";
      ctx.fillRect(px + 1, py - 3, 4, 6);
      ctx.fillStyle = "#F8FAFC";
      ctx.fillRect(px + 2, py - 2, 2, 4);
      break;
  }
}

function drawThoughtBubble(
  ctx: CanvasRenderingContext2D,
  px: number,
  py: number,
  tick: number
): void {
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(px - 1, py - 1, 18, 11);
  ctx.fillRect(px - 4, py + 10, 4, 4);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(px, py, 16, 9);
  ctx.fillRect(px - 3, py + 11, 2, 2);

  const activeDot = Math.floor(tick / 18) % 3;
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = i === activeDot ? OFFICE_PALETTE.amber : "#64748B";
    ctx.fillRect(px + 3 + i * 4, py + 3 + (i === activeDot ? -1 : 0), 2, 2);
  }
}

function drawLoopingFx(
  ctx: CanvasRenderingContext2D,
  x: number,
  starY: number,
  baseY: number,
  tick: number
): void {
  // Smooth orbiting golden dizzy stars
  const angle = tick * 0.08;
  for (let i = 0; i < 2; i++) {
    const sx = Math.round(x + Math.cos(angle + i * Math.PI) * 9);
    const sy = Math.round(starY + Math.sin(angle + i * Math.PI) * 3);
    ctx.fillStyle = OFFICE_PALETTE.outline;
    ctx.fillRect(sx - 1, sy - 1, 5, 5);
    ctx.fillStyle = "#FACC15";
    ctx.fillRect(sx, sy, 3, 3);
    ctx.fillStyle = "#FEF9C3";
    ctx.fillRect(sx + 1, sy + 1, 1, 1);
  }

  // Outlined miniature flaming pixel trashcan beside desk
  const tx = x + 12;
  const ty = baseY;
  ctx.fillStyle = OFFICE_PALETTE.outline;
  ctx.fillRect(tx - 1, ty - 1, 10, 10);
  ctx.fillStyle = "#64748B";
  ctx.fillRect(tx, ty, 8, 8);
  ctx.fillStyle = "#94A3B8";
  ctx.fillRect(tx + 1, ty + 1, 2, 6);

  // Flickering flame
  const flick = Math.floor(tick / 8) % 2;
  ctx.fillStyle = "#EF4444";
  ctx.fillRect(tx, ty - 5, 8, 5);
  ctx.fillStyle = "#F97316";
  ctx.fillRect(tx + 1, ty - 7 - flick, 6, 6);
  ctx.fillStyle = "#FACC15";
  ctx.fillRect(tx + 2, ty - 6 - flick, 4, 4);
}

function drawConfetti(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  tick: number
): void {
  const colors = ["#F2A93B", "#4DC591", "#E85A4F", "#38BDF8", "#F472B6"];
  for (let i = 0; i < 5; i++) {
    const ox = Math.round(Math.sin(tick * 0.06 + i * 1.4) * 12);
    const oy = ((i * 6 + Math.floor(tick * 0.35)) % 14) - 7;
    ctx.fillStyle = colors[i];
    ctx.fillRect(x + ox, y + oy, 3, 3);
  }
}
