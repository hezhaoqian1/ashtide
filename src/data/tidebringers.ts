import type { TidebringerDef, TidebringerId, TidebringerPresentation } from './types.ts';

/**
 * Tide 5 milestone Tidebringer: 铁脊执潮者 (Ironspine Tidebringer).
 * Teaches three-stage phase progression:
 *   Phase 1 (铁脊坚壁): heavy carapace shield + escort bulwark aura; rewards armor shred and piercing.
 *   Phase 2 (裂脊召潮): halts at mid-road (440), drops carapace to expose core, vents ash-mites and heat flares.
 *   Phase 3 (灼核碾线): raises thin molten shell and chains telegraphed high-speed lunge surges toward the wall.
 */
const IRONSPINE_TIDEBRINGER: TidebringerDef = {
  id: 'tidebringer-ironspine',
  name: '铁脊执潮者',
  subtitle: '焦铁脊骨',
  tideNumber: 5,
  deathTier: 'standard',
  spawnDelaySec: 3,
  baseHp: 560,
  bodyRadius: 38,
  contactDamage: 35,
  attackCooldownSec: 2,
  reward: 65,
  threatWeight: 8,
  phases: [
    {
      phaseIndex: 1,
      name: '铁脊坚壁',
      hpThresholdRatio: 1,
      transitionStaggerSec: 0,
      speed: 30,
      stopRange: 0,
      shieldGrantRatio: 0.28,
      shieldDamageReduction: 0.48,
      armorHardness: 0.9,
      knockbackResist: 0.85,
      pressure: {
        kind: 'escort_bulwark',
        auraRadius: 140,
        escortDamageReduction: 0.25,
      },
    },
    {
      phaseIndex: 2,
      name: '裂脊召潮',
      hpThresholdRatio: 0.65,
      transitionStaggerSec: 0.45,
      speed: 24,
      stopRange: 440,
      shieldGrantRatio: 0,
      shieldDamageReduction: 0,
      armorHardness: 0.45,
      knockbackResist: 0.65,
      summon: {
        ashlingId: 'ash-mite',
        onEnterCount: 3,
        periodicCount: 2,
        intervalSec: 6.5,
        maxTotalSummons: 7,
        flankOffset: 65,
      },
      pressure: {
        kind: 'heat_flare',
        intervalSec: 5.5,
        telegraphSec: 0.9,
        turretHeatAdd: 16,
      },
    },
    {
      phaseIndex: 3,
      name: '灼核碾线',
      hpThresholdRatio: 0.3,
      transitionStaggerSec: 0.5,
      speed: 48,
      stopRange: 0,
      shieldGrantRatio: 0.14,
      shieldDamageReduction: 0.35,
      armorHardness: 0.78,
      knockbackResist: 0.75,
      pressure: {
        kind: 'lunge_surge',
        intervalSec: 4.5,
        telegraphSec: 0.75,
        durationSec: 1.1,
        speedMultiplier: 2.2,
        surgeKnockbackResist: 0.95,
      },
    },
  ],
};

/**
 * Tide 10 milestone Tidebringer: 灰幕铸潮者 (Veilcaster Tidebringer).
 * Tests target-switching discipline and ranged crossfire control:
 *   Phase 1 (灰幕织盾): summons twin fissure-husk anchors linked by shield tether (-45% unshreddable DR until anchors fall).
 *   Phase 2 (交叉火力): halts at mid-road (380), calls ember-spitters, and fires telegraphed 3-bolt ranged barrages.
 *   Phase 3 (孤幕崩压): abandons standoff (stopRange 0) and advances steadily with cinder-dart flankers while firing heavier 3-bolt barrages.
 */
