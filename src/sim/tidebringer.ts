import type { AnyUpgradeCardDef } from '../data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../data/tidebringers.ts';
import type {
  TidebringerDef,
  TidebringerPhaseDef,
  TidebringerRuleOverride,
  TidebringerSummonDef,
} from '../data/types.ts';
import { clampRangedReentryCooldown } from './ashlings.ts';
import { isExpansionCoolingRefundBlocked } from './cardsExpansion.ts';
import {
  ASHER_SEPARATION_RATIO,
  BOSS_ENGAGE_Y,
  BOSS_ENTRANCE_SPEED_MULT,
  BOSS_SURGE_SNARE_FLOOR_MULT,
  DEFAULT_TURRET_SPEC,
  FIXED_DT,
  MIN_BOSS_ENTRANCE_SPEED,
  MIN_MOVING_ASHER_SPEED,
  REDLINE_MAX_RATIO,
  REDLINE_MIN_RATIO,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TOP_ENGAGE_Y,
  clampThrottleTier,
  isBossPendingPhase1ArrivalSync,
  isInRedlineZone,
} from './constants.ts';
import {
  BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
  getBossEngageY,
  getTideHpScale,
  hasTidebringerRuleOverride,
  isBossEntering,
  makeSummonedAsherSpec,
  resolveTidebringerPhaseInterruptThresholdRatio,
  resolveTidebringerPhaseSummon,
  sanitizeFinite,
  spawnAsherFromSpec,
  updateTideProgress,
} from './tide.ts';
export { hasTidebringerRuleOverride };
import type { Asher, SimEvent, SimState, TurretState } from './types.ts';

export interface TidebringerSummonHelpers {
  readonly beginPlacementBatch?: (occupied: readonly Asher[], extraCapacity: number) => void;
  readonly recordPlacedAsher?: (occupiedIndex: number, asher: Asher) => void;
  readonly endPlacementBatch?: () => void;
  readonly findBestLateralX: (
    baseX: number,
    candY: number,
    radius: number,
    asherId: number,
    settled: readonly Asher[],
    world: SimState['world'],
  ) => number | null;
  readonly minClearanceToAshers: (
    x: number,
    y: number,
    radius: number,
    others: readonly Asher[],
    cutoff?: number,
  ) => number;
  readonly registerAuraEmitter?: (asher: Asher) => void;
  readonly onAsherRelocated?: () => void;
}

export interface TidebringerAbilityCallbacks {
  readonly applyTurretHeatFlare: (
    state: SimState,
    heatAdd: number,
    events: SimEvent[],
  ) => void;
  readonly applyRangedBarrageDamage: (
    state: SimState,
    source: Asher,
    rawDamage: number,
    events: SimEvent[],
    projectileCount?: number,
    cardPoolOverride?: readonly AnyUpgradeCardDef[],
  ) => void;
  readonly onBossShieldBroken?: (state: SimState, boss: Asher, events: SimEvent[]) => void;
  readonly summonHelpers: TidebringerSummonHelpers;
}

export interface TidebringerPhaseTransitionPending {
  readonly clampedHp: number;
  readonly def: TidebringerDef;
  readonly nextPhase: TidebringerPhaseDef;
}

export const DEFAULT_INTERRUPT_STAGGER_TICKS = 27;
export const BARRAGE_CORE_EXPOSED_HARDNESS = 0.12;
export const BARRAGE_CORE_EXPOSED_SHIELD_DR = 0.06;
export const BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO = 0.035;
export const IRONSPINE_P1_SHIELD_SHATTER_STAGGER_TICKS = 24;
export const IRONSPINE_P1_SHIELD_SHATTER_PUSHBACK_ROAD_UNITS = 20;
export const TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO = 0.1;
export const TETHER_BREAK_SHIELD_BACKFIRE_RATIO = 0.25;
export const TETHER_BREAK_STAGGER_TICKS = 18;
export const HEAT_FLARE_VENT_COOL_RATIO = 0.75;
export const HEAT_FLARE_VENT_MIN_COOL = 8;
export const HEAT_FLARE_CEASE_FIRE_TICKS = 7;
export const HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS = 78;
export const HEAT_FLARE_VENT_BACKWASH_SNARE_MULT = 0.58;
export const ASHENCROWN_P1_EXHAUSTED_ADVANCE_SPEED_ROAD = 16;
export const ASHENCROWN_HEAT_FLARE_VENT_BACKFIRE_RATIO = 0.08;
export const ASHENCROWN_HEAT_FLARE_VENT_PUSHBACK_ROAD_UNITS = 48;
export const ASHENCROWN_P2_ESCORT_KILL_BACKFIRE_RATIO = 0.12;
export const ASHENCROWN_P2_SWARM_ESCORT_KILL_BACKFIRE_RATIO = 0.05;
export const ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS = 60;
export const ASHENCROWN_P2_SWARM_SURGE_COUNT = 2;
export const ASHENCROWN_P2_SWARM_SURGE_FLANK_OFFSET = 92;
export const ASHENCROWN_P3_ESCORT_KILL_BACKFIRE_RATIO = 0.07;
export const ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO = 0.6;
export const ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO = 0.14;
export const ENDLESS_CHARGE_INTERRUPT_HP_CAP = 7200;
export const ENDLESS_CHARGE_INTERRUPT_DAMAGE_CAP = 400;

/**
 * [@tide-sys R46-2] Computes the effective charge-interrupt damage threshold for a Tidebringer.
 * For `tide <= 20`, preserves the exact un-capped `maxHp * ratio` contract (0 golden-hash drift).
 * For Endless tides (`tide > 20`), anchors `maxHp` at T20 Ashencrown's `7200` HP and caps the
 * telegraph threshold at `<= 400` so maxed T20-capped player DPS can still break T25/T35/T45+ Boss
 * telegraphs (including T35 Breachfang P3 `#90A` thermal-duel lunges).
 */
export function computeTidebringerChargeInterruptThreshold(
  maxHp: number,
  thresholdRatio: number,
  hasExplicitChargeInterrupt: boolean,
  tideNumber?: number,
): number {
  const safeMaxHp = sanitizeFinite(maxHp, 1, 1);
  const safeRatio = clamp(sanitizeFinite(thresholdRatio, 0.1, 0, 0.35), 0, 0.35);
  const isEndless =
    tideNumber !== undefined && Number.isFinite(tideNumber) && Math.trunc(tideNumber) > 20;
  const effectiveMaxHp = isEndless
    ? Math.min(safeMaxHp, ENDLESS_CHARGE_INTERRUPT_HP_CAP)
    : safeMaxHp;
  const raw = hasExplicitChargeInterrupt
    ? Math.max(1, Math.ceil(effectiveMaxHp * safeRatio - 1e-9))
    : Math.max(1, Math.round(effectiveMaxHp * safeRatio));
  return isEndless ? Math.min(raw, ENDLESS_CHARGE_INTERRUPT_DAMAGE_CAP) : raw;
}

const ASHENCROWN_P2_SWARM_SURGE_SUMMON: TidebringerSummonDef = {
  ashlingId: 'fissure-husk',
  onEnterCount: 0,
  periodicCount: ASHENCROWN_P2_SWARM_SURGE_COUNT,
  intervalSec: 11.5,
  maxTotalSummons: ASHENCROWN_P2_SWARM_SURGE_COUNT,
  flankOffset: ASHENCROWN_P2_SWARM_SURGE_FLANK_OFFSET,
};

const FIRE_COOLDOWN_EPS = 1e-9;

/**
 * [Commit #78C / R38-10 + Commit #79B / R39-F1 + R73-D1] Zero-GC pure SSOT predicate: true when
 * the player has deliberately ceased firing on a non-overheated barrel before `heat_flare`
 * detonates (recoil settled to <= 0 after at least 1 shot, including low-heat barrels that
 * passively cooled to `heat === 0` during the 0.9s telegraph, and either `fireCooldown` has
 * settled to <= eps or the player has held cease-fire for at least 7 ticks / ~117ms).
 */
export function isTurretHeatFlareVentReady(
  turret: Pick<
    TurretState,
    'overheated' | 'shotsFired' | 'heat' | 'recoil' | 'fireCooldown' | 'ceaseFireTicks'
  >,
): boolean {
  return (
    !turret.overheated &&
    Number.isFinite(turret.shotsFired) &&
    turret.shotsFired > 0 &&
    Number.isFinite(turret.heat) &&
    turret.heat >= 0 &&
    Number.isFinite(turret.recoil) &&
    turret.recoil <= 0 &&
    Number.isFinite(turret.fireCooldown) &&
    (turret.fireCooldown <= FIRE_COOLDOWN_EPS ||
      (turret.ceaseFireTicks !== undefined &&
        Number.isFinite(turret.ceaseFireTicks) &&
        turret.ceaseFireTicks >= HEAT_FLARE_CEASE_FIRE_TICKS))
  );
}

/**
 * [Commit #78C / R38-10] Instant barrel coolant vent awarded on a successful
 * `heat_flare` trigger-discipline vent-deflect (bypasses T20 P1 thermal_suppression).
 * T5/T15 (+16) -> 12; T20 P1 (+8) -> 8; non-finite or <= 0 -> 0.
 */
export function computeHeatFlareVentCoolAmount(turretHeatAdd: number): number {
  if (!Number.isFinite(turretHeatAdd) || turretHeatAdd <= 0) {
    return 0;
  }
  const safeAdd = Math.min(1_000_000, turretHeatAdd);
  return Math.max(HEAT_FLARE_VENT_MIN_COOL, Math.round(safeAdd * HEAT_FLARE_VENT_COOL_RATIO));
}

/**
 * [Commit #82A + Commit #83 / R42-F2 + Q-AUD-3] Zero-GC Coolant-Backwash Chill Pulse applied strictly
 * on a successful `heat_flare` cease-fire vent-deflect (`heatFlareVentDeflected === true`).
 * Slows living engageable (`y + radius > TOP_ENGAGE_Y`, not `offscreenStaged`, and not a same-tick
 * newborn split offspring in spawn grace) non-Boss ashers (78 ticks / 1.30s @ 0.58x raw speed,
 * naturally attenuated by `kbResist` in `engine.ts:computeEffectiveSnareMult`) via non-weakening
 * merge with any existing snare, while leaving all Bosses, dead ashers, offscreen-staged /
 * HUD-occluded ashers, same-tick newborn split offspring, and non-finite positions strictly untouched.
 */
export function applyHeatFlareVentBackwashSnare(
  ashers: readonly Asher[],
  currentTick?: number,
): number {
  const safeTick =
    currentTick !== undefined && Number.isFinite(currentTick) ? currentTick : undefined;
  let affected = 0;
  for (let i = 0; i < ashers.length; i += 1) {
    const other = ashers[i]!;
    const spawnTick = other.offspringSpawnTick;
    if (
      !Number.isFinite(other.hp) ||
      other.hp <= 0 ||
      other.isBoss ||
      other.tidebringerId !== undefined ||
      other.offscreenStaged === true ||
      !Number.isFinite(other.y) ||
      !Number.isFinite(other.radius) ||
      other.y + other.radius <= TOP_ENGAGE_Y ||
      (safeTick !== undefined &&
        spawnTick !== undefined &&
        Number.isFinite(spawnTick) &&
        spawnTick > 0 &&
        safeTick <= spawnTick)
    ) {
      continue;
    }
    const curTicks = Math.max(
      0,
      Math.trunc(sanitizeFinite(other.snareTicksLeft ?? 0, 0, 0, 1_000_000)),
    );
    const rawMult = other.snareSpeedMult;
    const curMult =
      curTicks > 0 && rawMult !== undefined && Number.isFinite(rawMult) && rawMult > 0
        ? clamp(sanitizeFinite(rawMult, 1, 0.01, 1), 0.01, 1)
        : 1;
    other.snareTicksLeft = Math.max(curTicks, HEAT_FLARE_VENT_BACKWASH_SNARE_TICKS);
    other.snareSpeedMult =
      curTicks > 0
        ? Math.min(curMult, HEAT_FLARE_VENT_BACKWASH_SNARE_MULT)
        : HEAT_FLARE_VENT_BACKWASH_SNARE_MULT;
    affected += 1;
  }
  return affected;
}

function syncTurretRedlineZoneAfterVent(state: SimState): void {
  const turret = state.turret;
  const tier = clampThrottleTier(turret.throttleTier);
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  const minRatio = clamp(
    sanitizeFinite(turret.redlineMinRatio, REDLINE_MIN_RATIO, 0, 1),
    0,
    1,
  );
  const maxRatio = clamp(
    sanitizeFinite(turret.redlineMaxRatio, REDLINE_MAX_RATIO, 0, 1),
    minRatio,
    1,
  );
  const suppressRedline =
    state.expansionMods?.hasFurnaceOverpressure === true &&
    (tier === 3 ||
      (state.expansionMods.furnaceOverpressureArmed === true &&
        (state.expansionMods.furnaceStacks ?? 0) > 0));
  turret.inRedlineZone =
    !suppressRedline &&
    isInRedlineZone(turret.heat, maxHeat, turret.overheated, minRatio, maxRatio);
}

function computeBossEffectiveSnareMult(
  asher: Pick<
    Asher,
    | 'snareTicksLeft'
    | 'snareSpeedMult'
    | 'quenchSlowTicksLeft'
    | 'quenchSlowSpeedMult'
    | 'slagBleedSlowTicksLeft'
    | 'slagBleedSlowSpeedMult'
    | 'barricadeSlowTicksLeft'
    | 'barricadeSlowSpeedMult'
    | 'filamentSlowTicksLeft'
    | 'filamentSlowSpeedMult'
    | 'hardness'
  >,
  kbResistRaw: number,
  applySurgeFloor = false,
): number {
  const kbResist = clamp(sanitizeFinite(kbResistRaw, 0, 0, 1), 0, 1);
  let mult = 1;
  const snareTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.snareTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  if (snareTicks > 0) {
    const rawSnareMult = clamp(
      sanitizeFinite(asher.snareSpeedMult ?? 1, 1, 0.01, 1),
      0.01,
      1,
    );
    mult = Math.min(mult, 1 - (1 - rawSnareMult) * (1 - 0.5 * kbResist));
  }
  const quenchTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.quenchSlowTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  if (quenchTicks > 0) {
    const rawQuenchMult = clamp(
      sanitizeFinite(asher.quenchSlowSpeedMult ?? 1, 1, 0.01, 1),
      0.01,
      1,
    );
    mult = Math.min(mult, 1 - (1 - rawQuenchMult) * (1 - 0.5 * kbResist));
  }
  const slagTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.slagBleedSlowTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  if (slagTicks > 0) {
    const rawSlagMult = clamp(
      sanitizeFinite(asher.slagBleedSlowSpeedMult ?? 1, 1, 0.01, 1),
      0.01,
      1,
    );
    const heavyResist = Math.max(
      kbResist,
      clamp(sanitizeFinite(asher.hardness ?? 0, 0, 0, 1), 0, 1) * 0.5,
    );
    mult = Math.min(mult, 1 - (1 - rawSlagMult) * (1 - 0.5 * heavyResist));
  }
  const barricadeTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.barricadeSlowTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  if (barricadeTicks > 0) {
    const rawBarMult = clamp(
      sanitizeFinite(asher.barricadeSlowSpeedMult ?? 1, 1, 0.01, 1),
      0.01,
      1,
    );
    const bossAdjusted = 1 - (1 - rawBarMult) * 0.5;
    mult = Math.min(mult, 1 - (1 - bossAdjusted) * (1 - 0.5 * kbResist));
  }
  const filamentTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.filamentSlowTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  if (filamentTicks > 0) {
    const rawFilMult = clamp(
      sanitizeFinite(asher.filamentSlowSpeedMult ?? 1, 1, 0.01, 1),
      0.01,
      1,
    );
    const bossAdjusted = 1 - (1 - rawFilMult) * 0.5;
    mult = Math.min(mult, 1 - (1 - bossAdjusted) * (1 - 0.5 * kbResist));
  }
  return applySurgeFloor ? Math.max(BOSS_SURGE_SNARE_FLOOR_MULT, mult) : mult;
}

