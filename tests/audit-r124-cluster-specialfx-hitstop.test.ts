import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  normalizeFeelConfig,
  type AccessibilitySettings,
  type HitstopConfig,
} from '../src/render/config';
import { HitstopController } from '../src/render/hitstop';
import {
  ACID_SPIT_FLASH_CORE_COLOR,
  ACID_SPIT_NON_FLASH_CORE_COLOR,
  BULWARK_AURA_MAX_FILL_ALPHA,
  BULWARK_AURA_PULSE_HZ,
  ENRAGED_PULSE_HZ,
  HEAT_SPIT_FLASH_CORE_COLOR,
  HEAT_SPIT_NON_FLASH_CORE_COLOR,
  HordeSpecialFxController,
  VOLATILE_CORE_PULSE_HZ,
  createBulwarkAuraToneScratch,
  createEnragedVisualToneScratch,
  createVolatileCoreToneScratch,
  fillBulwarkAuraVisualTone,
  fillEnragedVisualTone,
  fillVolatileCoreVisualTone,
} from '../src/render/hordeSpecialFx';
import { KillClusterer, type KillSample } from '../src/render/killCluster';

type RgbTuple = readonly [number, number, number];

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
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

interface BgSpec {
  readonly label: string;
  readonly bgF: RgbTuple;
  readonly bg8: RgbTuple;
}

const BULWARK_PEAK_FILL_RGB = unpackHex(0x67e8f9);
const BULWARK_PEAK_FILL_ALPHA = BULWARK_AURA_MAX_FILL_ALPHA;

function makeTwoXBulwarkPeak(label: string, baseHex: number): BgSpec {
  const base = unpackHex(baseHex);
  const bgF = blendFloat(
    BULWARK_PEAK_FILL_RGB,
    BULWARK_PEAK_FILL_ALPHA,
    blendFloat(BULWARK_PEAK_FILL_RGB, BULWARK_PEAK_FILL_ALPHA, base),
  );
  const bg8 = blend8Bit(
    BULWARK_PEAK_FILL_RGB,
    BULWARK_PEAK_FILL_ALPHA,
    blend8Bit(BULWARK_PEAK_FILL_RGB, BULWARK_PEAK_FILL_ALPHA, base),
  );
  return { label: `2xBulwarkPeak@${label}`, bgF, bg8 };
}

const AUDIT_BACKGROUNDS: readonly BgSpec[] = [
  { label: '#181c23', bgF: unpackHex(0x181c23), bg8: unpackHex(0x181c23) },
  { label: '#25282f', bgF: unpackHex(0x25282f), bg8: unpackHex(0x25282f) },
  { label: '#2f343e', bgF: unpackHex(0x2f343e), bg8: unpackHex(0x2f343e) },
  { label: '#333845', bgF: unpackHex(0x333845), bg8: unpackHex(0x333845) },
  { label: '#464b56', bgF: unpackHex(0x464b56), bg8: unpackHex(0x464b56) },
  { label: '#4e5460', bgF: unpackHex(0x4e5460), bg8: unpackHex(0x4e5460) },
  { label: '#bc8025', bgF: unpackHex(0xbc8025), bg8: unpackHex(0xbc8025) },
  makeTwoXBulwarkPeak('#181c23', 0x181c23),
  makeTwoXBulwarkPeak('#25282f', 0x25282f),
  makeTwoXBulwarkPeak('#333845', 0x333845),
  makeTwoXBulwarkPeak('#464b56', 0x464b56),
  makeTwoXBulwarkPeak('#4e5460', 0x4e5460),
  makeTwoXBulwarkPeak('#bc8025', 0xbc8025),
];

