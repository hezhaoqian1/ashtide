import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanvasRenderer } from '../src/render/canvasRenderer.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type { RenderWorldSnapshot } from '../src/render/contracts.ts';
import type { PendingImpactSlash } from '../src/render/damageNumbers.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  ACID_SPIT_FLASH_BOLT_COLOR,
  ACID_SPIT_FLASH_CORE_COLOR,
  ACID_SPIT_NON_FLASH_BOLT_COLOR,
  ACID_SPIT_NON_FLASH_CORE_COLOR,
  ACID_SPIT_TRAVEL_MS,
  BULWARK_AURA_PULSE_HZ,
  ENRAGE_IGNITION_FLASH_RING_COLOR,
  ENRAGE_IGNITION_FLASH_SPARK_COLOR,
  ENRAGE_IGNITION_LIFE_MS,
  ENRAGE_IGNITION_NON_FLASH_RING_COLOR,
  ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR,
  HEAT_SPIT_FLASH_BOLT_COLOR,
  HEAT_SPIT_FLASH_CORE_COLOR,
  HEAT_SPIT_NON_FLASH_BOLT_COLOR,
  HEAT_SPIT_NON_FLASH_CORE_COLOR,
  HORDE_FX_ASPHALT_HEX,
  HORDE_THROTTLED_PEAK_ALPHA,
  HordeSpecialFxController,
  SPLIT_POD_FLASH_FILAMENT_COLOR,
  SPLIT_POD_FLASH_RING_COLOR,
  SPLIT_POD_LIFE_MS,
  SPLIT_POD_NON_FLASH_FILAMENT_COLOR,
  SPLIT_POD_NON_FLASH_RING_COLOR,
  VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_FLASH_RING_COLOR,
  VOLATILE_DETONATE_LIFE_MS,
  VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
} from '../src/render/hordeSpecialFx.ts';
import { PALETTE } from '../src/render/palette.ts';
import type { ParticleItem, ParticleKind } from '../src/render/particleBudget.ts';
import {
  drawDeliveryProjectile,
  type GraphicsLike,
} from '../src/render/turretVisuals.ts';

type RgbTuple = readonly [number, number, number];

const DARK_BACKING_HEX = 0x0d1015;
const DARK_BACKING_CSS = '#0D1015';
const CRIT_STROKE_CSS = PALETTE.damageNumber.stroke.toUpperCase();
const HAZARD_STRIPE_HEX = 0xbc8025;
const BRIGHT_FLASH_HEX = 0xfffdf7;
const CHASSIS_TRIM_HEX = 0xd9cbb5;
const IMPACT_START_MS = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms
const MIN_WCAG_CR = 3.05;

const FLASH_TIERS: readonly {
  readonly label: string;
  readonly a11y: AccessibilitySettings;
}[] = [
  { label: '0%', a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 } },
  { label: '1%', a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.01 } },
  { label: '5%', a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.05 } },
  { label: '10%', a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.1 } },
  { label: '25%', a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 } },
  { label: '50%', a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 } },
  { label: '75%', a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.75 } },
  { label: '90%', a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.9 } },
  { label: '99%', a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.99 } },
  { label: '100%', a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 } },
];

const AUDIT_SURFACES = [
  0x0d1015,
  0x181c23,
  0x1e2027,
  HORDE_FX_ASPHALT_HEX,
  0x2f343e,
  0x333845,
  0x464b56,
  0x4e5460,
] as const;