function isBarrageCoreExposureBoss(asher: Pick<Asher, 'tidebringerId'>): boolean {
  return asher.tidebringerId === 'tidebringer-ashencrown';
}

function isBarrageBareCoreBackfireBoss(
  asher: Pick<Asher, 'tidebringerId' | 'formIndex'>,
): boolean {
  return (
    isBarrageCoreExposureBoss(asher) ||
    (asher.tidebringerId === 'tidebringer-veilcaster' &&
      (asher.formIndex === 2 || asher.formIndex === 3))
  );
}

/**
 * [Commit #77A / R37-2] Zero-GC pure SSOT predicate: true ONLY when a live, shielded
 * `tidebringer-ashencrown` Boss (`Number.isFinite(shield) && shield > 0`) is actively
 * charging `ranged_barrage` with its core shield defense exposed
 * (`hardness <= BARRAGE_CORE_EXPOSED_HARDNESS + 1e-6`). Matches
 * `AshtideScene.ts:isBossBarrageCoreExposed` — because Bosses have `armor: 0`, core
 * exposure (`BARRAGE_CORE_EXPOSED_SHIELD_DR = 0.06`) amplifies damage strictly while `shield > 0`.
 */
export function isTidebringerBarrageCoreExposed(
  asher: Pick<Asher, 'isBoss' | 'tidebringerId' | 'telegraphKind' | 'hardness' | 'hp' | 'shield'>,
): boolean {
  return (
    asher.isBoss &&
    Number.isFinite(asher.hp) &&
    asher.hp > 0 &&
    Number.isFinite(asher.shield) &&
    asher.shield > 0 &&
    isBarrageCoreExposureBoss(asher) &&
    asher.telegraphKind === 'ranged_barrage' &&
    Number.isFinite(asher.hardness) &&
    asher.hardness <= BARRAGE_CORE_EXPOSED_HARDNESS + 1e-6
  );
}

function applyBarrageCoreExposure(asher: Asher, phase: TidebringerPhaseDef): void {
  if (!isBarrageCoreExposureBoss(asher)) {
    return;
  }
  if (!Number.isFinite(asher.shield) || asher.shield <= 0) {
    restoreTidebringerPhaseDefenseStats(asher, phase);
    return;
  }
  const baseHardness = clamp(sanitizeFinite(phase.armorHardness, 0, 0, 1), 0, 1);
  const baseShieldDr = clamp(sanitizeFinite(phase.shieldDamageReduction, 0, 0, 0.95), 0, 0.95);
  const prevHardnessDelta = clamp(
    sanitizeFinite(asher.barrageCoreExposureHardnessDelta ?? 0, 0, 0, 1),
    0,
    1,
  );
  const prevShieldDrDelta = clamp(
    sanitizeFinite(asher.barrageCoreExposureShieldDrDelta ?? 0, 0, 0, 0.95),
    0,
    0.95,
  );
  const currentHardness = clamp(sanitizeFinite(asher.hardness, baseHardness, 0, 1), 0, 1);
  const exposedHardness = Math.min(currentHardness, BARRAGE_CORE_EXPOSED_HARDNESS);
  const addedHardnessDelta = Math.max(0, currentHardness - exposedHardness);
  const nextHardnessDelta = clamp(prevHardnessDelta + addedHardnessDelta, 0, baseHardness);

  const currentShieldDr = clamp(
    sanitizeFinite(asher.shieldDamageReduction ?? baseShieldDr, baseShieldDr, 0, 0.95),
    0,
    0.95,
  );
  const exposedShieldDr = Math.min(currentShieldDr, BARRAGE_CORE_EXPOSED_SHIELD_DR);
  const addedShieldDrDelta = Math.max(0, currentShieldDr - exposedShieldDr);
  const nextShieldDrDelta = clamp(prevShieldDrDelta + addedShieldDrDelta, 0, baseShieldDr);

  asher.baseHardness = baseHardness;
  asher.hardness = exposedHardness;
  asher.shieldDamageReduction = exposedShieldDr;
  asher.barrageCoreExposureHardnessDelta = nextHardnessDelta > 0 ? nextHardnessDelta : undefined;
  asher.barrageCoreExposureShieldDrDelta = nextShieldDrDelta > 0 ? nextShieldDrDelta : undefined;
}

function resolveTidebringerDef(id: Asher['tidebringerId']): TidebringerDef | undefined {
  return id !== undefined &&
    typeof id === 'string' &&
    Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, id)
    ? TIDEBRINGER_BY_ID[id]
    : undefined;
}

function restoreTidebringerPhaseDefenseStats(
  asher: Asher,
  phase?: TidebringerPhaseDef,
): void {
  if (!isBarrageCoreExposureBoss(asher) || asher.tidebringerId === undefined) {
    return;
  }
  const resolvedPhase =
    phase ?? resolveTidebringerDef(asher.tidebringerId)?.phases[Math.max(0, asher.formIndex - 1)];
  if (resolvedPhase === undefined) {
    return;
  }
  const baseHardness = clamp(sanitizeFinite(resolvedPhase.armorHardness, 0, 0, 1), 0, 1);
  const baseShieldDr = clamp(
    sanitizeFinite(resolvedPhase.shieldDamageReduction, 0, 0, 0.95),
    0,
    0.95,
  );
  const recordedHardnessDelta = clamp(
    sanitizeFinite(asher.barrageCoreExposureHardnessDelta ?? 0, 0, 0, 1),
    0,
    1,
  );
  const recordedShieldDrDelta = clamp(
    sanitizeFinite(asher.barrageCoreExposureShieldDrDelta ?? 0, 0, 0, 0.95),
    0,
    0.95,
  );
  asher.barrageCoreExposureHardnessDelta = undefined;
  asher.barrageCoreExposureShieldDrDelta = undefined;

  if (recordedHardnessDelta > 0 || recordedShieldDrDelta > 0) {
    const currentHardness = clamp(sanitizeFinite(asher.hardness, baseHardness, 0, 1), 0, 1);
    const rawRestoredHardness = clamp(currentHardness + recordedHardnessDelta, 0, baseHardness);
    asher.hardness =
      Math.abs(rawRestoredHardness - baseHardness) <= 1e-12 ? baseHardness : rawRestoredHardness;
    asher.baseHardness = baseHardness;

    const currentShieldDr = clamp(
      sanitizeFinite(asher.shieldDamageReduction ?? baseShieldDr, baseShieldDr, 0, 0.95),
      0,
      0.95,
    );
    const rawRestoredShieldDr = clamp(currentShieldDr + recordedShieldDrDelta, 0, baseShieldDr);
    asher.shieldDamageReduction =
      Math.abs(rawRestoredShieldDr - baseShieldDr) <= 1e-12 ? baseShieldDr : rawRestoredShieldDr;
    return;
  }

  // Backward-compatible guard for synthetic fixtures that stamp exposed core stats directly
  // without stepping through applyBarrageCoreExposure.
  const exposedHardnessCap = Math.min(baseHardness, BARRAGE_CORE_EXPOSED_HARDNESS);
  const exposedShieldDrCap = Math.min(baseShieldDr, BARRAGE_CORE_EXPOSED_SHIELD_DR);
  const matchesManualCoreExposure =
    baseHardness > exposedHardnessCap + 1e-6 &&
    baseShieldDr > exposedShieldDrCap + 1e-6 &&
    Number.isFinite(asher.hardness) &&
    Math.abs(asher.hardness - exposedHardnessCap) <= 1e-6 &&
    asher.shieldDamageReduction !== undefined &&
    Number.isFinite(asher.shieldDamageReduction) &&
    Math.abs(asher.shieldDamageReduction - exposedShieldDrCap) <= 1e-6;
  if (matchesManualCoreExposure) {
    asher.hardness = baseHardness;
    asher.baseHardness = baseHardness;
    asher.shieldDamageReduction = baseShieldDr;
  }
}

// Pop-clearing retains V8's PACKED_ELEMENTS FixedArray capacity across ticks while
// releasing every element reference immediately (avoids EmptyFixedArray reallocs on push).
function clearScratchArray<T>(arr: T[]): void {
  while (arr.length > 0) {
    arr.pop();
  }
}

const tidebringerScratch: Asher[] = [];
const tetherEscortScratch: Asher[] = [];
const summonOffsetsScratch: number[] = [];
const summonOccupiedScratch: Asher[] = [];
const summonCandidateRowsScratch: number[] = [];
const recoilOverlappedScratch: Asher[] = [];

function compareAshersById(a: Asher, b: Asher): number {
  return a.id - b.id;
}

function pushUniqueRow(rows: number[], rowY: number): void {
  for (let i = 0; i < rows.length; i += 1) {
    if (Math.abs(rows[i]! - rowY) <= 1e-6) {
      return;
    }
  }
  rows.push(rowY);
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function clampRoadX(x: number, radius: number, roadLeft: number, roadRight: number): number {
  const minX = roadLeft + radius;
  const maxX = roadRight - radius;
  if (minX > maxX) {
    return (roadLeft + roadRight) / 2;
  }
  return clamp(x, minX, maxX);
}

/** Returns true when `asher` is a climax-tier Tidebringer (e.g., Tide 20 Ashencrown). */
export function isClimaxTidebringer(asher: Pick<Asher, 'isBoss' | 'tidebringerId'>): boolean {
  if (!asher.isBoss || asher.tidebringerId === undefined) {
    return false;
  }
  return resolveTidebringerDef(asher.tidebringerId)?.deathTier === 'climax';
}

/**
 * Zero-allocation resolver for the currently active Tidebringer global rule override over an asher list.
 * Active strictly while the owning Tidebringer is alive and has completed entrance (`!isBossEntering`).
 * Automatically switches on phase transitions and clears immediately on Boss death or run reset.
 */
export function getActiveTidebringerRuleOverrideFromAshers(
  ashers: readonly Asher[],
): TidebringerRuleOverride | null {
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (
      !a.isBoss ||
      !(a.hp > 0) ||
      a.tidebringerId === undefined ||
      isBossEntering(a) ||
      isBossPendingPhase1ArrivalSync(a)
    ) {
      continue;
    }
    const def = resolveTidebringerDef(a.tidebringerId);
    const phase = def?.phases[a.formIndex - 1];
    if (phase?.ruleOverride !== undefined) {
      return phase.ruleOverride;
    }
  }
  return null;
}

/**
 * Zero-allocation resolver for the currently active Tidebringer global rule override.
 */
export function getActiveTidebringerRuleOverride(
  state: Pick<SimState, 'ashers'>,
): TidebringerRuleOverride | null {
  return getActiveTidebringerRuleOverrideFromAshers(state.ashers);
}

export function countLiveShieldTethers(
  state: Pick<SimState, 'ashers'>,
  boss: Pick<Asher, 'id' | 'shieldTetherMaxLinks'>,
): number {
  const maxLinks = Math.max(
    0,
    Math.trunc(sanitizeFinite(boss.shieldTetherMaxLinks ?? 0, 0, 0, 16)),
  );
  if (maxLinks <= 0) {
    return 0;
  }
  let count = 0;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (
      !a.isBoss &&
      a.hp > 0 &&
      a.summonerBossId === boss.id &&
      a.y + a.radius > TOP_ENGAGE_Y
    ) {
      count += 1;
      if (count >= maxLinks) {
        return maxLinks;
      }
    }
  }
  return count;
}

export function computeShieldTetherReduction(
  state: Pick<SimState, 'ashers'>,
  boss: Pick<
    Asher,
    | 'id'
    | 'isBoss'
    | 'entranceComplete'
    | 'y'
    | 'phaseTransitionTicks'
    | 'shieldTetherReduction'
    | 'shieldTetherMaxLinks'
    | 'activeTetherCount'
  > &
    Partial<Pick<Asher, 'tidebringerId' | 'formIndex' | 'radius'>>,
): number {
  if (
    !boss.isBoss ||
    isBossEntering(boss) ||
    isBossPendingPhase1ArrivalSync(boss) ||
    (boss.phaseTransitionTicks ?? 0) > 0
  ) {
    return 0;
  }
  const tetherDr = clamp(
    sanitizeFinite(boss.shieldTetherReduction ?? 0, 0, 0, 0.75),
    0,
    0.75,
  );
  if (tetherDr <= 0) {
    return 0;
  }
  const maxLinks = Math.max(
    0,
    Math.trunc(sanitizeFinite(boss.shieldTetherMaxLinks ?? 0, 0, 0, 16)),
  );
  if (maxLinks <= 0) {
    return 0;
  }
  if (boss.activeTetherCount !== undefined && Number.isFinite(boss.activeTetherCount)) {
    return Math.trunc(boss.activeTetherCount) > 0 ? tetherDr : 0;
  }
  return countLiveShieldTethers(state, boss) > 0 ? tetherDr : 0;
}

function wasEscortKilledByPlayerThisTick(
  events: readonly SimEvent[],
  tick: number,
  escortId: number | undefined,
): boolean {
  if (escortId === undefined) {
    return false;
  }
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i]!;
    if (ev.type === 'kill' && ev.targetId === escortId && ev.tick === tick) {
      return true;
    }
  }
  return false;
}

