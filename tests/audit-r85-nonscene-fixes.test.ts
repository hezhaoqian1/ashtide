import { describe, expect, it } from 'vitest';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type {
  RenderEnemySnapshot,
  RenderWorldSnapshot,
  WeaponKind,
} from '../src/render/contracts.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  ACID_SPIT_TRAVEL_MS,
  ENRAGE_IGNITION_FLASH_RING_COLOR,
  ENRAGE_IGNITION_FLASH_SPARK_COLOR,
  ENRAGE_IGNITION_LIFE_MS,
  ENRAGE_IGNITION_NON_FLASH_RING_COLOR,
  ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR,
  HEAT_SPIT_FLASH_BOLT_COLOR,
  HEAT_SPIT_NON_FLASH_BOLT_COLOR,
  HORDE_FX_ASPHALT_HEX,
  HordeSpecialFxController,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  drawDeliveryProjectile,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Shared Color / Luminance Helpers (Float + 8-Bit sRGB)
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];
type Point2D = readonly [number, number];

const DARK_BACKING_HEX = 0x0d1015;
const DARK_BACKING_RGB: RgbTuple = [0x0d, 0x10, 0x15];
const TWO_X_BULWARK_PEAK_RGB: RgbTuple = [85, 123, 136];
const IMPACT_START_MS = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms
const POUNCE_PULSE_HZ = 1.8;

function makeA11y(intensity: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled: intensity > 0,
    flashIntensity: intensity,
  };
}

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

function buildDoubleBulwarkBgFloat(baseHex: number, flashVisible: boolean, flashIntensity: number): RgbTuple {
  const tone = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    flashVisible,
    flashIntensity,
    185.185,
  );
  const fillRgb = unpackHex(tone.fillColor);
  const b0 = unpackHex(baseHex);
  const b1 = blendFloat(fillRgb, tone.fillAlpha, b0);
  return blendFloat(fillRgb, tone.fillAlpha, b1);
}

function buildHordeAuditSurfaces(): ReadonlyArray<{ readonly label: string; readonly rgb: RgbTuple }> {
  return [
    { label: '#181c23', rgb: unpackHex(0x181c23) },
    { label: '#25282f', rgb: unpackHex(HORDE_FX_ASPHALT_HEX) },
    { label: '#2f343e', rgb: unpackHex(0x2f343e) },
    { label: '#333845', rgb: unpackHex(0x333845) },
    { label: '#4e5460', rgb: unpackHex(0x4e5460) },
    { label: '#bc8025', rgb: unpackHex(0xbc8025) },
    { label: '2xBulwarkSteady#333845', rgb: buildDoubleBulwarkBgFloat(0x333845, false, 0) },
    { label: '2xBulwarkPeak#333845', rgb: buildDoubleBulwarkBgFloat(0x333845, true, 1) },
    { label: '2xBulwarkPeak#4e5460', rgb: buildDoubleBulwarkBgFloat(0x4e5460, true, 1) },
    { label: '2xBulwarkPeakRGB(85,123,136)', rgb: TWO_X_BULWARK_PEAK_RGB },
  ];
}

// ---------------------------------------------------------------------------
// Recording Canvas2D Spy (for R85-F3)
// ---------------------------------------------------------------------------

interface SpyArc {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly startAngle: number;
  readonly endAngle: number;
}

