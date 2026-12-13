/**
 * Zero-GC live combat danger telegraph collector.
 *
 * Translates active combat threats into preallocated `TelegraphCueSpec` scratch slots
 * consumable directly by `drawTelegraphCueBatch` with zero per-frame heap allocations,
 * zero `src/sim` coupling, and strict fail-closed input hardening:
 *
 * - Source 1 (`ranged_drop`): in-flight Spitter acid (`standard`) & Scorch-Hexer heat
 *   (`critical`) bolts from `HordeSpecialFxController.getActiveSpitsView()`.
 * - Source 2 (`area_blast`): imminent living non-Boss volatile self-destruct Ashlings
 *   (`selfDestructOnAttack === true`) closing within `VOLATILE_TELEGRAPH_ENGAGE_DIST_PX`
 *   of `defenseLineY`.
 */

import { clamp, clamp01 } from './config';
import type { SpitBoltVariant } from './hordeSpecialFx';
import {
  TELEGRAPH_DEFAULT_CLIP_BOUNDS,
  type TelegraphClipBounds,
  type TelegraphCueSpec,
  type TelegraphDrawOptions,
  type TelegraphKind,
  type TelegraphPassMode,
  type TelegraphUrgency,
} from './telegraphVisuals';
import type { FillStyleBatchScratch } from './graphicsBatch';

/** Maximum number of live combat danger telegraph cues emitted per frame. */
export const MAX_COMBAT_TELEGRAPH_CUES = 12;

/** Distance (px) above `defenseLineY` at which volatile self-destruct Ashlings project an `area_blast` cue. */
export const VOLATILE_TELEGRAPH_ENGAGE_DIST_PX = 190;

/** Upper exclusive `travelProgress` cutoff for in-flight ranged drop telegraphs. */
export const RANGED_DROP_MAX_TRAVEL_PROGRESS = 0.96;

/**
 * Calm peak alpha cap for cooldown-throttled (`bright === false`) rapid Spitter/Scorch-Hexer
 * ranged drops so staggered >3 Hz volleys keep single & 2x-stacked `|ΔL| < 0.09` (WCAG 2.1 SC 2.3.1).
 */
export const RANGED_DROP_THROTTLED_ALPHA = 0.1;

/** Crisp landing-reticle radius (px) for standard Ember-Spitter acid bolts. */
export const RANGED_DROP_ACID_RADIUS_PX = 26;

/** Crisp landing-reticle radius (px) for critical Scorch-Hexer heat bolts. */
export const RANGED_DROP_HEAT_RADIUS_PX = 30;

/** Normalized volatile approach progress threshold that escalates urgency from `standard` to `critical`. */
export const VOLATILE_CRITICAL_PROGRESS_THRESHOLD = 0.65;

/** Multiplier & clamp bounds converting a volatile Ashling's body radius to its blast telegraph radius. */
export const VOLATILE_BLAST_RADIUS_MULT = 2.4;
export const VOLATILE_BLAST_RADIUS_MIN_PX = 34;
export const VOLATILE_BLAST_RADIUS_MAX_PX = 62;

/** Strict `< 0.999` ceiling guaranteeing `drawTelegraphCue` never rejects `progress >= 1`. */
export const MAX_COLLECTED_TELEGRAPH_PROGRESS = 0.998;

const HALF_PI = Math.PI * 0.5;

/**
 * Preallocated mutable cue slot structurally assignable to `TelegraphCueSpec`.
 * Keeps `sourceX`/`sourceY` metadata for `ranged_drop` inspection alongside `incomingAngleRad`.
 */
export interface MutableCombatTelegraphCue {
  kind: TelegraphKind;
  x: number;
  y: number;
  progress: number;
  radius: number | undefined;
  width?: number | undefined;
  length?: number | undefined;
  endY?: number | undefined;
  incomingAngleRad: number | undefined;
  urgency: TelegraphUrgency;
  alpha: number;
  throttled: boolean;
  sourceX: number | undefined;
  sourceY: number | undefined;
}

/**
 * Preallocated mutable `TelegraphDrawOptions` scratch for zero-GC scene wiring.
 */
