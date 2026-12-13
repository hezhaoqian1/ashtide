/**
 * Deterministic 60Hz balance & synergy evaluation tool for Ashtide (灰潮)
 * expansion upgrade cards (Batch 1 and future Batch 2–4), driven directly
 * by the real src/sim/ engine.
 *
 * Pure erasable TypeScript (--erasableSyntaxOnly / Node 26+ compatible):
 * - Zero enums, zero parameter properties, explicit .ts import extensions
 * - Strictly deterministic PRNG and zero wall-clock timers
 */

import {
  BATCH3A_CARD_BY_ID,
  BATCH3A_EXPANSION_CARDS,
  BATCH3B_CARD_BY_ID,
  BATCH3B_EXPANSION_CARDS,
  BATCH4A1_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_CARD_BY_ID,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_CARD_BY_ID,
  BATCH4B2_EXPANSION_CARDS,
} from '../../src/data/cardsExpansion.ts';
import { TURRETS, TURRET_BY_ID, TURRET_IDS, hasBuildBurnSource, hasBuildStatusSource } from '../../src/data/index.ts';
import type { TurretDef, TurretId } from '../../src/data/index.ts';
import {
  ALL_CARD_BY_ID,
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  DEFENSE_LINE_Y,
  EXPANSION_HEAT_MULT_FLOOR,
  EXPANSION_IMPLEMENTED_CARDS,
  MAX_AIM_ANGLE,
  MIN_AIM_ANGLE,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  getActiveSynergyPartners,
  getActiveTidebringerRuleOverride,
  getCardVisualMeta,
  getThrottleTierSpec,
  hasActiveNegativeStatusExpansion,
  hashSimState,
  isBossEntering,
  stepSim,
  turretDefToCreateSimOptions,
} from '../../src/sim/index.ts';
import type {
  AnyUpgradeCardDef,
  Asher,
  DeployableEntity,
  SimEvent,
  SimInput,
  SimState,
  ThrottleTier,
  UpgradeChoiceView,
} from '../../src/sim/index.ts';
import { getCliArgs, isExecutedDirectly, setCliExitCode } from './cli-utils.ts';
import { createRng, hashString } from './rng.ts';
import type { Rng } from './rng.ts';

export const EXPANSION_EVAL_MODES = ['draft', 'solo', 'synergy', 'all'] as const;
export type ExpansionEvalMode = (typeof EXPANSION_EVAL_MODES)[number];

export const DEAD_CARD_MIN_OFFERS = 3;
export const DEAD_CARD_PICK_RATE_THRESHOLD = 0.12;
export const DEAD_CARD_SOLO_TIDE_LIFT_THRESHOLD = -1.0;
export const AUTO_PICK_MIN_OFFERS = 3;
export const AUTO_PICK_RATE_THRESHOLD = 0.78;
export const AUTO_PICK_SOLO_WIN_LIFT_THRESHOLD = 0.35;
export const AUTO_PICK_SOLO_TIDE_LIFT_THRESHOLD = 4.0;

const DEFAULT_MODE: ExpansionEvalMode = 'all';
const DEFAULT_RUNS = 36;
const DEFAULT_MAX_TIDES = 20;
const DEFAULT_SEED = 20261201;
const BOT_RECALC_INTERVAL_TICKS = 5;
const EMBER_MASS_DETONATE_THRESHOLD = 8;
const EMBER_HOLD_FIRE_TICKS = 32;
const PYLON_RELAY_SHOOT_COOLDOWN_TICKS = 28;
const URGENT_NEAR_LINE_Y = 670;
const CRITICAL_BREACH_Y = 740;
const AEGIS_FORGE_DANGER_Y = 540;
const WELD_QUIET_FIELD_MAX_Y = 460;
const WELD_QUIET_FIELD_MAX_ENEMIES = 3;
const PYLON_AIM_DANGER_Y = 600;
const IDLE_AIM_Y = 260;
const GUARDRAIL_MIN_SLOPE = 0.18;
const MAX_TICKS_PER_TIDE = 180 * TICK_RATE;
const QUENCH_DEFAULT_MIN_HEAT_RATIO = 0.6;
const QUENCH_DEFAULT_RANGE_ROAD_UNITS = 340;
const QUENCH_DEFAULT_HALF_ANGLE_DEG = 12;
const QUENCH_DEFAULT_MAX_VENT_HEAT = 22;
const FUEL_AIR_DEFAULT_ARMING_GRACE_TICKS = 15;
const SHACKLE_DEFAULT_LINK_TIMEOUT_TICKS = 150;
const SHACKLE_DEFAULT_LINK_MAX_DIST_ROAD_UNITS = 240;
const RESONANCE_ANCHOR_RADIUS_PX = 80 * ROAD_TO_WORLD_SCALE;
const SLAG_MINE_EMPOWERED_RADIUS_PX = 115 * ROAD_TO_WORLD_SCALE;
const SLAG_MINE_FLICK_COOLDOWN_TICKS = 16;
const SLAG_BLEED_DEFAULT_DEPTH_PX = 280 * ROAD_TO_WORLD_SCALE;
const SLAG_VENT_REENTRY_COOLDOWN_TICKS = 28;
const SLAG_VENT_RESUME_HEAT_RATIO = 0.45;
const CINDERLET_DEFAULT_CLUSTER_RADIUS_PX = (52 + 40) * ROAD_TO_WORLD_SCALE;
const CHOKE_BORE_DEFAULT_OPTIMAL_RANGE_PX = 460 * ROAD_TO_WORLD_SCALE;
const TARGET_SAMPLE_LIMIT = 32;

export const EXPANSION_BOT_FALLBACK_DEFAULTS = {
  redlineGovHeatMult: 0.88,
  aegisTideStartShield: 14,
  aegisHitsPerShieldRefill: 2,
  aegisShieldRefillAmount: 4,
  aegisEmpoweredWindowSec: 0.4,
  shoulderTurretDamage: 10,
  shoulderHeatPerCharge: 10,
  shoulderRangeRoadUnits: 400,
  pylonHeatThreshold: 125,
  pylonRelayMaxTargets: 3,
} as const;

export interface SynergyPresetDef {
  readonly id: string;
  readonly name: string;
  readonly cardIds: readonly string[];
  readonly turrets: readonly TurretId[];
}

/** Batch 3 synergy presets (#25/#26/#32/#33/#39/#45/#46/#52/#53/#59), promoted into EXPANSION_SYNERGY_PRESETS (preserved export for backward compatibility). */
export const BATCH3_SYNERGY_PRESETS: readonly SynergyPresetDef[] = [
  {
    id: 'cryo-choke-cinderlets',
    name: '冷域束流子雷 (#26+#32+#39)',
    cardIds: [
      'chassis-cryo-inversion-core',
      'chassis-choke-bore-sabot',
      'ballistics-cluster-cinderlets',
    ],
    turrets: ['ashrain', 'mawbore'],
  },
  {
    id: 'shred-contagion-slag-bleed',
    name: '蚀甲灰疫灼带 (#46+#45+#25)',
    cardIds: [
      'ballistics-shred-resonance',
      'ballistics-slag-contagion',
      'chassis-slag-bleed-cooler',
    ],
    turrets: ['ridgebreaker', 'cinderlob', 'tidereel'],
  },
  {
    id: 'terminal-skewer-trench',
    name: '末穿贯脊战壕 (#33+#28+#52)',
    cardIds: [
      'ballistics-terminal-execution',
      'ballistics-skewer-rupture',
      'survival-trench-baffle',
    ],
    turrets: ['ridgebreaker', 'ashlance', 'tidereel'],
  },
  {
    id: 'weld-bulkhead-adrenaline',
    name: '焊蜂铁闸绝境 (#59+#53+#03)',
    cardIds: [
      'survival-weld-drone-bay',
      'survival-emergency-bulkhead',
      'survival-redline-adrenaline',
    ],
    turrets: ['ashrain', 'tidereel'],
  },
];

export const EXPANSION_SYNERGY_PRESETS: readonly SynergyPresetDef[] = [
  {
    id: 'redline-gearshift-skewer',
    name: '红线换档轨针 (#21+#22+#28)',
    cardIds: [
      'chassis-gearshift-surge',
      'chassis-redline-governor',
      'ballistics-skewer-rupture',
    ],
    turrets: ['ashlance', 'tidereel'],
  },
  {
    id: 'high-voltage-pylon-grid',
    name: '高压电网阵地 (#42+#56+#55)',
    cardIds: [
      'ballistics-arc-conductor',
      'ballistics-arc-pylon-beacon',
      'chassis-shoulder-autocannon',
    ],
    turrets: ['ashrain', 'mawbore', 'tidereel'],
  },
  {
    id: 'silent-ember-aegis-loop',
    name: '静默爆盾循环 (#36+#49+#16)',
    cardIds: [
      'ballistics-ember-detonator',
      'survival-aegis-discharge',
      'survival-emergency-purge-shield',
    ],
    turrets: ['ashrain', 'cinderlob', 'mawbore'],
  },
  {
    id: 'bankshot-overkill-sweep',
    name: '折轨溢伤清屏 (#29+#28+#35)',
    cardIds: [
      'ballistics-guardrail-bankshot',
      'ballistics-skewer-rupture',
      'ballistics-overkill-concussion',
    ],
    turrets: ['ridgebreaker', 'ashlance'],
  },
  {
    id: 'quench-gearshift-aegis',
    name: '骤冷换档蓄盾 (#23+#21+#49)',
    cardIds: [
      'chassis-quench-discharge',
      'chassis-gearshift-surge',
      'survival-aegis-discharge',
    ],
    turrets: ['ashrain', 'ridgebreaker', 'ashlance'],
  },
  {
    id: 'fuel-air-ember-cascade',
    name: '油气灰雷连爆 (#37+#36)',
    cardIds: [
      'ballistics-scorch-fuel-air',
      'ballistics-ember-detonator',
    ],
    turrets: ['ashrain', 'cinderlob', 'mawbore'],
  },
  {
    id: 'slag-mine-fuel-air',
    name: '地桩油气爆 (#57+#37)',
    cardIds: ['ballistics-slag-mine-stake', 'ballistics-scorch-fuel-air'],
    turrets: ['ashrain', 'ashlance', 'mawbore'],
  },
  {
    id: 'vacuum-skewer',
    name: '真空贯脊串 (#30+#28)',
    cardIds: ['ballistics-vacuum-slipstream', 'ballistics-skewer-rupture'],
    turrets: ['ashlance', 'tidereel'],
  },
  ...BATCH3_SYNERGY_PRESETS,
];

/** Backward-compatible alias exporting the full expansion synergy preset list. */
export const BATCH1_SYNERGY_PRESETS: readonly SynergyPresetDef[] = EXPANSION_SYNERGY_PRESETS;

export const BATCH4_EXPANSION_CARDS: readonly AnyUpgradeCardDef[] = [
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
];

/** Staged Batch 4 synergy presets covering all 10 Batch 4 cards (#27/#34/#40/#41/#47/#48/#51/#54/#58/#60). */
export const BATCH4_SYNERGY_PRESETS: readonly SynergyPresetDef[] = [
  {
    id: 'kiln-draft-contagion',
    name: '鼓风灰疫导炉 (#27+#45+#58)',
    cardIds: [
      'tide-kiln-draft-bellows',
      'ballistics-slag-contagion',
      'chassis-thermal-sink-tower',
    ],
    turrets: ['ridgebreaker', 'ashlance', 'tidereel'],
  },
  {
    id: 'rail-shatter-skewer',
    name: '双渠破盾贯脊 (#34+#40+#28)',
    cardIds: [
      'tide-rail-corridor-protocol',
      'ballistics-shatter-breach-charge',
      'ballistics-skewer-rupture',
    ],
    turrets: ['ridgebreaker', 'ashlance', 'tidereel'],
  },
  {
    id: 'filament-barricade-storm',
    name: '弧丝磁阻雷暴 (#47+#60+#48)',
    cardIds: [
      'chassis-twin-beam-filament',
      'tide-gravity-barricade-rig',
      'tide-storm-pylon-surge',
    ],
    turrets: ['ridgebreaker', 'ashlance', 'cinderlob', 'tidereel'],
  },
  {
    id: 'ashfall-capacitor-thermal',
    name: '硝灰稳盾导炉 (#41+#54+#58)',
    cardIds: [
      'tide-volatile-ashfall',
      'survival-thermal-shield-capacitor',
      'chassis-thermal-sink-tower',
    ],
    turrets: ['ridgebreaker', 'ashrain', 'ashlance', 'tidereel'],
  },
  {
    id: 'slag-plate-salvage-baffle',
    name: '熔壳破甲战壕 (#51+#17+#52)',
    cardIds: [
      'survival-slag-plate-converter',
      'tide-armor-salvage-bounty',
      'survival-trench-baffle',
    ],
    turrets: ['ridgebreaker', 'ashrain', 'mawbore', 'tidereel'],
  },
];

const STAGED_AND_IMPLEMENTED_CARDS: readonly AnyUpgradeCardDef[] = [
  ...ALL_IMPLEMENTED_UPGRADE_CARDS,
  ...BATCH3A_EXPANSION_CARDS.filter((c) => ALL_CARD_BY_ID[c.id] === undefined),
  ...BATCH3B_EXPANSION_CARDS.filter((c) => ALL_CARD_BY_ID[c.id] === undefined),
  ...BATCH4_EXPANSION_CARDS.filter((c) => ALL_CARD_BY_ID[c.id] === undefined),
];

function getKnownCardById(cardId: string): AnyUpgradeCardDef | undefined {
  return (
    ALL_CARD_BY_ID[cardId] ??
    BATCH3A_CARD_BY_ID[cardId] ??
    BATCH3B_CARD_BY_ID[cardId] ??
    BATCH4A1_CARD_BY_ID[cardId] ??
    BATCH4B1_CARD_BY_ID[cardId] ??
    BATCH4B2_CARD_BY_ID[cardId]
  );
}

export interface ExpansionBotState {
  lastRecalcTick: number;
  cachedAimX: number;
  cachedAimY: number;
  cachedHasTarget: boolean;
  cachedHasUrgent: boolean;
  cachedAlertMask: number;
  cachedTargetProtected: boolean;
  emberDetonateHoldTicksLeft: number;
  ventBarrierHoldActive: boolean;
  shoulderPauseTicks: number;
  lastPylonShotTick: number;
  lastSlagMineShotTick: number;
  deployableAimShotsFired: number;
  slagBleedHoldTicksLeft: number;
  slagVentCooldownTicks: number;
}

export interface ExpansionEvalOptions {
  readonly mode?: ExpansionEvalMode;
  readonly runs?: number;
  readonly soloRunsPerTurret?: number;
  readonly synergyRunsPerTurret?: number;
  readonly maxTides?: number;
  readonly seed?: number;
  readonly turret?: TurretId | 'all';
  readonly cardIds?: readonly string[];
  readonly json?: boolean;
}

export interface DraftRunSummary {
  readonly runIndex: number;
  readonly turretId: TurretId;
  readonly seed: number;
  readonly outcome: 'victory' | 'defeat';
  readonly finalTide: number;
  readonly kills: number;
  readonly finalStateHash: string;
  readonly offeredCardIds: readonly string[];
  readonly pickedCardIds: readonly string[];
}

export interface DraftTurretSummary {
  readonly turretId: TurretId;
  readonly turretName: string;
  readonly runs: number;
  readonly winRate: number;
  readonly avgTide: number;
}

export interface DraftCardMetrics {
  readonly cardId: string;
  readonly name: string;
  readonly archetype: string;
  readonly rarity: string;
  readonly eligibleRuns: number;
  readonly runsOffered: number;
  readonly timesOffered: number;
  readonly runsPicked: number;
  readonly offerRate: number;
  readonly pickRateWhenOffered: number;
  readonly winRateWhenPicked: number;
  readonly winRateWhenNotPicked: number;
  readonly winRateLift: number;
  readonly avgTideWhenPicked: number;
  readonly triggerEventsPerRun: number;
  readonly totalTriggerEvents: number;
}

export interface DraftEvalReport {
  readonly runs: number;
  readonly maxTides: number;
  readonly baseSeed: number;
  readonly overallWinRate: number;
  readonly avgTideReached: number;
  readonly byTurret: readonly DraftTurretSummary[];
  readonly cards: readonly DraftCardMetrics[];
  readonly runSummaries: readonly DraftRunSummary[];
  readonly fingerprintHash: string;
}

export interface SoloCardMetrics {
  readonly cardId: string;
  readonly name: string;
  readonly archetype: string;
  readonly rarity: string;
  readonly eligibleTurrets: readonly TurretId[];
  readonly runs: number;
  readonly baselineAvgTide: number;
  readonly cardAvgTide: number;
  readonly soloTideLift: number;
  readonly baselineWinRate: number;
  readonly cardWinRate: number;
  readonly soloWinLift: number;
  readonly triggerEventsPerRun: number;
  readonly totalTriggerEvents: number;
}

export interface SoloEvalReport {
  readonly runsPerTurret: number;
  readonly maxTides: number;
  readonly baseSeed: number;
  readonly cards: readonly SoloCardMetrics[];
  readonly fingerprintHash: string;
}

export interface SynergyPresetMetrics {
  readonly id: string;
  readonly name: string;
  readonly cardIds: readonly string[];
  readonly turrets: readonly TurretId[];
  readonly runs: number;
  readonly baselineAvgTide: number;
  readonly synergyAvgTide: number;
  readonly tideLift: number;
  readonly baselineWinRate: number;
  readonly synergyWinRate: number;
  readonly winRateLift: number;
  readonly totalSynergyEvents: number;
  readonly avgSynergyEventsPerRun: number;
  readonly cardEventsPerRun: Readonly<Record<string, number>>;
}

export interface SynergyEvalReport {
  readonly runsPerTurret: number;
  readonly maxTides: number;
  readonly baseSeed: number;
  readonly presets: readonly SynergyPresetMetrics[];
  readonly fingerprintHash: string;
}

export type HealthAlertKind = 'DEAD_CARD' | 'AUTO_PICK';

export interface CardHealthAlert {
  readonly kind: HealthAlertKind;
  readonly cardId: string;
  readonly cardName: string;
  readonly reason: string;
}

export interface ExpansionBalanceReport {
  readonly mode: ExpansionEvalMode;
  readonly runs: number;
  readonly maxTides: number;
  readonly baseSeed: number;
  readonly turretFilter: TurretId | 'all';
  readonly draft: DraftEvalReport | null;
  readonly solo: SoloEvalReport | null;
  readonly synergy: SynergyEvalReport | null;
  readonly alerts: readonly CardHealthAlert[];
  readonly fingerprintHash: string;
}

interface SingleSimRunResult {
  readonly turretId: TurretId;
  readonly seed: number;
  readonly outcome: 'victory' | 'defeat';
  readonly finalTide: number;
  readonly kills: number;
  readonly finalStateHash: string;
  readonly offeredCardIds: readonly string[];
  readonly offeredCardCounts: ReadonlyMap<string, number>;
  readonly pickedCardIds: readonly string[];
  readonly cardEventCounts: ReadonlyMap<string, number>;
}

interface TurretBaselineRecord {
  readonly turretId: TurretId;
  readonly seedIndex: number;
  readonly seed: number;
  readonly outcome: 'victory' | 'defeat';
  readonly finalTide: number;
  readonly finalStateHash: string;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return value === Number.POSITIVE_INFINITY ? max : min;
  }
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function round4(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const rounded = Number(value.toFixed(4));
  return rounded === 0 ? 0 : rounded;
}

function clampRate(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return round4(clamp(value, 0, 1));
}

function isTurretId(value: string): value is TurretId {
  return (TURRET_IDS as readonly string[]).includes(value);
}

function isEvalMode(value: string): value is ExpansionEvalMode {
  return (EXPANSION_EVAL_MODES as readonly string[]).includes(value);
}

function normalizeSeed(seed: number): number {
  const truncated = Number.isFinite(seed) ? Math.trunc(seed) : DEFAULT_SEED;
  return truncated === 0 ? 0 : truncated;
}

function deriveSeed(
  baseSeed: number,
  scope: string,
  key: string,
  index: number,
): number {
  const hex = hashString(
    `cards-expansion-sim-v1|seed=${normalizeSeed(baseSeed)}|scope=${scope}|key=${key}|i=${index}`,
  );
  return parseInt(hex, 16) >>> 0;
}

export function createExpansionBotState(): ExpansionBotState {
  return {
    lastRecalcTick: -BOT_RECALC_INTERVAL_TICKS - 1,
    cachedAimX: TURRET_X,
    cachedAimY: IDLE_AIM_Y,
    cachedHasTarget: false,
    cachedHasUrgent: false,
    cachedAlertMask: 0,
    cachedTargetProtected: false,
    emberDetonateHoldTicksLeft: 0,
    ventBarrierHoldActive: false,
    shoulderPauseTicks: 0,
    lastPylonShotTick: -PYLON_RELAY_SHOOT_COOLDOWN_TICKS - 1,
    lastSlagMineShotTick: -SLAG_MINE_FLICK_COOLDOWN_TICKS - 1,
    deployableAimShotsFired: -1,
    slagBleedHoldTicksLeft: 0,
    slagVentCooldownTicks: 0,
  };
}

function isAsherEngageable(state: SimState, asher: Asher): boolean {
  if (!(asher.hp > 0)) {
    return false;
  }
  if (
    !Number.isFinite(asher.x) ||
    !Number.isFinite(asher.y) ||
    !Number.isFinite(asher.radius) ||
    asher.radius < 0
  ) {
    return false;
  }
  if (!(asher.y + asher.radius > TOP_ENGAGE_Y)) {
    return false;
  }
  if (asher.isBoss) {
    if (isBossEntering(asher) || (asher.phaseTransitionTicks ?? 0) > 0) {
      return false;
    }
  }
  const specRange = state.turret.spec.range ?? 0;
  if (specRange > 0) {
    const dist = Math.hypot(asher.x - state.turret.x, asher.y - state.turret.y);
    const delivery = state.turret.spec.delivery;
    const hitAllowance =
      delivery === 'delayed_mortar'
        ? (state.turret.spec.blastRadius ?? 0)
        : delivery === 'returning_blade'
          ? Math.max(state.turret.spec.projectileRadius, state.turret.spec.blastRadius ?? 0)
          : state.turret.spec.projectileRadius;
    const rangeBoost =
      (state.expansionMods?.guardrailMaxWallBounces ?? 0) > 0
        ? Math.max(1, state.expansionMods?.guardrailBankedRangeMult ?? 1.0)
        : 1;
    if (!(dist <= specRange * rangeBoost + hitAllowance + asher.radius)) {
      return false;
    }
  }
  return true;
}

function compareNearWall(a: Asher, b: Asher): number {
  if (a.y !== b.y) {
    return b.y - a.y;
  }
  return a.id - b.id;
}

function countEnemiesNearPoint(
  state: SimState,
  cx: number,
  cy: number,
  radiusPx: number,
): number {
  const radiusSq = radiusPx * radiusPx;
  let count = 0;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a)) {
      continue;
    }
    const dx = a.x - cx;
    const dy = a.y - cy;
    if (dx * dx + dy * dy <= radiusSq) {
      count += 1;
    }
  }
  return count;
}

function hasMawborePylonLineup(state: SimState, pylon: DeployableEntity): boolean {
  const tx = state.turret.x;
  const ty = state.turret.y;
  const vx = pylon.x - tx;
  const vy = pylon.y - ty;
  const pylonDist = Math.hypot(vx, vy);
  if (pylonDist < 1e-6) {
    return false;
  }
  const ux = vx / pylonDist;
  const uy = vy / pylonDist;
  const specRange = state.turret.spec.range ?? 0;
  // Mawbore 19-degree scatter cone => half-angle tan(9.5 deg) ~= 0.167
  const coneSlope = 0.167;
  const ashers = state.ashers;

  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a)) {
      continue;
    }
    const ex = a.x - tx;
    const ey = a.y - ty;
    const proj = ex * ux + ey * uy;
    if (proj < pylonDist - 48) {
      continue;
    }
    if (specRange > 0 && proj > specRange + a.radius) {
      continue;
    }
    const perp = Math.abs(ex * uy - ey * ux);
    const maxPerp = Math.min(64, Math.max(24, proj * coneSlope)) + a.radius;
    if (perp <= maxPerp) {
      return true;
    }
  }
  return false;
}

function findBestShootablePylon(
  state: SimState,
  turretId: TurretId,
  maxEnemyY: number,
): DeployableEntity | null {
  const deployables = state.deployables;
  if (!Array.isArray(deployables) || deployables.length === 0) {
    return null;
  }
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasArcPylon !== true ||
    (em.pylonGlobalRelayCooldownTicks ?? 0) > 0
  ) {
    return null;
  }
  const relayRadiusPx = (em.pylonRelayRadiusRoadUnits || 160) * ROAD_TO_WORLD_SCALE;
  const relayMaxTargets = Math.max(
    1,
    Math.trunc(em.pylonRelayMaxTargets ?? EXPANSION_BOT_FALLBACK_DEFAULTS.pylonRelayMaxTargets),
  );
  const specRange = state.turret.spec.range ?? 0;

  let best: DeployableEntity | null = null;
  let bestCappedNearby = 0;
  let bestNearby = 0;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind !== 'arc_pylon' ||
      !(d.remainingTicks > 0) ||
      !(d.relayCooldownTicks <= 0) ||
      !Number.isFinite(d.x) ||
      !Number.isFinite(d.y) ||
      !Number.isFinite(d.radius) ||
      d.radius < 0
    ) {
      continue;
    }
    if (specRange > 0) {
      const dist = Math.hypot(d.x - state.turret.x, d.y - state.turret.y);
      if (!(dist <= specRange + d.radius)) {
        continue;
      }
    }
    if (turretId === 'mawbore') {
      // Mawbore has steep distance falloff: only aim through a pylon when enemies are near/behind it
      // along the shotgun cone and not diverting away from a much closer front-line threat.
      if (maxEnemyY >= 520 && d.y < maxEnemyY - 120) {
        continue;
      }
      if (!hasMawborePylonLineup(state, d)) {
        continue;
      }
    }
    const nearby = countEnemiesNearPoint(state, d.x, d.y, relayRadiusPx);
    const cappedNearby = Math.min(nearby, relayMaxTargets);
    if (
      cappedNearby > bestCappedNearby ||
      (cappedNearby === bestCappedNearby &&
        (nearby > bestNearby || (nearby === bestNearby && best !== null && d.id < best.id)))
    ) {
      bestCappedNearby = cappedNearby;
      bestNearby = nearby;
      best = d;
    }
  }
  return bestNearby >= 1 ? best : null;
}

function computeGuardrailBankAim(
  state: SimState,
  target: Asher,
  turretId: TurretId,
): { readonly aimX: number; readonly aimY: number } | null {
  const delivery = state.turret.spec.delivery;
  if (delivery === 'delayed_mortar' || delivery === 'returning_blade') {
    return null;
  }
  if (target.y > 685 || target.y < TOP_ENGAGE_Y + 25) {
    return null;
  }

  // Mawbore has steep distance falloff; only bankshot targets genuinely close to flanks.
  const flankThreshold = turretId === 'mawbore' ? 105 : 42;
  const distFromCenter = Math.abs(target.x - TURRET_X);
  if (distFromCenter < flankThreshold) {
    return null;
  }

  if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) {
    return null;
  }
  const wallX = target.x < TURRET_X ? ROAD_LEFT : ROAD_RIGHT;
  const tx = state.turret.x;
  const ty = state.turret.y;
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
    return null;
  }
  const rawSpeed = state.turret.spec.projectileSpeed;
  const projSpeed = Number.isFinite(rawSpeed) ? Math.max(200, rawSpeed) : 200;

  // First-pass mirror distance to estimate travel lead for moving ashers
  const rawMirrorX = 2 * wallX - target.x;
  const rawDist = Math.hypot(rawMirrorX - tx, target.y - ty);
  const leadSec = Number.isFinite(rawDist) ? clamp(rawDist / projSpeed, 0, 0.45) : 0;
  const vx = Number.isFinite(target.vx) ? target.vx : 0;
  const vy = Number.isFinite(target.vy) ? target.vy : 0;
  const rawLeadX = target.x + vx * leadSec;
  const rawLeadY = target.y + vy * leadSec;
  const leadX = clamp(Number.isFinite(rawLeadX) ? rawLeadX : target.x, ROAD_LEFT + 14, ROAD_RIGHT - 14);
  const leadY = clamp(Number.isFinite(rawLeadY) ? rawLeadY : target.y, TOP_ENGAGE_Y + 24, DEFENSE_LINE_Y - 30);

  const mirrorX = 2 * wallX - leadX;
  const dx = mirrorX - tx;
  const dy = leadY - ty;
  if (!(dy < -24) || !(Math.abs(dx) >= 1e-6)) {
    return null;
  }

  const tWall = (wallX - tx) / dx;
  if (!(tWall > 0.05 && tWall < 0.98)) {
    return null;
  }
  const wallY = ty + dy * tWall;
  if (!(wallY >= TOP_ENGAGE_Y + 12 && wallY <= DEFENSE_LINE_Y - 12)) {
    return null;
  }

  const segDx = wallX - tx;
  const segDy = wallY - ty;
  if (!(-segDy >= Math.abs(segDx) * GUARDRAIL_MIN_SLOPE)) {
    return null;
  }

  const angle = Math.atan2(segDy, segDx);
  if (!(angle >= MIN_AIM_ANGLE + 0.04 && angle <= MAX_AIM_ANGLE - 0.04)) {
    return null;
  }

  const totalDist = Math.hypot(dx, dy);
  const specRange = state.turret.spec.range ?? 0;
  if (Number.isFinite(specRange) && specRange > 0) {
    const rawBankMult = state.expansionMods?.guardrailBankedRangeMult ?? 1.0;
    const bankedRangeMult = Number.isFinite(rawBankMult) && rawBankMult > 0 ? rawBankMult : 1.0;
    if (!(totalDist <= specRange * bankedRangeMult - 12)) {
      return null;
    }
  }

  if (!Number.isFinite(wallX) || !Number.isFinite(wallY)) {
    return null;
  }
  return { aimX: wallX, aimY: wallY };
}

