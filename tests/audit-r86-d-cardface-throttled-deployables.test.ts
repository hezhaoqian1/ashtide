import { describe, expect, it } from 'vitest';
import {
  drawBulwarkSlamRing,
  drawCapacitorStrikeBolt,
  drawChokeBoreFocusCones,
  drawClusterCinderletMine,
  drawConcussionShockRing,
  drawCryoInversionHalo,
  drawEmberDetonationBurst,
  drawEmergencyBulkheadShutter,
  drawFuelAirDetonation,
  drawFurnaceOverpressureBlast,
  drawQuenchCryoCone,
  drawResonanceCraterFx,
  drawShredResonanceArc,
  drawSlagBleedHeatBand,
  drawSlagContagionLinkBurst,
  drawTerminalExecutionSlash,
  drawTrenchBaffleSpikePulse,
  drawVacuumSlipstreamLane,
  drawWeldDroneUnit,
  drawWorldDeployable,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
  type WorldDeployableDrawInput,
} from '../src/render/cardFaceVisuals.ts';

// ---------------------------------------------------------------------------
// Constants, Exact WCAG Luminance / Contrast & 2D Geometry Helpers
// ---------------------------------------------------------------------------

const DARK_BACKING_HEX = 0x0d1015;
const PAD_CONCRETE_HEX = 0x282d35;
const PAD_BORDER_HEX = 0x758192;
const AMMO_TRAY_HEX = 0x141820;
const AMMO_EMPTY_LIFTED_HEX = 0x748296;
const AMMO_EMPTY_LEGACY_HEX = 0x3b4452;
const PYLON_TRACK_LIFTED_HEX = 0x6a7485;
const PYLON_TRACK_LEGACY_HEX = 0x2a2f38;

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

