import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  createBulwarkAuraToneScratch,
  DamageNumberPool,
  drawBurnZone,
  fillBulwarkAuraVisualTone,
  resolveBurnZoneVisualTone,
  TURRET_VISUALS_ASPHALT_HEX,
  type BurnZoneSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import {
  createSimState,
  stepSim,
  turretDefToSimSpec,
} from '../src/sim/index.ts';
import type { MortarDetonateEvent, SimState } from '../src/sim/types.ts';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32, R: 82, M: 77, V: 86, B: 66, Q: 81, E: 69,
            ONE: 49, TWO: 50, THREE: 51, FOUR: 52,
            NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import { AshtideScene } from '../src/game/AshtideScene.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Palette & Geometry Constants
// ---------------------------------------------------------------------------

const BURN_RIM_STEADY_HEX = 0xff8e4a;
const BURN_RIM_FLASH_HEX = 0xffae5e;
const BURN_FLECK_STEADY_HEX = 0xf4a644;
const BURN_FLECK_FLASH_HEX = 0xffac5e;

const BURN_RIM_FRESH_STEADY_HEX = 0xffba64;
const BURN_RIM_FRESH_FLASH_HEX = 0xffda8c;
const BURN_FLECK_FRESH_STEADY_HEX = 0xfec86a;
const BURN_FLECK_FRESH_FLASH_HEX = 0xffe492;

const DARK_BACKING_HEX = 0x0d1015;
const BURN_CHAR_OUTER_HEX = 0x141316;
const BURN_CHAR_INNER_HEX = 0x221714;
const BURN_DARK_HEXES = new Set<number>([
  DARK_BACKING_HEX,
  BURN_CHAR_OUTER_HEX,
  BURN_CHAR_INNER_HEX,
]);

const ASPHALT_HEX = TURRET_VISUALS_ASPHALT_HEX; // 0x25282f
const ROAD_ASPHALT_SURFACES = [0x181c23, 0x1e2027, 0x25282f, 0x2f343e, 0x333845] as const;
const ALL_SURFACES = [...ROAD_ASPHALT_SURFACES, 0x464b56] as const;
const HIGHWAY_CLIP: TurretClipBounds = { minX: 50, maxX: 490, minY: 74, maxY: 820 };
const TIGHT_CLIP: TurretClipBounds = { minX: 220, maxX: 300, minY: 310, maxY: 390 };
const BURN_ZONE_PULSE_HZ = 1.55;
const BURN_EXPECTED_TRI_COUNT = 200;

// ---------------------------------------------------------------------------
// Shared Recording Spies & Color / Luminance / Contrast Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedStyle {
  readonly drawOrder: number;
  readonly color: number;
  readonly alpha: number;
}

class StrictWebGLSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly styles: RecordedStyle[] = [];
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    this.styles.push({ drawOrder: this.seq, color: this.fillColor, alpha });
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.check(lineWidth, color, alpha);
    this.forbiddenCalls.push('lineStyle');
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.check(x, y, w, h);
    this.seq += 1;
    return this;
  }

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.check(x0, y0, x1, y1, x2, y2);
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  beginPath(): this {
    this.forbiddenCalls.push('beginPath');
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.forbiddenCalls.push('moveTo');
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.forbiddenCalls.push('lineTo');
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  clear(): this {
    this.triangles.length = 0;
    this.styles.length = 0;
    this.forbiddenCalls.length = 0;
    this.strokePathCalls = 0;
    this.nonFiniteArgs = 0;
    this.seq = 0;
    return this;
  }

  findOrphanFillStyles(): RecordedStyle[] {
    const orphans: RecordedStyle[] = [];
    for (let i = 0; i < this.styles.length; i += 1) {
      const curr = this.styles[i]!;
      const nextDrawOrder = i + 1 < this.styles.length ? this.styles[i + 1]!.drawOrder : this.seq;
      if (nextDrawOrder <= curr.drawOrder) orphans.push(curr);
    }
    return orphans;
  }

  assertClean(label: string): void {
    expect(this.forbiddenCalls, `${label}: zero forbidden calls`).toEqual([]);
    expect(this.strokePathCalls, `${label}: zero strokePath`).toBe(0);
    expect(this.nonFiniteArgs, `${label}: zero non-finite args`).toBe(0);
    expect(this.findOrphanFillStyles(), `${label}: zero orphan fillStyles`).toEqual([]);
  }
}

class StrictCanvas2DSpy {
  readonly polys: Array<{
    readonly color: number;
    readonly alpha: number;
    readonly points: ReadonlyArray<readonly [number, number]>;
  }> = [];
  strokePathCalls = 0;
  nonFiniteArgs = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private pts: Array<readonly [number, number]> = [];

  private check(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) this.nonFiniteArgs += 1;
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.check(color, alpha);
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    return this;
  }

  beginPath(): this {
    this.pts = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    this.check(x, y);
    this.pts.push([x, y]);
    return this;
  }

  lineTo(x: number, y: number): this {
    this.check(x, y);
    this.pts.push([x, y]);
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.polys.push({ color: this.fillColor, alpha: this.fillAlpha, points: this.pts.slice() });
    this.pts = [];
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

class NoAllocGraphicsSink implements GraphicsLike {
  triCount = 0;
  lastSum = 0;
  nonFiniteCount = 0;

  fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) this.nonFiniteCount += 1;
    this.lastSum += color * 1e-7 + alpha;
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    return this;
  }

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      this.nonFiniteCount += 1;
    }
    this.triCount += 1;
    this.lastSum += (x0 + y0 + x1 + y1 + x2 + y2) * 1e-6;
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(): this {
    return this;
  }

  lineTo(): this {
    return this;
  }

  strokePath(): this {
    return this;
  }
}