function isFinitePositive(v: number | undefined): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function findArcConductorTarget(state: SimState): Asher | null {
  const em = state.expansionMods;
  if (em === undefined || em.hasArcConductor !== true || (em.arcDischargeCooldownTicks ?? 0) > 0) {
    return null;
  }
  const chainRadiusPx = (em.arcChainRadiusRoadUnits || 165) * ROAD_TO_WORLD_SCALE;
  const ashers = state.ashers;
  const deployables = Array.isArray(state.deployables) ? state.deployables : null;

  // Phase 1: Find an engageable anchored asher that ACTUALLY has another anchored neighbor
  // (within chainRadiusPx + b.radius) or an active arc_pylon (within chainRadiusPx + d.radius)
  let bestDetonate: Asher | null = null;
  let anyAnchored = false;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a) || !isFinitePositive(a.arcAnchorTicksLeft)) {
      continue;
    }
    anyAnchored = true;
    let hasReachablePartner = false;
    for (let j = 0; j < ashers.length; j += 1) {
      if (i === j) continue;
      const b = ashers[j]!;
      if (!isAsherEngageable(state, b) || !isFinitePositive(b.arcAnchorTicksLeft)) {
        continue;
      }
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const reach = chainRadiusPx + b.radius;
      if (dx * dx + dy * dy <= reach * reach) {
        hasReachablePartner = true;
        break;
      }
    }
    if (!hasReachablePartner && deployables !== null) {
      for (let dIdx = 0; dIdx < deployables.length; dIdx += 1) {
        const d = deployables[dIdx]!;
        if (d.kind === 'arc_pylon' && d.remainingTicks > 0) {
          const dx = d.x - a.x;
          const dy = d.y - a.y;
          const reach = chainRadiusPx + d.radius;
          if (dx * dx + dy * dy <= reach * reach) {
            for (let k = 0; k < ashers.length; k += 1) {
              const u = ashers[k]!;
              if (u.id === a.id || !isAsherEngageable(state, u)) continue;
              const ux = u.x - d.x;
              const uy = u.y - d.y;
              const uReach = chainRadiusPx + u.radius;
              if (ux * ux + uy * uy <= uReach * uReach) {
                hasReachablePartner = true;
                break;
              }
            }
            if (hasReachablePartner) break;
          }
        }
      }
    }
    if (hasReachablePartner && (bestDetonate === null || compareNearWall(a, bestDetonate) < 0)) {
      bestDetonate = a;
    }
  }
  if (bestDetonate !== null) {
    return bestDetonate;
  }

  // Phase 2: No anchored pair within chain radius yet — tag an unanchored neighbor within chainRadiusPx
  // of an anchored asher to complete a reachable circuit on the next shot!
  if (!anyAnchored) {
    return null;
  }
  let bestUnanchored: Asher | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a) || !isFinitePositive(a.arcAnchorTicksLeft)) {
      continue;
    }
    for (let j = 0; j < ashers.length; j += 1) {
      const u = ashers[j]!;
      if (!isAsherEngageable(state, u) || isFinitePositive(u.arcAnchorTicksLeft)) {
        continue;
      }
      const dx = u.x - a.x;
      const dy = u.y - a.y;
      const distSq = dx * dx + dy * dy;
      const reach = chainRadiusPx + u.radius;
      if (distSq <= reach * reach && distSq < bestDistSq) {
        bestDistSq = distSq;
        bestUnanchored = u;
      }
    }
  }
  return bestUnanchored;
}

function findBestShootableSlagMine(
  state: SimState,
  turretId: TurretId,
  maxEnemyY: number,
): DeployableEntity | null {
  const deployables = state.deployables;
  if (state.expansionMods?.hasSlagMineStake !== true || !Array.isArray(deployables) || deployables.length === 0) return null;
  const specRange = state.turret.spec.range ?? 0;
  let best: DeployableEntity | null = null;
  let bestNearby = 0;
  for (let i = 0; i < deployables.length; i += 1) {
    const d = deployables[i]!;
    if (
      d.kind !== 'slag_mine_stake' ||
      !(d.remainingTicks > 0) ||
      !(d.actionCooldownTicks <= 0) ||
      !Number.isFinite(d.x) ||
      !Number.isFinite(d.y) ||
      !Number.isFinite(d.radius) ||
      d.radius < 0
    ) {
      continue;
    }
    if (specRange > 0 && !(Math.hypot(d.x - state.turret.x, d.y - state.turret.y) <= specRange + d.radius)) continue;
    if (turretId === 'mawbore') {
      if (maxEnemyY >= 520 && d.y < maxEnemyY - 120) {
        continue;
      }
      if (!hasMawborePylonLineup(state, d)) {
        continue;
      }
    }
    const nearby = countEnemiesNearPoint(state, d.x, d.y, SLAG_MINE_EMPOWERED_RADIUS_PX);
    if (nearby > bestNearby || (nearby > 0 && nearby === bestNearby && best !== null && (d.y > best.y || (d.y === best.y && d.id < best.id)))) {
      bestNearby = nearby;
      best = d;
    }
  }
  const minNearby = turretId === 'mawbore' ? 2 : 1;
  return bestNearby >= minNearby ? best : null;
}

function findResonanceAnchorTarget(state: SimState): Asher | null {
  const em = state.expansionMods;
  if (em?.hasResonanceCrater !== true || state.tick > (em.resonanceAnchorExpireTick ?? -1)) return null;
  const radiusSq = RESONANCE_ANCHOR_RADIUS_PX * RESONANCE_ANCHOR_RADIUS_PX;
  let best: Asher | null = null;
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (!isAsherEngageable(state, a)) continue;
    const dx = a.x - em.resonanceAnchorX;
    const dy = a.y - em.resonanceAnchorY;
    if (dx * dx + dy * dy <= radiusSq && (best === null || compareNearWall(a, best) < 0)) best = a;
  }
  return best;
}

function findSkewerAlignedTarget(state: SimState): Asher | null {
  const em = state.expansionMods;
  if (em === undefined || (em.hasSkewerRupture !== true && em.hasVacuumSlipstream !== true)) {
    return null;
  }
  const minLineup = 2;
  const ashers = state.ashers;
  const tx = state.turret.x;
  const ty = state.turret.y;
  const sampleLimit = Math.min(ashers.length, 14);
  if (sampleLimit < minLineup) {
    return null;
  }

  let bestTarget: Asher | null = null;
  let bestScore = minLineup - 1;
  for (let i = 0; i < sampleLimit; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a)) {
      continue;
    }
    const rdx = a.x - tx;
    const rdy = a.y - ty;
    const len = Math.hypot(rdx, rdy);
    if (len < 1e-6) {
      continue;
    }
    const ux = rdx / len;
    const uy = rdy / len;
    let linedUp = 1;
    for (let j = 0; j < sampleLimit; j += 1) {
      if (i === j) {
        continue;
      }
      const b = ashers[j]!;
      if (!isAsherEngageable(state, b)) {
        continue;
      }
      const bx = b.x - tx;
      const by = b.y - ty;
      const proj = bx * ux + by * uy;
      if (proj <= 0) {
        continue;
      }
      const perp = Math.abs(bx * uy - by * ux);
      if (perp <= b.radius + 10) {
        linedUp += 1;
      }
    }
    const score = linedUp + a.y * 0.0005;
    if (linedUp >= minLineup && score > bestScore) {
      bestScore = score;
      bestTarget = a;
    }
  }
  return bestTarget;
}

function findVacuumLaneTarget(state: SimState): Asher | null {
  const em = state.expansionMods;
  const lanes = state.vacuumLanes;
  if (em?.hasVacuumSlipstream !== true || !Array.isArray(lanes) || lanes.length === 0) {
    return null;
  }
  let bestTarget: Asher | null = null;
  let bestScore = 0;
  for (let l = 0; l < lanes.length; l += 1) {
    const lane = lanes[l]!;
    if (
      !isFinitePositive(lane.remainingTicks) ||
      !Number.isFinite(lane.x0) ||
      !Number.isFinite(lane.y0) ||
      !Number.isFinite(lane.x1) ||
      !Number.isFinite(lane.y1) ||
      !isFinitePositive(lane.halfWidthPx)
    ) continue;
    const dx = lane.x1 - lane.x0;
    const dy = lane.y1 - lane.y0;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) continue;
    let laneCount = 0;
    let laneHasBoss = false;
    let laneBest: Asher | null = null;
    let laneBestAxisDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < state.ashers.length; i += 1) {
      const a = state.ashers[i]!;
      if (!isAsherEngageable(state, a)) continue;
      const t = clamp(((a.x - lane.x0) * dx + (a.y - lane.y0) * dy) / lenSq, 0, 1);
      const px = lane.x0 + dx * t;
      const py = lane.y0 + dy * t;
      const dist = Math.hypot(a.x - px, a.y - py);
      if (dist <= lane.halfWidthPx + a.radius) {
        laneCount += 1;
        if (a.isBoss) {
          laneHasBoss = true;
          laneBest = a;
          laneBestAxisDist = -1;
        } else if (!laneHasBoss && (dist < laneBestAxisDist - 4 || (Math.abs(dist - laneBestAxisDist) <= 4 && (laneBest === null || compareNearWall(a, laneBest) < 0)))) {
          laneBestAxisDist = dist;
          laneBest = a;
        }
      }
    }
    if (laneBest !== null && (laneHasBoss || laneCount >= 3)) {
      const score = laneCount + (laneHasBoss ? 4 : 0) + laneBest.y * 0.001;
      if (score > bestScore) {
        bestScore = score;
        bestTarget = laneBest;
      }
    }
  }
  return bestTarget;
}

function findFurnaceArmedClusterTarget(state: SimState): Asher | null {
  const em = state.expansionMods;
  if (em?.hasFurnaceOverpressure !== true || em.furnaceOverpressureArmed !== true) {
    return null;
  }
  const blastR = (em.furnaceBlastRadiusRoadUnits ?? 225) * ROAD_TO_WORLD_SCALE;
  let best: Asher | null = null;
  let bestWeight = 0;
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (!isAsherEngageable(state, a)) continue;
    const nearby = countEnemiesNearPoint(state, a.x, a.y, blastR);
    const weight = nearby + (a.isBoss ? 3 : a.armor > 0 || a.shield > 0 ? 1.5 : 0) + a.y * 0.0005;
    if (weight > bestWeight) {
      bestWeight = weight;
      best = a;
    }
  }
  return best;
}

function findCasingBypassAlignedTarget(state: SimState): Asher | null {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasCasingBypass !== true ||
    state.turret.spec.pierce < 3 ||
    state.turret.spec.delivery === 'delayed_mortar'
  ) {
    return null;
  }
  const ashers = state.ashers;
  const tx = state.turret.x;
  const ty = state.turret.y;
  const sampleLimit = Math.min(ashers.length, 14);
  if (sampleLimit < 2) {
    return null;
  }

  let bestTarget: Asher | null = null;
  let bestScore = 0;
  for (let i = 0; i < sampleLimit; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a)) {
      continue;
    }
    const rdx = a.x - tx;
    const rdy = a.y - ty;
    const len = Math.hypot(rdx, rdy);
    if (len < 1e-6) {
      continue;
    }
    const ux = rdx / len;
    const uy = rdy / len;
    let protectedBehind = 0;
    let shieldedBehind = 0;
    for (let j = 0; j < sampleLimit; j += 1) {
      if (i === j) {
        continue;
      }
      const b = ashers[j]!;
      if (
        !isAsherEngageable(state, b) ||
        (b.shield <= 0 && b.armor <= 0 && !b.isBoss && b.archetype !== 'armored')
      ) {
        continue;
      }
      const bx = b.x - tx;
      const by = b.y - ty;
      const proj = bx * ux + by * uy;
      if (proj <= len) {
        continue;
      }
      const perp = Math.abs(bx * uy - by * ux);
      if (perp <= b.radius + 10) {
        protectedBehind += 1;
        if (b.shield > 0) {
          shieldedBehind += 1;
        }
      }
    }
    if (protectedBehind >= 1) {
      const score = shieldedBehind * 2 + protectedBehind + a.y * 0.0005;
      if (score > bestScore) {
        bestScore = score;
        bestTarget = a;
      }
    }
  }
  return bestTarget;
}

function hasThreatInQuenchCone(state: SimState, aimX: number, aimY: number): boolean {
  const em = state.expansionMods;
  if (em === undefined || em.hasQuenchDischarge !== true) {
    return false;
  }
  const rangePx =
    (em.quenchRangeRoadUnits || QUENCH_DEFAULT_RANGE_ROAD_UNITS) * ROAD_TO_WORLD_SCALE;
  const halfAngleRad =
    ((em.quenchConeHalfAngleDeg || QUENCH_DEFAULT_HALF_ANGLE_DEG) * Math.PI) / 180;
  const turret = state.turret;
  const clampedAimY = Math.min(aimY, turret.y - 16);
  const coneAngle = clamp(
    Math.atan2(clampedAimY - turret.y, aimX - turret.x),
    MIN_AIM_ANGLE,
    MAX_AIM_ANGLE,
  );
  const coneUx = Math.cos(coneAngle);
  const coneUy = Math.sin(coneAngle);
  const ashers = state.ashers;

  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a)) {
      continue;
    }
    const dx = a.x - turret.x;
    const dy = a.y - turret.y;
    const distSq = dx * dx + dy * dy;
    const reach = rangePx + a.radius;
    if (distSq > reach * reach) {
      continue;
    }
    const dist = Math.sqrt(distSq);
    if (dist <= a.radius + 1e-9) {
      return true;
    }
    const cosDelta = clamp((dx * coneUx + dy * coneUy) / dist, -1, 1);
    const deltaAngle = Math.acos(cosDelta);
    const angRadius = Math.asin(clamp(a.radius / dist, 0, 1));
    if (deltaAngle <= halfAngleRad + angRadius + 1e-9) {
      return true;
    }
  }
  return false;
}

function countRayAlignedEnemies(
  state: SimState,
  target: Asher,
  maxHits: number,
): number {
  const tx = state.turret.x;
  const ty = state.turret.y;
  const rdx = target.x - tx;
  const rdy = target.y - ty;
  const len = Math.hypot(rdx, rdy);
  if (!Number.isFinite(len) || !(len > 1e-6)) {
    return 1;
  }
  const ux = rdx / len;
  const uy = rdy / len;
  const ashers = state.ashers;
  const sampleLimit = Math.min(ashers.length, 14);
  let hits = 0;
  for (let i = 0; i < sampleLimit; i += 1) {
    const b = ashers[i]!;
    if (!isAsherEngageable(state, b)) continue;
    const bx = b.x - tx;
    const by = b.y - ty;
    const proj = bx * ux + by * uy;
    if (proj <= 0) continue;
    const perp = Math.abs(bx * uy - by * ux);
    if (perp <= b.radius + 10) {
      hits += 1;
      if (hits >= maxHits) {
        return maxHits;
      }
    }
  }
  return hits;
}

const armedZoneRemainingBurnScratch: number[] = [];
const armedZoneBlastCountScratch: number[] = [];
const armedZoneRemTicksScratch: number[] = [];

function findArmedBurnZoneTarget(state: SimState, closestThreat: Asher | null): Asher | null {
  const em = state.expansionMods;
  if (em === undefined || em.hasScorchFuelAir !== true || state.burnZones.length === 0) {
    return null;
  }
  const rawGrace = em.fuelAirArmingGraceTicks;
  const graceTicks =
    typeof rawGrace === 'number' && Number.isFinite(rawGrace)
      ? Math.max(0, Math.trunc(rawGrace))
      : FUEL_AIR_DEFAULT_ARMING_GRACE_TICKS;
  const zones = state.burnZones;
  const ashers = state.ashers;
  const blastRadiusMult =
    typeof em.fuelAirBlastRadiusMult === 'number' && Number.isFinite(em.fuelAirBlastRadiusMult)
      ? clamp(em.fuelAirBlastRadiusMult, 0.5, 4)
      : 1.45;
  const maxBlastRadiusPx =
    typeof em.fuelAirMaxBlastRadiusPx === 'number' && Number.isFinite(em.fuelAirMaxBlastRadiusPx)
      ? Math.max(20, em.fuelAirMaxBlastRadiusPx)
      : 165;

  // Pass 1: precompute armed eligibility & blastCount once per zone (O(Z * N) instead of O(N^2 * Z), zero allocation)
  const zoneCount = zones.length;
  armedZoneRemainingBurnScratch.length = zoneCount;
  armedZoneBlastCountScratch.length = zoneCount;
  armedZoneRemTicksScratch.length = zoneCount;
  let armedCount = 0;
  for (let zIdx = 0; zIdx < zoneCount; zIdx += 1) {
    const z = zones[zIdx]!;
    if (
      !isFinitePositive(z.remainingTicks) ||
      !isFinitePositive(z.radius) ||
      !isFinitePositive(z.dps) ||
      !Number.isFinite(z.x) ||
      !Number.isFinite(z.y)
    ) {
      armedZoneRemainingBurnScratch[zIdx] = 0;
      continue;
    }
    const rawCreated = z.createdAtTick;
    const createdTick = typeof rawCreated === 'number' && Number.isFinite(rawCreated) ? rawCreated : 0;
    if (state.tick - createdTick < graceTicks) {
      armedZoneRemainingBurnScratch[zIdx] = 0;
      continue;
    }
    const remainingBurn = z.dps * (z.remainingTicks / TICK_RATE);
    if (!isFinitePositive(remainingBurn)) {
      armedZoneRemainingBurnScratch[zIdx] = 0;
      continue;
    }
    const blastR = Math.min(maxBlastRadiusPx, z.radius * blastRadiusMult);
    armedZoneRemainingBurnScratch[zIdx] = remainingBurn;
    armedZoneBlastCountScratch[zIdx] = countEnemiesNearPoint(state, z.x, z.y, blastR);
    armedZoneRemTicksScratch[zIdx] = z.remainingTicks;
    armedCount += 1;
  }
  if (armedCount === 0) {
    return null;
  }

  const isLance = state.turret.spec.delivery === 'escalating_lance';
  const maxRayHits = Math.max(1, state.turret.spec.pierce + 1);
  const primaryRayHits =
    isLance && closestThreat !== null
      ? countRayAlignedEnemies(state, closestThreat, maxRayHits)
      : 0;
  let bestTarget: Asher | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a)) {
      continue;
    }
    let matchedBurn = 0;
    let matchedBlastCount = 0;
    let matchedZoneRem = 0;
    for (let zIdx = 0; zIdx < zoneCount; zIdx += 1) {
      const remainingBurn = armedZoneRemainingBurnScratch[zIdx]!;
      if (!(remainingBurn > 0)) {
        continue;
      }
      const z = zones[zIdx]!;
      const dx = a.x - z.x;
      const dy = a.y - z.y;
      const reach = z.radius + a.radius;
      if (dx * dx + dy * dy <= reach * reach) {
        const blastCount = armedZoneBlastCountScratch[zIdx]!;
        if (
          blastCount > matchedBlastCount ||
          (blastCount === matchedBlastCount && remainingBurn > matchedBurn)
        ) {
          matchedBlastCount = blastCount;
          matchedBurn = remainingBurn;
          matchedZoneRem = armedZoneRemTicksScratch[zIdx]!;
        }
      }
    }
    if (matchedBurn > 0) {
      if (isLance && primaryRayHits >= 2) {
        const candRayHits = countRayAlignedEnemies(state, a, maxRayHits);
        const worthDivert =
          matchedZoneRem >= 24 &&
          (matchedBlastCount >= 3 || matchedBlastCount + candRayHits >= primaryRayHits + 1);
        if (!worthDivert) {
          continue;
        }
      }
      const score = matchedBlastCount * 20 + matchedBurn + a.y * 0.1;
      if (
        score > bestScore ||
        (score === bestScore && bestTarget !== null && compareNearWall(a, bestTarget) < 0)
      ) {
        bestScore = score;
        bestTarget = a;
      }
    }
  }
  return bestTarget;
}

function computeShackleDurability(a: Asher): number {
  return (a.hp + a.shield * 1.4) * (1 + a.armor / 50) * (a.isBoss ? 2 : 1);
}

function isPainShackleTank(a: Asher): boolean {
  return a.isBoss || a.archetype === 'armored' || a.shield > 0 || a.maxHp >= 180;
}

function isPainShackleSquishyForTank(candidate: Asher, tank: Asher): boolean {
  if (candidate.id === tank.id || candidate.isBoss || candidate.shield > 0) {
    return false;
  }
  return computeShackleDurability(candidate) < computeShackleDurability(tank) * 0.85;
}

function areAshersShackled(state: SimState, idA: number, idB: number): boolean {
  const shackles = state.painShackles;
  if (!Array.isArray(shackles) || shackles.length === 0) {
    return false;
  }
  for (let i = 0; i < shackles.length; i += 1) {
    const link = shackles[i]!;
    if (link.remainingTicks <= 0) {
      continue;
    }
    if (
      (link.aId === idA && link.bId === idB) ||
      (link.aId === idB && link.bId === idA)
    ) {
      return true;
    }
  }
  return false;
}

function findEngageableAsherById(state: SimState, id: number): Asher | null {
  if (id <= 0) {
    return null;
  }
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.id === id) {
      return isAsherEngageable(state, a) ? a : null;
    }
  }
  return null;
}

function findPainShackleTarget(state: SimState): Asher | null {
  const em = state.expansionMods;
  if (
    em === undefined ||
    em.hasPainShackle !== true ||
    state.turret.spec.delivery === 'delayed_mortar'
  ) {
    return null;
  }

  // Phase 1: Focus fire on the squishy/unshielded partner of an active tank-to-squishy shackle
  // so 50% (25% vs boss) true 100%-shred arc damage pipes directly into the tank.
  const shackles = state.painShackles;
  if (Array.isArray(shackles) && shackles.length > 0) {
    let bestSquishy: Asher | null = null;
    let bestTankY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < shackles.length; i += 1) {
      const link = shackles[i]!;
      if (link.remainingTicks <= 0) {
        continue;
      }
      const a = findEngageableAsherById(state, link.aId);
      const b = findEngageableAsherById(state, link.bId);
      if (a === null || b === null) {
        continue;
      }
      let tank: Asher | null = null;
      let squishy: Asher | null = null;
      if (isPainShackleTank(a) && isPainShackleSquishyForTank(b, a)) {
        tank = a;
        squishy = b;
      } else if (isPainShackleTank(b) && isPainShackleSquishyForTank(a, b)) {
        tank = b;
        squishy = a;
      }
      if (tank !== null && squishy !== null) {
        if (
          bestSquishy === null ||
          tank.y > bestTankY ||
          (tank.y === bestTankY && compareNearWall(squishy, bestSquishy) < 0)
        ) {
          bestTankY = tank.y;
          bestSquishy = squishy;
        }
      }
    }
    if (bestSquishy !== null) {
      return bestSquishy;
    }
  }

  // Phase 2: If lastShackleTargetId was recently hit within timeout, switch aim to form a tank-squishy link
  const prevId = Math.trunc(em.lastShackleTargetId ?? 0);
  const prevTick = Math.trunc(em.lastShackleHitTick ?? -1);
  const linkTimeout = Math.max(
    1,
    Math.trunc(em.shackleLinkTimeoutTicks ?? SHACKLE_DEFAULT_LINK_TIMEOUT_TICKS),
  );
  if (prevId <= 0 || prevTick < 0 || state.tick - prevTick > linkTimeout) {
    return null;
  }

  const prevTarget = findEngageableAsherById(state, prevId);
  if (prevTarget === null) {
    return null;
  }

  const maxDistPx =
    (em.shackleLinkMaxDistRoadUnits || SHACKLE_DEFAULT_LINK_MAX_DIST_ROAD_UNITS) *
    ROAD_TO_WORLD_SCALE;
  const maxDistSq = maxDistPx * maxDistPx;
  const ashers = state.ashers;

  if (isPainShackleTank(prevTarget)) {
    let bestNeighbor: Asher | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < ashers.length; i += 1) {
      const cand = ashers[i]!;
      if (!isAsherEngageable(state, cand) || !isPainShackleSquishyForTank(cand, prevTarget)) {
        continue;
      }
      if (areAshersShackled(state, prevTarget.id, cand.id)) {
        continue;
      }
      const dx = cand.x - prevTarget.x;
      const dy = cand.y - prevTarget.y;
      const distSq = dx * dx + dy * dy;
      if (distSq > maxDistSq) {
        continue;
      }
      const sprinterPenalty = cand.archetype === 'sprinter' ? -80 : 0;
      const score = sprinterPenalty - Math.sqrt(distSq) + cand.y * 0.05;
      if (
        score > bestScore ||
        (score === bestScore && bestNeighbor !== null && cand.id < bestNeighbor.id)
      ) {
        bestScore = score;
        bestNeighbor = cand;
      }
    }
    return bestNeighbor;
  }

  if (prevTarget.shield <= 0 && !prevTarget.isBoss) {
    let bestTank: Asher | null = null;
    let bestDistSq = Number.POSITIVE_INFINITY;
    for (let i = 0; i < ashers.length; i += 1) {
      const cand = ashers[i]!;
      if (
        !isAsherEngageable(state, cand) ||
        !isPainShackleTank(cand) ||
        !isPainShackleSquishyForTank(prevTarget, cand)
      ) {
        continue;
      }
      if (areAshersShackled(state, prevTarget.id, cand.id)) {
        continue;
      }
      const dx = cand.x - prevTarget.x;
      const dy = cand.y - prevTarget.y;
      const distSq = dx * dx + dy * dy;
      if (distSq <= maxDistSq && distSq < bestDistSq) {
        bestDistSq = distSq;
        bestTank = cand;
      }
    }
    return bestTank;
  }

  return null;
}

const terminalColumnScratch: Asher[] = [];
const terminalProjScratch: number[] = [];
const slagContagionPickScratch: { target: Asher | null; totalN: number } = { target: null, totalN: 0 };
const shredResonancePickScratch: { target: Asher | null; nearby: number } = { target: null, nearby: 0 };

function isTrenchRangedThreat(a: Asher): boolean {
  return !a.isBoss && (a.archetype === 'spitter' || a.kind === 'ember-spitter' || a.kind === 'scorch-hexer' || (a.stopRange ?? 0) > 0);
}

