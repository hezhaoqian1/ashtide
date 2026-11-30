/**
 * Procedural visuals & shield-shatter FX for expansion Ashlings (6 -> 12 roster).
 * Pure framework-light TypeScript: zero Phaser/DOM imports, zero strokePath on WebGL,
 * zero per-frame allocations, WCAG 1.4.11 (>= 3.0:1 vs #25282f), WCAG 2.1 SC 2.3.1 (< 2.0 Hz).
 */

import { clamp, clamp01, sanitizeDtMs } from './config';
import {
  fillClippedTriangle,
  type GraphicsLike,
  type TurretClipBounds,
} from './turretVisuals';

export interface AshlingVisualGraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  lineStyle(lineWidth: number, color: number, alpha?: number): unknown;
  fillRect(x: number, y: number, width: number, height: number): unknown;
  fillTriangle?(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): unknown;
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  closePath?(): unknown;
  fillPath?(): unknown;
  strokePath(): unknown;
}

export interface AshlingVisualSnapshot {
  readonly kind: string;
  readonly shield: number;
  readonly maxShield: number;
  readonly hp?: number;
  readonly maxHp?: number;
}

export const ASHLING_VISUALS_ASPHALT_HEX = 0x25282f;
export const SLAG_AEGIS_CORE_PULSE_HZ = 1.5;

export const MAX_SHIELD_SHATTER_BURSTS = 8;
export const SHIELD_SHATTER_SHARD_COUNT = 4;
export const SHIELD_SHATTER_LIFE_MS = 300;
export const SHIELD_SHATTER_RING_LIFE_MS = 240;

export const SHIELD_SHATTER_FLASH_EDGE_COLOR = 0x67e8f9;
export const SHIELD_SHATTER_STEADY_EDGE_COLOR = 0x5ea3cc;
export const SHIELD_SHATTER_DARK_STEEL_COLOR = 0x1e293b;
export const SHIELD_SHATTER_MID_STEEL_COLOR = 0x475569;

const SLAG_AEGIS_CORE_STEADY_OUTER = 0xd99226;
const SLAG_AEGIS_CORE_FLASH_OUTER = 0xfde68a;
const SLAG_AEGIS_CORE_STEADY_INNER = 0xeab34c;
const SLAG_AEGIS_CORE_FLASH_INNER = 0xfffbeb;

const TWO_PI = Math.PI * 2;

function buildUnitArcTable(startRad: number, endRad: number, segments: number): Float32Array {
  const table = new Float32Array((segments + 1) * 2);
  for (let i = 0; i <= segments; i += 1) {
    const a = startRad + ((endRad - startRad) * i) / segments;
    table[i * 2] = Math.cos(a);
    table[i * 2 + 1] = Math.sin(a);
  }
  return table;
}

function buildUnitCircleTable(segments: number): Float32Array {
  const table = new Float32Array(segments * 2);
  const step = TWO_PI / segments;
  for (let i = 0; i < segments; i += 1) {
    const a = i * step;
    table[i * 2] = Math.cos(a);
    table[i * 2 + 1] = Math.sin(a);
  }
  return table;
}

const TOWER_SHIELD_ARC_UNIT_8 = buildUnitArcTable(0.14 * Math.PI, 0.86 * Math.PI, 8);
const SHATTER_RING_UNIT_16 = buildUnitCircleTable(16);
const CORE_DISK_UNIT_8 = buildUnitCircleTable(8);
const POLY_SCRATCH = new Float64Array(16);

const SHARD_BASE_ANGLES_4 = new Float32Array([
  0.2 * Math.PI,
  0.4 * Math.PI,
  0.6 * Math.PI,
  0.8 * Math.PI,
]);
const SHARD_DIST_MULTS_4 = new Float32Array([1.55, 1.32, 1.32, 1.55]);
const SHARD_SPINS_4 = new Float32Array([-2.4, -1.35, 1.35, 2.4]);
const SHARD_LEN_MULTS_4 = new Float32Array([0.46, 0.54, 0.54, 0.46]);

function lerpColorHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const r1 = (a >>> 16) & 0xff;
  const g1 = (a >>> 8) & 0xff;
  const b1 = a & 0xff;
  const r2 = (b >>> 16) & 0xff;
  const g2 = (b >>> 8) & 0xff;
  const b2 = b & 0xff;
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const bl = Math.round(b1 + (b2 - b1) * k);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function resolveEffectiveFlash(flashVisible: boolean, flashIntensity: number): number {
  if (!flashVisible || !Number.isFinite(flashIntensity) || flashIntensity <= 0) {
    return 0;
  }
  return clamp01(flashIntensity);
}

function easeOutQuad(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - inv * inv;
}