function createFastBatchHarness(forceFallback = false) {
  const vertexCapacity = 8_192;
  const buf = new ArrayBuffer(vertexCapacity * 28);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
  const flushed: Array<{ f32: Float32Array; u32: Uint32Array; vertexCount: number }> = [];
  const pipeline = {
    vertexViewF32: f32,
    vertexViewU32: u32,
    vertexCapacity,
    vertexCount: 0,
    currentBatch: null as { start: number; count: number } | null,
    currentUnit: 0,
    topology: 4,
    currentShader: {
      vertexComponentCount: 7,
      vertexSize: 28,
      attributes: [
        { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
        { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
        { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
        { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
        { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
      ],
    },
    shouldFlush(amount = 0) {
      return pipeline.vertexCount + amount > vertexCapacity;
    },
    setTexture2D() {
      pipeline.currentBatch = { start: pipeline.vertexCount, count: 0 };
      pipeline.currentUnit = 0;
      return 0;
    },
    flush() {
      if (pipeline.vertexCount > 0) {
        const words = pipeline.vertexCount * 7;
        flushed.push({
          f32: new Float32Array(f32.slice(0, words)),
          u32: new Uint32Array(u32.slice(0, words)),
          vertexCount: pipeline.vertexCount,
        });
      }
      pipeline.vertexCount = 0;
      pipeline.currentBatch = null;
    },
  };
  const renderer = {
    pipelines: { set: () => pipeline, preBatch: () => {}, postBatch: () => {} },
  };
  const camera = {
    alpha: 1,
    scrollX: 0,
    scrollY: 0,
    matrix: { matrix: [1, 0, 0, 1, 0, 0] },
    addToRenderList: () => {},
  };
  const cmds: number[] = [];
  const counters = { fallbackFillTriangle: 0 };
  const gfx: Record<string, unknown> = {
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    scrollFactorX: 1,
    scrollFactorY: 1,
    alpha: 1,
    visible: true,
    pipeline,
    defaultFillColor: -1,
    defaultFillAlpha: 1,
    defaultStrokeColor: -1,
    defaultStrokeAlpha: 1,
    defaultStrokeWidth: 1,
    _lineWidth: 1,
    commandBuffer: cmds,
    clear() {
      cmds.length = 0;
      return gfx;
    },
    fillStyle(color: number, alpha = 1) {
      cmds.push(7, color, alpha);
      return gfx;
    },
    lineStyle(w: number, c: number, a = 1) {
      cmds.push(6, w, c, a);
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      cmds.push(3, x, y, w, h);
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      counters.fallbackFillTriangle += 1;
      cmds.push(10, x0, y0, x1, y1, x2, y2);
      return gfx;
    },
    beginPath() {
      cmds.push(1);
      return gfx;
    },
    moveTo(x: number, y: number) {
      cmds.push(5, x, y);
      return gfx;
    },
    lineTo(x: number, y: number) {
      cmds.push(4, x, y);
      return gfx;
    },
    closePath() {
      cmds.push(2);
      return gfx;
    },
    fillPath() {
      cmds.push(8);
      return gfx;
    },
    strokePath() {
      cmds.push(9);
      return gfx;
    },
    renderWebGL() {},
    renderCanvas() {},
    preDestroy() {},
  };
  expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);
  if (forceFallback) {
    const installedFillTriangle = gfx.fillTriangle as (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => unknown;
    gfx.fillTriangle = function fallbackFillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) {
      counters.fallbackFillTriangle += 1;
      return installedFillTriangle.call(gfx, x0, y0, x1, y1, x2, y2);
    };
  }
  return {
    gfx: gfx as unknown as GraphicsLike,
    counters,
    render() {
      flushed.length = 0;
      (gfx.renderWebGL as (r: unknown, s: unknown, c: unknown) => void)(renderer, gfx, camera);
      pipeline.flush();
      expect(flushed.length).toBe(1);
      return flushed[0]!;
    },
  };
}

function unpackRgb(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2]);
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function rgbDistance(hexA: number, hexB: number): number {
  const [r1, g1, b1] = unpackRgb(hexA);
  const [r2, g2, b2] = unpackRgb(hexB);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

function lerpHex(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const [r1, g1, b1] = unpackRgb(a);
  const [r2, g2, b2] = unpackRgb(b);
  return (
    ((Math.round(r1 + (r2 - r1) * k) << 16) |
      (Math.round(g1 + (g2 - g1) * k) << 8) |
      Math.round(b1 + (b2 - b1) * k)) >>>
    0
  );
}

function countDarkAfterBright(tris: readonly RecordedTri[]): {
  readonly darkCount: number;
  readonly brightCount: number;
  readonly darkAfterBright: number;
  readonly lastDarkOrder: number;
  readonly firstBrightOrder: number;
} {
  let darkCount = 0;
  let brightCount = 0;
  let darkAfterBright = 0;
  let lastDarkOrder = -1;
  let firstBrightOrder = Number.POSITIVE_INFINITY;
  for (const t of tris) {
    if (BURN_DARK_HEXES.has(t.color)) {
      darkCount += 1;
      if (t.order > lastDarkOrder) lastDarkOrder = t.order;
      if (firstBrightOrder < Number.POSITIVE_INFINITY) darkAfterBright += 1;
    } else {
      brightCount += 1;
      if (t.order < firstBrightOrder) firstBrightOrder = t.order;
    }
  }
  return { darkCount, brightCount, darkAfterBright, lastDarkOrder, firstBrightOrder };
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
}

function extractFunctionBody(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `signature "${signature}" exists`).toBeGreaterThan(-1);
  const openBrace = source.indexOf('{', start);
  expect(openBrace, `opening brace for "${signature}"`).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function body for ${signature}`);
}

function expectedBaselineTone(
  remainingTicks: number,
  maxTicks: number,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  reducedMotion = false,
) {
  if (
    !Number.isFinite(maxTicks) ||
    !Number.isFinite(remainingTicks) ||
    maxTicks <= 0 ||
    remainingTicks <= 0
  ) {
    return {
      rimColor: BURN_RIM_STEADY_HEX,
      rimAlpha: 0,
      fleckColor: BURN_FLECK_STEADY_HEX,
      fleckAlpha: 0,
      fade: 0,
    };
  }
  const lifeRatio = Math.max(0, Math.min(1, remainingTicks / maxTicks));
  const fade = lifeRatio >= 0.15 ? 1 : lifeRatio / 0.15;
  const effFlash =
    flashVisible && Number.isFinite(flashIntensity) && flashIntensity > 0 && flashIntensity <= 1e6
      ? Math.min(1, flashIntensity)
      : 0;
  const timeSec = reducedMotion || !Number.isFinite(timeMs) || timeMs < 0 || timeMs > 1e9 ? 0 : timeMs * 0.001;
  const pulse01 =
    effFlash > 0 && !reducedMotion
      ? 0.5 + 0.5 * Math.sin(timeSec * Math.PI * 2 * BURN_ZONE_PULSE_HZ)
      : 0;
  return {
    rimColor: lerpHex(BURN_RIM_STEADY_HEX, BURN_RIM_FLASH_HEX, effFlash),
    rimAlpha: Math.max(0, Math.min(0.96, (0.86 + (0.06 + 0.04 * pulse01) * effFlash) * fade)),
    fleckColor: lerpHex(BURN_FLECK_STEADY_HEX, BURN_FLECK_FLASH_HEX, effFlash),
    fleckAlpha: Math.max(0, Math.min(0.96, (0.78 + 0.18 * effFlash) * fade)),
    fade,
  };
}

function makeLabel() {
  return {
    visible: false,
    text: '',
    x: 0,
    y: 0,
    setVisible(v: boolean) {
      this.visible = v;
      return this;
    },
    setText(t: string) {
      this.text = t;
      return this;
    },
    setPosition(x: number, y: number) {
      this.x = x;
      this.y = y;
      return this;
    },
    setColor() {
      return this;
    },
    setAlpha() {
      return this;
    },
    setFontSize() {
      return this;
    },
    setOrigin() {
      return this;
    },
    setDepth() {
      return this;
    },
  };
}

// ---------------------------------------------------------------------------
// M5-33 Test Suite
// ---------------------------------------------------------------------------

describe('M5-33: cinderlob / #27 Persistent Burn Zone Fresh-Impact Incandescent Thermal Cooling Readability', () => {
  it('1. guarantees 100% bit-exact backward compatibility for lifeRatio <= 0.70, fail-closed guards for non-finite/non-positive ticks, plateau clamping for remainingTicks > maxTicks, and C0 continuity at 0.70', () => {
    const settledCases: ReadonlyArray<{ readonly label: string; readonly rem: number; readonly max: number }> = [
      { label: '0', rem: 0, max: 156 },
      { label: '0.064 (10/156)', rem: 10, max: 156 },
      { label: '0.15 (23.4/156)', rem: 23.4, max: 156 },
      { label: '0.50 (60/120)', rem: 60, max: 120 },
      { label: '0.641 (100/156)', rem: 100, max: 156 },
      { label: 'exact 0.70 (70/100)', rem: 70, max: 100 },
      { label: 'exact 0.70 (109.2/156)', rem: 109.2, max: 156 },
    ];

    for (const c of settledCases) {
      for (const reducedMotion of [false, true] as const) {
        for (const [fv, fi] of [
          [false, 0],
          [true, 0.5],
          [true, 1.0],
        ] as const) {
          for (const timeMs of [0, 161.29, 420]) {
            const actual = resolveBurnZoneVisualTone(c.rem, c.max, fv, fi, timeMs, reducedMotion);
            const expected = expectedBaselineTone(c.rem, c.max, fv, fi, timeMs, reducedMotion);
            expect(actual.rimColor, `${c.label} rm=${reducedMotion} fi=${fi} rimColor`).toBe(expected.rimColor);
            expect(actual.rimAlpha, `${c.label} rm=${reducedMotion} fi=${fi} rimAlpha`).toBeCloseTo(expected.rimAlpha, 12);
            expect(actual.fleckColor, `${c.label} rm=${reducedMotion} fi=${fi} fleckColor`).toBe(expected.fleckColor);
            expect(actual.fleckAlpha, `${c.label} rm=${reducedMotion} fi=${fi} fleckAlpha`).toBeCloseTo(expected.fleckAlpha, 12);
            expect(actual.fade, `${c.label} rm=${reducedMotion} fi=${fi} fade`).toBeCloseTo(expected.fade, 12);
          }
        }
      }
    }

    // drawBurnZone bit-exact parity at exact 0.70 vs settled 0.641 (same fade=1, freshT=0)
    for (const reducedMotion of [false, true] as const) {
      for (const [fv, fi] of [
        [false, 0],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        const gSettled = new StrictWebGLSpy();
        const gBoundary = new StrictWebGLSpy();
        drawBurnZone(
          gSettled,
          { x: 270, y: 360, radius: 70, remainingTicks: 100, maxTicks: 156 },
          fv,
          fi,
          420,
          HIGHWAY_CLIP,
          reducedMotion,
        );
        drawBurnZone(
          gBoundary,
          { x: 270, y: 360, radius: 70, remainingTicks: 70, maxTicks: 100 },
          fv,
          fi,
          420,
          HIGHWAY_CLIP,
          reducedMotion,
        );
        gSettled.assertClean('settled');
        gBoundary.assertClean('boundary 0.70');
        expect(gBoundary.triangles).toEqual(gSettled.triangles);
        expect(gBoundary.styles).toEqual(gSettled.styles);
      }
    }

    // Fail-closed guards for <= 0 / NaN / ±Infinity ticks
    const invalidTickCases: ReadonlyArray<readonly [number, number]> = [
      [0, 156],
      [-10, 156],
      [100, 0],
      [100, -156],
      [Number.NaN, 156],
      [100, Number.NaN],
      [Number.POSITIVE_INFINITY, 156],
      [Number.NEGATIVE_INFINITY, 156],
      [100, Number.POSITIVE_INFINITY],
      [100, Number.NEGATIVE_INFINITY],
    ];
    for (const [rem, max] of invalidTickCases) {
      const tone = resolveBurnZoneVisualTone(rem, max, true, 1, 250, false);
      expect(tone).toEqual({
        rimColor: BURN_RIM_STEADY_HEX,
        rimAlpha: 0,
        fleckColor: BURN_FLECK_STEADY_HEX,
        fleckAlpha: 0,
        fade: 0,
      });
      const spy = new StrictWebGLSpy();
      drawBurnZone(spy, { x: 270, y: 360, radius: 70, remainingTicks: rem, maxTicks: max }, true, 1, 250);
      spy.assertClean(`invalid ticks (${rem}, ${max})`);
      expect(spy.triangles.length).toBe(0);
    }

    // Plateau clamping for remainingTicks > maxTicks (identical to remainingTicks === maxTicks)
    for (const reducedMotion of [false, true] as const) {
      for (const [fv, fi] of [
        [false, 0],
        [true, 1.0],
      ] as const) {
        const refTone = resolveBurnZoneVisualTone(156, 156, fv, fi, 420, reducedMotion);
        for (const [rem, max] of [
          [200, 156],
          [1e9, 156],
          [1e308, 1e-308],
        ] as const) {
          expect(
            resolveBurnZoneVisualTone(rem, max, fv, fi, 420, reducedMotion),
            `clamp (${rem}/${max}) === (156/156)`,
          ).toEqual(refTone);
        }
        const gRef = new StrictWebGLSpy();
        const gOver = new StrictWebGLSpy();
        drawBurnZone(gRef, { x: 270, y: 360, radius: 70, remainingTicks: 156, maxTicks: 156 }, fv, fi, 420, undefined, reducedMotion);
        drawBurnZone(gOver, { x: 270, y: 360, radius: 70, remainingTicks: 312, maxTicks: 156 }, fv, fi, 420, undefined, reducedMotion);
        expect(gOver.triangles).toEqual(gRef.triangles);
      }
    }

    // C0 continuity across lifeRatio = 0.70 boundary (0.700 -> 0.701 has tiny smooth delta)
    const at70 = resolveBurnZoneVisualTone(70, 100, false, 0, 0, false);
    const justAbove70 = resolveBurnZoneVisualTone(70.1, 100, false, 0, 0, false);
    expect(Math.abs(justAbove70.rimAlpha - at70.rimAlpha)).toBeLessThan(0.001);
    expect(rgbDistance(justAbove70.rimColor, at70.rimColor)).toBeLessThanOrEqual(2);
    expect(rgbDistance(justAbove70.fleckColor, at70.fleckColor)).toBeLessThanOrEqual(2);
  });

  it('2. delivers smooth monotonic fresh-impact thermal cooling (1.0 > 0.90 > 0.80 > 0.70), unmistakable fresh warmth without white blowout, exact 200 triangles, 0 extra trig/fillStyle, and preserves R74 & RM showcase locks', () => {
    const asphRgb = unpackRgb(ASPHALT_HEX);

    // 2A. Exact channel-wise monotonicity & zero 0xffffff blowout on fresh endpoints
    const checkChannelsLe = (lo: number, hi: number, label: string): void => {
      const [r1, g1, b1] = unpackRgb(lo);
      const [r2, g2, b2] = unpackRgb(hi);
      expect(r1, `${label} R`).toBeLessThanOrEqual(r2);
      expect(g1, `${label} G`).toBeLessThanOrEqual(g2);
      expect(b1, `${label} B`).toBeLessThanOrEqual(b2);
    };
    checkChannelsLe(BURN_RIM_STEADY_HEX, BURN_RIM_FRESH_STEADY_HEX, 'rim steady -> freshSteady');
    checkChannelsLe(BURN_RIM_FRESH_STEADY_HEX, BURN_RIM_FRESH_FLASH_HEX, 'rim freshSteady -> freshFlash');
    checkChannelsLe(BURN_RIM_FLASH_HEX, BURN_RIM_FRESH_FLASH_HEX, 'rim flash -> freshFlash');
    checkChannelsLe(BURN_FLECK_STEADY_HEX, BURN_FLECK_FRESH_STEADY_HEX, 'fleck steady -> freshSteady');
    checkChannelsLe(BURN_FLECK_FRESH_STEADY_HEX, BURN_FLECK_FRESH_FLASH_HEX, 'fleck freshSteady -> freshFlash');
    checkChannelsLe(BURN_FLECK_FLASH_HEX, BURN_FLECK_FRESH_FLASH_HEX, 'fleck flash -> freshFlash');

    // Zero 0xffffff blowout (G <= 0xe4, B <= 0x92 on all fresh endpoints)
    for (const hex of [
      BURN_RIM_FRESH_STEADY_HEX,
      BURN_RIM_FRESH_FLASH_HEX,
      BURN_FLECK_FRESH_STEADY_HEX,
      BURN_FLECK_FRESH_FLASH_HEX,
    ] as const) {
      const [, g, b] = unpackRgb(hex);
      expect(hex).not.toBe(0xffffff);
      expect(g).toBeLessThanOrEqual(0xe4);
      expect(b).toBeLessThanOrEqual(0x92);
    }

    // 2B. Fresh (1.0) -> 0.90 -> 0.80 -> Settled (0.70) monotonic luminance, dRGB warmth, & rimAlpha descent
    for (const [label, fv, fi] of [
      ['Flash-OFF', false, 0],
      ['Flash-50%', true, 0.5],
      ['Flash-100%', true, 1.0],
    ] as const) {
      const ratios = [1.0, 0.9, 0.8, 0.7] as const;
      const tones = ratios.map((r) => resolveBurnZoneVisualTone(r * 100, 100, fv, fi, 0, false));

      // Verify exact endpoints at 1.0 and 0.70
      if (!fv) {
        expect(tones[0]!.rimColor, `${label} fresh rimColor`).toBe(BURN_RIM_FRESH_STEADY_HEX);
        expect(tones[0]!.rimAlpha, `${label} fresh rimAlpha`).toBeCloseTo(0.9, 9);
        expect(tones[0]!.fleckColor, `${label} fresh fleckColor`).toBe(BURN_FLECK_FRESH_STEADY_HEX);
        expect(tones[0]!.fleckAlpha, `${label} fresh fleckAlpha`).toBeCloseTo(0.78, 9);
      } else if (fi === 1.0) {
        expect(tones[0]!.rimColor, `${label} fresh rimColor`).toBe(BURN_RIM_FRESH_FLASH_HEX);
        expect(tones[0]!.fleckColor, `${label} fresh fleckColor`).toBe(BURN_FLECK_FRESH_FLASH_HEX);
        expect(tones[0]!.fleckAlpha, `${label} fresh fleckAlpha`).toBeCloseTo(0.96, 9);
      }

      // Unmistakable visual readability delta fresh (1.0) vs settled (0.70)
      expect(rgbDistance(tones[0]!.rimColor, tones[3]!.rimColor), `${label} rim fresh vs settled dRGB >= 50`).toBeGreaterThanOrEqual(50);
      expect(rgbDistance(tones[0]!.fleckColor, tones[3]!.fleckColor), `${label} fleck fresh vs settled dRGB >= 50`).toBeGreaterThanOrEqual(50);

      for (let i = 0; i < tones.length - 1; i += 1) {
        const hotter = tones[i]!;
        const cooler = tones[i + 1]!;
        const hotRimL = rgbLum(blendFloat(unpackRgb(hotter.rimColor), hotter.rimAlpha, asphRgb));
        const coolRimL = rgbLum(blendFloat(unpackRgb(cooler.rimColor), cooler.rimAlpha, asphRgb));
        const hotFlkL = rgbLum(blendFloat(unpackRgb(hotter.fleckColor), hotter.fleckAlpha, asphRgb));
        const coolFlkL = rgbLum(blendFloat(unpackRgb(cooler.fleckColor), cooler.fleckAlpha, asphRgb));

        expect(hotRimL, `${label} rim lum ${ratios[i]} > ${ratios[i + 1]}`).toBeGreaterThan(coolRimL);
        expect(hotFlkL, `${label} fleck lum ${ratios[i]} > ${ratios[i + 1]}`).toBeGreaterThan(coolFlkL);
        expect(hotter.rimAlpha, `${label} rimAlpha ${ratios[i]} >= ${ratios[i + 1]}`).toBeGreaterThanOrEqual(cooler.rimAlpha);
        expect(
          rgbDistance(hotter.rimColor, tones[3]!.rimColor),
          `${label} rim warmth distance from settled shrinks`,
        ).toBeGreaterThan(rgbDistance(cooler.rimColor, tones[3]!.rimColor));
        expect(
          rgbDistance(hotter.fleckColor, tones[3]!.fleckColor),
          `${label} fleck warmth distance from settled shrinks`,
        ).toBeGreaterThan(rgbDistance(cooler.fleckColor, tones[3]!.fleckColor));
      }

      // Tick-by-tick cooling monotonicity from remainingTicks = 156 down to 109 (maxTicks = 156)
      let prevRimL = Number.POSITIVE_INFINITY;
      let prevFlkL = Number.POSITIVE_INFINITY;
      for (let rem = 156; rem >= 109; rem -= 1) {
        const t = resolveBurnZoneVisualTone(rem, 156, fv, fi, 0, false);
        const rL = rgbLum(blendFloat(unpackRgb(t.rimColor), t.rimAlpha, asphRgb));
        const fL = rgbLum(blendFloat(unpackRgb(t.fleckColor), t.fleckAlpha, asphRgb));
        expect(rL, `${label} tick ${rem} rim cools monotonically`).toBeLessThanOrEqual(prevRimL + 1e-12);
        expect(fL, `${label} tick ${rem} fleck cools monotonically`).toBeLessThanOrEqual(prevFlkL + 1e-12);
        prevRimL = rL;
        prevFlkL = fL;
      }
    }

    // 2C. Exact 200 triangles, identical fillStyle count (<= 25, zero extra fillStyle vs settled), 0 orphan fillStyle
    const gSettled = new StrictWebGLSpy();
    const gFresh = new StrictWebGLSpy();
    drawBurnZone(gSettled, { x: 270, y: 360, radius: 70, remainingTicks: 100, maxTicks: 156 }, true, 1, 420);
    drawBurnZone(gFresh, { x: 270, y: 360, radius: 70, remainingTicks: 156, maxTicks: 156 }, true, 1, 420);
    gSettled.assertClean('settled 200-tri');
    gFresh.assertClean('fresh 200-tri');
    expect(gFresh.triangles.length, 'exact 200 triangles preserved').toBe(BURN_EXPECTED_TRI_COUNT);
    expect(gFresh.styles.length, '0 extra fillStyle vs settled').toBe(gSettled.styles.length);
    expect(gFresh.styles.length).toBeLessThanOrEqual(25);

    // [Audit R56 #5 P2] Zero consecutive duplicate (color, alpha) fillStyle switches under Flash-OFF & reducedMotion=true
    for (const [tag, fv, fi, rm] of [
      ['Flash-OFF', false, 0, false],
      ['Flash-OFF RM', false, 0, true],
      ['Flash-ON RM', true, 1, true],
    ] as const) {
      const gNoDup = new StrictWebGLSpy();
      drawBurnZone(gNoDup, { x: 270, y: 360, radius: 70, remainingTicks: 156, maxTicks: 156 }, fv, fi, 420, undefined, rm);
      let dupCount = 0;
      for (let i = 1; i < gNoDup.styles.length; i += 1) {
        const prev = gNoDup.styles[i - 1]!;
        const curr = gNoDup.styles[i]!;
        if (prev.color === curr.color && Math.abs(prev.alpha - curr.alpha) < 1e-12) {
          dupCount += 1;
        }
      }
      expect(dupCount, `R56-5 ${tag}: 0 consecutive duplicate fillStyle calls`).toBe(0);
    }

    // 2D. Pre-existing R74 (120/156 fleckAlpha=0.78) & RM showcase lock (0xf4a644 @ 0.72 orbiting sparks) preserved
    const r74Tone = resolveBurnZoneVisualTone(120, 156, false, 0, 0, false);
    expect(r74Tone.fleckAlpha, 'R74 lock: 120/156 Flash-OFF fleckAlpha === 0.78').toBeCloseTo(0.78, 9);
    const gRmFresh = new StrictWebGLSpy();
    const gRmCooling = new StrictWebGLSpy();
    drawBurnZone(gRmFresh, { x: 270, y: 360, radius: 60, remainingTicks: 144, maxTicks: 144 }, false, 0, 100, undefined, true);
    drawBurnZone(gRmCooling, { x: 270, y: 360, radius: 60, remainingTicks: 136.8, maxTicks: 144 }, false, 0, 220, undefined, true);
    const rmFreshOrbits = gRmFresh.triangles.filter((t) => t.color === BURN_FLECK_STEADY_HEX && Math.abs(t.alpha - 0.72) < 1e-4);
    const rmCoolOrbits = gRmCooling.triangles.filter((t) => t.color === BURN_FLECK_STEADY_HEX && Math.abs(t.alpha - 0.72) < 1e-4);
    expect(rmFreshOrbits.length, 'RM showcase lock: 10 orbiting spark tris stay 0xf4a644 @ 0.72').toBe(10);
    expect(rmCoolOrbits, 'RM showcase lock: orbiting sparks stay identical across 120ms').toEqual(rmFreshOrbits);
    // Meanwhile RM fresh rim STILL visibly cools from incandescent 0xffba64 down to settled 0xff8e4a
    expect(gRmFresh.triangles.some((t) => t.color === BURN_RIM_FRESH_STEADY_HEX)).toBe(true);
    expect(gRmCooling.triangles.some((t) => t.color !== BURN_RIM_FRESH_STEADY_HEX && t.color !== BURN_RIM_STEADY_HEX)).toBe(true);

    // 2E. Source hygiene: zero GC, 0 extra trig, drawBurnZone does NOT call resolveBurnZoneVisualTone
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const toneBody = extractFunctionBody(src, 'function fillBurnZoneVisualTone(');
    const drawBody = extractFunctionBody(src, 'export function drawBurnZone(');
    expect(toneBody).not.toMatch(/\bnew\s+[A-Za-z_$]/);
    expect(toneBody).not.toContain('=>');
    expect(toneBody).not.toMatch(/[=:(,]\s*\[/);
    expect((toneBody.match(/Math\.(sin|cos|tan|atan2)\s*\(/g) ?? []).length, '0 extra trig in fillBurnZoneVisualTone').toBe(1);
    expect(drawBody).not.toContain('resolveBurnZoneVisualTone(');
    expect(drawBody).not.toMatch(/\bnew\s+[A-Za-z_$]/);

    // 2F. [Audit R60 #3 P2] drawBurnZone backing pass skips fillBurnZoneVisualTone/pulse trig, foreground avoids duplicate Math.sin,
    // and fillBurnZoneVisualTone skips dead Flash-OFF lerpColorHex calls
    expect(drawBody, 'R60-3 drawBurnZone has 0 duplicate BURN_ZONE_PULSE_HZ Math.sin').not.toContain(
      'BURN_ZONE_PULSE_HZ',
    );
    expect(toneBody, 'R60-3 fillBurnZoneVisualTone gates Flash lerps on effFlash > 0').toContain('effFlash > 0');
    expect(toneBody).not.toContain('out.rimColor = lerpColorHex(rimSteady, rimFlash, effFlash);');
    const sinSpy = vi.spyOn(Math, 'sin');
    try {
      const gBackOff = new StrictWebGLSpy();
      sinSpy.mockClear();
      drawBurnZone(
        gBackOff,
        { x: 270, y: 360, radius: 70, remainingTicks: 156, maxTicks: 156 },
        false,
        0,
        420,
        undefined,
        false,
        'backing',
      );
      const backSinOff = sinSpy.mock.calls.length;

      const gBackOn = new StrictWebGLSpy();
      sinSpy.mockClear();
      drawBurnZone(
        gBackOn,
        { x: 270, y: 360, radius: 70, remainingTicks: 156, maxTicks: 156 },
        true,
        1,
        420,
        undefined,
        false,
        'backing',
      );
      const backSinOn = sinSpy.mock.calls.length;
      expect(backSinOn, 'R60-3 backing pass executes 0 pulse Math.sin even when flashVisible=true').toBe(backSinOff);
      expect(gBackOn.triangles, 'R60-3 backing pass output identical regardless of flashVisible').toEqual(
        gBackOff.triangles,
      );

      const gBothOff = new StrictWebGLSpy();
      sinSpy.mockClear();
      drawBurnZone(
        gBothOff,
        { x: 270, y: 360, radius: 70, remainingTicks: 156, maxTicks: 156 },
        false,
        0,
        420,
        undefined,
        false,
        'both',
      );
      const bothSinOff = sinSpy.mock.calls.length;

      const gBothOn = new StrictWebGLSpy();
      sinSpy.mockClear();
      drawBurnZone(
        gBothOn,
        { x: 270, y: 360, radius: 70, remainingTicks: 156, maxTicks: 156 },
        true,
        1,
        420,
        undefined,
        false,
        'both',
      );
      const bothSinOn = sinSpy.mock.calls.length;
      // Exact delta = 1 pulse sin + 5 orbiting-spark flicker sins = 6 (was 7 before R60-3 duplicate-sin fix)
      expect(
        bothSinOn - bothSinOff,
        'R60-3 both pass computes 1 pulse Math.sin + 5 spark-flicker Math.sins = 6 (0 duplicate pulse sin)',
      ).toBe(6);

      // [Audit R62 #1 P2] Subnormal remainingTicks/maxTicks underflowing lifeRatio -> 0 -> fade === 0 MUST emit 0 styles & 0 tris in 'backing' (matching 'both' & 'foreground')
      for (const [rem, max] of [
        [1e-320, 10000],
        [Number.MIN_VALUE, 100],
        [1e-300, 1e30],
      ] as const) {
        const gBothZero = new StrictWebGLSpy();
        const gBackZero = new StrictWebGLSpy();
        const gFgZero = new StrictWebGLSpy();
        const zZero = { x: 270, y: 360, radius: 70, remainingTicks: rem, maxTicks: max };
        drawBurnZone(gBothZero, zZero, true, 1, 420, undefined, false, 'both');
        drawBurnZone(gBackZero, zZero, true, 1, 420, undefined, false, 'backing');
        drawBurnZone(gFgZero, zZero, true, 1, 420, undefined, false, 'foreground');
        expect(gBothZero.triangles.length, `R62-1 both (${rem}/${max}) emits 0 tris`).toBe(0);
        expect(gFgZero.triangles.length, `R62-1 fg (${rem}/${max}) emits 0 tris`).toBe(0);
        expect(gBackZero.triangles.length, `R62-1 backing (${rem}/${max}) emits 0 tris`).toBe(0);
        expect(gBackZero.styles.length, `R62-1 backing (${rem}/${max}) emits 0 fillStyle`).toBe(0);
      }
    } finally {
      sinSpy.mockRestore();
    }
  });

  it('3. enforces WCAG 1.4.11 >= 3.05:1 (float & 8-bit), 101-step Flash monotonicity (0 float & 0 8-bit inversions, smooth 0%->1% dL < 0.02) over bare asphalt + 1x/2x Bulwark peak/trough, fail-closed Flash, and audit-r22 underlay CR >= 3.0', () => {
    const auraScratch = createBulwarkAuraToneScratch();
    const freshRatios = [0.75, 0.85, 1.0] as const;
    const burnTroughMs = (0.75 / BURN_ZONE_PULSE_HZ) * 1000;
    const burnPeakMs = (0.25 / BURN_ZONE_PULSE_HZ) * 1000;

    // 3A. 101-step bare surface sweep across all 5 asphalt tones + #464b56 shoulder
    for (const lr of freshRatios) {
      for (const reducedMotion of [false, true] as const) {
        for (const timeMs of reducedMotion ? [0] : [0, burnPeakMs, burnTroughMs]) {
          for (const surf of ALL_SURFACES) {
            const bgRgb = unpackRgb(surf);
            const bgLum = rgbLum(bgRgb);
            let prevRimF = -1;
            let prevRim8 = -1;
            let prevFlkF = -1;
            let prevFlk8 = -1;

            for (let step = 0; step <= 100; step += 1) {
              const f = step / 100;
              const tone = resolveBurnZoneVisualTone(lr * 100, 100, f > 0, f, timeMs, reducedMotion);
              expect(tone.rimAlpha).toBeLessThanOrEqual(0.96);
              expect(tone.fleckAlpha).toBeLessThanOrEqual(0.96);

              const rimF = rgbLum(blendFloat(unpackRgb(tone.rimColor), tone.rimAlpha, bgRgb));
              const rim8 = rgbLum(blend8Bit(unpackRgb(tone.rimColor), tone.rimAlpha, bgRgb));
              const flkF = rgbLum(blendFloat(unpackRgb(tone.fleckColor), tone.fleckAlpha, bgRgb));
              const flk8 = rgbLum(blend8Bit(unpackRgb(tone.fleckColor), tone.fleckAlpha, bgRgb));

              expect(contrastRatio(rimF, bgLum), `lr=${lr} rm=${reducedMotion} @${step}% surf=0x${surf.toString(16)} rim float CR`).toBeGreaterThanOrEqual(3.05);
              expect(contrastRatio(rim8, bgLum), `lr=${lr} rm=${reducedMotion} @${step}% surf=0x${surf.toString(16)} rim 8-bit CR`).toBeGreaterThanOrEqual(3.05);
              expect(contrastRatio(flkF, bgLum), `lr=${lr} rm=${reducedMotion} @${step}% surf=0x${surf.toString(16)} fleck float CR`).toBeGreaterThanOrEqual(3.05);
              expect(contrastRatio(flk8, bgLum), `lr=${lr} rm=${reducedMotion} @${step}% surf=0x${surf.toString(16)} fleck 8-bit CR`).toBeGreaterThanOrEqual(3.05);

              if (step === 1) {
                expect(Math.abs(rimF - prevRimF), `lr=${lr} rm=${reducedMotion} rim 0%->1% dL < 0.02`).toBeLessThan(0.02);
                expect(Math.abs(flkF - prevFlkF), `lr=${lr} rm=${reducedMotion} fleck 0%->1% dL < 0.02`).toBeLessThan(0.02);
              }
              if (step > 0) {
                expect(rimF, `lr=${lr} rm=${reducedMotion} t=${timeMs} surf=0x${surf.toString(16)} @${step}% rim float mono`).toBeGreaterThanOrEqual(prevRimF - 1e-12);
                expect(rim8, `lr=${lr} rm=${reducedMotion} t=${timeMs} surf=0x${surf.toString(16)} @${step}% rim 8-bit mono`).toBeGreaterThanOrEqual(prevRim8 - 1e-12);
                expect(flkF, `lr=${lr} rm=${reducedMotion} t=${timeMs} surf=0x${surf.toString(16)} @${step}% fleck float mono`).toBeGreaterThanOrEqual(prevFlkF - 1e-12);
                expect(flk8, `lr=${lr} rm=${reducedMotion} t=${timeMs} surf=0x${surf.toString(16)} @${step}% fleck 8-bit mono`).toBeGreaterThanOrEqual(prevFlk8 - 1e-12);
              }
              prevRimF = rimF;
              prevRim8 = rim8;
              prevFlkF = flkF;
              prevFlk8 = flk8;
            }
          }
        }
      }
    }

    // 3B. 1x & 2x Bulwark aura at exact peak (185.19ms) and trough (555.56ms) over all 5 asphalt tones + Pass-1 backed #464b56
    const darkBackingRgb = unpackRgb(DARK_BACKING_HEX);
    for (const lr of freshRatios) {
      for (const reducedMotion of [false, true] as const) {
        for (const auraTimeMs of [185.19, 555.56] as const) {
          for (const surf of ALL_SURFACES) {
            for (const layers of [1, 2] as const) {
              let prevRimBkF = -1;
              let prevRimBk8 = -1;
              let prevFlkBkF = -1;
              let prevFlkBk8 = -1;

              for (let step = 0; step <= 100; step += 1) {
                const f = step / 100;
                const aura = fillBulwarkAuraVisualTone(auraScratch, f > 0, f, auraTimeMs);
                const auraRgb = unpackRgb(aura.fillColor);
                let bgF = unpackRgb(surf);
                let bg8 = unpackRgb(surf);
                for (let l = 0; l < layers; l += 1) {
                  bgF = blendFloat(auraRgb, aura.fillAlpha, bgF);
                  bg8 = blend8Bit(auraRgb, aura.fillAlpha, bg8);
                }

                const tone = resolveBurnZoneVisualTone(lr * 100, 100, f > 0, f, auraTimeMs, reducedMotion);

                // Bare over all 5 asphalt tones + 1x/2x Bulwark
                if (surf !== 0x464b56) {
                  const bgLumF = rgbLum(bgF);
                  const bgLum8 = rgbLum(bg8);
                  expect(
                    contrastRatio(rgbLum(blendFloat(unpackRgb(tone.rimColor), tone.rimAlpha, bgF)), bgLumF),
                    `bare Bulwark L=${layers} t=${auraTimeMs} surf=0x${surf.toString(16)} lr=${lr} @${step}% rim float CR`,
                  ).toBeGreaterThanOrEqual(3.05);
                  expect(
                    contrastRatio(rgbLum(blend8Bit(unpackRgb(tone.rimColor), tone.rimAlpha, bg8)), bgLum8),
                    `bare Bulwark L=${layers} t=${auraTimeMs} surf=0x${surf.toString(16)} lr=${lr} @${step}% rim 8-bit CR`,
                  ).toBeGreaterThanOrEqual(3.05);
                  expect(
                    contrastRatio(rgbLum(blendFloat(unpackRgb(tone.fleckColor), tone.fleckAlpha, bgF)), bgLumF),
                    `bare Bulwark L=${layers} t=${auraTimeMs} surf=0x${surf.toString(16)} lr=${lr} @${step}% fleck float CR`,
                  ).toBeGreaterThanOrEqual(3.05);
                  expect(
                    contrastRatio(rgbLum(blend8Bit(unpackRgb(tone.fleckColor), tone.fleckAlpha, bg8)), bgLum8),
                    `bare Bulwark L=${layers} t=${auraTimeMs} surf=0x${surf.toString(16)} lr=${lr} @${step}% fleck 8-bit CR`,
                  ).toBeGreaterThanOrEqual(3.05);
                }

                // Pass-1 backed (0x0d1015@0.85) over all surfaces incl. #464b56 + 1x/2x Bulwark
                const bkF = blendFloat(darkBackingRgb, 0.85, bgF);
                const bk8 = blend8Bit(darkBackingRgb, 0.85, bg8);
                const rimBkF = rgbLum(blendFloat(unpackRgb(tone.rimColor), tone.rimAlpha, bkF));
                const rimBk8 = rgbLum(blend8Bit(unpackRgb(tone.rimColor), tone.rimAlpha, bk8));
                const flkBkF = rgbLum(blendFloat(unpackRgb(tone.fleckColor), tone.fleckAlpha, bkF));
                const flkBk8 = rgbLum(blend8Bit(unpackRgb(tone.fleckColor), tone.fleckAlpha, bk8));

                expect(contrastRatio(rimBkF, rgbLum(bkF))).toBeGreaterThanOrEqual(3.05);
                expect(contrastRatio(rimBk8, rgbLum(bk8))).toBeGreaterThanOrEqual(3.05);
                expect(contrastRatio(flkBkF, rgbLum(bkF))).toBeGreaterThanOrEqual(3.05);
                expect(contrastRatio(flkBk8, rgbLum(bk8))).toBeGreaterThanOrEqual(3.05);

                if (step > 0) {
                  expect(rimBkF).toBeGreaterThanOrEqual(prevRimBkF - 1e-12);
                  expect(rimBk8).toBeGreaterThanOrEqual(prevRimBk8 - 1e-12);
                  expect(flkBkF).toBeGreaterThanOrEqual(prevFlkBkF - 1e-12);
                  expect(flkBk8).toBeGreaterThanOrEqual(prevFlkBk8 - 1e-12);
                }
                prevRimBkF = rimBkF;
                prevRimBk8 = rimBk8;
                prevFlkBkF = flkBkF;
                prevFlkBk8 = flkBk8;
              }
            }
          }
        }
      }
    }

    // 3C. audit-r22 underlay CR >= 3.0 on real drawBurnZone foreground emissive triangles over Pass-1 dark geometry
    for (const lr of freshRatios) {
      const zone: BurnZoneSnapshot = { x: 270, y: 360, radius: 70, remainingTicks: lr * 156, maxTicks: 156 };
      for (const reducedMotion of [false, true] as const) {
        for (const [fv, fi] of [
          [false, 0],
          [true, 0.5],
          [true, 1.0],
        ] as const) {
          const spy = new StrictWebGLSpy();
          drawBurnZone(spy, zone, fv, fi, 420, undefined, reducedMotion);
          spy.assertClean(`r22 lr=${lr} rm=${reducedMotion} fi=${fi}`);

          const darkTris = spy.triangles.filter((t) => BURN_DARK_HEXES.has(t.color));
          const brightTris = spy.triangles.filter((t) => !BURN_DARK_HEXES.has(t.color) && t.alpha > 0.25);
          expect(brightTris.length).toBeGreaterThan(60);

          let checkedUnderlay = 0;
          for (const tri of brightTris) {
            const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
            const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
            let underlay: RecordedTri | null = null;
            for (let j = darkTris.length - 1; j >= 0; j -= 1) {
              const cand = darkTris[j]!;
              if (pointInTri(cx, cy, cand)) {
                underlay = cand;
                break;
              }
            }
            if (underlay !== null) {
              checkedUnderlay += 1;
              // Direct underlay CR and composited underlay over brightest shoulder #464b56
              const directBg = unpackRgb(underlay.color);
              const directCr = contrastRatio(
                rgbLum(blendFloat(unpackRgb(tri.color), tri.alpha, directBg)),
                rgbLum(directBg),
              );
              expect(
                directCr,
                `r22 lr=${lr} rm=${reducedMotion} fi=${fi} fg=0x${tri.color.toString(16)} over 0x${underlay.color.toString(16)} CR >= 3.0`,
              ).toBeGreaterThanOrEqual(3.0);

              const compBg = blendFloat(directBg, underlay.alpha, unpackRgb(0x464b56));
              const compCr = contrastRatio(
                rgbLum(blendFloat(unpackRgb(tri.color), tri.alpha, compBg)),
                rgbLum(compBg),
              );
              expect(
                compCr,
                `r22 lr=${lr} rm=${reducedMotion} fi=${fi} fg over composited underlay on #464b56 CR >= 3.0`,
              ).toBeGreaterThanOrEqual(3.0);
            }
          }
          expect(checkedUnderlay, `r22 lr=${lr} non-vacuous underlay coverage`).toBeGreaterThan(60);
        }
      }
    }

    // 3D. Flash fail-closed hardening on fresh craters
    const freshOff = resolveBurnZoneVisualTone(156, 156, false, 0, 420, false);
    const freshOn = resolveBurnZoneVisualTone(156, 156, true, 1, 420, false);
    for (const [fv, fi] of [
      [false, 1.0],
      [false, 0.5],
      [true, 0],
      [true, -0.5],
      [true, Number.NaN],
      [true, Number.POSITIVE_INFINITY],
      [true, Number.NEGATIVE_INFINITY],
      [true, 1e7],
      [true, 1e308],
    ] as const) {
      expect(resolveBurnZoneVisualTone(156, 156, fv, fi, 420, false)).toEqual(freshOff);
    }
    for (const hi of [1.5, 100] as const) {
      expect(resolveBurnZoneVisualTone(156, 156, true, hi, 420, false)).toEqual(freshOn);
    }
  });

  it('4. preserves strict 2-Pass ordering (backing + foreground === both), multi-zone scratch isolation, WebGL fast-batch & Canvas2D fallback parity, tight clipBounds, reducedMotion time-invariance, and 2,000-draw zero-GC stress', () => {
    const freshZone: BurnZoneSnapshot = { x: 260, y: 350, radius: 68, remainingTicks: 156, maxTicks: 156 };
    const coolingZone: BurnZoneSnapshot = { x: 288, y: 366, radius: 62, remainingTicks: 132, maxTicks: 156 };
    const settledZone: BurnZoneSnapshot = { x: 242, y: 332, radius: 58, remainingTicks: 100, maxTicks: 156 };

    // 4A. Single-zone strict 2-Pass: backing (88 dark) + foreground (112 bright) === both (200)
    for (const zone of [freshZone, coolingZone, settledZone] as const) {
      for (const reducedMotion of [false, true] as const) {
        for (const [fv, fi] of [
          [false, 0],
          [true, 0.5],
          [true, 1.0],
        ] as const) {
          const gBoth = new StrictWebGLSpy();
          const gSplit = new StrictWebGLSpy();
          drawBurnZone(gBoth, zone, fv, fi, 420, HIGHWAY_CLIP, reducedMotion, 'both');
          drawBurnZone(gSplit, zone, fv, fi, 420, HIGHWAY_CLIP, reducedMotion, 'backing');
          const afterBacking = gSplit.triangles.length;
          drawBurnZone(gSplit, zone, fv, fi, 420, HIGHWAY_CLIP, reducedMotion, 'foreground');

          gBoth.assertClean('single both');
          gSplit.assertClean('single split');
          expect(afterBacking).toBe(88);
          expect(gBoth.triangles.length).toBe(BURN_EXPECTED_TRI_COUNT);
          expect(gSplit.triangles).toEqual(gBoth.triangles);
          expect(gSplit.styles).toEqual(gBoth.styles);
          const stats = countDarkAfterBright(gBoth.triangles);
          expect(stats.darkCount).toBe(88);
          expect(stats.brightCount).toBe(112);
          expect(stats.darkAfterBright).toBe(0);
          expect(stats.lastDarkOrder).toBeLessThan(stats.firstBrightOrder);
        }
      }
    }

    // 4B. Overlapping multi-zone pool (fresh + cooling + settled): darkAfterBright === 0 & ZERO scratch bleed
    const poolZones = [freshZone, coolingZone, settledZone] as const;
    const gPool = new StrictWebGLSpy();
    for (const z of poolZones) {
      drawBurnZone(gPool, z, false, 0, 420, HIGHWAY_CLIP, false, 'backing');
    }
    for (const z of poolZones) {
      drawBurnZone(gPool, z, false, 0, 420, HIGHWAY_CLIP, false, 'foreground');
    }
    gPool.assertClean('multi-zone pool');
    expect(gPool.triangles.length).toBe(BURN_EXPECTED_TRI_COUNT * 3);
    expect(countDarkAfterBright(gPool.triangles).darkAfterBright).toBe(0);

    // Slice foreground tris per zone: fresh slice has 0xffba64/0xfec86a, settled slice keeps 0xff8e4a/0xf4a644!
    const backingEnd = 88 * 3;
    const freshFgSlice = gPool.triangles.slice(backingEnd, backingEnd + 112);
    const settledFgSlice = gPool.triangles.slice(backingEnd + 224, backingEnd + 336);
    expect(freshFgSlice.some((t) => t.color === BURN_RIM_FRESH_STEADY_HEX)).toBe(true);
    expect(freshFgSlice.some((t) => t.color === BURN_FLECK_FRESH_STEADY_HEX)).toBe(true);
    expect(freshFgSlice.some((t) => t.color === BURN_RIM_STEADY_HEX)).toBe(false);
    expect(settledFgSlice.some((t) => t.color === BURN_RIM_STEADY_HEX)).toBe(true);
    expect(settledFgSlice.some((t) => t.color === BURN_FLECK_STEADY_HEX)).toBe(true);
    expect(settledFgSlice.some((t) => t.color === BURN_RIM_FRESH_STEADY_HEX)).toBe(false);

    // 4C. WebGL FastGraphicsBatch exact float32/u32 vertex-buffer parity
    for (const [label, clip] of [
      ['fresh:unclipped', undefined],
      ['fresh:highwayClip', HIGHWAY_CLIP],
      ['fresh:tightClip', TIGHT_CLIP],
    ] as const) {
      const fast = createFastBatchHarness(false);
      const ref = createFastBatchHarness(true);
      drawBurnZone(fast.gfx, freshZone, true, 0.85, 420, clip);
      drawBurnZone(ref.gfx, freshZone, true, 0.85, 420, clip);
      const stats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
      const fastOut = fast.render();
      const refOut = ref.render();
      expect(stats.legacyCmdCount, `${label}: 0 legacy cmds`).toBe(0);
      expect(fast.counters.fallbackFillTriangle, `${label}: 0 fallback fillTriangle`).toBe(0);
      expect(ref.counters.fallbackFillTriangle).toBe(stats.triCount);
      expect(fastOut.vertexCount).toBe(refOut.vertexCount);
      expect(Array.from(fastOut.f32)).toEqual(Array.from(refOut.f32));
      expect(Array.from(fastOut.u32)).toEqual(Array.from(refOut.u32));
    }

    // 4D. Canvas2D fallback parity + tight clipBounds containment on BOTH WebGL & Canvas2D
    for (const clip of [undefined, TIGHT_CLIP] as const) {
      const glSpy = new StrictWebGLSpy();
      const c2dSpy = new StrictCanvas2DSpy();
      drawBurnZone(glSpy, freshZone, true, 0.85, 420, clip);
      drawBurnZone(c2dSpy as unknown as GraphicsLike, freshZone, true, 0.85, 420, clip);
      glSpy.assertClean('WebGL fresh');
      expect(c2dSpy.strokePathCalls).toBe(0);
      expect(c2dSpy.nonFiniteArgs).toBe(0);
      expect(c2dSpy.polys.length).toBeGreaterThan(0);

      const glFgColors = new Set(glSpy.triangles.filter((t) => !BURN_DARK_HEXES.has(t.color)).map((t) => t.color));
      const c2dFgColors = new Set(c2dSpy.polys.filter((p) => !BURN_DARK_HEXES.has(p.color)).map((p) => p.color));
      expect(c2dFgColors).toEqual(glFgColors);

      if (clip !== undefined) {
        for (const t of glSpy.triangles) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(clip.minX - 1e-4);
            expect(x).toBeLessThanOrEqual(clip.maxX + 1e-4);
          }
          for (const y of [t.y0, t.y1, t.y2]) {
            expect(y).toBeGreaterThanOrEqual(clip.minY - 1e-4);
            expect(y).toBeLessThanOrEqual(clip.maxY + 1e-4);
          }
        }
        for (const p of c2dSpy.polys) {
          for (const [vx, vy] of p.points) {
            expect(vx).toBeGreaterThanOrEqual(clip.minX - 1e-4);
            expect(vx).toBeLessThanOrEqual(clip.maxX + 1e-4);
            expect(vy).toBeGreaterThanOrEqual(clip.minY - 1e-4);
            expect(vy).toBeLessThanOrEqual(clip.maxY + 1e-4);
          }
        }
      }
    }

    // Invalid clipBounds fail-closed cleanly
    for (const badClip of [
      { minX: 300, maxX: 200, minY: 74, maxY: 820 },
      { minX: Number.NaN, maxX: 490, minY: 74, maxY: 820 },
      { minX: 50, maxX: Number.POSITIVE_INFINITY, minY: 74, maxY: 820 },
    ] as const) {
      const badSpy = new StrictWebGLSpy();
      drawBurnZone(badSpy, freshZone, true, 1, 420, badClip);
      expect(badSpy.triangles.length).toBe(0);
    }

    // 4E. reducedMotion time-invariance across timestamps & all 3 passModes on fresh craters
    for (const zone of [freshZone, coolingZone] as const) {
      for (const mode of ['both', 'backing', 'foreground'] as const) {
        for (const [fv, fi] of [
          [false, 0],
          [true, 1.0],
        ] as const) {
          const ref = new StrictWebGLSpy();
          drawBurnZone(ref, zone, fv, fi, 0, HIGHWAY_CLIP, true, mode);
          for (const tMs of [180, 420, 950, 98765]) {
            const cmp = new StrictWebGLSpy();
            drawBurnZone(cmp, zone, fv, fi, tMs, HIGHWAY_CLIP, true, mode);
            expect(cmp.triangles, `RM time-invariant mode=${mode} fi=${fi} t=${tMs}`).toEqual(ref.triangles);
          }
        }
      }
    }

    // 4F. Zero-GC stress loop: 2,000 draws across fresh/cooling/settled zones
    const sink = new NoAllocGraphicsSink();
    const mutableZone = { x: 270, y: 360, radius: 68, remainingTicks: 156, maxTicks: 156 };
    for (let i = 0; i < 2_000; i += 1) {
      mutableZone.remainingTicks = 20 + ((i * 7) % 137);
      const fi = (i % 11) / 10;
      const rm = (i & 1) === 1;
      drawBurnZone(sink, mutableZone, fi > 0, fi, i * 16.67, HIGHWAY_CLIP, rm, 'both');
    }
    expect(sink.triCount).toBe(2_000 * BURN_EXPECTED_TRI_COUNT);
    expect(sink.nonFiniteCount).toBe(0);
    expect(Number.isFinite(sink.lastSum)).toBe(true);
  });

  it('5. real stepSim + AshtideScene.renderWorld(1) E2E: cinderlob detonation spawns incandescent fresh crater, cools seamlessly past 30% life to settled copper-vermilion, with zero visual bleed onto coexisting older burn zones', () => {
    interface SceneAccess {
      sim: SimState;
      fxGfx: StrictWebGLSpy;
      worldGfx: StrictWebGLSpy;
      hudGfx: StrictWebGLSpy;
      overlayGfx: StrictWebGLSpy;
      visualTimeMs: number;
      accessibility: {
        flashEnabled: boolean;
        flashIntensity: number;
        shakeEnabled: boolean;
        shakeIntensity: number;
        reducedMotion?: boolean;
      };
      damageNumberPool: DamageNumberPool;
      damageNumberRenderer: { render: () => void };
      overheatReticleLabel: ReturnType<typeof makeLabel>;
      sweepCalloutLabel: ReturnType<typeof makeLabel>;
      onboardingHintLabel: ReturnType<typeof makeLabel>;
      renderWorld: (alpha: number) => void;
    }

    const createScene = (sim: SimState, flashEnabled: boolean, flashIntensity: number): SceneAccess => {
      const scene = new AshtideScene() as unknown as SceneAccess;
      scene.sim = sim;
      scene.worldGfx = new StrictWebGLSpy();
      scene.fxGfx = new StrictWebGLSpy();
      scene.hudGfx = new StrictWebGLSpy();
      scene.overlayGfx = new StrictWebGLSpy();
      scene.visualTimeMs = 420;
      scene.damageNumberPool = new DamageNumberPool();
      scene.damageNumberRenderer = { render: () => {} };
      scene.overheatReticleLabel = makeLabel();
      scene.sweepCalloutLabel = makeLabel();
      scene.onboardingHintLabel = makeLabel();
      scene.accessibility = {
        flashEnabled,
        flashIntensity,
        shakeEnabled: false,
        shakeIntensity: 0,
        reducedMotion: false,
      };
      return scene;
    };

    const baseSpec = turretDefToSimSpec(TURRET_BY_ID.cinderlob);
    const sim = createSimState(53301, {
      turretSpec: { ...baseSpec, spreadRad: 0 },
    });
    sim.phase = 'combat';
    sim.turret.x = 270;
    sim.turret.y = 860;
    sim.turret.aimAngle = -Math.PI / 2;
    sim.turret.heat = 0;
    sim.turret.inRedlineZone = false;
    sim.turret.overheated = false;
    sim.turret.fireCooldown = 0;
    sim.ashers.length = 0;
    sim.burnZones.length = 0;

    // 5A. Fire real cinderlob mortar & step until real mortar_detonate spawns a fresh burnZone
    let detEv: MortarDetonateEvent | undefined;
    for (let step = 0; step < 90; step += 1) {
      const evs = stepSim(sim, { aimX: 160, aimY: 360, holdFire: step === 0 });
      const found = evs.find((e): e is MortarDetonateEvent => e.type === 'mortar_detonate');
      if (found) {
        detEv = found;
        break;
      }
    }
    expect(detEv, 'real stepSim cinderlob emitted mortar_detonate').toBeDefined();
    expect(sim.burnZones.length, 'detonation spawned 1 burnZone').toBe(1);
    const freshSimZone = sim.burnZones[0]!;
    expect(freshSimZone.maxTicks).toBeGreaterThan(0);
    expect(freshSimZone.remainingTicks, 'brand-new crater starts at full life (remainingTicks === maxTicks)').toBe(
      freshSimZone.maxTicks,
    );

    // Render brand-new crater at Flash-OFF & Flash-ON: incandescent fresh molten colors on worldGfx!
    for (const [label, fv, fi, expRim, expFleck] of [
      ['Flash-OFF', false, 0, BURN_RIM_FRESH_STEADY_HEX, BURN_FLECK_FRESH_STEADY_HEX],
      ['Flash-ON', true, 1, BURN_RIM_FRESH_FLASH_HEX, BURN_FLECK_FRESH_FLASH_HEX],
    ] as const) {
      const scene = createScene(sim, fv, fi);
      scene.renderWorld(1);
      expect(scene.worldGfx.strokePathCalls, `${label} fresh: 0 strokePath`).toBe(0);
      expect(scene.worldGfx.nonFiniteArgs, `${label} fresh: 0 NaN`).toBe(0);
      expect(
        scene.worldGfx.triangles.some((t) => t.color === expRim),
        `${label} fresh crater paints incandescent rim 0x${expRim.toString(16)} on worldGfx`,
      ).toBe(true);
      expect(
        scene.worldGfx.triangles.some((t) => t.color === expFleck),
        `${label} fresh crater paints incandescent flecks 0x${expFleck.toString(16)} on worldGfx`,
      ).toBe(true);
    }

    // 5B. Advance real stepSim ticks past 30% life (lifeRatio <= 0.70) -> seamless transition to settled molten orange
    const ticksToCool = Math.ceil(freshSimZone.maxTicks * 0.3) + 2;
    for (let step = 0; step < ticksToCool; step += 1) {
      stepSim(sim, { aimX: 320, aimY: 360, holdFire: false });
    }
    expect(sim.burnZones.length).toBe(1);
    const cooledZone = sim.burnZones[0]!;
    expect(cooledZone.remainingTicks / cooledZone.maxTicks).toBeLessThanOrEqual(0.7);
    expect(cooledZone.remainingTicks / cooledZone.maxTicks).toBeGreaterThan(0.2);

    for (const [label, fv, fi, expRim, expFleck, freshRim] of [
      ['Flash-OFF', false, 0, BURN_RIM_STEADY_HEX, BURN_FLECK_STEADY_HEX, BURN_RIM_FRESH_STEADY_HEX],
      ['Flash-ON', true, 1, BURN_RIM_FLASH_HEX, BURN_FLECK_FLASH_HEX, BURN_RIM_FRESH_FLASH_HEX],
    ] as const) {
      const scene = createScene(sim, fv, fi);
      scene.renderWorld(1);
      expect(scene.worldGfx.strokePathCalls, `${label} cooled: 0 strokePath`).toBe(0);
      expect(scene.worldGfx.nonFiniteArgs, `${label} cooled: 0 NaN`).toBe(0);
      expect(
        scene.worldGfx.triangles.some((t) => t.color === expRim),
        `${label} cooled crater paints settled rim 0x${expRim.toString(16)}`,
      ).toBe(true);
      expect(
        scene.worldGfx.triangles.some((t) => t.color === expFleck),
        `${label} cooled crater paints settled flecks 0x${expFleck.toString(16)}`,
      ).toBe(true);
      expect(
        scene.worldGfx.triangles.some((t) => t.color === freshRim),
        `${label} cooled crater emits 0 fresh-impact rim triangles`,
      ).toBe(false);
    }

    // 5C. Fire a SECOND mortar to coexist with the settled crater -> fresh crater glows incandescent at x~380
    //     while coexisting older crater at x~160 stays settled copper-vermilion (ZERO bleed!)
    sim.turret.heat = 0;
    sim.turret.fireCooldown = 0;
    let detEv2: MortarDetonateEvent | undefined;
    for (let step = 0; step < 90; step += 1) {
      const evs = stepSim(sim, { aimX: 380, aimY: 360, holdFire: step === 0 });
      const found = evs.find((e): e is MortarDetonateEvent => e.type === 'mortar_detonate');
      if (found) {
        detEv2 = found;
        break;
      }
    }
    expect(detEv2, 'second cinderlob mortar detonated').toBeDefined();
    expect(sim.burnZones.length, 'two coexisting burnZones (older settled + brand-new fresh)').toBe(2);
    const oldZone = sim.burnZones[0]!;
    const newZone = sim.burnZones[1]!;
    expect(oldZone.remainingTicks / oldZone.maxTicks).toBeLessThanOrEqual(0.7);
    expect(newZone.remainingTicks).toBe(newZone.maxTicks);
    expect(Math.hypot(newZone.x - oldZone.x, newZone.y - oldZone.y)).toBeGreaterThan(
      oldZone.radius + newZone.radius + 20,
    );

    const coexistScene = createScene(sim, false, 0);
    coexistScene.renderWorld(1);
    expect(coexistScene.worldGfx.strokePathCalls).toBe(0);
    expect(coexistScene.worldGfx.nonFiniteArgs).toBe(0);

    const nearOld = (t: RecordedTri) =>
      Math.hypot((t.x0 + t.x1 + t.x2) / 3 - oldZone.x, (t.y0 + t.y1 + t.y2) / 3 - oldZone.y) <= oldZone.radius + 4;
    const nearNew = (t: RecordedTri) =>
      Math.hypot((t.x0 + t.x1 + t.x2) / 3 - newZone.x, (t.y0 + t.y1 + t.y2) / 3 - newZone.y) <= newZone.radius + 4;

    expect(
      coexistScene.worldGfx.triangles.some((t) => nearNew(t) && t.color === BURN_RIM_FRESH_STEADY_HEX),
      'coexisting fresh crater paints incandescent 0xffba64 rim',
    ).toBe(true);
    expect(
      coexistScene.worldGfx.triangles.some((t) => nearNew(t) && t.color === BURN_FLECK_FRESH_STEADY_HEX),
      'coexisting fresh crater paints incandescent 0xfec86a flecks',
    ).toBe(true);
    expect(
      coexistScene.worldGfx.triangles.some((t) => nearOld(t) && t.color === BURN_RIM_STEADY_HEX),
      'coexisting older crater stays settled 0xff8e4a rim',
    ).toBe(true);
    expect(
      coexistScene.worldGfx.triangles.some((t) => nearOld(t) && t.color === BURN_RIM_FRESH_STEADY_HEX),
      'ZERO incandescent bleed onto coexisting older settled crater',
    ).toBe(false);
  });
});