function findSlagContagionTarget(
  state: SimState,
): { readonly target: Asher | null; readonly totalN: number } | null {
  const em = state.expansionMods;
  if (em?.hasSlagContagion !== true) return null;
  const radiusPx = (em.slagContagionRadiusRoadUnits ?? 110) * ROAD_TO_WORLD_SCALE;
  const ashers = state.ashers;
  let qualifying = 0;
  for (let i = 0; i < ashers.length; i += 1) {
    if (isAsherEngageable(state, ashers[i]!) && hasActiveNegativeStatusExpansion(state, ashers[i]!)) qualifying += 1;
  }
  if (qualifying === 0) return null;
  const limit = qualifying <= TARGET_SAMPLE_LIMIT ? qualifying : TARGET_SAMPLE_LIMIT;
  let bestWithNeighbors: Asher | null = null;
  let bestWithNeighborsN = 0;
  let bestWithNeighborsScore = Number.NEGATIVE_INFINITY;
  let bestIsolated: Asher | null = null;
  let bestIsolatedScore = Number.NEGATIVE_INFINITY;
  let qIdx = 0; let sampled = 0; let nextPick = 0;
  for (let i = 0; i < ashers.length && sampled < limit; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a) || !hasActiveNegativeStatusExpansion(state, a)) continue;
    const picked = qIdx === nextPick;
    qIdx += 1;
    if (!picked) continue;
    sampled += 1;
    nextPick = limit === qualifying ? sampled : Math.floor((sampled * qualifying) / limit);
    let cleanN = 0;
    let totalN = 0;
    for (let j = 0; j < ashers.length; j += 1) {
      if (i === j) continue;
      const b = ashers[j]!;
      if (!isAsherEngageable(state, b)) continue;
      const dx = b.x - a.x; const dy = b.y - a.y; const reach = radiusPx + b.radius;
      if (dx * dx + dy * dy <= reach * reach) {
        totalN += 1;
        if (!hasActiveNegativeStatusExpansion(state, b) && (cleanN += 1) >= 3) break;
      }
    }
    const hpRatio = a.maxHp > 0 ? clamp(a.hp / a.maxHp, 0, 1) : 1;
    const killBonus = totalN > 0 && a.hp + a.shield <= state.turret.spec.damage * 1.65 ? 4.0 : 0;
    const score = 2.0 + Math.min(3, cleanN) * 3.2 + Math.min(3, totalN) * 1.2 + (totalN > 0 ? (1 - hpRatio) * 4.5 : (1 - hpRatio) * 0.6) + killBonus + a.y * 0.002;
    if (totalN > 0) {
      if (
        score > bestWithNeighborsScore ||
        (score === bestWithNeighborsScore && bestWithNeighbors !== null && compareNearWall(a, bestWithNeighbors) < 0)
      ) {
        bestWithNeighborsScore = score;
        bestWithNeighbors = a;
        bestWithNeighborsN = totalN;
      }
    } else if (
      score > bestIsolatedScore ||
      (score === bestIsolatedScore && bestIsolated !== null && compareNearWall(a, bestIsolated) < 0)
    ) {
      bestIsolatedScore = score;
      bestIsolated = a;
    }
  }
  if (bestWithNeighbors !== null) {
    slagContagionPickScratch.target = bestWithNeighbors; slagContagionPickScratch.totalN = bestWithNeighborsN;
    return slagContagionPickScratch;
  }
  if (bestIsolated !== null) {
    slagContagionPickScratch.target = bestIsolated; slagContagionPickScratch.totalN = 0;
    return slagContagionPickScratch;
  }
  return null;
}

function findShredResonanceTarget(
  state: SimState,
): { readonly target: Asher | null; readonly nearby: number } | null {
  const em = state.expansionMods;
  if (em?.hasShredResonance !== true) return null;
  const minHardness = em.shredResonanceMinHardness ?? 0.4;
  const radiusPx = (em.shredResonanceRadiusRoadUnits ?? 110) * ROAD_TO_WORLD_SCALE;
  const ashers = state.ashers;
  let qualifying = 0;
  for (let i = 0; i < ashers.length; i += 1) {
    if (isAsherEngageable(state, ashers[i]!) && (ashers[i]!.shield > 0 || ashers[i]!.hardness >= minHardness - 1e-9)) qualifying += 1;
  }
  if (qualifying === 0) return null;
  const limit = qualifying <= TARGET_SAMPLE_LIMIT ? qualifying : TARGET_SAMPLE_LIMIT;
  let best: Asher | null = null;
  let bestNearby = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  let qIdx = 0; let sampled = 0; let nextPick = 0;
  for (let i = 0; i < ashers.length && sampled < limit; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a) || (a.shield <= 0 && a.hardness < minHardness - 1e-9)) continue;
    const picked = qIdx === nextPick;
    qIdx += 1;
    if (!picked) continue;
    sampled += 1;
    nextPick = limit === qualifying ? sampled : Math.floor((sampled * qualifying) / limit);
    let nearby = 0;
    let shieldedNearby = 0;
    for (let j = 0; j < ashers.length; j += 1) {
      if (i === j) continue;
      const b = ashers[j]!;
      if (!isAsherEngageable(state, b)) continue;
      const dx = b.x - a.x; const dy = b.y - a.y; const reach = radiusPx + b.radius;
      if (dx * dx + dy * dy <= reach * reach) {
        nearby += 1;
        if (b.shield > 0 && (shieldedNearby += 1) >= 3) break;
      }
    }
    const score = Math.min(3, nearby) * 4.0 + Math.min(3, shieldedNearby) * 2.0 + (a.shield > 0 ? 2.0 : 1.0) + a.y * 0.002;
    if (score > bestScore || (score === bestScore && best !== null && compareNearWall(a, best) < 0)) {
      bestScore = score;
      best = a;
      bestNearby = nearby;
    }
  }
  if (best === null) return null;
  shredResonancePickScratch.target = best; shredResonancePickScratch.nearby = bestNearby;
  return shredResonancePickScratch;
}

function computeTerminalStartingPierceLeft(
  specPierce: number,
  delivery: SimState['turret']['spec']['delivery'],
  shotIndex: number,
  em: NonNullable<SimState['expansionMods']>,
  inRedline: boolean,
): number {
  const safeSpecPierce =
    typeof specPierce === 'number' && Number.isFinite(specPierce)
      ? Math.max(0, Math.trunc(specPierce))
      : 0;
  const rawDelta = em.terminalInitialPierceDelta;
  const termDelta =
    typeof rawDelta === 'number' && Number.isFinite(rawDelta) ? Math.trunc(rawDelta) : -1;
  const rawGovBonus = em.redlineGovPierceBonus;
  const safeShotIdx = Number.isFinite(shotIndex) ? Math.trunc(shotIndex) : 0;
  const govAppliesToShot = delivery !== 'rapid_stream' || (safeShotIdx & 1) === 0;
  const redlinePierceBonus =
    em.hasRedlineGovernor === true && inRedline && govAppliesToShot
      ? Math.max(
          0,
          typeof rawGovBonus === 'number' && Number.isFinite(rawGovBonus)
            ? Math.trunc(rawGovBonus)
            : 1,
        )
      : 0;
  const rawCap = em.terminalMaxStartingPierceLeft;
  if (typeof rawCap === 'number' && Number.isFinite(rawCap)) {
    const cappedBase = Math.min(
      Math.max(0, safeSpecPierce + termDelta),
      Math.max(0, Math.trunc(rawCap)),
    );
    return Math.max(0, cappedBase + redlinePierceBonus);
  }
  return Math.max(0, safeSpecPierce + termDelta + redlinePierceBonus);
}

function findTerminalExecutionTarget(state: SimState): Asher | null {
  const em = state.expansionMods;
  if (em?.hasTerminalExecution !== true || state.turret.spec.delivery === 'delayed_mortar') return null;
  const initialPierceLeft = computeTerminalStartingPierceLeft(
    state.turret.spec.pierce,
    state.turret.spec.delivery,
    state.turret.shotsFired,
    em,
    state.turret.inRedlineZone,
  );
  const sampleLimit = Math.min(state.ashers.length, 16);
  if (initialPierceLeft < 2 || sampleLimit < 3) return null;
  const tx = state.turret.x; const ty = state.turret.y;
  const estTermDmg = state.turret.spec.damage * (em.terminalDamageMult ?? 1.35) * Math.max(1, state.turret.spec.critMultiplier);
  let bestTarget: Asher | null = null;
  let bestScore = 0;
  try {
    for (let i = 0; i < sampleLimit; i += 1) {
      const a = state.ashers[i]!;
      if (!isAsherEngageable(state, a)) continue;
      const len = Math.hypot(a.x - tx, a.y - ty);
      if (len < 1e-6) continue;
      const ux = (a.x - tx) / len; const uy = (a.y - ty) / len;
      terminalColumnScratch.length = 0; terminalProjScratch.length = 0;
      for (let j = 0; j < sampleLimit; j += 1) {
        const b = state.ashers[j]!;
        if (!isAsherEngageable(state, b)) continue;
        const bx = b.x - tx; const by = b.y - ty; const proj = bx * ux + by * uy;
        if (proj <= 0 || Math.abs(bx * uy - by * ux) > b.radius + 10) continue;
        let idx = terminalProjScratch.length;
        while (idx > 0 && terminalProjScratch[idx - 1]! > proj) {
          terminalProjScratch[idx] = terminalProjScratch[idx - 1]!;
          terminalColumnScratch[idx] = terminalColumnScratch[idx - 1]!;
          idx -= 1;
        }
        terminalProjScratch[idx] = proj;
        terminalColumnScratch[idx] = b;
      }
      const count = terminalColumnScratch.length;
      if (count < 3) continue;
      const slotTarget = terminalColumnScratch[Math.min(count - 1, initialPierceLeft)]!;
      let terminalBonus = 0;
      if (slotTarget.hp + slotTarget.shield <= estTermDmg * 1.2) {
        terminalBonus = count > initialPierceLeft + 1 ? 3.5 : 2.2;
      } else {
        for (let k = 2; k < count; k += 1) {
          if (terminalColumnScratch[k]!.hp + terminalColumnScratch[k]!.shield <= estTermDmg * 1.1) { terminalBonus = 0.9; break; }
        }
      }
      const score = count * 1.5 + terminalBonus + a.y * 0.0005;
      if (score > bestScore) { bestScore = score; bestTarget = a; }
    }
  } finally {
    terminalColumnScratch.length = 0; terminalProjScratch.length = 0;
  }
  return bestTarget;
}

function findChokeBoreAlignedTarget(state: SimState, turretId: TurretId): Asher | null {
  const em = state.expansionMods;
  const sampleLimit = Math.min(state.ashers.length, 14);
  if (em?.hasChokeBoreSabot !== true || sampleLimit < 2) return null;
  const tx = state.turret.x; const ty = state.turret.y;
  const optRangePx = Math.max(state.turret.spec.optimalRangeMax ?? 0, CHOKE_BORE_DEFAULT_OPTIMAL_RANGE_PX);
  let bestTarget: Asher | null = null;
  let bestScore = 1;
  for (let i = 0; i < sampleLimit; i += 1) {
    const a = state.ashers[i]!;
    if (!isAsherEngageable(state, a)) continue;
    const len = Math.hypot(a.x - tx, a.y - ty);
    if (len < 1e-6) continue;
    const ux = (a.x - tx) / len; const uy = (a.y - ty) / len;
    let linedUp = 1;
    for (let j = 0; j < sampleLimit; j += 1) {
      if (i === j) continue;
      const b = state.ashers[j]!;
      if (!isAsherEngageable(state, b)) continue;
      const bx = b.x - tx; const by = b.y - ty;
      if (bx * ux + by * uy > 0 && Math.abs(bx * uy - by * ux) <= b.radius + 8) linedUp += 1;
    }
    if (linedUp < 2) continue;
    const score = linedUp + (turretId === 'mawbore' && len <= optRangePx + a.radius ? 1.2 : 0) + a.y * 0.0005;
    if (score > bestScore) { bestScore = score; bestTarget = a; }
  }
  return bestTarget;
}

function findClusterCinderletTarget(state: SimState): Asher | null {
  const em = state.expansionMods;
  if (em?.hasClusterCinderlets !== true) return null;
  const ashers = state.ashers;
  let qualifying = 0;
  for (let i = 0; i < ashers.length; i += 1) {
    if (isAsherEngageable(state, ashers[i]!)) qualifying += 1;
  }
  if (qualifying < 3) return null;
  const clusterR =
    em.cinderletScatterRadiusRoadUnits !== undefined && em.cinderletBlastRadiusRoadUnits !== undefined
      ? (em.cinderletScatterRadiusRoadUnits + em.cinderletBlastRadiusRoadUnits) * ROAD_TO_WORLD_SCALE
      : CINDERLET_DEFAULT_CLUSTER_RADIUS_PX;
  const limit = qualifying <= TARGET_SAMPLE_LIMIT ? qualifying : TARGET_SAMPLE_LIMIT;
  let best: Asher | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  let qIdx = 0; let sampled = 0; let nextPick = 0;
  for (let i = 0; i < ashers.length && sampled < limit; i += 1) {
    const a = ashers[i]!;
    if (!isAsherEngageable(state, a)) continue;
    const picked = qIdx === nextPick;
    qIdx += 1;
    if (!picked) continue;
    sampled += 1;
    nextPick = limit === qualifying ? sampled : Math.floor((sampled * qualifying) / limit);
    const nearby = countEnemiesNearPoint(state, a.x, a.y, clusterR) - 1;
    if (nearby < 2) continue;
    const score = nearby * 2.0 + a.y * 0.002;
    if (score > bestScore || (score === bestScore && best !== null && compareNearWall(a, best) < 0)) {
      bestScore = score;
      best = a;
    }
  }
  return best;
}

function selectPrimaryTarget(
  state: SimState,
  turretId: TurretId,
): {
  readonly target: Asher | null;
  readonly hasUrgent: boolean;
  readonly targetProtected: boolean;
  readonly blockDeployableOverride: boolean;
} {
  const ashers = state.ashers;
  const em = state.expansionMods;
  const prioritizeProtected = em?.hasCasingBypass === true;
  const prioritizeRanged = em?.hasTrenchBaffle === true;
  let aliveBoss: Asher | null = null;
  let engageableBoss: Asher | null = null;
  let bestUrgent: Asher | null = null;
  let bestShielded: Asher | null = null;
  let bestArmored: Asher | null = null;
  let bestSpitter: Asher | null = null;
  let bestTrenchRanged: Asher | null = null;
  let bestSprinter: Asher | null = null;
  let closestThreat: Asher | null = null;

  const isProtected = (a: Asher | null): boolean =>
    a !== null &&
    (a.shield > 0 ||
      a.maxShield > 0 ||
      a.armor > 0 ||
      a.isBoss ||
      a.archetype === 'armored' ||
      (a.baseHardness ?? a.hardness) >= 0.7);

  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.isBoss && a.hp > 0) {
      if (aliveBoss === null || a.y > aliveBoss.y) {
        aliveBoss = a;
      }
      if (isAsherEngageable(state, a)) {
        if (engageableBoss === null || a.y > engageableBoss.y) {
          engageableBoss = a;
        }
      }
    }
    if (!isAsherEngageable(state, a)) {
      continue;
    }
    if (closestThreat === null || compareNearWall(a, closestThreat) < 0) {
      closestThreat = a;
    }
    if (a.y >= URGENT_NEAR_LINE_Y) {
      if (bestUrgent === null || compareNearWall(a, bestUrgent) < 0) {
        bestUrgent = a;
      }
    }
    if (prioritizeProtected && a.shield > 0) {
      if (bestShielded === null || compareNearWall(a, bestShielded) < 0) {
        bestShielded = a;
      }
    } else if (prioritizeProtected && a.armor > 0) {
      if (bestArmored === null || compareNearWall(a, bestArmored) < 0) {
        bestArmored = a;
      }
    }
    if (!a.isBoss && a.archetype === 'spitter') {
      if (bestSpitter === null || compareNearWall(a, bestSpitter) < 0) {
        bestSpitter = a;
      }
    }
    if (prioritizeRanged && isTrenchRangedThreat(a)) {
      if (
        bestTrenchRanged === null ||
        (a.rangedCooldownTicks ?? 9999) < (bestTrenchRanged.rangedCooldownTicks ?? 9999) ||
        ((a.rangedCooldownTicks ?? 9999) === (bestTrenchRanged.rangedCooldownTicks ?? 9999) &&
          compareNearWall(a, bestTrenchRanged) < 0)
      ) {
        bestTrenchRanged = a;
      }
    }
    if (!a.isBoss && a.archetype === 'sprinter' && a.y >= 460) {
      if (bestSprinter === null || compareNearWall(a, bestSprinter) < 0) {
        bestSprinter = a;
      }
    }
  }

  const hasUrgent = bestUrgent !== null;

  // Priority 1: Boss telegraphing lunge_surge or ranged_barrage (interrupt)
  if (
    engageableBoss !== null &&
    (engageableBoss.telegraphKind === 'lunge_surge' ||
      engageableBoss.telegraphKind === 'ranged_barrage')
  ) {
    return {
      target: engageableBoss,
      hasUrgent: true,
      targetProtected: isProtected(engageableBoss),
      blockDeployableOverride: true,
    };
  }

  // #52 Trench Baffle: ranged barrage deals 1.45x -> interrupt boss ranged_barrage immediately
  if (prioritizeRanged && engageableBoss !== null && engageableBoss.telegraphKind === 'ranged_barrage') {
    return { target: engageableBoss, hasUrgent: true, targetProtected: isProtected(engageableBoss), blockDeployableOverride: true };
  }

  // Priority 2: Active shield-tether escorts
  if (aliveBoss !== null && (aliveBoss.activeTetherCount ?? 0) > 0) {
    let bestEscort: Asher | null = null;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (!a.isBoss && a.summonerBossId === aliveBoss.id && isAsherEngageable(state, a)) {
        if (bestEscort === null || compareNearWall(a, bestEscort) < 0) {
          bestEscort = a;
        }
      }
    }
    if (bestEscort !== null) {
      return {
        target: bestEscort,
        hasUrgent,
        targetProtected: isProtected(bestEscort),
        blockDeployableOverride: true,
      };
    }
  }

  // #52 Trench Baffle: strongly prioritize backline ranged spitters/hexers before non-critical melee threats
  if (prioritizeRanged && bestTrenchRanged !== null && (bestUrgent === null || bestUrgent.y < CRITICAL_BREACH_Y)) {
    return { target: bestTrenchRanged, hasUrgent, targetProtected: isProtected(bestTrenchRanged), blockDeployableOverride: true };
  }

  // Priority 3: Urgent near-defense-line threats
  if (bestUrgent !== null) {
    return {
      target: bestUrgent,
      hasUrgent: true,
      targetProtected: isProtected(bestUrgent),
      blockDeployableOverride: true,
    };
  }

  // Batch 4 high-priority hazard targeting (strictly gated on owning Batch 4 cards -> 0 drift on 50-card pool)
  const safeForBatch4Chain =
    bestSpitter === null &&
    (closestThreat === null || closestThreat.y < 600) &&
    (bestSprinter === null || bestSprinter.y < 600);
  if (em?.hasVolatileAshfall === true && bestSpitter === null && (bestSprinter === null || bestSprinter.y < 620)) {
    // #41 Volatile Ashfall: snipe nitro-marked ashers safely far from the wall before they enter 150u near-blast zone
    let bestNitro: Asher | null = null;
    let bestNitroScore = Number.NEGATIVE_INFINITY;
    const safeLineY = DEFENSE_LINE_Y - 115;
    for (let i = 0; i < state.ashers.length; i += 1) {
      const a = state.ashers[i]!;
      if (!isAsherEngageable(state, a) || a.isVolatileAshfall !== true || a.y >= safeLineY) continue;
      const sc = a.y - a.hp * 0.15;
      if (sc > bestNitroScore) {
        bestNitroScore = sc;
        bestNitro = a;
      }
    }
    if (bestNitro !== null) {
      return { target: bestNitro, hasUrgent: false, targetProtected: isProtected(bestNitro), blockDeployableOverride: false };
    }
  }
  if (em?.hasStormPylonSurge === true && bestSpitter !== null) {
    // #48 Storm Pylon Surge: prioritize spitters early to pop 3-hop storm chains + heat vent
    return { target: bestSpitter, hasUrgent: false, targetProtected: isProtected(bestSpitter), blockDeployableOverride: false };
  }

  // #45 Slag Contagion & #46 Shred Resonance: gated against backline spitters & near-line threats (y >= 600);
  // prioritize neighbor-bearing contagion carriers (#45 totalN > 0) and multi-arc shred targets (#46 nearby > 0)
  // ahead of Priority-4 combos, deferring isolated #45/#46 targets until after multi-arc & Priority-4 targets.
  const safeForStatusChain =
    bestSpitter === null &&
    (closestThreat === null || closestThreat.y < 600) &&
    (bestSprinter === null || bestSprinter.y < 600);
  const contagionPick =
    safeForStatusChain && em?.hasSlagContagion === true ? findSlagContagionTarget(state) : null;
  if (contagionPick !== null && contagionPick.totalN > 0) {
    return {
      target: contagionPick.target,
      hasUrgent: false,
      targetProtected: isProtected(contagionPick.target),
      blockDeployableOverride: false,
    };
  }
  const shredPick =
    safeForStatusChain && em?.hasShredResonance === true ? findShredResonanceTarget(state) : null;
  if (shredPick !== null && shredPick.nearby > 0) {
    return {
      target: shredPick.target,
      hasUrgent: false,
      targetProtected: isProtected(shredPick.target),
      blockDeployableOverride: false,
    };
  }

  // [Q10O] Priority 4a: #37 Scorch Fuel-Air — actively detonate armed burn zones without blocking on distant sprinters (y < 600);
  // strictly scoped to hasScorchFuelAir so all other cards retain zero bot-policy drift.
  if (
    em?.hasScorchFuelAir === true &&
    bestSpitter === null &&
    (bestSprinter === null || bestSprinter.y < 600) &&
    (closestThreat === null || closestThreat.y < 600)
  ) {
    const fuelAirTarget = findArmedBurnZoneTarget(state, closestThreat);
    if (fuelAirTarget !== null) {
      return {
        target: fuelAirTarget,
        hasUrgent: false,
        targetProtected: isProtected(fuelAirTarget),
        blockDeployableOverride: false,
      };
    }
  }

  // Priority 4: High-impact card tactical targets (#43 pain shackle, #42 arc web, #38 resonance anchor, #31 protected bypass/pierce lineup, #24 furnace armed cluster, #30 vacuum lane, #44 capacitor weave, #28 skewer)
  if (
    bestSpitter === null &&
    bestSprinter === null &&
    (closestThreat === null || closestThreat.y < 600)
  ) {
    const shackleTarget = findPainShackleTarget(state);
    if (shackleTarget !== null) {
      return {
        target: shackleTarget,
        hasUrgent: false,
        targetProtected: isProtected(shackleTarget),
        blockDeployableOverride: false,
      };
    }

    const arcTarget = findArcConductorTarget(state);
    if (arcTarget !== null) {
      return {
        target: arcTarget,
        hasUrgent: false,
        targetProtected: isProtected(arcTarget),
        blockDeployableOverride: false,
      };
    }

    const resonanceTarget = findResonanceAnchorTarget(state);
    if (resonanceTarget !== null) {
      return {
        target: resonanceTarget,
        hasUrgent: false,
        targetProtected: isProtected(resonanceTarget),
        blockDeployableOverride: false,
      };
    }

    if (prioritizeProtected) {
      const bypassLineupTarget = findCasingBypassAlignedTarget(state);
      if (bypassLineupTarget !== null) {
        return {
          target: bypassLineupTarget,
          hasUrgent: false,
          targetProtected: true,
          blockDeployableOverride: false,
        };
      }
      if (
        bestShielded !== null &&
        bestShielded.y >= 240 &&
        (closestThreat === null || closestThreat.y - bestShielded.y <= 180)
      ) {
        return {
          target: bestShielded,
          hasUrgent: false,
          targetProtected: true,
          blockDeployableOverride: false,
        };
      }
      if (
        bestArmored !== null &&
        (closestThreat === null || bestArmored.y >= closestThreat.y - 40)
      ) {
        return {
          target: bestArmored,
          hasUrgent: false,
          targetProtected: true,
          blockDeployableOverride: false,
        };
      }
    }

    const furnaceTarget = findFurnaceArmedClusterTarget(state);
    if (furnaceTarget !== null) {
      return {
        target: furnaceTarget,
        hasUrgent: false,
        targetProtected: isProtected(furnaceTarget),
        blockDeployableOverride: false,
      };
    }

    const vacuumTarget = findVacuumLaneTarget(state);
    if (vacuumTarget !== null) {
      return {
        target: vacuumTarget,
        hasUrgent: false,
        targetProtected: isProtected(vacuumTarget),
        blockDeployableOverride: false,
      };
    }

    // #44 蓄荷五击雷: weave to a distinct engageable target for +2 charge (3-hit lightning cadence)
    if (
      em?.hasCapacitorStrike === true &&
      (em.capacitorCooldownTicks ?? 0) <= 0 &&
      (em.capacitorLastTargetId ?? 0) > 0
    ) {
      let bestDistinct: Asher | null = null;
      for (let i = 0; i < ashers.length; i += 1) {
        const a = ashers[i]!;
        if (!isAsherEngageable(state, a) || a.id === em.capacitorLastTargetId) continue;
        if (bestDistinct === null || compareNearWall(a, bestDistinct) < 0) bestDistinct = a;
      }
      if (bestDistinct !== null) {
        return {
          target: bestDistinct,
          hasUrgent: false,
          targetProtected: isProtected(bestDistinct),
          blockDeployableOverride: false,
        };
      }
    }

    if (closestThreat === null || closestThreat.y < 560) {
      const skewerTarget = findSkewerAlignedTarget(state);
      if (skewerTarget !== null) {
        return {
          target: skewerTarget,
          hasUrgent: false,
          targetProtected: isProtected(skewerTarget),
          blockDeployableOverride: false,
        };
      }
    }
  }

  // #33 Terminal Execution, #32 Choke-Bore Sabot & #39 Cluster Cinderlets column/cluster aiming
  if (bestSprinter === null && bestSpitter === null && (closestThreat === null || closestThreat.y < 580)) {
    const terminalTarget = findTerminalExecutionTarget(state);
    if (terminalTarget !== null) return { target: terminalTarget, hasUrgent: false, targetProtected: isProtected(terminalTarget), blockDeployableOverride: false };
    const chokeTarget = findChokeBoreAlignedTarget(state, turretId);
    if (chokeTarget !== null) return { target: chokeTarget, hasUrgent: false, targetProtected: isProtected(chokeTarget), blockDeployableOverride: false };
    const clusterTarget = findClusterCinderletTarget(state);
    if (clusterTarget !== null) return { target: clusterTarget, hasUrgent: false, targetProtected: isProtected(clusterTarget), blockDeployableOverride: false };
  }

  // Batch 4 secondary combo targeting (placed below #45/#46 and Priority-4 combos so #34/#40/#47 never preempt critical chains)
  if (safeForBatch4Chain && em?.hasShatterBreachCharge === true) {
    let bestShatter: Asher | null = null;
    let bestShatterBehind = 0;
    const coneLenPx = (em.shatterBreachConeLengthRoadUnits ?? 210) * ROAD_TO_WORLD_SCALE;
    for (let i = 0; i < state.ashers.length; i += 1) {
      const a = state.ashers[i]!;
      if (!isAsherEngageable(state, a) || a.shield <= 0) continue;
      let behind = 0;
      for (let j = 0; j < state.ashers.length; j += 1) {
        const b = state.ashers[j]!;
        if (b.id === a.id || !isAsherEngageable(state, b) || b.y > a.y) continue;
        if (Math.hypot(b.x - a.x, b.y - a.y) <= coneLenPx) behind += 1;
      }
      if (behind > bestShatterBehind || (behind === bestShatterBehind && bestShatter !== null && a.y > bestShatter.y)) {
        bestShatterBehind = behind;
        bestShatter = a;
      }
    }
    if (bestShatter !== null && bestShatterBehind >= 1) {
      return { target: bestShatter, hasUrgent: false, targetProtected: true, blockDeployableOverride: false };
    }
  }
  if (safeForBatch4Chain && em?.hasTwinBeamFilament === true && (em.filamentLastHitTick ?? -999) >= 0) {
    const rawWin = em.filamentWindowTicks;
    const windowTicks =
      typeof rawWin === 'number' && Number.isFinite(rawWin) && rawWin > 0
        ? Math.max(1, Math.min(60 * TICK_RATE, Math.trunc(rawWin)))
        : Math.round(1.2 * TICK_RATE);
    if (state.tick - (em.filamentLastHitTick ?? -999) <= windowTicks) {
      const minDistPx = (em.filamentMinDistRoadUnits ?? 40) * ROAD_TO_WORLD_SCALE;
      const maxDistPx = (em.filamentMaxDistRoadUnits ?? 220) * ROAD_TO_WORLD_SCALE;
      const lastX = em.filamentLastHitX ?? TURRET_X;
      const lastY = em.filamentLastHitY ?? 360;
      let bestPair: Asher | null = null;
      let bestPairY = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < state.ashers.length; i += 1) {
        const a = state.ashers[i]!;
        if (!isAsherEngageable(state, a)) continue;
        const d = Math.hypot(a.x - lastX, a.y - lastY);
        if (d >= minDistPx + 4 && d <= maxDistPx - 4 && a.y > bestPairY) {
          bestPairY = a.y;
          bestPair = a;
        }
      }
      if (bestPair !== null) {
        return { target: bestPair, hasUrgent: false, targetProtected: isProtected(bestPair), blockDeployableOverride: false };
      }
    }
  }
  if (safeForBatch4Chain && em?.hasRailCorridorProtocol === true && state.ashers.length >= 2) {
    const centerX = (ROAD_LEFT + ROAD_RIGHT) * 0.5;
    let leftLead: Asher | null = null;
    let rightLead: Asher | null = null;
    for (let i = 0; i < state.ashers.length; i += 1) {
      const a = state.ashers[i]!;
      if (!isAsherEngageable(state, a) || a.isBoss) continue;
      if (a.x < centerX) {
        if (leftLead === null || a.y > leftLead.y) leftLead = a;
      } else if (rightLead === null || a.y > rightLead.y) {
        rightLead = a;
      }
    }
    if (leftLead !== null && rightLead !== null) {
      const pick = leftLead.y >= rightLead.y ? leftLead : rightLead;
      return { target: pick, hasUrgent: false, targetProtected: isProtected(pick), blockDeployableOverride: false };
    }
  }

  // Priority 5: Fast sprinters, ranged spitters, engageable boss, or closest threat
  if (bestSprinter !== null) {
    return {
      target: bestSprinter,
      hasUrgent: false,
      targetProtected: isProtected(bestSprinter),
      blockDeployableOverride: true,
    };
  }
  if (bestSpitter !== null) {
    return {
      target: bestSpitter,
      hasUrgent: false,
      targetProtected: isProtected(bestSpitter),
      blockDeployableOverride: true,
    };
  }
  if (contagionPick !== null) {
    return {
      target: contagionPick.target,
      hasUrgent: false,
      targetProtected: isProtected(contagionPick.target),
      blockDeployableOverride: false,
    };
  }
  if (shredPick !== null) {
    return {
      target: shredPick.target,
      hasUrgent: false,
      targetProtected: isProtected(shredPick.target),
      blockDeployableOverride: false,
    };
  }
  if (engageableBoss !== null) {
    return {
      target: engageableBoss,
      hasUrgent: false,
      targetProtected: isProtected(engageableBoss),
      blockDeployableOverride: engageableBoss.shield > 0,
    };
  }
  return {
    target: closestThreat,
    hasUrgent: false,
    targetProtected: isProtected(closestThreat),
    blockDeployableOverride: false,
  };
}