/**
 * Full 58-surface audit matrix: all 57 standard battlefield surfaces
 * (8 road shades x {bare, 1x/2x Bulwark-OFF/Bulwark-ON/Warder-ON} + #bc8025)
 * plus #FFFDF7 hit-flash enemy surface.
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

function buildDeployableContrastSurfaces(): BgSurface[] {
  const bulwarkOn = unpackHex(0x67e8f9);
  const warderOn = unpackHex(0x2dd4bf);
  const b2F = blendFloat(bulwarkOn, 0.14, blendFloat(bulwarkOn, 0.14, unpackHex(0x4e5460)));
  const b28 = blend8Bit(bulwarkOn, 0.14, blend8Bit(bulwarkOn, 0.14, unpackHex(0x4e5460)));
  const w2F = blendFloat(warderOn, 0.14, blendFloat(warderOn, 0.14, unpackHex(0x4e5460)));
  const w28 = blend8Bit(warderOn, 0.14, blend8Bit(warderOn, 0.14, unpackHex(0x4e5460)));
  return [
    { label: '#181c23', f: unpackHex(0x181c23), b8: unpackHex(0x181c23) },
    { label: '#22262e', f: unpackHex(0x22262e), b8: unpackHex(0x22262e) },
    { label: '#464b56', f: unpackHex(0x464b56), b8: unpackHex(0x464b56) },
    { label: '#4e5460', f: unpackHex(0x4e5460), b8: unpackHex(0x4e5460) },
    { label: '#bc8025', f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
    { label: '2xBulwark-ON/#4e5460', f: b2F, b8: b28 },
    { label: '2xWarder-ON/#4e5460', f: w2F, b8: w28 },
    { label: '#FFFDF7', f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) },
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
  step = 1.5,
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
// 1. R86-F2 [P1]: All 19 remaining !isBright throttled combat VFX caps on 58 surfaces (incl. #FFFDF7)
// ---------------------------------------------------------------------------

describe('[R86-F2 · P1] All 19 remaining !isBright throttled combat VFX cap 1x |ΔL| < 0.045 & 2x |ΔL| < 0.085 across all 57 surfaces + #FFFDF7', () => {
  const all58Surfaces = buildAll58Surfaces();

  interface ThrottledVfxSpec {
    readonly name: string;
    readonly maxAlphaCap: number;
    readonly render: (
      g: ProceduralGraphicsLike,
      flashEnabled: boolean,
      flashIntensity: number,
      alphaScale?: number,
    ) => void;
  }

  const all19Specs: readonly ThrottledVfxSpec[] = [
    {
      name: '1a. #35 drawConcussionShockRing (directional cone)',
      maxAlphaCap: 0.050,
      render: (g, fe, fi, alphaScale) =>
        drawConcussionShockRing(g, 270, 420, 72, 0, {
          angle: -Math.PI * 0.5,
          flashEnabled: fe,
          flashIntensity: fi,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '1b. #35 drawConcussionShockRing (full ring)',
      maxAlphaCap: 0.050,
      render: (g, fe, fi, alphaScale) =>
        drawConcussionShockRing(g, 270, 420, 72, 0, {
          flashEnabled: fe,
          flashIntensity: fi,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '2. #36 drawEmberDetonationBurst',
      maxAlphaCap: 0.050,
      render: (g, fe, fi, alphaScale) =>
        drawEmberDetonationBurst(g, 270, 420, 58, 4, 0, {
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 36,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '3. #23 drawQuenchCryoCone',
      maxAlphaCap: 0.054,
      render: (g, fe, fi, alphaScale) =>
        drawQuenchCryoCone(g, 270, 760, -Math.PI * 0.5, 180, Math.PI / 14, 0, {
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 23,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '4. #37 drawFuelAirDetonation',
      maxAlphaCap: 0.048,
      render: (g, fe, fi, alphaScale) =>
        drawFuelAirDetonation(g, 270, 420, 88, 0, {
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 37,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '5. #50 drawBulwarkSlamRing',
      maxAlphaCap: 0.054,
      render: (g, fe, fi, alphaScale) =>
        drawBulwarkSlamRing(g, 270, 790, 140, 0, {
          flashEnabled: fe,
          flashIntensity: fi,
          clipBounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '6a. #24 drawFurnaceOverpressureBlast (stacks=1)',
      maxAlphaCap: 0.044,
      render: (g, fe, fi, alphaScale) =>
        drawFurnaceOverpressureBlast(g, {
          x: 270,
          y: 420,
          radiusPx: 74,
          stacks: 1,
          progress: 0,
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 24,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '6b. #24 drawFurnaceOverpressureBlast (stacks=5)',
      maxAlphaCap: 0.044,
      render: (g, fe, fi, alphaScale) =>
        drawFurnaceOverpressureBlast(g, {
          x: 270,
          y: 420,
          radiusPx: 74,
          stacks: 5,
          progress: 0,
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 24,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '7. #30 drawVacuumSlipstreamLane',
      maxAlphaCap: 0.054,
      render: (g, fe, fi, alphaScale) =>
        drawVacuumSlipstreamLane(g, {
          x0: 210,
          y0: 260,
          x1: 330,
          y1: 520,
          halfWidthPx: 24,
          remainingRatio: 1,
          timeSec: 0.25,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '8a. #38 drawResonanceCraterFx (anchor, stacks=1)',
      maxAlphaCap: 0.052,
      render: (g, fe, fi, alphaScale) =>
        drawResonanceCraterFx(g, {
          x: 270,
          y: 420,
          radiusPx: 48,
          mode: 'anchor',
          stacks: 1,
          progress: 0,
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 38,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '8b. #38 drawResonanceCraterFx (detonate, stacks=3)',
      maxAlphaCap: 0.052,
      render: (g, fe, fi, alphaScale) =>
        drawResonanceCraterFx(g, {
          x: 270,
          y: 420,
          radiusPx: 76,
          mode: 'detonate',
          stacks: 3,
          progress: 0,
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 38,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '9. #44 drawCapacitorStrikeBolt',
      maxAlphaCap: 0.056,
      render: (g, fe, fi, alphaScale) =>
        drawCapacitorStrikeBolt(g, {
          x: 270,
          y: 420,
          topY: 180,
          groundRadiusPx: 30,
          progress: 0,
          flashEnabled: fe,
          flashIntensity: fi,
          seed: 44,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '10. #26 drawCryoInversionHalo',
      maxAlphaCap: 0.056,
      render: (g, fe, fi, alphaScale) =>
        drawCryoInversionHalo(g, {
          x: 270,
          y: 740,
          radiusPx: 38,
          activeRatio: 1,
          timeSec: 0.25,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '11a. #33 drawTerminalExecutionSlash (standard)',
      maxAlphaCap: 0.048,
      render: (g, fe, fi, alphaScale) =>
        drawTerminalExecutionSlash(g, {
          x: 270,
          y: 420,
          radiusPx: 38,
          angleRad: -Math.PI * 0.5,
          progress: 0,
          refunded: false,
          seed: 33,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '11b. #33 drawTerminalExecutionSlash (refunded)',
      maxAlphaCap: 0.048,
      render: (g, fe, fi, alphaScale) =>
        drawTerminalExecutionSlash(g, {
          x: 270,
          y: 420,
          radiusPx: 38,
          angleRad: -Math.PI * 0.5,
          progress: 0,
          refunded: true,
          seed: 33,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '12a. #39 drawClusterCinderletMine (armed)',
      maxAlphaCap: 0.044,
      render: (g, fe, fi, alphaScale) =>
        drawClusterCinderletMine(g, {
          x: 270,
          y: 420,
          radiusPx: 26,
          mode: 'armed',
          fuseRatio: 0,
          progress: 0,
          seed: 39,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '12b. #39 drawClusterCinderletMine (detonate)',
      maxAlphaCap: 0.044,
      render: (g, fe, fi, alphaScale) =>
        drawClusterCinderletMine(g, {
          x: 270,
          y: 420,
          radiusPx: 54,
          mode: 'detonate',
          fuseRatio: 1,
          progress: 0,
          seed: 39,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '13. #52 drawTrenchBaffleSpikePulse',
      maxAlphaCap: 0.056,
      render: (g, fe, fi, alphaScale) =>
        drawTrenchBaffleSpikePulse(g, {
          x: 270,
          y: 780,
          radiusPx: 92,
          progress: 0,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '14. #59 drawWeldDroneUnit (pulsing)',
      maxAlphaCap: 0.056,
      render: (g, fe, fi, alphaScale) =>
        drawWeldDroneUnit(g, {
          x: 210,
          y: 710,
          targetX: 270,
          targetY: 770,
          radiusPx: 14,
          weldPulse: 1,
          tier0Boosted: true,
          timeSec: 0.2,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '15a. #25 drawSlagBleedHeatBand (heat=0)',
      maxAlphaCap: 0.056,
      render: (g, fe, fi, alphaScale) =>
        drawSlagBleedHeatBand(g, {
          leftX: 120,
          rightX: 420,
          defenseY: 780,
          bandDepthPx: 64,
          ventProgress: 1,
          heatRatio: 0,
          timeSec: 0.2,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '15b. #25 drawSlagBleedHeatBand (heat=1)',
      maxAlphaCap: 0.056,
      render: (g, fe, fi, alphaScale) =>
        drawSlagBleedHeatBand(g, {
          leftX: 120,
          rightX: 420,
          defenseY: 780,
          bandDepthPx: 64,
          ventProgress: 1,
          heatRatio: 1,
          timeSec: 0.2,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '16. #32 drawChokeBoreFocusCones',
      maxAlphaCap: 0.054,
      render: (g, fe, fi, alphaScale) =>
        drawChokeBoreFocusCones(g, {
          x: 270,
          y: 760,
          aimAngle: -Math.PI * 0.5,
          rangePx: 180,
          halfAngleRad: 0.14,
          focusRatio: 1,
          timeSec: 0.2,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '17. #45 drawSlagContagionLinkBurst',
      maxAlphaCap: 0.056,
      render: (g, fe, fi, alphaScale) =>
        drawSlagContagionLinkBurst(g, {
          x: 270,
          y: 420,
          radiusPx: 92,
          progress: 0,
          targets: [
            { x: 210, y: 360 },
            { x: 330, y: 380 },
          ],
          seed: 45,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '18a. #46 drawShredResonanceArc (shred=0)',
      maxAlphaCap: 0.054,
      render: (g, fe, fi, alphaScale) =>
        drawShredResonanceArc(g, {
          fromX: 190,
          fromY: 360,
          toX: 350,
          toY: 460,
          shredRatio: 0,
          progress: 0,
          impactRadiusPx: 18,
          seed: 46,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '18b. #46 drawShredResonanceArc (shred=1)',
      maxAlphaCap: 0.054,
      render: (g, fe, fi, alphaScale) =>
        drawShredResonanceArc(g, {
          fromX: 190,
          fromY: 360,
          toX: 350,
          toY: 460,
          shredRatio: 1,
          progress: 0,
          impactRadiusPx: 18,
          seed: 46,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
    {
      name: '19. #53 drawEmergencyBulkheadShutter',
      maxAlphaCap: 0.056,
      render: (g, fe, fi, alphaScale) =>
        drawEmergencyBulkheadShutter(g, {
          leftX: 100,
          rightX: 440,
          y: 800,
          heightPx: 26,
          active: true,
          remainingRatio: 1,
          timeSec: 0.2,
          flashEnabled: fe,
          flashIntensity: fi,
          bounds: HIGHWAY_CLIP_BOUNDS,
          ...(alphaScale !== undefined ? { alphaScale } : {}),
        }),
    },
  ];

  it('locks all 19 combat VFX throttled (!isBright) branches to Flash-OFF color, zero dark backing, zero self-overlap, alpha in (0.025, 0.056], and 1x |ΔL| < 0.045 / 2x |ΔL| < 0.085 across all 57 surfaces + #FFFDF7 (float & 8-bit)', () => {
    for (const spec of all19Specs) {
      const gBright = new AuditGraphicsSpy(true);
      const gOff = new AuditGraphicsSpy(true);
      spec.render(gBright, true, 1.0, 1.0);
      spec.render(gOff, false, 0, 0.24);
      const offColorSet = new Set(gOff.ops.map((op) => op.color));

      expect(gOff.ops.length, `${spec.name} throttled Flash-OFF renders visible ops`).toBeGreaterThan(0);
      expect(
        gBright.ops.some((op) => op.color === DARK_BACKING_HEX),
        `${spec.name} bright alphaScale=1 retains Pass-0 dark backing`,
      ).toBe(true);

      for (const scale of [0.24, 0.36, 0.50, 0.98] as const) {
        const gThrot = new AuditGraphicsSpy(true);
        spec.render(gThrot, true, 1.0, scale);
        const tag = `${spec.name} scale=${scale} Flash=100%`;

        assertVerticesFiniteAndClipped(gThrot, HIGHWAY_CLIP_BOUNDS, tag);
        expect(gThrot.ops.length, `${tag} renders calm contour`).toBeGreaterThan(0);
        expect(gThrot.ops.length, `${tag} strictly fewer ops than bright multi-layer`).toBeLessThan(
          gBright.ops.length,
        );
        expect(
          gThrot.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath'),
          `${tag} WebGL zero slow-path`,
        ).toHaveLength(0);
        expect(gThrot.arcCalls, `${tag} zero arc`).toBe(0);
        expect(gThrot.roundedRectCalls, `${tag} zero roundedRect`).toBe(0);
        expect(
          gThrot.ops.filter((op) => op.color === DARK_BACKING_HEX),
          `${tag} zero 0x0d1015 dark backing`,
        ).toHaveLength(0);

        for (const op of gThrot.ops) {
          expect(
            offColorSet.has(op.color),
            `${tag} color 0x${op.color.toString(16)} locked to Flash-OFF offColor`,
          ).toBe(true);
          expect(op.alpha, `${tag} subtle visibility > 0.025`).toBeGreaterThan(0.025);
          expect(op.alpha, `${tag} alpha capped <= ${spec.maxAlphaCap}`).toBeLessThanOrEqual(
            spec.maxAlphaCap + 1e-9,
          );
          expect(op.alpha, `${tag} global ceiling <= 0.056`).toBeLessThanOrEqual(0.056 + 1e-9);

          // Analytical single-op 1x & 2x |ΔL| across ALL 58 surfaces (float & 8-bit)
          const fg = unpackHex(op.color);
          for (const surf of all58Surfaces) {
            const baseF = rgbLum(surf.f);
            const base8 = rgbLum(surf.b8);
            const c1F = blendFloat(fg, op.alpha, surf.f);
            const c2F = blendFloat(fg, op.alpha, c1F);
            const c18 = blend8Bit(fg, op.alpha, surf.b8);
            const c28 = blend8Bit(fg, op.alpha, c18);
            expect(
              Math.abs(rgbLum(c1F) - baseF),
              `${tag} 1x float |ΔL| on ${surf.label} < 0.045`,
            ).toBeLessThan(0.045);
            expect(
              Math.abs(rgbLum(c18) - base8),
              `${tag} 1x 8-bit |ΔL| on ${surf.label} < 0.045`,
            ).toBeLessThan(0.045);
            expect(
              Math.abs(rgbLum(c2F) - baseF),
              `${tag} 2x float |ΔL| on ${surf.label} < 0.085`,
            ).toBeLessThan(0.085);
            expect(
              Math.abs(rgbLum(c28) - base8),
              `${tag} 2x 8-bit |ΔL| on ${surf.label} < 0.085`,
            ).toBeLessThan(0.085);
          }
        }

        // Exact pairwise 2D self-overlap & 2D rasterized 1x/2x check at canonical scale=0.24
        if (scale === 0.24) {
          const tris = gThrot.ops.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
          for (let i = 0; i < tris.length; i += 1) {
            for (let j = i + 1; j < tris.length; j += 1) {
              expect(
                triOverlapArea(tris[i]!, tris[j]!),
                `${tag} tri[${i}] vs tri[${j}] zero self-overlap`,
              ).toBeLessThanOrEqual(1e-6);
            }
          }

          const audit1x = measureMaxRasterDeltaL(tris, all58Surfaces, 2.0);
          expect(audit1x.maxLayers, `${tag} 1x raster maxLayers <= 1`).toBeLessThanOrEqual(1);
          expect(
            audit1x.maxFloat,
            `${tag} 1x raster float |ΔL|=${audit1x.maxFloat.toFixed(4)} < 0.045 (${audit1x.worstLabel})`,
          ).toBeLessThan(0.045);
          expect(
            audit1x.max8Bit,
            `${tag} 1x raster 8-bit |ΔL|=${audit1x.max8Bit.toFixed(4)} < 0.045 (${audit1x.worstLabel})`,
          ).toBeLessThan(0.045);

          const g2x = new AuditGraphicsSpy(true);
          spec.render(g2x, true, 1.0, 0.24);
          spec.render(g2x, true, 1.0, 0.24);
          const tris2x = g2x.ops.filter((op) => op.kind === 'fillTriangle' && op.vertices.length === 3);
          const audit2x = measureMaxRasterDeltaL(tris2x, all58Surfaces, 2.0);
          expect(audit2x.maxLayers, `${tag} 2x raster maxLayers <= 2`).toBeLessThanOrEqual(2);
          expect(
            audit2x.maxFloat,
            `${tag} 2x raster float |ΔL|=${audit2x.maxFloat.toFixed(4)} < 0.085 (${audit2x.worstLabel})`,
          ).toBeLessThan(0.085);
          expect(
            audit2x.max8Bit,
            `${tag} 2x raster 8-bit |ΔL|=${audit2x.max8Bit.toFixed(4)} < 0.085 (${audit2x.worstLabel})`,
          ).toBeLessThan(0.085);
        }
      }

      // Flash-OFF subtle visibility > 0.025 + 8-level Flash monotonicity in throttled mode
      for (const op of gOff.ops) {
        expect(op.alpha, `${spec.name} Flash-OFF alpha > 0.025`).toBeGreaterThan(0.025);
      }
      const wSums = EIGHT_FLASH_LEVELS.map((lvl) => {
        const gL = new AuditGraphicsSpy(true);
        spec.render(gL, lvl.flashEnabled, lvl.flashIntensity, 0.24);
        return measureWeightedBrightness(gL);
      });
      expect(wSums[0]!, `${spec.name} throttled Flash-OFF === 0%`).toBeCloseTo(wSums[1]!, 9);
      for (let i = 1; i < wSums.length; i += 1) {
        expect(wSums[i]!, `${spec.name} throttled mono[${i}]`).toBeGreaterThanOrEqual(wSums[i - 1]! - 1e-9);
      }
      expect(wSums[wSums.length - 1]!, `${spec.name} throttled 100% > Flash-OFF`).toBeGreaterThan(wSums[0]!);

      // Canvas2D fallback (without fillTriangle): zero dark backing, locked offColor, capped alpha
      const gC2d = new AuditGraphicsSpy(false);
      spec.render(gC2d, true, 1.0, 0.24);
      assertVerticesFiniteAndClipped(gC2d, HIGHWAY_CLIP_BOUNDS, `${spec.name} Canvas2D`);
      expect(gC2d.ops.length, `${spec.name} Canvas2D emits ops`).toBeGreaterThan(0);
      expect(gC2d.ops.filter((op) => op.kind === 'fillTriangle')).toHaveLength(0);
      expect(gC2d.ops.filter((op) => op.color === DARK_BACKING_HEX)).toHaveLength(0);
      for (const op of gC2d.ops) {
        expect(offColorSet.has(op.color), `${spec.name} Canvas2D locked offColor`).toBe(true);
        expect(op.alpha, `${spec.name} Canvas2D alpha > 0.025`).toBeGreaterThan(0.025);
        expect(op.alpha, `${spec.name} Canvas2D alpha <= ${spec.maxAlphaCap}`).toBeLessThanOrEqual(
          spec.maxAlphaCap + 1e-9,
        );
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 2. R86-F7a [P2]: #55 shoulder_autocannon & #56 arc_pylon WCAG >= 3.05:1 & 2-Pass Backing
// ---------------------------------------------------------------------------

describe('[R86-F7a · P2] #55 shoulder_autocannon empty slot/border backing & #56 arc_pylon outer life track WCAG >= 3.05:1', () => {
  const contrastSurfaces = buildDeployableContrastSurfaces();

  for (const useFastTri of [true, false]) {
    const backendLabel = useFastTri ? 'WebGL (fillTriangle)' : 'Canvas2D fallback (fillPath/strokePath)';

    it(`#55 shoulder_autocannon lifts empty magazine slot to 0x748296 (CR >= 3.55:1 over 0x141820) and backs 0x758192 border with Pass-0 0x0d1015 (+1.6px outer halo, CR >= 3.05:1 across all surfaces incl. #4e5460/#bc8025/#FFFDF7) in ${backendLabel}`, () => {
      const pipWing: WorldDeployableDrawInput = {
        kind: 'shoulder_autocannon',
        x: 34,
        y: 710,
        radius: 14,
        side: -1,
        remainingTicks: -1,
        maxTicks: -1,
        relayCooldownTicks: 0,
        actionCooldownTicks: 0,
        ammoCharges: 2,
        maxAmmoCharges: 4,
      };
      const barWing: WorldDeployableDrawInput = {
        ...pipWing,
        ammoCharges: 5,
        maxAmmoCharges: 10,
      };

      for (const [modeLabel, dep] of [
        ['4-pip', pipWing],
        ['10-bar', barWing],
      ] as const) {
        const g = new AuditGraphicsSpy(useFastTri);
        drawWorldDeployable(g, dep, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 });
        const tag = `#55 ${modeLabel} ${backendLabel}`;

        expect(g.arcCalls, `${tag} zero arc`).toBe(0);
        expect(g.roundedRectCalls, `${tag} zero roundedRect`).toBe(0);
        if (useFastTri) {
          expect(g.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
        }

        // 1. Empty magazine slot color lifted from 0x3b4452 -> 0x748296 with CR >= 3.55:1 over 0x141820 tray
        expect(g.ops.some((op) => op.color === AMMO_EMPTY_LEGACY_HEX), `${tag} zero legacy 0x3b4452`).toBe(false);
        const emptyOps = g.ops.filter((op) => op.kind === 'fillRect' && op.color === AMMO_EMPTY_LIFTED_HEX);
        const trayOps = g.ops.filter((op) => op.kind === 'fillRect' && op.color === AMMO_TRAY_HEX);
        expect(emptyOps.length, `${tag} lifted 0x748296 empty slots present`).toBeGreaterThan(0);
        expect(trayOps.length, `${tag} 0x141820 tray backing present`).toBe(1);
        expect(trayOps[0]!.order, `${tag} tray strictly before empty slots`).toBeLessThan(emptyOps[0]!.order);

        const trayRgb = unpackHex(AMMO_TRAY_HEX);
        const trayOverPadF = blendFloat(trayRgb, trayOps[0]!.alpha, unpackHex(PAD_CONCRETE_HEX));
        const trayOverPad8 = blend8Bit(trayRgb, trayOps[0]!.alpha, unpackHex(PAD_CONCRETE_HEX));
        for (const eop of emptyOps) {
          const eRgb = unpackHex(eop.color);
          expect(
            contrastRatio(blendFloat(eRgb, eop.alpha, trayRgb), trayRgb),
            `${tag} empty slot vs 0x141820 float CR >= 3.55`,
          ).toBeGreaterThanOrEqual(3.55);
          expect(
            contrastRatio(blend8Bit(eRgb, eop.alpha, trayRgb), trayRgb),
            `${tag} empty slot vs 0x141820 8-bit CR >= 3.55`,
          ).toBeGreaterThanOrEqual(3.55);
          expect(
            contrastRatio(blendFloat(eRgb, eop.alpha, trayOverPadF), trayOverPadF),
            `${tag} empty slot vs composited tray float CR >= 3.55`,
          ).toBeGreaterThanOrEqual(3.55);
          expect(
            contrastRatio(blend8Bit(eRgb, eop.alpha, trayOverPad8), trayOverPad8),
            `${tag} empty slot vs composited tray 8-bit CR >= 3.55`,
          ).toBeGreaterThanOrEqual(3.55);
        }

        // 2. Pass-0 0x0d1015 dark backing strictly precedes Pass-1 0x758192 border;
        //    [R89-F5] turret-deck LED bezel 0x0d1015 sits strictly after 0x4a525d housing & strictly before LED foreground
        const darkOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
        const borderOps = g.ops.filter((op) => op.color === PAD_BORDER_HEX);
        const housingOps = g.ops.filter((op) => op.color === 0x4a525d);
        const ledOps = g.ops.filter((op) => op.color === 0x4fa384);
        expect(darkOps.length, `${tag} 0x0d1015 dark backing present`).toBeGreaterThan(0);
        expect(borderOps.length, `${tag} Pass-1 0x758192 border present`).toBeGreaterThan(0);
        expect(housingOps.length, `${tag} 0x4a525d turret housing present`).toBeGreaterThan(0);
        expect(ledOps.length, `${tag} ready LED present`).toBeGreaterThan(0);

        const maxHousingOrder = Math.max(...housingOps.map((op) => op.order));
        const minLedOrder = Math.min(...ledOps.map((op) => op.order));
        const pass0DarkOps = darkOps.filter((op) => op.order < maxHousingOrder);
        const ledBezelOps = darkOps.filter((op) => op.order > maxHousingOrder);
        expect(pass0DarkOps.length, `${tag} Pass-0 outer dark backing present`).toBeGreaterThan(0);
        expect(ledBezelOps.length, `${tag} R89-F5 LED bezel dark backing present`).toBeGreaterThan(0);
        expect(pass0DarkOps.length + ledBezelOps.length, `${tag} no stray 0x0d1015 ops`).toBe(darkOps.length);

        const maxPass0DarkOrder = Math.max(...pass0DarkOps.map((op) => op.order));
        const minBorderOrder = Math.min(...borderOps.map((op) => op.order));
        expect(
          maxPass0DarkOrder,
          `${tag} Pass-0 dark backing (${maxPass0DarkOrder}) strictly precedes Pass-1 border (${minBorderOrder})`,
        ).toBeLessThan(minBorderOrder);
        expect(
          Math.max(...ledBezelOps.map((op) => op.order)),
          `${tag} R89-F5 LED bezel strictly precedes LED foreground (${minLedOrder})`,
        ).toBeLessThan(minLedOrder);

        // Border composited over Pass-0 0x0d1015 achieves CR >= 3.05:1 across all surfaces incl. #4e5460, #bc8025, #FFFDF7
        const darkAlpha = pass0DarkOps[0]!.alpha;
        const borderAlpha = borderOps[0]!.alpha;
        const darkRgb = unpackHex(DARK_BACKING_HEX);
        const borderRgb = unpackHex(PAD_BORDER_HEX);
        for (const surf of contrastSurfaces) {
          const backF = blendFloat(darkRgb, darkAlpha, surf.f);
          const back8 = blend8Bit(darkRgb, darkAlpha, surf.b8);
          const fgF = blendFloat(borderRgb, borderAlpha, backF);
          const fg8 = blend8Bit(borderRgb, borderAlpha, back8);
          expect(
            contrastRatio(fgF, backF),
            `${tag} border vs Pass-0 on ${surf.label} float CR >= 3.05`,
          ).toBeGreaterThanOrEqual(3.05);
          expect(
            contrastRatio(fg8, back8),
            `${tag} border vs Pass-0 on ${surf.label} 8-bit CR >= 3.05`,
          ).toBeGreaterThanOrEqual(3.05);
        }

        // In WebGL, verify 2D pixel coverage: every border centroid sits directly over 0x0d1015 (NOT occluded by 0x282d35)
        // and Pass-0 dark halo extends >= +1.55px outward beyond the border's outer edge on all 8 faces & corners
        if (useFastTri) {
          const padHalf = dep.radius * 0.92;
          const borderOuterR = padHalf + 0.75;
          const haloSampleDist = borderOuterR + 1.55;
          for (const bop of borderOps) {
            const cx = (bop.vertices[0]!.x + bop.vertices[1]!.x + bop.vertices[2]!.x) / 3;
            const cy = (bop.vertices[0]!.y + bop.vertices[1]!.y + bop.vertices[2]!.y) / 3;
            const hitsBefore = g.ops.filter(
              (op) => op.kind === 'fillTriangle' && op.order < bop.order && pointInTri(cx, cy, op),
            );
            expect(
              hitsBefore.some((op) => op.color === DARK_BACKING_HEX),
              `${tag} border centroid (${cx.toFixed(1)},${cy.toFixed(1)}) backed by 0x0d1015`,
            ).toBe(true);
            expect(
              hitsBefore[hitsBefore.length - 1]?.color,
              `${tag} immediate backing directly beneath border centroid must be 0x0d1015 (not 0x282d35)`,
            ).toBe(DARK_BACKING_HEX);
          }

          // Check cardinal +1.55px outer halo beyond border outer edge (padHalf + 0.75 + 1.55)
          const cardinalProbes: ReadonlyArray<readonly [number, number]> = [
            [dep.x + haloSampleDist, dep.y],
            [dep.x - haloSampleDist, dep.y],
            [dep.x, dep.y + haloSampleDist],
            [dep.x, dep.y - haloSampleDist],
          ];
          for (const [px, py] of cardinalProbes) {
            expect(
              pass0DarkOps.some((op) => pointInTri(px, py, op)),
              `${tag} Pass-0 dark halo covers +1.6px outer probe (${px.toFixed(1)},${py.toFixed(1)})`,
            ).toBe(true);
          }
        }
      }
    });

    it(`#56 arc_pylon lifts outer remaining-lifetime track to 0x6a7485 (CR >= 3.2:1 on 0x0d1015, >= 3.05:1 across all surfaces incl. #FFFDF7, strict 2-Pass order & clear charged/uncharged hierarchy) in ${backendLabel}`, () => {
      const midLifePylon: WorldDeployableDrawInput = {
        kind: 'arc_pylon',
        x: 270,
        y: 420,
        radius: 18,
        side: 0,
        remainingTicks: 480,
        maxTicks: 960,
        relayCooldownTicks: 0,
      };
      const lowLifePylon: WorldDeployableDrawInput = {
        ...midLifePylon,
        remainingTicks: 120,
        relayCooldownTicks: 18,
      };

      for (const [stateLabel, dep] of [
        ['mid-life ready', midLifePylon],
        ['low-life cooling', lowLifePylon],
      ] as const) {
        const g = new AuditGraphicsSpy(useFastTri);
        drawWorldDeployable(g, dep, { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0 });
        const tag = `#56 ${stateLabel} ${backendLabel}`;

        expect(g.arcCalls, `${tag} zero arc`).toBe(0);
        expect(g.roundedRectCalls, `${tag} zero roundedRect`).toBe(0);
        if (useFastTri) {
          expect(g.ops.filter((op) => op.kind === 'strokePath' || op.kind === 'fillPath')).toHaveLength(0);
        }

        // Legacy dim 0x2a2f38 track eliminated; lifted 0x6a7485 track present
        expect(g.ops.some((op) => op.color === PYLON_TRACK_LEGACY_HEX), `${tag} zero legacy 0x2a2f38`).toBe(false);
        const darkOps = g.ops.filter((op) => op.color === DARK_BACKING_HEX);
        const trackOps = g.ops.filter((op) => op.color === PYLON_TRACK_LIFTED_HEX);
        const arcColor = dep.remainingTicks / dep.maxTicks <= 0.25 ? 0xd1545c : 0xb9a83a;
        const arcOps = g.ops.filter((op) => op.color === arcColor);

        expect(darkOps.length, `${tag} Pass-0 0x0d1015 ring backing present`).toBeGreaterThan(0);
        expect(trackOps.length, `${tag} Pass-1 0x6a7485 outer life track present`).toBeGreaterThan(0);
        expect(arcOps.length, `${tag} Pass-1 progress arc present`).toBeGreaterThan(0);

        // Strict 2-Pass ordering: Pass-0 dark backing < empty track < progress arc
        const maxDarkOrder = Math.max(...darkOps.map((op) => op.order));
        const minTrackOrder = Math.min(...trackOps.map((op) => op.order));
        const maxTrackOrder = Math.max(...trackOps.map((op) => op.order));
        const minArcOrder = Math.min(...arcOps.map((op) => op.order));
        expect(maxDarkOrder, `${tag} Pass-0 dark backing strictly before track`).toBeLessThan(minTrackOrder);
        expect(maxTrackOrder, `${tag} track strictly before progress arc`).toBeLessThan(minArcOrder);

        // Contrast of lifted 0x6a7485 track on pure 0x0d1015 (>= 3.2:1) & across all 8 audit surfaces (>= 3.05:1)
        const darkAlpha = darkOps[0]!.alpha;
        const trackAlpha = trackOps[0]!.alpha;
        const arcAlpha = arcOps[0]!.alpha;
        const darkRgb = unpackHex(DARK_BACKING_HEX);
        const trackRgb = unpackHex(PYLON_TRACK_LIFTED_HEX);
        const arcRgb = unpackHex(arcColor);

        const trackOnPureDarkF = blendFloat(trackRgb, trackAlpha, darkRgb);
        const trackOnPureDark8 = blend8Bit(trackRgb, trackAlpha, darkRgb);
        expect(
          contrastRatio(trackOnPureDarkF, darkRgb),
          `${tag} track vs pure 0x0d1015 float CR >= 3.2`,
        ).toBeGreaterThanOrEqual(3.2);
        expect(
          contrastRatio(trackOnPureDark8, darkRgb),
          `${tag} track vs pure 0x0d1015 8-bit CR >= 3.2`,
        ).toBeGreaterThanOrEqual(3.2);

        for (const surf of contrastSurfaces) {
          const backF = blendFloat(darkRgb, darkAlpha, surf.f);
          const back8 = blend8Bit(darkRgb, darkAlpha, surf.b8);
          const trkF = blendFloat(trackRgb, trackAlpha, backF);
          const trk8 = blend8Bit(trackRgb, trackAlpha, back8);
          expect(
            contrastRatio(trkF, backF),
            `${tag} track vs Pass-0 on ${surf.label} float CR >= 3.05`,
          ).toBeGreaterThanOrEqual(3.05);
          expect(
            contrastRatio(trk8, back8),
            `${tag} track vs Pass-0 on ${surf.label} 8-bit CR >= 3.05`,
          ).toBeGreaterThanOrEqual(3.05);

          // Progress arc (normal gold & low-life crimson) over Pass-0 backing clears CR >= 3.05:1 across all surfaces incl. #FFFDF7
          const arcOnTrkF = blendFloat(arcRgb, arcAlpha, trkF);
          const arcOnTrk8 = blend8Bit(arcRgb, arcAlpha, trk8);
          expect(
            contrastRatio(arcOnTrkF, backF),
            `${tag} progress arc vs Pass-0 on ${surf.label} float CR >= 3.05`,
          ).toBeGreaterThanOrEqual(3.05);
          expect(
            contrastRatio(arcOnTrk8, back8),
            `${tag} progress arc vs Pass-0 on ${surf.label} 8-bit CR >= 3.05`,
          ).toBeGreaterThanOrEqual(3.05);
        }

        // Visual hierarchy: empty track remains distinctly dimmer than normal sulfur-gold progress arc
        if (arcColor === 0xb9a83a) {
          const trackLum = rgbLum(trackOnPureDarkF);
          const arcLum = rgbLum(blendFloat(arcRgb, arcAlpha, trackOnPureDarkF));
          expect(
            arcLum - trackLum,
            `${tag} charged gold arc (${arcLum.toFixed(3)}) distinctly brighter than uncharged slate track (${trackLum.toFixed(3)})`,
          ).toBeGreaterThanOrEqual(0.14);
        }
      }
    });
  }
});
