import { DEFAULT_MUSIC_VOLUME } from './musicEngine.ts';

export const AUDIO_PREFS_STORAGE_KEY = 'ashtide_audio_prefs_v1';
export const AUDIO_PREFS_SCHEMA_VERSION = 1;
export const MUSIC_VOLUME_PRESET_STEPS = [0, 0.18, 0.36, 0.56, 0.78, 1.0] as const;

export interface AudioPreferences {
  readonly muted: boolean;
  readonly musicEnabled: boolean;
  readonly musicVolume: number;
  readonly spatialPanEnabled: boolean;
}

export interface AudioStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export type AudioPrefsToastKind = 'master_mute' | 'music_mute' | 'music_volume' | 'spatial_pan';

export const DEFAULT_AUDIO_PREFERENCES: AudioPreferences = Object.freeze({
  muted: false,
  musicEnabled: true,
  musicVolume: DEFAULT_MUSIC_VOLUME,
  spatialPanEnabled: true,
});

interface StoredAudioPreferencesV1 {
  readonly version: number;
  readonly muted: boolean;
  readonly musicEnabled: boolean;
  readonly musicVolume: number;
  readonly spatialPanEnabled: boolean;
}

const VOLUME_STEP_EPSILON = 0.015;

function clampUnitVolume(value: number): number {
  if (value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function createDefaultPreferencesCopy(): AudioPreferences {
  return {
    muted: DEFAULT_AUDIO_PREFERENCES.muted,
    musicEnabled: DEFAULT_AUDIO_PREFERENCES.musicEnabled,
    musicVolume: DEFAULT_AUDIO_PREFERENCES.musicVolume,
    spatialPanEnabled: DEFAULT_AUDIO_PREFERENCES.spatialPanEnabled,
  };
}

function readOwnProperty(record: Record<string, unknown>, key: string): unknown {
  try {
    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      return undefined;
    }
    return record[key];
  } catch {
    return undefined;
  }
}

function resolveFallbackPreferences(fallback?: AudioPreferences): AudioPreferences {
  if (
    fallback === undefined ||
    fallback === null ||
    typeof fallback !== 'object' ||
    Array.isArray(fallback)
  ) {
    return createDefaultPreferencesCopy();
  }
  const record = fallback as unknown as Record<string, unknown>;
  const rawMuted = readOwnProperty(record, 'muted');
  const rawMusicEnabled = readOwnProperty(record, 'musicEnabled');
  const rawMusicVolume = readOwnProperty(record, 'musicVolume');
  const rawSpatialPanEnabled = readOwnProperty(record, 'spatialPanEnabled');
  return {
    muted: typeof rawMuted === 'boolean' ? rawMuted : DEFAULT_AUDIO_PREFERENCES.muted,
    musicEnabled:
      typeof rawMusicEnabled === 'boolean'
        ? rawMusicEnabled
        : DEFAULT_AUDIO_PREFERENCES.musicEnabled,
    musicVolume:
      typeof rawMusicVolume === 'number' && Number.isFinite(rawMusicVolume)
        ? clampUnitVolume(rawMusicVolume)
        : DEFAULT_AUDIO_PREFERENCES.musicVolume,
    spatialPanEnabled:
      typeof rawSpatialPanEnabled === 'boolean'
        ? rawSpatialPanEnabled
        : DEFAULT_AUDIO_PREFERENCES.spatialPanEnabled,
  };
}

/**
 * Safely returns browser localStorage as an AudioStorageLike, or null in Node/SSR
 * or restricted browser environments where accessing localStorage throws.
 */
export function getBrowserAudioStorage(): AudioStorageLike | null {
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
    // Avoid touching Node 25+/26 experimental globalThis.localStorage stub outside a browser
    const proc = host['process'] as { readonly versions?: { readonly node?: unknown } } | undefined;
    if (win === (globalThis as unknown) && typeof proc?.versions?.node === 'string') {
      return null;
    }
    const candidate = winObj['localStorage'];
    if (
      candidate !== null &&
      typeof candidate === 'object' &&
      typeof (candidate as AudioStorageLike).getItem === 'function' &&
      typeof (candidate as AudioStorageLike).setItem === 'function'
    ) {
      return candidate as AudioStorageLike;
    }
    return null;
  } catch {
    return null;
  }
}

