import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createBulwarkAuraToneScratch,
  DamageNumberPool,
  drawDeliveryProjectile,
  fillBulwarkAuraVisualTone,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { createSimState, stepSim, turretDefToSimSpec } from '../src/sim/index.ts';
import { DEFAULT_TURRET_SPEC } from '../src/sim/constants.ts';
import type { Asher, Projectile, SimState } from '../src/sim/types.ts';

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
  readonly color: number;
  readonly alpha: number;
}

class StrictWebGLSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly fillStyles: RecordedStyle[] = [];
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }

  lineStyle(): this {
    this.forbiddenCalls.push('lineStyle');
    return this;
  }

  fillRect(): this {
    this.forbiddenCalls.push('fillRect');
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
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
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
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
    this.fillStyles.length = 0;
    this.forbiddenCalls.length = 0;
    this.strokePathCalls = 0;
    this.seq = 0;
    return this;
  }
}

class StrictCanvas2DSpy {
  readonly polys: Array<{ color: number; alpha: number; points: Array<readonly [number, number]> }> = [];
  readonly fillStyles: RecordedStyle[] = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private pts: Array<readonly [number, number]> = [];

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyles.push({ color, alpha });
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
    this.pts.push([x, y]);
    return this;
  }
  lineTo(x: number, y: number): this {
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

/** Zero-allocation sink used to check steady-state drawDeliveryProjectile calls without test-spy array growth. */
class NoAllocGraphicsSink implements GraphicsLike {
  triCount = 0;
  lastSum = 0;

  fillStyle(color: number, alpha = 1): this {
    this.lastSum += color * 1e-7 + alpha;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(): this {
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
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

function unpackRgb(hex: number): readonly [number, number, number] {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function packRgb(r: number, g: number, b: number): number {
  return ((Math.round(r) & 0xff) << 16) | ((Math.round(g) & 0xff) << 8) | (Math.round(b) & 0xff);
}

function relLumFloat(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function compositeHexOver(fgHex: number, fgAlpha: number, bgHex: number): number {
  const [fr, fg, fb] = unpackRgb(fgHex);
  const [br, bg, bb] = unpackRgb(bgHex);
  const a = Math.max(0, Math.min(1, fgAlpha));
  return packRgb(fr * a + br * (1 - a), fg * a + bg * (1 - a), fb * a + bb * (1 - a));
}

function compositeMetrics(
  fgHex: number,
  fgAlpha: number,
  bgHex: number,
): { lumFloat: number; lum8: number; crFloat: number; cr8: number } {
  const [fr, fg, fb] = unpackRgb(fgHex);
  const [br, bg, bb] = unpackRgb(bgHex);
  const a = Math.max(0, Math.min(1, fgAlpha));
  const rf = fr * a + br * (1 - a);
  const gf = fg * a + bg * (1 - a);
  const bf = fb * a + bb * (1 - a);
  const bgL = relLumFloat(br, bg, bb);
  const lumFloat = relLumFloat(rf, gf, bf);
  const lum8 = relLumFloat(Math.round(rf), Math.round(gf), Math.round(bf));
  return {
    lumFloat,
    lum8,
    crFloat: (Math.max(lumFloat, bgL) + 0.05) / (Math.min(lumFloat, bgL) + 0.05),
    cr8: (Math.max(lum8, bgL) + 0.05) / (Math.min(lum8, bgL) + 0.05),
  };
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
}

/** Signed inward perpendicular distance of point (px, py) to nearest edge of triangle (>= 0 inside). */
function minInwardEdgeDistance(px: number, py: number, tri: RecordedTri): number {
  const pts: ReadonlyArray<readonly [number, number]> = [
    [tri.x0, tri.y0],
    [tri.x1, tri.y1],
    [tri.x2, tri.y2],
  ];
  const area2 =
    (tri.x1 - tri.x0) * (tri.y2 - tri.y0) - (tri.y1 - tri.y0) * (tri.x2 - tri.x0);
  const orient = area2 >= 0 ? 1 : -1;
  let minDist = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const [ax, ay] = pts[i]!;
    const [bx, by] = pts[(i + 1) % 3]!;
    const ex = bx - ax;
    const ey = by - ay;
    const len = Math.hypot(ex, ey);
    if (len <= 1e-9) continue;
    const nx = (-ey / len) * orient;
    const ny = (ex / len) * orient;
    const d = (px - ax) * nx + (py - ay) * ny;
    if (d < minDist) {
      minDist = d;
    }
  }
  return minDist;
}

function minTriangleNormalClearance(backing: RecordedTri, fg: RecordedTri): number {
  return Math.min(
    minInwardEdgeDistance(fg.x0, fg.y0, backing),
    minInwardEdgeDistance(fg.x1, fg.y1, backing),
    minInwardEdgeDistance(fg.x2, fg.y2, backing),
  );
}

function minAxialOfTris(
  tris: readonly RecordedTri[],
  px: number,
  py: number,
  dirX: number,
  dirY: number,
): number {
  let minAx = Infinity;
  for (const t of tris) {
    for (const [x, y] of [
      [t.x0, t.y0],
      [t.x1, t.y1],
      [t.x2, t.y2],
    ] as const) {
      const ax = (x - px) * dirX + (y - py) * dirY;
      if (ax < minAx) minAx = ax;
    }
  }
  return minAx;
}

function maxLateralOfTris(
  tris: readonly RecordedTri[],
  px: number,
  py: number,
  dirX: number,
  dirY: number,
): number {
  const perpX = -dirY;
  const perpY = dirX;
  let maxLat = 0;
  for (const t of tris) {
    for (const [x, y] of [
      [t.x0, t.y0],
      [t.x1, t.y1],
      [t.x2, t.y2],
    ] as const) {
      const lat = Math.abs((x - px) * perpX + (y - py) * perpY);
      if (lat > maxLat) maxLat = lat;
    }
  }
  return maxLat;
}

const DARK_BACKING_HEX = 0x0d1015;
const CHASSIS_DARK_HEX = 0x11151d;
const DART_ALLOY_HEX = 0xb6c0ce;
const CLIP_BOUNDS: TurretClipBounds = { minX: 50, maxX: 490, minY: 40, maxY: 906 };
const TIGHT_CLIP: TurretClipBounds = { minX: 256, maxX: 284, minY: 422, maxY: 472 };
const PX = 270;
const PY = 440;

function makeSlug(overrides: Partial<DeliveryProjectileSnapshot> = {}): DeliveryProjectileSnapshot {
  return {
    x: PX,
    y: PY,
    vx: 0,
    vy: -940,
    radius: 6,
    delivery: 'pierce_slug',
    weaponId: 'ridgebreaker',
    inRedline: false,
    isCrit: false,
    ...overrides,
  };
}

describe('[M5-23] Ridgebreaker (pierce_slug) Mid-Flight Penetration Superheat Wake Escalation', () => {
  it('1. guarantees 100% bit-exact backward compatibility for piercedCount omitted / undefined / 0 / 0.9 / -1 / NaN / ±Infinity / non-number across cold, redline, crit, headings, clamp, and Flash states', () => {
    const nonEscalatedValues: ReadonlyArray<unknown> = [
      undefined,
      0,
      0.9,
      0.9999999,
      -1,
      -99,
      -1e308,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '3',
      null,
      {},
    ];

    const headings: ReadonlyArray<readonly [string, number, number]> = [
      ['vertical', 0, -940],
      ['oblique', 420, -840],
    ];

    for (const [hLabel, vx, vy] of headings) {
      for (const inRedline of [false, true] as const) {
        for (const isCrit of [false, true] as const) {
          for (const [fLabel, flashVisible, flashIntensity] of [
            ['Flash-OFF', false, 0],
            ['Flash-ON', true, 1],
          ] as const) {
            for (const clampDist of [undefined, 28] as const) {
              const baseProj: DeliveryProjectileSnapshot = {
                x: PX,
                y: PY,
                vx,
                vy,
                radius: 6,
                delivery: 'pierce_slug',
                inRedline,
                isCrit,
                ...(clampDist !== undefined ? { muzzleTailClampDist: clampDist } : {}),
              };
              const baseSpy = new StrictWebGLSpy();
              drawDeliveryProjectile(baseSpy, baseProj, flashVisible, flashIntensity, 250);
              expect(baseSpy.triangles.length).toBe(14);
              expect(baseSpy.forbiddenCalls).toEqual([]);

              // Baseline tier-0 Flash-OFF wake MUST stay exact 0xf5a646 (audit-r77 lock)
              if (!flashVisible) {
                const fgWake = baseSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
                expect(fgWake.color, `tier-0 Flash-OFF lock (${hLabel}, red=${inRedline})`).toBe(0xf5a646);
              }

              for (const rawVal of nonEscalatedValues) {
                const spy = new StrictWebGLSpy();
                drawDeliveryProjectile(
                  spy,
                  { ...baseProj, piercedCount: rawVal as number },
                  flashVisible,
                  flashIntensity,
                  250,
                );
                expect(
                  spy.triangles,
                  `${hLabel} red=${inRedline} crit=${isCrit} ${fLabel} clamp=${String(clampDist)} piercedCount=${String(rawVal)} triangles bit-identical`,
                ).toEqual(baseSpy.triangles);
                expect(
                  spy.fillStyles,
                  `${hLabel} red=${inRedline} crit=${isCrit} ${fLabel} clamp=${String(clampDist)} piercedCount=${String(rawVal)} fillStyles bit-identical`,
                ).toEqual(baseSpy.fillStyles);
              }
            }
          }
        }
      }
    }
  });

  it('2. strictly escalates wake length (+6/+12/+18px), wake width (+0.08/+0.16/+0.24*halfW), cold tungsten spine (3.0->3.2->3.4->3.6px, redline <= 3.6px), and molten luminance across pierceTier 0 < 1 < 2 < 3 with clean tier-3 plateau (3===4===99===1e308), 0 extra tris, 0 extra trig, and 0 GC', () => {
    const expectedSteadyColors = [0xf5a646, 0xf7b14c, 0xf9bc52, 0xfbc758] as const;

    for (const inRedline of [false, true] as const) {
      for (const isCrit of [false, true] as const) {
        for (const [fLabel, flashVisible, flashIntensity] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          const radius = 6;
          const halfW = Math.max(3.6, radius * 0.72);
          const wakeLens: number[] = [];
          const wakeWidths: number[] = [];
          const spineWidths: number[] = [];
          const wakeLumsF: number[] = [];
          const wakeLums8: number[] = [];

          for (const tier of [0, 1, 2, 3] as const) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(
              spy,
              makeSlug({ inRedline, isCrit, radius, piercedCount: tier }),
              flashVisible,
              flashIntensity,
              250,
            );
            // Zero extra triangles: exact 6 Pass-1 backing + 8 Pass-2 foreground = 14
            const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
            const fg = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
            expect(pass1.length, `red=${inRedline} tier=${tier} Pass-1=6`).toBe(6);
            expect(fg.length, `red=${inRedline} tier=${tier} Pass-2=8`).toBe(8);
            expect(spy.triangles.length).toBe(14);
            expect(spy.strokePathCalls).toBe(0);
            expect(spy.forbiddenCalls).toEqual([]);

            const wake = fg[0]!;
            const alloy = fg.slice(1, 3);
            const darkChannel = fg.slice(3, 5);
            const spine = fg.slice(6, 8);

            // COLOR_DART_ALLOY (0xb6c0ce) strictly preserved across all tiers
            expect(alloy[0]!.color).toBe(DART_ALLOY_HEX);
            expect(alloy[1]!.color).toBe(DART_ALLOY_HEX);

            // Wake translucent alpha strictly <= 0.98 < 0.99
            expect(wake.alpha, `red=${inRedline} tier=${tier} ${fLabel} wakeAlpha <= 0.98`).toBeLessThanOrEqual(0.98);
            expect(wake.alpha).toBeLessThan(0.99);

            // No pure-white 0xffffff blowout; stays <= 0xfffdf2 channel-wise
            expect(wake.color).not.toBe(0xffffff);
            const [wr, wg, wb] = unpackRgb(wake.color);
            expect(wr <= 0xff && wg <= 0xfd && wb <= 0xf2).toBe(true);

            if (!flashVisible) {
              expect(wake.color, `tier=${tier} Flash-OFF steady wake hex`).toBe(expectedSteadyColors[tier]);
            }

            const wakeLen = Math.max(wake.y0, wake.y1, wake.y2) - PY;
            const wakeW = Math.max(wake.x0, wake.x1, wake.x2) - Math.min(wake.x0, wake.x1, wake.x2);
            const spineW =
              Math.max(...spine.flatMap((t) => [t.x0, t.x1, t.x2])) -
              Math.min(...spine.flatMap((t) => [t.x0, t.x1, t.x2]));
            const channelW =
              Math.max(...darkChannel.flatMap((t) => [t.x0, t.x1, t.x2])) -
              Math.min(...darkChannel.flatMap((t) => [t.x0, t.x1, t.x2]));

            const expectedWakeLen = (inRedline ? 56 : 46) + (isCrit ? 10 : 0) + tier * 6;
            const expectedWakeW = 2 * halfW * ((inRedline ? 1.5 : 1.35) + tier * 0.08);
            const expectedSpineW = inRedline ? 3.6 : 3.0 + tier * 0.2;

            expect(wakeLen, `red=${inRedline} crit=${isCrit} tier=${tier} exact wakeLen`).toBeCloseTo(
              expectedWakeLen,
              5,
            );
            expect(wakeW, `red=${inRedline} crit=${isCrit} tier=${tier} exact wakeW`).toBeCloseTo(expectedWakeW, 5);
            expect(spineW, `red=${inRedline} crit=${isCrit} tier=${tier} exact spineW`).toBeCloseTo(
              expectedSpineW,
              5,
            );
            expect(spineW, 'spineW strictly <= 3.6px').toBeLessThanOrEqual(3.6 + 1e-6);
            expect(channelW - spineW, 'spine sits cleanly inside 4.6px dark channel').toBeGreaterThanOrEqual(0.95);

            const m = compositeMetrics(wake.color, wake.alpha, 0x333845);
            wakeLens.push(wakeLen);
            wakeWidths.push(wakeW);
            spineWidths.push(spineW);
            wakeLumsF.push(m.lumFloat);
            wakeLums8.push(m.lum8);
          }

          // Strict tier-over-tier monotonicity: 0 < 1 < 2 < 3
          for (let i = 1; i <= 3; i += 1) {
            expect(wakeLens[i]!, `wakeLen[${i}] > wakeLen[${i - 1}]`).toBeGreaterThan(wakeLens[i - 1]! + 5.9);
            expect(wakeWidths[i]!, `wakeW[${i}] > wakeW[${i - 1}]`).toBeGreaterThan(wakeWidths[i - 1]! + 0.5);
            expect(wakeLumsF[i]!, `red=${inRedline} ${fLabel} wakeLumF[${i}] > [${i - 1}]`).toBeGreaterThan(
              wakeLumsF[i - 1]! + 1e-4,
            );
            expect(wakeLums8[i]!, `red=${inRedline} ${fLabel} wakeLum8[${i}] > [${i - 1}]`).toBeGreaterThan(
              wakeLums8[i - 1]! + 1e-4,
            );
            if (!inRedline) {
              expect(spineWidths[i]!, `cold spineW[${i}] > [${i - 1}]`).toBeGreaterThan(spineWidths[i - 1]! + 0.19);
            } else {
              expect(spineWidths[i]!, `redline spineW stays 3.6`).toBeCloseTo(3.6, 5);
            }
          }

          // Plateau clamping: 3 === 3.9 === 4 === 99 === 1e308, fractional truncation: 1.9 === 1, 2.7 === 2
          const tier1Spy = new StrictWebGLSpy();
          const tier1FracSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(tier1Spy, makeSlug({ inRedline, isCrit, piercedCount: 1 }), flashVisible, flashIntensity, 250);
          drawDeliveryProjectile(tier1FracSpy, makeSlug({ inRedline, isCrit, piercedCount: 1.9 }), flashVisible, flashIntensity, 250);
          expect(tier1FracSpy.triangles).toEqual(tier1Spy.triangles);

          const tier2Spy = new StrictWebGLSpy();
          const tier2FracSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(tier2Spy, makeSlug({ inRedline, isCrit, piercedCount: 2 }), flashVisible, flashIntensity, 250);
          drawDeliveryProjectile(tier2FracSpy, makeSlug({ inRedline, isCrit, piercedCount: 2.7 }), flashVisible, flashIntensity, 250);
          expect(tier2FracSpy.triangles).toEqual(tier2Spy.triangles);

          const tier3Spy = new StrictWebGLSpy();
          drawDeliveryProjectile(tier3Spy, makeSlug({ inRedline, isCrit, piercedCount: 3 }), flashVisible, flashIntensity, 250);
          for (const highVal of [3.9, 4, 5, 99, 1e308] as const) {
            const highSpy = new StrictWebGLSpy();
            drawDeliveryProjectile(
              highSpy,
              makeSlug({ inRedline, isCrit, piercedCount: highVal }),
              flashVisible,
              flashIntensity,
              250,
            );
            expect(highSpy.triangles, `piercedCount=${highVal} clamps cleanly to tier 3`).toEqual(tier3Spy.triangles);
            expect(highSpy.fillStyles, `piercedCount=${highVal} fillStyles match tier 3`).toEqual(tier3Spy.fillStyles);
          }
        }
      }
    }

    // weaponId-only resolution ('ridgebreaker' with omitted delivery) escalates identically
    const byDelivery = new StrictWebGLSpy();
    const byWeaponId = new StrictWebGLSpy();
    drawDeliveryProjectile(byDelivery, makeSlug({ piercedCount: 2, inRedline: true }), true, 1, 250);
    drawDeliveryProjectile(
      byWeaponId,
      { x: PX, y: PY, vx: 0, vy: -940, radius: 6, weaponId: 'ridgebreaker', inRedline: true, isCrit: false, piercedCount: 2 },
      true,
      1,
      250,
    );
    expect(byWeaponId.triangles).toEqual(byDelivery.triangles);

    // Zero extra trig calls (exact 0 Math.cos/sin/tan/atan2 on finite velocity across tiers 0..3)
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    const tanSpy = vi.spyOn(Math, 'tan');
    const atan2Spy = vi.spyOn(Math, 'atan2');
    for (const tier of [0, 1, 2, 3] as const) {
      for (const inRedline of [false, true] as const) {
        drawDeliveryProjectile(new StrictWebGLSpy(), makeSlug({ piercedCount: tier, inRedline }), true, 1, 250);
      }
    }
    expect(
      cosSpy.mock.calls.length + sinSpy.mock.calls.length + tanSpy.mock.calls.length + atan2Spy.mock.calls.length,
      'pierce_slug uses 0 trig calls across tiers 0..3',
    ).toBe(0);
    cosSpy.mockRestore();
    sinSpy.mockRestore();
    tanSpy.mockRestore();
    atan2Spy.mockRestore();

    // Zero heap allocations (0 GC): verify pierce_slug case contains zero object/array/new allocations AND runs cleanly in a 2000-call zero-alloc sink
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const caseStart = src.indexOf("case 'pierce_slug':");
    const caseEnd = src.indexOf("case 'breach_scatter':", caseStart);
    expect(caseStart).toBeGreaterThan(0);
    expect(caseEnd).toBeGreaterThan(caseStart);
    const pierceCaseSrc = src.slice(caseStart, caseEnd);
    expect(pierceCaseSrc).not.toMatch(/\bnew\s+[A-Z]/);
    expect(pierceCaseSrc).not.toMatch(/\[\s*[^\]]*\]/);

    const sink = new NoAllocGraphicsSink();
    const reusable = {
      x: PX,
      y: PY,
      vx: 0,
      vy: -940,
      radius: 6,
      delivery: 'pierce_slug' as const,
      inRedline: false,
      isCrit: false,
      piercedCount: 0,
    };
    for (let i = 0; i < 2000; i += 1) {
      reusable.piercedCount = i & 3;
      reusable.inRedline = (i & 4) !== 0;
      drawDeliveryProjectile(sink, reusable, (i & 8) !== 0, (i & 15) / 15, 250);
    }
    expect(sink.triCount).toBe(2000 * 14);
    expect(Number.isFinite(sink.lastSum)).toBe(true);
  });

  it('3. preserves sharp dart nosecone containment (0 lateral spine poke-out), >= 1.22px noseBk clearance & >= 1.19px wakeBk/noseBk edge-normal clearance across r=2,4,6,8,12,20, cold/redline, crit false/true, vertical/oblique, and pierceTier=0..3', () => {
    const headings: ReadonlyArray<readonly [string, number, number]> = [
      ['vertical', 0, -940],
      ['oblique', 360, -480],
    ];

    for (const [hLabel, vx, vy] of headings) {
      const spd = Math.hypot(vx, vy);
      const dirX = vx / spd;
      const dirY = vy / spd;
      const perpX = -dirY;
      const perpY = dirX;
      for (const radius of [2, 4, 6, 8, 12, 20] as const) {
        for (const inRedline of [false, true] as const) {
          for (const isCrit of [false, true] as const) {
            for (const tier of [0, 1, 2, 3] as const) {
              const spy = new StrictWebGLSpy();
              drawDeliveryProjectile(
                spy,
                makeSlug({ vx, vy, radius, inRedline, isCrit, piercedCount: tier }),
                true,
                1.0,
                250,
              );

              // Pass 1: [0]=wakeBk, [1]=noseBk, [2..3]=spineBk, [4..5]=dartCasingBk
              const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
              const fg = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
              expect(pass1.length).toBe(6);
              expect(fg.length).toBe(8);

              const wakeBk = pass1[0]!;
              const noseBk = pass1[1]!;
              const fgWake = fg[0]!;
              const fgNose = fg[5]!;
              const fgSpine = fg.slice(6, 8);

              // Exact +1.2px (>= 1.19px) edge-normal backing clearance for BOTH molten wake AND sharp dart nosecone
              const wakeClearance = minTriangleNormalClearance(wakeBk, fgWake);
              const noseClearance = minTriangleNormalClearance(noseBk, fgNose);
              expect(
                wakeClearance,
                `${hLabel} r=${radius} red=${inRedline} crit=${isCrit} tier=${tier} wakeBk clearance (${wakeClearance.toFixed(4)}px) >= 1.19px`,
              ).toBeGreaterThanOrEqual(1.19);
              expect(
                noseClearance,
                `${hLabel} r=${radius} red=${inRedline} crit=${isCrit} tier=${tier} noseBk clearance (${noseClearance.toFixed(4)}px) >= 1.19px`,
              ).toBeGreaterThanOrEqual(1.19);

              // For all escalated tiers (pierceTier=1..3, cold & redline) AND redline tier 0, spineW <= 3.6 & spineTipDist = 0.62*bodyLen:
              // BOTH forward corners of the tungsten spine MUST stay strictly inside the tapered nosecone (0 poke-out)
              // AND maintain >= 1.22px (>= 1.0px) inward normal clearance to noseBk for BOTH vertical AND oblique headings!
              if (tier >= 1 || inRedline) {
                const spineVerts: Array<readonly [number, number]> = [];
                for (const st of fgSpine) {
                  spineVerts.push([st.x0, st.y0], [st.x1, st.y1], [st.x2, st.y2]);
                }
                let maxAx = -Infinity;
                let minLat = Infinity;
                let maxLat = -Infinity;
                for (const [sx, sy] of spineVerts) {
                  const ax = (sx - PX) * dirX + (sy - PY) * dirY;
                  const lat = (sx - PX) * perpX + (sy - PY) * perpY;
                  if (ax > maxAx) maxAx = ax;
                  if (lat < minLat) minLat = lat;
                  if (lat > maxLat) maxLat = lat;
                }
                const flx = PX + dirX * maxAx + perpX * minLat;
                const fly = PY + dirY * maxAx + perpY * minLat;
                const frx = PX + dirX * maxAx + perpX * maxLat;
                const fry = PY + dirY * maxAx + perpY * maxLat;
                for (const [cornerLabel, cx, cy] of [
                  ['front-left', flx, fly],
                  ['front-right', frx, fry],
                ] as const) {
                  const noseMargin = minInwardEdgeDistance(cx, cy, fgNose);
                  expect(
                    noseMargin,
                    `${hLabel} r=${radius} red=${inRedline} crit=${isCrit} tier=${tier} ${cornerLabel} inside nosecone (${noseMargin.toFixed(4)}px >= 0)`,
                  ).toBeGreaterThanOrEqual(-1e-4);

                  const bkMargin = minInwardEdgeDistance(cx, cy, noseBk);
                  expect(
                    bkMargin,
                    `${hLabel} r=${radius} red=${inRedline} crit=${isCrit} tier=${tier} ${cornerLabel} noseBk inward clearance (${bkMargin.toFixed(4)}px) >= 1.22px`,
                  ).toBeGreaterThanOrEqual(1.22);
                }
              }
            }
          }
        }
      }
    }
  });

  it('4. maintains smooth muzzleTailClampDist C0 continuity (0.00px snap across 0.1px sweep), zero rear overhang, 1e155/1e308 short-circuit, and huge-radius safety for pierceTier=1..3', () => {
    for (const tier of [1, 2, 3] as const) {
      for (const inRedline of [false, true] as const) {
        const baseProj = makeSlug({ inRedline, isCrit: true, radius: 6, piercedCount: tier });
        const fullWakeLen = (inRedline ? 56 : 46) + 10 + tier * 6;
        const bodyRear = Math.max(16, 6 * 2.4) * 0.55;
        const casingBack = bodyRear + 1.2;

        const baseSpy = new StrictWebGLSpy();
        drawDeliveryProjectile(baseSpy, baseProj, true, 0.5, 250);
        const baseBk = baseSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
        const unclampedMaxLat = maxLateralOfTris(baseBk, PX, PY, 0, -1);

        // Non-finite and large clamps (incl. 1e155 & 1e308) short-circuit bit-identically to undefined
        for (const equiv of [
          undefined,
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          fullWakeLen + 25,
          1e155,
          1e308,
        ] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(spy, { ...baseProj, muzzleTailClampDist: equiv }, true, 0.5, 250);
          expect(spy.triangles, `tier=${tier} red=${inRedline} clamp=${String(equiv)} matches unclamped`).toEqual(
            baseSpy.triangles,
          );
        }

        // Fine 0.1px sweep across the handoff region on r=6 & r=20 proves 0.00px C0 discontinuity
        for (const radius of [6, 20] as const) {
          const rProj = { ...baseProj, radius };
          const rBaseSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(rBaseSpy, rProj, true, 0.5, 250);
          const rUnclampedLat = maxLateralOfTris(
            rBaseSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX),
            PX,
            PY,
            0,
            -1,
          );

          let prevLat = Number.NaN;
          let prevWakeRear = Number.NaN;
          const startClamp10 = Math.max(40, Math.floor((fullWakeLen - 8) * 10));
          const endClamp10 = Math.ceil((fullWakeLen + 22) * 10);
          for (let c10 = startClamp10; c10 <= endClamp10; c10 += 1) {
            const clampDist = c10 * 0.1;
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, { ...rProj, muzzleTailClampDist: clampDist }, true, 0.5, 250);
            const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
            const pass2 = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
            expect(pass1.length).toBe(6);
            expect(pass2.length).toBe(8);

            const maxLat = maxLateralOfTris(pass1, PX, PY, 0, -1);
            const wakeRear = -minAxialOfTris([pass2[0]!], PX, PY, 0, -1);
            expect(maxLat).toBeLessThanOrEqual(rUnclampedLat + 0.5);
            if (Number.isFinite(prevLat)) {
              expect(
                Math.abs(maxLat - prevLat),
                `tier=${tier} red=${inRedline} r=${radius} clamp=${clampDist.toFixed(1)} width C0 delta <= 0.25px`,
              ).toBeLessThanOrEqual(0.25);
              expect(
                wakeRear - prevWakeRear,
                `tier=${tier} red=${inRedline} r=${radius} clamp=${clampDist.toFixed(1)} length monotonic`,
              ).toBeGreaterThanOrEqual(-1e-5);
              expect(
                wakeRear - prevWakeRear,
                `tier=${tier} red=${inRedline} r=${radius} clamp=${clampDist.toFixed(1)} length C0 delta <= 0.25px`,
              ).toBeLessThanOrEqual(0.25);
            }
            prevLat = maxLat;
            prevWakeRear = wakeRear;
          }
          expect(prevWakeRear).toBeCloseTo(fullWakeLen, 4);
        }

        // Coarse full-range clamp sweep (incl. -5, 0, 4..108) proves exact 0.00px Pass-1 & Pass-2 rear overhang & <= unclampedMaxLat + 0.5
        for (const clampDist of [-5, 0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 68, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(spy, { ...baseProj, muzzleTailClampDist: clampDist }, true, 0.5, 250);
          const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const pass2 = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const allowedRear = Math.max(casingBack, clampDist);
          expect(minAxialOfTris(pass1, PX, PY, 0, -1)).toBeGreaterThanOrEqual(-allowedRear - 1e-4);
          expect(minAxialOfTris(pass2, PX, PY, 0, -1)).toBeGreaterThanOrEqual(-allowedRear - 1e-4);
          expect(maxLateralOfTris(pass1, PX, PY, 0, -1)).toBeLessThanOrEqual(unclampedMaxLat + 0.5);
        }

        // Extreme valid radii (0, 1092, 2048) keep all 14 triangles finite; out-of-range/invalid radii fail closed with 0 triangles
        for (const edgeR of [0, 1092, 2048] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(
            spy,
            { ...baseProj, radius: edgeR, muzzleTailClampDist: 4 },
            true,
            0.5,
            250,
          );
          expect(spy.triangles.length).toBe(14);
          for (const t of spy.triangles) {
            expect(
              Number.isFinite(t.x0) &&
                Number.isFinite(t.y0) &&
                Number.isFinite(t.x1) &&
                Number.isFinite(t.y1) &&
                Number.isFinite(t.x2) &&
                Number.isFinite(t.y2),
            ).toBe(true);
          }
        }
        for (const badR of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1e308] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(
            spy,
            { ...baseProj, radius: badR, muzzleTailClampDist: 4 },
            true,
            0.5,
            250,
          );
          expect(spy.triangles.length, `tier=${tier} red=${inRedline} badR=${String(badR)} fails closed`).toBe(0);
        }
      }
    }
  });

  it('5. enforces strict 2-Pass layering (both === backing + foreground, 0x0d1015 < wake < 0xb6c0ce < 0x11151d < core), alpha <= 0.98 < 0.99, and audit-r22 opaque-underlay CR >= 3.0 across pierceTier=0..3', () => {
    const structuralSkip = new Set([0x11151d, 0x181c24, 0x5d6775, 0x7e8896, 0x9aa4b2, 0xd9cbb5]);

    for (const tier of [0, 1, 2, 3] as const) {
      for (const inRedline of [false, true] as const) {
        for (const [fLabel, flashVisible, flashIntensity] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          const proj = makeSlug({ piercedCount: tier, inRedline, isCrit: true });
          const gBoth = new StrictWebGLSpy();
          const gBack = new StrictWebGLSpy();
          const gFg = new StrictWebGLSpy();

          drawDeliveryProjectile(gBoth, proj, flashVisible, flashIntensity, 250, CLIP_BOUNDS, undefined, false, 'both');
          drawDeliveryProjectile(gBack, proj, flashVisible, flashIntensity, 250, CLIP_BOUNDS, undefined, false, 'backing');
          drawDeliveryProjectile(gFg, proj, flashVisible, flashIntensity, 250, CLIP_BOUNDS, undefined, false, 'foreground');

          expect(gBack.triangles.length).toBe(6);
          expect(gFg.triangles.length).toBe(8);
          expect(gBack.triangles.every((t) => t.color === DARK_BACKING_HEX)).toBe(true);
          expect(gFg.triangles.some((t) => t.color === DARK_BACKING_HEX)).toBe(false);

          // Exact 2-Pass order & coordinate parity
          const merged = [
            ...gBack.triangles.map((t) => ({ ...t, order: 0 })),
            ...gFg.triangles.map((t) => ({ ...t, order: 0 })),
          ];
          const bothNorm = gBoth.triangles.map((t) => ({ ...t, order: 0 }));
          expect(merged, `tier=${tier} red=${inRedline} ${fLabel} both === backing + foreground`).toEqual(bothNorm);

          // Strict Pass-1 -> wake -> dart alloy (0xb6c0ce) -> dark channel (0x11151d) -> nosecone/spine ordering
          const allDarkOuter = gBoth.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const fg = gBoth.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const wake = fg[0]!;
          const alloy = fg.filter((t) => t.color === DART_ALLOY_HEX);
          const channel = fg.filter((t) => t.color === CHASSIS_DARK_HEX);
          const core = fg.slice(5);

          expect(alloy.length).toBe(2);
          expect(channel.length).toBe(2);
          expect(core.length).toBe(3);
          expect(Math.max(...allDarkOuter.map((t) => t.order))).toBeLessThan(wake.order);
          expect(wake.order).toBeLessThan(Math.min(...alloy.map((t) => t.order)));
          expect(Math.max(...alloy.map((t) => t.order))).toBeLessThan(Math.min(...channel.map((t) => t.order)));
          expect(Math.max(...channel.map((t) => t.order))).toBeLessThan(Math.min(...core.map((t) => t.order)));
          expect(wake.alpha).toBeLessThanOrEqual(0.98);
          expect(wake.alpha).toBeLessThan(0.99);

          // Exact audit-r22 opaque-underlay CR >= 3.0 check (NOT skipping 0xb6c0ce dart alloy)
          let checkedUnderlay = 0;
          for (let i = 0; i < gBoth.triangles.length; i += 1) {
            const tri = gBoth.triangles[i]!;
            if (tri.color === DARK_BACKING_HEX || structuralSkip.has(tri.color)) continue;
            if (tri.alpha >= 0.99 && relLumFloat(...unpackRgb(tri.color)) < 0.25) continue;
            const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
            const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
            let underlyingBg: number | null = null;
            for (let j = i - 1; j >= 0; j -= 1) {
              const bg = gBoth.triangles[j]!;
              if (bg.alpha >= 0.99 && pointInTri(cx, cy, bg)) {
                underlyingBg = bg.color;
                break;
              }
            }
            if (underlyingBg !== null) {
              checkedUnderlay += 1;
              const m = compositeMetrics(tri.color, tri.alpha, underlyingBg);
              expect(
                m.crFloat,
                `tier=${tier} red=${inRedline} ${fLabel} tri#${i} over 0x${underlyingBg.toString(16)} CR >= 3.0`,
              ).toBeGreaterThanOrEqual(3.0);
            }
          }
          expect(checkedUnderlay, `tier=${tier} red=${inRedline} ${fLabel} checkedUnderlay > 0`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('6. enforces 101-step Flash monotonicity (0 float & 0 8-bit inversions) and WCAG 1.4.11 >= 3.05:1 across all 5 surfaces AND 1x/2x Bulwark aura at BOTH peak (185.19ms) and trough (555.56ms) over #333845 & #464b56 for pierceTier=1..3', () => {
    const surfaces = [0x0d1015, 0x181c23, 0x25282f, 0x333845, 0x464b56] as const;
    const auraScratch = createBulwarkAuraToneScratch();

    for (const tier of [1, 2, 3] as const) {
      for (const inRedline of [false, true] as const) {
        const proj = makeSlug({ piercedCount: tier, inRedline });

        // 6a. All 5 bare dark/midgame surfaces across 101 Flash steps
        for (const bg of surfaces) {
          let prevF = -1;
          let prev8 = -1;
          for (let step = 0; step <= 100; step += 1) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(
              spy,
              proj,
              step > 0,
              step / 100,
              125,
              undefined,
              undefined,
              true,
              'foreground',
            );
            const wake = spy.triangles[0]!;
            expect(wake.alpha).toBeLessThanOrEqual(0.98);
            const m = compositeMetrics(wake.color, wake.alpha, bg);
            expect(
              m.crFloat,
              `tier=${tier} red=${inRedline} @${step}% over 0x${bg.toString(16)} float CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              m.cr8,
              `tier=${tier} red=${inRedline} @${step}% over 0x${bg.toString(16)} 8-bit CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            if (prevF >= 0) {
              expect(
                m.lumFloat,
                `tier=${tier} red=${inRedline} @${step}% over 0x${bg.toString(16)} float monotonic`,
              ).toBeGreaterThanOrEqual(prevF - 1e-12);
              expect(
                m.lum8,
                `tier=${tier} red=${inRedline} @${step}% over 0x${bg.toString(16)} 8-bit monotonic`,
              ).toBeGreaterThanOrEqual(prev8 - 1e-12);
            }
            prevF = m.lumFloat;
            prev8 = m.lum8;
          }
        }

        // 6b. 1x & 2x Bulwark aura at exact peak (185.19ms) and trough (555.56ms) over #333845 and #464b56
        for (const baseSurf of [0x333845, 0x464b56] as const) {
          for (const timeMs of [185.19, 555.56] as const) {
            let prev1xF = -1;
            let prev1x8 = -1;
            let prev2xF = -1;
            let prev2x8 = -1;
            for (let step = 0; step <= 100; step += 1) {
              const flashOn = step > 0;
              const flashVal = step / 100;
              fillBulwarkAuraVisualTone(auraScratch, flashOn, flashVal, timeMs);
              const over1x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, baseSurf);
              const over2x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, over1x);

              const spy = new StrictWebGLSpy();
              drawDeliveryProjectile(
                spy,
                proj,
                flashOn,
                flashVal,
                timeMs,
                undefined,
                undefined,
                true,
                'foreground',
              );
              const wake = spy.triangles[0]!;
              const m1x = compositeMetrics(wake.color, wake.alpha, over1x);
              const m2x = compositeMetrics(wake.color, wake.alpha, over2x);

              expect(
                m1x.crFloat,
                `tier=${tier} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+1x float CR >= 3.05`,
              ).toBeGreaterThanOrEqual(3.05);
              expect(
                m1x.cr8,
                `tier=${tier} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+1x 8-bit CR >= 3.05`,
              ).toBeGreaterThanOrEqual(3.05);
              expect(
                m2x.crFloat,
                `tier=${tier} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+2x float CR >= 3.05`,
              ).toBeGreaterThanOrEqual(3.05);
              expect(
                m2x.cr8,
                `tier=${tier} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+2x 8-bit CR >= 3.05`,
              ).toBeGreaterThanOrEqual(3.05);

              if (prev1xF >= 0) {
                expect(m1x.lumFloat).toBeGreaterThanOrEqual(prev1xF - 1e-12);
                expect(m1x.lum8).toBeGreaterThanOrEqual(prev1x8 - 1e-12);
                expect(m2x.lumFloat).toBeGreaterThanOrEqual(prev2xF - 1e-12);
                expect(m2x.lum8).toBeGreaterThanOrEqual(prev2x8 - 1e-12);
              }
              prev1xF = m1x.lumFloat;
              prev1x8 = m1x.lum8;
              prev2xF = m2x.lumFloat;
              prev2x8 = m2x.lum8;
            }
          }
        }
      }
    }
  });

  it('7. maintains WebGL fast-batch parity, Canvas2D fallback parity, clipBounds clipping parity, and Flash fail-closed hardening across pierceTier=1..3', () => {
    for (const tier of [1, 2, 3] as const) {
      for (const inRedline of [false, true] as const) {
        const sample = makeSlug({
          vx: -360,
          vy: -825,
          radius: 6,
          inRedline,
          isCrit: true,
          piercedCount: tier,
        });

        // 7a. WebGL fast-batch exact vertex-buffer parity (0 legacy cmds, 0 fallback fillTriangle)
        const fast = createFastBatchHarness(false);
        const ref = createFastBatchHarness(true);
        drawDeliveryProjectile(fast.gfx, sample, true, 0.75, 250);
        drawDeliveryProjectile(ref.gfx, sample, true, 0.75, 250);
        const stats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
        const fastOut = fast.render();
        const refOut = ref.render();
        expect(stats.triCount, `tier=${tier} red=${inRedline} fast-batch triCount=14`).toBe(14);
        expect(stats.legacyCmdCount).toBe(0);
        expect(fast.counters.fallbackFillTriangle).toBe(0);
        expect(ref.counters.fallbackFillTriangle).toBe(14);
        expect(fastOut.vertexCount).toBe(42);
        expect(fastOut.vertexCount).toBe(refOut.vertexCount);
        expect(Array.from(fastOut.f32)).toEqual(Array.from(refOut.f32));
        expect(Array.from(fastOut.u32)).toEqual(Array.from(refOut.u32));

        // 7b. Canvas2D fallback parity (0 strokePath, exact wake color/alpha match, finite polygon vertices)
        const webglRef = new StrictWebGLSpy();
        const c2d = new StrictCanvas2DSpy();
        drawDeliveryProjectile(webglRef, sample, true, 0.75, 250);
        drawDeliveryProjectile(c2d as unknown as GraphicsLike, sample, true, 0.75, 250);
        expect(c2d.strokePathCalls).toBe(0);
        expect(c2d.polys.length).toBe(14);
        const webglWake = webglRef.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
        const c2dWake = c2d.polys.filter((p) => p.color !== DARK_BACKING_HEX)[0]!;
        expect(c2dWake.color).toBe(webglWake.color);
        expect(c2dWake.alpha).toBeCloseTo(webglWake.alpha, 6);
        for (const poly of c2d.polys) {
          expect(poly.points.length).toBeGreaterThanOrEqual(3);
          for (const [vx, vy] of poly.points) {
            expect(Number.isFinite(vx) && Number.isFinite(vy)).toBe(true);
          }
        }

        // 7c. Tight clipBounds parity on BOTH WebGL and Canvas2D (every vertex strictly inside TIGHT_CLIP)
        const glClip = new StrictWebGLSpy();
        const c2dClip = new StrictCanvas2DSpy();
        drawDeliveryProjectile(glClip, sample, true, 1, 250, TIGHT_CLIP);
        drawDeliveryProjectile(c2dClip as unknown as GraphicsLike, sample, true, 1, 250, TIGHT_CLIP);
        expect(glClip.strokePathCalls).toBe(0);
        expect(c2dClip.strokePathCalls).toBe(0);
        expect(glClip.triangles.length).toBeGreaterThan(0);
        expect(c2dClip.polys.length).toBeGreaterThan(0);
        for (const t of glClip.triangles) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(TIGHT_CLIP.minX - 1e-4);
            expect(x).toBeLessThanOrEqual(TIGHT_CLIP.maxX + 1e-4);
          }
          for (const y of [t.y0, t.y1, t.y2]) {
            expect(y).toBeGreaterThanOrEqual(TIGHT_CLIP.minY - 1e-4);
            expect(y).toBeLessThanOrEqual(TIGHT_CLIP.maxY + 1e-4);
          }
        }
        for (const poly of c2dClip.polys) {
          for (const [vx, vy] of poly.points) {
            expect(vx).toBeGreaterThanOrEqual(TIGHT_CLIP.minX - 1e-4);
            expect(vx).toBeLessThanOrEqual(TIGHT_CLIP.maxX + 1e-4);
            expect(vy).toBeGreaterThanOrEqual(TIGHT_CLIP.minY - 1e-4);
            expect(vy).toBeLessThanOrEqual(TIGHT_CLIP.maxY + 1e-4);
          }
        }

        // Inverted / non-finite clipBounds fail closed cleanly with 0 triangles
        for (const badClip of [
          { minX: 300, maxX: 200, minY: 40, maxY: 900 },
          { minX: Number.NaN, maxX: 490, minY: 40, maxY: 900 },
        ] as const) {
          const badSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(badSpy, sample, true, 1, 250, badClip);
          expect(badSpy.triangles.length).toBe(0);
        }

        // 7d. Flash fail-closed hardening + reducedMotion timestamp invariance
        const offSpy = new StrictWebGLSpy();
        const onSpy = new StrictWebGLSpy();
        drawDeliveryProjectile(offSpy, sample, false, 0, 250);
        drawDeliveryProjectile(onSpy, sample, true, 1, 250);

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
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(spy, sample, fv, fi, 250);
          expect(spy.triangles, `tier=${tier} red=${inRedline} fail-closed (${fv}, ${fi}) === Flash-OFF`).toEqual(
            offSpy.triangles,
          );
        }
        for (const hi of [1.5, 100] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(spy, sample, true, hi, 250);
          expect(spy.triangles, `tier=${tier} red=${inRedline} clamp-high (${hi}) === Flash-ON`).toEqual(
            onSpy.triangles,
          );
        }

        const rmA = new StrictWebGLSpy();
        const rmB = new StrictWebGLSpy();
        drawDeliveryProjectile(rmA, sample, true, 1, 0, CLIP_BOUNDS, undefined, true);
        drawDeliveryProjectile(rmB, sample, true, 1, 98765, CLIP_BOUNDS, undefined, true);
        expect(rmB.triangles).toEqual(rmA.triangles);
      }
    }
  });

  it('8. [Audit R43 #1/#2 P1] AshtideScene.fillDeliveryProjScratch & renderWorld(1) keep 0px barrel back-bite and 0px C0 wake snap across fwd=34..180 (on-axis & +-12.88deg) and forward piercedCount=0..3 to fxGfx', () => {
    const makeLabel = () => ({
      visible: false,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      setVisible(v: boolean) {
        this.visible = v;
        return this;
      },
      setPosition(x: number, y: number) {
        this.x = x;
        this.y = y;
        return this;
      },
      setText() {
        return this;
      },
      setColor() {
        return this;
      },
      setAlpha() {
        return this;
      },
    });
    const scene = new AshtideScene() as unknown as {
      sim: SimState;
      fxGfx: StrictWebGLSpy;
      worldGfx: StrictWebGLSpy;
      hudGfx: StrictWebGLSpy;
      overlayGfx: StrictWebGLSpy;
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
      fillDeliveryProjScratch: (
        p: Projectile,
        px: number,
        py: number,
        isRedline: boolean,
      ) => DeliveryProjectileSnapshot;
      renderWorld: (alpha: number) => void;
    };

    const sim = createSimState(5231, { turretSpec: DEFAULT_TURRET_SPEC });
    sim.phase = 'combat';
    sim.turret.x = 270;
    sim.turret.y = 860;
    sim.turret.aimAngle = -Math.PI / 2;
    sim.ashers.length = 0;
    scene.sim = sim;
    scene.worldGfx = new StrictWebGLSpy();
    scene.fxGfx = new StrictWebGLSpy();
    scene.hudGfx = new StrictWebGLSpy();
    scene.overlayGfx = new StrictWebGLSpy();
    scene.damageNumberPool = new DamageNumberPool();
    scene.damageNumberRenderer = { render: () => {} };
    scene.overheatReticleLabel = makeLabel();
    scene.sweepCalloutLabel = makeLabel();
    scene.onboardingHintLabel = makeLabel();

    const tx = sim.turret.x;
    const ty = sim.turret.y;
    const makeLiveSlug = (overrides: Partial<Projectile> = {}): Projectile => ({
      id: 9001,
      weaponId: 'ridgebreaker',
      x: tx,
      y: ty - 136,
      prevX: tx,
      prevY: ty - 114,
      vx: 0,
      vy: -1350,
      damage: 40,
      baseDamage: 40,
      radius: 6,
      pierceLeft: 6,
      piercedCount: 3,
      bouncesLeft: 0,
      bouncedCount: 0,
      lifeTicks: 60,
      traveledDist: 136,
      maxRange: 980,
      hitIds: [],
      isCrit: true,
      inRedline: true,
      delivery: 'pierce_slug',
      ...overrides,
    });

    // 8A. Exact Audit R43 #1 repro: fwd=135.99 -> 136.01 MUST have 0px barrel back-bite (< 50.0) and <= 0.1px C0 delta
    for (const radius of [5, 6, 8, 12] as const) {
      for (const tier of [0, 1, 2, 3] as const) {
        for (const inRedline of [false, true] as const) {
          for (const isCrit of [false, true] as const) {
            for (const spreadDeg of [0, 12.88, -12.88] as const) {
              const rad = -Math.PI / 2 + (spreadDeg * Math.PI) / 180;
              const dx = Math.cos(rad);
              const dy = Math.sin(rad);
              const ax = 0;
              const ay = -1;
              let prevWakeLen = -1;
              let prevFwd = -1000;
              const probeFwds = [37, 60, 100, 135.99, 136.01, 141.99, 142.01, 147.99, 148.01, 153.99, 154.01, 160, 180];
              for (const fwd of probeFwds) {
                const px = tx + dx * fwd;
                const py = ty + dy * fwd;
                const proj = makeLiveSlug({
                  x: px,
                  y: py,
                  vx: dx * 1350,
                  vy: dy * 1350,
                  radius,
                  piercedCount: tier,
                  inRedline,
                  isCrit,
                  traveledDist: fwd,
                });
                const snap = scene.fillDeliveryProjScratch(proj, px, py, inRedline);
                const spy = new StrictWebGLSpy();
                drawDeliveryProjectile(spy, snap, true, 1.0, 250);
                const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
                // Every Pass-1 vertex MUST stay strictly ahead of the r=49.500px flared muzzle brake (and >= 50.0 - 1e-3 on-axis)
                let worstTurretFwd = Infinity;
                for (const t of pass1) {
                  for (const [vxPt, vyPt] of [
                    [t.x0, t.y0],
                    [t.x1, t.y1],
                    [t.x2, t.y2],
                  ] as const) {
                    const tf = (vxPt - tx) * ax + (vyPt - ty) * ay;
                    if (tf < worstTurretFwd) worstTurretFwd = tf;
                  }
                }
                const minAllowed = spreadDeg === 0 ? 50.0 - 1e-3 : 49.5 - 1e-3;
                expect(
                  worstTurretFwd,
                  `r=${radius} tier=${tier} red=${inRedline} crit=${isCrit} deg=${spreadDeg} fwd=${fwd}: zero barrel back-bite (${worstTurretFwd.toFixed(3)} >= ${minAllowed.toFixed(3)})`,
                ).toBeGreaterThanOrEqual(minAllowed);

                const fgWake = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
                const wakeLen = -minAxialOfTris([fgWake], snap.x, snap.y, dx, dy);
                if (prevWakeLen >= 0 && Math.abs(fwd - prevFwd) < 0.05) {
                  // Across every 0.02px boundary straddle (135.99->136.01, 141.99->142.01, 147.99->148.01, 153.99->154.01),
                  // wakeLen MUST be C0 continuous (<= 0.1px delta, zero +10.16px/+12.36px pop)
                  expect(
                    Math.abs(wakeLen - prevWakeLen),
                    `r=${radius} tier=${tier} red=${inRedline} crit=${isCrit} deg=${spreadDeg} straddle fwd=${prevFwd}->${fwd}: C0 wakeLen delta <= 0.1px`,
                  ).toBeLessThanOrEqual(0.1);
                }
                prevWakeLen = wakeLen;
                prevFwd = fwd;
              }
            }
          }
        }
      }
    }

    // Preserve m5-9a:727 baseline parity: tier-0 slug at fwd=140 keeps muzzleTailClampDist === undefined
    const tier0Far = makeLiveSlug({ y: ty - 140, piercedCount: 0, traveledDist: 140 });
    expect(scene.fillDeliveryProjScratch(tier0Far, tx, ty - 140, true).muzzleTailClampDist).toBeUndefined();

    // 8B. Live AshtideScene.renderWorld(1) end-to-end wiring: forwards p.piercedCount=0..3 to fxGfx with exact escalated wake colors & lengths
    const expectedOffWakeHex = [0xf5a646, 0xf7b14c, 0xf9bc52, 0xfbc758] as const;
    const renderedWakeLens: number[] = [];
    for (let tier = 0; tier <= 3; tier += 1) {
      scene.accessibility = {
        flashEnabled: false,
        flashIntensity: 0,
        shakeEnabled: false,
        shakeIntensity: 0,
        reducedMotion: false,
      };
      scene.worldGfx = new StrictWebGLSpy();
      scene.fxGfx = new StrictWebGLSpy();
      const midSlug = makeLiveSlug({
        id: 9100 + tier,
        x: tx,
        y: 420,
        prevX: tx,
        prevY: 440,
        piercedCount: tier,
        inRedline: false,
        isCrit: false,
        traveledDist: 440,
      });
      sim.projectiles = [midSlug];
      scene.renderWorld(1);
      expect(scene.fxGfx.strokePathCalls, `renderWorld tier=${tier}: 0 strokePath`).toBe(0);
      const wakeTri = scene.fxGfx.triangles.find((t) => t.color === expectedOffWakeHex[tier]!);
      expect(
        wakeTri,
        `renderWorld(1) tier=${tier}: paints exact Flash-OFF escalated wake 0x${expectedOffWakeHex[tier]!.toString(16)}`,
      ).toBeDefined();
      renderedWakeLens.push(-minAxialOfTris([wakeTri!], tx, 420, 0, -1));
    }
    expect(renderedWakeLens[0]!).toBeCloseTo(46, 4);
    expect(renderedWakeLens[1]!).toBeCloseTo(52, 4);
    expect(renderedWakeLens[2]!).toBeCloseTo(58, 4);
    expect(renderedWakeLens[3]!).toBeCloseTo(64, 4);

    // 8C. [Audit R44 M5-23-R44-2 P2] rawLatHalf algebraic redline parity: isRedlineShot ? 1.5 : 1.35 widens plane-clearance margin on oblique shots
    const obliqueRad = -Math.PI / 2 + (12.88 * Math.PI) / 180;
    const obliqueDx = Math.cos(obliqueRad);
    const obliqueDy = Math.sin(obliqueRad);
    const obliquePx = tx + obliqueDx * 37;
    const obliquePy = ty + obliqueDy * 37;
    const coldOblique = scene.fillDeliveryProjScratch(
      makeLiveSlug({
        x: obliquePx,
        y: obliquePy,
        vx: obliqueDx * 1350,
        vy: obliqueDy * 1350,
        radius: 12,
        piercedCount: 3,
        inRedline: false,
        isCrit: false,
        traveledDist: 37,
      }),
      obliquePx,
      obliquePy,
      false,
    );
    const coldObliqueY = coldOblique.y;
    const redOblique = scene.fillDeliveryProjScratch(
      makeLiveSlug({
        x: obliquePx,
        y: obliquePy,
        vx: obliqueDx * 1350,
        vy: obliqueDy * 1350,
        radius: 12,
        piercedCount: 3,
        inRedline: true,
        isCrit: false,
        traveledDist: 37,
      }),
      obliquePx,
      obliquePy,
      true,
    );
    expect(
      coldObliqueY - redOblique.y,
      'oblique +12.88deg r=12 tier=3 redline slug projects strictly further forward via isRedlineShot?1.5:1.35 rawLatHalf parity',
    ).toBeGreaterThan(0.15);

    // 8D. [Audit R44 M5-23-R44-1 P2] Real stepSim ridgebreaker 4-asher column penetration E2E onto fxGfx
    const makeColumnAsher = (id: number, y: number): Asher =>
      ({
        id,
        kind: 'ash-runner',
        archetype: 'fast',
        x: tx,
        y,
        vx: 0,
        vy: 0,
        radius: 16,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        speed: 0,
        contactDamage: 1,
        threatWeight: 1,
        isBoss: false,
        hitFlashMs: 0,
        burnTicks: 0,
        burnDps: 0,
        slowTicks: 0,
        slowFactor: 1,
      }) as unknown as Asher;

    const simLive = createSimState(5234, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.ridgebreaker) });
    simLive.phase = 'combat';
    simLive.turret.x = tx;
    simLive.turret.y = ty;
    simLive.turret.aimAngle = -Math.PI / 2;
    simLive.turret.heat = 0;
    simLive.turret.inRedlineZone = false;
    simLive.turret.overheated = false;
    simLive.turret.fireCooldown = 0;
    simLive.ashers.length = 0;
    // 4 stationary ashers along the turret axis (spacing 100px, first at y=620 so tier=0 is already unclamped at y=680)
    for (const [idx, ay] of [620, 520, 420, 320].entries()) {
      simLive.ashers.push(makeColumnAsher(9200 + idx, ay));
    }
    scene.sim = simLive;
    scene.accessibility = {
      flashEnabled: false,
      flashIntensity: 0,
      shakeEnabled: false,
      shakeIntensity: 0,
      reducedMotion: false,
    };

    const observedTiers = new Map<number, { hex: number; wakeLen: number; expectedLen: number }>();
    for (let step = 0; step < 35; step += 1) {
      stepSim(simLive, { aimX: tx, aimY: 100, holdFire: step === 0 });
      const liveSlug = simLive.projectiles.find((p) => p.delivery === 'pierce_slug');
      if (!liveSlug) continue;
      const tier = Math.min(3, Math.trunc(liveSlug.piercedCount));
      // Wait until slug is cleanly past muzzle clamp (fwd >= 180) before sampling tier=0..3
      if (ty - liveSlug.y < 180 || observedTiers.has(tier)) continue;

      scene.worldGfx = new StrictWebGLSpy();
      scene.fxGfx = new StrictWebGLSpy();
      scene.renderWorld(1);
      expect(scene.fxGfx.strokePathCalls, `real stepSim ridgebreaker tier=${tier}: 0 strokePath`).toBe(0);
      expect(
        scene.fxGfx.triangles.every(
          (t) =>
            Number.isFinite(t.x0) &&
            Number.isFinite(t.y0) &&
            Number.isFinite(t.x1) &&
            Number.isFinite(t.y1) &&
            Number.isFinite(t.x2) &&
            Number.isFinite(t.y2),
        ),
        `real stepSim ridgebreaker tier=${tier}: all vertices finite`,
      ).toBe(true);
      const expectedHex = expectedOffWakeHex[tier]!;
      const wakeTri = scene.fxGfx.triangles.find((t) => t.color === expectedHex);
      expect(
        wakeTri,
        `real stepSim ridgebreaker tier=${tier} (live piercedCount=${liveSlug.piercedCount}): paints 0x${expectedHex.toString(16)}`,
      ).toBeDefined();
      const expectedLen = (liveSlug.inRedline ? 56 : 46) + (liveSlug.isCrit ? 10 : 0) + tier * 6;
      const measuredLen = -minAxialOfTris([wakeTri!], liveSlug.x, liveSlug.y, 0, -1);
      observedTiers.set(tier, { hex: expectedHex, wakeLen: measuredLen, expectedLen });
      if (observedTiers.size === 4) break;
    }

    expect(Array.from(observedTiers.keys()).sort((a, b) => a - b), 'real stepSim observed all 4 pierce tiers 0,1,2,3').toEqual([
      0, 1, 2, 3,
    ]);
    for (let tier = 0; tier <= 3; tier += 1) {
      const sample = observedTiers.get(tier)!;
      expect(sample.wakeLen, `real stepSim ridgebreaker tier=${tier} exact escalated wakeLen`).toBeCloseTo(
        sample.expectedLen,
        3,
      );
    }
    expect(observedTiers.get(1)!.wakeLen - observedTiers.get(0)!.wakeLen).toBeCloseTo(6, 3);
    expect(observedTiers.get(2)!.wakeLen - observedTiers.get(1)!.wakeLen).toBeCloseTo(6, 3);
    expect(observedTiers.get(3)!.wakeLen - observedTiers.get(2)!.wakeLen).toBeCloseTo(6, 3);
  });
});
