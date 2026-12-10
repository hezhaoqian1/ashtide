import { describe, expect, it } from 'vitest';
import {
  drawCapacitorStrikeBolt,
  drawConcussionShockRing,
  drawEmberDetonationBurst,
  drawFuelAirDetonation,
  drawFurnaceOverpressureBlast,
  drawResonanceCraterFx,
  drawSlagMineStake,
  drawVacuumSlipstreamLane,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';

// ---------------------------------------------------------------------------
// Constants, Exact WCAG Luminance / Contrast & 2D Geometry Helpers
// ---------------------------------------------------------------------------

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
type Pt2 = readonly [number, number];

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

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

interface BgSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function buildAll57Surfaces(): BgSurface[] {
  const roads = [0x181c23, 0x1e2027, 0x22262e, 0x25282f, 0x2f343e, 0x333845, 0x464b56, 0x4e5460];
  const auras: ReadonlyArray<readonly [number, number]> = [
    [0x38bdf8, 0.06],
    [0x67e8f9, 0.14],
    [0x2dd4bf, 0.14],
  ];
  const out: BgSurface[] = [];
  for (const hex of roads) {
    out.push({ label: `#${hex.toString(16)}`, f: unpackHex(hex), b8: unpackHex(hex) });
    for (const layers of [1, 2] as const) {
      for (const [ah, aa] of auras) {
        let f = unpackHex(hex);
        let b8 = unpackHex(hex);
        const af = unpackHex(ah);
        for (let i = 0; i < layers; i += 1) {
          f = blendFloat(af, aa, f);
          b8 = blend8Bit(af, aa, b8);
        }
        out.push({ label: `#${hex.toString(16)}+${layers}x#${ah.toString(16)}`, f, b8 });
      }
    }
  }
  out.push({ label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) });
  return out;
}

