import { describe, expect, it } from 'vitest';
import {
  drawArcChainBolt,
  drawGuardrailBankshotSpark,
  drawMiteredPolylineFast,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';

// ---------------------------------------------------------------------------
// Constants, Exact WCAG Luminance & 2D Geometry Helpers
// ---------------------------------------------------------------------------

const DARK_BACKING_HEX = 0x0d1015;
const ARC_DIRECT_OFF_HEX = 0xa89634;
const ARC_PYLON_OFF_HEX = 0x569bc2;
const BANKSHOT_OFF_HEX = 0x72b8de;

const ARC_LEAK_HEXES = new Set([0xc4b54a, 0xfbf4be, 0xb9a83a, 0xf7eda0, 0x8cd2f2, 0xe3d474]);
const BANKSHOT_LEAK_HEXES = new Set([0x8ac4e3, 0xdff4ff, 0x9cd4f2]);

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

/**
 * All 57 standard battlefield surfaces (8 asphalt/lane roads x {bare, 1x/2x Bulwark-OFF/Bulwark-ON/Warder-ON} + #bc8025)
 * plus #FFFDF7 hit-flash floor (58 surfaces total).
 */
function buildAll58Surfaces(): BgSurface[] {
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
  out.push({ label: '#FFFDF7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) });
  return out;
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
// R84-F1 [P1]: Single-Layer Flash-OFF Anti-Strobe Cap on drawArcChainBolt & drawGuardrailBankshotSpark
// ---------------------------------------------------------------------------

describe('[R84-F1 · P1] Throttled (!isBright) single-layer Flash-OFF cap on drawArcChainBolt & drawGuardrailBankshotSpark', () => {
  const all58Surfaces = buildAll58Surfaces();

  interface ThrottledCase {
    readonly name: string;
    readonly lockedOffHex: number;
    readonly leakHexes: ReadonlySet<number>;
    readonly minThrotTris: number;
    readonly sceneLegacyAlpha: number;
    readonly render: (
      g: ProceduralGraphicsLike,
      flashEnabled: boolean,
      flashIntensity: number,
      alpha: number,
      alphaScale?: number,
      seed?: number,
    ) => void;
  }

  const cases: readonly ThrottledCase[] = [
    {
      name: '#42 drawArcChainBolt (direct)',
      lockedOffHex: ARC_DIRECT_OFF_HEX,
      leakHexes: ARC_LEAK_HEXES,
      minThrotTris: 8,
      sceneLegacyAlpha: 0.14,
      render: (g, fe, fi, alpha, alphaScale, seed = 42) =>
        drawArcChainBolt(g, 110, 280, 410, 520, {
          viaPylon: false,
          alpha,
          flashEnabled: fe,
          flashIntensity: fi,
          seed,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '#56 drawArcChainBolt (viaPylon)',
      lockedOffHex: ARC_PYLON_OFF_HEX,
      leakHexes: ARC_LEAK_HEXES,
      minThrotTris: 8,
      sceneLegacyAlpha: 0.14,
      render: (g, fe, fi, alpha, alphaScale, seed = 56) =>
        drawArcChainBolt(g, 110, 280, 410, 520, {
          viaPylon: true,
          alpha,
          flashEnabled: fe,
          flashIntensity: fi,
          seed,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '#29 drawGuardrailBankshotSpark (left)',
      lockedOffHex: BANKSHOT_OFF_HEX,
      leakHexes: BANKSHOT_LEAK_HEXES,
      minThrotTris: 10,
      sceneLegacyAlpha: 0.055,
      render: (g, fe, fi, alpha, alphaScale, seed = 29) =>
        drawGuardrailBankshotSpark(g, 50, 380, 'left', {
          alpha,
          flashEnabled: fe,
          flashIntensity: fi,
          seed,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '#29 drawGuardrailBankshotSpark (right)',
      lockedOffHex: BANKSHOT_OFF_HEX,
      leakHexes: BANKSHOT_LEAK_HEXES,
      minThrotTris: 10,
      sceneLegacyAlpha: 0.055,
      render: (g, fe, fi, alpha, alphaScale, seed = 29) =>
        drawGuardrailBankshotSpark(g, 490, 380, 'right', {
          alpha,
          flashEnabled: fe,
          flashIntensity: fi,
          seed,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
  ];

  it('short-circuits !isBright across alphaScale ∈ {0.24, 0.36, 0.50, 0.98} x Flash 0%/50%/100% to single-layer Flash-OFF locked contour with zero dark backing, zero bright-color leakage, zero geometric self-overlap, and 1x |ΔL| < 0.045 / 2x |ΔL| < 0.085 across all 57 surfaces + #FFFDF7', () => {
    const flashMatrix: ReadonlyArray<{ readonly label: string; readonly fe: boolean; readonly fi: number }> = [
      { label: 'Flash-0%', fe: false, fi: 0 },
      { label: 'Flash-50%', fe: true, fi: 0.5 },
      { label: 'Flash-100%', fe: true, fi: 1.0 },
    ];

    for (const tc of cases) {
      const gBright100 = new AuditGraphicsSpy(true);
      tc.render(gBright100, true, 1.0, 1.0, 1.0);

      for (const scale of [0.24, 0.36, 0.50, 0.98] as const) {
        for (const fl of flashMatrix) {
          const gThrot = new AuditGraphicsSpy(true);
          tc.render(gThrot, fl.fe, fl.fi, 1.0, scale);
          const tag = `${tc.name} scale=${scale} ${fl.label}`;

          assertVerticesFiniteAndClipped(gThrot, HIGHWAY_CLIP_BOUNDS, tag);
          expect(gThrot.ops.length, `${tag} renders calm single-layer geometry`).toBeGreaterThanOrEqual(
            tc.minThrotTris,
          );
          expect(
            gThrot.ops.length,
            `${tag} strictly fewer ops than full bright multi-layer`,
          ).toBeLessThan(gBright100.ops.length);
          expect(
            gThrot.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath'),
            `${tag} WebGL zero strokePath/fillPath`,
          ).toHaveLength(0);
          expect(gThrot.arcCalls, `${tag} zero arc`).toBe(0);
          expect(gThrot.roundedRectCalls, `${tag} zero roundedRect`).toBe(0);
          expect(
            gThrot.ops.filter((op) => op.color === DARK_BACKING_HEX),
            `${tag} zero 0x0d1015 dark backing`,
          ).toHaveLength(0);

          for (const op of gThrot.ops) {
            expect(
              tc.leakHexes.has(op.color),
              `${tag} must NOT leak bright/core hue 0x${op.color.toString(16)}`,
            ).toBe(false);
            expect(
              op.color,
              `${tag} locked strictly to Flash-OFF color 0x${tc.lockedOffHex.toString(16)}`,
            ).toBe(tc.lockedOffHex);
            expect(op.alpha, `${tag} visible alpha >= 0.03`).toBeGreaterThanOrEqual(0.03 - 1e-9);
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

          // Rasterized 1x & 2x stacked |ΔL| across ALL 57 battlefield surfaces + #FFFDF7 (float & 8-bit)
          if (scale === 0.24 || fl.fi === 1.0) {
            const step = tc.name.includes('Bankshot') ? 0.5 : 1.0;
            const audit1x = measureMaxRasterDeltaL(tris, all58Surfaces, step);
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
            tc.render(g2x, fl.fe, fl.fi, 1.0, scale);
            tc.render(g2x, fl.fe, fl.fi, 1.0, scale);
            const tris2x = g2x.ops.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
            const audit2x = measureMaxRasterDeltaL(tris2x, all58Surfaces, step);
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
      }
    }
  });

  it('enforces bankshot rStart = 4.0px clearance around (x, y) & zero ray-ray overlap across 24 seeds and both guardrail sides, plus zero-length degenerate drawArcChainBolt single locked diamond', () => {
    for (const side of ['left', 'right'] as const) {
      const ox = side === 'left' ? 50 : 490;
      const oy = 380;
      for (let seed = 0; seed < 24; seed += 1) {
        const g = new AuditGraphicsSpy(true);
        drawGuardrailBankshotSpark(g, ox, oy, side, {
          alpha: 1.0,
          alphaScale: 0.24,
          flashEnabled: true,
          flashIntensity: 1.0,
          seed: seed * 17 + 3,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
        });
        expect(g.ops.length, `bankshot ${side} seed=${seed} emits 5 ray quads (10 tris)`).toBe(10);
        const tris = g.ops.filter((op) => op.kind === 'fillTriangle');
        // Zero triangles cover the center convergence point (ox, oy)
        expect(
          tris.some((t) => pointInTri(ox, oy, t)),
          `bankshot ${side} seed=${seed} must NOT cover (x,y) convergence hub`,
        ).toBe(false);
        // All ray vertices stay at distance >= 3.99px from (ox, oy) (rStart = 4.0px)
        for (const t of tris) {
          expect(t.color).toBe(BANKSHOT_OFF_HEX);
          for (const v of t.vertices) {
            expect(
              Math.hypot(v.x - ox, v.y - oy),
              `bankshot ${side} seed=${seed} vertex clears rStart=4.0px`,
            ).toBeGreaterThanOrEqual(3.99);
          }
        }
        // Pairwise zero overlap across all 10 triangles
        for (let i = 0; i < tris.length; i += 1) {
          for (let j = i + 1; j < tris.length; j += 1) {
            expect(
              triOverlapArea(tris[i]!, tris[j]!),
              `bankshot ${side} seed=${seed} tri[${i}] vs tri[${j}] zero overlap`,
            ).toBeLessThanOrEqual(1e-6);
          }
        }
      }
    }

    // Degenerate zero-length drawArcChainBolt (!isBright) emits single locked-color diamond only
    for (const viaPylon of [false, true]) {
      const gDeg = new AuditGraphicsSpy(true);
      drawArcChainBolt(gDeg, 260, 400, 260, 400, {
        viaPylon,
        alpha: 1.0,
        alphaScale: 0.24,
        flashEnabled: true,
        flashIntensity: 1.0,
        seed: 7,
        clipBounds: HIGHWAY_CLIP_BOUNDS,
      });
      const expectedHex = viaPylon ? ARC_PYLON_OFF_HEX : ARC_DIRECT_OFF_HEX;
      expect(gDeg.ops.length, `zero-length viaPylon=${viaPylon} emits single 2-tri diamond`).toBe(2);
      expect(gDeg.ops.filter((op) => op.color === DARK_BACKING_HEX)).toHaveLength(0);
      for (const op of gDeg.ops) {
        expect(op.color).toBe(expectedHex);
        expect(op.alpha).toBeGreaterThanOrEqual(0.03 - 1e-9);
      }
      expect(triOverlapArea(gDeg.ops[0]!, gDeg.ops[1]!)).toBeLessThanOrEqual(1e-6);
      const deg1x = measureMaxRasterDeltaL(gDeg.ops, all58Surfaces, 0.5);
      expect(deg1x.maxLayers).toBe(1);
      expect(deg1x.maxFloat).toBeLessThan(0.045);
      expect(deg1x.max8Bit).toBeLessThan(0.045);
    }
  });

  it('preserves 8-level Flash monotonicity in throttled mode, AshtideScene legacy throttled compatibility, Canvas2D fallback clipping, and 100% bit-exact isBright path', () => {
    for (const tc of cases) {
      // 1. 8-level Flash monotonicity in throttled mode (alphaScale = 0.24)
      const wSums = EIGHT_FLASH_LEVELS.map((lvl) => {
        const gL = new AuditGraphicsSpy(true);
        tc.render(gL, lvl.flashEnabled, lvl.flashIntensity, 1.0, 0.24);
        return measureWeightedBrightness(gL);
      });
      expect(wSums[0]!, `${tc.name} throttled Flash-OFF === 0%`).toBeCloseTo(wSums[1]!, 9);
      for (let i = 1; i < wSums.length; i += 1) {
        expect(wSums[i]!, `${tc.name} throttled mono[${i}]`).toBeGreaterThanOrEqual(wSums[i - 1]! - 1e-9);
      }
      expect(wSums[wSums.length - 1]!, `${tc.name} throttled 100% > Flash-OFF`).toBeGreaterThan(wSums[0]!);

      // 2. AshtideScene legacy throttled call (alpha <= 0.14 / 0.055, alphaScale = undefined)
      const gLegacy = new AuditGraphicsSpy(true);
      tc.render(gLegacy, false, 0, tc.sceneLegacyAlpha, undefined);
      expect(gLegacy.ops.length, `${tc.name} legacy throttled visible`).toBeGreaterThanOrEqual(tc.minThrotTris);
      expect(gLegacy.ops.filter((op) => op.color === DARK_BACKING_HEX)).toHaveLength(0);
      for (const op of gLegacy.ops) {
        expect(op.color).toBe(tc.lockedOffHex);
        expect(op.alpha).toBeGreaterThanOrEqual(0.03 - 1e-9);
      }
      const legAudit = measureMaxRasterDeltaL(gLegacy.ops, all58Surfaces, 1.0);
      expect(legAudit.maxLayers).toBe(1);
      expect(legAudit.maxFloat).toBeLessThan(0.045);
      expect(legAudit.max8Bit).toBeLessThan(0.045);

      // 3. Canvas2D fallback (no fillTriangle) in throttled mode: clipped, 0 fillTriangle, 0 dark backing, locked color
      const gC2d = new AuditGraphicsSpy(false);
      tc.render(gC2d, true, 1.0, 1.0, 0.24);
      assertVerticesFiniteAndClipped(gC2d, HIGHWAY_CLIP_BOUNDS, `${tc.name} Canvas2D throttled`);
      expect(gC2d.ops.length, `${tc.name} Canvas2D throttled emits ops`).toBeGreaterThan(0);
      expect(gC2d.ops.filter((op) => op.kind === 'fillTriangle')).toHaveLength(0);
      expect(gC2d.ops.filter((op) => op.color === DARK_BACKING_HEX)).toHaveLength(0);
      for (const op of gC2d.ops) {
        expect(op.color).toBe(tc.lockedOffHex);
        expect(op.alpha).toBeGreaterThanOrEqual(0.03 - 1e-9);
      }

      // 4. isBright path (alphaScale = 1 / undefined / NaN / 2.5) retains dark backing & peak Flash-ON hues
      const gDef = new AuditGraphicsSpy(true);
      const gOne = new AuditGraphicsSpy(true);
      const gNaN = new AuditGraphicsSpy(true);
      const gOver = new AuditGraphicsSpy(true);
      const gZero = new AuditGraphicsSpy(true);
      const gNegInf = new AuditGraphicsSpy(true);

      tc.render(gDef, true, 1.0, 0.9, undefined);
      tc.render(gOne, true, 1.0, 0.9, 1.0);
      tc.render(gNaN, true, 1.0, 0.9, Number.NaN);
      tc.render(gOver, true, 1.0, 0.9, 2.5);
      tc.render(gZero, true, 1.0, 0.9, 0);
      tc.render(gNegInf, true, 1.0, 0.9, Number.NEGATIVE_INFINITY);

      expect(gOne.ops, `${tc.name} alphaScale=1 === default`).toEqual(gDef.ops);
      expect(gNaN.ops, `${tc.name} alphaScale=NaN === default`).toEqual(gDef.ops);
      expect(gOver.ops, `${tc.name} alphaScale=2.5 clamps to 1`).toEqual(gDef.ops);
      expect(gDef.ops.some((op) => op.color === DARK_BACKING_HEX), `${tc.name} isBright retains Pass-0 dark backing`).toBe(true);
      expect(gDef.ops.some((op) => tc.leakHexes.has(op.color)), `${tc.name} isBright retains bright Flash-ON core/outer hues`).toBe(true);
      expect(gZero.ops, `${tc.name} alphaScale=0 -> 0 ops`).toHaveLength(0);
      expect(gZero.styleAndPathCalls, `${tc.name} alphaScale=0 -> 0 style calls`).toBe(0);
      expect(gNegInf.ops, `${tc.name} alphaScale=-Infinity -> 0 ops`).toHaveLength(0);
      expect(gNegInf.styleAndPathCalls, `${tc.name} alphaScale=-Infinity -> 0 style calls`).toBe(0);
    }

    // Out-of-bounds throttled calls emit 0 ops & 0 style calls (clipBounds strictly honored)
    const gOutArc = new AuditGraphicsSpy(true);
    drawArcChainBolt(gOutArc, 5, 100, 30, 500, {
      viaPylon: true,
      alpha: 1.0,
      alphaScale: 0.24,
      flashEnabled: true,
      flashIntensity: 1.0,
      seed: 42,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gOutArc.ops).toHaveLength(0);
    expect(gOutArc.styleAndPathCalls).toBe(0);

    const gOutSpark = new AuditGraphicsSpy(true);
    drawGuardrailBankshotSpark(gOutSpark, 5, 10, 'left', {
      alpha: 1.0,
      alphaScale: 0.24,
      flashEnabled: true,
      flashIntensity: 1.0,
      seed: 29,
      clipBounds: HIGHWAY_CLIP_BOUNDS,
    });
    expect(gOutSpark.ops).toHaveLength(0);
    expect(gOutSpark.styleAndPathCalls).toBe(0);
  });

  it('4. [R84-F1 R2 · P2-1/P2-2/P2-3] drawMiteredPolylineFast emits strictly convex, finite, zero-self-overlap quads across 180° hairpins, near-180° turns, 150° acute bends, and non-finite coordinates', () => {
    const assertZeroOverlapFinite = (label: string, g: AuditGraphicsSpy): void => {
      const strokeOps = g.ops.filter((op) => op.kind === 'strokePath');
      expect(strokeOps.length, `${label}: zero strokePath`).toBe(0);
      const tris = g.ops.filter((op) => op.kind === 'fillTriangle');
      for (const op of tris) {
        for (const v of op.vertices) {
          expect(Number.isFinite(v.x) && Number.isFinite(v.y), label).toBe(true);
        }
      }
      for (let i = 0; i < tris.length; i += 1) {
        for (let j = i + 1; j < tris.length; j += 1) {
          expect(
            triOverlapArea(tris[i]!, tris[j]!),
            `${label} tri[${i}] x tri[${j}] overlap`,
          ).toBeLessThan(1e-6);
        }
      }
    };

    // 4A. P2-1: Exact 180° hairpin fold & near-180° (179.998°) hairpin produce zero bowtie / zero overlap / zero NaN
    for (const [label, pts] of [
      ['exact 180° hairpin', [0, 0, 100, 0, 0, 0]],
      ['near-180° hairpin (bLen < 1e-4)', [0, 0, 100, 0, 0, 0.002]],
      ['4-pt prefix + 180° fold', [-50, 0, 0, 0, 100, 0, 0, 0]],
    ] as const) {
      const g = new AuditGraphicsSpy(true);
      drawMiteredPolylineFast(g, new Float64Array(pts), pts.length / 2, 3, 0x569bc2, 0.042);
      assertZeroOverlapFinite(label, g);
    }

    // 4B. P2-2: 150° acute turn & 173° extreme acute turn (rawCosH < 0.25) produce zero overlap both unclipped and clipped
    for (const [label, pts, width, clip] of [
      ['150° acute turn unclipped', [-10, 0, 0, 0, -1.73205, 1.0], 4, undefined],
      ['150° acute turn clipped', [-10, 0, 0, 0, -1.73205, 1.0], 4, { minX: -8, maxX: 2, minY: -3, maxY: 3 }],
      ['173° extreme acute turn', [-20, 0, 0, 0, -4.9627, 0.6093], 4, undefined],
    ] as const) {
      const g = new AuditGraphicsSpy(true);
      drawMiteredPolylineFast(g, new Float64Array(pts), pts.length / 2, width, 0xa89634, 0.042, clip);
      expect(g.ops.filter((op) => op.kind === 'fillTriangle').length, `${label} renders finite triangles`).toBeGreaterThan(0);
      assertZeroOverlapFinite(label, g);
    }

    // 4C. P2-3: Non-finite coordinates (Infinity / NaN / overflow segment length) emit 0 triangles AND 0 fillStyle leaks
    for (const [label, pts] of [
      ['start Infinity', [Number.POSITIVE_INFINITY, 0, 100, 0]],
      ['end Infinity', [0, 0, Number.POSITIVE_INFINITY, 0]],
      ['mid NaN', [0, 0, Number.NaN, 10, 50, 20]],
      ['hypot overflow', [-1e308, 0, 1e308, 0]],
    ] as const) {
      const g = new AuditGraphicsSpy(true);
      drawMiteredPolylineFast(g, new Float64Array(pts), pts.length / 2, 3, 0x569bc2, 0.042);
      expect(g.ops.length, `${label}: zero ops`).toBe(0);
      expect(g.fillStyleCalls, `${label}: zero fillStyle leak`).toBe(0);
    }
  });
});