export interface MutableTelegraphDrawOptions {
  clipBounds: TelegraphClipBounds;
  flashVisible: boolean;
  flashIntensity: number;
  timeMs: number;
  reducedMotion: boolean;
  passMode?: TelegraphPassMode | undefined;
  batchScratch?: FillStyleBatchScratch | undefined;
}

/**
 * Structural duck-typed bolt snapshot compatible with `AcidSpitBolt`.
 */
export interface CombatTelegraphSpitBoltLike {
  readonly sourceX: number;
  readonly sourceY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly travelProgress: number;
  readonly variant?: SpitBoltVariant | undefined;
  readonly impactRadius?: number | undefined;
  readonly bright?: boolean | undefined;
}

/**
 * Structural duck-typed Ashling snapshot compatible with `Asher` without importing `src/sim`.
 */
export interface CombatTelegraphAsherLike {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly hp: number;
  readonly isBoss?: boolean | undefined;
  readonly selfDestructOnAttack?: boolean | undefined;
}

/**
 * Allocates a reusable fixed-capacity array of mutable `TelegraphCueSpec` slots once at setup time.
 */
export function createCombatTelegraphScratch(
  capacity: number = MAX_COMBAT_TELEGRAPH_CUES,
): MutableCombatTelegraphCue[] {
  if (!Number.isFinite(capacity) || capacity <= 0) {
    return [];
  }
  const count = Math.floor(capacity);
  const slots: MutableCombatTelegraphCue[] = [];
  for (let i = 0; i < count; i += 1) {
    slots.push({
      kind: 'area_blast',
      x: 0,
      y: 0,
      progress: 0,
      radius: VOLATILE_BLAST_RADIUS_MIN_PX,
      incomingAngleRad: undefined,
      urgency: 'standard',
      alpha: 1,
      throttled: false,
      sourceX: undefined,
      sourceY: undefined,
    });
  }
  return slots;
}

/**
 * Allocates a reusable mutable `TelegraphDrawOptions` scratch once at scene setup time.
 */
export function createTelegraphDrawOptionsScratch(
  clipBounds: TelegraphClipBounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS,
): MutableTelegraphDrawOptions {
  return {
    clipBounds,
    flashVisible: false,
    flashIntensity: 0,
    timeMs: 0,
    reducedMotion: false,
  };
}

// Compile-time structural contract check: scratch types stay assignable to telegraphVisuals types.
type AssertAssignable<T, _U extends T> = true;
type _CheckCueSpecAssignable = AssertAssignable<TelegraphCueSpec, MutableCombatTelegraphCue>;
type _CheckOptionsAssignable = AssertAssignable<TelegraphDrawOptions, MutableTelegraphDrawOptions>;
const _TYPE_CONTRACT_OK: _CheckCueSpecAssignable & _CheckOptionsAssignable = true;
void _TYPE_CONTRACT_OK;

function urgencyRank(urgency: TelegraphUrgency | undefined): number {
  if (urgency === 'boss') {
    return 2;
  }
  if (urgency === 'critical') {
    return 1;
  }
  return 0;
}

function kindRank(kind: TelegraphKind): number {
  return kind === 'ranged_drop' ? 1 : 0;
}

function isCandidateHigherPriority(
  candUrgencyRank: number,
  candProgress: number,
  candY: number,
  candX: number,
  candKindRank: number,
  existing: MutableCombatTelegraphCue,
): boolean {
  const exUrgencyRank = urgencyRank(existing.urgency);
  if (candUrgencyRank !== exUrgencyRank) {
    return candUrgencyRank > exUrgencyRank;
  }
  if (candProgress !== existing.progress) {
    return candProgress > existing.progress;
  }
  if (candY !== existing.y) {
    return candY > existing.y;
  }
  if (candX !== existing.x) {
    return candX < existing.x;
  }
  return candKindRank > kindRank(existing.kind);
}

function copyCueSlot(dst: MutableCombatTelegraphCue, src: MutableCombatTelegraphCue): void {
  dst.kind = src.kind;
  dst.x = src.x;
  dst.y = src.y;
  dst.progress = src.progress;
  dst.radius = src.radius;
  dst.incomingAngleRad = src.incomingAngleRad;
  dst.urgency = src.urgency;
  dst.alpha = src.alpha;
  dst.throttled = src.throttled;
  dst.sourceX = src.sourceX;
  dst.sourceY = src.sourceY;
}

