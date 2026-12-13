import { describe, expect, it } from 'vitest';
import {
  ASHLING_DEBUT_PLATE_BASE_Y,
  ASHLING_DEBUT_PLATE_HEIGHT,
  AshlingDebutBannerController,
  drawAshlingDebutBannerPlate,
  type AshlingDebutBannerViewState,
  type AshlingDebutGraphicsLike,
} from '../src/render/ashlingDebut.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import { DamageNumberPool } from '../src/render/damageNumbers.ts';
import {
  ACID_SPIT_TRAVEL_MS,
  HordeSpecialFxController,
  createBulwarkAuraToneScratch,
  createEnragedVisualToneScratch,
  createVolatileCoreToneScratch,
  fillBulwarkAuraVisualTone,
  fillEnragedVisualTone,
  fillVolatileCoreVisualTone,
} from '../src/render/hordeSpecialFx.ts';

// ---------------------------------------------------------------------------
// Helpers: Color / Luminance Math & Minimal Debut Graphics Spy
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2]);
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

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

class DebutRectSpy implements AshlingDebutGraphicsLike {
  public readonly rects: RecordedRect[] = [];
  private color = 0;
  private alpha = 1;

  public fillStyle(color: number, alpha = 1): this {
    this.color = color;
    this.alpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({ x, y, w, h, color: this.color, alpha: this.alpha });
    return this;
  }
}

const FLASH_ON_100: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: true,
  flashIntensity: 1,
  reducedMotion: false,
};

const FLASH_OFF: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: false,
  flashIntensity: 0,
  reducedMotion: false,
};

const REDUCED_MOTION_FLASH_ON: AccessibilitySettings = {
  ...DEFAULT_ACCESSIBILITY,
  flashEnabled: true,
  flashIntensity: 1,
  reducedMotion: true,
};

// ---------------------------------------------------------------------------
// R117-1 [P0]: WCAG 2.1 SC 2.3.1 >3 Hz Strobe & 11ms Flash-Pair Bypass
// ---------------------------------------------------------------------------

describe('[R117-1 · P0] HordeSpecialFxController blocks <340ms impactBright after external burst and counts external bursts in 1000ms 3-onset window', () => {
  it('blocks 11ms back-to-back impactBright after notifyExternalBrightBurst during active cooldown and caps <= 3 bright onsets in 1000ms', () => {
    const fx = new HordeSpecialFxController();

    // t = 0ms: Bright Flash #1 (heat spit launch)
    fx.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, 'heat');
    const bolt = fx.getActiveSpitsView()[0]!;
    expect(bolt.bright, 'Launch #1 at t=0ms opens bright').toBe(true);

    // t = 160ms: External Bright Flash #2 while globalBrightCooldownMs = 180 > 0
    fx.update(160, FLASH_ON_100);
    fx.notifyExternalBrightBurst(340);

    // t = 171ms (11ms after External Flash #2!): travelProgress reaches 0.9 -> MUST NOT open impactBright!
    const impactTriggerMs = ACID_SPIT_TRAVEL_MS * 0.9;
    fx.update(impactTriggerMs - 160, FLASH_ON_100);
    const boltAtImpact = fx.getActiveSpitsView()[0]!;
    expect(boltAtImpact.impactBright, '11ms after external burst must NOT promote impactBright').toBe(false);
    expect(boltAtImpact.impactAlpha, 'throttled impactAlpha <= 0.14').toBeLessThanOrEqual(0.14 + 1e-6);

    // t = 500ms (+340ms after External Flash #2): External Bright Flash #3 -> 3 onsets in [0, 500ms]
    fx.update(500 - impactTriggerMs, FLASH_ON_100);
    fx.notifyExternalBrightBurst(340);

    // t = 840ms (+340ms after External Flash #3, still inside 1000ms window of t=0): 4th onset MUST be blocked!
    fx.update(340, FLASH_ON_100);
    fx.triggerVolatileDetonation(270, 380, 16, FLASH_ON_100, 12);
    const vol4 = fx.getActiveVolatileDetonationsView()[0]!;
    expect(vol4.bright, '4th bright onset inside 1000ms window must be blocked (<= 3.0 Hz)').toBe(false);
  });

  it('preserves R72 unblocked impactBright when no external burst intervenes, and preserves/clears external lock on reset(preserveCooldown)', () => {
    // Positive control: no external burst -> impactBright still opens at t=171ms
    const fx = new HordeSpecialFxController();
    fx.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, 'acid');
    fx.update(ACID_SPIT_TRAVEL_MS * 0.9, FLASH_ON_100);
    expect(fx.getActiveSpitsView()[0]!.impactBright, 'unblocked impactBright opens normally').toBe(true);

    // reset(true) preserves externalBrightCooldownMs; reset(false) clears it
    const fx2 = new HordeSpecialFxController();
    fx2.notifyExternalBrightBurst(340);
    fx2.reset(true);
    expect(fx2.hasActiveBrightCooldown(), 'reset(true) preserves external bright lock').toBe(true);
    fx2.triggerSpitterAttack(200, 180, 270, 820, FLASH_ON_100, 'acid');
    fx2.update(ACID_SPIT_TRAVEL_MS * 0.9, FLASH_ON_100);
    expect(fx2.getActiveSpitsView()[0]!.impactBright, 'reset(true) still blocks <340ms impactBright').toBe(false);
    fx2.reset(false);
    expect(fx2.hasActiveBrightCooldown(), 'reset(false) clears external bright lock').toBe(false);
  });
});