function getVentBarrierArmPct(state: SimState): number {
  const rawMinPeak = state.cardMods.ventBarrierMinPeakHeat;
  if (Number.isFinite(rawMinPeak) && rawMinPeak > 0 && rawMinPeak < 100) {
    return Math.min(95, rawMinPeak + 1);
  }
  const card = ALL_CARD_BY_ID['survival-emergency-purge-shield'];
  if (card !== undefined) {
    for (let i = 0; i < card.ruleHook.effects.length; i += 1) {
      const eff = card.ruleHook.effects[i]!;
      if (eff.kind === 'manual_vent_barrier' && Number.isFinite(eff.minPeakHeat)) {
        return Math.min(95, eff.minPeakHeat + 1);
      }
    }
  }
  return 46;
}

function computeExpectedQuenchVent(
  heat: number,
  maxHeat: number,
  em: SimState['expansionMods'],
): number {
  const safeQuenchMax =
    typeof em?.quenchMaxVentHeat === 'number' && Number.isFinite(em.quenchMaxVentHeat)
      ? Math.max(0, em.quenchMaxVentHeat)
      : QUENCH_DEFAULT_MAX_VENT_HEAT;
  const safeQuenchMin =
    typeof em?.quenchMinVentHeat === 'number' && Number.isFinite(em.quenchMinVentHeat)
      ? Math.max(0, em.quenchMinVentHeat)
      : 10;
  return Math.min(
    heat,
    Math.min(
      safeQuenchMax,
      Math.max(safeQuenchMin, Math.max(0, heat - maxHeat * 0.45) * 0.72),
    ),
  );
}

function predictNextShotHeat(
  state: SimState,
  tier: ThrottleTier,
  willTriggerGearshiftSurge: boolean,
): number {
  const em = state.expansionMods;
  const turret = state.turret;
  const maxHeat = turret.spec.maxHeat;
  const heatRatio = maxHeat > 0 ? turret.heat / maxHeat : 0;
  let baseMult = getThrottleTierSpec(tier).heatPerShotMult;

  const safeMaxHp = Number.isFinite(state.maxHp) && state.maxHp > 0 ? state.maxHp : 0;
  const safeHp = Number.isFinite(state.hp) ? clamp(state.hp, 0, safeMaxHp) : 0;
  const missingPct = safeMaxHp > 0 ? clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10) : 0;
  const missingHeatBonus = Number.isFinite(state.cardMods.missingHpHeatPer10Pct)
    ? Math.max(0, state.cardMods.missingHpHeatPer10Pct)
    : 0;
  baseMult *= 1 + missingPct * missingHeatBonus;

  const activeLaw = getActiveTidebringerRuleOverride(state);
  const lawHeatPerShotMult =
    activeLaw?.kind === 'redline_brinkmanship' && Number.isFinite(activeLaw.heatPerShotMultiplier)
      ? clamp(activeLaw.heatPerShotMultiplier, 1, 2.5)
      : 1;
  baseMult *= lawHeatPerShotMult;

  let expansionHeatMult = 1;
  if (em !== undefined && em.hasGearshiftSurge === true) {
    const surgeActive =
      willTriggerGearshiftSurge ||
      (em.gearshiftSurgeActive === true &&
        isFinitePositive(em.gearshiftSurgeExpireTicks) &&
        (em.gearshiftSurgeShotsUsed ?? 0) < (em.gearshiftMaxShots ?? 4) &&
        (isFinitePositive(em.gearshiftSurgeWindowTicks) ||
          (em.gearshiftSurgeShotsUsed ?? 0) < (em.gearshiftMinShots ?? 1)));
    if (surgeActive) {
      const surgeMult =
        typeof em.gearshiftSurgeHeatMult === 'number' && Number.isFinite(em.gearshiftSurgeHeatMult)
          ? clamp(em.gearshiftSurgeHeatMult, 0.05, 10)
          : 0.65;
      expansionHeatMult *= surgeMult;
    } else if (
      (em.sameTierFiringTicks ?? 0) >= (em.gearshiftStaleThresholdTicks ?? 132)
    ) {
      const staleMult =
        typeof em.gearshiftStaleHeatMult === 'number' && Number.isFinite(em.gearshiftStaleHeatMult)
          ? clamp(em.gearshiftStaleHeatMult, 1, 10)
          : 1.3;
      expansionHeatMult *= staleMult;
    }
  }

  if (
    em !== undefined &&
    em.hasRedlineGovernor === true &&
    !turret.overheated
  ) {
    const safeRedlineGovCap =
      typeof em.redlineGovForcedOverheatRatio === 'number' &&
      Number.isFinite(em.redlineGovForcedOverheatRatio)
        ? clamp(em.redlineGovForcedOverheatRatio, 0.1, 1)
        : 0.9;
    if (
      heatRatio >= turret.redlineMinRatio - 1e-9 &&
      heatRatio < safeRedlineGovCap - 1e-9
    ) {
      const govMult =
        typeof em.redlineGovHeatMult === 'number' && Number.isFinite(em.redlineGovHeatMult)
          ? clamp(em.redlineGovHeatMult, 0, 10)
          : EXPANSION_BOT_FALLBACK_DEFAULTS.redlineGovHeatMult;
      expansionHeatMult *= govMult;
    }
  }

  if (Number.isNaN(expansionHeatMult) || expansionHeatMult < EXPANSION_HEAT_MULT_FLOOR) {
    expansionHeatMult = EXPANSION_HEAT_MULT_FLOOR;
  }

  if (
    em !== undefined &&
    em.hasPainShackle === true &&
    Array.isArray(state.painShackles) &&
    state.painShackles.length > 0
  ) {
    const shackleMult =
      typeof em.shackleActiveHeatMult === 'number' && Number.isFinite(em.shackleActiveHeatMult)
        ? clamp(em.shackleActiveHeatMult, 1, 10)
        : 1.12;
    expansionHeatMult *= shackleMult;
  }

  const rawHeatPerShot = Number.isFinite(turret.spec.heatPerShot) ? Math.max(0, turret.spec.heatPerShot) : 0;
  return rawHeatPerShot * baseMult * expansionHeatMult;
}

/**
 * Compact, high-speed, 100% deterministic 60Hz tactical bot for Batch 1+ expansion cards.
 * Recomputes target acquisition every 5 ticks when provided with an ExpansionBotState cache.
 */
