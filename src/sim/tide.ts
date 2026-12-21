import {
  ASHLING_ELITE_DEBUT_TIDE,
  EXPANSION_ELITE_SCHEDULE,
  type AshlingEliteTideSchedule,
} from '../data/ashlingsExpansion.ts';
import type { AnyUpgradeCardDef } from '../data/cardsExpansion.ts';
import {
  TIDEBRINGERS,
  TIDEBRINGER_BY_ID,
  TIDEBRINGER_BY_TIDE,
  TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
  getTidebringerWarningLeadTicks,
} from '../data/tidebringers.ts';
import { TIDES } from '../data/tides.ts';
import {
  MAX_TOTAL_ASHERS,
  applyEliteAffixToSpec,
  isEliteAffixAllowedOnTide,
  resolveAshlingDefById,
  resolveExpansionTideSpawnGroups,
  resolveShieldBlocksPierce,
  resolveUnshieldedHardness,
} from './ashlings.ts';
import type {
  AshlingDef,
  FieldTuningDef,
  TidebringerDef,
  TidebringerId,
  TidebringerPhaseDef,
  TidebringerSummonDef,
} from '../data/types.ts';
import {
  applyVolatileAshfallOnSpawnExpansion,
  computeStormPylonSpitterStopRangeExpansion,
  convertHullHealToBarrierExpansion,
  getExpansionEnemyVitalityMult,
  getExpansionExtraSpittersForTide,
  onBeginTideExpansion,
  resolveRailCorridorSpawnXExpansion,
} from './cardsExpansion.ts';
import {
  ARMOR_HARDNESS_SCALE,
  BASE_HIT_FLASH_MS,
  BOSS_COLOSSAL_RADIUS_SCALE,
  BOSS_CORRIDOR_HALF_WIDTH,
  BOSS_ENGAGE_Y,
  BOSS_ENTRANCE_SPEED_MULT,
  BOSS_MIN_COLOSSAL_RADIUS,
  DEFAULT_ASHER_SPEC,
  DEFAULT_INTERMISSION_TICKS,
  DEFAULT_TIDE_CLEAR_REPAIR,
  HIT_FLASH_HARDNESS_FACTOR,
  MIN_BOSS_ENTRANCE_SPEED,
  MIN_MOVING_ASHER_SPEED,
  POST_CLEAR_PAUSE_TICKS,
  ROAD_TO_WORLD_SCALE,
  SHIELD_HARDNESS_BONUS,
  TICK_RATE,
  clearScratchArray,
} from './constants.ts';
import { nextFloat, nextRange } from './rng.ts';
import {
  applyFieldTuning,
  applyUpgradeCard,
  normalizeHp,
  recordOfferedRuleCards,
  resolveDraftOfferKind,
  rollFieldTuningChoices,
  rollUpgradeChoices,
} from './upgrades.ts';
import type {
  Asher,
  AsherSpec,
  BulwarkAuraSpec,
  EnrageSpec,
  PendingSpawn,
  SimEvent,
  SimState,
  TideConfig,
  TideProvider,
  TideSpawnGroup,
  TideState,
} from './types.ts';

export const HIGHWAY_LANES: readonly number[] = [105, 188, 270, 352, 435];

const BOSS_SPAWN_SHIFT_HALF_WIDTH = 60;
const CORRIDOR_FLANK_OFFSETS: readonly number[] = [0, 0.25, 0.5, 0.75];
const FREE_LANE_OFFSETS: readonly number[] = [0, 1 / 7, -1 / 7, 2 / 7, -2 / 7, 3 / 7, -3 / 7];
const spawnCandidatesScratch: number[] = [];
const entryBandAshersScratch: Asher[] = [];
const MAX_ENTRY_DEFER_TICKS = 600;
const FORCED_SPAWN_MIN_RATIO = 0.85;
const FORCED_SPAWN_CLEAN_RATIO = 0.98;
const FORCED_SPAWN_MAX_ROWS = 16;
const ON_TIME_FALLBACK_MIN_RATIO = 0.70;
const FAST_FORWARD_MS_PER_TIDE = 24_000;

let forcedSpawnXScratch = 0;
let forcedSpawnYScratch = 0;

export function computeSpawnSlotMinRatio(
  ashers: readonly Asher[],
  candX: number,
  candY: number,
  radius: number,
  cutoffRatio = Number.NEGATIVE_INFINITY,
): number {
  if (
    !Number.isFinite(candX) ||
    !Number.isFinite(candY) ||
    !Number.isFinite(radius) ||
    !(radius >= 0)
  ) {
    return 0;
  }
  let minRatioSq = Number.POSITIVE_INFINITY;
  const cutoffRatioSq =
    cutoffRatio > 0
      ? cutoffRatio * cutoffRatio
      : cutoffRatio === 0
        ? 0
        : Number.NEGATIVE_INFINITY;
  const asherLen = ashers.length;
  for (let ai = 0; ai < asherLen; ai += 1) {
    const other = ashers[ai]!;
    const ox = other.x;
    const oy = other.y;
    const or = other.radius;
    if (
      !Number.isFinite(ox) ||
      !Number.isFinite(oy) ||
      !Number.isFinite(or) ||
      !(or >= 0)
    ) {
      continue;
    }
    const sumR = radius + or;
    if (!(sumR > 0)) {
      continue;
    }
    const maxAxis = sumR * 1.05;
    const dy = candY - oy;
    const dx = candX - ox;
    let nx: number;
    let ny: number;
    if (Number.isFinite(maxAxis) && Number.isFinite(dx) && Number.isFinite(dy)) {
      const absDy = dy < 0 ? -dy : dy;
      if (absDy >= maxAxis) {
        continue;
      }
      const absDx = dx < 0 ? -dx : dx;
      if (absDx >= maxAxis) {
        continue;
      }
      nx = dx / sumR;
      ny = dy / sumR;
    } else {
      const maxR = radius > other.radius ? radius : other.radius;
      const sumNorm = radius / maxR + other.radius / maxR;
      nx = (candX / maxR - other.x / maxR) / sumNorm;
      ny = (candY / maxR - other.y / maxR) / sumNorm;
      const absNx = nx < 0 ? -nx : nx;
      const absNy = ny < 0 ? -ny : ny;
      if (absNx >= 1.05 || absNy >= 1.05) {
        continue;
      }
    }
    const ratioSq = nx * nx + ny * ny;
    if (ratioSq < minRatioSq) {
      minRatioSq = ratioSq;
      if (minRatioSq <= cutoffRatioSq) {
        return Math.sqrt(minRatioSq);
      }
    }
  }
  return minRatioSq < Number.POSITIVE_INFINITY
    ? Math.sqrt(minRatioSq)
    : Number.POSITIVE_INFINITY;
}

function resolveForcedTimeoutSpawnPos(
  ashers: readonly Asher[],
  radius: number,
  rawMinX: number,
  rawMaxX: number,
  centerX: number,
  baseX: number,
  avoidCorridor: boolean,
): void {
  const fullLeftFlankMax = Math.max(rawMinX, centerX - BOSS_CORRIDOR_HALF_WIDTH - radius);
  const fullRightFlankMin = Math.min(rawMaxX, centerX + BOSS_CORRIDOR_HALF_WIDTH + radius);
  const hasFullFlanks =
    avoidCorridor && fullLeftFlankMax > rawMinX && fullRightFlankMin < rawMaxX;
  const preferLeft = baseX < centerX;
  const rowStepY = Math.max(radius * 2, 20);
  const fullSpan = Math.max(0, rawMaxX - rawMinX);

  let topMostEdgeY = Number.POSITIVE_INFINITY;
  clearScratchArray(entryBandAshersScratch);
  try {
    const asherLen = ashers.length;
    for (let ai = 0; ai < asherLen; ai += 1) {
      const other = ashers[ai]!;
      if (
        other.hp <= 0 ||
        !Number.isFinite(other.x) ||
        !Number.isFinite(other.y) ||
        !Number.isFinite(other.radius) ||
        other.radius <= 0
      ) {
        continue;
      }
      const topEdge = other.y - other.radius;
      if (topEdge < 0 && topEdge < topMostEdgeY) {
        topMostEdgeY = topEdge;
      }
      if (other.y <= -radius + (radius + other.radius) * 1.15) {
        entryBandAshersScratch.push(other);
      }
    }

    const cutoffFloor = FORCED_SPAWN_MIN_RATIO - 1e-4;
    const cutoffCeil = FORCED_SPAWN_CLEAN_RATIO - 1e-9;

    for (let row = 0; row <= FORCED_SPAWN_MAX_ROWS; row += 1) {
      const candY = -radius - row * rowStepY;
      let rowBestX = rawMinX;
      let rowBestRatio = Number.NEGATIVE_INFINITY;

      if (hasFullFlanks) {
        const pMin = preferLeft ? rawMinX : fullRightFlankMin;
        const pMax = preferLeft ? fullLeftFlankMax : rawMaxX;
        const sMin = preferLeft ? fullRightFlankMin : rawMinX;
        const sMax = preferLeft ? rawMaxX : fullLeftFlankMax;
        const flankSlots = 8;
        const totalSlots = flankSlots * 2;
        for (let slot = 0; slot < totalSlots; slot += 1) {
          const isPrimary = slot < flankSlots;
          const fMin = isPrimary ? pMin : sMin;
          const fMax = isPrimary ? pMax : sMax;
          const candX = fMin + ((fMax - fMin) * (slot % flankSlots)) / (flankSlots - 1);
          const cutoff = Math.min(cutoffCeil, Math.max(cutoffFloor, rowBestRatio + 1e-6));
          const ratio = computeSpawnSlotMinRatio(
            entryBandAshersScratch,
            candX,
            candY,
            radius,
            cutoff,
          );
          if (ratio >= FORCED_SPAWN_CLEAN_RATIO) {
            forcedSpawnXScratch = candX;
            forcedSpawnYScratch = candY;
            return;
          }
          if (ratio > rowBestRatio + 1e-6) {
            rowBestRatio = ratio;
            rowBestX = candX;
          }
        }
      } else {
        const totalSlots = 24;
        const clampedBase = clamp(baseX, rawMinX, rawMaxX);
        const baseSlot =
          fullSpan > 1e-6
            ? clamp(
                Math.round(((clampedBase - rawMinX) / fullSpan) * (totalSlots - 1)),
                0,
                totalSlots - 1,
              )
            : 0;
        let leftSlot = preferLeft ? baseSlot : baseSlot - 1;
        let rightSlot = preferLeft ? baseSlot + 1 : baseSlot;
        let takeLeft = preferLeft;
        for (let visited = 0; visited < totalSlots; visited += 1) {
          let slotIdx: number;
          if (leftSlot < 0) {
            slotIdx = rightSlot;
            rightSlot += 1;
          } else if (rightSlot >= totalSlots) {
            slotIdx = leftSlot;
            leftSlot -= 1;
          } else if (takeLeft) {
            slotIdx = leftSlot;
            leftSlot -= 1;
            takeLeft = false;
          } else {
            slotIdx = rightSlot;
            rightSlot += 1;
            takeLeft = true;
          }
          const candX =
            totalSlots > 1
              ? rawMinX + (fullSpan * slotIdx) / (totalSlots - 1)
              : rawMinX;
          const cutoff = Math.min(cutoffCeil, Math.max(cutoffFloor, rowBestRatio + 1e-6));
          const ratio = computeSpawnSlotMinRatio(
            entryBandAshersScratch,
            candX,
            candY,
            radius,
            cutoff,
          );
          if (ratio >= FORCED_SPAWN_CLEAN_RATIO) {
            forcedSpawnXScratch = candX;
            forcedSpawnYScratch = candY;
            return;
          }
          if (ratio > rowBestRatio + 1e-6) {
            rowBestRatio = ratio;
            rowBestX = candX;
          }
        }
      }

      if (rowBestRatio >= FORCED_SPAWN_MIN_RATIO) {
        forcedSpawnXScratch = rowBestX;
        forcedSpawnYScratch = candY;
        return;
      }
    }

    forcedSpawnYScratch = Number.isFinite(topMostEdgeY)
      ? Math.min(-radius, topMostEdgeY - radius - 2)
      : -radius;
    forcedSpawnXScratch = hasFullFlanks
      ? preferLeft
        ? (rawMinX + fullLeftFlankMax) * 0.5
        : (fullRightFlankMin + rawMaxX) * 0.5
      : clamp(baseX, rawMinX, rawMaxX);
  } finally {
    clearScratchArray(entryBandAshersScratch);
  }
}
const FAST_FORWARD_FINAL_TIDE_TRAP_CARD_ID = 'tide-blood-surge';
const FAST_FORWARD_COLD_BORE_CARD_ID = 'chassis-cold-bore-chamber';
const FAST_FORWARD_OVERHEAT_BLAST_CARD_ID = 'chassis-overheat-blast';
const FAST_FORWARD_KILL_VENT_CARD_ID = 'chassis-kill-vent';
const FAST_FORWARD_TRIFURCATE_CARD_ID = 'ballistics-trifurcate-prism';
const FAST_FORWARD_RICOCHET_CARD_ID = 'ballistics-ricochet-edge';

function computeFastForwardRuleCardPenalty(
  cardId: string,
  appliedUpgrades: readonly string[],
  clearedTide: number,
  targetTide: number,
): number {
  let penalty = 0;

  if (
    cardId === FAST_FORWARD_FINAL_TIDE_TRAP_CARD_ID &&
    clearedTide === targetTide - 1
  ) {
    penalty += 2;
  }

  let hasColdBore = false;
  let hasHeatVent = false;
  let hasTrifurcate = false;
  let hasRicochet = false;
  for (let i = 0; i < appliedUpgrades.length; i += 1) {
    const owned = appliedUpgrades[i]!;
    if (owned === FAST_FORWARD_COLD_BORE_CARD_ID) {
      hasColdBore = true;
    } else if (
      owned === FAST_FORWARD_OVERHEAT_BLAST_CARD_ID ||
      owned === FAST_FORWARD_KILL_VENT_CARD_ID
    ) {
      hasHeatVent = true;
    } else if (owned === FAST_FORWARD_TRIFURCATE_CARD_ID) {
      hasTrifurcate = true;
    } else if (owned === FAST_FORWARD_RICOCHET_CARD_ID) {
      hasRicochet = true;
    }
  }

  if (
    (cardId === FAST_FORWARD_COLD_BORE_CARD_ID && hasHeatVent) ||
    ((cardId === FAST_FORWARD_OVERHEAT_BLAST_CARD_ID ||
      cardId === FAST_FORWARD_KILL_VENT_CARD_ID) &&
      hasColdBore)
  ) {
    penalty += 2;
  }

  if (
    (cardId === FAST_FORWARD_TRIFURCATE_CARD_ID && hasRicochet) ||
    (cardId === FAST_FORWARD_RICOCHET_CARD_ID && hasTrifurcate)
  ) {
    penalty += 2;
  }

  return penalty;
}

const simTideProviderRegistry = new WeakMap<SimState, TideProvider>();

