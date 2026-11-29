import { describe, it, expect } from 'vitest';
import { ASHLINGS, TIDES, TURRETS, TURRET_IDS, UPGRADE_CARDS } from '../src/data/index.ts';
import type {
  AshlingDef,
  CardEffect,
  TideDef,
  TurretDef,
  UpgradeCardDef,
} from '../src/data/index.ts';
import { validateGameData } from '../tools/balance/validate.ts';
import type { GameDataBundle } from '../tools/balance/validate.ts';

function cloneBundle(): {
  turrets: TurretDef[];
  cards: UpgradeCardDef[];
  ashlings: AshlingDef[];
  tides: TideDef[];
} {
  return {
    turrets: [...TURRETS],
    cards: [...UPGRADE_CARDS],
    ashlings: [...ASHLINGS],
    tides: [...TIDES],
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
  it('accepts the real src/data/index.ts bundle with 0 errors and all 6 turrets', () => {
    const bundle: GameDataBundle = {
      turrets: TURRETS,
      cards: UPGRADE_CARDS,
      ashlings: ASHLINGS,
      tides: TIDES,
    };
    expect(TURRETS.length).toBe(6);
    expect(TURRETS.map((t) => t.id)).toEqual([...TURRET_IDS]);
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

    // Boundary: range === spitter.attackRange is reachable and accepted
    const exactRangeBundle = cloneBundle();
    exactRangeBundle.turrets[mawIdx] = {
      ...mawBase,
      stats: {
        ...mawBase.stats,
        range: spitter.attackRange,
      },
    };
    expect(validateGameData(exactRangeBundle).ok).toBe(true);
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
});
