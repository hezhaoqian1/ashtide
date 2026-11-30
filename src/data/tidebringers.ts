import type { TidebringerDef, TidebringerId } from './types.ts';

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
        turretHeatAdd: 14,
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

export const TIDEBRINGERS: readonly TidebringerDef[] = [IRONSPINE_TIDEBRINGER];

export const TIDEBRINGER_BY_ID: Readonly<Record<TidebringerId, TidebringerDef>> = {
  'tidebringer-ironspine': IRONSPINE_TIDEBRINGER,
};

export const TIDEBRINGER_BY_TIDE: Readonly<Record<number, TidebringerDef>> = {
  [IRONSPINE_TIDEBRINGER.tideNumber]: IRONSPINE_TIDEBRINGER,
};