export function notifySummonedEscortKilled(
  state: SimState,
  deadEscort: Pick<Asher, 'isBoss' | 'summonerBossId'> & Partial<Pick<Asher, 'id' | 'kind'>>,
  events: SimEvent[],
  onBossShieldBroken?: (state: SimState, boss: Asher, events: SimEvent[]) => void,
): void {
  if (deadEscort.isBoss || deadEscort.summonerBossId === undefined) {
    return;
  }
  const summonerId = deadEscort.summonerBossId;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const boss = ashers[i]!;
    if (boss.id !== summonerId) {
      continue;
    }
    if (!boss.isBoss || !(boss.hp > 0)) {
      return;
    }
    const prevCount = Math.max(
      0,
      Math.trunc(sanitizeFinite(boss.activeTetherCount ?? 0, 0, 0, 16)),
    );
    const tetherDr = clamp(
      sanitizeFinite(boss.shieldTetherReduction ?? 0, 0, 0, 0.75),
      0,
      0.75,
    );
    const nextCount = tetherDr > 0 ? countLiveShieldTethers(state, boss) : 0;
    boss.activeTetherCount = nextCount;
    const isPlayerTetherCounterplay =
      tetherDr > 0 &&
      !isBossEntering(boss) &&
      !isBossPendingPhase1ArrivalSync(boss) &&
      (boss.phaseTransitionTicks ?? 0) <= 0 &&
      wasEscortKilledByPlayerThisTick(events, state.tick, deadEscort.id);

    if (prevCount > nextCount && nextCount > 0) {
      let shieldBrokenByBackfire = false;
      if (
        isPlayerTetherCounterplay &&
        Number.isFinite(boss.shield) &&
        boss.shield > 0 &&
        Number.isFinite(boss.maxShield) &&
        boss.maxShield > 0
      ) {
        const singleBackfire = Math.round(
          sanitizeFinite(boss.maxShield, 0, 0, 1_000_000_000) *
            TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO,
        );
        if (singleBackfire > 0) {
          const shieldBeforeBackfire = boss.shield;
          boss.shield = Math.max(
            0,
            shieldBeforeBackfire - Math.min(shieldBeforeBackfire, singleBackfire),
          );
          shieldBrokenByBackfire = shieldBeforeBackfire > 0 && boss.shield <= 0;
        }
      }
      if (shieldBrokenByBackfire) {
        if (boss.telegraphKind === 'ranged_barrage') {
          restoreTidebringerPhaseDefenseStats(boss);
        }
        onBossShieldBroken?.(state, boss, events);
      }
      return;
    }

    if (prevCount > 0 && nextCount === 0 && tetherDr > 0) {
      let actualBackfire = 0;
      let shieldBrokenByBackfire = false;
      if (isPlayerTetherCounterplay) {
        if (
          Number.isFinite(boss.shield) &&
          boss.shield > 0 &&
          Number.isFinite(boss.maxShield) &&
          boss.maxShield > 0
        ) {
          const breakBackfire = Math.round(
            sanitizeFinite(boss.maxShield, 0, 0, 1_000_000_000) *
              TETHER_BREAK_SHIELD_BACKFIRE_RATIO,
          );
          if (breakBackfire > 0) {
            const shieldBeforeBackfire = boss.shield;
            boss.shield = Math.max(0, shieldBeforeBackfire - breakBackfire);
            actualBackfire = Math.round(Math.max(0, shieldBeforeBackfire - boss.shield));
            shieldBrokenByBackfire = shieldBeforeBackfire > 0 && boss.shield <= 0;
          }
        }
        const prevStagger = Math.max(
          0,
          Math.trunc(sanitizeFinite(boss.chargeInterruptStaggerTicks ?? 0, 0, 0, 1_000_000)),
        );
        boss.chargeInterruptStaggerTicks = Math.max(prevStagger, TETHER_BREAK_STAGGER_TICKS);
        const wasActiveTelegraphOrSurge =
          (boss.telegraphKind ?? null) !== null ||
          (boss.telegraphTicksLeft ?? 0) > 0 ||
          (boss.surgeTicksLeft ?? 0) > 0;
        const wasBarrageTelegraph = boss.telegraphKind === 'ranged_barrage';
        boss.telegraphKind = null;
        boss.telegraphTicksLeft = 0;
        boss.telegraphTotalTicks = 0;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        boss.surgeTicksLeft = 0;
        if (wasBarrageTelegraph) {
          restoreTidebringerPhaseDefenseStats(boss);
        }
        if (wasActiveTelegraphOrSurge) {
          boss.vx = 0;
          boss.vy = 0;
          const bossDef = resolveTidebringerDef(boss.tidebringerId);
          const bossPhase = bossDef?.phases[Math.max(0, (boss.formIndex ?? 1) - 1)];
          if (bossPhase !== undefined) {
            boss.kbResist = clamp(sanitizeFinite(bossPhase.knockbackResist, 0, 0, 1), 0, 1);
            const pressure = bossPhase.pressure;
            if (
              pressure !== undefined &&
              'intervalSec' in pressure &&
              Number.isFinite(pressure.intervalSec) &&
              pressure.intervalSec > 0
            ) {
              boss.pressureCooldownTicks = Math.max(
                1,
                Math.round(pressure.intervalSec * TICK_RATE),
              );
            }
          }
        }
      }
      events.push({
        type: 'boss_ability',
        tick: state.tick,
        targetId: boss.id,
        kind: boss.kind,
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: boss.x,
        y: boss.y,
        value: 0,
        ...(actualBackfire > 0 ? { backfireShieldDamage: actualBackfire } : {}),
        counterplayBreak: isPlayerTetherCounterplay,
      });
      if (shieldBrokenByBackfire) {
        onBossShieldBroken?.(state, boss, events);
      }
    } else if (
      tetherDr <= 0 &&
      isBarrageCoreExposureBoss(boss) &&
      (boss.formIndex === 2 || boss.formIndex === 3) &&
      !isBossEntering(boss) &&
      !isBossPendingPhase1ArrivalSync(boss) &&
      (boss.phaseTransitionTicks ?? 0) <= 0 &&
      Number.isFinite(boss.maxHp) &&
      boss.maxHp > 0 &&
      wasEscortKilledByPlayerThisTick(events, state.tick, deadEscort.id)
    ) {
      const safeMaxHp = sanitizeFinite(boss.maxHp, 1, 1);
      const escortBacklashRatio =
        boss.formIndex === 2
          ? deadEscort.kind === 'fissure-husk'
            ? ASHENCROWN_P2_SWARM_ESCORT_KILL_BACKFIRE_RATIO
            : ASHENCROWN_P2_ESCORT_KILL_BACKFIRE_RATIO
          : ASHENCROWN_P3_ESCORT_KILL_BACKFIRE_RATIO;
      let backlashBudget = Math.round(safeMaxHp * escortBacklashRatio);
      let actualShieldDrain = 0;
      let actualHpDrain = 0;
      let shieldBrokenByBacklash = false;
      if (backlashBudget > 0 && Number.isFinite(boss.shield) && boss.shield > 0) {
        const shieldBefore = boss.shield;
        const shieldDrain = Math.min(shieldBefore, backlashBudget);
        boss.shield = Math.max(0, shieldBefore - shieldDrain);
        actualShieldDrain = Math.max(0, shieldBefore - boss.shield);
        backlashBudget -= actualShieldDrain;
        shieldBrokenByBacklash = shieldBefore > 0 && boss.shield <= 0;
      }
      if (backlashBudget > 0 && Number.isFinite(boss.hp)) {
        const bossDef = resolveTidebringerDef(boss.tidebringerId);
        const nextPhase =
          bossDef !== undefined && boss.formIndex === 2 ? bossDef.phases[2] : undefined;
        const minHpFloor =
          nextPhase !== undefined
            ? Math.max(
                1,
                Math.ceil(
                  safeMaxHp * clamp(sanitizeFinite(nextPhase.hpThresholdRatio, 0, 0, 1), 0, 1),
                ) + 1,
              )
            : 1;
        if (boss.hp > minHpFloor) {
          const hpBefore = boss.hp;
          boss.hp = Math.max(minHpFloor, hpBefore - backlashBudget);
          actualHpDrain = Math.max(0, hpBefore - boss.hp);
        }
      }
      if (actualShieldDrain + actualHpDrain > 0) {
        boss.hitFlashMs = Math.max(sanitizeFinite(boss.hitFlashMs, 0, 0, 1000), 90);
      }
      if (shieldBrokenByBacklash) {
        if (boss.telegraphKind === 'ranged_barrage') {
          restoreTidebringerPhaseDefenseStats(boss);
        }
        onBossShieldBroken?.(state, boss, events);
      }
    }
    return;
  }
}

export function notifyTidebringerKilled(state: SimState, deadBoss: Asher): void {
  if (!deadBoss.isBoss) {
    return;
  }
  const wasBarrageTelegraph = deadBoss.telegraphKind === 'ranged_barrage';
  deadBoss.telegraphKind = null;
  deadBoss.telegraphTicksLeft = 0;
  deadBoss.telegraphTotalTicks = 0;
  deadBoss.telegraphDamageTaken = 0;
  deadBoss.telegraphShieldDamageTaken = 0;
  deadBoss.chargeInterruptStaggerTicks = 0;
  deadBoss.surgeTicksLeft = 0;
  deadBoss.summonCooldownTicks = 0;
  deadBoss.activeTetherCount = 0;
  if (wasBarrageTelegraph) {
    restoreTidebringerPhaseDefenseStats(deadBoss);
  }
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const other = ashers[i]!;
    if (!other.isBoss && other.summonerBossId === deadBoss.id) {
      other.summonerBossId = undefined;
    }
  }
}

export function spawnTidebringerSummons(
  state: SimState,
  boss: Asher,
  summon: TidebringerSummonDef,
  requestedCount: number,
  events: SimEvent[],
  helpers: TidebringerSummonHelpers,
): number {
  const alreadySummoned = Math.max(
    0,
    Math.trunc(sanitizeFinite(boss.summonedInPhaseCount ?? 0, 0, 0, 10_000)),
  );
  const maxCap = Math.max(
    0,
    Math.trunc(sanitizeFinite(summon.maxTotalSummons, 0, 0, 10_000)),
  );
  const remaining = Math.max(0, maxCap - alreadySummoned);
  const safeRequested = Math.trunc(sanitizeFinite(requestedCount, 0, 0, 10_000));
  const count = Math.min(safeRequested, remaining);
  if (count <= 0) {
    return 0;
  }

  const escortSpec = makeSummonedAsherSpec(summon.ashlingId, getTideHpScale(state.tide));
  const flank = sanitizeFinite(summon.flankOffset, 65, 0, 220);
  // [Commit #89K / R60-C3-1] Keep summoned escort top edges >= 12px below Boss HP bar (108 -> 120)
  // and Law Badge (130 -> 142) to clear overhead escort bars with 0 golden-hash drift.
  const hudBottom = hasTidebringerRuleOverride(boss) ? 140 : 118;
  const minY = Math.max(TOP_ENGAGE_Y, hudBottom) + escortSpec.radius + 2;
  const baseMaxY = Math.max(minY, state.world.defenseLineY - Math.max(escortSpec.radius + 8, 72));
  // [R52-BUG-2] Never spawn ranged escorts (stopRange > 0, e.g. ember-spitter at stopY=325)
  // past their own stopY: prevents both forward Boss-prow meatshield drops and tight rear-of-Boss
  // stationary V-pinch deadlocks when the Boss is parked below the escort's firing line.
  const escortStopRange = sanitizeFinite(escortSpec.stopRange ?? 0, 0, 0, state.world.defenseLineY);
  const maxY =
    escortStopRange > 0
      ? Math.max(minY, Math.min(baseMaxY, state.world.defenseLineY - escortStopRange))
      : baseMaxY;

  clearScratchArray(summonOffsetsScratch);
  clearScratchArray(summonOccupiedScratch);
  clearScratchArray(summonCandidateRowsScratch);

  const maxTetherLinks = Math.max(
    0,
    Math.trunc(sanitizeFinite(boss.shieldTetherMaxLinks ?? 0, 0, 0, 16)),
  );
  const bossClearDist = (boss.radius + escortSpec.radius) * 0.95;

  try {
    if (count === 1) {
      // [R22-1][R52-BUG-2] Honor flankOffset for Phase 2/3, tethered, and periodic Phase 1 single-escort summons
      // (alternating left/right flanks, flipping to the open road side when Boss hugs a guardrail) so escorts
      // clear Boss prow, Interrupt Arc, molten pincer fangs & x=270 firing axis, while preserving the initial
      // Phase 1 non-tethered entrance summon (alreadySummoned === 0, e.g. T20 P1 ember-spitter) at dx=0 for
      // golden-hash & anti-stall parity.
      if (flank > 0 && ((boss.formIndex ?? 1) >= 2 || maxTetherLinks > 0 || alreadySummoned > 0)) {
        const preferredDx = (alreadySummoned & 1) === 0 ? -flank : flank;
        const preferredX = clampRoadX(
          boss.x + preferredDx,
          escortSpec.radius,
          state.world.roadLeft,
          state.world.roadRight,
        );
        const oppositeX = clampRoadX(
          boss.x - preferredDx,
          escortSpec.radius,
          state.world.roadLeft,
          state.world.roadRight,
        );
        const minFlankClear = boss.radius + escortSpec.radius;
        const chosenDx =
          Math.abs(preferredX - boss.x) < minFlankClear &&
          Math.abs(oppositeX - boss.x) > Math.abs(preferredX - boss.x)
            ? -preferredDx
            : preferredDx;
        summonOffsetsScratch.push(chosenDx);
      } else {
        summonOffsetsScratch.push(0);
      }
    } else if (count === 2) {
      // [R23-2] When Boss hugs a guardrail so one flank would clamp inside Boss radius + escort radius
      // (dropping the escort forward onto Boss molten fangs / Interrupt Arc), redirect both escorts
      // cleanly to staggered open-side flanks while leaving centered Bosses strictly symmetric (-flank, +flank).
      if (flank > 0) {
        const leftX = clampRoadX(
          boss.x - flank,
          escortSpec.radius,
          state.world.roadLeft,
          state.world.roadRight,
        );
        const rightX = clampRoadX(
          boss.x + flank,
          escortSpec.radius,
          state.world.roadLeft,
          state.world.roadRight,
        );
        const minFlankClear = boss.radius + escortSpec.radius;
        const leftClear = Math.abs(leftX - boss.x) >= minFlankClear;
        const rightClear = Math.abs(rightX - boss.x) >= minFlankClear;
        if (!leftClear && rightClear) {
          summonOffsetsScratch.push(flank, flank + escortSpec.radius * 2 + 8);
        } else if (!rightClear && leftClear) {
          summonOffsetsScratch.push(-flank, -(flank + escortSpec.radius * 2 + 8));
        } else {
          summonOffsetsScratch.push(-flank, flank);
        }
      } else {
        summonOffsetsScratch.push(-flank, flank);
      }
    } else {
      // [R29-S3] Redirect guardrail-hugging count >= 3 summons onto staggered open-side flanks
      // while preserving centered symmetric spread (-flank..+flank) for Ironspine P2 parity.
      const leftX = clampRoadX(
        boss.x - flank,
        escortSpec.radius,
        state.world.roadLeft,
        state.world.roadRight,
      );
      const rightX = clampRoadX(
        boss.x + flank,
        escortSpec.radius,
        state.world.roadLeft,
        state.world.roadRight,
      );
      const minFlankClear = boss.radius + escortSpec.radius;
      const leftClear = Math.abs(leftX - boss.x) >= minFlankClear;
      const rightClear = Math.abs(rightX - boss.x) >= minFlankClear;
      const step = escortSpec.radius * 2 + 8;
      if (!leftClear && rightClear) {
        for (let i = 0; i < count; i += 1) {
          summonOffsetsScratch.push(flank + i * step);
        }
      } else if (!rightClear && leftClear) {
        for (let i = 0; i < count; i += 1) {
          summonOffsetsScratch.push(-(flank + i * step));
        }
      } else {
        for (let i = 0; i < count; i += 1) {
          summonOffsetsScratch.push(-flank + (2 * flank * i) / (count - 1));
        }
      }
    }

    for (let i = 0; i < state.ashers.length; i += 1) {
      const existing = state.ashers[i]!;
      if (existing.hp > 0) {
        summonOccupiedScratch.push(existing);
      }
    }

    helpers.beginPlacementBatch?.(summonOccupiedScratch, count);

    const minX = state.world.roadLeft + escortSpec.radius;
    const maxX = state.world.roadRight - escortSpec.radius;
    let liveTetherLinks = maxTetherLinks > 0 ? countLiveShieldTethers(state, boss) : 0;

    for (let i = 0; i < summonOffsetsScratch.length; i += 1) {
      const dx = summonOffsetsScratch[i]!;
      const desiredX = clampRoadX(
        boss.x + dx,
        escortSpec.radius,
        state.world.roadLeft,
        state.world.roadRight,
      );
      const needsForwardOffset = Math.abs(desiredX - boss.x) < boss.radius + escortSpec.radius;
      const forwardY = boss.y + boss.radius + escortSpec.radius + 4;
      const rawRearY = boss.y - boss.radius - escortSpec.radius - 4;
      const rearRowSafe = rawRearY >= minY;
      const rearY = clamp(rawRearY, minY, maxY);
      const primaryY = needsForwardOffset
        ? forwardY <= maxY
          ? clamp(forwardY, minY, maxY)
          : rearRowSafe
            ? rearY
            : clamp(boss.y + 18, minY, maxY)
        : clamp(boss.y + 6, minY, maxY);

      clearScratchArray(summonCandidateRowsScratch);
      pushUniqueRow(summonCandidateRowsScratch, primaryY);
      if (rearRowSafe) {
        pushUniqueRow(summonCandidateRowsScratch, rearY);
      } else {
        pushUniqueRow(summonCandidateRowsScratch, clamp(boss.y + 18, minY, maxY));
        pushUniqueRow(summonCandidateRowsScratch, clamp(boss.y + 34, minY, maxY));
      }
      pushUniqueRow(summonCandidateRowsScratch, clamp(boss.y + 6, minY, maxY));
      pushUniqueRow(summonCandidateRowsScratch, clamp(boss.y - 12, minY, maxY));
      pushUniqueRow(
        summonCandidateRowsScratch,
        clamp(boss.y + boss.radius + escortSpec.radius + 24, minY, maxY),
      );
      const rawRearY24 = boss.y - boss.radius - escortSpec.radius - 24;
      if (rawRearY24 >= minY) {
        pushUniqueRow(summonCandidateRowsScratch, clamp(rawRearY24, minY, maxY));
      }
      pushUniqueRow(
        summonCandidateRowsScratch,
        clamp(boss.y + boss.radius + escortSpec.radius + 56, minY, maxY),
      );
      const rawRearY56 = boss.y - boss.radius - escortSpec.radius - 56;
      if (rawRearY56 >= minY) {
        pushUniqueRow(summonCandidateRowsScratch, clamp(rawRearY56, minY, maxY));
      }
      if (escortStopRange > 0 && maxY < boss.y) {
        const stepY = escortSpec.radius * 2 + 4;
        pushUniqueRow(summonCandidateRowsScratch, clamp(maxY - stepY, minY, maxY));
        pushUniqueRow(summonCandidateRowsScratch, clamp(maxY - stepY * 2, minY, maxY));
        pushUniqueRow(summonCandidateRowsScratch, clamp(maxY - stepY * 3, minY, maxY));
      }

      let spawnX = desiredX;
      let spawnY = primaryY;
      let placed = false;
      for (let rIdx = 0; rIdx < summonCandidateRowsScratch.length; rIdx += 1) {
        const rowY = summonCandidateRowsScratch[rIdx]!;
        const clearX = helpers.findBestLateralX(
          desiredX,
          rowY,
          escortSpec.radius,
          boss.id + i + 1,
          summonOccupiedScratch,
          state.world,
        );
        if (clearX !== null) {
          spawnX = clearX;
          spawnY = rowY;
          placed = true;
          break;
        }
      }

      if (!placed) {
        let bestClearMargin = Number.NEGATIVE_INFINITY;
        let bestClearX = spawnX;
        let bestClearY = spawnY;
        let hasClearCandidate = false;
        let bestAnyMargin = Number.NEGATIVE_INFINITY;
        let bestAnyX = spawnX;
        let bestAnyY = spawnY;
        for (let rIdx = 0; rIdx < summonCandidateRowsScratch.length; rIdx += 1) {
          const rowY = summonCandidateRowsScratch[rIdx]!;
          for (let step = 0; step <= 12; step += 1) {
            const cx = minX + ((maxX - minX) * step) / 12;
            const isBossClear = Math.hypot(cx - boss.x, rowY - boss.y) >= bossClearDist;
            if (!isBossClear && hasClearCandidate) {
              continue;
            }
            const cutoff = isBossClear ? bestClearMargin : bestAnyMargin;
            const margin = helpers.minClearanceToAshers(
              cx,
              rowY,
              escortSpec.radius,
              summonOccupiedScratch,
              cutoff,
            );
            if (margin > bestAnyMargin) {
              bestAnyMargin = margin;
              bestAnyX = cx;
              bestAnyY = rowY;
            }
            if (isBossClear && margin > bestClearMargin) {
              bestClearMargin = margin;
              bestClearX = cx;
              bestClearY = rowY;
              hasClearCandidate = true;
            }
          }
        }
        if (hasClearCandidate) {
          spawnX = bestClearX;
          spawnY = bestClearY;
        } else {
          spawnX = bestAnyX;
          spawnY = bestAnyY;
        }
      }

      const spawned = spawnAsherFromSpec(state, escortSpec, spawnX, events, spawnY);
      if (maxTetherLinks > 0) {
        if (liveTetherLinks < maxTetherLinks) {
          spawned.summonerBossId = boss.id;
          liveTetherLinks += 1;
        }
      } else {
        spawned.summonerBossId = boss.id;
      }
      const occupiedIdx = summonOccupiedScratch.length;
      summonOccupiedScratch.push(spawned);
      helpers.recordPlacedAsher?.(occupiedIdx, spawned);
      helpers.registerAuraEmitter?.(spawned);
    }
  } finally {
    helpers.endPlacementBatch?.();
    clearScratchArray(summonOffsetsScratch);
    clearScratchArray(summonOccupiedScratch);
    clearScratchArray(summonCandidateRowsScratch);
  }

  boss.summonedInPhaseCount = alreadySummoned + count;
  let newlyTetheredCount = 0;
  if ((boss.shieldTetherReduction ?? 0) > 0) {
    const prevTetherCount = Math.max(
      0,
      Math.trunc(sanitizeFinite(boss.activeTetherCount ?? 0, 0, 0, 16)),
    );
    const nextTetherCount = countLiveShieldTethers(state, boss);
    boss.activeTetherCount = nextTetherCount;
    if (prevTetherCount === 0 && nextTetherCount > 0) {
      newlyTetheredCount = nextTetherCount;
    }
  }
  state.tideState.totalToSpawn += count;
  state.tideState.spawnedCount += count;
  updateTideProgress(state);

  events.push({
    type: 'boss_ability',
    tick: state.tick,
    targetId: boss.id,
    kind: boss.kind,
    abilityKind: 'summon',
    phase: 'trigger',
    x: boss.x,
    y: boss.y,
    value: count,
  });

  if (newlyTetheredCount > 0) {
    events.push({
      type: 'boss_ability',
      tick: state.tick,
      targetId: boss.id,
      kind: boss.kind,
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: boss.x,
      y: boss.y,
      value: newlyTetheredCount,
    });
  }

  return count;
}