export function chooseExpansionBotInput(
  state: SimState,
  turretId: TurretId,
  botState: ExpansionBotState | null = null,
): SimInput {
  if (state.phase !== 'combat') {
    if (botState !== null) {
      botState.lastRecalcTick = -BOT_RECALC_INTERVAL_TICKS - 1;
      botState.emberDetonateHoldTicksLeft = 0;
      botState.ventBarrierHoldActive = false;
      botState.shoulderPauseTicks = 0;
      botState.slagBleedHoldTicksLeft = 0;
      botState.slagVentCooldownTicks = 0;
      botState.cachedHasTarget = false;
      botState.cachedHasUrgent = false;
      botState.cachedAlertMask = 0;
      botState.cachedTargetProtected = false;
      botState.deployableAimShotsFired = -1;
    }
    return {
      aimX: TURRET_X,
      aimY: IDLE_AIM_Y,
      holdFire: false,
      throttleTier: 0,
    };
  }

  const slagVentOnCooldown =
    botState !== null &&
    botState.slagBleedHoldTicksLeft <= 0 &&
    botState.slagVentCooldownTicks > 0;
  if (slagVentOnCooldown) {
    botState.slagVentCooldownTicks -= 1;
  }

  const em = state.expansionMods;
  const cm = state.cardMods;
  const turret = state.turret;
  const maxHeat = turret.spec.maxHeat;
  const heat = turret.heat;
  const heatRatio = maxHeat > 0 ? heat / maxHeat : 0;

  const hasRedlineGov = em?.hasRedlineGovernor === true;
  const hasGearshift = em?.hasGearshiftSurge === true;
  const hasEmber = em?.hasEmberDetonator === true;
  const hasAegis = em?.hasAegisDischarge === true;
  const hasShoulder = em?.hasShoulderAutocannon === true;
  const hasQuench = em?.hasQuenchDischarge === true;
  const hasCasingBypass = em?.hasCasingBypass === true;
  const hasCryoInversion = em?.hasCryoInversion === true;
  const hasSlagBleed = em?.hasSlagBleedCooler === true;
  const hasChokeBore = em?.hasChokeBoreSabot === true;
  const hasEmergencyBulkhead = em?.hasEmergencyBulkhead === true;
  const hasWeldDroneBay = em?.hasWeldDroneBay === true;
  const bulkheadInvulnActive =
    hasEmergencyBulkhead &&
    typeof em?.bulkheadInvulnTicksLeft === 'number' &&
    Number.isFinite(em.bulkheadInvulnTicksLeft) &&
    em.bulkheadInvulnTicksLeft > 0;
  const slagBandDepthPx = hasSlagBleed
    ? (em?.slagBleedBandDepthRoadUnits ?? 280) * ROAD_TO_WORLD_SCALE
    : SLAG_BLEED_DEFAULT_DEPTH_PX;
  const slagBandTopY = DEFENSE_LINE_Y - slagBandDepthPx;
  const quenchCooldownTicks = hasQuench ? Math.max(0, Math.trunc(em?.quenchCooldownTicks ?? 0)) : 0;
  const quenchRecoveryTicks = hasQuench ? Math.max(0, Math.trunc(em?.quenchRecoveryTicks ?? 0)) : 0;
  const quenchOnCooldown = hasQuench && quenchCooldownTicks > 0;
  const quenchInRecovery = hasQuench && quenchRecoveryTicks > 0;
  const quenchMinHeat = em?.quenchMinHeatRatio ?? QUENCH_DEFAULT_MIN_HEAT_RATIO;
  const quenchReady =
    hasQuench &&
    !turret.overheated &&
    turret.throttleTier >= 1 &&
    quenchCooldownTicks <= 0 &&
    heatRatio >= quenchMinHeat - 1e-9;

  // Single-pass live battlefield scan for closest threat depth, boss telegraphs, active boss tethers & #25 band pack
  let maxEnemyY = Number.NEGATIVE_INFINITY;
  let engageableEnemyCount = 0;
  let hasActiveBoss = false;
  let bossHeatFlare = false;
  let bossUrgentTelegraph = false;
  let bossHasActiveTether = false;
  let slagBandEnemyCount = 0;
  let slagLethalBreach = false;
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (!(a.hp > 0)) {
      continue;
    }
    if (a.isBoss) {
      hasActiveBoss = true;
      if (a.telegraphKind === 'heat_flare') {
        bossHeatFlare = true;
      }
      if ((a.activeTetherCount ?? 0) > 0) {
        bossHasActiveTether = true;
      }
    }
    if (isAsherEngageable(state, a)) {
      engageableEnemyCount += 1;
      if (a.y > maxEnemyY) {
        maxEnemyY = a.y;
      }
      if (
        a.isBoss &&
        (a.telegraphKind === 'lunge_surge' || a.telegraphKind === 'ranged_barrage')
      ) {
        bossUrgentTelegraph = true;
      }
      if (hasSlagBleed) {
        if (a.y >= slagBandTopY) {
          slagBandEnemyCount += 1;
        }
        if (
          (a.y >= CRITICAL_BREACH_Y && heatRatio < 0.9) ||
          (a.y >= DEFENSE_LINE_Y - 26 && a.contactDamage >= state.hp) ||
          (a.isBoss && a.telegraphKind === 'lunge_surge')
        ) {
          slagLethalBreach = true;
        }
      }
    }
  }

  // 4-bit rising-edge danger mask so sustained y in [600, 670) or Boss shield tethers keep the 5-tick cache
  // while newly-appearing threats (danger depth, urgent line, boss interrupt telegraph, or boss tether) invalidate immediately
  const alertMask =
    (maxEnemyY >= PYLON_AIM_DANGER_Y ? 1 : 0) |
    (bossUrgentTelegraph ? 2 : 0) |
    (bossHasActiveTether ? 4 : 0) |
    (maxEnemyY >= URGENT_NEAR_LINE_Y ? 8 : 0);

  // Target acquisition (recalculated every 5 ticks, on empty/populated transition,
  // immediately on rising-edge threat emergence, or immediately once a queued #56/#57 deployable shot actually fires)
  const shouldRecalc =
    botState === null ||
    state.tick - botState.lastRecalcTick >= BOT_RECALC_INTERVAL_TICKS ||
    state.tick < botState.lastRecalcTick ||
    (botState.cachedHasTarget && state.ashers.length === 0) ||
    (!botState.cachedHasTarget && state.ashers.length > 0) ||
    (alertMask & ~botState.cachedAlertMask) !== 0 ||
    (botState.deployableAimShotsFired >= 0 &&
      (turret.shotsFired > botState.deployableAimShotsFired || state.deployables.length === 0));

  let aimX = botState !== null ? botState.cachedAimX : TURRET_X;
  let aimY = botState !== null ? botState.cachedAimY : IDLE_AIM_Y;
  let hasTarget = botState !== null ? botState.cachedHasTarget : false;
  let hasUrgent = botState !== null ? botState.cachedHasUrgent : false;
  let targetProtected = botState !== null ? botState.cachedTargetProtected : false;
  let aimedAtPylonThisTick = false;
  let aimedAtStakeThisTick = false;

  if (shouldRecalc) {
    const selection = selectPrimaryTarget(state, turretId);
    slagContagionPickScratch.target = null;
    shredResonancePickScratch.target = null;
    hasUrgent = selection.hasUrgent;
    targetProtected = selection.targetProtected;
    const primary = selection.target;

    // #56 Arc Pylon: periodically shoot an active pylon with enemies nearby to trigger up to 3-arc relay,
    // guarded against aiming away from imminent defense-line threats (maxEnemyY >= 600) or isolated mawbore pylons
    let aimedAtPylon = false;
    const lastPylonTick = botState !== null ? botState.lastPylonShotTick : -999;
    const lastStakeTick = botState !== null ? botState.lastSlagMineShotTick : -999;
    const imminentThreat =
      hasUrgent ||
      selection.blockDeployableOverride ||
      maxEnemyY >= PYLON_AIM_DANGER_Y ||
      (primary !== null && primary.y >= CRITICAL_BREACH_Y);
    const canFireAtPylonSoon =
      !turret.overheated &&
      turret.fireCooldown <= (BOT_RECALC_INTERVAL_TICKS - 1) / TICK_RATE;
    if (
      em !== undefined &&
      em.hasArcPylon === true &&
      canFireAtPylonSoon &&
      !imminentThreat &&
      state.tick - lastPylonTick >= PYLON_RELAY_SHOOT_COOLDOWN_TICKS
    ) {
      const pylon = findBestShootablePylon(state, turretId, maxEnemyY);
      if (pylon !== null) {
        aimX = pylon.x;
        aimY = pylon.y;
        hasTarget = true;
        targetProtected = false;
        aimedAtPylon = true;
        aimedAtPylonThisTick = true;
      }
    }

    // #57 Slag Mine Stake: deliberate flick-shoot on armed stakes when enemies are inside empowered blast radius
    if (!aimedAtPylon && em?.hasSlagMineStake === true && canFireAtPylonSoon && !imminentThreat && state.tick - lastStakeTick >= SLAG_MINE_FLICK_COOLDOWN_TICKS) {
      const stake = findBestShootableSlagMine(state, turretId, maxEnemyY);
      if (stake !== null) {
        aimX = stake.x; aimY = stake.y; hasTarget = true; targetProtected = false;
        aimedAtPylon = true; aimedAtStakeThisTick = true;
      }
    }

    if (!aimedAtPylon) {
      if (primary !== null) {
        hasTarget = true;
        // #29 Guardrail Bankshot: mirror-bank off left/right guardrail for flank targets
        let banked: { readonly aimX: number; readonly aimY: number } | null = null;
        if ((em?.guardrailMaxWallBounces ?? 0) > 0) {
          banked = computeGuardrailBankAim(state, primary, turretId);
        }
        if (banked !== null) {
          aimX = banked.aimX;
          aimY = banked.aimY;
        } else {
          const px = Number.isFinite(primary.x) ? primary.x : TURRET_X;
          const py = Number.isFinite(primary.y) ? primary.y : IDLE_AIM_Y;
          if (turret.spec.delivery === 'delayed_mortar') {
            const rawFuse = turret.spec.fuseSec;
            const fuseSec =
              rawFuse !== undefined && Number.isFinite(rawFuse) && rawFuse >= 0 ? rawFuse : 0.5;
            const vx = Number.isFinite(primary.vx) ? primary.vx : 0;
            const vy = Number.isFinite(primary.vy) ? primary.vy : 0;
            const leadX = px + vx * fuseSec;
            const leadY = py + vy * fuseSec;
            aimX = clamp(Number.isFinite(leadX) ? leadX : px, ROAD_LEFT + 12, ROAD_RIGHT - 12);
            aimY = clamp(Number.isFinite(leadY) ? leadY : py, TOP_ENGAGE_Y + 20, DEFENSE_LINE_Y - 12);
          } else {
            aimX = clamp(px, ROAD_LEFT + 8, ROAD_RIGHT - 8);
            aimY = clamp(py, TOP_ENGAGE_Y + 12, DEFENSE_LINE_Y - 8);
          }
        }
      } else {
        hasTarget = false;
        targetProtected = false;
        aimX = TURRET_X;
        aimY = IDLE_AIM_Y;
      }
    }

    if (botState !== null) {
      botState.cachedAimX = aimX;
      botState.cachedAimY = aimY;
      botState.cachedHasTarget = hasTarget;
      botState.cachedHasUrgent = hasUrgent;
      botState.cachedAlertMask = alertMask;
      botState.cachedTargetProtected = targetProtected;
      botState.deployableAimShotsFired = -1;
      // Do not lock 5-tick cache onto a #56/#57 deployable unless holdFire stays true at exit;
      // if a downstream heat/pause guard returns holdFire:false, next tick recalculates fresh.
      botState.lastRecalcTick = aimedAtPylon
        ? state.tick - BOT_RECALC_INTERVAL_TICKS
        : state.tick;
    }
  } else if (botState !== null) {
    botState.cachedAlertMask &= alertMask;
  }

  if (!hasTarget) {
    return {
      aimX,
      aimY,
      holdFire: false,
      throttleTier: 0,
    };
  }

  // Keep current tier >= 1 while passively cooling for #16 when #23 Quench is ready,
  // because dropping into Tier 0 would fire Quench and disarm #16's ventBarrierArmed.
  const passiveCoolTierForVent: ThrottleTier = quenchReady ? turret.throttleTier : 0;

  // #36 Ember Detonator: voluntarily release fire (holdFire: false) while NOT overheated
  // when >= 8 charges are live, #16 vent synergy is armed, or heat approaches overheat with >= 4 charges.
  // Never rely on overheat ticks to detonate #36 (overheat only triggers 0.50x overload with 0 burn zones).
  if (hasEmber && em !== undefined) {
    const liveCharges = em.globalEmberChargeCount ?? 0;
    if (turret.overheated) {
      if (botState !== null) {
        botState.emberDetonateHoldTicksLeft = 0;
      }
    } else {
      const holdActive =
        botState !== null
          ? botState.emberDetonateHoldTicksLeft > 0
          : (em.emberHoldFireTicks ?? 0) > 0 && liveCharges > 0;
      const hasShieldRoom = cm.ventBarrierHp < cm.ventBarrierMax - 1;
      const ventArmPct = cm.hasManualVentBarrier ? getVentBarrierArmPct(state) : 46;
      const synergyVentReady =
        cm.hasManualVentBarrier &&
        cm.ventBarrierArmed &&
        hasShieldRoom &&
        heatRatio >= ventArmPct / 100 &&
        liveCharges >= 4;
      const preOverheatDetonate = heatRatio >= 0.88 && liveCharges >= 4 && !hasUrgent;

      if (holdActive) {
        const keepHoldingForVent =
          cm.hasManualVentBarrier &&
          cm.ventBarrierArmed &&
          hasShieldRoom &&
          maxHeat > 0 &&
          (heat / maxHeat) * 100 > cm.ventBarrierCoolTargetHeat + 0.5;
        if (liveCharges <= 0 && !keepHoldingForVent) {
          if (botState !== null) {
            botState.emberDetonateHoldTicksLeft = 0;
          }
        } else {
          if (botState !== null) {
            botState.emberDetonateHoldTicksLeft = Math.max(
              0,
              botState.emberDetonateHoldTicksLeft - 1,
            );
          }
          return {
            aimX,
            aimY,
            holdFire: false,
            throttleTier: keepHoldingForVent ? passiveCoolTierForVent : 0,
          };
        }
      } else if (
        liveCharges >= EMBER_MASS_DETONATE_THRESHOLD ||
        synergyVentReady ||
        preOverheatDetonate
      ) {
        if (botState !== null) {
          botState.emberDetonateHoldTicksLeft = EMBER_HOLD_FIRE_TICKS - 1;
          if (synergyVentReady) {
            botState.ventBarrierHoldActive = true;
          }
        }
        return {
          aimX,
          aimY,
          holdFire: false,
          throttleTier: synergyVentReady ? passiveCoolTierForVent : 0,
        };
      }
    }
  }

  // #16 Emergency Purge Shield synergy (paired with #49 Aegis Discharge or #50 Kinetic Bulwark Slam)
  let ventBarrierPending = false;
  if (cm.hasManualVentBarrier && !turret.overheated && maxHeat > 0) {
    const heatPct = (heat / maxHeat) * 100;
    const ventArmPct = getVentBarrierArmPct(state);
    const ventMaxStartPct = Math.min(84, ventArmPct + 22);
    const needShield =
      cm.ventBarrierArmed &&
      (em?.hasAegisDischarge === true || em?.hasBulwarkSlam === true
        ? cm.ventBarrierHp < 16
        : cm.ventBarrierHp < cm.ventBarrierMax * 0.35);
    const continuingVent = botState !== null && botState.ventBarrierHoldActive;
    ventBarrierPending =
      cm.ventBarrierArmed &&
      cm.ventBarrierHp < cm.ventBarrierMax - 1 &&
      (continuingVent || (needShield && !hasUrgent && heatPct <= ventMaxStartPct));
    if (continuingVent) {
      if (!cm.ventBarrierArmed || cm.ventBarrierHp >= cm.ventBarrierMax - 1) {
        botState.ventBarrierHoldActive = false;
      } else {
        return {
          aimX,
          aimY,
          holdFire: false,
          throttleTier: passiveCoolTierForVent,
        };
      }
    } else if (needShield && !hasUrgent && heatPct >= ventArmPct && heatPct <= ventMaxStartPct) {
      if (botState !== null) {
        botState.ventBarrierHoldActive = true;
      }
      return {
        aimX,
        aimY,
        holdFire: false,
        throttleTier: passiveCoolTierForVent,
      };
    }
  }

  // #59 Weld Drone Bay: track barrier/hull refill need and active-fire window freshness
  let weldNeedsRefill = false;
  let weldFireStale = false;
  if (hasWeldDroneBay && em !== undefined) {
    const weldBarrierCap = isFinitePositive(em.weldBarrierCap) ? em.weldBarrierCap : 24;
    const weldMaxBarrierPerTide = isFinitePositive(em.weldMaxBarrierPerTide) ? em.weldMaxBarrierPerTide : 24;
    const weldMaxHullPerTide = isFinitePositive(em.weldMaxHullRepairPerTide) ? em.weldMaxHullRepairPerTide : 6;
    const weldBarrierNeed =
      cm.ventBarrierHp < weldBarrierCap - 0.5 &&
      (em.weldBarrierGrantedInTide ?? 0) < weldMaxBarrierPerTide - 0.5;
    const weldHullNeed =
      cm.ventBarrierHp >= weldBarrierCap - 0.5 &&
      state.hp < state.maxHp - 0.5 &&
      (em.weldHullRepairedInTide ?? 0) < weldMaxHullPerTide - 0.5;
    weldNeedsRefill = weldBarrierNeed || weldHullNeed;
    const activeSpan = isFinitePositive(em.weldActiveFireSpanTicks)
      ? Math.max(1, Math.trunc(em.weldActiveFireSpanTicks))
      : 168;
    const rawWeldLastFire = em.weldLastFireTick;
    const validWeldLastFire =
      typeof rawWeldLastFire === 'number' &&
      Number.isFinite(rawWeldLastFire) &&
      Math.trunc(rawWeldLastFire) >= 0 &&
      Math.trunc(rawWeldLastFire) <= state.tick;
    const ticksSinceFire = validWeldLastFire
      ? state.tick - Math.trunc(rawWeldLastFire)
      : activeSpan + 1;
    weldFireStale = !validWeldLastFire || ticksSinceFire >= Math.max(30, activeSpan - 36);
  }

  // #25 Slag Bleed Cooler: firing/recovering reduces passive cooling to 0.85x; ceasing fire >= 0.15s with heat > 0
  // boosts cooling to 1.85x and deploys the 280u (210px) defense-line heat+slow band. Once recovery + 9t activation delay
  // is paid, commit a full vent window (70-80 post-recovery ticks, exiting early at heatRatio <= 0.45) when either
  // (a) heatRatio >= 0.94 or (b) >= 4 enemies packed inside the 280u band with heatRatio >= 0.76, plus reentry cooldown.
  if (hasSlagBleed && !bulkheadInvulnActive) {
    if (
      turret.overheated ||
      slagLethalBreach ||
      heat <= 0.5 ||
      heatRatio <= SLAG_VENT_RESUME_HEAT_RATIO ||
      (hasWeldDroneBay && weldFireStale)
    ) {
      if (botState !== null && botState.slagBleedHoldTicksLeft > 0) {
        botState.slagBleedHoldTicksLeft = 0;
        botState.slagVentCooldownTicks = SLAG_VENT_REENTRY_COOLDOWN_TICKS;
      }
    } else if (botState !== null && botState.slagBleedHoldTicksLeft > 0) {
      botState.slagBleedHoldTicksLeft -= 1;
      if (botState.slagBleedHoldTicksLeft === 0) {
        botState.slagVentCooldownTicks = SLAG_VENT_REENTRY_COOLDOWN_TICKS;
      }
      return {
        aimX,
        aimY,
        holdFire: false,
        throttleTier: ventBarrierPending ? passiveCoolTierForVent : 0,
      };
    } else if (
      !slagVentOnCooldown &&
      (heatRatio >= 0.94 ||
        (slagBandEnemyCount >= 4 && heatRatio >= 0.76))
    ) {
      if (botState !== null) {
        const baseHold = heatRatio >= 0.94 ? 80 : 70;
        const safeFireCooldown = Number.isFinite(turret.fireCooldown) ? Math.max(0, turret.fireCooldown) : 0;
        const recoveryTicks = Math.ceil(safeFireCooldown * TICK_RATE);
        const holdTicks = recoveryTicks + clamp(baseHold, 60, 84);
        botState.slagBleedHoldTicksLeft = holdTicks - 1;
      }
      return {
        aimX,
        aimY,
        holdFire: false,
        throttleTier: ventBarrierPending ? passiveCoolTierForVent : 0,
      };
    }
  } else if (hasSlagBleed && bulkheadInvulnActive && botState !== null) {
    botState.slagBleedHoldTicksLeft = 0;
  }

  // #55 Shoulder Autocannon: Tier 1/2/3 charges magazine (heatPerCharge = 10); unloads strictly when
  // !turret.overheated && (!holdFire || throttleTier === 0) — never rely on overheat unloading!
  if (hasShoulder) {
    if (turret.overheated || bulkheadInvulnActive) {
      if (botState !== null) {
        botState.shoulderPauseTicks = 0;
      }
    } else {
      const pauseThreshold = hasRedlineGov ? 0.82 : 0.85;
      const resumeThreshold = hasRedlineGov ? 0.74 : 0.72;
      const ammoCharges = em?.shoulderAmmoCharges;
      const shoulderHasSupply = ammoCharges === undefined || ammoCharges >= 2;

      if (botState !== null && botState.shoulderPauseTicks > 0) {
        if (heatRatio <= resumeThreshold || !shoulderHasSupply || hasUrgent || (hasWeldDroneBay && weldFireStale)) {
          botState.shoulderPauseTicks = 0;
        } else {
          botState.shoulderPauseTicks -= 1;
          return {
            aimX,
            aimY,
            holdFire: false,
            throttleTier: ventBarrierPending ? passiveCoolTierForVent : 0,
          };
        }
      } else if (heatRatio >= pauseThreshold && shoulderHasSupply && !hasUrgent && !(hasWeldDroneBay && weldFireStale)) {
        if (botState !== null) {
          botState.shoulderPauseTicks = 24;
        }
        return {
          aimX,
          aimY,
          holdFire: false,
          throttleTier: ventBarrierPending ? passiveCoolTierForVent : 0,
        };
      }
    }
  }

  // Base redline surfing (70%–86% target band) with #23 recovery, #24 furnace stacking, and #31 Tier 2/3 awareness
  const wantCasingHighTier = hasCasingBypass && targetProtected;
  const hasFurnace = em?.hasFurnaceOverpressure === true;
  const furnaceStacksNow = em?.furnaceStacks ?? 0;
  const furnaceSafeToPush =
    !hasUrgent &&
    (furnaceStacksNow >= 4 ? maxEnemyY < 520 : maxEnemyY < 425);
  const furnacePushOverheat =
    hasFurnace &&
    em?.furnaceOverpressureArmed !== true &&
    !turret.overheated &&
    !hasRedlineGov &&
    !bossHeatFlare &&
    !quenchInRecovery &&
    furnaceSafeToPush &&
    (furnaceStacksNow >= 1 || (em?.furnaceHeatAccum ?? 0) > 0 || heatRatio < 0.35);
  const criticalBreach = maxEnemyY >= CRITICAL_BREACH_Y;
  let tier: ThrottleTier;
  const kilnWindActive =
    em?.hasKilnDraftBellows === true &&
    typeof em.kilnDraftActiveTicks === 'number' &&
    Number.isFinite(em.kilnDraftActiveTicks) &&
    Math.trunc(em.kilnDraftActiveTicks) > 0;
  const safeVentBarrier = Number.isFinite(state.cardMods.ventBarrierHp)
    ? Math.max(0, state.cardMods.ventBarrierHp)
    : 0;
  const safeCancelThreshold =
    typeof em?.thermalShieldCancelThreshold === 'number' &&
    Number.isFinite(em.thermalShieldCancelThreshold)
      ? Math.max(0, em.thermalShieldCancelThreshold)
      : 40;
  const safeMaxCancels =
    typeof em?.thermalShieldMaxCancelsPerTide === 'number' &&
    Number.isFinite(em.thermalShieldMaxCancelsPerTide)
      ? Math.max(0, Math.min(100, Math.trunc(em.thermalShieldMaxCancelsPerTide)))
      : 2;
  const safeCancelsUsed =
    typeof em?.thermalShieldCancelsUsedInTide === 'number' &&
    Number.isFinite(em.thermalShieldCancelsUsedInTide)
      ? Math.max(0, Math.trunc(em.thermalShieldCancelsUsedInTide))
      : 0;
  const thermalShieldBuyoutReady =
    em?.hasThermalShieldCapacitor === true &&
    safeVentBarrier > 0 &&
    safeVentBarrier >= safeCancelThreshold - 1e-9 &&
    safeCancelsUsed < safeMaxCancels;
  const thermalShieldPushingBuyout = thermalShieldBuyoutReady && criticalBreach && !turret.overheated;
  if (bossHeatFlare && heatRatio > (hasRedlineGov ? 0.58 : 0.65)) {
    tier = 0;
  } else if (thermalShieldPushingBuyout) {
    // #54 Thermal Shield Capacitor: safely push Tier 3 during breach knowing overheat buyout resets heat with 0 lock
    tier = 3;
  } else if (bulkheadInvulnActive && !turret.overheated) {
    // #53 Emergency Bulkhead: capitalize on 2.2s invuln + 1.25x fire rate with aggressive throttle
    if (hasCryoInversion) {
      tier = heatRatio < 0.28 ? 2 : heatRatio < turret.redlineMaxRatio ? 1 : 0;
    } else if (heatRatio < 0.78) {
      tier = 3;
    } else if (heatRatio < 0.88) {
      tier = 2;
    } else {
      tier = 1;
    }
  } else if (quenchInRecovery) {
    // #23 recovery locks fire rate to 0.65x on all tiers: stay in Tier 0 (0.45x heat, forges #49 shield,
    // unloads #55 turrets) instead of flickering up to Tier 3, except holding Tier 2 for #31 protected targets.
    if (wantCasingHighTier && heatRatio < (hasRedlineGov ? 0.82 : 0.84)) {
      tier = 2;
    } else {
      tier = 0;
    }
  } else if (furnacePushOverheat) {
    // #24 Furnace Overpressure: hold Tier 3 when unarmed from low heat to build stacks and arm post-overheat blast
    tier = 3;
  } else if (hasCryoInversion) {
    // #26 Cryo Inversion Core: redline is inverted to [10%, 35%], and >45% cuts fire rate progressively.
    // Climb into [10%, 35%] via T2/T1, alternate T1/T0 inside [10%, 35%] to keep continuous fire near 1.0x native redline, and cool at T0 above 35%.
    const cryoMin = turret.redlineMinRatio;
    const cryoMax = turret.redlineMaxRatio;
    const nextT1 = predictNextShotHeat(state, 1, false);
    if (heatRatio < cryoMin) {
      const nextT2 = predictNextShotHeat(state, 2, false);
      tier = maxHeat > 0 && heat + nextT2 <= maxHeat * cryoMax ? 2 : 1;
    } else if (heatRatio <= cryoMax) {
      tier = maxHeat > 0 && heat + nextT1 <= maxHeat * cryoMax ? 1 : 0;
    } else if (criticalBreach) {
      tier = heatRatio < 0.6 ? 2 : heatRatio < 0.8 ? 1 : 0;
    } else {
      tier = 0;
    }
  } else if (hasRedlineGov) {
    // Strictly step down before 86% to avoid 90% forced overheat lock
    const tier2Ceiling = wantCasingHighTier ? 0.83 : 0.78;
    if (heatRatio < 0.7) {
      tier = 3;
    } else if (heatRatio < tier2Ceiling) {
      tier = 2;
    } else if (heatRatio < 0.84) {
      tier = 1;
    } else {
      tier = 0;
    }
  } else if (
    hasWeldDroneBay &&
    weldNeedsRefill &&
    !hasUrgent &&
    !hasActiveBoss &&
    engageableEnemyCount <= WELD_QUIET_FIELD_MAX_ENEMIES &&
    maxEnemyY < WELD_QUIET_FIELD_MAX_Y
  ) {
    // #59 Weld Drone Bay: dip to Tier 0 (1.5x weld drone speed) only during quiet non-boss tides
    // so dense surges & Boss encounters never suffer -50% DPS starvation while refilling barrier/hull
    tier = 0;
  } else if (hasAegis) {
    // High shield -> aggressive 2/3 tier discharge (0.40s empowered window);
    // low shield -> dip to Tier 0 forging ONLY when battlefield threat is safely above danger zone (maxEnemyY < 540).
    const shieldCost = em?.aegisShieldCostPerTrigger ?? 4;
    const tideStartShield =
      em?.aegisTideStartShield ?? EXPANSION_BOT_FALLBACK_DEFAULTS.aegisTideStartShield;
    const hitsPerRefill =
      em?.aegisHitsPerRefill ?? EXPANSION_BOT_FALLBACK_DEFAULTS.aegisHitsPerShieldRefill;
    const refillAmount =
      em?.aegisShieldRefillAmount ?? EXPANSION_BOT_FALLBACK_DEFAULTS.aegisShieldRefillAmount;
    const forgeFloorShield = Math.min(
      tideStartShield,
      Math.max(shieldCost * 2, shieldCost + refillAmount * (hitsPerRefill <= 2 ? 2 : 1)),
    );
    const urgentDefense = hasUrgent || maxEnemyY >= AEGIS_FORGE_DANGER_Y;
    const canForgeMoreShield =
      (em?.aegisForgedInTide ?? 0) < (em?.aegisMaxShieldForgedPerTide ?? 36) - 1e-9;
    const hasActiveEmpowerSpan =
      isFinitePositive(em?.aegisEmpoweredRemainingTicks) &&
      isFinitePositive(em?.aegisEmpoweredShotsLeft);
    const hasShieldReserve =
      hasActiveEmpowerSpan ||
      cm.ventBarrierHp >= forgeFloorShield ||
      ((urgentDefense || !canForgeMoreShield) && cm.ventBarrierHp >= shieldCost);
    if (hasShieldReserve) {
      if (heatRatio < 0.74) {
        tier = 3;
      } else if (heatRatio < 0.85) {
        tier = 2;
      } else {
        tier = 0;
      }
    } else if (urgentDefense || !canForgeMoreShield) {
      // Emergency defense guard: hold full redline-surfing DPS instead of locking into Tier 0
      const tier2Ceiling = wantCasingHighTier ? 0.85 : 0.78;
      if (heatRatio < 0.7) {
        tier = 3;
      } else if (heatRatio < tier2Ceiling) {
        tier = 2;
      } else if (heatRatio < 0.86) {
        tier = 1;
      } else {
        tier = 0;
      }
    } else {
      tier = 0;
    }
  } else if (wantCasingHighTier) {
    // #31 Casing Bypass activates on Tier 2/3 (or pierce >= 1): hold Tier 2/3 against shielded/armored targets
    const coolDropRatio = quenchOnCooldown ? 0.91 : 0.86;
    const t3Ceil = hasChokeBore ? 0.56 : 0.7;
    const t2Ceil = hasChokeBore ? 0.72 : 0.84;
    if (heatRatio < t3Ceil) {
      tier = 3;
    } else if (heatRatio < t2Ceil) {
      tier = 2;
    } else if (heatRatio < coolDropRatio) {
      tier = 1;
    } else {
      tier = 0;
    }
  } else if (hasChokeBore) {
    // #32 Choke-Bore Sabot (+40% heat/shot): use conservative T2/T3 throttle thresholds
    const t3Ceil = turretId === 'mawbore' ? 0.5 : 0.56;
    const t2Ceil = turretId === 'mawbore' ? 0.64 : 0.68;
    const t1Ceil = hasWeldDroneBay ? 0.76 : 0.78;
    if (heatRatio < t3Ceil) {
      tier = 3;
    } else if (heatRatio < t2Ceil) {
      tier = 2;
    } else if (heatRatio < t1Ceil) {
      tier = 1;
    } else {
      tier = 0;
    }
  } else if (hasWeldDroneBay) {
    // #59 Weld Drone Bay: step down earlier to prevent overheat lockout stalling drone welding
    if (heatRatio < 0.62) {
      tier = 3;
    } else if (heatRatio < 0.72) {
      tier = 2;
    } else if (heatRatio < 0.8) {
      tier = 1;
    } else {
      tier = 0;
    }
  } else {
    const coolDropRatio = kilnWindActive ? 0.84 : quenchOnCooldown ? 0.91 : 0.86;
    if (hasCasingBypass && !targetProtected) {
      // Avoid #31's -10% Tier 2/3 unshielded tax inside redline: hold Tier 1 (100% dmg) from 66% up to coolDropRatio;
      // when paired with #24 Furnace Overpressure, never force Tier 3 here (avoids +3 deg spread & premature stack accumulation)
      if (heatRatio < 0.66) {
        tier = hasFurnace ? 1 : 3;
      } else if (heatRatio < coolDropRatio) {
        tier = 1;
      } else {
        tier = 0;
      }
    } else if (heatRatio < (kilnWindActive ? 0.74 : 0.7)) {
      tier = hasFurnace ? 2 : 3;
    } else if (heatRatio < 0.78) {
      tier = 2;
    } else if (heatRatio < coolDropRatio) {
      tier = 1;
    } else {
      tier = 0;
    }
  }

  // #21 Gearshift Surge: actively shift tier only when surge cooldown is ready, surge is inactive,
  // and not locked inside #23's 0.55x quench recovery span
  // (predictNextShotHeat already accounts for gearshiftStaleHeatMult)
  let willTriggerGearshiftSurge = false;
  if (hasGearshift && !turret.overheated && !quenchInRecovery && !furnacePushOverheat && em !== undefined) {
    const surgeCooldownReady = (em.gearshiftCooldownTicks ?? 0) <= 0;
    const surgeInactive = em.gearshiftSurgeActive !== true;

    if (surgeCooldownReady && surgeInactive) {
      const currentTier = turret.throttleTier;
      if (tier === currentTier) {
        if (hasCryoInversion) {
          if (heatRatio <= turret.redlineMaxRatio - 0.03) {
            tier = currentTier === 0 ? 1 : 0;
          }
        } else if (wantCasingHighTier && !hasRedlineGov && heatRatio < 0.84) {
          tier = currentTier === 3 ? 2 : 3;
        } else if (hasRedlineGov && heatRatio >= 0.78) {
          tier = currentTier === 0 ? 1 : 0;
        } else if (heatRatio >= 0.82) {
          if (quenchOnCooldown) {
            tier = currentTier === 1 ? 2 : 1;
          } else {
            tier = currentTier === 0 ? 1 : 0;
          }
        } else if (heatRatio >= 0.7) {
          tier = currentTier === 1 ? 2 : 1;
        } else {
          tier = currentTier === 3 ? 2 : 3;
        }
      }
      if (tier !== currentTier) {
        willTriggerGearshiftSurge = true;
      }
    }
  }

  // #23 Quench Discharge: drop from Tier >= 1 into Tier 0 when >= minHeatRatio, cooldown ready,
  // and either threats sit genuinely inside the cryo cone (rangePx + radius) or heat is high enough
  // to drop to Tier 0 while not sacrificing an imminent #16 passive vent barrier.
  let willTriggerQuench = false;
  if (quenchReady && em !== undefined) {
    const threatInCone = hasThreatInQuenchCone(state, aimX, aimY);
    if (threatInCone && (!ventBarrierPending || hasUrgent)) {
      tier = 0;
      willTriggerQuench = true;
      if (hasGearshift && (em.gearshiftCooldownTicks ?? 0) <= 0) {
        willTriggerGearshiftSurge = true;
      }
    } else if (tier === 0) {
      if (ventBarrierPending && !hasUrgent) {
        tier = 1;
      } else {
        willTriggerQuench = true;
      }
    }
  }

  // Single-shot overheat guard (strict 86%/90% guard for #22; cryo cool-back for #26; proactive non-overheat guard for #55/#59/#32/#25; bypassed when pushing #24)
  let holdFire = true;
  if (hasCryoInversion && !turret.overheated && !criticalBreach && !bulkheadInvulnActive) {
    const cryoMax = turret.redlineMaxRatio;
    const cryoHotStart = em?.cryoHotPenaltyStartRatio ?? 0.45;
    if (heatRatio > cryoHotStart - 0.02) {
      holdFire = false;
      tier = 0;
    } else if (heatRatio > cryoMax - 0.03) {
      const nextT0 = predictNextShotHeat(state, 0, false);
      if (maxHeat > 0 && heat + nextT0 > maxHeat * (cryoMax + 0.01)) {
        holdFire = false;
        tier = 0;
      }
    }
  }
  if (holdFire && !furnacePushOverheat && !thermalShieldPushingBuyout && maxHeat > 0 && turret.spec.heatPerShot > 0 && !turret.overheated) {
    const safeGovCap =
      typeof em?.redlineGovForcedOverheatRatio === 'number' &&
      Number.isFinite(em.redlineGovForcedOverheatRatio)
        ? clamp(em.redlineGovForcedOverheatRatio, 0.1, 1)
        : 0.9;
    const hardLimitRatio = hasRedlineGov
      ? Math.min(0.885, safeGovCap - 0.015)
      : hasWeldDroneBay || hasChokeBore
        ? 0.9
        : hasEmergencyBulkhead && em?.bulkheadCoolPenaltyActive === true && !bulkheadInvulnActive
          ? 0.91
          : hasShoulder
            ? 0.92
            : 0.96;
    const hardLimitHeat = maxHeat * hardLimitRatio;
    const protectVentFromQuench = quenchReady && ventBarrierPending && !hasUrgent;
    let expectedQuenchVent = willTriggerQuench
      ? computeExpectedQuenchVent(heat, maxHeat, em)
      : 0;
    let effectiveHeat = Math.max(0, heat - expectedQuenchVent);

    let predicted = predictNextShotHeat(state, tier, willTriggerGearshiftSurge);
    while (tier > 0 && !(effectiveHeat + predicted < hardLimitHeat)) {
      const lower = (tier - 1) as ThrottleTier;
      if (lower === 0 && protectVentFromQuench) {
        break;
      }
      const lowerTriggersSurge =
        hasGearshift &&
        (em?.gearshiftCooldownTicks ?? 0) <= 0 &&
        lower !== turret.throttleTier;
      tier = lower;
      willTriggerGearshiftSurge = lowerTriggersSurge;
      if (tier === 0 && quenchReady && !willTriggerQuench) {
        willTriggerQuench = true;
        expectedQuenchVent = computeExpectedQuenchVent(heat, maxHeat, em);
        effectiveHeat = Math.max(0, heat - expectedQuenchVent);
      }
      predicted = predictNextShotHeat(state, tier, willTriggerGearshiftSurge);
    }

    const releaseTier: ThrottleTier = protectVentFromQuench ? passiveCoolTierForVent : 0;
    if (hasRedlineGov && !(effectiveHeat + predicted < hardLimitHeat)) {
      holdFire = false;
      tier = releaseTier;
    } else if (hasWeldDroneBay && effectiveHeat + predicted >= maxHeat * 0.95) {
      holdFire = false;
      tier = releaseTier;
    } else if (hasSlagBleed && !bulkheadInvulnActive && !slagLethalBreach && effectiveHeat + predicted >= maxHeat * 0.96) {
      holdFire = false;
      tier = releaseTier;
    } else if (
      (hasShoulder || (hasEmber && (em?.globalEmberChargeCount ?? 0) > 0)) &&
      !(effectiveHeat + predicted < maxHeat * 0.98)
    ) {
      // #55 stops unloading and #36 only triggers weak 0.50x no-burn overload during overheat: release fire before crossing 100% heat
      holdFire = false;
      tier = releaseTier;
    } else if (bossHeatFlare && hasRedlineGov && heatRatio >= 0.74 && !willTriggerQuench) {
      holdFire = false;
      tier = releaseTier;
    } else if (protectVentFromQuench && !(effectiveHeat + predicted < hardLimitHeat)) {
      holdFire = false;
      tier = releaseTier;
    }
  }

  if (holdFire && aimedAtPylonThisTick && botState !== null) {
    botState.lastRecalcTick = state.tick;
    botState.lastPylonShotTick = state.tick;
    botState.deployableAimShotsFired = turret.shotsFired;
  }
  if (holdFire && aimedAtStakeThisTick && botState !== null) {
    botState.lastRecalcTick = state.tick;
    botState.lastSlagMineShotTick = state.tick;
    botState.deployableAimShotsFired = turret.shotsFired;
  }

  return {
    aimX,
    aimY,
    holdFire,
    throttleTier: tier,
  };
}

function scoreFieldTuningChoice(
  choice: UpgradeChoiceView,
  state: SimState,
  turretDef: TurretDef,
): number {
  const hpRatio = state.maxHp > 0 ? state.hp / state.maxHp : 1;
  const heatPressure =
    (turretDef.stats.fireRate * turretDef.stats.heatPerShot) /
    Math.max(1, turretDef.stats.coolPerSec);
  let score = 10;

  switch (choice.id) {
    case 'tuning-hull-patch':
      score += hpRatio < 0.55 ? 4.2 : hpRatio < 0.75 ? 2.0 : -1.5;
      break;
    case 'tuning-bulkhead-brace':
      score += hpRatio < 0.75 ? 2.6 : 1.0;
      break;
    case 'tuning-slag-coating':
      score += turretDef.stats.armorShred < 0.42 ? 2.4 : 0.8;
      break;
    case 'tuning-cooling-fins':
      score += heatPressure > 1.15 ? 2.3 : 1.1;
      if (state.expansionMods?.hasShoulderAutocannon === true) {
        score += 1.0;
      }
      if (state.expansionMods?.hasSlagBleedCooler === true) {
        score += 0.9;
      }
      break;
    case 'tuning-barrel-rifling':
      score += 2.1;
      break;
    case 'tuning-feed-servo':
      score += turretDef.stats.fireRate < 2.2 ? 2.1 : 1.2;
      break;
    default:
      score += 1.0;
      break;
  }
  return score;
}

