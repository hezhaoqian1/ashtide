import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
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
import type {
  RenderEnemySnapshot,
  RenderProjectileSnapshot,
  RenderSimEvent,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  BULWARK_AURA_PULSE_HZ,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx.ts';
import { PALETTE } from '../src/render/palette.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.3.1 Exact Float & 8-Bit sRGB Compositing Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const DARK_BACKING_HEX = 0x0d1015;
const DARK_BACKING_CSS = '#0D1015';
const HAZARD_STRIPE_HEX = 0xbc8025;
const FLASH_FLOOR_HEX = 0xfffdf7;
const WARDER_OFF_DISC_HEX = 0x2ea89a;
const WARDER_OFF_DISC_ALPHA = 0.06;
const MAX_THROTTLED_DELTA_L = 0.085;
const MIN_WCAG_CR = 3.0;

const BASE_SURFACES = [
  { label: '#0b0e14', hex: 0x0b0e14 },
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
  { label: '#464b56', hex: 0x464b56 },
  { label: '#4e5460', hex: 0x4e5460 },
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

function buildAuditSurfaces(includeFlashFloor = false): AuditSurface[] {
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

  for (const base of BASE_SURFACES) {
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
  if (includeFlashFloor) {
    const flashRgb = unpackHex(FLASH_FLOOR_HEX);
    out.push({ label: '#fffdf7', f: flashRgb, b8: flashRgb });
  }
  return out;
}

function compositeStackDeltaL(
  layers: ReadonlyArray<{ readonly hex: number; readonly alpha: number }>,
  surfaces: readonly AuditSurface[],
): {
  readonly maxFloat: number;
  readonly max8Bit: number;
  readonly worstFloatLabel: string;
  readonly worst8BitLabel: string;
} {
  let maxFloat = 0;
  let max8Bit = 0;
  let worstFloatLabel = '';
  let worst8BitLabel = '';

  for (let s = 0; s < surfaces.length; s += 1) {
    const surf = surfaces[s]!;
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
      worstFloatLabel = surf.label;
    }
    if (dl8 > max8Bit) {
      max8Bit = dl8;
      worst8BitLabel = surf.label;
    }
  }

  return { maxFloat, max8Bit, worstFloatLabel, worst8BitLabel };
}

function assertBackedContrastMatrix(
  label: string,
  fgHex: number,
  fgAlpha: number,
  bkHex: number,
  bkAlpha: number,
  surfaces: readonly AuditSurface[],
): { readonly minFloatCr: number; readonly min8BitCr: number } {
  const fgRgb = unpackHex(fgHex);
  const bkRgb = unpackHex(bkHex);
  let minFloatCr = Number.POSITIVE_INFINITY;
  let min8BitCr = Number.POSITIVE_INFINITY;

  for (let s = 0; s < surfaces.length; s += 1) {
    const surf = surfaces[s]!;
    const effBgF = blendFloat(bkRgb, bkAlpha, surf.f);
    const effBg8 = blend8Bit(bkRgb, bkAlpha, surf.b8);
    const outF = blendFloat(fgRgb, fgAlpha, effBgF);
    const out8 = blend8Bit(fgRgb, fgAlpha, effBg8);
    const crF = contrastRatio(rgbLum(outF), rgbLum(effBgF));
    const cr8 = contrastRatio(rgbLum(out8), rgbLum(effBg8));
    if (crF < minFloatCr) minFloatCr = crF;
    if (cr8 < min8BitCr) min8BitCr = cr8;

    expect(
      crF,
      `${label} float CR=${crF.toFixed(3)} over ${surf.label} must be >= ${MIN_WCAG_CR}`,
    ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
    expect(
      cr8,
      `${label} 8-bit CR=${cr8.toFixed(3)} over ${surf.label} must be >= ${MIN_WCAG_CR}`,
    ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

    if (surf.label === '#bc8025' || surf.label === '#fffdf7') {
      const bkCrF = contrastRatio(rgbLum(effBgF), rgbLum(surf.f));
      const bkCr8 = contrastRatio(rgbLum(effBg8), rgbLum(surf.b8));
      expect(
        bkCrF,
        `${label} backing vs ${surf.label} float CR=${bkCrF.toFixed(3)} >= ${MIN_WCAG_CR}`,
      ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
      expect(
        bkCr8,
        `${label} backing vs ${surf.label} 8-bit CR=${bkCr8.toFixed(3)} >= ${MIN_WCAG_CR}`,
      ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
    }
  }

  return { minFloatCr, min8BitCr };
}

// ---------------------------------------------------------------------------
// Recording Canvas2D Spy
// ---------------------------------------------------------------------------

interface RecordedOp {
  readonly order: number;
  readonly op: 'stroke' | 'fill';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly dash: readonly number[];
  readonly points: readonly (readonly [number, number])[];
  readonly arcs: readonly (readonly [number, number, number])[];
  readonly ellipses: readonly (readonly [number, number, number, number])[];
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: RecordedOp[];
  readonly getCameraTransforms: () => number;
  readonly getSaveDepth: () => number;
  readonly getNanCalls: () => number;
} {
  const ops: RecordedOp[] = [];
  let seq = 0;
  let cameraTransforms = 0;
  let nanCalls = 0;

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
    dash: number[];
    tx: number;
    ty: number;
    rot: number;
    sx: number;
    sy: number;
  }

  let st: SavedState = {
    globalAlpha: 1,
    strokeStyle: '#000000',
    fillStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    dash: [],
    tx: 0,
    ty: 0,
    rot: 0,
    sx: 1,
    sy: 1,
  };
  const stack: SavedState[] = [];
  let curPts: Array<readonly [number, number]> = [];
  let curArcs: Array<readonly [number, number, number]> = [];
  let curEllipses: Array<readonly [number, number, number, number]> = [];

  const checkFinite = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) {
        nanCalls += 1;
      }
    }
  };

  const toWorld = (x: number, y: number): readonly [number, number] => {
    const scaledX = x * st.sx;
    const scaledY = y * st.sy;
    const c = Math.cos(st.rot);
    const s = Math.sin(st.rot);
    return [st.tx + scaledX * c - scaledY * s, st.ty + scaledX * s + scaledY * c];
  };

  const ctxObj = {
    get globalAlpha() {
      return st.globalAlpha;
    },
    set globalAlpha(v: number) {
      checkFinite(v);
      st.globalAlpha = v;
    },
    get strokeStyle() {
      return st.strokeStyle;
    },
    set strokeStyle(v: string) {
      st.strokeStyle = v;
    },
    get fillStyle() {
      return st.fillStyle;
    },
    set fillStyle(v: string) {
      st.fillStyle = v;
    },
    get lineWidth() {
      return st.lineWidth;
    },
    set lineWidth(v: number) {
      checkFinite(v);
      st.lineWidth = v;
    },
    get lineCap() {
      return st.lineCap;
    },
    set lineCap(v: string) {
      st.lineCap = v;
    },
    get lineJoin() {
      return st.lineJoin;
    },
    set lineJoin(v: string) {
      st.lineJoin = v;
    },
    get font() {
      return st.font;
    },
    set font(v: string) {
      st.font = v;
    },
    get textAlign() {
      return st.textAlign;
    },
    set textAlign(v: string) {
      st.textAlign = v;
    },
    get textBaseline() {
      return st.textBaseline;
    },
    set textBaseline(v: string) {
      st.textBaseline = v;
    },
    save() {
      stack.push({ ...st, dash: st.dash.slice() });
    },
    restore() {
      const prev = stack.pop();
      if (prev) {
        st = prev;
      }
    },
    translate(x: number, y: number) {
      checkFinite(x, y);
      if (stack.length === 2) {
        cameraTransforms += 1;
      }
      const p = toWorld(x, y);
      st.tx = p[0];
      st.ty = p[1];
    },
    rotate(a: number) {
      checkFinite(a);
      if (stack.length === 2) {
        cameraTransforms += 1;
      }
      st.rot += a;
    },
    scale(x: number, y: number) {
      checkFinite(x, y);
      st.sx *= x;
      st.sy *= y;
    },
    setLineDash(segments: number[]) {
      st.dash = segments.slice();
    },
    beginPath() {
      curPts = [];
      curArcs = [];
      curEllipses = [];
    },
    closePath() {},
    moveTo(x: number, y: number) {
      checkFinite(x, y);
      curPts.push(toWorld(x, y));
    },
    lineTo(x: number, y: number) {
      checkFinite(x, y);
      curPts.push(toWorld(x, y));
    },
    quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
      checkFinite(cx, cy, x, y);
      curPts.push(toWorld(x, y));
    },
    arc(x: number, y: number, r: number) {
      checkFinite(x, y, r);
      const p = toWorld(x, y);
      curArcs.push([p[0], p[1], r]);
    },
    ellipse(x: number, y: number, rx: number, ry: number) {
      checkFinite(x, y, rx, ry);
      const p = toWorld(x, y);
      curEllipses.push([p[0], p[1], rx, ry]);
    },
    rect() {},
    fillRect(x: number, y: number, w: number, h: number) {
      checkFinite(x, y, w, h);
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      checkFinite(x, y, w, h);
    },
    fill() {
      ops.push({
        order: seq++,
        op: 'fill',
        color: String(st.fillStyle).toUpperCase(),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        dash: st.dash.slice(),
        points: curPts.slice(),
        arcs: curArcs.slice(),
        ellipses: curEllipses.slice(),
      });
    },
    stroke() {
      ops.push({
        order: seq++,
        op: 'stroke',
        color: String(st.strokeStyle).toUpperCase(),
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        dash: st.dash.slice(),
        points: curPts.slice(),
        arcs: curArcs.slice(),
        ellipses: curEllipses.slice(),
      });
    },
    fillText(_t: string, x: number, y: number) {
      checkFinite(x, y);
    },
    strokeText(_t: string, x: number, y: number) {
      checkFinite(x, y);
    },
  };

  return {
    ctx: ctxObj as unknown as CanvasRenderingContext2D,
    ops,
    getCameraTransforms: () => cameraTransforms,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
  };
}

function makeSnapshot(
  elapsedMs: number,
  overrides: Partial<RenderWorldSnapshot> = {},
): RenderWorldSnapshot {
  return {
    tick: Math.max(1, Math.round(elapsedMs / 16.67)),
    elapsedMs,
    width: 1280,
    height: 720,
    road: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    phase: 'combat',
    tide: 4,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 18,
    turret: {
      x: 640,
      y: 660,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 25,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
    ...overrides,
  };
}

function makeEnemy(id: string, x = 640, y = 320): RenderEnemySnapshot {
  return {
    id,
    kind: 'crawler',
    x,
    y,
    vx: 0,
    vy: 30,
    radius: 20,
    hp: 80,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
  };
}

// ===========================================================================
// R59-D1 Canvas Unified Audit Regression Suite
// ===========================================================================

describe('R59-D1 Canvas Unified Closure ([R59-D1], [R58-F3], [R57-F3], [R57-F4], [R57-F6], [R58-F5])', () => {
  const strobeSurfaces = buildAuditSurfaces(false);
  const contrastSurfaces = buildAuditSurfaces(true);

  // -------------------------------------------------------------------------
  // 1. [R59-D1 · P1] + [R58-F3 · P1] Cross-Category Throttled WCAG |ΔL| <= 0.085
  // -------------------------------------------------------------------------
  it('1. [R59-D1 · P1][R58-F3 · P1] enforces cross-category throttled divisor, 1/N hit_spark normalization, and tightened shell_shard budget so simultaneous 6-category piercing crit-kill keeps float & 8-bit |ΔL| <= 0.085 across #0b0e14..#4e5460, 2x auras, and #bc8025', () => {
    const CRIT_GOLD = PALETTE.damageNumber.critGold.toUpperCase();
    const CRIT_ACCENT = PALETTE.damageNumber.critAccent.toUpperCase();
    const NORMAL_FILL = PALETTE.damageNumber.normal.toUpperCase();
    const MUTED_SPARK = '#D99226';
    const MUTED_OVERPEN = '#8FA8BE';
    const MUTED_ASH_OUTER = '#B5A692';
    const ASH_INNER = PALETTE.feedback.ashRingInner.toUpperCase();
    const SHARD_FILL = PALETTE.feedback.shellShardFill.toUpperCase();

    for (const [modeLabel, flashEnabled, flashIntensity] of [
      ['Flash-ON-100%', true, 1.0],
      ['Flash-OFF', false, 0],
    ] as const) {
      // 1A. Worst-case 3-enemy piercing crit-kill overlapping on the exact same pixel (640, 320)
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 5901,
        accessibility: { flashEnabled, flashIntensity },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });

      // Prime global 340ms refractory cooldown far away at t=0
      pipe.particles.emitHitSparks(340, 200, -Math.PI / 2, { isCrit: true });
      renderer.render(createCanvasSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(CANVAS_BRIGHT_COOLDOWN_MS);
      pipe.step(100);

      // Co-locate ALL 6 throttled categories at (cx, cy) = (640, 320) while cooldown = 240ms > 0
      const cx = 640;
      const cy = 320;
      for (let i = 0; i < 3; i += 1) {
        pipe.particles.emitOverPenTrail(cx, cy + 40, cx, cy - 40, 3);
        pipe.particles.emitKillBurst(cx, cy, 22, -Math.PI / 2, { isBoss: false });
        pipe.particles.emitHitSparks(cx, cy, -Math.PI / 2, { isCrit: true });
        pipe.damageNumbers.spawn({
          x: cx,
          y: cy,
          entityX: cx,
          entityY: cy,
          entityRadius: 22,
          damage: 240 + i,
          isCrit: true,
          armorMitigated: false,
          targetId: `pierce-crit-${i}`,
          revealDelayMs: 0,
        });
        pipe.damageNumbers.spawn({
          x: cx,
          y: cy,
          damage: 55 + i,
          isCrit: false,
          armorMitigated: false,
          targetId: `pierce-norm-${i}`,
          revealDelayMs: 0,
        });
      }

      const spy = createCanvasSpy();
      renderer.render(spy.ctx, makeSnapshot(100), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);

      // Extract all 6 throttled category layers overlapping (cx, cy)
      const overPenOps = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color === MUTED_OVERPEN &&
          op.points.length === 2 &&
          Math.hypot(op.points[0]![0] - cx, op.points[0]![1] - (cy + 40)) < 2,
      );
      const ashRingOps = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          (op.color === MUTED_ASH_OUTER || op.color === ASH_INNER) &&
          op.arcs.length === 1 &&
          Math.hypot(op.arcs[0]![0] - cx, op.arcs[0]![1] - cy) < 2,
      );
      const shardFillOps = spy.ops.filter(
        (op) =>
          op.op === 'fill' &&
          op.color === SHARD_FILL &&
          op.points.length === 4 &&
          Math.hypot(op.points[0]![0] - cx, op.points[0]![1] - cy) < 30,
      );
      const shardStrokeOps = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color === MUTED_ASH_OUTER &&
          op.points.length === 4 &&
          Math.abs(op.lineWidth - 1.2) < 0.05 &&
          Math.hypot(op.points[0]![0] - cx, op.points[0]![1] - cy) < 30,
      );
      const hitSparkOps = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color === MUTED_SPARK &&
          op.points.length === 2 &&
          Math.hypot(op.points[1]![0] - cx, op.points[1]![1] - cy) < 2,
      );
      const critSlashOps = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          (op.color === CRIT_GOLD || op.color === CRIT_ACCENT) &&
          op.points.length === 2 &&
          Math.abs(op.lineWidth - 1.6) > 0.05 &&
          op.alpha < 0.2,
      );
      const normalBaseOps = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color === NORMAL_FILL &&
          Math.abs(op.lineWidth - 2) < 0.15 &&
          op.points.length === 2 &&
          op.alpha < 0.2,
      );

      expect(overPenOps.length, `${modeLabel}: 3x overpen_trail`).toBe(3);
      expect(ashRingOps.length, `${modeLabel}: 3x ash_ring (outer+inner)`).toBe(6);
      expect(shardFillOps.length, `${modeLabel}: 15x shell_shard fills`).toBe(15);
      expect(shardStrokeOps.length, `${modeLabel}: 15x shell_shard strokes`).toBe(15);
      expect(hitSparkOps.length, `${modeLabel}: 8x capped hit_spark`).toBe(8);
      expect(critSlashOps.length, `${modeLabel}: 3x critSlash strokes`).toBeGreaterThanOrEqual(6);
      expect(normalBaseOps.length, `${modeLabel}: 3x normalBaseline strokes`).toBe(3);

      // Composite ALL 6 categories in actual render order on the same pixel
      const allSixOps = [
        ...overPenOps,
        ...ashRingOps,
        ...shardFillOps,
        ...shardStrokeOps,
        ...hitSparkOps,
        ...critSlashOps,
        ...normalBaseOps,
      ].sort((a, b) => a.order - b.order);

      const allSixRes = compositeStackDeltaL(
        allSixOps.map((op) => ({ hex: parseCssHex(op.color), alpha: op.alpha })),
        strobeSurfaces,
      );
      expect(
        allSixRes.maxFloat,
        `${modeLabel} all-6-category float |ΔL|=${allSixRes.maxFloat.toFixed(5)} (${allSixRes.worstFloatLabel}) must be <= ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThanOrEqual(MAX_THROTTLED_DELTA_L);
      expect(
        allSixRes.max8Bit,
        `${modeLabel} all-6-category 8-bit |ΔL|=${allSixRes.max8Bit.toFixed(5)} (${allSixRes.worst8BitLabel}) must be <= ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThanOrEqual(MAX_THROTTLED_DELTA_L);

      // Also verify 5 categories WITHOUT critSlash (the R58-F3 0.0966 repro!)
      const fiveWithoutCrit = [
        ...overPenOps,
        ...ashRingOps,
        ...shardFillOps,
        ...shardStrokeOps,
        ...hitSparkOps,
        ...normalBaseOps,
      ].sort((a, b) => a.order - b.order);
      const fiveRes = compositeStackDeltaL(
        fiveWithoutCrit.map((op) => ({ hex: parseCssHex(op.color), alpha: op.alpha })),
        strobeSurfaces,
      );
      expect(
        fiveRes.maxFloat,
        `${modeLabel} 5-cat (no critSlash) float |ΔL|=${fiveRes.maxFloat.toFixed(5)} must be <= ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThanOrEqual(MAX_THROTTLED_DELTA_L);
      expect(
        fiveRes.max8Bit,
        `${modeLabel} 5-cat (no critSlash) 8-bit |ΔL|=${fiveRes.max8Bit.toFixed(5)} must be <= ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThanOrEqual(MAX_THROTTLED_DELTA_L);

      // Zero mid-life promotion when cooldown expires
      const spyLater = createCanvasSpy();
      renderer.render(spyLater.ctx, makeSnapshot(500), pipe, {
        dtMs: 340,
        showAimReticle: false,
        showMinimalHud: false,
      });
      const promotedSparks = spyLater.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.points.length === 2 &&
          Math.hypot(op.points[1]![0] - cx, op.points[1]![1] - cy) < 2 &&
          op.alpha > 0.15,
      );
      expect(promotedSparks.length, `${modeLabel}: zero mid-life spark promotion`).toBe(0);

      // 1B. Solo 8x throttled hit_spark MUST normalize by 1/N (not 8 x 0.06 = 0.0749!)
      const sparkRenderer = new CanvasRenderer();
      const sparkPipe = new FeedbackPipeline({
        seed: 5902,
        accessibility: { flashEnabled, flashIntensity },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });
      sparkPipe.particles.emitHitSparks(340, 200, -Math.PI / 2, { isCrit: true });
      sparkRenderer.render(createCanvasSpy().ctx, makeSnapshot(0), sparkPipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      sparkPipe.step(100);
      sparkPipe.particles.emitHitSparks(cx, cy, -Math.PI / 2, { isCrit: true });
      sparkPipe.particles.emitHitSparks(cx, cy, -Math.PI / 2, { isCrit: true });
      const sparkSpy = createCanvasSpy();
      sparkRenderer.render(sparkSpy.ctx, makeSnapshot(100), sparkPipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      const soloSparks = sparkSpy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.color === MUTED_SPARK &&
          op.points.length === 2 &&
          Math.hypot(op.points[1]![0] - cx, op.points[1]![1] - cy) < 2,
      );
      expect(soloSparks.length).toBe(8);
      for (const st of soloSparks) {
        expect(st.alpha, `${modeLabel}: 8x throttled hit_spark must scale by 1/N`).toBeLessThanOrEqual(0.015);
      }
      const soloSparkRes = compositeStackDeltaL(
        soloSparks.map((op) => ({ hex: parseCssHex(op.color), alpha: op.alpha })),
        strobeSurfaces,
      );
      expect(soloSparkRes.maxFloat).toBeLessThanOrEqual(0.025);
      expect(soloSparkRes.max8Bit).toBeLessThanOrEqual(0.03);
    }
  });

  // -------------------------------------------------------------------------
  // 2. [R57-F3 · P1] Couple CanvasRenderer 340ms Gate with pipeline.hitFlash
  // -------------------------------------------------------------------------
  it('2. [R57-F3 · P1] couples CanvasRenderer 340ms bright gate bidirectionally with pipeline.hitFlash so staggered fire <-> hit stays <= 3 bright onsets/1000ms (< 3Hz), same-frame bursts share cleanly, and reset() leaves zero sticky cooldown', () => {
    const HIT_FLASH_CSS = PALETTE.feedback.hitFlash.toUpperCase();
    const PROJ_CORE = PALETTE.projectile.core.toUpperCase();
    const PROJ_EMBER = PALETTE.projectile.ember.toUpperCase();

    // 2A. Staggered 170ms alternating fire -> hit -> fire -> hit over 1000ms (6.0 Hz uncoupled -> <= 3Hz coupled)
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 5910,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });

      const combinedBrightTimes: number[] = [];
      for (let step = 0; step < 6; step += 1) {
        const tMs = step * 170;
        const enemyId = `stagger-e-${step}`;
        const enemy = makeEnemy(enemyId, 640, 320);

        if (step % 2 === 0) {
          pipe.ingest([
            {
              type: 'fire',
              weaponId: 'heavy_cannon',
              x: 640,
              y: 610,
              angle: -Math.PI / 2,
            },
          ]);
        } else {
          pipe.ingest([
            {
              type: 'hit',
              targetId: enemyId,
              x: 640,
              y: 320,
              damage: 80,
              isCrit: false,
              shieldDamage: 0,
              hpDamage: 80,
              armorMitigated: false,
              hardness: 0.2,
              piercedCount: 0,
              angle: -Math.PI / 2,
            },
          ]);
        }

        const spy = createCanvasSpy();
        renderer.render(spy.ctx, makeSnapshot(tMs, { enemies: [enemy] }), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const muzzleBright = spy.ops.some(
          (op) =>
            op.op === 'fill' &&
            op.points.length === 3 &&
            (op.color === PROJ_CORE || op.color === PROJ_EMBER) &&
            op.alpha > 0.2,
        );
        const hitFlashState = pipe.hitFlash.getFlashState(enemyId, pipe.accessibility);
        const hitFlashBright =
          step % 2 === 1 &&
          !hitFlashState.suppressedStrobe &&
          spy.ops.some((op) => op.op === 'fill' && op.color === HIT_FLASH_CSS && op.alpha > 0.2);

        if (step === 1) {
          expect(
            hitFlashState.suppressedStrobe,
            'hit @ 170ms after bright fire @ 0ms must have suppressedStrobe=true',
          ).toBe(true);
        }

        if (muzzleBright || hitFlashBright) {
          combinedBrightTimes.push(tMs);
        }
        pipe.step(170);
      }

      expect(
        combinedBrightTimes.length,
        `staggered fire<->hit @ 170ms over 1000ms must emit <= 3 bright onsets (got [${combinedBrightTimes.join(', ')}])`,
      ).toBeLessThanOrEqual(3);
      expect(combinedBrightTimes.length).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < combinedBrightTimes.length; i += 1) {
        expect(combinedBrightTimes[i]! - combinedBrightTimes[i - 1]!).toBeGreaterThanOrEqual(
          CANVAS_BRIGHT_COOLDOWN_MS,
        );
      }
    }

    // 2B. Direct CanvasRenderer bright burst (bypassing pipeline.ingest) blocks subsequent hitFlash.trigger() @ 170ms
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 5911,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });

      pipe.particles.emitMuzzleFlash(640, 610, -Math.PI / 2, true);
      renderer.render(createCanvasSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(CANVAS_BRIGHT_COOLDOWN_MS);

      pipe.step(170);
      pipe.hitFlash.trigger('direct-e1', 0.2, false);
      const st170 = pipe.hitFlash.getFlashState('direct-e1', pipe.accessibility);
      expect(
        st170.suppressedStrobe,
        'hitFlash.trigger() @ 170ms after direct CanvasRenderer bright burst must be suppressed',
      ).toBe(true);
      expect(st170.alpha).toBeLessThanOrEqual(0.09);

      // Re-arms cleanly at 340ms
      pipe.step(170);
      pipe.hitFlash.trigger('direct-e2', 0.2, false);
      const st340 = pipe.hitFlash.getFlashState('direct-e2', pipe.accessibility);
      expect(st340.suppressedStrobe).toBe(false);
      expect(st340.alpha).toBeGreaterThan(0.5);
    }

    // 2C. Reverse direction: hitFlash bright burst @ 0ms blocks staggered CanvasRenderer bursts @ 170ms
    for (const renderedAtZero of [true, false] as const) {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 5912 + (renderedAtZero ? 0 : 1),
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });

      pipe.hitFlash.trigger('rev-e0', 0.2, false);
      expect(pipe.hitFlash.getFlashState('rev-e0', pipe.accessibility).suppressedStrobe).toBe(false);
      if (renderedAtZero) {
        renderer.render(createCanvasSpy().ctx, makeSnapshot(0, { enemies: [makeEnemy('rev-e0')] }), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
      }

      pipe.step(170);
      pipe.particles.emitMuzzleFlash(640, 610, -Math.PI / 2, true);
      pipe.particles.emitHitSparks(640, 320, -Math.PI / 2, { isCrit: true });
      pipe.damageNumbers.spawn({
        x: 640,
        y: 320,
        entityX: 640,
        entityY: 320,
        entityRadius: 22,
        damage: 250,
        isCrit: true,
        armorMitigated: false,
        targetId: 'rev-c1',
        revealDelayMs: 0,
      });

      const spy170 = createCanvasSpy();
      renderer.render(spy170.ctx, makeSnapshot(170), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const leakedMuzzle = spy170.ops.some(
        (op) =>
          op.op === 'fill' &&
          op.points.length === 3 &&
          (op.color === PROJ_CORE || op.color === PROJ_EMBER) &&
          op.alpha > 0.15,
      );
      const leakedSpark = spy170.ops.some(
        (op) =>
          op.op === 'stroke' &&
          op.points.length === 2 &&
          Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 320) < 2 &&
          op.alpha > 0.15,
      );
      expect(
        leakedMuzzle,
        `renderedAtZero=${renderedAtZero}: muzzle_flash @ 170ms after hitFlash @ 0ms must be suppressed`,
      ).toBe(false);
      expect(
        leakedSpark,
        `renderedAtZero=${renderedAtZero}: hit_spark @ 170ms after hitFlash @ 0ms must be throttled`,
      ).toBe(false);

      // Re-arms cleanly at t=340ms
      pipe.step(170);
      pipe.particles.emitMuzzleFlash(640, 610, -Math.PI / 2, true);
      const spy340 = createCanvasSpy();
      renderer.render(spy340.ctx, makeSnapshot(340), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      const rearmedMuzzle = spy340.ops.some(
        (op) =>
          op.op === 'fill' &&
          op.points.length === 3 &&
          (op.color === PROJ_CORE || op.color === PROJ_EMBER) &&
          op.alpha > 0.5,
      );
      expect(rearmedMuzzle, `renderedAtZero=${renderedAtZero}: re-arms cleanly at 340ms`).toBe(true);
    }

    // 2D. Same-frame fire + hit stay bright TOGETHER, and reset() leaves zero sticky cooldown
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({
        seed: 5914,
        accessibility: { flashEnabled: true, flashIntensity: 1.0 },
        roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
      });

      const sameTickEvents: readonly RenderSimEvent[] = [
        { type: 'fire', weaponId: 'heavy_cannon', x: 640, y: 610, angle: -Math.PI / 2 },
        {
          type: 'hit',
          targetId: 'same-e1',
          x: 640,
          y: 320,
          damage: 140,
          isCrit: true,
          shieldDamage: 0,
          hpDamage: 140,
          armorMitigated: false,
          hardness: 0.2,
          piercedCount: 0,
          angle: -Math.PI / 2,
        },
      ];
      pipe.ingest(sameTickEvents);
      expect(pipe.hitFlash.getFlashState('same-e1', pipe.accessibility).suppressedStrobe).toBe(false);

      const spySame = createCanvasSpy();
      renderer.render(spySame.ctx, makeSnapshot(0, { enemies: [makeEnemy('same-e1')] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        spySame.ops.some(
          (op) =>
            op.op === 'fill' &&
            op.points.length === 3 &&
            (op.color === PROJ_CORE || op.color === PROJ_EMBER) &&
            op.alpha > 0.5,
        ),
        'same-frame muzzle_flash stays bright alongside hitFlash',
      ).toBe(true);
      expect(
        spySame.ops.some((op) => op.op === 'fill' && op.color === HIT_FLASH_CSS && op.alpha > 0.5),
        'same-frame hitFlash stays bright alongside muzzle_flash',
      ).toBe(true);

      // Reset clears both hitFlash & CanvasRenderer cooldowns immediately (zero sticky cooldown!)
      pipe.reset();
      pipe.ingest(sameTickEvents);
      expect(pipe.hitFlash.getFlashState('same-e1', pipe.accessibility).suppressedStrobe).toBe(false);
      const spyReset = createCanvasSpy();
      renderer.render(spyReset.ctx, makeSnapshot(0, { enemies: [makeEnemy('same-e1')] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        spyReset.ops.some(
          (op) =>
            op.op === 'fill' &&
            op.points.length === 3 &&
            (op.color === PROJ_CORE || op.color === PROJ_EMBER) &&
            op.alpha > 0.5,
        ),
        'post-reset muzzle_flash fires bright immediately with zero sticky cooldown',
      ).toBe(true);
      resetCanvasRendererStrobeState(pipe);
    }
  });

  // -------------------------------------------------------------------------
  // 3. [R57-F4 · P1] CanvasRenderer Shake Suppression During hitstop.isFrozen
  // -------------------------------------------------------------------------
  it('3. [R57-F4 · P1] suppresses camera shake transforms in CanvasRenderer.render() whenever pipeline.hitstop.isFrozen is true (with or without shakeOverride) and resumes cleanly on unfreeze', () => {
    const renderer = new CanvasRenderer();
    const pipe = new FeedbackPipeline({
      seed: 5920,
      accessibility: { shakeEnabled: true, shakeIntensity: 1.0 },
      roadBounds: { left: 280, right: 1000, top: 0, bottom: 720, orientation: 'vertical' },
    });

    // Trigger crit hitstop (48ms freeze) AND high camera trauma
    pipe.hitstop.trigger('boss_kill');
    pipe.screenShake.addTrauma(0.95, 1, 0, true);
    pipe.screenShake.update(16);
    expect(pipe.hitstop.isFrozen).toBe(true);
    const liveSample = pipe.screenShake.sample(pipe.accessibility);
    expect(Math.hypot(liveSample.offsetX, liveSample.offsetY)).toBeGreaterThan(0.5);

    // 3A. Without shakeOverride: must apply ZERO camera shake transforms while frozen
    const spyFrozen = createCanvasSpy();
    renderer.render(spyFrozen.ctx, makeSnapshot(0), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(
      spyFrozen.getCameraTransforms(),
      'CanvasRenderer must emit 0 camera shake transforms during pipeline.hitstop.isFrozen',
    ).toBe(0);

    // 3B. Even with non-zero shakeOverride while frozen: must suppress camera shake
    const spyFrozenOverride = createCanvasSpy();
    renderer.render(spyFrozenOverride.ctx, makeSnapshot(16), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
      shakeOverride: { offsetX: 8, offsetY: -6, rotationRad: 0.02 },
    });
    expect(
      spyFrozenOverride.getCameraTransforms(),
      'CanvasRenderer must suppress shakeOverride during pipeline.hitstop.isFrozen',
    ).toBe(0);

    // 3C. Once hitstop unfreezes, live shake resumes cleanly
    pipe.hitstop.reset();
    expect(pipe.hitstop.isFrozen).toBe(false);
    const spyUnfrozen = createCanvasSpy();
    renderer.render(spyUnfrozen.ctx, makeSnapshot(160), pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });
    expect(
      spyUnfrozen.getCameraTransforms(),
      'camera shake resumes cleanly once pipeline.hitstop.isFrozen becomes false',
    ).toBeGreaterThan(0);
  });

  // -------------------------------------------------------------------------
  // 4. [R57-F6 · P2] + [R58-F5 · P2] Contrast Backing & Zero-GC Micro-Fixes
  // -------------------------------------------------------------------------
  it('4. [R57-F6 · P2] backs drawAimSightline dashes and drawProjectiles streaks/heads with #0D1015 @ 0.85 (+2.0px) clearing CR >= 3.0:1 over #bc8025 and #FFFDF7 flash floors', () => {
    // 4A. drawAimSightline dashes dark backing (#0D1015 @ 0.85, lineWidth 3.5 before #D9CBB5 @ 0.50, lineWidth 1.5)
    {
      const spy = createCanvasSpy();
      const pipe = new FeedbackPipeline({ seed: 5930 });
      renderBattleCanvas(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const sightFg = spy.ops.find(
        (op) =>
          op.op === 'stroke' &&
          op.color === PALETTE.turret.trim.toUpperCase() &&
          op.dash.length === 2 &&
          op.dash[0] === 7 &&
          op.dash[1] === 9,
      );
      const sightBk = spy.ops.find(
        (op) =>
          op.op === 'stroke' &&
          op.color === DARK_BACKING_CSS &&
          op.dash.length === 2 &&
          op.dash[0] === 7 &&
          op.dash[1] === 9,
      );

      expect(sightFg, 'sightline foreground stroke rendered').toBeDefined();
      expect(sightBk, 'sightline #0D1015 @ 0.85 dark backing stroke rendered').toBeDefined();
      expect(sightBk!.order).toBeLessThan(sightFg!.order);
      expect(sightBk!.alpha).toBeCloseTo(0.85, 4);
      expect(sightBk!.lineWidth).toBeCloseTo(sightFg!.lineWidth + 2.0, 4);

      assertBackedContrastMatrix(
        'drawAimSightline',
        parseCssHex(sightFg!.color),
        sightFg!.alpha,
        DARK_BACKING_HEX,
        sightBk!.alpha,
        contrastSurfaces,
      );
    }

    // 4B. drawProjectiles streaks AND heads across all weapon types at Flash-OFF (0%) and Flash-ON (100%)
    const projectileCases: readonly RenderProjectileSnapshot[] = [
      { id: 'p-auto', weaponId: 'autocannon', x: 640, y: 340, prevX: 640, prevY: 380, radius: 4, piercedCount: 0, isCrit: false },
      { id: 'p-heavy-crit', weaponId: 'heavy_cannon', x: 640, y: 340, prevX: 640, prevY: 380, radius: 5, piercedCount: 0, isCrit: true },
      { id: 'p-lance', weaponId: 'pierce_lance', x: 640, y: 340, prevX: 640, prevY: 380, radius: 4.5, piercedCount: 2, isCrit: false },
      { id: 'p-boom', weaponId: 'boomerang_blade', x: 640, y: 340, prevX: 640, prevY: 380, radius: 5, piercedCount: 0, isCrit: false },
      { id: 'p-boom-over', weaponId: 'boomerang_blade', x: 640, y: 340, prevX: 640, prevY: 380, radius: 5, piercedCount: 1, isCrit: false },
      { id: 'p-mortar', weaponId: 'incendiary_mortar', x: 640, y: 340, prevX: 640, prevY: 380, radius: 6, piercedCount: 0, isCrit: false },
    ];

    for (const [tierLabel, flashEnabled, flashIntensity] of [
      ['0%', false, 0],
      ['100%', true, 1.0],
    ] as const) {
      for (const proj of projectileCases) {
        const pipe = new FeedbackPipeline({
          seed: 5931,
          accessibility: { flashEnabled, flashIntensity },
        });
        const baseSpy = createCanvasSpy();
        renderBattleCanvas(baseSpy.ctx, makeSnapshot(0, { projectiles: [] }), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        const projSpy = createCanvasSpy();
        renderBattleCanvas(projSpy.ctx, makeSnapshot(0, { projectiles: [proj] }), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });

        const projOps = projSpy.ops.slice(baseSpy.ops.length);
        // Streak ops share endpoints (640, 380) -> (640, 340)
        const streakOps = projOps.filter(
          (op) =>
            op.op === 'stroke' &&
            op.points.length === 2 &&
            Math.hypot(op.points[0]![0] - 640, op.points[0]![1] - 380) < 0.5 &&
            Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 340) < 0.5,
        );
        const streakBk = streakOps.find((op) => op.color === DARK_BACKING_CSS);
        const streakFg = streakOps.find((op) => op.color !== DARK_BACKING_CSS);

        expect(streakBk, `${proj.id}[${tierLabel}]: streak #0D1015 dark backing present`).toBeDefined();
        expect(streakFg, `${proj.id}[${tierLabel}]: streak foreground present`).toBeDefined();
        expect(streakBk!.order).toBeLessThan(streakFg!.order);
        expect(streakBk!.alpha).toBeCloseTo(0.85, 4);
        expect(streakBk!.lineWidth).toBeCloseTo(streakFg!.lineWidth + 2.0, 4);

        assertBackedContrastMatrix(
          `proj-streak:${proj.id}[${tierLabel}]`,
          parseCssHex(streakFg!.color),
          streakFg!.alpha,
          DARK_BACKING_HEX,
          streakBk!.alpha,
          contrastSurfaces,
        );

        // Head ops (all non-streak projectile ops; Pass-1 head backing precedes Pass-2 foregrounds)
        const headOps = projOps.filter((op) => op !== streakBk && op !== streakFg);
        const headBks = headOps.filter((op) => op.color === DARK_BACKING_CSS);
        const headFgs = headOps.filter((op) => op.color !== DARK_BACKING_CSS);
        expect(headBks.length, `${proj.id}[${tierLabel}]: head #0D1015 dark backing present`).toBeGreaterThanOrEqual(1);
        expect(headFgs.length, `${proj.id}[${tierLabel}]: head foreground ops present`).toBeGreaterThanOrEqual(1);
        expect(headBks[0]!.order).toBeLessThan(headFgs[0]!.order);
        for (const bk of headBks) {
          expect(bk.alpha).toBeCloseTo(0.85, 4);
        }

        // Check primary high-visibility head highlight(s) clear CR >= 3.0:1 against #0D1015 @ 0.85 backing
        const checkableHeadFgs =
          proj.weaponId === 'incendiary_mortar'
            ? headFgs.filter((op) => op.color !== PALETTE.enemies.armored.shell.toUpperCase())
            : headFgs;
        expect(checkableHeadFgs.length).toBeGreaterThanOrEqual(1);
        for (const fg of checkableHeadFgs) {
          assertBackedContrastMatrix(
            `proj-head:${proj.id}[${tierLabel}]:${fg.color}`,
            parseCssHex(fg.color),
            fg.alpha,
            DARK_BACKING_HEX,
            0.85,
            contrastSurfaces,
          );
        }
      }
    }
  });

  it('5. [R58-F5 · P2] guards killedInBatchScratch.clear() in FeedbackPipeline.ingest(), replaces hot-path for..of in canvasRenderer.ts, and enforces zero-GC + hygiene redlines', () => {
    // 5A. Zero Set.prototype.clear calls during non-kill FeedbackPipeline.ingest() frames
    const pipe = new FeedbackPipeline({ seed: 5940 });
    let setClearCount = 0;
    const origSetClear = Set.prototype.clear;
    let counting = false;
    Set.prototype.clear = function patchedSetClear(this: Set<unknown>): void {
      if (counting) {
        setClearCount += 1;
      }
      origSetClear.call(this);
    };

    try {
      const nonKillBatch: readonly RenderSimEvent[] = [
        { type: 'fire', weaponId: 'autocannon', x: 640, y: 610, angle: -Math.PI / 2 },
        {
          type: 'hit',
          targetId: 'e-alive',
          x: 640,
          y: 340,
          damage: 32,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 32,
          armorMitigated: false,
          hardness: 0.2,
          piercedCount: 0,
          angle: -Math.PI / 2,
        },
      ];
      counting = true;
      for (let f = 0; f < 60; f += 1) {
        pipe.ingest(nonKillBatch);
        pipe.step(16);
      }
      counting = false;
    } finally {
      counting = false;
      Set.prototype.clear = origSetClear;
    }

    expect(
      setClearCount,
      'FeedbackPipeline.ingest() must make 0 Set.prototype.clear() calls when batch has no kills',
    ).toBe(0);

    // Kill batch still clears killed target flash cleanly and does not leak into next batch
    pipe.ingest([
      {
        type: 'hit',
        targetId: 'e-doomed',
        x: 640,
        y: 340,
        damage: 90,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 90,
        armorMitigated: false,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
      },
      {
        type: 'kill',
        targetId: 'e-doomed',
        kind: 'crawler',
        x: 640,
        y: 340,
        radius: 20,
        angle: -Math.PI / 2,
        overkillDamage: 10,
        isBoss: false,
        isSplit: false,
      },
    ]);
    expect(pipe.hitFlash.getFlashState('e-doomed').active).toBe(false);

    // 5B. Source-level hygiene & zero hot-path for..of / strokePath across all owned files
    const ownedFiles = [
      'src/render/canvasRenderer.ts',
      'src/render/hitFlash.ts',
      'src/render/feedbackPipeline.ts',
      'tests/audit-r59-d1-canvas-unified.test.ts',
    ] as const;

    const bannedDomainRe = new RegExp(
      '\\b[Ww]a' + 've\\b|zom' + 'bie|\\u50f5\\u5c38|\\u4e27\\u5c38',
      'g',
    );
    const forbiddenPragmaRe = new RegExp(
      '@ts-' + 'ignore|@ts-' + 'expect-error|eslint-' + 'disable|console\\.' + 'log|Math\\.' + 'random',
      'g',
    );
    const forbiddenTypeRe = new RegExp(':\\s*an' + 'y\\b|\\bas\\s+an' + 'y\\b', 'g');

    for (const relPath of ownedFiles) {
      const src = readFileSync(resolve(process.cwd(), relPath), 'utf8');
      if (relPath.startsWith('src/')) {
        expect(src.match(/\bfor\s*\([^)]*\bof\b/g), `${relPath}: zero hot-path for..of loops`).toBeNull();
        expect(src.match(/\.\s*strokePath\s*\(/g), `${relPath}: zero strokePath calls`).toBeNull();
      }
      expect(src.match(bannedDomainRe), `${relPath}: zero banned terms`).toBeNull();
      expect(src.match(forbiddenPragmaRe), `${relPath}: zero forbidden pragmas/logging/RNG`).toBeNull();
      expect(src.match(forbiddenTypeRe), `${relPath}: zero forbidden type escapes`).toBeNull();
    }
  });
});
