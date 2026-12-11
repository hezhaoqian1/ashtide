import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
} from '../src/render/ashlingVisuals.ts';
import {
  CANVAS_BRIGHT_COOLDOWN_MS,
  CanvasRenderer,
  renderBattleCanvas,
  resetCanvasRendererStrobeState,
} from '../src/render/canvasRenderer.ts';
import type { RenderWorldSnapshot } from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  BULWARK_AURA_PULSE_HZ,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  drawTurretAimPreview,
  type TurretAimPreviewInput,
} from '../src/render/turretAimPreview.ts';
import {
  drawBurnZone,
  drawDeliveryProjectile,
  type BurnZoneSnapshot,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/turretVisuals.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
} from '../src/sim/constants.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.3.1 Exact Float & 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const BACKING_TURRET_HEX = 0x0d1015;
const BACKING_CANVAS_HEX = 0x0e1116;
const HAZARD_STRIPE_HEX = 0xbc8025;
const WARDER_OFF_DISC_HEX = 0x2ea89a;
const WARDER_OFF_DISC_ALPHA = 0.06;
const MIN_WCAG_CR = 3.05;
const MAX_THROTTLED_DELTA_L = 0.09;

const BASE_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
  { label: '#464b56', hex: 0x464b56 },
] as const;

const FLASH_TIERS_8 = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '10%', flashEnabled: true, flashIntensity: 0.1 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