function scoreRuleCardTurretAffinity(
  card: AnyUpgradeCardDef,
  turretDef: TurretDef,
  state: SimState,
): number {
  const stats = turretDef.stats;
  const hpRatio = state.maxHp > 0 ? state.hp / state.maxHp : 1;
  const heatPerSec = stats.fireRate * stats.heatPerShot;
  const heatLoad = heatPerSec / Math.max(1, stats.coolPerSec);
  const hitThroughput = stats.fireRate * stats.projectileCount;
  const meta = getCardVisualMeta(card.id);
  const archetype = meta?.archetype ?? ('archetype' in card ? card.archetype : undefined);

  let affinity = 0;

  // General mechanical affinity by archetype (balanced ~1.20 mean across all 6 turrets)
  switch (archetype) {
    case 'thermal':
      affinity += heatLoad >= 1.28 ? 1.4 : 1.0;
      break;
    case 'pierce':
      affinity += stats.pierce >= 5 ? 1.5 : stats.pierce >= 3 ? 1.2 : 0.8;
      break;
    case 'blast':
      affinity += stats.damage >= 50 || stats.blastRadius > 0 ? 1.35 : 0.9;
      break;
    case 'chain':
      affinity += hitThroughput >= 4 || stats.blastRadius > 0 ? 1.35 : 0.9;
      break;
    case 'shield':
      affinity += hpRatio < 0.75 ? 1.65 : 1.1;
      break;
    case 'summon':
      affinity += heatPerSec >= 23.5 || heatLoad >= 1.35 ? 0.6 : 0.35;
      break;
    default:
      affinity += 1.2;
      break;
  }

  // Zero-centered per-card turret fit & reciprocal anti-synergies (fair across all implemented cards)
  switch (card.id) {
    case 'chassis-gearshift-surge':
      affinity += stats.critMultiplier >= 1.7 ? 0.35 : stats.critMultiplier <= 1.6 ? -0.25 : 0;
      break;
    case 'chassis-redline-governor':
      // Zero-centered across 5 eligible turrets (excludedTurrets: cinderlob; 3 pierce >= 4 vs 2 < 4)
      affinity += stats.pierce >= 4 ? 0.2 : -0.3;
      if (state.cardMods.coldBoreColdThreshold > 0 || state.cardMods.overheatBlastDamage > 0) {
        affinity -= 1.5;
      }
      break;
    case 'ballistics-skewer-rupture':
      affinity += stats.pierce >= 5 ? 0.35 : stats.pierce <= 3 ? -0.35 : 0;
      break;
    case 'ballistics-guardrail-bankshot':
      affinity += stats.farRangeDamageMult >= 0.95 ? 0.25 : 0;
      break;
    case 'ballistics-overkill-concussion':
      affinity += stats.damage >= 55 ? 0.35 : stats.damage <= 40 ? -0.35 : 0;
      break;
    case 'ballistics-ember-detonator':
      affinity += hitThroughput >= 4.5 || turretDef.delivery === 'delayed_mortar' ? 0.35 : -0.35;
      break;
    case 'ballistics-arc-conductor':
      // Zero-centered across all 6 turrets (2 high-throughput >=4.5 vs 2 low <=1.65 vs 2 mid)
      affinity += hitThroughput >= 4.5 ? 0.15 : hitThroughput <= 1.65 ? -0.15 : 0;
      break;
    case 'survival-aegis-discharge':
      affinity += stats.armorShred < 0.4 ? 0.35 : -0.35;
      break;
    case 'chassis-shoulder-autocannon':
      // Heat-normalized charging in Tier 1/2/3 (heatPerCharge = 10): favors higher heat-output turrets
      affinity += heatPerSec >= 27 ? 0.45 : heatPerSec >= 23 ? 0.05 : -0.45;
      break;
    case 'ballistics-arc-pylon-beacon':
      // Lowered pylon threshold (125) and 3-target relay give #56 healthy draft fit alongside summon calibration
      affinity += heatPerSec >= 23.5 ? 0.9 : 0.45;
      break;
    case 'chassis-quench-discharge':
      // Zero-centered across all 6 turrets: favors faster heat-building turrets (3 >= 24 vs 3 < 24)
      affinity += heatPerSec >= 24 ? 0.35 : -0.35;
      break;
    case 'ballistics-casing-bypass':
      // Zero-centered across 5 eligible turrets (excludedTurrets: cinderlob; 3 armorShred < 0.49 vs 2 >= 0.49)
      affinity += stats.armorShred < 0.49 ? 0.24 : -0.36;
      if (
        state.cardMods.salvageHullHealOnBreak > 0 ||
        state.cardMods.salvageNearbyShieldStripRatio > 0
      ) {
        affinity -= 1.5;
      }
      break;
    case 'ballistics-scorch-fuel-air':
      // Honest burn-source fit without inflating bare-cinderlob selection
      if (stats.burnDps > 0) {
        affinity += 0.15;
      } else if (
        state.expansionMods?.hasEmberDetonator === true ||
        state.expansionMods?.hasSlagMineStake === true
      ) {
        affinity += 0.12;
      } else {
        affinity -= 0.25;
      }
      break;
    case 'ballistics-pain-shackle':
      // Zero-centered across 3 eligible turrets (excludedTurrets: cinderlob, ridgebreaker, mawbore)
      affinity += stats.armorShred < 0.4 ? 0.25 : -0.25;
      break;
    case 'survival-kinetic-bulwark-slam':
      // Re-centered across all 6 turrets (3 low-KB <= 10 vs 3 high-KB > 10)
      affinity += stats.knockback <= 10 ? 0.3 : -0.2;
      break;
    case 'chassis-furnace-overpressure':
      // Symmetric heavy-lockout precision rifles (ridgebreaker 4.4s & ashlance 4.2s)
      affinity += turretDef.id === 'ridgebreaker' ? 0.35 : turretDef.id === 'ashlance' ? 0.25 : -0.25;
      if (state.expansionMods?.hasRedlineGovernor === true) {
        affinity -= 1.5;
      }
      break;
    case 'ballistics-vacuum-slipstream':
      affinity += stats.pierce >= 5 ? 0.3 : 0.1;
      break;
    case 'ballistics-resonance-crater':
      // Favors high per-shot base damage (3 * spec.damage * 0.45 -> crater payoff); ashrain excluded
      affinity += stats.damage >= 55 ? 0.5 : stats.damage >= 35 ? 0.3 : -0.25;
      break;
    case 'ballistics-capacitor-strike': {
      let capAff =
        hitThroughput >= 4
          ? 0.95
          : stats.fireRate >= 1.65
            ? 0.7
            : 0.3;
      if (
        state.cardMods.offspringMaxStacksPerTide > 0 ||
        state.expansionMods?.hasGearshiftSurge === true
      ) {
        capAff += 0.35;
      }
      affinity += capAff;
      break;
    }
    case 'ballistics-slag-mine-stake': {
      // Calibrated for 3.5s cadence, 28/84 blast & 18 DPS burn (offsets summon base 0.35-0.60); cinderlob excluded
      let slagAff =
        turretDef.id === 'ashrain' || turretDef.id === 'tidereel'
          ? 0.95
          : turretDef.id === 'ashlance'
            ? 0.75
            : 0.55;
      if (state.expansionMods?.hasScorchFuelAir === true) {
        slagAff += 0.45;
      }
      affinity += slagAff;
      break;
    }
    case 'chassis-cryo-inversion-core':
      // #26: inverted [10%, 30%] redline favors smooth heat control / low heatLoad; anti-synergy with high-heat vent cards
      affinity += heatLoad <= 1.25 ? 0.35 : stats.heatPerShot <= 5 ? 0.15 : -0.35;
      if (state.killHeatRefund > 0 || state.expansionMods?.hasGearshiftSurge === true) affinity += 0.35;
      if (state.cardMods.hasManualVentBarrier || state.expansionMods?.hasQuenchDischarge === true) affinity -= 0.85;
      break;
    case 'chassis-slag-bleed-cooler':
      // #25: defense-line heat band DPS = 0.85 * coolRate; favors high passive cooling & cease-fire synergy cards
      affinity += stats.coolPerSec >= 21.5 ? 0.3 : -0.25;
      if (state.cardMods.hasManualVentBarrier || state.cardMods.fieldRepairPerSec > 0 || state.expansionMods?.hasEmberDetonator === true || state.expansionMods?.hasSlagContagion === true) affinity += 0.35;
      break;
    case 'chassis-choke-bore-sabot':
      // #32 (mawbore/ashrain only): offsets low base pierce affinity (0.8) with strong range/beam payoff
      affinity += turretDef.id === 'mawbore' ? 0.75 : 0.55;
      if (state.cardMods.longRangeFarDamageMult > 1 || state.expansionMods?.hasCasingBypass === true) affinity += 0.3;
      if (state.expansionMods?.hasShoulderAutocannon === true) affinity -= 0.4;
      break;
    case 'ballistics-terminal-execution':
      // #33 (ridgebreaker/ashlance/tidereel): rewards high critMultiplier & deep pierce lineups
      affinity += stats.critMultiplier >= 1.75 ? 0.3 : -0.35;
      if (state.expansionMods?.hasSkewerRupture === true || (state.expansionMods?.guardrailMaxWallBounces ?? 0) > 0 || state.expansionMods?.hasVacuumSlipstream === true) affinity += 0.35;
      if (state.expansionMods?.hasClusterCinderlets === true) affinity -= 0.6;
      break;
    case 'ballistics-cluster-cinderlets': {
      // #39: rewards high expected crit procs/sec and low native critMult (caps critMult at 1.28x)
      const expectedCritRate = hitThroughput * stats.critChance;
      affinity += expectedCritRate >= 0.4 ? 0.4 : stats.critMultiplier >= 1.8 ? -0.45 : -0.1;
      if (state.expansionMods?.hasGearshiftSurge === true || state.cardMods.longRangeFarCritBonus > 0 || state.cardMods.offspringMaxStacksPerTide > 0) affinity += 0.35;
      if (state.expansionMods?.hasTerminalExecution === true) affinity -= 0.6;
      break;
    }
    case 'ballistics-slag-contagion': {
      // #45: scales sharply with active status sources; weak without status enablers (-15% clean hit penalty)
      const emCur = state.expansionMods;
      const statusSources =
        (stats.burnDurationSec > 0 ? 1 : 0) +
        (state.cardMods.snareDurationSec > 0 ? 1 : 0) +
        (emCur?.hasQuenchDischarge === true ? 1 : 0) +
        (emCur?.hasSlagBleedCooler === true ? 1 : 0) +
        (emCur?.hasSkewerRupture === true ? 1 : 0) +
        (emCur?.hasEmberDetonator === true ? 1 : 0) +
        (emCur?.hasArcConductor === true ? 1 : 0) +
        (emCur?.hasShredResonance === true ? 1 : 0) +
        (emCur?.hasSlagMineStake === true ? 1 : 0) +
        (emCur?.hasKilnDraftBellows === true ? 1 : 0) +
        (emCur?.hasTwinBeamFilament === true ? 1 : 0);
      affinity += (statusSources >= 2 ? 0.75 : statusSources === 1 ? 0.35 : -0.65) + (stats.burnDurationSec > 0 || hitThroughput >= 4 ? 0.15 : 0);
      break;
    }
    case 'ballistics-shred-resonance':
      // #46: fires floor(armorShred / 0.20) arcs (max 3); favors high-shred turrets (ridgebreaker/cinderlob/mawbore/tidereel)
      affinity += stats.armorShred >= 0.5 ? 0.45 : stats.armorShred >= 0.44 ? 0.15 : -0.45;
      if (state.expansionMods?.hasSlagContagion === true || state.expansionMods?.hasCasingBypass === true || state.cardMods.salvageNearbyShieldStripRatio > 0 || state.expansionMods?.hasArcConductor === true) affinity += 0.35;
      break;
    case 'survival-trench-baffle':
      // #52: melee -38% + thorns vs ranged +45%; favors long-range turrets that snipe backline spitters cleanly
      affinity += turretDef.id === 'mawbore' ? -0.45 : stats.range >= 900 ? 0.25 : 0.1;
      if (state.cardMods.counterSalvoShots > 0 || state.expansionMods?.hasBulwarkSlam === true) affinity += 0.3;
      if (state.cardMods.incomingDamageMultiplier > 1.1) affinity -= 0.35;
      break;
    case 'survival-emergency-bulkhead':
      // #53: lethal save + heat reset; high value on fragile/long-lockout turrets & low-HP overdrive builds
      affinity += stats.overheatLockSec >= 5.0 || turretDef.hull.maxHp <= 116 ? 0.25 : -0.2;
      if (state.cardMods.missingHpFireRatePer10Pct > 0 || hpRatio < 0.65) affinity += 0.35;
      if (
        state.cardMods.tideRepairMultiplier < 0.7 &&
        state.cardMods.ventBarrierMax <= 0 &&
        state.cardMods.missingHpFireRatePer10Pct <= 0
      ) {
        affinity -= 0.5;
      }
      break;
    case 'survival-weld-drone-bay': {
      // #59: zeroes critChance for steady barrier + hull welding; favors low-crit turrets & defensive builds
      const critValue = stats.critChance * Math.max(0, stats.critMultiplier - 1);
      affinity += critValue <= 0.09 ? 0.35 : -0.35;
      if (state.cardMods.aegisRechargeSec > 0 || state.cardMods.fieldRepairPerSec > 0 || hpRatio < 0.7) affinity += 0.3;
      if (state.expansionMods?.hasFurnaceOverpressure === true) affinity -= 0.5;
      break;
    }
    case 'tide-armor-salvage-bounty':
      // Reciprocal anti-synergy with #31 Casing Bypass (suppresses shield-break triggers)
      if (state.expansionMods?.hasCasingBypass === true) {
        affinity -= 1.5;
      }
      break;
    case 'chassis-overheat-blast':
      if (state.expansionMods?.hasRedlineGovernor === true) {
        affinity -= 1.5;
      }
      break;
    case 'chassis-cold-bore-chamber':
      if (state.expansionMods?.hasRedlineGovernor === true) {
        affinity -= 1.5;
      }
      break;
    case 'tide-volatile-ashfall':
      affinity += stats.range >= 900 ? 0.35 : -0.1;
      if (state.cardMods.aegisRechargeSec > 0 || state.cardMods.longRangeFarDamageMult > 1) affinity += 0.25;
      break;
    case 'tide-storm-pylon-surge':
      affinity += stats.range >= 900 ? 0.3 : -0.15;
      if (state.expansionMods?.hasArcConductor === true || state.cardMods.killHeatRefundMaxPerSec > 0) affinity += 0.25;
      break;
    case 'survival-thermal-shield-capacitor':
      affinity += stats.overheatLockSec >= 4.5 ? 0.3 : 0.1;
      if (state.expansionMods?.hasGearshiftSurge === true || state.cardMods.aegisRechargeSec > 0) affinity += 0.25;
      break;
    case 'chassis-thermal-sink-tower':
      affinity += state.turret.spec.coolRate <= 21 ? 0.25 : 0.1;
      if (state.expansionMods?.hasRedlineGovernor === true) affinity -= 0.45;
      if (state.expansionMods?.hasGearshiftSurge === true || state.cardMods.snareDurationSec > 0) affinity += 0.25;
      break;
    case 'tide-gravity-barricade-rig':
      affinity += (stats.pierce >= 2 || stats.burnDurationSec > 0) ? 0.35 : 0.05;
      if (state.expansionMods?.hasSkewerRupture === true || state.expansionMods?.hasSlagMineStake === true) affinity += 0.3;
      break;
    case 'tide-kiln-draft-bellows':
      affinity += stats.critChance >= 0.12 ? 0.3 : 0.05;
      if (state.expansionMods?.hasSlagContagion === true || state.cardMods.killHeatRefundMaxPerSec > 0) affinity += 0.35;
      break;
    case 'tide-rail-corridor-protocol':
      affinity += stats.pierce >= 2 ? 0.4 : -0.2;
      if (state.expansionMods?.hasSkewerRupture === true || state.expansionMods?.hasTerminalExecution === true) affinity += 0.3;
      break;
    case 'ballistics-shatter-breach-charge':
      affinity += (stats.armorShred >= 0.45 || stats.pierce >= 2) ? 0.25 : 0.05;
      if (state.cardMods.salvageNearbyShieldStripRatio > 0 || state.expansionMods?.hasShredResonance === true) affinity += 0.35;
      break;
    case 'chassis-twin-beam-filament':
      affinity += stats.fireRate >= 1.5 ? 0.3 : 0.1;
      if (state.expansionMods?.hasSlagContagion === true || state.cardMods.snareDurationSec > 0) affinity += 0.3;
      break;
    case 'survival-slag-plate-converter':
      affinity += hpRatio < 0.85 ? 0.15 : 0.25;
      if (state.cardMods.fieldRepairPerSec > 0 || state.cardMods.salvageHullHealOnBreak > 0) affinity += 0.35;
      if (state.expansionMods?.hasRedlineGovernor === true) affinity -= 0.2;
      break;
    default:
      break;
  }

  return affinity;
}

/**
 * Rational 3-choice draft selector combining turret affinity, active synergy partners
 * (getActiveSynergyPartners), archetype cohesion, and seed-derived deterministic perturbation.
 */
export function chooseDraftCardIndex(
  choices: readonly UpgradeChoiceView[],
  state: SimState,
  turretId: TurretId,
  rng: Rng,
): number {
  if (choices.length <= 1) {
    return 0;
  }
  const turretDef = TURRET_BY_ID[turretId];

  // Collect already-owned archetypes for soft build cohesion
  const ownedArchetypes = new Set<string>();
  for (let i = 0; i < state.appliedUpgrades.length; i += 1) {
    const ownedId = state.appliedUpgrades[i]!;
    const ownedMeta = getCardVisualMeta(ownedId);
    if (ownedMeta !== undefined) {
      ownedArchetypes.add(ownedMeta.archetype);
    }
  }

  let bestIdx = 0;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < choices.length; i += 1) {
    const choice = choices[i]!;
    const isTuning =
      choice.kind === 'field_tuning' || state.activeDraftKind === 'field_tuning';

    let score: number;
    if (isTuning) {
      score = scoreFieldTuningChoice(choice, state, turretDef) + (rng.next() - 0.5) * 1.4;
    } else {
      const card = getKnownCardById(choice.id);
      const budgetScore = card !== undefined ? card.draftPolicy.powerBudget * 0.35 : 2.0;
      const affinity =
        card !== undefined ? scoreRuleCardTurretAffinity(card, turretDef, state) : 1.0;

      // Active synergy bonus via canonical getActiveSynergyPartners
      // Guard #37 Scorch Fuel-Air against false #04 Overheat Blast synergy (keep #36 Ember Detonator)
      const activePartners = getActiveSynergyPartners(choice.id, state.appliedUpgrades);
      let effectivePartnerCount = 0;
      for (let pIdx = 0; pIdx < activePartners.length; pIdx += 1) {
        const partnerId = activePartners[pIdx]!;
        if (
          choice.id === 'ballistics-scorch-fuel-air' &&
          partnerId === 'chassis-overheat-blast'
        ) {
          continue;
        }
        effectivePartnerCount += 1;
      }
      const synergyBonusPerPartner =
        choice.id === 'ballistics-scorch-fuel-air' ? 1.2 : 2.5;
      const synergyBonus = effectivePartnerCount * synergyBonusPerPartner;

      // Mild archetype cohesion bonus
      const choiceMeta = getCardVisualMeta(choice.id);
      const archetypeBonus =
        choiceMeta !== undefined && ownedArchetypes.has(choiceMeta.archetype) ? 0.6 : 0;

      // Seed-derived deterministic perturbation so pick rates reflect genuine spread
      const jitter = (rng.next() - 0.5) * 3.4;

      score = 10 + budgetScore + affinity + synergyBonus + archetypeBonus + jitter;
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

function incrementMap(map: Map<string, number>, key: string, delta: number): void {
  if (delta <= 0) {
    return;
  }
  map.set(key, (map.get(key) ?? 0) + delta);
}

const terminalDepthScratch = { mask: 0, largeDepth: -1 };
function sanitizeTerminalRefundStep(raw: number | undefined): number {
  return typeof raw === 'number' && Number.isFinite(raw)
    ? Math.max(1, Math.min(100, Math.trunc(raw)))
    : 2;
}
function sanitizeTerminalMaxRefunds(raw: number | undefined): number {
  return typeof raw === 'number' && Number.isFinite(raw)
    ? Math.max(0, Math.min(16, Math.trunc(raw)))
    : 2;
}
function recordTerminalPierceDepths(startDepth: number, refundStep: number, maxRefundsLeft: number): void {
  if (!Number.isFinite(startDepth) || !Number.isFinite(refundStep) || !Number.isFinite(maxRefundsLeft)) {
    return;
  }
  const safeStart = Math.max(0, Math.trunc(startDepth));
  const safeStep = Math.max(1, Math.min(100, Math.trunc(refundStep)));
  const safeMax = Math.max(0, Math.min(16, Math.trunc(maxRefundsLeft)));
  for (let k = 0; k <= safeMax; k += 1) {
    const depth = safeStart + k * safeStep;
    if (depth >= 0 && depth <= 30) terminalDepthScratch.mask |= 1 << depth;
    else if (depth > 30 && (terminalDepthScratch.largeDepth < 0 || depth < terminalDepthScratch.largeDepth)) {
      terminalDepthScratch.largeDepth = depth;
    }
  }
}

function recordCardTriggerEvents(
  state: SimState,
  events: readonly SimEvent[],
  prevPhase: SimState['phase'],
  prevTide: number,
  prevGearshiftCooldown: number,
  prevHeatRatio: number,
  prevVentBarrierHp: number,
  prevVentArmed: boolean,
  prevMaxShackleId: number,
  prevMaxVacuumLaneId: number,
  prevSlagBleedActive: boolean,
  prevSlagPlateConverted: number,
  prevShotsFired: number,
  ownedSet: ReadonlySet<string>,
  counts: Map<string, number>,
): void {
  const em = state.expansionMods;
  const cm = state.cardMods;

  // #16 Emergency Purge Shield vent-grant detection (for Synergy #3 telemetry)
  // Guard on same-tide combat phase so intermission -> beginTide #49/#50 tideStartShield is never miscounted.
  if (
    ownedSet.has('survival-emergency-purge-shield') &&
    prevPhase === 'combat' &&
    state.tide === prevTide &&
    prevVentArmed &&
    !cm.ventBarrierArmed &&
    !state.turret.overheated &&
    cm.ventBarrierHp > prevVentBarrierHp + 1
  ) {
    incrementMap(counts, 'survival-emergency-purge-shield', 1);
  }

  const hasGearshift = ownedSet.has('chassis-gearshift-surge');
  const hasRedlineGov = ownedSet.has('chassis-redline-governor');
  const hasSkewer = ownedSet.has('ballistics-skewer-rupture');
  const hasGuardrail = ownedSet.has('ballistics-guardrail-bankshot');
  const hasOverkill = ownedSet.has('ballistics-overkill-concussion');
  const hasEmber = ownedSet.has('ballistics-ember-detonator');
  const hasArc = ownedSet.has('ballistics-arc-conductor');
  const hasAegis = ownedSet.has('survival-aegis-discharge');
  const hasShoulder = ownedSet.has('chassis-shoulder-autocannon');
  const hasPylon = ownedSet.has('ballistics-arc-pylon-beacon');
  const hasQuench = ownedSet.has('chassis-quench-discharge');
  const hasCasingBypass = ownedSet.has('ballistics-casing-bypass');
  const hasFuelAir = ownedSet.has('ballistics-scorch-fuel-air');
  const hasPainShackle = ownedSet.has('ballistics-pain-shackle');
  const hasBulwarkSlam = ownedSet.has('survival-kinetic-bulwark-slam');
  const hasFurnace = ownedSet.has('chassis-furnace-overpressure');
  const hasVacuumLane = ownedSet.has('ballistics-vacuum-slipstream');
  const hasResonance = ownedSet.has('ballistics-resonance-crater');
  const hasCapacitor = ownedSet.has('ballistics-capacitor-strike');
  const hasSlagMine = ownedSet.has('ballistics-slag-mine-stake');
  const hasCryoInversion = ownedSet.has('chassis-cryo-inversion-core');
  const hasSlagBleed = ownedSet.has('chassis-slag-bleed-cooler');
  const hasChokeBore = ownedSet.has('chassis-choke-bore-sabot');
  const hasTerminalExec = ownedSet.has('ballistics-terminal-execution');
  const hasClusterCinderlets = ownedSet.has('ballistics-cluster-cinderlets');
  const hasSlagContagion = ownedSet.has('ballistics-slag-contagion');
  const hasShredResonance = ownedSet.has('ballistics-shred-resonance');
  const hasTrenchBaffle = ownedSet.has('survival-trench-baffle');
  const hasEmergencyBulkhead = ownedSet.has('survival-emergency-bulkhead');
  const hasWeldDroneBay = ownedSet.has('survival-weld-drone-bay');
  const hasKilnDraft = ownedSet.has('tide-kiln-draft-bellows');
  const hasRailCorridor = ownedSet.has('tide-rail-corridor-protocol');
  const hasShatterBreach = ownedSet.has('ballistics-shatter-breach-charge');
  const hasTwinBeamFilament = ownedSet.has('chassis-twin-beam-filament');
  const hasSlagPlate = ownedSet.has('survival-slag-plate-converter');
  const hasVolatileAshfall = ownedSet.has('tide-volatile-ashfall');
  const hasStormPylon = ownedSet.has('tide-storm-pylon-surge');
  const hasThermalShield = ownedSet.has('survival-thermal-shield-capacitor');
  const hasThermalSink = ownedSet.has('chassis-thermal-sink-tower');
  const hasGravityBarricade = ownedSet.has('tide-gravity-barricade-rig');

  if (hasSlagPlate) {
    const curConverted = em?.slagPlateBarrierConvertedInTide ?? 0;
    if (curConverted > prevSlagPlateConverted + 1e-6) {
      incrementMap(counts, 'survival-slag-plate-converter', 1);
    } else if (state.tide !== prevTide && cm.ventBarrierHp > prevVentBarrierHp + 0.5) {
      incrementMap(counts, 'survival-slag-plate-converter', 1);
    }
  }
  if (hasThermalShield && state.tide === prevTide && cm.ventBarrierHp > prevVentBarrierHp + 0.5) {
    incrementMap(counts, 'survival-thermal-shield-capacitor', 1);
  }
  if (hasRailCorridor && state.phase === 'combat' && state.tide !== prevTide) {
    incrementMap(counts, 'tide-rail-corridor-protocol', 1);
  }

  if (hasSlagBleed && !prevSlagBleedActive && em?.slagBleedActive === true) {
    incrementMap(counts, 'chassis-slag-bleed-cooler', 1);
  }

  const postShackles = state.painShackles;
  if (hasPainShackle && Array.isArray(postShackles) && postShackles.length > 0) {
    let newShackleLinks = 0;
    for (let i = 0; i < postShackles.length; i += 1) {
      if (postShackles[i]!.id > prevMaxShackleId) {
        newShackleLinks += 1;
      }
    }
    if (newShackleLinks > 0) {
      incrementMap(counts, 'ballistics-pain-shackle', newShackleLinks);
    }
  }

  const postVacuumLanes = state.vacuumLanes;
  if (hasVacuumLane && Array.isArray(postVacuumLanes) && postVacuumLanes.length > 0) {
    let newLanes = 0;
    for (let i = 0; i < postVacuumLanes.length; i += 1) {
      if (postVacuumLanes[i]!.id > prevMaxVacuumLaneId) newLanes += 1;
    }
    if (newLanes > 0) incrementMap(counts, 'ballistics-vacuum-slipstream', newLanes);
  }

  const termRefund = hasTerminalExec ? sanitizeTerminalRefundStep(em?.terminalKillPierceRefund) : 2;
  const termMaxRefunds = hasTerminalExec ? sanitizeTerminalMaxRefunds(em?.terminalMaxRefundsPerProj) : 0;
  let fireShotIdx = Number.isFinite(prevShotsFired) ? Math.max(0, Math.trunc(prevShotsFired)) : 0;

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]!;
    switch (ev.type) {
      case 'throttle_change':
        if (
          hasGearshift &&
          (em?.gearshiftCooldownTicks ?? 0) > prevGearshiftCooldown
        ) {
          incrementMap(counts, 'chassis-gearshift-surge', 1);
        }
        break;
      case 'fire':
        if (
          hasRedlineGov &&
          ev.inRedline === true &&
          prevHeatRatio >= state.turret.redlineMinRatio - 1e-6
        ) {
          incrementMap(counts, 'chassis-redline-governor', 1);
        }
        if (
          hasCryoInversion &&
          ev.inRedline === true &&
          prevHeatRatio >= state.turret.redlineMinRatio - 1e-6 &&
          prevHeatRatio <= state.turret.redlineMaxRatio + 1e-6
        ) {
          incrementMap(counts, 'chassis-cryo-inversion-core', 1);
        }
        if (
          hasTerminalExec &&
          em?.hasTerminalExecution === true &&
          state.turret.spec.delivery !== 'delayed_mortar' &&
          ev.delivery !== 'delayed_mortar'
        ) {
          const spawnPierce = computeTerminalStartingPierceLeft(
            state.turret.spec.pierce,
            state.turret.spec.delivery,
            fireShotIdx,
            em,
            ev.inRedline === true,
          );
          recordTerminalPierceDepths(spawnPierce, termRefund, termMaxRefunds);
        }
        fireShotIdx += 1;
        break;
      case 'hit':
        if (hasSkewer && ev.piercedCount >= 1) {
          incrementMap(counts, 'ballistics-skewer-rupture', 1);
        }
        if (hasCasingBypass && ev.bypassedShield === true) {
          incrementMap(counts, 'ballistics-casing-bypass', 1);
        }
        if (hasChokeBore && ev.piercedCount >= 1) {
          incrementMap(counts, 'chassis-choke-bore-sabot', 1);
        }
        if (
          hasTerminalExec &&
          ev.isCrit === true &&
          ev.isCounterSalvo !== true &&
          ((ev.piercedCount >= 0 && ev.piercedCount <= 30 && (terminalDepthScratch.mask & (1 << ev.piercedCount)) !== 0) ||
            (terminalDepthScratch.largeDepth >= 0 && ev.piercedCount >= terminalDepthScratch.largeDepth))
        ) {
          incrementMap(counts, 'ballistics-terminal-execution', 1);
        }
        break;
      case 'guardrail_bounce':
        if (hasGuardrail) {
          incrementMap(counts, 'ballistics-guardrail-bankshot', 1);
        }
        break;
      case 'overkill_blast':
        if (hasOverkill) {
          incrementMap(counts, 'ballistics-overkill-concussion', 1);
        }
        break;
      case 'ember_detonate':
        if (hasEmber) {
          incrementMap(counts, 'ballistics-ember-detonator', 1);
        }
        break;
      case 'arc_chain': {
        // Skip 0-damage Asher -> Pylon visual conduit entry hops so #42 rebound counts once
        if (ev.damage <= 0) {
          break;
        }
        const source = ev.arcSource ?? (ev.viaPylon ? 'pylon' : 'conductor');
        if (source === 'conductor') {
          if (hasArc) {
            incrementMap(counts, 'ballistics-arc-conductor', 1);
          }
        } else if (source === 'shackle') {
          if (hasPainShackle) {
            incrementMap(counts, 'ballistics-pain-shackle', 1);
          }
        } else if (source === 'pylon') {
          if (hasPylon) {
            incrementMap(counts, 'ballistics-arc-pylon-beacon', 1);
          }
        } else if (source === 'shred_resonance') {
          if (hasShredResonance) {
            incrementMap(counts, 'ballistics-shred-resonance', 1);
          }
        } else if (source === 'storm_pylon') {
          if (hasStormPylon) {
            incrementMap(counts, 'tide-storm-pylon-surge', 1);
          }
        }
        break;
      }
      case 'shield_discharge':
        if (hasAegis) {
          incrementMap(counts, 'survival-aegis-discharge', 1);
        }
        break;
      case 'deployable_fire':
        if (hasShoulder && ev.kind === 'shoulder_autocannon') {
          incrementMap(counts, 'chassis-shoulder-autocannon', 1);
        } else if (hasWeldDroneBay && ev.kind === 'weld_drone') {
          incrementMap(counts, 'survival-weld-drone-bay', 1);
        }
        break;
      case 'deployable_spawn':
        if (hasPylon && ev.kind === 'arc_pylon') {
          incrementMap(counts, 'ballistics-arc-pylon-beacon', 1);
        } else if (hasThermalSink && ev.kind === 'thermal_sink_tower') {
          incrementMap(counts, 'chassis-thermal-sink-tower', 1);
        } else if (hasGravityBarricade && ev.kind === 'gravity_barricade') {
          incrementMap(counts, 'tide-gravity-barricade-rig', 1);
        }
        break;
      case 'quench_cone':
        if (hasQuench) {
          incrementMap(counts, 'chassis-quench-discharge', 1);
        }
        break;
      case 'fuel_air_blast':
        if (hasFuelAir) {
          incrementMap(counts, 'ballistics-scorch-fuel-air', 1);
        }
        break;
      case 'bulwark_slam':
        if (hasBulwarkSlam) {
          incrementMap(counts, 'survival-kinetic-bulwark-slam', 1);
        }
        break;
      case 'furnace_blast':
        if (hasFurnace) incrementMap(counts, 'chassis-furnace-overpressure', 1);
        break;
      case 'resonance_crater':
        if (hasResonance) incrementMap(counts, 'ballistics-resonance-crater', 1);
        break;
      case 'capacitor_strike':
        if (hasCapacitor) incrementMap(counts, 'ballistics-capacitor-strike', 1);
        break;
      case 'slag_mine_detonate':
        if (hasSlagMine) incrementMap(counts, 'ballistics-slag-mine-stake', 1);
        break;
      case 'cinderlet_detonate':
        if (hasClusterCinderlets) incrementMap(counts, 'ballistics-cluster-cinderlets', 1);
        break;
      case 'trench_spike':
        if (hasTrenchBaffle) incrementMap(counts, 'survival-trench-baffle', 1);
        break;
      case 'slag_contagion':
        if (hasSlagContagion) incrementMap(counts, 'ballistics-slag-contagion', 1);
        break;
      case 'emergency_bulkhead':
        if (hasEmergencyBulkhead) incrementMap(counts, 'survival-emergency-bulkhead', 1);
        break;
      case 'kiln_draft_wind':
        if (hasKilnDraft && ev.active === true) incrementMap(counts, 'tide-kiln-draft-bellows', 1);
        break;
      case 'shatter_breach_cone':
        if (hasShatterBreach) incrementMap(counts, 'ballistics-shatter-breach-charge', 1);
        break;
      case 'filament_spawn':
        if (hasTwinBeamFilament) incrementMap(counts, 'chassis-twin-beam-filament', 1);
        break;
      case 'volatile_ashfall_blast':
        if (hasVolatileAshfall) incrementMap(counts, 'tide-volatile-ashfall', 1);
        break;
      case 'thermal_shield_capacitor':
        if (hasThermalShield) incrementMap(counts, 'survival-thermal-shield-capacitor', 1);
        break;
      case 'gravity_barricade_blast':
        if (hasGravityBarricade) incrementMap(counts, 'tide-gravity-barricade-rig', 1);
        break;
      default:
        break;
    }
  }
}

