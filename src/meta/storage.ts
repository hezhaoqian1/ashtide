import {
  ALL_CARD_BY_ID,
  BATCH3A_CARD_BY_ID,
  BATCH3B_CARD_BY_ID,
  BATCH4A1_CARD_BY_ID,
  BATCH4B1_CARD_BY_ID,
  BATCH4B2_CARD_BY_ID,
} from '../data/cardsExpansion.ts';
import { TURRET_IDS, type TurretId } from '../data/types.ts';
import {
  META_BONUS_BY_ID,
  META_CARD_UNLOCKS,
  META_CARD_UNLOCK_BY_ID,
  META_GATED_CARD_IDS,
  META_TURRET_UNLOCK_BY_ID,
  STARTER_CARD_IDS,
  STARTER_TURRET_ID,
  STARTER_TURRET_IDS,
  forEachSafeArrayElement,
  isValidMetaCardId,
  isValidTurretId,
} from './catalog.ts';
import {
  MAX_BEST_TIDE,
  MAX_SAFE_META_INT,
  MAX_UNLOCKED_CARDS,
  META_BONUS_IDS,
  META_SAVE_SCHEMA_VERSION,
  type MetaBonusId,
  type MetaLoadResult,
  type MetaOnboardingState,
  type MetaSaveData,
  type MetaSaveEnvelope,
  type MetaSaveResult,
  type MutableMetaBonusLevels,
  type StorageLike,
} from './types.ts';

export const META_SAVE_KEY = 'ashtide.meta.save';
export const META_SAVE_BACKUP_KEY = 'ashtide.meta.save.bak';
export const META_SAVE_FUTURE_BACKUP_KEY = 'ashtide.meta.save.future.bak';

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const MAX_CANONICAL_NODES = 100_000;
const MAX_CANONICAL_CHARS = 4_000_000;
const MAX_VERIFIED_CURRENT_SCHEMA_RAWS = 32;
const MAX_VERIFIED_CURRENT_RAW_CHARS = 65_536;
const VERIFIED_CURRENT_SCHEMA_RAWS = new Set<string>();
const VALID_CARD_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
function recordVerifiedCurrentSchemaRaw(raw: string | null): void {
  if (
    typeof raw !== 'string' ||
    raw.length === 0 ||
    raw.length > MAX_VERIFIED_CURRENT_RAW_CHARS
  ) {
    return;
  }
  if (VERIFIED_CURRENT_SCHEMA_RAWS.has(raw)) {
    VERIFIED_CURRENT_SCHEMA_RAWS.delete(raw);
    VERIFIED_CURRENT_SCHEMA_RAWS.add(raw);
    return;
  }
  if (VERIFIED_CURRENT_SCHEMA_RAWS.size >= MAX_VERIFIED_CURRENT_SCHEMA_RAWS) {
    const oldest = VERIFIED_CURRENT_SCHEMA_RAWS.values().next().value;
    if (oldest !== undefined) {
      VERIFIED_CURRENT_SCHEMA_RAWS.delete(oldest);
    }
  }
  VERIFIED_CURRENT_SCHEMA_RAWS.add(raw);
}

function isKnownCanonicalCardId(id: string): boolean {
  return isValidMetaCardId(id);
}
const STARTER_TURRET_ID_SET: ReadonlySet<TurretId> = new Set(STARTER_TURRET_IDS);
const STARTER_CARD_ID_SET: ReadonlySet<string> = new Set(STARTER_CARD_IDS);
const NON_META_CANONICAL_CARD_COUNT = [
  ...new Set([
    ...Object.keys(ALL_CARD_BY_ID),
    ...Object.keys(BATCH3A_CARD_BY_ID),
    ...Object.keys(BATCH3B_CARD_BY_ID),
    ...Object.keys(BATCH4A1_CARD_BY_ID),
    ...Object.keys(BATCH4B1_CARD_BY_ID),
    ...Object.keys(BATCH4B2_CARD_BY_ID),
  ]),
].filter((id) => !Object.prototype.hasOwnProperty.call(META_CARD_UNLOCK_BY_ID, id)).length;

const RECOGNIZED_SAVE_DATA_KEYS: ReadonlySet<string> = new Set([
  'ash',
  'currency',
  'ashBalance',
  'totalAshEarned',
  'lifetimeAsh',
  'selectedTurretId',
  'selectedTurret',
  'unlockedTurretIds',
  'unlockedTurrets',
  'unlockedCardIds',
  'unlockedCards',
  'bonusLevels',
  'bonuses',
  'stats',
  'runsCompleted',
  'victories',
  'bestTide',
  'totalKills',
  'onboarding',
  'tutorialCompleted',
]);

const RECOGNIZED_SAVE_KEYS: ReadonlySet<string> = new Set([
  'schemaVersion',
  'version',
  ...RECOGNIZED_SAVE_DATA_KEYS,
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function readNonNegativeInt(
  value: unknown,
  fallback: number,
  max = MAX_SAFE_META_INT,
): { readonly value: number; readonly valid: boolean } {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return { value: fallback, valid: false };
  }
  const truncated = Math.trunc(value);
  const clamped = truncated > max ? max : truncated;
  return { value: clamped === 0 ? 0 : clamped, valid: true };
}

function readFirstValidNonNegativeInt(
  src: Record<string, unknown>,
  keys: readonly string[],
  fallback: number,
  max = MAX_SAFE_META_INT,
): { readonly value: number; readonly valid: boolean } {
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    if (hasOwn(src, key)) {
      const parsed = readNonNegativeInt(src[key], fallback, max);
      if (parsed.valid) {
        return parsed;
      }
    }
  }
  return { value: fallback, valid: false };
}

function collectValidTurrets(
  rawTurrets: unknown,
  unlockedTurretSet: Set<TurretId>,
): {
  readonly anyValid: boolean;
  readonly hasAllStarters: boolean;
  readonly hasCorruptEntry: boolean;
} {
  if (!Array.isArray(rawTurrets)) {
    return { anyValid: false, hasAllStarters: false, hasCorruptEntry: true };
  }
  let anyValid = false;
  let hasCorruptEntry = false;
  const seenStarterSet = new Set<TurretId>();
  forEachSafeArrayElement(rawTurrets, (candidate) => {
    if (isValidTurretId(candidate)) {
      unlockedTurretSet.add(candidate);
      anyValid = true;
      if (STARTER_TURRET_ID_SET.has(candidate)) {
        seenStarterSet.add(candidate);
      }
      if (unlockedTurretSet.size >= TURRET_IDS.length) {
        return false;
      }
    } else {
      hasCorruptEntry = true;
    }
    return undefined;
  });
  return {
    anyValid,
    hasAllStarters: seenStarterSet.size === STARTER_TURRET_IDS.length,
    hasCorruptEntry,
  };
}

function collectValidCards(
  rawCards: unknown,
  knownCardSet: Set<string>,
  canonicalCardSet: Set<string>,
  extraCardSet: Set<string>,
): {
  readonly anyKnown: boolean;
  readonly anyExtra: boolean;
  readonly hasAllStarters: boolean;
  readonly hasCorruptEntry: boolean;
} {
  if (!Array.isArray(rawCards)) {
    return { anyKnown: false, anyExtra: false, hasAllStarters: false, hasCorruptEntry: true };
  }
  let anyKnown = false;
  let anyExtra = false;
  let hasCorruptEntry = false;
  const seenStarterSet = new Set<string>();
  forEachSafeArrayElement(rawCards, (candidate) => {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (VALID_CARD_ID_PATTERN.test(trimmed)) {
        if (Object.prototype.hasOwnProperty.call(META_CARD_UNLOCK_BY_ID, trimmed)) {
          knownCardSet.add(trimmed);
          anyKnown = true;
          if (STARTER_CARD_ID_SET.has(trimmed)) {
            seenStarterSet.add(trimmed);
          }
        } else if (isKnownCanonicalCardId(trimmed)) {
          canonicalCardSet.add(trimmed);
          anyKnown = true;
        } else {
          hasCorruptEntry = true;
          anyExtra = true;
          if (extraCardSet.size < MAX_UNLOCKED_CARDS) {
            extraCardSet.add(trimmed);
          }
        }
        if (
          knownCardSet.size >= META_CARD_UNLOCKS.length &&
          canonicalCardSet.size >= NON_META_CANONICAL_CARD_COUNT &&
          extraCardSet.size >= MAX_UNLOCKED_CARDS
        ) {
          return false;
        }
      } else {
        hasCorruptEntry = true;
      }
    } else {
      hasCorruptEntry = true;
    }
    return undefined;
  });
  return {
    anyKnown,
    anyExtra,
    hasAllStarters: seenStarterSet.size === STARTER_CARD_IDS.length,
    hasCorruptEntry,
  };
}

function readVersionNumber(value: unknown, fallback: number): number {
  const safeFallback = fallback === 0 ? 0 : fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return safeFallback;
  }
  if (value > META_SAVE_SCHEMA_VERSION) {
    return value;
  }
  const truncated = Math.trunc(value);
  return truncated === 0 ? 0 : truncated;
}

function readPayloadVersion(obj: Record<string, unknown>, fallback = 0): number {
  const safeFallback = fallback === 0 ? 0 : fallback;
  const schemaVer = hasOwn(obj, 'schemaVersion') ? readVersionNumber(obj.schemaVersion, -1) : -1;
  const legacyVer = hasOwn(obj, 'version') ? readVersionNumber(obj.version, -1) : -1;
  const maxVer = Math.max(schemaVer, legacyVer);
  if (maxVer > META_SAVE_SCHEMA_VERSION) {
    return maxVer;
  }
  if (schemaVer >= 0) {
    return schemaVer;
  }
  if (legacyVer >= 0) {
    return legacyVer;
  }
  return safeFallback;
}

function readBoolean(value: unknown): { readonly value: boolean; readonly valid: boolean } {
  if (typeof value !== 'boolean') {
    return { value: false, valid: false };
  }
  return { value, valid: true };
}

function hasRecognizedSaveFields(obj: Record<string, unknown>): boolean {
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (RECOGNIZED_SAVE_KEYS.has(keys[i]!)) {
      return true;
    }
  }
  return false;
}

function hasRecognizedSaveDataFields(obj: Record<string, unknown>): boolean {
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i += 1) {
    if (RECOGNIZED_SAVE_DATA_KEYS.has(keys[i]!)) {
      return true;
    }
  }
  return false;
}

type CanonicalStackFrame =
  | {
      readonly kind: 'array';
      readonly arr: readonly unknown[];
      index: number;
    }
  | {
      readonly kind: 'object';
      readonly obj: Record<string, unknown>;
      readonly keys: readonly string[];
      index: number;
      emitted: number;
    };

function canonicalStringifyPrimitive(value: unknown): string {
  if (typeof value === 'bigint') {
    return JSON.stringify(value.toString());
  }
  const serialized = JSON.stringify(value);
  return serialized === undefined ? 'null' : serialized;
}

/**
 * Deterministic canonical JSON serialization with recursively sorted object keys.
 * Uses an explicit iterative stack with cycle detection and node/char budgets so
 * deeply nested, circular, or branching shared-reference DAG inputs never overflow
 * the JS call stack or OOM while remaining bit-identical for valid JSON.
 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string' && value.length + 2 > MAX_CANONICAL_CHARS) {
      throw new RangeError('canonical_stringify_budget_exceeded');
    }
    const serialized = canonicalStringifyPrimitive(value);
    if (serialized.length > MAX_CANONICAL_CHARS) {
      throw new RangeError('canonical_stringify_budget_exceeded');
    }
    return serialized;
  }

  const out: string[] = [];
  const ancestors = new WeakSet<object>();
  const stack: CanonicalStackFrame[] = [];
  let visitedNodes = 0;
  let emittedChars = 0;

  const emit = (chunk: string): void => {
    emittedChars += chunk.length;
    if (emittedChars > MAX_CANONICAL_CHARS) {
      throw new RangeError('canonical_stringify_budget_exceeded');
    }
    out.push(chunk);
  };

  const emitPrimitive = (primitive: unknown): void => {
    if (
      typeof primitive === 'string' &&
      primitive.length + 2 > MAX_CANONICAL_CHARS - emittedChars
    ) {
      throw new RangeError('canonical_stringify_budget_exceeded');
    }
    emit(canonicalStringifyPrimitive(primitive));
  };

  const visitNode = (): void => {
    visitedNodes += 1;
    if (visitedNodes > MAX_CANONICAL_NODES) {
      throw new RangeError('canonical_stringify_budget_exceeded');
    }
  };

  const pushContainer = (container: object): void => {
    visitNode();
    if (ancestors.has(container)) {
      emit('"[Circular]"');
      return;
    }
    ancestors.add(container);
    if (Array.isArray(container)) {
      if (container.length > MAX_CANONICAL_NODES - visitedNodes) {
        throw new RangeError('canonical_stringify_budget_exceeded');
      }
      emit('[');
      stack.push({ kind: 'array', arr: container, index: 0 });
    } else {
      emit('{');
      const obj = container as Record<string, unknown>;
      const keys = Object.keys(obj);
      if (keys.length > MAX_CANONICAL_NODES - visitedNodes) {
        throw new RangeError('canonical_stringify_budget_exceeded');
      }
      keys.sort();
      stack.push({ kind: 'object', obj, keys, index: 0, emitted: 0 });
    }
  };

  pushContainer(value);

  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.kind === 'array') {
      if (frame.index >= frame.arr.length) {
        emit(']');
        ancestors.delete(frame.arr);
        stack.pop();
        continue;
      }
      const idx = frame.index;
      frame.index += 1;
      if (idx > 0) {
        emit(',');
      }
      const elem = frame.arr[idx];
      if (elem === null || typeof elem !== 'object') {
        visitNode();
        emitPrimitive(elem);
      } else {
        pushContainer(elem);
      }
    } else {
      if (frame.index >= frame.keys.length) {
        emit('}');
        ancestors.delete(frame.obj);
        stack.pop();
        continue;
      }
      const key = frame.keys[frame.index]!;
      frame.index += 1;
      const prop = frame.obj[key];
      if (prop === undefined || typeof prop === 'function' || typeof prop === 'symbol') {
        visitNode();
        continue;
      }
      if (frame.emitted > 0) {
        emit(',');
      }
      frame.emitted += 1;
      if (key.length + 3 > MAX_CANONICAL_CHARS - emittedChars) {
        throw new RangeError('canonical_stringify_budget_exceeded');
      }
      emit(`${JSON.stringify(key)}:`);
      if (prop === null || typeof prop !== 'object') {
        visitNode();
        emitPrimitive(prop);
      } else {
        pushContainer(prop);
      }
    }
  }

  return out.join('');
}

/**
 * Computes a deterministic 32-bit FNV-1a hex checksum over standard UTF-8 bytes
 * of canonical sorted JSON of `payload` (zero-allocation manual UTF-8 encoding;
 * 100% bit-identical to single-byte ASCII FNV-1a for all ASCII payloads).
 */