function assertZeroDrops101(
  label: string,
  sample: (pct: number) => { readonly color: number; readonly alpha: number },
): void {
  for (const bg of AUDIT_BACKGROUNDS) {
    let prevF = -1;
    let prev8 = -1;
    for (let pct = 0; pct <= 100; pct += 1) {
      const { color, alpha } = sample(pct);
      const fg = unpackHex(color);
      const lumF = rgbLum(blendFloat(fg, alpha, bg.bgF));
      const lum8 = rgbLum(blend8Bit(fg, alpha, bg.bg8));
      if (pct > 0) {
        expect(
          lumF,
          `${label} float over ${bg.label} ${pct - 1}%->${pct}%: ${lumF.toFixed(6)} >= ${prevF.toFixed(6)}`,
        ).toBeGreaterThanOrEqual(prevF - 1e-12);
        expect(
          lum8,
          `${label} 8-bit over ${bg.label} ${pct - 1}%->${pct}%: ${lum8.toFixed(6)} >= ${prev8.toFixed(6)}`,
        ).toBeGreaterThanOrEqual(prev8 - 1e-12);
      }
      prevF = lumF;
      prev8 = lum8;
    }
  }
}

function makeKill(overrides: Partial<KillSample> = {}): KillSample {
  return {
    x: 270,
    y: 360,
    radius: 18,
    kind: 'crawler',
    isBoss: false,
    overkillDamage: 20,
    angle: -Math.PI / 2,
    colorHex: 0x52565e,
    ...overrides,
  };
}

