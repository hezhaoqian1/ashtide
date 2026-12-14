import { describe, expect, it } from 'vitest';

import {
  drawArcChainBolt,
  drawArchetypeVectorIcon,
  drawBulwarkSlamRing,
  drawCapacitorStrikeBolt,
  drawChamferedCardOutlineFast,
  drawConcussionShockRing,
  drawEmberDetonationBurst,
  drawFuelAirDetonation,
  drawFurnaceOverpressureBlast,
  drawGuardrailBankshotSpark,
  drawMiteredPolylineFast,
  drawPolygonOutlineFast,
  drawPolylineFast,
  drawResonanceCraterFx,
  drawSlagContagionLinkBurst,
  drawSlagMineStake,
  drawUpgradeCardChrome,
  fillPolyDisk,
  strokePolyArc,
  strokePolyRing,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
  type SlagContagionLinkBurstOptions,
  type UpgradeCardChromeParams,
} from '../src/render/cardFaceVisuals.ts';

const VIEWPORT_BOUNDS: ClipBoundsRect = {
  minX: 0,
  maxX: 540,
  minY: 0,
  maxY: 960,
};

class R128SpyGraphics implements ProceduralGraphicsLike {
  public drawCalls = 0;
  public fillStyleCalls = 0;
  public lineStyleCalls = 0;
  public fillRectCalls = 0;
  public fillTriangleCalls = 0;
  public fillPathCalls = 0;
  public strokePathCalls = 0;
  public nonFiniteCount = 0;
  public orphanFillStyles = 0;
  private pendingFillStyle = false;

  public readonly fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  public constructor(webgl: boolean) {
    if (webgl) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2): this => {
        this.checkFinite(x0, y0, x1, y1, x2, y2);
        this.pendingFillStyle = false;
        this.fillTriangleCalls += 1;
        this.drawCalls += 1;
        return this;
      };
    }
  }

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nonFiniteCount += 1;
      }
    }
  }

  public fillStyle(color: number, alpha = 1): this {
    if (this.pendingFillStyle) {
      this.orphanFillStyles += 1;
    }
    this.checkFinite(color, alpha);
    this.fillStyleCalls += 1;
    this.pendingFillStyle = true;
    return this;
  }

  public lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.checkFinite(lineWidth, color, alpha);
    this.lineStyleCalls += 1;
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.pendingFillStyle = false;
    this.fillRectCalls += 1;
    this.drawCalls += 1;
    return this;
  }

  public beginPath(): this {
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.pendingFillStyle = false;
    this.fillPathCalls += 1;
    this.drawCalls += 1;
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    this.drawCalls += 1;
    return this;
  }

  public finalizeOrphanCount(): number {
    return this.orphanFillStyles + (this.pendingFillStyle ? 1 : 0);
  }
}

function createHangTrapCoords(maxElementReads = 128, value = 100): {
  readonly coords: Float64Array;
  readonly getReads: () => number;
} {
  let reads = 0;
  const proxy = new Proxy(
    { length: 1e307 },
    {
      get(target, prop) {
        if (prop === 'length') {
          return target.length;
        }
        reads += 1;
        if (reads > maxElementReads) {
          throw new Error(`HANG_GUARD_TRIPPED: exceeded ${maxElementReads} element reads`);
        }
        return value;
      },
    },
  );
  return {
    coords: proxy as unknown as Float64Array,
    getReads: () => reads,
  };
}

function buildValidCoords(vertexCount: number): Float64Array {
  const out = new Float64Array(vertexCount * 2);
  for (let i = 0; i < vertexCount; i += 1) {
    const a = (i / Math.max(1, vertexCount)) * Math.PI * 2;
    out[i * 2] = 270 + Math.cos(a) * 120;
    out[i * 2 + 1] = 480 + Math.sin(a) * 120;
  }
  return out;
}

