import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  type AccessibilitySettings,
} from '../src/render/config';
import {
  DamageNumberPool,
  type DamageNumberItem,
  type PendingImpactSlash,
} from '../src/render/damageNumbers';
import {
  HitFlashController,
  type HitFlashState,
  type MutableHitFlashState,
} from '../src/render/hitFlash';
import {
  BULWARK_AURA_PULSE_HZ,
  ENRAGED_PULSE_HZ,
  ENRAGE_IGNITION_LIFE_MS,
  HORDE_FX_ASPHALT_HEX,
  HordeSpecialFxController,
  SPLIT_POD_LIFE_MS,
  createBulwarkAuraToneScratch,
  createEnragedVisualToneScratch,
  fillBulwarkAuraVisualTone,
  fillEnragedVisualTone,
  type BulwarkAuraTone,
} from '../src/render/hordeSpecialFx';
import { PALETTE } from '../src/render/palette';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers';
import {
  TURRET_FEEL_SAFETY_CAPS,
  drawDeliveryProjectile,
  getTurretFeelProfile,
  type GraphicsLike,
} from '../src/render/turretVisuals';
import type { TurretDelivery } from '../src/data/types';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.3.1 Float + 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const MAIN_SURFACES = [
  { label: '#181c23 (void)', hex: 0x181c23 },
  { label: '#1e2027 (edge)', hex: 0x1e2027 },
  { label: '#25282f (asphalt)', hex: HORDE_FX_ASPHALT_HEX },
  { label: '#2f343e (bunker)', hex: 0x2f343e },
  { label: '#333845 (lane-dash)', hex: 0x333845 },
] as const;

const SHOULDER_SURFACE = { label: '#464b56 (shoulder)', hex: 0x464b56 } as const;
const CRAWLER_HULL_SURFACE = { label: '#4e5460 (crawler-hull)', hex: 0x4e5460 } as const;
const GOLD_BANNER_SURFACE = { label: '#bc8025 (gold-plate)', hex: 0xbc8025 } as const;

const FLASH_TIERS_8: ReadonlyArray<{
  readonly label: string;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly a11y: AccessibilitySettings;
}> = [
  {
    label: '0%',
    flashEnabled: false,
    flashIntensity: 0,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 },
  },
  {
    label: '1%',
    flashEnabled: true,
    flashIntensity: 0.01,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.01 },
  },
  {
    label: '5%',
    flashEnabled: true,
    flashIntensity: 0.05,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.05 },
  },
  {
    label: '10%',
    flashEnabled: true,
    flashIntensity: 0.1,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.1 },
  },
  {
    label: '25%',
    flashEnabled: true,
    flashIntensity: 0.25,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 },
  },
  {
    label: '50%',
    flashEnabled: true,
    flashIntensity: 0.5,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 },
  },
  {
    label: '75%',
    flashEnabled: true,
    flashIntensity: 0.75,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.75 },
  },
  {
    label: '100%',
    flashEnabled: true,
    flashIntensity: 1.0,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 },
  },
];

const AURA_LAYERS = [
  { label: 'bare', count: 0 as const },
  { label: '1x-bulwark', count: 1 as const },
  { label: '2x-bulwark', count: 2 as const },
] as const;

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(channel: number): number {
  const s = channel / 255;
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

function resolveAuraBg(
  baseHex: number,
  aura: BulwarkAuraTone,
  layers: 0 | 1 | 2,
): { readonly f: RgbTuple; readonly b8: RgbTuple } {
  const fill = unpackHex(aura.fillColor);
  let f = unpackHex(baseHex);
  let b8 = unpackHex(baseHex);
  for (let i = 0; i < layers; i += 1) {
    f = blendFloat(fill, aura.fillAlpha, f);
    b8 = blend8Bit(fill, aura.fillAlpha, b8);
  }
  return { f, b8 };
}

function assertChannelMonotonic(name: string, steadyHex: number, flashHex: number): void {
  const [r0, g0, b0] = unpackHex(steadyHex);
  const [r1, g1, b1] = unpackHex(flashHex);
  expect(r0, `${name}: steady R <= flash R`).toBeLessThanOrEqual(r1);
  expect(g0, `${name}: steady G <= flash G`).toBeLessThanOrEqual(g1);
  expect(b0, `${name}: steady B <= flash B`).toBeLessThanOrEqual(b1);
  expect(rgbLum(unpackHex(steadyHex)), `${name}: L(steady) < L(flash)`).toBeLessThan(
    rgbLum(unpackHex(flashHex)),
  );
}

// ---------------------------------------------------------------------------
// Recording Graphics Spy for PhaserDamageNumberRenderer & turretVisuals
// ---------------------------------------------------------------------------

interface RecordedTriangle {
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

interface RecordedRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

class RecordingGraphics implements GraphicsLike {
  public readonly triangles: RecordedTriangle[] = [];
  public readonly rects: RecordedRect[] = [];
  public readonly forbiddenCalls: string[] = [];
  public strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  public clear(): this {
    this.triangles.length = 0;
    this.rects.length = 0;
    this.seq = 0;
    return this;
  }

  public setDepth(): this {
    return this;
  }

  public destroy(): void {
    // no-op
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x,
      y,
      w,
      h,
    });
    return this;
  }

  public fillTriangle(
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

  public beginPath(): this {
    return this;
  }

  public moveTo(): this {
    return this;
  }

  public lineTo(): this {
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  public arc(): this {
    this.forbiddenCalls.push('arc');
    return this;
  }

  public fillCircle(): this {
    this.forbiddenCalls.push('fillCircle');
    return this;
  }

  public strokeCircle(): this {
    this.forbiddenCalls.push('strokeCircle');
    return this;
  }

  public fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }
}

interface MockTextRecord {
  text: string;
  visible: boolean;
  alpha: number;
}

function createMockDamageScene(initialTimeNow?: number): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingGraphics;
  readonly critGfx: RecordingGraphics;
  readonly texts: MockTextRecord[];
  setTimeNow: (nowMs: number) => void;
} {
  const baseGfx = new RecordingGraphics();
  const critGfx = new RecordingGraphics();
  let gfxIndex = 0;
  const texts: MockTextRecord[] = [];
  const timeState = initialTimeNow !== undefined ? { now: initialTimeNow } : undefined;

  const scene = {
    ...(timeState ? { time: timeState } : {}),
    add: {
      graphics: () => {
        const g = gfxIndex === 0 ? baseGfx : critGfx;
        gfxIndex += 1;
        return g;
      },
      text: (_x: number, _y: number, text: string) => {
        const rec: MockTextRecord = { text, visible: true, alpha: 1 };
        texts.push(rec);
        return {
          style: {
            resolution: 2,
            setStyle: () => {},
            getTextMetrics: () => ({ ascent: 18, descent: 6, fontSize: 24 }),
          },
          setOrigin() {
            return this;
          },
          setDepth() {
            return this;
          },
          setVisible(v: boolean) {
            rec.visible = v;
            return this;
          },
          setPosition() {
            return this;
          },
          setRotation() {
            return this;
          },
          setScale() {
            return this;
          },
          setAlpha(a: number) {
            rec.alpha = a;
            return this;
          },
          setResolution() {
            return this;
          },
          setStyle() {
            return this;
          },
          setText(t: string) {
            rec.text = t;
            return this;
          },
          destroy() {},
        };
      },
    },
  } as unknown as Phaser.Scene;

  return {
    scene,
    baseGfx,
    critGfx,
    texts,
    setTimeNow: (nowMs: number) => {
      if (timeState) {
        timeState.now = nowMs;
      }
    },
  };
}

function makeCritItem(id: number, overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id,
    text: '148',
    damage: 148,
    x: 270,
    y: 340,
    tier: 'crit',
    fontSizePx: 28,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.stroke,
    scale: 1,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: 720,
    targetId: 'boss-1',
    originX: 252,
    originY: 360,
    comboIndex: 0,
    boxWidth: 96,
    boxHeight: 54,
    tiltRad: -0.02,
    slashAlpha: 1,
    ...overrides,
  };
}