export function registerTideProvider(state: SimState, provider: TideProvider): void {
  simTideProviderRegistry.set(state, provider);
}

export function resolveTideProvider(
  state: SimState,
  override?: TideProvider,
): TideProvider {
  return override ?? simTideProviderRegistry.get(state) ?? getDefaultTideConfig;
}

export interface FastForwardTideOptions {
  readonly tideProvider?: TideProvider;
  readonly upgradeCards?: readonly AnyUpgradeCardDef[];
  readonly fieldTunings?: readonly FieldTuningDef[];
}

function resolveTidebringerDef(
  id: TidebringerId | undefined,
): TidebringerDef | undefined {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(TIDEBRINGER_BY_ID, id)
    ? TIDEBRINGER_BY_ID[id]
    : undefined;
}

export function hasTidebringerRuleOverride(
  asher: Pick<Asher, 'isBoss'> & Partial<Pick<Asher, 'tidebringerId' | 'formIndex'>>,
): boolean {
  if (!asher.isBoss || asher.tidebringerId === undefined) {
    return false;
  }
  const def = resolveTidebringerDef(asher.tidebringerId);
  const phaseIdx = (asher.formIndex ?? 1) - 1;
  return def?.phases[phaseIdx]?.ruleOverride !== undefined;
}

export function getBossEngageY(
  asher: Pick<Asher, 'isBoss'> &
    Partial<Pick<Asher, 'tidebringerId' | 'formIndex' | 'radius'>>,
): number {
  const safeRadius = sanitizeFinite(asher.radius ?? 0, 0, 0, 200);
  const hudBottomY = hasTidebringerRuleOverride(asher) ? 130 : 108;
  return Math.max(BOSS_ENGAGE_Y, hudBottomY + safeRadius);
}

export function isBossEntering(
  asher: Pick<Asher, 'isBoss' | 'entranceComplete' | 'y'> &
    Partial<Pick<Asher, 'tidebringerId' | 'formIndex' | 'radius'>>,
): boolean {
  return asher.isBoss && asher.entranceComplete !== true && asher.y < getBossEngageY(asher);
}

export function isBossCorridorActive(
  state: Pick<SimState, 'tideState' | 'ashers'>,
): boolean {
  if (
    state.tideState.bossWarningTicksLeft > 0 ||
    state.tideState.bossWarningName.length > 0
  ) {
    return true;
  }
  for (let i = 0; i < state.ashers.length; i += 1) {
    const asher = state.ashers[i]!;
    if (asher.hp > 0 && isBossEntering(asher)) {
      return true;
    }
  }
  return false;
}

export const SPRINTER_ASHER_SPEC: AsherSpec = {
  id: 'ash_sprinter',
  name: '疾冲灰者',
  archetype: 'sprinter',
  maxHp: 36,
  maxShield: 0,
  armor: 0,
  speed: 96,
  radius: 14,
  contactDamage: 10,
  reward: 12,
};

export const ARMORED_ASHER_SPEC: AsherSpec = {
  id: 'ash_armored',
  name: '覆甲灰者',
  archetype: 'armored',
  maxHp: 105,
  maxShield: 45,
  armor: 24,
  speed: 44,
  radius: 20,
  contactDamage: 18,
  reward: 20,
};

const WARDEN_NAMES = [
  '裂灰执潮者',
  '焦铁执潮者',
  '蚀骨执潮者',
  '烬渊执潮者',
] as const;

export function getTideHpScale(tideNumber: number): number {
  const tide = Math.max(1, Math.trunc(sanitizeFinite(tideNumber, 1, 1, 1_000)));
  for (let i = 0; i < TIDES.length; i += 1) {
    const entry = TIDES[i]!;
    if (entry.tideNumber === tide) {
      return sanitizeFinite(entry.hpScale, 1, 0.1, 100);
    }
  }
  if (tide > 20) {
    return 1.6 + (tide - 20) * 0.08;
  }
  return 1;
}

export const LAW_BARRAGE_INTERRUPT_THRESHOLD_RATIO = 0.03;
export const BARRAGE_INTERRUPT_THRESHOLD_RATIO = 0.04;
export const DEFAULT_LUNGE_INTERRUPT_THRESHOLD_RATIO = 0.1;
export const BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO = 0.3;

export function resolveTidebringerPhaseInterruptThresholdRatio(
  phase: Pick<TidebringerDef['phases'][number], 'chargeInterrupt' | 'pressure' | 'ruleOverride'>,
): number {
  if (phase.chargeInterrupt !== undefined) {
    return clamp(sanitizeFinite(phase.chargeInterrupt.damageThresholdRatio, 0, 0, 0.35), 0, 0.35);
  }
  if (phase.pressure?.kind === 'ranged_barrage' && phase.ruleOverride !== undefined) {
    return LAW_BARRAGE_INTERRUPT_THRESHOLD_RATIO;
  }
  if (phase.pressure?.kind === 'ranged_barrage') {
    return BARRAGE_INTERRUPT_THRESHOLD_RATIO;
  }
  if (phase.pressure?.kind === 'lunge_surge') {
    return DEFAULT_LUNGE_INTERRUPT_THRESHOLD_RATIO;
  }
  return 0;
}

/**
 * Zero-allocation Yield-to-SSOT resolver for Tidebringer phase escort summons.
 * Upgrades canonical T15 P2 & T20 P2/P3 fallback summons to #9/#10 expansion ashling
 * escorts when registered in `resolveAshlingDefById`, while preserving custom test `phase.summon`
 * overrides untouched.
 */
export function resolveTidebringerPhaseSummon(
  tidebringerId: TidebringerId | undefined,
  phase: Pick<TidebringerPhaseDef, 'phaseIndex' | 'summon'> | undefined,
): TidebringerSummonDef | undefined {
  if (phase?.summon === undefined) {
    return undefined;
  }
  if (tidebringerId !== undefined) {
    const canonicalPhase = resolveTidebringerDef(tidebringerId)?.phases[phase.phaseIndex - 1];
    if (canonicalPhase?.summon === phase.summon) {
      const overrideByPhase = Object.prototype.hasOwnProperty.call(
        TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
        tidebringerId,
      )
        ? TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES[tidebringerId]
        : undefined;
      const override =
        overrideByPhase !== undefined &&
        Object.prototype.hasOwnProperty.call(overrideByPhase, phase.phaseIndex)
          ? overrideByPhase[phase.phaseIndex]
          : undefined;
      if (override !== undefined && resolveAshlingDefById(override.ashlingId) !== undefined) {
        return override;
      }
    }
  }
  return phase.summon;
}

const ENDLESS_BOSS_START_TIDE = 20;
const ENDLESS_BOSS_BASE_HP_SCALE = 1.6;
const ENDLESS_BOSS_GROWTH_PER_TIDE = 1.06;
const ENDLESS_BOSS_REWARD_GROWTH_PER_TIDE = 1.03;
const ENDLESS_BOSS_MAX_CONTACT_DAMAGE = 26;
const ENDLESS_BOSS_MAX_HP_CAP = 1_000_000_000;
const ENDLESS_BOSS_MAX_REWARD_CAP = 1_000_000;

/**
 * [@tide-sys R47-1] Realistic T20+ endgame reference armor shred used to normalize Endless Boss
 * shield-adjusted EHP so high-shield cycled Bosses (T25/T45 Ironspine) are not over-compressed
 * under a 0%-shred assumption and T25->T30 avoids a +43%..+54% shredded EHP cliff.
 */
export const ENDLESS_EHP_REF_SHRED = 0.55;

/**
 * Computes a Tidebringer's total shield-adjusted Effective HP multiplier across all phases at a
 * reference armor shred (`refArmorShred`, default `ENDLESS_EHP_REF_SHRED = 0.55`):
 * `1 + sum_{phase}(clamp(phase.shieldGrantRatio, 0, 2) / max(0.1, 1 - clamp(shieldDr * (1 - shred), 0, 0.9)))`.
 */
export function computeTidebringerTotalEhpMultiplier(
  def: TidebringerDef,
  refArmorShred = ENDLESS_EHP_REF_SHRED,
): number {
  const shred = clamp(sanitizeFinite(refArmorShred, ENDLESS_EHP_REF_SHRED, 0, 1), 0, 1);
  let mult = 1;
  for (let i = 0; i < def.phases.length; i += 1) {
    const phase = def.phases[i]!;
    const grantRatio = clamp(sanitizeFinite(phase.shieldGrantRatio, 0, 0, 2), 0, 2);
    if (grantRatio <= 0) {
      continue;
    }
    const shieldDr = clamp(sanitizeFinite(phase.shieldDamageReduction, 0, 0, 0.9), 0, 0.9);
    const effDr = clamp(shieldDr * (1 - shred), 0, 0.9);
    mult += grantRatio / Math.max(0.1, 1 - effDr);
  }
  return mult;
}

/**
 * Resolves the registered Tidebringer for a Boss tide.
 * T1..T20 resolve strictly via `TIDEBRINGER_BY_TIDE` (zero drift).
 * Endless Boss tides (`tide > 20 && tide % 5 === 0`) cycle deterministically through `TIDEBRINGERS`:
 * T25 -> Ironspine, T30 -> Veilcaster, T35 -> Breachfang, T40 -> Ashencrown, T45 -> Ironspine, ...
 */
export function resolveTidebringerForTide(tideNumber: number): TidebringerDef | undefined {
  const tide = Math.max(1, Math.trunc(sanitizeFinite(tideNumber, 5, 1, 1_000)));
  const direct = TIDEBRINGER_BY_TIDE[tide];
  if (direct !== undefined) {
    return direct;
  }
  if (tide > ENDLESS_BOSS_START_TIDE && tide % 5 === 0 && TIDEBRINGERS.length > 0) {
    const cycleIndex = (Math.floor(tide / 5) - 1) % TIDEBRINGERS.length;
    return TIDEBRINGERS[cycleIndex];
  }
  return undefined;
}

/**
 * Computes EHP-normalized monotonic Endless Boss `maxHp` anchored to T20 Ashencrown's
 * Total EHP (`7200 * refEhpMult` at `ENDLESS_EHP_REF_SHRED = 0.55`) growing smoothly at
 * `1.06^(tide - 20)` (`+33.82%` per 5 tides). Dividing target Total EHP by
 * `computeTidebringerTotalEhpMultiplier(def)` keeps raw `maxHp` and shredded/unshredded Total EHP
 * strictly monotonic across T20..T100+ without T25 Ironspine over-compression or T25->T30 shred cliffs.
 */
export function computeEndlessTidebringerMaxHp(def: TidebringerDef, tideNumber: number): number {
  const tide = Math.max(1, Math.trunc(sanitizeFinite(tideNumber, 25, 1, 1_000)));
  const refDef = TIDEBRINGER_BY_TIDE[ENDLESS_BOSS_START_TIDE];
  const refBaseHp = sanitizeFinite(refDef?.baseHp ?? 4500, 4500, 1, ENDLESS_BOSS_MAX_HP_CAP);
  const refHpScale = sanitizeFinite(
    getTideHpScale(ENDLESS_BOSS_START_TIDE),
    ENDLESS_BOSS_BASE_HP_SCALE,
    0.1,
    100,
  );
  const refMaxHp = refBaseHp * refHpScale;
  const refEhpMult = refDef !== undefined ? computeTidebringerTotalEhpMultiplier(refDef) : 1;
  const defEhpMult = Math.max(1, computeTidebringerTotalEhpMultiplier(def));
  const endlessTides = Math.max(0, tide - ENDLESS_BOSS_START_TIDE);
  const targetTotalEhp =
    refMaxHp * refEhpMult * Math.pow(ENDLESS_BOSS_GROWTH_PER_TIDE, endlessTides);
  return Math.max(
    1,
    Math.round(
      sanitizeFinite(
        targetTotalEhp / defEhpMult,
        ENDLESS_BOSS_MAX_HP_CAP,
        1,
        ENDLESS_BOSS_MAX_HP_CAP,
      ),
    ),
  );
}

/**
 * Computes monotonic Endless Boss scrap reward anchored to T20 Ashencrown (`220`)
 * growing smoothly at `1.03^(tide - 20)` so cycled T5/T10/T15 Bosses never drop
 * below T20's reward (`220 -> 255 -> 296 -> 343 -> 397 -> ...`).
 */
export function computeEndlessTidebringerReward(def: TidebringerDef, tideNumber: number): number {
  const tide = Math.max(1, Math.trunc(sanitizeFinite(tideNumber, 25, 1, 1_000)));
  const baseReward = Math.trunc(sanitizeFinite(def.reward, 0, 0, ENDLESS_BOSS_MAX_REWARD_CAP));
  if (tide <= ENDLESS_BOSS_START_TIDE) {
    return baseReward;
  }
  const refReward = sanitizeFinite(
    TIDEBRINGER_BY_TIDE[ENDLESS_BOSS_START_TIDE]?.reward ?? 220,
    220,
    1,
    ENDLESS_BOSS_MAX_REWARD_CAP,
  );
  const endlessTides = tide - ENDLESS_BOSS_START_TIDE;
  const scaledReward = Math.round(
    sanitizeFinite(
      refReward * Math.pow(ENDLESS_BOSS_REWARD_GROWTH_PER_TIDE, endlessTides),
      ENDLESS_BOSS_MAX_REWARD_CAP,
      1,
      ENDLESS_BOSS_MAX_REWARD_CAP,
    ),
  );
  return Math.max(baseReward, scaledReward);
}

/**
 * Normalizes Endless Boss `contactDamage` into the T10/T15/T20 balanced band (`<= 26`)
 * so cycled T25/T45 Ironspine (`35` at T5) avoids a `2.33x` spike over T20 Ashencrown (`15`)
 * while preserving per-Boss contact identity (`26 / 26 / 24 / 15`).
 */
export function computeEndlessTidebringerContactDamage(def: TidebringerDef): number {
  const baseContact = sanitizeFinite(def.contactDamage, 15, 0, 1_000_000);
  return Math.min(baseContact, ENDLESS_BOSS_MAX_CONTACT_DAMAGE);
}

