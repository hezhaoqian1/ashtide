import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config';
import {
  ACID_SPIT_NON_FLASH_BOLT_COLOR,
  ACID_SPIT_NON_FLASH_CORE_COLOR,
  ACID_SPIT_TRAVEL_MS,
  BULWARK_AURA_PULSE_HZ,
  ENRAGE_IGNITION_NON_FLASH_RING_COLOR,
  ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR,
  HEAT_SPIT_NON_FLASH_BOLT_COLOR,
  HEAT_SPIT_NON_FLASH_CORE_COLOR,
  HORDE_BRIGHT_COOLDOWN_MS,
  HORDE_FX_ASPHALT_HEX,
  HordeSpecialFxController,
  MAX_ACID_SPIT_BOLTS,
  MAX_ENRAGE_IGNITIONS,
  MAX_SPLIT_POD_BURSTS,
  MAX_VOLATILE_DETONATIONS,
  SPLIT_POD_LIFE_MS,
  SPLIT_POD_NON_FLASH_FILAMENT_COLOR,
  SPLIT_POD_NON_FLASH_RING_COLOR,
  VOLATILE_CORE_PULSE_HZ,
  VOLATILE_DETONATE_LIFE_MS,
  VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
  createBulwarkAuraToneScratch,
  createVolatileCoreToneScratch,
  fillBulwarkAuraVisualTone,
  fillVolatileCoreVisualTone,
  type BulwarkAuraTone,
} from '../src/render/hordeSpecialFx';

// ---------------------------------------------------------------------------
// WCAG 1.4.11, WCAG 2.3.1 (<= 2.94 Hz / ΔL < 0.09), & Bulwark Aura Matrix
// ---------------------------------------------------------------------------

const MAX_THROTTLED_DELTA_L = 0.09;
const MIN_VOLATILE_CR = 3.1;
const MIN_UNTHROTTLED_CR = 3.05;
const SPIT_IMPACT_ONSET_MS = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms exact trigger

const SURFACES_5 = [
  { label: '#181c23 (void)', hex: 0x181c23 },
  { label: '#1e2027 (shoulder)', hex: 0x1e2027 },
  { label: '#25282f (asphalt)', hex: HORDE_FX_ASPHALT_HEX },
  { label: '#2f343e (bunker)', hex: 0x2f343e },
  { label: '#333845 (lane-dash)', hex: 0x333845 },
] as const;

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