export function isTidebringerAtPhaseGateFloor(
  asher: Pick<Asher, 'tidebringerId' | 'formIndex' | 'maxHp' | 'hp' | 'shield'>,
): boolean {
  if (asher.shield > 0 || asher.tidebringerId === undefined) {
    return false;
  }
  const def = resolveTidebringerDef(asher.tidebringerId);
  if (def !== undefined && asher.formIndex >= 1 && asher.formIndex < def.phases.length) {
    const nextPhase = def.phases[asher.formIndex];
    if (nextPhase !== undefined) {
      const thresholdHp = Math.ceil(asher.maxHp * nextPhase.hpThresholdRatio);
      return asher.hp <= thresholdHp;
    }
  }
  return false;
}

export function resolveTidebringerPhaseGate(
  asher: Pick<Asher, 'tidebringerId' | 'formIndex' | 'maxHp'>,
  hpBefore: number,
  nextHp: number,
): TidebringerPhaseTransitionPending | null {
  if (asher.tidebringerId !== undefined) {
    const def = resolveTidebringerDef(asher.tidebringerId);
    if (def !== undefined && asher.formIndex >= 1 && asher.formIndex < def.phases.length) {
      const nextPhase = def.phases[asher.formIndex];
      if (nextPhase !== undefined) {
        const thresholdHp = Math.ceil(asher.maxHp * nextPhase.hpThresholdRatio);
        if (nextHp <= thresholdHp) {
          return {
            clampedHp: Math.min(hpBefore, thresholdHp),
            def,
            nextPhase,
          };
        }
      }
    }
  }
  return null;
}

function clearOverlappedAshersAfterBossRecoil(
  state: SimState,
  boss: Asher,
  helpers: TidebringerSummonHelpers,
): void {
  const ashers = state.ashers;
  const asherLen = ashers.length;
  if (asherLen < 2 || !(boss.hp > 0)) {
    return;
  }

  clearScratchArray(recoilOverlappedScratch);
  clearScratchArray(summonOccupiedScratch);
  clearScratchArray(summonCandidateRowsScratch);

  try {
    for (let i = 0; i < asherLen; i += 1) {
      const a = ashers[i]!;
      if (!(a.hp > 0)) {
        continue;
      }
      if (!a.isBoss && a.id !== boss.id) {
        const minClear = (boss.radius + a.radius) * 0.95;
        const dx = a.x - boss.x;
        const dy = a.y - boss.y;
        if (dx * dx + dy * dy < minClear * minClear - 1e-6) {
          recoilOverlappedScratch.push(a);
          continue;
        }
      }
      summonOccupiedScratch.push(a);
    }

    if (recoilOverlappedScratch.length === 0) {
      return;
    }

    if (recoilOverlappedScratch.length > 1) {
      recoilOverlappedScratch.sort(compareAshersById);
    }

    const world = state.world;
    const roadLeft = world.roadLeft;
    const roadRight = world.roadRight;
    const defenseLineY = world.defenseLineY;
    // [Commit #89K / R60-C3-1] Keep summoned escort top edges >= 12px below Boss HP bar (108 -> 120)
    // and Law Badge (130 -> 142) to clear overhead escort bars with 0 golden-hash drift.
    const hudBottom = hasTidebringerRuleOverride(boss) ? 140 : 118;

    helpers.beginPlacementBatch?.(summonOccupiedScratch, recoilOverlappedScratch.length);

    for (let i = 0; i < recoilOverlappedScratch.length; i += 1) {
      const other = recoilOverlappedScratch[i]!;
      const r = other.radius;
      const minX = roadLeft + r;
      const maxX = roadRight - r;
      const minY = Math.max(TOP_ENGAGE_Y, hudBottom) + r + 2;
      const hasStopRange = (other.stopRange ?? 0) > 0;
      const isHeatRanged =
        hasStopRange &&
        !other.isBoss &&
        other.tidebringerId === undefined &&
        (other.turretHeatOnHit ?? 0) > 0 &&
        (other.rangedAttackIntervalTicks ?? 0) > 0;
      const stopY = hasStopRange ? defenseLineY - other.stopRange! : defenseLineY - r;
      const wallMaxY = Math.max(minY, defenseLineY - r);
      const maxY = isHeatRanged ? Math.max(minY, Math.min(wallMaxY, stopY)) : wallMaxY;
      let belowMaxY = Math.max(minY, Math.min(maxY, defenseLineY - Math.max(r + 24, 56)));
      if (hasStopRange) {
        belowMaxY = Math.min(belowMaxY, Math.max(other.y, stopY));
      }
      const origX = other.x;
      const origY = other.y;
      const baseY = clamp(other.y, minY, maxY);
      const bossClearDist = (boss.radius + r) * 0.95;
      const bossClearY = boss.radius + r + 4;
      const rawAboveY = boss.y - bossClearY;
      const rawAboveY32 = boss.y - bossClearY - 32;
      const rawBelowY = boss.y + bossClearY;
      const rawBelowY32 = boss.y + bossClearY + 32;
      const preferBelow = other.y >= boss.y && rawBelowY <= belowMaxY;

      clearScratchArray(summonCandidateRowsScratch);
      pushUniqueRow(summonCandidateRowsScratch, baseY);
      if (preferBelow) {
        if (rawBelowY >= minY && rawBelowY <= belowMaxY) {
          pushUniqueRow(summonCandidateRowsScratch, rawBelowY);
        }
        if (rawAboveY >= minY) {
          pushUniqueRow(summonCandidateRowsScratch, clamp(rawAboveY, minY, maxY));
        }
        if (rawBelowY32 >= minY && rawBelowY32 <= belowMaxY) {
          pushUniqueRow(summonCandidateRowsScratch, rawBelowY32);
        }
        if (rawAboveY32 >= minY) {
          pushUniqueRow(summonCandidateRowsScratch, clamp(rawAboveY32, minY, maxY));
        }
      } else {
        if (rawAboveY >= minY) {
          pushUniqueRow(summonCandidateRowsScratch, clamp(rawAboveY, minY, maxY));
        }
        if (rawBelowY >= minY && rawBelowY <= belowMaxY) {
          pushUniqueRow(summonCandidateRowsScratch, rawBelowY);
        }
        if (rawAboveY32 >= minY) {
          pushUniqueRow(summonCandidateRowsScratch, clamp(rawAboveY32, minY, maxY));
        }
        if (rawBelowY32 >= minY && rawBelowY32 <= belowMaxY) {
          pushUniqueRow(summonCandidateRowsScratch, rawBelowY32);
        }
      }

      let placedX = clampRoadX(other.x, r, roadLeft, roadRight);
      let placedY = baseY;
      let placed = false;

      for (let rIdx = 0; rIdx < summonCandidateRowsScratch.length; rIdx += 1) {
        const rowY = summonCandidateRowsScratch[rIdx]!;
        const clearX = helpers.findBestLateralX(
          other.x,
          rowY,
          r,
          other.id,
          summonOccupiedScratch,
          world,
        );
        if (
          clearX !== null &&
          Math.hypot(clearX - boss.x, rowY - boss.y) >= bossClearDist - 1e-6
        ) {
          placedX = clearX;
          placedY = rowY;
          placed = true;
          break;
        }
      }

      if (!placed) {
        let bestClearMargin = Number.NEGATIVE_INFINITY;
        let bestClearX = placedX;
        let bestClearY = placedY;
        let hasClearCandidate = false;
        let bestAnyMargin = Number.NEGATIVE_INFINITY;
        let bestAnyX = placedX;
        let bestAnyY = placedY;
        for (let rIdx = 0; rIdx < summonCandidateRowsScratch.length; rIdx += 1) {
          const rowY = summonCandidateRowsScratch[rIdx]!;
          for (let step = 0; step <= 12; step += 1) {
            const cx = minX + ((maxX - minX) * step) / 12;
            const isBossClear = Math.hypot(cx - boss.x, rowY - boss.y) >= bossClearDist;
            if (!isBossClear && hasClearCandidate) {
              continue;
            }
            const cutoff = isBossClear ? bestClearMargin : bestAnyMargin;
            const margin = helpers.minClearanceToAshers(
              cx,
              rowY,
              r,
              summonOccupiedScratch,
              cutoff,
            );
            if (margin > bestAnyMargin) {
              bestAnyMargin = margin;
              bestAnyX = cx;
              bestAnyY = rowY;
            }
            if (isBossClear && margin > bestClearMargin) {
              bestClearMargin = margin;
              bestClearX = cx;
              bestClearY = rowY;
              hasClearCandidate = true;
            }
          }
        }
        if (hasClearCandidate) {
          placedX = bestClearX;
          placedY = bestClearY;
        } else {
          placedX = bestAnyX;
          placedY = bestAnyY;
        }
      }

      other.x = placedX;
      other.y = placedY;
      if (placedX !== origX || placedY !== origY) {
        helpers.onAsherRelocated?.();
      }
      if (
        isHeatRanged &&
        (placedY < stopY - 1e-6 ||
          Math.abs(placedX - origX) > 1e-3 ||
          Math.abs(placedY - origY) > 1e-3)
      ) {
        other.rangedCooldownTicks = clampRangedReentryCooldown(
          other.rangedCooldownTicks ?? other.rangedAttackIntervalTicks!,
          other.rangedAttackIntervalTicks!,
        );
      }
      const occupiedIdx = summonOccupiedScratch.length;
      summonOccupiedScratch.push(other);
      helpers.recordPlacedAsher?.(occupiedIdx, other);
    }
  } finally {
    helpers.endPlacementBatch?.();
    clearScratchArray(recoilOverlappedScratch);
    clearScratchArray(summonOccupiedScratch);
    clearScratchArray(summonCandidateRowsScratch);
  }
}

export function clampBossPushbackYAgainstBosses(
  ashers: readonly Asher[],
  boss: Asher,
  targetY: number,
  prevY: number,
): number {
  if (
    !Number.isFinite(targetY) ||
    !Number.isFinite(prevY) ||
    !(targetY < prevY) ||
    !Number.isFinite(boss.x) ||
    !Number.isFinite(boss.radius)
  ) {
    return targetY;
  }
  const bossX = boss.x;
  const bossR = Math.max(0, boss.radius);
  let clampedY = targetY;
  for (let i = 0; i < ashers.length; i += 1) {
    const o = ashers[i]!;
    if (
      o === boss ||
      o.id === boss.id ||
      !o.isBoss ||
      !(o.hp > 0) ||
      !Number.isFinite(o.x) ||
      !Number.isFinite(o.y) ||
      !Number.isFinite(o.radius)
    ) {
      continue;
    }
    if (o.y >= prevY) {
      continue;
    }
    const minDist = (bossR + Math.max(0, o.radius)) * ASHER_SEPARATION_RATIO;
    const dx = o.x - bossX;
    if (Math.abs(dx) >= minDist) {
      continue;
    }
    const clearY = o.y + Math.sqrt(Math.max(0, minDist * minDist - dx * dx));
    const floorY = Math.min(prevY, clearY);
    if (floorY > clampedY) {
      clampedY = floorY;
    }
  }
  return clampedY;
}