export function computeMetaChecksum(payload: unknown): string {
  const canonical = canonicalStringify(payload);
  let h = FNV_OFFSET_BASIS;
  for (let i = 0; i < canonical.length; i += 1) {
    const code = canonical.charCodeAt(i);
    if (code <= 0x7f) {
      h = Math.imul(h ^ code, FNV_PRIME) >>> 0;
    } else if (code <= 0x7ff) {
      h = Math.imul(h ^ (0xc0 | (code >>> 6)), FNV_PRIME) >>> 0;
      h = Math.imul(h ^ (0x80 | (code & 0x3f)), FNV_PRIME) >>> 0;
    } else {
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < canonical.length) {
        const low = canonical.charCodeAt(i + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          const cp = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
          i += 1;
          h = Math.imul(h ^ (0xf0 | (cp >>> 18)), FNV_PRIME) >>> 0;
          h = Math.imul(h ^ (0x80 | ((cp >>> 12) & 0x3f)), FNV_PRIME) >>> 0;
          h = Math.imul(h ^ (0x80 | ((cp >>> 6) & 0x3f)), FNV_PRIME) >>> 0;
          h = Math.imul(h ^ (0x80 | (cp & 0x3f)), FNV_PRIME) >>> 0;
          continue;
        }
      }
      h = Math.imul(h ^ (0xe0 | (code >>> 12)), FNV_PRIME) >>> 0;
      h = Math.imul(h ^ (0x80 | ((code >>> 6) & 0x3f)), FNV_PRIME) >>> 0;
      h = Math.imul(h ^ (0x80 | (code & 0x3f)), FNV_PRIME) >>> 0;
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function createDefaultMetaSaveData(): MetaSaveData {
  return {
    schemaVersion: META_SAVE_SCHEMA_VERSION,
    ash: 0,
    totalAshEarned: 0,
    selectedTurretId: STARTER_TURRET_ID,
    unlockedTurretIds: [...STARTER_TURRET_IDS],
    unlockedCardIds: [...STARTER_CARD_IDS],
    bonusLevels: {
      hull_reinforce: 0,
      barrel_calibration: 0,
      cooling_manifold: 0,
      ash_salvage: 0,
    },
    stats: {
      runsCompleted: 0,
      victories: 0,
      bestTide: 0,
      totalKills: 0,
    },
    onboarding: {
      completed: false,
      aimed: false,
      shiftedThrottle: false,
      pickedCard: false,
    },
  };
}

interface InternalMigrationResult {
  readonly data: MetaSaveData;
  readonly sourceVersion: number;
  readonly salvagedAnyField: boolean;
  readonly hasExtraCards: boolean;
  readonly hasValidAsh: boolean;
  readonly hasValidSelectedTurret: boolean;
  readonly rawSelectedTurretId: TurretId | null;
  readonly hasExplicitOnboarding: boolean;
  readonly onboardingSynthesizedFromProgress: boolean;
  readonly hasExplicitMonotonicFields: boolean;
  readonly hasExplicitAshAccounting: boolean;
  readonly hasReliableTotalAsh: boolean;
  readonly hasReliableRunsCompleted: boolean;
  readonly hasCorruptTotalAsh: boolean;
  readonly hasValidVictories: boolean;
  readonly hasValidBestTide: boolean;
  readonly hasValidTotalKills: boolean;
  readonly hasIntactTurretList: boolean;
  readonly hasIntactCardList: boolean;
  readonly hasAllBonusLevels: boolean;
  readonly hasCorruptTurretField: boolean;
  readonly hasCorruptCardField: boolean;
  readonly hasCorruptBonusField: boolean;
}

function inspectAndMigrateMetaSave(
  raw: unknown,
  envelopeVersion?: number,
): InternalMigrationResult {
  if (!isPlainObject(raw)) {
    return {
      data: createDefaultMetaSaveData(),
      sourceVersion: 0,
      salvagedAnyField: false,
      hasExtraCards: false,
      hasValidAsh: false,
      hasValidSelectedTurret: false,
      rawSelectedTurretId: null,
      hasExplicitOnboarding: false,
      onboardingSynthesizedFromProgress: false,
      hasExplicitMonotonicFields: false,
      hasExplicitAshAccounting: false,
      hasReliableTotalAsh: false,
      hasReliableRunsCompleted: false,
      hasCorruptTotalAsh: false,
      hasValidVictories: false,
      hasValidBestTide: false,
      hasValidTotalKills: false,
      hasIntactTurretList: false,
      hasIntactCardList: false,
      hasAllBonusLevels: false,
      hasCorruptTurretField: false,
      hasCorruptCardField: false,
      hasCorruptBonusField: false,
    };
  }

  let src: Record<string, unknown> = raw;
  let sourceVersion = 0;

  const hasEnvelopeHeader =
    envelopeVersion === undefined && (hasOwn(raw, 'v') || hasOwn(raw, 'checksum'));
  let attemptedEnvelopeUnwrap = false;
  let unwrappedEnvelope = false;
  if (hasEnvelopeHeader && !hasRecognizedSaveFields(raw)) {
    attemptedEnvelopeUnwrap = true;
    let candidatePayload: unknown;
    let candidateIsPlainObject = false;
    try {
      candidatePayload = hasOwn(raw, 'payload') ? raw.payload : undefined;
      candidateIsPlainObject = isPlainObject(candidatePayload);
    } catch {
      candidatePayload = undefined;
      candidateIsPlainObject = false;
    }
    if (candidateIsPlainObject) {
      let rawV: unknown;
      try {
        rawV = hasOwn(raw, 'v') ? raw.v : undefined;
      } catch {
        rawV = undefined;
      }
      src = candidatePayload as Record<string, unknown>;
      sourceVersion = readVersionNumber(rawV, readPayloadVersion(src, 0));
      unwrappedEnvelope = true;
    }
  } else if (
    envelopeVersion === undefined &&
    !hasEnvelopeHeader &&
    hasOwn(raw, 'payload') &&
    !hasRecognizedSaveDataFields(raw)
  ) {
    let candidatePayload: unknown;
    let candidateIsPlainObject = false;
    try {
      candidatePayload = raw.payload;
      candidateIsPlainObject =
        isPlainObject(candidatePayload) && hasRecognizedSaveDataFields(candidatePayload);
    } catch {
      candidatePayload = undefined;
      candidateIsPlainObject = false;
    }
    if (candidateIsPlainObject) {
      src = candidatePayload as Record<string, unknown>;
      sourceVersion = readPayloadVersion(src, readPayloadVersion(raw, 0));
      unwrappedEnvelope = true;
    }
  }
  if (!unwrappedEnvelope) {
    sourceVersion = readVersionNumber(envelopeVersion, readPayloadVersion(src, 0));
  }

  let salvagedAnyField = false;

  const ashParsed = readFirstValidNonNegativeInt(src, ['ash', 'currency', 'ashBalance'], 0);
  if (ashParsed.valid) {
    salvagedAnyField = true;
  }

  const hasPrimaryTotalAshField = hasOwn(src, 'totalAshEarned');
  const primaryTotalAshParsed = hasPrimaryTotalAshField
    ? readNonNegativeInt(src.totalAshEarned, ashParsed.value)
    : { value: ashParsed.value, valid: false };
  const hasLegacyTotalAshField = hasOwn(src, 'lifetimeAsh');
  const legacyTotalAshParsed = hasLegacyTotalAshField
    ? readNonNegativeInt(src.lifetimeAsh, ashParsed.value)
    : { value: ashParsed.value, valid: false };
  const totalAshParsed = primaryTotalAshParsed.valid
    ? primaryTotalAshParsed
    : legacyTotalAshParsed;
  const hasReliableTotalAsh = hasPrimaryTotalAshField
    ? primaryTotalAshParsed.valid &&
      (!ashParsed.valid || primaryTotalAshParsed.value >= ashParsed.value) &&
      (!hasLegacyTotalAshField || legacyTotalAshParsed.valid)
    : legacyTotalAshParsed.valid &&
      (!ashParsed.valid || legacyTotalAshParsed.value >= ashParsed.value);
  const hasCorruptTotalAsh =
    (hasPrimaryTotalAshField || hasLegacyTotalAshField) && !hasReliableTotalAsh;
  if (totalAshParsed.valid) {
    salvagedAnyField = true;
  }
  const totalAshEarned = Math.max(ashParsed.value, totalAshParsed.value);

  const unlockedTurretSet = new Set<TurretId>(STARTER_TURRET_IDS);
  let anyValidTurret = false;
  let anyCorruptTurretField = false;
  const hasPrimaryTurretField = hasOwn(src, 'unlockedTurretIds');
  const hasLegacyTurretField = hasOwn(src, 'unlockedTurrets');
  if (hasPrimaryTurretField) {
    const primaryTurrets = collectValidTurrets(src.unlockedTurretIds, unlockedTurretSet);
    if (primaryTurrets.anyValid) {
      anyValidTurret = true;
    }
    if (
      !primaryTurrets.anyValid ||
      !primaryTurrets.hasAllStarters ||
      primaryTurrets.hasCorruptEntry
    ) {
      anyCorruptTurretField = true;
    }
  }
  if (hasLegacyTurretField) {
    const legacyTurrets = collectValidTurrets(src.unlockedTurrets, unlockedTurretSet);
    if (legacyTurrets.anyValid) {
      anyValidTurret = true;
    }
    if (
      !legacyTurrets.anyValid ||
      !legacyTurrets.hasAllStarters ||
      legacyTurrets.hasCorruptEntry
    ) {
      anyCorruptTurretField = true;
    }
  }
  if (anyValidTurret) {
    salvagedAnyField = true;
  }
  const unlockedTurretIds: TurretId[] = Array.from(unlockedTurretSet);

  let selectedTurretId: TurretId = STARTER_TURRET_ID;
  let hasValidSelectedTurret = false;
  let rawSelectedTurretId: TurretId | null = null;
  let anyValidSelectedTurretMissingFromList = false;
  const selectedTurretKeys = ['selectedTurretId', 'selectedTurret'] as const;
  for (let i = 0; i < selectedTurretKeys.length; i += 1) {
    const key = selectedTurretKeys[i]!;
    if (hasOwn(src, key)) {
      const candidate = src[key];
      if (isValidTurretId(candidate)) {
        if (rawSelectedTurretId === null) {
          rawSelectedTurretId = candidate;
        }
        if (unlockedTurretSet.has(candidate)) {
          if (!hasValidSelectedTurret) {
            selectedTurretId = candidate;
            hasValidSelectedTurret = true;
            salvagedAnyField = true;
            rawSelectedTurretId = candidate;
          }
        } else {
          anyValidSelectedTurretMissingFromList = true;
        }
      }
    }
  }
  const hasIntactTurretList =
    anyValidTurret &&
    !anyCorruptTurretField &&
    !anyValidSelectedTurretMissingFromList &&
    (rawSelectedTurretId === null || hasValidSelectedTurret);
  const hasCorruptTurretField =
    (hasPrimaryTurretField || hasLegacyTurretField) && !hasIntactTurretList;

  const knownCardSet = new Set<string>(STARTER_CARD_IDS);
  const canonicalCardSet = new Set<string>();
  const extraCardSet = new Set<string>();
  let anyKnownCard = false;
  let anyExtraCard = false;
  let anyCorruptCardField = false;
  const hasPrimaryCardField = hasOwn(src, 'unlockedCardIds');
  const hasLegacyCardField = hasOwn(src, 'unlockedCards');
  if (hasPrimaryCardField) {
    const primaryCards = collectValidCards(
      src.unlockedCardIds,
      knownCardSet,
      canonicalCardSet,
      extraCardSet,
    );
    if (primaryCards.anyKnown) {
      anyKnownCard = true;
    }
    if (primaryCards.anyExtra) {
      anyExtraCard = true;
    }
    if (
      !primaryCards.anyKnown ||
      !primaryCards.hasAllStarters ||
      primaryCards.hasCorruptEntry
    ) {
      anyCorruptCardField = true;
    }
  }
  if (hasLegacyCardField) {
    const legacyCards = collectValidCards(
      src.unlockedCards,
      knownCardSet,
      canonicalCardSet,
      extraCardSet,
    );
    if (legacyCards.anyKnown) {
      anyKnownCard = true;
    }
    if (legacyCards.anyExtra) {
      anyExtraCard = true;
    }
    if (
      !legacyCards.anyKnown ||
      !legacyCards.hasAllStarters ||
      legacyCards.hasCorruptEntry
    ) {
      anyCorruptCardField = true;
    }
  }
  if (anyKnownCard) {
    salvagedAnyField = true;
  }
  const hasIntactCardList = anyKnownCard && !anyCorruptCardField;
  const hasCorruptCardField =
    (hasPrimaryCardField || hasLegacyCardField) && !hasIntactCardList;
  const unlockedCardIds: string[] = Array.from(knownCardSet);
  if (unlockedCardIds.length > MAX_UNLOCKED_CARDS) {
    unlockedCardIds.length = MAX_UNLOCKED_CARDS;
  } else {
    for (const canonicalId of canonicalCardSet) {
      if (unlockedCardIds.length >= MAX_UNLOCKED_CARDS) {
        break;
      }
      unlockedCardIds.push(canonicalId);
    }
    for (const extraId of extraCardSet) {
      if (unlockedCardIds.length >= MAX_UNLOCKED_CARDS) {
        break;
      }
      unlockedCardIds.push(extraId);
    }
  }

  const bonusLevels: MutableMetaBonusLevels = {
    hull_reinforce: 0,
    barrel_calibration: 0,
    cooling_manifold: 0,
    ash_salvage: 0,
  };
  const hasPrimaryBonusesField = hasOwn(src, 'bonusLevels');
  const hasLegacyBonusesField = hasOwn(src, 'bonuses');
  const primaryBonuses =
    hasPrimaryBonusesField && isPlainObject(src.bonusLevels) ? src.bonusLevels : null;
  const legacyBonuses =
    hasLegacyBonusesField && isPlainObject(src.bonuses) ? src.bonuses : null;
  let anyCorruptBonusField =
    (hasPrimaryBonusesField && primaryBonuses === null) ||
    (hasLegacyBonusesField && legacyBonuses === null);
  let validBonusLevelCount = 0;
  let primaryValidBonusCount = 0;
  let legacyValidBonusCount = 0;
  for (let i = 0; i < META_BONUS_IDS.length; i += 1) {
    const bonusId: MetaBonusId = META_BONUS_IDS[i]!;
    const maxLevel = META_BONUS_BY_ID[bonusId].maxLevel;
    let parsed: { readonly value: number; readonly valid: boolean } = { value: 0, valid: false };
    if (primaryBonuses !== null && hasOwn(primaryBonuses, bonusId)) {
      const fromPrimary = readNonNegativeInt(primaryBonuses[bonusId], 0, maxLevel);
      if (fromPrimary.valid) {
        parsed = fromPrimary;
        primaryValidBonusCount += 1;
      } else {
        anyCorruptBonusField = true;
      }
    }
    if (legacyBonuses !== null && hasOwn(legacyBonuses, bonusId)) {
      const fromLegacy = readNonNegativeInt(legacyBonuses[bonusId], 0, maxLevel);
      if (!fromLegacy.valid) {
        anyCorruptBonusField = true;
      } else {
        legacyValidBonusCount += 1;
        if (!parsed.valid) {
          parsed = fromLegacy;
        }
      }
    }
    bonusLevels[bonusId] = parsed.value;
    if (parsed.valid) {
      salvagedAnyField = true;
      validBonusLevelCount += 1;
    }
  }
  const hasValidBonusLevel = validBonusLevelCount > 0;
  const hasAllBonusLevels =
    !anyCorruptBonusField &&
    (hasPrimaryBonusesField
      ? primaryBonuses !== null && primaryValidBonusCount === META_BONUS_IDS.length
      : legacyBonuses !== null && legacyValidBonusCount === META_BONUS_IDS.length);
  const hasCorruptBonusField =
    (hasPrimaryBonusesField || hasLegacyBonusesField) && !hasAllBonusLevels;

  const hasStatsField = hasOwn(src, 'stats');
  const nestedStats = hasStatsField && isPlainObject(src.stats) ? src.stats : null;
  const readStatInt = (
    key: 'runsCompleted' | 'victories' | 'bestTide' | 'totalKills',
    max = MAX_SAFE_META_INT,
  ): { readonly value: number; readonly valid: boolean; readonly reliable: boolean } => {
    const hasNestedKey = nestedStats !== null && hasOwn(nestedStats, key);
    const fromNested = hasNestedKey
      ? readNonNegativeInt(nestedStats[key], 0, max)
      : { value: 0, valid: false };
    const hasTopLevelKey = hasOwn(src, key);
    const fromTopLevel = hasTopLevelKey
      ? readNonNegativeInt(src[key], 0, max)
      : { value: 0, valid: false };
    const best = fromNested.valid ? fromNested : fromTopLevel;
    const reliable = hasStatsField
      ? nestedStats !== null && fromNested.valid && (!hasTopLevelKey || fromTopLevel.valid)
      : fromTopLevel.valid;
    return {
      value: best.value,
      valid: best.valid,
      reliable,
    };
  };
  const runsParsed = readStatInt('runsCompleted');
  const victoriesParsed = readStatInt('victories');
  const bestTideParsed = readStatInt('bestTide', MAX_BEST_TIDE);
  const totalKillsParsed = readStatInt('totalKills');
  const hasValidStats =
    runsParsed.valid ||
    victoriesParsed.valid ||
    bestTideParsed.valid ||
    totalKillsParsed.valid;
  if (hasValidStats) {
    salvagedAnyField = true;
  }

  const victories = victoriesParsed.value;
  const runsCompleted = Math.max(runsParsed.value, victories);

  const knownUnlockedNonStarterCount = knownCardSet.size - STARTER_CARD_IDS.length;
  const hasBonusProgress =
    bonusLevels.hull_reinforce > 0 ||
    bonusLevels.barrel_calibration > 0 ||
    bonusLevels.cooling_manifold > 0 ||
    bonusLevels.ash_salvage > 0;
  const hasProgress =
    runsCompleted > 0 ||
    totalAshEarned > 0 ||
    bestTideParsed.value > 0 ||
    totalKillsParsed.value > 0 ||
    unlockedTurretIds.length > STARTER_TURRET_IDS.length ||
    knownUnlockedNonStarterCount > 0 ||
    hasBonusProgress;

  let onboarding: MetaOnboardingState | null = null;
  let hasExplicitOnboarding = false;
  let onboardingSynthesizedFromProgress = false;
  if (hasOwn(src, 'onboarding') && isPlainObject(src.onboarding)) {
    const rawOnboarding = src.onboarding;
    const aimedParsed = readBoolean(
      hasOwn(rawOnboarding, 'aimed') ? rawOnboarding.aimed : undefined,
    );
    const shiftedParsed = readBoolean(
      hasOwn(rawOnboarding, 'shiftedThrottle') ? rawOnboarding.shiftedThrottle : undefined,
    );
    const pickedParsed = readBoolean(
      hasOwn(rawOnboarding, 'pickedCard') ? rawOnboarding.pickedCard : undefined,
    );
    const rawCompletedParsed = readBoolean(
      hasOwn(rawOnboarding, 'completed') ? rawOnboarding.completed : undefined,
    );
    const completedParsed = rawCompletedParsed.valid
      ? rawCompletedParsed
      : readBoolean(hasOwn(src, 'tutorialCompleted') ? src.tutorialCompleted : undefined);
    if (
      aimedParsed.valid ||
      shiftedParsed.valid ||
      pickedParsed.valid ||
      completedParsed.valid
    ) {
      salvagedAnyField = true;
      hasExplicitOnboarding = true;
      const aimed = aimedParsed.value;
      const shiftedThrottle = shiftedParsed.value;
      const pickedCard = pickedParsed.value;
      const hasCorruptCompletedField =
        hasOwn(rawOnboarding, 'completed') &&
        rawOnboarding.completed !== undefined &&
        !rawCompletedParsed.valid;
      const hasExplicitFalseStep =
        (aimedParsed.valid && !aimedParsed.value) ||
        (shiftedParsed.valid && !shiftedParsed.value) ||
        (pickedParsed.valid && !pickedParsed.value);
      const explicitNotCompleted =
        (completedParsed.valid && !completedParsed.value) ||
        (!hasCorruptCompletedField && hasExplicitFalseStep);
      const completedFromExplicitOrSteps =
        completedParsed.value || (aimed && shiftedThrottle && pickedCard);
      const completedFromProgress =
        !completedFromExplicitOrSteps && hasProgress && !explicitNotCompleted;
      onboardingSynthesizedFromProgress = completedFromProgress;
      const completed = completedFromExplicitOrSteps || completedFromProgress;
      onboarding = completed
        ? {
            completed: true,
            aimed: true,
            shiftedThrottle: true,
            pickedCard: true,
          }
        : {
            completed: false,
            aimed,
            shiftedThrottle,
            pickedCard,
          };
    }
  }

  if (onboarding === null) {
    if (hasOwn(src, 'tutorialCompleted') && typeof src.tutorialCompleted === 'boolean') {
      salvagedAnyField = true;
      hasExplicitOnboarding = true;
      const done = src.tutorialCompleted;
      onboarding = {
        completed: done,
        aimed: done,
        shiftedThrottle: done,
        pickedCard: done,
      };
    } else {
      onboardingSynthesizedFromProgress = hasProgress;
      onboarding = hasProgress
        ? { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true }
        : { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false };
    }
  }

  const hasReliableRunsCompleted =
    runsParsed.reliable &&
    (!victoriesParsed.valid || runsParsed.value >= victoriesParsed.value);
  const hasExplicitAshAccounting = hasReliableTotalAsh || hasReliableRunsCompleted;
  const hasExplicitMonotonicFields =
    hasExplicitAshAccounting || hasValidStats || anyValidTurret || anyKnownCard || hasValidBonusLevel;

  if (!attemptedEnvelopeUnwrap && hasEnvelopeHeader && !salvagedAnyField && !anyExtraCard) {
    let candidatePayload: unknown;
    let candidateIsPlainObject = false;
    try {
      candidatePayload = hasOwn(raw, 'payload') ? raw.payload : undefined;
      candidateIsPlainObject = isPlainObject(candidatePayload);
    } catch {
      candidatePayload = undefined;
      candidateIsPlainObject = false;
    }
    if (candidateIsPlainObject) {
      let rawV: unknown;
      try {
        rawV = hasOwn(raw, 'v') ? raw.v : undefined;
      } catch {
        rawV = undefined;
      }
      const unwrappedVersion = readVersionNumber(rawV, sourceVersion > 0 ? sourceVersion : -1);
      const unwrappedResult = inspectAndMigrateMetaSave(candidatePayload, unwrappedVersion);
      if (
        unwrappedResult.salvagedAnyField ||
        unwrappedResult.hasExtraCards ||
        rawSelectedTurretId === null
      ) {
        return unwrappedResult;
      }
    }
  }

  return {
    data: {
      schemaVersion: META_SAVE_SCHEMA_VERSION,
      ash: ashParsed.value,
      totalAshEarned,
      selectedTurretId,
      unlockedTurretIds,
      unlockedCardIds,
      bonusLevels,
      stats: {
        runsCompleted,
        victories,
        bestTide: bestTideParsed.value,
        totalKills: totalKillsParsed.value,
      },
      onboarding,
    },
    sourceVersion,
    salvagedAnyField,
    hasExtraCards: anyExtraCard,
    hasValidAsh: ashParsed.valid,
    hasValidSelectedTurret,
    rawSelectedTurretId,
    hasExplicitOnboarding,
    onboardingSynthesizedFromProgress,
    hasExplicitMonotonicFields,
    hasExplicitAshAccounting,
    hasReliableTotalAsh,
    hasReliableRunsCompleted,
    hasCorruptTotalAsh,
    hasValidVictories: victoriesParsed.reliable,
    hasValidBestTide: bestTideParsed.reliable,
    hasValidTotalKills: totalKillsParsed.reliable,
    hasIntactTurretList,
    hasIntactCardList,
    hasAllBonusLevels,
    hasCorruptTurretField,
    hasCorruptCardField,
    hasCorruptBonusField,
  };
}

/**
 * Migrates and sanitizes any raw parsed meta save payload (v0 legacy un-enveloped objects,
 * v1/v2 envelopes/payloads, future schema versions, or partially corrupted objects) into a
 * guaranteed-valid `MetaSaveData`. Never throws.
 */
export function migrateAndSanitizeMetaSave(raw: unknown): MetaSaveData {
  try {
    return inspectAndMigrateMetaSave(raw).data;
  } catch {
    return createDefaultMetaSaveData();
  }
}

/**
 * Pure monotonic merge between an authoritative external storage snapshot (`external`)
 * and an in-memory local snapshot (`local`).
 *
 * - `ash` & `selectedTurretId` follow `external` so Ash spent in another tab is never duplicated.
 * - Strictly monotonic progression (`totalAshEarned`, `unlockedTurretIds`, `unlockedCardIds`,
 *   `bonusLevels`, `stats`, `onboarding` flags) is unioned / maxed so neither tab loses unlocks,
 *   lifetime stats, or onboarding milestones.
 */
export function mergeMonotonicMetaSave(
  external: MetaSaveData,
  local: MetaSaveData,
): MetaSaveData {
  const ext = migrateAndSanitizeMetaSave(external);
  const loc = migrateAndSanitizeMetaSave(local);

  const ash = ext.ash;
  const totalAshEarned = Math.max(ash, ext.totalAshEarned, loc.totalAshEarned);

  const turretSet = new Set<TurretId>(ext.unlockedTurretIds);
  for (let i = 0; i < loc.unlockedTurretIds.length; i += 1) {
    turretSet.add(loc.unlockedTurretIds[i]!);
  }
  const unlockedTurretIds: TurretId[] = Array.from(turretSet);
  const selectedTurretId: TurretId = turretSet.has(ext.selectedTurretId)
    ? ext.selectedTurretId
    : STARTER_TURRET_ID;

  const mergedCards: string[] = [...ext.unlockedCardIds];
  const seenCards = new Set<string>(mergedCards);
  for (let i = 0; i < loc.unlockedCardIds.length; i += 1) {
    const cardId = loc.unlockedCardIds[i]!;
    if (!seenCards.has(cardId)) {
      seenCards.add(cardId);
      mergedCards.push(cardId);
    }
  }

  const bonusLevels: MutableMetaBonusLevels = {
    hull_reinforce: Math.max(ext.bonusLevels.hull_reinforce, loc.bonusLevels.hull_reinforce),
    barrel_calibration: Math.max(
      ext.bonusLevels.barrel_calibration,
      loc.bonusLevels.barrel_calibration,
    ),
    cooling_manifold: Math.max(
      ext.bonusLevels.cooling_manifold,
      loc.bonusLevels.cooling_manifold,
    ),
    ash_salvage: Math.max(ext.bonusLevels.ash_salvage, loc.bonusLevels.ash_salvage),
  };

  const victories = Math.max(ext.stats.victories, loc.stats.victories);
  const runsCompleted = Math.max(victories, ext.stats.runsCompleted, loc.stats.runsCompleted);
  const bestTide = Math.max(ext.stats.bestTide, loc.stats.bestTide);
  const totalKills = Math.max(ext.stats.totalKills, loc.stats.totalKills);

  const rawAimed = ext.onboarding.aimed || loc.onboarding.aimed;
  const rawShiftedThrottle = ext.onboarding.shiftedThrottle || loc.onboarding.shiftedThrottle;
  const rawPickedCard = ext.onboarding.pickedCard || loc.onboarding.pickedCard;
  const completed =
    ext.onboarding.completed ||
    loc.onboarding.completed ||
    (rawAimed && rawShiftedThrottle && rawPickedCard);
  const onboarding: MetaOnboardingState = completed
    ? {
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      }
    : {
        completed: false,
        aimed: rawAimed,
        shiftedThrottle: rawShiftedThrottle,
        pickedCard: rawPickedCard,
      };

  return migrateAndSanitizeMetaSave({
    schemaVersion: META_SAVE_SCHEMA_VERSION,
    ash,
    totalAshEarned,
    selectedTurretId,
    unlockedTurretIds,
    unlockedCardIds: mergedCards,
    bonusLevels,
    stats: {
      runsCompleted,
      victories,
      bestTide,
      totalKills,
    },
    onboarding,
  });
}

function buildMetaSaveEnvelopeFromSanitized(sanitized: MetaSaveData): MetaSaveEnvelope {
  return {
    v: META_SAVE_SCHEMA_VERSION,
    checksum: computeMetaChecksum(sanitized),
    payload: sanitized,
  };
}

export function createMetaSaveEnvelope(data: MetaSaveData): MetaSaveEnvelope {
  return buildMetaSaveEnvelopeFromSanitized(migrateAndSanitizeMetaSave(data));
}

interface VerifiedEnvelope {
  readonly valid: boolean;
  readonly version: number;
  readonly payload?: Record<string, unknown>;
}

function verifyMetaEnvelope(parsed: unknown): VerifiedEnvelope {
  if (
    !isPlainObject(parsed) ||
    !hasOwn(parsed, 'v') ||
    !hasOwn(parsed, 'checksum') ||
    !hasOwn(parsed, 'payload')
  ) {
    return { valid: false, version: 0 };
  }
  let version: unknown;
  let checksum: unknown;
  let payload: unknown;
  try {
    version = parsed.v;
    checksum = parsed.checksum;
    payload = parsed.payload;
  } catch {
    return { valid: false, version: 0 };
  }
  if (
    typeof version !== 'number' ||
    !Number.isFinite(version) ||
    (version <= META_SAVE_SCHEMA_VERSION && (!Number.isInteger(version) || version < 1)) ||
    typeof checksum !== 'string' ||
    !isPlainObject(payload)
  ) {
    return { valid: false, version: 0 };
  }
  let expectedChecksum: string;
  try {
    expectedChecksum = computeMetaChecksum(payload);
  } catch {
    return { valid: false, version };
  }
  if (checksum !== expectedChecksum) {
    return { valid: false, version };
  }
  return {
    valid: true,
    version,
    payload,
  };
}

function getEnvelopeEffectiveVersion(env: VerifiedEnvelope): number {
  if (!env.valid || env.payload === undefined) {
    return env.version;
  }
  return Math.max(env.version, readPayloadVersion(env.payload, 0));
}

function isEnvelopeShaped(parsed: unknown): boolean {
  if (!isPlainObject(parsed)) {
    return false;
  }
  return hasOwn(parsed, 'v') || hasOwn(parsed, 'checksum') || hasOwn(parsed, 'payload');
}

interface SafeJsonParseResult {
  readonly ok: boolean;
  readonly value: unknown;
}

function safeParseJson(raw: string | null): SafeJsonParseResult {
  if (raw === null || raw.trim().length === 0) {
    return { ok: false, value: null };
  }
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, value: null };
  }
}

