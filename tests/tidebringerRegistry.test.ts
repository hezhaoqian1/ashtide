import { describe, expect, it } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers';
import {
  BOSS_DEATH_MAX_CORE_GLOW_ALPHA,
  BOSS_DEATH_MAX_SHAKE_PX,
  BOSS_DEATH_NON_FLASH_RING_COLOR,
  BOSS_DETONATION_TIMESTAMPS_MS,
} from '../src/render/bossDeathFx';
import {
  BOSS_ASPHALT_HEX,
  BOSS_BAR_TROUGH_HEX,
  type BossFormIndex,
} from '../src/render/bossPresentation';
import {
  KNOWN_BOSS_ABILITY_KINDS,
  TIDEBRINGER_ASPHALT_HEX,
  TIDEBRINGER_BAR_TROUGH_HEX,
  TIDEBRINGER_IMPERIAL_GOLD_HEX,
  TIDEBRINGER_MAX_CORE_GLOW_ALPHA,
  TIDEBRINGER_MAX_SHAKE_PX,
  TIDEBRINGER_MAX_WARNING_PULSE_HZ,
  TIDEBRINGER_NON_FLASH_RING_COLOR,
  TIDEBRINGER_TIERS,
  TIDEBRINGER_VISUAL_BUNDLES,
  createBossAbilityTelegraphScratch,
  getTidebringerFormProfile,
  getTidebringerVisualBundle,
  resolveBossAbilityVisual,
  resolveTidebringerTier,
  type BossAbilityTelegraphShape,
  type TidebringerTier,
} from '../src/render/tidebringerRegistry';

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function compositedLuminanceOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = ((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a);
  const g = ((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a);
  const b = (fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function layeredCompositedLuminanceOverBg(
  ringHex: number,
  ringAlpha: number,
  coreHex: number,
  fillAlpha: number,
  bgHex: number,
): number {
  const ra = Math.max(0, Math.min(1, ringAlpha));
  const fa = Math.max(0, Math.min(1, fillAlpha));
  const rr = ((ringHex >>> 16) & 0xff) * ra + ((bgHex >>> 16) & 0xff) * (1 - ra);
  const rg = ((ringHex >>> 8) & 0xff) * ra + ((bgHex >>> 8) & 0xff) * (1 - ra);
  const rb = (ringHex & 0xff) * ra + (bgHex & 0xff) * (1 - ra);
  const cr = ((coreHex >>> 16) & 0xff) * fa + rr * (1 - fa);
  const cg = ((coreHex >>> 8) & 0xff) * fa + rg * (1 - fa);
  const cb = (coreHex & 0xff) * fa + rb * (1 - fa);
  return (
    0.2126 * srgbChannelToLinear(cr) +
    0.7152 * srgbChannelToLinear(cg) +
    0.0722 * srgbChannelToLinear(cb)
  );
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function blendedContrastRatio(fgHex: number, alpha: number, bgHex: number): number {
  return wcagContrastRatio(blendOverBg(fgHex, alpha, bgHex), bgHex);
}

describe('tidebringerRegistry: 4-tier Tidebringer presentation registry & ability telegraphs', () => {
  describe('1. Tier resolution, ID pattern matching, tide fallbacks, and NaN/negative sanitization', () => {
    it('maps explicit tidebringer-ironspine and future Tier 2/3/4 IDs deterministically (case-insensitive)', () => {
      // Tier 1 explicit Ironspine overrides tide fallback
      expect(resolveTidebringerTier(5, 'tidebringer-ironspine')).toBe(1);
      expect(resolveTidebringerTier(20, 'tidebringer-ironspine')).toBe(1);
      expect(resolveTidebringerTier(15, 'TIDEBRINGER-IRONSPINE')).toBe(1);

      // Tier 2 keywords & digit
      for (const id of [
        'tidebringer-2',
        'tidebringer-slagcore',
        'boss-molten-colossus',
        'FURNACE_TITAN',
        'cinder-warden',
      ]) {
        expect(resolveTidebringerTier(5, id), `tier 2 for ${id}`).toBe(2);
      }

      // Tier 3 keywords & digit
      for (const id of [
        'tidebringer-3',
        'tidebringer-abyssal',
        'brood-matriarch',
        'VOID_MAW',
        'rot-crawler-king',
        'tidebringer-spine3',
      ]) {
        expect(resolveTidebringerTier(5, id), `tier 3 for ${id}`).toBe(3);
      }

      // Tier 4 Grand Finale keywords, digit 4, and standalone "20"
      for (const id of [
        'tidebringer-4',
        'tidebringer-sovereign',
        'ashen-sovereign',
        'TIDEBRINGER-FINAL',
        'omega-warden',
        'ashlord-prime',
        'terminus-core',
        'tidebringer-20',
      ]) {
        expect(resolveTidebringerTier(5, id), `tier 4 for ${id}`).toBe(4);
      }
    });

    it('falls back deterministically by tide threshold and sanitizes NaN/Infinity/negative tides to Tier 1', () => {
      const cases: ReadonlyArray<readonly [number, TidebringerTier]> = [
        [Number.NaN, 1],
        [Number.NEGATIVE_INFINITY, 1],
        [Number.POSITIVE_INFINITY, 1],
        [-10, 1],
        [0, 1],
        [1, 1],
        [5, 1],
        [7, 1],
        [8, 2],
        [10, 2],
        [12, 2],
        [13, 3],
        [15, 3],
        [17, 3],
        [18, 4],
        [20, 4],
        [25, 4],
      ];

      for (const [tide, expectedTier] of cases) {
        expect(resolveTidebringerTier(tide), `tide=${String(tide)} omitted id`).toBe(expectedTier);
        expect(resolveTidebringerTier(tide, null), `tide=${String(tide)} null id`).toBe(
          expectedTier,
        );
        expect(resolveTidebringerTier(tide, ''), `tide=${String(tide)} empty id`).toBe(
          expectedTier,
        );
        expect(
          resolveTidebringerTier(tide, 'tidebringer-unrecognized'),
          `tide=${String(tide)} unknown id`,
        ).toBe(expectedTier);
      }
    });

    it('returns frozen cached bundles with distinct silhouettes, audio identities, and exact alignment to Ironspine & safety constants', () => {
      expect(TIDEBRINGER_ASPHALT_HEX).toBe(BOSS_ASPHALT_HEX);
      expect(TIDEBRINGER_BAR_TROUGH_HEX).toBe(BOSS_BAR_TROUGH_HEX);
      expect(TIDEBRINGER_MAX_CORE_GLOW_ALPHA).toBe(BOSS_DEATH_MAX_CORE_GLOW_ALPHA);
      expect(TIDEBRINGER_MAX_SHAKE_PX).toBe(BOSS_DEATH_MAX_SHAKE_PX);
      expect(TIDEBRINGER_NON_FLASH_RING_COLOR).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);

      const silhouettes = new Set<string>();
      const warningAudioProfiles = new Set<string>();
      const deathAudioKinds = new Set<string>();
      const displayNames = new Set<string>();

      for (const tier of TIDEBRINGER_TIERS) {
        const tide = tier * 5;
        const bundleA = getTidebringerVisualBundle(tide);
        const bundleB = getTidebringerVisualBundle(tide);

        expect(bundleA).toBe(bundleB);
        expect(bundleA).toBe(TIDEBRINGER_VISUAL_BUNDLES[tier]);
        expect(Object.isFrozen(bundleA)).toBe(true);
        expect(Object.isFrozen(bundleA.warning)).toBe(true);
        expect(Object.isFrozen(bundleA.death)).toBe(true);
        expect(bundleA.tier).toBe(tier);

        silhouettes.add(bundleA.silhouette);
        warningAudioProfiles.add(bundleA.warning.audioProfile);
        deathAudioKinds.add(bundleA.death.audioFinaleKind);
        displayNames.add(bundleA.defaultDisplayName);
      }

      expect(silhouettes.size).toBe(4);
      expect(warningAudioProfiles.size).toBe(4);
      expect(deathAudioKinds.size).toBe(4);
      expect(displayNames.size).toBe(4);

      // Exact alignment of Tier 1 with src/data/tidebringers.ts & bossDeathFx.ts
      const ironspineData = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
      const t1 = getTidebringerVisualBundle(5, 'tidebringer-ironspine');
      expect(t1.silhouette).toBe('ironspine_juggernaut');
      expect(t1.defaultNotches).toEqual(
        ironspineData.phases.slice(1).map((phase) => phase.hpThresholdRatio),
      );
      expect(t1.formsFlash[1].phaseBanner).toBe(`Ⅰ ${ironspineData.phases[0].name}`);
      expect(t1.formsFlash[2].phaseBanner).toBe(`Ⅱ ${ironspineData.phases[1].name}`);
      expect(t1.formsFlash[3].phaseBanner).toBe(`Ⅲ ${ironspineData.phases[2].name}`);
      expect(t1.death.detonationTimestampsMs).toEqual(BOSS_DETONATION_TIMESTAMPS_MS);
      expect(t1.death.secondaryShockColorSteady).toBe(BOSS_DEATH_NON_FLASH_RING_COLOR);
    });
  });

  describe('2. Tide 20 Grand Finale climax dominance and WCAG ceiling compliance across all 4 tiers', () => {
    it('escalates visual scale, warning build-up, hitstop, detonation stages, scrap, smoke, and ashfall curtain to Tide 20 climax', () => {
      const t1 = getTidebringerVisualBundle(5);
      const t2 = getTidebringerVisualBundle(10);
      const t3 = getTidebringerVisualBundle(15);
      const t4 = getTidebringerVisualBundle(20);

      // Silhouettes & visual radius multipliers
      expect(t1.silhouette).toBe('ironspine_juggernaut');
      expect(t2.silhouette).toBe('slagcore_colossus');
      expect(t3.silhouette).toBe('abyssal_broodlord');
      expect(t4.silhouette).toBe('ashen_sovereign');
      expect([
        t1.visualRadiusMultiplier,
        t2.visualRadiusMultiplier,
        t3.visualRadiusMultiplier,
        t4.visualRadiusMultiplier,
      ]).toEqual([1.0, 1.06, 1.12, 1.24]);

      // Default Boss HP bar notches
      expect(t1.defaultNotches).toEqual([0.65, 0.3]);
      expect(t2.defaultNotches).toEqual([0.65, 0.3]);
      expect(t3.defaultNotches).toEqual([0.65, 0.3]);
      expect(t4.defaultNotches).toEqual([0.75, 0.5, 0.25]);

      // Warning choreography escalation & WCAG < 2.0 Hz pulse ceiling
      expect([
        t1.warning.warningLeadTicks,
        t2.warning.warningLeadTicks,
        t3.warning.warningLeadTicks,
        t4.warning.warningLeadTicks,
      ]).toEqual([120, 120, 135, 160]);
      expect([
        t1.warning.pulseHz,
        t2.warning.pulseHz,
        t3.warning.pulseHz,
        t4.warning.pulseHz,
      ]).toEqual([1.65, 1.75, 1.85, 1.92]);
      for (const tier of TIDEBRINGER_TIERS) {
        const b = TIDEBRINGER_VISUAL_BUNDLES[tier];
        expect(b.warning.pulseHz).toBeGreaterThan(0);
        expect(b.warning.pulseHz).toBeLessThan(TIDEBRINGER_MAX_WARNING_PULSE_HZ);
      }

      // Double corridor rails on Tide 15 & 20; Imperial gold trim ONLY on Tide 20 Grand Finale
      expect(t1.warning.doubleCorridorRails).toBe(false);
      expect(t2.warning.doubleCorridorRails).toBe(false);
      expect(t3.warning.doubleCorridorRails).toBe(true);
      expect(t4.warning.doubleCorridorRails).toBe(true);
      expect(t1.warning.imperialGoldTrimColor).toBeNull();
      expect(t2.warning.imperialGoldTrimColor).toBeNull();
      expect(t3.warning.imperialGoldTrimColor).toBeNull();
      expect(t4.warning.imperialGoldTrimColor).toBe(TIDEBRINGER_IMPERIAL_GOLD_HEX);
      expect(t4.warning.audioProfile).toBe('finale_brass_choir');

      // Death spectacle dominance on Tide 20 Grand Finale
      expect(t1.death.isGrandFinale).toBe(false);
      expect(t2.death.isGrandFinale).toBe(false);
      expect(t3.death.isGrandFinale).toBe(false);
      expect(t4.death.isGrandFinale).toBe(true);

      expect([
        t1.death.killHitstopMs,
        t2.death.killHitstopMs,
        t3.death.killHitstopMs,
        t4.death.killHitstopMs,
      ]).toEqual([115, 125, 135, 160]);
      expect([
        t1.death.totalDurationMs,
        t2.death.totalDurationMs,
        t3.death.totalDurationMs,
        t4.death.totalDurationMs,
      ]).toEqual([2600, 2900, 3200, 4200]);

      expect(t1.death.detonationTimestampsMs.length).toBe(4);
      expect(t2.death.detonationTimestampsMs.length).toBe(4);
      expect(t3.death.detonationTimestampsMs.length).toBe(5);
      expect(t4.death.detonationTimestampsMs).toEqual([0, 145, 290, 450, 640, 880]);
      expect(t4.death.detonationTimestampsMs.length).toBe(6);

      expect([
        t1.death.scrapCount,
        t2.death.scrapCount,
        t3.death.scrapCount,
        t4.death.scrapCount,
      ]).toEqual([38, 42, 46, 56]);
      expect([
        t1.death.smokeCount,
        t2.death.smokeCount,
        t3.death.smokeCount,
        t4.death.smokeCount,
      ]).toEqual([15, 16, 18, 22]);
      expect([
        t1.death.ashfallCurtainDurationMs,
        t2.death.ashfallCurtainDurationMs,
        t3.death.ashfallCurtainDurationMs,
        t4.death.ashfallCurtainDurationMs,
      ]).toEqual([0, 0, 900, 2600]);
      expect(t4.death.ashfallCurtainDurationMs).toBeGreaterThan(t3.death.ashfallCurtainDurationMs);
      expect(t4.death.audioFinaleKind).toBe('grand_finale');

      // Strictly bounded WCAG core glow alpha <= 0.62, shake <= 6.5px, and monotonic detonation schedules across ALL 4 tiers
      for (const tier of TIDEBRINGER_TIERS) {
        const death = TIDEBRINGER_VISUAL_BUNDLES[tier].death;
        expect(death.maxCoreGlowAlpha).toBeGreaterThan(0);
        expect(death.maxCoreGlowAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA);
        expect(death.maxShakePx).toBeGreaterThan(0);
        expect(death.maxShakePx).toBeLessThanOrEqual(BOSS_DEATH_MAX_SHAKE_PX);
        expect(death.detonationStageKinds.length).toBe(death.detonationTimestampsMs.length);
        expect(death.detonationTimestampsMs[0]).toBe(0);
        for (let i = 1; i < death.detonationTimestampsMs.length; i += 1) {
          expect(death.detonationTimestampsMs[i]!).toBeGreaterThan(
            death.detonationTimestampsMs[i - 1]!,
          );
        }
      }
    });
  });

  describe('3. getTidebringerFormProfile zero-GC caching, forward-compatible custom overrides, and form sanitization', () => {
    it('reuses cached frozen profiles with zero allocation when no override is supplied and caches custom tide-sys names', () => {
      const t2 = getTidebringerVisualBundle(10);

      // Default omitted / blank / matching-default overrides return exact cached reference
      const f2Flash = getTidebringerFormProfile(t2, 2, true);
      expect(f2Flash).toBe(t2.formsFlash[2]);
      expect(getTidebringerFormProfile(t2, 2, true, undefined)).toBe(f2Flash);
      expect(getTidebringerFormProfile(t2, 2, true, '')).toBe(f2Flash);
      expect(getTidebringerFormProfile(t2, 2, true, '   ')).toBe(f2Flash);
      expect(getTidebringerFormProfile(t2, 2, true, '炉心倾泻')).toBe(f2Flash);
      expect(getTidebringerFormProfile(t2, 2, true, 'Ⅱ 炉心倾泻')).toBe(f2Flash);

      const f2Steady = getTidebringerFormProfile(t2, 2, false);
      expect(f2Steady).toBe(t2.formsSteady[2]);

      // Custom forward-compatible phase name from tide-sys formats banner/callout cleanly & caches identity
      const customA = getTidebringerFormProfile(t2, 2, true, '熔流暴走');
      const customB = getTidebringerFormProfile(t2, 2, true, 'Ⅱ 熔流暴走');
      expect(customA).toBe(customB);
      expect(Object.isFrozen(customA)).toBe(true);
      expect(customA.formIndex).toBe(2);
      expect(customA.phaseBanner).toBe('Ⅱ 熔流暴走');
      expect(customA.phaseCallout).toBe('形态二 · 熔流暴走');
      expect(customA.barFill).toBe(f2Flash.barFill);
      expect(customA.coreColor).toBe(f2Flash.coreColor);

      // Steady mode override keeps steady colors distinct from flash override
      const customSteady = getTidebringerFormProfile(t2, 2, false, '熔流暴走');
      expect(customSteady).not.toBe(customA);
      expect(customSteady.barFill).toBe(f2Steady.barFill);
      expect(customSteady.phaseBanner).toBe('Ⅱ 熔流暴走');

      // Invalid / out-of-range / fractional form indices normalize monotonically to 1 | 2 | 3
      expect(getTidebringerFormProfile(t2, Number.NaN, true)).toBe(t2.formsFlash[1]);
      expect(getTidebringerFormProfile(t2, -5, true)).toBe(t2.formsFlash[1]);
      expect(getTidebringerFormProfile(t2, 0, true)).toBe(t2.formsFlash[1]);
      expect(getTidebringerFormProfile(t2, 1.1, true)).toBe(t2.formsFlash[1]);
      expect(getTidebringerFormProfile(t2, 1.8, true)).toBe(t2.formsFlash[1]);
      expect(getTidebringerFormProfile(t2, 2.8, true)).toBe(t2.formsFlash[2]);
      expect(getTidebringerFormProfile(t2, 99, true)).toBe(t2.formsFlash[3]);
      expect(getTidebringerFormProfile(t2, Number.POSITIVE_INFINITY, true)).toBe(t2.formsFlash[1]);
    });
  });

  describe('4. WCAG >= 3.0:1 contrast & strict luminance monotonicity (steady <= flash) across all 4 tiers', () => {
    it('guarantees >= 3.0:1 vs #25282f asphalt & #0b0e14 trough and lum(steady) <= lum(flash) for every tier warning, form, and death palette', () => {
      const forms: readonly BossFormIndex[] = [1, 2, 3];

      for (const tier of TIDEBRINGER_TIERS) {
        const bundle = TIDEBRINGER_VISUAL_BUNDLES[tier];

        // 4A. Warning theme colors
        const { warning } = bundle;
        for (const color of [
          warning.edgeFlashColor,
          warning.edgeSteadyColor,
          warning.corridorFlashColor,
          warning.corridorSteadyColor,
        ]) {
          expect(
            wcagContrastRatio(color, TIDEBRINGER_ASPHALT_HEX),
            `tier ${tier} warning vs asphalt`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            wcagContrastRatio(color, TIDEBRINGER_BAR_TROUGH_HEX),
            `tier ${tier} warning vs trough`,
          ).toBeGreaterThanOrEqual(3.0);
        }
        expect(relativeLuminance(warning.edgeSteadyColor)).toBeLessThanOrEqual(
          relativeLuminance(warning.edgeFlashColor) + 1e-12,
        );
        expect(relativeLuminance(warning.corridorSteadyColor)).toBeLessThanOrEqual(
          relativeLuminance(warning.corridorFlashColor) + 1e-12,
        );
        if (warning.imperialGoldTrimColor !== null) {
          expect(
            wcagContrastRatio(warning.imperialGoldTrimColor, TIDEBRINGER_ASPHALT_HEX),
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            wcagContrastRatio(warning.imperialGoldTrimColor, TIDEBRINGER_BAR_TROUGH_HEX),
          ).toBeGreaterThanOrEqual(3.0);
        }

        // 4B. Form visual profiles (Forms 1, 2, 3 × Flash & Steady)
        for (const formIndex of forms) {
          const flash = bundle.formsFlash[formIndex];
          const steady = bundle.formsSteady[formIndex];

          const highContrastKeys = [
            'barFill',
            'barTrim',
            'hullRim',
            'coreColor',
            'shieldColor',
            'flashBurstColor',
          ] as const;

          for (const key of highContrastKeys) {
            expect(
              wcagContrastRatio(flash[key], TIDEBRINGER_ASPHALT_HEX),
              `tier ${tier} form ${formIndex} flash.${key} vs asphalt`,
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              wcagContrastRatio(steady[key], TIDEBRINGER_ASPHALT_HEX),
              `tier ${tier} form ${formIndex} steady.${key} vs asphalt`,
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              wcagContrastRatio(flash[key], TIDEBRINGER_BAR_TROUGH_HEX),
              `tier ${tier} form ${formIndex} flash.${key} vs trough`,
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              wcagContrastRatio(steady[key], TIDEBRINGER_BAR_TROUGH_HEX),
              `tier ${tier} form ${formIndex} steady.${key} vs trough`,
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              relativeLuminance(steady[key]),
              `tier ${tier} form ${formIndex} lum(steady.${key}) <= lum(flash.${key})`,
            ).toBeLessThanOrEqual(relativeLuminance(flash[key]) + 1e-12);
          }

          expect(relativeLuminance(steady.hullFill)).toBeLessThanOrEqual(
            relativeLuminance(flash.hullFill) + 1e-12,
          );
        }

        // 4C. Death spectacle colors
        const { death } = bundle;
        for (const color of [
          death.primaryCoreColorFlash,
          death.primaryCoreColorSteady,
          death.secondaryShockColorFlash,
          death.secondaryShockColorSteady,
        ]) {
          expect(
            wcagContrastRatio(color, TIDEBRINGER_ASPHALT_HEX),
            `tier ${tier} death vs asphalt`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            wcagContrastRatio(color, TIDEBRINGER_BAR_TROUGH_HEX),
            `tier ${tier} death vs trough`,
          ).toBeGreaterThanOrEqual(3.0);
        }
        expect(relativeLuminance(death.primaryCoreColorSteady)).toBeLessThanOrEqual(
          relativeLuminance(death.primaryCoreColorFlash) + 1e-12,
        );
        expect(relativeLuminance(death.secondaryShockColorSteady)).toBeLessThanOrEqual(
          relativeLuminance(death.secondaryShockColorFlash) + 1e-12,
        );
      }
    });
  });

  describe('5. Boss ability telegraph visuals: all 8 kinds + unknown fallback, composited WCAG >= 3.0:1, lum(0%) <= lum(50%) <= lum(100%), zero-GC & NaN safety', () => {
    it('covers all 8 known ability kinds with distinct shapes/labels, supports case-insensitive matching, safe unknown fallback, and zero-GC scratch reuse', () => {
      const shapes = new Set<BossAbilityTelegraphShape>();
      const labels = new Set<string>();
      const scratch = createBossAbilityTelegraphScratch();

      for (const kind of KNOWN_BOSS_ABILITY_KINDS) {
        const res = resolveBossAbilityVisual(kind, 0.5, 0.5, true, 1, scratch);
        expect(res).toBe(scratch);
        expect(res.abilityKind).toBe(kind);
        expect(res.isSteady).toBe(false);
        expect(res.isImminent).toBe(false);
        shapes.add(res.shape);
        labels.add(res.label);
      }

      expect(KNOWN_BOSS_ABILITY_KINDS.length).toBe(8);
      expect(shapes.size).toBe(8);
      expect(labels.size).toBe(8);

      // Case-insensitive match
      const upper = resolveBossAbilityVisual('OVERCLOCK_NOVA', 0.9, 1, true, 1, scratch);
      expect(upper).toBe(scratch);
      expect(upper.abilityKind).toBe('overclock_nova');
      expect(upper.shape).toBe('nova_rings');
      expect(upper.isImminent).toBe(true);

      // Unknown future ability falls back safely to generic_ring
      const future = resolveBossAbilityVisual('orbital_ash_lance_v2', 0.4, 0.5, true, 1, scratch);
      expect(future.abilityKind).toBe('orbital_ash_lance_v2');
      expect(future.shape).toBe('generic_ring');
      expect(future.label.length).toBeGreaterThan(0);

      // Empty ability string normalizes to 'unknown'
      const blank = resolveBossAbilityVisual('', 0.2, 0.3, false, 0, scratch);
      expect(blank.abilityKind).toBe('unknown');
      expect(blank.shape).toBe('generic_ring');
      expect(blank.isSteady).toBe(true);

      // Gravity pull contracts radius inward while radial_heat expands outward
      const pullStart = resolveBossAbilityVisual('gravity_pull', 0, 0, true, 1).radiusScale;
      const pullEnd = resolveBossAbilityVisual('gravity_pull', 1, 0, true, 1).radiusScale;
      expect(pullEnd).toBeLessThan(pullStart);

      const heatStart = resolveBossAbilityVisual('heat_flare', 0, 0, true, 1).radiusScale;
      const heatEnd = resolveBossAbilityVisual('heat_flare', 1, 0, true, 1).radiusScale;
      expect(heatEnd).toBeGreaterThan(heatStart);
    });

    it('mathematically guarantees composited WCAG >= 3.0:1 over #25282f asphalt, fillAlpha <= 0.62, steady invariance, and strict lum(0%) <= lum(50%) <= lum(100%) across ALL progress & pulse01', () => {
      const allKinds: readonly string[] = [
        ...KNOWN_BOSS_ABILITY_KINDS,
        'future_unknown_ability',
        '',
      ];
      const steps = [0, 0.2, 0.4, 0.5, 0.6, 0.8, 1] as const;

      const scratch0 = createBossAbilityTelegraphScratch();
      const scratch50 = createBossAbilityTelegraphScratch();
      const scratch100 = createBossAbilityTelegraphScratch();
      const scratchZeroInt = createBossAbilityTelegraphScratch();

      for (const kind of allKinds) {
        for (const progress of steps) {
          let steadyRingAlphaRef: number | null = null;
          let steadyFillAlphaRef: number | null = null;
          let steadyAccentAlphaRef: number | null = null;

          for (const pulse01 of steps) {
            const v0 = resolveBossAbilityVisual(kind, progress, pulse01, false, 1, scratch0);
            const v0Zero = resolveBossAbilityVisual(kind, progress, pulse01, true, 0, scratchZeroInt);
            const v50 = resolveBossAbilityVisual(kind, progress, pulse01, true, 0.5, scratch50);
            const v100 = resolveBossAbilityVisual(kind, progress, pulse01, true, 1.0, scratch100);

            // flashEnabled=false and flashIntensity=0 both yield identical steady mode with zero pulse oscillation
            expect(v0.isSteady).toBe(true);
            expect(v0Zero.isSteady).toBe(true);
            expect(v0.ringAlpha).toBe(v0Zero.ringAlpha);
            expect(v0.fillAlpha).toBe(v0Zero.fillAlpha);
            expect(v0.accentAlpha).toBe(v0Zero.accentAlpha);
            expect(v0.ringColor).toBe(v0Zero.ringColor);

            if (steadyRingAlphaRef === null) {
              steadyRingAlphaRef = v0.ringAlpha;
              steadyFillAlphaRef = v0.fillAlpha;
              steadyAccentAlphaRef = v0.accentAlpha;
            } else {
              expect(v0.ringAlpha).toBe(steadyRingAlphaRef);
              expect(v0.fillAlpha).toBe(steadyFillAlphaRef);
              expect(v0.accentAlpha).toBe(steadyAccentAlphaRef);
            }

            // Large-area fill ceiling <= 0.62 across all modes
            expect(v0.fillAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA);
            expect(v50.fillAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA);
            expect(v100.fillAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA);

            // Composited WCAG >= 3.0:1 over #25282f asphalt for ring, core fill, accent, and 2-layer composite
            for (const [label, v] of [
              ['0%', v0],
              ['50%', v50],
              ['100%', v100],
            ] as const) {
              const ctx = `${kind} p=${progress} pulse=${pulse01} mode=${label}`;
              expect(
                blendedContrastRatio(v.ringColor, v.ringAlpha, TIDEBRINGER_ASPHALT_HEX),
                `${ctx} ring`,
              ).toBeGreaterThanOrEqual(3.0);
              expect(
                blendedContrastRatio(v.coreColor, v.fillAlpha, TIDEBRINGER_ASPHALT_HEX),
                `${ctx} core`,
              ).toBeGreaterThanOrEqual(3.0);
              expect(
                blendedContrastRatio(v.accentColor, v.accentAlpha, TIDEBRINGER_ASPHALT_HEX),
                `${ctx} accent`,
              ).toBeGreaterThanOrEqual(3.0);

              const ringOverAsphalt = blendOverBg(
                v.ringColor,
                v.ringAlpha,
                TIDEBRINGER_ASPHALT_HEX,
              );
              const coreOverRing = blendOverBg(v.coreColor, v.fillAlpha, ringOverAsphalt);
              expect(
                wcagContrastRatio(coreOverRing, TIDEBRINGER_ASPHALT_HEX),
                `${ctx} layered composite`,
              ).toBeGreaterThanOrEqual(3.0);
            }

            // Strict luminance monotonicity lum(0%) <= lum(50%) <= lum(100%)
            const lumRing0 = relativeLuminance(
              blendOverBg(v0.ringColor, v0.ringAlpha, TIDEBRINGER_ASPHALT_HEX),
            );
            const lumRing50 = relativeLuminance(
              blendOverBg(v50.ringColor, v50.ringAlpha, TIDEBRINGER_ASPHALT_HEX),
            );
            const lumRing100 = relativeLuminance(
              blendOverBg(v100.ringColor, v100.ringAlpha, TIDEBRINGER_ASPHALT_HEX),
            );
            expect(lumRing50).toBeGreaterThanOrEqual(lumRing0);
            expect(lumRing100).toBeGreaterThanOrEqual(lumRing50);

            const lumCore0 = relativeLuminance(
              blendOverBg(v0.coreColor, v0.fillAlpha, TIDEBRINGER_ASPHALT_HEX),
            );
            const lumCore50 = relativeLuminance(
              blendOverBg(v50.coreColor, v50.fillAlpha, TIDEBRINGER_ASPHALT_HEX),
            );
            const lumCore100 = relativeLuminance(
              blendOverBg(v100.coreColor, v100.fillAlpha, TIDEBRINGER_ASPHALT_HEX),
            );
            expect(lumCore50).toBeGreaterThanOrEqual(lumCore0);
            expect(lumCore100).toBeGreaterThanOrEqual(lumCore50);

            const lumAcc0 = relativeLuminance(
              blendOverBg(v0.accentColor, v0.accentAlpha, TIDEBRINGER_ASPHALT_HEX),
            );
            const lumAcc50 = relativeLuminance(
              blendOverBg(v50.accentColor, v50.accentAlpha, TIDEBRINGER_ASPHALT_HEX),
            );
            const lumAcc100 = relativeLuminance(
              blendOverBg(v100.accentColor, v100.accentAlpha, TIDEBRINGER_ASPHALT_HEX),
            );
            expect(lumAcc50).toBeGreaterThanOrEqual(lumAcc0);
            expect(lumAcc100).toBeGreaterThanOrEqual(lumAcc50);

            const lumComp0 = relativeLuminance(
              blendOverBg(
                v0.coreColor,
                v0.fillAlpha,
                blendOverBg(v0.ringColor, v0.ringAlpha, TIDEBRINGER_ASPHALT_HEX),
              ),
            );
            const lumComp50 = relativeLuminance(
              blendOverBg(
                v50.coreColor,
                v50.fillAlpha,
                blendOverBg(v50.ringColor, v50.ringAlpha, TIDEBRINGER_ASPHALT_HEX),
              ),
            );
            const lumComp100 = relativeLuminance(
              blendOverBg(
                v100.coreColor,
                v100.fillAlpha,
                blendOverBg(v100.ringColor, v100.ringAlpha, TIDEBRINGER_ASPHALT_HEX),
              ),
            );
            expect(lumComp50).toBeGreaterThanOrEqual(lumComp0);
            expect(lumComp100).toBeGreaterThanOrEqual(lumComp50);
          }
        }
      }
    });

    it('sanitizes NaN, Infinity, negative, and out-of-range numeric inputs safely', () => {
      const nanResult = resolveBossAbilityVisual(
        'lunge_surge',
        Number.NaN,
        Number.POSITIVE_INFINITY,
        true,
        Number.NaN,
      );
      expect(nanResult.progress).toBe(0);
      expect(nanResult.isImminent).toBe(false);
      expect(Number.isFinite(nanResult.ringAlpha)).toBe(true);
      expect(Number.isFinite(nanResult.fillAlpha)).toBe(true);
      expect(Number.isFinite(nanResult.accentAlpha)).toBe(true);
      expect(Number.isFinite(nanResult.strokeWidthPx)).toBe(true);
      expect(Number.isFinite(nanResult.radiusScale)).toBe(true);
      expect(nanResult.ringAlpha).toBeGreaterThan(0);
      expect(nanResult.fillAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA);

      const clampedHigh = resolveBossAbilityVisual('overclock_nova', 5.2, 3.7, true, 9.4);
      expect(clampedHigh.progress).toBe(1);
      expect(clampedHigh.isImminent).toBe(true);
      expect(clampedHigh.ringAlpha).toBeLessThanOrEqual(1);
      expect(clampedHigh.fillAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA);
      expect(clampedHigh.accentAlpha).toBeLessThanOrEqual(1);

      const clampedLow = resolveBossAbilityVisual('heat_flare', -2, -5, true, -1);
      expect(clampedLow.progress).toBe(0);
      expect(clampedLow.isSteady).toBe(true);
      expect(clampedLow.isImminent).toBe(false);
      expect(
        blendedContrastRatio(clampedLow.ringColor, clampedLow.ringAlpha, TIDEBRINGER_ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
    });

    it('ramps ring/core/accent colors continuously across 0%..100% (101 steps) for all 9 presets with zero 0%->1% cliff, monotonic luminance, WCAG >= 3.0:1, and zero-GC scratch reuse', () => {
      const allNinePresets: readonly string[] = [
        ...KNOWN_BOSS_ABILITY_KINDS,
        'future_unknown_ability',
      ];
      expect(allNinePresets.length).toBe(9);

      const samplePairs: ReadonlyArray<readonly [number, number]> = [
        [0, 0],
        [0.5, 0.5],
        [1, 1],
      ];

      const scratch = createBossAbilityTelegraphScratch();
      const scratchSteadyRef = createBossAbilityTelegraphScratch();
      const scratchFlashRef = createBossAbilityTelegraphScratch();

      for (const kind of allNinePresets) {
        const steadyEndpoint = resolveBossAbilityVisual(kind, 0.5, 0.5, false, 1, scratchSteadyRef);
        const steadyRing = steadyEndpoint.ringColor;
        const steadyCore = steadyEndpoint.coreColor;
        const steadyAccent = steadyEndpoint.accentColor;

        const flashEndpoint = resolveBossAbilityVisual(kind, 0.5, 0.5, true, 1, scratchFlashRef);
        const flashRing = flashEndpoint.ringColor;
        const flashCore = flashEndpoint.coreColor;
        const flashAccent = flashEndpoint.accentColor;

        // Every preset has distinct steady vs flash colors to interpolate smoothly across 0%..100%
        expect(flashRing, `${kind} distinct ring endpoints`).not.toBe(steadyRing);
        expect(flashCore, `${kind} distinct core endpoints`).not.toBe(steadyCore);
        expect(flashAccent, `${kind} distinct accent endpoints`).not.toBe(steadyAccent);

        // Verify NaN / out-of-range flashIntensity safely resolves to exact endpoints
        const nanFlash = resolveBossAbilityVisual(kind, 0.5, 0.5, true, Number.NaN, scratch);
        expect(nanFlash).toBe(scratch);
        expect(nanFlash.ringColor).toBe(flashRing);
        expect(nanFlash.coreColor).toBe(flashCore);
        expect(nanFlash.accentColor).toBe(flashAccent);

        const negFlash = resolveBossAbilityVisual(kind, 0.5, 0.5, true, -0.5, scratch);
        expect(negFlash).toBe(scratch);
        expect(negFlash.ringColor).toBe(steadyRing);
        expect(negFlash.coreColor).toBe(steadyCore);
        expect(negFlash.accentColor).toBe(steadyAccent);

        const highFlash = resolveBossAbilityVisual(kind, 0.5, 0.5, true, 2.5, scratch);
        expect(highFlash).toBe(scratch);
        expect(highFlash.ringColor).toBe(flashRing);
        expect(highFlash.coreColor).toBe(flashCore);
        expect(highFlash.accentColor).toBe(flashAccent);

        for (const [progress, pulse01] of samplePairs) {
          let prevRawRingLum = -1;
          let prevRawCoreLum = -1;
          let prevRawAccentLum = -1;
          let prevCompRingLum = -1;
          let prevCompCoreLum = -1;
          let prevCompAccentLum = -1;
          let prevLayeredLum = -1;

          for (let step = 0; step <= 100; step += 1) {
            const intensity = step / 100;
            const v = resolveBossAbilityVisual(kind, progress, pulse01, true, intensity, scratch);

            // Zero-GC contract: mutates caller scratch in place, returning exact same reference
            expect(v).toBe(scratch);

            // Exact endpoints at 0% and 100%
            if (step === 0) {
              expect(v.isSteady, `${kind} step=0 steady`).toBe(true);
              expect(v.ringColor, `${kind} step=0 ring`).toBe(steadyRing);
              expect(v.coreColor, `${kind} step=0 core`).toBe(steadyCore);
              expect(v.accentColor, `${kind} step=0 accent`).toBe(steadyAccent);
            } else if (step === 100) {
              expect(v.isSteady, `${kind} step=100 flash`).toBe(false);
              expect(v.ringColor, `${kind} step=100 ring`).toBe(flashRing);
              expect(v.coreColor, `${kind} step=100 core`).toBe(flashCore);
              expect(v.accentColor, `${kind} step=100 accent`).toBe(flashAccent);
            } else if (step === 1) {
              // Must NOT jump immediately to 100% flash colors on the 0% -> 1% step
              expect(v.ringColor, `${kind} step=1 ring not 100% cliff`).not.toBe(flashRing);
              expect(v.coreColor, `${kind} step=1 core not 100% cliff`).not.toBe(flashCore);
              expect(v.accentColor, `${kind} step=1 accent not 100% cliff`).not.toBe(flashAccent);
            } else if (step === 50) {
              // Midpoint must be strictly intermediate (not flat across 1%..100%)
              expect(v.ringColor, `${kind} step=50 ring != steady`).not.toBe(steadyRing);
              expect(v.ringColor, `${kind} step=50 ring != flash`).not.toBe(flashRing);
              expect(v.coreColor, `${kind} step=50 core != steady`).not.toBe(steadyCore);
              expect(v.coreColor, `${kind} step=50 core != flash`).not.toBe(flashCore);
              expect(v.accentColor, `${kind} step=50 accent != steady`).not.toBe(steadyAccent);
              expect(v.accentColor, `${kind} step=50 accent != flash`).not.toBe(flashAccent);
            }

            // WCAG 1.4.11 >= 3.0:1 contrast over #25282f asphalt at every step
            const ctx = `${kind} p=${progress} pulse=${pulse01} step=${step}%`;
            const ringBlended = blendOverBg(v.ringColor, v.ringAlpha, TIDEBRINGER_ASPHALT_HEX);
            const coreBlended = blendOverBg(v.coreColor, v.fillAlpha, TIDEBRINGER_ASPHALT_HEX);
            const accentBlended = blendOverBg(
              v.accentColor,
              v.accentAlpha,
              TIDEBRINGER_ASPHALT_HEX,
            );
            const layeredBlended = blendOverBg(v.coreColor, v.fillAlpha, ringBlended);

            expect(
              wcagContrastRatio(ringBlended, TIDEBRINGER_ASPHALT_HEX),
              `${ctx} ring WCAG`,
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              wcagContrastRatio(coreBlended, TIDEBRINGER_ASPHALT_HEX),
              `${ctx} core WCAG`,
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              wcagContrastRatio(accentBlended, TIDEBRINGER_ASPHALT_HEX),
              `${ctx} accent WCAG`,
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              wcagContrastRatio(layeredBlended, TIDEBRINGER_ASPHALT_HEX),
              `${ctx} layered WCAG`,
            ).toBeGreaterThanOrEqual(3.0);

            const rawRingLum = relativeLuminance(v.ringColor);
            const rawCoreLum = relativeLuminance(v.coreColor);
            const rawAccentLum = relativeLuminance(v.accentColor);
            const compRingLum = compositedLuminanceOverBg(
              v.ringColor,
              v.ringAlpha,
              TIDEBRINGER_ASPHALT_HEX,
            );
            const compCoreLum = compositedLuminanceOverBg(
              v.coreColor,
              v.fillAlpha,
              TIDEBRINGER_ASPHALT_HEX,
            );
            const compAccentLum = compositedLuminanceOverBg(
              v.accentColor,
              v.accentAlpha,
              TIDEBRINGER_ASPHALT_HEX,
            );
            const layeredLum = layeredCompositedLuminanceOverBg(
              v.ringColor,
              v.ringAlpha,
              v.coreColor,
              v.fillAlpha,
              TIDEBRINGER_ASPHALT_HEX,
            );

            if (step > 0) {
              // Monotonically non-decreasing luminance across 0%..100%
              expect(rawRingLum, `${ctx} raw ring monotonic`).toBeGreaterThanOrEqual(
                prevRawRingLum - 1e-12,
              );
              expect(rawCoreLum, `${ctx} raw core monotonic`).toBeGreaterThanOrEqual(
                prevRawCoreLum - 1e-12,
              );
              expect(rawAccentLum, `${ctx} raw accent monotonic`).toBeGreaterThanOrEqual(
                prevRawAccentLum - 1e-12,
              );
              expect(compRingLum, `${ctx} comp ring monotonic`).toBeGreaterThanOrEqual(
                prevCompRingLum - 1e-12,
              );
              expect(compCoreLum, `${ctx} comp core monotonic`).toBeGreaterThanOrEqual(
                prevCompCoreLum - 1e-12,
              );
              expect(compAccentLum, `${ctx} comp accent monotonic`).toBeGreaterThanOrEqual(
                prevCompAccentLum - 1e-12,
              );
              expect(layeredLum, `${ctx} layered monotonic`).toBeGreaterThanOrEqual(
                prevLayeredLum - 1e-12,
              );

              // Adjacent 1% step luminance delta must stay small (zero 0%->1% binary cliff)
              const maxStepDelta = step === 1 ? 0.005 : 0.015;
              expect(rawRingLum - prevRawRingLum, `${ctx} raw ring step delta`).toBeLessThanOrEqual(
                maxStepDelta,
              );
              expect(rawCoreLum - prevRawCoreLum, `${ctx} raw core step delta`).toBeLessThanOrEqual(
                maxStepDelta,
              );
              expect(
                rawAccentLum - prevRawAccentLum,
                `${ctx} raw accent step delta`,
              ).toBeLessThanOrEqual(maxStepDelta);
              expect(
                compRingLum - prevCompRingLum,
                `${ctx} comp ring step delta`,
              ).toBeLessThanOrEqual(maxStepDelta);
              expect(
                compCoreLum - prevCompCoreLum,
                `${ctx} comp core step delta`,
              ).toBeLessThanOrEqual(maxStepDelta);
              expect(
                compAccentLum - prevCompAccentLum,
                `${ctx} comp accent step delta`,
              ).toBeLessThanOrEqual(maxStepDelta);
              expect(
                layeredLum - prevLayeredLum,
                `${ctx} layered step delta`,
              ).toBeLessThanOrEqual(maxStepDelta);
            }

            prevRawRingLum = rawRingLum;
            prevRawCoreLum = rawCoreLum;
            prevRawAccentLum = rawAccentLum;
            prevCompRingLum = compRingLum;
            prevCompCoreLum = compCoreLum;
            prevCompAccentLum = compAccentLum;
            prevLayeredLum = layeredLum;
          }
        }
      }
    });
  });
});