function insertCueSorted(
  out: MutableCombatTelegraphCue[],
  count: number,
  capacity: number,
  kind: TelegraphKind,
  x: number,
  y: number,
  progress: number,
  radius: number,
  incomingAngleRad: number | undefined,
  urgency: TelegraphUrgency,
  sourceX: number | undefined,
  sourceY: number | undefined,
  alpha: number,
  throttled: boolean,
): number {
  const candUrgencyRank = urgencyRank(urgency);
  const candKindRank = kindRank(kind);

  if (count >= capacity) {
    const tail = out[capacity - 1]!;
    if (!isCandidateHigherPriority(candUrgencyRank, progress, y, x, candKindRank, tail)) {
      return count;
    }
  }

  let pos = count < capacity ? count : capacity - 1;
  while (
    pos > 0 &&
    isCandidateHigherPriority(candUrgencyRank, progress, y, x, candKindRank, out[pos - 1]!)
  ) {
    copyCueSlot(out[pos]!, out[pos - 1]!);
    pos -= 1;
  }

  const dst = out[pos]!;
  dst.kind = kind;
  dst.x = x;
  dst.y = y;
  dst.progress = progress;
  dst.radius = radius;
  dst.incomingAngleRad = incomingAngleRad;
  dst.urgency = urgency;
  dst.alpha = alpha;
  dst.throttled = throttled;
  dst.sourceX = sourceX;
  dst.sourceY = sourceY;

  return count < capacity ? count + 1 : capacity;
}

function computeIncomingAngleRad(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
): number {
  let dx = sourceX - targetX;
  let dy = sourceY - targetY;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    dx = sourceX * 0.5 - targetX * 0.5;
    dy = sourceY * 0.5 - targetY * 0.5;
  }
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) {
    return -HALF_PI;
  }
  const angle = Math.atan2(dy, dx);
  return Number.isFinite(angle) ? angle : -HALF_PI;
}

/**
 * Collects live combat danger telegraph cues into preallocated scratch slots `out[0..count-1]`
 * with ZERO per-frame heap allocations, deterministic priority ordering (`critical` before
 * `standard`, highest `progress` first), and fail-closed validation on all inputs.
 *
 * Returns the active cue count in `[0, capacity]`.
 */
