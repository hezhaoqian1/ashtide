import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CANVAS_BRIGHT_COOLDOWN_MS,
  CanvasRenderer,
} from '../src/render/canvasRenderer.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type {
  RenderBossAbilityEvent,
  RenderWorldSnapshot,
} from '../src/render/contracts.ts';
import type { PendingImpactSlash } from '../src/render/damageNumbers.ts';
import { FeedbackPipeline } from '../src/render/feedbackPipeline.ts';
import {
  ACID_SPIT_TRAVEL_MS,
  HORDE_BRIGHT_COOLDOWN_MS,
  HORDE_THROTTLED_PEAK_ALPHA,
  HordeSpecialFxController,
} from '../src/render/hordeSpecialFx.ts';
import type { ParticleItem, ParticleKind } from '../src/render/particleBudget.ts';
import {
  drawBurnZone,
  resolveBurnZoneVisualTone,
  type BurnZoneSnapshot,
  type GraphicsLike,
} from '../src/render/turretVisuals.ts';

const FLASH_ON_100: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: true,
  flashIntensity: 1.0,
};

const FLASH_OFF: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: false,
  flashIntensity: 0,
};

const IMPACT_START_MS = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms
const HEAT_SPIT_EXPECTED_THROTTLED_PEAK = 0.12;
const HAZARD_STRIPE_HEX = 0xbc8025;
const BURN_CHAR_OUTER_HEX = 0x141316;
const BURN_CHAR_OUTER_ALPHA = 0.56;
const BURN_ZONE_FLECK_COUNT = 6;
const BURN_ZONE_EXPECTED_TRI_COUNT = 200;
const GOLDEN_RATIO_CONJUGATE = 0.6180339887498949;
const MIN_WCAG_CR = 3.05;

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

interface RecordedTriangle {
  readonly color: number;
  readonly alpha: number;
  readonly cx: number;
  readonly cy: number;
}

class BurnZoneGraphicsSpy implements GraphicsLike {
  readonly triangles: RecordedTriangle[] = [];
  private fillColor = 0;
  private fillAlpha = 1;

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
      color: this.fillColor,
      alpha: this.fillAlpha,
      cx: (x0 + x1 + x2) / 3,
      cy: (y0 + y1 + y2) / 3,
    });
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
    return this;
  }
}

interface StrokeRecord {
  readonly strokeStyle: string;
  readonly globalAlpha: number;
  readonly lineWidth: number;
}

interface CtxStateSnapshot {
  strokeStyle: string;
  fillStyle: string;
  globalAlpha: number;
  lineWidth: number;
}