function buildContrastSurfaces(): BgSurface[] {
  const bulwarkOff = unpackHex(0x38bdf8);
  const bulwarkOn = unpackHex(0x67e8f9);
  const b2OffF = blendFloat(bulwarkOff, 0.06, blendFloat(bulwarkOff, 0.06, unpackHex(0x333845)));
  const b2Off8 = blend8Bit(bulwarkOff, 0.06, blend8Bit(bulwarkOff, 0.06, unpackHex(0x333845)));
  const b2OnF = blendFloat(bulwarkOn, 0.14, blendFloat(bulwarkOn, 0.14, unpackHex(0x333845)));
  const b2On8 = blend8Bit(bulwarkOn, 0.14, blend8Bit(bulwarkOn, 0.14, unpackHex(0x333845)));
  return [
    { label: '#22262e', f: unpackHex(0x22262e), b8: unpackHex(0x22262e) },
    { label: '#464b56', f: unpackHex(0x464b56), b8: unpackHex(0x464b56) },
    { label: '2xBulwark-OFF', f: b2OffF, b8: b2Off8 },
    { label: '2xBulwark-ON', f: b2OnF, b8: b2On8 },
    { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
  ];
}

// ---------------------------------------------------------------------------
// Recording Graphics Spy (WebGL fillTriangle + Canvas2D Fallback)
// ---------------------------------------------------------------------------

interface RecordedOp {
  readonly order: number;
  readonly kind: 'fillTriangle' | 'fillRect' | 'strokePath' | 'fillPath';
  readonly color: number;
  readonly alpha: number;
  readonly vertices: readonly { readonly x: number; readonly y: number }[];
}

class AuditGraphicsSpy implements ProceduralGraphicsLike {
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

function signedArea(pts: readonly Pt2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return 0.5 * a;
}

function triOverlapArea(aOp: RecordedOp, bOp: RecordedOp): number {
  if (aOp.kind !== 'fillTriangle' || bOp.kind !== 'fillTriangle') return 0;
  let poly: Pt2[] = aOp.vertices.map((v) => [v.x, v.y] as Pt2);
  const clip: Pt2[] = bOp.vertices.map((v) => [v.x, v.y] as Pt2);
  const sign = signedArea(clip) >= 0 ? 1 : -1;
  for (let e = 0; e < 3 && poly.length >= 3; e += 1) {
    const p0 = clip[e]!;
    const p1 = clip[(e + 1) % 3]!;
    const ex = p1[0] - p0[0];
    const ey = p1[1] - p0[1];
    const inside = (pt: Pt2): number => sign * (ex * (pt[1] - p0[1]) - ey * (pt[0] - p0[0]));
    const next: Pt2[] = [];
    for (let i = 0; i < poly.length; i += 1) {
      const cur = poly[i]!;
      const nxt = poly[(i + 1) % poly.length]!;
      const dc = inside(cur);
      const dn = inside(nxt);
      if (dc >= -1e-9) next.push(cur);
      if ((dc < -1e-9 && dn > 1e-9) || (dc > 1e-9 && dn < -1e-9)) {
        const frac = dc / (dc - dn);
        next.push([cur[0] + (nxt[0] - cur[0]) * frac, cur[1] + (nxt[1] - cur[1]) * frac]);
      }
    }
    poly = next;
  }
  return poly.length >= 3 ? Math.abs(signedArea(poly)) : 0;
}

function measureMaxRasterDeltaL(
  tris: readonly RecordedOp[],
  bgs: readonly BgSurface[],
  step = 1.0,
): {
  readonly maxFloat: number;
  readonly max8Bit: number;
  readonly maxLayers: number;
  readonly worstLabel: string;
} {
  if (tris.length === 0) {
    return { maxFloat: 0, max8Bit: 0, maxLayers: 0, worstLabel: 'none' };
  }
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const t of tris) {
    for (const v of t.vertices) {
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
  }

  let maxFloat = 0;
  let max8Bit = 0;
  let maxLayers = 0;
  let worstLabel = '';
  const hits: RecordedOp[] = [];

  for (let y = minY + 0.13; y <= maxY; y += step) {
    for (let x = minX + 0.17; x <= maxX; x += step) {
      hits.length = 0;
      for (let i = 0; i < tris.length; i += 1) {
        if (pointInTri(x, y, tris[i]!)) {
          hits.push(tris[i]!);
        }
      }
      if (hits.length === 0) continue;
      if (hits.length > maxLayers) maxLayers = hits.length;
      for (let b = 0; b < bgs.length; b += 1) {
        const bg = bgs[b]!;
        let cf = bg.f;
        let c8 = bg.b8;
        for (let h = 0; h < hits.length; h += 1) {
          const fg = unpackHex(hits[h]!.color);
          cf = blendFloat(fg, hits[h]!.alpha, cf);
          c8 = blend8Bit(fg, hits[h]!.alpha, c8);
        }
        const dF = Math.abs(rgbLum(cf) - rgbLum(bg.f));
        const d8 = Math.abs(rgbLum(c8) - rgbLum(bg.b8));
        if (dF > maxFloat) {
          maxFloat = dF;
          worstLabel = `(${x.toFixed(1)},${y.toFixed(1)}) ${bg.label} layers=${hits.length}`;
        }
        if (d8 > max8Bit) max8Bit = d8;
      }
    }
  }
  return { maxFloat, max8Bit, maxLayers, worstLabel };
}

function assertVerticesFiniteAndClipped(g: AuditGraphicsSpy, bounds: ClipBoundsRect, label: string): void {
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

function measureWeightedBrightness(g: AuditGraphicsSpy): number {
  let sum = 0;
  for (const op of g.ops) {
    sum += rgbLum(unpackHex(op.color)) * op.alpha;
  }
  return sum;
}

// ---------------------------------------------------------------------------
// R82-F2 [P1]: Strict 2-Pass Dark-Backing Ordering Across All 5 Batch 2B FX
// ---------------------------------------------------------------------------

describe('[R82-F2 · P1] Strict 2-Pass dark-backing ordering (Pass-0 0x0d1015 strictly before ALL foreground) across all 5 Batch 2B FX', () => {
  const contrastSurfaces = buildContrastSurfaces();

  interface Batch2BCase {
    readonly name: string;
    readonly strictAllNonBackAfterPass0: boolean;
    readonly render: (g: ProceduralGraphicsLike, flashOn: boolean) => void;
  }

  const batch2BCases: readonly Batch2BCase[] = [
    {
      name: '#24 drawFurnaceOverpressureBlast (stacks=1, p=0.35)',
      strictAllNonBackAfterPass0: false, // translucent scorch bed (alpha <= 0.40) intentionally beneath Pass 0
      render: (g, flashOn) =>
        drawFurnaceOverpressureBlast(g, {
          x: 270,
          y: 420,
          radiusPx: 74,
          stacks: 1,
          progress: 0.35,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          seed: 24,
          bounds: HIGHWAY_CLIP_BOUNDS,
        }),
    },
    {
      name: '#24 drawFurnaceOverpressureBlast (stacks=5, p=0.25)',
      strictAllNonBackAfterPass0: false,
      render: (g, flashOn) =>
        drawFurnaceOverpressureBlast(g, {
          x: 270,
          y: 420,
          radiusPx: 88,
          stacks: 5,
          progress: 0.25,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          seed: 24,
          bounds: HIGHWAY_CLIP_BOUNDS,
        }),
    },
    {
      name: '#30 drawVacuumSlipstreamLane (rem=0.8)',
      strictAllNonBackAfterPass0: false, // translucent corridor bed (alpha <= 0.28) intentionally beneath Pass 0
      render: (g, flashOn) =>
        drawVacuumSlipstreamLane(g, {
          x0: 180,
          y0: 220,
          x1: 360,
          y1: 620,
          halfWidthPx: 26,
          remainingRatio: 0.8,
          timeSec: 0.3,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          bounds: HIGHWAY_CLIP_BOUNDS,
        }),
    },
    {
      name: '#38 drawResonanceCraterFx (detonate, stacks=3, p=0.35)',
      strictAllNonBackAfterPass0: false, // translucent crater bed (alpha <= 0.40) intentionally beneath Pass 0
      render: (g, flashOn) =>
        drawResonanceCraterFx(g, {
          x: 270,
          y: 420,
          radiusPx: 84,
          mode: 'detonate',
          stacks: 3,
          progress: 0.35,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          seed: 38,
          bounds: HIGHWAY_CLIP_BOUNDS,
        }),
    },
    {
      name: '#38 drawResonanceCraterFx (anchor, stacks=3, p=0.35)',
      strictAllNonBackAfterPass0: false,
      render: (g, flashOn) =>
        drawResonanceCraterFx(g, {
          x: 270,
          y: 420,
          radiusPx: 48,
          mode: 'anchor',
          stacks: 3,
          progress: 0.35,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          seed: 38,
          bounds: HIGHWAY_CLIP_BOUNDS,
        }),
    },
    {
      name: '#38 drawResonanceCraterFx (cooldown anchor, stacks=0, p=0.2)',
      strictAllNonBackAfterPass0: true,
      render: (g, flashOn) =>
        drawResonanceCraterFx(g, {
          x: 270,
          y: 420,
          radiusPx: 48,
          mode: 'anchor',
          stacks: 0,
          progress: 0.2,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          seed: 38,
          bounds: HIGHWAY_CLIP_BOUNDS,
        }),
    },
    {
      name: '#44 drawCapacitorStrikeBolt (sky-to-ground, p=0.35)',
      strictAllNonBackAfterPass0: true,
      render: (g, flashOn) =>
        drawCapacitorStrikeBolt(g, {
          x: 270,
          y: 460,
          topY: 74,
          groundRadiusPx: 32,
          progress: 0.35,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          seed: 44,
          bounds: HIGHWAY_CLIP_BOUNDS,
        }),
    },
    {
      name: '#44 drawCapacitorStrikeBolt (zero-span ground octagram, p=0.25)',
      strictAllNonBackAfterPass0: true,
      render: (g, flashOn) =>
        drawCapacitorStrikeBolt(g, {
          x: 270,
          y: 460,
          topY: 460,
          groundRadiusPx: 32,
          progress: 0.25,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          seed: 44,
          bounds: HIGHWAY_CLIP_BOUNDS,
        }),
    },
    {
      name: '#57 drawSlagMineStake (unarmed, armed=0)',
      strictAllNonBackAfterPass0: true,
      render: (g, flashOn) =>
        drawSlagMineStake(g, {
          x: 270,
          y: 500,
          stakeRadiusPx: 14,
          triggerRadiusPx: 34,
          armedRatio: 0,
          triggeredFlash: 0,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          timeSec: 0.25,
          bounds: HIGHWAY_CLIP_BOUNDS,
        }),
    },
    {
      name: '#57 drawSlagMineStake (arming, armed=0.45)',
      strictAllNonBackAfterPass0: true,
      render: (g, flashOn) =>
        drawSlagMineStake(g, {
          x: 270,
          y: 500,
          stakeRadiusPx: 14,
          triggerRadiusPx: 34,
          armedRatio: 0.45,
          triggeredFlash: 0,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          timeSec: 0.25,
          bounds: HIGHWAY_CLIP_BOUNDS,
        }),
    },
    {
      name: '#57 drawSlagMineStake (armed+triggered, armed=1, trig=1)',
      strictAllNonBackAfterPass0: true,
      render: (g, flashOn) =>
        drawSlagMineStake(g, {
          x: 270,
          y: 500,
          stakeRadiusPx: 14,
          triggerRadiusPx: 34,
          armedRatio: 1,
          triggeredFlash: 1,
          flashEnabled: flashOn,
          flashIntensity: flashOn ? 1 : 0,
          timeSec: 0.25,
          bounds: HIGHWAY_CLIP_BOUNDS,
        }),
    },
  ];

  it('enforces max(darkBackingOrder) < min(foregroundOrder) across all 5 Batch 2B FX in both WebGL and Canvas2D fallback (zero strokePath in WebGL, zero GC)', () => {
    for (const tc of batch2BCases) {
      for (const flashOn of [false, true]) {
        for (const useFastTri of [true, false]) {
          const g = new AuditGraphicsSpy(useFastTri);
          tc.render(g, flashOn);
          const tag = `${tc.name} flash=${flashOn} fastTri=${useFastTri}`;

          assertVerticesFiniteAndClipped(g, HIGHWAY_CLIP_BOUNDS, tag);
          expect(g.arcCalls, `${tag} 0 arc`).toBe(0);
          expect(g.roundedRectCalls, `${tag} 0 roundedRect`).toBe(0);
          if (useFastTri) {
            expect(g.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath'), `${tag} 0 slow-path`).toHaveLength(0);
          } else {
            expect(g.ops.filter((op) => op.kind === 'fillTriangle'), `${tag} Canvas2D 0 fillTriangle`).toHaveLength(0);
          }

          const darkOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
          const fgOps = tc.strictAllNonBackAfterPass0
            ? g.ops.filter((op) => op.color !== DARK_BACKING_HEX && op.color !== STAKE_PEDESTAL_HEX)
            : g.ops.filter((op) => op.color !== DARK_BACKING_HEX && op.color !== STAKE_PEDESTAL_HEX && op.alpha >= 0.65);

          expect(darkOps.length, `${tag} emits Pass-0 dark backing`).toBeGreaterThan(0);
          expect(fgOps.length, `${tag} emits Pass-1 foreground`).toBeGreaterThan(0);

          const minDarkOrder = Math.min(...darkOps.map((op) => op.order));
          const maxDarkOrder = Math.max(...darkOps.map((op) => op.order));
          const minFgOrder = Math.min(...fgOps.map((op) => op.order));
          expect(
            maxDarkOrder,
            `${tag}: max(darkBackingOrder)=${maxDarkOrder} must be strictly < min(foregroundOrder)=${minFgOrder}`,
          ).toBeLessThan(minFgOrder);

          // [R89-D1] Solid dark-steel stake pedestal plate (0x282e38) must sit strictly BEFORE Pass-0 dark backing
          // so rim, clamp fins, armed collar, and central fuse core dark backings are never occluded by the pedestal.
          if (tc.name.includes('drawSlagMineStake')) {
            const pedestalOps = g.ops.filter((op) => op.color === STAKE_PEDESTAL_HEX);
            expect(pedestalOps.length, `${tag} emits dark-steel pedestal base plate`).toBeGreaterThan(0);
            const maxPedestalOrder = Math.max(...pedestalOps.map((op) => op.order));
            expect(
              maxPedestalOrder,
              `${tag}: max(pedestalOrder)=${maxPedestalOrder} must be strictly < min(darkBackingOrder)=${minDarkOrder}`,
            ).toBeLessThan(minDarkOrder);
          }

          if (!useFastTri) {
            const fgStrokeOrders = g.ops
              .filter((op) => op.kind === 'strokePath' && op.color !== DARK_BACKING_HEX)
              .map((op) => op.order);
            if (fgStrokeOrders.length > 0) {
              expect(maxDarkOrder, `${tag}: Canvas2D backing before all fg strokes`).toBeLessThan(
                Math.min(...fgStrokeOrders),
              );
            }
          }

          if (useFastTri && tc.name.includes('drawSlagMineStake')) {
            expect(g.fillStyleCalls, `${tag} #57 fillStyleCalls <= 10`).toBeLessThanOrEqual(10);
          }
        }
      }
    }
  });

  it('covers every bright foreground triangle centroid with Pass-0 dark backing and prevents dark-backing post-occlusion at intersecting luminous features (CR >= 3.05:1)', () => {
    for (const tc of batch2BCases) {
      for (const flashOn of [false, true]) {
        const g = new AuditGraphicsSpy(true);
        tc.render(g, flashOn);
        const tag = `${tc.name} flash=${flashOn}`;

        const darkTris = g.ops.filter((op) => op.kind === 'fillTriangle' && op.color === DARK_BACKING_HEX);
        const brightFgTris = g.ops.filter(
          (op) =>
            op.kind === 'fillTriangle' &&
            op.color !== DARK_BACKING_HEX &&
            op.color !== STAKE_PEDESTAL_HEX &&
            op.alpha >= 0.65,
        );
        expect(darkTris.length, `${tag} dark tris > 0`).toBeGreaterThan(0);
        expect(brightFgTris.length, `${tag} fg tris > 0`).toBeGreaterThan(0);

        // Every bright foreground triangle centroid must sit over a Pass-0 dark backing triangle,
        // and NO dark backing triangle may appear AFTER any bright foreground triangle at that pixel!
        for (let i = 0; i < brightFgTris.length; i += 1) {
          const ft = brightFgTris[i]!;
          const cx = (ft.vertices[0]!.x + ft.vertices[1]!.x + ft.vertices[2]!.x) / 3;
          const cy = (ft.vertices[0]!.y + ft.vertices[1]!.y + ft.vertices[2]!.y) / 3;
          const coveringDark = darkTris.filter((dt) => pointInTri(cx, cy, dt));
          expect(coveringDark.length, `${tag} fg[${i}] centroid covered by Pass-0 dark backing`).toBeGreaterThan(0);
          for (const dt of coveringDark) {
            expect(
              dt.order,
              `${tag} fg[${i}] at (${cx.toFixed(1)},${cy.toFixed(1)}) must not be occluded by later 0x0d1015`,
            ).toBeLessThan(ft.order);
          }

          // Rasterize all triangles hitting this centroid in exact draw order over all 5 audit surfaces
          const allHits = g.ops.filter((op) => op.kind === 'fillTriangle' && pointInTri(cx, cy, op));
          const coveringPedestal = allHits.filter((op) => op.color === STAKE_PEDESTAL_HEX);
          if (coveringPedestal.length > 0) {
            const maxPedOrder = Math.max(...coveringPedestal.map((p) => p.order));
            const minDarkOrder = Math.min(...coveringDark.map((d) => d.order));
            expect(
              maxPedOrder,
              `${tag} fg[${i}] at (${cx.toFixed(1)},${cy.toFixed(1)}) pedestal 0x282e38 must not overwrite Pass-0 0x0d1015`,
            ).toBeLessThan(minDarkOrder);
          }
          const lastHit = allHits[allHits.length - 1]!;
          expect(
            lastHit.color,
            `${tag} fg[${i}] topmost pixel at (${cx.toFixed(1)},${cy.toFixed(1)}) must never be 0x0d1015 occlusion`,
          ).not.toBe(DARK_BACKING_HEX);

          for (const surf of contrastSurfaces) {
            // Compute backed background before Pass-1 bright foreground vs final composited pixel
            let backF = surf.f;
            let finalF = surf.f;
            for (const hit of allHits) {
              const c = unpackHex(hit.color);
              finalF = blendFloat(c, hit.alpha, finalF);
              if (hit.color === DARK_BACKING_HEX || hit.color === STAKE_PEDESTAL_HEX || hit.alpha < 0.65) {
                backF = blendFloat(c, hit.alpha, backF);
              }
            }
            const cr = contrastRatio(finalF, backF);
            expect(
              cr,
              `${tag} fg[${i}] pixel CR=${cr.toFixed(2)}:1 vs ${surf.label} must be >= 3.05:1`,
            ).toBeGreaterThanOrEqual(3.05);
          }
        }
      }
    }
  });

  it('specifically closes the Furnace Overpressure wedge x inner-ring intersection luminance drop (no -89.5% occlusion, CR >= 3.05:1)', () => {
    const g = new AuditGraphicsSpy(true);
    drawFurnaceOverpressureBlast(g, {
      x: 270,
      y: 420,
      radiusPx: 88,
      stacks: 5,
      progress: 0.15,
      flashEnabled: false,
      flashIntensity: 0,
      seed: 24,
      bounds: HIGHWAY_CLIP_BOUNDS,
    });

    const wedgeTris = g.ops.filter(
      (op) => op.kind === 'fillTriangle' && op.color !== DARK_BACKING_HEX && op.alpha >= 0.80,
    );
    const darkTris = g.ops.filter((op) => op.kind === 'fillTriangle' && op.color === DARK_BACKING_HEX);

    // Scan ALL pixels covered by any bright foreground triangle: before fix, inner/outer ring +1.6/+2.0px
    // 0x0d1015 dark backing stamps directly OVER already-drawn pressure wedges, crashing local CR to ~1.30:1!
    let wedgeOccludedRingHaloSamples = 0;
    const bg = unpackHex(0x22262e);
    const backedBg = blendFloat(unpackHex(DARK_BACKING_HEX), 0.74 * (1 - 0.15 * 0.15), bg);
    for (let y = 330; y <= 510; y += 1) {
      for (let x = 180; x <= 360; x += 1) {
        const fgHits = wedgeTris.filter((t) => pointInTri(x, y, t));
        if (fgHits.length === 0) continue;
        const darkHits = darkTris.filter((t) => pointInTri(x, y, t));
        if (darkHits.length >= 2) {
          wedgeOccludedRingHaloSamples += 1;
          const allHits = g.ops.filter((op) => op.kind === 'fillTriangle' && pointInTri(x, y, op));
          let comp = bg;
          for (const h of allHits) {
            comp = blendFloat(unpackHex(h.color), h.alpha, comp);
          }
          const cr = contrastRatio(comp, backedBg);
          expect(cr, `Furnace wedge/ring overlap (${x},${y}) CR=${cr.toFixed(2)}:1 >= 3.05:1`).toBeGreaterThanOrEqual(3.05);
        }
      }
    }
    expect(wedgeOccludedRingHaloSamples, 'tested genuine wedge x ring-backing overlap pixels').toBeGreaterThan(20);
  });
});

// ---------------------------------------------------------------------------
// R82-F3 [P1]: [R58-F1b] Throttled Anti-Strobe Single-Layer Cap on Batch 1/2A
// ---------------------------------------------------------------------------

describe('[R82-F3 · P1] [R58-F1b] Throttled single-layer Flash-OFF cap on drawFuelAirDetonation, drawConcussionShockRing & drawEmberDetonationBurst', () => {
  const all57Surfaces = buildAll57Surfaces();

  interface BurstCase {
    readonly name: string;
    readonly lockedOffHex: number;
    readonly sceneAlphaScale: number;
    readonly render: (
      g: ProceduralGraphicsLike,
      flashEnabled: boolean,
      flashIntensity: number,
      alphaScale?: number,
      progress?: number,
    ) => void;
  }

  const burstCases: readonly BurstCase[] = [
    {
      name: '#37 drawFuelAirDetonation',
      lockedOffHex: 0xf69248,
      sceneAlphaScale: 0.17,
      render: (g, fe, fi, a, p = 0) =>
        drawFuelAirDetonation(g, 270, 420, 88, p, {
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 37,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(a !== undefined ? { alphaScale: a } : {}),
        }),
    },
    {
      name: '#35 drawConcussionShockRing (directional cone)',
      lockedOffHex: 0xf88c92,
      sceneAlphaScale: 0.18,
      render: (g, fe, fi, a, p = 0) =>
        drawConcussionShockRing(g, 270, 420, 72, p, {
          flashEnabled: fe,
          flashIntensity: fi,
          angle: -Math.PI * 0.5,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(a !== undefined ? { alphaScale: a } : {}),
        }),
    },
    {
      name: '#35 drawConcussionShockRing (full ring)',
      lockedOffHex: 0xf88c92,
      sceneAlphaScale: 0.18,
      render: (g, fe, fi, a, p = 0) =>
        drawConcussionShockRing(g, 270, 420, 72, p, {
          flashEnabled: fe,
          flashIntensity: fi,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(a !== undefined ? { alphaScale: a } : {}),
        }),
    },
    {
      name: '#36 drawEmberDetonationBurst (4-charges)',
      lockedOffHex: 0xf88c92,
      sceneAlphaScale: 0.18,
      render: (g, fe, fi, a, p = 0) =>
        drawEmberDetonationBurst(g, 270, 420, 58, 4, p, {
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 36,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(a !== undefined ? { alphaScale: a } : {}),
        }),
    },
  ];

  it('short-circuits !isBright (alphaScale=0.24/0.36/0.50/0.98) to single-layer Flash-OFF contour with zero dark backing, zero body fill, zero self-overlap, and 1x < 0.045 / 2x < 0.085 |ΔL| across all 57 surfaces', () => {
    for (const tc of burstCases) {
      // 1. Boundary alphaScale semantics: undefined === 1 === NaN === 2.5 === +Infinity; 0/-0.5/-Infinity => 0 ops & 0 style calls
      const gDef = new AuditGraphicsSpy(true);
      const gOne = new AuditGraphicsSpy(true);
      const gNaN = new AuditGraphicsSpy(true);
      const gOver = new AuditGraphicsSpy(true);
      const gPosInf = new AuditGraphicsSpy(true);
      const gZero = new AuditGraphicsSpy(true);
      const gNeg = new AuditGraphicsSpy(true);
      const gNegInf = new AuditGraphicsSpy(true);

      tc.render(gDef, true, 1, undefined, 0.25);
      tc.render(gOne, true, 1, 1, 0.25);
      tc.render(gNaN, true, 1, Number.NaN, 0.25);
      tc.render(gOver, true, 1, 2.5, 0.25);
      tc.render(gPosInf, true, 1, Number.POSITIVE_INFINITY, 0.25);
      tc.render(gZero, true, 1, 0, 0.25);
      tc.render(gNeg, true, 1, -0.5, 0.25);
      tc.render(gNegInf, true, 1, Number.NEGATIVE_INFINITY, 0.25);

      expect(gOne.ops, `${tc.name} alphaScale=1 matches default`).toEqual(gDef.ops);
      expect(gNaN.ops, `${tc.name} alphaScale=NaN matches default`).toEqual(gDef.ops);
      expect(gOver.ops, `${tc.name} alphaScale=2.5 clamps to 1`).toEqual(gDef.ops);
      expect(gPosInf.ops, `${tc.name} alphaScale=+Infinity clamps to 1`).toEqual(gDef.ops);
      expect(gDef.ops.some((op) => op.color === DARK_BACKING_HEX), `${tc.name} isBright retains Pass-0 dark backing`).toBe(true);
      expect(gZero.ops, `${tc.name} alphaScale=0 -> 0 ops`).toHaveLength(0);
      expect(gZero.styleAndPathCalls, `${tc.name} alphaScale=0 -> 0 style calls`).toBe(0);
      expect(gNeg.ops, `${tc.name} alphaScale=-0.5 -> 0 ops`).toHaveLength(0);
      expect(gNeg.styleAndPathCalls, `${tc.name} alphaScale=-0.5 -> 0 style calls`).toBe(0);
      expect(gNegInf.ops, `${tc.name} alphaScale=-Infinity -> 0 ops`).toHaveLength(0);
      expect(gNegInf.styleAndPathCalls, `${tc.name} alphaScale=-Infinity -> 0 style calls`).toBe(0);

      // 2. Throttled (!isBright) at alphaScale = 0.24, Flash = 100%, progress = 0 (worst-case R82-F3 trigger)
      const gDef0 = new AuditGraphicsSpy(true);
      tc.render(gDef0, true, 1, 1, 0);
      for (const scale of [0.24, 0.36, 0.50, 0.98] as const) {
        const gThrot = new AuditGraphicsSpy(true);
        tc.render(gThrot, true, 1.0, scale, 0);
        const tag = `${tc.name} scale=${scale} Flash=100%`;

        assertVerticesFiniteAndClipped(gThrot, HIGHWAY_CLIP_BOUNDS, tag);
        expect(gThrot.ops.length, `${tag} renders calm contour`).toBeGreaterThan(16);
        expect(gThrot.ops.length, `${tag} strictly fewer ops than full bright multi-layer`).toBeLessThan(gDef0.ops.length);
        expect(gThrot.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath'), `${tag} 0 slow-path`).toHaveLength(0);
        expect(gThrot.arcCalls, `${tag} 0 arc`).toBe(0);
        expect(gThrot.roundedRectCalls, `${tag} 0 roundedRect`).toBe(0);
        expect(gThrot.ops.filter((op) => op.color === DARK_BACKING_HEX), `${tag} zero dark backing`).toHaveLength(0);

        for (const op of gThrot.ops) {
          expect(op.color, `${tag} locked to Flash-OFF outer color 0x${tc.lockedOffHex.toString(16)}`).toBe(tc.lockedOffHex);
          expect(op.alpha, `${tag} alpha capped <= 0.050 (R86-F2 #FFFDF7 cap)`).toBeLessThanOrEqual(0.050 + 1e-9);
        }

        // Exact pairwise 2D triangle-triangle overlap check -> ZERO self-overlap!
        const tris = gThrot.ops.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
        for (let i = 0; i < tris.length; i += 1) {
          for (let j = i + 1; j < tris.length; j += 1) {
            expect(
              triOverlapArea(tris[i]!, tris[j]!),
              `${tag} tri[${i}] vs tri[${j}] zero self-overlap`,
            ).toBeLessThanOrEqual(1e-6);
          }
        }

        // Rasterized 1x & 2x stacked |ΔL| across ALL 57 battlefield surfaces (float & 8-bit)
        if (scale === 0.24) {
          const audit1x = measureMaxRasterDeltaL(tris, all57Surfaces, 1.0);
          expect(audit1x.maxLayers, `${tag} 1x raster maxLayers === 1`).toBe(1);
          expect(
            audit1x.maxFloat,
            `${tag} 1x float |ΔL|=${audit1x.maxFloat.toFixed(4)} < 0.045 (${audit1x.worstLabel})`,
          ).toBeLessThan(0.045);
          expect(
            audit1x.max8Bit,
            `${tag} 1x 8-bit |ΔL|=${audit1x.max8Bit.toFixed(4)} < 0.045 (${audit1x.worstLabel})`,
          ).toBeLessThan(0.045);

          const g2x = new AuditGraphicsSpy(true);
          tc.render(g2x, true, 1.0, 0.24, 0);
          tc.render(g2x, true, 1.0, 0.24, 0);
          const tris2x = g2x.ops.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
          const audit2x = measureMaxRasterDeltaL(tris2x, all57Surfaces, 1.0);
          expect(audit2x.maxLayers, `${tag} 2x raster maxLayers <= 2`).toBeLessThanOrEqual(2);
          expect(
            audit2x.maxFloat,
            `${tag} 2x float |ΔL|=${audit2x.maxFloat.toFixed(4)} < 0.085 (${audit2x.worstLabel})`,
          ).toBeLessThan(0.085);
          expect(
            audit2x.max8Bit,
            `${tag} 2x 8-bit |ΔL|=${audit2x.max8Bit.toFixed(4)} < 0.085 (${audit2x.worstLabel})`,
          ).toBeLessThan(0.085);
        }
      }

      // 3. AshtideScene R44/R86-F2 compatibility: sceneAlphaScale (0.17 / 0.18), Flash-OFF, progress = 0 -> >16 tris,
      //    subtle visibility >= 0.03 while capped <= 0.050 so 1x |ΔL| < 0.045 across all 57 surfaces + #FFFDF7
      const gScene = new AuditGraphicsSpy(true);
      tc.render(gScene, false, 0, tc.sceneAlphaScale, 0);
      expect(gScene.ops.length, `${tc.name} scene throttled > 16 tris`).toBeGreaterThan(16);
      const peakAlpha = gScene.ops.reduce((m, op) => Math.max(m, op.alpha), 0);
      expect(peakAlpha, `${tc.name} scene throttled peakAlpha >= 0.03`).toBeGreaterThanOrEqual(0.03);
      expect(peakAlpha, `${tc.name} scene throttled peakAlpha <= 0.050`).toBeLessThanOrEqual(0.050 + 1e-9);
      const sceneAudit = measureMaxRasterDeltaL(
        gScene.ops,
        [...all57Surfaces, { label: '#FFFDF7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) }],
        1.0,
      );
      expect(sceneAudit.maxFloat, `${tc.name} scene throttled float |ΔL| < 0.045`).toBeLessThan(0.045);
      expect(sceneAudit.max8Bit, `${tc.name} scene throttled 8-bit |ΔL| < 0.045`).toBeLessThan(0.045);

      // 4. 8-level Flash monotonicity in throttled mode (alphaScale = 0.24)
      const wSums = EIGHT_FLASH_LEVELS.map((lvl) => {
        const gL = new AuditGraphicsSpy(true);
        tc.render(gL, lvl.flashEnabled, lvl.flashIntensity, 0.24, 0.2);
        return measureWeightedBrightness(gL);
      });
      expect(wSums[0]!, `${tc.name} throttled Flash-OFF === 0%`).toBeCloseTo(wSums[1]!, 9);
      for (let i = 1; i < wSums.length; i += 1) {
        expect(wSums[i]!, `${tc.name} throttled mono[${i}]`).toBeGreaterThanOrEqual(wSums[i - 1]! - 1e-9);
      }
      expect(wSums[wSums.length - 1]!, `${tc.name} throttled 100% > Flash-OFF`).toBeGreaterThan(wSums[0]!);

      // 5. Canvas2D fallback (without fillTriangle) in throttled mode: clipped, 0 fillTriangle, 0 dark backing
      const gC2d = new AuditGraphicsSpy(false);
      tc.render(gC2d, true, 1.0, 0.24, 0.2);
      assertVerticesFiniteAndClipped(gC2d, HIGHWAY_CLIP_BOUNDS, `${tc.name} Canvas2D throttled`);
      expect(gC2d.ops.length, `${tc.name} Canvas2D throttled emits ops`).toBeGreaterThan(0);
      expect(gC2d.ops.filter((op) => op.kind === 'fillTriangle')).toHaveLength(0);
      expect(gC2d.ops.filter((op) => op.color === DARK_BACKING_HEX)).toHaveLength(0);
      for (const op of gC2d.ops) {
        expect(op.color, `${tc.name} Canvas2D throttled locked Flash-OFF color`).toBe(tc.lockedOffHex);
        expect(op.alpha, `${tc.name} Canvas2D throttled alpha <= 0.050`).toBeLessThanOrEqual(0.050 + 1e-9);
      }
    }
  });
});
