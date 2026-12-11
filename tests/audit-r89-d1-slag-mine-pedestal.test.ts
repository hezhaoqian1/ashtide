import { describe, expect, it } from 'vitest';
import {
  drawSlagMineStake,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';

const DARK_BACKING_HEX = 0x0d1015;
const STAKE_PEDESTAL_HEX = 0x282e38;
const HIGHWAY_CLIP_BOUNDS: ClipBoundsRect = {
  minX: 46,
  maxX: 494,
  minY: 74,
  maxY: 816,
};

const EIGHT_FLASH_LEVELS: ReadonlyArray<{
  readonly label: string;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
}> = [
  { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 1.0 },
  { label: '0%', flashEnabled: true, flashIntensity: 0 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '15%', flashEnabled: true, flashIntensity: 0.15 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
];

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function contrastRatio(a: RgbTuple, b: RgbTuple): number {
  const la = rgbLum(a);
  const lb = rgbLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

interface BgSurface {
  readonly label: string;
  readonly rgb: RgbTuple;
}

function buildContrastSurfaces(): BgSurface[] {
  const bulwarkOff = unpackHex(0x38bdf8);
  const bulwarkOn = unpackHex(0x67e8f9);
  const b2Off = blendFloat(bulwarkOff, 0.06, blendFloat(bulwarkOff, 0.06, unpackHex(0x333845)));
  const b2On = blendFloat(bulwarkOn, 0.14, blendFloat(bulwarkOn, 0.14, unpackHex(0x333845)));
  return [
    { label: '#22262e', rgb: unpackHex(0x22262e) },
    { label: '#464b56', rgb: unpackHex(0x464b56) },
    { label: '2xBulwark-OFF', rgb: b2Off },
    { label: '2xBulwark-ON', rgb: b2On },
    { label: '#bc8025', rgb: unpackHex(0xbc8025) },
  ];
}

interface RecordedOp {
  readonly order: number;
  readonly kind: 'fillTriangle' | 'fillRect' | 'strokePath' | 'fillPath';
  readonly color: number;
  readonly alpha: number;
  readonly vertices: readonly { readonly x: number; readonly y: number }[];
}

class StakeAuditSpy implements ProceduralGraphicsLike {
  public readonly ops: RecordedOp[] = [];
  public fillStyleCalls = 0;
  public styleAndPathCalls = 0;
  public arcCalls = 0;
  public roundedRectCalls = 0;
  public fillTriangle?: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => this;

  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private lineColor = 0xffffff;
  private lineAlpha = 1;
  private pathPts: Array<{ x: number; y: number }> = [];
  private seq = 0;

  public constructor(withFastTriangle: boolean) {
    if (withFastTriangle) {
      this.fillTriangle = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this => {
        this.ops.push({
          order: this.seq++,
          kind: 'fillTriangle',
          color: this.fillColor,
          alpha: this.fillAlpha,
          vertices: [
            { x: x0, y: y0 },
            { x: x1, y: y1 },
            { x: x2, y: y2 },
          ],
        });
        return this;
      };
    }
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.styleAndPathCalls += 1;
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(_width: number, color: number, alpha = 1): this {
    this.styleAndPathCalls += 1;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      order: this.seq++,
      kind: 'fillRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      vertices: [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
    });
    return this;
  }

  public strokeRect(): this {
    return this;
  }

  public beginPath(): this {
    this.styleAndPathCalls += 1;
    this.pathPts = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.pathPts.push({ x, y });
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.pathPts.push({ x, y });
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.ops.push({
      order: this.seq++,
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      vertices: this.pathPts.slice(),
    });
    return this;
  }

  public strokePath(): this {
    this.ops.push({
      order: this.seq++,
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      vertices: this.pathPts.slice(),
    });
    return this;
  }

  public arc(): this {
    this.arcCalls += 1;
    return this;
  }

  public fillRoundedRect(): this {
    this.roundedRectCalls += 1;
    return this;
  }

  public strokeRoundedRect(): this {
    this.roundedRectCalls += 1;
    return this;
  }
}

function pointInTri(px: number, py: number, op: RecordedOp): boolean {
  if (op.kind !== 'fillTriangle' || op.vertices.length !== 3) return false;
  const a = op.vertices[0]!;
  const b = op.vertices[1]!;
  const c = op.vertices[2]!;
  const d1 = (px - b.x) * (a.y - b.y) - (a.x - b.x) * (py - b.y);
  const d2 = (px - c.x) * (b.y - c.y) - (b.x - c.x) * (py - c.y);
  const d3 = (px - a.x) * (c.y - a.y) - (c.x - a.x) * (py - a.y);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
}

function opHasVertexWithinRadius(op: RecordedOp, cx: number, cy: number, maxRadius: number): boolean {
  const r2 = maxRadius * maxRadius;
  for (const v of op.vertices) {
    const dx = v.x - cx;
    const dy = v.y - cy;
    if (dx * dx + dy * dy <= r2) return true;
  }
  return false;
}

function assertVerticesFiniteAndClipped(g: StakeAuditSpy, bounds: ClipBoundsRect, label: string): void {
  for (const op of g.ops) {
    for (const v of op.vertices) {
      expect(Number.isFinite(v.x), `${label} finite x`).toBe(true);
      expect(Number.isFinite(v.y), `${label} finite y`).toBe(true);
      expect(v.x, `${label} x >= minX`).toBeGreaterThanOrEqual(bounds.minX - 1e-4);
      expect(v.x, `${label} x <= maxX`).toBeLessThanOrEqual(bounds.maxX + 1e-4);
      expect(v.y, `${label} y >= minY`).toBeGreaterThanOrEqual(bounds.minY - 1e-4);
      expect(v.y, `${label} y <= maxY`).toBeLessThanOrEqual(bounds.maxY + 1e-4);
    }
  }
}

describe('[R89-D1 · P1] drawSlagMineStake pedestal 0x282e38 must NEVER occlude Pass-0 0x0d1015 dark backing of inner collar, fuse core, clamp fins, or rim', () => {
  const stakeCases: ReadonlyArray<{
    readonly label: string;
    readonly armedRatio: number;
    readonly triggeredFlash: number;
  }> = [
    { label: 'unarmed (armed=0, trig=0)', armedRatio: 0, triggeredFlash: 0 },
    { label: 'arming (armed=0.45, trig=0)', armedRatio: 0.45, triggeredFlash: 0 },
    { label: 'armed (armed=1, trig=0)', armedRatio: 1, triggeredFlash: 0 },
    { label: 'armed+triggered (armed=1, trig=1)', armedRatio: 1, triggeredFlash: 1 },
  ];

  for (const useFastTri of [true, false]) {
    const backendLabel = useFastTri ? 'WebGL (fillTriangle)' : 'Canvas2D fallback (fillPath/strokePath)';
    it(`orders pedestal (0x282e38 @ 0.96) strictly BEFORE all inner 0x0d1015 dark backings and ALL 0x0d1015 dark backings strictly BEFORE all bright foreground in ${backendLabel}`, () => {
      const cx = 270;
      const cy = 500;
      const sr = 14;
      const rTrig = 34;

      for (const sc of stakeCases) {
        for (const flashOn of [false, true]) {
          const g = new StakeAuditSpy(useFastTri);
          drawSlagMineStake(g, {
            x: cx,
            y: cy,
            stakeRadiusPx: sr,
            triggerRadiusPx: rTrig,
            armedRatio: sc.armedRatio,
            triggeredFlash: sc.triggeredFlash,
            flashEnabled: flashOn,
            flashIntensity: flashOn ? 1 : 0,
            timeSec: 0.25,
            bounds: HIGHWAY_CLIP_BOUNDS,
          });
          const tag = `${sc.label} flash=${flashOn} fastTri=${useFastTri}`;

          assertVerticesFiniteAndClipped(g, HIGHWAY_CLIP_BOUNDS, tag);
          expect(g.arcCalls, `${tag} 0 arc`).toBe(0);
          expect(g.roundedRectCalls, `${tag} 0 roundedRect`).toBe(0);

          if (useFastTri) {
            expect(g.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath'), `${tag} WebGL 0 slow-path`).toHaveLength(0);
            expect(g.fillStyleCalls, `${tag} WebGL fillStyleCalls <= 5`).toBeLessThanOrEqual(5);
          } else {
            expect(g.ops.filter((op) => op.kind === 'fillTriangle'), `${tag} Canvas2D 0 fillTriangle`).toHaveLength(0);
          }

          const pedestalOps = g.ops.filter((op) => op.color === STAKE_PEDESTAL_HEX);
          const allDarkOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
          const innerDarkOps = allDarkOps.filter((op) => opHasVertexWithinRadius(op, cx, cy, sr + 2.5));
          const brightFgOps = g.ops.filter(
            (op) => op.color !== DARK_BACKING_HEX && op.color !== STAKE_PEDESTAL_HEX,
          );

          expect(pedestalOps.length, `${tag} pedestal ops present`).toBeGreaterThan(0);
          expect(allDarkOps.length, `${tag} Pass-0 dark backing ops present`).toBeGreaterThan(0);
          expect(innerDarkOps.length, `${tag} inner stake dark backing ops (rim/clamps/collar/core) present`).toBeGreaterThan(0);
          expect(brightFgOps.length, `${tag} Pass-1 bright foreground ops present`).toBeGreaterThan(0);

          const maxPedestalOrder = Math.max(...pedestalOps.map((op) => op.order));
          const minInnerDarkOrder = Math.min(...innerDarkOps.map((op) => op.order));
          const maxDarkOrder = Math.max(...allDarkOps.map((op) => op.order));
          const minBrightFgOrder = Math.min(...brightFgOps.map((op) => op.order));

          // R89-D1 core invariant: pedestal 0x282e38 must NEVER be drawn after inner 0x0d1015 dark backing
          expect(
            maxPedestalOrder,
            `${tag}: max(pedestalOrder)=${maxPedestalOrder} must be strictly < min(innerDarkOrder)=${minInnerDarkOrder}`,
          ).toBeLessThan(minInnerDarkOrder);

          // R82-F2 invariant preserved: ALL 0x0d1015 dark backings strictly precede ALL bright foreground
          expect(
            maxDarkOrder,
            `${tag}: max(darkBackingOrder)=${maxDarkOrder} must be strictly < min(brightFgOrder)=${minBrightFgOrder}`,
          ).toBeLessThan(minBrightFgOrder);
        }
      }
    });
  }

  it('rasterizes every inner bright foreground centroid (core, collar, clamp inner half, rim inner half) and +1px dark halo directly over 0x0d1015 @ 0.76 (NOT occluded by 0x282e38) with CR >= 3.05:1 across all 5 surfaces', () => {
    const cx = 270;
    const cy = 500;
    const sr = 14;
    const rTrig = 34;
    const contrastSurfaces = buildContrastSurfaces();
    const bg22 = unpackHex(0x22262e);

    for (const sc of stakeCases) {
      for (const flashOn of [false, true]) {
        const g = new StakeAuditSpy(true);
        drawSlagMineStake(g, {
          x: cx,
          y: cy,
          stakeRadiusPx: sr,
          triggerRadiusPx: rTrig,
          armedRatio: sc.armedRatio,
          triggeredFlash: sc.triggeredFlash,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          timeSec: 0.25,
          bounds: HIGHWAY_CLIP_BOUNDS,
        });
        const tag = `${sc.label} flash=${flashOn}`;

        const brightFgTris = g.ops.filter(
          (op) =>
            op.kind === 'fillTriangle' &&
            op.color !== DARK_BACKING_HEX &&
            op.color !== STAKE_PEDESTAL_HEX &&
            op.alpha >= 0.65,
        );
        expect(brightFgTris.length, `${tag} bright fg tris`).toBeGreaterThan(0);

        let pedestalOverlappedFgCount = 0;
        for (let i = 0; i < brightFgTris.length; i += 1) {
          const ft = brightFgTris[i]!;
          const px = (ft.vertices[0]!.x + ft.vertices[1]!.x + ft.vertices[2]!.x) / 3;
          const py = (ft.vertices[0]!.y + ft.vertices[1]!.y + ft.vertices[2]!.y) / 3;
          const allHits = g.ops.filter((op) => op.kind === 'fillTriangle' && pointInTri(px, py, op));
          const darkHits = allHits.filter((op) => op.color === DARK_BACKING_HEX);
          const pedHits = allHits.filter((op) => op.color === STAKE_PEDESTAL_HEX);

          expect(darkHits.length, `${tag} fg[${i}] covered by 0x0d1015 dark backing`).toBeGreaterThan(0);
          expect(Math.max(...darkHits.map((d) => d.order)), `${tag} fg[${i}] dark backing before fg`).toBeLessThan(ft.order);

          if (pedHits.length > 0) {
            pedestalOverlappedFgCount += 1;
            const maxPed = Math.max(...pedHits.map((p) => p.order));
            const minDark = Math.min(...darkHits.map((d) => d.order));
            // Pedestal MUST sit underneath 0x0d1015 dark backing, never overwriting it!
            expect(
              maxPed,
              `${tag} fg[${i}] at (${px.toFixed(1)},${py.toFixed(1)}): pedestal order ${maxPed} must be < dark backing order ${minDark}`,
            ).toBeLessThan(minDark);

            // Immediate non-foreground backing layer beneath fg MUST be 0x0d1015 (not 0x282e38!)
            const nonFgBefore = allHits.filter(
              (h) => h.order < ft.order && (h.color === DARK_BACKING_HEX || h.color === STAKE_PEDESTAL_HEX),
            );
            expect(
              nonFgBefore[nonFgBefore.length - 1]?.color,
              `${tag} fg[${i}] immediate backing directly beneath fg must be 0x0d1015`,
            ).toBe(DARK_BACKING_HEX);

            // Effective backed pixel over #22262e must have dark-backing luminance (< 0.012), not bare 0x282e38 (~0.026)!
            let backedRgb = bg22;
            for (const h of nonFgBefore) {
              backedRgb = blendFloat(unpackHex(h.color), h.alpha, backedRgb);
            }
            expect(
              rgbLum(backedRgb),
              `${tag} fg[${i}] backed pixel lum=${rgbLum(backedRgb).toFixed(4)} must be < 0.012 (true 0x0d1015, not 0x282e38)`,
            ).toBeLessThan(0.012);
          }

          for (const surf of contrastSurfaces) {
            let backF = surf.rgb;
            let finalF = surf.rgb;
            for (const h of allHits) {
              const rgb = unpackHex(h.color);
              finalF = blendFloat(rgb, h.alpha, finalF);
              if (h.color === DARK_BACKING_HEX || h.color === STAKE_PEDESTAL_HEX || h.alpha < 0.65) {
                backF = blendFloat(rgb, h.alpha, backF);
              }
            }
            const cr = contrastRatio(finalF, backF);
            expect(
              cr,
              `${tag} fg[${i}] CR=${cr.toFixed(2)}:1 vs ${surf.label} >= 3.05:1`,
            ).toBeGreaterThanOrEqual(3.05);
          }
        }
        // Every stake state has core + clamp inner half + rim inner half overlapping the pedestal (>= 18 tris)
        expect(pedestalOverlappedFgCount, `${tag} tested inner pedestal-overlapping fg triangles`).toBeGreaterThanOrEqual(18);

        // Probe exposed +0.45px dark halos strictly inside the pedestal (no bright fg at probe points):
        // every inner halo must have 0x0d1015 as the TOPMOST layer over 0x282e38, with lum < 0.012 over #22262e!
        const effFlash = flashOn ? 1 : 0;
        const rimW = 1.7 + (2.4 - 1.7) * effFlash;
        const tickFinW = 1.5 + (2.2 - 1.5) * effFlash;
        const collarW = (1.8 + 0.6 * sc.triggeredFlash) * (1 - effFlash) + (2.6 + 0.8 * sc.triggeredFlash) * effFlash;
        const coreR = Math.max(2.6, sr * (0.26 + 0.16 * sc.armedRatio + 0.08 * sc.triggeredFlash));

        const haloProbes: Array<{ readonly label: string; readonly x: number; readonly y: number }> = [
          {
            label: 'steel-rim inner halo',
            x: cx + Math.cos(Math.PI / 8) * (sr - rimW * 0.5 - 0.45),
            y: cy + Math.sin(Math.PI / 8) * (sr - rimW * 0.5 - 0.45),
          },
          {
            label: 'clamp-fin inner-half halo',
            x: cx + Math.SQRT1_2 * (sr * 0.78) - Math.SQRT1_2 * (tickFinW * 0.5 + 0.4),
            y: cy + Math.SQRT1_2 * (sr * 0.78) + Math.SQRT1_2 * (tickFinW * 0.5 + 0.4),
          },
        ];
        if (sc.armedRatio < 0.99) {
          const coreHaloA = Math.PI + Math.PI / 8; // opposite side from partial armed collar
          haloProbes.push({
            label: 'fuse-core halo',
            x: cx + Math.cos(coreHaloA) * (coreR + 0.45),
            y: cy + Math.sin(coreHaloA) * (coreR + 0.45),
          });
        }
        if (sc.armedRatio > 0.01) {
          const collarHaloA = -Math.PI * 0.5 + 0.02;
          haloProbes.push({
            label: 'armed-collar outer halo',
            x: cx + Math.cos(collarHaloA) * (sr * 0.58 + collarW * 0.5 + 0.45),
            y: cy + Math.sin(collarHaloA) * (sr * 0.58 + collarW * 0.5 + 0.45),
          });
        }

        for (const probe of haloProbes) {
          const haloHits = g.ops.filter((op) => op.kind === 'fillTriangle' && pointInTri(probe.x, probe.y, op));
          expect(haloHits.some((h) => h.color === STAKE_PEDESTAL_HEX), `${tag} ${probe.label} sits inside pedestal`).toBe(true);
          expect(haloHits.some((h) => h.color === DARK_BACKING_HEX), `${tag} ${probe.label} covered by 0x0d1015`).toBe(true);
          const topHalo = haloHits[haloHits.length - 1]!;
          expect(
            topHalo.color,
            `${tag} ${probe.label} topmost color must be 0x0d1015 (not overwritten by 0x282e38)`,
          ).toBe(DARK_BACKING_HEX);
          let haloRgb = bg22;
          for (const h of haloHits) {
            haloRgb = blendFloat(unpackHex(h.color), h.alpha, haloRgb);
          }
          expect(
            rgbLum(haloRgb),
            `${tag} ${probe.label} composited lum=${rgbLum(haloRgb).toFixed(4)} < 0.012`,
          ).toBeLessThan(0.012);
        }
      }
    }
  });

  it('preserves pedestal < dark-backing < bright-foreground even when triggerRadiusPx <= stakeRadiusPx, clips cleanly, and maintains 8-level Flash monotonicity & Flash-OFF steady-state (< 0.55 lum)', () => {
    // 1. Degenerate overlap: triggerRadiusPx <= stakeRadiusPx
    for (const useFastTri of [true, false]) {
      const g = new StakeAuditSpy(useFastTri);
      drawSlagMineStake(g, {
        x: 270,
        y: 500,
        stakeRadiusPx: 16,
        triggerRadiusPx: 12,
        armedRatio: 1,
        triggeredFlash: 0.5,
        flashEnabled: true,
        flashIntensity: 0.5,
        timeSec: 0.2,
        bounds: HIGHWAY_CLIP_BOUNDS,
      });
      const pedOrders = g.ops.filter((op) => op.color === STAKE_PEDESTAL_HEX).map((op) => op.order);
      const darkOrders = g.ops.filter((op) => op.color === DARK_BACKING_HEX).map((op) => op.order);
      const fgOrders = g.ops
        .filter((op) => op.color !== DARK_BACKING_HEX && op.color !== STAKE_PEDESTAL_HEX)
        .map((op) => op.order);
      expect(Math.max(...pedOrders)).toBeLessThan(Math.min(...darkOrders));
      expect(Math.max(...darkOrders)).toBeLessThan(Math.min(...fgOrders));
    }

    // 2. Clipped boundary & out-of-bounds zero-op check
    const gEdge = new StakeAuditSpy(true);
    drawSlagMineStake(gEdge, {
      x: 52,
      y: 500,
      stakeRadiusPx: 14,
      triggerRadiusPx: 34,
      armedRatio: 1,
      triggeredFlash: 0.5,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: HIGHWAY_CLIP_BOUNDS,
    });
    assertVerticesFiniteAndClipped(gEdge, HIGHWAY_CLIP_BOUNDS, 'edge-clipped stake');
    expect(gEdge.ops.length).toBeGreaterThan(0);

    const gOut = new StakeAuditSpy(true);
    drawSlagMineStake(gOut, {
      x: 640,
      y: 400,
      stakeRadiusPx: 14,
      triggerRadiusPx: 34,
      armedRatio: 1,
      triggeredFlash: 1,
      flashEnabled: true,
      flashIntensity: 1,
      bounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gOut.ops).toHaveLength(0);
    expect(gOut.styleAndPathCalls).toBe(0);

    // 3. 8-level Flash monotonicity + Flash-OFF raw lum < 0.55 + timeSec steady-state
    const weightedSums: number[] = [];
    for (const lvl of EIGHT_FLASH_LEVELS) {
      const g = new StakeAuditSpy(true);
      drawSlagMineStake(g, {
        x: 270,
        y: 500,
        stakeRadiusPx: 14,
        triggerRadiusPx: 34,
        armedRatio: 1,
        triggeredFlash: 0.5,
        flashEnabled: lvl.flashEnabled,
        flashIntensity: lvl.flashIntensity,
        timeSec: 0.25,
        bounds: HIGHWAY_CLIP_BOUNDS,
      });
      let sum = 0;
      for (const op of g.ops) {
        if (op.color === DARK_BACKING_HEX || op.color === STAKE_PEDESTAL_HEX) continue;
        const lum = rgbLum(unpackHex(op.color));
        if (!lvl.flashEnabled) {
          expect(lum, `Flash-OFF fg lum < 0.55`).toBeLessThan(0.55);
        }
        sum += lum * op.alpha;
      }
      weightedSums.push(sum);
    }
    expect(weightedSums[0]!).toBeCloseTo(weightedSums[1]!, 9);
    for (let i = 1; i < weightedSums.length; i += 1) {
      expect(weightedSums[i]!).toBeGreaterThanOrEqual(weightedSums[i - 1]! - 1e-9);
    }
    expect(weightedSums[weightedSums.length - 1]!).toBeGreaterThan(weightedSums[0]!);

    const gOffA = new StakeAuditSpy(true);
    const gOffB = new StakeAuditSpy(true);
    drawSlagMineStake(gOffA, {
      x: 270,
      y: 500,
      stakeRadiusPx: 14,
      triggerRadiusPx: 34,
      armedRatio: 1,
      triggeredFlash: 0.5,
      flashEnabled: false,
      flashIntensity: 1.0,
      timeSec: 0.0,
      bounds: HIGHWAY_CLIP_BOUNDS,
    });
    drawSlagMineStake(gOffB, {
      x: 270,
      y: 500,
      stakeRadiusPx: 14,
      triggerRadiusPx: 34,
      armedRatio: 1,
      triggeredFlash: 0.5,
      flashEnabled: false,
      flashIntensity: 1.0,
      timeSec: 0.42,
      bounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gOffA.ops).toEqual(gOffB.ops);
  });
});