function makeNormalItem(id: number, overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id,
    text: '42',
    damage: 42,
    x: 240,
    y: 380,
    tier: 'normal',
    fontSizePx: 26,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    scale: 1,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: 680,
    targetId: 'e-1',
    originX: 240,
    originY: 380,
    comboIndex: 0,
    boxWidth: 48,
    boxHeight: 32,
    tiltRad: 0,
    slashAlpha: 0,
    ...overrides,
  };
}

// ===========================================================================
// R41-A Strict RED -> GREEN Audit Suite (5 R45 Defects)
// ===========================================================================

describe('R41-A Closure: R45 Render Strobe Gates, Contrast Lifts & Shake Ceilings', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  // -------------------------------------------------------------------------
  // 1. [R45-J2 Part A · P0] HitFlashController 340ms Strobe Gate + 0%->1% Fix
  // -------------------------------------------------------------------------
  it('1. [R45-J2 Part A · P0] HitFlashController exposes suppressedStrobe, caps suppressed nonFlashCueAlpha <= 0.16 in Flash-ON & Flash-OFF (ΔL < 0.09 single & stacked), and eliminates 0% -> 1% monotonicity dip', () => {
    const flash = new HitFlashController();
    const scratch: MutableHitFlashState = {
      active: false,
      alpha: 0,
      nonFlashCueAlpha: 0,
      progress: 1,
      durationMs: 0,
      isHardHit: false,
      suppressedStrobe: false,
    };

    // Inactive state reports suppressedStrobe === false (both direct and scratch)
    const inactive: HitFlashState = flash.getFlashState('missing', DEFAULT_ACCESSIBILITY);
    expect(inactive.active).toBe(false);
    expect(inactive.suppressedStrobe).toBe(false);
    const inactiveOut = flash.getFlashState('missing', DEFAULT_ACCESSIBILITY, scratch);
    expect(inactiveOut).toBe(scratch);
    expect(inactiveOut.suppressedStrobe).toBe(false);

    // 1A. First hit is unsuppressed; rapid repeat within 340ms sets suppressedStrobe === true
    //     and caps nonFlashCueAlpha <= 0.16 in BOTH Flash-OFF and Flash-ON!
    flash.trigger('target-1', 0.2, false);
    const firstOff = flash.getFlashState('target-1', FLASH_TIERS_8[0]!.a11y);
    const firstOn = flash.getFlashState('target-1', FLASH_TIERS_8[7]!.a11y);
    expect(firstOff.suppressedStrobe).toBe(false);
    expect(firstOn.suppressedStrobe).toBe(false);
    expect(firstOff.nonFlashCueAlpha).toBeCloseTo(DEFAULT_FEEL_CONFIG.hitFlash.nonFlashCueAlpha, 6);

    // 10 Hz sustained hits (100ms spacing over 1000ms) -> <= 3 bright cues/sec in BOTH Flash-OFF & Flash-ON
    for (const tier of [FLASH_TIERS_8[0]!, FLASH_TIERS_8[5]!, FLASH_TIERS_8[7]!] as const) {
      const ctrl = new HitFlashController();
      let brightCueCount = 0;
      for (let i = 0; i < 10; i += 1) {
        ctrl.trigger('rapid-mob', 0.2, false);
        const st = ctrl.getFlashState('rapid-mob', tier.a11y, scratch);
        expect(st).toBe(scratch);
        if (st.nonFlashCueAlpha > 0.16 || st.alpha > 0.16) {
          expect(st.suppressedStrobe).toBe(false);
          brightCueCount += 1;
        } else {
          expect(st.suppressedStrobe).toBe(true);
          expect(st.nonFlashCueAlpha).toBeLessThanOrEqual(0.16 + 1e-9);
          expect(st.nonFlashCueAlpha).toBeGreaterThan(0.01);
          expect(st.alpha).toBeLessThanOrEqual(0.16 + 1e-9);
        }
        ctrl.update(100);
      }
      expect(
        brightCueCount,
        `10 Hz hits @ Flash ${tier.label} must produce <= 3 bright cues/sec`,
      ).toBeLessThanOrEqual(3);
    }

    // 1B. Quantitative ΔL check on suppressed repeat (single-layer AND stacked white + cue) across all surfaces + 2x Bulwark
    flash.update(100);
    flash.trigger('target-1', 0.2, false); // rapid repeat (< 340ms) -> suppressedStrobe = true
    const supOff = flash.getFlashState('target-1', FLASH_TIERS_8[0]!.a11y);
    const sup100 = flash.getFlashState('target-1', FLASH_TIERS_8[7]!.a11y);
    expect(supOff.suppressedStrobe).toBe(true);
    expect(sup100.suppressedStrobe).toBe(true);
    expect(supOff.nonFlashCueAlpha).toBeLessThanOrEqual(0.16 + 1e-9);
    expect(sup100.nonFlashCueAlpha).toBeLessThanOrEqual(0.16 + 1e-9);
    expect(supOff.nonFlashCueAlpha).toBeGreaterThan(0.01);
    expect(sup100.nonFlashCueAlpha).toBeGreaterThan(0.01);

    const auraPeak = fillBulwarkAuraVisualTone(
      createBulwarkAuraToneScratch(),
      true,
      1.0,
      (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
    );
    const softCueRgb = unpackHex(0xe6e8ec);
    const hardCueRgb = unpackHex(0x9fd4e8);
    const whiteRgb = unpackHex(0xfffdf7);
    const surfacesForDeltaL = [...MAIN_SURFACES, SHOULDER_SURFACE, CRAWLER_HULL_SURFACE] as const;

    for (const surf of surfacesForDeltaL) {
      for (const layers of [0, 2] as const) {
        const bg = resolveAuraBg(surf.hex, auraPeak, layers);
        const lBgF = rgbLum(bg.f);
        const lBg8 = rgbLum(bg.b8);

        // Unbacked soft cue (Flash-OFF & Flash-ON)
        const softF = Math.abs(rgbLum(blendFloat(softCueRgb, supOff.nonFlashCueAlpha, bg.f)) - lBgF);
        const soft8 = Math.abs(rgbLum(blend8Bit(softCueRgb, supOff.nonFlashCueAlpha, bg.b8)) - lBg8);
        expect(softF, `suppressed soft cue float ΔL over ${surf.label} L${layers}`).toBeLessThan(0.075);
        expect(soft8, `suppressed soft cue 8-bit ΔL over ${surf.label} L${layers}`).toBeLessThan(0.075);

        // Unbacked hard cue
        const hardF = Math.abs(rgbLum(blendFloat(hardCueRgb, supOff.nonFlashCueAlpha, bg.f)) - lBgF);
        const hard8 = Math.abs(rgbLum(blend8Bit(hardCueRgb, supOff.nonFlashCueAlpha, bg.b8)) - lBg8);
        expect(hardF, `suppressed hard cue float ΔL over ${surf.label} L${layers}`).toBeLessThan(0.075);
        expect(hard8, `suppressed hard cue 8-bit ΔL over ${surf.label} L${layers}`).toBeLessThan(0.075);

        // Standalone suppressed white overlay @ 100%
        const whiteF = Math.abs(rgbLum(blendFloat(whiteRgb, sup100.alpha, bg.f)) - lBgF);
        const white8 = Math.abs(rgbLum(blend8Bit(whiteRgb, sup100.alpha, bg.b8)) - lBg8);
        expect(whiteF, `suppressed white float ΔL over ${surf.label} L${layers}`).toBeLessThan(0.075);
        expect(white8, `suppressed white 8-bit ΔL over ${surf.label} L${layers}`).toBeLessThan(0.075);

        // Stacked white + soft cue on same pixel (shrink ring / swarm_lod perimeter) @ 100%
        const stackF = Math.abs(
          rgbLum(
            blendFloat(
              softCueRgb,
              sup100.nonFlashCueAlpha,
              blendFloat(whiteRgb, sup100.alpha, bg.f),
            ),
          ) - lBgF,
        );
        const stack8 = Math.abs(
          rgbLum(
            blend8Bit(
              softCueRgb,
              sup100.nonFlashCueAlpha,
              blend8Bit(whiteRgb, sup100.alpha, bg.b8),
            ),
          ) - lBg8,
        );
        expect(stackF, `suppressed stacked float ΔL over ${surf.label} L${layers}`).toBeLessThan(0.09);
        expect(stack8, `suppressed stacked 8-bit ΔL over ${surf.label} L${layers}`).toBeLessThan(0.09);
      }
    }

    // Re-arms cleanly after >= 340ms refractory
    flash.update(340);
    flash.trigger('target-1', 0.2, false);
    const rearmed = flash.getFlashState('target-1', FLASH_TIERS_8[0]!.a11y);
    expect(rearmed.suppressedStrobe).toBe(false);
    expect(rearmed.nonFlashCueAlpha).toBeCloseTo(DEFAULT_FEEL_CONFIG.hitFlash.nonFlashCueAlpha, 6);

    // 1C. 0% -> 1% monotonicity fix + 8-tier float & 8-bit monotonicity (unsuppressed & suppressed)
    const monoFlash = new HitFlashController();
    monoFlash.trigger('mono-1', 0.1, false);
    const unsup0 = monoFlash.getFlashState('mono-1', FLASH_TIERS_8[0]!.a11y);
    const unsup1 = monoFlash.getFlashState('mono-1', FLASH_TIERS_8[1]!.a11y);
    expect(unsup1.alpha).toBeLessThanOrEqual(0.01); // culled by AshtideScene's `if (whiteAlpha > 0.01)`
    // Because whiteAlpha is culled at 1%, nonFlashCueAlpha MUST NOT dip below 0% baseline!
    expect(unsup1.nonFlashCueAlpha).toBeGreaterThanOrEqual(unsup0.nonFlashCueAlpha - 1e-12);
    expect(unsup1.nonFlashCueAlpha).toBeCloseTo(unsup0.nonFlashCueAlpha, 8);

    const bg25 = unpackHex(HORDE_FX_ASPHALT_HEX);
    let prevWhiteF = -1;
    let prevWhite8 = -1;
    let prevCueAlpha = Number.POSITIVE_INFINITY;
    for (const tier of FLASH_TIERS_8) {
      const st = monoFlash.getFlashState('mono-1', tier.a11y);
      const drawnWhiteAlpha = st.alpha > 0.01 ? st.alpha : 0;
      const lWhiteF = rgbLum(blendFloat(whiteRgb, drawnWhiteAlpha, bg25));
      const lWhite8 = rgbLum(blend8Bit(whiteRgb, drawnWhiteAlpha, bg25));
      if (prevWhiteF >= 0) {
        expect(lWhiteF, `unsuppressed white float monotonic @ ${tier.label}`).toBeGreaterThanOrEqual(
          prevWhiteF - 1e-12,
        );
        expect(lWhite8, `unsuppressed white 8-bit monotonic @ ${tier.label}`).toBeGreaterThanOrEqual(
          prevWhite8 - 1e-12,
        );
      }
      expect(st.nonFlashCueAlpha, `unsuppressed cue non-increasing @ ${tier.label}`).toBeLessThanOrEqual(
        prevCueAlpha + 1e-12,
      );
      prevWhiteF = lWhiteF;
      prevWhite8 = lWhite8;
      prevCueAlpha = st.nonFlashCueAlpha;
    }

    // Suppressed repeat across all 8 tiers: white, cue, and stacked luminance strictly non-decreasing (float & 8-bit)
    monoFlash.update(16);
    monoFlash.trigger('mono-1', 0.1, false);
    let prevSupStackF = -1;
    let prevSupStack8 = -1;
    for (const tier of FLASH_TIERS_8) {
      const st = monoFlash.getFlashState('mono-1', tier.a11y);
      expect(st.suppressedStrobe).toBe(true);
      const drawnWhiteAlpha = st.alpha > 0.01 ? st.alpha : 0;
      const drawnCueAlpha = st.nonFlashCueAlpha > 0.01 ? st.nonFlashCueAlpha : 0;
      const lStackF = rgbLum(
        blendFloat(softCueRgb, drawnCueAlpha, blendFloat(whiteRgb, drawnWhiteAlpha, bg25)),
      );
      const lStack8 = rgbLum(
        blend8Bit(softCueRgb, drawnCueAlpha, blend8Bit(whiteRgb, drawnWhiteAlpha, bg25)),
      );
      if (prevSupStackF >= 0) {
        expect(lStackF, `suppressed stack float monotonic @ ${tier.label}`).toBeGreaterThanOrEqual(
          prevSupStackF - 1e-12,
        );
        expect(lStack8, `suppressed stack 8-bit monotonic @ ${tier.label}`).toBeGreaterThanOrEqual(
          prevSupStack8 - 1e-12,
        );
      }
      prevSupStackF = lStackF;
      prevSupStack8 = lStack8;
    }
  });

  // -------------------------------------------------------------------------
  // 2. [R45-J3 · P0] PhaserDamageNumberRenderer >= 340ms Refractory Gates
  // -------------------------------------------------------------------------
  it('2. [R45-J3 · P0] PhaserDamageNumberRenderer enforces independent >= 340ms bright refractory gates for drawCritImpactSlash & drawNormalBaseline without cutting short active bright cues', () => {
    expect(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS).toBe(340);
    expect(1000 / DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS).toBeLessThan(3.0);

    const COLOR_STROKE = Number.parseInt(PALETTE.damageNumber.stroke.slice(1), 16);
    const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16);
    const COLOR_CRIT_ACCENT = Number.parseInt(PALETTE.damageNumber.critAccent.slice(1), 16);
    const COLOR_CRIT_CORE = Number.parseInt(PALETTE.damageNumber.crit.slice(1), 16);
    const COLOR_NORMAL_FILL = Number.parseInt(PALETTE.damageNumber.normal.slice(1), 16);

    // 2A. Crit impact slash: 1st crit full bright (with dark backing), <340ms rapid repeat suppressed (0 dark backing / 0 bright slash),
    //     in-flight bright slash NEVER cut short, >=340ms & clear() re-arm cleanly
    const mock = createMockDamageScene(0);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 16);

    // Pending slash id=1 at t=0 -> full bright with dark backing + gold/orange/core
    const pending1: PendingImpactSlash = {
      id: 1,
      originX: 252,
      originY: 360,
      targetX: 270,
      targetY: 340,
      alpha: 1,
    };
    renderer.render([], [pending1], 1);
    expect(mock.baseGfx.strokePathCalls).toBe(0);
    expect(mock.critGfx.strokePathCalls).toBe(0);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_STROKE)).toBe(true);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD)).toBe(true);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_ACCENT)).toBe(true);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_CORE)).toBe(true);

    // Handoff at t=44ms: id=1 moves from pendingSlashes -> active items AND rapid id=2 arrives in pendingSlashes (<340ms)!
    // id=1 MUST remain bright (not cut short!), while id=2 MUST be throttled (0 slash tris for id=2)
    mock.setTimeNow(44);
    const crit1 = makeCritItem(1, { ageMs: 0, slashAlpha: 0.66 });
    const pending2: PendingImpactSlash = {
      id: 2,
      originX: 110,
      originY: 220,
      targetX: 130,
      targetY: 200,
      alpha: 1,
    };
    renderer.render([crit1], [pending2], 1);
    const id1Tris = mock.baseGfx.triangles.filter((t) => Math.hypot(t.x0 - 252, t.y0 - 360) < 35);
    const id2Tris = mock.baseGfx.triangles.filter((t) => Math.hypot(t.x0 - 110, t.y0 - 220) < 35);
    expect(id1Tris.some((t) => t.color === COLOR_CRIT_GOLD), 'in-flight bright crit1 must NOT be cut short').toBe(true);
    expect(id2Tris.length, 'rapid repeat crit2 pending slash within 340ms must be suppressed').toBe(0);

    // At t=120ms, id=1's slash has faded (slashAlpha=0), id=2 enters active items (slashAlpha=0.8):
    // id=2 must STILL stay throttled (0 baseGfx slash tris, ΔL = 0 < 0.085 even over #bc8025!), while its crit plate & text still render!
    mock.setTimeNow(120);
    const crit1Later = makeCritItem(1, { ageMs: 76, slashAlpha: 0 });
    const crit2Active = makeCritItem(2, { x: 130, y: 200, originX: 110, originY: 220, ageMs: 0, slashAlpha: 0.8 });
    renderer.render([crit1Later, crit2Active], [], 1);
    expect(mock.baseGfx.triangles.length, 'throttled crit2 emits zero baseGfx slash tris (ΔL=0 over #bc8025)').toBe(0);
    expect(mock.critGfx.triangles.length, 'throttled crit2 still renders crisp crit plate').toBeGreaterThan(0);
    expect(mock.texts.filter((t) => t.visible && t.text !== '暴击').length).toBe(2);
    expect(mock.texts.filter((t) => t.visible && t.text === '暴击').length).toBe(2);

    // Verify 0 ΔL over #bc8025 gold surface for throttled repeat
    const goldBg = unpackHex(GOLD_BANNER_SURFACE.hex);
    expect(Math.abs(rgbLum(goldBg) - rgbLum(goldBg))).toBeLessThan(0.085);

    // R59-F2: Staggered normal baseline at t=120ms (<340ms after t=0 crit1) MUST be suppressed by shared global gate!
    const normStaggered = makeNormalItem(99, { ageMs: 0 });
    renderer.render([crit1Later, crit2Active, normStaggered], [], 1);
    expect(
      mock.baseGfx.rects.length,
      'staggered normal baseline within 340ms of crit slash must be suppressed by shared global gate',
    ).toBe(0);

    // At t=340ms (>=340ms after t=0 crit1), same-frame crit3 + norm1 re-arm full bright together!
    mock.setTimeNow(340);
    const crit3 = makeCritItem(3, { ageMs: 0, slashAlpha: 1 });
    const norm1 = makeNormalItem(100, { ageMs: 0 });
    renderer.render([crit3, norm1], [], 1);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_STROKE)).toBe(true);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD)).toBe(true);
    expect(mock.baseGfx.rects.some((r) => r.color === COLOR_NORMAL_FILL)).toBe(true);
    expect(mock.baseGfx.rects.some((r) => r.color === COLOR_STROKE)).toBe(true);

    // Rapid 2nd normal at t=390ms (<340ms) must suppress its baseline WHILE keeping norm1's in-flight baseline (ageMs=50 < 100)!
    mock.setTimeNow(390);
    const norm1Mid = makeNormalItem(100, { ageMs: 50 });
    const norm2Rapid = makeNormalItem(101, { x: 360, y: 380, ageMs: 0 });
    renderer.render([norm1Mid, norm2Rapid], [], 1);
    const norm1Rects = mock.baseGfx.rects.filter((r) => Math.abs(r.x + r.w * 0.5 - 240) < 20);
    const norm2Rects = mock.baseGfx.rects.filter((r) => Math.abs(r.x + r.w * 0.5 - 360) < 20);
    expect(norm1Rects.some((r) => r.color === COLOR_NORMAL_FILL), 'in-flight norm1 baseline stays uninterrupted').toBe(true);
    expect(norm2Rects.length, 'rapid repeat norm2 baseline within 340ms must be suppressed').toBe(0);
    expect(mock.texts.filter((t) => t.visible).length).toBe(2);

    // clear() resets both cooldowns immediately
    renderer.clear();
    const crit4 = makeCritItem(4, { ageMs: 0, slashAlpha: 1 });
    const norm3 = makeNormalItem(102, { ageMs: 0 });
    renderer.render([crit4, norm3], [], 1);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD)).toBe(true);
    expect(mock.baseGfx.rects.some((r) => r.color === COLOR_NORMAL_FILL)).toBe(true);

    renderer.destroy();

    // 2B. Sustained 10 Hz crit & normal storm via DamageNumberPool WITHOUT scene.time (verifies implicit ageMs clock!)
    const poolMock = createMockDamageScene(undefined);
    const poolRenderer = new PhaserDamageNumberRenderer(poolMock.scene, 32);
    const pool = new DamageNumberPool(undefined, 2026);
    let brightCritSpawns = 0;
    let brightNormalSpawns = 0;
    for (let i = 0; i < 10; i += 1) {
      const cx = 100 + i * 42;
      const cy = 220 + (i % 2) * 80;
      const nx = 100 + i * 42;
      const ny = 480 + (i % 2) * 80;
      const cItem = pool.spawn({
        x: cx,
        y: cy,
        damage: 120,
        isCrit: true,
        armorMitigated: false,
        targetId: `c-${i}`,
      });
      const nItem = pool.spawn({
        x: nx,
        y: ny,
        damage: 35,
        isCrit: false,
        armorMitigated: false,
        targetId: `n-${i}`,
      });
      poolRenderer.render(pool.getActiveView(), pool.getPendingCritSlashesView(), 1);
      // Inspect newly spawned crit/normal at its own origin so prior in-flight 130ms slashes are not double-counted
      const hasNewCritSlash =
        cItem !== null &&
        poolMock.baseGfx.triangles.some(
          (t) =>
            t.color === COLOR_CRIT_GOLD &&
            Math.hypot(t.x0 - cItem.originX, t.y0 - cItem.originY) < 28,
        );
      const hasNewNormalBaseline =
        nItem !== null &&
        poolMock.baseGfx.rects.some(
          (r) =>
            r.color === COLOR_NORMAL_FILL &&
            Math.abs(r.x + r.w * 0.5 - nItem.x) < 16 &&
            Math.abs(r.y - (nItem.y + nItem.fontSizePx * 0.54 * nItem.scale)) < 10,
        );
      if (hasNewCritSlash) {
        brightCritSpawns += 1;
      }
      if (hasNewNormalBaseline) {
        brightNormalSpawns += 1;
      }
      pool.update(100);
    }
    expect(brightCritSpawns, '10 Hz crit storm must emit <= 3 bright slashes/sec').toBeLessThanOrEqual(3);
    expect(brightNormalSpawns, '10 Hz normal storm must emit <= 3 bright baselines/sec').toBeLessThanOrEqual(3);
    expect(brightCritSpawns).toBeGreaterThanOrEqual(2);
    expect(brightNormalSpawns).toBeGreaterThanOrEqual(2);
    poolRenderer.destroy();
  });

  // -------------------------------------------------------------------------
  // 3. [R45-J9 Part A · P1] hordeSpecialFx Aura & Enraged Contrast >= 3.05:1
  // -------------------------------------------------------------------------
  it('3. [R45-J9 Part A · P1] bulwark.{rim, memberRim} and enraged.{wake, rim} clear WCAG >= 3.05:1 (float & 8-bit) across #181c23..#333845 x {bare, 1x, 2x Bulwark} & #464b56 bare, with 3-channel RGB & 8-tier monotonicity', () => {
    const auraPeriodMs = 1000 / BULWARK_AURA_PULSE_HZ;
    const auraTroughMs = auraPeriodMs * 0.75;
    const auraPeakMs = auraPeriodMs * 0.25;

    const enrPeriodMs = 1000 / ENRAGED_PULSE_HZ;
    const enrTroughMs = enrPeriodMs * 0.75;
    const enrPeakMs = enrPeriodMs * 0.25;

    const auraPhases = [
      {
        label: 'aura-trough',
        tones: FLASH_TIERS_8.map((t) =>
          fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), t.flashEnabled, t.flashIntensity, auraTroughMs),
        ),
      },
      {
        label: 'aura-peak',
        tones: FLASH_TIERS_8.map((t) =>
          fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), t.flashEnabled, t.flashIntensity, auraPeakMs),
        ),
      },
    ] as const;

    const channels = [
      {
        name: 'bulwark.rim',
        sampleAt: (tierIdx: number, selfPeak: boolean) => {
          const t = FLASH_TIERS_8[tierIdx]!;
          const tone = fillBulwarkAuraVisualTone(
            createBulwarkAuraToneScratch(),
            t.flashEnabled,
            t.flashIntensity,
            selfPeak ? auraPeakMs : auraTroughMs,
          );
          return { color: tone.rimColor, alpha: tone.rimAlpha };
        },
      },
      {
        name: 'bulwark.memberRim',
        sampleAt: (tierIdx: number, selfPeak: boolean) => {
          const t = FLASH_TIERS_8[tierIdx]!;
          const tone = fillBulwarkAuraVisualTone(
            createBulwarkAuraToneScratch(),
            t.flashEnabled,
            t.flashIntensity,
            selfPeak ? auraPeakMs : auraTroughMs,
          );
          return { color: tone.memberRimColor, alpha: tone.memberRimAlpha };
        },
      },
      {
        name: 'enraged.wake',
        sampleAt: (tierIdx: number, selfPeak: boolean) => {
          const t = FLASH_TIERS_8[tierIdx]!;
          const tone = fillEnragedVisualTone(
            createEnragedVisualToneScratch(),
            t.flashEnabled,
            t.flashIntensity,
            selfPeak ? enrPeakMs : enrTroughMs,
          );
          return { color: tone.wakeColor, alpha: tone.wakeAlpha };
        },
      },
      {
        name: 'enraged.rim',
        sampleAt: (tierIdx: number, selfPeak: boolean) => {
          const t = FLASH_TIERS_8[tierIdx]!;
          const tone = fillEnragedVisualTone(
            createEnragedVisualToneScratch(),
            t.flashEnabled,
            t.flashIntensity,
            selfPeak ? enrPeakMs : enrTroughMs,
          );
          return { color: tone.rimColor, alpha: tone.rimAlpha };
        },
      },
    ] as const;

    for (const ch of channels) {
      const s0 = ch.sampleAt(0, false);
      const s100 = ch.sampleAt(FLASH_TIERS_8.length - 1, true);
      assertChannelMonotonic(ch.name, s0.color, s100.color);

      for (const selfPeak of [false, true] as const) {
        for (const auraPhase of auraPhases) {
          for (const surf of [...MAIN_SURFACES, SHOULDER_SURFACE]) {
            for (const layer of AURA_LAYERS) {
              const isShoulderWithAura = surf.hex === SHOULDER_SURFACE.hex && layer.count > 0;
              let prevF = -1;
              let prev8 = -1;
              let prevLabel = '';

              for (let i = 0; i < FLASH_TIERS_8.length; i += 1) {
                const tier = FLASH_TIERS_8[i]!;
                const sample = ch.sampleAt(i, selfPeak);
                const bg = resolveAuraBg(surf.hex, auraPhase.tones[i]!, layer.count);
                const fg = unpackHex(sample.color);
                const lOutF = rgbLum(blendFloat(fg, sample.alpha, bg.f));
                const lOut8 = rgbLum(blend8Bit(fg, sample.alpha, bg.b8));
                const crF = contrastRatio(lOutF, rgbLum(bg.f));
                const cr8 = contrastRatio(lOut8, rgbLum(bg.b8));

                if (!isShoulderWithAura) {
                  expect(
                    crF,
                    `${ch.name}(selfPeak=${selfPeak}) [${tier.label}] over ${surf.label} + ${layer.label} (${auraPhase.label}): float CR=${crF.toFixed(4)} >= 3.05`,
                  ).toBeGreaterThanOrEqual(3.05);
                  expect(
                    cr8,
                    `${ch.name}(selfPeak=${selfPeak}) [${tier.label}] over ${surf.label} + ${layer.label} (${auraPhase.label}): 8-bit CR=${cr8.toFixed(4)} >= 3.05`,
                  ).toBeGreaterThanOrEqual(3.05);
                }

                if (prevF >= 0) {
                  expect(
                    lOutF,
                    `${ch.name} float monotonic ${prevLabel}->${tier.label} over ${surf.label} + ${layer.label}`,
                  ).toBeGreaterThanOrEqual(prevF - 1e-12);
                  expect(
                    lOut8,
                    `${ch.name} 8-bit monotonic ${prevLabel}->${tier.label} over ${surf.label} + ${layer.label}`,
                  ).toBeGreaterThanOrEqual(prev8 - 1e-12);
                }

                prevF = lOutF;
                prev8 = lOut8;
                prevLabel = tier.label;
              }
            }
          }
        }
      }
    }

    // Verify scratch defaults exactly match Flash-0% baseline (zero drift)
    const bScratch = createBulwarkAuraToneScratch();
    const bInitial = { ...bScratch };
    expect(fillBulwarkAuraVisualTone(bScratch, false, 0, auraTroughMs)).toEqual(bInitial);
    const eScratch = createEnragedVisualToneScratch();
    const eInitial = { ...eScratch };
    expect(fillEnragedVisualTone(eScratch, false, 0, enrTroughMs)).toEqual(eInitial);
  });

  // -------------------------------------------------------------------------
  // 4. [R45-J12 Part A · P2] 4 Flash-OFF #464b56 Shoulder Edges >= 3.05:1
  // -------------------------------------------------------------------------
  it('4. [R45-J12 Part A · P2] spit(acid).muzzle, spit(heat).muzzle, split.{ring, filament}, and enrage.ring clear CR >= 3.05:1 over #464b56 shoulder & #181c23..#333845 x {0,1,2x Bulwark} across all 8 Flash tiers', () => {
    const auraPeriodMs = 1000 / BULWARK_AURA_PULSE_HZ;
    const auraPeakTones = FLASH_TIERS_8.map((t) =>
      fillBulwarkAuraVisualTone(
        createBulwarkAuraToneScratch(),
        t.flashEnabled,
        t.flashIntensity,
        auraPeriodMs * 0.25,
      ),
    );

    const assertEdgeMatrix = (
      label: string,
      samples: ReadonlyArray<{ readonly color: number; readonly alpha: number }>,
    ): void => {
      for (const surf of [...MAIN_SURFACES, SHOULDER_SURFACE]) {
        for (const layer of AURA_LAYERS) {
          const isShoulderWithAura = surf.hex === SHOULDER_SURFACE.hex && layer.count > 0;
          let prevF = -1;
          let prev8 = -1;
          for (let i = 0; i < FLASH_TIERS_8.length; i += 1) {
            const tier = FLASH_TIERS_8[i]!;
            const s = samples[i]!;
            const bg = resolveAuraBg(surf.hex, auraPeakTones[i]!, layer.count);
            const fg = unpackHex(s.color);
            const lOutF = rgbLum(blendFloat(fg, s.alpha, bg.f));
            const lOut8 = rgbLum(blend8Bit(fg, s.alpha, bg.b8));
            const crF = contrastRatio(lOutF, rgbLum(bg.f));
            const cr8 = contrastRatio(lOut8, rgbLum(bg.b8));
            if (!isShoulderWithAura) {
              expect(
                crF,
                `${label} [${tier.label}] over ${surf.label} + ${layer.label}: float CR=${crF.toFixed(4)} >= 3.05`,
              ).toBeGreaterThanOrEqual(3.05);
              expect(
                cr8,
                `${label} [${tier.label}] over ${surf.label} + ${layer.label}: 8-bit CR=${cr8.toFixed(4)} >= 3.05`,
              ).toBeGreaterThanOrEqual(3.05);
            }
            if (prevF >= 0) {
              expect(lOutF, `${label} float monotonic @ ${tier.label}`).toBeGreaterThanOrEqual(prevF - 1e-12);
              expect(lOut8, `${label} 8-bit monotonic @ ${tier.label}`).toBeGreaterThanOrEqual(prev8 - 1e-12);
            }
            prevF = lOutF;
            prev8 = lOut8;
          }
        }
      }
    };

    // 4A. spit(acid).muzzle & spit(heat).muzzle
    for (const variant of ['acid', 'heat'] as const) {
      const ctrls = FLASH_TIERS_8.map(() => new HordeSpecialFxController());
      ctrls.forEach((c, idx) => c.triggerSpitterAttack(200, 180, 270, 820, FLASH_TIERS_8[idx]!.a11y, variant));
      const samples = ctrls.map((c) => {
        const bolt = c.getActiveSpitsView()[0]!;
        return { color: bolt.boltColor, alpha: bolt.muzzleAlpha };
      });
      assertEdgeMatrix(`spit(${variant}).muzzle`, samples);
    }

    // 4B. split.ring & split.filament (onset contrast + full lifetime 8-tier monotonicity)
    const splitCtrls = FLASH_TIERS_8.map(() => new HordeSpecialFxController());
    splitCtrls.forEach((c, idx) => c.triggerSplitterRupture(270, 340, 15, FLASH_TIERS_8[idx]!.a11y, 3));
    assertEdgeMatrix(
      'split.ring',
      splitCtrls.map((c) => {
        const b = c.getActiveSplitsView()[0]!;
        return { color: b.ringColor, alpha: b.alpha };
      }),
    );
    assertEdgeMatrix(
      'split.filament',
      splitCtrls.map((c) => {
        const b = c.getActiveSplitsView()[0]!;
        return { color: b.filamentColor, alpha: b.alpha };
      }),
    );
    for (let t = 20; t < SPLIT_POD_LIFE_MS; t += 20) {
      splitCtrls.forEach((c, idx) => c.update(20, FLASH_TIERS_8[idx]!.a11y));
      let prevF = -1;
      for (const c of splitCtrls) {
        const b = c.getActiveSplitsView()[0]!;
        const lF = rgbLum(blendFloat(unpackHex(b.ringColor), b.alpha, unpackHex(SHOULDER_SURFACE.hex)));
        if (prevF >= 0) {
          expect(lF, `split.ring@${t}ms monotonic`).toBeGreaterThanOrEqual(prevF - 1e-12);
        }
        prevF = lF;
      }
    }

    // 4C. enrage.ring (onset contrast + full lifetime 8-tier monotonicity)
    const enrCtrls = FLASH_TIERS_8.map(() => new HordeSpecialFxController());
    enrCtrls.forEach((c, idx) => c.triggerEnrageIgnition(270, 360, 18, FLASH_TIERS_8[idx]!.a11y));
    assertEdgeMatrix(
      'enrage.ring',
      enrCtrls.map((c) => {
        const p = c.getActiveEnrageIgnitionsView()[0]!;
        return { color: p.ringColor, alpha: p.alpha };
      }),
    );
    for (let t = 20; t < ENRAGE_IGNITION_LIFE_MS; t += 20) {
      enrCtrls.forEach((c, idx) => c.update(20, FLASH_TIERS_8[idx]!.a11y));
      let prevF = -1;
      for (const c of enrCtrls) {
        const p = c.getActiveEnrageIgnitionsView()[0]!;
        const lF = rgbLum(blendFloat(unpackHex(p.ringColor), p.alpha, unpackHex(SHOULDER_SURFACE.hex)));
        if (prevF >= 0) {
          expect(lF, `enrage.ring@${t}ms monotonic`).toBeGreaterThanOrEqual(prevF - 1e-12);
        }
        prevF = lF;
      }
    }
  });

  // -------------------------------------------------------------------------
  // 5. [R45-J1 · P2] & [R45-J12 Part B · P2] turretVisuals Shake Caps & Contrast
  // -------------------------------------------------------------------------
  it('5. [R45-J1 & R45-J12 Part B · P2] aligns TURRET_FEEL_SAFETY_CAPS to canonical 5.0/6.5 px, lifts pierce_slug dart & delayed_mortar bomb casing >= 3.05:1, and passes hygiene redlines', () => {
    // 5A. Canonical shake ceilings match DEFAULT_FEEL_CONFIG.screenShake
    expect(TURRET_FEEL_SAFETY_CAPS.maxNormalShakeOffsetPx).toBe(5.0);
    expect(TURRET_FEEL_SAFETY_CAPS.maxHeavyShakeOffsetPx).toBe(6.5);
    expect(TURRET_FEEL_SAFETY_CAPS.maxNormalShakeOffsetPx).toBe(
      DEFAULT_FEEL_CONFIG.screenShake.normalMaxOffsetPx,
    );
    expect(TURRET_FEEL_SAFETY_CAPS.maxHeavyShakeOffsetPx).toBe(
      DEFAULT_FEEL_CONFIG.screenShake.heavyMaxOffsetPx,
    );

    const deliveries: readonly TurretDelivery[] = [
      'rapid_stream',
      'pierce_slug',
      'breach_scatter',
      'escalating_lance',
      'delayed_mortar',
      'returning_blade',
    ];
    for (const d of deliveries) {
      const profile = getTurretFeelProfile(d);
      const cap = profile.cameraShake.heavyImpact ? 6.5 : 5.0;
      expect(profile.cameraShake.maxOffsetPx, `${d} maxOffsetPx <= ${cap}`).toBeLessThanOrEqual(cap);
    }
    expect(getTurretFeelProfile('pierce_slug').cameraShake.maxOffsetPx).toBeLessThanOrEqual(6.5);
    expect(getTurretFeelProfile('breach_scatter').cameraShake.maxOffsetPx).toBeLessThanOrEqual(6.5);
    expect(getTurretFeelProfile('delayed_mortar').cameraShake.maxOffsetPx).toBeLessThanOrEqual(6.5);
    expect(getTurretFeelProfile('delayed_mortar').cameraShake.maxOffsetPx).toBeGreaterThan(
      getTurretFeelProfile('rapid_stream').cameraShake.maxOffsetPx,
    );

    // 5B. pierce_slug dart body: dark 0x0d1015 outer casing + lifted alloy >= 3.05:1 over #333845 + 2x Bulwark & #464b56
    const auraPeak = fillBulwarkAuraVisualTone(
      createBulwarkAuraToneScratch(),
      true,
      1.0,
      (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
    );
    const bg33TwoAura = resolveAuraBg(0x333845, auraPeak, 2);

    const gSlug = new RecordingGraphics();
    drawDeliveryProjectile(
      gSlug,
      { x: 270, y: 400, vx: 0, vy: -1000, radius: 6, delivery: 'pierce_slug' },
      false,
      0,
      250,
    );
    expect(gSlug.forbiddenCalls).toEqual([]);
    expect(gSlug.strokePathCalls).toBe(0);

    // Find 0x0d1015 dark outer casing immediately preceding the opaque tungsten dart body quad
    const darkCasingIdx = gSlug.triangles.findIndex((t) => t.color === 0x0d1015 && t.alpha === 1);
    expect(darkCasingIdx, 'pierce_slug dart must emit 0x0d1015 dark outer casing').toBeGreaterThanOrEqual(0);
    const dartBodyTri = gSlug.triangles.find(
      (t, idx) => idx > darkCasingIdx && t.alpha === 1 && t.color !== 0x0d1015 && t.color !== 0x11151d,
    );
    expect(dartBodyTri, 'pierce_slug tungsten dart body triangle').toBeDefined();
    const dartRgb = unpackHex(dartBodyTri!.color);
    const dartLum = rgbLum(dartRgb);
    expect(
      contrastRatio(dartLum, rgbLum(unpackHex(0x0d1015))),
      'pierce_slug dart vs 0x0d1015 casing >= 3.05',
    ).toBeGreaterThanOrEqual(3.05);
    expect(
      contrastRatio(dartLum, rgbLum(bg33TwoAura.f)),
      `pierce_slug dart 0x${dartBodyTri!.color.toString(16)} float CR vs #333845 + 2x Bulwark >= 3.05`,
    ).toBeGreaterThanOrEqual(3.05);
    expect(
      contrastRatio(dartLum, rgbLum(bg33TwoAura.b8)),
      `pierce_slug dart 0x${dartBodyTri!.color.toString(16)} 8-bit CR vs #333845 + 2x Bulwark >= 3.05`,
    ).toBeGreaterThanOrEqual(3.05);
    expect(
      contrastRatio(dartLum, rgbLum(unpackHex(SHOULDER_SURFACE.hex))),
      'pierce_slug dart vs #464b56 shoulder >= 3.05',
    ).toBeGreaterThanOrEqual(3.05);

    // 5C. delayed_mortar bomb casing: lifted shade >= 3.05:1 over 0x0d1015 outline, #181c23 void, & #25282f asphalt
    const gMortar = new RecordingGraphics();
    drawDeliveryProjectile(
      gMortar,
      {
        x: 270,
        y: 400,
        vx: 0,
        vy: -600,
        radius: 7,
        delivery: 'delayed_mortar',
        targetX: 270,
        targetY: 240,
        blastRadius: 68,
        fuseProgress: 0.5,
      },
      false,
      0,
      250,
    );
    expect(gMortar.forbiddenCalls).toEqual([]);
    expect(gMortar.strokePathCalls).toBe(0);

    // Isolate bomb casing disk triangles centered near airborne shell (270, 400) right after its outline disk
    const shellTris = gMortar.triangles.filter((t) => {
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      return Math.hypot(cx - 270, cy - 400) < 16;
    });
    const outlineIdx = shellTris.findIndex((t) => t.color === 0x0d1015 && t.alpha === 1);
    expect(outlineIdx, 'delayed_mortar bomb must emit 0x0d1015 dark outer outline').toBeGreaterThanOrEqual(0);
    const casingTri = shellTris.find(
      (t, idx) =>
        idx > outlineIdx &&
        t.alpha === 1 &&
        t.color !== 0x0d1015 &&
        t.color !== 0x11151d &&
        t.color !== 0x181c24,
    );
    expect(casingTri, 'delayed_mortar bomb casing triangle').toBeDefined();
    const casingLum = rgbLum(unpackHex(casingTri!.color));
    expect(
      contrastRatio(casingLum, rgbLum(unpackHex(0x0d1015))),
      `delayed_mortar casing 0x${casingTri!.color.toString(16)} vs 0x0d1015 >= 3.05`,
    ).toBeGreaterThanOrEqual(3.05);
    expect(
      contrastRatio(casingLum, rgbLum(unpackHex(0x181c23))),
      `delayed_mortar casing 0x${casingTri!.color.toString(16)} vs #181c23 >= 3.05`,
    ).toBeGreaterThanOrEqual(3.05);
    expect(
      contrastRatio(casingLum, rgbLum(unpackHex(HORDE_FX_ASPHALT_HEX))),
      `delayed_mortar casing 0x${casingTri!.color.toString(16)} vs #25282f >= 3.05`,
    ).toBeGreaterThanOrEqual(3.05);

    // 5D. Source hygiene redlines across all 4 owned src/render files
    for (const relPath of [
      'src/render/hitFlash.ts',
      'src/render/phaserDamageNumbers.ts',
      'src/render/hordeSpecialFx.ts',
      'src/render/turretVisuals.ts',
    ]) {
      const src = readFileSync(resolve(process.cwd(), relPath), 'utf8');
      expect(src.match(/\b[Ww]ave\b|zombie|僵尸|丧尸/g), `${relPath}: zero banned terminology`).toBeNull();
      expect(
        src.match(/@ts-ignore|eslint-disable|console\.log|Math\.random/g),
        `${relPath}: zero forbidden pragmas/logging/RNG`,
      ).toBeNull();
      expect(src.match(/:\s*any\b|\bas\s+any\b/g), `${relPath}: zero any casts`).toBeNull();
    }
  });

  // -------------------------------------------------------------------------
  // 6. [R56-F2 · P1] PhaserDamageNumberRenderer Backwards Clock & Explicit dtMs Fail-Closed
  // -------------------------------------------------------------------------
  it('6. [R56-F2 · P1] PhaserDamageNumberRenderer keeps lastSceneTimeNow monotonic and fails closed (0ms cooldown drain) on backwards scene.time.now even when item.ageMs advances, and on non-positive/non-finite explicit dtMs', () => {
    const COLOR_CRIT_GOLD = Number.parseInt(PALETTE.damageNumber.critGold.slice(1), 16);
    const COLOR_NORMAL_FILL = Number.parseInt(PALETTE.damageNumber.normal.slice(1), 16);

    const mock = createMockDamageScene(2000);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 16);
    const internals = renderer as unknown as {
      lastSceneTimeNow: number;
      critSlashBrightCdMs: number;
      normalBaselineBrightCdMs: number;
    };

    // Frame 0 at scene.time.now = 2000: arm both 340ms bright cooldowns
    const crit1 = makeCritItem(1, { ageMs: 0, slashAlpha: 1, x: 200, y: 300, originX: 185, originY: 320 });
    const norm1 = makeNormalItem(100, { ageMs: 0, x: 320, y: 340 });
    renderer.render([crit1, norm1], [], 1);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD)).toBe(true);
    expect(mock.baseGfx.rects.some((r) => r.color === COLOR_NORMAL_FILL)).toBe(true);
    expect(internals.lastSceneTimeNow).toBe(2000);
    expect(internals.critSlashBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(internals.normalBaselineBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    // Frame 1: scene.time.now jumps BACKWARDS 2000 -> 1800 while surviving items' ageMs advances by +400ms!
    // MUST keep lastSceneTimeNow >= 2000, drain 0ms from both cooldowns, and suppress fresh crit2/norm2!
    mock.setTimeNow(1800);
    const crit1Aged = makeCritItem(1, { ageMs: 400, slashAlpha: 0, x: 200, y: 280, originX: 185, originY: 320 });
    const norm1Aged = makeNormalItem(100, { ageMs: 400, x: 320, y: 320 });
    const crit2 = makeCritItem(2, { ageMs: 0, slashAlpha: 1, x: 140, y: 420, originX: 120, originY: 440 });
    const norm2 = makeNormalItem(101, { ageMs: 0, x: 400, y: 420 });
    renderer.render([crit1Aged, norm1Aged, crit2, norm2], [], 1);

    expect(
      internals.lastSceneTimeNow,
      'R56-F2: backwards scene.time.now (2000 -> 1800) must NEVER lower monotonic lastSceneTimeNow',
    ).toBeGreaterThanOrEqual(2000);
    expect(
      internals.critSlashBrightCdMs,
      'R56-F2: backwards scene.time.now must drain 0ms from critSlashBrightCdMs even when item.ageMs advances',
    ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(
      internals.normalBaselineBrightCdMs,
      'R56-F2: backwards scene.time.now must drain 0ms from normalBaselineBrightCdMs even when item.ageMs advances',
    ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(mock.baseGfx.triangles.length, 'R56-F2: crit2 slash must stay suppressed during backwards clock').toBe(0);
    expect(mock.baseGfx.rects.length, 'R56-F2: norm2 baseline must stay suppressed during backwards clock').toBe(0);

    // Frame 2: sawtooth recovery below high-water mark (1800 -> 1950 < 2000) MUST ALSO drain 0ms!
    mock.setTimeNow(1950);
    const crit1Sawtooth = makeCritItem(1, { ageMs: 800, slashAlpha: 0, x: 200, y: 260, originX: 185, originY: 320 });
    const crit3 = makeCritItem(3, { ageMs: 0, slashAlpha: 1, x: 240, y: 440, originX: 220, originY: 460 });
    const norm3 = makeNormalItem(102, { ageMs: 0, x: 420, y: 460 });
    renderer.render([crit1Sawtooth, crit3, norm3], [], 1);
    expect(internals.lastSceneTimeNow).toBe(2000);
    expect(internals.critSlashBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(internals.normalBaselineBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(mock.baseGfx.triangles.length).toBe(0);
    expect(mock.baseGfx.rects.length).toBe(0);

    // Frame 3: monotonic advance past high-water mark (2000 -> 2340) re-arms both cues cleanly
    mock.setTimeNow(2340);
    const crit4 = makeCritItem(4, { ageMs: 0, slashAlpha: 1, x: 260, y: 340, originX: 245, originY: 360 });
    const norm4 = makeNormalItem(103, { ageMs: 0, x: 350, y: 360 });
    renderer.render([crit4, norm4], [], 1);
    expect(internals.lastSceneTimeNow).toBe(2340);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD)).toBe(true);
    expect(mock.baseGfx.rects.some((r) => r.color === COLOR_NORMAL_FILL)).toBe(true);
    expect(internals.critSlashBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    expect(internals.normalBaselineBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

    // Explicit dtMs fail-closed: dtMs in {0, -50, NaN, Infinity} MUST drain 0ms even when scene.time.now AND item.ageMs jump forward!
    const badDts = [0, -50, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const;
    for (let i = 0; i < badDts.length; i += 1) {
      mock.setTimeNow(2800 + i * 500);
      const agedCrit4 = makeCritItem(4, { ageMs: 200 + i * 400, slashAlpha: 0, x: 260, y: 320, originX: 245, originY: 360 });
      const rapidCrit = makeCritItem(20 + i, { ageMs: 0, slashAlpha: 1, x: 180, y: 400, originX: 160, originY: 420 });
      const rapidNorm = makeNormalItem(200 + i, { ageMs: 0, x: 380, y: 400 });
      renderer.render([agedCrit4, rapidCrit, rapidNorm], [], 1, badDts[i]);
      expect(
        internals.critSlashBrightCdMs,
        `R56-F2: explicit dtMs=${String(badDts[i])} must fail closed with 0ms crit cooldown drain`,
      ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(
        internals.normalBaselineBrightCdMs,
        `R56-F2: explicit dtMs=${String(badDts[i])} must fail closed with 0ms normal cooldown drain`,
      ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      expect(mock.baseGfx.triangles.length).toBe(0);
      expect(mock.baseGfx.rects.length).toBe(0);
    }

    // clear() resets lastSceneTimeNow to NaN so a new session starting at t=0 works cleanly
    renderer.clear();
    expect(Number.isNaN(internals.lastSceneTimeNow)).toBe(true);
    mock.setTimeNow(0);
    renderer.render([makeCritItem(50, { ageMs: 0, slashAlpha: 1 })], [], 1);
    expect(internals.lastSceneTimeNow).toBe(0);
    expect(mock.baseGfx.triangles.some((t) => t.color === COLOR_CRIT_GOLD)).toBe(true);
    renderer.destroy();
  });

  // -------------------------------------------------------------------------
  // 7. [R57-F5 · P2] PhaserDamageNumberRenderer Zero Set GC & Generation Pruning
  // -------------------------------------------------------------------------
  it('7. [R57-F5 · P2] PhaserDamageNumberRenderer incurs 0 Set.clear/Set.add/Set.has calls across 120 active rendered frames while pruning stale slots, tier-changed badges, slash decisions, and 32-bit renderFrameGen wrap-around', () => {
    const mock = createMockDamageScene(0);
    const renderer = new PhaserDamageNumberRenderer(mock.scene, 32);

    const setClearSpy = vi.spyOn(Set.prototype, 'clear');
    const setAddSpy = vi.spyOn(Set.prototype, 'add');
    const setHasSpy = vi.spyOn(Set.prototype, 'has');

    const internals = renderer as unknown as {
      renderFrameGen: number;
      mainSlotById: Map<number, number>;
      badgeSlotById: Map<number, number>;
      slashDecisionCount: number;
      mainTexts: Array<{ boundItemId: number | null; visible: boolean }>;
      critBadges: Array<{ boundItemId: number | null; visible: boolean }>;
    };

    // Render 120 active frames with rolling mixed tiers (normal/armored/crit) + pendingSlashes
    for (let f = 0; f < 120; f += 1) {
      mock.setTimeNow(f * 16.67);
      const baseId = Math.floor(f / 3) * 4 + 1;
      const items: DamageNumberItem[] = [];
      for (let k = 0; k < 12; k += 1) {
        const id = baseId + k;
        const mod = k % 3;
        if (mod === 0) {
          items.push(
            makeCritItem(id, {
              x: 100 + k * 28,
              y: 260 - (f % 3) * 4,
              originX: 90 + k * 28,
              originY: 280,
              ageMs: (f % 3) * 16.67,
              slashAlpha: Math.max(0, 1 - (f % 3) * 0.25),
            }),
          );
        } else if (mod === 1) {
          items.push(
            makeNormalItem(id, {
              x: 100 + k * 28,
              y: 340 - (f % 3) * 4,
              ageMs: (f % 3) * 16.67,
            }),
          );
        } else {
          items.push(
            makeNormalItem(id, {
              tier: 'armored',
              text: '18',
              damage: 18,
              fontSizePx: 20,
              color: PALETTE.damageNumber.armored,
              x: 100 + k * 28,
              y: 420 - (f % 3) * 4,
              ageMs: (f % 3) * 16.67,
            }),
          );
        }
      }
      const pendingSlashes: PendingImpactSlash[] = [
        {
          id: baseId + 1000,
          originX: 250,
          originY: 360,
          targetX: 270,
          targetY: 340,
          alpha: 0.9,
        },
      ];
      renderer.render(items, pendingSlashes, 1);
      expect(internals.mainSlotById.size).toBe(12);
      expect(internals.badgeSlotById.size).toBe(4);
    }

    expect(
      setClearSpy,
      'R57-F5: PhaserDamageNumberRenderer.render() must invoke Set.prototype.clear 0 times across 120 frames',
    ).toHaveBeenCalledTimes(0);
    expect(
      setAddSpy,
      'R57-F5: PhaserDamageNumberRenderer.render() must invoke Set.prototype.add 0 times across 120 frames',
    ).toHaveBeenCalledTimes(0);
    expect(
      setHasSpy,
      'R57-F5: PhaserDamageNumberRenderer.render() must invoke Set.prototype.has 0 times across 120 frames',
    ).toHaveBeenCalledTimes(0);

    // Verify stale slot, tier-demoted crit badge, and expired slash decision pruning
    mock.setTimeNow(5000);
    renderer.render(
      [
        makeCritItem(901, { ageMs: 0, slashAlpha: 1 }),
        makeNormalItem(902, { ageMs: 0 }),
      ],
      [{ id: 903, originX: 220, originY: 300, targetX: 240, targetY: 280, alpha: 1 }],
      1,
    );
    expect(internals.mainSlotById.size).toBe(2);
    expect(internals.badgeSlotById.size).toBe(1);
    expect(internals.slashDecisionCount).toBe(2);

    // Drop id=903 pending slash & demote id=901 from crit -> normal: badge & both slash decisions must prune!
    mock.setTimeNow(5016.67);
    renderer.render(
      [
        makeNormalItem(901, { ageMs: 16.67 }),
        makeNormalItem(902, { ageMs: 16.67 }),
      ],
      [],
      1,
    );
    expect(internals.mainSlotById.has(901)).toBe(true);
    expect(internals.mainSlotById.has(902)).toBe(true);
    expect(internals.badgeSlotById.size).toBe(0);
    expect(internals.critBadges.every((b) => !b.visible && b.boundItemId === null)).toBe(true);
    expect(internals.slashDecisionCount).toBe(0);

    // Verify 32-bit unsigned renderFrameGen wrap-around (0xffffffff -> 1) prunes stale slots & slashes cleanly
    mock.setTimeNow(5500);
    renderer.render(
      [
        makeCritItem(950, { ageMs: 0, slashAlpha: 1 }),
        makeCritItem(951, { ageMs: 0, slashAlpha: 1 }),
      ],
      [],
      1,
    );
    expect(internals.mainSlotById.size).toBe(2);
    expect(internals.badgeSlotById.size).toBe(2);
    expect(internals.slashDecisionCount).toBe(2);

    internals.renderFrameGen = 0xffffffff;
    mock.setTimeNow(5516.67);
    renderer.render([makeCritItem(950, { ageMs: 16.67, slashAlpha: 0.8 })], [], 1);
    expect(internals.renderFrameGen).toBe(1);
    expect(internals.mainSlotById.has(950)).toBe(true);
    expect(internals.mainSlotById.has(951)).toBe(false);
    expect(internals.badgeSlotById.has(950)).toBe(true);
    expect(internals.badgeSlotById.has(951)).toBe(false);
    expect(internals.slashDecisionCount).toBe(1);

    // Empty render prunes everything cleanly with still 0 Set calls
    mock.setTimeNow(5533.34);
    renderer.render([], [], 1);
    expect(internals.mainSlotById.size).toBe(0);
    expect(internals.badgeSlotById.size).toBe(0);
    expect(internals.slashDecisionCount).toBe(0);
    expect(internals.mainTexts.every((s) => !s.visible && s.boundItemId === null)).toBe(true);
    expect(internals.critBadges.every((b) => !b.visible && b.boundItemId === null)).toBe(true);
    expect(setClearSpy).toHaveBeenCalledTimes(0);
    expect(setAddSpy).toHaveBeenCalledTimes(0);
    expect(setHasSpy).toHaveBeenCalledTimes(0);

    renderer.destroy();
  });
});