function makeA11y(flashIntensity: number, flashEnabled = flashIntensity > 0): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled,
    flashIntensity,
  };
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function parseCssHex(css: string): number | null {
  const m = /^#([0-9a-fA-F]{6})$/.exec(css.trim());
  if (!m) {
    return null;
  }
  return Number.parseInt(m[1]!, 16);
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

function boostHeatBoltAlpha(raw: number): number {
  const a = Math.max(0, Math.min(1, raw));
  return a * (1.72 - 0.72 * a);
}

interface RecordedCanvasOp {
  readonly order: number;
  readonly op: 'stroke' | 'fill';
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly lineJoin: string;
  readonly points: readonly (readonly [number, number])[];
  readonly arcs: readonly { readonly x: number; readonly y: number; readonly r: number }[];
  readonly tx: number;
  readonly ty: number;
}

interface CtxTransformState {
  strokeStyle: string;
  fillStyle: string;
  globalAlpha: number;
  lineWidth: number;
  lineJoin: string;
  tx: number;
  ty: number;
}

function createCanvasSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly ops: RecordedCanvasOp[];
  readonly getSaveCount: () => number;
  readonly getSaveDepth: () => number;
} {
  const ops: RecordedCanvasOp[] = [];
  const stack: CtxTransformState[] = [];
  let curPoints: Array<readonly [number, number]> = [];
  let curArcs: Array<{ readonly x: number; readonly y: number; readonly r: number }> = [];
  let order = 0;
  let saveCount = 0;

  const state: Record<string, unknown> = {
    strokeStyle: '#000000',
    fillStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '12px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    globalCompositeOperation: 'source-over',
    shadowBlur: 0,
    shadowColor: 'rgba(0,0,0,0)',
  };
  let tx = 0;
  let ty = 0;

  const noop = (): void => {};
  const gradientStub = { addColorStop: noop };

  const methods: Record<string, (...args: readonly unknown[]) => unknown> = {
    save: () => {
      saveCount += 1;
      stack.push({
        strokeStyle: String(state.strokeStyle),
        fillStyle: String(state.fillStyle),
        globalAlpha: Number(state.globalAlpha),
        lineWidth: Number(state.lineWidth),
        lineJoin: String(state.lineJoin),
        tx,
        ty,
      });
    },
    restore: () => {
      const prev = stack.pop();
      if (prev !== undefined) {
        state.strokeStyle = prev.strokeStyle;
        state.fillStyle = prev.fillStyle;
        state.globalAlpha = prev.globalAlpha;
        state.lineWidth = prev.lineWidth;
        state.lineJoin = prev.lineJoin;
        tx = prev.tx;
        ty = prev.ty;
      }
    },
    translate: (x: unknown, y: unknown) => {
      tx += Number(x);
      ty += Number(y);
    },
    beginPath: () => {
      curPoints = [];
      curArcs = [];
    },
    moveTo: (x: unknown, y: unknown) => {
      curPoints.push([Number(x), Number(y)]);
    },
    lineTo: (x: unknown, y: unknown) => {
      curPoints.push([Number(x), Number(y)]);
    },
    arc: (x: unknown, y: unknown, r: unknown) => {
      curArcs.push({ x: Number(x), y: Number(y), r: Number(r) });
    },
    stroke: () => {
      ops.push({
        order,
        op: 'stroke',
        color: String(state.strokeStyle),
        alpha: Number(state.globalAlpha),
        lineWidth: Number(state.lineWidth),
        lineJoin: String(state.lineJoin),
        points: curPoints.slice(),
        arcs: curArcs.slice(),
        tx,
        ty,
      });
      order += 1;
    },
    fill: () => {
      ops.push({
        order,
        op: 'fill',
        color: String(state.fillStyle),
        alpha: Number(state.globalAlpha),
        lineWidth: Number(state.lineWidth),
        lineJoin: String(state.lineJoin),
        points: curPoints.slice(),
        arcs: curArcs.slice(),
        tx,
        ty,
      });
      order += 1;
    },
    createLinearGradient: () => gradientStub,
    createRadialGradient: () => gradientStub,
    measureText: (text: unknown) => ({ width: String(text ?? '').length * 8 }),
  };

  const ctx = new Proxy(state, {
    get(target, prop) {
      if (typeof prop === 'string') {
        const fn = methods[prop];
        if (fn !== undefined) {
          return fn;
        }
        if (prop in target) {
          return target[prop];
        }
      }
      return noop;
    },
    set(target, prop, value) {
      if (typeof prop === 'string') {
        target[prop] = value;
      }
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;

  return {
    ctx,
    ops,
    getSaveCount: () => saveCount,
    getSaveDepth: () => stack.length,
  };
}

function makeSnapshot(elapsedMs = 0): RenderWorldSnapshot {
  return {
    tick: Math.round(elapsedMs / 16.67),
    elapsedMs,
    width: 1280,
    height: 720,
    road: { left: 320, right: 960, top: 60, bottom: 680, orientation: 'vertical' },
    phase: 'combat',
    tide: 1,
    totalTides: 5,
    tideProgress: 0.2,
    kills: 0,
    turret: {
      x: 640,
      y: 620,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 10,
      maxHeat: 100,
      overheated: false,
      weaponId: 'pierce_lance',
    },
    enemies: [],
    projectiles: [],
  };
}

function makeParticle(
  id: number,
  kind: ParticleKind,
  overrides: Partial<ParticleItem> = {},
): ParticleItem {
  return {
    id,
    kind,
    priority: 1,
    x: 640,
    y: 340,
    x2: 640,
    y2: 260,
    vx: 0,
    vy: -20,
    angle: -Math.PI / 2,
    spin: 0,
    size: 4,
    endSize: 12,
    length: 18,
    color: PALETTE.projectile.core,
    strokeColor: PALETTE.projectile.ember,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: 180,
    ...overrides,
  };
}

function makePendingSlash(id: number, alpha = 0.9): PendingImpactSlash {
  return {
    id,
    originX: 600,
    originY: 340,
    targetX: 632,
    targetY: 312,
    alpha,
  };
}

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

class MortarGraphicsSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  strokePathCalls = 0;
  private fillColor = 0;
  private fillAlpha = 1;
  private order = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(_lineWidth: number, _color: number, _alpha = 1): this {
    return this;
  }

  fillRect(_x: number, _y: number, _width: number, _height: number): this {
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
      order: this.order,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    this.order += 1;
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(_x: number, _y: number): this {
    return this;
  }

  lineTo(_x: number, _y: number): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

/** Signed clearance of point (px, py) strictly inside triangle (x0,y0)-(x1,y1)-(x2,y2): positive means inside by >= returned px from every edge. */
function minInwardEdgeDistance(tri: RecordedTri, px: number, py: number): number {
  const area2 =
    (tri.x1 - tri.x0) * (tri.y2 - tri.y0) - (tri.y1 - tri.y0) * (tri.x2 - tri.x0);
  const sign = area2 >= 0 ? 1 : -1;
  const verts: readonly (readonly [number, number])[] = [
    [tri.x0, tri.y0],
    [tri.x1, tri.y1],
    [tri.x2, tri.y2],
  ];
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 3; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % 3]!;
    const len = Math.hypot(bx - ax, by - ay);
    const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const dist = (sign * cross) / len;
    if (dist < minDist) {
      minDist = dist;
    }
  }
  return minDist;
}

describe('R75 Render Smooth Backing Closure: [R75-F2], [R75-F5], [R75-F7]', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. [R75-F2 · P1] smoothly interpolates colors & alphas from 0% to 100% across all 4 HordeSpecialFx sync*Slot pools with |ΔL(0%->1%)| << 0.05, exact 0%/100% endpoints, strict monotonicity & WCAG >= 3.05:1', () => {
    const sampleChannel = (
      a11y: AccessibilitySettings,
    ): ReadonlyArray<{
      readonly label: string;
      readonly color: number;
      readonly alpha: number;
      readonly sceneBoost: boolean;
    }> => {
      const fxSpitAcid = new HordeSpecialFxController();
      fxSpitAcid.triggerSpitterAttack(200, 180, 270, 820, a11y, 'acid');
      const acid0 = fxSpitAcid.getActiveSpitsView()[0]!;
      const acidTrail = { label: 'acid.trail', color: acid0.boltColor, alpha: acid0.trailAlpha, sceneBoost: false };
      const acidMuzzle = { label: 'acid.muzzle', color: acid0.boltColor, alpha: acid0.muzzleAlpha, sceneBoost: false };
      fxSpitAcid.update(IMPACT_START_MS, a11y);
      const acidImpact = { label: 'acid.impact', color: acid0.boltColor, alpha: acid0.impactAlpha, sceneBoost: false };

      const fxSpitHeat = new HordeSpecialFxController();
      fxSpitHeat.triggerSpitterAttack(200, 180, 270, 820, a11y, 'heat');
      const heat0 = fxSpitHeat.getActiveSpitsView()[0]!;
      const heatTrail = { label: 'heat.trail', color: heat0.boltColor, alpha: heat0.trailAlpha, sceneBoost: true };
      const heatMuzzle = { label: 'heat.muzzle', color: heat0.boltColor, alpha: heat0.muzzleAlpha, sceneBoost: true };
      fxSpitHeat.update(IMPACT_START_MS, a11y);
      const heatImpact = { label: 'heat.impact', color: heat0.boltColor, alpha: heat0.impactAlpha, sceneBoost: true };

      const fxSplit = new HordeSpecialFxController();
      fxSplit.triggerSplitterRupture(260, 340, 16, a11y, 3);
      const split0 = fxSplit.getActiveSplitsView()[0]!;
      const splitRing = { label: 'split.ring', color: split0.ringColor, alpha: split0.alpha, sceneBoost: true };
      const splitFil = { label: 'split.filament', color: split0.filamentColor, alpha: split0.alpha, sceneBoost: true };

      const fxVol = new HordeSpecialFxController();
      fxVol.triggerVolatileDetonation(260, 380, 16, a11y, 12);
      const vol0 = fxVol.getActiveVolatileDetonationsView()[0]!;
      const volRing = { label: 'volatile.ring', color: vol0.ringColor, alpha: vol0.alpha, sceneBoost: true };
      const volHeat = { label: 'volatile.heatRing', color: vol0.heatRingColor, alpha: vol0.heatAlpha, sceneBoost: true };
      const volShard = { label: 'volatile.shard', color: vol0.heatRingColor, alpha: vol0.alpha, sceneBoost: true };

      const fxEnr = new HordeSpecialFxController();
      fxEnr.triggerEnrageIgnition(270, 360, 18, a11y);
      const enr0 = fxEnr.getActiveEnrageIgnitionsView()[0]!;
      const enrRing = { label: 'enrage.ring', color: enr0.ringColor, alpha: enr0.alpha, sceneBoost: false };
      const enrSpark = { label: 'enrage.spark', color: enr0.sparkColor, alpha: enr0.alpha, sceneBoost: false };

      return [
        acidTrail,
        acidMuzzle,
        acidImpact,
        heatTrail,
        heatMuzzle,
        heatImpact,
        splitRing,
        splitFil,
        volRing,
        volHeat,
        volShard,
        enrRing,
        enrSpark,
      ];
    };

    const tierSamples = FLASH_TIERS.map((t) => sampleChannel(t.a11y));
    const channelCount = tierSamples[0]!.length;

    // 1A. 0% -> 1% step jump must stay strictly << 0.05 (max |ΔL| < 0.015 on both bare API & scene-boosted compositing)
    for (let c = 0; c < channelCount; c += 1) {
      const s0 = tierSamples[0]![c]!;
      const s1 = tierSamples[1]![c]!;
      const s50 = tierSamples[5]![c]!;
      const s100 = tierSamples[tierSamples.length - 1]![c]!;

      for (const bgHex of AUDIT_SURFACES) {
        const bg = unpackHex(bgHex);
        const l0 = rgbLum(blendFloat(unpackHex(s0.color), s0.alpha, bg));
        const l1 = rgbLum(blendFloat(unpackHex(s1.color), s1.alpha, bg));
        const dBare = Math.abs(l1 - l0);
        expect(
          dBare,
          `${s0.label} bare 0%->1% |ΔL|=${dBare.toFixed(4)} over #${bgHex.toString(16)} must be < 0.015`,
        ).toBeLessThan(0.015);

        if (s0.sceneBoost) {
          const sl0 = rgbLum(blendFloat(unpackHex(s0.color), boostHeatBoltAlpha(s0.alpha), bg));
          const sl1 = rgbLum(blendFloat(unpackHex(s1.color), boostHeatBoltAlpha(s1.alpha), bg));
          const dScene = Math.abs(sl1 - sl0);
          expect(
            dScene,
            `${s0.label} scene-boosted 0%->1% |ΔL|=${dScene.toFixed(4)} over #${bgHex.toString(16)} must be < 0.015`,
          ).toBeLessThan(0.015);
        }

        // Strict float luminance monotonicity across all 10 tiers (incl. 90% -> 99% -> 100%)
        let prevL = -1;
        for (let ti = 0; ti < FLASH_TIERS.length; ti += 1) {
          const st = tierSamples[ti]![c]!;
          const lt = rgbLum(blendFloat(unpackHex(st.color), st.alpha, bg));
          if (prevL >= 0) {
            expect(
              lt,
              `${s0.label} float monotonic at ${FLASH_TIERS[ti]!.label} over #${bgHex.toString(16)}`,
            ).toBeGreaterThanOrEqual(prevL - 1e-12);
          }
          prevL = lt;
        }
      }

      // Intermediate 50% color must NOT binary-jump to 100% flash color when endpoints differ
      if (s0.color !== s100.color) {
        expect(s50.color, `${s0.label} @ 50% must interpolate, not equal 0%`).not.toBe(s0.color);
        expect(s50.color, `${s0.label} @ 50% must interpolate, not binary-jump to 100%`).not.toBe(s100.color);
      }

      // Onset WCAG >= 3.05:1 over #25282f asphalt at every flash tier
      const asphalt = unpackHex(HORDE_FX_ASPHALT_HEX);
      const lAsphalt = rgbLum(asphalt);
      for (let ti = 0; ti < FLASH_TIERS.length; ti += 1) {
        const st = tierSamples[ti]![c]!;
        const cr = contrastRatio(rgbLum(blendFloat(unpackHex(st.color), st.alpha, asphalt)), lAsphalt);
        expect(cr, `${s0.label} @ ${FLASH_TIERS[ti]!.label} CR >= 3.05`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
      }
    }

    // 1A-2. Raw acid.boltColor luminance must be strictly non-decreasing across all tiers (incl. 90% -> 99% -> 100%)
    {
      let prevRawLum = -1;
      for (let ti = 0; ti < FLASH_TIERS.length; ti += 1) {
        const fxAcid = new HordeSpecialFxController();
        fxAcid.triggerSpitterAttack(200, 180, 270, 820, FLASH_TIERS[ti]!.a11y, 'acid');
        const boltHex = fxAcid.getActiveSpitsView()[0]!.boltColor;
        const rawLum = rgbLum(unpackHex(boltHex));
        if (prevRawLum >= 0) {
          expect(
            rawLum,
            `raw acid.boltColor luminance monotonic at ${FLASH_TIERS[ti]!.label} (0x${boltHex.toString(16)})`,
          ).toBeGreaterThanOrEqual(prevRawLum - 1e-12);
        }
        prevRawLum = rawLum;
      }
    }

    // 1B. Exact 0% and 100% endpoint preservation across all 4 pools
    {
      const off = FLASH_TIERS[0]!.a11y;
      const full = FLASH_TIERS[FLASH_TIERS.length - 1]!.a11y;
      const fxOff = new HordeSpecialFxController();
      const fxFull = new HordeSpecialFxController();

      fxOff.triggerSpitterAttack(200, 180, 270, 820, off, 'acid');
      fxFull.triggerSpitterAttack(200, 180, 270, 820, full, 'acid');
      expect(fxOff.getActiveSpitsView()[0]!.boltColor).toBe(ACID_SPIT_NON_FLASH_BOLT_COLOR);
      expect(fxOff.getActiveSpitsView()[0]!.coreColor).toBe(ACID_SPIT_NON_FLASH_CORE_COLOR);
      expect(fxOff.getActiveSpitsView()[0]!.trailAlpha).toBeCloseTo(0.64, 9);
      expect(fxOff.getActiveSpitsView()[0]!.muzzleAlpha).toBeCloseTo(0.66, 9);
      expect(fxOff.getActiveSpitsView()[0]!.coreAlpha).toBe(0);
      expect(fxFull.getActiveSpitsView()[0]!.boltColor).toBe(ACID_SPIT_FLASH_BOLT_COLOR);
      expect(fxFull.getActiveSpitsView()[0]!.coreColor).toBe(ACID_SPIT_FLASH_CORE_COLOR);
      expect(fxFull.getActiveSpitsView()[0]!.trailAlpha).toBeCloseTo(0.92, 9);
      expect(fxFull.getActiveSpitsView()[0]!.muzzleAlpha).toBeCloseTo(0.9, 9);
      expect(fxFull.getActiveSpitsView()[0]!.coreAlpha).toBeCloseTo(0.85, 9);

      fxOff.reset();
      fxFull.reset();
      fxOff.triggerSpitterAttack(200, 180, 270, 820, off, 'heat');
      fxFull.triggerSpitterAttack(200, 180, 270, 820, full, 'heat');
      expect(fxOff.getActiveSpitsView()[0]!.boltColor).toBe(HEAT_SPIT_NON_FLASH_BOLT_COLOR);
      expect(fxOff.getActiveSpitsView()[0]!.coreColor).toBe(HEAT_SPIT_NON_FLASH_CORE_COLOR);
      expect(fxOff.getActiveSpitsView()[0]!.trailAlpha).toBeCloseTo(0.72, 9);
      expect(fxOff.getActiveSpitsView()[0]!.muzzleAlpha).toBeCloseTo(0.78, 9);
      expect(fxFull.getActiveSpitsView()[0]!.boltColor).toBe(HEAT_SPIT_FLASH_BOLT_COLOR);
      expect(fxFull.getActiveSpitsView()[0]!.coreColor).toBe(HEAT_SPIT_FLASH_CORE_COLOR);
      expect(fxFull.getActiveSpitsView()[0]!.trailAlpha).toBeCloseTo(0.92, 9);
      expect(fxFull.getActiveSpitsView()[0]!.muzzleAlpha).toBeCloseTo(0.9, 9);

      fxOff.triggerSplitterRupture(260, 340, 16, off, 3);
      fxFull.triggerSplitterRupture(260, 340, 16, full, 3);
      expect(fxOff.getActiveSplitsView()[0]!.ringColor).toBe(SPLIT_POD_NON_FLASH_RING_COLOR);
      expect(fxOff.getActiveSplitsView()[0]!.filamentColor).toBe(SPLIT_POD_NON_FLASH_FILAMENT_COLOR);
      expect(fxOff.getActiveSplitsView()[0]!.alpha).toBeCloseTo(0.72, 9);
      expect(fxFull.getActiveSplitsView()[0]!.ringColor).toBe(SPLIT_POD_FLASH_RING_COLOR);
      expect(fxFull.getActiveSplitsView()[0]!.filamentColor).toBe(SPLIT_POD_FLASH_FILAMENT_COLOR);
      expect(fxFull.getActiveSplitsView()[0]!.alpha).toBeCloseTo(0.96, 9);

      fxOff.triggerVolatileDetonation(260, 380, 16, off, 12);
      fxFull.triggerVolatileDetonation(260, 380, 16, full, 12);
      expect(fxOff.getActiveVolatileDetonationsView()[0]!.ringColor).toBe(VOLATILE_DETONATE_NON_FLASH_RING_COLOR);
      expect(fxOff.getActiveVolatileDetonationsView()[0]!.heatRingColor).toBe(VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR);
      expect(fxOff.getActiveVolatileDetonationsView()[0]!.alpha).toBeCloseTo(0.72, 9);
      expect(fxOff.getActiveVolatileDetonationsView()[0]!.heatAlpha).toBeCloseTo(0.63, 9);
      expect(fxFull.getActiveVolatileDetonationsView()[0]!.ringColor).toBe(VOLATILE_DETONATE_FLASH_RING_COLOR);
      expect(fxFull.getActiveVolatileDetonationsView()[0]!.heatRingColor).toBe(VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR);
      expect(fxFull.getActiveVolatileDetonationsView()[0]!.alpha).toBeCloseTo(0.96, 9);
      expect(fxFull.getActiveVolatileDetonationsView()[0]!.heatAlpha).toBeCloseTo(0.94, 9);

      fxOff.triggerEnrageIgnition(270, 360, 18, off);
      fxFull.triggerEnrageIgnition(270, 360, 18, full);
      expect(fxOff.getActiveEnrageIgnitionsView()[0]!.ringColor).toBe(ENRAGE_IGNITION_NON_FLASH_RING_COLOR);
      expect(fxOff.getActiveEnrageIgnitionsView()[0]!.sparkColor).toBe(ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR);
      expect(fxOff.getActiveEnrageIgnitionsView()[0]!.alpha).toBeCloseTo(0.87, 9);
      expect(fxFull.getActiveEnrageIgnitionsView()[0]!.ringColor).toBe(ENRAGE_IGNITION_FLASH_RING_COLOR);
      expect(fxFull.getActiveEnrageIgnitionsView()[0]!.sparkColor).toBe(ENRAGE_IGNITION_FLASH_SPARK_COLOR);
      expect(fxFull.getActiveEnrageIgnitionsView()[0]!.alpha).toBeCloseTo(0.96, 9);
    }

    // 1C. Mid-life decay continuity (progress = 0.5): no binary 1.15 -> 1.10 exponent jump at 0% -> 1%
    {
      const off = FLASH_TIERS[0]!.a11y;
      const one = FLASH_TIERS[1]!.a11y;
      const fxSplit0 = new HordeSpecialFxController();
      const fxSplit1 = new HordeSpecialFxController();
      fxSplit0.triggerSplitterRupture(260, 340, 16, off, 3);
      fxSplit1.triggerSplitterRupture(260, 340, 16, one, 3);
      fxSplit0.update(SPLIT_POD_LIFE_MS * 0.5, off);
      fxSplit1.update(SPLIT_POD_LIFE_MS * 0.5, one);
      expect(Math.abs(fxSplit1.getActiveSplitsView()[0]!.alpha - fxSplit0.getActiveSplitsView()[0]!.alpha)).toBeLessThan(0.005);

      const fxVol0 = new HordeSpecialFxController();
      const fxVol1 = new HordeSpecialFxController();
      fxVol0.triggerVolatileDetonation(260, 380, 16, off, 12);
      fxVol1.triggerVolatileDetonation(260, 380, 16, one, 12);
      fxVol0.update(VOLATILE_DETONATE_LIFE_MS * 0.5, off);
      fxVol1.update(VOLATILE_DETONATE_LIFE_MS * 0.5, one);
      expect(Math.abs(fxVol1.getActiveVolatileDetonationsView()[0]!.alpha - fxVol0.getActiveVolatileDetonationsView()[0]!.alpha)).toBeLessThan(0.005);

      const fxEnr0 = new HordeSpecialFxController();
      const fxEnr1 = new HordeSpecialFxController();
      fxEnr0.triggerEnrageIgnition(270, 360, 18, off);
      fxEnr1.triggerEnrageIgnition(270, 360, 18, one);
      fxEnr0.update(ENRAGE_IGNITION_LIFE_MS * 0.5, off);
      fxEnr1.update(ENRAGE_IGNITION_LIFE_MS * 0.5, one);
      expect(Math.abs(fxEnr1.getActiveEnrageIgnitionsView()[0]!.alpha - fxEnr0.getActiveEnrageIgnitionsView()[0]!.alpha)).toBeLessThan(0.005);
    }

    // 1D. 8-bit luminance monotonicity on onset across Bulwark 0/1/2x aura peak (incl. 90% -> 99% -> 100% & #4e5460)
    {
      const auraPeakMs = (1000 / BULWARK_AURA_PULSE_HZ) * 0.25;
      const auraTones = FLASH_TIERS.map((t) =>
        fillBulwarkAuraVisualTone(
          createBulwarkAuraToneScratch(),
          t.a11y.flashEnabled,
          t.a11y.flashIntensity,
          auraPeakMs,
        ),
      );
      for (let c = 0; c < channelCount; c += 1) {
        const chName = tierSamples[0]![c]!.label;
        for (const baseHex of [0x181c23, 0x1e2027, 0x25282f, 0x2f343e, 0x333845, 0x464b56, 0x4e5460] as const) {
          for (const layers of [0, 1, 2] as const) {
            let prev8 = -1;
            for (let ti = 0; ti < FLASH_TIERS.length; ti += 1) {
              let bg8 = unpackHex(baseHex);
              const aura = auraTones[ti]!;
              for (let k = 0; k < layers; k += 1) {
                bg8 = blend8Bit(unpackHex(aura.fillColor), aura.fillAlpha, bg8);
              }
              const st = tierSamples[ti]![c]!;
              const l8 = rgbLum(blend8Bit(unpackHex(st.color), st.alpha, bg8));
              if (prev8 >= 0) {
                expect(
                  l8,
                  `${chName} 8-bit monotonic at ${FLASH_TIERS[ti]!.label} over #${baseHex.toString(16)}+${layers}xBulwark`,
                ).toBeGreaterThanOrEqual(prev8 - 1e-12);
              }
              prev8 = l8;
            }
          }
        }
      }
    }

    // 1E. Throttled (!bright) bursts keep strict caps regardless of flashIntensity
    {
      const fx = new HordeSpecialFxController();
      const on50 = makeA11y(0.5);
      fx.triggerSpitterAttack(200, 180, 270, 820, on50, 'heat');
      fx.update(50, on50);
      fx.triggerSpitterAttack(240, 180, 270, 820, on50, 'heat');
      const dim = fx.getActiveSpitsView().find((b) => b.sourceX === 240)!;
      expect(dim.bright).toBe(false);
      expect(dim.boltColor).toBe(HEAT_SPIT_NON_FLASH_BOLT_COLOR);
      expect(dim.trailAlpha).toBeLessThanOrEqual(HORDE_THROTTLED_PEAK_ALPHA + 1e-9);
      fx.update(IMPACT_START_MS, on50);
      expect(dim.impactAlpha).toBeCloseTo(0.12, 9);
    }
  });

  it('2. [R75-F5A · P1] eliminates 0%->1% halo dark-backing jump on overpen_trail & hit_spark (|ΔL| <= 0.02 over #FFFDF7 & #bc8025), preserves exact 0.88*fade core backing & 100% endpoint, and skips fade<=0 particles', () => {
    const compositeEffectiveAlpha = (alphas: readonly number[]): number => {
      let trans = 1;
      for (const a of alphas) {
        trans *= 1 - Math.max(0, Math.min(1, a));
      }
      return 1 - trans;
    };

    const renderSingleParticle = (
      particle: ParticleItem,
      flashIntensity: number,
    ): readonly RecordedCanvasOp[] => {
      const pipe = new FeedbackPipeline({
        seed: 7501,
        accessibility: makeA11y(flashIntensity),
      });
      vi.spyOn(pipe.particles, 'getActiveView').mockReturnValue([particle]);
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(spy.getSaveDepth()).toBe(0);
      return spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.points.length === 2 &&
          ((Math.hypot(op.points[0]![0] - particle.x, op.points[0]![1] - particle.y) < 0.5 &&
            Math.hypot(op.points[1]![0] - particle.x2, op.points[1]![1] - particle.y2) < 0.5) ||
            Math.hypot(op.points[1]![0] - particle.x, op.points[1]![1] - particle.y) < 0.5),
      );
    };

    const darkRgb = unpackHex(DARK_BACKING_HEX);
    const brightBgs: readonly (readonly [string, RgbTuple])[] = [
      ['#FFFDF7', unpackHex(BRIGHT_FLASH_HEX)],
      ['#bc8025', unpackHex(HAZARD_STRIPE_HEX)],
    ];

    for (const spec of [
      {
        label: 'overpen_trail',
        make: (alpha: number) =>
          makeParticle(7501, 'overpen_trail', {
            x: 640,
            y: 420,
            x2: 640,
            y2: 300,
            size: 3,
            alpha,
          }),
        coreWidthAt: (fi: number) => Math.max(1.2, 3 * (1.1 - 0.25 * fi)),
        haloWidth: 3 * 2.6,
      },
      {
        label: 'hit_spark',
        make: (alpha: number) =>
          makeParticle(7502, 'hit_spark', {
            x: 640,
            y: 340,
            angle: -Math.PI / 2,
            length: 18,
            size: 2.5,
            alpha,
          }),
        coreWidthAt: () => 2.5,
        haloWidth: 2.5 + 1.1,
      },
    ] as const) {
      for (const fade of [1.0, 0.5] as const) {
        const ops0 = renderSingleParticle(spec.make(fade), 0);
        const ops1 = renderSingleParticle(spec.make(fade), 0.01);
        const ops50 = renderSingleParticle(spec.make(fade), 0.5);
        const ops99 = renderSingleParticle(spec.make(fade), 0.99);
        const ops100 = renderSingleParticle(spec.make(fade), 1.0);

        const bkAtWidth = (ops: readonly RecordedCanvasOp[], minWidth: number): number =>
          compositeEffectiveAlpha(
            ops
              .filter(
                (op) =>
                  op.color.toUpperCase() === DARK_BACKING_CSS &&
                  op.lineWidth >= minWidth - 1e-4,
              )
              .map((op) => op.alpha),
          );

        // Outer halo rim region (strictly outside coreW + 2.0, inside haloW + 2.0)
        const haloOuterCheckW = spec.haloWidth + 2.0;
        const haloRimAlpha0 = bkAtWidth(ops0, haloOuterCheckW);
        const haloRimAlpha1 = bkAtWidth(ops1, haloOuterCheckW);
        const haloRimAlpha50 = bkAtWidth(ops50, haloOuterCheckW);
        const haloRimAlpha100 = bkAtWidth(ops100, haloOuterCheckW);

        expect(haloRimAlpha0, `${spec.label} fade=${fade} @0% outer halo rim alpha`).toBeCloseTo(0, 6);
        expect(haloRimAlpha1, `${spec.label} fade=${fade} @1% outer halo rim alpha`).toBeCloseTo(
          0.88 * fade * 0.01,
          5,
        );
        expect(haloRimAlpha50, `${spec.label} fade=${fade} @50% outer halo rim alpha`).toBeCloseTo(
          0.88 * fade * 0.5,
          5,
        );
        expect(haloRimAlpha100, `${spec.label} fade=${fade} @100% outer halo rim alpha`).toBeCloseTo(
          0.88 * fade,
          5,
        );

        for (const [bgLabel, bgRgb] of brightBgs) {
          const l0 = rgbLum(blendFloat(darkRgb, haloRimAlpha0, bgRgb));
          const l1 = rgbLum(blendFloat(darkRgb, haloRimAlpha1, bgRgb));
          const dL = Math.abs(l1 - l0);
          expect(
            dL,
            `${spec.label} fade=${fade} outer halo rim 0%->1% |ΔL|=${dL.toFixed(4)} over ${bgLabel} must be <= 0.02`,
          ).toBeLessThanOrEqual(0.02);

          if (fade === 1.0) {
            const bk100Rgb = blendFloat(darkRgb, haloRimAlpha100, bgRgb);
            expect(
              contrastRatio(rgbLum(bk100Rgb), rgbLum(bgRgb)),
              `${spec.label} @100% halo backing CR over ${bgLabel} >= 3.05`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          }
        }

        // Core backing effective composited alpha remains continuously 0.88 * fade across 0%, 1%, 50%, 99%, 100%
        for (const [fi, ops] of [
          [0, ops0],
          [0.01, ops1],
          [0.5, ops50],
          [0.99, ops99],
          [1.0, ops100],
        ] as const) {
          const coreBkEff = bkAtWidth(ops, spec.coreWidthAt(fi) + 2.0);
          expect(
            coreBkEff,
            `${spec.label} fade=${fade} @${fi * 100}% effective core dark backing alpha`,
          ).toBeCloseTo(0.88 * fade, 5);
        }

        // 100% endpoint preserves single dark backing stroke (matches original 0.88 * fade @ haloW + 2.0)
        const bks100 = ops100.filter((op) => op.color.toUpperCase() === DARK_BACKING_CSS);
        expect(bks100).toHaveLength(1);
        expect(bks100[0]!.alpha).toBeCloseTo(0.88 * fade, 5);
        expect(bks100[0]!.lineWidth).toBeCloseTo(spec.haloWidth + 2.0, 5);
      }
    }

    // fade <= 0 particles emit zero strokes/fills and zero extra save()/restore() calls
    {
      const pipeEmpty = new FeedbackPipeline({ seed: 7503, accessibility: makeA11y(1) });
      vi.spyOn(pipeEmpty.particles, 'getActiveView').mockReturnValue([]);
      const spyEmpty = createCanvasSpy();
      new CanvasRenderer().render(spyEmpty.ctx, makeSnapshot(0), pipeEmpty, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const pipeZero = new FeedbackPipeline({ seed: 7503, accessibility: makeA11y(1) });
      vi.spyOn(pipeZero.particles, 'getActiveView').mockReturnValue([
        makeParticle(8001, 'overpen_trail', { alpha: 0 }),
        makeParticle(8002, 'ash_ring', { alpha: 0 }),
        makeParticle(8003, 'shell_shard', { alpha: 0 }),
        makeParticle(8004, 'hit_spark', { alpha: -0.2 }),
      ]);
      const spyZero = createCanvasSpy();
      new CanvasRenderer().render(spyZero.ctx, makeSnapshot(0), pipeZero, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(spyZero.ops.length).toBe(spyEmpty.ops.length);
      expect(spyZero.getSaveCount()).toBe(spyEmpty.getSaveCount());
    }
  });

  it('3. [R75-F5B · P1] renders strict Pass-1 dark backings before Pass-2 foregrounds in drawBackParticles, drawFrontParticles (incl. >256 overflow with single resolve*Bright call & 8-stroke throttled cap), and drawCanvasCritImpactSlash (3 #0E1116 strokes)', () => {
    // 3A. drawBackParticles: overlapping bright overpen_trail + ash_ring
    {
      const pipe = new FeedbackPipeline({ seed: 7510, accessibility: makeA11y(0.5) });
      vi.spyOn(pipe.particles, 'getActiveView').mockReturnValue([
        makeParticle(9001, 'overpen_trail', { x: 640, y: 400, x2: 640, y2: 300, size: 3, alpha: 1 }),
        makeParticle(9002, 'ash_ring', { x: 640, y: 350, size: 18, alpha: 1 }),
        makeParticle(9003, 'overpen_trail', { x: 620, y: 350, x2: 660, y2: 350, size: 3, alpha: 1 }),
      ]);
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      const backOps = spy.ops.filter(
        (op) =>
          (op.op === 'stroke' &&
            op.points.length === 2 &&
            ((Math.hypot(op.points[0]![0] - 640, op.points[0]![1] - 400) < 0.5 &&
              Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 300) < 0.5) ||
              (Math.hypot(op.points[0]![0] - 620, op.points[0]![1] - 350) < 0.5 &&
                Math.hypot(op.points[1]![0] - 660, op.points[1]![1] - 350) < 0.5))) ||
          (op.arcs.length >= 1 && Math.hypot(op.arcs[0]!.x - 640, op.arcs[0]!.y - 350) < 0.5),
      );
      const backings = backOps.filter((op) => op.color.toUpperCase() === DARK_BACKING_CSS);
      const foregrounds = backOps.filter((op) => op.color.toUpperCase() !== DARK_BACKING_CSS);
      expect(backings.length).toBeGreaterThanOrEqual(3);
      expect(foregrounds.length).toBeGreaterThanOrEqual(4);
      const maxBackOrder = Math.max(...backings.map((o) => o.order));
      const minFgOrder = Math.min(...foregrounds.map((o) => o.order));
      expect(
        maxBackOrder,
        `drawBackParticles: last dark backing (${maxBackOrder}) MUST precede first foreground (${minFgOrder})`,
      ).toBeLessThan(minFgOrder);
    }

    // 3B. drawFrontParticles: overlapping bright muzzle_flash + hit_spark + shell_shard
    {
      const pipe = new FeedbackPipeline({ seed: 7511, accessibility: makeA11y(1.0) });
      vi.spyOn(pipe.particles, 'getActiveView').mockReturnValue([
        makeParticle(9101, 'muzzle_flash', { x: 640, y: 340, size: 10, length: 24, alpha: 1 }),
        makeParticle(9102, 'hit_spark', { x: 640, y: 340, angle: -0.4, size: 2.5, length: 18, alpha: 1 }),
        makeParticle(9103, 'shell_shard', { x: 640, y: 340, angle: 0.7, size: 5, alpha: 1 }),
        makeParticle(9104, 'hit_spark', { x: 640, y: 340, angle: -2.2, size: 2.5, length: 18, alpha: 1 }),
      ]);
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      const frontOps = spy.ops.filter(
        (op) =>
          (Math.hypot(op.tx - 640, op.ty - 340) < 0.5 && (op.points.length === 3 || op.points.length === 4)) ||
          (op.op === 'stroke' &&
            op.points.length === 2 &&
            Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 340) < 0.5),
      );
      const backings = frontOps.filter((op) => op.color.toUpperCase() === DARK_BACKING_CSS);
      const foregrounds = frontOps.filter((op) => op.color.toUpperCase() !== DARK_BACKING_CSS);
      expect(backings.length).toBe(4);
      expect(foregrounds.length).toBeGreaterThanOrEqual(8);
      const maxBackOrder = Math.max(...backings.map((o) => o.order));
      const minFgOrder = Math.min(...foregrounds.map((o) => o.order));
      expect(
        maxBackOrder,
        `drawFrontParticles: last dark backing (${maxBackOrder}) MUST precede first foreground (${minFgOrder})`,
      ).toBeLessThan(minFgOrder);
    }

    // 3C. Throttled hit_spark 8-stroke cap preserved in 2-pass drawFrontParticles
    {
      const renderer = new CanvasRenderer();
      const pipe = new FeedbackPipeline({ seed: 7512, accessibility: makeA11y(1.0) });
      let current: ParticleItem[] = [makeParticle(9200, 'hit_spark', { x: 400, y: 200, alpha: 1 })];
      vi.spyOn(pipe.particles, 'getActiveView').mockImplementation(() => current);
      renderer.render(createCanvasSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const throttledMany: ParticleItem[] = [];
      for (let i = 0; i < 14; i += 1) {
        throttledMany.push(
          makeParticle(9210 + i, 'hit_spark', {
            x: 640,
            y: 340,
            angle: i * 0.4,
            size: 2,
            length: 14,
            alpha: 0.9,
          }),
        );
      }
      current = throttledMany;
      const spy = createCanvasSpy();
      renderer.render(spy.ctx, makeSnapshot(50), pipe, {
        dtMs: 50,
        showAimReticle: false,
        showMinimalHud: false,
      });
      const sparkStrokes = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.points.length === 2 &&
          Math.hypot(op.points[1]![0] - 640, op.points[1]![1] - 340) < 0.5,
      );
      expect(sparkStrokes.filter((o) => o.color.toUpperCase() === DARK_BACKING_CSS)).toHaveLength(0);
      expect(sparkStrokes).toHaveLength(8);
    }

    // 3D. Overflow (>256 visible particles): single resolve*Bright call per particle + strict 2-pass ordering
    {
      const renderer = new CanvasRenderer();
      const resolveParticleSpy = vi.spyOn(renderer, 'resolveParticleBright');
      const resolveMuzzleSpy = vi.spyOn(renderer, 'resolveMuzzleFlashBright');
      const pipe = new FeedbackPipeline({ seed: 7513, accessibility: makeA11y(1.0) });
      const overflowParticles: ParticleItem[] = [];
      for (let i = 0; i < 264; i += 1) {
        if (i === 260) {
          overflowParticles.push(
            makeParticle(9500 + i, 'muzzle_flash', { x: 640, y: 340, size: 8, length: 20, alpha: 1 }),
          );
        } else if (i % 2 === 0) {
          overflowParticles.push(
            makeParticle(9500 + i, 'overpen_trail', {
              x: 600,
              y: 300,
              x2: 600,
              y2: 260,
              size: 2,
              alpha: 1,
            }),
          );
        } else {
          overflowParticles.push(
            makeParticle(9500 + i, 'hit_spark', {
              x: 680,
              y: 320,
              angle: -Math.PI / 2,
              size: 2,
              length: 12,
              alpha: 1,
            }),
          );
        }
      }
      vi.spyOn(pipe.particles, 'getActiveView').mockReturnValue(overflowParticles);
      const spy = createCanvasSpy();
      renderer.render(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      expect(resolveParticleSpy).toHaveBeenCalledTimes(263);
      expect(resolveMuzzleSpy).toHaveBeenCalledTimes(1);

      const trailOps = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          op.points.length === 2 &&
          Math.hypot(op.points[0]![0] - 600, op.points[0]![1] - 300) < 0.5 &&
          Math.hypot(op.points[1]![0] - 600, op.points[1]![1] - 260) < 0.5,
      );
      const trailBks = trailOps.filter((o) => o.color.toUpperCase() === DARK_BACKING_CSS);
      const trailFgs = trailOps.filter((o) => o.color.toUpperCase() !== DARK_BACKING_CSS);
      expect(trailBks.length).toBeGreaterThanOrEqual(131);
      expect(Math.max(...trailBks.map((o) => o.order))).toBeLessThan(
        Math.min(...trailFgs.map((o) => o.order)),
      );
    }

    // 3E. drawCanvasCritImpactSlash (gDist > 6): all 3 #0E1116 dark backings strictly before ALL foreground strokes
    {
      const pipe = new FeedbackPipeline({ seed: 7514, accessibility: makeA11y(1.0) });
      vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue([
        makePendingSlash(9901, 0.9),
      ]);
      const spy = createCanvasSpy();
      new CanvasRenderer().render(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      const critAccentCss = PALETTE.damageNumber.critAccent.toUpperCase();
      const critGoldCss = PALETTE.damageNumber.critGold.toUpperCase();
      const critCoreCss = PALETTE.damageNumber.crit.toUpperCase();
      const slashBackings = spy.ops.filter(
        (op) => op.op === 'stroke' && op.color.toUpperCase() === CRIT_STROKE_CSS,
      );
      const slashFgs = spy.ops.filter(
        (op) =>
          op.op === 'stroke' &&
          (op.color.toUpperCase() === critAccentCss ||
            op.color.toUpperCase() === critGoldCss ||
            op.color.toUpperCase() === critCoreCss) &&
          op.points.some((pt) => Math.hypot(pt[0] - 600, pt[1] - 340) < 25),
      );
      expect(slashBackings).toHaveLength(3);
      expect(slashFgs).toHaveLength(4);
      const maxSlashBkOrder = Math.max(...slashBackings.map((o) => o.order));
      const minSlashFgOrder = Math.min(...slashFgs.map((o) => o.order));
      expect(
        maxSlashBkOrder,
        `drawCanvasCritImpactSlash: all 3 #0E1116 backings (${slashBackings.map((o) => o.order).join(',')}) must precede first foreground (${minSlashFgOrder})`,
      ).toBeLessThan(minSlashFgOrder);

      // Short-distance slash (gDist <= 6, no lead-in): exactly 2 #0E1116 backings strictly before foreground
      const shortPipe = new FeedbackPipeline({ seed: 7515, accessibility: makeA11y(1.0) });
      const shortSlash: PendingImpactSlash = {
        id: 9902,
        originX: 600,
        originY: 340,
        targetX: 602,
        targetY: 342,
        alpha: 0.9,
      };
      vi.spyOn(shortPipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue([shortSlash]);
      const shortSpy = createCanvasSpy();
      new CanvasRenderer().render(shortSpy.ctx, makeSnapshot(0), shortPipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      const shortBks = shortSpy.ops.filter(
        (op) => op.op === 'stroke' && op.color.toUpperCase() === CRIT_STROKE_CSS,
      );
      expect(shortBks).toHaveLength(2);

      // Throttled (!isBright) slash: second slash in same frame after bright #9903 emits 0 #0E1116 backings
      const throttledPipe = new FeedbackPipeline({ seed: 7516, accessibility: makeA11y(1.0) });
      vi.spyOn(throttledPipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue([
        makePendingSlash(9903, 0.9),
        makePendingSlash(9904, 0.9),
      ]);
      const throttledSpy = createCanvasSpy();
      const throttledRenderer = new CanvasRenderer();
      throttledRenderer.render(throttledSpy.ctx, makeSnapshot(0), throttledPipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      // Only bright #9903 emits 3 dark backings; throttled #9904 emits 0 dark backings (total 3, not 6)
      const throttledBks = throttledSpy.ops.filter(
        (op) => op.op === 'stroke' && op.color.toUpperCase() === CRIT_STROKE_CSS,
      );
      expect(throttledBks).toHaveLength(3);
      expect(throttledRenderer.resolveCritSlashBright(9903)).toBe(true);
      expect(throttledRenderer.resolveCritSlashBright(9904)).toBe(false);
    }
  });

  it('4. [R75-F7 · P2] emits >= 1.2px absolute 0x0d1015 dark backing triangle strictly before delayed_mortar rear stabilizer fin (0xd9cbb5) across small/apex shells & oblique headings', () => {
    const cases: readonly {
      readonly label: string;
      readonly radius: number;
      readonly fuseProgress: number;
      readonly vx: number;
      readonly vy: number;
      readonly flashVisible: boolean;
      readonly flashIntensity: number;
    }[] = [
      { label: 'min-shell-off', radius: 4, fuseProgress: 0, vx: 0, vy: -500, flashVisible: false, flashIntensity: 0 },
      { label: 'apex-shell-on', radius: 7, fuseProgress: 0.5, vx: 0, vy: -600, flashVisible: true, flashIntensity: 1 },
      { label: 'oblique-shell-off', radius: 5, fuseProgress: 0.25, vx: 300, vy: -400, flashVisible: false, flashIntensity: 0 },
    ];

    for (const c of cases) {
      const g = new MortarGraphicsSpy();
      drawDeliveryProjectile(
        g,
        {
          x: 270,
          y: 420,
          vx: c.vx,
          vy: c.vy,
          radius: c.radius,
          delivery: 'delayed_mortar',
          targetX: 270,
          targetY: 220,
          blastRadius: 68,
          fuseProgress: c.fuseProgress,
        },
        c.flashVisible,
        c.flashIntensity,
        250,
      );
      expect(g.strokePathCalls).toBe(0);

      const finIdx = g.triangles.findIndex(
        (t) => t.color === CHASSIS_TRIM_HEX && t.alpha === 1,
      );
      expect(finIdx, `${c.label}: stabilizer fin 0xd9cbb5 triangle must exist`).toBeGreaterThan(0);
      const fin = g.triangles[finIdx]!;
      const finBacking = g.triangles[finIdx - 1]!;
      expect(finBacking.color, `${c.label}: triangle right before fin must be 0x0d1015`).toBe(
        DARK_BACKING_HEX,
      );
      expect(finBacking.alpha, `${c.label}: fin backing alpha must be 1`).toBe(1);
      expect(finBacking.order).toBeLessThan(fin.order);

      // Every vertex of the 0xd9cbb5 fin triangle must sit strictly inside the 0x0d1015 backing triangle by >= 1.19px (exact 1.2px perpendicular offset)
      for (const [vLabel, vx, vy] of [
        ['v0', fin.x0, fin.y0],
        ['v1', fin.x1, fin.y1],
        ['v2', fin.x2, fin.y2],
      ] as const) {
        const clearance = minInwardEdgeDistance(finBacking, vx, vy);
        expect(
          clearance,
          `${c.label} fin ${vLabel} inward clearance=${clearance.toFixed(4)}px must be >= 1.19px`,
        ).toBeGreaterThanOrEqual(1.19);
      }
    }

    // Verify exact WCAG contrast ratios for fin vs backing & backing vs bright hazards
    const finL = rgbLum(unpackHex(CHASSIS_TRIM_HEX));
    const bkL = rgbLum(unpackHex(DARK_BACKING_HEX));
    const hazardL = rgbLum(unpackHex(HAZARD_STRIPE_HEX));
    const whiteL = rgbLum(unpackHex(BRIGHT_FLASH_HEX));
    expect(contrastRatio(finL, bkL)).toBeGreaterThanOrEqual(11.9);
    expect(contrastRatio(bkL, hazardL)).toBeGreaterThanOrEqual(5.6);
    expect(contrastRatio(bkL, whiteL)).toBeGreaterThanOrEqual(18.7);
    expect(parseCssHex(DARK_BACKING_CSS)).toBe(DARK_BACKING_HEX);

    // Clip bounds compliance: fin & its backing stay strictly inside clipBounds
    const gClip = new MortarGraphicsSpy();
    const clip = { minX: 258, maxX: 282, minY: 410, maxY: 432 };
    drawDeliveryProjectile(
      gClip,
      {
        x: 270,
        y: 420,
        vx: 0,
        vy: -500,
        radius: 8,
        delivery: 'delayed_mortar',
        targetX: 270,
        targetY: 220,
        blastRadius: 68,
        fuseProgress: 0.5,
      },
      false,
      0,
      250,
      clip,
    );
    for (const tri of gClip.triangles) {
      for (const x of [tri.x0, tri.x1, tri.x2]) {
        expect(x).toBeGreaterThanOrEqual(clip.minX - 1e-6);
        expect(x).toBeLessThanOrEqual(clip.maxX + 1e-6);
      }
      for (const y of [tri.y0, tri.y1, tri.y2]) {
        expect(y).toBeGreaterThanOrEqual(clip.minY - 1e-6);
        expect(y).toBeLessThanOrEqual(clip.maxY + 1e-6);
      }
    }
  });
});