export function normalizeAudioPreferences(
  raw: unknown,
  fallback?: AudioPreferences,
): AudioPreferences {
  const base = resolveFallbackPreferences(fallback);
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }
  const record = raw as Record<string, unknown>;
  const rawMuted = readOwnProperty(record, 'muted');
  const rawMusicEnabled = readOwnProperty(record, 'musicEnabled');
  const rawMusicVolume = readOwnProperty(record, 'musicVolume');
  const rawSpatialPanEnabled = readOwnProperty(record, 'spatialPanEnabled');
  return {
    muted: typeof rawMuted === 'boolean' ? rawMuted : base.muted,
    musicEnabled: typeof rawMusicEnabled === 'boolean' ? rawMusicEnabled : base.musicEnabled,
    musicVolume:
      typeof rawMusicVolume === 'number' && Number.isFinite(rawMusicVolume)
        ? clampUnitVolume(rawMusicVolume)
        : base.musicVolume,
    spatialPanEnabled:
      typeof rawSpatialPanEnabled === 'boolean' ? rawSpatialPanEnabled : base.spatialPanEnabled,
  };
}

export function loadAudioPreferences(
  storage?: AudioStorageLike | null,
  fallback?: AudioPreferences,
): AudioPreferences {
  const base = resolveFallbackPreferences(fallback);
  const resolvedStorage = storage === undefined ? getBrowserAudioStorage() : storage;
  if (resolvedStorage === null) {
    return base;
  }
  try {
    if (typeof resolvedStorage.getItem !== 'function') {
      return base;
    }
    const rawText = resolvedStorage.getItem(AUDIO_PREFS_STORAGE_KEY);
    if (typeof rawText !== 'string' || rawText.trim().length === 0) {
      return base;
    }
    const parsed: unknown = JSON.parse(rawText);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return base;
    }
    const storedVersion = readOwnProperty(parsed as Record<string, unknown>, 'version');
    if (storedVersion !== AUDIO_PREFS_SCHEMA_VERSION) {
      return base;
    }
    return normalizeAudioPreferences(parsed, base);
  } catch {
    return base;
  }
}

export function saveAudioPreferences(
  prefs: AudioPreferences,
  storage?: AudioStorageLike | null,
): boolean {
  const resolvedStorage = storage === undefined ? getBrowserAudioStorage() : storage;
  if (resolvedStorage === null) {
    return false;
  }
  try {
    if (typeof resolvedStorage.setItem !== 'function') {
      return false;
    }
    const normalized = normalizeAudioPreferences(prefs, DEFAULT_AUDIO_PREFERENCES);
    const payload: StoredAudioPreferencesV1 = {
      version: AUDIO_PREFS_SCHEMA_VERSION,
      muted: normalized.muted,
      musicEnabled: normalized.musicEnabled,
      musicVolume: normalized.musicVolume,
      spatialPanEnabled: normalized.spatialPanEnabled,
    };
    resolvedStorage.setItem(AUDIO_PREFS_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function stepMusicVolume(currentVolume: number, direction: -1 | 1): number {
  const volume =
    typeof currentVolume === 'number' && Number.isFinite(currentVolume)
      ? clampUnitVolume(currentVolume)
      : DEFAULT_MUSIC_VOLUME;

  if (direction > 0) {
    for (let i = 0; i < MUSIC_VOLUME_PRESET_STEPS.length; i += 1) {
      const step = MUSIC_VOLUME_PRESET_STEPS[i];
      if (step !== undefined && step > volume + VOLUME_STEP_EPSILON) {
        return step;
      }
    }
    return MUSIC_VOLUME_PRESET_STEPS[MUSIC_VOLUME_PRESET_STEPS.length - 1] ?? 1;
  }

  if (direction < 0) {
    for (let i = MUSIC_VOLUME_PRESET_STEPS.length - 1; i >= 0; i -= 1) {
      const step = MUSIC_VOLUME_PRESET_STEPS[i];
      if (step !== undefined && step < volume - VOLUME_STEP_EPSILON) {
        return step;
      }
    }
    return MUSIC_VOLUME_PRESET_STEPS[0];
  }

  return volume;
}

export function formatAudioPrefsToast(
  kind: AudioPrefsToastKind,
  prefs: AudioPreferences,
): string {
  const normalized = normalizeAudioPreferences(prefs, DEFAULT_AUDIO_PREFERENCES);
  const volumePercent =
    normalized.musicVolume > 0 ? Math.max(1, Math.round(normalized.musicVolume * 100)) : 0;
  switch (kind) {
    case 'master_mute':
      return normalized.muted ? '音效 静音' : '音效 开启';
    case 'music_mute':
      return !normalized.musicEnabled || normalized.musicVolume <= 0
        ? '音乐 静音'
        : '音乐 开启 · ' + String(volumePercent) + '%';
    case 'music_volume':
      if (normalized.musicVolume <= 0) {
        return '音乐音量 0%（静音）';
      }
      return normalized.musicEnabled
        ? '音乐音量 ' + String(volumePercent) + '%'
        : '音乐音量 ' + String(volumePercent) + '%（静音）';
    case 'spatial_pan':
      return normalized.spatialPanEnabled ? '空间声像 开启' : '空间声像 关闭';
    default:
      return '';
  }
}