// ---------------------------------------------------------------------------
// R117-2 [P1]: reducedMotion & Non-Boolean flashEnabled Leak in hordeSpecialFx.ts
// ---------------------------------------------------------------------------

describe('[R117-2 · P1] hordeSpecialFx.ts suppresses flash under reducedMotion=true and non-boolean flashEnabled', () => {
  it('matches Flash-OFF bit-for-bit across all 4 HordeSpecialFxController pools under reducedMotion=true and truthy non-boolean flashEnabled', () => {
    const badBoolA11y = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: 'false' as unknown as boolean,
      flashIntensity: 1,
      reducedMotion: false,
    };

    const runAllPools = (a11y: AccessibilitySettings) => {
      const fx = new HordeSpecialFxController();
      fx.triggerSpitterAttack(200, 180, 270, 820, a11y, 'acid');
      fx.update(340, a11y);
      fx.triggerSpitterAttack(220, 180, 270, 820, a11y, 'heat');
      fx.update(340, a11y);
      fx.triggerSplitterRupture(240, 320, 16, a11y, 3);
      fx.update(340, a11y);
      fx.triggerVolatileDetonation(270, 380, 16, a11y, 12);
      fx.update(340, a11y);
      fx.triggerEnrageIgnition(300, 420, 18, a11y);

      const fxFresh = new HordeSpecialFxController();
      fxFresh.triggerSpitterAttack(200, 180, 270, 820, a11y, 'acid');
      const acid = { ...fxFresh.getActiveSpitsView()[0]! };
      fxFresh.reset(false);
      fxFresh.triggerSpitterAttack(220, 180, 270, 820, a11y, 'heat');
      const heat = { ...fxFresh.getActiveSpitsView()[0]! };
      fxFresh.reset(false);
      fxFresh.triggerSplitterRupture(240, 320, 16, a11y, 3);
      const split = { ...fxFresh.getActiveSplitsView()[0]! };
      fxFresh.reset(false);
      fxFresh.triggerVolatileDetonation(270, 380, 16, a11y, 12);
      const vol = { ...fxFresh.getActiveVolatileDetonationsView()[0]! };
      fxFresh.reset(false);
      fxFresh.triggerEnrageIgnition(300, 420, 18, a11y);
      const enrage = { ...fxFresh.getActiveEnrageIgnitionsView()[0]! };
      return { acid, heat, split, vol, enrage };
    };

    const refOff = runAllPools(FLASH_OFF);
    const refOn = runAllPools(FLASH_ON_100);
    const resRm = runAllPools(REDUCED_MOTION_FLASH_ON);
    const resBadBool = runAllPools(badBoolA11y);

    // Non-vacuous check: Flash-ON actually differs from Flash-OFF
    expect(refOn.acid.coreAlpha).toBeGreaterThan(0);
    expect(refOff.acid.coreAlpha).toBe(0);
    expect(refOn.vol.coreAlpha).toBeGreaterThan(0);
    expect(refOff.vol.coreAlpha).toBe(0);

    // reducedMotion=true and truthy non-boolean flashEnabled must match Flash-OFF bit-for-bit
    expect(resRm, 'reducedMotion=true suppresses all 4 horde FX pools to Flash-OFF').toEqual(refOff);
    expect(resBadBool, 'non-boolean flashEnabled fails closed to Flash-OFF').toEqual(refOff);

    // Standalone tone helpers reject truthy non-boolean flashVisible ('false')
    const truthyNonBool = 'false' as unknown as boolean;
    expect(fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), truthyNonBool, 1, 250)).toEqual(
      fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 1, 250),
    );
    expect(fillVolatileCoreVisualTone(createVolatileCoreToneScratch(), truthyNonBool, 1, 250)).toEqual(
      fillVolatileCoreVisualTone(createVolatileCoreToneScratch(), false, 1, 250),
    );
    expect(fillEnragedVisualTone(createEnragedVisualToneScratch(), truthyNonBool, 1, 250)).toEqual(
      fillEnragedVisualTone(createEnragedVisualToneScratch(), false, 1, 250),
    );
  });
});