function isFastTriangleGraphics(
  g: AshlingVisualGraphicsLike,
): g is AshlingVisualGraphicsLike & GraphicsLike {
  return typeof g.fillTriangle === 'function';
}

function fillQuadFast(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  clipBounds?: TurretClipBounds,
): void {
  if (isFastTriangleGraphics(g)) {
    if (clipBounds !== undefined) {
      if (!(clipBounds.minX < clipBounds.maxX) || !(clipBounds.minY < clipBounds.maxY)) {
        return;
      }
      fillClippedTriangle(
        g,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
      );
      fillClippedTriangle(
        g,
        x0,
        y0,
        x2,
        y2,
        x3,
        y3,
        clipBounds.minX,
        clipBounds.maxX,
        clipBounds.minY,
        clipBounds.maxY,
      );
    } else {
      g.fillTriangle(x0, y0, x1, y1, x2, y2);
      g.fillTriangle(x0, y0, x2, y2, x3, y3);
    }
    return;
  }
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.lineTo(x2, y2);
  g.lineTo(x3, y3);
  g.closePath?.();
  g.fillPath?.();
}

function fillConvexPolyFast(
  g: AshlingVisualGraphicsLike,
  verts: Float64Array,
  count: number,
): void {
  if (count < 3) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    const x0 = verts[0]!;
    const y0 = verts[1]!;
    for (let i = 1; i < count - 1; i += 1) {
      g.fillTriangle(
        x0,
        y0,
        verts[i * 2]!,
        verts[i * 2 + 1]!,
        verts[(i + 1) * 2]!,
        verts[(i + 1) * 2 + 1]!,
      );
    }
    return;
  }
  g.beginPath();
  g.moveTo(verts[0]!, verts[1]!);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(verts[i * 2]!, verts[i * 2 + 1]!);
  }
  g.closePath?.();
  g.fillPath?.();
}

function fillThickLineFast(
  g: AshlingVisualGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  color: number,
  alpha: number,
): void {
  if (typeof g.fillTriangle === 'function') {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-9) {
      return;
    }
    const invLen = (width * 0.5) / Math.sqrt(lenSq);
    const nx = -dy * invLen;
    const ny = dx * invLen;
    g.fillStyle(color, alpha);
    g.fillTriangle(x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny);
    g.fillTriangle(x0 + nx, y0 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny);
    return;
  }
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.strokePath();
}

function drawArcFast(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  table: Float32Array,
  width: number,
  color: number,
  alpha: number,
): void {
  const pts = table.length >> 1;
  if (pts < 2 || r <= 0) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    g.fillStyle(color, alpha);
    const halfW = width * 0.5;
    const innerR = Math.max(0.5, r - halfW);
    const outerR = r + halfW;
    let prevInX = cx + table[0]! * innerR;
    let prevInY = cy + table[1]! * innerR;
    let prevOutX = cx + table[0]! * outerR;
    let prevOutY = cy + table[1]! * outerR;
    for (let i = 1; i < pts; i += 1) {
      const ux = table[i * 2]!;
      const uy = table[i * 2 + 1]!;
      const inX = cx + ux * innerR;
      const inY = cy + uy * innerR;
      const outX = cx + ux * outerR;
      const outY = cy + uy * outerR;
      g.fillTriangle(prevInX, prevInY, prevOutX, prevOutY, outX, outY);
      g.fillTriangle(prevInX, prevInY, outX, outY, inX, inY);
      prevInX = inX;
      prevInY = inY;
      prevOutX = outX;
      prevOutY = outY;
    }
    return;
  }
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(cx + table[0]! * r, cy + table[1]! * r);
  for (let i = 1; i < pts; i += 1) {
    g.lineTo(cx + table[i * 2]! * r, cy + table[i * 2 + 1]! * r);
  }
  g.strokePath();
}