export function makeTidebringerSpec(
  def: TidebringerDef,
  hpScale = 1,
  maxHpOverride?: number,
  endlessTide?: number,
): AsherSpec {
  const safeScale = sanitizeFinite(hpScale, 1, 0.1, 100);
  const phase1 = def.phases[0];
  const isEndless =
    endlessTide !== undefined &&
    Number.isFinite(endlessTide) &&
    Math.trunc(endlessTide) > ENDLESS_BOSS_START_TIDE;
  const safeEndlessTide = isEndless
    ? Math.trunc(sanitizeFinite(endlessTide, 25, 1, 1_000))
    : 0;
  const maxHp =
    maxHpOverride !== undefined && Number.isFinite(maxHpOverride) && maxHpOverride > 0
      ? Math.max(1, Math.round(sanitizeFinite(maxHpOverride, 1, 1, ENDLESS_BOSS_MAX_HP_CAP)))
      : isEndless
        ? computeEndlessTidebringerMaxHp(def, safeEndlessTide)
        : Math.max(1, Math.round(def.baseHp * safeScale));
  const contactDamage = isEndless
    ? computeEndlessTidebringerContactDamage(def)
    : def.contactDamage;
  const reward = isEndless
    ? computeEndlessTidebringerReward(def, safeEndlessTide)
    : def.reward;
  const maxShield =
    phase1.shieldGrantRatio > 0 ? Math.round(maxHp * phase1.shieldGrantRatio) : 0;
  const rawRadius = Number((def.bodyRadius * ROAD_TO_WORLD_SCALE).toFixed(4));
  const radius = Math.max(
    BOSS_MIN_COLOSSAL_RADIUS,
    Math.round(rawRadius * BOSS_COLOSSAL_RADIUS_SCALE),
  );
  const stopRange =
    phase1.stopRange > 0 ? Number((phase1.stopRange * ROAD_TO_WORLD_SCALE).toFixed(4)) : 0;
  const escortAuraRadius =
    phase1.pressure?.kind === 'escort_bulwark'
      ? Number((phase1.pressure.auraRadius * ROAD_TO_WORLD_SCALE).toFixed(4))
      : 0;
  const escortDamageReduction =
    phase1.pressure?.kind === 'escort_bulwark' ? phase1.pressure.escortDamageReduction : 0;
  const shieldTetherReduction =
    phase1.shieldTether !== undefined
      ? clamp(sanitizeFinite(phase1.shieldTether.bossDamageReduction, 0, 0, 0.75), 0, 0.75)
      : 0;
  const shieldTetherMaxLinks =
    phase1.shieldTether !== undefined
      ? Math.max(0, Math.trunc(sanitizeFinite(phase1.shieldTether.maxLinks, 0, 0, 16)))
      : 0;
  const chargeInterruptThresholdRatio = resolveTidebringerPhaseInterruptThresholdRatio(phase1);

  return {
    id: def.id,
    name: def.name,
    archetype: 'warden',
    maxHp,
    maxShield,
    armor: 0,
    speed: phase1.speed,
    radius,
    contactDamage,
    reward,
    isBoss: true,
    formIndex: phase1.phaseIndex,
    tidebringerId: def.id,
    hardness: phase1.armorHardness,
    shieldDamageReduction: phase1.shieldDamageReduction,
    kbResist: phase1.knockbackResist,
    stopRange,
    escortAuraRadius,
    escortDamageReduction,
    shieldTetherReduction,
    shieldTetherMaxLinks,
    chargeInterruptThresholdRatio,
    attackCooldownSec: def.attackCooldownSec,
  };
}

export interface SimAshlingDef extends AshlingDef {
  readonly turretHeatOnHit?: number;
  readonly selfDestructOnAttack?: boolean;
  readonly bulwarkAura?: BulwarkAuraSpec;
  readonly enrage?: EnrageSpec;
  readonly unshieldedHardness?: number;
  readonly shieldBlocksPierce?: boolean;
  readonly visualRadius?: number;
}

/**
 * Convert a data-layer AshlingDef (road units) into a simulation-ready AsherSpec (world px).
 */
export function makeAsherSpecFromDef(def: SimAshlingDef, hpScale = 1): AsherSpec {
  const safeScale = sanitizeFinite(hpScale, 1, 0.1, 100);
  const safeHp = sanitizeFinite(def.hp, 1, 1, 1_000_000_000);
  const maxHp = Math.max(1, Math.round(safeHp * safeScale));
  const safeShield =
    Number.isFinite(def.shield) && def.shield > 0
      ? sanitizeFinite(def.shield, 0, 0, 1_000_000_000)
      : 0;
  const maxShield = safeShield > 0 ? Math.round(safeShield * safeScale) : 0;
  const safeSpeed = sanitizeFinite(def.speed, 0, 0, 10_000);
  const speed = Number((safeSpeed * ROAD_TO_WORLD_SCALE).toFixed(2));
  const radius =
    def.visualRadius !== undefined && Number.isFinite(def.visualRadius) && def.visualRadius > 0
      ? Math.round(sanitizeFinite(def.visualRadius, 12, 4, 80))
      : def.id === 'ash-mite'
        ? 10
        : def.id === 'cinder-dart'
          ? 11
          : def.id === 'ash-dragger'
            ? 12
            : def.id === 'ember-spitter'
              ? 14
              : def.id === 'fissure-husk'
                ? 15
                : def.id === 'cinder-brood'
                  ? 16
                  : def.id === 'kiln-ram'
                    ? 18
                    : def.archetype === 'armored'
                      ? 20
                      : def.archetype === 'spitter'
                        ? 14
                        : def.archetype === 'splitter'
                          ? 15
                          : def.archetype === 'sprinter'
                            ? 11
                            : 12;
  const safeThreatWeight = sanitizeFinite(def.threatWeight, 0, 0, 10_000);
  const reward = Math.max(3, Math.round(safeThreatWeight * 12));
  const safeAttackRange =
    Number.isFinite(def.attackRange) && def.attackRange > 0
      ? sanitizeFinite(def.attackRange, 0, 0, 10_000)
      : 0;
  const stopRange =
    safeAttackRange > 0 ? Number((safeAttackRange * ROAD_TO_WORLD_SCALE).toFixed(4)) : 0;
  const contactDamage = sanitizeFinite(def.contactDamage, 0, 0, 1_000_000_000);
  const hardness = sanitizeFinite(def.armorHardness, 0, 0, 1);
  const shieldDamageReduction = sanitizeFinite(def.shieldDamageReduction, 0, 0, 1);
  const kbResist = sanitizeFinite(def.knockbackResist, 0, 0, 1);
  const turretHeatOnHit =
    def.turretHeatOnHit !== undefined && Number.isFinite(def.turretHeatOnHit) && def.turretHeatOnHit > 0
      ? sanitizeFinite(def.turretHeatOnHit, 0, 0, 1_000_000)
      : 0;
  const bulwarkAura =
    def.bulwarkAura !== undefined &&
    Number.isFinite(def.bulwarkAura.radius) &&
    def.bulwarkAura.radius > 0 &&
    Number.isFinite(def.bulwarkAura.damageReduction) &&
    def.bulwarkAura.damageReduction > 0
      ? {
          radius: Number(
            (sanitizeFinite(def.bulwarkAura.radius, 0, 0, 10_000) * ROAD_TO_WORLD_SCALE).toFixed(4),
          ),
          damageReduction: clamp(
            sanitizeFinite(def.bulwarkAura.damageReduction, 0, 0, 0.75),
            0,
            0.75,
          ),
        }
      : undefined;
  const enrage =
    def.enrage !== undefined &&
    Number.isFinite(def.enrage.hpThresholdRatio) &&
    def.enrage.hpThresholdRatio > 0 &&
    Number.isFinite(def.enrage.speedMultiplier) &&
    def.enrage.speedMultiplier > 0
      ? {
          hpThresholdRatio: clamp(
            sanitizeFinite(def.enrage.hpThresholdRatio, 0, 0, 1),
            0,
            1,
          ),
          speedMultiplier: sanitizeFinite(def.enrage.speedMultiplier, 1, 0.01, 20),
        }
      : undefined;

  const unshieldedHardness = resolveUnshieldedHardness(def);
  const shieldBlocksPierce = resolveShieldBlocksPierce(def);

  return {
    id: def.id,
    name: def.name,
    archetype: def.archetype,
    maxHp,
    maxShield,
    armor: 0,
    speed,
    radius,
    contactDamage,
    reward,
    hardness,
    ...(unshieldedHardness !== undefined ? { unshieldedHardness } : {}),
    ...(shieldBlocksPierce ? { shieldBlocksPierce: true } : {}),
    shieldDamageReduction,
    kbResist,
    stopRange,
    ...(def.splitIntoId !== undefined &&
    def.splitCount !== undefined &&
    Number.isFinite(def.splitCount) &&
    def.splitCount > 0
      ? { splitIntoId: def.splitIntoId, splitCount: Math.max(1, Math.trunc(sanitizeFinite(def.splitCount, 1, 1, 100))) }
      : {}),
    ...(stopRange > 0 && Number.isFinite(def.attackCooldownSec) && def.attackCooldownSec > 0
      ? { attackCooldownSec: sanitizeFinite(def.attackCooldownSec, 1, 1e-6, 600) }
      : {}),
    ...(turretHeatOnHit > 0 ? { turretHeatOnHit } : {}),
    ...(def.selfDestructOnAttack === true ? { selfDestructOnAttack: true } : {}),
    ...(bulwarkAura !== undefined ? { bulwarkAura } : {}),
    ...(enrage !== undefined ? { enrage } : {}),
  };
}

export function makeDataAsherSpec(ashlingId: string, hpScale = 1): AsherSpec {
  const safeScale = sanitizeFinite(hpScale, 1, 0.1, 100);
  const def = resolveAshlingDefById(ashlingId);
  if (!def) {
    return {
      ...SPRINTER_ASHER_SPEC,
      id: ashlingId,
      maxHp: Math.max(1, Math.round(24 * safeScale)),
      radius: 10,
      reward: 5,
    };
  }
  return makeAsherSpecFromDef(def, safeScale);
}

export function makeSummonedAsherSpec(ashlingId: string, hpScale = 1): AsherSpec {
  return makeDataAsherSpec(ashlingId, hpScale);
}

