import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASPHALT_BASE_HEX,
  DEFAULT_DEFENSE_LINE_Y,
  ELITE_ARMOR_THRESHOLD,
  HORDE_ARCHETYPE_SILHOUETTES,
  HORDE_BOSS_RIM_EXPAND_PX,
  HORDE_BOSS_RIM_HEX,
  HORDE_PRIORITY_THREAT_RIM_EXPAND_PX,
  HORDE_SCORCH_HEXER_PRIORITY_ACCENT_HEX,
  HORDE_SCORCH_HEXER_PRIORITY_RIM_HEX,
  HORDE_WARDEN_ELITE_RIM_EXPAND_PX,
  SWARM_LOD_ACTIVE_THRESHOLD,
  SWARM_LOD_DEFAULT_RIM_EXPAND_PX,
  SWARM_LOD_ROUTINE_RIM_EXPAND_PX,
  classifyHordeEntityLod,
  createHordeSilhouetteProfileScratch,
  resolveHordeSilhouetteProfile,
  type EntityLodTier,
  type HordeArchetype,
  type HordeContrastPriorityTier,
  type HordeSilhouetteEntityInput,
  type HordeSilhouetteProfile,
} from '../src/render/hordeVisuals';
import {
  BULWARK_AURA_PULSE_HZ,
  HORDE_ARCHETYPE_SILHOUETTES as HORDE_ARCHETYPE_SILHOUETTES_FROM_INDEX,
  createBulwarkAuraToneScratch,
  createHordeSilhouetteProfileScratch as createHordeSilhouetteProfileScratchFromIndex,
  fillBulwarkAuraVisualTone,
  resolveHordeSilhouetteProfile as resolveHordeSilhouetteProfileFromIndex,
} from '../src/render/index';

// ---------------------------------------------------------------------------
// WCAG 2.1 SC 1.4.11 Float & 8-Bit Contrast / 2x Bulwark Compositing Helpers
// ---------------------------------------------------------------------------

const MIN_WCAG_NON_TEXT_CR = 3.05;
const ALL_ARCHETYPES: readonly HordeArchetype[] = [
  'crawler',
  'sprinter',
  'armored',
  'splitter',
  'spitter',
  'warden',
];

type RgbTuple = readonly [number, number, number];

