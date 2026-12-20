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
import { ALL_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  applyUpgradeCard,
  computeProjectileRangeFalloffMultAtDist,
  createSimState,
  stepSim,
  turretDefToSimSpec,
} from '../src/sim/index.ts';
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

function hsvSaturation(hex: number): number {
  const [r, g, b] = unpackRgb(hex);
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mx === 0 ? 0 : (mx - mn) / mx;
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

function maxAxialOfTris(
  tris: readonly RecordedTri[],
  px: number,
  py: number,
  dirX: number,
  dirY: number,
): number {
  let maxAx = -Infinity;
  for (const t of tris) {
    for (const [x, y] of [
      [t.x0, t.y0],
      [t.x1, t.y1],
      [t.x2, t.y2],
    ] as const) {
      const ax = (x - px) * dirX + (y - py) * dirY;
      if (ax > maxAx) maxAx = ax;
    }
  }
  return maxAx;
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
const SCATTER_GLOW_STEADY_HEX = 0xf2ab44;
const SCATTER_GLOW_FAR_STEADY_HEX = 0xe0a674;
const SCATTER_CORE_STEADY_HEX = 0x2e8fc6;
const SCATTER_CORE_FLASH_HEX = 0x3497d0;
const SCATTER_FAN_REAR_PX = 16;
const SCATTER_DIAMOND_BACK_EXTEND_PX = (1.2 * Math.hypot(0.95, 0.85)) / 0.85;
const CLIP_BOUNDS: TurretClipBounds = { minX: 50, maxX: 490, minY: 40, maxY: 906 };
const TIGHT_CLIP: TurretClipBounds = { minX: 256, maxX: 284, minY: 426, maxY: 460 };
const PX = 270;
const PY = 440;

function makePellet(overrides: Partial<DeliveryProjectileSnapshot> = {}): DeliveryProjectileSnapshot {
  return {
    x: PX,
    y: PY,
    vx: 0,
    vy: -980,
    radius: 5,
    delivery: 'breach_scatter',
    weaponId: 'mawbore',
    inRedline: false,
    isCrit: false,
    ...overrides,
  };
}

function makeFalloffPellet(
  falloffT: number,
  overrides: Partial<DeliveryProjectileSnapshot> = {},
): DeliveryProjectileSnapshot {
  const opt = overrides.optimalRangeMax ?? 220;
  const maxR = overrides.falloffMaxRange ?? 760;
  return makePellet({
    optimalRangeMax: opt,
    falloffMaxRange: maxR,
    traveledDist: opt + (maxR - opt) * falloffT,
    ...overrides,
  });
}

describe('[M5-24] Mawbore (breach_scatter) Live Distance-Falloff Thermal Taper Readability', () => {
  it('1. guarantees 100% bit-exact backward compatibility when falloff fields are omitted, inside optimal zone, or malformed across cold/redline, Flash-OFF/ON, headings, clamps, and subpasses', () => {
    const nonFalloffCases: ReadonlyArray<{ label: string; patch: Partial<DeliveryProjectileSnapshot> }> = [
      { label: 'all omitted', patch: {} },
      { label: 'explicit undefined', patch: { traveledDist: undefined, optimalRangeMax: undefined, falloffMaxRange: undefined } },
      { label: 'traveled=0', patch: { traveledDist: 0, optimalRangeMax: 220, falloffMaxRange: 760 } },
      { label: 'traveled=34 (birth)', patch: { traveledDist: 34, optimalRangeMax: 220, falloffMaxRange: 760 } },
      { label: 'traveled=120', patch: { traveledDist: 120, optimalRangeMax: 220, falloffMaxRange: 760 } },
      { label: 'traveled=220 (exact optimal boundary)', patch: { traveledDist: 220, optimalRangeMax: 220, falloffMaxRange: 760 } },
      { label: 'traveled=-10', patch: { traveledDist: -10, optimalRangeMax: 220, falloffMaxRange: 760 } },
      { label: 'bouncedCount=1 (R45-1 sim parity)', patch: { bouncedCount: 1, traveledDist: 650, optimalRangeMax: 220, falloffMaxRange: 760, farRangeDamageMult: 0.36 } },
      { label: 'bouncedCount=2 (R45-1 sim parity)', patch: { bouncedCount: 2, traveledDist: 760, optimalRangeMax: 220, falloffMaxRange: 760, farRangeDamageMult: 0.36 } },
      { label: 'farRangeDamageMult=1.0 (R45-1 sim parity)', patch: { traveledDist: 650, optimalRangeMax: 220, falloffMaxRange: 760, farRangeDamageMult: 1.0 } },
      { label: 'farRangeDamageMult=1.2 (R45-1 sim parity)', patch: { traveledDist: 650, optimalRangeMax: 220, falloffMaxRange: 760, farRangeDamageMult: 1.2 } },
      { label: 'farRangeDamageMult=NaN (R45-1 sim parity)', patch: { traveledDist: 650, optimalRangeMax: 220, falloffMaxRange: 760, farRangeDamageMult: Number.NaN } },
      { label: 'farRangeDamageMult=+Inf (R45-1 sim parity)', patch: { traveledDist: 650, optimalRangeMax: 220, falloffMaxRange: 760, farRangeDamageMult: Number.POSITIVE_INFINITY } },
      { label: 'opt=-50', patch: { traveledDist: 500, optimalRangeMax: -50, falloffMaxRange: 760 } },
      { label: 'falloffMax==opt', patch: { traveledDist: 500, optimalRangeMax: 220, falloffMaxRange: 220 } },
      { label: 'falloffMax<opt', patch: { traveledDist: 500, optimalRangeMax: 220, falloffMaxRange: 100 } },
      { label: 'falloffMax=0', patch: { traveledDist: 500, optimalRangeMax: 220, falloffMaxRange: 0 } },
      { label: 'missing falloffMax', patch: { traveledDist: 500, optimalRangeMax: 220 } },
      { label: 'missing optimalRangeMax', patch: { traveledDist: 500, falloffMaxRange: 760 } },
      { label: 'missing traveledDist', patch: { optimalRangeMax: 220, falloffMaxRange: 760 } },
      { label: 'traveled=NaN', patch: { traveledDist: Number.NaN, optimalRangeMax: 220, falloffMaxRange: 760 } },
      { label: 'opt=NaN', patch: { traveledDist: 500, optimalRangeMax: Number.NaN, falloffMaxRange: 760 } },
      { label: 'falloffMax=NaN', patch: { traveledDist: 500, optimalRangeMax: 220, falloffMaxRange: Number.NaN } },
      { label: 'traveled=+Inf', patch: { traveledDist: Number.POSITIVE_INFINITY, optimalRangeMax: 220, falloffMaxRange: 760 } },
      { label: 'traveled=-Inf', patch: { traveledDist: Number.NEGATIVE_INFINITY, optimalRangeMax: 220, falloffMaxRange: 760 } },
      { label: 'opt=+Inf', patch: { traveledDist: 500, optimalRangeMax: Number.POSITIVE_INFINITY, falloffMaxRange: 760 } },
      { label: 'falloffMax=+Inf', patch: { traveledDist: 500, optimalRangeMax: 220, falloffMaxRange: Number.POSITIVE_INFINITY } },
      { label: 'non-number string', patch: { traveledDist: '600' as unknown as number, optimalRangeMax: 220, falloffMaxRange: 760 } },
      { label: 'non-number null', patch: { traveledDist: 600, optimalRangeMax: null as unknown as number, falloffMaxRange: 760 } },
      { label: 'non-number object', patch: { traveledDist: 600, optimalRangeMax: 220, falloffMaxRange: {} as unknown as number } },
    ];

    const headings: ReadonlyArray<readonly [string, number, number]> = [
      ['vertical', 0, -980],
      ['oblique', 420, -885],
    ];

    for (const [hLabel, vx, vy] of headings) {
      for (const inRedline of [false, true] as const) {
        for (const [fLabel, flashVisible, flashIntensity] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          for (const clampDist of [undefined, 14] as const) {
            for (const subpass of ['all', 'glow', 'core'] as const) {
              const baseProj = makePellet({
                vx,
                vy,
                inRedline,
                ...(clampDist !== undefined ? { muzzleTailClampDist: clampDist } : {}),
              });
              const baseSpy = new StrictWebGLSpy();
              drawDeliveryProjectile(
                baseSpy,
                baseProj,
                flashVisible,
                flashIntensity,
                250,
                undefined,
                undefined,
                false,
                'both',
                subpass,
              );
              expect(baseSpy.forbiddenCalls).toEqual([]);
              if (clampDist === undefined && subpass === 'all') {
                expect(baseSpy.triangles.length).toBe(10);
                if (!flashVisible) {
                  const fg = baseSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
                  expect(fg[0]!.color).toBe(SCATTER_GLOW_STEADY_HEX);
                  expect(fg[1]!.color).toBe(SCATTER_CORE_STEADY_HEX);
                }
              }

              for (const c of nonFalloffCases) {
                const spy = new StrictWebGLSpy();
                drawDeliveryProjectile(
                  spy,
                  { ...baseProj, ...c.patch },
                  flashVisible,
                  flashIntensity,
                  250,
                  undefined,
                  undefined,
                  false,
                  'both',
                  subpass,
                );
                expect(
                  spy.triangles,
                  `${hLabel} red=${inRedline} ${fLabel} clamp=${String(clampDist)} sub=${subpass} [${c.label}] tris bit-identical`,
                ).toEqual(baseSpy.triangles);
                expect(
                  spy.fillStyles,
                  `${hLabel} red=${inRedline} ${fLabel} clamp=${String(clampDist)} sub=${subpass} [${c.label}] fillStyles bit-identical`,
                ).toEqual(baseSpy.fillStyles);
              }
            }
          }
        }
      }
    }
  });

  it('2. smoothly cools glow luminance/saturation and tapers fan length & width (invariant cone angle) across falloffT 0 < 0.25 < 0.5 < 0.75 < 1.0, plateaus beyond maxRange, supports #32 choke-bore dynamic optimalRangeMax=345, with 0 extra tris, 0 extra trig, and 0 GC', () => {
    const radius = 5;
    const shardR = Math.max(4.5, radius * 0.95);
    const fanFront = shardR * 1.2;
    const fullFanHalfW = shardR * 1.25;
    const expectedConeRatio = fullFanHalfW / (fanFront + SCATTER_FAN_REAR_PX);

    for (const inRedline of [false, true] as const) {
      for (const [fLabel, flashVisible, flashIntensity] of [
        ['Flash-OFF', false, 0],
        ['Flash-ON', true, 1],
      ] as const) {
        const fanRears: number[] = [];
        const fanHalfWs: number[] = [];
        const glowLumsF: number[] = [];
        const glowLums8: number[] = [];
        const glowSats: number[] = [];
        let refCoreTris: RecordedTri[] | null = null;

        for (const ft of [0, 0.25, 0.5, 0.75, 1.0] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(
            spy,
            makeFalloffPellet(ft, { radius, inRedline }),
            flashVisible,
            flashIntensity,
            250,
          );
          const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const fg = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          // Zero extra triangles: exact 5 Pass-1 + 5 Pass-2 = 10
          expect(pass1.length, `red=${inRedline} ft=${ft} Pass-1=5`).toBe(5);
          expect(fg.length, `red=${inRedline} ft=${ft} Pass-2=5`).toBe(5);
          expect(spy.triangles.length).toBe(10);
          expect(spy.strokePathCalls).toBe(0);
          expect(spy.forbiddenCalls).toEqual([]);

          const fan = fg[0]!;
          const coreTris = fg.slice(1, 3);
          const s1 = fg[3]!;
          const s2 = fg[4]!;

          // Splinters match fan glow color & alpha identically
          expect(s1.color).toBe(fan.color);
          expect(s1.alpha).toBe(fan.alpha);
          expect(s2.color).toBe(fan.color);
          expect(s2.alpha).toBe(fan.alpha);

          // Forged tungsten-cyan diamond core stays 100% crisp and untouched across all distances
          const expectedCoreColor = flashVisible ? SCATTER_CORE_FLASH_HEX : SCATTER_CORE_STEADY_HEX;
          expect(coreTris[0]!.color).toBe(expectedCoreColor);
          expect(coreTris[1]!.color).toBe(expectedCoreColor);
          if (refCoreTris === null) {
            refCoreTris = coreTris;
          } else {
            expect(coreTris, `red=${inRedline} ${fLabel} ft=${ft} core 100% untouched`).toEqual(refCoreTris);
          }

          // Glow alpha strictly in [0.78, 0.98] (< 0.99)
          expect(fan.alpha).toBeGreaterThanOrEqual(0.78 - 1e-9);
          expect(fan.alpha).toBeLessThanOrEqual(0.98 + 1e-9);
          expect(fan.alpha).toBeLessThan(0.99);

          const fanRear = -minAxialOfTris([fan], PX, PY, 0, -1);
          const fanTip = maxAxialOfTris([fan], PX, PY, 0, -1);
          const fanHalfW = maxLateralOfTris([fan], PX, PY, 0, -1);
          const expectedRear = SCATTER_FAN_REAR_PX * (1 - 0.38 * ft);
          const expectedHalfW = fullFanHalfW * ((fanFront + expectedRear) / (fanFront + SCATTER_FAN_REAR_PX));

          expect(fanRear, `ft=${ft} exact fanRear`).toBeCloseTo(expectedRear, 5);
          expect(fanTip, `ft=${ft} exact fanFront`).toBeCloseTo(fanFront, 5);
          expect(fanHalfW, `ft=${ft} exact fanHalfW`).toBeCloseTo(expectedHalfW, 5);
          // Exact cone opening angle W / H invariant
          expect(fanHalfW / (fanTip + fanRear), `ft=${ft} cone opening angle W/H invariant`).toBeCloseTo(
            expectedConeRatio,
            5,
          );

          const m = compositeMetrics(fan.color, fan.alpha, 0x333845);
          fanRears.push(fanRear);
          fanHalfWs.push(fanHalfW);
          glowLumsF.push(m.lumFloat);
          glowLums8.push(m.lum8);
          glowSats.push(hsvSaturation(fan.color));
        }

        // Strict progressive taper & cooling: 0 > 0.25 > 0.5 > 0.75 > 1.0
        for (let i = 1; i < fanRears.length; i += 1) {
          expect(fanRears[i]!, `fanRear[${i}] < fanRear[${i - 1}]`).toBeLessThan(fanRears[i - 1]! - 1.5);
          expect(fanHalfWs[i]!, `fanHalfW[${i}] < fanHalfW[${i - 1}]`).toBeLessThan(fanHalfWs[i - 1]! - 0.4);
          expect(glowLumsF[i]!, `red=${inRedline} ${fLabel} glowLumF[${i}] < [${i - 1}]`).toBeLessThan(
            glowLumsF[i - 1]! - 1e-4,
          );
          expect(glowLums8[i]!, `red=${inRedline} ${fLabel} glowLum8[${i}] < [${i - 1}]`).toBeLessThan(
            glowLums8[i - 1]! - 1e-4,
          );
          expect(glowSats[i]!, `red=${inRedline} ${fLabel} sat[${i}] < sat[${i - 1}]`).toBeLessThan(
            glowSats[i - 1]! - 0.02,
          );
        }

        // Plateau beyond falloffMaxRange: 760 === 900 === 5000 === 1e308
        const farSpy = new StrictWebGLSpy();
        drawDeliveryProjectile(
          farSpy,
          makePellet({ radius, inRedline, traveledDist: 760, optimalRangeMax: 220, falloffMaxRange: 760 }),
          flashVisible,
          flashIntensity,
          250,
        );
        for (const beyondDist of [761, 900, 5000, 1e308] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(
            spy,
            makePellet({ radius, inRedline, traveledDist: beyondDist, optimalRangeMax: 220, falloffMaxRange: 760 }),
            flashVisible,
            flashIntensity,
            250,
          );
          expect(spy.triangles, `traveled=${beyondDist} plateaus cleanly at falloffT=1`).toEqual(farSpy.triangles);
          expect(spy.fillStyles, `traveled=${beyondDist} fillStyles match falloffT=1`).toEqual(farSpy.fillStyles);
        }
      }
    }

    // Dynamic #32 choke-bore compatibility: optimalRangeMax = 345 -> traveledDist=300 stays 100% full lethal intensity,
    // while traveledDist=550 cools smoothly!
    const baseFull = new StrictWebGLSpy();
    const chokeInside = new StrictWebGLSpy();
    const chokeBeyond = new StrictWebGLSpy();
    drawDeliveryProjectile(baseFull, makePellet({ radius: 5 }), false, 0, 250);
    drawDeliveryProjectile(
      chokeInside,
      makePellet({ radius: 5, traveledDist: 300, optimalRangeMax: 345, falloffMaxRange: 760 }),
      false,
      0,
      250,
    );
    drawDeliveryProjectile(
      chokeBeyond,
      makePellet({ radius: 5, traveledDist: 550, optimalRangeMax: 345, falloffMaxRange: 760 }),
      false,
      0,
      250,
    );
    expect(chokeInside.triangles, '#32 choke bore traveled=300 <= 345 stays 100% bit-identical to full lethal intensity').toEqual(
      baseFull.triangles,
    );
    const beyondFan = chokeBeyond.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
    expect(beyondFan.color, '#32 choke bore traveled=550 > 345 cools below steady molten gold').not.toBe(
      SCATTER_GLOW_STEADY_HEX,
    );
    expect(-minAxialOfTris([beyondFan], PX, PY, 0, -1)).toBeCloseTo(
      SCATTER_FAN_REAR_PX * (1 - 0.38 * ((550 - 345) / (760 - 345))),
      4,
    );

    // weaponId-only resolution ('mawbore' with omitted delivery) cools identically
    const byDelivery = new StrictWebGLSpy();
    const byWeaponId = new StrictWebGLSpy();
    drawDeliveryProjectile(byDelivery, makeFalloffPellet(0.75, { inRedline: true }), true, 1, 250);
    drawDeliveryProjectile(
      byWeaponId,
      {
        x: PX,
        y: PY,
        vx: 0,
        vy: -980,
        radius: 5,
        weaponId: 'mawbore',
        inRedline: true,
        isCrit: false,
        traveledDist: 625,
        optimalRangeMax: 220,
        falloffMaxRange: 760,
      },
      true,
      1,
      250,
    );
    expect(byWeaponId.triangles).toEqual(byDelivery.triangles);

    // Zero extra trig calls (exact 0 Math.cos/sin/tan/atan2 on finite velocity across falloffT 0..1)
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    const tanSpy = vi.spyOn(Math, 'tan');
    const atan2Spy = vi.spyOn(Math, 'atan2');
    for (const ft of [0, 0.25, 0.5, 0.75, 1.0] as const) {
      for (const inRedline of [false, true] as const) {
        drawDeliveryProjectile(new StrictWebGLSpy(), makeFalloffPellet(ft, { inRedline }), true, 1, 250);
      }
    }
    expect(
      cosSpy.mock.calls.length + sinSpy.mock.calls.length + tanSpy.mock.calls.length + atan2Spy.mock.calls.length,
      'breach_scatter uses 0 trig calls across falloffT 0..1',
    ).toBe(0);
    cosSpy.mockRestore();
    sinSpy.mockRestore();
    tanSpy.mockRestore();
    atan2Spy.mockRestore();

    // Zero heap allocations (0 GC): source audit + 2000-call zero-alloc sink
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const fnStart = src.indexOf('export function drawDeliveryProjectile(');
    const caseStart = src.indexOf("case 'breach_scatter':", fnStart);
    const caseEnd = src.indexOf("case 'escalating_lance':", caseStart);
    expect(caseStart).toBeGreaterThan(fnStart);
    expect(caseEnd).toBeGreaterThan(caseStart);
    const scatterCaseSrc = src.slice(caseStart, caseEnd).replace(/\/\/[^\n]*/g, '');
    expect(scatterCaseSrc).not.toMatch(/\bnew\s+[A-Z]/);
    expect(scatterCaseSrc).not.toMatch(/\[\s*[^\]]*\]/);

    const sink = new NoAllocGraphicsSink();
    const reusable = {
      x: PX,
      y: PY,
      vx: 0,
      vy: -980,
      radius: 5,
      delivery: 'breach_scatter' as const,
      inRedline: false,
      isCrit: false,
      traveledDist: 220,
      optimalRangeMax: 220,
      falloffMaxRange: 760,
    };
    for (let i = 0; i < 2000; i += 1) {
      reusable.traveledDist = 150 + (i % 700);
      reusable.inRedline = (i & 4) !== 0;
      drawDeliveryProjectile(sink, reusable, (i & 8) !== 0, (i & 15) / 15, 250);
    }
    expect(sink.triCount).toBe(2000 * 10);
    expect(Number.isFinite(sink.lastSum)).toBe(true);
  });

  it('3. preserves 2-Pass + multi-pellet subpass (glow then core) parity, muzzleTailClampDist C0 continuity & 0.00px rear overhang, alpha < 0.99, and audit-r22 underlay CR >= 3.0 across falloffT=0, 0.5, 1.0', () => {
    for (const ft of [0, 0.5, 1.0] as const) {
      for (const inRedline of [false, true] as const) {
        for (const [fLabel, flashVisible, flashIntensity] of [
          ['Flash-OFF', false, 0],
          ['Flash-ON', true, 1],
        ] as const) {
          const proj = makeFalloffPellet(ft, { radius: 5, inRedline });

          // 3a. Exact 2-Pass & glow+core subpass parity: both === backing + foreground === backing + glow + core
          const gBoth = new StrictWebGLSpy();
          const gBack = new StrictWebGLSpy();
          const gFg = new StrictWebGLSpy();
          const gGlow = new StrictWebGLSpy();
          const gCore = new StrictWebGLSpy();
          drawDeliveryProjectile(gBoth, proj, flashVisible, flashIntensity, 250, CLIP_BOUNDS, undefined, false, 'both', 'all');
          drawDeliveryProjectile(gBack, proj, flashVisible, flashIntensity, 250, CLIP_BOUNDS, undefined, false, 'backing', 'all');
          drawDeliveryProjectile(gFg, proj, flashVisible, flashIntensity, 250, CLIP_BOUNDS, undefined, false, 'foreground', 'all');
          drawDeliveryProjectile(gGlow, proj, flashVisible, flashIntensity, 250, CLIP_BOUNDS, undefined, false, 'foreground', 'glow');
          drawDeliveryProjectile(gCore, proj, flashVisible, flashIntensity, 250, CLIP_BOUNDS, undefined, false, 'foreground', 'core');

          expect(gBack.triangles.length).toBe(5);
          expect(gFg.triangles.length).toBe(5);
          expect(gGlow.triangles.length).toBe(3); // fan + s1 + s2
          expect(gCore.triangles.length).toBe(2); // tungsten-cyan diamond (2 tris)
          // [Audit R45-4 P2] Pass 2 'glow' and Pass 3 'core' must each issue exactly 1 fillStyle state switch (0 redundant switches)
          expect(
            gGlow.fillStyles.length,
            `ft=${ft} red=${inRedline} ${fLabel} Pass 2 'glow' uses exactly 1 fillStyle switch`,
          ).toBe(1);
          expect(
            gCore.fillStyles.length,
            `ft=${ft} red=${inRedline} ${fLabel} Pass 3 'core' uses exactly 1 fillStyle switch`,
          ).toBe(1);
          expect(gBack.triangles.every((t) => t.color === DARK_BACKING_HEX)).toBe(true);
          expect(gFg.triangles.some((t) => t.color === DARK_BACKING_HEX)).toBe(false);
          expect(gGlow.triangles.every((t) => t.alpha <= 0.98 && t.alpha < 0.99)).toBe(true);

          const norm = (t: RecordedTri) => ({ ...t, order: 0 });
          expect(
            [...gBack.triangles.map(norm), ...gFg.triangles.map(norm)],
            `ft=${ft} red=${inRedline} ${fLabel} both === backing + foreground`,
          ).toEqual(gBoth.triangles.map(norm));

          // glow + core preserves exact triangle set (glow emits [fan, s1, s2], core emits [diam0, diam1])
          const fgAllByKind = [gFg.triangles[0]!, gFg.triangles[3]!, gFg.triangles[4]!, gFg.triangles[1]!, gFg.triangles[2]!];
          expect(
            [...gGlow.triangles.map(norm), ...gCore.triangles.map(norm)],
            `ft=${ft} red=${inRedline} ${fLabel} glow + core === foreground`,
          ).toEqual(fgAllByKind.map(norm));

          // 3b. Pass-1 dark-underlay & audit-r22 opaque-underlay CR >= 3.0 with checkedUnderlay > 0
          const pass1 = gBoth.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const fg = gBoth.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          let checkedUnderlay = 0;
          for (let i = 0; i < fg.length; i += 1) {
            const tri = fg[i]!;
            const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
            const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
            const backed = pass1.some((bk) => pointInTri(cx, cy, bk));
            expect(backed, `ft=${ft} red=${inRedline} ${fLabel} fg tri#${i} sits over Pass-1 0x0d1015 underlay`).toBe(true);
            checkedUnderlay += 1;
            const underlayOverShoulder = compositeHexOver(DARK_BACKING_HEX, 0.85, 0x464b56);
            const m = compositeMetrics(tri.color, tri.alpha, underlayOverShoulder);
            expect(
              m.crFloat,
              `ft=${ft} red=${inRedline} ${fLabel} fg tri#${i} over Pass-1 underlay CR >= 3.0`,
            ).toBeGreaterThanOrEqual(3.0);
          }
          expect(checkedUnderlay, `ft=${ft} red=${inRedline} ${fLabel} checkedUnderlay === 5 > 0`).toBe(5);
        }

        // 3c. muzzleTailClampDist C0 continuity, 0.00px rear overhang, short-circuit & extreme-radius safety
        for (const radius of [4.5, 6, 12, 20] as const) {
          const rProj = makeFalloffPellet(ft, { radius, inRedline });
          const shardR = Math.max(4.5, radius * 0.95);
          const diamBackLimit = shardR * 0.95 + SCATTER_DIAMOND_BACK_EXTEND_PX;
          const baseSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(baseSpy, rProj, true, 0.5, 250);
          const unclampedMaxLat = maxLateralOfTris(
            baseSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX),
            PX,
            PY,
            0,
            -1,
          );

          // Non-finite & large finite clamps short-circuit bit-identically to unclamped
          for (const equiv of [undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 18, 1e155, 1e308] as const) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, { ...rProj, muzzleTailClampDist: equiv }, true, 0.5, 250);
            expect(spy.triangles, `ft=${ft} r=${radius} clamp=${String(equiv)} matches unclamped`).toEqual(baseSpy.triangles);
          }

          // Fine 0.1px sweep proves C0 continuity of fanRear & fanHalfW and 0.00px rear overhang
          let prevFanRear = Number.NaN;
          let prevFanHalfW = Number.NaN;
          for (let c10 = 0; c10 <= 200; c10 += 1) {
            const clampDist = c10 * 0.1;
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, { ...rProj, muzzleTailClampDist: clampDist }, true, 0.5, 250);
            const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
            const pass2 = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
            const allowedRear = Math.max(diamBackLimit, clampDist);
            expect(
              minAxialOfTris(pass1, PX, PY, 0, -1),
              `ft=${ft} r=${radius} clamp=${clampDist.toFixed(1)} Pass-1 0.00px rear overhang`,
            ).toBeGreaterThanOrEqual(-allowedRear - 1e-4);
            expect(
              minAxialOfTris(pass2, PX, PY, 0, -1),
              `ft=${ft} r=${radius} clamp=${clampDist.toFixed(1)} Pass-2 0.00px rear overhang`,
            ).toBeGreaterThanOrEqual(-allowedRear - 1e-4);
            expect(
              maxLateralOfTris(pass1, PX, PY, 0, -1),
              `ft=${ft} r=${radius} clamp=${clampDist.toFixed(1)} lateral bounded`,
            ).toBeLessThanOrEqual(unclampedMaxLat + 0.5);

            const fan = pass2[0]!;
            const fanRear = -minAxialOfTris([fan], PX, PY, 0, -1);
            const fanHalfW = maxLateralOfTris([fan], PX, PY, 0, -1);
            if (Number.isFinite(prevFanRear)) {
              expect(fanRear - prevFanRear).toBeGreaterThanOrEqual(-1e-5);
              expect(fanRear - prevFanRear).toBeLessThanOrEqual(0.25);
              expect(fanHalfW - prevFanHalfW).toBeGreaterThanOrEqual(-1e-5);
              expect(fanHalfW - prevFanHalfW).toBeLessThanOrEqual(0.25);
            }
            prevFanRear = fanRear;
            prevFanHalfW = fanHalfW;
          }
          expect(prevFanRear).toBeCloseTo(SCATTER_FAN_REAR_PX * (1 - 0.38 * ft), 4);
        }

        // Negative clamp & extreme valid/invalid radii safety
        const negClampSpy = new StrictWebGLSpy();
        drawDeliveryProjectile(negClampSpy, makeFalloffPellet(ft, { radius: 5, inRedline, muzzleTailClampDist: -5 }), true, 0.5, 250);
        const diamLim5 = Math.max(4.5, 5 * 0.95) * 0.95 + SCATTER_DIAMOND_BACK_EXTEND_PX;
        expect(minAxialOfTris(negClampSpy.triangles, PX, PY, 0, -1)).toBeGreaterThanOrEqual(-diamLim5 - 1e-4);

        for (const edgeR of [0, 1092, 2048] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(spy, makeFalloffPellet(ft, { radius: edgeR, inRedline, muzzleTailClampDist: 4 }), true, 0.5, 250);
          expect(spy.triangles.length).toBeGreaterThanOrEqual(6);
          for (const t of spy.triangles) {
            expect(
              Number.isFinite(t.x0) && Number.isFinite(t.y0) &&
              Number.isFinite(t.x1) && Number.isFinite(t.y1) &&
              Number.isFinite(t.x2) && Number.isFinite(t.y2),
            ).toBe(true);
          }
        }
        for (const badR of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1e308] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(spy, makeFalloffPellet(ft, { radius: badR, inRedline }), true, 0.5, 250);
          expect(spy.triangles.length).toBe(0);
        }
      }
    }
  });

  it('4. enforces 101-step Flash monotonicity (0 float & 0 8-bit inversions) and WCAG 1.4.11 >= 3.05:1 across all 5 bare surfaces AND 1x/2x Bulwark aura at BOTH peak (185.19ms) and trough (555.56ms) over #333845 & #464b56 for falloffT=0.25, 0.5, 0.75, 1.0', () => {
    const surfaces = [0x0d1015, 0x181c23, 0x25282f, 0x333845, 0x464b56] as const;
    const auraScratch = createBulwarkAuraToneScratch();

    for (const ft of [0.25, 0.5, 0.75, 1.0] as const) {
      for (const inRedline of [false, true] as const) {
        const proj = makeFalloffPellet(ft, { inRedline });

        // 4a. All 5 bare surfaces across 101 Flash steps
        for (const bg of surfaces) {
          let prevF = -1;
          let prev8 = -1;
          for (let step = 0; step <= 100; step += 1) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, proj, step > 0, step / 100, 125, undefined, undefined, true, 'foreground', 'glow');
            const fan = spy.triangles[0]!;
            if (step === 0) {
              expect(fan.color, `ft=${ft} red=${inRedline} @0% cools below 0xf2ab44`).not.toBe(SCATTER_GLOW_STEADY_HEX);
            }
            expect(fan.alpha).toBeGreaterThanOrEqual(0.78 - 1e-9);
            expect(fan.alpha).toBeLessThanOrEqual(0.98 + 1e-9);
            const m = compositeMetrics(fan.color, fan.alpha, bg);
            expect(
              m.crFloat,
              `ft=${ft} red=${inRedline} @${step}% over 0x${bg.toString(16)} float CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              m.cr8,
              `ft=${ft} red=${inRedline} @${step}% over 0x${bg.toString(16)} 8-bit CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            if (prevF >= 0) {
              expect(m.lumFloat, `ft=${ft} red=${inRedline} @${step}% over 0x${bg.toString(16)} float mono`).toBeGreaterThanOrEqual(prevF - 1e-12);
              expect(m.lum8, `ft=${ft} red=${inRedline} @${step}% over 0x${bg.toString(16)} 8-bit mono`).toBeGreaterThanOrEqual(prev8 - 1e-12);
            }
            prevF = m.lumFloat;
            prev8 = m.lum8;
          }
        }

        // 4b. 1x & 2x Bulwark aura at exact peak (185.19ms) and trough (555.56ms) over #25282f, #333845 and #464b56
        for (const baseSurf of [0x25282f, 0x333845, 0x464b56] as const) {
          for (const timeMs of [185.19, 555.56] as const) {
            let prev1xF = -1;
            let prev1x8 = -1;
            let prev2xF = -1;
            let prev2x8 = -1;
            let prev1xBkF = -1;
            let prev1xBk8 = -1;
            let prev2xBkF = -1;
            let prev2xBk8 = -1;
            for (let step = 0; step <= 100; step += 1) {
              const flashOn = step > 0;
              const flashVal = step / 100;
              fillBulwarkAuraVisualTone(auraScratch, flashOn, flashVal, timeMs);
              const over1x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, baseSurf);
              const over2x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, over1x);
              const over1xBacked = compositeHexOver(DARK_BACKING_HEX, 0.85, over1x);
              const over2xBacked = compositeHexOver(DARK_BACKING_HEX, 0.85, over2x);

              const spy = new StrictWebGLSpy();
              drawDeliveryProjectile(spy, proj, flashOn, flashVal, timeMs, undefined, undefined, true, 'foreground', 'glow');
              const fan = spy.triangles[0]!;
              const m1x = compositeMetrics(fan.color, fan.alpha, over1x);
              const m2x = compositeMetrics(fan.color, fan.alpha, over2x);
              const m1xBk = compositeMetrics(fan.color, fan.alpha, over1xBacked);
              const m2xBk = compositeMetrics(fan.color, fan.alpha, over2xBacked);

              if (baseSurf === 0x25282f || baseSurf === 0x333845) {
                // Bare fg over #25282f & #333845 + 1x/2x Bulwark aura strictly >= 3.05:1
                expect(m1x.crFloat, `ft=${ft} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+1x float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
                expect(m1x.cr8, `ft=${ft} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+1x 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
                expect(m2x.crFloat, `ft=${ft} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+2x float CR >= 3.15`).toBeGreaterThanOrEqual(3.15);
                expect(m2x.cr8, `ft=${ft} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+2x 8-bit CR >= 3.15`).toBeGreaterThanOrEqual(3.15);
              }
              // Rendered Pass-1 dark-backed fg strictly >= 3.05:1 over BOTH #333845 & #464b56 + 1x/2x Bulwark aura
              expect(m1xBk.crFloat, `ft=${ft} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+1x+Pass1 float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
              expect(m1xBk.cr8, `ft=${ft} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+1x+Pass1 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
              expect(m2xBk.crFloat, `ft=${ft} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+2x+Pass1 float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
              expect(m2xBk.cr8, `ft=${ft} red=${inRedline} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+2x+Pass1 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);

              // Strict 0 float & 0 8-bit Flash inversions across BOTH bare fg & Pass-1 backed fg
              if (prev1xF >= 0) {
                expect(m1x.lumFloat).toBeGreaterThanOrEqual(prev1xF - 1e-12);
                expect(m1x.lum8).toBeGreaterThanOrEqual(prev1x8 - 1e-12);
                expect(m2x.lumFloat).toBeGreaterThanOrEqual(prev2xF - 1e-12);
                expect(m2x.lum8).toBeGreaterThanOrEqual(prev2x8 - 1e-12);
                expect(m1xBk.lumFloat).toBeGreaterThanOrEqual(prev1xBkF - 1e-12);
                expect(m1xBk.lum8).toBeGreaterThanOrEqual(prev1xBk8 - 1e-12);
                expect(m2xBk.lumFloat).toBeGreaterThanOrEqual(prev2xBkF - 1e-12);
                expect(m2xBk.lum8).toBeGreaterThanOrEqual(prev2xBk8 - 1e-12);
              }
              prev1xF = m1x.lumFloat;
              prev1x8 = m1x.lum8;
              prev2xF = m2x.lumFloat;
              prev2x8 = m2x.lum8;
              prev1xBkF = m1xBk.lumFloat;
              prev1xBk8 = m1xBk.lum8;
              prev2xBkF = m2xBk.lumFloat;
              prev2xBk8 = m2xBk.lum8;
            }
          }
        }
      }
    }
  });

  it('5. maintains WebGL fast-batch parity, Canvas2D fallback parity (exact 10 polys), tight clipBounds parity, Flash fail-closed hardening, and reducedMotion invariance', () => {
    for (const ft of [0.25, 0.5, 0.75, 1.0] as const) {
      for (const inRedline of [false, true] as const) {
        const sample = makeFalloffPellet(ft, {
          vx: -340,
          vy: -919,
          radius: 5,
          inRedline,
        });

        // 5a. WebGL fast-batch exact vertex-buffer parity (exact 10 tris, 30 verts, 0 legacy cmds, 0 fallback fillTriangle)
        const fast = createFastBatchHarness(false);
        const ref = createFastBatchHarness(true);
        drawDeliveryProjectile(fast.gfx, sample, true, 0.75, 250);
        drawDeliveryProjectile(ref.gfx, sample, true, 0.75, 250);
        const stats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
        const fastOut = fast.render();
        const refOut = ref.render();
        expect(stats.triCount, `ft=${ft} red=${inRedline} fast-batch triCount=10`).toBe(10);
        expect(stats.legacyCmdCount).toBe(0);
        expect(fast.counters.fallbackFillTriangle).toBe(0);
        expect(ref.counters.fallbackFillTriangle).toBe(10);
        expect(fastOut.vertexCount).toBe(30);
        expect(fastOut.vertexCount).toBe(refOut.vertexCount);
        expect(Array.from(fastOut.f32)).toEqual(Array.from(refOut.f32));
        expect(Array.from(fastOut.u32)).toEqual(Array.from(refOut.u32));

        // 5b. Canvas2D fallback parity (exact 10 polys, 0 strokePath, exact fan glow color & alpha match)
        const webglRef = new StrictWebGLSpy();
        const c2d = new StrictCanvas2DSpy();
        drawDeliveryProjectile(webglRef, sample, true, 0.75, 250);
        drawDeliveryProjectile(c2d as unknown as GraphicsLike, sample, true, 0.75, 250);
        expect(c2d.strokePathCalls).toBe(0);
        expect(c2d.polys.length, `ft=${ft} red=${inRedline} Canvas2D exact 10 polys`).toBe(10);
        const webglFan = webglRef.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
        const c2dFan = c2d.polys.filter((p) => p.color !== DARK_BACKING_HEX)[0]!;
        expect(c2dFan.color).toBe(webglFan.color);
        expect(c2dFan.alpha).toBeCloseTo(webglFan.alpha, 6);
        for (const poly of c2d.polys) {
          expect(poly.points.length).toBeGreaterThanOrEqual(3);
          for (const [vx, vy] of poly.points) {
            expect(Number.isFinite(vx) && Number.isFinite(vy)).toBe(true);
          }
        }

        // 5c. Tight clipBounds parity on BOTH WebGL and Canvas2D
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

        for (const badClip of [
          { minX: 300, maxX: 200, minY: 40, maxY: 900 },
          { minX: Number.NaN, maxX: 490, minY: 40, maxY: 900 },
        ] as const) {
          const badSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(badSpy, sample, true, 1, 250, badClip);
          expect(badSpy.triangles.length).toBe(0);
        }

        // 5d. Flash fail-closed hardening + reducedMotion timestamp invariance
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
          expect(spy.triangles, `ft=${ft} red=${inRedline} fail-closed (${fv}, ${fi}) === Flash-OFF`).toEqual(offSpy.triangles);
        }
        for (const hi of [1.5, 100] as const) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(spy, sample, true, hi, 250);
          expect(spy.triangles, `ft=${ft} red=${inRedline} clamp-high (${hi}) === Flash-ON`).toEqual(onSpy.triangles);
        }

        const rmA = new StrictWebGLSpy();
        const rmB = new StrictWebGLSpy();
        drawDeliveryProjectile(rmA, sample, true, 1, 0, CLIP_BOUNDS, undefined, true);
        drawDeliveryProjectile(rmB, sample, true, 1, 98765, CLIP_BOUNDS, undefined, true);
        expect(rmB.triangles).toEqual(rmA.triangles);
      }
    }
  });

  it('6. live AshtideScene.fillDeliveryProjScratch & renderWorld(1) forward traveledDist, optimalRangeMax, falloffMaxRange??maxRange without breaking mawbore birth clearance and paint molten vs cooled far embers onto fxGfx with 0 strokePath', () => {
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

    const sim = createSimState(5241, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.mawbore) });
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
    const makeLivePellet = (overrides: Partial<Projectile> = {}): Projectile => ({
      id: 9401,
      weaponId: 'mawbore',
      x: tx,
      y: ty - 150,
      prevX: tx,
      prevY: ty - 134,
      vx: 0,
      vy: -980,
      damage: 56,
      baseDamage: 56,
      radius: 4.5,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      lifeTicks: 60,
      traveledDist: 150,
      optimalRangeMax: 220,
      maxRange: 760,
      farRangeDamageMult: 0.36,
      hitIds: [],
      isCrit: false,
      inRedline: false,
      delivery: 'breach_scatter',
      ...overrides,
    });

    // 6A. fillDeliveryProjScratch forwards traveledDist, optimalRangeMax, and falloffMaxRange ?? maxRange cleanly
    const standardPellet = makeLivePellet({ traveledDist: 510, optimalRangeMax: 220, maxRange: 760 });
    const standardSnap = scene.fillDeliveryProjScratch(standardPellet, tx, ty - 510, false);
    expect(standardSnap.traveledDist).toBe(510);
    expect(standardSnap.optimalRangeMax).toBe(220);
    expect(standardSnap.falloffMaxRange).toBe(760);

    // Bankshot / relay: explicit falloffMaxRange takes precedence over extended maxRange
    const bankshotPellet = makeLivePellet({
      traveledDist: 650,
      optimalRangeMax: 220,
      falloffMaxRange: 760,
      maxRange: 1140,
    });
    const bankshotSnap = scene.fillDeliveryProjScratch(bankshotPellet, tx, ty - 650, false);
    expect(bankshotSnap.traveledDist).toBe(650);
    expect(bankshotSnap.optimalRangeMax).toBe(220);
    expect(bankshotSnap.falloffMaxRange).toBe(760);

    // 6B. Birth-frame clearance (m5-10 / m5-14) 100% preserved across spread -18..+18 deg
    for (const spreadDeg of [-18, -9, 0, 9, 18] as const) {
      const rad = -Math.PI / 2 + (spreadDeg * Math.PI) / 180;
      const dx = Math.cos(rad);
      const dy = Math.sin(rad);
      const px = tx + dx * 34;
      const py = ty + dy * 34;
      const birthPellet = makeLivePellet({
        x: px,
        y: py,
        vx: dx * 980,
        vy: dy * 980,
        traveledDist: 34,
        optimalRangeMax: 220,
        maxRange: 760,
      });
      const birthSnap = scene.fillDeliveryProjScratch(birthPellet, px, py, false);
      const spy = new StrictWebGLSpy();
      drawDeliveryProjectile(spy, birthSnap, false, 0, 250);
      const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
      let worstTurretFwd = Infinity;
      for (const t of pass1) {
        for (const [_vxPt, vyPt] of [
          [t.x0, t.y0],
          [t.x1, t.y1],
          [t.x2, t.y2],
        ] as const) {
          const tf = -(vyPt - ty);
          if (tf < worstTurretFwd) worstTurretFwd = tf;
        }
      }
      expect(
        worstTurretFwd,
        `mawbore birth spread=${spreadDeg}deg clears r=38.5 muzzle wall (${worstTurretFwd.toFixed(3)} >= 38.499)`,
      ).toBeGreaterThanOrEqual(38.5 - 1e-3);
      const birthFan = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
      expect(birthFan.color, `mawbore birth spread=${spreadDeg}deg keeps full molten 0xf2ab44`).toBe(
        SCATTER_GLOW_STEADY_HEX,
      );
    }

    // 6C. Live AshtideScene.renderWorld(1): full molten 0xf2ab44 at traveledDist=150<=220 vs cooled far ember at traveledDist=650>220
    const renderSingle = (pellet: Projectile) => {
      scene.accessibility = {
        flashEnabled: false,
        flashIntensity: 0,
        shakeEnabled: false,
        shakeIntensity: 0,
        reducedMotion: false,
      };
      scene.worldGfx = new StrictWebGLSpy();
      scene.fxGfx = new StrictWebGLSpy();
      sim.projectiles = [pellet];
      scene.renderWorld(1);
      expect(scene.fxGfx.strokePathCalls).toBe(0);
      return scene.fxGfx.triangles;
    };

    const closeY = ty - 150;
    const closeTris = renderSingle(
      makeLivePellet({ id: 9410, x: tx, y: closeY, prevX: tx, prevY: closeY + 16, traveledDist: 150 }),
    );
    const closeFan = closeTris.find((t) => t.color === SCATTER_GLOW_STEADY_HEX);
    expect(closeFan, 'renderWorld(1) close traveledDist=150 paints full molten 0xf2ab44').toBeDefined();
    expect(-minAxialOfTris([closeFan!], tx, closeY, 0, -1)).toBeCloseTo(SCATTER_FAN_REAR_PX, 4);

    const farY = ty - 650;
    const farTris = renderSingle(
      makeLivePellet({ id: 9411, x: tx, y: farY, prevX: tx, prevY: farY + 16, traveledDist: 650 }),
    );
    expect(
      farTris.some((t) => t.color === SCATTER_GLOW_STEADY_HEX),
      'renderWorld(1) far traveledDist=650 cools off full molten 0xf2ab44',
    ).toBe(false);
    // Find far fan triangle (not dark backing, not cyan core)
    const farGlowTris = farTris.filter(
      (t) =>
        t.color !== DARK_BACKING_HEX &&
        t.color !== SCATTER_CORE_STEADY_HEX &&
        Math.hypot((t.x0 + t.x1 + t.x2) / 3 - tx, (t.y0 + t.y1 + t.y2) / 3 - farY) < 30,
    );
    expect(farGlowTris.length).toBeGreaterThanOrEqual(1);
    const farFan = farGlowTris[0]!;
    const expectedFarT = (650 - 220) / (760 - 220);
    expect(-minAxialOfTris([farFan], tx, farY, 0, -1)).toBeCloseTo(
      SCATTER_FAN_REAR_PX * (1 - 0.38 * expectedFarT),
      4,
    );

    // Extreme far traveledDist=760 hits exact SCATTER_GLOW_FAR_STEADY_HEX (0xe0a674)
    const maxFarY = ty - 760;
    const maxFarTris = renderSingle(
      makeLivePellet({ id: 9412, x: tx, y: maxFarY, prevX: tx, prevY: maxFarY + 16, traveledDist: 760 }),
    );
    const maxFarFan = maxFarTris.find((t) => t.color === SCATTER_GLOW_FAR_STEADY_HEX);
    expect(maxFarFan, 'renderWorld(1) traveledDist=760 paints exact cooled 0xe0a674').toBeDefined();
    expect(-minAxialOfTris([maxFarFan!], tx, maxFarY, 0, -1)).toBeCloseTo(SCATTER_FAN_REAR_PX * 0.62, 4);

    // Dynamic #32 choke-bore in live renderWorld(1): optimalRangeMax=345 keeps traveledDist=300 full molten 0xf2ab44
    const chokeCloseY = ty - 300;
    const chokeCloseTris = renderSingle(
      makeLivePellet({
        id: 9413,
        x: tx,
        y: chokeCloseY,
        prevX: tx,
        prevY: chokeCloseY + 16,
        traveledDist: 300,
        optimalRangeMax: 345,
        maxRange: 760,
      }),
    );
    const chokeCloseFan = chokeCloseTris.find((t) => t.color === SCATTER_GLOW_STEADY_HEX);
    expect(chokeCloseFan, 'renderWorld(1) #32 choke-bore traveledDist=300<=345 stays full molten 0xf2ab44').toBeDefined();
    expect(-minAxialOfTris([chokeCloseFan!], tx, chokeCloseY, 0, -1)).toBeCloseTo(SCATTER_FAN_REAR_PX, 4);

    // 6D. Multi-pellet renderWorld(1) (1 close + 1 far -> splitScatterForeground 'glow' then 'core')
    scene.accessibility = {
      flashEnabled: false,
      flashIntensity: 0,
      shakeEnabled: false,
      shakeIntensity: 0,
      reducedMotion: false,
    };
    scene.worldGfx = new StrictWebGLSpy();
    scene.fxGfx = new StrictWebGLSpy();
    sim.projectiles = [
      makeLivePellet({ id: 9420, x: tx - 30, y: ty - 150, prevX: tx - 30, prevY: ty - 134, traveledDist: 150 }),
      makeLivePellet({ id: 9421, x: tx + 30, y: ty - 760, prevX: tx + 30, prevY: ty - 744, traveledDist: 760 }),
    ];
    scene.renderWorld(1);
    expect(scene.fxGfx.strokePathCalls).toBe(0);
    const multiCloseGlow = scene.fxGfx.triangles.filter((t) => t.color === SCATTER_GLOW_STEADY_HEX);
    const multiFarGlow = scene.fxGfx.triangles.filter((t) => t.color === SCATTER_GLOW_FAR_STEADY_HEX);
    const multiCores = scene.fxGfx.triangles.filter((t) => t.color === SCATTER_CORE_STEADY_HEX);
    expect(multiCloseGlow.length).toBe(3); // fan + s1 + s2
    expect(multiFarGlow.length).toBe(3); // fan + s1 + s2
    expect(multiCores.length).toBe(4); // 2 pellets x 2 core tris
    // All ember glows paint strictly before all tungsten-cyan cores
    const maxGlowOrder = Math.max(...multiCloseGlow.map((t) => t.order), ...multiFarGlow.map((t) => t.order));
    const minCoreOrder = Math.min(...multiCores.map((t) => t.order));
    expect(maxGlowOrder).toBeLessThan(minCoreOrder);

    // 6E. [Audit R44 M5-24-2 + R45-3 P2] falloffMaxRange <= 0 / NaN / -Inf falls back to p.maxRange,
    // while +Infinity propagates and fails closed (falloffT = 0) matching sim (cardsExpansion.ts:8316-8330)
    for (const badFalloffMax of [0, -10, Number.NaN, Number.NEGATIVE_INFINITY] as const) {
      const fallbackSnap = scene.fillDeliveryProjScratch(
        makeLivePellet({
          id: 9430,
          x: tx,
          y: ty - 650,
          traveledDist: 650,
          optimalRangeMax: 220,
          falloffMaxRange: badFalloffMax,
          maxRange: 760,
          farRangeDamageMult: 0.36,
        }),
        tx,
        ty - 650,
        false,
      );
      expect(
        fallbackSnap.falloffMaxRange,
        `fillDeliveryProjScratch falloffMaxRange=${String(badFalloffMax)} falls back to maxRange=760`,
      ).toBe(760);
      const fallbackSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(fallbackSpy, fallbackSnap, false, 0, 250);
      const fallbackGlow = fallbackSpy.triangles.find(
        (t) => t.color !== DARK_BACKING_HEX && t.color !== SCATTER_CORE_STEADY_HEX,
      );
      expect(fallbackGlow, `falloffMaxRange=${String(badFalloffMax)} draws cooled far glow`).toBeDefined();
      expect(
        fallbackGlow!.color,
        `falloffMaxRange=${String(badFalloffMax)} does not stay falsely stuck at molten 0xf2ab44`,
      ).not.toBe(SCATTER_GLOW_STEADY_HEX);
    }

    // [Audit R45-3 P2] falloffMaxRange === +Infinity fails closed (sim returns 1.0 -> renderer MUST stay molten falloffT=0)
    {
      const infPellet = makeLivePellet({
        id: 9431,
        x: tx,
        y: ty - 650,
        traveledDist: 650,
        optimalRangeMax: 220,
        falloffMaxRange: Number.POSITIVE_INFINITY,
        maxRange: 760,
        farRangeDamageMult: 0.36,
      });
      expect(computeProjectileRangeFalloffMultAtDist(infPellet, 650), 'sim fail-closes +Infinity to 1').toBe(1);
      const infSnap = scene.fillDeliveryProjScratch(infPellet, tx, ty - 650, false);
      const infSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(infSpy, infSnap, false, 0, 250);
      const infFan = infSpy.triangles.find(
        (t) => t.color !== DARK_BACKING_HEX && t.color !== SCATTER_CORE_STEADY_HEX,
      );
      expect(infFan, '+Infinity falloffMaxRange paints molten fan').toBeDefined();
      expect(infFan!.color, '+Infinity falloffMaxRange fails closed to molten 0xf2ab44 matching sim').toBe(
        SCATTER_GLOW_STEADY_HEX,
      );
      expect(-minAxialOfTris([infFan!], infSnap.x, infSnap.y, 0, -1)).toBeCloseTo(SCATTER_FAN_REAR_PX, 4);
    }

    // [Audit R45-3 P2] optimalRangeMax === 0 linearly tapers from dist=0 to falloffMaxRange matching sim (cardsExpansion.ts:8333)
    {
      const zeroOptPellet = makeLivePellet({
        id: 9432,
        x: tx,
        y: ty - 380,
        traveledDist: 380,
        optimalRangeMax: 0,
        maxRange: 760,
        farRangeDamageMult: 0.36,
      });
      expect(computeProjectileRangeFalloffMultAtDist(zeroOptPellet, 380), 'sim attenuates opt=0 at 380/760').toBeCloseTo(
        0.68,
        6,
      );
      const zeroOptSnap = scene.fillDeliveryProjScratch(zeroOptPellet, tx, ty - 380, false);
      const zeroOptSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(zeroOptSpy, zeroOptSnap, false, 0, 250);
      const zeroOptFan = zeroOptSpy.triangles.find(
        (t) => t.color !== DARK_BACKING_HEX && t.color !== SCATTER_CORE_STEADY_HEX,
      );
      expect(zeroOptFan, 'opt=0 draws cooled fan').toBeDefined();
      expect(zeroOptFan!.color, 'opt=0 cools past molten 0xf2ab44').not.toBe(SCATTER_GLOW_STEADY_HEX);
      expect(-minAxialOfTris([zeroOptFan!], zeroOptSnap.x, zeroOptSnap.y, 0, -1)).toBeCloseTo(
        SCATTER_FAN_REAR_PX * (1 - 0.38 * 0.5),
        4,
      );
    }

    // 6G. [Audit R45-1 P1] bouncedCount !== 0 and farRangeDamageMult >= 1 / undefined / NaN MUST NOT cool or taper (sim mult === 1)
    for (const [label, patch] of [
      ['bouncedCount=1', { bouncedCount: 1, farRangeDamageMult: 0.36 }],
      ['farRangeDamageMult=1.0', { bouncedCount: 0, farRangeDamageMult: 1.0 }],
      ['farRangeDamageMult=1.2', { bouncedCount: 0, farRangeDamageMult: 1.2 }],
      ['farRangeDamageMult=undefined', { bouncedCount: 0, farRangeDamageMult: undefined }],
      ['farRangeDamageMult=NaN', { bouncedCount: 0, farRangeDamageMult: Number.NaN }],
    ] as ReadonlyArray<readonly [string, Partial<Projectile>]>) {
      const noFalloffPellet = makeLivePellet({
        id: 9435,
        x: tx,
        y: ty - 650,
        traveledDist: 650,
        optimalRangeMax: 220,
        maxRange: 760,
        ...patch,
      });
      expect(
        computeProjectileRangeFalloffMultAtDist(noFalloffPellet, 650),
        `sim returns 1.0 for ${label}`,
      ).toBe(1);
      const noFalloffSnap = scene.fillDeliveryProjScratch(noFalloffPellet, tx, ty - 650, false);
      const noFalloffSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(noFalloffSpy, noFalloffSnap, false, 0, 250);
      const noFalloffFan = noFalloffSpy.triangles.find(
        (t) => t.color !== DARK_BACKING_HEX && t.color !== SCATTER_CORE_STEADY_HEX,
      );
      expect(noFalloffFan, `${label} paints molten fan`).toBeDefined();
      expect(noFalloffFan!.color, `${label} stays full molten 0xf2ab44 matching sim mult=1`).toBe(
        SCATTER_GLOW_STEADY_HEX,
      );
      expect(-minAxialOfTris([noFalloffFan!], noFalloffSnap.x, noFalloffSnap.y, 0, -1)).toBeCloseTo(
        SCATTER_FAN_REAR_PX,
        4,
      );
    }

    // 6F. [Audit R44] Simultaneous muzzleTailClampDist + falloffT > 0 via fillDeliveryProjScratch (optimalRangeMax=20, fwd=34..60)
    for (const inRedline of [false, true] as const) {
      let prevFanRear = -1;
      for (const fwd of [34, 38, 44, 52, 60] as const) {
        const py = ty - fwd;
        const simClampSnap = scene.fillDeliveryProjScratch(
          makeLivePellet({
            id: 9440,
            x: tx,
            y: py,
            traveledDist: fwd,
            optimalRangeMax: 20,
            maxRange: 760,
            inRedline,
          }),
          tx,
          py,
          inRedline,
        );
        expect(simClampSnap.muzzleTailClampDist, `fwd=${fwd} red=${inRedline} has muzzleTailClampDist`).toBeDefined();
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(spy, simClampSnap, true, 1.0, 250);
        const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
        let worstTurretFwd = Infinity;
        for (const t of pass1) {
          for (const [, vyPt] of [
            [t.x0, t.y0],
            [t.x1, t.y1],
            [t.x2, t.y2],
          ] as const) {
            const tf = ty - vyPt;
            if (tf < worstTurretFwd) worstTurretFwd = tf;
          }
        }
        expect(
          worstTurretFwd,
          `simultaneous clamp+falloff fwd=${fwd} red=${inRedline}: clears r=38.5 barrel`,
        ).toBeGreaterThanOrEqual(38.5 - 1e-3);
        const fgFan = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
        const fanRear = -minAxialOfTris([fgFan], simClampSnap.x, simClampSnap.y, 0, -1);
        const expectedFt = (fwd - 20) / (760 - 20);
        const expectedTargetRear = SCATTER_FAN_REAR_PX * (1 - 0.38 * expectedFt);
        const expectedClampedRear = Math.max(0, simClampSnap.muzzleTailClampDist! - 1.2);
        expect(
          fanRear,
          `fwd=${fwd} red=${inRedline} matches exact min(targetFanRear, clampedFanRear)`,
        ).toBeCloseTo(Math.min(expectedTargetRear, expectedClampedRear), 3);
        // C0 continuity across 0.02px perturbation under simultaneous clamp + falloff
        const pyPlus = ty - (fwd + 0.02);
        const snapPlus = scene.fillDeliveryProjScratch(
          makeLivePellet({
            id: 9440,
            x: tx,
            y: pyPlus,
            traveledDist: fwd + 0.02,
            optimalRangeMax: 20,
            maxRange: 760,
            inRedline,
          }),
          tx,
          pyPlus,
          inRedline,
        );
        const spyPlus = new StrictWebGLSpy();
        drawDeliveryProjectile(spyPlus, snapPlus, true, 1.0, 250);
        const fgFanPlus = spyPlus.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
        const fanRearPlus = -minAxialOfTris([fgFanPlus], snapPlus.x, snapPlus.y, 0, -1);
        expect(
          Math.abs(fanRearPlus - fanRear),
          `fwd=${fwd}->${fwd + 0.02} red=${inRedline} C0 smooth under simultaneous clamp+falloff`,
        ).toBeLessThanOrEqual(0.05);
        prevFanRear = fanRear;
      }
      expect(prevFanRear).toBeGreaterThan(0);
    }

    // 6H. [Audit R48-3 P2] Multi-pellet breach_scatter (15 pellets: 5 birth-clamped + 10 clear near/far, splitScatterForeground)
    // MUST resolve getProjectilePos & fillDeliveryProjScratch ONCE per pellet per frame (15 calls, NOT 45 = 3x across
    // backing/glow/core), with exact triangle-count & painter's-order parity vs uncached direct drawDeliveryProjectile!
    {
      const birthPellets: Projectile[] = [];
      for (let i = 0; i < 15; i += 1) {
        const ang = -Math.PI / 2 + (((i - 7) * 2.4) * Math.PI) / 180;
        const fwd = i < 5 ? 36 + i * 2 : 160 + (i - 5) * 35;
        const px = tx + Math.cos(ang) * fwd;
        const py = ty + Math.sin(ang) * fwd;
        birthPellets.push(
          makeLivePellet({
            id: 9500 + i,
            x: px,
            y: py,
            prevX: tx + Math.cos(ang) * (fwd - 4),
            prevY: ty + Math.sin(ang) * (fwd - 4),
            vx: Math.cos(ang) * 980,
            vy: Math.sin(ang) * 980,
            traveledDist: i < 8 ? fwd : 760,
            optimalRangeMax: 220,
            maxRange: 760,
            farRangeDamageMult: 0.36,
            inRedline: (i & 1) === 1,
          }),
        );
      }
      scene.accessibility = {
        flashEnabled: false,
        flashIntensity: 0,
        shakeEnabled: false,
        shakeIntensity: 0,
        reducedMotion: false,
      };
      sim.projectiles = birthPellets;
      // Compute exact uncached reference triangle counts directly via fillDeliveryProjScratch + drawDeliveryProjectile
      const refGfx = new StrictWebGLSpy();
      for (const p of birthPellets) {
        const snap = scene.fillDeliveryProjScratch(p, p.x, p.y, p.inRedline === true);
        drawDeliveryProjectile(refGfx, snap, false, 0, 250, CLIP_BOUNDS, undefined, false, 'foreground', 'glow');
      }
      const refNearGlowCount = refGfx.triangles.filter((t) => t.color === SCATTER_GLOW_STEADY_HEX).length;
      const refFarGlowCount = refGfx.triangles.filter((t) => t.color === SCATTER_GLOW_FAR_STEADY_HEX).length;
      expect(refNearGlowCount, 'reference 8 near pellets emit >= 8 near glow tris (incl. birth-clamped)').toBeGreaterThanOrEqual(8);
      expect(refFarGlowCount, 'reference 7 far pellets emit exact 21 far cooled glow tris').toBe(21);

      scene.worldGfx = new StrictWebGLSpy();
      scene.fxGfx = new StrictWebGLSpy();
      const fillSpy = vi.spyOn(
        scene as unknown as { fillDeliveryProjScratch: (...args: unknown[]) => unknown },
        'fillDeliveryProjScratch',
      );
      const posSpy = vi.spyOn(
        (scene as unknown as { renderInterp: { getProjectilePos: (...args: unknown[]) => unknown } }).renderInterp,
        'getProjectilePos',
      );
      scene.renderWorld(1);
      expect(fillSpy.mock.calls.length, '15 scatter pellets call fillDeliveryProjScratch once per pellet (not 45x)').toBe(15);
      expect(posSpy.mock.calls.length, '15 scatter pellets call getProjectilePos once per pellet (not 45x)').toBe(15);
      expect(scene.fxGfx.strokePathCalls).toBe(0);
      // All 15 pellets match exact uncached near/far glow counts & emit 30 cyan diamond cores strictly after all glows
      const cores = scene.fxGfx.triangles.filter((t) => t.color === SCATTER_CORE_STEADY_HEX);
      const nearGlows = scene.fxGfx.triangles.filter((t) => t.color === SCATTER_GLOW_STEADY_HEX);
      const farGlows = scene.fxGfx.triangles.filter((t) => t.color === SCATTER_GLOW_FAR_STEADY_HEX);
      expect(cores.length, '15 scatter pellets emit 30 cyan diamond core tris').toBe(30);
      expect(nearGlows.length, 'near glow tris match uncached reference exactly (incl. muzzleTailClampDist)').toBe(refNearGlowCount);
      expect(farGlows.length, 'far glow tris match uncached reference exactly').toBe(refFarGlowCount);
      expect(
        Math.max(...nearGlows.map((t) => t.order), ...farGlows.map((t) => t.order)),
        'all scatter glow tris paint strictly before all 30 cyan core tris',
      ).toBeLessThan(Math.min(...cores.map((t) => t.order)));
      fillSpy.mockRestore();
      posSpy.mockRestore();
    }
  });

  it('7. [Audit R44 M5-24-1 P2] real stepSim mawbore end-to-end (baseline optimalRangeMax=220 and #32 choke-bore-sabot optimalRangeMax=345) transitions smoothly from molten to cooled & tapered on fxGfx', () => {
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
    const makeDecoyAsher = (id: number, x: number, y: number): Asher =>
      ({
        id,
        kind: 'ash-runner',
        archetype: 'fast',
        x,
        y,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: 50000,
        maxHp: 50000,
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

    const runRealMawboreVolley = (withChokeBore: boolean) => {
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
        renderWorld: (alpha: number) => void;
      };

      const sim = createSimState(withChokeBore ? 5243 : 5242, {
        turretSpec: turretDefToSimSpec(TURRET_BY_ID.mawbore),
      });
      if (withChokeBore) {
        expect(
          applyUpgradeCard(sim, 'chassis-choke-bore-sabot', ALL_UPGRADE_CARDS),
          'applyUpgradeCard(#32 chassis-choke-bore-sabot) succeeds',
        ).toBe(true);
      }
      sim.phase = 'combat';
      sim.turret.x = 270;
      sim.turret.y = 860;
      sim.turret.aimAngle = -Math.PI / 2;
      sim.turret.heat = 0;
      sim.turret.inRedlineZone = false;
      sim.turret.overheated = false;
      sim.turret.fireCooldown = 0;
      sim.ashers.length = 0;
      // Keep 1 off-axis stationary decoy so combat stays active while pellets fly downrange unobstructed
      sim.ashers.push(makeDecoyAsher(9500, 520, 120));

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
      scene.accessibility = {
        flashEnabled: false,
        flashIntensity: 0,
        shakeEnabled: false,
        shakeIntensity: 0,
        reducedMotion: false,
      };

      const expectedOpt = withChokeBore ? 345 : 220;
      expect(sim.turret.spec.optimalRangeMax, `withChokeBore=${withChokeBore} spec.optimalRangeMax`).toBe(expectedOpt);

      let sawCloseWindow = false;
      let sawMidWindow = false;
      let sawFarWindow = false;
      let closeMoltenCount = 0;
      let closeCooledCount = 0;
      let midMoltenCount = 0;
      let midCooledCount = 0;
      let farMoltenCount = 0;
      let farCooledCount = 0;
      let farMaxRearLen = 0;

      for (let step = 0; step < 60; step += 1) {
        stepSim(sim, { aimX: 270, aimY: 100, holdFire: step === 0 });
        const pellets = sim.projectiles.filter((p) => p.delivery === 'breach_scatter');
        if (pellets.length === 0) {
          if (sawFarWindow) break;
          continue;
        }
        expect(pellets[0]!.optimalRangeMax, `step=${step} live projectile optimalRangeMax`).toBe(expectedOpt);
        expect(pellets[0]!.maxRange, `step=${step} live projectile maxRange`).toBe(760);

        const dist = pellets[0]!.traveledDist ?? 0;
        const isClose = !sawCloseWindow && dist >= 100 && dist <= 180;
        const isMid = !sawMidWindow && dist >= 285 && dist <= 330;
        const isFar = !sawFarWindow && dist >= 640 && dist <= 755;
        if (!isClose && !isMid && !isFar) continue;

        scene.worldGfx = new StrictWebGLSpy();
        scene.fxGfx = new StrictWebGLSpy();
        scene.renderWorld(1);
        expect(scene.fxGfx.strokePathCalls, `withChokeBore=${withChokeBore} step=${step} 0 strokePath`).toBe(0);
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
          `withChokeBore=${withChokeBore} step=${step} all vertices finite`,
        ).toBe(true);

        const pelletTris = scene.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return pellets.some((p) => Math.hypot(cx - p.x, cy - p.y) < 30);
        });
        const glowTris = pelletTris.filter(
          (t) => t.color !== DARK_BACKING_HEX && t.color !== SCATTER_CORE_STEADY_HEX && t.alpha >= 0.65,
        );
        const moltenTris = glowTris.filter((t) => t.color === SCATTER_GLOW_STEADY_HEX);
        const cooledTris = glowTris.filter((t) => t.color !== SCATTER_GLOW_STEADY_HEX);

        if (isClose) {
          sawCloseWindow = true;
          closeMoltenCount = moltenTris.length;
          closeCooledCount = cooledTris.length;
        } else if (isMid) {
          sawMidWindow = true;
          midMoltenCount = moltenTris.length;
          midCooledCount = cooledTris.length;
        } else if (isFar) {
          sawFarWindow = true;
          farMoltenCount = moltenTris.length;
          farCooledCount = cooledTris.length;
          // Measure fan rear length of the center pellet from its rendered cooled glow tris
          const centerPellet = pellets.reduce((best, p) =>
            Math.abs(p.x - 270) < Math.abs(best.x - 270) ? p : best,
          );
          const spd = Math.hypot(centerPellet.vx, centerPellet.vy);
          const dx = centerPellet.vx / spd;
          const dy = centerPellet.vy / spd;
          // splitScatterForeground emits exact 3 glow tris [fan, s1, s2] per pellet in sim.projectiles order
          expect(cooledTris.length, `withChokeBore=${withChokeBore} far volley emits 5x3=15 glow tris`).toBe(
            pellets.length * 3,
          );
          const centerIdx = pellets.indexOf(centerPellet);
          const centerFanTri = cooledTris[centerIdx * 3]!;
          const centerDist = centerPellet.traveledDist ?? 0;
          const expectedFarFt = Math.min(1, Math.max(0, (centerDist - expectedOpt) / (760 - expectedOpt)));
          farMaxRearLen = -minAxialOfTris([centerFanTri], centerPellet.x, centerPellet.y, dx, dy);
          expect(
            farMaxRearLen,
            `withChokeBore=${withChokeBore} far center fan matches exact SCATTER_FAN_REAR_PX*(1-0.38*falloffT)`,
          ).toBeCloseTo(SCATTER_FAN_REAR_PX * (1 - 0.38 * expectedFarFt), 3);
        }
      }

      return {
        sawCloseWindow,
        sawMidWindow,
        sawFarWindow,
        closeMoltenCount,
        closeCooledCount,
        midMoltenCount,
        midCooledCount,
        farMoltenCount,
        farCooledCount,
        farMaxRearLen,
      };
    };

    // Baseline mawbore (optimalRangeMax=220): molten at <=180, ALREADY cooled at 285..330, strongly cooled+tapered at >=640
    const base = runRealMawboreVolley(false);
    expect(base.sawCloseWindow && base.sawMidWindow && base.sawFarWindow, 'baseline stepped through close/mid/far windows').toBe(true);
    expect(base.closeMoltenCount, 'baseline close (<=180px): all 5x3=15 glow tris exact molten 0xf2ab44').toBe(15);
    expect(base.closeCooledCount, 'baseline close (<=180px): 0 cooled glow tris').toBe(0);
    expect(base.midMoltenCount, 'baseline mid (285..330px > 220): 0 molten tris').toBe(0);
    expect(base.midCooledCount, 'baseline mid (285..330px > 220): all 15 glow tris cooled').toBe(15);
    expect(base.farMoltenCount, 'baseline far (>=640px): 0 molten tris').toBe(0);
    expect(base.farCooledCount, 'baseline far (>=640px): all 15 glow tris cooled').toBe(15);
    expect(base.farMaxRearLen, 'baseline far (>=640px): rear fan visibly tapered (< 0.78x)').toBeLessThan(
      SCATTER_FAN_REAR_PX * 0.78,
    );

    // #32 chassis-choke-bore-sabot (optimalRangeMax=345): stays FULL molten at 285..330px, cools & tapers cleanly by >=640px!
    const choke = runRealMawboreVolley(true);
    expect(choke.sawCloseWindow && choke.sawMidWindow && choke.sawFarWindow, '#32 choke-bore stepped through close/mid/far windows').toBe(true);
    expect(choke.closeMoltenCount, '#32 close (<=180px): all 15 glow tris exact molten 0xf2ab44').toBe(15);
    expect(choke.midMoltenCount, '#32 mid (285..330px <= 345): stays FULL molten 0xf2ab44').toBe(15);
    expect(choke.midCooledCount, '#32 mid (285..330px <= 345): 0 cooled tris').toBe(0);
    expect(choke.farMoltenCount, '#32 far (>=640px > 345): 0 molten tris').toBe(0);
    expect(choke.farCooledCount, '#32 far (>=640px > 345): all 15 glow tris cooled').toBe(15);
    expect(choke.farMaxRearLen, '#32 far (>=640px): rear fan visibly tapered (< 0.80x)').toBeLessThan(
      SCATTER_FAN_REAR_PX * 0.8,
    );

    // [Audit R45-1 P1] Real stepSim #05 ballistics-ricochet-edge bounced pellet (bouncedCount>=1, traveledDist>220) stays full molten 0xf2ab44!
    {
      const sceneB = new AshtideScene() as unknown as {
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
        renderWorld: (alpha: number) => void;
      };
      const simB = createSimState(5248, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.mawbore) });
      expect(
        applyUpgradeCard(simB, 'ballistics-ricochet-edge', ALL_UPGRADE_CARDS),
        'applyUpgradeCard(#05 ballistics-ricochet-edge) succeeds on mawbore',
      ).toBe(true);
      simB.phase = 'combat';
      simB.turret.x = 270;
      simB.turret.y = 860;
      simB.turret.aimAngle = -Math.PI / 2;
      simB.turret.heat = 0;
      simB.turret.inRedlineZone = false;
      simB.turret.overheated = false;
      simB.turret.fireCooldown = 0;
      simB.ashers.length = 0;
      // 3 inline targets so mawbore (pierce=2) pierces #1 & #2 then ricochets off #3 (y=540, dist=320px > 220px) toward side neighbor (330, 520)
      simB.ashers.push(makeDecoyAsher(9550, 270, 620));
      simB.ashers.push(makeDecoyAsher(9551, 270, 580));
      simB.ashers.push(makeDecoyAsher(9552, 270, 540));
      simB.ashers.push(makeDecoyAsher(9553, 330, 520));

      sceneB.sim = simB;
      sceneB.worldGfx = new StrictWebGLSpy();
      sceneB.fxGfx = new StrictWebGLSpy();
      sceneB.hudGfx = new StrictWebGLSpy();
      sceneB.overlayGfx = new StrictWebGLSpy();
      sceneB.damageNumberPool = new DamageNumberPool();
      sceneB.damageNumberRenderer = { render: () => {} };
      sceneB.overheatReticleLabel = makeLabel();
      sceneB.sweepCalloutLabel = makeLabel();
      sceneB.onboardingHintLabel = makeLabel();
      sceneB.accessibility = {
        flashEnabled: false,
        flashIntensity: 0,
        shakeEnabled: false,
        shakeIntensity: 0,
        reducedMotion: false,
      };

      let sawBouncedBeyondOpt = false;
      for (let step = 0; step < 40; step += 1) {
        stepSim(simB, { aimX: 270, aimY: 100, holdFire: step === 0 });
        const bouncedFar = simB.projectiles.filter(
          (p) => p.delivery === 'breach_scatter' && p.bouncedCount >= 1 && (p.traveledDist ?? 0) > 220,
        );
        if (bouncedFar.length === 0) continue;
        sawBouncedBeyondOpt = true;
        for (const p of bouncedFar) {
          expect(computeProjectileRangeFalloffMultAtDist(p, p.traveledDist ?? 0), 'sim mult === 1 after bounce').toBe(1);
        }
        simB.projectiles = bouncedFar;
        sceneB.worldGfx = new StrictWebGLSpy();
        sceneB.fxGfx = new StrictWebGLSpy();
        sceneB.renderWorld(1);
        const pelletGlowTris = sceneB.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return (
            t.color !== DARK_BACKING_HEX &&
            t.color !== SCATTER_CORE_STEADY_HEX &&
            t.alpha >= 0.65 &&
            bouncedFar.some((p) => Math.hypot(cx - p.x, cy - p.y) < 30)
          );
        });
        expect(pelletGlowTris.length, 'bounced pellets emit 3 glow tris each').toBe(bouncedFar.length * 3);
        expect(
          pelletGlowTris.every((t) => t.color === SCATTER_GLOW_STEADY_HEX),
          'real stepSim #05 bounced mawbore pellets (>220px) stay full molten 0xf2ab44',
        ).toBe(true);
        break;
      }
      expect(sawBouncedBeyondOpt, 'real stepSim #05 ricochet bounced pellet traveled > 220px').toBe(true);
    }
  });
});