export function makeWardenSpec(tideNumber: number): AsherSpec {
  const tide = Math.max(1, Math.trunc(sanitizeFinite(tideNumber, 5, 1, 1_000)));
  const directDef = TIDEBRINGER_BY_TIDE[tide];
  if (directDef !== undefined) {
    return makeTidebringerSpec(directDef, getTideHpScale(tide));
  }

  const endlessDef = resolveTidebringerForTide(tide);
  if (endlessDef !== undefined) {
    return makeTidebringerSpec(
      endlessDef,
      getTideHpScale(tide),
      computeEndlessTidebringerMaxHp(endlessDef, tide),
      tide,
    );
  }

  const formIndex = Math.max(1, Math.min(4, Math.floor(tide / 5)));
  const extraTides = Math.max(0, tide - 5);
  const name = WARDEN_NAMES[formIndex - 1] ?? WARDEN_NAMES[WARDEN_NAMES.length - 1]!;

  return {
    id: `ash_warden_${formIndex}`,
    name,
    archetype: 'warden',
    maxHp: Math.round(420 + (formIndex - 1) * 280 + extraTides * 24),
    maxShield: Math.round(140 + (formIndex - 1) * 110),
    armor: Math.round(28 + (formIndex - 1) * 12),
    speed: Number((32 + (formIndex - 1) * 3.5).toFixed(2)),
    radius: Math.max(
      BOSS_MIN_COLOSSAL_RADIUS,
      Math.round(28 * BOSS_COLOSSAL_RADIUS_SCALE),
    ),
    contactDamage: 35,
    reward: 65 + (formIndex - 1) * 35,
    isBoss: true,
    formIndex,
    attackCooldownSec: 2.0,
  };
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

export function sanitizeFinite(
  value: number,
  fallback: number,
  min: number,
  max?: number,
): number {
  const safe = typeof value === 'number' && value - value === 0 ? value : fallback;
  const lowered = safe < min ? min : safe;
  const clamped = max !== undefined && lowered > max ? max : lowered;
  return clamped === 0 ? 0 : clamped;
}

export function computeHardness(armor: number, shield: number): number {
  const safeArmor = sanitizeFinite(armor, 0, 0, 1_000_000);
  const safeShield = sanitizeFinite(shield, 0, 0, 1_000_000_000);
  const armorHardness =
    safeArmor > 0 ? safeArmor / (safeArmor + ARMOR_HARDNESS_SCALE) : 0;
  const shieldHardness = safeShield > 0 ? SHIELD_HARDNESS_BONUS : 0;
  return clamp(1 - (1 - armorHardness) * (1 - shieldHardness), 0, 1);
}

export function computeHitFlashMs(hardness: number): number {
  const clamped = sanitizeFinite(hardness, 0, 0, 1);
  return Math.round(BASE_HIT_FLASH_MS * (1 - clamped * HIT_FLASH_HARDNESS_FACTOR));
}

/**
 * Resolves the elite schedule lookup key for a tide number.
 * - Non-finite or `tide < ASHLING_ELITE_DEBUT_TIDE` (`< 10`): `undefined`.
 * - Explicit own keys in `schedule` (all authored T10..T20 schedules and caller overrides):
 *   exact truncated tide key (100% bit-identical for all `tide <= 20`).
 * - Endless Mode (`tide > 20`):
 *   - Boss tides (`tide % 5 === 0`, e.g. T25, T30): `undefined` (zero elites, matching T10/T15/T20).
 *   - Non-Boss tides (`tide % 5 !== 0`): deterministically cycles across mature schedules
 *     `16, 17, 18, 19` (`16 + ((tide - 21) % 5)`), covering all 12 elite variants (`E1..E12`)
 *     and all 4 affixes (`surge`, `bastion`, `fission`, `scorch-wake`).
 */
export function resolveExpansionEliteScheduleKey(
  tideNumber: number,
  schedule: Readonly<
    Record<number, readonly AshlingEliteTideSchedule[]>
  > = EXPANSION_ELITE_SCHEDULE,
): number | undefined {
  if (!Number.isFinite(tideNumber)) {
    return undefined;
  }
  const tide = Math.trunc(tideNumber);
  if (tide < ASHLING_ELITE_DEBUT_TIDE) {
    return undefined;
  }
  if (Object.prototype.hasOwnProperty.call(schedule, tide)) {
    return tide;
  }
  if (tide > 20) {
    if (tide % 5 === 0) {
      return undefined;
    }
    const cycleKey = 16 + ((tide - 21) % 5);
    if (Object.prototype.hasOwnProperty.call(schedule, cycleKey)) {
      return cycleKey;
    }
  }
  return undefined;
}

export function resolveExpansionEliteSpawnGroups(
  tideNumber: number,
  baseGroups: readonly TideSpawnGroup[],
  hpScale = getTideHpScale(tideNumber),
  schedule: Readonly<
    Record<number, readonly AshlingEliteTideSchedule[]>
  > = EXPANSION_ELITE_SCHEDULE,
): readonly TideSpawnGroup[] {
  if (!Number.isFinite(tideNumber)) {
    return baseGroups;
  }
  const tide = Math.trunc(tideNumber);
  const scheduleKey = resolveExpansionEliteScheduleKey(tide, schedule);
  if (scheduleKey === undefined) {
    return baseGroups;
  }
  const entries = schedule[scheduleKey];
  if (entries === undefined || entries.length === 0) {
    return baseGroups;
  }

  const availableById = Object.create(null) as Record<string, number>;
  const eligibleRewardById = Object.create(null) as Record<string, number>;
  for (let i = 0; i < baseGroups.length; i += 1) {
    const grp = baseGroups[i]!;
    if (grp.spec.isBoss || grp.spec.eliteAffix !== undefined) {
      continue;
    }
    const safeCount = Math.max(0, Math.trunc(sanitizeFinite(grp.count, 0, 0, 10_000)));
    if (safeCount <= 0) {
      continue;
    }
    const id = grp.spec.id;
    availableById[id] = (availableById[id] ?? 0) + safeCount;
    const grpReward = Number.isFinite(grp.spec.reward) ? grp.spec.reward : -1;
    if (eligibleRewardById[id] === undefined) {
      eligibleRewardById[id] = grpReward;
    } else if (eligibleRewardById[id] !== grpReward) {
      eligibleRewardById[id] = -1;
    }
  }

  const validEntries: AshlingEliteTideSchedule[] = [];
  const validEliteSpecs: AsherSpec[] = [];
  const validCounts: number[] = [];
  const validReplaceBaseCounts: number[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (
      !isEliteAffixAllowedOnTide(entry.affixId, tide) ||
      !Number.isFinite(entry.count) ||
      resolveAshlingDefById(entry.ashlingId) === undefined
    ) {
      continue;
    }
    const clampedCount = Math.trunc(sanitizeFinite(entry.count, 0, 0, MAX_TOTAL_ASHERS));
    if (clampedCount <= 0) {
      continue;
    }
    const baseSpec = makeDataAsherSpec(entry.ashlingId, hpScale);
    if (
      entry.affixId === 'scorch-wake' &&
      Number.isFinite(baseSpec.stopRange) &&
      (baseSpec.stopRange ?? 0) > 0
    ) {
      continue;
    }
    const eliteSpec = applyEliteAffixToSpec(baseSpec, entry.affixId, tide);
    if (eliteSpec.eliteAffix === undefined) {
      continue;
    }
    validEntries.push(entry);
    validEliteSpecs.push(eliteSpec);
    validCounts.push(clampedCount);
    const dec =
      entry.replaceBaseCount !== undefined &&
      Number.isFinite(entry.replaceBaseCount) &&
      entry.replaceBaseCount > 0
        ? Math.trunc(sanitizeFinite(entry.replaceBaseCount, 0, 0, MAX_TOTAL_ASHERS))
        : 0;
    validReplaceBaseCounts.push(dec);
  }

  if (validEntries.length === 0) {
    return baseGroups;
  }

  const remainingReduce = Object.create(null) as Record<string, number>;
  const matchingGroupCounts = Object.create(null) as Record<string, number>;
  const targetSlotsById = Object.create(null) as Record<string, number[]>;
  const EXACT_SLOT_MATCH_TICKS = Math.round(0.35 * TICK_RATE);
  const replacedByEntry = new Int32Array(validEntries.length);

  // Step 1: Reserve native base-species replacement capacity before any cross-species fallback
  for (let i = 0; i < validEntries.length; i += 1) {
    const dec = validReplaceBaseCounts[i]!;
    if (dec <= 0) {
      continue;
    }
    const entry = validEntries[i]!;
    const clampedCount = validCounts[i]!;
    const id = entry.ashlingId;
    const avail = availableById[id] ?? 0;
    const primaryTake = Math.min(avail, dec);
    if (primaryTake > 0) {
      availableById[id] = avail - primaryTake;
      replacedByEntry[i] = primaryTake;
      remainingReduce[id] = (remainingReduce[id] ?? 0) + primaryTake;
      matchingGroupCounts[id] = 0;
      if (Number.isFinite(entry.startDelaySec)) {
        const safeDelayTicks = Math.max(
          0,
          Math.round(sanitizeFinite(entry.startDelaySec, 0, 0, 600) * TICK_RATE),
        );
        const hasFiniteInterval = Number.isFinite(entry.intervalSec);
        const safeIntervalTicks = Math.max(
          3,
          Math.round(sanitizeFinite(entry.intervalSec, 1, 0.05, 60) * TICK_RATE),
        );
        const targetSlots = targetSlotsById[id] ?? (targetSlotsById[id] = []);
        const slotMatches = hasFiniteInterval ? Math.min(clampedCount, primaryTake) : 1;
        for (let k = 0; k < slotMatches; k += 1) {
          targetSlots.push(safeDelayTicks + k * safeIntervalTicks);
        }
      }
    }
  }

  // Step 2: E12 full-SSOT parity fallback — when ash-mite is absent from full-SSOT T11/14/16/17
  // baseGroups, deduct shortfall from reward-equivalent ash-dragger (reward 7 === E12 rewardFloor 7),
  // and cap emitted count to actualReplaced whenever replaceBaseCount > actualReplaced (0 inflation).
  const emittedCounts = new Int32Array(validEntries.length);
  let hasAnyEmittedElite = false;
  let hasAnyReplacement = false;
  for (let i = 0; i < validEntries.length; i += 1) {
    const dec = validReplaceBaseCounts[i]!;
    const clampedCount = validCounts[i]!;
    let actualReplaced = replacedByEntry[i]!;
    if (dec > 0 && actualReplaced < dec) {
      const entry = validEntries[i]!;
      const eliteSpec = validEliteSpecs[i]!;
      if (
        entry.ashlingId === 'ash-mite' &&
        eliteSpec.reward === (eligibleRewardById['ash-dragger'] ?? -1)
      ) {
        const draggerAvail = availableById['ash-dragger'] ?? 0;
        const fallbackTake = Math.min(draggerAvail, dec - actualReplaced);
        if (fallbackTake > 0) {
          availableById['ash-dragger'] = draggerAvail - fallbackTake;
          remainingReduce['ash-dragger'] = (remainingReduce['ash-dragger'] ?? 0) + fallbackTake;
          matchingGroupCounts['ash-dragger'] = 0;
          actualReplaced += fallbackTake;
          replacedByEntry[i] = actualReplaced;
        }
      }
    }
    if (actualReplaced > 0) {
      hasAnyReplacement = true;
    }
    const emitted =
      dec > 0 && actualReplaced < dec ? Math.min(clampedCount, actualReplaced) : clampedCount;
    emittedCounts[i] = emitted;
    if (emitted > 0) {
      hasAnyEmittedElite = true;
    }
  }

  if (!hasAnyEmittedElite && !hasAnyReplacement) {
    return baseGroups;
  }

  // Phase A (cross-group): claim globally closest exact/near-colliding (< 0.35s) base slots across
  // all same-species eligible groups before falling back to Phase-B fair-share tail deduction.
  // Deterministic tie-break: lowest groupIdx, then lowest slotIdx, then lowest target index.
  const preRemovedByGroup: Array<Uint8Array | undefined> = new Array<Uint8Array | undefined>(
    baseGroups.length,
  );
  const preRemovedCountByGroup = new Int32Array(baseGroups.length);
  for (const id of Object.keys(targetSlotsById)) {
    const targetSlots = targetSlotsById[id]!;
    while ((remainingReduce[id] ?? 0) > 0) {
      let bestDist = EXACT_SLOT_MATCH_TICKS;
      let bestGIdx = -1;
      let bestSIdx = -1;
      let bestTIdx = -1;
      for (let gIdx = 0; gIdx < baseGroups.length; gIdx += 1) {
        const grp = baseGroups[gIdx]!;
        if (grp.spec.isBoss || grp.spec.eliteAffix !== undefined || grp.spec.id !== id) {
          continue;
        }
        const safeCount = Math.max(0, Math.trunc(sanitizeFinite(grp.count, 0, 0, 10_000)));
        if (safeCount <= 0 || preRemovedCountByGroup[gIdx]! >= safeCount) {
          continue;
        }
        const grpStart = Math.max(
          0,
          Math.trunc(sanitizeFinite(grp.startDelayTicks ?? 0, 0, 0, 1_000_000)),
        );
        const grpInterval = Math.max(
          1,
          Math.trunc(sanitizeFinite(grp.spawnIntervalTicks, 1, 1, 1_000_000)),
        );
        const existingRemoved = preRemovedByGroup[gIdx];
        for (let sIdx = 0; sIdx < safeCount; sIdx += 1) {
          if (existingRemoved !== undefined && existingRemoved[sIdx] !== 0) {
            continue;
          }
          const slotTick = grpStart + sIdx * grpInterval;
          for (let ti = 0; ti < targetSlots.length; ti += 1) {
            const targetTick = targetSlots[ti]!;
            if (targetTick < 0) {
              continue;
            }
            const dist = Math.abs(slotTick - targetTick);
            if (dist < bestDist) {
              bestDist = dist;
              bestGIdx = gIdx;
              bestSIdx = sIdx;
              bestTIdx = ti;
            }
          }
        }
      }
      if (bestGIdx < 0) {
        break;
      }
      let removed = preRemovedByGroup[bestGIdx];
      if (removed === undefined) {
        const bestCount = Math.max(
          0,
          Math.trunc(sanitizeFinite(baseGroups[bestGIdx]!.count, 0, 0, 10_000)),
        );
        removed = new Uint8Array(bestCount);
        preRemovedByGroup[bestGIdx] = removed;
      }
      removed[bestSIdx] = 1;
      preRemovedCountByGroup[bestGIdx] = preRemovedCountByGroup[bestGIdx]! + 1;
      targetSlots[bestTIdx] = -1;
      remainingReduce[id] = (remainingReduce[id] ?? 0) - 1;
    }
  }

  for (let i = 0; i < baseGroups.length; i += 1) {
    const grp = baseGroups[i]!;
    const safeCount = Math.max(0, Math.trunc(sanitizeFinite(grp.count, 0, 0, 10_000)));
    const availCount = safeCount - preRemovedCountByGroup[i]!;
    if (
      availCount > 0 &&
      !grp.spec.isBoss &&
      grp.spec.eliteAffix === undefined &&
      matchingGroupCounts[grp.spec.id] !== undefined
    ) {
      matchingGroupCounts[grp.spec.id] = matchingGroupCounts[grp.spec.id]! + 1;
    }
  }

  // Phase B Pass 1: distribute remaining unmatched deductions evenly across twin symmetric spawn groups
  const phaseBDeductedByGroup = new Int32Array(baseGroups.length);
  let hasPhaseBOverflow = false;
  for (let i = 0; i < baseGroups.length; i += 1) {
    const grp = baseGroups[i]!;
    if (grp.spec.isBoss || grp.spec.eliteAffix !== undefined) {
      continue;
    }
    const id = grp.spec.id;
    const toReduce = remainingReduce[id] ?? 0;
    if (toReduce <= 0) {
      continue;
    }
    const safeCount = Math.max(0, Math.trunc(sanitizeFinite(grp.count, 0, 0, 10_000)));
    const availCount = safeCount - preRemovedCountByGroup[i]!;
    if (availCount <= 0) {
      continue;
    }
    const remainingMatches = Math.max(1, matchingGroupCounts[id] ?? 1);
    const fairShare = Math.ceil(toReduce / remainingMatches);
    const deducted = Math.min(availCount, fairShare);
    phaseBDeductedByGroup[i] = deducted;
    const nextRemaining = toReduce - deducted;
    remainingReduce[id] = nextRemaining;
    matchingGroupCounts[id] = remainingMatches - 1;
    if (remainingMatches - 1 === 0 && nextRemaining > 0) {
      hasPhaseBOverflow = true;
    }
  }

  // Phase B Pass 2+: deterministic overflow sweep runs ONLY when a trailing smaller group
  // exhausted before absorbing its fairShare, eliminating replaceBaseCount underflow.
  while (hasPhaseBOverflow) {
    hasPhaseBOverflow = false;
    const overflowKeys = Object.keys(remainingReduce);
    for (let k = 0; k < overflowKeys.length; k += 1) {
      matchingGroupCounts[overflowKeys[k]!] = 0;
    }
    for (let i = 0; i < baseGroups.length; i += 1) {
      const grp = baseGroups[i]!;
      const id = grp.spec.id;
      if (
        !grp.spec.isBoss &&
        grp.spec.eliteAffix === undefined &&
        (remainingReduce[id] ?? 0) > 0
      ) {
        const safeCount = Math.max(0, Math.trunc(sanitizeFinite(grp.count, 0, 0, 10_000)));
        const availCount = safeCount - preRemovedCountByGroup[i]! - phaseBDeductedByGroup[i]!;
        if (availCount > 0) {
          matchingGroupCounts[id] = (matchingGroupCounts[id] ?? 0) + 1;
        }
      }
    }
    let madeProgress = false;
    for (let i = 0; i < baseGroups.length; i += 1) {
      const grp = baseGroups[i]!;
      if (grp.spec.isBoss || grp.spec.eliteAffix !== undefined) {
        continue;
      }
      const id = grp.spec.id;
      const toReduce = remainingReduce[id] ?? 0;
      if (toReduce <= 0) {
        continue;
      }
      const safeCount = Math.max(0, Math.trunc(sanitizeFinite(grp.count, 0, 0, 10_000)));
      const availCount = safeCount - preRemovedCountByGroup[i]! - phaseBDeductedByGroup[i]!;
      if (availCount <= 0) {
        continue;
      }
      const remainingMatches = Math.max(1, matchingGroupCounts[id] ?? 1);
      const fairShare = Math.ceil(toReduce / remainingMatches);
      const extra = Math.min(availCount, fairShare);
      if (extra > 0) {
        phaseBDeductedByGroup[i] = phaseBDeductedByGroup[i]! + extra;
        const nextRemaining = toReduce - extra;
        remainingReduce[id] = nextRemaining;
        matchingGroupCounts[id] = remainingMatches - 1;
        madeProgress = true;
        if (remainingMatches - 1 === 0 && nextRemaining > 0) {
          hasPhaseBOverflow = true;
        }
      }
    }
    if (!madeProgress) {
      break;
    }
  }

  const resolved: TideSpawnGroup[] = [];
  for (let i = 0; i < baseGroups.length; i += 1) {
    const grp = baseGroups[i]!;
    const preRemoved = preRemovedByGroup[i];
    const preCount = preRemovedCountByGroup[i]!;
    const phaseBDeducted = phaseBDeductedByGroup[i]!;
    if (phaseBDeducted > 0 || preCount > 0) {
      const safeCount = Math.max(0, Math.trunc(sanitizeFinite(grp.count, 0, 0, 10_000)));
      if (safeCount <= 0) {
        continue;
      }
      const deducted = preCount + phaseBDeducted;
      const nextCount = safeCount - deducted;
      if (nextCount > 0) {
        if (preRemoved !== undefined) {
          const grpStart = Math.max(
            0,
            Math.trunc(sanitizeFinite(grp.startDelayTicks ?? 0, 0, 0, 1_000_000)),
          );
          const grpInterval = Math.max(
            1,
            Math.trunc(sanitizeFinite(grp.spawnIntervalTicks, 1, 1, 1_000_000)),
          );
          const removed = preRemoved;
          let removedCount = preCount;
          // Phase B: deduct any remaining replacement quota from tail slots
          for (let sIdx = safeCount - 1; sIdx >= 0 && removedCount < deducted; sIdx -= 1) {
            if (removed[sIdx] === 0) {
              removed[sIdx] = 1;
              removedCount += 1;
            }
          }
          // Fast path: if only tail slots were removed, emit the exact single truncated group
          let pureTailRemoval = true;
          for (let sIdx = 0; sIdx < nextCount; sIdx += 1) {
            if (removed[sIdx] !== 0) {
              pureTailRemoval = false;
              break;
            }
          }
          if (pureTailRemoval) {
            resolved.push({
              ...grp,
              count: nextCount,
            });
          } else {
            // Split around removed interior/leading slot(s), preserving exact timestamps and per-slot laneX
            const srcLaneX = grp.laneX && grp.laneX.length > 0 ? grp.laneX : undefined;
            let sIdx = 0;
            while (sIdx < safeCount) {
              if (removed[sIdx] !== 0) {
                sIdx += 1;
                continue;
              }
              const runStart = sIdx;
              while (sIdx < safeCount && removed[sIdx] === 0) {
                sIdx += 1;
              }
              const runLen = sIdx - runStart;
              const runDelay = grpStart + runStart * grpInterval;
              if (srcLaneX !== undefined) {
                const runLaneX: number[] = [];
                for (let k = 0; k < runLen; k += 1) {
                  runLaneX.push(srcLaneX[(runStart + k) % srcLaneX.length]!);
                }
                resolved.push({
                  ...grp,
                  count: runLen,
                  startDelayTicks: runDelay,
                  laneX: runLaneX,
                });
              } else {
                resolved.push({
                  ...grp,
                  count: runLen,
                  startDelayTicks: runDelay,
                });
              }
            }
          }
        } else {
          resolved.push({
            ...grp,
            count: nextCount,
          });
        }
      }
    } else {
      resolved.push(grp);
    }
  }

  for (let i = 0; i < validEntries.length; i += 1) {
    const safeCount = emittedCounts[i]!;
    if (safeCount <= 0) {
      continue;
    }
    const entry = validEntries[i]!;
    const eliteSpec = validEliteSpecs[i]!;
    const safeDelaySec = sanitizeFinite(entry.startDelaySec, 0, 0, 600);
    const safeIntervalSec = sanitizeFinite(entry.intervalSec, 1, 0.05, 60);
    resolved.push({
      spec: eliteSpec,
      count: safeCount,
      spawnIntervalTicks: Math.max(3, Math.round(safeIntervalSec * TICK_RATE)),
      startDelayTicks: Math.max(0, Math.round(safeDelaySec * TICK_RATE)),
    });
  }

  return resolved;
}

export function getDefaultTideConfig(tideNumber: number): TideConfig {
  const tide = Math.max(1, Math.trunc(sanitizeFinite(tideNumber, 1, 1, 1_000)));
  const isBossTide = tide % 5 === 0;

  let tideDef = TIDES[TIDES.length - 1]!;
  let hpScale = 1.6 + Math.max(0, tide - 20) * 0.08;
  let tideName = `第 ${tide} 潮`;
  for (let i = 0; i < TIDES.length; i += 1) {
    const entry = TIDES[i]!;
    if (entry.tideNumber === tide) {
      tideDef = entry;
      hpScale = sanitizeFinite(entry.hpScale, 1, 0.1, 100);
      tideName = entry.label;
      break;
    }
  }

  const resolvedGroups = resolveExpansionTideSpawnGroups(tide, tideDef.groups);
  const baseSimGroups: TideSpawnGroup[] = [];
  for (let i = 0; i < resolvedGroups.length; i += 1) {
    const g = resolvedGroups[i]!;
    baseSimGroups.push({
      spec: makeDataAsherSpec(g.ashlingId, hpScale),
      count: Math.max(1, Math.trunc(g.count)),
      spawnIntervalTicks: Math.max(3, Math.round(g.intervalSec * TICK_RATE)),
      startDelayTicks: Math.max(0, Math.round(g.startDelaySec * TICK_RATE)),
    });
  }

  const withElites = resolveExpansionEliteSpawnGroups(tide, baseSimGroups, hpScale);
  const groups: TideSpawnGroup[] =
    withElites === baseSimGroups ? baseSimGroups : [...withElites];

  if (isBossTide) {
    // [Commit #89L] Authored T1..T20 Boss tides use canonical Tidebringer spawnDelaySec;
    // Endless Boss tides (T25+) retain 90-tick (1.5s) entrance delay so they enter cleanly
    // ahead of #7..#12 expansion groups (>= 120t / 2.0s, tests/ashlings-expansion.test.ts 111.2).
    const tidebringerDef = TIDEBRINGER_BY_TIDE[tide];
    const wardenDelayTicks =
      tidebringerDef !== undefined
        ? Math.max(0, Math.round(tidebringerDef.spawnDelaySec * TICK_RATE))
        : 90;
    groups.push({
      spec: makeWardenSpec(tide),
      count: 1,
      spawnIntervalTicks: 1,
      startDelayTicks: wardenDelayTicks,
      laneX: [HIGHWAY_LANES[2]!],
    });
  }

  return {
    tide,
    name: tideName,
    isBossTide,
    intermissionTicks: DEFAULT_INTERMISSION_TICKS,
    groups,
  };
}

export function buildTideState(config: TideConfig): TideState {
  const indexed: Array<{
    readonly spawnAtTick: number;
    readonly order: number;
    readonly spec: AsherSpec;
    readonly laneX: number | null;
  }> = [];

  let order = 0;
  for (let g = 0; g < config.groups.length; g += 1) {
    const group = config.groups[g]!;
    const delay = Math.trunc(sanitizeFinite(group.startDelayTicks ?? 0, 0, 0, 1_000_000));
    const interval = Math.trunc(sanitizeFinite(group.spawnIntervalTicks, 1, 1, 1_000_000));
    const count = Math.trunc(sanitizeFinite(group.count, 0, 0, 10_000));
    for (let i = 0; i < count; i += 1) {
      const rawLaneX =
        group.laneX && group.laneX.length > 0
          ? group.laneX[i % group.laneX.length]!
          : null;
      const laneX = rawLaneX !== null && Number.isFinite(rawLaneX) ? rawLaneX : null;
      indexed.push({
        spawnAtTick: delay + i * interval,
        order,
        spec: group.spec,
        laneX,
      });
      order += 1;
    }
  }

  indexed.sort((a, b) =>
    a.spawnAtTick !== b.spawnAtTick
      ? a.spawnAtTick - b.spawnAtTick
      : a.order - b.order,
  );

  const pendingSpawns: PendingSpawn[] = indexed.map((entry) => ({
    spawnAtTick: entry.spawnAtTick,
    spec: entry.spec,
    laneX: entry.laneX,
  }));

  return {
    tide: config.tide,
    name: config.name,
    isBossTide: config.isBossTide,
    totalToSpawn: pendingSpawns.length,
    spawnedCount: 0,
    killedInTide: 0,
    breachedInTide: 0,
    hullLossInTide: 0,
    intermissionTicksLeft: 0,
    intermissionDurationTicks: Math.trunc(
      sanitizeFinite(config.intermissionTicks, 0, 0, 1_000_000),
    ),
    pendingUpgradeAfterClear: false,
    tideTick: 0,
    pendingSpawns,
    bossWarningTicksLeft: 0,
    bossWarningName: '',
    bossWarningEmitted: false,
  };
}

export function updateTideProgress(state: SimState): void {
  const ts = state.tideState;
  if (ts.totalToSpawn <= 0) {
    state.tideProgress = 1;
    return;
  }
  let liveAshers = 0;
  for (let i = 0; i < state.ashers.length; i += 1) {
    if (state.ashers[i]!.hp > 0) {
      liveAshers += 1;
    }
  }
  const resolved = ts.totalToSpawn - (ts.pendingSpawns.length + liveAshers);
  state.tideProgress = clamp(resolved / ts.totalToSpawn, 0, 1);
}

export function spawnAsherFromSpec(
  state: SimState,
  spec: AsherSpec,
  laneX: number | null,
  events: SimEvent[],
  overrideY?: number,
  useEntryGridFallback = false,
  forceTimeoutSpread = false,
  avoidCorridorOverride?: boolean,
  isOffspringSpawn = false,
): Asher {
  const radius = sanitizeFinite(spec.radius, DEFAULT_ASHER_SPEC.radius, 1, 200);
  const baseMaxHp = sanitizeFinite(spec.maxHp, DEFAULT_ASHER_SPEC.maxHp, 1, 1_000_000_000);
  const baseMaxShield = sanitizeFinite(spec.maxShield, 0, 0, 1_000_000_000);
  const baseHpMult = sanitizeFinite(state.cardMods.enemyHpMultiplier, 1, 0.01, 100);
  const expVitMult = getExpansionEnemyVitalityMult(state);
  const hpMult = expVitMult === 1 ? baseHpMult : Math.round(baseHpMult * expVitMult * 10_000) / 10_000;
  const maxHp =
    hpMult === 1 ? baseMaxHp : Math.max(1, Math.round(baseMaxHp * hpMult));
  const maxShield =
    hpMult === 1
      ? baseMaxShield
      : baseMaxShield > 0
        ? Math.round(baseMaxShield * hpMult)
        : 0;
  const armor = sanitizeFinite(spec.armor, 0, 0, 1_000_000);
  const rawSpeed =
    !Number.isFinite(spec.speed) || spec.speed < 0
      ? DEFAULT_ASHER_SPEC.speed
      : spec.speed;
  const baseSpeed = sanitizeFinite(rawSpeed, DEFAULT_ASHER_SPEC.speed, 0, 5_000);
  const speedMult = sanitizeFinite(state.cardMods.enemySpeedMultiplier, 1, 0.01, 100);
  const speed =
    baseSpeed === 0
      ? 0
      : Math.max(
          MIN_MOVING_ASHER_SPEED,
          speedMult === 1 ? baseSpeed : baseSpeed * speedMult,
        );
  const contactDamage = sanitizeFinite(spec.contactDamage, 0, 0, 1_000_000);
  const reward = Math.trunc(sanitizeFinite(spec.reward, 0, 0, 1_000_000));

  const isBoss = Boolean(spec.isBoss);
  const roadLeft = sanitizeFinite(state.world.roadLeft, 0, -100_000, 100_000);
  const roadRight = sanitizeFinite(state.world.roadRight, roadLeft + 2, roadLeft, 100_000);
  const centerX = (roadLeft + roadRight) * 0.5;
  const rawMinX = Math.min(roadLeft + radius, centerX);
  const rawMaxX = Math.max(roadRight - radius, centerX);
  const spawnWidthMult = clamp(
    sanitizeFinite(state.cardMods.spawnWidthMultiplier, 1, 0.05, 1),
    0.05,
    1,
  );
  const hasExplicitLane = laneX !== null && Number.isFinite(laneX);
  const needsCorridorCheck =
    !isBoss && (!hasExplicitLane || (overrideY === undefined && spawnWidthMult < 1));
  const avoidCorridor =
    needsCorridorCheck &&
    (avoidCorridorOverride !== undefined ? avoidCorridorOverride : isBossCorridorActive(state));
  const compressSpawn =
    !isBoss && !avoidCorridor && overrideY === undefined && spawnWidthMult < 1;
  const compressFlanks =
    !isBoss && avoidCorridor && overrideY === undefined && spawnWidthMult < 1;
  const minX = compressSpawn
    ? clamp(centerX + (rawMinX - centerX) * spawnWidthMult, rawMinX, rawMaxX)
    : rawMinX;
  const maxX = compressSpawn
    ? clamp(centerX + (rawMaxX - centerX) * spawnWidthMult, rawMinX, rawMaxX)
    : rawMaxX;
  const leftFlankMax = Math.max(minX, centerX - BOSS_CORRIDOR_HALF_WIDTH - radius);
  const rightFlankMin = Math.min(maxX, centerX + BOSS_CORRIDOR_HALF_WIDTH + radius);
  const splitFlanks = avoidCorridor && leftFlankMax > minX && rightFlankMin < maxX;
  const leftFlankMin =
    compressFlanks && splitFlanks
      ? clamp(leftFlankMax - (leftFlankMax - rawMinX) * spawnWidthMult, rawMinX, leftFlankMax)
      : minX;
  const rightFlankMax =
    compressFlanks && splitFlanks
      ? clamp(rightFlankMin + (rawMaxX - rightFlankMin) * spawnWidthMult, rightFlankMin, rawMaxX)
      : maxX;
  let y = overrideY !== undefined && Number.isFinite(overrideY) ? overrideY : -radius;

  let x: number;
  if (laneX !== null && Number.isFinite(laneX)) {
    if (compressFlanks && splitFlanks) {
      if (laneX <= centerX) {
        x = clamp(leftFlankMax + (laneX - leftFlankMax) * spawnWidthMult, leftFlankMin, leftFlankMax);
      } else {
        x = clamp(
          rightFlankMin + (laneX - rightFlankMin) * spawnWidthMult,
          rightFlankMin,
          rightFlankMax,
        );
      }
    } else {
      const targetLaneX = compressSpawn
        ? centerX + (laneX - centerX) * spawnWidthMult
        : laneX;
      x = clamp(targetLaneX, minX, maxX);
    }
  } else {
    const baseX = nextRange(state, minX, maxX);
    if (forceTimeoutSpread && !isBoss && overrideY === undefined) {
      resolveForcedTimeoutSpawnPos(
        state.ashers,
        radius,
        rawMinX,
        rawMaxX,
        centerX,
        baseX,
        avoidCorridor,
      );
      x = forcedSpawnXScratch;
      y = forcedSpawnYScratch;
    } else {
      const span = Math.max(0, maxX - minX);
      clearScratchArray(spawnCandidatesScratch);
      clearScratchArray(entryBandAshersScratch);

      try {
        if (splitFlanks) {
          const preferLeft = baseX < centerX;
          const primaryMin = preferLeft ? leftFlankMin : rightFlankMin;
          const primaryMax = preferLeft ? leftFlankMax : rightFlankMax;
          const secondaryMin = preferLeft ? rightFlankMin : leftFlankMin;
          const secondaryMax = preferLeft ? rightFlankMax : leftFlankMax;
          const pSpan = Math.max(0, primaryMax - primaryMin);
          const sSpan = Math.max(0, secondaryMax - secondaryMin);
          const baseFrac = span > 1e-6 ? clamp((baseX - minX) / span, 0, 1) : 0.5;
          for (let oi = 0; oi < CORRIDOR_FLANK_OFFSETS.length; oi += 1) {
            const frac = (baseFrac + CORRIDOR_FLANK_OFFSETS[oi]!) % 1;
            spawnCandidatesScratch.push(primaryMin + frac * pSpan);
          }
          for (let oi = 0; oi < CORRIDOR_FLANK_OFFSETS.length; oi += 1) {
            const frac = (baseFrac + CORRIDOR_FLANK_OFFSETS[oi]!) % 1;
            spawnCandidatesScratch.push(secondaryMin + frac * sSpan);
          }
        } else {
          for (let oi = 0; oi < FREE_LANE_OFFSETS.length; oi += 1) {
            let cx = baseX + FREE_LANE_OFFSETS[oi]! * span;
            if (cx < minX) {
              cx += span;
            } else if (cx > maxX) {
              cx -= span;
            }
            spawnCandidatesScratch.push(clamp(cx, minX, maxX));
          }
        }

        const ashers = state.ashers;
        const asherLen = ashers.length;
        for (let ai = 0; ai < asherLen; ai += 1) {
          const other = ashers[ai]!;
          if (
            other.hp <= 0 ||
            !Number.isFinite(other.x) ||
            !Number.isFinite(other.y) ||
            !Number.isFinite(other.radius) ||
            other.radius <= 0 ||
            other.y > y + radius + other.radius + 48
          ) {
            continue;
          }
          entryBandAshersScratch.push(other);
        }
        const bandLen = entryBandAshersScratch.length;

        let bestX = spawnCandidatesScratch[0] ?? baseX;
        let bestClearance = Number.NEGATIVE_INFINITY;
        let bestMinPairRatio = Number.NEGATIVE_INFINITY;
        for (let ci = 0; ci < spawnCandidatesScratch.length; ci += 1) {
          const candX = spawnCandidatesScratch[ci]!;
          let minClearance = Number.POSITIVE_INFINITY;
          let minPairRatio = Number.POSITIVE_INFINITY;
          for (let ai = 0; ai < bandLen; ai += 1) {
            const other = entryBandAshersScratch[ai]!;
            const sumR = radius + other.radius;
            const dx = candX - other.x;
            const dy = y - other.y;
            if (
              minClearance < Number.POSITIVE_INFINITY &&
              minPairRatio < Number.POSITIVE_INFINITY
            ) {
              const limit = Math.max(minClearance + sumR, minPairRatio * sumR);
              if (
                limit < -1e-9 ||
                dx > limit + 1e-9 ||
                dx < -limit - 1e-9 ||
                dy > limit + 1e-9 ||
                dy < -limit - 1e-9
              ) {
                continue;
              }
            }
            const dist = Math.hypot(dx, dy);
            const clearance = dist - sumR;
            if (clearance < minClearance) {
              minClearance = clearance;
            }
            const pairRatio = dist / sumR;
            if (pairRatio < minPairRatio) {
              minPairRatio = pairRatio;
            }
          }
          const betterCandidate =
            (bestMinPairRatio < ON_TIME_FALLBACK_MIN_RATIO &&
              minPairRatio > bestMinPairRatio + 1e-6) ||
            (minPairRatio >= ON_TIME_FALLBACK_MIN_RATIO &&
              bestMinPairRatio >= ON_TIME_FALLBACK_MIN_RATIO &&
              minClearance > bestClearance + 1e-6);
          if (betterCandidate) {
            bestClearance = minClearance;
            bestMinPairRatio = minPairRatio;
            bestX = candX;
            if (minClearance >= 4) {
              break;
            }
          }
        }
        const fallbackClearanceThreshold =
          avoidCorridor || useEntryGridFallback ? -radius * 0.25 : -radius * 0.55;
        if (
          !isBoss &&
          overrideY === undefined &&
          (bestClearance < fallbackClearanceThreshold ||
            bestMinPairRatio < ON_TIME_FALLBACK_MIN_RATIO)
        ) {
          const preferLeft = baseX < centerX;
          const pMin = preferLeft ? leftFlankMin : rightFlankMin;
          const pMax = preferLeft ? leftFlankMax : rightFlankMax;
          const sMin = preferLeft ? rightFlankMin : leftFlankMin;
          const sMax = preferLeft ? rightFlankMax : leftFlankMax;
          const flankSlots = 5;
          const totalSlots = splitFlanks ? flankSlots * 2 : 16;
          for (let slot = 0; slot < totalSlots; slot += 1) {
            let candX: number;
            if (splitFlanks) {
              const isPrimary = slot < flankSlots;
              const fMin = isPrimary ? pMin : sMin;
              const fMax = isPrimary ? pMax : sMax;
              candX = fMin + ((fMax - fMin) * (slot % flankSlots)) / (flankSlots - 1);
            } else {
              const orderedSlot = preferLeft ? slot : totalSlots - 1 - slot;
              candX = minX + ((maxX - minX) * orderedSlot) / (totalSlots - 1);
            }
            let minClearance = Number.POSITIVE_INFINITY;
            let minPairRatio = Number.POSITIVE_INFINITY;
            for (let ai = 0; ai < bandLen; ai += 1) {
              const other = entryBandAshersScratch[ai]!;
              const sumR = radius + other.radius;
              const dx = candX - other.x;
              const dy = y - other.y;
              if (
                minClearance < Number.POSITIVE_INFINITY &&
                minPairRatio < Number.POSITIVE_INFINITY
              ) {
                const limit = Math.max(minClearance + sumR, minPairRatio * sumR);
                if (
                  limit < -1e-9 ||
                  dx > limit + 1e-9 ||
                  dx < -limit - 1e-9 ||
                  dy > limit + 1e-9 ||
                  dy < -limit - 1e-9
                ) {
                  continue;
                }
              }
              const dist = Math.hypot(dx, dy);
              const clearance = dist - sumR;
              if (clearance < minClearance) {
                minClearance = clearance;
              }
              const pairRatio = dist / sumR;
              if (pairRatio < minPairRatio) {
                minPairRatio = pairRatio;
              }
            }
            const betterSlot =
              (bestMinPairRatio < ON_TIME_FALLBACK_MIN_RATIO &&
                minPairRatio > bestMinPairRatio + 1e-6) ||
              (minPairRatio >= ON_TIME_FALLBACK_MIN_RATIO &&
                bestMinPairRatio >= ON_TIME_FALLBACK_MIN_RATIO &&
                minClearance > bestClearance + 1e-6);
            if (betterSlot) {
              bestClearance = minClearance;
              bestMinPairRatio = minPairRatio;
              bestX = candX;
              if (minClearance >= 0) {
                break;
              }
            }
          }
        }
        x = bestX;
      } finally {
        clearScratchArray(spawnCandidatesScratch);
        clearScratchArray(entryBandAshersScratch);
      }
    }
  }

  if (!isBoss && overrideY === undefined && state.expansionMods?.hasRailCorridorProtocol === true) {
    x = resolveRailCorridorSpawnXExpansion(state, x, laneX, rawMinX, rawMaxX, centerX, y, radius);
  }

  const id = state.nextEntityId;
  state.nextEntityId += 1;

  const defaultForm = spec.tidebringerId !== undefined ? 1 : 0;
  const formIndex = Math.trunc(
    sanitizeFinite(spec.formIndex ?? defaultForm, defaultForm, defaultForm, 100),
  );
  const bossEngageY = isBoss
    ? getBossEngageY({
        isBoss,
        tidebringerId: spec.tidebringerId,
        formIndex,
        radius,
      })
    : BOSS_ENGAGE_Y;
  const entranceComplete = isBoss ? y >= bossEngageY : undefined;
  const safeSpeed = sanitizeFinite(speed, 0, 0, 5_000);
  const initialVy =
    isBoss && entranceComplete === false
      ? safeSpeed > 0 || spec.tidebringerId !== undefined
        ? Math.max(MIN_BOSS_ENTRANCE_SPEED, safeSpeed * BOSS_ENTRANCE_SPEED_MULT)
        : 0
      : speed;
  const hardness =
    spec.hardness !== undefined && Number.isFinite(spec.hardness)
      ? clamp(spec.hardness, 0, 1)
      : computeHardness(armor, maxShield);

  const asher: Asher = {
    id,
    kind: spec.id,
    name: spec.name,
    archetype: spec.archetype,
    x,
    y,
    vx: 0,
    vy: initialVy,
    radius,
    hp: maxHp,
    maxHp,
    shield: maxShield,
    maxShield,
    armor,
    hardness,
    speed,
    contactDamage,
    reward,
    isBoss,
    formIndex,
    hitFlashMs: 0,
  };

  if (
    !isBoss &&
    ((forceTimeoutSpread && overrideY === undefined) || y < -radius - 1e-6)
  ) {
    asher.offscreenStaged = true;
  }

  if (isBoss) {
    asher.entranceComplete = entranceComplete;
    asher.meleeAttackIntervalTicks = Math.max(
      1,
      Math.round(sanitizeFinite(spec.attackCooldownSec ?? 2.0, 2.0, 0.1, 60) * TICK_RATE),
    );
    asher.meleeAttackCooldownTicks = 0;
  }

  if (spec.hardness !== undefined && Number.isFinite(spec.hardness)) {
    asher.baseHardness = hardness;
  }

  if (spec.tidebringerId !== undefined) {
    asher.tidebringerId = spec.tidebringerId;
    asher.phaseTransitionTicks = 0;
    asher.stopRange = sanitizeFinite(spec.stopRange ?? 0, 0, 0, 10_000);
    asher.shieldDamageReduction = clamp(
      sanitizeFinite(spec.shieldDamageReduction ?? 0, 0, 0, 0.95),
      0,
      0.95,
    );
    asher.kbResist = clamp(sanitizeFinite(spec.kbResist ?? 0, 0, 0, 1), 0, 1);
    asher.escortAuraRadius = sanitizeFinite(spec.escortAuraRadius ?? 0, 0, 0, 10_000);
    asher.escortDamageReduction = clamp(
      sanitizeFinite(spec.escortDamageReduction ?? 0, 0, 0, 0.75),
      0,
      0.75,
    );
    asher.shieldTetherReduction = clamp(
      sanitizeFinite(spec.shieldTetherReduction ?? 0, 0, 0, 0.75),
      0,
      0.75,
    );
    asher.shieldTetherMaxLinks = Math.max(
      0,
      Math.trunc(sanitizeFinite(spec.shieldTetherMaxLinks ?? 0, 0, 0, 16)),
    );
    asher.activeTetherCount = 0;
    asher.phase1SummonTriggered = false;

    const def = resolveTidebringerDef(spec.tidebringerId);
    const phase1 = def?.phases[0];
    const openingLead =
      def?.id === 'tidebringer-breachfang' || def?.id === 'tidebringer-ashencrown' ? 0.35 : 1;
    asher.pressureCooldownTicks =
      phase1?.pressure?.kind === 'heat_flare' ||
      phase1?.pressure?.kind === 'lunge_surge' ||
      phase1?.pressure?.kind === 'ranged_barrage'
        ? Math.max(1, Math.round(phase1.pressure.intervalSec * openingLead * TICK_RATE))
        : 0;
    asher.telegraphKind = null;
    asher.telegraphTicksLeft = 0;
    asher.telegraphTotalTicks = 0;
    asher.telegraphDamageTaken = 0;
    asher.telegraphShieldDamageTaken = 0;
    const rawInterruptRatio =
      spec.chargeInterruptThresholdRatio ??
      phase1?.chargeInterrupt?.damageThresholdRatio ??
      0;
    asher.chargeInterruptThresholdRatio = clamp(
      sanitizeFinite(rawInterruptRatio, 0, 0, 0.35),
      0,
      0.35,
    );
    asher.chargeInterruptStaggerTicks = 0;
    asher.chargeInterruptPushbackPx =
      phase1?.chargeInterrupt !== undefined
        ? Number(
            (
              sanitizeFinite(phase1.chargeInterrupt.pushbackRoadUnits, 0, 0, 300) *
              ROAD_TO_WORLD_SCALE
            ).toFixed(4),
          )
        : 0;
    asher.surgeTicksLeft = 0;
    const phase1Summon = resolveTidebringerPhaseSummon(def?.id, phase1);
    asher.summonCooldownTicks =
      phase1Summon && phase1Summon.periodicCount > 0
        ? Math.max(1, Math.round(phase1Summon.intervalSec * TICK_RATE))
        : 0;
    asher.summonedInPhaseCount = 0;
  } else {
    if (spec.unshieldedHardness !== undefined && Number.isFinite(spec.unshieldedHardness)) {
      asher.unshieldedHardness = clamp(spec.unshieldedHardness, 0, 1);
    }
    if (spec.shieldBlocksPierce === true) {
      asher.shieldBlocksPierce = true;
    }
    if (spec.stopRange !== undefined && spec.stopRange > 0) {
      const baseStopRange = sanitizeFinite(spec.stopRange, 0, 0, 10_000);
      asher.stopRange =
        asher.archetype === 'spitter'
          ? computeStormPylonSpitterStopRangeExpansion(state, baseStopRange, radius)
          : baseStopRange;
    }
    if (spec.shieldDamageReduction !== undefined && spec.shieldDamageReduction > 0) {
      asher.shieldDamageReduction = clamp(
        sanitizeFinite(spec.shieldDamageReduction, 0, 0, 0.95),
        0,
        0.95,
      );
    }
    if (spec.kbResist !== undefined && spec.kbResist > 0) {
      asher.kbResist = clamp(sanitizeFinite(spec.kbResist, 0, 0, 1), 0, 1);
    }
    if (spec.escortAuraRadius !== undefined && spec.escortAuraRadius > 0) {
      asher.escortAuraRadius = sanitizeFinite(spec.escortAuraRadius, 0, 0, 10_000);
    }
    if (spec.escortDamageReduction !== undefined && spec.escortDamageReduction > 0) {
      asher.escortDamageReduction = clamp(
        sanitizeFinite(spec.escortDamageReduction, 0, 0, 0.75),
        0,
        0.75,
      );
    }
    if (
      spec.chargeInterruptThresholdRatio !== undefined &&
      spec.chargeInterruptThresholdRatio > 0
    ) {
      asher.chargeInterruptThresholdRatio = clamp(
        sanitizeFinite(spec.chargeInterruptThresholdRatio, 0, 0, 0.35),
        0,
        0.35,
      );
    }
    if (
      spec.splitIntoId !== undefined &&
      spec.splitCount !== undefined &&
      spec.splitCount > 0
    ) {
      asher.splitIntoId = spec.splitIntoId;
      asher.splitCount = Math.trunc(sanitizeFinite(spec.splitCount, 0, 0, 12));
    }
    if (
      (asher.stopRange ?? 0) > 0 &&
      spec.attackCooldownSec !== undefined &&
      spec.attackCooldownSec > 0
    ) {
      const intervalTicks = Math.max(
        1,
        Math.round(sanitizeFinite(spec.attackCooldownSec, 2.5, 0.1, 60) * TICK_RATE),
      );
      asher.rangedAttackIntervalTicks = intervalTicks;
      asher.rangedCooldownTicks = Math.max(1, Math.round(intervalTicks * 0.5));
    }
    if (
      spec.turretHeatOnHit !== undefined &&
      Number.isFinite(spec.turretHeatOnHit) &&
      spec.turretHeatOnHit > 0
    ) {
      asher.turretHeatOnHit = sanitizeFinite(spec.turretHeatOnHit, 0, 0, 1_000_000);
    }
    if (spec.selfDestructOnAttack === true) {
      asher.selfDestructOnAttack = true;
    }
    if (
      spec.bulwarkAura !== undefined &&
      spec.bulwarkAura.radius > 0 &&
      spec.bulwarkAura.damageReduction > 0
    ) {
      asher.bulwarkAura = {
        radius: sanitizeFinite(spec.bulwarkAura.radius, 0, 0, 10_000),
        damageReduction: clamp(
          sanitizeFinite(spec.bulwarkAura.damageReduction, 0, 0, 0.75),
          0,
          0.75,
        ),
      };
    }
    if (
      spec.enrage !== undefined &&
      spec.enrage.hpThresholdRatio > 0 &&
      spec.enrage.speedMultiplier > 0
    ) {
      asher.enrage = {
        hpThresholdRatio: clamp(
          sanitizeFinite(spec.enrage.hpThresholdRatio, 0, 0, 1),
          0,
          1,
        ),
        speedMultiplier: sanitizeFinite(spec.enrage.speedMultiplier, 1, 0.01, 20),
      };
      asher.enraged = false;
    }
    if (!isBoss && spec.eliteAffix !== undefined) {
      asher.eliteAffix = spec.eliteAffix;
    }
  }

  applyVolatileAshfallOnSpawnExpansion(state, asher, isOffspringSpawn);
  state.ashers.push(asher);

  if (isBoss) {
    events.push({
      type: 'boss_spawn',
      tick: state.tick,
      bossId: asher.id,
      name: asher.name,
      formIndex: asher.formIndex,
      x: asher.x,
      y: asher.y,
    });
  }

  return asher;
}

export function beginTide(
  state: SimState,
  tideNumber: number,
  events: SimEvent[],
  tideProvider: TideProvider = getDefaultTideConfig,
): void {
  const config = tideProvider(tideNumber);
  state.tide = config.tide;
  state.tideState = buildTideState(config);
  const cm = state.cardMods;
  cm.pendingDraftChoicesCount = 3;
  cm.fieldRepairHoldTicks = 0;
  if (cm.fieldRepairRepairedDuringCurrentHold !== undefined) {
    cm.fieldRepairRepairedDuringCurrentHold = undefined;
  }
  if (cm.fieldRepairPostHoldEmpowerTicksLeft !== undefined) {
    cm.fieldRepairPostHoldEmpowerTicksLeft = undefined;
  }
  if (cm.fieldRepairPostHoldVolleysLeft !== undefined) {
    cm.fieldRepairPostHoldVolleysLeft = undefined;
  }
  if (cm.fieldRepairPostHoldReadyTicks !== undefined) {
    cm.fieldRepairPostHoldReadyTicks = undefined;
  }
  if (cm.fieldRepairCurrentHoldRepairedHp !== undefined) {
    cm.fieldRepairCurrentHoldRepairedHp = undefined;
  }
  if (cm.mutualFragilityHeatRefundBudgetUsed !== undefined) {
    cm.mutualFragilityHeatRefundBudgetUsed = undefined;
  }
  cm.aegisReady = sanitizeFinite(cm.aegisRechargeSec, 0, 0, 1_000) > 0;
  cm.aegisCooldownTicks = 0;
  if (cm.aegisKillCutUsedTicks !== undefined) {
    cm.aegisKillCutUsedTicks = undefined;
  }
  cm.counterSalvoCooldownTicks = 0;
  const maxVentBar = sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000);
  // Base #16 and expansion #49/#50/#51/#54/#59 preserve cross-tide barrier clamped to ventBarrierMax
  const preservesCrossTideBarrier =
    cm.hasManualVentBarrier ||
    state.expansionMods?.hasAegisDischarge === true ||
    state.expansionMods?.hasBulwarkSlam === true ||
    state.expansionMods?.hasWeldDroneBay === true ||
    state.expansionMods?.hasSlagPlateConverter === true ||
    state.expansionMods?.hasThermalShieldCapacitor === true;
  cm.ventBarrierHp =
    preservesCrossTideBarrier && maxVentBar > 0
      ? Math.min(maxVentBar, sanitizeFinite(cm.ventBarrierHp, 0, 0, maxVentBar))
      : 0;
  cm.ventBarrierArmed = false;
  cm.ventBarrierGrantsInTide = 0;
  cm.fieldRepairUsedInTide = 0;
  if ((cm.salvageHullHealUsedInTide ?? 0) !== 0) {
    cm.salvageHullHealUsedInTide = 0;
  }
  cm.offspringHarvestStacks = 0;
  if (cm.offspringKillCritPrimed !== undefined) {
    cm.offspringKillCritPrimed = undefined;
  }
  if (cm.offspringKillCritPrimeCooldownTicks !== undefined) {
    cm.offspringKillCritPrimeCooldownTicks = undefined;
  }
  const sanitizedKillRefundCap = sanitizeFinite(
    cm.killHeatRefundMaxPerSec,
    0,
    0,
    1_000_000,
  );
  if (sanitizedKillRefundCap > 0) {
    cm.killHeatRefundBudget = sanitizedKillRefundCap;
  }
  onBeginTideExpansion(state, events);

  const extraArmored = Math.trunc(sanitizeFinite(cm.salvageExtraArmoredPerTide, 0, 0, 100));
  const armoredMinTide = Math.trunc(sanitizeFinite(cm.salvageMinExtraTide, 0, 0, 1_000));
  const extraSplitters = Math.trunc(sanitizeFinite(cm.splitterExtraPerTide, 0, 0, 100));
  const splitterMinTide = Math.trunc(sanitizeFinite(cm.splitterMinExtraTide, 0, 0, 1_000));
  const extraSpitters = getExpansionExtraSpittersForTide(state);
  const addArmored = extraArmored > 0 && armoredMinTide > 0 && state.tide >= armoredMinTide;
  const addSplitters = extraSplitters > 0 && splitterMinTide > 0 && state.tide >= splitterMinTide;
  const addSpitters = extraSpitters > 0;
  if (addArmored || addSplitters || addSpitters) {
    const hpScale = getTideHpScale(state.tide);
    const combined: Array<{
      readonly spawnAtTick: number;
      readonly order: number;
      readonly spec: AsherSpec;
      readonly laneX: number | null;
    }> = [];
    let order = 0;
    for (let i = 0; i < state.tideState.pendingSpawns.length; i += 1) {
      const entry = state.tideState.pendingSpawns[i]!;
      combined.push({
        spawnAtTick: entry.spawnAtTick,
        order,
        spec: entry.spec,
        laneX: entry.laneX,
      });
      order += 1;
    }
    if (addArmored) {
      const armoredSpec = makeDataAsherSpec('slag-carapace', hpScale);
      for (let m = 0; m < extraArmored; m += 1) {
        combined.push({
          spawnAtTick: Math.max(0, Math.round((3.0 + m * 6.5) * TICK_RATE)),
          order,
          spec: armoredSpec,
          laneX: null,
        });
        order += 1;
      }
    }
    if (addSplitters) {
      const splitterSpec = makeDataAsherSpec('fissure-husk', hpScale);
      for (let m = 0; m < extraSplitters; m += 1) {
        combined.push({
          spawnAtTick: Math.max(0, Math.round((2.0 + m * 5.5) * TICK_RATE)),
          order,
          spec: splitterSpec,
          laneX: null,
        });
        order += 1;
      }
    }
    if (addSpitters) {
      const spitterSpec = makeDataAsherSpec('ember-spitter', hpScale);
      for (let m = 0; m < extraSpitters; m += 1) {
        combined.push({
          spawnAtTick: Math.max(0, Math.round((2.5 + m * 6.0) * TICK_RATE)),
          order,
          spec: spitterSpec,
          laneX: null,
        });
        order += 1;
      }
    }
    combined.sort((a, b) =>
      a.spawnAtTick !== b.spawnAtTick ? a.spawnAtTick - b.spawnAtTick : a.order - b.order,
    );
    state.tideState.pendingSpawns = combined.map((entry) => ({
      spawnAtTick: entry.spawnAtTick,
      spec: entry.spec,
      laneX: entry.laneX,
    }));
    state.tideState.totalToSpawn = state.tideState.pendingSpawns.length;
  }

  const spawnRateMult = sanitizeFinite(cm.spawnRateMultiplier, 1, 0.01, 100);
  if (spawnRateMult !== 1 && state.tideState.pendingSpawns.length > 0) {
    const scaled = state.tideState.pendingSpawns.map((entry, index) => ({
      spawnAtTick:
        entry.spec.isBoss === true
          ? entry.spawnAtTick
          : Math.max(0, Math.round(entry.spawnAtTick / spawnRateMult)),
      order: index,
      spec: entry.spec,
      laneX: entry.laneX,
    }));
    scaled.sort((a, b) =>
      a.spawnAtTick !== b.spawnAtTick ? a.spawnAtTick - b.spawnAtTick : a.order - b.order,
    );
    state.tideState.pendingSpawns = scaled.map((entry) => ({
      spawnAtTick: entry.spawnAtTick,
      spec: entry.spec,
      laneX: entry.laneX,
    }));
  }

  state.tideProgress = state.tideState.totalToSpawn === 0 ? 1 : 0;
  state.phase = 'combat';

  events.push({
    type: 'tide_start',
    tick: state.tick,
    tide: state.tide,
    totalTides: state.totalTides,
    isBossTide: state.tideState.isBossTide,
  });
}