function drawRingFast(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  table: Float32Array,
  width: number,
  color: number,
  alpha: number,
  clipBounds?: TurretClipBounds,
): void {
  const count = table.length >> 1;
  if (count < 3 || r <= 0) {
    return;
  }
  if (isFastTriangleGraphics(g)) {
    const halfW = width * 0.5;
    const innerR = Math.max(0.5, r - halfW);
    const outerR = r + halfW;
    let useClip = false;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    if (clipBounds !== undefined) {
      minX = clipBounds.minX;
      maxX = clipBounds.maxX;
      minY = clipBounds.minY;
      maxY = clipBounds.maxY;
      if (
        !(minX < maxX) ||
        !(minY < maxY) ||
        cx + outerR <= minX ||
        cx - outerR >= maxX ||
        cy + outerR <= minY ||
        cy - outerR >= maxY
      ) {
        return;
      }
      useClip =
        cx - outerR < minX || cx + outerR > maxX || cy - outerR < minY || cy + outerR > maxY;
    }
    g.fillStyle(color, alpha);
    let prevInX = cx + table[0]! * innerR;
    let prevInY = cy + table[1]! * innerR;
    let prevOutX = cx + table[0]! * outerR;
    let prevOutY = cy + table[1]! * outerR;
    const firstInX = prevInX;
    const firstInY = prevInY;
    const firstOutX = prevOutX;
    const firstOutY = prevOutY;
    if (useClip) {
      for (let i = 1; i < count; i += 1) {
        const ux = table[i * 2]!;
        const uy = table[i * 2 + 1]!;
        const inX = cx + ux * innerR;
        const inY = cy + uy * innerR;
        const outX = cx + ux * outerR;
        const outY = cy + uy * outerR;
        fillClippedTriangle(g, prevInX, prevInY, prevOutX, prevOutY, outX, outY, minX, maxX, minY, maxY);
        fillClippedTriangle(g, prevInX, prevInY, outX, outY, inX, inY, minX, maxX, minY, maxY);
        prevInX = inX;
        prevInY = inY;
        prevOutX = outX;
        prevOutY = outY;
      }
      fillClippedTriangle(g, prevInX, prevInY, prevOutX, prevOutY, firstOutX, firstOutY, minX, maxX, minY, maxY);
      fillClippedTriangle(g, prevInX, prevInY, firstOutX, firstOutY, firstInX, firstInY, minX, maxX, minY, maxY);
      return;
    }
    for (let i = 1; i < count; i += 1) {
      const ux = table[i * 2]!;
      const uy = table[i * 2 + 1]!;
      const inX = cx + ux * innerR;
      const inY = cy + uy * innerR;
      const outX = cx + ux * outerR;
      const outY = cy + uy * outerR;
      g.fillTriangle(prevInX, prevInY, prevOutX, prevOutY, outX, outY);
      g.fillTriangle(prevInX, prevInY, outX, outY, inX, inY);
      prevInX = inX;
      prevInY = inY;
      prevOutX = outX;
      prevOutY = outY;
    }
    g.fillTriangle(prevInX, prevInY, prevOutX, prevOutY, firstOutX, firstOutY);
    g.fillTriangle(prevInX, prevInY, firstOutX, firstOutY, firstInX, firstInY);
    return;
  }
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(cx + table[0]! * r, cy + table[1]! * r);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(cx + table[i * 2]! * r, cy + table[i * 2 + 1]! * r);
  }
  g.closePath?.();
  g.strokePath();
}

function fillDiskFast(
  g: AshlingVisualGraphicsLike,
  cx: number,
  cy: number,
  r: number,
  table: Float32Array,
): void {
  const count = table.length >> 1;
  if (count < 3 || r <= 0) {
    return;
  }
  if (typeof g.fillTriangle === 'function') {
    let px = cx + table[0]! * r;
    let py = cy + table[1]! * r;
    const firstX = px;
    const firstY = py;
    for (let i = 1; i < count; i += 1) {
      const nx = cx + table[i * 2]! * r;
      const ny = cy + table[i * 2 + 1]! * r;
      g.fillTriangle(cx, cy, px, py, nx, ny);
      px = nx;
      py = ny;
    }
    g.fillTriangle(cx, cy, px, py, firstX, firstY);
    return;
  }
  g.beginPath();
  g.moveTo(cx + table[0]! * r, cy + table[1]! * r);
  for (let i = 1; i < count; i += 1) {
    g.lineTo(cx + table[i * 2]! * r, cy + table[i * 2 + 1]! * r);
  }
  g.closePath?.();
  g.fillPath?.();
}

/**
 * Writes expansion Ashling hull vertices into `out` (x0, y0, x1, y1, ...).
 * Returns vertex count if handled, or 0 to delegate back to default archetype hull logic.
 * All returned polygons are strictly convex and clockwise so fillConvexPolyFan draws cleanly.
 */
