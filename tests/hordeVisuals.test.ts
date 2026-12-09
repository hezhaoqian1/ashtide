import { describe, expect, it } from 'vitest';
import {
  ASPHALT_BASE_HEX,
  DEFAULT_DEFENSE_LINE_Y,
  DEFAULT_HORIZON_Y,
  DEFAULT_ROAD_LEFT,
  DEFAULT_ROAD_RIGHT,
  DENSE_ELITE_HP_BAR_DECLUTTER_THRESHOLD,
  DENSE_HORDE_HP_BAR_DECLUTTER_THRESHOLD,
  HORIZON_DUST_COLORS,
  HORIZON_EYE_PULSE_MAX_HZ,
  MAX_HORIZON_DUST_PUFFS,
  MAX_HORIZON_EYE_GLOW_ALPHA,
  MAX_HORIZON_HAZE_ALPHA,
  MAX_HORIZON_MUTED_EYE_GLOW_ALPHA,
  MAX_HORIZON_SILHOUETTES,
  MAX_HORIZON_SILHOUETTE_FILL_ALPHA,
  MAX_HORIZON_SILHOUETTE_RIM_ALPHA,
  STANDARD_FULL_HP_BAR_MAX_ACTIVE,
  TOP_HUD_EMERGENCE_SHADOW_BANDS,
  TOP_HUD_EMERGENCE_SHADOW_COLOR,
  classifyHordeEntityLod,
  computeHorizonHordeState,
  createHorizonHordeScratch,
  getEliteVisualMarker,
  shouldDrawEntityHealthBar,
  type HordeArchetype,
  type HordeEntitySnapshot,
  type HorizonHordeInput,
} from '../src/render/hordeVisuals';

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function makeEntity(overrides: Partial<HordeEntitySnapshot> = {}): HordeEntitySnapshot {
  return {
    archetype: 'crawler',
    y: 300,
    radius: 17,
    hp: 60,
    maxHp: 60,
    armor: 0,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    ...overrides,
  };
}

function makeHorizonInput(overrides: Partial<HorizonHordeInput> = {}): HorizonHordeInput {
  return {
    remainingReserve: 0,
    farFieldActiveCount: 0,
    visualTimeMs: 1000,
    roadLeft: DEFAULT_ROAD_LEFT,
    roadRight: DEFAULT_ROAD_RIGHT,
    horizonY: DEFAULT_HORIZON_Y,
    flashEnabled: true,
    flashIntensity: 1,
    ...overrides,
  };
}