/**
 * Deterministically fast-forwards a simulation state to `targetTide` (>= 2),
 * accumulating realistic kills/scrap/score/elapsedMs for each simulated prior cleared tide
 * and applying the exact same rule-card / field-tuning draft cadence using the sim PRNG.
 * Finishes by launching `targetTide` cleanly in `'combat'` phase via `beginTide`.
 */
export function fastForwardSimToTide(
  state: SimState,
  targetTide: number,
  opts: FastForwardTideOptions = {},
): SimEvent[] {
  if (!Number.isFinite(targetTide)) {
    return [];
  }
  const maxTide = Math.trunc(sanitizeFinite(state.totalTides, 1, 1, 1_000));
  const rawTarget = Math.trunc(targetTide);
  if (rawTarget < 2 || maxTide < 2) {
    return [];
  }
  const clampedTarget = clamp(rawTarget, 2, maxTide);
  const startFrom = Math.max(1, Math.trunc(sanitizeFinite(state.tide, 1, 1, maxTide)));
  if (clampedTarget <= startFrom) {
    return [];
  }

  const tideProvider = resolveTideProvider(state, opts.tideProvider);
  const cardPool = opts.upgradeCards;
  const tuningPool = opts.fieldTunings;

  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.upgradeChoices = [];
  state.activeDraftKind = null;
  state.summary = null;

  for (let t = startFrom; t < clampedTarget; t += 1) {
    const cfg = tideProvider(t);
    const rewardMultiplier = sanitizeFinite(state.rewardMultiplier, 1, 0, 1_000);
    let tideKills = 0;
    let tideRawReward = 0;
    for (let g = 0; g < cfg.groups.length; g += 1) {
      const group = cfg.groups[g]!;
      const count = Math.trunc(sanitizeFinite(group.count, 0, 0, 10_000));
      const reward = Math.trunc(sanitizeFinite(group.spec.reward, 0, 0, 1_000_000));
      tideKills += count;
      tideRawReward += count * reward;
    }
    const tideScrap = Math.round(tideRawReward * rewardMultiplier);
    state.kills += tideKills;
    state.scrap += tideScrap;
    state.score += tideScrap * 10;
    state.elapsedMs += FAST_FORWARD_MS_PER_TIDE;
    state.tide = t;

    const cm = state.cardMods;
    const hasWager =
      cm.cleanClearDamageBonus > 0 ||
      cm.cleanClearArmorShredBonus > 0 ||
      cm.cleanClearExtraDraftChoices > 0;
    if (hasWager) {
      cm.activeTideArmorShredBonus = clamp(cm.cleanClearArmorShredBonus, 0, 1);
      cm.activeTideDamageBonus = cm.cleanClearDamageBonus;
      cm.pendingDraftChoicesCount =
        3 +
        Math.max(0, Math.trunc(sanitizeFinite(cm.cleanClearExtraDraftChoices, 0, 0, 10)));
    }

    if (state.enableUpgrades) {
      const draftCount = Math.max(
        1,
        Math.trunc(sanitizeFinite(cm.pendingDraftChoicesCount, 3, 1, 10)),
      );
      const draftKind = resolveDraftOfferKind(state, cardPool, tuningPool);
      const choices =
        draftKind === 'rule_card'
          ? rollUpgradeChoices(state, draftCount, cardPool)
          : draftKind === 'field_tuning'
            ? rollFieldTuningChoices(state, draftCount, tuningPool)
            : [];
      if (draftKind !== null && choices.length > 0) {
        if (draftKind === 'rule_card') {
          recordOfferedRuleCards(state, choices, cardPool);
        }
        let candidateChoices = choices;
        if (draftKind === 'rule_card' && choices.length > 1) {
          let minPenalty = Number.POSITIVE_INFINITY;
          const penalties: number[] = [];
          for (let ci = 0; ci < choices.length; ci += 1) {
            const p = computeFastForwardRuleCardPenalty(
              choices[ci]!.id,
              state.appliedUpgrades,
              t,
              clampedTarget,
            );
            penalties.push(p);
            if (p < minPenalty) {
              minPenalty = p;
            }
          }
          const bestChoices: typeof choices = [];
          for (let ci = 0; ci < choices.length; ci += 1) {
            if (penalties[ci] === minPenalty) {
              bestChoices.push(choices[ci]!);
            }
          }
          if (bestChoices.length > 0) {
            candidateChoices = bestChoices;
          }
        }
        const pickIdx = Math.min(
          candidateChoices.length - 1,
          Math.floor(nextFloat(state) * candidateChoices.length),
        );
        const chosen = candidateChoices[pickIdx]!;
        if (draftKind === 'field_tuning') {
          applyFieldTuning(state, chosen.id, tuningPool);
        } else {
          applyUpgradeCard(state, chosen.id, cardPool);
        }
      }
      state.upgradeChoices = [];
      state.activeDraftKind = null;
    }

    cm.pendingDraftChoicesCount = 3;
    state.hp = normalizeHp(state.maxHp, state.maxHp);
    state.turret.heat = 0;
    state.turret.overheated = false;
    state.turret.overheatExtraLockTicks = 0;
    state.turret.overheatCycleInitialLockSec = 0;
    state.turret.overheatCycleLockCutUsedSec = 0;
    state.turret.fireCooldown = 0;
    state.turret.fireCooldownTier = state.turret.throttleTier;
    state.turret.ceaseFireTicks = undefined;
    state.turret.recoil = 0;
    state.turret.inRedlineZone = false;
  }

  const events: SimEvent[] = [];
  beginTide(state, clampedTarget, events, tideProvider);
  state.lastEvents = events;
  return events;
}