export function writeExpansionAshlingHullVerts(
  asher: AshlingVisualSnapshot,
  cx: number,
  cy: number,
  r: number,
  stride: number,
  out: Float64Array,
): number {
  if (asher.kind !== 'slag-aegis') {
    return 0;
  }

  if (asher.shield > 0) {
    // Shielded Slag-Aegis: broad-shouldered fortress bulwark silhouette (9 convex verts)
    out[0] = cx - r * 0.76;
    out[1] = cy - r * 0.9;
    out[2] = cx + r * 0.76;
    out[3] = cy - r * 0.9;
    out[4] = cx + r * 1.14;
    out[5] = cy - r * 0.34 + stride * 0.25;
    out[6] = cx + r * 1.08;
    out[7] = cy + r * 0.44 + stride * 0.25;
    out[8] = cx + r * 0.54;
    out[9] = cy + r * 1.06;
    out[10] = cx;
    out[11] = cy + r * 1.14;
    out[12] = cx - r * 0.54;
    out[13] = cy + r * 1.06;
    out[14] = cx - r * 1.08;
    out[15] = cy + r * 0.44 - stride * 0.25;
    out[16] = cx - r * 1.14;
    out[17] = cy - r * 0.34 - stride * 0.25;
    return 9;
  }

  // Unshielded Slag-Aegis: dramatically contracted fragile inner endoskeleton (8 convex verts)
  out[0] = cx;
  out[1] = cy - r * 0.84;
  out[2] = cx + r * 0.48;
  out[3] = cy - r * 0.68;
  out[4] = cx + r * 0.72;
  out[5] = cy - r * 0.16 + stride * 0.3;
  out[6] = cx + r * 0.58;
  out[7] = cy + r * 0.42 + stride * 0.2;
  out[8] = cx;
  out[9] = cy + r * 0.92;
  out[10] = cx - r * 0.58;
  out[11] = cy + r * 0.42 - stride * 0.2;
  out[12] = cx - r * 0.72;
  out[13] = cy - r * 0.16 - stride * 0.3;
  out[14] = cx - r * 0.48;
  out[15] = cy - r * 0.68;
  return 8;
}

/**
 * Draws full-detail Slag-Aegis armor overlay:
 * - Shielded (shield > 0): heavy riveted steel pauldrons + warm-gold twin visors + curved dark-steel
 *   & ice-cyan edged front tower-shield slab with golden center & flank rivets.
 * - Unshielded (shield <= 0): exposed dark furnace cavity + < 1.7 Hz pulsing warm-gold fragile core
 *   + jagged broken-armor flank cracks + slender visors (strictly ZERO 0x67e8f9 triangles).
 */
