import { describe, expect, it } from 'vitest';
import {
  drawDeliveryProjectile,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/index.ts';
import { installFastWebGLGraphicsBatch } from '../src/render/fastGraphicsBatch.ts';

const DARK_BACKING_HEX = 0x0d1015;
const GROUND_CUE_BACKING_PAD_PX = 2.0;
const CHEVRON_W = 2.0;
const EXACT_SPEAR_BACKING_PAD_PX = 1.2;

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

interface RecordedPoly {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class StrictWebGLSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly forbiddenCalls: string[] = [];
  fillStyleCalls = 0;
  orphanFillStyleCalls = 0;
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;
  private stylePendingDraw = false;

  fillStyle(color: number, alpha = 1): this {
    if (this.stylePendingDraw) {
      this.orphanFillStyleCalls += 1;
    }
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    this.stylePendingDraw = true;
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
    this.stylePendingDraw = false;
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

  finalizeAndCountOrphanFillStyles(): number {
    return this.orphanFillStyleCalls + (this.stylePendingDraw ? 1 : 0);
  }

  assertAllFinite(label: string): void {
    for (let i = 0; i < this.triangles.length; i += 1) {
      const t = this.triangles[i]!;
      expect(
        Number.isFinite(t.x0) &&
          Number.isFinite(t.y0) &&
          Number.isFinite(t.x1) &&
          Number.isFinite(t.y1) &&
          Number.isFinite(t.x2) &&
          Number.isFinite(t.y2),
        `${label}: tri[${i}] must have finite coordinates`,
      ).toBe(true);
    }
  }
}

class StrictCanvas2DSpy {
  readonly polys: RecordedPoly[] = [];
  readonly forbiddenCalls: string[] = [];
  fillStyleCalls = 0;
  orphanFillStyleCalls = 0;
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;
  private pts: Array<readonly [number, number]> = [];
  private stylePendingDraw = false;

  fillStyle(color: number, alpha = 1): this {
    if (this.stylePendingDraw) {
      this.orphanFillStyleCalls += 1;
    }
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    this.stylePendingDraw = true;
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
    this.stylePendingDraw = false;
    this.polys.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      points: this.pts.slice(),
    });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  finalizeAndCountOrphanFillStyles(): number {
    return this.orphanFillStyleCalls + (this.stylePendingDraw ? 1 : 0);
  }
}

function createFastBatchHarness(forceFillTriangleFallback = false) {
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
    pipelines: {
      set: () => pipeline,
      preBatch: () => {},
      postBatch: () => {},
    },
  };

  const camera = {
    alpha: 1,
    scrollX: 0,
    scrollY: 0,
    matrix: { matrix: [1, 0, 0, 1, 0, 0] },
    addToRenderList: () => {},
  };

  const counters = {
    fillStyleCalls: 0,
    strokePathCalls: 0,
  };

  const gfx = {
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    alpha: 1,
    scrollFactorX: 1,
    scrollFactorY: 1,
    pipeline,
    defaultFillColor: -1,
    defaultFillAlpha: 1,
    defaultStrokeColor: -1,
    defaultStrokeAlpha: 1,
    defaultStrokeWidth: 1,
    _lineWidth: 1,
    commandBuffer: [] as Array<number | boolean>,
    clear() {
      gfx.commandBuffer.length = 0;
      return gfx;
    },
    fillStyle(c: number, a = 1) {
      gfx.commandBuffer.push(7, c, a);
      return gfx;
    },
    lineStyle(w: number, c: number, a = 1) {
      gfx.commandBuffer.push(6, w, c, a);
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      gfx.commandBuffer.push(10, x0, y0, x1, y1, x2, y2);
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      gfx.commandBuffer.push(3, x, y, w, h);
      return gfx;
    },
    beginPath() {
      gfx.commandBuffer.push(1);
      return gfx;
    },
    moveTo(x: number, y: number) {
      gfx.commandBuffer.push(5, x, y);
      return gfx;
    },
    lineTo(x: number, y: number) {
      gfx.commandBuffer.push(4, x, y);
      return gfx;
    },
    closePath() {
      gfx.commandBuffer.push(2);
      return gfx;
    },
    fillPath() {
      gfx.commandBuffer.push(8);
      return gfx;
    },
    strokePath() {
      counters.strokePathCalls += 1;
      gfx.commandBuffer.push(9);
      return gfx;
    },
    renderWebGL() {},
    renderCanvas() {},
    preDestroy() {},
  };

  expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);

  const installedFillStyle = gfx.fillStyle;
  gfx.fillStyle = function trackedFillStyle(c: number, a = 1) {
    counters.fillStyleCalls += 1;
    return installedFillStyle.call(gfx, c, a) as typeof gfx;
  };

  if (forceFillTriangleFallback) {
    const installedFillTriangle = gfx.fillTriangle;
    gfx.fillTriangle = function fallbackFillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) {
      return installedFillTriangle.call(gfx, x0, y0, x1, y1, x2, y2) as typeof gfx;
    };
  }

  const render = () => {
    flushed.length = 0;
    pipeline.vertexCount = 0;
    pipeline.currentBatch = null;
    (gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(
      renderer,
      gfx,
      camera,
    );
    pipeline.flush();
    let total = 0;
    for (const c of flushed) total += c.vertexCount;
    const outF32 = new Float32Array(total * 7);
    const outU32 = new Uint32Array(total * 7);
    let off = 0;
    for (const c of flushed) {
      outF32.set(c.f32, off);
      outU32.set(c.u32, off);
      off += c.vertexCount * 7;
    }
    return { f32: outF32, u32: outU32, vertexCount: total };
  };

  return { gfx, counters, render };
}

