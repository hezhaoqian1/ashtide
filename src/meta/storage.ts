import type { TurretId } from '../data/types.ts';
import {
  META_BONUS_BY_ID,
  META_CARD_UNLOCKS,
  META_CARD_UNLOCK_BY_ID,
  STARTER_CARD_IDS,
  STARTER_TURRET_ID,
  STARTER_TURRET_IDS,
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

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const VALID_CARD_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,79}$/i;

const RECOGNIZED_SAVE_KEYS: ReadonlySet<string> = new Set([
  'schemaVersion',
  'version',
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

function readVersionNumber(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return Math.trunc(value);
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

/**
 * Deterministic canonical JSON serialization with recursively sorted object keys.
 * Guarantees stable checksums regardless of property insertion order.
 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const serialized = JSON.stringify(value);
    return serialized === undefined ? 'null' : serialized;
  }
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (let i = 0; i < value.length; i += 1) {
      parts.push(canonicalStringify(value[i]));
    }
    return `[${parts.join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const entries: string[] = [];
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i]!;
    const v = obj[k];
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') {
      continue;
    }
    entries.push(`${JSON.stringify(k)}:${canonicalStringify(v)}`);
  }
  return `{${entries.join(',')}}`;
}

/**
 * Computes a deterministic 32-bit FNV-1a hex checksum over canonical sorted JSON of `payload`.
 */
export function computeMetaChecksum(payload: unknown): string {
  const canonical = canonicalStringify(payload);
  let h = FNV_OFFSET_BASIS;
  for (let i = 0; i < canonical.length; i += 1) {
    const code = canonical.charCodeAt(i);
    h = Math.imul(h ^ (code & 0xff), FNV_PRIME) >>> 0;
    if (code > 0xff) {
      h = Math.imul(h ^ ((code >>> 8) & 0xff), FNV_PRIME) >>> 0;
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
    };
  }

  let src: Record<string, unknown> = raw;
  let sourceVersion = 0;

  if (
    hasOwn(raw, 'payload') &&
    isPlainObject(raw.payload) &&
    (hasOwn(raw, 'v') || hasOwn(raw, 'checksum'))
  ) {
    src = raw.payload;
    const rawV = hasOwn(raw, 'v') ? raw.v : undefined;
    const srcV = hasOwn(src, 'schemaVersion')
      ? src.schemaVersion
      : hasOwn(src, 'version')
        ? src.version
        : undefined;
    sourceVersion = readVersionNumber(
      rawV,
      readVersionNumber(envelopeVersion, readVersionNumber(srcV, 0)),
    );
  } else {
    const srcV = hasOwn(src, 'schemaVersion')
      ? src.schemaVersion
      : hasOwn(src, 'version')
        ? src.version
        : undefined;
    sourceVersion = readVersionNumber(envelopeVersion, readVersionNumber(srcV, 0));
  }

  let salvagedAnyField = false;

  const rawAshField = hasOwn(src, 'ash')
    ? src.ash
    : hasOwn(src, 'currency')
      ? src.currency
      : hasOwn(src, 'ashBalance')
        ? src.ashBalance
        : undefined;
  const ashParsed = readNonNegativeInt(rawAshField, 0);
  if (ashParsed.valid) {
    salvagedAnyField = true;
  }

  const rawTotalAshField = hasOwn(src, 'totalAshEarned')
    ? src.totalAshEarned
    : hasOwn(src, 'lifetimeAsh')
      ? src.lifetimeAsh
      : undefined;
  const totalAshParsed = readNonNegativeInt(rawTotalAshField, ashParsed.value);
  if (totalAshParsed.valid) {
    salvagedAnyField = true;
  }
  const totalAshEarned = Math.max(ashParsed.value, totalAshParsed.value);

  const unlockedTurretSet = new Set<TurretId>(STARTER_TURRET_IDS);
  const rawTurrets = hasOwn(src, 'unlockedTurretIds')
    ? src.unlockedTurretIds
    : hasOwn(src, 'unlockedTurrets')
      ? src.unlockedTurrets
      : undefined;
  if (Array.isArray(rawTurrets)) {
    let anyValidTurret = false;
    for (let i = 0; i < rawTurrets.length; i += 1) {
      const candidate = rawTurrets[i];
      if (isValidTurretId(candidate)) {
        unlockedTurretSet.add(candidate);
        anyValidTurret = true;
      }
    }
    if (anyValidTurret) {
      salvagedAnyField = true;
    }
  }
  const unlockedTurretIds: TurretId[] = Array.from(unlockedTurretSet);

  const rawSelectedTurret = hasOwn(src, 'selectedTurretId')
    ? src.selectedTurretId
    : hasOwn(src, 'selectedTurret')
      ? src.selectedTurret
      : undefined;
  let selectedTurretId: TurretId = STARTER_TURRET_ID;
  if (isValidTurretId(rawSelectedTurret) && unlockedTurretSet.has(rawSelectedTurret)) {
    selectedTurretId = rawSelectedTurret;
    salvagedAnyField = true;
  }

  const knownCardSet = new Set<string>(STARTER_CARD_IDS);
  const extraCardSet = new Set<string>();
  const rawCards = hasOwn(src, 'unlockedCardIds')
    ? src.unlockedCardIds
    : hasOwn(src, 'unlockedCards')
      ? src.unlockedCards
      : undefined;
  if (Array.isArray(rawCards)) {
    let anyValidCard = false;
    for (let i = 0; i < rawCards.length; i += 1) {
      const candidate = rawCards[i];
      if (typeof candidate === 'string') {
        const trimmed = candidate.trim();
        if (VALID_CARD_ID_PATTERN.test(trimmed)) {
          anyValidCard = true;
          if (Object.prototype.hasOwnProperty.call(META_CARD_UNLOCK_BY_ID, trimmed)) {
            knownCardSet.add(trimmed);
          } else if (extraCardSet.size < MAX_UNLOCKED_CARDS) {
            extraCardSet.add(trimmed);
          }
          if (
            knownCardSet.size >= META_CARD_UNLOCKS.length &&
            extraCardSet.size >= MAX_UNLOCKED_CARDS
          ) {
            break;
          }
        }
      }
    }
    if (anyValidCard) {
      salvagedAnyField = true;
    }
  }
  const unlockedCardIds: string[] = Array.from(knownCardSet);
  if (unlockedCardIds.length > MAX_UNLOCKED_CARDS) {
    unlockedCardIds.length = MAX_UNLOCKED_CARDS;
  } else {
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
  const rawBonuses = hasOwn(src, 'bonusLevels')
    ? src.bonusLevels
    : hasOwn(src, 'bonuses')
      ? src.bonuses
      : undefined;
  if (isPlainObject(rawBonuses)) {
    for (let i = 0; i < META_BONUS_IDS.length; i += 1) {
      const bonusId: MetaBonusId = META_BONUS_IDS[i]!;
      const maxLevel = META_BONUS_BY_ID[bonusId].maxLevel;
      const rawLevel = hasOwn(rawBonuses, bonusId) ? rawBonuses[bonusId] : undefined;
      const parsed = readNonNegativeInt(rawLevel, 0, maxLevel);
      bonusLevels[bonusId] = parsed.value;
      if (parsed.valid) {
        salvagedAnyField = true;
      }
    }
  }

  const rawStats = hasOwn(src, 'stats') && isPlainObject(src.stats) ? src.stats : src;
  const runsParsed = readNonNegativeInt(
    hasOwn(rawStats, 'runsCompleted') ? rawStats.runsCompleted : undefined,
    0,
  );
  const victoriesParsed = readNonNegativeInt(
    hasOwn(rawStats, 'victories') ? rawStats.victories : undefined,
    0,
  );
  const bestTideParsed = readNonNegativeInt(
    hasOwn(rawStats, 'bestTide') ? rawStats.bestTide : undefined,
    0,
    MAX_BEST_TIDE,
  );
  const totalKillsParsed = readNonNegativeInt(
    hasOwn(rawStats, 'totalKills') ? rawStats.totalKills : undefined,
    0,
  );
  if (
    runsParsed.valid ||
    victoriesParsed.valid ||
    bestTideParsed.valid ||
    totalKillsParsed.valid
  ) {
    salvagedAnyField = true;
  }

  const victories = victoriesParsed.value;
  const runsCompleted = Math.max(runsParsed.value, victories);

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
    unlockedCardIds.length > STARTER_CARD_IDS.length ||
    hasBonusProgress;

  let onboarding: MetaOnboardingState | null = null;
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
    const completedParsed = readBoolean(
      hasOwn(rawOnboarding, 'completed') ? rawOnboarding.completed : undefined,
    );
    if (
      aimedParsed.valid ||
      shiftedParsed.valid ||
      pickedParsed.valid ||
      completedParsed.valid
    ) {
      salvagedAnyField = true;
      const aimed = aimedParsed.value;
      const shiftedThrottle = shiftedParsed.value;
      const pickedCard = pickedParsed.value;
      const completed = completedParsed.value || (aimed && shiftedThrottle && pickedCard);
      onboarding = {
        completed,
        aimed,
        shiftedThrottle,
        pickedCard,
      };
    }
  }

  if (onboarding === null) {
    if (hasOwn(src, 'tutorialCompleted') && typeof src.tutorialCompleted === 'boolean') {
      salvagedAnyField = true;
      const done = src.tutorialCompleted;
      onboarding = {
        completed: done,
        aimed: done,
        shiftedThrottle: done,
        pickedCard: done,
      };
    } else {
      onboarding = hasProgress
        ? { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true }
        : { completed: false, aimed: false, shiftedThrottle: false, pickedCard: false };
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
  };
}

/**
 * Migrates and sanitizes any raw parsed meta save payload (v0 legacy un-enveloped objects,
 * v1/v2 envelopes/payloads, future schema versions, or partially corrupted objects) into a
 * guaranteed-valid `MetaSaveData`. Never throws.
 */
export function migrateAndSanitizeMetaSave(raw: unknown): MetaSaveData {
  return inspectAndMigrateMetaSave(raw).data;
}

export function createMetaSaveEnvelope(data: MetaSaveData): MetaSaveEnvelope {
  const sanitized = migrateAndSanitizeMetaSave(data);
  return {
    v: META_SAVE_SCHEMA_VERSION,
    checksum: computeMetaChecksum(sanitized),
    payload: sanitized,
  };
}

interface VerifiedEnvelope {
  readonly valid: boolean;
  readonly version: number;
  readonly payload?: Record<string, unknown>;
}

function verifyMetaEnvelope(parsed: unknown): VerifiedEnvelope {
  if (!isPlainObject(parsed)) {
    return { valid: false, version: 0 };
  }
  if (
    typeof parsed.v !== 'number' ||
    !Number.isInteger(parsed.v) ||
    parsed.v < 1 ||
    typeof parsed.checksum !== 'string' ||
    !isPlainObject(parsed.payload)
  ) {
    return { valid: false, version: 0 };
  }
  const expectedChecksum = computeMetaChecksum(parsed.payload);
  if (parsed.checksum !== expectedChecksum) {
    return { valid: false, version: parsed.v };
  }
  return {
    valid: true,
    version: parsed.v,
    payload: parsed.payload,
  };
}

function isEnvelopeShaped(parsed: unknown): boolean {
  if (!isPlainObject(parsed)) {
    return false;
  }
  return hasOwn(parsed, 'v') || hasOwn(parsed, 'checksum') || hasOwn(parsed, 'payload');
}

function safeParseJson(raw: string | null): { readonly ok: boolean; readonly value: unknown } {
  if (raw === null || raw.trim().length === 0) {
    return { ok: false, value: null };
  }
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, value: null };
  }
}

function safeGetItem(storage: StorageLike | null, key: string): string | null {
  if (storage === null) {
    return null;
  }
  try {
    const value = storage.getItem(key);
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

function safeSetItem(storage: StorageLike | null, key: string, value: string): void {
  if (storage === null) {
    return;
  }
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore storage write errors when restoring/healing save mirror
  }
}

interface FutureSaveInfo {
  readonly isFuture: boolean;
  readonly version: number;
  readonly enveloped: boolean;
}

const NOT_FUTURE_SAVE: FutureSaveInfo = {
  isFuture: false,
  version: 0,
  enveloped: false,
};

function inspectFutureSaveRaw(raw: string | null): FutureSaveInfo {
  const parsed = safeParseJson(raw);
  if (!parsed.ok) {
    return NOT_FUTURE_SAVE;
  }
  const env = verifyMetaEnvelope(parsed.value);
  if (env.valid && env.version > META_SAVE_SCHEMA_VERSION) {
    return { isFuture: true, version: env.version, enveloped: true };
  }
  if (
    isPlainObject(parsed.value) &&
    !isEnvelopeShaped(parsed.value) &&
    hasRecognizedSaveFields(parsed.value)
  ) {
    const rawVersion = hasOwn(parsed.value, 'schemaVersion')
      ? parsed.value.schemaVersion
      : hasOwn(parsed.value, 'version')
        ? parsed.value.version
        : undefined;
    const version = readVersionNumber(rawVersion, 0);
    if (
      version > META_SAVE_SCHEMA_VERSION &&
      inspectAndMigrateMetaSave(parsed.value).salvagedAnyField
    ) {
      return { isFuture: true, version, enveloped: false };
    }
  }
  return NOT_FUTURE_SAVE;
}

function shouldMirrorFutureToBackup(
  primary: FutureSaveInfo,
  backup: FutureSaveInfo,
): boolean {
  if (!primary.isFuture) {
    return false;
  }
  if (!backup.isFuture) {
    return true;
  }
  if (primary.version !== backup.version) {
    return primary.version > backup.version;
  }
  return primary.enveloped || !backup.enveloped;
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

/**
 * Persists a sanitized checksummed envelope to primary (`ashtide.meta.save`)
 * and backup mirror (`ashtide.meta.save.bak`). Never throws even under `QuotaExceededError`.
 */
export function saveMetaSave(
  storage: StorageLike | null,
  data: MetaSaveData,
): MetaSaveResult {
  if (storage === null) {
    return { ok: false, error: 'no_storage' };
  }
  const encoded = JSON.stringify(createMetaSaveEnvelope(data));
  const rawPrimary = safeGetItem(storage, META_SAVE_KEY);
  const rawBackup = safeGetItem(storage, META_SAVE_BACKUP_KEY);
  const primaryFuture = inspectFutureSaveRaw(rawPrimary);
  const backupFuture = inspectFutureSaveRaw(rawBackup);

  if (primaryFuture.isFuture || backupFuture.isFuture) {
    if (
      rawPrimary !== null &&
      rawBackup !== rawPrimary &&
      shouldMirrorFutureToBackup(primaryFuture, backupFuture)
    ) {
      try {
        storage.setItem(META_SAVE_BACKUP_KEY, rawPrimary);
      } catch (err) {
        return {
          ok: false,
          error: readStorageError(err, 'backup_write_failed'),
        };
      }
    }
    try {
      storage.setItem(META_SAVE_KEY, encoded);
    } catch (err) {
      return {
        ok: false,
        error: readStorageError(err, 'storage_write_failed'),
      };
    }
    return { ok: true };
  }

  try {
    storage.setItem(META_SAVE_KEY, encoded);
  } catch (err) {
    return {
      ok: false,
      error: readStorageError(err, 'storage_write_failed'),
    };
  }
  try {
    storage.setItem(META_SAVE_BACKUP_KEY, encoded);
  } catch (err) {
    return {
      ok: false,
      error: readStorageError(err, 'backup_write_failed'),
    };
  }
  return { ok: true };
}

/**
 * Loads meta progression save data with checksum verification, backup failover,
 * v0/future schema migration, and partial-field corruption repair. Never throws.
 */
export function loadMetaSave(storage: StorageLike | null): MetaLoadResult {
  const rawPrimary = safeGetItem(storage, META_SAVE_KEY);
  const rawBackup = safeGetItem(storage, META_SAVE_BACKUP_KEY);

  if (rawPrimary === null && rawBackup === null) {
    return {
      data: createDefaultMetaSaveData(),
      status: 'fresh',
    };
  }

  const parsedPrimary = safeParseJson(rawPrimary);
  const parsedBackup = safeParseJson(rawBackup);

  // 1. Primary valid JSON + valid checksum envelope
  if (parsedPrimary.ok) {
    const primaryEnv = verifyMetaEnvelope(parsedPrimary.value);
    if (primaryEnv.valid && primaryEnv.payload !== undefined) {
      const migrated = inspectAndMigrateMetaSave(primaryEnv.payload, primaryEnv.version);
      if (primaryEnv.version < META_SAVE_SCHEMA_VERSION) {
        saveMetaSave(storage, migrated.data);
        return {
          data: migrated.data,
          status: 'migrated',
          sourceVersion: primaryEnv.version,
        };
      }
      if (rawPrimary !== null && rawBackup !== rawPrimary) {
        const backupFuture = inspectFutureSaveRaw(rawBackup);
        if (primaryEnv.version > META_SAVE_SCHEMA_VERSION) {
          if (
            shouldMirrorFutureToBackup(
              { isFuture: true, version: primaryEnv.version, enveloped: true },
              backupFuture,
            )
          ) {
            safeSetItem(storage, META_SAVE_BACKUP_KEY, rawPrimary);
          }
        } else if (!backupFuture.isFuture) {
          safeSetItem(storage, META_SAVE_BACKUP_KEY, rawPrimary);
        }
      }
      return {
        data: migrated.data,
        status: 'ok',
        sourceVersion: primaryEnv.version,
      };
    }

    // 1b. Primary valid un-enveloped legacy v0 or future raw object (not a broken envelope)
    if (
      isPlainObject(parsedPrimary.value) &&
      !isEnvelopeShaped(parsedPrimary.value) &&
      hasRecognizedSaveFields(parsedPrimary.value)
    ) {
      const backupEnv = parsedBackup.ok ? verifyMetaEnvelope(parsedBackup.value) : null;
      const rawPrimaryVersion = hasOwn(parsedPrimary.value, 'schemaVersion')
        ? parsedPrimary.value.schemaVersion
        : hasOwn(parsedPrimary.value, 'version')
          ? parsedPrimary.value.version
          : undefined;
      const detectedVersion = readVersionNumber(rawPrimaryVersion, 0);
      const migrated = inspectAndMigrateMetaSave(parsedPrimary.value);
      if (
        migrated.salvagedAnyField &&
        (backupEnv === null || !backupEnv.valid || detectedVersion > META_SAVE_SCHEMA_VERSION)
      ) {
        if (detectedVersion > META_SAVE_SCHEMA_VERSION) {
          if (
            rawPrimary !== null &&
            rawBackup !== rawPrimary &&
            shouldMirrorFutureToBackup(
              { isFuture: true, version: detectedVersion, enveloped: false },
              inspectFutureSaveRaw(rawBackup),
            )
          ) {
            safeSetItem(storage, META_SAVE_BACKUP_KEY, rawPrimary);
          }
          return {
            data: migrated.data,
            status: 'ok',
            sourceVersion: detectedVersion,
          };
        }
        saveMetaSave(storage, migrated.data);
        return {
          data: migrated.data,
          status: 'migrated',
          sourceVersion: detectedVersion,
        };
      }
    }
  }

  // 2. Primary missing/corrupted/tampered -> try backup key
  if (parsedBackup.ok) {
    const backupEnv = verifyMetaEnvelope(parsedBackup.value);
    if (backupEnv.valid && backupEnv.payload !== undefined) {
      const restored = inspectAndMigrateMetaSave(backupEnv.payload, backupEnv.version);
      if (backupEnv.version > META_SAVE_SCHEMA_VERSION) {
        // Preserve future schema fields verbatim without downgrading .bak to v2
        if (rawBackup !== null) {
          safeSetItem(storage, META_SAVE_KEY, rawBackup);
        }
      } else {
        saveMetaSave(storage, restored.data);
      }
      return {
        data: restored.data,
        status: 'recovered_from_backup',
        sourceVersion: backupEnv.version,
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
          if (rawBackup !== null) {
            safeSetItem(storage, META_SAVE_KEY, rawBackup);
          }
        } else {
          saveMetaSave(storage, restored.data);
        }
        return {
          data: restored.data,
          status: 'recovered_from_backup',
          sourceVersion: restored.sourceVersion,
        };
      }
    }
  }

  // 3. Both primary & backup corrupted/tampered -> best-effort partial field recovery
  let repaired = createDefaultMetaSaveData();
  let sourceVersion = 0;

  if (parsedPrimary.ok && isPlainObject(parsedPrimary.value)) {
    const candidate = inspectAndMigrateMetaSave(parsedPrimary.value);
    if (candidate.salvagedAnyField) {
      repaired = candidate.data;
      sourceVersion = candidate.sourceVersion;
    } else if (parsedBackup.ok && isPlainObject(parsedBackup.value)) {
      const backupCandidate = inspectAndMigrateMetaSave(parsedBackup.value);
      if (backupCandidate.salvagedAnyField) {
        repaired = backupCandidate.data;
        sourceVersion = backupCandidate.sourceVersion;
      }
    }
  } else if (parsedBackup.ok && isPlainObject(parsedBackup.value)) {
    const backupCandidate = inspectAndMigrateMetaSave(parsedBackup.value);
    if (backupCandidate.salvagedAnyField) {
      repaired = backupCandidate.data;
      sourceVersion = backupCandidate.sourceVersion;
    }
  }

  saveMetaSave(storage, repaired);
  return {
    data: repaired,
    status: 'repaired_corrupt',
    sourceVersion,
  };
}