function assertThrottledDeltaL(
  label: string,
  fgHex: number,
  alpha: number,
  backingAlphaMultiplier = 0,
): void {
  const fg = unpackHex(fgHex);
  const darkBack = unpackHex(0x0d1015);
  const auraPeak = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    true,
    1.0,
    (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
  );

  for (const surf of SURFACES_5) {
    const bg = unpackHex(surf.hex);
    const lBg = rgbLum(bg);

    // 1. Direct single-layer ΔL (float & 8-bit)
    const dlF = Math.abs(rgbLum(blendFloat(fg, alpha, bg)) - lBg);
    const dl8 = Math.abs(rgbLum(blend8Bit(fg, alpha, bg)) - lBg);
    expect(
      dlF,
      `${label} direct float ΔL=${dlF.toFixed(5)} (0x${fgHex.toString(16)} @ ${alpha.toFixed(4)}) over ${surf.label} must be < ${MAX_THROTTLED_DELTA_L}`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(
      dl8,
      `${label} direct 8-bit ΔL=${dl8.toFixed(5)} (0x${fgHex.toString(16)} @ ${alpha.toFixed(4)}) over ${surf.label} must be < ${MAX_THROTTLED_DELTA_L}`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);

    // 2. Direct ΔL over 2x overlapping Bulwark aura peak
    const auraBg = resolveAuraBg(surf.hex, auraPeak, 2);
    const dlAuraF = Math.abs(rgbLum(blendFloat(fg, alpha, auraBg.f)) - rgbLum(auraBg.f));
    const dlAura8 = Math.abs(rgbLum(blend8Bit(fg, alpha, auraBg.b8)) - rgbLum(auraBg.b8));
    expect(
      dlAuraF,
      `${label} over 2x Bulwark peak float ΔL=${dlAuraF.toFixed(5)} on ${surf.label} must be < ${MAX_THROTTLED_DELTA_L}`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(
      dlAura8,
      `${label} over 2x Bulwark peak 8-bit ΔL=${dlAura8.toFixed(5)} on ${surf.label} must be < ${MAX_THROTTLED_DELTA_L}`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);

    // 3. Dark-backed composited ΔL matching AshtideScene.ts (spit trail/impact & volatile rings/shards)
    if (backingAlphaMultiplier > 0) {
      const bkAlpha = Math.min(0.95, Math.max(0, alpha * backingAlphaMultiplier));
      const bkF = blendFloat(darkBack, bkAlpha, bg);
      const bk8 = blend8Bit(darkBack, bkAlpha, bg);
      const outF = blendFloat(fg, alpha, bkF);
      const out8 = blend8Bit(fg, alpha, bk8);
      const dlVsBgF = Math.abs(rgbLum(outF) - lBg);
      const dlVsBkF = Math.abs(rgbLum(outF) - rgbLum(bkF));
      const dlVsBg8 = Math.abs(rgbLum(out8) - lBg);
      const dlVsBk8 = Math.abs(rgbLum(out8) - rgbLum(bk8));
      expect(
        dlVsBgF,
        `${label} dark-backed vs bg float ΔL=${dlVsBgF.toFixed(5)} on ${surf.label} must be < ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        dlVsBkF,
        `${label} dark-backed vs backing float ΔL=${dlVsBkF.toFixed(5)} on ${surf.label} must be < ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        dlVsBg8,
        `${label} dark-backed vs bg 8-bit ΔL=${dlVsBg8.toFixed(5)} on ${surf.label} must be < ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        dlVsBk8,
        `${label} dark-backed vs backing 8-bit ΔL=${dlVsBk8.toFixed(5)} on ${surf.label} must be < ${MAX_THROTTLED_DELTA_L}`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    }
  }
}

function assertFullBrightContrast(label: string, fgHex: number, alpha: number): void {
  const fg = unpackHex(fgHex);
  for (const surf of SURFACES_5) {
    const bg = unpackHex(surf.hex);
    const lBg = rgbLum(bg);
    const crF = contrastRatio(rgbLum(blendFloat(fg, alpha, bg)), lBg);
    const cr8 = contrastRatio(rgbLum(blend8Bit(fg, alpha, bg)), lBg);
    expect(
      crF,
      `${label} full-bright float CR=${crF.toFixed(4)} over ${surf.label} must be >= ${MIN_UNTHROTTLED_CR}`,
    ).toBeGreaterThanOrEqual(MIN_UNTHROTTLED_CR);
    expect(
      cr8,
      `${label} full-bright 8-bit CR=${cr8.toFixed(4)} over ${surf.label} must be >= ${MIN_UNTHROTTLED_CR}`,
    ).toBeGreaterThanOrEqual(MIN_UNTHROTTLED_CR);
  }
}

describe('R40-B Closure: [R44-J3 Part A · P1] 340ms HordeSpecialFx Strobe Gates & [R44-J6 Part A · P2] VolatileCore Bulwark Contrast', () => {
  const flashOn100: AccessibilitySettings = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
  };
  const flashOff: AccessibilitySettings = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: false,
    flashIntensity: 0,
  };

  it('1. [R44-J3 Part A · P1] Pool 1 (Spitter acid & heat): 1st trigger full-bright, <340ms repeats throttled (coreAlpha=0, ΔL<0.09 incl. backing), >=340ms & reset() re-arm', () => {
    expect(HORDE_BRIGHT_COOLDOWN_MS).toBe(340);
    expect(1000 / HORDE_BRIGHT_COOLDOWN_MS).toBeLessThan(3.0);

    for (const variant of ['acid', 'heat'] as const) {
      const fx = new HordeSpecialFxController();
      const expectedNonFlashBolt =
        variant === 'heat' ? HEAT_SPIT_NON_FLASH_BOLT_COLOR : ACID_SPIT_NON_FLASH_BOLT_COLOR;
      const expectedNonFlashCore =
        variant === 'heat' ? HEAT_SPIT_NON_FLASH_CORE_COLOR : ACID_SPIT_NON_FLASH_CORE_COLOR;

      // 1st trigger: full-bright (bright === true, WCAG >= 3.05:1, coreAlpha > 0)
      fx.triggerSpitterAttack(200, 180, 270, 820, flashOn100, variant);
      const first = fx.getActiveSpitsView()[0]!;
      expect(first.bright).toBe(true);
      expect(first.coreAlpha).toBeGreaterThan(0.5);
      assertFullBrightContrast(`${variant}Spit#1.trail`, first.boltColor, first.trailAlpha);
      assertFullBrightContrast(`${variant}Spit#1.muzzle`, first.boltColor, first.muzzleAlpha);

      // Rapid repeat at +100ms (10 Hz < 340ms) under Flash-ON 100%
      fx.update(100, flashOn100);
      fx.triggerSpitterAttack(240, 200, 270, 820, flashOn100, variant);
      const repeat100 = fx.getActiveSpitsView().find((b) => b.sourceX === 240)!;
      expect(repeat100).toBeDefined();
      expect(repeat100.bright).toBe(false);
      expect(repeat100.coreAlpha).toBe(0);
      expect(repeat100.boltColor).toBe(expectedNonFlashBolt);
      expect(repeat100.coreColor).toBe(expectedNonFlashCore);
      expect(repeat100.trailAlpha).toBeGreaterThan(0.1);
      expect(repeat100.trailAlpha).toBeLessThanOrEqual(0.14 + 1e-9);
      expect(repeat100.muzzleAlpha).toBeLessThanOrEqual(0.14 + 1e-9);
      assertThrottledDeltaL(`${variant}Spit#2@100ms.trail`, repeat100.boltColor, repeat100.trailAlpha, 0.72);
      assertThrottledDeltaL(`${variant}Spit#2@100ms.muzzle`, repeat100.boltColor, repeat100.muzzleAlpha);

      // syncAccessibility(flashOn100) must NOT break throttling on bright===false slot
      fx.syncAccessibility(flashOn100);
      expect(repeat100.coreAlpha).toBe(0);
      expect(repeat100.boltColor).toBe(expectedNonFlashBolt);
      expect(repeat100.trailAlpha).toBeLessThanOrEqual(0.24 + 1e-9);

      // 2nd rapid repeat at +200ms (< 340ms) under Flash-OFF also throttled (ΔL < 0.09)
      fx.update(100, flashOn100);
      fx.triggerSpitterAttack(280, 220, 270, 820, flashOff, variant);
      const repeat200 = fx.getActiveSpitsView().find((b) => b.sourceX === 280)!;
      expect(repeat200.bright).toBe(false);
      expect(repeat200.coreAlpha).toBe(0);
      expect(repeat200.trailAlpha).toBeLessThanOrEqual(0.24 + 1e-9);
      assertThrottledDeltaL(`${variant}Spit#3@200ms.trail`, repeat200.boltColor, repeat200.trailAlpha, 0.72);

      // Advance repeat100 to impact onset (elapsed 171ms -> total 271ms < 340ms): impact ring also stays ΔL < 0.09 (incl. 1.32x dark backing)
      fx.update(SPIT_IMPACT_ONSET_MS - 100, flashOn100);
      expect(repeat100.impactAlpha).toBeGreaterThan(0.1);
      expect(repeat100.impactAlpha).toBeLessThanOrEqual(0.14 + 1e-9);
      assertThrottledDeltaL(`${variant}Spit#2.impact@171ms`, repeat100.boltColor, repeat100.impactAlpha, 1.32);

      // Advance remaining 69ms (total 340ms elapsed): cooldown expires cleanly -> next trigger re-arms bright === true!
      fx.update(69, flashOn100);
      fx.triggerSpitterAttack(320, 190, 270, 820, flashOn100, variant);
      const rearmed = fx.getActiveSpitsView().find((b) => b.sourceX === 320)!;
      expect(rearmed.bright).toBe(true);
      expect(rearmed.coreAlpha).toBeGreaterThan(0.5);
      assertFullBrightContrast(`${variant}Spit#4@340ms.trail`, rearmed.boltColor, rearmed.trailAlpha);

      // Immediately after re-arm, reset() clears cooldown -> next trigger is immediately bright === true
      fx.reset();
      fx.triggerSpitterAttack(360, 190, 270, 820, flashOn100, variant);
      const postReset = fx.getActiveSpitsView()[0]!;
      expect(postReset.bright).toBe(true);
      expect(postReset.coreAlpha).toBeGreaterThan(0.5);
    }
  });

  it('2. [R44-J3 Part A · P1] Pool 2 (Splitter 2-way & 3-way): 1st trigger full-bright, <340ms repeats throttled (coreAlpha=0, ΔL<0.09), post-expiry cooldown drain & reset() re-arm', () => {
    for (const splitCount of [2, 3] as const) {
      const fx = new HordeSpecialFxController();

      // 1st trigger: full-bright
      fx.triggerSplitterRupture(240, 320, 16, flashOn100, splitCount);
      const first = fx.getActiveSplitsView()[0]!;
      expect(first.bright).toBe(true);
      expect(first.coreAlpha).toBeGreaterThan(0.4);
      assertFullBrightContrast(`split(${splitCount})#1.ring`, first.ringColor, first.alpha);

      // Rapid repeat at +100ms & +200ms
      fx.update(100, flashOn100);
      fx.triggerSplitterRupture(280, 340, 16, flashOn100, splitCount);
      const repeat100 = fx.getActiveSplitsView().find((s) => s.x === 280)!;
      expect(repeat100.bright).toBe(false);
      expect(repeat100.coreAlpha).toBe(0);
      expect(repeat100.ringColor).toBe(SPLIT_POD_NON_FLASH_RING_COLOR);
      expect(repeat100.filamentColor).toBe(SPLIT_POD_NON_FLASH_FILAMENT_COLOR);
      expect(repeat100.alpha).toBeGreaterThan(0.1);
      expect(repeat100.alpha).toBeLessThanOrEqual(0.14 + 1e-9);
      assertThrottledDeltaL(`split(${splitCount})#2@100ms.ring`, repeat100.ringColor, repeat100.alpha);

      fx.update(100, flashOn100);
      fx.triggerSplitterRupture(320, 360, 16, flashOff, splitCount);
      const repeat200 = fx.getActiveSplitsView().find((s) => s.x === 320)!;
      expect(repeat200.bright).toBe(false);
      expect(repeat200.coreAlpha).toBe(0);
      expect(repeat200.alpha).toBeLessThanOrEqual(0.24 + 1e-9);
      assertThrottledDeltaL(`split(${splitCount})#3@200ms.ring`, repeat200.ringColor, repeat200.alpha);

      // Advance to total 340ms -> cooldown clears -> re-arms bright === true
      fx.update(140, flashOn100);
      fx.triggerSplitterRupture(360, 320, 16, flashOn100, splitCount);
      const rearmed = fx.getActiveSplitsView().find((s) => s.x === 360)!;
      expect(rearmed.bright).toBe(true);
      expect(rearmed.coreAlpha).toBeGreaterThan(0.4);

      // Verify idle post-expiry drain: single split expires at 280ms (isActive() === false, 60ms cd left),
      // then update(60) drains remaining cooldown even while !isActive()!
      fx.reset();
      fx.triggerSplitterRupture(220, 300, 16, flashOn100, splitCount);
      fx.update(SPLIT_POD_LIFE_MS, flashOn100);
      expect(fx.isActive()).toBe(false);
      // At 280ms (< 340ms), cooldown is still 60ms -> still throttled if fired now
      fx.triggerSplitterRupture(225, 300, 16, flashOn100, splitCount);
      expect(fx.getActiveSplitsView()[0]!.bright).toBe(false);
      // Reset, fire once, expire at 280ms, then idle-drain 60ms while !isActive() -> next trigger is bright!
      fx.reset();
      fx.triggerSplitterRupture(220, 300, 16, flashOn100, splitCount);
      fx.update(SPLIT_POD_LIFE_MS, flashOn100);
      expect(fx.isActive()).toBe(false);
      fx.update(60, flashOn100);
      fx.triggerSplitterRupture(230, 300, 16, flashOn100, splitCount);
      expect(fx.getActiveSplitsView()[0]!.bright).toBe(true);

      // Post-reset immediately re-arms bright === true
      fx.reset();
      fx.triggerSplitterRupture(260, 300, 16, flashOn100, splitCount);
      expect(fx.getActiveSplitsView()[0]!.bright).toBe(true);
    }
  });

  it('3. [R44-J3 Part A · P1] Pool 3 (Volatile Detonation with & without heat spike): 1st trigger full-bright, <340ms repeats throttled (coreAlpha=0, ΔL<0.09 incl. 1.32x dark backing), post-expiry drain & reset() re-arm', () => {
    for (const heatAdded of [0, 12] as const) {
      const fx = new HordeSpecialFxController();

      // 1st trigger: full-bright
      fx.triggerVolatileDetonation(250, 380, 16, flashOn100, heatAdded);
      const first = fx.getActiveVolatileDetonationsView()[0]!;
      expect(first.bright).toBe(true);
      expect(first.coreAlpha).toBeGreaterThan(0.4);
      assertFullBrightContrast(`volatile(heat=${heatAdded})#1.ring`, first.ringColor, first.alpha);
      if (heatAdded > 0) {
        assertFullBrightContrast(`volatile(heat=${heatAdded})#1.heatRing`, first.heatRingColor, first.heatAlpha);
      }

      // Rapid repeat at +100ms (Flash-ON 100%)
      fx.update(100, flashOn100);
      fx.triggerVolatileDetonation(290, 400, 16, flashOn100, heatAdded);
      const repeat100 = fx.getActiveVolatileDetonationsView().find((v) => v.x === 290)!;
      expect(repeat100.bright).toBe(false);
      expect(repeat100.coreAlpha).toBe(0);
      expect(repeat100.ringColor).toBe(VOLATILE_DETONATE_NON_FLASH_RING_COLOR);
      expect(repeat100.heatRingColor).toBe(VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR);
      expect(repeat100.alpha).toBeGreaterThan(0.1);
      expect(repeat100.alpha).toBeLessThanOrEqual(0.14 + 1e-9);
      assertThrottledDeltaL(`volatile(heat=${heatAdded})#2.ring`, repeat100.ringColor, repeat100.alpha, 1.32);
      if (heatAdded > 0) {
        // [R86-F3] Throttled (!bright) volatile detonation suppresses secondary heat ring (single outer ring amortized cross-pool by drawHordeSpecialFx)
        expect(repeat100.heatAlpha).toBe(0);
        assertThrottledDeltaL(
          `volatile(heat=${heatAdded})#2.heatRing`,
          repeat100.heatRingColor,
          repeat100.heatAlpha,
          1.32,
        );
        // Radial shards render heatRingColor @ det.alpha over 1.32x dark backing
        assertThrottledDeltaL(
          `volatile(heat=${heatAdded})#2.shards`,
          repeat100.heatRingColor,
          repeat100.alpha,
          1.32,
        );
      } else {
        expect(repeat100.heatAlpha).toBe(0);
      }

      // Rapid repeat at +200ms (Flash-OFF) also throttled
      fx.update(100, flashOn100);
      fx.triggerVolatileDetonation(330, 420, 16, flashOff, heatAdded);
      const repeat200 = fx.getActiveVolatileDetonationsView().find((v) => v.x === 330)!;
      expect(repeat200.bright).toBe(false);
      expect(repeat200.coreAlpha).toBe(0);
      expect(repeat200.alpha).toBeLessThanOrEqual(0.24 + 1e-9);
      assertThrottledDeltaL(`volatile(heat=${heatAdded})#3.ring`, repeat200.ringColor, repeat200.alpha, 1.32);

      // Advance remaining 140ms (total 340ms) -> re-arms bright === true
      fx.update(140, flashOn100);
      fx.triggerVolatileDetonation(370, 380, 16, flashOn100, heatAdded);
      const rearmed = fx.getActiveVolatileDetonationsView().find((v) => v.x === 370)!;
      expect(rearmed.bright).toBe(true);
      expect(rearmed.coreAlpha).toBeGreaterThan(0.4);

      // Post-expiry idle drain (320ms expiry + 20ms idle update while !isActive())
      fx.reset();
      fx.triggerVolatileDetonation(250, 380, 16, flashOn100, heatAdded);
      fx.update(VOLATILE_DETONATE_LIFE_MS, flashOn100);
      expect(fx.isActive()).toBe(false);
      fx.update(20, flashOn100);
      fx.triggerVolatileDetonation(260, 380, 16, flashOn100, heatAdded);
      expect(fx.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);

      // Post-reset immediately re-arms bright === true
      fx.reset();
      fx.triggerVolatileDetonation(270, 380, 16, flashOn100, heatAdded);
      expect(fx.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);
    }
  });

  it('4. [R44-J3 Part A · P1] Pool 4 (Enrage Ignition) + Per-Pool Independence + Sustained 10Hz Cadence (<= 2.94 Hz bright rate)', () => {
    const fx = new HordeSpecialFxController();

    // 1st trigger: full-bright
    fx.triggerEnrageIgnition(270, 360, 18, flashOn100);
    const first = fx.getActiveEnrageIgnitionsView()[0]!;
    expect(first.bright).toBe(true);
    expect(first.coreAlpha).toBeGreaterThan(0.4);
    assertFullBrightContrast('enrage#1.ring', first.ringColor, first.alpha);
    assertFullBrightContrast('enrage#1.spark', first.sparkColor, first.alpha);

    // Rapid repeats at +100ms & +200ms
    fx.update(100, flashOn100);
    fx.triggerEnrageIgnition(300, 360, 18, flashOn100);
    const repeat100 = fx.getActiveEnrageIgnitionsView().find((e) => e.x === 300)!;
    expect(repeat100.bright).toBe(false);
    expect(repeat100.coreAlpha).toBe(0);
    expect(repeat100.ringColor).toBe(ENRAGE_IGNITION_NON_FLASH_RING_COLOR);
    expect(repeat100.sparkColor).toBe(ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR);
    expect(repeat100.alpha).toBeGreaterThan(0.1);
    expect(repeat100.alpha).toBeLessThanOrEqual(0.14 + 1e-9);
    assertThrottledDeltaL('enrage#2@100ms.ring', repeat100.ringColor, repeat100.alpha);
    assertThrottledDeltaL('enrage#2@100ms.spark', repeat100.sparkColor, repeat100.alpha);

    fx.update(100, flashOn100);
    fx.triggerEnrageIgnition(330, 360, 18, flashOff);
    const repeat200 = fx.getActiveEnrageIgnitionsView().find((e) => e.x === 330)!;
    expect(repeat200.bright).toBe(false);
    expect(repeat200.coreAlpha).toBe(0);
    expect(repeat200.alpha).toBeLessThanOrEqual(0.24 + 1e-9);
    assertThrottledDeltaL('enrage#3@200ms.ring', repeat200.ringColor, repeat200.alpha);

    // Advance remaining 140ms (total 340ms) -> re-arms bright === true
    fx.update(140, flashOn100);
    fx.triggerEnrageIgnition(360, 360, 18, flashOn100);
    const rearmed = fx.getActiveEnrageIgnitionsView().find((e) => e.x === 360)!;
    expect(rearmed.bright).toBe(true);
    expect(rearmed.coreAlpha).toBeGreaterThan(0.4);

    // Per-pool independence: firing all 4 pools on the same frame after reset() makes ALL 4 bright === true
    fx.reset();
    fx.triggerSpitterAttack(200, 180, 270, 820, flashOn100, 'heat');
    fx.triggerSplitterRupture(240, 320, 16, flashOn100, 3);
    fx.triggerVolatileDetonation(280, 380, 16, flashOn100, 12);
    fx.triggerEnrageIgnition(310, 410, 18, flashOn100);
    expect(fx.getActiveSpitsView()[0]!.bright).toBe(true);
    expect(fx.getActiveSplitsView()[0]!.bright).toBe(true);
    expect(fx.getActiveVolatileDetonationsView()[0]!.bright).toBe(true);
    expect(fx.getActiveEnrageIgnitionsView()[0]!.bright).toBe(true);

    // Sustained 10 Hz cadence (every 100ms for 3000ms) across all 4 pools simultaneously:
    // Bright emissions MUST stay <= 2.94 Hz (spacing >= 340ms) and every throttled emission obeys ΔL < 0.09
    fx.reset();
    const brightTimes: Record<'spit' | 'split' | 'volatile' | 'enrage', number[]> = {
      spit: [],
      split: [],
      volatile: [],
      enrage: [],
    };
    for (let t = 0; t < 3000; t += 100) {
      if (t > 0) {
        fx.update(100, flashOn100);
      }
      const tag = 100 + t;
      fx.triggerSpitterAttack(tag, 180, 270, 820, flashOn100, t % 200 === 0 ? 'acid' : 'heat');
      fx.triggerSplitterRupture(tag, 320, 16, flashOn100, 3);
      fx.triggerVolatileDetonation(tag, 380, 16, flashOn100, 10);
      fx.triggerEnrageIgnition(tag, 410, 18, flashOn100);

      const sp = fx.getActiveSpitsView().find((b) => b.sourceX === tag)!;
      const sl = fx.getActiveSplitsView().find((b) => b.x === tag)!;
      const vo = fx.getActiveVolatileDetonationsView().find((b) => b.x === tag)!;
      const en = fx.getActiveEnrageIgnitionsView().find((b) => b.x === tag)!;

      if (sp.bright) brightTimes.spit.push(t);
      else {
        expect(sp.coreAlpha).toBe(0);
        assertThrottledDeltaL(`10Hz.spit@${t}ms`, sp.boltColor, sp.trailAlpha, 0.72);
      }
      if (sl.bright) brightTimes.split.push(t);
      else {
        expect(sl.coreAlpha).toBe(0);
        assertThrottledDeltaL(`10Hz.split@${t}ms`, sl.ringColor, sl.alpha);
      }
      if (vo.bright) brightTimes.volatile.push(t);
      else {
        expect(vo.coreAlpha).toBe(0);
        assertThrottledDeltaL(`10Hz.volatile@${t}ms`, vo.ringColor, vo.alpha, 1.32);
        assertThrottledDeltaL(`10Hz.volatileHeat@${t}ms`, vo.heatRingColor, vo.heatAlpha, 1.32);
      }
      if (en.bright) brightTimes.enrage.push(t);
      else {
        expect(en.coreAlpha).toBe(0);
        assertThrottledDeltaL(`10Hz.enrage@${t}ms`, en.ringColor, en.alpha);
      }
    }

    for (const pool of ['spit', 'split', 'volatile', 'enrage'] as const) {
      const times = brightTimes[pool];
      expect(times.length, `${pool} bright count in 3s`).toBeGreaterThanOrEqual(7);
      expect(times.length / 3, `${pool} bright rate <= 2.94 Hz`).toBeLessThanOrEqual(2.94 + 1e-6);
      for (let i = 1; i < times.length; i += 1) {
        expect(
          times[i]! - times[i - 1]!,
          `${pool} consecutive bright interval >= 340ms`,
        ).toBeGreaterThanOrEqual(HORDE_BRIGHT_COOLDOWN_MS);
      }
    }
  });

  it('5. [R44-J6 Part A · P2] fillVolatileCoreVisualTone clears CR >= 3.10:1 (float & 8-bit) and zero 8-bit monotonicity inversions across 8 Flash tiers × 5 surfaces × {bare, 1x, 2x Bulwark aura} (trough & peak + 3000ms sweep)', () => {
    const auraPeriodMs = 1000 / BULWARK_AURA_PULSE_HZ;
    const auraKeyPhases = [
      { label: 'aura-trough', ms: auraPeriodMs * 0.75 },
      { label: 'aura-peak', ms: auraPeriodMs * 0.25 },
    ] as const;

    const volPeriodMs = 1000 / VOLATILE_CORE_PULSE_HZ;
    const volKeyPhases = [
      { label: 'vol-trough', ms: volPeriodMs * 0.75 },
      { label: 'vol-mid', ms: 0 },
      { label: 'vol-peak', ms: volPeriodMs * 0.25 },
    ] as const;

    // Scratch default matches Flash-OFF base (0.84) and peak cap remains 0.94
    const scratch = createVolatileCoreToneScratch();
    const initialSnap = { ...scratch };
    const offTone = { ...fillVolatileCoreVisualTone(scratch, false, 0, volKeyPhases[0].ms) };
    expect(offTone).toEqual(initialSnap);
    expect(offTone.outerAlpha).toBeCloseTo(0.84, 6);
    const peakTone = { ...fillVolatileCoreVisualTone(scratch, true, 1.0, volKeyPhases[2].ms) };
    expect(peakTone.outerAlpha).toBeCloseTo(0.94, 6);

    // Channel-wise strict increase (no shared-channel rounding traps) and zero glare spike (< 0xfde047)
    const [r0, g0, b0] = unpackHex(offTone.outerColor);
    const [r1, g1, b1] = unpackHex(peakTone.outerColor);
    expect(r0).toBeLessThan(r1);
    expect(g0).toBeLessThan(g1);
    expect(b0).toBeLessThan(b1);
    expect(rgbLum(unpackHex(peakTone.outerColor))).toBeLessThan(rgbLum(unpackHex(0xfde047)));

    // Full cross-phase matrix: 2 aura phases × 3 volatile phases × 5 surfaces × 3 Bulwark layers × 8 Flash tiers
    const auraScratches = FLASH_TIERS_8.map(() => createBulwarkAuraToneScratch());
    const volScratches = FLASH_TIERS_8.map(() => createVolatileCoreToneScratch());

    for (const auraPhase of auraKeyPhases) {
      const auraTones = FLASH_TIERS_8.map((tier, idx) =>
        fillBulwarkAuraVisualTone(
          auraScratches[idx]!,
          tier.flashEnabled,
          tier.flashIntensity,
          auraPhase.ms,
        ),
      );
      for (const volPhase of volKeyPhases) {
        const volTones = FLASH_TIERS_8.map((tier, idx) =>
          fillVolatileCoreVisualTone(
            volScratches[idx]!,
            tier.flashEnabled,
            tier.flashIntensity,
            volPhase.ms,
          ),
        );

        for (const surf of SURFACES_5) {
          for (const layer of AURA_LAYERS) {
            let prevF = -1;
            let prev8 = -1;
            let prevTier = '';

            for (let i = 0; i < FLASH_TIERS_8.length; i += 1) {
              const tier = FLASH_TIERS_8[i]!;
              const aura = auraTones[i]!;
              const vol = volTones[i]!;
              const bg = resolveAuraBg(surf.hex, aura, layer.count);
              const fg = unpackHex(vol.outerColor);

              const outF = blendFloat(fg, vol.outerAlpha, bg.f);
              const out8 = blend8Bit(fg, vol.outerAlpha, bg.b8);
              const lOutF = rgbLum(outF);
              const lBgF = rgbLum(bg.f);
              const lOut8 = rgbLum(out8);
              const lBg8 = rgbLum(bg.b8);
              const crF = contrastRatio(lOutF, lBgF);
              const cr8 = contrastRatio(lOut8, lBg8);

              expect(
                crF,
                `volatileCore.outer [${tier.label}] ${volPhase.label} over ${surf.label} + ${layer.label} (${auraPhase.label}): float CR=${crF.toFixed(4)} >= ${MIN_VOLATILE_CR}`,
              ).toBeGreaterThanOrEqual(MIN_VOLATILE_CR);
              expect(
                cr8,
                `volatileCore.outer [${tier.label}] ${volPhase.label} over ${surf.label} + ${layer.label} (${auraPhase.label}): 8-bit CR=${cr8.toFixed(4)} >= ${MIN_VOLATILE_CR}`,
              ).toBeGreaterThanOrEqual(MIN_VOLATILE_CR);

              if (prevF >= 0) {
                expect(
                  lOutF,
                  `volatileCore.outer ${volPhase.label} over ${surf.label} + ${layer.label} (${auraPhase.label}, float) ${prevTier}->${tier.label}: ${lOutF.toFixed(6)} >= ${prevF.toFixed(6)}`,
                ).toBeGreaterThanOrEqual(prevF - 1e-12);
                expect(
                  lOut8,
                  `volatileCore.outer ${volPhase.label} over ${surf.label} + ${layer.label} (${auraPhase.label}, 8-bit) ${prevTier}->${tier.label}: ${lOut8.toFixed(6)} >= ${prev8.toFixed(6)}`,
                ).toBeGreaterThanOrEqual(prev8 - 1e-12);
              }
              prevF = lOutF;
              prev8 = lOut8;
              prevTier = tier.label;
            }
          }
        }
      }
    }

    // Live 3000ms simultaneous sweep (same clock drives 1.35Hz Bulwark aura & 1.80Hz Volatile core)
    for (let t = 0; t <= 3000; t += 23) {
      const auraTones = FLASH_TIERS_8.map((tier, idx) =>
        fillBulwarkAuraVisualTone(auraScratches[idx]!, tier.flashEnabled, tier.flashIntensity, t),
      );
      const volTones = FLASH_TIERS_8.map((tier, idx) =>
        fillVolatileCoreVisualTone(volScratches[idx]!, tier.flashEnabled, tier.flashIntensity, t),
      );
      for (const surf of SURFACES_5) {
        for (const layer of AURA_LAYERS) {
          let prev8 = -1;
          for (let i = 0; i < FLASH_TIERS_8.length; i += 1) {
            const bg = resolveAuraBg(surf.hex, auraTones[i]!, layer.count);
            const fg = unpackHex(volTones[i]!.outerColor);
            const out8 = blend8Bit(fg, volTones[i]!.outerAlpha, bg.b8);
            const lOut8 = rgbLum(out8);
            const cr8 = contrastRatio(lOut8, rgbLum(bg.b8));
            expect(cr8, `sweep@${t}ms ${surf.label} ${layer.label} tier=${FLASH_TIERS_8[i]!.label}`).toBeGreaterThanOrEqual(
              MIN_VOLATILE_CR,
            );
            if (prev8 >= 0) {
              expect(lOut8, `sweep@${t}ms 8-bit monotonic`).toBeGreaterThanOrEqual(prev8 - 1e-12);
            }
            prev8 = lOut8;
          }
        }
      }
    }
  });

  it('6. Zero-GC slot/view identity reuse across rapid 60Hz multi-pool updates, NaN/Inf dt safety, determinism, and hygiene redlines', () => {
    const fx = new HordeSpecialFxController();
    const spitViewRef = fx.getActiveSpitsView();
    const splitViewRef = fx.getActiveSplitsView();
    const volViewRef = fx.getActiveVolatileDetonationsView();
    const enrViewRef = fx.getActiveEnrageIgnitionsView();

    const seenSpits = new Set<object>();
    const seenSplits = new Set<object>();
    const seenVols = new Set<object>();
    const seenEnrs = new Set<object>();

    // Run 120 rapid 60Hz frames triggering all 4 pools continuously + toggling accessibility
    for (let frame = 0; frame < 120; frame += 1) {
      const a11y = FLASH_TIERS_8[frame % FLASH_TIERS_8.length]!.a11y;
      fx.triggerSpitterAttack(150 + (frame % 200), 180, 270, 820, a11y, frame % 2 === 0 ? 'acid' : 'heat');
      fx.triggerSplitterRupture(180 + (frame % 180), 320, 16, a11y, frame % 2 === 0 ? 2 : 3);
      fx.triggerVolatileDetonation(200 + (frame % 160), 380, 16, a11y, frame % 3 === 0 ? 12 : 0);
      fx.triggerEnrageIgnition(220 + (frame % 140), 400, 18, a11y);

      fx.update(16.67, a11y);
      fx.syncAccessibility(FLASH_TIERS_8[(frame + 3) % FLASH_TIERS_8.length]!.a11y);

      // View array references never reallocate
      expect(fx.getActiveSpitsView()).toBe(spitViewRef);
      expect(fx.getActiveSplitsView()).toBe(splitViewRef);
      expect(fx.getActiveVolatileDetonationsView()).toBe(volViewRef);
      expect(fx.getActiveEnrageIgnitionsView()).toBe(enrViewRef);

      for (const s of spitViewRef) seenSpits.add(s);
      for (const s of splitViewRef) seenSplits.add(s);
      for (const s of volViewRef) seenVols.add(s);
      for (const s of enrViewRef) seenEnrs.add(s);
    }

    // Total unique slot object identities across 120 frames NEVER exceeds fixed preallocated pool capacities
    expect(seenSpits.size).toBeLessThanOrEqual(MAX_ACID_SPIT_BOLTS);
    expect(seenSplits.size).toBeLessThanOrEqual(MAX_SPLIT_POD_BURSTS);
    expect(seenVols.size).toBeLessThanOrEqual(MAX_VOLATILE_DETONATIONS);
    expect(seenEnrs.size).toBeLessThanOrEqual(MAX_ENRAGE_IGNITIONS);

    // Invalid dtMs (NaN / -Infinity / Infinity / negative) never corrupts cooldowns
    fx.reset();
    fx.triggerEnrageIgnition(270, 360, 18, flashOn100);
    fx.update(Number.NaN, flashOn100);
    fx.update(Number.POSITIVE_INFINITY, flashOn100);
    fx.update(Number.NEGATIVE_INFINITY, flashOn100);
    fx.update(-500, flashOn100);
    fx.triggerEnrageIgnition(290, 360, 18, flashOn100);
    expect(fx.getActiveEnrageIgnitionsView().find((e) => e.x === 290)!.bright).toBe(false);

    // Bit-exact determinism across two independent rapid-burst sequences
    const runSequence = () => {
      const c = new HordeSpecialFxController();
      for (let i = 0; i < 8; i += 1) {
        c.triggerSpitterAttack(160 + i * 20, 180, 270, 820, flashOn100, i % 2 === 0 ? 'acid' : 'heat');
        c.triggerSplitterRupture(200 + i * 15, 320, 16, flashOn100, 3);
        c.triggerVolatileDetonation(240 + i * 15, 380, 16, flashOn100, 10);
        c.triggerEnrageIgnition(260 + i * 15, 400, 18, flashOn100);
        c.update(90, flashOn100);
      }
      return {
        spits: c.getActiveSpitsView().map((x) => ({ ...x })),
        splits: c.getActiveSplitsView().map((x) => ({ ...x })),
        volatiles: c.getActiveVolatileDetonationsView().map((x) => ({ ...x })),
        enrages: c.getActiveEnrageIgnitionsView().map((x) => ({ ...x })),
      };
    };
    expect(runSequence()).toEqual(runSequence());

    // Source hygiene redlines in src/render/hordeSpecialFx.ts
    const src = readFileSync(resolve(process.cwd(), 'src/render/hordeSpecialFx.ts'), 'utf8');
    expect(src.match(/\b[Ww]ave\b|zombie|僵尸|丧尸/g)).toBeNull();
    expect(src.match(/@ts-ignore|eslint-disable|console\.\w+|Math\.random/g)).toBeNull();
    expect(src.match(/:\s*any\b|\bas\s+any\b/g)).toBeNull();
  });

  it('7. [R20-AUD-4] clamps dtMs and guards clockMs overflow so WCAG 2.1 3/s sliding-window & 340ms bright cooldown stay enforced', () => {
    const fx = new HordeSpecialFxController();
    fx.update(1e308, flashOn100);
    fx.update(1e308, flashOn100);

    // 4 staggered bursts spaced 50ms apart (20Hz): only 1st may open bright, 2nd..4th MUST be throttled
    fx.triggerSpitterAttack(200, 300, 270, 820, flashOn100);
    fx.update(50, flashOn100);
    fx.triggerSplitterRupture(200, 300, 16, flashOn100);
    fx.update(50, flashOn100);
    fx.triggerVolatileDetonation(220, 320, 16, flashOn100);
    fx.update(50, flashOn100);
    fx.triggerEnrageIgnition(240, 340, 18, flashOn100);

    expect(fx.getActiveSpitsView()[0]?.bright).toBe(true);
    expect(fx.getActiveSplitsView()[0]?.bright, '[R20-AUD-4] split @ +50ms must be throttled').toBe(false);
    expect(fx.getActiveVolatileDetonationsView()[0]?.bright, '[R20-AUD-4] volatile @ +100ms must be throttled').toBe(false);
    expect(fx.getActiveEnrageIgnitionsView()[0]?.bright, '[R20-AUD-4] enrage @ +150ms must be throttled').toBe(false);
  });
});