function unitDir(vx: number, vy: number): { dirX: number; dirY: number; perpX: number; perpY: number } {
  const speed = Math.hypot(vx, vy);
  const dirX = speed > 1e-4 ? vx / speed : 0;
  const dirY = speed > 1e-4 ? vy / speed : -1;
  return { dirX, dirY, perpX: -dirY, perpY: dirX };
}

function triAxialRange(
  t: RecordedTri,
  px: number,
  py: number,
  dirX: number,
  dirY: number,
): { minAx: number; maxAx: number } {
  const a0 = (t.x0 - px) * dirX + (t.y0 - py) * dirY;
  const a1 = (t.x1 - px) * dirX + (t.y1 - py) * dirY;
  const a2 = (t.x2 - px) * dirX + (t.y2 - py) * dirY;
  return {
    minAx: Math.min(a0, a1, a2),
    maxAx: Math.max(a0, a1, a2),
  };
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
    const r = triAxialRange(t, px, py, dirX, dirY);
    if (r.minAx < minAx) minAx = r.minAx;
  }
  return minAx;
}

function minInwardPolygonDistance(
  verts: readonly (readonly [number, number])[],
  px: number,
  py: number,
): number {
  let area2 = 0;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    area2 += ax * by - ay * bx;
  }
  const sign = area2 >= 0 ? 1 : -1;
  let minDist = Infinity;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    const len = Math.hypot(bx - ax, by - ay);
    const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const d = (sign * cross) / len;
    if (d < minDist) minDist = d;
  }
  return minDist;
}

function minTriangleNormalClearance(bk: RecordedTri, fg: RecordedTri): number {
  const bkVerts: readonly (readonly [number, number])[] = [
    [bk.x0, bk.y0],
    [bk.x1, bk.y1],
    [bk.x2, bk.y2],
  ];
  const fgVerts: readonly (readonly [number, number])[] = [
    [fg.x0, fg.y0],
    [fg.x1, fg.y1],
    [fg.x2, fg.y2],
  ];
  let minD = Infinity;
  for (const [vx, vy] of fgVerts) {
    const d = minInwardPolygonDistance(bkVerts, vx, vy);
    if (d < minD) minD = d;
  }
  return minD;
}

function expectedSpearLen(piercedCount: number, inRedline: boolean): number {
  const ramp = Math.min(1, Math.max(0, piercedCount / 5));
  return 38 + ramp * 22 + (inRedline ? 6 : 0);
}

function expectedVisibleChevrons(piercedCount: number, tailLen: number): number {
  const maxChevrons = Math.min(4, 1 + piercedCount);
  let count = 0;
  for (let c = 0; c < maxChevrons; c += 1) {
    if (6 + c * 9 + 3.8 <= tailLen + 1e-6) {
      count = c + 1;
    } else {
      break;
    }
  }
  return count;
}

