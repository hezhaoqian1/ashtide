import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  ASHLINGS,
  FIELD_TUNINGS,
  RULE_CARD_DRAFT_TIDES,
  TIDEBRINGERS,
  TIDEBRINGER_BY_ID,
  TIDEBRINGER_BY_TIDE,
  TIDES,
  TURRETS,
  TURRET_IDS,
  UPGRADE_CARDS,
} from '../src/data/index.ts';
import { TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES } from '../src/data/tidebringers.ts';
import {
  ALL_UPGRADE_CARDS,
  BATCH3A_EXPANSION_CARDS,
  BATCH3A_VISUAL_META_BY_ID,
  BATCH3B_EXPANSION_CARDS,
  BATCH3B_VISUAL_META_BY_ID,
  CARD_VISUAL_META_BY_ID,
  EXPANSION_UPGRADE_CARDS,
  getActiveSynergyPartners,
  getCardVisualMeta,
} from '../src/data/cardsExpansion.ts';
import type { ExpansionUpgradeCardDef } from '../src/data/cardsExpansion.ts';
import {
  ASHLING_DEBUT_BY_TIDE,
  ASHLING_ELITE_AFFIXES,
  EXPANSION_ASHLINGS,
  EXPANSION_ELITE_SCHEDULE,
  EXPANSION_ELITE_VARIANTS,
  EXPANSION_TIDE_REPLACEMENTS,
} from '../src/data/ashlingsExpansion.ts';
import type { ExpansionAshlingDef } from '../src/data/ashlingsExpansion.ts';
import {
  canDraftCard,
  filterEligibleCards,
  generateDraftOffer,
  generateFieldTuningOffer,
  getTideDraftKind,
  hasBuildBurnSource,
  hasBuildStatusSource,
  STATUS_SOURCE_CARD_IDS,
} from '../src/data/draft.ts';
import { formatDraftAuditMarkdown, runDraftAudit } from '../tools/balance/draft-audit.ts';
import type {
  AshlingDef,
  CardEffect,
  DraftableCardDef,
  TidebringerDef,
  TideDef,
  TurretDef,
  UpgradeCardDef,
} from '../src/data/index.ts';
import { createRng } from '../tools/balance/rng.ts';
import { validateGameData } from '../tools/balance/validate.ts';
import type { GameDataBundle } from '../tools/balance/validate.ts';

function cloneBundle(): {
  turrets: TurretDef[];
  cards: UpgradeCardDef[];
  ashlings: AshlingDef[];
  tides: TideDef[];
  tidebringers: TidebringerDef[];
} {
  return {
    turrets: [...TURRETS],
    cards: [...UPGRADE_CARDS],
    ashlings: [...ASHLINGS],
    tides: [...TIDES],
    tidebringers: [...TIDEBRINGERS],
  };
}

function makeFillerCard(id: string, summary: string, effect: CardEffect): UpgradeCardDef {
  return {
    id,
    name: '测试强化卡',
    category: 'ballistics',
    rarity: 'common',
    tags: ['test'],
    ruleHook: {
      targetRule: 'impact_trigger',
      trigger: 'on_armor_break',
      ruleChangeSummary: summary,
      playstyleShift: '改变输出循环与目标优先级',
      tradeoffSummary: '需要承担特定代价约束',
      effects: [effect],
    },
    draftPolicy: {
      minTide: 1,
      maxStacks: 1,
      powerBudget: 5,
    },
  };
}

describe('Ashtide game data validation', () => {
  it('accepts the real src/data/index.ts bundle with 0 errors, all 6 turrets, and all 20 unique cards', () => {
    const bundle: GameDataBundle = {
      turrets: TURRETS,
      cards: UPGRADE_CARDS,
      ashlings: ASHLINGS,
      tides: TIDES,
      tunings: FIELD_TUNINGS,
      tidebringers: TIDEBRINGERS,
    };
    expect(TURRETS.length).toBe(6);
    expect(TURRETS.map((t) => t.id)).toEqual([...TURRET_IDS]);
    expect(UPGRADE_CARDS.length).toBe(20);
    const result = validateGameData(bundle);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('rejects duplicate card IDs', () => {
    const bundle = cloneBundle();
    const first = bundle.cards[0];
    expect(first).toBeDefined();
    if (first === undefined) {
      return;
    }
    bundle.cards.push({
      ...first,
      ruleHook: {
        ...first.ruleHook,
        targetRule: 'impact_trigger',
        trigger: 'on_armor_break',
      },
    });
    const result = validateGameData(bundle);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('duplicate card id'))).toBe(true);
  });

  it('rejects broken splitIntoId references', () => {
    const bundle = cloneBundle();
    const idx = bundle.ashlings.findIndex((a) => a.archetype === 'splitter');
    expect(idx).toBeGreaterThanOrEqual(0);
    const splitter = bundle.ashlings[idx];
    if (splitter === undefined) {
      return;
    }
    bundle.ashlings[idx] = {
      ...splitter,
      splitIntoId: 'non-existent-ashling',
    };
    const result = validateGameData(bundle);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('does not exist in ashlings'))).toBe(true);
  });

  it('rejects self-referential and cyclic splitIntoId references', () => {
    const selfBundle = cloneBundle();
    const splitterIdx = selfBundle.ashlings.findIndex((a) => a.archetype === 'splitter');
    const splitter = selfBundle.ashlings[splitterIdx];
    expect(splitter).toBeDefined();
    if (splitter === undefined) {
      return;
    }
    selfBundle.ashlings[splitterIdx] = {
      ...splitter,
      splitIntoId: splitter.id,
      splitCount: 2,
    };
    const selfRes = validateGameData(selfBundle);
    expect(selfRes.ok).toBe(false);
    expect(selfRes.errors.some((e) => e.includes('self-referential'))).toBe(true);

    // 2-node split cycle: splitter -> child -> splitter
    const cycleBundle = cloneBundle();
    const childId = splitter.splitIntoId;
    const childIdx = cycleBundle.ashlings.findIndex((a) => a.id === childId);
    const child = cycleBundle.ashlings[childIdx];
    expect(child).toBeDefined();
    if (child === undefined) {
      return;
    }
    cycleBundle.ashlings[childIdx] = {
      ...child,
      splitIntoId: splitter.id,
      splitCount: 2,
    };
    const cycleRes = validateGameData(cycleBundle);
    expect(cycleRes.ok).toBe(false);
    expect(cycleRes.errors.some((e) => e.includes('cyclic splitIntoId'))).toBe(true);
  });

  it('rejects broken tide ashlingId references', () => {
    const bundle = cloneBundle();
    const tide0 = bundle.tides[0];
    expect(tide0).toBeDefined();
    if (tide0 === undefined) {
      return;
    }
    bundle.tides[0] = {
      ...tide0,
      groups: [
        ...tide0.groups,
        { ashlingId: 'ghost-ashling-404', count: 2, startDelaySec: 1, intervalSec: 2 },
      ],
    };
    const result = validateGameData(bundle);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('ghost-ashling-404'))).toBe(true);
  });

  it('rejects missing-tradeoff filler cards across effect kinds and trivial stat summaries', () => {
    // 1. Free multishot split_projectile (damageMultiplier >= 1)
    const freeSplitBundle = cloneBundle();
    freeSplitBundle.cards.push(
      makeFillerCard('filler-free-split', '单发弹体三分裂且每发伤害增至 115%', {
        kind: 'split_projectile',
        countMultiplier: 3,
        spreadAddDeg: 14,
        damageMultiplier: 1.15,
        pierceDelta: 0,
        blastRadiusMultiplier: 1.0,
      }),
    );
    const splitRes = validateGameData(freeSplitBundle);
    expect(splitRes.ok).toBe(false);
    expect(splitRes.errors.some((e) => e.includes('damageMultiplier'))).toBe(true);

    // 2. Free kill_heat_vent (passiveCoolMultiplier === 1)
    const freeVentBundle = cloneBundle();
    freeVentBundle.cards.push(
      makeFillerCard('filler-free-vent', '击杀散热 15 点且不降低被动冷却', {
        kind: 'kill_heat_vent',
        heatRefund: 15,
        overheatLockCutSec: 0.4,
        passiveCoolMultiplier: 1.0,
      }),
    );
    expect(validateGameData(freeVentBundle).ok).toBe(false);

    // 3. Free missing_hp_overdrive (no heat cost and full repair)
    const freeOverdriveBundle = cloneBundle();
    freeOverdriveBundle.cards.push(
      makeFillerCard('filler-free-overdrive', '残血提速但没有任何热量或修复代价', {
        kind: 'missing_hp_overdrive',
        fireRatePer10PctMissing: 0.12,
        heatPerShotPer10PctMissing: 0,
        tideRepairMultiplier: 1.0,
      }),
    );
    expect(validateGameData(freeOverdriveBundle).ok).toBe(false);

    // 4. Trivial filler ruleChangeSummary
    const trivialSummaryBundle = cloneBundle();
    trivialSummaryBundle.cards.push(
      makeFillerCard('filler-trivial-text', '伤害 +15%', {
        kind: 'ricochet_on_hit',
        bounces: 1,
        searchRadius: 120,
        bouncedDamageMultiplier: 1.2,
        directDamageMultiplier: 0.8,
      }),
    );
    const trivialRes = validateGameData(trivialSummaryBundle);
    expect(trivialRes.ok).toBe(false);
    expect(trivialRes.errors.some((e) => e.includes('trivial stat-filler'))).toBe(true);
  });

  it('rejects duplicate (targetRule, trigger, effectKinds) rule fingerprints', () => {
    const bundle = cloneBundle();
    const base = bundle.cards[0];
    expect(base).toBeDefined();
    if (base === undefined) {
      return;
    }
    bundle.cards.push({
      ...base,
      id: 'cloned-mechanism-card',
      name: '换皮三裂棱镜',
    });
    const result = validateGameData(bundle);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('duplicate rule fingerprint'))).toBe(true);
  });

  it('rejects forbidden clone and terminology terms (僵尸, 丧尸, 波次, zombie, plant, zerg, wave, boss) without false-positiving shockwave', () => {
    const terms = [
      '僵尸潮',
      '丧尸潮',
      '普通波次',
      'zombie rush',
      'plant turret',
      'zerg swarm',
      'wave_wager',
      'boss fight',
    ] as const;
    for (const term of terms) {
      const bundle = cloneBundle();
      const firstTide = bundle.tides[0];
      if (firstTide === undefined) {
        continue;
      }
      bundle.tides[0] = {
        ...firstTide,
        label: `第1潮·${term}`,
      };
      const result = validateGameData(bundle);
      expect(result.ok).toBe(false);
      expect(result.errors.some((e) => e.includes('forbidden clone term'))).toBe(true);
    }

    // Compound English words like shockwave must NOT trigger the standalone wave guard
    const safeBundle = cloneBundle();
    const firstCard = safeBundle.cards[0];
    if (firstCard !== undefined) {
      safeBundle.cards[0] = {
        ...firstCard,
        tags: [...firstCard.tags, 'shockwave_test'],
      };
    }
    expect(validateGameData(safeBundle).ok).toBe(true);
  });

  it('rejects out-of-range hitstopMs (must be in [30, 60])', () => {
    for (const badHitstop of [15, 75]) {
      const bundle = cloneBundle();
      const turret0 = bundle.turrets[0];
      expect(turret0).toBeDefined();
      if (turret0 === undefined) {
        continue;
      }
      bundle.turrets[0] = {
        ...turret0,
        feel: {
          ...turret0.feel,
          hitstopMs: badHitstop,
        },
      };
      const result = validateGameData(bundle);
      expect(result.ok).toBe(false);
      expect(result.errors.some((e) => e.includes('hitstopMs'))).toBe(true);
    }
  });

  it('enforces tide sequence 1..20, elite tides 5/10/15/20, and archetype coverage', () => {
    // Missing tide 20
    const shortTides = cloneBundle();
    shortTides.tides.pop();
    expect(validateGameData(shortTides).ok).toBe(false);

    // Tide 10 not marked elite
    const missingElite = cloneBundle();
    const t10 = missingElite.tides[9];
    if (t10 !== undefined) {
      missingElite.tides[9] = { ...t10, isEliteTide: false };
    }
    const eliteRes = validateGameData(missingElite);
    expect(eliteRes.ok).toBe(false);
    expect(eliteRes.errors.some((e) => e.includes('isEliteTide === true'))).toBe(true);

    // Missing archetype coverage (remove spitter archetype from ashlings and tides)
    const missingArchetype = cloneBundle();
    missingArchetype.ashlings = missingArchetype.ashlings.filter((a) => a.archetype !== 'spitter');
    missingArchetype.tides = missingArchetype.tides.map((t) => ({
      ...t,
      groups: t.groups.filter((g) => g.ashlingId !== 'ember-spitter'),
    }));
    const archRes = validateGameData(missingArchetype);
    expect(archRes.ok).toBe(false);
    expect(archRes.errors.some((e) => e.includes('missing coverage for archetype "spitter"'))).toBe(
      true,
    );

    // Delayed mortar with fuseSec = 0
    const badMortar = cloneBundle();
    const mortarIdx = badMortar.turrets.findIndex((t) => t.delivery === 'delayed_mortar');
    const mortar = badMortar.turrets[mortarIdx];
    if (mortar !== undefined) {
      badMortar.turrets[mortarIdx] = {
        ...mortar,
        stats: { ...mortar.stats, fuseSec: 0 },
      };
    }
    expect(validateGameData(badMortar).ok).toBe(false);
  });

  it('enforces delivery invariants for breach_scatter, escalating_lance, and returning_blade', () => {
    // 1. breach_scatter invariants: projectileCount >= 3, optimalRangeMax < range, farRangeDamageMult < 1
    const scatterIdx = TURRETS.findIndex((t) => t.delivery === 'breach_scatter');
    expect(scatterIdx).toBeGreaterThanOrEqual(0);
    const scatterBase = TURRETS[scatterIdx];
    if (scatterBase === undefined) {
      return;
    }

    const lowPellets = cloneBundle();
    lowPellets.turrets[scatterIdx] = {
      ...scatterBase,
      stats: { ...scatterBase.stats, projectileCount: 2 },
    };
    const lowPelletsRes = validateGameData(lowPellets);
    expect(lowPelletsRes.ok).toBe(false);
    expect(lowPelletsRes.errors.some((e) => e.includes('projectileCount >= 3'))).toBe(true);

    const noOptZone = cloneBundle();
    noOptZone.turrets[scatterIdx] = {
      ...scatterBase,
      stats: { ...scatterBase.stats, optimalRangeMax: scatterBase.stats.range },
    };
    const noOptZoneRes = validateGameData(noOptZone);
    expect(noOptZoneRes.ok).toBe(false);
    expect(noOptZoneRes.errors.some((e) => e.includes('optimalRangeMax < stats.range'))).toBe(true);

    const noFalloff = cloneBundle();
    noFalloff.turrets[scatterIdx] = {
      ...scatterBase,
      stats: { ...scatterBase.stats, farRangeDamageMult: 1 },
    };
    const noFalloffRes = validateGameData(noFalloff);
    expect(noFalloffRes.ok).toBe(false);
    expect(noFalloffRes.errors.some((e) => e.includes('farRangeDamageMult < 1'))).toBe(true);

    // 2. escalating_lance invariants: pierce >= 3, pierceDamageRamp > 0
    const lanceIdx = TURRETS.findIndex((t) => t.delivery === 'escalating_lance');
    expect(lanceIdx).toBeGreaterThanOrEqual(0);
    const lanceBase = TURRETS[lanceIdx];
    if (lanceBase === undefined) {
      return;
    }

    const lowPierceLance = cloneBundle();
    lowPierceLance.turrets[lanceIdx] = {
      ...lanceBase,
      stats: { ...lanceBase.stats, pierce: 2 },
    };
    const lowPierceRes = validateGameData(lowPierceLance);
    expect(lowPierceRes.ok).toBe(false);
    expect(lowPierceRes.errors.some((e) => e.includes('pierce >= 3'))).toBe(true);

    const zeroRampLance = cloneBundle();
    zeroRampLance.turrets[lanceIdx] = {
      ...lanceBase,
      stats: { ...lanceBase.stats, pierceDamageRamp: 0 },
    };
    const zeroRampRes = validateGameData(zeroRampLance);
    expect(zeroRampRes.ok).toBe(false);
    expect(zeroRampRes.errors.some((e) => e.includes('pierceDamageRamp > 0'))).toBe(true);

    // 3. returning_blade invariants: fuseSec > 0, returnDamageMult > 0, pierce >= 2
    const bladeIdx = TURRETS.findIndex((t) => t.delivery === 'returning_blade');
    expect(bladeIdx).toBeGreaterThanOrEqual(0);
    const bladeBase = TURRETS[bladeIdx];
    if (bladeBase === undefined) {
      return;
    }

    const zeroFuseBlade = cloneBundle();
    zeroFuseBlade.turrets[bladeIdx] = {
      ...bladeBase,
      stats: { ...bladeBase.stats, fuseSec: 0 },
    };
    expect(
      validateGameData(zeroFuseBlade).errors.some((e) => e.includes('returning_blade requires stats.fuseSec > 0')),
    ).toBe(true);

    const zeroReturnBlade = cloneBundle();
    zeroReturnBlade.turrets[bladeIdx] = {
      ...bladeBase,
      stats: { ...bladeBase.stats, returnDamageMult: 0 },
    };
    expect(
      validateGameData(zeroReturnBlade).errors.some((e) => e.includes('returnDamageMult > 0')),
    ).toBe(true);

    const lowPierceBlade = cloneBundle();
    lowPierceBlade.turrets[bladeIdx] = {
      ...bladeBase,
      stats: { ...bladeBase.stats, pierce: 1 },
    };
    expect(
      validateGameData(lowPierceBlade).errors.some((e) => e.includes('pierce >= 2')),
    ).toBe(true);

    const zeroRadiusBlade = cloneBundle();
    zeroRadiusBlade.turrets[bladeIdx] = {
      ...bladeBase,
      stats: { ...bladeBase.stats, blastRadius: 0 },
    };
    expect(
      validateGameData(zeroRadiusBlade).errors.some((e) =>
        e.includes('returning_blade requires stats.blastRadius > 0'),
      ),
    ).toBe(true);
  });

  it('rejects any turret whose range is shorter than the farthest ranged Ashling attackRange (anti-soft-lock)', () => {
    const spitter = ASHLINGS.find((a) => a.archetype === 'spitter');
    expect(spitter).toBeDefined();
    if (spitter === undefined) {
      return;
    }

    const mawIdx = TURRETS.findIndex((t) => t.id === 'mawbore');
    expect(mawIdx).toBeGreaterThanOrEqual(0);
    const mawBase = TURRETS[mawIdx];
    if (mawBase === undefined) {
      return;
    }

    const shortRangeBundle = cloneBundle();
    shortRangeBundle.turrets[mawIdx] = {
      ...mawBase,
      stats: {
        ...mawBase.stats,
        range: spitter.attackRange - 40,
      },
    };
    const shortRes = validateGameData(shortRangeBundle);
    expect(shortRes.ok).toBe(false);
    expect(shortRes.errors.some((e) => e.includes('soft-lock'))).toBe(true);

    // Boundary: 1D range === spitter.attackRange (660) STILL soft-locks in 2D when spitter spawns off-center (|y| <= 95 -> hypot(660, 95) = 666.8)
    const exact1dBundle = cloneBundle();
    exact1dBundle.turrets[mawIdx] = {
      ...mawBase,
      stats: {
        ...mawBase.stats,
        range: spitter.attackRange,
      },
    };
    const exact1dRes = validateGameData(exact1dBundle);
    expect(exact1dRes.ok).toBe(false);
    expect(exact1dRes.errors.some((e) => e.includes('soft-lock'))).toBe(true);

    // Exact 2D worst-case hypotenuse boundary: ceil(hypot(attackRange, 95)) = 667 is reachable across the entire road width
    const exact2dRange = Math.ceil(Math.hypot(spitter.attackRange, 95));
    const exact2dBundle = cloneBundle();
    exact2dBundle.turrets[mawIdx] = {
      ...mawBase,
      stats: {
        ...mawBase.stats,
        range: exact2dRange,
      },
    };
    expect(validateGameData(exact2dBundle).ok).toBe(true);
  });

  it('rejects out-of-bounds values for new TurretStats fields (falloff, pierce ramp, return mult)', () => {
    const baseTurret = TURRETS[0];
    expect(baseTurret).toBeDefined();
    if (baseTurret === undefined) {
      return;
    }

    const badCases: readonly { readonly patch: Partial<TurretDef['stats']>; readonly match: string }[] = [
      { patch: { optimalRangeMax: 0 }, match: 'optimalRangeMax' },
      { patch: { optimalRangeMax: baseTurret.stats.range + 10 }, match: 'optimalRangeMax' },
      { patch: { farRangeDamageMult: 0 }, match: 'farRangeDamageMult' },
      { patch: { farRangeDamageMult: 1.2 }, match: 'farRangeDamageMult' },
      { patch: { pierceDamageRamp: -0.1 }, match: 'pierceDamageRamp' },
      { patch: { pierceArmorShredRamp: -0.05 }, match: 'pierceArmorShredRamp' },
      { patch: { pierceArmorShredRamp: 1.1 }, match: 'pierceArmorShredRamp' },
      { patch: { returnDamageMult: -0.5 }, match: 'returnDamageMult' },
    ];

    for (const c of badCases) {
      const bundle = cloneBundle();
      bundle.turrets[0] = {
        ...baseTurret,
        stats: {
          ...baseTurret.stats,
          ...c.patch,
        },
      };
      const res = validateGameData(bundle);
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.includes(c.match))).toBe(true);
    }
  });

  it('enforces no-second-copy-in-same-family guard across all card effect kinds', () => {
    // 1. Second card reusing kill_heat_vent (different id, targetRule, trigger so only family guard catches it)
    const dupVentBundle = cloneBundle();
    dupVentBundle.cards.push({
      ...makeFillerCard('chassis-kill-vent-copy', '击杀后排热并延长被动散热惩罚', {
        kind: 'kill_heat_vent',
        heatRefund: 9,
        overheatLockCutSec: 0.3,
        passiveCoolMultiplier: 0.6,
      }),
      ruleHook: {
        targetRule: 'damage_scaling_condition',
        trigger: 'on_tide_clear',
        ruleChangeSummary: '击杀后排热并降低被动冷却效率',
        playstyleShift: '迫使玩家高频收割残血目标维持热量循环',
        tradeoffSummary: '被动冷却速度大幅降低',
        effects: [
          {
            kind: 'kill_heat_vent',
            heatRefund: 9,
            overheatLockCutSec: 0.3,
            passiveCoolMultiplier: 0.6,
          },
        ],
      },
    });
    const ventRes = validateGameData(dupVentBundle);
    expect(ventRes.ok).toBe(false);
    expect(ventRes.errors.some((e) => e.includes('duplicate mechanic family'))).toBe(true);

    // 2. Second card reusing cold_bore_burst
    const dupColdBundle = cloneBundle();
    dupColdBundle.cards.push({
      ...makeFillerCard('chassis-cold-bore-copy', '低温开火高穿高伤，高温大幅掉伤', {
        kind: 'cold_bore_burst',
        coldThreshold: 30,
        coldDamageMultiplier: 1.5,
        coldArmorShredBonus: 0.2,
        hotThreshold: 60,
        hotDamageMultiplier: 0.75,
        passiveCoolMultiplier: 0.85,
      }),
      ruleHook: {
        targetRule: 'fire_cadence',
        trigger: 'passive_threshold',
        ruleChangeSummary: '低温开火高穿高伤，高温大幅掉伤',
        playstyleShift: '迫使玩家在低热段点射并在升温前停火冷却',
        tradeoffSummary: '高热段伤害严重折损',
        effects: [
          {
            kind: 'cold_bore_burst',
            coldThreshold: 30,
            coldDamageMultiplier: 1.5,
            coldArmorShredBonus: 0.2,
            hotThreshold: 60,
            hotDamageMultiplier: 0.75,
            passiveCoolMultiplier: 0.85,
          },
        ],
      },
    });
    const coldRes = validateGameData(dupColdBundle);
    expect(coldRes.ok).toBe(false);
    expect(coldRes.errors.some((e) => e.includes('duplicate mechanic family'))).toBe(true);
  });

  it('enforces playstyleShift quality gate (must be at least 12 non-whitespace characters)', () => {
    for (const stub of ['提升输出', '   提升输出   ', '恰好十一个字整整整整整']) {
      expect(stub.trim().length).toBeLessThan(12);
      const bundle = cloneBundle();
      const first = bundle.cards[0];
      expect(first).toBeDefined();
      if (first === undefined) {
        continue;
      }
      bundle.cards[0] = {
        ...first,
        ruleHook: {
          ...first.ruleHook,
          playstyleShift: stub,
        },
      };
      const res = validateGameData(bundle);
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.includes('playstyleShift') && e.includes('12'))).toBe(true);
    }

    // Exact boundary: 12 non-whitespace characters passes
    const exact12 = '恰好十二个字的玩法变化说明'.slice(0, 12);
    expect(exact12.length).toBe(12);
    const okBundle = cloneBundle();
    const first = okBundle.cards[0];
    if (first !== undefined) {
      okBundle.cards[0] = {
        ...first,
        ruleHook: {
          ...first.ruleHook,
          playstyleShift: exact12,
        },
      };
      expect(validateGameData(okBundle).ok).toBe(true);
    }
  });

  it('rejects missing downsides and invalid bounds across all 14 new CardEffect kinds', () => {
    const cases: readonly { readonly label: string; readonly effect: CardEffect; readonly match: string }[] = [
      {
        label: 'cold_bore_burst no hot penalty',
        effect: {
          kind: 'cold_bore_burst',
          coldThreshold: 25,
          coldDamageMultiplier: 1.7,
          coldArmorShredBonus: 0.3,
          hotThreshold: 55,
          hotDamageMultiplier: 1.0,
          passiveCoolMultiplier: 0.85,
        },
        match: 'hotDamageMultiplier',
      },
      {
        label: 'cold_bore_burst no passive cool penalty',
        effect: {
          kind: 'cold_bore_burst',
          coldThreshold: 25,
          coldDamageMultiplier: 1.7,
          coldArmorShredBonus: 0.3,
          hotThreshold: 55,
          hotDamageMultiplier: 0.7,
          passiveCoolMultiplier: 1.0,
        },
        match: 'passiveCoolMultiplier',
      },
      {
        label: 'cold_bore_burst inverted thresholds',
        effect: {
          kind: 'cold_bore_burst',
          coldThreshold: 60,
          coldDamageMultiplier: 1.7,
          coldArmorShredBonus: 0.3,
          hotThreshold: 50,
          hotDamageMultiplier: 0.75,
          passiveCoolMultiplier: 0.85,
        },
        match: 'coldThreshold',
      },
      {
        label: 'charge_release_cadence no fireRate penalty',
        effect: {
          kind: 'charge_release_cadence',
          fireRateMultiplier: 1.0,
          damageMultiplier: 2.0,
          pierceBonus: 2,
          knockbackMultiplier: 1.5,
          heatPerShotMultiplier: 1.6,
        },
        match: 'fireRateMultiplier',
      },
      {
        label: 'charge_release_cadence no heat penalty',
        effect: {
          kind: 'charge_release_cadence',
          fireRateMultiplier: 0.5,
          damageMultiplier: 2.0,
          pierceBonus: 2,
          knockbackMultiplier: 1.5,
          heatPerShotMultiplier: 1.0,
        },
        match: 'heatPerShotMultiplier',
      },
      {
        label: 'alternating_salvo_polarity no odd damage penalty',
        effect: {
          kind: 'alternating_salvo_polarity',
          oddDamageMultiplier: 1.0,
          oddArmorShredBonus: 0.4,
          oddKnockbackMultiplier: 0,
          evenDamageMultiplier: 1.4,
          evenKnockbackMultiplier: 2.1,
          evenArmorShredMultiplier: 0,
        },
        match: 'oddDamageMultiplier',
      },
      {
        label: 'alternating_salvo_polarity no even shred penalty',
        effect: {
          kind: 'alternating_salvo_polarity',
          oddDamageMultiplier: 0.8,
          oddArmorShredBonus: 0.4,
          oddKnockbackMultiplier: 0,
          evenDamageMultiplier: 1.4,
          evenKnockbackMultiplier: 2.1,
          evenArmorShredMultiplier: 1.0,
        },
        match: 'evenArmorShredMultiplier',
      },
      {
        label: 'corpse_shrapnel_burst no healthy penalty',
        effect: {
          kind: 'corpse_shrapnel_burst',
          radius: 100,
          maxHpDamageRatio: 0.35,
          armorShred: 0.4,
          healthyTargetThreshold: 0.6,
          healthyTargetDamageMultiplier: 1.0,
        },
        match: 'healthyTargetDamageMultiplier',
      },
      {
        label: 'impact_snare_anchor no knockback penalty',
        effect: {
          kind: 'impact_snare_anchor',
          slowSpeedMultiplier: 0.6,
          durationSec: 2.0,
          knockbackMultiplier: 1.0,
          directDamageMultiplier: 0.85,
        },
        match: 'knockbackMultiplier',
      },
      {
        label: 'impact_snare_anchor no direct damage penalty',
        effect: {
          kind: 'impact_snare_anchor',
          slowSpeedMultiplier: 0.6,
          durationSec: 2.0,
          knockbackMultiplier: 0,
          directDamageMultiplier: 1.0,
        },
        match: 'directDamageMultiplier',
      },
      {
        label: 'long_range_acceleration no near penalty',
        effect: {
          kind: 'long_range_acceleration',
          farThreshold: 500,
          farDamageMultiplier: 1.5,
          farCritChanceBonus: 0.2,
          nearThreshold: 300,
          nearDamageMultiplier: 1.0,
        },
        match: 'nearDamageMultiplier',
      },
      {
        label: 'regenerating_aegis_plate no maxHp penalty',
        effect: {
          kind: 'regenerating_aegis_plate',
          rechargeSec: 8,
          maxHpMultiplier: 1.0,
        },
        match: 'maxHpMultiplier',
      },
      {
        label: 'hold_fire_field_repair no tideRepair penalty',
        effect: {
          kind: 'hold_fire_field_repair',
          holdDelaySec: 0.8,
          repairPerSec: 6,
          tideRepairMultiplier: 1.0,
        },
        match: 'tideRepairMultiplier',
      },
      {
        label: 'hit_triggered_counter_salvo no stagger penalty',
        effect: {
          kind: 'hit_triggered_counter_salvo',
          counterShots: 2,
          heatRefundOnHit: 15,
          fireStaggerSec: 0,
        },
        match: 'fireStaggerSec',
      },
      {
        label: 'manual_vent_barrier no overheat self-damage',
        effect: {
          kind: 'manual_vent_barrier',
          minPeakHeat: 60,
          coolTargetHeat: 20,
          barrierGrant: 20,
          maxBarrier: 32,
          overheatSelfDamage: 0,
        },
        match: 'overheatSelfDamage',
      },
      {
        label: 'armor_break_salvage_surge no extra armored downside',
        effect: {
          kind: 'armor_break_salvage_surge',
          extraArmoredPerTide: 0,
          minExtraTide: 5,
          pulseRadius: 150,
          nearbyShieldStripRatio: 0.5,
          hullHealOnBreak: 6,
        },
        match: 'extraArmoredPerTide',
      },
      {
        label: 'corridor_chokepoint_compression no enemyHp downside',
        effect: {
          kind: 'corridor_chokepoint_compression',
          spawnWidthMultiplier: 0.55,
          enemyHpMultiplier: 1.0,
        },
        match: 'enemyHpMultiplier',
      },
      {
        label: 'long_range_acceleration inverted thresholds',
        effect: {
          kind: 'long_range_acceleration',
          farThreshold: 300,
          farDamageMultiplier: 1.5,
          farCritChanceBonus: 0.2,
          nearThreshold: 400,
          nearDamageMultiplier: 0.7,
        },
        match: 'nearThreshold',
      },
      {
        label: 'manual_vent_barrier inverted heat thresholds',
        effect: {
          kind: 'manual_vent_barrier',
          minPeakHeat: 40,
          coolTargetHeat: 40,
          barrierGrant: 20,
          maxBarrier: 32,
          overheatSelfDamage: 10,
        },
        match: 'coolTargetHeat',
      },
      {
        label: 'manual_vent_barrier maxBarrier below barrierGrant',
        effect: {
          kind: 'manual_vent_barrier',
          minPeakHeat: 60,
          coolTargetHeat: 20,
          barrierGrant: 25,
          maxBarrier: 20,
          overheatSelfDamage: 10,
        },
        match: 'maxBarrier',
      },
      {
        label: 'armor_break_salvage_surge minExtraTide out of range',
        effect: {
          kind: 'armor_break_salvage_surge',
          extraArmoredPerTide: 1,
          minExtraTide: 21,
          pulseRadius: 150,
          nearbyShieldStripRatio: 0.5,
          hullHealOnBreak: 6,
        },
        match: 'minExtraTide',
      },
      {
        label: 'splitter_frenzy_harvest no extra offspring downside',
        effect: {
          kind: 'splitter_frenzy_harvest',
          extraOffspringPerSplit: 0,
          extraSplittersPerTide: 1,
          minExtraTide: 3,
          critChancePerOffspringKill: 0.04,
          critMultPerOffspringKill: 0.1,
          maxStacksPerTide: 10,
        },
        match: 'extraOffspringPerSplit',
      },
      {
        label: 'splitter_frenzy_harvest no extra splitters downside',
        effect: {
          kind: 'splitter_frenzy_harvest',
          extraOffspringPerSplit: 1,
          extraSplittersPerTide: 0,
          minExtraTide: 3,
          critChancePerOffspringKill: 0.04,
          critMultPerOffspringKill: 0.1,
          maxStacksPerTide: 10,
        },
        match: 'extraSplittersPerTide',
      },
      {
        label: 'splitter_frenzy_harvest zero crit harvest reward',
        effect: {
          kind: 'splitter_frenzy_harvest',
          extraOffspringPerSplit: 1,
          extraSplittersPerTide: 1,
          minExtraTide: 3,
          critChancePerOffspringKill: 0,
          critMultPerOffspringKill: 0,
          maxStacksPerTide: 10,
        },
        match: 'critChancePerOffspringKill',
      },
      {
        label: 'mutual_fragility_pact no incoming damage downside',
        effect: {
          kind: 'mutual_fragility_pact',
          enemyHpMultiplier: 0.8,
          incomingDamageMultiplier: 1.0,
          enemySpeedMultiplier: 1.08,
        },
        match: 'incomingDamageMultiplier',
      },
      {
        label: 'mutual_fragility_pact no enemy speed downside',
        effect: {
          kind: 'mutual_fragility_pact',
          enemyHpMultiplier: 0.8,
          incomingDamageMultiplier: 1.6,
          enemySpeedMultiplier: 1.0,
        },
        match: 'enemySpeedMultiplier',
      },
    ];

    for (const c of cases) {
      const bundle = cloneBundle();
      const idx = bundle.cards.findIndex((card) =>
        card.ruleHook.effects.some((e) => e.kind === c.effect.kind),
      );
      expect(idx, `expected real card with kind ${c.effect.kind}`).toBeGreaterThanOrEqual(0);
      const original = bundle.cards[idx];
      if (original === undefined) {
        continue;
      }
      bundle.cards[idx] = {
        ...original,
        ruleHook: {
          ...original.ruleHook,
          effects: [c.effect],
        },
      };
      const res = validateGameData(bundle);
      expect(res.ok, c.label).toBe(false);
      expect(
        res.errors.some((e) => e.includes(c.match)),
        `${c.label}: expected error matching "${c.match}", got ${JSON.stringify(res.errors)}`,
      ).toBe(true);
    }

    // Also reject empty or forbidden-term draftPolicy.exclusiveGroup
    for (const badGroup of ['', '   ', 'zombie-group']) {
      const bundle = cloneBundle();
      const first = bundle.cards[0];
      if (first !== undefined) {
        bundle.cards[0] = {
          ...first,
          draftPolicy: {
            ...first.draftPolicy,
            exclusiveGroup: badGroup,
          },
        };
        const res = validateGameData(bundle);
        expect(res.ok, `exclusiveGroup="${badGroup}"`).toBe(false);
      }
    }
  });

  it('generates deterministic, policy-compliant, high-parity, diverse draft offers from src/data/draft.ts', () => {
    // 1. Determinism for identical seeds
    const offerA = generateDraftOffer({
      cards: UPGRADE_CARDS,
      turretId: 'ridgebreaker',
      tideNumber: 6,
      ownedStacks: new Map(),
      offerCount: 3,
      rng: createRng(20261129),
    });
    const offerB = generateDraftOffer({
      cards: UPGRADE_CARDS,
      turretId: 'ridgebreaker',
      tideNumber: 6,
      ownedStacks: new Map(),
      offerCount: 3,
      rng: createRng(20261129),
    });
    expect(offerA.choices.map((c) => c.id)).toEqual(offerB.choices.map((c) => c.id));
    expect(offerA.budgetSpread).toBe(offerB.budgetSpread);
    expect(offerA.distinctCategories).toBe(offerB.distinctCategories);
    expect(offerA.distinctRuleTargets).toBe(offerB.distinctRuleTargets);

    // 2. Respects minTide, maxStacks, excludedTurrets, and ownedExclusiveGroups
    const base0 = UPGRADE_CARDS[0];
    const base1 = UPGRADE_CARDS[1];
    const base2 = UPGRADE_CARDS[2];
    const base3 = UPGRADE_CARDS[3];
    expect(base0).toBeDefined();
    expect(base1).toBeDefined();
    expect(base2).toBeDefined();
    expect(base3).toBeDefined();
    if (
      base0 === undefined ||
      base1 === undefined ||
      base2 === undefined ||
      base3 === undefined
    ) {
      return;
    }

    const gatedCards: UpgradeCardDef[] = [
      { ...base0, id: 'gated-min-tide', draftPolicy: { ...base0.draftPolicy, minTide: 10 } },
      { ...base1, id: 'gated-excluded', draftPolicy: { ...base1.draftPolicy, excludedTurrets: ['mawbore'] } },
      { ...base2, id: 'gated-exclusive', draftPolicy: { ...base2.draftPolicy, exclusiveGroup: 'grp-alpha' } },
      ...UPGRADE_CARDS.slice(3),
    ];

    const ownedStacks = new Map<string, number>([[base3.id, base3.draftPolicy.maxStacks]]);
    const ownedGroups = new Set<string>(['grp-alpha']);

    const eligible = filterEligibleCards(gatedCards, 'mawbore', 3, ownedStacks, ownedGroups);
    const eligibleIds = new Set(eligible.map((c) => c.id));
    expect(eligibleIds.has('gated-min-tide')).toBe(false);
    expect(eligibleIds.has('gated-excluded')).toBe(false);
    expect(eligibleIds.has('gated-exclusive')).toBe(false);
    expect(eligibleIds.has(base3.id)).toBe(false);

    for (let s = 0; s < 30; s++) {
      const offer = generateDraftOffer({
        cards: gatedCards,
        turretId: 'mawbore',
        tideNumber: 3,
        ownedStacks,
        ownedExclusiveGroups: ownedGroups,
        offerCount: 3,
        rng: createRng(500 + s),
      });
      for (const c of offer.choices) {
        expect(eligibleIds.has(c.id)).toBe(true);
      }
    }

    // 3. Tight powerBudget spread <= 2 and distinctCategories >= 2 on the real 20-card pool
    const rng = createRng(987654);
    for (let i = 0; i < 60; i++) {
      const tideNumber = 1 + (i % 19);
      const turretId = TURRET_IDS[i % TURRET_IDS.length] ?? 'ridgebreaker';
      const offer = generateDraftOffer({
        cards: UPGRADE_CARDS,
        turretId,
        tideNumber,
        ownedStacks: new Map(),
        offerCount: 3,
        rng,
      });
      expect(offer.choices.length).toBe(3);
      expect(offer.budgetSpread).toBeLessThanOrEqual(2);
      expect(offer.distinctCategories).toBeGreaterThanOrEqual(2);
      expect(new Set(offer.choices.map((c) => c.id)).size).toBe(3);
    }
  });

  it('rejects dead-on-arrival minTide for archetype-dependent cards and disguised blind-fire DPS stat-sticks', () => {
    // 1. armor_break_salvage_surge offered before the earliest armored Ashling tide (Tide 5)
    const earlyArmorBundle = cloneBundle();
    const armorIdx = earlyArmorBundle.cards.findIndex((c) =>
      c.ruleHook.effects.some((e) => e.kind === 'armor_break_salvage_surge'),
    );
    expect(armorIdx).toBeGreaterThanOrEqual(0);
    const armorCard = earlyArmorBundle.cards[armorIdx];
    if (armorCard !== undefined) {
      earlyArmorBundle.cards[armorIdx] = {
        ...armorCard,
        draftPolicy: { ...armorCard.draftPolicy, minTide: 3 },
      };
      const res = validateGameData(earlyArmorBundle);
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.includes('minTide') && e.includes('armored'))).toBe(true);
    }

    // 2. splitter_frenzy_harvest offered before the earliest splitter Ashling tide (Tide 3)
    const earlySplitterBundle = cloneBundle();
    const splitterIdx = earlySplitterBundle.cards.findIndex((c) =>
      c.ruleHook.effects.some((e) => e.kind === 'splitter_frenzy_harvest'),
    );
    expect(splitterIdx).toBeGreaterThanOrEqual(0);
    const splitterCard = earlySplitterBundle.cards[splitterIdx];
    if (splitterCard !== undefined) {
      earlySplitterBundle.cards[splitterIdx] = {
        ...splitterCard,
        draftPolicy: { ...splitterCard.draftPolicy, minTide: 2 },
      };
      const res = validateGameData(earlySplitterBundle);
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.includes('minTide') && e.includes('splitter'))).toBe(true);
    }

    // 3. alternating_salvo_polarity average raw DPS > 1.0 (disguised blind-fire stat upgrade)
    const statPolarityBundle = cloneBundle();
    const polIdx = statPolarityBundle.cards.findIndex((c) =>
      c.ruleHook.effects.some((e) => e.kind === 'alternating_salvo_polarity'),
    );
    expect(polIdx).toBeGreaterThanOrEqual(0);
    const polCard = statPolarityBundle.cards[polIdx];
    if (polCard !== undefined) {
      statPolarityBundle.cards[polIdx] = {
        ...polCard,
        ruleHook: {
          ...polCard.ruleHook,
          effects: [
            {
              kind: 'alternating_salvo_polarity',
              oddDamageMultiplier: 0.78,
              oddArmorShredBonus: 0.45,
              oddKnockbackMultiplier: 0,
              evenDamageMultiplier: 1.38,
              evenKnockbackMultiplier: 2.1,
              evenArmorShredMultiplier: 0,
            },
          ],
        },
      };
      const res = validateGameData(statPolarityBundle);
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.includes('alternating_salvo_polarity') && e.includes('average'))).toBe(true);
    }

    // 4. charge_release_cadence single-target DPS > 1.0 (fireRateMultiplier * damageMultiplier > 1)
    const statChargeBundle = cloneBundle();
    const chgIdx = statChargeBundle.cards.findIndex((c) =>
      c.ruleHook.effects.some((e) => e.kind === 'charge_release_cadence'),
    );
    expect(chgIdx).toBeGreaterThanOrEqual(0);
    const chgCard = statChargeBundle.cards[chgIdx];
    if (chgCard !== undefined) {
      statChargeBundle.cards[chgIdx] = {
        ...chgCard,
        ruleHook: {
          ...chgCard.ruleHook,
          effects: [
            {
              kind: 'charge_release_cadence',
              fireRateMultiplier: 0.52,
              damageMultiplier: 1.96,
              pierceBonus: 2,
              knockbackMultiplier: 1.5,
              heatPerShotMultiplier: 2.1,
            },
          ],
        },
      };
      const res = validateGameData(statChargeBundle);
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.includes('charge_release_cadence') && e.includes('single-target'))).toBe(true);
    }
  });

  it('handles draft.ts edge cases (NaN inputs, Infinity spread, exclusiveGroup self-stacking parity)', () => {
    const c0 = UPGRADE_CARDS[0];
    const c1 = UPGRADE_CARDS[1];
    const c2 = UPGRADE_CARDS[2];
    expect(c0 && c1 && c2).toBeTruthy();
    if (!c0 || !c1 || !c2) {
      return;
    }

    // 1. exclusiveGroup self-stacking parity: owning 1 stack of a maxStacks=2 card in group 'grp'
    // allows re-drafting THAT card while blocking OTHER cards in 'grp', whether ownedExclusiveGroups is passed or omitted.
    const stackA: UpgradeCardDef = {
      ...c0,
      id: 'ex-stack-a',
      draftPolicy: { minTide: 1, maxStacks: 2, powerBudget: 5, exclusiveGroup: 'grp-shared' },
    };
    const siblingB: UpgradeCardDef = {
      ...c1,
      id: 'ex-sibling-b',
      draftPolicy: { minTide: 1, maxStacks: 2, powerBudget: 5, exclusiveGroup: 'grp-shared' },
    };
    const neutralC: UpgradeCardDef = {
      ...c2,
      id: 'ex-neutral-c',
      draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 9 },
    };
    const pool = [stackA, siblingB, neutralC];
    const stacks = new Map<string, number>([['ex-stack-a', 1]]);
    const groups = new Set<string>(['grp-shared']);

    const withoutGroups = filterEligibleCards(pool, 'ridgebreaker', 5, stacks).map((c) => c.id);
    const withGroups = filterEligibleCards(pool, 'ridgebreaker', 5, stacks, groups).map((c) => c.id);
    expect(withoutGroups).toEqual(['ex-stack-a', 'ex-neutral-c']);
    expect(withGroups).toEqual(['ex-stack-a', 'ex-neutral-c']);

    // 2. NaN tideNumber and NaN ownedStacks fail safely (exclude card rather than leaking)
    expect(filterEligibleCards(pool, 'ridgebreaker', Number.NaN, new Map())).toEqual([]);
    const nanStacks = new Map<string, number>([['ex-stack-a', Number.NaN]]);
    expect(
      filterEligibleCards(pool, 'ridgebreaker', 5, nanStacks).some((c) => c.id === 'ex-stack-a'),
    ).toBe(false);

    // 3. maxBudgetSpread: Infinity accepts wide-spread pools without error
    const wideOffer = generateDraftOffer({
      cards: [stackA, neutralC],
      turretId: 'ridgebreaker',
      tideNumber: 5,
      ownedStacks: new Map(),
      offerCount: 2,
      maxBudgetSpread: Number.POSITIVE_INFINITY,
      rng: createRng(77),
    });
    expect(wideOffer.choices.length).toBe(2);
    expect(wideOffer.budgetSpread).toBe(4);

    // 4. Two-tier tide draft schedule (10 rule-card tides including elite 5/10/15, 9 field-tuning tides)
    expect(RULE_CARD_DRAFT_TIDES.length).toBe(10);
    expect(getTideDraftKind(1)).toBe('rule_card');
    expect(getTideDraftKind(5)).toBe('rule_card');
    expect(getTideDraftKind(10)).toBe('rule_card');
    expect(getTideDraftKind(15)).toBe('rule_card');
    expect(getTideDraftKind(2)).toBe('field_tuning');
    expect(getTideDraftKind(4)).toBe('field_tuning');

    const tuningOfferA = generateFieldTuningOffer({
      tunings: FIELD_TUNINGS,
      offerCount: 3,
      rng: createRng(20261129),
    });
    const tuningOfferB = generateFieldTuningOffer({
      tunings: FIELD_TUNINGS,
      offerCount: 3,
      rng: createRng(20261129),
    });
    expect(tuningOfferA.map((t) => t.id)).toEqual(tuningOfferB.map((t) => t.id));
    expect(tuningOfferA.length).toBe(3);
    expect(new Set(tuningOfferA.map((t) => t.id)).size).toBe(3);

    // 4b. State-aware field-tuning offer filtering: excludes hull_repair at full HP & armor_penetration before minTide / at capped shred
    for (let s = 1; s <= 25; s++) {
      const earlyFullHpOffer = generateFieldTuningOffer({
        tunings: FIELD_TUNINGS,
        offerCount: 3,
        rng: createRng(s),
        tideNumber: 3,
        currentHp: 100,
        maxHp: 100,
        currentArmorShred: 0.25,
      });
      expect(earlyFullHpOffer.length).toBe(3);
      expect(earlyFullHpOffer.some((t) => t.effect.kind === 'hull_repair')).toBe(false);
      expect(earlyFullHpOffer.some((t) => t.effect.kind === 'armor_penetration')).toBe(false);

      const cappedShredOffer = generateFieldTuningOffer({
        tunings: FIELD_TUNINGS,
        offerCount: 3,
        rng: createRng(100 + s),
        tideNumber: 12,
        currentHp: 60,
        maxHp: 100,
        currentArmorShred: 1.0,
      });
      expect(cappedShredOffer.length).toBe(3);
      expect(cappedShredOffer.some((t) => t.effect.kind === 'armor_penetration')).toBe(false);
    }

    // 5. Rejects invalid field tunings in validateGameData
    const badTuningBundle = {
      ...cloneBundle(),
      tunings: [
        ...FIELD_TUNINGS.slice(0, 2),
        {
          id: 'tuning-broken',
          name: '测试僵尸改装',
          summary: '非法数值',
          effect: { kind: 'barrel_damage' as const, damageBonusRatio: 0.9 },
        },
      ],
    };
    const badTuningRes = validateGameData(badTuningBundle);
    expect(badTuningRes.ok).toBe(false);
    expect(badTuningRes.errors.some((e) => e.includes('damageBonusRatio'))).toBe(true);
    expect(badTuningRes.errors.some((e) => e.includes('forbidden clone term'))).toBe(true);
  });

  it('validates Tidebringer #1 (铁脊执潮者) contract, lookups, 3-phase invariants, 2D anti-soft-lock, and originality', () => {
    expect(TIDEBRINGERS.length).toBeGreaterThanOrEqual(1);
    const ironspine = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    expect(ironspine).toBeDefined();
    expect(ironspine.tideNumber).toBe(5);
    expect(TIDEBRINGER_BY_TIDE[5]).toBe(ironspine);
    expect(ironspine.phases.length).toBe(3);
    expect(ironspine.phases.map((p) => p.phaseIndex)).toEqual([1, 2, 3]);
    expect(ironspine.phases[0].hpThresholdRatio).toBe(1);
    expect(ironspine.phases[1].hpThresholdRatio).toBeLessThan(ironspine.phases[0].hpThresholdRatio);
    expect(ironspine.phases[2].hpThresholdRatio).toBeLessThan(ironspine.phases[1].hpThresholdRatio);

    // Full real bundle with Tidebringers passes cleanly
    const okRes = validateGameData({
      turrets: TURRETS,
      cards: UPGRADE_CARDS,
      ashlings: ASHLINGS,
      tides: TIDES,
      tunings: FIELD_TUNINGS,
      tidebringers: TIDEBRINGERS,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.errors).toEqual([]);

    // 1. Rejects non-elite tideNumber
    const badTideNum = cloneBundle();
    badTideNum.tidebringers = [{ ...ironspine, tideNumber: 4 }];
    const tideNumRes = validateGameData(badTideNum);
    expect(tideNumRes.ok).toBe(false);
    expect(tideNumRes.errors.some((e) => e.includes('tideNumber'))).toBe(true);

    // 2. Rejects non-descending phase hpThresholdRatio
    const badThresholds = cloneBundle();
    badThresholds.tidebringers = [
      {
        ...ironspine,
        phases: [
          ironspine.phases[0],
          { ...ironspine.phases[1], hpThresholdRatio: 0.3 },
          { ...ironspine.phases[2], hpThresholdRatio: 0.5 },
        ],
      },
    ];
    const threshRes = validateGameData(badThresholds);
    expect(threshRes.ok).toBe(false);
    expect(threshRes.errors.some((e) => e.includes('strictly less'))).toBe(true);

    // 3. Rejects 2D soft-lock stopRange (> 754 for min turret range 760 with lane half-width 95)
    const badStopRange = cloneBundle();
    badStopRange.tidebringers = [
      {
        ...ironspine,
        phases: [
          ironspine.phases[0],
          { ...ironspine.phases[1], stopRange: 755 },
          ironspine.phases[2],
        ],
      },
    ];
    const stopRes = validateGameData(badStopRange);
    expect(stopRes.ok).toBe(false);
    expect(stopRes.errors.some((e) => e.includes('soft-lock'))).toBe(true);

    // 4. Rejects broken summon.ashlingId reference
    const badSummon = cloneBundle();
    badSummon.tidebringers = [
      {
        ...ironspine,
        phases: [
          ironspine.phases[0],
          {
            ...ironspine.phases[1],
            summon: { ...ironspine.phases[1].summon!, ashlingId: 'nonexistent-ashling' },
          },
          ironspine.phases[2],
        ],
      },
    ];
    const summonRes = validateGameData(badSummon);
    expect(summonRes.ok).toBe(false);
    expect(summonRes.errors.some((e) => e.includes('does not exist in ashlings'))).toBe(true);

    // 5. Rejects forbidden terminology in Tidebringer name/phase names
    const badName = cloneBundle();
    badName.tidebringers = [{ ...ironspine, name: '铁脊 Boss' }];
    const nameRes = validateGameData(badName);
    expect(nameRes.ok).toBe(false);
    expect(nameRes.errors.some((e) => e.includes('forbidden clone term'))).toBe(true);

    // 6. Rejects empty tidebringers array, unregistered TIDEBRINGER_IDS, and duplicate id / tideNumber
    const emptyTb = cloneBundle();
    emptyTb.tidebringers = [];
    const emptyTbRes = validateGameData(emptyTb);
    expect(emptyTbRes.ok).toBe(false);
    expect(emptyTbRes.errors.some((e) => e.includes('at least 1 Tidebringer'))).toBe(true);

    const unknownIdTb = cloneBundle();
    unknownIdTb.tidebringers = [{ ...ironspine, id: 'tidebringer-unregistered' as TidebringerDef['id'] }];
    const unknownIdRes = validateGameData(unknownIdTb);
    expect(unknownIdRes.ok).toBe(false);
    expect(unknownIdRes.errors.some((e) => e.includes('TIDEBRINGER_IDS'))).toBe(true);

    const dupIdAndTideTb = cloneBundle();
    dupIdAndTideTb.tidebringers = [ironspine, { ...ironspine }];
    const dupIdAndTideRes = validateGameData(dupIdAndTideTb);
    expect(dupIdAndTideRes.ok).toBe(false);
    expect(dupIdAndTideRes.errors.some((e) => e.includes('duplicate tidebringer id'))).toBe(true);
    expect(dupIdAndTideRes.errors.some((e) => e.includes('duplicate tidebringer tideNumber'))).toBe(true);

    const dupTideOnlyTb = cloneBundle();
    dupTideOnlyTb.tidebringers = [
      ironspine,
      { ...ironspine, id: 'tidebringer-second' as TidebringerDef['id'] },
    ];
    const dupTideOnlyRes = validateGameData(dupTideOnlyTb);
    expect(dupTideOnlyRes.ok).toBe(false);
    expect(dupTideOnlyRes.errors.some((e) => e.includes('duplicate tidebringer tideNumber'))).toBe(true);

    // 7. Rejects dead periodic summon cap (maxTotalSummons === onEnterCount when periodicCount > 0), direct NaN cap, & NaN-masked negative cap
    const deadPeriodic = cloneBundle();
    deadPeriodic.tidebringers = [
      {
        ...ironspine,
        phases: [
          ironspine.phases[0],
          {
            ...ironspine.phases[1],
            summon: { ...ironspine.phases[1].summon!, maxTotalSummons: ironspine.phases[1].summon!.onEnterCount },
          },
          ironspine.phases[2],
        ],
      },
    ];
    const deadPeriodicRes = validateGameData(deadPeriodic);
    expect(deadPeriodicRes.ok).toBe(false);
    expect(deadPeriodicRes.errors.some((e) => e.includes('maxTotalSummons'))).toBe(true);

    const directNanCap = cloneBundle();
    directNanCap.tidebringers = [
      {
        ...ironspine,
        phases: [
          ironspine.phases[0],
          {
            ...ironspine.phases[1],
            summon: { ...ironspine.phases[1].summon!, maxTotalSummons: Number.NaN },
          },
          ironspine.phases[2],
        ],
      },
    ];
    const directNanCapRes = validateGameData(directNanCap);
    expect(directNanCapRes.ok).toBe(false);
    expect(directNanCapRes.errors.some((e) => e.includes('maxTotalSummons'))).toBe(true);

    const nanMaskCap = cloneBundle();
    nanMaskCap.tidebringers = [
      {
        ...ironspine,
        phases: [
          ironspine.phases[0],
          {
            ...ironspine.phases[1],
            summon: { ...ironspine.phases[1].summon!, onEnterCount: Number.NaN, maxTotalSummons: -5 },
          },
          ironspine.phases[2],
        ],
      },
    ];
    const nanMaskRes = validateGameData(nanMaskCap);
    expect(nanMaskRes.ok).toBe(false);
    expect(nanMaskRes.errors.some((e) => e.includes('maxTotalSummons'))).toBe(true);

    // 8. Rejects shieldDamageReduction > 0 without shieldGrantRatio, bad lunge_surge window, and unreachable ranged_barrage
    const orphanDr = cloneBundle();
    orphanDr.tidebringers = [
      {
        ...ironspine,
        phases: [
          ironspine.phases[0],
          { ...ironspine.phases[1], shieldGrantRatio: 0, shieldDamageReduction: 0.4 },
          ironspine.phases[2],
        ],
      },
    ];
    expect(validateGameData(orphanDr).errors.some((e) => e.includes('shieldGrantRatio > 0'))).toBe(true);

    const badLunge = cloneBundle();
    badLunge.tidebringers = [
      {
        ...ironspine,
        phases: [
          ironspine.phases[0],
          ironspine.phases[1],
          {
            ...ironspine.phases[2],
            pressure: {
              kind: 'lunge_surge',
              intervalSec: 1.5,
              telegraphSec: 0.8,
              durationSec: 0.8,
              speedMultiplier: 2,
              surgeKnockbackResist: 0.9,
            },
          },
        ],
      },
    ];
    expect(validateGameData(badLunge).errors.some((e) => e.includes('telegraphSec + durationSec'))).toBe(true);

    const softlockBarrage = cloneBundle();
    softlockBarrage.tidebringers = [
      {
        ...ironspine,
        phases: [
          ironspine.phases[0],
          {
            ...ironspine.phases[1],
            stopRange: 440,
            pressure: {
              kind: 'ranged_barrage',
              range: 755,
              intervalSec: 4,
              telegraphSec: 0.8,
              projectileCount: 3,
              damagePerHit: 5,
            },
          },
          ironspine.phases[2],
        ],
      },
    ];
    expect(validateGameData(softlockBarrage).errors.some((e) => e.includes('soft-lock'))).toBe(true);

    const deadBarrage = cloneBundle();
    deadBarrage.tidebringers = [
      {
        ...ironspine,
        phases: [
          ironspine.phases[0],
          {
            ...ironspine.phases[1],
            stopRange: 500,
            pressure: {
              kind: 'ranged_barrage',
              range: 400,
              intervalSec: 4,
              telegraphSec: 0.8,
              projectileCount: 3,
              damagePerHit: 5,
            },
          },
          ironspine.phases[2],
        ],
      },
    ];
    expect(validateGameData(deadBarrage).errors.some((e) => e.includes('shorter than phase stopRange'))).toBe(true);
  });

  it('fails closed in generateFieldTuningOffer on NaN or < 1 tideNumber (F11.3)', () => {
    const nanOffer = generateFieldTuningOffer({
      tunings: FIELD_TUNINGS,
      offerCount: 3,
      rng: createRng(20261129),
      tideNumber: Number.NaN,
    });
    expect(nanOffer).toEqual([]);

    const zeroOffer = generateFieldTuningOffer({
      tunings: FIELD_TUNINGS,
      offerCount: 3,
      rng: createRng(20261129),
      tideNumber: 0,
    });
    expect(zeroOffer).toEqual([]);
  });

  it('guards Round 4 Q2 contract invariants (F1 tuning maxStacks, F4 polarity minTide & odd shield damage)', () => {
    // [F1] generateFieldTuningOffer filters out tunings that have reached their maxStacks cap
    const cappedTuning = FIELD_TUNINGS.find((t) => t.effect.kind === 'barrel_damage')!;
    expect(cappedTuning.maxStacks).toBeDefined();
    const maxCap = cappedTuning.maxStacks ?? 1;
    for (let s = 1; s <= 15; s++) {
      const offer = generateFieldTuningOffer({
        tunings: FIELD_TUNINGS,
        offerCount: 3,
        rng: createRng(s),
        tideNumber: 10,
        ownedTuningCounts: { [cappedTuning.id]: maxCap },
      });
      expect(offer.some((t) => t.id === cappedTuning.id)).toBe(false);
    }

    // Invalid FieldTuningDef.maxStacks (0, -1, 1.5, NaN) must be rejected by validator & fail-closed in draft
    for (const badStacks of [0, -1, 1.5, Number.NaN]) {
      const badRes = validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS.map((t) =>
          t.id === cappedTuning.id ? { ...t, maxStacks: badStacks } : t,
        ),
      });
      expect(badRes.ok).toBe(false);
      expect(badRes.errors.some((e) => e.includes('maxStacks'))).toBe(true);
    }
    const nanCapTunings = FIELD_TUNINGS.map((t) =>
      t.id === cappedTuning.id ? { ...t, maxStacks: Number.NaN } : t,
    );
    expect(
      generateFieldTuningOffer({
        tunings: nanCapTunings,
        offerCount: 3,
        rng: createRng(7),
        tideNumber: 10,
      }).some((t) => t.id === cappedTuning.id),
    ).toBe(false);

    // [R13-AUD-6] FieldTuningDef with minTide: NaN must fail closed and never bypass tide gating
    const nanMinTideTuning = { ...cappedTuning, minTide: Number.NaN };
    expect(
      generateFieldTuningOffer({
        tunings: [nanMinTideTuning],
        offerCount: 1,
        rng: createRng(7),
        tideNumber: 1,
      }),
      '[R13-AUD-6] minTide: NaN tuning must be skipped instead of bypassing tideNum < minTide',
    ).toEqual([]);

    // [F4] alternating_salvo_polarity must gate minTide >= earliest armored tide (5) and strictly beat baseline shield dmg on every eligible turret
    const polarityCard = UPGRADE_CARDS.find((c) =>
      c.ruleHook.effects.some((e) => e.kind === 'alternating_salvo_polarity'),
    )!;
    expect(polarityCard.draftPolicy.minTide).toBeGreaterThanOrEqual(5);

    const earlyPolarityBundle = cloneBundle();
    earlyPolarityBundle.cards = earlyPolarityBundle.cards.map((c) =>
      c.id === polarityCard.id
        ? { ...c, draftPolicy: { ...c.draftPolicy, minTide: 2 } }
        : c,
    );
    const earlyRes = validateGameData(earlyPolarityBundle);
    expect(earlyRes.ok).toBe(false);
    expect(earlyRes.errors.some((e) => e.includes('earliest armored tide'))).toBe(true);

    const polarityEff = polarityCard.ruleHook.effects.find(
      (e) => e.kind === 'alternating_salvo_polarity',
    )!;
    const slag = ASHLINGS.find((a) => a.id === 'slag-carapace')!;
    const excluded = new Set(polarityCard.draftPolicy.excludedTurrets ?? []);
    for (const turret of TURRETS) {
      if (excluded.has(turret.id)) {
        continue;
      }
      const baseShieldFactor = 1 - slag.shieldDamageReduction * (1 - turret.stats.armorShred);
      const oddShred = Math.min(1, turret.stats.armorShred + polarityEff.oddArmorShredBonus);
      const oddShieldFactor =
        polarityEff.oddDamageMultiplier * (1 - slag.shieldDamageReduction * (1 - oddShred));
      expect(oddShieldFactor).toBeGreaterThan(baseShieldFactor);
    }
  });

  it('guards Post-Horde Audit copy-vs-mechanics integrity (A8 四分裂, A10 shrapnel copy, A15 tuning stack capacity)', () => {
    // [A8] tide-split-harvest copy must reflect actual splitCount + extraOffspringPerSplit (3 + 1 = 4 -> 四分裂)
    const husk = ASHLINGS.find((a) => a.id === 'fissure-husk')!;
    const splitCard = UPGRADE_CARDS.find((c) => c.id === 'tide-split-harvest')!;
    const splitEff = splitCard.ruleHook.effects.find((e) => e.kind === 'splitter_frenzy_harvest')!;
    expect((husk.splitCount ?? 0) + splitEff.extraOffspringPerSplit).toBe(4);
    expect(splitCard.ruleHook.ruleChangeSummary).not.toContain('三分裂');
    expect(splitCard.ruleHook.playstyleShift).not.toContain('三分裂');
    expect(splitCard.ruleHook.tradeoffSummary).not.toContain('三分裂');
    expect(splitCard.ruleHook.ruleChangeSummary).toContain('四分裂');

    // [A10] ballistics-shrapnel-deathburst must not call 30-HP fodder "厚血" and must document ricochet exclusion
    const shrapnelCard = UPGRADE_CARDS.find((c) => c.id === 'ballistics-shrapnel-deathburst')!;
    expect(shrapnelCard.ruleHook.playstyleShift).not.toContain('厚血痂灰蠕者');
    expect(shrapnelCard.ruleHook.ruleChangeSummary).toContain('不含跳弹');

    // [A15] validator rejects field tunings whose unconditional early maxStacks cannot sustain 9 tuning tides without starving 3-choice offers
    const starvedRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) => ({
        ...t,
        maxStacks: 2,
      })),
    });
    expect(starvedRes.ok).toBe(false);
    expect(starvedRes.errors.some((e) => e.includes('unconditional stack capacity'))).toBe(true);
  });

  it('guards Commit #2 red-team audit regressions ([C1/H2/M1] exclusions, [H6] pigeonhole tuning cap, [L1] NaN tuning count)', () => {
    // [C1/H2/M1] & [R7 HIGH-1] Structural turret exclusions eliminate negative-EV traps while preserving >=2 eligible turrets (ridgebreaker + ashlance)
    expect(UPGRADE_CARDS.find((c) => c.id === 'ballistics-trifurcate-prism')!.draftPolicy.excludedTurrets).toEqual(
      expect.arrayContaining(['ashrain', 'cinderlob', 'mawbore', 'tidereel']),
    );
    expect(UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!.draftPolicy.excludedTurrets).toContain(
      'mawbore',
    );
    expect(UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!.draftPolicy.excludedTurrets).toEqual(
      expect.arrayContaining(['ashrain', 'mawbore', 'tidereel']),
    );
    expect(UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!.draftPolicy.excludedTurrets).toContain(
      'ridgebreaker',
    );
    expect(UPGRADE_CARDS.find((c) => c.id === 'tide-split-harvest')!.draftPolicy.excludedTurrets).toContain(
      'ridgebreaker',
    );

    // [H6] Pigeonhole tuning starvation: [2, 2, 2, Infinity] or [3, 3, 5, 5] can starve 3-choice offers before 9 tuning tides finish
    const infBypassRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.effect.kind === 'hull_plating' ? { ...t, maxStacks: undefined } : { ...t, maxStacks: 2 },
      ),
    });
    expect(infBypassRes.ok).toBe(false);
    expect(infBypassRes.errors.some((e) => e.includes('unconditional stack capacity'))).toBe(true);

    const finiteBypassRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) => {
        if (t.id === 'tuning-barrel-rifling' || t.id === 'tuning-feed-servo') {
          return { ...t, maxStacks: 3 };
        }
        return { ...t, maxStacks: 5 };
      }),
    });
    expect(finiteBypassRes.ok).toBe(false);
    expect(finiteBypassRes.errors.some((e) => e.includes('unconditional stack capacity'))).toBe(true);

    // [L1] generateFieldTuningOffer must fail-closed when ownedTuningCounts contains NaN / non-finite corrupted counts
    const nanOffer = generateFieldTuningOffer({
      tunings: FIELD_TUNINGS,
      offerCount: 6,
      rng: createRng(42),
      tideNumber: 6,
      currentHp: 50,
      maxHp: 100,
      currentArmorShred: 0,
      ownedTuningCounts: { 'tuning-barrel-rifling': Number.NaN },
    });
    expect(nanOffer.some((t) => t.id === 'tuning-barrel-rifling')).toBe(false);

    // [C2] validateGameData enforces optional kill_heat_vent.maxHeatRefundPerSec in [heatRefund, HEAT_MAX]
    const withKillVentCap = (cap: number | undefined) => {
      const bundle = cloneBundle();
      return validateGameData({
        ...bundle,
        cards: bundle.cards.map((c) => {
          if (c.id !== 'chassis-kill-vent') {
            return c;
          }
          const orig = c.ruleHook.effects[0];
          if (orig === undefined || orig.kind !== 'kill_heat_vent') {
            return c;
          }
          const nextEff =
            cap === undefined
              ? {
                  kind: 'kill_heat_vent' as const,
                  heatRefund: orig.heatRefund,
                  overheatLockCutSec: orig.overheatLockCutSec,
                  passiveCoolMultiplier: orig.passiveCoolMultiplier,
                }
              : { ...orig, maxHeatRefundPerSec: cap };
          return { ...c, ruleHook: { ...c.ruleHook, effects: [nextEff] } };
        }),
      });
    };
    // [R8-P1-4 / Commit 6U R69-4] maxHeatRefundPerSec is now required and bounded by cross-entity [H6] net-heat invariants
    expect(withKillVentCap(undefined).ok).toBe(false);
    expect(withKillVentCap(9.2).ok).toBe(true);
    expect(withKillVentCap(100).ok).toBe(false);
    for (const badCap of [0, -5, 1.5, 101, Number.NaN, Number.POSITIVE_INFINITY]) {
      const badRes = withKillVentCap(badCap);
      expect(badRes.ok, `bad maxHeatRefundPerSec=${badCap}`).toBe(false);
      expect(badRes.errors.some((e) => e.includes('maxHeatRefundPerSec'))).toBe(true);
    }
  });

  it('guards Round 5 Red-Team Audit contracts ([C2] kill-vent net-positive heat, [H4] exclusions, [M2] mortar tick alignment, [L1] copy parity)', () => {
    // [C2] kill_heat_vent maxHeatRefundPerSec + passiveCool must stay strictly below full-auto gross heat on ALL 6 turrets
    const kvCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
    const kvEff = kvCard.ruleHook.effects.find((e) => e.kind === 'kill_heat_vent')!;
    expect(kvEff.maxHeatRefundPerSec).toBeDefined();
    for (const turret of TURRETS) {
      const grossHeatPerSec = turret.stats.fireRate * turret.stats.heatPerShot;
      const maxTotalCoolPerSec =
        turret.stats.coolPerSec * kvEff.passiveCoolMultiplier + (kvEff.maxHeatRefundPerSec ?? 0);
      expect(
        maxTotalCoolPerSec,
        `${turret.id} kill-vent total cool (${maxTotalCoolPerSec.toFixed(2)}) must exceed base coolPerSec (${turret.stats.coolPerSec.toFixed(2)})`,
      ).toBeGreaterThan(turret.stats.coolPerSec);
      expect(
        maxTotalCoolPerSec,
        `${turret.id} kill-vent total cool (${maxTotalCoolPerSec.toFixed(2)}) must remain < gross heat (${grossHeatPerSec.toFixed(2)})`,
      ).toBeLessThan(grossHeatPerSec);
    }

    // [H4] Structural turret exclusions for tidereel counter-salvo trap and ashrain 8.9/s polarity human-impossibility
    const counterCard = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
    expect(counterCard.draftPolicy.excludedTurrets).toEqual(
      expect.arrayContaining(['ashrain', 'tidereel']),
    );
    const polarityCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-alternating-barrels')!;
    expect(polarityCard.draftPolicy.excludedTurrets).toContain('ashrain');

    // [M2] cinderlob fuseSec must be an exact multiple of 0.05s simulator tick (0.50s) to avoid discretization drift
    const cinderlob = TURRETS.find((t) => t.id === 'cinderlob')!;
    expect(Math.abs((cinderlob.stats.fuseSec * 20) - Math.round(cinderlob.stats.fuseSec * 20))).toBeLessThan(1e-9);

    // [L1] Copy precision for inclusive thresholds and minTide unlock timing
    const purgeCard = UPGRADE_CARDS.find((c) => c.id === 'survival-emergency-purge-shield')!;
    expect(purgeCard.ruleHook.ruleChangeSummary).toContain('达到');
    expect(purgeCard.ruleHook.ruleChangeSummary).toContain('及以下');
    const splitCard = UPGRADE_CARDS.find((c) => c.id === 'tide-split-harvest')!;
    expect(splitCard.ruleHook.ruleChangeSummary).toContain('第 3 潮解禁');

    // Negative validator checks for optional maxLockCutRatio & cleanClearMaxHullLossRatio
    for (const badRatio of [0, -0.2, 1.05, Number.NaN]) {
      const b = cloneBundle();
      b.cards = b.cards.map((c) =>
        c.id === 'chassis-kill-vent'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [{ ...(c.ruleHook.effects[0] as Extract<CardEffect, { kind: 'kill_heat_vent' }>), maxLockCutRatio: badRatio }],
              },
            }
          : c,
      );
      const res = validateGameData(b);
      expect(res.ok, `bad maxLockCutRatio=${badRatio}`).toBe(false);
      expect(res.errors.some((e) => e.includes('maxLockCutRatio'))).toBe(true);
    }
    for (const badLoss of [-0.01, 0.3, Number.NaN]) {
      const b = cloneBundle();
      b.cards = b.cards.map((c) =>
        c.id === 'tide-blood-surge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [{ ...(c.ruleHook.effects[0] as Extract<CardEffect, { kind: 'tide_rush_wager' }>), cleanClearMaxHullLossRatio: badLoss }],
              },
            }
          : c,
      );
      const res = validateGameData(b);
      expect(res.ok, `bad cleanClearMaxHullLossRatio=${badLoss}`).toBe(false);
      expect(res.errors.some((e) => e.includes('cleanClearMaxHullLossRatio'))).toBe(true);
    }
  });

  it('guards Round 6 Quality Audit invariants ([C2] aegis rechargeSec, [H1] cold-bore EV, [H3] exclusions, [H4] copy, [H6] kill-vent + max cooling-fins)', () => {
    // [C2] regenerating_aegis_plate.rechargeSec must strictly exceed every enemy & Tidebringer attackCooldownSec so no solo unit is infinitely walled
    const aegisCard = UPGRADE_CARDS.find((c) => c.id === 'survival-ablative-plates')!;
    const aegisEff = aegisCard.ruleHook.effects.find((e) => e.kind === 'regenerating_aegis_plate')!;
    const maxEnemyCd = Math.max(
      ...ASHLINGS.map((a) => a.attackCooldownSec),
      ...TIDEBRINGERS.map((tb) => tb.attackCooldownSec),
    );
    expect(aegisEff.rechargeSec).toBeGreaterThan(maxEnemyCd);
    expect(aegisEff.maxHpMultiplier).toBeLessThanOrEqual(0.9);

    // [H1] cold_bore_burst uniform [0, 100] blind-fire expected damage multiplier must be <= 1.0 (not a blind-fire stat-stick)
    const coldCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    const coldEff = coldCard.ruleHook.effects.find((e) => e.kind === 'cold_bore_burst')!;
    const uniformBlindEv =
      (coldEff.coldThreshold * coldEff.coldDamageMultiplier +
        (coldEff.hotThreshold - coldEff.coldThreshold) * 1.0 +
        (100 - coldEff.hotThreshold) * coldEff.hotDamageMultiplier) /
      100;
    expect(uniformBlindEv).toBeLessThanOrEqual(1.0);

    // [H3] shrapnel excludes cinderlob (-2.13T trap); overheat_blast & manual_vent_barrier share exclusiveGroup 'overheat_stance'
    const shrapnelCard = UPGRADE_CARDS.find((c) => c.id === 'ballistics-shrapnel-deathburst')!;
    expect(shrapnelCard.draftPolicy.excludedTurrets).toContain('cinderlob');
    const blastCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast')!;
    const purgeCard = UPGRADE_CARDS.find((c) => c.id === 'survival-emergency-purge-shield')!;
    expect(blastCard.draftPolicy.exclusiveGroup).toBe('overheat_stance');
    expect(purgeCard.draftPolicy.exclusiveGroup).toBe('overheat_stance');
    const triCard = UPGRADE_CARDS.find((c) => c.id === 'ballistics-trifurcate-prism')!;
    const chokeCard = UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!;
    expect(triCard.draftPolicy.exclusiveGroup).toBe('corridor_geometry');
    expect(chokeCard.draftPolicy.exclusiveGroup).toBe('corridor_geometry');

    // [H4] survival-recoil-bulwark copy explicitly matches sim engagement rule (已开火或已受击, no optimalRangeMax loophole)
    const bulwarkCard = UPGRADE_CARDS.find((c) => c.id === 'survival-recoil-bulwark')!;
    expect(bulwarkCard.ruleHook.ruleChangeSummary).toContain('已开火或已受击');

    // [H6 / R16] base kill_heat_vent stays < Tier-1 gross, and kill_heat_vent + max cooling-fins stays < Tier-2 sustained burst gross on ALL 6 turrets
    const kvCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
    const kvEff = kvCard.ruleHook.effects.find((e) => e.kind === 'kill_heat_vent')!;
    const coolTuning = FIELD_TUNINGS.find((t) => t.effect.kind === 'cooling_capacity')!;
    const maxCoolTuningBonus =
      coolTuning.effect.kind === 'cooling_capacity'
        ? coolTuning.effect.coolRateBonusRatio * (coolTuning.maxStacks ?? 5)
        : 0;
    for (const turret of TURRETS) {
      const gross = turret.stats.fireRate * turret.stats.heatPerShot;
      const baseMaxCool = turret.stats.coolPerSec * kvEff.passiveCoolMultiplier + (kvEff.maxHeatRefundPerSec ?? 0);
      const maxCoolWithTuning =
        turret.stats.coolPerSec * (1 + maxCoolTuningBonus) * kvEff.passiveCoolMultiplier +
        (kvEff.maxHeatRefundPerSec ?? 0);
      expect(
        baseMaxCool,
        `${turret.id} base kill-vent (${baseMaxCool.toFixed(2)}) must remain < Tier-1 gross (${gross.toFixed(2)})`,
      ).toBeLessThan(gross);
      expect(
        maxCoolWithTuning,
        `${turret.id} kill-vent + max cooling-fins (${maxCoolWithTuning.toFixed(2)}) must remain < Tier-2 gross (${(gross * 1.28 * 1.2).toFixed(2)})`,
      ).toBeLessThan(gross * 1.28 * 1.2);
    }

    // Negative validator guards for [C1] counterCooldownSec/counterDamageMultiplier, [C2] aegis rechargeSec <= maxEnemyCd, [H1] cold-bore uniform EV > 1.0
    const badCounterCd = cloneBundle();
    badCounterCd.cards = badCounterCd.cards.map((c) =>
      c.id === 'survival-reactive-counterbarrage'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ ...(c.ruleHook.effects[0] as Extract<CardEffect, { kind: 'hit_triggered_counter_salvo' }>), counterCooldownSec: 0 }],
            },
          }
        : c,
    );
    expect(validateGameData(badCounterCd).errors.some((e) => e.includes('counterCooldownSec'))).toBe(true);

    const badCounterDmg = cloneBundle();
    badCounterDmg.cards = badCounterDmg.cards.map((c) =>
      c.id === 'survival-reactive-counterbarrage'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ ...(c.ruleHook.effects[0] as Extract<CardEffect, { kind: 'hit_triggered_counter_salvo' }>), counterDamageMultiplier: 1.2 }],
            },
          }
        : c,
    );
    expect(validateGameData(badCounterDmg).errors.some((e) => e.includes('counterDamageMultiplier'))).toBe(true);

    const badAegis = cloneBundle();
    badAegis.cards = badAegis.cards.map((c) =>
      c.id === 'survival-ablative-plates'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ kind: 'regenerating_aegis_plate', rechargeSec: 1.8, maxHpMultiplier: 0.88 }],
            },
          }
        : c,
    );
    expect(validateGameData(badAegis).errors.some((e) => e.includes('infinite invincibility'))).toBe(true);

    const badColdEv = cloneBundle();
    badColdEv.cards = badColdEv.cards.map((c) =>
      c.id === 'chassis-cold-bore-chamber'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [
                {
                  kind: 'cold_bore_burst',
                  coldThreshold: 40,
                  coldDamageMultiplier: 1.4,
                  coldArmorShredBonus: 0.22,
                  hotThreshold: 80,
                  hotDamageMultiplier: 0.85,
                  passiveCoolMultiplier: 0.9,
                },
              ],
            },
          }
        : c,
    );
    expect(validateGameData(badColdEv).errors.some((e) => e.includes('uniform blind-fire EV'))).toBe(true);

    // [R6-P3 MEDIUM-2] Validator MUST reject hit_triggered_counter_salvo omitting counterCooldownSec (prevents [C1] regression)
    const missingCounterCd = cloneBundle();
    missingCounterCd.cards = missingCounterCd.cards.map((c) =>
      c.id === 'survival-reactive-counterbarrage'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [
                {
                  kind: 'hit_triggered_counter_salvo',
                  counterShots: 1,
                  heatRefundOnHit: 2,
                  fireStaggerSec: 0.72,
                  counterDamageMultiplier: 0.68,
                },
              ],
            },
          }
        : c,
    );
    expect(
      validateGameData(missingCounterCd).errors.some((e) => e.includes('counterCooldownSec')),
    ).toBe(true);
  });

  it('[R6-P4 HIGH-1] keeps defensive FIELD_TUNINGS capped and subordinate to rare survival rule cards', () => {
    const bulkhead = FIELD_TUNINGS.find((t) => t.effect.kind === 'hull_plating')!;
    const hullPatch = FIELD_TUNINGS.find((t) => t.effect.kind === 'hull_repair')!;
    const coolFins = FIELD_TUNINGS.find((t) => t.effect.kind === 'cooling_capacity')!;
    const purgeCard = UPGRADE_CARDS.find((c) => c.id === 'survival-emergency-purge-shield')!;
    const aegisCard = UPGRADE_CARDS.find((c) => c.id === 'survival-ablative-plates')!;
    const purgeBarrier =
      purgeCard.ruleHook.effects[0]?.kind === 'manual_vent_barrier'
        ? purgeCard.ruleHook.effects[0].barrierGrant
        : 0;
    const aegisMaxHpMult =
      aegisCard.ruleHook.effects[0]?.kind === 'regenerating_aegis_plate'
        ? aegisCard.ruleHook.effects[0].maxHpMultiplier
        : 1;
    const minAegisPenalty = Math.min(...TURRETS.map((t) => t.hull.maxHp * (1 - aegisMaxHpMult)));

    expect(bulkhead.maxStacks).toBeDefined();
    expect(bulkhead.maxStacks!).toBeLessThanOrEqual(5);
    expect(bulkhead.effect.kind).toBe('hull_plating');
    if (bulkhead.effect.kind === 'hull_plating') {
      // Single bulkhead tuning must stay strictly below both rare purge-shield barrier and ablative-plates' -10% HP penalty
      expect(bulkhead.effect.maxHpBonus).toBeLessThan(purgeBarrier);
      expect(bulkhead.effect.maxHpBonus).toBeLessThan(minAegisPenalty);
    }
    expect(hullPatch.effect.kind).toBe('hull_repair');
    if (hullPatch.effect.kind === 'hull_repair') {
      // Single emergency hull patch must stay <= purge-shield barrier and <= minimum turret tideClearRepair
      expect(hullPatch.effect.instantRepair).toBeLessThanOrEqual(purgeBarrier);
      expect(hullPatch.effect.instantRepair).toBeLessThanOrEqual(
        Math.min(...TURRETS.map((t) => t.hull.tideClearRepair)),
      );
    }
    expect(coolFins.effect.kind).toBe('cooling_capacity');
    if (coolFins.effect.kind === 'cooling_capacity') {
      expect(coolFins.effect.heatCapacityBonus).toBeLessThanOrEqual(4);
    }
  });

  it('[R7-Audit] guards eligible-turret floor (>=2 canonical, rejects 0/dup excludedTurrets)', () => {
    // [R7 MEDIUM-1] Validator must reject excluding all turrets (0 eligible turrets) and duplicate excludedTurrets
    const allExcluded = cloneBundle();
    allExcluded.cards = allExcluded.cards.map((c) =>
      c.id === 'ballistics-trifurcate-prism'
        ? { ...c, draftPolicy: { ...c.draftPolicy, excludedTurrets: TURRETS.map((t) => t.id) } }
        : c,
    );
    expect(validateGameData(allExcluded).errors.some((e) => e.includes('eligible turret'))).toBe(true);

    const dupExcluded = cloneBundle();
    dupExcluded.cards = dupExcluded.cards.map((c) =>
      c.id === 'ballistics-trifurcate-prism'
        ? { ...c, draftPolicy: { ...c.draftPolicy, excludedTurrets: ['ashrain', 'ashrain'] } }
        : c,
    );
    expect(validateGameData(dupExcluded).errors.some((e) => e.includes('duplicate'))).toBe(true);

    // [R7 HIGH-1] Every canonical rule card must be eligible on at least 2 turrets (no 1-turret-only 0.8% offer-share silos)
    for (const card of UPGRADE_CARDS) {
      const excl = new Set(card.draftPolicy.excludedTurrets ?? []);
      const eligibleCount = TURRETS.filter((t) => !excl.has(t.id)).length;
      expect(eligibleCount, `${card.id} eligible turret count`).toBeGreaterThanOrEqual(2);
    }

    // [R7 CRITICAL-2] Close-range brawler mawbore must retain highest base hull durability over long-range ashrain/tidereel
    const maw = TURRETS.find((t) => t.id === 'mawbore')!;
    const rain = TURRETS.find((t) => t.id === 'ashrain')!;
    const reel = TURRETS.find((t) => t.id === 'tidereel')!;
    expect(maw.hull.maxHp).toBeGreaterThanOrEqual(Math.max(rain.hull.maxHp, reel.hull.maxHp));
  });

  it('[R8-Audit] enforces required per-tide caps, multi-bolt barrage anti-invincibility, counter-salvo anti-stunlock, tuning non-dominance, >=2 eligible turrets, kill-vent net-heat, and turret copy parity', () => {
    // 1. [R8-P0-2] regenerating_aegis_plate must exceed ALL Tidebringer ranged_barrage.intervalSec (including multi-bolt Veilcaster 5.2s)
    const multiBoltBypass = cloneBundle();
    multiBoltBypass.cards = multiBoltBypass.cards.map((c) =>
      c.id === 'survival-ablative-plates'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ kind: 'regenerating_aegis_plate', rechargeSec: 4.5, maxHpMultiplier: 0.9 }],
            },
          }
        : c,
    );
    expect(
      validateGameData(multiBoltBypass).errors.some((e) => e.includes('infinite invincibility')),
      'must reject aegis rechargeSec <= multi-bolt ranged_barrage intervalSec (5.2s)',
    ).toBe(true);

    // 2. [R8-P1-1] hull_repair must strictly dominate instant healing over hull_plating (>= 1.5x) so BULKHEAD_BRACE cannot strictly dominate HULL_PATCH
    const hullPatch = FIELD_TUNINGS.find((t) => t.effect.kind === 'hull_repair')!;
    const bulkhead = FIELD_TUNINGS.find((t) => t.effect.kind === 'hull_plating')!;
    if (hullPatch.effect.kind === 'hull_repair' && bulkhead.effect.kind === 'hull_plating') {
      expect(hullPatch.effect.instantRepair).toBeGreaterThanOrEqual(bulkhead.effect.instantRepair * 1.5);
    }
    const dominatingPlating = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.effect.kind === 'hull_plating'
          ? { ...t, effect: { kind: 'hull_plating' as const, maxHpBonus: 10, instantRepair: 10 } }
          : t,
      ),
    };
    expect(
      validateGameData(dominatingPlating).errors.some((e) => e.includes('hull_plating') && e.includes('hull_repair')),
      'must reject hull_plating instantRepair dominating hull_repair',
    ).toBe(true);

    // 3. [R8-P1-2] hit_triggered_counter_salvo must satisfy fireStaggerSec < counterCooldownSec (prevents perpetual main-gun stun-lock)
    const counterCard = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
    const counterEff = counterCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'hit_triggered_counter_salvo' }>;
    expect(counterEff.fireStaggerSec).toBeLessThan(counterEff.counterCooldownSec!);
    const stunlockBundle = cloneBundle();
    stunlockBundle.cards = stunlockBundle.cards.map((c) =>
      c.id === 'survival-reactive-counterbarrage'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ ...counterEff, fireStaggerSec: 0.72, counterCooldownSec: 0.7 }],
            },
          }
        : c,
    );
    expect(
      validateGameData(stunlockBundle).errors.some((e) => e.includes('fireStaggerSec') && e.includes('counterCooldownSec')),
      'must reject fireStaggerSec >= counterCooldownSec stun-lock',
    ).toBe(true);

    // 4. [R8-P1-4a] hold_fire_field_repair requires bounded maxRepairPerTide (> tide-clear loss, <= 35% min maxHp)
    const missingRepairCap = cloneBundle();
    missingRepairCap.cards = missingRepairCap.cards.map((c) =>
      c.id === 'survival-recoil-bulwark'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ kind: 'hold_fire_field_repair', holdDelaySec: 0.7, repairPerSec: 6.8, tideRepairMultiplier: 0.45 }],
            },
          }
        : c,
    );
    expect(validateGameData(missingRepairCap).errors.some((e) => e.includes('maxRepairPerTide'))).toBe(true);

    const hugeRepairCap = cloneBundle();
    hugeRepairCap.cards = hugeRepairCap.cards.map((c) =>
      c.id === 'survival-recoil-bulwark'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ kind: 'hold_fire_field_repair', holdDelaySec: 0.7, repairPerSec: 6.8, tideRepairMultiplier: 0.45, maxRepairPerTide: 9999 }],
            },
          }
        : c,
    );
    expect(validateGameData(hugeRepairCap).errors.some((e) => e.includes('maxRepairPerTide'))).toBe(true);

    const deadRepairCap = cloneBundle();
    deadRepairCap.cards = deadRepairCap.cards.map((c) =>
      c.id === 'survival-recoil-bulwark'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ kind: 'hold_fire_field_repair', holdDelaySec: 0.7, repairPerSec: 6.8, tideRepairMultiplier: 0.45, maxRepairPerTide: 5 }],
            },
          }
        : c,
    );
    expect(validateGameData(deadRepairCap).errors.some((e) => e.includes('maxRepairPerTide'))).toBe(true);

    // 5. [R8-P1-4b] manual_vent_barrier requires integer maxGrantsPerTide in [1, 3]
    const missingBarrierCap = cloneBundle();
    missingBarrierCap.cards = missingBarrierCap.cards.map((c) =>
      c.id === 'survival-emergency-purge-shield'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [
                {
                  kind: 'manual_vent_barrier',
                  minPeakHeat: 55,
                  coolTargetHeat: 48,
                  barrierGrant: 20,
                  maxBarrier: 36,
                  overheatSelfDamage: 5,
                },
              ],
            },
          }
        : c,
    );
    expect(validateGameData(missingBarrierCap).errors.some((e) => e.includes('maxGrantsPerTide'))).toBe(true);

    // 6. [R8-P1-4c] kill_heat_vent requires maxHeatRefundPerSec & maxLockCutRatio and enforces cross-entity net-heat bounds in validateGameData
    const missingKillVentCaps = cloneBundle();
    missingKillVentCaps.cards = missingKillVentCaps.cards.map((c) =>
      c.id === 'chassis-kill-vent'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ kind: 'kill_heat_vent', heatRefund: 3.0, overheatLockCutSec: 0.15, passiveCoolMultiplier: 0.56 }],
            },
          }
        : c,
    );
    const kvErrs = validateGameData(missingKillVentCaps).errors;
    expect(kvErrs.some((e) => e.includes('maxHeatRefundPerSec'))).toBe(true);
    expect(kvErrs.some((e) => e.includes('maxLockCutRatio'))).toBe(true);

    // 7. [R8-P1-4d] excludedTurrets must leave >= 2 eligible turrets when bundle has >= 2 turrets
    const singleTurretSilo = cloneBundle();
    singleTurretSilo.cards = singleTurretSilo.cards.map((c) =>
      c.id === 'ballistics-trifurcate-prism'
        ? { ...c, draftPolicy: { ...c.draftPolicy, excludedTurrets: ['ashrain', 'cinderlob', 'mawbore', 'ashlance', 'tidereel'] } }
        : c,
    );
    expect(validateGameData(singleTurretSilo).errors.some((e) => e.includes('at least 2 eligible'))).toBe(true);

    // 8. [R8-P2-1] Copy accuracy: no turret claims 最脆 unless it actually has the minimum maxHp
    const minTurretHp = Math.min(...TURRETS.map((t) => t.hull.maxHp));
    for (const turret of TURRETS) {
      if (turret.weaknesses.some((w) => w.includes('最脆'))) {
        expect(turret.hull.maxHp, `${turret.id} claims 最脆 but maxHp=${turret.hull.maxHp} > min=${minTurretHp}`).toBe(minTurretHp);
      }
    }
  });

  it('[R9-SpotAudit] closes pure-tuning domination (cooling-fins/bulkhead), trifurcate pierce trap, blood-surge rounding floor, and copy parity', () => {
    // 1. [C1-2 / R16 SYS-7] cooling_capacity tuning stays capped (<= 9.0% total cool & <= 20 total heat cap) under 4-tier Redline elasticity while staying strictly below kill-vent
    const coolingFins = FIELD_TUNINGS.find((t) => t.effect.kind === 'cooling_capacity')!;
    expect(coolingFins.maxStacks, 'cooling_capacity tuning must explicitly specify maxStacks').toBeDefined();
    if (coolingFins.effect.kind === 'cooling_capacity') {
      const stacks = coolingFins.maxStacks!;
      expect(coolingFins.effect.coolRateBonusRatio * stacks).toBeLessThanOrEqual(0.09 + 1e-9);
      expect(coolingFins.effect.heatCapacityBonus * stacks).toBeLessThanOrEqual(20);
    }
    const uncappedCooling = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) => {
        if (t.effect.kind !== 'cooling_capacity') return t;
        return {
          id: t.id,
          name: t.name,
          summary: t.summary,
          ...(t.minTide !== undefined ? { minTide: t.minTide } : {}),
          effect: { kind: 'cooling_capacity' as const, coolRateBonusRatio: 0.012, heatCapacityBonus: 2 },
        };
      }),
    };
    expect(
      validateGameData(uncappedCooling).errors.some((e) => e.includes('cooling_capacity') && e.includes('0.090')),
      'validator must treat omitted maxStacks as full tuning-tide count (9) and reject uncapped cooling_capacity',
    ).toBe(true);
    const bloatedCoolRate = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.effect.kind === 'cooling_capacity'
          ? { ...t, effect: { kind: 'cooling_capacity' as const, coolRateBonusRatio: 0.02, heatCapacityBonus: 1 } }
          : t,
      ),
    };
    expect(
      validateGameData(bloatedCoolRate).errors.some((e) => e.includes('cooling_capacity') && e.includes('0.090')),
      'validator must reject bloated cooling_capacity coolRateBonusRatio',
    ).toBe(true);
    const bloatedHeatCap = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.effect.kind === 'cooling_capacity'
          ? { ...t, effect: { kind: 'cooling_capacity' as const, coolRateBonusRatio: 0.017, heatCapacityBonus: 5 } }
          : t,
      ),
    };
    expect(
      validateGameData(bloatedHeatCap).errors.some((e) => e.includes('cooling_capacity') && e.includes('<= 20')),
      'validator must reject bloated cooling_capacity heatCapacityBonus',
    ).toBe(true);

    // 2. [C1-3] hull_repair instant heal must be >= 2.0x hull_plating instant heal so bulkhead-brace does not dominate hull-patch
    const hullPatch = FIELD_TUNINGS.find((t) => t.effect.kind === 'hull_repair')!;
    const bulkhead = FIELD_TUNINGS.find((t) => t.effect.kind === 'hull_plating')!;
    if (hullPatch.effect.kind === 'hull_repair' && bulkhead.effect.kind === 'hull_plating') {
      expect(hullPatch.effect.instantRepair).toBeGreaterThanOrEqual(bulkhead.effect.instantRepair * 2.0);
    }
    const weakRepairMargin = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.effect.kind === 'hull_plating'
          ? { ...t, effect: { kind: 'hull_plating' as const, maxHpBonus: 9, instantRepair: 6 } }
          : t,
      ),
    };
    expect(
      validateGameData(weakRepairMargin).errors.some((e) => e.includes('hull_plating') && e.includes('2.0x')),
      'validator must reject hull_plating instantRepair exceeding 0.5x hull_repair',
    ).toBe(true);

    // 3. [C3-3 / Commit 6T R68-1] ballistics-trifurcate-prism keeps pierceDelta >= -2 (retaining >= 4 pierce per beam on pierce-6 ridgebreaker/ashlance so ashlance still ramps 4 layers while capping multi-hit volley 3x4x0.42=5.04 <= 6.00)
    const triCard = UPGRADE_CARDS.find((c) => c.id === 'ballistics-trifurcate-prism')!;
    const triEff = triCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'split_projectile' }>;
    expect(triEff.pierceDelta).toBeGreaterThanOrEqual(-2);
    for (const tid of ['ridgebreaker', 'ashlance'] as const) {
      const t = TURRETS.find((turret) => turret.id === tid)!;
      expect(t.stats.pierce + triEff.pierceDelta).toBeGreaterThanOrEqual(4);
    }

    // 4. [C2-1 / C4-S4] tide_rush_wager must have breach multiplier >= 1.25 (survives Math.round on 2/3/4 dmg enemies in src/sim/)
    const surgeCard = UPGRADE_CARDS.find((c) => c.id === 'tide-blood-surge')!;
    const surgeEff = surgeCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'tide_rush_wager' }>;
    expect(surgeEff.breachDamageTakenMultiplier).toBeGreaterThanOrEqual(1.25);

    // 5. [C4-3 / C4-4] Copy parity for ablative-plates overheat self-burn timer reset & reactive-counterbarrage nearest-enemy fallback
    const aegisCard = UPGRADE_CARDS.find((c) => c.id === 'survival-ablative-plates')!;
    expect(aegisCard.ruleHook.ruleChangeSummary).toContain('过热自灼同样重置计时');
    const counterCard = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
    expect(counterCard.ruleHook.ruleChangeSummary).toContain('最近灰者');
  });

  it('[R10-Audit] closes overheat-blast lock trap, kill-vent tuning domination, cold-bore redline floor, pooled tuning/wager/ricochet caps, and aegis barrage telegraph loophole', () => {
    // 1. [P0-1] overheat_blast total silence (overheatLockSec + extraLockSec) on every eligible turret must stay < ROAD_LENGTH / maxSprinterSpeed (8.06s)
    const maxSprinterSpeed = Math.max(...ASHLINGS.filter((a) => a.archetype === 'sprinter').map((a) => a.speed));
    const sprinterTraverseSec = 1000 / maxSprinterSpeed;
    const blastCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast')!;
    const blastEff = blastCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'overheat_blast' }>;
    const blastExcluded = new Set(blastCard.draftPolicy.excludedTurrets ?? []);
    for (const turret of TURRETS) {
      if (blastExcluded.has(turret.id)) continue;
      expect(
        turret.stats.overheatLockSec + blastEff.extraLockSec,
        `${turret.id} overheat_blast silence must be < sprinter traverse (${sprinterTraverseSec.toFixed(2)}s)`,
      ).toBeLessThan(sprinterTraverseSec);
    }
    const unexcludedBlast = {
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-overheat-blast'
          ? { ...c, draftPolicy: { ...c.draftPolicy, excludedTurrets: [] } }
          : c,
      ),
    };
    expect(
      validateGameData(unexcludedBlast).errors.some((e) => e.includes('overheat_blast') && e.includes('sprinter')),
      'validator must reject overheat_blast on long-lock turrets exceeding sprinter traversal time',
    ).toBe(true);

    // 2. [P0-2] kill_heat_vent capped cooling must strictly beat max-stacked cooling_capacity tunings on every eligible turret
    const coolingFins = FIELD_TUNINGS.find((t) => t.effect.kind === 'cooling_capacity')!;
    const maxCoolTuningRatio =
      coolingFins.effect.kind === 'cooling_capacity'
        ? coolingFins.effect.coolRateBonusRatio * (coolingFins.maxStacks ?? 9)
        : 0;
    const kvCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
    const kvEff = kvCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'kill_heat_vent' }>;
    for (const turret of TURRETS) {
      const kvMax = turret.stats.coolPerSec * kvEff.passiveCoolMultiplier + (kvEff.maxHeatRefundPerSec ?? 0);
      const tuningMax = turret.stats.coolPerSec * (1 + maxCoolTuningRatio);
      expect(
        kvMax,
        `${turret.id} kill_heat_vent cap (${kvMax.toFixed(2)}) must strictly exceed max-stacked cooling_fins (${tuningMax.toFixed(2)})`,
      ).toBeGreaterThan(tuningMax);
    }
    const tuningDominatedKv = {
      ...cloneBundle(),
      tunings: [...FIELD_TUNINGS],
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-kill-vent'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [{ ...kvEff, passiveCoolMultiplier: 0.56, maxHeatRefundPerSec: 10.9 }],
              },
            }
          : c,
      ),
    };
    expect(
      validateGameData(tuningDominatedKv).errors.some((e) => e.includes('kill_heat_vent') && e.includes('cooling_capacity')),
      'validator must reject kill_heat_vent dominated by max-stacked cooling_capacity tunings',
    ).toBe(true);

    // 3. [R12 C1-1] cold_bore_burst sustained cold efficiency must reward cold tap (>= 1.25) yet stay <= 1.38 (< 1.45x Redline) so Tier-0 cold-tap cannot obsolete Redline
    const coldCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    const coldEff = coldCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'cold_bore_burst' }>;
    expect(
      coldEff.coldDamageMultiplier * coldEff.passiveCoolMultiplier,
      'cold_bore_burst cold sustained DPS must stay >= 1.25 for cold-tap payoff',
    ).toBeGreaterThanOrEqual(1.25);
    expect(
      coldEff.coldDamageMultiplier * coldEff.passiveCoolMultiplier,
      'cold_bore_burst cold sustained DPS must stay <= 1.38 (< 1.45x built-in redline)',
    ).toBeLessThanOrEqual(1.38 + 1e-9);

    // 4. [P1-2] Pooled stacked tuning caps & fire_cadence net-heat guard
    const netHeatBypassFeed = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.effect.kind === 'fire_cadence'
          ? { ...t, maxStacks: 5, effect: { kind: 'fire_cadence' as const, fireRateBonusRatio: 0.01, heatPerShotMultiplier: 0.85 } }
          : t,
      ),
    };
    expect(
      validateGameData(netHeatBypassFeed).errors.some((e) => e.includes('fire_cadence') || e.includes('gross')),
      'validator must reject fire_cadence heatPerShotMultiplier stacking that violates net-heat ceiling',
    ).toBe(true);

    // Split fire_cadence tunings (pure fire-rate tuning must NOT mask a heat-reducing tuning in [H6] minGrossHeatFactor)
    const splitFeedBypass = {
      ...cloneBundle(),
      tunings: [
        ...FIELD_TUNINGS.filter((t) => t.effect.kind !== 'fire_cadence'),
        {
          id: 'tuning-feed-cool',
          name: '低温供弹',
          summary: '微量提速并降低单发产热',
          maxStacks: 5,
          effect: { kind: 'fire_cadence' as const, fireRateBonusRatio: 0.001, heatPerShotMultiplier: 0.988 },
        },
        {
          id: 'tuning-feed-fast',
          name: '高速供弹',
          summary: '提高自动开火射速',
          maxStacks: 5,
          effect: { kind: 'fire_cadence' as const, fireRateBonusRatio: 0.015 },
        },
      ],
    };
    expect(
      validateGameData(splitFeedBypass).errors.some((e) => e.includes('kill_heat_vent') && e.includes('gross')),
      'validator must reject split fire_cadence tunings where a pure fire-rate tuning masks a heat-reducing tuning',
    ).toBe(true);

    const smuggledSplitFeedBypass = {
      ...cloneBundle(),
      tunings: [
        ...FIELD_TUNINGS.filter((t) => t.effect.kind !== 'fire_cadence'),
        {
          id: 'tuning-feed-cool',
          name: '低温供弹',
          summary: '微量提速并降低单发产热',
          maxStacks: 5,
          effect: { kind: 'fire_cadence' as const, fireRateBonusRatio: 0.001, heatPerShotMultiplier: 0.988 },
        },
        {
          id: 'tuning-feed-fast-smuggled',
          name: '伪低温高速供弹',
          summary: '高速供弹夹带微量降热',
          maxStacks: 5,
          effect: { kind: 'fire_cadence' as const, fireRateBonusRatio: 0.015, heatPerShotMultiplier: 0.9999 },
        },
      ],
    };
    expect(
      validateGameData(smuggledSplitFeedBypass).errors.some((e) => e.includes('kill_heat_vent') && e.includes('gross')),
      'validator must reject split fire_cadence tunings even when the fast tuning smuggles heatPerShotMultiplier=0.9999',
    ).toBe(true);

    const uncappedBarrel = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) => {
        if (t.effect.kind !== 'barrel_damage') return t;
        return {
          id: t.id,
          name: t.name,
          summary: t.summary,
          ...(t.minTide !== undefined ? { minTide: t.minTide } : {}),
          effect: { kind: 'barrel_damage' as const, damageBonusRatio: 0.05 },
        };
      }),
    };
    expect(
      validateGameData(uncappedBarrel).errors.some((e) => e.includes('barrel_damage')),
      'validator must reject bloated stacked barrel_damage tuning',
    ).toBe(true);

    const earlyArmorPen = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.effect.kind === 'armor_penetration' ? { ...t, minTide: 1 } : t,
      ),
    };
    expect(
      validateGameData(earlyArmorPen).errors.some((e) => e.includes('armor_penetration') && e.includes('minTide')),
      'validator must reject armor_penetration tuning offered before earliest armored tide',
    ).toBe(true);

    const splitCooling = {
      ...cloneBundle(),
      tunings: [
        ...FIELD_TUNINGS,
        {
          id: 'tuning-cooling-fins-clone',
          name: '副散热片',
          summary: '额外散热扩容',
          maxStacks: 5,
          effect: { kind: 'cooling_capacity' as const, coolRateBonusRatio: 0.012, heatCapacityBonus: 1 },
        },
      ],
    };
    expect(
      validateGameData(splitCooling).errors.some((e) => e.includes('cooling_capacity') && e.includes('pooled')),
      'validator must reject pooled cooling_capacity tunings exceeding 0.045 / 6 cap',
    ).toBe(true);

    // 5. [P1-3] tide_rush_wager & ricochet_on_hit validator ceilings
    const weakBreachWager = {
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'tide-blood-surge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [
                  {
                    ...(c.ruleHook.effects[0] as Extract<CardEffect, { kind: 'tide_rush_wager' }>),
                    breachDamageTakenMultiplier: 1.12,
                  },
                ],
              },
            }
          : c,
      ),
    };
    expect(
      validateGameData(weakBreachWager).errors.some((e) => e.includes('tide_rush_wager') && e.includes('breachDamageTakenMultiplier')),
      'validator must reject tide_rush_wager breachDamageTakenMultiplier < 1.25',
    ).toBe(true);

    const bloatedWager = {
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'tide-blood-surge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [
                  {
                    ...(c.ruleHook.effects[0] as Extract<CardEffect, { kind: 'tide_rush_wager' }>),
                    cleanClearNextTideDamageBonus: 0.5,
                  },
                ],
              },
            }
          : c,
      ),
    };
    expect(
      validateGameData(bloatedWager).errors.some((e) => e.includes('tide_rush_wager') && e.includes('cleanClearNextTideDamageBonus')),
      'validator must reject tide_rush_wager cleanClearNextTideDamageBonus > 0.35',
    ).toBe(true);

    const bloatedRico = {
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-ricochet-edge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [
                  {
                    ...(c.ruleHook.effects[0] as Extract<CardEffect, { kind: 'ricochet_on_hit' }>),
                    directDamageMultiplier: 0.72,
                    bouncedDamageMultiplier: 1.04,
                  },
                ],
              },
            }
          : c,
      ),
    };
    expect(
      validateGameData(bloatedRico).errors.some((e) => e.includes('ricochet_on_hit') && e.includes('1.55')),
      'validator must reject ricochet_on_hit total bounce multiplier > 1.55',
    ).toBe(true);

    // 6. [P1-4a] regenerating_aegis_plate must exceed ranged_barrage intervalSec + telegraphSec (5.2 + 0.95 = 6.15s)
    const telegraphLoophole = {
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'survival-ablative-plates'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [{ kind: 'regenerating_aegis_plate' as const, rechargeSec: 5.5, maxHpMultiplier: 0.9 }],
              },
            }
          : c,
      ),
    };
    expect(
      validateGameData(telegraphLoophole).errors.some((e) => e.includes('infinite invincibility')),
      'validator must include ranged_barrage telegraphSec (5.2 + 0.95 = 6.15s) and reject 5.5s aegis',
    ).toBe(true);
  });

  it('[R11-Audit] closes all 12+ anti-stat-stick validator blind spots, hull_repair cap, sniper-horizon uniform-road EV ceiling, and ricochet <= 1.62', () => {
    const withMutatedCard = (cardId: string, mutate: (c: UpgradeCardDef) => UpgradeCardDef) => ({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) => (c.id === cardId ? mutate(c) : c)),
    });

    // 1. [C1-2] 14 live anti-stat-stick bypass payloads MUST all fail validateGameData
    const statStickCases: ReadonlyArray<{ label: string; bundle: ReturnType<typeof cloneBundle> }> = [
      {
        label: 'mutual_fragility_pact 1.01 rounding bypass & 0.01 hp floor',
        bundle: withMutatedCard('tide-glass-bounty', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'mutual_fragility_pact', enemyHpMultiplier: 0.01, incomingDamageMultiplier: 1.01, enemySpeedMultiplier: 1.01 }],
          },
        })),
      },
      {
        label: 'split_projectile 3x * 0.99 = 2.97x pure DPS + 0 deg + +10 pierce',
        bundle: withMutatedCard('ballistics-trifurcate-prism', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'split_projectile', countMultiplier: 3, spreadAddDeg: 0, damageMultiplier: 0.99, pierceDelta: 10, blastRadiusMultiplier: 1 }],
          },
        })),
      },
      {
        label: 'long_range_acceleration near=10/0.99 far=20/5.0 stat-stick',
        bundle: withMutatedCard('ballistics-sniper-horizon', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'long_range_acceleration', nearThreshold: 10, nearDamageMultiplier: 0.99, farThreshold: 20, farDamageMultiplier: 5.0, farCritChanceBonus: 1.0 }],
          },
        })),
      },
      {
        label: 'long_range_acceleration old 1.16x uniform-road EV stat-stick',
        bundle: withMutatedCard('ballistics-sniper-horizon', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'long_range_acceleration', nearThreshold: 260, nearDamageMultiplier: 0.8, farThreshold: 560, farDamageMultiplier: 1.36, farCritChanceBonus: 0.14 }],
          },
        })),
      },
      {
        label: 'overheat_blast 99999 dmg / 0.001s lock / no heat tax',
        bundle: withMutatedCard('chassis-overheat-blast', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'overheat_blast', damage: 99999, radius: 1000, knockback: 140, armorShred: 0.65, extraLockSec: 0.001 }],
          },
        })),
      },
      {
        label: 'missing_hp_overdrive 5.0 fireRate / 0 heat / 0.999 repair',
        bundle: withMutatedCard('survival-redline-adrenaline', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'missing_hp_overdrive', fireRatePer10PctMissing: 5.0, heatPerShotPer10PctMissing: 0, tideRepairMultiplier: 0.999 }],
          },
        })),
      },
      {
        label: 'armor_break_salvage_surge 9999 heal / 1.0 strip / 999 radius',
        bundle: withMutatedCard('tide-armor-salvage-bounty', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'armor_break_salvage_surge', extraArmoredPerTide: 1, minExtraTide: 5, pulseRadius: 999, nearbyShieldStripRatio: 1.0, hullHealOnBreak: 9999 }],
          },
        })),
      },
      {
        label: 'corpse_shrapnel_burst 1.0 maxHp / 1000 radius / 0.999 healthy mult',
        bundle: withMutatedCard('ballistics-shrapnel-deathburst', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'corpse_shrapnel_burst', radius: 1000, maxHpDamageRatio: 1.0, armorShred: 0.25, healthyTargetThreshold: 0.6, healthyTargetDamageMultiplier: 0.999 }],
          },
        })),
      },
      {
        label: 'impact_snare_anchor 0.01 slow / 999s / 0.999 direct mult',
        bundle: withMutatedCard('ballistics-gravity-tether', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'impact_snare_anchor', slowSpeedMultiplier: 0.01, durationSec: 999, knockbackMultiplier: 0, directDamageMultiplier: 0.999 }],
          },
        })),
      },
      {
        label: 'manual_vent_barrier 9999 grant / 0.001 self-dmg',
        bundle: withMutatedCard('survival-emergency-purge-shield', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'manual_vent_barrier', minPeakHeat: 55, coolTargetHeat: 48, barrierGrant: 9999, maxBarrier: 9999, maxGrantsPerTide: 1, overheatSelfDamage: 0.001 }],
          },
        })),
      },
      {
        label: 'regenerating_aegis_plate 0.9999 maxHpMultiplier (trivial downside)',
        bundle: withMutatedCard('survival-ablative-plates', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'regenerating_aegis_plate', rechargeSec: 8.5, maxHpMultiplier: 0.9999 }],
          },
        })),
      },
      {
        label: 'corridor_chokepoint_compression 0.25 width / 1.0001 hp',
        bundle: withMutatedCard('tide-narrow-choke', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'corridor_chokepoint_compression', spawnWidthMultiplier: 0.25, enemyHpMultiplier: 1.0001 }],
          },
        })),
      },
      {
        label: 'splitter_frenzy_harvest 1.0 critChance / 50 critMult per stack',
        bundle: withMutatedCard('tide-split-harvest', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'splitter_frenzy_harvest', extraOffspringPerSplit: 1, extraSplittersPerTide: 2, minExtraTide: 3, critChancePerOffspringKill: 1.0, critMultPerOffspringKill: 50, maxStacksPerTide: 12 }],
          },
        })),
      },
      {
        label: 'hit_triggered_counter_salvo 20 shots / 0.01s cd / 0.001s stagger',
        bundle: withMutatedCard('survival-reactive-counterbarrage', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'hit_triggered_counter_salvo', counterShots: 20, heatRefundOnHit: 2, fireStaggerSec: 0.001, counterCooldownSec: 0.01, counterDamageMultiplier: 0.68 }],
          },
        })),
      },
      {
        label: 'ricochet_on_hit 10000 searchRadius & old 1.70 combined multiplier > 1.62',
        bundle: withMutatedCard('ballistics-ricochet-edge', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ kind: 'ricochet_on_hit', bounces: 1, searchRadius: 10000, directDamageMultiplier: 0.68, bouncedDamageMultiplier: 1.02 }],
          },
        })),
      },
    ];
    for (const sc of statStickCases) {
      expect(validateGameData(sc.bundle).ok, `validator must reject stat-stick bypass: ${sc.label}`).toBe(false);
    }

    // 2. [C1-3] hull_repair tuning must enforce instantRepair <= 12 cap
    const bloatedHullRepair = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.effect.kind === 'hull_repair'
          ? { ...t, effect: { kind: 'hull_repair' as const, instantRepair: 15 } }
          : t,
      ),
    };
    expect(
      validateGameData(bloatedHullRepair).errors.some((e) => e.includes('hull_repair') && e.includes('12')),
      'validator must reject bloated hull_repair instantRepair > 12',
    ).toBe(true);

    // 3. [C2-1 / C3-3 / C3-4] Canonical R11 rebalance invariants
    const ricoEff = UPGRADE_CARDS.find((c) => c.id === 'ballistics-ricochet-edge')!.ruleHook.effects[0] as Extract<CardEffect, { kind: 'ricochet_on_hit' }>;
    expect(ricoEff.directDamageMultiplier + ricoEff.bouncedDamageMultiplier).toBeLessThanOrEqual(1.62 + 1e-9);
    const redlineEff = UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!.ruleHook.effects[0] as Extract<CardEffect, { kind: 'missing_hp_overdrive' }>;
    // R13 [P0-1.1] proved 0.16/0.02 broke real src/sim Tier-0 (0.45x heat) + Redline (+40%-+64.5% zero-overheat DPS); require coupled heat/FR tax >= 0.45x
    expect(redlineEff.heatPerShotPer10PctMissing).toBeGreaterThanOrEqual(redlineEff.fireRatePer10PctMissing * 0.45 - 1e-9);
    expect(redlineEff.heatPerShotPer10PctMissing).toBeLessThanOrEqual(0.1 + 1e-9);
    const splitCard = UPGRADE_CARDS.find((c) => c.id === 'tide-split-harvest')!;
    expect(splitCard.draftPolicy.excludedTurrets).toContain('mawbore');
  });

  it('[R12-Audit & Commit 4B] closes 15 validator bypasses, validates expansion cards/ashlings, enforces R12 card invariants & CODEX 4-Tidebringer parity', () => {
    const withMutatedCard = (cardId: string, mutate: (c: UpgradeCardDef) => UpgradeCardDef) => ({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) => (c.id === cardId ? mutate(c) : c)),
    });

    // 1. [R12 C1-1 / C1-2 / C1-3] All 15 empirically discovered validator bypass payloads MUST fail validateGameData
    const r12BypassCases: ReadonlyArray<{ label: string; bundle: GameDataBundle }> = [
      {
        label: 'charge_release_cadence 2.0/1.001 sustained DPS + 50 pierce + 50x KB bypass',
        bundle: withMutatedCard('chassis-charge-capacitor', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'charge_release_cadence',
                fireRateMultiplier: 0.5,
                damageMultiplier: 2.0,
                pierceBonus: 50,
                knockbackMultiplier: 50,
                heatPerShotMultiplier: 1.001,
              },
            ],
          },
        })),
      },
      {
        label: 'charge_release_cadence 1.58/1.58 = 1.000 zero heat-efficiency tax bypass',
        bundle: withMutatedCard('chassis-charge-capacitor', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'charge_release_cadence',
                fireRateMultiplier: 0.62,
                damageMultiplier: 1.58,
                pierceBonus: 1,
                knockbackMultiplier: 1.6,
                heatPerShotMultiplier: 1.58,
              },
            ],
          },
        })),
      },
      {
        label: 'cold_bore_burst 10x cold spike + 1.0 shred + 0.9999 cool bypass',
        bundle: withMutatedCard('chassis-cold-bore-chamber', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'cold_bore_burst',
                coldThreshold: 9.8,
                coldDamageMultiplier: 10.0,
                coldArmorShredBonus: 1.0,
                hotThreshold: 10,
                hotDamageMultiplier: 0.01,
                passiveCoolMultiplier: 0.9999,
              },
            ],
          },
        })),
      },
      {
        label: 'cold_bore_burst 1.51 * 0.97 = 1.4647 > 1.45 Redline-obsoleting stat-stick',
        bundle: withMutatedCard('chassis-cold-bore-chamber', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'cold_bore_burst',
                coldThreshold: 25,
                coldDamageMultiplier: 1.51,
                coldArmorShredBonus: 0.3,
                hotThreshold: 52,
                hotDamageMultiplier: 0.73,
                passiveCoolMultiplier: 0.97,
              },
            ],
          },
        })),
      },
      {
        label: 'tide_rush_wager 0.1x spawnRate slow-down + 1.0 armor shred bypass',
        bundle: withMutatedCard('tide-blood-surge', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'tide_rush_wager',
                spawnRateMultiplier: 0.1,
                enemySpeedMultiplier: 1.0001,
                breachDamageTakenMultiplier: 1.25,
                cleanClearMaxHullLossRatio: 0.25,
                cleanClearNextTideArmorShredBonus: 1.0,
                cleanClearNextTideDamageBonus: 0.35,
                cleanClearExtraDraftChoices: 2,
              },
            ],
          },
        })),
      },
      {
        label: 'split_projectile fractional 2.5 rounding to 3x*0.60=1.80x + 10x blastRadius bypass',
        bundle: withMutatedCard('ballistics-trifurcate-prism', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'split_projectile',
                countMultiplier: 2.5,
                spreadAddDeg: 10,
                damageMultiplier: 0.6,
                pierceDelta: 0,
                blastRadiusMultiplier: 10,
              },
            ],
          },
        })),
      },
      {
        label: 'hold_fire_field_repair 1ms delay / 1000/s heal / 0.9999 tideRepair bypass',
        bundle: withMutatedCard('survival-recoil-bulwark', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'hold_fire_field_repair',
                holdDelaySec: 0.001,
                repairPerSec: 1000,
                tideRepairMultiplier: 0.9999,
                maxRepairPerTide: 39.9,
              },
            ],
          },
        })),
      },
      {
        label: 'manual_vent_barrier 1.0->0.9 trivial heat span bypass',
        bundle: withMutatedCard('survival-emergency-purge-shield', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'manual_vent_barrier',
                minPeakHeat: 1.0,
                coolTargetHeat: 0.9,
                barrierGrant: 30,
                maxBarrier: 45,
                overheatSelfDamage: 4,
                maxGrantsPerTide: 3,
              },
            ],
          },
        })),
      },
      {
        label: 'alternating_salvo_polarity 10x/50x KB + 1.0 shred + 0.9999 even shred bypass',
        bundle: withMutatedCard('chassis-alternating-barrels', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'alternating_salvo_polarity',
                oddDamageMultiplier: 0.99,
                oddArmorShredBonus: 1.0,
                oddKnockbackMultiplier: 10,
                evenDamageMultiplier: 1.01,
                evenKnockbackMultiplier: 50,
                evenArmorShredMultiplier: 0.9999,
              },
            ],
          },
        })),
      },
      {
        label: 'long_range_acceleration 300/301 wall-cliff 0.01 nearDamage EV gaming bypass',
        bundle: withMutatedCard('ballistics-sniper-horizon', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'long_range_acceleration',
                nearThreshold: 300,
                nearDamageMultiplier: 0.01,
                farThreshold: 301,
                farDamageMultiplier: 1.36,
                farCritChanceBonus: 0.15,
              },
            ],
          },
        })),
      },
      {
        label: 'armor_break_salvage_surge minExtraTide=20 hides extra armored spawns T5-T19',
        bundle: withMutatedCard('tide-armor-salvage-bounty', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'armor_break_salvage_surge',
                extraArmoredPerTide: 1,
                minExtraTide: 20,
                pulseRadius: 140,
                nearbyShieldStripRatio: 0.35,
                hullHealOnBreak: 3,
              },
            ],
          },
        })),
      },
      {
        label: 'splitter_frenzy_harvest minExtraTide=20 hides extra splitters T3-T19',
        bundle: withMutatedCard('tide-split-harvest', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'splitter_frenzy_harvest',
                extraOffspringPerSplit: 1,
                extraSplittersPerTide: 1,
                minExtraTide: 20,
                critChancePerOffspringKill: 0.02,
                critMultPerOffspringKill: 0.04,
                maxStacksPerTide: 12,
              },
            ],
          },
        })),
      },
      {
        label: 'corpse_shrapnel_burst healthyTargetThreshold=0.9999 1-bullet tax bypass',
        bundle: withMutatedCard('ballistics-shrapnel-deathburst', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'corpse_shrapnel_burst',
                radius: 29,
                maxHpDamageRatio: 0.08,
                armorShred: 0.25,
                healthyTargetThreshold: 0.9999,
                healthyTargetDamageMultiplier: 0.8,
              },
            ],
          },
        })),
      },
      {
        label: 'impact_snare_anchor knockbackMultiplier=0.999 trivial KB tax bypass',
        bundle: withMutatedCard('ballistics-gravity-tether', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'impact_snare_anchor',
                slowSpeedMultiplier: 0.44,
                durationSec: 3.6,
                knockbackMultiplier: 0.999,
                directDamageMultiplier: 0.96,
              },
            ],
          },
        })),
      },
      {
        label: 'kill_heat_vent passiveCoolMultiplier=0.9999 trivial cool tax bypass',
        bundle: withMutatedCard('chassis-kill-vent', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'kill_heat_vent',
                heatRefund: 2.0,
                maxHeatRefundPerSec: 2.0,
                overheatLockCutSec: 0.14,
                maxLockCutRatio: 0.5,
                passiveCoolMultiplier: 0.9999,
              },
            ],
          },
        })),
      },
      {
        label: 'overheat_blast knockback=10000 full-highway pushback bypass',
        bundle: withMutatedCard('chassis-overheat-blast', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'overheat_blast',
                damage: 255,
                radius: 270,
                knockback: 10000,
                armorShred: 0.65,
                extraLockSec: 0.55,
                heatPerShotMultiplier: 1.04,
              },
            ],
          },
        })),
      },
      {
        label: 'hit_triggered_counter_salvo heatRefundOnHit=100 full heat-wipe bypass',
        bundle: withMutatedCard('survival-reactive-counterbarrage', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'hit_triggered_counter_salvo',
                counterShots: 1,
                heatRefundOnHit: 100,
                fireStaggerSec: 0.55,
                counterCooldownSec: 0.7,
                counterDamageMultiplier: 0.68,
              },
            ],
          },
        })),
      },
    ];
    for (const rc of r12BypassCases) {
      expect(validateGameData(rc.bundle).ok, `R12 validator must reject bypass: ${rc.label}`).toBe(false);
    }

    // 2. [Commit 4B] Full expansion bundle (Batch 1 10 cards + 2 expansion ashlings) passes with 0 errors and surfaces live balance/synergy warnings
    const fullBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
    };
    const fullResult = validateGameData(fullBundle);
    expect(fullResult.ok, `live expansion bundle errors: ${fullResult.errors.join('; ')}`).toBe(true);
    // Synthetic warning regression checks (decoupled from live cardsExpansion.ts once @tide-cards resolves each warning)
    const badSynergyMeta: typeof CARD_VISUAL_META_BY_ID = {
      ...CARD_VISUAL_META_BY_ID,
      'chassis-charge-capacitor': {
        ...CARD_VISUAL_META_BY_ID['chassis-charge-capacitor']!,
        synergyPartnerIds: ['ballistics-skewer-rupture'],
      },
      'ballistics-trifurcate-prism': {
        ...CARD_VISUAL_META_BY_ID['ballistics-trifurcate-prism']!,
        synergyPartnerIds: ['tide-narrow-choke'],
      },
    };
    const badSynRes = validateGameData({ ...fullBundle, cardVisualMeta: badSynergyMeta });
    expect(
      badSynRes.warnings.some((w) => w.includes('chassis-charge-capacitor') && w.includes('ballistics-skewer-rupture')),
      'must warn on zero-shared-turret synergyPartnerIds edge',
    ).toBe(true);
    expect(
      badSynRes.warnings.some((w) => w.includes('ballistics-trifurcate-prism') && w.includes('tide-narrow-choke')),
      'must warn on same-exclusiveGroup synergyPartnerIds edge',
    ).toBe(true);
    const badGovRes = validateGameData({
      ...fullBundle,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-redline-governor' ? { ...c, draftPolicy: { ...c.draftPolicy, excludedTurrets: [] } } : c,
      ),
    });
    expect(
      badGovRes.warnings.some((w) => w.includes('chassis-redline-governor') && w.includes('cinderlob')),
      'must warn on #22 cinderlob redline-band overflow when cinderlob is not excluded',
    ).toBe(true);

    // 3. [Commit 4B] Expansion card & ashling hard ERROR guards must reject broken payloads
    const collidingExpCard: ExpansionUpgradeCardDef = {
      ...EXPANSION_UPGRADE_CARDS[0]!,
      id: UPGRADE_CARDS[0]!.id,
    };
    expect(
      validateGameData({
        ...fullBundle,
        expansionCards: [collidingExpCard, ...EXPANSION_UPGRADE_CARDS.slice(1)],
      }).ok,
      'must reject expansion card colliding with canonical base card ID',
    ).toBe(false);

    const noDownsideGearshift: ExpansionUpgradeCardDef = {
      ...EXPANSION_UPGRADE_CARDS[0]!,
      ruleHook: {
        ...EXPANSION_UPGRADE_CARDS[0]!.ruleHook,
        effects: [
          {
            ...(EXPANSION_UPGRADE_CARDS[0]!.ruleHook.effects[0] as Extract<
              ExpansionUpgradeCardDef['ruleHook']['effects'][number],
              { kind: 'throttle_gearshift_surge' }
            >),
            staleTierHeatMultiplier: 0.9,
          },
        ],
      },
    };
    expect(
      validateGameData({
        ...fullBundle,
        expansionCards: [noDownsideGearshift, ...EXPANSION_UPGRADE_CARDS.slice(1)],
      }).ok,
      'must reject expansion card with missing downside',
    ).toBe(false);

    const forbiddenTermExpCard: ExpansionUpgradeCardDef = {
      ...EXPANSION_UPGRADE_CARDS[0]!,
      oneLiner: '打僵尸波次必胜',
    };
    expect(
      validateGameData({
        ...fullBundle,
        expansionCards: [forbiddenTermExpCard, ...EXPANSION_UPGRADE_CARDS.slice(1)],
      }).ok,
      'must reject forbidden clone terms in expansion card copy',
    ).toBe(false);

    const badBankshotElig: ExpansionUpgradeCardDef = {
      ...EXPANSION_UPGRADE_CARDS.find((c) => c.id === 'ballistics-guardrail-bankshot')!,
      draftPolicy: {
        ...EXPANSION_UPGRADE_CARDS.find((c) => c.id === 'ballistics-guardrail-bankshot')!.draftPolicy,
        excludedTurrets: ['tidereel'],
      },
    };
    expect(
      validateGameData({
        ...fullBundle,
        expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => (c.id === badBankshotElig.id ? badBankshotElig : c)),
      }).ok,
      'must reject guardrail_bankshot_ricochet allowing delayed_mortar',
    ).toBe(false);

    const unreachableExpAsh: ExpansionAshlingDef = {
      ...EXPANSION_ASHLINGS[1]!,
      attackRange: 760,
    };
    expect(
      validateGameData({
        ...fullBundle,
        expansionAshlings: [EXPANSION_ASHLINGS[0]!, unreachableExpAsh],
      }).ok,
      'must reject expansion ashling whose 2D worst-case attackRange exceeds min turret range',
    ).toBe(false);

    const zeroShieldPierceBlock: ExpansionAshlingDef = {
      ...EXPANSION_ASHLINGS[0]!,
      shield: 0,
      shieldBlocksPierce: true,
    };
    expect(
      validateGameData({
        ...fullBundle,
        expansionAshlings: [zeroShieldPierceBlock, EXPANSION_ASHLINGS[1]!],
      }).ok,
      'must reject shieldBlocksPierce=true when shield <= 0',
    ).toBe(false);

    const badMetaSummary = {
      ...CARD_VISUAL_META_BY_ID,
      [UPGRADE_CARDS[0]!.id]: {
        ...CARD_VISUAL_META_BY_ID[UPGRADE_CARDS[0]!.id]!,
        cardSummary: '清僵尸波次',
      },
    };
    expect(
      validateGameData({ ...fullBundle, cardVisualMeta: badMetaSummary }).ok,
      'must reject forbidden clone terms in cardVisualMeta.cardSummary',
    ).toBe(false);

    const badMetaRarity = {
      ...CARD_VISUAL_META_BY_ID,
      [UPGRADE_CARDS[0]!.id]: {
        ...CARD_VISUAL_META_BY_ID[UPGRADE_CARDS[0]!.id]!,
        rarity: 'relic' as const,
      },
    };
    expect(
      validateGameData({ ...fullBundle, cardVisualMeta: badMetaRarity }).ok,
      'must reject base cardVisualMeta rarity mismatch',
    ).toBe(false);

    expect(
      validateGameData({
        ...fullBundle,
        expansionAshlings: [],
        ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
        expansionTideReplacements: undefined,
      }).ok,
      'must reject orphan ashlingDebutByTide when expansionAshlings is explicitly empty',
    ).toBe(false);

    expect(
      validateGameData({
        ...fullBundle,
        expansionTideReplacements: {
          ...EXPANSION_TIDE_REPLACEMENTS,
          6: {
            ...EXPANSION_TIDE_REPLACEMENTS[6]!,
            addGroups: [{ ashlingId: 'slag-aegis', count: 1, startDelaySec: 0.4, intervalSec: -1 }],
          },
        },
      }).ok,
      'must reject negative intervalSec in expansionTideReplacements even when count === 1',
    ).toBe(false);

    // 4. [R12 C1-1 / C1-2 / C2-2 / C3-1 / C3-3] Canonical R12 card rebalance invariants
    const coldEff = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!.ruleHook.effects[0] as Extract<
      CardEffect,
      { kind: 'cold_bore_burst' }
    >;
    expect(coldEff.coldDamageMultiplier * coldEff.passiveCoolMultiplier).toBeLessThanOrEqual(1.38 + 1e-9);
    expect(coldEff.passiveCoolMultiplier).toBeLessThanOrEqual(0.92 + 1e-9);

    const capEff = UPGRADE_CARDS.find((c) => c.id === 'chassis-charge-capacitor')!.ruleHook.effects[0] as Extract<
      CardEffect,
      { kind: 'charge_release_cadence' }
    >;
    expect(capEff.damageMultiplier / capEff.heatPerShotMultiplier).toBeLessThanOrEqual(0.98 + 1e-9);

    const blastEff = UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast')!.ruleHook.effects[0] as Extract<
      CardEffect,
      { kind: 'overheat_blast' }
    >;
    expect(blastEff.extraLockSec).toBeGreaterThanOrEqual(0.55 - 1e-9);
    // [R14 D-01 -> Commit 6U R69-2] 220 dmg / +0.90s lock on tidereel's real 25%-unlock 60Hz cycle (3.60s) brings AoE DPS down to 61.11 <= 64 while still 1-shotting slag-aegis 155 shield (0.78 DR -> 159.94 > 155; slag-carapace 0.62 DR -> 172.26 > 155)
    expect(blastEff.damage).toBeGreaterThanOrEqual(215);

    const kvEff = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!.ruleHook.effects[0] as Extract<
      CardEffect,
      { kind: 'kill_heat_vent' }
    >;
    expect(kvEff.maxHeatRefundPerSec).toBeDefined();
    // [C4-2 / Commit 5L] overheatLockCutSec is decoupled from killHeatRefundBudget and bounded by [0, 0.50] + maxLockCutRatio (50%)
    expect(kvEff.heatRefund).toBeLessThanOrEqual((kvEff.maxHeatRefundPerSec ?? 0) + 1e-9);
    expect(kvEff.overheatLockCutSec).toBeLessThanOrEqual(0.5 + 1e-9);
    expect(kvEff.maxLockCutRatio).toBeLessThanOrEqual(0.5 + 1e-9);
    expect(kvEff.heatRefund).toBeGreaterThanOrEqual(4.4 - 1e-9);

    const adrEff = UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!.ruleHook.effects[0] as Extract<
      CardEffect,
      { kind: 'missing_hp_overdrive' }
    >;
    // R13/R14 [D-07] coupled 4-tier Redline heat tax (0.08 / 0.13 = 0.615 ratio >= 0.45) & exact 50% integer-rounding repair
    expect(adrEff.heatPerShotPer10PctMissing).toBeGreaterThanOrEqual(adrEff.fireRatePer10PctMissing * 0.45 - 1e-9);
    expect(adrEff.tideRepairMultiplier).toBeLessThanOrEqual(0.65 + 1e-9);

    // 5. [R12 C4-4] docs/CODEX.md must stay 1:1 synced with all 4 TIDEBRINGERS IDs and exact baseHp
    const codexText = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    for (const tb of TIDEBRINGERS) {
      expect(codexText, `docs/CODEX.md missing Tidebringer ID ${tb.id}`).toContain(tb.id);
      expect(codexText, `docs/CODEX.md missing ${tb.id} baseHp ${tb.baseHp}`).toContain(`baseHp: ${tb.baseHp}`);
    }
  });

  it('[R13-Audit & Commit 4B] closes 14 base+expansion validator bypasses, enforces real 2D sniper EV & Tier-0 Redline bounds, tightens must-picks & CODEX copy', () => {
    const withMutatedCard = (cardId: string, mutate: (c: UpgradeCardDef) => UpgradeCardDef): GameDataBundle => ({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) => (c.id === cardId ? mutate(c) : c)),
    });
    const withMutatedExpansion = (
      cardId: string,
      mutate: (c: (typeof EXPANSION_UPGRADE_CARDS)[number]) => (typeof EXPANSION_UPGRADE_CARDS)[number],
    ): GameDataBundle => ({
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => (c.id === cardId ? mutate(c) : c)),
    });

    // 1. [R13 P1-1.3] All 14 empirically verified bypass payloads (9 base + 5 expansion) MUST fail validateGameData
    const r13BypassCases: ReadonlyArray<{ label: string; bundle: GameDataBundle }> = [
      {
        label: 'missing_hp_overdrive 0.25 FR / 0.005 heat Tier-0 Redline steamroll bypass',
        bundle: withMutatedCard('survival-redline-adrenaline', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'missing_hp_overdrive',
                fireRatePer10PctMissing: 0.25,
                heatPerShotPer10PctMissing: 0.005,
                tideRepairMultiplier: 0.65,
              },
            ],
          },
        })),
      },
      {
        label: 'tide_rush_wager 1.0001 epsilon tempo + 25% hull loss forgiveness bypass',
        bundle: withMutatedCard('tide-blood-surge', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'tide_rush_wager',
                spawnRateMultiplier: 1.0001,
                enemySpeedMultiplier: 1.0,
                breachDamageTakenMultiplier: 1.25,
                cleanClearMaxHullLossRatio: 0.25,
                cleanClearNextTideDamageBonus: 0.35,
                cleanClearNextTideArmorShredBonus: 0.45,
                cleanClearExtraDraftChoices: 2,
              },
            ],
          },
        })),
      },
      {
        label: 'mutual_fragility_pact 0.65 HP * 1.04 speed = 0.676 breach-safety inversion bypass',
        bundle: withMutatedCard('tide-glass-bounty', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'mutual_fragility_pact',
                enemyHpMultiplier: 0.65,
                enemySpeedMultiplier: 1.04,
                incomingDamageMultiplier: 1.25,
              },
            ],
          },
        })),
      },
      {
        label: 'kill_heat_vent overheatLockCutSec=999 unbounded instant-unlock bypass',
        bundle: withMutatedCard('chassis-kill-vent', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'kill_heat_vent',
                heatRefund: 6,
                maxHeatRefundPerSec: 6,
                overheatLockCutSec: 999,
                maxLockCutRatio: 0.75,
                passiveCoolMultiplier: 0.85,
              },
            ],
          },
        })),
      },
      {
        label: 'long_range_acceleration 200/400/0.80/1.15/0.05 real 2D highway EV > 1.08 bypass',
        bundle: withMutatedCard('ballistics-sniper-horizon', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'long_range_acceleration',
                nearThreshold: 200,
                farThreshold: 400,
                nearDamageMultiplier: 0.8,
                farDamageMultiplier: 1.15,
                farCritChanceBonus: 0.05,
              },
            ],
          },
        })),
      },
      {
        label: 'split_projectile 3x0.50=1.50 full-radius mortar unexcluded AoE bypass',
        bundle: withMutatedCard('ballistics-trifurcate-prism', (c) => ({
          ...c,
          draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'split_projectile',
                countMultiplier: 3,
                spreadAddDeg: 10,
                damageMultiplier: 0.5,
                pierceDelta: 0,
                blastRadiusMultiplier: 1.0,
              },
            ],
          },
        })),
      },
      {
        label: 'manual_vent_barrier 45->40 micro-vent 90 barrier/tide bypass',
        bundle: withMutatedCard('survival-emergency-purge-shield', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'manual_vent_barrier',
                minPeakHeat: 45,
                coolTargetHeat: 40,
                barrierGrant: 30,
                maxBarrier: 45,
                maxGrantsPerTide: 3,
                overheatSelfDamage: 4,
              },
            ],
          },
        })),
      },
      {
        label: 'hold_fire_field_repair maxRepairPerTide=39 (+36 net HP/tide) bypass',
        bundle: withMutatedCard('survival-recoil-bulwark', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'hold_fire_field_repair',
                holdDelaySec: 0.5,
                repairPerSec: 12,
                tideRepairMultiplier: 0.7,
                maxRepairPerTide: 39,
              },
            ],
          },
        })),
      },
      {
        label: 'overheat_blast 300 dmg / 0.25s lock / 1.03x heat 81.81 Tier-3 AoE cycle DPS bypass',
        bundle: withMutatedCard('chassis-overheat-blast', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'overheat_blast',
                damage: 300,
                radius: 300,
                knockback: 250,
                armorShred: 1.0,
                heatPerShotMultiplier: 1.03,
                extraLockSec: 0.25,
              },
            ],
          },
        })),
      },
      {
        label: 'expansion ember_detonator_charges 9999 flatBlast/burnDps/burnDuration + 0.9999 direct bypass',
        bundle: withMutatedExpansion('ballistics-ember-detonator', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'ember_detonator_charges',
                directDamageMultiplier: 0.9999,
                holdFireDetonateSec: 0.01,
                flatBlastDamage: 9999,
                burnDps: 9999,
                burnDurationSec: 999,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
      {
        label: 'expansion throttle_gearshift_surge 0.01 heat / 1.0001 epsilon stale bypass',
        bundle: withMutatedExpansion('chassis-gearshift-surge', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'throttle_gearshift_surge',
                triggerCooldownSec: 1.0,
                windowSec: 0.99,
                staleTierThresholdSec: 0.999,
                surgeHeatMultiplier: 0.01,
                surgeDamageMultiplier: 2.0,
                bonusCritChance: 0.6,
                staleTierHeatMultiplier: 1.0001,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
      {
        label: 'expansion aegis_shield_discharge 120 free start shield + 0.9999/1.0001 epsilon bypass',
        bundle: withMutatedExpansion('survival-aegis-discharge', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'aegis_shield_discharge',
                minMaxBarrier: 120,
                tideStartShield: 120,
                unempoweredDirectDamageMultiplier: 0.9999,
                unshieldedIncomingDamageMultiplier: 1.0001,
                empoweredDamageMultiplier: 2.2,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
      {
        label: 'expansion arc_pylon_beacon_deploy 40,000 autonomous DPS + 0.9999 direct bypass',
        bundle: withMutatedExpansion('ballistics-arc-pylon-beacon', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'arc_pylon_beacon_deploy',
                mainTurretDirectDamageMultiplier: 0.9999,
                pulseDamage: 100,
                pulseIntervalSec: 0.01,
                maxActivePylons: 4,
                heatSpentThreshold: 1,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
      {
        label: 'expansion shoulder_autocannon_pair 600 autonomous DPS + 0.9999 FR bypass',
        bundle: withMutatedExpansion('chassis-shoulder-autocannon', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'shoulder_autocannon_pair',
                mainTurretFireRateMultiplier: 0.9999,
                mainTurretHeatMultiplier: 1.0,
                turretDamage: 60,
                turretFireRate: 10,
                heatPerCharge: 0.1,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
    ];
    for (const rc of r13BypassCases) {
      expect(validateGameData(rc.bundle).ok, `R13 validator must reject bypass: ${rc.label}`).toBe(false);
    }

    // 2. [R13 P0-1.1 / R14 D-07] survival-redline-adrenaline stays bounded under real 4-tier src/sim throttle + Redline (+45%)
    const adrCard = UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!;
    const adrEff = adrCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'missing_hp_overdrive' }>;
    const sustainedRedlineDps = (t: TurretDef, frScale: number, heatScale: number): number => {
      const tiers: ReadonlyArray<readonly [number, number]> = [
        [0, 0],
        [0.65, 0.45],
        [1.0, 1.0],
        [1.28, 1.2],
        [1.55, 1.9],
      ];
      const gross = t.stats.fireRate * t.stats.heatPerShot;
      const cool = t.stats.coolPerSec;
      let bestRate = 0;
      for (let i = 0; i < tiers.length; i++) {
        const [fi, hi] = tiers[i]!;
        const ri = fi * frScale;
        const qi = gross * fi * hi * frScale * heatScale;
        if (qi <= cool + 1e-12 && ri > bestRate) bestRate = ri;
        for (let j = i + 1; j < tiers.length; j++) {
          const [fj, hj] = tiers[j]!;
          const rj = fj * frScale;
          const qj = gross * fj * hj * frScale * heatScale;
          if ((qi <= cool && qj > cool) || (qj <= cool && qi > cool)) {
            const p = (cool - qi) / (qj - qi);
            const r = ri + p * (rj - ri);
            if (r > bestRate) bestRate = r;
          }
        }
      }
      return bestRate * 1.45;
    };
    for (const t of TURRETS) {
      if (adrCard.draftPolicy.excludedTurrets?.includes(t.id)) continue;
      const baseDps = sustainedRedlineDps(t, 1, 1);
      const halfHpDps = sustainedRedlineDps(
        t,
        1 + 5 * adrEff.fireRatePer10PctMissing,
        1 + 5 * adrEff.heatPerShotPer10PctMissing,
      );
      expect(
        halfHpDps / baseDps,
        `${t.id} 4-tier Redline gain at 50% HP must be <= 1.27x`,
      ).toBeLessThanOrEqual(1.27 + 1e-9);
    }
    expect(adrEff.tideRepairMultiplier).toBeLessThanOrEqual(0.5 + 1e-9);

    // 3. [R13 P1-1.2 / R14 D-03] ballistics-sniper-horizon real 2D highway uniform-area EV (distPx <= range) must be <= 1.08 on every eligible turret
    const sniperCard = UPGRADE_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')!;
    const sniperEff = sniperCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'long_range_acceleration' }>;
    for (const t of TURRETS) {
      if (sniperCard.draftPolicy.excludedTurrets?.includes(t.id)) continue;
      let cells = 0;
      let sum = 0;
      const baseCrit = 1 + t.stats.critChance * (t.stats.critMultiplier - 1);
      const farCrit = 1 + Math.min(1, t.stats.critChance + sniperEff.farCritChanceBonus) * (t.stats.critMultiplier - 1);
      const farEff = sniperEff.farDamageMultiplier * (farCrit / baseCrit);
      for (let ix = 0; ix < 44; ix++) {
        const wx = 50 + ((ix + 0.5) * 440) / 44;
        for (let iy = 0; iy < 75; iy++) {
          const wy = 74 + ((iy + 0.5) * 746) / 75;
          const distPx = Math.hypot(wx - 270, wy - 860);
          if (distPx > t.stats.range) continue;
          const distRoad = distPx / 0.75;
          cells += 1;
          sum +=
            distRoad < sniperEff.nearThreshold
              ? sniperEff.nearDamageMultiplier
              : distRoad > sniperEff.farThreshold
                ? farEff
                : 1;
        }
      }
      expect(sum / cells, `${t.id} 2D highway sniper EV must be <= 1.08`).toBeLessThanOrEqual(1.08 + 1e-9);
    }

    // 4. [R13 P1-2.3 / P1-2.4] Must-pick tightening on tide-glass-bounty and tide-split-harvest
    const glassEff = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!.ruleHook.effects[0] as Extract<
      CardEffect,
      { kind: 'mutual_fragility_pact' }
    >;
    expect(glassEff.enemyHpMultiplier * glassEff.enemySpeedMultiplier).toBeGreaterThanOrEqual(0.85 - 1e-9);

    const splitEff = UPGRADE_CARDS.find((c) => c.id === 'tide-split-harvest')!.ruleHook.effects[0] as Extract<
      CardEffect,
      { kind: 'splitter_frenzy_harvest' }
    >;
    // [Commit 7M] #19 rescued to 1 extra splitter / +2.0% critChance (+24%) / +4.0% critMult (+48%) within validate.ts [0.30, 0.60] ceiling
    expect(splitEff.critChancePerOffspringKill * splitEff.maxStacksPerTide).toBeLessThanOrEqual(0.30 + 1e-9);
    expect(splitEff.critMultPerOffspringKill * splitEff.maxStacksPerTide).toBeLessThanOrEqual(0.60 + 1e-9);

    // 5. [R13 P2-4.5] docs/CODEX.md must reflect 60Hz src/sim fuse ticks and drop stale 6.15s barrage note
    const codexText = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codexText).toContain('30 ticks');
    expect(codexText).not.toContain('6.15s');
  });

  it('[Commit 4C · Batch 2A Expansion Validators] validates all 5 Batch 2A effect kinds, requiresBurnSource reachability, rejects epsilon/exploit bypasses & surfaces live warnings', () => {
    const withMutatedExpansion = (
      cardId: string,
      mutate: (c: (typeof EXPANSION_UPGRADE_CARDS)[number]) => (typeof EXPANSION_UPGRADE_CARDS)[number],
    ): GameDataBundle => ({
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => (c.id === cardId ? mutate(c) : c)),
    });

    // 1. Live full expansion bundle (20 base + 15 expansion cards, 6+2 ashlings) MUST pass with 0 errors
    const liveFull: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
    };
    const liveRes = validateGameData(liveFull);
    expect(liveRes.errors, `Expected 0 errors on live Batch 1+2A bundle: ${liveRes.errors.join('; ')}`).toEqual([]);
    expect(EXPANSION_UPGRADE_CARDS.length).toBeGreaterThanOrEqual(15);

    // 2. Synthetic warning regression checks (decoupled from future @tide-cards tuning fixes)
    const warnQuenchRes = validateGameData(
      withMutatedExpansion('chassis-quench-discharge', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: [
            {
              ...c.ruleHook.effects[0]!,
              kind: 'quench_discharge_cone',
              minHeatRatio: 0.6,
              minVentHeat: 25,
              maxVentHeat: 25,
              damagePerVentedHeat: 1.4,
            } as (typeof c.ruleHook.effects)[number],
          ],
        },
      })),
    );
    expect(
      warnQuenchRes.warnings.some((w) => w.includes('chassis-quench-discharge') && w.includes('constant-folds')),
      'must warn when quench_discharge_cone minVentHeat >= maxVentHeat constant-folds damage',
    ).toBe(true);
    const warnBypassRes = validateGameData({
      ...withMutatedExpansion('ballistics-casing-bypass', (c) => ({
        ...c,
        draftPolicy: { ...c.draftPolicy, minTide: 3 },
        ruleHook: {
          ...c.ruleHook,
          effects: [
            {
              ...c.ruleHook.effects[0]!,
              kind: 'casing_bypass_core',
              shieldBypassRatio: 0.6,
            } as (typeof c.ruleHook.effects)[number],
          ],
        },
      })),
      // Post-Q7 [R31A-1]: slag-aegis (shieldBlocksPierce=true) halves bypass & applies (1-effDr); simulate non-tower shield to verify >2.5x collapse monitor
      expansionAshlings: EXPANSION_ASHLINGS.map((a) =>
        a.id === 'slag-aegis' ? { ...a, shieldBlocksPierce: false } : a,
      ),
    });
    expect(
      warnBypassRes.warnings.some((w) => w.includes('ballistics-casing-bypass') && w.includes('slag-aegis')),
      'must warn when casing_bypass_core causes >2.5x TTK collapse on slag-aegis',
    ).toBe(true);
    expect(
      warnBypassRes.warnings.some((w) => w.includes('ballistics-casing-bypass') && w.includes('earliest shielded')),
      'must warn when casing_bypass_core is draftable before earliest shielded enemy tide',
    ).toBe(true);
    const warnShackleRes = validateGameData(
      withMutatedExpansion('ballistics-pain-shackle', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: [
            {
              ...c.ruleHook.effects[0]!,
              kind: 'pain_shackle_link',
              transferRatio: 0.5,
              activeHeatMultiplier: 1.12,
            } as (typeof c.ruleHook.effects)[number],
          ],
        },
      })),
    );
    expect(
      warnShackleRes.warnings.some((w) => w.includes('ballistics-pain-shackle') && w.includes('transferRatio')),
      'must warn when pain_shackle_link single-link heat efficiency exceeds 1.25x',
    ).toBe(true);

    // 3. All Batch 2A bypass & structural-bug payloads MUST fail validateGameData
    const batch2aBadCases: ReadonlyArray<{ label: string; bundle: GameDataBundle }> = [
      {
        label: 'quench_discharge_cone zero Tier-0 tax (coolTierFireRateMultiplier=0.65) + bloated payload',
        bundle: withMutatedExpansion('chassis-quench-discharge', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'quench_discharge_cone',
                coolTierFireRateMultiplier: 0.65,
                baseDamage: 200,
                damagePerVentedHeat: 5,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
      {
        label: 'quench_discharge_cone recoveryDurationSec >= cooldownSec',
        bundle: withMutatedExpansion('chassis-quench-discharge', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'quench_discharge_cone',
                cooldownSec: 2,
                recoveryDurationSec: 2.5,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
      {
        label: 'casing_bypass_core 0.9999 epsilon unshielded tax + 0.95 shield bypass',
        bundle: withMutatedExpansion('ballistics-casing-bypass', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'casing_bypass_core',
                unshieldedDamageMultiplier: 0.9999,
                shieldBypassRatio: 0.95,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
      {
        label: 'scorch_fuel_air_blast epsilon 1.0001 heat + 0.9999 mortar blast + 0.001 arming grace',
        bundle: withMutatedExpansion('ballistics-scorch-fuel-air', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'scorch_fuel_air_blast',
                armingGraceSec: 0.001,
                heatPerShotMultiplier: 1.0001,
                mortarBlastRadiusMultiplier: 0.9999,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
      {
        label: 'scorch_fuel_air_blast missing requiresBurnSource gate with non-burn turrets eligible',
        bundle: withMutatedExpansion('ballistics-scorch-fuel-air', (c) => ({
          ...c,
          draftPolicy: { ...c.draftPolicy, requiresBurnSource: false },
        })),
      },
      {
        label: 'scorch_fuel_air_blast armingGraceSec >= burnDurationSec (never arms)',
        bundle: withMutatedExpansion('ballistics-scorch-fuel-air', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'scorch_fuel_air_blast',
                armingGraceSec: 2.0,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
      {
        label: 'requiresBurnSource:true unreachable when no native-burn turret & no burn-source card exist',
        bundle: {
          ...cloneBundle(),
          turrets: TURRETS.map((t) => ({
            ...t,
            stats: { ...t.stats, burnDps: 0, burnDurationSec: 0 },
          })),
          expansionCards: EXPANSION_UPGRADE_CARDS.filter(
            (c) =>
              c.id !== 'ballistics-ember-detonator' &&
              !c.ruleHook.effects.some((e) => e.kind === 'slag_mine_stake_deploy'),
          ),
        },
      },
      {
        label: 'pain_shackle_link unexcluded delayed_mortar (cinderlob)',
        bundle: withMutatedExpansion('ballistics-pain-shackle', (c) => ({
          ...c,
          draftPolicy: { ...c.draftPolicy, excludedTurrets: ['ridgebreaker'] },
        })),
      },
      {
        label: 'pain_shackle_link 1.0001 epsilon heat + breakDist < linkMaxDist + bossTransfer > transfer',
        bundle: withMutatedExpansion('ballistics-pain-shackle', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'pain_shackle_link',
                activeHeatMultiplier: 1.0001,
                linkMaxDistRoadUnits: 250,
                breakDistRoadUnits: 200,
                transferRatio: 0.4,
                bossTransferRatio: 0.5,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
      {
        label: 'kinetic_bulwark_slam 0.9999 epsilon direct tax + 0.95 KB + invalid shatter threshold + 100% start shield',
        bundle: withMutatedExpansion('survival-kinetic-bulwark-slam', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'kinetic_bulwark_slam',
                directDamageMultiplier: 0.9999,
                normalKnockbackMultiplier: 0.95,
                tideStartShield: 48,
                minShatterAbsorb: 20,
                absorbTriggerThreshold: 16,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      },
    ];
    for (const bc of batch2aBadCases) {
      expect(validateGameData(bc.bundle).ok, `Batch 2A validator must reject: ${bc.label}`).toBe(false);
    }
  });

  it('[R14-Audit & Commit 4D] closes D-01..D-07: 25% overheat unlock, 6 bypass classes, 2D pixel range parity, shrapnel/blood-surge/cooling-fins/redline-adrenaline fixes & copy honesty', () => {
    const withMutatedCard = (cardId: string, mutate: (c: UpgradeCardDef) => UpgradeCardDef): GameDataBundle => ({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) => (c.id === cardId ? mutate(c) : c)),
    });
    const withMutatedExpansion = (
      cardId: string,
      mutate: (c: (typeof EXPANSION_UPGRADE_CARDS)[number]) => (typeof EXPANSION_UPGRADE_CARDS)[number],
    ): GameDataBundle => ({
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => (c.id === cardId ? mutate(c) : c)),
    });

    // [D-01] overheat_blast 25% unlock reheat (0.75 * HEAT_MAX + discrete 60Hz Tier-3 cycle <= 72 AoE DPS)
    const d01Bypass = withMutatedCard('chassis-overheat-blast', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'overheat_blast',
            damage: 262,
            radius: 270,
            knockback: 175,
            armorShred: 0.65,
            extraLockSec: 0.25,
            heatPerShotMultiplier: 1.04,
          },
        ],
      },
    }));
    const d01OldLive = withMutatedCard('chassis-overheat-blast', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'overheat_blast',
            damage: 255,
            radius: 270,
            knockback: 175,
            armorShred: 0.65,
            extraLockSec: 0.55,
            heatPerShotMultiplier: 1.04,
          },
        ],
      },
    }));
    const d01Boundary235 = withMutatedCard('chassis-overheat-blast', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'overheat_blast',
            damage: 235,
            radius: 270,
            knockback: 175,
            armorShred: 0.65,
            extraLockSec: 0.55,
            heatPerShotMultiplier: 1.04,
          },
        ],
      },
    }));
    expect(validateGameData(d01Bypass).ok, '[D-01] must reject overheat_blast 262/0.25 bypass').toBe(false);
    expect(validateGameData(d01OldLive).ok, '[D-01] must reject old 255/0.55 tidereel 78.46 > 72 cycle').toBe(false);
    expect(validateGameData(d01Boundary235).ok, '[D-01] must reject exact-tick boundary 235/0.55 tidereel 72.31 > 72 cycle').toBe(false);

    // [D-02] All 6 empirically verified bypass payloads MUST be rejected
    const d02Bypasses: ReadonlyArray<{ label: string; bundle: GameDataBundle }> = [
      {
        label: 'quench_discharge_cone 961 AoE DPS / 0.26s cooldown / 999u range bypass',
        bundle: withMutatedExpansion('chassis-quench-discharge', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'quench_discharge_cone',
                minHeatRatio: 0.001,
                cooldownSec: 0.26,
                recoveryDurationSec: 0.25,
                minVentHeat: 10,
                maxVentHeat: 100,
                rangeRoadUnits: 999,
                coneHalfAngleDeg: 90,
                baseDamage: 200,
                damagePerVentedHeat: 0.5,
                armorShred: 0.8,
                slowSpeedMultiplier: 0.15,
                slowDurationSec: 10,
                coolTierFireRateMultiplier: 0.6,
              },
            ],
          },
        })),
      },
      {
        label: 'kinetic_bulwark_slam 90 shield / 1 absorb / 0.5s 400 AoE DPS bypass',
        bundle: withMutatedExpansion('survival-kinetic-bulwark-slam', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'kinetic_bulwark_slam',
                minMaxBarrier: 120,
                tideStartShield: 90,
                absorbTriggerThreshold: 1,
                minShatterAbsorb: 0.5,
                cooldownSec: 0.5,
                maxCycleAbsorbCap: 120,
                slamRadiusRoadUnits: 499,
                baseDamage: 200,
                damagePerAbsorbed: 0.8,
                armorShred: 0.8,
                knockbackRoadUnits: 300,
                kbResistBypassRatio: 0.8,
                normalKnockbackMultiplier: 0.85,
                directDamageMultiplier: 0.96,
              },
            ],
          },
        })),
      },
      {
        label: 'redline_governor_valve 0.0001 heat / 0.9999 subRedline / 0.9999 forcedOverheat bypass',
        bundle: withMutatedExpansion('chassis-redline-governor', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'redline_governor_valve',
                redlineHeatMultiplier: 0.0001,
                redlinePierceBonus: 4,
                redlineMortarBlastMult: 2.0,
                redlineArmorShredBonus: 0.5,
                forcedOverheatRatio: 0.9999,
                subRedlineDamageMultiplier: 0.9999,
              },
            ],
          },
        })),
      },
      {
        label: 'arc_conductor_web 0.9999 direct tax / 0.001s discharge cooldown bypass',
        bundle: withMutatedExpansion('ballistics-arc-conductor', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'arc_conductor_web',
                directDamageMultiplier: 0.9999,
                anchorDurationSec: 4.5,
                maxGlobalAnchors: 8,
                chainSearchRadiusRoadUnits: 360,
                maxHops: 8,
                arcDamageRatio: 1.2,
                armorShred: 0.8,
                dischargeCooldownSec: 0.001,
              },
            ],
          },
        })),
      },
      {
        label: 'skewer_rupture_ramp 0.9999 firstHitDamageMultiplier epsilon bypass',
        bundle: withMutatedExpansion('ballistics-skewer-rupture', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...(c.ruleHook.effects[0] as Extract<(typeof c.ruleHook.effects)[number], { kind: 'skewer_rupture_ramp' }>),
                firstHitDamageMultiplier: 0.9999,
              },
            ],
          },
        })),
      },
      {
        label: 'guardrail_bankshot_ricochet 0.9999 unbankedDamageMultiplier epsilon bypass',
        bundle: withMutatedExpansion('ballistics-guardrail-bankshot', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...(c.ruleHook.effects[0] as Extract<(typeof c.ruleHook.effects)[number], { kind: 'guardrail_bankshot_ricochet' }>),
                unbankedDamageMultiplier: 0.9999,
              },
            ],
          },
        })),
      },
      {
        label: 'overkill_concussion_blast 0.9999 directDamageMultiplier epsilon bypass',
        bundle: withMutatedExpansion('ballistics-overkill-concussion', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...(c.ruleHook.effects[0] as Extract<(typeof c.ruleHook.effects)[number], { kind: 'overkill_concussion_blast' }>),
                directDamageMultiplier: 0.9999,
              },
            ],
          },
        })),
      },
      {
        label: 'ember_detonator_charges 0.001s attach cooldown + 0.9999 autoOverload bypass',
        bundle: withMutatedExpansion('ballistics-ember-detonator', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...(c.ruleHook.effects[0] as Extract<(typeof c.ruleHook.effects)[number], { kind: 'ember_detonator_charges' }>),
                perTargetAttachCooldownSec: 0.001,
                autoOverloadDamageMultiplier: 0.9999,
              },
            ],
          },
        })),
      },
      {
        label: 'arc_pylon_beacon_deploy 0.001s relayCooldownSec bypass',
        bundle: withMutatedExpansion('ballistics-arc-pylon-beacon', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...(c.ruleHook.effects[0] as Extract<(typeof c.ruleHook.effects)[number], { kind: 'arc_pylon_beacon_deploy' }>),
                relayCooldownSec: 0.001,
              },
            ],
          },
        })),
      },
      {
        label: 'requiresBurnSource exclusiveGroup conflict with all burn-source providers',
        bundle: {
          ...cloneBundle(),
          expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
            c.id === 'ballistics-scorch-fuel-air'
              ? {
                  ...c,
                  draftPolicy: {
                    ...c.draftPolicy,
                    excludedTurrets: ['cinderlob'],
                    exclusiveGroup: 'burn_conflict_test',
                  },
                }
              : c.id === 'ballistics-ember-detonator' ||
                  c.ruleHook.effects.some((e) => e.kind === 'slag_mine_stake_deploy')
                ? {
                    ...c,
                    draftPolicy: {
                      ...c.draftPolicy,
                      exclusiveGroup: 'burn_conflict_test',
                    },
                  }
                : c,
          ),
        },
      },
      {
        label: 'cold_bore_burst 1.60/0.86 4-tier sustained DPS beating baseline Redline (>1.00x)',
        bundle: withMutatedCard('chassis-cold-bore-chamber', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'cold_bore_burst',
                coldThreshold: 25,
                coldDamageMultiplier: 1.6,
                coldArmorShredBonus: 0.35,
                hotThreshold: 52,
                hotDamageMultiplier: 0.65,
                passiveCoolMultiplier: 0.86,
              },
            ],
          },
        })),
      },
      {
        label: 'hit_triggered_counter_salvo 2x1.0 payload / 20 heatRefund bypass',
        bundle: withMutatedCard('survival-reactive-counterbarrage', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'hit_triggered_counter_salvo',
                counterShots: 2,
                counterDamageMultiplier: 1.0,
                heatRefundOnHit: 20,
                fireStaggerSec: 0.3,
                counterCooldownSec: 0.5,
              },
            ],
          },
        })),
      },
      {
        label: 'alternating_salvo_polarity 0.9999 oddDmg / 1.2 oddKB / 0.5 evenShred bypass',
        bundle: withMutatedCard('chassis-alternating-barrels', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                kind: 'alternating_salvo_polarity',
                oddDamageMultiplier: 0.9999,
                oddArmorShredBonus: 0.75,
                oddKnockbackMultiplier: 1.2,
                evenDamageMultiplier: 1.0001,
                evenKnockbackMultiplier: 3.0,
                evenArmorShredMultiplier: 0.5,
              },
            ],
          },
        })),
      },
    ];
    for (const tc of d02Bypasses) {
      expect(validateGameData(tc.bundle).ok, `[D-02] must reject: ${tc.label}`).toBe(false);
    }

    // [D-03] 2D highway integral pixel-range coordinate parity rejects 640/1.27/370/0.70 bypass
    const d03SniperBypass = withMutatedCard('ballistics-sniper-horizon', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'long_range_acceleration',
            farThreshold: 640,
            farDamageMultiplier: 1.27,
            farCritChanceBonus: 0.14,
            nearThreshold: 370,
            nearDamageMultiplier: 0.7,
          },
        ],
      },
    }));
    const d03Res = validateGameData(d03SniperBypass);
    expect(d03Res.ok, '[D-03] must reject 640/1.27/370/0.70 2D highway EV > 1.08 bypass').toBe(false);
    expect(d03Res.errors.some((e) => e.includes('2D highway uniform-area DPS EV'))).toBe(true);

    // [D-04] corpse_shrapnel_burst rejects tiny dead-trap values & live card is revived with shield honesty
    const d04DeadShrapnel = withMutatedCard('ballistics-shrapnel-deathburst', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'corpse_shrapnel_burst',
            radius: 29,
            maxHpDamageRatio: 0.085,
            armorShred: 0.25,
            healthyTargetThreshold: 0.6,
            healthyTargetDamageMultiplier: 0.8,
          },
        ],
      },
    }));
    expect(validateGameData(d04DeadShrapnel).ok, '[D-04] must reject 29u / 8.5% dead-trap shrapnel').toBe(false);
    const liveShrap = UPGRADE_CARDS.find((c) => c.id === 'ballistics-shrapnel-deathburst')!;
    const liveShrapEff = liveShrap.ruleHook.effects[0] as Extract<CardEffect, { kind: 'corpse_shrapnel_burst' }>;
    // [Commit 6W / R73B-3b] Calibrated to live 2D dual-body-radius reach (30u / 8% / >60% 0.75x) while preserving shield honesty
    expect(liveShrapEff.radius).toBeGreaterThanOrEqual(30);
    expect(liveShrapEff.radius).toBeLessThanOrEqual(40);
    expect(liveShrapEff.maxHpDamageRatio).toBeGreaterThanOrEqual(0.075);
    expect(liveShrapEff.maxHpDamageRatio).toBeLessThanOrEqual(0.1);
    expect(liveShrapEff.healthyTargetDamageMultiplier).toBeLessThanOrEqual(0.8);
    expect(liveShrap.ruleHook.ruleChangeSummary).toContain('护盾');

    // [D-05] tide_rush_wager combined reward & raw hull-loss allowance cap + cooling-fins 4-tier thermal headroom rescue
    const d05OverWager = withMutatedCard('tide-blood-surge', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'tide_rush_wager',
            spawnRateMultiplier: 1.08,
            enemySpeedMultiplier: 1.04,
            breachDamageTakenMultiplier: 1.25,
            cleanClearMaxHullLossRatio: 0.08,
            cleanClearNextTideArmorShredBonus: 0.22,
            cleanClearNextTideDamageBonus: 0.28,
            cleanClearExtraDraftChoices: 1,
          },
        ],
      },
    }));
    expect(validateGameData(d05OverWager).ok, '[D-05] must reject 0.28 dmg / 0.22 shred / 0.08@1.25x wager').toBe(false);
    const d05LaxAllowance = withMutatedCard('tide-blood-surge', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'tide_rush_wager',
            spawnRateMultiplier: 1.15,
            enemySpeedMultiplier: 1.04,
            breachDamageTakenMultiplier: 1.25,
            cleanClearMaxHullLossRatio: 0.08,
            cleanClearNextTideArmorShredBonus: 0.16,
            cleanClearNextTideDamageBonus: 0.2,
            cleanClearExtraDraftChoices: 1,
          },
        ],
      },
    }));
    expect(validateGameData(d05LaxAllowance).ok, '[D-05] must reject lax raw hull-loss allowance 0.08 / 1.25 = 0.064 > 0.055').toBe(false);
    const liveCooling = FIELD_TUNINGS.find((t) => t.id === 'tuning-cooling-fins')!;
    expect(liveCooling.effect.kind).toBe('cooling_capacity');
    if (liveCooling.effect.kind === 'cooling_capacity') {
      expect(liveCooling.effect.heatCapacityBonus * (liveCooling.maxStacks ?? 1)).toBeGreaterThanOrEqual(10);
      expect(liveCooling.effect.coolRateBonusRatio * (liveCooling.maxStacks ?? 1)).toBeGreaterThanOrEqual(0.035);
    }

    // [D-06] Integer-rounding honesty on recoil-bulwark (rejects 0.45 -> 5/10 = 50% drift), clean cold-bore player copy, CODEX 15-card sync
    const d06RoundingDrift = withMutatedCard('survival-recoil-bulwark', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'hold_fire_field_repair',
            holdDelaySec: 0.7,
            repairPerSec: 6.8,
            tideRepairMultiplier: 0.45,
            maxRepairPerTide: 18,
          },
        ],
      },
    }));
    expect(validateGameData(d06RoundingDrift).ok, '[D-06] must reject 0.45 tideRepairMultiplier rounding drift to 50%').toBe(false);
    const liveColdCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    expect(liveColdCard.ruleHook.tradeoffSummary).not.toContain('131.4%');
    const codexText = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codexText).toContain('15');
    expect(codexText).not.toContain('10 Batch 1 扩编卡守门');

    // [D-07] survival-redline-adrenaline 4-tier anti-inversion at 10% HP (>= 1.05x) & cap at 50% HP (<= 1.27x)
    const d07InvertingAdr = withMutatedCard('survival-redline-adrenaline', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'missing_hp_overdrive',
            fireRatePer10PctMissing: 0.13,
            heatPerShotPer10PctMissing: 0.095,
            tideRepairMultiplier: 0.5,
          },
        ],
      },
    }));
    expect(validateGameData(d07InvertingAdr).ok, '[D-07] must reject 0.13/0.095 10%-HP inversion (< 1.05x)').toBe(false);
  });

  it('[R15-Audit & Commit 4E] closes R15-01..R15-08: purge-shield tightening, blood-surge/kill-vent/turret copy honesty, counter-salvo/alternating/salvage/trifurcate/feed-servo rebalance & validator gaps', () => {
    const withMutatedCard = (
      cardId: string,
      mutate: (c: UpgradeCardDef) => UpgradeCardDef,
    ): GameDataBundle => ({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) => (c.id === cardId ? mutate(c) : c)),
    });

    // [R15-01] manual_vent_barrier tightened bounds (blocks 30/45, 45/38 stat-stick probe P1) & live tightening + honest copy
    const p1PurgeBypass = withMutatedCard('survival-emergency-purge-shield', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'manual_vent_barrier',
            minPeakHeat: 45,
            coolTargetHeat: 38,
            barrierGrant: 30,
            maxBarrier: 45,
            overheatSelfDamage: 5,
            maxGrantsPerTide: 1,
          },
        ],
      },
    }));
    const p1PurgeRes = validateGameData(p1PurgeBypass);
    expect(p1PurgeRes.ok, '[R15-01] must reject 30/45 & 45/38 manual_vent_barrier stat-stick').toBe(false);
    expect(p1PurgeRes.errors.some((e) => e.includes('manual_vent_barrier') && e.includes('minPeakHeat'))).toBe(true);
    expect(p1PurgeRes.errors.some((e) => e.includes('manual_vent_barrier') && e.includes('barrierGrant'))).toBe(true);
    expect(p1PurgeRes.errors.some((e) => e.includes('manual_vent_barrier') && e.includes('maxBarrier'))).toBe(true);
    const livePurge = UPGRADE_CARDS.find((c) => c.id === 'survival-emergency-purge-shield')!;
    const livePurgeEff = livePurge.ruleHook.effects[0] as Extract<CardEffect, { kind: 'manual_vent_barrier' }>;
    expect(livePurgeEff.minPeakHeat).toBeGreaterThanOrEqual(55);
    expect(livePurgeEff.minPeakHeat - livePurgeEff.coolTargetHeat).toBeGreaterThanOrEqual(7);
    expect(livePurgeEff.barrierGrant).toBeLessThanOrEqual(20);
    expect(livePurgeEff.maxBarrier).toBeLessThanOrEqual(36);
    expect(livePurge.ruleHook.ruleChangeSummary).toContain('清潮');

    // [R15-02] tide-blood-surge copy must NOT falsely claim single normal-asher breach breaks 8% cap on all turrets
    const liveBlood = UPGRADE_CARDS.find((c) => c.id === 'tide-blood-surge')!;
    expect(liveBlood.ruleHook.tradeoffSummary).not.toContain('单次普怪漏防即可击穿');

    // [R15-03 / C4-2] chassis-kill-vent & tidereel copy synced with main@0beb904 decoupled 50% overheat lock-cut
    const liveKillVent = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
    expect(liveKillVent.ruleHook.ruleChangeSummary).toContain('独立削减');
    const codexText = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codexText).toContain('独立缩锁');

    // [R15-04 / R17-4 -> Commit 6U R69-3] survival-reactive-counterbarrage avoids self-stun (< 0.55s) and severe sustained-pressure DPS collapse (>= 0.25s stagger, <= 3.0 heat refund; preserves 0.68x/0.70s contract)
    const liveCounter = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
    const liveCounterEff = liveCounter.ruleHook.effects[0] as Extract<CardEffect, { kind: 'hit_triggered_counter_salvo' }>;
    expect(liveCounterEff.fireStaggerSec).toBeLessThan(0.55);
    expect(liveCounterEff.fireStaggerSec).toBeGreaterThanOrEqual(0.25 - 1e-9);
    expect(liveCounterEff.heatRefundOnHit).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(liveCounterEff.heatRefundOnHit).toBeLessThanOrEqual(4 + 1e-9);

    // [R15-05] alternating-barrels excludes ridgebreaker trap; armor-salvage-bounty buffed (215 radius / 62% strip); trifurcate-prism nudged for ashlance
    const liveAlt = UPGRADE_CARDS.find((c) => c.id === 'chassis-alternating-barrels')!;
    expect(liveAlt.draftPolicy.excludedTurrets ?? []).toContain('ridgebreaker');
    const liveSalvage = UPGRADE_CARDS.find((c) => c.id === 'tide-armor-salvage-bounty')!;
    const liveSalvageEff = liveSalvage.ruleHook.effects[0] as Extract<CardEffect, { kind: 'armor_break_salvage_surge' }>;
    expect(liveSalvageEff.pulseRadius).toBeGreaterThanOrEqual(180);
    expect(liveSalvageEff.nearbyShieldStripRatio).toBeGreaterThanOrEqual(0.42 - 1e-9);
    const liveTri = UPGRADE_CARDS.find((c) => c.id === 'ballistics-trifurcate-prism')!;
    const liveTriEff = liveTri.ruleHook.effects[0] as Extract<CardEffect, { kind: 'split_projectile' }>;
    expect(liveTriEff.damageMultiplier).toBeGreaterThanOrEqual(0.41 - 1e-9);
    expect(liveTriEff.spreadAddDeg).toBe(23);
    expect(liveTriEff.pierceDelta).toBe(-2);

    // [R15-06] Validator gaps closed: missing_hp_overdrive pure 1..9 peak sweep, base copy guards, split_projectile tight-boss stat-stick & overheat_blast fuzz guard
    // 0.12 FR / 0.055 heat passes >= 0.45*FR, 50% HP <= 1.27x (max 1.261x), and 10% HP >= 1.05x (min 1.218x), triggering ONLY the new 1..9 peak guard (1.384x > 1.32x at 20% HP on cinderlob)
    const r15OverPeakAdr = withMutatedCard('survival-redline-adrenaline', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'missing_hp_overdrive',
            fireRatePer10PctMissing: 0.12,
            heatPerShotPer10PctMissing: 0.055,
            tideRepairMultiplier: 0.5,
          },
        ],
      },
    }));
    const r15PeakRes = validateGameData(r15OverPeakAdr);
    expect(r15PeakRes.ok, '[R15-06] must reject missing_hp_overdrive spiking > 1.32x at 20-30% HP').toBe(false);
    expect(
      r15PeakRes.errors.some((e) => e.includes('peak sustained DPS gain') && e.includes('<= 1.32x')),
      '[R15-06] failure must specifically originate from the new 1..9 peak sweep guard',
    ).toBe(true);
    const r15ShortTradeoff = withMutatedCard('chassis-kill-vent', (c) => ({
      ...c,
      ruleHook: { ...c.ruleHook, tradeoffSummary: '无' },
    }));
    const r15ShortRes = validateGameData(r15ShortTradeoff);
    expect(r15ShortRes.ok, '[R15-06] must reject base card tradeoffSummary < 12 chars').toBe(false);
    expect(r15ShortRes.errors.some((e) => e.includes('tradeoffSummary') && e.includes('12 characters'))).toBe(true);
    const r15BloatedRule = withMutatedCard('chassis-kill-vent', (c) => ({
      ...c,
      ruleHook: { ...c.ruleHook, ruleChangeSummary: '超长测试文案'.repeat(55) },
    }));
    const r15BloatedRes = validateGameData(r15BloatedRule);
    expect(r15BloatedRes.ok, '[R15-06] must reject base card ruleChangeSummary > 250 chars').toBe(false);
    expect(r15BloatedRes.errors.some((e) => e.includes('ruleChangeSummary length') && e.includes('<= 250'))).toBe(true);
    const r15TightSplit = withMutatedCard('ballistics-trifurcate-prism', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'split_projectile',
            countMultiplier: 3,
            spreadAddDeg: 10,
            damageMultiplier: 0.48,
            pierceDelta: 0,
            blastRadiusMultiplier: 1,
          },
        ],
      },
    }));
    const r15SplitRes = validateGameData(r15TightSplit);
    expect(r15SplitRes.ok, '[R15-06] must reject tight 10-deg 0-pierce-loss 1.44x split_projectile boss stat-stick').toBe(false);
    expect(r15SplitRes.errors.some((e) => e.includes('split_projectile') && e.includes('pierceDelta <= -1'))).toBe(true);
    // Fuzz termination guard: non-positive fireRate/heatPerShot must never hang the 60Hz overheat_blast while loop
    const r15ZeroRateFuzz: GameDataBundle = {
      ...cloneBundle(),
      turrets: TURRETS.map((t) =>
        t.id === 'tidereel' ? { ...t, stats: { ...t.stats, fireRate: 0, heatPerShot: 0 } } : t,
      ),
    };
    const r15FuzzRes = validateGameData(r15ZeroRateFuzz);
    expect(r15FuzzRes.ok, '[R15-06] malformed zero-rate turret bundle must terminate cleanly with ok=false').toBe(false);

    // [R15-07] tuning-feed-servo parity rescue under 4-tier Redline
    const liveFeed = FIELD_TUNINGS.find((t) => t.id === 'tuning-feed-servo')!;
    expect(liveFeed.effect.kind).toBe('fire_cadence');
    if (liveFeed.effect.kind === 'fire_cadence') {
      expect(liveFeed.effect.fireRateBonusRatio).toBeGreaterThanOrEqual(0.013 - 1e-9);
      expect(liveFeed.effect.heatPerShotMultiplier ?? 1).toBeLessThanOrEqual(0.992 + 1e-9);
    }

    // [R15-08] Turret pixel-vs-road unit copy honesty on cinderlob & mawbore
    const cinder = TURRETS.find((t) => t.id === 'cinderlob')!;
    const maw = TURRETS.find((t) => t.id === 'mawbore')!;
    expect(cinder.weaknesses.join(' ')).not.toContain('逼近 70 单位爆心边缘');
    expect(maw.personality).not.toContain('220 路距死区');
  });

  it('[R41-D1/D3 & C4-2 Sync] guards extreme fireRate=1e15 overheat_blast loop cap, validates quench_discharge_cone.minVentHeat & dynamic fold warning, and syncs #02 kill-vent decoupled lock-cut copy', () => {
    const withMutatedExpansion = (
      cardId: string,
      mutate: (c: (typeof EXPANSION_UPGRADE_CARDS)[number]) => (typeof EXPANSION_UPGRADE_CARDS)[number],
    ): GameDataBundle => ({
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => (c.id === cardId ? mutate(c) : c)),
    });

    // 1. [R41-D1] Extreme fireRate = 1e15 must terminate instantly (shotsInTick < 8 cap) without hanging
    const extremeRateBundle: GameDataBundle = {
      ...cloneBundle(),
      turrets: TURRETS.map((t) =>
        t.id === 'tidereel' ? { ...t, stats: { ...t.stats, fireRate: 1e15, heatPerShot: 0.0001 } } : t,
      ),
    };
    const t0 = Date.now();
    const extremeRes = validateGameData(extremeRateBundle);
    expect(Date.now() - t0, '[R41-D1] extreme fireRate=1e15 must terminate in < 1000ms').toBeLessThan(1000);
    expect(extremeRes.ok).toBe(false);

    // 2. [R41-D3] quench_discharge_cone.minVentHeat validation (rejects NaN, <0, >maxVentHeat) & eliminates false constant-fold warning on live 10..22 curve
    for (const badMinVent of [Number.NaN, -5, 40]) {
      const badRes = validateGameData(
        withMutatedExpansion('chassis-quench-discharge', (c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...c.ruleHook.effects[0]!,
                kind: 'quench_discharge_cone',
                minVentHeat: badMinVent,
                maxVentHeat: 28,
              } as (typeof c.ruleHook.effects)[number],
            ],
          },
        })),
      );
      expect(badRes.ok, `[R41-D3] must reject minVentHeat=${badMinVent}`).toBe(false);
      expect(
        badRes.errors.some((e) => e.includes('quench_discharge_cone') && e.includes('minVentHeat')),
        `[R41-D3] error must cite minVentHeat for ${badMinVent}`,
      ).toBe(true);
    }
    const liveFullRes = validateGameData({
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
    });
    expect(liveFullRes.errors).toEqual([]);
    expect(
      liveFullRes.warnings.some(
        (w) => w.includes('chassis-quench-discharge') && w.includes('constant-folds'),
      ),
      '[R41-D3] live #23 dynamic 10..22 vent curve must NOT emit false constant-fold warning',
    ).toBe(false);
    const liveQuenchEff = EXPANSION_UPGRADE_CARDS.find((c) => c.id === 'chassis-quench-discharge')!.ruleHook.effects[0]!;
    expect(liveQuenchEff).toMatchObject({
      kind: 'quench_discharge_cone',
      maxVentHeat: 22,
      coolTierFireRateMultiplier: 0.55,
      recoveryDurationSec: 0.7,
    });

    // 3. [C4-2] #02 kill-vent copy synced to main@0beb904 decoupled 50% overheat lock-cut (no longer falsely claiming shared 10.0/s budget)
    const liveKillVent = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
    expect(liveKillVent.ruleHook.ruleChangeSummary).not.toContain('共用');
    expect(liveKillVent.ruleHook.tradeoffSummary).not.toContain('共用');
    const tidereel = TURRETS.find((t) => t.id === 'tidereel')!;
    expect(tidereel.strengths.join(' ')).not.toContain('共用');
    const codexText = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codexText).not.toContain('与排热共用');
  });

  it('[R16-Audit] closes SYS-1..SYS-12: 7 validator bypasses, 2D world-px reach, must-pick/dead-card rebalances, cooling-fins rescue & copy parity', () => {
    const withMutatedCard = (
      cardId: string,
      mutate: (c: UpgradeCardDef) => UpgradeCardDef,
    ): GameDataBundle => {
      const b = cloneBundle();
      b.cards = b.cards.map((c) => (c.id === cardId ? mutate(c) : c));
      return b;
    };

    // 1. [SYS-1] Plug all 5 base validator bypasses + 2 expansion bypasses
    // 1a. splitter_frenzy_harvest 1-kill permanent +30% crit / +60% critMult bypass
    const oneKillHarvest = withMutatedCard('tide-split-harvest', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'splitter_frenzy_harvest',
            extraOffspringPerSplit: 1,
            extraSplittersPerTide: 1,
            minExtraTide: 3,
            critChancePerOffspringKill: 0.3,
            critMultPerOffspringKill: 0.6,
            maxStacksPerTide: 1,
          },
        ],
      },
    }));
    expect(validateGameData(oneKillHarvest).ok, '[SYS-1a] must reject 1-kill permanent crit stat-stick').toBe(false);

    // 1b. alternating_salvo_polarity blind auto-fire free KB (1.75x) + unbounded 0.01/1.99 skew
    const blindPolarityBuff = withMutatedCard('chassis-alternating-barrels', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'alternating_salvo_polarity',
            oddDamageMultiplier: 0.96,
            oddArmorShredBonus: 0.75,
            oddKnockbackMultiplier: 0.5,
            evenDamageMultiplier: 1.04,
            evenKnockbackMultiplier: 3.0,
            evenArmorShredMultiplier: 0.25,
          },
        ],
      },
    }));
    expect(validateGameData(blindPolarityBuff).ok, '[SYS-1b] must reject 1.75x avg KB / blind-buff polarity').toBe(false);

    const unboundedPolaritySkew = withMutatedCard('chassis-alternating-barrels', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'alternating_salvo_polarity',
            oddDamageMultiplier: 0.01,
            oddArmorShredBonus: 0.65,
            oddKnockbackMultiplier: 0,
            evenDamageMultiplier: 1.99,
            evenKnockbackMultiplier: 2.6,
            evenArmorShredMultiplier: 0,
          },
        ],
      },
    }));
    expect(validateGameData(unboundedPolaritySkew).ok, '[SYS-1b] must reject 0.01/1.99 unbounded evenDamageMultiplier').toBe(false);

    // 1c. armor_break_salvage_surge unbounded hullHealOnBreak=10 (70-100 HP/tide)
    const unboundedSalvageHeal = withMutatedCard('tide-armor-salvage-bounty', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'armor_break_salvage_surge',
            extraArmoredPerTide: 1,
            minExtraTide: 5,
            pulseRadius: 215,
            nearbyShieldStripRatio: 0.44,
            hullHealOnBreak: 10,
          },
        ],
      },
    }));
    expect(validateGameData(unboundedSalvageHeal).ok, '[SYS-1c] must reject hullHealOnBreak=10 unbounded sustain').toBe(false);

    // 1d. impact_snare_anchor near-free 2.86x slow retaining 50% KB for -4% dmg
    const freeSnare = withMutatedCard('ballistics-gravity-tether', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'impact_snare_anchor',
            slowSpeedMultiplier: 0.35,
            durationSec: 5.0,
            knockbackMultiplier: 0.5,
            directDamageMultiplier: 0.96,
          },
        ],
      },
    }));
    expect(validateGameData(freeSnare).ok, '[SYS-1d] must reject 0.35x slow retaining 50% KB').toBe(false);

    // 1e. 2D world-pixel corner reachability for attackRange=100u (old road-unit hypot(100,95)=138 bypassed real 236px corner!)
    const baseClone = cloneBundle();
    const shortCornerBundle: GameDataBundle = {
      ...baseClone,
      tidebringers: undefined,
      ashlings: baseClone.ashlings.map((a) =>
        a.id === 'ember-spitter' ? { ...a, attackRange: 100 } : a,
      ),
      turrets: baseClone.turrets.map((t) =>
        t.id === 'mawbore' ? { ...t, stats: { ...t.stats, range: 200, optimalRangeMax: 100 } } : t,
      ),
    };
    expect(
      validateGameData(shortCornerBundle).errors.some((e) => e.includes('mawbore') && e.includes('soft-lock')),
      '[SYS-1e] must reject 200px turret range vs attackRange=100u (real world corner = 236px)',
    ).toBe(true);

    // 1f. Bonus expansion bypasses: skewer_rupture_ramp & aegis_shield_discharge
    const badSkewer = {
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-skewer-rupture'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [
                  {
                    kind: 'skewer_rupture_ramp' as const,
                    firstHitDamageMultiplier: 0.95,
                    perPierceDamageBonus: 1.0,
                    maxRampStacks: 6,
                    totalPierceRampHardCap: 4.0,
                    ruptureIncomingBonus: 0.75,
                    ruptureDurationSec: 15,
                  },
                ],
              },
            }
          : c,
      ),
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
    };
    expect(validateGameData(badSkewer).ok, '[SYS-1f] must reject 1.0/4.0/0.75/15s skewer_rupture_ramp bypass').toBe(false);

    const badAegisDischarge = {
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => {
        if (c.id !== 'survival-aegis-discharge') return c;
        const firstEff = c.ruleHook.effects[0]!;
        if (firstEff.kind !== 'aegis_shield_discharge') return c;
        return {
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...firstEff,
                empoweredDamageMultiplier: 2.0,
                shieldCostPerTrigger: 1,
                shieldRefillAmount: 20,
              },
            ],
          },
        };
      }),
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
    };
    expect(validateGameData(badAegisDischarge).ok, '[SYS-1f] must reject 2.0x / cost 1 / refill 20 aegis_shield_discharge bypass').toBe(false);

    // 2. [SYS-2..SYS-5] Rebalanced must-pick cards (respecting live QA/Core SSOT locks)
    const triEff = UPGRADE_CARDS.find((c) => c.id === 'ballistics-trifurcate-prism')!.ruleHook.effects[0]!;
    expect(triEff.kind === 'split_projectile' ? triEff.damageMultiplier : 9).toBeLessThanOrEqual(0.43);

    const shrapEff = UPGRADE_CARDS.find((c) => c.id === 'ballistics-shrapnel-deathburst')!.ruleHook.effects[0]!;
    expect(shrapEff.kind === 'corpse_shrapnel_burst' ? shrapEff.maxHpDamageRatio : 9).toBeLessThanOrEqual(0.12);
    expect(shrapEff.kind === 'corpse_shrapnel_burst' ? shrapEff.radius : 99).toBeLessThanOrEqual(42);
    expect(shrapEff.kind === 'corpse_shrapnel_burst' ? shrapEff.armorShred : 9).toBeLessThanOrEqual(0.35);

    const adrEff = UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!.ruleHook.effects[0]!;
    expect(adrEff.kind === 'missing_hp_overdrive' ? adrEff.tideRepairMultiplier : 9).toBeLessThanOrEqual(0.35);

    const salvageEff = UPGRADE_CARDS.find((c) => c.id === 'tide-armor-salvage-bounty')!.ruleHook.effects[0]!;
    expect(salvageEff.kind === 'armor_break_salvage_surge' ? salvageEff.nearbyShieldStripRatio : 9).toBeLessThanOrEqual(0.55);

    // 3. [SYS-6 -> Commit 6G] charge-capacitor clears mawbore Redline singularity (0.72/1.38/+1/1.85/1.42) while keeping heavy pierce & knockback identity and <=1.0 naked DPS
    const capEff = UPGRADE_CARDS.find((c) => c.id === 'chassis-charge-capacitor')!.ruleHook.effects[0]!;
    expect(capEff.kind).toBe('charge_release_cadence');
    if (capEff.kind === 'charge_release_cadence') {
      expect(capEff.pierceBonus, '[SYS-6 -> Commit 6G] charge-capacitor grants +1 deep pierce transformation without 20-pellet mawbore stomp').toBeGreaterThanOrEqual(1);
      expect(capEff.damageMultiplier).toBeGreaterThanOrEqual(1.35);
      expect(capEff.knockbackMultiplier).toBeGreaterThanOrEqual(1.8);
      expect(capEff.fireRateMultiplier * capEff.damageMultiplier).toBeLessThanOrEqual(1.0);
    }

    // 4. [SYS-7 -> Commit 5L R30-A4] tuning-cooling-fins capped so 5 stacks keep Tier-1 overheat <= 38s on ALL 6 turrets
    const fins = FIELD_TUNINGS.find((t) => t.id === 'tuning-cooling-fins')!;
    expect(fins.effect.kind === 'cooling_capacity' ? fins.effect.coolRateBonusRatio : 0).toBeGreaterThanOrEqual(0.006);
    expect(fins.effect.kind === 'cooling_capacity' ? fins.effect.heatCapacityBonus : 0).toBeGreaterThanOrEqual(2);

    // 5. [SYS-8 -> Commit 5E] Dead cards rescued & cold-bore armor shred bounded within validator cap (<= 0.35)
    const coldEff = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!.ruleHook.effects[0]!;
    expect(coldEff.kind === 'cold_bore_burst' ? coldEff.coldArmorShredBonus : 9).toBeLessThanOrEqual(0.35);
    const glassEff = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!.ruleHook.effects[0]!;
    expect(glassEff.kind).toBe('mutual_fragility_pact');
    if (glassEff.kind === 'mutual_fragility_pact') {
      expect(glassEff.enemyHpMultiplier).toBeLessThanOrEqual(0.82);
      expect(glassEff.incomingDamageMultiplier).toBeGreaterThanOrEqual(1.25);
      expect(glassEff.enemyHpMultiplier * glassEff.enemySpeedMultiplier).toBeGreaterThanOrEqual(0.85 - 1e-9);
    }
    const bulwarkEff = UPGRADE_CARDS.find((c) => c.id === 'survival-recoil-bulwark')!.ruleHook.effects[0]!;
    expect(bulwarkEff.kind).toBe('hold_fire_field_repair');
    if (bulwarkEff.kind === 'hold_fire_field_repair') {
      expect(bulwarkEff.holdDelaySec).toBeLessThanOrEqual(0.5);
      expect(bulwarkEff.tideRepairMultiplier).toBeGreaterThanOrEqual(0.6);
    }

    // 6. [SYS-9..SYS-12] Copy & CODEX parity
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex, '[SYS-9 / R50-1] CODEX must reflect live Ashencrown P2 1.50s barrage telegraph (7.70s cycle)').toContain('7.70s');
    expect(codex, '[SYS-9] CODEX must reflect live Ashencrown P2 10% shield').not.toContain('`18%` 盾');
    expect(codex, '[SYS-9] CODEX must reflect live Ashencrown P3 +50% Law 3 (2.175×)').toContain('2.175×');
    const ricochetCard = UPGRADE_CARDS.find((c) => c.id === 'ballistics-ricochet-edge')!;
    expect(ricochetCard.ruleHook.ruleChangeSummary, '[SYS-10] ricochet copy must cite 78.2px search scale & expansion note').toContain('78.2px');
    const shrapCard = UPGRADE_CARDS.find((c) => c.id === 'ballistics-shrapnel-deathburst')!;
    expect(shrapCard.ruleHook.ruleChangeSummary, '[SYS-11] shrapnel copy must note body-radius addition').toContain('体型半径');
    const lob = TURRETS.find((t) => t.id === 'cinderlob')!;
    expect(lob.strengths[0], '[SYS-12 -> Commit 6H] cinderlob strength must use 67px matching weakness').toContain('67px');
    const reel = TURRETS.find((t) => t.id === 'tidereel')!;
    expect(reel.strengths[1], '[SYS-12] tidereel strength must distinguish 14.3px cut vs 26px hover').toContain('14.3px');
  });

  it('[R43-D2 & R16-P2] enforces aegis_shield_discharge maxShieldForgedPerTide bounds and isolated R16 validator guards', () => {
    const withMutatedCard = (
      cardId: string,
      mutate: (c: UpgradeCardDef) => UpgradeCardDef,
    ): GameDataBundle => {
      const b = cloneBundle();
      return {
        ...b,
        cards: b.cards.map((c) => (c.id === cardId ? mutate(c) : c)),
      };
    };

    const withMutatedAegis = (patch: Record<string, number>): GameDataBundle => ({
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => {
        if (c.id !== 'survival-aegis-discharge') return c;
        const firstEff = c.ruleHook.effects[0]!;
        if (firstEff.kind !== 'aegis_shield_discharge') return c;
        return {
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [{ ...firstEff, ...patch }],
          },
        };
      }),
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
    });

    // 1. [R43-D2] maxShieldForgedPerTide must reject NaN / -5 / 0 / Infinity / < shieldRefillAmount / > 72 / 1_000_000
    for (const invalidCap of [Number.NaN, -5, 0, Number.POSITIVE_INFINITY, 2, 73, 1_000_000]) {
      const res = validateGameData(withMutatedAegis({ maxShieldForgedPerTide: invalidCap }));
      expect(
        res.errors.some((e) => e.includes('maxShieldForgedPerTide')),
        `[R43-D2] must reject maxShieldForgedPerTide=${String(invalidCap)}`,
      ).toBe(true);
    }
    for (const validCap of [4, 36, 72]) {
      const res = validateGameData(withMutatedAegis({ maxShieldForgedPerTide: validCap }));
      expect(res.ok, `[R43-D2] bundle with maxShieldForgedPerTide=${validCap} must pass validation`).toBe(true);
      expect(
        res.errors.some((e) => e.includes('maxShieldForgedPerTide')),
        `[R43-D2] must accept maxShieldForgedPerTide=${validCap}`,
      ).toBe(false);
    }
    expect(
      validateGameData(withMutatedAegis({ shieldRefillAmount: 0, maxShieldForgedPerTide: 0 })).errors.some((e) =>
        e.includes('maxShieldForgedPerTide'),
      ),
      '[R43-D2] must still reject maxShieldForgedPerTide=0 even when shieldRefillAmount=0',
    ).toBe(true);
    expect(
      validateGameData(withMutatedAegis({ shieldRefillAmount: Number.NaN, maxShieldForgedPerTide: 36 })).errors.some(
        (e) => e.includes('maxShieldForgedPerTide'),
      ),
      '[R43-D2] must not spuriously flag valid maxShieldForgedPerTide=36 when shieldRefillAmount=NaN',
    ).toBe(false);

    // 2. [SYS-1f] isolated shieldRefillAmount > shieldCostPerTrigger (7 > 6, both individually in-range)
    const badRefillGtCost = validateGameData(
      withMutatedAegis({ shieldRefillAmount: 7, shieldCostPerTrigger: 6, maxShieldForgedPerTide: 36 }),
    );
    expect(
      badRefillGtCost.errors.some((e) => e.includes('shieldRefillAmount') && e.includes('shieldCostPerTrigger')),
      '[SYS-1f] must isolate shieldRefillAmount > shieldCostPerTrigger bypass',
    ).toBe(true);

    // 3. [SYS-1d] isolated strong-snare guard (slowSpeedMultiplier < 0.50 caps knockbackMultiplier <= 0.10, while 0.15 passes <= 0.20)
    const strongSnareKbLeak = withMutatedCard('ballistics-gravity-tether', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'impact_snare_anchor',
            slowSpeedMultiplier: 0.44,
            durationSec: 3.6,
            knockbackMultiplier: 0.15,
            directDamageMultiplier: 0.96,
          },
        ],
      },
    }));
    expect(
      validateGameData(strongSnareKbLeak).errors.some(
        (e) => e.includes('impact_snare_anchor') && e.includes('0.10'),
      ),
      '[SYS-1d] must isolate strong-snare knockbackMultiplier <= 0.10 guard',
    ).toBe(true);

    // 4. [SYS-1b] isolated alternating_salvo_polarity avg KB > 1.35 (0.2 + 2.6 = 2.8 => avg 1.40)
    const avgKbLeak = withMutatedCard('chassis-alternating-barrels', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'alternating_salvo_polarity',
            oddDamageMultiplier: 0.85,
            oddArmorShredBonus: 0.65,
            oddKnockbackMultiplier: 0.2,
            evenDamageMultiplier: 1.15,
            evenKnockbackMultiplier: 2.6,
            evenArmorShredMultiplier: 0,
          },
        ],
      },
    }));
    expect(
      validateGameData(avgKbLeak).errors.some(
        (e) => e.includes('alternating_salvo_polarity') && e.includes('average knockback'),
      ),
      '[SYS-1b] must isolate average knockback <= 1.35 guard',
    ).toBe(true);

    // 5. [SYS-6] isolated charge_release_cadence guards (fireRate > 0.75 & dmg/heat > 0.98)
    const fastCharge = withMutatedCard('chassis-charge-capacitor', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'charge_release_cadence',
            fireRateMultiplier: 0.85,
            damageMultiplier: 1.15,
            pierceBonus: 2,
            knockbackMultiplier: 1.85,
            heatPerShotMultiplier: 1.35,
          },
        ],
      },
    }));
    expect(
      validateGameData(fastCharge).errors.some(
        (e) => e.includes('charge_release_cadence') && e.includes('fireRateMultiplier'),
      ),
      '[SYS-6] must reject charge_release_cadence fireRateMultiplier=0.85 > 0.75',
    ).toBe(true);

    const cheapHeatCharge = withMutatedCard('chassis-charge-capacitor', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'charge_release_cadence',
            fireRateMultiplier: 0.62,
            damageMultiplier: 1.4,
            pierceBonus: 2,
            knockbackMultiplier: 1.85,
            heatPerShotMultiplier: 1.4,
          },
        ],
      },
    }));
    expect(
      validateGameData(cheapHeatCharge).errors.some(
        (e) =>
          e.includes('charge_release_cadence') &&
          e.includes('damageMultiplier / heatPerShotMultiplier'),
      ),
      '[SYS-6] must reject charge_release_cadence dmg/heat=1.00 > 0.98',
    ).toBe(true);

    // 6. [H6] isolated dual kill-vent bounds (baseMaxCool > maxTuningCool & baseMaxCool < Tier-1 gross)
    const weakKillVentVsTuning: GameDataBundle = {
      ...withMutatedCard('chassis-kill-vent', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: [
            {
              kind: 'kill_heat_vent',
              heatRefund: 4.4,
              maxHeatRefundPerSec: 10.0,
              overheatLockCutSec: 0.14,
              maxLockCutRatio: 0.5,
              passiveCoolMultiplier: 0.59,
            },
          ],
        },
      })),
      tunings: [...FIELD_TUNINGS],
    };
    expect(
      validateGameData(weakKillVentVsTuning).errors.some(
        (e) => e.includes('kill_heat_vent') && e.includes('max-stacked cooling_capacity'),
      ),
      '[H6] must reject kill-vent passiveCoolMultiplier=0.59 where ashlance baseMaxCool <= maxTuningCool',
    ).toBe(true);

    const excessKillVentGross: GameDataBundle = {
      ...withMutatedCard('chassis-kill-vent', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: [
            {
              kind: 'kill_heat_vent',
              heatRefund: 4.4,
              maxHeatRefundPerSec: 10.6,
              overheatLockCutSec: 0.14,
              maxLockCutRatio: 0.5,
              passiveCoolMultiplier: 0.66,
            },
          ],
        },
      })),
      tunings: [...FIELD_TUNINGS],
    };
    expect(
      validateGameData(excessKillVentGross).errors.some(
        (e) => e.includes('kill_heat_vent') && e.includes('gross fire heat'),
      ),
      '[H6] must reject kill-vent maxHeatRefundPerSec=10.6 exceeding tidereel Tier-1 gross fire heat',
    ).toBe(true);

    // 7. [R16-P2 -> Commit 6H] CODEX cinderlob 3-field spec cell parity
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex, '[R16-P2 -> Commit 6H] CODEX cinderlob table row must keep 3rd slash field `0`').toContain('**`0.50s`** / **`67px`** / `0`');
  });

  it('[R17-Audit & Commit 4I] closes cold-bore Redline/tuning-spike/split bypasses, R17 card rebalances, copy parity, and Boss/Batch2B validator hooks', () => {
    const withMutatedCard = (
      cardId: string,
      mutate: (c: UpgradeCardDef) => UpgradeCardDef,
    ): GameDataBundle => {
      const b = cloneBundle();
      return {
        ...b,
        cards: b.cards.map((c) => (c.id === cardId ? mutate(c) : c)),
      };
    };

    // 1. [R17-1] cold_bore_burst must reject Redline-stacking thresholds (coldThreshold > 40) and narrow gaps (< 15)
    const redlineStackCold = withMutatedCard('chassis-cold-bore-chamber', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'cold_bore_burst',
            coldThreshold: 80,
            coldDamageMultiplier: 1.15,
            coldArmorShredBonus: 0.35,
            hotThreshold: 81,
            hotDamageMultiplier: 0.35,
            passiveCoolMultiplier: 0.92,
          },
        ],
      },
    }));
    expect(
      validateGameData(redlineStackCold).errors.some((e) => e.includes('cold_bore_burst') && e.includes('40')),
      '[R17-1] must reject coldThreshold=80 stacking inside 70-90% Redline',
    ).toBe(true);

    const narrowGapCold = withMutatedCard('chassis-cold-bore-chamber', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'cold_bore_burst',
            coldThreshold: 35,
            coldDamageMultiplier: 1.3,
            coldArmorShredBonus: 0.2,
            hotThreshold: 45,
            hotDamageMultiplier: 0.75,
            passiveCoolMultiplier: 0.9,
          },
        ],
      },
    }));
    expect(
      validateGameData(narrowGapCold).errors.some((e) => e.includes('cold_bore_burst') && e.includes('15')),
      '[R17-1] must reject hotThreshold - coldThreshold < 15 knife-edge cliff',
    ).toBe(true);

    // 2. [R17-2] Field tuning single-stack spike bypass (maxStacks=1 packing entire pooled budget into 1 pick)
    const spikedDmgTuning: GameDataBundle = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.id === 'tuning-barrel-rifling'
          ? { ...t, maxStacks: 1, effect: { kind: 'barrel_damage' as const, damageBonusRatio: 0.08 } }
          : t,
      ),
    };
    expect(
      validateGameData(spikedDmgTuning).errors.some((e) => e.includes('barrel_damage') && e.includes('0.03')),
      '[R17-2] must reject single-stack +8% barrel_damage tuning spike',
    ).toBe(true);

    const spikedCoolTuning: GameDataBundle = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.id === 'tuning-cooling-fins'
          ? { ...t, maxStacks: 1, effect: { kind: 'cooling_capacity' as const, coolRateBonusRatio: 0.09, heatCapacityBonus: 20 } }
          : t,
      ),
    };
    expect(
      validateGameData(spikedCoolTuning).errors.some((e) => e.includes('cooling_capacity') && e.includes('0.03')),
      '[R17-2] must reject single-stack +9%/+20 cooling_capacity tuning spike',
    ).toBe(true);

    // 3. [R17-3] split_projectile tight boss-melter || loophole (pierceDelta=0 with 3 * 0.483 = 1.449x)
    const tightSplitBypass = withMutatedCard('ballistics-trifurcate-prism', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'split_projectile',
            countMultiplier: 3,
            spreadAddDeg: 18,
            damageMultiplier: 0.483,
            pierceDelta: 0,
            blastRadiusMultiplier: 1,
          },
        ],
      },
    }));
    expect(
      validateGameData(tightSplitBypass).errors.some((e) => e.includes('split_projectile')),
      '[R17-3] must reject pierceDelta=0 tight boss-melter split_projectile bypass',
    ).toBe(true);

    const fractionalPierceSplit = withMutatedCard('ballistics-trifurcate-prism', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            kind: 'split_projectile',
            countMultiplier: 3,
            spreadAddDeg: 10,
            damageMultiplier: 0.416,
            pierceDelta: -0.5,
            blastRadiusMultiplier: 1,
          },
        ],
      },
    }));
    expect(
      validateGameData(fractionalPierceSplit).errors.some(
        (e) => e.includes('split_projectile') && e.includes('integer'),
      ),
      '[R17-3 / P1-2] must reject non-integer negative pierceDelta=-0.5 bypass',
    ).toBe(true);

    // 4. [R17-4..12] Rebalanced R17 base card invariants
    const counterEff = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!.ruleHook.effects[0]!;
    expect(counterEff.kind).toBe('hit_triggered_counter_salvo');
    if (counterEff.kind === 'hit_triggered_counter_salvo') {
      expect(counterEff.heatRefundOnHit).toBeLessThanOrEqual(3);
      expect(counterEff.fireStaggerSec).toBeGreaterThanOrEqual(0.25);
    }

    const ricoEff = UPGRADE_CARDS.find((c) => c.id === 'ballistics-ricochet-edge')!.ruleHook.effects[0]!;
    expect(ricoEff.kind).toBe('ricochet_on_hit');
    if (ricoEff.kind === 'ricochet_on_hit') {
      expect(ricoEff.directDamageMultiplier + ricoEff.bounces * ricoEff.bouncedDamageMultiplier).toBeLessThanOrEqual(1.55);
      expect(ricoEff.bouncedDamageMultiplier).toBeGreaterThan(ricoEff.directDamageMultiplier);
    }

    const altEff = UPGRADE_CARDS.find((c) => c.id === 'chassis-alternating-barrels')!.ruleHook.effects[0]!;
    expect(altEff.kind).toBe('alternating_salvo_polarity');
    if (altEff.kind === 'alternating_salvo_polarity') {
      expect(altEff.oddArmorShredBonus).toBeGreaterThanOrEqual(0.75);
      expect(altEff.evenDamageMultiplier).toBeGreaterThan(altEff.oddDamageMultiplier);
      expect(altEff.oddDamageMultiplier + altEff.evenDamageMultiplier).toBeLessThanOrEqual(2.0 + 1e-9);
    }

    const snareEff = UPGRADE_CARDS.find((c) => c.id === 'ballistics-gravity-tether')!.ruleHook.effects[0]!;
    expect(snareEff.kind).toBe('impact_snare_anchor');
    if (snareEff.kind === 'impact_snare_anchor') {
      expect(snareEff.slowSpeedMultiplier).toBeLessThanOrEqual(0.35);
      expect(snareEff.durationSec).toBeGreaterThanOrEqual(4.5);
    }

    const blastEff = UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast')!.ruleHook.effects[0]!;
    expect(blastEff.kind).toBe('overheat_blast');
    if (blastEff.kind === 'overheat_blast') {
      expect(blastEff.damage).toBeGreaterThanOrEqual(220);
      expect(blastEff.radius).toBeGreaterThanOrEqual(295);
      expect(blastEff.knockback).toBeGreaterThanOrEqual(220);
    }

    const bloodEff = UPGRADE_CARDS.find((c) => c.id === 'tide-blood-surge')!.ruleHook.effects[0]!;
    expect(bloodEff.kind).toBe('tide_rush_wager');
    if (bloodEff.kind === 'tide_rush_wager') {
      expect(bloodEff.spawnRateMultiplier).toBeLessThanOrEqual(1.1);
      expect(bloodEff.breachDamageTakenMultiplier).toBeLessThanOrEqual(1.48);
      expect(bloodEff.cleanClearNextTideDamageBonus).toBeGreaterThanOrEqual(0.22);
    }

    const sniperCard = UPGRADE_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')!;
    expect(sniperCard.draftPolicy.excludedTurrets).toContain('cinderlob');

    // 5. [R17-13..16] Copy & CODEX parity
    const bloodCard = UPGRADE_CARDS.find((c) => c.id === 'tide-blood-surge')!;
    expect(bloodCard.ruleHook.tradeoffSummary, '[R17-13] must not leak 普通拖灰').not.toContain('普通拖灰');
    expect(bloodCard.ruleHook.tradeoffSummary, '[R17-13] must use official name 痂灰蠕者').toContain('痂灰蠕者');
    const killVentCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
    expect(killVentCard.ruleHook.tradeoffSummary, '[R17-14] must specify 2/3 档高档连射').toContain('2/3 档');
    const maw = TURRETS.find((t) => t.id === 'mawbore')!;
    expect(maw.strengths[0], '[R17-15] mawbore must say 距炮台中心 220 像素').toContain('距炮台中心 220');
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex, '[R17-13] CODEX must not leak 普通拖灰').not.toContain('普通拖灰');
    expect(codex, '[R17-15] CODEX must say 距炮台中心 220px').toContain('距炮台中心 `220px`');

    // 6. [Boss-Unblock] tidebringer.phases[].summon.ashlingId allows expansionAshlings IDs while rejecting bogus IDs
    const expAshId = EXPANSION_ASHLINGS[0]!.id;
    const withIronspineSummon = (ashlingId: string): GameDataBundle => ({
      ...cloneBundle(),
      expansionAshlings: [...EXPANSION_ASHLINGS],
      tidebringers: TIDEBRINGERS.map((tb) => {
        if (tb.id !== 'tidebringer-ironspine') return tb;
        const [p0, p1, p2] = tb.phases;
        return {
          ...tb,
          phases: [
            p0,
            p1.summon !== undefined ? { ...p1, summon: { ...p1.summon, ashlingId } } : p1,
            p2,
          ] as const,
        };
      }),
    });
    expect(
      validateGameData(withIronspineSummon(expAshId)).errors.some((e) =>
        e.includes('does not exist in ashlings'),
      ),
      `[Boss-Unblock] must allow expansion ashling "${expAshId}" in tidebringer.phases[].summon`,
    ).toBe(false);

    expect(
      validateGameData(withIronspineSummon('ghost-ashling-999')).errors.some((e) =>
        e.includes('ghost-ashling-999'),
      ),
      '[Boss-Unblock] must still reject unknown summon ashlingId',
    ).toBe(true);

    // 7. [Cards-Batch2B-Unblock] Pre-registered Batch 2B expansion effect kinds validate bounds cleanly
    const makeBatch2BCard = (
      id: string,
      name: string,
      targetRule: UpgradeCardDef['ruleHook']['targetRule'],
      trigger: UpgradeCardDef['ruleHook']['trigger'],
      effect: Readonly<Record<string, unknown>>,
      exclusiveGroup?: string,
    ): ExpansionUpgradeCardDef =>
      ({
        id,
        name,
        category: 'chassis',
        archetype: EXPANSION_UPGRADE_CARDS[0]!.archetype,
        oneLiner: '改写开火节奏并引入明确代价，用于验证批二乙预置校验契约。',
        rarity: 'rare',
        tags: ['batch2b_probe'],
        ruleHook: {
          targetRule,
          trigger,
          ruleChangeSummary: '批二乙预置校验验证卡，用于确保新机制规则契约在合主前即受守门。',
          playstyleShift: '通过全新操作节奏改变输出与控场习惯并承担明确代价。',
          tradeoffSummary: '存在明确机制与数值代价，避免无条件白嫖。',
          effects: [effect],
        },
        draftPolicy: {
          minTide: 1,
          maxStacks: 1,
          powerBudget: 6,
          ...(exclusiveGroup !== undefined ? { exclusiveGroup } : {}),
          ...(effect?.['kind'] === 'furnace_overpressure_chamber'
            ? { excludedTurrets: ['cinderlob', 'mawbore', 'ashrain', 'tidereel'] }
            : effect?.['kind'] === 'vacuum_slipstream_lane'
              ? { excludedTurrets: ['cinderlob', 'ashrain', 'mawbore', 'ridgebreaker'] }
              : effect?.['kind'] === 'capacitor_five_hit_strike'
                ? { excludedTurrets: ['cinderlob', 'mawbore'] }
                : {}),
        },
      }) as unknown as ExpansionUpgradeCardDef;

    const batch2bCards: ExpansionUpgradeCardDef[] = [
      makeBatch2BCard(
        'chassis-furnace-overpressure',
        '窑压蓄爆膛',
        'heat_cycle',
        'on_overheat',
        {
          kind: 'furnace_overpressure_chamber',
          heatPerStack: 13,
          maxStacks: 5,
          idleResetSec: 3.0,
          directDamageBonusPerStack: 0.04,
          blastRadiusRoadUnits: 240,
          blastDamagePerStack: 55,
          blastDamageCap: 280,
          blastArmorShred: 0.5,
          tier3SpreadAddDeg: 6,
        },
        'overheat_stance',
      ),
      makeBatch2BCard(
        'ballistics-vacuum-slipstream',
        '穿幕真空槽',
        'projectile_trajectory',
        'on_hit',
        {
          kind: 'vacuum_slipstream_lane',
          minDistinctHits: 3,
          laneDurationSec: 3.0,
          laneWidthRoadUnits: 72,
          maxActiveLanes: 2,
          pullSpeedRoadUnitsPerSec: 80,
          bossInLaneDamageBonus: 0.16,
          knockbackMultiplier: 0,
          heatPerShotMultiplier: 1.08,
        },
      ),
      makeBatch2BCard(
        'ballistics-resonance-crater',
        '同点共振坑',
        'impact_trigger',
        'on_hit',
        {
          kind: 'resonance_crater_anchor',
          anchorRadiusRoadUnits: 64,
          anchorDurationSec: 4.0,
          requiredStacks: 4,
          maxStacksPerVolley: 1,
          cooldownSec: 1.2,
          craterRadiusRoadUnits: 160,
          damageScalePerStack: 0.45,
          maxDamageCap: 240,
          armorShred: 0.45,
          knockbackRoadUnits: 90,
          offAnchorDamageMultiplier: 0.88,
        },
      ),
      makeBatch2BCard(
        'ballistics-capacitor-strike',
        '蓄荷五击雷',
        'damage_scaling_condition',
        'on_hit',
        {
          kind: 'capacitor_five_hit_strike',
          hitsRequired: 5,
          maxHitsPerVolley: 2,
          cooldownSec: 0.5,
          chainRadiusRoadUnits: 180,
          maxHops: 3,
          baseDamage: 45,
          baseDamageScale: 0.8,
          critConversionScale: 1.2,
          damageCap: 180,
          armorShred: 0.5,
          stunDurationSec: 0.35,
          stunImmunitySec: 2.0,
        },
      ),
      makeBatch2BCard(
        'survival-slag-mine-stake',
        '震雷地桩',
        'defense_response',
        'on_fire',
        {
          kind: 'slag_mine_stake_deploy',
          spawnIntervalSec: 3.2,
          activeFireSpanSec: 1.5,
          armingDelaySec: 0.6,
          stakeLifetimeSec: 14,
          maxActiveStakes: 3,
          proximityTriggerRoadUnits: 65,
          proximityDamage: 75,
          proximityBlastRoadUnits: 110,
          proximityArmorShred: 0.35,
          empoweredDamage: 165,
          empoweredBlastRoadUnits: 170,
          empoweredArmorShred: 0.55,
          empoweredKnockbackRoadUnits: 120,
          burnRadiusRoadUnits: 70,
          burnDurationSec: 2.0,
          burnDps: 14,
          projectileSpeedMultiplier: 0.88,
          mortarFuseAddSec: 0.08,
          directDamageMultiplier: 0.94,
        },
      ),
    ];

    // Batch 2B cards are now officially registered in EXPANSION_UPGRADE_CARDS (20 total);
    // verify both the live 20-card official bundle and the Commit 4I synthetic Batch 2B fixtures
    // (filtering out live Batch 2B kinds when injecting synthetic positive/negative probes).
    expect(
      validateGameData(cloneBundle()).errors,
      '[Cards-Batch2B-Unblock] live official 20-card EXPANSION_UPGRADE_CARDS bundle must pass validateGameData with 0 errors',
    ).toEqual([]);

    const batch2bEffectKinds = new Set([
      'furnace_overpressure_chamber',
      'vacuum_slipstream_lane',
      'resonance_crater_anchor',
      'capacitor_five_hit_strike',
      'slag_mine_stake_deploy',
    ]);
    const nonBatch2bExpansionCards = EXPANSION_UPGRADE_CARDS.filter(
      (c) => !c.ruleHook.effects.some((e) => batch2bEffectKinds.has(e.kind)),
    );

    const batch2bBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: [...nonBatch2bExpansionCards, ...batch2bCards],
    };
    expect(
      validateGameData(batch2bBundle).errors,
      '[Cards-Batch2B-Unblock] all 5 valid Batch 2B expansion cards must pass validateGameData with 0 errors',
    ).toEqual([]);

    // Negative check: Batch 2B vacuum_slipstream_lane with free heat (<= 1.0) must be rejected
    const badBatch2bBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: [
        ...nonBatch2bExpansionCards,
        makeBatch2BCard('ballistics-vacuum-slipstream', '穿幕真空槽', 'projectile_trajectory', 'on_hit', {
          kind: 'vacuum_slipstream_lane',
          minDistinctHits: 3,
          laneDurationSec: 3.0,
          laneWidthRoadUnits: 72,
          maxActiveLanes: 2,
          pullSpeedRoadUnitsPerSec: 80,
          knockbackMultiplier: 0,
          heatPerShotMultiplier: 1.0,
        }),
      ],
    };
    expect(
      validateGameData(badBatch2bBundle).errors.some(
        (e) => e.includes('vacuum_slipstream_lane') && e.includes('heatPerShotMultiplier'),
      ),
      '[Cards-Batch2B-Unblock] must reject vacuum_slipstream_lane with heatPerShotMultiplier <= 1',
    ).toBe(true);

    // Additional Batch 2B & malformed-effect negative guards (P1-3, P2-1, P2-2)
    const unknownExpKindBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: [
        ...nonBatch2bExpansionCards,
        makeBatch2BCard('chassis-unknown-probe', '未知探测卡', 'heat_cycle', 'on_fire', {
          kind: 'totally_unknown_effect',
        }),
      ],
    };
    expect(
      validateGameData(unknownExpKindBundle).errors.some((e) => e.includes('unrecognized expansion effect kind')),
      '[P2-1] must still reject truly unknown expansion effect kind',
    ).toBe(true);

    const nullExpEffectBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: [
        ...nonBatch2bExpansionCards,
        makeBatch2BCard(
          'chassis-null-effect-probe',
          '空效果探测卡',
          'heat_cycle',
          'on_fire',
          null as unknown as Readonly<Record<string, unknown>>,
        ),
      ],
    };
    expect(
      validateGameData(nullExpEffectBundle).errors.some((e) => e.includes('non-null object')),
      '[P1-3] must reject null expansion effect cleanly without throwing TypeError',
    ).toBe(true);

    const badFurnaceAndCrossFields: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: [
        ...nonBatch2bExpansionCards,
        makeBatch2BCard('chassis-furnace-overpressure', '窑压蓄爆膛', 'heat_cycle', 'on_overheat', {
          kind: 'furnace_overpressure_chamber',
          heatPerStack: 20,
          maxStacks: 5,
          idleResetSec: 3.0,
          directDamageBonusPerStack: 0.1,
          blastRadiusRoadUnits: 240,
          blastDamagePerStack: 55,
          blastDamageCap: 280,
          blastArmorShred: 0.5,
          tier3SpreadAddDeg: 6,
        }),
        makeBatch2BCard('ballistics-resonance-crater', '同点共振坑', 'impact_trigger', 'on_hit', {
          kind: 'resonance_crater_anchor',
          anchorRadiusRoadUnits: 64,
          anchorDurationSec: 4.0,
          requiredStacks: 3,
          maxStacksPerVolley: 3,
          cooldownSec: 1.2,
          craterRadiusRoadUnits: 160,
          damageScalePerStack: 0.45,
          maxDamageCap: 240,
          armorShred: 0.45,
          knockbackRoadUnits: 90,
          offAnchorDamageMultiplier: 0.88,
        }),
        makeBatch2BCard('ballistics-capacitor-strike', '蓄荷五击雷', 'damage_scaling_condition', 'on_hit', {
          kind: 'capacitor_five_hit_strike',
          hitsRequired: 4,
          maxHitsPerVolley: 4,
          cooldownSec: 0.5,
          chainRadiusRoadUnits: 180,
          maxHops: 3,
          baseDamage: 45,
          baseDamageScale: 0.8,
          critConversionScale: 1.2,
          damageCap: 260,
          armorShred: 0.5,
          stunDurationSec: 1.0,
          stunImmunitySec: 1.0,
        }),
        makeBatch2BCard('survival-slag-mine-stake', '震雷地桩', 'defense_response', 'on_fire', {
          kind: 'slag_mine_stake_deploy',
          spawnIntervalSec: 3.2,
          activeFireSpanSec: 1.5,
          armingDelaySec: 3.0,
          stakeLifetimeSec: 2.5,
          maxActiveStakes: 3,
          proximityTriggerRoadUnits: 65,
          proximityDamage: 75,
          proximityBlastRoadUnits: 110,
          proximityArmorShred: 0.35,
          empoweredDamage: 165,
          empoweredBlastRoadUnits: 170,
          empoweredArmorShred: 0.55,
          empoweredKnockbackRoadUnits: 120,
          burnDurationSec: 2.0,
          burnDps: 14,
          projectileSpeedMultiplier: 0.88,
          mortarFuseAddSec: 0.08,
        }),
      ],
    };
    const crossRes = validateGameData(badFurnaceAndCrossFields);
    expect(crossRes.errors.some((e) => e.includes('furnace_overpressure_chamber') && e.includes('overheat_stance'))).toBe(true);
    expect(crossRes.errors.some((e) => e.includes('furnace_overpressure_chamber') && e.includes('0.35'))).toBe(true);
    expect(crossRes.errors.some((e) => e.includes('resonance_crater_anchor') && e.includes('maxStacksPerVolley'))).toBe(true);
    expect(crossRes.errors.some((e) => e.includes('capacitor_five_hit_strike') && e.includes('maxHitsPerVolley'))).toBe(true);
    expect(crossRes.errors.some((e) => e.includes('capacitor_five_hit_strike') && e.includes('stunImmunitySec'))).toBe(true);
    expect(crossRes.errors.some((e) => e.includes('slag_mine_stake_deploy') && e.includes('stakeLifetimeSec'))).toBe(true);
  });

  it('[R18-Audit] enforces pain_shackle/Batch2B bounds, slag_mine burn-source whitelist, expansion ashling/T10/debut/EHP guards, tuning non-dominance, Commit 4J rebalances, and CODEX 60Hz parity', () => {
    // 1. [R18-1 / P0] pain_shackle_link optional directDamageMultiplier & armorShred bypass rejection
    const badPainShackleBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => {
        if (c.id !== 'ballistics-pain-shackle') return c;
        const e0 = c.ruleHook.effects[0]!;
        if (e0.kind !== 'pain_shackle_link') return c;
        return {
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: [
              {
                ...e0,
                directDamageMultiplier: 10.0,
                armorShred: 1.0,
              },
            ],
          },
        };
      }),
    };
    const badPainErrors = validateGameData(badPainShackleBundle).errors;
    expect(
      badPainErrors.some((e) => e.includes('pain_shackle_link') && e.includes('directDamageMultiplier')),
      '[R18-1] must reject pain_shackle_link directDamageMultiplier > 1.0 stat-stick smuggling',
    ).toBe(true);
    expect(
      badPainErrors.some((e) => e.includes('pain_shackle_link') && e.includes('armorShred')),
      '[R18-1] must reject pain_shackle_link armorShred > 0.75',
    ).toBe(true);

    // 2. [R18-2 / P0] Tightened Batch 2B stat-stick caps + slag_mine_stake_deploy burn-source whitelist
    const makeExpProbe = (
      id: string,
      name: string,
      targetRule: UpgradeCardDef['ruleHook']['targetRule'],
      trigger: UpgradeCardDef['ruleHook']['trigger'],
      effect: Readonly<Record<string, unknown>>,
      policyExtra?: Partial<ExpansionUpgradeCardDef['draftPolicy']>,
    ): ExpansionUpgradeCardDef => ({
      id,
      name,
      category: 'chassis',
      archetype: 'thermal',
      rarity: 'rare',
      oneLiner: '高热触发独立机制并承担硬代价',
      tags: ['probe_r18'],
      ruleHook: {
        targetRule,
        trigger,
        ruleChangeSummary: '触发规则改写机制，同时承担明确硬代价。',
        playstyleShift: '从常规连续倾泻转为围绕触发窗口与硬代价节奏打法。',
        tradeoffSummary: '未按机制节奏操作将承受明显硬代价惩罚。',
        effects: [effect as unknown as ExpansionUpgradeCardDef['ruleHook']['effects'][number]],
      },
      draftPolicy: {
        minTide: 1,
        maxStacks: 1,
        powerBudget: 6,
        ...policyExtra,
      },
    });

    const b2bProbeKinds = new Set([
      'furnace_overpressure_chamber',
      'capacitor_five_hit_strike',
      'slag_mine_stake_deploy',
    ]);
    const expNoB2b = EXPANSION_UPGRADE_CARDS.filter(
      (c) => !c.ruleHook.effects.some((e) => b2bProbeKinds.has(e.kind)),
    );
    const looseBatch2bBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: [
        ...expNoB2b,
        makeExpProbe(
          'chassis-furnace-overpressure',
          '窑压蓄爆膛',
          'heat_cycle',
          'on_overheat',
          {
            kind: 'furnace_overpressure_chamber',
            heatPerStack: 0.001,
            maxStacks: 2,
            idleResetSec: 3.0,
            directDamageBonusPerStack: 0.12,
            blastRadiusRoadUnits: 240,
            blastDamagePerStack: 55,
            blastDamageCap: 400,
            blastArmorShred: 0.5,
            tier3SpreadAddDeg: 2,
          },
          { exclusiveGroup: 'overheat_stance' },
        ),
        makeExpProbe('ballistics-capacitor-strike', '蓄荷五击雷', 'damage_scaling_condition', 'on_hit', {
          kind: 'capacitor_five_hit_strike',
          hitsRequired: 3,
          maxHitsPerVolley: 2,
          cooldownSec: 0.2,
          chainRadiusRoadUnits: 180,
          maxHops: 6,
          baseDamage: 45,
          baseDamageScale: 0.8,
          critConversionScale: 1.2,
          damageCap: 350,
          armorShred: 0.5,
          stunDurationSec: 1.0,
          stunImmunitySec: 1.5,
        }),
        makeExpProbe('survival-slag-mine-stake', '震雷地桩', 'defense_response', 'on_fire', {
          kind: 'slag_mine_stake_deploy',
          spawnIntervalSec: 1.5,
          activeFireSpanSec: 1.5,
          armingDelaySec: 0.5,
          stakeLifetimeSec: 8.0,
          maxActiveStakes: 3,
          proximityTriggerRoadUnits: 65,
          proximityDamage: 75,
          proximityBlastRoadUnits: 110,
          proximityArmorShred: 0.35,
          empoweredDamage: 280,
          empoweredBlastRoadUnits: 170,
          empoweredArmorShred: 0.55,
          empoweredKnockbackRoadUnits: 120,
          burnDurationSec: 2.0,
          burnDps: 35,
          projectileSpeedMultiplier: 0.96,
          mortarFuseAddSec: 0.08,
        }),
      ],
    };
    const looseB2bErrors = validateGameData(looseBatch2bBundle).errors;
    expect(looseB2bErrors.some((e) => e.includes('furnace_overpressure_chamber') && e.includes('heatPerStack'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('furnace_overpressure_chamber') && e.includes('directDamageBonusPerStack'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('furnace_overpressure_chamber') && e.includes('blastDamageCap'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('furnace_overpressure_chamber') && e.includes('tier3SpreadAddDeg'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('capacitor_five_hit_strike') && e.includes('hitsRequired'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('capacitor_five_hit_strike') && e.includes('cooldownSec'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('capacitor_five_hit_strike') && e.includes('maxHops'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('capacitor_five_hit_strike') && e.includes('damageCap'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('capacitor_five_hit_strike') && e.includes('stunDurationSec'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('capacitor_five_hit_strike') && e.includes('stunImmunitySec'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('slag_mine_stake_deploy') && e.includes('spawnIntervalSec'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('slag_mine_stake_deploy') && e.includes('empoweredDamage'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('slag_mine_stake_deploy') && e.includes('burnDps'))).toBe(true);
    expect(looseB2bErrors.some((e) => e.includes('slag_mine_stake_deploy') && e.includes('projectileSpeedMultiplier'))).toBe(true);

    // slag_mine_stake_deploy counts as valid burn source for requiresBurnSource=true & armingGraceSec cross-check
    const validStake = makeExpProbe('survival-slag-mine-stake', '震雷地桩', 'defense_response', 'on_fire', {
      kind: 'slag_mine_stake_deploy',
      spawnIntervalSec: 3.2,
      activeFireSpanSec: 1.5,
      armingDelaySec: 0.45,
      stakeLifetimeSec: 8.0,
      maxActiveStakes: 3,
      proximityTriggerRoadUnits: 65,
      proximityDamage: 75,
      proximityBlastRoadUnits: 110,
      proximityArmorShred: 0.35,
      empoweredDamage: 165,
      empoweredBlastRoadUnits: 170,
      empoweredArmorShred: 0.55,
      empoweredKnockbackRoadUnits: 120,
      burnRadiusRoadUnits: 70,
      burnDurationSec: 2.0,
      burnDps: 14,
      projectileSpeedMultiplier: 0.88,
      mortarFuseAddSec: 0.08,
      directDamageMultiplier: 0.94,
    });
    const fuelAirBase = EXPANSION_UPGRADE_CARDS.find((c) => c.id === 'ballistics-scorch-fuel-air')!;
    const fuelAirBaseEff = fuelAirBase.ruleHook.effects[0]!;
    const fuelAirOnlyStakeBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: [
        validStake,
        {
          ...fuelAirBase,
          id: 'ballistics-scorch-fuel-air-probe',
          ruleHook: {
            ...fuelAirBase.ruleHook,
            effects: [
              fuelAirBaseEff.kind === 'scorch_fuel_air_blast'
                ? { ...fuelAirBaseEff, armingGraceSec: 0.3 }
                : fuelAirBaseEff,
            ],
          },
          draftPolicy: { ...fuelAirBase.draftPolicy, requiresBurnSource: true, excludedTurrets: ['cinderlob'] },
        },
      ],
    };
    expect(
      validateGameData(fuelAirOnlyStakeBundle).errors,
      '[R18-2] requiresBurnSource=true must recognize slag_mine_stake_deploy as a valid burn source',
    ).toEqual([]);

    const badStakeArmBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: [
        validStake,
        {
          ...fuelAirBase,
          id: 'ballistics-scorch-fuel-air-bad-arm',
          ruleHook: {
            ...fuelAirBase.ruleHook,
            effects: [
              fuelAirBaseEff.kind === 'scorch_fuel_air_blast'
                ? { ...fuelAirBaseEff, armingGraceSec: 2.0 }
                : fuelAirBaseEff,
            ],
          },
          draftPolicy: { ...fuelAirBase.draftPolicy, requiresBurnSource: true, excludedTurrets: ['cinderlob'] },
        },
      ],
    };
    expect(
      validateGameData(badStakeArmBundle).errors.some(
        (e) => e.includes('scorch_fuel_air_blast') && e.includes('armingGraceSec') && e.includes('survival-slag-mine-stake'),
      ),
      '[R18-2] scorch_fuel_air_blast must cross-check armingGraceSec against slag_mine_stake_deploy burnDurationSec',
    ).toBe(true);

    // 3. [R18-3 / P1] Expansion ashling archetype/selfDestruct/T10 zero-armored/early-debut/T20 EHP warning
    const badExpAshlingsBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionAshlings: [
        { ...EXPANSION_ASHLINGS[0]!, id: 'bad-armored', shield: 0, shieldBlocksPierce: false, unshieldedHardness: undefined },
        { ...EXPANSION_ASHLINGS[1]!, id: 'bad-spitter', attackRange: 0 },
        { ...EXPANSION_ASHLINGS[3]!, id: 'bad-selfdestruct', attackRange: 200, contactDamage: 40, turretHeatOnHit: 35 },
        {
          ...EXPANSION_ASHLINGS[0]!,
          id: 'bad-splitter',
          archetype: 'splitter',
          shield: 0,
          shieldDamageReduction: 0,
          shieldBlocksPierce: false,
          unshieldedHardness: undefined,
          splitIntoId: 'bad-splitter',
          splitCount: 1,
        },
      ],
      ashlingDebutByTide: undefined,
      expansionTideReplacements: undefined,
    };
    const badAshErrors = validateGameData(badExpAshlingsBundle).errors;
    expect(badAshErrors.some((e) => e.includes('bad-armored') && e.includes('armored'))).toBe(true);
    expect(badAshErrors.some((e) => e.includes('bad-spitter') && e.includes('spitter'))).toBe(true);
    expect(badAshErrors.some((e) => e.includes('bad-selfdestruct') && e.includes('selfDestructOnAttack'))).toBe(true);
    expect(badAshErrors.some((e) => e.includes('bad-splitter') && e.includes('split'))).toBe(true);

    const t10ArmoredLeakBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: {
        ...EXPANSION_TIDE_REPLACEMENTS,
        10: {
          tideNumber: 10,
          introducedIds: ['slag-aegis'],
          reduceCounts: { 'ember-spitter': 1 },
          addGroups: [{ ashlingId: 'slag-aegis', count: 2, startDelaySec: 1, intervalSec: 3 }],
        },
        6: {
          tideNumber: 6,
          introducedIds: ['slag-aegis', 'flare-skitter'],
          reduceCounts: { 'slag-carapace': 1 },
          addGroups: [
            { ashlingId: 'slag-aegis', count: 1, startDelaySec: 0.4, intervalSec: 4 },
            { ashlingId: 'flare-skitter', count: 2, startDelaySec: 1, intervalSec: 2 },
          ],
        },
      },
    };
    const leakErrors = validateGameData(t10ArmoredLeakBundle).errors;
    expect(
      leakErrors.some((e) => e.includes('expansionTideReplacements[10]') && e.includes('Tide 10')),
      '[R18-3] must reject armored/shielded unit added to Tide 10',
    ).toBe(true);
    expect(
      leakErrors.some((e) => e.includes('expansionTideReplacements[6]') && e.includes('debutTide')),
      '[R18-3] must reject spawning expansion ashling before its debutTide',
    ).toBe(true);

    const liveFullRes = validateGameData({
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS,
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
    });
    expect(liveFullRes.errors).toEqual([]);
    const inflatedT20Bundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS,
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: {
        ...EXPANSION_TIDE_REPLACEMENTS,
        20: {
          tideNumber: 20,
          introducedIds: ['kiln-ram'],
          reduceCounts: {},
          addGroups: [{ ashlingId: 'kiln-ram', count: 14, startDelaySec: 2, intervalSec: 2 }],
        },
      },
    };
    const inflatedT20Res = validateGameData(inflatedT20Bundle);
    expect(
      liveFullRes.warnings.some(
        (w) =>
          (w.includes('expansionTideReplacements[15]') ||
            w.includes('expansionTideReplacements[20]')) &&
          w.includes('non-boss EHP'),
      ),
      '[R18-3 / R24-3] live T15/T20 expansion schedules stay within non-boss EHP warning threshold after Commit 33 relief',
    ).toBe(false);
    expect(
      inflatedT20Res.warnings.some((w) => w.includes('expansionTideReplacements[20]') && w.includes('non-boss EHP')),
      '[R18-3 / R24-3] must emit non-boss EHP warning on synthetic inflated Tide 20 when non-boss EHP exceeds 1.5x Tidebringer scaled HP',
    ).toBe(true);

    // 4. [R18-4 / P1 & R23-5] Cross-card overheat_blast x redline_governor_valve warning (with live engine.ts 0.72x damper) & FIELD_TUNINGS non-dominance
    const inflatedGovBlastBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-overheat-blast'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'overheat_blast' ? { ...e, damage: 370 } : e,
                ),
              },
            }
          : c,
      ),
    };
    expect(
      validateGameData(inflatedGovBlastBundle).warnings.some(
        (w) => w.includes('chassis-redline-governor') && w.includes('overheat_blast'),
      ),
      '[R18-4 / R23-5] must warn when damped redline_governor_valve + overheat_blast exceeds 72 cycle AoE DPS',
    ).toBe(true);

    const dominatedTuningBundle: GameDataBundle = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.id === 'tuning-barrel-rifling'
          ? { ...t, effect: { kind: 'barrel_damage' as const, damageBonusRatio: 0.011 } }
          : t,
      ),
    };
    expect(
      validateGameData(dominatedTuningBundle).errors.some(
        (e) => e.includes('barrel_damage') && e.includes('fire_cadence'),
      ),
      '[R18-4] must reject barrel_damage dominated by fire_cadence with heatPerShotMultiplier < 1',
    ).toBe(true);
    const barrelTuning = FIELD_TUNINGS.find((t) => t.id === 'tuning-barrel-rifling')!;
    expect(barrelTuning.effect.kind === 'barrel_damage' ? barrelTuning.effect.damageBonusRatio : 0).toBeGreaterThanOrEqual(0.014);

    // 5. [R18-5 -> Commit 5E] Rebalanced cards & copy parity
    const glass = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!.ruleHook.effects[0]!;
    expect(glass.kind === 'mutual_fragility_pact' ? glass.enemyHpMultiplier : 0).toBeGreaterThanOrEqual(0.75);
    expect(glass.kind === 'mutual_fragility_pact' ? glass.incomingDamageMultiplier : 0).toBeGreaterThanOrEqual(1.25);

    const salvage = UPGRADE_CARDS.find((c) => c.id === 'tide-armor-salvage-bounty')!.ruleHook.effects[0]!;
    if (salvage.kind === 'armor_break_salvage_surge') {
      expect(salvage.pulseRadius).toBeLessThanOrEqual(190);
      expect(salvage.nearbyShieldStripRatio).toBeGreaterThanOrEqual(0.4523);
    }

    const counterCard = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
    expect(counterCard.ruleHook.tradeoffSummary).toContain('红线');
    expect(counterCard.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(160);

    const sniper = UPGRADE_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')!.ruleHook.effects[0]!;
    if (sniper.kind === 'long_range_acceleration') {
      expect(sniper.farThreshold).toBe(650);
      expect(sniper.farDamageMultiplier).toBeGreaterThanOrEqual(1.16);
      expect(sniper.farCritChanceBonus).toBeGreaterThanOrEqual(0.14);
      expect(sniper.nearThreshold).toBeLessThanOrEqual(350);
      expect(sniper.nearDamageMultiplier).toBeGreaterThanOrEqual(0.7);
    }

    const blast = UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast')!.ruleHook.effects[0]!;
    if (blast.kind === 'overheat_blast') {
      expect(blast.knockback).toBeGreaterThanOrEqual(250);
    }

    const bulwark = UPGRADE_CARDS.find((c) => c.id === 'survival-recoil-bulwark')!.ruleHook.effects[0]!;
    expect(bulwark.kind === 'hold_fire_field_repair' ? bulwark.tideRepairMultiplier : 0).toBeGreaterThanOrEqual(0.7);

    const coldCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    const coldEffCheck = coldCard.ruleHook.effects[0]!;
    const coldThrLabel = coldEffCheck.kind === 'cold_bore_burst' ? coldEffCheck.coldThreshold : 30;
    expect(coldCard.ruleHook.ruleChangeSummary).toContain(`热量不超过 ${coldThrLabel}%`);
    expect(coldCard.ruleHook.ruleChangeSummary).not.toContain(`热量低于 ${coldThrLabel}%`);

    const ablativeCard = UPGRADE_CARDS.find((c) => c.id === 'survival-ablative-plates')!;
    expect(ablativeCard.ruleHook.playstyleShift).toContain('执潮者连锤');
    expect(ablativeCard.ruleHook.playstyleShift).not.toContain('首领连锤');

    const chokeCard = UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!;
    expect(chokeCard.ruleHook.ruleChangeSummary).toContain('不含执潮者');

    const splitHarvestCard = UPGRADE_CARDS.find((c) => c.id === 'tide-split-harvest')!;
    expect(splitHarvestCard.ruleHook.ruleChangeSummary).toContain('灰巢重母');
    expect(splitHarvestCard.ruleHook.ruleChangeSummary).toContain('掠灰疾足');
    expect(splitHarvestCard.ruleHook.ruleChangeSummary).not.toContain('燃冲虫');
    expect(splitHarvestCard.ruleHook.tradeoffSummary).not.toContain('燃冲虫');

    // [R18-P2] Extra validator branch coverage: slag_mine 0.91 tax, expansion maxSprinterSpeed, expansionAshlings splitIntoId cycle/dangling
    const slagMineSoftTaxBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: [
        ...expNoB2b,
        makeExpProbe('survival-slag-mine-stake', '震雷地桩', 'defense_response', 'on_fire', {
          kind: 'slag_mine_stake_deploy',
          spawnIntervalSec: 3.5,
          activeFireSpanSec: 1.5,
          armingDelaySec: 0.4,
          stakeLifetimeSec: 12,
          maxActiveStakes: 3,
          proximityTriggerRoadUnits: 45,
          proximityDamage: 40,
          proximityBlastRoadUnits: 80,
          proximityArmorShred: 0.35,
          empoweredDamage: 120,
          empoweredBlastRoadUnits: 120,
          empoweredArmorShred: 0.45,
          empoweredKnockbackRoadUnits: 60,
          burnDurationSec: 1.5,
          burnDps: 12,
          projectileSpeedMultiplier: 0.91,
          mortarFuseAddSec: 0.1,
        }),
      ],
    };
    expect(
      validateGameData(slagMineSoftTaxBundle).errors.some(
        (e) => e.includes('slag_mine_stake_deploy') && e.includes('projectileSpeedMultiplier > 0.90'),
      ),
      '[R18-P2] slag_mine_stake_deploy projSpeed 0.91 without direct/heat tax must fail',
    ).toBe(true);

    // Ensure expansion sprinter speed=180 (traverse 5.56s < ashrain overheat_blast silence 5.75s) triggers maxSprinterSpeed check
    const fastExpSprinterBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionAshlings: EXPANSION_ASHLINGS.map((a) =>
        a.id === 'flare-skitter' ? { ...a, speed: 180 } : a,
      ),
    };
    expect(
      validateGameData(fastExpSprinterBundle).errors.some(
        (e) => e.includes('overheat_blast') && e.includes('sprinter full-highway traversal'),
      ),
      '[R18-P2] expansion sprinter speed must be included in maxSprinterSpeed check',
    ).toBe(true);

    const badExpSplitBundle: GameDataBundle = {
      ...cloneBundle(),
      expansionAshlings: EXPANSION_ASHLINGS.map((a) =>
        a.id === 'cinder-brood'
          ? { ...a, splitIntoId: 'nonexistent-offspring' as typeof a.splitIntoId }
          : a,
      ),
    };
    expect(
      validateGameData(badExpSplitBundle).errors.some(
        (e) => e.includes('cinder-brood') && e.includes('splitIntoId'),
      ),
      '[R18-P2] dangling expansionAshlings splitIntoId must fail',
    ).toBe(true);

    const cyclicExpSplitBundle: GameDataBundle = {
      ...cloneBundle(),
      ashlings: ASHLINGS.map((a) =>
        a.id === 'fissure-husk'
          ? { ...a, splitIntoId: 'cinder-brood' as typeof a.splitIntoId }
          : a,
      ),
      expansionAshlings: EXPANSION_ASHLINGS.map((a) =>
        a.id === 'cinder-brood'
          ? { ...a, splitIntoId: 'fissure-husk' as typeof a.splitIntoId }
          : a,
      ),
    };
    expect(
      validateGameData(cyclicExpSplitBundle).errors.some(
        (e) => e.includes('cinder-brood') && e.includes('forms a cycle'),
      ),
      '[R18-P2] multi-hop cyclic expansionAshlings splitIntoId must fail',
    ).toBe(true);

    // 6. [R18-6 / P1] CODEX.md 60Hz burnZones fix, Redline/Law 3 matrix column, and #7-#12 expansion ashlings table
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex, '[R18-6] CODEX must not falsely claim burnZones inherits 碎壳殉爆 >72% 0.84x').not.toContain('与 `碎壳殉爆 >72% 0.84x` 词条');
    expect(codex, '[R18-6] CODEX §3.6 must disclose burnZones does not inherit corpse_shrapnel >72%').toContain('不继承（实机 `engine.ts` 焦区不走健康目标衰减）');
    expect(codex, '[R18-6] CODEX §3.6 must document Redline/Law 3 inheritance').toContain('红线 `+45%` / 三律 `+50%`');
    expect(codex, '[R18-6] CODEX must not contain stale 焦区诚实继承减速/殉爆减伤词条').not.toContain('焦区诚实继承减速/殉爆减伤词条');
    expect(codex, '[R18-6] CODEX must not contain non-existent 燃冲虫').not.toContain('燃冲虫');
    for (const id of ['slag-aegis', 'scorch-hexer', 'ash-warder', 'flare-skitter', 'cinder-brood', 'kiln-ram']) {
      expect(codex, `[R18-6] CODEX §5.1 must document expansion ashling ${id}`).toContain(id);
    }
  });

  it('[R19-Audit / Commit 4K] enforces typed Batch 2B field/DPS/reachability guards, conflictsWithCardIds & summon-override validation, cooling-fins/barrier warnings, #13 copy & CODEX §4 parity', () => {
    const withMutatedExpansion = (
      cardId: string,
      mutate: (c: ExpansionUpgradeCardDef) => ExpansionUpgradeCardDef,
    ): GameDataBundle => ({
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => (c.id === cardId ? mutate(c) : c)),
    });

    // 1. [A1-1] vacuum_slipstream_lane: bossInLaneDamageBonus & minDistinctHits <= pierce & delayed_mortar exclusion
    const badVacuumBossBonus = withMutatedExpansion('ballistics-vacuum-slipstream', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            ...(c.ruleHook.effects[0] as Extract<ExpansionUpgradeCardDef['ruleHook']['effects'][number], { kind: 'vacuum_slipstream_lane' }>),
            bossInLaneDamageBonus: 99,
          },
        ],
      },
    }));
    expect(
      validateGameData(badVacuumBossBonus).errors.some(
        (e) => e.includes('vacuum_slipstream_lane') && e.includes('bossInLaneDamageBonus'),
      ),
      '[R19-A1] must reject vacuum_slipstream_lane bossInLaneDamageBonus > 0.50',
    ).toBe(true);

    const badVacuumMortar = withMutatedExpansion('ballistics-vacuum-slipstream', (c) => ({
      ...c,
      draftPolicy: {
        ...c.draftPolicy,
        excludedTurrets: ['ashrain', 'mawbore', 'ridgebreaker'],
      },
    }));
    expect(
      validateGameData(badVacuumMortar).errors.some(
        (e) => e.includes('vacuum_slipstream_lane') && (e.includes('cinderlob') || e.includes('pierce')),
      ),
      '[R19-A1] must reject vacuum_slipstream_lane when un-excluded turret cannot satisfy minDistinctHits <= pierce or is delayed_mortar',
    ).toBe(true);

    // 2. [A1-2] slag_mine_stake_deploy: burnRadiusRoadUnits validation
    const badStakeBurnRadius = withMutatedExpansion('ballistics-slag-mine-stake', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            ...(c.ruleHook.effects[0] as Extract<ExpansionUpgradeCardDef['ruleHook']['effects'][number], { kind: 'slag_mine_stake_deploy' }>),
            burnRadiusRoadUnits: -10,
          },
        ],
      },
    }));
    expect(
      validateGameData(badStakeBurnRadius).errors.some(
        (e) => e.includes('slag_mine_stake_deploy') && e.includes('burnRadiusRoadUnits'),
      ),
      '[R19-A1] must reject slag_mine_stake_deploy burnRadiusRoadUnits <= 0',
    ).toBe(true);

    // 3. [A1-3] furnace_overpressure_chamber: single-cycle reachability (<=75), 60Hz cycle AoE DPS (<=72), and sprinter-traverse silence guard
    const unreachableFurnace = withMutatedExpansion('chassis-furnace-overpressure', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            ...(c.ruleHook.effects[0] as Extract<ExpansionUpgradeCardDef['ruleHook']['effects'][number], { kind: 'furnace_overpressure_chamber' }>),
            heatPerStack: 20,
            maxStacks: 5,
          },
        ],
      },
    }));
    expect(
      validateGameData(unreachableFurnace).errors.some(
        (e) => e.includes('furnace_overpressure_chamber') && e.includes('75'),
      ),
      '[R19-A1] must reject furnace_overpressure_chamber heatPerStack*maxStacks > 75 unreachable in 1 cycle from 25% unlock',
    ).toBe(true);

    const tidereelFurnace = withMutatedExpansion('chassis-furnace-overpressure', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            ...(c.ruleHook.effects[0] as Extract<ExpansionUpgradeCardDef['ruleHook']['effects'][number], { kind: 'furnace_overpressure_chamber' }>),
            blastDamagePerStack: 48,
            blastDamageCap: 240,
          },
        ],
      },
      draftPolicy: {
        ...c.draftPolicy,
        excludedTurrets: ['cinderlob', 'mawbore', 'ashrain'],
      },
    }));
    expect(
      validateGameData(tidereelFurnace).errors.some(
        (e) => e.includes('furnace_overpressure_chamber') && e.includes('tidereel'),
      ),
      '[R19-A1 / P1-1] must reject furnace_overpressure_chamber blastCap=240 un-excluding tidereel under true 1.9x Tier-3 heat (cycle AoE DPS > 72)',
    ).toBe(true);

    const longLockFurnace = withMutatedExpansion('chassis-furnace-overpressure', (c) => ({
      ...c,
      draftPolicy: {
        ...c.draftPolicy,
        excludedTurrets: ['mawbore', 'ashrain', 'tidereel'],
      },
    }));
    expect(
      validateGameData(longLockFurnace).errors.some(
        (e) => e.includes('furnace_overpressure_chamber') && e.includes('cinderlob'),
      ),
      '[R19-A1] must reject furnace_overpressure_chamber un-excluding long-lock cinderlob (>= sprinter traverse)',
    ).toBe(true);

    // 4. [A1-4] capacitor_five_hit_strike: mortar/scatter exclusion & total chain burst cap (damageCap * maxHops <= 600)
    const mortarCapacitor = withMutatedExpansion('ballistics-capacitor-strike', (c) => ({
      ...c,
      draftPolicy: { ...c.draftPolicy, excludedTurrets: ['mawbore'] },
    }));
    expect(
      validateGameData(mortarCapacitor).errors.some(
        (e) => e.includes('capacitor_five_hit_strike') && e.includes('cinderlob'),
      ),
      '[R19-A1] must reject capacitor_five_hit_strike un-excluding delayed_mortar',
    ).toBe(true);

    const bloatedCapacitor = withMutatedExpansion('ballistics-capacitor-strike', (c) => ({
      ...c,
      ruleHook: {
        ...c.ruleHook,
        effects: [
          {
            ...(c.ruleHook.effects[0] as Extract<ExpansionUpgradeCardDef['ruleHook']['effects'][number], { kind: 'capacitor_five_hit_strike' }>),
            damageCap: 250,
            maxHops: 4,
          },
        ],
      },
    }));
    expect(
      validateGameData(bloatedCapacitor).errors.some(
        (e) => e.includes('capacitor_five_hit_strike') && e.includes('damageCap * maxHops'),
      ),
      '[R19-A1] must reject capacitor_five_hit_strike damageCap * maxHops > 600',
    ).toBe(true);

    // 5. [A1-5] conflictsWithCardIds validation & cardVisualMeta synergyPartnerIds anti-collision
    const badConflictId = withMutatedExpansion('ballistics-casing-bypass', (c) => ({
      ...c,
      draftPolicy: {
        ...c.draftPolicy,
        conflictsWithCardIds: ['nonexistent-card-id'],
      },
    }));
    expect(
      validateGameData(badConflictId).errors.some(
        (e) => e.includes('conflictsWithCardIds') && e.includes('nonexistent-card-id'),
      ),
      '[R19-A1] must reject unknown ID in conflictsWithCardIds',
    ).toBe(true);

    const collidingSynergyMeta: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: {
        ...CARD_VISUAL_META_BY_ID,
        'ballistics-casing-bypass': {
          ...CARD_VISUAL_META_BY_ID['ballistics-casing-bypass']!,
          synergyPartnerIds: ['tide-armor-salvage-bounty'],
        },
      },
    };
    expect(
      validateGameData(collidingSynergyMeta).warnings.some(
        (w) => w.includes('ballistics-casing-bypass') && w.includes('conflictsWithCardIds'),
      ),
      '[R19-A1] must warn when cardVisualMeta.synergyPartnerIds collides with conflictsWithCardIds',
    ).toBe(true);

    // 6. [A1-6] tidebringerExpansionSummonOverrides validation (live passes 0 errors, bad ashlingId/flankOffset fails)
    const liveWithOverrides = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
    });
    expect(liveWithOverrides.errors, '[R19-A1] live TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES must pass with 0 errors').toEqual([]);

    const badSummonOverride = validateGameData({
      ...cloneBundle(),
      expansionAshlings: EXPANSION_ASHLINGS,
      tidebringerExpansionSummonOverrides: {
        ...TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
        'tidebringer-breachfang': {
          2: {
            ashlingId: 'unknown-summon-species',
            onEnterCount: 2,
            periodicCount: 1,
            intervalSec: 7.5,
            maxTotalSummons: 5,
            flankOffset: 260,
          },
        },
      },
    });
    expect(
      badSummonOverride.errors.some((e) => e.includes('unknown-summon-species')),
      '[R19-A1] must reject unknown ashlingId in tidebringerExpansionSummonOverrides',
    ).toBe(true);
    expect(
      badSummonOverride.errors.some((e) => e.includes('flankOffset')),
      '[R19-A1] must reject out-of-bounds flankOffset in tidebringerExpansionSummonOverrides',
    ).toBe(true);

    // 7. [A1-7 -> Commit 5L R30-A4 / Q8 R30-B1] Live cooling-fins stays <= 38s (legacy 0.017/+4 hard-errors); ungrouped barrier stacking warns on synthetic pre-Q8 cap=48 while live Q8 cap=36 clears it
    expect(
      liveWithOverrides.warnings.some((w) => w.includes('tuning-cooling-fins')),
      '[R19-A1 / R30-A4] live 5x cooling-fins stays <= 38s on all 6 turrets with 0 warnings',
    ).toBe(false);
    const legacyOverTunedFins = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.id === 'tuning-cooling-fins'
          ? { ...t, effect: { kind: 'cooling_capacity' as const, coolRateBonusRatio: 0.017, heatCapacityBonus: 4 } }
          : t,
      ),
    });
    expect(
      legacyOverTunedFins.errors.some((e) => e.includes('tuning-cooling-fins') && e.includes('mawbore') && e.includes('> 38s')),
      '[R19-A1 / R30-A4 -> Commit 6H] legacy 0.017/+4 5x cooling-fins hard-errors for mawbore/tidereel Tier-1 sustain (>38s)',
    ).toBe(true);
    const legacy48BarrierRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-aegis-discharge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'aegis_shield_discharge' ? { ...e, minMaxBarrier: 48 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      legacy48BarrierRes.errors.some((e) => e.includes('barrier') && e.includes('survival-aegis-discharge')),
      '[R19-A1 / Commit 5N] must hard-error ungrouped cross-card barrier stacking (cap=48 > 36)',
    ).toBe(true);
    expect(
      liveWithOverrides.errors.some((e) => e.includes('barrier') && e.includes('survival-aegis-discharge')),
      '[Q8 / R30-B1 / Commit 5N] live #49 (minMaxBarrier=36) clears cross-card barrier stacking error',
    ).toBe(false);

    // 8. [A4/A5] #13 ablative-plates tide-start reset copy & CODEX §4 / §5.3 parity
    const ablative = UPGRADE_CARDS.find((c) => c.id === 'survival-ablative-plates')!;
    expect(ablative.ruleHook.ruleChangeSummary).toContain('换潮自动回满');
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex, '[R19-A4] CODEX §4 must not contain stale 潮修提至 60%').not.toContain('潮修提至 `60%`');
    expect(codex, '[R19-A4] CODEX §4 must not contain stale 熔芯泄爆 232 / 300 / 230').not.toContain('熔芯泄爆 `232 / 300 / 230`');
    expect(codex, '[R19-A4] CODEX §4 must not contain stale 破甲熔炉 215').not.toContain('破甲熔炉 `215`');
    expect(codex, '[R19-A4] CODEX §4 must not contain stale 薄壳死斗 78%/1.10x/1.28x').not.toContain('薄壳死斗 `78%/1.10x/1.28x`');
    expect(codex, '[R19-A4] CODEX must include #24 窑压蓄爆膛 in overheat_stance').toContain('窑压蓄爆膛');
    expect(codex, '[R19-A4] CODEX §5.3 must document TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES').toContain('TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES');
  });

  it('[R20-A1 / Commit 5A] Draft Engine v2 enforces requiresBurnSource, bidirectional conflictsWithCardIds, anti-repeat, dry-streak pity, and proportional 40-card fairness', () => {
    const allCards = ALL_UPGRADE_CARDS;
    const fuelAir = allCards.find((c) => c.id === 'ballistics-scorch-fuel-air')!;
    const casingBypass = allCards.find((c) => c.id === 'ballistics-casing-bypass')!;
    const salvageBounty = allCards.find((c) => c.id === 'tide-armor-salvage-bounty')!;

    // 1. requiresBurnSource & canDraftCard / hasBuildBurnSource (including explicit overrides & NaN stacks)
    expect(hasBuildBurnSource('ridgebreaker', new Map(), allCards)).toBe(false);
    expect(hasBuildBurnSource('cinderlob', new Map(), allCards)).toBe(true);
    expect(
      hasBuildBurnSource('ridgebreaker', new Map([['ballistics-ember-detonator', Number.NaN]]), allCards),
    ).toBe(false);
    expect(
      hasBuildBurnSource('ridgebreaker', new Map([['ballistics-ember-detonator', 1]]), allCards),
    ).toBe(true);
    expect(canDraftCard(fuelAir, allCards, 'ridgebreaker', 10, new Map())).toBe(false);
    expect(canDraftCard(fuelAir, allCards, 'cinderlob', 10, new Map())).toBe(true);
    expect(
      canDraftCard(fuelAir, allCards, 'ridgebreaker', 10, new Map(), undefined, { hasBurnSource: true }),
    ).toBe(true);
    expect(
      canDraftCard(fuelAir, allCards, 'cinderlob', 10, new Map(), undefined, { hasBurnSource: false }),
    ).toBe(false);
    expect(
      canDraftCard(fuelAir, allCards, 'cinderlob', 10, new Map(), undefined, {
        canDraftCard: (c) => c.id !== 'ballistics-scorch-fuel-air',
      }),
    ).toBe(false);

    const ridgeEligibleNoBurn = filterEligibleCards(allCards, 'ridgebreaker', 10, new Map());
    expect(
      ridgeEligibleNoBurn.some((c) => c.id === 'ballistics-scorch-fuel-air'),
      '[R20-A1] non-burn ridgebreaker must NOT be offered #37 scorch-fuel-air',
    ).toBe(false);

    const cinderEligible = filterEligibleCards(allCards, 'cinderlob', 10, new Map());
    expect(
      cinderEligible.some((c) => c.id === 'ballistics-scorch-fuel-air'),
      '[R20-A1] native-burn cinderlob must unlock #37 scorch-fuel-air',
    ).toBe(true);
    const ridgeWithEmber = filterEligibleCards(
      allCards,
      'ridgebreaker',
      10,
      new Map([['ballistics-ember-detonator', 1]]),
    );
    expect(
      ridgeWithEmber.some((c) => c.id === 'ballistics-scorch-fuel-air'),
      '[R20-A1] ridgebreaker owning #36 ember-detonator must unlock #37 scorch-fuel-air',
    ).toBe(true);
    const ridgeWithSlagStake = filterEligibleCards(
      allCards,
      'ridgebreaker',
      10,
      new Map([['ballistics-slag-mine-stake', 1]]),
    );
    expect(
      ridgeWithSlagStake.some((c) => c.id === 'ballistics-scorch-fuel-air'),
      '[R20-A1] ridgebreaker owning #57 slag-mine-stake must unlock #37 scorch-fuel-air',
    ).toBe(true);

    // 2. Bidirectional conflictsWithCardIds must block #31 <-> #17 via ownedStacks AND external ownedCardIds
    const withSalvage = filterEligibleCards(
      allCards,
      'ridgebreaker',
      10,
      new Map([['tide-armor-salvage-bounty', 1]]),
    );
    expect(
      withSalvage.some((c) => c.id === 'ballistics-casing-bypass'),
      '[R20-A1] owning #17 must block #31 casing-bypass',
    ).toBe(false);
    expect(
      canDraftCard(casingBypass, allCards, 'ridgebreaker', 10, new Map([['tide-armor-salvage-bounty', 1]])),
    ).toBe(false);
    const withCasingBypass = filterEligibleCards(
      allCards,
      'ridgebreaker',
      10,
      new Map([['ballistics-casing-bypass', 1]]),
    );
    expect(
      withCasingBypass.some((c) => c.id === 'tide-armor-salvage-bounty'),
      '[R20-A1] owning #31 casing-bypass must bidirectionally block #17 salvage-bounty',
    ).toBe(false);
    expect(
      canDraftCard(salvageBounty, allCards, 'ridgebreaker', 10, new Map([['ballistics-casing-bypass', 1]])),
    ).toBe(false);
    expect(
      canDraftCard(salvageBounty, allCards, 'ridgebreaker', 10, new Map(), undefined, {
        ownedCardIds: new Set(['ballistics-casing-bypass']),
      }),
    ).toBe(false);

    // 3. Soft anti-repeat (recentOfferedCardIds), tiny-pool fallback, conflict-aware viableAnchors & dry-streak pity
    const antiRepeatRng = createRng(424242);
    const firstOffer = generateDraftOffer({
      cards: allCards,
      turretId: 'ridgebreaker',
      tideNumber: 8,
      ownedStacks: new Map(),
      offerCount: 3,
      rng: antiRepeatRng,
    });
    const recentIds = firstOffer.choices.map((c) => c.id);
    const secondOffer = generateDraftOffer({
      cards: allCards,
      turretId: 'ridgebreaker',
      tideNumber: 10,
      ownedStacks: new Map(),
      offerCount: 3,
      rng: antiRepeatRng,
      recentOfferedCardIds: recentIds,
    });
    expect(
      secondOffer.choices.some((c) => recentIds.includes(c.id)),
      '[R20-A1] recentOfferedCardIds must avoid repeating previous draft cards when fresh alternatives exist',
    ).toBe(false);

    // Tiny pool where all 3 cards were recent still returns all 3 without starving, and preserves distinctRuleTargets
    const tinyThree = UPGRADE_CARDS.slice(0, 3);
    const tinyFallback = generateDraftOffer({
      cards: tinyThree,
      turretId: 'ridgebreaker',
      tideNumber: 10,
      ownedStacks: new Map(),
      offerCount: 3,
      rng: createRng(101),
      recentOfferedCardIds: tinyThree.map((c) => c.id),
    });
    expect(tinyFallback.choices).toHaveLength(3);

    // Conflict-aware viableAnchors: [A(5, conflicts B), B(5), C(7), D(9), E(9)] must never pick A/B and blow spread to 4
    const baseTemplate = UPGRADE_CARDS[1]!;
    const conflictBandPool: UpgradeCardDef[] = [
      { ...baseTemplate, id: 'cb-a', category: 'chassis', draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5, conflictsWithCardIds: ['cb-b'] } },
      { ...baseTemplate, id: 'cb-b', category: 'ballistics', draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 5 } },
      { ...baseTemplate, id: 'cb-c', category: 'survival', draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 7 } },
      { ...baseTemplate, id: 'cb-d', category: 'tide', draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 9 } },
      { ...baseTemplate, id: 'cb-e', category: 'chassis', draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 9 } },
    ];
    for (let s = 0; s < 30; s++) {
      const cbOffer = generateDraftOffer({
        cards: conflictBandPool,
        turretId: 'ridgebreaker',
        tideNumber: 10,
        ownedStacks: new Map(),
        offerCount: 3,
        maxBudgetSpread: 2,
        rng: createRng(8800 + s),
      });
      expect(cbOffer.budgetSpread).toBeLessThanOrEqual(2);
      const ids = new Set(cbOffer.choices.map((c) => c.id));
      expect(ids.has('cb-a') && ids.has('cb-b')).toBe(false);
    }

    // Explicit categoryBalanceMode: 'strict' vs 'proportional'
    const strictModeOffer = generateDraftOffer({
      cards: allCards,
      turretId: 'ridgebreaker',
      tideNumber: 10,
      ownedStacks: new Map(),
      offerCount: 3,
      rng: createRng(555),
      categoryBalanceMode: 'strict',
    });
    const propModeOffer = generateDraftOffer({
      cards: allCards,
      turretId: 'ridgebreaker',
      tideNumber: 10,
      ownedStacks: new Map(),
      offerCount: 3,
      rng: createRng(555),
      categoryBalanceMode: 'proportional',
    });
    expect(strictModeOffer.distinctCategories).toBe(3);
    expect(propModeOffer.distinctCategories).toBeGreaterThanOrEqual(2);

    const expansionIds = new Set(EXPANSION_UPGRADE_CARDS.map((c) => c.id));
    for (let s = 0; s < 30; s++) {
      const pityOffer = generateDraftOffer({
        cards: allCards,
        turretId: 'ridgebreaker',
        tideNumber: 10,
        ownedStacks: new Map(),
        offerCount: 3,
        rng: createRng(7000 + s),
        preferredCardIds: expansionIds,
      });
      expect(
        pityOffer.choices.some((c) => expansionIds.has(c.id)),
        '[R20-A1] preferredCardIds dry-streak pity must guarantee at least 1 preferred slot',
      ).toBe(true);
      expect(pityOffer.budgetSpread).toBeLessThanOrEqual(2);
      expect(pityOffer.distinctCategories).toBeGreaterThanOrEqual(2);
    }

    // 4. Full 40-card 6,000-offer draft audit via runDraftAudit (structural eligibility ratio ~1.54x vs 2.70x strict round-robin)
    const audit40 = runDraftAudit({
      data: cloneBundle(),
      cards: allCards,
      offersPerTurret: 1000,
      baseSeed: 20261205,
    });
    expect(audit40.deadBurnSourceOffers, '[R20-A1] 40-card draft must emit 0 dead #37 burn-source leaks').toBe(0);
    expect(audit40.conflictOffers, '[R20-A1] 40-card draft must emit 0 owned or intra-offer #31/#17 conflicts').toBe(0);
    expect(audit40.zeroOfferCardIds, '[R20-A1] all 40 cards must appear in draft audit').toEqual([]);
    expect(audit40.budgetSpreadLe2Rate, '[R20-A1] 40-card budgetSpread <= 2 rate').toBeGreaterThanOrEqual(0.98);
    expect(audit40.distinctCategoriesGe2Rate, '[R20-A1] 40-card distinctCategories >= 2 rate').toBeGreaterThanOrEqual(0.98);
    expect(audit40.distinctRuleTargetsGe2Rate, '[R20-A1] 40-card distinctRuleTargets >= 2 rate').toBeGreaterThanOrEqual(0.98);
    expect(
      audit40.categorySkewRatio,
      `[R20-A1] 40-card per-card category skew (${audit40.categorySkewRatio.toFixed(2)}x) must stay <= 1.62x`,
    ).toBeLessThanOrEqual(1.62);

    // 5. [R20-A5 / Commit 5B -> 5E] Lock-safe dead/trap card rescues (#07 cold-bore, #20 glass-bounty)
    const coldBoreCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    const coldBoreEff = coldBoreCard.ruleHook.effects[0]!;
    expect(coldBoreEff.kind).toBe('cold_bore_burst');
    if (coldBoreEff.kind === 'cold_bore_burst') {
      expect(coldBoreEff.coldThreshold).toBeGreaterThanOrEqual(25);
      expect(coldBoreEff.coldArmorShredBonus).toBeGreaterThanOrEqual(0.35);
      expect(coldBoreEff.hotThreshold).toBeGreaterThanOrEqual(48);
      expect(coldBoreEff.hotDamageMultiplier).toBeGreaterThanOrEqual(0.73);
    }
    const glassCard = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!;
    const glassEff = glassCard.ruleHook.effects[0]!;
    expect(glassEff.kind).toBe('mutual_fragility_pact');
    if (glassEff.kind === 'mutual_fragility_pact') {
      expect(glassEff.enemyHpMultiplier).toBeLessThanOrEqual(0.79);
      expect(glassEff.incomingDamageMultiplier).toBeLessThanOrEqual(1.25);
    }
  });

  it('[R21-A2/A5 / Commit 5C] enforces ownedCardIds maxStacks, turret-filtered auto category mode, and core-card conflictsWithCardIds/requiresBurnSource validation', () => {
    // 1. [R21-A2b] evaluateCardEligibility must honor context.ownedCardIds for maxStacks and exclusiveGroup self-stacking
    const eligWithOwnedId = filterEligibleCards(
      UPGRADE_CARDS,
      'ridgebreaker',
      2,
      new Map(),
      new Set(),
      { ownedCardIds: new Set(['ballistics-trifurcate-prism']) },
    );
    expect(
      eligWithOwnedId.some((c) => c.id === 'ballistics-trifurcate-prism'),
      '[R21-A2b] maxStacks=1 card present in context.ownedCardIds must be excluded even with empty ownedStacks',
    ).toBe(false);

    const stackTemplate = UPGRADE_CARDS[1]!;
    const stackableSelf: UpgradeCardDef = {
      ...stackTemplate,
      id: 'r21-stackable-self',
      draftPolicy: { minTide: 1, maxStacks: 2, powerBudget: 5, exclusiveGroup: 'r21-grp' },
    };
    const stackableSibling: UpgradeCardDef = {
      ...stackTemplate,
      id: 'r21-stackable-sibling',
      draftPolicy: { minTide: 1, maxStacks: 2, powerBudget: 5, exclusiveGroup: 'r21-grp' },
    };
    const stackPool = [stackableSelf, stackableSibling];
    expect(
      canDraftCard(stackableSelf, stackPool, 'ridgebreaker', 2, new Map(), new Set(['r21-grp']), {
        ownedCardIds: new Set(['r21-stackable-self']),
      }),
      '[R21-A2b] maxStacks=2 card owned via ownedCardIds must still self-stack in its own exclusiveGroup',
    ).toBe(true);
    expect(
      canDraftCard(stackableSibling, stackPool, 'ridgebreaker', 2, new Map(), new Set(['r21-grp']), {
        ownedCardIds: new Set(['r21-stackable-self']),
      }),
      '[R21-A2b] sibling card in exclusiveGroup owned via ownedCardIds must be blocked',
    ).toBe(false);

    // 2. [R21-A2a] resolveUseProportionalMode('auto') must inspect turret/tide-filtered eligible pool (cinderlob base pool is 5/5/3/1)
    const cinderCounts = new Map<string, number>();
    const cinderRng = createRng(20261129);
    const cinderOffers = 1000;
    for (let i = 0; i < cinderOffers; i++) {
      const offer = generateDraftOffer({
        cards: UPGRADE_CARDS,
        turretId: 'cinderlob',
        tideNumber: 6,
        ownedStacks: new Map(),
        offerCount: 3,
        rng: cinderRng,
        categoryBalanceMode: 'auto',
      });
      expect(offer.budgetSpread).toBeLessThanOrEqual(2);
      expect(offer.distinctCategories).toBeGreaterThanOrEqual(2);
      for (const c of offer.choices) {
        cinderCounts.set(c.id, (cinderCounts.get(c.id) ?? 0) + 1);
      }
    }
    const tetherRate = (cinderCounts.get('ballistics-gravity-tether') ?? 0) / cinderOffers;
    const minCardCount = Math.min(...cinderCounts.values());
    const maxCardCount = Math.max(...cinderCounts.values());
    expect(
      tetherRate,
      `[R21-A2a] cinderlob sole ballistics card #11 offer rate (${(tetherRate * 100).toFixed(1)}%) must stay <= 30% under turret-filtered auto proportional mode`,
    ).toBeLessThanOrEqual(0.3);
    expect(
      maxCardCount / Math.max(1, minCardCount),
      `[R21-A2a] cinderlob single-turret offer skew (${(maxCardCount / Math.max(1, minCardCount)).toFixed(2)}x) must stay <= 2.1x`,
    ).toBeLessThanOrEqual(2.1);

    // 3. [R21-A5] validateGameData must validate conflictsWithCardIds and requiresBurnSource on core bundle.cards
    const badCoreConflicts = cloneBundle();
    const base0 = badCoreConflicts.cards[0]!;
    badCoreConflicts.cards = badCoreConflicts.cards.map((c, idx) =>
      idx === 0
        ? {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [base0.id, 'nonexistent-r21-card', 'nonexistent-r21-card'],
            },
          }
        : c,
    );
    const badCoreConflictRes = validateGameData(badCoreConflicts);
    expect(badCoreConflictRes.ok, '[R21-A5] must reject invalid conflictsWithCardIds on core bundle.cards').toBe(
      false,
    );
    expect(
      badCoreConflictRes.errors.some((e) => e.includes('conflictsWithCardIds') && e.includes('itself')),
      '[R21-A5] must reject self-referential conflictsWithCardIds on core card',
    ).toBe(true);
    expect(
      badCoreConflictRes.errors.some((e) => e.includes('conflictsWithCardIds') && e.includes('duplicate')),
      '[R21-A5] must reject duplicate conflictsWithCardIds on core card',
    ).toBe(true);
    expect(
      badCoreConflictRes.errors.some((e) => e.includes('conflictsWithCardIds') && e.includes('nonexistent-r21-card')),
      '[R21-A5] must reject unknown card ID in core conflictsWithCardIds',
    ).toBe(true);

    const badCoreBurn = cloneBundle();
    badCoreBurn.cards = badCoreBurn.cards.map((c, idx) =>
      idx === 0
        ? {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              excludedTurrets: ['cinderlob'],
              requiresBurnSource: true,
            },
          }
        : c,
    );
    const badCoreBurnRes = validateGameData(badCoreBurn);
    expect(
      badCoreBurnRes.errors.some((e) => e.includes('requiresBurnSource') && e.includes('unreachable')),
      '[R21-A5] must reject unreachable requiresBurnSource=true on core bundle.cards',
    ).toBe(true);
  });

  it('[R22-A1/A2/A3 / Commit 5D] shuffles draft offer slots uniformly, guards requiresBurnSource against bidirectional conflicts & cycles, and validates Commit E0 elite affixes/T10 zero-armored redline', () => {
    // 1. [R22-A1] Fisher-Yates offer slot shuffle: preferredCardIds must NOT pin 100% to slot 0, and cinderlob T5 slots must be balanced
    const expIds = new Set(EXPANSION_UPGRADE_CARDS.map((c) => c.id));
    const prefSlotHits: [number, number, number] = [0, 0, 0];
    const prefRng = createRng(20261206);
    const prefTrials = 1500;
    for (let i = 0; i < prefTrials; i++) {
      const offer = generateDraftOffer({
        cards: ALL_UPGRADE_CARDS,
        turretId: 'ridgebreaker',
        tideNumber: 5,
        ownedStacks: new Map(),
        offerCount: 3,
        rng: prefRng,
        preferredCardIds: expIds,
      });
      expect(offer.choices).toHaveLength(3);
      for (let s = 0; s < 3; s++) {
        if (expIds.has(offer.choices[s]!.id)) {
          prefSlotHits[s as 0 | 1 | 2] += 1;
        }
      }
    }
    const maxPrefSlot = Math.max(...prefSlotHits);
    const minPrefSlot = Math.min(...prefSlotHits);
    expect(
      maxPrefSlot / Math.max(1, minPrefSlot),
      `[R22-A1] preferredCardIds slot ratio (${prefSlotHits.join('/')}) must be <= 1.25 (not pinned 100% to slot 0)`,
    ).toBeLessThanOrEqual(1.25);

    const cinderSlotBallistics: [number, number, number] = [0, 0, 0];
    const cinderSlotTide: [number, number, number] = [0, 0, 0];
    const cinderRng = createRng(20261206);
    const cinderTrials = 2000;
    for (let i = 0; i < cinderTrials; i++) {
      const offer = generateDraftOffer({
        cards: UPGRADE_CARDS,
        turretId: 'cinderlob',
        tideNumber: 5,
        ownedStacks: new Map(),
        offerCount: 3,
        rng: cinderRng,
        categoryBalanceMode: 'auto',
      });
      for (let s = 0; s < 3; s++) {
        const cat = offer.choices[s]!.category;
        if (cat === 'ballistics') cinderSlotBallistics[s as 0 | 1 | 2] += 1;
        if (cat === 'tide') cinderSlotTide[s as 0 | 1 | 2] += 1;
      }
    }
    expect(
      Math.max(...cinderSlotBallistics) / Math.max(1, Math.min(...cinderSlotBallistics)),
      `[R22-A1] cinderlob T5 ballistics slot distribution (${cinderSlotBallistics.join('/')}) must stay <= 1.25x across slots 0..2`,
    ).toBeLessThanOrEqual(1.25);
    expect(
      Math.max(...cinderSlotTide) / Math.max(1, Math.min(...cinderSlotTide)),
      `[R22-A1] cinderlob T5 tide slot distribution (${cinderSlotTide.join('/')}) must stay <= 1.25x across slots 0..2`,
    ).toBeLessThanOrEqual(1.25);

    const slotAudit40 = runDraftAudit({
      data: cloneBundle(),
      cards: ALL_UPGRADE_CARDS,
      offersPerTurret: 400,
      baseSeed: 20261206,
    });
    expect(
      slotAudit40.maxSlotCategorySkewRatio,
      `[R22-A1] 40-card per-slot category skew (${slotAudit40.maxSlotCategorySkewRatio?.toFixed(2)}x) must stay <= 1.20x`,
    ).toBeLessThanOrEqual(1.2);

    // 2. [R22-A2] requiresBurnSource reachability must respect forward & reverse conflictsWithCardIds and reject circular burn cards
    const baseClone = cloneBundle();
    const coreConflictBurn: GameDataBundle = {
      ...baseClone,
      cards: baseClone.cards.map((c, idx) =>
        idx === 0
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: ['cinderlob'],
                requiresBurnSource: true,
                conflictsWithCardIds: ['ballistics-ember-detonator', 'ballistics-slag-mine-stake'],
              },
            }
          : c,
      ),
      expansionCards: EXPANSION_UPGRADE_CARDS,
    };
    expect(
      validateGameData(coreConflictBurn).errors.some(
        (e) => e.includes('requiresBurnSource') && e.includes('unreachable'),
      ),
      '[R22-A2] core card with requiresBurnSource conflicting with all burn cards & excluding cinderlob must be rejected',
    ).toBe(true);

    const expRevConflictBurn: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => {
        if (c.id === 'ballistics-scorch-fuel-air') {
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, excludedTurrets: ['cinderlob'] },
          };
        }
        if (c.id === 'ballistics-ember-detonator' || c.id === 'ballistics-slag-mine-stake') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [
                ...(c.draftPolicy.conflictsWithCardIds ?? []),
                'ballistics-scorch-fuel-air',
              ],
            },
          };
        }
        return c;
      }),
    };
    expect(
      validateGameData(expRevConflictBurn).errors.some(
        (e) => e.includes('ballistics-scorch-fuel-air') && e.includes('requiresBurnSource') && e.includes('unreachable'),
      ),
      '[R22-A2] expansion card #37 blocked via reverse conflictsWithCardIds on #36/#57 with cinderlob excluded must be rejected',
    ).toBe(true);

    const circularBurn: GameDataBundle = {
      ...cloneBundle(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => {
        if (c.id === 'ballistics-scorch-fuel-air') {
          return { ...c, draftPolicy: { ...c.draftPolicy, excludedTurrets: ['cinderlob'] } };
        }
        if (c.id === 'ballistics-ember-detonator' || c.id === 'ballistics-slag-mine-stake') {
          return { ...c, draftPolicy: { ...c.draftPolicy, requiresBurnSource: true } };
        }
        return c;
      }),
    };
    expect(
      validateGameData(circularBurn).errors.some(
        (e) => e.includes('ballistics-scorch-fuel-air') && e.includes('requiresBurnSource') && e.includes('unreachable'),
      ),
      '[R22-A2] burn-source cards that themselves require requiresBurnSource=true must not satisfy reachability (circular)',
    ).toBe(true);

    // 3. [R22-A3] Commit E0 Elite Affixes validation + Tide 10 zero-armored redline
    const liveEliteRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(liveEliteRes.ok, `[R22-A3] live Commit E0 bundle must pass: ${liveEliteRes.errors.join('; ')}`).toBe(true);

    const t10BastionRes = validateGameData({
      ...cloneBundle(),
      expansionAshlings: EXPANSION_ASHLINGS,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: {
        10: [
          {
            ashlingId: 'ash-dragger',
            affixId: 'bastion',
            count: 2,
            startDelaySec: 2,
            intervalSec: 3,
          },
        ],
      },
    });
    expect(
      t10BastionRes.errors.some((e) => e.includes('eliteSchedule[10]') && e.includes('bastion')),
      '[R22-A3] must reject bastion elite on Tide 10 (zero-armored T10 redline)',
    ).toBe(true);

    const badAffixRes = validateGameData({
      ...cloneBundle(),
      expansionAshlings: EXPANSION_ASHLINGS,
      eliteAffixes: ASHLING_ELITE_AFFIXES.map((a) =>
        a.id === 'bastion'
          ? { ...a, minTide: 8, shieldDamageReductionFloor: 1.0 }
          : a.id === 'fission'
            ? { ...a, deathSpawnId: 'fissure-husk' }
            : a,
      ),
    });
    expect(
      badAffixRes.errors.some((e) => e.includes('bastion') && e.includes('minTide')),
      '[R22-A3] must reject elite affix minTide < 10/11',
    ).toBe(true);
    expect(
      badAffixRes.errors.some((e) => e.includes('bastion') && e.includes('shieldDamageReductionFloor')),
      '[R22-A3] must reject shieldDamageReductionFloor >= 1.0 (invincible shield)',
    ).toBe(true);
    expect(
      badAffixRes.errors.some((e) => e.includes('fission') && e.includes('deathSpawnId')),
      '[R22-A3] must reject splitter deathSpawnId on fission (anti-split-cycle)',
    ).toBe(true);

    // 4. [R23-2a/b/c] Harden T10 zero-armored eliteSchedule, replaceBaseCount ceiling, minTide<=19, and #22 x cooling-fins warning
    const t10ArmoredEliteRes = validateGameData({
      ...cloneBundle(),
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteSchedule: {
        10: [
          {
            ashlingId: 'slag-carapace',
            affixId: 'surge',
            count: 1,
            startDelaySec: 2,
            intervalSec: 3,
          },
        ],
        12: [
          {
            ashlingId: 'cinder-brood',
            affixId: 'fission',
            count: 1,
            startDelaySec: 2,
            intervalSec: 3,
            replaceBaseCount: 99,
          },
        ],
      },
    });
    expect(
      t10ArmoredEliteRes.errors.some((e) => e.includes('eliteSchedule[10]') && e.includes('zero-armored')),
      '[R23-2a] must reject armored/shielded ashling with non-bastion affix on Tide 10',
    ).toBe(true);
    expect(
      t10ArmoredEliteRes.errors.some((e) => e.includes('eliteSchedule[12]') && e.includes('replaceBaseCount')),
      '[R23-2a] must reject replaceBaseCount exceeding available resolved ashling count in tide',
    ).toBe(true);

    const minTide20Base = cloneBundle();
    const minTide20Res = validateGameData({
      ...minTide20Base,
      cards: minTide20Base.cards.map((c, idx) =>
        idx === 0 ? { ...c, draftPolicy: { ...c.draftPolicy, minTide: 20 } } : c,
      ),
    });
    expect(
      minTide20Res.errors.some((e) => e.includes('draftPolicy.minTide') && e.includes('1..19')),
      '[R23-2c] must reject undraftable minTide=20 rule card (max upcoming draft tide is 19)',
    ).toBe(true);
    expect(
      liveEliteRes.warnings.some((w) => w.includes('redline_governor_valve') && w.includes('tuning-cooling-fins')),
      '[R23-2b / R26-D3] Commit Q1 neutralizes tuningCoolRateBonus inside #22 Redline (no stale tidereel warning)',
    ).toBe(false);
    expect(
      liveEliteRes.warnings.some((w) => w.includes('overheat_blast') && w.includes('80.93')),
      '[R23-5] #22+#04 check must account for live engine.ts 0.72x damper (no stale 80.93 warning)',
    ).toBe(false);
  });

  it('[Commit 5E] validates Batch 3A (#26/#33/#39/#52/#59) forward effect schemas, rejects anti-stat-stick bypasses, and locks #09/#07/#12/#20 dead-card rescues', () => {
    const mkBatch3ACards = (): readonly ExpansionUpgradeCardDef[] =>
      [
        {
          id: 'chassis-cryo-inversion-core',
          name: '低温倒置核',
          category: 'chassis',
          archetype: 'thermal',
          rarity: 'rare',
          oneLiner: '低热段移入红线，高热显著降速',
          tags: ['cryo_inversion', 'low_redline', 'heat_tax'],
          ruleHook: {
            targetRule: 'heat_cycle',
            trigger: 'passive_threshold',
            ruleChangeSummary:
              '红线窗口倒置至 10%–30% 低热段；热量超过 35% 起每 +10% 降射速 9%，被动散热降至 90%，过热锁机缩短 15%。',
            playstyleShift: '放弃高热压线，转入低热段精准控温维持倒置红线。',
            tradeoffSummary: '被动散热降为 90% 且 35% 以上高热持续压降射速，贪枪输出崩盘。',
            effects: [
              {
                kind: 'cryo_inversion_redline',
                lowRedlineMinRatio: 0.1,
                lowRedlineMaxRatio: 0.3,
                hotFireRatePenaltyStartRatio: 0.35,
                hotFireRatePenaltyPer10Pct: 0.09,
                overheatLockReductionRatio: 0.15,
                passiveCoolMultiplier: 0.9,
                coldFireRateMultiplier: 1.1,
              },
            ],
          },
          draftPolicy: {
            minTide: 1,
            maxStacks: 1,
            powerBudget: 6,
            exclusiveGroup: 'redline_window_override',
            conflictsWithCardIds: [
              'chassis-cold-bore-chamber',
              'chassis-overheat-blast',
              'chassis-furnace-overpressure',
              'survival-emergency-purge-shield',
              'chassis-quench-discharge',
            ],
          },
        },
        {
          id: 'ballistics-terminal-execution',
          name: '末穿处决膛',
          category: 'ballistics',
          archetype: 'pierce',
          rarity: 'rare',
          oneLiner: '初始少一穿，末穿必暴击杀续穿',
          tags: ['terminal_pierce', 'execution_crit', 'pierce_refund'],
          ruleHook: {
            targetRule: 'projectile_trajectory',
            trigger: 'on_hit',
            ruleChangeSummary:
              '初始贯穿 -1；末次贯穿命中造成 135% 必暴伤害，击杀时返还 2 层贯穿（单弹至多返还 2 次）。',
            playstyleShift: '精确计算纵列残血站位，借末穿必暴击杀续穿贯通整列。',
            tradeoffSummary: '基础贯穿永久 -1，若末穿未触发击杀则清列能力显著缩水。',
            effects: [
              {
                kind: 'terminal_pierce_execution',
                initialPierceDelta: -1,
                terminalDamageMultiplier: 1.35,
                terminalGuaranteedCrit: true,
                killPierceRefund: 2,
                maxRefundsPerProjectile: 2,
              },
            ],
          },
          draftPolicy: {
            minTide: 3,
            maxStacks: 1,
            powerBudget: 6,
            excludedTurrets: ['cinderlob', 'ashrain', 'mawbore'],
            conflictsWithCardIds: ['ballistics-capacitor-strike', 'survival-weld-drone-bay'],
          },
        },
        {
          id: 'ballistics-cluster-cinderlets',
          name: '暴裂烬子群',
          category: 'ballistics',
          archetype: 'blast',
          rarity: 'rare',
          oneLiner: '暴击撒三烬子延时爆，封顶暴伤',
          tags: ['crit_cluster', 'cinderlets', 'crit_cap'],
          ruleHook: {
            targetRule: 'impact_trigger',
            trigger: 'on_hit',
            ruleChangeSummary:
              '暴击时（冷却 0.40 秒）在 52 路距内撒出 3 枚 0.55 秒引信烬子，40 路距爆伤上限 28（25% 破甲）；但全局暴伤上限封顶 1.28x。',
            playstyleShift: '放弃高暴伤单点，转向高频暴击引爆集群延时烬子清群。',
            tradeoffSummary: '暴击伤害倍率硬封顶 1.28x 且烬子存在 0.55 秒延迟，单点爆发大幅受限。',
            effects: [
              {
                kind: 'cluster_cinderlets_on_crit',
                cinderletCount: 3,
                triggerCooldownSec: 0.4,
                scatterRadiusRoadUnits: 52,
                blastRadiusRoadUnits: 40,
                fuseSec: 0.55,
                flatDamage: 6,
                baseDamageScale: 0.22,
                damageCap: 28,
                armorShred: 0.25,
                maxCritMultiplierCap: 1.28,
                maxGlobalCinderlets: 18,
              },
            ],
          },
          draftPolicy: {
            minTide: 3,
            maxStacks: 1,
            powerBudget: 6,
            conflictsWithCardIds: ['ballistics-capacitor-strike', 'survival-weld-drone-bay'],
          },
        },
        {
          id: 'survival-trench-baffle',
          name: '壕墙反刺板',
          category: 'survival',
          archetype: 'shield',
          rarity: 'common',
          oneLiner: '近战减伤放反刺，远程承伤大增',
          tags: ['melee_thorns', 'ranged_vulnerability', 'trench_wall'],
          ruleHook: {
            targetRule: 'defense_response',
            trigger: 'on_player_hit',
            ruleChangeSummary:
              '近战受击降至 62% 并向 120 路距释放 36 伤 58% 破甲反刺（冷却 0.70 秒）；但远程攻击承伤放大至 145%。',
            playstyleShift: '用厚实壕壁硬抗贴脸冲锋反刺清近，同时必须优先点杀一切远吐火力。',
            tradeoffSummary: '远程受击永久放大至 145%，漏放远吐酸弹或执潮者齐射将瞬间崩血。',
            effects: [
              {
                kind: 'trench_baffle_thorns',
                meleeDamageTakenMultiplier: 0.62,
                rangedDamageTakenMultiplier: 1.45,
                spikeRadiusRoadUnits: 120,
                spikeDamage: 36,
                spikeArmorShred: 0.58,
                spikeCooldownSec: 0.7,
              },
            ],
          },
          draftPolicy: {
            minTide: 3,
            maxStacks: 1,
            powerBudget: 5,
          },
        },
        {
          id: 'survival-weld-drone-bay',
          name: '焊修蜂群舱',
          category: 'survival',
          archetype: 'summon',
          rarity: 'rare',
          oneLiner: '双焊蜂补盾修壳，永久失去暴击',
          tags: ['weld_drones', 'zero_crit', 'shield_repair'],
          ruleHook: {
            targetRule: 'defense_response',
            trigger: 'passive_threshold',
            ruleChangeSummary:
              '部署 2 架焊修蜂每 4.0 秒（0 档提速 1.50x）充能 +4 护罩（上限 32/单潮 24）并修 2.0 耐久（单潮 10）；但暴击率永久归零且潮间修减至 60%。',
            playstyleShift: '彻底舍弃暴击体系，靠持续交火与 0 档巡航驱动双蜂构建持久铁壁防线。',
            tradeoffSummary: '全局暴击率锁死 0% 且潮间免费修复折损 40%，输出上限显著收窄。',
            effects: [
              {
                kind: 'weld_drone_bay',
                droneCount: 2,
                intervalSec: 4,
                tier0SpeedMultiplier: 1.5,
                activeFireSpanSec: 2.8,
                barrierGrant: 4,
                barrierCap: 24,
                maxBarrierPerTide: 24,
                hullRepairAmount: 2,
                maxHullRepairPerTide: 10,
                tideRepairMultiplier: 0.6,
                critChanceOverride: 0,
              },
            ],
          },
          draftPolicy: {
            minTide: 1,
            maxStacks: 1,
            powerBudget: 6,
            conflictsWithCardIds: [
              'ballistics-capacitor-strike',
              'ballistics-cluster-cinderlets',
              'ballistics-terminal-execution',
              'tide-split-harvest',
              'survival-emergency-purge-shield',
              'survival-aegis-discharge',
              'survival-kinetic-bulwark-slam',
            ],
          },
        },
      ] as unknown as readonly ExpansionUpgradeCardDef[];

    // 1. Canonical Batch 3A cards pass validateGameData cleanly alongside live catalog
    const batch3aCards = mkBatch3ACards();
    const batch3aIds = new Set(batch3aCards.map((c) => c.id));
    const non3AExpansion = EXPANSION_UPGRADE_CARDS.filter((c) => !batch3aIds.has(c.id));
    const okRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [...non3AExpansion, ...batch3aCards],
    });
    expect(okRes.ok, `[Commit 5E] canonical Batch 3A 5 cards must pass validateGameData: ${okRes.errors.join('; ')}`).toBe(
      true,
    );

    // 2. Negative bypass controls for all 5 Batch 3A effect kinds
    const badBatch3ACards = batch3aCards.map((c) => {
      const rawEff = c.ruleHook.effects[0] as unknown as Record<string, unknown>;
      switch (c.id) {
        case 'chassis-cryo-inversion-core':
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: ['chassis-overheat-blast'] },
            ruleHook: {
              ...c.ruleHook,
              effects: [{ ...rawEff, lowRedlineMaxRatio: 0.45, passiveCoolMultiplier: 1.0 }],
            },
          };
        case 'ballistics-terminal-execution':
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, excludedTurrets: ['cinderlob'] }, // leaves pierce=2 ashrain/mawbore!
            ruleHook: {
              ...c.ruleHook,
              effects: [{ ...rawEff, initialPierceDelta: 0, maxRefundsPerProjectile: 5 }],
            },
          };
        case 'ballistics-cluster-cinderlets':
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ ...rawEff, maxCritMultiplierCap: 1.8, maxGlobalCinderlets: 30, triggerCooldownSec: 0.1 }],
            },
          };
        case 'survival-trench-baffle':
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ ...rawEff, rangedDamageTakenMultiplier: 1.0, spikeCooldownSec: 0.2 }],
            },
          };
        case 'survival-weld-drone-bay':
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: [{ ...rawEff, critChanceOverride: 0.1, barrierCap: 48, tideRepairMultiplier: 0.9 }],
            },
          };
        default:
          return c;
      }
    }) as unknown as readonly ExpansionUpgradeCardDef[];

    const badRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [...non3AExpansion, ...badBatch3ACards],
    });
    expect(badRes.ok).toBe(false);
    expect(
      badRes.errors.some((e) => e.includes('cryo_inversion_redline') && e.includes('lowRedlineMaxRatio')),
      '[Commit 5E] must reject oversized cryo_inversion_redline window',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('cryo_inversion_redline') && e.includes('passiveCoolMultiplier')),
      '[Commit 5E] must reject cryo_inversion_redline without cooling tax',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('cryo_inversion_redline') && e.includes('chassis-cold-bore-chamber')),
      '[Commit 5E] must require cryo_inversion_redline to conflict with #07 cold-bore',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('terminal_pierce_execution') && e.includes('initialPierceDelta')),
      '[Commit 5E] must reject non-negative initialPierceDelta on #33',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('terminal_pierce_execution') && e.includes('maxRefundsPerProjectile')),
      '[Commit 5E] must reject runaway maxRefundsPerProjectile > 3 on #33',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('terminal_pierce_execution') && e.includes('ashrain')),
      '[Commit 5E] must reject unexcluded pierce=2 turret on #33 (first-hit guaranteed crit exploit)',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('cluster_cinderlets_on_crit') && e.includes('maxCritMultiplierCap')),
      '[Commit 5E] must reject loose maxCritMultiplierCap on #39',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('cluster_cinderlets_on_crit') && e.includes('maxGlobalCinderlets')),
      '[Commit 5E] must reject unbounded maxGlobalCinderlets > 24 on #39',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('cluster_cinderlets_on_crit') && e.includes('triggerCooldownSec')),
      '[Commit 5E] must reject sub-0.30s triggerCooldownSec on #39',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('trench_baffle_thorns') && e.includes('rangedDamageTakenMultiplier')),
      '[Commit 5E] must reject missing ranged vulnerability tax on #52',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('trench_baffle_thorns') && e.includes('spikeCooldownSec')),
      '[Commit 5E] must reject sub-0.50s spikeCooldownSec on #52',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('weld_drone_bay') && e.includes('critChanceOverride')),
      '[Commit 5E] must reject non-zero critChanceOverride on #59',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('weld_drone_bay') && e.includes('barrierCap')),
      '[Commit 5E] must reject barrierCap > 36 on #59',
    ).toBe(true);
    expect(
      badRes.errors.some((e) => e.includes('weld_drone_bay') && e.includes('tideRepairMultiplier')),
      '[Commit 5E] must reject missing tideRepairMultiplier tax on #59',
    ).toBe(true);

    // 3. Commit 5E lock-safe mechanism-first dead-card rescues (#09, #07, #12, #20)
    const altCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-alternating-barrels')!;
    expect(altCard.draftPolicy.excludedTurrets).toEqual(['ashrain', 'ridgebreaker']);
    const altEff = altCard.ruleHook.effects[0]!;
    expect(altEff.kind).toBe('alternating_salvo_polarity');
    if (altEff.kind === 'alternating_salvo_polarity') {
      expect(altEff.oddDamageMultiplier).toBeCloseTo(0.88, 6);
      expect(altEff.evenDamageMultiplier).toBeCloseTo(1.12, 6);
      expect(altEff.oddArmorShredBonus).toBeCloseTo(0.75, 6);
      expect(altEff.oddKnockbackMultiplier).toBe(0);
      expect(altEff.evenArmorShredMultiplier).toBe(0);
      expect(altEff.evenKnockbackMultiplier).toBeCloseTo(2.7, 6);
    }

    const coldCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    expect(coldCard.draftPolicy.excludedTurrets ?? []).toEqual(['cinderlob']);
    const coldEff = coldCard.ruleHook.effects[0]!;
    expect(coldEff.kind).toBe('cold_bore_burst');
    if (coldEff.kind === 'cold_bore_burst') {
      expect(coldEff.coldThreshold).toBe(28);
      expect(coldEff.coldDamageMultiplier).toBeCloseTo(1.49, 6);
      expect(coldEff.coldArmorShredBonus).toBeCloseTo(0.35, 6);
      expect(coldEff.hotThreshold).toBe(48);
      expect(coldEff.hotDamageMultiplier).toBeCloseTo(0.73, 6);
      expect(coldEff.passiveCoolMultiplier).toBeCloseTo(0.88, 6);
    }

    const sniperCard = UPGRADE_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')!;
    expect(sniperCard.draftPolicy.excludedTurrets).toEqual(['mawbore', 'cinderlob', 'tidereel']);
    const sniperEff = sniperCard.ruleHook.effects[0]!;
    expect(sniperEff.kind).toBe('long_range_acceleration');
    if (sniperEff.kind === 'long_range_acceleration') {
      expect(sniperEff.farThreshold).toBe(650);
      expect(sniperEff.farDamageMultiplier).toBeCloseTo(1.16, 6);
      expect(sniperEff.farCritChanceBonus).toBeCloseTo(0.14, 6);
      expect(sniperEff.nearThreshold).toBe(300);
      expect(sniperEff.nearDamageMultiplier).toBeCloseTo(0.76, 6);
    }

    const glassCard = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!;
    expect(glassCard.draftPolicy.excludedTurrets).toEqual(['ridgebreaker']);
    const glassEff = glassCard.ruleHook.effects[0]!;
    expect(glassEff.kind).toBe('mutual_fragility_pact');
    if (glassEff.kind === 'mutual_fragility_pact') {
      expect(glassEff.enemyHpMultiplier).toBeCloseTo(0.78, 6);
      expect(glassEff.incomingDamageMultiplier).toBeCloseTo(1.25, 6);
      expect(glassEff.enemySpeedMultiplier).toBeCloseTo(1.1, 6);
    }
  });

  it('[Commit 5F / R24-D2 / R66-D6 / R24-D3] cross-checks eliteSchedule against eliteVariants/debutTide, enforces semantic T10 shield redline, and closes Batch 3A #26/#59 cross-card bypasses', () => {
    // 1. [R66-D6 / R24-D2] Live full bundle (all 6/6 variants + schedule) must pass cleanly
    const liveAllElite = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(liveAllElite.ok, `[R66-D6] live 6/6 elite bundle must pass: ${liveAllElite.errors.join('; ')}`).toBe(true);

    // 1a. Unregistered (ashlingId, affixId) in eliteSchedule + entry before variant.debutTide
    const badScheduleRes = validateGameData({
      ...cloneBundle(),
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: {
        ...EXPANSION_ELITE_SCHEDULE,
        11: [
          ...(EXPANSION_ELITE_SCHEDULE[11] ?? []),
          { ashlingId: 'ash-warder', affixId: 'surge', count: 1, startDelaySec: 4, intervalSec: 3 },
          { ashlingId: 'ash-dragger', affixId: 'fission', count: 1, startDelaySec: 5, intervalSec: 3 },
        ],
      },
    });
    expect(
      badScheduleRes.errors.some((e) => e.includes('ash-dragger/fission') && e.includes('eliteVariants')),
      '[R66-D6] must reject unregistered (ashlingId, affixId) pair in eliteSchedule',
    ).toBe(true);
    expect(
      badScheduleRes.errors.some((e) => e.includes('ash-warder/surge') && e.includes('debutTide')),
      '[R66-D6] must reject eliteSchedule entry scheduled before variant.debutTide',
    ).toBe(true);

    // 1b. Duplicate (baseAshlingId, affixId), variant.debutTide < baseExpAsh.debutTide, and missing debut spawn in schedule
    const badVariantRes = validateGameData({
      ...cloneBundle(),
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: [
        ...EXPANSION_ELITE_VARIANTS.map((v) =>
          v.id === 'kiln-ram-scorch-wake' ? { ...v, debutTide: 11 } : v,
        ),
        {
          ...EXPANSION_ELITE_VARIANTS[0]!,
          id: 'cinder-brood-fission-dup',
        },
      ],
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(
      badVariantRes.errors.some((e) => e.includes('kiln-ram-scorch-wake') && e.includes('debutTide')),
      '[R24-D2] must reject variant.debutTide < base expansion ashling debutTide (11 < 13)',
    ).toBe(true);
    expect(
      badVariantRes.errors.some((e) => e.includes('cinder-brood-fission-dup') && e.includes('duplicate')),
      '[R24-D2] must reject duplicate (baseAshlingId, affixId) eliteVariants under distinct IDs',
    ).toBe(true);
    expect(
      badVariantRes.errors.some((e) => e.includes('kiln-ram-scorch-wake') && e.includes('eliteSchedule')),
      '[R24-D2] must reject registered eliteVariant missing from eliteSchedule at its debutTide',
    ).toBe(true);

    // 1c. Semantic T10 shield-granting affix redline (not hardcoded only to 'bastion')
    const semanticShieldT10 = validateGameData({
      ...cloneBundle(),
      expansionAshlings: EXPANSION_ASHLINGS,
      eliteAffixes: ASHLING_ELITE_AFFIXES.map((a) =>
        a.id === 'surge' ? { ...a, grantShieldHpRatio: 0.35, minTide: 10 } : a,
      ),
      eliteVariants: [
        {
          id: 'ash-dragger-surge-test',
          baseAshlingId: 'ash-dragger',
          affixId: 'surge',
          name: '疾袭盾测试',
          debutTide: 10,
        },
      ],
      eliteSchedule: {
        10: [{ ashlingId: 'ash-dragger', affixId: 'surge', count: 1, startDelaySec: 2, intervalSec: 3 }],
      },
    });
    expect(
      semanticShieldT10.errors.some((e) => e.includes('surge') && e.includes('T10')),
      '[R24-D2] must reject non-bastion shield-granting affix on Tide 10 (semantic zero-armored redline)',
    ).toBe(true);

    // 2. [R24-D3] Batch 3A cross-card guards: #26 <-> #22 exclusivity, #59 zero-crit conflicts, and #59 barrier stacking warning
    const mkBadCross3A = (): readonly ExpansionUpgradeCardDef[] =>
      [
        {
          id: 'chassis-cryo-inversion-core',
          name: '低温倒置核',
          category: 'chassis',
          archetype: 'thermal',
          rarity: 'rare',
          oneLiner: '低热段移入红线，高热显著降速',
          tags: ['cryo_inversion', 'low_redline', 'heat_tax'],
          ruleHook: {
            targetRule: 'heat_cycle',
            trigger: 'passive_threshold',
            ruleChangeSummary: '红线窗口倒置至 10%–30% 低热段；热量超过 35% 降射速，被动散热 90%。',
            playstyleShift: '放弃高热压线，转入低热段精准控温维持倒置红线。',
            tradeoffSummary: '被动散热降为 90% 且 35% 以上高热持续压降射速。',
            effects: [
              {
                kind: 'cryo_inversion_redline',
                lowRedlineMinRatio: 0.1,
                lowRedlineMaxRatio: 0.3,
                hotFireRatePenaltyStartRatio: 0.35,
                hotFireRatePenaltyPer10Pct: 0.09,
                overheatLockReductionRatio: 0.15,
                passiveCoolMultiplier: 0.9,
                coldFireRateMultiplier: 1.1,
              },
            ],
          },
          draftPolicy: {
            minTide: 1,
            maxStacks: 1,
            powerBudget: 6,
            exclusiveGroup: 'cryo_isolated_group', // does NOT match #22 'redline_window_override'!
            conflictsWithCardIds: ['chassis-cold-bore-chamber'],
          },
        },
        {
          id: 'ballistics-cluster-cinderlets',
          name: '暴裂烬子群',
          category: 'ballistics',
          archetype: 'blast',
          rarity: 'rare',
          oneLiner: '暴击撒三烬子延时爆，封顶暴伤',
          tags: ['crit_cluster', 'cinderlets', 'crit_cap'],
          ruleHook: {
            targetRule: 'impact_trigger',
            trigger: 'on_hit',
            ruleChangeSummary: '暴击时撒出 3 枚延时烬子，但全局暴伤上限封顶 1.28x。',
            playstyleShift: '放弃高暴伤单点，转向高频暴击引爆集群延时烬子清群。',
            tradeoffSummary: '暴击伤害倍率硬封顶 1.28x 且烬子存在 0.55 秒延迟。',
            effects: [
              {
                kind: 'cluster_cinderlets_on_crit',
                cinderletCount: 3,
                triggerCooldownSec: 0.4,
                scatterRadiusRoadUnits: 52,
                blastRadiusRoadUnits: 40,
                fuseSec: 0.55,
                flatDamage: 6,
                baseDamageScale: 0.22,
                damageCap: 28,
                armorShred: 0.25,
                maxCritMultiplierCap: 1.28,
                maxGlobalCinderlets: 18,
              },
            ],
          },
          draftPolicy: {
            minTide: 3,
            maxStacks: 1,
            powerBudget: 6,
            conflictsWithCardIds: ['ballistics-capacitor-strike'],
          },
        },
        {
          id: 'ballistics-terminal-execution',
          name: '末穿处决',
          category: 'ballistics',
          archetype: 'pierce',
          rarity: 'rare',
          oneLiner: '末层贯穿必暴处决，但穿透减一',
          tags: ['terminal_pierce', 'guaranteed_crit', 'pierce_tax'],
          ruleHook: {
            targetRule: 'projectile_behavior',
            trigger: 'on_hit',
            ruleChangeSummary: '贯穿层数减 1，但末层命中最远目标必触发暴击与额外处决增伤。',
            playstyleShift: '改用斜角精准对齐末层落点收割后排精英而非无脑串扫。',
            tradeoffSummary: '初始穿透永久减 1 且首层命中无增伤。',
            effects: [
              {
                kind: 'terminal_pierce_execution',
                initialPierceDelta: -1,
                terminalDamageMultiplier: 1.55,
                terminalArmorShredBonus: 0.25,
                terminalGuaranteedCrit: true,
                minTargetsRequired: 2,
              },
            ],
          },
          draftPolicy: {
            minTide: 3,
            maxStacks: 1,
            powerBudget: 6,
            excludedTurrets: ['ashrain', 'cinderlob', 'mawbore', 'tidereel'],
          },
        },
        {
          id: 'survival-weld-drone-bay',
          name: '焊修蜂群舱',
          category: 'survival',
          archetype: 'summon',
          rarity: 'rare',
          oneLiner: '双焊蜂补盾修壳，永久失去暴击',
          tags: ['weld_drones', 'zero_crit', 'shield_repair'],
          ruleHook: {
            targetRule: 'defense_response',
            trigger: 'passive_threshold',
            ruleChangeSummary: '部署双焊修蜂充能护罩并焊修耐久，但暴击率永久归零且潮间修减至 60%。',
            playstyleShift: '彻底舍弃暴击体系，靠持续交火与 0 档巡航驱动双蜂构建铁壁防线。',
            tradeoffSummary: '全局暴击率锁死 0% 且潮间免费修复折损 40%。',
            effects: [
              {
                kind: 'weld_drone_bay',
                droneCount: 2,
                intervalSec: 4,
                tier0SpeedMultiplier: 1.5,
                activeFireSpanSec: 2.8,
                barrierGrant: 4,
                barrierCap: 24,
                maxBarrierPerTide: 24,
                hullRepairAmount: 2,
                maxHullRepairPerTide: 10,
                tideRepairMultiplier: 0.6,
                critChanceOverride: 0,
              },
            ],
          },
          draftPolicy: {
            minTide: 1,
            maxStacks: 1,
            powerBudget: 6,
            // Deliberately omits conflicts with #44, #39, #33, #19!
          },
        },
      ] as unknown as readonly ExpansionUpgradeCardDef[];

    const badCross3ACards = mkBadCross3A();
    const badCross3AIds = new Set(badCross3ACards.map((c) => c.id));
    const badCross3ARes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [
        ...EXPANSION_UPGRADE_CARDS.filter((c) => !badCross3AIds.has(c.id)).map((c) =>
          c.draftPolicy.conflictsWithCardIds?.some((id) => badCross3AIds.has(id))
            ? {
                ...c,
                draftPolicy: {
                  ...c.draftPolicy,
                  conflictsWithCardIds: c.draftPolicy.conflictsWithCardIds.filter((id) => !badCross3AIds.has(id)),
                },
              }
            : c,
        ),
        ...badCross3ACards,
      ],
    });
    expect(
      badCross3ARes.errors.some((e) => e.includes('cryo_inversion_redline') && e.includes('chassis-redline-governor')),
      '[R24-D3] must reject #26 cryo_inversion_redline co-draftable with #22 chassis-redline-governor',
    ).toBe(true);
    expect(
      badCross3ARes.errors.some((e) => e.includes('weld_drone_bay') && e.includes('ballistics-capacitor-strike')),
      '[R24-D3] must reject #59 weld_drone_bay co-draftable with #44 ballistics-capacitor-strike',
    ).toBe(true);
    expect(
      badCross3ARes.errors.some((e) => e.includes('weld_drone_bay') && e.includes('ballistics-cluster-cinderlets')),
      '[R24-D3] must reject #59 weld_drone_bay co-draftable with #39 ballistics-cluster-cinderlets',
    ).toBe(true);
    expect(
      badCross3ARes.errors.some((e) => e.includes('weld_drone_bay') && e.includes('ballistics-terminal-execution')),
      '[R24-D3] must reject #59 weld_drone_bay co-draftable with #33 ballistics-terminal-execution (terminalGuaranteedCrit)',
    ).toBe(true);
    expect(
      badCross3ARes.errors.some((e) => e.includes('weld_drone_bay') && e.includes('tide-split-harvest')),
      '[R24-D3] must reject #59 weld_drone_bay co-draftable with #19 tide-split-harvest',
    ).toBe(true);
    const weldStackErr = badCross3ARes.errors.find(
      (e) => e.includes('survival-weld-drone-bay') && e.includes('barrier stacking'),
    );
    expect(
      weldStackErr,
      '[R24-D3 / R35-SYS-2] must emit cross-card barrier stacking ERROR when #59 weld_drone_bay co-drafts with #16/#49',
    ).toBeDefined();
    expect(
      weldStackErr?.includes('survival-aegis-discharge') && weldStackErr?.includes('survival-kinetic-bulwark-slam'),
      '[Commit 5F P2-1] barrier stacking error must NOT sum mutually exclusive #49 + #55 together',
    ).toBe(false);

    // [Commit 5F P2-1 / R26-D5 / R28-D9] Non-false-positive check: mutually exclusive #49 (12+0 forged) & #50 (10+8 Q3-R2 rebuild=18) with #59 (cap 24, per-tide 14, conflicting #16) must stay <= 36 (no warning)
    const cleanWeldBarrierRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [
        ...EXPANSION_UPGRADE_CARDS.filter((c) => c.id !== 'survival-weld-drone-bay').map((c) => {
          if (c.id === 'chassis-cryo-inversion-core') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（逆温锁冷窗内不退热）`,
            },
          } as typeof c;
        }
        if (c.id === 'survival-aegis-discharge') {
            return {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'aegis_shield_discharge'
                    ? { ...e, minMaxBarrier: 36, tideStartShield: 12, maxShieldForgedPerTide: 0 }
                    : e,
                ),
              },
            };
          }
          if (c.id === 'survival-kinetic-bulwark-slam') {
            return {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'kinetic_bulwark_slam' ? { ...e, minMaxBarrier: 36, tideStartShield: 10 } : e,
                ),
              },
            };
          }
          return c;
        }),
        {
          ...mkBadCross3A().find((c) => c.id === 'survival-weld-drone-bay')!,
          ruleHook: {
            ...mkBadCross3A().find((c) => c.id === 'survival-weld-drone-bay')!.ruleHook,
            effects: [
              {
                kind: 'weld_drone_bay',
                droneCount: 2,
                intervalSec: 4,
                tier0SpeedMultiplier: 1.5,
                activeFireSpanSec: 2.8,
                barrierGrant: 4,
                barrierCap: 24,
                maxBarrierPerTide: 14,
                hullRepairAmount: 2,
                maxHullRepairPerTide: 10,
                tideRepairMultiplier: 0.6,
                critChanceOverride: 0,
              },
            ],
          },
          draftPolicy: {
            minTide: 1,
            maxStacks: 1,
            powerBudget: 6,
            conflictsWithCardIds: [
              'survival-emergency-purge-shield',
              'ballistics-capacitor-strike',
              'tide-split-harvest',
            ],
          },
        } as unknown as ExpansionUpgradeCardDef,
      ],
    });
    expect(
      cleanWeldBarrierRes.warnings.some(
        (w) => w.includes('survival-weld-drone-bay') && w.includes('barrier stacking'),
      ),
      '[Commit 5F P2-1 / R28-D9] must NOT emit false-positive barrier stacking warning when reachable builds (14+12=26, 14+18=32) are all <= 36',
    ).toBe(false);
  });

  it('[Commit 5G / R25-D1/D2/D3/D6] closes #26/#04/#24 overheat-cycle & cryo stat-stick bypasses, #44 zero-crit conflicts vs #39/#33, #24 -25% lock cut, and #59 tide-repair rounding drift', () => {
    // 1. [R25-D1] #26 cryo_inversion_redline with lock cut > 0 must NOT co-draft with #04/#24 and must pay <= 0.90 cooling tax
    const cryoBypassCard = {
      id: 'chassis-cryo-inversion-core',
      name: '低温倒置核',
      category: 'chassis',
      archetype: 'thermal',
      rarity: 'rare',
      oneLiner: '低热段移入红线，高热显著降速',
      tags: ['cryo_inversion', 'low_redline', 'heat_tax'],
      ruleHook: {
        targetRule: 'heat_cycle',
        trigger: 'passive_threshold',
        ruleChangeSummary: '红线窗口倒置至 15%–35% 低热段，过热锁机缩短 30%，被动散热 96%。',
        playstyleShift: '放弃高热压线，转入低热段精准控温维持倒置红线。',
        tradeoffSummary: '被动散热降为 96% 且高热降射速。',
        effects: [
          {
            kind: 'cryo_inversion_redline',
            lowRedlineMinRatio: 0.15,
            lowRedlineMaxRatio: 0.35,
            hotFireRatePenaltyStartRatio: 0.4,
            hotFireRatePenaltyPer10Pct: 0.05,
            overheatLockReductionRatio: 0.3,
            passiveCoolMultiplier: 0.96,
          },
        ],
      },
      draftPolicy: {
        minTide: 1,
        maxStacks: 1,
        powerBudget: 6,
        exclusiveGroup: 'redline_window_override',
        conflictsWithCardIds: ['chassis-cold-bore-chamber'], // Deliberately omits #04 & #24!
      },
    } as unknown as ExpansionUpgradeCardDef;

    // 2. [R25-D2] #39 & #33 omitting conflict with live #44 ballistics-capacitor-strike (critChance=0)
    const cinderNoCapConflict = {
      id: 'ballistics-cluster-cinderlets',
      name: '暴裂烬子群',
      category: 'ballistics',
      archetype: 'blast',
      rarity: 'rare',
      oneLiner: '暴击撒三烬子延时爆，封顶暴伤',
      tags: ['crit_cluster', 'cinderlets', 'crit_cap'],
      ruleHook: {
        targetRule: 'impact_trigger',
        trigger: 'on_hit',
        ruleChangeSummary: '暴击撒 3 烬子，但全局暴伤上限封顶 1.28x。',
        playstyleShift: '转向高频暴击引爆集群延时烬子清群。',
        tradeoffSummary: '暴伤上限硬封顶 1.28x 且烬子存在延迟。',
        effects: [
          {
            kind: 'cluster_cinderlets_on_crit',
            cinderletCount: 3,
            triggerCooldownSec: 0.4,
            scatterRadiusRoadUnits: 52,
            blastRadiusRoadUnits: 40,
            fuseSec: 0.55,
            flatDamage: 6,
            baseDamageScale: 0.22,
            damageCap: 28,
            armorShred: 0.25,
            maxCritMultiplierCap: 1.28,
            maxGlobalCinderlets: 18,
          },
        ],
      },
      draftPolicy: {
        minTide: 3,
        maxStacks: 1,
        powerBudget: 6,
        // Deliberately omits 'ballistics-capacitor-strike'!
      },
    } as unknown as ExpansionUpgradeCardDef;

    const termNoCapConflict = {
      id: 'ballistics-terminal-execution',
      name: '末穿处决膛',
      category: 'ballistics',
      archetype: 'pierce',
      rarity: 'rare',
      oneLiner: '初始少一穿，末穿必暴击杀续穿',
      tags: ['terminal_pierce', 'execution_crit', 'pierce_refund'],
      ruleHook: {
        targetRule: 'projectile_trajectory',
        trigger: 'on_hit',
        ruleChangeSummary: '初始贯穿 -1；末次贯穿必暴并击杀续穿。',
        playstyleShift: '精确计算纵列残血站位，借末穿必暴击杀续穿贯通整列。',
        tradeoffSummary: '基础贯穿永久 -1，未触发击杀则清列缩水。',
        effects: [
          {
            kind: 'terminal_pierce_execution',
            initialPierceDelta: -1,
            terminalDamageMultiplier: 1.35,
            terminalGuaranteedCrit: true,
            killPierceRefund: 2,
            maxRefundsPerProjectile: 2,
          },
        ],
      },
      draftPolicy: {
        minTide: 3,
        maxStacks: 1,
        powerBudget: 6,
        excludedTurrets: ['cinderlob', 'ashrain', 'mawbore'],
        // Deliberately omits 'ballistics-capacitor-strike'!
      },
    } as unknown as ExpansionUpgradeCardDef;

    // 4. [R25-D6] #59 weld_drone_bay with tideRepairMultiplier=0.75 (rounds to 8/10 = 80%, +5.0pp > 2.5pp drift)
    const weldRoundingCard = {
      id: 'survival-weld-drone-bay',
      name: '焊修蜂群舱',
      category: 'survival',
      archetype: 'summon',
      rarity: 'rare',
      oneLiner: '双焊蜂补盾修壳，永久失去暴击',
      tags: ['weld_drones', 'zero_crit', 'shield_repair'],
      ruleHook: {
        targetRule: 'defense_response',
        trigger: 'passive_threshold',
        ruleChangeSummary: '双焊修蜂充能护罩并焊修耐久，暴击归零且潮间修减至 75%。',
        playstyleShift: '舍弃暴击体系，靠持续交火驱动双蜂构建防线。',
        tradeoffSummary: '暴击率锁死 0% 且潮间免费修复折损。',
        effects: [
          {
            kind: 'weld_drone_bay',
            droneCount: 2,
            intervalSec: 4,
            tier0SpeedMultiplier: 1.5,
            activeFireSpanSec: 2.8,
            barrierGrant: 4,
            barrierCap: 24,
            maxBarrierPerTide: 18,
            hullRepairAmount: 2,
            maxHullRepairPerTide: 10,
            tideRepairMultiplier: 0.75, // Math.round(10 * 0.75) = 8 = 80% (+5.0pp drift!)
            critChanceOverride: 0,
          },
        ],
      },
      draftPolicy: {
        minTide: 1,
        maxStacks: 1,
        powerBudget: 6,
        conflictsWithCardIds: [
          'ballistics-capacitor-strike',
          'ballistics-cluster-cinderlets',
          'ballistics-terminal-execution',
          'tide-split-harvest',
        ],
      },
    } as unknown as ExpansionUpgradeCardDef;

    const r25OverrideIds = new Set([
      cryoBypassCard.id,
      cinderNoCapConflict.id,
      termNoCapConflict.id,
      weldRoundingCard.id,
    ]);
    const r25BatchRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [
        ...EXPANSION_UPGRADE_CARDS.filter((c) => !r25OverrideIds.has(c.id)).map((c) =>
          c.draftPolicy.conflictsWithCardIds?.some((id) => r25OverrideIds.has(id))
            ? {
                ...c,
                draftPolicy: {
                  ...c.draftPolicy,
                  conflictsWithCardIds: c.draftPolicy.conflictsWithCardIds.filter((id) => !r25OverrideIds.has(id)),
                },
              }
            : c,
        ),
        cryoBypassCard,
        cinderNoCapConflict,
        termNoCapConflict,
        weldRoundingCard,
      ],
    });
    expect(
      r25BatchRes.errors.some((e) => e.includes('cryo_inversion_redline') && e.includes('chassis-overheat-blast')),
      '[R25-D1] must reject #26 cryo_inversion_redline (lockCut>0) co-draftable with #04 chassis-overheat-blast',
    ).toBe(true);
    expect(
      r25BatchRes.errors.some((e) => e.includes('cryo_inversion_redline') && e.includes('chassis-furnace-overpressure')),
      '[R25-D1] must reject #26 cryo_inversion_redline (lockCut>0) co-draftable with #24 chassis-furnace-overpressure',
    ).toBe(true);
    expect(
      r25BatchRes.errors.some((e) => e.includes('cryo_inversion_redline') && e.includes('passiveCoolMultiplier')),
      '[R25-D1] must reject #26 cryo_inversion_redline passiveCoolMultiplier=0.96 (> 0.90 stat-stick bypass)',
    ).toBe(true);
    expect(
      r25BatchRes.errors.some(
        (e) => e.includes('ballistics-capacitor-strike') && e.includes('ballistics-cluster-cinderlets'),
      ),
      '[R25-D2] must reject #39 cluster_cinderlets_on_crit co-draftable with live #44 ballistics-capacitor-strike',
    ).toBe(true);
    expect(
      r25BatchRes.errors.some(
        (e) => e.includes('ballistics-capacitor-strike') && e.includes('ballistics-terminal-execution'),
      ),
      '[R25-D2] must reject #33 terminal_pierce_execution (terminalGuaranteedCrit) co-draftable with live #44 ballistics-capacitor-strike',
    ).toBe(true);
    expect(
      r25BatchRes.errors.some((e) => e.includes('weld_drone_bay') && e.includes('tideRepairMultiplier')),
      '[R25-D6] must reject #59 weld_drone_bay tideRepairMultiplier=0.75 (+5.0pp > 2.5pp integer-rounding drift)',
    ).toBe(true);

    // 3. [R25-D3] #24 furnace_overpressure_chamber must account for live -25% overheat-lock cut (4/3 cool rate at >=3 stacks):
    //    ashlance tuned to overheatLockSec=3.25 hits live 80.36 > 72 AoE DPS (pre-fix falsely passed at 69.77 <= 72!)
    const fastLanceBundle = cloneBundle();
    const r25FurnaceRes = validateGameData({
      ...fastLanceBundle,
      turrets: fastLanceBundle.turrets.map((t) =>
        t.id === 'ashlance' ? { ...t, stats: { ...t.stats, overheatLockSec: 3.25 } } : t,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
    });
    expect(
      r25FurnaceRes.errors.some(
        (e) => e.includes('furnace_overpressure_chamber') && e.includes('ashlance') && e.includes('72'),
      ),
      '[R25-D3] must reject #24 furnace_overpressure_chamber when live -25% lock cut drives 60Hz AoE DPS > 72 (ashlance lock=3.25s -> ~80.4 > 72)',
    ).toBe(true);
  });

  it('[Commit 5H / R26-D1/D3/D5 & R27-P1-1/4/5] syncs #24 3-tier Q2 lock cut + rifling monitor, #22 Q1 Redline neutralization, #31 elite TTK, #16+#50 & #59 full per-tide budgets, and live Batch 3A checks', () => {
    // 1. Live bundle including promoted Batch 3A/3B cards must validate with 0 errors and accurate warnings
    const liveWith3ARes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(liveWith3ARes.ok, `live bundle + Batch 3A errors: ${liveWith3ARes.errors.join(' | ')}`).toBe(true);

    // [R26-D3] Commit Q1 neutralizes tuningCoolRateBonus inside #22 Redline -> ZERO false-positive tidereel cooling-fins warnings
    expect(
      liveWith3ARes.warnings.some((w) => w.includes('redline_governor_valve') && w.includes('tuning-cooling-fins')),
      '[R26-D3] must NOT emit stale #22 x cooling-fins warning once Q1 neutralizes tuning cooling inside Redline',
    ).toBe(false);
    // [R26-D3] Genuine 0-tuning infinite Tier-1 Redline sustain (redlineHeatMultiplier=0.80 -> tidereel -1.115/s <= 0) must be a HARD ERROR
    const infiniteRedlineRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-redline-governor'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'redline_governor_valve' ? { ...e, redlineHeatMultiplier: 0.8 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      infiniteRedlineRes.errors.some((e) => e.includes('redline_governor_valve') && e.includes('tidereel')),
      '[R26-D3] must reject genuine 0-tuning infinite Tier-1 Redline sustain (redlineHeatMultiplier=0.80 -> netHeat <= 0)',
    ).toBe(true);

    // 2. [R26-D1 / R27-P1-1] #24 furnace_overpressure_chamber Q2 3-tier lock cut (2->0.80x, 3-4->0.75x, >=5->0.70x) + 5x rifling warning
    const tier5BypassBundle = cloneBundle();
    const legacy300FurnaceCards = EXPANSION_UPGRADE_CARDS.map((c) =>
      c.id === 'chassis-furnace-overpressure'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'furnace_overpressure_chamber'
                  ? { ...e, blastDamagePerStack: 60, blastDamageCap: 300 }
                  : e,
              ),
            },
          }
        : c,
    );
    const tier5BypassRes = validateGameData({
      ...tier5BypassBundle,
      turrets: tier5BypassBundle.turrets.map((t) =>
        t.id === 'ashlance' ? { ...t, stats: { ...t.stats, overheatLockSec: 4.0 } } : t,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: legacy300FurnaceCards,
    });
    expect(
      tier5BypassRes.errors.some(
        (e) => e.includes('furnace_overpressure_chamber') && e.includes('ashlance') && e.includes('72'),
      ),
      '[R26-D1] must reject ashlance lock=4.00s when 5-stack Q2 0.70x lock cut yields 73.47 > 72 AoE DPS (0.75x falsely gave 70.04)',
    ).toBe(true);

    const tier2BypassBundle = cloneBundle();
    const tier2BypassRes = validateGameData({
      ...tier2BypassBundle,
      turrets: tier2BypassBundle.turrets.map((t) =>
        t.id === 'ashlance' ? { ...t, stats: { ...t.stats, overheatLockSec: 2.15 } } : t,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-furnace-overpressure'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'furnace_overpressure_chamber'
                    ? { ...e, heatPerStack: 35, maxStacks: 2, blastDamagePerStack: 120, blastDamageCap: 240 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      tier2BypassRes.errors.some(
        (e) => e.includes('furnace_overpressure_chamber') && e.includes('ashlance') && e.includes('72'),
      ),
      '[R26-D1] must reject 2-stack furnace lock=2.15s when Q2 0.80x lock cut yields 79.91 > 72 AoE DPS (1.0x falsely gave 69.90)',
    ).toBe(true);
    const riflingWarnRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: legacy300FurnaceCards,
    });
    expect(
      riflingWarnRes.errors.some(
        (e) => e.includes('furnace_overpressure_chamber') && e.includes('ashlance') && e.includes('rifling'),
      ),
      '[R27-P1-1 / Commit 5T R36-SYS-2] must hard-error when 5x barrel-rifling pushes 60/300 #24 5-stack AoE DPS above 72 on ashlance',
    ).toBe(true);
    expect(
      liveWith3ARes.errors.some((e) => e.includes('furnace_overpressure_chamber') && e.includes('rifling')) ||
        liveWith3ARes.warnings.some((w) => w.includes('furnace_overpressure_chamber') && w.includes('rifling')),
      '[Q5 / R27-P1-1 / Commit 5T] live #24 (56/280) clears 5x barrel-rifling + 4x feed-servo 60Hz AoE DPS guard across all eligible turrets',
    ).toBe(false);

    // 3. [R26-D5 / R31A-1] #31 eliteVariants TTK collapse (post-Q7 non-tower synthetic bastion), independent #16+#50 barrier warning, and #59 full partner per-tide caps
    const nonTowerEliteBypassRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      expansionAshlings: EXPANSION_ASHLINGS.map((a) =>
        a.id === 'slag-aegis' ? { ...a, shieldBlocksPierce: false } : a,
      ),
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(
      nonTowerEliteBypassRes.warnings.some(
        (w) => w.includes('casing_bypass_core') && w.includes('slag-aegis-bastion'),
      ),
      '[R26-D5] #31 casing_bypass_core TTK-collapse monitor must scan resolved eliteVariants (slag-aegis-bastion)',
    ).toBe(true);
    const legacy48BulwarkRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-kinetic-bulwark-slam'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'kinetic_bulwark_slam' ? { ...e, minMaxBarrier: 48 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      legacy48BulwarkRes.errors.some(
        (e) =>
          e.includes('cross-card barrier stacking') &&
          e.includes('survival-emergency-purge-shield') &&
          e.includes('survival-kinetic-bulwark-slam'),
      ),
      '[R26-D5 / Commit 5N] #16 + #50 barrier stacking (cap=48 > 36) must hard-error independently of #49 mutual exclusion',
    ).toBe(true);
    expect(
      liveWith3ARes.errors.some(
        (e) =>
          e.includes('cross-card barrier stacking') &&
          e.includes('survival-emergency-purge-shield') &&
          e.includes('survival-kinetic-bulwark-slam'),
      ),
      '[Q8 / R30-B1 / Commit 5N] live #50 (minMaxBarrier=36) clears cross-card barrier stacking error',
    ).toBe(false);

    const weldAegisFullBudgetRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [
        ...EXPANSION_UPGRADE_CARDS.filter((c) => c.id !== 'survival-weld-drone-bay').map((c) =>
          c.id === 'survival-aegis-discharge'
            ? {
                ...c,
                draftPolicy: { ...c.draftPolicy, exclusiveGroup: undefined },
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'aegis_shield_discharge'
                      ? { ...e, minMaxBarrier: 36, tideStartShield: 12, maxShieldForgedPerTide: 12 }
                      : e,
                  ),
                },
              }
            : c,
        ),
        {
          ...BATCH3A_EXPANSION_CARDS.find((c) => c.id === 'survival-weld-drone-bay')!,
          draftPolicy: {
            minTide: 1,
            maxStacks: 1,
            powerBudget: 6,
            conflictsWithCardIds: [
              'survival-emergency-purge-shield',
              'survival-kinetic-bulwark-slam',
              'ballistics-capacitor-strike',
              'ballistics-cluster-cinderlets',
              'ballistics-terminal-execution',
              'tide-split-harvest',
            ],
          },
          ruleHook: {
            ...BATCH3A_EXPANSION_CARDS.find((c) => c.id === 'survival-weld-drone-bay')!.ruleHook,
            effects: [
              {
                kind: 'weld_drone_bay',
                droneCount: 2,
                intervalSec: 4,
                tier0SpeedMultiplier: 1.5,
                activeFireSpanSec: 2.8,
                barrierGrant: 4,
                barrierCap: 24,
                maxBarrierPerTide: 18,
                hullRepairAmount: 2,
                maxHullRepairPerTide: 10,
                tideRepairMultiplier: 0.6,
                critChanceOverride: 0,
              },
            ],
          },
        } as unknown as ExpansionUpgradeCardDef,
      ],
    });
    expect(
      weldAegisFullBudgetRes.errors.some(
        (e) => e.includes('survival-weld-drone-bay') && e.includes('per-tide barrier=42 > 36'),
      ),
      '[R26-D5 / R35-SYS-2] #59 hard guard must include #49 maxShieldForgedPerTide (18 + 12 + 12 = 42 > 36, not 18 + 12 = 30)',
    ).toBe(true);

    // 4. [R27-P1-4 / P1-5 / Q5] Live Batch 3A clears #59 vs #12/#21 & #52 <50% coverage warnings while synthetic pre-Q5 fixtures still trigger both monitors
    const legacy3AMonitorRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => {
        if (c.id === 'survival-weld-drone-bay') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                (id) => id !== 'ballistics-sniper-horizon' && id !== 'chassis-gearshift-surge',
              ),
            },
          };
        }
        if (c.id === 'chassis-gearshift-surge') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                (id) => id !== 'survival-weld-drone-bay',
              ),
            },
          };
        }
        if (c.id === 'survival-trench-baffle') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'trench_baffle_thorns' ? { ...e, spikeRadiusRoadUnits: 120 } : e,
              ),
            },
          };
        }
        return c;
      }),
    });
    expect(
      legacy3AMonitorRes.warnings.some(
        (w) => w.includes('survival-weld-drone-bay') && w.includes('ballistics-sniper-horizon'),
      ),
      '[R27-P1-4] monitor warns when #59 critChanceOverride=0 lacks conflict with #12 far crit bonus',
    ).toBe(true);
    expect(
      liveWith3ARes.warnings.some(
        (w) =>
          w.includes('survival-weld-drone-bay') &&
          (w.includes('ballistics-sniper-horizon') || w.includes('chassis-gearshift-surge')),
      ),
      '[Q5 / R27-P1-4 / Commit 6E R2] live #59 conflicts with #12 and #21, clearing both silent-crit-wipe warnings',
    ).toBe(false);
    expect(
      legacy3AMonitorRes.warnings.some(
        (w) => w.includes('survival-trench-baffle') && w.includes('attacker-side semicircle') && w.includes('coverage'),
      ),
      '[R27-P1-5 / R29-A1] monitor warns with attacker-side semicircle wording when #52 radius (90px) covers < 50% of 440px defense line',
    ).toBe(true);
    expect(
      liveWith3ARes.warnings.some((w) => w.includes('survival-trench-baffle') && w.includes('coverage')),
      '[Q5 / R27-P1-5] live #52 (160u = 120px) clears < 50% defense-line coverage warning',
    ).toBe(false);
    // Post-Q7 [R31A-2]: #33 retains 50% non-terminal crit (live ridgebreaker 0.937x >= 0.90x); verify synthetic extreme-crit turret still triggers < 0.90x monitor
    const highCrit33Res = validateGameData({
      ...cloneBundle(),
      turrets: TURRETS.map((t) =>
        t.id === 'ridgebreaker' ? { ...t, stats: { ...t.stats, critChance: 0.5, critMultiplier: 2.0 } } : t,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
    });
    expect(
      highCrit33Res.warnings.some(
        (w) => w.includes('ballistics-terminal-execution') && w.includes('ridgebreaker'),
      ),
      '[R27-P1-5 / R31A-2] must warn when #33 single-target EV drops below 0.90x even with 50% crit retention',
    ).toBe(true);

    // 5. [R26-D6 / R27-P1-7 / R28-D7] docs/CODEX.md elite affix & #24 Q2 parity (synced with live 35F/35L/35P)
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex, '[R26-D6 / R28-D7] CODEX.md surge elite minTide/hpMultiplier must match live T11 / 1.35×').toContain(
      '| `surge` **疾袭** | T11 | `1.35×` |',
    );
    expect(codex, '[R26-D6 / R27-P1-7 / R28-D7] CODEX.md scorch-wake must document live 1.12× speed').toContain(
      '移速 `1.12×`',
    );
    expect(codex, '[R26-D6 / R27-P1-7] CODEX.md scorch-wake must document live +12 heat').toContain('+12');
    expect(codex, '[R26-D6] CODEX.md must reflect Q2 #24 2/3–4/5-stack lock cut (-20%/25%/30%)').toContain(
      '-20%/25%/30%',
    );
  });

  it('[Commit 5I / R27-P1-3] rescues #07 cold-bore-chamber & #12 sniper-horizon post-R47-D while preserving blind-fire EV <= 1.0, T20 P2 clearance, and CODEX parity', () => {
    const cold = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    expect(cold.draftPolicy.excludedTurrets).toEqual(['cinderlob']);
    const coldEff = cold.ruleHook.effects[0]!;
    expect(coldEff.kind).toBe('cold_bore_burst');
    if (coldEff.kind === 'cold_bore_burst') {
      const blindEv =
        (coldEff.coldThreshold * coldEff.coldDamageMultiplier +
          (coldEff.hotThreshold - coldEff.coldThreshold) * 1 +
          (100 - coldEff.hotThreshold) * coldEff.hotDamageMultiplier) /
        100;
      expect(blindEv).toBeLessThanOrEqual(1 + 1e-9);
      expect(coldEff.coldArmorShredBonus).toBeCloseTo(0.35, 6);
      expect(coldEff.hotDamageMultiplier).toBeCloseTo(0.73, 6);
      // T20 Ashencrown P3 Law 3 pivot: 1.45 * 1.50 * hotDmg > coldDmg
      expect(1.45 * 1.5 * coldEff.hotDamageMultiplier).toBeGreaterThan(coldEff.coldDamageMultiplier);
      expect(cold.ruleHook.ruleChangeSummary).toContain('149%');
      expect(cold.ruleHook.ruleChangeSummary).toContain('+35%');
      expect(cold.ruleHook.ruleChangeSummary).toContain('48%');
      expect(cold.ruleHook.ruleChangeSummary).toContain('73%');
      expect(cold.ruleHook.ruleChangeSummary).toContain('余烬');
    }

    const sniper = UPGRADE_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')!;
    expect(sniper.draftPolicy.excludedTurrets).toEqual(['mawbore', 'cinderlob', 'tidereel']);
    const sniperEff = sniper.ruleHook.effects[0]!;
    expect(sniperEff.kind).toBe('long_range_acceleration');
    if (sniperEff.kind === 'long_range_acceleration') {
      const ashencrownP2 = TIDEBRINGER_BY_TIDE[20]?.phases[1];
      expect(ashencrownP2).toBeDefined();
      expect(sniperEff.nearThreshold).toBeLessThanOrEqual(ashencrownP2!.stopRange);
      expect(sniper.ruleHook.ruleChangeSummary).toContain('300');
      expect(sniper.ruleHook.ruleChangeSummary).toContain('折潮');
    }

    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex, '[Commit 5I->5M] CODEX.md #07 row must document 1.49x').toContain('1.49x');
    expect(codex, '[Commit 5I->5M] CODEX.md #07 row must document +35% armor shred').toContain('+35%');
    expect(codex, '[Commit 5I->5M] CODEX.md #07 row must document > 48% / 0.73x').toContain('0.73x');
    expect(codex, '[Commit 5I] CODEX.md #07 row must exclude cinderlob').toContain('排除 `cinderlob`');
    expect(codex, '[Commit 5I] CODEX.md §3.6 must have no stale +30% cold-bore shred').not.toContain(
      '`+30%` 破甲',
    );
    expect(codex, '[Commit 5I -> Commit 6I] CODEX.md #12 row must document < 300').toContain('< 300');
    expect(codex, '[Commit 5I] CODEX.md #12 row must exclude tidereel').toContain(
      '排除 `mawbore`, `cinderlob`, `tidereel`',
    );
  });

  it('[Commit 5J / R28-D1/D2/D3/D4/D5/D7/D9] validates all 50 live cards (incl. Batch 3B), emits R28 cross-card monitors, updates #50 rebuildCap=8 & nearDeath bounds, and syncs CODEX.md', () => {
    // 1. [R28-D1] Full 50-card bundle (20 base + 30 expansion incl. Batch 3A & Batch 3B) passes with 0 errors
    const seenIds = new Set<string>(EXPANSION_UPGRADE_CARDS.map((c) => c.id));
    const allExpansion30: ExpansionUpgradeCardDef[] = [...EXPANSION_UPGRADE_CARDS];
    for (const c of [...BATCH3A_EXPANSION_CARDS, ...BATCH3B_EXPANSION_CARDS]) {
      if (!seenIds.has(c.id)) {
        seenIds.add(c.id);
        allExpansion30.push(c);
      }
    }
    expect(allExpansion30.length).toBeGreaterThanOrEqual(30);
    const allVisualMeta = {
      ...BATCH3B_VISUAL_META_BY_ID,
      ...BATCH3A_VISUAL_META_BY_ID,
      ...CARD_VISUAL_META_BY_ID,
    };
    const live50Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30,
      cardVisualMeta: allVisualMeta,
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(live50Res.errors, `[R28-D1] 50-card live bundle must pass with 0 errors: ${live50Res.errors.join(' | ')}`).toEqual([]);
    expect(live50Res.ok).toBe(true);

    // 2. [R28-D2/D3/D4/D5 / Commit Q6] Preserve 100% of R28 cross-card & sustain monitors on synthetic pre-Q6 fixtures
    // AND assert live Q6 Batch 3B clears all 7 resolved warnings (#25 vs #04/#24, #32 x3, #46 minTide=5, #53+#03).
    const legacy3BMonitorRes = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-overheat-blast'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'overheat_blast' ? { ...e, damage: 232, extraLockSec: 0.55 } : e,
                ),
              },
            }
          : c,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) => {
        if (c.id === 'chassis-slag-bleed-cooler') {
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: undefined },
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'slag_bleed_heat_band' ? { ...e, firingCoolMultiplier: 0 } : e,
              ),
            },
          };
        }
        if (c.draftPolicy.conflictsWithCardIds?.includes('chassis-slag-bleed-cooler')) {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: c.draftPolicy.conflictsWithCardIds.filter((id) => id !== 'chassis-slag-bleed-cooler'),
            },
          };
        }
        if (c.id === 'chassis-choke-bore-sabot') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'choke_bore_sabot' ? { ...e, fireRateMultiplier: 0.74, heatPerShotMultiplier: 1.16 } : e,
              ),
            },
          };
        }
        if (c.id === 'ballistics-slag-contagion') {
          return { ...c, draftPolicy: { ...c.draftPolicy, requiresStatusSource: false } };
        }
        if (c.id === 'ballistics-shred-resonance') {
          return { ...c, draftPolicy: { ...c.draftPolicy, minTide: 3 } };
        }
        if (c.id === 'survival-emergency-bulkhead') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'emergency_bulkhead_last_stand'
                  ? { ...e, fireRateBoostMultiplier: 1.45, minHullLossRatioOnTrigger: 0 }
                  : e,
              ),
            },
          };
        }
        return c;
      }),
    });
    // [Commit 5L / R30-A3] Promoted from warnings to hard errors post-Q6
    expect(
      legacy3BMonitorRes.errors.some((e) => e.includes('chassis-slag-bleed-cooler') && e.includes('chassis-overheat-blast') && e.includes('tidereel')),
      '[R28-D2 / R30-A3] must hard-error that pre-Q6 #25 zero-cooling + #04 breaches 72 AoE DPS on tidereel (80.93)',
    ).toBe(true);
    expect(
      live50Res.errors.some((e) => e.includes('chassis-slag-bleed-cooler') && e.includes('chassis-overheat-blast')),
      '[Q6 / R28-D2 / R30-A3] live #25 conflicts with #04, clearing zero-cooling AoE DPS error',
    ).toBe(false);
    expect(
      legacy3BMonitorRes.errors.some((e) => e.includes('chassis-slag-bleed-cooler') && e.includes('chassis-furnace-overpressure') && e.includes('ashlance')),
      '[R28-D2 / R30-A3] must hard-error that pre-Q6 #25 zero-cooling + #24 breaches 72 AoE DPS on ashlance (75.40)',
    ).toBe(true);
    expect(
      live50Res.errors.some((e) => e.includes('chassis-slag-bleed-cooler') && e.includes('chassis-furnace-overpressure')),
      '[Q6 / R28-D2 / R30-A3] live #25 conflicts with #24, clearing zero-cooling AoE DPS error',
    ).toBe(false);
    expect(
      legacy3BMonitorRes.errors.some((e) => e.includes('chassis-choke-bore-sabot') && e.includes('mawbore') && e.includes('95.3s')),
      '[R28-D3 / R30-A3] must hard-error that pre-Q6 #32 (1.16x heat) pushes mawbore 0-tuning T1 overheat to 95.3s (> 38s)',
    ).toBe(true);
    const legacy3BWithOldFinsRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.id === 'tuning-cooling-fins'
          ? { ...t, effect: { kind: 'cooling_capacity' as const, coolRateBonusRatio: 0.017, heatCapacityBonus: 4 } }
          : t,
      ),
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-choke-bore-sabot'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'choke_bore_sabot' ? { ...e, fireRateMultiplier: 0.74, heatPerShotMultiplier: 1.16 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      legacy3BWithOldFinsRes.errors.some((e) => e.includes('chassis-choke-bore-sabot') && e.includes('mawbore') && e.includes('3x')),
      '[R28-D3 / R30-A3] must hard-error that pre-Q6 #32 (1.16x heat) + 3x old cooling-fins gives mawbore infinite T1 sustain',
    ).toBe(true);
    expect(
      legacy3BMonitorRes.errors.some((e) => e.includes('chassis-choke-bore-sabot') && e.includes('chassis-redline-governor') && e.includes('ashrain')),
      '[R28-D3 / R30-A3] must hard-error that pre-Q6 #32 (1.16x heat) + #22 gives ashrain > 38s Redline hover (105.7s)',
    ).toBe(true);
    expect(
      live50Res.errors.some((e) => e.includes('chassis-choke-bore-sabot')),
      '[Q6 / R28-D3 / R30-A3] live #32 (1.40x heat) clears all 3 Tier-1 sustain & Redline hover errors',
    ).toBe(false);
    expect(
      live50Res.errors.some((e) => e.includes('ballistics-slag-contagion') && e.includes('status-source')),
      '[Q9 / R28-D4 / R30-A6 / Commit 5N] live #45 declares requiresStatusSource=true, clearing the status-source hard error',
    ).toBe(false);
    expect(
      validateGameData({
        ...cloneBundle(),
        expansionCards: allExpansion30.map((c) =>
          c.id === 'ballistics-slag-contagion'
            ? { ...c, draftPolicy: { ...c.draftPolicy, requiresStatusSource: false } }
            : c,
        ),
      }).errors.some((e) => e.includes('ballistics-slag-contagion') && e.includes('status-source')),
      '[R28-D4 / R30-A6 / Commit 5N] hard-errors if #45 omits requiresStatusSource=true',
    ).toBe(true);
    expect(
      legacy3BMonitorRes.errors.some((e) => e.includes('ballistics-shred-resonance') && e.includes('T4') && e.includes('T5')),
      '[R28-D4 / R30-A3] must hard-error that pre-Q6 #46 minTide=3 drafts into T4 with 0 shielded/hard (>=0.40) targets (earliest T5)',
    ).toBe(true);
    expect(
      live50Res.errors.some((e) => e.includes('ballistics-shred-resonance')),
      '[Q6 / R28-D4 / R30-A3] live #46 minTide=5 clears Tide-4 0-target brick draft error',
    ).toBe(false);
    expect(
      legacy3BMonitorRes.errors.some((e) => e.includes('survival-emergency-bulkhead') && e.includes('survival-redline-adrenaline')),
      '[R28-D5 / R30-A3] must hard-error that pre-Q6 #53 (1.45x FR) stacks with #03 missing_hp_overdrive >= 3.0x T1',
    ).toBe(true);
    expect(
      live50Res.errors.some((e) => e.includes('survival-emergency-bulkhead') && e.includes('survival-redline-adrenaline')),
      '[Q6 / R28-D5 / R30-A3] live #53 (1.25x FR + 2.50x combined cap) clears #53+#03 fire-rate explosion error',
    ).toBe(false);
    expect(
      legacy3BMonitorRes.warnings.some((w) => w.includes('survival-emergency-bulkhead') && w.includes('tide-blood-surge')),
      '[R28-D5] static monitor warns on #53+#06 when minHullLossRatioOnTrigger=0 <= cleanClearMaxHullLossRatio (0.08)',
    ).toBe(true);
    expect(
      live50Res.warnings.some((w) => w.includes('survival-emergency-bulkhead') && w.includes('tide-blood-surge')),
      '[R30-A3] live #53+#06 clears obsolete warning since Q6 enforces >=10% maxHp hullLossInTide (> #06 8% cap)',
    ).toBe(false);

    // Unreachable requiresStatusSource=true & out-of-bounds minHullLossRatioOnTrigger must error
    const unreachableStatusRes = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.filter((c) => c.id !== 'ballistics-gravity-tether'),
      tunings: FIELD_TUNINGS,
      expansionCards: [
        ...BATCH3B_EXPANSION_CARDS.filter((c) => c.id === 'ballistics-slag-contagion').map((c) => ({
          ...c,
          draftPolicy: { ...c.draftPolicy, excludedTurrets: ['cinderlob'] as const, requiresStatusSource: true },
        })),
        ...BATCH3B_EXPANSION_CARDS.filter((c) => c.id === 'survival-emergency-bulkhead').map((c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: c.ruleHook.effects.map((e) =>
              e.kind === 'emergency_bulkhead_last_stand' ? { ...e, minHullLossRatioOnTrigger: 0.6 } : e,
            ),
          },
        })),
      ],
    });
    expect(
      unreachableStatusRes.errors.some((e) => e.includes('requiresStatusSource') && e.includes('unreachable')),
      'unreachable requiresStatusSource=true must be rejected',
    ).toBe(true);
    expect(
      unreachableStatusRes.errors.some((e) => e.includes('emergency_bulkhead_last_stand') && e.includes('minHullLossRatioOnTrigger')),
      'minHullLossRatioOnTrigger > 0.50 must be rejected',
    ).toBe(true);

    // 3. [R28-D1] Strict typed bounds rejection on invalid Batch 3B mutations
    const bad3B = BATCH3B_EXPANSION_CARDS.map((card) => {
      const e = card.ruleHook.effects[0]!;
      if (e.kind === 'slag_bleed_heat_band') {
        return { ...card, ruleHook: { ...card.ruleHook, effects: [{ ...e, maxBandDps: 200, ceaseFireDelaySec: 0 }] } };
      }
      if (e.kind === 'choke_bore_sabot') {
        return { ...card, ruleHook: { ...card.ruleHook, effects: [{ ...e, fireRateMultiplier: 1.0, heatPerShotMultiplier: 1.0 }] } };
      }
      if (e.kind === 'slag_contagion_spread') {
        return { ...card, ruleHook: { ...card.ruleHook, effects: [{ ...e, cleanTargetDamageMultiplier: 1.0, maxChainDepth: 9 }] } };
      }
      if (e.kind === 'shred_resonance_arc') {
        return { ...card, ruleHook: { ...card.ruleHook, effects: [{ ...e, softTargetDamageMultiplier: 1.0, maxArcs: 9 }] } };
      }
      if (e.kind === 'emergency_bulkhead_last_stand') {
        return { ...card, ruleHook: { ...card.ruleHook, effects: [{ ...e, maxHpMultiplier: 1.0, postTriggerCoolMultiplier: 1.0 }] } };
      }
      return card;
    });
    const bad3BIds = new Set(bad3B.map((c) => c.id));
    const bad3BRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [...EXPANSION_UPGRADE_CARDS.filter((c) => !bad3BIds.has(c.id)), ...bad3B],
    });
    expect(bad3BRes.errors.some((e) => e.includes('slag_bleed_heat_band') && e.includes('maxBandDps'))).toBe(true);
    expect(bad3BRes.errors.some((e) => e.includes('slag_bleed_heat_band') && e.includes('ceaseFireDelaySec'))).toBe(true);
    expect(bad3BRes.errors.some((e) => e.includes('choke_bore_sabot') && e.includes('fireRateMultiplier'))).toBe(true);
    expect(bad3BRes.errors.some((e) => e.includes('choke_bore_sabot') && e.includes('heatPerShotMultiplier'))).toBe(true);
    expect(bad3BRes.errors.some((e) => e.includes('slag_contagion_spread') && e.includes('cleanTargetDamageMultiplier'))).toBe(true);
    expect(bad3BRes.errors.some((e) => e.includes('slag_contagion_spread') && e.includes('maxChainDepth'))).toBe(true);
    expect(bad3BRes.errors.some((e) => e.includes('shred_resonance_arc') && e.includes('softTargetDamageMultiplier'))).toBe(true);
    expect(bad3BRes.errors.some((e) => e.includes('shred_resonance_arc') && e.includes('maxArcs'))).toBe(true);
    expect(bad3BRes.errors.some((e) => e.includes('emergency_bulkhead_last_stand') && e.includes('maxHpMultiplier'))).toBe(true);
    expect(bad3BRes.errors.some((e) => e.includes('emergency_bulkhead_last_stand') && e.includes('postTriggerCoolMultiplier'))).toBe(true);

    // 3b. [Commit 5J R2] #45 live sim hard-clamp rejection (maxTargets=4, maxChainDepth=3) & #46 upcomingTide minTide=4 off-by-one + #53 disjoint turrets/zero clean-clear
    const clamped45Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => {
        const e = c.ruleHook.effects[0]!;
        if (e.kind === 'slag_contagion_spread') {
          return { ...c, ruleHook: { ...c.ruleHook, effects: [{ ...e, maxTargets: 4, maxChainDepth: 3 }] } };
        }
        if (e.kind === 'shred_resonance_arc') {
          return { ...c, draftPolicy: { ...c.draftPolicy, minTide: 4 } };
        }
        return c;
      }),
    });
    expect(clamped45Res.errors.some((e) => e.includes('slag_contagion_spread') && e.includes('maxTargets'))).toBe(true);
    expect(clamped45Res.errors.some((e) => e.includes('slag_contagion_spread') && e.includes('maxChainDepth'))).toBe(true);
    expect(
      clamped45Res.errors.some((e) => e.includes('ballistics-shred-resonance') && e.includes('after T3 into T4')),
      '[Commit 5J R2 / R30-A3] #46 minTide=4 is still drafted after T3 (upcomingTide=4) into heavy-free T4 and MUST hard-error',
    ).toBe(true);
    const clean46Min5 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-shred-resonance' ? { ...c, draftPolicy: { ...c.draftPolicy, minTide: 5 } } : c,
      ),
    });
    expect(
      clean46Min5.errors.some((e) => e.includes('ballistics-shred-resonance') && e.includes('earliest heavy tide')),
      '[Commit 5J R2 / R30-A3] #46 minTide=5 first drafts after T5 into T6 (>= T5 heavy) and must NOT error',
    ).toBe(false);
    const disjoint53Res = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'tide-blood-surge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'tide_rush_wager' ? { ...e, cleanClearMaxHullLossRatio: 0 } : e,
                ),
              },
            }
          : c.id === 'survival-redline-adrenaline'
            ? { ...c, draftPolicy: { ...c.draftPolicy, excludedTurrets: ['ashrain', 'mawbore'] as const } }
            : c,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-emergency-bulkhead'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: ['ridgebreaker', 'cinderlob', 'ashlance', 'tidereel'] as const,
              },
            }
          : c,
      ),
    });
    expect(
      disjoint53Res.warnings.some((w) => w.includes('survival-emergency-bulkhead') && w.includes('survival-redline-adrenaline')),
      '[Commit 5J R2] #53+#03 with disjoint eligible turrets must NOT emit false-positive warning',
    ).toBe(false);
    expect(
      disjoint53Res.warnings.some((w) => w.includes('survival-emergency-bulkhead') && w.includes('tide-blood-surge')),
      '[Commit 5J R2] #53+#06 with cleanClearMaxHullLossRatio=0 must NOT emit false-positive warning',
    ).toBe(false);

    // 4. [R28-D9] #50 fallback rebuildCap=8 (Q3 R2 BULWARK_MAX_REBUILD_PER_TIDE=8) boundary check
    const mkWeldWithBulwark = (weldPerTide: number) =>
      validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS,
        expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => {
          if (c.id === 'survival-kinetic-bulwark-slam') {
            return {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'kinetic_bulwark_slam' ? { ...e, minMaxBarrier: 36, tideStartShield: 10 } : e,
                ),
              },
            };
          }
          if (c.id === 'survival-weld-drone-bay') {
            return {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'weld_drone_bay' ? { ...e, maxBarrierPerTide: weldPerTide } : e,
                ),
              },
              draftPolicy: {
                ...c.draftPolicy,
                exclusiveGroup: undefined,
                conflictsWithCardIds: [
                  ...(c.draftPolicy.conflictsWithCardIds ?? []),
                  'survival-emergency-purge-shield',
                  'survival-aegis-discharge',
                ],
              },
            };
          }
          return c;
        }),
      });
    // 18 + (10 + 8) = 36 <= 36 -> clean; 19 + (10 + 8) = 37 > 36 -> hard error!
    expect(
      mkWeldWithBulwark(18).errors.some((e) => e.includes('survival-weld-drone-bay') && e.includes('barrier stacking')),
      '[R28-D9 / R35-SYS-2] #59(18) + #50(10 + 8 rebuildCap) = 36 <= 36 must NOT error',
    ).toBe(false);
    expect(
      mkWeldWithBulwark(19).errors.some((e) => e.includes('survival-weld-drone-bay') && e.includes('per-tide barrier=37 > 36')),
      '[R28-D9 / R35-SYS-2] #59(19) + #50(10 + 8 rebuildCap) = 37 > 36 MUST hard-error',
    ).toBe(true);

    // 5. [R28-D9] Elite affix nearDeathHeatBonus & nearDeathMinY strict bounds + pairing
    const badNearDeathAffixes = ASHLING_ELITE_AFFIXES.map((a) =>
      a.id === 'scorch-wake' ? { ...a, nearDeathHeatBonus: 99, nearDeathMinY: 900 } : a,
    );
    const badNdRes = validateGameData({
      ...cloneBundle(),
      eliteAffixes: badNearDeathAffixes,
    });
    expect(badNdRes.errors.some((e) => e.includes('nearDeathHeatBonus'))).toBe(true);
    expect(badNdRes.errors.some((e) => e.includes('nearDeathMinY'))).toBe(true);

    const unpairedNdAffixes = ASHLING_ELITE_AFFIXES.map((a) =>
      a.id === 'scorch-wake' ? { ...a, nearDeathHeatBonus: 8, nearDeathMinY: undefined } : a,
    );
    const unpairedNdRes = validateGameData({
      ...cloneBundle(),
      eliteAffixes: unpairedNdAffixes,
    });
    expect(unpairedNdRes.errors.some((e) => e.includes('nearDeathMinY'))).toBe(true);

    const revUnpairedNdRes = validateGameData({
      ...cloneBundle(),
      eliteAffixes: ASHLING_ELITE_AFFIXES.map((a) =>
        a.id === 'scorch-wake' ? { ...a, nearDeathHeatBonus: undefined, nearDeathMinY: 560 } : a,
      ),
    });
    expect(revUnpairedNdRes.errors.some((e) => e.includes('nearDeathHeatBonus'))).toBe(true);

    const lowNdRes = validateGameData({
      ...cloneBundle(),
      eliteAffixes: ASHLING_ELITE_AFFIXES.map((a) =>
        a.id === 'scorch-wake' ? { ...a, nearDeathHeatBonus: 0, nearDeathMinY: 50 } : a,
      ),
    });
    expect(lowNdRes.errors.some((e) => e.includes('nearDeathHeatBonus'))).toBe(true);
    expect(lowNdRes.errors.some((e) => e.includes('nearDeathMinY'))).toBe(true);

    // 6. [R28-D7] docs/CODEX.md row-scoped parity for 10/10 elites (35F/35L/35P) and Tidebringer #78C/#79B counterplay
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    const codexLines = codex.split(/\r?\n/);
    const surgeRow = codexLines.find((l) => l.startsWith('| `surge` **疾袭** |')) ?? '';
    const bastionRow = codexLines.find((l) => l.startsWith('| `bastion` **磐甲** |')) ?? '';
    const fissionRow = codexLines.find((l) => l.startsWith('| `fission` **裂核** |')) ?? '';
    const scorchRow = codexLines.find((l) => l.startsWith('| `scorch-wake` **灼尾** |')) ?? '';
    expect(codex, '[R28-D7 / R30-A2] CODEX.md must reflect 12/12 elite variants (E0–E12)').toContain('12/12');
    expect(surgeRow, '[R28-D7] surge row must list T11 / 1.35× / 护盾 1.20×').toContain('| T11 | `1.35×` |');
    expect(surgeRow).toContain('护盾 `1.20×`');
    expect(bastionRow, '[R28-D7] bastion row must list max(80% HP, 52) & 50%').toContain('max(80% HP, 52)');
    expect(bastionRow).toContain('盾减伤保底 `50%`');
    expect(fissionRow, '[R28-D7] fission row must list T11 / 1.25× / cinder-dart').toContain('| T11 | `1.25×` |');
    expect(fissionRow).toContain('`cinder-dart`');
    expect(scorchRow, '[R28-D7] scorch-wake row must list T10 / 1.22× / 1.12× / +8 / y >= 560').toContain('| T10 | `1.22×` |');
    expect(scorchRow).toContain('移速 `1.12×`');
    expect(scorchRow).toContain('`y >= 560`');
    expect(scorchRow).toContain('`+8` 炮热');
    expect(codex, '[R28-D7] CODEX.md must document #78C/#79B heat_flare cease-fire vent-deflect').toContain('停火泄压');
    expect(codex, '[R28-D7] CODEX.md must document #79B Ironspine P1 shield shatter (24t / 20u)').toContain('24t');
    expect(codex, '[R28-D7] CODEX.md must document #79B Ashencrown P2 bare-core 3.5% HP backfire').toContain('3.5%');
    const codexHeader = codexLines.slice(0, 6).join('\n');
    expect(codexHeader, '[R29-A6 / Commit 6E] CODEX.md header must reflect 50/60-card validation').toMatch(/(?:50|60) 卡/);
    expect(codexHeader, '[R29-A6 / R30-A2] CODEX.md header must reflect 12/12 elites (not stale 8/8 or 10/10)').toContain('12/12');
    expect(codexHeader, '[R29-A6] CODEX.md header must not contain stale 8/8 elite count').not.toContain('8/8');
  });

  it('[Commit 5L / R30-A2/A3/A4/A5/A6] closes R30 defects: Active Venting Duo (#02/#15 + R29-A3 copy), cooling-fins <=38s hard gate, Batch 3B hard errors, elite hpFloor/rewardFloor + 12/12 CODEX sync, and DraftPolicy.requiresStatusSource', () => {
    // 1. [R30-A5 / Active Venting Duo] #02 chassis-kill-vent & #15 survival-reactive-counterbarrage
    const kvCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
    const kvEff = kvCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'kill_heat_vent' }>;
    expect(kvEff.heatRefund).toBeCloseTo(5.8, 6);
    expect(kvEff.maxHeatRefundPerSec).toBeCloseTo(9.2, 6);
    expect(kvEff.overheatLockCutSec).toBeCloseTo(0.15, 6);
    expect(kvEff.maxLockCutRatio).toBeCloseTo(0.5, 6);
    expect(kvEff.passiveCoolMultiplier).toBeCloseTo(0.71, 6);
    expect(kvCard.draftPolicy.excludedTurrets ?? []).toEqual([]);
    for (const turret of TURRETS) {
      const gross = turret.stats.fireRate * turret.stats.heatPerShot;
      const baseMaxCool = turret.stats.coolPerSec * kvEff.passiveCoolMultiplier + (kvEff.maxHeatRefundPerSec ?? 0);
      expect(baseMaxCool, `[Commit 5L / 6U] ${turret.id} baseMaxCool must stay strictly < Tier-1 gross`).toBeLessThan(gross);
    }
    expect(kvCard.ruleHook.ruleChangeSummary).toContain('5.8 点热量');
    expect(kvCard.ruleHook.ruleChangeSummary).toContain('9.2 点/秒');
    expect(kvCard.ruleHook.ruleChangeSummary).toContain('0.15 秒');

    const counterCard = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
    const counterEff = counterCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'hit_triggered_counter_salvo' }>;
    expect(counterEff.heatRefundOnHit).toBeCloseTo(3.0, 6);
    expect(counterEff.fireStaggerSec).toBeCloseTo(0.28, 6);
    expect(counterEff.counterCooldownSec).toBeCloseTo(0.7, 6);
    expect(counterEff.counterDamageMultiplier).toBeCloseTo(0.68, 6);
    expect(counterCard.draftPolicy.excludedTurrets).toEqual(['ashrain', 'tidereel']);
    // Suite 31 coupled cold-turret bound: #15 heatRefundOnHit + #02 heatRefund < 9.0
    expect(counterEff.heatRefundOnHit + kvEff.heatRefund).toBeLessThan(9.0);
    // [R29-A3 / R30-A5 / Commit 6U R69-3] #15 copy precision & strict [135, 160] UI char budget
    expect(counterCard.ruleHook.ruleChangeSummary).toContain('3.0 点');
    expect(counterCard.ruleHook.ruleChangeSummary).toContain('0.28 秒');
    expect(counterCard.ruleHook.ruleChangeSummary).toContain('基线命中特效');
    expect(counterCard.ruleHook.ruleChangeSummary).toContain('静默自修停火计时');
    expect(counterCard.ruleHook.ruleChangeSummary.length).toBeGreaterThanOrEqual(135);
    expect(counterCard.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(160);

    // 2. [R30-A4] tuning-cooling-fins maxStacks=5 stays strictly <= 38s Tier-1 overheat on ALL 6 turrets, and validator hard-errors > 38s
    const fins = FIELD_TUNINGS.find((t) => t.id === 'tuning-cooling-fins')!;
    expect(fins.maxStacks).toBe(5);
    expect(fins.effect.kind).toBe('cooling_capacity');
    if (fins.effect.kind === 'cooling_capacity') {
      const stacks = fins.maxStacks ?? 5;
      const coolMult = 1 + fins.effect.coolRateBonusRatio * stacks;
      const maxHeat = 100 + fins.effect.heatCapacityBonus * stacks;
      for (const t of TURRETS) {
        const net = t.stats.fireRate * t.stats.heatPerShot - t.stats.coolPerSec * coolMult;
        expect(net, `[R30-A4] ${t.id} must keep positive Tier-1 net heat at 5x cooling-fins`).toBeGreaterThan(0);
        expect(maxHeat / net, `[R30-A4] ${t.id} 5x cooling-fins Tier-1 overheat must be <= 38s`).toBeLessThanOrEqual(38);
      }
    }
    const overTunedFinsRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.id === 'tuning-cooling-fins'
          ? { ...t, effect: { kind: 'cooling_capacity' as const, coolRateBonusRatio: 0.017, heatCapacityBonus: 4 } }
          : t,
      ),
    });
    expect(
      overTunedFinsRes.errors.some((e) => e.includes('tuning-cooling-fins') && e.includes('tidereel') && e.includes('> 38s')),
      '[R30-A4] validator must hard-error (not warn) when cooling-fins maxStacks pushes Tier-1 overheat > 38s',
    ).toBe(true);

    // 3. [R30-A3] Promoted Batch 3B anti-exploit guards hard-error on pre-Q6 regressions, and obsolete #53+#06 warning is cleared
    const seenIds = new Set<string>(EXPANSION_UPGRADE_CARDS.map((c) => c.id));
    const allExpansion30: ExpansionUpgradeCardDef[] = [...EXPANSION_UPGRADE_CARDS];
    for (const c of [...BATCH3A_EXPANSION_CARDS, ...BATCH3B_EXPANSION_CARDS]) {
      if (!seenIds.has(c.id)) {
        seenIds.add(c.id);
        allExpansion30.push(c);
      }
    }
    const live50Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30,
      cardVisualMeta: { ...BATCH3B_VISUAL_META_BY_ID, ...BATCH3A_VISUAL_META_BY_ID, ...CARD_VISUAL_META_BY_ID },
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(live50Res.errors).toEqual([]);
    expect(
      live50Res.warnings.some((w) => w.includes('survival-emergency-bulkhead') && w.includes('tide-blood-surge')),
      '[R30-A3] live #53+#06 must NOT emit obsolete warning since Q6 enforces >=10% maxHp hullLossInTide (> #06 8% cap)',
    ).toBe(false);
    expect(
      live50Res.warnings.some((w) => w.includes('tuning-cooling-fins')),
      '[R30-A4] live tuning-cooling-fins must emit 0 >38s warnings',
    ).toBe(false);

    const regressed3BRes = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-overheat-blast'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'overheat_blast' ? { ...e, damage: 232, extraLockSec: 0.55 } : e,
                ),
              },
            }
          : c,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) => {
        if (c.id === 'chassis-slag-bleed-cooler') {
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: undefined },
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'slag_bleed_heat_band' ? { ...e, firingCoolMultiplier: 0 } : e,
              ),
            },
          };
        }
        if (c.draftPolicy.conflictsWithCardIds?.includes('chassis-slag-bleed-cooler')) {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: c.draftPolicy.conflictsWithCardIds.filter((id) => id !== 'chassis-slag-bleed-cooler'),
            },
          };
        }
        if (c.id === 'chassis-choke-bore-sabot') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'choke_bore_sabot' ? { ...e, fireRateMultiplier: 0.74, heatPerShotMultiplier: 1.16 } : e,
              ),
            },
          };
        }
        if (c.id === 'ballistics-shred-resonance') {
          return { ...c, draftPolicy: { ...c.draftPolicy, minTide: 3 } };
        }
        if (c.id === 'survival-emergency-bulkhead') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'emergency_bulkhead_last_stand' ? { ...e, fireRateBoostMultiplier: 1.45 } : e,
              ),
            },
          };
        }
        return c;
      }),
    });
    expect(regressed3BRes.errors.some((e) => e.includes('chassis-slag-bleed-cooler') && e.includes('chassis-overheat-blast'))).toBe(true);
    expect(regressed3BRes.errors.some((e) => e.includes('chassis-slag-bleed-cooler') && e.includes('chassis-furnace-overpressure'))).toBe(true);
    expect(regressed3BRes.errors.some((e) => e.includes('chassis-choke-bore-sabot') && e.includes('mawbore') && e.includes('> 38s'))).toBe(true);
    expect(regressed3BRes.errors.some((e) => e.includes('chassis-choke-bore-sabot') && e.includes('chassis-redline-governor'))).toBe(true);
    expect(regressed3BRes.errors.some((e) => e.includes('ballistics-shred-resonance') && e.includes('earliest heavy tide'))).toBe(true);
    expect(regressed3BRes.errors.some((e) => e.includes('survival-emergency-bulkhead') && e.includes('survival-redline-adrenaline'))).toBe(true);

    // 4. [R30-A2] Elite affix hpFloorAtBaseScale & rewardFloor strict validation + CODEX 12/12 & #82A/#7 sync
    const badFloorRes = validateGameData({
      ...cloneBundle(),
      eliteAffixes: ASHLING_ELITE_AFFIXES.map((a) =>
        a.id === 'scorch-wake'
          ? { ...a, hpFloorAtBaseScale: 999 }
          : a.id === 'fission'
            ? { ...a, rewardFloor: 1.5 }
            : a,
      ),
    });
    expect(badFloorRes.errors.some((e) => e.includes('hpFloorAtBaseScale'))).toBe(true);
    expect(badFloorRes.errors.some((e) => e.includes('rewardFloor'))).toBe(true);

    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    const codexLines = codex.split(/\r?\n/);
    expect(codexLines.slice(0, 6).join('\n')).toContain('12/12');
    expect(codex).toContain('E1–E12');
    expect(codex).toContain('ash-dragger-bastion');
    expect(codex).toContain('ash-mite-fission');
    expect(codex).toContain('hpFloorAtBaseScale');
    expect(codex).toContain('rewardFloor');
    expect(codex).toContain('弧线背切');
    expect(codex).toContain('0.58×');
    expect(codex).toContain('78t');
    expect(codex).toContain('`+0.7%`');

    // 5. [R30-A6] Declarative DraftPolicy.requiresStatusSource gating in draft.ts + validate.ts
    const gatedCard = {
      ...BATCH3B_EXPANSION_CARDS.find((c) => c.id === 'ballistics-slag-contagion')!,
      draftPolicy: {
        ...BATCH3B_EXPANSION_CARDS.find((c) => c.id === 'ballistics-slag-contagion')!.draftPolicy,
        requiresStatusSource: true,
      },
    };
    const full50Catalog = [
      ...UPGRADE_CARDS,
      ...allExpansion30.map((c) => (c.id === 'ballistics-slag-contagion' ? gatedCard : c)),
    ];
    expect(
      hasBuildStatusSource('ridgebreaker', new Map(), full50Catalog),
      '[R30-A6] ridgebreaker with 0 cards must NOT have a status source',
    ).toBe(false);
    expect(
      canDraftCard(gatedCard, full50Catalog, 'ridgebreaker', 5, new Map()),
      '[R30-A6] requiresStatusSource card must NOT be draftable on ridgebreaker with 0 status sources',
    ).toBe(false);
    expect(
      hasBuildStatusSource('cinderlob', new Map(), full50Catalog),
      '[R30-A6] native-burn cinderlob MUST have a status source',
    ).toBe(true);
    expect(
      canDraftCard(gatedCard, full50Catalog, 'cinderlob', 5, new Map()),
      '[R30-A6] requiresStatusSource card MUST be draftable on native-burn cinderlob',
    ).toBe(true);
    // Parity check with src/sim/upgrades.ts:392-427 SLAG_CONTAGION_STATUS_SOURCE_CARD_IDS (all 8 cards)
    const all8StatusSourceIds = [
      'ballistics-gravity-tether',
      'chassis-quench-discharge',
      'chassis-slag-bleed-cooler',
      'ballistics-skewer-rupture',
      'ballistics-ember-detonator',
      'ballistics-arc-conductor',
      'ballistics-shred-resonance',
      'ballistics-slag-mine-stake',
    ] as const;
    for (const statusCardId of all8StatusSourceIds) {
      const owned = new Map([[statusCardId, 1]]);
      expect(
        hasBuildStatusSource('ridgebreaker', owned, full50Catalog),
        `[R30-A6] hasBuildStatusSource must return true when owning status-source card ${statusCardId}`,
      ).toBe(true);
      expect(
        canDraftCard(gatedCard, full50Catalog, 'ridgebreaker', 5, owned),
        `[R30-A6] requiresStatusSource card must unlock once ${statusCardId} is owned`,
      ).toBe(true);
    }
    const clean45WithGateRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) => (c.id === 'ballistics-slag-contagion' ? gatedCard : c)),
    });
    expect(
      clean45WithGateRes.warnings.some((w) => w.includes('ballistics-slag-contagion') && w.includes('status-source')),
      '[R30-A6] setting requiresStatusSource=true on #45 must clear the static status-source warning',
    ).toBe(false);

    // Negative reachability & type checks for BOTH core (bundle.cards) and expansion (bundle.expansionCards)
    // [Commit 6E R2] Use canonical STATUS_SOURCE_CARD_IDS (11 cards incl. Batch 4 #27/#47/#60) so 50->60 promotion never leaves Batch 4 sources unblocked
    const unreachableCoreStatusRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-kill-vent'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: ['cinderlob'],
                conflictsWithCardIds: [...STATUS_SOURCE_CARD_IDS],
                requiresStatusSource: true,
              },
            }
          : c,
      ),
      expansionCards: allExpansion30,
    });
    expect(
      unreachableCoreStatusRes.errors.some(
        (e) => e.includes('chassis-kill-vent') && e.includes('requiresStatusSource=true is unreachable'),
      ),
      '[R30-A6] validateGameData must reject unreachable requiresStatusSource=true on core cards',
    ).toBe(true);

    const unreachableExpStatusRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'ballistics-slag-contagion'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: ['cinderlob'],
                conflictsWithCardIds: [...STATUS_SOURCE_CARD_IDS],
                requiresStatusSource: true,
              },
            }
          : c,
      ),
    });
    expect(
      unreachableExpStatusRes.errors.some(
        (e) => e.includes('ballistics-slag-contagion') && e.includes('requiresStatusSource=true is unreachable'),
      ),
      '[R30-A6] validateGameData must reject unreachable requiresStatusSource=true on expansion cards',
    ).toBe(true);

    // Verify #35 (skewer_rupture_ramp) and #38 (arc_conductor_web) each alone satisfy reachability in validate.ts
    for (const soleSourceId of ['ballistics-skewer-rupture', 'ballistics-arc-conductor'] as const) {
      const blockedOthers = STATUS_SOURCE_CARD_IDS.filter((id) => id !== soleSourceId);
      const soleSourceRes = validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS,
        expansionCards: allExpansion30.map((c) =>
          c.id === 'ballistics-slag-contagion'
            ? {
                ...c,
                draftPolicy: {
                  ...c.draftPolicy,
                  excludedTurrets: ['cinderlob'],
                  conflictsWithCardIds: blockedOthers,
                  requiresStatusSource: true,
                },
              }
            : c,
        ),
      });
      expect(
        soleSourceRes.errors.some(
          (e) => e.includes('ballistics-slag-contagion') && e.includes('requiresStatusSource=true is unreachable'),
        ),
        `[R30-A6] validate.ts reachability must recognize ${soleSourceId} as a valid status source`,
      ).toBe(false);
    }
  });

  it('[Commit 5M / R31A-1..5 & R31B] aligns validate.ts with Q7 #31/#33/#29/#32/#25/#53, rescues #07/#20 inside anti-stat-stick bounds, and syncs CODEX.md (35U/35V/35X)', () => {
    const allExpansion30: readonly ExpansionUpgradeCardDef[] = EXPANSION_UPGRADE_CARDS;
    const fullLive50 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(fullLive50.errors).toEqual([]);

    // 1. [R31A-1] Post-Q7 #31 casing_bypass_core tower-shield (24% * (1 - effDr)) formula clears stale slag-aegis / slag-aegis-bastion warnings while still catching non-tower bypass collapse
    expect(
      fullLive50.warnings.some((w) => w.includes('casing_bypass_core') && w.includes('TTK collapse')),
      `[R31A-1] post-Q7 #31 tower-shield formula must clear stale slag-aegis/bastion warnings (got: ${fullLive50.warnings.join(' | ')})`,
    ).toBe(false);
    const badNonTowerBypass = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'ballistics-casing-bypass'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'casing_bypass_core' ? { ...e, shieldBypassRatio: 0.72 } : e,
                ),
              },
            }
          : c,
      ),
      expansionAshlings: EXPANSION_ASHLINGS.map((a) =>
        a.id === 'slag-aegis' ? { ...a, shieldBlocksPierce: false } : a,
      ),
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
    });
    expect(
      badNonTowerBypass.warnings.some((w) => w.includes('casing_bypass_core') && w.includes('slag-aegis')),
      '[R31A-1] #31 must still warn on unmitigated non-tower-shield TTK collapse',
    ).toBe(true);

    // 2. [R31A-2] Post-Q7 #33 terminal_pierce_execution 50% non-terminal crit retention clears stale ridgebreaker/ashlance warnings while still flagging extreme high-crit EV traps
    expect(
      fullLive50.warnings.some((w) => w.includes('terminal_pierce_execution') && w.includes('single-target')),
      `[R31A-2] post-Q7 #33 50% crit retention must clear stale ridgebreaker/ashlance warnings`,
    ).toBe(false);
    const highCritTrapRes = validateGameData({
      ...cloneBundle(),
      turrets: TURRETS.map((t) =>
        t.id === 'ridgebreaker'
          ? { ...t, stats: { ...t.stats, critChance: 0.5, critMultiplier: 2.0 } }
          : t,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30,
    });
    expect(
      highCritTrapRes.warnings.some((w) => w.includes('terminal_pierce_execution') && w.includes('ridgebreaker')),
      '[R31A-2] #33 must still warn when even 50% crit retention drops single-target EV below 0.90x',
    ).toBe(true);

    // 3. [R31A-3 / R35 / Commit 5U–7N] Live pool (no-meta) warning ceiling scales cleanly across 50->60 promotion (50-card net 110, 60-card 173)
    const warnCeiling5M = allExpansion30.length > 30 ? 173 : 110;
    expect(fullLive50.warnings.length).toBeLessThanOrEqual(warnCeiling5M);
    const runaway53 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'survival-emergency-bulkhead'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'emergency_bulkhead_last_stand' ? { ...e, fireRateBoostMultiplier: 1.35 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      runaway53.errors.some((e) => e.includes('survival-emergency-bulkhead') && e.includes('fire rate')),
      '[R31A-3] #53+#03 guard must still reject uncapped >= 3.0x fire rate runaway',
    ).toBe(true);

    // 4. [R31A-4] Post-Q7 structural anti-bypass guards (#29 mawbore exclusion, #32<->#08, #25<->#26/#22/#07, #22<->#24)
    const unexcluded29 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'ballistics-guardrail-bankshot'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: (c.draftPolicy.excludedTurrets ?? []).filter((id) => id !== 'mawbore'),
              },
            }
          : c,
      ),
    });
    expect(
      unexcluded29.errors.some((e) => e.includes('guardrail_bankshot_ricochet') && e.includes('mawbore')),
      '[R31A-4] #29 must enforce excluding breach_scatter turret mawbore',
    ).toBe(true);

    const unconflicted32 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-choke-bore-sabot'
          ? { ...c, draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: [] } }
          : c,
      ),
    });
    expect(
      unconflicted32.errors.some((e) => e.includes('chassis-choke-bore-sabot') && e.includes('chassis-charge-capacitor')),
      '[R31A-4] #32 choke_bore_sabot must enforce mutual exclusion with #08 chassis-charge-capacitor',
    ).toBe(true);

    const unconflicted25 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-slag-bleed-cooler'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                  (id) => id !== 'chassis-cold-bore-chamber',
                ),
              },
            }
          : c,
      ),
    });
    expect(
      unconflicted25.errors.some((e) => e.includes('chassis-slag-bleed-cooler') && e.includes('chassis-cold-bore-chamber')),
      '[R31A-4] #25 slag_bleed_heat_band must enforce mutual exclusion with #07 cold-bore-chamber',
    ).toBe(true);

    const unconflicted22 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-redline-governor'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                  (id) => id !== 'chassis-furnace-overpressure',
                ),
              },
            }
          : c.id === 'chassis-furnace-overpressure'
            ? {
                ...c,
                draftPolicy: {
                  ...c.draftPolicy,
                  conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                    (id) => id !== 'chassis-redline-governor',
                  ),
                },
              }
            : c,
      ),
    });
    expect(
      unconflicted22.errors.some((e) => e.includes('chassis-redline-governor') && e.includes('chassis-furnace-overpressure')),
      '[R31A-4] #22 redline_governor_valve must enforce mutual exclusion with #24 furnace-overpressure',
    ).toBe(true);

    // 5. [R31B] #07 cold-bore-chamber & #20 tide-glass-bounty rescued strictly inside all anti-stat-stick bounds
    const cbCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    const cbEff = cbCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'cold_bore_burst' }>;
    expect(cbEff.coldThreshold).toBe(28);
    expect(cbEff.coldDamageMultiplier).toBeCloseTo(1.49, 6);
    expect(cbEff.coldArmorShredBonus).toBeCloseTo(0.35, 6);
    expect(cbEff.hotThreshold).toBe(48);
    expect(cbEff.hotDamageMultiplier).toBeCloseTo(0.73, 6);
    expect(cbEff.passiveCoolMultiplier).toBeCloseTo(0.88, 6);
    expect(cbCard.ruleHook.ruleChangeSummary).toContain('28%');
    expect(cbCard.ruleHook.ruleChangeSummary).toContain('149%');
    expect(cbCard.ruleHook.ruleChangeSummary).toContain('88%');
    expect(cbCard.ruleHook.ruleChangeSummary).toContain('48%');
    expect(cbCard.ruleHook.ruleChangeSummary).toContain('73%');

    const gbCard = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!;
    const gbEff = gbCard.ruleHook.effects[0] as Extract<CardEffect, { kind: 'mutual_fragility_pact' }>;
    expect(gbEff.enemyHpMultiplier).toBeCloseTo(0.78, 6);
    expect(gbEff.enemySpeedMultiplier).toBeCloseTo(1.1, 6);
    expect(gbEff.incomingDamageMultiplier).toBeCloseTo(1.25, 6);
    expect(gbEff.enemyHpMultiplier * gbEff.enemySpeedMultiplier).toBeGreaterThanOrEqual(0.85);
    expect(gbCard.ruleHook.ruleChangeSummary).toContain('78%');
    expect(gbCard.ruleHook.ruleChangeSummary).toContain('110%');

    // 6. [R31A-5] CODEX.md syncs 35U (#10 red-zone pounce), 35V (fission B4 thin shield), 35X (fission >=28px + hitIds), T10 tether backfire, and #07/#20 numbers
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).toContain('y >= 600');
    expect(codex).toContain('1.35×');
    expect(codex).toContain('0.60');
    expect(codex).toContain('0.45');
    expect(codex).toContain('hitIds');
    expect(codex).toContain('28px');
    expect(codex).toContain('18t');
    expect(codex).toContain('1.49x');
    expect(codex).toContain('92%');
    expect(codex).toContain('78%');
  });

  it('[Commit 5N] promotes Q8/Q9-closed #16+#49/#50 cap=36 & #45 requiresStatusSource to hard errors, guards #26<->#16/#23 & #59 barrierCap<=maxBarrierPerTide, and locks 50-card warnings <= 3', () => {
    const allExpansion30: readonly ExpansionUpgradeCardDef[] = EXPANSION_UPGRADE_CARDS;
    const fullLive50 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(fullLive50.errors).toEqual([]);
    const nonQ10BOrR35Warnings = fullLive50.warnings.filter(
      (w) =>
        !w.includes('[cryo_inversion_redline]') &&
        !w.includes('[choke_bore_sabot]') &&
        !w.includes('discrete shot-window packing') &&
        !w.includes('cross-card redline hover:') &&
        !w.includes('cross-card barrier stacking (per-tide budget):') &&
        !w.includes('[shred_resonance_arc]:') &&
        !w.includes('Tier-1 continuous-fire sustain exceeds 38s') &&
        !w.includes('cross-card choke+gearshift:') &&
        !w.includes('cross-card cryo+gearshift:') &&
        !w.includes('cross-card furnace overheat-cycle:') &&
        !w.includes('cross-card furnace overheat-cycle (conditional overdrive/lock-cut):') &&
        !w.includes('cross-card overheat-cycle:') &&
        !w.includes('cross-card gearshift+kill-vent:') &&
        !w.includes('cross-card choke+kill-vent:') &&
        !w.includes('cross-card cryo+kill-vent:') &&
        !w.includes('cross-card combat hull-heal:') &&
        !w.includes('cross-card combat hull-heal (triple):') &&
        !w.includes('cross-card combat EHP') &&
        !w.includes('cross-card weld+overheat:') &&
        !w.includes('[charge_release_cadence]:') &&
        !w.includes('[capacitor_five_hit_strike]:') &&
        !w.includes('[slag_mine_stake_deploy]:') &&
        !w.includes('[ember_detonator_charges]:') &&
        !w.includes('[cluster_cinderlets_on_crit]:') &&
        !w.includes('[shoulder_autocannon_pair]:') &&
        !w.includes('[slag_bleed_heat_band]:') &&
        !w.includes('[arc_pylon_beacon_deploy]:') &&
        !w.includes('[terminal_pierce_execution]:') &&
        !w.includes('[thermal_shield_capacitor]:') &&
        !w.includes('[slag_plate_converter]:') &&
        !w.includes('[thermal_sink_tower_deploy]:') &&
        !w.includes('cross-card slag-plate+') &&
        !w.includes('cross-card cold-bore+furnace:') &&
        !w.includes('cross-card aegis-discharge+blood-surge:') &&
        !w.includes('cross-card weld-drone+blood-surge:') &&
        !w.includes('cardVisualMeta.detailSummary omits active coldShieldDamageMultiplier') &&
        !w.includes('cardVisualMeta.detailSummary omits active oddShieldDamageMultiplier') &&
        !w.includes('cardVisualMeta.detailSummary omits active farPierceBonus') &&
        !w.includes('cardVisualMeta.detailSummary omits active post-hold empower') &&
        !w.includes('cardVisualMeta.detailSummary omits active killHeatRefund') &&
        !w.includes('cardVisualMeta.detailSummary omits active Slice AF') &&
        !w.includes('[mutual_fragility_pact]: continuous pressure') &&
        !w.includes('[mutual_fragility_pact]: discrete STK') &&
        !w.includes('[hit_triggered_counter_salvo]: non-overheat 60Hz stagger') &&
        !w.includes('cross-card sniper-far-pierce+linear-pierce-amp:') &&
        !w.includes('cross-card cold-bore+manual-vent-barrier:') &&
        !w.includes('cross-card quench-discharge+gearshift-surge:') &&
        !w.includes('cross-card emergency-bulkhead+redline-adrenaline:') &&
        !w.includes('cross-card cluster-cinderlets+sniper-horizon:') &&
        !w.includes('cross-card trifurcate-prism+guardrail-bankshot:') &&
        !w.includes('cross-card pain-shackle+arc-tax:') &&
        !w.includes('cross-card skewer-rupture+vacuum-slipstream:') &&
        !w.includes('cross-card shred-resonance+slag-contagion:') &&
        !w.includes('cross-card slag-plate+tide-clear-repair-truncation:') &&
        !w.includes('aim-point pylon relay + pulse beats 1.00x on 1 target') &&
        !w.includes('cross-card capacitor-strike+split-harvest:') &&
        !w.includes('cross-card capacitor-strike+gearshift-window:') &&
        !w.includes('cross-card terminal-execution+skewer-rupture:') &&
        !w.includes('cross-card barricade+rail-corridor-dr-collapse:') &&
        !w.includes('[guardrail_bankshot_ricochet]: stale pierce-reset copy') &&
        !w.includes('[alternating_salvo_polarity]: deep-pierce 2-shot shielded DPS') &&
        !w.includes('[alternating_salvo_polarity]: pooled armor_penetration tuning') &&
        !w.includes('[cold_bore_burst]: Tier-0/cold-hover DPS') &&
        !w.includes('cross-card cold-bore+polarity-shield:') &&
        !w.includes('cross-card cold-bore+polarity-shield-regression:') &&
        !w.includes('cross-card shatter-breach+polarity-shield:') &&
        !w.includes('cross-card terminal-execution+cinderlets:') &&
        !w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
        !w.includes('cross-card polarity+shred-resonance:') &&
        !w.includes('cross-card polarity+casing-bypass:') &&
        !w.includes('cross-card deployable-cap:') &&
        !w.includes('cross-card zero-kb+knockback-payoff:') &&
        !w.includes('cross-card trench-baffle+barrier:') &&
        !w.includes('cross-card ricochet+raw-hit-trigger:') &&
        !w.includes('cross-card cold-bore+quench-discharge:') &&
        !w.includes('cross-card bulwark-autovent+hold-fire:') &&
        !w.includes('[kinetic_bulwark_slam]: copy implies opt-in') &&
        !w.includes('cross-card split-harvest+cinderlets:') &&
        !w.includes('detailSummary omits ruleChangeSummary mechanic tokens') &&
        !w.includes('cross-card fuel-air+burn-source:') &&
        !w.includes('[storm_pylon_surge_tide]:') &&
        !w.includes('[volatile_ashfall_tide]:') &&
        !w.includes('[alternating_salvo_polarity]: 2-shot shielded DPS') &&
        !w.includes('[resonance_crater_anchor]: standalone Boss DPH') &&
        !w.includes('[twin_beam_filament]:') &&
        !w.includes('[aegis_shield_discharge]: 60Hz Tier-3 empowered volley disparity') &&
        !w.includes('[pain_shackle_link]: standalone linked DPH') &&
        !w.includes('[kiln_draft_bellows_tide]: Boss-exempt cycle DPS') &&
        !w.includes('[quench_discharge_cone]: missing tuning-scaling') &&
        !w.includes('[slag_bleed_heat_band]: burst-vent main-gun duty cycle') &&
        !w.includes('in-combat solo cap mismatch') &&
        !w.includes('[choke_bore_sabot]: standalone') &&
        !w.includes('tradeoffSummary declares shared cooldown') &&
        !w.includes('cross-card split-prism+terminal-execution:') &&
        !w.includes('cross-card split-prism+rail-corridor:') &&
        !w.includes('[skewer_rupture_ramp]: zero-tax steady-state multi-target DPS') &&
        !w.includes('[vacuum_slipstream_lane]: standalone Boss DPH') &&
        !w.includes('cross-card redline-adrenaline+high-barrier:') &&
        !w.includes('[guardrail_bankshot_ricochet]: break-even bank rate') &&
        !w.includes('cross-card gravity-barricade+rail-corridor:') &&
        !w.includes('silently nullifies bonus crit from co-draftable') &&
        !w.includes('armor_break_salvage_surge]: uncapped per-tide shield-break heal') &&
        !w.includes('[casing_bypass_core]: discrete STK saves 0 shots') &&
        !w.includes('unscaled spec.fireRate attach cooldown') &&
        !w.includes('[overkill_concussion_blast]: ruleChangeSummary claims pre-tax') &&
        !w.includes('unconditional weaponReadyToFire reload gate') &&
        !w.includes('cross-card choke-bore+cryo-inversion:') &&
        !w.includes('undisclosed perTargetAttachCooldownSec') &&
        !w.includes('static "基伤" copy') &&
        !w.includes('cross-card cryo-inversion+aegis-discharge:') &&
        !w.includes('cross-card charge+casing-bypass:') &&
        !w.includes('pooled Tier-1 sustain under') &&
        !w.includes('cross-card mutual-fragility+sustain-stack:') &&
        !w.includes('coldPierceBonus=+1 unshielded multi-target') &&
        !w.includes('cross-card cold-bore+gearshift-surge:') &&
        !w.includes('cross-card lock-cool-refund-bypass:') &&
        !w.includes('cross-card slag-plate+field-repair-empower:') &&
        !w.includes('ruleChangeSummary omits #07 cold-bore joint 1.65x/+40%') &&
        !w.includes('ruleChangeSummary omits #22/#26 lock-cool suppression') &&
        !w.includes('ruleChangeSummary omits shared #02 9.2/s') &&
        !w.includes('ruleChangeSummary omits own <=35% lock-cool refund suppression') &&
        !w.includes('ruleChangeSummary omits #07 coldPierceBonus erasure') &&
        !w.includes('ruleChangeSummary omits #07 cold-bore joint 1.65x cap') &&
        !w.includes('ruleChangeSummary omits #22 redline lock-cool suppression') &&
        !w.includes('cross-card cold-bore+kill-vent:') &&
        !w.includes('cross-card cold-bore+uncapped-amp:') &&
        !w.includes('cross-card cold-bore+pierce-line:') &&
        !w.includes('cross-card thermal-sink+gearshift:') &&
        !w.includes('cross-card quench+redline-governor-lock:') &&
        !w.includes('cross-card cold-bore-floor-bypass:') &&
        !w.includes('cross-card cold-bore+kill-vent-trap:') &&
        !w.includes('cross-card cold-bore+charge-cap-trap:') &&
        !w.includes('cross-card cold-bore+choke-bore-split:') &&
        !w.includes('ruleChangeSummary omits #831 BJ #07 1.65x cap') &&
        !w.includes('core conflict-copy omissions:') &&
        !w.includes('expansion conflict-copy omissions:'),
    );
    expect(nonQ10BOrR35Warnings.length).toBeLessThanOrEqual(3);

    // 1. [Q9] Stripping requiresStatusSource from #45 must now be a hard ERROR (promoted from [WARN])
    const noGate45 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'ballistics-slag-contagion'
          ? { ...c, draftPolicy: { ...c.draftPolicy, requiresStatusSource: false } }
          : c,
      ),
    });
    expect(
      noGate45.errors.some((e) => e.includes('ballistics-slag-contagion') && e.includes('status-source')),
      '[Commit 5N] #45 without status-source draft prerequisite must now be a hard error',
    ).toBe(true);

    // 2. [Q8] Raising #49 or #50 minMaxBarrier back to 48 alongside #16 must now be a hard ERROR (promoted from [WARN])
    for (const partnerId of ['survival-aegis-discharge', 'survival-kinetic-bulwark-slam'] as const) {
      const cap48Res = validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS,
        expansionCards: allExpansion30.map((c) =>
          c.id === partnerId
            ? {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'aegis_shield_discharge' || e.kind === 'kinetic_bulwark_slam'
                      ? { ...e, minMaxBarrier: 48 }
                      : e,
                  ),
                },
              }
            : c,
        ),
      });
      expect(
        cap48Res.errors.some((e) => e.includes('cross-card barrier stacking') && e.includes(partnerId)),
        `[Commit 5N] #16 + ${partnerId} combined barrier cap=48 > 36 must now be a hard error`,
      ).toBe(true);
    }

    // 3. [Q9] #26 cryo_inversion_redline must enforce mutual exclusion with #16 manual_vent_barrier & #23 quench_discharge_cone
    for (const conflictId of ['survival-emergency-purge-shield', 'chassis-quench-discharge'] as const) {
      const unconflicted26 = validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS,
        expansionCards: allExpansion30.map((c) =>
          c.id === 'chassis-cryo-inversion-core'
            ? {
                ...c,
                draftPolicy: {
                  ...c.draftPolicy,
                  conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter((id) => id !== conflictId),
                },
              }
            : c.id === conflictId
              ? {
                  ...c,
                  draftPolicy: {
                    ...c.draftPolicy,
                    conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                      (id) => id !== 'chassis-cryo-inversion-core',
                    ),
                  },
                }
              : c,
        ),
      });
      expect(
        unconflicted26.errors.some((e) => e.includes('chassis-cryo-inversion-core') && e.includes(conflictId)),
        `[Commit 5N] #26 cryo_inversion_redline must enforce mutual exclusion with ${conflictId}`,
      ).toBe(true);
    }

    // 4. [Q9] #59 weld_drone_bay must enforce barrierCap <= maxBarrierPerTide so full-barrier hull weld is reachable in 1 tide
    const unreachableWeld59 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'survival-weld-drone-bay'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'weld_drone_bay' ? { ...e, barrierCap: 32, maxBarrierPerTide: 24 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      unreachableWeld59.errors.some((e) => e.includes('weld_drone_bay') && e.includes('barrierCap')),
      '[Commit 5N] #59 weld_drone_bay must reject barrierCap > maxBarrierPerTide (unreachable single-tide hull repair)',
    ).toBe(true);

    // 5. CODEX.md syncs live #45 requiresStatusSource & Commit 5N milestone (core warning count reduced 3->2 after Commit 6G cleared #08 Redline singularity)
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).toMatch(/[1-3] 条/);
    expect(codex).toContain('Commit 5N');
  });

  it('[Commit 5O] runDraftAudit audits deadStatusSourceOffers across full 50-card staged pool with zero dead-status/burn/conflict leaks', () => {
    const all50Map = new Map<string, DraftableCardDef>();
    for (const c of [
      ...ALL_UPGRADE_CARDS,
      ...BATCH3A_EXPANSION_CARDS,
      ...BATCH3B_EXPANSION_CARDS,
    ]) {
      all50Map.set(c.id, c);
    }
    const all50 = [...all50Map.values()];
    expect(all50.length).toBeGreaterThanOrEqual(50);

    const audit50 = runDraftAudit({
      data: cloneBundle(),
      cards: all50,
      offersPerTurret: 500,
      baseSeed: 20261210,
    });
    expect(audit50.deadStatusSourceOffers, '[Commit 5O] 50-card draft must emit 0 dead #45 status-source leaks').toBe(0);
    expect(audit50.deadBurnSourceOffers, '[Commit 5O] 50-card draft must emit 0 dead #37 burn-source leaks').toBe(0);
    expect(audit50.conflictOffers, '[Commit 5O] 50-card draft must emit 0 owned or intra-offer conflict leaks').toBe(0);
    expect(audit50.zeroOfferCardIds, '[Commit 5O] all 50 cards must be offerable in draft audit').toEqual([]);
    expect(audit50.budgetSpreadLe2Rate).toBeGreaterThanOrEqual(0.98);
    expect(audit50.distinctCategoriesGe2Rate).toBeGreaterThanOrEqual(0.98);
    expect(audit50.distinctRuleTargetsGe2Rate).toBeGreaterThanOrEqual(0.98);
    expect(audit50.maxSlotCategorySkewRatio).toBeLessThanOrEqual(1.25);

    // Negative check: even in a minimal 3-card pool where only 2 non-status cards are eligible on non-burn turrets,
    // generateDraftOffer never bypasses canDraftCard, keeping deadStatusSourceOffers strictly 0.
    const statusGatedOnly = all50.filter(
      (c) =>
        c.id === 'ballistics-slag-contagion' ||
        c.id === 'survival-ablative-plates' ||
        c.id === 'survival-recoil-bulwark',
    );
    const forcedFallbackAudit = runDraftAudit({
      data: cloneBundle(),
      cards: statusGatedOnly,
      offersPerTurret: 10,
      baseSeed: 42,
    });
    expect(forcedFallbackAudit.deadStatusSourceOffers).toBe(0);
  });

  it('[Commit 5O / R32-SYS-1..5] closes Q10A/Q10B validator drift (#32 pierce refund & <=38s fins, #26 4-tier sustained DPS, #25 0.45x cool & rifling cap) and CODEX parity', () => {
    const allExpansion30 = EXPANSION_UPGRADE_CARDS;
    const fullLive50 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(fullLive50.errors).toEqual([]);

    // 1. [R32-SYS-1a] #32 choke_bore_sabot 0-pierce finite-but->38s sustain under 5x cooling-fins MUST be a hard ERROR
    // mawbore: gross=25.92, heatRateMult=0.80*1.175=0.94 -> 0-tuning overheat=31.6s (<=38s), 5x fins net=2.423/s (>0) -> 110/2.423=45.4s (>38s!)
    const bad32Fins = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-choke-bore-sabot'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'choke_bore_sabot'
                    ? { ...e, fireRateMultiplier: 0.8, heatPerShotMultiplier: 1.175 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      bad32Fins.errors.some((e) => e.includes('chassis-choke-bore-sabot') && e.includes('38s')),
      '[R32-SYS-1a] #32 finite >38s sustain under 5x cooling-fins must be rejected as hard error (not only net<=0)',
    ).toBe(true);

    // 2. [R32-SYS-1b / Q10D / Commit 5Q] Live Q10D #32 (1.28x heat, 8% refund) CLEARS the >38s first-pierce guard,
    // while regressed Q10B #32 (1.24x heat, 14% refund -> 38.89s / 60.13s w/ 5x fins) MUST now hard-error
    expect(
      fullLive50.errors.some((e) => e.includes('chassis-choke-bore-sabot') && e.includes('first-pierce')),
      '[R32-SYS-1b / Q10D / Commit 5Q] live Q10D #32 (1.28x heat, 8% refund) must clear first-pierce >38s error',
    ).toBe(false);
    const regressed32Refund = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-choke-bore-sabot'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'choke_bore_sabot'
                    ? { ...e, heatPerShotMultiplier: 1.24, firstPierceHeatRefundRatio: 0.14 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      regressed32Refund.errors.some((e) => e.includes('chassis-choke-bore-sabot') && e.includes('first-pierce')),
      '[R32-SYS-1b / Commit 5Q] regressed Q10B #32 (1.24x heat, 14% refund) must hard-error (>38s sustain on mawbore)',
    ).toBe(true);

    // 3. [R32-SYS-2 / Q10D / Commit 5Q] Live Q10D #26 (1.10x cold RoF <= 1.03x sustained) CLEARS the Redline dominance guard,
    // while regressed Q10B #26 (1.35x cold RoF -> 1.163x) MUST now hard-error
    expect(
      fullLive50.errors.some((e) => e.includes('chassis-cryo-inversion-core') && e.includes('Redline')),
      '[R32-SYS-2 / Q10D / Commit 5Q] live Q10D #26 (1.10x cold RoF) must clear 4-tier sustained Redline dominance error',
    ).toBe(false);
    const regressed26Cryo = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-cryo-inversion-core'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'cryo_inversion_redline'
                    ? { ...e, coldFireRateMultiplier: 1.35 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      regressed26Cryo.errors.some((e) => e.includes('chassis-cryo-inversion-core') && e.includes('Redline')),
      '[R32-SYS-2 / Commit 5Q] regressed Q10B #26 (1.35x cold RoF) must hard-error on 4-tier sustained Redline dominance',
    ).toBe(true);

    // 4. [R32-SYS-3] #25 slag_bleed_heat_band must enforce maxBandDps * dmgRiflingMult (1.07x) <= 72 as hard ERROR
    const bad25Rifling = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-slag-bleed-cooler'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'slag_bleed_heat_band' ? { ...e, maxBandDps: 69 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      bad25Rifling.errors.some((e) => e.includes('slag_bleed_heat_band') && e.includes('maxBandDps')),
      '[R32-SYS-3] #25 maxBandDps=69 (x1.07 rifling = 73.83 > 72) must be rejected as hard error',
    ).toBe(true);

    // 5. [R32-SYS-5] docs/CODEX.md must NOT retain stale '#26 零破甲低温红线' copy contradicted by live Q10B +12% shred
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).not.toContain('零破甲低温红线');
    expect(codex).toContain('Commit 5O');
  });

  it('[Commit 5P / R33-SYS-1..4] hardens #26 cryoRedlineFireRateMultiplier + independent 2.5x cap check, #32+#22 pooledHeatCap + pierce-refund hover, #25 live Q10C 0.85x cool, and CODEX/BALANCE parity', () => {
    const allExpansion30 = EXPANSION_UPGRADE_CARDS;
    const fullLive50 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(fullLive50.errors).toEqual([]);
    // [Commit 6W -> 7N] 50-card no-meta ceiling 110, 60-card no-meta ceiling 173
    expect(fullLive50.warnings.length).toBeLessThanOrEqual(allExpansion30.length > 30 ? 173 : 110);

    // 1. [R33-SYS-1a] #26 must honor BOTH `cryoRedlineFireRateMultiplier` and Q10D R2 `coldFireRateMultiplier` (1.10x inside 2.5x cap clears all #26 warnings)
    for (const fieldName of ['cryoRedlineFireRateMultiplier', 'coldFireRateMultiplier'] as const) {
      const q10d26 = validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS,
        expansionCards: allExpansion30.map((c) =>
          c.id === 'chassis-cryo-inversion-core'
            ? {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) => {
                    if (e.kind !== 'cryo_inversion_redline') return e;
                    const rest = { ...(e as unknown as Record<string, unknown>) };
                    delete rest['coldFireRateMultiplier'];
                    delete rest['cryoRedlineFireRateMultiplier'];
                    return { ...rest, [fieldName]: 1.1 } as unknown as typeof e;
                  }),
                },
              }
            : c,
        ),
      });
      expect(
        q10d26.errors.some((e) => e.includes('chassis-cryo-inversion-core')) ||
          q10d26.warnings.some(
            (w) =>
              w.includes('[cryo_inversion_redline]') &&
              !w.includes('shielded sustained Cryo-Redline DPS') &&
              !w.includes('ruleChangeSummary omits own <=35% lock-cool'),
          ),
        `[R33-SYS-1a / Commit 5Q] #26 ${fieldName}=1.10 (Q10D R2) must clear unarmored Cryo Redline dominance & cap-bypass errors/warnings instead of falling back to 1.35x`,
      ).toBe(false);
    }

    // 2. [R33-SYS-1b / Commit 5Q] Even if passiveCoolMultiplier is lowered to mask 4-tier sustained dominance (breachCount=0), uncapped #03+#53+#26 > 2.50x MUST hard-error
    const maskedCapBypass26 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-cryo-inversion-core'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'cryo_inversion_redline'
                    ? ({ ...e, passiveCoolMultiplier: 0.65, coldFireRateMultiplier: 1.35, uncappedFireRate: true } as unknown as typeof e)
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      maskedCapBypass26.errors.some(
        (e) => e.includes('chassis-cryo-inversion-core') && e.includes('2.50x'),
      ),
      '[R33-SYS-1b / Commit 5Q] uncapped #03+#53+#26 > 2.50x cap bypass must hard-error even when passiveCoolMultiplier masks 4-tier sustained dominance',
    ).toBe(true);

    // 3. [R33-SYS-2a] #32 + #22 0-pierce Redline hover must include 5x cooling-fins pooledHeatCap (+10 -> bandHeat=22, not 20)
    // Shared turret is ashrain (mawbore excluded by #22): live Q10D grossT1=32.9183, with #22 redlineHeatMultiplier=0.697 -> netRed=0.5441/s -> bandHeat=20 gives 36.76s (misses!), bandHeat=22 gives 40.44s (>38s hard ERROR!)
    const bad32GovPooledCap = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-redline-governor'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'redline_governor_valve'
                    ? { ...e, redlineHeatMultiplier: 0.697 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      bad32GovPooledCap.errors.some(
        (e) =>
          e.includes('chassis-choke-bore-sabot') &&
          e.includes('chassis-redline-governor') &&
          e.includes('38s'),
      ),
      '[R33-SYS-2a] #32 + #22 Redline hover on ashrain must include +10 cooling-fins heat cap (22/0.5441=40.44s > 38s hard error)',
    ).toBe(true);

    // 4. [R33-SYS-2b] #32 first-pierce refund + #22 on ashrain (live Q10D grossRed=28.9681) must hard-error at infinite hover (23% refund: net=-0.095/s <= 0) and warn when >38s (21.5% refund: 64.7s)
    const inf32GovPierce = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-choke-bore-sabot'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'choke_bore_sabot'
                    ? ({ ...e, firstPierceHeatRefundRatio: 0.23 } as unknown as typeof e)
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      inf32GovPierce.errors.some(
        (e) =>
          e.includes('chassis-choke-bore-sabot') &&
          e.includes('chassis-redline-governor') &&
          e.includes('infinite'),
      ),
      '[R33-SYS-2b] #32 23% first-pierce refund + #22 on ashrain (net<=0) must hard-error as infinite Redline hover',
    ).toBe(true);
    const warn32GovPierce = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-choke-bore-sabot'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'choke_bore_sabot'
                    ? ({ ...e, firstPierceHeatRefundRatio: 0.215 } as unknown as typeof e)
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      warn32GovPierce.errors.some(
        (e) =>
          e.includes('chassis-choke-bore-sabot') &&
          e.includes('chassis-redline-governor') &&
          e.includes('redline-hover'),
      ),
      '[R33-SYS-2b / Commit 5Q] #32 21.5% first-pierce refund + #22 on ashrain (64.7s > 38s) must now hard-error as Redline hover breach',
    ).toBe(true);

    // 5. [R33-SYS-3] #25 slag_bleed_heat_band default firingCoolMultiplier must align with live Q10C/Q10D 0.85x (not stale Q10A 0.45x) and validate explicit bounds
    // Synthetic #25 (with firingCoolMultiplier omitted) + #04 unconflicted on ashrain with #04 damage=484: stale 0.45x -> 6.667s (72.60 > 72 DPS false error), live Q10C/Q10D 0.85x -> 6.800s (71.18 <= 72 DPS clean!)
    const unconflicted25and04 = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: cloneBundle().cards.map((c) =>
        c.id === 'chassis-overheat-blast'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: ['ridgebreaker', 'cinderlob', 'mawbore', 'ashlance', 'tidereel'] as const },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'overheat_blast' ? { ...e, damage: 484 } : e,
                ),
              },
            }
          : c,
      ),
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-slag-bleed-cooler'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                  (id) => id !== 'chassis-overheat-blast',
                ),
              },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'slag_bleed_heat_band'
                    ? ({ ...e, firingCoolMultiplier: undefined } as unknown as typeof e)
                    : e,
                ),
              },
            }
          : c,
      ),
    };
    const q10c25Res = validateGameData(unconflicted25and04);
    expect(
      q10c25Res.errors.some(
        (e) => e.includes('chassis-slag-bleed-cooler') && e.includes('firing-cool'),
      ),
      '[R33-SYS-3] #25 default firing-cool must reflect live Q10C/Q10D 0.85x (484 dmg / 6.800s = 71.18 <= 72 DPS), not stale 0.45x',
    ).toBe(false);
    const bad25CoolBounds = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-slag-bleed-cooler'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'slag_bleed_heat_band'
                    ? ({ ...e, firingCoolMultiplier: false, ventingCoolMultiplier: 0.9, ceasefireCoolMultiplier: 3.0 } as unknown as typeof e)
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      bad25CoolBounds.errors.some((e) => e.includes('firingCoolMultiplier')),
      '[R33-SYS-3] non-numeric/out-of-range #25 firingCoolMultiplier (e.g. false) must hard-error without Number() coercion',
    ).toBe(true);
    expect(
      bad25CoolBounds.errors.some((e) => e.includes('ventingCoolMultiplier')),
      '[R33-SYS-3] out-of-range Q10D #25 ventingCoolMultiplier (<=1) must hard-error',
    ).toBe(true);
    expect(
      bad25CoolBounds.errors.some((e) => e.includes('ceasefireCoolMultiplier')),
      '[R33-SYS-3] out-of-range #25 ceasefireCoolMultiplier (>2.5) must hard-error',
    ).toBe(true);

    // 6. [R33-SYS-4] docs/CODEX.md & docs/BALANCE.md sync live Q10C 0.85x/1.85x, default-seed 20/40/50 audit fingerprints & owned-vs-offered wording
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).toContain('Commit 5P');
    expect(codex).toContain('3bff820e');
    expect(codex).toContain('b52147d8');
    expect(codex).toContain('0.85×');
    expect(codex).not.toContain('44358458');
    const balance = readFileSync(resolve(process.cwd(), 'docs/BALANCE.md'), 'utf8');
    expect(balance).not.toContain('持有/同槽');
    expect(balance).toContain('持有-待选');
  });

  it('[Commit 5Q / R34-SYS-3 + Q10D Hard-Error Promotion] closes standalone #22 <=38s, pooled Batch 3B tunings, Tier-1 minGrossHeatFactor, and promotes #26/#32 Q10D monitors to hard errors', () => {
    const allExpansion30 = EXPANSION_UPGRADE_CARDS;
    expect(allExpansion30.length).toBeGreaterThanOrEqual(30);
    const fullLive50 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(fullLive50.errors).toEqual([]);
    // [Commit 6W -> 7N] 50-card no-meta ceiling 110, 60-card no-meta ceiling 173
    expect(fullLive50.warnings.length).toBeLessThanOrEqual(allExpansion30.length > 30 ? 173 : 110);

    // 1. [R34-SYS-3A] Standalone #22 redline_governor_valve at 0.86 stretches tidereel Tier-1 Redline hover to 69.6s (>38s) -> MUST hard-error
    const slowGov22 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-redline-governor'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'redline_governor_valve' ? { ...e, redlineHeatMultiplier: 0.86 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      slowGov22.errors.some(
        (e) => e.includes('redline_governor_valve') && e.includes('tidereel') && e.includes('38s'),
      ),
      '[R34-SYS-3A] standalone #22 redlineHeatMultiplier=0.86 (tidereel 69.6s > 38s Redline hover) must hard-error',
    ).toBe(true);

    // 2. [R34-SYS-3B] Split-tuning smuggling across 2 barrel_damage tunings (>72 #25 DPS) and 2 cooling_capacity tunings (>38s #32 sustain) MUST hard-error
    const splitDmgSmuggle = validateGameData({
      ...cloneBundle(),
      tunings: [
        ...FIELD_TUNINGS,
        {
          id: 'tuning-barrel-rifling-split',
          name: '副膛精校',
          summary: '基础伤害 +1.4%',
          maxStacks: 5,
          effect: { kind: 'barrel_damage', damageBonusRatio: 0.014 },
        },
      ],
      expansionCards: allExpansion30,
    });
    expect(
      splitDmgSmuggle.errors.some(
        (e) => e.includes('chassis-slag-bleed-cooler') && e.includes('maxBandDps'),
      ),
      '[R34-SYS-3B] pooled barrel_damage across 2 tunings (1.14x * 64 = 72.96 > 72) must hard-error on #25',
    ).toBe(true);

    const splitCoolSmuggle = validateGameData({
      ...cloneBundle(),
      tunings: [
        ...FIELD_TUNINGS.map((t) =>
          t.id === 'tuning-cooling-fins'
            ? { ...t, maxStacks: 2, effect: { kind: 'cooling_capacity' as const, coolRateBonusRatio: 0.01, heatCapacityBonus: 2 } }
            : t,
        ),
        {
          id: 'tuning-cooling-fins-b',
          name: '副散热鳍片',
          summary: '散热效率 +2%，热容 +2',
          maxStacks: 5,
          effect: { kind: 'cooling_capacity' as const, coolRateBonusRatio: 0.02, heatCapacityBonus: 2 },
        },
      ],
      expansionCards: allExpansion30,
    });
    expect(
      splitCoolSmuggle.errors.some(
        (e) => e.includes('chassis-choke-bore-sabot') && e.includes('mawbore') && e.includes('38s'),
      ),
      '[R34-SYS-3B] pooled cooling_capacity across 2 tunings (+12% cool / +14 cap) must hard-error on #32 mawbore (>38s)',
    ).toBe(true);

    // 3. [R34-SYS-3C] fire_cadence net heat-discount smuggling (minGrossHeatFactor=0.9508 -> tidereel 61.9s > 38s) MUST hard-error
    const feedDiscountSmuggle = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.id === 'tuning-feed-servo'
          ? {
              ...t,
              maxStacks: 5,
              effect: { kind: 'fire_cadence' as const, fireRateBonusRatio: 0.002, heatPerShotMultiplier: 0.988 },
            }
          : t,
      ),
      expansionCards: allExpansion30,
    });
    expect(
      feedDiscountSmuggle.errors.some(
        (e) => e.includes('cooling_capacity') && e.includes('tidereel') && e.includes('38s'),
      ),
      '[R34-SYS-3C] Tier-1 <=38s guard must apply minGrossHeatFactor (tidereel 61.9s > 38s under net heat-discount feed tuning)',
    ).toBe(true);

    // 4. [Commit 5Q · Q10D Hard-Error Promotion] Regressed #26 (1.35x or uncapped >2.50x) and #32 (14% pierce refund or 21.5% #32+#22 hover) MUST now be hard ERRORS
    const reg26Dom = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-cryo-inversion-core'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'cryo_inversion_redline' ? { ...e, coldFireRateMultiplier: 1.35 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      reg26Dom.errors.some((e) => e.includes('chassis-cryo-inversion-core') && e.includes('Redline')),
      '[Commit 5Q] post-Q10D regressed #26 (1.35x cold RoF) must now be a hard ERROR',
    ).toBe(true);

    const reg32Refund = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: allExpansion30.map((c) =>
        c.id === 'chassis-choke-bore-sabot'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'choke_bore_sabot'
                    ? { ...e, heatPerShotMultiplier: 1.24, firstPierceHeatRefundRatio: 0.14 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      reg32Refund.errors.some((e) => e.includes('chassis-choke-bore-sabot') && e.includes('first-pierce')),
      '[Commit 5Q] post-Q10D regressed #32 (1.24x heat, 14% refund) must now be a hard ERROR',
    ).toBe(true);

    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).toContain('Commit 5Q');
    expect(codex).toContain('40 → 50');
  });

  it('[Commit 5R / Commit 5T] pools barrel_damage across split tunings for #24 furnace_overpressure_chamber rifling hard error', () => {
    const splitRifling24 = validateGameData({
      ...cloneBundle(),
      tunings: [
        ...FIELD_TUNINGS.map((t) =>
          t.id === 'tuning-barrel-rifling'
            ? { ...t, maxStacks: 2, effect: { kind: 'barrel_damage' as const, damageBonusRatio: 0.01 } }
            : t,
        ),
        {
          id: 'tuning-barrel-rifling-b',
          name: '副膛精校',
          summary: '基础伤害 +2%',
          maxStacks: 5,
          effect: { kind: 'barrel_damage', damageBonusRatio: 0.02 },
        },
      ],
      expansionCards: EXPANSION_UPGRADE_CARDS,
    });
    expect(
      splitRifling24.errors.some(
        (e) => e.includes('furnace_overpressure_chamber') && e.includes('rifling'),
      ),
      '[Commit 5R / Commit 5T R36-SYS-2] #24 furnace_overpressure_chamber rifling guard must pool split barrel_damage tunings (+12% total) as hard ERROR',
    ).toBe(true);
  });

  it('[Commit 5S / R35-SYS-1..4] guards #21/#21+#22 discrete Tier-1 hover, #16+#49/#50 full per-tide barrier & #59 hard ERR, #23 6-turret payback & #46 turret EV, CODEX parity, and peer draft starvation', () => {
    const live50 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(live50.errors).toEqual([]);

    // 1. [R35-SYS-1] #21 discrete-shot Tier-1 >38s & #21+#22 infinite Redline hover on tidereel (incl. surge*redlineHeatMult floor=0.65 & surgeShots<=shotsPerCycle)
    expect(
      live50.warnings.some((w) => w.includes('throttle_gearshift_surge') && w.includes('tidereel') && w.includes('38s')),
      '[R35-SYS-1] #21 discrete shot-window packing must warn when Tier-1 overheat exceeds 38s on tidereel',
    ).toBe(true);
    expect(
      live50.warnings.some((w) => w.includes('chassis-gearshift-surge') && w.includes('chassis-redline-governor') && w.includes('tidereel')),
      '[R35-SYS-1] co-draftable #21+#22 must warn on tidereel infinite/over-38s Redline hover',
    ).toBe(true);
    const surge078With22 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-gearshift-surge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'throttle_gearshift_surge' ? { ...e, surgeHeatMultiplier: 0.78 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      surge078With22.warnings.some((w) => w.includes('cross-card redline hover:') && w.includes('tidereel(Inf)')),
      '[Commit 5S R2 P1-1] #21(surge=0.78) + #22(0.88) multiplies to max(0.65, 0.6864) and must still catch tidereel infinite Redline hover',
    ).toBe(true);
    const shortCycle21 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-gearshift-surge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'throttle_gearshift_surge'
                    ? { ...e, triggerCooldownSec: 1.5, windowSec: 0.9, staleTierThresholdSec: 1.25, surgeHeatMultiplier: 0.65 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      shortCycle21.errors.some((e) => e.includes('throttle_gearshift_surge') && e.includes('cinderlob') && e.includes('0.70x')),
      '[Commit 5S R2 P1-2] clamping surgeShots <= shotsPerCycle must catch cinderlob 0.65x < 0.70x extreme cooling runaway as hard ERROR',
    ).toBe(true);

    // 2. [R35-SYS-2] #16+#49 (70/tide) & #16+#50 (38/tide) full per-tide barrier budget warning + #59 hard ERROR
    expect(
      live50.warnings.some((w) => w.includes('survival-aegis-discharge') && w.includes('70')),
      '[R35-SYS-2] #16+#49 full per-tide barrier budget (70 > 36) must emit a cross-card warning',
    ).toBe(true);
    expect(
      live50.warnings.some((w) => w.includes('survival-kinetic-bulwark') && w.includes('38')),
      '[R35-SYS-2] #16+#50 full per-tide barrier budget (38 > 36) must emit a cross-card warning',
    ).toBe(true);
    const unconflicted59 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-weld-drone-bay'
          ? { ...c, draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: [] } }
          : c.id === 'survival-aegis-discharge'
            ? {
                ...c,
                draftPolicy: {
                  ...c.draftPolicy,
                  conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                    (id) => id !== 'survival-weld-drone-bay',
                  ),
                },
              }
            : c,
      ),
    });
    expect(
      unconflicted59.errors.some((e) => e.includes('survival-weld-drone-bay') && e.includes('cross-card barrier stacking')),
      '[R35-SYS-2] #59 weld_drone_bay barrier stacking >36/tide must now be a hard ERROR',
    ).toBe(true);

    // 3. [R35-SYS-3A/B] #23 lists all 6 turrets (no early break) & hard-errors >4.0x; #46 warns on mawbore/ashrain negative EV
    const quench23Warn = live50.warnings.find((w) => w.includes('quench_discharge_cone') && w.includes('payback'));
    expect(quench23Warn, '[R35-SYS-3A] #23 payback warning must exist').toBeDefined();
    for (const tid of ['ridgebreaker', 'ashrain', 'cinderlob', 'mawbore', 'ashlance', 'tidereel']) {
      expect(quench23Warn, `[R35-SYS-3A] #23 warning must report all 6 violating turrets including ${tid}`).toContain(tid);
    }
    const extreme23 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-quench-discharge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'quench_discharge_cone' ? { ...e, maxVentHeat: 30 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      extreme23.errors.some((e) => e.includes('quench_discharge_cone') && e.includes('4.0x')),
      '[R35-SYS-3A] #23 payback ratio >4.0x must be a hard ERROR',
    ).toBe(true);

    const shred46Warn = live50.warnings.find((w) => w.includes('shred_resonance_arc') && w.includes('break-even'));
    expect(shred46Warn, '[R35-SYS-3B] #46 must warn on negative-EV turrets (mawbore/ashrain)').toBeDefined();
    expect(shred46Warn).toContain('mawbore');
    expect(shred46Warn).toContain('ashrain');
    const extremeTrap46 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-shred-resonance'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'shred_resonance_arc'
                    ? { ...e, arcDamageRatio: 0.1, softTargetDamageMultiplier: 0.7 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      extremeTrap46.errors.some((e) => e.includes('shred_resonance_arc') && e.includes('mawbore') && e.includes('65%')),
      '[Commit 5S R2 P2-5] #46 break-even hard share >65% must be a hard ERROR on mawbore',
    ).toBe(true);

    // 4. [R35-SYS-4] CODEX parity (#26 T20 Law 3 flip + #53 invuln vs #16 self-burn) & draft-audit pooled zero-owned starvation
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).toContain('<= 35%');
    expect(codex).toContain('绝境铁闸');
    expect(codex).toContain('Commit 5S');

    const audit50 = runDraftAudit({
      data: cloneBundle(),
      cards: [...UPGRADE_CARDS, ...EXPANSION_UPGRADE_CARDS],
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    expect(audit50.fingerprintHash).toMatch(/^[0-9a-f]{8}$/);
    expect(audit50.deadBurnSourceOffers).toBe(0);
    expect(audit50.deadStatusSourceOffers).toBe(0);
    expect(audit50.conflictOffers).toBe(0);
    const starved = audit50.peerStarvedCards;
    expect(Array.isArray(starved), '[R35-SYS-4] runDraftAudit must expose peerStarvedCards diagnostic').toBe(true);
    expect(
      starved,
      '[Commit 6R] conflict-compensated draft picking must eliminate all conflict-starved archetype anchors on live 50-card pool',
    ).toEqual([]);
    const syntheticStarvedPool = [...UPGRADE_CARDS, ...EXPANSION_UPGRADE_CARDS].map((c) =>
      c.id === 'survival-weld-drone-bay'
        ? {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...UPGRADE_CARDS, ...EXPANSION_UPGRADE_CARDS]
                .filter((other) => other.id !== c.id)
                .slice(0, 32)
                .map((other) => other.id),
            },
          }
        : c,
    );
    const syntheticStarvedAudit = runDraftAudit({
      data: cloneBundle(),
      cards: syntheticStarvedPool,
      offersPerTurret: 300,
      baseSeed: 20261129,
    });
    expect(
      syntheticStarvedAudit.peerStarvedCards.some(
        (s) => s.cardId === 'survival-weld-drone-bay' && s.ratio < 0.75 && s.conflictCount >= 20,
      ),
      '[R35-SYS-4 / R37-SYS-2] eligible-slot peerStarvedCards must still isolate synthetic extreme-conflict starvation beyond compensation cap',
    ).toBe(true);
    const audit20 = runDraftAudit({
      data: cloneBundle(),
      cards: UPGRADE_CARDS,
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    expect(audit20.fingerprintHash).toMatch(/^[0-9a-f]{8}$/);
    expect(
      audit20.peerStarvedCards.length,
      '[Commit 5S R2 P2-5] pooled peerStarvedCards must have 0 false positives on the balanced 20-card base pool',
    ).toBe(0);
  });

  it('[Commit 5T / R36-SYS-1 & R36-SYS-2] enforces #32/#26 explicit field bounds + fail-closed refund guard, and promotes #24 rifling + achievable fire_cadence to hard ERR', () => {
    const baseFull = (): GameDataBundle => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });

    // 0. Live 50-card pool must continue passing with 0 errors (including #24 ashlance 71.79 <= 72 under 5x rifling + 4x feed-servo)
    const liveRes = validateGameData(baseFull());
    expect(liveRes.errors).toEqual([]);

    const mutateExpEffect = (
      cardId: string,
      patch: Record<string, unknown>,
      deleteKeys: readonly string[] = [],
      tuningsOverride?: typeof FIELD_TUNINGS,
    ) =>
      validateGameData({
        ...baseFull(),
        ...(tuningsOverride !== undefined ? { tunings: tuningsOverride } : {}),
        expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
          c.id === cardId
            ? {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e, idx) => {
                    if (idx !== 0) return e;
                    const copy: Record<string, unknown> = { ...(e as unknown as Record<string, unknown>), ...patch };
                    for (const k of deleteKeys) {
                      delete copy[k];
                    }
                    return copy as unknown as typeof e;
                  }),
                },
              }
            : c,
        ),
      });

    // 1. [R36-SYS-1] #32 choke_bore_sabot explicit range guards & fail-closed cross-card refund guard
    for (const badVal of [-0.01, 0.26, Number.NaN, Number.POSITIVE_INFINITY]) {
      const res = mutateExpEffect('chassis-choke-bore-sabot', { pierceDamageBonusPerStack: badVal });
      expect(
        res.errors.some((e) => e.includes('choke_bore_sabot') && e.includes('pierceDamageBonusPerStack')),
        `[R36-SYS-1] #32 must reject pierceDamageBonusPerStack=${String(badVal)}`,
      ).toBe(true);
    }
    for (const badVal of [-1, 1.5, 5, Number.NaN]) {
      const res = mutateExpEffect('chassis-choke-bore-sabot', { pierceDamageMaxStacks: badVal });
      expect(
        res.errors.some((e) => e.includes('choke_bore_sabot') && e.includes('pierceDamageMaxStacks')),
        `[R36-SYS-1] #32 must reject pierceDamageMaxStacks=${String(badVal)}`,
      ).toBe(true);
    }
    for (const badVal of [-0.05, 0.21, 1.0, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const res = mutateExpEffect('chassis-choke-bore-sabot', { firstPierceHeatRefundRatio: badVal });
      expect(
        res.errors.some((e) => e.includes('choke_bore_sabot') && e.includes('firstPierceHeatRefundRatio')),
        `[R36-SYS-1] #32 must reject firstPierceHeatRefundRatio=${String(badVal)}`,
      ).toBe(true);
    }
    // Specifically prove firstPierceHeatRefundRatio: 1.0 fails closed in cross-card check (never silently falls back to 0.14)
    const refundOneRes = mutateExpEffect('chassis-choke-bore-sabot', { firstPierceHeatRefundRatio: 1.0 });
    expect(refundOneRes.ok, '[R36-SYS-1] firstPierceHeatRefundRatio=1.0 must NEVER pass with 0 errors').toBe(false);
    expect(
      refundOneRes.errors.some(
        (e) => e.includes('choke_bore_sabot') && e.includes('firstPierceHeatRefundRatio') && e.includes('[0, 1)'),
      ),
      '[R36-SYS-1] #32 cross-card check must explicitly emit hard [ERR] for out-of-range firstPierceHeatRefundRatio=1.0 instead of substituting 0.14',
    ).toBe(true);

    // 2. [R36-SYS-1] #26 cryo_inversion_redline explicit range guards (coldFireRateMultiplier, cryoRedlineFireRateMultiplier, cryoRedlineArmorShredBonus)
    for (const frKey of ['coldFireRateMultiplier', 'cryoRedlineFireRateMultiplier'] as const) {
      const otherKey = frKey === 'coldFireRateMultiplier' ? 'cryoRedlineFireRateMultiplier' : 'coldFireRateMultiplier';
      for (const badFr of [0, -0.5, 0.95, 1.26, Number.NaN, Number.POSITIVE_INFINITY]) {
        const res = mutateExpEffect('chassis-cryo-inversion-core', { [frKey]: badFr }, [otherKey]);
        expect(
          res.errors.some((e) => e.includes('cryo_inversion_redline') && e.includes(frKey)),
          `[R36-SYS-1] #26 must reject ${frKey}=${String(badFr)}`,
        ).toBe(true);
      }
      const okRes = mutateExpEffect('chassis-cryo-inversion-core', { [frKey]: 1.1 }, [otherKey]);
      expect(
        okRes.errors.some((e) => e.includes('cryo_inversion_redline')),
        `[R36-SYS-1] #26 must accept valid ${frKey}=1.1`,
      ).toBe(false);
    }
    for (const badShred of [-0.01, 0.21, Number.NaN, Number.POSITIVE_INFINITY]) {
      const res = mutateExpEffect('chassis-cryo-inversion-core', { cryoRedlineArmorShredBonus: badShred });
      expect(
        res.errors.some((e) => e.includes('cryo_inversion_redline') && e.includes('cryoRedlineArmorShredBonus')),
        `[R36-SYS-1] #26 must reject cryoRedlineArmorShredBonus=${String(badShred)}`,
      ).toBe(true);
    }
    // [Commit 5T R2 P1-2] Reject mismatched duplicate coldFireRateMultiplier vs cryoRedlineFireRateMultiplier keys & never let alias=1.0 bypass >1.03x sustained Cryo Redline DPS guard
    const mismatchCryoRes = mutateExpEffect('chassis-cryo-inversion-core', {
      coldFireRateMultiplier: 1.25,
      cryoRedlineFireRateMultiplier: 1.0,
    });
    expect(
      mismatchCryoRes.errors.some(
        (e) =>
          e.includes('cryo_inversion_redline') &&
          e.includes('coldFireRateMultiplier') &&
          e.includes('cryoRedlineFireRateMultiplier'),
      ),
      '[Commit 5T R2 P1-2] #26 must hard-error when coldFireRateMultiplier and cryoRedlineFireRateMultiplier disagree',
    ).toBe(true);
    expect(
      mismatchCryoRes.errors.some(
        (e) => e.includes('4-tier sustained Cryo Redline DPS') && e.includes('1.03x'),
      ),
      '[Commit 5T R2 P1-2] cross-card sustained Cryo Redline DPS guard must resolve live coldFireRateMultiplier=1.25 first and reject >1.03x bypass',
    ).toBe(true);
    // Matching duplicate keys within valid range must remain accepted
    const matchingCryoRes = mutateExpEffect('chassis-cryo-inversion-core', {
      coldFireRateMultiplier: 1.1,
      cryoRedlineFireRateMultiplier: 1.1,
    });
    expect(
      matchingCryoRes.errors.some((e) => e.includes('cryo_inversion_redline')),
      '[Commit 5T R2 P1-2] #26 must accept matching coldFireRateMultiplier === cryoRedlineFireRateMultiplier === 1.1',
    ).toBe(false);

    // 3. [R36-SYS-2] #24 furnace_overpressure_chamber pooled rifling promoted to hard [ERR] + achievable fire_cadence stacks (9 - 5 = 4x feed-servo)
    const furnace290Res = mutateExpEffect('chassis-furnace-overpressure', {
      blastDamagePerStack: 58,
      blastDamageCap: 290,
    });
    expect(
      furnace290Res.errors.some(
        (e) => e.includes('furnace_overpressure_chamber') && e.includes('ashlance') && e.includes('rifling'),
      ),
      '[R36-SYS-2] raising #24 blastDamageCap 280->290 (58/stack) must trigger hard [ERR] on ashlance under pooled rifling + feed-servo',
    ).toBe(true);

    // Surgical feed-servo proof: blast=282 (57/stack) is 71.45 <= 72 with 5x rifling alone (0x feed-servo),
    // but jumps to 72.30 > 72 when remaining 4x tuning-feed-servo slots are factored into the 60Hz reheat loop!
    const tuningsWithoutFeed = FIELD_TUNINGS.filter((t) => t.effect.kind !== 'fire_cadence');
    const furnace282NoFeed = mutateExpEffect(
      'chassis-furnace-overpressure',
      { blastDamagePerStack: 57, blastDamageCap: 282 },
      [],
      tuningsWithoutFeed,
    );
    expect(
      furnace282NoFeed.errors.some(
        (e) => e.includes('furnace_overpressure_chamber') && e.includes('ashlance'),
      ),
      '[R36-SYS-2] control: #24 blast=282 without fire_cadence tunings stays 71.45 <= 72 on ashlance',
    ).toBe(false);
    const furnace282WithFeed = mutateExpEffect('chassis-furnace-overpressure', {
      blastDamagePerStack: 57,
      blastDamageCap: 282,
    });
    expect(
      furnace282WithFeed.errors.some(
        (e) =>
          e.includes('furnace_overpressure_chamber') &&
          e.includes('ashlance') &&
          e.includes('tuning-feed-servo'),
      ),
      '[R36-SYS-2] #24 blast=282 WITH 4x achievable tuning-feed-servo (9 - 5 rifling slots) jumps to 72.30 > 72 and must hard-error',
    ).toBe(true);
    // [Commit 5T R2 P2-1] Sub-unity gross-heat fire_cadence tuning ((1.013)*(0.987)=0.99983<=1) still cuts 60Hz reheat ticks 76->73 on ashlance and must be caught!
    const subUnityFeedTunings = FIELD_TUNINGS.map((t) =>
      t.effect.kind === 'fire_cadence'
        ? {
            ...t,
            effect: {
              ...t.effect,
              fireRateBonusRatio: 0.013,
              heatPerShotMultiplier: 0.987,
            },
          }
        : t,
    );
    const furnace282SubUnityFeed = mutateExpEffect(
      'chassis-furnace-overpressure',
      { blastDamagePerStack: 57, blastDamageCap: 282 },
      [],
      subUnityFeedTunings,
    );
    expect(
      furnace282SubUnityFeed.errors.some(
        (e) =>
          e.includes('furnace_overpressure_chamber') &&
          e.includes('ashlance') &&
          e.includes('tuning-feed-servo'),
      ),
      '[Commit 5T R2 P2-1] #24 blast=282 with sub-unity gross-heat fire_cadence (r=0.013, m=0.987, (1+r)*m<=1) must still hard-error via rate-sorted 60Hz reheat check',
    ).toBe(true);
  });

  it('[Commit 5U / R37-SYS-1..3 & R38-SYS-1..4 & 5T-R2-P2] closes #25 stat-stick/alias bypass, #23/#22+#23/#32+#21/#26+#21/#24 cross-card guards, unanchored #49+#50 ERR, #46 60Hz discrete cooldown, eligible-slot draft-audit starvation & CODEX symbol parity', () => {
    const baseFull = (): GameDataBundle => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });

    const liveRes = validateGameData(baseFull());
    expect(liveRes.errors).toEqual([]);

    const mutateExp = (
      cardId: string,
      patch: Record<string, unknown>,
      deleteKeys: readonly string[] = [],
      policyPatch?: Record<string, unknown>,
      tuningsOverride?: typeof FIELD_TUNINGS,
    ) =>
      validateGameData({
        ...baseFull(),
        ...(tuningsOverride !== undefined ? { tunings: tuningsOverride } : {}),
        expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
          c.id === cardId
            ? {
                ...c,
                ...(policyPatch !== undefined
                  ? { draftPolicy: { ...c.draftPolicy, ...policyPatch } as typeof c.draftPolicy }
                  : {}),
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e, idx) => {
                    if (idx !== 0) return e;
                    const copy: Record<string, unknown> = { ...(e as unknown as Record<string, unknown>), ...patch };
                    for (const k of deleteKeys) {
                      delete copy[k];
                    }
                    return copy as unknown as typeof e;
                  }),
                },
              }
            : c,
        ),
      });

    // 1. [R38-SYS-1] #25 slag_bleed_heat_band must require explicit firingCoolMultiplier in [0.50, 0.92] and reject mismatched venting/ceasefire cool aliases
    for (const [label, patch, del] of [
      ['firingCoolMultiplier=1.0', { firingCoolMultiplier: 1.0 }, []],
      ['firingCoolMultiplier=0', { firingCoolMultiplier: 0 }, []],
      ['omitted firingCoolMultiplier', {}, ['firingCoolMultiplier']],
    ] as const) {
      const res = mutateExp('chassis-slag-bleed-cooler', patch, del);
      expect(
        res.errors.some((e) => e.includes('slag_bleed_heat_band') && e.includes('firingCoolMultiplier')),
        `[R38-SYS-1] #25 must hard-error on ${label}`,
      ).toBe(true);
    }
    const mismatch25 = mutateExp('chassis-slag-bleed-cooler', {
      ventingCoolMultiplier: 1.85,
      ceasefireCoolMultiplier: 2.4,
    });
    expect(
      mismatch25.errors.some(
        (e) =>
          e.includes('slag_bleed_heat_band') &&
          e.includes('ventingCoolMultiplier') &&
          e.includes('ceasefireCoolMultiplier'),
      ),
      '[R38-SYS-1] #25 must hard-error when ventingCoolMultiplier and ceasefireCoolMultiplier disagree',
    ).toBe(true);

    // 2. [R37-SYS-1A/B/C] #23 solo Tier-1 sustain, #22+#23 60Hz Redline hover, and unanchored #49+#50 barrier stacking hard ERR
    const solo23Warn = liveRes.warnings.find(
      (w) => w.includes('quench_discharge_cone') && w.includes('Tier-1 continuous-fire sustain'),
    );
    expect(solo23Warn, '[R37-SYS-1B] live #23 must warn on Tier-1 sustain > 38s across turrets').toBeDefined();
    expect(solo23Warn).toContain('cinderlob(Inf)');
    expect(solo23Warn).toContain('mawbore(Inf)');
    expect(solo23Warn).toContain('tidereel(Inf)');
    const extreme23Sustain = mutateExp('chassis-quench-discharge', { maxVentHeat: 42, cooldownSec: 3.5 });
    expect(
      extreme23Sustain.errors.some((e) => e.includes('quench_discharge_cone') && e.includes('vent rate')),
      '[R37-SYS-1B] #23 extreme vent rate (>10/s) must hard-error',
    ).toBe(true);

    const combo2223Warn = liveRes.warnings.find(
      (w) => w.includes('cross-card redline hover:') && w.includes('chassis-redline-governor') && w.includes('chassis-quench-discharge'),
    );
    expect(combo2223Warn, '[R37-SYS-1A] live #22+#23 must warn on 0-tuning 60Hz Tier-1 Redline hover > 38s').toBeDefined();
    expect(combo2223Warn).toContain('ashrain(Inf)');
    expect(combo2223Warn).toContain('ashlance(Inf)');
    expect(combo2223Warn).toContain('tidereel(Inf)');
    // [Commit 5U R2 P1-2] Unreachable #23 minHeatRatio=0.95 (> #22 forcedOverheatRatio=0.90) must NOT false-positive as Redline hover
    const unreachable23 = mutateExp('chassis-quench-discharge', { minHeatRatio: 0.95 });
    expect(
      unreachable23.warnings.some(
        (w) =>
          w.includes('cross-card redline hover:') &&
          w.includes('chassis-redline-governor') &&
          w.includes('chassis-quench-discharge'),
      ),
      '[Commit 5U R2 P1-2] #23 minHeatRatio=0.95 (> #22 forcedOverheatRatio=0.90) is unreachable before forced overheat and must NOT warn',
    ).toBe(false);

    const unanchored4950 = validateGameData({
      ...baseFull(),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) => {
        if (c.id === 'survival-aegis-discharge' || c.id === 'survival-kinetic-bulwark-slam') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              exclusiveGroup: undefined,
              conflictsWithCardIds: ['survival-emergency-purge-shield', 'survival-weld-drone-bay'],
            },
          };
        }
        return c;
      }),
    });
    expect(
      unanchored4950.errors.some(
        (e) =>
          e.includes('unanchored cross-card barrier stacking') &&
          e.includes('survival-aegis-discharge') &&
          e.includes('survival-kinetic-bulwark-slam'),
      ),
      '[R37-SYS-1C] co-draftable #49+#50 without #15 anchor (68 > 36 barrier/tide) must hard-error',
    ).toBe(true);

    // 3. [R37-SYS-3 / R44-2] #46 shred_resonance_arc exact 60Hz discrete cooldown stepping + live slag-carapace 0.62 shieldDR pass-through (ashrain T2 54.9% / T3 63.2%)
    const shred46Warn = liveRes.warnings.find((w) => w.includes('shred_resonance_arc') && w.includes('break-even'));
    expect(shred46Warn, '[R37-SYS-3] #46 must report discrete 60Hz break-even warning on ashrain & mawbore').toBeDefined();
    expect(shred46Warn).not.toContain('37.5%');
    expect(shred46Warn).toContain('ashrain(');
    expect(shred46Warn).toMatch(/ashrain\(5[45]\.\d%\/6[23]\.\d%\)/);

    // 4. [R38-SYS-2] Cross-card #32+#21 (mawbore 88.8s/286.8s) & #26+#21 (4/5 turrets > 1.03x) monitors + extreme hard ERR
    const choke21Warn = liveRes.warnings.find(
      (w) => w.includes('cross-card choke+gearshift:') && w.includes('mawbore'),
    );
    expect(choke21Warn, '[R38-SYS-2] live #32+#21 must warn on mawbore Tier-1 sustain > 38s').toBeDefined();
    const cryo21Warn = liveRes.warnings.find(
      (w) => w.includes('cross-card cryo+gearshift:') && w.includes('ridgebreaker'),
    );
    expect(cryo21Warn, '[R38-SYS-2] live #26+#21 must warn on 4-tier sustained Cryo Redline DPS > 1.03x').toBeDefined();
    const extreme21 = mutateExp('chassis-gearshift-surge', { surgeHeatMultiplier: 0.45 });
    expect(
      extreme21.errors.some((e) => e.includes('cross-card choke+gearshift:')),
      '[R38-SYS-2] extreme #21 surgeHeatMultiplier=0.45 with #32 must hard-error',
    ).toBe(true);
    expect(
      extreme21.errors.some((e) => e.includes('cross-card cryo+gearshift:')),
      '[R38-SYS-2] extreme #21 surgeHeatMultiplier=0.45 with #26 must hard-error (>1.10x)',
    ).toBe(true);

    // 5. [R38-SYS-3 & 5T-R2-P2 & Commit 5U R2 P1-1] #24 cross-card heat/cooling-tax partner guard (#30/#02/#53/#43 -> 75.40 > 72 WARN, >80 ERR, #34 0.94x RoF no false positive) + no zero-effect feed label
    const furnacePartnerWarn = liveRes.warnings.find(
      (w) => w.includes('cross-card furnace overheat-cycle:') && w.includes('ashlance'),
    );
    expect(furnacePartnerWarn, '[R38-SYS-3] live #24 with heat/cooling-tax partners (#30/#02/#53/#43) must warn on ashlance (>72 DPS)').toBeDefined();
    expect(furnacePartnerWarn, '[Commit 5U R2 P1-1] live #43 pain_shackle_link (activeHeatMultiplier=1.12) must be surfaced in #24 partner warning').toContain('ballistics-pain-shackle');
    expect(furnacePartnerWarn, '[Commit 5U R2 P1-1] live #34 shoulder_autocannon_pair (0.94x RoF / 1.08x heat = 69.57 <= 72) must NOT false-positive').not.toContain('ballistics-shoulder-autocannons');
    const extreme30 = mutateExp('ballistics-vacuum-slipstream', { heatPerShotMultiplier: 1.4 });
    expect(
      extreme30.errors.some((e) => e.includes('cross-card furnace overheat-cycle:') && e.includes('ashlance')),
      '[R38-SYS-3] extreme #30 heatPerShotMultiplier=1.40 with #24 must hard-error (>80 DPS)',
    ).toBe(true);
    const extreme43 = mutateExp('ballistics-pain-shackle', { activeHeatMultiplier: 1.4 });
    expect(
      extreme43.errors.some(
        (e) => e.includes('cross-card furnace overheat-cycle:') && e.includes('ballistics-pain-shackle'),
      ),
      '[Commit 5U R2 P1-1] extreme #43 activeHeatMultiplier=1.40 with #24 must hard-error (>80 DPS)',
    ).toBe(true);
    // [5T-R2-P2] Zero-effect feed tuning (rateBonus=0.0001 -> identical 76t reheat ticks) must NOT be attributed in #24 error message
    const tinyFeedTunings = FIELD_TUNINGS.map((t) =>
      t.effect.kind === 'fire_cadence'
        ? { ...t, effect: { ...t.effect, fireRateBonusRatio: 0.0001, heatPerShotMultiplier: 1 } }
        : t,
    );
    const riflingOnly300 = mutateExp(
      'chassis-furnace-overpressure',
      { blastDamagePerStack: 60, blastDamageCap: 300 },
      [],
      undefined,
      tinyFeedTunings,
    );
    const riflingErr = riflingOnly300.errors.find(
      (e) => e.includes('furnace_overpressure_chamber') && e.includes('ashlance') && e.includes('rifling'),
    );
    expect(riflingErr, '[5T-R2-P2] blast=300 rifling must still hard-error').toBeDefined();
    expect(riflingErr, '[5T-R2-P2] zero-effect feed bundle must not be attributed to the error message').not.toContain('tuning-feed-servo');

    // 6. [R37-SYS-2 / Commit 6E / Commit 6R] live 50-card pool rescues #26 and #59 to 0 starved cards; synthetic extreme-conflict fixture still triggers peerStarvedCards & Markdown rendering
    const audit50 = runDraftAudit({
      data: cloneBundle(),
      cards: [...UPGRADE_CARDS, ...EXPANSION_UPGRADE_CARDS],
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    expect(audit50.fingerprintHash).toMatch(/^[0-9a-f]{8}$/);
    expect(audit50.deadBurnSourceOffers).toBe(0);
    expect(audit50.deadStatusSourceOffers).toBe(0);
    expect(audit50.conflictOffers).toBe(0);
    expect(
      audit50.peerStarvedCards,
      '[Commit 6R] live 50-card pool must rescue both #26 and #59 to 0 conflict-starved cards',
    ).toEqual([]);
    const syntheticExtremePool = [...UPGRADE_CARDS, ...EXPANSION_UPGRADE_CARDS].map((c) =>
      c.id === 'chassis-cryo-inversion-core' || c.id === 'survival-weld-drone-bay'
        ? {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...UPGRADE_CARDS, ...EXPANSION_UPGRADE_CARDS]
                .filter((other) => other.id !== c.id)
                .slice(0, 42)
                .map((other) => other.id),
            },
          }
        : c,
    );
    const syntheticAudit50 = runDraftAudit({
      data: cloneBundle(),
      cards: syntheticExtremePool,
      offersPerTurret: 300,
      baseSeed: 20261129,
    });
    const starvedIds = syntheticAudit50.peerStarvedCards.map((s) => s.cardId);
    expect(starvedIds, '[R37-SYS-2] eligible-slot peerStarvedCards detector must isolate extreme-conflict #26 and #59').toContain(
      'chassis-cryo-inversion-core',
    );
    expect(starvedIds).toContain('survival-weld-drone-bay');
    const md50 = formatDraftAuditMarkdown(syntheticAudit50);
    expect(md50, '[R37-SYS-2] formatDraftAuditMarkdown must surface peerStarvedCards section & IDs').toContain(
      'chassis-cryo-inversion-core',
    );
    expect(md50).toContain('survival-weld-drone-bay');

    const audit20 = runDraftAudit({
      data: cloneBundle(),
      cards: UPGRADE_CARDS,
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    expect(audit20.fingerprintHash).toMatch(/^[0-9a-f]{8}$/);
    expect(audit20.peerStarvedCards, '[R37-SYS-2] 20-card base pool must have 0 false-positive starved cards').toEqual([]);

    // 7. [R38-SYS-4] CODEX.md uses symbol-anchored engine references instead of stale line numbers 1973/1982 & 6865-6868
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    const engineSrc = readFileSync(resolve(process.cwd(), 'src/sim/engine.ts'), 'utf8');
    expect(codex).not.toContain('src/sim/engine.ts:1973, 1982');
    expect(codex).not.toContain('src/sim/engine.ts:6865-6868');
    for (const sym of [
      'isBulkheadInvulnerableExpansion',
      'tryTriggerEmergencyBulkheadExpansion',
      'hasCryoInversion',
    ] as const) {
      expect(codex, `[R38-SYS-4] CODEX.md must anchor runtime note to symbol ${sym}`).toContain(sym);
      expect(engineSrc, `[R38-SYS-4] src/sim/engine.ts must contain anchored symbol ${sym}`).toContain(sym);
    }
  });

  it('[Commit 5V / R39-SYS-1..4] shares draft burn/status source sets, warns on expansion conflict-copy omissions, fixes #22+#23 post-shot/period 60Hz loop, and prepares Batch 4 (50->60) staging helpers', async () => {
    // 1. [R39-SYS-1] Single source of truth for BURN_SOURCE_EFFECT_KINDS & STATUS_SOURCE_EFFECT_KINDS
    const draftMod = (await import('../src/data/draft.ts')) as Record<string, unknown>;
    const burnKinds = draftMod['BURN_SOURCE_EFFECT_KINDS'];
    const statusKinds = draftMod['STATUS_SOURCE_EFFECT_KINDS'];
    expect(burnKinds instanceof Set, '[R39-SYS-1] src/data/draft.ts must export BURN_SOURCE_EFFECT_KINDS Set').toBe(true);
    expect(statusKinds instanceof Set, '[R39-SYS-1] src/data/draft.ts must export STATUS_SOURCE_EFFECT_KINDS Set').toBe(true);
    expect((burnKinds as ReadonlySet<string>).has('ember_detonator_charges')).toBe(true);
    expect((burnKinds as ReadonlySet<string>).has('slag_mine_stake_deploy')).toBe(true);
    expect((statusKinds as ReadonlySet<string>).size).toBeGreaterThanOrEqual(8);
    const validateSrc = readFileSync(resolve(process.cwd(), 'tools/balance/validate.ts'), 'utf8');
    expect(validateSrc, '[R39-SYS-1] validate.ts must import BURN_SOURCE_EFFECT_KINDS from draft.ts').toContain(
      'BURN_SOURCE_EFFECT_KINDS',
    );
    expect(validateSrc, '[R39-SYS-1] validate.ts must import STATUS_SOURCE_EFFECT_KINDS from draft.ts').toContain(
      'STATUS_SOURCE_EFFECT_KINDS',
    );
    expect(
      validateSrc,
      '[R39-SYS-1] validate.ts must remove duplicated hardcoded statusSourceKinds sets',
    ).not.toContain('const statusSourceKinds = new Set([');
    expect(
      validateSrc,
      '[R39-SYS-1] validate.ts must remove hardcoded burn-source kind unions',
    ).not.toContain("oeKind === 'ember_detonator_charges' || oeKind === 'slag_mine_stake_deploy'");

    // 2. [R39-SYS-2] Expansion conflict-copy omission audit (both ruleHook summary & hover cardVisualMeta.detailSummary)
    const baseOnlyRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
    });
    expect(
      baseOnlyRes.warnings.some((w) => w.includes('expansion conflict-copy omissions:')),
      '[R39-SYS-2] 20-card base pool must emit 0 expansion conflict-copy warnings',
    ).toBe(false);

    const liveNoMeta = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
    });
    const ruleOmissionCeiling = EXPANSION_UPGRADE_CARDS.length > 30 ? 16 : 8;
    const hoverOmissionCeiling = EXPANSION_UPGRADE_CARDS.length > 30 ? 20 : 11;
    const ruleOmissionWarn = liveNoMeta.warnings.find((w) => w.includes('expansion conflict-copy omissions:'));
    if (ruleOmissionWarn !== undefined) {
      expect(ruleOmissionWarn).not.toContain('hover detailSummary omissions');
      const liveRuleCount = Number(/ruleHook summary omissions \((\d+)\)/.exec(ruleOmissionWarn)?.[1] ?? '0');
      expect(liveRuleCount, '[R39-SYS-2] live ruleHook conflict-copy omissions must stay under ceiling').toBeLessThanOrEqual(ruleOmissionCeiling);
    }

    const liveWithMeta = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
    });
    const metaOmissionWarns = liveWithMeta.warnings.filter((w) => w.includes('expansion conflict-copy omissions:'));
    expect(metaOmissionWarns.length, '[R39-SYS-2] with cardVisualMeta must emit at most 1 consolidated warning').toBeLessThanOrEqual(1);
    if (metaOmissionWarns[0] !== undefined) {
      const mRule = Number(/ruleHook summary omissions \((\d+)\)/.exec(metaOmissionWarns[0])?.[1] ?? '0');
      const mHover = Number(/hover detailSummary omissions \((\d+)\)/.exec(metaOmissionWarns[0])?.[1] ?? '0');
      expect(mRule, '[R39-SYS-2] live ruleHook omissions ceiling').toBeLessThanOrEqual(ruleOmissionCeiling);
      expect(mHover, '[R39-SYS-2] live hover detailSummary omissions ceiling').toBeLessThanOrEqual(hoverOmissionCeiling);
    }

    // [Commit 5V R2 P1-2] Malformed non-array conflictsWithCardIds, empty exclusiveGroup, and null cardVisualMeta entry must NOT crash validateGameData
    const malformedRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [
        {
          ...EXPANSION_UPGRADE_CARDS[0]!,
          draftPolicy: {
            ...EXPANSION_UPGRADE_CARDS[0]!.draftPolicy,
            exclusiveGroup: '',
            conflictsWithCardIds: 123 as unknown as readonly string[],
          },
        },
        {
          ...EXPANSION_UPGRADE_CARDS[1]!,
          draftPolicy: {
            ...EXPANSION_UPGRADE_CARDS[1]!.draftPolicy,
            exclusiveGroup: '',
            conflictsWithCardIds: undefined,
          },
        },
      ],
      cardVisualMeta: {
        ...CARD_VISUAL_META_BY_ID,
        [EXPANSION_UPGRADE_CARDS[0]!.id]: null as unknown as (typeof CARD_VISUAL_META_BY_ID)[string],
      },
    });
    expect(malformedRes.ok, '[Commit 5V R2 P1-2] malformed non-array conflictsWithCardIds must return structured errors instead of throwing').toBe(false);
    expect(
      malformedRes.warnings.some((w) => w.includes('expansion conflict-copy omissions:')),
      '[Commit 5V R2 P1-2] empty exclusiveGroup="" must NOT false-match as active conflict partner',
    ).toBe(false);

    // Synthetic clean expansion card naming all explicit conflicts + exclusiveGroup partners in BOTH ruleHook and detailSummary -> 0 omissions
    const cleanPairCard = EXPANSION_UPGRADE_CARDS.find((c) => c.id === 'ballistics-casing-bypass')!;
    const cleanMetaMap = { ...CARD_VISUAL_META_BY_ID };
    const cleanRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [cleanPairCard],
      cardVisualMeta: Object.fromEntries(
        Object.entries(cleanMetaMap).filter(([id]) => id === cleanPairCard.id || UPGRADE_CARDS.some((u) => u.id === id)),
      ),
    });
    expect(
      cleanRes.warnings.some((w) => w.includes('expansion conflict-copy omissions:')),
      '[R39-SYS-2] expansion card documenting all active conflict partners in ruleHook + detailSummary must emit 0 omissions',
    ).toBe(false);

    // Stripping partner name ONLY from ruleHook summary OR ONLY from hover detailSummary must each be caught deterministically
    const strippedRuleCard: ExpansionUpgradeCardDef = {
      ...cleanPairCard,
      ruleHook: {
        ...cleanPairCard.ruleHook,
        ruleChangeSummary: '高档或贯穿切穿芯透盾破甲，低档首击满伤。',
        tradeoffSummary: '依赖高档控热节奏。',
      },
    };
    const ruleMissingRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [strippedRuleCard],
    });
    expect(
      ruleMissingRes.warnings.some(
        (w) =>
          w.includes('expansion conflict-copy omissions:') &&
          w.includes('ruleHook summary omissions (1)') &&
          w.includes(cleanPairCard.id) &&
          !w.includes('hover detailSummary omissions'),
      ),
      '[R39-SYS-2] omitting an active conflict partner from expansion ruleHook summary must be flagged',
    ).toBe(true);

    const strippedHoverMeta = {
      ...Object.fromEntries(
        Object.entries(cleanMetaMap).filter(([id]) => id === cleanPairCard.id || UPGRADE_CARDS.some((u) => u.id === id)),
      ),
      [cleanPairCard.id]: {
        ...CARD_VISUAL_META_BY_ID[cleanPairCard.id]!,
        detailSummary: '高档或贯穿切穿芯透盾破甲，低档首击满伤。',
      },
    };
    const hoverMissingRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [cleanPairCard],
      cardVisualMeta: strippedHoverMeta,
    });
    expect(
      hoverMissingRes.warnings.some(
        (w) =>
          w.includes('expansion conflict-copy omissions:') &&
          w.includes('hover detailSummary omissions') &&
          w.includes(cleanPairCard.id),
      ),
      '[R39-SYS-2] omitting an active conflict partner from hover cardVisualMeta.detailSummary must be flagged',
    ).toBe(true);

    // 3. [R39-SYS-3 / Commit 5U R2 P2] #22+#23 60Hz loop evaluates post-shot peak heat & refreshes period on vent tick
    const ratio085Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-quench-discharge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'quench_discharge_cone' ? { ...e, minHeatRatio: 0.85 } : e,
                ),
              },
            }
          : c,
      ),
    });
    const ratio085Warn = ratio085Res.warnings.find(
      (w) =>
        w.includes('cross-card redline hover:') &&
        w.includes('chassis-redline-governor') &&
        w.includes('chassis-quench-discharge'),
    );
    expect(ratio085Warn, '[R39-SYS-3] #22+#23 with minHeatRatio=0.85 must catch post-shot peak hover on all 3 #22-eligible turrets (ashrain/ashlance/tidereel)').toBeDefined();
    expect(ratio085Warn).toContain('ashrain(Inf)');
    expect(ratio085Warn).toContain('ashlance(Inf)');
    expect(ratio085Warn).toContain('tidereel(Inf)');

    const ratio090Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-quench-discharge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'quench_discharge_cone' ? { ...e, minHeatRatio: 0.9 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      ratio090Res.warnings.some(
        (w) =>
          w.includes('cross-card redline hover:') &&
          w.includes('chassis-redline-governor') &&
          w.includes('chassis-quench-discharge'),
      ),
      '[R39-SYS-3] #22+#23 with minHeatRatio=0.90 (=== forcedOverheatRatio) must NOT false-positive',
    ).toBe(false);

    // 4. [R39-SYS-4] Batch 4 (50->60) staging helpers in validate.ts & draft-audit.ts
    const validateMod = (await import('../tools/balance/validate.ts')) as Record<string, unknown>;
    const collectFn = validateMod['collectStagedExpansionBundle'] as
      | ((m: Record<string, unknown>) => {
          expansionCards: readonly ExpansionUpgradeCardDef[];
          cardVisualMeta: Readonly<Record<string, unknown>>;
        })
      | undefined;
    expect(typeof collectFn, '[R39-SYS-4] validate.ts must export collectStagedExpansionBundle').toBe('function');
    const fakeB4Card: ExpansionUpgradeCardDef = {
      ...cleanPairCard,
      id: 'ballistics-batch4-preview-probe',
      name: '四批预演探针',
    };
    const staleOverrideClone: ExpansionUpgradeCardDef = {
      ...cleanPairCard,
      name: 'STALE_BATCH4_SHOULD_NOT_OVERRIDE_LIVE',
      oneLiner: 'STALE_BATCH4_SHOULD_NOT_OVERRIDE_LIVE',
    };
    const fakeB4Meta = { ...CARD_VISUAL_META_BY_ID[cleanPairCard.id]! };
    const collected = collectFn!({
      EXPANSION_UPGRADE_CARDS,
      BATCH3A_EXPANSION_CARDS,
      BATCH3B_EXPANSION_CARDS,
      BATCH4A_EXPANSION_CARDS: [fakeB4Card, staleOverrideClone],
      BATCH4B_EXPANSION_CARDS: [fakeB4Card],
      CARD_VISUAL_META_BY_ID,
      BATCH3A_VISUAL_META_BY_ID,
      BATCH3B_VISUAL_META_BY_ID,
      BATCH4A_VISUAL_META_BY_ID: {
        'ballistics-batch4-preview-probe': fakeB4Meta,
        [cleanPairCard.id]: { ...fakeB4Meta, oneLiner: 'SHOULD_NOT_OVERRIDE_LIVE' },
      },
    });
    expect(collected.expansionCards.length).toBe(EXPANSION_UPGRADE_CARDS.length + 1);
    expect(collected.expansionCards.some((c) => c.id === 'ballistics-batch4-preview-probe')).toBe(true);
    expect(collected.expansionCards.find((c) => c.id === cleanPairCard.id)?.oneLiner).toBe(cleanPairCard.oneLiner);
    expect((collected.cardVisualMeta[cleanPairCard.id] as { oneLiner: string }).oneLiner).toBe(
      CARD_VISUAL_META_BY_ID[cleanPairCard.id]!.oneLiner,
    );
    expect(collected.cardVisualMeta['ballistics-batch4-preview-probe']).toBeDefined();

    // Omitting optional BATCH4A/4B completely must return exact live 30-card bundle
    const collectedNoB4 = collectFn!({
      EXPANSION_UPGRADE_CARDS,
      CARD_VISUAL_META_BY_ID,
    });
    expect(collectedNoB4.expansionCards.length).toBe(EXPANSION_UPGRADE_CARDS.length);

    const auditMod = (await import('../tools/balance/draft-audit.ts')) as Record<string, unknown>;
    const resolvePoolFn = auditMod['resolveAuditCliPoolCards'] as
      | ((pool: string, m: Record<string, unknown> | undefined) => readonly DraftableCardDef[] | undefined)
      | undefined;
    expect(typeof resolvePoolFn, '[R39-SYS-4] draft-audit.ts must export resolveAuditCliPoolCards').toBe('function');
    const fakeAuditMod = {
      ALL_UPGRADE_CARDS,
      BATCH3A_EXPANSION_CARDS,
      BATCH3B_EXPANSION_CARDS,
      BATCH4A_EXPANSION_CARDS: [fakeB4Card, staleOverrideClone],
      BATCH4B_EXPANSION_CARDS: [fakeB4Card],
    };
    expect(resolvePoolFn!('base', fakeAuditMod)).toBeUndefined();
    expect(resolvePoolFn!('all', fakeAuditMod)?.length).toBe(ALL_UPGRADE_CARDS.length);
    expect(resolvePoolFn!('staged50', fakeAuditMod)?.length).toBe(ALL_UPGRADE_CARDS.length);
    const staged60 = resolvePoolFn!('staged60', fakeAuditMod);
    expect(staged60?.length).toBe(ALL_UPGRADE_CARDS.length + 1);
    expect(staged60?.some((c) => c.id === 'ballistics-batch4-preview-probe')).toBe(true);
    expect(staged60?.find((c) => c.id === cleanPairCard.id)?.name).toBe(cleanPairCard.name);
    expect(resolvePoolFn!('staged60', { ALL_UPGRADE_CARDS })?.length).toBe(ALL_UPGRADE_CARDS.length);
    const auditSrc = readFileSync(resolve(process.cwd(), 'tools/balance/draft-audit.ts'), 'utf8');
    expect(auditSrc, '[R39-SYS-4] draft-audit.ts CLI must support --pool=staged60').toContain("'staged60'");
    expect(auditSrc, '[R39-SYS-4] draft-audit.ts JSDoc must not claim stale 40-card ALL_UPGRADE_CARDS').not.toContain(
      'full 40-card ALL_UPGRADE_CARDS',
    );
  });

  it('[Commit 5W / R40-SYS-1..4] guards #24/#04 conditional & feed overheat-cycle, #22+#02 Redline hover, #22+#04 conflictsWithCardIds, #46 live T2 1.28x SSOT, and CODEX header parity', () => {
    const full50 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(full50.errors).toEqual([]);

    // 1. [R40-SYS-3] #46 shred_resonance_arc uses live THROTTLE_TIERS[2].fireRateMult (1.28, not stale 1.2 heatPerShotMult) -> ashrain T2 is 42.9% (not 42.6%)
    // Evaluated on synthetic unexcluded #46 fixture so @tide-cards can freely exclude ashrain/mawbore on live #46 without breaking SSOT regression coverage.
    const synthShred46Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-shred-resonance'
          ? { ...c, draftPolicy: { ...c.draftPolicy, excludedTurrets: [] } }
          : c,
      ),
    });
    const shredSynthWarn = synthShred46Res.warnings.find(
      (w) => w.includes('shred_resonance_arc') && w.includes('break-even'),
    );
    expect(shredSynthWarn, '[R40-SYS-3] unexcluded #46 fixture must emit 60Hz break-even warning').toBeDefined();
    expect(
      shredSynthWarn,
      '[R40-SYS-3 / R44-2] #46 T2/T3 ashrain must reflect live THROTTLE_TIERS[2].fireRateMult=1.28 + 0.62 shieldDR pass-through (54.9%/63.2%)',
    ).toContain('ashrain(54.9%/63.2%)');
    const liveShredWarn = full50.warnings.find((w) => w.includes('shred_resonance_arc') && w.includes('break-even'));
    if (liveShredWarn !== undefined && liveShredWarn.includes('ashrain(')) {
      expect(liveShredWarn).toContain('ashrain(54.9%/63.2%)');
    }
    const validateSrc = readFileSync(resolve(process.cwd(), 'tools/balance/validate.ts'), 'utf8');
    expect(validateSrc, '[R40-SYS-3] validate.ts must import THROTTLE_TIERS from src/sim/constants.ts').toContain(
      'THROTTLE_TIERS',
    );

    // 2. [R40-SYS-2 -> Retired in Commit 7M / R93-3 after #819 Core Slice BH R2] #22+#02 kill-vent is now 100% blocked inside Redline (engine.ts:2749), so stale over-sustain warning is retired!
    const govKvWarn = full50.warnings.find(
      (w) =>
        w.includes('cross-card redline hover:') &&
        w.includes('chassis-redline-governor') &&
        w.includes('chassis-kill-vent'),
    );
    expect(govKvWarn, '[R40-SYS-2 -> R93-3 / #819 BH R2] stale #22+#02 over-sustain warning must stay retired').toBeUndefined();

    // 3. [R40-SYS-1A] #24 furnace_overpressure_chamber conditional overdrive (#03 @ 50% HP) & lock-cut (#02 @ maxLockCutRatio) monitor + >135 hard ERR
    const furnaceCondWarn = full50.warnings.find((w) =>
      w.includes('cross-card furnace overheat-cycle (conditional overdrive/lock-cut):'),
    );
    expect(furnaceCondWarn, '[R40-SYS-1A] live #24 must warn on #03@50%HP and #02@lockCut conditional cycles').toBeDefined();
    expect(furnaceCondWarn).toContain('survival-redline-adrenaline@50%HP');
    expect(furnaceCondWarn).toContain('chassis-kill-vent@lockCut');
    expect(furnaceCondWarn).toContain('ashlance');
    expect(furnaceCondWarn).toContain('ridgebreaker');

    const extremeLockCut24 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-kill-vent'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'kill_heat_vent' ? { ...e, maxLockCutRatio: 0.65, passiveCoolMultiplier: 0.66 } : e,
                ),
              },
            }
          : c,
      ),
      expansionCards: EXPANSION_UPGRADE_CARDS,
    });
    expect(
      extremeLockCut24.errors.some(
        (e) =>
          e.includes('cross-card furnace overheat-cycle (conditional overdrive/lock-cut):') &&
          e.includes('chassis-kill-vent@lockCut'),
      ),
      '[R40-SYS-1A] extreme #24+#02 lock-cut (> 135 AoE DPS) must hard-error',
    ).toBe(true);

    // 4. [R40-SYS-1B -> Commit 6U R69-2] #04 overheat_blast cross-card & feed-tuning 60Hz overheat-cycle guard (post-6U 220/0.90 brings tidereel 5xFeed cleanly <= 72 while heat-tax/conditional partners still warn) + extreme hard ERR
    const obCrossWarn = full50.warnings.find(
      (w) => w.includes('cross-card overheat-cycle:') && w.includes('chassis-overheat-blast'),
    );
    expect(obCrossWarn, '[R40-SYS-1B / 6U] live #04 must warn on tidereel heat-tax / conditional partners > 72 AoE DPS').toBeDefined();
    expect(obCrossWarn).toContain('tidereel');
    expect(obCrossWarn).not.toContain('[5xtuning-feed-servo(');
    expect(obCrossWarn).toContain('survival-redline-adrenaline@50%HP');
    expect(obCrossWarn).toContain('chassis-kill-vent@lockCut');
    // Must not trip legacy [R23-5] #22+#04 assertion (which checks w.includes('overheat_blast') && w.includes('80.93'))
    expect(obCrossWarn).not.toContain('overheat_blast');

    const extremeFeedOb = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-overheat-blast'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'overheat_blast' ? { ...e, damage: 232, extraLockSec: 0.55 } : e,
                ),
              },
            }
          : c,
      ),
      tunings: FIELD_TUNINGS.map((t) =>
        t.id === 'tuning-feed-servo'
          ? { ...t, maxStacks: 5, effect: { kind: 'fire_cadence' as const, fireRateBonusRatio: 0.08, heatPerShotMultiplier: 1.05 } }
          : t,
      ),
      expansionCards: EXPANSION_UPGRADE_CARDS,
    });
    expect(
      extremeFeedOb.errors.some(
        (e) => e.includes('cross-card overheat-cycle:') && e.includes('chassis-overheat-blast') && e.includes('tidereel'),
      ),
      '[R40-SYS-1B] extreme #04 + fire_cadence (> 85 AoE DPS) must hard-error',
    ).toBe(true);

    // 5. [R40-SYS-1C] #22 + #04 warning must respect explicit conflictsWithCardIds even when exclusiveGroup is cleared
    const conflictOnly2204 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-overheat-blast'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                exclusiveGroup: undefined,
                conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-redline-governor'],
              },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) => (e.kind === 'overheat_blast' ? { ...e, damage: 450 } : e)),
              },
            }
          : c,
      ),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-redline-governor'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                exclusiveGroup: undefined,
                conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-overheat-blast'],
              },
            }
          : c,
      ),
    });
    expect(
      conflictOnly2204.warnings.some(
        (w) => w.includes('redline_governor_valve') && w.includes('chassis-overheat-blast'),
      ),
      '[R40-SYS-1C] #22+#04 guard must skip pairs blocked by explicit conflictsWithCardIds',
    ).toBe(false);

    // 6. [R40-SYS-4] docs/CODEX.md header synced with Commit 5W+ & footer
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    const codexHeader = codex.split(/\r?\n/).slice(0, 6).join('\n');
    expect(codexHeader, '[R40-SYS-4] CODEX.md header must stay synced through Commit 5W+').toMatch(/Commit 5A–(5[W-Z]|6[A-Z])/);
  });

  it('[Commit 5X / R41-SYS-1,3,4 + 5W-R1-P2] guards #04+#06 wager DPS, #21+#02 & #32+#02 Tier-1 sustain, #22+#02/#23 pooled heat-cap + constants SSOT, and 5W P2 polish', () => {
    const full50 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(full50.errors).toEqual([]);

    // 1. [R41-T1 -> Commit 6U R69-2] #04 overheat_blast cross-card guard must include #06 tide-blood-surge (+22% clean-clear -> tidereel 74.56, +5x feed -> 76.32 post-6U 220/0.90) & hard-error > 95
    const obCrossWarn = full50.warnings.find(
      (w) => w.includes('cross-card overheat-cycle:') && w.includes('chassis-overheat-blast'),
    );
    expect(obCrossWarn, '[R41-T1] #04 cross-card warning must exist').toBeDefined();
    expect(obCrossWarn, '[R41-T1 / 6U] #04 must monitor #06 tide-blood-surge (tidereel 74.56)').toContain('tide-blood-surge(74.56)');
    expect(obCrossWarn, '[R41-T1 / 6U] #04 must monitor #06 + 5x feed-servo (tidereel 76.32)').toContain(
      'tide-blood-surge+5xtuning-feed-servo(76.32)',
    );
    const extremeWager06 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'tide-blood-surge'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'tide_rush_wager' ? { ...e, cleanClearNextTideDamageBonus: 0.6 } : e,
                ),
              },
            }
          : c,
      ),
      expansionCards: EXPANSION_UPGRADE_CARDS,
    });
    expect(
      extremeWager06.errors.some(
        (e) =>
          e.includes('cross-card overheat-cycle:') &&
          e.includes('chassis-overheat-blast') &&
          e.includes('tide-blood-surge'),
      ),
      '[R41-T1 / 6U] extreme #04 + #06 clean-clear bonus (+60% -> 97.78 > 95) must hard-error',
    ).toBe(true);

    // 2. [R41-T3] Cross-card #21+#02 (INF on cinderlob/mawbore/tidereel) & #32+#02 (mawbore 56.9s/86.7s, INF on 0.14 refund hard ERR) Tier-1 sustain guards
    const gearKvWarn = full50.warnings.find(
      (w) =>
        w.includes('cross-card gearshift+kill-vent:') &&
        w.includes('chassis-gearshift-surge') &&
        w.includes('chassis-kill-vent'),
    );
    expect(gearKvWarn, '[R41-T3] live #21+#02 must warn on >38s/Inf Tier-1 sustain').toBeDefined();
    expect(gearKvWarn).toContain('cinderlob(0-tun=422.4s,pooled=Inf)');
    expect(gearKvWarn).toContain('mawbore(0-tun=Inf');
    expect(gearKvWarn).toContain('tidereel(0-tun=Inf');

    const extremeGearKv = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-kill-vent'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'kill_heat_vent' ? { ...e, maxHeatRefundPerSec: 16 } : e,
                ),
              },
            }
          : c,
      ),
      expansionCards: EXPANSION_UPGRADE_CARDS,
    });
    expect(
      extremeGearKv.errors.some(
        (e) => e.includes('cross-card gearshift+kill-vent:') && e.includes('tidereel'),
      ),
      '[R41-T3] extreme #21+#02 cooling surplus (> 6/s) must hard-error',
    ).toBe(true);

    const chokeKvWarn = full50.warnings.find(
      (w) =>
        w.includes('cross-card choke+kill-vent:') &&
        w.includes('chassis-choke-bore-sabot') &&
        w.includes('chassis-kill-vent'),
    );
    expect(chokeKvWarn, '[R41-T3] live #32+#02 must warn on mawbore Tier-1 sustain > 38s').toBeDefined();
    expect(chokeKvWarn).toContain('mawbore(');

    const preQ10fChokeKv = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-choke-bore-sabot'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'choke_bore_sabot' ? { ...e, firstPierceHeatRefundRatio: 0.14 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      preQ10fChokeKv.errors.some(
        (e) => e.includes('cross-card choke+kill-vent:') && e.includes('mawbore'),
      ),
      '[R41-T3] #32+#02 with 0.14 first-pierce refund (mawbore Inf) must hard-error',
    ).toBe(true);

    // 3. [R41-T4 / Commit 7M #819 BH R2] Post-BH retires stale #22+#02 over-sustain (engine.ts:2749 blocks #02 inside #22 Redline) while #21+#22 & #22+#23 enforce pooled HEAT_MAX + maxCoolHeatCapBonus (+10 from 5x cooling-fins)
    const capBoundary2122 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-redline-governor'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'redline_governor_valve' ? { ...e, redlineHeatMultiplier: 0.75 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      capBoundary2122.warnings.some(
        (w) =>
          w.includes('cross-card redline hover:') &&
          w.includes('chassis-redline-governor') &&
          w.includes('chassis-kill-vent'),
      ),
      '[R41-T4 / Commit 7M #819 BH R2] stale pre-BH #22+#02 over-sustain hover warning must stay retired',
    ).toBe(false);
    const capBoundaryWarn = capBoundary2122.warnings.find(
      (w) =>
        w.includes('cross-card redline hover:') &&
        w.includes('chassis-gearshift-surge') &&
        w.includes('chassis-redline-governor'),
    );
    expect(
      capBoundaryWarn,
      '[R41-T4] #21+#22 with redlineHeatMultiplier=0.75 must catch ashrain (40.3s > 38s under pooled +10 heat cap, vs missed 36.6s at cap=100)',
    ).toBeDefined();
    expect(capBoundaryWarn).toContain('ashrain(');

    // [5W-R1-P2] #22 redlineHeatMultiplier=0.65 hard-errors on infinite standalone Tier-1 Redline sustain (and 0.45 on schema bound), while kill_heat_vent with overheatLockCutSec=0 does not emit false @lockCut
    const lowMult2202 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-redline-governor'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'redline_governor_valve' ? { ...e, redlineHeatMultiplier: 0.65 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      lowMult2202.errors.some(
        (e) => e.includes('chassis-redline-governor') && e.includes('infinite Tier-1 Redline sustain'),
      ),
      '[5W-R1-P2] #22 redlineHeatMultiplier=0.65 must hard-error on infinite standalone Tier-1 Redline sustain',
    ).toBe(true);

    const zeroLockCutKv = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-kill-vent'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'kill_heat_vent' ? { ...e, overheatLockCutSec: 0 } : e,
                ),
              },
            }
          : c,
      ),
      expansionCards: EXPANSION_UPGRADE_CARDS,
    });
    expect(
      zeroLockCutKv.warnings.some((w) => w.includes('chassis-kill-vent@lockCut')),
      '[5W-R1-P2] kill_heat_vent with overheatLockCutSec=0 cannot cut lock and must not emit @lockCut warnings',
    ).toBe(false);

    const validateSrc = readFileSync(resolve(process.cwd(), 'tools/balance/validate.ts'), 'utf8');
    expect(validateSrc, '[R41-T4] validate.ts must import REDLINE_MIN_RATIO & DEFAULT_TURRET_SPEC from constants.ts').toContain(
      'REDLINE_MIN_RATIO',
    );
    expect(validateSrc).toContain('DEFAULT_TURRET_SPEC');
    expect(validateSrc, '[Commit 5X R2 P1-1] validate.ts must not misuse REDLINE_DAMAGE_BONUS for quench 0.45 anchor').not.toContain(
      'REDLINE_DAMAGE_BONUS',
    );

    // [5W-R1-P2 / 5X R2] Combined synthetic partner carrying both missing_hp_overdrive and kill_heat_vent joins @50%HP+lockCut without duplicate tags
    const hybridCondCard = {
      ...UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!,
      ruleHook: {
        ...UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!.ruleHook,
        effects: [
          ...UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!.ruleHook.effects,
          ...UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!.ruleHook.effects,
        ],
      },
    };
    const hybridRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) => (c.id === 'survival-redline-adrenaline' ? hybridCondCard : c)),
      expansionCards: EXPANSION_UPGRADE_CARDS,
    });
    expect(
      hybridRes.warnings.some((w) => w.includes('survival-redline-adrenaline@50%HP+lockCut')),
      '[5W-R1-P2] multi-effect conditional partner must join @50%HP+lockCut tag',
    ).toBe(true);

    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex.split(/\r?\n/).slice(0, 6).join('\n')).toMatch(/Commit 5A–(5[X-Z]|6[A-Z])/);
  });

  it('[Commit 5Y / R42-BAL-1, R42-COPY-1, R42-SIM-2] guards #17 uncapped shield-break heal across 12-species+E1-E12+Boss, audits core conflict-copy omissions, and syncs CODEX with Boss #89D/#89F & Core-vs-Expansion exclusions', () => {
    const full50 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(full50.errors).toEqual([]);

    // 1. [R42-BAL-1 / Commit 6B] Live #17 now enforces maxHealPerTide=12 (<= 24 cap, zero uncapped heal warning),
    //    while a synthetic uncapped #17 clone still warns on 12-species+E1-E12+Boss peak per-tide heal (+63 HP on Tide 20 > 24).
    const liveSalvage17 = UPGRADE_CARDS.find((c) => c.id === 'tide-armor-salvage-bounty')!;
    const liveSalvageEff = liveSalvage17.ruleHook.effects.find((e) => e.kind === 'armor_break_salvage_surge');
    expect(liveSalvageEff?.kind === 'armor_break_salvage_surge' ? liveSalvageEff.maxHealPerTide : undefined).toBe(12);
    expect(
      full50.warnings.some(
        (w) => w.includes('tide-armor-salvage-bounty') && w.includes('armor_break_salvage_surge') && w.includes('maxHealPerTide'),
      ),
      '[Commit 6B / R42-BAL-1] live #17 with maxHealPerTide=12 must clear the uncapped per-tide heal warning',
    ).toBe(false);

    const uncapped17Cards = UPGRADE_CARDS.map((c) =>
      c.id === 'tide-armor-salvage-bounty'
        ? {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => {
                if (e.kind !== 'armor_break_salvage_surge') return e;
                const { maxHealPerTide: _omit, ...rest } = e;
                return rest;
              }),
            },
          }
        : c,
    );
    const uncapped17Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: uncapped17Cards,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    // [Commit 6C / R44-1] Stripping maxHealPerTide on #17 pushes #14+#17 (+81) and #14+#17+#59 (+87) past hard hull-heal ceilings;
    // verify zero unrelated schema errors while R42-BAL-1 still emits the +63 HP Tide 20 monitor warning.
    expect(
      uncapped17Res.errors.filter(
        (e) => !e.includes('cross-card combat hull-heal') && !e.includes('cross-card combat EHP'),
      ),
    ).toEqual([]);
    const salvage17Warn = uncapped17Res.warnings.find(
      (w) => w.includes('tide-armor-salvage-bounty') && w.includes('armor_break_salvage_surge') && w.includes('maxHealPerTide'),
    );
    expect(
      salvage17Warn,
      '[R42-BAL-1] synthetic uncapped #17 must warn on 12-species+E1-E12+Boss peak per-tide heal (+63 HP on Tide 20 > 24)',
    ).toBeDefined();
    expect(salvage17Warn).toContain('+63 HP');
    expect(salvage17Warn).toContain('Tide 20');

    // Invalid maxHealPerTide (0, < hullHealOnBreak, or > 36) must hard-error
    for (const badCap of [0, 2, 40, 24.5] as const) {
      const badCapRes = validateGameData({
        ...cloneBundle(),
        cards: UPGRADE_CARDS.map((c) =>
          c.id === 'tide-armor-salvage-bounty'
            ? {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'armor_break_salvage_surge' ? { ...e, maxHealPerTide: badCap } : e,
                  ),
                },
              }
            : c,
        ),
      });
      expect(
        badCapRes.errors.some((e) => e.includes('armor_break_salvage_surge') && e.includes('maxHealPerTide')),
        `[R42-BAL-1] invalid maxHealPerTide=${badCap} must hard-error`,
      ).toBe(true);
      expect(
        badCapRes.warnings.some((w) => w.includes('armor_break_salvage_surge') && w.includes('capped (')),
        `[Commit 5Y R2 P2] invalid maxHealPerTide=${badCap} must not emit contradictory capped(...) warning`,
      ).toBe(false);
    }

    // [Commit 5Y R2 P1-1] Unshielded 'surge' elites (shieldMultiplier=1.2, no grantShieldHpRatio) must NOT inflate #17 shield-break heal count,
    // while 'fission' (grantShieldHpRatio > 0) MUST count even when eliteAffixes is omitted.
    const synthTidesOnlyT11 = TIDES.map((t) =>
      t.tideNumber === 11
        ? { ...t, groups: [{ ashlingId: 'slag-carapace', count: 5, startDelaySec: 0, intervalSec: 1 }] }
        : { ...t, groups: [{ ashlingId: 'ash-dragger', count: 5, startDelaySec: 0, intervalSec: 1 }] },
    );
    const surgeNoPhantomRes = validateGameData({
      ...cloneBundle(),
      cards: uncapped17Cards,
      tides: synthTidesOnlyT11,
      tidebringers: [],
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteSchedule: {
        11: [{ ashlingId: 'fissure-husk', affixId: 'surge', count: 5, startDelaySec: 1, intervalSec: 1 }],
      },
    });
    expect(
      surgeNoPhantomRes.warnings.some((w) => w.includes('tide-armor-salvage-bounty') && w.includes('maxHealPerTide')),
      '[Commit 5Y R2 P1-1] unshielded surge elites (5+2 extra = 7*3 = 21 HP <= 24) must NOT trigger phantom #17 warning',
    ).toBe(false);

    const fissionFallbackRes = validateGameData({
      ...cloneBundle(),
      cards: uncapped17Cards,
      tides: synthTidesOnlyT11,
      tidebringers: [],
      eliteSchedule: {
        11: [{ ashlingId: 'fissure-husk', affixId: 'fission', count: 3, startDelaySec: 1, intervalSec: 1 }],
      },
    });
    expect(
      fissionFallbackRes.warnings.some((w) => w.includes('tide-armor-salvage-bounty') && w.includes('+30 HP')),
      '[Commit 5Y R2 P1-1] fission elite (grantShieldHpRatio) must count as shielded even when eliteAffixes omitted (5+2+3=10*3=+30 HP)',
    ).toBe(true);

    // [Commit 5Y R2 P1-2] Non-array malformed eliteSchedule[tideNum] must return structured error without throwing TypeError
    const malformedScheduleRes = validateGameData({
      ...cloneBundle(),
      eliteSchedule: {
        11: 123 as unknown as readonly never[],
      },
    });
    expect(malformedScheduleRes.ok, '[Commit 5Y R2 P1-2] non-array eliteSchedule[11] must fail gracefully with structured errors').toBe(false);
    expect(malformedScheduleRes.errors.some((e) => e.includes('eliteSchedule[11]') && e.includes('array'))).toBe(true);

    // [Commit 5Y R2 P2] Expansion card carrying uncapped armor_break_salvage_surge is also monitored
    const expSalvageRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [
        {
          ...EXPANSION_UPGRADE_CARDS[0]!,
          id: 'tide-exp-salvage-probe',
          name: '扩编破甲回收探针',
          ruleHook: {
            ...EXPANSION_UPGRADE_CARDS[0]!.ruleHook,
            effects: [
              {
                kind: 'armor_break_salvage_surge',
                extraArmoredPerTide: 2,
                minExtraTide: 5,
                pulseRadius: 185,
                nearbyShieldStripRatio: 0.54,
                hullHealOnBreak: 3,
              },
            ] as unknown as typeof EXPANSION_UPGRADE_CARDS[number]['ruleHook']['effects'],
          },
        },
      ],
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(
      expSalvageRes.warnings.some((w) => w.includes('tide-exp-salvage-probe') && w.includes('+63 HP')),
      '[Commit 5Y R2 P2] expansion card carrying uncapped armor_break_salvage_surge must be caught by [R42-BAL-1]',
    ).toBe(true);

    // 2. [R42-COPY-1] Core conflict-copy omissions audit: never regresses on live 50-card pool, and deterministically catches synthetic hover detailSummary + Core-vs-Core ruleHook omissions
    const coreCopyWarn = full50.warnings.find((w) => w.includes('core conflict-copy omissions:'));
    if (coreCopyWarn !== undefined) {
      expect(coreCopyWarn).not.toContain('core ruleHook summary omissions');
      const liveCoreHoverCount = Number(/hover detailSummary omissions \((\d+)\)/.exec(coreCopyWarn)?.[1] ?? '0');
      expect(
        liveCoreHoverCount,
        '[R42-COPY-1] live core hover detailSummary omissions must never regress above 9 (allows @tide-cards to clean to 0)',
      ).toBeLessThanOrEqual(9);
    }

    // Synthetic hover omission on #01 ballistics-trifurcate-prism must always be flagged even after @tide-cards fixes live detailSummary
    const strippedCoreHoverRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: {
        ...CARD_VISUAL_META_BY_ID,
        'ballistics-trifurcate-prism': {
          ...CARD_VISUAL_META_BY_ID['ballistics-trifurcate-prism']!,
          detailSummary: '主炮改射三束扇面弹道，单束伤害与击退降至 0.42×。',
        },
      },
    });
    expect(
      strippedCoreHoverRes.warnings.some(
        (w) =>
          w.includes('core conflict-copy omissions:') &&
          w.includes('hover detailSummary omissions') &&
          w.includes('ballistics-trifurcate-prism'),
      ),
      '[R42-COPY-1] omitting an active conflict partner from Core card hover detailSummary must be flagged',
    ).toBe(true);

    // Stripping Core-vs-Core partner name ("断桥窄道") from #01 ruleChangeSummary must be caught even without cardVisualMeta
    const brokenCoreCopyRes = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-trifurcate-prism'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: '主炮改射三束扇面弹道，单束伤害与击退降至 0.42×。',
                tradeoffSummary: '单点直击衰减，更依赖横向铺怪窗口。',
              },
            }
          : c,
      ),
    });
    expect(
      brokenCoreCopyRes.warnings.some(
        (w) =>
          w.includes('core conflict-copy omissions:') &&
          w.includes('core ruleHook summary omissions') &&
          w.includes('ballistics-trifurcate-prism'),
      ),
      '[R42-COPY-1] omitting a Core-vs-Core conflict partner from Core ruleHook copy must warn even on 20-card base pool',
    ).toBe(true);

    // 3. [R42-SIM-2 & R42-COPY-1] docs/CODEX.md syncs Boss #89D/#89F rules & full Core-vs-Expansion exclusions
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex.split(/\r?\n/).slice(0, 6).join('\n')).toMatch(/Commit 5A–(5[Y-Z]|6[A-Z])/);
    expect(codex, '[R42-SIM-2] CODEX.md must document #89F standoff escort-exhaustion advance').toContain('#89F');
    expect(codex, '[R42-SIM-2] CODEX.md must document #89D wall-pinned ranged_barrage').toContain('#89D');
    expect(codex, '[R42-COPY-1] CODEX.md:147 must list #08 <-> #32 and #12/#16/#19 <-> #59 exclusions').toContain('#32 缩膛收束套');
    expect(codex).toContain('#59 焊修机蜂坞');
    expect(codex, '[Commit 5Y R2 P1-3] CODEX.md:147 must use canonical exclusiveGroup symbol barrier_engine').toContain('barrier_engine');
    expect(codex).not.toContain('barrier_bay');
  });

  it('[Commit 6A / R43-BAL-1, R43-BAL-2, R43-COPY-1] guards #26+#02 Cryo Redline DPS bypass, #14+#59 cross-card combat hull-heal stacking, and CODEX Q10L/#89H sync', () => {
    const full50 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS,
      cardVisualMeta: CARD_VISUAL_META_BY_ID,
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(full50.errors).toEqual([]);

    // 1. [R43-BAL-1 -> Retired in Commit 7M / R93-3 after #819 Core Slice BH R2] #26+#02 kill-vent is now 100% blocked inside Cryo Redline (engine.ts:2749), so stale over-sustain warning is retired!
    expect(
      full50.warnings.some((w) => w.includes('cross-card cryo+kill-vent:')),
      '[R43-BAL-1 -> R93-3 / #819 BH R2] stale #26+#02 over-sustain warning must stay retired',
    ).toBe(false);

    // 2. [R43-BAL-2] Synthetic co-draftable #14 + #59 (pinned probe stats so @tide-cards can freely tune #59 maxHullRepairPerTide down to 6 OR add conflict)
    const synthHealPairRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-weld-drone-bay'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: [],
                conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                  (id) => id !== 'survival-recoil-bulwark',
                ),
              },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'weld_drone_bay'
                    ? { ...e, maxHullRepairPerTide: 10, maxBarrierPerTide: 24 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    const healPairWarn = synthHealPairRes.warnings.find(
      (w) =>
        w.includes('cross-card combat hull-heal:') &&
        w.includes('survival-recoil-bulwark') &&
        w.includes('survival-weld-drone-bay'),
    );
    expect(
      healPairWarn,
      '[R43-BAL-2] co-draftable #14 + #59 must emit cross-card combat hull-heal warning (+28 HP/tide > 24)',
    ).toBeDefined();
    expect(healPairWarn).toContain('+28 HP/tide');
    expect(healPairWarn).toContain('+52 combat EHP/tide');

    // Conflicting #59 with #14 (deduped) clears cross-card combat hull-heal warning cleanly
    const conflictedHealPairRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-weld-drone-bay'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                conflictsWithCardIds: Array.from(
                  new Set([...(c.draftPolicy.conflictsWithCardIds ?? []), 'survival-recoil-bulwark']),
                ),
              },
            }
          : c,
      ),
    });
    expect(conflictedHealPairRes.errors).toEqual([]);
    expect(
      conflictedHealPairRes.warnings.some(
        (w) => w.includes('cross-card combat hull-heal:') && w.includes('survival-weld-drone-bay'),
      ),
      '[R43-BAL-2] conflicting #59 with #14 must clear #59 pair cross-card combat hull-heal warning',
    ).toBe(false);

    // Extreme co-draftable #14 (24) + #59 (16) = +40 HP/tide > 36 must hard-error
    const extremeHealPairRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'survival-recoil-bulwark'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'hold_fire_field_repair' ? { ...e, maxRepairPerTide: 24 } : e,
                ),
              },
            }
          : c,
      ),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-weld-drone-bay'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: [],
                conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                  (id) => id !== 'survival-recoil-bulwark',
                ),
              },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'weld_drone_bay' ? { ...e, maxHullRepairPerTide: 16 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      extremeHealPairRes.errors.some(
        (e) =>
          e.includes('cross-card combat hull-heal:') &&
          e.includes('survival-recoil-bulwark') &&
          e.includes('survival-weld-drone-bay'),
      ),
      '[R43-BAL-2] extreme co-draftable #14 + #59 (> 36 HP/tide combat hull repair) must hard-error',
    ).toBe(true);

    // 3. [R43-COPY-1] docs/CODEX.md synced to Q10L & #89H R3 + Commit 6A
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex.split(/\r?\n/).slice(0, 6).join('\n')).toMatch(/Commit 5A–6[A-Z]/);
    expect(codex, '[R43-COPY-1] CODEX.md must document #271 Q10L #59+#14 active-heal-only pause').toContain('Q10L');
    expect(codex, '[R43-COPY-1] CODEX.md must document #274 #89H R3 same-tick wall-arrival surge cleanup').toContain('#89H');
  });

  it('[AUD-Q5] draft-audit tracks deadStatusSourceOffers across full 50-card pool, detects synthetic status-source leaks, and aligns --pool=all with validate.ts', () => {
    const seen = new Set<string>();
    const full50Cards = [...ALL_UPGRADE_CARDS, ...BATCH3A_EXPANSION_CARDS, ...BATCH3B_EXPANSION_CARDS].filter((c) => {
      if (seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    });
    expect(full50Cards.length).toBeGreaterThanOrEqual(50);

    const audit50 = runDraftAudit({
      data: cloneBundle(),
      cards: full50Cards,
      offersPerTurret: 250,
      baseSeed: 20261209,
    });
    expect(audit50.byCard.length).toBe(full50Cards.length);
    expect(audit50.deadBurnSourceOffers).toBe(0);
    expect(
      (audit50 as { deadStatusSourceOffers?: number }).deadStatusSourceOffers,
      '[AUD-Q5] 50-card draft audit must track and report deadStatusSourceOffers === 0',
    ).toBe(0);
    expect(audit50.conflictOffers).toBe(0);
    const md50 = formatDraftAuditMarkdown(audit50);
    expect(md50, '[AUD-Q5] markdown report must include dead status leaks counter').toContain(
      'dead status leaks = **0**',
    );

    // Synthetic leaked offer check: pass a non-status turret with a deliberately leaking status-gated card
    // where draftPolicy.requiresStatusSource toggles false during generateDraftOffer and true during audit verification
    const contagion = BATCH3B_EXPANSION_CARDS.find((c) => c.id === 'ballistics-slag-contagion')!;
    let policyReads = 0;
    const leakingStatusCard: ExpansionUpgradeCardDef = {
      ...contagion,
      id: 'ballistics-synthetic-leaking-status',
      draftPolicy: {
        ...contagion.draftPolicy,
        minTide: 1,
        get requiresStatusSource(): boolean {
          policyReads += 1;
          // generateDraftOffer reads requiresStatusSource while evaluating eligibility (returns false -> leaks into offer),
          // then runDraftAudit inspects choice.draftPolicy.requiresStatusSource on the offered card (returns true -> leak detected!)
          return policyReads % 2 === 0;
        },
      },
    };
    const ridgeOnly = TURRETS.filter((t) => t.id === 'ridgebreaker');
    const cleanNonStatusCards = UPGRADE_CARDS.filter((c) => c.id !== 'ballistics-gravity-tether').slice(0, 3);
    const leakAudit = runDraftAudit({
      data: { ...cloneBundle(), turrets: ridgeOnly },
      cards: [...cleanNonStatusCards, leakingStatusCard],
      offersPerTurret: 20,
      baseSeed: 20261210,
    });
    expect(
      (leakAudit as { deadStatusSourceOffers?: number }).deadStatusSourceOffers ?? 0,
      '[AUD-Q5] synthetic leaked requiresStatusSource card on non-status turret must increment deadStatusSourceOffers',
    ).toBeGreaterThan(0);

    // Verify CLI --pool=all in tools/balance/draft-audit.ts aligns with validate.ts (includes BATCH3A + BATCH3B)
    const draftAuditSource = readFileSync(resolve(process.cwd(), 'tools/balance/draft-audit.ts'), 'utf8');
    expect(draftAuditSource, '[AUD-Q5] draft-audit --pool=all must include BATCH3A_EXPANSION_CARDS').toContain(
      'BATCH3A_EXPANSION_CARDS',
    );
    expect(draftAuditSource, '[AUD-Q5] draft-audit --pool=all must include BATCH3B_EXPANSION_CARDS').toContain(
      'BATCH3B_EXPANSION_CARDS',
    );
  });

  it('[R7-AUD-3] rejects NaN/Infinity/out-of-range optional eliteAffix hpFloorAtBaseScale, sigilAccentHex, and sigilSteadyAccentHex', () => {
    for (const badVal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const badFloor = validateGameData({
        ...cloneBundle(),
        eliteAffixes: ASHLING_ELITE_AFFIXES.map((a) =>
          a.id === 'scorch-wake' ? { ...a, hpFloorAtBaseScale: badVal } : a,
        ),
      });
      expect(badFloor.ok, `hpFloorAtBaseScale=${String(badVal)}`).toBe(false);
      expect(badFloor.errors.some((e) => e.includes('hpFloorAtBaseScale'))).toBe(true);

      const badSigil = validateGameData({
        ...cloneBundle(),
        eliteAffixes: ASHLING_ELITE_AFFIXES.map((a) =>
          a.id === 'scorch-wake' ? { ...a, sigilAccentHex: badVal } : a,
        ),
      });
      expect(badSigil.ok, `sigilAccentHex=${String(badVal)}`).toBe(false);
      expect(badSigil.errors.some((e) => e.includes('sigilAccentHex'))).toBe(true);

      const badSteadySigil = validateGameData({
        ...cloneBundle(),
        eliteAffixes: ASHLING_ELITE_AFFIXES.map((a) =>
          a.id === 'scorch-wake' ? { ...a, sigilSteadyAccentHex: badVal } : a,
        ),
      });
      expect(badSteadySigil.ok, `sigilSteadyAccentHex=${String(badVal)}`).toBe(false);
      expect(badSteadySigil.errors.some((e) => e.includes('sigilSteadyAccentHex'))).toBe(true);
    }

    // Boundary & non-integer checks
    const badBounds = validateGameData({
      ...cloneBundle(),
      eliteAffixes: ASHLING_ELITE_AFFIXES.map((a) =>
        a.id === 'scorch-wake'
          ? { ...a, hpFloorAtBaseScale: 0, sigilAccentHex: 0x1000000, sigilSteadyAccentHex: 12.5 }
          : a,
      ),
    });
    expect(badBounds.ok).toBe(false);
    expect(badBounds.errors.some((e) => e.includes('hpFloorAtBaseScale'))).toBe(true);
    expect(badBounds.errors.some((e) => e.includes('sigilAccentHex'))).toBe(true);
    expect(badBounds.errors.some((e) => e.includes('sigilSteadyAccentHex'))).toBe(true);
  });

  it('[B7-AUD-3] deduplicates options.cards by card.id inside runDraftAudit so duplicate inputs never distort byCard/offerShare/catStats', () => {
    const ridgeOnly = TURRETS.filter((t) => t.id === 'ridgebreaker');
    const uniqueSubset = UPGRADE_CARDS.slice(0, 6);
    const duplicatedSubset = [...uniqueSubset, ...uniqueSubset];

    const cleanReport = runDraftAudit({
      data: { ...cloneBundle(), turrets: ridgeOnly },
      cards: uniqueSubset,
      offersPerTurret: 25,
      baseSeed: 20261211,
    });
    const dupReport = runDraftAudit({
      data: { ...cloneBundle(), turrets: ridgeOnly },
      cards: duplicatedSubset,
      offersPerTurret: 25,
      baseSeed: 20261211,
    });

    expect(dupReport.byCard.length, '[B7-AUD-3] duplicate cards in options.cards must be deduplicated in byCard').toBe(
      uniqueSubset.length,
    );
    expect(new Set(dupReport.byCard.map((c) => c.cardId)).size).toBe(uniqueSubset.length);
    for (const entry of dupReport.byCard) {
      expect(entry.offerShare).toBeLessThanOrEqual(1);
    }
    expect(dupReport.byCategory).toEqual(cleanReport.byCategory);
    expect(dupReport.fingerprintHash).toBe(cleanReport.fingerprintHash);
  });

  it('[R16-AUD-1] rejects base ashling shieldDamageReduction === 1 (invincible shield) with [0, 1) bound', () => {
    const bundle = cloneBundle();
    const armoredIdx = bundle.ashlings.findIndex((a) => a.archetype === 'armored');
    expect(armoredIdx).toBeGreaterThanOrEqual(0);
    const armored = bundle.ashlings[armoredIdx]!;

    bundle.ashlings[armoredIdx] = {
      ...armored,
      shieldDamageReduction: 1,
    };
    const invincibleRes = validateGameData(bundle);
    expect(invincibleRes.ok).toBe(false);
    expect(
      invincibleRes.errors.some(
        (e) => e.includes(armored.id) && e.includes('shieldDamageReduction must be in [0, 1)'),
      ),
    ).toBe(true);

    // Non-finite, negative, and > 1 continue to be rejected with [0, 1) message
    for (const badDr of [-0.1, 1.2, Number.NaN, Number.POSITIVE_INFINITY]) {
      const badBundle = cloneBundle();
      badBundle.ashlings[armoredIdx] = { ...armored, shieldDamageReduction: badDr };
      const res = validateGameData(badBundle);
      expect(res.ok, `badDr=${String(badDr)}`).toBe(false);
      expect(
        res.errors.some(
          (e) => e.includes(armored.id) && e.includes('shieldDamageReduction must be in [0, 1)'),
        ),
      ).toBe(true);
    }

    // Strictly below 1 remains valid
    const validBundle = cloneBundle();
    validBundle.ashlings[armoredIdx] = { ...armored, shieldDamageReduction: 0.95 };
    expect(validateGameData(validBundle).ok).toBe(true);
  });

  it('[R19-AUD-1] guards Object.prototype keys in hasBuildBurnSource and plain-object ownedTuningCounts', () => {
    expect(() =>
      hasBuildBurnSource('toString' as unknown as (typeof TURRET_IDS)[number], new Map()),
    ).not.toThrow();
    expect(
      hasBuildBurnSource('toString' as unknown as (typeof TURRET_IDS)[number], new Map()),
    ).toBe(false);
    expect(
      hasBuildBurnSource('constructor' as unknown as (typeof TURRET_IDS)[number], new Map()),
    ).toBe(false);

    const protoTuning = {
      ...FIELD_TUNINGS[0]!,
      id: 'toString',
      maxStacks: 3,
    };
    const fromMap = generateFieldTuningOffer({
      tideNumber: 2,
      tunings: [protoTuning],
      ownedTuningCounts: new Map(),
      rng: { next: () => 0 },
      offerCount: 1,
    });
    const fromPlainObj = generateFieldTuningOffer({
      tideNumber: 2,
      tunings: [protoTuning],
      ownedTuningCounts: {},
      rng: { next: () => 0 },
      offerCount: 1,
    });
    expect(fromMap).toHaveLength(1);
    expect(fromPlainObj).toHaveLength(1);
    expect(fromPlainObj[0]?.id).toBe('toString');
  });

  it('[R24-AUD-2] guards Object.prototype keys in getCardVisualMeta, getActiveSynergyPartners, and validateGameData cardVisualMeta check', () => {
    for (const protoKey of ['toString', 'constructor', '__proto__', 'valueOf'] as const) {
      expect(getCardVisualMeta(protoKey)).toBeUndefined();
      expect(() =>
        getActiveSynergyPartners(protoKey, ['chassis-quench-discharge']),
      ).not.toThrow();
      expect(getActiveSynergyPartners(protoKey, ['chassis-quench-discharge'])).toEqual([]);
    }

    // A custom card whose id collides with Object.prototype ('toString') must NOT pass missing cardVisualMeta validation
    const bundle = cloneBundle();
    const protoCard = {
      ...bundle.cards[0]!,
      id: 'toString',
      name: '原型测试卡',
    };
    const res = validateGameData({
      ...bundle,
      cards: [...bundle.cards, protoCard],
      cardVisualMeta: { ...CARD_VISUAL_META_BY_ID },
    });
    expect(
      res.errors.some((e) => e.includes('cardVisualMeta: missing visual meta entry for card "toString"')),
    ).toBe(true);
  });

  it('[Commit 6C / R44-1/2 + R45-1/2/4 + R46-1/3/4/5] closes #17 hull-heal pair/triple, #46 shield-DR, #36/#39/#55 trap guards, #59+overheat monitor & #07 Law 3 copy', () => {
    // 1. [R44-1 / R46-5] cross-card combat hull-heal includes #17 (armor_break_salvage_surge) and mutually co-draftable triples
    const pinnedHealBundle = {
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) => {
        if (c.id === 'survival-recoil-bulwark') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'hold_fire_field_repair' ? { ...e, maxRepairPerTide: 18 } : e,
              ),
            },
          };
        }
        if (c.id === 'tide-armor-salvage-bounty') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'armor_break_salvage_surge' ? { ...e, maxHealPerTide: 12 } : e,
              ),
            },
          };
        }
        return c;
      }),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-weld-drone-bay'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: [],
                conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                  (id) => id !== 'survival-recoil-bulwark' && id !== 'tide-armor-salvage-bounty',
                ),
              },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'weld_drone_bay' ? { ...e, maxHullRepairPerTide: 6, maxBarrierPerTide: 24 } : e,
                ),
              },
            }
          : c,
      ),
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    };
    const pinnedHealRes = validateGameData(pinnedHealBundle);
    expect(pinnedHealRes.errors).toEqual([]);
    expect(
      pinnedHealRes.warnings.some(
        (w) =>
          w.includes('cross-card combat hull-heal:') &&
          w.includes('survival-recoil-bulwark') &&
          w.includes('tide-armor-salvage-bounty') &&
          w.includes('+30 HP/tide'),
      ),
      '[R44-1] co-draftable #14 (18) + #17 (12) = +30 HP/tide must emit pair combat hull-heal warning',
    ).toBe(true);
    expect(
      pinnedHealRes.warnings.some(
        (w) =>
          w.includes('cross-card combat hull-heal (triple):') &&
          w.includes('survival-recoil-bulwark') &&
          w.includes('tide-armor-salvage-bounty') &&
          w.includes('survival-weld-drone-bay') &&
          w.includes('+36 HP/tide'),
      ),
      '[R44-1 / R46-5] co-draftable triple #14 (18) + #17 (12) + #59 (6) = +36 HP/tide (+60 EHP) must emit triple warning',
    ).toBe(true);
    // Extreme triple (#14=20 + #17=20 + #59=10 = 50 > 48) must hard-error
    const extremeTripleRes = validateGameData({
      ...pinnedHealBundle,
      cards: pinnedHealBundle.cards.map((c) =>
        c.id === 'survival-recoil-bulwark'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'hold_fire_field_repair' ? { ...e, maxRepairPerTide: 20 } : e,
                ),
              },
            }
          : c.id === 'tide-armor-salvage-bounty'
            ? {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'armor_break_salvage_surge' ? { ...e, maxHealPerTide: 20 } : e,
                  ),
                },
              }
            : c,
      ),
      expansionCards: pinnedHealBundle.expansionCards.map((c) =>
        c.id === 'survival-weld-drone-bay'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'weld_drone_bay' ? { ...e, maxHullRepairPerTide: 10 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      extremeTripleRes.errors.some((e) => e.includes('cross-card combat hull-heal (triple):')),
      '[R44-1 / R46-5] co-draftable triple exceeding 48 HP/tide must hard-error',
    ).toBe(true);

    // 2. [R44-2] #46 shred_resonance_arc accounts for live slag-carapace shieldDamageReduction pass-through
    const pinned46Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-shred-resonance'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'shred_resonance_arc'
                    ? {
                        ...e,
                        softTargetDamageMultiplier: 0.88,
                        shredPerArc: 0.2,
                        maxArcs: 3,
                        arcDamageRatio: 0.32,
                        maxBaseDamageCapMult: 0.65,
                        cooldownSec: 0.15,
                      }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    const warn46 = pinned46Res.warnings.find(
      (w) => w.includes('[shred_resonance_arc]:') && w.includes('break-even'),
    );
    expect(warn46, '[R44-2] pinned #46 must include shield-DR pass-through break-even warning').toBeDefined();
    expect(
      warn46,
      '[R44-2] with live slag-carapace 0.62 shieldDR, ashrain T2/T3 break-even must be 54.9%/63.2% (not unattenuated 42.9%/51.4%)',
    ).toContain('ashrain(54.9%/63.2%)');

    // 3. [R45-1] #36 ember_detonator_charges volley-tax vs full-detonation charge payback guard
    const pinned36Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-ember-detonator'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'ember_detonator_charges'
                    ? { ...e, directDamageMultiplier: 0.8, flatBlastDamage: 3, baseDamageScale: 0.14 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      pinned36Res.warnings.some(
        (w) => w.includes('[ember_detonator_charges]:') && w.includes('mawbore(1-tgt=19.4%, 3-tgt=58.1%)'),
      ),
      '[R45-1] pinned #36 must warn on mawbore low volley-tax payback (1-tgt=19.4%, 3-tgt=58.1%)',
    ).toBe(true);
    const extreme36Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-ember-detonator'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'ember_detonator_charges'
                    ? { ...e, directDamageMultiplier: 0.7, flatBlastDamage: 1, baseDamageScale: 0.08 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      extreme36Res.errors.some((e) => e.includes('[ember_detonator_charges]:') && e.includes('mawbore')),
      '[R45-1] extreme #36 with 3-tgt payback < 45% must hard-error',
    ).toBe(true);

    // 4. [R45-2 / R46-3] #39 cluster_cinderlets_on_crit crit-cap payback guard
    const pinned39Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-cluster-cinderlets'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'cluster_cinderlets_on_crit'
                    ? {
                        ...e,
                        cinderletCount: 3,
                        triggerCooldownSec: 0.4,
                        flatDamage: 6,
                        baseDamageScale: 0.22,
                        damageCap: 28,
                        maxCritMultiplierCap: 1.28,
                      }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      pinned39Res.warnings.some(
        (w) => w.includes('[cluster_cinderlets_on_crit]:') && w.includes('ridgebreaker('),
      ),
      '[R45-2 / R46-3] pinned #39 must warn on ridgebreaker single-target crit-cap payback < 100%',
    ).toBe(true);
    const extreme39Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-cluster-cinderlets'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'cluster_cinderlets_on_crit'
                    ? {
                        ...e,
                        cinderletCount: 3,
                        triggerCooldownSec: 0.4,
                        flatDamage: 4,
                        baseDamageScale: 0.12,
                        damageCap: 16,
                        maxCritMultiplierCap: 1.2,
                      }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      extreme39Res.errors.some((e) => e.includes('[cluster_cinderlets_on_crit]:') && e.includes('ridgebreaker')),
      '[R45-2 / R46-3] extreme #39 with max-overlap payback < 65% must hard-error',
    ).toBe(true);

    // 5. [R45-4] #59 weld_drone_bay + #04/#24 overheat-card cross-card monitor
    const pinned59OverheatRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-weld-drone-bay'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: [],
                conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                  (id) => id !== 'chassis-overheat-blast' && id !== 'chassis-furnace-overpressure',
                ),
              },
            }
          : c,
      ),
    });
    expect(
      pinned59OverheatRes.warnings.some(
        (w) =>
          w.includes('cross-card weld+overheat:') &&
          w.includes('survival-weld-drone-bay') &&
          w.includes('chassis-overheat-blast'),
      ),
      '[R45-4] co-draftable #59 + #04 overheat_blast must emit weld+overheat cross-card warning',
    ).toBe(true);

    // 6. [R46-4] #55 shoulder_autocannon_pair heat-efficiency payback guard
    const pinned55Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-shoulder-autocannon'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'shoulder_autocannon_pair'
                    ? { ...e, turretDamage: 10, heatPerCharge: 10, mainTurretHeatMultiplier: 1.08 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      pinned55Res.warnings.some(
        (w) => w.includes('[shoulder_autocannon_pair]:') && w.includes('mawbore(72.7%)'),
      ),
      '[R46-4] pinned #55 must warn on mawbore negative damage-per-heat payback (72.7%)',
    ).toBe(true);
    const extreme55Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-shoulder-autocannon'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'shoulder_autocannon_pair'
                    ? { ...e, turretDamage: 5, heatPerCharge: 10, mainTurretHeatMultiplier: 1.15 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      extreme55Res.errors.some((e) => e.includes('[shoulder_autocannon_pair]:') && e.includes('mawbore')),
      '[R46-4] extreme #55 with heat-efficiency payback < 40% must hard-error',
    ).toBe(true);

    // 7. [R46-1 / #304 Core Slice J] #07 cold-bore card copy & CODEX.md sync (no obsolete Law 3 conflict)
    const coldBoreCard = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    expect(
      coldBoreCard.ruleHook.tradeoffSummary,
      '[R46-1] #07 tradeoffSummary must not claim an obsolete conflict with T20 Law 3 redline',
    ).not.toContain('终烬三律');
    expect(
      coldBoreCard.ruleHook.ruleChangeSummary,
      '[R46-1] #07 ruleChangeSummary must state T20 Law 3 cold-window qualification',
    ).toContain('三律');
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex, '[R46-5] CODEX.md must reflect post-Q10M #59=6 (#17+#59 = 18 <= 24)').toContain(
      '#17+#59 = 18 <= 24',
    );
  });

  it('[Commit 6D / R47-SYS-1/2 + R47-2/3/4 + 6C-P2] guards #08 Redline singularity, #07 coldShieldDamageMultiplier, #44/#57 traps, hybrid combat EHP & 0-shield tide continuity', () => {
    // 1. [R47-SYS-1] #08 charge_release_cadence discrete heat-chunk Redline-singularity guard
    const pinned08Excl = ['cinderlob', 'ridgebreaker', 'ashlance', 'tidereel'] as const;
    const pinned08SingularityRes = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-charge-capacitor'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: [...pinned08Excl] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'charge_release_cadence'
                    ? { ...e, fireRateMultiplier: 0.62, damageMultiplier: 1.61, heatPerShotMultiplier: 1.66 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      pinned08SingularityRes.warnings.some(
        (w) => w.includes('[charge_release_cadence]:') && w.includes('Redline singularity') && w.includes('mawbore('),
      ),
      '[R47-SYS-1] #08 at 0.62/1.61/1.66 must warn on mawbore Redline singularity (T1safe<70% & T0net<-20)',
    ).toBe(true);
    const fixed08Res = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-charge-capacitor'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: [...pinned08Excl] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'charge_release_cadence'
                    ? { ...e, fireRateMultiplier: 0.75, damageMultiplier: 1.33, heatPerShotMultiplier: 1.36 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(fixed08Res.errors).toEqual([]);
    expect(
      fixed08Res.warnings.some(
        (w) => w.includes('[charge_release_cadence]:') && w.includes('Redline singularity'),
      ),
      '[R47-SYS-1] #08 at 0.75/1.33/1.36 must clear mawbore Redline singularity cleanly',
    ).toBe(false);
    const extreme08Res = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-charge-capacitor'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: [...pinned08Excl] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'charge_release_cadence'
                    ? { ...e, fireRateMultiplier: 0.4, damageMultiplier: 1.9, heatPerShotMultiplier: 2.3 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      extreme08Res.errors.some(
        (e) => e.includes('[charge_release_cadence]:') && e.includes('Redline singularity') && e.includes('mawbore'),
      ),
      '[R47-SYS-1] extreme #08 (T1safe<60% & T0net<-30) must hard-error',
    ).toBe(true);

    // 2. [R47-SYS-2] Optional #07 cold_bore_burst.coldShieldDamageMultiplier in [1.0, 1.60]
    const validColdShieldRes = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-cold-bore-chamber'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('1.45x', '1.35x'),
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'cold_bore_burst' ? { ...e, coldShieldDamageMultiplier: 1.35 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(validColdShieldRes.errors).toEqual([]);
    for (const badShieldMult of [0.9, 1.75, Number.NaN] as const) {
      const badColdShieldRes = validateGameData({
        ...cloneBundle(),
        cards: UPGRADE_CARDS.map((c) =>
          c.id === 'chassis-cold-bore-chamber'
            ? {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'cold_bore_burst'
                      ? { ...e, coldShieldDamageMultiplier: badShieldMult }
                      : e,
                  ),
                },
              }
            : c,
        ),
      });
      expect(
        badColdShieldRes.errors.some((e) => e.includes('coldShieldDamageMultiplier')),
        `[R47-SYS-2] coldShieldDamageMultiplier=${String(badShieldMult)} outside [1.0, 1.60] must hard-error`,
      ).toBe(true);
    }

    // 3. [R47-2] #44 capacitor_five_hit_strike 60Hz per-turret crit-forfeiture payback guard
    const pinned44Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-capacitor-strike'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: ['cinderlob', 'mawbore'] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'capacitor_five_hit_strike'
                    ? {
                        ...e,
                        hitsRequired: 5,
                        cooldownSec: 0.85,
                        baseDamage: 8,
                        baseDamageScale: 0.22,
                        critConversionScale: 1.45,
                        damageCap: 120,
                      }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      pinned44Res.warnings.some(
        (w) => w.includes('[capacitor_five_hit_strike]:') && w.includes('ridgebreaker('),
      ),
      '[R47-2] pinned #44 must warn on ridgebreaker 60Hz single-target crit-forfeiture payback < 50%',
    ).toBe(true);
    const extreme44Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-capacitor-strike'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: ['cinderlob', 'mawbore'] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'capacitor_five_hit_strike'
                    ? {
                        ...e,
                        hitsRequired: 6,
                        cooldownSec: 1.0,
                        baseDamage: 4,
                        baseDamageScale: 0.08,
                        critConversionScale: 1.0,
                        damageCap: 15,
                      }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      extreme44Res.errors.some((e) => e.includes('[capacitor_five_hit_strike]:') && e.includes('ridgebreaker')),
      '[R47-2] extreme #44 with single-target payback < 25% must hard-error',
    ).toBe(true);

    // 4. [R47-3] #57 slag_mine_stake_deploy cycle-tax vs proximity payback guard
    const pinned57Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-slag-mine-stake'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: ['cinderlob'] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'slag_mine_stake_deploy'
                    ? { ...e, spawnIntervalSec: 3.5, proximityDamage: 28, directDamageMultiplier: 0.96 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      pinned57Res.warnings.some(
        (w) => w.includes('[slag_mine_stake_deploy]:') && w.includes('mawbore(41.6%)'),
      ),
      '[R47-3] pinned #57 must warn on mawbore cycle-tax passive payback (41.6% < 50%)',
    ).toBe(true);
    const extreme57Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-slag-mine-stake'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: ['cinderlob'] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'slag_mine_stake_deploy'
                    ? { ...e, spawnIntervalSec: 4.0, proximityDamage: 15, directDamageMultiplier: 0.92 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      extreme57Res.errors.some((e) => e.includes('[slag_mine_stake_deploy]:') && e.includes('mawbore')),
      '[R47-3] extreme #57 with passive payback < 25% must hard-error',
    ).toBe(true);

    // 5. [R47-4] Hybrid combat EHP guard across heal (#14/#17/#59) + pure barrier (#16/#49/#50) + tightened #59+overheat copy
    const pinnedHybridEhpRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) => {
        if (c.id === 'survival-recoil-bulwark') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'hold_fire_field_repair' ? { ...e, maxRepairPerTide: 18 } : e,
              ),
            },
          };
        }
        if (c.id === 'survival-emergency-purge-shield') {
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'manual_vent_barrier' ? { ...e, barrierGrant: 20, maxGrantsPerTide: 1 } : e,
              ),
            },
          };
        }
        if (c.id === 'tide-armor-salvage-bounty') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'armor_break_salvage_surge' ? { ...e, maxHealPerTide: 12 } : e,
              ),
            },
          };
        }
        return c;
      }),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-aegis-discharge'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: [],
                conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                  (id) =>
                    id !== 'survival-recoil-bulwark' &&
                    id !== 'tide-armor-salvage-bounty' &&
                    id !== 'survival-emergency-purge-shield',
                ),
              },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'aegis_shield_discharge'
                    ? { ...e, tideStartShield: 14, maxShieldForgedPerTide: 36 }
                    : e,
                ),
              },
            }
          : c,
      ),
      expansionAshlings: EXPANSION_ASHLINGS,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(pinnedHybridEhpRes.errors).toEqual([]);
    expect(
      pinnedHybridEhpRes.warnings.some(
        (w) =>
          w.includes('cross-card combat EHP (triple):') &&
          w.includes('survival-recoil-bulwark') &&
          w.includes('tide-armor-salvage-bounty') &&
          w.includes('survival-aegis-discharge') &&
          w.includes('+80 combat EHP/tide'),
      ),
      '[R47-4] co-draftable #14 (18) + #17 (12) + #49 (50 barrier) = +80 combat EHP/tide must emit hybrid triple warning',
    ).toBe(true);
    expect(
      pinnedHybridEhpRes.warnings.some(
        (w) =>
          w.includes('cross-card combat EHP (triple):') &&
          w.includes('survival-recoil-bulwark') &&
          w.includes('survival-emergency-purge-shield') &&
          w.includes('survival-aegis-discharge') &&
          w.includes('+88 combat EHP/tide'),
      ),
      '[R47-4 / 6D-R2] co-draftable #14 (18) + #16 (20 manual_vent_barrier) + #49 (50 barrier) = +88 combat EHP/tide must emit hybrid triple warning',
    ).toBe(true);
    expect(
      pinnedHybridEhpRes.warnings.some(
        (w) =>
          w.includes('cross-card combat EHP (triple):') &&
          w.includes('tide-armor-salvage-bounty') &&
          w.includes('survival-emergency-purge-shield') &&
          w.includes('survival-aegis-discharge') &&
          w.includes('+82 combat EHP/tide'),
      ),
      '[R47-4 / 6D-R2] co-draftable #17 (12) + #16 (20 manual_vent_barrier) + #49 (50 barrier) = +82 combat EHP/tide must emit hybrid triple warning',
    ).toBe(true);
    const extremeHybridEhpRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) => {
        if (c.id === 'survival-recoil-bulwark') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'hold_fire_field_repair' ? { ...e, maxRepairPerTide: 26 } : e,
              ),
            },
          };
        }
        if (c.id === 'survival-emergency-purge-shield') {
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'manual_vent_barrier' ? { ...e, barrierGrant: 25, maxGrantsPerTide: 1 } : e,
              ),
            },
          };
        }
        return c;
      }),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-aegis-discharge'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: [],
                conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                  (id) => id !== 'survival-recoil-bulwark' && id !== 'survival-emergency-purge-shield',
                ),
              },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'aegis_shield_discharge'
                    ? { ...e, tideStartShield: 20, maxShieldForgedPerTide: 70 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      extremeHybridEhpRes.errors.some(
        (e) =>
          e.includes('cross-card combat EHP:') &&
          e.includes('survival-recoil-bulwark') &&
          e.includes('survival-aegis-discharge') &&
          e.includes('+116 combat EHP/tide'),
      ),
      '[R47-4 / 6D-R2] hybrid combat EHP pair > 110 (+116) must hard-error',
    ).toBe(true);
    expect(
      extremeHybridEhpRes.errors.some(
        (e) =>
          e.includes('cross-card combat EHP (triple):') &&
          e.includes('survival-recoil-bulwark') &&
          e.includes('survival-emergency-purge-shield') &&
          e.includes('survival-aegis-discharge') &&
          e.includes('+141 combat EHP/tide'),
      ),
      '[R47-4 / 6D-R2] hybrid combat EHP triple > 125 (+141 with #16 barrierGrant) must hard-error',
    ).toBe(true);
    expect(
      pinnedHybridEhpRes.warnings.some(
        (w) => w.includes('cross-card weld+overheat:') && w.includes('uniform overheat barrier wipe'),
      ),
      '[R47-4] weld+overheat warning copy must not falsely claim live uniform overheat barrier wipe before Core Slice K',
    ).toBe(false);

    // 6. [Commit 6C P2-1] Non-empty bundle.tides with 0 shielded enemies must record salvagePeakHeal=0 (not fall back to empty-tide cap=12)
    const zeroShieldTideRes = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) => {
        if (c.id === 'survival-recoil-bulwark') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'hold_fire_field_repair' ? { ...e, maxRepairPerTide: 18 } : e,
              ),
            },
          };
        }
        if (c.id === 'tide-armor-salvage-bounty') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'armor_break_salvage_surge'
                  ? { ...e, extraArmoredPerTide: 0, maxHealPerTide: 12 }
                  : e,
              ),
            },
          };
        }
        return c;
      }),
      tides: [
        {
          tideNumber: 1,
          label: '第1潮·无盾验真',
          phase: 'onboarding' as const,
          isEliteTide: false,
          hpScale: 1,
          groups: [{ ashlingId: 'ash-dragger', count: 5, startDelaySec: 0, intervalSec: 1 }],
        },
      ],
      tidebringers: [],
    });
    expect(
      zeroShieldTideRes.warnings.some(
        (w) =>
          w.includes('cross-card combat hull-heal:') &&
          w.includes('survival-recoil-bulwark') &&
          w.includes('tide-armor-salvage-bounty'),
      ),
      '[Commit 6C P2-1] non-empty tides with 0 shielded enemies must compute salvagePeakHeal=0, not fall back to maxHealPerTide=12',
    ).toBe(false);
  });

  it('[Commit 6E / Batch 4 50->60 Unlock + R49-SYS-1/2/3/5 & R49-CARDS-2] validates all 10 Batch 4 EffectKinds (60-card staged pool 0 errors), wires draft STATUS_SOURCE without BURN_SOURCE leak, and closes R49 guards', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const draftMod = await import('../src/data/draft.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const draftAuditMod = await import('../tools/balance/draft-audit.ts');

    // 1. [Batch 4 / draft.ts + R50-2] #27/#47/#60 are STATUS_SOURCE_EFFECT_KINDS & cardProvidesStatusSource=true, NEVER BURN_SOURCE (prevents dead #37 offers)
    expect(draftMod.STATUS_SOURCE_EFFECT_KINDS.has('kiln_draft_bellows_tide')).toBe(true);
    expect(draftMod.STATUS_SOURCE_EFFECT_KINDS.has('twin_beam_filament')).toBe(true);
    expect(draftMod.STATUS_SOURCE_EFFECT_KINDS.has('gravity_barricade_rig')).toBe(true);
    expect(draftMod.STATUS_SOURCE_EFFECT_KINDS.size).toBeGreaterThanOrEqual(11);
    expect(draftMod.BURN_SOURCE_EFFECT_KINDS.has('kiln_draft_bellows_tide')).toBe(false);
    expect(draftMod.BURN_SOURCE_EFFECT_KINDS.has('twin_beam_filament')).toBe(false);
    expect(draftMod.BURN_SOURCE_EFFECT_KINDS.has('gravity_barricade_rig')).toBe(false);
    for (const statusCardId of ['tide-kiln-draft-bellows', 'chassis-twin-beam-filament', 'tide-gravity-barricade-rig'] as const) {
      expect(draftMod.STATUS_SOURCE_CARD_IDS.includes(statusCardId)).toBe(true);
      expect(draftMod.hasBuildStatusSource('ridgebreaker', new Map([[statusCardId, 1]])), `[R50-2] hasBuildStatusSource(${statusCardId})`).toBe(true);
      expect(draftMod.hasBuildBurnSource('ridgebreaker', new Map([[statusCardId, 1]])), `[R50-2] hasBuildBurnSource(${statusCardId}) must be false`).toBe(false);
    }

    // 2. [Batch 4 / 50->60 Discovery] collectStagedExpansionBundle & resolveAuditCliPoolCards discover all 40 expansion cards (20+40=60) via BATCH4A1/4B1/4B2
    const staged = validateMod.collectStagedExpansionBundle(cardsExpMod);
    expect(staged.expansionCards.length).toBe(40);
    for (const statusCardId of ['tide-kiln-draft-bellows', 'chassis-twin-beam-filament', 'tide-gravity-barricade-rig'] as const) {
      const statusCard = staged.expansionCards.find((c) => c.id === statusCardId)!;
      expect(draftMod.cardProvidesStatusSource(statusCard), `[R50-2] cardProvidesStatusSource(${statusCardId})`).toBe(true);
      expect(
        draftMod.hasBuildBurnSource('ridgebreaker', new Map([[statusCardId, 1]]), staged.expansionCards),
        `[R50-2] hasBuildBurnSource(${statusCardId}, catalog) must be false`,
      ).toBe(false);
    }
    const staged60Validation = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: staged.expansionCards,
      cardVisualMeta: staged.cardVisualMeta,
      expansionAshlings: EXPANSION_ASHLINGS,
      ashlingDebutByTide: ASHLING_DEBUT_BY_TIDE,
      expansionTideReplacements: EXPANSION_TIDE_REPLACEMENTS,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
      eliteAffixes: ASHLING_ELITE_AFFIXES,
      eliteVariants: EXPANSION_ELITE_VARIANTS,
      eliteSchedule: EXPANSION_ELITE_SCHEDULE,
    });
    expect(staged60Validation.errors).toEqual([]);
    // #54 thermal_shield_capacitor (30+30=60 barrier) enters hybrid combat-EHP monitor with #14/#17;
    // post-#481 threshold-only buyout (60 + 30 = 90 >= 2*40) clears live false positive while still flagging unreachable maxOverheatCancelsPerTide=3 (90 < 120)
    expect(
      staged60Validation.warnings.some(
        (w) =>
          w.includes('cross-card combat EHP') &&
          w.includes('survival-thermal-shield-capacitor') &&
          w.includes('survival-recoil-bulwark'),
      ),
      '[Commit 6E / Batch 4] #54 thermal_shield_capacitor (+60 barrier) + #14 (+18 HP) = +78 EHP/tide must emit hybrid combat EHP warning',
    ).toBe(true);
    expect(
      staged60Validation.warnings.some(
        (w) => w.includes('[thermal_shield_capacitor]:') && w.includes('unreachable'),
      ),
      '[Commit 6H / #481] live #54 (60 cap + 30 regen = 90 >= 2*40 threshold-only spend) must NOT emit stale unreachable warning',
    ).toBe(false);
    // [R50-3] #51 slag_plate_converter Tier-1 sustain, #51+#58/#21 infinite sustain, and un-wiped cross-tide barrier monitors
    expect(
      staged60Validation.warnings.some(
        (w) => w.includes('[slag_plate_converter]:') && w.includes('tidereel('),
      ),
      '[R50-3] #51 shielded Tier-1 sustain > 38s on tidereel must emit warning',
    ).toBe(true);
    expect(
      staged60Validation.warnings.some((w) => w.includes('cross-card slag-plate+thermal-sink:')),
      '[R50-3] #51 + #58 infinite Tier-1 sustain under pooled cooling must emit warning',
    ).toBe(true);
    expect(
      staged60Validation.warnings.some((w) => w.includes('cross-card slag-plate+gearshift:')),
      '[R50-3] #51 + #21 infinite 0-tuning Tier-1 sustain must emit warning',
    ).toBe(true);
    expect(
      staged60Validation.warnings.some(
        (w) => w.includes('[slag_plate_converter]:') && w.includes('75% maxHp'),
      ),
      '[R50-3] #51 un-wiped cross-tide barrier ceiling > 50% maxHp / 36 per-tide must emit warning',
    ).toBe(true);
    // [R50-4 -> Commit 6H / #481] live #60 + #34 (175/365 ± 12 outside wing-chew inner chute 188..352) clears false positive
    expect(
      staged60Validation.warnings.some(
        (w) =>
          w.includes('cross-card gravity-barricade+rail-corridor:') &&
          w.includes('tide-gravity-barricade-rig') &&
          w.includes('tide-rail-corridor-protocol'),
      ),
      '[Commit 6H / #481] live #60 + #34 with outer wing-chew parity (175+12=187<=188, 365-12=353>=352) must NOT emit stale warning',
    ).toBe(false);

    // 60-card draft audit via resolveAuditCliPoolCards('staged60', ...) passes with 0 dead burn/status/conflict offers
    const auditPool60 = draftAuditMod.resolveAuditCliPoolCards('staged60', cardsExpMod);
    expect(auditPool60?.length).toBe(60);
    const audit60A = runDraftAudit({
      data: cloneBundle(),
      cards: auditPool60,
      offersPerTurret: 250,
      baseSeed: 20261129,
    });
    const audit60B = runDraftAudit({
      data: cloneBundle(),
      cards: auditPool60,
      offersPerTurret: 250,
      baseSeed: 20261129,
    });
    expect(audit60A.fingerprintHash).toMatch(/^[0-9a-f]{8}$/);
    expect(audit60A.fingerprintHash).toBe(audit60B.fingerprintHash);
    expect(audit60A.deadBurnSourceOffers).toBe(0);
    expect(audit60A.deadStatusSourceOffers).toBe(0);
    expect(audit60A.conflictOffers).toBe(0);

    // 3. [Batch 4 Anti-Bypass Guards] Mutating each of the 10 Batch 4 EffectKinds outside bounds or stripping required conflicts/exclusions MUST hard-error
    const withMutatedStaged = (
      cardId: string,
      mutate: (c: (typeof staged.expansionCards)[number]) => (typeof staged.expansionCards)[number],
    ) =>
      validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS,
        expansionCards: staged.expansionCards.map((c) => (c.id === cardId ? mutate(c) : c)),
        cardVisualMeta: staged.cardVisualMeta,
      });

    // #27 kiln_draft_bellows_tide: forcedHeatPerSec=0 bypass
    expect(
      withMutatedStaged('tide-kiln-draft-bellows', (c) => ({
        ...c,
        ruleHook: { ...c.ruleHook, effects: [{ ...(c.ruleHook.effects[0] as Record<string, unknown>), forcedHeatPerSec: 0 } as never] },
      })).errors.some((e) => e.includes('[kiln_draft_bellows_tide]:')),
    ).toBe(true);
    // #34 rail_corridor_protocol_tide: unconflicted #18 bypass
    expect(
      withMutatedStaged('tide-rail-corridor-protocol', (c) => ({
        ...c,
        draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: [] },
      })).errors.some((e) => e.includes('[rail_corridor_protocol_tide]:') && e.includes('tide-narrow-choke')),
    ).toBe(true);
    // #40 shatter_breach_charge: unconflicted #38 bypass
    expect(
      withMutatedStaged('ballistics-shatter-breach-charge', (c) => ({
        ...c,
        draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: [] },
      })).errors.some((e) => e.includes('[shatter_breach_charge]:') && e.includes('ballistics-casing-bypass')),
    ).toBe(true);
    // #41 volatile_ashfall_tide: removing mawbore exclusion bypass
    expect(
      withMutatedStaged('tide-volatile-ashfall', (c) => ({
        ...c,
        draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
      })).errors.some((e) => e.includes('[volatile_ashfall_tide]:') && e.includes('mawbore')),
    ).toBe(true);
    // #47 twin_beam_filament: removing ashrain exclusion bypass
    expect(
      withMutatedStaged('chassis-twin-beam-filament', (c) => ({
        ...c,
        draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
      })).errors.some((e) => e.includes('[twin_beam_filament]:') && e.includes('ashrain')),
    ).toBe(true);
    // #48 storm_pylon_surge_tide: removing mawbore exclusion bypass
    expect(
      withMutatedStaged('tide-storm-pylon-surge', (c) => ({
        ...c,
        draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
      })).errors.some((e) => e.includes('[storm_pylon_surge_tide]:') && e.includes('mawbore')),
    ).toBe(true);
    // #51 slag_plate_converter: removing #26 conflict bypass
    expect(
      withMutatedStaged('survival-slag-plate-converter', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter((id) => id !== 'chassis-cryo-inversion-core'),
        },
      })).errors.some((e) => e.includes('[slag_plate_converter]:') && e.includes('chassis-cryo-inversion-core')),
    ).toBe(true);
    // [Commit 6E R2 / P1-3] #51 barrier cap warning must STILL fire when shieldedCoolMultiplier === 1.0
    expect(
      withMutatedStaged('survival-slag-plate-converter', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: [{ ...(c.ruleHook.effects[0] as Record<string, unknown>), shieldedCoolMultiplier: 1.0 } as never],
        },
      })).warnings.some((w) => w.includes('[slag_plate_converter]:') && w.includes('75% maxHp')),
      '[Commit 6E R2 / P1-3] #51 un-wiped barrier cap warning must still fire when shieldedCoolMultiplier === 1.0',
    ).toBe(true);
    // [Commit 6E R2 / P2] #58 3-tower diminishing cool follows live 1 + 0.5*(n-1) = 2.0x (1.6 * 2.0 = 3.2 > 3.0 hard-errors)
    expect(
      withMutatedStaged('chassis-thermal-sink-tower', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: [
            {
              ...(c.ruleHook.effects[0] as Record<string, unknown>),
              maxActiveTowers: 3,
              bonusCoolPerSecPerTower: 1.6,
            } as never,
          ],
        },
      })).errors.some((e) => e.includes('[thermal_sink_tower_deploy]:') && e.includes('peak diminishing tower cooling')),
      '[Commit 6E R2 / P2] #58 3-tower peak cool 1.6*(1+0.5*2)=3.2 > 3.0 must hard-error matching src/sim/cardsExpansion.ts:10103',
    ).toBe(true);
    // #54 thermal_shield_capacitor: cancelOverheatThreshold <= tideStartShield instant-buyout bypass
    expect(
      withMutatedStaged('survival-thermal-shield-capacitor', (c) => ({
        ...c,
        ruleHook: { ...c.ruleHook, effects: [{ ...(c.ruleHook.effects[0] as Record<string, unknown>), cancelOverheatThreshold: 28 } as never] },
      })).errors.some((e) => e.includes('[thermal_shield_capacitor]:') && e.includes('cancelOverheatThreshold')),
    ).toBe(true);
    // #58 thermal_sink_tower_deploy: removing #04 overheat-blast conflict bypass
    expect(
      withMutatedStaged('chassis-thermal-sink-tower', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter((id) => id !== 'chassis-overheat-blast'),
        },
      })).errors.some((e) => e.includes('[thermal_sink_tower_deploy]:') && e.includes('chassis-overheat-blast')),
    ).toBe(true);
    // #60 gravity_barricade_rig: removing mawbore exclusion bypass
    expect(
      withMutatedStaged('tide-gravity-barricade-rig', (c) => ({
        ...c,
        draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
      })).errors.some((e) => e.includes('[gravity_barricade_rig]:') && e.includes('mawbore')),
    ).toBe(true);

    // 4. [R49-SYS-1] Uncapped #14 hold_fire_field_repair (maxRepairPerTide: undefined) must fail-closed in BOTH combat-heal and hybrid combat-EHP guards
    const uncapped14Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'survival-recoil-bulwark'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) => {
                  if (e.kind !== 'hold_fire_field_repair') return e;
                  const { maxRepairPerTide: _omitted, ...rest } = e;
                  return rest;
                }),
              },
            }
          : c,
      ),
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'survival-aegis-discharge'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                excludedTurrets: [],
                conflictsWithCardIds: (c.draftPolicy.conflictsWithCardIds ?? []).filter(
                  (id) => id !== 'survival-recoil-bulwark',
                ),
              },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'aegis_shield_discharge'
                    ? { ...e, tideStartShield: 14, maxShieldForgedPerTide: 36 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      uncapped14Res.errors.some(
        (e) =>
          e.includes('cross-card combat hull-heal:') &&
          e.includes('survival-recoil-bulwark') &&
          e.includes('tide-armor-salvage-bounty'),
      ),
      '[R49-SYS-1] uncapped #14 hold_fire_field_repair must fail-closed and hard-error in cross-card combat hull-heal guard',
    ).toBe(true);
    expect(
      uncapped14Res.errors.some(
        (e) =>
          e.includes('cross-card combat EHP:') &&
          e.includes('survival-recoil-bulwark') &&
          e.includes('survival-aegis-discharge'),
      ),
      '[R49-SYS-1] uncapped #14 hold_fire_field_repair must fail-closed and hard-error in cross-card combat EHP guard',
    ).toBe(true);

    // 5. [R49-SYS-2] #25 slag_bleed_heat_band Tier-3 [70%,90%] burst-pause sustained duty-ratio guard (pinned)
    const pinned25Burst = (ventCool: number, delaySec: number) =>
      validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS,
        expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
          c.id === 'chassis-slag-bleed-cooler'
            ? {
                ...c,
                draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'slag_bleed_heat_band'
                      ? { ...e, firingCoolMultiplier: 0.85, ventingCoolMultiplier: ventCool, ceaseFireDelaySec: delaySec }
                      : e,
                  ),
                },
              }
            : c,
        ),
      });
    expect(
      pinned25Burst(1.85, 0.15).warnings.some(
        (w) => w.includes('[slag_bleed_heat_band]:') && w.includes('burst-pause') && w.includes('ashrain('),
      ),
      '[R49-SYS-2] #25 at 0.85/1.85/0.15 must warn on Tier-3 burst-pause sustained duty > 1.20x (ashrain 1.294x)',
    ).toBe(true);
    expect(
      pinned25Burst(1.4, 0.3).warnings.some(
        (w) => w.includes('[slag_bleed_heat_band]:') && w.includes('burst-pause'),
      ),
      '[R49-SYS-2] moderated #25 (0.85/1.40/0.30) must clear burst-pause duty warning (<= 1.20x)',
    ).toBe(false);
    expect(
      pinned25Burst(2.4, 0.05).errors.some(
        (e) => e.includes('[slag_bleed_heat_band]:') && e.includes('burst-pause'),
      ),
      '[R49-SYS-2] extreme #25 burst-pause duty > 1.50x must hard-error',
    ).toBe(true);

    // 6. [R49-SYS-3] #56 arc_pylon_beacon_deploy 1-target relay effective-multiplier guard (pinned)
    const pinned56Relay = (relayRatio: number, relayCd: number) =>
      validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS,
        expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
          c.id === 'ballistics-arc-pylon-beacon'
            ? {
                ...c,
                draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'arc_pylon_beacon_deploy'
                      ? { ...e, mainTurretDirectDamageMultiplier: 0.92, relayDamageRatio: relayRatio, relayCooldownSec: relayCd }
                      : e,
                  ),
                },
              }
            : c,
        ),
      });
    expect(
      pinned56Relay(0.5, 0.4).warnings.some(
        (w) => w.includes('[arc_pylon_beacon_deploy]:') && w.includes('1-target effective') && w.includes('ridgebreaker('),
      ),
      '[R49-SYS-3] #56 at 0.92/0.50/0.40s must warn on 1-target effective DPS > 1.25x (ridgebreaker 1.42x)',
    ).toBe(true);
    expect(
      pinned56Relay(0.3, 0.65).warnings.some(
        (w) => w.includes('[arc_pylon_beacon_deploy]:') && w.includes('1-target effective'),
      ),
      '[R49-SYS-3] moderated #56 (0.92/0.30/0.65s) must clear 1-target relay warning',
    ).toBe(false);
    expect(
      pinned56Relay(0.8, 0.25).errors.some(
        (e) => e.includes('[arc_pylon_beacon_deploy]:') && e.includes('1-target effective'),
      ),
      '[R49-SYS-3] extreme #56 1-target effective DPS > 1.65x must hard-error',
    ).toBe(true);

    // 7. [R49-CARDS-2] #33 terminal_pierce_execution 5-hit reachability monitor (pinned without maxStartingPierceLeft)
    const pinned33Reach = (delta: number) =>
      validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS,
        expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
          c.id === 'ballistics-terminal-execution'
            ? {
                ...c,
                draftPolicy: { ...c.draftPolicy, excludedTurrets: ['ashrain', 'cinderlob', 'mawbore'] },
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'terminal_pierce_execution'
                      ? { ...e, initialPierceDelta: delta, maxStartingPierceLeft: undefined }
                      : e,
                  ),
                },
              }
            : c,
        ),
      });
    expect(
      pinned33Reach(-1).warnings.some(
        (w) =>
          w.includes('[terminal_pierce_execution]:') &&
          w.includes('5th+ collinear hit') &&
          w.includes('ridgebreaker') &&
          w.includes('ashlance'),
      ),
      '[R49-CARDS-2] #33 with initialPierceDelta=-1 must warn that 6-pierce turrets require 5th+ collinear hit',
    ).toBe(true);
    expect(
      pinned33Reach(-2).warnings.some(
        (w) => w.includes('[terminal_pierce_execution]:') && w.includes('5th+ collinear hit'),
      ),
      '[R49-CARDS-2] #33 with initialPierceDelta=-2 lowers 6-pierce turrets to 4th hit and clears warning',
    ).toBe(false);

    // 8. [R49-SYS-5 -> Commit 6J R58-SYS-3] #519 Core Slice P wired coldShieldDamageMultiplier in live src/sim/, so > 1 emits 0 unwired warnings + #59+overheat accurate barrier-retention wording
    const wired07Res = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-cold-bore-chamber'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('1.45x', '1.35x'),
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'cold_bore_burst' ? { ...e, coldShieldDamageMultiplier: 1.35 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(wired07Res.errors).toEqual([]);
    expect(
      wired07Res.warnings.some(
        (w) => w.includes('[cold_bore_burst]:') && w.includes('coldShieldDamageMultiplier') && w.includes('src/sim/'),
      ),
      '[R58-SYS-3] coldShieldDamageMultiplier > 1 must emit 0 unwired warnings after #519 Core Slice P wired live src/sim/',
    ).toBe(false);
    expect(
      staged60Validation.warnings.some(
        (w) => w.includes('cross-card weld+overheat:') && w.includes('retains') && w.includes('barrier'),
      ),
      '[R49-SYS-5] weld+overheat warning must accurately state #59 retains barrier across overheat cycles pending Core Slice K',
    ).toBe(true);

    // 9. CODEX parity (Commit 6E Batch 4 + R50-1 Ashencrown/Endless sync)
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).toContain('Commit 6E');
    expect(codex).toContain('BATCH4A1');
    expect(codex).toContain('7.70s');
    expect(codex).toContain('3.0x');
    expect(codex).toContain('#90B-R62');
    expect(codex).toContain('7200');
    expect(codex).toContain('400');
  });

  it('[Commit 6G / #08 Redline Rescue + R52-2 + R53-1/2/3/5] clears live #08 mawbore Redline singularity and closes #56/#33/#47/#31/#51 validator gaps', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const liveCoreRes = validateGameData({ ...cloneBundle(), tunings: FIELD_TUNINGS });
    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });

    // 1. [#08 Redline Rescue] Live chassis-charge-capacitor (0.72 / 1.38 / +1 / 1.85 / 1.42) clears mawbore Redline singularity while preserving anti-stat-bloat & heat-efficiency taxes
    const charge08 = UPGRADE_CARDS.find((c) => c.id === 'chassis-charge-capacitor')!;
    const charge08Eff = charge08.ruleHook.effects.find((e) => e.kind === 'charge_release_cadence')!;
    expect(charge08Eff.kind).toBe('charge_release_cadence');
    if (charge08Eff.kind === 'charge_release_cadence') {
      expect(charge08Eff.fireRateMultiplier * charge08Eff.damageMultiplier).toBeLessThanOrEqual(1.0);
      expect(charge08Eff.damageMultiplier / charge08Eff.heatPerShotMultiplier).toBeLessThanOrEqual(0.98);
      expect(charge08Eff.fireRateMultiplier).toBeCloseTo(0.72, 6);
      expect(charge08Eff.damageMultiplier).toBeCloseTo(1.38, 6);
      expect(charge08Eff.pierceBonus).toBe(1);
      expect(charge08Eff.heatPerShotMultiplier).toBeCloseTo(1.42, 6);
    }
    expect(liveCoreRes.errors).toEqual([]);
    expect(
      liveCoreRes.warnings.some(
        (w) => w.includes('chassis-charge-capacitor') && w.includes('Redline singularity'),
      ),
      '[Commit 6G] live #08 (0.72/1.38/1.42) must clear mawbore Redline singularity warning',
    ).toBe(false);
    expect(charge08.ruleHook.ruleChangeSummary).toContain('72%');
    expect(charge08.ruleHook.ruleChangeSummary).toContain('138%');
    expect(charge08.ruleHook.ruleChangeSummary).toContain('贯穿 +1');
    expect(charge08.ruleHook.ruleChangeSummary).toContain('142%');
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).toContain('0.72x');
    expect(codex).toContain('1.38x');
    expect(codex).toContain('1.42x');

    // 2. [R52-2] #56 arc_pylon_beacon_deploy scales relayDamageRatio by 1/projectileCount (single-pellet global CD trigger on mawbore=5)
    const pinned56Mawbore = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-arc-pylon-beacon'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: [] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'arc_pylon_beacon_deploy'
                    ? { ...e, mainTurretDirectDamageMultiplier: 0.92, relayDamageRatio: 0.5, relayCooldownSec: 0.4 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    const pylonWarn = pinned56Mawbore.warnings.find(
      (w) => w.includes('[arc_pylon_beacon_deploy]:') && w.includes('1-target effective'),
    );
    expect(pylonWarn, '[R52-2] single-projectile ridgebreaker still triggers 1.42x warning').toBeDefined();
    expect(pylonWarn).toContain('ridgebreaker(');
    expect(
      pylonWarn,
      '[R52-2] multi-pellet mawbore (projectileCount=5 -> 0.92 + 0.50/5 = 1.02x) must NOT falsely trigger >1.25x relay warning',
    ).not.toContain('mawbore(');

    // 3. [R53-1 & R53-3] #33 terminal_pierce_execution validates maxStartingPierceLeft [1,4], clears stale 5th-hit false positive on Q10P, and warns on ramp-turret (>=50%) truncation
    for (const badMaxStart of [0, -1, 5, Number.NaN]) {
      const bad33Res = validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS,
        expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
          c.id === 'ballistics-terminal-execution'
            ? {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'terminal_pierce_execution'
                      ? ({ ...e, maxStartingPierceLeft: badMaxStart } as unknown as typeof e)
                      : e,
                  ),
                },
              }
            : c,
        ),
      });
      expect(
        bad33Res.errors.some(
          (e) => e.includes('[terminal_pierce_execution]:') && e.includes('maxStartingPierceLeft'),
        ),
        `[R53-1] invalid maxStartingPierceLeft=${String(badMaxStart)} must hard-error`,
      ).toBe(true);
    }
    const q10p33Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-terminal-execution'
          ? {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: ['ashrain', 'cinderlob', 'mawbore'] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'terminal_pierce_execution'
                    ? { ...e, initialPierceDelta: -1, maxStartingPierceLeft: 2 }
                    : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(q10p33Res.errors).toEqual([]);
    expect(
      q10p33Res.warnings.some(
        (w) => w.includes('[terminal_pierce_execution]:') && w.includes('5th+ collinear hit'),
      ),
      '[R53-1] Q10P maxStartingPierceLeft=2 caps terminal hit to 3rd hit and must NOT emit stale 5th+ collinear hit warning',
    ).toBe(false);
    expect(
      q10p33Res.warnings.some(
        (w) =>
          w.includes('[terminal_pierce_execution]:') &&
          w.includes('truncates ramp') &&
          w.includes('ashlance('),
      ),
      '[R53-3] Q10P maxStartingPierceLeft=2 truncating ashlance 6->3 hits (-50%) must emit ramp-truncation warning',
    ).toBe(true);

    // 4. [R53-3] #47 twin_beam_filament Tier-0 reachability monitor catches cinderlob (1.33s > 1.20s @ THROTTLE_TIERS[0]=0.65)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('[twin_beam_filament]:') &&
          w.includes('Tier-0') &&
          w.includes('cinderlob('),
      ),
      '[R53-3] #47 windowSec=1.20s must warn that cinderlob Tier-0 shot period (1.33s) exceeds windowSec',
    ).toBe(true);

    // 5. [R53-5] #31 casing_bypass_core validates optional heatPerShotMultiplier in [1.0, 1.35]
    for (const badHeatMult of [0.5, 0.99, 1.5, Number.NaN]) {
      const bad31Res = validateGameData({
        ...cloneBundle(),
        tunings: FIELD_TUNINGS,
        expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
          c.id === 'ballistics-casing-bypass'
            ? {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  effects: c.ruleHook.effects.map((e) =>
                    e.kind === 'casing_bypass_core'
                      ? ({ ...e, heatPerShotMultiplier: badHeatMult } as unknown as typeof e)
                      : e,
                  ),
                },
              }
            : c,
        ),
      });
      expect(
        bad31Res.errors.some(
          (e) => e.includes('[casing_bypass_core]:') && e.includes('heatPerShotMultiplier'),
        ),
        `[R53-5] out-of-range #31 heatPerShotMultiplier=${String(badHeatMult)} must hard-error`,
      ).toBe(true);
    }
    const ok31Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-casing-bypass'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'casing_bypass_core' ? { ...e, heatPerShotMultiplier: 1.06 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(ok31Res.errors).toEqual([]);

    // 6. [R53-2] #51 slag_plate_converter + #06 tide_rush_wager clean-clear bypass monitor
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card slag-plate+blood-surge:') &&
          w.includes('survival-slag-plate-converter') &&
          w.includes('tide-blood-surge'),
      ),
      '[R53-2] un-wiped high-cap #51 co-draftable with #06 tide-blood-surge must emit clean-clear bypass warning',
    ).toBe(true);

    // 7. [R54-3] #56 arc_pylon_beacon_deploy uses 60Hz discrete cooldown packing & warns on multi-pellet <1.00x trap
    const live56HighWarn = live60Res.warnings.find(
      (w) => w.includes('[arc_pylon_beacon_deploy]:') && w.includes('1-target effective relay DPS exceeds 1.25x'),
    );
    expect(live56HighWarn, '[R54-3] cinderlob (52t > 39t -> 1.27x) still emits >1.25x warning').toBeDefined();
    expect(live56HighWarn).toContain('cinderlob(');
    expect(
      live56HighWarn,
      '[R54-3] 60Hz discrete packing (ridgebreaker 38t < 39t -> procRate=0.50 -> 1.10x) clears continuous-math 1.25x false positive',
    ).not.toContain('ridgebreaker(');
    const live56TrapWarn = live60Res.warnings.find(
      (w) => w.includes('[arc_pylon_beacon_deploy]:') && w.includes('multi-pellet 1-target relay DPS drops below 1.00x'),
    );
    expect(
      live56TrapWarn,
      '[#658 Slice AC] live #56 on mawbore now uses 2.875x close-range native scatter (>= 1.00x) and clears the pre-AC single-pellet trap warning',
    ).toBeUndefined();
    const nerfed56Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-arc-pylon-beacon'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'arc_pylon_beacon_deploy' ? { ...e, relayDamageRatio: 0.1 } : e,
                ),
              },
            }
          : c,
      ),
    });
    const nerfed56TrapWarn = nerfed56Res.warnings.find(
      (w) => w.includes('[arc_pylon_beacon_deploy]:') && w.includes('multi-pellet 1-target relay DPS drops below 1.00x'),
    );
    expect(
      nerfed56TrapWarn,
      '[R54-3] reduced-relay #56 on multi-pellet mawbore (< 1.00x even with 2.875x scatter) must still emit multi-pellet trap warning',
    ).toBeDefined();
    expect(nerfed56TrapWarn).toContain('mawbore(');

    // 8. [R54-5] #31 casing_bypass_core optional heatPerShotMultiplier (>1) is wired into #24 & #04 overheat-cycle partner checks
    const heatTax31Res = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-overheat-blast'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'overheat_blast' ? { ...e, damage: 232, extraLockSec: 0.55 } : e,
                ),
              },
            }
          : c,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: EXPANSION_UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-casing-bypass'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'casing_bypass_core' ? { ...e, heatPerShotMultiplier: 1.15 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      heatTax31Res.warnings.some(
        (w) => w.includes('cross-card furnace overheat-cycle:') && w.includes('ballistics-casing-bypass('),
      ),
      '[R54-5] #31 heatPerShotMultiplier=1.15 must be aggregated into #24 furnace overheat-cycle checks',
    ).toBe(true);
    expect(
      heatTax31Res.warnings.some(
        (w) => w.includes('cross-card overheat-cycle:') && w.includes('ballistics-casing-bypass('),
      ),
      '[R54-5] #31 heatPerShotMultiplier=1.15 must be aggregated into #04 overheat-cycle checks',
    ).toBe(true);
  });

  it('[Commit 6H / R55-1,4,5,6 + R56-4,5 + #481 Sync] cures cinderlob T1-T9 hollow curve, rescues #13/#19/cooling-fins, aligns #54/#60+#34, and closes #08+#58/#24+#58/#27 guards', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });
    expect(live60Res.errors).toEqual([]);

    // 1. [R55-1] cinderlob calibrated to 90 dmg / 67px blast / 22.5 heat / 20.9 cool / 8.4s lock (preserves fuseSec=0.50, lock>=sprinterTraverseSec 8.06s, core-r72 gross < 1.25*cool & playtest-harness #26/#37 contracts)
    const lob = TURRETS.find((t) => t.id === 'cinderlob')!;
    expect(lob.stats.damage).toBe(90);
    expect(lob.stats.blastRadius).toBe(67);
    expect(lob.stats.heatPerShot).toBe(22.5);
    expect(lob.stats.coolPerSec).toBe(20.9);
    expect(lob.stats.overheatLockSec).toBe(8.4);
    expect(lob.stats.fuseSec).toBe(0.5);
    expect(lob.stats.fireRate * lob.stats.heatPerShot).toBeLessThan(1.25 * lob.stats.coolPerSec);
    expect(lob.strengths[0]).toContain('67px');
    expect(lob.strengths[0]).toContain('90');
    expect(lob.weaknesses[1]).toContain('22.5');
    expect(lob.weaknesses[1]).toContain('20.9');
    expect(lob.weaknesses[1]).toContain('8.40');

    // 2. [R55-5 -> Commit 7N] #13 ablative-plates (0.90 / 8.4s passive > 7.7s T20 barrage + 0.30s/kill -> 4.8s floor) & #19 split-harvest rescued with 1:1 copy sync
    const aegis13 = UPGRADE_CARDS.find((c) => c.id === 'survival-ablative-plates')!;
    const aegis13Eff = aegis13.ruleHook.effects[0]!;
    expect(aegis13Eff.kind).toBe('regenerating_aegis_plate');
    if (aegis13Eff.kind === 'regenerating_aegis_plate') {
      expect(aegis13Eff.maxHpMultiplier).toBeCloseTo(0.9, 6);
      expect(aegis13Eff.rechargeSec).toBeCloseTo(8.4, 6);
      expect(aegis13Eff.rechargeCutOnKillSec).toBeCloseTo(0.3, 6);
      expect(aegis13Eff.minRechargeSec).toBeCloseTo(4.8, 6);
    }
    expect(aegis13.ruleHook.ruleChangeSummary).toContain('8.4');
    expect(aegis13.ruleHook.ruleChangeSummary).toContain('90%');

    // [Commit 6H -> 7M] #19 rescued to extraSplitters=1, +2.0% / +4.0% x 12 (+24% / +48%)
    const split19 = UPGRADE_CARDS.find((c) => c.id === 'tide-split-harvest')!;
    const split19Eff = split19.ruleHook.effects[0]!;
    expect(split19Eff.kind).toBe('splitter_frenzy_harvest');
    if (split19Eff.kind === 'splitter_frenzy_harvest') {
      expect(split19Eff.critChancePerOffspringKill).toBeCloseTo(0.02, 6);
      expect(split19Eff.critMultPerOffspringKill).toBeCloseTo(0.04, 6);
      expect(split19Eff.maxStacksPerTide).toBe(12);
    }
    expect(split19.ruleHook.ruleChangeSummary).toContain('+2.0%');
    expect(split19.ruleHook.ruleChangeSummary).toContain('+4.0%');
    expect(split19.ruleHook.ruleChangeSummary).toContain('12 层');

    // 3. [R56-4] tuning-cooling-fins stays at mathematical 98.2% ceiling (+0.7%/+2, tidereel 37.3s<=38s) & sim.ts:1724 AI score calibrated below rifling/feed-servo
    const fins = FIELD_TUNINGS.find((t) => t.id === 'tuning-cooling-fins')!;
    expect(fins.effect.kind).toBe('cooling_capacity');
    if (fins.effect.kind === 'cooling_capacity') {
      expect(fins.effect.coolRateBonusRatio).toBeCloseTo(0.007, 6);
      expect(fins.effect.heatCapacityBonus).toBe(2);
    }
    expect(fins.summary).toContain('+0.7%');
    expect(fins.summary).toContain('+2');
    const simSrc = readFileSync(resolve(process.cwd(), 'tools/balance/sim.ts'), 'utf8');
    expect(simSrc).toContain('turret.stats.heatPerShot >= 18 || turret.delivery === \'rapid_stream\' ? 0.5 : 0.46');

    // 4. [#481 Sync] #54 threshold-only cancel reachability still catches maxOverheatCancelsPerTide=3 (60+30=90 < 120),
    // and #60+#34 still catches rails shifted inside wing-chew inner chute (195/345)
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCardEffect = (
      cardId: string,
      patch: Record<string, unknown>,
    ): readonly StagedCard[] =>
      stagedBundle.expansionCards.map((c) =>
        c.id === cardId
          ? ({
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) => ({ ...e, ...patch })),
              },
            } as unknown as StagedCard)
          : c,
      );
    const unreach54 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCardEffect('survival-thermal-shield-capacitor', {
        maxOverheatCancelsPerTide: 3,
      }),
    });
    expect(
      unreach54.warnings.some((w) => w.includes('[thermal_shield_capacitor]:') && w.includes('unreachable')),
      '[#481 Sync] #54 maxOverheatCancelsPerTide=3 (60+30=90 < 120) must still emit unreachable warning',
    ).toBe(true);

    const innerChute34 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCardEffect('tide-rail-corridor-protocol', {
        leftRailX: 195,
        rightRailX: 345,
      }),
    });
    expect(
      innerChute34.warnings.some((w) => w.includes('cross-card gravity-barricade+rail-corridor:')),
      '[#481 Sync] #34 rails shifted inside center chute (195/345 inside 188..352) must emit #60+#34 warning',
    ).toBe(true);

    // 5. [R56-5A & R56-5B] #58 thermal_sink_tower_deploy (maxHeatMultiplier=0.85) wired into #08 Redline singularity & #24 overheat-cycle
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card charge+max-heat:') &&
          w.includes('chassis-charge-capacitor') &&
          w.includes('chassis-thermal-sink-tower') &&
          w.includes('mawbore('),
      ),
      '[R56-5A] co-draftable #08 + #58 (maxHeat=85) must flag revived mawbore Redline singularity (T1safe=68.9%<70%)',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card furnace overheat-cycle:') &&
          w.includes('chassis-thermal-sink-tower('),
      ),
      '[R56-5B] co-draftable #24 + #58 (maxHeat=85) must be aggregated into #24 60Hz overheat-cycle checks (ashlance 75.40 > 72)',
    ).toBe(true);

    // 6. [R55-4] #27 kiln_draft_bellows_tide flat burn ratio (>5.0x base/far single-pellet dmg) & #27+#39 crit-cap clash monitors
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('[kiln_draft_bellows_tide]:') &&
          w.includes('flat burn payload') &&
          w.includes('ashrain(') &&
          w.includes('mawbore('),
      ),
      '[R55-4] #27 flat 42x3.0=126 burn must warn >5.0x single-pellet ratio on ashrain & far-range mawbore',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card kiln-draft+cinderlets:') &&
          w.includes('tide-kiln-draft-bellows') &&
          w.includes('ballistics-cluster-cinderlets'),
      ),
      '[R55-4] co-draftable #27 (+0.90 critMult) + #39 (1.28x critCap) must emit crit-cap nullification warning',
    ).toBe(true);

    // 7. [R56-5C / 6G P2] CODEX & BALANCE reflect exact -18.0 T0net & Commit 6H cinderlob/card/tuning copy
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).toContain('-18.0 > -20');
    expect(codex).not.toContain('-16.1');
    expect(codex).toContain('`7.8s`');
    expect(codex).toContain('+4.0%');
    expect(codex).toContain('+48%');
  });

  it('[Commit 6I / R57-SYS-1..4 + #12 Sniper-Horizon Rescue] closes #51+#02/#58+#02/#51+overheat/#25+cooling/#34/#60 guards, rescues #12 Boss-geometry trap, and syncs SSOT copy', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (
      cardId: string,
      patch: (c: StagedCard) => StagedCard,
    ): readonly StagedCard[] => stagedBundle.expansionCards.map((c) => (c.id === cardId ? patch(c) : c));
    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });
    expect(live60Res.errors).toEqual([]);

    // 1. [R57-SYS-1] #51+#02 & #58+#02 zero-tuning/pooled Tier-1 sustain monitors + hard-error + clear paths
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card slag-plate+kill-vent:') &&
          w.includes('survival-slag-plate-converter') &&
          w.includes('chassis-kill-vent') &&
          w.includes('tidereel('),
      ),
      '[R57-SYS-1] live #51 + #02 must emit Tier-1 infinite/long sustain warning on tidereel',
    ).toBe(true);
    const extremeSlagKv = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'survival-slag-plate-converter',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({ ...e, shieldedCoolMultiplier: 1.5 })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      extremeSlagKv.errors.some((e) => e.includes('cross-card slag-plate+kill-vent:')),
      '[R57-SYS-1] extreme #51 + #02 cooling surplus > 6/s must hard-error',
    ).toBe(true);
    const neutralSlagKv = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'survival-slag-plate-converter',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({ ...e, shieldedCoolMultiplier: 1.0 })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      neutralSlagKv.warnings.some((w) => w.includes('cross-card slag-plate+kill-vent:')),
      '[R57-SYS-1] #51 with shieldedCoolMultiplier=1.0 must clear slag-plate+kill-vent warning',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card thermal-sink+kill-vent:') &&
          w.includes('chassis-thermal-sink-tower') &&
          w.includes('chassis-kill-vent') &&
          w.includes('tidereel(') &&
          !w.includes('ashrain('),
      ),
      '[R57-SYS-1 -> R59-SYS-2] live #58 + #02 post-Core Slice Q must warn on tidereel (0-tun Inf) without ghost-warning ashrain (24.8s/32.1s <= 38s)',
    ).toBe(true);
    const extremeSinkKv = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'chassis-thermal-sink-tower',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({ ...e, bonusCoolPerSecPerTower: 6.5 })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      extremeSinkKv.errors.some((e) => e.includes('cross-card thermal-sink+kill-vent:')),
      '[R57-SYS-1] extreme #58 + #02 cooling surplus > 6/s must hard-error',
    ).toBe(true);
    const conflictedSinkKv = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('chassis-thermal-sink-tower', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-kill-vent'],
        },
      })),
    });
    expect(
      conflictedSinkKv.warnings.some((w) => w.includes('cross-card thermal-sink+kill-vent:')),
      '[R57-SYS-1] conflicting #58 with #02 must clear thermal-sink+kill-vent warning',
    ).toBe(false);

    // 2. [R57-SYS-2] #51 + #04/#24 un-wiped overheat barrier monitor (independent of 50%/36 cap + shared-turret gated) & #25 + #51/#58 Tier-3 duty monitor
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card slag-plate+overheat:') &&
          w.includes('survival-slag-plate-converter') &&
          w.includes('chassis-overheat-blast'),
      ),
      '[R57-SYS-2] co-draftable #51 un-wiped barrier + #04 overheat-blast must warn',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card slag-plate+overheat:') &&
          w.includes('survival-slag-plate-converter') &&
          w.includes('chassis-furnace-overpressure'),
      ),
      '[R57-SYS-2] co-draftable #51 un-wiped barrier + #24 furnace-overpressure must warn',
    ).toBe(true);
    const loweredSlagCap = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'survival-slag-plate-converter',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({
                ...e,
                barrierCapMaxHpRatio: 0.5,
                maxBarrierPerTide: 36,
              })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      loweredSlagCap.warnings.some(
        (w) => w.includes('cross-card slag-plate+overheat:') && w.includes('chassis-overheat-blast'),
      ),
      '[R57-SYS-2] lowering #51 cap to 0.50/36 must STILL warn on co-draftable #51 + #04 overheat barrier',
    ).toBe(true);
    const disjointSlagOverheat = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-slag-plate-converter', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          excludedTurrets: ['ridgebreaker', 'ashrain', 'ashlance', 'tidereel'],
        },
      })),
    });
    expect(
      disjointSlagOverheat.warnings.some(
        (w) => w.includes('cross-card slag-plate+overheat:') && w.includes('chassis-overheat-blast'),
      ),
      '[R57-SYS-2] disjoint turrets between #51 and #04 must NOT false-positive on slag-plate+overheat',
    ).toBe(false);
    const conflictedSlagOverheat = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-slag-plate-converter', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [
            ...(c.draftPolicy.conflictsWithCardIds ?? []),
            'chassis-overheat-blast',
            'chassis-furnace-overpressure',
          ],
        },
      })),
    });
    expect(
      conflictedSlagOverheat.warnings.some((w) => w.includes('cross-card slag-plate+overheat:')),
      '[R57-SYS-2] conflicting #51 with #04 and #24 must clear slag-plate+overheat warnings',
    ).toBe(false);
    // [Commit 6I -> Commit 6J R58-SYS-4] Reachable-tier #25 + #51/#58 burst-pause monitor:
    // live #25 (1.45x) stays <= 1.181x on all physically reachable tiers (0 phantom instant-overheat Tier-3 warnings);
    // mutated #25 (1.60x) warns on reachable T3 turrets (tidereel/ashlance), extreme (2.40x/0.05s) hard-errors, neutral #51 / conflicts clear.
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card slag-bleed+cooling:')),
      '[R58-SYS-4] live #25 + #51/#58 must NOT emit phantom Tier-3 instant-overheat warnings on ridgebreaker/cinderlob/mawbore',
    ).toBe(false);
    const hotSlagBleedCooling = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'chassis-slag-bleed-cooler',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({
                ...e,
                ventingCoolMultiplier: 1.6,
                ceasefireCoolMultiplier: 1.6,
              })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      hotSlagBleedCooling.warnings.some(
        (w) =>
          w.includes('cross-card slag-bleed+cooling:') &&
          w.includes('survival-slag-plate-converter') &&
          w.includes('tidereel(') &&
          !w.includes('ridgebreaker('),
      ),
      '[R57-SYS-2 / R58-SYS-4] mutated #25(1.60x) + #51 must warn on reachable T3 tidereel without blaming unreachable T3 ridgebreaker',
    ).toBe(true);
    expect(
      hotSlagBleedCooling.warnings.some(
        (w) =>
          w.includes('cross-card slag-bleed+cooling:') &&
          w.includes('chassis-thermal-sink-tower') &&
          w.includes('ashlance(') &&
          !w.includes('cinderlob('),
      ),
      '[R57-SYS-2 / R58-SYS-4] mutated #25(1.60x) + #58 must warn on reachable T3 ashlance without blaming unreachable T3 cinderlob',
    ).toBe(true);
    const extremeSlagBleedCooling = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'chassis-slag-bleed-cooler',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({
                ...e,
                ventingCoolMultiplier: 2.4,
                ceasefireCoolMultiplier: 2.4,
                ceaseFireDelaySec: 0.05,
              })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      extremeSlagBleedCooling.errors.some((e) => e.includes('cross-card slag-bleed+cooling:')),
      '[R57-SYS-2 / R58-SYS-4] extreme #25(2.40x/0.05s) + #51/#58 reachable burst-pause duty > 1.50x must hard-error',
    ).toBe(true);
    const neutralSlagBleed51 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards.map((c) => {
        if (c.id === 'chassis-slag-bleed-cooler') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({
                ...e,
                ventingCoolMultiplier: 1.6,
                ceasefireCoolMultiplier: 1.6,
              })),
            },
          } as unknown as StagedCard;
        }
        if (c.id === 'survival-slag-plate-converter') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({ ...e, shieldedCoolMultiplier: 1.0 })),
            },
          } as unknown as StagedCard;
        }
        return c;
      }),
    });
    expect(
      neutralSlagBleed51.warnings.some(
        (w) => w.includes('cross-card slag-bleed+cooling:') && w.includes('survival-slag-plate-converter'),
      ),
      '[R57-SYS-2] #51 with shieldedCoolMultiplier=1.0 must clear #25(1.60x) + #51 slag-bleed+cooling warning',
    ).toBe(false);
    const conflictedSlagBleed = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('chassis-slag-bleed-cooler', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [
            ...(c.draftPolicy.conflictsWithCardIds ?? []),
            'survival-slag-plate-converter',
            'chassis-thermal-sink-tower',
          ],
        },
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) => ({
            ...e,
            ventingCoolMultiplier: 1.6,
            ceasefireCoolMultiplier: 1.6,
          })),
        },
      }) as unknown as StagedCard),
    });
    expect(
      conflictedSlagBleed.warnings.some((w) => w.includes('cross-card slag-bleed+cooling:')),
      '[R57-SYS-2] conflicting #25(1.60x) with #51 and #58 must clear slag-bleed+cooling warnings',
    ).toBe(false);

    // 3. [R57-CARDS-1] Downside-adequacy monitors on #34 narrow rails & #60 full-width slow+blast barricades (+ boundary clears)
    expect(
      live60Res.warnings.some(
        (w) => w.includes('[rail_corridor_protocol_tide]:') && w.includes('underpriced'),
      ),
      '[R57-CARDS-1] #34 24px rails with only 12% conditional DR must emit downside-adequacy warning',
    ).toBe(true);
    const pricedRail34 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'tide-rail-corridor-protocol',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({ ...e, mutualDamageReduction: 0.18 })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      pricedRail34.warnings.some(
        (w) => w.includes('[rail_corridor_protocol_tide]:') && w.includes('underpriced'),
      ),
      '[R57-CARDS-1] raising #34 mutualDamageReduction to 0.18 must clear downside-adequacy warning',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) => w.includes('[gravity_barricade_rig]:') && w.includes('underpriced'),
      ),
      '[R57-CARDS-1] #60 full-width slow + 125 blast at +4% vitality must emit downside-adequacy warning',
    ).toBe(true);
    const pricedBarricade60 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'tide-gravity-barricade-rig',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({ ...e, enemyVitalityMultiplier: 1.08 })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      pricedBarricade60.warnings.some(
        (w) => w.includes('[gravity_barricade_rig]:') && w.includes('underpriced'),
      ),
      '[R57-CARDS-1] raising #60 enemyVitalityMultiplier to 1.08 must clear downside-adequacy warning',
    ).toBe(false);

    // 4. [R57-SYS-3] #12 sniper-horizon calibrated to 650/1.16/+14%/300/0.76 (shrinks <300 Boss P2 standoff trap while keeping 2D EV <= 1.08 & playtest/batch2 SSOT parity)
    const sniper12 = UPGRADE_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')!;
    const sniper12Eff = sniper12.ruleHook.effects[0]!;
    expect(sniper12Eff.kind).toBe('long_range_acceleration');
    if (sniper12Eff.kind === 'long_range_acceleration') {
      expect(sniper12Eff.farThreshold).toBe(650);
      expect(sniper12Eff.farDamageMultiplier).toBeCloseTo(1.16, 6);
      expect(sniper12Eff.farCritChanceBonus).toBeCloseTo(0.14, 6);
      expect(sniper12Eff.nearThreshold).toBe(300);
      expect(sniper12Eff.nearDamageMultiplier).toBeCloseTo(0.76, 6);
    }
    expect(sniper12.ruleHook.ruleChangeSummary).toContain('116%');
    expect(sniper12.ruleHook.ruleChangeSummary).toContain('300');
    expect(sniper12.ruleHook.ruleChangeSummary).toContain('76%');

    // 5. [R57-SYS-4] SSOT doc & comment sync + behavioral proof that omitted #25 vent cooling defaults to 1.45x (not 1.85x)
    const omittedVent25 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'chassis-slag-bleed-cooler',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => {
                const copy = { ...(e as unknown as Record<string, unknown>) };
                delete copy.ventingCoolMultiplier;
                delete copy.ceasefireCoolMultiplier;
                return copy;
              }),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      omittedVent25.warnings.some((w) => w.includes('[slag_bleed_heat_band]:') && w.includes('burst-pause')),
      '[R57-SYS-4] omitting #25 vent cooling must default to 1.45x (0 solo burst-pause warnings; 1.85x would warn)',
    ).toBe(false);
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).toContain('1.45×');
    expect(codex).not.toContain('1.85× 停火');
    expect(codex).toContain('11 张状态源卡');
    expect(codex).not.toContain('8 张状态源卡');
    expect(codex).toContain('< 300');
    const draftSrc = readFileSync(resolve(process.cwd(), 'src/data/draft.ts'), 'utf8');
    expect(draftSrc).toContain('#27/#28/#36/#42/#46/#47/#57/#60');
    const simSrc = readFileSync(resolve(process.cwd(), 'tools/balance/sim.ts'), 'utf8');
    expect(simSrc).toContain('67px+14px');
    const valSrc = readFileSync(resolve(process.cwd(), 'tools/balance/validate.ts'), 'utf8');
    expect(valSrc).not.toContain('ceasefire 1.85x');
  });

  it('[Commit 6J / R58-SYS-1..4] guards solo #58 & #58+heat-tax Redline singularities, #22+#54 overheat buyout bypass, removes stale #07 unwired warn, and fixes #25 reachable-tier math', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (
      cardId: string,
      patch: (c: StagedCard) => StagedCard,
    ): readonly StagedCard[] => stagedBundle.expansionCards.map((c) => (c.id === cardId ? patch(c) : c));
    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });
    expect(live60Res.errors).toEqual([]);

    // 1. [R58-SYS-1] Solo #58 (maxHeat=85) Redline singularity on cinderlob + #58 + heat-tax partners (#55/#37)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('expansionCard[chassis-thermal-sink-tower][thermal_sink_tower_deploy]:') &&
          w.includes('Redline singularity') &&
          w.includes('cinderlob('),
      ),
      '[R58-SYS-1] solo #58 (maxHeat=85) must warn on cinderlob discrete heat-chunk Redline singularity',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card heat-tax+max-heat:') &&
          w.includes('chassis-shoulder-autocannon') &&
          w.includes('chassis-thermal-sink-tower') &&
          w.includes('cinderlob('),
      ),
      '[R58-SYS-1] #58 + #55 shoulder-autocannon (1.08x heat) must warn on cinderlob Redline singularity',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card heat-tax+max-heat:') &&
          w.includes('ballistics-scorch-fuel-air') &&
          w.includes('chassis-thermal-sink-tower') &&
          w.includes('cinderlob('),
      ),
      '[R58-SYS-1] #58 + #37 scorch-fuel-air (1.05x heat) must warn on cinderlob Redline singularity',
    ).toBe(true);
    const exclCinder58 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('chassis-thermal-sink-tower', (c) => ({
        ...c,
        draftPolicy: { ...c.draftPolicy, excludedTurrets: ['cinderlob'] },
      })),
    });
    expect(
      exclCinder58.warnings.some(
        (w) =>
          (w.includes('[thermal_sink_tower_deploy]:') && w.includes('Redline singularity')) ||
          w.includes('cross-card heat-tax+max-heat:'),
      ),
      '[R58-SYS-1] excluding cinderlob on #58 must clear solo and #55/#37 heat-tax Redline singularity warnings',
    ).toBe(false);
    const raisedHeat58 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'chassis-thermal-sink-tower',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({ ...e, maxHeatMultiplier: 0.88 })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      raisedHeat58.warnings.some(
        (w) => w.includes('[thermal_sink_tower_deploy]:') && w.includes('Redline singularity'),
      ),
      '[R58-SYS-1] raising #58 maxHeatMultiplier to 0.88 must clear solo cinderlob Redline singularity warning',
    ).toBe(false);

    // 2. [R58-SYS-2] Co-draftable #22 redline-governor + #54 thermal-shield-capacitor forced-overheat buyout bypass
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card redline-gov+thermal-shield:') &&
          w.includes('chassis-redline-governor') &&
          w.includes('survival-thermal-shield-capacitor'),
      ),
      '[R58-SYS-2] co-draftable #22 + #54 must warn on 90% forced-overheat buyout bypass',
    ).toBe(true);
    const conflicted22x54 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-thermal-shield-capacitor', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-redline-governor'],
        },
      })),
    });
    expect(
      conflicted22x54.warnings.some((w) => w.includes('cross-card redline-gov+thermal-shield:')),
      '[R58-SYS-2] conflicting #54 with #22 must clear redline-gov+thermal-shield warning',
    ).toBe(false);
    const disjoint22x54 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-thermal-shield-capacitor', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          excludedTurrets: ['ashrain', 'ashlance', 'tidereel'],
        },
      })),
    });
    expect(
      disjoint22x54.warnings.some((w) => w.includes('cross-card redline-gov+thermal-shield:')),
      '[R58-SYS-2] disjoint eligible turrets between #54 and #22 must clear redline-gov+thermal-shield warning',
    ).toBe(false);

    // 3. [R58-SYS-3] #07 coldShieldDamageMultiplier=1.45 produces 0 unwired warnings after #519 Core Slice P
    const live07WithShield = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-cold-bore-chamber'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'cold_bore_burst' ? { ...e, coldShieldDamageMultiplier: 1.45 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(live07WithShield.errors).toEqual([]);
    expect(
      live07WithShield.warnings.some((w) => w.includes('coldShieldDamageMultiplier')),
      '[R58-SYS-3] coldShieldDamageMultiplier=1.45 must produce 0 stale unwired warnings',
    ).toBe(false);
  });

  it('[Commit 6K / R59-SYS-1..4] guards #22+#58 Redline collapse, #51+#17 full-HP barrier snowball, removes post-Slice-Q ghost ashrain warn, and syncs cooling-fins copy', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (
      cardId: string,
      patch: (c: StagedCard) => StagedCard,
    ): readonly StagedCard[] => stagedBundle.expansionCards.map((c) => (c.id === cardId ? patch(c) : c));
    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });
    expect(live60Res.errors).toEqual([]);

    // 1. [R59-SYS-1] Co-draftable #22 redline-governor + #58 thermal-sink-tower Redline compression & zeroed cooling trap
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card redline-gov+max-heat:') &&
          w.includes('chassis-redline-governor') &&
          w.includes('chassis-thermal-sink-tower') &&
          w.includes('tidereel(') &&
          w.includes('ashlance(') &&
          !w.includes('ashrain('),
      ),
      '[R59-SYS-1] live #22 + #58 must warn on tidereel (T1=5.3%,T3=0.0%) & ashlance (T1=7.6%,T3=0.0%) Redline collapse without flagging ashrain',
    ).toBe(true);
    const conflicted22x58 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('chassis-thermal-sink-tower', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-redline-governor'],
        },
      })),
    });
    expect(
      conflicted22x58.warnings.some((w) => w.includes('cross-card redline-gov+max-heat:')),
      '[R59-SYS-1] conflicting #58 with #22 must clear redline-gov+max-heat warning',
    ).toBe(false);
    const disjoint22x58 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('chassis-thermal-sink-tower', (c) => ({
        ...c,
        draftPolicy: { ...c.draftPolicy, excludedTurrets: ['tidereel', 'ashlance'] },
      })),
    });
    expect(
      disjoint22x58.warnings.some((w) => w.includes('cross-card redline-gov+max-heat:')),
      '[R59-SYS-1] excluding tidereel & ashlance on #58 must clear redline-gov+max-heat warning (ashrain stays T1=16.5%/T3=13.4% safe)',
    ).toBe(false);

    // 2. [R59-SYS-2] Post-Core Slice Q #58+#02 uses live scaled cooling only (clears ghost ashrain warn; surplus > +6/s uses scaledCool0)
    const sinkKvWarn = live60Res.warnings.find((w) => w.includes('cross-card thermal-sink+kill-vent:')) ?? '';
    expect(sinkKvWarn).toContain('tidereel(');
    expect(sinkKvWarn).toContain('mawbore(');
    expect(sinkKvWarn).toContain('cinderlob(');
    expect(
      sinkKvWarn.includes('ashrain('),
      '[R59-SYS-2] post-Core Slice Q #58+#02 must NOT ghost-warn ashrain (live 24.8s/32.1s <= 38s)',
    ).toBe(false);
    // Borderline tower rate (5.0/s -> peak 7.5/s): unscaled surplus = +7.48/s (> 6), scaled surplus = +4.93/s (<= 6) -> must NOT hard-error post-Slice Q
    const borderlineSinkKv = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'chassis-thermal-sink-tower',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({ ...e, bonusCoolPerSecPerTower: 5.0 })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      borderlineSinkKv.errors.some((e) => e.includes('cross-card thermal-sink+kill-vent:')),
      '[R59-SYS-2] bonusCool=5.0 (scaled surplus +4.93/s <= 6 vs deleted unscaled +7.48/s) must NOT false hard-error post-Slice Q',
    ).toBe(false);

    // 3. [R59-SYS-4] Co-draftable #51 slag-plate + #17 armor-salvage full-HP +39.6/tide barrier snowball monitor
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card slag-plate+salvage:') &&
          w.includes('survival-slag-plate-converter') &&
          w.includes('tide-armor-salvage-bounty') &&
          w.includes('+21.6') &&
          w.includes('+39.6'),
      ),
      '[R59-SYS-4] live #51 + #17 must emit full-HP +21.6/+39.6 un-wiped barrier/tide snowball warning',
    ).toBe(true);
    const conflicted51x17 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-slag-plate-converter', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'tide-armor-salvage-bounty'],
        },
      })),
    });
    expect(
      conflicted51x17.warnings.some((w) => w.includes('cross-card slag-plate+salvage:')),
      '[R59-SYS-4] conflicting #51 with #17 must clear slag-plate+salvage warning',
    ).toBe(false);
    const lowRatio51x17 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'survival-slag-plate-converter',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({
                ...e,
                conversionMultiplier: 1.0,
                barrierCapMaxHpRatio: 0.4,
                maxBarrierPerTide: 20,
              })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      lowRatio51x17.warnings.some((w) => w.includes('cross-card slag-plate+salvage:')),
      '[R59-SYS-4] lowering #51 conversion/cap below threshold (+22 < 36 and cap 40% < 50%) must clear slag-plate+salvage warning',
    ).toBe(false);

    // 4. [R59-SYS-3] tuning-cooling-fins & CODEX copy disclose maxHeatMultiplier scaling (matching #526 Core Slice Q)
    const fins = FIELD_TUNINGS.find((t) => t.id === 'tuning-cooling-fins')!;
    expect(fins.summary).toContain('受热容倍率影响');
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).toContain('受热容倍率影响');
    expect(codex).toContain('#526 Slice Q');
  });

  it('[Commit 6L / R134-5 + #07 coldShieldDamageMultiplier + R60-1/2/3 + 6K P2-2] activates #07 1.45x anti-shield with copy-parity guard, folds #58 tower cooling & slow-cadence partners into Redline singularity, caps #51+#17 salvage branch, and closes R60-1/2/3', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (id: string, fn: (c: StagedCard) => StagedCard): readonly StagedCard[] =>
      stagedBundle.expansionCards.map((c) => (c.id === id ? fn(c) : c));

    // 1. Live #07 cold_bore_burst activates coldShieldDamageMultiplier=1.45 with 1:1 copy + CODEX parity
    const cold07 = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    const coldEff = cold07.ruleHook.effects.find((e) => e.kind === 'cold_bore_burst')!;
    expect(coldEff.kind === 'cold_bore_burst' ? coldEff.coldShieldDamageMultiplier : undefined).toBe(1.45);
    expect(cold07.ruleHook.ruleChangeSummary).toContain('1.45x');
    expect(cold07.ruleHook.ruleChangeSummary).toContain('护盾');
    const codex = readFileSync(resolve(process.cwd(), 'docs/CODEX.md'), 'utf8');
    expect(codex).toContain('1.45x');

    // Copy-drift guard: mutating coldShieldDamageMultiplier=1.45 without matching copy in ruleChangeSummary must hard-error
    const driftedCold = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-cold-bore-chamber'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary:
                  '热量不超过 28% 时开火伤害提升至 149%、额外获得 +35% 破甲；被动散热降至 92%，高于 48% 跌至 73%。',
              },
            }
          : c,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });
    expect(
      driftedCold.errors.some((e) => e.includes('[cold_bore_burst]') && e.includes('coldShieldDamageMultiplier')),
      '[Commit 6L] omitting active coldShieldDamageMultiplier from #07 ruleChangeSummary must hard-error',
    ).toBe(true);

    // 2. [R134-5] #58 Redline singularity must fold active tower flat cooling (+1.8/s) AND trigger on pure fireRateMultiplier < 1 partners
    const slowPartnerCard: StagedCard = {
      ...(stagedBundle.expansionCards.find((c) => c.id === 'chassis-shoulder-autocannon')!),
      id: 'chassis-test-slow-cadence',
      name: '合成低频炮膛',
      draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 6 },
      ruleHook: {
        targetRule: 'fire_cadence',
        trigger: 'on_fire',
        ruleChangeSummary: '合成低频炮膛：射速降至 80%，单发无额外产热税。',
        playstyleShift: '测试纯降射速搭档叠加散热导炉桩时的离散红线奇点。',
        tradeoffSummary: '射速降至 80% 拉长 T0 冷却窗口。',
        effects: [{ kind: 'shoulder_autocannon_pair', mainTurretFireRateMultiplier: 0.8, mainTurretHeatMultiplier: 1.0 }],
      },
    } as unknown as StagedCard;
    const slowPartnerRes = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: [...stagedBundle.expansionCards, slowPartnerCard],
    });
    expect(
      slowPartnerRes.warnings.some(
        (w) =>
          w.includes('cross-card heat-tax+max-heat:') &&
          w.includes('chassis-test-slow-cadence') &&
          w.includes('chassis-thermal-sink-tower') &&
          w.includes('cinderlob('),
      ),
      '[R134-5] pure fireRateMultiplier=0.80 partner (heatMult=1.0) + #58 must emit heat-tax+max-heat singularity warning',
    ).toBe(true);

    // Active #58 tower flat cooling (+1.8/s) pushes borderline turret (cinderlob cool=19.5 -> noTower T0net=-18.5% > -20%, withTower T0net=-21.3% < -20%) over threshold
    const borderlineTurrets = TURRETS.map((t) =>
      t.id === 'cinderlob' ? { ...t, stats: { ...t.stats, coolPerSec: 19.5 } } : t,
    );
    const towerCoolRes = validateGameData({
      ...cloneBundle(),
      turrets: borderlineTurrets,
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });
    expect(
      towerCoolRes.warnings.some(
        (w) =>
          w.includes('expansionCard[chassis-thermal-sink-tower][thermal_sink_tower_deploy]:') &&
          w.includes('Redline singularity') &&
          w.includes('cinderlob('),
      ),
      '[R134-5] #58 active tower cooling (+1.8/s) must push borderline cool=19.5 cinderlob T0net from -18.5% to -21.3% (< -20%) and warn',
    ).toBe(true);

    // 3. [Commit 6K P2-2] #51 + #17 second branch must respect maxBarrierPerTide cap (low maxBarrierPerTide=12 + capRatio=0.75 must NOT false-warn)
    const lowCap51x17 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'survival-slag-plate-converter',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({
                ...e,
                maxBarrierPerTide: 12,
                barrierCapMaxHpRatio: 0.75,
              })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      lowCap51x17.warnings.some((w) => w.includes('cross-card slag-plate+salvage:')),
      '[6K P2-2] #51 maxBarrierPerTide=12 caps effective combat barrier to 12 (< 18) and must NOT false-warn slag-plate+salvage',
    ).toBe(false);

    // 4. [R60-1] #03 redline-adrenaline & #16 emergency-purge-shield copy + CODEX disclose barrier counting toward #03 effective HP
    const card03 = UPGRADE_CARDS.find((c) => c.id === 'survival-redline-adrenaline')!;
    const card16 = UPGRADE_CARDS.find((c) => c.id === 'survival-emergency-purge-shield')!;
    expect(card03.ruleHook.ruleChangeSummary).toContain('护罩');
    expect(card16.ruleHook.ruleChangeSummary).toContain('濒死狂振');
    expect(codex).toContain('临时护罩计入濒死狂振有效生命');

    // 5. [R60-2] Co-draftable #51 slag-plate + #14 hold-fire field repair (+32.4 combat + +12.6 tide-clear = +45.0 un-wiped barrier/tide) monitor
    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card slag-plate+field-repair:') &&
          w.includes('survival-slag-plate-converter') &&
          w.includes('survival-recoil-bulwark') &&
          w.includes('+32.4') &&
          w.includes('+45.0'),
      ),
      '[R60-2] live #51 + #14 must emit +32.4 combat / +45.0 un-wiped barrier/tide snowball warning',
    ).toBe(true);
    const conflicted51x14 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-slag-plate-converter', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'survival-recoil-bulwark'],
        },
      })),
    });
    expect(
      conflicted51x14.warnings.some((w) => w.includes('cross-card slag-plate+field-repair:')),
      '[R60-2] conflicting #51 with #14 must clear slag-plate+field-repair warning',
    ).toBe(false);
    const lowCap51x14 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'survival-slag-plate-converter',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({
                ...e,
                maxBarrierPerTide: 12,
                barrierCapMaxHpRatio: 0.75,
              })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      lowCap51x14.warnings.some((w) => w.includes('cross-card slag-plate+field-repair:')),
      '[R60-2] #51 maxBarrierPerTide=12 caps effective combat barrier to 12 (< 18) and must NOT false-warn slag-plate+field-repair',
    ).toBe(false);

    // 6. [R60-3] Co-draftable #54 thermal-shield-capacitor + #06 blood-surge (T1 30 start + 30 regen, 60 cap) monitor
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card thermal-shield+blood-surge:') &&
          w.includes('survival-thermal-shield-capacitor') &&
          w.includes('tide-blood-surge') &&
          w.includes('60'),
      ),
      '[R60-3] live #54 + #06 must emit T1 30+30 / cap 60 free-wager overclock warning',
    ).toBe(true);
    const conflicted54x06 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-thermal-shield-capacitor', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'tide-blood-surge'],
        },
      })),
    });
    expect(
      conflicted54x06.warnings.some((w) => w.includes('cross-card thermal-shield+blood-surge:')),
      '[R60-3] conflicting #54 with #06 must clear thermal-shield+blood-surge warning',
    ).toBe(false);
    const lowCap54x06 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard(
        'survival-thermal-shield-capacitor',
        (c) =>
          ({
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) => ({
                ...e,
                tideStartShield: 16,
                maxBarrierRegenPerTide: 16,
                shieldCap: 32,
                cancelOverheatThreshold: 24,
              })),
            },
          }) as unknown as StagedCard,
      ),
    });
    expect(
      lowCap54x06.warnings.some((w) => w.includes('cross-card thermal-shield+blood-surge:')),
      '[R60-3] lowering #54 shieldCap=32 & start+regen=32 (both <= 36) must clear thermal-shield+blood-surge warning',
    ).toBe(false);
  });

  it('[Commit 6M / R61-1..4 + 6L P2] guards #40+#07 inversion/#40 solo/#40+#17 cascade, #51+#53 1-HP immortality, #07+#58/#24 traps, #54+#02 lock-cut hijack & Unicode × copy parity', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (id: string, fn: (c: StagedCard) => StagedCard): readonly StagedCard[] =>
      stagedBundle.expansionCards.map((c) => (c.id === id ? fn(c) : c));

    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });
    expect(live60Res.errors).toEqual([]);

    // 1. [R61-1] #40 shatter-breach-charge solo near-free tax (>0.88), #40+#07 downside inversion (0.94*1.45=1.363 > 1), and #40+#17 cascade
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('expansionCard[ballistics-shatter-breach-charge][shatter_breach_charge]:') &&
          w.includes('0.94x > 0.88x'),
      ),
      '[R61-1] live #40 shieldDamageEfficiencyMultiplier=0.94 (>0.88) must emit near-free solo tax warning',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card shatter-breach+cold-bore:') &&
          w.includes('ballistics-shatter-breach-charge') &&
          w.includes('chassis-cold-bore-chamber') &&
          w.includes('1.363x'),
      ),
      '[R61-1] live #40 (0.94x) + #07 (1.45x) must emit 1.363x shield-tax inversion warning',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card shatter-breach+salvage:') &&
          w.includes('ballistics-shatter-breach-charge') &&
          w.includes('tide-armor-salvage-bounty'),
      ),
      '[R61-1] live #40 + #17 must emit secondary shield-break cascade warning',
    ).toBe(true);
    const tightened40 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('ballistics-shatter-breach-charge', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [
            ...(c.draftPolicy.conflictsWithCardIds ?? []),
            'chassis-cold-bore-chamber',
            'tide-armor-salvage-bounty',
          ],
        },
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) => ({ ...e, shieldDamageEfficiencyMultiplier: 0.84 })),
        },
      }) as unknown as StagedCard),
    });
    expect(
      tightened40.warnings.some(
        (w) =>
          w.includes('shatter_breach_charge]:') ||
          w.includes('cross-card shatter-breach+cold-bore:') ||
          w.includes('cross-card shatter-breach+salvage:'),
      ),
      '[R61-1] tightening #40 to 0.84x and conflicting with #07 & #17 must clear all 3 R61-1 warnings',
    ).toBe(false);

    // 2. [R61-2] #51 slag-plate-converter + #53 emergency-bulkhead permanent 1-HP immortality loop
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card slag-plate+bulkhead:') &&
          w.includes('survival-slag-plate-converter') &&
          w.includes('survival-emergency-bulkhead'),
      ),
      '[R61-2] live co-draftable #51 + #53 must emit 1-HP immortality loop warning',
    ).toBe(true);
    const conflicted51x53 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-slag-plate-converter', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'survival-emergency-bulkhead'],
        },
      })),
    });
    expect(
      conflicted51x53.warnings.some((w) => w.includes('cross-card slag-plate+bulkhead:')),
      '[R61-2] conflicting #51 with #53 must clear slag-plate+bulkhead warning',
    ).toBe(false);

    // 3. [R61-3] #07 cold-bore + #58 thermal-sink (72% > 48% dead trap) & #07 + #24 furnace (25% <= 28% unlock super-shot)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card cold-bore+thermal-sink:') &&
          w.includes('chassis-cold-bore-chamber') &&
          w.includes('chassis-thermal-sink-tower'),
      ),
      '[R61-3] live co-draftable #07 + #58 (deploy>=72% > hot>48%) must emit un-triggerable maxHeat trap warning',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card cold-bore+furnace:') &&
          w.includes('chassis-cold-bore-chamber') &&
          w.includes('chassis-furnace-overpressure'),
      ),
      '[R61-3] live co-draftable #07 + #24 (25% unlock <= 28% cold) must emit thermal-curve contradiction warning',
    ).toBe(true);
    const conflicted07Exp = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards.map((c) =>
        c.id === 'chassis-thermal-sink-tower' || c.id === 'chassis-furnace-overpressure'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-cold-bore-chamber'],
              },
            }
          : c,
      ),
    });
    expect(
      conflicted07Exp.warnings.some(
        (w) => w.includes('cross-card cold-bore+thermal-sink:') || w.includes('cross-card cold-bore+furnace:'),
      ),
      '[R61-3] conflicting #58 and #24 with #07 must clear both cold-bore cross-card warnings',
    ).toBe(false);

    // 4. [R61-4] #54 thermal-shield partial buyout hijacking #02 kill-vent shared overheatCycleLockCutUsedSec
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card thermal-shield+kill-vent:') &&
          w.includes('survival-thermal-shield-capacitor') &&
          w.includes('chassis-kill-vent') &&
          w.includes('tidereel('),
      ),
      '[R61-4] live co-draftable #54 + #02 must emit shared overheatCycleLockCutUsedSec hijack warning citing tidereel',
    ).toBe(true);
    const conflicted54x02 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-thermal-shield-capacitor', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-kill-vent'],
        },
      })),
    });
    expect(
      conflicted54x02.warnings.some((w) => w.includes('cross-card thermal-shield+kill-vent:')),
      '[R61-4] conflicting #54 with #02 must clear thermal-shield+kill-vent warning',
    ).toBe(false);

    // 5. [Commit 6L P2-4] #07 copy-parity guard also accepts Unicode × (e.g., '1.45×')
    const unicodeCold = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-cold-bore-chamber'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('1.45x', '1.45×'),
              },
            }
          : c,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });
    expect(unicodeCold.errors).toEqual([]);
  });

  it('[Commit 6M / R62-1..5] guards #07 visual-meta detailSummary parity, #49/#59+#06 T1 wager shields, #27+#33 terminal-crit nuke, #38+#47 spatial clash, and #54+#02 post-cancel full-cap buyout', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (id: string, mutate: (c: StagedCard) => StagedCard): readonly StagedCard[] =>
      stagedBundle.expansionCards.map((c) => (c.id === id ? mutate(c) : c));

    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });
    expect(live60Res.ok).toBe(true);

    // 1. [R62-1] #07 active coldShieldDamageMultiplier (1.45x) missing from cardVisualMeta.detailSummary emits UI-mismatch warning
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('card[chassis-cold-bore-chamber][cold_bore_burst]:') &&
          w.includes('cardVisualMeta.detailSummary'),
      ),
      '[R62-1] live #07 visual meta omits 1.45x shield wording and must emit detailSummary mismatch warning',
    ).toBe(true);
    const fixedMeta07 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'chassis-cold-bore-chamber': {
          ...CARD_VISUAL_META_BY_ID['chassis-cold-bore-chamber']!,
          detailSummary: `${CARD_VISUAL_META_BY_ID['chassis-cold-bore-chamber']!.detailSummary} · 破盾 1.45×`,
        },
      },
    });
    expect(
      fixedMeta07.warnings.some(
        (w) =>
          w.includes('card[chassis-cold-bore-chamber][cold_bore_burst]:') &&
          w.includes('cardVisualMeta.detailSummary omits active coldShieldDamageMultiplier'),
      ),
      '[R62-1] adding 1.45× shield wording to #07 detailSummary must clear coldShieldDamageMultiplier mismatch warning',
    ).toBe(false);

    // 2. [R62-2] #49 aegis_shield_discharge (14+36=50/tide > 36) & #59 weld_drone_bay (un-wiped 24 barrier + 6/6 crit inversion) + #06 tide_rush_wager
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card aegis-discharge+blood-surge:') &&
          w.includes('survival-aegis-discharge') &&
          w.includes('tide-blood-surge'),
      ),
      '[R62-2] live co-draftable #49 + #06 (50/tide shield > 36) must emit blood-surge wager-cushion warning',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card weld-drone+blood-surge:') &&
          w.includes('survival-weld-drone-bay') &&
          w.includes('tide-blood-surge') &&
          w.includes('ridgebreaker('),
      ),
      '[R62-2] live co-draftable #59 + #06 (un-wiped barrier + 6/6 zero-crit inversion) must emit blood-surge warning',
    ).toBe(true);
    const conflicted49x59 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: (stagedBundle.expansionCards ?? []).map((c) =>
        c.id === 'survival-aegis-discharge' || c.id === 'survival-weld-drone-bay'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'tide-blood-surge'],
              },
            }
          : c,
      ),
    });
    expect(
      conflicted49x59.warnings.some(
        (w) =>
          w.includes('cross-card aegis-discharge+blood-surge:') ||
          w.includes('cross-card weld-drone+blood-surge:'),
      ),
      '[R62-2] conflicting #49 and #59 with #06 must clear both blood-surge shield warnings',
    ).toBe(false);

    // 3. [R62-3] #27 kiln_draft_bellows_tide (+0.90 critMult) + #33 terminal_pierce_execution (135% guaranteed crit) Redline single-hit nuke (>4.5x)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card kiln-draft+terminal-execution:') &&
          w.includes('tide-kiln-draft-bellows') &&
          w.includes('ballistics-terminal-execution') &&
          w.includes('ashlance(') &&
          w.includes('tidereel('),
      ),
      '[R62-3] live co-draftable #27 + #33 must emit guaranteed-crit Redline nuke warning citing ashlance and tidereel',
    ).toBe(true);
    const conflicted27x33 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('tide-kiln-draft-bellows', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-terminal-execution'],
        },
      })),
    });
    expect(
      conflicted27x33.warnings.some((w) => w.includes('cross-card kiln-draft+terminal-execution:')),
      '[R62-3] conflicting #27 with #33 must clear kiln-draft+terminal-execution warning',
    ).toBe(false);

    // 4. [R62-4] #38 resonance_crater_anchor (offAnchor < 1) + #47 twin_beam_filament (sameSpot < 1) opposing spatial lock-out trap
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card resonance-crater+twin-beam:') &&
          w.includes('ballistics-resonance-crater') &&
          w.includes('chassis-twin-beam-filament') &&
          w.includes('ridgebreaker'),
      ),
      '[R62-4] live co-draftable #38 + #47 must emit opposing spatial-aim penalty trap warning',
    ).toBe(true);
    const conflicted38x47 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('chassis-twin-beam-filament', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-resonance-crater'],
        },
      })),
    });
    expect(
      conflicted38x47.warnings.some((w) => w.includes('cross-card resonance-crater+twin-beam:')),
      '[R62-4] conflicting #47 with #38 must clear resonance-crater+twin-beam warning',
    ).toBe(false);

    // 5. [R62-5] #54 + #02 post-cancel full shieldCap (60 * 0.035 = 2.10s) hijack covers 5 of 6 eligible turrets (>=50%) incl. cinderlob(50%) & ashlance(100%)
    const hijackWarn = live60Res.warnings.find((w) => w.includes('cross-card thermal-shield+kill-vent:'));
    expect(hijackWarn, '[R62-5] thermal-shield+kill-vent warning must exist').toBeDefined();
    expect(hijackWarn).toContain('tidereel(100%)');
    expect(hijackWarn).toContain('ashlance(100%)');
    expect(hijackWarn).toContain('ridgebreaker(95%)');
    expect(hijackWarn).toContain('ashrain(81%)');
    expect(hijackWarn).toContain('cinderlob(50%)');
  });

  it('[Commit 6N / R63-1,2,3,5,6 + #569 Slice V] enforces #18 narrow-choke rescue & copy parity, #46 dead zero-shred + #09+#46/#31 suppression, MAX_DEPLOYABLES SSOT highway cap, #27+#45 burn contagion nuke, and #29 bankshot break-even floor', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (id: string, mutate: (c: StagedCard) => StagedCard): readonly StagedCard[] =>
      stagedBundle.expansionCards.map((c) => (c.id === id ? mutate(c) : c));

    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });
    expect(live60Res.errors).toEqual([]);

    // 1. [R63-1] Live #18 narrow-choke calibrated to tighter corridor (<=0.58) & fairer tax (<=1.13) + 1:1 copy parity hard ERR
    const choke18 = UPGRADE_CARDS.find((c) => c.id === 'tide-narrow-choke')!;
    const chokeEff = choke18.ruleHook.effects[0];
    expect(chokeEff?.kind).toBe('corridor_chokepoint_compression');
    if (chokeEff?.kind === 'corridor_chokepoint_compression') {
      expect(chokeEff.spawnWidthMultiplier).toBeLessThanOrEqual(0.58);
      expect(chokeEff.enemyHpMultiplier).toBeLessThanOrEqual(1.13);
    }
    const staleCopy18 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'tide-narrow-choke'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: '将公路横向宽度缩至 99% 形成咽喉，灰者生命提至 199%。',
              },
            }
          : c,
      ),
      tunings: FIELD_TUNINGS,
    });
    expect(
      staleCopy18.errors.some(
        (e) =>
          e.includes('card[tide-narrow-choke][corridor_chokepoint_compression]:') &&
          e.includes('ruleChangeSummary'),
      ),
      '[R63-1] stale #18 width/HP percentages in ruleChangeSummary must hard-error',
    ).toBe(true);

    // 2. [R63-2] #46 synthetic zero-shred turret offer guard (live turrets have baseArmorShred 0.38..0.68 via turretAdapter.ts:300) + live #09+#46 / #09+#31 even-shot zero-shred suppression
    const zeroShredBundle = validateGameData({
      ...cloneBundle(),
      turrets: TURRETS.map((t) =>
        t.id === 'ridgebreaker' ? { ...t, stats: { ...t.stats, armorShred: 0 } } : t,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });
    expect(
      zeroShredBundle.warnings.some(
        (w) =>
          w.includes('expansionCard[') &&
          w.includes('ballistics-shred-resonance][shred_resonance_arc]:') &&
          w.includes('zero-shred'),
      ),
      '[R63-2] synthetic 0-shred turret eligible for #46 (shredPerArc=0.20) must emit dead zero-shred offer warning',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card polarity+shred-resonance:') &&
          w.includes('chassis-alternating-barrels') &&
          w.includes('ballistics-shred-resonance'),
      ),
      '[R63-2] live co-draftable #09 + #46 must emit even-shot zero-shred suppression warning',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card polarity+casing-bypass:') &&
          w.includes('chassis-alternating-barrels') &&
          w.includes('ballistics-casing-bypass'),
      ),
      '[R63-2] live co-draftable #09 + #31 must emit even-shot heavy-shred skip warning',
    ).toBe(true);
    const fixedR63_2 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards.map((c) => {
        if (c.id === 'ballistics-shred-resonance') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-alternating-barrels'],
            },
          } as StagedCard;
        }
        if (c.id === 'ballistics-casing-bypass') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-alternating-barrels'],
            },
          } as StagedCard;
        }
        return c;
      }),
    });
    expect(
      fixedR63_2.warnings.some(
        (w) =>
          w.includes('cross-card polarity+shred-resonance:') ||
          w.includes('cross-card polarity+casing-bypass:'),
      ),
      '[R63-2] conflicting #46/#31 with #09 must clear both polarity zero-shred warnings',
    ).toBe(false);

    // 3. [R63-3 / #569 Core Slice V] Co-draftable non-permanent highway deployables against live MAX_DEPLOYABLES SSOT (src/sim/types.ts:439)
    // Core Slice V raised MAX_DEPLOYABLES=9 and unified countHighwayDeployables (isolating permanent wall mounts #55/#59 in both 50- and 60-card pools):
    // Live 60-card highway sum = #56(2) + #57(3) + #58(2) + #60(2) = 9 <= 9 -> 0 live deployable-cap warnings!
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card deployable-cap:')),
      '[R63-3 / Core Slice V] live 60-card pool (9 highway slots <= MAX_DEPLOYABLES=9, permanent wall mounts #55/#59 isolated) must emit 0 deployable-cap warnings',
    ).toBe(false);
    // Synthetic overflow: raising #57 maxActiveStakes 3 -> 4 pushes co-draftable highway sum to 10 > MAX_DEPLOYABLES=9 -> MUST warn
    const overflowHighwayDeployables = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('ballistics-slag-mine-stake', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'slag_mine_stake_deploy' ? { ...e, maxActiveStakes: 4 } : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      overflowHighwayDeployables.warnings.some(
        (w) =>
          w.includes('cross-card deployable-cap:') &&
          w.includes('MAX_DEPLOYABLES=9') &&
          w.includes('ridgebreaker(10>9)'),
      ),
      '[R63-3 / Core Slice V] synthetic highway overflow (#56(2)+#57(4)+#58(2)+#60(2)=10 > MAX_DEPLOYABLES=9) must emit deployable-cap warning',
    ).toBe(true);
    // Conflict-scoped negative control: conflicting #57(4) with #58 & #60 keeps every mutually co-draftable highway subset <= 6 <= 9 (and #55 wall-mount never counts)
    const conflicted57VsBatch4 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('ballistics-slag-mine-stake', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [
            ...(c.draftPolicy.conflictsWithCardIds ?? []),
            'chassis-thermal-sink-tower',
            'tide-gravity-barricade-rig',
          ],
        },
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'slag_mine_stake_deploy' ? { ...e, maxActiveStakes: 4 } : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      conflicted57VsBatch4.warnings.some((w) => w.includes('cross-card deployable-cap:')),
      '[R63-3 / Core Slice V] conflicting #57(4) with #58/#60 keeps every highway subset <= 6 <= MAX_DEPLOYABLES=9 (wall-mount #55 excluded) -> 0 warnings',
    ).toBe(false);

    // 4. [R63-5] #27 kiln_draft_bellows_tide (42 DPS * 3.0s direct scorch) + #45 slag_contagion_spread uncapped contagion nuke
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card kiln-draft+slag-contagion:') &&
          w.includes('tide-kiln-draft-bellows') &&
          w.includes('ballistics-slag-contagion'),
      ),
      '[R63-5] live co-draftable #27 + #45 must emit uncapped direct-scorch contagion nuke warning',
    ).toBe(true);
    const conflicted27x45 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('tide-kiln-draft-bellows', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-slag-contagion'],
        },
      })),
    });
    expect(
      conflicted27x45.warnings.some((w) => w.includes('cross-card kiln-draft+slag-contagion:')),
      '[R63-5] conflicting #27 with #45 must clear kiln-draft+slag-contagion warning',
    ).toBe(false);

    // 5. [R63-6] #29 guardrail_bankshot_ricochet break-even bank rate (96.6% > 75%) dead-card trap monitor
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('ballistics-guardrail-bankshot][guardrail_bankshot_ricochet]:') &&
          w.includes('break-even bank rate'),
      ),
      '[R63-6] live #29 (0.72 unbanked vs 1.01 banked -> 96.6% break-even) must emit break-even dead-card warning',
    ).toBe(true);
    const buffed29 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('ballistics-guardrail-bankshot', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'guardrail_bankshot_ricochet'
              ? { ...e, unbankedDamageMultiplier: 0.82, bankedDamageMultiplier: 1.3 }
              : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      buffed29.warnings.some((w) => w.includes('break-even bank rate')),
      '[R63-6] raising #29 to 0.82 unbanked / 1.30 banked (37.5% break-even <= 75%) must clear break-even warning',
    ).toBe(false);
  });

  it('[Commit 6O / R64-2,4,5,6] guards #11/#30 zero-KB wiping #50/#04/#09/#08 knockback, #52 pre-barrier ranged vs post-barrier melee trap, #05 0.64x cutting #35/#42/#43/#46/#56 triggers, and #54 0.035->0.04 hover rounding', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (id: string, mutate: (c: StagedCard) => StagedCard): readonly StagedCard[] =>
      stagedBundle.expansionCards.map((c) => (c.id === id ? mutate(c) : c));

    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });
    expect(live60Res.errors).toEqual([]);

    // 1. [R64-2] #11 & #30 (knockbackMultiplier=0) silently zeroing knockback payoff of co-draftable #50/#04/#09/#08
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card zero-kb+knockback-payoff:') &&
          w.includes('ballistics-gravity-tether') &&
          w.includes('survival-kinetic-bulwark-slam') &&
          w.includes('chassis-overheat-blast'),
      ),
      '[R64-2] live #11 (knockbackMultiplier=0) must emit zero-kb+knockback-payoff warning citing #50 and #04',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card zero-kb+knockback-payoff:') &&
          w.includes('ballistics-vacuum-slipstream') &&
          w.includes('survival-kinetic-bulwark-slam') &&
          w.includes('chassis-overheat-blast'),
      ),
      '[R64-2] live #30 (knockbackMultiplier=0) must emit zero-kb+knockback-payoff warning citing #50 and #04',
    ).toBe(true);
    const conflictedZeroKb = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-gravity-tether'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                conflictsWithCardIds: [
                  ...(c.draftPolicy.conflictsWithCardIds ?? []),
                  'chassis-overheat-blast',
                  'chassis-charge-capacitor',
                  'chassis-alternating-barrels',
                  'ballistics-overkill-concussion',
                  'survival-aegis-discharge',
                  'survival-kinetic-bulwark-slam',
                  'chassis-furnace-overpressure',
                  'ballistics-resonance-crater',
                  'ballistics-shatter-breach-charge',
                  'ballistics-slag-mine-stake',
                ],
              },
            }
          : c,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('ballistics-vacuum-slipstream', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [
            ...(c.draftPolicy.conflictsWithCardIds ?? []),
            'chassis-overheat-blast',
            'chassis-alternating-barrels',
            'ballistics-overkill-concussion',
            'survival-aegis-discharge',
            'survival-kinetic-bulwark-slam',
            'chassis-furnace-overpressure',
            'ballistics-resonance-crater',
            'ballistics-shatter-breach-charge',
            'ballistics-slag-mine-stake',
          ],
        },
      })),
    });
    expect(
      conflictedZeroKb.warnings.some((w) => w.includes('cross-card zero-kb+knockback-payoff:')),
      '[R64-2] conflicting #11 and #30 with high-knockback payoff cards must clear zero-kb+knockback-payoff warnings',
    ).toBe(false);

    // 2. [R64-4] #52 trench_baffle_thorns (1.45x ranged pre-barrier vs 0.72x melee post-barrier) penalizing shield-centric engines #51/#54/#59
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card trench-baffle+barrier:') &&
          w.includes('survival-trench-baffle') &&
          w.includes('engine.ts:20497 vs 20556') &&
          w.includes('survival-slag-plate-converter') &&
          w.includes('survival-thermal-shield-capacitor') &&
          w.includes('survival-weld-drone-bay'),
      ),
      '[R64-4] live #52 must emit trench-baffle+barrier asymmetry warning citing post-Slice-W engine.ts:20497 vs 20556 and #51/#54/#59',
    ).toBe(true);
    const conflicted52 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-trench-baffle', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [
            ...(c.draftPolicy.conflictsWithCardIds ?? []),
            'survival-slag-plate-converter',
            'survival-thermal-shield-capacitor',
            'survival-weld-drone-bay',
            'survival-kinetic-bulwark-slam',
          ],
        },
      })),
    });
    expect(
      conflicted52.warnings.some((w) => w.includes('cross-card trench-baffle+barrier:')),
      '[R64-4] conflicting #52 with #51/#54/#59 must clear trench-baffle+barrier warning',
    ).toBe(false);

    // 3. [R64-5] #05 ricochet_on_hit (0.64x direct proj.damage) silently cutting #35/#42/#43/#46/#56 non-ricochet triggers
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card ricochet+raw-hit-trigger:') &&
          w.includes('ballistics-ricochet-edge') &&
          w.includes('ballistics-overkill-concussion') &&
          w.includes('ballistics-arc-conductor') &&
          w.includes('ballistics-pain-shackle') &&
          w.includes('ballistics-shred-resonance') &&
          w.includes('ballistics-arc-pylon-beacon'),
      ),
      '[R64-5] live #05 (0.64x direct) must emit ricochet+raw-hit-trigger warning citing all 5 partners (#35/#42/#43/#46/#56)',
    ).toBe(true);
    const conflicted05 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-ricochet-edge'
          ? {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                conflictsWithCardIds: [
                  ...(c.draftPolicy.conflictsWithCardIds ?? []),
                  'ballistics-overkill-concussion',
                  'ballistics-arc-conductor',
                  'ballistics-pain-shackle',
                  'ballistics-shred-resonance',
                  'ballistics-arc-pylon-beacon',
                ],
              },
            }
          : c,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
    });
    expect(
      conflicted05.warnings.some((w) => w.includes('cross-card ricochet+raw-hit-trigger:')),
      '[R64-5] conflicting #05 with #35/#42/#43/#46/#56 must clear ricochet+raw-hit-trigger warning',
    ).toBe(false);

    // 4. [R64-6] #54 thermal_shield_capacitor detailSummary rounding lockReductionSecPerShield (0.035 -> 0.04) hover drift
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('expansionCard[survival-thermal-shield-capacitor][thermal_shield_capacitor]:') &&
          w.includes('cardVisualMeta.detailSummary') &&
          w.includes('0.035'),
      ),
      '[R64-6] live #54 hover detailSummary rounds 0.035 to 0.04 and must emit detailSummary rounding warning',
    ).toBe(true);
    const fixedMeta54 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'survival-thermal-shield-capacitor': {
          ...stagedBundle.cardVisualMeta['survival-thermal-shield-capacitor']!,
          detailSummary: stagedBundle.cardVisualMeta['survival-thermal-shield-capacitor']!.detailSummary.replace(
            '0.04秒/点',
            '0.035秒/点',
          ),
        },
      },
    });
    expect(
      fixedMeta54.warnings.some(
        (w) =>
          w.includes('expansionCard[survival-thermal-shield-capacitor][thermal_shield_capacitor]:') &&
          w.includes('cardVisualMeta.detailSummary'),
      ),
      '[R64-6] fixing #54 detailSummary to show exact 0.035秒/点 must clear hover rounding warning',
    ).toBe(false);
    // [Commit 6O R1-P1-1] Malformed null cardVisualMeta entry or null cardVisualMeta map must fail with structured validation error, never uncaught TypeError
    const nullEntryMeta54 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'survival-thermal-shield-capacitor': null as unknown as (typeof stagedBundle.cardVisualMeta)[string],
      },
    });
    expect(
      nullEntryMeta54.errors.length,
      '[6O R1-P1-1] null cardVisualMeta entry for #54 must return structured validation error without throwing',
    ).toBeGreaterThan(0);
    const nullMapMeta54 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: null as unknown as typeof stagedBundle.cardVisualMeta,
    });
    expect(
      nullMapMeta54.errors.length,
      '[6O R1-P1-1] null cardVisualMeta map must return structured validation error without throwing',
    ).toBeGreaterThan(0);
  });

  it('[Commit 6P / R66-1..5] guards #51+#14 full-HP dead synergy, #07+#23 Tier-0 DPS trap, #50 0.35s auto-vent collision & opt-in copy, #58/#60 hover token parity, and #19+#39 crit-cap nullification', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (
      id: string,
      patch: (c: StagedCard) => StagedCard,
    ): readonly StagedCard[] => stagedBundle.expansionCards.map((c) => (c.id === id ? patch(c) : c));

    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });
    expect(live60Res.errors).toEqual([]);

    // 1. [R66-1] #51 slag_plate_converter recommends #14 survival-recoil-bulwark without disclosing hp < maxHp gate (engine.ts:8349)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('expansionCard[survival-slag-plate-converter][slag_plate_converter]:') &&
          w.includes('survival-recoil-bulwark') &&
          w.includes('hp<maxHp'),
      ),
      '[R66-1] live #51 listing #14 in synergyPartnerIds without hp<maxHp disclosure must warn',
    ).toBe(true);
    const fixed51Meta = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'survival-slag-plate-converter': {
          ...stagedBundle.cardVisualMeta['survival-slag-plate-converter']!,
          synergyPartnerIds: stagedBundle.cardVisualMeta['survival-slag-plate-converter']!.synergyPartnerIds.filter(
            (pid) => pid !== 'survival-recoil-bulwark',
          ),
        },
      },
    });
    expect(
      fixed51Meta.warnings.some((w) => w.includes('[slag_plate_converter]:') && w.includes('hp<maxHp')),
      '[R66-1] removing #14 from #51 synergyPartnerIds must clear full-HP dead-synergy warning',
    ).toBe(false);

    // 2. [R66-2] #07 cold_bore_burst (hot>48%) + #23 quench_discharge_cone (minHeat>=60%, T0=0.55x < 0.65x) un-triggerable -15.4% Tier-0 DPS trap
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card cold-bore+quench-discharge:') &&
          w.includes('chassis-cold-bore-chamber') &&
          w.includes('chassis-quench-discharge'),
      ),
      '[R66-2] live co-draftable #07 + #23 must emit cold-bore+quench-discharge Tier-0 DPS trap warning',
    ).toBe(true);
    const conflicted07x23 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('chassis-quench-discharge', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-cold-bore-chamber'],
        },
      })),
    });
    expect(
      conflicted07x23.warnings.some((w) => w.includes('cross-card cold-bore+quench-discharge:')),
      '[R66-2] conflicting #23 with #07 must clear cold-bore+quench-discharge warning',
    ).toBe(false);

    // 3. [R66-3 / #594 Core Slice X / R68-6 / #619 Core Slice Z] Post-#619 stepBulwarkActiveVent (cardsExpansion.ts:6278, curBar<maxBar at :6208 & 21t grace at :6317-6327) cleanly yields to #16 & #36, leaving #14 (0.50s) & #25 (0.25s band) + opt-in "可耗" copy mismatch
    const warn50Hold = live60Res.warnings.find(
      (w) => w.includes('cross-card bulwark-autovent+hold-fire:') && w.includes('survival-kinetic-bulwark-slam'),
    );
    expect(
      warn50Hold !== undefined &&
        warn50Hold.includes('survival-recoil-bulwark') &&
        warn50Hold.includes('chassis-slag-bleed-cooler') &&
        warn50Hold.includes('yields #16/#36 with 21t grace, cardsExpansion.ts:6278'),
      '[R66-3 / #619 Core Slice Z] live #50 (0.35s auto-vent) must warn on #14 & #25 hold-fire collisions citing post-#619 cardsExpansion.ts:6278',
    ).toBe(true);
    expect(
      warn50Hold !== undefined &&
        (warn50Hold.includes('survival-emergency-purge-shield') || warn50Hold.includes('ballistics-ember-detonator')),
      '[#619 Core Slice Z] closed R69-1 #16 & #36 collisions — must NOT emit stale #16/#36 collision warnings',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('expansionCard[survival-kinetic-bulwark-slam][kinetic_bulwark_slam]:') &&
          w.includes('copy implies opt-in') &&
          w.includes('cardsExpansion.ts:6278'),
      ),
      '[R66-3 / #619 Core Slice Z] live #50 copy ("可耗10盾") must emit opt-in wording mismatch warning referencing post-#619 cardsExpansion.ts:6278',
    ).toBe(true);
    const fixed50 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-kinetic-bulwark-slam', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [
            ...(c.draftPolicy.conflictsWithCardIds ?? []),
            'survival-recoil-bulwark',
            'chassis-slag-bleed-cooler',
          ],
        },
        ruleHook: {
          ...c.ruleHook,
          ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('可耗', '自动耗'),
        },
      }) as StagedCard),
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'survival-kinetic-bulwark-slam': {
          ...stagedBundle.cardVisualMeta['survival-kinetic-bulwark-slam']!,
          detailSummary: stagedBundle.cardVisualMeta['survival-kinetic-bulwark-slam']!.detailSummary.replace('可耗', '自动耗'),
        },
      },
    });
    expect(
      fixed50.warnings.some(
        (w) =>
          w.includes('cross-card bulwark-autovent+hold-fire:') ||
          w.includes('[kinetic_bulwark_slam]: copy implies opt-in'),
      ),
      '[R66-3] resolving #50 hold-fire collisions and updating copy to 自动耗 must clear both #50 warnings',
    ).toBe(false);

    // 4. [R66-4] Hover detailSummary token parity vs ruleChangeSummary for 冷却惩罚 & 吃整备 (#58 missing both, #60 missing 吃整备)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta[chassis-thermal-sink-tower]: detailSummary omits ruleChangeSummary mechanic tokens') &&
          w.includes('冷却惩罚') &&
          w.includes('吃整备'),
      ),
      '[R66-4] live #58 detailSummary omitting 冷却惩罚 & 吃整备 must warn',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta[tide-gravity-barricade-rig]: detailSummary omits ruleChangeSummary mechanic tokens') &&
          w.includes('吃整备'),
      ),
      '[R66-4] live #60 detailSummary omitting 吃整备 must warn',
    ).toBe(true);
    const fixed58x60Meta = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'chassis-thermal-sink-tower': {
          ...stagedBundle.cardVisualMeta['chassis-thermal-sink-tower']!,
          detailSummary: `${stagedBundle.cardVisualMeta['chassis-thermal-sink-tower']!.detailSummary}（含冷却惩罚、吃整备）`,
        },
        'tide-gravity-barricade-rig': {
          ...stagedBundle.cardVisualMeta['tide-gravity-barricade-rig']!,
          detailSummary: `${stagedBundle.cardVisualMeta['tide-gravity-barricade-rig']!.detailSummary}（吃整备）`,
        },
      },
    });
    expect(
      fixed58x60Meta.warnings.some(
        (w) =>
          (w.includes('cardVisualMeta[chassis-thermal-sink-tower]:') ||
            w.includes('cardVisualMeta[tide-gravity-barricade-rig]:')) &&
          w.includes('detailSummary omits ruleChangeSummary mechanic tokens'),
      ),
      '[R66-4] adding missing 冷却惩罚/吃整备 tokens to #58/#60 detailSummary must clear #58/#60 token-parity warnings',
    ).toBe(false);

    // 5. [R66-5] #19 splitter_frenzy_harvest (+36% critMult ramp) + #39 cluster_cinderlets_on_crit (1.28x crit cap) 100% ramp nullification
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card split-harvest+cinderlets:') &&
          w.includes('tide-split-harvest') &&
          w.includes('ballistics-cluster-cinderlets'),
      ),
      '[R66-5] live co-draftable #19 + #39 (cap 1.28x < all shared turret critMult) must warn',
    ).toBe(true);
    const conflicted19x39 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('ballistics-cluster-cinderlets', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'tide-split-harvest'],
        },
      })),
    });
    expect(
      conflicted19x39.warnings.some((w) => w.includes('cross-card split-harvest+cinderlets:')),
      '[R66-5] conflicting #39 with #19 must clear split-harvest+cinderlets warning',
    ).toBe(false);
  });

  it('[Commit 6Q / R141-5 + R67-2,3,4,6 + 6P P2s] hardens array/non-array cardVisualMeta & synergyPartnerIds, guards #37 2.5x flat cap, #48 must-pick payback, #32 standalone domination, #56 shared-CD copy, and 6P P2s', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (
      id: string,
      patch: (c: StagedCard) => StagedCard,
    ): readonly StagedCard[] => stagedBundle.expansionCards.map((c) => (c.id === id ? patch(c) : c));

    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });
    expect(live60Res.errors).toEqual([]);

    // 1. [R141-5 P1] cardVisualMeta entry as [] or non-array synergyPartnerIds must return structured errors, never uncaught TypeError
    const arrayEntryMeta = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'survival-thermal-shield-capacitor': [] as unknown as (typeof stagedBundle.cardVisualMeta)[string],
      },
    });
    expect(
      arrayEntryMeta.errors.some(
        (e) => e.includes('cardVisualMeta[survival-thermal-shield-capacitor]') && e.includes('non-null object'),
      ),
      '[R141-5] array cardVisualMeta entry [] must return structured validation error without throwing',
    ).toBe(true);
    const nullPartnersMeta = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'chassis-kill-vent': {
          ...stagedBundle.cardVisualMeta['chassis-kill-vent']!,
          synergyPartnerIds: null as unknown as readonly string[],
        },
      },
    });
    expect(
      nullPartnersMeta.errors.some(
        (e) => e.includes('cardVisualMeta[chassis-kill-vent]') && e.includes('synergyPartnerIds must be an array'),
      ),
      '[R141-5] non-array synergyPartnerIds (null) must return structured error without throwing TypeError',
    ).toBe(true);

    // 2. [Commit 6P P2-1/2/3] Exact line citations (engine.ts:8350 & 2118-2120) + R66-1 requires hover disclosure too
    expect(
      live60Res.warnings.some((w) => w.includes('[slag_plate_converter]:') && w.includes('engine.ts:8350')),
      '[6P P2-1] R66-1 warning must cite exact hp<maxHp gate line engine.ts:8350',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card split-harvest+cinderlets:') && w.includes('engine.ts:2118-2120')),
      '[6P P2-1] R66-5 warning must cite exact crit-cap lines engine.ts:2118-2120',
    ).toBe(true);
    const summaryOnly51 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('survival-slag-plate-converter', (c) => ({
        ...c,
        ruleHook: { ...c.ruleHook, ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（静默自修仅本体受损时转盾）` },
      }) as StagedCard),
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });
    expect(
      summaryOnly51.warnings.some((w) => w.includes('[slag_plate_converter]:') && w.includes('hp<maxHp')),
      '[6P P2-3] disclosing hp<maxHp only in ruleChangeSummary while omitting it from hover detailSummary must still warn',
    ).toBe(true);

    // 3. [R67-2] #37 scorch_fuel_air_blast undisclosed 2.5x non-mortar flat-bonus cap clamping #36 (-62.3% flat) & #57 (-22.9% flat)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card fuel-air+burn-source:') &&
          w.includes('ballistics-scorch-fuel-air') &&
          w.includes('ballistics-ember-detonator') &&
          w.includes('ballistics-slag-mine-stake'),
      ),
      '[R67-2] live #37 must warn on undisclosed 2.5x non-mortar flat-bonus cap clamping #36 and #57',
    ).toBe(true);
    const disclosed37 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('ballistics-scorch-fuel-air', (c) => ({
        ...c,
        ruleHook: { ...c.ruleHook, ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（非迫炮附伤封顶余灼 2.5 倍）` },
      }) as StagedCard),
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'ballistics-scorch-fuel-air': {
          ...stagedBundle.cardVisualMeta['ballistics-scorch-fuel-air']!,
          detailSummary: `${stagedBundle.cardVisualMeta['ballistics-scorch-fuel-air']!.detailSummary}（非迫炮附伤封顶余灼 2.5 倍）`,
        },
      },
    });
    expect(
      disclosed37.warnings.some((w) => w.includes('cross-card fuel-air+burn-source:')),
      '[R67-2] explicitly disclosing 余灼 2.5 倍 in both ruleChangeSummary and detailSummary must clear warning',
    ).toBe(false);

    // 4. [R67-3] #48 storm_pylon_surge_tide zero-tax must-pick (>4.0x chain-damage payback vs added spitter HP)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('expansionCard[tide-storm-pylon-surge][storm_pylon_surge_tide]:') &&
          w.includes('added spitter HP'),
      ),
      '[R67-3] live #48 (7.16x added spitter HP from spitters alone / 9.1x incl. escorts + free heat vent) must warn',
    ).toBe(true);
    const nerfed48 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('tide-storm-pylon-surge', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'storm_pylon_surge_tide' ? { ...e, chainDamage: 10, chainMaxHops: 1 } : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      nerfed48.warnings.some((w) => w.includes('[storm_pylon_surge_tide]:') && w.includes('added spitter HP')),
      '[R67-3] scaling #48 chain payload below 4.0x added spitter HP must clear must-pick warning',
    ).toBe(false);

    // 5. [R67-4] #32 choke_bore_sabot standalone 4-target line DPS (2.04x > 1.55x) & mawbore mid-range Boss DPS (1.68x > 1.35x) vs 1.013x heat/s
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('expansionCard[chassis-choke-bore-sabot][choke_bore_sabot]: standalone') &&
          w.includes('mawbore') &&
          w.includes('midBoss=1.68x'),
      ),
      '[R67-4] live #32 standalone 2.04x line DPS / 1.68x mawbore mid-range Boss DPS for +1.3% piercing heat/s must warn',
    ).toBe(true);
    const nerfed32 = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('chassis-choke-bore-sabot', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'choke_bore_sabot'
              ? {
                  ...e,
                  pierceBonus: 1,
                  pierceDamageBonusPerStack: 0.05,
                  pierceDamageMaxStacks: 1,
                  optimalRangeMinRoadUnits: 320,
                  firstPierceHeatRefundRatio: 0,
                  fireRateMultiplier: 0.72,
                }
              : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      nerfed32.warnings.some((w) => w.includes('[choke_bore_sabot]: standalone')),
      '[R67-4] tightening #32 pierce/range/cadence bounds must clear standalone domination warning',
    ).toBe(false);

    // 6. [R67-6] #56 arc_pylon_beacon tradeoffSummary declares shared cooldown omitted from draft/hover copy
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta[ballistics-arc-pylon-beacon]:') &&
          w.includes('tradeoffSummary declares shared cooldown'),
      ),
      '[R67-6] live #56 hiding shared 0.65s relay cooldown in unrendered tradeoffSummary must warn',
    ).toBe(true);
    const fixed56Copy = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('ballistics-arc-pylon-beacon', (c) => ({
        ...c,
        ruleHook: { ...c.ruleHook, ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（全场共享 0.65 秒中继冷却）` },
      }) as StagedCard),
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'ballistics-arc-pylon-beacon': {
          ...stagedBundle.cardVisualMeta['ballistics-arc-pylon-beacon']!,
          detailSummary: `${stagedBundle.cardVisualMeta['ballistics-arc-pylon-beacon']!.detailSummary}（全场共享 0.65 秒中继冷却）`,
        },
      },
    });
    expect(
      fixed56Copy.warnings.some((w) => w.includes('tradeoffSummary declares shared cooldown')),
      '[R67-6] surfacing shared relay cooldown in both ruleChangeSummary and detailSummary must clear warning',
    ).toBe(false);

    // 7. [Commit 6Q R1-P1-2 & R1-P2] O(1) bounded loops on extreme chainMaxHops=1e9 / projectileCount=1e9, maxStacksPerTide=0 guard, and non-string synergyPartnerIds
    const extremeInputsRes = validateGameData({
      ...cloneBundle(),
      turrets: TURRETS.map((t) =>
        t.id === 'mawbore' ? { ...t, stats: { ...t.stats, projectileCount: 1e9 } } : t,
      ),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'tide-split-harvest'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'splitter_frenzy_harvest' ? { ...e, maxStacksPerTide: 0 } : e,
                ),
              },
            }
          : c,
      ),
      tunings: FIELD_TUNINGS,
      expansionCards: patchStagedCard('tide-storm-pylon-surge', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'storm_pylon_surge_tide' ? { ...e, chainMaxHops: 1e9 } : e,
          ),
        },
      }) as StagedCard),
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'chassis-kill-vent': {
          ...stagedBundle.cardVisualMeta['chassis-kill-vent']!,
          synergyPartnerIds: ['', 123 as unknown as string],
        },
      },
    });
    expect(
      extremeInputsRes.errors.some((e) => e.includes('synergyPartnerIds entries must be non-empty strings')),
      '[R141-5] empty/non-string synergyPartnerIds elements must emit structured validation error',
    ).toBe(true);
    expect(
      extremeInputsRes.warnings.some((w) => w.includes('cross-card split-harvest+cinderlets:')),
      '[6P P2-2 / R142-4] malformed maxStacksPerTide: 0 must not emit +0% split-harvest+cinderlets warning',
    ).toBe(false);

    // 8. [R142-4 P2] Exact equality (critMultiplier === maxCritMultiplierCap, e.g. 1.28 === 1.28) still clamps 100% of #19 critMult ramp to +0.00
    const exactCapParityRes = validateGameData({
      ...cloneBundle(),
      turrets: TURRETS.map((t) => ({ ...t, stats: { ...t.stats, critMultiplier: 1.28 } })),
      tunings: FIELD_TUNINGS,
      expansionCards: [...stagedBundle.expansionCards],
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });
    expect(
      exactCapParityRes.warnings.some(
        (w) => w.includes('cross-card split-harvest+cinderlets:') && w.includes('maxCritMultiplierCap=1.28x'),
      ),
      '[R142-4] exact critMultiplier === maxCritMultiplierCap (1.28 === 1.28) must still emit split-harvest+cinderlets warning',
    ).toBe(true);
    const belowCapRes = validateGameData({
      ...cloneBundle(),
      turrets: TURRETS.map((t) => ({ ...t, stats: { ...t.stats, critMultiplier: 1.27 } })),
      tunings: FIELD_TUNINGS,
      expansionCards: [...stagedBundle.expansionCards],
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });
    expect(
      belowCapRes.warnings.some((w) => w.includes('cross-card split-harvest+cinderlets:')),
      '[R142-4] critMultiplier strictly below maxCritMultiplierCap (1.27 < 1.28) retains ramp headroom and must not warn',
    ).toBe(false);
  });

  it('[Commit 6R] conflict-compensated draft picking rescues archetype anchors (#26/#59/#51/#24) across LIVE50 & STAGED60 while keeping CORE20 3bff820e bit-identical and adversarial-RNG safe', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const draftAuditMod = await import('../tools/balance/draft-audit.ts');

    // 1. CORE20 must stay 100% bit-identical (zero high-conflict cards -> exact uniform fast-path)
    const audit20 = runDraftAudit({
      data: cloneBundle(),
      cards: UPGRADE_CARDS,
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    expect(audit20.fingerprintHash, '[Commit 6R] CORE20 draft fingerprint must remain bit-identical 3bff820e').toBe(
      '3bff820e',
    );
    expect(audit20.peerStarvedCards).toEqual([]);

    // 2. LIVE50 must rescue BOTH #26 and #59 to 0 conflict-starved cards with full quality & deterministic parity
    const live50Cards = [...UPGRADE_CARDS, ...EXPANSION_UPGRADE_CARDS];
    const audit50A = runDraftAudit({
      data: cloneBundle(),
      cards: live50Cards,
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    const audit50B = runDraftAudit({
      data: cloneBundle(),
      cards: live50Cards,
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    expect(audit50A.fingerprintHash).toBe(audit50B.fingerprintHash);
    expect(audit50A.peerStarvedCards, '[Commit 6R] LIVE50 must have 0 conflict-starved cards').toEqual([]);
    expect(audit50A.deadBurnSourceOffers).toBe(0);
    expect(audit50A.deadStatusSourceOffers).toBe(0);
    expect(audit50A.conflictOffers).toBe(0);
    expect(audit50A.budgetSpreadLe2Rate).toBe(1);
    expect(audit50A.distinctCategoriesGe2Rate).toBe(1);
    expect(audit50A.distinctRuleTargetsGe2Rate).toBe(1);
    expect(audit50A.maxSlotCategorySkewRatio).toBeLessThanOrEqual(1.2);
    // [Commit 6V / R70-5] Slot-0 strictly uniform drops #59 over-offer 1.42x->1.01x vs expectedOffers (1.00x vs median eligible rate); raw max/min (5.02x) reflects turret/minTide eligibility span
    expect(audit50A.maxToMinOfferRatio).toBeLessThan(5.2);

    // 3. STAGED60 must rescue ALL 4 high-conflict archetype anchors (#26, #59, #51, #24)
    const staged60Cards = draftAuditMod.resolveAuditCliPoolCards('staged60', cardsExpMod);
    expect(staged60Cards?.length).toBe(60);
    const audit60A = runDraftAudit({
      data: cloneBundle(),
      cards: staged60Cards,
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    const audit60B = runDraftAudit({
      data: cloneBundle(),
      cards: staged60Cards,
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    expect(audit60A.fingerprintHash).toBe(audit60B.fingerprintHash);
    const starved60Ids = audit60A.peerStarvedCards.map((s) => s.cardId);
    for (const rescuedId of [
      'chassis-cryo-inversion-core',
      'survival-weld-drone-bay',
      'survival-slag-plate-converter',
      'chassis-furnace-overpressure',
    ] as const) {
      expect(starved60Ids, `[Commit 6R] STAGED60 must rescue high-conflict archetype anchor ${rescuedId}`).not.toContain(
        rescuedId,
      );
    }
    expect(audit60A.deadBurnSourceOffers).toBe(0);
    expect(audit60A.deadStatusSourceOffers).toBe(0);
    expect(audit60A.conflictOffers).toBe(0);
    expect(audit60A.budgetSpreadLe2Rate).toBe(1);
    expect(audit60A.distinctCategoriesGe2Rate).toBe(1);
    expect(audit60A.distinctRuleTargetsGe2Rate).toBe(1);
    expect(audit60A.maxSlotCategorySkewRatio).toBeLessThanOrEqual(1.2);
    // [Commit 6V / R70-5] Slot-0 strictly uniform drops #59 over-offer 1.53x->0.96x vs expectedOffers (0.97x vs median eligible rate) while rescuing all 4 high-conflict anchors (#26/#59/#51/#24); raw max/min (6.40x) reflects turret/minTide eligibility span
    expect(audit60A.maxToMinOfferRatio).toBeLessThan(6.8);

    // 4. Adversarial RNG outputs (NaN, -1, Infinity, 1.0, 0) on high-conflict LIVE50 must never crash, maintain zero intra-offer conflicts, and consume exactly 5 RNG draws per 3-choice offer
    for (const badVal of [Number.NaN, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1, 0] as const) {
      let rngDraws = 0;
      const offer = generateDraftOffer({
        cards: live50Cards,
        turretId: 'ridgebreaker',
        tideNumber: 5,
        ownedStacks: new Map(),
        offerCount: 3,
        rng: {
          next: () => {
            rngDraws += 1;
            return badVal;
          },
        },
      });
      expect(offer.choices.length, `[Commit 6R] adversarial rng=${String(badVal)} must still return 3 valid cards`).toBe(3);
      expect(new Set(offer.choices.map((c) => c.id)).size).toBe(3);
      expect(offer.budgetSpread).toBeLessThanOrEqual(2);
      expect(rngDraws, `[Commit 6S / 6R-P2] adversarial rng=${String(badVal)} must consume exactly 5 RNG draws per 3-choice offer`).toBe(5);
      for (let i = 0; i < offer.choices.length; i += 1) {
        const a = offer.choices[i]!;
        for (let j = i + 1; j < offer.choices.length; j += 1) {
          const b = offer.choices[j]!;
          expect(
            a.draftPolicy.conflictsWithCardIds?.includes(b.id) === true ||
              b.draftPolicy.conflictsWithCardIds?.includes(a.id) === true,
            `[Commit 6S / 6R-P2] adversarial rng=${String(badVal)} offer must have 0 intra-offer bidirectional conflicts (${a.id} vs ${b.id})`,
          ).toBe(false);
        }
      }
    }
  });

  it('[Commit 6T / R68-1..6] calibrates #01 trifurcate-prism pierceDelta -1->-2 (5.04<6.00) with multi-hit/copy hard guards, guards #01+#33/#34, #28 zero-tax DPS, #30 Boss DPH, #03+#54 overdrive erasure, #03/#16 有效生命 hover parity, #50+#25 yield gap, and syncs 4 sim line citations', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (id: string, fn: (c: StagedCard) => StagedCard) =>
      stagedBundle.expansionCards.map((c) => (c.id === id ? fn(c) : c));
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.errors).toEqual([]);

    // 1. [R68-1] Live #01 calibrated to pierceDelta: -2 (3x4x0.42 = 5.04 < 6.00) with 1:1 copy parity; regressing to pierceDelta: -1 (6.30 > 6.00) or drifting copy hard-errors; #01+#33 and #01+#34 warn
    const prism01 = UPGRADE_CARDS.find((c) => c.id === 'ballistics-trifurcate-prism')!;
    const prismEff = prism01.ruleHook.effects[0]!;
    expect(prismEff.kind).toBe('split_projectile');
    if (prismEff.kind === 'split_projectile') {
      expect(prismEff.damageMultiplier).toBe(0.42);
      expect(prismEff.pierceDelta).toBe(-2);
    }
    expect(prism01.ruleHook.ruleChangeSummary).toContain('42%');
    expect(prism01.ruleHook.ruleChangeSummary).toContain('贯穿层数 -2');
    expect(prism01.ruleHook.tradeoffSummary).toContain('净减 2 层');

    const regressed01 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-trifurcate-prism'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('贯穿层数 -2', '贯穿层数 -1'),
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'split_projectile' ? { ...e, pierceDelta: -1 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      regressed01.errors.some((e) => e.includes('[split_projectile]: max multi-hit volley')),
      '[R68-1] regressing #01 pierceDelta to -1 (3*5*0.42 = 6.30 > 6.00) must hard-error',
    ).toBe(true);

    const driftedCopy01 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-trifurcate-prism'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('贯穿层数 -2', '贯穿层数 -1'),
              },
            }
          : c,
      ),
    });
    expect(
      driftedCopy01.errors.some((e) => e.includes('[split_projectile]:') && e.includes('贯穿层数 -2')),
      '[R68-1] #01 ruleChangeSummary copy mismatch vs pierceDelta (-2) must hard-error',
    ).toBe(true);

    expect(
      live60Res.warnings.some((w) => w.includes('cross-card split-prism+terminal-execution:')),
      '[R68-1] co-draftable #01+#33 erasing #01 -1 pierce tax must warn',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card split-prism+rail-corridor:')),
      '[R68-1] co-draftable #01+#34 missing corridor_geometry mutex must warn',
    ).toBe(true);
    const fixed01Cross = validateGameData({
      ...baseStaged60(),
      expansionCards: stagedBundle.expansionCards.map((c) =>
        c.id === 'ballistics-terminal-execution' || c.id === 'tide-rail-corridor-protocol'
          ? ({
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-trifurcate-prism'],
              },
            }) as StagedCard
          : c,
      ),
    });
    expect(
      fixed01Cross.warnings.some(
        (w) =>
          w.includes('cross-card split-prism+terminal-execution:') ||
          w.includes('cross-card split-prism+rail-corridor:'),
      ),
      '[R68-1] conflicting #33 & #34 with #01 must clear both split-prism cross-card warnings',
    ).toBe(false);
    // [6T R2 P2] #33 initialPierceDelta (-1) applied before cap: pierceDelta=-3 yields splitLeft=min(5-3-1,2)=1 !== baseLeft=2 (NOT erased)
    const deepSplit01 = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'ballistics-trifurcate-prism'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('贯穿层数 -2', '贯穿层数 -3'),
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'split_projectile' ? { ...e, pierceDelta: -3 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      deepSplit01.warnings.some((w) => w.includes('cross-card split-prism+terminal-execution:')),
      '[6T R2 P2] pierceDelta=-3 with #33 initialPierceDelta=-1 gives splitLeft=1 !== baseLeft=2 and must NOT false-positive',
    ).toBe(false);

    // 2. [R68-2] #28 skewer_rupture_ramp zero-tax steady-state multi-target DPS domination (additive native ramp + hardCap per cardsExpansion.ts:4534-4535)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('ballistics-skewer-rupture') &&
          w.includes('[skewer_rupture_ramp]: zero-tax steady-state multi-target DPS') &&
          w.includes('ashlance(2t=1.168x,4t=1.377x)'),
      ),
      '[R68-2] live #28 zero-tax multi-target DPS must warn with additive ashlance 1.168x/1.377x',
    ).toBe(true);
    const tamed28 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('ballistics-skewer-rupture', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'skewer_rupture_ramp'
              ? { ...e, firstHitDamageMultiplier: 0.8, perPierceDamageBonus: 0.1, ruptureIncomingBonus: 0.08 }
              : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      tamed28.warnings.some((w) => w.includes('[skewer_rupture_ramp]: zero-tax steady-state multi-target DPS')),
      '[R68-2] taming #28 ramp/rupture & deepening first-hit tax must clear warning',
    ).toBe(false);

    // 3. [R68-3] #30 vacuum_slipstream_lane standalone Boss DPH (>1.18x) on low-KB turret (ashlance kb=4)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('ballistics-vacuum-slipstream') &&
          w.includes('[vacuum_slipstream_lane]: standalone Boss DPH') &&
          w.includes('ashlance'),
      ),
      '[R68-3] live #30 1.250x Boss DPH on low-KB ashlance must warn',
    ).toBe(true);
    const tamed30 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('ballistics-vacuum-slipstream', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'vacuum_slipstream_lane' ? { ...e, bossInLaneDamageBonus: 0.22 } : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      tamed30.warnings.some((w) => w.includes('[vacuum_slipstream_lane]: standalone Boss DPH')),
      '[R68-3] trimming #30 Boss bonus to 0.22 (1.130x DPH <= 1.18x) must clear warning',
    ).toBe(false);

    // 4. [R68-4] Co-draftable #03 redline-adrenaline + #54 high-barrier overdrive erasure
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card redline-adrenaline+high-barrier:') &&
          w.includes('survival-thermal-shield-capacitor') &&
          w.includes('ridgebreaker'),
      ),
      '[R68-4] live #03+#54 erasing 52.6%-100.0% of 50%-HP overdrive must warn',
    ).toBe(true);
    const fixed0354 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('survival-thermal-shield-capacitor', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'survival-redline-adrenaline'],
        },
      }) as StagedCard),
    });
    expect(
      fixed0354.warnings.some(
        (w) =>
          w.includes('cross-card redline-adrenaline+high-barrier:') &&
          w.includes('survival-thermal-shield-capacitor'),
      ),
      '[R68-4] conflicting #54 with #03 must clear #03+#54 redline-adrenaline+high-barrier warning',
    ).toBe(false);

    // 5. [R68-5] Hover detailSummary parity for 有效生命 on #03 and #16
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta[survival-redline-adrenaline]: detailSummary omits ruleChangeSummary mechanic tokens') &&
          w.includes('有效生命'),
      ),
      '[R68-5] live #03 hover detailSummary omitting 有效生命 must warn',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta[survival-emergency-purge-shield]: detailSummary omits ruleChangeSummary mechanic tokens') &&
          w.includes('有效生命'),
      ),
      '[R68-5] live #16 hover detailSummary omitting 有效生命 must warn',
    ).toBe(true);
    const fixedHoverEhp = validateGameData({
      ...baseStaged60(),
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'survival-redline-adrenaline': {
          ...stagedBundle.cardVisualMeta['survival-redline-adrenaline']!,
          detailSummary: `${stagedBundle.cardVisualMeta['survival-redline-adrenaline']!.detailSummary} · 护罩计入有效生命`,
        },
        'survival-emergency-purge-shield': {
          ...stagedBundle.cardVisualMeta['survival-emergency-purge-shield']!,
          detailSummary: `${stagedBundle.cardVisualMeta['survival-emergency-purge-shield']!.detailSummary} · 护罩计入有效生命`,
        },
      },
    });
    expect(
      fixedHoverEhp.warnings.some(
        (w) =>
          (w.includes('cardVisualMeta[survival-redline-adrenaline]:') ||
            w.includes('cardVisualMeta[survival-emergency-purge-shield]:')) &&
          w.includes('有效生命'),
      ),
      '[R68-5] adding 有效生命 to #03 and #16 detailSummary must clear both hover warnings',
    ).toBe(false);

    // 6. [R68-6] 4 synced src/sim/ line citations (zero stale 7591-7594 / 7515 / 4439 / 4261)
    expect(live60Res.warnings.some((w) => w.includes('cardsExpansion.ts:7706-7709'))).toBe(true);
    expect(live60Res.warnings.some((w) => w.includes('engine.ts:7540'))).toBe(true);
    expect(live60Res.warnings.some((w) => w.includes('engine.ts:4463-4472'))).toBe(true);
    expect(live60Res.warnings.some((w) => w.includes('engine.ts:4280-4287'))).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardsExpansion.ts:7591-7594') ||
          w.includes('engine.ts:7515') ||
          w.includes('engine.ts:4439') ||
          w.includes('engine.ts:4261'),
      ),
      '[R68-6] zero stale drifted sim line citations may remain in validateGameData warnings',
    ).toBe(false);
  });

  it('[Commit 6U / R69-1..5] calibrates #04 (220/+0.90s <=64 hard cap), #15 (0.28s stagger + single-beam split copy hard guard), #02 (71%/9.2 cap <=1.15 k/s BE preserving Suite 31 <9.0), syncs #619 Core Slice Z (#50 cardsExpansion.ts:6278), and guards #41 safe-zone payback', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (id: string, fn: (c: StagedCard) => StagedCard) =>
      stagedBundle.expansionCards.map((c) => (c.id === id ? fn(c) : c));
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.errors).toEqual([]);

    // 1. [R69-2] #04 overheat_blast calibrated to damage=220 / extraLockSec=0.90 (tidereel 61.11 <= 64); standalone > 64 AoE DPS (old 232/0.55 = 71.38) must hard-error
    const ob04 = UPGRADE_CARDS.find((c) => c.id === 'chassis-overheat-blast')!;
    const ob04Eff = ob04.ruleHook.effects[0]!;
    expect(ob04Eff.kind).toBe('overheat_blast');
    if (ob04Eff.kind === 'overheat_blast') {
      expect(ob04Eff.damage).toBe(220);
      expect(ob04Eff.extraLockSec).toBeCloseTo(0.9, 6);
    }
    expect(ob04.ruleHook.ruleChangeSummary).toContain('220 伤害');
    expect(ob04.ruleHook.ruleChangeSummary).toContain('0.90 秒');
    expect(ob04.ruleHook.tradeoffSummary).toContain('0.90 秒');

    const regressed04 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-overheat-blast'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'overheat_blast' ? { ...e, damage: 232, extraLockSec: 0.55 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      regressed04.errors.some(
        (e) => e.includes('chassis-overheat-blast') && e.includes('tidereel') && e.includes('must be <= 64'),
      ),
      '[R69-2] regressing #04 to 232/0.55 (tidereel 71.38 > 64 standalone AoE DPS) must hard-error',
    ).toBe(true);

    // 2. [R69-3] #15 reactive-counterbarrage calibrated to fireStaggerSec=0.28 (heatRefundOnHit=3.0, counterCooldownSec=0.70, counterDamageMultiplier=0.68) with honest single-beam split copy
    const cnt15 = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
    const cnt15Eff = cnt15.ruleHook.effects[0]!;
    expect(cnt15Eff.kind).toBe('hit_triggered_counter_salvo');
    if (cnt15Eff.kind === 'hit_triggered_counter_salvo') {
      expect(cnt15Eff.fireStaggerSec).toBeCloseTo(0.28, 6);
      expect(cnt15Eff.heatRefundOnHit).toBeCloseTo(3.0, 6);
      expect(cnt15Eff.counterCooldownSec).toBeCloseTo(0.7, 6);
      expect(cnt15Eff.counterDamageMultiplier).toBeCloseTo(0.68, 6);
    }
    expect(cnt15.ruleHook.ruleChangeSummary).toContain('单弹折裂');
    expect(cnt15.ruleHook.ruleChangeSummary).toContain('不分叉');
    expect(cnt15.ruleHook.ruleChangeSummary).toContain('0.28 秒');
    expect(cnt15.ruleHook.playstyleShift).toContain('0.28 秒');
    expect(cnt15.ruleHook.tradeoffSummary).toContain('0.28 秒');

    const tooLowStagger15 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'survival-reactive-counterbarrage'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'hit_triggered_counter_salvo' ? { ...e, fireStaggerSec: 0.2 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      tooLowStagger15.errors.some((e) => e.includes('hit_triggered_counter_salvo') && e.includes('fireStaggerSec')),
      '[R69-3] fireStaggerSec < 0.25 must still hard-error to preserve trade-off',
    ).toBe(true);

    const misleadingSplitCopy15 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'survival-reactive-counterbarrage'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('单弹折裂降伤而不分叉', '折裂'),
              },
            }
          : c,
      ),
    });
    expect(
      misleadingSplitCopy15.errors.some(
        (e) => e.includes('hit_triggered_counter_salvo') && e.includes('折裂'),
      ),
      '[R69-3] claiming "折裂" on #15 without disclosing single-beam / non-split behavior must hard-error',
    ).toBe(true);
    // [6U R1 P2-2] Malformed non-string ruleChangeSummary on #15 must return structured error (never throw TypeError)
    const malformedCopy15 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'survival-reactive-counterbarrage'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: undefined as unknown as string,
              },
            }
          : c,
      ),
    });
    expect(malformedCopy15.ok, '[6U R1 P2-2] malformed non-string ruleChangeSummary on #15 must fail cleanly without throwing').toBe(false);

    // 3. [R69-4] #02 kill-vent calibrated to passiveCoolMultiplier=0.71, maxHeatRefundPerSec=9.2, heatRefund=5.8 (<=1.15 kills/s break-even on all 6 turrets & Suite 31 3.0+5.8=8.8<9.0)
    const kv02 = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
    const kv02Eff = kv02.ruleHook.effects[0]!;
    expect(kv02Eff.kind).toBe('kill_heat_vent');
    if (kv02Eff.kind === 'kill_heat_vent') {
      expect(kv02Eff.passiveCoolMultiplier).toBeCloseTo(0.71, 6);
      expect(kv02Eff.maxHeatRefundPerSec).toBeCloseTo(9.2, 6);
      expect(kv02Eff.heatRefund).toBeCloseTo(5.8, 6);
      for (const t of TURRETS) {
        const breakEvenKillsPerSec = (t.stats.coolPerSec * (1 - kv02Eff.passiveCoolMultiplier)) / kv02Eff.heatRefund;
        expect(breakEvenKillsPerSec, `[R69-4] ${t.id} #02 break-even kills/sec must be <= 1.16`).toBeLessThanOrEqual(1.16);
      }
    }
    expect(kv02.ruleHook.ruleChangeSummary).toContain('9.2 点/秒');
    expect(kv02.ruleHook.ruleChangeSummary).toContain('71%');
    expect(kv02.ruleHook.tradeoffSummary).toContain('9.2 点/秒');
    expect(kv02.ruleHook.tradeoffSummary).toContain('71%');

    // 4. [R69-5] #41 volatile_ashfall_tide T3-T20 safe-zone blast payback guard (> 3.5x 1-target warns, > 8.0x hard-errors, taming clears)
    const warn41 = live60Res.warnings.find(
      (w) => w.includes('tide-volatile-ashfall') && w.includes('[volatile_ashfall_tide]: T3-T20 safe-zone blast payback'),
    );
    expect(
      warn41 !== undefined && warn41.includes('4.20x') && warn41.includes('12.59x'),
      '[R69-5] live staged #41 must warn on 4.20x (1-tgt) / 12.59x (3-tgt) safe-zone payback',
    ).toBe(true);

    const tamed41 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('tide-volatile-ashfall', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'volatile_ashfall_tide' ? { ...e, blastDamage: 32 } : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      tamed41.warnings.some((w) => w.includes('[volatile_ashfall_tide]: T3-T20 safe-zone blast payback')),
      '[R69-5] taming #41 blastDamage to 32 (2.92x <= 3.5x) must clear payback warning',
    ).toBe(false);

    const extreme41 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('tide-volatile-ashfall', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'volatile_ashfall_tide' ? { ...e, blastDamage: 100 } : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      extreme41.errors.some((e) => e.includes('[volatile_ashfall_tide]: T3-T20 safe-zone blast payback')),
      '[R69-5] extreme #41 blastDamage=100 (9.12x > 8.0x 1-tgt payback) must hard-error',
    ).toBe(true);
    // [6U R1 Nit-5] Malformed negative safeDistanceRoadUnits must NOT emit nonsensical >100% highway safe payback warning
    const negSafe41 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('tide-volatile-ashfall', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'volatile_ashfall_tide' ? { ...e, safeDistanceRoadUnits: -50 } : e,
          ),
        },
      }) as StagedCard),
    });
    expect(negSafe41.ok).toBe(false);
    expect(
      negSafe41.warnings.some((w) => w.includes('[volatile_ashfall_tide]: T3-T20 safe-zone blast payback')),
      '[6U R1 Nit-5] negative safeDistanceRoadUnits must not emit >100% highway safe payback warning',
    ).toBe(false);
  });

  it('[Commit 6V / R70-2,3,4,5 + R71-1,2,3,5 + R72-1,2,4,5] calibrates tuning-slag-coating (+8%/4x + ROI hard guard), fixes R70-5 draft Slot-0 uniform & true eligible denom, adds #09 oddShieldDamageMultiplier contract & shielded DPS guard, and guards #38/#47/#33/#49/#43/#26/#27/#55/#23', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const draftAuditMod = await import('../tools/balance/draft-audit.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (id: string, fn: (c: StagedCard) => StagedCard) =>
      stagedBundle.expansionCards.map((c) => (c.id === id ? fn(c) : c));
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.errors).toEqual([]);

    // 1. [R70-2 -> Commit 7A R77-4] tuning-slag-coating calibrated to armorShredBonus=0.06, maxStacks=4 (pooled 0.24, +0.99% ashrain T5-T20 weighted DPS >= 0.98% floor & 4.32x <= 5.0x carapace cap) with anti-shield copy; regressing to 0.05 fails T5-T20 weighted DPS ROI hard guard
    const slagTuning = FIELD_TUNINGS.find((t) => t.id === 'tuning-slag-coating')!;
    expect(slagTuning.maxStacks).toBe(4);
    expect(slagTuning.effect.kind).toBe('armor_penetration');
    if (slagTuning.effect.kind === 'armor_penetration') {
      expect(slagTuning.effect.armorShredBonus).toBeCloseTo(0.06, 6);
    }
    expect(slagTuning.summary).toContain('护盾');
    expect(slagTuning.summary).toContain('+6%');
    expect(slagTuning.summary).toContain('4 层');

    const regressedSlag = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.id === 'tuning-slag-coating'
          ? { ...t, maxStacks: 4, effect: { kind: 'armor_penetration' as const, armorShredBonus: 0.05 } }
          : t,
      ),
    });
    expect(
      regressedSlag.errors.some((e) => e.includes('tuning-slag-coating') && e.includes('T5-T20 weighted DPS')),
      '[R70-2] regressing tuning-slag-coating to +5% (0.83% best-turret T5-T20 DPS < 70% barrel-rifling) must hard-error',
    ).toBe(true);

    const overSlag = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.id === 'tuning-slag-coating'
          ? { ...t, maxStacks: 4, effect: { kind: 'armor_penetration' as const, armorShredBonus: 0.1 } }
          : t,
      ),
    });
    expect(
      overSlag.errors.some((e) => e.includes('armor_penetration') && e.includes('armorShredBonus')),
      '[R70-2] armorShredBonus > 0.08 must still hard-error',
    ).toBe(true);

    // 2. [R70-5] draft.ts Slot-0 uniform + bidir-only slot-s weighting + draft-audit.ts true filterEligibleCards denominator
    const audit20 = runDraftAudit({
      data: cloneBundle(),
      cards: UPGRADE_CARDS,
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    expect(audit20.fingerprintHash, '[R70-5] CORE20 fingerprint must stay 100% bit-identical').toBe('3bff820e');
    expect(audit20.peerStarvedCards).toEqual([]);

    const live50Cards = draftAuditMod.resolveAuditCliPoolCards('all', cardsExpMod);
    const audit50 = runDraftAudit({
      data: cloneBundle(),
      cards: live50Cards,
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    expect(audit50.peerStarvedCards, '[R70-5] LIVE50 must have 0 peer-starved cards under true eligible denom').toEqual([]);
    expect(audit50.conflictOffers).toBe(0);
    expect(audit50.deadBurnSourceOffers).toBe(0);
    expect(audit50.deadStatusSourceOffers).toBe(0);
    // True eligible denominator: #59 weld-drone-bay has conflicts/exclusiveGroups so its eligibleOffers must be strictly < totalOffers (3000) AND over-offer vs median <= 1.25x
    const drone50 = audit50.byCard.find((s) => s.cardId === 'survival-weld-drone-bay')!;
    const live50Rates = audit50.byCard
      .filter((s) => s.eligibleOffers > 0)
      .map((s) => s.offerCount / s.eligibleOffers)
      .sort((a, b) => a - b);
    const med50 = live50Rates[Math.floor(live50Rates.length / 2)]!;
    expect(drone50.eligibleOffers, '[R70-5] draft-audit must exclude owned-conflict-blocked draws from eligibleOffers').toBeLessThan(
      audit50.totalOffers,
    );
    expect(
      drone50.offerCount / drone50.eligibleOffers / med50,
      '[R70-5] #59 weld-drone-bay true eligible-conditioned over-offer ratio on LIVE50 must be <= 1.25x (was 1.42x)',
    ).toBeLessThanOrEqual(1.25);

    const staged60Cards = draftAuditMod.resolveAuditCliPoolCards('staged60', cardsExpMod);
    const audit60 = runDraftAudit({
      data: cloneBundle(),
      cards: staged60Cards,
      offersPerTurret: 500,
      baseSeed: 20261129,
    });
    const drone60 = audit60.byCard.find((s) => s.cardId === 'survival-weld-drone-bay')!;
    const staged60Rates = audit60.byCard
      .filter((s) => s.eligibleOffers > 0)
      .map((s) => s.offerCount / s.eligibleOffers)
      .sort((a, b) => a - b);
    const med60 = staged60Rates[Math.floor(staged60Rates.length / 2)]!;
    expect(
      drone60.offerCount / drone60.eligibleOffers / med60,
      '[R70-5] #59 weld-drone-bay true eligible-conditioned over-offer ratio on STAGED60 must be <= 1.25x (was 1.53x)',
    ).toBeLessThanOrEqual(1.25);

    // 3. [R71-1 -> Commit 6X] #09 alternating_salvo_polarity shielded 2-shot DPS regression guard + live oddShieldDamageMultiplier=1.35 contract
    const unboosted09 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-alternating-barrels'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'alternating_salvo_polarity' ? { ...e, oddShieldDamageMultiplier: undefined } : e,
                ),
              },
            }
          : c,
      ),
    });
    const warn09 = unboosted09.warnings.find(
      (w) => w.includes('chassis-alternating-barrels') && w.includes('[alternating_salvo_polarity]: 2-shot shielded DPS'),
    );
    expect(
      warn09 !== undefined && warn09.includes('cinderlob') && warn09.includes('mawbore') && warn09.includes('tidereel'),
      '[R71-1] unboosted #09 (oddShieldDamageMultiplier=undefined) must warn on negative 2-shot shielded DPS across cinderlob/mawbore/tidereel',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('[alternating_salvo_polarity]: 2-shot shielded DPS')),
      '[R71-1 / Commit 6X] live #09 with oddShieldDamageMultiplier=1.35 must clear negative shielded-DPS warning',
    ).toBe(false);
    const badShield09 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-alternating-barrels'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'alternating_salvo_polarity' ? { ...e, oddShieldDamageMultiplier: 1.8 } : e,
                ),
              },
            }
          : c,
      ),
    });
    expect(
      badShield09.errors.some((e) => e.includes('oddShieldDamageMultiplier')),
      '[R71-1] oddShieldDamageMultiplier > 1.60 must hard-error',
    ).toBe(true);

    // 4. [R70-3] #38 resonance_crater_anchor standalone slow/stationary Boss DPH (>1.18x) monitor
    expect(
      live60Res.warnings.some(
        (w) => w.includes('ballistics-resonance-crater') && w.includes('[resonance_crater_anchor]: standalone Boss DPH'),
      ),
      '[R70-3] live #38 (>1.18x standalone Boss DPH) must warn',
    ).toBe(true);
    const tamed38 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('ballistics-resonance-crater', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'resonance_crater_anchor' ? { ...e, damageScalePerStack: 0.2 } : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      tamed38.warnings.some((w) => w.includes('[resonance_crater_anchor]: standalone Boss DPH')),
      '[R70-3] trimming #38 damageScalePerStack to 0.20 must clear Boss DPH warning',
    ).toBe(false);

    // 5. [R70-4 / #654 Slice AA] #47 twin_beam_filament flat DoT 2-target DPS (>1.25x) monitor (mawbore volley anchor fixed in #654 Slice AA)
    expect(
      live60Res.warnings.some(
        (w) => w.includes('chassis-twin-beam-filament') && w.includes('[twin_beam_filament]: flat DoT') && w.includes('ridgebreaker'),
      ),
      '[R70-4] live staged #47 must warn on 2-target flat DoT domination',
    ).toBe(true);

    // 6. [R71-2] #33 terminal_pierce_execution 3-target zero-refund EV domination (>1.18x) monitor
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('ballistics-terminal-execution') &&
          w.includes('[terminal_pierce_execution]: 3-target zero-refund EV') &&
          w.includes('ridgebreaker'),
      ),
      '[R71-2] live #33 (+30.5%..+40.1% 3-target zero-refund EV) must warn',
    ).toBe(true);

    // 7. [R71-3] #49 aegis_shield_discharge 60Hz Tier-3 empowered volley disparity (4/6 turrets pinned at 1 shot vs ashrain 4)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('survival-aegis-discharge') &&
          w.includes('[aegis_shield_discharge]: 60Hz Tier-3 empowered volley disparity') &&
          w.includes('ridgebreaker'),
      ),
      '[R71-3] live #49 (0.40s window pinning 4/6 turrets at 1 shot vs ashrain 4) must warn',
    ).toBe(true);

    // 8. [R71-5] #43 pain_shackle_link standalone linked DPH (>1.15x / Boss >1.12x) monitor
    expect(
      live60Res.warnings.some(
        (w) => w.includes('ballistics-pain-shackle') && w.includes('[pain_shackle_link]: standalone linked DPH'),
      ),
      '[R71-5] live #43 (1.232x linked / 1.188x Boss DPH) must warn',
    ).toBe(true);

    // 9. [R72-1] #26 cryo_inversion_redline shielded (0.62 DR) sustained Cryo-Redline DPS (>1.06x) monitor
    expect(
      live60Res.warnings.some(
        (w) => w.includes('chassis-cryo-inversion-core') && w.includes('[cryo_inversion_redline]: shielded sustained Cryo-Redline DPS'),
      ),
      '[R72-1] live #26 (+11.1%..+13.6% shielded sustained Cryo-Redline DPS on 5/5 turrets) must warn',
    ).toBe(true);

    // 10. [R72-2] #27 kiln_draft_bellows_tide Boss-exempt cycle DPS (>1.10x) monitor
    expect(
      live60Res.warnings.some(
        (w) => w.includes('tide-kiln-draft-bellows') && w.includes('[kiln_draft_bellows_tide]: Boss-exempt cycle DPS'),
      ),
      '[R72-2] live staged #27 (Boss-exempt flat burn + critMult cycle DPS >1.10x) must warn',
    ).toBe(true);

    // 11. [R72-4] #55 shoulder_autocannon_pair Boss-range / delayed_mortar net-negative monitor catching cinderlob alongside mawbore
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('chassis-shoulder-autocannon') &&
          w.includes('[shoulder_autocannon_pair]:') &&
          w.includes('cinderlob'),
      ),
      '[R72-4] live #55 must flag cinderlob alongside mawbore as net-negative trap',
    ).toBe(true);

    // 12. [R72-5] #23 quench_discharge_cone post-#619 Core Slice Z pooled 5x barrel_damage scaling & missing 吃整备 copy/hover disclosure
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('chassis-quench-discharge') &&
          w.includes('[quench_discharge_cone]: missing tuning-scaling'),
      ),
      '[R72-5] live #23 (post-#619 Slice Z tuningDamageBonus) omitting 吃整备 in draft/hover copy must warn',
    ).toBe(true);
    const boosted23 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('chassis-quench-discharge', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'quench_discharge_cone' ? { ...e, baseDamage: 140, damagePerVentedHeat: 5 } : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      boosted23.errors.some((e) => e.includes('[quench_discharge_cone]: max payload')),
      '[R72-5] #23 maxPayload=250 * 1.07 (5x barrel-rifling) = 267.5 > 250 must hard-error under pooled tuning scaling',
    ).toBe(true);

    // 13. [6V R1 P2-1/P2-2] Malformed negative critChance, shieldDamageReduction >= 1, Symbol cryoRedlineArmorShredBonus, and negative oddArmorShredBonus must fail cleanly without Infinity/TypeError/nonsensical ratios
    const negCrit27 = validateGameData({
      ...baseStaged60(),
      turrets: TURRETS.map((t) =>
        t.id === 'ridgebreaker' ? { ...t, stats: { ...t.stats, critChance: -2, critMultiplier: 1.5 } } : t,
      ),
    });
    expect(negCrit27.ok).toBe(false);
    expect(
      negCrit27.warnings.some(
        (w) => (w.includes('kiln_draft_bellows_tide') || w.includes('terminal_pierce_execution')) && w.includes('Infinity'),
      ),
      '[6V R1 P2-1] malformed negative critChance must never emit Infinityx warning on #27/#33',
    ).toBe(false);

    const badDrAndSym = validateGameData({
      ...baseStaged60(),
      ashlings: ASHLINGS.map((a) =>
        a.id === 'slag-carapace' ? { ...a, shieldDamageReduction: 1.5 } : a,
      ),
      cards: UPGRADE_CARDS.map((c) =>
        c.id === 'chassis-alternating-barrels'
          ? {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'alternating_salvo_polarity' ? { ...e, oddArmorShredBonus: -2 } : e,
                ),
              },
            }
          : c,
      ),
      expansionCards: patchStagedCard('chassis-cryo-inversion-core', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'cryo_inversion_redline'
              ? ({ ...e, cryoRedlineArmorShredBonus: Symbol('bad') as unknown as number })
              : e,
          ),
        },
      }) as StagedCard),
    });
    expect(badDrAndSym.ok, '[6V R1 P2-2] malformed shieldDamageReduction>=1, Symbol shred & negative oddArmorShredBonus must fail cleanly without throwing').toBe(false);
    expect(
      badDrAndSym.warnings.some((w) => w.includes('DR=150%') || w.includes('sh=-')),
      '[6V R1 P2-2] shieldDamageReduction >= 1 must be ignored by shielded monitors',
    ).toBe(false);
  });

  it('[Commit 6W / R73B-1,2,4,5] guards #25 burst-vent duty-cycle domination, #49/#50 solo 24 vs 36 barrier cap mismatch, #03+#59 overdrive erasure, and #11/#30 wiping #24/#38/#40/#57 knockback', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (id: string, fn: (c: StagedCard) => StagedCard) =>
      stagedBundle.expansionCards.map((c) => (c.id === id ? fn(c) : c));
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.errors).toEqual([]);

    // 1. [R73B-1] #25 slag_bleed_heat_band burst-vent main-gun duty cycle > 1.02x (strictly more shots + free AoE band)
    const warn25 = live60Res.warnings.find(
      (w) => w.includes('chassis-slag-bleed-cooler') && w.includes('[slag_bleed_heat_band]: burst-vent main-gun duty cycle'),
    );
    expect(
      warn25 !== undefined && warn25.includes('ridgebreaker') && warn25.includes('ashrain'),
      '[R73B-1] live #25 (0.85/1.45/0.25s) increasing burst-vent main-gun duty cycle > 1.02x must warn',
    ).toBe(true);
    const tamed25 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('chassis-slag-bleed-cooler', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'slag_bleed_heat_band'
              ? { ...e, firingCoolMultiplier: 0.72, ventingCoolMultiplier: 1.25, ceaseFireDelaySec: 0.35 }
              : e,
          ),
        },
      }) as StagedCard),
    });
    expect(
      tamed25.warnings.some((w) => w.includes('[slag_bleed_heat_band]: burst-vent main-gun duty cycle')),
      '[R73B-1] tightening #25 to 0.72/1.25/0.35s (duty <= 0.97x) must clear duty-cycle domination warning',
    ).toBe(false);

    // 2. [R73B-2] #49/#50 copy claiming solo cap 24 while minMaxBarrier=36 allows in-combat over-cap to 36 before silent tide-clear truncation
    expect(
      live60Res.warnings.some(
        (w) => w.includes('survival-aegis-discharge') && w.includes('in-combat solo cap mismatch'),
      ),
      '[R73B-2] live #49 claiming 单限 24 with minMaxBarrier=36 must warn on in-combat solo cap mismatch',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) => w.includes('survival-kinetic-bulwark-slam') && w.includes('in-combat solo cap mismatch'),
      ),
      '[R73B-2] live #50 claiming 单限24 with minMaxBarrier=36 must warn on in-combat solo cap mismatch',
    ).toBe(true);
    const honest49 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('survival-aegis-discharge', (c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('单限 24', '战内上限 36，跨潮单限 24'),
        },
      }) as StagedCard),
    });
    expect(
      honest49.warnings.some(
        (w) => w.includes('survival-aegis-discharge') && w.includes('in-combat solo cap mismatch'),
      ),
      '[R73B-2] disclosing 战内上限 36 in #49 copy must clear solo cap mismatch warning',
    ).toBe(false);

    // 3. [R73B-4] Generalized R68-4 guard catching co-draftable #03 + #59 weld_drone_bay (un-wipeable 24 barrier erasing 41.4%-42.1% of 50%-HP overdrive on ridgebreaker/ashrain)
    const warn0359 = live60Res.warnings.find(
      (w) =>
        w.includes('cross-card redline-adrenaline+high-barrier:') &&
        w.includes('survival-weld-drone-bay') &&
        w.includes('ridgebreaker'),
    );
    expect(
      warn0359 !== undefined,
      '[R73B-4] co-draftable #03 + #59 erasing 41.4%-42.1% of 50%-HP overdrive must warn',
    ).toBe(true);
    const fixed0359 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('survival-weld-drone-bay', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'survival-redline-adrenaline'],
        },
      }) as StagedCard),
    });
    expect(
      fixed0359.warnings.some(
        (w) => w.includes('cross-card redline-adrenaline+high-barrier:') && w.includes('survival-weld-drone-bay'),
      ),
      '[R73B-4] conflicting #59 with #03 must clear #03+#59 overdrive erasure warning',
    ).toBe(false);

    // 4. [R73B-5] Extended zero-kb+knockback-payoff catching #24/#38/#40/#57 alongside #04/#08/#09/#50
    const warnKb11 = live60Res.warnings.find(
      (w) => w.includes('cross-card zero-kb+knockback-payoff: ballistics-gravity-tether'),
    );
    expect(
      warnKb11 !== undefined &&
        warnKb11.includes('chassis-furnace-overpressure') &&
        warnKb11.includes('ballistics-resonance-crater') &&
        warnKb11.includes('ballistics-shatter-breach-charge') &&
        warnKb11.includes('ballistics-slag-mine-stake'),
      '[R73B-5] #11 zero-kb+knockback-payoff must surface #24/#38/#40/#57 expansion knockback wipes',
    ).toBe(true);

    // 5. [Commit 6W / #10] Reject pre-6W overpowered corpse_shrapnel_burst (40u / 11.5% / >72% / 0.84x) under true live dual-body-radius reach
    const opShrapnel = {
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'ballistics-shrapnel-deathburst'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [
                  {
                    kind: 'corpse_shrapnel_burst' as const,
                    radius: 40,
                    maxHpDamageRatio: 0.115,
                    armorShred: 0.32,
                    healthyTargetThreshold: 0.72,
                    healthyTargetDamageMultiplier: 0.84,
                  },
                ],
              },
            },
      ),
    };
    const opShrapRes = validateGameData(opShrapnel);
    expect(
      opShrapRes.ok,
      '[Commit 6W / #10] must reject pre-6W 40u / 11.5% / >72% / 0.84x overpowered shrapnel under true 2D dual-body-radius reach',
    ).toBe(false);
    expect(opShrapRes.errors.some((e) => e.includes('maxHpDamageRatio'))).toBe(true);
    expect(opShrapRes.errors.some((e) => e.includes('healthyTargetThreshold'))).toBe(true);
    expect(opShrapRes.errors.some((e) => e.includes('healthyTargetDamageMultiplier'))).toBe(true);
  });

  it('[Commit 6X / #09 1.35x + R75-1..4 + Slice AA/AC Sync + #13 Contract] activates #09 oddShieldDamageMultiplier=1.35 with copy-parity/deep-pierce/#07+#09/#40+#09 guards, closes R75-2..4, syncs Slice AA/AC, and validates #13 optional active-aegis fields', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    type StagedCard = (typeof stagedBundle.expansionCards)[number];
    const patchStagedCard = (id: string, fn: (c: StagedCard) => StagedCard) =>
      stagedBundle.expansionCards.map((c) => (c.id === id ? fn(c) : c));
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `live 60-card bundle must have 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. Live #09 alternating_salvo_polarity activates oddShieldDamageMultiplier = 1.35 with honest copy & clears pierce=0 shielded regression
    const card09 = UPGRADE_CARDS.find((c) => c.id === 'chassis-alternating-barrels')!;
    const eff09 = card09.ruleHook.effects[0]!;
    expect(eff09.kind).toBe('alternating_salvo_polarity');
    if (eff09.kind === 'alternating_salvo_polarity') {
      expect(eff09.oddShieldDamageMultiplier).toBeCloseTo(1.35, 6);
    }
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('card[chassis-alternating-barrels][alternating_salvo_polarity]: 2-shot shielded DPS') &&
          (w.includes('cinderlob') || w.includes('mawbore') || w.includes('tidereel')),
      ),
      '[Commit 6X / #09] active oddShieldDamageMultiplier=1.35 must clear pierce=0 shielded DPS regression on cinderlob/mawbore/tidereel',
    ).toBe(false);

    // 1b. [R75-1] Copy-parity hard ERROR when active oddShieldDamageMultiplier > 1 is omitted from ruleChangeSummary
    const silent09 = {
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'chassis-alternating-barrels'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: '奇数发为破甲膛（88% 伤害、+75% 破甲、击退归零），偶数发为重轰膛（112% 伤害、2.70x 击退、零破甲）。',
              },
            },
      ),
    };
    const silent09Res = validateGameData(silent09);
    expect(
      silent09Res.ok === false &&
        silent09Res.errors.some(
          (e) => e.includes('chassis-alternating-barrels') && e.includes('oddShieldDamageMultiplier'),
        ),
      '[R75-1] omitting active oddShieldDamageMultiplier from #09 ruleChangeSummary must hard-error',
    ).toBe(true);

    // 1c. [R75-1] Live cardVisualMeta.detailSummary omission, #07+#09 uncapped shield stacking, #40+#09 inversion, and ashlance deep-pierce regression
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('card[chassis-alternating-barrels][alternating_salvo_polarity]:') &&
          w.includes('cardVisualMeta.detailSummary'),
      ),
      '[R75-1] live #09 detailSummary omitting active oddShieldDamageMultiplier must warn',
    ).toBe(true);
    const { MAX_JOINT_CARD_SHIELD_DAMAGE_MULT } = await import('../src/sim/engine.ts');
    expect(
      MAX_JOINT_CARD_SHIELD_DAMAGE_MULT,
      '[#665 Slice AG / R75-1] live engine.ts joint #07x#09 shield-damage cap must stay <= 1.75x',
    ).toBeLessThanOrEqual(1.75);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card cold-bore+polarity-shield:')),
      '[#665 Slice AG / R75-1] joint #07+#09 capped at 1.70x (<= 1.75x) must clear uncapped shield-stacking warning',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) => w.includes('cross-card shatter-breach+polarity-shield:') && w.includes('1.269x'),
      ),
      '[R75-1] co-draftable #40 (0.94x) + #09 (1.35x) = 1.269x shield-tax inversion must warn',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('card[chassis-alternating-barrels][alternating_salvo_polarity]:') &&
          w.includes('deep-pierce') &&
          w.includes('ashlance'),
      ),
      '[R75-1] #09 deep-pierce monitor must catch ashlance pierce=4 shielded regression',
    ).toBe(true);

    // 2. [R75-2] Co-draftable #33 terminal-execution + #39 cluster-cinderlets mutual-sabotage trap
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card terminal-execution+cinderlets:') &&
          w.includes('ridgebreaker') &&
          w.includes('ashlance'),
      ),
      '[R75-2] co-draftable #33 + #39 mutual crit-clamp sabotage must warn',
    ).toBe(true);
    const fixed3339 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchStagedCard('ballistics-terminal-execution', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-cluster-cinderlets'],
        },
      }) as StagedCard),
    });
    expect(
      fixed3339.warnings.some((w) => w.includes('cross-card terminal-execution+cinderlets:')),
      '[R75-2] conflicting #33 with #39 must clear mutual-sabotage warning',
    ).toBe(false);

    // 3. [R75-3] #11/#30 zero-KB guard covers #35 overkill-concussion and #49 aegis-discharge
    const warnKb11 = live60Res.warnings.find((w) =>
      w.includes('cross-card zero-kb+knockback-payoff: ballistics-gravity-tether'),
    );
    expect(
      warnKb11 !== undefined &&
        warnKb11.includes('ballistics-overkill-concussion') &&
        warnKb11.includes('survival-aegis-discharge'),
      '[R75-3] #11 zero-kb+knockback-payoff must surface #35 overkill-concussion and #49 aegis-discharge knockback wipes',
    ).toBe(true);

    // 4. [R75-4] Generalized synergyPartnerIds trap-recommendation guard catches #07<->#24 and #59/#54->#52
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('chassis-cold-bore-chamber') &&
          w.includes('chassis-furnace-overpressure'),
      ),
      '[R75-4] #07 <-> #24 contradictory synergyPartnerIds must warn',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('survival-weld-drone-bay') &&
          w.includes('survival-trench-baffle'),
      ),
      '[R75-4] #59 -> #52 contradictory synergyPartnerIds must warn',
    ).toBe(true);

    // 5. [#654 Slice AA + #658 Slice AC Sync] Resolved mawbore warnings cleared on #47 (volley anchor) & #56 (2.875x close scatter)
    expect(
      live60Res.warnings.some((w) => w.includes('multi-pellet volley index-0 self-sabotage')),
      '[#654 Slice AA] #47 resolved volley index-0 self-sabotage warning must be cleared',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) => w.includes('[arc_pylon_beacon_deploy]:') && w.includes('multi-pellet 1-target relay DPS drops below 1.00x') && w.includes('mawbore'),
      ),
      '[#658 Slice AC] #56 mawbore close-range 2.875x scatter must clear multi-pellet 1-target relay trap warning',
    ).toBe(false);

    // 6. [#13 Core Slice AF Contract] Validate optional regenerating_aegis_plate rechargeCutOnKillSec / minRechargeSec / heatRefundOnBlock bounds
    const badAegis13 = {
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-ablative-plates'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [
                  {
                    kind: 'regenerating_aegis_plate' as const,
                    rechargeSec: 7.8,
                    maxHpMultiplier: 0.9,
                    rechargeCutOnKillSec: 2.5,
                    minRechargeSec: 0.5,
                    heatRefundOnBlock: 60,
                  },
                ],
              },
            },
      ),
    };
    const badAegis13Res = validateGameData(badAegis13);
    expect(badAegis13Res.ok).toBe(false);
    expect(badAegis13Res.errors.some((e) => e.includes('rechargeCutOnKillSec'))).toBe(true);
    expect(badAegis13Res.errors.some((e) => e.includes('minRechargeSec'))).toBe(true);
    expect(badAegis13Res.errors.some((e) => e.includes('heatRefundOnBlock'))).toBe(true);

    // Pair-requirement & upper-bound checks: rechargeCutOnKillSec > 0 requires minRechargeSec, and minRechargeSec cannot exceed rechargeSec
    const missingMinAegis13 = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-ablative-plates'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [
                  {
                    kind: 'regenerating_aegis_plate' as const,
                    rechargeSec: 7.8,
                    maxHpMultiplier: 0.9,
                    rechargeCutOnKillSec: 0.5,
                  },
                ],
              },
            },
      ),
    });
    expect(
      missingMinAegis13.ok === false && missingMinAegis13.errors.some((e) => e.includes('minRechargeSec is required')),
      '[#13 Contract] rechargeCutOnKillSec > 0 without minRechargeSec must hard-error',
    ).toBe(true);
    const overMaxMinAegis13 = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-ablative-plates'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: [
                  {
                    kind: 'regenerating_aegis_plate' as const,
                    rechargeSec: 7.8,
                    maxHpMultiplier: 0.9,
                    rechargeCutOnKillSec: 0.5,
                    minRechargeSec: 9.0,
                  },
                ],
              },
            },
      ),
    });
    expect(
      overMaxMinAegis13.ok === false && overMaxMinAegis13.errors.some((e) => e.includes('minRechargeSec must be in [1.50, rechargeSec]')),
      '[#13 Contract] minRechargeSec > rechargeSec must hard-error',
    ).toBe(true);

    const goodAegis13 = {
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-ablative-plates'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary:
                  '装备剥蚀护板抵消单次灰者攻击，7.8 秒未受击再生；击杀缩短 0.50 秒再生冷却（保底 2.0 秒），格挡排热 22 点；最大耐久降至 90%。',
                effects: [
                  {
                    kind: 'regenerating_aegis_plate' as const,
                    rechargeSec: 7.8,
                    maxHpMultiplier: 0.9,
                    rechargeCutOnKillSec: 0.5,
                    minRechargeSec: 2.0,
                    heatRefundOnBlock: 22,
                  },
                ],
              },
            },
      ),
    };
    expect(
      validateGameData(goodAegis13).ok,
      '[#13 Contract] valid optional active-aegis fields (0.50s / 2.0s / 22 heat) must pass validation',
    ).toBe(true);
  });

  it('[Commit 6Y / R76-1..5] guards #07 T0/cold-hover vs Redline hover, #07+#09 & 4x slag-coating+#09 shielded regressions, #47 mortar solo-Boss bypass, #28 pierce-reset sabotaging #29/#31, and #52->#50 barrier trap', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `live 60-card bundle must have 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. [R76-1] #07 cold_bore_burst Tier-0 continuous & Cold-Hover vs optimal zero-overheat Redline hover domination monitor
    const warn07Hover = live60Res.warnings.find(
      (w) =>
        w.includes('card[chassis-cold-bore-chamber][cold_bore_burst]:') &&
        w.includes('Tier-0/cold-hover DPS'),
    );
    expect(
      warn07Hover !== undefined && warn07Hover.includes('mawbore') && warn07Hover.includes('ashlance'),
      '[R76-1] live #07 must warn on Tier-0/cold-hover domination vs optimal zero-overheat Redline hover (incl. mawbore & ashlance)',
    ).toBe(true);
    const tamed07Res = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'chassis-cold-bore-chamber'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'cold_bore_burst'
                    ? { ...e, coldDamageMultiplier: 1.15, coldShieldDamageMultiplier: 1.0, coldArmorShredBonus: 0.1 }
                    : e,
                ),
              },
            },
      ),
    });
    expect(
      tamed07Res.warnings.some(
        (w) => w.includes('[cold_bore_burst]:') && w.includes('Tier-0/cold-hover DPS'),
      ),
      '[R76-1] trimming #07 cold multipliers must clear Tier-0/cold-hover domination warning',
    ).toBe(false);

    // 2. [R76-2] Post-#665 Slice AG (1.70x cap) #07+#09 & pooled 4x slag-coating+#09 2-shot shielded DPS regression monitors
    const warn0709Reg = live60Res.warnings.find(
      (w) =>
        w.includes('cross-card cold-bore+polarity-shield-regression:') &&
        w.includes('mawbore') &&
        w.includes('tidereel') &&
        w.includes('ashlance'),
    );
    expect(
      warn0709Reg,
      '[R76-2] #07 + #09 under 1.70x cap must warn on 2-shot shielded DPS regression across mawbore/tidereel/ashlance',
    ).toBeDefined();
    const warnSlag09Reg = live60Res.warnings.find(
      (w) =>
        w.includes('card[chassis-alternating-barrels][alternating_salvo_polarity]:') &&
        w.includes('pooled armor_penetration tuning') &&
        w.includes('cinderlob') &&
        w.includes('mawbore'),
    );
    expect(
      warnSlag09Reg,
      '[R76-2] 4x tuning-slag-coating + #09 must warn on 2-shot shielded DPS regression across all 4 eligible turrets',
    ).toBeDefined();
    const preservedShred09Res = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'chassis-alternating-barrels'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'alternating_salvo_polarity' ? { ...e, evenArmorShredMultiplier: 0.65 } : e,
                ),
              },
            },
      ),
    });
    expect(
      preservedShred09Res.warnings.some(
        (w) =>
          w.includes('cross-card cold-bore+polarity-shield-regression:') ||
          w.includes('pooled armor_penetration tuning'),
      ),
      '[R76-2] retaining even-shot shred (>=0.65x) on #09 must clear both shielded regression warnings',
    ).toBe(false);

    // 3. [R76-3 -> Commit 7B #705 Core Slice AJ Sync] #47 mortar solo-Boss bypass resolved via pre-sweep target-center anchoring; stale warning cleared
    expect(
      live60Res.warnings.some((w) => w.includes('[twin_beam_filament]: mortar blastRadius')),
      '[R76-3 / #705 AJ] resolved #47 mortar solo-target bypass warning must remain cleared',
    ).toBe(false);

    // 4. [R76-4 -> Commit 7B #705 Core Slice AJ Sync] #29 bankshot cumulative totalPiercedCount restored #29 <-> #28/#31 synergy; stale warnings cleared
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card bankshot-pierce-reset:')),
      '[R76-4 / #705 AJ] resolved #29 bankshot pierce-reset warning must remain cleared',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('ballistics-guardrail-bankshot') &&
          (w.includes('ballistics-skewer-rupture') || w.includes('ballistics-casing-bypass')),
      ),
      '[R76-4 / #705 AJ] restored #29 <-> #28/#31 synergy must not warn as anti-synergy trap',
    ).toBe(false);

    // 5. [R76-5] #52 trench_baffle_thorns barrier-asymmetry & synergyPartnerIds trap guard covers #50 kinetic_bulwark_slam
    const warn52Barrier = live60Res.warnings.find((w) => w.includes('cross-card trench-baffle+barrier:'));
    expect(
      warn52Barrier !== undefined && warn52Barrier.includes('survival-kinetic-bulwark-slam'),
      '[R76-5] #52 trench-baffle+barrier warning must include co-draftable #50 survival-kinetic-bulwark-slam',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('survival-trench-baffle') &&
          w.includes('survival-kinetic-bulwark-slam'),
      ),
      '[R76-5] #52 -> #50 contradictory synergyPartnerIds must warn',
    ).toBe(true);
  });

  it('[Commit 6Z / #682 Core Slice AI Contract] validates #12 optional farPierceBonus [1,2] integer bounds, enforces ruleChangeSummary copy parity, and monitors detailSummary UI drift', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const mutateSniper = (fn: (card: (typeof UPGRADE_CARDS)[number]) => (typeof UPGRADE_CARDS)[number]) => ({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) => (c.id === 'ballistics-sniper-horizon' ? fn(c) : c)),
    });
    const sniperWithFarPierce1 = (summary?: string) =>
      mutateSniper((c) => ({
        ...c,
        ruleHook: {
          ...c.ruleHook,
          ruleChangeSummary:
            summary ??
            '命中距炮台 650 单位以外的灰者时伤害提升至 116%、暴击率 +14%，且每发非跳弹直线弹首次远距命中（非塔盾阻穿）额外获得 +1 贯穿；但命中 300 单位以内的近身目标时伤害降至 76%（不适用于近距霰炮裂口、燃雷迫炮余烬与回旋投刃折潮）。',
          effects: c.ruleHook.effects.map((e) =>
            e.kind === 'long_range_acceleration' ? { ...e, farPierceBonus: 1 } : e,
          ),
        },
      }));

    // 1. Valid active farPierceBonus=1 with honest copy passes with 0 errors
    const validRes = validateGameData(sniperWithFarPierce1());
    expect(validRes.ok, `[Commit 6Z] valid farPierceBonus=1 with honest copy must pass: ${validRes.errors.join('; ')}`).toBe(
      true,
    );

    // 2. Schema bounds: invalid farPierceBonus (0, -1, 1.5, 3, NaN) must be rejected as hard errors
    for (const badBonus of [0, -1, 1.5, 3, Number.NaN]) {
      const badRes = validateGameData(
        mutateSniper((c) => ({
          ...c,
          ruleHook: {
            ...c.ruleHook,
            effects: c.ruleHook.effects.map((e) =>
              e.kind === 'long_range_acceleration' ? { ...e, farPierceBonus: badBonus } : e,
            ),
          },
        })),
      );
      expect(
        badRes.errors.some((e) => e.includes('farPierceBonus')),
        `[Commit 6Z] invalid farPierceBonus=${String(badBonus)} must produce hard error`,
      ).toBe(true);
    }

    // 3. Copy-parity hard error when ruleChangeSummary omits active farPierceBonus wording or uses wrong number (must NOT be fooled by '+14%' crit wording!)
    for (const badSummary of [
      '命中距炮台 650 单位以外的灰者时伤害提升至 116% 且暴击率 +14%；但命中 300 单位以内的近身目标时伤害降至 76%。',
      '命中距炮台 650 单位以外的灰者时伤害提升至 116%、暴击率 +14% 并附带远距贯穿效果；近身降至 76%。',
      '命中距炮台 650 单位以外的灰者时伤害提升至 116%、暴击率 +14%、远距首击额外 +2 贯穿；近身降至 76%。',
    ]) {
      const badCopyRes = validateGameData(sniperWithFarPierce1(badSummary));
      expect(
        badCopyRes.errors.some(
          (e) =>
            e.includes('ballistics-sniper-horizon') && e.includes('farPierceBonus') && e.includes('ruleChangeSummary'),
        ),
        `[Commit 6Z] ruleChangeSummary "${badSummary}" must produce hard error (never fooled by +14%)`,
      ).toBe(true);
    }

    // 4. UI hover detailSummary monitor: warns when cardVisualMeta omits +1 贯穿 or uses wrong +2 (never fooled by +14%), clears once synced
    for (const badDetail of [
      '远距命中：伤 116%、暴击 +14% · 近身命中：伤降至 76% · 互斥焊修机蜂坞',
      '远距命中：伤 116%、暴击 +14%、附带贯穿 · 近身命中：伤降至 76% · 互斥焊修机蜂坞',
      '远距命中：伤 116%、暴击 +14%、贯穿 +2 · 近身命中：伤降至 76% · 互斥焊修机蜂坞',
    ]) {
      const unsyncedMetaRes = validateGameData({
        ...sniperWithFarPierce1(),
        cardVisualMeta: {
          ...cardsExpMod.BASE_CARD_VISUAL_META_BY_ID,
          'ballistics-sniper-horizon': {
            ...cardsExpMod.BASE_CARD_VISUAL_META_BY_ID['ballistics-sniper-horizon']!,
            detailSummary: badDetail,
          },
        },
      });
      expect(
        unsyncedMetaRes.warnings.some(
          (w) =>
            w.includes('ballistics-sniper-horizon') &&
            w.includes('cardVisualMeta.detailSummary omits active farPierceBonus'),
        ),
        `[Commit 6Z] unsynced detailSummary "${badDetail}" must warn on missing/mismatched farPierceBonus`,
      ).toBe(true);
    }

    const syncedMetaRes = validateGameData({
      ...sniperWithFarPierce1(),
      cardVisualMeta: {
        ...cardsExpMod.BASE_CARD_VISUAL_META_BY_ID,
        'ballistics-sniper-horizon': {
          ...cardsExpMod.BASE_CARD_VISUAL_META_BY_ID['ballistics-sniper-horizon']!,
          detailSummary: '远距命中：伤 116%、暴击 +14%、贯穿 +1 · 近身命中：伤降至 76% · 互斥焊修机蜂坞',
        },
      },
    });
    expect(
      syncedMetaRes.warnings.some(
        (w) =>
          w.includes('ballistics-sniper-horizon') &&
          w.includes('cardVisualMeta.detailSummary omits active farPierceBonus'),
      ),
      '[Commit 6Z] synced cardVisualMeta.detailSummary must clear farPierceBonus UI drift warning',
    ).toBe(false);
  });

  it('[Commit 7A / R77-1..5] guards #12 farPierce+#33 terminal clash, #20 discrete-STK & EHP monitors, #15 non-overheat & anti-synergy guards, tames tuning-slag-coating (0.06 + <=5.0x bottleneck cap), and monitors #13 Slice AF detailSummary drift', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7A] live 60-card bundle must have 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. [R77-1 -> Commit 7B #706 Core Slice AM Sync] #12 active farPierceBonus=1 now runs AFTER #33 isLinearTerminal (positive synergy); stale clash warning cleared
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card sniper-far-pierce+terminal-execution:')),
      '[R77-1 / #706 AM] live #12 farPierceBonus=1 + #33 is now positive synergy and must not emit stale clash warning',
    ).toBe(false);

    // 2. [R77-2 -> Commit 7J LIVE #20 killHeatRefund=1.0] #20 tide-glass-bounty keeps live 1.10x (preserving CORE20 3bff820e);
    //    live activation of killHeatRefund=1.0 retires the awaiting-kill-payoff warnings while synthetic dormant (killHeatRefund: undefined) still exercises them non-vacuously!
    const glassCard = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!;
    expect(glassCard.draftPolicy.excludedTurrets).toEqual(['ridgebreaker']);
    const glassEff = glassCard.ruleHook.effects[0]!;
    expect(glassEff.kind).toBe('mutual_fragility_pact');
    if (glassEff.kind === 'mutual_fragility_pact') {
      expect(glassEff.enemySpeedMultiplier).toBeCloseTo(1.1, 6);
      expect(glassEff.killHeatRefund).toBeCloseTo(0.75, 6);
    }
    const dormantGlass20 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'tide-glass-bounty'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'mutual_fragility_pact'
                    ? {
                        kind: 'mutual_fragility_pact' as const,
                        enemyHpMultiplier: e.enemyHpMultiplier,
                        incomingDamageMultiplier: e.incomingDamageMultiplier,
                        enemySpeedMultiplier: e.enemySpeedMultiplier,
                      }
                    : e,
                ),
              },
            },
      ),
    });
    expect(
      dormantGlass20.warnings.some(
        (w) =>
          w.includes('card[tide-glass-bounty][mutual_fragility_pact]:') &&
          w.includes('discrete STK') &&
          w.includes('cinderlob') &&
          w.includes('mawbore'),
      ),
      '[R77-2] dormant #20 (without killHeatRefund) must warn on >=70% discrete-STK zero-savings traps for cinderlob & mawbore',
    ).toBe(true);
    const exclGlass20 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'tide-glass-bounty'
          ? c
          : {
              ...c,
              draftPolicy: { ...c.draftPolicy, excludedTurrets: ['ridgebreaker', 'cinderlob', 'mawbore'] },
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'mutual_fragility_pact'
                    ? {
                        kind: 'mutual_fragility_pact' as const,
                        enemyHpMultiplier: e.enemyHpMultiplier,
                        incomingDamageMultiplier: e.incomingDamageMultiplier,
                        enemySpeedMultiplier: e.enemySpeedMultiplier,
                      }
                    : e,
                ),
              },
            },
      ),
    });
    expect(
      exclGlass20.warnings.some((w) => w.includes('tide-glass-bounty') && w.includes('discrete STK')),
      '[R77-2] excluding cinderlob & mawbore clears the discrete-STK overkill warning',
    ).toBe(false);
    expect(
      dormantGlass20.warnings.some(
        (w) =>
          w.includes('card[tide-glass-bounty][mutual_fragility_pact]:') &&
          w.includes('0.8580x') &&
          w.includes('effective-hull'),
      ),
      '[R77-2] dormant #20 (0.8580 pressure > 0.8000 effective-hull) must emit continuous effective-hull-vs-pressure monitoring warning',
    ).toBe(true);

    // 3. [R77-3] #15 survival-reactive-counterbarrage monitors live 0.28s non-overheat DPS traps (mawbore + ashlance) & #15->#03/#05 anti-synergy recommendations
    const counter15 = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
    const eff15 = counter15.ruleHook.effects[0]!;
    expect(eff15.kind).toBe('hit_triggered_counter_salvo');
    if (eff15.kind === 'hit_triggered_counter_salvo') {
      expect(eff15.fireStaggerSec).toBeCloseTo(0.28, 6);
      expect(eff15.heatRefundOnHit).toBeCloseTo(3.0, 6);
      expect(eff15.counterCooldownSec).toBeCloseTo(0.7, 6);
      expect(eff15.counterDamageMultiplier).toBeCloseTo(0.68, 6);
    }
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('card[survival-reactive-counterbarrage][hit_triggered_counter_salvo]:') &&
          w.includes('mawbore(83.8%,1-pellet)') &&
          w.includes('non-overheat'),
      ),
      '[R77-3] live #15 (0.28s) must warn on mawbore single-pellet / non-overheat stagger DPS trap (83.8%)',
    ).toBe(true);
    const highStagger15 = validateGameData({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-reactive-counterbarrage'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'hit_triggered_counter_salvo' ? { ...e, fireStaggerSec: 0.4 } : e,
                ),
              },
            },
      ),
    });
    expect(
      highStagger15.warnings.some(
        (w) =>
          w.includes('card[survival-reactive-counterbarrage][hit_triggered_counter_salvo]:') &&
          w.includes('ashlance'),
      ),
      '[R77-3] raising #15 stagger to 0.40s must also catch ashlance single-shot stagger regression',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('survival-reactive-counterbarrage') &&
          w.includes('survival-redline-adrenaline'),
      ),
      '[R77-3] #15 -> #03 contradictory synergyPartnerIds must warn',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('survival-reactive-counterbarrage') &&
          w.includes('ballistics-ricochet-edge'),
      ),
      '[R77-3] #15 -> #05 contradictory synergyPartnerIds must warn',
    ).toBe(true);

    // 4. [R77-4] tuning-slag-coating calibrated to armorShredBonus=0.06 (4x=0.24, +0.99% >= +0.98% R70-2 floor, 4.32x <= 5.0x carapace cap); regressing to 0.08 hard-errors
    const slagTuning = FIELD_TUNINGS.find((t) => t.id === 'tuning-slag-coating')!;
    expect(slagTuning.effect.kind).toBe('armor_penetration');
    if (slagTuning.effect.kind === 'armor_penetration') {
      expect(slagTuning.effect.armorShredBonus).toBeCloseTo(0.06, 6);
    }
    expect(slagTuning.summary).toContain('+6%');
    const overDomSlag = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS.map((t) =>
        t.id === 'tuning-slag-coating'
          ? { ...t, effect: { kind: 'armor_penetration' as const, armorShredBonus: 0.08 } }
          : t,
      ),
    });
    expect(
      overDomSlag.errors.some(
        (e) => e.includes('tuning-slag-coating') && e.includes('shielded bottleneck') && e.includes('5.0'),
      ),
      '[R77-4] regressing tuning-slag-coating to 0.08 (5.76x > 5.0x barrel_damage on carapace) must hard-error',
    ).toBe(true);

    // 5. [R77-5] #13 active Core Slice AF fields (rechargeCutOnKillSec / heatRefundOnBlock) enforce ruleChangeSummary copy parity & monitor cardVisualMeta.detailSummary drift
    const makeActiveAegis13 = (summary?: string) => ({
      ...cloneBundle(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-ablative-plates'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary:
                  summary ??
                  '装备剥蚀护板抵消单次灰者攻击，7.8 秒未受击再生；每次击杀缩短 0.50 秒再生冷却（保底 2.0 秒），护板格挡同步排热 22 点；最大耐久降至 90%。',
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'regenerating_aegis_plate'
                    ? { ...e, rechargeCutOnKillSec: 0.5, minRechargeSec: 2.0, heatRefundOnBlock: 22 }
                    : e,
                ),
              },
            },
      ),
    });
    expect(validateGameData(makeActiveAegis13()).ok, '[R77-5] active #13 with honest copy must pass').toBe(true);
    expect(
      validateGameData(
        makeActiveAegis13(
          '装备剥蚀护板抵消单次灰者攻击，7.8 秒未受击再生；每次击杀缩短 0.5 秒再生冷却（保底 2.0 秒），护板格挡同步排热 22.0 点；最大耐久降至 90%。',
        ),
      ).ok,
      '[R77-5] active #13 with single-decimal integer formatting ("0.5" / "22.0") must pass',
    ).toBe(true);
    for (const badSummary13 of [
      '装备剥蚀护板抵消单次灰者攻击，7.8 秒未受击再生；最大耐久降至 90%。',
      '装备剥蚀护板抵消单次灰者攻击，7.8 秒未受击再生；击杀缩短 0.50 秒再生冷却（保底 2.0 秒），最大耐久降至 90%。',
      '装备剥蚀护板抵消单次灰者攻击，7.8 秒未受击再生；格挡排热 22 点，最大耐久降至 90%。',
      '装备剥蚀护板抵消单次灰者攻击，7.8 秒未受击再生；击杀缩短 0.50 秒再生冷却，护板格挡同步排热 220 点；最大耐久降至 90%。',
    ]) {
      const bad13Res = validateGameData(makeActiveAegis13(badSummary13));
      expect(
        bad13Res.errors.some((e) => e.includes('survival-ablative-plates') && e.includes('ruleChangeSummary')),
        `[R77-5] active #13 ruleChangeSummary "${badSummary13}" omitting kill-cut or heat-refund must hard-error`,
      ).toBe(true);
    }
    const unsynced13Meta = validateGameData({
      ...makeActiveAegis13(),
      cardVisualMeta: {
        ...cardsExpMod.BASE_CARD_VISUAL_META_BY_ID,
        'survival-ablative-plates': {
          ...cardsExpMod.BASE_CARD_VISUAL_META_BY_ID['survival-ablative-plates']!,
          detailSummary: '完全抵消 1 次灰者攻击（不挡过热自灼）· 7.8 秒未受击再生 · 最大耐久降至 90%',
        },
      },
    });
    expect(
      unsynced13Meta.warnings.some(
        (w) =>
          w.includes('survival-ablative-plates') &&
          w.includes('cardVisualMeta.detailSummary omits active Slice AF'),
      ),
      '[R77-5] unsynced #13 cardVisualMeta.detailSummary must warn on missing kill-cut/heat-refund wording',
    ).toBe(true);
    const synced13Meta = validateGameData({
      ...makeActiveAegis13(),
      cardVisualMeta: {
        ...cardsExpMod.BASE_CARD_VISUAL_META_BY_ID,
        'survival-ablative-plates': {
          ...cardsExpMod.BASE_CARD_VISUAL_META_BY_ID['survival-ablative-plates']!,
          detailSummary:
            '完全抵消 1 次灰者攻击（格挡排热 22）· 7.8 秒再生（击杀缩 0.5 秒、底 2 秒）· 最大耐久降至 90%',
        },
      },
    });
    expect(
      synced13Meta.warnings.some(
        (w) =>
          w.includes('survival-ablative-plates') &&
          w.includes('cardVisualMeta.detailSummary omits active Slice AF'),
      ),
      '[R77-5] synced #13 cardVisualMeta.detailSummary must clear UI drift warning',
    ).toBe(false);
  });

  it('[Commit 7B / LIVE #12 farPierceBonus=1 + #705 AJ / #706 AM Sync + R78-1..4] activates #12 farPierceBonus=1 with honest copy, clears resolved #47/#29/#12+#33 warnings, and guards R78-1..4', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7B] live 60-card bundle must have 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. LIVE #12 ballistics-sniper-horizon activates farPierceBonus=1 (#682 Slice AI + #706 Slice AM green light) with honest copy & CORE20 bit-identical
    const sniper12 = UPGRADE_CARDS.find((c) => c.id === 'ballistics-sniper-horizon')!;
    const eff12 = sniper12.ruleHook.effects[0]!;
    expect(eff12.kind).toBe('long_range_acceleration');
    if (eff12.kind === 'long_range_acceleration') {
      expect(eff12.farPierceBonus).toBe(1);
    }
    expect(sniper12.ruleHook.ruleChangeSummary).toContain('+1');
    expect(sniper12.ruleHook.ruleChangeSummary).toContain('贯穿');
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('ballistics-sniper-horizon') &&
          w.includes('cardVisualMeta.detailSummary omits active farPierceBonus'),
      ),
      '[Commit 7B] live #12 farPierceBonus=1 must flag unsynced cardVisualMeta.detailSummary UI drift until @tide-cards syncs',
    ).toBe(true);

    // 2. Sync #705 Core Slice AJ (R76-3 #47 mortar anchor & R76-4 #29 cumulative pierce) & #706 Core Slice AM (R77-1 #12+#33 positive synergy): 0 stale warnings
    expect(
      live60Res.warnings.some((w) => w.includes('[twin_beam_filament]: mortar blastRadius')),
      '[Commit 7B / #705 AJ] resolved #47 mortar anchor warning must be cleared',
    ).toBe(false);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card bankshot-pierce-reset:')),
      '[Commit 7B / #705 AJ] resolved #29 bankshot pierce-reset warning must be cleared',
    ).toBe(false);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card sniper-far-pierce+terminal-execution:')),
      '[Commit 7B / #706 AM] resolved #12+#33 clash warning must be cleared (now positive synergy)',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('ballistics-guardrail-bankshot') &&
          (w.includes('ballistics-skewer-rupture') || w.includes('ballistics-casing-bypass')),
      ),
      '[Commit 7B / #705 AJ] #29 <-> #28/#31 restored synergy must no longer warn as anti-synergy trap',
    ).toBe(false);

    // 3. [R78-1 -> Retired in Commit 7D by #714 Core Slice AP@670c43b2] #40 shatter_breach_charge now gates recursion on damageSource==='shatter_breach_cone'
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card shatter-breach-shrapnel-depth:')),
      '[Commit 7D / #714 AP] retired R78-1 #40 warning stays cleared',
    ).toBe(false);

    // 4. [R78-2] #44 capacitor_five_hit_strike wiping #19 split-harvest crit payoff & #21 4-shot<5-hit window mismatch + bidirectional synergyPartnerIds traps
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card capacitor-strike+split-harvest:') &&
          w.includes('ballistics-capacitor-strike') &&
          w.includes('tide-split-harvest'),
      ),
      '[R78-2] live #44 + #19 co-draft must warn on crit payoff erasure (-88%..-96%)',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card capacitor-strike+gearshift-window:') &&
          w.includes('ballistics-capacitor-strike') &&
          w.includes('chassis-gearshift-surge'),
      ),
      '[R78-2] live #44 (hitsRequired=5) + #21 (maxShots=4) co-draft must warn on 0% crit conversion window mismatch',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('ballistics-capacitor-strike') &&
          w.includes('tide-split-harvest'),
      ),
      '[R78-2] #44 <-> #19 contradictory synergyPartnerIds must warn',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('ballistics-capacitor-strike') &&
          w.includes('chassis-gearshift-surge'),
      ),
      '[R78-2] #44 <-> #21 contradictory synergyPartnerIds must warn',
    ).toBe(true);

    // 5. [R78-3] #33 terminal_pierce_execution + #28 skewer_rupture_ramp dual-regime failure & #33->#28/#29 synergyPartnerIds traps
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card terminal-execution+skewer-rupture:') &&
          w.includes('ballistics-terminal-execution') &&
          w.includes('ballistics-skewer-rupture'),
      ),
      '[R78-3] live #33 + #28 co-draft must warn on n=3 stat-crush & n=6 pierce truncation collapse',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('ballistics-terminal-execution') &&
          w.includes('ballistics-skewer-rupture'),
      ),
      '[R78-3] #33 -> #28 contradictory synergyPartnerIds must warn',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('ballistics-terminal-execution') &&
          w.includes('ballistics-guardrail-bankshot'),
      ),
      '[R78-3] #33 -> #29 contradictory synergyPartnerIds must warn',
    ).toBe(true);

    // 6. [R78-4 -> Retired in Commit 7D by #714 Core Slice AP@670c43b2] #51 syncSlagPlateBarrierCapExpansion restores maxHpMultiplier<1 commutativity
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card slag-plate-maxhp-order-desync:')),
      '[Commit 7D / #714 AP] retired R78-4 #51 warning stays cleared',
    ).toBe(false);

    // 7. Non-vacuous clear proofs: resolving each R78-1..4 trigger clears its respective cross-card monitor cleanly
    const patchExp = (id: string, fn: (c: (typeof stagedBundle.expansionCards)[number]) => (typeof stagedBundle.expansionCards)[number]) =>
      stagedBundle.expansionCards.map((c) => (c.id === id ? fn(c) : c));
    const clearedR78 = validateGameData({
      ...baseStaged60(),
      expansionCards: patchExp('ballistics-shatter-breach-charge', (c) => ({
        ...c,
        draftPolicy: {
          ...c.draftPolicy,
          conflictsWithCardIds: [
            ...(c.draftPolicy.conflictsWithCardIds ?? []),
            'ballistics-shred-resonance',
            'ballistics-overkill-concussion',
            'chassis-shoulder-autocannon',
            'chassis-thermal-sink-tower',
          ],
        },
      }))
        .map((c) =>
          c.id === 'ballistics-capacitor-strike'
            ? {
                ...c,
                draftPolicy: {
                  ...c.draftPolicy,
                  conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'tide-split-harvest', 'chassis-gearshift-surge'],
                },
              }
            : c,
        )
        .map((c) =>
          c.id === 'ballistics-terminal-execution'
            ? {
                ...c,
                draftPolicy: {
                  ...c.draftPolicy,
                  conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-skewer-rupture'],
                },
              }
            : c,
        )
        .map((c) =>
          c.id === 'survival-slag-plate-converter'
            ? {
                ...c,
                draftPolicy: {
                  ...c.draftPolicy,
                  conflictsWithCardIds: [
                    ...(c.draftPolicy.conflictsWithCardIds ?? []),
                    'survival-ablative-plates',
                    'survival-emergency-bulkhead',
                  ],
                },
              }
            : c,
        ),
    });
    expect(clearedR78.warnings.some((w) => w.includes('cross-card shatter-breach-shrapnel-depth:'))).toBe(false);
    expect(clearedR78.warnings.some((w) => w.includes('cross-card capacitor-strike+split-harvest:'))).toBe(false);
    expect(clearedR78.warnings.some((w) => w.includes('cross-card capacitor-strike+gearshift-window:'))).toBe(false);
    expect(clearedR78.warnings.some((w) => w.includes('cross-card terminal-execution+skewer-rupture:'))).toBe(false);
    expect(clearedR78.warnings.some((w) => w.includes('cross-card slag-plate-maxhp-order-desync:'))).toBe(false);
  });

  it('[Commit 7C / #708 Core Slice AO Contract + R79-1..5] validates #14 optional post-hold empower schema/copy/hover guards (dormant pending Core Slice AR R80-1/R80-2) and closes all 5 R79-1..5 monitors', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7C] live 60-card bundle must have 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. [Commit 7C -> Commit 7K LIVE #14] Live #14 now activates 1.25s / 1.22x / +15% shred / 4-volley post-hold empower;
    //    synthetic 1.5s / 1.28x / +15% shred empower still passes with honest copy and warns on unsynced cardVisualMeta.detailSummary UI drift.
    const card14 = UPGRADE_CARDS.find((c) => c.id === 'survival-recoil-bulwark')!;
    const eff14 = card14.ruleHook.effects[0]!;
    expect(eff14.kind).toBe('hold_fire_field_repair');
    if (eff14.kind === 'hold_fire_field_repair') {
      expect(eff14.postHoldEmpowerSec).toBeCloseTo(1.25, 6);
      expect(eff14.postHoldDamageMultiplier).toBeCloseTo(1.22, 6);
      expect(eff14.postHoldArmorShredBonus).toBeCloseTo(0.15, 6);
      expect(eff14.postHoldMaxVolleys).toBe(4);
    }
    const mutate14 = (patch: Record<string, unknown>, summary?: string, includeVisualMeta = false) => ({
      ...(includeVisualMeta ? baseStaged60() : cloneBundle()),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-recoil-bulwark'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ...(summary !== undefined ? { ruleChangeSummary: summary } : {}),
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'hold_fire_field_repair' ? ({ ...e, ...patch } as CardEffect) : e,
                ),
              },
            },
      ),
    });
    const honestEmpowerSummary =
      '射程内存在灰者、本潮已开火或已受击且非过热状态下，回膛后主动连续停火满 0.50 秒启动野战焊修（6.8 耐久/秒，单潮上限 18 点）；真实焊修后重启主炮开火获 1.50 秒校膛强化（至多 6 发，伤害 128%、破甲 +15%）；但潮间自动修复削减至 70%。';
    const synthActive14 = validateGameData(
      mutate14(
        { postHoldEmpowerSec: 1.5, postHoldDamageMultiplier: 1.28, postHoldArmorShredBonus: 0.15, postHoldMaxVolleys: 6 },
        honestEmpowerSummary,
        true,
      ),
    );
    expect(
      synthActive14.ok,
      `[Commit 7C / #708 AO] valid active #14 empower with honest copy must pass with 0 errors: ${synthActive14.errors.join('; ')}`,
    ).toBe(true);
    expect(
      synthActive14.warnings.some(
        (w) =>
          w.includes('survival-recoil-bulwark') &&
          w.includes('cardVisualMeta.detailSummary omits active post-hold empower'),
      ),
      '[Commit 7C / #708 AO] active #14 empower must warn on unsynced cardVisualMeta.detailSummary UI drift until @tide-cards syncs',
    ).toBe(true);

    // 1b. Schema bounds & cross-field guards on optional postHoldEmpower fields
    for (const badPatch of [
      { postHoldEmpowerSec: -0.5 },
      { postHoldEmpowerSec: 2.5 },
      { postHoldDamageMultiplier: 0.9 },
      { postHoldDamageMultiplier: 1.5 },
      { postHoldArmorShredBonus: -0.05 },
      { postHoldArmorShredBonus: 0.3 },
      { postHoldEmpowerSec: 1.5, postHoldDamageMultiplier: 1.0, postHoldArmorShredBonus: 0 },
      { postHoldEmpowerSec: 0, postHoldDamageMultiplier: 1.25, postHoldArmorShredBonus: 0 },
    ]) {
      const badRes = validateGameData(mutate14(badPatch, honestEmpowerSummary));
      expect(
        badRes.errors.some((e) => e.includes('hold_fire_field_repair')),
        `[Commit 7C / #708 AO] invalid #14 empower patch ${JSON.stringify(badPatch)} must hard-error`,
      ).toBe(true);
    }
    const omittedCopy14 = validateGameData(
      mutate14(
        { postHoldEmpowerSec: 1.5, postHoldDamageMultiplier: 1.28, postHoldArmorShredBonus: 0.15 },
        '射程内存在灰者、本潮已开火或已受击且非过热状态下，主动连续停火满 0.50 秒后启动野战焊修，每秒回复 6.8 炮体耐久（单潮上限 18 点）；潮间自动修复削减至 70%。',
      ),
    );
    expect(
      omittedCopy14.errors.some(
        (e) => e.includes('survival-recoil-bulwark') && e.includes('ruleChangeSummary'),
      ),
      '[Commit 7C / #708 AO] active #14 empower omitting duration/damage/shred in ruleChangeSummary must hard-error',
    ).toBe(true);

    // 2. [R79-1 -> Retired in Commit 7F by Core Slice AQ@998ccb5a] linear #12+#33 capped to 1 non-kill terminal execution (engine.ts:9701-9719,11933-11941)
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card sniper-far-pierce+terminal-double-crit:')),
      '[Commit 7F / Core Slice AQ] retired R79-1 warning stays cleared',
    ).toBe(false);

    // 3. [R79-2] #60 gravity_barricade_rig + #34 rail_corridor_protocol_tide dual-rail <60px DR deletion monitor
    const warn792 = live60Res.warnings.find((w) =>
      w.includes('cross-card barricade+rail-corridor-dr-collapse:'),
    );
    expect(
      warn792 !== undefined &&
        warn792.includes('tide-gravity-barricade-rig') &&
        warn792.includes('tide-rail-corridor-protocol'),
      '[R79-2] live #60 + #34 co-draft must warn on collapsing rails <60px and shutting off 12% mutual DR while barricades live',
    ).toBe(true);

    // 4. [R79-3] #29 guardrail_bankshot_ricochet stale pierce-reset copy monitor post-#705 AJ
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('ballistics-guardrail-bankshot') &&
          w.includes('stale pierce-reset copy'),
      ),
      '[R79-3] live #29 ruleChangeSummary claiming 重置贯穿递增计数 post-#705 AJ must warn on copy-vs-actual split',
    ).toBe(true);

    // 5. [R79-4 -> Retired in Commit 7F by Core Slice AQ@998ccb5a] #13 blocks only contact breach while #41 blast lands separately (engine.ts:22083-22116)
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card volatile-ashfall+aegis-double-hit:')),
      '[Commit 7F / Core Slice AQ] retired R79-4 warning stays cleared',
    ).toBe(false);

    // 6. [R79-5] #31 casing_bypass_core Relic discrete STK zero-shot-saved trap on shielded heavy-shell target (ridgebreaker/mawbore)
    const warn795 = live60Res.warnings.find(
      (w) =>
        w.includes('ballistics-casing-bypass') &&
        w.includes('discrete STK saves 0 shots on shielded heavy-shell target'),
    );
    expect(
      warn795 !== undefined &&
        warn795.includes('ridgebreaker(4->4)') &&
        warn795.includes('mawbore(2->2)'),
      '[R79-5] live #31 Relic must warn on 0-shot-saved discrete STK trap on ridgebreaker & mawbore vs shielded heavy-shell target',
    ).toBe(true);

    // 7. Non-vacuous clear proofs for R79-1..4 + zero non-cross-card uppercase EHP regression
    const clearedR79 = validateGameData({
      ...baseStaged60(),
      expansionCards: stagedBundle.expansionCards.map((c) => {
        if (c.id === 'ballistics-terminal-execution') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-sniper-horizon'],
            },
          };
        }
        if (c.id === 'tide-gravity-barricade-rig') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'tide-rail-corridor-protocol'],
            },
          };
        }
        if (c.id === 'ballistics-guardrail-bankshot') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('重置贯穿递增计数', '保留累计贯穿层数'),
            },
          } as (typeof stagedBundle.expansionCards)[number];
        }
        if (c.id === 'tide-volatile-ashfall') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'survival-ablative-plates'],
            },
          };
        }
        return c;
      }),
    });
    expect(clearedR79.warnings.some((w) => w.includes('cross-card sniper-far-pierce+terminal-double-crit:'))).toBe(false);
    expect(clearedR79.warnings.some((w) => w.includes('cross-card barricade+rail-corridor-dr-collapse:'))).toBe(false);
    expect(clearedR79.warnings.some((w) => w.includes('stale pierce-reset copy'))).toBe(false);
    expect(clearedR79.warnings.some((w) => w.includes('cross-card volatile-ashfall+aegis-double-hit:'))).toBe(false);
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7C] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
    expect(
      live60Res.warnings.filter((w) => (w.startsWith('card[') || w.startsWith('expansionCard[')) && w.includes('slag-carapace')),
      '[Commit 7C] card warnings must not leak ashling ID slag-carapace into sister-team validateGameData filters',
    ).toEqual([]);
  });

  it('[Commit 7D / #714 Core Slice AP Sync + R80-1..4] retires resolved R78-1/R78-3(tidereel)/R78-4 warnings and guards R80-1..4 (#14 reload feathering & overheat clear, #10 shrapnelDepth=2 swallow, #12 linear multi-pierce amp)', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7D] live 60-card bundle must have 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. Sync #714 Core Slice AP@670c43b2: retired R78-1 (#40 shrapnelDepth>=2 & #40->#46/#35 traps), R78-3 tidereel double-terminal text, and R78-4 (#51 ventBarrierMax desync)
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card shatter-breach-shrapnel-depth:')),
      '[Commit 7D / #714 AP] resolved R78-1 #40 shrapnelDepth>=2 cross-card warning must be retired',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('ballistics-shatter-breach-charge') &&
          (w.includes('ballistics-shred-resonance') || w.includes('ballistics-overkill-concussion')),
      ),
      '[Commit 7D / #714 AP] resolved R78-1 #40 -> #46/#35 synergyPartnerIds warnings must be retired',
    ).toBe(false);
    const warn783 = live60Res.warnings.find((w) =>
      w.includes('cross-card terminal-execution+skewer-rupture:'),
    );
    expect(
      warn783 !== undefined && !warn783.includes('tidereel double terminal crit'),
      '[Commit 7D / #714 AP] R78-3 #33+#28 monitor must retain n=3/n=6 warning while dropping resolved tidereel double-terminal clause',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card slag-plate-maxhp-order-desync:')),
      '[Commit 7D / #714 AP] resolved R78-4 #51 ventBarrierMax order-desync warning must be retired',
    ).toBe(false);

    // 2-3. [R80-1/R80-2/R80-3 -> Retired in Commit 7G by #735 Core Slice AR@629d1a25]
    //      - R80-1 closed by engine.ts:498,8778-8803 (weaponReadyToFire + >=1.5 HP realized weld)
    //      - R80-2 closed by engine.ts:1056-1061,2508 clearFieldRepairEmpowerAll(cm) inside enterTurretOverheat
    //      - R80-3 closed by cardsExpansion.ts:4459,7399 & engine.ts:4916-4919,4943-4944,9812 (shrapnelDepth=1 + activeShrapnelDepth)
    expect(
      live60Res.warnings.some((w) => w.includes('reload-cooldown feathering') || w.includes('cross-card hold-fire-empower+overheat-lock-cut:')),
      '[Commit 7G / #735 AR] retired R80-1/R80-2 warnings stay cleared',
    ).toBe(false);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card shrapnel-depth-swallow:')),
      '[Commit 7G / #735 AR] retired R80-3 cross-card warning stays cleared',
    ).toBe(false);
    // [Commit 7M / R92-4] #10 -> #35/#36 synergyPartnerIds traps are now actively guarded for 0.60x/0.675x compound tax & charge-erasure / overkill collapse (distinct from retired R80-3 shrapnelDepth=2 swallow!)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('ballistics-shrapnel-deathburst') &&
          w.includes('ballistics-overkill-concussion') &&
          w.includes('0.675x'),
      ),
      '[Commit 7M / R92-4] #10 -> #35 anti-synergy trap (0.675x tax & overkill collapse) is now actively guarded',
    ).toBe(true);

    // 4. [R80-4] Live #12 farPierceBonus=1 + #32/#28/#30 linear multi-pierce far-range DPS amplification monitor
    const warn804 = live60Res.warnings.find((w) =>
      w.includes('cross-card sniper-far-pierce+linear-pierce-amp:'),
    );
    expect(
      warn804 !== undefined &&
        warn804.includes('ballistics-sniper-horizon') &&
        warn804.includes('chassis-choke-bore-sabot') &&
        warn804.includes('ballistics-skewer-rupture') &&
        warn804.includes('ballistics-vacuum-slipstream'),
      '[R80-4] live #12 farPierceBonus=1 must warn on multi-target linear far-range amplification with #32/#28/#30',
    ).toBe(true);

    // 5. Non-vacuous clear proof for active R80-4 + zero non-cross-card uppercase EHP or ashling ID leak
    const clearedR80 = validateGameData({
      ...baseStaged60(),
      expansionCards: stagedBundle.expansionCards.map((c) => {
        if (
          c.id === 'chassis-choke-bore-sabot' ||
          c.id === 'ballistics-skewer-rupture' ||
          c.id === 'ballistics-vacuum-slipstream'
        ) {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-sniper-horizon'],
            },
          };
        }
        return c;
      }),
    });
    expect(clearedR80.warnings.some((w) => w.includes('cross-card sniper-far-pierce+linear-pierce-amp:'))).toBe(false);
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7D] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
  });

  it('[Commit 7E / R81-1..5] guards #47 same-volley multi-pierce re-eval, #28+#30 unmerged 4.38x pierce cap, #46->#45 anti-synergy trap, #56 6/6 1-target & 3-target cluster domination, and #51 tide-clear repair truncation', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7E] live 60-card bundle must have 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. [R81-1 -> Retired in Commit 7H by Core Slice AS] #47 twin_beam_filament now reuses committed volley verdict across multi-pierce (cardsExpansion.ts:13352-13507)
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('chassis-twin-beam-filament') &&
          w.includes('same-volley multi-pierce re-evaluation'),
      ),
      '[Commit 7H / Core Slice AS] retired R81-1 #47 same-volley multi-pierce re-evaluation warning stays cleared',
    ).toBe(false);

    // 2. [R81-2] #28 skewer_rupture_ramp + #30 vacuum_slipstream_lane multiplying +35% outside 2.75x pierce hard cap
    const warn812 = live60Res.warnings.find((w) =>
      w.includes('cross-card skewer-rupture+vacuum-slipstream:'),
    );
    expect(
      warn812 !== undefined &&
        warn812.includes('ballistics-skewer-rupture') &&
        warn812.includes('ballistics-vacuum-slipstream') &&
        warn812.includes('ashlance') &&
        warn812.includes('tidereel'),
      `[R81-2] live #28 + #30 co-draft must warn on unmerged 4.38x peak outside 2.75x cap (got: ${warn812 ?? 'none'})`,
    ).toBe(true);

    // 3. [R81-3] #46 shred_resonance_arc -> #45 slag_contagion_spread primary-skip anti-synergy trap & #1 recommended partner warning
    const warn813 = live60Res.warnings.find((w) =>
      w.includes('cross-card shred-resonance+slag-contagion:'),
    );
    expect(
      warn813 !== undefined &&
        warn813.includes('ballistics-shred-resonance') &&
        warn813.includes('ballistics-slag-contagion'),
      `[R81-3] live #46 + #45 co-draft must warn on 0.748x soft-pack & lone-heavy primary-skip trap (got: ${warn813 ?? 'none'})`,
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('ballistics-shred-resonance') &&
          w.includes('ballistics-slag-contagion'),
      ),
      '[R81-3] #46 -> #45 contradictory #1 synergyPartnerIds must warn',
    ).toBe(true);

    // 4. [R81-4] #56 arc_pylon_beacon_deploy aim-point relay + pulse beating 1.00x on 1 target across 6/6 turrets & >1.35x on 3-target clusters
    const warn814 = live60Res.warnings.find(
      (w) =>
        w.includes('ballistics-arc-pylon-beacon') &&
        w.includes('aim-point pylon relay + pulse beats 1.00x on 1 target'),
    );
    expect(
      warn814 !== undefined &&
        warn814.includes('6/6') &&
        warn814.includes('ridgebreaker') &&
        warn814.includes('ashlance'),
      `[R81-4] live #56 must warn on 6/6 1-target net-gain & 3-target cluster domination (got: ${warn814 ?? 'none'})`,
    ).toBe(true);

    // 5. [R81-5] #51 slag_plate_converter shared 48/tide cap truncating/annihilating end-of-tide repair before beginTide reset
    const warn815 = live60Res.warnings.find((w) =>
      w.includes('cross-card slag-plate+tide-clear-repair-truncation:'),
    );
    expect(
      warn815 !== undefined &&
        warn815.includes('survival-slag-plate-converter') &&
        warn815.includes('survival-recoil-bulwark') &&
        warn815.includes('tide-armor-salvage-bounty'),
      `[R81-5] live #51 co-draftable with #14/#17 must warn on shared 48/tide cap annihilating tide-clear repair (got: ${warn815 ?? 'none'})`,
    ).toBe(true);

    // 6. Non-vacuous clear proofs for R81-1..5 + zero non-cross-card uppercase EHP or slag-carapace leak
    const clearedR81 = validateGameData({
      ...baseStaged60(),
      expansionCards: stagedBundle.expansionCards.map((c) => {
        if (c.id === 'chassis-twin-beam-filament') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              excludedTurrets: ['ridgebreaker', 'ashrain', 'mawbore', 'ashlance', 'tidereel'],
            },
          } as (typeof stagedBundle.expansionCards)[number];
        }
        if (c.id === 'ballistics-vacuum-slipstream') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-skewer-rupture'],
            },
          };
        }
        if (c.id === 'ballistics-shred-resonance') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-slag-contagion'],
            },
          };
        }
        if (c.id === 'ballistics-arc-pylon-beacon') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'arc_pylon_beacon_deploy'
                  ? { ...e, mainTurretDirectDamageMultiplier: 0.82, relayDamageRatio: 0.18, pulseDamage: 6 }
                  : e,
              ),
            },
          } as (typeof stagedBundle.expansionCards)[number];
        }
        if (c.id === 'survival-slag-plate-converter') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [
                ...(c.draftPolicy.conflictsWithCardIds ?? []),
                'survival-recoil-bulwark',
                'tide-armor-salvage-bounty',
              ],
            },
          };
        }
        return c;
      }),
    });
    expect(clearedR81.warnings.some((w) => w.includes('same-volley multi-pierce re-evaluation'))).toBe(false);
    expect(clearedR81.warnings.some((w) => w.includes('cross-card skewer-rupture+vacuum-slipstream:'))).toBe(false);
    expect(clearedR81.warnings.some((w) => w.includes('cross-card shred-resonance+slag-contagion:'))).toBe(false);
    expect(clearedR81.warnings.some((w) => w.includes('aim-point pylon relay + pulse beats 1.00x on 1 target'))).toBe(false);
    expect(clearedR81.warnings.some((w) => w.includes('cross-card slag-plate+tide-clear-repair-truncation:'))).toBe(false);
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7E] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
    expect(
      live60Res.warnings.filter((w) => (w.startsWith('card[') || w.startsWith('expansionCard[')) && w.includes('slag-carapace')),
      '[Commit 7E] card warnings must not leak ashling ID slag-carapace',
    ).toEqual([]);
  });

  it('[Commit 7F / Core Slice AQ Sync] retires resolved R79-1 (#12+#33 non-kill double terminal) and R79-4 (#41 vs #13 double-swallow) while keeping R79-2/R79-3/R79-5 live', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const live60Res = validateGameData({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });
    expect(live60Res.ok, `[Commit 7F] live 60-card bundle must have 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card sniper-far-pierce+terminal-double-crit:')),
      '[Commit 7F / Core Slice AQ] resolved R79-1 (#12+#33 single non-kill terminal via engine.ts:9701-9719,11933-11941) must be retired',
    ).toBe(false);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card volatile-ashfall+aegis-double-hit:')),
      '[Commit 7F / Core Slice AQ] resolved R79-4 (#41 vs #13 separate resolution via engine.ts:22083-22116) must be retired',
    ).toBe(false);
    // Unresolved R79-2, R79-3, R79-5 monitors remain active
    expect(live60Res.warnings.some((w) => w.includes('cross-card barricade+rail-corridor-dr-collapse:'))).toBe(true);
    expect(live60Res.warnings.some((w) => w.includes('ballistics-guardrail-bankshot') && w.includes('stale pierce-reset copy'))).toBe(true);
    expect(live60Res.warnings.some((w) => w.includes('ballistics-casing-bypass') && w.includes('discrete STK saves 0 shots on shielded heavy-shell target'))).toBe(true);
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7F] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
  });

  it('[Commit 7G / #735 Core Slice AR Sync + R83-1..5] syncs #20 killHeatRefund contract, retires resolved R80-1/2/3, holds live #14/#20 dormant pending Core Slice AS, and guards R83-1..5', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7G] live 60-card bundle must have 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. [Commit 7G -> Commit 7J/7M LIVE #20 (0.75/s BE R2) / Commit 7K LIVE #14]
    const card14 = UPGRADE_CARDS.find((c) => c.id === 'survival-recoil-bulwark')!;
    const eff14 = card14.ruleHook.effects[0]!;
    expect(eff14.kind).toBe('hold_fire_field_repair');
    if (eff14.kind === 'hold_fire_field_repair') {
      expect(eff14.postHoldEmpowerSec).toBeCloseTo(1.25, 6);
    }
    const card20 = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!;
    const eff20 = card20.ruleHook.effects[0]!;
    expect(eff20.kind).toBe('mutual_fragility_pact');
    if (eff20.kind === 'mutual_fragility_pact') {
      expect(eff20.killHeatRefund).toBeCloseTo(0.75, 6);
    }

    // 1b. Core Slice AR@629d1a25 retirements: R80-1, R80-2, R80-3 cross-card swallow cleared; R80-4 stays active
    expect(live60Res.warnings.some((w) => w.includes('reload-cooldown feathering'))).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('cross-card hold-fire-empower+overheat-lock-cut:'))).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('cross-card shrapnel-depth-swallow:'))).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('cross-card sniper-far-pierce+linear-pierce-amp:'))).toBe(true);

    // 2. Active #20 killHeatRefund contract bounds ([0, 0.75] post-#807 Core Slice BE R2), copy parity, UI hover drift & R77-2 gate
    const honest20Summary =
      '全局灰者生命与护盾降至 78%，非过热状态下每击杀 1 名灰者返还 0.75 点热量（上限 0.75 点/秒，绝不解除或缩减过热锁死）；但灰者移速提至 110% 且炮体承受的全部伤害（含过热自灼）放大至 125%（不适用于高单发溢出断脊重轨炮）。';
    const mutate20 = (patch: Record<string, unknown>, summary?: string, includeStaged60 = false) => ({
      ...(includeStaged60 ? baseStaged60() : cloneBundle()),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'tide-glass-bounty'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ...(summary !== undefined ? { ruleChangeSummary: summary } : {}),
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'mutual_fragility_pact' ? ({ ...e, ...patch } as CardEffect) : e,
                ),
              },
            },
      ),
    });
    for (const badRefund of [-1, 0.8, 1.1, 2.6, 6.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const badRes = validateGameData(mutate20({ killHeatRefund: badRefund }, honest20Summary));
      expect(
        badRes.errors.some((e) => e.includes('mutual_fragility_pact') && e.includes('killHeatRefund')),
        `[Commit 7G->7M] invalid #20 killHeatRefund=${String(badRefund)} must hard-error`,
      ).toBe(true);
    }
    const omittedCopy20 = validateGameData(
      mutate20(
        { killHeatRefund: 0.75 },
        '全局灰者生命与护盾降至 78%，但灰者移速提至 110% 且炮体承受的全部伤害（含过热自灼）放大至 125%（不适用于高单发溢出断脊重轨炮）。',
      ),
    );
    expect(
      omittedCopy20.errors.some((e) => e.includes('tide-glass-bounty') && e.includes('ruleChangeSummary')),
      '[Commit 7G->7M] active #20 killHeatRefund omitting heat-refund/0.75/s wording in ruleChangeSummary must hard-error',
    ).toBe(true);

    const active20Res = validateGameData(mutate20({ killHeatRefund: 0.75 }, honest20Summary, true));
    expect(active20Res.ok, `[Commit 7G->7M] valid active #20 must pass 0 errors: ${active20Res.errors.join('; ')}`).toBe(true);
    expect(
      active20Res.warnings.some((w) => w.includes('tide-glass-bounty') && w.includes('cardVisualMeta.detailSummary omits active killHeatRefund')),
      '[Commit 7G] active #20 must flag unsynced cardVisualMeta.detailSummary until @tide-cards syncs',
    ).toBe(true);
    expect(
      active20Res.warnings.some((w) => w.includes('tide-glass-bounty') && w.includes('overkill trap awaiting kill-payoff hook')),
      '[Commit 7G] active #20 killHeatRefund clears awaiting-kill-payoff overkill warning',
    ).toBe(false);
    expect(
      active20Res.warnings.some((w) => w.includes('tide-glass-bounty') && w.includes('without kill payoff')),
      '[Commit 7G] active #20 killHeatRefund clears without-kill-payoff pressure warning',
    ).toBe(false);
    // R83-2 retired in Commit 7I by Core Slice AU R2@7d55c58e; R85-4 retired in Commit 7J by Core Slice AX R2@1d927768
    expect(
      active20Res.warnings.some(
        (w) => w.includes('tide-glass-bounty') && w.includes('unshared 8.0/s killHeatRefund cap breaks Tier-1 positive net heat'),
      ),
    ).toBe(false);
    expect(
      active20Res.warnings.some((w) => w.includes('cross-card mutual-fragility+redline-governor:')),
    ).toBe(false);

    // 3. [R83-1 & R83-3 -> Retired in Commit 7I by Core Slice AU R2@7d55c58e]
    const honest14Summary =
      '射程内存在灰者、本潮已开火或已受击且非过热状态下，回膛后主动连续停火满 0.50 秒后启动野战焊修（6.8 耐久/秒，单潮上限 18 点）；就绪停火满 0.50 秒且真实焊修满 1.5 点后重启主炮开火获 1.50 秒校膛强化（至多 6 发，伤害 128%、破甲 +15%）；潮间自动修复削减至 70%。';
    const active14Res = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-recoil-bulwark'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: honest14Summary,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'hold_fire_field_repair'
                    ? { ...e, postHoldEmpowerSec: 1.5, postHoldDamageMultiplier: 1.28, postHoldArmorShredBonus: 0.15, postHoldMaxVolleys: 6 }
                    : e,
                ),
              },
            },
      ),
    });
    expect(active14Res.ok, `[Commit 7G->7I] active #14 probe must stay 0 errors: ${active14Res.errors.join('; ')}`).toBe(true);
    expect(
      active14Res.warnings.some(
        (w) => w.includes('survival-recoil-bulwark') && w.includes('reload-heal desync burns up to'),
      ),
    ).toBe(false);
    expect(
      active14Res.warnings.some((w) => w.includes('cross-card cold-bore+hold-fire-empower:')),
    ).toBe(false);

    // 4. [R83-4] LIVE #07 cold_bore_burst (hotThreshold 48%) + #16 manual_vent_barrier (minPeakHeat 55%) disjoint heat windows + #07->#16 synergyPartnerIds trap
    const warn834 = live60Res.warnings.find((w) =>
      w.includes('cross-card cold-bore+manual-vent-barrier:'),
    );
    expect(
      warn834 !== undefined &&
        warn834.includes('chassis-cold-bore-chamber') &&
        warn834.includes('survival-emergency-purge-shield') &&
        warn834.includes('48%') &&
        warn834.includes('55%'),
      `[R83-4] live #07+#16 must warn on disjoint heat windows (got: ${warn834 ?? 'none'})`,
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('chassis-cold-bore-chamber') &&
          w.includes('survival-emergency-purge-shield'),
      ),
      '[R83-4] live #07 -> #16 contradictory synergyPartnerIds must warn',
    ).toBe(true);

    // 5. [R83-5] LIVE #23 quench_discharge_cone (0.70s 0.55x recovery) + #21 throttle_gearshift_surge (0.80s window) overlap + bidirectional #23<->#21 synergyPartnerIds traps
    const warn835 = live60Res.warnings.find((w) =>
      w.includes('cross-card quench-discharge+gearshift-surge:'),
    );
    expect(
      warn835 !== undefined &&
        warn835.includes('chassis-quench-discharge') &&
        warn835.includes('chassis-gearshift-surge') &&
        warn835.includes('87.5%'),
      `[R83-5] live #23+#21 must warn on 87.5% recovery-lock overlap (got: ${warn835 ?? 'none'})`,
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('chassis-quench-discharge') &&
          w.includes('chassis-gearshift-surge'),
      ),
      '[R83-5] live #23 -> #21 contradictory synergyPartnerIds must warn',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap') &&
          w.includes('chassis-gearshift-surge') &&
          w.includes('chassis-quench-discharge'),
      ),
      '[R83-5] live #21 -> #23 contradictory synergyPartnerIds must warn',
    ).toBe(true);

    // 6. Non-vacuous clear proofs for R83-1..5 + synced #20 detailSummary clear + zero non-cross-card EHP or slag-carapace leaks
    const clearedR83 = validateGameData({
      ...baseStaged60(),
      cardVisualMeta: {
        ...stagedBundle.cardVisualMeta,
        'tide-glass-bounty': {
          ...stagedBundle.cardVisualMeta['tide-glass-bounty']!,
          detailSummary: '灰者血盾降至 78% · 非过热每杀返还 0.75 热量（上限 0.75 点/秒）· 移速 110% · 承伤 125%',
        },
      },
      cards: UPGRADE_CARDS.map((c) => {
        if (c.id === 'survival-recoil-bulwark') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: honest14Summary.replace('6.8', '2.0'),
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'hold_fire_field_repair'
                  ? { ...e, repairPerSec: 2.0, postHoldEmpowerSec: 1.5, postHoldDamageMultiplier: 1.28, postHoldArmorShredBonus: 0.15 }
                  : e,
              ),
            },
          };
        }
        if (c.id === 'chassis-cold-bore-chamber') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'survival-emergency-purge-shield'],
            },
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('145%', '110%'),
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'cold_bore_burst' ? { ...e, coldShieldDamageMultiplier: 1.1 } : e,
              ),
            },
          };
        }
        if (c.id === 'tide-glass-bounty') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-redline-governor'],
            },
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: honest20Summary,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'mutual_fragility_pact' ? { ...e, killHeatRefund: 0.75 } : e,
              ),
            },
          };
        }
        return c;
      }),
      expansionCards: stagedBundle.expansionCards.map((c) =>
        c.id !== 'chassis-quench-discharge'
          ? c
          : {
              ...c,
              draftPolicy: {
                ...c.draftPolicy,
                conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-gearshift-surge'],
              },
            },
      ),
    });
    expect(clearedR83.warnings.some((w) => w.includes('cardVisualMeta.detailSummary omits active killHeatRefund'))).toBe(false);
    expect(clearedR83.warnings.some((w) => w.includes('reload-heal desync burns up to'))).toBe(false);
    expect(clearedR83.warnings.some((w) => w.includes('cross-card mutual-fragility+redline-governor:'))).toBe(false);
    expect(clearedR83.warnings.some((w) => w.includes('cross-card cold-bore+hold-fire-empower:'))).toBe(false);
    expect(clearedR83.warnings.some((w) => w.includes('cross-card cold-bore+manual-vent-barrier:'))).toBe(false);
    expect(clearedR83.warnings.some((w) => w.includes('cross-card quench-discharge+gearshift-surge:'))).toBe(false);
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7G] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
    expect(
      live60Res.warnings.filter((w) => (w.startsWith('card[') || w.startsWith('expansionCard[')) && w.includes('slag-carapace')),
      '[Commit 7G] card warnings must not leak ashling ID slag-carapace',
    ).toEqual([]);
  });

  it('[Commit 7H / Core Slice AS/AT Sync + R82-2..5] retires resolved R81-1 (#47) & syncs R82-1 (#27 burn dedup) and guards R82-2..5 (#53+#03 overheat, #39+#12 far regression, #01+#29 geometry, #48/#43 arc traps)', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7H] live 60-card bundle must have 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. Core Slice AS & Core Slice AT@807df57f sync:
    //    - R81-1 (#47 multi-pierce re-eval) retired (cardsExpansion.ts:13352-13507)
    //    - R82-1 (#27 burn-zone dedup) closed (cardsExpansion.ts:10469-10474): R63-5 #27+#45 drops stale '& burn-zone dedup' while keeping 2.0s contagion cap monitor
    expect(live60Res.warnings.some((w) => w.includes('same-volley multi-pierce re-evaluation'))).toBe(false);
    const warn635 = live60Res.warnings.find((w) => w.includes('cross-card kiln-draft+slag-contagion:'));
    expect(
      warn635 !== undefined &&
        warn635.includes('2.0s contagion cap') &&
        !warn635.includes('& burn-zone dedup'),
      `[Commit 7H / Core Slice AT] R63-5 #27+#45 must retain 2.0s contagion cap while dropping resolved burn-zone dedup clause (got: ${warn635 ?? 'none'})`,
    ).toBe(true);

    // 2. [R82-2] #53 emergency_bulkhead_last_stand + #03 missing_hp_overdrive: 2.50x RoF cap clips 63% of #53 boost while uncapped +79.2% heat/shot x 0.65x cool breaks T0 zero-overheat on 5/5 turrets + #53->#03 trap
    const warn822 = live60Res.warnings.find((w) =>
      w.includes('cross-card emergency-bulkhead+redline-adrenaline:'),
    );
    expect(
      warn822 !== undefined &&
        warn822.includes('survival-emergency-bulkhead') &&
        warn822.includes('survival-redline-adrenaline') &&
        warn822.includes('5/5'),
      `[R82-2] live #53+#03 must warn on 5/5 turret mid-invuln & Tier-0 overheat trap (got: ${warn822 ?? 'none'})`,
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) =>
        w.includes(
          '[survival-emergency-bulkhead]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap survival-redline-adrenaline',
        ),
      ),
      '[R82-2] live #53 -> #03 contradictory synergyPartnerIds must warn',
    ).toBe(true);

    // 3. [R82-3] #39 cluster_cinderlets_on_crit + #12 long_range_acceleration (farPierceBonus=1): 1.28x crit cap regresses high-crit sniper pierces (ridgebreaker/ashlance) + #39->#12 trap
    const warn823 = live60Res.warnings.find((w) =>
      w.includes('cross-card cluster-cinderlets+sniper-horizon:'),
    );
    expect(
      warn823 !== undefined &&
        warn823.includes('ballistics-cluster-cinderlets') &&
        warn823.includes('ballistics-sniper-horizon') &&
        warn823.includes('ridgebreaker') &&
        warn823.includes('ashlance'),
      `[R82-3] live #39+#12 must warn on far-pierce crit-cap regression (got: ${warn823 ?? 'none'})`,
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) =>
        w.includes(
          '[ballistics-cluster-cinderlets]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ballistics-sniper-horizon',
        ),
      ),
      '[R82-3] live #39 -> #12 contradictory synergyPartnerIds must warn',
    ).toBe(true);

    // 4. [R82-4] #01 split_projectile + #29 guardrail_bankshot_ricochet: 1103.5px outer-beam travel > 980px range (0/3 center bounces -> 72.0%..91.3% volley regression) + #01->#29 trap
    const warn824 = live60Res.warnings.find((w) =>
      w.includes('cross-card trifurcate-prism+guardrail-bankshot:'),
    );
    expect(
      warn824 !== undefined &&
        warn824.includes('ballistics-trifurcate-prism') &&
        warn824.includes('ballistics-guardrail-bankshot') &&
        warn824.includes('ridgebreaker') &&
        warn824.includes('ashlance'),
      `[R82-4] live #01+#29 must warn on physically unreachable guardrail geometry (got: ${warn824 ?? 'none'})`,
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) =>
        w.includes(
          '[ballistics-trifurcate-prism]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ballistics-guardrail-bankshot',
        ),
      ),
      '[R82-4] live #01 -> #29 contradictory synergyPartnerIds must warn',
    ).toBe(true);

    // 5. [R82-5] #48->#42 & #43<->#42/#56 zero-linkage fake synergies + uncompensated 0.92x tax cutting #43 shackle transfer
    const warn825 = live60Res.warnings.find((w) =>
      w.includes('cross-card pain-shackle+arc-tax:'),
    );
    expect(
      warn825 !== undefined &&
        warn825.includes('ballistics-pain-shackle') &&
        warn825.includes('ballistics-arc-conductor') &&
        warn825.includes('ballistics-arc-pylon-beacon'),
      `[R82-5] live #43 + #42/#56 must warn on zero linkage & uncompensated 0.92x tax transfer cut (got: ${warn825 ?? 'none'})`,
    ).toBe(true);
    for (const [src, dst] of [
      ['tide-storm-pylon-surge', 'ballistics-arc-conductor'],
      ['ballistics-pain-shackle', 'ballistics-arc-conductor'],
      ['ballistics-pain-shackle', 'ballistics-arc-pylon-beacon'],
      ['ballistics-arc-conductor', 'ballistics-pain-shackle'],
      ['ballistics-arc-pylon-beacon', 'ballistics-pain-shackle'],
    ] as const) {
      expect(
        live60Res.warnings.some((w) =>
          w.includes(`[${src}]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ${dst}`),
        ),
        `[R82-5] live ${src} -> ${dst} fake synergy recommendation must warn`,
      ).toBe(true);
    }

    // 6. Non-vacuous clear proofs for R82-2..5 (symmetric co-draft exclusions + clean synergyPartnerIds) + zero non-cross-card uppercase EHP or slag-carapace leaks
    const clearedBundle82 = baseStaged60();
    const clearedR82 = validateGameData({
      ...clearedBundle82,
      cards: clearedBundle82.cards.map((c) => {
        if (c.id === 'survival-redline-adrenaline') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'survival-emergency-bulkhead'],
            },
          };
        }
        if (c.id === 'ballistics-sniper-horizon') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-cluster-cinderlets'],
            },
          };
        }
        if (c.id === 'ballistics-trifurcate-prism') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-guardrail-bankshot'],
            },
          };
        }
        return c;
      }),
      expansionCards: stagedBundle.expansionCards.map((c) => {
        if (c.id === 'survival-emergency-bulkhead') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'survival-redline-adrenaline'],
            },
          };
        }
        if (c.id === 'ballistics-cluster-cinderlets') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-sniper-horizon'],
            },
          };
        }
        if (c.id === 'ballistics-guardrail-bankshot') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-trifurcate-prism'],
            },
          };
        }
        if (c.id === 'ballistics-pain-shackle') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [
                ...(c.draftPolicy.conflictsWithCardIds ?? []),
                'ballistics-arc-conductor',
                'ballistics-arc-pylon-beacon',
              ],
            },
          };
        }
        if (c.id === 'ballistics-arc-conductor' || c.id === 'ballistics-arc-pylon-beacon') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-pain-shackle'],
            },
          };
        }
        return c;
      }),
      cardVisualMeta: Object.fromEntries(
        Object.entries(stagedBundle.cardVisualMeta).map(([id, meta]) => [
          id,
          id === 'chassis-kill-vent'
            ? { ...meta, detailSummary: `${meta.detailSummary}（红线稳压/逆温红线锁冷窗内不触发常态击杀排热）`, synergyPartnerIds: [] }
            : { ...meta, synergyPartnerIds: [] },
        ]),
      ),
    });
    expect(clearedR82.ok, `[Commit 7H] cleared R82-2..5 bundle must stay schema-valid: ${clearedR82.errors.join('; ')}`).toBe(true);
    expect(clearedR82.warnings.some((w) => w.includes('cross-card emergency-bulkhead+redline-adrenaline:'))).toBe(false);
    expect(clearedR82.warnings.some((w) => w.includes('cross-card cluster-cinderlets+sniper-horizon:'))).toBe(false);
    expect(clearedR82.warnings.some((w) => w.includes('cross-card trifurcate-prism+guardrail-bankshot:'))).toBe(false);
    expect(clearedR82.warnings.some((w) => w.includes('cross-card pain-shackle+arc-tax:'))).toBe(false);
    expect(
      clearedR82.warnings.some((w) => w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap')),
      '[Commit 7H] clearing synergyPartnerIds must clear all anti-synergy trap warnings non-vacuously',
    ).toBe(false);
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7H] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
    expect(
      live60Res.warnings.filter((w) => (w.startsWith('card[') || w.startsWith('expansionCard[')) && w.includes('slag-carapace')),
      '[Commit 7H] card warnings must not leak ashling ID slag-carapace',
    ).toEqual([]);
  });

  it('[Commit 7I / #751 Core Slice AU R2 Sync + R84-1..5 + R85-1..5] syncs #07 coldPierceBonus & #20 [0,2.5] contract, retires R83-1/2/3, and closes all 10 R84/R85 guards', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7I] live 60-card bundle must have 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. [Core Slice AU Contract -> Commit 7M R92-5] #07 coldPierceBonus integer [0, 1] bounds, copy disclosure (incl. #33 末穿断头刃) & hover drift
    const honest07PierceSummary =
      '热量不超过 28% 时开火伤害提升至 149%、非迫炮弹体获得 +1 贯穿（有末穿断头刃时起始封顶 2 穿；与蓄压重发/缩膛收束套合封 165% 伤，冷膛窗禁退热）、对护盾额外造成 1.45x 破盾伤害（击穿溢出不放大）、额外获得 +35% 破甲并可触发第 20 潮终烬三律 +50% 增伤；但被动散热速率降至 92%，且热量高于 48% 时开火伤害跌至 73%（不适用于余烬迫炮）。';
    const mutate07 = (patch: Record<string, unknown>, summary?: string, includeStaged60 = false) => ({
      ...(includeStaged60 ? baseStaged60() : cloneBundle()),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'chassis-cold-bore-chamber'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ...(summary !== undefined ? { ruleChangeSummary: summary } : {}),
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'cold_bore_burst' ? ({ ...e, ...patch } as CardEffect) : e,
                ),
              },
            },
      ),
    });
    for (const badCp of [-1, 0.5, 2, Number.NaN, Number.POSITIVE_INFINITY]) {
      const badRes = validateGameData(mutate07({ coldPierceBonus: badCp }, honest07PierceSummary));
      expect(
        badRes.errors.some((e) => e.includes('cold_bore_burst') && e.includes('coldPierceBonus')),
        `[Commit 7I / AU] invalid #07 coldPierceBonus=${String(badCp)} must hard-error`,
      ).toBe(true);
    }
    const omitted07Copy = validateGameData(
      mutate07(
        { coldPierceBonus: 1 },
        '热量不超过 28% 时开火伤害提升至 149%、对护盾额外造成 1.45x 破盾伤害、额外获得 +35% 破甲；但被动散热速率降至 88%，且热量高于 48% 时跌至 73%。',
      ),
    );
    expect(
      omitted07Copy.errors.some((e) => e.includes('chassis-cold-bore-chamber') && e.includes('coldPierceBonus')),
      '[Commit 7I / AU] active #07 coldPierceBonus=1 omitting +1/贯穿 wording in ruleChangeSummary must hard-error',
    ).toBe(true);

    const active07Res = validateGameData(mutate07({ coldPierceBonus: 1 }, honest07PierceSummary, true));
    expect(active07Res.ok, `[Commit 7I / AU] valid synthetic #07 coldPierceBonus=1 must pass 0 errors: ${active07Res.errors.join('; ')}`).toBe(true);
    expect(
      active07Res.warnings.some((w) => w.includes('chassis-cold-bore-chamber') && w.includes('cardVisualMeta.detailSummary omits active coldPierceBonus')),
      '[Commit 7I / AU] active #07 coldPierceBonus=1 must flag unsynced hover detailSummary',
    ).toBe(true);

    // 2. [R85-1 retired in Commit 7J by Core Slice AX R2 & R85-2 updated for tidereel outbound-only]
    expect(
      active07Res.warnings.some((w) => w.includes('cross-card cold-bore-pierce+terminal-execution:')),
      '[Commit 7I->7J / AX R2] R85-1 #07+#33 cap-bypass warning retired cleanly',
    ).toBe(false);
    const warn852 = active07Res.warnings.find(
      (w) => w.includes('chassis-cold-bore-chamber') && w.includes('coldPierceBonus=+1 unshielded multi-target'),
    );
    expect(
      warn852 !== undefined &&
        warn852.includes('ashrain') &&
        !warn852.includes('mawbore') &&
        !warn852.includes('tidereel'),
      `[Commit 7I->7L / AX+BC R2] active #07 coldPierceBonus=1 at 1.49x/0.88 cool warns on ashrain while center-pellet mawbore & outbound-only tidereel stay clear (got: ${warn852 ?? 'none'})`,
    ).toBe(true);
    // R85-1 remains retired; live #07 coldPierceBonus=1 (activated in Commit 7L) monitors ashrain only
    expect(live60Res.warnings.some((w) => w.includes('cross-card cold-bore-pierce+terminal-execution:'))).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('coldPierceBonus=+1 unshielded multi-target') && w.includes('ashrain'))).toBe(true);

    // 3. [R84-1..5 -> R84-1/2/3 retired in Commit 7J by Core Slice AW R2; R84-4/5 stay live]
    expect(live60Res.warnings.some((w) => w.includes('unscaled spec.fireRate attach cooldown'))).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('cross-card kiln-draft+burn-shred-downgrade:'))).toBe(false);
    expect(
      live60Res.warnings.some((w) =>
        w.includes('[survival-emergency-bulkhead]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap survival-reactive-counterbarrage'),
      ),
    ).toBe(false);

    for (const [src, dst] of [
      ['ballistics-ember-detonator', 'survival-aegis-discharge'],
      ['survival-aegis-discharge', 'ballistics-ember-detonator'],
    ] as const) {
      expect(
        live60Res.warnings.some((w) =>
          w.includes(`[${src}]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ${dst}`),
        ),
        `[R84-4] live ${src} -> ${dst} anti-synergy recommendation must warn`,
      ).toBe(true);
    }

    const warn845 = live60Res.warnings.find(
      (w) => w.includes('ballistics-overkill-concussion') && w.includes('claims pre-tax'),
    );
    expect(
      warn845 !== undefined && warn845.includes('0.90x'),
      `[R84-5] live #35 must warn on "税前溢出伤" copy vs post-0.90x-tax runtime (got: ${warn845 ?? 'none'})`,
    ).toBe(true);

    // 4. [R85-3a/b & R85-5 tri-card retired in Commit 7J by Core Slice AX R2; conditional active-#14 synergyPartnerIds traps stay live]
    expect(live60Res.warnings.some((w) => w.includes('unconditional weaponReadyToFire'))).toBe(false);

    const honest14Summary =
      '射程内存在灰者、本潮已开火或已受击且非过热状态下，回膛后主动连续停火满 0.50 秒后启动野战焊修（6.8 耐久/秒，单潮上限 18 点）；就绪停火满 0.50 秒且真实焊修满 1.5 点后重启主炮开火获 1.50 秒校膛强化（至多 6 发，伤害 128%、破甲 +15%）；潮间自动修复削减至 70%。';
    const active14Res = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-recoil-bulwark'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: honest14Summary,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'hold_fire_field_repair'
                    ? { ...e, postHoldEmpowerSec: 1.5, postHoldDamageMultiplier: 1.28, postHoldArmorShredBonus: 0.15, postHoldMaxVolleys: 6 }
                    : e,
                ),
              },
            },
      ),
    });
    expect(active14Res.ok, `[R85-3/5] synthetic active #14 must pass 0 errors: ${active14Res.errors.join('; ')}`).toBe(true);
    expect(active14Res.warnings.some((w) => w.includes('empowered-shot disparity'))).toBe(false);
    expect(active14Res.warnings.some((w) => w.includes('cross-card cold-bore+hold-fire+polarity-shield:'))).toBe(false);

    const dormant14Res = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-recoil-bulwark'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'hold_fire_field_repair'
                    ? {
                        ...e,
                        postHoldEmpowerSec: undefined,
                        postHoldDamageMultiplier: undefined,
                        postHoldArmorShredBonus: undefined,
                        postHoldMaxVolleys: undefined,
                      }
                    : e,
                ),
              },
            },
      ),
    });
    for (const [src, dst] of [
      ['chassis-cold-bore-chamber', 'survival-recoil-bulwark'],
      ['survival-recoil-bulwark', 'survival-emergency-purge-shield'],
      ['survival-recoil-bulwark', 'survival-aegis-discharge'],
    ] as const) {
      expect(
        active14Res.warnings.some((w) =>
          w.includes(`[${src}]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ${dst}`),
        ),
        `[R85-5] active #14 postHoldEmpower must flag ${src} -> ${dst} synergy trap`,
      ).toBe(true);
      expect(
        dormant14Res.warnings.some((w) =>
          w.includes(`[${src}]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ${dst}`),
        ),
        `[R85-5] dormant #14 must NOT false-positive on ${src} -> ${dst}`,
      ).toBe(false);
    }

    // 6. [R85-4 retired in Commit 7J by Core Slice AX R2: #20 <=1.0/s + #26 Cryo + #02 skip]
    expect(live60Res.warnings.some((w) => w.includes('fixed 2.5/s killHeatRefund cap'))).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('cross-card mutual-fragility+cryo-inversion:'))).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('cross-card mutual-fragility+kill-vent-budget:'))).toBe(false);

    // 7. Non-vacuous clear proofs for R84/R85 monitors + warning filter invariants (0 non-cross-card EHP, 0 slag-carapace leaks)
    const cleared7I = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) => {
        if (c.id === 'chassis-cold-bore-chamber') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: honest07PierceSummary.replace('149%', '118%'),
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'cold_bore_burst'
                  ? { ...e, coldDamageMultiplier: 1.18, coldPierceBonus: 1 }
                  : e,
              ),
            },
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-terminal-execution'],
            },
          };
        }
        if (c.id === 'survival-recoil-bulwark') {
          return c;
        }
        return c;
      }),
      expansionCards: stagedBundle.expansionCards.map((c) => {
        if (c.id === 'ballistics-terminal-execution') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-cold-bore-chamber'],
            },
          };
        }
        if (c.id === 'ballistics-overkill-concussion') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('税前溢出伤', '暴前溢出伤'),
            },
          } as typeof c;
        }
        if (c.id === 'tide-kiln-draft-bellows') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              excludedTurrets: [...(c.draftPolicy.excludedTurrets ?? []), 'cinderlob'],
            },
          };
        }
        return c;
      }),
      cardVisualMeta: Object.fromEntries(
        Object.entries(stagedBundle.cardVisualMeta).map(([id, meta]) => [
          id,
          id === 'chassis-cold-bore-chamber'
            ? { ...meta, detailSummary: `${meta.detailSummary} · 冷膛 +1 贯穿`, synergyPartnerIds: [] }
            : { ...meta, synergyPartnerIds: [] },
        ]),
      ),
    });
    expect(cleared7I.ok, `[Commit 7I] cleared bundle must pass 0 errors: ${cleared7I.errors.join('; ')}`).toBe(true);
    expect(cleared7I.warnings.some((w) => w.includes('cardVisualMeta.detailSummary omits active coldPierceBonus'))).toBe(false);
    expect(cleared7I.warnings.some((w) => w.includes('cross-card cold-bore-pierce+terminal-execution:'))).toBe(false);
    expect(cleared7I.warnings.some((w) => w.includes('unconditional weaponReadyToFire'))).toBe(false);
    expect(cleared7I.warnings.some((w) => w.includes('claims pre-tax'))).toBe(false);
    expect(cleared7I.warnings.some((w) => w.includes('cross-card kiln-draft+burn-shred-downgrade:'))).toBe(false);
    expect(cleared7I.warnings.some((w) => w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap'))).toBe(false);
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7I] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
    expect(
      live60Res.warnings.filter((w) => (w.startsWith('card[') || w.startsWith('expansionCard[')) && w.includes('slag-carapace')),
      '[Commit 7I] card warnings must not leak ashling ID slag-carapace',
    ).toEqual([]);
  });

  it('[Commit 7J / #764 AW R2 + #766 AX R2 Sync + LIVE #20 killHeatRefund=1.0 + R86-1..3] retires resolved R84-1/2/3 & R85-1/3/4/5, activates live #20 <=1.0/s killHeatRefund, enforces #14 postHoldMaxVolleys [1,6], and closes R86-1..3 guards', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7J] live 60-card bundle must pass 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. [LIVE #20 Activation + #807 BE R2 Contract] tide-glass-bounty tightened to killHeatRefund=0.75 (<=0.75/s) with honest copy,
    //    preserving CORE20 3bff820e draft identity & retiring R77-2 awaiting-kill-payoff warnings!
    const live20 = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!;
    const eff20 = live20.ruleHook.effects[0]!;
    expect(eff20.kind).toBe('mutual_fragility_pact');
    if (eff20.kind === 'mutual_fragility_pact') {
      expect(eff20.killHeatRefund).toBeCloseTo(0.75, 6);
    }
    expect(live20.ruleHook.ruleChangeSummary).toContain('0.75');
    expect(live20.ruleHook.ruleChangeSummary).toContain('热量');
    expect(
      live60Res.warnings.some((w) => w.includes('tide-glass-bounty') && w.includes('overkill trap awaiting kill-payoff hook')),
      '[Commit 7J] live #20 killHeatRefund=0.75 must retire R77-2 discrete-STK awaiting-kill-payoff warning',
    ).toBe(false);
    expect(
      live60Res.warnings.some((w) => w.includes('tide-glass-bounty') && w.includes('without kill payoff')),
      '[Commit 7J] live #20 killHeatRefund=0.75 must retire R77-2 continuous-pressure without-kill-payoff warning',
    ).toBe(false);
    expect(
      live60Res.warnings.some((w) => w.includes('tide-glass-bounty') && w.includes('cardVisualMeta.detailSummary omits active killHeatRefund')),
      '[Commit 7J] live #20 must flag unsynced cardVisualMeta.detailSummary until @tide-cards formats killHeatRefund',
    ).toBe(true);

    // Tightened [0, 0.75] killHeatRefund schema contract (#807 BE R2) & retired R85-4 false alarms
    const mutate20 = (patch: Record<string, unknown>, summary?: string, includeStaged60 = false) => ({
      ...(includeStaged60 ? baseStaged60() : cloneBundle()),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'tide-glass-bounty'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ...(summary !== undefined ? { ruleChangeSummary: summary } : {}),
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'mutual_fragility_pact' ? ({ ...e, ...patch } as CardEffect) : e,
                ),
              },
            },
      ),
    });
    for (const badRefund of [-0.1, 0.8, 1.05, 1.5, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const badRes = validateGameData(mutate20({ killHeatRefund: badRefund }));
      expect(
        badRes.errors.some((e) => e.includes('mutual_fragility_pact') && e.includes('killHeatRefund')),
        `[Commit 7J->7M / BE R2] #20 killHeatRefund=${String(badRefund)} (>0.75 or invalid) must hard-error`,
      ).toBe(true);
    }
    const omittedCap20 = validateGameData(
      mutate20(
        { killHeatRefund: 0.75 },
        '全局灰者生命与护盾降至 78%，非过热状态下每击杀 1 名灰者返还 0.75 点热量；但灰者移速提至 110% 且炮体承受的全部伤害放大至 125%。',
      ),
    );
    expect(
      omittedCap20.errors.some((e) => e.includes('tide-glass-bounty') && e.includes('cap=0.75/s')),
      '[Commit 7J->7M / BE R2] active #20 omitting 0.75/s cap disclosure in ruleChangeSummary must hard-error',
    ).toBe(true);
    expect(live60Res.warnings.some((w) => w.includes('fixed 2.5/s killHeatRefund cap'))).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('cross-card mutual-fragility+cryo-inversion:'))).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('cross-card mutual-fragility+kill-vent-budget:'))).toBe(false);

    // 2. [#764 AW R2 & #766 AX R2 Retirements] R84-1, R84-2, R84-3, R85-1, R85-3a, R85-3b, R85-5 tri-card all cleared
    expect(live60Res.warnings.some((w) => w.includes('unscaled spec.fireRate attach cooldown'))).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('cross-card kiln-draft+burn-shred-downgrade:'))).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('[survival-emergency-bulkhead]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap survival-reactive-counterbarrage'),
      ),
      '[Commit 7J / #764 AW R2] R84-3 #53 -> #15 anti-synergy warning must be retired',
    ).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('unconditional weaponReadyToFire'))).toBe(false);
    // Unresolved R84-4 (#36 <-> #49) & R84-5 (#35 copy) remain active!
    expect(
      live60Res.warnings.some((w) => w.includes('ballistics-overkill-concussion') && w.includes('claims pre-tax')),
      '[Commit 7J] unresolved R84-5 #35 copy mismatch must stay active',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('[ballistics-ember-detonator]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap survival-aegis-discharge')),
      '[Commit 7J] unresolved R84-4 #36 -> #49 trap must stay active',
    ).toBe(true);

    // 3. [#766 AX R2 #14 postHoldMaxVolleys [1, 6] contract, "回膛" copy requirement ONLY when empower active, and retired R85-3b / R85-5 tri-card]
    const honest14AxSummary =
      '射程内存在灰者、本潮已开火或已受击且非过热状态下，回膛后主动连续停火满 0.50 秒后启动野战焊修（6.8 耐久/秒，单潮上限 18 点）；就绪停火满 0.50 秒且真实焊修满 1.5 点后重启主炮开火获 1.50 秒校膛强化（至多 6 发，伤害 128%、破甲 +15%）；潮间自动修复削减至 70%。';
    const mutate14 = (patch: Record<string, unknown>, summary?: string, includeStaged60 = false) => ({
      ...(includeStaged60 ? baseStaged60() : cloneBundle()),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-recoil-bulwark'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ...(summary !== undefined ? { ruleChangeSummary: summary } : {}),
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'hold_fire_field_repair' ? ({ ...e, ...patch } as CardEffect) : e,
                ),
              },
            },
      ),
    });
    for (const badVolleys of [0, -1, 1.5, 7, Number.NaN, Number.POSITIVE_INFINITY]) {
      const badRes = validateGameData(
        mutate14(
          { postHoldEmpowerSec: 1.5, postHoldDamageMultiplier: 1.28, postHoldArmorShredBonus: 0.15, postHoldMaxVolleys: badVolleys },
          honest14AxSummary,
        ),
      );
      expect(
        badRes.errors.some((e) => e.includes('hold_fire_field_repair') && e.includes('postHoldMaxVolleys')),
        `[Commit 7J / AX R2] invalid #14 postHoldMaxVolleys=${String(badVolleys)} must hard-error`,
      ).toBe(true);
    }
    const orphanVolleys = validateGameData(
      mutate14({
        postHoldEmpowerSec: undefined,
        postHoldDamageMultiplier: undefined,
        postHoldArmorShredBonus: undefined,
        postHoldMaxVolleys: 4,
      }),
    );
    expect(
      orphanVolleys.errors.some((e) => e.includes('hold_fire_field_repair') && e.includes('postHoldMaxVolleys')),
      '[Commit 7J / AX R2] postHoldMaxVolleys without postHoldEmpowerSec > 0 must hard-error',
    ).toBe(true);
    const missingReloadCopy14 = validateGameData(
      mutate14(
        { postHoldEmpowerSec: 1.5, postHoldDamageMultiplier: 1.28, postHoldArmorShredBonus: 0.15, postHoldMaxVolleys: 6 },
        honest14AxSummary.replace('回膛后', ''),
      ),
    );
    expect(
      missingReloadCopy14.errors.some((e) => e.includes('survival-recoil-bulwark') && e.includes('回膛')),
      '[Commit 7J / AX R2] active #14 postHoldEmpower omitting "回膛" reload gate in ruleChangeSummary must hard-error',
    ).toBe(true);
    const missingVolleysCopy14 = validateGameData(
      mutate14(
        { postHoldEmpowerSec: 1.5, postHoldDamageMultiplier: 1.28, postHoldArmorShredBonus: 0.15, postHoldMaxVolleys: 6 },
        honest14AxSummary.replace('至多 6 发，', ''),
      ),
    );
    expect(
      missingVolleysCopy14.errors.some(
        (e) => e.includes('survival-recoil-bulwark') && e.includes('postHoldMaxVolleys=6'),
      ),
      '[Commit 7J / AX R2] active #14 postHoldEmpower omitting postHoldMaxVolleys=6 ("至多 6 发") in ruleChangeSummary must hard-error',
    ).toBe(true);
    const active14AxRes = validateGameData(
      mutate14(
        { postHoldEmpowerSec: 1.5, postHoldDamageMultiplier: 1.28, postHoldArmorShredBonus: 0.15, postHoldMaxVolleys: 6 },
        honest14AxSummary,
        true,
      ),
    );
    expect(active14AxRes.ok, `[Commit 7J / AX R2] valid active #14 must pass 0 errors: ${active14AxRes.errors.join('; ')}`).toBe(true);
    expect(
      active14AxRes.warnings.some(
        (w) =>
          w.includes('card[survival-recoil-bulwark][hold_fire_field_repair]: cardVisualMeta.detailSummary omits active post-hold empower fields') &&
          w.includes('postHoldMaxVolleys=6') &&
          w.includes('回膛'),
      ),
      '[Commit 7J / AX R2] active #14 with unsynced cardVisualMeta.detailSummary must warn on missing postHoldMaxVolleys=6 and 回膛',
    ).toBe(true);
    expect(
      active14AxRes.warnings.some((w) => w.includes('empowered-shot disparity')),
      '[Commit 7J / AX R2] bounded postHoldMaxVolleys=6 (3.0x <= 4.0x) retires R85-3b shot-disparity warning',
    ).toBe(false);
    expect(
      active14AxRes.warnings.some((w) => w.includes('cross-card cold-bore+hold-fire+polarity-shield:')),
      '[Commit 7J / AX R2] runtime <=2.25x triple shield cap retires R85-5 tri-card spike warning',
    ).toBe(false);

    // 4. [#766 AX R2 R85-1 retired & R85-2 tidereel outbound-only update -> Commit 7M R92-5 #33 disclosure]
    const honest07PierceSummary =
      '热量不超过 28% 时开火伤害提升至 149%、非迫炮弹体获得 +1 贯穿（有末穿断头刃时起始封顶 2 穿；与蓄压重发/缩膛收束套合封 165% 伤，冷膛窗禁退热）、对护盾额外造成 1.45x 破盾伤害（击穿溢出不放大）、额外获得 +35% 破甲并可触发第 20 潮终烬三律 +50% 增伤；但被动散热速率降至 92%，且热量高于 48% 时开火伤害跌至 73%（不适用于余烬迫炮）。';
    const active07AxRes = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'chassis-cold-bore-chamber'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: honest07PierceSummary,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'cold_bore_burst' ? ({ ...e, coldPierceBonus: 1 } as CardEffect) : e,
                ),
              },
            },
      ),
    });
    expect(active07AxRes.ok).toBe(true);
    expect(
      active07AxRes.warnings.some((w) => w.includes('cross-card cold-bore-pierce+terminal-execution:')),
      '[Commit 7J / AX R2] retired R85-1 #07+#33 cap-bypass warning must not fire',
    ).toBe(false);
    const warn852Ax = active07AxRes.warnings.find(
      (w) => w.includes('chassis-cold-bore-chamber') && w.includes('coldPierceBonus=+1 unshielded multi-target'),
    );
    expect(
      warn852Ax !== undefined &&
        warn852Ax.includes('ashrain') &&
        !warn852Ax.includes('mawbore') &&
        !warn852Ax.includes('dualLeg=+2') &&
        !warn852Ax.includes('tidereel'),
      `[Commit 7J->7L / AX+BC R2] updated R85-2 center-pellet + outbound-only formula clears tidereel & mawbore while still catching ashrain at 1.49x (got: ${warn852Ax ?? 'none'})`,
    ).toBe(true);

    // 5. [R86-1..3 New Independent Read-Only Audit Guards]
    const warn861 = live60Res.warnings.find((w) => w.includes('cross-card cold-bore+thermal-shield:'));
    expect(
      warn861 !== undefined &&
        warn861.includes('chassis-cold-bore-chamber') &&
        warn861.includes('survival-thermal-shield-capacitor') &&
        warn861.includes('55%') &&
        warn861.includes('0.7216x'),
      `[R86-1] live #07 + #54 must warn on 55% > 48% hot-cliff cancel reset & 0.7216x combined cooling (got: ${warn861 ?? 'none'})`,
    ).toBe(true);

    for (const [src, dst] of [
      ['ballistics-ember-detonator', 'ballistics-resonance-crater'],
      ['ballistics-resonance-crater', 'ballistics-ember-detonator'],
    ] as const) {
      expect(
        live60Res.warnings.some((w) =>
          w.includes(`[${src}]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ${dst}`),
        ),
        `[R86-2] live bidirectional ${src} -> ${dst} anti-synergy recommendation must warn`,
      ).toBe(true);
    }

    const warn863Cross = live60Res.warnings.find((w) =>
      w.includes('cross-card kiln-draft+slag-contagion-opener:'),
    );
    expect(
      warn863Cross !== undefined &&
        warn863Cross.includes('tide-kiln-draft-bellows') &&
        warn863Cross.includes('ballistics-slag-contagion') &&
        warn863Cross.includes('9.00s') &&
        warn863Cross.includes('62.1%'),
      `[R86-3] live #27 + #45 must warn on 9.00s (62.1% off-cycle) opener dry-spell tax (got: ${warn863Cross ?? 'none'})`,
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) =>
        w.includes('[tide-kiln-draft-bellows]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ballistics-slag-contagion'),
      ),
      '[R86-3] live #27 -> #45 #1 synergyPartnerIds trap must warn',
    ).toBe(true);
    const shortBurn863Res = validateGameData({
      ...baseStaged60(),
      expansionCards: stagedBundle.expansionCards.map((c) =>
        c.id !== 'tide-kiln-draft-bellows'
          ? c
          : ({
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'kiln_draft_bellows_tide' ? { ...e, burnDurationSec: 1.5 } : e,
                ),
              },
            } as typeof c),
      ),
    });
    expect(
      shortBurn863Res.warnings.some((w) => w.includes('cross-card kiln-draft+slag-contagion-opener:')),
      '[R86-3] opener dry-spell guard must fire independently even when R63-5 burnDurationSec > 2.0 condition is disabled',
    ).toBe(true);

    // 6. Non-vacuous clear proofs for R86-1..3 + warning filter invariants
    const cleared7J = validateGameData({
      ...baseStaged60(),
      expansionCards: stagedBundle.expansionCards.map((c) => {
        if (c.id === 'survival-thermal-shield-capacitor') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-cold-bore-chamber'],
            },
          };
        }
        if (c.id === 'tide-kiln-draft-bellows') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'kiln_draft_bellows_tide' ? { ...e, intervalSec: 5.5, durationSec: 5.5 } : e,
              ),
            },
          } as typeof c;
        }
        return c;
      }),
      cardVisualMeta: Object.fromEntries(
        Object.entries(stagedBundle.cardVisualMeta).map(([id, meta]) => [
          id,
          id === 'tide-glass-bounty'
            ? { ...meta, detailSummary: `${meta.detailSummary} · 击杀返还 0.75 热量（上限 0.75/秒）`, synergyPartnerIds: [] }
            : { ...meta, synergyPartnerIds: [] },
        ]),
      ),
    });
    expect(cleared7J.ok, `[Commit 7J] cleared bundle must pass 0 errors: ${cleared7J.errors.join('; ')}`).toBe(true);
    expect(cleared7J.warnings.some((w) => w.includes('cross-card cold-bore+thermal-shield:'))).toBe(false);
    expect(cleared7J.warnings.some((w) => w.includes('cross-card kiln-draft+slag-contagion-opener:'))).toBe(false);
    expect(cleared7J.warnings.some((w) => w.includes('cardVisualMeta.detailSummary omits active killHeatRefund'))).toBe(false);
    expect(cleared7J.warnings.some((w) => w.includes('cardVisualMeta.synergyPartnerIds recommends anti-synergy trap'))).toBe(false);
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7J] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
    expect(
      live60Res.warnings.filter((w) => (w.startsWith('card[') || w.startsWith('expansionCard[')) && w.includes('slag-carapace')),
      '[Commit 7J] card warnings must not leak ashling ID slag-carapace',
    ).toEqual([]);
  });

  it('[Commit 7K / LIVE #14 postHoldEmpower + R87-1..5 + R88-1..4 + R89-1/3/4] activates live #14 (1.25s/1.22x/+15%/4 volleys) with honest copy, preserves CORE20 3bff820e, and closes all R87, R88 & R89 guards', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7K] live 60-card bundle must pass 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. [LIVE #14 Activation] survival-recoil-bulwark activates 1.25s / 1.22x / +15% shred / 4-volley post-hold empower
    //    with 1:1 honest copy, 0 R85-3b disparity warnings (4/2 = 2.0x <= 4.0x), and UI hover drift / active-synergy alerts for @tide-cards
    const live14 = UPGRADE_CARDS.find((c) => c.id === 'survival-recoil-bulwark')!;
    const eff14 = live14.ruleHook.effects[0]!;
    expect(eff14.kind).toBe('hold_fire_field_repair');
    if (eff14.kind === 'hold_fire_field_repair') {
      expect(eff14.postHoldEmpowerSec).toBeCloseTo(1.25, 6);
      expect(eff14.postHoldDamageMultiplier).toBeCloseTo(1.22, 6);
      expect(eff14.postHoldArmorShredBonus).toBeCloseTo(0.15, 6);
      expect(eff14.postHoldMaxVolleys).toBe(4);
    }
    expect(
      live60Res.warnings.some((w) => w.includes('empowered-shot disparity')),
      '[Commit 7K] live #14 postHoldMaxVolleys=4 (2.0x <= 4.0x) must emit 0 R85-3b disparity warnings',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('card[survival-recoil-bulwark][hold_fire_field_repair]: cardVisualMeta.detailSummary omits active post-hold empower fields') &&
          w.includes('postHoldMaxVolleys=4') &&
          w.includes('回膛'),
      ),
      '[Commit 7K] live #14 must flag unsynced cardVisualMeta.detailSummary until @tide-cards formats postHoldEmpower',
    ).toBe(true);

    // 2. [R87-1..5 Independent Read-Only Audit Guards]
    // R87-1 (#48 + #02) retired in Commit 7L after #799 Core Slice BB R2@0789c805 wired shared killHeatRefundBudget.
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card storm-pylon+kill-vent:')),
      '[R87-1 -> 7L] storm-pylon+kill-vent retired after #799 Core Slice BB R2',
    ).toBe(false);

    // R87-2: #32 + #26 zero-overheat auto-pick combo
    const warn872 = live60Res.warnings.find((w) => w.includes('cross-card choke-bore+cryo-inversion:'));
    expect(
      warn872 !== undefined &&
        warn872.includes('chassis-choke-bore-sabot') &&
        warn872.includes('chassis-cryo-inversion-core') &&
        warn872.includes('mawbore') &&
        warn872.includes('ashrain'),
      `[R87-2] live #32 + #26 must warn on zero-overheat Cryo sabot domination (got: ${warn872 ?? 'none'})`,
    ).toBe(true);

    // R87-3: #34 rail-corridor geometry lockout with #47 (166px > 165px) and #43 (190px > 180px)
    const warn873List = live60Res.warnings.filter((w) => w.includes('cross-card rail-corridor+cross-lane-max-dist:'));
    expect(
      warn873List.some((w) => w.includes('chassis-twin-beam-filament') && w.includes('166px') && w.includes('165px')),
      `[R87-3] live #34 + #47 must warn on 166px > 165px inner rail gap lockout (got: ${warn873List.join(' | ') || 'none'})`,
    ).toBe(true);
    expect(
      warn873List.some((w) => w.includes('ballistics-pain-shackle') && w.includes('190px') && w.includes('180px')),
      `[R87-3] live #34 + #43 must warn on 190px > 180px rail-center gap lockout (got: ${warn873List.join(' | ') || 'none'})`,
    ).toBe(true);

    // R87-4: #47 -> #45 #1 synergyPartnerIds trap + cross-card clean-target tax regression
    expect(
      live60Res.warnings.some((w) =>
        w.includes('[chassis-twin-beam-filament]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ballistics-slag-contagion'),
      ),
      '[R87-4] live #47 -> #45 #1 synergyPartnerIds trap must warn',
    ).toBe(true);
    const warn874Cross = live60Res.warnings.find((w) => w.includes('cross-card twin-beam+slag-contagion:'));
    expect(
      warn874Cross !== undefined &&
        warn874Cross.includes('chassis-twin-beam-filament') &&
        warn874Cross.includes('ballistics-slag-contagion'),
      `[R87-4] live #47 + #45 must warn on 0 on-hit status / clean-target tax collapse (got: ${warn874Cross ?? 'none'})`,
    ).toBe(true);

    // R87-5A & R87-5B: #36 undisclosed 0.25s cooldown floor + #42/#56 static "基伤" copy mismatch
    const warn875a = live60Res.warnings.find(
      (w) => w.includes('ballistics-ember-detonator') && w.includes('undisclosed perTargetAttachCooldownSec'),
    );
    expect(
      warn875a !== undefined && warn875a.includes('0.25s') && warn875a.includes('ashrain'),
      `[R87-5A] live #36 must warn on undisclosed 0.25s attach cooldown floor dropping ashrain hits (got: ${warn875a ?? 'none'})`,
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) => w.includes('ballistics-arc-conductor') && w.includes('static "基伤" copy'),
      ),
      '[R87-5B] live #42 must warn on static "50% 基伤" copy vs Redline-scaled pre-crit hit damage',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) => w.includes('ballistics-arc-pylon-beacon') && w.includes('static "基伤" copy'),
      ),
      '[R87-5B] live #56 must warn on static "35% 基伤" copy vs Redline-scaled pre-crit hit damage',
    ).toBe(true);

    // 3. [R88-1..4 Independent Read-Only Audit Guards]
    // R88-1 (#07 + #49) retired in Commit 7L after #800 Core Slice BC R2@c7ee77a2 extended joint caps to #49.
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card cold-bore+aegis-discharge:')),
      '[R88-1 -> 7L] cold-bore+aegis-discharge retired after #800 Core Slice BC R2',
    ).toBe(false);

    // R88-2: #26 + #49 zero-overheat Cryo-Redline Aegis auto-pick loop
    const warn882 = live60Res.warnings.find((w) => w.includes('cross-card cryo-inversion+aegis-discharge:'));
    expect(
      warn882 !== undefined &&
        warn882.includes('chassis-cryo-inversion-core') &&
        warn882.includes('survival-aegis-discharge'),
      `[R88-2] live #26 + #49 must warn on zero-overheat Cryo-Redline Aegis domination (got: ${warn882 ?? 'none'})`,
    ).toBe(true);

    // R88-3: #08 -> #31 sole synergyPartnerIds anti-synergy trap + mawbore 24.38/shot heat-chunk singularity
    expect(
      live60Res.warnings.some((w) =>
        w.includes('[chassis-charge-capacitor]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ballistics-casing-bypass'),
      ),
      '[R88-3] live #08 -> #31 sole synergyPartnerIds trap must warn',
    ).toBe(true);
    const warn883Cross = live60Res.warnings.find((w) => w.includes('cross-card charge+casing-bypass:'));
    expect(
      warn883Cross !== undefined &&
        warn883Cross.includes('chassis-charge-capacitor') &&
        warn883Cross.includes('ballistics-casing-bypass') &&
        warn883Cross.includes('mawbore') &&
        warn883Cross.includes('24.38'),
      `[R88-3] live #08 + #31 must warn on 0.84x pierced tax + mawbore 24.38/shot Redline singularity (got: ${warn883Cross ?? 'none'})`,
    ).toBe(true);

    // R88-4: #41 + #06 breachDamageTakenMultiplier bypass retired in Commit 7L after #800 Core Slice BC R2; #41 additive copy warning remains live
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card volatile-ashfall+wager-bypass:')),
      '[R88-4 -> 7L] volatile-ashfall+wager-bypass retired after #800 Core Slice BC R2',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) => w.includes('tide-volatile-ashfall') && w.includes('additive contactDamage'),
      ),
      '[R88-4] live #41 must warn on ambiguous "或触线引爆" copy obscuring additive contactDamage + 26 blast',
    ).toBe(true);

    // 3b. [R89-1 / R89-3 / R89-4 Independent Read-Only Audit Guards]
    const warn891Solo = live60Res.warnings.find(
      (w) => w.includes('tide-glass-bounty') && w.includes('pooled Tier-1 sustain under'),
    );
    expect(
      warn891Solo !== undefined && warn891Solo.includes('tidereel'),
      `[R89-1] live #20 must warn on tidereel pooled Tier-1 sustain > 38s under 1.0/s cap (got: ${warn891Solo ?? 'none'})`,
    ).toBe(true);
    const warn891Cross = live60Res.warnings.find((w) => w.includes('cross-card mutual-fragility+sustain-stack:'));
    expect(
      warn891Cross !== undefined &&
        warn891Cross.includes('chassis-gearshift-surge') &&
        warn891Cross.includes('survival-slag-plate-converter') &&
        warn891Cross.includes('chassis-thermal-sink-tower'),
      `[R89-1] live #20 must warn on uncoordinated sustain stacking with #21/#51/#58 (got: ${warn891Cross ?? 'none'})`,
    ).toBe(true);
    // R89-3: Tier-0 empowered-shot disparity (>4.0x) catches 5-volley cinderlob(1) vs ashrain(5) while clearing live 4-volley (4/1 = 4.0x)
    const fiveVolley14Res = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'survival-recoil-bulwark'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('至多 4 发', '至多 5 发'),
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'hold_fire_field_repair' ? { ...e, postHoldMaxVolleys: 5 } : e,
                ),
              },
            },
      ),
    });
    expect(
      fiveVolley14Res.warnings.some((w) => w.includes('T0 shots > 4.0x')),
      '[R89-3] 5-volley #14 must warn on 5.0x Tier-0 empowered-shot disparity (ashrain=5 vs cinderlob=1)',
    ).toBe(true);
    // R89-1 [Commit 7K R2 -> 7M BE R2 0.75/s]: #20 + #58 uses diminishing 2nd-tower cooling (1.8/s -> 48.7s/65.5s/234.3s, NOT Inf) and never false-positives compliant #20(0.75)+#58(0.80) cinderlob (37.1s <= 38s)
    expect(
      warn891Cross !== undefined &&
        warn891Cross.includes('chassis-thermal-sink-tower(cinderlob=48.7s,mawbore=65.5s,tidereel=234.3s)'),
      `[R89-1 R2 / BE R2] live #20(0.75/s) + #58 must compute diminishing 2nd-tower sustain (got: ${warn891Cross ?? 'none'})`,
    ).toBe(true);
    const compliantSink891 = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'tide-glass-bounty'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('1.0 点热量', '0.75 点热量'),
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'mutual_fragility_pact' ? { ...e, killHeatRefund: 0.75 } : e,
                ),
              },
            },
      ),
      expansionCards: stagedBundle.expansionCards.map((c) =>
        c.id !== 'chassis-thermal-sink-tower'
          ? c
          : ({
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'thermal_sink_tower_deploy' ? { ...e, bonusCoolPerSecPerTower: 0.8 } : e,
                ),
              },
            } as typeof c),
      ),
    });
    const compliantWarn891 = compliantSink891.warnings.find((w) => w.includes('cross-card mutual-fragility+sustain-stack:')) ?? '';
    expect(
      compliantWarn891.includes('chassis-thermal-sink-tower(cinderlob='),
      `[R89-1 R2] compliant #20(0.75) + #58(0.80, diminishing 1.20/s -> 37.1s <= 38s) must NOT false-positive cinderlob (got: ${compliantWarn891})`,
    ).toBe(false);

    // R89-4: #44 -> #42 synergyPartnerIds anti-synergy trap
    expect(
      live60Res.warnings.some((w) =>
        w.includes('[ballistics-shred-resonance]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ballistics-arc-conductor'),
      ),
      '[R89-4] live #44 -> #42 synergyPartnerIds anti-synergy trap must warn',
    ).toBe(true);

    // 4. Non-vacuous clear proofs for all R87-1..5, R88-1..4 & R89-1/3/4 guards + warning filter invariants
    const cleared7K = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'tide-glass-bounty'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'mutual_fragility_pact' ? { ...e, killHeatRefund: 0 } : e,
                ),
              },
            },
      ),
      expansionCards: stagedBundle.expansionCards.map((c) => {
        if (c.id === 'tide-storm-pylon-surge') {
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-kill-vent'] },
          };
        }
        if (c.id === 'chassis-choke-bore-sabot') {
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-cryo-inversion-core'] },
          };
        }
        if (c.id === 'tide-rail-corridor-protocol') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'rail_corridor_protocol_tide' ? { ...e, leftRailX: 195, rightRailX: 345 } : e,
              ),
            },
          } as typeof c;
        }
        if (c.id === 'chassis-twin-beam-filament') {
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'ballistics-slag-contagion'] },
          };
        }
        if (c.id === 'ballistics-ember-detonator') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（单目标内置 0.25 秒附雷冷却间隔）`,
            },
          } as typeof c;
        }
        if (c.id === 'ballistics-arc-conductor') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('50% 基伤', '当前非暴直击伤害的 50%'),
            },
          } as typeof c;
        }
        if (c.id === 'ballistics-arc-pylon-beacon') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('35% 基伤', '穿塔弹体非暴直击伤害的 35%'),
            },
          } as typeof c;
        }
        if (c.id === 'chassis-cryo-inversion-core') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（逆温锁冷窗内不退热）`,
            },
          } as typeof c;
        }
        if (c.id === 'survival-aegis-discharge') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [
                ...(c.draftPolicy.conflictsWithCardIds ?? []),
                'chassis-cold-bore-chamber',
                'chassis-cryo-inversion-core',
              ],
            },
          } as typeof c;
        }
        if (c.id === 'ballistics-casing-bypass') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-charge-capacitor'],
            },
          } as typeof c;
        }
        if (c.id === 'tide-volatile-ashfall') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace('或触线引爆', '或触线时额外引爆叠加本体破防伤'),
            },
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'tide-blood-surge'],
            },
          } as typeof c;
        }
        return c;
      }),
      cardVisualMeta: Object.fromEntries(
        Object.entries(stagedBundle.cardVisualMeta).map(([id, meta]) => [
          id,
          id === 'survival-recoil-bulwark'
            ? {
                ...meta,
                detailSummary: `${meta.detailSummary} · 回膛后停火真修满 1.5 点获 1.25 秒校膛强化（至多 4 发，122% 伤、+15% 破甲）`,
                synergyPartnerIds: [],
              }
            : { ...meta, synergyPartnerIds: [] },
        ]),
      ),
    });
    expect(cleared7K.ok, `[Commit 7K] cleared bundle must pass 0 errors: ${cleared7K.errors.join('; ')}`).toBe(true);
    for (const prefix of [
      'cross-card storm-pylon+kill-vent:',
      'cross-card choke-bore+cryo-inversion:',
      'cross-card rail-corridor+cross-lane-max-dist:',
      'cross-card twin-beam+slag-contagion:',
      'undisclosed perTargetAttachCooldownSec',
      'static "基伤" copy',
      'cross-card cold-bore+aegis-discharge:',
      'cross-card cryo-inversion+aegis-discharge:',
      'cross-card charge+casing-bypass:',
      'cross-card volatile-ashfall+wager-bypass:',
      'additive contactDamage',
      'pooled Tier-1 sustain under',
      'cross-card mutual-fragility+sustain-stack:',
      'cardVisualMeta.detailSummary omits active post-hold empower fields',
      'cardVisualMeta.synergyPartnerIds recommends anti-synergy trap',
    ]) {
      expect(
        cleared7K.warnings.some((w) => w.includes(prefix)),
        `[Commit 7K] cleared bundle must silence warning "${prefix}"`,
      ).toBe(false);
    }
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7K] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
    expect(
      live60Res.warnings.filter((w) => (w.startsWith('card[') || w.startsWith('expansionCard[')) && w.includes('slag-carapace')),
      '[Commit 7K] card warnings must not leak ashling ID slag-carapace',
    ).toEqual([]);
  });

  it('[Commit 7L / #799 Core Slice BB + #800 Core Slice BC Sync + R90-1..5] retires closed R87-1/R88-1/R88-4 guards, aligns R85-2 center-pellet mawbore math, closes R90-1..5 guards & core copy, and proves non-vacuous clearing', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });

    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7L] live 60-card bundle must pass 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. [#799 Core Slice BB R2 & #800 Core Slice BC R2 Retirements]
    for (const retired of [
      'cross-card storm-pylon+kill-vent:',
      'cross-card cold-bore+aegis-discharge:',
      'cross-card volatile-ashfall+wager-bypass:',
    ]) {
      expect(
        live60Res.warnings.some((w) => w.includes(retired)),
        `[Commit 7L / BB+BC] retired warning "${retired}" must no longer fire after #799 BB / #800 BC`,
      ).toBe(false);
    }

    // 2. [LIVE #07 Activation / #800 Core Slice BC R2] live chassis-cold-bore-chamber activates center-pellet coldPierceBonus=1
    //    with sharpened passiveCoolMultiplier=0.88 (1.49*0.88 = 1.3112 in [1.25, 1.38]), clearing R85-2 on 4/5 turrets (ridgebreaker/mawbore/ashlance/tidereel)
    const live07 = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    const eff07 = live07.ruleHook.effects[0]!;
    expect(eff07.kind).toBe('cold_bore_burst');
    if (eff07.kind === 'cold_bore_burst') {
      expect(eff07.coldPierceBonus).toBe(1);
      expect(eff07.coldDamageMultiplier).toBeCloseTo(1.49, 6);
      expect(eff07.coldShieldDamageMultiplier).toBeCloseTo(1.45, 6);
      expect(eff07.passiveCoolMultiplier).toBeCloseTo(0.88, 6);
    }
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('card[chassis-cold-bore-chamber][cold_bore_burst]: cardVisualMeta.detailSummary omits active coldPierceBonus (+1)'),
      ),
      '[Commit 7L / LIVE #07] live #07 coldPierceBonus=1 must flag unsynced cardVisualMeta.detailSummary until @tide-cards formats center-pellet pierce',
    ).toBe(true);
    const warn852Live = live60Res.warnings.find((w) => w.includes('unshielded multi-target T0/cold-hover DPS crushes')) ?? '';
    expect(warn852Live.includes('ashrain('), `[Commit 7L / BC] live #07 R85-2 monitors ashrain 3-target line (got: ${warn852Live})`).toBe(true);
    for (const cleanTurret of ['ridgebreaker(', 'mawbore(', 'ashlance(', 'tidereel(']) {
      expect(
        warn852Live.includes(cleanTurret),
        `[Commit 7L / BC] center-pellet coldPierceBonus=1 @ cool=0.88 must NOT trigger R85-2 crush on ${cleanTurret} (got: ${warn852Live})`,
      ).toBe(false);
    }

    // 3. [R90-1..5 Independent Read-Only Audit Guards & Core Copy -> Commit 7M #819 BH R2 Sync]
    // R90-1: #07 + #21 Cold-Bore x Gearshift cycle under post-#819 BH 1.65x joint cap (ridgebreaker 1.116x, tidereel 1.076x)
    const warn901 = live60Res.warnings.find((w) => w.includes('cross-card cold-bore+gearshift-surge:'));
    expect(
      warn901 !== undefined &&
        warn901.includes('chassis-cold-bore-chamber') &&
        warn901.includes('chassis-gearshift-surge') &&
        warn901.includes('ridgebreaker(1.116x') &&
        warn901.includes('tidereel(1.076x'),
      `[R90-1 / BH R2] live #07 + #21 must include bonusCritChance (+14%) lift & 1.65x cap in Cold-Bore x Gearshift ratios (got: ${warn901 ?? 'none'})`,
    ).toBe(true);
    // R90-1 non-vacuous bonusCritChance sensitivity: with surgeDamageMultiplier=1.0, bonusCritChance=0.35 still triggers while 0 clears
    const makeR901CritBundle = (bonusCrit: number) => {
      const b = baseStaged60();
      return {
        ...b,
        expansionCards: b.expansionCards.map((c) => {
          if (c.id !== 'chassis-gearshift-surge') return c;
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              effects: c.ruleHook.effects.map((e) =>
                e.kind === 'throttle_gearshift_surge'
                  ? { ...e, surgeDamageMultiplier: 1.0, bonusCritChance: bonusCrit }
                  : e,
              ),
            },
          } as typeof c;
        }),
      };
    };
    expect(
      validateGameData(makeR901CritBundle(0.35)).warnings.some((w) =>
        w.includes('cross-card cold-bore+gearshift-surge:'),
      ),
      '[R90-1] crit-only #21 (surgeDamageMultiplier=1.0, bonusCritChance=0.35) must still trigger R90-1 guard',
    ).toBe(true);
    expect(
      validateGameData(makeR901CritBundle(0)).warnings.some((w) =>
        w.includes('cross-card cold-bore+gearshift-surge:'),
      ),
      '[R90-1] negative control (surgeDamageMultiplier=1.0, bonusCritChance=0) must clear R90-1 guard',
    ).toBe(false);

    // R90-2 & R90-3 cross-card retired in Commit 7M after #819 Core Slice BH R2@4836040d; #51 -> #14 hover trap stays active!
    expect(live60Res.warnings.some((w) => w.includes('cross-card lock-cool-refund-bypass:'))).toBe(false);
    expect(live60Res.warnings.some((w) => w.includes('cross-card slag-plate+field-repair-empower:'))).toBe(false);
    expect(
      live60Res.warnings.some((w) =>
        w.includes('[survival-slag-plate-converter]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap survival-recoil-bulwark'),
      ),
      '[R90-3 / BH R2] live #51 -> #14 #1 synergyPartnerIds trap stays active when #14 postHoldEmpower is enabled',
    ).toBe(true);

    // R90-4: #55 -> #28 and #32 -> #31 synergyPartnerIds anti-synergy traps
    expect(
      live60Res.warnings.some((w) =>
        w.includes('[chassis-shoulder-autocannon]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ballistics-skewer-rupture'),
      ),
      '[R90-4] live #55 -> #28 #1 synergyPartnerIds trap must warn',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) =>
        w.includes('[chassis-choke-bore-sabot]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ballistics-casing-bypass'),
      ),
      '[R90-4] live #32 -> #31 synergyPartnerIds trap must warn',
    ).toBe(true);

    // R90-5: Core copy fixes (#15 lock-cool, #14/#07 joint 165%/+40% cap) + expansion copy-drift monitors (#48/#32/#49)
    const card15 = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
    const card14 = UPGRADE_CARDS.find((c) => c.id === 'survival-recoil-bulwark')!;
    const card07 = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    expect(card15.ruleHook.ruleChangeSummary, '[R90-5] live #15 must disclose #22/#26 lock-cool parity').toContain('锁冷');
    expect(card14.ruleHook.ruleChangeSummary, '[R90-5] live #14 must disclose joint 165% / +40% cap with #07').toMatch(/165%|1\.65/);
    expect(card07.ruleHook.ruleChangeSummary, '[R90-5] live #07 must disclose joint 165% / +40% cap').toMatch(/165%|1\.65/);
    expect(
      live60Res.warnings.some((w) => w.includes('tide-storm-pylon-surge') && w.includes('shared #02')),
      '[R90-5] live #48 must warn on undisclosed #02 shared 9.2/s cap & #22/#26 lock-cool copy drift',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('chassis-choke-bore-sabot') && w.includes('lock-cool')),
      '[R90-5] live #32 must warn on undisclosed #22/#26 lock-cool copy drift',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('survival-aegis-discharge') && w.includes('1.65x')),
      '[R90-5] live #49 must warn on undisclosed #07 joint 1.65x/+40% cap copy drift',
    ).toBe(true);

    // 4. Non-vacuous clear proofs for all R90-1..5 guards + warning filter invariants
    const cleared7L = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) => {
        if (c.id === 'chassis-kill-vent') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [
                ...(c.draftPolicy.conflictsWithCardIds ?? []),
                'chassis-redline-governor',
                'chassis-cryo-inversion-core',
              ],
            },
          };
        }
        return c;
      }),
      expansionCards: stagedBundle.expansionCards.map((c) => {
        if (c.id === 'chassis-gearshift-surge') {
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-cold-bore-chamber'] },
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（与冷膛首弹联用合封 165% 伤）`,
            },
          } as typeof c;
        }
        if (c.id === 'chassis-quench-discharge') {
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-redline-governor'] },
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（红线稳压锁冷窗内不触发泄压）`,
            },
          } as typeof c;
        }
        if (c.id === 'survival-slag-plate-converter') {
          return {
            ...c,
            draftPolicy: { ...c.draftPolicy, conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'survival-recoil-bulwark'] },
          } as typeof c;
        }
        if (c.id === 'tide-storm-pylon-surge') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（与杀烬急冷共享 9.2/秒返热上限，红线/逆温红线锁冷窗内不退热）`,
            },
          } as typeof c;
        }
        if (c.id === 'chassis-choke-bore-sabot') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（红线/逆温红线锁冷窗内不退热）`,
            },
          } as typeof c;
        }
        if (c.id === 'chassis-cryo-inversion-core') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（逆温锁冷窗内不退热）`,
            },
          } as typeof c;
        }
        if (c.id === 'survival-aegis-discharge') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（与冷膛首弹联用合封 165% 伤 / +40% 破甲）`,
            },
          } as typeof c;
        }
        return c;
      }),
      cardVisualMeta: Object.fromEntries(
        Object.entries(stagedBundle.cardVisualMeta).map(([id, meta]) => [
          id,
          id === 'chassis-kill-vent'
            ? { ...meta, detailSummary: `${meta.detailSummary}（红线稳压/逆温红线锁冷窗内不触发常态击杀排热）`, synergyPartnerIds: [] }
            : { ...meta, synergyPartnerIds: [] },
        ]),
      ),
    });
    expect(cleared7L.ok, `[Commit 7L] cleared bundle must pass 0 errors: ${cleared7L.errors.join('; ')}`).toBe(true);
    for (const prefix of [
      'cross-card cold-bore+gearshift-surge:',
      'cross-card lock-cool-refund-bypass:',
      'cross-card slag-plate+field-repair-empower:',
      'shared #02',
      'lock-cool',
      '1.65x/+40%',
      'cardVisualMeta.synergyPartnerIds recommends anti-synergy trap',
    ]) {
      expect(
        cleared7L.warnings.some((w) => w.includes(prefix)),
        `[Commit 7L] cleared bundle must silence warning "${prefix}"`,
      ).toBe(false);
    }
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7L] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
    expect(
      live60Res.warnings.filter((w) => (w.startsWith('card[') || w.startsWith('expansionCard[')) && w.includes('slag-carapace')),
      '[Commit 7L] card warnings must not leak ashling ID slag-carapace',
    ).toEqual([]);
  });

  it('[Commit 7M / #807 BE R2 + #819 BH R2 Sync + LIVE #20 0.75/s + LIVE #19 Rescue + R91-1..5 + R92-1..5 + R93-1..3] syncs BE/BH, rescues #19, and closes all R91, R92 & R93 guards', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });
    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7M] live 60-card bundle must pass 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. [#807 Core Slice BE R2] Live #20 killHeatRefund tightened to 0.75/s, hard-error > 0.75, R89-1 updated to 0.75/s (tidereel 50.0s)
    const live20 = UPGRADE_CARDS.find((c) => c.id === 'tide-glass-bounty')!;
    const eff20 = live20.ruleHook.effects[0]!;
    expect(eff20.kind).toBe('mutual_fragility_pact');
    if (eff20.kind === 'mutual_fragility_pact') {
      expect(eff20.killHeatRefund).toBeCloseTo(0.75, 6);
    }
    expect(live20.ruleHook.ruleChangeSummary).toContain('0.75');
    const overCap20Bundle = {
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'tide-glass-bounty'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'mutual_fragility_pact' ? { ...e, killHeatRefund: 0.8 } : e,
                ),
              },
            },
      ),
    };
    expect(
      validateGameData(overCap20Bundle).errors.some((e) => e.includes('killHeatRefund must be a finite number in [0, 0.75]')),
      '[Commit 7M / BE R2] killHeatRefund=0.80 must fail hard upper bound [0, 0.75]',
    ).toBe(true);
    const warn891Solo = live60Res.warnings.find(
      (w) => w.includes('card[tide-glass-bounty][mutual_fragility_pact]: pooled Tier-1 sustain under 0.75/s'),
    );
    expect(
      warn891Solo !== undefined && warn891Solo.includes('tidereel(pooled=50.0s)'),
      `[Commit 7M / BE R2] R89-1 solo warning must reflect 0.75/s cap (tidereel=50.0s; got: ${warn891Solo ?? 'none'})`,
    ).toBe(true);

    // 2. [LIVE #19 Rescue] extraSplittersPerTide=1, critChance=0.02 (+24%), critMult=0.04 (+48%), maxStacks=12, CORE20 3bff820e preserved
    const live19 = UPGRADE_CARDS.find((c) => c.id === 'tide-split-harvest')!;
    const eff19 = live19.ruleHook.effects[0]!;
    expect(eff19.kind).toBe('splitter_frenzy_harvest');
    if (eff19.kind === 'splitter_frenzy_harvest') {
      expect(eff19.extraOffspringPerSplit).toBe(1);
      expect(eff19.extraSplittersPerTide).toBe(1);
      expect(eff19.critChancePerOffspringKill).toBeCloseTo(0.02, 6);
      expect(eff19.critMultPerOffspringKill).toBeCloseTo(0.04, 6);
      expect(eff19.maxStacksPerTide).toBe(12);
    }
    expect(live19.ruleHook.ruleChangeSummary).toContain('每潮增派 1 只裂腔母灰');
    expect(live19.ruleHook.ruleChangeSummary).toContain('+2.0%');
    expect(live19.ruleHook.ruleChangeSummary).toContain('+4.0%');

    // 3. [#819 Core Slice BH R2 Retirements & Post-BH R90-1/R90-3 Parity]
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card lock-cool-refund-bypass:')),
      '[Commit 7M / BH R2] retired R90-2 lock-cool-refund-bypass warnings must be 0 after #819 BH R2',
    ).toBe(false);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card slag-plate+field-repair-empower:')),
      '[Commit 7M / BH R2] retired R90-3 dual-regime exploit warning must be 0 after #819 BH R2',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('[survival-slag-plate-converter]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap survival-recoil-bulwark') &&
          w.includes('actualHpHealed=0'),
      ),
      '[Commit 7M / BH R2] #51 -> #14 hover trap must stay active with post-BH actualHpHealed=0 wording',
    ).toBe(true);
    const warn901PostBH = live60Res.warnings.find((w) => w.includes('cross-card cold-bore+gearshift-surge:'));
    expect(
      warn901PostBH !== undefined &&
        warn901PostBH.includes('ridgebreaker(1.116x') &&
        warn901PostBH.includes('tidereel(1.076x'),
      `[Commit 7M / BH R2] R90-1 must use post-BH 1.65x joint cap (ridgebreaker 1.116x, tidereel 1.076x; got: ${warn901PostBH ?? 'none'})`,
    ).toBe(true);

    // 4. [R91-1..5 Guards -> Commit 7N #831 BJ R2 retires pre-BJ R91-1/R91-2 over-cooling/uncapped-amp warnings]
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card cold-bore+kill-vent:')),
      '[R91-1 -> Commit 7N #831 BJ R2] stale pre-BJ #07+#02 over-cooling warning retired cleanly',
    ).toBe(false);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card cold-bore+uncapped-amp:')),
      '[R91-2 -> Commit 7N #831 BJ R2] stale pre-BJ #07+#08/#32 uncapped amp warnings retired cleanly',
    ).toBe(false);
    for (const [src, dst] of [
      ['ballistics-sniper-horizon', 'chassis-shoulder-autocannon'],
      ['chassis-shoulder-autocannon', 'ballistics-sniper-horizon'],
      ['ballistics-skewer-rupture', 'ballistics-casing-bypass'],
      ['ballistics-casing-bypass', 'ballistics-skewer-rupture'],
      ['chassis-thermal-sink-tower', 'chassis-gearshift-surge'],
      ['survival-recoil-bulwark', 'ballistics-ember-detonator'],
      ['ballistics-ember-detonator', 'survival-recoil-bulwark'],
      ['tide-storm-pylon-surge', 'chassis-kill-vent'],
      ['ballistics-shrapnel-deathburst', 'ballistics-overkill-concussion'],
      ['ballistics-shrapnel-deathburst', 'ballistics-ember-detonator'],
    ] as const) {
      expect(
        live60Res.warnings.some((w) =>
          w.includes(`[${src}]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ${dst}`),
        ),
        `[R91-3/R91-4/R92-2/R92-3/R92-4] anti-synergy trap ${src} -> ${dst} must warn`,
      ).toBe(true);
    }
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card thermal-sink+gearshift:') &&
          w.includes('cinderlob') &&
          w.includes('mawbore') &&
          w.includes('ridgebreaker'),
      ),
      '[R91-4] live #58 + #21 must warn on infinite Tier-1 sustain & 17.0-unit Redline-skip singularity',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) => w.includes('chassis-cryo-inversion-core') && w.includes('lock-cool'),
      ),
      '[R91-5] live #26 must warn on omitting lock-cool refund suppression in ruleChangeSummary',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('card[survival-reactive-counterbarrage][hit_triggered_counter_salvo]') &&
          w.includes('detailSummary'),
      ),
      '[R91-5] live #15 must warn on cardVisualMeta.detailSummary omitting lock-cool & #14 hold-timer reset',
    ).toBe(true);

    // 5. [R92-1 & R92-5 Guards]
    const warn921List = live60Res.warnings.filter((w) => w.includes('cross-card cold-bore+pierce-line:'));
    expect(
      warn921List.some((w) => w.includes('ballistics-sniper-horizon')) &&
        warn921List.some((w) => w.includes('ballistics-skewer-rupture')) &&
        warn921List.some((w) => w.includes('ballistics-vacuum-slipstream')),
      `[R92-1] live #07 + (#12/#28/#30) must warn on zero-overheat cold-hover multi-target domination (got: ${warn921List.join(' | ') || 'none'})`,
    ).toBe(true);
    const live07 = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    expect(live07.ruleHook.ruleChangeSummary).toContain('末穿断头刃');
    const omit33On07Bundle = {
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'chassis-cold-bore-chamber'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace(/末穿断头刃/g, '首领'),
              },
            },
      ),
    };
    expect(
      validateGameData(omit33On07Bundle).errors.some(
        (e) => e.includes('card[chassis-cold-bore-chamber][cold_bore_burst]') && e.includes('末穿'),
      ),
      '[R92-5] omitting #33 clamping disclosure from active coldPierceBonus #07 must fail hard error',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) => w.includes('ballistics-terminal-execution') && w.includes('coldPierceBonus'),
      ),
      '[R92-5] live #33 must warn on omitting #07 coldPierceBonus erasure disclosure',
    ).toBe(true);

    // 6. [R93-1..3 Post-#819 Core Slice BH R2 Guards, Copy & Stale Over-Sustain Retirements]
    // R93-1: #23 quench_discharge_cone + #22 redline_governor_valve lock-cool CD/recovery/#16-barrier burn & copy omission
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card quench+redline-governor-lock:') &&
          w.includes('chassis-quench-discharge') &&
          w.includes('chassis-redline-governor'),
      ),
      '[R93-1] live #23 + #22 must warn on #819 BH R2 burning CD/recovery/#16 ventBarrierArmed when ventedHeat===0',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('chassis-quench-discharge') && w.includes('lock-cool')),
      '[R93-1] live #23 must warn on omitting #22 lock-cool suppression in ruleChangeSummary',
    ).toBe(true);
    // R93-2: #21 throttle_gearshift_surge omitting #07 joint 1.65x cap disclosure
    expect(
      live60Res.warnings.some((w) => w.includes('chassis-gearshift-surge') && w.includes('1.65x')),
      '[R93-2] live #21 must warn on omitting #07 joint 1.65x cap disclosure in ruleChangeSummary',
    ).toBe(true);
    // R93-3: #02 kill-vent core copy & hover drift + retire stale pre-BH #22+#02/#26+#02 over-sustain + guard #22<->#02 & #26->#02 traps
    const live02 = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
    expect(live02.ruleHook.ruleChangeSummary, '[R93-3] live #02 must disclose #22/#26 lock-cool suppression').toContain('锁冷');
    expect(
      live60Res.warnings.some(
        (w) => w.includes('card[chassis-kill-vent][kill_heat_vent]') && w.includes('detailSummary'),
      ),
      '[R93-3] live #02 must flag cardVisualMeta.detailSummary omitting #22/#26 lock-cool wording',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card cryo+kill-vent:')),
      '[R93-3 / #819 BH R2] stale pre-BH #26+#02 over-sustain warning must be retired',
    ).toBe(false);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card redline hover:') &&
          w.includes('chassis-redline-governor') &&
          w.includes('chassis-kill-vent'),
      ),
      '[R93-3 / #819 BH R2] stale pre-BH #22+#02 over-sustain warning must be retired',
    ).toBe(false);
    for (const [src, dst] of [
      ['chassis-kill-vent', 'chassis-redline-governor'],
      ['chassis-redline-governor', 'chassis-kill-vent'],
      ['chassis-cryo-inversion-core', 'chassis-kill-vent'],
    ] as const) {
      expect(
        live60Res.warnings.some((w) =>
          w.includes(`[${src}]: cardVisualMeta.synergyPartnerIds recommends anti-synergy trap ${dst}`),
        ),
        `[R93-3] post-#819 BH R2 anti-synergy trap ${src} -> ${dst} must warn`,
      ).toBe(true);
    }

    // 7. Non-vacuous clear proofs for all Commit 7M (R91-1..5, R92-1..5, R93-1..3) guards
    const cleared7M = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) => {
        if (c.id === 'chassis-cold-bore-chamber') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [
                ...(c.draftPolicy.conflictsWithCardIds ?? []),
                'chassis-kill-vent',
                'chassis-charge-capacitor',
                'chassis-choke-bore-sabot',
                'ballistics-sniper-horizon',
                'ballistics-skewer-rupture',
                'ballistics-vacuum-slipstream',
              ],
            },
          };
        }
        return c;
      }),
      expansionCards: stagedBundle.expansionCards.map((c) => {
        if (c.id === 'chassis-thermal-sink-tower') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-gearshift-surge'],
            },
          } as typeof c;
        }
        if (c.id === 'chassis-cryo-inversion-core') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（逆温锁冷窗内不退热）`,
            },
          } as typeof c;
        }
        if (c.id === 'ballistics-terminal-execution') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（与冷膛首弹联用时起始仍封顶 2 穿）`,
            },
          } as typeof c;
        }
        if (c.id === 'chassis-quench-discharge') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [...(c.draftPolicy.conflictsWithCardIds ?? []), 'chassis-redline-governor'],
            },
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（红线稳压锁冷窗内不触发泄压）`,
            },
          } as typeof c;
        }
        if (c.id === 'chassis-gearshift-surge') {
          return {
            ...c,
            ruleHook: {
              ...c.ruleHook,
              ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（与冷膛首弹合封 165% 伤）`,
            },
          } as typeof c;
        }
        return c;
      }),
      cardVisualMeta: Object.fromEntries(
        Object.entries(stagedBundle.cardVisualMeta).map(([id, meta]) => {
          if (id === 'chassis-kill-vent') {
            return [id, { ...meta, detailSummary: `${meta.detailSummary}（红线稳压/逆温红线锁冷窗内不触发排热）`, synergyPartnerIds: [] }];
          }
          if (id === 'survival-reactive-counterbarrage') {
            return [id, { ...meta, detailSummary: `${meta.detailSummary}（红线/逆温锁冷不退热，重置静默自修停火计时）`, synergyPartnerIds: [] }];
          }
          return [id, { ...meta, synergyPartnerIds: [] }];
        }),
      ),
    });
    expect(cleared7M.ok, `[Commit 7M] cleared bundle must pass 0 errors: ${cleared7M.errors.join('; ')}`).toBe(true);
    for (const prefix of [
      'cross-card cold-bore+kill-vent:',
      'cross-card cold-bore+uncapped-amp:',
      'cross-card thermal-sink+gearshift:',
      'cross-card cold-bore+pierce-line:',
      'cross-card quench+redline-governor-lock:',
      'cardVisualMeta.synergyPartnerIds recommends anti-synergy trap',
      'omits own <=35% lock-cool refund suppression',
      'card[survival-reactive-counterbarrage][hit_triggered_counter_salvo]: cardVisualMeta.detailSummary omits live constraints',
      'omits #07 coldPierceBonus erasure',
      'omits #22 redline lock-cool suppression',
      'omits #07 cold-bore joint 1.65x cap disclosure',
      'omits #22/#26 lock-cool refund suppression',
    ]) {
      expect(
        cleared7M.warnings.some((w) => w.includes(prefix)),
        `[Commit 7M] cleared bundle must silence warning "${prefix}"`,
      ).toBe(false);
    }

    // 8. Strict zero-leak invariants
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7M] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
    expect(
      live60Res.warnings.filter((w) => (w.startsWith('card[') || w.startsWith('expansionCard[')) && w.includes('slag-carapace')),
      '[Commit 7M] card warnings must not leak ashling ID slag-carapace',
    ).toEqual([]);
  });

  it('[Commit 7N / LIVE #13 Active Kill-Reforge + #831 Core Slice BJ R2 Sync + R94-1/2/4 Guards] activates live #13 (8.4s/0.30s/4.8s), syncs BJ R2 (#19 contract + R91-1/2 retirement), and closes R94-1/2/4 guards & core copy', async () => {
    const cardsExpMod = await import('../src/data/cardsExpansion.ts');
    const validateMod = await import('../tools/balance/validate.ts');
    const stagedBundle = validateMod.collectStagedExpansionBundle(cardsExpMod);
    const baseStaged60 = () => ({
      ...cloneBundle(),
      tunings: FIELD_TUNINGS,
      expansionCards: stagedBundle.expansionCards,
      cardVisualMeta: stagedBundle.cardVisualMeta,
    });
    const live60Res = validateGameData(baseStaged60());
    expect(live60Res.ok, `[Commit 7N] live 60-card bundle must pass 0 errors: ${live60Res.errors.join('; ')}`).toBe(true);

    // 1. LIVE #13 survival-ablative-plates active kill-reforge (8.4s / 0.30s / 4.8s) + honest core copy + hover UI drift warning
    const live13 = UPGRADE_CARDS.find((c) => c.id === 'survival-ablative-plates')!;
    const eff13 = live13.ruleHook.effects[0]!;
    expect(eff13.kind).toBe('regenerating_aegis_plate');
    if (eff13.kind === 'regenerating_aegis_plate') {
      expect(eff13.rechargeSec).toBeCloseTo(8.4, 6);
      expect(eff13.rechargeCutOnKillSec).toBeCloseTo(0.3, 6);
      expect(eff13.minRechargeSec).toBeCloseTo(4.8, 6);
    }
    expect(live13.ruleHook.ruleChangeSummary).toContain('8.4');
    expect(live13.ruleHook.ruleChangeSummary).toContain('0.30');
    expect(live13.ruleHook.ruleChangeSummary).toContain('4.8');
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('card[survival-ablative-plates][regenerating_aegis_plate]') &&
          w.includes('rechargeCutOnKillSec=0.3'),
      ),
      '[Commit 7N / LIVE #13] live #13 must surface cardVisualMeta.detailSummary hover drift until @tide-cards syncs 0.30s kill-reforge',
    ).toBe(true);

    // 2. [#831 Core Slice BJ R2] #19 optional contract schema bounds & copy/hover guards
    const bad19Bounds = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'tide-split-harvest'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'splitter_frenzy_harvest'
                    ? ({ ...e, offspringKillCritPrimeCooldownSec: 65, critArmorShredBonusAtMaxStacks: 0.45 } as unknown as typeof e)
                    : e,
                ),
              },
            },
      ),
    });
    expect(
      bad19Bounds.errors.some((e) => e.includes('offspringKillCritPrimeCooldownSec')),
      '[Commit 7N / BJ #19] offspringKillCritPrimeCooldownSec > 60 must hard-error',
    ).toBe(true);
    expect(
      bad19Bounds.errors.some((e) => e.includes('critArmorShredBonusAtMaxStacks')),
      '[Commit 7N / BJ #19] critArmorShredBonusAtMaxStacks > 0.30 must hard-error',
    ).toBe(true);
    const bad19Copy = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'tide-split-harvest'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                effects: c.ruleHook.effects.map((e) =>
                  e.kind === 'splitter_frenzy_harvest'
                    ? ({ ...e, offspringKillCritPrimeCooldownSec: 1.5, critArmorShredBonusAtMaxStacks: 0.2 } as unknown as typeof e)
                    : e,
                ),
              },
            },
      ),
    });
    expect(
      bad19Copy.errors.some((e) => e.includes('tide-split-harvest') && e.includes('ruleChangeSummary')),
      '[Commit 7N / BJ #19] activating #19 optional fields without disclosing them in ruleChangeSummary must hard-error',
    ).toBe(true);

    // 3. [#831 BJ R2 Retirements & R94-1 Cold-Bore Heat-Floor Bypass Guards]
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card cold-bore+kill-vent:')),
      '[Commit 7N / BJ R2] stale pre-BJ R91-1 #07+#02 over-cooling warning must be retired',
    ).toBe(false);
    expect(
      live60Res.warnings.some((w) => w.includes('cross-card cold-bore+uncapped-amp:')),
      '[Commit 7N / BJ R2] stale pre-BJ R91-2 #07+#08/#32 uncapped amp warnings must be retired',
    ).toBe(false);
    for (const partner of [
      'tide-storm-pylon-surge',
      'tide-glass-bounty',
      'survival-reactive-counterbarrage',
      'chassis-thermal-sink-tower',
    ] as const) {
      expect(
        live60Res.warnings.some(
          (w) => w.includes('cross-card cold-bore-floor-bypass:') && w.includes(partner),
        ),
        `[R94-1] live #07 + ${partner} bypassing #831 BJ resolveColdBoreHeatFloor must warn`,
      ).toBe(true);
    }

    // 4. [R94-2 Post-BJ #07+#02 / #07+#08 Trap Guards & #07+#32 Split Guard]
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card cold-bore+kill-vent-trap:') &&
          w.includes('chassis-cold-bore-chamber') &&
          w.includes('chassis-kill-vent') &&
          w.includes('-29.0% Tier-1 cool'),
      ),
      '[R94-2] post-BJ #07+#02 -11.2%..-12.5% 4-tier cold-hover DPS (-29.0% Tier-1 cool) trap must warn across 5/5 shared turrets',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card cold-bore+charge-cap-trap:') &&
          w.includes('chassis-cold-bore-chamber') &&
          w.includes('chassis-charge-capacitor'),
      ),
      '[R94-2] post-BJ #07+#08 -20.3%..-29.6% capped DPS trap must warn across 2/2 shared turrets',
    ).toBe(true);
    expect(
      live60Res.warnings.some(
        (w) =>
          w.includes('cross-card cold-bore+choke-bore-split:') &&
          w.includes('chassis-cold-bore-chamber') &&
          w.includes('chassis-choke-bore-sabot'),
      ),
      '[R94-2] post-BJ #07+#32 1-target regression vs 4-target pierce-line domination split must warn',
    ).toBe(true);

    // 5. [R94-4 Post-BJ #02/#07/#08/#32 Core Copy Hard Guards & Hover/Expansion Monitors]
    const live02 = UPGRADE_CARDS.find((c) => c.id === 'chassis-kill-vent')!;
    const live07 = UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!;
    const live08 = UPGRADE_CARDS.find((c) => c.id === 'chassis-charge-capacitor')!;
    expect(live02.ruleHook.ruleChangeSummary, '[R94-4] live #02 must disclose #07 cold-bore floor').toContain('冷膛');
    expect(live07.ruleHook.ruleChangeSummary, '[R94-4] live #07 must disclose #08/#32 joint cap').toContain('蓄压重发');
    expect(live07.ruleHook.ruleChangeSummary, '[R94-4] live #07 must disclose #32 joint cap').toContain('缩膛收束套');
    expect(live08.ruleHook.ruleChangeSummary, '[R94-4] live #08 must disclose #07 joint 165% cap').toContain('冷膛首弹');
    // Negative mutation proofs: omitting post-BJ disclosures from #02, #07 (even with coldPierceBonus omitted!), or #08 must hard-error
    const bad02Bj = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'chassis-kill-vent'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace(/冷膛/g, '高热'),
              },
            },
      ),
    });
    expect(
      bad02Bj.errors.some((e) => e.includes('chassis-kill-vent') && e.includes('cold-bore')),
      '[R94-4] omitting #07 cold-bore floor disclosure from #02 must hard-error',
    ).toBe(true);
    for (const stripPierce of [false, true] as const) {
      const bad07Bj = validateGameData({
        ...baseStaged60(),
        cards: UPGRADE_CARDS.map((c) =>
          c.id !== 'chassis-cold-bore-chamber'
            ? c
            : {
                ...c,
                ruleHook: {
                  ...c.ruleHook,
                  ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace(/退热|冷膛窗/g, '控温'),
                  effects: stripPierce
                    ? c.ruleHook.effects.map((e) =>
                        e.kind === 'cold_bore_burst' ? { ...e, coldPierceBonus: undefined } : e,
                      )
                    : c.ruleHook.effects,
                },
              },
        ),
      });
      expect(
        bad07Bj.errors.some((e) => e.includes('chassis-cold-bore-chamber') && e.includes('cold-bore refund floor')),
        `[R94-4] omitting cold-bore refund floor from #07 (stripPierce=${String(stripPierce)}) must hard-error unconditionally`,
      ).toBe(true);
    }
    const bad08Bj = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) =>
        c.id !== 'chassis-charge-capacitor'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: c.ruleHook.ruleChangeSummary.replace(/冷膛/g, '常规'),
              },
            },
      ),
    });
    expect(
      bad08Bj.errors.some((e) => e.includes('chassis-charge-capacitor') && e.includes('165% joint cap')),
      '[R94-4] omitting #07 165% joint cap disclosure from #08 must hard-error',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('chassis-choke-bore-sabot') && w.includes('1.65x')),
      '[R94-4] live #32 must warn on omitting #831 BJ #07 1.65x cap & 28% cold-bore floor',
    ).toBe(true);
    expect(
      live60Res.warnings.some((w) => w.includes('card[chassis-charge-capacitor][charge_release_cadence]') && w.includes('detailSummary')),
      '[R94-4] live #08 must warn on cardVisualMeta.detailSummary omitting #07 1.65x joint cap',
    ).toBe(true);

    // 6. Non-vacuous clear proof for all Commit 7N (R94-1/2/4 + #13 hover) warnings
    const cleared7N = validateGameData({
      ...baseStaged60(),
      cards: UPGRADE_CARDS.map((c) => {
        if (c.id === 'chassis-cold-bore-chamber') {
          return {
            ...c,
            draftPolicy: {
              ...c.draftPolicy,
              conflictsWithCardIds: [
                ...(c.draftPolicy.conflictsWithCardIds ?? []),
                'chassis-kill-vent',
                'chassis-charge-capacitor',
                'chassis-choke-bore-sabot',
                'tide-storm-pylon-surge',
                'tide-glass-bounty',
                'survival-reactive-counterbarrage',
                'chassis-thermal-sink-tower',
              ],
            },
          };
        }
        return c;
      }),
      expansionCards: stagedBundle.expansionCards.map((c) =>
        c.id !== 'chassis-choke-bore-sabot'
          ? c
          : {
              ...c,
              ruleHook: {
                ...c.ruleHook,
                ruleChangeSummary: `${c.ruleHook.ruleChangeSummary}（与冷膛首弹合封 165% 伤且冷膛窗内不退热）`,
              },
            } as typeof c,
      ),
      cardVisualMeta: Object.fromEntries(
        Object.entries(stagedBundle.cardVisualMeta).map(([id, meta]) => {
          if (id === 'survival-ablative-plates') {
            return [id, { ...meta, detailSummary: `${meta.detailSummary}（8.4秒再生，每击杀缩冷0.30秒，最短4.8秒）` }];
          }
          if (id === 'chassis-charge-capacitor') {
            return [id, { ...meta, detailSummary: `${meta.detailSummary}（与冷膛首弹合封 165% 伤）` }];
          }
          return [id, meta];
        }),
      ),
    });
    expect(cleared7N.ok, `[Commit 7N] cleared bundle must pass 0 errors: ${cleared7N.errors.join('; ')}`).toBe(true);
    for (const prefix of [
      'cross-card cold-bore-floor-bypass:',
      'cross-card cold-bore+kill-vent-trap:',
      'cross-card cold-bore+charge-cap-trap:',
      'cross-card cold-bore+choke-bore-split:',
      'omits #831 BJ #07 1.65x cap',
      'card[chassis-charge-capacitor][charge_release_cadence]: cardVisualMeta.detailSummary',
      'card[survival-ablative-plates][regenerating_aegis_plate]: cardVisualMeta.detailSummary',
    ]) {
      expect(
        cleared7N.warnings.some((w) => w.includes(prefix)),
        `[Commit 7N] cleared bundle must silence warning "${prefix}"`,
      ).toBe(false);
    }

    // 7. Strict zero-leak invariants
    expect(
      live60Res.warnings.filter((w) => !w.startsWith('cross-card ') && w.includes('EHP')),
      '[Commit 7N] zero non-cross-card warnings may contain uppercase EHP substring',
    ).toEqual([]);
    expect(
      live60Res.warnings.filter((w) => (w.startsWith('card[') || w.startsWith('expansionCard[')) && w.includes('slag-carapace')),
      '[Commit 7N] card warnings must not leak ashling ID slag-carapace',
    ).toEqual([]);
  });
});