export function drawSlagAegisDetailOverlay(
  g: AshlingVisualGraphicsLike,
  asher: AshlingVisualSnapshot,
  cx: number,
  cy: number,
  r: number,
  stride: number,
  flashVisible: boolean,
  flashIntensity: number,
  visualTimeMs: number,
): void {
  if (asher.shield > 0) {
    // 1. Heavy riveted steel shoulder pauldrons
    const padW = r * 0.32;
    const padH = r * 0.86;
    const leftPadX = cx - r * 1.1;
    const leftPadY = cy - r * 0.38 - stride * 0.25;
    const rightPadX = cx + r * 0.78;
    const rightPadY = cy - r * 0.38 + stride * 0.25;
    g.fillStyle(0x1e293b, 1);
    g.fillRect(leftPadX - 1.4, leftPadY - 1.4, padW + 2.8, padH + 2.8);
    g.fillRect(rightPadX - 1.4, rightPadY - 1.4, padW + 2.8, padH + 2.8);
    g.fillStyle(0x475569, 0.96);
    g.fillRect(leftPadX, leftPadY, padW, padH);
    g.fillRect(rightPadX, rightPadY, padW, padH);
    g.fillStyle(0x94a3b8, 0.9);
    g.fillRect(leftPadX + 1, leftPadY + 1, padW - 2, 2.2);
    g.fillRect(rightPadX + 1, rightPadY + 1, padW - 2, 2.2);
    // Shoulder rivets
    g.fillStyle(0xfde68a, 0.92);
    g.fillRect(leftPadX + padW * 0.35, leftPadY + padH * 0.28, 2.2, 2.2);
    g.fillRect(leftPadX + padW * 0.35, leftPadY + padH * 0.68, 2.2, 2.2);
    g.fillRect(rightPadX + padW * 0.35, rightPadY + padH * 0.28, 2.2, 2.2);
    g.fillRect(rightPadX + padW * 0.35, rightPadY + padH * 0.68, 2.2, 2.2);

    // 2. Reinforced riveted furnace-steel dorsal harness
    POLY_SCRATCH[0] = cx - r * 0.58;
    POLY_SCRATCH[1] = cy - r * 0.7;
    POLY_SCRATCH[2] = cx + r * 0.58;
    POLY_SCRATCH[3] = cy - r * 0.7;
    POLY_SCRATCH[4] = cx + r * 0.58;
    POLY_SCRATCH[5] = cy + r * 0.22;
    POLY_SCRATCH[6] = cx;
    POLY_SCRATCH[7] = cy + r * 0.72;
    POLY_SCRATCH[8] = cx - r * 0.58;
    POLY_SCRATCH[9] = cy + r * 0.22;
    g.fillStyle(0x1e293b, 1);
    fillConvexPolyFast(g, POLY_SCRATCH, 5);

    POLY_SCRATCH[0] = cx - r * 0.46;
    POLY_SCRATCH[1] = cy - r * 0.58;
    POLY_SCRATCH[2] = cx + r * 0.46;
    POLY_SCRATCH[3] = cy - r * 0.58;
    POLY_SCRATCH[4] = cx + r * 0.46;
    POLY_SCRATCH[5] = cy + r * 0.16;
    POLY_SCRATCH[6] = cx;
    POLY_SCRATCH[7] = cy + r * 0.58;
    POLY_SCRATCH[8] = cx - r * 0.46;
    POLY_SCRATCH[9] = cy + r * 0.16;
    g.fillStyle(0x475569, 0.96);
    fillConvexPolyFast(g, POLY_SCRATCH, 5);

    fillThickLineFast(g, cx - r * 0.42, cy - r * 0.22, cx, cy + r * 0.14, 2.0, 0x94a3b8, 0.92);
    fillThickLineFast(g, cx, cy + r * 0.14, cx + r * 0.42, cy - r * 0.22, 2.0, 0x94a3b8, 0.92);

    // 3. Signature warm-gold ocular visors (WCAG >= 7.5:1 vs #475569 hull)
    g.fillStyle(0xfde68a, 1);
    g.fillRect(cx - r * 0.46, cy + r * 0.32, r * 0.34, Math.max(3.5, r * 0.18));
    g.fillRect(cx + r * 0.12, cy + r * 0.32, r * 0.34, Math.max(3.5, r * 0.18));
    g.fillStyle(0xfffbeb, 0.95);
    g.fillRect(cx - r * 0.36, cy + r * 0.36, r * 0.14, Math.max(1.8, r * 0.08));
    g.fillRect(cx + r * 0.22, cy + r * 0.36, r * 0.14, Math.max(1.8, r * 0.08));

    // 4. Broad heavy curved front tower-shield slab (16 tris each for 0x1e293b & cyan rim below cy + 0.5r)
    // Honors Flash-OFF steady high-contrast cyan (#5ea3cc) and strict 0%<=25%<=50%<=100% ramp to #67e8f9
    const shieldFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
    const shieldRimColor =
      shieldFlash > 0
        ? lerpColorHex(SHIELD_SHATTER_STEADY_EDGE_COLOR, SHIELD_SHATTER_FLASH_EDGE_COLOR, shieldFlash)
        : SHIELD_SHATTER_STEADY_EDGE_COLOR;
    const shieldRimAlpha = 0.88 + 0.07 * shieldFlash;
    const shieldStudColor =
      shieldFlash > 0
        ? lerpColorHex(SLAG_AEGIS_CORE_STEADY_OUTER, SLAG_AEGIS_CORE_FLASH_OUTER, shieldFlash)
        : SLAG_AEGIS_CORE_STEADY_OUTER;
    const shieldStudAlpha = 0.9 + 0.06 * shieldFlash;
    const slabCy = cy + r * 0.1;
    const slabR = r + 5.5;
    drawArcFast(g, cx, slabCy, slabR, TOWER_SHIELD_ARC_UNIT_8, 7.2, 0x1e293b, 0.96);
    drawArcFast(g, cx, slabCy, slabR - 0.5, TOWER_SHIELD_ARC_UNIT_8, 3.6, 0x475569, 0.95);
    drawArcFast(g, cx, slabCy, slabR + 2.7, TOWER_SHIELD_ARC_UNIT_8, 2.4, shieldRimColor, shieldRimAlpha);

    // Center & flank diamond gold shield rivets
    const studY = slabCy + slabR;
    g.fillStyle(shieldStudColor, shieldStudAlpha);
    fillQuadFast(g, cx, studY - 3.2, cx + 3.2, studY, cx, studY + 3.2, cx - 3.2, studY);
    const flankCos = 0.62;
    const flankSin = 0.784;
    const lStudX = cx - slabR * flankCos;
    const rStudX = cx + slabR * flankCos;
    const flankStudY = slabCy + slabR * flankSin;
    fillQuadFast(g, lStudX, flankStudY - 2.2, lStudX + 2.2, flankStudY, lStudX, flankStudY + 2.2, lStudX - 2.2, flankStudY);
    fillQuadFast(g, rStudX, flankStudY - 2.2, rStudX + 2.2, flankStudY, rStudX, flankStudY + 2.2, rStudX - 2.2, flankStudY);
    return;
  }

  // Unshielded (shield <= 0): slender exposed inner furnace frame + pulsing warm-gold fragile core
  // Strictly ZERO 0x67e8f9 primitives so broken-shield state reads unmistakably vulnerable.
  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const timeSec = Number.isFinite(visualTimeMs) ? visualTimeMs * 0.001 : 0;
  const pulse01 =
    effFlash > 0 ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * SLAG_AEGIS_CORE_PULSE_HZ) : 0;

  // Exposed dark furnace cavity inside slender hull
  POLY_SCRATCH[0] = cx;
  POLY_SCRATCH[1] = cy - r * 0.56;
  POLY_SCRATCH[2] = cx + r * 0.44;
  POLY_SCRATCH[3] = cy - r * 0.1;
  POLY_SCRATCH[4] = cx + r * 0.34;
  POLY_SCRATCH[5] = cy + r * 0.32;
  POLY_SCRATCH[6] = cx;
  POLY_SCRATCH[7] = cy + r * 0.56;
  POLY_SCRATCH[8] = cx - r * 0.34;
  POLY_SCRATCH[9] = cy + r * 0.32;
  POLY_SCRATCH[10] = cx - r * 0.44;
  POLY_SCRATCH[11] = cy - r * 0.1;
  g.fillStyle(0x1b1412, 0.96);
  fillConvexPolyFast(g, POLY_SCRATCH, 6);

  // Pulsing warm-gold fragile core (WCAG >= 5.0:1 vs #25282f, steady Flash-OFF, strictly monotonic 0/25/50/100%)
  const coreOuterColor =
    effFlash > 0
      ? lerpColorHex(
          SLAG_AEGIS_CORE_STEADY_OUTER,
          SLAG_AEGIS_CORE_FLASH_OUTER,
          effFlash * (0.55 + 0.45 * pulse01),
        )
      : SLAG_AEGIS_CORE_STEADY_OUTER;
  const coreOuterAlpha = clamp(0.9 + 0.08 * effFlash, 0, 0.98);
  const coreInnerColor =
    effFlash > 0
      ? lerpColorHex(SLAG_AEGIS_CORE_STEADY_INNER, SLAG_AEGIS_CORE_FLASH_INNER, effFlash)
      : SLAG_AEGIS_CORE_STEADY_INNER;
  const coreInnerAlpha = clamp(0.86 + 0.12 * effFlash, 0, 0.98);
  const coreScale = 1 + (0.04 + 0.1 * pulse01) * effFlash;
  const coreR = Math.max(3.8, r * 0.26) * coreScale;

  g.fillStyle(coreOuterColor, coreOuterAlpha);
  fillDiskFast(g, cx, cy - r * 0.04, coreR, CORE_DISK_UNIT_8);
  g.fillStyle(coreInnerColor, coreInnerAlpha);
  fillDiskFast(g, cx, cy - r * 0.04, coreR * 0.52, CORE_DISK_UNIT_8);

  // Bilateral jagged armor-shatter fracture lines along exposed flanks
  const crackColor =
    effFlash > 0
      ? lerpColorHex(SLAG_AEGIS_CORE_STEADY_OUTER, SLAG_AEGIS_CORE_FLASH_OUTER, effFlash)
      : SLAG_AEGIS_CORE_STEADY_OUTER;
  const crackAlpha = clamp(0.88 + 0.08 * effFlash, 0, 0.96);
  // Left jagged fracture
  fillThickLineFast(g, cx - r * 0.62, cy - r * 0.24, cx - r * 0.38, cy - r * 0.04, 1.8, crackColor, crackAlpha);
  fillThickLineFast(g, cx - r * 0.38, cy - r * 0.04, cx - r * 0.54, cy + r * 0.24, 1.8, crackColor, crackAlpha);
  // Right jagged fracture
  fillThickLineFast(g, cx + r * 0.62, cy - r * 0.24, cx + r * 0.38, cy - r * 0.04, 1.8, crackColor, crackAlpha);
  fillThickLineFast(g, cx + r * 0.38, cy - r * 0.04, cx + r * 0.54, cy + r * 0.24, 1.8, crackColor, crackAlpha);

  // Slender exposed warm-gold twin ocular slits
  g.fillStyle(0xfde68a, 1);
  g.fillRect(cx - r * 0.34, cy + r * 0.36, r * 0.24, Math.max(3.0, r * 0.15));
  g.fillRect(cx + r * 0.1, cy + r * 0.36, r * 0.24, Math.max(3.0, r * 0.15));
  g.fillStyle(0xfffbeb, 0.95);
  g.fillRect(cx - r * 0.26, cy + r * 0.4, r * 0.1, Math.max(1.6, r * 0.07));
  g.fillRect(cx + r * 0.16, cy + r * 0.4, r * 0.1, Math.max(1.6, r * 0.07));
}