export function transitionTidebringerPhase(
  state: SimState,
  asher: Asher,
  def: TidebringerDef,
  nextPhase: TidebringerPhaseDef,
  events: SimEvent[],
  helpers: TidebringerSummonHelpers,
): void {
  const fromForm = asher.formIndex;
  asher.formIndex = nextPhase.phaseIndex;
  asher.phaseTransitionTicks = Math.max(
    0,
    Math.round(sanitizeFinite(nextPhase.transitionStaggerSec, 0, 0, 30) * TICK_RATE),
  );

  const shieldGranted =
    nextPhase.shieldGrantRatio > 0 ? Math.round(asher.maxHp * nextPhase.shieldGrantRatio) : 0;
  asher.shield = shieldGranted;
  asher.maxShield = shieldGranted;

  const speedMult = sanitizeFinite(state.cardMods.enemySpeedMultiplier, 1, 0.01, 100);
  const rawPhaseSpeed = sanitizeFinite(nextPhase.speed, 0, 0, 5_000);
  asher.speed =
    rawPhaseSpeed === 0
      ? 0
      : Math.max(
          MIN_MOVING_ASHER_SPEED,
          speedMult === 1 ? rawPhaseSpeed : rawPhaseSpeed * speedMult,
        );
  asher.vx = 0;
  asher.vy = 0;

  asher.stopRange =
    nextPhase.stopRange > 0
      ? Number((nextPhase.stopRange * ROAD_TO_WORLD_SCALE).toFixed(4))
      : 0;
  if (asher.stopRange > 0) {
    const wallClearY = state.world.defenseLineY - (asher.radius + 28);
    const safeStandoffY = Math.max(
      getBossEngageY(asher),
      state.world.defenseLineY - Math.max(asher.radius + 28, asher.stopRange * 0.5),
    );
    if (asher.y > wallClearY && asher.y > safeStandoffY) {
      const prevY = asher.y;
      const clampedY = clampBossPushbackYAgainstBosses(
        state.ashers,
        asher,
        safeStandoffY,
        prevY,
      );
      if (clampedY < prevY) {
        asher.y = clampedY;
        clearOverlappedAshersAfterBossRecoil(state, asher, helpers);
      }
    }
  }
  asher.shieldDamageReduction = clamp(
    sanitizeFinite(nextPhase.shieldDamageReduction, 0, 0, 0.95),
    0,
    0.95,
  );
  asher.hardness = clamp(sanitizeFinite(nextPhase.armorHardness, 0, 0, 1), 0, 1);
  asher.baseHardness = asher.hardness;
  asher.barrageCoreExposureHardnessDelta = undefined;
  asher.barrageCoreExposureShieldDrDelta = undefined;
  asher.kbResist = clamp(sanitizeFinite(nextPhase.knockbackResist, 0, 0, 1), 0, 1);

  asher.telegraphKind = null;
  asher.telegraphTicksLeft = 0;
  asher.telegraphTotalTicks = 0;
  asher.telegraphDamageTaken = 0;
  asher.telegraphShieldDamageTaken = 0;
  asher.chargeInterruptStaggerTicks = 0;
  asher.chargeInterruptThresholdRatio =
    resolveTidebringerPhaseInterruptThresholdRatio(nextPhase);
  asher.chargeInterruptPushbackPx =
    nextPhase.chargeInterrupt !== undefined
      ? Number(
          (
            sanitizeFinite(nextPhase.chargeInterrupt.pushbackRoadUnits, 0, 0, 300) *
            ROAD_TO_WORLD_SCALE
          ).toFixed(4),
        )
      : 0;
  asher.surgeTicksLeft = 0;
  asher.meleeAttackCooldownTicks = Math.max(
    1,
    Math.round(
      sanitizeFinite(asher.meleeAttackIntervalTicks ?? 120, 120, 1, 1_000_000) * 0.5,
    ),
  );

  asher.shieldTetherReduction =
    nextPhase.shieldTether !== undefined
      ? clamp(
          sanitizeFinite(nextPhase.shieldTether.bossDamageReduction, 0, 0, 0.75),
          0,
          0.75,
        )
      : 0;
  asher.shieldTetherMaxLinks =
    nextPhase.shieldTether !== undefined
      ? Math.max(0, Math.trunc(sanitizeFinite(nextPhase.shieldTether.maxLinks, 0, 0, 16)))
      : 0;
  const prevTetherCount = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.activeTetherCount ?? 0, 0, 0, 16)),
  );
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (!a.isBoss && a.summonerBossId === asher.id) {
      a.summonerBossId = undefined;
    }
  }
  asher.activeTetherCount =
    asher.shieldTetherReduction > 0 ? countLiveShieldTethers(state, asher) : 0;
  const brokeTetherOnTransition = prevTetherCount > 0 && asher.activeTetherCount === 0;

  if (nextPhase.pressure?.kind === 'escort_bulwark') {
    asher.escortAuraRadius = Number(
      (nextPhase.pressure.auraRadius * ROAD_TO_WORLD_SCALE).toFixed(4),
    );
    asher.escortDamageReduction = clamp(
      sanitizeFinite(nextPhase.pressure.escortDamageReduction, 0, 0, 0.75),
      0,
      0.75,
    );
    asher.pressureCooldownTicks = 0;
  } else {
    asher.escortAuraRadius = 0;
    asher.escortDamageReduction = 0;
    const useOpeningLead =
      nextPhase.pressure?.kind === 'ranged_barrage' ||
      def.id === 'tidebringer-breachfang' ||
      def.id === 'tidebringer-ashencrown' ||
      (def.id === 'tidebringer-ironspine' && nextPhase.pressure?.kind === 'lunge_surge');
    asher.pressureCooldownTicks =
      nextPhase.pressure?.kind === 'ranged_barrage' ||
      nextPhase.pressure?.kind === 'heat_flare' ||
      nextPhase.pressure?.kind === 'lunge_surge'
        ? Math.max(
            1,
            Math.round(nextPhase.pressure.intervalSec * (useOpeningLead ? 0.35 : 1) * TICK_RATE),
          )
        : 0;
  }
  helpers.registerAuraEmitter?.(asher);

  const resolvedNextSummon = resolveTidebringerPhaseSummon(def.id, nextPhase);
  asher.summonedInPhaseCount = 0;
  asher.summonCooldownTicks =
    resolvedNextSummon && resolvedNextSummon.periodicCount > 0
      ? Math.max(1, Math.round(resolvedNextSummon.intervalSec * TICK_RATE))
      : 0;

  events.push({
    type: 'boss_phase_change',
    tick: state.tick,
    targetId: asher.id,
    kind: asher.kind,
    name: asher.name,
    fromForm,
    toForm: nextPhase.phaseIndex,
    phaseName: nextPhase.name,
    shieldGranted,
  });

  if (brokeTetherOnTransition) {
    events.push({
      type: 'boss_ability',
      tick: state.tick,
      targetId: asher.id,
      kind: asher.kind,
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: asher.x,
      y: asher.y,
      value: 0,
      counterplayBreak: false,
    });
  }

  if (nextPhase.ruleOverride !== undefined) {
    events.push({
      type: 'boss_ability',
      tick: state.tick,
      targetId: asher.id,
      kind: asher.kind,
      abilityKind: 'rule_override',
      phase: 'trigger',
      x: asher.x,
      y: asher.y,
      value: nextPhase.phaseIndex,
    });
  }

  if (resolvedNextSummon && resolvedNextSummon.onEnterCount > 0) {
    spawnTidebringerSummons(
      state,
      asher,
      resolvedNextSummon,
      resolvedNextSummon.onEnterCount,
      events,
      helpers,
    );
  }
}

function ensurePhase1EntranceSummon(
  state: SimState,
  asher: Asher,
  phase: TidebringerPhaseDef,
  events: SimEvent[],
  helpers: TidebringerSummonHelpers,
): void {
  if (asher.formIndex !== 1 || asher.phase1SummonTriggered === true) {
    return;
  }
  asher.phase1SummonTriggered = true;
  if (phase.ruleOverride !== undefined) {
    events.push({
      type: 'boss_ability',
      tick: state.tick,
      targetId: asher.id,
      kind: asher.kind,
      abilityKind: 'rule_override',
      phase: 'trigger',
      x: asher.x,
      y: asher.y,
      value: phase.phaseIndex,
    });
  }
  const resolvedPhaseSummon = resolveTidebringerPhaseSummon(asher.tidebringerId, phase);
  let spawnedCount = 0;
  if (resolvedPhaseSummon !== undefined && resolvedPhaseSummon.onEnterCount > 0) {
    spawnedCount = spawnTidebringerSummons(
      state,
      asher,
      resolvedPhaseSummon,
      resolvedPhaseSummon.onEnterCount,
      events,
      helpers,
    );
  }
  if (spawnedCount === 0 && (asher.shieldTetherReduction ?? 0) > 0) {
    const prevTetherCount = Math.max(
      0,
      Math.trunc(sanitizeFinite(asher.activeTetherCount ?? 0, 0, 0, 16)),
    );
    const nextTetherCount = countLiveShieldTethers(state, asher);
    asher.activeTetherCount = nextTetherCount;
    if (prevTetherCount === 0 && nextTetherCount > 0) {
      events.push({
        type: 'boss_ability',
        tick: state.tick,
        targetId: asher.id,
        kind: asher.kind,
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: asher.x,
        y: asher.y,
        value: nextTetherCount,
      });
    }
  }
}

export function syncTidebringerPhase1Entrance(
  state: SimState,
  events: SimEvent[],
  helpers: TidebringerSummonHelpers,
  activeBosses?: readonly Asher[],
): void {
  if (state.phase !== 'combat') {
    return;
  }
  const candidates = activeBosses !== undefined ? activeBosses : state.ashers;
  const initialLen = candidates.length;
  if (initialLen === 0) {
    return;
  }
  for (let i = 0; i < initialLen; i += 1) {
    const asher = candidates[i]!;
    if (
      !(asher.hp > 0) ||
      asher.tidebringerId === undefined ||
      asher.formIndex !== 1 ||
      asher.phase1SummonTriggered === true ||
      (asher.phaseTransitionTicks ?? 0) > 0 ||
      isBossEntering(asher)
    ) {
      continue;
    }
    const def = resolveTidebringerDef(asher.tidebringerId);
    const phase = def?.phases[0];
    if (phase !== undefined) {
      ensurePhase1EntranceSummon(state, asher, phase, events, helpers);
    }
  }
}

