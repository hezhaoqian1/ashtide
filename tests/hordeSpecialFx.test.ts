import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_FLASH_CREST_HEX,
  ASH_WARDER_FLASH_TEAL_HEX,
  ASH_WARDER_STEADY_TEAL_HEX,
} from '../src/render/ashlingVisuals';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config';
import {
  ACID_SPIT_FADE_MS,
  ACID_SPIT_FLASH_BOLT_COLOR,
  ACID_SPIT_FLASH_CORE_COLOR,
  ACID_SPIT_LIFE_MS,
  ACID_SPIT_MUZZLE_MS,
  ACID_SPIT_NON_FLASH_BOLT_COLOR,
  ACID_SPIT_NON_FLASH_CORE_COLOR,
  ACID_SPIT_TRAVEL_MS,
  BULWARK_AURA_MAX_FILL_ALPHA,
  BULWARK_AURA_PULSE_HZ,
  ENRAGED_PULSE_HZ,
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
  MAX_ACID_SPIT_BOLTS,
  MAX_ENRAGE_IGNITIONS,
  MAX_SPLIT_POD_BURSTS,
  MAX_VOLATILE_DETONATIONS,
  SPLIT_POD_FLASH_FILAMENT_COLOR,
  SPLIT_POD_FLASH_RING_COLOR,
  SPLIT_POD_LIFE_MS,
  SPLIT_POD_NON_FLASH_FILAMENT_COLOR,
  SPLIT_POD_NON_FLASH_RING_COLOR,
  VOLATILE_CORE_MAX_ALPHA,
  VOLATILE_CORE_PULSE_HZ,
  VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_FLASH_RING_COLOR,
  VOLATILE_DETONATE_LIFE_MS,
  VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
  createBulwarkAuraToneScratch,
  createEnragedVisualToneScratch,
  createVolatileCoreToneScratch,
  fillBulwarkAuraVisualTone,
  fillEnragedVisualTone,
  fillVolatileCoreVisualTone,
  resolveSwarmLodStyle,
  type SpitBoltVariant,
  type SwarmLodVisualFlags,
} from '../src/render/hordeSpecialFx';

const ASPHALT_HEX = 0x25282f;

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

function makeA11y(overrides: Partial<AccessibilitySettings> = {}): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    ...overrides,
  };
}