function createCanvas2DSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly strokes: StrokeRecord[];
} {
  const strokes: StrokeRecord[] = [];
  const stack: CtxStateSnapshot[] = [];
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

  const noop = (): void => {};
  const gradientStub = { addColorStop: noop };

  const methods: Record<string, (...args: readonly unknown[]) => unknown> = {
    save: () => {
      stack.push({
        strokeStyle: String(state.strokeStyle),
        fillStyle: String(state.fillStyle),
        globalAlpha: Number(state.globalAlpha),
        lineWidth: Number(state.lineWidth),
      });
    },
    restore: () => {
      const prev = stack.pop();
      if (prev !== undefined) {
        state.strokeStyle = prev.strokeStyle;
        state.fillStyle = prev.fillStyle;
        state.globalAlpha = prev.globalAlpha;
        state.lineWidth = prev.lineWidth;
      }
    },
    stroke: () => {
      strokes.push({
        strokeStyle: String(state.strokeStyle),
        globalAlpha: Number(state.globalAlpha),
        lineWidth: Number(state.lineWidth),
      });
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

  return { ctx, strokes };
}

function makeSnapshot(elapsedMs: number): RenderWorldSnapshot {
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

function makeParticle(id: number, kind: ParticleKind, alpha: number): ParticleItem {
  return {
    id,
    kind,
    priority: 1,
    x: 600,
    y: 340,
    x2: 600,
    y2: 300,
    vx: 0,
    vy: -20,
    angle: -Math.PI / 2,
    spin: 0,
    size: 6,
    endSize: 12,
    length: 18,
    color: '#fef08a',
    strokeColor: '#f59e0b',
    alpha,
    ageMs: 10,
    lifetimeMs: 180,
  };
}

function makePendingSlash(id: number, alpha: number): PendingImpactSlash {
  return {
    id,
    originX: 600,
    originY: 340,
    targetX: 632,
    targetY: 312,
    alpha,
  };
}

interface RendererDecisionInternals {
  slashDecisionCount: number;
  particleDecisionCount: number;
  muzzleFlashDecisionCount: number;
}

describe('R74 Render Misc Fixes: [R74-F3 Part 1], [R74-F5], [R74-F6], [R74-F7]', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. [R74-F3 Part 1] caps !bright heat spit impactAlpha at HEAT_SPIT_THROTTLED_IMPACT_PEAK (0.12), matching bright && !impactBright while keeping acid at 0.14', () => {
    for (const a11y of [FLASH_ON_100, FLASH_OFF] as const) {
      // Compare !bright heat bolt at exact impact peak (impactEnvelope = 1)
      const fxDim = new HordeSpecialFxController();
      fxDim.triggerSpitterAttack(200, 180, 270, 820, a11y, 'heat');
      fxDim.update(50, a11y);
      fxDim.triggerSpitterAttack(260, 180, 270, 820, a11y, 'heat');
      const dimHeat = fxDim.getActiveSpitsView().find((b) => b.sourceX === 260)!;
      expect(dimHeat.bright).toBe(false);

      // Advance dimHeat to exact impact onset (elapsedMs = 171ms -> impactEnvelope = 1)
      fxDim.update(IMPACT_START_MS, a11y);
      expect(dimHeat.bright).toBe(false);
      expect(dimHeat.impactBright).toBe(false);
      expect(dimHeat.impactAlpha).toBeCloseTo(HEAT_SPIT_EXPECTED_THROTTLED_PEAK, 9);

      // Obtain reference window-throttled (bright && !impactBright) heat bolt at exact impact onset (t = 682ms)
      const fxWin = new HordeSpecialFxController();
      fxWin.triggerSpitterAttack(200, 180, 270, 820, a11y, 'heat');
      fxWin.update(IMPACT_START_MS, a11y); // onset #2 at 171ms
      fxWin.update(HORDE_BRIGHT_COOLDOWN_MS, a11y); // t = 511ms
      fxWin.triggerSpitterAttack(280, 180, 270, 820, a11y, 'heat'); // onset #3 at 511ms
      const winHeat = fxWin.getActiveSpitsView()[0]!;
      fxWin.update(IMPACT_START_MS, a11y); // t = 682ms: 3 onsets in 1000ms -> bright=true, impactBright=false
      expect(winHeat.bright).toBe(true);
      expect(winHeat.impactBright).toBe(false);

      expect(dimHeat.impactAlpha).toBeLessThanOrEqual(winHeat.impactAlpha + 1e-9);
      expect(dimHeat.impactAlpha).toBeCloseTo(winHeat.impactAlpha, 9);

      // syncAccessibility must preserve the 0.12 heat cap on !bright bolts
      fxDim.syncAccessibility(a11y === FLASH_ON_100 ? FLASH_OFF : FLASH_ON_100);
      expect(dimHeat.impactAlpha).toBeCloseTo(HEAT_SPIT_EXPECTED_THROTTLED_PEAK, 9);

      // Scene heat-boosted |ΔL| over base road surfaces remains strictly < 0.09
      const boltRgb = unpackHex(dimHeat.boltColor);
      const boostedAlpha = boostHeatBoltAlpha(dimHeat.impactAlpha);
      for (const bgHex of [0x181c23, 0x25282f, 0x4e5460] as const) {
        const bgRgb = unpackHex(bgHex);
        const dL = Math.abs(rgbLum(blendFloat(boltRgb, boostedAlpha, bgRgb)) - rgbLum(bgRgb));
        expect(dL).toBeLessThan(0.09);
      }

      // Mid-fade parity check (elapsedMs = 171 + 30ms)
      fxDim.syncAccessibility(a11y);
      fxDim.update(30, a11y);
      fxWin.update(30, a11y);
      expect(dimHeat.impactAlpha).toBeGreaterThan(0);
      expect(dimHeat.impactAlpha).toBeCloseTo(winHeat.impactAlpha, 9);

      // Acid !bright impact stays at HORDE_THROTTLED_PEAK_ALPHA (0.14)
      const fxAcid = new HordeSpecialFxController();
      fxAcid.triggerSpitterAttack(200, 180, 270, 820, a11y, 'acid');
      fxAcid.update(50, a11y);
      fxAcid.triggerSpitterAttack(260, 180, 270, 820, a11y, 'acid');
      const dimAcid = fxAcid.getActiveSpitsView().find((b) => b.sourceX === 260)!;
      fxAcid.update(IMPACT_START_MS, a11y);
      expect(dimAcid.bright).toBe(false);
      expect(dimAcid.impactBright).toBe(false);
      expect(dimAcid.impactAlpha).toBeCloseTo(HORDE_THROTTLED_PEAK_ALPHA, 9);
    }
  });

  it('2. [R74-F5] keeps drawBurnZone Step 6 rising ember flecks WCAG >= 3.05:1 (float & 8-bit) over #bc8025 + BURN_CHAR_OUTER@0.56 at env=0/0.5/1 with zero extra triangles and monotonic flash tiers', () => {
    const zone: BurnZoneSnapshot = {
      x: 270,
      y: 360,
      radius: 72,
      remainingTicks: 120,
      maxTicks: 156,
    };
    const seedBase = zone.x * 0.013 + zone.y * 0.007;
    // Fleck i=4 has radialDist = r * (0.18 + ((4 * 7) % 10) * 0.068) = 0.724r (outer scorch ring (0.72r, 1.0r])
    const outerFleckIdx = 4;
    const rate = 0.45 + (outerFleckIdx % 3) * 0.14;
    const baseOffset = seedBase + (outerFleckIdx + 0.5) * GOLDEN_RATIO_CONJUGATE;
    const timeMsForCycle = (targetCycle: number): number => {
      const frac = baseOffset - Math.floor(baseOffset);
      const delta = (targetCycle - frac + 1) % 1;
      return ((delta + 1) / rate) * 1000;
    };

    const hazardRgb = unpackHex(HAZARD_STRIPE_HEX);
    const charOuterRgb = unpackHex(BURN_CHAR_OUTER_HEX);
    const outerBgFloat = blendFloat(charOuterRgb, BURN_CHAR_OUTER_ALPHA, hazardRgb);
    const outerBg8 = blend8Bit(charOuterRgb, BURN_CHAR_OUTER_ALPHA, hazardRgb);
    const outerBgLumFloat = rgbLum(outerBgFloat);
    const outerBgLum8 = rgbLum(outerBg8);

    const tEnv0 = timeMsForCycle(0);
    const tEnvHalf = timeMsForCycle(1 / 6); // sin(pi / 6) = 0.5
    const tEnv1 = timeMsForCycle(0.5); // sin(pi / 2) = 1.0

    const toneOff = resolveBurnZoneVisualTone(zone.remainingTicks, zone.maxTicks, false, 0, tEnv0);
    expect(toneOff.fleckAlpha).toBeCloseTo(0.78, 9);

    for (const [label, tMs, expectedEnv] of [
      ['env=0', tEnv0, 0],
      ['env=0.5', tEnvHalf, 0.5],
      ['env=1', tEnv1, 1],
    ] as const) {
      const spy = new BurnZoneGraphicsSpy();
      drawBurnZone(spy, zone, false, 0, tMs);
      expect(spy.triangles.length, `${label}: zero extra triangles`).toBe(
        BURN_ZONE_EXPECTED_TRI_COUNT,
      );

      const flecks = spy.triangles.slice(-BURN_ZONE_FLECK_COUNT);
      expect(flecks.length).toBe(BURN_ZONE_FLECK_COUNT);
      const outerFleck = flecks[outerFleckIdx]!;
      expect(outerFleck.color).toBe(toneOff.fleckColor);

      const expectedAlpha = toneOff.fleckAlpha * (0.92 + 0.08 * expectedEnv);
      expect(outerFleck.alpha, `${label}: Step 6 fleckAlpha`).toBeCloseTo(expectedAlpha, 4);

      for (let i = 0; i < flecks.length; i += 1) {
        const f = flecks[i]!;
        expect(f.alpha, `${label} fleck[${i}] min alpha`).toBeGreaterThanOrEqual(
          0.78 * 0.92 - 1e-6,
        );
        const fgRgb = unpackHex(f.color);
        const crFloat = contrastRatio(
          rgbLum(blendFloat(fgRgb, f.alpha, outerBgFloat)),
          outerBgLumFloat,
        );
        const cr8 = contrastRatio(rgbLum(blend8Bit(fgRgb, f.alpha, outerBg8)), outerBgLum8);
        expect(crFloat, `${label} fleck[${i}] float CR >= 3.05`).toBeGreaterThanOrEqual(
          MIN_WCAG_CR,
        );
        expect(cr8, `${label} fleck[${i}] 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
      }

      if (expectedEnv === 0) {
        const fgRgb = unpackHex(outerFleck.color);
        const crFloat = contrastRatio(
          rgbLum(blendFloat(fgRgb, outerFleck.alpha, outerBgFloat)),
          outerBgLumFloat,
        );
        expect(crFloat).toBeGreaterThanOrEqual(3.13);
      }
      if (expectedEnv === 1) {
        expect(outerFleck.alpha).toBeCloseTo(0.78, 4);
      }

      // 4-tier flash luminance monotonicity: OFF <= 25% <= 50% <= 100%
      const tiers: readonly (readonly [boolean, number])[] = [
        [false, 0],
        [true, 0.25],
        [true, 0.5],
        [true, 1.0],
      ];
      const tierAlphas: number[] = [];
      const tierLums: number[] = [];
      for (const [flashVisible, flashIntensity] of tiers) {
        const gTier = new BurnZoneGraphicsSpy();
        drawBurnZone(gTier, zone, flashVisible, flashIntensity, tMs);
        expect(gTier.triangles.length).toBe(BURN_ZONE_EXPECTED_TRI_COUNT);
        const fl = gTier.triangles.slice(-BURN_ZONE_FLECK_COUNT)[outerFleckIdx]!;
        tierAlphas.push(fl.alpha);
        tierLums.push(rgbLum(blendFloat(unpackHex(fl.color), fl.alpha, outerBgFloat)));
      }
      for (let t = 1; t < tiers.length; t += 1) {
        expect(tierAlphas[t]!).toBeGreaterThanOrEqual(tierAlphas[t - 1]! - 1e-6);
        expect(tierLums[t]!).toBeGreaterThanOrEqual(tierLums[t - 1]! - 1e-6);
      }
      if (expectedEnv === 1) {
        expect(tierAlphas[3]!).toBeCloseTo(0.96, 4);
      }
    }
  });

  it('3a. [R74-F6] skips resolveCritSlashBright when pending slash alpha <= 0.01 without wasting cooldown or starving visible slashes, while preserving seenGen for existing IDs', () => {
    // Invisible alpha boundary checks: 0, -0, 0.01, -0.5 must NOT arm cooldown or notify hitFlash
    for (const invisAlpha of [0, -0, 0.01, -0.5] as const) {
      const pipe = new FeedbackPipeline({ seed: 7401 });
      const renderer = new CanvasRenderer();
      const internals = renderer as unknown as RendererDecisionInternals;
      vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue([
        makePendingSlash(100, invisAlpha),
      ]);

      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      expect(
        renderer.globalBrightCooldownMs,
        `slash alpha=${invisAlpha} must not arm global cooldown`,
      ).toBe(0);
      expect(
        renderer.critSlashBrightCooldownMs,
        `slash alpha=${invisAlpha} must not arm crit slash cooldown`,
      ).toBe(0);
      expect(
        pipe.hitFlash.globalBrightCooldownRemainingMs,
        `slash alpha=${invisAlpha} must not notify hitFlash external burst`,
      ).toBe(0);
      expect(internals.slashDecisionCount).toBe(0);
    }

    // Same-frame starvation check: invisible slash #100 BEFORE visible slash #101 -> #101 MUST stay bright!
    {
      const pipe = new FeedbackPipeline({ seed: 7402 });
      const renderer = new CanvasRenderer();
      const internals = renderer as unknown as RendererDecisionInternals;
      vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue([
        makePendingSlash(100, 0.005),
        makePendingSlash(101, 0.9),
      ]);

      const spy = createCanvas2DSpy();
      renderer.render(spy.ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });

      expect(renderer.critSlashBrightCooldownMs).toBe(CANVAS_BRIGHT_COOLDOWN_MS);
      expect(renderer.globalBrightCooldownMs).toBe(CANVAS_BRIGHT_COOLDOWN_MS);
      expect(internals.slashDecisionCount).toBe(1);
      expect(renderer.resolveCritSlashBright(101)).toBe(true);
      // Confirm bright #0E1116 (PALETTE.damageNumber.stroke) dark backing strokes were emitted for slash #101
      // (distinct from drawAimSightline's unconditional #0D1015 stroke; 1 lead-in + 2 X-slash arms = 3 strokes)
      const critDarkBackingStrokes = spy.strokes.filter(
        (s) =>
          s.strokeStyle.toUpperCase() === '#0E1116' &&
          s.globalAlpha > 0.7 &&
          s.lineWidth >= 3.8,
      );
      expect(critDarkBackingStrokes.length).toBe(3);

      // Control frame: with empty pendingSlashes, zero #0E1116 strokes are emitted (proves non-tautology)
      const emptySpy = createCanvas2DSpy();
      vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue([]);
      renderer.render(emptySpy.ctx, makeSnapshot(16), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        emptySpy.strokes.filter((s) => s.strokeStyle.toUpperCase() === '#0E1116').length,
      ).toBe(0);
    }

    // seenGen preservation for both existing bright (id=103) and existing throttled (id=104) slashes dipping <= 0.01
    {
      const pipe = new FeedbackPipeline({ seed: 7403 });
      const renderer = new CanvasRenderer();
      let currentSlashes: PendingImpactSlash[] = [
        makePendingSlash(103, 0.9),
        makePendingSlash(104, 0.9),
      ];
      vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockImplementation(
        () => currentSlashes,
      );

      // Frame 1 (t=0): #103 is bright, #104 is throttled
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.resolveCritSlashBright(103)).toBe(true);
      expect(renderer.resolveCritSlashBright(104)).toBe(false);

      // Frame 2 (t=16): both temporarily dip to alpha=0.005 while still alive in pendingSlashes
      currentSlashes = [makePendingSlash(103, 0.005), makePendingSlash(104, 0.005)];
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(16), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });

      // Frame 3 (t=32, still in cooldown): #103 returns visible -> MUST stay bright (not pruned on Frame 2!)
      currentSlashes = [makePendingSlash(103, 0.8), makePendingSlash(104, 0.005)];
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(32), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.resolveCritSlashBright(103)).toBe(true);

      // Frame 4 (t=400, cooldown expired): #104 returns visible -> MUST stay throttled (not flipped to bright!)
      currentSlashes = [makePendingSlash(104, 0.8)];
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(400), pipe, {
        dtMs: 368,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.resolveCritSlashBright(104)).toBe(false);

      // Frame 5 (t=416): removed from pendingSlashes -> cleanly pruned!
      currentSlashes = [];
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(416), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect((renderer as unknown as RendererDecisionInternals).slashDecisionCount).toBe(0);
    }

    // Overflow fallback check (pendingSlashes.length > 128 scratch capacity) with all invisible slashes
    {
      const pipe = new FeedbackPipeline({ seed: 7404 });
      const renderer = new CanvasRenderer();
      const manyInvisible: PendingImpactSlash[] = [];
      for (let i = 0; i < 132; i += 1) {
        manyInvisible.push(makePendingSlash(500 + i, 0.005));
      }
      vi.spyOn(pipe.damageNumbers, 'getPendingCritSlashesView').mockReturnValue(manyInvisible);
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(0);
      expect(renderer.critSlashBrightCooldownMs).toBe(0);
    }
  });

  it('3b. [R74-F6] skips resolveParticleBright & resolveMuzzleFlashBright for invisible alpha (<=0, NaN, -Infinity, underflow) without wasting cooldown, while preserving seenGen', () => {
    const particleKinds: readonly ParticleKind[] = [
      'overpen_trail',
      'ash_ring',
      'hit_spark',
      'shell_shard',
    ];
    const invisibleAlphas: readonly number[] = [
      0,
      -0,
      -0.25,
      Number.NaN,
      Number.NEGATIVE_INFINITY,
    ];

    for (const kind of particleKinds) {
      for (const invisAlpha of invisibleAlphas) {
        const pipe = new FeedbackPipeline({ seed: 7410 });
        const renderer = new CanvasRenderer();
        const internals = renderer as unknown as RendererDecisionInternals;
        let currentParticles: ParticleItem[] = [makeParticle(200, kind, invisAlpha)];
        vi.spyOn(pipe.particles, 'getActiveView').mockImplementation(() => currentParticles);

        // Frame 1 (t=0): invisible particle must NOT consume cooldown
        renderer.render(createCanvas2DSpy().ctx, makeSnapshot(0), pipe, {
          showAimReticle: false,
          showMinimalHud: false,
        });
        expect(
          renderer.globalBrightCooldownMs,
          `${kind} alpha=${String(invisAlpha)} must not arm global cooldown`,
        ).toBe(0);
        expect(
          renderer.particleBrightCooldownMs,
          `${kind} alpha=${String(invisAlpha)} must not arm particle cooldown`,
        ).toBe(0);
        expect(pipe.hitFlash.globalBrightCooldownRemainingMs).toBe(0);
        expect(internals.particleDecisionCount).toBe(0);

        // Frame 2 (t=16): subsequent visible particle MUST be allowed bright!
        currentParticles = [makeParticle(201, kind, 0.9)];
        renderer.render(createCanvas2DSpy().ctx, makeSnapshot(16), pipe, {
          dtMs: 16,
          showAimReticle: false,
          showMinimalHud: false,
        });
        expect(renderer.resolveParticleBright(201)).toBe(true);
        expect(renderer.particleBrightCooldownMs).toBe(CANVAS_BRIGHT_COOLDOWN_MS);
      }
    }

    // muzzle_flash: invisible alphas + floating-point underflow must NOT consume cooldown or starve same-frame visible muzzle_flash
    for (const [invisAlpha, flashIntensity] of [
      [0, 1],
      [-0, 1],
      [-0.2, 1],
      [Number.NaN, 1],
      [Number.NEGATIVE_INFINITY, 1],
      [Number.MIN_VALUE, 0.25],
    ] as const) {
      const pipe = new FeedbackPipeline({
        seed: 7420,
        accessibility: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity },
      });
      const renderer = new CanvasRenderer();
      const internals = renderer as unknown as RendererDecisionInternals;
      vi.spyOn(pipe.particles, 'getActiveView').mockReturnValue([
        makeParticle(300, 'muzzle_flash', invisAlpha),
      ]);

      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(
        renderer.muzzleFlashBrightCooldownMs,
        `muzzle_flash alpha=${String(invisAlpha)} flash=${flashIntensity} must not arm cooldown`,
      ).toBe(0);
      expect(renderer.globalBrightCooldownMs).toBe(0);
      expect(internals.muzzleFlashDecisionCount).toBe(0);
    }

    // Same-frame muzzle_flash starvation check: invisible #300 BEFORE visible #301 -> #301 gets bright!
    {
      const pipe = new FeedbackPipeline({ seed: 7421, accessibility: FLASH_ON_100 });
      const renderer = new CanvasRenderer();
      vi.spyOn(pipe.particles, 'getActiveView').mockReturnValue([
        makeParticle(300, 'muzzle_flash', 0),
        makeParticle(301, 'muzzle_flash', 0.95),
      ]);
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.resolveMuzzleFlashBright(301)).toBe(true);
      expect((renderer as unknown as RendererDecisionInternals).muzzleFlashDecisionCount).toBe(1);
    }

    // seenGen preservation for particle & muzzle_flash dipping to alpha=0 across frames
    {
      const pipe = new FeedbackPipeline({ seed: 7422, accessibility: FLASH_ON_100 });
      const renderer = new CanvasRenderer();
      let currentParticles: ParticleItem[] = [
        makeParticle(401, 'hit_spark', 0.9),
        makeParticle(411, 'muzzle_flash', 0.9),
        makeParticle(412, 'muzzle_flash', 0.9),
      ];
      vi.spyOn(pipe.particles, 'getActiveView').mockImplementation(() => currentParticles);

      // Frame 1 (t=0): #401 bright, #411 bright, #412 throttled
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.resolveParticleBright(401)).toBe(true);
      expect(renderer.resolveMuzzleFlashBright(411)).toBe(true);
      expect(renderer.resolveMuzzleFlashBright(412)).toBe(false);

      // Frame 2 (t=16): introduce throttled particle #402
      currentParticles = [
        makeParticle(401, 'hit_spark', 0.9),
        makeParticle(402, 'hit_spark', 0.9),
        makeParticle(411, 'muzzle_flash', 0.9),
        makeParticle(412, 'muzzle_flash', 0.9),
      ];
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(16), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.resolveParticleBright(402)).toBe(false);

      // Frame 3 (t=32): all four briefly dip to alpha=0 while still active
      currentParticles = [
        makeParticle(401, 'hit_spark', 0),
        makeParticle(402, 'hit_spark', 0),
        makeParticle(411, 'muzzle_flash', 0),
        makeParticle(412, 'muzzle_flash', 0),
      ];
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(32), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });

      // Frame 4 (t=48, still in cooldown): bright #401 & #411 remain bright!
      currentParticles = [
        makeParticle(401, 'hit_spark', 0.8),
        makeParticle(402, 'hit_spark', 0),
        makeParticle(411, 'muzzle_flash', 0.8),
        makeParticle(412, 'muzzle_flash', 0),
      ];
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(48), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.resolveParticleBright(401)).toBe(true);
      expect(renderer.resolveMuzzleFlashBright(411)).toBe(true);

      // Frame 5 (t=420, cooldown expired): throttled #402 & #412 remain throttled!
      currentParticles = [
        makeParticle(402, 'hit_spark', 0.8),
        makeParticle(412, 'muzzle_flash', 0.8),
      ];
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(420), pipe, {
        dtMs: 372,
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.resolveParticleBright(402)).toBe(false);
      expect(renderer.resolveMuzzleFlashBright(412)).toBe(false);

      // Frame 6 (t=436): removed -> pruned cleanly!
      currentParticles = [];
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(436), pipe, {
        dtMs: 16,
        showAimReticle: false,
        showMinimalHud: false,
      });
      const internals = renderer as unknown as RendererDecisionInternals;
      expect(internals.particleDecisionCount).toBe(0);
      expect(internals.muzzleFlashDecisionCount).toBe(0);
    }

    // Positive Infinity alpha clamps to 1 (drawn visibly) so it still enters strobe gating cleanly
    {
      const pipe = new FeedbackPipeline({ seed: 7423, accessibility: FLASH_ON_100 });
      const renderer = new CanvasRenderer();
      vi.spyOn(pipe.particles, 'getActiveView').mockReturnValue([
        makeParticle(450, 'hit_spark', Number.POSITIVE_INFINITY),
      ]);
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.particleBrightCooldownMs).toBe(CANVAS_BRIGHT_COOLDOWN_MS);
    }

    // Overflow fallback check (particles.length > 256 scratch capacity) with all invisible particles
    {
      const pipe = new FeedbackPipeline({ seed: 7424, accessibility: FLASH_ON_100 });
      const renderer = new CanvasRenderer();
      const manyInvisible: ParticleItem[] = [];
      for (let i = 0; i < 262; i += 1) {
        const kind =
          i % 5 === 0
            ? 'muzzle_flash'
            : particleKinds[(i - 1) % particleKinds.length]!;
        manyInvisible.push(makeParticle(600 + i, kind, 0));
      }
      vi.spyOn(pipe.particles, 'getActiveView').mockReturnValue(manyInvisible);
      renderer.render(createCanvas2DSpy().ctx, makeSnapshot(0), pipe, {
        showAimReticle: false,
        showMinimalHud: false,
      });
      expect(renderer.globalBrightCooldownMs).toBe(0);
      expect(renderer.particleBrightCooldownMs).toBe(0);
      expect(renderer.muzzleFlashBrightCooldownMs).toBe(0);
    }
  });

  it('4. [R74-F7] skips 0.32 downward trauma on counterplay heat_flare vents without positive value and fails closed on > 0 and +Infinity', () => {
    const makeHeatFlareEvent = (
      value: number | undefined,
      counterplayBreak?: boolean,
      phase: 'trigger' | 'telegraph' = 'trigger',
    ): RenderBossAbilityEvent =>
      ({
        type: 'boss_ability',
        targetId: 'boss-1',
        kind: 'tidebringer-ironspine',
        abilityKind: 'heat_flare',
        phase,
        x: 270,
        y: 260,
        value,
        ...(counterplayBreak !== undefined ? { counterplayBreak } : {}),
      }) as RenderBossAbilityEvent;

    // Counterplay heat_flare vent with no positive heat penalty -> ZERO trauma and ZERO hitFlash
    for (const ventValue of [
      0,
      -0,
      undefined,
      -12,
      Number.NaN,
      Number.NEGATIVE_INFINITY,
    ] as const) {
      const pipe = new FeedbackPipeline({ seed: 7430 });
      pipe.ingest([makeHeatFlareEvent(ventValue, true, 'trigger')]);
      expect(
        pipe.screenShake.trauma,
        `heat_flare trigger counterplayBreak=true value=${String(ventValue)} must skip 0.32 trauma`,
      ).toBe(0);
      expect(pipe.hitFlash.ownBrightCooldownRemainingMs).toBe(0);
    }

    // Fail-closed: counterplayBreak=true with positive value (including +Infinity!) retains 0.32 downward trauma
    for (const penaltyValue of [0.001, 18, Number.POSITIVE_INFINITY] as const) {
      const pipe = new FeedbackPipeline({ seed: 7431 });
      pipe.ingest([makeHeatFlareEvent(penaltyValue, true, 'trigger')]);
      expect(
        pipe.screenShake.trauma,
        `heat_flare trigger counterplayBreak=true value=${String(penaltyValue)} must fail closed to 0.32 trauma`,
      ).toBeCloseTo(0.32, 6);
    }

    // Non-counterplay heat_flare trigger (counterplayBreak=false or undefined) retains 0.32 trauma even at value=0
    for (const cb of [false, undefined] as const) {
      for (const val of [0, 18] as const) {
        const pipe = new FeedbackPipeline({ seed: 7432 });
        pipe.ingest([makeHeatFlareEvent(val, cb, 'trigger')]);
        expect(
          pipe.screenShake.trauma,
          `heat_flare trigger counterplayBreak=${String(cb)} value=${val} must retain 0.32 trauma`,
        ).toBeCloseTo(0.32, 6);
      }
    }

    // Telegraph phase remains 0 trauma
    {
      const pipe = new FeedbackPipeline({ seed: 7433 });
      pipe.ingest([makeHeatFlareEvent(18, false, 'telegraph')]);
      expect(pipe.screenShake.trauma).toBe(0);
    }

    // Regression guard: shield_tether counterplay semantics stay unchanged
    {
      const pipeBreak = new FeedbackPipeline({ seed: 7434 });
      pipeBreak.ingest([
        {
          type: 'boss_ability',
          targetId: 'boss-1',
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: 0,
          counterplayBreak: true,
        },
      ]);
      expect(pipeBreak.screenShake.trauma).toBeCloseTo(0.32, 6);

      const pipeNonBreak = new FeedbackPipeline({ seed: 7435 });
      pipeNonBreak.ingest([
        {
          type: 'boss_ability',
          targetId: 'boss-1',
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 260,
          value: 0,
          counterplayBreak: false,
        },
      ]);
      expect(pipeNonBreak.screenShake.trauma).toBe(0);
    }
  });
});