function findNextPendingBoss(pendingSpawns: readonly PendingSpawn[]): PendingSpawn | null {
  for (let i = 0; i < pendingSpawns.length; i += 1) {
    const entry = pendingSpawns[i]!;
    if (entry.spec.isBoss) {
      return entry;
    }
  }
  return null;
}

function updateBossWarningState(state: SimState, events: SimEvent[]): void {
  const ts = state.tideState;
  const nextBoss = findNextPendingBoss(ts.pendingSpawns);
  if (nextBoss === null) {
    ts.bossWarningTicksLeft = 0;
    ts.bossWarningName = '';
    ts.bossWarningEmitted = false;
    return;
  }

  const leadTicks = getTidebringerWarningLeadTicks(nextBoss.spec.tidebringerId);
  const ticksUntil = nextBoss.spawnAtTick - ts.tideTick;
  if (ticksUntil > leadTicks) {
    ts.bossWarningTicksLeft = 0;
    ts.bossWarningName = '';
    ts.bossWarningEmitted = false;
    return;
  }

  if (ticksUntil <= 0 && !ts.bossWarningEmitted) {
    ts.bossWarningTicksLeft = 0;
    ts.bossWarningName = '';
    return;
  }

  const clampedTicksLeft = Math.max(0, ticksUntil);
  ts.bossWarningTicksLeft = clampedTicksLeft;
  ts.bossWarningName = nextBoss.spec.name;

  if (!ts.bossWarningEmitted) {
    ts.bossWarningEmitted = true;
    events.push({
      type: 'boss_warning',
      tick: state.tick,
      tide: state.tide,
      name: nextBoss.spec.name,
      leadTicks: clampedTicksLeft,
      corridorCenterX: (state.world.roadLeft + state.world.roadRight) * 0.5,
      corridorHalfWidth: BOSS_CORRIDOR_HALF_WIDTH,
    });
  }
}

