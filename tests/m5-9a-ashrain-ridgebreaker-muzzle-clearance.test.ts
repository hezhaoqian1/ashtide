import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  drawDeliveryProjectile,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/index.ts';
import { installFastWebGLGraphicsBatch } from '../src/render/fastGraphicsBatch.ts';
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
    const fastOut = fast.render();
    const refOut = ref.render();
    expect(fastOut.vertexCount).toBeGreaterThan(0);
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

          // Non-finite and large clamps (>= fullWake + 20) are bit-for-bit identical to undefined
          for (const equiv of [undefined, Number.NaN, Infinity, -Infinity, fullWake + 20] as const) {
            const spy = new StrictWebGLSpy();
            drawDeliveryProjectile(spy, { ...baseProj, muzzleTailClampDist: equiv }, true, 0.5, 250);
            expect(spy.triangles, `${hLabel} equiv=${String(equiv)}`).toEqual(baseSpy.triangles);
          }

          // Sweep clampLimit 1px at a time from 4..84 to prove exact 0.00px Pass-1 & Pass-2 overhang + C0 continuity (0px handoff pop)
          let prevWakeRear = 0;
          for (let clampDist = 4; clampDist <= 84; clampDist += 2) {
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
    const fastOut = fast.render();
    const refOut = ref.render();
    expect(fastOut.vertexCount).toBeGreaterThan(0);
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

    // A. fillDeliveryProjScratch contract for pierce_slug & rapid_stream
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
    expect(scene.fillDeliveryProjScratch(slugNear, slugNear.x, slugNear.y, true).muzzleTailClampDist).toBe(16);

    const slugFar: Projectile = { ...slugNear, id: 2, y: 840 - 140, traveledDist: 140 };
    expect(scene.fillDeliveryProjScratch(slugFar, slugFar.x, slugFar.y, true).muzzleTailClampDist).toBeUndefined();

    const slugDeployable: Projectile = { ...slugNear, id: 3, isDeployableShot: true };
    expect(scene.fillDeliveryProjScratch(slugDeployable, slugDeployable.x, slugDeployable.y, false).muzzleTailClampDist).toBeUndefined();

    const slugBounced: Projectile = { ...slugNear, id: 4, bouncedCount: 1 };
    expect(scene.fillDeliveryProjScratch(slugBounced, slugBounced.x, slugBounced.y, true).muzzleTailClampDist).toBeUndefined();

    const rapidNear: Projectile = {
      ...slugNear,
      id: 5,
      weaponId: 'ashrain',
      delivery: 'rapid_stream',
      y: 840 - 46,
      traveledDist: 46,
    };
    expect(scene.fillDeliveryProjScratch(rapidNear, rapidNear.x, rapidNear.y, true).muzzleTailClampDist).toBe(10);

    // B. End-to-end rapid_stream fast-path in AshtideScene: emerging Redline+Crit bolt at fwd=46 (fullTail=42)
    // MUST clamp tailLen to 10px (maxY <= 840 - 36 = 804), NEVER extending down to 840 - 4 = 836 over the M5-5 rotary barrels!
    const fxSpy = new StrictWebGLSpy();
    const worldSpy = new StrictWebGLSpy();
    const hudSpy = new StrictWebGLSpy();
    scene.fxGfx = fxSpy;
    scene.worldGfx = worldSpy;
    scene.hudGfx = hudSpy;
    sim.projectiles = [
      {
        ...rapidNear,
        id: 101,
        x: 270,
        y: 840 - 46,
        prevX: 270,
        prevY: 840 - 46,
        isCrit: true,
        inRedline: true,
      },
    ];
    scene.renderWorld(1);
    const backingTris = fxSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
    expect(backingTris.length).toBeGreaterThanOrEqual(2);
    const maxYMain = Math.max(...backingTris.flatMap((t) => [t.y0, t.y1, t.y2]));
    // Turret pivot is y=840; r=36 rotary muzzle crown is y=804. Unclamped 42px tail would reach y=836!
    expect(maxYMain, 'rapid_stream emerging bolt rear must clear r=36 rotary barrel crown (y<=804.01)').toBeLessThanOrEqual(804.01);

    // Deployable rapid_stream shot at same position must stay unclamped (20px tail -> y = 840 - 46 + 20 = 814)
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

    // Pierce_slug live launch frame at fwd=60 (fullWake=66) MUST clear r=44 twin-rail crown (y <= 796), NEVER reaching y=846 behind pivot!
    fxSpy.clear();
    worldSpy.clear();
    sim.projectiles = [
      {
        ...slugNear,
        id: 103,
        x: 270,
        y: 840 - 60,
        prevX: 270,
        prevY: 840 - 60,
      },
    ];
    scene.renderWorld(1);
    const slugBkTris = fxSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
    expect(slugBkTris.length).toBeGreaterThanOrEqual(6);
    const maxYSlug = Math.max(...slugBkTris.flatMap((t) => [t.y0, t.y1, t.y2]));
    expect(maxYSlug, 'pierce_slug emerging wake+backing must clear r=44 twin-rail crown (y<=796.01)').toBeLessThanOrEqual(796.01);
  });
});