// ---------------------------------------------------------------------------
// R117-4 [P1]: DamageNumberPool.syncTargetPositions & Exclusion Setters 1e308 Guard
// ---------------------------------------------------------------------------

describe('[R117-4 · P1] DamageNumberPool guards syncTargetPositions and exclusion setters against 1e308 overflow / NaN poisoning', () => {
  it('ignores |coord| > 1_000_000 in syncTargetPositions without NaN poisoning and fails closed on 1e308 exclusion setters', () => {
    const pool = new DamageNumberPool();
    pool.spawn({
      targetId: 't1',
      x: 200,
      y: 300,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: 200,
      entityY: 300,
      entityRadius: 16,
    });

    const before = { ...pool.getActiveView()[0]! };
    expect(Number.isFinite(before.x) && Number.isFinite(before.y)).toBe(true);

    // Two alternating ±1e308 target lookups must NEVER overflow dx to ±Infinity -> NaN
    pool.syncTargetPositions(() => ({ x: 1e308, y: -1e308 }));
    pool.syncTargetPositions(() => ({ x: -1e308, y: 1e308 }));

    const after = pool.getActiveView()[0]!;
    expect(Number.isFinite(after.x), 'slot.x remains finite after ±1e308 sync').toBe(true);
    expect(Number.isFinite(after.y), 'slot.y remains finite after ±1e308 sync').toBe(true);
    expect(Number.isFinite(after.originX), 'slot.originX remains finite').toBe(true);
    expect(Number.isFinite(after.originY), 'slot.originY remains finite').toBe(true);
    expect(Math.abs(after.x), 'slot.x never jumps to 1e308').toBeLessThanOrEqual(1_000_000);
    expect(Math.abs(after.y), 'slot.y never jumps to 1e308').toBeLessThanOrEqual(1_000_000);

    // Exclusion setters reject ±1e308 fail-closed without poisoning internal state
    pool.setCorridorExclusion(-1e308, 1e308, 1e308);
    pool.setBossSilhouetteExclusion(1e308, -1e308, 1e308);
    pool.setNonBossFlippedBarExclusions([-1e308, 1e308, -1e308, 1e308], 1);

    const internals = pool as unknown as {
      corridorActive: boolean;
      bossSilhouetteActive: boolean;
      nonBossFlippedBarCount: number;
    };
    expect(internals.corridorActive, '1e308 corridor exclusion fails closed').toBe(false);
    expect(internals.bossSilhouetteActive, '1e308 boss silhouette exclusion fails closed').toBe(false);
    expect(internals.nonBossFlippedBarCount, '1e308 flipped bar rect rejected').toBe(0);

    // Positive control: normal finite target sync still tracks cleanly
    pool.syncTargetPositions(() => ({ x: 240, y: 320 }));
    const moved = pool.getActiveView()[0]!;
    expect(moved.x).toBeGreaterThan(before.x);
  });
});

// ---------------------------------------------------------------------------
// R117-5 [P2]: ashlingDebut.ts Unchecked boxY / >65536 Fast-Batch Tear / update(1e308)
// ---------------------------------------------------------------------------

describe('[R117-5 · P2] ashlingDebut.ts bounds boxY under reducedMotion, keeps fillRect <= 65000, and fails closed on update(1e308)', () => {
  it('fails closed on extreme slideOffsetY under reducedMotion, bounds worldWidth/plateY <= 65000, and ignores 1e308 dtMs', () => {
    const baseView: AshlingDebutBannerViewState = {
      active: true,
      alpha: 1,
      slideOffsetY: 0,
      ashlingId: 'slag-aegis',
      title: '危险灰者·熔渣护盾',
      cue: '破盾后速杀',
      accentHex: 0x67e8f9,
      steadyAccentHex: 0x5ea3cc,
      plateY: ASHLING_DEBUT_PLATE_BASE_Y,
      plateHeight: ASHLING_DEBUT_PLATE_HEIGHT,
    };

    // 1. Extreme slideOffsetY under reducedMotion=true must NOT emit boxY=10_000_074
    const spyRmSlide = new DebutRectSpy();
    drawAshlingDebutBannerPlate(
      spyRmSlide,
      { ...baseView, slideOffsetY: -1e7 },
      540,
      true,
      1,
      true,
    );
    expect(spyRmSlide.rects.length, 'extreme slideOffsetY under reducedMotion emits 0 rects').toBe(0);

    // 2. worldWidth=70_000 falls back to 540 (<= 65_536 Fast-Batch safe) and plateY=70_000 fails closed (0 rects)
    const spyWideW = new DebutRectSpy();
    drawAshlingDebutBannerPlate(spyWideW, baseView, 70_000, false, 0);
    expect(spyWideW.rects.length).toBeGreaterThanOrEqual(5);
    for (const r of spyWideW.rects) {
      expect(r.x + r.w, 'worldWidth=70_000 fallback rect stays <= 65_000').toBeLessThanOrEqual(65_000);
    }

    const spyBigY = new DebutRectSpy();
    drawAshlingDebutBannerPlate(spyBigY, { ...baseView, plateY: 70_000 }, 540, false, 0);
    expect(spyBigY.rects.length, 'plateY=70_000 (>65000) emits 0 rects').toBe(0);

    // 3. update(1e308) / update(Number.MAX_VALUE) must fail closed without instantaneously dismissing active banner
    const ctrl = new AshlingDebutBannerController();
    expect(ctrl.onTideEntered(6, false)).toBe(true);
    ctrl.update(500);
    expect(ctrl.getViewState().active).toBe(true);
    const alphaBefore = ctrl.getViewState().alpha;

    ctrl.update(1e308);
    ctrl.update(Number.MAX_VALUE);
    expect(ctrl.getViewState().active, 'update(1e308) must NOT dismiss active debut banner').toBe(true);
    expect(ctrl.getViewState().alpha).toBeCloseTo(alphaBefore, 6);
  });
});

