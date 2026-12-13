import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  drawDeliveryProjectile,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import { createSimState } from '../src/sim/engine.ts';
import { DEFAULT_TURRET_SPEC } from '../src/sim/constants.ts';
import type { Projectile, SimState } from '../src/sim/types.ts';

const DARK_BACKING_HEX = 0x0d1015;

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

describe('[M5-9A] rapid_stream (ashrain) & pierce_slug (ridgebreaker) projectile rear-tail muzzle clearance', () => {
  const PX = 270;
  const PY = 500;
  const HEADINGS = [
    ['straight-up', 0, -900],
    ['angled-left', -360, -825],
    ['angled-right', 420, -796],
    ['horizontal', 900, 0],
  ] as const;

  it('1. rapid_stream drawDeliveryProjectile clamps Pass-1/Pass-2/Pass-3 rear extent with 0.00px overhang, C0 continuity, legacy fallback & fastGraphicsBatch parity', () => {
    for (const [hLabel, vx, vy] of HEADINGS) {
      const { dirX, dirY } = unitDir(vx, vy);
      for (const isRedline of [false, true] as const) {
        for (const isCrit of [false, true] as const) {
          const fullTail = (isRedline ? 30 : 22) + (isCrit ? 6 : 0);
          const baseSpy = new StrictWebGLSpy();
          const baseProj: DeliveryProjectileSnapshot = {
            x: PX,
            y: PY,
            vx,
            vy,
            radius: 5,
            delivery: 'rapid_stream',
            inRedline: isRedline,
            isCrit,
          };
          drawDeliveryProjectile(baseSpy, baseProj, true, 0.5, 250);
          expect(baseSpy.triangles.length).toBe(6);
          expect(minAxialOfTris(baseSpy.triangles, PX, PY, dirX, dirY)).toBeCloseTo(-fullTail, 5);

          // Non-finite and >= fullTail clamps are bit-for-bit identical to undefined
          for (const equiv of [undefined, Number.NaN, Infinity, -Infinity, fullTail, fullTail + 20] as const) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, { ...baseProj, muzzleTailClampDist: equiv }, true, 0.5, 250);
            expect(spy.triangles, `${hLabel} equiv=${String(equiv)}`).toEqual(baseSpy.triangles);
          }

          // Monotonic & exact clamp sweep from 0px..fullTail
          let prevRear = -Infinity;
          for (const clampDist of [0, 2, 4, 8, 14, 22, 30, 36] as const) {
            const expectedTail = Math.max(4, Math.min(fullTail, clampDist));
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, { ...baseProj, muzzleTailClampDist: clampDist }, true, 0.5, 250);
            expect(spy.strokePathCalls).toBe(0);
            expect(spy.forbiddenCalls).toEqual([]);
            const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
            const pass2 = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
            expect(pass1.length).toBe(2);
            expect(pass2.length).toBe(4);
            expect(Math.max(...pass1.map((t) => t.order))).toBeLessThan(Math.min(...pass2.map((t) => t.order)));
            const minPass1 = minAxialOfTris(pass1, PX, PY, dirX, dirY);
            const minPass2 = minAxialOfTris(pass2, PX, PY, dirX, dirY);
            expect(minPass1, `${hLabel} clamp=${clampDist} Pass-1`).toBeCloseTo(-expectedTail, 5);
            expect(minPass2, `${hLabel} clamp=${clampDist} Pass-2`).toBeCloseTo(-expectedTail, 5);
            expect(-minPass2).toBeGreaterThanOrEqual(prevRear - 1e-6);
            prevRear = -minPass2;
          }
        }
      }
    }

    // Canvas2D zero strokePath + fastGraphicsBatch parity
    const c2d = new StrictCanvas2DSpy();
    drawDeliveryProjectile(
      c2d as unknown as GraphicsLike,
      { x: PX, y: PY, vx: 0, vy: -900, radius: 5, delivery: 'rapid_stream', inRedline: true, isCrit: true, muzzleTailClampDist: 10 },
      true,
      1,
      250,
    );
    expect(c2d.strokePathCalls).toBe(0);
    expect(c2d.polys.length).toBeGreaterThanOrEqual(3);
    const maxC2dY = Math.max(...c2d.polys.flatMap((p) => p.points.map((pt) => pt[1])));
    expect(maxC2dY).toBeLessThanOrEqual(PY + 10 + 1e-4);

    const fast = createFastBatchHarness(false);
    const ref = createFastBatchHarness(true);
    const sample: DeliveryProjectileSnapshot = {
      x: PX,
      y: PY,
      vx: -360,
      vy: -825,
      radius: 5,
      delivery: 'rapid_stream',
      inRedline: true,
      isCrit: true,
      muzzleTailClampDist: 12,
    };
    drawDeliveryProjectile(fast.gfx, sample, true, 0.75, 250);
    drawDeliveryProjectile(ref.gfx, sample, true, 0.75, 250);
    const fastStats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
    const fastOut = fast.render();
    const refOut = ref.render();
    expect(fastStats.triCount).toBe(6);
    expect(fastStats.legacyCmdCount).toBe(0);
    expect(fast.counters.fallbackFillTriangle).toBe(0);
    expect(ref.counters.fallbackFillTriangle).toBe(6);
    expect(fastOut.vertexCount).toBe(18);
    expect(fastOut.vertexCount).toBe(refOut.vertexCount);
    expect(Array.from(fastOut.f32)).toEqual(Array.from(refOut.f32));
    expect(Array.from(fastOut.u32)).toEqual(Array.from(refOut.u32));
  });

  it('2. pierce_slug drawDeliveryProjectile solves Pass-1 mitered wake clearance with 0.00px overhang, C0 continuity, preserved triangle invariants & fastBatch parity', () => {
    for (const [hLabel, vx, vy] of HEADINGS) {
      const { dirX, dirY } = unitDir(vx, vy);
      for (const isRedline of [false, true] as const) {
        for (const isCrit of [false, true] as const) {
          const fullWake = (isRedline ? 56 : 46) + (isCrit ? 10 : 0);
          const bodyRear = Math.max(16, 6 * 2.4) * 0.55; // 8.8
          const casingBack = bodyRear + 1.2; // 10.0
          const baseSpy = new StrictWebGLSpy();
          const baseProj: DeliveryProjectileSnapshot = {
            x: PX,
            y: PY,
            vx,
            vy,
            radius: 6,
            delivery: 'pierce_slug',
            inRedline: isRedline,
            isCrit,
          };
          drawDeliveryProjectile(baseSpy, baseProj, true, 0.5, 250);
          const baseBk = baseSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const baseFg = baseSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          expect(baseBk.length).toBe(6);
          expect(baseFg.length).toBe(8);

          // Non-finite and large clamps (>= fullWake + 20, incl. 1e155/1e308 R31 #3 overflow guard) are bit-for-bit identical to undefined
          const unclampedMaxLat = maxLateralOfTris(baseBk, PX, PY, dirX, dirY);
          for (const equiv of [undefined, Number.NaN, Infinity, -Infinity, fullWake + 20, 1e155, 1e308] as const) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, { ...baseProj, muzzleTailClampDist: equiv }, true, 0.5, 250);
            expect(spy.triangles, `${hLabel} equiv=${String(equiv)}`).toEqual(baseSpy.triangles);
          }

          // Sweep clampLimit 2px at a time from 4..86 to prove exact 0.00px Pass-1 & Pass-2 overhang,
          // NO lateral miter spike explosion (R31 #2: <= unclampedMaxLat + 0.5px), and C0 continuity (0px handoff pop)
          let prevWakeRear = 0;
          for (let clampDist = 4; clampDist <= 86; clampDist += 2) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, { ...baseProj, muzzleTailClampDist: clampDist }, true, 0.5, 250);
            expect(spy.strokePathCalls).toBe(0);
            expect(spy.forbiddenCalls).toEqual([]);
            const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
            const pass2 = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
            expect(pass1.length).toBe(baseBk.length);
            expect(pass2.length).toBe(baseFg.length);
            expect(Math.max(...pass1.map((t) => t.order))).toBeLessThan(Math.min(...pass2.map((t) => t.order)));

            const allowedRear = Math.max(casingBack, clampDist);
            const minPass1 = minAxialOfTris(pass1, PX, PY, dirX, dirY);
            const minPass2 = minAxialOfTris(pass2, PX, PY, dirX, dirY);
            expect(
              minPass1,
              `${hLabel} r=${isRedline} c=${isCrit} clamp=${clampDist} Pass-1 mitered wake+casing >= -${allowedRear}`,
            ).toBeGreaterThanOrEqual(-allowedRear - 1e-4);
            expect(
              minPass2,
              `${hLabel} r=${isRedline} c=${isCrit} clamp=${clampDist} Pass-2 wake >= -${allowedRear}`,
            ).toBeGreaterThanOrEqual(-allowedRear - 1e-4);

            // [R31 #2 Trigger 1] Base-corner lateral miter width must never spike past unclamped width + 0.5px
            const pass1MaxLat = maxLateralOfTris(pass1, PX, PY, dirX, dirY);
            expect(
              pass1MaxLat,
              `${hLabel} r=${isRedline} c=${isCrit} clamp=${clampDist} Pass-1 lateral half-width (${pass1MaxLat.toFixed(2)}) <= unclamped (${unclampedMaxLat.toFixed(2)}) + 0.5`,
            ).toBeLessThanOrEqual(unclampedMaxLat + 0.5);

            // Wake triangle is pass2[0]: verify monotonic C0 growth with <= 2.2px step per 2px increment
            const wakeRear = -minAxialOfTris([pass2[0]!], PX, PY, dirX, dirY);
            if (prevWakeRear > 0) {
              expect(wakeRear).toBeGreaterThanOrEqual(prevWakeRear - 1e-5);
              expect(wakeRear - prevWakeRear).toBeLessThanOrEqual(2.2);
            }
            prevWakeRear = wakeRear;
          }
          expect(prevWakeRear).toBeCloseTo(fullWake, 4);
        }
      }
    }

    // [R31 #2 Trigger 2] Large valid radii (1092, 2048) within MAX_DELIVERY_VISUAL_RADIUS must NEVER drop Pass-1 wake backing
    for (const bigRadius of [1092, 2048] as const) {
      const spy = new StrictWebGLSpy();
      drawDeliveryProjectile(
        spy,
        {
          x: PX,
          y: PY,
          vx: 0,
          vy: -960,
          radius: bigRadius,
          delivery: 'pierce_slug',
          inRedline: true,
          isCrit: true,
          muzzleTailClampDist: 4,
        },
        true,
        0.5,
        250,
      );
      const bigBk = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
      const bigFg = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
      expect(bigBk.length, `radius=${bigRadius} clamp=4 keeps all 6 Pass-1 backing tris`).toBe(6);
      expect(bigFg.length, `radius=${bigRadius} clamp=4 keeps all 8 Pass-2 fg tris`).toBe(8);
    }

    // Split passMode + fastGraphicsBatch parity
    const sample: DeliveryProjectileSnapshot = {
      x: PX,
      y: PY,
      vx: -360,
      vy: -825,
      radius: 6,
      delivery: 'pierce_slug',
      inRedline: true,
      isCrit: true,
      muzzleTailClampDist: 22,
    };
    const combined = new StrictWebGLSpy();
    const split = new StrictWebGLSpy();
    drawDeliveryProjectile(combined, sample, true, 0.5, 250, undefined, undefined, false, 'both');
    drawDeliveryProjectile(split, sample, true, 0.5, 250, undefined, undefined, false, 'backing');
    drawDeliveryProjectile(split, sample, true, 0.5, 250, undefined, undefined, false, 'foreground');
    expect(split.triangles).toEqual(combined.triangles);

    const fast = createFastBatchHarness(false);
    const ref = createFastBatchHarness(true);
    drawDeliveryProjectile(fast.gfx, sample, true, 0.5, 250);
    drawDeliveryProjectile(ref.gfx, sample, true, 0.5, 250);
    const fastStats = getFastWebGLGraphicsBatchStats(fast.gfx)!;
    const fastOut = fast.render();
    const refOut = ref.render();
    expect(fastStats.triCount).toBe(14);
    expect(fastStats.legacyCmdCount).toBe(0);
    expect(fast.counters.fallbackFillTriangle).toBe(0);
    expect(ref.counters.fallbackFillTriangle).toBe(14);
    expect(fastOut.vertexCount).toBe(42);
    expect(fastOut.vertexCount).toBe(refOut.vertexCount);
    expect(Array.from(fastOut.f32)).toEqual(Array.from(refOut.f32));
    expect(Array.from(fastOut.u32)).toEqual(Array.from(refOut.u32));
  });

  it('3. AshtideScene live rapid_stream fast-path & fillDeliveryProjScratch (pierce_slug) clamp main-turret launch frames clear of barrels while leaving deployable & bounced shots unclamped', () => {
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
      fillDeliveryProjScratch: (p: Projectile, px: number, py: number, isRedline: boolean) => DeliveryProjectileSnapshot;
      renderWorld: (alpha: number) => void;
    };

    const sim = createSimState(5901, { turretSpec: DEFAULT_TURRET_SPEC });
    sim.phase = 'combat';
    sim.turret.x = 270;
    sim.turret.y = 840;
    sim.turret.aimAngle = -Math.PI / 2;
    scene.sim = sim;
    scene.damageNumberPool = new DamageNumberPool();
    scene.damageNumberRenderer = { render: () => {} };
    scene.overlayGfx = new StrictWebGLSpy();
    scene.overheatReticleLabel = makeLabel();
    scene.sweepCalloutLabel = makeLabel();
    scene.onboardingHintLabel = makeLabel();

    // A. fillDeliveryProjScratch contract for escalating_lance, pierce_slug & rapid_stream
    // Including exact birth-frame fwd=34 & fwd=37 (@tide-qa 03:15 real-Chrome finding: clear r=54/48/39.5 muzzle tips!)
    const slugNear: Projectile = {
      id: 1,
      weaponId: 'ridgebreaker',
      x: 270,
      y: 840 - 60,
      prevX: 270,
      prevY: 840 - 44,
      vx: 0,
      vy: -960,
      damage: 40,
      baseDamage: 40,
      radius: 6,
      pierceLeft: 3,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      lifeTicks: 60,
      traveledDist: 60,
      maxRange: 900,
      hitIds: [],
      isCrit: true,
      inRedline: true,
      delivery: 'pierce_slug',
    };
    const slugBirthSnap = scene.fillDeliveryProjScratch(slugNear, 270, 840 - 37, true);
    expect(840 - slugBirthSnap.y, 'pierce_slug birth fwd=37 projects clear of r=50 twin-rail flared brake').toBeGreaterThanOrEqual(60);
    expect(
      (840 - slugBirthSnap.y) - (slugBirthSnap.muzzleTailClampDist ?? 0),
      'pierce_slug birth rear edge pins strictly at r=50 muzzle wall',
    ).toBeCloseTo(50, 4);

    const slugMidSnap = scene.fillDeliveryProjScratch(slugNear, slugNear.x, slugNear.y, true);
    expect(slugMidSnap.muzzleTailClampDist).toBeDefined();
    expect((840 - slugMidSnap.y) - slugMidSnap.muzzleTailClampDist!).toBeCloseTo(50, 4);

    const slugFar: Projectile = { ...slugNear, id: 2, y: 840 - 140, traveledDist: 140 };
    expect(scene.fillDeliveryProjScratch(slugFar, slugFar.x, slugFar.y, true).muzzleTailClampDist).toBeUndefined();

    const slugDeployable: Projectile = { ...slugNear, id: 3, isDeployableShot: true };
    expect(scene.fillDeliveryProjScratch(slugDeployable, slugDeployable.x, slugDeployable.y, false).muzzleTailClampDist).toBeUndefined();

    const slugBounced: Projectile = { ...slugNear, id: 4, bouncedCount: 1 };
    expect(scene.fillDeliveryProjScratch(slugBounced, slugBounced.x, slugBounced.y, true).muzzleTailClampDist).toBeUndefined();

    // Exact @tide-qa 03:15 real-Chrome birth-frame test for escalating_lance (fwd=34 & fwd=37)
    const lanceBirth: Projectile = {
      ...slugNear,
      id: 6,
      weaponId: 'ashlance',
      delivery: 'escalating_lance',
      radius: 5,
      y: 840 - 37,
      prevY: 840 - 34,
      traveledDist: 37,
    };
    const lanceBirthSnap = scene.fillDeliveryProjScratch(lanceBirth, 270, 840 - 37, true);
    expect(840 - lanceBirthSnap.y, 'escalating_lance birth fwd=37 projects clear of r=57.5 mitered spearhead crown').toBeGreaterThanOrEqual(61.5);
    expect(
      (840 - lanceBirthSnap.y) - (lanceBirthSnap.muzzleTailClampDist ?? 0),
      'escalating_lance birth rear edge pins strictly at r=57.5 muzzle wall (0px overlap with mitered spearhead/crown/collar/Ring 2)',
    ).toBeCloseTo(57.5, 4);

    const rapidNear: Projectile = {
      ...slugNear,
      id: 5,
      weaponId: 'ashrain',
      delivery: 'rapid_stream',
      y: 840 - 46,
      traveledDist: 46,
    };
    const rapidNearSnap = scene.fillDeliveryProjScratch(rapidNear, rapidNear.x, rapidNear.y, true);
    expect(rapidNearSnap.muzzleTailClampDist).toBeDefined();
    expect((840 - rapidNearSnap.y) - rapidNearSnap.muzzleTailClampDist!).toBeCloseTo(40, 4);

    // B. End-to-end rapid_stream fast-path in AshtideScene:
    // 1) Birth-frame fwd=34/37 & emerging fwd=46 Redline+Crit bolts MUST keep Pass-1 backing, Pass-2 outer sheath AND Pass-3 core
    //    strictly outside r=40.0 rotary muzzle crown (y <= 840 - 40.0 = 800.0)!
    const fxSpy = new StrictWebGLSpy();
    const worldSpy = new StrictWebGLSpy();
    const hudSpy = new StrictWebGLSpy();
    scene.fxGfx = fxSpy;
    scene.worldGfx = worldSpy;
    scene.hudGfx = hudSpy;
    for (const fwd of [34, 37, 46] as const) {
      fxSpy.clear();
      worldSpy.clear();
      sim.projectiles = [
        {
          ...rapidNear,
          id: 100 + fwd,
          x: 270,
          y: 840 - fwd,
          prevX: 270,
          prevY: 840 - fwd,
          isCrit: true,
          inRedline: true,
        },
      ];
      scene.renderWorld(1);
      const bkTris = fxSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
      const fgTris = fxSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
      expect(bkTris.length, `rapid fwd=${fwd} emits Pass-1 backing`).toBeGreaterThanOrEqual(2);
      expect(fgTris.length, `rapid fwd=${fwd} emits Pass-2 sheath + Pass-3 core`).toBeGreaterThanOrEqual(4);
      const maxYAll = Math.max(...fxSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(
        maxYAll,
        `rapid_stream fwd=${fwd} Pass-1/Pass-2/Pass-3 rear must clear r=40.0 rotary barrel crown (y<=800.01)`,
      ).toBeLessThanOrEqual(800.01);
    }

    // 2) [R31 #1 P0] Corrupted non-finite / zero velocity rapid_stream projectiles must emit 0 triangles
    fxSpy.clear();
    worldSpy.clear();
    sim.projectiles = [];
    scene.renderWorld(1);
    const baselineTris = fxSpy.triangles.length;
    fxSpy.clear();
    worldSpy.clear();
    sim.projectiles = [
      { ...rapidNear, id: 190, x: 270, y: 400, prevX: 270, prevY: 400, vx: Number.POSITIVE_INFINITY, vy: -600 },
      { ...rapidNear, id: 191, x: 270, y: 400, prevX: 270, prevY: 400, vx: Number.NaN, vy: -600 },
      { ...rapidNear, id: 192, x: 270, y: 400, prevX: 270, prevY: 400, vx: 0, vy: 0 },
    ];
    scene.renderWorld(1);
    expect(fxSpy.triangles.length - baselineTris, 'corrupted/zero-vel rapid_stream emits 0 extra tris').toBe(0);

    // 3) Deployable & bounced rapid_stream shots at fwd=46 MUST remain unclamped
    fxSpy.clear();
    worldSpy.clear();
    sim.projectiles = [
      {
        ...rapidNear,
        id: 102,
        x: 270,
        y: 840 - 46,
        prevX: 270,
        prevY: 840 - 46,
        isDeployableShot: true,
        isCrit: false,
        inRedline: false,
      },
    ];
    scene.renderWorld(1);
    const depBackingTris = fxSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
    expect(depBackingTris.length).toBeGreaterThanOrEqual(2);
    const maxYDep = Math.max(...depBackingTris.flatMap((t) => [t.y0, t.y1, t.y2]));
    expect(maxYDep, 'deployable rapid_stream shot must remain unclamped (20px tail -> y=814)').toBeCloseTo(814, 1);

    fxSpy.clear();
    worldSpy.clear();
    sim.projectiles = [
      {
        ...rapidNear,
        id: 104,
        x: 270,
        y: 840 - 46,
        prevX: 270,
        prevY: 840 - 46,
        bouncedCount: 1,
        isCrit: false,
        inRedline: false,
      },
    ];
    scene.renderWorld(1);
    const bouncedBkTris = fxSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
    expect(bouncedBkTris.length).toBeGreaterThanOrEqual(2);
    const maxYBounced = Math.max(...bouncedBkTris.flatMap((t) => [t.y0, t.y1, t.y2]));
    expect(maxYBounced, 'bounced rapid_stream shot must remain unclamped (28px tail -> y=822)').toBeCloseTo(822, 1);

    // 4) Pierce_slug & escalating_lance live birth-frame (fwd=37) MUST clear r=50 twin-rail brake & r=57.5 spearhead crown in full renderWorld
    fxSpy.clear();
    worldSpy.clear();
    sim.projectiles = [
      { ...slugNear, id: 103, x: 270, y: 840 - 37, prevX: 270, prevY: 840 - 37 },
    ];
    scene.renderWorld(1);
    const slugBkTris = fxSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
    expect(slugBkTris.length).toBeGreaterThanOrEqual(6);
    const maxYSlug = Math.max(...fxSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
    expect(maxYSlug, 'pierce_slug birth fwd=37 must clear r=50 twin-rail brake (y<=790.01)').toBeLessThanOrEqual(790.01);

    fxSpy.clear();
    worldSpy.clear();
    sim.projectiles = [
      { ...lanceBirth, id: 105, x: 270, y: 840 - 37, prevX: 270, prevY: 840 - 37 },
    ];
    scene.renderWorld(1);
    const lanceBkTris = fxSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
    expect(lanceBkTris.length).toBeGreaterThanOrEqual(3);
    const maxYLance = Math.max(...fxSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
    expect(maxYLance, 'escalating_lance birth fwd=37 must clear r=57.5 mitered spearhead crown (y<=782.51)').toBeLessThanOrEqual(782.51);
  });
});