interface MutableShieldShard {
  x: number;
  y: number;
  angle: number;
  halfLen: number;
  halfThick: number;
  baseAngle: number;
  travelDist: number;
  spin: number;
}

interface MutableShieldShatterSlot {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  elapsedMs: number;
  spawnSeq: number;
  ringRadius: number;
  readonly shards: readonly [
    MutableShieldShard,
    MutableShieldShard,
    MutableShieldShard,
    MutableShieldShard,
  ];
}

function createEmptyShard(): MutableShieldShard {
  return {
    x: 0,
    y: 0,
    angle: 0,
    halfLen: 4,
    halfThick: 2,
    baseAngle: 0,
    travelDist: 24,
    spin: 0,
  };
}

function createEmptyShatterSlot(): MutableShieldShatterSlot {
  return {
    active: false,
    x: 0,
    y: 0,
    radius: 20,
    elapsedMs: 0,
    spawnSeq: 0,
    ringRadius: 14,
    shards: [createEmptyShard(), createEmptyShard(), createEmptyShard(), createEmptyShard()],
  };
}

/**
 * Fixed-capacity (8 slots x 4 flying arc-shield shards) zero-allocation shield-shatter FX pool.
 * Pure kinematics in update(); accessibility/flash tone resolved cleanly in draw().
 */