export interface StorageReadResult {
  readonly ok: boolean;
  readonly value: string | null;
  readonly error?: string;
}

function tryGetItem(storage: StorageLike | null, key: string): StorageReadResult {
  if (storage === null) {
    return { ok: true, value: null };
  }
  try {
    const value = storage.getItem(key);
    return { ok: true, value: typeof value === 'string' ? value : null };
  } catch (err) {
    return {
      ok: false,
      value: null,
      error: readStorageError(err, 'storage_read_failed'),
    };
  }
}

function trySetItem(
  storage: StorageLike | null,
  key: string,
  value: string,
  fallbackError: string,
): { readonly ok: boolean; readonly error?: string } {
  if (storage === null) {
    return { ok: false, error: 'no_storage' };
  }
  try {
    storage.setItem(key, value);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: readStorageError(err, fallbackError),
    };
  }
}

export function isValidChecksummedEnvelopeRaw(raw: string | null): boolean {
  const parsed = safeParseJson(raw);
  if (!parsed.ok) {
    return false;
  }
  return verifyMetaEnvelope(parsed.value).valid;
}

interface FutureSaveInfo {
  readonly isFuture: boolean;
  readonly version: number;
  readonly enveloped: boolean;
  readonly isValidEnvelope: boolean;
}

const NOT_FUTURE_SAVE: FutureSaveInfo = {
  isFuture: false,
  version: 0,
  enveloped: false,
  isValidEnvelope: false,
};

const VALID_CURRENT_ENVELOPE: FutureSaveInfo = {
  isFuture: false,
  version: 0,
  enveloped: false,
  isValidEnvelope: true,
};

function inspectFutureSaveParsed(
  parsed: SafeJsonParseResult,
  preVerifiedEnv?: VerifiedEnvelope,
): FutureSaveInfo {
  if (!parsed.ok) {
    return NOT_FUTURE_SAVE;
  }
  const env = preVerifiedEnv ?? verifyMetaEnvelope(parsed.value);
  if (env.valid) {
    const effectiveVersion = getEnvelopeEffectiveVersion(env);
    if (effectiveVersion > META_SAVE_SCHEMA_VERSION) {
      return {
        isFuture: true,
        version: effectiveVersion,
        enveloped: true,
        isValidEnvelope: true,
      };
    }
    return VALID_CURRENT_ENVELOPE;
  }
  if (
    isPlainObject(parsed.value) &&
    !isEnvelopeShaped(parsed.value) &&
    hasRecognizedSaveFields(parsed.value)
  ) {
    const version = readPayloadVersion(parsed.value, 0);
    if (
      version > META_SAVE_SCHEMA_VERSION &&
      inspectAndMigrateMetaSave(parsed.value).salvagedAnyField
    ) {
      return {
        isFuture: true,
        version,
        enveloped: false,
        isValidEnvelope: false,
      };
    }
  }
  return NOT_FUTURE_SAVE;
}

function inspectFutureSaveRaw(raw: string | null): FutureSaveInfo {
  return inspectFutureSaveParsed(safeParseJson(raw));
}

function compareFuturePrecedence(a: FutureSaveInfo, b: FutureSaveInfo): number {
  if (a.isFuture !== b.isFuture) {
    return a.isFuture ? 1 : -1;
  }
  if (!a.isFuture) {
    return 0;
  }
  if (a.enveloped !== b.enveloped) {
    return a.enveloped ? 1 : -1;
  }
  if (a.version !== b.version) {
    return a.version > b.version ? 1 : -1;
  }
  return 0;
}

function shouldMirrorFutureToBackup(
  primary: FutureSaveInfo,
  backup: FutureSaveInfo,
  backupIsValidEnvelope = false,
  rawPrimary: string | null = null,
  rawBackup: string | null = null,
  rawFutureArchive: string | null = null,
): boolean {
  if (!primary.isFuture) {
    return false;
  }
  if (!primary.enveloped && backupIsValidEnvelope) {
    return false;
  }
  const precedence = compareFuturePrecedence(primary, backup);
  if (precedence > 0) {
    return true;
  }
  if (precedence < 0) {
    return false;
  }
  if (!primary.enveloped) {
    return false;
  }
  if (rawBackup !== null && rawPrimary !== null && rawBackup === rawPrimary) {
    return true;
  }
  if (
    rawBackup !== null &&
    rawPrimary !== null &&
    isEqualPrecedenceFutureBackupSubsumedByArchive(rawBackup, rawPrimary)
  ) {
    return true;
  }
  if (
    rawBackup !== null &&
    rawFutureArchive !== null &&
    isFutureBackupAlreadyArchivedOrSuperseded(rawBackup, rawFutureArchive)
  ) {
    return true;
  }
  return false;
}

function isAuthoritativePrimaryParsed(
  parsed: SafeJsonParseResult,
  primaryFuture: FutureSaveInfo,
): boolean {
  if (primaryFuture.isValidEnvelope) {
    return true;
  }
  if (!parsed.ok) {
    return false;
  }
  if (
    !primaryFuture.isFuture &&
    isPlainObject(parsed.value) &&
    !isEnvelopeShaped(parsed.value) &&
    hasRecognizedSaveFields(parsed.value) &&
    readPayloadVersion(parsed.value, 0) <= META_SAVE_SCHEMA_VERSION &&
    inspectAndMigrateMetaSave(parsed.value).salvagedAnyField
  ) {
    return true;
  }
  return false;
}

const NEG_ZERO_SENTINEL = Symbol('-0');
const META_BONUS_ID_SET: ReadonlySet<string> = new Set(META_BONUS_IDS);
const RECOGNIZED_STAT_KEYS: ReadonlySet<string> = new Set([
  'runsCompleted',
  'victories',
  'bestTide',
  'totalKills',
]);
const RECOGNIZED_ONBOARDING_KEYS: ReadonlySet<string> = new Set([
  'completed',
  'aimed',
  'shiftedThrottle',
  'pickedCard',
]);
const RECOGNIZED_ARRAY_KEYS: ReadonlySet<string> = new Set([
  'unlockedTurretIds',
  'unlockedTurrets',
  'unlockedCardIds',
  'unlockedCards',
]);
const RECOGNIZED_BONUS_CONTAINER_KEYS: ReadonlySet<string> = new Set([
  'bonusLevels',
  'bonuses',
]);
const RECOGNIZED_SELECTED_TURRET_KEYS: ReadonlySet<string> = new Set([
  'selectedTurretId',
  'selectedTurret',
]);

