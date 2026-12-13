import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  drawDeliveryProjectile,
  getTurretMuzzleTipAxial,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import { createSimState } from '../src/sim/engine.ts';
import { DEFAULT_TURRET_SPEC } from '../src/sim/constants.ts';
import type { Projectile, SimState } from '../src/sim/types.ts';

const DARK_BACKING_HEX = 0x0d1015;
const SCATTER_DIAMOND_BACK_EXTEND_PX = (1.2 * Math.hypot(0.95, 0.85)) / 0.85;
const SCATTER_S1_BACKING_REAR_PX = 8.5 + 3.0 + 1.2; // 12.7
const SCATTER_S2_BACKING_REAR_PX = 11.5 + 2.8 + 1.2; // 15.5
const SCATTER_FAN_BACKING_REAR_PX = 16 + 1.2; // 17.2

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

class StrictWebGLSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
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
    this.forbiddenCalls.length = 0;
    this.strokePathCalls = 0;
    this.seq = 0;
    return this;
  }
}

class StrictCanvas2DSpy {
  readonly polys: Array<{ color: number; alpha: number; points: Array<readonly [number, number]> }> = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private pts: Array<readonly [number, number]> = [];

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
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
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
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
  const render = () => {
    flushed.length = 0;
    pipeline.vertexCount = 0;
    pipeline.currentBatch = null;
    (gfx.renderWebGL as (r: typeof renderer, s: unknown, c: typeof camera) => void)(renderer, gfx, camera);
    pipeline.flush();
    let total = 0;
    for (const chunk of flushed) total += chunk.vertexCount;
    const outF32 = new Float32Array(total * 7);
    const outU32 = new Uint32Array(total * 7);
    let off = 0;
    for (const chunk of flushed) {
      outF32.set(chunk.f32, off);
      outU32.set(chunk.u32, off);
      off += chunk.vertexCount * 7;
    }
    return { f32: outF32, u32: outU32, vertexCount: total };
  };
  return { gfx: gfx as unknown as GraphicsLike, counters, render };
}

function unitDir(vx: number, vy: number): { dirX: number; dirY: number } {
  const s = Math.hypot(vx, vy);
  return s > 1e-4 ? { dirX: vx / s, dirY: vy / s } : { dirX: 0, dirY: -1 };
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
    const a0 = (t.x0 - px) * dirX + (t.y0 - py) * dirY;
    const a1 = (t.x1 - px) * dirX + (t.y1 - py) * dirY;
    const a2 = (t.x2 - px) * dirX + (t.y2 - py) * dirY;
    const m = Math.min(a0, a1, a2);
    if (m < minAx) minAx = m;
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
    const l0 = Math.abs((t.x0 - px) * perpX + (t.y0 - py) * perpY);
    const l1 = Math.abs((t.x1 - px) * perpX + (t.y1 - py) * perpY);
    const l2 = Math.abs((t.x2 - px) * perpX + (t.y2 - py) * perpY);
    const m = Math.max(l0, l1, l2);
    if (m > maxLat) maxLat = m;
  }
  return maxLat;
}

function stripOrder(tris: readonly RecordedTri[]): Array<Omit<RecordedTri, 'order'>> {
  return tris.map(({ order: _order, ...rest }) => rest);
}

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