const VEILCASTER_TIDEBRINGER: TidebringerDef = {
  id: 'tidebringer-veilcaster',
  name: '灰幕铸潮者',
  subtitle: '护盾织网',
  tideNumber: 10,
  deathTier: 'standard',
  spawnDelaySec: 3,
  baseHp: 420,
  bodyRadius: 40,
  contactDamage: 26,
  attackCooldownSec: 2.1,
  reward: 95,
  threatWeight: 10,
  phases: [
    {
      phaseIndex: 1,
      name: '灰幕织盾',
      hpThresholdRatio: 1,
      transitionStaggerSec: 0,
      speed: 26,
      stopRange: 440,
      shieldGrantRatio: 0.16,
      shieldDamageReduction: 0.4,
      armorHardness: 0.82,
      knockbackResist: 0.8,
      summon: {
        ashlingId: 'fissure-husk',
        onEnterCount: 2,
        periodicCount: 1,
        intervalSec: 11.0,
        maxTotalSummons: 3,
        flankOffset: 76,
      },
      pressure: {
        kind: 'escort_bulwark',
        auraRadius: 170,
        escortDamageReduction: 0.18,
      },
      shieldTether: {
        bossDamageReduction: 0.45,
        maxLinks: 2,
      },
    },
    {
      phaseIndex: 2,
      name: '交叉火力',
      hpThresholdRatio: 0.65,
      transitionStaggerSec: 0.45,
      speed: 28,
      stopRange: 380,
      shieldGrantRatio: 0.1,
      shieldDamageReduction: 0.32,
      armorHardness: 0.5,
      knockbackResist: 0.7,
      summon: {
        ashlingId: 'ember-spitter',
        onEnterCount: 2,
        periodicCount: 1,
        intervalSec: 9.5,
        maxTotalSummons: 3,
        flankOffset: 84,
      },
      pressure: {
        kind: 'ranged_barrage',
        range: 520,
        intervalSec: 5.2,
        telegraphSec: 0.95,
        projectileCount: 3,
        damagePerHit: 2,
      },
    },
    {
      phaseIndex: 3,
      name: '孤幕崩压',
      hpThresholdRatio: 0.32,
      transitionStaggerSec: 0.5,
      speed: 34,
      stopRange: 0,
      shieldGrantRatio: 0.08,
      shieldDamageReduction: 0.25,
      armorHardness: 0.66,
      knockbackResist: 0.75,
      summon: {
        ashlingId: 'cinder-dart',
        onEnterCount: 2,
        periodicCount: 0,
        intervalSec: 0,
        maxTotalSummons: 2,
        flankOffset: 76,
      },
      pressure: {
        kind: 'ranged_barrage',
        range: 520,
        intervalSec: 4.8,
        telegraphSec: 0.85,
        projectileCount: 3,
        damagePerHit: 3,
      },
    },
  ],
};

/**
 * Tide 15 milestone Tidebringer: 蚀壁冲潮者 (Breachfang Tidebringer).
 * Endgame high-tempo skill check combining charge-interrupt burst and heat discipline:
 *   Phase 1 (锋牙突进): rapid 5.2s lunge_surge charges with cinder-dart flankers; hit 6% maxHp burst during 1.15s telegraph to interrupt, stagger 0.90s, and shove back 105u.
 *   Phase 2 (炽喉裂锋): halts at mid-close range (320), thins carapace to 5% shield (0.42 hardness), vents +16 heat_flare while spawning splitting fissure-husks.
 *   Phase 3 (终段碾壁): accelerates high-frequency 4.4s lunge_surges with raised 7% maxHp interrupt threshold (0.80s stagger, 90u pushback).
 */
