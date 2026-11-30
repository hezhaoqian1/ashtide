import { describe, expect, it } from 'vitest';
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
  HORDE_FX_ASPHALT_HEX,
  HordeSpecialFxController,
  MAX_ACID_SPIT_BOLTS,
  MAX_SPLIT_POD_BURSTS,
  SPLIT_POD_FLASH_FILAMENT_COLOR,
  SPLIT_POD_FLASH_RING_COLOR,
  SPLIT_POD_LIFE_MS,
  SPLIT_POD_NON_FLASH_FILAMENT_COLOR,
  SPLIT_POD_NON_FLASH_RING_COLOR,
  resolveSwarmLodStyle,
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

      // Spawn an older bolt first, age it by 50ms, then spawn 16 more bolts
      fx.triggerSpitterAttack(999, 120, 270, 820);
      fx.update(50, DEFAULT_ACCESSIBILITY);
      for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
        fx.triggerSpitterAttack(100 + i * 10, 160, 270, 820);
      }

      const active = fx.getActiveSpitsView();
      expect(active).toBe(spitsViewRef);
      expect(active.length).toBe(MAX_ACID_SPIT_BOLTS);
      // Oldest bolt (sourceX === 999) must have been evicted
      expect(active.some((b) => b.sourceX === 999)).toBe(false);

      // Same-frame burst beyond cap evicts oldest by spawn order
      fx.triggerSpitterAttack(555, 160, 270, 820);
      expect(fx.getActiveSpitsView().length).toBe(MAX_ACID_SPIT_BOLTS);
      expect(fx.getActiveSpitsView().some((b) => b.sourceX === 100)).toBe(false);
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

      // Spawn oldest burst, age by 40ms, then fill past pool capacity
      fx.triggerSplitterRupture(888, 300, 15);
      fx.update(40, DEFAULT_ACCESSIBILITY);
      for (let i = 0; i < MAX_SPLIT_POD_BURSTS + 3; i += 1) {
        fx.triggerSplitterRupture(100 + i * 12, 320, 15);
      }

      const active = fx.getActiveSplitsView();
      expect(active).toBe(splitsViewRef);
      expect(active.length).toBe(MAX_SPLIT_POD_BURSTS);
      expect(active.some((b) => b.x === 888)).toBe(false);
      // First 3 of the 15 same-frame spawns (x = 100, 112, 124) were evicted in FIFO order
      expect(active.some((b) => b.x === 100)).toBe(false);
      expect(active.some((b) => b.x === 112)).toBe(false);
      expect(active.some((b) => b.x === 124)).toBe(false);
      expect(active.some((b) => b.x === 136)).toBe(true);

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

        expect(b50.boltColor).toBe(ACID_SPIT_FLASH_BOLT_COLOR);
        expect(b50.coreColor).toBe(ACID_SPIT_FLASH_CORE_COLOR);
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

          expect(s50.ringColor).toBe(SPLIT_POD_FLASH_RING_COLOR);
          expect(s50.filamentColor).toBe(SPLIT_POD_FLASH_FILAMENT_COLOR);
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
});