describe('hordeSpecialFx: swarm LOD styles, acid spit arcs, split pod ruptures, and WCAG accessibility', () => {
  describe('1. resolveSwarmLodStyle zero-GC identity reuse and WCAG contrast', () => {
    const ALL_SIX_ENEMY_KINDS: ReadonlyArray<{
      readonly label: string;
      readonly archetype: string;
      readonly kind: string;
      readonly expectedSpine: number;
      readonly expectedAccent: number;
      readonly isSpitter: boolean;
      readonly isSplitter: boolean;
      readonly isMite: boolean;
    }> = [
      {
        label: 'ember-spitter',
        archetype: 'spitter',
        kind: 'ember-spitter',
        expectedSpine: 0x263329,
        expectedAccent: 0x84cc16,
        isSpitter: true,
        isSplitter: false,
        isMite: false,
      },
      {
        label: 'fissure-husk',
        archetype: 'splitter',
        kind: 'fissure-husk',
        expectedSpine: 0x32263d,
        expectedAccent: 0xc084fc,
        isSpitter: false,
        isSplitter: true,
        isMite: false,
      },
      {
        label: 'ash-mite',
        archetype: 'sprinter',
        kind: 'ash-mite',
        expectedSpine: 0x292524,
        expectedAccent: 0xf59e0b,
        isSpitter: false,
        isSplitter: false,
        isMite: true,
      },
      {
        label: 'cinder-dart (sprinter)',
        archetype: 'sprinter',
        kind: 'cinder-dart',
        expectedSpine: 0x1b1f27,
        expectedAccent: 0xf59e0b,
        isSpitter: false,
        isSplitter: false,
        isMite: false,
      },
      {
        label: 'slag-carapace (armored)',
        archetype: 'armored',
        kind: 'slag-carapace',
        expectedSpine: 0x334155,
        expectedAccent: 0x94a3b8,
        isSpitter: false,
        isSplitter: false,
        isMite: false,
      },
      {
        label: 'ash-dragger (crawler default)',
        archetype: 'crawler',
        kind: 'ash-dragger',
        expectedSpine: 0x333842,
        expectedAccent: 0x9ca3af,
        isSpitter: false,
        isSplitter: false,
        isMite: false,
      },
    ];

    it('returns static frozen style objects with strict zero-GC identity reuse across all 6 enemy kinds', () => {
      const uniqueStyles = new Set<object>();

      for (const item of ALL_SIX_ENEMY_KINDS) {
        const first = resolveSwarmLodStyle(item.archetype, item.kind);
        const second = resolveSwarmLodStyle(item.archetype, item.kind);

        expect(first).toBe(second);
        expect(Object.isFrozen(first)).toBe(true);
        expect(first.spineColor).toBe(item.expectedSpine);
        expect(first.accentColor).toBe(item.expectedAccent);
        expect(first.isSpitter).toBe(item.isSpitter);
        expect(first.isSplitter).toBe(item.isSplitter);
        expect(first.isMite).toBe(item.isMite);
        uniqueStyles.add(first);
      }

      // All 6 enemy kinds map to 6 distinct frozen style entries
      expect(uniqueStyles.size).toBe(6);

      // Kind-only overrides and unknown fallback also reuse frozen static entries
      expect(resolveSwarmLodStyle('crawler', 'ember-spitter')).toBe(
        resolveSwarmLodStyle('spitter', ''),
      );
      expect(resolveSwarmLodStyle('crawler', 'fissure-husk')).toBe(
        resolveSwarmLodStyle('splitter', ''),
      );
      expect(resolveSwarmLodStyle('unknown-archetype', 'unknown-kind')).toBe(
        resolveSwarmLodStyle('crawler', 'ash-dragger'),
      );
    });

    it('satisfies WCAG >= 4.5:1 eye contrast and >= 3.0:1 accent contrast vs #25282f asphalt across all 6 enemy kinds', () => {
      expect(HORDE_FX_ASPHALT_HEX).toBe(ASPHALT_HEX);

      for (const item of ALL_SIX_ENEMY_KINDS) {
        const style = resolveSwarmLodStyle(item.archetype, item.kind);
        const eyeContrast = wcagContrastRatio(style.eyeColor, ASPHALT_HEX);
        const highlightContrast = wcagContrastRatio(style.eyeHighlightColor, ASPHALT_HEX);
        const accentContrast = wcagContrastRatio(style.accentColor, ASPHALT_HEX);

        expect(eyeContrast, `${item.label} eyeColor contrast`).toBeGreaterThanOrEqual(4.5);
        expect(highlightContrast, `${item.label} eyeHighlightColor contrast`).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(accentContrast, `${item.label} accentColor contrast`).toBeGreaterThanOrEqual(3.0);
      }
    });
  });

  describe('2. AcidSpitBolt travel interpolation, muzzle/impact timing, pool cap, NaN safety, and zero-GC reuse', () => {
    it('exports expected timing and pool capacity constants', () => {
      expect(MAX_ACID_SPIT_BOLTS).toBe(16);
      expect(ACID_SPIT_TRAVEL_MS).toBe(190);
      expect(ACID_SPIT_FADE_MS).toBe(210);
      expect(ACID_SPIT_LIFE_MS).toBe(400);
      expect(MAX_SPLIT_POD_BURSTS).toBe(12);
      expect(SPLIT_POD_LIFE_MS).toBe(280);
    });

    it('interpolates head source->target during 0..190ms, trails tail, fires early muzzle & late impact splash, and expires cleanly by 400ms', () => {
      const fx = new HordeSpecialFxController();
      const sourceX = 180;
      const sourceY = 200;
      const targetX = 270;
      const targetY = 820;

      expect(fx.isActive()).toBe(false);
      fx.triggerSpitterAttack(sourceX, sourceY, targetX, targetY, DEFAULT_ACCESSIBILITY);
      expect(fx.isActive()).toBe(true);

      // Live immediately at t = 0
      const spitsAtZero = fx.getActiveSpitsView();
      expect(spitsAtZero.length).toBe(1);
      const b0 = spitsAtZero[0]!;
      expect(b0.sourceX).toBe(sourceX);
      expect(b0.sourceY).toBe(sourceY);
      expect(b0.targetX).toBe(targetX);
      expect(b0.targetY).toBe(targetY);
      expect(b0.headX).toBeCloseTo(sourceX, 6);
      expect(b0.headY).toBeCloseTo(sourceY, 6);
      expect(b0.tailX).toBeCloseTo(sourceX, 6);
      expect(b0.tailY).toBeCloseTo(sourceY, 6);
      expect(b0.travelProgress).toBe(0);
      expect(b0.lifeProgress).toBe(0);
      expect(b0.muzzleAlpha).toBeGreaterThan(0.7);
      expect(b0.impactAlpha).toBe(0);
      expect(b0.impactRadius).toBeCloseTo(8, 6);

      let prevHeadY = b0.headY;
      let prevTailY = b0.tailY;
      let sawMuzzleFade = false;
      let sawPreImpactZero = false;
      let sawImpactOnset = false;
      let prevImpactRadius = b0.impactRadius;
      let maxImpactRadius = b0.impactRadius;

      for (let t = 10; t < ACID_SPIT_LIFE_MS; t += 10) {
        fx.update(10, DEFAULT_ACCESSIBILITY);
        const spits = fx.getActiveSpitsView();
        expect(spits.length).toBe(1);
        const bolt = spits[0]!;

        expect(bolt.headY).toBeGreaterThanOrEqual(prevHeadY - 1e-9);
        expect(bolt.tailY).toBeGreaterThanOrEqual(prevTailY - 1e-9);
        expect(bolt.tailY).toBeLessThan(bolt.headY);

        if (t < ACID_SPIT_TRAVEL_MS) {
          expect(bolt.headY).toBeGreaterThan(sourceY);
          expect(bolt.headY).toBeLessThan(targetY);
          expect(bolt.travelProgress).toBeCloseTo(t / ACID_SPIT_TRAVEL_MS, 6);
        } else {
          // During fade phase (190..400ms): head holds at target while tail catches up
          expect(bolt.headX).toBeCloseTo(targetX, 6);
          expect(bolt.headY).toBeCloseTo(targetY, 6);
          expect(bolt.travelProgress).toBe(1);
          expect(bolt.tailY).toBeGreaterThan(prevTailY);
          expect(bolt.impactRadius).toBeGreaterThanOrEqual(prevImpactRadius - 1e-9);
        }

        if (t === 70) {
          expect(bolt.muzzleAlpha).toBeGreaterThan(0);
          expect(bolt.muzzleAlpha).toBeLessThan(0.9);
          sawMuzzleFade = true;
        }
        if (t >= ACID_SPIT_MUZZLE_MS) {
          expect(bolt.muzzleAlpha).toBe(0);
        }

        if (bolt.travelProgress < 0.9) {
          expect(bolt.impactAlpha).toBe(0);
          sawPreImpactZero = true;
        } else {
          expect(bolt.impactAlpha).toBeGreaterThan(0);
          sawImpactOnset = true;
        }

        prevHeadY = bolt.headY;
        prevTailY = bolt.tailY;
        prevImpactRadius = bolt.impactRadius;
        if (bolt.impactRadius > maxImpactRadius) {
          maxImpactRadius = bolt.impactRadius;
        }
      }

      expect(sawMuzzleFade).toBe(true);
      expect(sawPreImpactZero).toBe(true);
      expect(sawImpactOnset).toBe(true);
      expect(maxImpactRadius).toBeGreaterThan(32);
      expect(maxImpactRadius).toBeLessThanOrEqual(34 + 1e-6);

      // Step to 400ms -> clean expiry
      fx.update(10, DEFAULT_ACCESSIBILITY);
      expect(fx.getActiveSpitsView().length).toBe(0);
      expect(fx.isActive()).toBe(false);
    });

    it('enforces pool cap <= 16 by evicting oldest active slot, guards NaN/Infinity, and reuses views zero-GC', () => {
      const fx = new HordeSpecialFxController();
      const spitsViewRef = fx.getActiveSpitsView();

      // Guard invalid coordinates without throwing or adding NaN entries
      fx.triggerSpitterAttack(Number.NaN, 150, 270, 820);
      fx.triggerSpitterAttack(180, Number.POSITIVE_INFINITY, 270, 820);
      fx.triggerSpitterAttack(180, 150, Number.NEGATIVE_INFINITY, 820);
      fx.triggerSpitterAttack(180, 150, 270, Number.NaN);
      expect(fx.getActiveSpitsView().length).toBe(0);
      expect(fx.isActive()).toBe(false);

      // Spawn a bright bolt first, age it by 50ms (< 340ms cd), then spawn 16 dim bolts:
      // [R65-F6] active bright===true slot (sourceX === 999) is preserved while oldest dim slot (100) is evicted
      fx.triggerSpitterAttack(999, 120, 270, 820);
      fx.update(50, DEFAULT_ACCESSIBILITY);
      for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
        fx.triggerSpitterAttack(100 + i * 10, 160, 270, 820);
      }

      const active = fx.getActiveSpitsView();
      expect(active).toBe(spitsViewRef);
      expect(active.length).toBe(MAX_ACID_SPIT_BOLTS);
      expect(active.some((b) => b.sourceX === 999 && b.bright)).toBe(true);
      expect(active.some((b) => b.sourceX === 100)).toBe(false);

      // Same-frame dim burst beyond cap evicts next oldest dim slot (110) in FIFO order
      fx.triggerSpitterAttack(555, 160, 270, 820);
      expect(fx.getActiveSpitsView().length).toBe(MAX_ACID_SPIT_BOLTS);
      expect(fx.getActiveSpitsView().some((b) => b.sourceX === 999 && b.bright)).toBe(true);
      expect(fx.getActiveSpitsView().some((b) => b.sourceX === 110)).toBe(false);
      expect(fx.getActiveSpitsView().some((b) => b.sourceX === 555)).toBe(true);

      // Zero-GC slot object identity reuse across updates & invalid dtMs safety
      const slotRef0 = active[0];
      fx.update(-40, DEFAULT_ACCESSIBILITY);
      fx.update(Number.NaN, DEFAULT_ACCESSIBILITY);
      fx.update(Number.POSITIVE_INFINITY, DEFAULT_ACCESSIBILITY);
      fx.update(16, DEFAULT_ACCESSIBILITY);
      expect(fx.getActiveSpitsView()).toBe(spitsViewRef);
      expect(fx.getActiveSpitsView()[0]).toBe(slotRef0);
      for (const b of fx.getActiveSpitsView()) {
        expect(Number.isFinite(b.headX)).toBe(true);
        expect(Number.isFinite(b.headY)).toBe(true);
        expect(Number.isFinite(b.trailAlpha)).toBe(true);
      }
    });
  });

  describe('3. SplitPodBurst 3-way downward filament geometry, ring expansion, pool cap, and zero-GC reuse', () => {
    it('expands ring radius*0.5->2.4 and 3-way downward filaments (-55/0/+55 deg, radius*0.4->2.1) and expires by 280ms', () => {
      const fx = new HordeSpecialFxController();
      const originX = 260;
      const originY = 340;
      const radius = 15;

      fx.triggerSplitterRupture(originX, originY, radius, DEFAULT_ACCESSIBILITY);
      expect(fx.isActive()).toBe(true);

      const view = fx.getActiveSplitsView();
      expect(view.length).toBe(1);
      const s0 = view[0]!;
      expect(s0.x).toBe(originX);
      expect(s0.y).toBe(originY);
      expect(s0.radius).toBe(radius);
      expect(s0.progress).toBe(0);
      expect(s0.ringRadius).toBeCloseTo(radius * 0.5, 6);

      // Verify exact 3-way downward fan geometry at t = 0
      const expectedStartLen = radius * 0.4;
      const rad55 = (55 * Math.PI) / 180;
      expect(s0.f0x).toBeLessThan(originX);
      expect(s0.f1x).toBe(originX);
      expect(s0.f2x).toBeGreaterThan(originX);
      expect(s0.f0y).toBeGreaterThan(originY);
      expect(s0.f1y).toBeGreaterThan(originY);
      expect(s0.f2y).toBeGreaterThan(originY);
      expect(originX - s0.f0x).toBeCloseTo(Math.sin(rad55) * expectedStartLen, 6);
      expect(s0.f2x - originX).toBeCloseTo(Math.sin(rad55) * expectedStartLen, 6);
      expect(s0.f0y - originY).toBeCloseTo(Math.cos(rad55) * expectedStartLen, 6);
      expect(s0.f1y - originY).toBeCloseTo(expectedStartLen, 6);
      expect(s0.f2y - originY).toBeCloseTo(Math.cos(rad55) * expectedStartLen, 6);

      let prevRingRadius = s0.ringRadius;
      let prevFilLen = s0.f1y - originY;
      let prevAlpha = s0.alpha;

      for (let t = 14; t < SPLIT_POD_LIFE_MS; t += 14) {
        fx.update(14, DEFAULT_ACCESSIBILITY);
        const active = fx.getActiveSplitsView();
        expect(active.length).toBe(1);
        const burst = active[0]!;

        expect(burst.ringRadius).toBeGreaterThan(prevRingRadius);
        expect(burst.ringRadius).toBeLessThanOrEqual(radius * 2.4 + 1e-6);

        const filLen = burst.f1y - originY;
        expect(filLen).toBeGreaterThan(prevFilLen);
        expect(filLen).toBeLessThanOrEqual(radius * 2.1 + 1e-6);

        expect(burst.f0x).toBeLessThan(originX);
        expect(burst.f1x).toBe(originX);
        expect(burst.f2x).toBeGreaterThan(originX);
        expect(burst.f0y).toBeGreaterThan(originY);
        expect(burst.f1y).toBeGreaterThan(originY);
        expect(burst.f2y).toBeGreaterThan(originY);
        expect(originX - burst.f0x).toBeCloseTo(burst.f2x - originX, 6);

        expect(burst.alpha).toBeLessThan(prevAlpha);
        expect(burst.alpha).toBeGreaterThan(0);

        prevRingRadius = burst.ringRadius;
        prevFilLen = filLen;
        prevAlpha = burst.alpha;
      }

      // Near 280ms: ring approaches radius * 2.4 and filaments approach radius * 2.1
      expect(prevRingRadius).toBeGreaterThan(radius * 2.3);
      expect(prevFilLen).toBeGreaterThan(radius * 2.0);

      // Step to 280ms -> clean expiry
      fx.update(14, DEFAULT_ACCESSIBILITY);
      expect(fx.getActiveSplitsView().length).toBe(0);
      expect(fx.isActive()).toBe(false);
    });

    it('enforces pool cap <= 12, guards NaN/Infinity, reuses view & slot identities zero-GC, and clears on reset()', () => {
      const fx = new HordeSpecialFxController();
      const splitsViewRef = fx.getActiveSplitsView();

      fx.triggerSplitterRupture(Number.NaN, 300, 15);
      fx.triggerSplitterRupture(260, Number.POSITIVE_INFINITY, 15);
      fx.triggerSplitterRupture(260, 300, Number.NaN);
      expect(fx.getActiveSplitsView().length).toBe(0);

      // Non-positive finite radius falls back safely to positive default radius
      fx.triggerSplitterRupture(260, 300, 0);
      expect(fx.getActiveSplitsView().length).toBe(1);
      expect(fx.getActiveSplitsView()[0]!.radius).toBeGreaterThan(0);
      expect(fx.getActiveSplitsView()[0]!.f0x).toBeLessThan(260);
      expect(fx.getActiveSplitsView()[0]!.f2x).toBeGreaterThan(260);

      fx.reset();
      expect(fx.getActiveSplitsView().length).toBe(0);
      expect(fx.isActive()).toBe(false);

      // Spawn bright burst first, age by 40ms (< 340ms cd), then fill past pool capacity with dim bursts:
      // [R65-F6] bright slot (x = 888) is preserved while oldest 4 dim bursts (100, 112, 124, 136) evict FIFO
      fx.triggerSplitterRupture(888, 300, 15);
      fx.update(40, DEFAULT_ACCESSIBILITY);
      for (let i = 0; i < MAX_SPLIT_POD_BURSTS + 3; i += 1) {
        fx.triggerSplitterRupture(100 + i * 12, 320, 15);
      }

      const active = fx.getActiveSplitsView();
      expect(active).toBe(splitsViewRef);
      expect(active.length).toBe(MAX_SPLIT_POD_BURSTS);
      expect(active.some((b) => b.x === 888 && b.bright)).toBe(true);
      expect(active.some((b) => b.x === 100)).toBe(false);
      expect(active.some((b) => b.x === 112)).toBe(false);
      expect(active.some((b) => b.x === 124)).toBe(false);
      expect(active.some((b) => b.x === 136)).toBe(false);
      expect(active.some((b) => b.x === 148)).toBe(true);

      const firstSlotRef = active[0];
      fx.update(16, DEFAULT_ACCESSIBILITY);
      expect(fx.getActiveSplitsView()).toBe(splitsViewRef);
      expect(fx.getActiveSplitsView()[0]).toBe(firstSlotRef);

      fx.reset();
      expect(fx.getActiveSplitsView()).toBe(splitsViewRef);
      expect(fx.getActiveSplitsView().length).toBe(0);
      expect(fx.isActive()).toBe(false);
    });
  });

  describe('4. Accessibility monotonicity, WCAG >= 3.0:1 bolt/ring contrast, and determinism', () => {
    it('enforces coreAlpha === 0 when flashEnabled=false, WCAG >= 3.0:1 colors, and monotonic lum(0%) <= lum(50%) <= lum(100%) for both bolts and bursts', () => {
      // Raw palette WCAG 1.4.11 checks against #25282f asphalt
      expect(wcagContrastRatio(ACID_SPIT_FLASH_BOLT_COLOR, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        3.0,
      );
      expect(
        wcagContrastRatio(ACID_SPIT_NON_FLASH_BOLT_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(wcagContrastRatio(ACID_SPIT_FLASH_CORE_COLOR, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        3.0,
      );
      expect(
        wcagContrastRatio(ACID_SPIT_NON_FLASH_CORE_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(wcagContrastRatio(SPLIT_POD_FLASH_RING_COLOR, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        3.0,
      );
      expect(
        wcagContrastRatio(SPLIT_POD_NON_FLASH_RING_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        wcagContrastRatio(SPLIT_POD_FLASH_FILAMENT_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        wcagContrastRatio(SPLIT_POD_NON_FLASH_FILAMENT_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);

      const a11yOff = makeA11y({ flashEnabled: false, flashIntensity: 0 });
      const a11y50 = makeA11y({ flashEnabled: true, flashIntensity: 0.5 });
      const a11y100 = makeA11y({ flashEnabled: true, flashIntensity: 1.0 });

      const fxOff = new HordeSpecialFxController();
      const fx50 = new HordeSpecialFxController();
      const fx100 = new HordeSpecialFxController();

      fxOff.triggerSpitterAttack(200, 180, 270, 820, a11yOff);
      fx50.triggerSpitterAttack(200, 180, 270, 820, a11y50);
      fx100.triggerSpitterAttack(200, 180, 270, 820, a11y100);

      fxOff.triggerSplitterRupture(260, 340, 15, a11yOff);
      fx50.triggerSplitterRupture(260, 340, 15, a11y50);
      fx100.triggerSplitterRupture(260, 340, 15, a11y100);

      // Check onset blended WCAG >= 3.0:1 contrast over #25282f asphalt
      const spitOff0 = fxOff.getActiveSpitsView()[0]!;
      const spit50_0 = fx50.getActiveSpitsView()[0]!;
      const spit100_0 = fx100.getActiveSpitsView()[0]!;
      expect(
        blendedContrastRatio(spitOff0.boltColor, spitOff0.trailAlpha, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        blendedContrastRatio(spit50_0.boltColor, spit50_0.trailAlpha, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        blendedContrastRatio(spit100_0.boltColor, spit100_0.trailAlpha, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);

      const splitOff0 = fxOff.getActiveSplitsView()[0]!;
      const split50_0 = fx50.getActiveSplitsView()[0]!;
      const split100_0 = fx100.getActiveSplitsView()[0]!;
      expect(
        blendedContrastRatio(splitOff0.ringColor, splitOff0.alpha, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        blendedContrastRatio(split50_0.ringColor, split50_0.alpha, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        blendedContrastRatio(split100_0.ringColor, split100_0.alpha, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);

      // Verify zero 0% > 50% inversion across the full active lifetime of both FX
      for (let t = 0; t < ACID_SPIT_LIFE_MS; t += 10) {
        if (t > 0) {
          fxOff.update(10, a11yOff);
          fx50.update(10, a11y50);
          fx100.update(10, a11y100);
        }

        const bOff = fxOff.getActiveSpitsView()[0]!;
        const b50 = fx50.getActiveSpitsView()[0]!;
        const b100 = fx100.getActiveSpitsView()[0]!;

        expect(bOff.boltColor).toBe(ACID_SPIT_NON_FLASH_BOLT_COLOR);
        expect(bOff.coreColor).toBe(ACID_SPIT_NON_FLASH_CORE_COLOR);
        expect(bOff.coreAlpha).toBe(0);
        expect(bOff.trailAlpha).toBeLessThanOrEqual(0.72 + 1e-9);

        // [R75-F2] 50% smoothly interpolates between NON_FLASH (0%) and FLASH (100%); 100% preserves exact FLASH endpoints
        expect(b50.boltColor).not.toBe(ACID_SPIT_NON_FLASH_BOLT_COLOR);
        expect(b50.boltColor).not.toBe(ACID_SPIT_FLASH_BOLT_COLOR);
        expect(b50.coreColor).not.toBe(ACID_SPIT_NON_FLASH_CORE_COLOR);
        expect(b50.coreColor).not.toBe(ACID_SPIT_FLASH_CORE_COLOR);
        expect(b100.boltColor).toBe(ACID_SPIT_FLASH_BOLT_COLOR);
        expect(b100.coreColor).toBe(ACID_SPIT_FLASH_CORE_COLOR);
        expect(b100.trailAlpha).toBeLessThanOrEqual(0.92 + 1e-9);
        expect(b50.coreAlpha).toBeLessThanOrEqual(b100.coreAlpha + 1e-9);

        const lumBoltOff = relativeLuminance(blendOverBg(bOff.boltColor, bOff.trailAlpha, ASPHALT_HEX));
        const lumBolt50 = relativeLuminance(blendOverBg(b50.boltColor, b50.trailAlpha, ASPHALT_HEX));
        const lumBolt100 = relativeLuminance(blendOverBg(b100.boltColor, b100.trailAlpha, ASPHALT_HEX));
        expect(lumBolt50).toBeGreaterThanOrEqual(lumBoltOff);
        expect(lumBolt100).toBeGreaterThanOrEqual(lumBolt50);

        const lumBoltComp50 = relativeLuminance(
          blendOverBg(b50.coreColor, b50.coreAlpha, blendOverBg(b50.boltColor, b50.trailAlpha, ASPHALT_HEX)),
        );
        const lumBoltComp100 = relativeLuminance(
          blendOverBg(
            b100.coreColor,
            b100.coreAlpha,
            blendOverBg(b100.boltColor, b100.trailAlpha, ASPHALT_HEX),
          ),
        );
        expect(lumBoltComp50).toBeGreaterThanOrEqual(lumBoltOff);
        expect(lumBoltComp100).toBeGreaterThanOrEqual(lumBoltComp50);

        if (t < SPLIT_POD_LIFE_MS) {
          const sOff = fxOff.getActiveSplitsView()[0]!;
          const s50 = fx50.getActiveSplitsView()[0]!;
          const s100 = fx100.getActiveSplitsView()[0]!;

          expect(sOff.ringColor).toBe(SPLIT_POD_NON_FLASH_RING_COLOR);
          expect(sOff.filamentColor).toBe(SPLIT_POD_NON_FLASH_FILAMENT_COLOR);
          expect(sOff.coreAlpha).toBe(0);

          // [R75-F2] 50% smoothly interpolates between NON_FLASH (0%) and FLASH (100%); 100% preserves exact FLASH endpoints
          expect(s50.ringColor).not.toBe(SPLIT_POD_NON_FLASH_RING_COLOR);
          expect(s50.ringColor).not.toBe(SPLIT_POD_FLASH_RING_COLOR);
          expect(s50.filamentColor).not.toBe(SPLIT_POD_NON_FLASH_FILAMENT_COLOR);
          expect(s50.filamentColor).not.toBe(SPLIT_POD_FLASH_FILAMENT_COLOR);
          expect(s100.ringColor).toBe(SPLIT_POD_FLASH_RING_COLOR);
          expect(s100.filamentColor).toBe(SPLIT_POD_FLASH_FILAMENT_COLOR);
          expect(s50.coreAlpha).toBeLessThanOrEqual(0.55 * 0.5 + 1e-9);
          expect(s100.coreAlpha).toBeLessThanOrEqual(0.55 + 1e-9);

          const lumRingOff = relativeLuminance(blendOverBg(sOff.ringColor, sOff.alpha, ASPHALT_HEX));
          const lumRing50 = relativeLuminance(blendOverBg(s50.ringColor, s50.alpha, ASPHALT_HEX));
          const lumRing100 = relativeLuminance(blendOverBg(s100.ringColor, s100.alpha, ASPHALT_HEX));
          expect(lumRing50).toBeGreaterThanOrEqual(lumRingOff);
          expect(lumRing100).toBeGreaterThanOrEqual(lumRing50);

          const lumFilOff = relativeLuminance(
            blendOverBg(sOff.filamentColor, sOff.alpha, ASPHALT_HEX),
          );
          const lumFil50 = relativeLuminance(
            blendOverBg(s50.filamentColor, s50.alpha, ASPHALT_HEX),
          );
          const lumFil100 = relativeLuminance(
            blendOverBg(s100.filamentColor, s100.alpha, ASPHALT_HEX),
          );
          expect(lumFil50).toBeGreaterThanOrEqual(lumFilOff);
          expect(lumFil100).toBeGreaterThanOrEqual(lumFil50);
        }
      }
    });

    it('reacts immediately to mid-flight accessibility toggle and produces bit-exact deterministic runs', () => {
      const fx = new HordeSpecialFxController();
      const onA11y = makeA11y({ flashEnabled: true, flashIntensity: 1 });
      const offA11y = makeA11y({ flashEnabled: false, flashIntensity: 1 });

      fx.triggerSpitterAttack(220, 190, 270, 820, onA11y);
      fx.triggerSplitterRupture(270, 350, 16, onA11y);
      expect(fx.getActiveSpitsView()[0]!.coreAlpha).toBeGreaterThan(0);
      expect(fx.getActiveSplitsView()[0]!.coreAlpha).toBeGreaterThan(0);

      // Even a 0ms hitstop frame respects the accessibility toggle immediately
      fx.update(0, offA11y);
      expect(fx.getActiveSpitsView()[0]!.coreAlpha).toBe(0);
      expect(fx.getActiveSpitsView()[0]!.boltColor).toBe(ACID_SPIT_NON_FLASH_BOLT_COLOR);
      expect(fx.getActiveSplitsView()[0]!.coreAlpha).toBe(0);
      expect(fx.getActiveSplitsView()[0]!.ringColor).toBe(SPLIT_POD_NON_FLASH_RING_COLOR);

      // Bit-exact determinism across two independent runs
      const runSample = () => {
        const ctrl = new HordeSpecialFxController();
        ctrl.triggerSpitterAttack(190, 170, 275, 820, onA11y);
        ctrl.triggerSplitterRupture(240, 310, 15, onA11y);
        ctrl.update(85, onA11y);
        ctrl.triggerSpitterAttack(340, 210, 275, 820, onA11y);
        ctrl.update(120, onA11y);
        return {
          spits: ctrl.getActiveSpitsView().map((b) => ({ ...b })),
          splits: ctrl.getActiveSplitsView().map((s) => ({ ...s })),
        };
      };

      expect(runSample()).toEqual(runSample());
    });
  });

  describe('5. 6->12 Ashling species LOD styles, capability flag overrides, enraged precedence, and WCAG contrast', () => {
    const HULL_FILL_BY_ARCHETYPE: Readonly<Record<string, number>> = {
      armored: 0x475569,
      spitter: 0x45594c,
      splitter: 0x574c66,
      sprinter: 0x2c313c,
      crawler: 0x4e5460,
    };

    const ALL_NEW_SPECIES: ReadonlyArray<{
      readonly label: string;
      readonly archetype: string;
      readonly kind: string;
      readonly flags?: SwarmLodVisualFlags;
      readonly expectedEye: number;
      readonly expectedHighlight: number;
      readonly expectedSpine: number;
      readonly expectedAccent: number;
      readonly expectedFlags: {
        readonly isSpitter: boolean;
        readonly isSplitter: boolean;
        readonly isMite: boolean;
        readonly isHeatSpitter: boolean;
        readonly isVolatile: boolean;
        readonly isBulwark: boolean;
        readonly isEnraged: boolean;
        readonly isHeavyShield: boolean;
      };
    }> = [
      {
        label: 'slag-aegis',
        archetype: 'armored',
        kind: 'slag-aegis',
        expectedEye: 0xfde68a,
        expectedHighlight: 0xfffbeb,
        expectedSpine: 0x334155,
        expectedAccent: 0xd4a56a,
        expectedFlags: {
          isSpitter: false,
          isSplitter: false,
          isMite: false,
          isHeatSpitter: false,
          isVolatile: false,
          isBulwark: false,
          isEnraged: false,
          isHeavyShield: true,
        },
      },
      {
        label: 'scorch-hexer',
        archetype: 'spitter',
        kind: 'scorch-hexer',
        expectedEye: 0xfb923c,
        expectedHighlight: 0xffedd5,
        expectedSpine: 0x3b231e,
        expectedAccent: 0xf97316,
        expectedFlags: {
          isSpitter: true,
          isSplitter: false,
          isMite: false,
          isHeatSpitter: true,
          isVolatile: false,
          isBulwark: false,
          isEnraged: false,
          isHeavyShield: false,
        },
      },
      {
        label: 'ash-warder',
        archetype: 'armored',
        kind: 'ash-warder',
        expectedEye: ASH_WARDER_FLASH_TEAL_HEX,
        expectedHighlight: ASH_WARDER_FLASH_CREST_HEX,
        expectedSpine: 0x243442,
        expectedAccent: ASH_WARDER_STEADY_TEAL_HEX,
        expectedFlags: {
          isSpitter: false,
          isSplitter: false,
          isMite: false,
          isHeatSpitter: false,
          isVolatile: false,
          isBulwark: true,
          isEnraged: false,
          isHeavyShield: false,
        },
      },
      {
        label: 'flare-skitter',
        archetype: 'sprinter',
        kind: 'flare-skitter',
        expectedEye: 0xfdba74,
        expectedHighlight: 0xfff7ed,
        expectedSpine: 0x3d221c,
        expectedAccent: 0xf97316,
        expectedFlags: {
          isSpitter: false,
          isSplitter: false,
          isMite: false,
          isHeatSpitter: false,
          isVolatile: true,
          isBulwark: false,
          isEnraged: false,
          isHeavyShield: false,
        },
      },
      {
        label: 'cinder-brood',
        archetype: 'splitter',
        kind: 'cinder-brood',
        expectedEye: 0xf0abfc,
        expectedHighlight: 0xfdf4ff,
        expectedSpine: 0x36243d,
        expectedAccent: 0xe879f9,
        expectedFlags: {
          isSpitter: false,
          isSplitter: true,
          isMite: false,
          isHeatSpitter: false,
          isVolatile: false,
          isBulwark: false,
          isEnraged: false,
          isHeavyShield: false,
        },
      },
      {
        label: 'kiln-ram (normal)',
        archetype: 'armored',
        kind: 'kiln-ram',
        expectedEye: 0xfb923c,
        expectedHighlight: 0xffedd5,
        expectedSpine: 0x3a2520,
        expectedAccent: 0xf97316,
        expectedFlags: {
          isSpitter: false,
          isSplitter: false,
          isMite: false,
          isHeatSpitter: false,
          isVolatile: false,
          isBulwark: false,
          isEnraged: false,
          isHeavyShield: false,
        },
      },
      {
        label: 'kiln-ram (enraged)',
        archetype: 'armored',
        kind: 'kiln-ram',
        flags: { isEnraged: true },
        expectedEye: 0xfde047,
        expectedHighlight: 0xffffff,
        expectedSpine: 0x451a1a,
        expectedAccent: 0xf87171,
        expectedFlags: {
          isSpitter: false,
          isSplitter: false,
          isMite: false,
          isHeatSpitter: false,
          isVolatile: false,
          isBulwark: false,
          isEnraged: true,
          isHeavyShield: false,
        },
      },
    ];

    it('resolves all 6 new species + enraged state to frozen distinct static objects with zero-GC identity reuse', () => {
      const seen = new Set<object>();

      // Include all 6 original species to verify all 12 species + enraged are 13 distinct frozen styles
      const originalKinds: ReadonlyArray<readonly [string, string]> = [
        ['spitter', 'ember-spitter'],
        ['splitter', 'fissure-husk'],
        ['sprinter', 'ash-mite'],
        ['sprinter', 'cinder-dart'],
        ['armored', 'slag-carapace'],
        ['crawler', 'ash-dragger'],
      ];
      for (const [arch, kind] of originalKinds) {
        seen.add(resolveSwarmLodStyle(arch, kind));
      }

      for (const item of ALL_NEW_SPECIES) {
        const first = resolveSwarmLodStyle(item.archetype, item.kind, item.flags);
        const second = resolveSwarmLodStyle(item.archetype, item.kind, item.flags);

        expect(first).toBe(second);
        expect(Object.isFrozen(first)).toBe(true);
        expect(first.eyeColor).toBe(item.expectedEye);
        expect(first.eyeHighlightColor).toBe(item.expectedHighlight);
        expect(first.spineColor).toBe(item.expectedSpine);
        expect(first.accentColor).toBe(item.expectedAccent);
        expect(first.isSpitter).toBe(item.expectedFlags.isSpitter);
        expect(first.isSplitter).toBe(item.expectedFlags.isSplitter);
        expect(first.isMite).toBe(item.expectedFlags.isMite);
        expect(Boolean(first.isHeatSpitter)).toBe(item.expectedFlags.isHeatSpitter);
        expect(Boolean(first.isVolatile)).toBe(item.expectedFlags.isVolatile);
        expect(Boolean(first.isBulwark)).toBe(item.expectedFlags.isBulwark);
        expect(Boolean(first.isEnraged)).toBe(item.expectedFlags.isEnraged);
        expect(Boolean(first.isHeavyShield)).toBe(item.expectedFlags.isHeavyShield);
        seen.add(first);
      }

      expect(seen.size).toBe(13);
    });

    it('supports capability flag overrides and guarantees isEnraged takes highest precedence', () => {
      // Flag-based routing reuses the exact same frozen style singletons
      expect(resolveSwarmLodStyle('spitter', 'custom-spitter', { hasHeatAttack: true })).toBe(
        resolveSwarmLodStyle('spitter', 'scorch-hexer'),
      );
      expect(resolveSwarmLodStyle('crawler', 'custom-aura', { hasBulwarkAura: true })).toBe(
        resolveSwarmLodStyle('armored', 'ash-warder'),
      );
      expect(resolveSwarmLodStyle('crawler', 'custom-bomb', { isVolatile: true })).toBe(
        resolveSwarmLodStyle('sprinter', 'flare-skitter'),
      );

      // Non-spitter with hasHeatAttack does not falsely become a spitter
      const nonSpitterHeat = resolveSwarmLodStyle('crawler', 'ash-dragger', { hasHeatAttack: true });
      expect(nonSpitterHeat.isSpitter).toBe(false);

      // isEnraged takes absolute precedence over kiln-ram and every other species/flag
      const enragedStyle = resolveSwarmLodStyle('armored', 'kiln-ram', { isEnraged: true });
      expect(enragedStyle.isEnraged).toBe(true);
      expect(
        resolveSwarmLodStyle('spitter', 'scorch-hexer', {
          isEnraged: true,
          hasHeatAttack: true,
          hasBulwarkAura: true,
          isVolatile: true,
        }),
      ).toBe(enragedStyle);
      expect(resolveSwarmLodStyle('armored', 'slag-aegis', { isEnraged: true })).toBe(enragedStyle);
      expect(resolveSwarmLodStyle('armored', 'ash-warder', { isEnraged: true })).toBe(enragedStyle);
      expect(resolveSwarmLodStyle('sprinter', 'flare-skitter', { isEnraged: true })).toBe(
        enragedStyle,
      );
      expect(resolveSwarmLodStyle('splitter', 'cinder-brood', { isEnraged: true })).toBe(
        enragedStyle,
      );
    });

    it('passes WCAG >= 4.5:1 eye/highlight vs asphalt, >= 3.0:1 eye vs hullFill & spine, and >= 3.0:1 accent vs asphalt for all new styles', () => {
      for (const item of ALL_NEW_SPECIES) {
        const style = resolveSwarmLodStyle(item.archetype, item.kind, item.flags);
        const hullHex = HULL_FILL_BY_ARCHETYPE[item.archetype] ?? HULL_FILL_BY_ARCHETYPE.crawler!;

        expect(
          wcagContrastRatio(style.eyeColor, ASPHALT_HEX),
          `${item.label} eye vs asphalt`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          wcagContrastRatio(style.eyeColor, hullHex),
          `${item.label} eye vs hullFill`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          wcagContrastRatio(style.eyeColor, style.spineColor),
          `${item.label} eye vs spineColor`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          wcagContrastRatio(style.eyeHighlightColor, ASPHALT_HEX),
          `${item.label} highlight vs asphalt`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          wcagContrastRatio(style.accentColor, ASPHALT_HEX),
          `${item.label} accent vs asphalt`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    });

    it('matches live #9 ash-warder emerald-teal palette with WCAG >= 3.05:1 over #25282f/#4e5460/#bc8025/2x-WarderON, luminance <= 0.55, Flash 0%..100% monotonicity, and throttled |dL| < 0.09', () => {
      const style = resolveSwarmLodStyle('armored', 'ash-warder');
      const flagStyle = resolveSwarmLodStyle('crawler', 'custom-bulwark', { hasBulwarkAura: true });
      expect(flagStyle).toBe(style);

      // Exact live #9 ash-warder emerald-teal parity (zero legacy sky-blue drift)
      expect(style.eyeColor).toBe(ASH_WARDER_FLASH_TEAL_HEX); // 0x2dd4bf
      expect(style.eyeHighlightColor).toBe(ASH_WARDER_FLASH_CREST_HEX); // 0xccfbf1
      expect(style.spineColor).toBe(0x243442);
      expect(style.accentColor).toBe(ASH_WARDER_STEADY_TEAL_HEX); // 0x38a89d
      expect(style.eyeColor).not.toBe(0x67e8f9);
      expect(style.eyeHighlightColor).not.toBe(0xecfeff);
      expect(style.accentColor).not.toBe(0x38bdf8);

      // True emerald-teal hue signature (green channel strictly exceeds blue channel)
      for (const hex of [style.eyeColor, style.eyeHighlightColor, style.accentColor]) {
        const g = (hex >>> 8) & 0xff;
        const b = hex & 0xff;
        expect(g, `emerald-teal 0x${hex.toString(16)} must keep G > B`).toBeGreaterThan(b);
      }

      // Luminance cap <= 0.55 on steady/eye & accent colors
      expect(relativeLuminance(style.eyeColor)).toBeLessThanOrEqual(0.55);
      expect(relativeLuminance(style.accentColor)).toBeLessThanOrEqual(0.55);

      const LIGHT_SHOULDER_HEX = 0x4e5460;
      const ARMORED_HULL_HEX = 0x475569;
      const HAZARD_STRIPE_HEX = 0xbc8025;
      const DARK_BACKING_HEX = 0x0d1015;
      const DARK_BACKING_ALPHA = 0.59;
      const WARDER_ON_FILL_ALPHA = 0.14;

      const warder2x = (baseHex: number): number =>
        blendOverBg(
          ASH_WARDER_FLASH_TEAL_HEX,
          WARDER_ON_FILL_ALPHA,
          blendOverBg(ASH_WARDER_FLASH_TEAL_HEX, WARDER_ON_FILL_ALPHA, baseHex),
        );

      const warder2xAsphalt = warder2x(ASPHALT_HEX);
      const warder2xLane = warder2x(0x333845);
      const warder2xShoulder = warder2x(LIGHT_SHOULDER_HEX);

      // Eye color: WCAG >= 3.05:1 directly over road/hulls/2x-WarderON and over dark backing on #bc8025 & 2x-WarderON@#4e5460
      for (const [label, bg] of [
        ['#25282f', ASPHALT_HEX],
        ['#475569', ARMORED_HULL_HEX],
        ['#4e5460', LIGHT_SHOULDER_HEX],
        ['spine#243442', style.spineColor],
        ['2x-WarderON@#25282f', warder2xAsphalt],
        ['2x-WarderON@#333845', warder2xLane],
        ['spine@#bc8025', blendOverBg(style.spineColor, 0.92, HAZARD_STRIPE_HEX)],
        ['darkBack@#bc8025', blendOverBg(DARK_BACKING_HEX, DARK_BACKING_ALPHA, HAZARD_STRIPE_HEX)],
        ['darkBack@2x-WarderON@#4e5460', blendOverBg(DARK_BACKING_HEX, DARK_BACKING_ALPHA, warder2xShoulder)],
      ] as const) {
        expect(
          wcagContrastRatio(style.eyeColor, bg),
          `bulwark eyeColor vs ${label}`,
        ).toBeGreaterThanOrEqual(3.05);
        expect(
          wcagContrastRatio(style.eyeHighlightColor, bg),
          `bulwark eyeHighlightColor vs ${label}`,
        ).toBeGreaterThanOrEqual(3.05);
      }

      // Accent color (rendered at 0.95 inside 0x243442 @ 0.92 dorsal spine): WCAG >= 3.05:1 across all surfaces + backings
      for (const [label, bg] of [
        ['#25282f', ASPHALT_HEX],
        ['spine#243442', style.spineColor],
        ['spine@#475569', blendOverBg(style.spineColor, 0.92, ARMORED_HULL_HEX)],
        ['spine@#4e5460', blendOverBg(style.spineColor, 0.92, LIGHT_SHOULDER_HEX)],
        ['spine@#bc8025', blendOverBg(style.spineColor, 0.92, HAZARD_STRIPE_HEX)],
        ['spine@2x-WarderON@#25282f', blendOverBg(style.spineColor, 0.92, warder2xAsphalt)],
        ['spine@2x-WarderON@#4e5460', blendOverBg(style.spineColor, 0.92, warder2xShoulder)],
        ['darkBack@#bc8025', blendOverBg(DARK_BACKING_HEX, DARK_BACKING_ALPHA, HAZARD_STRIPE_HEX)],
        ['darkBack@2x-WarderON@#4e5460', blendOverBg(DARK_BACKING_HEX, DARK_BACKING_ALPHA, warder2xShoulder)],
      ] as const) {
        expect(
          blendedContrastRatio(style.accentColor, 0.95, bg),
          `bulwark accentColor@0.95 vs ${label}`,
        ).toBeGreaterThanOrEqual(3.05);
      }

      // Flash-OFF luminance <= 0.55 and strict 0%..100% monotonicity for Bulwark tone over #25282f & 2x-WarderON@#25282f
      const peakMs = (1000 / BULWARK_AURA_PULSE_HZ) * 0.25;
      const tiers: ReadonlyArray<readonly [boolean, number]> = [
        [false, 0],
        [true, 0.25],
        [true, 0.5],
        [true, 1.0],
      ];
      const bScratch = createBulwarkAuraToneScratch();
      for (const bg of [ASPHALT_HEX, warder2xAsphalt]) {
        let prevRimL = -1;
        let prevMemberL = -1;
        for (const [vis, fi] of tiers) {
          const tone = fillBulwarkAuraVisualTone(bScratch, vis, fi, peakMs);
          const rimL = relativeLuminance(blendOverBg(tone.rimColor, tone.rimAlpha, bg));
          const memberL = relativeLuminance(blendOverBg(tone.memberRimColor, tone.memberRimAlpha, bg));
          if (!vis) {
            expect(rimL).toBeLessThanOrEqual(0.55);
            expect(memberL).toBeLessThanOrEqual(0.55);
          }
          if (prevRimL >= 0) {
            expect(rimL).toBeGreaterThanOrEqual(prevRimL - 1e-9);
            expect(memberL).toBeGreaterThanOrEqual(prevMemberL - 1e-9);
          }
          prevRimL = rimL;
          prevMemberL = memberL;
        }
      }

      // Throttled (!bright) repeats across all 4 HordeSpecialFx pools stay strictly |dL| < 0.09 (1x & 2x stacked)
      const fx = new HordeSpecialFxController();
      const onA11y = makeA11y({ flashEnabled: true, flashIntensity: 1.0 });
      // Prime global bright cooldown, then immediately fire throttled (!bright) repeats in all 4 pools
      fx.triggerSpitterAttack(200, 180, 270, 820, onA11y, 'acid');
      fx.update(16, onA11y);
      fx.triggerSpitterAttack(205, 185, 270, 820, onA11y, 'acid');
      fx.triggerSpitterAttack(210, 185, 270, 820, onA11y, 'heat');
      fx.triggerSplitterRupture(240, 320, 16, onA11y, 3);
      fx.triggerVolatileDetonation(280, 380, 16, onA11y, 12);
      fx.triggerEnrageIgnition(310, 410, 18, onA11y);

      const throttledSpits = fx.getActiveSpitsView().filter((b) => !b.bright);
      const throttledSplit = fx.getActiveSplitsView().find((s) => !s.bright)!;
      const throttledVolatile = fx.getActiveVolatileDetonationsView().find((v) => !v.bright)!;
      const throttledEnrage = fx.getActiveEnrageIgnitionsView().find((e) => !e.bright)!;
      expect(throttledSpits.length).toBe(2);
      expect(throttledSplit).toBeDefined();
      expect(throttledVolatile).toBeDefined();
      expect(throttledEnrage).toBeDefined();

      const throttledSamples: ReadonlyArray<readonly [string, number, number]> = [
        ['acid-spit', throttledSpits[0]!.boltColor, throttledSpits[0]!.trailAlpha],
        ['heat-spit', throttledSpits[1]!.boltColor, throttledSpits[1]!.trailAlpha],
        ['split-pod', throttledSplit.ringColor, throttledSplit.alpha],
        ['volatile-ring', throttledVolatile.ringColor, throttledVolatile.alpha],
        ['volatile-heat', throttledVolatile.heatRingColor, throttledVolatile.heatAlpha],
        ['enrage-ring', throttledEnrage.ringColor, throttledEnrage.alpha],
        ['enrage-spark', throttledEnrage.sparkColor, throttledEnrage.alpha],
      ];

      const auditBgs: ReadonlyArray<readonly [string, number]> = [
        ['#25282f', ASPHALT_HEX],
        ['#4e5460', LIGHT_SHOULDER_HEX],
        ['#bc8025', HAZARD_STRIPE_HEX],
        ['2x-WarderON@#25282f', warder2xAsphalt],
        ['2x-WarderON@#4e5460', warder2xShoulder],
        ['2x-WarderON@#bc8025', warder2x(HAZARD_STRIPE_HEX)],
      ];

      for (const [sampleLabel, color, alpha] of throttledSamples) {
        expect(alpha, `${sampleLabel} throttled alpha`).toBeLessThanOrEqual(
          HORDE_THROTTLED_PEAK_ALPHA + 1e-9,
        );
        for (const [bgLabel, bg] of auditBgs) {
          const baseL = relativeLuminance(bg);
          const once = blendOverBg(color, alpha, bg);
          const twice = blendOverBg(color, alpha, once);
          expect(
            Math.abs(relativeLuminance(once) - baseL),
            `${sampleLabel} 1x throttled |dL| over ${bgLabel}`,
          ).toBeLessThan(0.09);
          expect(
            Math.abs(relativeLuminance(twice) - baseL),
            `${sampleLabel} 2x throttled |dL| over ${bgLabel}`,
          ).toBeLessThan(0.09);
        }
      }
    });
  });

  describe('6. AcidSpitBolt heat variant and SplitPodBurst 2-way vs 3-way rupture fan', () => {
    it('supports heat spit bolts with WCAG >= 3.0:1 colors and strict 0% <= 25% <= 50% <= 100% monotonicity across full lifetime', () => {
      expect(HEAT_SPIT_FLASH_BOLT_COLOR).toBe(0xfdba74);
      expect(HEAT_SPIT_NON_FLASH_BOLT_COLOR).toBe(0xe8aa48);
      expect(HEAT_SPIT_FLASH_CORE_COLOR).toBe(0xfef08a);
      expect(HEAT_SPIT_NON_FLASH_CORE_COLOR).toBe(0xd99226);

      expect(wcagContrastRatio(HEAT_SPIT_FLASH_BOLT_COLOR, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        3.0,
      );
      expect(wcagContrastRatio(HEAT_SPIT_NON_FLASH_BOLT_COLOR, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        3.0,
      );
      expect(wcagContrastRatio(HEAT_SPIT_FLASH_CORE_COLOR, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        3.0,
      );
      expect(wcagContrastRatio(HEAT_SPIT_NON_FLASH_CORE_COLOR, ASPHALT_HEX)).toBeGreaterThanOrEqual(
        3.0,
      );

      const variants: readonly SpitBoltVariant[] = ['acid', 'heat'];
      const configs: readonly AccessibilitySettings[] = [
        makeA11y({ flashEnabled: false, flashIntensity: 0 }),
        makeA11y({ flashEnabled: true, flashIntensity: 0.05 }),
        makeA11y({ flashEnabled: true, flashIntensity: 0.25 }),
        makeA11y({ flashEnabled: true, flashIntensity: 0.5 }),
        makeA11y({ flashEnabled: true, flashIntensity: 1.0 }),
      ];

      for (const variant of variants) {
        const ctrls = configs.map(() => new HordeSpecialFxController());
        ctrls.forEach((ctrl, idx) => {
          ctrl.triggerSpitterAttack(200, 180, 270, 820, configs[idx], variant);
        });

        // Verify onset variant tags, palettes, blended WCAG >= 3.0:1, and strict muzzleAlpha monotonicity (R24-5: 0% < 5% < 25% < 50% < 100%)
        const onsetMuzzleAlphas: number[] = [];
        ctrls.forEach((ctrl, idx) => {
          const bolt = ctrl.getActiveSpitsView()[0]!;
          expect(bolt.variant).toBe(variant);
          expect(
            blendedContrastRatio(bolt.boltColor, bolt.trailAlpha, ASPHALT_HEX),
            `${variant} onset blended CR at level ${idx}`,
          ).toBeGreaterThanOrEqual(3.0);
          onsetMuzzleAlphas.push(bolt.muzzleAlpha);
        });
        for (let i = 1; i < onsetMuzzleAlphas.length; i += 1) {
          expect(
            onsetMuzzleAlphas[i]!,
            `${variant} onset muzzleAlpha[${i}] must strictly exceed muzzleAlpha[${i - 1}]`,
          ).toBeGreaterThan(onsetMuzzleAlphas[i - 1]!);
        }

        for (let t = 0; t < ACID_SPIT_LIFE_MS; t += 10) {
          if (t > 0) {
            ctrls.forEach((ctrl, idx) => ctrl.update(10, configs[idx]));
          }

          const bolts = ctrls.map((c) => c.getActiveSpitsView()[0]!);
          if (variant === 'heat') {
            expect(bolts[0]!.boltColor).toBe(HEAT_SPIT_NON_FLASH_BOLT_COLOR);
            expect(bolts[0]!.coreColor).toBe(HEAT_SPIT_NON_FLASH_CORE_COLOR);
            expect(bolts[0]!.coreAlpha).toBe(0);
            expect(bolts[4]!.boltColor).toBe(HEAT_SPIT_FLASH_BOLT_COLOR);
            expect(bolts[4]!.coreColor).toBe(HEAT_SPIT_FLASH_CORE_COLOR);
          }

          const trailLums = bolts.map((b) =>
            relativeLuminance(blendOverBg(b.boltColor, b.trailAlpha, ASPHALT_HEX)),
          );
          const compLums = bolts.map((b) =>
            relativeLuminance(
              blendOverBg(b.coreColor, b.coreAlpha, blendOverBg(b.boltColor, b.trailAlpha, ASPHALT_HEX)),
            ),
          );

          for (let i = 1; i < trailLums.length; i += 1) {
            expect(trailLums[i]!).toBeGreaterThanOrEqual(trailLums[i - 1]!);
            expect(compLums[i]!).toBeGreaterThanOrEqual(compLums[i - 1]!);
            expect(bolts[i]!.muzzleAlpha).toBeGreaterThanOrEqual(bolts[i - 1]!.muzzleAlpha);
          }
        }
      }

      // Default variant when omitted remains 'acid'
      const defaultFx = new HordeSpecialFxController();
      defaultFx.triggerSpitterAttack(210, 190, 270, 820);
      expect(defaultFx.getActiveSpitsView()[0]!.variant).toBe('acid');
    });

    it('supports splitCount=2 (+/-48 deg symmetric fan with finite f1 midpoint) vs splitCount=3 (+/-55 deg) and clamps invalid counts to 2|3', () => {
      const fx = new HordeSpecialFxController();
      const originX = 260;
      const originY = 340;
      const radius = 16;

      fx.triggerSplitterRupture(originX, originY, radius, DEFAULT_ACCESSIBILITY, 2);
      const twoWay = fx.getActiveSplitsView()[0]!;
      expect(twoWay.splitCount).toBe(2);

      const startLen = radius * 0.4;
      const rad48 = (48 * Math.PI) / 180;
      expect(originX - twoWay.f0x).toBeCloseTo(Math.sin(rad48) * startLen, 6);
      expect(twoWay.f2x - originX).toBeCloseTo(Math.sin(rad48) * startLen, 6);
      expect(twoWay.f0y - originY).toBeCloseTo(Math.cos(rad48) * startLen, 6);
      expect(twoWay.f2y - originY).toBeCloseTo(Math.cos(rad48) * startLen, 6);
      expect(twoWay.f1x).toBe(originX);
      expect(twoWay.f1y).toBeCloseTo(originY + startLen, 6);
      expect(Number.isFinite(twoWay.f1x)).toBe(true);
      expect(Number.isFinite(twoWay.f1y)).toBe(true);

      // Update mid-flight and confirm +/-48 deg symmetry stays narrower horizontally than +/-55 deg
      fx.update(140, DEFAULT_ACCESSIBILITY);
      const twoWayMid = fx.getActiveSplitsView()[0]!;
      const midLen = twoWayMid.f1y - originY;
      expect(originX - twoWayMid.f0x).toBeCloseTo(Math.sin(rad48) * midLen, 6);
      expect(twoWayMid.f2x - originX).toBeCloseTo(Math.sin(rad48) * midLen, 6);

      // Sanitization & clamping edge cases -> strictly 2 or 3
      fx.reset();
      fx.triggerSplitterRupture(200, 300, 15, DEFAULT_ACCESSIBILITY, 1);
      fx.triggerSplitterRupture(210, 300, 15, DEFAULT_ACCESSIBILITY, 0);
      fx.triggerSplitterRupture(220, 300, 15, DEFAULT_ACCESSIBILITY, -5);
      fx.triggerSplitterRupture(230, 300, 15, DEFAULT_ACCESSIBILITY, 4);
      fx.triggerSplitterRupture(240, 300, 15, DEFAULT_ACCESSIBILITY, Number.NaN);
      fx.triggerSplitterRupture(250, 300, 15, DEFAULT_ACCESSIBILITY, Number.POSITIVE_INFINITY);
      fx.triggerSplitterRupture(260, 300, 15, DEFAULT_ACCESSIBILITY, Number.NEGATIVE_INFINITY);
      fx.triggerSplitterRupture(270, 300, 15, DEFAULT_ACCESSIBILITY);

      const counts = fx.getActiveSplitsView().map((s) => s.splitCount);
      expect(counts).toEqual([2, 2, 2, 3, 3, 3, 3, 3]);
      for (const s of fx.getActiveSplitsView()) {
        expect(Number.isFinite(s.f0x) && Number.isFinite(s.f0y)).toBe(true);
        expect(Number.isFinite(s.f1x) && Number.isFinite(s.f1y)).toBe(true);
        expect(Number.isFinite(s.f2x) && Number.isFinite(s.f2y)).toBe(true);
      }
    });
  });

  describe('7. VolatileDetonationBurst zero-GC pool, heat spike ring, WCAG >= 3.0:1, and 0/25/50/100% monotonicity', () => {
    it('exports expected constants, expands rings over 320ms, toggles heat spike cleanly, enforces cap <= 10, and reuses views zero-GC', () => {
      expect(MAX_VOLATILE_DETONATIONS).toBe(10);
      expect(VOLATILE_DETONATE_LIFE_MS).toBe(320);

      const fx = new HordeSpecialFxController();
      const viewRef = fx.getActiveVolatileDetonationsView();

      // Guard invalid NaN/Infinity inputs
      fx.triggerVolatileDetonation(Number.NaN, 300, 16);
      fx.triggerVolatileDetonation(240, Number.POSITIVE_INFINITY, 16);
      fx.triggerVolatileDetonation(240, 300, Number.NaN);
      expect(fx.getActiveVolatileDetonationsView().length).toBe(0);
      expect(fx.isActive()).toBe(false);

      // Without heat spike (heatAdded = 0 / NaN / negative)
      fx.triggerVolatileDetonation(240, 320, 16, DEFAULT_ACCESSIBILITY, 0);
      expect(fx.isActive()).toBe(true);
      const noHeat = fx.getActiveVolatileDetonationsView()[0]!;
      expect(noHeat.hasHeatSpike).toBe(false);
      expect(noHeat.heatAlpha).toBe(0);
      expect(Number.isFinite(noHeat.heatRingRadius)).toBe(true);
      expect(noHeat.coreAlpha).toBeLessThanOrEqual(0.55);

      fx.reset();
      expect(fx.isActive()).toBe(false);

      // With heat spike (heatAdded = 14)
      fx.triggerVolatileDetonation(260, 400, 18, DEFAULT_ACCESSIBILITY, 14);
      const v0 = fx.getActiveVolatileDetonationsView()[0]!;
      expect(v0.hasHeatSpike).toBe(true);
      expect(v0.heatAlpha).toBeGreaterThan(0);
      expect(v0.ringRadius).toBeCloseTo(18 * 0.45, 6);
      expect(v0.heatRingRadius).toBeCloseTo(18 * 0.3, 6);

      let prevRing = v0.ringRadius;
      let prevHeatRing = v0.heatRingRadius;
      let prevAlpha = v0.alpha;
      let prevHeatAlpha = v0.heatAlpha;

      for (let t = 16; t < VOLATILE_DETONATE_LIFE_MS; t += 16) {
        fx.update(16, DEFAULT_ACCESSIBILITY);
        const active = fx.getActiveVolatileDetonationsView();
        expect(active.length).toBe(1);
        const burst = active[0]!;
        expect(burst.ringRadius).toBeGreaterThan(prevRing);
        expect(burst.heatRingRadius).toBeGreaterThan(prevHeatRing);
        expect(burst.alpha).toBeLessThan(prevAlpha);
        expect(burst.heatAlpha).toBeLessThan(prevHeatAlpha);
        expect(burst.coreAlpha).toBeLessThanOrEqual(0.55);
        prevRing = burst.ringRadius;
        prevHeatRing = burst.heatRingRadius;
        prevAlpha = burst.alpha;
        prevHeatAlpha = burst.heatAlpha;
      }

      fx.update(16, DEFAULT_ACCESSIBILITY);
      expect(fx.getActiveVolatileDetonationsView().length).toBe(0);
      expect(fx.isActive()).toBe(false);

      // Cap <= 10 eviction + zero-GC slot/view identity reuse:
      // 999 spawns dim (20ms cd left), update(40) clears cd -> i=0 (x=100) spawns bright & is preserved [R65-F6],
      // while oldest dim slots (999, 115, 130) evict in FIFO order
      fx.triggerVolatileDetonation(999, 200, 16, DEFAULT_ACCESSIBILITY, 10);
      fx.update(40, DEFAULT_ACCESSIBILITY);
      for (let i = 0; i < MAX_VOLATILE_DETONATIONS + 2; i += 1) {
        fx.triggerVolatileDetonation(100 + i * 15, 220, 16, DEFAULT_ACCESSIBILITY, 8);
      }
      const active = fx.getActiveVolatileDetonationsView();
      expect(active).toBe(viewRef);
      expect(active.length).toBe(MAX_VOLATILE_DETONATIONS);
      expect(active.some((b) => b.x === 999)).toBe(false);
      expect(active.some((b) => b.x === 100 && b.bright)).toBe(true);
      expect(active.some((b) => b.x === 115)).toBe(false);
      expect(active.some((b) => b.x === 130)).toBe(false);
      expect(active.some((b) => b.x === 145)).toBe(true);

      const slot0 = active[0];
      fx.update(16, DEFAULT_ACCESSIBILITY);
      expect(fx.getActiveVolatileDetonationsView()).toBe(viewRef);
      expect(fx.getActiveVolatileDetonationsView()[0]).toBe(slot0);

      fx.reset();
      expect(fx.getActiveVolatileDetonationsView()).toBe(viewRef);
      expect(fx.getActiveVolatileDetonationsView().length).toBe(0);
    });

    it('satisfies coreAlpha <= 0.55, WCAG >= 3.0:1 at onset across 0/25/50/100%, and strict lum(0%) <= lum(25%) <= lum(50%) <= lum(100%) across full 320ms lifetime', () => {
      expect(
        wcagContrastRatio(VOLATILE_DETONATE_FLASH_RING_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        wcagContrastRatio(VOLATILE_DETONATE_NON_FLASH_RING_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        wcagContrastRatio(VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        wcagContrastRatio(VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);

      const configs: readonly AccessibilitySettings[] = [
        makeA11y({ flashEnabled: false, flashIntensity: 0 }),
        makeA11y({ flashEnabled: true, flashIntensity: 0.25 }),
        makeA11y({ flashEnabled: true, flashIntensity: 0.5 }),
        makeA11y({ flashEnabled: true, flashIntensity: 1.0 }),
      ];
      const ctrls = configs.map(() => new HordeSpecialFxController());
      ctrls.forEach((ctrl, idx) => {
        ctrl.triggerVolatileDetonation(250, 380, 16, configs[idx], 12);
      });

      // Onset blended WCAG >= 3.0:1 for both primary blast ring and heat spike ring
      ctrls.forEach((ctrl, idx) => {
        const b = ctrl.getActiveVolatileDetonationsView()[0]!;
        expect(
          blendedContrastRatio(b.ringColor, b.alpha, ASPHALT_HEX),
          `volatile ring onset CR level ${idx}`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          blendedContrastRatio(b.heatRingColor, b.heatAlpha, ASPHALT_HEX),
          `volatile heatRing onset CR level ${idx}`,
        ).toBeGreaterThanOrEqual(3.0);
      });

      for (let t = 0; t < VOLATILE_DETONATE_LIFE_MS; t += 10) {
        if (t > 0) {
          ctrls.forEach((ctrl, idx) => ctrl.update(10, configs[idx]));
        }

        const bursts = ctrls.map((c) => c.getActiveVolatileDetonationsView()[0]!);
        expect(bursts[0]!.coreAlpha).toBe(0);
        expect(bursts[0]!.ringColor).toBe(VOLATILE_DETONATE_NON_FLASH_RING_COLOR);
        expect(bursts[0]!.heatRingColor).toBe(VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR);

        for (const b of bursts) {
          expect(b.coreAlpha).toBeLessThanOrEqual(0.55 + 1e-9);
        }

        const ringLums = bursts.map((b) =>
          relativeLuminance(blendOverBg(b.ringColor, b.alpha, ASPHALT_HEX)),
        );
        const heatLums = bursts.map((b) =>
          relativeLuminance(blendOverBg(b.heatRingColor, b.heatAlpha, ASPHALT_HEX)),
        );
        const compLums = bursts.map((b) =>
          relativeLuminance(
            blendOverBg(
              b.heatRingColor,
              b.coreAlpha,
              blendOverBg(b.ringColor, b.alpha, ASPHALT_HEX),
            ),
          ),
        );

        for (let i = 1; i < bursts.length; i += 1) {
          expect(ringLums[i]!).toBeGreaterThanOrEqual(ringLums[i - 1]!);
          expect(heatLums[i]!).toBeGreaterThanOrEqual(heatLums[i - 1]!);
          expect(compLums[i]!).toBeGreaterThanOrEqual(compLums[i - 1]!);
        }
      }
    });
  });

  describe('8. EnrageIgnitionPulse zero-GC pool, syncAccessibility across all 4 pools, WCAG >= 3.0:1, and monotonicity', () => {
    it('exports expected constants, expands ring and sparks over 340ms, enforces cap <= 10, and reuses views zero-GC', () => {
      expect(MAX_ENRAGE_IGNITIONS).toBe(10);
      expect(ENRAGE_IGNITION_LIFE_MS).toBe(340);

      const fx = new HordeSpecialFxController();
      const viewRef = fx.getActiveEnrageIgnitionsView();

      fx.triggerEnrageIgnition(Number.NaN, 300, 18);
      fx.triggerEnrageIgnition(240, Number.NEGATIVE_INFINITY, 18);
      fx.triggerEnrageIgnition(240, 300, Number.POSITIVE_INFINITY);
      expect(fx.getActiveEnrageIgnitionsView().length).toBe(0);
      expect(fx.isActive()).toBe(false);

      // Non-positive radius falls back cleanly
      fx.triggerEnrageIgnition(270, 360, 0, DEFAULT_ACCESSIBILITY);
      expect(fx.isActive()).toBe(true);
      expect(fx.getActiveEnrageIgnitionsView()[0]!.radius).toBeGreaterThan(0);
      fx.reset();

      fx.triggerEnrageIgnition(270, 360, 18, DEFAULT_ACCESSIBILITY);
      const e0 = fx.getActiveEnrageIgnitionsView()[0]!;
      expect(e0.ringRadius).toBeCloseTo(18 * 0.55, 6);
      expect(e0.sparkDist).toBeCloseTo(18 * 0.45, 6);
      expect(e0.coreAlpha).toBeLessThanOrEqual(0.55);

      let prevRing = e0.ringRadius;
      let prevSpark = e0.sparkDist;
      let prevAlpha = e0.alpha;

      for (let t = 17; t < ENRAGE_IGNITION_LIFE_MS; t += 17) {
        fx.update(17, DEFAULT_ACCESSIBILITY);
        const active = fx.getActiveEnrageIgnitionsView();
        expect(active.length).toBe(1);
        const p = active[0]!;
        expect(p.ringRadius).toBeGreaterThan(prevRing);
        expect(p.sparkDist).toBeGreaterThan(prevSpark);
        expect(p.alpha).toBeLessThan(prevAlpha);
        expect(p.coreAlpha).toBeLessThanOrEqual(0.55);
        prevRing = p.ringRadius;
        prevSpark = p.sparkDist;
        prevAlpha = p.alpha;
      }

      fx.update(17, DEFAULT_ACCESSIBILITY);
      expect(fx.getActiveEnrageIgnitionsView().length).toBe(0);
      expect(fx.isActive()).toBe(false);

      // Pool cap <= 10 eviction + zero-GC reuse:
      // 777 spawns bright (340ms cd cleared), update(50) -> [R65-F6] 777 is preserved while oldest 4 dim slots (100..130) evict FIFO
      fx.triggerEnrageIgnition(777, 300, 18, DEFAULT_ACCESSIBILITY);
      fx.update(50, DEFAULT_ACCESSIBILITY);
      for (let i = 0; i < MAX_ENRAGE_IGNITIONS + 3; i += 1) {
        fx.triggerEnrageIgnition(100 + i * 10, 310, 18, DEFAULT_ACCESSIBILITY);
      }
      const active = fx.getActiveEnrageIgnitionsView();
      expect(active).toBe(viewRef);
      expect(active.length).toBe(MAX_ENRAGE_IGNITIONS);
      expect(active.some((p) => p.x === 777 && p.bright)).toBe(true);
      expect(active.some((p) => p.x === 100)).toBe(false);
      expect(active.some((p) => p.x === 110)).toBe(false);
      expect(active.some((p) => p.x === 120)).toBe(false);
      expect(active.some((p) => p.x === 130)).toBe(false);
      expect(active.some((p) => p.x === 140)).toBe(true);

      const slot0 = active[0];
      fx.update(16, DEFAULT_ACCESSIBILITY);
      expect(fx.getActiveEnrageIgnitionsView()).toBe(viewRef);
      expect(fx.getActiveEnrageIgnitionsView()[0]).toBe(slot0);
    });

    it('satisfies coreAlpha <= 0.55, WCAG >= 3.0:1 at onset across 0/25/50/100%, strict monotonicity across 340ms, and zero-advance syncAccessibility across all 4 pools', () => {
      expect(
        wcagContrastRatio(ENRAGE_IGNITION_FLASH_RING_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        wcagContrastRatio(ENRAGE_IGNITION_NON_FLASH_RING_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        wcagContrastRatio(ENRAGE_IGNITION_FLASH_SPARK_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        wcagContrastRatio(ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR, ASPHALT_HEX),
      ).toBeGreaterThanOrEqual(3.0);

      const configs: readonly AccessibilitySettings[] = [
        makeA11y({ flashEnabled: false, flashIntensity: 0 }),
        makeA11y({ flashEnabled: true, flashIntensity: 0.25 }),
        makeA11y({ flashEnabled: true, flashIntensity: 0.5 }),
        makeA11y({ flashEnabled: true, flashIntensity: 1.0 }),
      ];
      const ctrls = configs.map(() => new HordeSpecialFxController());
      ctrls.forEach((ctrl, idx) => {
        ctrl.triggerEnrageIgnition(270, 350, 18, configs[idx]);
      });

      ctrls.forEach((ctrl, idx) => {
        const p = ctrl.getActiveEnrageIgnitionsView()[0]!;
        expect(
          blendedContrastRatio(p.ringColor, p.alpha, ASPHALT_HEX),
          `enrage ring onset CR level ${idx}`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          blendedContrastRatio(p.sparkColor, p.alpha, ASPHALT_HEX),
          `enrage spark onset CR level ${idx}`,
        ).toBeGreaterThanOrEqual(3.0);
      });

      for (let t = 0; t < ENRAGE_IGNITION_LIFE_MS; t += 10) {
        if (t > 0) {
          ctrls.forEach((ctrl, idx) => ctrl.update(10, configs[idx]));
        }

        const pulses = ctrls.map((c) => c.getActiveEnrageIgnitionsView()[0]!);
        expect(pulses[0]!.coreAlpha).toBe(0);
        expect(pulses[0]!.ringColor).toBe(ENRAGE_IGNITION_NON_FLASH_RING_COLOR);
        expect(pulses[0]!.sparkColor).toBe(ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR);

        for (const p of pulses) {
          expect(p.coreAlpha).toBeLessThanOrEqual(0.55 + 1e-9);
        }

        const ringLums = pulses.map((p) =>
          relativeLuminance(blendOverBg(p.ringColor, p.alpha, ASPHALT_HEX)),
        );
        const sparkLums = pulses.map((p) =>
          relativeLuminance(blendOverBg(p.sparkColor, p.alpha, ASPHALT_HEX)),
        );
        const compLums = pulses.map((p) =>
          relativeLuminance(
            blendOverBg(p.sparkColor, p.coreAlpha, blendOverBg(p.ringColor, p.alpha, ASPHALT_HEX)),
          ),
        );

        for (let i = 1; i < pulses.length; i += 1) {
          expect(ringLums[i]!).toBeGreaterThanOrEqual(ringLums[i - 1]!);
          expect(sparkLums[i]!).toBeGreaterThanOrEqual(sparkLums[i - 1]!);
          expect(compLums[i]!).toBeGreaterThanOrEqual(compLums[i - 1]!);
        }
      }

      // Zero-advance syncAccessibility across ALL 4 pools simultaneously
      const fx = new HordeSpecialFxController();
      const onA11y = makeA11y({ flashEnabled: true, flashIntensity: 1 });
      const offA11y = makeA11y({ flashEnabled: false, flashIntensity: 1 });

      fx.triggerSpitterAttack(200, 180, 270, 820, onA11y, 'heat');
      fx.triggerSplitterRupture(240, 320, 16, onA11y, 2);
      fx.triggerVolatileDetonation(280, 380, 16, onA11y, 12);
      fx.triggerEnrageIgnition(310, 410, 18, onA11y);
      fx.update(60, onA11y);

      const spitProgBefore = fx.getActiveSpitsView()[0]!.lifeProgress;
      const splitProgBefore = fx.getActiveSplitsView()[0]!.progress;
      const volProgBefore = fx.getActiveVolatileDetonationsView()[0]!.progress;
      const enrProgBefore = fx.getActiveEnrageIgnitionsView()[0]!.progress;

      fx.syncAccessibility(offA11y);

      // Elapsed timers must NOT advance during syncAccessibility
      expect(fx.getActiveSpitsView()[0]!.lifeProgress).toBe(spitProgBefore);
      expect(fx.getActiveSplitsView()[0]!.progress).toBe(splitProgBefore);
      expect(fx.getActiveVolatileDetonationsView()[0]!.progress).toBe(volProgBefore);
      expect(fx.getActiveEnrageIgnitionsView()[0]!.progress).toBe(enrProgBefore);

      // All 4 pools immediately shift to flash-safe palettes and zero coreAlpha
      expect(fx.getActiveSpitsView()[0]!.boltColor).toBe(HEAT_SPIT_NON_FLASH_BOLT_COLOR);
      expect(fx.getActiveSpitsView()[0]!.coreAlpha).toBe(0);
      expect(fx.getActiveSplitsView()[0]!.ringColor).toBe(SPLIT_POD_NON_FLASH_RING_COLOR);
      expect(fx.getActiveSplitsView()[0]!.coreAlpha).toBe(0);
      expect(fx.getActiveVolatileDetonationsView()[0]!.ringColor).toBe(
        VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
      );
      expect(fx.getActiveVolatileDetonationsView()[0]!.coreAlpha).toBe(0);
      expect(fx.getActiveEnrageIgnitionsView()[0]!.ringColor).toBe(
        ENRAGE_IGNITION_NON_FLASH_RING_COLOR,
      );
      expect(fx.getActiveEnrageIgnitionsView()[0]!.coreAlpha).toBe(0);

      // Bit-exact determinism across all 4 pools
      const runAllFour = () => {
        const c = new HordeSpecialFxController();
        c.triggerSpitterAttack(200, 180, 270, 820, onA11y, 'heat');
        c.triggerSplitterRupture(240, 320, 16, onA11y, 2);
        c.triggerVolatileDetonation(280, 380, 16, onA11y, 12);
        c.triggerEnrageIgnition(310, 410, 18, onA11y);
        c.update(95, onA11y);
        c.syncAccessibility(makeA11y({ flashEnabled: true, flashIntensity: 0.5 }));
        c.update(75, makeA11y({ flashEnabled: true, flashIntensity: 0.5 }));
        return {
          spits: c.getActiveSpitsView().map((x) => ({ ...x })),
          splits: c.getActiveSplitsView().map((x) => ({ ...x })),
          volatiles: c.getActiveVolatileDetonationsView().map((x) => ({ ...x })),
          enrages: c.getActiveEnrageIgnitionsView().map((x) => ({ ...x })),
        };
      };
      expect(runAllFour()).toEqual(runAllFour());
    });
  });

  describe('9. Zero-allocation scratch tone fillers (BulwarkAura, VolatileCore, Enraged)', () => {
    it('mutates scratch objects in-place (zero-GC identity), enforces pulse Hz < 2.0 Hz & alpha caps, and stays non-oscillating when Flash is OFF', () => {
      expect(BULWARK_AURA_PULSE_HZ).toBeLessThanOrEqual(1.5);
      expect(BULWARK_AURA_PULSE_HZ).toBeLessThan(2.0);
      expect(BULWARK_AURA_MAX_FILL_ALPHA).toBeLessThanOrEqual(0.14);
      expect(VOLATILE_CORE_PULSE_HZ).toBeLessThanOrEqual(1.85);
      expect(VOLATILE_CORE_PULSE_HZ).toBeLessThan(2.0);
      expect(VOLATILE_CORE_MAX_ALPHA).toBeLessThanOrEqual(0.56);
      expect(ENRAGED_PULSE_HZ).toBeLessThanOrEqual(1.85);
      expect(ENRAGED_PULSE_HZ).toBeLessThan(2.0);

      const bulwark = createBulwarkAuraToneScratch();
      const volatile = createVolatileCoreToneScratch();
      const enraged = createEnragedVisualToneScratch();

      // Identity preservation & steady non-oscillating output when !flashVisible or flashIntensity <= 0
      const bulwarkOff0 = { ...fillBulwarkAuraVisualTone(bulwark, false, 1, 0) };
      const volatileOff0 = { ...fillVolatileCoreVisualTone(volatile, false, 1, 0) };
      const enragedOff0 = { ...fillEnragedVisualTone(enraged, false, 1, 0) };

      for (const timeMs of [17, 133, 412, 999, 2500, 7777]) {
        expect(fillBulwarkAuraVisualTone(bulwark, false, 1, timeMs)).toBe(bulwark);
        expect(bulwark).toEqual(bulwarkOff0);
        expect(fillBulwarkAuraVisualTone(bulwark, true, 0, timeMs)).toEqual(bulwarkOff0);

        expect(fillVolatileCoreVisualTone(volatile, false, 1, timeMs)).toBe(volatile);
        expect(volatile).toEqual(volatileOff0);
        expect(fillVolatileCoreVisualTone(volatile, true, 0, timeMs)).toEqual(volatileOff0);
        expect(volatile.pulseScale).toBe(1);

        expect(fillEnragedVisualTone(enraged, false, 1, timeMs)).toBe(enraged);
        expect(enraged).toEqual(enragedOff0);
        expect(fillEnragedVisualTone(enraged, true, 0, timeMs)).toEqual(enragedOff0);
      }

      // Empirically verify all 3 pulse frequencies over a 10-second window are strictly < 2.0 Hz (< 20 peaks in 10s)
      const countPeaks = (sample: (tMs: number) => number): number => {
        let peaks = 0;
        let prev2 = sample(0);
        let prev1 = sample(10);
        for (let t = 20; t <= 10_000; t += 10) {
          const cur = sample(t);
          if (prev1 > prev2 && prev1 >= cur) {
            peaks += 1;
          }
          prev2 = prev1;
          prev1 = cur;
        }
        return peaks;
      };

      const bulwarkPeaks10s = countPeaks(
        (t) => fillBulwarkAuraVisualTone(bulwark, true, 1, t).rimAlpha,
      );
      const volatilePeaks10s = countPeaks(
        (t) => fillVolatileCoreVisualTone(volatile, true, 1, t).pulseScale,
      );
      const enragedPeaks10s = countPeaks(
        (t) => fillEnragedVisualTone(enraged, true, 1, t).rimAlpha,
      );

      expect(bulwarkPeaks10s / 10).toBeLessThanOrEqual(1.5);
      expect(volatilePeaks10s / 10).toBeLessThanOrEqual(1.85);
      expect(enragedPeaks10s / 10).toBeLessThanOrEqual(1.85);
      expect(bulwarkPeaks10s).toBeGreaterThan(0);
      expect(volatilePeaks10s).toBeGreaterThan(0);
      expect(enragedPeaks10s).toBeGreaterThan(0);
    });

    it('satisfies WCAG >= 3.0:1 vs #25282f, alpha caps, strict 0% <= 25% <= 50% <= 100% monotonicity across full pulse cycles, and NaN/Inf safety', () => {
      const levels: ReadonlyArray<readonly [boolean, number]> = [
        [false, 0],
        [true, 0.25],
        [true, 0.5],
        [true, 1.0],
      ];

      const bulwarks = levels.map(() => createBulwarkAuraToneScratch());
      const volatiles = levels.map(() => createVolatileCoreToneScratch());
      const enrageds = levels.map(() => createEnragedVisualToneScratch());

      for (let t = 0; t <= 3000; t += 23) {
        levels.forEach(([visible, intensity], i) => {
          const b = fillBulwarkAuraVisualTone(bulwarks[i]!, visible, intensity, t);
          const v = fillVolatileCoreVisualTone(volatiles[i]!, visible, intensity, t);
          const e = fillEnragedVisualTone(enrageds[i]!, visible, intensity, t);

          expect(b.fillAlpha).toBeLessThanOrEqual(0.14 + 1e-9);
          expect(v.coreAlpha).toBeLessThanOrEqual(0.56 + 1e-9);
          expect(e.ventAlpha).toBeLessThanOrEqual(0.56 + 1e-9);

          expect(wcagContrastRatio(b.fillColor, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
          expect(blendedContrastRatio(b.rimColor, b.rimAlpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(
            3.0,
          );
          expect(
            blendedContrastRatio(b.memberRimColor, b.memberRimAlpha, ASPHALT_HEX),
          ).toBeGreaterThanOrEqual(3.0);

          expect(
            blendedContrastRatio(v.outerColor, v.outerAlpha, ASPHALT_HEX),
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            blendedContrastRatio(v.coreColor, v.coreAlpha, ASPHALT_HEX),
          ).toBeGreaterThanOrEqual(3.0);

          expect(
            blendedContrastRatio(e.ventColor, e.ventAlpha, ASPHALT_HEX),
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            blendedContrastRatio(e.wakeColor, e.wakeAlpha, ASPHALT_HEX),
          ).toBeGreaterThanOrEqual(3.0);
          expect(blendedContrastRatio(e.rimColor, e.rimAlpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(
            3.0,
          );
        });

        for (let i = 1; i < levels.length; i += 1) {
          const bPrev = bulwarks[i - 1]!;
          const bCur = bulwarks[i]!;
          expect(
            relativeLuminance(blendOverBg(bCur.rimColor, bCur.rimAlpha, ASPHALT_HEX)),
          ).toBeGreaterThanOrEqual(
            relativeLuminance(blendOverBg(bPrev.rimColor, bPrev.rimAlpha, ASPHALT_HEX)),
          );
          expect(
            relativeLuminance(blendOverBg(bCur.fillColor, bCur.fillAlpha, ASPHALT_HEX)),
          ).toBeGreaterThanOrEqual(
            relativeLuminance(blendOverBg(bPrev.fillColor, bPrev.fillAlpha, ASPHALT_HEX)),
          );
          expect(
            relativeLuminance(blendOverBg(bCur.memberRimColor, bCur.memberRimAlpha, ASPHALT_HEX)),
          ).toBeGreaterThanOrEqual(
            relativeLuminance(blendOverBg(bPrev.memberRimColor, bPrev.memberRimAlpha, ASPHALT_HEX)),
          );

          const vPrev = volatiles[i - 1]!;
          const vCur = volatiles[i]!;
          expect(
            relativeLuminance(blendOverBg(vCur.outerColor, vCur.outerAlpha, ASPHALT_HEX)),
          ).toBeGreaterThanOrEqual(
            relativeLuminance(blendOverBg(vPrev.outerColor, vPrev.outerAlpha, ASPHALT_HEX)),
          );
          expect(
            relativeLuminance(blendOverBg(vCur.coreColor, vCur.coreAlpha, ASPHALT_HEX)),
          ).toBeGreaterThanOrEqual(
            relativeLuminance(blendOverBg(vPrev.coreColor, vPrev.coreAlpha, ASPHALT_HEX)),
          );
          expect(vCur.pulseScale).toBeGreaterThanOrEqual(vPrev.pulseScale);

          const ePrev = enrageds[i - 1]!;
          const eCur = enrageds[i]!;
          expect(
            relativeLuminance(blendOverBg(eCur.ventColor, eCur.ventAlpha, ASPHALT_HEX)),
          ).toBeGreaterThanOrEqual(
            relativeLuminance(blendOverBg(ePrev.ventColor, ePrev.ventAlpha, ASPHALT_HEX)),
          );
          expect(
            relativeLuminance(blendOverBg(eCur.wakeColor, eCur.wakeAlpha, ASPHALT_HEX)),
          ).toBeGreaterThanOrEqual(
            relativeLuminance(blendOverBg(ePrev.wakeColor, ePrev.wakeAlpha, ASPHALT_HEX)),
          );
          expect(
            relativeLuminance(blendOverBg(eCur.rimColor, eCur.rimAlpha, ASPHALT_HEX)),
          ).toBeGreaterThanOrEqual(
            relativeLuminance(blendOverBg(ePrev.rimColor, ePrev.rimAlpha, ASPHALT_HEX)),
          );
        }
      }

      // NaN / Infinity / out-of-range resilience
      const bSafe = fillBulwarkAuraVisualTone(
        createBulwarkAuraToneScratch(),
        true,
        Number.NaN,
        Number.POSITIVE_INFINITY,
      );
      const vSafe = fillVolatileCoreVisualTone(
        createVolatileCoreToneScratch(),
        true,
        Number.NEGATIVE_INFINITY,
        Number.NaN,
      );
      const eSafe = fillEnragedVisualTone(
        createEnragedVisualToneScratch(),
        true,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      );

      for (const val of [
        bSafe.rimColor,
        bSafe.rimAlpha,
        bSafe.fillColor,
        bSafe.fillAlpha,
        bSafe.memberRimColor,
        bSafe.memberRimAlpha,
        vSafe.outerColor,
        vSafe.outerAlpha,
        vSafe.coreColor,
        vSafe.coreAlpha,
        vSafe.pulseScale,
        eSafe.ventColor,
        eSafe.ventAlpha,
        eSafe.wakeColor,
        eSafe.wakeAlpha,
        eSafe.rimColor,
        eSafe.rimAlpha,
      ]) {
        expect(Number.isFinite(val)).toBe(true);
      }
      expect(bSafe.fillAlpha).toBeLessThanOrEqual(0.14);
      expect(vSafe.coreAlpha).toBeLessThanOrEqual(0.56);
      expect(eSafe.ventAlpha).toBeLessThanOrEqual(0.56);
    });
  });
});