describe('[M5-10] breach_scatter (mawbore) birth-frame & muzzle-tail clearance', () => {
  const PX = 270;
  const PY = 500;
  const HEADINGS = [
    ['straight-up', 0, -980],
    ['angled-left-18', -980 * Math.sin((18 * Math.PI) / 180), -980 * Math.cos((18 * Math.PI) / 180)],
    ['angled-right-18', 980 * Math.sin((18 * Math.PI) / 180), -980 * Math.cos((18 * Math.PI) / 180)],
    ['horizontal', 980, 0],
  ] as const;

  it('1. unclamped (undefined, NaN, ±Infinity, 17.5, 40, 1e155, 1e308) stays 100% bit-for-bit identical to legacy across all headings & radii', () => {
    expect(getTurretMuzzleTipAxial('breach_scatter', 0)).toBeCloseTo(37.6, 5);

    for (const [hLabel, vx, vy] of HEADINGS) {
      for (const radius of [4, 6] as const) {
        for (const inRedline of [false, true] as const) {
          for (const isCrit of [false, true] as const) {
            const baseProj: DeliveryProjectileSnapshot = {
              x: PX,
              y: PY,
              vx,
              vy,
              radius,
              delivery: 'breach_scatter',
              inRedline,
              isCrit,
            };
            const baseSpy = new StrictWebGLSpy();
            drawDeliveryProjectile(baseSpy, baseProj, true, 0.5, 250);
            expect(baseSpy.triangles.length, `${hLabel} r=${radius} emits 5 backing + 5 fg tris`).toBe(10);
            expect(baseSpy.strokePathCalls).toBe(0);
            expect(baseSpy.forbiddenCalls).toEqual([]);

            for (const equiv of [undefined, Number.NaN, Infinity, -Infinity, 17.5, 40, 1e155, 1e308] as const) {
              const spy = new StrictWebGLSpy();
              drawDeliveryProjectile(spy, { ...baseProj, muzzleTailClampDist: equiv }, true, 0.5, 250);
              expect(spy.triangles, `${hLabel} r=${radius} equiv=${String(equiv)}`).toEqual(baseSpy.triangles);
            }
          }
        }
      }
    }
  });

  it('2. full clampDist sweep across 4 headings & radii 4, 6, 1092, 2048 proves 0.00px rear overhang, no lateral miter spike, monotonic C0 growth, exact splinter gating, split passMode, clipBounds, Canvas2D & fastGraphicsBatch parity', () => {
    for (const [hLabel, vx, vy] of HEADINGS) {
      const { dirX, dirY } = unitDir(vx, vy);
      for (const radius of [4, 6] as const) {
        const shardR = Math.max(4.5, radius * 0.95);
        const diamBackLimit = shardR * 0.95 + SCATTER_DIAMOND_BACK_EXTEND_PX;
        const baseProj: DeliveryProjectileSnapshot = {
          x: PX,
          y: PY,
          vx,
          vy,
          radius,
          delivery: 'breach_scatter',
          inRedline: true,
          isCrit: true,
        };
        const baseSpy = new StrictWebGLSpy();
        drawDeliveryProjectile(baseSpy, baseProj, true, 0.5, 250);
        const baseBk = baseSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
        const baseFg = baseSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        const unclampedMaxLat = maxLateralOfTris(baseBk, PX, PY, dirX, dirY);
        // Primary diamond Pass-1 triangles are baseBk[1..2], Pass-2 triangles are baseFg[1..2]
        const baseDiamBk = stripOrder(baseBk.slice(1, 3));
        const baseDiamFg = stripOrder(baseFg.slice(1, 3));

        let prevFanRear = -Infinity;
        let prevFanMaxLat = -Infinity;
        for (let clampDist = 0; clampDist <= 20; clampDist += 0.5) {
          const spy = new StrictWebGLSpy();
          drawDeliveryProjectile(spy, { ...baseProj, muzzleTailClampDist: clampDist }, true, 0.5, 250);
          expect(spy.strokePathCalls).toBe(0);
          expect(spy.forbiddenCalls).toEqual([]);

          const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const pass2 = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          const effectiveClamp = Math.max(diamBackLimit, clampDist);
          const expectS1 = effectiveClamp >= SCATTER_S1_BACKING_REAR_PX;
          const expectS2 = effectiveClamp >= SCATTER_S2_BACKING_REAR_PX;
          const expectedCount = 3 + (expectS1 ? 1 : 0) + (expectS2 ? 1 : 0);

          // Exact Pass-1 & Pass-2 splinter count parity (zero orphan backing or unbacked splinter)
          expect(pass1.length, `${hLabel} r=${radius} clamp=${clampDist} Pass-1 tri count`).toBe(expectedCount);
          expect(pass2.length, `${hLabel} r=${radius} clamp=${clampDist} Pass-2 tri count`).toBe(expectedCount);
          // Strict Pass-1 < Pass-2 ordering
          expect(Math.max(...pass1.map((t) => t.order))).toBeLessThan(Math.min(...pass2.map((t) => t.order)));

          // Primary diamond is NEVER distorted in Pass-1 or Pass-2
          expect(stripOrder(pass1.slice(1, 3)), `${hLabel} r=${radius} clamp=${clampDist} diamond Pass-1 unchanged`).toEqual(baseDiamBk);
          expect(stripOrder(pass2.slice(1, 3)), `${hLabel} r=${radius} clamp=${clampDist} diamond Pass-2 unchanged`).toEqual(baseDiamFg);

          // 0.00px rear overhang past -effectiveClamp in BOTH Pass-1 and Pass-2
          const minPass1 = minAxialOfTris(pass1, PX, PY, dirX, dirY);
          const minPass2 = minAxialOfTris(pass2, PX, PY, dirX, dirY);
          expect(
            minPass1,
            `${hLabel} r=${radius} clamp=${clampDist} Pass-1 rear >= -${effectiveClamp.toFixed(4)}`,
          ).toBeGreaterThanOrEqual(-effectiveClamp - 1e-4);
          expect(
            minPass2,
            `${hLabel} r=${radius} clamp=${clampDist} Pass-2 rear >= -${effectiveClamp.toFixed(4)}`,
          ).toBeGreaterThanOrEqual(-effectiveClamp - 1e-4);

          // No lateral miter spike explosion (<= unclampedMaxLat + 0.5px)
          const pass1MaxLat = maxLateralOfTris(pass1, PX, PY, dirX, dirY);
          expect(
            pass1MaxLat,
            `${hLabel} r=${radius} clamp=${clampDist} Pass-1 maxLat (${pass1MaxLat.toFixed(2)}) <= unclamped (${unclampedMaxLat.toFixed(2)}) + 0.5`,
          ).toBeLessThanOrEqual(unclampedMaxLat + 0.5);

          // Monotonic C0 growth of fan rear & fan lateral width (fan is pass2[0] / pass1[0])
          const fanRear = -minAxialOfTris([pass2[0]!], PX, PY, dirX, dirY);
          const fanMaxLat = maxLateralOfTris([pass1[0]!], PX, PY, dirX, dirY);
          if (Number.isFinite(prevFanRear)) {
            expect(fanRear).toBeGreaterThanOrEqual(prevFanRear - 1e-5);
            expect(fanRear - prevFanRear).toBeLessThanOrEqual(0.55);
            expect(fanMaxLat).toBeGreaterThanOrEqual(prevFanMaxLat - 1e-5);
          }
          prevFanRear = fanRear;
          prevFanMaxLat = fanMaxLat;
        }
        expect(prevFanRear).toBeCloseTo(16, 4);
      }
    }

    // Large valid radii (1092, 2048): short-circuit cleanly, keeping all 5 Pass-1 + 5 Pass-2 tris bit-for-bit identical to unclamped
    for (const bigRadius of [1092, 2048] as const) {
      const baseProj: DeliveryProjectileSnapshot = {
        x: PX,
        y: PY,
        vx: -280,
        vy: -940,
        radius: bigRadius,
        delivery: 'breach_scatter',
        inRedline: true,
        isCrit: true,
      };
      const baseSpy = new StrictWebGLSpy();
      const clampedSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(baseSpy, baseProj, true, 0.5, 250);
      drawDeliveryProjectile(clampedSpy, { ...baseProj, muzzleTailClampDist: 4 }, true, 0.5, 250);
      expect(clampedSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX).length).toBe(5);
      expect(clampedSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX).length).toBe(5);
      expect(clampedSpy.triangles).toEqual(baseSpy.triangles);
    }

    // Split passMode parity & clipBounds parity across all splinter gating tiers (tight, s1-only, s1+s2, full)
    const clipBounds: TurretClipBounds = { minX: 256, maxX: 284, minY: 486, maxY: 514 };
    for (const clampDist of [4, 10, 13.5, 16.0, 20] as const) {
      const sample: DeliveryProjectileSnapshot = {
        x: PX,
        y: PY,
        vx: -300,
        vy: -930,
        radius: 6,
        delivery: 'breach_scatter',
        inRedline: true,
        isCrit: true,
        muzzleTailClampDist: clampDist,
      };
      for (const clip of [undefined, clipBounds] as const) {
        const combined = new StrictWebGLSpy();
        const split = new StrictWebGLSpy();
        drawDeliveryProjectile(combined, sample, true, 0.65, 250, clip, undefined, false, 'both');
        drawDeliveryProjectile(split, sample, true, 0.65, 250, clip, undefined, false, 'backing');
        drawDeliveryProjectile(split, sample, true, 0.65, 250, clip, undefined, false, 'foreground');
        expect(split.triangles, `split passMode clamp=${clampDist} clip=${Boolean(clip)}`).toEqual(combined.triangles);
        if (clip !== undefined) {
          for (const t of combined.triangles) {
            expect(Math.min(t.x0, t.x1, t.x2)).toBeGreaterThanOrEqual(clip.minX - 1e-4);
            expect(Math.max(t.x0, t.x1, t.x2)).toBeLessThanOrEqual(clip.maxX + 1e-4);
            expect(Math.min(t.y0, t.y1, t.y2)).toBeGreaterThanOrEqual(clip.minY - 1e-4);
            expect(Math.max(t.y0, t.y1, t.y2)).toBeLessThanOrEqual(clip.maxY + 1e-4);
          }
        }
      }
    }

    // Canvas2D zero strokePath & exact rear clearance
    const c2d = new StrictCanvas2DSpy();
    drawDeliveryProjectile(
      c2d as unknown as GraphicsLike,
      {
        x: PX,
        y: PY,
        vx: 0,
        vy: -980,
        radius: 6,
        delivery: 'breach_scatter',
        inRedline: true,
        isCrit: true,
        muzzleTailClampDist: 9.5,
      },
      true,
      1,
      250,
    );
    expect(c2d.strokePathCalls).toBe(0);
    expect(c2d.polys.length).toBeGreaterThanOrEqual(6);
    const maxC2dY = Math.max(...c2d.polys.flatMap((p) => p.points.map((pt) => pt[1])));
    expect(maxC2dY).toBeLessThanOrEqual(PY + 9.5 + 1e-4);

    // fastGraphicsBatch bit-for-bit parity (tight clamp=9.5 -> 6 tris, s1-only clamp=14 -> 8 tris, full clamp=20 -> 10 tris)
    for (const [clampDist, expectedTris] of [
      [9.5, 6],
      [14.0, 8],
      [20.0, 10],
    ] as const) {
      const fast = createFastBatchHarness(false);
      const ref = createFastBatchHarness(true);
      const sample: DeliveryProjectileSnapshot = {
        x: PX,
        y: PY,
        vx: -302.8,
        vy: -932.0,
        radius: 6,
        delivery: 'breach_scatter',
        inRedline: true,
        isCrit: true,
        muzzleTailClampDist: clampDist,
      };
      drawDeliveryProjectile(fast.gfx, sample, true, 0.75, 250);
      drawDeliveryProjectile(ref.gfx, sample, true, 0.75, 250);
      const fastStats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
      const fastOut = fast.render();
      const refOut = ref.render();
      expect(fastStats.triCount, `fastStats.triCount clamp=${clampDist}`).toBe(expectedTris);
      expect(fastStats.legacyCmdCount, `fastStats.legacyCmdCount clamp=${clampDist}`).toBe(0);
      expect(fast.counters.fallbackFillTriangle, `fast fallback count clamp=${clampDist}`).toBe(0);
      expect(ref.counters.fallbackFillTriangle, `ref fallback count clamp=${clampDist}`).toBeGreaterThan(0);
      expect(ref.counters.fallbackFillTriangle).toBe(expectedTris);
      expect(fastOut.vertexCount).toBe(expectedTris * 3);
      expect(fastOut.vertexCount).toBe(refOut.vertexCount);
      expect(Array.from(fastOut.f32)).toEqual(Array.from(refOut.f32));
      expect(Array.from(fastOut.u32)).toEqual(Array.from(refOut.u32));
    }
  });

  it('3. AshtideScene live fillDeliveryProjScratch & renderWorld clear ALL 5 breach_scatter birth-frame spread pellets (±18°, fwd=30..37) past r>=38.5px (y<=turret.y-38.5) with C0 handoff while leaving deployable, bounced & downrange shots unclamped', () => {
    const makeLabel = () => {
      const lbl = {
        visible: false,
        x: 0,
        y: 0,
        setVisible(v: boolean) {
          lbl.visible = v;
          return lbl;
        },
        setPosition(x: number, y: number) {
          lbl.x = x;
          lbl.y = y;
          return lbl;
        },
        setText() {
          return lbl;
        },
        setAlpha() {
          return lbl;
        },
        setColor() {
          return lbl;
        },
        setScale() {
          return lbl;
        },
        setStyle() {
          return lbl;
        },
      };
      return lbl;
    };

    const scene = new AshtideScene() as unknown as {
      sim: SimState;
      fxGfx: StrictWebGLSpy;
      worldGfx: StrictWebGLSpy;
      hudGfx: StrictWebGLSpy;
      overlayGfx: StrictWebGLSpy;
      damageNumberPool: DamageNumberPool;
      damageNumberRenderer: { render: () => void };
      overheatReticleLabel: ReturnType<typeof makeLabel>;
      sweepCalloutLabel: ReturnType<typeof makeLabel>;
      onboardingHintLabel: ReturnType<typeof makeLabel>;
      renderInterp: {
        captureBeforeTick: (state: SimState) => void;
        getProjectilePos: (p: Projectile, alpha: number, out: { x: number; y: number }) => { x: number; y: number };
      };
      fillDeliveryProjScratch: (p: Projectile, px: number, py: number, isRedline: boolean) => DeliveryProjectileSnapshot;
      renderWorld: (alpha: number) => void;
    };

    const TURRET_X = 270;
    const TURRET_Y = 840;
    const MUZZLE_WALL_R = 38.5;
    const MAX_CLEAR_Y = TURRET_Y - MUZZLE_WALL_R; // 801.5

    const sim = createSimState(5100, { turretSpec: DEFAULT_TURRET_SPEC });
    sim.phase = 'combat';
    sim.turret.x = TURRET_X;
    sim.turret.y = TURRET_Y;
    sim.turret.aimAngle = -Math.PI / 2;
    scene.sim = sim;
    scene.damageNumberPool = new DamageNumberPool();
    scene.damageNumberRenderer = { render: () => {} };
    scene.overlayGfx = new StrictWebGLSpy();
    scene.overheatReticleLabel = makeLabel();
    scene.sweepCalloutLabel = makeLabel();
    scene.onboardingHintLabel = makeLabel();

    const fxSpy = new StrictWebGLSpy();
    const worldSpy = new StrictWebGLSpy();
    const hudSpy = new StrictWebGLSpy();
    scene.fxGfx = fxSpy;
    scene.worldGfx = worldSpy;
    scene.hudGfx = hudSpy;

    const makePellet = (id: number, overrides: Partial<Projectile> = {}): Projectile => ({
      id,
      weaponId: 'mawbore',
      x: TURRET_X,
      y: TURRET_Y - 34,
      prevX: TURRET_X,
      prevY: TURRET_Y - 34,
      vx: 0,
      vy: -980,
      damage: 56,
      baseDamage: 56,
      radius: 6,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      lifeTicks: 60,
      traveledDist: 34,
      maxRange: 760,
      hitIds: [],
      isCrit: true,
      inRedline: true,
      delivery: 'breach_scatter',
      ...overrides,
    });

    // A. fillDeliveryProjScratch C0 continuity sweep (fwd=28..95, 0px pop) for center (0°) and outer (+18°) pellets
    for (const spreadDeg of [0, -18, 18] as const) {
      const ang = -Math.PI / 2 + (spreadDeg * Math.PI) / 180;
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      let prevRenderFwd = -Infinity;
      let sawClamped = false;
      let sawUnclamped = false;
      for (let fwd = 28; fwd <= 95; fwd += 1) {
        const px = TURRET_X + dx * fwd;
        const py = TURRET_Y + dy * fwd;
        const p = makePellet(10 + fwd, { x: px, y: py, prevX: px, prevY: py, vx: dx * 980, vy: dy * 980 });
        const snap = scene.fillDeliveryProjScratch(p, px, py, true);
        const renderFwd = (snap.x - TURRET_X) * dx + (snap.y - TURRET_Y) * dy;
        if (Number.isFinite(prevRenderFwd)) {
          // Monotonic & C0 continuous (zero backward jump or handoff pop)
          expect(renderFwd, `spread=${spreadDeg} fwd=${fwd} monotonic`).toBeGreaterThanOrEqual(prevRenderFwd - 1e-6);
          expect(renderFwd - prevRenderFwd, `spread=${spreadDeg} fwd=${fwd} C0 step <= 1.25px`).toBeLessThanOrEqual(1.25);
        }
        prevRenderFwd = renderFwd;
        if (snap.muzzleTailClampDist !== undefined) {
          sawClamped = true;
          expect(renderFwd - snap.muzzleTailClampDist).toBeGreaterThanOrEqual(MUZZLE_WALL_R - 1e-4);
        } else {
          sawUnclamped = true;
          expect(snap.x).toBeCloseTo(px, 6);
          expect(snap.y).toBeCloseTo(py, 6);
        }
      }
      expect(sawClamped, `spread=${spreadDeg} exercises clamped birth zone`).toBe(true);
      expect(sawUnclamped, `spread=${spreadDeg} hands off cleanly to unclamped downrange`).toBe(true);
    }

    // B. Huge finite velocity normalizes via atan2, while deployable, bounced & downrange shots remain 100% unclamped
    const hugeVelPellet = makePellet(40, { vx: 1.5e308, vy: -1.5e308 });
    const hugeSnap = scene.fillDeliveryProjScratch(
      hugeVelPellet,
      TURRET_X + Math.SQRT1_2 * 34,
      TURRET_Y - Math.SQRT1_2 * 34,
      true,
    );
    expect(hugeSnap.muzzleTailClampDist).toBeDefined();
    expect(Math.hypot(hugeSnap.x - TURRET_X, hugeSnap.y - TURRET_Y)).toBeGreaterThan(MUZZLE_WALL_R);

    const depPellet = makePellet(41, { isDeployableShot: true });
    const depSnap = scene.fillDeliveryProjScratch(depPellet, TURRET_X, TURRET_Y - 34, false);
    expect(depSnap.muzzleTailClampDist).toBeUndefined();
    expect(depSnap.y).toBe(TURRET_Y - 34);

    const bouncedPellet = makePellet(42, { bouncedCount: 1 });
    const bouncedSnap = scene.fillDeliveryProjScratch(bouncedPellet, TURRET_X, TURRET_Y - 34, true);
    expect(bouncedSnap.muzzleTailClampDist).toBeUndefined();
    expect(bouncedSnap.y).toBe(TURRET_Y - 34);

    const farPellet = makePellet(43, { y: TURRET_Y - 120, prevY: TURRET_Y - 120, traveledDist: 120 });
    const farSnap = scene.fillDeliveryProjScratch(farPellet, TURRET_X, TURRET_Y - 120, true);
    expect(farSnap.muzzleTailClampDist).toBeUndefined();
    expect(farSnap.y).toBe(TURRET_Y - 120);

    // C. Live renderWorld on a 5-pellet breach_scatter birth-frame volley (spread -18°, -9°, 0°, +9°, +18°; fwd = 30..37)
    // Test (1) real-engine muzzle-origin birth frames (renderAlpha=1), (2) tick-0 mid-barrel interpolation (renderAlpha=0.5),
    // and (3) ray-placed fwd=30..37 birth frames!
    fxSpy.clear();
    worldSpy.clear();
    sim.projectiles = [];
    scene.renderWorld(1);
    const baselineBk = fxSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX).length;
    const baselineFg = fxSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX).length;

    const spreadDegs = [-18, -9, 0, 9, 18] as const;
    const birthScenarios: ReadonlyArray<{
      label: string;
      renderAlpha: number;
      useInterpCapture?: boolean;
      pellets: Projectile[];
    }> = [
      {
        label: 'real-engine muzzle spawn (x=270, y=840-34, spread=±18°)',
        renderAlpha: 1,
        pellets: spreadDegs.map((deg, idx) => {
          const ang = -Math.PI / 2 + (deg * Math.PI) / 180;
          return makePellet(200 + idx, {
            x: TURRET_X,
            y: TURRET_Y - 34,
            prevX: TURRET_X,
            prevY: TURRET_Y,
            vx: Math.cos(ang) * 980,
            vy: Math.sin(ang) * 980,
            radius: idx % 2 === 0 ? 6 : 5,
          });
        }),
      },
      ...([0, 0.5, 1] as const).map((alpha, aIdx) => ({
        label: `authentic tick-0 interpolated birth volley via renderInterp.captureBeforeTick (alpha=${alpha}, r=4.5, spread=±18°)`,
        renderAlpha: alpha,
        useInterpCapture: true,
        pellets: spreadDegs.map((deg, idx) => {
          const ang = -Math.PI / 2 + (deg * Math.PI) / 180;
          const vx = Math.cos(ang) * 980;
          const vy = Math.sin(ang) * 980;
          const dt = 1 / 60;
          // Post-step tick-0 pellet position = muzzle(0,-34) + v * FIXED_DT; captureBeforeTick before spawn makes renderInterp back-project cleanly!
          return makePellet(205 + aIdx * 10 + idx, {
            x: TURRET_X + vx * dt,
            y: TURRET_Y - 34 + vy * dt,
            prevX: TURRET_X,
            prevY: TURRET_Y - 34,
            vx,
            vy,
            radius: 4.5,
          });
        }),
      })),
      {
        label: 'ray-placed birth volley (fwd=30..37, spread=±18°)',
        renderAlpha: 1,
        pellets: spreadDegs.map((deg, idx) => {
          const ang = -Math.PI / 2 + (deg * Math.PI) / 180;
          const dx = Math.cos(ang);
          const dy = Math.sin(ang);
          const fwd = [30, 32, 34, 35.5, 37][idx]!;
          const px = TURRET_X + dx * fwd;
          const py = TURRET_Y + dy * fwd;
          return makePellet(210 + idx, {
            x: px,
            y: py,
            prevX: px,
            prevY: py,
            vx: dx * 980,
            vy: dy * 980,
            radius: 6,
          });
        }),
      },
    ];

    for (const scenario of birthScenarios) {
      fxSpy.clear();
      worldSpy.clear();
      if (scenario.useInterpCapture) {
        // [R32 #3 + R33 #3] Prime renderInterp snapshot BEFORE adding newly spawned tick-0 pellets so interpolation REALLY executes!
        sim.projectiles = [];
        scene.renderInterp.captureBeforeTick(sim);
        sim.projectiles = scenario.pellets;
        const probe = { x: 0, y: 0 };
        scene.renderInterp.getProjectilePos(scenario.pellets[2]!, 0.5, probe);
        expect(
          Math.abs(probe.y - scenario.pellets[2]!.y),
          'renderInterp MUST actively back-project tick-0 pellet at alpha=0.5 (non-vacuous interpolation)',
        ).toBeGreaterThan(5);
      } else {
        sim.projectiles = scenario.pellets;
      }
      scene.renderWorld(scenario.renderAlpha);

      const bkTris = fxSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
      const fgTris = fxSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
      // 5 pellets * 3..5 tris each (fan + diamond quad + optional splinters) in both Pass-1 and Pass-2
      const projBkCount = bkTris.length - baselineBk;
      const projFgCount = fgTris.length - baselineFg;
      expect(projBkCount, `${scenario.label}: all 5 pellets emit Pass-1 backing`).toBeGreaterThanOrEqual(15);
      expect(projFgCount, `${scenario.label}: all 5 pellets emit Pass-2 foreground`).toBeGreaterThanOrEqual(15);
      expect(projBkCount, `${scenario.label}: Pass-1 & Pass-2 tri counts match`).toBe(projFgCount);
      // Strict pool-level 2-Pass ordering across all 5 pellets
      expect(
        Math.max(...bkTris.map((t) => t.order)),
        `${scenario.label}: all Pass-1 backings strictly precede Pass-2 foregrounds`,
      ).toBeLessThan(Math.min(...fgTris.map((t) => t.order)));

      // ALL vertices of ALL 5 pellets must clear r >= 38.5px AND y <= turret.y - 38.5 (801.5)
      let maxY = -Infinity;
      let minR = Infinity;
      for (const t of fxSpy.triangles) {
        const ys = [t.y0, t.y1, t.y2];
        const xs = [t.x0, t.x1, t.x2];
        for (let k = 0; k < 3; k += 1) {
          if (ys[k]! > maxY) maxY = ys[k]!;
          const r = Math.hypot(xs[k]! - TURRET_X, ys[k]! - TURRET_Y);
          if (r < minR) minR = r;
        }
      }
      expect(
        maxY,
        `${scenario.label}: maxY (${maxY.toFixed(3)}) <= turret.y - 38.5 (${MAX_CLEAR_Y})`,
      ).toBeLessThanOrEqual(MAX_CLEAR_Y + 0.01);
      expect(
        minR,
        `${scenario.label}: minR (${minR.toFixed(3)}) >= 38.5px`,
      ).toBeGreaterThanOrEqual(MUZZLE_WALL_R - 0.01);
    }

    // D. Rotated turret aim (+22° right): all 5 spread pellets still clear rotated choke plane >= 38.5px & r >= 38.5px
    const rotAim = -Math.PI / 2 + (22 * Math.PI) / 180;
    const aimCos = Math.cos(rotAim);
    const aimSin = Math.sin(rotAim);
    sim.turret.aimAngle = rotAim;
    fxSpy.clear();
    worldSpy.clear();
    sim.projectiles = spreadDegs.map((deg, idx) => {
      const ang = rotAim + (deg * Math.PI) / 180;
      const mx = TURRET_X + aimCos * 34;
      const my = TURRET_Y + aimSin * 34;
      return makePellet(230 + idx, {
        x: mx,
        y: my,
        prevX: mx,
        prevY: my,
        vx: Math.cos(ang) * 980,
        vy: Math.sin(ang) * 980,
      });
    });
    scene.renderWorld(1);
    expect(fxSpy.triangles.length).toBeGreaterThanOrEqual(30);
    let minRotAxial = Infinity;
    let minRotR = Infinity;
    for (const t of fxSpy.triangles) {
      const verts: ReadonlyArray<readonly [number, number]> = [
        [t.x0, t.y0],
        [t.x1, t.y1],
        [t.x2, t.y2],
      ];
      for (const [vx, vy] of verts) {
        const ax = (vx - TURRET_X) * aimCos + (vy - TURRET_Y) * aimSin;
        const r = Math.hypot(vx - TURRET_X, vy - TURRET_Y);
        if (ax < minRotAxial) minRotAxial = ax;
        if (r < minRotR) minRotR = r;
      }
    }
    expect(minRotAxial, 'rotated turret aim: all 5 pellets clear rotated choke wall >= 38.5px').toBeGreaterThanOrEqual(
      MUZZLE_WALL_R - 0.01,
    );
    expect(minRotR, 'rotated turret aim: all 5 pellets clear r >= 38.5px').toBeGreaterThanOrEqual(
      MUZZLE_WALL_R - 0.01,
    );

    // E. Live renderWorld: deployable & bounced breach_scatter shots at fwd=34 stay 100% unclamped (full fan reaches y = 840 - 34 + 17.2 = 823.2)
    sim.turret.aimAngle = -Math.PI / 2;
    for (const [label, extra] of [
      ['deployable', { isDeployableShot: true }],
      ['bounced', { bouncedCount: 1 }],
    ] as const) {
      fxSpy.clear();
      worldSpy.clear();
      sim.projectiles = [makePellet(300, { x: TURRET_X, y: TURRET_Y - 34, prevX: TURRET_X, prevY: TURRET_Y - 34, ...extra })];
      scene.renderWorld(1);
      const bkTris = fxSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
      const fgTris = fxSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
      expect(bkTris.length - baselineBk, `${label} scatter emits full 5 Pass-1 backing tris`).toBe(5);
      expect(fgTris.length - baselineFg, `${label} scatter emits full 5 Pass-2 fg tris`).toBe(5);
      const maxYUnclamped = Math.max(...bkTris.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(
        maxYUnclamped,
        `${label} scatter at fwd=34 stays unclamped (full fan backing reaches y=823.2)`,
      ).toBeCloseTo(TURRET_Y - 34 + SCATTER_FAN_BACKING_REAR_PX, 2);
    }

    // F. [R32 #1 P1] Continuous turret.aimAngle sweep across aimDot = 0.75 (no 10.6..21.2px teleport pop!)
    const outerAng = (-102 * Math.PI) / 180;
    const outerDx = Math.cos(outerAng);
    const outerDy = Math.sin(outerAng);
    const step1 = 980 / 60;
    const outerPellet = makePellet(401, {
      x: TURRET_X + outerDx * step1,
      y: TURRET_Y - 34 + outerDy * step1,
      vx: outerDx * 980,
      vy: outerDy * 980,
      radius: 4.5,
    });
    for (const crossDeg of [-143.41, -60.59, -162.0, -42.0] as const) {
      sim.turret.aimAngle = ((crossDeg + 0.03) * Math.PI) / 180;
      const snapA = scene.fillDeliveryProjScratch(outerPellet, outerPellet.x, outerPellet.y, true);
      const axA = snapA.x;
      const ayA = snapA.y;
      sim.turret.aimAngle = ((crossDeg - 0.03) * Math.PI) / 180;
      const snapB = scene.fillDeliveryProjScratch(outerPellet, outerPellet.x, outerPellet.y, true);
      const jumpPx = Math.hypot(snapB.x - axA, snapB.y - ayA);
      expect(
        jumpPx,
        `[R32 #1 + R142-1] 0.06deg aim sweep across ${crossDeg}deg (aimDot=0.75 & 0.50) must stay C0 continuous (< 0.5px, no teleport pop)`,
      ).toBeLessThan(0.5);
    }
    // Also verify handoff boundary continuity across aimDot=0.75 at fwd ~ 75.26
    const handoffPellet = makePellet(402, {
      x: TURRET_X + outerDx * 42,
      y: TURRET_Y - 34 + outerDy * 42,
      vx: outerDx * 980,
      vy: outerDy * 980,
      radius: 4.5,
    });
    sim.turret.aimAngle = (-143.38 * Math.PI) / 180;
    const hA = scene.fillDeliveryProjScratch(handoffPellet, handoffPellet.x, handoffPellet.y, true);
    const hAx = hA.x;
    const hAy = hA.y;
    sim.turret.aimAngle = (-143.44 * Math.PI) / 180;
    const hB = scene.fillDeliveryProjScratch(handoffPellet, handoffPellet.x, handoffPellet.y, true);
    expect(
      Math.hypot(hB.x - hAx, hB.y - hAy),
      '[R32 #1] handoff boundary across aimDot=0.75 must stay C0 continuous (< 0.5px)',
    ).toBeLessThan(0.5);

    // G. [R32 #2 P1] Downrange breach_scatter pellets (fwd >= 134) MUST skip Math.cos/Math.sin & plane math completely
    sim.turret.aimAngle = -Math.PI / 2;
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    for (const dist of [140, 260, 480, 740] as const) {
      const drPellet = makePellet(410 + dist, {
        x: TURRET_X + 6,
        y: TURRET_Y - dist,
        vx: 0,
        vy: -980,
        radius: 4.5,
      });
      const drSnap = scene.fillDeliveryProjScratch(drPellet, drPellet.x, drPellet.y, true);
      expect(drSnap.muzzleTailClampDist).toBeUndefined();
      expect(drSnap.y).toBe(TURRET_Y - dist);
    }
    expect(cosSpy, '[R32 #2] downrange breach_scatter must make 0 Math.cos calls').toHaveBeenCalledTimes(0);
    expect(sinSpy, '[R32 #2] downrange breach_scatter must make 0 Math.sin calls').toHaveBeenCalledTimes(0);
    cosSpy.mockRestore();
    sinSpy.mockRestore();

    // H. [R32 #4 P2] Boundary hardening: non-finite aimAngle, negative rawClamp=-5, degenerate radius (0/NaN/Infinity),
    // and real muzzle-origin C0 continuity with actual sim radius=4.5 across s=0..80
    for (const badAim of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      sim.turret.aimAngle = badAim;
      const bSnap = scene.fillDeliveryProjScratch(outerPellet, outerPellet.x, outerPellet.y, true);
      expect(Number.isFinite(bSnap.x) && Number.isFinite(bSnap.y)).toBe(true);
      expect(bSnap.muzzleTailClampDist).toBeDefined();
    }
    sim.turret.aimAngle = -Math.PI / 2;
    for (const badRad of [0, Number.NaN, Number.POSITIVE_INFINITY] as const) {
      const rPellet = makePellet(450, { radius: badRad });
      const rSnap = scene.fillDeliveryProjScratch(rPellet, TURRET_X, TURRET_Y - 34, true);
      expect(Number.isFinite(rSnap.x) && Number.isFinite(rSnap.y)).toBe(true);
      const negSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(
        negSpy,
        {
          x: TURRET_X,
          y: 500,
          vx: 0,
          vy: -980,
          radius: Number.isFinite(badRad) ? badRad : 4.5,
          delivery: 'breach_scatter',
          muzzleTailClampDist: -5,
        },
        true,
        0.5,
        250,
      );
      expect(negSpy.triangles.length).toBeGreaterThanOrEqual(6);
      for (const t of negSpy.triangles) {
        expect(
          Number.isFinite(t.x0) &&
            Number.isFinite(t.y0) &&
            Number.isFinite(t.x1) &&
            Number.isFinite(t.y1) &&
            Number.isFinite(t.x2) &&
            Number.isFinite(t.y2),
          `negative clamp=-5 radius=${String(badRad)} finite vertices`,
        ).toBe(true);
      }
    }
    let prevMuzzleY = Infinity;
    for (let s = 0; s <= 80; s += 2) {
      const mp = makePellet(500 + s, {
        x: TURRET_X + outerDx * s,
        y: TURRET_Y - 34 + outerDy * s,
        vx: outerDx * 980,
        vy: outerDy * 980,
        radius: 4.5,
      });
      const ms = scene.fillDeliveryProjScratch(mp, mp.x, mp.y, true);
      if (Number.isFinite(prevMuzzleY)) {
        expect(prevMuzzleY - ms.y, `real muzzle-origin r=4.5 s=${s} monotonic forward`).toBeGreaterThanOrEqual(-1e-6);
        expect(prevMuzzleY - ms.y, `real muzzle-origin r=4.5 s=${s} C0 step <= 2.2px`).toBeLessThanOrEqual(2.2);
      }
      prevMuzzleY = ms.y;
    }

    // I. [R142-1 P1] Enlarged scatter pellets (r=20, r=30) & wide spread deg=50° (lat=26.05) must clear r>=38.5px
    // with 0.00px barrel overlap AND smooth C0 lat taper across lat=26..43 (zero step jump at lat=26.05)
    sim.turret.aimAngle = -Math.PI / 2;
    for (const bigR of [20, 30] as const) {
      for (const deg of [0, 18, 50] as const) {
        const ang = -Math.PI / 2 + (deg * Math.PI) / 180;
        fxSpy.clear();
        worldSpy.clear();
        sim.projectiles = [
          makePellet(600 + bigR + deg, {
            x: TURRET_X,
            y: TURRET_Y - 34,
            prevX: TURRET_X,
            prevY: TURRET_Y - 34,
            vx: Math.cos(ang) * 980,
            vy: Math.sin(ang) * 980,
            radius: bigR,
          }),
        ];
        scene.renderWorld(1);
        expect(fxSpy.triangles.length).toBeGreaterThanOrEqual(6);
        let minRBig = Infinity;
        let maxYBig = -Infinity;
        for (const t of fxSpy.triangles) {
          for (const [vx, vy] of [
            [t.x0, t.y0],
            [t.x1, t.y1],
            [t.x2, t.y2],
          ] as const) {
            const r = Math.hypot(vx - TURRET_X, vy - TURRET_Y);
            if (r < minRBig) minRBig = r;
            if (vy > maxYBig) maxYBig = vy;
          }
        }
        expect(
          minRBig,
          `[R142-1] r=${bigR} deg=${deg}° minR (${minRBig.toFixed(2)}) >= 38.5px`,
        ).toBeGreaterThanOrEqual(MUZZLE_WALL_R - 0.05);
        expect(
          maxYBig,
          `[R142-1] r=${bigR} deg=${deg}° maxY (${maxYBig.toFixed(2)}) <= 801.5`,
        ).toBeLessThanOrEqual(MAX_CLEAR_Y + 0.05);
      }
    }
    // Wide spread deg=50° (lat = 34 * sin(50°) = 26.045) for canonical r=4.5 must NOT hard-jump to unclamped!
    let prevLatY = NaN;
    for (let latTest = 24; latTest <= 43; latTest += 0.5) {
      const lp = makePellet(700, {
        x: TURRET_X + latTest,
        y: TURRET_Y - 34,
        vx: 0,
        vy: -980,
        radius: 4.5,
      });
      const ls = scene.fillDeliveryProjScratch(lp, lp.x, lp.y, true);
      if (Number.isFinite(prevLatY)) {
        expect(
          Math.abs(ls.y - prevLatY),
          `[R142-1] lat=${latTest} must transition C0 smoothly (<= 1.2px per 0.5px lat step, no jump at lat=26.05)`,
        ).toBeLessThanOrEqual(1.2);
      }
      prevLatY = ls.y;
    }
  });
});