describe('[R124-1 · P1] KillClusterer null/primitive sample guards and strict accessibility fail-closed', () => {
  it('1. guards null, undefined, and primitive samples in push() and clusterBatch() without throwing or corrupting counts', () => {
    const kc = new KillClusterer({ maxClusters: 8, clusterRadiusPx: 40 });
    const badSamples: readonly KillSample[] = [
      null as unknown as KillSample,
      undefined as unknown as KillSample,
      42 as unknown as KillSample,
      'corrupt' as unknown as KillSample,
      true as unknown as KillSample,
    ];

    for (const bad of badSamples) {
      expect(() => kc.push(bad)).not.toThrow();
    }
    expect(kc.pendingCount).toBe(0);
    expect(kc.flushNow()).toHaveLength(0);

    // Valid kill pushed after malformed entries stays intact with exact pendingCount === 1
    kc.push(makeKill({ x: 220, y: 310 }));
    expect(kc.pendingCount).toBe(1);
    const flushed = kc.flushNow();
    expect(flushed).toHaveLength(1);
    expect(flushed[0]?.count).toBe(1);

    // Non-object / string kills fail closed without throwing
    expect(kc.clusterBatch('abc' as unknown as readonly KillSample[])).toHaveLength(0);
    expect(
      kc.clusterBatch({ length: Number.POSITIVE_INFINITY } as unknown as readonly KillSample[]),
    ).toHaveLength(0);

    // clusterBatch ignores all malformed entries and does not trigger 20-kill horde compression from null padding
    expect(kc.clusterBatch(badSamples)).toHaveLength(0);

    const paddedBatch: KillSample[] = [
      ...Array.from({ length: 24 }, () => null as unknown as KillSample),
      ...Array.from({ length: 6 }, (_, idx) => makeKill({ x: 100 + idx * 140, y: 300 })),
    ];
    const mixedOut = kc.clusterBatch(paddedBatch);
    expect(mixedOut).toHaveLength(6);
    expect(mixedOut.reduce((sum, c) => sum + c.count, 0)).toBe(6);
  });

  it('2. zeroes shakePower and forces Flash-OFF mutedAshAlpha on reducedMotion===true and non-boolean flags while preserving {} defaults', () => {
    const kc = new KillClusterer();
    const bossKill = [makeKill({ x: 270, y: 360, isBoss: true, radius: 42 })];

    const fullRef = kc.clusterBatch(bossKill, DEFAULT_ACCESSIBILITY).map((c) => ({
      ringAlpha: c.ringAlpha,
      shakePower: c.shakePower,
    }));
    expect(fullRef[0]!.ringAlpha).toBeGreaterThan(0.7);
    expect(fullRef[0]!.shakePower).toBeCloseTo(0.55, 5);

    const mutedRef = kc
      .clusterBatch(bossKill, {
        flashEnabled: false,
        flashIntensity: 1,
        shakeEnabled: false,
        shakeIntensity: 1,
      })
      .map((c) => ({
        ringAlpha: c.ringAlpha,
        shakePower: c.shakePower,
      }));
    expect(mutedRef[0]!.ringAlpha).toBeCloseTo(0.34, 5);
    expect(mutedRef[0]!.shakePower).toBe(0);

    // reducedMotion === true overrides flashEnabled/shakeEnabled === true
    const rmOut = kc.clusterBatch(bossKill, {
      reducedMotion: true,
      flashEnabled: true,
      flashIntensity: 1,
      shakeEnabled: true,
      shakeIntensity: 1,
    });
    expect(rmOut[0]?.shakePower).toBe(0);
    expect(rmOut[0]?.ringAlpha).toBeCloseTo(mutedRef[0]!.ringAlpha, 6);

    // Non-boolean flag values fail closed (zero shake, Flash-OFF mutedAshAlpha)
    for (const badFlag of [null, 0, 'false', 1, {}] as const) {
      const badAcc = {
        flashEnabled: badFlag as unknown as boolean,
        flashIntensity: 1,
        shakeEnabled: badFlag as unknown as boolean,
        shakeIntensity: 1,
      };
      const out = kc.clusterBatch(bossKill, badAcc);
      expect(out[0]?.shakePower, `shakeEnabled=${String(badFlag)} must zero shakePower`).toBe(0);
      expect(
        out[0]?.ringAlpha,
        `flashEnabled=${String(badFlag)} must clamp to Flash-OFF mutedAshAlpha`,
      ).toBeCloseTo(mutedRef[0]!.ringAlpha, 6);
    }

    // reducedMotion: 'false' (non-boolean truthy) must NOT disable flash/shake
    const rmBadBoolOut = kc.clusterBatch(bossKill, {
      reducedMotion: 'false' as unknown as boolean,
      flashEnabled: true,
      flashIntensity: 1,
      shakeEnabled: true,
      shakeIntensity: 1,
    });
    expect(rmBadBoolOut[0]?.ringAlpha).toBeCloseTo(fullRef[0]!.ringAlpha, 6);
    expect(rmBadBoolOut[0]?.shakePower).toBeCloseTo(fullRef[0]!.shakePower, 6);

    // Empty partial {} and omitted/undefined accessibility inherit DEFAULT_ACCESSIBILITY
    const emptyPartialOut = kc.clusterBatch(bossKill, {});
    expect(emptyPartialOut[0]?.ringAlpha).toBeCloseTo(fullRef[0]!.ringAlpha, 6);
    expect(emptyPartialOut[0]?.shakePower).toBeCloseTo(fullRef[0]!.shakePower, 6);
    const omittedOut = kc.clusterBatch(bossKill);
    expect(omittedOut[0]?.ringAlpha).toBeCloseTo(fullRef[0]!.ringAlpha, 6);
    expect(omittedOut[0]?.shakePower).toBeCloseTo(fullRef[0]!.shakePower, 6);

    // Non-object accessibility (null / primitive) fails CLOSED (Flash-OFF mutedAshAlpha & 0 shake) matching sibling render modules
    for (const badAcc of [
      null as unknown as Partial<AccessibilitySettings>,
      'bad' as unknown as Partial<AccessibilitySettings>,
      123 as unknown as Partial<AccessibilitySettings>,
      false as unknown as Partial<AccessibilitySettings>,
    ]) {
      expect(() => kc.clusterBatch(bossKill, badAcc)).not.toThrow();
      const out = kc.clusterBatch(bossKill, badAcc);
      expect(out[0]?.ringAlpha, `accessibility=${String(badAcc)} fails closed to mutedAshAlpha`).toBeCloseTo(
        mutedRef[0]!.ringAlpha,
        6,
      );
      expect(out[0]?.shakePower, `accessibility=${String(badAcc)} fails closed to 0 shake`).toBe(0);
    }
  });
});