const BREACHFANG_TIDEBRINGER: TidebringerDef = {
  id: 'tidebringer-breachfang',
  name: '蚀壁冲潮者',
  subtitle: '熔牙破线',
  tideNumber: 15,
  deathTier: 'standard',
  spawnDelaySec: 3,
  baseHp: 1500,
  bodyRadius: 42,
  contactDamage: 24,
  attackCooldownSec: 2.0,
  reward: 130,
  threatWeight: 12,
  phases: [
    {
      phaseIndex: 1,
      name: '锋牙突进',
      hpThresholdRatio: 1,
      transitionStaggerSec: 0,
      speed: 28,
      stopRange: 0,
      shieldGrantRatio: 0.14,
      shieldDamageReduction: 0.35,
      armorHardness: 0.7,
      knockbackResist: 0.85,
      summon: {
        ashlingId: 'cinder-dart',
        onEnterCount: 2,
        periodicCount: 2,
        intervalSec: 7.5,
        maxTotalSummons: 8,
        flankOffset: 78,
      },
      pressure: {
        kind: 'lunge_surge',
        intervalSec: 5.2,
        telegraphSec: 1.15,
        durationSec: 0.9,
        speedMultiplier: 2.2,
        surgeKnockbackResist: 0.94,
      },
      chargeInterrupt: {
        damageThresholdRatio: 0.06,
        staggerSec: 0.9,
        pushbackRoadUnits: 105,
      },
    },
    {
      phaseIndex: 2,
      name: '炽喉裂锋',
      hpThresholdRatio: 0.65,
      transitionStaggerSec: 0.45,
      speed: 36,
      stopRange: 320,
      shieldGrantRatio: 0.05,
      shieldDamageReduction: 0.22,
      armorHardness: 0.42,
      knockbackResist: 0.7,
      summon: {
        ashlingId: 'fissure-husk',
        onEnterCount: 2,
        periodicCount: 1,
        intervalSec: 7.5,
        maxTotalSummons: 6,
        flankOffset: 84,
      },
      pressure: {
        kind: 'heat_flare',
        intervalSec: 5.0,
        telegraphSec: 0.9,
        turretHeatAdd: 16,
      },
    },
    {
      phaseIndex: 3,
      name: '终段碾壁',
      hpThresholdRatio: 0.3,
      transitionStaggerSec: 0.5,
      speed: 36,
      stopRange: 0,
      shieldGrantRatio: 0.08,
      shieldDamageReduction: 0.3,
      armorHardness: 0.68,
      knockbackResist: 0.86,
      summon: {
        ashlingId: 'cinder-dart',
        onEnterCount: 2,
        periodicCount: 2,
        intervalSec: 6.0,
        maxTotalSummons: 8,
        flankOffset: 80,
      },
      pressure: {
        kind: 'lunge_surge',
        intervalSec: 4.4,
        telegraphSec: 1.05,
        durationSec: 0.9,
        speedMultiplier: 2.25,
        surgeKnockbackResist: 0.96,
      },
      chargeInterrupt: {
        damageThresholdRatio: 0.07,
        staggerSec: 0.8,
        pushbackRoadUnits: 90,
      },
    },
  ],
};

/**
 * Tide 20 Grand Climax Tidebringer: 终烬执潮者 (Ashencrown Tidebringer — 三律灰冠).
 * Three-law endgame culmination rewriting global combat rules on every phase transition:
 *   Phase 1 (一律·熄冷压膛): thermal_suppression slows passive cooling to 80% while venting +10 heat_flare and summoning ember-spitters.
 *   Phase 2 (二律·灰潮沸腾): swarm_tempo_surge accelerates all non-boss ashers +16% with 16% non-stacking escort DR under 5-bolt ranged_barrage and continuous fissure-husk reinforcements.
 *   Phase 3 (三律·红线死斗): redline_brinkmanship raises shot heat +20% while granting +35% damage at >=50% heat (1.9575x stacked with redline) during relentless lunge_surges.
 */