function isJsonPrimitive(value: unknown): value is string | number | boolean | null {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function safeCanonicalEqual(a: unknown, b: unknown): boolean {
  try {
    return canonicalStringify(a) === canonicalStringify(b);
  } catch {
    return false;
  }
}

function isFutureValueSubsumed(backupValue: unknown, archiveValue: unknown): boolean {
  if (isJsonPrimitive(backupValue)) {
    return Object.is(backupValue, archiveValue);
  }
  if (Array.isArray(backupValue)) {
    if (!Array.isArray(archiveValue)) {
      return false;
    }
    let allPrimitives = true;
    for (let i = 0; i < backupValue.length; i += 1) {
      if (!isJsonPrimitive(backupValue[i])) {
        allPrimitives = false;
        break;
      }
    }
    if (allPrimitives) {
      for (let i = 0; i < archiveValue.length; i += 1) {
        if (!isJsonPrimitive(archiveValue[i])) {
          allPrimitives = false;
          break;
        }
      }
    }
    if (!allPrimitives) {
      return safeCanonicalEqual(backupValue, archiveValue);
    }
    if (backupValue.length > archiveValue.length) {
      return false;
    }
    const archiveCounts = new Map<unknown, number>();
    for (let i = 0; i < archiveValue.length; i += 1) {
      const el = archiveValue[i];
      const key = Object.is(el, -0) ? NEG_ZERO_SENTINEL : el;
      archiveCounts.set(key, (archiveCounts.get(key) ?? 0) + 1);
    }
    for (let i = 0; i < backupValue.length; i += 1) {
      const el = backupValue[i];
      const key = Object.is(el, -0) ? NEG_ZERO_SENTINEL : el;
      const remaining = archiveCounts.get(key) ?? 0;
      if (remaining <= 0) {
        return false;
      }
      archiveCounts.set(key, remaining - 1);
    }
    return true;
  }
  if (isPlainObject(backupValue)) {
    return isPlainObject(archiveValue) && safeCanonicalEqual(backupValue, archiveValue);
  }
  return false;
}

/**
 * Conservative, fail-closed subsumption check for two distinct equal-precedence checksummed
 * future-schema envelopes (`rawBackup` in `.bak` vs `rawFutureArchive` in `future.bak`).
 *
 * Returns `true` ONLY when `rawFutureArchive` provably supersedes `rawBackup` across all
 * known monotonic progression axes AND strictly subsumes every unknown/future field (including
 * nested unknown keys and raw unlock arrays). Returns `false` on any parse failure, divergence,
 * non-plain payload, or ambiguity so conflicting future saves are never silently overwritten.
 */
function isEqualPrecedenceFutureBackupSubsumedByArchive(
  rawBackup: string,
  rawFutureArchive: string,
): boolean {
  const parsedBackup = safeParseJson(rawBackup);
  const parsedArchive = safeParseJson(rawFutureArchive);
  if (!parsedBackup.ok || !parsedArchive.ok) {
    return false;
  }
  const backupEnv = verifyMetaEnvelope(parsedBackup.value);
  const archiveEnv = verifyMetaEnvelope(parsedArchive.value);
  if (
    !backupEnv.valid ||
    !archiveEnv.valid ||
    backupEnv.payload === undefined ||
    archiveEnv.payload === undefined ||
    !isPlainObject(parsedBackup.value) ||
    !isPlainObject(parsedArchive.value) ||
    !isPlainObject(backupEnv.payload) ||
    !isPlainObject(archiveEnv.payload)
  ) {
    return false;
  }
  const backupPayload = backupEnv.payload;
  const archivePayload = archiveEnv.payload;
  const backupEffectiveVersion = Math.max(backupEnv.version, readPayloadVersion(backupPayload, 0));
  const archiveEffectiveVersion = Math.max(
    archiveEnv.version,
    readPayloadVersion(archivePayload, 0),
  );
  if (
    backupEffectiveVersion <= META_SAVE_SCHEMA_VERSION ||
    backupEffectiveVersion !== archiveEffectiveVersion ||
    backupEnv.version > archiveEnv.version
  ) {
    return false;
  }

  // Exact duplicate save serialized with different whitespace or JSON key ordering.
  if (safeCanonicalEqual(parsedBackup.value, parsedArchive.value)) {
    return true;
  }

  // Verify any extra top-level future envelope metadata is strictly preserved in the archive.
  const backupEnvelopeKeys = Object.keys(parsedBackup.value);
  for (let i = 0; i < backupEnvelopeKeys.length; i += 1) {
    const envKey = backupEnvelopeKeys[i]!;
    if (envKey === 'v' || envKey === 'checksum' || envKey === 'payload') {
      continue;
    }
    if (
      !hasOwn(parsedArchive.value, envKey) ||
      !isFutureValueSubsumed(parsedBackup.value[envKey], parsedArchive.value[envKey])
    ) {
      return false;
    }
  }

  const migratedBackup = inspectAndMigrateMetaSave(backupPayload, backupEffectiveVersion).data;
  const migratedArchive = inspectAndMigrateMetaSave(archivePayload, archiveEffectiveVersion).data;
  if (
    !isStrictlyStaleMetaSnapshot(migratedBackup, migratedArchive, {
      includeOnboarding: true,
      metaGatedCardsOnly: false,
    })
  ) {
    return false;
  }

  const rawArchiveTotalAsh =
    hasOwn(archivePayload, 'totalAshEarned') &&
    isNonNegativeFiniteNumber(archivePayload.totalAshEarned)
      ? archivePayload.totalAshEarned
      : -1;
  const rawArchiveLifetimeAsh =
    hasOwn(archivePayload, 'lifetimeAsh') &&
    isNonNegativeFiniteNumber(archivePayload.lifetimeAsh)
      ? archivePayload.lifetimeAsh
      : -1;
  const rawArchiveAsh =
    hasOwn(archivePayload, 'ash') && isNonNegativeFiniteNumber(archivePayload.ash)
      ? archivePayload.ash
      : -1;
  const rawArchivePrimaryTotalAsh =
    rawArchiveTotalAsh >= 0 ? rawArchiveTotalAsh : rawArchiveLifetimeAsh;
  const rawArchiveMaxTotalAsh = Math.max(rawArchivePrimaryTotalAsh, rawArchiveAsh);

  const backupKeys = Object.keys(backupPayload);
  for (let i = 0; i < backupKeys.length; i += 1) {
    const key = backupKeys[i]!;
    const backupVal = backupPayload[key];
    if (!RECOGNIZED_SAVE_KEYS.has(key)) {
      if (!hasOwn(archivePayload, key) || !isFutureValueSubsumed(backupVal, archivePayload[key])) {
        return false;
      }
      continue;
    }
    if (key === 'schemaVersion' || key === 'version') {
      if (!hasOwn(archivePayload, key)) {
        return false;
      }
      const archiveVal = archivePayload[key];
      if (
        typeof backupVal === 'number' &&
        Number.isInteger(backupVal) &&
        backupVal >= 0 &&
        typeof archiveVal === 'number' &&
        Number.isInteger(archiveVal) &&
        archiveVal >= 0
      ) {
        if (backupVal > archiveVal) {
          return false;
        }
      } else if (!isFutureValueSubsumed(backupVal, archiveVal)) {
        return false;
      }
      continue;
    }
    if (key === 'totalAshEarned' || key === 'lifetimeAsh') {
      if (!hasOwn(archivePayload, key)) {
        return false;
      }
      const archiveVal = archivePayload[key];
      if (isNonNegativeFiniteNumber(backupVal) && isNonNegativeFiniteNumber(archiveVal)) {
        if (backupVal > archiveVal) {
          return false;
        }
      } else if (!isFutureValueSubsumed(backupVal, archiveVal)) {
        return false;
      }
      continue;
    }
    if (key === 'ash') {
      if (!hasOwn(archivePayload, 'ash')) {
        return false;
      }
      const archiveVal = archivePayload.ash;
      if (isNonNegativeFiniteNumber(backupVal) && isNonNegativeFiniteNumber(archiveVal)) {
        if (backupVal > rawArchiveMaxTotalAsh) {
          return false;
        }
      } else if (!isFutureValueSubsumed(backupVal, archiveVal)) {
        return false;
      }
      continue;
    }
    if (key === 'currency' || key === 'ashBalance') {
      if (!hasOwn(archivePayload, key) || !isFutureValueSubsumed(backupVal, archivePayload[key])) {
        return false;
      }
      continue;
    }
    if (key === 'tutorialCompleted') {
      if (!hasOwn(archivePayload, 'tutorialCompleted')) {
        return false;
      }
      const archiveVal = archivePayload.tutorialCompleted;
      if (typeof backupVal === 'boolean' && typeof archiveVal === 'boolean') {
        if (backupVal && !archiveVal) {
          return false;
        }
      } else if (!isFutureValueSubsumed(backupVal, archiveVal)) {
        return false;
      }
      continue;
    }
    if (RECOGNIZED_ARRAY_KEYS.has(key)) {
      if (!hasOwn(archivePayload, key) || !isFutureValueSubsumed(backupVal, archivePayload[key])) {
        return false;
      }
      continue;
    }
    if (RECOGNIZED_SELECTED_TURRET_KEYS.has(key)) {
      if (typeof backupVal === 'string') {
        const isStarter = STARTER_TURRET_ID_SET.has(backupVal as TurretId);
        const matchedSelected =
          hasOwn(archivePayload, key) && archivePayload[key] === backupVal;
        const inArchiveTurrets =
          (hasOwn(archivePayload, 'unlockedTurretIds') &&
            Array.isArray(archivePayload.unlockedTurretIds) &&
            archivePayload.unlockedTurretIds.includes(backupVal)) ||
          (hasOwn(archivePayload, 'unlockedTurrets') &&
            Array.isArray(archivePayload.unlockedTurrets) &&
            archivePayload.unlockedTurrets.includes(backupVal));
        if (!isStarter && !matchedSelected && !inArchiveTurrets) {
          return false;
        }
      } else if (
        !hasOwn(archivePayload, key) ||
        !isFutureValueSubsumed(backupVal, archivePayload[key])
      ) {
        return false;
      }
      continue;
    }
    if (RECOGNIZED_BONUS_CONTAINER_KEYS.has(key)) {
      if (!hasOwn(archivePayload, key)) {
        return false;
      }
      const archiveVal = archivePayload[key];
      if (!isPlainObject(backupVal) || !isPlainObject(archiveVal)) {
        if (!isFutureValueSubsumed(backupVal, archiveVal)) {
          return false;
        }
        continue;
      }
      const nestedKeys = Object.keys(backupVal);
      for (let j = 0; j < nestedKeys.length; j += 1) {
        const nk = nestedKeys[j]!;
        if (!hasOwn(archiveVal, nk)) {
          return false;
        }
        const bNested = backupVal[nk];
        const aNested = archiveVal[nk];
        if (META_BONUS_ID_SET.has(nk)) {
          if (isNonNegativeFiniteNumber(bNested) && isNonNegativeFiniteNumber(aNested)) {
            if (bNested > aNested) {
              return false;
            }
          } else if (!isFutureValueSubsumed(bNested, aNested)) {
            return false;
          }
        } else if (!isFutureValueSubsumed(bNested, aNested)) {
          return false;
        }
      }
      continue;
    }
    if (key === 'stats') {
      if (!hasOwn(archivePayload, 'stats')) {
        return false;
      }
      const archiveVal = archivePayload.stats;
      if (!isPlainObject(backupVal) || !isPlainObject(archiveVal)) {
        if (!isFutureValueSubsumed(backupVal, archiveVal)) {
          return false;
        }
        continue;
      }
      const nestedKeys = Object.keys(backupVal);
      for (let j = 0; j < nestedKeys.length; j += 1) {
        const nk = nestedKeys[j]!;
        if (!hasOwn(archiveVal, nk)) {
          return false;
        }
        const bNested = backupVal[nk];
        const aNested = archiveVal[nk];
        if (RECOGNIZED_STAT_KEYS.has(nk)) {
          if (isNonNegativeFiniteNumber(bNested) && isNonNegativeFiniteNumber(aNested)) {
            if (bNested > aNested) {
              return false;
            }
          } else if (!isFutureValueSubsumed(bNested, aNested)) {
            return false;
          }
        } else if (!isFutureValueSubsumed(bNested, aNested)) {
          return false;
        }
      }
      continue;
    }
    if (key === 'onboarding') {
      if (!hasOwn(archivePayload, 'onboarding')) {
        return false;
      }
      const archiveVal = archivePayload.onboarding;
      if (!isPlainObject(backupVal) || !isPlainObject(archiveVal)) {
        if (!isFutureValueSubsumed(backupVal, archiveVal)) {
          return false;
        }
        continue;
      }
      const nestedKeys = Object.keys(backupVal);
      for (let j = 0; j < nestedKeys.length; j += 1) {
        const nk = nestedKeys[j]!;
        if (!hasOwn(archiveVal, nk)) {
          return false;
        }
        const bNested = backupVal[nk];
        const aNested = archiveVal[nk];
        if (RECOGNIZED_ONBOARDING_KEYS.has(nk)) {
          if (typeof bNested === 'boolean' && typeof aNested === 'boolean') {
            if (bNested && !aNested) {
              return false;
            }
          } else if (!isFutureValueSubsumed(bNested, aNested)) {
            return false;
          }
        } else if (!isFutureValueSubsumed(bNested, aNested)) {
          return false;
        }
      }
      continue;
    }
    if (RECOGNIZED_STAT_KEYS.has(key)) {
      const archiveStat = hasOwn(archivePayload, key)
        ? archivePayload[key]
        : hasOwn(archivePayload, 'stats') &&
            isPlainObject(archivePayload.stats) &&
            hasOwn(archivePayload.stats, key)
          ? archivePayload.stats[key]
          : undefined;
      if (isNonNegativeFiniteNumber(backupVal) && isNonNegativeFiniteNumber(archiveStat)) {
        if (backupVal > archiveStat) {
          return false;
        }
      } else if (!isFutureValueSubsumed(backupVal, archiveStat)) {
        return false;
      }
      continue;
    }
    return false;
  }

  return true;
}

interface FutureArchiveSelection {
  readonly archivePayload: string | null;
  readonly primaryFuture: FutureSaveInfo;
  readonly backupFuture: FutureSaveInfo;
  readonly archivedFuture: FutureSaveInfo;
  readonly primaryValidCurrentEnvelope: boolean;
}

function selectFutureArchivePayload(
  rawPrimary: string | null,
  rawBackup: string | null,
  rawFutureArchive: string | null,
): FutureArchiveSelection {
  const parsedPrimary = safeParseJson(rawPrimary);
  const primaryFuture = inspectFutureSaveParsed(parsedPrimary);
  const backupFuture =
    rawBackup === rawPrimary
      ? primaryFuture
      : inspectFutureSaveParsed(safeParseJson(rawBackup));
  const archivedFuture =
    rawFutureArchive === rawPrimary
      ? primaryFuture
      : rawFutureArchive === rawBackup
        ? backupFuture
        : inspectFutureSaveRaw(rawFutureArchive);

  const primaryIsTrustedFuture =
    rawPrimary !== null &&
    primaryFuture.isFuture &&
    (primaryFuture.enveloped ||
      (!archivedFuture.enveloped &&
        !(rawBackup !== rawPrimary && backupFuture.isValidEnvelope)));

  const backupIsTrustedFuture =
    rawBackup !== null &&
    backupFuture.isFuture &&
    (backupFuture.enveloped ||
      (!archivedFuture.enveloped &&
        !(rawBackup !== rawPrimary && isAuthoritativePrimaryParsed(parsedPrimary, primaryFuture))));

  let best: { readonly raw: string; readonly info: FutureSaveInfo } | null = null;
  if (rawFutureArchive !== null && archivedFuture.isFuture) {
    best = { raw: rawFutureArchive, info: archivedFuture };
  }
  if (
    backupIsTrustedFuture &&
    (best === null || compareFuturePrecedence(backupFuture, best.info) > 0)
  ) {
    best = { raw: rawBackup, info: backupFuture };
  }
  if (
    primaryIsTrustedFuture &&
    (best === null || compareFuturePrecedence(primaryFuture, best.info) >= 0)
  ) {
    best = { raw: rawPrimary, info: primaryFuture };
  }

  const primaryValidCurrentEnvelope = primaryFuture.isValidEnvelope && !primaryFuture.isFuture;
  if (primaryValidCurrentEnvelope) {
    recordVerifiedCurrentSchemaRaw(rawPrimary);
  }
  if (rawBackup !== rawPrimary && backupFuture.isValidEnvelope && !backupFuture.isFuture) {
    recordVerifiedCurrentSchemaRaw(rawBackup);
  }

  return {
    archivePayload: best !== null ? best.raw : null,
    primaryFuture,
    backupFuture,
    archivedFuture,
    primaryValidCurrentEnvelope,
  };
}

function readStorageError(err: unknown, fallback: string): string {
  try {
    if (err instanceof Error || isPlainObject(err)) {
      const rec = err as { readonly name?: unknown; readonly message?: unknown };
      const name = typeof rec.name === 'string' ? rec.name.trim() : '';
      const message = typeof rec.message === 'string' ? rec.message.trim() : '';
      if (message.length > 0) {
        if (name.length > 0 && name !== 'Error' && !message.includes(name)) {
          return `${name}: ${message}`;
        }
        return message;
      }
      if (name.length > 0 && name !== 'Error') {
        return name;
      }
      return fallback;
    }
    if (typeof err === 'string') {
      const trimmed = err.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Safely returns browser `localStorage` as a `StorageLike`, or `null` in Node/SSR
 * or restricted browser environments where accessing `localStorage` throws.
 */
export function getBrowserMetaStorage(): StorageLike | null {
  try {
    if (typeof globalThis === 'undefined') {
      return null;
    }
    const host = globalThis as Record<string, unknown>;
    const win = host['window'];
    if (win === null || typeof win !== 'object') {
      return null;
    }
    const winObj = win as Record<string, unknown>;
    // Avoid touching Node 25+'s experimental globalThis.localStorage stub when not running in a browser
    const proc = host['process'] as { readonly versions?: { readonly node?: unknown } } | undefined;
    if (win === (globalThis as unknown) && typeof proc?.versions?.node === 'string') {
      return null;
    }
    const candidate = winObj['localStorage'];
    if (
      candidate !== null &&
      typeof candidate === 'object' &&
      typeof (candidate as StorageLike).getItem === 'function' &&
      typeof (candidate as StorageLike).setItem === 'function' &&
      typeof (candidate as StorageLike).removeItem === 'function'
    ) {
      return candidate as StorageLike;
    }
    return null;
  } catch {
    return null;
  }
}

export type ExternalMetaSaveInspection =
  | {
      readonly status: 'ok' | 'migrated' | 'recovered_from_backup';
      readonly data: MetaSaveData;
      readonly sourceVersion: number;
    }
  | {
      readonly status: 'future_version';
      readonly version: number;
    }
  | {
      readonly status: 'empty';
    }
  | {
      readonly status: 'corrupted';
    }
  | {
      readonly status: 'storage_error';
      readonly error: string;
    };

/**
 * Reads the exact raw primary save string from `META_SAVE_KEY` without throwing.
 */
export function readMetaSavePrimaryRaw(storage: StorageLike | null): StorageReadResult {
  return tryGetItem(storage, META_SAVE_KEY);
}

/**
 * Reads the exact raw backup save string from `META_SAVE_BACKUP_KEY` without throwing.
 */
export function readMetaSaveBackupRaw(storage: StorageLike | null): StorageReadResult {
  return tryGetItem(storage, META_SAVE_BACKUP_KEY);
}

/**
 * Reads the exact raw future-archive save string from `META_SAVE_FUTURE_BACKUP_KEY` without throwing.
 */
export function readMetaSaveFutureBackupRaw(storage: StorageLike | null): StorageReadResult {
  return tryGetItem(storage, META_SAVE_FUTURE_BACKUP_KEY);
}

/**
 * Writes a raw primary save string directly to `META_SAVE_KEY` without throwing.
 */
export function writeMetaSavePrimaryRaw(
  storage: StorageLike | null,
  raw: string,
): { readonly ok: boolean; readonly error?: string } {
  return trySetItem(storage, META_SAVE_KEY, raw, 'storage_write_failed');
}

/**
 * Writes a raw backup mirror string directly to `META_SAVE_BACKUP_KEY` without throwing.
 */
export function writeMetaSaveBackupRaw(
  storage: StorageLike | null,
  raw: string,
): { readonly ok: boolean; readonly error?: string } {
  return trySetItem(storage, META_SAVE_BACKUP_KEY, raw, 'backup_write_failed');
}

/**
 * Returns `true` iff `raw` is a recognized future-schema (`v > META_SAVE_SCHEMA_VERSION`
 * or `schemaVersion > META_SAVE_SCHEMA_VERSION`) save payload. Returns `false` with zero
 * `JSON.parse` when `raw === null`.
 */
export function isFutureMetaSaveRaw(raw: string | null): boolean {
  if (raw === null) {
    return false;
  }
  return inspectFutureSaveRaw(raw).isFuture;
}

/**
 * Pure precedence check mirroring `loadMetaSaveWithRaw()`'s `shouldMirrorFutureToBackup()` rule
 * for retrying a deferred `.bak` mirror when `targetRaw` is itself a future-schema save.
 */
export function canRetryMirrorOverFutureBackup(
  targetRaw: string,
  rawBackup: string,
  rawFutureArchive: string | null = null,
): boolean {
  const targetFuture = inspectFutureSaveRaw(targetRaw);
  if (!targetFuture.isFuture) {
    return false;
  }
  const backupFuture = inspectFutureSaveRaw(rawBackup);
  return shouldMirrorFutureToBackup(
    targetFuture,
    backupFuture,
    isValidChecksummedEnvelopeRaw(rawBackup),
    targetRaw,
    rawBackup,
    rawFutureArchive,
  );
}

/**
 * Pure precedence check returning `true` iff both `rawA` and `rawB` are recognized
 * future-schema saves with identical precedence (same envelope status and effective schema version).
 */
export function isEqualPrecedenceFutureRawPair(
  rawA: string | null,
  rawB: string | null,
): boolean {
  if (rawA === null || rawB === null) {
    return false;
  }
  const infoA = inspectFutureSaveRaw(rawA);
  const infoB = inspectFutureSaveRaw(rawB);
  return infoA.isFuture && infoB.isFuture && compareFuturePrecedence(infoA, infoB) === 0;
}

/**
 * Pure precedence check verifying whether a future-schema `.bak` payload (`rawBackup`)
 * is already safely archived verbatim in `META_SAVE_FUTURE_BACKUP_KEY` (`rawFutureArchive`),
 * strictly superseded by a higher-precedence future archive, or strictly subsumed by an
 * equal-precedence checksummed future-schema envelope archive.
 *
 * Preserves zero-parse fast paths (`rawFutureArchive === null` -> `false`,
 * `rawFutureArchive === rawBackup` -> `true`) and fails closed (`false`) when either side
 * is not a recognized future save, when `rawFutureArchive` has lower precedence, or when
 * equal-precedence saves are mutually divergent or un-enveloped.
 */
export function isFutureBackupAlreadyArchivedOrSuperseded(
  rawBackup: string,
  rawFutureArchive: string | null,
): boolean {
  if (rawFutureArchive === null) {
    return false;
  }
  if (rawFutureArchive === rawBackup) {
    return true;
  }
  const backupFuture = inspectFutureSaveRaw(rawBackup);
  const archivedFuture = inspectFutureSaveRaw(rawFutureArchive);
  if (!backupFuture.isFuture || !archivedFuture.isFuture) {
    return false;
  }
  const precedence = compareFuturePrecedence(backupFuture, archivedFuture);
  if (precedence < 0) {
    return true;
  }
  return (
    precedence === 0 &&
    backupFuture.enveloped &&
    archivedFuture.enveloped &&
    isEqualPrecedenceFutureBackupSubsumedByArchive(rawBackup, rawFutureArchive)
  );
}

export interface FutureArchiveAttemptResult {
  readonly ok: boolean;
  readonly archived: boolean;
  readonly error?: string;
}

/**
 * Ensures a trusted enveloped future-schema `.bak` payload (`rawBackup`) is archived verbatim
 * into `META_SAVE_FUTURE_BACKUP_KEY` (or already superseded by a strictly higher-precedence
 * future archive) without downgrading an existing higher/equal-precedence archive.
 * Mirrors boot `loadMetaSaveWithRaw()`'s archive-before-heal precedence safely and never throws.
 */
export function ensureFutureBackupArchived(
  storage: StorageLike | null,
  rawBackup: string,
): FutureArchiveAttemptResult {
  if (storage === null) {
    return { ok: false, archived: false, error: 'no_storage' };
  }
  const backupFuture = inspectFutureSaveRaw(rawBackup);
  if (!backupFuture.isFuture || !backupFuture.enveloped) {
    return { ok: false, archived: false, error: 'backup_not_trusted_future' };
  }
  const futureRead = tryGetItem(storage, META_SAVE_FUTURE_BACKUP_KEY);
  if (!futureRead.ok) {
    return {
      ok: false,
      archived: false,
      error: futureRead.error ?? 'storage_read_failed',
    };
  }
  const rawFutureArchive = futureRead.value;
  if (rawFutureArchive === rawBackup) {
    return { ok: true, archived: false };
  }
  const archivedFuture = inspectFutureSaveRaw(rawFutureArchive);
  if (
    !archivedFuture.isFuture ||
    compareFuturePrecedence(backupFuture, archivedFuture) > 0 ||
    (rawFutureArchive !== null &&
      archivedFuture.enveloped &&
      compareFuturePrecedence(backupFuture, archivedFuture) === 0 &&
      !isEqualPrecedenceFutureBackupSubsumedByArchive(rawBackup, rawFutureArchive) &&
      isEqualPrecedenceFutureBackupSubsumedByArchive(rawFutureArchive, rawBackup))
  ) {
    const writeRes = trySetItem(
      storage,
      META_SAVE_FUTURE_BACKUP_KEY,
      rawBackup,
      'backup_write_failed',
    );
    if (!writeRes.ok) {
      return {
        ok: false,
        archived: false,
        error: writeRes.error ?? 'backup_write_failed',
      };
    }
    return { ok: true, archived: true };
  }
  if (
    compareFuturePrecedence(archivedFuture, backupFuture) > 0 ||
    (rawFutureArchive !== null &&
      compareFuturePrecedence(backupFuture, archivedFuture) === 0 &&
      isEqualPrecedenceFutureBackupSubsumedByArchive(rawBackup, rawFutureArchive))
  ) {
    return { ok: true, archived: false };
  }
  return { ok: false, archived: false, error: 'future_archive_conflict' };
}

export interface MetaSaveRawPairReadResult {
  readonly ok: boolean;
  readonly primaryRaw: string | null;
  readonly backupRaw: string | null;
  readonly error?: string;
}

/**
 * Reads the exact raw primary (`META_SAVE_KEY`) and backup (`META_SAVE_BACKUP_KEY`)
 * save strings without throwing or JSON parsing. Used by `MetaProgressionStore` for
 * the O(1) zero-parse cross-tab change check across both keys.
 */
export function readMetaSaveRawPair(storage: StorageLike | null): MetaSaveRawPairReadResult {
  const primaryRead = tryGetItem(storage, META_SAVE_KEY);
  if (!primaryRead.ok) {
    return {
      ok: false,
      primaryRaw: null,
      backupRaw: null,
      error: primaryRead.error ?? 'storage_read_failed',
    };
  }
  const backupRead = tryGetItem(storage, META_SAVE_BACKUP_KEY);
  if (!backupRead.ok) {
    return {
      ok: false,
      primaryRaw: primaryRead.value,
      backupRaw: null,
      error: backupRead.error ?? 'storage_read_failed',
    };
  }
  return {
    ok: true,
    primaryRaw: primaryRead.value,
    backupRaw: backupRead.value,
  };
}

export interface MetaSaveRawTripleReadResult extends MetaSaveRawPairReadResult {
  readonly futureBackupRaw: string | null;
}

/**
 * Pure read-only probe of primary (`META_SAVE_KEY`), backup (`META_SAVE_BACKUP_KEY`),
 * and optional future archive (`META_SAVE_FUTURE_BACKUP_KEY`) without throwing or writing.
 * Used by `MetaProgressionStore` to verify storage health before recovering from a boot `readError`.
 */
export function readMetaSaveRawTriple(
  storage: StorageLike | null,
  includeFutureBackup = true,
): MetaSaveRawTripleReadResult {
  const primaryRead = tryGetItem(storage, META_SAVE_KEY);
  if (!primaryRead.ok) {
    return {
      ok: false,
      primaryRaw: null,
      backupRaw: null,
      futureBackupRaw: null,
      error: primaryRead.error ?? 'storage_read_failed',
    };
  }
  const backupRead = tryGetItem(storage, META_SAVE_BACKUP_KEY);
  if (!backupRead.ok) {
    return {
      ok: false,
      primaryRaw: primaryRead.value,
      backupRaw: null,
      futureBackupRaw: null,
      error: backupRead.error ?? 'storage_read_failed',
    };
  }
  if (!includeFutureBackup) {
    return {
      ok: true,
      primaryRaw: primaryRead.value,
      backupRaw: backupRead.value,
      futureBackupRaw: null,
    };
  }
  const futureRead = tryGetItem(storage, META_SAVE_FUTURE_BACKUP_KEY);
  if (!futureRead.ok) {
    return {
      ok: false,
      primaryRaw: primaryRead.value,
      backupRaw: backupRead.value,
      futureBackupRaw: null,
      error: futureRead.error ?? 'storage_read_failed',
    };
  }
  return {
    ok: true,
    primaryRaw: primaryRead.value,
    backupRaw: backupRead.value,
    futureBackupRaw: futureRead.value,
  };
}

/**
 * Pure read-only inspection of external storage state (zero writes to primary, `.bak`,
 * or `future.bak`). Classifies external writes into current/migrated/recovered saves,
 * future-schema saves, empty storage, corruption, or storage read errors.
 */
export function inspectExternalMetaSave(
  storage: StorageLike | null,
  preReadPrimary?: string | null,
  preReadBackup?: string | null,
): ExternalMetaSaveInspection {
  if (storage === null) {
    return { status: 'empty' };
  }
  let rawPrimary: string | null;
  if (preReadPrimary === undefined) {
    const primaryRead = tryGetItem(storage, META_SAVE_KEY);
    if (!primaryRead.ok) {
      return {
        status: 'storage_error',
        error: primaryRead.error ?? 'storage_read_failed',
      };
    }
    rawPrimary = primaryRead.value;
  } else {
    rawPrimary = preReadPrimary;
  }

  let rawBackup: string | null;
  if (preReadBackup === undefined) {
    const backupRead = tryGetItem(storage, META_SAVE_BACKUP_KEY);
    if (!backupRead.ok) {
      return {
        status: 'storage_error',
        error: backupRead.error ?? 'storage_read_failed',
      };
    }
    rawBackup = backupRead.value;
  } else {
    rawBackup = preReadBackup;
  }

  if (rawPrimary === null && rawBackup === null) {
    return { status: 'empty' };
  }

  const parsedPrimary = safeParseJson(rawPrimary);
  const parsedBackup = rawBackup === rawPrimary ? parsedPrimary : safeParseJson(rawBackup);
  let cachedBackupEnv: VerifiedEnvelope | undefined;
  const getBackupEnv = (): VerifiedEnvelope => {
    if (cachedBackupEnv === undefined) {
      cachedBackupEnv = parsedBackup.ok
        ? verifyMetaEnvelope(parsedBackup.value)
        : { valid: false, version: 0 };
    }
    return cachedBackupEnv;
  };

  // 1. Primary valid JSON + valid checksum envelope
  if (parsedPrimary.ok) {
    const primaryEnv = verifyMetaEnvelope(parsedPrimary.value);
    if (rawBackup === rawPrimary) {
      cachedBackupEnv = primaryEnv;
    }
    if (primaryEnv.valid && primaryEnv.payload !== undefined) {
      const primaryPayloadVersion = readPayloadVersion(primaryEnv.payload, 0);
      const sourcePayloadVersion =
        primaryEnv.version < META_SAVE_SCHEMA_VERSION
          ? readPayloadVersion(primaryEnv.payload, primaryEnv.version)
          : primaryPayloadVersion;
      const effectiveVersion = Math.max(primaryEnv.version, primaryPayloadVersion);
      if (effectiveVersion > META_SAVE_SCHEMA_VERSION) {
        return { status: 'future_version', version: effectiveVersion };
      }
      recordVerifiedCurrentSchemaRaw(rawPrimary);
      const migrated = inspectAndMigrateMetaSave(primaryEnv.payload, primaryEnv.version);
      const needsMigration =
        primaryEnv.version < META_SAVE_SCHEMA_VERSION ||
        (primaryEnv.version === META_SAVE_SCHEMA_VERSION &&
          primaryPayloadVersion < META_SAVE_SCHEMA_VERSION);
      return {
        status: needsMigration ? 'migrated' : 'ok',
        data: migrated.data,
        sourceVersion: needsMigration
          ? Math.min(primaryEnv.version, sourcePayloadVersion)
          : primaryEnv.version,
      };
    }

    // 1b. Primary valid un-enveloped legacy v0 or future raw object (not a broken envelope)
    if (
      isPlainObject(parsedPrimary.value) &&
      !isEnvelopeShaped(parsedPrimary.value) &&
      hasRecognizedSaveFields(parsedPrimary.value)
    ) {
      const backupEnv = getBackupEnv();
      const detectedVersion = readPayloadVersion(parsedPrimary.value, 0);
      const migrated = inspectAndMigrateMetaSave(parsedPrimary.value);
      if (migrated.salvagedAnyField && !backupEnv.valid) {
        if (detectedVersion > META_SAVE_SCHEMA_VERSION) {
          return { status: 'future_version', version: detectedVersion };
        }
        return {
          status: 'migrated',
          data: migrated.data,
          sourceVersion: detectedVersion,
        };
      }
    }
  }

  // 2. Primary missing/corrupted/tampered -> inspect backup key (read-only)
  if (parsedBackup.ok) {
    const backupEnv = getBackupEnv();
    if (backupEnv.valid && backupEnv.payload !== undefined) {
      const backupPayloadVersion = readPayloadVersion(backupEnv.payload, 0);
      const sourcePayloadVersion =
        backupEnv.version < META_SAVE_SCHEMA_VERSION
          ? readPayloadVersion(backupEnv.payload, backupEnv.version)
          : backupPayloadVersion;
      const effectiveVersion = Math.max(backupEnv.version, backupPayloadVersion);
      if (effectiveVersion > META_SAVE_SCHEMA_VERSION) {
        return { status: 'future_version', version: effectiveVersion };
      }
      recordVerifiedCurrentSchemaRaw(rawBackup);
      const restored = inspectAndMigrateMetaSave(backupEnv.payload, backupEnv.version);
      const backupSourceVersion = Math.min(backupEnv.version, sourcePayloadVersion);
      return {
        status: 'recovered_from_backup',
        data: restored.data,
        sourceVersion: backupSourceVersion,
      };
    }
    if (
      isPlainObject(parsedBackup.value) &&
      !isEnvelopeShaped(parsedBackup.value) &&
      hasRecognizedSaveFields(parsedBackup.value)
    ) {
      const restored = inspectAndMigrateMetaSave(parsedBackup.value);
      if (restored.salvagedAnyField) {
        if (restored.sourceVersion > META_SAVE_SCHEMA_VERSION) {
          return { status: 'future_version', version: restored.sourceVersion };
        }
        return {
          status: 'recovered_from_backup',
          data: restored.data,
          sourceVersion: restored.sourceVersion,
        };
      }
    }
  }

  return { status: 'corrupted' };
}

export interface CorruptedMetaSaveSalvageResult {
  readonly data: MetaSaveData;
  readonly sourceVersion: number;
  readonly salvagedAnyField: boolean;
  readonly hasValidAsh: boolean;
  readonly hasValidSelectedTurret: boolean;
  readonly hasExplicitOnboarding: boolean;
}

/**
 * Returns `true` iff `older` is strictly behind `newer` on at least one monotonic progression axis
 * and is never ahead of `newer` on any monotonic progression axis (including unlocks, bonus levels,
 * lifetime Ash, stats, and optionally onboarding flags).
 */
export function isStrictlyStaleMetaSnapshot(
  older: MetaSaveData,
  newer: MetaSaveData,
  options?: { readonly includeOnboarding?: boolean; readonly metaGatedCardsOnly?: boolean },
): boolean {
  const includeOnboarding = options?.includeOnboarding !== false;
  const metaGatedCardsOnly = options?.metaGatedCardsOnly === true;
  if (
    older.totalAshEarned > newer.totalAshEarned ||
    older.stats.runsCompleted > newer.stats.runsCompleted ||
    older.stats.victories > newer.stats.victories ||
    older.stats.bestTide > newer.stats.bestTide ||
    older.stats.totalKills > newer.stats.totalKills ||
    older.bonusLevels.hull_reinforce > newer.bonusLevels.hull_reinforce ||
    older.bonusLevels.barrel_calibration > newer.bonusLevels.barrel_calibration ||
    older.bonusLevels.cooling_manifold > newer.bonusLevels.cooling_manifold ||
    older.bonusLevels.ash_salvage > newer.bonusLevels.ash_salvage ||
    (includeOnboarding &&
      ((older.onboarding.completed && !newer.onboarding.completed) ||
        (older.onboarding.aimed && !newer.onboarding.aimed) ||
        (older.onboarding.shiftedThrottle && !newer.onboarding.shiftedThrottle) ||
        (older.onboarding.pickedCard && !newer.onboarding.pickedCard)))
  ) {
    return false;
  }
  const olderTurrets = new Set<string>(older.unlockedTurretIds);
  const newerTurrets = new Set<string>(newer.unlockedTurretIds);
  for (const id of olderTurrets) {
    if (!newerTurrets.has(id)) {
      return false;
    }
  }
  const olderCards = new Set<string>();
  for (let i = 0; i < older.unlockedCardIds.length; i += 1) {
    const id = older.unlockedCardIds[i]!;
    if (!metaGatedCardsOnly || META_GATED_CARD_IDS.has(id)) {
      olderCards.add(id);
    }
  }
  const newerCards = new Set<string>();
  for (let i = 0; i < newer.unlockedCardIds.length; i += 1) {
    const id = newer.unlockedCardIds[i]!;
    if (!metaGatedCardsOnly || META_GATED_CARD_IDS.has(id)) {
      newerCards.add(id);
    }
  }
  for (const id of olderCards) {
    if (!newerCards.has(id)) {
      return false;
    }
  }
  return (
    older.totalAshEarned < newer.totalAshEarned ||
    older.stats.runsCompleted < newer.stats.runsCompleted ||
    older.stats.victories < newer.stats.victories ||
    older.stats.bestTide < newer.stats.bestTide ||
    older.stats.totalKills < newer.stats.totalKills ||
    older.bonusLevels.hull_reinforce < newer.bonusLevels.hull_reinforce ||
    older.bonusLevels.barrel_calibration < newer.bonusLevels.barrel_calibration ||
    older.bonusLevels.cooling_manifold < newer.bonusLevels.cooling_manifold ||
    older.bonusLevels.ash_salvage < newer.bonusLevels.ash_salvage ||
    olderTurrets.size < newerTurrets.size ||
    olderCards.size < newerCards.size ||
    (includeOnboarding &&
      ((!older.onboarding.completed && newer.onboarding.completed) ||
        (!older.onboarding.aimed && newer.onboarding.aimed) ||
        (!older.onboarding.shiftedThrottle && newer.onboarding.shiftedThrottle) ||
        (!older.onboarding.pickedCard && newer.onboarding.pickedCard)))
  );
}

function hasAnyMetaProgress(data: MetaSaveData): boolean {
  return (
    data.ash > 0 ||
    data.totalAshEarned > 0 ||
    data.unlockedTurretIds.length > STARTER_TURRET_IDS.length ||
    data.unlockedCardIds.some((id) => META_GATED_CARD_IDS.has(id)) ||
    data.bonusLevels.hull_reinforce > 0 ||
    data.bonusLevels.barrel_calibration > 0 ||
    data.bonusLevels.cooling_manifold > 0 ||
    data.bonusLevels.ash_salvage > 0 ||
    data.stats.runsCompleted > 0 ||
    data.stats.victories > 0 ||
    data.stats.bestTide > 0 ||
    data.stats.totalKills > 0
  );
}

/**
 * Returns `true` iff `newer` holds at least one Ash-spending meta purchase not present in `older`
 * (higher bonus level, new unlocked turret, or new unlocked `META_GATED_CARD_IDS` card — strictly
 * excluding starter cards, non-meta canonical cards, and unknown/corrupted extra card strings).
 */
function hasStrictlyNewerMetaPurchase(
  older: MetaSaveData,
  newer: MetaSaveData,
  options?: {
    readonly checkTurrets?: boolean;
    readonly checkBonuses?: boolean;
    readonly checkCards?: boolean;
  },
): boolean {
  const checkTurrets = options?.checkTurrets ?? true;
  const checkBonuses = options?.checkBonuses ?? true;
  const checkCards = options?.checkCards ?? true;
  if (
    checkBonuses &&
    (newer.bonusLevels.hull_reinforce > older.bonusLevels.hull_reinforce ||
      newer.bonusLevels.barrel_calibration > older.bonusLevels.barrel_calibration ||
      newer.bonusLevels.cooling_manifold > older.bonusLevels.cooling_manifold ||
      newer.bonusLevels.ash_salvage > older.bonusLevels.ash_salvage)
  ) {
    return true;
  }
  if (checkTurrets) {
    const olderTurrets = new Set<string>(older.unlockedTurretIds);
    for (let i = 0; i < newer.unlockedTurretIds.length; i += 1) {
      if (!olderTurrets.has(newer.unlockedTurretIds[i]!)) {
        return true;
      }
    }
  }
  if (checkCards) {
    const olderGatedCards = new Set<string>();
    for (let i = 0; i < older.unlockedCardIds.length; i += 1) {
      const id = older.unlockedCardIds[i]!;
      if (META_GATED_CARD_IDS.has(id)) {
        olderGatedCards.add(id);
      }
    }
    for (let i = 0; i < newer.unlockedCardIds.length; i += 1) {
      const id = newer.unlockedCardIds[i]!;
      if (META_GATED_CARD_IDS.has(id) && !olderGatedCards.has(id)) {
        return true;
      }
    }
  }
  return false;
}

function assembleUnlockedCards(
  knownCardSet: ReadonlySet<string>,
  canonicalCardSet: ReadonlySet<string>,
  extraCardSet: ReadonlySet<string>,
): string[] {
  const unlockedCardIds: string[] = Array.from(knownCardSet);
  if (unlockedCardIds.length > MAX_UNLOCKED_CARDS) {
    unlockedCardIds.length = MAX_UNLOCKED_CARDS;
    return unlockedCardIds;
  }
  for (const canonicalId of canonicalCardSet) {
    if (unlockedCardIds.length >= MAX_UNLOCKED_CARDS) {
      break;
    }
    unlockedCardIds.push(canonicalId);
  }
  for (const extraId of extraCardSet) {
    if (unlockedCardIds.length >= MAX_UNLOCKED_CARDS) {
      break;
    }
    unlockedCardIds.push(extraId);
  }
  return unlockedCardIds;
}

/**
 * Sums the exact catalog Ash cost of all purchases present in `newer` that are absent in `older`
 * (higher bonus levels, new non-starter turrets, and new `META_GATED_CARD_IDS` cards).
 * Used to bound corrupted-save lower-Ash acceptance so a zero-spend progression bump or small
 * purchase with a corrupted `ash: 0` can never wipe verified Ash beyond actual catalog spend.
 */
export function computeNewMetaPurchaseCatalogCost(
  older: MetaSaveData,
  newer: MetaSaveData,
): number {
  let totalCost = 0;
  for (let i = 0; i < META_BONUS_IDS.length; i += 1) {
    const id = META_BONUS_IDS[i]!;
    const def = META_BONUS_BY_ID[id];
    const oldLv = Math.max(0, Math.min(def.maxLevel, Math.trunc(older.bonusLevels[id] || 0)));
    const newLv = Math.max(0, Math.min(def.maxLevel, Math.trunc(newer.bonusLevels[id] || 0)));
    for (let lv = oldLv; lv < newLv; lv += 1) {
      const stepCost = def.costs[lv];
      if (typeof stepCost === 'number' && Number.isFinite(stepCost) && stepCost > 0) {
        totalCost += stepCost;
      }
    }
  }
  const olderTurrets = new Set<string>(older.unlockedTurretIds);
  const seenNewTurrets = new Set<string>();
  for (let i = 0; i < newer.unlockedTurretIds.length; i += 1) {
    const id = newer.unlockedTurretIds[i]!;
    if (olderTurrets.has(id) || seenNewTurrets.has(id)) {
      continue;
    }
    seenNewTurrets.add(id);
    if (Object.prototype.hasOwnProperty.call(META_TURRET_UNLOCK_BY_ID, id)) {
      const entry = META_TURRET_UNLOCK_BY_ID[id];
      if (entry.cost > 0) {
        totalCost += entry.cost;
      }
    }
  }
  const olderGatedCards = new Set<string>();
  for (let i = 0; i < older.unlockedCardIds.length; i += 1) {
    const id = older.unlockedCardIds[i]!;
    if (META_GATED_CARD_IDS.has(id)) {
      olderGatedCards.add(id);
    }
  }
  const seenNewCards = new Set<string>();
  for (let i = 0; i < newer.unlockedCardIds.length; i += 1) {
    const id = newer.unlockedCardIds[i]!;
    if (!META_GATED_CARD_IDS.has(id) || olderGatedCards.has(id) || seenNewCards.has(id)) {
      continue;
    }
    seenNewCards.add(id);
    if (Object.prototype.hasOwnProperty.call(META_CARD_UNLOCK_BY_ID, id)) {
      const entry = META_CARD_UNLOCK_BY_ID[id];
      if (entry !== undefined && entry.cost > 0) {
        totalCost += entry.cost;
      }
    }
  }
  return totalCost;
}

function mergeSalvagedUnlockedCards(
  preferredCards: readonly string[],
  fallbackCards: readonly string[],
): string[] {
  const knownCardSet = new Set<string>(STARTER_CARD_IDS);
  const canonicalCardSet = new Set<string>();
  const extraCardSet = new Set<string>();
  collectValidCards(preferredCards, knownCardSet, canonicalCardSet, extraCardSet);
  collectValidCards(fallbackCards, knownCardSet, canonicalCardSet, extraCardSet);
  return assembleUnlockedCards(knownCardSet, canonicalCardSet, extraCardSet);
}

function salvageCorruptedMetaSavePairParsed(
  parsedPrimary: SafeJsonParseResult,
  parsedBackup: SafeJsonParseResult,
): CorruptedMetaSaveSalvageResult {
  const primaryCandidate =
    parsedPrimary.ok && isPlainObject(parsedPrimary.value)
      ? inspectAndMigrateMetaSave(parsedPrimary.value)
      : null;

  if (parsedBackup === parsedPrimary) {
    if (primaryCandidate !== null && primaryCandidate.salvagedAnyField) {
      return {
        data: primaryCandidate.data,
        sourceVersion: primaryCandidate.sourceVersion,
        salvagedAnyField: true,
        hasValidAsh: primaryCandidate.hasValidAsh,
        hasValidSelectedTurret: primaryCandidate.hasValidSelectedTurret,
        hasExplicitOnboarding:
          primaryCandidate.hasExplicitOnboarding &&
          !primaryCandidate.onboardingSynthesizedFromProgress,
      };
    }
    return {
      data: createDefaultMetaSaveData(),
      sourceVersion: 0,
      salvagedAnyField: false,
      hasValidAsh: false,
      hasValidSelectedTurret: false,
      hasExplicitOnboarding: false,
    };
  }

  const backupCandidate =
    parsedBackup.ok && isPlainObject(parsedBackup.value)
      ? inspectAndMigrateMetaSave(parsedBackup.value)
      : null;

  const hasPrimary = primaryCandidate !== null && primaryCandidate.salvagedAnyField;
  const hasBackup = backupCandidate !== null && backupCandidate.salvagedAnyField;

  if (hasPrimary && hasBackup) {
    const merged = mergeMonotonicMetaSave(primaryCandidate.data, backupCandidate.data);
    const primaryHasProgress = hasAnyMetaProgress(primaryCandidate.data);
    const primaryOnboardingReliable =
      primaryCandidate.hasExplicitOnboarding &&
      !primaryCandidate.onboardingSynthesizedFromProgress;
    const backupOnboardingReliable =
      backupCandidate.hasExplicitOnboarding &&
      !backupCandidate.onboardingSynthesizedFromProgress;
    const primaryTruncatedSelectedTurret =
      primaryCandidate.rawSelectedTurretId !== null &&
      !primaryCandidate.hasValidSelectedTurret &&
      backupCandidate.data.unlockedTurretIds.includes(primaryCandidate.rawSelectedTurretId);
    const primaryHasStrictExplicitStatLag =
      (primaryCandidate.hasValidVictories &&
        primaryCandidate.data.stats.victories < backupCandidate.data.stats.victories) ||
      (primaryCandidate.hasValidBestTide &&
        primaryCandidate.data.stats.bestTide < backupCandidate.data.stats.bestTide);
    const primaryHasStrictReliableStatLag =
      primaryHasStrictExplicitStatLag ||
      (primaryCandidate.hasReliableTotalAsh &&
        (primaryCandidate.data.totalAshEarned < backupCandidate.data.totalAshEarned ||
          (backupCandidate.hasReliableTotalAsh &&
            primaryCandidate.data.totalAshEarned <= backupCandidate.data.totalAshEarned &&
            primaryCandidate.data.totalAshEarned < MAX_SAFE_META_INT))) ||
      (primaryCandidate.hasReliableRunsCompleted &&
        primaryCandidate.data.stats.runsCompleted < backupCandidate.data.stats.runsCompleted) ||
      (primaryCandidate.hasValidTotalKills &&
        primaryCandidate.data.stats.totalKills < backupCandidate.data.stats.totalKills);
    const primaryHasReliableHistory =
      primaryCandidate.hasExplicitAshAccounting ||
      primaryCandidate.hasValidTotalKills ||
      primaryHasStrictExplicitStatLag;
    const primaryForStaleCheck: MetaSaveData = primaryTruncatedSelectedTurret
      ? {
          ...primaryCandidate.data,
          unlockedTurretIds:
            primaryCandidate.data.ash > backupCandidate.data.ash &&
            primaryHasReliableHistory &&
            primaryCandidate.rawSelectedTurretId !== null
              ? Array.from(
                  new Set([
                    ...primaryCandidate.data.unlockedTurretIds,
                    primaryCandidate.rawSelectedTurretId,
                  ]),
                )
              : merged.unlockedTurretIds,
        }
      : primaryCandidate.data;
    const primaryHasReliableTurretList =
      primaryCandidate.hasIntactTurretList &&
      !primaryTruncatedSelectedTurret &&
      (primaryCandidate.data.unlockedTurretIds.length > STARTER_TURRET_IDS.length ||
        primaryCandidate.hasIntactCardList ||
        primaryCandidate.hasAllBonusLevels);
    const primaryPurchaseCheckOptions = primaryHasStrictReliableStatLag
      ? undefined
      : !primaryHasReliableHistory || primaryCandidate.hasCorruptTotalAsh
        ? {
            checkTurrets: primaryHasReliableTurretList,
            checkBonuses: primaryCandidate.hasAllBonusLevels,
            checkCards: primaryCandidate.hasIntactCardList,
          }
        : {
            checkTurrets:
              primaryTruncatedSelectedTurret || !primaryCandidate.hasCorruptTurretField,
            checkBonuses: !primaryCandidate.hasCorruptBonusField,
            checkCards: !primaryCandidate.hasCorruptCardField,
          };
    const backupHasStrictlyNewerPurchase = hasStrictlyNewerMetaPurchase(
      primaryForStaleCheck,
      backupCandidate.data,
      primaryPurchaseCheckOptions,
    );
    const primaryStrictlyStale =
      (primaryCandidate.data.ash <= backupCandidate.data.ash ||
        (primaryCandidate.hasExplicitMonotonicFields && backupHasStrictlyNewerPurchase)) &&
      isStrictlyStaleMetaSnapshot(primaryForStaleCheck, backupCandidate.data, {
        includeOnboarding: primaryOnboardingReliable && backupOnboardingReliable,
        metaGatedCardsOnly: true,
      });
    const shouldTakeBackupAsh =
      backupCandidate.hasValidAsh &&
      (!primaryCandidate.hasValidAsh ||
        primaryStrictlyStale ||
        (primaryCandidate.data.ash === 0 &&
          !primaryHasProgress &&
          backupCandidate.data.ash > 0) ||
        (merged.ash < backupCandidate.data.ash &&
          !primaryCandidate.hasCorruptTurretField &&
          !primaryCandidate.hasCorruptBonusField &&
          !primaryCandidate.hasCorruptCardField &&
          !hasStrictlyNewerMetaPurchase(backupCandidate.data, primaryCandidate.data)));
    const nextAsh = shouldTakeBackupAsh ? backupCandidate.data.ash : merged.ash;
    const nextTotalAshEarned = Math.max(merged.totalAshEarned, nextAsh);
    const primarySelected =
      primaryCandidate.rawSelectedTurretId !== null &&
      merged.unlockedTurretIds.includes(primaryCandidate.rawSelectedTurretId)
        ? primaryCandidate.rawSelectedTurretId
        : null;
    const backupSelected =
      backupCandidate.rawSelectedTurretId !== null &&
      merged.unlockedTurretIds.includes(backupCandidate.rawSelectedTurretId)
        ? backupCandidate.rawSelectedTurretId
        : null;
    const shouldTakeBackupSelectedTurret =
      backupSelected !== null &&
      (primarySelected === null ||
        primaryStrictlyStale ||
        (primarySelected === STARTER_TURRET_ID &&
          !primaryHasProgress &&
          backupSelected !== STARTER_TURRET_ID));
    const nextSelectedTurretId = shouldTakeBackupSelectedTurret
      ? backupSelected
      : (primarySelected ?? merged.selectedTurretId);
    const nextOnboarding =
      primaryOnboardingReliable && !backupOnboardingReliable
        ? primaryCandidate.data.onboarding
        : backupOnboardingReliable && !primaryOnboardingReliable
          ? backupCandidate.data.onboarding
          : merged.onboarding;

    const combinedData: MetaSaveData =
      nextAsh === merged.ash &&
      nextTotalAshEarned === merged.totalAshEarned &&
      nextSelectedTurretId === merged.selectedTurretId &&
      nextOnboarding === merged.onboarding
        ? merged
        : {
            ...merged,
            ash: nextAsh,
            totalAshEarned: nextTotalAshEarned,
            selectedTurretId: nextSelectedTurretId,
            onboarding: nextOnboarding,
          };

    return {
      data: combinedData,
      sourceVersion: Math.max(primaryCandidate.sourceVersion, backupCandidate.sourceVersion),
      salvagedAnyField: true,
      hasValidAsh: primaryCandidate.hasValidAsh || backupCandidate.hasValidAsh,
      hasValidSelectedTurret: primarySelected !== null || backupSelected !== null,
      hasExplicitOnboarding: primaryOnboardingReliable || backupOnboardingReliable,
    };
  }

  if (hasPrimary) {
    let data = primaryCandidate.data;
    if (backupCandidate !== null && backupCandidate.hasExtraCards) {
      data = {
        ...data,
        unlockedCardIds: mergeSalvagedUnlockedCards(
          data.unlockedCardIds,
          backupCandidate.data.unlockedCardIds,
        ),
      };
    }
    let hasValidSelectedTurret = primaryCandidate.hasValidSelectedTurret;
    if (
      !hasValidSelectedTurret &&
      backupCandidate !== null &&
      backupCandidate.rawSelectedTurretId !== null &&
      data.unlockedTurretIds.includes(backupCandidate.rawSelectedTurretId)
    ) {
      hasValidSelectedTurret = true;
      if (data.selectedTurretId !== backupCandidate.rawSelectedTurretId) {
        data = { ...data, selectedTurretId: backupCandidate.rawSelectedTurretId };
      }
    }
    return {
      data,
      sourceVersion: primaryCandidate.sourceVersion,
      salvagedAnyField: true,
      hasValidAsh: primaryCandidate.hasValidAsh,
      hasValidSelectedTurret,
      hasExplicitOnboarding:
        primaryCandidate.hasExplicitOnboarding &&
        !primaryCandidate.onboardingSynthesizedFromProgress,
    };
  }
  if (hasBackup) {
    let data = backupCandidate.data;
    if (primaryCandidate !== null && primaryCandidate.hasExtraCards) {
      data = {
        ...data,
        unlockedCardIds: mergeSalvagedUnlockedCards(
          primaryCandidate.data.unlockedCardIds,
          data.unlockedCardIds,
        ),
      };
    }
    let hasValidSelectedTurret = backupCandidate.hasValidSelectedTurret;
    if (
      primaryCandidate !== null &&
      primaryCandidate.rawSelectedTurretId !== null &&
      primaryCandidate.rawSelectedTurretId !== STARTER_TURRET_ID &&
      data.unlockedTurretIds.includes(primaryCandidate.rawSelectedTurretId)
    ) {
      hasValidSelectedTurret = true;
      if (data.selectedTurretId !== primaryCandidate.rawSelectedTurretId) {
        data = { ...data, selectedTurretId: primaryCandidate.rawSelectedTurretId };
      }
    }
    return {
      data,
      sourceVersion: backupCandidate.sourceVersion,
      salvagedAnyField: true,
      hasValidAsh: backupCandidate.hasValidAsh,
      hasValidSelectedTurret,
      hasExplicitOnboarding:
        backupCandidate.hasExplicitOnboarding &&
        !backupCandidate.onboardingSynthesizedFromProgress,
    };
  }
  return {
    data: createDefaultMetaSaveData(),
    sourceVersion: 0,
    salvagedAnyField: false,
    hasValidAsh: false,
    hasValidSelectedTurret: false,
    hasExplicitOnboarding: false,
  };
}

/**
 * Pure read-only best-effort partial-field salvage from corrupted/tampered raw primary & backup JSON strings.
 * Shared between boot `loadMetaSaveWithRaw()` and `MetaProgressionStore.recoverFromReadError()`.
 */
export function salvageCorruptedMetaSavePair(
  rawPrimary: string | null,
  rawBackup: string | null,
): CorruptedMetaSaveSalvageResult {
  const parsedPrimary = safeParseJson(rawPrimary);
  const parsedBackup = rawBackup === rawPrimary ? parsedPrimary : safeParseJson(rawBackup);
  return salvageCorruptedMetaSavePairParsed(parsedPrimary, parsedBackup);
}

export interface MetaSaveOptions {
  readonly knownCurrentRaw?: string | null;
  readonly skipPrimaryIfUnchanged?: boolean;
  readonly existingPrimaryMatchesData?: boolean;
}

export interface MetaSaveWithRawResult {
  readonly result: MetaSaveResult;
  readonly encoded: string;
  readonly backupRaw: string | null;
}

export function saveMetaSaveWithRaw(
  storage: StorageLike | null,
  data: MetaSaveData,
  options?: MetaSaveOptions,
): MetaSaveWithRawResult {
  if (storage === null) {
    return {
      result: { ok: false, error: 'no_storage', primarySaved: false, backupSaved: false },
      encoded: '',
      backupRaw: null,
    };
  }
  let encoded: string;
  try {
    const sanitized = inspectAndMigrateMetaSave(data).data;
    encoded = JSON.stringify(buildMetaSaveEnvelopeFromSanitized(sanitized));
    recordVerifiedCurrentSchemaRaw(encoded);
  } catch (err) {
    return {
      result: {
        ok: false,
        error: readStorageError(err, 'storage_serialize_failed'),
        primarySaved: false,
        backupSaved: false,
      },
      encoded: '',
      backupRaw: null,
    };
  }
  const primaryRead = tryGetItem(storage, META_SAVE_KEY);
  const backupRead = tryGetItem(storage, META_SAVE_BACKUP_KEY);
  const futureRead = tryGetItem(storage, META_SAVE_FUTURE_BACKUP_KEY);
  if (!primaryRead.ok || !backupRead.ok || !futureRead.ok) {
    return {
      result: {
        ok: false,
        error: primaryRead.error ?? backupRead.error ?? futureRead.error ?? 'storage_read_failed',
        primarySaved: false,
        backupSaved: false,
      },
      encoded,
      backupRaw: backupRead.ok ? backupRead.value : null,
    };
  }
  const rawPrimary = primaryRead.value;
  const rawBackup = backupRead.value;
  const rawFutureArchive = futureRead.value;

  const knownCurrentRaw = options?.knownCurrentRaw;
  const knownCurrentCached =
    typeof knownCurrentRaw === 'string' &&
    knownCurrentRaw.length > 0 &&
    VERIFIED_CURRENT_SCHEMA_RAWS.has(knownCurrentRaw);
  const skipFutureArchiveScan =
    knownCurrentCached &&
    rawPrimary === knownCurrentRaw &&
    (rawBackup === knownCurrentRaw ||
      rawBackup === null ||
      VERIFIED_CURRENT_SCHEMA_RAWS.has(rawBackup));

  const futureSelection = skipFutureArchiveScan
    ? null
    : selectFutureArchivePayload(rawPrimary, rawBackup, rawFutureArchive);
  const primaryFuture = futureSelection !== null ? futureSelection.primaryFuture : NOT_FUTURE_SAVE;
  const backupFuture = futureSelection !== null ? futureSelection.backupFuture : NOT_FUTURE_SAVE;
  const archivedFuture =
    futureSelection !== null ? futureSelection.archivedFuture : NOT_FUTURE_SAVE;

  let futurePayloadToArchive = futureSelection !== null ? futureSelection.archivePayload : null;
  const primaryAlreadyMatches = options?.skipPrimaryIfUnchanged === true && rawPrimary === encoded;
  const existingPrimaryIntact =
    primaryAlreadyMatches ||
    (options?.existingPrimaryMatchesData === true &&
      typeof knownCurrentRaw === 'string' &&
      rawPrimary === knownCurrentRaw &&
      (knownCurrentCached ||
        (futureSelection !== null && futureSelection.primaryValidCurrentEnvelope)));
  if (
    futurePayloadToArchive === rawPrimary &&
    primaryFuture.isFuture &&
    primaryFuture.enveloped &&
    rawPrimary !== null &&
    rawFutureArchive !== null &&
    rawPrimary !== rawFutureArchive &&
    archivedFuture.isFuture &&
    archivedFuture.enveloped &&
    compareFuturePrecedence(primaryFuture, archivedFuture) === 0
  ) {
    if (isEqualPrecedenceFutureBackupSubsumedByArchive(rawFutureArchive, rawPrimary)) {
      // rawPrimary strictly subsumes rawFutureArchive (e.g. DEFECT-1 primaryUpdatesArchiveStorage):
      // safe to advance META_SAVE_FUTURE_BACKUP_KEY to rawPrimary.
    } else if (isEqualPrecedenceFutureBackupSubsumedByArchive(rawPrimary, rawFutureArchive)) {
      // rawFutureArchive already subsumes rawPrimary: keep rawFutureArchive intact instead of downgrading it.
      futurePayloadToArchive = rawFutureArchive;
    } else if (
      backupFuture.isFuture &&
      backupFuture.enveloped &&
      rawBackup !== null &&
      compareFuturePrecedence(backupFuture, primaryFuture) === 0 &&
      isEqualPrecedenceFutureBackupSubsumedByArchive(rawPrimary, rawBackup) &&
      isEqualPrecedenceFutureBackupSubsumedByArchive(rawFutureArchive, rawBackup)
    ) {
      // Equal-precedence enveloped rawBackup strictly subsumes BOTH divergent rawPrimary and
      // rawFutureArchive: promote rawBackup cleanly into META_SAVE_FUTURE_BACKUP_KEY.
      futurePayloadToArchive = rawBackup;
    } else {
      // Mutually divergent equal-precedence enveloped future saves in primary vs future.bak:
      // abort before any write so neither future save is clobbered.
      return {
        result: {
          ok: false,
          error: 'future_archive_conflict',
          primarySaved: false,
          backupSaved: false,
        },
        encoded,
        backupRaw: rawBackup,
      };
    }
  }
  if (
    futurePayloadToArchive === rawFutureArchive &&
    backupFuture.isFuture &&
    backupFuture.enveloped &&
    archivedFuture.isFuture &&
    archivedFuture.enveloped &&
    rawBackup !== null &&
    rawFutureArchive !== null &&
    rawBackup !== rawFutureArchive &&
    compareFuturePrecedence(backupFuture, archivedFuture) === 0 &&
    !isEqualPrecedenceFutureBackupSubsumedByArchive(rawBackup, rawFutureArchive) &&
    isEqualPrecedenceFutureBackupSubsumedByArchive(rawFutureArchive, rawBackup) &&
    (!primaryFuture.isFuture ||
      !primaryFuture.enveloped ||
      rawPrimary === null ||
      rawPrimary === rawBackup ||
      compareFuturePrecedence(primaryFuture, backupFuture) !== 0 ||
      isEqualPrecedenceFutureBackupSubsumedByArchive(rawPrimary, rawBackup))
  ) {
    // Symmetric promotion: rawBackup strictly subsumes rawFutureArchive (and rawPrimary when
    // equal-precedence), so promote rawBackup into META_SAVE_FUTURE_BACKUP_KEY cleanly.
    futurePayloadToArchive = rawBackup;
  }
  if (
    futurePayloadToArchive === rawPrimary &&
    primaryFuture.isFuture &&
    primaryFuture.enveloped &&
    backupFuture.isFuture &&
    backupFuture.enveloped &&
    rawPrimary !== null &&
    rawBackup !== null &&
    rawBackup !== rawPrimary &&
    compareFuturePrecedence(primaryFuture, backupFuture) === 0 &&
    !isEqualPrecedenceFutureBackupSubsumedByArchive(rawBackup, rawPrimary) &&
    isEqualPrecedenceFutureBackupSubsumedByArchive(rawPrimary, rawBackup) &&
    (rawFutureArchive === null ||
      !archivedFuture.isFuture ||
      compareFuturePrecedence(backupFuture, archivedFuture) > 0 ||
      (archivedFuture.enveloped &&
        compareFuturePrecedence(backupFuture, archivedFuture) === 0 &&
        (rawFutureArchive === rawBackup ||
          isEqualPrecedenceFutureBackupSubsumedByArchive(rawFutureArchive, rawBackup))))
  ) {
    // Symmetric promotion: rawBackup strictly subsumes equal-precedence rawPrimary (and any
    // existing rawFutureArchive), so promote rawBackup into META_SAVE_FUTURE_BACKUP_KEY cleanly.
    futurePayloadToArchive = rawBackup;
  }

  const effectiveFutureArchive = futurePayloadToArchive ?? rawFutureArchive;
  let hasBackupFutureArchiveConflict = false;
  if (
    backupFuture.isFuture &&
    backupFuture.enveloped &&
    rawBackup !== null &&
    effectiveFutureArchive !== null &&
    rawBackup !== effectiveFutureArchive
  ) {
    const archivedFutureAfter = inspectFutureSaveRaw(effectiveFutureArchive);
    if (
      archivedFutureAfter.isFuture &&
      compareFuturePrecedence(backupFuture, archivedFutureAfter) === 0 &&
      !isEqualPrecedenceFutureBackupSubsumedByArchive(rawBackup, effectiveFutureArchive)
    ) {
      hasBackupFutureArchiveConflict = true;
    }
  }
  if (primaryFuture.isFuture && primaryFuture.enveloped && hasBackupFutureArchiveConflict) {
    // Both primary and .bak hold conflicting equal-precedence enveloped future saves:
    // abort before writing future.bak or META_SAVE_KEY to prevent a 3-way split brain.
    return {
      result: {
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: false,
        backupSaved: false,
      },
      encoded,
      backupRaw: rawBackup,
    };
  }

  if (futurePayloadToArchive !== null && futurePayloadToArchive !== rawFutureArchive) {
    const archiveWrite = trySetItem(
      storage,
      META_SAVE_FUTURE_BACKUP_KEY,
      futurePayloadToArchive,
      'backup_write_failed',
    );
    if (!archiveWrite.ok) {
      return {
        result: {
          ok: false,
          error: archiveWrite.error,
          primarySaved: existingPrimaryIntact,
          backupSaved: false,
        },
        encoded: existingPrimaryIntact && rawPrimary !== null ? rawPrimary : encoded,
        backupRaw: rawBackup,
      };
    }
  }

  if (!primaryAlreadyMatches) {
    const primaryWrite = trySetItem(storage, META_SAVE_KEY, encoded, 'storage_write_failed');
    if (!primaryWrite.ok) {
      return {
        result: {
          ok: false,
          error: primaryWrite.error,
          primarySaved: existingPrimaryIntact,
          backupSaved: false,
        },
        encoded: existingPrimaryIntact && rawPrimary !== null ? rawPrimary : encoded,
        backupRaw: rawBackup,
      };
    }
  }

  if (hasBackupFutureArchiveConflict) {
    return {
      result: {
        ok: false,
        error: 'future_archive_conflict',
        primarySaved: true,
        backupSaved: false,
      },
      encoded,
      backupRaw: rawBackup,
    };
  }

  const backupWrite = trySetItem(storage, META_SAVE_BACKUP_KEY, encoded, 'backup_write_failed');
  if (!backupWrite.ok) {
    return {
      result: {
        ok: false,
        error: backupWrite.error,
        primarySaved: true,
        backupSaved: false,
      },
      encoded,
      backupRaw: rawBackup,
    };
  }
  return {
    result: { ok: true, primarySaved: true, backupSaved: true },
    encoded,
    backupRaw: encoded,
  };
}

/**
 * Persists a sanitized checksummed envelope to primary (`ashtide.meta.save`)
 * and backup mirror (`ashtide.meta.save.bak`), archiving any trusted future-schema
 * save verbatim into `ashtide.meta.save.future.bak` first. Never throws even under
 * `QuotaExceededError`.
 */
export function saveMetaSave(
  storage: StorageLike | null,
  data: MetaSaveData,
): MetaSaveResult {
  return saveMetaSaveWithRaw(storage, data).result;
}

export interface MetaLoadOptions {
  readonly readOnly?: boolean;
}

export interface MetaLoadWithRawResult {
  readonly loadResult: MetaLoadResult;
  readonly primaryRaw: string | null;
  readonly backupRaw: string | null;
  readonly primaryReadOk?: boolean;
  readonly backupReadOk?: boolean;
  readonly primaryReadFailed?: boolean;
}

export function loadMetaSaveWithRaw(
  storage: StorageLike | null,
  options?: MetaLoadOptions,
): MetaLoadWithRawResult {
  const readOnly = options?.readOnly === true;
  const primaryRead = tryGetItem(storage, META_SAVE_KEY);
  const backupRead = tryGetItem(storage, META_SAVE_BACKUP_KEY);
  const futureRead = readOnly
    ? ({ ok: true, value: null } as const)
    : tryGetItem(storage, META_SAVE_FUTURE_BACKUP_KEY);

  if (!primaryRead.ok && !backupRead.ok) {
    return {
      loadResult: {
        data: createDefaultMetaSaveData(),
        status: 'fresh',
        readError: primaryRead.error ?? backupRead.error ?? 'storage_read_failed',
      },
      primaryRaw: null,
      backupRaw: null,
      primaryReadOk: primaryRead.ok,
      backupReadOk: backupRead.ok,
      primaryReadFailed: true,
    };
  }

  const rawPrimary = primaryRead.value;
  const rawBackup = backupRead.value;
  const rawFutureArchive = futureRead.value;
  const partialReadError = !primaryRead.ok
    ? (primaryRead.error ?? 'storage_read_failed')
    : !backupRead.ok
      ? (backupRead.error ?? 'storage_read_failed')
      : !futureRead.ok
        ? (futureRead.error ?? 'storage_read_failed')
        : undefined;

  const persistLoadedSave = (
    data: MetaSaveData,
  ): {
    readonly persistResult?: MetaSaveResult;
    readonly primaryRaw: string | null;
    readonly backupRaw: string | null;
  } => {
    if (readOnly) {
      return {
        primaryRaw: rawPrimary,
        backupRaw: rawBackup,
      };
    }
    if (partialReadError !== undefined) {
      return {
        persistResult: {
          ok: false,
          error: partialReadError,
          primarySaved: false,
          backupSaved: false,
        },
        primaryRaw: rawPrimary,
        backupRaw: rawBackup,
      };
    }
    const { result, encoded, backupRaw: savedBackupRaw } = saveMetaSaveWithRaw(storage, data);
    return {
      persistResult: result,
      primaryRaw: result.ok || result.primarySaved === true ? encoded : rawPrimary,
      backupRaw:
        result.ok || result.backupSaved === true
          ? encoded
          : result.primarySaved === true
            ? savedBackupRaw
            : rawBackup,
    };
  };

  if (rawPrimary === null && rawBackup === null) {
    return {
      loadResult:
        partialReadError !== undefined
          ? {
              data: createDefaultMetaSaveData(),
              status: 'fresh',
              readError: partialReadError,
            }
          : {
              data: createDefaultMetaSaveData(),
              status: 'fresh',
            },
      primaryRaw: null,
      backupRaw: null,
      primaryReadOk: primaryRead.ok,
      backupReadOk: backupRead.ok,
      ...(!primaryRead.ok ? { primaryReadFailed: true } : {}),
    };
  }

  const parsedPrimary = safeParseJson(rawPrimary);
  const parsedBackup = rawBackup === rawPrimary ? parsedPrimary : safeParseJson(rawBackup);
  let cachedBackupEnv: VerifiedEnvelope | undefined;
  const getBackupEnv = (): VerifiedEnvelope => {
    if (cachedBackupEnv === undefined) {
      cachedBackupEnv = parsedBackup.ok
        ? verifyMetaEnvelope(parsedBackup.value)
        : { valid: false, version: 0 };
    }
    return cachedBackupEnv;
  };

  // 1. Primary valid JSON + valid checksum envelope
  if (parsedPrimary.ok) {
    const primaryEnv = verifyMetaEnvelope(parsedPrimary.value);
    if (rawBackup === rawPrimary) {
      cachedBackupEnv = primaryEnv;
    }
    if (primaryEnv.valid && primaryEnv.payload !== undefined) {
      const primaryPayloadVersion = readPayloadVersion(primaryEnv.payload, 0);
      const sourcePayloadVersion =
        primaryEnv.version < META_SAVE_SCHEMA_VERSION
          ? readPayloadVersion(primaryEnv.payload, primaryEnv.version)
          : primaryPayloadVersion;
      const effectiveVersion = Math.max(primaryEnv.version, primaryPayloadVersion);
      const isFutureEnvelope = effectiveVersion > META_SAVE_SCHEMA_VERSION;
      if (!isFutureEnvelope) {
        recordVerifiedCurrentSchemaRaw(rawPrimary);
      }
      const migrated = inspectAndMigrateMetaSave(
        primaryEnv.payload,
        isFutureEnvelope ? effectiveVersion : primaryEnv.version,
      );
      const needsMigration =
        !isFutureEnvelope &&
        (primaryEnv.version < META_SAVE_SCHEMA_VERSION ||
          (primaryEnv.version === META_SAVE_SCHEMA_VERSION &&
            primaryPayloadVersion < META_SAVE_SCHEMA_VERSION));
      if (needsMigration) {
        const sourceVersion = Math.min(primaryEnv.version, sourcePayloadVersion);
        const {
          persistResult,
          primaryRaw: nextPrimaryRaw,
          backupRaw: nextBackupRaw,
        } = persistLoadedSave(migrated.data);
        return {
          loadResult: {
            data: migrated.data,
            status: 'migrated',
            sourceVersion,
            ...(partialReadError !== undefined ? { readError: partialReadError } : {}),
            ...(persistResult !== undefined ? { persistResult } : {}),
          },
          primaryRaw: nextPrimaryRaw,
          backupRaw: nextBackupRaw,
          primaryReadOk: primaryRead.ok,
          backupReadOk: backupRead.ok,
        };
      }
      let healPersistResult: MetaSaveResult | undefined;
      let nextBackupRaw: string | null = rawBackup;
      if (!readOnly && partialReadError === undefined && rawPrimary !== null && rawBackup !== rawPrimary) {
        const backupFuture = inspectFutureSaveParsed(parsedBackup, getBackupEnv());
        const backupIsValidEnvelope = backupFuture.isValidEnvelope;
        if (!isFutureEnvelope && backupIsValidEnvelope && !backupFuture.isFuture) {
          recordVerifiedCurrentSchemaRaw(rawBackup);
        }
        if (isFutureEnvelope) {
          const primaryFuture: FutureSaveInfo = {
            isFuture: true,
            version: effectiveVersion,
            enveloped: true,
            isValidEnvelope: true,
          };
          if (
            shouldMirrorFutureToBackup(
              primaryFuture,
              backupFuture,
              backupIsValidEnvelope,
              rawPrimary,
              rawBackup,
              rawFutureArchive,
            )
          ) {
            const healRes = trySetItem(
              storage,
              META_SAVE_BACKUP_KEY,
              rawPrimary,
              'backup_write_failed',
            );
            if (healRes.ok) {
              nextBackupRaw = rawPrimary;
            } else {
              healPersistResult = {
                ok: false,
                error: healRes.error,
                primarySaved: true,
                backupSaved: false,
              };
            }
          } else if (
            backupFuture.isFuture &&
            backupFuture.enveloped &&
            compareFuturePrecedence(primaryFuture, backupFuture) === 0
          ) {
            healPersistResult = {
              ok: false,
              error: 'future_archive_conflict',
              primarySaved: true,
              backupSaved: false,
            };
          }
        } else {
          // Primary is verified current-schema (v2): archive any trusted (enveloped) future .bak
          // into META_SAVE_FUTURE_BACKUP_KEY first, then always heal .bak to match primary.
          let canHealBackup = true;
          if (backupFuture.isFuture && backupFuture.enveloped && rawBackup !== null) {
            const archivedFuture = inspectFutureSaveRaw(rawFutureArchive);
            if (
              rawFutureArchive !== rawBackup &&
              (!archivedFuture.isFuture ||
                compareFuturePrecedence(backupFuture, archivedFuture) > 0)
            ) {
              const archiveRes = trySetItem(
                storage,
                META_SAVE_FUTURE_BACKUP_KEY,
                rawBackup,
                'backup_write_failed',
              );
              if (!archiveRes.ok) {
                canHealBackup = false;
                healPersistResult = {
                  ok: false,
                  error: archiveRes.error,
                  primarySaved: true,
                  backupSaved: false,
                };
              }
            } else if (
              rawFutureArchive !== null &&
              rawFutureArchive !== rawBackup &&
              archivedFuture.isFuture &&
              compareFuturePrecedence(backupFuture, archivedFuture) === 0 &&
              !isEqualPrecedenceFutureBackupSubsumedByArchive(rawBackup, rawFutureArchive)
            ) {
              if (
                archivedFuture.enveloped &&
                isEqualPrecedenceFutureBackupSubsumedByArchive(rawFutureArchive, rawBackup)
              ) {
                const archiveRes = trySetItem(
                  storage,
                  META_SAVE_FUTURE_BACKUP_KEY,
                  rawBackup,
                  'backup_write_failed',
                );
                if (!archiveRes.ok) {
                  canHealBackup = false;
                  healPersistResult = {
                    ok: false,
                    error: archiveRes.error,
                    primarySaved: true,
                    backupSaved: false,
                  };
                }
              } else {
                canHealBackup = false;
                healPersistResult = {
                  ok: false,
                  error: 'future_archive_conflict',
                  primarySaved: true,
                  backupSaved: false,
                };
              }
            }
          }
          if (canHealBackup) {
            const healRes = trySetItem(
              storage,
              META_SAVE_BACKUP_KEY,
              rawPrimary,
              'backup_write_failed',
            );
            if (healRes.ok) {
              nextBackupRaw = rawPrimary;
            } else {
              healPersistResult = {
                ok: false,
                error: healRes.error,
                primarySaved: true,
                backupSaved: false,
              };
            }
          }
        }
      }
      return {
        loadResult: {
          data: migrated.data,
          status: 'ok',
          sourceVersion: effectiveVersion,
          ...(partialReadError !== undefined ? { readError: partialReadError } : {}),
          ...(healPersistResult !== undefined ? { persistResult: healPersistResult } : {}),
        },
        primaryRaw: rawPrimary,
        backupRaw: nextBackupRaw,
        primaryReadOk: primaryRead.ok,
        backupReadOk: backupRead.ok,
      };
    }

    // 1b. Primary valid un-enveloped legacy v0 or future raw object (not a broken envelope)
    if (
      isPlainObject(parsedPrimary.value) &&
      !isEnvelopeShaped(parsedPrimary.value) &&
      hasRecognizedSaveFields(parsedPrimary.value)
    ) {
      const backupEnv = getBackupEnv();
      const detectedVersion = readPayloadVersion(parsedPrimary.value, 0);
      const migrated = inspectAndMigrateMetaSave(parsedPrimary.value);
      if (migrated.salvagedAnyField && !backupEnv.valid) {
        if (detectedVersion > META_SAVE_SCHEMA_VERSION) {
          let healPersistResult: MetaSaveResult | undefined;
          let nextBackupRaw: string | null = rawBackup;
          if (
            !readOnly &&
            partialReadError === undefined &&
            rawPrimary !== null &&
            rawBackup !== rawPrimary &&
            shouldMirrorFutureToBackup(
              {
                isFuture: true,
                version: detectedVersion,
                enveloped: false,
                isValidEnvelope: false,
              },
              inspectFutureSaveParsed(parsedBackup, backupEnv),
              false,
              rawPrimary,
              rawBackup,
              rawFutureArchive,
            )
          ) {
            const healRes = trySetItem(
              storage,
              META_SAVE_BACKUP_KEY,
              rawPrimary,
              'backup_write_failed',
            );
            if (healRes.ok) {
              nextBackupRaw = rawPrimary;
            } else {
              healPersistResult = {
                ok: false,
                error: healRes.error,
                primarySaved: true,
                backupSaved: false,
              };
            }
          }
          return {
            loadResult: {
              data: migrated.data,
              status: 'ok',
              sourceVersion: detectedVersion,
              ...(partialReadError !== undefined ? { readError: partialReadError } : {}),
              ...(healPersistResult !== undefined ? { persistResult: healPersistResult } : {}),
            },
            primaryRaw: rawPrimary,
            backupRaw: nextBackupRaw,
            primaryReadOk: primaryRead.ok,
            backupReadOk: backupRead.ok,
          };
        }
        const {
          persistResult,
          primaryRaw: nextPrimaryRaw,
          backupRaw: nextBackupRaw,
        } = persistLoadedSave(migrated.data);
        return {
          loadResult: {
            data: migrated.data,
            status: 'migrated',
            sourceVersion: detectedVersion,
            ...(partialReadError !== undefined ? { readError: partialReadError } : {}),
            ...(persistResult !== undefined ? { persistResult } : {}),
          },
          primaryRaw: nextPrimaryRaw,
          backupRaw: nextBackupRaw,
          primaryReadOk: primaryRead.ok,
          backupReadOk: backupRead.ok,
        };
      }
    }
  }

  // 2. Primary missing/corrupted/tampered -> try backup key
  if (parsedBackup.ok) {
    const backupEnv = getBackupEnv();
    if (backupEnv.valid && backupEnv.payload !== undefined) {
      const backupPayloadVersion = readPayloadVersion(backupEnv.payload, 0);
      const sourcePayloadVersion =
        backupEnv.version < META_SAVE_SCHEMA_VERSION
          ? readPayloadVersion(backupEnv.payload, backupEnv.version)
          : backupPayloadVersion;
      const effectiveVersion = Math.max(backupEnv.version, backupPayloadVersion);
      const isFutureEnvelope = effectiveVersion > META_SAVE_SCHEMA_VERSION;
      if (!isFutureEnvelope) {
        recordVerifiedCurrentSchemaRaw(rawBackup);
      }
      const restored = inspectAndMigrateMetaSave(
        backupEnv.payload,
        isFutureEnvelope ? effectiveVersion : backupEnv.version,
      );
      const backupSourceVersion = isFutureEnvelope
        ? effectiveVersion
        : Math.min(backupEnv.version, sourcePayloadVersion);
      let persistResult: MetaSaveResult | undefined;
      let nextPrimaryRaw: string | null = rawPrimary;
      let nextBackupRaw: string | null = rawBackup;
      if (isFutureEnvelope) {
        // Preserve future schema fields verbatim without downgrading .bak to v2
        if (!readOnly) {
          if (partialReadError !== undefined) {
            persistResult = {
              ok: false,
              error: partialReadError,
              primarySaved: false,
              backupSaved: true,
            };
          } else if (rawBackup !== null) {
            const restoreRes = trySetItem(
              storage,
              META_SAVE_KEY,
              rawBackup,
              'storage_write_failed',
            );
            if (restoreRes.ok) {
              persistResult = { ok: true, primarySaved: true, backupSaved: true };
              nextPrimaryRaw = rawBackup;
            } else {
              persistResult = {
                ok: false,
                error: restoreRes.error,
                primarySaved: false,
                backupSaved: true,
              };
            }
          } else {
            persistResult = {
              ok: false,
              error: 'storage_write_failed',
              primarySaved: false,
              backupSaved: true,
            };
          }
        }
      } else {
        const persisted = persistLoadedSave(restored.data);
        persistResult = persisted.persistResult;
        nextPrimaryRaw = persisted.primaryRaw;
        nextBackupRaw = persisted.backupRaw;
      }
      return {
        loadResult: {
          data: restored.data,
          status: 'recovered_from_backup',
          sourceVersion: backupSourceVersion,
          ...(partialReadError !== undefined ? { readError: partialReadError } : {}),
          ...(persistResult !== undefined ? { persistResult } : {}),
        },
        primaryRaw: nextPrimaryRaw,
        backupRaw: nextBackupRaw,
        primaryReadOk: primaryRead.ok,
        backupReadOk: backupRead.ok,
        ...(!primaryRead.ok ? { primaryReadFailed: true } : {}),
      };
    }
    if (
      isPlainObject(parsedBackup.value) &&
      !isEnvelopeShaped(parsedBackup.value) &&
      hasRecognizedSaveFields(parsedBackup.value)
    ) {
      const restored = inspectAndMigrateMetaSave(parsedBackup.value);
      if (restored.salvagedAnyField) {
        let persistResult: MetaSaveResult | undefined;
        let nextPrimaryRaw: string | null = rawPrimary;
        let nextBackupRaw: string | null = rawBackup;
        if (restored.sourceVersion > META_SAVE_SCHEMA_VERSION) {
          if (!readOnly) {
            if (partialReadError !== undefined) {
              persistResult = {
                ok: false,
                error: partialReadError,
                primarySaved: false,
                backupSaved: true,
              };
            } else if (rawBackup !== null) {
              const restoreRes = trySetItem(
                storage,
                META_SAVE_KEY,
                rawBackup,
                'storage_write_failed',
              );
              if (restoreRes.ok) {
                persistResult = { ok: true, primarySaved: true, backupSaved: true };
                nextPrimaryRaw = rawBackup;
              } else {
                persistResult = {
                  ok: false,
                  error: restoreRes.error,
                  primarySaved: false,
                  backupSaved: true,
                };
              }
            } else {
              persistResult = {
                ok: false,
                error: 'storage_write_failed',
                primarySaved: false,
                backupSaved: true,
              };
            }
          }
        } else {
          const persisted = persistLoadedSave(restored.data);
          persistResult = persisted.persistResult;
          nextPrimaryRaw = persisted.primaryRaw;
          nextBackupRaw = persisted.backupRaw;
        }
        return {
          loadResult: {
            data: restored.data,
            status: 'recovered_from_backup',
            sourceVersion: restored.sourceVersion,
            ...(partialReadError !== undefined ? { readError: partialReadError } : {}),
            ...(persistResult !== undefined ? { persistResult } : {}),
          },
          primaryRaw: nextPrimaryRaw,
          backupRaw: nextBackupRaw,
          primaryReadOk: primaryRead.ok,
          backupReadOk: backupRead.ok,
          ...(!primaryRead.ok ? { primaryReadFailed: true } : {}),
        };
      }
    }
  }

  // 3. Both primary & backup corrupted/tampered -> best-effort partial field recovery
  const salvaged = salvageCorruptedMetaSavePairParsed(parsedPrimary, parsedBackup);
  const repaired = salvaged.data;
  const sourceVersion = salvaged.sourceVersion;

  const {
    persistResult,
    primaryRaw: nextPrimaryRaw,
    backupRaw: nextBackupRaw,
  } = persistLoadedSave(repaired);
  return {
    loadResult: {
      data: repaired,
      status: 'repaired_corrupt',
      sourceVersion,
      ...(partialReadError !== undefined ? { readError: partialReadError } : {}),
      ...(persistResult !== undefined ? { persistResult } : {}),
    },
    primaryRaw: nextPrimaryRaw,
    backupRaw: nextBackupRaw,
    primaryReadOk: primaryRead.ok,
    backupReadOk: backupRead.ok,
    ...(!primaryRead.ok ? { primaryReadFailed: true } : {}),
  };
}

/**
 * Loads meta progression save data with checksum verification, backup failover,
 * v0/future schema migration, and partial-field corruption repair. Never throws.
 */
export function loadMetaSave(
  storage: StorageLike | null,
  options?: MetaLoadOptions,
): MetaLoadResult {
  return loadMetaSaveWithRaw(storage, options).loadResult;
}