describe('[R124-3 · P1] HordeSpecialFx 101-step float & 8-bit monotonicity and steady contrast lifts', () => {
  it('3. fillBulwarkAuraVisualTone.fill has 0 float and 0 8-bit drops across 0..100% over all surfaces & 2xBulwarkPeak for p01 in {0, 0.5, 1}', () => {
    const scratch = createBulwarkAuraToneScratch();
    const periodMs = 1000 / BULWARK_AURA_PULSE_HZ;
    const phases: ReadonlyArray<{ readonly label: string; readonly timeMs: number; readonly peakAlpha: number }> = [
      { label: 'p01=0', timeMs: periodMs * 0.75, peakAlpha: 0.1 },
      { label: 'p01=0.5', timeMs: 0, peakAlpha: 0.12 },
      { label: 'p01=1', timeMs: periodMs * 0.25, peakAlpha: BULWARK_AURA_MAX_FILL_ALPHA },
    ];

    for (const phase of phases) {
      const off = { ...fillBulwarkAuraVisualTone(scratch, false, 0, phase.timeMs) };
      const full = { ...fillBulwarkAuraVisualTone(scratch, true, 1, phase.timeMs) };
      expect(off.fillColor).toBe(0x38bdf8);
      expect(off.fillAlpha).toBeCloseTo(0.06, 6);
      expect(full.fillColor).toBe(0x67e8f9);
      expect(full.fillAlpha).toBeCloseTo(phase.peakAlpha, 6);

      assertZeroDrops101(`bulwark.fill(${phase.label})`, (pct) => {
        const tone = fillBulwarkAuraVisualTone(scratch, pct > 0, pct / 100, phase.timeMs);
        return { color: tone.fillColor, alpha: tone.fillAlpha };
      });
    }
  });

  it('4. fillVolatileCoreVisualTone clears 0 float & 0 8-bit drops across 0..100% and lifts VOLATILE_OUTER_STEADY_COLOR to 0xf2a63c (CR >= 3.09:1 vs #4e5460)', () => {
    const scratch = createVolatileCoreToneScratch();
    const periodMs = 1000 / VOLATILE_CORE_PULSE_HZ;
    const phases: ReadonlyArray<{ readonly label: string; readonly timeMs: number }> = [
      { label: 'p01=0', timeMs: periodMs * 0.75 },
      { label: 'p01=0.5', timeMs: 0 },
      { label: 'p01=1', timeMs: periodMs * 0.25 },
    ];

    const off = { ...fillVolatileCoreVisualTone(scratch, false, 0, 0) };
    expect(off.outerColor).toBe(0xf2a63c);
    expect(off.outerAlpha).toBeCloseTo(0.84, 6);

    const shoulderRgb = unpackHex(0x4e5460);
    const outerRgb = unpackHex(off.outerColor);
    const crF = contrastRatio(rgbLum(blendFloat(outerRgb, off.outerAlpha, shoulderRgb)), rgbLum(shoulderRgb));
    const cr8 = contrastRatio(rgbLum(blend8Bit(outerRgb, off.outerAlpha, shoulderRgb)), rgbLum(shoulderRgb));
    expect(crF, `VOLATILE_OUTER_STEADY float CR vs #4e5460 = ${crF.toFixed(4)}`).toBeGreaterThanOrEqual(3.09);
    expect(cr8, `VOLATILE_OUTER_STEADY 8-bit CR vs #4e5460 = ${cr8.toFixed(4)}`).toBeGreaterThanOrEqual(3.09);

    for (const phase of phases) {
      const t0 = { ...fillVolatileCoreVisualTone(scratch, false, 0, phase.timeMs) };
      const t5 = { ...fillVolatileCoreVisualTone(scratch, true, 0.05, phase.timeMs) };
      const full = { ...fillVolatileCoreVisualTone(scratch, true, 1, phase.timeMs) };
      expect(t5.coreAlpha, `volatile.core 5% strictly > 0% (${phase.label})`).toBeGreaterThan(t0.coreAlpha);
      expect(t5.outerAlpha, `volatile.outer 5% strictly > 0% (${phase.label})`).toBeGreaterThan(t0.outerAlpha);
      expect(full.outerColor).toBe(0xfcb852);
      expect(full.coreColor).toBe(0xfef08a);

      assertZeroDrops101(`volatile.outer(${phase.label})`, (pct) => {
        const tone = fillVolatileCoreVisualTone(scratch, pct > 0, pct / 100, phase.timeMs);
        return { color: tone.outerColor, alpha: tone.outerAlpha };
      });
      assertZeroDrops101(`volatile.core(${phase.label})`, (pct) => {
        const tone = fillVolatileCoreVisualTone(scratch, pct > 0, pct / 100, phase.timeMs);
        return { color: tone.coreColor, alpha: tone.coreAlpha };
      });
    }
  });

  it('5. fillEnragedVisualTone clears 0 float & 0 8-bit drops across 0..100% and lifts ENRAGED_RIM_STEADY_COLOR to 0xf49494 (CR >= 3.01:1 vs #4e5460)', () => {
    const scratch = createEnragedVisualToneScratch();
    const periodMs = 1000 / ENRAGED_PULSE_HZ;
    const phases: ReadonlyArray<{ readonly label: string; readonly timeMs: number }> = [
      { label: 'p01=0', timeMs: periodMs * 0.75 },
      { label: 'p01=0.5', timeMs: 0 },
      { label: 'p01=1', timeMs: periodMs * 0.25 },
    ];

    const off = { ...fillEnragedVisualTone(scratch, false, 0, 0) };
    expect(off.rimColor).toBe(0xf49494);
    expect(off.rimAlpha).toBeCloseTo(0.88, 6);

    const shoulderRgb = unpackHex(0x4e5460);
    const rimRgb = unpackHex(off.rimColor);
    const crF = contrastRatio(rgbLum(blendFloat(rimRgb, off.rimAlpha, shoulderRgb)), rgbLum(shoulderRgb));
    const cr8 = contrastRatio(rgbLum(blend8Bit(rimRgb, off.rimAlpha, shoulderRgb)), rgbLum(shoulderRgb));
    expect(crF, `ENRAGED_RIM_STEADY float CR vs #4e5460 = ${crF.toFixed(4)}`).toBeGreaterThanOrEqual(3.01);
    expect(cr8, `ENRAGED_RIM_STEADY 8-bit CR vs #4e5460 = ${cr8.toFixed(4)}`).toBeGreaterThanOrEqual(3.01);

    for (const phase of phases) {
      const full = { ...fillEnragedVisualTone(scratch, true, 1, phase.timeMs) };
      expect(full.ventColor).toBe(0xfde047);
      expect(full.wakeColor).toBe(0xffc478);
      expect(full.rimColor).toBe(0xfca5a5);

      assertZeroDrops101(`enraged.vent(${phase.label})`, (pct) => {
        const tone = fillEnragedVisualTone(scratch, pct > 0, pct / 100, phase.timeMs);
        return { color: tone.ventColor, alpha: tone.ventAlpha };
      });
      assertZeroDrops101(`enraged.wake(${phase.label})`, (pct) => {
        const tone = fillEnragedVisualTone(scratch, pct > 0, pct / 100, phase.timeMs);
        return { color: tone.wakeColor, alpha: tone.wakeAlpha };
      });
      assertZeroDrops101(`enraged.rim(${phase.label})`, (pct) => {
        const tone = fillEnragedVisualTone(scratch, pct > 0, pct / 100, phase.timeMs);
        return { color: tone.rimColor, alpha: tone.rimAlpha };
      });
    }
  });

  it('6. syncSpitSlot.coreColor & coreAlpha (acid & heat) have 0 float and 0 8-bit drops across 0..100% with exact 0%/100% endpoints', () => {
    for (const variant of ['acid', 'heat'] as const) {
      const fx = new HordeSpecialFxController();
      fx.triggerSpitterAttack(200, 180, 270, 820, DEFAULT_ACCESSIBILITY, variant);

      fx.syncAccessibility({ ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
      const offBolt = fx.getActiveSpitsView()[0]!;
      expect(offBolt.coreColor).toBe(
        variant === 'heat' ? HEAT_SPIT_NON_FLASH_CORE_COLOR : ACID_SPIT_NON_FLASH_CORE_COLOR,
      );
      expect(offBolt.coreAlpha).toBe(0);

      fx.syncAccessibility({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 });
      const fullBolt = fx.getActiveSpitsView()[0]!;
      expect(fullBolt.coreColor).toBe(
        variant === 'heat' ? HEAT_SPIT_FLASH_CORE_COLOR : ACID_SPIT_FLASH_CORE_COLOR,
      );
      expect(fullBolt.coreAlpha).toBeCloseTo(0.85, 6);

      assertZeroDrops101(`spit.${variant}.core`, (pct) => {
        fx.syncAccessibility({
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
        });
        const bolt = fx.getActiveSpitsView()[0]!;
        return { color: bolt.coreColor, alpha: bolt.coreAlpha };
      });
    }
  });
});

describe('[R124-5 · P2] HitstopController null-config guard and normalizeFeelConfig hitstop bounds/scale sanitization', () => {
  it('7. HitstopController.setConfig() guards null/undefined/primitive configs during an active boss_kill freeze without throwing', () => {
    const hs = new HitstopController({ bossKillMs: 90, maxMs: 60 });
    expect(hs.trigger('boss_kill')).toBe(true);
    expect(hs.isFrozen).toBe(true);
    expect(hs.remainingMs).toBe(90);

    for (const bad of [
      null as unknown as Partial<HitstopConfig>,
      undefined as unknown as Partial<HitstopConfig>,
      'invalid' as unknown as Partial<HitstopConfig>,
      123 as unknown as Partial<HitstopConfig>,
    ]) {
      expect(() => hs.setConfig(bad), `setConfig(${String(bad)}) during boss_kill freeze`).not.toThrow();
      expect(hs.isFrozen).toBe(true);
      expect(hs.remainingMs).toBe(90);
    }

    // Valid mid-freeze maxMs tightening still works afterward
    hs.setConfig({ maxMs: 40 });
    expect(hs.remainingMs).toBeLessThanOrEqual(40);
  });

  it('8. normalizeFeelConfig caps finite hitstop durations/cooldowns/budget, preserves explicit +Infinity budget, and fails closed on 1e308/non-finite scale', () => {
    const capped = normalizeFeelConfig({
      hitstop: {
        minMs: 1e308,
        maxMs: 1e308,
        normalMs: 1e308,
        armoredMs: 5000,
        critMs: 9999,
        killMs: 1e308,
        bossKillMs: 1e308,
        normalCooldownMs: 1e308,
        priorityCooldownMs: 1e308,
        maxFrozenMsPerSec: 1e308,
        scale: 1e308,
      },
    });

    expect(capped.hitstop.minMs).toBeLessThanOrEqual(1000);
    expect(capped.hitstop.maxMs).toBeLessThanOrEqual(1000);
    expect(capped.hitstop.normalMs).toBeLessThanOrEqual(1000);
    expect(capped.hitstop.armoredMs).toBeLessThanOrEqual(1000);
    expect(capped.hitstop.critMs).toBeLessThanOrEqual(1000);
    expect(capped.hitstop.killMs).toBeLessThanOrEqual(1000);
    expect(capped.hitstop.bossKillMs).toBeLessThanOrEqual(1000);
    expect(capped.hitstop.normalCooldownMs).toBeLessThanOrEqual(60_000);
    expect(capped.hitstop.priorityCooldownMs).toBeLessThanOrEqual(60_000);
    expect(capped.hitstop.maxFrozenMsPerSec).toBeLessThanOrEqual(10_000);
    expect(capped.hitstop.scale, '1e308 hitstop.scale must fail closed to 0').toBe(0);

    // Other extreme / non-finite scale values fail closed to 0 too
    for (const badScale of [
      Number.MAX_VALUE,
      1e6 + 1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -0.1,
    ]) {
      const cfg = normalizeFeelConfig({ hitstop: { scale: badScale } });
      expect(cfg.hitstop.scale, `scale=${String(badScale)} must fail closed to 0`).toBe(0);
    }

    // Explicit Number.POSITIVE_INFINITY maxFrozenMsPerSec is preserved directly and across partial updates
    const infBudget = normalizeFeelConfig({
      hitstop: { maxFrozenMsPerSec: Number.POSITIVE_INFINITY },
    });
    expect(infBudget.hitstop.maxFrozenMsPerSec).toBe(Number.POSITIVE_INFINITY);

    const infBudgetFollowup = normalizeFeelConfig(
      { hitstop: { scale: 0.5 } },
      infBudget,
    );
    expect(infBudgetFollowup.hitstop.maxFrozenMsPerSec).toBe(Number.POSITIVE_INFINITY);
    expect(infBudgetFollowup.hitstop.scale).toBe(0.5);

    // HitstopController with scale: 1e308 fails closed (never triggers a freeze)
    const hsExtreme = new HitstopController({ scale: 1e308, bossKillMs: 1e308 });
    expect(hsExtreme.trigger('boss_kill')).toBe(false);
    expect(hsExtreme.isFrozen).toBe(false);
  });
});