function assertSpearheadInvariant(
  pass1Bks: readonly RecordedTri[],
  fgTris: readonly RecordedTri[],
  px: number,
  py: number,
  dirX: number,
  dirY: number,
  perpX: number,
  perpY: number,
  piercedCount: number,
  label: string,
): void {
  const ramp = Math.min(1, Math.max(0, piercedCount / 5));
  const sheathW = 5.2 + ramp * 2.6;
  const spearHalfW = sheathW * 0.84;

  expect(pass1Bks.length, `${label}: Pass 1 has sheath + spearhead`).toBeGreaterThanOrEqual(3);
  expect(fgTris.length, `${label}: Pass 2 has sheath + spearhead + spine`).toBeGreaterThanOrEqual(5);

  const spearFg = fgTris[2]!;
  const spearBk = pass1Bks[2]!;

  expect(spearFg.x0, `${label}: fgTris[2].x0`).toBeCloseTo(px + dirX * 8 + perpX * spearHalfW, 5);
  expect(spearFg.y0, `${label}: fgTris[2].y0`).toBeCloseTo(py + dirY * 8 + perpY * spearHalfW, 5);
  expect(spearFg.x1, `${label}: fgTris[2].x1`).toBeCloseTo(px + dirX * 21, 5);
  expect(spearFg.y1, `${label}: fgTris[2].y1`).toBeCloseTo(py + dirY * 21, 5);
  expect(spearFg.x2, `${label}: fgTris[2].x2`).toBeCloseTo(px + dirX * 8 - perpX * spearHalfW, 5);
  expect(spearFg.y2, `${label}: fgTris[2].y2`).toBeCloseTo(py + dirY * 8 - perpY * spearHalfW, 5);

  const clearance = minTriangleNormalClearance(spearBk, spearFg);
  expect(clearance, `${label}: spearhead normal backing clearance >= 1.2px`).toBeGreaterThanOrEqual(
    EXACT_SPEAR_BACKING_PAD_PX - 1e-4,
  );
}