export function maybeTriggerTidebringerChargeInterrupt(
  state: SimState,
  asher: Asher,
  prevShield: number,
  totalDamage: number,
  events: SimEvent[],
  onPushback?: (state: SimState, boss: Asher) => void,
  onBossShieldBroken?: (state: SimState, boss: Asher, events: SimEvent[]) => void,
): boolean {
  const safeDamage = sanitizeFinite(totalDamage, 0, 0, 1_000_000_000);
  if (!asher.isBoss || !(asher.hp > 0) || safeDamage <= 0) {
    return false;
  }

  const hasInterruptibleTelegraph =
    (asher.telegraphKind === 'ranged_barrage' || asher.telegraphKind === 'lunge_surge') &&
    (asher.telegraphTicksLeft ?? 0) > 0;
  if (!hasInterruptibleTelegraph) {
    // [Commit #79B / R39-F6 exploratory] T5 Ironspine P1 28% carapace shield shatter -> 24t stagger + 20u pushback
    if (
      asher.tidebringerId === 'tidebringer-ironspine' &&
      asher.formIndex === 1 &&
      !isBossEntering(asher) &&
      !isBossPendingPhase1ArrivalSync(asher) &&
      (asher.phaseTransitionTicks ?? 0) <= 0 &&
      Number.isFinite(asher.maxShield) &&
      asher.maxShield > 0 &&
      Number.isFinite(prevShield) &&
      prevShield > 0 &&
      Number.isFinite(asher.shield)
    ) {
      const shieldDealt = Math.max(0, prevShield - Math.max(0, asher.shield));
      if (shieldDealt > 0) {
        const accumulatedShieldDmg =
          sanitizeFinite(asher.telegraphShieldDamageTaken ?? 0, 0, 0, 1_000_000_000) + shieldDealt;
        if (asher.shield > 0) {
          asher.telegraphShieldDamageTaken = accumulatedShieldDmg;
          return false;
        }
        const safeMaxShield = sanitizeFinite(asher.maxShield, 0, 0, 1_000_000_000);
        const minMeaningfulCarapace = Math.max(10, safeMaxShield * 0.2);
        asher.telegraphShieldDamageTaken = 0;
        if (accumulatedShieldDmg < minMeaningfulCarapace) {
          return false;
        }
        asher.vx = 0;
        asher.vy = 0;
        const prevStagger = Math.trunc(
          sanitizeFinite(asher.chargeInterruptStaggerTicks ?? 0, 0, 0, 1_000_000),
        );
        asher.chargeInterruptStaggerTicks = Math.max(
          prevStagger,
          IRONSPINE_P1_SHIELD_SHATTER_STAGGER_TICKS,
        );
        const pushPx = IRONSPINE_P1_SHIELD_SHATTER_PUSHBACK_ROAD_UNITS * ROAD_TO_WORLD_SCALE;
        if (pushPx > 0 && Number.isFinite(asher.y)) {
          const prevY = asher.y;
          const bossHudBottom = hasTidebringerRuleOverride(asher) ? 130 : 108;
          const safeRadius = sanitizeFinite(asher.radius, 0, 0, 500);
          const minBossY = Math.max(BOSS_ENGAGE_Y, bossHudBottom + safeRadius);
          const floorY = Math.min(prevY, minBossY);
          const rawTargetY = Math.max(floorY, prevY - pushPx);
          asher.y = clampBossPushbackYAgainstBosses(state.ashers, asher, rawTargetY, prevY);
          onPushback?.(state, asher);
        }
        // R16 C2-2 / D3-3 contract: direct hit already zeroed asher.shield (0 extra backfire shield),
        // so omit backfireShieldDamage (prevents false '齐射反噬!' callout & floating-point <0.5 payload flip).
        events.push({
          type: 'boss_ability',
          tick: state.tick,
          targetId: asher.id,
          kind: asher.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: asher.x,
          y: asher.y,
          value: Math.round(accumulatedShieldDmg),
        });
        return true;
      }
    }
    return false;
  }

  const accumulatedDmg =
    sanitizeFinite(asher.telegraphDamageTaken ?? 0, 0, 0, 1_000_000_000) + safeDamage;
  asher.telegraphDamageTaken = accumulatedDmg;

  const def = resolveTidebringerDef(asher.tidebringerId);
  const phase = def?.phases[asher.formIndex - 1];
  const phaseCi = phase?.chargeInterrupt;

  const fallbackRatio =
    asher.chargeInterruptThresholdRatio !== undefined &&
    Number.isFinite(asher.chargeInterruptThresholdRatio) &&
    asher.chargeInterruptThresholdRatio > 0
      ? clamp(asher.chargeInterruptThresholdRatio, 0, 0.35)
      : 0.1;
  const thresholdRatio =
    phaseCi !== undefined
      ? clamp(sanitizeFinite(phaseCi.damageThresholdRatio, 0.1, 0, 0.35), 0, 0.35)
      : fallbackRatio;

  const shieldShattered =
    Number.isFinite(prevShield) &&
    prevShield > 0 &&
    Number.isFinite(asher.shield) &&
    asher.shield <= 0;
  const shieldDealt =
    Number.isFinite(prevShield) && prevShield > 0 && Number.isFinite(asher.shield)
      ? Math.max(0, prevShield - Math.max(0, asher.shield))
      : 0;
  const accumulatedShieldDmg =
    sanitizeFinite(asher.telegraphShieldDamageTaken ?? 0, 0, 0, 1_000_000_000) + shieldDealt;
  asher.telegraphShieldDamageTaken = accumulatedShieldDmg;
  const safeMaxHp = sanitizeFinite(asher.maxHp, 1, 1);
  const damageThreshold = computeTidebringerChargeInterruptThreshold(
    safeMaxHp,
    thresholdRatio,
    phaseCi !== undefined,
    state.tide,
  );
  const minMeaningfulShield = Math.max(10, damageThreshold * 0.2);
  const meaningfulShieldBreak =
    shieldShattered && accumulatedShieldDmg >= minMeaningfulShield;
  if (!meaningfulShieldBreak && accumulatedDmg < damageThreshold) {
    if (
      asher.telegraphKind === 'ranged_barrage' &&
      (!Number.isFinite(asher.shield) || asher.shield <= 0)
    ) {
      restoreTidebringerPhaseDefenseStats(asher, phase);
    }
    return false;
  }

  const interruptedKind = asher.telegraphKind;
  asher.telegraphKind = null;
  asher.telegraphTicksLeft = 0;
  asher.telegraphTotalTicks = 0;
  asher.telegraphDamageTaken = 0;
  asher.telegraphShieldDamageTaken = 0;
  asher.surgeTicksLeft = 0;
  asher.vx = 0;
  asher.vy = 0;
  if (interruptedKind === 'ranged_barrage') {
    restoreTidebringerPhaseDefenseStats(asher, phase);
  }

  // Interrupting a ranged_barrage channels misfired barrage energy back into the Boss's own barrier (30% maxShield shatter),
  // with continuous proportional spillover into phase-gated 3.5% maxHp overload backfire for T20 Ashencrown / T10 Veilcaster P2/P3
  // whenever remaining shield is exhausted (< targetShieldBackfire) or shattered at full damageThreshold.
  // Interrupting a lunge_surge with configured backfireShieldRatio shatters that fraction of Boss maxShield;
  // T20 Ashencrown P3 lunge_surge applies 60% maxShield shatter with continuous proportional spillover into 14% maxHp overload.
  let actualBackfireShieldDamage = 0;
  let actualBackfireHpDamage = 0;
  let shieldBrokenByBackfire = false;
  if (interruptedKind === 'ranged_barrage') {
    const safeMaxShield =
      Number.isFinite(asher.maxShield) && asher.maxShield > 0
        ? sanitizeFinite(asher.maxShield, 0, 0, 1_000_000_000)
        : 0;
    const targetShieldBackfire = Math.round(
      safeMaxShield * BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
    );
    if (Number.isFinite(asher.shield) && asher.shield > 0 && targetShieldBackfire > 0) {
      const shieldBeforeBackfire = asher.shield;
      const drain = Math.min(shieldBeforeBackfire, targetShieldBackfire);
      asher.shield = Math.max(0, shieldBeforeBackfire - drain);
      actualBackfireShieldDamage = Math.max(0, shieldBeforeBackfire - asher.shield);
      shieldBrokenByBackfire = shieldBeforeBackfire > 0 && asher.shield <= 0;
    }
    if (
      isBarrageBareCoreBackfireBoss(asher) &&
      Number.isFinite(prevShield) &&
      Number.isFinite(asher.shield) &&
      asher.shield <= 0
    ) {
      // Total telegraph shield consumed (direct hits + backfire) guarantees continuity across
      // d = S_0 - 1 (1-HP sliver remaining) vs d = S_0 (same-hit break) with zero full-shield leak,
      // while scaling meaningfulShieldBreak smoothly across [0.5*threshold, threshold] (decoupled from
      // accumulatedShieldDmg so S_0 near threshold has zero collapsed ramp cliff or inverse-reward dead zone
      // while R41-F1 low-dmg pokes <= 0.5*threshold still remain 0 HP).
      const shieldUsed = Math.min(
        targetShieldBackfire,
        accumulatedShieldDmg + actualBackfireShieldDamage,
      );
      const rampStart = damageThreshold * 0.5;
      const effortScale = meaningfulShieldBreak
        ? clamp((accumulatedDmg - rampStart) / Math.max(1, damageThreshold - rampStart), 0, 1)
        : 1;
      const leftoverFrac =
        (targetShieldBackfire > 0 ? clamp(1 - shieldUsed / targetShieldBackfire, 0, 1) : 1) *
        effortScale;
      if (leftoverFrac > 0) {
        const rawBackfireHp = Math.round(
          safeMaxHp * BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO * leftoverFrac,
        );
        if (rawBackfireHp > 0) {
          const nextPhase =
            def !== undefined && asher.formIndex >= 1 && asher.formIndex < def.phases.length
              ? def.phases[asher.formIndex]
              : undefined;
          const minHpFloor =
            nextPhase !== undefined
              ? Math.max(
                  1,
                  Math.ceil(
                    safeMaxHp * clamp(sanitizeFinite(nextPhase.hpThresholdRatio, 0, 0, 1), 0, 1),
                  ) + 1,
                )
              : 1;
          const hpBeforeBackfire = asher.hp;
          if (Number.isFinite(hpBeforeBackfire) && hpBeforeBackfire > minHpFloor) {
            const nextHp = Math.max(minHpFloor, hpBeforeBackfire - rawBackfireHp);
            asher.hp = nextHp;
            actualBackfireHpDamage = hpBeforeBackfire - nextHp;
          }
        }
      }
    }
  } else if (
    interruptedKind === 'lunge_surge' &&
    phaseCi?.backfireShieldRatio !== undefined &&
    Number.isFinite(phaseCi.backfireShieldRatio) &&
    phaseCi.backfireShieldRatio > 0 &&
    Number.isFinite(asher.shield) &&
    asher.shield > 0 &&
    Number.isFinite(asher.maxShield) &&
    asher.maxShield > 0
  ) {
    const backfireRatio = clamp(sanitizeFinite(phaseCi.backfireShieldRatio, 0, 0, 0.5), 0, 0.5);
    const backfireShield = Math.round(
      sanitizeFinite(asher.maxShield, 0, 0, 1_000_000_000) * backfireRatio,
    );
    if (backfireShield > 0) {
      const shieldBeforeBackfire = asher.shield;
      asher.shield = Math.max(0, shieldBeforeBackfire - backfireShield);
      actualBackfireShieldDamage = Math.max(0, shieldBeforeBackfire - asher.shield);
      shieldBrokenByBackfire = shieldBeforeBackfire > 0 && asher.shield <= 0;
    }
  } else if (interruptedKind === 'lunge_surge' && isBarrageCoreExposureBoss(asher)) {
    const safeMaxShield =
      Number.isFinite(asher.maxShield) && asher.maxShield > 0
        ? sanitizeFinite(asher.maxShield, 0, 0, 1_000_000_000)
        : 0;
    const targetShieldBackfire = Math.round(
      safeMaxShield * ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
    );
    if (Number.isFinite(asher.shield) && asher.shield > 0 && targetShieldBackfire > 0) {
      const shieldBeforeBackfire = asher.shield;
      const drain = Math.min(shieldBeforeBackfire, targetShieldBackfire);
      asher.shield = Math.max(0, shieldBeforeBackfire - drain);
      actualBackfireShieldDamage = Math.max(0, shieldBeforeBackfire - asher.shield);
      shieldBrokenByBackfire = shieldBeforeBackfire > 0 && asher.shield <= 0;
    }
    if (
      Number.isFinite(prevShield) &&
      Number.isFinite(asher.shield) &&
      asher.shield <= 0
    ) {
      // Total telegraph shield consumed (direct hits + backfire) guarantees continuity across
      // d = S_0 - 1 (1-HP sliver remaining) vs d = S_0 (same-hit break) with zero full-shield leak,
      // while scaling meaningfulShieldBreak smoothly across [0.5*threshold, threshold] (decoupled from
      // accumulatedShieldDmg so S_0 near threshold has zero collapsed ramp cliff or inverse-reward dead zone
      // while R41-F1 low-dmg pokes <= 0.5*threshold still remain 0 HP).
      const shieldUsed = Math.min(
        targetShieldBackfire,
        accumulatedShieldDmg + actualBackfireShieldDamage,
      );
      const rampStart = damageThreshold * 0.5;
      const effortScale = meaningfulShieldBreak
        ? clamp((accumulatedDmg - rampStart) / Math.max(1, damageThreshold - rampStart), 0, 1)
        : 1;
      const leftoverFrac =
        (targetShieldBackfire > 0 ? clamp(1 - shieldUsed / targetShieldBackfire, 0, 1) : 1) *
        effortScale;
      if (leftoverFrac > 0) {
        const rawBackfireHp = Math.round(
          safeMaxHp * ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO * leftoverFrac,
        );
        if (rawBackfireHp > 0) {
          const nextPhase =
            def !== undefined && asher.formIndex >= 1 && asher.formIndex < def.phases.length
              ? def.phases[asher.formIndex]
              : undefined;
          const minHpFloor =
            nextPhase !== undefined
              ? Math.max(
                  1,
                  Math.ceil(
                    safeMaxHp * clamp(sanitizeFinite(nextPhase.hpThresholdRatio, 0, 0, 1), 0, 1),
                  ) + 1,
                )
              : 1;
          const hpBeforeBackfire = asher.hp;
          if (Number.isFinite(hpBeforeBackfire) && hpBeforeBackfire > minHpFloor) {
            const nextHp = Math.max(minHpFloor, hpBeforeBackfire - rawBackfireHp);
            asher.hp = nextHp;
            actualBackfireHpDamage = hpBeforeBackfire - nextHp;
          }
        }
      }
    }
  }

  let turretHeatCooled = false;
  if (
    interruptedKind === 'lunge_surge' &&
    phaseCi?.counterplayTurretHeatCool !== undefined &&
    Number.isFinite(phaseCi.counterplayTurretHeatCool) &&
    phaseCi.counterplayTurretHeatCool > 0 &&
    !state.turret.overheated &&
    Number.isFinite(state.turret.heat)
  ) {
    const rawCool = sanitizeFinite(phaseCi.counterplayTurretHeatCool, 0, 0, 40);
    if (rawCool > 0) {
      const currentHeat = sanitizeFinite(state.turret.heat, 0, 0, 1_000_000);
      const cooledAmount = Math.min(currentHeat, rawCool);
      if (cooledAmount > 0 && !isExpansionCoolingRefundBlocked(state, cooledAmount)) {
        state.turret.heat = Math.max(0, currentHeat - cooledAmount);
        syncTurretRedlineZoneAfterVent(state);
        turretHeatCooled = true;
      }
    }
  }

  if (phaseCi !== undefined) {
    asher.chargeInterruptStaggerTicks = Math.max(
      1,
      Math.round(sanitizeFinite(phaseCi.staggerSec, 0, 0, 30) * TICK_RATE),
    );
  } else {
    const prevStagger = Math.trunc(
      sanitizeFinite(asher.chargeInterruptStaggerTicks ?? 0, 0, 0, 1_000_000),
    );
    asher.chargeInterruptStaggerTicks = Math.max(
      prevStagger,
      DEFAULT_INTERRUPT_STAGGER_TICKS,
    );
  }
  const maxPushPx = 300 * ROAD_TO_WORLD_SCALE;
  const rawPushPx =
    asher.chargeInterruptPushbackPx !== undefined
      ? asher.chargeInterruptPushbackPx
      : phaseCi !== undefined
        ? sanitizeFinite(phaseCi.pushbackRoadUnits, 0, 0, 300) * ROAD_TO_WORLD_SCALE
        : 0;
  const pushPx = sanitizeFinite(rawPushPx, 0, 0, maxPushPx);
  if (pushPx > 0) {
    const minBossY = getBossEngageY(asher);
    const safeY = Number.isFinite(asher.y) ? asher.y : minBossY;
    const floorY = Math.min(safeY, minBossY);
    const rawTargetY = Math.max(floorY, safeY - pushPx);
    asher.y = clampBossPushbackYAgainstBosses(state.ashers, asher, rawTargetY, safeY);
    onPushback?.(state, asher);
  }

  if (phase !== undefined) {
    const pressure = phase.pressure;
    if (
      pressure !== undefined &&
      (pressure.kind === 'ranged_barrage' ||
        pressure.kind === 'lunge_surge' ||
        pressure.kind === 'heat_flare')
    ) {
      asher.pressureCooldownTicks = Math.max(
        1,
        Math.round(pressure.intervalSec * TICK_RATE),
      );
    }
    asher.kbResist = clamp(sanitizeFinite(phase.knockbackResist, 0, 0, 1), 0, 1);
  }

  const roundedBackfireShield = Math.round(actualBackfireShieldDamage);
  const roundedBackfireHp = Math.round(actualBackfireHpDamage);
  events.push({
    type: 'boss_ability',
    tick: state.tick,
    targetId: asher.id,
    kind: asher.kind,
    abilityKind: 'charge_interrupt',
    phase: 'trigger',
    x: asher.x,
    y: asher.y,
    value: Math.round(accumulatedDmg + actualBackfireHpDamage),
    ...(roundedBackfireShield > 0 ? { backfireShieldDamage: roundedBackfireShield } : {}),
    ...(roundedBackfireHp > 0 ? { backfireHpDamage: roundedBackfireHp } : {}),
    ...(roundedBackfireHp > 0 || turretHeatCooled ? { counterplayBreak: true } : {}),
  });
  if (shieldBrokenByBackfire) {
    onBossShieldBroken?.(state, asher, events);
  }
  return true;
}

function exitedOverheatThisTick(events: readonly SimEvent[], tick: number): boolean {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i]!;
    if (ev.type === 'overheat' && ev.tick === tick && !ev.entered) {
      return true;
    }
  }
  return false;
}

function wasChargeInterruptedThisTick(
  events: readonly SimEvent[],
  tick: number,
  asherId: number,
): boolean {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i]!;
    if (
      ev.type === 'boss_ability' &&
      ev.abilityKind === 'charge_interrupt' &&
      ev.targetId === asherId &&
      ev.tick === tick
    ) {
      return true;
    }
  }
  return false;
}

function hasLivingSummonedEscort(ashers: readonly Asher[], bossId: number): boolean {
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (!a.isBoss && a.hp > 0 && a.summonerBossId === bossId) {
      return true;
    }
  }
  return false;
}

function syncTidebringerShieldTetherCount(
  state: SimState,
  asher: Asher,
  events: SimEvent[],
): void {
  const prevCount = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.activeTetherCount ?? 0, 0, 0, 16)),
  );
  const maxLinks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.shieldTetherMaxLinks ?? 0, 0, 0, 16)),
  );
  let nextCount = 0;
  if (maxLinks > 0 && tetherEscortScratch.length > 0) {
    for (let ei = 0; ei < tetherEscortScratch.length; ei += 1) {
      const escort = tetherEscortScratch[ei]!;
      if (escort.hp > 0 && escort.summonerBossId === asher.id) {
        nextCount += 1;
        if (nextCount >= maxLinks) {
          break;
        }
      }
    }
  }
  asher.activeTetherCount = nextCount;
  if (prevCount > 0 && nextCount === 0) {
    events.push({
      type: 'boss_ability',
      tick: state.tick,
      targetId: asher.id,
      kind: asher.kind,
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: asher.x,
      y: asher.y,
      value: 0,
      counterplayBreak: false,
    });
  } else if (prevCount === 0 && nextCount > 0) {
    events.push({
      type: 'boss_ability',
      tick: state.tick,
      targetId: asher.id,
      kind: asher.kind,
      abilityKind: 'shield_tether',
      phase: 'trigger',
      x: asher.x,
      y: asher.y,
      value: nextCount,
    });
  }
}