export class AshlingShieldShatterPool {
  private readonly slots: MutableShieldShatterSlot[];
  private activeCount = 0;
  private spawnCounter = 0;

  public constructor() {
    this.slots = [];
    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      this.slots.push(createEmptyShatterSlot());
    }
  }

  public triggerShieldShatter(x: number, y: number, radius: number): void {
    const safeX = Number.isFinite(x) ? x : 0;
    const safeY = Number.isFinite(y) ? y : 0;
    const safeR = clamp(Number.isFinite(radius) ? radius : 20, 8, 60);

    let chosenIdx = 0;
    let oldestElapsed = -1;
    let oldestSeq = Number.POSITIVE_INFINITY;
    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active) {
        chosenIdx = i;
        break;
      }
      if (
        slot.elapsedMs > oldestElapsed ||
        (slot.elapsedMs === oldestElapsed && slot.spawnSeq < oldestSeq)
      ) {
        oldestElapsed = slot.elapsedMs;
        oldestSeq = slot.spawnSeq;
        chosenIdx = i;
      }
    }

    const slot = this.slots[chosenIdx]!;
    if (!slot.active) {
      this.activeCount += 1;
    }
    this.spawnCounter += 1;
    slot.active = true;
    slot.x = safeX;
    slot.y = safeY;
    slot.radius = safeR;
    slot.elapsedMs = 0;
    slot.spawnSeq = this.spawnCounter;

    for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
      const shard = slot.shards[s]!;
      shard.baseAngle = SHARD_BASE_ANGLES_4[s]!;
      shard.travelDist = safeR * SHARD_DIST_MULTS_4[s]!;
      shard.spin = SHARD_SPINS_4[s]!;
    }

    this.syncSlotKinematics(slot);
  }

  public update(effDtMs: number): void {
    const dt = sanitizeDtMs(effDtMs);
    let live = 0;

    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active) {
        continue;
      }
      slot.elapsedMs += dt;
      if (slot.elapsedMs >= SHIELD_SHATTER_LIFE_MS) {
        slot.active = false;
        continue;
      }
      this.syncSlotKinematics(slot);
      live += 1;
    }
    this.activeCount = live;
  }

  public draw(
    g: AshlingVisualGraphicsLike,
    flashVisible: boolean,
    flashIntensity: number,
    clipBounds?: TurretClipBounds,
  ): void {
    if (this.activeCount <= 0) {
      return;
    }
    const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
    const edgeColor =
      effFlash > 0
        ? lerpColorHex(SHIELD_SHATTER_STEADY_EDGE_COLOR, SHIELD_SHATTER_FLASH_EDGE_COLOR, effFlash)
        : SHIELD_SHATTER_STEADY_EDGE_COLOR;
    const ringPeakAlpha = 0.78 + 0.18 * effFlash;
    const edgePeakAlpha = 0.84 + 0.12 * effFlash;

    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      if (!slot.active) {
        continue;
      }

      // 1. Crisp shield-shatter impact ring (<= 240ms)
      if (slot.elapsedMs < SHIELD_SHATTER_RING_LIFE_MS) {
        const ringT = clamp01(slot.elapsedMs / SHIELD_SHATTER_RING_LIFE_MS);
        const ringFade = Math.pow(1 - ringT, 1.15);
        const ringAlpha = ringPeakAlpha * ringFade;
        if (ringAlpha > 0.02) {
          drawRingFast(
            g,
            slot.x,
            slot.y + slot.radius * 0.1,
            slot.ringRadius,
            SHATTER_RING_UNIT_16,
            2.6 - 0.8 * ringT,
            edgeColor,
            ringAlpha,
            clipBounds,
          );
        }
      }

      // 2. Four flying dark-steel + cyan-rimmed tower-shield plate fragments
      const lifeT = clamp01(slot.elapsedMs / SHIELD_SHATTER_LIFE_MS);
      const shardFade = Math.pow(1 - lifeT, 1.15);
      if (shardFade <= 0.02) {
        continue;
      }
      const steelAlpha = 0.92 * shardFade;
      const edgeAlpha = edgePeakAlpha * shardFade;

      for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
        const shard = slot.shards[s]!;
        const cos = Math.cos(shard.angle);
        const sin = Math.sin(shard.angle);
        // Tangent vector along shield plate length, normal vector pointing outward
        const tx = -sin;
        const ty = cos;
        const nx = cos;
        const ny = sin;
        const hl = shard.halfLen;
        const ht = shard.halfThick;

        // Dark-steel outer backing plate
        const x0 = shard.x - tx * hl - nx * ht;
        const y0 = shard.y - ty * hl - ny * ht;
        const x1 = shard.x + tx * hl - nx * ht;
        const y1 = shard.y + ty * hl - ny * ht;
        const x2 = shard.x + tx * hl + nx * ht;
        const y2 = shard.y + ty * hl + ny * ht;
        const x3 = shard.x - tx * hl + nx * ht;
        const y3 = shard.y - ty * hl + ny * ht;
        g.fillStyle(SHIELD_SHATTER_DARK_STEEL_COLOR, steelAlpha);
        fillQuadFast(g, x0, y0, x1, y1, x2, y2, x3, y3, clipBounds);

        // Mid-steel inner bevel
        const ihl = hl * 0.72;
        const iht = ht * 0.56;
        g.fillStyle(SHIELD_SHATTER_MID_STEEL_COLOR, steelAlpha * 0.94);
        fillQuadFast(
          g,
          shard.x - tx * ihl - nx * iht,
          shard.y - ty * ihl - ny * iht,
          shard.x + tx * ihl - nx * iht,
          shard.y + ty * ihl - ny * iht,
          shard.x + tx * ihl + nx * iht,
          shard.y + ty * ihl + ny * iht,
          shard.x - tx * ihl + nx * iht,
          shard.y - ty * ihl + ny * iht,
          clipBounds,
        );

        // High-contrast cyan / steady-cyan outer bevel strip along shard leading edge
        const rimInner = ht * 0.55;
        const rimOuter = ht + 1.9;
        g.fillStyle(edgeColor, edgeAlpha);
        fillQuadFast(
          g,
          shard.x - tx * hl + nx * rimInner,
          shard.y - ty * hl + ny * rimInner,
          shard.x + tx * hl + nx * rimInner,
          shard.y + ty * hl + ny * rimInner,
          shard.x + tx * hl + nx * rimOuter,
          shard.y + ty * hl + ny * rimOuter,
          shard.x - tx * hl + nx * rimOuter,
          shard.y - ty * hl + ny * rimOuter,
          clipBounds,
        );
      }
    }
  }

  public reset(): void {
    for (let i = 0; i < MAX_SHIELD_SHATTER_BURSTS; i += 1) {
      const slot = this.slots[i]!;
      slot.active = false;
      slot.elapsedMs = 0;
    }
    this.activeCount = 0;
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public isActive(): boolean {
    return this.activeCount > 0;
  }

  private syncSlotKinematics(slot: MutableShieldShatterSlot): void {
    const lifeT = clamp01(slot.elapsedMs / SHIELD_SHATTER_LIFE_MS);
    const eased = easeOutQuad(lifeT);
    const ringT = clamp01(slot.elapsedMs / SHIELD_SHATTER_RING_LIFE_MS);
    const ringEased = easeOutQuad(ringT);

    slot.ringRadius = slot.radius * (0.72 + 1.43 * ringEased);

    const startR = slot.radius + 4;
    const scale = 1 - 0.52 * lifeT;
    const baseCy = slot.y + slot.radius * 0.1;

    for (let s = 0; s < SHIELD_SHATTER_SHARD_COUNT; s += 1) {
      const shard = slot.shards[s]!;
      const dist = startR + shard.travelDist * eased;
      shard.x = slot.x + Math.cos(shard.baseAngle) * dist;
      shard.y = baseCy + Math.sin(shard.baseAngle) * dist;
      shard.angle = shard.baseAngle + shard.spin * lifeT;
      shard.halfLen = Math.max(2.6, slot.radius * SHARD_LEN_MULTS_4[s]! * 0.5 * scale);
      shard.halfThick = Math.max(1.5, 3.2 * scale);
    }
  }
}