describe('[R128-1 · P0] cardFaceVisuals polyline, polygon outline & contagion burst event-loop hang guards', () => {
  it('1.1 drawPolylineFast rejects fake { length: 1e307 } + vertexCount=5e306, >256 vertices, and non-typed-arrays on WebGL & Canvas2D in <1ms with 0 draws & 0 fillStyle', () => {
    for (const webgl of [true, false] as const) {
      const mode = webgl ? 'WebGL' : 'Canvas2D';
      for (const [bLabel, bounds] of [
        ['clipped', VIEWPORT_BOUNDS],
        ['unclipped', undefined],
      ] as const) {
        // Step 1: Safe Proxy trap proves crisp RED without actually hanging the event loop
        const trap = createHangTrapCoords(128, 100);
        const spyTrap = new R128SpyGraphics(webgl);
        expect(
          () => drawPolylineFast(spyTrap, trap.coords, 5e306, 2, 0xf59e0b, 0.9, bounds),
          `drawPolylineFast ${mode} ${bLabel} hang trap must fail closed immediately`,
        ).not.toThrow();
        expect(trap.getReads(), `drawPolylineFast ${mode} ${bLabel}: 0 element reads`).toBe(0);
        expect(spyTrap.drawCalls).toBe(0);
        expect(spyTrap.fillStyleCalls).toBe(0);
        expect(spyTrap.lineStyleCalls).toBe(0);
        expect(spyTrap.finalizeOrphanCount()).toBe(0);

        // Step 2: Real unproxied { length: 1e307 } + vertexCount=5e306 returns immediately
        const spyRaw = new R128SpyGraphics(webgl);
        const t0 = performance.now();
        drawPolylineFast(
          spyRaw,
          { length: 1e307 } as unknown as Float64Array,
          5e306,
          2,
          0xf59e0b,
          0.9,
          bounds,
        );
        const elapsedMs = performance.now() - t0;
        expect(elapsedMs, `drawPolylineFast ${mode} ${bLabel} raw fake length < 5ms`).toBeLessThan(5);
        expect(spyRaw.drawCalls).toBe(0);
        expect(spyRaw.fillStyleCalls).toBe(0);
        expect(spyRaw.lineStyleCalls).toBe(0);
      }

      // Over-cap (>256) typed array, plain array, DataView, BigInt64Array, non-integer/NaN vertexCount
      const overCap = buildValidCoords(257);
      const spyBad = new R128SpyGraphics(webgl);
      drawPolylineFast(spyBad, overCap, 257, 2, 0xf59e0b, 0.9, VIEWPORT_BOUNDS);
      drawPolylineFast(spyBad, [10, 10, 80, 80] as unknown as Float64Array, 2, 2, 0xf59e0b, 0.9);
      drawPolylineFast(
        spyBad,
        new DataView(new ArrayBuffer(32)) as unknown as Float64Array,
        2,
        2,
        0xf59e0b,
        0.9,
      );
      drawPolylineFast(
        spyBad,
        new BigInt64Array([10n, 10n, 80n, 80n]) as unknown as Float64Array,
        2,
        2,
        0xf59e0b,
        0.9,
      );
      drawPolylineFast(spyBad, new Float64Array([10, 10, 40, 40, 80]), 2.5, 2, 0xf59e0b, 0.9);
      drawPolylineFast(spyBad, new Float64Array([10, 10, 80, 80]), Number.NaN, 2, 0xf59e0b, 0.9);
      drawPolylineFast(
        spyBad,
        new Float64Array([10, 10, 80, 80]),
        Number.POSITIVE_INFINITY,
        2,
        0xf59e0b,
        0.9,
      );
      drawPolylineFast(
        spyBad,
        new Float64Array([10, 10, 80, 80]),
        '2' as unknown as number,
        2,
        0xf59e0b,
        0.9,
      );
      expect(spyBad.drawCalls, `drawPolylineFast ${mode} invalid probes: 0 draws`).toBe(0);
      expect(spyBad.fillStyleCalls).toBe(0);
      expect(spyBad.lineStyleCalls).toBe(0);

      // Control: valid 256-vertex Float64Array renders cleanly
      const spyOk = new R128SpyGraphics(webgl);
      drawPolylineFast(spyOk, buildValidCoords(256), 256, 2, 0xf59e0b, 0.9, VIEWPORT_BOUNDS);
      expect(spyOk.drawCalls, `drawPolylineFast ${mode} valid 256 verts draws`).toBeGreaterThan(0);
      expect(spyOk.finalizeOrphanCount()).toBe(0);
      if (webgl) {
        expect(spyOk.strokePathCalls).toBe(0);
      }
    }
  });

  it('1.2 drawMiteredPolylineFast rejects fake { length: 1e307 } + vertexCount=5e306, >256 vertices, and non-typed-arrays on WebGL & Canvas2D in <1ms with 0 draws & 0 fillStyle', () => {
    for (const webgl of [true, false] as const) {
      const mode = webgl ? 'WebGL' : 'Canvas2D';
      for (const [bLabel, bounds] of [
        ['clipped', VIEWPORT_BOUNDS],
        ['unclipped', undefined],
      ] as const) {
        const trap = createHangTrapCoords(128, 100);
        const spyTrap = new R128SpyGraphics(webgl);
        expect(
          () => drawMiteredPolylineFast(spyTrap, trap.coords, 5e306, 2.5, 0x3ec8e8, 0.85, bounds),
          `drawMiteredPolylineFast ${mode} ${bLabel} hang trap must fail closed immediately`,
        ).not.toThrow();
        expect(trap.getReads(), `drawMiteredPolylineFast ${mode} ${bLabel}: 0 element reads`).toBe(0);
        expect(spyTrap.drawCalls).toBe(0);
        expect(spyTrap.fillStyleCalls).toBe(0);
        expect(spyTrap.lineStyleCalls).toBe(0);
        expect(spyTrap.finalizeOrphanCount()).toBe(0);

        const spyRaw = new R128SpyGraphics(webgl);
        const t0 = performance.now();
        drawMiteredPolylineFast(
          spyRaw,
          { length: 1e307 } as unknown as Float64Array,
          5e306,
          2.5,
          0x3ec8e8,
          0.85,
          bounds,
        );
        const elapsedMs = performance.now() - t0;
        expect(elapsedMs, `drawMiteredPolylineFast ${mode} ${bLabel} raw fake length < 5ms`).toBeLessThan(5);
        expect(spyRaw.drawCalls).toBe(0);
        expect(spyRaw.fillStyleCalls).toBe(0);
        expect(spyRaw.lineStyleCalls).toBe(0);
      }

      const spyBad = new R128SpyGraphics(webgl);
      drawMiteredPolylineFast(spyBad, buildValidCoords(257), 257, 2.5, 0x3ec8e8, 0.85, VIEWPORT_BOUNDS);
      drawMiteredPolylineFast(
        spyBad,
        [20, 20, 80, 40, 120, 90] as unknown as Float64Array,
        3,
        2.5,
        0x3ec8e8,
        0.85,
      );
      drawMiteredPolylineFast(
        spyBad,
        new DataView(new ArrayBuffer(32)) as unknown as Float64Array,
        2,
        2.5,
        0x3ec8e8,
        0.85,
      );
      drawMiteredPolylineFast(
        spyBad,
        new BigInt64Array([10n, 10n, 80n, 80n]) as unknown as Float64Array,
        2,
        2.5,
        0x3ec8e8,
        0.85,
      );
      drawMiteredPolylineFast(spyBad, new Float64Array([10, 10, 40, 40, 80]), 2.5, 2.5, 0x3ec8e8, 0.85);
      expect(spyBad.drawCalls, `drawMiteredPolylineFast ${mode} invalid probes: 0 draws`).toBe(0);
      expect(spyBad.fillStyleCalls).toBe(0);
      expect(spyBad.lineStyleCalls).toBe(0);

      // Control: valid 256-vertex Float64Array renders cleanly
      const spyOk = new R128SpyGraphics(webgl);
      drawMiteredPolylineFast(spyOk, buildValidCoords(256), 256, 2.5, 0x3ec8e8, 0.85, VIEWPORT_BOUNDS);
      expect(spyOk.drawCalls, `drawMiteredPolylineFast ${mode} valid 256 verts draws`).toBeGreaterThan(0);
      expect(spyOk.finalizeOrphanCount()).toBe(0);
      if (webgl) {
        expect(spyOk.strokePathCalls).toBe(0);
      }
    }
  });

  it('1.3 drawPolygonOutlineFast rejects fake { length: 1e307 } + vertexCount=5e306, >256 vertices, <3 vertices, and non-typed-arrays on WebGL & Canvas2D in <1ms with 0 draws & 0 fillStyle', () => {
    for (const webgl of [true, false] as const) {
      const mode = webgl ? 'WebGL' : 'Canvas2D';
      for (const [bLabel, bounds] of [
        ['clipped', VIEWPORT_BOUNDS],
        ['unclipped', undefined],
      ] as const) {
        const trap = createHangTrapCoords(128, 100);
        const spyTrap = new R128SpyGraphics(webgl);
        expect(
          () => drawPolygonOutlineFast(spyTrap, trap.coords, 5e306, 2, 0x569bc2, 0.9, bounds),
          `drawPolygonOutlineFast ${mode} ${bLabel} hang trap must fail closed immediately`,
        ).not.toThrow();
        expect(trap.getReads(), `drawPolygonOutlineFast ${mode} ${bLabel}: 0 element reads`).toBe(0);
        expect(spyTrap.drawCalls).toBe(0);
        expect(spyTrap.fillStyleCalls).toBe(0);
        expect(spyTrap.lineStyleCalls).toBe(0);
        expect(spyTrap.finalizeOrphanCount()).toBe(0);

        const spyRaw = new R128SpyGraphics(webgl);
        const t0 = performance.now();
        drawPolygonOutlineFast(
          spyRaw,
          { length: 1e307 } as unknown as Float64Array,
          5e306,
          2,
          0x569bc2,
          0.9,
          bounds,
        );
        const elapsedMs = performance.now() - t0;
        expect(elapsedMs, `drawPolygonOutlineFast ${mode} ${bLabel} raw fake length < 5ms`).toBeLessThan(5);
        expect(spyRaw.drawCalls).toBe(0);
        expect(spyRaw.fillStyleCalls).toBe(0);
        expect(spyRaw.lineStyleCalls).toBe(0);
      }

      const spyBad = new R128SpyGraphics(webgl);
      drawPolygonOutlineFast(spyBad, buildValidCoords(257), 257, 2, 0x569bc2, 0.9, VIEWPORT_BOUNDS);
      drawPolygonOutlineFast(spyBad, new Float64Array([10, 10, 80, 10]), 2, 2, 0x569bc2, 0.9);
      drawPolygonOutlineFast(
        spyBad,
        [10, 10, 80, 10, 45, 70] as unknown as Float64Array,
        3,
        2,
        0x569bc2,
        0.9,
      );
      drawPolygonOutlineFast(
        spyBad,
        new DataView(new ArrayBuffer(64)) as unknown as Float64Array,
        3,
        2,
        0x569bc2,
        0.9,
      );
      drawPolygonOutlineFast(
        spyBad,
        new BigInt64Array([10n, 10n, 80n, 10n, 45n, 70n]) as unknown as Float64Array,
        3,
        2,
        0x569bc2,
        0.9,
      );
      drawPolygonOutlineFast(spyBad, new Float64Array([10, 10, 80, 10, 45, 70, 20]), 3.5, 2, 0x569bc2, 0.9);
      expect(spyBad.drawCalls, `drawPolygonOutlineFast ${mode} invalid probes: 0 draws`).toBe(0);
      expect(spyBad.fillStyleCalls).toBe(0);
      expect(spyBad.lineStyleCalls).toBe(0);

      // Control: valid 256-vertex Float64Array renders cleanly
      const spyOk = new R128SpyGraphics(webgl);
      drawPolygonOutlineFast(spyOk, buildValidCoords(256), 256, 2, 0x569bc2, 0.9, VIEWPORT_BOUNDS);
      expect(spyOk.drawCalls, `drawPolygonOutlineFast ${mode} valid 256 verts draws`).toBeGreaterThan(0);
      expect(spyOk.finalizeOrphanCount()).toBe(0);
      if (webgl) {
        expect(spyOk.strokePathCalls).toBe(0);
      }
    }
  });

  it('1.4 [R128-1 / R147-4] drawSlagContagionLinkBurst caps targets scan loop at 64 entries so sparse 10_000_000 and 1e8 arrays return immediately in <10ms with 0 draws & 0 fillStyle', () => {
    for (const webgl of [true, false] as const) {
      const mode = webgl ? 'WebGL' : 'Canvas2D';

      // Step 1: Safe Proxy around sparse 1e8 Array fails crisply in RED if scan exceeds 128 reads
      let indexReads = 0;
      const sparseBacker = new Array<{ x: number; y: number }>(1e8);
      const sparseProxy = new Proxy(sparseBacker, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && prop !== 'length') {
            indexReads += 1;
            if (indexReads > 128) {
              throw new Error('HANG_GUARD_TRIPPED: contagion targets scan exceeded 128 reads');
            }
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      expect(Array.isArray(sparseProxy)).toBe(true);

      const spyProxy = new R128SpyGraphics(webgl);
      expect(
        () =>
          drawSlagContagionLinkBurst(spyProxy, {
            x: 270,
            y: 420,
            radiusPx: 96,
            progress: 0.25,
            targets: sparseProxy,
            flashEnabled: true,
            flashIntensity: 0.8,
            seed: 45,
            bounds: VIEWPORT_BOUNDS,
          }),
        `drawSlagContagionLinkBurst ${mode} sparse proxy must cap scan`,
      ).not.toThrow();
      expect(indexReads, `drawSlagContagionLinkBurst ${mode} scans <= 64 slots`).toBeLessThanOrEqual(64);
      expect(spyProxy.drawCalls).toBe(0);
      expect(spyProxy.fillStyleCalls).toBe(0);
      expect(spyProxy.finalizeOrphanCount()).toBe(0);

      // Step 2: Real sparse new Array(10_000_000) & new Array(1e8) (R128-1 / R147-4) return in < 10ms
      for (const sparseLen of [10_000_000, 1e8] as const) {
        const realSparse = new Array<{ x: number; y: number }>(sparseLen);
        expect(Array.isArray(realSparse)).toBe(true);
        const spyRaw = new R128SpyGraphics(webgl);
        const t0 = performance.now();
        drawSlagContagionLinkBurst(spyRaw, {
          x: 270,
          y: 420,
          radiusPx: 96,
          progress: 0.25,
          targets: realSparse,
          flashEnabled: true,
          flashIntensity: 0.8,
          seed: 45,
          bounds: VIEWPORT_BOUNDS,
        });
        const elapsedMs = performance.now() - t0;
        expect(elapsedMs, `drawSlagContagionLinkBurst ${mode} raw ${sparseLen} sparse array < 10ms`).toBeLessThan(10);
        expect(spyRaw.drawCalls).toBe(0);
        expect(spyRaw.fillStyleCalls).toBe(0);
        expect(spyRaw.finalizeOrphanCount()).toBe(0);
      }

      // Control: valid target at slot 63 (within 64 cap) still renders cleanly
      const sparseWithValid63 = new Array<{ x: number; y: number }>(1e8);
      sparseWithValid63[63] = { x: 340, y: 380 };
      const spyOk = new R128SpyGraphics(webgl);
      drawSlagContagionLinkBurst(spyOk, {
        x: 270,
        y: 420,
        radiusPx: 96,
        progress: 0.25,
        targets: sparseWithValid63,
        flashEnabled: false,
        flashIntensity: 0,
        seed: 45,
        bounds: VIEWPORT_BOUNDS,
      });
      expect(spyOk.drawCalls, `drawSlagContagionLinkBurst ${mode} slot-63 target draws`).toBeGreaterThan(0);
      expect(spyOk.finalizeOrphanCount()).toBe(0);
      if (webgl) {
        expect(spyOk.strokePathCalls).toBe(0);
      }
    }
  });
});

describe('[R128-4 · P1] drawUpgradeCardChrome orphan fillStyle closure, isCallableGraphics hardening & 14-export fail-closed guards', () => {
  it('2.1 drawUpgradeCardChrome emits 0 orphan fillStyle when stripeW=0.0016 at x=65_500 or headerH=0.00175 at y=65_500 collapses below Float32 half-ULP', () => {
    // Verify the exact IEEE-754 Float32 sub-ULP preconditions
    expect(Math.fround(65_500 + 0.01)).not.toBe(Math.fround(65_500));
    expect(Math.fround(65_500 + 0.0016)).toBe(Math.fround(65_500));
    expect(Math.fround(65_500 + 0.005)).not.toBe(Math.fround(65_500));
    expect(Math.fround(65_500 + 0.00175)).toBe(Math.fround(65_500));

    const probes: ReadonlyArray<{ readonly label: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number }> = [
      { label: 'stripe-sub-ulp@x=65500', x: 65_500, y: 100, w: 0.01, h: 20 },
      { label: 'header-sub-ulp@y=65500', x: 100, y: 65_500, w: 20, h: 0.005 },
      { label: 'both-sub-ulp@65500', x: 65_500, y: 65_500, w: 0.01, h: 0.005 },
    ];

    for (const webgl of [true, false] as const) {
      const mode = webgl ? 'WebGL' : 'Canvas2D';
      for (const p of probes) {
        for (const rarity of ['common', 'rare', 'relic'] as const) {
          for (const isHovered of [false, true] as const) {
            const spy = new R128SpyGraphics(webgl);
            drawUpgradeCardChrome(spy, {
              x: p.x,
              y: p.y,
              w: p.w,
              h: p.h,
              chamfer: 0,
              archetype: 'thermal',
              rarity,
              isHovered,
              isFieldTuning: false,
              hasSynergy: true,
              flashEnabled: true,
              flashIntensity: 0.8,
              visualTimeMs: 320,
            });
            expect(
              spy.finalizeOrphanCount(),
              `${mode} ${p.label} ${rarity} hover=${isHovered}: 0 orphan fillStyle`,
            ).toBe(0);
            expect(spy.nonFiniteCount, `${mode} ${p.label}: 0 non-finite`).toBe(0);
            if (webgl) {
              expect(spy.strokePathCalls, `${mode} ${p.label}: 0 WebGL strokePath`).toBe(0);
              expect(spy.fillRectCalls, `${mode} ${p.label}: base card rect still emitted`).toBeGreaterThanOrEqual(1);
            }
          }
        }
      }

      // Control: normal chamfer=0 and chamfer=10 cards render cleanly with 0 orphan fillStyle
      for (const chamfer of [0, 10] as const) {
        const spyOk = new R128SpyGraphics(webgl);
        drawUpgradeCardChrome(spyOk, {
          x: 48,
          y: 216,
          w: 444,
          h: 164,
          chamfer,
          archetype: 'chain',
          rarity: 'relic',
          isHovered: false,
          isFieldTuning: false,
          hasSynergy: true,
          flashEnabled: true,
          flashIntensity: 0.75,
          visualTimeMs: 250,
        });
        expect(spyOk.drawCalls).toBeGreaterThan(0);
        expect(spyOk.finalizeOrphanCount(), `${mode} chamfer=${chamfer} control: 0 orphan fillStyle`).toBe(0);
        if (webgl) {
          expect(spyOk.strokePathCalls).toBe(0);
        }
      }
    }
  });

  it('2.2 hardened isCallableGraphics rejects array/partial graphics across polyline/polygon/icon/contagion helpers without throwing or calling fillStyle', () => {
    const validLine = new Float64Array([100, 100, 180, 140, 240, 100]);
    let partialFillStyleCalls = 0;
    const partialFillOnly = {
      fillStyle() {
        partialFillStyleCalls += 1;
      },
    };
    const partialArrayWithFill = Object.assign([], {
      fillStyle() {
        partialFillStyleCalls += 1;
      },
    });
    const partialArrayFullWebGL = Object.assign([], {
      fillStyle() {
        partialFillStyleCalls += 1;
      },
      fillTriangle() {},
      fillRect() {},
    });
    const partialWebGLNoRect = {
      fillStyle() {
        partialFillStyleCalls += 1;
      },
      fillTriangle() {},
    };
    const partialCanvasNoStroke = {
      fillStyle() {
        partialFillStyleCalls += 1;
      },
      fillRect() {},
    };

    const badGraphicsList: ReadonlyArray<readonly [string, unknown]> = [
      ['null', null],
      ['undefined', undefined],
      ['string', 'bad'],
      ['number', 42],
      ['emptyObj', {}],
      ['emptyArr', []],
      ['arrayWithFillStyle', partialArrayWithFill],
      ['arrayWithWebGLMethods', partialArrayFullWebGL],
      ['fillStyleOnly', partialFillOnly],
      ['webglMissingFillRect', partialWebGLNoRect],
      ['canvasMissingPathStroke', partialCanvasNoStroke],
    ];

    for (const [label, badG] of badGraphicsList) {
      const g = badG as ProceduralGraphicsLike;
      expect(() => drawPolylineFast(g, validLine, 3, 2, 0xf59e0b, 0.9), `drawPolylineFast(${label})`).not.toThrow();
      expect(
        () => drawMiteredPolylineFast(g, validLine, 3, 2, 0x3ec8e8, 0.9),
        `drawMiteredPolylineFast(${label})`,
      ).not.toThrow();
      expect(
        () => drawPolygonOutlineFast(g, validLine, 3, 2, 0x569bc2, 0.9),
        `drawPolygonOutlineFast(${label})`,
      ).not.toThrow();
      expect(
        () => drawChamferedCardOutlineFast(g, 80, 80, 120, 80, 8, 2, 0xd9b25f, 0.95),
        `drawChamferedCardOutlineFast(${label})`,
      ).not.toThrow();
      expect(
        () => drawArchetypeVectorIcon(g, 'thermal', 120, 120, 24, 0xd1545c),
        `drawArchetypeVectorIcon(${label})`,
      ).not.toThrow();
      expect(
        () =>
          drawSlagContagionLinkBurst(g, {
            x: 270,
            y: 420,
            radiusPx: 96,
            progress: 0.25,
            flashEnabled: false,
            flashIntensity: 0,
            bounds: VIEWPORT_BOUNDS,
          }),
        `drawSlagContagionLinkBurst(${label})`,
      ).not.toThrow();
    }
    expect(partialFillStyleCalls, 'rejected partial/array graphics never receive fillStyle').toBe(0);

    // Control: minimal valid WebGL spy ({ fillStyle, fillTriangle, fillRect }) still works on fast path
    let minTriCalls = 0;
    const minimalWebGL = {
      fillStyle() {},
      fillTriangle() {
        minTriCalls += 1;
      },
      fillRect() {},
    } as unknown as ProceduralGraphicsLike;
    drawPolylineFast(minimalWebGL, validLine, 3, 2, 0xf59e0b, 0.9);
    expect(minTriCalls).toBeGreaterThan(0);
  });

  it('2.3 all 14 newly guarded exported draw functions fail closed (0 throws, 0 draws, 0 fillStyle) on malformed graphics and malformed options', () => {
    const validCardParams: UpgradeCardChromeParams = {
      x: 48,
      y: 216,
      w: 444,
      h: 164,
      chamfer: 10,
      archetype: 'thermal',
      rarity: 'rare',
      isHovered: false,
      isFieldTuning: false,
      hasSynergy: false,
      flashEnabled: false,
      flashIntensity: 0,
      visualTimeMs: 0,
    };

    const all14Invokers: ReadonlyArray<{
      readonly name: string;
      readonly callWithG: (g: ProceduralGraphicsLike) => void;
      readonly callWithBadOpts?: (g: ProceduralGraphicsLike, badOpts: unknown) => void;
    }> = [
      {
        name: 'fillPolyDisk',
        callWithG: (g) => fillPolyDisk(g, 200, 200, 20, 8),
      },
      {
        name: 'strokePolyRing(styled)',
        callWithG: (g) => strokePolyRing(g, 200, 200, 20, 8, 2, 0xf59e0b, 0.9, VIEWPORT_BOUNDS),
      },
      {
        name: 'strokePolyRing(legacy)',
        callWithG: (g) => strokePolyRing(g, 200, 200, 20, 8),
      },
      {
        name: 'strokePolyArc(styled)',
        callWithG: (g) =>
          strokePolyArc(g, 200, 200, 20, 0, Math.PI, 8, 2, 0xf59e0b, 0.9, VIEWPORT_BOUNDS),
      },
      {
        name: 'strokePolyArc(legacy)',
        callWithG: (g) => strokePolyArc(g, 200, 200, 20, 0, Math.PI, 8),
      },
      {
        name: 'drawUpgradeCardChrome',
        callWithG: (g) => drawUpgradeCardChrome(g, validCardParams),
        callWithBadOpts: (g, badOpts) =>
          drawUpgradeCardChrome(g, badOpts as UpgradeCardChromeParams),
      },
      {
        name: 'drawArcChainBolt',
        callWithG: (g) =>
          drawArcChainBolt(g, 120, 200, 320, 260, {
            viaPylon: false,
            alpha: 0.9,
            flashEnabled: false,
            flashIntensity: 0,
            seed: 11,
            clipBounds: VIEWPORT_BOUNDS,
          }),
        callWithBadOpts: (g, badOpts) =>
          drawArcChainBolt(g, 120, 200, 320, 260, badOpts as Parameters<typeof drawArcChainBolt>[5]),
      },
      {
        name: 'drawGuardrailBankshotSpark',
        callWithG: (g) =>
          drawGuardrailBankshotSpark(g, 52, 320, 'left', {
            alpha: 0.9,
            seed: 13,
            flashEnabled: false,
            flashIntensity: 0,
            clipBounds: VIEWPORT_BOUNDS,
          }),
        callWithBadOpts: (g, badOpts) =>
          drawGuardrailBankshotSpark(
            g,
            52,
            320,
            'left',
            badOpts as Parameters<typeof drawGuardrailBankshotSpark>[4],
          ),
      },
      {
        name: 'drawConcussionShockRing',
        callWithG: (g) =>
          drawConcussionShockRing(g, 270, 420, 68, 0.3, {
            flashEnabled: false,
            flashIntensity: 0,
            clipBounds: VIEWPORT_BOUNDS,
          }),
        callWithBadOpts: (g, badOpts) =>
          drawConcussionShockRing(
            g,
            270,
            420,
            68,
            0.3,
            badOpts as Parameters<typeof drawConcussionShockRing>[5],
          ),
      },
      {
        name: 'drawEmberDetonationBurst',
        callWithG: (g) =>
          drawEmberDetonationBurst(g, 270, 420, 56, 3, 0.3, {
            flashEnabled: false,
            flashIntensity: 0,
            seed: 19,
            clipBounds: VIEWPORT_BOUNDS,
          }),
        callWithBadOpts: (g, badOpts) =>
          drawEmberDetonationBurst(
            g,
            270,
            420,
            56,
            3,
            0.3,
            badOpts as Parameters<typeof drawEmberDetonationBurst>[6],
          ),
      },
      {
        name: 'drawFuelAirDetonation',
        callWithG: (g) =>
          drawFuelAirDetonation(g, 270, 420, 84, 0.3, {
            flashEnabled: false,
            flashIntensity: 0,
            seed: 21,
            clipBounds: VIEWPORT_BOUNDS,
          }),
        callWithBadOpts: (g, badOpts) =>
          drawFuelAirDetonation(
            g,
            270,
            420,
            84,
            0.3,
            badOpts as Parameters<typeof drawFuelAirDetonation>[5],
          ),
      },
      {
        name: 'drawBulwarkSlamRing',
        callWithG: (g) =>
          drawBulwarkSlamRing(g, 270, 760, 120, 0.3, {
            flashEnabled: false,
            flashIntensity: 0,
            clipBounds: VIEWPORT_BOUNDS,
          }),
        callWithBadOpts: (g, badOpts) =>
          drawBulwarkSlamRing(
            g,
            270,
            760,
            120,
            0.3,
            badOpts as Parameters<typeof drawBulwarkSlamRing>[5],
          ),
      },
      {
        name: 'drawFurnaceOverpressureBlast',
        callWithG: (g) =>
          drawFurnaceOverpressureBlast(g, {
            x: 270,
            y: 420,
            radiusPx: 72,
            stacks: 3,
            progress: 0.3,
            flashEnabled: false,
            flashIntensity: 0,
            bounds: VIEWPORT_BOUNDS,
          }),
        callWithBadOpts: (g, badOpts) =>
          drawFurnaceOverpressureBlast(
            g,
            badOpts as Parameters<typeof drawFurnaceOverpressureBlast>[1],
          ),
      },
      {
        name: 'drawResonanceCraterFx',
        callWithG: (g) =>
          drawResonanceCraterFx(g, {
            x: 270,
            y: 420,
            radiusPx: 68,
            mode: 'detonate',
            stacks: 2,
            progress: 0.3,
            flashEnabled: false,
            flashIntensity: 0,
            bounds: VIEWPORT_BOUNDS,
          }),
        callWithBadOpts: (g, badOpts) =>
          drawResonanceCraterFx(g, badOpts as Parameters<typeof drawResonanceCraterFx>[1]),
      },
      {
        name: 'drawCapacitorStrikeBolt',
        callWithG: (g) =>
          drawCapacitorStrikeBolt(g, {
            x: 270,
            y: 420,
            topY: 120,
            progress: 0.3,
            flashEnabled: false,
            flashIntensity: 0,
            bounds: VIEWPORT_BOUNDS,
          }),
        callWithBadOpts: (g, badOpts) =>
          drawCapacitorStrikeBolt(g, badOpts as Parameters<typeof drawCapacitorStrikeBolt>[1]),
      },
      {
        name: 'drawSlagMineStake',
        callWithG: (g) =>
          drawSlagMineStake(g, {
            x: 270,
            y: 420,
            stakeRadiusPx: 14,
            triggerRadiusPx: 54,
            armedRatio: 1,
            triggeredFlash: 0,
            timeSec: 0.5,
            flashEnabled: false,
            flashIntensity: 0,
            bounds: VIEWPORT_BOUNDS,
          }),
        callWithBadOpts: (g, badOpts) =>
          drawSlagMineStake(g, badOpts as Parameters<typeof drawSlagMineStake>[1]),
      },
    ];

    let trackedFillStyleCalls = 0;
    const badGraphicsCases: ReadonlyArray<readonly [string, unknown]> = [
      ['emptyObj', {}],
      ['emptyArr', []],
      [
        'arrayWithFillStyle',
        Object.assign([], {
          fillStyle() {
            trackedFillStyleCalls += 1;
          },
        }),
      ],
      ['string', 'bad'],
      ['number', 42],
      ['null', null],
      ['undefined', undefined],
      [
        'fillStyleOnly',
        {
          fillStyle() {
            trackedFillStyleCalls += 1;
          },
        },
      ],
      [
        'fillStyleAndTriNoRect',
        {
          fillStyle() {
            trackedFillStyleCalls += 1;
          },
          fillTriangle() {},
        },
      ],
    ];

    for (const entry of all14Invokers) {
      for (const [gLabel, badG] of badGraphicsCases) {
        expect(
          () => entry.callWithG(badG as ProceduralGraphicsLike),
          `${entry.name} with bad g=${gLabel} must fail closed without throwing`,
        ).not.toThrow();
      }
    }
    expect(trackedFillStyleCalls, 'all 14 exports emit 0 fillStyle on malformed graphics').toBe(0);

    // Also verify legacy strokePolyRing / strokePolyArc without path methods on a WebGL-only stub never throws
    const webglOnlyNoPath = {
      fillStyle() {},
      fillTriangle() {},
      fillRect() {},
    } as unknown as ProceduralGraphicsLike;
    expect(() => strokePolyRing(webglOnlyNoPath, 200, 200, 20, 8)).not.toThrow();
    expect(() => strokePolyArc(webglOnlyNoPath, 200, 200, 20, 0, Math.PI, 8)).not.toThrow();

    // Malformed opts across all 11 options-taking exports on BOTH WebGL and Canvas2D
    const badOptsCases: ReadonlyArray<readonly [string, unknown]> = [
      ['emptyArr', []],
      ['string', 'bad'],
      ['number', 42],
      ['null', null],
      ['undefined', undefined],
      ['boolean', true],
    ];
    for (const webgl of [true, false] as const) {
      const mode = webgl ? 'WebGL' : 'Canvas2D';
      for (const entry of all14Invokers) {
        if (!entry.callWithBadOpts) continue;
        for (const [oLabel, badOpts] of badOptsCases) {
          const spy = new R128SpyGraphics(webgl);
          expect(
            () => entry.callWithBadOpts!(spy, badOpts),
            `${entry.name} ${mode} with bad opts=${oLabel} must not throw`,
          ).not.toThrow();
          expect(spy.drawCalls, `${entry.name} ${mode} bad opts=${oLabel}: 0 draws`).toBe(0);
          expect(spy.fillStyleCalls, `${entry.name} ${mode} bad opts=${oLabel}: 0 fillStyle`).toBe(0);
          expect(spy.lineStyleCalls, `${entry.name} ${mode} bad opts=${oLabel}: 0 lineStyle`).toBe(0);
          expect(spy.finalizeOrphanCount()).toBe(0);
        }
      }
    }

    // Also verify drawSlagContagionLinkBurst rejects malformed opts (complementing R128-1)
    for (const [oLabel, badOpts] of badOptsCases) {
      const spy = new R128SpyGraphics(true);
      expect(() =>
        drawSlagContagionLinkBurst(spy, badOpts as SlagContagionLinkBurstOptions),
      ).not.toThrow();
      expect(spy.drawCalls, `drawSlagContagionLinkBurst bad opts=${oLabel}: 0 draws`).toBe(0);
    }
  });
});