function decrementBossTicks(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return 0;
  }
  const clamped = raw > 1_000_000 ? 1_000_000 : raw;
  return clamped > 1 ? clamped - 1 : 0;
}

export function stepTidebringerAbilities(
  state: SimState,
  events: SimEvent[],
  callbacks: TidebringerAbilityCallbacks,
  activeBosses?: readonly Asher[],
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
): void {
  if (!(state.hp > 0)) {
    return;
  }
  if (activeBosses !== undefined && activeBosses.length === 0) {
    return;
  }
  clearScratchArray(tidebringerScratch);
  clearScratchArray(tetherEscortScratch);
  try {
    if (activeBosses !== undefined) {
      let needsTetherEscortScan = false;
      for (let i = 0; i < activeBosses.length; i += 1) {
        const a = activeBosses[i]!;
        if (!(a.hp > 0) || a.tidebringerId === undefined) {
          continue;
        }
        // Zero-GC inline deduplication so duplicate entries ([boss, boss]) never double-step cooldowns
        // or falsely clear freshly summoned P1 shield tethers on entrance tick.
        let isDup = false;
        for (let j = 0; j < tidebringerScratch.length; j += 1) {
          const existing = tidebringerScratch[j]!;
          if (existing === a || existing.id === a.id) {
            isDup = true;
            break;
          }
        }
        if (isDup) {
          continue;
        }
        tidebringerScratch.push(a);
        if (
          (a.shieldTetherReduction ?? 0) > 0 &&
          (a.phaseTransitionTicks ?? 0) <= 0 &&
          !isBossEntering(a) &&
          (a.formIndex !== 1 || a.phase1SummonTriggered === true)
        ) {
          needsTetherEscortScan = true;
        }
      }
      if (tidebringerScratch.length === 0) {
        return;
      }
      if (needsTetherEscortScan) {
        const ashers = state.ashers;
        for (let i = 0; i < ashers.length; i += 1) {
          const a = ashers[i]!;
          if (
            a.hp > 0 &&
            a.tidebringerId === undefined &&
            !a.isBoss &&
            a.summonerBossId !== undefined &&
            a.y + a.radius > TOP_ENGAGE_Y
          ) {
            tetherEscortScratch.push(a);
          }
        }
      }
    } else {
      const ashers = state.ashers;
      for (let i = 0; i < ashers.length; i += 1) {
        const a = ashers[i]!;
        if (!(a.hp > 0)) {
          continue;
        }
        if (a.tidebringerId !== undefined) {
          tidebringerScratch.push(a);
        } else if (!a.isBoss && a.summonerBossId !== undefined && a.y + a.radius > TOP_ENGAGE_Y) {
          tetherEscortScratch.push(a);
        }
      }
      if (tidebringerScratch.length === 0) {
        return;
      }
    }

    for (let i = 0; i < tidebringerScratch.length; i += 1) {
      const asher = tidebringerScratch[i]!;
      if (!(asher.hp > 0) || asher.tidebringerId === undefined) {
        continue;
      }

      if ((asher.phaseTransitionTicks ?? 0) > 0) {
        asher.vx = 0;
        asher.vy = 0;
        continue;
      }

      if ((asher.chargeInterruptStaggerTicks ?? 0) > 0) {
        asher.vx = 0;
        asher.vy = 0;
        // [R32-2] Stagger is a non-invulnerable punish interval; keep shield tether count in sync
        // so escorts breaching the defense line never leave stale tether damage reduction on the Boss.
        if (
          !isBossEntering(asher) &&
          (asher.shieldTetherReduction ?? 0) > 0 &&
          (asher.formIndex !== 1 || asher.phase1SummonTriggered === true)
        ) {
          syncTidebringerShieldTetherCount(state, asher, events);
        }
        continue;
      }

      if (isBossEntering(asher)) {
        asher.vx = 0;
        asher.vy = Math.max(
          MIN_BOSS_ENTRANCE_SPEED,
          sanitizeFinite(asher.speed, 0, 0, 5_000) * BOSS_ENTRANCE_SPEED_MULT,
        );
        continue;
      }

      const def = resolveTidebringerDef(asher.tidebringerId);
      const phase = def?.phases[asher.formIndex - 1];
      if (def === undefined || phase === undefined) {
        continue;
      }

      // Trigger Phase 1 onEnterCount summons once right after entrance completes
      if (asher.formIndex === 1 && asher.phase1SummonTriggered !== true) {
        ensurePhase1EntranceSummon(state, asher, phase, events, callbacks.summonHelpers);
      } else if ((asher.shieldTetherReduction ?? 0) > 0) {
        syncTidebringerShieldTetherCount(state, asher, events);
      }

      // Periodic escort summoning
      const resolvedSummon = resolveTidebringerPhaseSummon(def.id, phase);
      if (
        resolvedSummon !== undefined &&
        resolvedSummon.periodicCount > 0 &&
        (asher.summonedInPhaseCount ?? 0) < resolvedSummon.maxTotalSummons
      ) {
        const nextSummonCd = decrementBossTicks(asher.summonCooldownTicks);
        asher.summonCooldownTicks = nextSummonCd;
        if (nextSummonCd <= 0) {
          const spawned = spawnTidebringerSummons(
            state,
            asher,
            resolvedSummon,
            resolvedSummon.periodicCount,
            events,
            callbacks.summonHelpers,
          );
          if ((asher.summonedInPhaseCount ?? 0) < resolvedSummon.maxTotalSummons) {
            asher.summonCooldownTicks = Math.max(
              1,
              Math.round(resolvedSummon.intervalSec * TICK_RATE),
            );
          } else if (
            spawned > 0 &&
            isBarrageCoreExposureBoss(asher) &&
            asher.formIndex === 2 &&
            resolvedSummon.ashlingId === 'ash-warder'
          ) {
            // [R65-#4] Arm the final 1.0s (60-tick) twin fissure-husk Law-2 swarm surge
            // after the 4th ash-warder deploys so all 4 warder deployments receive their surge.
            asher.summonCooldownTicks = ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS;
          } else {
            asher.summonCooldownTicks = 0;
          }
        } else if (
          isBarrageCoreExposureBoss(asher) &&
          asher.formIndex === 2 &&
          resolvedSummon.ashlingId === 'ash-warder'
        ) {
          // [R62-C5-1] 1.0s into each P2 summon cycle (after #9 ash-warder deploys), surge twin
          // fissure-husk splitters (bulwarkAura === undefined) onto clear flanks so Law 2's +15%
          // speed & 15% DR AND #9 ash-warder's 32% Bulwark aura genuinely synergize even on an
          // empty road after native T20 tide spawns finish — while keeping P2 entry bit-identical.
          const fullSummonTicks = Math.max(1, Math.round(resolvedSummon.intervalSec * TICK_RATE));
          const swarmSurgeTick = fullSummonTicks - ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS;
          if (swarmSurgeTick > 0 && nextSummonCd === swarmSurgeTick) {
            const savedCount = asher.summonedInPhaseCount ?? 0;
            asher.summonedInPhaseCount = 0;
            try {
              spawnTidebringerSummons(
                state,
                asher,
                ASHENCROWN_P2_SWARM_SURGE_SUMMON,
                ASHENCROWN_P2_SWARM_SURGE_COUNT,
                events,
                callbacks.summonHelpers,
              );
            } finally {
              asher.summonedInPhaseCount = savedCount;
            }
          }
        }
      } else if (
        isBarrageCoreExposureBoss(asher) &&
        asher.formIndex === 2 &&
        resolvedSummon !== undefined &&
        resolvedSummon.ashlingId === 'ash-warder' &&
        asher.summonCooldownTicks !== undefined &&
        Number.isFinite(asher.summonCooldownTicks) &&
        asher.summonCooldownTicks > 0
      ) {
        // [R65-#4] Complete the final 4th ash-warder's 1.0s-later twin fissure-husk Law-2 surge
        // ONCE and leave summonCooldownTicks === 0 so it never loops.
        const nextFinalSurgeCd = decrementBossTicks(asher.summonCooldownTicks);
        asher.summonCooldownTicks = nextFinalSurgeCd;
        if (nextFinalSurgeCd <= 0) {
          const savedCount = asher.summonedInPhaseCount ?? 0;
          asher.summonedInPhaseCount = 0;
          try {
            spawnTidebringerSummons(
              state,
              asher,
              ASHENCROWN_P2_SWARM_SURGE_SUMMON,
              ASHENCROWN_P2_SWARM_SURGE_COUNT,
              events,
              callbacks.summonHelpers,
            );
          } finally {
            asher.summonedInPhaseCount = savedCount;
          }
        }
      }

      // [R57-C5-1 / R58-C5-2] Clear standoff once all finite escorts in any non-barrage standoff
      // phase (Veilcaster P1 shieldTether + Ironspine P2 / Breachfang P2 / Ashencrown P1 heat_flare)
      // have been summoned and eliminated so the Boss marches down to threaten the defense line
      // instead of parking at 0 hull DPS indefinitely; transitionTidebringerPhase restores nextPhase.stopRange.
      if (
        (asher.stopRange ?? 0) > 0 &&
        phase.pressure?.kind !== 'ranged_barrage' &&
        resolvedSummon !== undefined &&
        (asher.summonedInPhaseCount ?? 0) >= resolvedSummon.maxTotalSummons &&
        (phase.shieldTether !== undefined
          ? (asher.activeTetherCount ?? 0) === 0
          : !hasLivingSummonedEscort(state.ashers, asher.id))
      ) {
        asher.stopRange = 0;
        if (isBarrageCoreExposureBoss(asher)) {
          const siegeSpeed = Number(
            (ASHENCROWN_P1_EXHAUSTED_ADVANCE_SPEED_ROAD * ROAD_TO_WORLD_SCALE).toFixed(4),
          );
          if (Number.isFinite(asher.speed) && asher.speed > siegeSpeed) {
            asher.speed = siegeSpeed;
          }
        }
      }

      // Brief stagger pause on the exact tick a charge_interrupt fires (no invulnerability)
      if (wasChargeInterruptedThisTick(events, state.tick, asher.id)) {
        asher.vy = 0;
        continue;
      }

      // Phase-specific pressure mechanic
      const pressure = phase.pressure;
      if (pressure?.kind === 'heat_flare') {
        asher.vy = asher.speed;
        if (asher.telegraphKind === 'heat_flare') {
          const nextTele = decrementBossTicks(asher.telegraphTicksLeft);
          asher.telegraphTicksLeft = nextTele;
          if (nextTele <= 0) {
            asher.telegraphKind = null;
            asher.telegraphTicksLeft = 0;
            asher.telegraphTotalTicks = 0;
            asher.telegraphDamageTaken = 0;
            asher.telegraphShieldDamageTaken = 0;
            asher.pressureCooldownTicks = Math.max(
              1,
              Math.round(pressure.intervalSec * TICK_RATE),
            );
            const turret = state.turret;
            const rawVentCool = computeHeatFlareVentCoolAmount(pressure.turretHeatAdd);
            const heatFlareVentDeflected =
              rawVentCool > 0 &&
              !exitedOverheatThisTick(events, state.tick) &&
              isTurretHeatFlareVentReady(turret);
            if (heatFlareVentDeflected) {
              const currentHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
              const ventCool = Math.min(currentHeat, rawVentCool);
              if (ventCool > 0 && !isExpansionCoolingRefundBlocked(state, ventCool)) {
                turret.heat = Math.max(0, currentHeat - ventCool);
                syncTurretRedlineZoneAfterVent(state);
              }
              applyHeatFlareVentBackwashSnare(state.ashers, state.tick);
              let shieldBrokenByBackfire = false;
              let actualShieldDrain = 0;
              let actualHpDrain = 0;
              if (isBarrageCoreExposureBoss(asher) && Number.isFinite(asher.maxHp) && asher.maxHp > 0) {
                const safeMaxHp = sanitizeFinite(asher.maxHp, 1, 1);
                let backfireBudget = Math.round(safeMaxHp * ASHENCROWN_HEAT_FLARE_VENT_BACKFIRE_RATIO);
                if (backfireBudget > 0 && Number.isFinite(asher.shield) && asher.shield > 0) {
                  const shieldBefore = asher.shield;
                  const shieldDrain = Math.min(shieldBefore, backfireBudget);
                  asher.shield = Math.max(0, shieldBefore - shieldDrain);
                  actualShieldDrain = Math.max(0, shieldBefore - asher.shield);
                  backfireBudget -= actualShieldDrain;
                  shieldBrokenByBackfire = shieldBefore > 0 && asher.shield <= 0;
                }
                if (backfireBudget > 0 && Number.isFinite(asher.hp)) {
                  const nextPhase =
                    def !== undefined && asher.formIndex >= 1 && asher.formIndex < def.phases.length
                      ? def.phases[asher.formIndex]
                      : undefined;
                  const minHpFloor =
                    nextPhase !== undefined
                      ? Math.max(
                          1,
                          Math.ceil(
                            safeMaxHp *
                              clamp(sanitizeFinite(nextPhase.hpThresholdRatio, 0, 0, 1), 0, 1),
                          ) + 1,
                        )
                      : 1;
                  if (asher.hp > minHpFloor) {
                    const hpBefore = asher.hp;
                    asher.hp = Math.max(minHpFloor, hpBefore - backfireBudget);
                    actualHpDrain = Math.max(0, hpBefore - asher.hp);
                  }
                }
                if (actualShieldDrain + actualHpDrain > 0) {
                  asher.hitFlashMs = Math.max(sanitizeFinite(asher.hitFlashMs, 0, 0, 1000), 100);
                }
                if ((asher.stopRange ?? 0) <= 0 && Number.isFinite(asher.y)) {
                  const prevY = asher.y;
                  const pushPx = ASHENCROWN_HEAT_FLARE_VENT_PUSHBACK_ROAD_UNITS * ROAD_TO_WORLD_SCALE;
                  const bossHudBottom = hasTidebringerRuleOverride(asher) ? 140 : 118;
                  const safeRadius = sanitizeFinite(asher.radius, 0, 0, 200);
                  const minBossY = Math.max(BOSS_ENGAGE_Y, bossHudBottom + safeRadius);
                  const floorY = Math.min(prevY, minBossY);
                  const rawTargetY = Math.max(floorY, prevY - pushPx);
                  asher.y = clampBossPushbackYAgainstBosses(state.ashers, asher, rawTargetY, prevY);
                  if (asher.y < prevY - 1e-6) {
                    clearOverlappedAshersAfterBossRecoil(state, asher, callbacks.summonHelpers);
                  }
                }
              }
              const roundedBackfireShield = Math.round(actualShieldDrain);
              const roundedBackfireHp = Math.round(actualHpDrain);
              events.push({
                type: 'boss_ability',
                tick: state.tick,
                targetId: asher.id,
                kind: asher.kind,
                abilityKind: 'heat_flare',
                phase: 'trigger',
                x: asher.x,
                y: asher.y,
                value: 0,
                ...(roundedBackfireShield > 0 ? { backfireShieldDamage: roundedBackfireShield } : {}),
                ...(roundedBackfireHp > 0 ? { backfireHpDamage: roundedBackfireHp } : {}),
                counterplayBreak: true,
              });
              if (shieldBrokenByBackfire) {
                callbacks.onBossShieldBroken?.(state, asher, events);
              }
            } else {
              events.push({
                type: 'boss_ability',
                tick: state.tick,
                targetId: asher.id,
                kind: asher.kind,
                abilityKind: 'heat_flare',
                phase: 'trigger',
                x: asher.x,
                y: asher.y,
                value: pressure.turretHeatAdd,
                counterplayBreak: false,
              });
              callbacks.applyTurretHeatFlare(state, pressure.turretHeatAdd, events);
              if (!(state.hp > 0)) {
                break;
              }
            }
          }
        } else {
          const nextCd = decrementBossTicks(asher.pressureCooldownTicks);
          asher.pressureCooldownTicks = nextCd;
          if (nextCd <= 0) {
            const totalTicks = Math.max(1, Math.round(pressure.telegraphSec * TICK_RATE));
            asher.telegraphKind = 'heat_flare';
            asher.telegraphTicksLeft = totalTicks;
            asher.telegraphTotalTicks = totalTicks;
            asher.telegraphDamageTaken = 0;
            asher.telegraphShieldDamageTaken = 0;
            events.push({
              type: 'boss_ability',
              tick: state.tick,
              targetId: asher.id,
              kind: asher.kind,
              abilityKind: 'heat_flare',
              phase: 'telegraph',
              x: asher.x,
              y: asher.y,
              value: pressure.turretHeatAdd,
            });
          }
        }
      } else if (pressure?.kind === 'lunge_surge') {
        const canReachWallLunge = (asher.stopRange ?? 0) <= 0;
        const isWallLungeBoss = canReachWallLunge && asher.y >= state.world.defenseLineY - 1e-6;
        const surgeVy =
          sanitizeFinite(asher.speed, 0, 0, 5_000) *
          sanitizeFinite(pressure.speedMultiplier, 1, 0, 20);
        if (asher.surgeTicksLeft !== undefined && !Number.isFinite(asher.surgeTicksLeft)) {
          asher.surgeTicksLeft = 0;
          asher.kbResist = clamp(sanitizeFinite(phase.knockbackResist, 0, 0, 1), 0, 1);
        }
        if ((asher.surgeTicksLeft ?? 0) > 0) {
          const nextSurge = Math.max(
            0,
            Math.trunc(sanitizeFinite(asher.surgeTicksLeft!, 0, 0, 1_000_000)) - 1,
          );
          const stepKbResist =
            nextSurge <= 0 ? phase.knockbackResist : pressure.surgeKnockbackResist;
          const predictedNextY =
            asher.y +
            surgeVy * computeBossEffectiveSnareMult(asher, stepKbResist, nextSurge > 0) * FIXED_DT;
          const willReachWallThisTick =
            canReachWallLunge &&
            Number.isFinite(predictedNextY) &&
            predictedNextY >= state.world.defenseLineY - 1e-6;
          if (isWallLungeBoss || willReachWallThisTick) {
            // [R59-C2-1 R2] Detect mid-surge arrival at defenseLineY on arrival Tick T itself
            // (matching engine.ts:19661 effective snare step): clear surgeTicksLeft, restore
            // phase.knockbackResist & pressureCooldownTicks immediately before engine.ts melee
            // / Counter-Salvo / Bulwark Slam / Tick T+1 turret knockback run.
            const fullInterval = Math.max(
              1,
              Math.trunc(
                sanitizeFinite(asher.meleeAttackIntervalTicks ?? 120, 120, 1, 1_000_000),
              ),
            );
            const currentMeleeCd = Math.max(
              0,
              Math.trunc(sanitizeFinite(asher.meleeAttackCooldownTicks ?? 0, 0, 0, 1_000_000)),
            );
            asher.surgeTicksLeft = 0;
            asher.y = state.world.defenseLineY;
            asher.vy = 0;
            asher.kbResist = phase.knockbackResist;
            asher.pressureCooldownTicks = Math.max(
              1,
              Math.round(pressure.intervalSec * TICK_RATE),
            );
            if (!isWallLungeBoss || currentMeleeCd !== fullInterval) {
              asher.meleeAttackCooldownTicks = 1;
            }
          } else {
            asher.kbResist = pressure.surgeKnockbackResist;
            asher.vy = surgeVy;
            asher.surgeTicksLeft = nextSurge;
            if (nextSurge <= 0) {
              asher.kbResist = phase.knockbackResist;
              asher.pressureCooldownTicks = Math.max(
                1,
                Math.round(pressure.intervalSec * TICK_RATE),
              );
            }
          }
        } else if (asher.telegraphKind === 'lunge_surge') {
          const nextTele = decrementBossTicks(asher.telegraphTicksLeft);
          asher.telegraphTicksLeft = nextTele;
          if (nextTele <= 0) {
            asher.telegraphKind = null;
            asher.telegraphTicksLeft = 0;
            asher.telegraphTotalTicks = 0;
            asher.telegraphDamageTaken = 0;
            asher.telegraphShieldDamageTaken = 0;
            events.push({
              type: 'boss_ability',
              tick: state.tick,
              targetId: asher.id,
              kind: asher.kind,
              abilityKind: 'lunge_surge',
              phase: 'trigger',
              x: asher.x,
              y: asher.y,
              value: pressure.speedMultiplier,
            });
            const surgeTicks = Math.max(1, Math.round(pressure.durationSec * TICK_RATE));
            const nextSurge = Math.max(0, surgeTicks - 1);
            const stepKbResist =
              nextSurge <= 0 ? phase.knockbackResist : pressure.surgeKnockbackResist;
            const predictedNextY =
              asher.y +
              surgeVy *
                computeBossEffectiveSnareMult(asher, stepKbResist, nextSurge > 0) *
                FIXED_DT;
            const willReachWallThisTick =
              canReachWallLunge &&
              Number.isFinite(predictedNextY) &&
              predictedNextY >= state.world.defenseLineY - 1e-6;
            if (isWallLungeBoss || willReachWallThisTick) {
              // [R58-C5-1 / R59-C2-1 R2] Wall-pinned & near-wall lunge_surge triggers complete
              // directly into an immediate single wall-ram contact slam on Tick T (zero stale surge).
              asher.surgeTicksLeft = 0;
              asher.y = state.world.defenseLineY;
              asher.vy = 0;
              asher.kbResist = phase.knockbackResist;
              asher.pressureCooldownTicks = Math.max(
                1,
                Math.round(pressure.intervalSec * TICK_RATE),
              );
              asher.meleeAttackCooldownTicks = 1;
            } else {
              asher.surgeTicksLeft = nextSurge;
              asher.kbResist = pressure.surgeKnockbackResist;
              asher.vy = surgeVy;
              if (asher.surgeTicksLeft <= 0) {
                asher.kbResist = phase.knockbackResist;
                asher.pressureCooldownTicks = Math.max(
                  1,
                  Math.round(pressure.intervalSec * TICK_RATE),
                );
              }
            }
            if (
              pressure.launchTurretHeatAdd !== undefined &&
              Number.isFinite(pressure.launchTurretHeatAdd) &&
              pressure.launchTurretHeatAdd > 0
            ) {
              const clampedLaunchHeat = sanitizeFinite(pressure.launchTurretHeatAdd, 0, 0, 40);
              if (clampedLaunchHeat > 0) {
                callbacks.applyTurretHeatFlare(state, clampedLaunchHeat, events);
              }
              if (state.hp <= 0) {
                break;
              }
              // [R61-C2-1] If launch heat tripped #04 overheat_blast and knocked a wall-lunge
              // Boss back off defenseLineY, restore march velocity & half-interval melee cooldown
              // so the Boss neither stalls mid-air (vy = 0) nor carries an armed 0-cd wall slam.
              if (
                (isWallLungeBoss || willReachWallThisTick) &&
                asher.hp > 0 &&
                (asher.phaseTransitionTicks ?? 0) <= 0 &&
                (asher.chargeInterruptStaggerTicks ?? 0) <= 0 &&
                asher.y < state.world.defenseLineY - 1e-6
              ) {
                asher.vy = sanitizeFinite(asher.speed, 0, 0, 5_000);
                const rawInterval = asher.meleeAttackIntervalTicks;
                const safeMeleeInterval =
                  rawInterval !== undefined && Number.isFinite(rawInterval) && rawInterval > 0
                    ? Math.max(1, Math.min(1_000_000, Math.trunc(rawInterval)))
                    : 120;
                // Floor at >= 2 ticks pre-step so stepAshersAndBreaches's same-tick -1 decrement
                // leaves post-step meleeAttackCooldownTicks >= 1 (zero same-tick/0-cd wall slam).
                asher.meleeAttackCooldownTicks = Math.max(2, Math.round(safeMeleeInterval * 0.5));
              }
            }
          } else {
            asher.vy = 0;
            asher.kbResist = phase.knockbackResist;
            if (isWallLungeBoss) {
              // [R58-C5-1] Hold melee cooldown while bracing at defenseLineY so wall lunge_surge
              // telegraphs never deal melee hits while visibly stationary (vy = 0).
              asher.meleeAttackCooldownTicks = Math.max(
                2,
                Math.trunc(sanitizeFinite(asher.meleeAttackCooldownTicks ?? 1, 1, 0, 1_000_000)) +
                  1,
              );
            }
          }
        } else {
          asher.kbResist = phase.knockbackResist;
          const nextCd = decrementBossTicks(asher.pressureCooldownTicks);
          asher.pressureCooldownTicks = nextCd;
          // [R57-C5-2 / R58-C5-1] Allow lunge_surge telegraphs at defenseLineY so wall-pinned
          // Bosses brace (vy=0, melee held) and keep chargeInterrupt burst + 70u-105u wall
          // pushback alive, completing un-interrupted into an immediate wall-ram contact slam.
          if (nextCd <= 0) {
            const totalTicks = Math.max(1, Math.round(pressure.telegraphSec * TICK_RATE));
            asher.telegraphKind = 'lunge_surge';
            asher.telegraphTicksLeft = totalTicks;
            asher.telegraphTotalTicks = totalTicks;
            asher.telegraphDamageTaken = 0;
            asher.telegraphShieldDamageTaken = 0;
            asher.vy = 0;
            if (isWallLungeBoss) {
              asher.meleeAttackCooldownTicks = Math.max(
                2,
                Math.trunc(sanitizeFinite(asher.meleeAttackCooldownTicks ?? 1, 1, 0, 1_000_000)) +
                  1,
              );
            }
            events.push({
              type: 'boss_ability',
              tick: state.tick,
              targetId: asher.id,
              kind: asher.kind,
              abilityKind: 'lunge_surge',
              phase: 'telegraph',
              x: asher.x,
              y: asher.y,
              value: pressure.speedMultiplier,
            });
          } else {
            asher.vy = asher.speed;
          }
        }
      } else if (pressure?.kind === 'ranged_barrage') {
        asher.vy = asher.speed;
        const rangeWorld = pressure.range * ROAD_TO_WORLD_SCALE;
        const barrageWallLimitY = state.world.defenseLineY - 2;
        const safeAdvanceStepY = sanitizeFinite(asher.speed, 0, 0, 5_000) * FIXED_DT;
        const isWallMeleeBarrageBoss =
          (asher.stopRange ?? 0) <= 0 && asher.y >= state.world.defenseLineY - 1e-6;
        if (asher.telegraphKind === 'ranged_barrage') {
          const nextTele = decrementBossTicks(asher.telegraphTicksLeft);
          asher.telegraphTicksLeft = nextTele;
          if (nextTele <= 0) {
            asher.telegraphKind = null;
            asher.telegraphTicksLeft = 0;
            asher.telegraphTotalTicks = 0;
            asher.telegraphDamageTaken = 0;
            asher.telegraphShieldDamageTaken = 0;
            restoreTidebringerPhaseDefenseStats(asher, phase);
            // [R57-C5-2] Allow ranged_barrage completion at wall (y >= barrageWallLimitY) whenever
            // within rangeWorld so wall-pinned stopRange:0 barrage Bosses (Veilcaster P3) retain
            // their repeatable chargeInterrupt + pushback loop while keeping #89A approach bracing.
            if (state.world.defenseLineY - asher.y <= rangeWorld + 1e-6) {
              if (
                isWallMeleeBarrageBoss ||
                ((asher.stopRange ?? 0) <= 0 &&
                  asher.y + safeAdvanceStepY >= state.world.defenseLineY - 1e-6)
              ) {
                // Hold melee off on the barrage trigger tick so wall-pinned stopRange:0 Bosses
                // never double-dip melee + barrage on the same tick.
                asher.meleeAttackCooldownTicks = Math.max(
                  2,
                  Math.trunc(sanitizeFinite(asher.meleeAttackCooldownTicks ?? 1, 1, 0, 1_000_000)) +
                    1,
                );
              }
              asher.pressureCooldownTicks = Math.max(
                1,
                Math.round(pressure.intervalSec * TICK_RATE),
              );
              events.push({
                type: 'boss_ability',
                tick: state.tick,
                targetId: asher.id,
                kind: asher.kind,
                abilityKind: 'ranged_barrage',
                phase: 'trigger',
                x: asher.x,
                y: asher.y,
                value: pressure.projectileCount,
              });
              callbacks.applyRangedBarrageDamage(
                state,
                asher,
                pressure.projectileCount * pressure.damagePerHit,
                events,
                pressure.projectileCount,
                cardPoolOverride,
              );
              if (!(state.hp > 0)) {
                break;
              }
            } else {
              asher.pressureCooldownTicks = Math.max(
                1,
                Math.round(pressure.telegraphSec * TICK_RATE),
              );
            }
          } else {
            // [R54-C5-2 / R57-C5-2] Stop-range-0 barrage bosses (Veilcaster P3) keep marching
            // mid-road during telegraph, but approach-brace before defenseLineY - 2 so a mid-road
            // telegraph never steps into melee contact before firing; once parked at defenseLineY,
            // hold melee cooldown so wall barrages never double-dip with contact strikes.
            if (
              (asher.stopRange ?? 0) <= 0 &&
              asher.y + safeAdvanceStepY >= barrageWallLimitY - 1e-6
            ) {
              asher.vy = 0;
            }
            if (isWallMeleeBarrageBoss) {
              asher.meleeAttackCooldownTicks = Math.max(
                2,
                Math.trunc(sanitizeFinite(asher.meleeAttackCooldownTicks ?? 1, 1, 0, 1_000_000)) +
                  1,
              );
            }
            applyBarrageCoreExposure(asher, phase);
          }
        } else {
          const nextCd = decrementBossTicks(asher.pressureCooldownTicks);
          asher.pressureCooldownTicks = nextCd;
          if (
            nextCd <= 0 &&
            state.world.defenseLineY - asher.y <= rangeWorld + 1e-6
          ) {
            const totalTicks = Math.max(1, Math.round(pressure.telegraphSec * TICK_RATE));
            asher.telegraphKind = 'ranged_barrage';
            asher.telegraphTicksLeft = totalTicks;
            asher.telegraphTotalTicks = totalTicks;
            asher.telegraphDamageTaken = 0;
            asher.telegraphShieldDamageTaken = 0;
            if (
              (asher.stopRange ?? 0) <= 0 &&
              asher.y + safeAdvanceStepY >= barrageWallLimitY - 1e-6
            ) {
              asher.vy = 0;
            }
            if (isWallMeleeBarrageBoss) {
              asher.meleeAttackCooldownTicks = Math.max(
                2,
                Math.trunc(sanitizeFinite(asher.meleeAttackCooldownTicks ?? 1, 1, 0, 1_000_000)) +
                  1,
              );
            }
            applyBarrageCoreExposure(asher, phase);
            events.push({
              type: 'boss_ability',
              tick: state.tick,
              targetId: asher.id,
              kind: asher.kind,
              abilityKind: 'ranged_barrage',
              phase: 'telegraph',
              x: asher.x,
              y: asher.y,
              value: pressure.projectileCount,
            });
          }
        }
      } else if (asher.vy !== asher.speed) {
        asher.vy = asher.speed;
      }
    }
  } finally {
    clearScratchArray(tidebringerScratch);
    clearScratchArray(tetherEscortScratch);
  }
}