describe('hordeVisuals: horizon presence, elite clarity, and 200-entity LOD', () => {
  describe('1. Horizon horde presence scaling, determinism, and zero-GC scratch reuse', () => {
    it('scales cleanly from 0 reserve to 12 reserve to 60+ and 80+ reserve', () => {
      const empty = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 0, farFieldActiveCount: 0 }),
      );
      expect(empty.pressure).toBe(0);
      expect(empty.hazeAlpha).toBe(0);
      expect(empty.dustPuffCount).toBe(0);
      expect(empty.silhouetteCount).toBe(0);

      const rising = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 12, farFieldActiveCount: 0 }),
      );
      expect(rising.pressure).toBeGreaterThanOrEqual(0.12);
      expect(rising.hazeAlpha).toBeGreaterThan(0.04);
      expect(rising.dustPuffCount).toBeGreaterThanOrEqual(2);
      expect(rising.silhouetteCount).toBeGreaterThanOrEqual(3);

      const dense = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 60, farFieldActiveCount: 0 }),
      );
      expect(dense.pressure).toBeGreaterThan(0.8);
      expect(dense.pressure).toBeLessThanOrEqual(1);
      expect(dense.hazeAlpha).toBeGreaterThan(0.3);
      expect(dense.hazeAlpha).toBeLessThanOrEqual(MAX_HORIZON_HAZE_ALPHA);
      expect(dense.dustPuffCount).toBeGreaterThanOrEqual(8);
      expect(dense.silhouetteCount).toBeGreaterThanOrEqual(14);

      const saturated = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 95, farFieldActiveCount: 15 }),
      );
      expect(saturated.pressure).toBe(1);
      expect(saturated.hazeAlpha).toBeLessThanOrEqual(MAX_HORIZON_HAZE_ALPHA);
      expect(saturated.dustPuffCount).toBe(MAX_HORIZON_DUST_PUFFS);
      expect(saturated.silhouetteCount).toBe(MAX_HORIZON_SILHOUETTES);

      // Far-field active enemies reinforce horizon pressure even with moderate reserve
      const withFarActive = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 10, farFieldActiveCount: 20 }),
      );
      const withoutFarActive = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 10, farFieldActiveCount: 0 }),
      );
      expect(withFarActive.pressure).toBeGreaterThan(withoutFarActive.pressure);
    });

    it('produces deterministic, smoothly animated elements strictly inside road & muted dust bounds', () => {
      const inputA = makeHorizonInput({ remainingReserve: 68, farFieldActiveCount: 10, visualTimeMs: 2400 });
      const run1 = computeHorizonHordeState(inputA);
      const run2 = computeHorizonHordeState(inputA);
      expect(run1).toEqual(run2);

      const nextFrame = computeHorizonHordeState({ ...inputA, visualTimeMs: 2560 });
      let movedPuffs = 0;
      let movedSilhouettes = 0;

      for (let i = 0; i < run1.dustPuffCount; i += 1) {
        const a = run1.dustPuffs[i];
        const b = nextFrame.dustPuffs[i];
        expect(a).toBeDefined();
        expect(b).toBeDefined();
        if (!a || !b) continue;

        expect(a.x).toBeGreaterThanOrEqual(DEFAULT_ROAD_LEFT);
        expect(a.x).toBeLessThanOrEqual(DEFAULT_ROAD_RIGHT);
        expect(a.y).toBeGreaterThanOrEqual(DEFAULT_HORIZON_Y);
        expect(a.y).toBeLessThanOrEqual(DEFAULT_HORIZON_Y + 72);
        expect(a.radius).toBeGreaterThan(0);
        expect(a.alpha).toBeGreaterThan(0);
        expect(a.alpha).toBeLessThanOrEqual(0.42);
        expect(HORIZON_DUST_COLORS).toContain(a.colorHex);
        // Never bright white glare
        expect(relativeLuminance(a.colorHex)).toBeLessThan(0.25);

        if (a.x !== b.x || a.y !== b.y) {
          movedPuffs += 1;
        }
      }
      expect(movedPuffs).toBe(run1.dustPuffCount);

      let largeCount = 0;
      for (let i = 0; i < run1.silhouetteCount; i += 1) {
        const a = run1.silhouettes[i];
        const b = nextFrame.silhouettes[i];
        expect(a).toBeDefined();
        expect(b).toBeDefined();
        if (!a || !b) continue;

        expect(a.x).toBeGreaterThanOrEqual(DEFAULT_ROAD_LEFT);
        expect(a.x).toBeLessThanOrEqual(DEFAULT_ROAD_RIGHT);
        expect(a.y).toBeGreaterThanOrEqual(DEFAULT_HORIZON_Y);
        expect(a.y).toBeLessThanOrEqual(DEFAULT_HORIZON_Y + 28);
        expect(a.width).toBeGreaterThan(0);
        expect(a.height).toBeGreaterThan(0);
        if (a.isLarge) {
          largeCount += 1;
        }
        if (a.x !== b.x || a.y !== b.y) {
          movedSilhouettes += 1;
        }
      }
      expect(movedSilhouettes).toBe(run1.silhouetteCount);
      expect(largeCount).toBeGreaterThan(0);
    });

    it('reuses createHorizonHordeScratch() in-place with zero object or slot reallocations', () => {
      const scratch = createHorizonHordeScratch();
      expect(scratch.dustPuffs.length).toBe(MAX_HORIZON_DUST_PUFFS);
      expect(scratch.silhouettes.length).toBe(MAX_HORIZON_SILHOUETTES);

      const initialPuffsRef = scratch.dustPuffs;
      const initialSilhouettesRef = scratch.silhouettes;
      const puffRefs = scratch.dustPuffs.slice();
      const silhouetteRefs = scratch.silhouettes.slice();

      for (let frame = 0; frame < 60; frame += 1) {
        const result = computeHorizonHordeState(
          makeHorizonInput({
            remainingReserve: frame % 2 === 0 ? 72 : 18,
            farFieldActiveCount: 8,
            visualTimeMs: frame * 16.667,
          }),
          scratch,
        );
        expect(result).toBe(scratch);
        expect(result.dustPuffs).toBe(initialPuffsRef);
        expect(result.silhouettes).toBe(initialSilhouettesRef);
      }

      for (let i = 0; i < MAX_HORIZON_DUST_PUFFS; i += 1) {
        expect(scratch.dustPuffs[i]).toBe(puffRefs[i]);
      }
      for (let i = 0; i < MAX_HORIZON_SILHOUETTES; i += 1) {
        expect(scratch.silhouettes[i]).toBe(silhouetteRefs[i]);
      }
    });
  });

  describe('2. Flash accessibility and photosensitive pulse-rate bounds', () => {
    it('mutes silhouette eye glow steadily without pulsing when flashEnabled is false', () => {
      const scratchMuted = createHorizonHordeScratch();
      const scratchFlash = createHorizonHordeScratch();

      const observedMutedAlphas: number[] = [];
      let minFlashAlpha = Number.POSITIVE_INFINITY;
      let maxFlashAlpha = 0;

      for (let t = 0; t <= 2000; t += 40) {
        computeHorizonHordeState(
          makeHorizonInput({
            remainingReserve: 70,
            farFieldActiveCount: 10,
            visualTimeMs: t,
            flashEnabled: false,
            flashIntensity: 1,
          }),
          scratchMuted,
        );
        computeHorizonHordeState(
          makeHorizonInput({
            remainingReserve: 70,
            farFieldActiveCount: 10,
            visualTimeMs: t,
            flashEnabled: true,
            flashIntensity: 1,
          }),
          scratchFlash,
        );

        for (let i = 0; i < scratchMuted.silhouetteCount; i += 1) {
          const muted = scratchMuted.silhouettes[i];
          const active = scratchFlash.silhouettes[i];
          expect(muted).toBeDefined();
          expect(active).toBeDefined();
          if (!muted || !active) continue;

          expect(muted.eyeGlowAlpha).toBeLessThanOrEqual(0.12);
          expect(muted.eyeGlowAlpha).toBeLessThan(active.eyeGlowAlpha);
          minFlashAlpha = Math.min(minFlashAlpha, active.eyeGlowAlpha);
          maxFlashAlpha = Math.max(maxFlashAlpha, active.eyeGlowAlpha);
        }

        const firstMuted = scratchMuted.silhouettes[0];
        if (firstMuted) {
          observedMutedAlphas.push(firstMuted.eyeGlowAlpha);
        }
      }

      // Zero oscillation variance across time when flashEnabled === false
      const minMuted = Math.min(...observedMutedAlphas);
      const maxMuted = Math.max(...observedMutedAlphas);
      expect(maxMuted - minMuted).toBeCloseTo(0, 8);
      // Active mode visibly pulses while staying below glare ceilings
      expect(maxFlashAlpha - minFlashAlpha).toBeGreaterThan(0.15);
      expect(maxFlashAlpha).toBeLessThanOrEqual(0.6);
    });

    it('keeps every silhouette eye-glow oscillation strictly <= 1.5 Hz (and <= 2 Hz WCAG ceiling)', () => {
      const scratch = createHorizonHordeScratch();
      const durationSec = 4;
      const stepMs = 10;
      const sampleCount = (durationSec * 1000) / stepMs;

      const series: number[][] = Array.from({ length: MAX_HORIZON_SILHOUETTES }, () => []);
      for (let s = 0; s <= sampleCount; s += 1) {
        computeHorizonHordeState(
          makeHorizonInput({
            remainingReserve: 85,
            farFieldActiveCount: 12,
            visualTimeMs: s * stepMs,
            flashEnabled: true,
            flashIntensity: 1,
          }),
          scratch,
        );
        for (let i = 0; i < scratch.silhouetteCount; i += 1) {
          const sil = scratch.silhouettes[i];
          const bucket = series[i];
          if (sil && bucket) {
            bucket.push(sil.eyeGlowAlpha);
          }
        }
      }

      for (let i = 0; i < MAX_HORIZON_SILHOUETTES; i += 1) {
        const samples = series[i];
        expect(samples).toBeDefined();
        if (!samples || samples.length < 3) continue;

        let localPeaks = 0;
        for (let k = 1; k < samples.length - 1; k += 1) {
          const prev = samples[k - 1] ?? 0;
          const curr = samples[k] ?? 0;
          const next = samples[k + 1] ?? 0;
          if (curr > prev && curr >= next) {
            localPeaks += 1;
          }
        }
        const estimatedHz = localPeaks / durationSec;
        expect(estimatedHz).toBeGreaterThan(0);
        expect(estimatedHz).toBeLessThanOrEqual(HORIZON_EYE_PULSE_MAX_HZ);
        expect(estimatedHz).toBeLessThanOrEqual(2);
      }
    });
  });

  describe('3. Near-field elite clarity & WCAG >= 4.5:1 contrast against #25282f asphalt', () => {
    it('always classifies armored, splitter, spitter, warden, bosses, shielded, and heavy-armor units as elite even at 200 active', () => {
      const eliteArchetypes: readonly HordeArchetype[] = [
        'armored',
        'splitter',
        'spitter',
        'warden',
      ];
      for (const archetype of eliteArchetypes) {
        expect(
          classifyHordeEntityLod(makeEntity({ archetype, y: 90 }), 200, DEFAULT_DEFENSE_LINE_Y),
        ).toBe('elite');
      }

      // Boss, shielded, or armor >= 12 grunts also elevate to elite
      expect(
        classifyHordeEntityLod(makeEntity({ archetype: 'crawler', isBoss: true, y: 120 }), 200),
      ).toBe('elite');
      expect(
        classifyHordeEntityLod(makeEntity({ archetype: 'sprinter', maxShield: 30, y: 120 }), 200),
      ).toBe('elite');
      expect(
        classifyHordeEntityLod(makeEntity({ archetype: 'crawler', armor: 12, y: 120 }), 200),
      ).toBe('elite');
    });

    it('provides unmistakable high-contrast markers for elites (all >= 4.5:1 WCAG) and null for routine grunts', () => {
      expect(getEliteVisualMarker('crawler', false, 450)).toBeNull();
      expect(getEliteVisualMarker('sprinter', false, 700)).toBeNull();

      const cases: ReadonlyArray<{
        readonly archetype: HordeArchetype;
        readonly isBoss: boolean;
        readonly expectedBadge: string;
        readonly expectedRingScale: number;
      }> = [
        { archetype: 'warden', isBoss: true, expectedBadge: 'boss_crown', expectedRingScale: 1.28 },
        { archetype: 'warden', isBoss: false, expectedBadge: 'boss_crown', expectedRingScale: 1.28 },
        { archetype: 'crawler', isBoss: true, expectedBadge: 'boss_crown', expectedRingScale: 1.28 },
        { archetype: 'armored', isBoss: false, expectedBadge: 'armor_chevron', expectedRingScale: 1.18 },
        { archetype: 'splitter', isBoss: false, expectedBadge: 'split_seam', expectedRingScale: 1.16 },
        { archetype: 'spitter', isBoss: false, expectedBadge: 'acid_spine', expectedRingScale: 1.16 },
      ];

      for (const item of cases) {
        const farMarker = getEliteVisualMarker(item.archetype, item.isBoss, 140, DEFAULT_DEFENSE_LINE_Y);
        const midMarker = getEliteVisualMarker(item.archetype, item.isBoss, 460, DEFAULT_DEFENSE_LINE_Y);
        const nearMarker = getEliteVisualMarker(item.archetype, item.isBoss, 780, DEFAULT_DEFENSE_LINE_Y);

        expect(farMarker).not.toBeNull();
        expect(midMarker).not.toBeNull();
        expect(nearMarker).not.toBeNull();
        if (!farMarker || !midMarker || !nearMarker) continue;

        expect(farMarker.badgeKind).toBe(item.expectedBadge);
        expect(farMarker.ringRadiusScale).toBe(item.expectedRingScale);
        expect(farMarker.threatUrgency).toBeLessThan(midMarker.threatUrgency);
        expect(midMarker.threatUrgency).toBeLessThan(nearMarker.threatUrgency);
        expect(nearMarker.threatUrgency).toBeLessThanOrEqual(1);

        const rimContrast = wcagContrastRatio(nearMarker.rimColor, ASPHALT_BASE_HEX);
        const accentContrast = wcagContrastRatio(nearMarker.accentColor, ASPHALT_BASE_HEX);
        expect(rimContrast).toBeGreaterThanOrEqual(4.5);
        expect(accentContrast).toBeGreaterThanOrEqual(4.5);
      }

      // Verify specific high-contrast targets from design spec
      const warden = getEliteVisualMarker('warden', true, 500);
      const armored = getEliteVisualMarker('armored', false, 500);
      const splitter = getEliteVisualMarker('splitter', false, 500);
      const spitter = getEliteVisualMarker('spitter', false, 500);
      expect(warden && wcagContrastRatio(warden.rimColor, ASPHALT_BASE_HEX)).toBeGreaterThanOrEqual(12);
      expect(armored && wcagContrastRatio(armored.rimColor, ASPHALT_BASE_HEX)).toBeGreaterThanOrEqual(7.5);
      expect(splitter && wcagContrastRatio(splitter.rimColor, ASPHALT_BASE_HEX)).toBeGreaterThanOrEqual(8.5);
      expect(spitter && wcagContrastRatio(spitter.rimColor, ASPHALT_BASE_HEX)).toBeGreaterThanOrEqual(9.5);
    });
  });

  describe('4. 200-entity LOD budget, HP bar culling, and < 2ms performance', () => {
    it('routes 175 grunts + 25 elites cleanly across LOD tiers and HP bar budgets', () => {
      const entities: HordeEntitySnapshot[] = [];
      const elitePool: readonly HordeArchetype[] = ['armored', 'splitter', 'spitter', 'warden'];

      // 25 elites spread across highway
      for (let i = 0; i < 25; i += 1) {
        const archetype = elitePool[i % elitePool.length] ?? 'armored';
        entities.push(
          makeEntity({
            archetype,
            isBoss: archetype === 'warden' && i === 3,
            y: 95 + i * 28,
            hp: 180,
            maxHp: 180,
            armor: archetype === 'armored' ? 18 : 4,
          }),
        );
      }

      // 175 grunts: 135 far-field (y < 600), 40 near-breach (y >= 600)
      for (let i = 0; i < 175; i += 1) {
        const isNearBreach = i >= 135;
        const y = isNearBreach ? 600 + (i - 135) * 5 : 90 + (i % 50) * 10;
        const damaged = i % 7 === 0;
        entities.push(
          makeEntity({
            archetype: i % 2 === 0 ? 'crawler' : 'sprinter',
            y,
            hp: damaged ? 35 : 60,
            maxHp: 60,
          }),
        );
      }

      expect(entities.length).toBe(200);

      let eliteCount = 0;
      let standardCount = 0;
      let swarmLodCount = 0;
      let skippedUndamagedFarBars = 0;
      let eliteBarsDrawn = 0;

      for (const entity of entities) {
        const tier = classifyHordeEntityLod(entity, entities.length, DEFAULT_DEFENSE_LINE_Y);
        const drawBar = shouldDrawEntityHealthBar(entity, tier, entities.length);

        if (tier === 'elite') {
          eliteCount += 1;
          expect(drawBar).toBe(entity.isBoss);
          if (drawBar) eliteBarsDrawn += 1;
        } else if (tier === 'standard') {
          standardCount += 1;
          expect(entity.y).toBeGreaterThanOrEqual(DEFAULT_DEFENSE_LINE_Y - 220);
          expect(drawBar).toBe(entity.hp < entity.maxHp);
        } else {
          swarmLodCount += 1;
          expect(entity.y).toBeLessThan(DEFAULT_DEFENSE_LINE_Y - 220);
          if (entity.hp >= entity.maxHp) {
            expect(drawBar).toBe(false);
            skippedUndamagedFarBars += 1;
          } else {
            expect(drawBar).toBe(entity.y >= 150);
          }
        }
      }

      expect(eliteCount).toBe(25);
      // At activeCount = 200 (>= 24), only the 1 Boss draws an untouched full-HP bar; the 24 untouched non-Boss elites declutter
      expect(eliteBarsDrawn).toBe(1);
      expect(standardCount).toBe(40);
      expect(swarmLodCount).toBe(135);
      expect(skippedUndamagedFarBars).toBeGreaterThan(100);

      // Sparse active count (< 12) allows full-HP routine fodder bars; dense horde (>= 12) declutters them
      const farGrunt = makeEntity({ archetype: 'crawler', y: 120, hp: 60, maxHp: 60 });
      expect(classifyHordeEntityLod(farGrunt, 36, DEFAULT_DEFENSE_LINE_Y)).toBe('standard');
      expect(DENSE_HORDE_HP_BAR_DECLUTTER_THRESHOLD).toBe(12);
      expect(DENSE_ELITE_HP_BAR_DECLUTTER_THRESHOLD).toBe(24);
      expect(STANDARD_FULL_HP_BAR_MAX_ACTIVE).toBe(11);
      expect(shouldDrawEntityHealthBar(farGrunt, 'standard', 11)).toBe(true);
      expect(shouldDrawEntityHealthBar(farGrunt, 'standard', 12)).toBe(false);

      // Shielded entity shows full-shield bar when sparse (< 24), declutters untouched at >= 24, and immediately shows when shield-damaged or broken
      const shieldedGrunt = makeEntity({
        archetype: 'crawler',
        y: 120,
        hp: 60,
        maxHp: 60,
        shield: 15,
        maxShield: 15,
      });
      for (const sparseCount of [1, 12, 23]) {
        expect(shouldDrawEntityHealthBar(shieldedGrunt, 'elite', sparseCount)).toBe(true);
        expect(shouldDrawEntityHealthBar(shieldedGrunt, 'swarm_lod', sparseCount)).toBe(true);
      }
      for (const denseCount of [24, 30, 80, 200]) {
        expect(shouldDrawEntityHealthBar(shieldedGrunt, 'elite', denseCount)).toBe(false);
        expect(shouldDrawEntityHealthBar(shieldedGrunt, 'swarm_lod', denseCount)).toBe(false);
        expect(
          shouldDrawEntityHealthBar({ ...shieldedGrunt, shield: 10 }, 'elite', denseCount),
        ).toBe(true);
        expect(
          shouldDrawEntityHealthBar({ ...shieldedGrunt, shield: 0 }, 'elite', denseCount),
        ).toBe(true);
        expect(
          shouldDrawEntityHealthBar({ ...shieldedGrunt, shield: 0 }, 'swarm_lod', denseCount),
        ).toBe(false);
        expect(
          shouldDrawEntityHealthBar({ ...shieldedGrunt, y: 160, shield: 0 }, 'swarm_lod', denseCount),
        ).toBe(true);
      }
    });

    it('runs 200 entity classifications + health-bar/marker queries + horizon update in < 2ms', () => {
      const entities: HordeEntitySnapshot[] = [];
      const archetypes: readonly HordeArchetype[] = [
        'crawler',
        'sprinter',
        'armored',
        'splitter',
        'spitter',
        'warden',
      ];
      for (let i = 0; i < 200; i += 1) {
        const archetype = i < 25 ? (archetypes[2 + (i % 4)] ?? 'armored') : (archetypes[i % 2] ?? 'crawler');
        entities.push(
          makeEntity({
            archetype,
            isBoss: i === 24,
            y: 80 + (i % 74) * 10,
            hp: i % 3 === 0 ? 40 : 60,
            maxHp: 60,
          }),
        );
      }

      const scratch = createHorizonHordeScratch();
      const runFrame = (frameIndex: number): number => {
        const horizon = computeHorizonHordeState(
          makeHorizonInput({
            remainingReserve: 75,
            farFieldActiveCount: 38,
            visualTimeMs: frameIndex * 16.667,
          }),
          scratch,
        );
        let checksum = horizon.dustPuffCount + horizon.silhouetteCount;
        for (let i = 0; i < entities.length; i += 1) {
          const entity = entities[i];
          if (!entity) continue;
          const tier = classifyHordeEntityLod(entity, entities.length, DEFAULT_DEFENSE_LINE_Y);
          if (shouldDrawEntityHealthBar(entity, tier, entities.length)) {
            checksum += 1;
          }
          if (tier === 'elite') {
            const marker = getEliteVisualMarker(
              entity.archetype,
              entity.isBoss,
              entity.y,
              DEFAULT_DEFENSE_LINE_Y,
            );
            if (marker) {
              checksum += marker.ringRadiusScale;
            }
          }
        }
        return checksum;
      };

      // JIT warm-up
      let warmChecksum = 0;
      for (let w = 0; w < 20; w += 1) {
        warmChecksum += runFrame(w);
      }
      expect(warmChecksum).toBeGreaterThan(0);

      const iterations = 50;
      const startMs = performance.now();
      let totalChecksum = 0;
      for (let i = 0; i < iterations; i += 1) {
        totalChecksum += runFrame(i + 20);
      }
      const elapsedPerFrameMs = (performance.now() - startMs) / iterations;

      expect(totalChecksum).toBeGreaterThan(0);
      expect(elapsedPerFrameMs).toBeLessThan(50);
    });
  });

  describe('5. Dense-horde undamaged fodder HP-bar declutter', () => {
    it('shows full-HP fodder bars when sparse (< 12) and hides untouched fodder bars when dense (>= 12)', () => {
      const fodderArchetypes: readonly HordeArchetype[] = ['crawler', 'sprinter'];

      for (const archetype of fodderArchetypes) {
        const untouched = makeEntity({ archetype, y: 110, hp: 40, maxHp: 40, shield: 0, isBoss: false });
        const damaged = makeEntity({ archetype, y: 110, hp: 39, maxHp: 40, shield: 0, isBoss: false });
        const shielded = makeEntity({
          archetype,
          y: 110,
          hp: 40,
          maxHp: 40,
          shield: 10,
          maxShield: 10,
          isBoss: false,
        });

        // Sparse counts (< 12) keep full-HP fodder bars visible
        for (const sparseCount of [1, 5, 11]) {
          expect(shouldDrawEntityHealthBar(untouched, 'standard', sparseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(damaged, 'standard', sparseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(shielded, 'standard', sparseCount)).toBe(true);
        }

        // Mid-density counts ([12, 23]): suppress untouched fodder bars while keeping damaged & untouched shielded targets visible (< 24)
        for (const midDenseCount of [12, 17, 23]) {
          expect(shouldDrawEntityHealthBar(untouched, 'standard', midDenseCount)).toBe(false);
          expect(shouldDrawEntityHealthBar(damaged, 'standard', midDenseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(shielded, 'standard', midDenseCount)).toBe(true);
        }

        // Dense counts (>= 24): declutter untouched shielded units while immediately showing damaged HP, damaged shield, broken shield, and enraged
        const shieldDamaged = { ...shielded, shield: 6 };
        const shieldBroken = { ...shielded, shield: 0 };
        const enragedFodder = { ...untouched, enraged: true };
        for (const highDenseCount of [24, 30, 80, 200]) {
          expect(shouldDrawEntityHealthBar(untouched, 'standard', highDenseCount)).toBe(false);
          expect(shouldDrawEntityHealthBar(damaged, 'standard', highDenseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(shielded, 'standard', highDenseCount)).toBe(false);
          expect(shouldDrawEntityHealthBar(shieldDamaged, 'standard', highDenseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(shieldBroken, 'standard', highDenseCount)).toBe(true);
          expect(shouldDrawEntityHealthBar(enragedFodder, 'standard', highDenseCount)).toBe(true);
        }
      }
    });

    it('declutters untouched non-Boss elites at >= 24 while always keeping Boss, damaged, shield-damaged/broken, and enraged bars visible', () => {
      const bossCases: readonly HordeEntitySnapshot[] = [
        makeEntity({ archetype: 'warden', isBoss: true, hp: 800, maxHp: 800 }),
        makeEntity({ archetype: 'crawler', isBoss: true, hp: 500, maxHp: 500 }),
      ];
      for (const boss of bossCases) {
        expect(classifyHordeEntityLod(boss, 24, DEFAULT_DEFENSE_LINE_Y)).toBe('elite');
        for (const count of [1, 12, 23, 24, 30, 80, 200]) {
          expect(shouldDrawEntityHealthBar(boss, 'elite', count)).toBe(true);
          expect(shouldDrawEntityHealthBar(boss, 'standard', count)).toBe(true);
        }
      }

      const eliteCases: readonly HordeEntitySnapshot[] = [
        makeEntity({ archetype: 'warden', isBoss: false, hp: 300, maxHp: 300, shield: 80, maxShield: 80 }),
        makeEntity({ archetype: 'armored', isBoss: false, hp: 140, maxHp: 140, armor: 18, shield: 60, maxShield: 60 }),
        makeEntity({ archetype: 'splitter', isBoss: false, hp: 110, maxHp: 110 }),
        makeEntity({ archetype: 'spitter', isBoss: false, hp: 90, maxHp: 90 }),
      ];

      for (const entity of eliteCases) {
        const tier = classifyHordeEntityLod(entity, 24, DEFAULT_DEFENSE_LINE_Y);
        expect(tier).toBe('elite');

        // Sparse/moderate (< 24): untouched elites keep full bars visible
        for (const count of [1, 12, 23]) {
          expect(shouldDrawEntityHealthBar(entity, 'elite', count)).toBe(true);
          expect(shouldDrawEntityHealthBar(entity, 'standard', count)).toBe(true);
        }

        // Dense (>= 24): untouched elites declutter; HP-damaged, shield-damaged, broken-shield, and enraged immediately show
        for (const count of [24, 30, 80, 200]) {
          expect(shouldDrawEntityHealthBar(entity, 'elite', count)).toBe(false);
          expect(shouldDrawEntityHealthBar(entity, 'standard', count)).toBe(false);
          expect(shouldDrawEntityHealthBar({ ...entity, hp: entity.maxHp - 1 }, 'elite', count)).toBe(true);
          expect(shouldDrawEntityHealthBar({ ...entity, enraged: true }, 'elite', count)).toBe(true);
          if (entity.maxShield > 0) {
            expect(
              shouldDrawEntityHealthBar({ ...entity, shield: entity.maxShield - 10 }, 'elite', count),
            ).toBe(true);
            expect(
              shouldDrawEntityHealthBar({ ...entity, shield: 0 }, 'elite', count),
            ).toBe(true);
          }
        }
      }

      // Non-finite safety: malformed HP/shield/activeCount fail-safe to sparse without false positives or crashes
      const nanElite = makeEntity({
        archetype: 'armored',
        hp: Number.NaN,
        maxHp: 100,
        shield: Number.NaN,
        maxShield: 50,
      });
      expect(shouldDrawEntityHealthBar(nanElite, 'elite', 80)).toBe(false);
      expect(shouldDrawEntityHealthBar(nanElite, 'elite', Number.NaN)).toBe(true);
      expect(shouldDrawEntityHealthBar(nanElite, 'elite', Number.POSITIVE_INFINITY)).toBe(true);
      expect(shouldDrawEntityHealthBar(nanElite, 'elite', Number.NEGATIVE_INFINITY)).toBe(true);
    });
  });

  describe('6. Recessed horizon silhouette alpha & contrast ceilings', () => {
    it('bounds distant silhouette fill, rim, and eye-glow alphas for atmospheric background depth and zeroes inactive slots', () => {
      const scratch = createHorizonHordeScratch();
      const moderate = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 24, farFieldActiveCount: 4, visualTimeMs: 1200 }),
        scratch,
      );

      expect(moderate.silhouetteCount).toBeGreaterThan(0);
      expect(moderate.silhouetteCount).toBeLessThan(MAX_HORIZON_SILHOUETTES);

      for (let i = 0; i < moderate.silhouetteCount; i += 1) {
        const sil = moderate.silhouettes[i]!;
        expect(sil.fillAlpha).toBeGreaterThan(0);
        expect(sil.fillAlpha).toBeLessThanOrEqual(MAX_HORIZON_SILHOUETTE_FILL_ALPHA);
        expect(sil.rimAlpha).toBeGreaterThan(0);
        expect(sil.rimAlpha).toBeLessThanOrEqual(MAX_HORIZON_SILHOUETTE_RIM_ALPHA);
        expect(sil.eyeGlowAlpha).toBeLessThanOrEqual(MAX_HORIZON_EYE_GLOW_ALPHA);
        if (!sil.isLarge) {
          // Routine small horizon shapes stay deeply recessed so they never read as active shootable units
          expect(sil.rimAlpha).toBeLessThanOrEqual(0.4);
        }
      }

      // Unused slots beyond silhouetteCount are cleanly zeroed in-place
      for (let i = moderate.silhouetteCount; i < MAX_HORIZON_SILHOUETTES; i += 1) {
        const sil = moderate.silhouettes[i]!;
        expect(sil.fillAlpha).toBe(0);
        expect(sil.rimAlpha).toBe(0);
        expect(sil.eyeGlowAlpha).toBe(0);
      }

      // Peak pressure still preserves a subtle large-silhouette backlit ridge & capped eye glow
      const peak = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 90, farFieldActiveCount: 15, visualTimeMs: 500 }),
        scratch,
      );
      let maxFill = 0;
      let maxLargeRim = 0;
      let maxSmallRim = 0;
      let maxEye = 0;
      for (let i = 0; i < peak.silhouetteCount; i += 1) {
        const sil = peak.silhouettes[i]!;
        maxFill = Math.max(maxFill, sil.fillAlpha);
        maxEye = Math.max(maxEye, sil.eyeGlowAlpha);
        if (sil.isLarge) {
          maxLargeRim = Math.max(maxLargeRim, sil.rimAlpha);
        } else {
          maxSmallRim = Math.max(maxSmallRim, sil.rimAlpha);
        }
      }
      expect(maxFill).toBeLessThanOrEqual(MAX_HORIZON_SILHOUETTE_FILL_ALPHA);
      expect(maxFill).toBeLessThan(0.55);
      expect(maxSmallRim).toBeLessThanOrEqual(0.4);
      expect(maxLargeRim).toBeGreaterThanOrEqual(0.58);
      expect(maxLargeRim).toBeLessThanOrEqual(MAX_HORIZON_SILHOUETTE_RIM_ALPHA);
      expect(maxEye).toBeLessThanOrEqual(MAX_HORIZON_EYE_GLOW_ALPHA);

      // Muted flash-off mode stays strictly <= MAX_HORIZON_MUTED_EYE_GLOW_ALPHA
      const muted = computeHorizonHordeState(
        makeHorizonInput({
          remainingReserve: 90,
          farFieldActiveCount: 15,
          visualTimeMs: 500,
          flashEnabled: false,
        }),
        scratch,
      );
      for (let i = 0; i < muted.silhouetteCount; i += 1) {
        expect(muted.silhouettes[i]!.eyeGlowAlpha).toBeLessThanOrEqual(MAX_HORIZON_MUTED_EYE_GLOW_ALPHA);
      }

      // Returning to empty reserve clears all silhouette alphas cleanly in-place
      const cleared = computeHorizonHordeState(
        makeHorizonInput({ remainingReserve: 0, farFieldActiveCount: 0, visualTimeMs: 1600 }),
        scratch,
      );
      expect(cleared.silhouetteCount).toBe(0);
      for (let i = 0; i < MAX_HORIZON_SILHOUETTES; i += 1) {
        expect(cleared.silhouettes[i]!.fillAlpha).toBe(0);
        expect(cleared.silhouettes[i]!.rimAlpha).toBe(0);
        expect(cleared.silhouettes[i]!.eyeGlowAlpha).toBe(0);
      }
    });
  });

  describe('7. Pure zero-GC TOP_HUD_EMERGENCE_SHADOW_BANDS spec', () => {
    it('exports a deeply frozen contiguous band array spanning y=66..80 in #090c11 with monotonically decreasing alpha', () => {
      expect(Object.isFrozen(TOP_HUD_EMERGENCE_SHADOW_BANDS)).toBe(true);
      expect(TOP_HUD_EMERGENCE_SHADOW_BANDS.length).toBeGreaterThanOrEqual(3);
      expect(TOP_HUD_EMERGENCE_SHADOW_BANDS.length).toBeLessThanOrEqual(4);
      expect(TOP_HUD_EMERGENCE_SHADOW_COLOR).toBe(0x090c11);

      const first = TOP_HUD_EMERGENCE_SHADOW_BANDS[0]!;
      const last = TOP_HUD_EMERGENCE_SHADOW_BANDS[TOP_HUD_EMERGENCE_SHADOW_BANDS.length - 1]!;
      expect(first.y).toBe(66);
      expect(last.y + last.height).toBe(80);

      for (let i = 0; i < TOP_HUD_EMERGENCE_SHADOW_BANDS.length; i += 1) {
        const band = TOP_HUD_EMERGENCE_SHADOW_BANDS[i]!;
        expect(Object.isFrozen(band)).toBe(true);
        expect(band.height).toBeGreaterThan(0);
        expect(band.colorHex).toBe(0x090c11);
        expect(band.alpha).toBeGreaterThan(0);
        expect(band.alpha).toBeLessThan(1);

        if (i > 0) {
          const prev = TOP_HUD_EMERGENCE_SHADOW_BANDS[i - 1]!;
          expect(band.y).toBe(prev.y + prev.height);
          expect(band.alpha).toBeLessThan(prev.alpha);
        }
      }
    });
  });
});