function hasEntryLineSpawnClearance(
  state: SimState,
  radius: number,
  avoidCorridor: boolean,
): boolean {
  const safeRadius = sanitizeFinite(radius, DEFAULT_ASHER_SPEC.radius, 1, 200);
  const roadLeft = sanitizeFinite(state.world.roadLeft, 0, -100_000, 100_000);
  const roadRight = sanitizeFinite(state.world.roadRight, roadLeft + 2, roadLeft, 100_000);
  const centerX = (roadLeft + roadRight) * 0.5;
  const rawMinX = Math.min(roadLeft + safeRadius, centerX);
  const rawMaxX = Math.max(roadRight - safeRadius, centerX);
  const spawnWidthMult = clamp(
    sanitizeFinite(state.cardMods.spawnWidthMultiplier, 1, 0.05, 1),
    0.05,
    1,
  );
  const compressSpawn = !avoidCorridor && spawnWidthMult < 1;
  const compressFlanks = avoidCorridor && spawnWidthMult < 1;
  const minX = compressSpawn
    ? clamp(centerX + (rawMinX - centerX) * spawnWidthMult, rawMinX, rawMaxX)
    : rawMinX;
  const maxX = compressSpawn
    ? clamp(centerX + (rawMaxX - centerX) * spawnWidthMult, rawMinX, rawMaxX)
    : rawMaxX;
  const leftFlankMax = Math.max(minX, centerX - BOSS_CORRIDOR_HALF_WIDTH - safeRadius);
  const rightFlankMin = Math.min(maxX, centerX + BOSS_CORRIDOR_HALF_WIDTH + safeRadius);
  const splitFlanks = avoidCorridor && leftFlankMax > minX && rightFlankMin < maxX;
  const leftFlankMin =
    compressFlanks && splitFlanks
      ? clamp(leftFlankMax - (leftFlankMax - rawMinX) * spawnWidthMult, rawMinX, leftFlankMax)
      : minX;
  const rightFlankMax =
    compressFlanks && splitFlanks
      ? clamp(rightFlankMin + (rawMaxX - rightFlankMin) * spawnWidthMult, rightFlankMin, rawMaxX)
      : maxX;
  const y = -safeRadius;
  const ashers = state.ashers;
  const asherLen = ashers.length;

  clearScratchArray(entryBandAshersScratch);
  try {
    for (let ai = 0; ai < asherLen; ai += 1) {
      const other = ashers[ai]!;
      if (
        other.hp <= 0 ||
        other.speed <= 0 ||
        !Number.isFinite(other.x) ||
        !Number.isFinite(other.y) ||
        !Number.isFinite(other.radius) ||
        other.radius <= 0
      ) {
        continue;
      }
      const minDist = (safeRadius + other.radius) * 0.85;
      const dy = y - other.y;
      if (dy >= minDist || dy <= -minDist) {
        continue;
      }
      entryBandAshersScratch.push(other);
    }

    const bandLen = entryBandAshersScratch.length;
    if (bandLen === 0) {
      return true;
    }

    const flankSlots = 5;
    const totalSlots = splitFlanks ? flankSlots * 2 : 16;
    for (let slot = 0; slot < totalSlots; slot += 1) {
      let candX: number;
      if (splitFlanks) {
        const isLeft = slot < flankSlots;
        const fMin = isLeft ? leftFlankMin : rightFlankMin;
        const fMax = isLeft ? leftFlankMax : rightFlankMax;
        candX = fMin + ((fMax - fMin) * (slot % flankSlots)) / (flankSlots - 1);
      } else {
        candX = minX + ((maxX - minX) * slot) / (totalSlots - 1);
      }
      let blocked = false;
      for (let ai = 0; ai < bandLen; ai += 1) {
        const other = entryBandAshersScratch[ai]!;
        const minDist = (safeRadius + other.radius) * 0.85;
        const dx = candX - other.x;
        if (dx >= minDist || dx <= -minDist) {
          continue;
        }
        const dy = y - other.y;
        if (dx * dx + dy * dy < minDist * minDist) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        return true;
      }
    }
    return false;
  } finally {
    clearScratchArray(entryBandAshersScratch);
  }
}