export function collectCombatTelegraphCues(
  out: MutableCombatTelegraphCue[],
  spits: readonly CombatTelegraphSpitBoltLike[] | null | undefined,
  ashers: readonly CombatTelegraphAsherLike[] | null | undefined,
  topEngageY: number,
  defenseLineY: number,
  maxCues?: number,
): number {
  if (!out || out.length === 0) {
    return 0;
  }
  if (
    !Number.isFinite(topEngageY) ||
    !Number.isFinite(defenseLineY) ||
    !(defenseLineY > topEngageY)
  ) {
    return 0;
  }

  let capacity = out.length;
  if (maxCues !== undefined) {
    if (!Number.isFinite(maxCues) || maxCues <= 0) {
      return 0;
    }
    const requested = Math.floor(maxCues);
    if (requested < capacity) {
      capacity = requested;
    }
  }
  for (let i = 0; i < capacity; i += 1) {
    if (!out[i]) {
      capacity = i;
      break;
    }
  }
  if (capacity <= 0) {
    return 0;
  }

  let count = 0;

  // Source 1: In-flight Spitter / Scorch-Hexer Bolts (`ranged_drop`)
  if (spits && spits.length > 0) {
    for (let i = 0; i < spits.length; i += 1) {
      const bolt = spits[i];
      if (!bolt) {
        continue;
      }
      const sourceX = bolt.sourceX;
      const sourceY = bolt.sourceY;
      const targetX = bolt.targetX;
      const targetY = bolt.targetY;
      const rawProgress = bolt.travelProgress;
      if (
        !Number.isFinite(sourceX) ||
        !Number.isFinite(sourceY) ||
        !Number.isFinite(targetX) ||
        !Number.isFinite(targetY) ||
        !Number.isFinite(rawProgress) ||
        rawProgress < 0 ||
        rawProgress >= RANGED_DROP_MAX_TRAVEL_PROGRESS
      ) {
        continue;
      }
      if (
        bolt.impactRadius !== undefined &&
        (!Number.isFinite(bolt.impactRadius) || bolt.impactRadius < 0)
      ) {
        continue;
      }

      const isHeat = bolt.variant === 'heat';
      const urgency: TelegraphUrgency = isHeat ? 'critical' : 'standard';
      const radius = isHeat ? RANGED_DROP_HEAT_RADIUS_PX : RANGED_DROP_ACID_RADIUS_PX;
      const progress = clamp01(rawProgress);
      const incomingAngleRad = computeIncomingAngleRad(sourceX, sourceY, targetX, targetY);
      const isThrottled = bolt.bright === false;
      const cueAlpha = isThrottled ? RANGED_DROP_THROTTLED_ALPHA : 1;

      count = insertCueSorted(
        out,
        count,
        capacity,
        'ranged_drop',
        targetX,
        targetY,
        progress,
        radius,
        incomingAngleRad,
        urgency,
        sourceX,
        sourceY,
        cueAlpha,
        isThrottled,
      );
    }
  }

  // Source 2: Imminent Volatile Self-Destruct Ashlings (`area_blast`)
  if (ashers && ashers.length > 0) {
    for (let i = 0; i < ashers.length; i += 1) {
      const asher = ashers[i];
      if (!asher) {
        continue;
      }
      if (asher.isBoss === true || asher.selfDestructOnAttack !== true) {
        continue;
      }
      const hp = asher.hp;
      const x = asher.x;
      const y = asher.y;
      const bodyRadius = asher.radius;
      if (
        !Number.isFinite(hp) ||
        !(hp > 0) ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(bodyRadius) ||
        !(bodyRadius > 0)
      ) {
        continue;
      }
      if (y < topEngageY) {
        continue;
      }

      const distToLine = defenseLineY - y;
      if (
        !Number.isFinite(distToLine) ||
        !(distToLine > 0) ||
        distToLine > VOLATILE_TELEGRAPH_ENGAGE_DIST_PX
      ) {
        continue;
      }

      const rawProgress = 1 - distToLine / VOLATILE_TELEGRAPH_ENGAGE_DIST_PX;
      const progress = Math.min(MAX_COLLECTED_TELEGRAPH_PROGRESS, clamp01(rawProgress));
      const cueRadius = clamp(
        bodyRadius * VOLATILE_BLAST_RADIUS_MULT,
        VOLATILE_BLAST_RADIUS_MIN_PX,
        VOLATILE_BLAST_RADIUS_MAX_PX,
      );
      const urgency: TelegraphUrgency =
        progress >= VOLATILE_CRITICAL_PROGRESS_THRESHOLD ? 'critical' : 'standard';

      count = insertCueSorted(
        out,
        count,
        capacity,
        'area_blast',
        x,
        y,
        progress,
        cueRadius,
        undefined,
        urgency,
        undefined,
        undefined,
        1,
        false,
      );
    }
  }

  // [R113-1] Normalize concurrent throttled ranged_drop cues by 1/K (zero GC) so stacking up to
  // MAX_COMBAT_TELEGRAPH_CUES=12 cooldown-gated bolts keeps combined |ΔL| strictly below 0.09.
  if (count > 1) {
    let throttledRangedCount = 0;
    for (let i = 0; i < count; i += 1) {
      const slot = out[i]!;
      if (slot.kind === 'ranged_drop' && slot.throttled) {
        throttledRangedCount += 1;
      }
    }
    if (throttledRangedCount > 1) {
      const normalizedAlpha = RANGED_DROP_THROTTLED_ALPHA / throttledRangedCount;
      for (let i = 0; i < count; i += 1) {
        const slot = out[i]!;
        if (slot.kind === 'ranged_drop' && slot.throttled) {
          slot.alpha = normalizedAlpha;
        }
      }
    }
  }

  return count;
}