export function stepSimWithCardTelemetry(
  state: SimState,
  input: SimInput,
  ownedSet: ReadonlySet<string>,
  counts: Map<string, number>,
): readonly SimEvent[] {
  const prevPhase = state.phase;
  const prevTide = state.tide;
  const prevGearshiftCooldown = state.expansionMods?.gearshiftCooldownTicks ?? 0;
  const prevHeatRatio =
    state.turret.spec.maxHeat > 0 ? state.turret.heat / state.turret.spec.maxHeat : 0;
  const prevVentBarrierHp = state.cardMods.ventBarrierHp;
  const prevVentArmed = state.cardMods.ventBarrierArmed;

  const trackPainShackle = ownedSet.has('ballistics-pain-shackle');
  let prevMaxShackleId = 0;
  let prevShackleCount = 0;
  if (trackPainShackle && Array.isArray(state.painShackles) && state.painShackles.length > 0) {
    prevShackleCount = state.painShackles.length;
    for (let i = 0; i < state.painShackles.length; i += 1) {
      const link = state.painShackles[i]!;
      if (link.id > prevMaxShackleId) {
        prevMaxShackleId = link.id;
      }
    }
  }

  const trackVacuumLane = ownedSet.has('ballistics-vacuum-slipstream');
  let prevMaxVacuumLaneId = 0;
  if (trackVacuumLane && Array.isArray(state.vacuumLanes)) {
    for (let i = 0; i < state.vacuumLanes.length; i += 1) {
      if (state.vacuumLanes[i]!.id > prevMaxVacuumLaneId) prevMaxVacuumLaneId = state.vacuumLanes[i]!.id;
    }
  }
  const trackSlagBleed = ownedSet.has('chassis-slag-bleed-cooler');
  const prevSlagBleedActive = trackSlagBleed && state.expansionMods?.slagBleedActive === true;
  const prevSlagPlateConverted = state.expansionMods?.slagPlateBarrierConvertedInTide ?? 0;
  const prevShotsFired = state.turret.shotsFired;
  terminalDepthScratch.mask = 0;
  terminalDepthScratch.largeDepth = -1;
  if (ownedSet.has('ballistics-terminal-execution') && state.expansionMods?.hasTerminalExecution === true) {
    const emPre = state.expansionMods;
    const refundStep = sanitizeTerminalRefundStep(emPre.terminalKillPierceRefund);
    const maxRefunds = sanitizeTerminalMaxRefunds(emPre.terminalMaxRefundsPerProj);
    for (let i = 0; i < state.projectiles.length; i += 1) {
      const p = state.projectiles[i]!;
      if (
        p.isDeployableShot === true ||
        p.isRicochetShot === true ||
        p.delivery === 'delayed_mortar' ||
        p.bouncedCount > 0 ||
        p.pierceLeft < 0
      ) {
        continue;
      }
      const rawRefundsUsed = p.terminalRefundsUsed;
      const usedRefunds =
        typeof rawRefundsUsed === 'number' && Number.isFinite(rawRefundsUsed)
          ? Math.max(0, Math.trunc(rawRefundsUsed))
          : 0;
      recordTerminalPierceDepths(p.piercedCount + p.pierceLeft, refundStep, Math.max(0, maxRefunds - usedRefunds));
    }
  }

  const events = stepSim(state, input);
  const shackleCountIncreased =
    trackPainShackle && (state.painShackles?.length ?? 0) > prevShackleCount;
  const hasActiveVacuumLanes =
    trackVacuumLane && Array.isArray(state.vacuumLanes) && state.vacuumLanes.length > 0;
  const slagBleedActivated =
    trackSlagBleed && !prevSlagBleedActive && state.expansionMods?.slagBleedActive === true;
  const batch4StateDelta =
    state.tide !== prevTide ||
    state.cardMods.ventBarrierHp > prevVentBarrierHp + 0.5 ||
    (state.expansionMods?.slagPlateBarrierConvertedInTide ?? 0) > prevSlagPlateConverted + 1e-6;
  if (
    ownedSet.size > 0 &&
    (events.length > 0 ||
      (prevPhase === 'combat' && prevVentArmed) ||
      shackleCountIncreased ||
      hasActiveVacuumLanes ||
      slagBleedActivated ||
      batch4StateDelta)
  ) {
    recordCardTriggerEvents(
      state,
      events,
      prevPhase,
      prevTide,
      prevGearshiftCooldown,
      prevHeatRatio,
      prevVentBarrierHp,
      prevVentArmed,
      prevMaxShackleId,
      prevMaxVacuumLaneId,
      prevSlagBleedActive,
      prevSlagPlateConverted,
      prevShotsFired,
      ownedSet,
      counts,
    );
  }
  return events;
}

function cardRequiresBurnSource(card: AnyUpgradeCardDef): boolean {
  const policy = card.draftPolicy;
  return 'requiresBurnSource' in policy && policy.requiresBurnSource === true;
}

function cardRequiresStatusSource(card: AnyUpgradeCardDef): boolean {
  const policy = card.draftPolicy;
  return (
    ('requiresStatusSource' in policy && policy.requiresStatusSource === true) ||
    card.id === 'ballistics-slag-contagion'
  );
}

function turretHasNativeBurnSource(turretDef: TurretDef): boolean {
  return turretDef.stats.burnDurationSec > 0;
}

function isCardSoloEligibleForTurret(
  card: AnyUpgradeCardDef,
  turretDef: TurretDef,
): boolean {
  const excluded = card.draftPolicy.excludedTurrets;
  if (excluded !== undefined && excluded.includes(turretDef.id)) {
    return false;
  }
  if (
    (cardRequiresBurnSource(card) || cardRequiresStatusSource(card)) &&
    !turretHasNativeBurnSource(turretDef)
  ) {
    return false;
  }
  return true;
}

/**
 * Deterministically equips starting cards for paired ablation/synergy runs in dependency-safe
 * multi-pass order (e.g. applying #36 Ember Detonator before #37 Scorch Fuel-Air when both are
 * listed in a synergy preset). Temporarily satisfies `card.draftPolicy.minTide` during setup and
 * restores `state.tide`; solo mode defers `minTide > 1` cards until reaching `minTide`.
 */
function applyStartingCards(
  state: SimState,
  cardIds: readonly string[],
  forceStagedPool = false,
): void {
  const pending: AnyUpgradeCardDef[] = [];
  let hasStagedCard = forceStagedPool;
  for (let i = 0; i < cardIds.length; i += 1) {
    const cardId = cardIds[i]!;
    const card = getKnownCardById(cardId);
    if (card === undefined) {
      throw new Error(`Unknown starting card ID: ${cardId}`);
    }
    if (ALL_CARD_BY_ID[cardId] === undefined) {
      hasStagedCard = true;
    }
    pending.push(card);
  }
  const applyPool = hasStagedCard ? STAGED_AND_IMPLEMENTED_CARDS : ALL_IMPLEMENTED_UPGRADE_CARDS;

  const savedTide = state.tide;
  let remaining = pending;
  while (remaining.length > 0) {
    const nextRemaining: AnyUpgradeCardDef[] = [];
    let progressed = false;
    for (let i = 0; i < remaining.length; i += 1) {
      const card = remaining[i]!;
      const requiredTide = Math.max(savedTide, card.draftPolicy.minTide);
      state.tide = requiredTide;
      const applied = applyUpgradeCard(state, card.id, applyPool);
      state.tide = savedTide;
      if (applied) {
        progressed = true;
      } else {
        nextRemaining.push(card);
      }
    }
    if (!progressed) {
      const firstFailed = nextRemaining[0]!;
      throw new Error(
        `Failed to apply starting card "${firstFailed.id}" on turret "${state.turret.spec.id}"`,
      );
    }
    remaining = nextRemaining;
  }
}

export function executeSimRun(params: {
  readonly turretDef: TurretDef;
  readonly seed: number;
  readonly maxTides: number;
  readonly enableUpgrades: boolean;
  readonly includeExpansionCards: boolean;
  readonly startingCardIds?: readonly string[];
  readonly deferMinTide?: boolean;
}): SingleSimRunResult {
  const simOpts = turretDefToCreateSimOptions(params.turretDef);
  const state = createSimState(params.seed, {
    ...simOpts,
    totalTides: params.maxTides,
    enableUpgrades: params.enableUpgrades,
    includeExpansionCards: params.includeExpansionCards,
  });

  const ownedSet = new Set<string>();
  const deferredCards: AnyUpgradeCardDef[] = [];
  let runHasStagedCard = false;
  if (params.startingCardIds !== undefined && params.startingCardIds.length > 0) {
    const immediateIds: string[] = [];
    for (let i = 0; i < params.startingCardIds.length; i += 1) {
      const cardId = params.startingCardIds[i]!;
      const card = getKnownCardById(cardId);
      if (card === undefined) {
        throw new Error(`Unknown starting card ID: ${cardId}`);
      }
      if (ALL_CARD_BY_ID[cardId] === undefined) {
        runHasStagedCard = true;
      }
      const requiredTide = Math.max(1, Math.trunc(card.draftPolicy.minTide));
      if (params.deferMinTide === true && requiredTide > state.tide) {
        deferredCards.push(card);
      } else {
        immediateIds.push(cardId);
      }
    }
    if (immediateIds.length > 0) {
      applyStartingCards(state, immediateIds, runHasStagedCard);
      for (let i = 0; i < immediateIds.length; i += 1) {
        ownedSet.add(immediateIds[i]!);
      }
    }
  }

  const cardsConflict = (a: AnyUpgradeCardDef, b: AnyUpgradeCardDef): boolean => {
    if (a.id === b.id) return false;
    const ap = a.draftPolicy;
    const bp = b.draftPolicy;
    if (ap.exclusiveGroup !== undefined && ap.exclusiveGroup === bp.exclusiveGroup) return true;
    if (ap.conflictsWithCardIds?.includes(b.id) === true) return true;
    if (bp.conflictsWithCardIds?.includes(a.id) === true) return true;
    return false;
  };

  const countOwnedStacks = (cardId: string): number => {
    let count = 0;
    for (let i = 0; i < state.appliedUpgrades.length; i += 1) {
      if (state.appliedUpgrades[i] === cardId) count += 1;
    }
    return ownedSet.has(cardId) && count === 0 ? 1 : count;
  };

  const isCardBlockedByOwnedOrTurret = (
    card: AnyUpgradeCardDef,
    tid: TurretId,
    pool: readonly AnyUpgradeCardDef[],
  ): boolean => {
    const policy = card.draftPolicy;
    if (policy.excludedTurrets?.includes(tid) === true) return true;
    if (!(countOwnedStacks(card.id) < policy.maxStacks)) return true;
    if (policy.conflictsWithCardIds !== undefined) {
      for (let i = 0; i < policy.conflictsWithCardIds.length; i += 1) {
        const cid = policy.conflictsWithCardIds[i]!;
        if (cid !== card.id && ownedSet.has(cid)) return true;
      }
    }
    for (let i = 0; i < pool.length; i += 1) {
      const owned = pool[i]!;
      if (ownedSet.has(owned.id) && cardsConflict(card, owned)) return true;
    }
    return false;
  };

  const canUnreadyDeferredUnblock = (
    failedCard: AnyUpgradeCardDef,
    unreadyCards: readonly AnyUpgradeCardDef[],
    pool: readonly AnyUpgradeCardDef[],
  ): boolean => {
    const tid = state.turret.spec.id as TurretId;
    if (unreadyCards.length === 0 || isCardBlockedByOwnedOrTurret(failedCard, tid, pool)) {
      return false;
    }
    const needBurn = cardRequiresBurnSource(failedCard);
    const needStatus = cardRequiresStatusSource(failedCard);
    if (!needBurn && !needStatus) return false;
    const unreadyIds = new Set<string>();
    for (let i = 0; i < unreadyCards.length; i += 1) {
      const c = unreadyCards[i]!;
      if (
        Math.max(1, Math.trunc(c.draftPolicy.minTide)) <= params.maxTides &&
        !isCardBlockedByOwnedOrTurret(c, tid, pool) &&
        !cardsConflict(c, failedCard)
      ) {
        unreadyIds.add(c.id);
      }
    }
    if (unreadyIds.size === 0) return false;
    const emptyStacks = new Map<string, number>();
    const hasStagedBatch4StatusSource = (ids: ReadonlySet<string>): boolean =>
      ids.has('tide-kiln-draft-bellows') || ids.has('chassis-twin-beam-filament');
    const missingBurn = needBurn && !hasBuildBurnSource(tid, emptyStacks, pool, ownedSet);
    const missingStatus =
      needStatus &&
      !hasBuildStatusSource(tid, emptyStacks, pool, ownedSet) &&
      !hasStagedBatch4StatusSource(ownedSet);
    if (!missingBurn && !missingStatus) return false;
    if (missingBurn && !hasBuildBurnSource(tid, emptyStacks, pool, unreadyIds)) return false;
    if (
      missingStatus &&
      !hasBuildStatusSource(tid, emptyStacks, pool, unreadyIds) &&
      !hasStagedBatch4StatusSource(unreadyIds)
    ) {
      return false;
    }
    return true;
  };

  const applyReadyDeferredCards = (): void => {
    if (deferredCards.length === 0) {
      return;
    }
    const deferredPool = runHasStagedCard ? STAGED_AND_IMPLEMENTED_CARDS : ALL_IMPLEMENTED_UPGRADE_CARDS;
    let progressed = true;
    let anyReadyFailed = false;
    while (progressed && deferredCards.length > 0) {
      progressed = false;
      anyReadyFailed = false;
      let write = 0;
      for (let i = 0; i < deferredCards.length; i += 1) {
        const card = deferredCards[i]!;
        const requiredTide = Math.max(1, Math.trunc(card.draftPolicy.minTide));
        const tideReady =
          state.tide >= requiredTide ||
          (state.phase === 'intermission' && state.tide + 1 >= requiredTide);
        if (!tideReady) {
          deferredCards[write] = card;
          write += 1;
          continue;
        }
        if (!applyUpgradeCard(state, card.id, deferredPool)) {
          anyReadyFailed = true;
          deferredCards[write] = card;
          write += 1;
          continue;
        }
        ownedSet.add(card.id);
        progressed = true;
      }
      deferredCards.length = write;
    }
    if (anyReadyFailed) {
      const ready = (c: AnyUpgradeCardDef): boolean => {
        const req = Math.max(1, Math.trunc(c.draftPolicy.minTide));
        return state.tide >= req || (state.phase === 'intermission' && state.tide + 1 >= req);
      };
      const failedReady = deferredCards.filter(ready);
      const unready = deferredCards.filter((c) => !ready(c));
      for (let i = 0; i < failedReady.length; i += 1) {
        if (!canUnreadyDeferredUnblock(failedReady[i]!, unready, deferredPool)) {
          throw new Error(`Failed to apply deferred card "${failedReady[i]!.id}" on turret "${state.turret.spec.id}" at tide ${state.tide}`);
        }
      }
    }
  };

  const botState = createExpansionBotState();
  const draftRng = createRng((params.seed ^ 0x27d4eb2d) >>> 0);
  const offeredSet = new Set<string>();
  const offeredCounts = new Map<string, number>();
  const pickedSet = new Set<string>();
  const eventCounts = new Map<string, number>();

  const maxTicks = params.maxTides * MAX_TICKS_PER_TIDE;
  let ticks = 0;

  while (state.phase !== 'victory' && state.phase !== 'defeat' && ticks < maxTicks) {
    applyReadyDeferredCards();

    if (state.phase === 'upgrade') {
      const choices = state.upgradeChoices;
      if (choices.length === 0) {
        break;
      }
      const isRuleCardDraft =
        state.activeDraftKind === 'rule_card' || choices[0]?.kind === 'rule_card';
      if (isRuleCardDraft) {
        for (let i = 0; i < choices.length; i += 1) {
          const choiceId = choices[i]!.id;
          offeredSet.add(choiceId);
          incrementMap(offeredCounts, choiceId, 1);
        }
      }
      const selectedIdx = chooseDraftCardIndex(choices, state, params.turretDef.id, draftRng);
      const events = stepSim(state, {
        aimX: TURRET_X,
        aimY: IDLE_AIM_Y,
        holdFire: false,
        selectedCardIndex: selectedIdx,
      });
      for (let i = 0; i < events.length; i += 1) {
        const ev = events[i]!;
        if (ev.type === 'upgrade_picked' && ev.draftKind !== 'field_tuning') {
          pickedSet.add(ev.cardId);
          ownedSet.add(ev.cardId);
        }
      }
      ticks += 1;
      continue;
    }

    const input = chooseExpansionBotInput(state, params.turretDef.id, botState);
    stepSimWithCardTelemetry(state, input, ownedSet, eventCounts);
    ticks += 1;
  }

  if (deferredCards.length > 0) {
    const deferredPool = runHasStagedCard
      ? STAGED_AND_IMPLEMENTED_CARDS
      : ALL_IMPLEMENTED_UPGRADE_CARDS;
    const unreadyAtEnd = deferredCards.filter(
      (d) => Math.max(1, Math.trunc(d.draftPolicy.minTide)) > state.tide,
    );
    for (let i = 0; i < deferredCards.length; i += 1) {
      const c = deferredCards[i]!;
      if (Math.max(1, Math.trunc(c.draftPolicy.minTide)) <= state.tide) {
        if (
          state.phase !== 'defeat' ||
          !canUnreadyDeferredUnblock(c, unreadyAtEnd, deferredPool)
        ) {
          throw new Error(
            `Failed to apply deferred card "${c.id}" on turret "${state.turret.spec.id}" at tide ${state.tide}`,
          );
        }
      }
    }
  }

  const outcome: 'victory' | 'defeat' = state.phase === 'victory' ? 'victory' : 'defeat';
  const finalTide = state.summary?.finalTide ?? state.tide;

  return {
    turretId: params.turretDef.id,
    seed: params.seed,
    outcome,
    finalTide,
    kills: state.kills,
    finalStateHash: hashSimState(state),
    offeredCardIds: [...offeredSet].sort(),
    offeredCardCounts: offeredCounts,
    pickedCardIds: [...pickedSet].sort(),
    cardEventCounts: eventCounts,
  };
}

function resolveTurrets(filter: TurretId | 'all'): readonly TurretDef[] {
  if (filter === 'all') {
    return TURRETS;
  }
  return [TURRET_BY_ID[filter]];
}

function resolveTargetExpansionCards(
  cardIds?: readonly string[],
): readonly AnyUpgradeCardDef[] {
  if (cardIds === undefined || cardIds.length === 0) {
    return EXPANSION_IMPLEMENTED_CARDS;
  }
  const result: AnyUpgradeCardDef[] = [];
  for (let i = 0; i < cardIds.length; i += 1) {
    const id = cardIds[i]!;
    const card = getKnownCardById(id);
    if (card === undefined) {
      throw new Error(`Unknown card ID in cardIds filter: ${id}`);
    }
    result.push(card);
  }
  return result;
}

export function runDraftEval(options: {
  readonly runs: number;
  readonly maxTides: number;
  readonly baseSeed: number;
  readonly turretFilter: TurretId | 'all';
  readonly cardIds?: readonly string[];
}): DraftEvalReport {
  const turrets = resolveTurrets(options.turretFilter);
  const targetCards = resolveTargetExpansionCards(options.cardIds);

  const runSummaries: DraftRunSummary[] = [];
  const turretWins = new Map<TurretId, number>();
  const turretTides = new Map<TurretId, number>();
  const turretCounts = new Map<TurretId, number>();

  const cardEligibleRuns = new Map<string, number>();
  const cardEligibleWins = new Map<string, number>();
  const cardOfferedRuns = new Map<string, number>();
  const cardOfferedTimes = new Map<string, number>();
  const cardPickedRuns = new Map<string, number>();
  const cardPickedWins = new Map<string, number>();
  const cardPickedTides = new Map<string, number>();
  const cardPickedEvents = new Map<string, number>();

  for (let i = 0; i < targetCards.length; i += 1) {
    const id = targetCards[i]!.id;
    cardEligibleRuns.set(id, 0);
    cardEligibleWins.set(id, 0);
    cardOfferedRuns.set(id, 0);
    cardOfferedTimes.set(id, 0);
    cardPickedRuns.set(id, 0);
    cardPickedWins.set(id, 0);
    cardPickedTides.set(id, 0);
    cardPickedEvents.set(id, 0);
  }

  let totalWins = 0;
  let totalTidesSum = 0;

  for (let runIndex = 0; runIndex < options.runs; runIndex += 1) {
    const turretDef = turrets[runIndex % turrets.length]!;
    const runSeed = deriveSeed(options.baseSeed, 'draft', turretDef.id, runIndex);
    const res = executeSimRun({
      turretDef,
      seed: runSeed,
      maxTides: options.maxTides,
      enableUpgrades: true,
      includeExpansionCards: true,
    });

    const won = res.outcome === 'victory' ? 1 : 0;
    totalWins += won;
    totalTidesSum += res.finalTide;

    turretWins.set(turretDef.id, (turretWins.get(turretDef.id) ?? 0) + won);
    turretTides.set(turretDef.id, (turretTides.get(turretDef.id) ?? 0) + res.finalTide);
    turretCounts.set(turretDef.id, (turretCounts.get(turretDef.id) ?? 0) + 1);

    const offeredSet = new Set(res.offeredCardIds);
    const pickedSet = new Set(res.pickedCardIds);
    for (let i = 0; i < targetCards.length; i += 1) {
      const card = targetCards[i]!;
      const cid = card.id;
      const excluded = card.draftPolicy.excludedTurrets;
      const isTurretAllowed = excluded === undefined || !excluded.includes(turretDef.id);
      const hasBurnSourceInRun =
        !cardRequiresBurnSource(card) ||
        turretHasNativeBurnSource(turretDef) ||
        pickedSet.has('ballistics-ember-detonator') ||
        pickedSet.has('ballistics-slag-mine-stake') ||
        offeredSet.has(cid);
      const isEligible = isTurretAllowed && hasBurnSourceInRun;
      if (isEligible) {
        cardEligibleRuns.set(cid, (cardEligibleRuns.get(cid) ?? 0) + 1);
        cardEligibleWins.set(cid, (cardEligibleWins.get(cid) ?? 0) + won);
      }
      if (offeredSet.has(cid)) {
        cardOfferedRuns.set(cid, (cardOfferedRuns.get(cid) ?? 0) + 1);
      }
      const offeredTimes = res.offeredCardCounts.get(cid) ?? 0;
      if (offeredTimes > 0) {
        cardOfferedTimes.set(cid, (cardOfferedTimes.get(cid) ?? 0) + offeredTimes);
      }
      if (pickedSet.has(cid)) {
        cardPickedRuns.set(cid, (cardPickedRuns.get(cid) ?? 0) + 1);
        cardPickedWins.set(cid, (cardPickedWins.get(cid) ?? 0) + won);
        cardPickedTides.set(cid, (cardPickedTides.get(cid) ?? 0) + res.finalTide);
        cardPickedEvents.set(
          cid,
          (cardPickedEvents.get(cid) ?? 0) + (res.cardEventCounts.get(cid) ?? 0),
        );
      }
    }

    runSummaries.push({
      runIndex,
      turretId: turretDef.id,
      seed: runSeed,
      outcome: res.outcome,
      finalTide: res.finalTide,
      kills: res.kills,
      finalStateHash: res.finalStateHash,
      offeredCardIds: res.offeredCardIds,
      pickedCardIds: res.pickedCardIds,
    });
  }

  const byTurret: DraftTurretSummary[] = [];
  for (let i = 0; i < turrets.length; i += 1) {
    const t = turrets[i]!;
    const count = turretCounts.get(t.id) ?? 0;
    byTurret.push({
      turretId: t.id,
      turretName: t.name,
      runs: count,
      winRate: count > 0 ? clampRate((turretWins.get(t.id) ?? 0) / count) : 0,
      avgTide: count > 0 ? round4((turretTides.get(t.id) ?? 0) / count) : 0,
    });
  }

  const cards: DraftCardMetrics[] = [];
  for (let i = 0; i < targetCards.length; i += 1) {
    const card = targetCards[i]!;
    const meta = getCardVisualMeta(card.id);
    const eligibleRuns = cardEligibleRuns.get(card.id) ?? 0;
    const eligibleWins = cardEligibleWins.get(card.id) ?? 0;
    const runsOffered = cardOfferedRuns.get(card.id) ?? 0;
    const timesOffered = cardOfferedTimes.get(card.id) ?? 0;
    const runsPicked = cardPickedRuns.get(card.id) ?? 0;
    const winsWhenPicked = cardPickedWins.get(card.id) ?? 0;
    const eligibleRunsNotPicked = Math.max(0, eligibleRuns - runsPicked);
    const eligibleWinsNotPicked = Math.max(0, eligibleWins - winsWhenPicked);

    const offerRate = eligibleRuns > 0 ? clampRate(runsOffered / eligibleRuns) : 0;
    const pickRateWhenOffered =
      timesOffered > 0 ? clampRate(runsPicked / timesOffered) : 0;
    const winRateWhenPicked =
      runsPicked > 0 ? clampRate(winsWhenPicked / runsPicked) : 0;
    const winRateWhenNotPicked =
      eligibleRunsNotPicked > 0 ? clampRate(eligibleWinsNotPicked / eligibleRunsNotPicked) : 0;
    const winRateLift =
      runsPicked > 0 && eligibleRunsNotPicked > 0
        ? round4(winRateWhenPicked - winRateWhenNotPicked)
        : 0;
    const avgTideWhenPicked =
      runsPicked > 0 ? round4((cardPickedTides.get(card.id) ?? 0) / runsPicked) : 0;
    const totalTriggerEvents = cardPickedEvents.get(card.id) ?? 0;
    const triggerEventsPerRun =
      runsPicked > 0 ? round4(totalTriggerEvents / runsPicked) : 0;

    cards.push({
      cardId: card.id,
      name: card.name,
      archetype: meta?.archetype ?? ('archetype' in card ? card.archetype : card.category),
      rarity: meta?.rarity ?? card.rarity,
      eligibleRuns,
      runsOffered,
      timesOffered,
      runsPicked,
      offerRate,
      pickRateWhenOffered,
      winRateWhenPicked,
      winRateWhenNotPicked,
      winRateLift,
      avgTideWhenPicked,
      triggerEventsPerRun,
      totalTriggerEvents,
    });
  }

  const overallWinRate = options.runs > 0 ? clampRate(totalWins / options.runs) : 0;
  const avgTideReached = options.runs > 0 ? round4(totalTidesSum / options.runs) : 0;

  const fpParts: string[] = [
    `draft-v1|runs=${options.runs}|maxTides=${options.maxTides}|seed=${options.baseSeed}|turret=${options.turretFilter}|wr=${overallWinRate}|tide=${avgTideReached}`,
  ];
  for (let i = 0; i < runSummaries.length; i += 1) {
    const r = runSummaries[i]!;
    fpParts.push(
      `r:${r.runIndex}:${r.turretId}:${r.outcome}:${r.finalTide}:${r.finalStateHash}:${r.pickedCardIds.join(',')}`,
    );
  }
  for (let i = 0; i < cards.length; i += 1) {
    const c = cards[i]!;
    fpParts.push(
      `c:${c.cardId}:${c.eligibleRuns}:${c.runsOffered}:${c.timesOffered}:${c.runsPicked}:${c.winRateLift}:${c.totalTriggerEvents}`,
    );
  }

  return {
    runs: options.runs,
    maxTides: options.maxTides,
    baseSeed: options.baseSeed,
    overallWinRate,
    avgTideReached,
    byTurret,
    cards,
    runSummaries,
    fingerprintHash: hashString(fpParts.join('|')),
  };
}