export function stepTideSpawner(
  state: SimState,
  events: SimEvent[],
  tideProvider: TideProvider = getDefaultTideConfig,
  cardPoolOverride?: readonly AnyUpgradeCardDef[],
  tuningPoolOverride?: readonly FieldTuningDef[],
  corridorActiveOverride?: boolean,
): void {
  if (state.phase === 'intermission') {
    state.tideState.intermissionTicksLeft -= 1;
    if (state.tideState.intermissionTicksLeft <= 0) {
      if (state.tideState.pendingUpgradeAfterClear) {
        state.tideState.pendingUpgradeAfterClear = false;
        const draftCount = Math.max(
          1,
          Math.trunc(sanitizeFinite(state.cardMods.pendingDraftChoicesCount, 3, 1, 10)),
        );
        const draftKind = resolveDraftOfferKind(state, cardPoolOverride, tuningPoolOverride);
        const choices =
          draftKind === 'rule_card'
            ? rollUpgradeChoices(state, draftCount, cardPoolOverride)
            : draftKind === 'field_tuning'
              ? rollFieldTuningChoices(state, draftCount, tuningPoolOverride)
              : [];
        if (draftKind !== null && choices.length > 0) {
          if (draftKind === 'rule_card') {
            recordOfferedRuleCards(state, choices, cardPoolOverride);
          }
          state.upgradeChoices = choices;
          state.activeDraftKind = draftKind;
          state.phase = 'upgrade';
          events.push({
            type: 'upgrade_offered',
            tick: state.tick,
            tide: state.tide,
            draftKind,
            choices: choices.map((choice) => ({ ...choice })),
          });
          return;
        }
      }
      beginTide(state, state.tide + 1, events, tideProvider);
    }
    return;
  }

  if (state.phase !== 'combat') {
    return;
  }

  const ts = state.tideState;
  const currentTideTick = ts.tideTick;
  const corridorCenterX = (state.world.roadLeft + state.world.roadRight) * 0.5;
  let corridorActive = corridorActiveOverride === true;
  let corridorResolved = corridorActiveOverride !== undefined;
  let bossSpawnedThisTick = false;

  // Entry-line backpressure gate (zero-GC in-place compaction): never spawn free-lane non-Boss
  // units directly on top of a saturated entry row (Boss-corridor flanks, narrow-choke, or dense late tides).
  // Keep strict FIFO order among deferred free-lane spawns while never delaying Boss or explicit-lane spawns.
  let writeIdx = 0;
  let queueBlocked = false;
  const pendingLen = ts.pendingSpawns.length;
  for (let idx = 0; idx < pendingLen; idx += 1) {
    const entry = ts.pendingSpawns[idx]!;
    if (entry.spawnAtTick > currentTideTick) {
      if (writeIdx !== idx) {
        for (let rem = idx; rem < pendingLen; rem += 1) {
          ts.pendingSpawns[writeIdx] = ts.pendingSpawns[rem]!;
          writeIdx += 1;
        }
      } else {
        writeIdx = pendingLen;
      }
      break;
    }

    if (!corridorResolved) {
      corridorActive = isBossCorridorActive(state);
      corridorResolved = true;
    }

    const entryGateActive =
      !entry.spec.isBoss &&
      entry.laneX === null &&
      entry.spec.speed !== 0;
    let forcedByTimeout = false;
    if (entryGateActive) {
      const entryRadius = sanitizeFinite(entry.spec.radius, DEFAULT_ASHER_SPEC.radius, 1, 200);
      const hasClearance =
        !queueBlocked &&
        hasEntryLineSpawnClearance(state, entryRadius, corridorActive);
      forcedByTimeout =
        !queueBlocked &&
        !hasClearance &&
        currentTideTick - entry.spawnAtTick >= MAX_ENTRY_DEFER_TICKS;
      if (!hasClearance && !forcedByTimeout) {
        queueBlocked = true;
        ts.pendingSpawns[writeIdx] = entry;
        writeIdx += 1;
        continue;
      }
    }

    let effectiveLaneX = entry.laneX;
    if (
      !entry.spec.isBoss &&
      corridorActive &&
      effectiveLaneX !== null &&
      Math.abs(effectiveLaneX - corridorCenterX) <= BOSS_SPAWN_SHIFT_HALF_WIDTH
    ) {
      effectiveLaneX =
        ts.spawnedCount % 2 === 0 ? HIGHWAY_LANES[0]! : HIGHWAY_LANES[4]!;
    }
    const useEntryGridFallback =
      entryGateActive &&
      (corridorActive ||
        entry.spawnAtTick < currentTideTick ||
        state.cardMods.spawnWidthMultiplier < 1);
    spawnAsherFromSpec(
      state,
      entry.spec,
      effectiveLaneX,
      events,
      undefined,
      useEntryGridFallback,
      forcedByTimeout,
      corridorActive,
    );
    ts.spawnedCount += 1;
    if (forcedByTimeout) {
      queueBlocked = true;
    }
    if (entry.spec.isBoss) {
      bossSpawnedThisTick = true;
      corridorActive = isBossCorridorActive(state);
      corridorResolved = true;
    }
  }

  ts.pendingSpawns.length = writeIdx;
  ts.tideTick = currentTideTick + 1;

  if (bossSpawnedThisTick) {
    ts.bossWarningEmitted = false;
  }

  updateBossWarningState(state, events);
  updateTideProgress(state);

  if (ts.pendingSpawns.length === 0 && state.ashers.length === 0) {
    state.tideProgress = 1;
    events.push({
      type: 'tide_clear',
      tick: state.tick,
      tide: state.tide,
    });

    if (state.tide >= state.totalTides) {
      state.phase = 'victory';
      state.summary = {
        outcome: 'victory',
        finalTide: state.tide,
        kills: state.kills,
        score: state.score,
        scrap: state.scrap,
        elapsedMs: state.elapsedMs,
      };
      events.push({
        type: 'run_end',
        tick: state.tick,
        outcome: 'victory',
        finalTide: state.tide,
        kills: state.kills,
        score: state.score,
      });
    } else {
      const clearHeal = sanitizeFinite(state.clearHealAmount, 0, 0, 1_000_000_000);
      const repairMult = sanitizeFinite(state.cardMods.tideRepairMultiplier, 1, 0, 100);
      const totalRepair = Math.round((DEFAULT_TIDE_CLEAR_REPAIR + clearHeal) * repairMult);
      if (totalRepair > 0 && state.hp > 0) {
        if (convertHullHealToBarrierExpansion(state, totalRepair) < 0) {
          state.hp = normalizeHp(state.hp + totalRepair, state.maxHp);
        }
      }

      const cm = state.cardMods;
      const maxHullLossRatio = sanitizeFinite(cm.cleanClearMaxHullLossRatio, 0, 0, 0.25);
      const rawHullLoss = ts.hullLossInTide;
      const validHullLoss =
        rawHullLoss !== undefined && Number.isFinite(rawHullLoss) && rawHullLoss >= 0;
      const cleanClear =
        ts.breachedInTide === 0 ||
        (maxHullLossRatio > 0 &&
          validHullLoss &&
          Number.isFinite(state.maxHp) &&
          state.maxHp > 0 &&
          rawHullLoss <= state.maxHp * maxHullLossRatio + 1e-9);
      const hasWager =
        cm.cleanClearDamageBonus > 0 ||
        cm.cleanClearArmorShredBonus > 0 ||
        cm.cleanClearExtraDraftChoices > 0;
      if (hasWager) {
        if (cleanClear) {
          cm.activeTideArmorShredBonus = clamp(cm.cleanClearArmorShredBonus, 0, 1);
          cm.activeTideDamageBonus = cm.cleanClearDamageBonus;
          cm.pendingDraftChoicesCount =
            3 +
            Math.max(0, Math.trunc(sanitizeFinite(cm.cleanClearExtraDraftChoices, 0, 0, 10)));
        } else {
          cm.activeTideArmorShredBonus = 0;
          cm.activeTideDamageBonus = 0;
          cm.pendingDraftChoicesCount = 3;
        }
      }

      const draftCount = Math.max(
        1,
        Math.trunc(sanitizeFinite(cm.pendingDraftChoicesCount, 3, 1, 10)),
      );
      const draftKind = state.enableUpgrades
        ? resolveDraftOfferKind(state, cardPoolOverride, tuningPoolOverride)
        : null;
      if (draftKind !== null) {
        if (ts.intermissionDurationTicks > 0) {
          state.phase = 'intermission';
          ts.intermissionTicksLeft = Math.min(
            POST_CLEAR_PAUSE_TICKS,
            ts.intermissionDurationTicks,
          );
          ts.pendingUpgradeAfterClear = true;
          return;
        }

        const choices =
          draftKind === 'rule_card'
            ? rollUpgradeChoices(state, draftCount, cardPoolOverride)
            : rollFieldTuningChoices(state, draftCount, tuningPoolOverride);
        if (choices.length > 0) {
          if (draftKind === 'rule_card') {
            recordOfferedRuleCards(state, choices, cardPoolOverride);
          }
          state.upgradeChoices = choices;
          state.activeDraftKind = draftKind;
          state.phase = 'upgrade';
          events.push({
            type: 'upgrade_offered',
            tick: state.tick,
            tide: state.tide,
            draftKind,
            choices: choices.map((choice) => ({ ...choice })),
          });
          return;
        }
      }

      if (ts.intermissionDurationTicks > 0) {
        state.phase = 'intermission';
        ts.intermissionTicksLeft = ts.intermissionDurationTicks;
        ts.pendingUpgradeAfterClear = false;
      } else {
        beginTide(state, state.tide + 1, events, tideProvider);
      }
    }
  }
}