const ASHENCROWN_TIDEBRINGER: TidebringerDef = {
  id: 'tidebringer-ashencrown',
  name: '终烬执潮者',
  subtitle: '三律灰冠',
  tideNumber: 20,
  deathTier: 'climax',
  spawnDelaySec: 1.5,
  baseHp: 6800,
  bodyRadius: 44,
  contactDamage: 18,
  attackCooldownSec: 2.1,
  reward: 220,
  threatWeight: 16,
  phases: [
    {
      phaseIndex: 1,
      name: '一律·熄冷压膛',
      hpThresholdRatio: 1,
      transitionStaggerSec: 0,
      speed: 38,
      stopRange: 400,
      shieldGrantRatio: 0.06,
      shieldDamageReduction: 0.25,
      armorHardness: 0.54,
      knockbackResist: 0.88,
      summon: {
        ashlingId: 'ember-spitter',
        onEnterCount: 1,
        periodicCount: 1,
        intervalSec: 12.0,
        maxTotalSummons: 5,
        flankOffset: 95,
      },
      pressure: {
        kind: 'heat_flare',
        intervalSec: 8.0,
        telegraphSec: 0.9,
        turretHeatAdd: 10,
      },
      ruleOverride: {
        kind: 'thermal_suppression',
        label: '热律封锁',
        summary: '炮台被动散热降至 80%',
        coolRateMultiplier: 0.8,
      },
    },
    {
      phaseIndex: 2,
      name: '二律·灰潮沸腾',
      hpThresholdRatio: 0.66,
      transitionStaggerSec: 0.55,
      speed: 32,
      stopRange: 340,
      shieldGrantRatio: 0.16,
      shieldDamageReduction: 0.36,
      armorHardness: 0.6,
      knockbackResist: 0.86,
      summon: {
        ashlingId: 'fissure-husk',
        onEnterCount: 2,
        periodicCount: 1,
        intervalSec: 8.5,
        maxTotalSummons: 10,
        flankOffset: 82,
      },
      pressure: {
        kind: 'ranged_barrage',
        range: 600,
        intervalSec: 6.5,
        telegraphSec: 1.0,
        projectileCount: 5,
        damagePerHit: 4,
      },
      ruleOverride: {
        kind: 'swarm_tempo_surge',
        label: '灰潮沸腾',
        summary: '全场灰者移速 +16% 且获 16% 护幕',
        enemySpeedMultiplier: 1.16,
        escortDamageReduction: 0.16,
      },
    },
    {
      phaseIndex: 3,
      name: '三律·红线死斗',
      hpThresholdRatio: 0.33,
      transitionStaggerSec: 0.6,
      speed: 20,
      stopRange: 0,
      shieldGrantRatio: 0.24,
      shieldDamageReduction: 0.42,
      armorHardness: 0.68,
      knockbackResist: 0.92,
      summon: {
        ashlingId: 'cinder-dart',
        onEnterCount: 2,
        periodicCount: 1,
        intervalSec: 7.0,
        maxTotalSummons: 10,
        flankOffset: 80,
      },
      pressure: {
        kind: 'lunge_surge',
        intervalSec: 6.5,
        telegraphSec: 1.0,
        durationSec: 1.0,
        speedMultiplier: 2.5,
        surgeKnockbackResist: 0.96,
      },
      ruleOverride: {
        kind: 'redline_brinkmanship',
        label: '红线死斗',
        summary: '单发产热 +20%，热量≥50% 伤害 +35%',
        heatPerShotMultiplier: 1.2,
        heatThresholdRatio: 0.5,
        hotDamageBonusRatio: 0.35,
      },
    },
  ],
};

export const TIDEBRINGERS: readonly TidebringerDef[] = [
  IRONSPINE_TIDEBRINGER,
  VEILCASTER_TIDEBRINGER,
  BREACHFANG_TIDEBRINGER,
  ASHENCROWN_TIDEBRINGER,
];

export const TIDEBRINGER_BY_ID: Readonly<Record<TidebringerId, TidebringerDef>> = {
  'tidebringer-ironspine': IRONSPINE_TIDEBRINGER,
  'tidebringer-veilcaster': VEILCASTER_TIDEBRINGER,
  'tidebringer-breachfang': BREACHFANG_TIDEBRINGER,
  'tidebringer-ashencrown': ASHENCROWN_TIDEBRINGER,
};

export const TIDEBRINGER_BY_TIDE: Readonly<Record<number, TidebringerDef>> = {
  [IRONSPINE_TIDEBRINGER.tideNumber]: IRONSPINE_TIDEBRINGER,
  [VEILCASTER_TIDEBRINGER.tideNumber]: VEILCASTER_TIDEBRINGER,
  [BREACHFANG_TIDEBRINGER.tideNumber]: BREACHFANG_TIDEBRINGER,
  [ASHENCROWN_TIDEBRINGER.tideNumber]: ASHENCROWN_TIDEBRINGER,
};

export function getTidebringerPresentation(def: TidebringerDef): TidebringerPresentation {
  return {
    id: def.id,
    tideNumber: def.tideNumber,
    name: def.name,
    subtitle: def.subtitle,
    formNames: [def.phases[0].name, def.phases[1].name, def.phases[2].name],
    phaseThresholds: [def.phases[1].hpThresholdRatio, def.phases[2].hpThresholdRatio],
    deathTier: def.deathTier ?? 'standard',
  };
}