function buildBareBaselineCache(params: {
  readonly turrets: readonly TurretDef[];
  readonly runsPerTurret: number;
  readonly maxTides: number;
  readonly baseSeed: number;
  readonly scope: string;
}): ReadonlyMap<TurretId, readonly TurretBaselineRecord[]> {
  const cache = new Map<TurretId, TurretBaselineRecord[]>();
  for (let t = 0; t < params.turrets.length; t += 1) {
    const turretDef = params.turrets[t]!;
    const records: TurretBaselineRecord[] = [];
    for (let s = 0; s < params.runsPerTurret; s += 1) {
      const seed = deriveSeed(params.baseSeed, params.scope, turretDef.id, s);
      const res = executeSimRun({
        turretDef,
        seed,
        maxTides: params.maxTides,
        enableUpgrades: false,
        includeExpansionCards: false,
      });
      records.push({
        turretId: turretDef.id,
        seedIndex: s,
        seed,
        outcome: res.outcome,
        finalTide: res.finalTide,
        finalStateHash: res.finalStateHash,
      });
    }
    cache.set(turretDef.id, records);
  }
  return cache;
}

export function runSoloEval(options: {
  readonly runsPerTurret: number;
  readonly maxTides: number;
  readonly baseSeed: number;
  readonly turretFilter: TurretId | 'all';
  readonly cardIds?: readonly string[];
}): SoloEvalReport {
  const turrets = resolveTurrets(options.turretFilter);
  const targetCards = resolveTargetExpansionCards(options.cardIds);
  const baselineByTurret = buildBareBaselineCache({
    turrets,
    runsPerTurret: options.runsPerTurret,
    maxTides: options.maxTides,
    baseSeed: options.baseSeed,
    scope: 'solo-pair',
  });

  const cards: SoloCardMetrics[] = [];
  const fpParts: string[] = [
    `solo-v1|rpt=${options.runsPerTurret}|maxTides=${options.maxTides}|seed=${options.baseSeed}|turret=${options.turretFilter}`,
  ];

  for (let t = 0; t < turrets.length; t += 1) {
    const tid = turrets[t]!.id;
    const baseRuns = baselineByTurret.get(tid) ?? [];
    for (let s = 0; s < baseRuns.length; s += 1) {
      const b = baseRuns[s]!;
      fpParts.push(`b:${tid}:${s}:${b.outcome}:${b.finalTide}:${b.finalStateHash}`);
    }
  }

  for (let cIdx = 0; cIdx < targetCards.length; cIdx += 1) {
    const card = targetCards[cIdx]!;
    const meta = getCardVisualMeta(card.id);
    const eligibleTurrets = turrets.filter((t) => isCardSoloEligibleForTurret(card, t));

    let runsCount = 0;
    let baseTideSum = 0;
    let baseWins = 0;
    let cardTideSum = 0;
    let cardWins = 0;
    let totalTriggerEvents = 0;

    for (let t = 0; t < eligibleTurrets.length; t += 1) {
      const turretDef = eligibleTurrets[t]!;
      const baseRuns = baselineByTurret.get(turretDef.id) ?? [];
      for (let s = 0; s < baseRuns.length; s += 1) {
        const base = baseRuns[s]!;
        const res = executeSimRun({
          turretDef,
          seed: base.seed,
          maxTides: options.maxTides,
          enableUpgrades: false,
          includeExpansionCards: true,
          startingCardIds: [card.id],
          deferMinTide: true,
        });

        runsCount += 1;
        baseTideSum += base.finalTide;
        baseWins += base.outcome === 'victory' ? 1 : 0;
        cardTideSum += res.finalTide;
        cardWins += res.outcome === 'victory' ? 1 : 0;
        const evCount = res.cardEventCounts.get(card.id) ?? 0;
        totalTriggerEvents += evCount;

        fpParts.push(
          `s:${card.id}:${turretDef.id}:${s}:${res.outcome}:${res.finalTide}:${evCount}:${res.finalStateHash}`,
        );
      }
    }

    const baselineAvgTide = runsCount > 0 ? round4(baseTideSum / runsCount) : 0;
    const cardAvgTide = runsCount > 0 ? round4(cardTideSum / runsCount) : 0;
    const soloTideLift = round4(cardAvgTide - baselineAvgTide);
    const baselineWinRate = runsCount > 0 ? clampRate(baseWins / runsCount) : 0;
    const cardWinRate = runsCount > 0 ? clampRate(cardWins / runsCount) : 0;
    const soloWinLift = round4(cardWinRate - baselineWinRate);
    const triggerEventsPerRun = runsCount > 0 ? round4(totalTriggerEvents / runsCount) : 0;

    cards.push({
      cardId: card.id,
      name: card.name,
      archetype: meta?.archetype ?? ('archetype' in card ? card.archetype : card.category),
      rarity: meta?.rarity ?? card.rarity,
      eligibleTurrets: eligibleTurrets.map((t) => t.id),
      runs: runsCount,
      baselineAvgTide,
      cardAvgTide,
      soloTideLift,
      baselineWinRate,
      cardWinRate,
      soloWinLift,
      triggerEventsPerRun,
      totalTriggerEvents,
    });
  }

  return {
    runsPerTurret: options.runsPerTurret,
    maxTides: options.maxTides,
    baseSeed: options.baseSeed,
    cards,
    fingerprintHash: hashString(fpParts.join('|')),
  };
}

export function runSynergyEval(options: {
  readonly runsPerTurret: number;
  readonly maxTides: number;
  readonly baseSeed: number;
  readonly presets?: readonly SynergyPresetDef[];
}): SynergyEvalReport {
  const activePresets = options.presets ?? EXPANSION_SYNERGY_PRESETS;
  const uniqueTurretIds = new Set<TurretId>();
  for (let i = 0; i < activePresets.length; i += 1) {
    const preset = activePresets[i]!;
    for (let j = 0; j < preset.turrets.length; j += 1) {
      uniqueTurretIds.add(preset.turrets[j]!);
    }
  }
  const neededTurrets = TURRETS.filter((t) => uniqueTurretIds.has(t.id));
  const baselineByTurret = buildBareBaselineCache({
    turrets: neededTurrets,
    runsPerTurret: options.runsPerTurret,
    maxTides: options.maxTides,
    baseSeed: options.baseSeed,
    scope: 'synergy-pair',
  });

  const presets: SynergyPresetMetrics[] = [];
  const fpParts: string[] = [
    `synergy-v1|rpt=${options.runsPerTurret}|maxTides=${options.maxTides}|seed=${options.baseSeed}`,
  ];

  for (let pIdx = 0; pIdx < activePresets.length; pIdx += 1) {
    const preset = activePresets[pIdx]!;
    let runsCount = 0;
    let baseTideSum = 0;
    let baseWins = 0;
    let synTideSum = 0;
    let synWins = 0;
    let totalSynergyEvents = 0;
    const perCardTotals = new Map<string, number>();
    for (let c = 0; c < preset.cardIds.length; c += 1) {
      perCardTotals.set(preset.cardIds[c]!, 0);
    }

    for (let t = 0; t < preset.turrets.length; t += 1) {
      const tid = preset.turrets[t]!;
      const turretDef = TURRET_BY_ID[tid];
      const baseRuns = baselineByTurret.get(tid) ?? [];

      for (let s = 0; s < baseRuns.length; s += 1) {
        const base = baseRuns[s]!;
        const res = executeSimRun({
          turretDef,
          seed: base.seed,
          maxTides: options.maxTides,
          enableUpgrades: false,
          includeExpansionCards: true,
          startingCardIds: preset.cardIds,
          deferMinTide: true,
        });

        runsCount += 1;
        baseTideSum += base.finalTide;
        baseWins += base.outcome === 'victory' ? 1 : 0;
        synTideSum += res.finalTide;
        synWins += res.outcome === 'victory' ? 1 : 0;

        let runEvents = 0;
        for (let c = 0; c < preset.cardIds.length; c += 1) {
          const cid = preset.cardIds[c]!;
          const ev = res.cardEventCounts.get(cid) ?? 0;
          runEvents += ev;
          perCardTotals.set(cid, (perCardTotals.get(cid) ?? 0) + ev);
        }
        totalSynergyEvents += runEvents;

        fpParts.push(
          `syn:${preset.id}:${tid}:${s}:${base.finalTide}->${res.finalTide}:${res.outcome}:${runEvents}:${res.finalStateHash}`,
        );
      }
    }

    const baselineAvgTide = runsCount > 0 ? round4(baseTideSum / runsCount) : 0;
    const synergyAvgTide = runsCount > 0 ? round4(synTideSum / runsCount) : 0;
    const tideLift = round4(synergyAvgTide - baselineAvgTide);
    const baselineWinRate = runsCount > 0 ? clampRate(baseWins / runsCount) : 0;
    const synergyWinRate = runsCount > 0 ? clampRate(synWins / runsCount) : 0;
    const winRateLift = round4(synergyWinRate - baselineWinRate);
    const avgSynergyEventsPerRun =
      runsCount > 0 ? round4(totalSynergyEvents / runsCount) : 0;

    const cardEventsPerRun: Record<string, number> = Object.create(null) as Record<string, number>;
    for (let c = 0; c < preset.cardIds.length; c += 1) {
      const cid = preset.cardIds[c]!;
      cardEventsPerRun[cid] =
        runsCount > 0 ? round4((perCardTotals.get(cid) ?? 0) / runsCount) : 0;
    }

    presets.push({
      id: preset.id,
      name: preset.name,
      cardIds: preset.cardIds,
      turrets: preset.turrets,
      runs: runsCount,
      baselineAvgTide,
      synergyAvgTide,
      tideLift,
      baselineWinRate,
      synergyWinRate,
      winRateLift,
      totalSynergyEvents,
      avgSynergyEventsPerRun,
      cardEventsPerRun,
    });
  }

  return {
    runsPerTurret: options.runsPerTurret,
    maxTides: options.maxTides,
    baseSeed: options.baseSeed,
    presets,
    fingerprintHash: hashString(fpParts.join('|')),
  };
}

export function evaluateHealthAlerts(
  draft: DraftEvalReport | null,
  solo: SoloEvalReport | null,
): readonly CardHealthAlert[] {
  const draftById = new Map<string, DraftCardMetrics>();
  if (draft !== null) {
    for (let i = 0; i < draft.cards.length; i += 1) {
      const c = draft.cards[i]!;
      draftById.set(c.cardId, c);
    }
  }
  const soloById = new Map<string, SoloCardMetrics>();
  if (solo !== null) {
    for (let i = 0; i < solo.cards.length; i += 1) {
      const c = solo.cards[i]!;
      soloById.set(c.cardId, c);
    }
  }

  const cardOrder: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < EXPANSION_IMPLEMENTED_CARDS.length; i += 1) {
    const id = EXPANSION_IMPLEMENTED_CARDS[i]!.id;
    if (draftById.has(id) || soloById.has(id)) {
      cardOrder.push(id);
      seen.add(id);
    }
  }
  for (const id of draftById.keys()) {
    if (!seen.has(id)) {
      cardOrder.push(id);
      seen.add(id);
    }
  }
  for (const id of soloById.keys()) {
    if (!seen.has(id)) {
      cardOrder.push(id);
      seen.add(id);
    }
  }

  const alerts: CardHealthAlert[] = [];

  for (let i = 0; i < cardOrder.length; i += 1) {
    const cardId = cardOrder[i]!;
    const d = draftById.get(cardId);
    const s = soloById.get(cardId);
    const cardName = d?.name ?? s?.name ?? getKnownCardById(cardId)?.name ?? cardId;

    const deadReasons: string[] = [];
    if (
      d !== undefined &&
      d.timesOffered >= DEAD_CARD_MIN_OFFERS &&
      d.pickRateWhenOffered < DEAD_CARD_PICK_RATE_THRESHOLD
    ) {
      deadReasons.push(
        `pickRateWhenOffered=${(d.pickRateWhenOffered * 100).toFixed(1)}% < 12% (timesOffered=${d.timesOffered}, runsOffered=${d.runsOffered})`,
      );
    }
    if (s !== undefined && s.runs > 0 && s.soloTideLift < DEAD_CARD_SOLO_TIDE_LIFT_THRESHOLD) {
      deadReasons.push(`soloTideLift=${s.soloTideLift.toFixed(2)} < -1.0`);
    }
    if (deadReasons.length > 0) {
      alerts.push({
        kind: 'DEAD_CARD',
        cardId,
        cardName,
        reason: deadReasons.join('; '),
      });
    }

    const autoPickReasons: string[] = [];
    if (
      d !== undefined &&
      d.timesOffered >= AUTO_PICK_MIN_OFFERS &&
      d.pickRateWhenOffered > AUTO_PICK_RATE_THRESHOLD
    ) {
      autoPickReasons.push(
        `pickRateWhenOffered=${(d.pickRateWhenOffered * 100).toFixed(1)}% > 78% (timesOffered=${d.timesOffered}, runsOffered=${d.runsOffered})`,
      );
    }
    if (s !== undefined && s.runs > 0 && s.soloWinLift > AUTO_PICK_SOLO_WIN_LIFT_THRESHOLD) {
      autoPickReasons.push(
        `soloWinLift=+${(s.soloWinLift * 100).toFixed(1)}% > +35%`,
      );
    }
    if (s !== undefined && s.runs > 0 && s.soloTideLift > AUTO_PICK_SOLO_TIDE_LIFT_THRESHOLD) {
      autoPickReasons.push(
        `soloTideLift=+${s.soloTideLift.toFixed(2)} > +${AUTO_PICK_SOLO_TIDE_LIFT_THRESHOLD.toFixed(1)}`,
      );
    }
    if (autoPickReasons.length > 0) {
      alerts.push({
        kind: 'AUTO_PICK',
        cardId,
        cardName,
        reason: autoPickReasons.join('; '),
      });
    }
  }

  return alerts;
}

export function runExpansionBalanceEval(
  options: ExpansionEvalOptions = {},
): ExpansionBalanceReport {
  const mode = options.mode ?? DEFAULT_MODE;
  const runs = options.runs ?? DEFAULT_RUNS;
  const maxTides = options.maxTides ?? DEFAULT_MAX_TIDES;
  const baseSeed = normalizeSeed(options.seed ?? DEFAULT_SEED);
  const turretFilter = options.turret ?? 'all';

  if (!isEvalMode(mode)) {
    throw new RangeError(`Invalid mode: ${String(mode)}`);
  }
  if (!Number.isInteger(runs) || runs < 1) {
    throw new RangeError(`runs must be an integer >= 1, got ${runs}`);
  }
  if (!Number.isInteger(maxTides) || maxTides < 1 || maxTides > 100) {
    throw new RangeError(`maxTides must be an integer in [1, 100], got ${maxTides}`);
  }

  const soloRunsPerTurret =
    options.soloRunsPerTurret ?? Math.max(1, Math.floor(runs / 18));
  const synergyRunsPerTurret =
    options.synergyRunsPerTurret ?? Math.max(1, Math.floor(runs / 12));

  if (!Number.isInteger(soloRunsPerTurret) || soloRunsPerTurret < 1) {
    throw new RangeError(`soloRunsPerTurret must be an integer >= 1, got ${soloRunsPerTurret}`);
  }
  if (!Number.isInteger(synergyRunsPerTurret) || synergyRunsPerTurret < 1) {
    throw new RangeError(
      `synergyRunsPerTurret must be an integer >= 1, got ${synergyRunsPerTurret}`,
    );
  }

  const draft =
    mode === 'draft' || mode === 'all'
      ? runDraftEval({
          runs,
          maxTides,
          baseSeed,
          turretFilter,
          ...(options.cardIds !== undefined ? { cardIds: options.cardIds } : {}),
        })
      : null;

  const solo =
    mode === 'solo' || mode === 'all'
      ? runSoloEval({
          runsPerTurret: soloRunsPerTurret,
          maxTides,
          baseSeed,
          turretFilter,
          ...(options.cardIds !== undefined ? { cardIds: options.cardIds } : {}),
        })
      : null;

  const synergy =
    mode === 'synergy' || mode === 'all'
      ? runSynergyEval({
          runsPerTurret: synergyRunsPerTurret,
          maxTides,
          baseSeed,
        })
      : null;

  const alerts = evaluateHealthAlerts(draft, solo);

  const fpParts = [
    `expansion-eval-v1|mode=${mode}|runs=${runs}|maxTides=${maxTides}|seed=${baseSeed}|turret=${turretFilter}`,
    `draft=${draft?.fingerprintHash ?? 'none'}`,
    `solo=${solo?.fingerprintHash ?? 'none'}`,
    `synergy=${synergy?.fingerprintHash ?? 'none'}`,
    `alerts=${alerts.map((a) => `${a.kind}:${a.cardId}:${a.reason}`).join(';')}`,
  ];

  return {
    mode,
    runs,
    maxTides,
    baseSeed,
    turretFilter,
    draft,
    solo,
    synergy,
    alerts,
    fingerprintHash: hashString(fpParts.join('|')),
  };
}

function fmtPct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

function fmtSignedPct(delta: number): string {
  const sign = delta > 0 ? '+' : '';
  return `${sign}${(delta * 100).toFixed(1)}%`;
}

function fmtSignedNum(delta: number): string {
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toFixed(2)}`;
}

export function formatExpansionBalanceMarkdown(report: ExpansionBalanceReport): string {
  const lines: string[] = [];
  lines.push('# 灰潮（Ashtide）扩展卡 60Hz 确定性平衡评测报告');
  lines.push('');
  lines.push(
    `- **Mode**: \`${report.mode}\` | **Runs**: \`${report.runs}\` | **Max Tides**: \`${report.maxTides}\` | **Seed**: \`${report.baseSeed}\` | **Turret**: \`${report.turretFilter}\``,
  );
  lines.push(`- **Fingerprint Hash**: \`${report.fingerprintHash}\``);

  if (report.draft !== null) {
    const d = report.draft;
    lines.push('');
    lines.push(`## 1. 全 ${ALL_IMPLEMENTED_UPGRADE_CARDS.length} 卡自然三选一统计（Draft Mode）`);
    lines.push(
      `- 总对局: **${d.runs}** | 总胜率: **${fmtPct(d.overallWinRate)}** | 均潮数: **${d.avgTideReached.toFixed(2)}** | Draft Hash: \`${d.fingerprintHash}\``,
    );
    lines.push('');
    lines.push(
      '| 卡牌 ID | 名称 | 流派 | 适用局 | 出现局 | 出现次 | 选取局 | 抽取率 | 见选率 | 选后胜率 | 未选胜率 | 胜率净增 | 选后均潮 | 场均触发事件 |',
    );
    lines.push(
      '| :--- | :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    );
    for (let i = 0; i < d.cards.length; i += 1) {
      const c = d.cards[i]!;
      lines.push(
        `| \`${c.cardId}\` | ${c.name} | ${c.archetype} | ${c.eligibleRuns} | ${c.runsOffered} | ${c.timesOffered} | ${c.runsPicked} | ${fmtPct(c.offerRate)} | ${fmtPct(c.pickRateWhenOffered)} | ${fmtPct(c.winRateWhenPicked)} | ${fmtPct(c.winRateWhenNotPicked)} | ${fmtSignedPct(c.winRateLift)} | ${c.avgTideWhenPicked.toFixed(2)} | ${c.triggerEventsPerRun.toFixed(1)} |`,
      );
    }

    lines.push('');
    lines.push('### 炮型表现汇总');
    lines.push('| 炮型 | 对局数 | 胜率 | 均潮数 |');
    lines.push('| :--- | ---: | ---: | ---: |');
    for (let i = 0; i < d.byTurret.length; i += 1) {
      const t = d.byTurret[i]!;
      lines.push(
        `| \`${t.turretId}\` (${t.turretName}) | ${t.runs} | ${fmtPct(t.winRate)} | ${t.avgTide.toFixed(2)} |`,
      );
    }
  }

  if (report.solo !== null) {
    const s = report.solo;
    lines.push('');
    lines.push('## 2. 单卡消融对照（Solo Ablation Mode）');
    lines.push(
      `- 每适用炮型种子数: **${s.runsPerTurret}** | Max Tides: **${s.maxTides}** | Solo Hash: \`${s.fingerprintHash}\``,
    );
    lines.push('');
    lines.push(
      '| 卡牌 ID | 名称 | 适用炮数 | 对局数 | 裸装均潮 | 单卡均潮 | 均潮净增 | 裸装胜率 | 单卡胜率 | 胜率净增 | 场均触发事件 |',
    );
    lines.push(
      '| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    );
    for (let i = 0; i < s.cards.length; i += 1) {
      const c = s.cards[i]!;
      lines.push(
        `| \`${c.cardId}\` | ${c.name} | ${c.eligibleTurrets.length} | ${c.runs} | ${c.baselineAvgTide.toFixed(2)} | ${c.cardAvgTide.toFixed(2)} | ${fmtSignedNum(c.soloTideLift)} | ${fmtPct(c.baselineWinRate)} | ${fmtPct(c.cardWinRate)} | ${fmtSignedPct(c.soloWinLift)} | ${c.triggerEventsPerRun.toFixed(1)} |`,
      );
    }
  }

  if (report.synergy !== null) {
    const syn = report.synergy;
    lines.push('');
    lines.push('## 3. 扩展卡官方协同组合实测（Synergy Mode）');
    lines.push(
      `- 每推荐炮型种子数: **${syn.runsPerTurret}** | Max Tides: **${syn.maxTides}** | Synergy Hash: \`${syn.fingerprintHash}\``,
    );
    lines.push('');
    lines.push(
      '| 协同组合 | 推荐炮型 | 对局数 | 裸装均潮 | 协同均潮 | 均潮净增 | 裸装胜率 | 协同胜率 | 胜率净增 | 场均联动事件 |',
    );
    lines.push(
      '| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    );
    for (let i = 0; i < syn.presets.length; i += 1) {
      const p = syn.presets[i]!;
      lines.push(
        `| ${p.name} | ${p.turrets.join(', ')} | ${p.runs} | ${p.baselineAvgTide.toFixed(2)} | ${p.synergyAvgTide.toFixed(2)} | ${fmtSignedNum(p.tideLift)} | ${fmtPct(p.baselineWinRate)} | ${fmtPct(p.synergyWinRate)} | ${fmtSignedPct(p.winRateLift)} | ${p.avgSynergyEventsPerRun.toFixed(1)} |`,
      );
    }
  }

  lines.push('');
  lines.push('## 4. 自动健康度告警');
  if (report.alerts.length === 0) {
    lines.push('- 全部受测扩展卡均处于健康区间，零 `DEAD_CARD` / `AUTO_PICK` 告警。');
  } else {
    for (let i = 0; i < report.alerts.length; i += 1) {
      const a = report.alerts[i]!;
      lines.push(`- **[${a.kind}]** \`${a.cardId}\`（${a.cardName}）: ${a.reason}`);
    }
  }

  return lines.join('\n');
}

function parseIntArg(flagName: string, raw: string, min: number, max?: number): number {
  const trimmed = raw.trim();
  const value = Number(trimmed);
  if (
    trimmed.length === 0 ||
    !Number.isInteger(value) ||
    value < min ||
    (max !== undefined && value > max)
  ) {
    throw new Error(`Invalid ${flagName} value: "${raw}"`);
  }
  return value;
}

export function parseExpansionCliArgs(argv: readonly string[]): ExpansionEvalOptions {
  let mode: ExpansionEvalMode | undefined;
  let runs: number | undefined;
  let soloRunsPerTurret: number | undefined;
  let synergyRunsPerTurret: number | undefined;
  let maxTides: number | undefined;
  let seed: number | undefined;
  let turret: TurretId | 'all' | undefined;
  let json = false;

  const readFlagValue = (arg: string, prefix: string, indexRef: { i: number }): string => {
    if (arg.startsWith(`${prefix}=`)) {
      return arg.slice(prefix.length + 1);
    }
    const next = argv[indexRef.i + 1];
    if (next === undefined) {
      throw new Error(`Missing value for ${prefix}`);
    }
    indexRef.i += 1;
    return next;
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const idxRef = { i };

    if (arg === '--json') {
      json = true;
    } else if (arg === '--mode' || arg.startsWith('--mode=')) {
      const raw = readFlagValue(arg, '--mode', idxRef).trim();
      if (!isEvalMode(raw)) {
        throw new Error(
          `Invalid --mode value: "${raw}" (expected one of ${EXPANSION_EVAL_MODES.join(', ')})`,
        );
      }
      mode = raw;
    } else if (arg === '--runs' || arg.startsWith('--runs=')) {
      runs = parseIntArg('--runs', readFlagValue(arg, '--runs', idxRef), 1);
    } else if (arg === '--maxTides' || arg.startsWith('--maxTides=')) {
      maxTides = parseIntArg('--maxTides', readFlagValue(arg, '--maxTides', idxRef), 1, 100);
    } else if (arg === '--max-tides' || arg.startsWith('--max-tides=')) {
      maxTides = parseIntArg('--max-tides', readFlagValue(arg, '--max-tides', idxRef), 1, 100);
    } else if (arg === '--seed' || arg.startsWith('--seed=')) {
      const raw = readFlagValue(arg, '--seed', idxRef).trim();
      const value = Number(raw);
      if (raw.length === 0 || !Number.isFinite(value)) {
        throw new Error(`Invalid --seed value: "${raw}"`);
      }
      seed = normalizeSeed(value);
    } else if (arg === '--turret' || arg.startsWith('--turret=')) {
      const raw = readFlagValue(arg, '--turret', idxRef).trim();
      if (raw === 'all') {
        turret = 'all';
      } else if (isTurretId(raw)) {
        turret = raw;
      } else {
        throw new Error(
          `Invalid --turret value: "${raw}" (expected "all" or one of ${TURRET_IDS.join(', ')})`,
        );
      }
    } else if (
      arg === '--soloRunsPerTurret' ||
      arg.startsWith('--soloRunsPerTurret=')
    ) {
      soloRunsPerTurret = parseIntArg(
        '--soloRunsPerTurret',
        readFlagValue(arg, '--soloRunsPerTurret', idxRef),
        1,
      );
    } else if (
      arg === '--synergyRunsPerTurret' ||
      arg.startsWith('--synergyRunsPerTurret=')
    ) {
      synergyRunsPerTurret = parseIntArg(
        '--synergyRunsPerTurret',
        readFlagValue(arg, '--synergyRunsPerTurret', idxRef),
        1,
      );
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }

    i = idxRef.i;
  }

  return {
    ...(mode !== undefined ? { mode } : {}),
    ...(runs !== undefined ? { runs } : {}),
    ...(soloRunsPerTurret !== undefined ? { soloRunsPerTurret } : {}),
    ...(synergyRunsPerTurret !== undefined ? { synergyRunsPerTurret } : {}),
    ...(maxTides !== undefined ? { maxTides } : {}),
    ...(seed !== undefined ? { seed } : {}),
    ...(turret !== undefined ? { turret } : {}),
    ...(json ? { json: true } : {}),
  };
}

function runCli(): void {
  const options = parseExpansionCliArgs(getCliArgs());
  const report = runExpansionBalanceEval(options);
  if (options.json === true) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatExpansionBalanceMarkdown(report));
  }
}

if (isExecutedDirectly(import.meta.url)) {
  try {
    runCli();
  } catch (err: unknown) {
    console.error(err);
    setCliExitCode(1);
  }
}