// ---------------------------------------------------------------------------
// R117-6 [P2]: 8-Bit Monotonicity Over #bc8025 Hazard & #ff8e4a Burn
// (ACID_SPIT_RAMP_STEPS=24 preserved per hard locks hordeSpecialFx:1196, audit-r39:336, audit-r80:551)
// ---------------------------------------------------------------------------

describe('[R117-6 · P2] fillBulwarkAuraVisualTone rim and ashlingDebut slag-aegis keep 101-step 8-bit monotonicity over #bc8025 and #ff8e4a', () => {
  it('eliminates 8-bit luminance inversions over #bc8025 hazard and #ff8e4a burn while preserving exact 0% and 100% endpoints', () => {
    const hazardRgb = unpackHex(0xbc8025);
    const burnRgb = unpackHex(0xff8e4a);

    // 1. fillBulwarkAuraVisualTone rim (timeMs = 0) over #bc8025 & #ff8e4a
    const auraScratch = createBulwarkAuraToneScratch();
    for (const [label, bg] of [
      ['#bc8025', hazardRgb],
      ['#ff8e4a', burnRgb],
    ] as const) {
      let prevF = -1;
      let prev8 = -1;
      for (let pct = 0; pct <= 100; pct += 1) {
        const tone = fillBulwarkAuraVisualTone(auraScratch, pct > 0, pct / 100, 0);
        const col = unpackHex(tone.rimColor);
        const lumF = rgbLum(blendFloat(col, tone.rimAlpha, bg));
        const lum8 = rgbLum(blend8Bit(col, tone.rimAlpha, bg));
        if (pct > 0) {
          expect(lumF, `bulwark.rim float over ${label} ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prevF - 1e-12);
          expect(lum8, `bulwark.rim 8-bit over ${label} ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prev8 - 1e-12);
        }
        prevF = lumF;
        prev8 = lum8;
      }
    }

    // 2. ashlingDebut slag-aegis (0x5ea3cc -> 0x67e8f9) accent over #bc8025
    const debutView: AshlingDebutBannerViewState = {
      active: true,
      alpha: 1,
      slideOffsetY: 0,
      ashlingId: 'slag-aegis',
      title: '危险灰者·熔渣护盾',
      cue: '破盾后速杀',
      accentHex: 0x67e8f9,
      steadyAccentHex: 0x5ea3cc,
      plateY: ASHLING_DEBUT_PLATE_BASE_Y,
      plateHeight: ASHLING_DEBUT_PLATE_HEIGHT,
    };
    let prevDebutF = -1;
    let prevDebut8 = -1;
    for (let pct = 0; pct <= 100; pct += 1) {
      const spy = new DebutRectSpy();
      drawAshlingDebutBannerPlate(spy, debutView, 540, pct > 0, pct / 100);
      const bar = spy.rects[1]!;
      const col = unpackHex(bar.color);
      const lumF = rgbLum(blendFloat(col, bar.alpha, hazardRgb));
      const lum8 = rgbLum(blend8Bit(col, bar.alpha, hazardRgb));
      if (pct > 0) {
        expect(lumF, `slag-aegis bar float over #bc8025 ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prevDebutF - 1e-12);
        expect(lum8, `slag-aegis bar 8-bit over #bc8025 ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prevDebut8 - 1e-12);
      }
      prevDebutF = lumF;
      prevDebut8 = lum8;
    }
  });
});