interface AuditSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function parseCssHex(css: string): number {
  const clean = css.trim().replace(/^#/, '');
  return Number.parseInt(clean, 16) >>> 0;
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

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function buildAuditSurfaces(includeCrawlerHull = false): AuditSurface[] {
  const out: AuditSurface[] = [];
  const bulwarkOff = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 0);
  const bulwarkOnPeak = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    true,
    1.0,
    (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
  );
  const auraSpecs = [
    { label: 'bulwark-OFF', hex: bulwarkOff.fillColor, alpha: bulwarkOff.fillAlpha },
    { label: 'bulwark-ON', hex: bulwarkOnPeak.fillColor, alpha: bulwarkOnPeak.fillAlpha },
    { label: 'warder-OFF', hex: WARDER_OFF_DISC_HEX, alpha: WARDER_OFF_DISC_ALPHA },
    { label: 'warder-ON', hex: ASH_WARDER_FLASH_TEAL_HEX, alpha: ASH_WARDER_AURA_MAX_FILL_ALPHA },
  ] as const;

  const bases = includeCrawlerHull
    ? [...BASE_SURFACES, { label: '#4e5460', hex: 0x4e5460 }]
    : [...BASE_SURFACES];

  for (const base of bases) {
    const baseRgb = unpackHex(base.hex);
    out.push({ label: base.label, f: baseRgb, b8: baseRgb });
    for (const aura of auraSpecs) {
      const auraRgb = unpackHex(aura.hex);
      let cf = baseRgb;
      let c8 = baseRgb;
      for (let layers = 1; layers <= 2; layers += 1) {
        cf = blendFloat(auraRgb, aura.alpha, cf);
        c8 = blend8Bit(auraRgb, aura.alpha, c8);
        out.push({ label: `${base.label}+${layers}x-${aura.label}`, f: cf, b8: c8 });
      }
    }
  }

  const hazardRgb = unpackHex(HAZARD_STRIPE_HEX);
  out.push({ label: '#bc8025', f: hazardRgb, b8: hazardRgb });
  return out;
}

function assertBackedContrastMatrix(
  label: string,
  fgHex: number,
  fgAlpha: number,
  bkHex: number | null,
  bkAlpha: number,
  surfaces: readonly AuditSurface[],
): void {
  const fgRgb = unpackHex(fgHex);
  const bkRgb = bkHex !== null ? unpackHex(bkHex) : null;

  for (const surf of surfaces) {
    const effBgF = bkRgb !== null ? blendFloat(bkRgb, bkAlpha, surf.f) : surf.f;
    const effBg8 = bkRgb !== null ? blend8Bit(bkRgb, bkAlpha, surf.b8) : surf.b8;
    const outF = blendFloat(fgRgb, fgAlpha, effBgF);
    const out8 = blend8Bit(fgRgb, fgAlpha, effBg8);
    const crF = contrastRatio(rgbLum(outF), rgbLum(effBgF));
    const cr8 = contrastRatio(rgbLum(out8), rgbLum(effBg8));

    expect(
      crF,
      `${label} (0x${fgHex.toString(16)}@${fgAlpha.toFixed(3)} backed=${bkHex !== null ? `0x${bkHex.toString(16)}@${bkAlpha.toFixed(2)}` : 'NONE'}) over ${surf.label}: float CR=${crF.toFixed(3)} >= ${MIN_WCAG_CR}`,
    ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
    expect(
      cr8,
      `${label} (0x${fgHex.toString(16)}@${fgAlpha.toFixed(3)} backed=${bkHex !== null ? `0x${bkHex.toString(16)}@${bkAlpha.toFixed(2)}` : 'NONE'}) over ${surf.label}: 8-bit CR=${cr8.toFixed(3)} >= ${MIN_WCAG_CR}`,
    ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

    if (surf.label === '#bc8025' && bkRgb !== null) {
      const backCrF = contrastRatio(rgbLum(effBgF), rgbLum(surf.f));
      const backCr8 = contrastRatio(rgbLum(effBg8), rgbLum(surf.b8));
      expect(
        backCrF,
        `${label} dark backing vs #bc8025 float CR=${backCrF.toFixed(3)} >= ${MIN_WCAG_CR}`,
      ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
      expect(
        backCr8,
        `${label} dark backing vs #bc8025 8-bit CR=${backCr8.toFixed(3)} >= ${MIN_WCAG_CR}`,
      ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
    }
  }
}

function assert2xThrottledDeltaL(
  label: string,
  hex: number,
  alpha: number,
  surfaces: readonly AuditSurface[],
): void {
  const fg = unpackHex(hex);
  for (const surf of surfaces) {
    const out2F = blendFloat(fg, alpha, blendFloat(fg, alpha, surf.f));
    const out2_8 = blend8Bit(fg, alpha, blend8Bit(fg, alpha, surf.b8));
    const dlF = Math.abs(rgbLum(out2F) - rgbLum(surf.f));
    const dl8 = Math.abs(rgbLum(out2_8) - rgbLum(surf.b8));
    expect(
      dlF,
      `${label} 2x-stacked float |ΔL|=${dlF.toFixed(5)} over ${surf.label} < ${MAX_THROTTLED_DELTA_L}`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(
      dl8,
      `${label} 2x-stacked 8-bit |ΔL|=${dl8.toFixed(5)} over ${surf.label} < ${MAX_THROTTLED_DELTA_L}`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
  }
}

// ---------------------------------------------------------------------------
// Recording WebGL Graphics Spy (turretVisuals & turretAimPreview)
// ---------------------------------------------------------------------------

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

interface ReconstructedQuad {
  readonly firstOrder: number;
  readonly lastOrder: number;
  readonly color: number;
  readonly alpha: number;
  readonly midX: number;
  readonly midY: number;
  readonly sideA: number;
  readonly sideB: number;
  readonly thickness: number;
  readonly span: number;
}

class StrictWebGLGraphicsSpy implements GraphicsLike {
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
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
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
  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }
  arc(): this {
    this.forbiddenCalls.push('arc');
    return this;
  }
  fillCircle(): this {
    this.forbiddenCalls.push('fillCircle');
    return this;
  }
  strokeCircle(): this {
    this.forbiddenCalls.push('strokeCircle');
    return this;
  }
  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }
}

function reconstructQuads(tris: readonly RecordedTri[]): ReconstructedQuad[] {
  const out: ReconstructedQuad[] = [];
  for (let i = 0; i + 1 < tris.length; i += 2) {
    const t0 = tris[i]!;
    const t1 = tris[i + 1]!;
    if (
      t0.color !== t1.color ||
      Math.abs(t0.alpha - t1.alpha) > 1e-6 ||
      Math.hypot(t0.x0 - t1.x0, t0.y0 - t1.y0) > 1e-4 ||
      Math.hypot(t0.x2 - t1.x1, t0.y2 - t1.y1) > 1e-4
    ) {
      i -= 1;
      continue;
    }
    const sideA = Math.hypot(t0.x1 - t0.x0, t0.y1 - t0.y0);
    const sideB = Math.hypot(t0.x2 - t0.x1, t0.y2 - t0.y1);
    const midX = (t0.x0 + t0.x1 + t0.x2 + t1.x2) * 0.25;
    const midY = (t0.y0 + t0.y1 + t0.y2 + t1.y2) * 0.25;
    out.push({
      firstOrder: t0.order,
      lastOrder: t1.order,
      color: t0.color,
      alpha: t0.alpha,
      midX,
      midY,
      sideA,
      sideB,
      thickness: Math.min(sideA, sideB),
      span: Math.max(sideA, sideB),
    });
  }
  return out;
}

function findMatchingTurretBackingQuad(
  quads: readonly ReconstructedQuad[],
  fg: ReconstructedQuad,
  minPad = 1.7,
  maxPad = 2.3,
): ReconstructedQuad | null {
  for (let i = 0; i < quads.length; i += 1) {
    const q = quads[i]!;
    if (
      q.color !== BACKING_TURRET_HEX ||
      q.lastOrder >= fg.firstOrder ||
      Math.hypot(q.midX - fg.midX, q.midY - fg.midY) >= 1.5
    ) {
      continue;
    }
    const dA = q.sideA - fg.sideA;
    const dB = q.sideB - fg.sideB;
    // Matches either thick-line / trapezoid poly ring (radial edge +1.7..2.3px, chord grows <=0.6px) OR expanded diamond
    const isLineOrRingPad =
      (Math.abs(dA) < 0.6 && dB >= minPad && dB <= maxPad) ||
      (Math.abs(dB) < 0.6 && dA >= minPad && dA <= maxPad);
    const isDiamondPad = dA >= 1.0 && dA <= 2.2 && dB >= 1.0 && dB <= 2.2;
    if (isLineOrRingPad || isDiamondPad) {
      return q;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Recording Canvas2D Spy (for canvasRenderer)
// ---------------------------------------------------------------------------

interface RecordedCanvasStroke {
  readonly order: number;
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly points: readonly (readonly [number, number])[];
  readonly arcs: readonly (readonly [number, number, number])[];
}

interface RecordedCanvasFill {
  readonly order: number;
  readonly color: string;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
  readonly arcs: readonly (readonly [number, number, number])[];
}

function createCanvas2DSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly strokes: RecordedCanvasStroke[];
  readonly fills: RecordedCanvasFill[];
} {
  const strokes: RecordedCanvasStroke[] = [];
  const fills: RecordedCanvasFill[] = [];
  let seq = 0;
  let globalAlpha = 1;
  let strokeStyle = '#000000';
  let fillStyle = '#000000';
  let lineWidth = 1;
  let lineCap = 'butt';
  let lineJoin = 'miter';
  let font = '10px sans-serif';
  let textAlign = 'start';
  let textBaseline = 'alphabetic';
  let tx = 0;
  let ty = 0;
  let rot = 0;
  let sx = 1;
  let sy = 1;

  interface SavedState {
    globalAlpha: number;
    strokeStyle: string;
    fillStyle: string;
    lineWidth: number;
    lineCap: string;
    lineJoin: string;
    font: string;
    textAlign: string;
    textBaseline: string;
    tx: number;
    ty: number;
    rot: number;
    sx: number;
    sy: number;
  }
  const stack: SavedState[] = [];
  let curPts: Array<readonly [number, number]> = [];
  let curArcs: Array<readonly [number, number, number]> = [];

  const toWorld = (x: number, y: number): readonly [number, number] => {
    const scaledX = x * sx;
    const scaledY = y * sy;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    return [tx + scaledX * c - scaledY * s, ty + scaledX * s + scaledY * c];
  };

  const ctxObj = {
    get globalAlpha() {
      return globalAlpha;
    },
    set globalAlpha(v: number) {
      globalAlpha = v;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(v: string) {
      strokeStyle = v;
    },
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(v: string) {
      fillStyle = v;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(v: number) {
      lineWidth = v;
    },
    get lineCap() {
      return lineCap;
    },
    set lineCap(v: string) {
      lineCap = v;
    },
    get lineJoin() {
      return lineJoin;
    },
    set lineJoin(v: string) {
      lineJoin = v;
    },
    get font() {
      return font;
    },
    set font(v: string) {
      font = v;
    },
    get textAlign() {
      return textAlign;
    },
    set textAlign(v: string) {
      textAlign = v;
    },
    get textBaseline() {
      return textBaseline;
    },
    set textBaseline(v: string) {
      textBaseline = v;
    },
    save() {
      stack.push({
        globalAlpha,
        strokeStyle,
        fillStyle,
        lineWidth,
        lineCap,
        lineJoin,
        font,
        textAlign,
        textBaseline,
        tx,
        ty,
        rot,
        sx,
        sy,
      });
    },
    restore() {
      const prev = stack.pop();
      if (prev) {
        globalAlpha = prev.globalAlpha;
        strokeStyle = prev.strokeStyle;
        fillStyle = prev.fillStyle;
        lineWidth = prev.lineWidth;
        lineCap = prev.lineCap;
        lineJoin = prev.lineJoin;
        font = prev.font;
        textAlign = prev.textAlign;
        textBaseline = prev.textBaseline;
        tx = prev.tx;
        ty = prev.ty;
        rot = prev.rot;
        sx = prev.sx;
        sy = prev.sy;
      }
    },
    translate(x: number, y: number) {
      const p = toWorld(x, y);
      tx = p[0];
      ty = p[1];
    },
    rotate(a: number) {
      rot += a;
    },
    scale(x: number, y: number) {
      sx *= x;
      sy *= y;
    },
    setLineDash() {},
    beginPath() {
      curPts = [];
      curArcs = [];
    },
    closePath() {},
    moveTo(x: number, y: number) {
      curPts.push(toWorld(x, y));
    },
    lineTo(x: number, y: number) {
      curPts.push(toWorld(x, y));
    },
    quadraticCurveTo(_cx: number, _cy: number, x: number, y: number) {
      curPts.push(toWorld(x, y));
    },
    arc(x: number, y: number, r: number) {
      const p = toWorld(x, y);
      curArcs.push([p[0], p[1], r]);
    },
    ellipse() {},
    rect() {},
    fillRect() {},
    strokeRect() {},
    fill() {
      fills.push({
        order: seq++,
        color: String(fillStyle).toUpperCase(),
        alpha: globalAlpha,
        points: curPts.slice(),
        arcs: curArcs.slice(),
      });
    },
    fillText() {},
    strokeText() {},
    stroke() {
      strokes.push({
        order: seq++,
        color: String(strokeStyle).toUpperCase(),
        alpha: globalAlpha,
        lineWidth,
        points: curPts.slice(),
        arcs: curArcs.slice(),
      });
    },
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    measureText: (t: string) => ({ width: t.length * 10 }),
  };

  return {
    ctx: ctxObj as unknown as CanvasRenderingContext2D,
    strokes,
    fills,
  };
}

function makeAimPreviewInput(
  delivery: TurretDelivery,
  overrides: Partial<TurretAimPreviewInput> = {},
): TurretAimPreviewInput {
  return {
    delivery,
    turretX: TURRET_X,
    turretY: TURRET_Y,
    aimX: TURRET_X,
    aimY: 420,
    aimAngle: -Math.PI * 0.5,
    roadLeft: ROAD_LEFT,
    roadRight: ROAD_RIGHT,
    topEngageY: TOP_ENGAGE_Y,
    defenseLineY: DEFENSE_LINE_Y,
    heatRatio: 0.2,
    heatSpreadRad: 0.06,
    range: 900,
    optimalRangeMax: 270,
    blastRadius: 70,
    shotsFired: 0,
    inRedline: false,
    overheated: false,
    flashVisible: false,
    flashIntensity: 0,
    timeMs: 0,
    ...overrides,
  };
}

function makeCanvasSnapshot(elapsedMs: number): RenderWorldSnapshot {
  return {
    tick: Math.max(1, Math.round(elapsedMs / 16.67)),
    elapsedMs,
    width: 1280,
    height: 720,
    road: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    phase: 'combat',
    tide: 3,
    totalTides: 20,
    tideProgress: 0.4,
    kills: 12,
    turret: {
      x: 640,
      y: 660,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 20,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
  };
}

// ===========================================================================
// R49-A Audit Closure: [R49-J7 · P1], [R49-J3 · P1], [R49-J8 · P2]
// ===========================================================================

describe('R49-A Closure: Turret Ground Cue Dark Backing ([R49-J7]) & Canvas2D Anti-Strobe / Crit Backing ([R49-J3], [R49-J8])', () => {
  const auditSurfaces = buildAuditSurfaces(false);
  const fullAuditSurfaces = buildAuditSurfaces(true);

  // -------------------------------------------------------------------------
  // 1. [R49-J7 Part A · P1] turretVisuals.ts Ground Cues Dark Backing (ALL 6 Deliveries + Burn Zone)
  // -------------------------------------------------------------------------
  it('1. [R49-J7 Part A · P1] backs ALL 6 deliveries (delayed_mortar, returning_blade, escalating_lance, breach_scatter, rapid_stream, pierce_slug) and burn zone rims with 0x0d1015 (alpha 0.80-0.88, +1.8-2.2px, zero strokePath) clearing >= 3.05:1 over 2x Bulwark/Warder & #bc8025 with 8-tier monotonicity', () => {
    // 1A. delayed_mortar ground reticle (outer ring, inner countdown ring, 4 cardinal ticks)
    {
      const mortarProj: DeliveryProjectileSnapshot = {
        x: 270,
        y: 440,
        vx: 0,
        vy: -320,
        radius: 7,
        delivery: 'delayed_mortar',
        targetX: 270,
        targetY: 260,
        blastRadius: 68,
        fuseProgress: 0.35,
      };
      const troughMs = (0.75 / 1.45) * 1000;
      const tierLumsF: number[] = [];
      const tierLums8: number[] = [];

      for (const tier of FLASH_TIERS_8) {
        const g = new StrictWebGLGraphicsSpy();
        drawDeliveryProjectile(g, mortarProj, tier.flashEnabled, tier.flashIntensity, troughMs);
        expect(g.forbiddenCalls).toEqual([]);
        expect(g.strokePathCalls).toBe(0);

        const quads = reconstructQuads(g.triangles);
        const reticleFgQuads = quads.filter(
          (q) =>
            q.color !== BACKING_TURRET_HEX &&
            Math.hypot(q.midX - 270, q.midY - 260) > 10 &&
            Math.hypot(q.midX - 270, q.midY - 260) < 85 &&
            q.alpha < 0.99,
        );
        expect(reticleFgQuads.length, `mortar reticle fg quads @ ${tier.label}`).toBeGreaterThanOrEqual(20);

        for (const fg of reticleFgQuads) {
          const bk = findMatchingTurretBackingQuad(quads, fg);
          expect(
            bk,
            `delayed_mortar reticle segment (${fg.midX.toFixed(1)},${fg.midY.toFixed(1)}) w=${fg.thickness.toFixed(2)} @ ${tier.label} must have 0x0d1015 backing`,
          ).not.toBeNull();
          expect(bk!.alpha).toBeGreaterThanOrEqual(0.8);
          expect(bk!.alpha).toBeLessThanOrEqual(0.88);
          if (tier.label === '0%' || tier.label === '100%') {
            assertBackedContrastMatrix(
              `turretVisuals:mortar_reticle[${tier.label}]`,
              fg.color,
              fg.alpha,
              bk!.color,
              bk!.alpha,
              auditSurfaces,
            );
          }
        }

        const sampleFg = reticleFgQuads[0]!;
        const sampleBk = findMatchingTurretBackingQuad(quads, sampleFg)!;
        const bg25 = unpackHex(0x25282f);
        tierLumsF.push(rgbLum(blendFloat(unpackHex(sampleFg.color), sampleFg.alpha, blendFloat(unpackHex(sampleBk.color), sampleBk.alpha, bg25))));
        tierLums8.push(rgbLum(blend8Bit(unpackHex(sampleFg.color), sampleFg.alpha, blend8Bit(unpackHex(sampleBk.color), sampleBk.alpha, bg25))));
      }

      for (let i = 1; i < FLASH_TIERS_8.length; i += 1) {
        expect(tierLumsF[i]!).toBeGreaterThanOrEqual(tierLumsF[i - 1]! - 1e-12);
        expect(tierLums8[i]!).toBeGreaterThanOrEqual(tierLums8[i - 1]! - 1e-12);
      }
    }

    // 1B. returning_blade outbound (0x82bedc) & hot return (0xf5a646) outer cutting-arc ring
    for (const bladePhase of ['outbound', 'return'] as const) {
      const bladeProj: DeliveryProjectileSnapshot = {
        x: 270,
        y: 440,
        vx: 0,
        vy: -420,
        radius: 10,
        delivery: 'returning_blade',
        bladePhase,
      };
      const tierLumsF: number[] = [];

      for (const tier of FLASH_TIERS_8) {
        const g = new StrictWebGLGraphicsSpy();
        drawDeliveryProjectile(g, bladeProj, tier.flashEnabled, tier.flashIntensity, 250);
        expect(g.forbiddenCalls).toEqual([]);
        expect(g.strokePathCalls).toBe(0);

        const quads = reconstructQuads(g.triangles);
        const outerRingFg = quads.filter(
          (q) =>
            q.color !== BACKING_TURRET_HEX &&
            q.color !== 0x11151d &&
            q.alpha < 0.99 &&
            Math.hypot(q.midX - 270, q.midY - 440) >= 10,
        );
        expect(outerRingFg.length, `returning_blade(${bladePhase}) outer ring fg quads`).toBeGreaterThanOrEqual(16);

        for (const fg of outerRingFg) {
          const bk = findMatchingTurretBackingQuad(quads, fg);
          expect(
            bk,
            `returning_blade(${bladePhase}) outer ring @ ${tier.label} must have 0x0d1015 backing`,
          ).not.toBeNull();
          expect(bk!.alpha).toBeGreaterThanOrEqual(0.8);
          expect(bk!.alpha).toBeLessThanOrEqual(0.88);
          if (tier.label === '0%') {
            assertBackedContrastMatrix(
              `turretVisuals:blade_${bladePhase}[0%]`,
              fg.color,
              fg.alpha,
              bk!.color,
              bk!.alpha,
              auditSurfaces,
            );
          }
        }
        const s0 = outerRingFg[0]!;
        const b0 = findMatchingTurretBackingQuad(quads, s0)!;
        tierLumsF.push(
          rgbLum(
            blendFloat(
              unpackHex(s0.color),
              s0.alpha,
              blendFloat(unpackHex(b0.color), b0.alpha, unpackHex(0x25282f)),
            ),
          ),
        );
      }

      for (let i = 1; i < FLASH_TIERS_8.length; i += 1) {
        expect(tierLumsF[i]!).toBeGreaterThanOrEqual(tierLumsF[i - 1]! - 1e-12);
      }
    }

    // 1C. escalating_lance cyan (pierced=0) & gold (pierced=5) sheath & chevrons
    for (const piercedCount of [0, 5] as const) {
      const lanceProj: DeliveryProjectileSnapshot = {
        x: 270,
        y: 440,
        vx: 0,
        vy: -960,
        radius: 5,
        delivery: 'escalating_lance',
        piercedCount,
      };
      const tierLumsF: number[] = [];

      for (const tier of FLASH_TIERS_8) {
        const g = new StrictWebGLGraphicsSpy();
        drawDeliveryProjectile(g, lanceProj, tier.flashEnabled, tier.flashIntensity, 250);
        expect(g.forbiddenCalls).toEqual([]);
        expect(g.strokePathCalls).toBe(0);

        const quads = reconstructQuads(g.triangles);
        const sheathFg = quads.find(
          (q) => q.color !== BACKING_TURRET_HEX && q.span > 40 && q.thickness >= 3.0,
        );
        expect(sheathFg, `escalating_lance(p=${piercedCount}) sheath fg`).toBeDefined();
        const sheathBk = findMatchingTurretBackingQuad(quads, sheathFg!);
        expect(
          sheathBk,
          `escalating_lance(p=${piercedCount}) sheath @ ${tier.label} must have 0x0d1015 backing`,
        ).not.toBeNull();
        expect(sheathBk!.alpha).toBeGreaterThanOrEqual(0.8);
        expect(sheathBk!.alpha).toBeLessThanOrEqual(0.88);
        if (tier.label === '0%') {
          assertBackedContrastMatrix(
            `turretVisuals:lance_p${piercedCount}[0%]`,
            sheathFg!.color,
            sheathFg!.alpha,
            sheathBk!.color,
            sheathBk!.alpha,
            auditSurfaces,
          );
        }
        tierLumsF.push(
          rgbLum(
            blendFloat(
              unpackHex(sheathFg!.color),
              sheathFg!.alpha,
              blendFloat(unpackHex(sheathBk!.color), sheathBk!.alpha, unpackHex(0x25282f)),
            ),
          ),
        );
      }

      for (let i = 1; i < FLASH_TIERS_8.length; i += 1) {
        expect(tierLumsF[i]!).toBeGreaterThanOrEqual(tierLumsF[i - 1]! - 1e-12);
      }
    }

    // 1D. breach_scatter buckshot shard & fan backing
    {
      const g = new StrictWebGLGraphicsSpy();
      drawDeliveryProjectile(
        g,
        { x: 270, y: 440, vx: 0, vy: -760, radius: 5, delivery: 'breach_scatter' },
        false,
        0,
        250,
      );
      expect(g.forbiddenCalls).toEqual([]);
      expect(g.strokePathCalls).toBe(0);
      const backTris = g.triangles.filter((t) => t.color === BACKING_TURRET_HEX);
      const fgTris = g.triangles.filter((t) => t.color !== BACKING_TURRET_HEX);
      expect(backTris.length, 'breach_scatter must emit 0x0d1015 dark backing triangles').toBeGreaterThanOrEqual(3);
      expect(backTris[backTris.length - 1]!.order).toBeLessThan(fgTris[0]!.order);
      expect(backTris[0]!.alpha).toBeGreaterThanOrEqual(0.8);
      expect(backTris[0]!.alpha).toBeLessThanOrEqual(0.88);
      assertBackedContrastMatrix(
        'turretVisuals:breach_scatter[0%]',
        fgTris[0]!.color,
        fgTris[0]!.alpha,
        BACKING_TURRET_HEX,
        backTris[0]!.alpha,
        auditSurfaces,
      );
    }

    // 1E. drawBurnZone outer ember rim (0xf2ab44) dark backing + strict radius containment
    {
      const zone: BurnZoneSnapshot = { x: 270, y: 360, radius: 70, remainingTicks: 100, maxTicks: 156 };
      const burnTroughMs = (0.75 / 1.55) * 1000;
      const tierLumsF: number[] = [];

      for (const tier of FLASH_TIERS_8) {
        const g = new StrictWebGLGraphicsSpy();
        drawBurnZone(g, zone, tier.flashEnabled, tier.flashIntensity, burnTroughMs);
        expect(g.forbiddenCalls).toEqual([]);
        expect(g.strokePathCalls).toBe(0);

        const quads = reconstructQuads(g.triangles);
        const outerRimFgQuads = quads.filter(
          (q) =>
            q.color !== BACKING_TURRET_HEX &&
            q.color !== 0x141316 &&
            q.color !== 0x221714 &&
            q.alpha > 0.75 &&
            Math.hypot(q.midX - zone.x, q.midY - zone.y) >= zone.radius * 0.8,
        );
        expect(outerRimFgQuads.length, `burnZone outer rim fg quads @ ${tier.label}`).toBeGreaterThanOrEqual(16);

        for (const fg of outerRimFgQuads) {
          const bk = findMatchingTurretBackingQuad(quads, fg);
          expect(
            bk,
            `burnZone outer rim @ ${tier.label} must have 0x0d1015 dark backing`,
          ).not.toBeNull();
          expect(bk!.alpha).toBeGreaterThanOrEqual(0.8);
          expect(bk!.alpha).toBeLessThanOrEqual(0.88);
          if (tier.label === '0%') {
            assertBackedContrastMatrix(
              'turretVisuals:burnZone_outerRim[0%]',
              fg.color,
              fg.alpha,
              bk!.color,
              bk!.alpha,
              auditSurfaces,
            );
          }
        }

        const s0 = outerRimFgQuads[0]!;
        const b0 = findMatchingTurretBackingQuad(quads, s0)!;
        tierLumsF.push(
          rgbLum(
            blendFloat(
              unpackHex(s0.color),
              s0.alpha,
              blendFloat(unpackHex(b0.color), b0.alpha, unpackHex(0x25282f)),
            ),
          ),
        );
      }

      for (let i = 1; i < FLASH_TIERS_8.length; i += 1) {
        expect(tierLumsF[i]!).toBeGreaterThanOrEqual(tierLumsF[i - 1]! - 1e-12);
      }
    }

    // 1F. rapid_stream (cool + redline + core) dark backing (0x0d1015 @ 0.85, +2.0px) & 8-tier monotonicity
    for (const inRedline of [false, true] as const) {
      const modeName = inRedline ? 'redline' : 'cool';
      const rapidProj: DeliveryProjectileSnapshot = {
        x: 270,
        y: 440,
        vx: 0,
        vy: -900,
        radius: 5,
        delivery: 'rapid_stream',
        inRedline,
      };
      const outerTierLumsF: number[] = [];
      const outerTierLums8: number[] = [];
      const coreTierLumsF: number[] = [];
      const coreTierLums8: number[] = [];

      for (const tier of FLASH_TIERS_8) {
        const g = new StrictWebGLGraphicsSpy();
        drawDeliveryProjectile(g, rapidProj, tier.flashEnabled, tier.flashIntensity, 250);
        expect(g.forbiddenCalls).toEqual([]);
        expect(g.strokePathCalls).toBe(0);

        const quads = reconstructQuads(g.triangles);
        const backQuads = quads.filter((q) => q.color === BACKING_TURRET_HEX);
        const fgQuads = quads.filter((q) => q.color !== BACKING_TURRET_HEX);
        expect(
          backQuads.length,
          `rapid_stream(${modeName}) @ ${tier.label} must emit 0x0d1015 dark backing quad`,
        ).toBeGreaterThanOrEqual(1);
        expect(fgQuads.length, `rapid_stream(${modeName}) @ ${tier.label} outer + core quads`).toBe(2);

        const outerFg = fgQuads[0]!;
        const coreFg = fgQuads[1]!;
        const bk = findMatchingTurretBackingQuad(quads, outerFg);
        expect(
          bk,
          `rapid_stream(${modeName}) @ ${tier.label} outer bolt must have 0x0d1015 backing (+2.0px)`,
        ).not.toBeNull();
        expect(bk!.alpha).toBeCloseTo(0.85, 2);
        expect(bk!.lastOrder).toBeLessThan(outerFg.firstOrder);
        expect(bk!.lastOrder).toBeLessThan(coreFg.firstOrder);
        // Verify backing spans at least as far as both outer bolt and core bolt tips
        expect(bk!.span).toBeGreaterThanOrEqual(outerFg.span - 1e-4);
        expect(bk!.thickness).toBeGreaterThanOrEqual(outerFg.thickness + 1.8);
        expect(bk!.thickness).toBeLessThanOrEqual(outerFg.thickness + 2.2);

        if (tier.label === '0%' || tier.label === '100%') {
          assertBackedContrastMatrix(
            `turretVisuals:rapid_stream_${modeName}_outer[${tier.label}]`,
            outerFg.color,
            outerFg.alpha,
            bk!.color,
            bk!.alpha,
            auditSurfaces,
          );
          assertBackedContrastMatrix(
            `turretVisuals:rapid_stream_${modeName}_core[${tier.label}]`,
            coreFg.color,
            coreFg.alpha,
            bk!.color,
            bk!.alpha,
            auditSurfaces,
          );
        }

        const bg25 = unpackHex(0x25282f);
        const effBgF = blendFloat(unpackHex(bk!.color), bk!.alpha, bg25);
        const effBg8 = blend8Bit(unpackHex(bk!.color), bk!.alpha, bg25);
        outerTierLumsF.push(rgbLum(blendFloat(unpackHex(outerFg.color), outerFg.alpha, effBgF)));
        outerTierLums8.push(rgbLum(blend8Bit(unpackHex(outerFg.color), outerFg.alpha, effBg8)));
        coreTierLumsF.push(rgbLum(blendFloat(unpackHex(coreFg.color), coreFg.alpha, effBgF)));
        coreTierLums8.push(rgbLum(blend8Bit(unpackHex(coreFg.color), coreFg.alpha, effBg8)));
      }

      for (let i = 1; i < FLASH_TIERS_8.length; i += 1) {
        expect(outerTierLumsF[i]!).toBeGreaterThanOrEqual(outerTierLumsF[i - 1]! - 1e-12);
        expect(outerTierLums8[i]!).toBeGreaterThanOrEqual(outerTierLums8[i - 1]! - 1e-12);
        expect(coreTierLumsF[i]!).toBeGreaterThanOrEqual(coreTierLumsF[i - 1]! - 1e-12);
        expect(coreTierLums8[i]!).toBeGreaterThanOrEqual(coreTierLums8[i - 1]! - 1e-12);
      }
    }

    // 1G. pierce_slug (molten wake + nosecone + trailing spine) dark backing (0x0d1015 @ 0.85, +2.0px) preserving alpha===1 dart casing
    {
      const slugProj: DeliveryProjectileSnapshot = {
        x: 270,
        y: 440,
        vx: 0,
        vy: -1000,
        radius: 6,
        delivery: 'pierce_slug',
      };
      const wakeTierLumsF: number[] = [];
      const wakeTierLums8: number[] = [];
      const coreTierLumsF: number[] = [];
      const coreTierLums8: number[] = [];

      for (const tier of FLASH_TIERS_8) {
        const g = new StrictWebGLGraphicsSpy();
        drawDeliveryProjectile(g, slugProj, tier.flashEnabled, tier.flashIntensity, 250);
        expect(g.forbiddenCalls).toEqual([]);
        expect(g.strokePathCalls).toBe(0);

        // Pass 1 backing triangles at 0x0d1015 @ 0.85 (distinct from alpha === 1 tungsten dart outer casing)
        const pass1BackTris = g.triangles.filter(
          (t) => t.color === BACKING_TURRET_HEX && Math.abs(t.alpha - 0.85) < 1e-4,
        );
        expect(
          pass1BackTris.length,
          `pierce_slug @ ${tier.label} must emit Pass 1 0x0d1015 @ 0.85 backing for wake, nosecone, and spine`,
        ).toBeGreaterThanOrEqual(4);

        // Existing alpha === 1 dart casing MUST stay intact
        const opaqueCasingTris = g.triangles.filter(
          (t) => t.color === BACKING_TURRET_HEX && Math.abs(t.alpha - 1) < 1e-6,
        );
        expect(opaqueCasingTris.length, `pierce_slug @ ${tier.label} retains alpha===1 dart casing`).toBeGreaterThanOrEqual(2);

        // Locate foreground wake triangle (extends to +Y behind dart), nosecone triangle (ahead of dart -Y), and trailing spine quad
        const fgWakeTri = g.triangles.find(
          (t) =>
            t.color !== BACKING_TURRET_HEX &&
            Math.max(t.y0, t.y1, t.y2) > slugProj.y + 40,
        );
        expect(fgWakeTri, `pierce_slug molten wake fg @ ${tier.label}`).toBeDefined();
        expect(pass1BackTris[pass1BackTris.length - 1]!.order).toBeLessThan(fgWakeTri!.order);

        // Wake backing triangle must extend past wake tail & base width
        const wakeBackTri = pass1BackTris.find(
          (t) => Math.max(t.y0, t.y1, t.y2) >= Math.max(fgWakeTri!.y0, fgWakeTri!.y1, fgWakeTri!.y2) + 1.5,
        );
        expect(wakeBackTri, `pierce_slug molten wake 0x0d1015@0.85 backing @ ${tier.label}`).toBeDefined();
        const wakeBackW = Math.max(wakeBackTri!.x0, wakeBackTri!.x1, wakeBackTri!.x2) - Math.min(wakeBackTri!.x0, wakeBackTri!.x1, wakeBackTri!.x2);
        const wakeFgW = Math.max(fgWakeTri!.x0, fgWakeTri!.x1, fgWakeTri!.x2) - Math.min(fgWakeTri!.x0, fgWakeTri!.x1, fgWakeTri!.x2);
        expect(wakeBackW).toBeGreaterThanOrEqual(wakeFgW + 1.8);

        const fgNoseTri = g.triangles.find(
          (t) =>
            t.color !== BACKING_TURRET_HEX &&
            t.color !== 0xb6c0ce &&
            t.color !== 0x11151d &&
            Math.min(t.y0, t.y1, t.y2) < slugProj.y - 12 &&
            Math.max(t.y0, t.y1, t.y2) < slugProj.y,
        );
        expect(fgNoseTri, `pierce_slug nosecone fg @ ${tier.label}`).toBeDefined();
        const noseBackTri = pass1BackTris.find(
          (t) =>
            Math.min(t.y0, t.y1, t.y2) <= Math.min(fgNoseTri!.y0, fgNoseTri!.y1, fgNoseTri!.y2) - 1.5 &&
            Math.max(t.y0, t.y1, t.y2) < slugProj.y,
        );
        expect(noseBackTri, `pierce_slug nosecone 0x0d1015@0.85 backing @ ${tier.label}`).toBeDefined();
        const noseBackW = Math.max(noseBackTri!.x0, noseBackTri!.x1, noseBackTri!.x2) - Math.min(noseBackTri!.x0, noseBackTri!.x1, noseBackTri!.x2);
        const noseFgW = Math.max(fgNoseTri!.x0, fgNoseTri!.x1, fgNoseTri!.x2) - Math.min(fgNoseTri!.x0, fgNoseTri!.x1, fgNoseTri!.x2);
        expect(noseBackW).toBeGreaterThanOrEqual(noseFgW + 1.8);

        const quads = reconstructQuads(g.triangles);
        const spineFg = quads.find(
          (q) =>
            q.color !== BACKING_TURRET_HEX &&
            q.color !== 0xb6c0ce &&
            q.color !== 0x11151d &&
            q.span > 25 &&
            Math.abs(q.thickness - 3.0) < 0.2,
        );
        expect(spineFg, `pierce_slug trailing spine fg @ ${tier.label}`).toBeDefined();
        const spineBk = findMatchingTurretBackingQuad(quads, spineFg!);
        expect(
          spineBk,
          `pierce_slug trailing spine @ ${tier.label} must have 0x0d1015@0.85 backing (+2.0px)`,
        ).not.toBeNull();
        expect(spineBk!.alpha).toBeCloseTo(0.85, 2);

        if (tier.label === '0%' || tier.label === '100%') {
          assertBackedContrastMatrix(
            `turretVisuals:pierce_slug_wake[${tier.label}]`,
            fgWakeTri!.color,
            fgWakeTri!.alpha,
            BACKING_TURRET_HEX,
            wakeBackTri!.alpha,
            auditSurfaces,
          );
          assertBackedContrastMatrix(
            `turretVisuals:pierce_slug_nosecone[${tier.label}]`,
            fgNoseTri!.color,
            fgNoseTri!.alpha,
            BACKING_TURRET_HEX,
            noseBackTri!.alpha,
            auditSurfaces,
          );
          assertBackedContrastMatrix(
            `turretVisuals:pierce_slug_spine[${tier.label}]`,
            spineFg!.color,
            spineFg!.alpha,
            BACKING_TURRET_HEX,
            spineBk!.alpha,
            auditSurfaces,
          );
        }

        const bg25 = unpackHex(0x25282f);
        const effBgF = blendFloat(unpackHex(BACKING_TURRET_HEX), 0.85, bg25);
        const effBg8 = blend8Bit(unpackHex(BACKING_TURRET_HEX), 0.85, bg25);
        wakeTierLumsF.push(rgbLum(blendFloat(unpackHex(fgWakeTri!.color), fgWakeTri!.alpha, effBgF)));
        wakeTierLums8.push(rgbLum(blend8Bit(unpackHex(fgWakeTri!.color), fgWakeTri!.alpha, effBg8)));
        coreTierLumsF.push(rgbLum(blendFloat(unpackHex(fgNoseTri!.color), fgNoseTri!.alpha, effBgF)));
        coreTierLums8.push(rgbLum(blend8Bit(unpackHex(fgNoseTri!.color), fgNoseTri!.alpha, effBg8)));
      }

      for (let i = 1; i < FLASH_TIERS_8.length; i += 1) {
        expect(wakeTierLumsF[i]!).toBeGreaterThanOrEqual(wakeTierLumsF[i - 1]! - 1e-12);
        expect(wakeTierLums8[i]!).toBeGreaterThanOrEqual(wakeTierLums8[i - 1]! - 1e-12);
        expect(coreTierLumsF[i]!).toBeGreaterThanOrEqual(coreTierLumsF[i - 1]! - 1e-12);
        expect(coreTierLums8[i]!).toBeGreaterThanOrEqual(coreTierLums8[i - 1]! - 1e-12);
      }
    }
  });

  // -------------------------------------------------------------------------
  // 2. [R49-J7 Part B · P1] turretAimPreview.ts ALL 6 Deliveries Dark Backing
  // -------------------------------------------------------------------------
  it('2. [R49-J7 Part B · P1] backs ALL 6 delivery aim previews (cool/warm/redline/overheated) with batched 0x0d1015 (alpha 0.80-0.88, +1.8-2.2px, zero strokePath) clearing >= 3.05:1 over 2x Bulwark/Warder & #bc8025 with 8-tier monotonicity', () => {
    const aimTroughMs = (0.75 / 1.4) * 1000;
    const states = [
      { label: 'cool', heatRatio: 0.15, inRedline: false, overheated: false },
      { label: 'warm', heatRatio: 0.72, inRedline: false, overheated: false },
      { label: 'redline', heatRatio: 0.84, inRedline: true, overheated: false },
      { label: 'overheated', heatRatio: 1.0, inRedline: false, overheated: true },
    ] as const;

    for (const delivery of TURRET_DELIVERIES) {
      for (const state of states) {
        const tierLumsF: number[] = [];
        const tierLums8: number[] = [];

        for (const tier of FLASH_TIERS_8) {
          const g = new StrictWebGLGraphicsSpy();
          drawTurretAimPreview(
            g,
            makeAimPreviewInput(delivery, {
              ...state,
              flashVisible: tier.flashEnabled,
              flashIntensity: tier.flashIntensity,
              timeMs: aimTroughMs,
            }),
          );
          expect(g.forbiddenCalls, `${delivery}/${state.label}/${tier.label} zero forbidden`).toEqual([]);
          expect(g.strokePathCalls, `${delivery}/${state.label}/${tier.label} zero strokePath`).toBe(0);

          const quads = reconstructQuads(g.triangles);
          const fgQuads = quads.filter((q) => q.color !== BACKING_TURRET_HEX);
          expect(fgQuads.length, `${delivery}/${state.label}/${tier.label} fg quads`).toBeGreaterThanOrEqual(2);

          for (const fg of fgQuads) {
            const bk = findMatchingTurretBackingQuad(quads, fg);
            expect(
              bk,
              `turretAimPreview:${delivery}/${state.label}[${tier.label}] segment (${fg.midX.toFixed(1)},${fg.midY.toFixed(1)}) w=${fg.thickness.toFixed(2)} missing 0x0d1015 backing`,
            ).not.toBeNull();
            expect(bk!.alpha).toBeGreaterThanOrEqual(0.8);
            expect(bk!.alpha).toBeLessThanOrEqual(0.88);
            if (tier.label === '0%') {
              assertBackedContrastMatrix(
                `turretAimPreview:${delivery}/${state.label}[0%]`,
                fg.color,
                fg.alpha,
                bk!.color,
                bk!.alpha,
                auditSurfaces,
              );
            }
          }

          const s0 = fgQuads[0]!;
          const b0 = findMatchingTurretBackingQuad(quads, s0)!;
          const bg25 = unpackHex(0x25282f);
          tierLumsF.push(
            rgbLum(blendFloat(unpackHex(s0.color), s0.alpha, blendFloat(unpackHex(b0.color), b0.alpha, bg25))),
          );
          tierLums8.push(
            rgbLum(blend8Bit(unpackHex(s0.color), s0.alpha, blend8Bit(unpackHex(b0.color), b0.alpha, bg25))),
          );
        }

        for (let i = 1; i < FLASH_TIERS_8.length; i += 1) {
          expect(
            tierLumsF[i]!,
            `${delivery}/${state.label} float monotonic ${FLASH_TIERS_8[i - 1]!.label}->${FLASH_TIERS_8[i]!.label}`,
          ).toBeGreaterThanOrEqual(tierLumsF[i - 1]! - 1e-12);
          expect(
            tierLums8[i]!,
            `${delivery}/${state.label} 8-bit monotonic ${FLASH_TIERS_8[i - 1]!.label}->${FLASH_TIERS_8[i]!.label}`,
          ).toBeGreaterThanOrEqual(tierLums8[i - 1]! - 1e-12);
        }
      }
    }
  });

  // -------------------------------------------------------------------------
  // 3. [R49-J3 · P1] Canvas2D 340ms Anti-Strobe Cooldowns (Crit Slash, Normal Baseline, Transient Particles)
  // -------------------------------------------------------------------------
  it('3. [R49-J3 · P1] enforces 340ms refractory cooldowns on Canvas2D crit slashes, normal 100ms baselines, and transient particles (<= 3 bright bursts/1000ms, throttled unbacked & 2x-stacked |ΔL| < 0.09 at Flash-OFF & Flash-ON) with reset()', () => {
    const CRIT_GOLD = PALETTE.damageNumber.critGold.toUpperCase();
    const CRIT_ACCENT = PALETTE.damageNumber.critAccent.toUpperCase();
    const NORMAL_FILL = PALETTE.damageNumber.normal.toUpperCase();
    const STROKE_DARK = PALETTE.damageNumber.stroke.toUpperCase();

    for (const [modeLabel, flashEnabled, flashIntensity] of [
      ['Flash-OFF', false, 0],
      ['Flash-ON-100%', true, 1.0],
    ] as const) {
      // 3A. 10 Hz rapid crit slash storm over 1000ms (10 crits @ 100ms spacing)
      {
        const pipe = new FeedbackPipeline({
          seed: 4901,
          accessibility: { flashEnabled, flashIntensity },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });
        const brightSlashTimes: number[] = [];
        let throttledSlashChecked = 0;

        for (let i = 0; i < 10; i += 1) {
          const tMs = i * 100;
          const ox = 360 + i * 60;
          const oy = 320;
          const cItem = pipe.damageNumbers.spawn({
            x: ox,
            y: oy,
            entityX: ox,
            entityY: oy,
            entityRadius: 24,
            damage: 220 + i,
            isCrit: true,
            armorMitigated: false,
            targetId: `crit-${i}`,
            revealDelayMs: 0,
          });
          expect(cItem).not.toBeNull();
          const spy = createCanvas2DSpy();
          renderBattleCanvas(spy.ctx, makeCanvasSnapshot(tMs), pipe, {
            showAimReticle: false,
            showMinimalHud: false,
          });

          // Inspect newly spawned slash arms near (cItem.originX, cItem.originY)
          const localGoldArms = spy.strokes.filter(
            (st) =>
              st.color === CRIT_GOLD &&
              Math.abs(st.lineWidth - 2.8) < 0.15 &&
              st.points.length === 2 &&
              Math.hypot(
                (st.points[0]![0] + st.points[1]![0]) * 0.5 - cItem!.originX,
                (st.points[0]![1] + st.points[1]![1]) * 0.5 - cItem!.originY,
              ) < 8,
          );
          const localBackArms = spy.strokes.filter(
            (st) =>
              st.color === STROKE_DARK &&
              st.lineWidth >= 4.0 &&
              st.points.length === 2 &&
              Math.hypot(
                (st.points[0]![0] + st.points[1]![0]) * 0.5 - cItem!.originX,
                (st.points[0]![1] + st.points[1]![1]) * 0.5 - cItem!.originY,
              ) < 8,
          );

          const hasBright = localGoldArms.some((st) => st.alpha > 0.2);
          if (hasBright) {
            brightSlashTimes.push(tMs);
          } else {
            throttledSlashChecked += 1;
            expect(
              localBackArms.length,
              `${modeLabel} throttled crit slash @ ${tMs}ms must NOT emit dark backing`,
            ).toBe(0);
            for (const arm of localGoldArms) {
              assert2xThrottledDeltaL(
                `canvas2d:throttled_crit_gold[${modeLabel}]@${tMs}ms`,
                parseCssHex(arm.color),
                arm.alpha,
                fullAuditSurfaces,
              );
            }
          }

          pipe.step(100);
        }

        expect(
          brightSlashTimes.length,
          `${modeLabel} 10 Hz crit storm must emit <= 3 bright slashes/1000ms (got ${brightSlashTimes.length}: [${brightSlashTimes.join(', ')}])`,
        ).toBeLessThanOrEqual(3);
        expect(brightSlashTimes.length).toBeGreaterThanOrEqual(2);
        expect(throttledSlashChecked).toBeGreaterThanOrEqual(7);
        for (let k = 1; k < brightSlashTimes.length; k += 1) {
          expect(brightSlashTimes[k]! - brightSlashTimes[k - 1]!).toBeGreaterThanOrEqual(340);
        }
      }

      // 3B. 10 Hz rapid normal 100ms baseline storm over 1000ms
      {
        const pipe = new FeedbackPipeline({
          seed: 4902,
          accessibility: { flashEnabled, flashIntensity },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });
        const brightBaselineTimes: number[] = [];
        let throttledBaselineChecked = 0;

        for (let i = 0; i < 10; i += 1) {
          const tMs = i * 100;
          const nx = 350 + i * 62;
          const ny = 280;
          const item = pipe.damageNumbers.spawn({
            x: nx,
            y: ny,
            damage: 42 + i,
            isCrit: false,
            armorMitigated: false,
            targetId: `norm-${i}`,
            revealDelayMs: 0,
          });
          const spy = createCanvas2DSpy();
          renderBattleCanvas(spy.ctx, makeCanvasSnapshot(tMs), pipe, {
            showAimReticle: false,
            showMinimalHud: false,
          });

          const localBaselines = spy.strokes.filter(
            (st) =>
              st.color === NORMAL_FILL &&
              Math.abs(st.lineWidth - 2) < 0.15 &&
              st.points.length === 2 &&
              item !== null &&
              Math.abs((st.points[0]![0] + st.points[1]![0]) * 0.5 - item.x) < 16 &&
              Math.abs((st.points[0]![1] + st.points[1]![1]) * 0.5 - (item.y + item.fontSizePx * 0.54 * item.scale)) < 12,
          );
          const localBackBaselines = spy.strokes.filter(
            (st) =>
              st.color === STROKE_DARK &&
              Math.abs(st.lineWidth - 3.4) < 0.15 &&
              st.points.length === 2 &&
              item !== null &&
              Math.abs((st.points[0]![0] + st.points[1]![0]) * 0.5 - item.x) < 16 &&
              Math.abs((st.points[0]![1] + st.points[1]![1]) * 0.5 - (item.y + item.fontSizePx * 0.54 * item.scale)) < 12,
          );

          const hasBright = localBaselines.some((st) => st.alpha > 0.2);
          if (hasBright) {
            brightBaselineTimes.push(tMs);
          } else {
            throttledBaselineChecked += 1;
            expect(
              localBackBaselines.length,
              `${modeLabel} throttled normal baseline @ ${tMs}ms must NOT emit dark backing`,
            ).toBe(0);
            for (const base of localBaselines) {
              assert2xThrottledDeltaL(
                `canvas2d:throttled_normal_baseline[${modeLabel}]@${tMs}ms`,
                parseCssHex(base.color),
                base.alpha,
                fullAuditSurfaces,
              );
            }
          }

          pipe.step(100);
        }

        expect(
          brightBaselineTimes.length,
          `${modeLabel} 10 Hz normal storm must emit <= 3 bright baselines/1000ms (got ${brightBaselineTimes.length})`,
        ).toBeLessThanOrEqual(3);
        expect(brightBaselineTimes.length).toBeGreaterThanOrEqual(2);
        expect(throttledBaselineChecked).toBeGreaterThanOrEqual(7);
        for (let k = 1; k < brightBaselineTimes.length; k += 1) {
          expect(brightBaselineTimes[k]! - brightBaselineTimes[k - 1]!).toBeGreaterThanOrEqual(340);
        }
      }

      // 3C. 10 Hz rapid transient particle storm (hit_spark, ash_ring + shell_shard, overpen_trail)
      {
        const pipe = new FeedbackPipeline({
          seed: 4903,
          accessibility: { flashEnabled, flashIntensity },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });
        const brightParticleTimes: number[] = [];
        let throttledParticleChecked = 0;

        for (let i = 0; i < 10; i += 1) {
          const tMs = i * 100;
          const px = 340 + i * 64;
          const py = 280 + (i % 2) * 160;
          const kindSlot = i % 3;
          if (kindSlot === 0) {
            pipe.particles.emitHitSparks(px, py, -Math.PI / 2, { isCrit: true });
          } else if (kindSlot === 1) {
            pipe.particles.emitKillBurst(px, py, 20, -Math.PI / 2, { isBoss: false });
          } else {
            pipe.particles.emitOverPenTrail(px, py + 40, px, py - 40, 2);
          }

          const spy = createCanvas2DSpy();
          renderBattleCanvas(spy.ctx, makeCanvasSnapshot(tMs), pipe, {
            showAimReticle: false,
            showMinimalHud: false,
          });

          const localParticleStrokes = spy.strokes.filter((st) => {
            if (kindSlot === 0) {
              return (
                st.points.length === 2 &&
                Math.hypot(st.points[1]![0] - px, st.points[1]![1] - py) < 2
              );
            }
            if (kindSlot === 1) {
              const isAshRing =
                st.arcs.length === 1 &&
                Math.hypot(st.arcs[0]![0] - px, st.arcs[0]![1] - py) < 2;
              const isShellShard =
                st.points.length === 4 &&
                Math.abs(st.lineWidth - 1.2) < 0.05 &&
                Math.hypot(st.points[0]![0] - px, st.points[0]![1] - py) < 24;
              return isAshRing || isShellShard;
            }
            return (
              st.points.length === 2 &&
              Math.hypot(st.points[0]![0] - px, st.points[0]![1] - (py + 40)) < 2 &&
              Math.hypot(st.points[1]![0] - px, st.points[1]![1] - (py - 40)) < 2
            );
          });

          expect(localParticleStrokes.length, `particle @ ${tMs}ms emitted`).toBeGreaterThanOrEqual(1);
          const maxAlpha = Math.max(...localParticleStrokes.map((st) => st.alpha));
          if (maxAlpha > 0.15) {
            brightParticleTimes.push(tMs);
          } else {
            throttledParticleChecked += 1;
            for (const st of localParticleStrokes) {
              assert2xThrottledDeltaL(
                `canvas2d:throttled_particle(slot=${kindSlot})[${modeLabel}]@${tMs}ms`,
                parseCssHex(st.color),
                st.alpha,
                fullAuditSurfaces,
              );
            }
          }

          pipe.step(100);
        }

        expect(
          brightParticleTimes.length,
          `${modeLabel} 10 Hz transient particle storm must emit <= 3 bright bursts/1000ms (got ${brightParticleTimes.length}: [${brightParticleTimes.join(', ')}])`,
        ).toBeLessThanOrEqual(3);
        expect(brightParticleTimes.length).toBeGreaterThanOrEqual(2);
        expect(throttledParticleChecked).toBeGreaterThanOrEqual(7);
        for (let k = 1; k < brightParticleTimes.length; k += 1) {
          expect(brightParticleTimes[k]! - brightParticleTimes[k - 1]!).toBeGreaterThanOrEqual(340);
        }
      }

      // 3C-ii. Dedicated 10 Hz emitKillBurst storm asserting BOTH ash_ring AND shell_shard strokes/fills
      {
        const pipe = new FeedbackPipeline({
          seed: 4905,
          accessibility: { flashEnabled, flashIntensity },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });
        const brightRingTimes: number[] = [];
        const brightShardTimes: number[] = [];
        let throttledKillChecked = 0;

        for (let i = 0; i < 10; i += 1) {
          const tMs = i * 100;
          const px = 340 + i * 64;
          const py = 260 + (i % 2) * 180;
          pipe.particles.emitKillBurst(px, py, 20, -Math.PI / 2, { isBoss: false });

          const spy = createCanvas2DSpy();
          renderBattleCanvas(spy.ctx, makeCanvasSnapshot(tMs), pipe, {
            showAimReticle: false,
            showMinimalHud: false,
          });

          const ringStrokes = spy.strokes.filter(
            (st) =>
              st.arcs.length === 1 &&
              Math.hypot(st.arcs[0]![0] - px, st.arcs[0]![1] - py) < 2,
          );
          const shardStrokes = spy.strokes.filter(
            (st) =>
              st.points.length === 4 &&
              Math.abs(st.lineWidth - 1.2) < 0.05 &&
              Math.hypot(st.points[0]![0] - px, st.points[0]![1] - py) < 24,
          );
          const shardFills = spy.fills.filter(
            (fl) =>
              fl.points.length === 4 &&
              fl.color === PALETTE.feedback.shellShardFill.toUpperCase() &&
              Math.hypot(fl.points[0]![0] - px, fl.points[0]![1] - py) < 24,
          );
          expect(ringStrokes.length, `${modeLabel} kill @ ${tMs}ms ash_ring strokes`).toBe(2);
          expect(shardStrokes.length, `${modeLabel} kill @ ${tMs}ms shell_shard strokes`).toBeGreaterThanOrEqual(5);
          expect(shardFills.length, `${modeLabel} kill @ ${tMs}ms shell_shard fills`).toBeGreaterThanOrEqual(5);

          const ringBright = Math.max(...ringStrokes.map((st) => st.alpha)) > 0.15;
          const shardBright = Math.max(...shardStrokes.map((st) => st.alpha)) > 0.15;
          expect(
            shardBright,
            `${modeLabel} kill @ ${tMs}ms shell_shard bright state must match ash_ring (${ringBright})`,
          ).toBe(ringBright);

          if (ringBright) {
            brightRingTimes.push(tMs);
          }
          if (shardBright) {
            brightShardTimes.push(tMs);
          } else {
            throttledKillChecked += 1;
            for (const st of [...ringStrokes, ...shardStrokes]) {
              assert2xThrottledDeltaL(
                `canvas2d:throttled_kill_stroke[${modeLabel}]@${tMs}ms`,
                parseCssHex(st.color),
                st.alpha,
                fullAuditSurfaces,
              );
            }
            for (const fl of shardFills) {
              assert2xThrottledDeltaL(
                `canvas2d:throttled_kill_shard_fill[${modeLabel}]@${tMs}ms`,
                parseCssHex(fl.color),
                fl.alpha,
                fullAuditSurfaces,
              );
            }
          }

          pipe.step(100);
        }

        expect(brightRingTimes.length).toBeLessThanOrEqual(3);
        expect(brightShardTimes).toEqual(brightRingTimes);
        expect(brightShardTimes.length).toBeGreaterThanOrEqual(2);
        expect(throttledKillChecked).toBeGreaterThanOrEqual(7);
        for (let k = 1; k < brightShardTimes.length; k += 1) {
          expect(brightShardTimes[k]! - brightShardTimes[k - 1]!).toBeGreaterThanOrEqual(340);
        }
      }
    }

    // 3C-iii. Direct 10 Hz particles.emitMuzzleFlash storm gated <= 3 bright bursts/1000ms
    {
      const pipe = new FeedbackPipeline({
        seed: 4906,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const brightMuzzleTimes: number[] = [];

      for (let i = 0; i < 10; i += 1) {
        const tMs = i * 100;
        const mx = 360 + i * 60;
        const my = 520;
        pipe.particles.emitMuzzleFlash(mx, my, -Math.PI / 2, true);

        const spy = createCanvas2DSpy();
        renderBattleCanvas(spy.ctx, makeCanvasSnapshot(tMs), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const muzzleFills = spy.fills.filter(
          (fl) =>
            fl.points.length === 3 &&
            (fl.color === PALETTE.projectile.core.toUpperCase() ||
              fl.color === PALETTE.projectile.ember.toUpperCase()) &&
            Math.hypot(fl.points[0]![0] - mx, fl.points[0]![1] - my) < 20,
        );
        if (muzzleFills.some((fl) => fl.alpha > 0.15)) {
          brightMuzzleTimes.push(tMs);
        }

        pipe.step(100);
      }

      expect(
        brightMuzzleTimes.length,
        `10 Hz direct emitMuzzleFlash must emit <= 3 bright bursts/1000ms (got ${brightMuzzleTimes.length}: [${brightMuzzleTimes.join(', ')}])`,
      ).toBeLessThanOrEqual(3);
      expect(brightMuzzleTimes.length).toBeGreaterThanOrEqual(2);
      for (let k = 1; k < brightMuzzleTimes.length; k += 1) {
        expect(brightMuzzleTimes[k]! - brightMuzzleTimes[k - 1]!).toBeGreaterThanOrEqual(340);
      }
    }

    // 3D. Explicit CanvasRenderer class & reset() contract
    expect(CANVAS_BRIGHT_COOLDOWN_MS).toBe(340);
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({
      seed: 4904,
      accessibility: { flashEnabled: true, flashIntensity: 1.0 },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });
    pipe.damageNumbers.spawn({
      x: 500,
      y: 300,
      entityX: 500,
      entityY: 300,
      entityRadius: 24,
      damage: 250,
      isCrit: true,
      armorMitigated: false,
      targetId: 'r-c1',
      revealDelayMs: 0,
    });
    pipe.damageNumbers.spawn({
      x: 620,
      y: 300,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r-n1',
      revealDelayMs: 0,
    });
    pipe.particles.emitHitSparks(540, 340, -Math.PI / 2, { isCrit: true });
    pipe.particles.emitMuzzleFlash(540, 520, -Math.PI / 2, true);
    renderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(0), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(renderer.critSlashBrightCooldownMs).toBe(340);
    expect(renderer.normalBaselineBrightCooldownMs).toBe(340);
    expect(renderer.particleBrightCooldownMs).toBe(340);
    expect(renderer.muzzleFlashBrightCooldownMs).toBe(340);

    renderer.reset();
    expect(renderer.critSlashBrightCooldownMs).toBe(0);
    expect(renderer.normalBaselineBrightCooldownMs).toBe(0);
    expect(renderer.particleBrightCooldownMs).toBe(0);
    expect(renderer.muzzleFlashBrightCooldownMs).toBe(0);
    resetCanvasRendererStrobeState(pipe);

    // 3E. [P1 · R49-J3] Non-monotonic elapsedMs (100 -> 50 -> 100 -> 50) fails closed:
    //     NEVER resets cooldowns, NEVER grants +50ms on rebound, NEVER promotes throttled items
    {
      const nmRenderer = new CanvasRenderer();
      const nmPipe = new FeedbackPipeline({
        seed: 4907,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      nmPipe.damageNumbers.spawn({
        x: 360,
        y: 300,
        entityX: 360,
        entityY: 300,
        entityRadius: 24,
        damage: 250,
        isCrit: true,
        armorMitigated: false,
        targetId: 'nm-c0',
        revealDelayMs: 0,
      });
      nmPipe.damageNumbers.spawn({
        x: 420,
        y: 300,
        damage: 55,
        isCrit: false,
        armorMitigated: false,
        targetId: 'nm-n0',
        revealDelayMs: 0,
      });
      nmPipe.particles.emitKillBurst(480, 360, 20, -Math.PI / 2, { isBoss: false });
      nmPipe.particles.emitMuzzleFlash(520, 520, -Math.PI / 2, true);

      nmRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(100), nmPipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(nmRenderer.critSlashBrightCooldownMs).toBe(340);
      expect(nmRenderer.normalBaselineBrightCooldownMs).toBe(340);
      expect(nmRenderer.particleBrightCooldownMs).toBe(340);
      expect(nmRenderer.muzzleFlashBrightCooldownMs).toBe(340);

      // Spawn a throttled crit + normal + kill burst at non-monotonic elapsedMs=50, then oscillate 50 -> 100 -> 50 -> 100
      const throttledCrit = nmPipe.damageNumbers.spawn({
        x: 600,
        y: 300,
        entityX: 600,
        entityY: 300,
        entityRadius: 24,
        damage: 260,
        isCrit: true,
        armorMitigated: false,
        targetId: 'nm-c1',
        revealDelayMs: 0,
      });
      expect(throttledCrit).not.toBeNull();
      nmPipe.damageNumbers.spawn({
        x: 680,
        y: 300,
        damage: 60,
        isCrit: false,
        armorMitigated: false,
        targetId: 'nm-n1',
        revealDelayMs: 0,
      });
      nmPipe.particles.emitKillBurst(740, 360, 20, -Math.PI / 2, { isBoss: false });

      for (const oscElapsed of [50, 100, 50, 100, 50, 100]) {
        const spy = createCanvas2DSpy();
        nmRenderer.render(spy.ctx, makeCanvasSnapshot(oscElapsed), nmPipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        expect(
          nmRenderer.critSlashBrightCooldownMs,
          `non-monotonic elapsedMs=${oscElapsed} must NOT reset or decrement crit cooldown`,
        ).toBe(340);
        expect(
          nmRenderer.normalBaselineBrightCooldownMs,
          `non-monotonic elapsedMs=${oscElapsed} must NOT reset or decrement normal cooldown`,
        ).toBe(340);
        expect(
          nmRenderer.particleBrightCooldownMs,
          `non-monotonic elapsedMs=${oscElapsed} must NOT reset or decrement particle cooldown`,
        ).toBe(340);
        expect(
          nmRenderer.muzzleFlashBrightCooldownMs,
          `non-monotonic elapsedMs=${oscElapsed} must NOT reset or decrement muzzle flash cooldown`,
        ).toBe(340);

        // Throttled crit slash at (throttledCrit.originX, throttledCrit.originY) must NEVER be promoted to bright
        const promotedArms = spy.strokes.filter(
          (st) =>
            st.color === CRIT_GOLD &&
            Math.abs(st.lineWidth - 2.8) < 0.15 &&
            st.points.length === 2 &&
            Math.hypot(
              (st.points[0]![0] + st.points[1]![0]) * 0.5 - throttledCrit!.originX,
              (st.points[0]![1] + st.points[1]![1]) * 0.5 - throttledCrit!.originY,
            ) < 8 &&
            st.alpha > 0.15,
        );
        expect(
          promotedArms.length,
          `non-monotonic elapsedMs=${oscElapsed} must NOT promote throttled crit slash`,
        ).toBe(0);
      }
    }

    // 3F. [P2 · R49-J3] Explicit options.dtMs ∈ {0, -16, NaN, Infinity, -Infinity} is authoritative:
    //     NEVER advances cooldowns even when snapshot.elapsedMs AND item/particle ageMs increase!
    {
      const dtRenderer = new CanvasRenderer();
      const dtPipe = new FeedbackPipeline({
        seed: 4909,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      dtPipe.damageNumbers.spawn({
        x: 420,
        y: 300,
        entityX: 420,
        entityY: 300,
        entityRadius: 24,
        damage: 280,
        isCrit: true,
        armorMitigated: false,
        targetId: 'dt-c0',
        revealDelayMs: 0,
      });
      dtPipe.damageNumbers.spawn({
        x: 520,
        y: 300,
        damage: 48,
        isCrit: false,
        armorMitigated: false,
        targetId: 'dt-n0',
        revealDelayMs: 0,
      });
      dtPipe.particles.emitKillBurst(620, 360, 20, -Math.PI / 2, { isBoss: false });
      dtPipe.particles.emitMuzzleFlash(620, 520, -Math.PI / 2, true);
      dtRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(100), dtPipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(dtRenderer.critSlashBrightCooldownMs).toBe(340);
      expect(dtRenderer.normalBaselineBrightCooldownMs).toBe(340);
      expect(dtRenderer.particleBrightCooldownMs).toBe(340);
      expect(dtRenderer.muzzleFlashBrightCooldownMs).toBe(340);

      let elapsed = 100;
      for (const badDt of [0, -16, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        dtPipe.step(40); // advances tracked item & particle ageMs by +40ms
        elapsed += 500; // advances snapshot.elapsedMs by +500ms
        dtRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(elapsed), dtPipe, {
          dtMs: badDt,
          showAimReticle: false,
          showMinimalHud: false,
        });
        expect(
          dtRenderer.critSlashBrightCooldownMs,
          `explicit dtMs=${String(badDt)} must NOT fall through to elapsedMs/ageMs (crit)`,
        ).toBe(340);
        expect(
          dtRenderer.normalBaselineBrightCooldownMs,
          `explicit dtMs=${String(badDt)} must NOT fall through to elapsedMs/ageMs (normal)`,
        ).toBe(340);
        expect(
          dtRenderer.particleBrightCooldownMs,
          `explicit dtMs=${String(badDt)} must NOT fall through to elapsedMs/ageMs (particle)`,
        ).toBe(340);
        expect(
          dtRenderer.muzzleFlashBrightCooldownMs,
          `explicit dtMs=${String(badDt)} must NOT fall through to elapsedMs/ageMs (muzzleFlash)`,
        ).toBe(340);
      }

      // Positive explicit dtMs advances cooldowns normally
      dtRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(elapsed), dtPipe, {
        dtMs: 340,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(dtRenderer.critSlashBrightCooldownMs).toBe(0);
      expect(dtRenderer.normalBaselineBrightCooldownMs).toBe(0);
      expect(dtRenderer.particleBrightCooldownMs).toBe(0);
      expect(dtRenderer.muzzleFlashBrightCooldownMs).toBe(0);
    }

    expect(CRIT_ACCENT).toBe('#FF6B2B');
  });

  // -------------------------------------------------------------------------
  // 4. [R49-J8 · P2] Canvas2D Crit Slash & Corner Gleams #0E1116 Dark Backing + Hygiene
  // -------------------------------------------------------------------------
  it('4. [R49-J8 · P2] backs bright Canvas2D crit impact slash arms and corner gleams with #0E1116 (+1.8-2.0px, alpha 0.88) clearing >= 3.05:1 over #333845, #464b56, 2x Bulwark/Warder, and #bc8025, plus hygiene redlines', () => {
    const STROKE_DARK = PALETTE.damageNumber.stroke.toUpperCase();
    const CRIT_GOLD = PALETTE.damageNumber.critGold.toUpperCase();
    const CRIT_ACCENT = PALETTE.damageNumber.critAccent.toUpperCase();
    expect(STROKE_DARK).toBe('#0E1116');

    for (const [label, flashEnabled, flashIntensity] of [
      ['Flash-OFF', false, 0],
      ['Flash-ON-100%', true, 1.0],
    ] as const) {
      const pipe = new FeedbackPipeline({
        seed: 4908,
        accessibility: { flashEnabled, flashIntensity },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      const item = pipe.damageNumbers.spawn({
        x: 640,
        y: 320,
        entityX: 640,
        entityY: 320,
        entityRadius: 24,
        damage: 288,
        isCrit: true,
        armorMitigated: false,
        targetId: 'crit-bk',
        revealDelayMs: 0,
      });
      expect(item).not.toBeNull();

      const spy = createCanvas2DSpy();
      renderBattleCanvas(spy.ctx, makeCanvasSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const findMatchingCanvasBack = (fg: RecordedCanvasStroke): RecordedCanvasStroke | undefined =>
        spy.strokes.find(
          (st) =>
            st.color === STROKE_DARK &&
            st.order < fg.order &&
            st.points.length === 2 &&
            fg.points.length === 2 &&
            Math.hypot(st.points[0]![0] - fg.points[0]![0], st.points[0]![1] - fg.points[0]![1]) < 0.2 &&
            Math.hypot(st.points[1]![0] - fg.points[1]![0], st.points[1]![1] - fg.points[1]![1]) < 0.2 &&
            st.lineWidth >= fg.lineWidth + 1.8 - 1e-3 &&
            st.lineWidth <= fg.lineWidth + 2.0 + 1e-3,
        );

      // Lead-in guide tick (#FF6B2B, w=1.8), arm 1 (#FFE066, w=2.8), arm 2 (#FF6B2B, w=2.2)
      const guideFg = spy.strokes.find(
        (st) => st.color === CRIT_ACCENT && Math.abs(st.lineWidth - 1.8) < 0.1 && st.points.length === 2,
      );
      const arm1Fg = spy.strokes.find(
        (st) => st.color === CRIT_GOLD && Math.abs(st.lineWidth - 2.8) < 0.1 && st.points.length === 2,
      );
      const arm2Fg = spy.strokes.find(
        (st) => st.color === CRIT_ACCENT && Math.abs(st.lineWidth - 2.2) < 0.1 && st.points.length === 2,
      );
      // Top-right gold gleam (#FFE066, w=1.6) & bottom-left orange gleam (#FF6B2B, w=1.6)
      const gleamTrFg = spy.strokes.find(
        (st) => st.color === CRIT_GOLD && Math.abs(st.lineWidth - 1.6) < 0.1 && st.points.length === 2,
      );
      const gleamBlFg = spy.strokes.find(
        (st) => st.color === CRIT_ACCENT && Math.abs(st.lineWidth - 1.6) < 0.1 && st.points.length === 2,
      );

      expect(guideFg, `${label}: crit guide tick rendered`).toBeDefined();
      expect(arm1Fg, `${label}: crit slash arm 1 rendered`).toBeDefined();
      expect(arm2Fg, `${label}: crit slash arm 2 rendered`).toBeDefined();
      expect(gleamTrFg, `${label}: crit TR corner gleam rendered`).toBeDefined();
      expect(gleamBlFg, `${label}: crit BL corner gleam rendered`).toBeDefined();

      const arm2Bk = findMatchingCanvasBack(arm2Fg!);
      if (arm2Bk) {
        expect(arm2Bk.order, `${label}: arm 2 backing paints before gold arm 1`).toBeLessThan(arm1Fg!.order);
      }

      for (const [name, fg] of [
        ['crit-guide', guideFg!],
        ['crit-arm1-gold', arm1Fg!],
        ['crit-arm2-accent', arm2Fg!],
        ['corner-gleam-TR', gleamTrFg!],
        ['corner-gleam-BL', gleamBlFg!],
      ] as const) {
        const bk = findMatchingCanvasBack(fg);
        expect(
          bk,
          `${label} ${name} (${fg.color} w=${fg.lineWidth} @ ${fg.alpha.toFixed(2)}) must have #0E1116 dark backing (+1.8-2.0px)`,
        ).toBeDefined();
        expect(bk!.alpha).toBeCloseTo(0.88, 2);
        assertBackedContrastMatrix(
          `canvas2d:${name}[${label}]`,
          parseCssHex(fg.color),
          fg.alpha,
          BACKING_CANVAS_HEX,
          bk!.alpha,
          auditSurfaces,
        );
      }
    }

    // Hygiene redlines across all 3 owned source files
    for (const relPath of [
      'src/render/turretVisuals.ts',
      'src/render/turretAimPreview.ts',
      'src/render/canvasRenderer.ts',
    ]) {
      const src = readFileSync(resolve(process.cwd(), relPath), 'utf8');
      expect(src.match(/\b[Ww]ave\b|zombie|僵尸|丧尸/g), `${relPath}: zero banned terms`).toBeNull();
      expect(
        src.match(/@ts-ignore|eslint-disable|console\.log|Math\.random/g),
        `${relPath}: zero forbidden pragmas/logging/RNG`,
      ).toBeNull();
      expect(src.match(/:\s*any\b|\bas\s+any\b/g), `${relPath}: zero any`).toBeNull();
    }
    for (const webglPath of ['src/render/turretVisuals.ts', 'src/render/turretAimPreview.ts']) {
      const src = readFileSync(resolve(process.cwd(), webglPath), 'utf8');
      expect(src.match(/\.\s*strokePath\s*\(/g), `${webglPath}: zero WebGL strokePath`).toBeNull();
    }
  });
});

// ===========================================================================
// R53 Audit Closure: [R53-P1-1] Throttled Particle Composited |ΔL| & [R53-P1-2] Cross-Channel Refractory Gate
// ===========================================================================

describe('R53 Canvas2D Strobe Closure: Throttled Particle Colors/Cap ([R53-P1-1]) & Global Cross-Channel Refractory Gate ([R53-P1-2])', () => {
  const fullAuditSurfaces = buildAuditSurfaces(true);

  function assertStackedLayersDeltaL(
    label: string,
    layers: ReadonlyArray<{ readonly hex: number; readonly alpha: number }>,
    surfaces: readonly AuditSurface[],
  ): { readonly maxFloat: number; readonly max8Bit: number; readonly worstLabel: string } {
    let maxFloat = 0;
    let max8Bit = 0;
    let worstLabel = '';
    for (const surf of surfaces) {
      let cf = surf.f;
      let c8 = surf.b8;
      for (let i = 0; i < layers.length; i += 1) {
        const layer = layers[i]!;
        const fg = unpackHex(layer.hex);
        cf = blendFloat(fg, layer.alpha, cf);
        c8 = blend8Bit(fg, layer.alpha, c8);
      }
      const dlF = Math.abs(rgbLum(cf) - rgbLum(surf.f));
      const dl8 = Math.abs(rgbLum(c8) - rgbLum(surf.b8));
      if (dlF > maxFloat) {
        maxFloat = dlF;
        worstLabel = surf.label;
      }
      if (dl8 > max8Bit) {
        max8Bit = dl8;
      }
      expect(
        dlF,
        `${label} (${layers.length} layers) float |ΔL|=${dlF.toFixed(5)} over ${surf.label} < ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        dl8,
        `${label} (${layers.length} layers) 8-bit |ΔL|=${dl8.toFixed(5)} over ${surf.label} < ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    }
    return { maxFloat, max8Bit, worstLabel };
  }

  it('5. [R53-P1-1] forces muted Flash-OFF colors on throttled (!isBright) hit_spark / overpen_trail / ash_ring / shell_shard and caps throttled hit_spark strokes <= 8/frame so single & multi-hit composited |ΔL| < 0.09 across #181c23..#4e5460, 2x Bulwark/Warder, and #bc8025', () => {
    const MUTED_SPARK = '#D99226';
    const MUTED_OVERPEN = '#8FA8BE';
    const MUTED_ASH_OUTER = '#B5A692';
    const BRIGHT_WHITE_CORES = new Set([
      PALETTE.projectile.core.toUpperCase(),
      PALETTE.damageNumber.crit.toUpperCase(),
    ]);

    for (const [modeLabel, flashEnabled, flashIntensity] of [
      ['Flash-ON-100%', true, 1.0],
      ['Flash-ON-50%', true, 0.5],
      ['Flash-OFF', false, 0],
    ] as const) {
      // 5A. Single throttled crit hit (4 co-located sparks) & single throttled normal hit (3 co-located sparks)
      for (const [hitLabel, isCrit, expectedCount] of [
        ['single-crit-hit', true, 4],
        ['single-normal-hit', false, 3],
      ] as const) {
        const renderer = new CanvasRenderer();
        const pipe = new FeedbackPipeline({
          seed: 5301,
          accessibility: { flashEnabled, flashIntensity },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });

        // Prime refractory cooldown at t=0 far away
        pipe.particles.emitHitSparks(340, 200, -Math.PI / 2, { isCrit: true });
        renderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        pipe.step(100);

        // Emit single throttled hit at (640, 320)
        const hx = 640;
        const hy = 320;
        pipe.particles.emitHitSparks(hx, hy, -Math.PI / 2, { isCrit });
        const spy = createCanvas2DSpy();
        renderer.render(spy.ctx, makeCanvasSnapshot(100), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const hitStrokes = spy.strokes.filter(
          (st) =>
            st.points.length === 2 &&
            Math.hypot(st.points[1]![0] - hx, st.points[1]![1] - hy) < 2,
        );
        expect(
          hitStrokes.length,
          `${modeLabel}/${hitLabel}: expected ${expectedCount} throttled spark strokes`,
        ).toBe(expectedCount);

        // Composite ALL co-located strokes meeting at impact origin (hx, hy) together!
        assertStackedLayersDeltaL(
          `R53-P1-1:${modeLabel}/${hitLabel}`,
          hitStrokes.map((st) => ({ hex: parseCssHex(st.color), alpha: st.alpha })),
          fullAuditSurfaces,
        );

        for (const st of hitStrokes) {
          expect(
            BRIGHT_WHITE_CORES.has(st.color),
            `${modeLabel}/${hitLabel}: throttled hit_spark leaked near-white Flash-ON color ${st.color}`,
          ).toBe(false);
          expect(st.color, `${modeLabel}/${hitLabel}: throttled hit_spark must use muted ${MUTED_SPARK}`).toBe(
            MUTED_SPARK,
          );
          expect(st.alpha).toBeLessThanOrEqual(0.07);
        }
      }

      // 5B. Multi-hit co-located storm (3 throttled crit hits = 12 sparks at identical origin): capped <= 8 strokes & |ΔL| < 0.09
      {
        const renderer = new CanvasRenderer();
        const pipe = new FeedbackPipeline({
          seed: 5302,
          accessibility: { flashEnabled, flashIntensity },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });

        pipe.particles.emitHitSparks(340, 200, -Math.PI / 2, { isCrit: true });
        renderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        pipe.step(100);

        const hx = 640;
        const hy = 360;
        pipe.particles.emitHitSparks(hx, hy, -Math.PI / 2, { isCrit: true });
        pipe.particles.emitHitSparks(hx, hy, -Math.PI / 2, { isCrit: true });
        pipe.particles.emitHitSparks(hx, hy, -Math.PI / 2, { isCrit: true });

        const spy = createCanvas2DSpy();
        renderer.render(spy.ctx, makeCanvasSnapshot(100), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const stormStrokes = spy.strokes.filter(
          (st) =>
            st.points.length === 2 &&
            Math.hypot(st.points[1]![0] - hx, st.points[1]![1] - hy) < 2,
        );
        expect(
          stormStrokes.length,
          `${modeLabel}/3x-crit-storm: throttled hit_spark strokes must be capped <= 8`,
        ).toBeLessThanOrEqual(8);
        expect(stormStrokes.length).toBeGreaterThanOrEqual(4);

        for (const st of stormStrokes) {
          expect(st.color).toBe(MUTED_SPARK);
        }

        assertStackedLayersDeltaL(
          `R53-P1-1:${modeLabel}/multi-hit-capped(${stormStrokes.length})`,
          stormStrokes.map((st) => ({ hex: parseCssHex(st.color), alpha: st.alpha })),
          fullAuditSurfaces,
        );

        // Advance renderer cooldown >= 340ms WITHOUT retiring the 12 throttled sparks:
        // even the 9th..12th skipped sparks must NEVER be promoted to bright mid-life!
        const spyLater = createCanvas2DSpy();
        renderer.render(spyLater.ctx, makeCanvasSnapshot(500), pipe, {
          dtMs: 340,
          showAimReticle: false,
          showMinimalHud: false,
        });
        const promotedSparks = spyLater.strokes.filter(
          (st) =>
            st.points.length === 2 &&
            Math.hypot(st.points[1]![0] - hx, st.points[1]![1] - hy) < 2 &&
            st.alpha > 0.15,
        );
        expect(
          promotedSparks.length,
          `${modeLabel}: skipped throttled sparks must NEVER promote to bright after cooldown expires`,
        ).toBe(0);
      }

      // 5C. Throttled overpen_trail, ash_ring, and shell_shard force muted colors & stay strictly < 0.09
      {
        const renderer = new CanvasRenderer();
        const pipe = new FeedbackPipeline({
          seed: 5303,
          accessibility: { flashEnabled, flashIntensity },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });

        // Prime cooldown at t=0
        pipe.particles.emitOverPenTrail(340, 260, 340, 180, 2);
        renderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        pipe.step(100);

        const ox = 580;
        const oy = 320;
        const kx = 700;
        const ky = 320;
        pipe.particles.emitOverPenTrail(ox, oy + 40, ox, oy - 40, 2);
        pipe.particles.emitOverPenTrail(ox, oy + 40, ox, oy - 40, 2);
        pipe.particles.emitKillBurst(kx, ky, 20, -Math.PI / 2, { isBoss: false });

        const spy = createCanvas2DSpy();
        renderer.render(spy.ctx, makeCanvasSnapshot(100), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const overPenStrokes = spy.strokes.filter(
          (st) =>
            st.points.length === 2 &&
            Math.hypot(st.points[0]![0] - ox, st.points[0]![1] - (oy + 40)) < 2 &&
            Math.hypot(st.points[1]![0] - ox, st.points[1]![1] - (oy - 40)) < 2,
        );
        expect(overPenStrokes.length).toBe(2);
        for (const st of overPenStrokes) {
          expect(st.color, `${modeLabel}: throttled overpen_trail must use ${MUTED_OVERPEN}`).toBe(
            MUTED_OVERPEN,
          );
        }
        assertStackedLayersDeltaL(
          `R53-P1-1:${modeLabel}/2x-overpen_trail`,
          overPenStrokes.map((st) => ({ hex: parseCssHex(st.color), alpha: st.alpha })),
          fullAuditSurfaces,
        );

        const ringStrokes = spy.strokes.filter(
          (st) =>
            st.arcs.length === 1 &&
            Math.hypot(st.arcs[0]![0] - kx, st.arcs[0]![1] - ky) < 2,
        );
        expect(ringStrokes.length).toBe(2);
        expect(
          ringStrokes[0]!.color,
          `${modeLabel}: throttled ash_ring outer must use muted ${MUTED_ASH_OUTER}`,
        ).toBe(MUTED_ASH_OUTER);
        assertStackedLayersDeltaL(
          `R53-P1-1:${modeLabel}/2x-ash_ring_outer`,
          [
            { hex: parseCssHex(ringStrokes[0]!.color), alpha: ringStrokes[0]!.alpha },
            { hex: parseCssHex(ringStrokes[0]!.color), alpha: ringStrokes[0]!.alpha },
          ],
          fullAuditSurfaces,
        );

        const shardStrokes = spy.strokes.filter(
          (st) =>
            st.points.length === 4 &&
            Math.abs(st.lineWidth - 1.2) < 0.05 &&
            Math.hypot(st.points[0]![0] - kx, st.points[0]![1] - ky) < 24,
        );
        const shardFills = spy.fills.filter(
          (fl) =>
            fl.points.length === 4 &&
            fl.color === PALETTE.feedback.shellShardFill.toUpperCase() &&
            Math.hypot(fl.points[0]![0] - kx, fl.points[0]![1] - ky) < 24,
        );
        expect(shardStrokes.length).toBe(5);
        expect(shardFills.length).toBe(5);
        for (const st of shardStrokes) {
          expect(
            st.color,
            `${modeLabel}: throttled shell_shard rim must use muted ${MUTED_ASH_OUTER}`,
          ).toBe(MUTED_ASH_OUTER);
        }
        const allShardLayers: Array<{ readonly hex: number; readonly alpha: number }> = [];
        for (let i = 0; i < shardFills.length; i += 1) {
          allShardLayers.push({ hex: parseCssHex(shardFills[i]!.color), alpha: shardFills[i]!.alpha });
          allShardLayers.push({ hex: parseCssHex(shardStrokes[i]!.color), alpha: shardStrokes[i]!.alpha });
        }
        assertStackedLayersDeltaL(
          `R53-P1-1:${modeLabel}/5x-shell_shard(fill+rim)`,
          allShardLayers,
          fullAuditSurfaces,
        );
      }
    }
  });

  it('6. [R53-P1-2] enforces shared cross-channel global 340ms refractory gate across muzzle_flash / normal_baseline / crit_slash / particle (<= 3 bright onset frames/1000ms at Flash-ON & Flash-OFF) while keeping same-frame multi-channel hits bright together', () => {
    const CRIT_GOLD = PALETTE.damageNumber.critGold.toUpperCase();
    const NORMAL_FILL = PALETTE.damageNumber.normal.toUpperCase();
    const PROJ_CORE = PALETTE.projectile.core.toUpperCase();
    const PROJ_EMBER = PALETTE.projectile.ember.toUpperCase();

    // 6A. Staggered 4-channel cross-channel storm at Flash-ON (12 frames @ 90ms = 990ms) -> reproduces 12 Hz unpatched, strictly <= 3 bright onset frames patched
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 5310,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });

      const brightOnsetFrames: number[] = [];
      for (let i = 0; i < 12; i += 1) {
        const tMs = i * 90;
        const slot = i % 4;
        const px = 340 + (i % 6) * 110;
        const py = 260 + Math.floor(i / 6) * 200;

        let spawnedNormal: ReturnType<typeof pipe.damageNumbers.spawn> | null = null;
        let spawnedCrit: ReturnType<typeof pipe.damageNumbers.spawn> | null = null;
        if (slot === 0) {
          pipe.particles.emitHitSparks(px, py, -Math.PI / 2, { isCrit: true });
        } else if (slot === 1) {
          spawnedNormal = pipe.damageNumbers.spawn({
            x: px,
            y: py,
            damage: 45 + i,
            isCrit: false,
            armorMitigated: false,
            targetId: `stagger-n-${i}`,
            revealDelayMs: 0,
          });
        } else if (slot === 2) {
          spawnedCrit = pipe.damageNumbers.spawn({
            x: px,
            y: py,
            entityX: px,
            entityY: py,
            entityRadius: 22,
            damage: 240 + i,
            isCrit: true,
            armorMitigated: false,
            targetId: `stagger-c-${i}`,
            revealDelayMs: 0,
          });
        } else {
          pipe.particles.emitMuzzleFlash(px, py, -Math.PI / 2, true);
        }

        const spy = createCanvas2DSpy();
        renderer.render(spy.ctx, makeCanvasSnapshot(tMs), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        let isBrightOnset = false;
        if (slot === 0) {
          isBrightOnset = spy.strokes.some(
            (st) =>
              st.points.length === 2 &&
              Math.hypot(st.points[1]![0] - px, st.points[1]![1] - py) < 2 &&
              st.alpha > 0.15,
          );
        } else if (slot === 1 && spawnedNormal !== null) {
          isBrightOnset = spy.strokes.some(
            (st) =>
              st.color === NORMAL_FILL &&
              Math.abs(st.lineWidth - 2) < 0.15 &&
              st.points.length === 2 &&
              Math.abs((st.points[0]![0] + st.points[1]![0]) * 0.5 - spawnedNormal!.x) < 16 &&
              Math.abs(
                (st.points[0]![1] + st.points[1]![1]) * 0.5 -
                  (spawnedNormal!.y + spawnedNormal!.fontSizePx * 0.54 * spawnedNormal!.scale),
              ) < 12 &&
              st.alpha > 0.2,
          );
        } else if (slot === 2 && spawnedCrit !== null) {
          isBrightOnset = spy.strokes.some(
            (st) =>
              st.color === CRIT_GOLD &&
              Math.abs(st.lineWidth - 2.8) < 0.15 &&
              st.points.length === 2 &&
              Math.hypot(
                (st.points[0]![0] + st.points[1]![0]) * 0.5 - spawnedCrit!.originX,
                (st.points[0]![1] + st.points[1]![1]) * 0.5 - spawnedCrit!.originY,
              ) < 8 &&
              st.alpha > 0.2,
          );
        } else if (slot === 3) {
          isBrightOnset = spy.fills.some(
            (fl) =>
              fl.points.length === 3 &&
              (fl.color === PROJ_CORE || fl.color === PROJ_EMBER) &&
              Math.hypot(fl.points[0]![0] - px, fl.points[0]![1] - py) < 20 &&
              fl.alpha > 0.15,
          );
        }

        if (isBrightOnset) {
          brightOnsetFrames.push(tMs);
        }
        pipe.step(90);
      }

      expect(
        brightOnsetFrames.length,
        `Flash-ON staggered 4-channel storm must emit <= 3 bright onset frames/1000ms (got ${brightOnsetFrames.length}: [${brightOnsetFrames.join(', ')}])`,
      ).toBeLessThanOrEqual(3);
      expect(brightOnsetFrames.length).toBeGreaterThanOrEqual(2);
      for (let k = 1; k < brightOnsetFrames.length; k += 1) {
        expect(brightOnsetFrames[k]! - brightOnsetFrames[k - 1]!).toBeGreaterThanOrEqual(340);
      }
    }

    // 6B. Staggered 3-channel storm at Flash-OFF (normal_baseline -> crit_slash -> particle @ 100ms = 900ms) -> strictly <= 3 bright onset frames
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 5311,
        accessibility: { flashEnabled: false, flashIntensity: 0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });

      const brightOnsetFrames: number[] = [];
      for (let i = 0; i < 10; i += 1) {
        const tMs = i * 100;
        const slot = i % 3;
        const px = 340 + (i % 5) * 130;
        const py = 260 + Math.floor(i / 5) * 200;

        let spawnedNormal: ReturnType<typeof pipe.damageNumbers.spawn> | null = null;
        let spawnedCrit: ReturnType<typeof pipe.damageNumbers.spawn> | null = null;
        if (slot === 0) {
          spawnedNormal = pipe.damageNumbers.spawn({
            x: px,
            y: py,
            damage: 50 + i,
            isCrit: false,
            armorMitigated: false,
            targetId: `off-n-${i}`,
            revealDelayMs: 0,
          });
        } else if (slot === 1) {
          spawnedCrit = pipe.damageNumbers.spawn({
            x: px,
            y: py,
            entityX: px,
            entityY: py,
            entityRadius: 22,
            damage: 250 + i,
            isCrit: true,
            armorMitigated: false,
            targetId: `off-c-${i}`,
            revealDelayMs: 0,
          });
        } else {
          pipe.particles.emitHitSparks(px, py, -Math.PI / 2, { isCrit: true });
        }

        const spy = createCanvas2DSpy();
        renderer.render(spy.ctx, makeCanvasSnapshot(tMs), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        let isBrightOnset = false;
        if (slot === 0 && spawnedNormal !== null) {
          isBrightOnset = spy.strokes.some(
            (st) =>
              st.color === NORMAL_FILL &&
              Math.abs(st.lineWidth - 2) < 0.15 &&
              st.points.length === 2 &&
              Math.abs((st.points[0]![0] + st.points[1]![0]) * 0.5 - spawnedNormal!.x) < 16 &&
              Math.abs(
                (st.points[0]![1] + st.points[1]![1]) * 0.5 -
                  (spawnedNormal!.y + spawnedNormal!.fontSizePx * 0.54 * spawnedNormal!.scale),
              ) < 12 &&
              st.alpha > 0.2,
          );
        } else if (slot === 1 && spawnedCrit !== null) {
          isBrightOnset = spy.strokes.some(
            (st) =>
              st.color === CRIT_GOLD &&
              Math.abs(st.lineWidth - 2.8) < 0.15 &&
              st.points.length === 2 &&
              Math.hypot(
                (st.points[0]![0] + st.points[1]![0]) * 0.5 - spawnedCrit!.originX,
                (st.points[0]![1] + st.points[1]![1]) * 0.5 - spawnedCrit!.originY,
              ) < 8 &&
              st.alpha > 0.2,
          );
        } else if (slot === 2) {
          isBrightOnset = spy.strokes.some(
            (st) =>
              st.points.length === 2 &&
              Math.hypot(st.points[1]![0] - px, st.points[1]![1] - py) < 2 &&
              st.alpha > 0.15,
          );
        }

        if (isBrightOnset) {
          brightOnsetFrames.push(tMs);
        }
        pipe.step(100);
      }

      expect(
        brightOnsetFrames.length,
        `Flash-OFF staggered 3-channel storm must emit <= 3 bright onset frames/1000ms (got ${brightOnsetFrames.length}: [${brightOnsetFrames.join(', ')}])`,
      ).toBeLessThanOrEqual(3);
      expect(brightOnsetFrames.length).toBeGreaterThanOrEqual(2);
      for (let k = 1; k < brightOnsetFrames.length; k += 1) {
        expect(brightOnsetFrames[k]! - brightOnsetFrames[k - 1]!).toBeGreaterThanOrEqual(340);
      }
    }

    // 6C. Same-frame multi-channel impact burst stays bright TOGETHER across ALL 4 channels, then blocks cross-channel onsets (including dtMs=0 / non-monotonic) until 340ms elapse or reset()
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 5312,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });

      const mx = 520;
      const my = 540;
      const sx = 540;
      const sy = 340;
      pipe.particles.emitMuzzleFlash(mx, my, -Math.PI / 2, true);
      pipe.particles.emitHitSparks(sx, sy, -Math.PI / 2, { isCrit: true });
      const norm = pipe.damageNumbers.spawn({
        x: 640,
        y: 300,
        damage: 55,
        isCrit: false,
        armorMitigated: false,
        targetId: 'same-n',
        revealDelayMs: 0,
      });
      const crit = pipe.damageNumbers.spawn({
        x: 420,
        y: 300,
        entityX: 420,
        entityY: 300,
        entityRadius: 24,
        damage: 280,
        isCrit: true,
        armorMitigated: false,
        targetId: 'same-c',
        revealDelayMs: 0,
      });
      expect(norm).not.toBeNull();
      expect(crit).not.toBeNull();

      const spy = createCanvas2DSpy();
      renderer.render(spy.ctx, makeCanvasSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const muzzleBright = spy.fills.some(
        (fl) =>
          fl.points.length === 3 &&
          (fl.color === PROJ_CORE || fl.color === PROJ_EMBER) &&
          Math.hypot(fl.points[0]![0] - mx, fl.points[0]![1] - my) < 20 &&
          fl.alpha > 0.5,
      );
      const sparkBright = spy.strokes.some(
        (st) =>
          st.points.length === 2 &&
          Math.hypot(st.points[1]![0] - sx, st.points[1]![1] - sy) < 2 &&
          st.alpha > 0.5,
      );
      const normalBright = spy.strokes.some(
        (st) =>
          st.color === NORMAL_FILL &&
          Math.abs(st.lineWidth - 2) < 0.15 &&
          st.points.length === 2 &&
          Math.abs((st.points[0]![0] + st.points[1]![0]) * 0.5 - norm!.x) < 16 &&
          st.alpha > 0.5,
      );
      const critBright = spy.strokes.some(
        (st) =>
          st.color === CRIT_GOLD &&
          Math.abs(st.lineWidth - 2.8) < 0.15 &&
          st.points.length === 2 &&
          Math.hypot(
            (st.points[0]![0] + st.points[1]![0]) * 0.5 - crit!.originX,
            (st.points[0]![1] + st.points[1]![1]) * 0.5 - crit!.originY,
          ) < 8 &&
          st.alpha > 0.5,
      );

      expect(muzzleBright, 'same-frame muzzle_flash must remain bright').toBe(true);
      expect(sparkBright, 'same-frame hit_spark must remain bright').toBe(true);
      expect(normalBright, 'same-frame normal_baseline must remain bright').toBe(true);
      expect(critBright, 'same-frame crit_slash must remain bright').toBe(true);
      expect(renderer.globalBrightCooldownMs).toBe(340);

      // Separate renderer: fire ONLY crit_slash at t=100ms, then verify another unused channel (normal_baseline)
      // fails closed on same-timestamp repeat render (dtMs=0), non-monotonic elapsedMs=50, and bad dtMs=NaN/-16
      const isoRenderer = new CanvasRenderer();
      const isoPipe = new FeedbackPipeline({
        seed: 5313,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      isoPipe.damageNumbers.spawn({
        x: 420,
        y: 300,
        entityX: 420,
        entityY: 300,
        entityRadius: 24,
        damage: 260,
        isCrit: true,
        armorMitigated: false,
        targetId: 'iso-c0',
        revealDelayMs: 0,
      });
      isoRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(100), isoPipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(isoRenderer.globalBrightCooldownMs).toBe(340);
      expect(isoRenderer.normalBaselineBrightCooldownMs).toBe(0);

      // Repeat render on frozen frame (dtMs=0) & non-monotonic (50) with fresh normal_baseline must stay throttled!
      const blockedNorm = isoPipe.damageNumbers.spawn({
        x: 680,
        y: 300,
        damage: 52,
        isCrit: false,
        armorMitigated: false,
        targetId: 'iso-n1',
        revealDelayMs: 0,
      });
      expect(blockedNorm).not.toBeNull();
      const spyFrozen = createCanvas2DSpy();
      isoRenderer.render(spyFrozen.ctx, makeCanvasSnapshot(100), isoPipe, {
        dtMs: 0,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(isoRenderer.globalBrightCooldownMs).toBe(340);
      const leakedNormFrozen = spyFrozen.strokes.filter(
        (st) =>
          st.color === NORMAL_FILL &&
          Math.abs(st.lineWidth - 2) < 0.15 &&
          st.points.length === 2 &&
          Math.abs((st.points[0]![0] + st.points[1]![0]) * 0.5 - blockedNorm!.x) < 16 &&
          st.alpha > 0.2,
      );
      expect(leakedNormFrozen.length, 'cross-channel normal_baseline on frozen frame must fail closed').toBe(0);

      // Non-monotonic elapsedMs=50 & invalid dtMs must NOT decrement globalBrightCooldownMs
      isoRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(50), isoPipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(isoRenderer.globalBrightCooldownMs).toBe(340);
      isoRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(900), isoPipe, {
        dtMs: Number.NaN,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(isoRenderer.globalBrightCooldownMs).toBe(340);

      // reset() immediately clears globalBrightCooldownMs
      isoRenderer.reset();
      expect(isoRenderer.globalBrightCooldownMs).toBe(0);
    }
  });
});

// ===========================================================================
// R55 Audit Closure: [R55-D2 · P1] Cross-Run Cooldown Lockout,
// [R55-D1 · P1] Concurrent Throttled Overlap Budgets, & [R55-D3 · P2] Zero-GC Strobe Gate
// ===========================================================================

describe('R55 Canvas2D Closure: Cross-Run Reset ([R55-D2]), Concurrent Throttled Budgets ([R55-D1]), & Zero-GC Strobe Gate ([R55-D3])', () => {
  const fullAuditSurfaces = buildAuditSurfaces(true);

  function assertStackedLayersDeltaL(
    label: string,
    layers: ReadonlyArray<{ readonly hex: number; readonly alpha: number }>,
    surfaces: readonly AuditSurface[],
  ): { readonly maxFloat: number; readonly max8Bit: number; readonly worstLabel: string } {
    let maxFloat = 0;
    let max8Bit = 0;
    let worstLabel = '';
    for (const surf of surfaces) {
      let cf = surf.f;
      let c8 = surf.b8;
      for (let i = 0; i < layers.length; i += 1) {
        const layer = layers[i]!;
        const fg = unpackHex(layer.hex);
        cf = blendFloat(fg, layer.alpha, cf);
        c8 = blend8Bit(fg, layer.alpha, c8);
      }
      const dlF = Math.abs(rgbLum(cf) - rgbLum(surf.f));
      const dl8 = Math.abs(rgbLum(c8) - rgbLum(surf.b8));
      if (dlF > maxFloat) {
        maxFloat = dlF;
        worstLabel = surf.label;
      }
      if (dl8 > max8Bit) {
        max8Bit = dl8;
      }
      expect(
        dlF,
        `${label} (${layers.length} layers) float |ΔL|=${dlF.toFixed(5)} over ${surf.label} < ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        dl8,
        `${label} (${layers.length} layers) 8-bit |ΔL|=${dl8.toFixed(5)} over ${surf.label} < ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    }
    return { maxFloat, max8Bit, worstLabel };
  }

  it('7. [R55-D2 · P1] auto-resets CanvasRenderer strobe cooldowns on FeedbackPipeline.reset() across runs while preserving fail-closed backwards elapsedMs without reset()', () => {
    const CRIT_GOLD = PALETTE.damageNumber.critGold.toUpperCase();
    const NORMAL_FILL = PALETTE.damageNumber.normal.toUpperCase();
    const PROJ_CORE = PALETTE.projectile.core.toUpperCase();
    const PROJ_EMBER = PALETTE.projectile.ember.toUpperCase();

    const pipe = new FeedbackPipeline({
      seed: 5501,
      accessibility: { flashEnabled: true, flashIntensity: 1.0 },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });
    expect(pipe.resetGeneration).toBe(0);

    const emitAllFourChannels = (
      targetPipe: FeedbackPipeline,
      tag: string,
      cx: number,
      cy: number,
    ) => {
      const crit = targetPipe.damageNumbers.spawn({
        x: cx,
        y: cy,
        entityX: cx,
        entityY: cy,
        entityRadius: 24,
        damage: 260,
        isCrit: true,
        armorMitigated: false,
        targetId: `${tag}-crit`,
        revealDelayMs: 0,
      });
      const norm = targetPipe.damageNumbers.spawn({
        x: cx + 110,
        y: cy,
        damage: 55,
        isCrit: false,
        armorMitigated: false,
        targetId: `${tag}-norm`,
        revealDelayMs: 0,
      });
      targetPipe.particles.emitHitSparks(cx + 200, cy + 40, -Math.PI / 2, { isCrit: true });
      targetPipe.particles.emitMuzzleFlash(cx + 260, cy + 160, -Math.PI / 2, true);
      expect(crit).not.toBeNull();
      expect(norm).not.toBeNull();
      return {
        crit: crit!,
        norm: norm!,
        sx: cx + 200,
        sy: cy + 40,
        mx: cx + 260,
        my: cy + 160,
      };
    };

    const detectBrightChannels = (
      spy: ReturnType<typeof createCanvas2DSpy>,
      refs: ReturnType<typeof emitAllFourChannels>,
    ) => ({
      crit: spy.strokes.some(
        (st) =>
          st.color === CRIT_GOLD &&
          Math.abs(st.lineWidth - 2.8) < 0.15 &&
          st.points.length === 2 &&
          Math.hypot(
            (st.points[0]![0] + st.points[1]![0]) * 0.5 - refs.crit.originX,
            (st.points[0]![1] + st.points[1]![1]) * 0.5 - refs.crit.originY,
          ) < 8 &&
          st.alpha > 0.5,
      ),
      normal: spy.strokes.some(
        (st) =>
          st.color === NORMAL_FILL &&
          Math.abs(st.lineWidth - 2) < 0.15 &&
          st.points.length === 2 &&
          Math.abs((st.points[0]![0] + st.points[1]![0]) * 0.5 - refs.norm.x) < 16 &&
          st.alpha > 0.5,
      ),
      particle: spy.strokes.some(
        (st) =>
          st.points.length === 2 &&
          Math.hypot(st.points[1]![0] - refs.sx, st.points[1]![1] - refs.sy) < 2 &&
          st.alpha > 0.5,
      ),
      muzzle: spy.fills.some(
        (fl) =>
          fl.points.length === 3 &&
          (fl.color === PROJ_CORE || fl.color === PROJ_EMBER) &&
          Math.hypot(fl.points[0]![0] - refs.mx, fl.points[0]![1] - refs.my) < 20 &&
          fl.alpha > 0.5,
      ),
    });

    // Run 1: advance up to elapsedMs = 5000ms through WeakMap-cached renderBattleCanvas
    renderBattleCanvas(createCanvas2DSpy().ctx, makeCanvasSnapshot(0), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    const run1Refs = emitAllFourChannels(pipe, 'run1-end', 420, 300);
    const spyRun1 = createCanvas2DSpy();
    renderBattleCanvas(spyRun1.ctx, makeCanvasSnapshot(5000), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(detectBrightChannels(spyRun1, run1Refs)).toEqual({
      crit: true,
      normal: true,
      particle: true,
      muzzle: true,
    });

    // Run 2: pipeline.reset() increments resetGeneration and immediately unblocks ALL 4 channels at elapsedMs = 0, 350, 700
    pipe.reset();
    expect(pipe.resetGeneration).toBe(1);

    for (const tMs of [0, 350, 700]) {
      const refs = emitAllFourChannels(pipe, `run2-${tMs}`, 420, 300);
      const spy = createCanvas2DSpy();
      renderBattleCanvas(spy.ctx, makeCanvasSnapshot(tMs), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        detectBrightChannels(spy, refs),
        `Run 2 @ elapsedMs=${tMs}ms after pipe.reset() must fire all 4 bright channels immediately`,
      ).toEqual({
        crit: true,
        normal: true,
        particle: true,
        muzzle: true,
      });
      pipe.step(350);
    }

    // Backwards elapsedMs WITHOUT pipe.reset() MUST STILL fail closed (never auto-reset cooldowns!)
    const blockedRefs = emitAllFourChannels(pipe, 'backwards-no-reset', 420, 320);
    const spyBack0 = createCanvas2DSpy();
    renderBattleCanvas(spyBack0.ctx, makeCanvasSnapshot(0), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(
      detectBrightChannels(spyBack0, blockedRefs),
      'backwards elapsedMs=0 WITHOUT pipe.reset() must fail closed across all 4 channels',
    ).toEqual({
      crit: false,
      normal: false,
      particle: false,
      muzzle: false,
    });

    const blockedRefs2 = emitAllFourChannels(pipe, 'backwards-rebound', 460, 320);
    const spyBack350 = createCanvas2DSpy();
    renderBattleCanvas(spyBack350.ctx, makeCanvasSnapshot(350), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(
      detectBrightChannels(spyBack350, blockedRefs2),
      'rebound elapsedMs=350 (< 700) WITHOUT pipe.reset() must remain locked closed',
    ).toEqual({
      crit: false,
      normal: false,
      particle: false,
      muzzle: false,
    });

    // Direct CanvasRenderer instance also auto-resets on pipe.reset() and preserves backwards fail-closed
    const directRenderer = new CanvasRenderer();
    const directPipe = new FeedbackPipeline({
      seed: 5502,
      accessibility: { flashEnabled: true, flashIntensity: 1.0 },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });
    emitAllFourChannels(directPipe, 'dir-run1', 420, 300);
    directRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(5000), directPipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(directRenderer.globalBrightCooldownMs).toBe(340);

    directPipe.reset();
    expect(directPipe.resetGeneration).toBe(1);
    const directRun2Refs = emitAllFourChannels(directPipe, 'dir-run2', 420, 300);
    const spyDirectRun2 = createCanvas2DSpy();
    directRenderer.render(spyDirectRun2.ctx, makeCanvasSnapshot(0), directPipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(detectBrightChannels(spyDirectRun2, directRun2Refs)).toEqual({
      crit: true,
      normal: true,
      particle: true,
      muzzle: true,
    });
    expect(directRenderer.globalBrightCooldownMs).toBe(340);

    // Non-monotonic backwards elapsedMs without pipe.reset() keeps cooldown locked at 340
    directRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(-50), directPipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(directRenderer.globalBrightCooldownMs).toBe(340);

    // Subcase A: Reusing ONE CanvasRenderer across pipeA (t=5000ms, resetGeneration=0) ->
    //            fresh pipeB (t=0ms, resetGeneration=0) immediately unlocks all 4 bright channels
    //            at t=0 (and t=350) without cooldown lockout OR decision-ring ID collisions!
    {
      const sharedRenderer = new CanvasRenderer();
      const pipeA = new FeedbackPipeline({
        seed: 5503,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      expect(pipeA.resetGeneration).toBe(0);

      // Prime cooldown at t=4900ms via particle so pipeA's damageNumbers IDs start at 1, 2 at t=5000ms
      pipeA.particles.emitHitSparks(360, 220, -Math.PI / 2, { isCrit: true });
      sharedRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(4900), pipeA, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(sharedRenderer.globalBrightCooldownMs).toBe(340);

      // Step 100ms to t=5000ms: emit all 4 channels on pipeA (all throttled, cooldown=240ms,
      // and decision rings record pipeA's crit.id=1 & norm.id=2 as bright=0!)
      pipeA.step(100);
      const pipeARefs = emitAllFourChannels(pipeA, 'pipeA-t5000', 420, 300);
      const spyPipeA = createCanvas2DSpy();
      sharedRenderer.render(spyPipeA.ctx, makeCanvasSnapshot(5000), pipeA, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(detectBrightChannels(spyPipeA, pipeARefs)).toEqual({
        crit: false,
        normal: false,
        particle: false,
        muzzle: false,
      });
      expect(sharedRenderer.globalBrightCooldownMs).toBe(240);

      // Switch to brand-new pipeB (also resetGeneration=0, fresh IDs colliding with pipeA's 1 & 2)
      const pipeB = new FeedbackPipeline({
        seed: 5504,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      expect(pipeB.resetGeneration).toBe(0);
      const pipeBRefs0 = emitAllFourChannels(pipeB, 'pipeB-t0', 420, 300);
      expect(pipeBRefs0.crit.id, 'fresh pipeB crit.id collides with pipeA throttled ring entry').toBe(
        pipeARefs.crit.id,
      );
      expect(pipeBRefs0.norm.id, 'fresh pipeB norm.id collides with pipeA throttled ring entry').toBe(
        pipeARefs.norm.id,
      );

      const spyPipeB0 = createCanvas2DSpy();
      sharedRenderer.render(spyPipeB0.ctx, makeCanvasSnapshot(0), pipeB, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        detectBrightChannels(spyPipeB0, pipeBRefs0),
        'switching CanvasRenderer from pipeA(t=5000,gen=0) to fresh pipeB(t=0,gen=0) must unlock all 4 bright channels without ID collision',
      ).toEqual({
        crit: true,
        normal: true,
        particle: true,
        muzzle: true,
      });
      expect(sharedRenderer.globalBrightCooldownMs).toBe(340);

      // Verify lastElapsedMs also reset from 5000ms to 0ms: advancing pipeB to t=350ms unlocks again
      pipeB.step(350);
      const pipeBRefs350 = emitAllFourChannels(pipeB, 'pipeB-t350', 420, 300);
      const spyPipeB350 = createCanvas2DSpy();
      sharedRenderer.render(spyPipeB350.ctx, makeCanvasSnapshot(350), pipeB, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        detectBrightChannels(spyPipeB350, pipeBRefs350),
        'pipeB @ t=350ms must advance monotonically from 0ms (not stuck behind pipeA 5000ms)',
      ).toEqual({
        crit: true,
        normal: true,
        particle: true,
        muzzle: true,
      });
    }

    // Subcase B: Manual renderer.reset() followed by render(pipeA) re-binds lastPipelineRef
    //            cleanly and still detects a subsequent pipeA.reset()!
    {
      const manualRenderer = new CanvasRenderer();
      const pipeM = new FeedbackPipeline({
        seed: 5505,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      expect(pipeM.resetGeneration).toBe(0);

      // Initial render binds pipeM, then explicit manual renderer.reset() clears tracking state
      manualRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(1000), pipeM, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      manualRenderer.reset();
      expect(manualRenderer.globalBrightCooldownMs).toBe(0);

      // Re-bind pipeM at t=5000ms after manual reset()
      const rebindRefs = emitAllFourChannels(pipeM, 'manual-rebind', 420, 300);
      const spyRebind = createCanvas2DSpy();
      manualRenderer.render(spyRebind.ctx, makeCanvasSnapshot(5000), pipeM, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(detectBrightChannels(spyRebind, rebindRefs)).toEqual({
        crit: true,
        normal: true,
        particle: true,
        muzzle: true,
      });
      expect(manualRenderer.globalBrightCooldownMs).toBe(340);

      // Subsequent pipeM.reset() MUST still be detected after manual renderer.reset() re-bind!
      pipeM.reset();
      expect(pipeM.resetGeneration).toBe(1);
      const postResetRefs = emitAllFourChannels(pipeM, 'manual-post-reset', 420, 300);
      const spyPostReset = createCanvas2DSpy();
      manualRenderer.render(spyPostReset.ctx, makeCanvasSnapshot(0), pipeM, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        detectBrightChannels(spyPostReset, postResetRefs),
        'after manual renderer.reset() + render(pipeM), subsequent pipeM.reset() must still auto-reset all 4 channels',
      ).toEqual({
        crit: true,
        normal: true,
        particle: true,
        muzzle: true,
      });
      expect(manualRenderer.globalBrightCooldownMs).toBe(340);
    }
  });

  it('8. [R55-D1 · P1] scales concurrent throttled (!isBright) budgets for critSlash (4x/8x), normalBaseline (4x/8x), shell_shard (6x Boss & 12x multi-kill), ash_ring (6x), and overpen_trail (6x) strictly < 0.09 (float & 8-bit) across all 64 surfaces without mid-life promotion', () => {
    const CRIT_GOLD = PALETTE.damageNumber.critGold.toUpperCase();
    const CRIT_ACCENT = PALETTE.damageNumber.critAccent.toUpperCase();
    const NORMAL_FILL = PALETTE.damageNumber.normal.toUpperCase();
    const STROKE_DARK = PALETTE.damageNumber.stroke.toUpperCase();
    const MUTED_OVERPEN = '#8FA8BE';
    const MUTED_ASH_OUTER = '#B5A692';

    for (const [modeLabel, flashEnabled, flashIntensity] of [
      ['Flash-ON-100%', true, 1.0],
      ['Flash-OFF', false, 0],
    ] as const) {
      // 8A. 4x and 8x co-located throttled critSlash X-intersections (active + pending mix)
      for (const slashCount of [4, 8] as const) {
        const renderer = new CanvasRenderer();
        const pipe = new FeedbackPipeline({
          seed: 5510 + slashCount,
          accessibility: { flashEnabled, flashIntensity },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });

        // Prime refractory cooldown at t=0 far away
        pipe.damageNumbers.spawn({
          x: 360,
          y: 220,
          entityX: 360,
          entityY: 220,
          entityRadius: 24,
          damage: 250,
          isCrit: true,
          armorMitigated: false,
          targetId: 'prime-c',
          revealDelayMs: 0,
        });
        renderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        pipe.step(100);

        const ox = 640;
        const oy = 320;
        for (let i = 0; i < slashCount; i += 1) {
          pipe.damageNumbers.spawn({
            x: ox,
            y: oy,
            entityX: ox,
            entityY: oy,
            entityRadius: 24,
            damage: 260 + i,
            isCrit: true,
            armorMitigated: false,
            targetId: `co-crit-${i}`,
            revealDelayMs: i < slashCount / 2 ? 0 : 40,
          });
        }

        const spy = createCanvas2DSpy();
        renderer.render(spy.ctx, makeCanvasSnapshot(100), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const goldArms = spy.strokes.filter(
          (st) =>
            st.color === CRIT_GOLD &&
            Math.abs(st.lineWidth - 2.8) < 0.15 &&
            st.points.length === 2 &&
            Math.hypot((st.points[0]![0] + st.points[1]![0]) * 0.5 - ox, (st.points[0]![1] + st.points[1]![1]) * 0.5 - oy) < 40,
        );
        const accentArms = spy.strokes.filter(
          (st) =>
            st.color === CRIT_ACCENT &&
            Math.abs(st.lineWidth - 2.2) < 0.15 &&
            st.points.length === 2 &&
            Math.hypot((st.points[0]![0] + st.points[1]![0]) * 0.5 - ox, (st.points[0]![1] + st.points[1]![1]) * 0.5 - oy) < 40,
        );
        const darkBackArms = spy.strokes.filter(
          (st) =>
            st.color === STROKE_DARK &&
            st.lineWidth >= 4.0 &&
            st.points.length === 2 &&
            Math.hypot((st.points[0]![0] + st.points[1]![0]) * 0.5 - ox, (st.points[0]![1] + st.points[1]![1]) * 0.5 - oy) < 40,
        );

        expect(goldArms.length, `${modeLabel}/${slashCount}x-critSlash gold arms`).toBe(slashCount);
        expect(accentArms.length, `${modeLabel}/${slashCount}x-critSlash accent arms`).toBe(slashCount);
        expect(darkBackArms.length, `${modeLabel}/${slashCount}x-critSlash unbacked`).toBe(0);

        const xLayers: Array<{ readonly hex: number; readonly alpha: number }> = [];
        for (let i = 0; i < slashCount; i += 1) {
          xLayers.push({ hex: parseCssHex(goldArms[i]!.color), alpha: goldArms[i]!.alpha });
          xLayers.push({ hex: parseCssHex(accentArms[i]!.color), alpha: accentArms[i]!.alpha });
        }
        assertStackedLayersDeltaL(
          `R55-D1:${modeLabel}/${slashCount}x-critSlash-X`,
          xLayers,
          fullAuditSurfaces,
        );

        // Cooldown expiry mid-life must NEVER promote any of the concurrent throttled slashes!
        const spyLater = createCanvas2DSpy();
        renderer.render(spyLater.ctx, makeCanvasSnapshot(500), pipe, {
          dtMs: 340,
          showAimReticle: false,
          showMinimalHud: false,
        });
        const promoted = spyLater.strokes.filter(
          (st) =>
            st.color === CRIT_GOLD &&
            Math.abs(st.lineWidth - 2.8) < 0.15 &&
            st.points.length === 2 &&
            Math.hypot((st.points[0]![0] + st.points[1]![0]) * 0.5 - ox, (st.points[0]![1] + st.points[1]![1]) * 0.5 - oy) < 40 &&
            st.alpha > 0.15,
        );
        expect(promoted.length, `${modeLabel}/${slashCount}x-critSlash must not promote mid-life`).toBe(0);
      }

      // 8B. 4x and 8x concurrent throttled normalBaseline strokes
      for (const baseCount of [4, 8] as const) {
        const renderer = new CanvasRenderer();
        const pipe = new FeedbackPipeline({
          seed: 5520 + baseCount,
          accessibility: { flashEnabled, flashIntensity },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });

        pipe.damageNumbers.spawn({
          x: 360,
          y: 220,
          damage: 40,
          isCrit: false,
          armorMitigated: false,
          targetId: 'prime-n',
          revealDelayMs: 0,
        });
        renderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        pipe.step(100); // expires prime-n's 100ms baseline

        for (let i = 0; i < baseCount; i += 1) {
          pipe.damageNumbers.spawn({
            x: 640,
            y: 320,
            damage: 50 + i,
            isCrit: false,
            armorMitigated: false,
            targetId: `co-norm-${i}`,
            revealDelayMs: 0,
          });
        }

        const spy = createCanvas2DSpy();
        renderer.render(spy.ctx, makeCanvasSnapshot(100), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const baselines = spy.strokes.filter(
          (st) => st.color === NORMAL_FILL && Math.abs(st.lineWidth - 2) < 0.15 && st.points.length === 2,
        );
        const darkBackBaselines = spy.strokes.filter(
          (st) => st.color === STROKE_DARK && Math.abs(st.lineWidth - 3.4) < 0.15 && st.points.length === 2,
        );
        expect(baselines.length, `${modeLabel}/${baseCount}x-normalBaseline count`).toBe(baseCount);
        expect(darkBackBaselines.length, `${modeLabel}/${baseCount}x-normalBaseline unbacked`).toBe(0);

        assertStackedLayersDeltaL(
          `R55-D1:${modeLabel}/${baseCount}x-normalBaseline`,
          baselines.map((st) => ({ hex: parseCssHex(st.color), alpha: st.alpha })),
          fullAuditSurfaces,
        );

        const spyLater = createCanvas2DSpy();
        renderer.render(spyLater.ctx, makeCanvasSnapshot(500), pipe, {
          dtMs: 340,
          showAimReticle: false,
          showMinimalHud: false,
        });
        const promotedNorm = spyLater.strokes.filter(
          (st) =>
            st.color === NORMAL_FILL &&
            Math.abs(st.lineWidth - 2) < 0.15 &&
            st.points.length === 2 &&
            st.alpha > 0.15,
        );
        expect(promotedNorm.length, `${modeLabel}/${baseCount}x-normalBaseline must not promote mid-life`).toBe(0);
      }

      // 8C. 6x Boss default-color shell_shard & 12x multi-kill shell_shard (fill + rim)
      for (const [burstLabel, bossKills, expectedShards] of [
        ['6x-boss-default-shell_shard', 1, 6],
        ['12x-multikill-shell_shard', 2, 12],
      ] as const) {
        const renderer = new CanvasRenderer();
        const pipe = new FeedbackPipeline({
          seed: 5530 + expectedShards,
          accessibility: { flashEnabled, flashIntensity },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });

        pipe.particles.emitHitSparks(340, 200, -Math.PI / 2, { isCrit: true });
        renderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        pipe.step(100);

        const kx = 640;
        const ky = 320;
        for (let b = 0; b < bossKills; b += 1) {
          pipe.particles.emitKillBurst(kx, ky, 24, -Math.PI / 2, { isBoss: true });
        }

        const spy = createCanvas2DSpy();
        renderer.render(spy.ctx, makeCanvasSnapshot(100), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const shardStrokes = spy.strokes.filter(
          (st) =>
            st.points.length === 4 &&
            Math.abs(st.lineWidth - 1.2) < 0.05 &&
            Math.hypot(st.points[0]![0] - kx, st.points[0]![1] - ky) < 32,
        );
        const shardFills = spy.fills.filter(
          (fl) =>
            fl.points.length === 4 &&
            fl.color === PALETTE.feedback.shellShardFill.toUpperCase() &&
            Math.hypot(fl.points[0]![0] - kx, fl.points[0]![1] - ky) < 32,
        );
        expect(shardStrokes.length, `${modeLabel}/${burstLabel} rim count`).toBe(expectedShards);
        expect(shardFills.length, `${modeLabel}/${burstLabel} fill count`).toBe(expectedShards);

        const shardLayers: Array<{ readonly hex: number; readonly alpha: number }> = [];
        for (let i = 0; i < expectedShards; i += 1) {
          expect(shardStrokes[i]!.color).toBe(MUTED_ASH_OUTER);
          shardLayers.push({ hex: parseCssHex(shardFills[i]!.color), alpha: shardFills[i]!.alpha });
          shardLayers.push({ hex: parseCssHex(shardStrokes[i]!.color), alpha: shardStrokes[i]!.alpha });
        }
        assertStackedLayersDeltaL(
          `R55-D1:${modeLabel}/${burstLabel}`,
          shardLayers,
          fullAuditSurfaces,
        );
      }

      // 8D. 6x co-located throttled ash_ring & 6x co-located throttled overpen_trail
      {
        const renderer = new CanvasRenderer();
        const pipe = new FeedbackPipeline({
          seed: 5540,
          accessibility: { flashEnabled, flashIntensity },
          roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
        });

        pipe.particles.emitOverPenTrail(340, 260, 340, 180, 2);
        renderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        pipe.step(100);

        const rx = 680;
        const ry = 320;
        const tx = 540;
        const ty = 320;
        for (let i = 0; i < 6; i += 1) {
          pipe.particles.emitKillBurst(rx, ry, 20, -Math.PI / 2, { isBoss: false });
          pipe.particles.emitOverPenTrail(tx, ty + 40, tx, ty - 40, 2);
        }

        const spy = createCanvas2DSpy();
        renderer.render(spy.ctx, makeCanvasSnapshot(100), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const ringStrokes = spy.strokes.filter(
          (st) => st.arcs.length === 1 && Math.hypot(st.arcs[0]![0] - rx, st.arcs[0]![1] - ry) < 2,
        );
        expect(ringStrokes.length, `${modeLabel}/6x-ash_ring outer+inner strokes`).toBe(12);
        assertStackedLayersDeltaL(
          `R55-D1:${modeLabel}/6x-ash_ring(outer+inner)`,
          ringStrokes.map((st) => ({ hex: parseCssHex(st.color), alpha: st.alpha })),
          fullAuditSurfaces,
        );

        const overPenStrokes = spy.strokes.filter(
          (st) =>
            st.points.length === 2 &&
            Math.hypot(st.points[0]![0] - tx, st.points[0]![1] - (ty + 40)) < 2 &&
            Math.hypot(st.points[1]![0] - tx, st.points[1]![1] - (ty - 40)) < 2,
        );
        expect(overPenStrokes.length, `${modeLabel}/6x-overpen_trail strokes`).toBe(6);
        for (const st of overPenStrokes) {
          expect(st.color).toBe(MUTED_OVERPEN);
        }
        assertStackedLayersDeltaL(
          `R55-D1:${modeLabel}/6x-overpen_trail`,
          overPenStrokes.map((st) => ({ hex: parseCssHex(st.color), alpha: st.alpha })),
          fullAuditSurfaces,
        );

        // Advance cooldown >= 340ms: none of the 6 throttled rings/trails/shards may promote mid-life
        const spyLater = createCanvas2DSpy();
        renderer.render(spyLater.ctx, makeCanvasSnapshot(500), pipe, {
          dtMs: 340,
          showAimReticle: false,
          showMinimalHud: false,
        });
        const promotedRing = spyLater.strokes.filter(
          (st) =>
            st.arcs.length === 1 &&
            Math.hypot(st.arcs[0]![0] - rx, st.arcs[0]![1] - ry) < 2 &&
            st.alpha > 0.15,
        );
        const promotedTrail = spyLater.strokes.filter(
          (st) =>
            st.points.length === 2 &&
            Math.hypot(st.points[0]![0] - tx, st.points[0]![1] - (ty + 40)) < 2 &&
            st.alpha > 0.15,
        );
        expect(promotedRing.length, `${modeLabel}/6x-ash_ring must not promote mid-life`).toBe(0);
        expect(promotedTrail.length, `${modeLabel}/6x-overpen_trail must not promote mid-life`).toBe(0);
      }
    }
  });

  it('9. [R55-D3 · P2] eliminates per-frame Set.clear()/Set.add() churn across 120 frames in CanvasRenderer while preserving stale decision pruning', () => {
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({
      seed: 5550,
      accessibility: { flashEnabled: true, flashIntensity: 1.0 },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });
    const spy = createCanvas2DSpy();

    // 9A. Hot render path over 120 frames (60Hz x 2s) must make ZERO Set.clear() / Set.add() calls
    let setClearCount = 0;
    let setAddCount = 0;
    const origSetClear = Set.prototype.clear;
    const origSetAdd = Set.prototype.add;
    let countingRender = false;
    Set.prototype.clear = function patchedClear(this: Set<unknown>): void {
      if (countingRender) {
        setClearCount += 1;
      }
      origSetClear.call(this);
    };
    Set.prototype.add = function patchedAdd(this: Set<unknown>, value: unknown): Set<unknown> {
      if (countingRender) {
        setAddCount += 1;
      }
      return origSetAdd.call(this, value);
    };

    try {
      for (let frame = 0; frame < 120; frame += 1) {
        const tMs = frame * 16.67;
        if (frame % 3 === 0) {
          pipe.damageNumbers.spawn({
            x: 420 + (frame % 7) * 60,
            y: 300,
            entityX: 420 + (frame % 7) * 60,
            entityY: 300,
            entityRadius: 22,
            damage: 240 + frame,
            isCrit: true,
            armorMitigated: false,
            targetId: `gc-c-${frame}`,
            revealDelayMs: 0,
          });
          pipe.damageNumbers.spawn({
            x: 440 + (frame % 7) * 60,
            y: 340,
            damage: 45 + frame,
            isCrit: false,
            armorMitigated: false,
            targetId: `gc-n-${frame}`,
            revealDelayMs: 0,
          });
          pipe.particles.emitHitSparks(500 + (frame % 5) * 40, 320, -Math.PI / 2, { isCrit: true });
          pipe.particles.emitKillBurst(560 + (frame % 5) * 40, 320, 20, -Math.PI / 2, { isBoss: false });
          pipe.particles.emitOverPenTrail(600, 360, 600, 280, 2);
          pipe.particles.emitMuzzleFlash(640, 540, -Math.PI / 2, true);
        }

        const snap = makeCanvasSnapshot(tMs);
        countingRender = true;
        renderer.render(spy.ctx, snap, pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        countingRender = false;
        pipe.step(16.67);
      }
    } finally {
      countingRender = false;
      Set.prototype.clear = origSetClear;
      Set.prototype.add = origSetAdd;
    }

    expect(setClearCount, 'CanvasRenderer.render() must invoke Set.prototype.clear 0 times over 120 frames').toBe(0);
    expect(setAddCount, 'CanvasRenderer.render() must invoke Set.prototype.add 0 times over 120 frames').toBe(0);

    // 9B. Stale decision pruning: once an active throttled ID expires and a frame renders without it,
    //     it must be pruned (and NOT retained indefinitely), whereas still-active IDs stay locked!
    const pruneRenderer = new CanvasRenderer();
    const prunePipe = new FeedbackPipeline({
      seed: 5551,
      accessibility: { flashEnabled: true, flashIntensity: 1.0 },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });

    // Frame 1 (t=0): prime cooldown on all 4 channels
    prunePipe.damageNumbers.spawn({
      x: 380,
      y: 300,
      entityX: 380,
      entityY: 300,
      entityRadius: 22,
      damage: 250,
      isCrit: true,
      armorMitigated: false,
      targetId: 'p-c0',
      revealDelayMs: 0,
    });
    prunePipe.damageNumbers.spawn({
      x: 460,
      y: 300,
      damage: 45,
      isCrit: false,
      armorMitigated: false,
      targetId: 'p-n0',
      revealDelayMs: 0,
    });
    prunePipe.particles.emitHitSparks(540, 320, -Math.PI / 2, { isCrit: true });
    prunePipe.particles.emitMuzzleFlash(620, 520, -Math.PI / 2, true);
    pruneRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(0), prunePipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });

    // Frame 2 (t=100): spawn throttled crit, normal, particle, and muzzle_flash
    prunePipe.step(100);
    const thCrit = prunePipe.damageNumbers.spawn({
      x: 420,
      y: 320,
      entityX: 420,
      entityY: 320,
      entityRadius: 22,
      damage: 260,
      isCrit: true,
      armorMitigated: false,
      targetId: 'p-c1',
      revealDelayMs: 0,
    })!;
    const thNorm = prunePipe.damageNumbers.spawn({
      x: 500,
      y: 320,
      damage: 50,
      isCrit: false,
      armorMitigated: false,
      targetId: 'p-n1',
      revealDelayMs: 0,
    })!;
    prunePipe.particles.emitHitSparks(580, 320, -Math.PI / 2, { isCrit: true });
    prunePipe.particles.emitMuzzleFlash(660, 520, -Math.PI / 2, true);
    const activeParticlesAt100 = prunePipe.particles.getActiveView();
    const thSparkId = activeParticlesAt100.find((p) => p.kind === 'hit_spark' && Math.abs(p.x - 580) < 2)!.id;
    const thMuzzleId = activeParticlesAt100.find((p) => p.kind === 'muzzle_flash' && Math.abs(p.x - 660) < 2)!.id;

    pruneRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(100), prunePipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });

    // Frame 3 (t=500, cooldown expired): items still alive in pool -> MUST stay locked throttled (NOT pruned!)
    pruneRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(500), prunePipe, {
      dtMs: 340,
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(pruneRenderer.resolveCritSlashBright(thCrit.id)).toBe(false);
    expect(pruneRenderer.resolveNormalBaselineBright(thNorm.id)).toBe(false);
    expect(pruneRenderer.resolveParticleBright(thSparkId)).toBe(false);
    expect(pruneRenderer.resolveMuzzleFlashBright(thMuzzleId)).toBe(false);

    // Frame 4 (t=2500): advance pool so all items expire, render empty frame -> stale IDs MUST be pruned!
    prunePipe.step(2000);
    expect(prunePipe.damageNumbers.getActiveView().length).toBe(0);
    expect(prunePipe.particles.getActiveView().length).toBe(0);
    pruneRenderer.render(createCanvas2DSpy().ctx, makeCanvasSnapshot(2500), prunePipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(pruneRenderer.globalBrightCooldownMs).toBe(0);

    // Now that all stale IDs are pruned and cooldowns are 0, each recycled ID gets a fresh bright decision!
    expect(pruneRenderer.resolveCritSlashBright(thCrit.id)).toBe(true);
    expect(pruneRenderer.resolveNormalBaselineBright(thNorm.id)).toBe(true);
    expect(pruneRenderer.resolveParticleBright(thSparkId)).toBe(true);
    expect(pruneRenderer.resolveMuzzleFlashBright(thMuzzleId)).toBe(true);

    // Static check: canvasRenderer.ts has zero Set allocations
    const canvasSrc = readFileSync(resolve(process.cwd(), 'src/render/canvasRenderer.ts'), 'utf8');
    expect(canvasSrc.match(/\bnew\s+Set\b/g), 'src/render/canvasRenderer.ts must contain zero new Set').toBeNull();
  });
});
