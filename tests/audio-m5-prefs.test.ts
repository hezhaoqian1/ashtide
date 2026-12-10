import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AUDIO_PREFS_SCHEMA_VERSION,
  AUDIO_PREFS_STORAGE_KEY,
  DEFAULT_AUDIO_PREFERENCES,
  DEFAULT_AUDIO_SETTINGS,
  DEFAULT_MUSIC_VOLUME,
  MUSIC_VOLUME_PRESET_STEPS,
  formatAudioPrefsToast,
  getBrowserAudioStorage,
  loadAudioPreferences,
  normalizeAudioPreferences,
  saveAudioPreferences,
  stepMusicVolume,
  type AudioPreferences,
  type AudioPrefsToastKind,
  type AudioStorageLike,
} from '../src/audio/index.ts';

function createMemoryStorage(initial?: Record<string, string>): {
  readonly storage: AudioStorageLike;
  readonly entries: Map<string, string>;
  readonly getCalls: string[];
  readonly setCalls: Array<{ readonly key: string; readonly value: string }>;
} {
  const entries = new Map<string, string>(initial ? Object.entries(initial) : []);
  const getCalls: string[] = [];
  const setCalls: Array<{ readonly key: string; readonly value: string }> = [];
  const storage: AudioStorageLike = {
    getItem(key: string): string | null {
      getCalls.push(key);
      return entries.has(key) ? (entries.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      setCalls.push({ key, value });
      entries.set(key, value);
    },
  };
  return { storage, entries, getCalls, setCalls };
}

describe('M5.2-A Audio Mix Preferences Persistence & Volume Stepping', () => {
  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');

  afterEach(() => {
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, 'window', originalWindowDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  });

  describe('constants & defaults', () => {
    it('exports expected storage key, schema version, preset steps, and defaults', () => {
      expect(AUDIO_PREFS_STORAGE_KEY).toBe('ashtide_audio_prefs_v1');
      expect(AUDIO_PREFS_SCHEMA_VERSION).toBe(1);
      expect(MUSIC_VOLUME_PRESET_STEPS).toEqual([0, 0.18, 0.36, 0.56, 0.78, 1.0]);
      expect(DEFAULT_AUDIO_PREFERENCES).toEqual({
        muted: false,
        musicEnabled: true,
        musicVolume: DEFAULT_MUSIC_VOLUME,
        spatialPanEnabled: true,
      });
      expect(MUSIC_VOLUME_PRESET_STEPS).toContain(DEFAULT_MUSIC_VOLUME);
      for (let i = 1; i < MUSIC_VOLUME_PRESET_STEPS.length; i += 1) {
        expect(MUSIC_VOLUME_PRESET_STEPS[i]!).toBeGreaterThan(MUSIC_VOLUME_PRESET_STEPS[i - 1]!);
      }
      // Guardrail: DEFAULT_AUDIO_SETTINGS in types.ts remains untouched
      expect(Object.keys(DEFAULT_AUDIO_SETTINGS).sort()).toEqual(['masterVolume', 'muted']);
    });
  });

  describe('normalizeAudioPreferences', () => {
    it('accepts valid complete objects without mutating inputs', () => {
      const input = Object.freeze({
        muted: true,
        musicEnabled: false,
        musicVolume: 0.78,
        spatialPanEnabled: false,
      });
      const result = normalizeAudioPreferences(input);
      expect(result).toEqual({
        muted: true,
        musicEnabled: false,
        musicVolume: 0.78,
        spatialPanEnabled: false,
      });
      expect(result).not.toBe(input);
    });

    it('fills partial objects from default or custom fallback without mutating fallback', () => {
      const customFallback: AudioPreferences = Object.freeze({
        muted: true,
        musicEnabled: false,
        musicVolume: 0.56,
        spatialPanEnabled: false,
      });

      expect(normalizeAudioPreferences({ muted: true })).toEqual({
        muted: true,
        musicEnabled: true,
        musicVolume: DEFAULT_MUSIC_VOLUME,
        spatialPanEnabled: true,
      });

      expect(normalizeAudioPreferences({ musicVolume: 0.18 }, customFallback)).toEqual({
        muted: true,
        musicEnabled: false,
        musicVolume: 0.18,
        spatialPanEnabled: false,
      });

      // Even a malformed fallback is sanitized before use
      const badFallback = {
        muted: 'yes',
        musicEnabled: 0,
        musicVolume: Number.NaN,
        spatialPanEnabled: null,
      } as unknown as AudioPreferences;
      expect(normalizeAudioPreferences({}, badFallback)).toEqual(DEFAULT_AUDIO_PREFERENCES);

      // Array fallback with attached properties must be rejected symmetrically with raw arrays
      const arrayFallback = Object.assign([], {
        muted: true,
        musicEnabled: false,
        musicVolume: 0.78,
        spatialPanEnabled: false,
      }) as unknown as AudioPreferences;
      expect(normalizeAudioPreferences({}, arrayFallback)).toEqual(DEFAULT_AUDIO_PREFERENCES);
    });

    it('clamps finite out-of-range musicVolume into [0, 1] and rejects non-finite values', () => {
      expect(normalizeAudioPreferences({ musicVolume: -0.4 }).musicVolume).toBe(0);
      expect(Object.is(normalizeAudioPreferences({ musicVolume: -0 }).musicVolume, 0)).toBe(true);
      expect(normalizeAudioPreferences({ musicVolume: 0 }).musicVolume).toBe(0);
      expect(normalizeAudioPreferences({ musicVolume: 1 }).musicVolume).toBe(1);
      expect(normalizeAudioPreferences({ musicVolume: 2.5 }).musicVolume).toBe(1);

      const fallback: AudioPreferences = {
        muted: false,
        musicEnabled: true,
        musicVolume: 0.56,
        spatialPanEnabled: true,
      };
      expect(normalizeAudioPreferences({ musicVolume: Number.NaN }, fallback).musicVolume).toBe(
        0.56,
      );
      expect(
        normalizeAudioPreferences({ musicVolume: Number.POSITIVE_INFINITY }, fallback).musicVolume,
      ).toBe(0.56);
      expect(
        normalizeAudioPreferences({ musicVolume: Number.NEGATIVE_INFINITY }, fallback).musicVolume,
      ).toBe(0.56);
    });

    it('strictly rejects non-boolean and non-number field values without coercion', () => {
      const coercedAttempt = {
        muted: 'true',
        musicEnabled: 0,
        musicVolume: '0.8',
        spatialPanEnabled: 1,
      };
      expect(normalizeAudioPreferences(coercedAttempt)).toEqual(DEFAULT_AUDIO_PREFERENCES);

      const nullFields = {
        muted: null,
        musicEnabled: undefined,
        musicVolume: true,
        spatialPanEnabled: {},
      };
      expect(normalizeAudioPreferences(nullFields)).toEqual(DEFAULT_AUDIO_PREFERENCES);
    });

    it('handles null, undefined, arrays, and primitive inputs cleanly', () => {
      const invalidRoots: readonly unknown[] = [
        null,
        undefined,
        [],
        [true, false, 0.5, false],
        'muted',
        123,
        true,
        false,
        Symbol('prefs'),
      ];
      for (const root of invalidRoots) {
        const res = normalizeAudioPreferences(root);
        expect(res).toEqual(DEFAULT_AUDIO_PREFERENCES);
        expect(res).not.toBe(DEFAULT_AUDIO_PREFERENCES);
      }
    });

    it('ignores prototype-polluted JSON keys and inherited properties', () => {
      const parsed: unknown = JSON.parse(
        '{"__proto__":{"polluted":true,"muted":true},"constructor":{"prototype":{"spatialPanEnabled":false}},"muted":true,"musicVolume":0.78,"extraField":"ignored"}',
      );
      const result = normalizeAudioPreferences(parsed);
      expect(result).toEqual({
        muted: true,
        musicEnabled: true,
        musicVolume: 0.78,
        spatialPanEnabled: true,
      });
      expect(Object.keys(result).sort()).toEqual([
        'musicEnabled',
        'musicVolume',
        'muted',
        'spatialPanEnabled',
      ]);
      expect('polluted' in {}).toBe(false);

      // Prototype-only properties must not be inherited
      const inheritedOnly = Object.create({
        muted: true,
        musicEnabled: false,
        musicVolume: 0.9,
        spatialPanEnabled: false,
      });
      expect(normalizeAudioPreferences(inheritedOnly)).toEqual(DEFAULT_AUDIO_PREFERENCES);

      // Null-prototype objects with own properties are accepted
      const nullProto = Object.create(null) as Record<string, unknown>;
      nullProto['muted'] = true;
      nullProto['musicEnabled'] = false;
      nullProto['musicVolume'] = 0.18;
      nullProto['spatialPanEnabled'] = false;
      expect(normalizeAudioPreferences(nullProto)).toEqual({
        muted: true,
        musicEnabled: false,
        musicVolume: 0.18,
        spatialPanEnabled: false,
      });

      // [R5.3 Audit P2-2] Throwing own-property getters on raw or fallback must not throw
      const throwingRaw: Record<string, unknown> = { musicVolume: 0.56 };
      Object.defineProperty(throwingRaw, 'muted', {
        enumerable: true,
        get() {
          throw new Error('hostile getter on raw');
        },
      });
      const throwingFallback: Record<string, unknown> = { muted: true, spatialPanEnabled: false };
      Object.defineProperty(throwingFallback, 'musicEnabled', {
        enumerable: true,
        get() {
          throw new Error('hostile getter on fallback');
        },
      });
      expect(() =>
        normalizeAudioPreferences(throwingRaw, throwingFallback as unknown as AudioPreferences),
      ).not.toThrow();
      expect(
        normalizeAudioPreferences(throwingRaw, throwingFallback as unknown as AudioPreferences),
      ).toEqual({
        muted: true,
        musicEnabled: true,
        musicVolume: 0.56,
        spatialPanEnabled: false,
      });
    });
  });

  describe('getBrowserAudioStorage', () => {
    it('returns null safely in Node when window is absent', () => {
      Reflect.deleteProperty(globalThis, 'window');
      expect(getBrowserAudioStorage()).toBeNull();
    });

    it('never touches globalThis.localStorage when window aliases globalThis under Node', () => {
      const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
      let getterCalled = false;
      try {
        Object.defineProperty(globalThis, 'window', {
          value: globalThis,
          configurable: true,
          writable: true,
        });
        Object.defineProperty(globalThis, 'localStorage', {
          configurable: true,
          get() {
            getterCalled = true;
            throw new Error('Must not touch Node globalThis.localStorage');
          },
        });
        expect(getBrowserAudioStorage()).toBeNull();
        expect(getterCalled).toBe(false);
      } finally {
        if (originalLocalStorageDesc) {
          Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDesc);
        } else {
          Reflect.deleteProperty(globalThis, 'localStorage');
        }
      }
    });

    it('returns browser window.localStorage when getItem and setItem are functions', () => {
      const { storage } = createMemoryStorage();
      Object.defineProperty(globalThis, 'window', {
        value: { localStorage: storage },
        configurable: true,
        writable: true,
      });
      expect(getBrowserAudioStorage()).toBe(storage);
    });

    it('returns null when window.localStorage is incomplete or throws SecurityError', () => {
      // Missing setItem
      Object.defineProperty(globalThis, 'window', {
        value: { localStorage: { getItem: () => null } },
        configurable: true,
        writable: true,
      });
      expect(getBrowserAudioStorage()).toBeNull();

      // Missing getItem
      Object.defineProperty(globalThis, 'window', {
        value: { localStorage: { setItem: () => undefined } },
        configurable: true,
        writable: true,
      });
      expect(getBrowserAudioStorage()).toBeNull();

      // Null localStorage
      Object.defineProperty(globalThis, 'window', {
        value: { localStorage: null },
        configurable: true,
        writable: true,
      });
      expect(getBrowserAudioStorage()).toBeNull();

      // Throwing localStorage getter (private mode / SecurityError)
      const restrictedWindow = {};
      Object.defineProperty(restrictedWindow, 'localStorage', {
        configurable: true,
        get() {
          const err = new Error('Access denied');
          err.name = 'SecurityError';
          throw err;
        },
      });
      Object.defineProperty(globalThis, 'window', {
        value: restrictedWindow,
        configurable: true,
        writable: true,
      });
      expect(getBrowserAudioStorage()).toBeNull();

      // Throwing window getter
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        get() {
          throw new Error('Blocked window access');
        },
      });
      expect(getBrowserAudioStorage()).toBeNull();
    });
  });

  describe('loadAudioPreferences & saveAudioPreferences', () => {
    it('round-trips normalized preferences with schema version under AUDIO_PREFS_STORAGE_KEY', () => {
      const { storage, entries, getCalls, setCalls } = createMemoryStorage();
      const prefs: AudioPreferences = {
        muted: true,
        musicEnabled: false,
        musicVolume: 0.78,
        spatialPanEnabled: false,
      };

      expect(saveAudioPreferences(prefs, storage)).toBe(true);
      expect(setCalls).toHaveLength(1);
      expect(setCalls[0]!.key).toBe(AUDIO_PREFS_STORAGE_KEY);

      const rawWritten = entries.get(AUDIO_PREFS_STORAGE_KEY);
      expect(rawWritten).toBeDefined();
      expect(JSON.parse(rawWritten!)).toEqual({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        muted: true,
        musicEnabled: false,
        musicVolume: 0.78,
        spatialPanEnabled: false,
      });

      const loaded = loadAudioPreferences(storage);
      expect(getCalls).toEqual([AUDIO_PREFS_STORAGE_KEY]);
      expect(loaded).toEqual(prefs);
    });

    it('normalizes invalid or out-of-range values before saving', () => {
      const { storage, entries } = createMemoryStorage();
      const dirtyPrefs = {
        muted: false,
        musicEnabled: true,
        musicVolume: 1.75,
        spatialPanEnabled: true,
      } as AudioPreferences;

      expect(saveAudioPreferences(dirtyPrefs, storage)).toBe(true);
      expect(JSON.parse(entries.get(AUDIO_PREFS_STORAGE_KEY)!)).toEqual({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        muted: false,
        musicEnabled: true,
        musicVolume: 1,
        spatialPanEnabled: true,
      });

      const nanPrefs = {
        muted: true,
        musicEnabled: false,
        musicVolume: Number.NaN,
        spatialPanEnabled: false,
      } as AudioPreferences;
      expect(saveAudioPreferences(nanPrefs, storage)).toBe(true);
      expect(JSON.parse(entries.get(AUDIO_PREFS_STORAGE_KEY)!).musicVolume).toBe(
        DEFAULT_MUSIC_VOLUME,
      );
    });

    it('resolves browser storage when storage argument is omitted and respects explicit null', () => {
      const { storage, entries } = createMemoryStorage();
      Object.defineProperty(globalThis, 'window', {
        value: { localStorage: storage },
        configurable: true,
        writable: true,
      });

      // Explicit null must NOT fall back to browser window.localStorage
      expect(
        saveAudioPreferences(
          { muted: true, musicEnabled: false, musicVolume: 0.56, spatialPanEnabled: false },
          null,
        ),
      ).toBe(false);
      expect(entries.size).toBe(0);

      // Omitted storage resolves via getBrowserAudioStorage()
      const saved: AudioPreferences = {
        muted: false,
        musicEnabled: true,
        musicVolume: 0.56,
        spatialPanEnabled: false,
      };
      expect(saveAudioPreferences(saved)).toBe(true);
      expect(loadAudioPreferences()).toEqual(saved);

      // Explicit null on load returns defaults without reading browser storage
      expect(loadAudioPreferences(null)).toEqual(DEFAULT_AUDIO_PREFERENCES);
    });

    it('returns defaults in Node when browser storage is unavailable and save returns false', () => {
      Reflect.deleteProperty(globalThis, 'window');
      expect(loadAudioPreferences()).toEqual(DEFAULT_AUDIO_PREFERENCES);
      expect(saveAudioPreferences(DEFAULT_AUDIO_PREFERENCES)).toBe(false);
    });

    it('recovers cleanly from missing, empty, corrupt, non-object, or partial stored payloads', () => {
      const payloads: readonly (string | undefined)[] = [
        undefined,
        '',
        '   ',
        '{corrupt json',
        'null',
        '[]',
        '42',
        '"text"',
        'true',
      ];

      for (const raw of payloads) {
        const { storage } = createMemoryStorage(
          raw === undefined ? undefined : { [AUDIO_PREFS_STORAGE_KEY]: raw },
        );
        expect(loadAudioPreferences(storage)).toEqual(DEFAULT_AUDIO_PREFERENCES);
      }

      const { storage: partialStorage } = createMemoryStorage({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
          version: 1,
          muted: true,
          musicVolume: -0.5,
        }),
      });
      expect(loadAudioPreferences(partialStorage)).toEqual({
        muted: true,
        musicEnabled: true,
        musicVolume: 0,
        spatialPanEnabled: true,
      });

      // [R5.3 Audit P2-1] Unsupported future/foreign/corrupt schema versions MUST fall back to defaults
      const invalidVersionPayloads: readonly string[] = [
        JSON.stringify({
          version: 2,
          muted: false,
          musicEnabled: true,
          musicVolume: 50,
          spatialPanEnabled: false,
        }),
        JSON.stringify({ version: 0, muted: true, musicVolume: 0.78 }),
        JSON.stringify({ version: '1', muted: true, musicVolume: 0.78 }),
        JSON.stringify({ version: null, muted: true, musicVolume: 0.78 }),
        JSON.stringify({ muted: true, musicVolume: 0.78 }),
      ];
      for (const raw of invalidVersionPayloads) {
        const { storage } = createMemoryStorage({ [AUDIO_PREFS_STORAGE_KEY]: raw });
        expect(loadAudioPreferences(storage)).toEqual(DEFAULT_AUDIO_PREFERENCES);
      }

      // Optional custom fallback is preserved when storage is null, empty, corrupt, or version-mismatched
      const customFallback: AudioPreferences = {
        muted: true,
        musicEnabled: false,
        musicVolume: 0.56,
        spatialPanEnabled: false,
      };
      expect(loadAudioPreferences(null, customFallback)).toEqual(customFallback);
      const { storage: emptyStorage } = createMemoryStorage();
      expect(loadAudioPreferences(emptyStorage, customFallback)).toEqual(customFallback);
      const { storage: corruptStorage } = createMemoryStorage({
        [AUDIO_PREFS_STORAGE_KEY]: '{broken',
      });
      expect(loadAudioPreferences(corruptStorage, customFallback)).toEqual(customFallback);
      const { storage: futureStorage } = createMemoryStorage({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({ version: 99, muted: false }),
      });
      expect(loadAudioPreferences(futureStorage, customFallback)).toEqual(customFallback);
    });

    it('never throws on QuotaExceededError or SecurityError during load or save', () => {
      const quotaStorage: AudioStorageLike = {
        getItem() {
          const err = new Error('Storage denied');
          err.name = 'SecurityError';
          throw err;
        },
        setItem() {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        },
      };

      expect(() => loadAudioPreferences(quotaStorage)).not.toThrow();
      expect(loadAudioPreferences(quotaStorage)).toEqual(DEFAULT_AUDIO_PREFERENCES);

      expect(() => saveAudioPreferences(DEFAULT_AUDIO_PREFERENCES, quotaStorage)).not.toThrow();
      expect(saveAudioPreferences(DEFAULT_AUDIO_PREFERENCES, quotaStorage)).toBe(false);

      const securityWriteStorage: AudioStorageLike = {
        getItem: () => null,
        setItem() {
          const err = new Error('Blocked');
          err.name = 'SecurityError';
          throw err;
        },
      };
      expect(saveAudioPreferences(DEFAULT_AUDIO_PREFERENCES, securityWriteStorage)).toBe(false);
    });
  });

  describe('stepMusicVolume', () => {
    it('steps monotonically up and down across every exact preset step and clamps at ends', () => {
      expect(stepMusicVolume(0, -1)).toBe(0);
      expect(stepMusicVolume(0, 1)).toBe(0.18);
      expect(stepMusicVolume(0.18, 1)).toBe(0.36);
      expect(stepMusicVolume(0.36, 1)).toBe(0.56);
      expect(stepMusicVolume(0.56, 1)).toBe(0.78);
      expect(stepMusicVolume(0.78, 1)).toBe(1.0);
      expect(stepMusicVolume(1.0, 1)).toBe(1.0);

      expect(stepMusicVolume(1.0, -1)).toBe(0.78);
      expect(stepMusicVolume(0.78, -1)).toBe(0.56);
      expect(stepMusicVolume(0.56, -1)).toBe(0.36);
      expect(stepMusicVolume(0.36, -1)).toBe(0.18);
      expect(stepMusicVolume(0.18, -1)).toBe(0);
    });

    it('handles off-grid intermediate values and 0.015 epsilon tolerance cleanly', () => {
      // Off-grid intermediate value 0.4
      expect(stepMusicVolume(0.4, 1)).toBe(0.56);
      expect(stepMusicVolume(0.4, -1)).toBe(0.36);

      expect(stepMusicVolume(0.1, 1)).toBe(0.18);
      expect(stepMusicVolume(0.1, -1)).toBe(0);
      expect(stepMusicVolume(0.9, 1)).toBe(1.0);
      expect(stepMusicVolume(0.9, -1)).toBe(0.78);

      // Within epsilon (0.015) of a preset avoids negligible micro-steps
      expect(stepMusicVolume(0.35, 1)).toBe(0.56);
      expect(stepMusicVolume(0.34, 1)).toBe(0.36);
      expect(stepMusicVolume(0.37, -1)).toBe(0.18);
      expect(stepMusicVolume(0.38, -1)).toBe(0.36);

      // Near boundaries within epsilon
      expect(stepMusicVolume(0.01, -1)).toBe(0);
      expect(stepMusicVolume(0.01, 1)).toBe(0.18);
      expect(stepMusicVolume(0.99, 1)).toBe(1.0);
      expect(stepMusicVolume(0.99, -1)).toBe(0.78);

      // Floating-point drift right around preset
      expect(stepMusicVolume(0.36 + 1e-9, 1)).toBe(0.56);
      expect(stepMusicVolume(0.36 - 1e-9, -1)).toBe(0.18);
    });

    it('handles out-of-range and non-finite volumes safely', () => {
      // NaN / Infinity / -Infinity fall back to DEFAULT_MUSIC_VOLUME (0.36) before stepping
      expect(stepMusicVolume(Number.NaN, 1)).toBe(0.56);
      expect(stepMusicVolume(Number.NaN, -1)).toBe(0.18);
      expect(stepMusicVolume(Number.POSITIVE_INFINITY, 1)).toBe(0.56);
      expect(stepMusicVolume(Number.NEGATIVE_INFINITY, -1)).toBe(0.18);

      // Out-of-range finite values clamp into [0, 1] before stepping
      expect(stepMusicVolume(-0.5, 1)).toBe(0.18);
      expect(stepMusicVolume(-0.5, -1)).toBe(0);
      expect(stepMusicVolume(1.5, 1)).toBe(1.0);
      expect(stepMusicVolume(1.5, -1)).toBe(0.78);

      // Untyped runtime zero / NaN direction acts as a safe clamped no-op instead of stepping down
      expect(stepMusicVolume(0.56, 0 as unknown as -1 | 1)).toBe(0.56);
      expect(stepMusicVolume(0.56, Number.NaN as unknown as -1 | 1)).toBe(0.56);
      expect(Object.is(stepMusicVolume(-0, 0 as unknown as -1 | 1), 0)).toBe(true);
      expect(stepMusicVolume(Number.NaN, 0 as unknown as -1 | 1)).toBe(DEFAULT_MUSIC_VOLUME);
    });

    it('is monotonic across [0, 1] and always returns a preset value', () => {
      const presetSet = new Set<number>(MUSIC_VOLUME_PRESET_STEPS);
      let prevUp = -1;
      let prevDown = -1;
      for (let pct = 0; pct <= 100; pct += 1) {
        const vol = pct / 100;
        const up = stepMusicVolume(vol, 1);
        const down = stepMusicVolume(vol, -1);
        expect(presetSet.has(up)).toBe(true);
        expect(presetSet.has(down)).toBe(true);
        expect(up).toBeGreaterThanOrEqual(prevUp);
        expect(down).toBeGreaterThanOrEqual(prevDown);
        expect(up).toBeGreaterThanOrEqual(vol);
        expect(down).toBeLessThanOrEqual(vol);
        prevUp = up;
        prevDown = down;
      }
    });
  });

  describe('formatAudioPrefsToast', () => {
    it('formats all four toast kinds accurately', () => {
      const base: AudioPreferences = {
        muted: false,
        musicEnabled: true,
        musicVolume: 0.36,
        spatialPanEnabled: true,
      };

      const masterKind: AudioPrefsToastKind = 'master_mute';
      expect(formatAudioPrefsToast(masterKind, { ...base, muted: true })).toBe('音效 静音');
      expect(formatAudioPrefsToast(masterKind, { ...base, muted: false })).toBe('音效 开启');

      expect(formatAudioPrefsToast('music_mute', { ...base, musicEnabled: false })).toBe(
        '音乐 静音',
      );
      expect(
        formatAudioPrefsToast('music_mute', { ...base, musicEnabled: true, musicVolume: 0 }),
      ).toBe('音乐 静音');
      expect(
        formatAudioPrefsToast('music_mute', { ...base, musicEnabled: false, musicVolume: 0 }),
      ).toBe('音乐 静音');
      expect(
        formatAudioPrefsToast('music_mute', { ...base, musicEnabled: true, musicVolume: 0.36 }),
      ).toBe('音乐 开启 · 36%');
      expect(
        formatAudioPrefsToast('music_mute', { ...base, musicEnabled: true, musicVolume: 1 }),
      ).toBe('音乐 开启 · 100%');

      expect(formatAudioPrefsToast('music_volume', { ...base, musicVolume: 0 })).toBe(
        '音乐音量 0%（静音）',
      );
      expect(formatAudioPrefsToast('music_volume', { ...base, musicVolume: 0.18 })).toBe(
        '音乐音量 18%',
      );
      expect(formatAudioPrefsToast('music_volume', { ...base, musicVolume: 0.56 })).toBe(
        '音乐音量 56%',
      );
      expect(formatAudioPrefsToast('music_volume', { ...base, musicVolume: 0.78 })).toBe(
        '音乐音量 78%',
      );
      expect(formatAudioPrefsToast('music_volume', { ...base, musicVolume: 1 })).toBe(
        '音乐音量 100%',
      );
      expect(
        formatAudioPrefsToast('music_volume', { ...base, musicEnabled: false, musicVolume: 0.56 }),
      ).toBe('音乐音量 56%（静音）');

      expect(formatAudioPrefsToast('spatial_pan', { ...base, spatialPanEnabled: true })).toBe(
        '空间声像 开启',
      );
      expect(formatAudioPrefsToast('spatial_pan', { ...base, spatialPanEnabled: false })).toBe(
        '空间声像 关闭',
      );
    });

    it('sanitizes out-of-range or NaN volumes when formatting toasts', () => {
      const base = DEFAULT_AUDIO_PREFERENCES;
      expect(formatAudioPrefsToast('music_volume', { ...base, musicVolume: -0.2 })).toBe(
        '音乐音量 0%（静音）',
      );
      expect(formatAudioPrefsToast('music_volume', { ...base, musicVolume: 1.5 })).toBe(
        '音乐音量 100%',
      );
      expect(formatAudioPrefsToast('music_volume', { ...base, musicVolume: Number.NaN })).toBe(
        '音乐音量 36%',
      );
      expect(formatAudioPrefsToast('music_mute', { ...base, musicVolume: -0.1 })).toBe('音乐 静音');

      // Tiny positive non-zero volumes (< 0.5%) must display 1% instead of contradictory "开启 · 0%"
      expect(
        formatAudioPrefsToast('music_mute', { ...base, musicEnabled: true, musicVolume: 0.004 }),
      ).toBe('音乐 开启 · 1%');
      expect(formatAudioPrefsToast('music_volume', { ...base, musicVolume: 0.004 })).toBe(
        '音乐音量 1%',
      );

      // [R5.3 Audit P2-2] Unknown runtime toast kind safely returns '' instead of undefined
      expect(formatAudioPrefsToast('unknown_kind' as AudioPrefsToastKind, base)).toBe('');
    });
  });

  describe('static hygiene invariants', () => {
    it('enforces zero forbidden tokens in src/audio/audioPrefs.ts and src/audio/index.ts', () => {
      const wTerm = ['w', 'ave'].join('');
      const zTerm = ['z', 'ombie'].join('');
      const forbiddenTerminology = new RegExp(
        `(?:^|[^a-z])${wTerm}s?(?:[^a-z]|$)|\\b${zTerm}s?\\b|\u50f5\u5c38|\u4e27\u5c38`,
        'i',
      );
      const forbiddenCamel = new RegExp(
        `\\b[wW]${wTerm.slice(1)}s?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)W${wTerm.slice(1)}s?(?!Shaper)(?![a-z])`,
      );
      const forbiddenAny = new RegExp('\\b' + ['a', 'ny'].join('') + '\\b');
      const forbiddenTokens = [
        ['setTarget', 'AtTime'].join(''),
        ['Math', '.random'].join(''),
        ['@ts-', 'ignore'].join(''),
        ['eslint-', 'disable'].join(''),
        ['console', '.log'].join(''),
      ];

      for (const relPath of ['src/audio/audioPrefs.ts', 'src/audio/index.ts'] as const) {
        const source = readFileSync(resolve(process.cwd(), relPath), 'utf8');
        expect(source, `${relPath} forbidden type token`).not.toMatch(forbiddenAny);
        expect(source, `${relPath} forbidden terminology`).not.toMatch(forbiddenTerminology);
        expect(source, `${relPath} forbidden camel terminology`).not.toMatch(forbiddenCamel);
        for (const token of forbiddenTokens) {
          expect(source, `${relPath} must not contain ${token}`).not.toContain(token);
        }
      }
    });
  });
});