describe('M5-8A Ashlance (escalating_lance) Projectile Rear-Tail Muzzle Clearance', () => {
  const PX = 270;
  const PY = 500;
  const HEADINGS = [
    ['up', 0, -900],
    ['trifurcate-left', -240, -867],
    ['trifurcate-right', 240, -867],
    ['diagonal', 520, -680],
    ['right', 900, 0],
  ] as const;

  it('1. unclamped (undefined, NaN, +Infinity, -Infinity, >spearLen) matches exact legacy geometry (38..66px rear extent, all 1..4 chevrons, fgTris[2] spearhead)', () => {
    for (const [hLabel, vx, vy] of HEADINGS) {
      const { dirX, dirY, perpX, perpY } = unitDir(vx, vy);
      for (const piercedCount of [0, 1, 2, 3, 4, 5] as const) {
        for (const inRedline of [false, true] as const) {
          const spearLen = expectedSpearLen(piercedCount, inRedline);
          const expectedChevs = Math.min(4, 1 + piercedCount);

          const baseSpy = new StrictWebGLSpy();
          const baseProj: DeliveryProjectileSnapshot = {
            x: PX,
            y: PY,
            vx,
            vy,
            radius: 5,
            delivery: 'escalating_lance',
            piercedCount,
            inRedline,
          };
          drawDeliveryProjectile(baseSpy, baseProj, false, 0, 250);
          expect(baseSpy.strokePathCalls).toBe(0);
          expect(baseSpy.forbiddenCalls).toEqual([]);
          expect(baseSpy.finalizeAndCountOrphanFillStyles()).toBe(0);
          baseSpy.assertAllFinite(`unclamped(${hLabel},p=${piercedCount},red=${inRedline})`);

          const pass1Bks = baseSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const fgTris = baseSpy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);

          expect(pass1Bks.length).toBe(3 + 4 * expectedChevs);
          expect(fgTris.length).toBe(5 + 4 * expectedChevs);
          expect(Math.max(...pass1Bks.map((t) => t.order))).toBeLessThan(
            Math.min(...fgTris.map((t) => t.order)),
          );

          // Exact legacy rear extent (38..66px sheath, 0.8*spearLen spine)
          expect(minAxialOfTris(pass1Bks.slice(0, 2), PX, PY, dirX, dirY)).toBeCloseTo(
            -spearLen,
            5,
          );
          expect(minAxialOfTris(fgTris.slice(0, 2), PX, PY, dirX, dirY)).toBeCloseTo(-spearLen, 5);
          expect(minAxialOfTris(fgTris.slice(-2), PX, PY, dirX, dirY)).toBeCloseTo(
            -spearLen * 0.8,
            5,
          );
          assertSpearheadInvariant(
            pass1Bks,
            fgTris,
            PX,
            PY,
            dirX,
            dirY,
            perpX,
            perpY,
            piercedCount,
            `unclamped(${hLabel},p=${piercedCount},red=${inRedline})`,
          );

          // Non-finite and >spearLen muzzleTailClampDist must be bit-for-bit identical to undefined
          for (const equivClamp of [
            undefined,
            Number.NaN,
            Number.POSITIVE_INFINITY,
            Number.NEGATIVE_INFINITY,
            spearLen + 40,
          ] as const) {
            const cmpSpy = new StrictWebGLSpy();
            drawDeliveryProjectile(
              cmpSpy,
              { ...baseProj, muzzleTailClampDist: equivClamp },
              false,
              0,
              250,
            );
            expect(cmpSpy.strokePathCalls).toBe(0);
            expect(cmpSpy.finalizeAndCountOrphanFillStyles()).toBe(0);
            expect(cmpSpy.triangles).toEqual(baseSpy.triangles);
            expect(cmpSpy.fillStyleCalls).toBe(baseSpy.fillStyleCalls);
          }
        }
      }
    }
  });

  it('2. clamped (4, 12, 20, 30, 0, -10) constrains Pass-1 & Pass-2 sheath, spine, and chevrons strictly behind clampedTail + pad while preserving fgTris[2] spearhead', () => {
    const clampSamples = [4, 12, 20, 30, 0, -10] as const;

    for (const [hLabel, vx, vy] of HEADINGS) {
      const { dirX, dirY, perpX, perpY } = unitDir(vx, vy);
      for (const piercedCount of [0, 2, 3, 5] as const) {
        for (const inRedline of [false, true] as const) {
          const spearLen = expectedSpearLen(piercedCount, inRedline);

          for (const rawClamp of clampSamples) {
            const clampedTail = Math.max(4, Math.min(spearLen, rawClamp));
            const expectedSpineTail = Math.min(spearLen * 0.8, clampedTail);
            const expectedChevs = expectedVisibleChevrons(piercedCount, clampedTail);
            const label = `clamped(${hLabel},p=${piercedCount},red=${inRedline},clamp=${rawClamp})`;

            const spy = new StrictWebGLSpy();
            const proj: DeliveryProjectileSnapshot = Object.freeze({
              x: PX,
              y: PY,
              vx,
              vy,
              radius: 5,
              delivery: 'escalating_lance',
              piercedCount,
              inRedline,
              muzzleTailClampDist: rawClamp,
            });
            drawDeliveryProjectile(spy, proj, true, 0.5, 250);

            expect(spy.strokePathCalls, `${label}: 0 strokePath`).toBe(0);
            expect(spy.forbiddenCalls, `${label}: 0 forbidden calls`).toEqual([]);
            expect(
              spy.finalizeAndCountOrphanFillStyles(),
              `${label}: 0 orphan fillStyle`,
            ).toBe(0);
            spy.assertAllFinite(label);

            const pass1Bks = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
            const fgTris = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);

            expect(pass1Bks.length, `${label}: Pass 1 tri count`).toBe(3 + 4 * expectedChevs);
            expect(fgTris.length, `${label}: Pass 2 tri count`).toBe(5 + 4 * expectedChevs);
            expect(Math.max(...pass1Bks.map((t) => t.order))).toBeLessThan(
              Math.min(...fgTris.map((t) => t.order)),
            );

            // Sheath (Pass 1 & Pass 2) and Spine (Pass 2) exact rear axial bounds
            expect(minAxialOfTris(pass1Bks.slice(0, 2), PX, PY, dirX, dirY)).toBeCloseTo(
              -clampedTail,
              5,
            );
            expect(minAxialOfTris(fgTris.slice(0, 2), PX, PY, dirX, dirY)).toBeCloseTo(
              -clampedTail,
              5,
            );
            expect(minAxialOfTris(fgTris.slice(-2), PX, PY, dirX, dirY)).toBeCloseTo(
              -expectedSpineTail,
              5,
            );

            // Global rear-vertex clearance across Pass 1 and Pass 2:
            // With 0 chevrons: exact 0px overhang past -clampedTail.
            // With chevrons: angled wing half-width pad <= chevronW * 0.5 (fg) / (chevronW + 2) * 0.5 (backing).
            const fgRearPad = expectedChevs === 0 ? 0 : CHEVRON_W * 0.5;
            const bkRearPad =
              expectedChevs === 0 ? 0 : (CHEVRON_W + GROUND_CUE_BACKING_PAD_PX) * 0.5;
            expect(
              minAxialOfTris(fgTris, PX, PY, dirX, dirY),
              `${label}: Pass-2 rear vertex >= -(clampedTail + ${fgRearPad})`,
            ).toBeGreaterThanOrEqual(-(clampedTail + fgRearPad) - 1e-5);
            expect(
              minAxialOfTris(pass1Bks, PX, PY, dirX, dirY),
              `${label}: Pass-1 rear vertex >= -(clampedTail + ${bkRearPad})`,
            ).toBeGreaterThanOrEqual(-(clampedTail + bkRearPad) - 1e-5);

            // Spearhead triangle strictly remains at fgTris[2] & pass1Bks[2]
            assertSpearheadInvariant(
              pass1Bks,
              fgTris,
              PX,
              PY,
              dirX,
              dirY,
              perpX,
              perpY,
              piercedCount,
              label,
            );

            // Split passMode ('backing' + 'foreground') matches combined 'both'
            const splitBk = new StrictWebGLSpy();
            const splitFg = new StrictWebGLSpy();
            drawDeliveryProjectile(splitBk, proj, true, 0.5, 250, undefined, undefined, false, 'backing');
            drawDeliveryProjectile(splitFg, proj, true, 0.5, 250, undefined, undefined, false, 'foreground');
            expect(splitBk.finalizeAndCountOrphanFillStyles()).toBe(0);
            expect(splitFg.finalizeAndCountOrphanFillStyles()).toBe(0);
            expect(splitBk.triangles.length).toBe(pass1Bks.length);
            expect(splitFg.triangles.length).toBe(fgTris.length);
            expect(splitFg.triangles[2]).toEqual({ ...fgTris[2]!, order: 2 });
          }
        }
      }
    }
  });

  it('3. chevrons emerge monotonically as muzzleTailClampDist grows (<9.8->0, 10->1, 19->2, 28->3, 37->4 when pierced>=3)', () => {
    const sweep = [
      -10, 0, 4, 9.7, 9.8, 10, 12, 18.7, 18.8, 19, 20, 27.7, 27.8, 28, 30, 36.7, 36.8, 37, 50, 70,
    ] as const;

    for (const piercedCount of [0, 1, 2, 3, 5] as const) {
      let prevDrawn = 0;
      const countsByClamp = new Map<number, number>();
      for (const d of sweep) {
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(
          spy,
          {
            x: PX,
            y: PY,
            vx: 0,
            vy: -900,
            radius: 5,
            delivery: 'escalating_lance',
            piercedCount,
            muzzleTailClampDist: d,
          },
          false,
          0,
          250,
        );
        expect(spy.finalizeAndCountOrphanFillStyles()).toBe(0);

        const pass1Bks = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
        const fgTris = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        const bkChevs = (pass1Bks.length - 3) / 4;
        const fgChevs = (fgTris.length - 5) / 4;
        expect(bkChevs, `p=${piercedCount} d=${d}: Pass-1 and Pass-2 chevron counts match`).toBe(
          fgChevs,
        );
        expect(fgChevs, `p=${piercedCount} d=${d}: monotonic non-decreasing`).toBeGreaterThanOrEqual(
          prevDrawn,
        );
        prevDrawn = fgChevs;
        countsByClamp.set(d, fgChevs);
      }

      if (piercedCount >= 3) {
        expect(countsByClamp.get(-10)).toBe(0);
        expect(countsByClamp.get(0)).toBe(0);
        expect(countsByClamp.get(4)).toBe(0);
        expect(countsByClamp.get(9.7)).toBe(0);
        expect(countsByClamp.get(9.8)).toBe(1);
        expect(countsByClamp.get(10)).toBe(1);
        expect(countsByClamp.get(18.7)).toBe(1);
        expect(countsByClamp.get(18.8)).toBe(2);
        expect(countsByClamp.get(19)).toBe(2);
        expect(countsByClamp.get(27.7)).toBe(2);
        expect(countsByClamp.get(27.8)).toBe(3);
        expect(countsByClamp.get(28)).toBe(3);
        expect(countsByClamp.get(36.7)).toBe(3);
        expect(countsByClamp.get(36.8)).toBe(4);
        expect(countsByClamp.get(37)).toBe(4);
      } else {
        expect(countsByClamp.get(4)).toBe(0);
        expect(countsByClamp.get(9.7)).toBe(0);
        expect(countsByClamp.get(37)).toBe(1 + piercedCount);
      }
    }
  });

  it('4. trifurcate-prism muzzle-exit scenario keeps all 3 spears clear of the r=53.5px barrel needle tip', () => {
    const turretX = 270;
    const turretY = 855;
    const muzzleTipRadius = 53.5;
    const spreadAngles = [-Math.PI / 2 - 0.14, -Math.PI / 2, -Math.PI / 2 + 0.14] as const;

    for (const ang of spreadAngles) {
      const dirX = Math.cos(ang);
      const dirY = Math.sin(ang);
      // Newly fired spear just past the needle tip (r = 57.5px -> clearance = 4.0px)
      const spawnDist = muzzleTipRadius + 4.0;
      const px = turretX + dirX * spawnDist;
      const py = turretY + dirY * spawnDist;

      const spy = new StrictWebGLSpy();
      drawDeliveryProjectile(
        spy,
        {
          x: px,
          y: py,
          vx: dirX * 900,
          vy: dirY * 900,
          radius: 5,
          delivery: 'escalating_lance',
          piercedCount: 0,
          inRedline: true,
          muzzleTailClampDist: spawnDist - muzzleTipRadius,
        },
        true,
        1,
        250,
      );
      expect(spy.finalizeAndCountOrphanFillStyles()).toBe(0);

      for (const t of spy.triangles) {
        for (const [vx, vy] of [
          [t.x0, t.y0],
          [t.x1, t.y1],
          [t.x2, t.y2],
        ] as const) {
          const axialFromTurret = (vx - turretX) * dirX + (vy - turretY) * dirY;
          expect(
            axialFromTurret,
            `trifurcate spear(ang=${ang.toFixed(2)}) must stay strictly ahead of barrel tip r=${muzzleTipRadius}`,
          ).toBeGreaterThanOrEqual(muzzleTipRadius - 1e-4);
        }
      }
    }
  });

  it('5. preserves exact WebGL Fast-Batch, Canvas2D, and clipBounds parity with 0 strokePath & 0 orphan fillStyle', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly clamp: number | undefined;
      readonly clip: TurretClipBounds | undefined;
    }> = [
      { label: 'unclamped-unclipped', clamp: undefined, clip: undefined },
      { label: 'clampNeg10-floor4-unclipped', clamp: -10, clip: undefined },
      { label: 'clamp0-floor4-unclipped', clamp: 0, clip: undefined },
      { label: 'clamp4-0chevs-unclipped', clamp: 4, clip: undefined },
      { label: 'clamp12-1chev-unclipped', clamp: 12, clip: undefined },
      { label: 'clamp20-2chevs-unclipped', clamp: 20, clip: undefined },
      { label: 'clamp30-3chevs-unclipped', clamp: 30, clip: undefined },
      {
        label: 'clamp4-partial-clip-spearhead-out',
        clamp: 4,
        clip: { minX: 250, maxX: 290, minY: 492, maxY: 510 },
      },
      {
        label: 'clamp20-partial-clip-chevrons-out',
        clamp: 20,
        clip: { minX: 250, maxX: 290, minY: 475, maxY: 503 },
      },
      {
        label: 'clamp20-fully-clipped-out',
        clamp: 20,
        clip: { minX: 10, maxX: 40, minY: 10, maxY: 40 },
      },
    ];

    for (const c of cases) {
      const proj: DeliveryProjectileSnapshot = {
        x: PX,
        y: PY,
        vx: -180,
        vy: -880,
        radius: 5,
        delivery: 'escalating_lance',
        piercedCount: 4,
        inRedline: true,
        muzzleTailClampDist: c.clamp,
      };

      // 5A. WebGL spy vs Canvas2D spy parity
      const glSpy = new StrictWebGLSpy();
      const c2dSpy = new StrictCanvas2DSpy();
      drawDeliveryProjectile(glSpy, proj, true, 0.75, 250, c.clip);
      drawDeliveryProjectile(
        c2dSpy as unknown as GraphicsLike,
        proj,
        true,
        0.75,
        250,
        c.clip,
      );

      expect(glSpy.strokePathCalls, `${c.label}: WebGL 0 strokePath`).toBe(0);
      expect(c2dSpy.strokePathCalls, `${c.label}: Canvas2D 0 strokePath`).toBe(0);
      expect(glSpy.forbiddenCalls, `${c.label}: WebGL 0 forbidden calls`).toEqual([]);
      expect(c2dSpy.forbiddenCalls, `${c.label}: Canvas2D 0 forbidden calls`).toEqual([]);
      expect(
        glSpy.finalizeAndCountOrphanFillStyles(),
        `${c.label}: WebGL 0 orphan fillStyle`,
      ).toBe(0);
      expect(
        c2dSpy.finalizeAndCountOrphanFillStyles(),
        `${c.label}: Canvas2D 0 orphan fillStyle`,
      ).toBe(0);
      glSpy.assertAllFinite(`${c.label}: WebGL`);

      if (c.clip === undefined) {
        // Unclipped: every WebGL triangle maps 1-to-1 to a 3-point Canvas2D polygon with identical color/alpha/coords
        expect(c2dSpy.polys.length, `${c.label}: Canvas2D poly count matches WebGL tri count`).toBe(
          glSpy.triangles.length,
        );
        for (let i = 0; i < glSpy.triangles.length; i += 1) {
          const t = glSpy.triangles[i]!;
          const p = c2dSpy.polys[i]!;
          expect(p.color).toBe(t.color);
          expect(p.alpha).toBeCloseTo(t.alpha, 6);
          expect(p.points.length).toBe(3);
          expect(p.points[0]![0]).toBeCloseTo(t.x0, 5);
          expect(p.points[0]![1]).toBeCloseTo(t.y0, 5);
          expect(p.points[1]![0]).toBeCloseTo(t.x1, 5);
          expect(p.points[1]![1]).toBeCloseTo(t.y1, 5);
          expect(p.points[2]![0]).toBeCloseTo(t.x2, 5);
          expect(p.points[2]![1]).toBeCloseTo(t.y2, 5);
        }
      } else {
        // Clipped: both backends must obey clipBounds strictly and match total triangulated vertex count
        let c2dTriCount = 0;
        for (const p of c2dSpy.polys) {
          expect(p.points.length).toBeGreaterThanOrEqual(3);
          c2dTriCount += p.points.length - 2;
          for (const [x, y] of p.points) {
            expect(x).toBeGreaterThanOrEqual(c.clip.minX - 1e-5);
            expect(x).toBeLessThanOrEqual(c.clip.maxX + 1e-5);
            expect(y).toBeGreaterThanOrEqual(c.clip.minY - 1e-5);
            expect(y).toBeLessThanOrEqual(c.clip.maxY + 1e-5);
          }
        }
        expect(c2dTriCount, `${c.label}: clipped Canvas2D fan tri count == WebGL tri count`).toBe(
          glSpy.triangles.length,
        );
        for (const t of glSpy.triangles) {
          for (const x of [t.x0, t.x1, t.x2]) {
            expect(x).toBeGreaterThanOrEqual(c.clip.minX - 1e-5);
            expect(x).toBeLessThanOrEqual(c.clip.maxX + 1e-5);
          }
          for (const y of [t.y0, t.y1, t.y2]) {
            expect(y).toBeGreaterThanOrEqual(c.clip.minY - 1e-5);
            expect(y).toBeLessThanOrEqual(c.clip.maxY + 1e-5);
          }
        }
      }

      // 5B. WebGL Fast-Batch direct quad/fan vs fillTriangle fallback parity
      const fast = createFastBatchHarness(false);
      const fallback = createFastBatchHarness(true);
      drawDeliveryProjectile(fast.gfx as unknown as GraphicsLike, proj, true, 0.75, 250, c.clip);
      drawDeliveryProjectile(fallback.gfx as unknown as GraphicsLike, proj, true, 0.75, 250, c.clip);
      expect(fast.counters.strokePathCalls).toBe(0);
      expect(fallback.counters.strokePathCalls).toBe(0);
      const fastOut = fast.render();
      const fallbackOut = fallback.render();
      expect(fastOut.vertexCount, `${c.label}: Fast-Batch vertexCount == WebGL tris * 3`).toBe(
        glSpy.triangles.length * 3,
      );
      expect(fastOut.vertexCount, `${c.label}: Fast-Batch == fallback vertexCount`).toBe(
        fallbackOut.vertexCount,
      );
      expect(Array.from(fastOut.f32)).toEqual(Array.from(fallbackOut.f32));
      expect(Array.from(fastOut.u32)).toEqual(Array.from(fallbackOut.u32));
    }
  });
});