interface SpyOp {
  readonly order: number;
  readonly op: 'fill' | 'stroke' | 'fillRect';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly arcs: readonly SpyArc[];
  readonly rect?: readonly [number, number, number, number];
  readonly tx: number;
  readonly ty: number;
  readonly rot: number;
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: SpyOp[];
  readonly getSaveDepth: () => number;
  readonly getNanCalls: () => number;
} {
  const ops: SpyOp[] = [];
  let seq = 0;
  let nanCalls = 0;

  interface CtxState {
    fillStyle: string;
    strokeStyle: string;
    globalAlpha: number;
    lineWidth: number;
    lineCap: string;
    lineJoin: string;
    font: string;
    textAlign: string;
    textBaseline: string;
    tx: number;
    ty: number;
    rot: number;
  }

  let st: CtxState = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    tx: 0,
    ty: 0,
    rot: 0,
  };
  const stack: CtxState[] = [];
  let curArcs: SpyArc[] = [];

  const checkFinite = (...vals: number[]): void => {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) {
        nanCalls += 1;
      }
    }
  };

  const stub = {
    get fillStyle(): string {
      return st.fillStyle;
    },
    set fillStyle(v: string) {
      st.fillStyle = v;
    },
    get strokeStyle(): string {
      return st.strokeStyle;
    },
    set strokeStyle(v: string) {
      st.strokeStyle = v;
    },
    get globalAlpha(): number {
      return st.globalAlpha;
    },
    set globalAlpha(v: number) {
      checkFinite(v);
      st.globalAlpha = v;
    },
    get lineWidth(): number {
      return st.lineWidth;
    },
    set lineWidth(v: number) {
      checkFinite(v);
      st.lineWidth = v;
    },
    get lineCap(): string {
      return st.lineCap;
    },
    set lineCap(v: string) {
      st.lineCap = v;
    },
    get lineJoin(): string {
      return st.lineJoin;
    },
    set lineJoin(v: string) {
      st.lineJoin = v;
    },
    get font(): string {
      return st.font;
    },
    set font(v: string) {
      st.font = v;
    },
    get textAlign(): string {
      return st.textAlign;
    },
    set textAlign(v: string) {
      st.textAlign = v;
    },
    get textBaseline(): string {
      return st.textBaseline;
    },
    set textBaseline(v: string) {
      st.textBaseline = v;
    },
    save(): void {
      stack.push({ ...st });
    },
    restore(): void {
      const prev = stack.pop();
      if (prev) {
        st = prev;
      }
    },
    translate(x: number, y: number): void {
      checkFinite(x, y);
      const c = Math.cos(st.rot);
      const s = Math.sin(st.rot);
      st.tx += x * c - y * s;
      st.ty += x * s + y * c;
    },
    rotate(rad: number): void {
      checkFinite(rad);
      st.rot += rad;
    },
    scale(x: number, y: number): void {
      checkFinite(x, y);
    },
    beginPath(): void {
      curArcs = [];
    },
    closePath(): void {},
    moveTo(x: number, y: number): void {
      checkFinite(x, y);
    },
    lineTo(x: number, y: number): void {
      checkFinite(x, y);
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
      checkFinite(cpx, cpy, x, y);
    },
    arc(x: number, y: number, r: number, startAngle: number, endAngle: number): void {
      checkFinite(x, y, r, startAngle, endAngle);
      curArcs.push({ x, y, r, startAngle, endAngle });
    },
    ellipse(
      x: number,
      y: number,
      rx: number,
      ry: number,
      rot: number,
      sAngle: number,
      eAngle: number,
    ): void {
      checkFinite(x, y, rx, ry, rot, sAngle, eAngle);
    },
    rect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
    },
    clip(): void {},
    setLineDash(): void {},
    fill(): void {
      ops.push({
        order: seq++,
        op: 'fill',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        arcs: curArcs.slice(),
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    stroke(): void {
      ops.push({
        order: seq++,
        op: 'stroke',
        color: st.strokeStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        arcs: curArcs.slice(),
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    fillRect(x: number, y: number, w: number, h: number): void {
      checkFinite(x, y, w, h);
      ops.push({
        order: seq++,
        op: 'fillRect',
        color: st.fillStyle,
        alpha: st.globalAlpha,
        lineWidth: st.lineWidth,
        arcs: [],
        rect: [x, y, w, h],
        tx: st.tx,
        ty: st.ty,
        rot: st.rot,
      });
    },
    fillText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
    strokeText(_text: string, x: number, y: number): void {
      checkFinite(x, y);
    },
    measureText(text: string): { readonly width: number } {
      return { width: text.length * 8 };
    },
    createLinearGradient(): { addColorStop(): void } {
      return { addColorStop() {} };
    },
    createRadialGradient(): { addColorStop(): void } {
      return { addColorStop() {} };
    },
  };

  return {
    ctx: stub as unknown as CanvasRenderingContext2D,
    ops,
    getSaveDepth: () => stack.length,
    getNanCalls: () => nanCalls,
  };
}

function makeEnemy(overrides: Partial<RenderEnemySnapshot> = {}): RenderEnemySnapshot {
  return {
    id: 'e-r85',
    kind: 'rusher',
    x: 640,
    y: 700,
    vx: 0,
    vy: 60,
    radius: 10,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    hardness: 0.2,
    ...overrides,
  };
}

function makeSnapshot(
  elapsedMs: number,
  overrides: Partial<RenderWorldSnapshot> = {},
): RenderWorldSnapshot {
  return {
    tick: Math.round(elapsedMs / 16.67),
    elapsedMs,
    width: 1280,
    height: 960,
    road: { left: 280, right: 1000, top: 0, bottom: 960, orientation: 'vertical' },
    phase: 'combat',
    tide: 11,
    totalTides: 20,
    tideProgress: 0.5,
    kills: 10,
    turret: {
      x: 640,
      y: 860,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 60,
      maxHeat: 100,
      overheated: false,
      weaponId: 'incendiary_mortar',
    },
    enemies: [],
    projectiles: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Recording Graphics Spy + Geometry Helpers (for R85-F4)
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

class LanceGraphicsSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  strokePathCalls = 0;
  private fillColor = 0;
  private fillAlpha = 1;
  private seq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(_width: number, _color: number, _alpha = 1): this {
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
  fillCircle(): this {
    return this;
  }
  fillRect(): this {
    return this;
  }
  fillRoundedRect(): this {
    return this;
  }
  strokeCircle(): this {
    return this;
  }
  strokeRect(): this {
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
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
  strokeLineShape(): this {
    return this;
  }
}

/** Signed inward distance from point (px, py) to triangle edges (> 0 strictly inside). */
function minSignedInwardDistanceToTriangle(tri: RecordedTri, px: number, py: number): number {
  const verts: readonly Point2D[] = [
    [tri.x0, tri.y0],
    [tri.x1, tri.y1],
    [tri.x2, tri.y2],
  ];
  const area2 =
    (verts[1]![0] - verts[0]![0]) * (verts[2]![1] - verts[0]![1]) -
    (verts[1]![1] - verts[0]![1]) * (verts[2]![0] - verts[0]![0]);
  const sign = area2 >= 0 ? 1 : -1;
  let minD = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % 3]!;
    const len = Math.hypot(bx - ax, by - ay);
    const cross = ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) * sign;
    minD = Math.min(minD, cross / len);
  }
  return minD;
}

// ===========================================================================
// 1. [R85-F1 · P1] HordeSpecialFx 1% Step 8-Bit & Float Luminance Monotonicity
// ===========================================================================

describe('[R85-F1 · P1] HordeSpecialFx heat spit & enrage ignition 1% step 8-bit/float monotonicity', () => {
  it('1A. syncSpitSlot(heat) uses synchronized quantized ramp + convex alphaRamp with zero float/8-bit/B-channel inversions across 101 steps, all surfaces (incl. RGB(85,123,136)), all elapsedMs, exact endpoints, and 0%<5%<25%<50%<75%<100%', () => {
    const surfaces = buildHordeAuditSurfaces();

    // Exact 0% and 100% endpoints + strict 0% < 5% < 25% < 50% < 75% < 100% tier ordering
    const keyTiers = [0, 0.05, 0.25, 0.5, 0.75, 1.0] as const;
    const keyBolts = keyTiers.map((k) => {
      const fx = new HordeSpecialFxController();
      fx.triggerSpitterAttack(200, 180, 270, 820, makeA11y(k), 'heat');
      return fx.getActiveSpitsView()[0]!;
    });
    expect(keyBolts[0]!.boltColor).toBe(HEAT_SPIT_NON_FLASH_BOLT_COLOR);
    expect(keyBolts[0]!.trailAlpha).toBeCloseTo(0.72, 9);
    expect(keyBolts[0]!.muzzleAlpha).toBeCloseTo(0.78, 9);
    expect(keyBolts[5]!.boltColor).toBe(HEAT_SPIT_FLASH_BOLT_COLOR);
    expect(keyBolts[5]!.trailAlpha).toBeCloseTo(0.92, 9);
    expect(keyBolts[5]!.muzzleAlpha).toBeCloseTo(0.9, 9);

    const asphalt = unpackHex(HORDE_FX_ASPHALT_HEX);
    for (let i = 1; i < keyBolts.length; i += 1) {
      const prevLum = rgbLum(blendFloat(unpackHex(keyBolts[i - 1]!.boltColor), keyBolts[i - 1]!.trailAlpha, asphalt));
      const curLum = rgbLum(blendFloat(unpackHex(keyBolts[i]!.boltColor), keyBolts[i]!.trailAlpha, asphalt));
      expect(curLum, `heat trail strict tier ${keyTiers[i - 1]} -> ${keyTiers[i]}`).toBeGreaterThan(prevLum);
    }

    // Full 101-step sweep across multiple elapsedMs & all surfaces (bare & 0.88 backed)
    for (const elapsedMs of [0, IMPACT_START_MS, 260, 340, 385] as const) {
      const samples = Array.from({ length: 101 }, (_, pct) => {
        const a11y = makeA11y(pct / 100);
        const fx = new HordeSpecialFxController();
        fx.triggerSpitterAttack(200, 180, 270, 820, a11y, 'heat');
        if (elapsedMs > 0) {
          fx.update(elapsedMs, a11y);
        }
        const b = fx.getActiveSpitsView()[0]!;
        return {
          col: unpackHex(b.boltColor),
          trailAlpha: b.trailAlpha,
          muzzleAlpha: b.muzzleAlpha,
          impactAlpha: b.impactAlpha,
        };
      });

      const channels: ReadonlyArray<{
        readonly name: string;
        readonly getAlpha: (s: (typeof samples)[number]) => number;
      }> = [
        { name: 'trail', getAlpha: (s) => s.trailAlpha },
        ...(elapsedMs === 0 ? [{ name: 'muzzle', getAlpha: (s: (typeof samples)[number]) => s.muzzleAlpha }] : []),
        ...(elapsedMs >= IMPACT_START_MS
          ? [{ name: 'impact', getAlpha: (s: (typeof samples)[number]) => s.impactAlpha }]
          : []),
      ];

      for (const ch of channels) {
        for (const surf of surfaces) {
          const backedF = blendFloat(DARK_BACKING_RGB, 0.88, surf.rgb);
          const backed8 = blend8Bit(DARK_BACKING_RGB, 0.88, surf.rgb);
          let prevBareF = -1;
          let prevBare8 = -1;
          let prevBareB8 = -1;
          let prevBackedF = -1;
          let prevBacked8 = -1;

          for (let pct = 0; pct <= 100; pct += 1) {
            const s = samples[pct]!;
            const a = ch.getAlpha(s);
            const bareRgbF = blendFloat(s.col, a, surf.rgb);
            const bareRgb8 = blend8Bit(s.col, a, surf.rgb);
            const bareF = rgbLum(bareRgbF);
            const bare8 = rgbLum(bareRgb8);
            const bkF = rgbLum(blendFloat(s.col, a, backedF));
            const bk8 = rgbLum(blend8Bit(s.col, a, backed8));

            if (pct > 0) {
              expect(
                bareF,
                `heat.${ch.name} bare float @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBareF - 1e-12);
              expect(
                bare8,
                `heat.${ch.name} bare 8-bit @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBare8 - 1e-12);
              expect(
                bareRgb8[2],
                `heat.${ch.name} bare 8-bit B-channel @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBareB8);
              expect(
                bkF,
                `heat.${ch.name} backed float @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBackedF - 1e-12);
              expect(
                bk8,
                `heat.${ch.name} backed 8-bit @${elapsedMs}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBacked8 - 1e-12);
            }
            prevBareF = bareF;
            prevBare8 = bare8;
            prevBareB8 = bareRgb8[2];
            prevBackedF = bkF;
            prevBacked8 = bk8;
          }
        }
      }
    }

    // Smooth endpoint deltas: |ΔL(0%->1%)| < 0.03 and |ΔL(99%->100%)| < 0.03
    const readHeat = (k: number) => {
      const fx = new HordeSpecialFxController();
      fx.triggerSpitterAttack(200, 180, 270, 820, makeA11y(k), 'heat');
      return fx.getActiveSpitsView()[0]!;
    };
    const h0 = readHeat(0);
    const h1 = readHeat(0.01);
    const h99 = readHeat(0.99);
    const h100 = readHeat(1);
    for (const surf of surfaces) {
      const d01 = Math.abs(
        rgbLum(blendFloat(unpackHex(h1.boltColor), h1.trailAlpha, surf.rgb)) -
          rgbLum(blendFloat(unpackHex(h0.boltColor), h0.trailAlpha, surf.rgb)),
      );
      const d99100 = Math.abs(
        rgbLum(blendFloat(unpackHex(h100.boltColor), h100.trailAlpha, surf.rgb)) -
          rgbLum(blendFloat(unpackHex(h99.boltColor), h99.trailAlpha, surf.rgb)),
      );
      expect(d01, `heat 0%->1% |ΔL| on ${surf.label}`).toBeLessThan(0.03);
      expect(d99100, `heat 99%->100% |ΔL| on ${surf.label}`).toBeLessThan(0.03);
    }
  });

  it('1B. syncEnrageSlot uses synchronized quantized ramp + convex alphaRamp with zero float/8-bit/B-channel inversions across 101 steps × progress 0/0.031/0.5/0.9/0.926 × all surfaces (incl. RGB(85,123,136)) and smooth endpoints', () => {
    const surfaces = buildHordeAuditSurfaces();

    // Exact 0% and 100% endpoints
    const fx0 = new HordeSpecialFxController();
    const fx100 = new HordeSpecialFxController();
    fx0.triggerEnrageIgnition(270, 360, 18, makeA11y(0));
    fx100.triggerEnrageIgnition(270, 360, 18, makeA11y(1));
    const e0 = fx0.getActiveEnrageIgnitionsView()[0]!;
    const e100 = fx100.getActiveEnrageIgnitionsView()[0]!;
    expect(e0.ringColor).toBe(ENRAGE_IGNITION_NON_FLASH_RING_COLOR);
    expect(e0.sparkColor).toBe(ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR);
    expect(e0.alpha).toBeCloseTo(0.87, 9);
    expect(e100.ringColor).toBe(ENRAGE_IGNITION_FLASH_RING_COLOR);
    expect(e100.sparkColor).toBe(ENRAGE_IGNITION_FLASH_SPARK_COLOR);
    expect(e100.alpha).toBeCloseTo(0.96, 9);

    // R2 P2 regression: strict 0% < 5% < 25% < 50% < 75% < 100% staircase on both ring & spark
    const keyTiers = [0, 0.05, 0.25, 0.5, 0.75, 1.0] as const;
    const asphaltRgb = unpackHex(0x25282f);
    let prevRingLum = -1;
    let prevSparkLum = -1;
    for (const tier of keyTiers) {
      const fxTier = new HordeSpecialFxController();
      fxTier.triggerEnrageIgnition(270, 360, 18, makeA11y(tier));
      const slot = fxTier.getActiveEnrageIgnitionsView()[0]!;
      const ringLum = rgbLum(blendFloat(unpackHex(slot.ringColor), slot.alpha, asphaltRgb));
      const sparkLum = rgbLum(blendFloat(unpackHex(slot.sparkColor), slot.alpha, asphaltRgb));
      if (prevRingLum >= 0) {
        expect(ringLum, `enrage ring strictly rising at tier ${tier * 100}%`).toBeGreaterThan(prevRingLum);
        expect(sparkLum, `enrage spark strictly rising at tier ${tier * 100}%`).toBeGreaterThan(prevSparkLum);
      }
      prevRingLum = ringLum;
      prevSparkLum = sparkLum;
    }

    // Full 101-step sweep across key progress frames (0, 0.031, 0.5, 0.9, 0.926)
    const elapsedFrames = [
      0,
      0.031 * ENRAGE_IGNITION_LIFE_MS,
      0.5 * ENRAGE_IGNITION_LIFE_MS,
      0.9 * ENRAGE_IGNITION_LIFE_MS,
      0.926 * ENRAGE_IGNITION_LIFE_MS,
    ] as const;

    for (const elapsedMs of elapsedFrames) {
      const samples = Array.from({ length: 101 }, (_, pct) => {
        const a11y = makeA11y(pct / 100);
        const fx = new HordeSpecialFxController();
        fx.triggerEnrageIgnition(270, 360, 18, a11y);
        if (elapsedMs > 0) {
          fx.update(elapsedMs, a11y);
        }
        const p = fx.getActiveEnrageIgnitionsView()[0]!;
        return {
          ringCol: unpackHex(p.ringColor),
          sparkCol: unpackHex(p.sparkColor),
          alpha: p.alpha,
        };
      });

      for (const layer of ['ring', 'spark'] as const) {
        for (const surf of surfaces) {
          const backedF = blendFloat(DARK_BACKING_RGB, 0.88, surf.rgb);
          const backed8 = blend8Bit(DARK_BACKING_RGB, 0.88, surf.rgb);
          let prevBareF = -1;
          let prevBare8 = -1;
          let prevBareB8 = -1;
          let prevBackedF = -1;
          let prevBacked8 = -1;

          for (let pct = 0; pct <= 100; pct += 1) {
            const s = samples[pct]!;
            const col = layer === 'ring' ? s.ringCol : s.sparkCol;
            const bareRgbF = blendFloat(col, s.alpha, surf.rgb);
            const bareRgb8 = blend8Bit(col, s.alpha, surf.rgb);
            const bareF = rgbLum(bareRgbF);
            const bare8 = rgbLum(bareRgb8);
            const bkF = rgbLum(blendFloat(col, s.alpha, backedF));
            const bk8 = rgbLum(blend8Bit(col, s.alpha, backed8));

            if (pct > 0) {
              expect(
                bareF,
                `enrage.${layer} bare float @${elapsedMs.toFixed(1)}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBareF - 1e-12);
              expect(
                bare8,
                `enrage.${layer} bare 8-bit @${elapsedMs.toFixed(1)}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBare8 - 1e-12);
              expect(
                bareRgb8[2],
                `enrage.${layer} bare 8-bit B-channel @${elapsedMs.toFixed(1)}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBareB8);
              expect(
                bkF,
                `enrage.${layer} backed float @${elapsedMs.toFixed(1)}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBackedF - 1e-12);
              expect(
                bk8,
                `enrage.${layer} backed 8-bit @${elapsedMs.toFixed(1)}ms ${surf.label} ${pct - 1}%->${pct}%`,
              ).toBeGreaterThanOrEqual(prevBacked8 - 1e-12);
            }
            prevBareF = bareF;
            prevBare8 = bare8;
            prevBareB8 = bareRgb8[2];
            prevBackedF = bkF;
            prevBacked8 = bk8;
          }
        }
      }
    }

    // Smooth endpoint deltas: |ΔL(0%->1%)| < 0.03 and |ΔL(99%->100%)| < 0.03
    const readEnrage = (k: number) => {
      const fx = new HordeSpecialFxController();
      fx.triggerEnrageIgnition(270, 360, 18, makeA11y(k));
      return fx.getActiveEnrageIgnitionsView()[0]!;
    };
    const p0 = readEnrage(0);
    const p1 = readEnrage(0.01);
    const p99 = readEnrage(0.99);
    const p100 = readEnrage(1);
    for (const surf of surfaces) {
      for (const layer of ['ring', 'spark'] as const) {
        const c0 = unpackHex(layer === 'ring' ? p0.ringColor : p0.sparkColor);
        const c1 = unpackHex(layer === 'ring' ? p1.ringColor : p1.sparkColor);
        const c99 = unpackHex(layer === 'ring' ? p99.ringColor : p99.sparkColor);
        const c100 = unpackHex(layer === 'ring' ? p100.ringColor : p100.sparkColor);
        const d01 = Math.abs(
          rgbLum(blendFloat(c1, p1.alpha, surf.rgb)) - rgbLum(blendFloat(c0, p0.alpha, surf.rgb)),
        );
        const d99100 = Math.abs(
          rgbLum(blendFloat(c100, p100.alpha, surf.rgb)) - rgbLum(blendFloat(c99, p99.alpha, surf.rgb)),
        );
        expect(d01, `enrage.${layer} 0%->1% |ΔL| on ${surf.label}`).toBeLessThan(0.03);
        expect(d99100, `enrage.${layer} 99%->100% |ΔL| on ${surf.label}`).toBeLessThan(0.03);
      }
    }
  });
});

// ===========================================================================
// 2. [R85-F3 · P2] CanvasRenderer Turret Bezel Pass Ordering & #10 Shield Clearance
// ===========================================================================

describe('[R85-F3 · P2] CanvasRenderer turret bezel layering & shielded #10 flare-skitter pounce arc clearance', () => {
  it('2A. drawTurretBarrel emits all dark bezels strictly BEFORE mortar thermal core & pierce_lance overPen rail without slicing either', () => {
    const heatStates = [
      { label: 'cool', heat: 20, overheated: false, expectedHex: PALETTE.heat.cool.toUpperCase() },
      { label: 'warm', heat: 60, overheated: false, expectedHex: PALETTE.heat.warm.toUpperCase() },
      { label: 'hot', heat: 85, overheated: false, expectedHex: PALETTE.heat.hot.toUpperCase() },
      { label: 'overheat', heat: 100, overheated: true, expectedHex: PALETTE.heat.overheat.toUpperCase() },
    ] as const;

    const renderBarrelOps = (weaponId: WeaponKind, heat: number, overheated: boolean): SpyOp[] => {
      const pipe = new FeedbackPipeline({ seed: 8503, accessibility: makeA11y(1.0) });
      const spy = createCanvasSpy();
      const snap = makeSnapshot(500, {
        turret: {
          x: 640,
          y: 860,
          aimAngle: -Math.PI / 2,
          hp: 100,
          maxHp: 100,
          heat,
          maxHeat: 100,
          overheated,
          weaponId,
        },
      });
      new CanvasRenderer().render(spy.ctx, snap, pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      return spy.ops.filter((op) => Math.hypot(op.tx - 640, op.ty - 860) < 20);
    };

    for (const hs of heatStates) {
      // incendiary_mortar: BOTH dark bezels (8.5,-7.5,13,15) and (6.5,-3,17,6) MUST precede BOTH thermal fg rects (10,-6,10,12) and (8,-1.5,14,3)
      const mortarOps = renderBarrelOps('incendiary_mortar', hs.heat, hs.overheated);
      const mortarBezel = mortarOps.find(
        (op) =>
          op.op === 'fillRect' &&
          op.rect !== undefined &&
          Math.abs(op.rect[0] - 8.5) < 1e-4 &&
          Math.abs(op.rect[1] - -7.5) < 1e-4 &&
          Math.abs(op.rect[2] - 13) < 1e-4 &&
          Math.abs(op.rect[3] - 15) < 1e-4,
      );
      const stripBezel = mortarOps.find(
        (op) =>
          op.op === 'fillRect' &&
          op.rect !== undefined &&
          Math.abs(op.rect[0] - 6.5) < 1e-4 &&
          Math.abs(op.rect[1] - -3) < 1e-4 &&
          Math.abs(op.rect[2] - 17) < 1e-4 &&
          Math.abs(op.rect[3] - 6) < 1e-4,
      );
      const mortarFg = mortarOps.find(
        (op) =>
          op.op === 'fillRect' &&
          op.rect !== undefined &&
          Math.abs(op.rect[0] - 10) < 1e-4 &&
          Math.abs(op.rect[1] - -6) < 1e-4 &&
          Math.abs(op.rect[2] - 10) < 1e-4 &&
          Math.abs(op.rect[3] - 12) < 1e-4 &&
          op.color.toUpperCase() === hs.expectedHex,
      );
      const stripFg = mortarOps.find(
        (op) =>
          op.op === 'fillRect' &&
          op.rect !== undefined &&
          Math.abs(op.rect[0] - 8) < 1e-4 &&
          Math.abs(op.rect[1] - -1.5) < 1e-4 &&
          Math.abs(op.rect[2] - 14) < 1e-4 &&
          Math.abs(op.rect[3] - 3) < 1e-4 &&
          op.color.toUpperCase() === hs.expectedHex,
      );

      expect(mortarBezel, `mortar ${hs.label}: chamber bezel`).toBeDefined();
      expect(stripBezel, `mortar ${hs.label}: breech strip bezel`).toBeDefined();
      expect(mortarFg, `mortar ${hs.label}: thermal chamber fg`).toBeDefined();
      expect(stripFg, `mortar ${hs.label}: breech strip fg`).toBeDefined();
      expect(mortarBezel!.order).toBeLessThan(mortarFg!.order);
      expect(stripBezel!.order, `mortar ${hs.label}: breech bezel must NOT overdraw thermal chamber`).toBeLessThan(
        mortarFg!.order,
      );
      expect(stripBezel!.order).toBeLessThan(stripFg!.order);

      // pierce_lance: breech dark bezel (6.5,-3,17,6) must precede & stay disjoint from overPen rail
      const lanceOps = renderBarrelOps('pierce_lance', hs.heat, hs.overheated);
      const lanceBezel = lanceOps.find(
        (op) =>
          op.op === 'fillRect' &&
          op.rect !== undefined &&
          Math.abs(op.rect[0] - 6.5) < 1e-4 &&
          Math.abs(op.rect[1] - -3) < 1e-4 &&
          Math.abs(op.rect[2] - 17) < 1e-4 &&
          Math.abs(op.rect[3] - 6) < 1e-4,
      );
      const lanceRail = lanceOps.find(
        (op) =>
          op.op === 'fillRect' &&
          op.rect !== undefined &&
          op.color.toUpperCase() === PALETTE.projectile.overPen.toUpperCase(),
      );
      expect(lanceBezel, `pierce_lance ${hs.label}: breech bezel`).toBeDefined();
      expect(lanceRail, `pierce_lance ${hs.label}: overPen rail`).toBeDefined();
      expect(
        lanceBezel!.order,
        `pierce_lance ${hs.label}: dark bezel must NOT overdraw overPen rail`,
      ).toBeLessThan(lanceRail!.order);
      expect(
        lanceRail!.rect![0],
        `pierce_lance ${hs.label}: overPen rail start x must clear breech bezel right edge (23.5)`,
      ).toBeGreaterThanOrEqual(23.5);
    }
  });

  it('2B. #10 flare-skitter near-detonation warning arc clears active shield carapace (fg & dark backing) at r = 6..14 while preserving exact unshielded radius r*1.46+4.0', () => {
    const peakMs = (1000 / POUNCE_PULSE_HZ) * 0.25;
    const troughMs = (1000 / POUNCE_PULSE_HZ) * 0.75;

    const renderEnemyOps = (enemy: RenderEnemySnapshot, intensity: number, elapsedMs: number): SpyOp[] => {
      const pipe = new FeedbackPipeline({ seed: 8504, accessibility: makeA11y(intensity) });
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(elapsedMs, { enemies: [enemy] }), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
        showEnemyBars: true,
      });
      expect(spy.getSaveDepth()).toBe(0);
      expect(spy.getNanCalls()).toBe(0);
      return spy.ops;
    };

    const findPounceArcs = (ops: readonly SpyOp[], enemy: RenderEnemySnapshot): readonly SpyOp[] =>
      ops.filter(
        (op) =>
          op.op === 'stroke' &&
          Math.abs(op.tx - enemy.x) < 1e-3 &&
          Math.abs(op.ty - enemy.y) < 1e-3 &&
          Math.abs(op.rot) < 1e-4 &&
          op.arcs.length === 1 &&
          Math.abs(op.arcs[0]!.x) < 1e-3 &&
          Math.abs(op.arcs[0]!.y) < 1e-3 &&
          op.arcs[0]!.startAngle > 0 &&
          op.arcs[0]!.endAngle < Math.PI &&
          op.arcs[0]!.r >= enemy.radius * 1.4,
      );

    const findShieldStrokeArcs = (ops: readonly SpyOp[], enemy: RenderEnemySnapshot): readonly SpyOp[] =>
      ops.filter(
        (op) =>
          op.op === 'stroke' &&
          Math.abs(op.tx - enemy.x) < 1e-3 &&
          Math.abs(op.ty - enemy.y) < 1e-3 &&
          op.arcs.length === 1 &&
          Math.abs(op.arcs[0]!.x) < 1e-3 &&
          Math.abs(op.arcs[0]!.y) < 1e-3 &&
          Math.abs(op.arcs[0]!.r - (enemy.radius + 6)) < 1e-3 &&
          op.arcs[0]!.startAngle < 0 &&
          op.arcs[0]!.endAngle > 0,
      );

    // Shielded flare-skitter across compact & standard radii (r = 6, 10, 11, 12, 14)
    for (const r of [6, 10, 11, 12, 14] as const) {
      for (const [shield, maxShield] of [
        [40, 40],
        [10, 40],
      ] as const) {
        for (const [intensity, elapsedMs] of [
          [0, peakMs],
          [1.0, troughMs],
          [1.0, peakMs],
        ] as const) {
          const enemy = makeEnemy({
            id: `fs-sh-${r}-${shield}`,
            species: 'flare-skitter',
            radius: r,
            y: 700,
            selfDestructOnAttack: true,
            shield,
            maxShield,
          });
          const ops = renderEnemyOps(enemy, intensity, elapsedMs);
          const pounceArcs = findPounceArcs(ops, enemy);
          const shieldArcs = findShieldStrokeArcs(ops, enemy);

          expect(pounceArcs, `r=${r} shield=${shield}: pounce arcs`).toHaveLength(2);
          expect(shieldArcs, `r=${r} shield=${shield}: shield stroke arcs`).toHaveLength(2);

          const [pounceBk] = pounceArcs as [SpyOp, SpyOp];
          const [shieldBk, shieldFg] = shieldArcs as [SpyOp, SpyOp];
          const pounceBkInner = pounceBk.arcs[0]!.r - pounceBk.lineWidth * 0.5;
          const shieldFgOuter = shieldFg.arcs[0]!.r + shieldFg.lineWidth * 0.5;
          const shieldBkOuter = shieldBk.arcs[0]!.r + shieldBk.lineWidth * 0.5;

          expect(
            pounceBkInner,
            `r=${r} shield=${shield}/${maxShield} f=${intensity}: pounce dark backing inner (${pounceBkInner.toFixed(2)}) must clear shield fg outer (${shieldFgOuter.toFixed(2)})`,
          ).toBeGreaterThan(shieldFgOuter);
          expect(
            pounceBkInner,
            `r=${r} shield=${shield}/${maxShield} f=${intensity}: pounce dark backing inner (${pounceBkInner.toFixed(2)}) must clear shield backing outer (${shieldBkOuter.toFixed(2)})`,
          ).toBeGreaterThan(shieldBkOuter);
        }
      }
    }

    // Unshielded flare-skitter preserves exact legacy radius r * 1.46 + 4.0 (+ 0.45 at peak flash)
    for (const r of [10, 12] as const) {
      const unshielded = makeEnemy({
        id: `fs-unsh-${r}`,
        species: 'flare-skitter',
        radius: r,
        y: 760,
        selfDestructOnAttack: true,
        shield: 0,
        maxShield: 0,
      });
      const peakOps = renderEnemyOps(unshielded, 1.0, peakMs);
      const offOps = renderEnemyOps(unshielded, 0, peakMs);
      const peakArcs = findPounceArcs(peakOps, unshielded);
      const offArcs = findPounceArcs(offOps, unshielded);
      expect(peakArcs).toHaveLength(2);
      expect(offArcs).toHaveLength(2);
      expect(peakArcs[0]!.arcs[0]!.r).toBeCloseTo(r * 1.46 + 4.0 + 0.45, 5);
      expect(offArcs[0]!.arcs[0]!.r).toBeCloseTo(r * 1.46 + 4.0, 5);
    }
  });
});

// ===========================================================================
// 3. [R85-F4 · P2] escalating_lance (贯灰) Sheath Front Containment & Spine Over Chevrons
// ===========================================================================

describe('[R85-F4 · P2] escalating_lance sheath front containment & incandescent spine over chevrons', () => {
  it('3A. pulls sheath front back to dir=+11 so both Pass-1 backing & Pass-2 fg front corners stay strictly inside the spearhead contour across headings, piercedCount=0/2/5, and redline', () => {
    const headings: readonly (readonly [string, number, number])[] = [
      ['vertical', 0, -900],
      ['diagonal', 636, -636],
      ['horizontal', 900, 0],
    ];

    for (const [hLabel, vx, vy] of headings) {
      const invLen = 1 / Math.hypot(vx, vy);
      const dirX = vx * invLen;
      const dirY = vy * invLen;
      const px = 270;
      const py = 440;

      for (const piercedCount of [0, 2, 5] as const) {
        for (const inRedline of [false, true] as const) {
          const spy = new LanceGraphicsSpy();
          const proj: DeliveryProjectileSnapshot = {
            x: px,
            y: py,
            vx,
            vy,
            radius: 5,
            delivery: 'escalating_lance',
            piercedCount,
            inRedline,
          };
          drawDeliveryProjectile(spy, proj, true, 1.0, 250);
          expect(spy.strokePathCalls).toBe(0);

          const bkTris = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const fgTris = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);

          // Pass 1: [sheathBk0, sheathBk1, spearheadBk, ...chevronBks]
          // Pass 2: [sheathFg0, sheathFg1, spearheadFg, ...chevrons, spine0, spine1]
          const bkSheathVerts: Point2D[] = [bkTris[0]!, bkTris[1]!].flatMap((t) => [
            [t.x0, t.y0] as Point2D,
            [t.x1, t.y1] as Point2D,
            [t.x2, t.y2] as Point2D,
          ]);
          const fgSheathVerts: Point2D[] = [fgTris[0]!, fgTris[1]!].flatMap((t) => [
            [t.x0, t.y0] as Point2D,
            [t.x1, t.y1] as Point2D,
            [t.x2, t.y2] as Point2D,
          ]);
          const spearBk = bkTris[2]!;
          const spearFg = fgTris[2]!;

          const maxBkAxial = Math.max(...bkSheathVerts.map(([x, y]) => (x - px) * dirX + (y - py) * dirY));
          const maxFgAxial = Math.max(...fgSheathVerts.map(([x, y]) => (x - px) * dirX + (y - py) * dirY));

          expect(
            maxFgAxial,
            `escalating_lance(${hLabel}, p=${piercedCount}, red=${inRedline}) fg sheath front axial <= 11`,
          ).toBeCloseTo(11, 4);
          expect(
            maxBkAxial,
            `escalating_lance(${hLabel}, p=${piercedCount}, red=${inRedline}) bk sheath front axial <= 11`,
          ).toBeCloseTo(11, 4);

          // Every front vertex (axial > 8) of BOTH fg sheath & bk sheath must lie strictly inside its spearhead triangle
          const fgFrontVerts = fgSheathVerts.filter(([x, y]) => (x - px) * dirX + (y - py) * dirY > 8);
          const bkFrontVerts = bkSheathVerts.filter(([x, y]) => (x - px) * dirX + (y - py) * dirY > 8);
          expect(fgFrontVerts.length).toBeGreaterThanOrEqual(2);
          expect(bkFrontVerts.length).toBeGreaterThanOrEqual(2);

          for (const [fx, fy] of fgFrontVerts) {
            const inward = minSignedInwardDistanceToTriangle(spearFg, fx, fy);
            expect(
              inward,
              `escalating_lance(${hLabel}, p=${piercedCount}, red=${inRedline}) fg sheath corner must stay inside fg spearhead (inward=${inward.toFixed(4)}px)`,
            ).toBeGreaterThan(0.5);
          }
          for (const [bx, by] of bkFrontVerts) {
            const inward = minSignedInwardDistanceToTriangle(spearBk, bx, by);
            expect(
              inward,
              `escalating_lance(${hLabel}, p=${piercedCount}, red=${inRedline}) bk sheath corner must stay inside bk spearhead (inward=${inward.toFixed(4)}px)`,
            ).toBeGreaterThan(0.5);
          }
        }
      }
    }
  });

  it('3B. draws Pass-2 outerColor chevrons strictly BEFORE the incandescent coreColor spine while keeping fgTris[2] as the spearhead triangle', () => {
    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      for (const piercedCount of [0, 1, 2, 3, 5] as const) {
        const spy = new LanceGraphicsSpy();
        drawDeliveryProjectile(
          spy,
          {
            x: 270,
            y: 440,
            vx: 0,
            vy: -960,
            radius: 5,
            delivery: 'escalating_lance',
            piercedCount,
            inRedline: piercedCount >= 3,
          },
          flashEnabled,
          flashIntensity,
          240,
        );

        const bkTris = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
        const fgTris = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        const chevrons = Math.min(4, 1 + piercedCount);

        expect(bkTris).toHaveLength(3 + chevrons * 4);
        expect(fgTris).toHaveLength(5 + chevrons * 4);
        expect(Math.max(...bkTris.map((t) => t.order))).toBeLessThan(
          Math.min(...fgTris.map((t) => t.order)),
        );

        const outerColor = fgTris[0]!.color;
        const coreColor = fgTris[2]!.color;
        expect(coreColor).not.toBe(outerColor);

        // fgTris[2] MUST remain the spearhead triangle (tip at y = 440 - 21 = 419, base at y = 440 - 8 = 432)
        const spearFg = fgTris[2]!;
        expect(Math.min(spearFg.y0, spearFg.y1, spearFg.y2)).toBeCloseTo(440 - 21, 4);
        expect(Math.max(spearFg.y0, spearFg.y1, spearFg.y2)).toBeCloseTo(440 - 8, 4);

        // Chevrons are all outerColor triangles after sheath (indices 0, 1)
        const chevronTris = fgTris.slice(2).filter((t) => t.color === outerColor);
        // Spine is all coreColor triangles after spearhead (index 2)
        const spineTris = fgTris.slice(3).filter((t) => t.color === coreColor);

        expect(chevronTris, `p=${piercedCount}: chevron triangle count`).toHaveLength(chevrons * 4);
        expect(spineTris, `p=${piercedCount}: spine triangle count`).toHaveLength(2);

        const maxChevronOrder = Math.max(...chevronTris.map((t) => t.order));
        const minSpineOrder = Math.min(...spineTris.map((t) => t.order));
        expect(
          maxChevronOrder,
          `p=${piercedCount} flash=${flashIntensity}: all outerColor chevrons (${maxChevronOrder}) must be emitted strictly BEFORE incandescent coreColor spine (${minSpineOrder})`,
        ).toBeLessThan(minSpineOrder);
      }
    }
  });
});