function unpackRgb(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbChannelToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbRelativeLuminance(rgb: RgbTuple): number {
  return (
    0.2126 * srgbChannelToLinear(rgb[0]) +
    0.7152 * srgbChannelToLinear(rgb[1]) +
    0.0722 * srgbChannelToLinear(rgb[2])
  );
}

function hexRelativeLuminance(hex: number): number {
  return rgbRelativeLuminance(unpackRgb(hex));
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

function stackAuraBackground(
  baseHex: number,
  auraHex: number,
  auraAlpha: number,
  layers: 0 | 1 | 2,
): { readonly bgF: RgbTuple; readonly bg8: RgbTuple } {
  const auraRgb = unpackRgb(auraHex);
  let bgF = unpackRgb(baseHex);
  let bg8 = unpackRgb(baseHex);
  for (let i = 0; i < layers; i += 1) {
    bgF = blendFloat(auraRgb, auraAlpha, bgF);
    bg8 = blend8Bit(auraRgb, auraAlpha, bg8);
  }
  return { bgF, bg8 };
}

function makeEntity(
  overrides: Partial<HordeSilhouetteEntityInput> = {},
): HordeSilhouetteEntityInput {
  return {
    archetype: 'crawler',
    y: 260,
    radius: 16,
    hp: 60,
    maxHp: 60,
    armor: 0,
    shield: 0,
    maxShield: 0,
    isBoss: false,
    ...overrides,
  };
}

function expectAllProfileFieldsFinite(profile: HordeSilhouetteProfile): void {
  expect(Number.isFinite(profile.contrastRank)).toBe(true);
  expect(Number.isFinite(profile.widthScale)).toBe(true);
  expect(Number.isFinite(profile.heightScale)).toBe(true);
  expect(Number.isFinite(profile.aspectRatio)).toBe(true);
  expect(Number.isFinite(profile.prowTaper)).toBe(true);
  expect(Number.isFinite(profile.shoulderRatio)).toBe(true);
  expect(Number.isFinite(profile.rimExpandPx)).toBe(true);
  expect(Number.isFinite(profile.outerRadius)).toBe(true);
  expect(Number.isFinite(profile.rimHex)).toBe(true);
  expect(Number.isFinite(profile.rimAlpha)).toBe(true);
  expect(Number.isFinite(profile.rimLuminance)).toBe(true);
  expect(Number.isFinite(profile.accentHex)).toBe(true);
  expect(profile.widthScale).toBeGreaterThan(0);
  expect(profile.heightScale).toBeGreaterThan(0);
  expect(profile.aspectRatio).toBeGreaterThan(0);
  expect(profile.rimExpandPx).toBeGreaterThan(0);
  expect(profile.outerRadius).toBeGreaterThanOrEqual(0);
  expect(profile.rimAlpha).toBeGreaterThan(0);
  expect(profile.rimAlpha).toBeLessThanOrEqual(1);
  expect(profile.rimLuminance).toBeGreaterThan(0);
  expect(profile.rimLuminance).toBeLessThanOrEqual(1);
}

describe('hordeVisuals P2 #5: high-density horde silhouette differentiation & elite vs grunt rim hierarchy', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('1. Unmistakable 6-archetype silhouette geometry grammar & frozen barrel exports', () => {
    it('exports deeply frozen HORDE_ARCHETYPE_SILHOUETTES and identical barrel re-exports from src/render/index', () => {
      expect(HORDE_ARCHETYPE_SILHOUETTES_FROM_INDEX).toBe(HORDE_ARCHETYPE_SILHOUETTES);
      expect(createHordeSilhouetteProfileScratchFromIndex).toBe(
        createHordeSilhouetteProfileScratch,
      );
      expect(resolveHordeSilhouetteProfileFromIndex).toBe(resolveHordeSilhouetteProfile);

      expect(Object.isFrozen(HORDE_ARCHETYPE_SILHOUETTES)).toBe(true);
      for (const archetype of ALL_ARCHETYPES) {
        const spec = HORDE_ARCHETYPE_SILHOUETTES[archetype];
        expect(spec).toBeDefined();
        expect(Object.isFrozen(spec)).toBe(true);
        expect(spec.archetype).toBe(archetype);
        expect(spec.aspectRatio).toBeCloseTo(spec.widthScale / spec.heightScale, 12);
      }
    });

    it('gives all 6 archetypes unique geometry signatures, aspect ratios, prow tapers, shoulder ratios, and core marks', () => {
      const widthScales = new Set<number>();
      const heightScales = new Set<number>();
      const aspectRatios = new Set<number>();
      const prowTapers = new Set<number>();
      const shoulderRatios = new Set<number>();
      const coreMarkKinds = new Set<string>();
      const fullSignatures = new Set<string>();

      for (const archetype of ALL_ARCHETYPES) {
        const spec = HORDE_ARCHETYPE_SILHOUETTES[archetype];
        widthScales.add(spec.widthScale);
        heightScales.add(spec.heightScale);
        aspectRatios.add(Number(spec.aspectRatio.toFixed(4)));
        prowTapers.add(spec.prowTaper);
        shoulderRatios.add(spec.shoulderRatio);
        coreMarkKinds.add(spec.coreMarkKind);
        fullSignatures.add(
          `${spec.widthScale}|${spec.heightScale}|${spec.prowTaper}|${spec.shoulderRatio}|${spec.coreMarkKind}`,
        );
      }

      expect(widthScales.size).toBe(6);
      expect(heightScales.size).toBe(6);
      expect(aspectRatios.size).toBe(6);
      expect(prowTapers.size).toBe(6);
      expect(shoulderRatios.size).toBe(6);
      expect(coreMarkKinds.size).toBe(6);
      expect(fullSignatures.size).toBe(6);

      // Semantic monochrome readability invariants across archetypes:
      const { crawler, sprinter, armored, splitter, spitter, warden } = HORDE_ARCHETYPE_SILHOUETTES;

      // sprinter: narrowest elongated dart spearhead with razor prow
      expect(sprinter.widthScale).toBeLessThan(spitter.widthScale);
      expect(sprinter.aspectRatio).toBeLessThan(0.7);
      expect(sprinter.prowTaper).toBeLessThan(0.25);
      expect(sprinter.heightScale).toBeGreaterThan(crawler.heightScale);
      expect(sprinter.shoulderRatio).toBeLessThan(spitter.shoulderRatio);
      expect(sprinter.coreMarkKind).toBe('dart_keel');

      // crawler: broad squat heavy slab (wider than tall)
      expect(crawler.widthScale).toBeGreaterThan(crawler.heightScale);
      expect(crawler.aspectRatio).toBeGreaterThan(1.05);
      expect(crawler.prowTaper).toBeGreaterThan(sprinter.prowTaper);
      expect(crawler.coreMarkKind).toBe('slab_vent');

      // armored: widest non-warden chamfered bastion with squared pauldrons
      expect(armored.widthScale).toBeGreaterThan(crawler.widthScale);
      expect(armored.widthScale).toBeGreaterThan(splitter.widthScale);
      expect(armored.shoulderRatio).toBeGreaterThan(crawler.shoulderRatio);
      expect(armored.prowTaper).toBeGreaterThan(crawler.prowTaper);
      expect(armored.aspectRatio).toBeGreaterThan(crawler.aspectRatio);
      expect(armored.coreMarkKind).toBe('bastion_chevron');

      // splitter: twin-lobed width with pinched saddle waist & split seam
      expect(splitter.widthScale).toBeGreaterThan(crawler.widthScale);
      expect(splitter.shoulderRatio).toBeLessThan(crawler.shoulderRatio);
      expect(splitter.coreMarkKind).toBe('split_seam');

      // spitter: slender collared acid emitter between sprinter and crawler width
      expect(spitter.widthScale).toBeGreaterThan(sprinter.widthScale);
      expect(spitter.widthScale).toBeLessThan(crawler.widthScale);
      expect(spitter.aspectRatio).toBeLessThan(1.0);
      expect(spitter.prowTaper).toBeGreaterThan(sprinter.prowTaper);
      expect(spitter.prowTaper).toBeLessThan(crawler.prowTaper);
      expect(spitter.coreMarkKind).toBe('acid_core');

      // warden: colossal crowned juggernaut dominating both width, height, and footprint area
      const wardenArea = warden.widthScale * warden.heightScale;
      for (const other of ['crawler', 'sprinter', 'armored', 'splitter', 'spitter'] as const) {
        const s = HORDE_ARCHETYPE_SILHOUETTES[other];
        expect(warden.widthScale).toBeGreaterThan(s.widthScale);
        expect(warden.heightScale).toBeGreaterThan(s.heightScale);
        expect(wardenArea).toBeGreaterThan(s.widthScale * s.heightScale * 1.5);
      }
      expect(warden.shoulderRatio).toBe(1.0);
      expect(warden.coreMarkKind).toBe('boss_crown');
    });
  });

  describe('2. Strict visual hierarchy (boss >= priority_threat > standard >= grunt_receded)', () => {
    it('recedes dense routine crawlers & sprinters while preserving standard near-breach/sparse grunts and elevating all high-threat triggers', () => {
      const routineCrawler = makeEntity({ archetype: 'crawler', y: 220, radius: 15 });
      const routineSprinter = makeEntity({ archetype: 'sprinter', y: 220, radius: 14 });

      // Sparse / boundary (<= SWARM_LOD_ACTIVE_THRESHOLD, matching classifyHordeEntityLod) or standard LOD stays 'standard'
      expect(
        classifyHordeEntityLod(
          {
            archetype: 'crawler',
            y: 220,
            radius: 15,
            hp: 60,
            maxHp: 60,
            armor: 0,
            shield: 0,
            maxShield: 0,
            isBoss: false,
          },
          SWARM_LOD_ACTIVE_THRESHOLD,
          DEFAULT_DEFENSE_LINE_Y,
        ),
      ).toBe('standard');
      expect(
        classifyHordeEntityLod(
          {
            archetype: 'crawler',
            y: 220,
            radius: 15,
            hp: 60,
            maxHp: 60,
            armor: 0,
            shield: 0,
            maxShield: 0,
            isBoss: false,
          },
          SWARM_LOD_ACTIVE_THRESHOLD + 1,
          DEFAULT_DEFENSE_LINE_Y,
        ),
      ).toBe('swarm_lod');

      for (const sparseCount of [SWARM_LOD_ACTIVE_THRESHOLD - 1, SWARM_LOD_ACTIVE_THRESHOLD]) {
        const sparseCrawler = resolveHordeSilhouetteProfile(
          routineCrawler,
          'swarm_lod',
          sparseCount,
        );
        expect(sparseCrawler.priorityTier, `activeCount=${sparseCount}`).toBe('standard');
        expect(sparseCrawler.rimExpandPx, `activeCount=${sparseCount}`).toBe(
          SWARM_LOD_DEFAULT_RIM_EXPAND_PX,
        );
        expect(sparseCrawler.contrastRank, `activeCount=${sparseCount}`).toBe(1);
        expect(sparseCrawler.isPriorityElevated, `activeCount=${sparseCount}`).toBe(false);
      }

      const nearBreachCrawler = resolveHordeSilhouetteProfile(routineCrawler, 'standard', 200);
      expect(nearBreachCrawler.priorityTier).toBe('standard');
      expect(nearBreachCrawler.rimExpandPx).toBe(SWARM_LOD_DEFAULT_RIM_EXPAND_PX);

      // Dense (> SWARM_LOD_ACTIVE_THRESHOLD, starting at 37) in swarm_lod recedes routine grunts
      for (const denseCount of [SWARM_LOD_ACTIVE_THRESHOLD + 1, 120, 200]) {
        const recCrawler = resolveHordeSilhouetteProfile(routineCrawler, 'swarm_lod', denseCount);
        const recSprinter = resolveHordeSilhouetteProfile(routineSprinter, 'swarm_lod', denseCount);

        expect(recCrawler.priorityTier).toBe('grunt_receded');
        expect(recCrawler.rimExpandPx).toBe(SWARM_LOD_ROUTINE_RIM_EXPAND_PX);
        expect(recCrawler.outerRadius).toBeCloseTo(15 + SWARM_LOD_ROUTINE_RIM_EXPAND_PX, 8);
        expect(recCrawler.contrastRank).toBe(0);
        expect(recCrawler.isPriorityElevated).toBe(false);

        expect(recSprinter.priorityTier).toBe('grunt_receded');
        expect(recSprinter.rimExpandPx).toBe(SWARM_LOD_ROUTINE_RIM_EXPAND_PX);
        expect(recSprinter.outerRadius).toBeCloseTo(14 + SWARM_LOD_ROUTINE_RIM_EXPAND_PX, 8);
        expect(recSprinter.contrastRank).toBe(0);
        expect(recSprinter.isPriorityElevated).toBe(false);
      }

      // Armor just below ELITE_ARMOR_THRESHOLD stays routine grunt_receded
      const lightArmorCrawler = resolveHordeSilhouetteProfile(
        makeEntity({ archetype: 'crawler', armor: ELITE_ARMOR_THRESHOLD - 1 }),
        'swarm_lod',
        180,
      );
      expect(lightArmorCrawler.priorityTier).toBe('grunt_receded');

      // Every high-threat trigger elevates to priority_threat even when called with swarm_lod & 200 active
      const priorityCases: ReadonlyArray<{
        readonly label: string;
        readonly entity: HordeSilhouetteEntityInput;
        readonly lodTier: EntityLodTier;
      }> = [
        { label: 'armored archetype', entity: makeEntity({ archetype: 'armored' }), lodTier: 'swarm_lod' },
        { label: 'splitter archetype', entity: makeEntity({ archetype: 'splitter' }), lodTier: 'swarm_lod' },
        { label: 'spitter archetype', entity: makeEntity({ archetype: 'spitter' }), lodTier: 'swarm_lod' },
        {
          label: 'scorch-hexer spitter',
          entity: makeEntity({ archetype: 'spitter', kind: 'scorch-hexer' }),
          lodTier: 'swarm_lod',
        },
        { label: 'non-boss warden', entity: makeEntity({ archetype: 'warden', isBoss: false }), lodTier: 'swarm_lod' },
        {
          label: 'affixed crawler',
          entity: makeEntity({ archetype: 'crawler', eliteAffix: 'scorch-wake' }),
          lodTier: 'swarm_lod',
        },
        {
          label: 'active shield crawler',
          entity: makeEntity({ archetype: 'crawler', shield: 25, maxShield: 0 }),
          lodTier: 'swarm_lod',
        },
        {
          label: 'maxShield sprinter',
          entity: makeEntity({ archetype: 'sprinter', shield: 0, maxShield: 30 }),
          lodTier: 'swarm_lod',
        },
        {
          label: 'enraged crawler',
          entity: makeEntity({ archetype: 'crawler', enraged: true }),
          lodTier: 'swarm_lod',
        },
        {
          label: 'enrage-capable crawler',
          entity: makeEntity({
            archetype: 'crawler',
            enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
          }),
          lodTier: 'swarm_lod',
        },
        {
          label: 'volatile sprinter',
          entity: makeEntity({ archetype: 'sprinter', selfDestructOnAttack: true }),
          lodTier: 'swarm_lod',
        },
        {
          label: 'heavy armor >= threshold crawler',
          entity: makeEntity({ archetype: 'crawler', armor: ELITE_ARMOR_THRESHOLD }),
          lodTier: 'swarm_lod',
        },
        {
          label: 'bulwark aura crawler',
          entity: makeEntity({
            archetype: 'crawler',
            bulwarkAura: { radius: 135, damageReduction: 0.32 },
          }),
          lodTier: 'swarm_lod',
        },
        {
          label: 'heat-attack sprinter',
          entity: makeEntity({ archetype: 'sprinter', turretHeatOnHit: 9 }),
          lodTier: 'swarm_lod',
        },
        {
          label: 'splitIntoId crawler',
          entity: makeEntity({ archetype: 'crawler', splitIntoId: 'ash-mite' }),
          lodTier: 'swarm_lod',
        },
        {
          label: 'expansion species kiln-ram',
          entity: makeEntity({ archetype: 'crawler', kind: 'kiln-ram' }),
          lodTier: 'swarm_lod',
        },
        {
          label: 'explicit elite LOD crawler',
          entity: makeEntity({ archetype: 'crawler' }),
          lodTier: 'elite',
        },
      ];

      for (const tc of priorityCases) {
        const profile = resolveHordeSilhouetteProfile(tc.entity, tc.lodTier, 200);
        expect(profile.priorityTier, tc.label).toBe('priority_threat');
        expect(profile.contrastRank, tc.label).toBe(2);
        expect(profile.isPriorityElevated, tc.label).toBe(true);
        expect(profile.rimExpandPx, tc.label).toBeGreaterThanOrEqual(
          SWARM_LOD_DEFAULT_RIM_EXPAND_PX,
        );
        expect(profile.rimExpandPx, tc.label).toBeGreaterThanOrEqual(
          HORDE_PRIORITY_THREAT_RIM_EXPAND_PX,
        );
      }

      // Boss always resolves to 'boss' tier regardless of archetype or lodTier
      const bossWarden = resolveHordeSilhouetteProfile(
        makeEntity({ archetype: 'warden', isBoss: true, radius: 42 }),
        'elite',
        200,
      );
      const bossCrawler = resolveHordeSilhouetteProfile(
        makeEntity({ archetype: 'crawler', isBoss: true, radius: 36 }),
        'swarm_lod',
        200,
      );
      for (const boss of [bossWarden, bossCrawler]) {
        expect(boss.priorityTier).toBe('boss');
        expect(boss.contrastRank).toBe(3);
        expect(boss.isPriorityElevated).toBe(true);
        expect(boss.rimExpandPx).toBe(HORDE_BOSS_RIM_EXPAND_PX);
        expect(boss.rimHex).toBe(HORDE_BOSS_RIM_HEX);
      }
      expect(bossWarden.outerRadius).toBeCloseTo(42 + HORDE_BOSS_RIM_EXPAND_PX, 8);
    });

    it('enforces boss >= priority_threat > standard >= grunt_receded in BOTH rim thickness and WCAG relative luminance across every archetype', () => {
      const buckets: Record<HordeContrastPriorityTier, HordeSilhouetteProfile[]> = {
        grunt_receded: [],
        standard: [],
        priority_threat: [],
        boss: [],
      };

      // Populate every tier across all applicable archetypes & variants
      for (const archetype of ['crawler', 'sprinter'] as const) {
        buckets.grunt_receded.push(
          resolveHordeSilhouetteProfile(makeEntity({ archetype }), 'swarm_lod', 200),
        );
        buckets.standard.push(
          resolveHordeSilhouetteProfile(makeEntity({ archetype }), 'standard', 200),
        );
        buckets.priority_threat.push(
          resolveHordeSilhouetteProfile(
            makeEntity({ archetype, eliteAffix: 'scorch-wake' }),
            'swarm_lod',
            200,
          ),
        );
      }
      for (const archetype of ['armored', 'splitter', 'spitter', 'warden'] as const) {
        buckets.priority_threat.push(
          resolveHordeSilhouetteProfile(makeEntity({ archetype, isBoss: false }), 'elite', 200),
        );
      }
      buckets.priority_threat.push(
        resolveHordeSilhouetteProfile(
          makeEntity({ archetype: 'spitter', kind: 'scorch-hexer' }),
          'elite',
          200,
        ),
      );
      for (const archetype of ALL_ARCHETYPES) {
        buckets.boss.push(
          resolveHordeSilhouetteProfile(makeEntity({ archetype, isBoss: true }), 'elite', 200),
        );
      }

      // Verify exact rimLuminance accuracy on every sampled profile
      for (const tier of ['grunt_receded', 'standard', 'priority_threat', 'boss'] as const) {
        expect(buckets[tier].length).toBeGreaterThan(0);
        for (const p of buckets[tier]) {
          expect(p.priorityTier).toBe(tier);
          expect(p.rimLuminance).toBeCloseTo(hexRelativeLuminance(p.rimHex), 10);
        }
      }

      const minRim = (arr: readonly HordeSilhouetteProfile[]) =>
        Math.min(...arr.map((p) => p.rimExpandPx));
      const maxRim = (arr: readonly HordeSilhouetteProfile[]) =>
        Math.max(...arr.map((p) => p.rimExpandPx));
      const minLum = (arr: readonly HordeSilhouetteProfile[]) =>
        Math.min(...arr.map((p) => p.rimLuminance));
      const maxLum = (arr: readonly HordeSilhouetteProfile[]) =>
        Math.max(...arr.map((p) => p.rimLuminance));

      // Rim thickness hierarchy: boss >= priority_threat > standard >= grunt_receded (in fact strictly ordered)
      expect(minRim(buckets.boss)).toBeGreaterThanOrEqual(maxRim(buckets.priority_threat));
      expect(minRim(buckets.priority_threat)).toBeGreaterThan(maxRim(buckets.standard));
      expect(minRim(buckets.standard)).toBeGreaterThanOrEqual(maxRim(buckets.grunt_receded));
      expect(minRim(buckets.standard)).toBeGreaterThan(maxRim(buckets.grunt_receded));
      expect(maxRim(buckets.priority_threat)).toBe(HORDE_WARDEN_ELITE_RIM_EXPAND_PX);

      // Relative luminance hierarchy: boss >= priority_threat > standard >= grunt_receded (strictly ordered)
      expect(minLum(buckets.boss)).toBeGreaterThanOrEqual(maxLum(buckets.priority_threat));
      expect(minLum(buckets.boss)).toBeGreaterThan(maxLum(buckets.priority_threat));
      expect(minLum(buckets.priority_threat)).toBeGreaterThan(maxLum(buckets.standard));
      expect(minLum(buckets.standard)).toBeGreaterThanOrEqual(maxLum(buckets.grunt_receded));
      expect(minLum(buckets.standard)).toBeGreaterThan(maxLum(buckets.grunt_receded));
    });
  });

  describe('3. WCAG 2.1 SC 1.4.11 (>= 3.05:1 float & 8-bit) over dark road, centerline & 2x Bulwark auras', () => {
    it('clears >= 3.05:1 (both float and 8-bit quantized) for every resolved rimHex & accentHex across all surfaces and 1x/2x Bulwark auras', () => {
      const auraOffTone = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 0);
      const auraPeakTone = fillBulwarkAuraVisualTone(
        createBulwarkAuraToneScratch(),
        true,
        1.0,
        (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
      );

      const centerlineRgb = unpackRgb(0xb98939);
      const asphaltRgb = unpackRgb(ASPHALT_BASE_HEX);

      const bgMatrix: Array<{
        readonly label: string;
        readonly bgF: RgbTuple;
        readonly bg8: RgbTuple;
      }> = [
        { label: '#0d1015 backing', bgF: unpackRgb(0x0d1015), bg8: unpackRgb(0x0d1015) },
        { label: '#181c23 void', bgF: unpackRgb(0x181c23), bg8: unpackRgb(0x181c23) },
        { label: '#1e2027 shoulder', bgF: unpackRgb(0x1e2027), bg8: unpackRgb(0x1e2027) },
        { label: '#25282f asphalt', bgF: asphaltRgb, bg8: asphaltRgb },
        { label: '#2f343e bunker', bgF: unpackRgb(0x2f343e), bg8: unpackRgb(0x2f343e) },
        { label: '#333845 lane-dash', bgF: unpackRgb(0x333845), bg8: unpackRgb(0x333845) },
        { label: '#685434 centerline hex', bgF: unpackRgb(0x685434), bg8: unpackRgb(0x685434) },
        {
          label: '#685434 centerline blended (0xb98939@0.45/#25282f)',
          bgF: blendFloat(centerlineRgb, 0.45, asphaltRgb),
          bg8: blend8Bit(centerlineRgb, 0.45, asphaltRgb),
        },
      ];

      // 1x & 2x Boss and Ash-Warder Bulwark auras (Flash-OFF and Flash-100% PEAK) on both #25282f and #333845
      const auraConfigs: ReadonlyArray<{
        readonly name: string;
        readonly color: number;
        readonly alpha: number;
      }> = [
        { name: 'BossBulwark-OFF', color: auraOffTone.fillColor, alpha: auraOffTone.fillAlpha },
        { name: 'WarderBulwark-OFF', color: 0x2ea89a, alpha: 0.06 },
        { name: 'BossBulwark-PEAK', color: auraPeakTone.fillColor, alpha: auraPeakTone.fillAlpha },
        { name: 'WarderBulwark-PEAK', color: 0x40ecd8, alpha: 0.14 },
      ];
      for (const baseHex of [ASPHALT_BASE_HEX, 0x333845] as const) {
        for (const aura of auraConfigs) {
          for (const layers of [1, 2] as const) {
            const stacked = stackAuraBackground(baseHex, aura.color, aura.alpha, layers);
            bgMatrix.push({
              label: `${layers}x ${aura.name} over #${baseHex.toString(16)}`,
              bgF: stacked.bgF,
              bg8: stacked.bg8,
            });
          }
        }
      }

      // Collect every distinct profile emitted across all archetypes, tiers, and special variants
      const samples: Array<{ readonly label: string; readonly profile: HordeSilhouetteProfile }> = [
        {
          label: 'grunt_receded:crawler',
          profile: resolveHordeSilhouetteProfile(makeEntity({ archetype: 'crawler' }), 'swarm_lod', 200),
        },
        {
          label: 'grunt_receded:sprinter',
          profile: resolveHordeSilhouetteProfile(makeEntity({ archetype: 'sprinter' }), 'swarm_lod', 200),
        },
        {
          label: 'standard:crawler',
          profile: resolveHordeSilhouetteProfile(makeEntity({ archetype: 'crawler' }), 'standard', 200),
        },
        {
          label: 'standard:sprinter',
          profile: resolveHordeSilhouetteProfile(makeEntity({ archetype: 'sprinter' }), 'standard', 200),
        },
        {
          label: 'priority:crawler',
          profile: resolveHordeSilhouetteProfile(
            makeEntity({ archetype: 'crawler', eliteAffix: 'scorch-wake' }),
            'swarm_lod',
            200,
          ),
        },
        {
          label: 'priority:sprinter',
          profile: resolveHordeSilhouetteProfile(
            makeEntity({ archetype: 'sprinter', shield: 20 }),
            'swarm_lod',
            200,
          ),
        },
        {
          label: 'priority:armored',
          profile: resolveHordeSilhouetteProfile(makeEntity({ archetype: 'armored' }), 'elite', 200),
        },
        {
          label: 'priority:splitter',
          profile: resolveHordeSilhouetteProfile(makeEntity({ archetype: 'splitter' }), 'elite', 200),
        },
        {
          label: 'priority:spitter',
          profile: resolveHordeSilhouetteProfile(makeEntity({ archetype: 'spitter' }), 'elite', 200),
        },
        {
          label: 'priority:spitter(scorch-hexer)',
          profile: resolveHordeSilhouetteProfile(
            makeEntity({ archetype: 'spitter', kind: 'scorch-hexer' }),
            'elite',
            200,
          ),
        },
        {
          label: 'priority:warden(non-boss)',
          profile: resolveHordeSilhouetteProfile(
            makeEntity({ archetype: 'warden', isBoss: false }),
            'elite',
            200,
          ),
        },
        {
          label: 'boss:warden',
          profile: resolveHordeSilhouetteProfile(
            makeEntity({ archetype: 'warden', isBoss: true }),
            'elite',
            200,
          ),
        },
      ];

      expect(samples.find((s) => s.label === 'priority:spitter(scorch-hexer)')?.profile.rimHex).toBe(
        HORDE_SCORCH_HEXER_PRIORITY_RIM_HEX,
      );

      for (const sample of samples) {
        for (const [channelName, fgHex] of [
          ['rimHex', sample.profile.rimHex],
          ['accentHex', sample.profile.accentHex],
        ] as const) {
          const fgRgb = unpackRgb(fgHex);
          const fgLum = rgbRelativeLuminance(fgRgb);
          for (const bg of bgMatrix) {
            const crFloat = contrastRatio(fgLum, rgbRelativeLuminance(bg.bgF));
            const cr8Bit = contrastRatio(fgLum, rgbRelativeLuminance(bg.bg8));
            expect(
              crFloat,
              `${sample.label} ${channelName}=0x${fgHex.toString(16)} float CR=${crFloat.toFixed(3)} over ${bg.label}`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_NON_TEXT_CR);
            expect(
              cr8Bit,
              `${sample.label} ${channelName}=0x${fgHex.toString(16)} 8-bit CR=${cr8Bit.toFixed(3)} over ${bg.label}`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_NON_TEXT_CR);
          }
        }
      }
    });
  });

  describe('4. Zero-GC scratch reuse across 60 dense 200-entity frames', () => {
    it('preserves out scratch identity and triggers 0 Array.prototype.{filter,map,slice,sort} & String.prototype.trim calls across 60 x 200 calls', () => {
      // Build realistic 200-entity dense horde matching live endgame combat mix
      const entities: Array<{
        readonly entity: HordeSilhouetteEntityInput;
        readonly lodTier: EntityLodTier;
      }> = [];
      const eliteArchetypes: readonly HordeArchetype[] = [
        'armored',
        'splitter',
        'spitter',
        'warden',
      ];

      // 1 Boss + 24 elites / affixed / shielded / enraged / volatile specials
      entities.push({
        entity: makeEntity({
          archetype: 'warden',
          kind: 'tidebringer-ironspine',
          isBoss: true,
          y: 260,
          radius: 42,
          hp: 900,
          maxHp: 1200,
          armor: 10,
          shield: 120,
          maxShield: 120,
        }),
        lodTier: 'elite',
      });
      for (let i = 0; i < 24; i += 1) {
        const isAffixedGrunt = i % 4 === 0;
        const entity = isAffixedGrunt
          ? makeEntity({
              archetype: i % 8 === 0 ? 'crawler' : 'sprinter',
              y: 140 + i * 22,
              radius: 16,
              eliteAffix: 'scorch-wake',
              shield: i % 3 === 0 ? 25 : 0,
              maxShield: i % 3 === 0 ? 25 : 0,
              enraged: i % 5 === 0,
            })
          : makeEntity({
              archetype: eliteArchetypes[i % eliteArchetypes.length]!,
              kind: i % 4 === 2 ? 'scorch-hexer' : undefined,
              y: 120 + i * 24,
              radius: 19,
              armor: i % 4 === 0 ? 18 : 4,
            });
        const lodTier = classifyHordeEntityLod(
          {
            archetype: entity.archetype as HordeArchetype,
            y: entity.y ?? 200,
            radius: entity.radius ?? 16,
            hp: entity.hp ?? 60,
            maxHp: entity.maxHp ?? 60,
            armor: entity.armor ?? 0,
            shield: entity.shield ?? 0,
            maxShield: entity.maxShield ?? 0,
            isBoss: entity.isBoss ?? false,
            kind: entity.kind,
            enraged: entity.enraged,
            selfDestructOnAttack: entity.selfDestructOnAttack,
          },
          200,
          DEFAULT_DEFENSE_LINE_Y,
        );
        entities.push({ entity, lodTier });
      }
      // 40 near-breach routine grunts (standard) + 135 far-field routine grunts (swarm_lod)
      for (let i = 0; i < 175; i += 1) {
        const isNear = i < 40;
        const archetype: HordeArchetype = i % 2 === 0 ? 'crawler' : 'sprinter';
        const y = isNear ? 610 + (i % 20) * 8 : 95 + (i % 48) * 10;
        const entity = makeEntity({ archetype, y, radius: archetype === 'sprinter' ? 14 : 16 });
        const lodTier = classifyHordeEntityLod(
          {
            archetype,
            y,
            radius: entity.radius!,
            hp: 60,
            maxHp: 60,
            armor: 0,
            shield: 0,
            maxShield: 0,
            isBoss: false,
          },
          200,
          DEFAULT_DEFENSE_LINE_Y,
        );
        entities.push({ entity, lodTier });
      }
      expect(entities.length).toBe(200);

      // Verify parity between scratch reuse and fresh allocation on a representative slice before spying
      const scratch = createHordeSilhouetteProfileScratch();
      for (let i = 0; i < 10; i += 1) {
        const item = entities[i]!;
        const fresh = resolveHordeSilhouetteProfile(item.entity, item.lodTier, 200);
        const reused = resolveHordeSilhouetteProfile(item.entity, item.lodTier, 200, scratch);
        expect(reused).toBe(scratch);
        expect(reused).toEqual(fresh);
      }

      const filterSpy = vi.spyOn(Array.prototype, 'filter');
      const mapSpy = vi.spyOn(Array.prototype, 'map');
      const sliceSpy = vi.spyOn(Array.prototype, 'slice');
      const sortSpy = vi.spyOn(Array.prototype, 'sort');
      const trimSpy = vi.spyOn(String.prototype, 'trim');

      let bossSeen = 0;
      let prioritySeen = 0;
      let standardSeen = 0;
      let recededSeen = 0;

      for (let frame = 0; frame < 60; frame += 1) {
        for (let i = 0; i < entities.length; i += 1) {
          const item = entities[i]!;
          const result = resolveHordeSilhouetteProfile(item.entity, item.lodTier, 200, scratch);
          if (result !== scratch) {
            throw new Error('Expected in-place scratch return identity');
          }
          if (result.priorityTier === 'boss') bossSeen += 1;
          else if (result.priorityTier === 'priority_threat') prioritySeen += 1;
          else if (result.priorityTier === 'standard') standardSeen += 1;
          else recededSeen += 1;
        }
      }

      expect(filterSpy).not.toHaveBeenCalled();
      expect(mapSpy).not.toHaveBeenCalled();
      expect(sliceSpy).not.toHaveBeenCalled();
      expect(sortSpy).not.toHaveBeenCalled();
      expect(trimSpy).not.toHaveBeenCalled();

      expect(bossSeen).toBe(60);
      expect(prioritySeen).toBe(24 * 60);
      expect(standardSeen).toBe(40 * 60);
      expect(recededSeen).toBe(135 * 60);
    });
  });

  describe('5. Fail-closed boundary hardening (NaN, ±Infinity, unknown archetypes, eliteAffix edge cases)', () => {
    it('handles non-finite y/radius/hp/armor/shield/activeCount and negative values with 0 throws and finite outputs', () => {
      const scratch = createHordeSilhouetteProfileScratch();
      const nonFiniteCases: ReadonlyArray<{
        readonly label: string;
        readonly entity: HordeSilhouetteEntityInput;
        readonly lodTier: EntityLodTier;
        readonly activeCount: number;
        readonly expectedTier: HordeContrastPriorityTier;
        readonly expectedOuterRadius: number;
      }> = [
        {
          label: 'all NaN numeric fields',
          entity: {
            archetype: 'crawler',
            y: Number.NaN,
            radius: Number.NaN,
            hp: Number.NaN,
            maxHp: Number.NaN,
            armor: Number.NaN,
            shield: Number.NaN,
            maxShield: Number.NaN,
            turretHeatOnHit: Number.NaN,
            bulwarkAura: { radius: Number.NaN, damageReduction: Number.NaN },
            isBoss: false,
          },
          lodTier: 'swarm_lod',
          activeCount: Number.NaN,
          expectedTier: 'standard',
          expectedOuterRadius: 0,
        },
        {
          label: 'negative values across all fields',
          entity: {
            archetype: 'sprinter',
            y: -500,
            radius: -14,
            hp: -10,
            maxHp: -20,
            armor: -5,
            shield: -30,
            maxShield: -30,
            turretHeatOnHit: -8,
            bulwarkAura: { radius: -50, damageReduction: 0.3 },
            isBoss: false,
          },
          lodTier: 'swarm_lod',
          activeCount: -100,
          expectedTier: 'standard',
          expectedOuterRadius: 0,
        },
        {
          label: '-Infinity across all numeric fields',
          entity: {
            archetype: 'crawler',
            y: Number.NEGATIVE_INFINITY,
            radius: Number.NEGATIVE_INFINITY,
            hp: Number.NEGATIVE_INFINITY,
            maxHp: Number.NEGATIVE_INFINITY,
            armor: Number.NEGATIVE_INFINITY,
            shield: Number.NEGATIVE_INFINITY,
            maxShield: Number.NEGATIVE_INFINITY,
            isBoss: false,
          },
          lodTier: 'swarm_lod',
          activeCount: Number.NEGATIVE_INFINITY,
          expectedTier: 'standard',
          expectedOuterRadius: 0,
        },
        {
          label: '+Infinity activeCount recedes routine crawler; +Infinity radius fails closed to 0 outerRadius',
          entity: {
            archetype: 'crawler',
            y: Number.POSITIVE_INFINITY,
            radius: Number.POSITIVE_INFINITY,
            hp: Number.POSITIVE_INFINITY,
            maxHp: Number.POSITIVE_INFINITY,
            armor: 0,
            shield: 0,
            maxShield: 0,
            isBoss: false,
          },
          lodTier: 'swarm_lod',
          activeCount: Number.POSITIVE_INFINITY,
          expectedTier: 'grunt_receded',
          expectedOuterRadius: 0,
        },
        {
          label: '+Infinity armor elevates to priority_threat',
          entity: makeEntity({ archetype: 'crawler', armor: Number.POSITIVE_INFINITY, radius: 16 }),
          lodTier: 'swarm_lod',
          activeCount: 200,
          expectedTier: 'priority_threat',
          expectedOuterRadius: 16 + HORDE_PRIORITY_THREAT_RIM_EXPAND_PX,
        },
        {
          label: '+Infinity shield elevates to priority_threat',
          entity: makeEntity({ archetype: 'sprinter', shield: Number.POSITIVE_INFINITY, radius: 14 }),
          lodTier: 'swarm_lod',
          activeCount: 200,
          expectedTier: 'priority_threat',
          expectedOuterRadius: 14 + HORDE_PRIORITY_THREAT_RIM_EXPAND_PX,
        },
        {
          label: 'huge finite radius 1e308 clamps safely without Infinity overflow',
          entity: makeEntity({ archetype: 'crawler', radius: 1e308 }),
          lodTier: 'swarm_lod',
          activeCount: 200,
          expectedTier: 'grunt_receded',
          expectedOuterRadius: 512 + SWARM_LOD_ROUTINE_RIM_EXPAND_PX,
        },
      ];

      for (const tc of nonFiniteCases) {
        const res = resolveHordeSilhouetteProfile(tc.entity, tc.lodTier, tc.activeCount, scratch);
        expect(res, tc.label).toBe(scratch);
        expectAllProfileFieldsFinite(res);
        expect(res.priorityTier, tc.label).toBe(tc.expectedTier);
        expect(res.outerRadius, tc.label).toBeCloseTo(tc.expectedOuterRadius, 8);
      }
    });

    it('falls back cleanly to crawler on unknown/prototype-pollution archetypes, invalid lodTier, or null entity', () => {
      const bogusArchetypes: readonly unknown[] = [
        'unknown-archetype',
        '',
        '__proto__',
        'constructor',
        'toString',
        'valueOf',
        null,
        undefined,
        42,
      ];

      for (const rawArchetype of bogusArchetypes) {
        const res = resolveHordeSilhouetteProfile(
          makeEntity({ archetype: rawArchetype as HordeArchetype }),
          'swarm_lod',
          120,
        );
        expectAllProfileFieldsFinite(res);
        expect(res.archetype).toBe('crawler');
        expect(res.widthScale).toBe(HORDE_ARCHETYPE_SILHOUETTES.crawler.widthScale);
        expect(res.heightScale).toBe(HORDE_ARCHETYPE_SILHOUETTES.crawler.heightScale);
        expect(res.coreMarkKind).toBe('slab_vent');
        expect(res.priorityTier).toBe('grunt_receded');
      }

      // Invalid lodTier fails closed to 'standard' for routine grunts
      const badLod = resolveHordeSilhouetteProfile(
        makeEntity({ archetype: 'sprinter' }),
        'bogus_tier' as EntityLodTier,
        200,
      );
      expectAllProfileFieldsFinite(badLod);
      expect(badLod.priorityTier).toBe('standard');

      // Null / undefined entity input fails closed with 0 throws
      const nullEntity = resolveHordeSilhouetteProfile(
        null as unknown as HordeSilhouetteEntityInput,
        'swarm_lod',
        200,
      );
      expectAllProfileFieldsFinite(nullEntity);
      expect(nullEntity.archetype).toBe('crawler');
      expect(nullEntity.priorityTier).toBe('standard');
      expect(nullEntity.outerRadius).toBe(0);
    });

    it('strictly distinguishes empty/null/undefined/whitespace eliteAffix from active affixes like scorch-wake', () => {
      const inactiveAffixes: readonly (string | null | undefined)[] = [
        undefined,
        null,
        '',
        '   ',
        '\t\n ',
        '\u00a0',
      ];
      for (const affix of inactiveAffixes) {
        const profile = resolveHordeSilhouetteProfile(
          makeEntity({ archetype: 'crawler', eliteAffix: affix }),
          'swarm_lod',
          200,
        );
        expect(profile.priorityTier, `affix=${JSON.stringify(affix)}`).toBe('grunt_receded');
        expect(profile.rimExpandPx).toBe(SWARM_LOD_ROUTINE_RIM_EXPAND_PX);
        expect(profile.isPriorityElevated).toBe(false);
      }

      const activeAffixed = resolveHordeSilhouetteProfile(
        makeEntity({ archetype: 'crawler', eliteAffix: 'scorch-wake' }),
        'swarm_lod',
        200,
      );
      expect(activeAffixed.priorityTier).toBe('priority_threat');
      expect(activeAffixed.rimExpandPx).toBe(HORDE_PRIORITY_THREAT_RIM_EXPAND_PX);
      expect(activeAffixed.isPriorityElevated).toBe(true);
      expect(activeAffixed.rimLuminance).toBeGreaterThan(
        resolveHordeSilhouetteProfile(
          makeEntity({ archetype: 'crawler', eliteAffix: '' }),
          'swarm_lod',
          200,
        ).rimLuminance,
      );
    });

    it('[R9 P3-1] rejects non-finite or non-positive enrage numeric fields so routine crawlers stay grunt_receded', () => {
      const invalidEnrageCases: ReadonlyArray<{
        readonly label: string;
        readonly enrage: unknown;
      }> = [
        {
          label: 'NaN threshold & multiplier',
          enrage: { hpThresholdRatio: Number.NaN, speedMultiplier: Number.NaN },
        },
        {
          label: 'zero hpThresholdRatio',
          enrage: { hpThresholdRatio: 0, speedMultiplier: 1.5 },
        },
        {
          label: 'negative speedMultiplier',
          enrage: { hpThresholdRatio: 0.4, speedMultiplier: -1 },
        },
        {
          label: 'zero speedMultiplier',
          enrage: { hpThresholdRatio: 0.4, speedMultiplier: 0 },
        },
        {
          label: 'negative hpThresholdRatio',
          enrage: { hpThresholdRatio: -0.25, speedMultiplier: 1.8 },
        },
        {
          label: 'Infinity hpThresholdRatio',
          enrage: { hpThresholdRatio: Number.POSITIVE_INFINITY, speedMultiplier: 1.5 },
        },
        {
          label: 'Infinity speedMultiplier',
          enrage: { hpThresholdRatio: 0.5, speedMultiplier: Number.POSITIVE_INFINITY },
        },
        {
          label: 'null enrage',
          enrage: null,
        },
      ];

      for (const tc of invalidEnrageCases) {
        const profile = resolveHordeSilhouetteProfile(
          makeEntity({
            archetype: 'crawler',
            enrage: tc.enrage as HordeSilhouetteEntityInput['enrage'],
          }),
          'swarm_lod',
          200,
        );
        expectAllProfileFieldsFinite(profile);
        expect(profile.priorityTier, tc.label).toBe('grunt_receded');
        expect(profile.contrastRank, tc.label).toBe(0);
        expect(profile.isPriorityElevated, tc.label).toBe(false);
        expect(profile.rimExpandPx, tc.label).toBe(SWARM_LOD_ROUTINE_RIM_EXPAND_PX);
      }
    });

    it('[R9 P3-2a] applies scorch-hexer priority palette to heat-attack spitters even without kind="scorch-hexer"', () => {
      const heatSpitter = resolveHordeSilhouetteProfile(
        makeEntity({ archetype: 'spitter', turretHeatOnHit: 8 }),
        'swarm_lod',
        200,
      );
      expectAllProfileFieldsFinite(heatSpitter);
      expect(heatSpitter.priorityTier).toBe('priority_threat');
      expect(heatSpitter.rimHex).toBe(HORDE_SCORCH_HEXER_PRIORITY_RIM_HEX);
      expect(heatSpitter.accentHex).toBe(HORDE_SCORCH_HEXER_PRIORITY_ACCENT_HEX);
      expect(heatSpitter.rimLuminance).toBeCloseTo(
        hexRelativeLuminance(HORDE_SCORCH_HEXER_PRIORITY_RIM_HEX),
        10,
      );

      // Zero/negative/NaN turretHeatOnHit on non-scorch-hexer spitter retains acid palette
      for (const badHeat of [0, -8, Number.NaN, Number.POSITIVE_INFINITY]) {
        const acidSpitter = resolveHordeSilhouetteProfile(
          makeEntity({ archetype: 'spitter', turretHeatOnHit: badHeat }),
          'elite',
          200,
        );
        expect(acidSpitter.rimHex, `heat=${badHeat}`).toBe(
          HORDE_ARCHETYPE_SILHOUETTES.spitter.priorityRimHex,
        );
        expect(acidSpitter.accentHex, `heat=${badHeat}`).toBe(
          HORDE_ARCHETYPE_SILHOUETTES.spitter.accentHex,
        );
      }
    });

    it('[R9 P3-3] cleanly overwrites all 16 scratch fields when resolving null after boss or scorch-hexer, and hardens whitespace splitIntoId / non-string kind / null bulwarkAura', () => {
      const crawlerFallback = HORDE_ARCHETYPE_SILHOUETTES.crawler;
      const expectedFallbackLum = hexRelativeLuminance(crawlerFallback.standardRimHex);

      const assertAll16FieldsResetToCrawlerFallback = (
        profile: HordeSilhouetteProfile,
        label: string,
      ): void => {
        expect(Object.keys(profile).length, label).toBe(16);
        expect(profile.archetype, label).toBe('crawler');
        expect(profile.priorityTier, label).toBe('standard');
        expect(profile.contrastRank, label).toBe(1);
        expect(profile.isPriorityElevated, label).toBe(false);
        expect(profile.widthScale, label).toBe(crawlerFallback.widthScale);
        expect(profile.heightScale, label).toBe(crawlerFallback.heightScale);
        expect(profile.aspectRatio, label).toBe(crawlerFallback.aspectRatio);
        expect(profile.prowTaper, label).toBe(crawlerFallback.prowTaper);
        expect(profile.shoulderRatio, label).toBe(crawlerFallback.shoulderRatio);
        expect(profile.coreMarkKind, label).toBe(crawlerFallback.coreMarkKind);
        expect(profile.rimExpandPx, label).toBe(SWARM_LOD_DEFAULT_RIM_EXPAND_PX);
        expect(profile.outerRadius, label).toBe(0);
        expect(profile.rimHex, label).toBe(crawlerFallback.standardRimHex);
        expect(profile.rimAlpha, label).toBe(1);
        expect(profile.rimLuminance, label).toBeCloseTo(expectedFallbackLum, 10);
        expect(profile.accentHex, label).toBe(crawlerFallback.accentHex);
      };

      const out = createHordeSilhouetteProfileScratch();
      // 1) Poison scratch with Boss warden state (all fields diverge from crawler fallback)
      const boss = resolveHordeSilhouetteProfile(
        makeEntity({ archetype: 'warden', isBoss: true, radius: 42 }),
        'elite',
        200,
        out,
      );
      expect(boss).toBe(out);
      expect(out.archetype).toBe('warden');
      expect(out.priorityTier).toBe('boss');
      expect(out.rimHex).toBe(HORDE_BOSS_RIM_HEX);
      out.rimAlpha = 0.25; // ensure even rimAlpha is overwritten on fallback

      const afterBossNull = resolveHordeSilhouetteProfile(
        null as unknown as HordeSilhouetteEntityInput,
        'swarm_lod',
        200,
        out,
      );
      expect(afterBossNull).toBe(out);
      assertAll16FieldsResetToCrawlerFallback(afterBossNull, 'null after boss');

      // 2) Poison scratch with scorch-hexer spitter state (including custom priority accentHex)
      const hexer = resolveHordeSilhouetteProfile(
        makeEntity({ archetype: 'spitter', kind: 'scorch-hexer', radius: 20 }),
        'elite',
        200,
        out,
      );
      expect(hexer).toBe(out);
      expect(out.archetype).toBe('spitter');
      expect(out.rimHex).toBe(HORDE_SCORCH_HEXER_PRIORITY_RIM_HEX);
      expect(out.accentHex).toBe(HORDE_SCORCH_HEXER_PRIORITY_ACCENT_HEX);
      out.rimAlpha = 0.5;

      const afterHexerNull = resolveHordeSilhouetteProfile(
        null as unknown as HordeSilhouetteEntityInput,
        'swarm_lod',
        200,
        out,
      );
      expect(afterHexerNull).toBe(out);
      assertAll16FieldsResetToCrawlerFallback(afterHexerNull, 'null after scorch-hexer');

      // 3) Hardened non-elevating edge cases: whitespace splitIntoId, non-string kind, null bulwarkAura
      const edgeCases: ReadonlyArray<{
        readonly label: string;
        readonly entity: HordeSilhouetteEntityInput;
      }> = [
        {
          label: 'whitespace-only splitIntoId',
          entity: makeEntity({ archetype: 'crawler', splitIntoId: '  \t ' }),
        },
        {
          label: 'non-string numeric kind',
          entity: makeEntity({ archetype: 'crawler', kind: 123 as unknown as string }),
        },
        {
          label: 'null bulwarkAura',
          entity: makeEntity({
            archetype: 'crawler',
            bulwarkAura: null as unknown as HordeSilhouetteEntityInput['bulwarkAura'],
          }),
        },
      ];

      for (const tc of edgeCases) {
        const res = resolveHordeSilhouetteProfile(tc.entity, 'swarm_lod', 200, out);
        expect(res, tc.label).toBe(out);
        expectAllProfileFieldsFinite(res);
        expect(res.priorityTier, tc.label).toBe('grunt_receded');
        expect(res.contrastRank, tc.label).toBe(0);
        expect(res.isPriorityElevated, tc.label).toBe(false);
        expect(res.rimExpandPx, tc.label).toBe(SWARM_LOD_ROUTINE_RIM_EXPAND_PX);
      }
    });
  });
});
