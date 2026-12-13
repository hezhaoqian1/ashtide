import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_IDS } from '../src/data/index.ts';
import {
  MAX_UNLOCKED_CARDS,
  META_BONUSES,
  META_GATED_CARD_IDS,
  META_SAVE_BACKUP_KEY,
  META_SAVE_FUTURE_BACKUP_KEY,
  META_SAVE_KEY,
  META_SAVE_SCHEMA_VERSION,
  MetaProgressionStore,
  STARTER_CARD_IDS,
  canonicalStringify,
  computeMetaChecksum,
  computeMetaMilestones,
  createDefaultMetaSaveData,
  createMetaSaveEnvelope,
  getMetaBonusNextCost,
  inspectExternalMetaSave,
  loadMetaSave,
  loadMetaSaveWithRaw,
  mergeMonotonicMetaSave,
  migrateAndSanitizeMetaSave,
  resolveUnlockedUpgradeCards,
  salvageCorruptedMetaSavePair,
  saveMetaSave,
  saveMetaSaveWithRaw,
  type MetaBonusId,
  type MetaSaveData,
  type StorageLike,
} from '../src/meta/index.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  createSimState,
  resolveRegisteredCardPool,
  type AnyUpgradeCardDef,
} from '../src/sim/index.ts';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  readonly map: Map<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

function buildDeepArrayJson(depth: number, leaf = '1'): string {
  return '['.repeat(depth) + leaf + ']'.repeat(depth);
}

function buildDeepObjectJson(depth: number, key = 'k', leaf = '1'): string {
  return `{"${key}":`.repeat(depth) + leaf + '}'.repeat(depth);
}

function buildDeepEnvelopeRaw(
  kind: 'array' | 'object',
  depth: number,
  options: { v?: number; checksum?: string; ash?: number; schemaVersion?: number } = {},
): string {
  const v = options.v ?? META_SAVE_SCHEMA_VERSION;
  const checksum = options.checksum ?? 'deadbeef';
  const ash = options.ash ?? 120;
  const schemaVersion = options.schemaVersion ?? v;
  const deepJson = kind === 'array' ? buildDeepArrayJson(depth) : buildDeepObjectJson(depth);
  return `{"v":${v},"checksum":"${checksum}","payload":{"ash":${ash},"deep":${deepJson},"schemaVersion":${schemaVersion}}}`;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Commit C1d: Storage Hardening, Catalog Guard & Save-Path Parse Optimization', () => {
  describe('1. Stack-safe canonicalStringify / computeMetaChecksum / verifyMetaEnvelope (deep JSON, cycles, BigInt)', () => {
    it('preserves 100% bit-identical canonicalStringify output and FNV-1a checksums for standard JSON-compatible values', () => {
      // Primitives & edge numbers
      expect(canonicalStringify(null)).toBe('null');
      expect(canonicalStringify(true)).toBe('true');
      expect(canonicalStringify(false)).toBe('false');
      expect(canonicalStringify(0)).toBe('0');
      expect(canonicalStringify(-0)).toBe('0');
      expect(canonicalStringify(42)).toBe('42');
      expect(canonicalStringify(3.14)).toBe('3.14');
      expect(canonicalStringify(Number.NaN)).toBe('null');
      expect(canonicalStringify(Number.POSITIVE_INFINITY)).toBe('null');
      expect(canonicalStringify(Number.NEGATIVE_INFINITY)).toBe('null');
      expect(canonicalStringify(undefined)).toBe('null');
      expect(canonicalStringify(() => 1)).toBe('null');
      expect(canonicalStringify(Symbol('s'))).toBe('null');
      expect(canonicalStringify('hello "world"\n灰烬')).toBe('"hello \\"world\\"\\n灰烬"');

      // Arrays & objects with sorted keys, omitted undefined/function/symbol in objects, null in arrays
      expect(canonicalStringify([])).toBe('[]');
      expect(canonicalStringify({})).toBe('{}');
      expect(canonicalStringify([1, undefined, () => {}, Symbol('x'), null, true, 'a'])).toBe(
        '[1,null,null,null,null,true,"a"]',
      );
      expect(
        canonicalStringify({
          z: 1,
          a: undefined,
          m: { b: 2, a: 1, skipFn: () => {}, skipSym: Symbol('k') },
          b: [3, { y: false, x: true }],
        }),
      ).toBe('{"b":[3,{"x":true,"y":false}],"m":{"a":1,"b":2},"z":1}');

      // Shared non-circular references (DAG) must serialize fully, NOT as "[Circular]"
      const shared = { b: 2, a: 1 };
      expect(canonicalStringify({ first: shared, second: shared })).toBe(
        '{"first":{"a":1,"b":2},"second":{"a":1,"b":2}}',
      );

      // Standard v2 MetaSaveData key-order invariance & golden checksum stability
      const saveA: MetaSaveData = {
        schemaVersion: META_SAVE_SCHEMA_VERSION,
        ash: 250,
        totalAshEarned: 600,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        unlockedCardIds: ['ballistics-trifurcate-prism', 'chassis-cold-bore-chamber'],
        bonusLevels: {
          hull_reinforce: 2,
          barrel_calibration: 1,
          cooling_manifold: 3,
          ash_salvage: 1,
        },
        stats: {
          runsCompleted: 7,
          victories: 2,
          bestTide: 14,
          totalKills: 912,
        },
        onboarding: {
          completed: true,
          aimed: true,
          shiftedThrottle: true,
          pickedCard: true,
        },
      };
      const saveB = {
        onboarding: {
          pickedCard: true,
          shiftedThrottle: true,
          aimed: true,
          completed: true,
        },
        stats: {
          totalKills: 912,
          bestTide: 14,
          victories: 2,
          runsCompleted: 7,
        },
        bonusLevels: {
          ash_salvage: 1,
          cooling_manifold: 3,
          barrel_calibration: 1,
          hull_reinforce: 2,
        },
        unlockedCardIds: ['ballistics-trifurcate-prism', 'chassis-cold-bore-chamber'],
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
        selectedTurretId: 'ridgebreaker',
        totalAshEarned: 600,
        ash: 250,
        schemaVersion: META_SAVE_SCHEMA_VERSION,
      };
      const expectedCanonical =
        '{"ash":250,"bonusLevels":{"ash_salvage":1,"barrel_calibration":1,"cooling_manifold":3,"hull_reinforce":2},"onboarding":{"aimed":true,"completed":true,"pickedCard":true,"shiftedThrottle":true},"schemaVersion":2,"selectedTurretId":"ridgebreaker","stats":{"bestTide":14,"runsCompleted":7,"totalKills":912,"victories":2},"totalAshEarned":600,"unlockedCardIds":["ballistics-trifurcate-prism","chassis-cold-bore-chamber"],"unlockedTurretIds":["ashrain","ridgebreaker"]}';
      expect(canonicalStringify(saveA)).toBe(expectedCanonical);
      expect(canonicalStringify(saveB)).toBe(expectedCanonical);
      expect(computeMetaChecksum(saveA)).toBe(computeMetaChecksum(saveB));
      expect(computeMetaChecksum(saveA)).toMatch(/^[0-9a-f]{8}$/);

      // Default MetaSaveData exact golden checksum (regression lock against any FNV-1a drift)
      const defaultSave = createDefaultMetaSaveData();
      const defaultCanonical = canonicalStringify(defaultSave);
      expect(defaultCanonical).toBe(
        '{"ash":0,"bonusLevels":{"ash_salvage":0,"barrel_calibration":0,"cooling_manifold":0,"hull_reinforce":0},"onboarding":{"aimed":false,"completed":false,"pickedCard":false,"shiftedThrottle":false},"schemaVersion":2,"selectedTurretId":"ashrain","stats":{"bestTide":0,"runsCompleted":0,"totalKills":0,"victories":0},"totalAshEarned":0,"unlockedCardIds":["ballistics-trifurcate-prism","chassis-kill-vent","survival-redline-adrenaline","chassis-overheat-blast","ballistics-ricochet-edge","tide-blood-surge"],"unlockedTurretIds":["ashrain"]}',
      );
      expect(computeMetaChecksum(defaultSave)).toBe('d1b5254a');
    });

    it('handles depth-15,000 nested arrays and objects in canonicalStringify and computeMetaChecksum without RangeError', () => {
      const depth = 15_000;
      const deepArrayJson = buildDeepArrayJson(depth);
      const deepArrayObj: unknown = JSON.parse(deepArrayJson);
      expect(canonicalStringify(deepArrayObj)).toBe(deepArrayJson);
      expect(computeMetaChecksum(deepArrayObj)).toMatch(/^[0-9a-f]{8}$/);

      const deepObjectJson = buildDeepObjectJson(depth);
      const deepObjectVal: unknown = JSON.parse(deepObjectJson);
      expect(canonicalStringify(deepObjectVal)).toBe(deepObjectJson);
      expect(computeMetaChecksum(deepObjectVal)).toMatch(/^[0-9a-f]{8}$/);
    });

    it('handles circular object/array references and BigInt safely without throwing', () => {
      const circularObj: Record<string, unknown> = { a: 1 };
      circularObj.self = circularObj;
      expect(canonicalStringify(circularObj)).toBe('{"a":1,"self":"[Circular]"}');

      const circularArr: unknown[] = [1];
      circularArr.push(circularArr);
      expect(canonicalStringify(circularArr)).toBe('[1,"[Circular]"]');

      const mutualA: Record<string, unknown> = { name: 'a' };
      const mutualB: Record<string, unknown> = { name: 'b', ref: mutualA };
      mutualA.ref = mutualB;
      expect(canonicalStringify(mutualA)).toBe('{"name":"a","ref":{"name":"b","ref":"[Circular]"}}');

      expect(canonicalStringify(12345678901234567890n)).toBe('"12345678901234567890"');
      expect(canonicalStringify([1n, -2n])).toBe('["1","-2"]');
      expect(canonicalStringify({ big: 999n, ok: true })).toBe('{"big":"999","ok":true}');
      expect(computeMetaChecksum({ big: 999n, self: circularObj })).toMatch(/^[0-9a-f]{8}$/);
    });

    it('never crashes loadMetaSave, saveMetaSave, inspectExternalMetaSave, or MetaProgressionStore on depth-15,000 JSON in primary, .bak, or .future.bak', () => {
      const depth = 15_000;
      const deepArrRaw = buildDeepEnvelopeRaw('array', depth, { ash: 145 });
      const deepObjRaw = buildDeepEnvelopeRaw('object', depth, { ash: 210 });
      const healthyRaw = JSON.stringify(
        createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 300, totalAshEarned: 300 })),
      );
      const nextSave = migrateAndSanitizeMetaSave({ ash: 400, totalAshEarned: 400 });

      // Case A: depth-15,000 nested arrays/objects in META_SAVE_KEY (primary)
      for (const deepRaw of [deepArrRaw, deepObjRaw]) {
        const sInspect = createMemoryStorage({ [META_SAVE_KEY]: deepRaw });
        expect(() => inspectExternalMetaSave(sInspect)).not.toThrow();
        expect(inspectExternalMetaSave(sInspect).status).toBe('corrupted');

        const sLoad = createMemoryStorage({ [META_SAVE_KEY]: deepRaw });
        const loaded = loadMetaSave(sLoad);
        expect(loaded.status).toBe('repaired_corrupt');
        expect(loaded.data.ash).toBeGreaterThan(0);

        const sSave = createMemoryStorage({ [META_SAVE_KEY]: deepRaw });
        const saved = saveMetaSave(sSave, nextSave);
        expect(saved.ok).toBe(true);

        const sStore = createMemoryStorage({ [META_SAVE_KEY]: deepRaw });
        const store = new MetaProgressionStore(sStore);
        expect(store.getLoadStatus()).toBe('repaired_corrupt');
      }

      // Case B: depth-15,000 nested arrays/objects in META_SAVE_BACKUP_KEY (.bak)
      for (const deepRaw of [deepArrRaw, deepObjRaw]) {
        const sInspect = createMemoryStorage({ [META_SAVE_BACKUP_KEY]: deepRaw });
        expect(() => inspectExternalMetaSave(sInspect)).not.toThrow();
        expect(inspectExternalMetaSave(sInspect).status).toBe('corrupted');

        const sLoad = createMemoryStorage({
          [META_SAVE_KEY]: healthyRaw,
          [META_SAVE_BACKUP_KEY]: deepRaw,
        });
        const loaded = loadMetaSave(sLoad);
        expect(loaded.status).toBe('ok');
        expect(loaded.data.ash).toBe(300);

        const sSave = createMemoryStorage({
          [META_SAVE_KEY]: healthyRaw,
          [META_SAVE_BACKUP_KEY]: deepRaw,
        });
        expect(saveMetaSave(sSave, nextSave).ok).toBe(true);

        const sStore = createMemoryStorage({ [META_SAVE_BACKUP_KEY]: deepRaw });
        const store = new MetaProgressionStore(sStore);
        expect(store.getLoadStatus()).toBe('repaired_corrupt');
      }

      // Case C: depth-15,000 nested arrays/objects in META_SAVE_FUTURE_BACKUP_KEY (.future.bak)
      for (const deepRaw of [deepArrRaw, deepObjRaw]) {
        const sInspect = createMemoryStorage({
          [META_SAVE_KEY]: healthyRaw,
          [META_SAVE_FUTURE_BACKUP_KEY]: deepRaw,
        });
        expect(inspectExternalMetaSave(sInspect).status).toBe('ok');

        const sLoad = createMemoryStorage({
          [META_SAVE_KEY]: healthyRaw,
          [META_SAVE_BACKUP_KEY]: healthyRaw,
          [META_SAVE_FUTURE_BACKUP_KEY]: deepRaw,
        });
        expect(loadMetaSave(sLoad).status).toBe('ok');

        const sSave = createMemoryStorage({
          [META_SAVE_KEY]: healthyRaw,
          [META_SAVE_BACKUP_KEY]: healthyRaw,
          [META_SAVE_FUTURE_BACKUP_KEY]: deepRaw,
        });
        expect(saveMetaSave(sSave, nextSave).ok).toBe(true);

        const sStore = createMemoryStorage({
          [META_SAVE_KEY]: healthyRaw,
          [META_SAVE_FUTURE_BACKUP_KEY]: deepRaw,
        });
        const store = new MetaProgressionStore(sStore);
        expect(store.getLoadStatus()).toBe('ok');
        expect(store.getState().ash).toBe(300);
      }

      // Case D: Valid-checksum depth-15,000 future envelope (v99) verifies cleanly and is archived verbatim
      const deepFuturePayloadJson = `{"ash":77,"deep":${buildDeepArrayJson(depth)},"schemaVersion":99}`;
      const deepFutureChecksum = computeMetaChecksum(JSON.parse(deepFuturePayloadJson));
      const validDeepFutureRaw = `{"v":99,"checksum":"${deepFutureChecksum}","payload":${deepFuturePayloadJson}}`;
      const sFuture = createMemoryStorage({ [META_SAVE_KEY]: validDeepFutureRaw });
      expect(inspectExternalMetaSave(sFuture)).toEqual({ status: 'future_version', version: 99 });
      expect(saveMetaSave(sFuture, nextSave).ok).toBe(true);
      expect(sFuture.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(validDeepFutureRaw);
    });

    it('handles throwing getters during verifyMetaEnvelope checksum calculation without crashing', () => {
      const payloadWithThrowingGetter = {};
      Object.defineProperty(payloadWithThrowingGetter, 'boom', {
        enumerable: true,
        get() {
          throw new Error('getter_exploded');
        },
      });
      const hostileParsedEnvelope = {
        v: META_SAVE_SCHEMA_VERSION,
        checksum: '00000000',
        payload: payloadWithThrowingGetter,
      };
      vi.spyOn(JSON, 'parse').mockReturnValue(hostileParsedEnvelope);

      const storage = createMemoryStorage({ [META_SAVE_KEY]: '{"placeholder":true}' });
      expect(() => inspectExternalMetaSave(storage)).not.toThrow();
      expect(inspectExternalMetaSave(storage).status).toBe('corrupted');
      expect(() => loadMetaSave(storage, { readOnly: true })).not.toThrow();
      expect(loadMetaSave(storage, { readOnly: true }).status).toBe('repaired_corrupt');
    });
  });

  describe('2. Eliminate redundant JSON.parse + checksum calls in saveMetaSave & loadMetaSaveWithRaw', () => {
    it('calls JSON.parse at most 1 time inside saveMetaSave when overwriting an existing healthy v2 save (primary === .bak)', () => {
      const storage = createMemoryStorage();
      const initial = migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 });
      expect(saveMetaSave(storage, initial).ok).toBe(true);
      expect(storage.getItem(META_SAVE_KEY)).toBe(storage.getItem(META_SAVE_BACKUP_KEY));

      const parseSpy = vi.spyOn(JSON, 'parse');
      const updated = migrateAndSanitizeMetaSave({ ash: 150, totalAshEarned: 150 });
      const res = saveMetaSave(storage, updated);

      expect(res.ok).toBe(true);
      expect(parseSpy).toHaveBeenCalledTimes(1);
    });

    it('calls JSON.parse only 1 time in loadMetaSaveWithRaw and inspectExternalMetaSave when primary === .bak', () => {
      const storage = createMemoryStorage();
      const initial = migrateAndSanitizeMetaSave({ ash: 220, totalAshEarned: 220 });
      expect(saveMetaSave(storage, initial).ok).toBe(true);

      const loadSpy = vi.spyOn(JSON, 'parse');
      const loaded = loadMetaSaveWithRaw(storage);
      expect(loaded.loadResult.status).toBe('ok');
      expect(loaded.loadResult.data.ash).toBe(220);
      expect(loadSpy).toHaveBeenCalledTimes(1);

      loadSpy.mockClear();
      const inspected = inspectExternalMetaSave(storage);
      expect(inspected.status).toBe('ok');
      expect(loadSpy).toHaveBeenCalledTimes(1);
    });

    it('avoids redundant .bak re-parses when loadMetaSaveWithRaw heals a stale v2 .bak', () => {
      const v2New = JSON.stringify(
        createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 500, totalAshEarned: 500 })),
      );
      const v2Old = JSON.stringify(
        createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 })),
      );
      const storage = createMemoryStorage({
        [META_SAVE_KEY]: v2New,
        [META_SAVE_BACKUP_KEY]: v2Old,
      });

      const parseSpy = vi.spyOn(JSON, 'parse');
      const loaded = loadMetaSaveWithRaw(storage);

      expect(loaded.loadResult.status).toBe('ok');
      expect(loaded.loadResult.data.ash).toBe(500);
      expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(v2New);
      // Only 1 parse for primary + 1 parse for backup (no extra re-parses inside heal branch)
      expect(parseSpy).toHaveBeenCalledTimes(2);
    });

    it('preserves 100% identical future-archive selection across enveloped, un-enveloped, authoritative, and corrupt combinations', () => {
      const v2Save = migrateAndSanitizeMetaSave({ ash: 200, totalAshEarned: 200 });
      const v2Raw = JSON.stringify(createMetaSaveEnvelope(v2Save));
      const v0Raw = JSON.stringify({ version: 0, ash: 50 });
      const nextSave = migrateAndSanitizeMetaSave({ ash: 250, totalAshEarned: 250 });

      const makeEnvelopedFuture = (version: number, ash: number): string => {
        const payload = { schemaVersion: version, ash, totalAshEarned: ash };
        return JSON.stringify({
          v: version,
          checksum: computeMetaChecksum(payload),
          payload,
        });
      };
      const v50Env = makeEnvelopedFuture(50, 500);
      const v99Env = makeEnvelopedFuture(99, 999);
      const v99Unenv = JSON.stringify({ schemaVersion: 99, ash: 888 });

      // 1. Enveloped future primary + healthy v2 .bak -> archive future primary
      {
        const s = createMemoryStorage({ [META_SAVE_KEY]: v99Env, [META_SAVE_BACKUP_KEY]: v2Raw });
        expect(saveMetaSave(s, nextSave).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Env);
      }

      // 2. Healthy v2 primary + enveloped future .bak -> archive future .bak
      {
        const s = createMemoryStorage({ [META_SAVE_KEY]: v2Raw, [META_SAVE_BACKUP_KEY]: v99Env });
        expect(saveMetaSave(s, nextSave).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Env);
      }

      // 3. Un-enveloped future primary + healthy v2 enveloped .bak -> do NOT trust un-enveloped primary
      {
        const s = createMemoryStorage({ [META_SAVE_KEY]: v99Unenv, [META_SAVE_BACKUP_KEY]: v2Raw });
        expect(saveMetaSave(s, nextSave).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      }

      // 4. Un-enveloped future primary + corrupt .bak -> archive un-enveloped primary
      {
        const s = createMemoryStorage({
          [META_SAVE_KEY]: v99Unenv,
          [META_SAVE_BACKUP_KEY]: '{corrupt',
        });
        expect(saveMetaSave(s, nextSave).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Unenv);
      }

      // 5. Un-enveloped future primary === .bak -> archive un-enveloped future
      {
        const s = createMemoryStorage({
          [META_SAVE_KEY]: v99Unenv,
          [META_SAVE_BACKUP_KEY]: v99Unenv,
        });
        expect(saveMetaSave(s, nextSave).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Unenv);
      }

      // 6. Authoritative v2 primary + un-enveloped future .bak -> do NOT archive un-enveloped .bak
      {
        const s = createMemoryStorage({ [META_SAVE_KEY]: v2Raw, [META_SAVE_BACKUP_KEY]: v99Unenv });
        expect(saveMetaSave(s, nextSave).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      }

      // 7. Authoritative un-enveloped v0 primary + un-enveloped future .bak -> do NOT archive un-enveloped .bak
      {
        const s = createMemoryStorage({ [META_SAVE_KEY]: v0Raw, [META_SAVE_BACKUP_KEY]: v99Unenv });
        expect(saveMetaSave(s, nextSave).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      }

      // 8. Corrupt primary + un-enveloped future .bak -> archive un-enveloped .bak
      {
        const s = createMemoryStorage({
          [META_SAVE_KEY]: '{corrupt',
          [META_SAVE_BACKUP_KEY]: v99Unenv,
        });
        expect(saveMetaSave(s, nextSave).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Unenv);
      }

      // 9. Existing enveloped v50 archive vs un-enveloped v99 primary -> keep enveloped v50 archive
      {
        const s = createMemoryStorage({
          [META_SAVE_KEY]: v99Unenv,
          [META_SAVE_BACKUP_KEY]: '{corrupt',
          [META_SAVE_FUTURE_BACKUP_KEY]: v50Env,
        });
        expect(saveMetaSave(s, nextSave).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v50Env);
      }

      // 10. Existing enveloped v50 archive vs enveloped v99 primary -> upgrade archive to v99
      {
        const s = createMemoryStorage({
          [META_SAVE_KEY]: v99Env,
          [META_SAVE_BACKUP_KEY]: v2Raw,
          [META_SAVE_FUTURE_BACKUP_KEY]: v50Env,
        });
        expect(saveMetaSave(s, nextSave).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Env);
      }
    });

    it('preserves exact effective/source version classification after readPayloadVersion deduplication', () => {
      // v2 envelope wrapping v1 payload -> migrated with sourceVersion 1
      const v1Payload = { schemaVersion: 1, ash: 75, totalAshEarned: 75 };
      const v2WrappedV1 = JSON.stringify({
        v: 2,
        checksum: computeMetaChecksum(v1Payload),
        payload: v1Payload,
      });

      // v2 envelope wrapping v99 future payload -> future_version 99
      const v99Payload = { schemaVersion: 99, ash: 90, totalAshEarned: 90 };
      const v2WrappedV99 = JSON.stringify({
        v: 2,
        checksum: computeMetaChecksum(v99Payload),
        payload: v99Payload,
      });

      // Primary checks
      const sPrimaryV1 = createMemoryStorage({ [META_SAVE_KEY]: v2WrappedV1 });
      const extV1 = inspectExternalMetaSave(sPrimaryV1);
      expect(extV1.status).toBe('migrated');
      if (extV1.status === 'migrated') {
        expect(extV1.sourceVersion).toBe(1);
      }
      const loadedV1 = loadMetaSave(sPrimaryV1, { readOnly: true });
      expect(loadedV1.status).toBe('migrated');
      expect(loadedV1.sourceVersion).toBe(1);

      const sPrimaryV99 = createMemoryStorage({ [META_SAVE_KEY]: v2WrappedV99 });
      expect(inspectExternalMetaSave(sPrimaryV99)).toEqual({
        status: 'future_version',
        version: 99,
      });
      const loadedV99 = loadMetaSave(sPrimaryV99, { readOnly: true });
      expect(loadedV99.status).toBe('ok');
      expect(loadedV99.sourceVersion).toBe(99);

      // Backup recovery checks
      const sBackupV1 = createMemoryStorage({
        [META_SAVE_KEY]: '{corrupt',
        [META_SAVE_BACKUP_KEY]: v2WrappedV1,
      });
      const extBakV1 = inspectExternalMetaSave(sBackupV1);
      expect(extBakV1.status).toBe('recovered_from_backup');
      if (extBakV1.status === 'recovered_from_backup') {
        expect(extBakV1.sourceVersion).toBe(1);
      }
      const loadedBakV1 = loadMetaSave(sBackupV1, { readOnly: true });
      expect(loadedBakV1.status).toBe('recovered_from_backup');
      expect(loadedBakV1.sourceVersion).toBe(1);

      const sBackupV99 = createMemoryStorage({
        [META_SAVE_KEY]: '{corrupt',
        [META_SAVE_BACKUP_KEY]: v2WrappedV99,
      });
      expect(inspectExternalMetaSave(sBackupV99)).toEqual({
        status: 'future_version',
        version: 99,
      });
      const loadedBakV99 = loadMetaSave(sBackupV99, { readOnly: true });
      expect(loadedBakV99.status).toBe('recovered_from_backup');
      expect(loadedBakV99.sourceVersion).toBe(99);
    });
  });

  describe('3. Guard getMetaBonusNextCost() against unknown and Object.prototype keys', () => {
    it('returns null without throwing for unknown keys, prototype properties, and non-string inputs', () => {
      const invalidIds: unknown[] = [
        'unknown',
        'toString',
        'constructor',
        '__proto__',
        'valueOf',
        'hasOwnProperty',
        '',
        null,
        undefined,
        123,
        {},
        Symbol('bonus'),
      ];

      for (const badId of invalidIds) {
        expect(() => getMetaBonusNextCost(badId as MetaBonusId, 0)).not.toThrow();
        expect(getMetaBonusNextCost(badId as MetaBonusId, 0)).toBeNull();
      }
    });

    it('continues returning exact next costs for all valid MetaBonusIds', () => {
      for (const bonus of META_BONUSES) {
        expect(getMetaBonusNextCost(bonus.id, 0)).toBe(bonus.costs[0]);
        expect(getMetaBonusNextCost(bonus.id, bonus.maxLevel - 1)).toBe(
          bonus.costs[bonus.maxLevel - 1],
        );
        expect(getMetaBonusNextCost(bonus.id, bonus.maxLevel)).toBeNull();
      }
    });
  });

  describe('4. Enforce Never-throws contract in migrateAndSanitizeMetaSave() and saveMetaSaveWithRaw()', () => {
    it('migrateAndSanitizeMetaSave returns default MetaSaveData without throwing on hostile objects with throwing getters or Proxy traps', () => {
      const throwingAsh = {};
      Object.defineProperty(throwingAsh, 'ash', {
        enumerable: true,
        get() {
          throw new Error('ash_getter_boom');
        },
      });

      const throwingNestedStats = {
        ash: 50,
        stats: {},
      };
      Object.defineProperty(throwingNestedStats.stats, 'runsCompleted', {
        enumerable: true,
        get() {
          throw new Error('stats_getter_boom');
        },
      });

      const throwingProxy = new Proxy(
        {},
        {
          get() {
            throw new Error('proxy_get_boom');
          },
          getOwnPropertyDescriptor() {
            throw new Error('proxy_desc_boom');
          },
        },
      );

      const expectedDefault = createDefaultMetaSaveData();
      expect(migrateAndSanitizeMetaSave(throwingAsh)).toEqual(expectedDefault);
      expect(migrateAndSanitizeMetaSave(throwingNestedStats)).toEqual(expectedDefault);
      expect(migrateAndSanitizeMetaSave(throwingProxy)).toEqual(expectedDefault);
    });

    it('saveMetaSaveWithRaw and saveMetaSave never throw on hostile objects and do not overwrite existing storage', () => {
      const existingData = migrateAndSanitizeMetaSave({ ash: 555, totalAshEarned: 555 });
      const existingRaw = JSON.stringify(createMetaSaveEnvelope(existingData));
      const storage = createMemoryStorage({
        [META_SAVE_KEY]: existingRaw,
        [META_SAVE_BACKUP_KEY]: existingRaw,
      });

      // Hostile object with throwing Error getter
      const hostileGetter = {};
      Object.defineProperty(hostileGetter, 'ash', {
        enumerable: true,
        get() {
          throw new Error('getter_exploded');
        },
      });
      const res1 = saveMetaSaveWithRaw(storage, hostileGetter as unknown as MetaSaveData);
      expect(res1).toEqual({
        result: {
          ok: false,
          error: 'getter_exploded',
          primarySaved: false,
          backupSaved: false,
        },
        encoded: '',
        backupRaw: null,
      });
      expect(storage.getItem(META_SAVE_KEY)).toBe(existingRaw);
      expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(existingRaw);

      // Hostile object throwing a non-Error value -> falls back to 'storage_serialize_failed'
      const hostileNonError = {};
      Object.defineProperty(hostileNonError, 'ash', {
        enumerable: true,
        get() {
          throw null;
        },
      });
      const res2 = saveMetaSave(storage, hostileNonError as unknown as MetaSaveData);
      expect(res2).toEqual({
        ok: false,
        error: 'storage_serialize_failed',
        primarySaved: false,
        backupSaved: false,
      });
      expect(storage.getItem(META_SAVE_KEY)).toBe(existingRaw);

      // Hostile Proxy
      const hostileProxy = new Proxy(
        {},
        {
          getOwnPropertyDescriptor() {
            throw new TypeError('proxy_trap_boom');
          },
        },
      );
      const res3 = saveMetaSave(storage, hostileProxy as unknown as MetaSaveData);
      expect(res3.ok).toBe(false);
      expect(res3.primarySaved).toBe(false);
      expect(res3.backupSaved).toBe(false);
      expect(res3.error).toContain('proxy_trap_boom');
      expect(storage.getItem(META_SAVE_KEY)).toBe(existingRaw);

      // JSON.stringify throwing unexpectedly -> caught safely
      vi.spyOn(JSON, 'stringify').mockImplementationOnce(() => {
        throw new Error('stringify_oom');
      });
      const res4 = saveMetaSaveWithRaw(storage, existingData);
      expect(res4).toEqual({
        result: {
          ok: false,
          error: 'stringify_oom',
          primarySaved: false,
          backupSaved: false,
        },
        encoded: '',
        backupRaw: null,
      });
      expect(storage.getItem(META_SAVE_KEY)).toBe(existingRaw);
    });
  });
});

describe('Commit C1e: Batch-2A Pure-Card Salvage, Duplicate Parse/Verify Elimination & DAG OOM Guard', () => {
  describe('1. Pure Batch-2A companion extra-card salvage & anti-spoof boundary', () => {
    it('salvages pure Batch-2A extra cards from either side of a both-corrupt pair when the companion side has valid salvaged fields', () => {
      const corruptPrimaryCardsOnly = JSON.stringify({
        v: 2,
        checksum: 'bad00001',
        payload: {
          unlockedCardIds: ['batch2a-slag-mortar'],
        },
      });
      const corruptBackupAshOnly = JSON.stringify({
        v: 2,
        checksum: 'bad00002',
        payload: {
          ash: 100,
        },
      });

      // Direction 1: primary has pure Batch-2A card + corrupt .bak has ash: 100
      const pairSalvage = salvageCorruptedMetaSavePair(
        corruptPrimaryCardsOnly,
        corruptBackupAshOnly,
      );
      expect(pairSalvage.salvagedAnyField).toBe(true);
      expect(pairSalvage.data.ash).toBe(100);
      expect(pairSalvage.data.totalAshEarned).toBe(100);
      expect(pairSalvage.data.unlockedCardIds).toContain('batch2a-slag-mortar');
      for (const starterId of STARTER_CARD_IDS) {
        expect(pairSalvage.data.unlockedCardIds).toContain(starterId);
      }

      const storage1 = createMemoryStorage({
        [META_SAVE_KEY]: corruptPrimaryCardsOnly,
        [META_SAVE_BACKUP_KEY]: corruptBackupAshOnly,
      });
      const loaded1 = loadMetaSave(storage1);
      expect(loaded1.status).toBe('repaired_corrupt');
      expect(loaded1.data.ash).toBe(100);
      expect(loaded1.data.unlockedCardIds).toContain('batch2a-slag-mortar');

      // Direction 2 (reverse order): primary has ash: 100 + corrupt .bak has pure Batch-2A card
      const corruptBackupCardsOnly = JSON.stringify({
        v: 2,
        checksum: 'bad00003',
        payload: {
          unlockedCardIds: ['batch2a-thermal-siphon'],
        },
      });
      const reverseSalvage = salvageCorruptedMetaSavePair(
        corruptBackupAshOnly,
        corruptBackupCardsOnly,
      );
      expect(reverseSalvage.salvagedAnyField).toBe(true);
      expect(reverseSalvage.data.ash).toBe(100);
      expect(reverseSalvage.data.unlockedCardIds).toContain('batch2a-thermal-siphon');

      const storage2 = createMemoryStorage({
        [META_SAVE_KEY]: corruptBackupAshOnly,
        [META_SAVE_BACKUP_KEY]: corruptBackupCardsOnly,
      });
      const loaded2 = loadMetaSave(storage2);
      expect(loaded2.status).toBe('repaired_corrupt');
      expect(loaded2.data.ash).toBe(100);
      expect(loaded2.data.unlockedCardIds).toContain('batch2a-thermal-siphon');

      // Legacy unlockedCards alias on companion side is also salvaged
      const legacyCompanion = JSON.stringify({
        v: 2,
        checksum: 'bad00004',
        payload: {
          unlockedCards: ['batch2a-slag-mortar'],
        },
      });
      const legacyPair = salvageCorruptedMetaSavePair(legacyCompanion, corruptBackupAshOnly);
      expect(legacyPair.salvagedAnyField).toBe(true);
      expect(legacyPair.data.ash).toBe(100);
      expect(legacyPair.data.unlockedCardIds).toContain('batch2a-slag-mortar');
    });

    it('enforces MAX_UNLOCKED_CARDS and known -> canonical -> extra priority order when merging saturated companion extra cards', () => {
      const saturatedExtras = Array.from({ length: 300 }, (_, i) => `batch2a-extra-${i}`);
      const corruptPrimarySaturated = JSON.stringify({
        v: 2,
        checksum: 'bad00010',
        payload: {
          unlockedCardIds: saturatedExtras,
        },
      });
      const corruptBackupKnownAndCanonical = JSON.stringify({
        v: 2,
        checksum: 'bad00011',
        payload: {
          ash: 220,
          unlockedCardIds: [...Array.from(META_GATED_CARD_IDS), 'chassis-charge-capacitor'],
        },
      });

      const merged = salvageCorruptedMetaSavePair(
        corruptPrimarySaturated,
        corruptBackupKnownAndCanonical,
      );
      expect(merged.salvagedAnyField).toBe(true);
      expect(merged.data.ash).toBe(220);
      expect(merged.data.unlockedCardIds.length).toBe(MAX_UNLOCKED_CARDS);

      // Starter, meta-gated, and canonical cards all survive and precede companion extra cards
      const firstExtraIndex = merged.data.unlockedCardIds.indexOf('batch2a-extra-0');
      expect(firstExtraIndex).toBeGreaterThan(0);
      for (const id of [...STARTER_CARD_IDS, ...Array.from(META_GATED_CARD_IDS)]) {
        const idx = merged.data.unlockedCardIds.indexOf(id);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(firstExtraIndex);
      }
      const canonicalIdx = merged.data.unlockedCardIds.indexOf('chassis-charge-capacitor');
      expect(canonicalIdx).toBeGreaterThanOrEqual(0);
      expect(canonicalIdx).toBeLessThan(firstExtraIndex);
    });

    it('preserves primary-over-backup extra-card precedence in both !hasPrimary && hasBackup and hasPrimary && !hasBackup salvage pairs', () => {
      // Subcase A: !hasPrimary && hasBackup where .bak is saturated at 256 cards (known + canonical + 250 old extras)
      // and primary holds a fresh Batch-2A extra card -> known/canonical survive AND primary extra survives ahead of .bak extras
      const oldBakExtras = Array.from({ length: 250 }, (_, i) => `old-bak-extra-${i}`);
      const corruptPrimaryBatch2a = JSON.stringify({
        v: 2,
        checksum: 'bad00020',
        payload: {
          unlockedCardIds: ['batch2a-slag-mortar'],
        },
      });
      const corruptSaturatedBackup = JSON.stringify({
        v: 2,
        checksum: 'bad00021',
        payload: {
          ash: 100,
          unlockedCardIds: [
            ...Array.from(META_GATED_CARD_IDS),
            'chassis-charge-capacitor',
            ...oldBakExtras,
          ],
        },
      });

      const salvageA = salvageCorruptedMetaSavePair(corruptPrimaryBatch2a, corruptSaturatedBackup);
      expect(salvageA.salvagedAnyField).toBe(true);
      expect(salvageA.data.ash).toBe(100);
      expect(salvageA.data.unlockedCardIds.length).toBeLessThanOrEqual(MAX_UNLOCKED_CARDS);
      expect(salvageA.data.unlockedCardIds.length).toBe(MAX_UNLOCKED_CARDS);
      expect(salvageA.data.unlockedCardIds).toContain('batch2a-slag-mortar');
      const batch2aIdx = salvageA.data.unlockedCardIds.indexOf('batch2a-slag-mortar');
      const oldBak0Idx = salvageA.data.unlockedCardIds.indexOf('old-bak-extra-0');
      expect(oldBak0Idx).toBeGreaterThan(batch2aIdx);
      for (const id of [
        ...STARTER_CARD_IDS,
        ...Array.from(META_GATED_CARD_IDS),
        'chassis-charge-capacitor',
      ]) {
        const idx = salvageA.data.unlockedCardIds.indexOf(id);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(batch2aIdx);
      }

      // Subcase B: hasPrimary && !hasBackup where primary has known + canonical + extra and .bak has 300 extras
      const bakBloatExtras = Array.from({ length: 300 }, (_, i) => `bak-bloat-extra-${i}`);
      const corruptPrimaryRich = JSON.stringify({
        v: 2,
        checksum: 'bad00022',
        payload: {
          ash: 150,
          unlockedCardIds: [
            ...Array.from(META_GATED_CARD_IDS),
            'chassis-charge-capacitor',
            'primary-extra-0',
          ],
        },
      });
      const corruptBackupBloatOnly = JSON.stringify({
        v: 2,
        checksum: 'bad00023',
        payload: {
          unlockedCardIds: bakBloatExtras,
        },
      });

      const salvageB = salvageCorruptedMetaSavePair(corruptPrimaryRich, corruptBackupBloatOnly);
      expect(salvageB.salvagedAnyField).toBe(true);
      expect(salvageB.data.ash).toBe(150);
      expect(salvageB.data.unlockedCardIds.length).toBeLessThanOrEqual(MAX_UNLOCKED_CARDS);
      expect(salvageB.data.unlockedCardIds.length).toBe(MAX_UNLOCKED_CARDS);
      const primaryExtraIdx = salvageB.data.unlockedCardIds.indexOf('primary-extra-0');
      const bakBloat0Idx = salvageB.data.unlockedCardIds.indexOf('bak-bloat-extra-0');
      expect(primaryExtraIdx).toBeGreaterThan(0);
      expect(bakBloat0Idx).toBeGreaterThan(primaryExtraIdx);
      for (const id of [
        ...STARTER_CARD_IDS,
        ...Array.from(META_GATED_CARD_IDS),
        'chassis-charge-capacitor',
      ]) {
        const idx = salvageB.data.unlockedCardIds.indexOf(id);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(primaryExtraIdx);
      }
    });

    it('preserves NEW-1.1 / NEW-2.1 / DEFECT-3b anti-spoof boundary for solo unknown-card-only saves and unlockedCardIds fallback precedence', () => {
      // Anti-spoof contract: a solo un-enveloped payload containing ONLY unknown card IDs
      // (zero ash/known/canonical fields) MUST NOT bypass repaired_corrupt or pollute future.bak
      for (const spoofPayload of [
        { unlockedCardIds: ['batch2a-slag-mortar'] },
        { unlockedCardIds: ['bogus'] },
        { unlockedCards: ['old-removed-card'] },
        { schemaVersion: 99, unlockedCardIds: ['corrupt'] },
      ]) {
        const raw = JSON.stringify(spoofPayload);
        expect(salvageCorruptedMetaSavePair(raw, null).salvagedAnyField).toBe(false);
        const sLoad = createMemoryStorage({ [META_SAVE_KEY]: raw });
        const loaded = loadMetaSave(sLoad);
        expect(loaded.status).toBe('repaired_corrupt');
        expect(loaded.data.onboarding.completed).toBe(false);
        expect(loaded.data.unlockedCardIds).toEqual([...STARTER_CARD_IDS]);
        expect(sLoad.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      }

      // Primary has only extra card, legacy unlockedCards has known card -> main's Wave-20D R64-D4
      // symmetrically unions both while placing known cards ahead of forward-compatible extra cards
      const fallbackWins = migrateAndSanitizeMetaSave({
        unlockedCardIds: ['batch2a-slag-mortar'],
        unlockedCards: ['tide-glass-bounty'],
      });
      expect(fallbackWins.unlockedCardIds).toContain('tide-glass-bounty');
      expect(fallbackWins.unlockedCardIds).toContain('batch2a-slag-mortar');
      expect(fallbackWins.unlockedCardIds.indexOf('tide-glass-bounty')).toBeLessThan(
        fallbackWins.unlockedCardIds.indexOf('batch2a-slag-mortar'),
      );

      // Valid save with ash + extra card + invalid legacy unlockedCards -> primary extra card is preserved
      const primaryExtraKept = loadMetaSave(
        createMemoryStorage({
          [META_SAVE_KEY]: JSON.stringify({
            ash: 50,
            unlockedCardIds: ['batch2a-slag-mortar'],
            unlockedCards: ['not valid!'],
          }),
        }),
      );
      expect(primaryExtraKept.status).toBe('migrated');
      expect(primaryExtraKept.data.unlockedCardIds).toContain('batch2a-slag-mortar');
    });
  });

  describe('2. Eliminate redundant JSON.parse & verifyMetaEnvelope passes in storage paths', () => {
    it('parses and verifies each distinct raw string at most once inside selectFutureArchivePayload during saveMetaSaveWithRaw', () => {
      const nextSave = migrateAndSanitizeMetaSave({ ash: 300, totalAshEarned: 300 });
      const v2Raw = JSON.stringify(
        createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 200, totalAshEarned: 200 })),
      );
      const v0Raw = JSON.stringify({ version: 0, ash: 50 });
      const v98Unenv = JSON.stringify({ schemaVersion: 98, ash: 880 });
      const v99Unenv = JSON.stringify({ schemaVersion: 99, ash: 990 });

      // Case A: un-enveloped future primary + valid v2 .bak -> must NOT re-parse .bak via isValidChecksummedEnvelopeRaw
      {
        const s = createMemoryStorage({
          [META_SAVE_KEY]: v99Unenv,
          [META_SAVE_BACKUP_KEY]: v2Raw,
        });
        const parseSpy = vi.spyOn(JSON, 'parse');
        const res = saveMetaSaveWithRaw(s, nextSave);
        expect(res.result.ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
        expect(parseSpy).toHaveBeenCalledTimes(2);
        parseSpy.mockRestore();
      }

      // Case B: authoritative v2 primary + un-enveloped future .bak -> must NOT re-parse primary via isAuthoritativePrimaryRaw
      {
        const s = createMemoryStorage({
          [META_SAVE_KEY]: v2Raw,
          [META_SAVE_BACKUP_KEY]: v99Unenv,
        });
        const parseSpy = vi.spyOn(JSON, 'parse');
        const res = saveMetaSaveWithRaw(s, nextSave);
        expect(res.result.ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
        expect(parseSpy).toHaveBeenCalledTimes(2);
        parseSpy.mockRestore();
      }

      // Case C: authoritative v0 primary + un-enveloped future .bak -> must NOT re-parse primary
      {
        const s = createMemoryStorage({
          [META_SAVE_KEY]: v0Raw,
          [META_SAVE_BACKUP_KEY]: v99Unenv,
        });
        const parseSpy = vi.spyOn(JSON, 'parse');
        const res = saveMetaSaveWithRaw(s, nextSave);
        expect(res.result.ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
        expect(parseSpy).toHaveBeenCalledTimes(2);
        parseSpy.mockRestore();
      }

      // Case D: distinct un-enveloped v98 primary + un-enveloped v99 .bak -> 2 parses total (not 4), archives v99
      {
        const s = createMemoryStorage({
          [META_SAVE_KEY]: v98Unenv,
          [META_SAVE_BACKUP_KEY]: v99Unenv,
        });
        const parseSpy = vi.spyOn(JSON, 'parse');
        const res = saveMetaSaveWithRaw(s, nextSave);
        expect(res.result.ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Unenv);
        expect(parseSpy).toHaveBeenCalledTimes(2);
        parseSpy.mockRestore();
      }
    });

    it('verifies backup envelope at most once in loadMetaSaveWithRaw when mirroring future primary or failing over from un-enveloped v0', () => {
      const realJsonParse = JSON.parse;
      const futurePayload = { schemaVersion: 99, ash: 900, totalAshEarned: 900 };
      const futurePrimaryRaw = JSON.stringify({
        v: 99,
        checksum: computeMetaChecksum(futurePayload),
        payload: futurePayload,
      });

      const backupPayload = {
        ...createDefaultMetaSaveData(),
        ash: 120,
        totalAshEarned: 120,
        verifyProbe: 1,
      };
      const backupRaw = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: computeMetaChecksum(backupPayload),
        payload: backupPayload,
      });

      // Subcase 1: enveloped future primary + valid v2 .bak -> .bak verifyMetaEnvelope called ONLY ONCE
      {
        let backupVerifyCount = 0;
        const parseSpy = vi.spyOn(JSON, 'parse').mockImplementation((text: string) => {
          const parsed: unknown = realJsonParse(text);
          if (text === backupRaw && typeof parsed === 'object' && parsed !== null) {
            const payload = (parsed as { payload: Record<string, unknown> }).payload;
            Object.defineProperty(payload, 'verifyProbe', {
              enumerable: true,
              configurable: true,
              get() {
                backupVerifyCount += 1;
                return 1;
              },
            });
          }
          return parsed;
        });

        const storage = createMemoryStorage({
          [META_SAVE_KEY]: futurePrimaryRaw,
          [META_SAVE_BACKUP_KEY]: backupRaw,
        });
        const loaded = loadMetaSaveWithRaw(storage);
        expect(loaded.loadResult.status).toBe('ok');
        expect(loaded.loadResult.sourceVersion).toBe(99);
        expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(futurePrimaryRaw);
        expect(parseSpy).toHaveBeenCalledTimes(2);
        expect(backupVerifyCount).toBe(1);
        parseSpy.mockRestore();
      }

      // Subcase 2: un-enveloped v0 primary + valid v2 .bak -> branch 1b falls through to branch 2 with ONLY 1 verifyMetaEnvelope on .bak
      {
        let backupVerifyCount = 0;
        const v0PrimaryRaw = JSON.stringify({ version: 0, ash: 50 });
        const parseSpy = vi.spyOn(JSON, 'parse').mockImplementation((text: string) => {
          const parsed: unknown = realJsonParse(text);
          if (text === backupRaw && typeof parsed === 'object' && parsed !== null) {
            const payload = (parsed as { payload: Record<string, unknown> }).payload;
            Object.defineProperty(payload, 'verifyProbe', {
              enumerable: true,
              configurable: true,
              get() {
                backupVerifyCount += 1;
                return 1;
              },
            });
          }
          return parsed;
        });

        const storage = createMemoryStorage({
          [META_SAVE_KEY]: v0PrimaryRaw,
          [META_SAVE_BACKUP_KEY]: backupRaw,
        });
        const loaded = loadMetaSaveWithRaw(storage, { readOnly: true });
        expect(loaded.loadResult.status).toBe('recovered_from_backup');
        expect(loaded.loadResult.data.ash).toBe(120);
        expect(parseSpy).toHaveBeenCalledTimes(2);
        expect(backupVerifyCount).toBe(1);
        parseSpy.mockRestore();
      }
    });

    it('skips future-archive parsing completely in saveMetaSaveWithRaw when knownCurrentRaw matches primary & .bak and future.bak is null', () => {
      const storage = createMemoryStorage();
      const initial = migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 });
      const firstSave = saveMetaSaveWithRaw(storage, initial);
      expect(firstSave.result.ok).toBe(true);
      const knownCurrentRaw = firstSave.encoded;

      // Fast path: 0 JSON.parse calls when primary === .bak === knownCurrentRaw and future.bak === null
      const parseSpy = vi.spyOn(JSON, 'parse');
      const updated = migrateAndSanitizeMetaSave({ ash: 175, totalAshEarned: 175 });
      const fastSave = saveMetaSaveWithRaw(storage, updated, { knownCurrentRaw });
      expect(fastSave.result.ok).toBe(true);
      expect(fastSave.result.primarySaved).toBe(true);
      expect(fastSave.result.backupSaved).toBe(true);
      expect(parseSpy).toHaveBeenCalledTimes(0);
      expect(storage.getItem(META_SAVE_KEY)).toBe(fastSave.encoded);
      expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(fastSave.encoded);

      // Safety fallback: if another tab wrote a v99 future save to primary, fast path MUST NOT trigger
      const futurePayload = { schemaVersion: 99, ash: 999, totalAshEarned: 999 };
      const v99Env = JSON.stringify({
        v: 99,
        checksum: computeMetaChecksum(futurePayload),
        payload: futurePayload,
      });
      storage.setItem(META_SAVE_KEY, v99Env);
      parseSpy.mockClear();

      const afterExternal = saveMetaSaveWithRaw(
        storage,
        migrateAndSanitizeMetaSave({ ash: 200, totalAshEarned: 200 }),
        { knownCurrentRaw: fastSave.encoded },
      );
      expect(afterExternal.result.ok).toBe(true);
      expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Env);
      expect(parseSpy).toHaveBeenCalled();

      // Safety fallback: empty / null knownCurrentRaw does NOT trigger fast path
      const sEmptyOpt = createMemoryStorage({
        [META_SAVE_KEY]: v99Env,
        [META_SAVE_BACKUP_KEY]: v99Env,
      });
      const resNullOpt = saveMetaSaveWithRaw(sEmptyOpt, updated, { knownCurrentRaw: null });
      expect(resNullOpt.result.ok).toBe(true);
      expect(sEmptyOpt.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Env);

      const sBlankOpt = createMemoryStorage({
        [META_SAVE_KEY]: v99Env,
        [META_SAVE_BACKUP_KEY]: v99Env,
      });
      const resBlankOpt = saveMetaSaveWithRaw(sBlankOpt, updated, { knownCurrentRaw: '' });
      expect(resBlankOpt.result.ok).toBe(true);
      expect(sBlankOpt.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Env);
    });

    it('rejects unverified/forged future-schema knownCurrentRaw values and still archives future saves verbatim', () => {
      const nextSave = migrateAndSanitizeMetaSave({ ash: 250, totalAshEarned: 250 });

      const v99Payload = { schemaVersion: 99, ash: 999, totalAshEarned: 999 };
      const v99Env = JSON.stringify({
        v: 99,
        checksum: computeMetaChecksum(v99Payload),
        payload: v99Payload,
      });

      const v3Payload = { schemaVersion: 3, ash: 333, totalAshEarned: 333 };
      const v2WrapV3Raw = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: computeMetaChecksum(v3Payload),
        payload: v3Payload,
      });

      const unenvV99Raw = JSON.stringify({ schemaVersion: 99, ash: 888 });

      // Even if loadMetaSaveWithRaw / inspectExternalMetaSave has seen these future saves,
      // they MUST NEVER enter the verified current-schema fast-path set
      for (const futureRaw of [v99Env, v2WrapV3Raw, unenvV99Raw]) {
        const storage = createMemoryStorage({
          [META_SAVE_KEY]: futureRaw,
          [META_SAVE_BACKUP_KEY]: futureRaw,
        });
        expect(inspectExternalMetaSave(storage)).toMatchObject({ status: 'future_version' });
        expect(loadMetaSaveWithRaw(storage, { readOnly: true }).loadResult.status).toBe('ok');

        const parseSpy = vi.spyOn(JSON, 'parse');
        const res = saveMetaSaveWithRaw(storage, nextSave, { knownCurrentRaw: futureRaw });
        expect(res.result.ok).toBe(true);
        expect(parseSpy).toHaveBeenCalled();
        expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(futureRaw);
        parseSpy.mockRestore();
      }

      // Conversely, a valid current-schema v2 save verified by loadMetaSaveWithRaw DOES enable the 0-parse fast path
      const manualV2Raw = JSON.stringify(
        createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 140, totalAshEarned: 140 })),
      );
      const loadedStorage = createMemoryStorage({
        [META_SAVE_KEY]: manualV2Raw,
        [META_SAVE_BACKUP_KEY]: manualV2Raw,
      });
      const loaded = loadMetaSaveWithRaw(loadedStorage);
      expect(loaded.loadResult.status).toBe('ok');
      expect(loaded.primaryRaw).toBe(manualV2Raw);

      const parseSpy = vi.spyOn(JSON, 'parse');
      const fastAfterLoad = saveMetaSaveWithRaw(loadedStorage, nextSave, {
        knownCurrentRaw: loaded.primaryRaw,
      });
      expect(fastAfterLoad.result.ok).toBe(true);
      expect(parseSpy).toHaveBeenCalledTimes(0);
    });
  });

  describe('3. canonicalStringify() shared-reference DAG exponential explosion & char budget guard', () => {
    it('throws RangeError fast when a shared-reference DAG exceeds the node cap or char cap', () => {
      // Depth-18 binary DAG has 2^18 = 262,144 leaf visits (> 100,000 node budget)
      let dag18: Record<string, unknown> = { leaf: 1 };
      for (let i = 0; i < 18; i += 1) {
        dag18 = { a: dag18, b: dag18 };
      }
      expect(() => canonicalStringify(dag18)).toThrow(RangeError);
      expect(() => canonicalStringify(dag18)).toThrow('canonical_stringify_budget_exceeded');

      // Low-node-count array of repeated huge strings exceeding 4,000,000 emitted chars
      const bigChunk = 'x'.repeat(100_000);
      const hugeCharPayload = Array.from({ length: 50 }, () => bigChunk);
      expect(() => canonicalStringify(hugeCharPayload)).toThrow(RangeError);
      expect(() => canonicalStringify(hugeCharPayload)).toThrow(
        'canonical_stringify_budget_exceeded',
      );
    });

    it('guards depth-30 branching object and array DAGs against OOM and returns invalid cleanly in verifyMetaEnvelope', () => {
      let objDag30: Record<string, unknown> = { leaf: 1 };
      for (let i = 0; i < 30; i += 1) {
        objDag30 = { a: objDag30, b: objDag30 };
      }
      let arrDag30: unknown[] = [1];
      for (let i = 0; i < 30; i += 1) {
        arrDag30 = [arrDag30, arrDag30];
      }

      const startMs = Date.now();
      expect(() => canonicalStringify(objDag30)).toThrow(RangeError);
      expect(() => canonicalStringify(arrDag30)).toThrow(RangeError);
      expect(() => computeMetaChecksum(objDag30)).toThrow(RangeError);
      expect(Date.now() - startMs).toBeLessThan(1000);

      // verifyMetaEnvelope catches the RangeError cleanly (inspectExternalMetaSave -> corrupted, loadMetaSave -> repaired_corrupt salvaging valid ash)
      const hostileEnvelope = {
        v: META_SAVE_SCHEMA_VERSION,
        checksum: '00000000',
        payload: {
          schemaVersion: META_SAVE_SCHEMA_VERSION,
          ash: 77,
          totalAshEarned: 77,
          bomb: objDag30,
        },
      };
      vi.spyOn(JSON, 'parse').mockReturnValue(hostileEnvelope);

      const storage = createMemoryStorage({ [META_SAVE_KEY]: '{"placeholder":true}' });
      expect(() => inspectExternalMetaSave(storage)).not.toThrow();
      expect(inspectExternalMetaSave(storage).status).toBe('corrupted');

      const loaded = loadMetaSave(storage, { readOnly: true });
      expect(loaded.status).toBe('repaired_corrupt');
      expect(loaded.data.ash).toBe(77);
    });

    it('guards sparse arrays, wide objects (>100k keys), oversized primitive strings (>4M chars), and hostile DAG inputs in saveMetaSaveWithRaw', () => {
      // Sparse array exceeding node budget
      const sparseArray = new Array<unknown>(1_000_000);
      expect(() => canonicalStringify(sparseArray)).toThrow(RangeError);
      expect(() => canonicalStringify(sparseArray)).toThrow('canonical_stringify_budget_exceeded');

      // Wide object with >100,000 keys
      const wideObj: Record<string, number> = {};
      for (let i = 0; i < 100_001; i += 1) {
        wideObj[`k${i}`] = 1;
      }
      expect(() => canonicalStringify(wideObj)).toThrow(RangeError);
      expect(() => canonicalStringify(wideObj)).toThrow('canonical_stringify_budget_exceeded');

      // Single >4,000,000-char primitive string fails fast before calling JSON.stringify
      const giantStr = 'a'.repeat(4_000_001);
      const stringifySpy = vi.spyOn(JSON, 'stringify');
      expect(() => canonicalStringify(giantStr)).toThrow(RangeError);
      expect(() => canonicalStringify({ payload: giantStr })).toThrow(RangeError);
      expect(stringifySpy).not.toHaveBeenCalledWith(giantStr);
      stringifySpy.mockRestore();

      // saveMetaSaveWithRaw handles hostile DAG input & serialization budget RangeError cleanly (no throw, existing storage intact)
      let objDag30: Record<string, unknown> = { leaf: 1 };
      for (let i = 0; i < 30; i += 1) {
        objDag30 = { a: objDag30, b: objDag30 };
      }
      const existingRaw = JSON.stringify(
        createMetaSaveEnvelope(migrateAndSanitizeMetaSave({ ash: 420, totalAshEarned: 420 })),
      );
      const storage = createMemoryStorage({
        [META_SAVE_KEY]: existingRaw,
        [META_SAVE_BACKUP_KEY]: existingRaw,
      });

      // Hostile DAG with a getter that triggers canonicalStringify(objDag30) during serialization -> returns ok: false cleanly
      const hostileDagData = {};
      Object.defineProperty(hostileDagData, 'ash', {
        enumerable: true,
        get() {
          canonicalStringify(objDag30);
          return 1;
        },
      });
      const dagSaveRes = saveMetaSaveWithRaw(storage, hostileDagData as unknown as MetaSaveData);
      expect(dagSaveRes.result.ok).toBe(false);
      expect(dagSaveRes.result.primarySaved).toBe(false);
      expect(dagSaveRes.result.backupSaved).toBe(false);
      expect(dagSaveRes.result.error).toContain('canonical_stringify_budget_exceeded');
      expect(dagSaveRes.encoded).toBe('');
      expect(storage.getItem(META_SAVE_KEY)).toBe(existingRaw);
      expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(existingRaw);
    });
  });
});

describe('Commit C1f: Fractional Future-Schema Envelope Verification & Mirrored Corrupt Salvage Fast-Path', () => {
  describe('1. [P1-2] verifyMetaEnvelope accepts finite fractional future versions (> current schema) and enforces own-property / legacy-integer checks', () => {
    it('recognizes, preserves verbatim, mirrors, and archives checksummed fractional future envelopes (v2.5 & v3.1) without entering VERIFIED_CURRENT_SCHEMA_RAWS', () => {
      const v25Payload = {
        schemaVersion: 2.5,
        ash: 500,
        totalAshEarned: 500,
        futureRelics: ['sun-core'],
      };
      const v25Raw = JSON.stringify({
        v: 2.5,
        checksum: computeMetaChecksum(v25Payload),
        payload: v25Payload,
      });

      const v31Payload = {
        schemaVersion: 3.1,
        ash: 720,
        totalAshEarned: 720,
        futureRelics: ['void-lens'],
      };
      const v31Raw = JSON.stringify({
        v: 3.1,
        checksum: computeMetaChecksum(v31Payload),
        payload: v31Payload,
      });

      // Envelope v: 2.5 wrapping integer schemaVersion: 2 payload also classifies as future 2.5
      const v25HeaderOnlyPayload = {
        schemaVersion: META_SAVE_SCHEMA_VERSION,
        ash: 410,
        totalAshEarned: 410,
        futureRelics: ['ember-prism'],
      };
      const v25HeaderOnlyRaw = JSON.stringify({
        v: 2.5,
        checksum: computeMetaChecksum(v25HeaderOnlyPayload),
        payload: v25HeaderOnlyPayload,
      });

      const nextV2Save = migrateAndSanitizeMetaSave({ ash: 180, totalAshEarned: 180 });

      for (const { version, ash, relic, raw } of [
        { version: 2.5, ash: 500, relic: 'sun-core', raw: v25Raw },
        { version: 3.1, ash: 720, relic: 'void-lens', raw: v31Raw },
        { version: 2.5, ash: 410, relic: 'ember-prism', raw: v25HeaderOnlyRaw },
      ]) {
        // 1. inspectExternalMetaSave classifies as future_version (primary & backup-only)
        const sInspect = createMemoryStorage({ [META_SAVE_KEY]: raw });
        expect(inspectExternalMetaSave(sInspect)).toEqual({
          status: 'future_version',
          version,
        });
        const sInspectBak = createMemoryStorage({ [META_SAVE_BACKUP_KEY]: raw });
        expect(inspectExternalMetaSave(sInspectBak)).toEqual({
          status: 'future_version',
          version,
        });

        // 2. loadMetaSave returns ok + exact fractional sourceVersion, preserves primary verbatim, mirrors to .bak verbatim
        const sLoad = createMemoryStorage({ [META_SAVE_KEY]: raw });
        const loaded = loadMetaSave(sLoad);
        expect(loaded.status).toBe('ok');
        expect(loaded.sourceVersion).toBe(version);
        expect(loaded.data.ash).toBe(ash);
        expect(sLoad.getItem(META_SAVE_KEY)).toBe(raw);
        expect(sLoad.getItem(META_SAVE_KEY)).toContain(relic);
        expect(sLoad.getItem(META_SAVE_BACKUP_KEY)).toBe(raw);

        // 3. saveMetaSave archives fractional future save verbatim to META_SAVE_FUTURE_BACKUP_KEY before writing v2
        const saved = saveMetaSave(sLoad, nextV2Save);
        expect(saved.ok).toBe(true);
        expect(sLoad.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(raw);
        expect(sLoad.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toContain(relic);

        // 4. saveMetaSaveWithRaw(..., { knownCurrentRaw: futureRaw }) MUST NEVER skip archiving
        const sKnown = createMemoryStorage({
          [META_SAVE_KEY]: raw,
          [META_SAVE_BACKUP_KEY]: raw,
        });
        expect(inspectExternalMetaSave(sKnown)).toEqual({ status: 'future_version', version });
        expect(loadMetaSaveWithRaw(sKnown, { readOnly: true }).loadResult.status).toBe('ok');

        const parseSpy = vi.spyOn(JSON, 'parse');
        const knownSaveRes = saveMetaSaveWithRaw(sKnown, nextV2Save, { knownCurrentRaw: raw });
        expect(knownSaveRes.result.ok).toBe(true);
        expect(parseSpy).toHaveBeenCalled();
        expect(sKnown.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(raw);
        parseSpy.mockRestore();
      }

      // 5. Failover from corrupt primary to valid v2.5 .bak restores v2.5 verbatim without downgrading
      const sFailover = createMemoryStorage({
        [META_SAVE_KEY]: '{corrupt-primary',
        [META_SAVE_BACKUP_KEY]: v25Raw,
      });
      const failoverLoaded = loadMetaSave(sFailover);
      expect(failoverLoaded.status).toBe('recovered_from_backup');
      expect(failoverLoaded.sourceVersion).toBe(2.5);
      expect(sFailover.getItem(META_SAVE_KEY)).toBe(v25Raw);
      expect(sFailover.getItem(META_SAVE_BACKUP_KEY)).toBe(v25Raw);

      // 6. Precedence between fractional future versions: v3.1 beats v2.5 in mirroring and archiving
      const sPrec = createMemoryStorage({
        [META_SAVE_KEY]: v25Raw,
        [META_SAVE_BACKUP_KEY]: v31Raw,
      });
      const precLoaded = loadMetaSave(sPrec);
      expect(precLoaded.status).toBe('ok');
      expect(precLoaded.sourceVersion).toBe(2.5);
      expect(sPrec.getItem(META_SAVE_BACKUP_KEY)).toBe(v31Raw);
      expect(saveMetaSave(sPrec, nextV2Save).ok).toBe(true);
      expect(sPrec.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v31Raw);

      // 7. Healthy v2 primary + valid v2.5 .bak archives v2.5 .bak before healing .bak to v2
      const v2Raw = JSON.stringify(createMetaSaveEnvelope(nextV2Save));
      const sHeal = createMemoryStorage({
        [META_SAVE_KEY]: v2Raw,
        [META_SAVE_BACKUP_KEY]: v25Raw,
      });
      const healLoaded = loadMetaSave(sHeal);
      expect(healLoaded.status).toBe('ok');
      expect(healLoaded.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
      expect(sHeal.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v25Raw);
      expect(sHeal.getItem(META_SAVE_BACKUP_KEY)).toBe(v2Raw);
    });

    it('strictly rejects malformed fractional/non-positive/non-finite envelope versions, tampered v2.5, and prototype-inherited envelopes', () => {
      const payload = { schemaVersion: 1, ash: 150, totalAshEarned: 150 };
      const checksum = computeMetaChecksum(payload);
      const nextV2Save = migrateAndSanitizeMetaSave({ ash: 90, totalAshEarned: 90 });

      // 1. Malformed JSON-serializable versions (<= META_SAVE_SCHEMA_VERSION non-integers or < 1)
      for (const badVersion of [0.5, 1.5, 0, -1, -2.5]) {
        const raw = JSON.stringify({ v: badVersion, checksum, payload });
        const s = createMemoryStorage({ [META_SAVE_KEY]: raw });
        expect(inspectExternalMetaSave(s)).toEqual({ status: 'corrupted' });
        const loaded = loadMetaSave(s, { readOnly: true });
        expect(loaded.status).toBe('repaired_corrupt');
        expect(saveMetaSave(s, nextV2Save).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
      }

      // 2. Non-finite envelope versions (NaN, +Infinity, -Infinity) via parsed objects
      for (const nonFiniteV of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        vi.spyOn(JSON, 'parse').mockReturnValue({
          v: nonFiniteV,
          checksum,
          payload,
        });
        const s = createMemoryStorage({ [META_SAVE_KEY]: '{"placeholder":true}' });
        expect(inspectExternalMetaSave(s)).toEqual({ status: 'corrupted' });
        const loaded = loadMetaSave(s, { readOnly: true });
        expect(loaded.status).toBe('repaired_corrupt');
        expect(saveMetaSave(s, nextV2Save).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
        vi.restoreAllMocks();
      }

      // 3. Tampered checksum on fractional future v2.5 envelope is rejected & NOT archived
      const tamperedV25Raw = JSON.stringify({
        v: 2.5,
        checksum: 'deadbeef',
        payload: { schemaVersion: 2.5, ash: 500, futureRelics: ['sun-core'] },
      });
      const sTampered = createMemoryStorage({ [META_SAVE_KEY]: tamperedV25Raw });
      expect(inspectExternalMetaSave(sTampered)).toEqual({ status: 'corrupted' });
      const loadedTampered = loadMetaSave(sTampered, { readOnly: true });
      expect(loadedTampered.status).toBe('repaired_corrupt');
      expect(loadedTampered.data.ash).toBe(500);
      expect(saveMetaSave(sTampered, nextV2Save).ok).toBe(true);
      expect(sTampered.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();

      // 4. Prototype-inherited envelopes ({ __proto__: { v, checksum, payload } } & partial inheritance)
      const v2Payload = { ...createDefaultMetaSaveData(), ash: 333, totalAshEarned: 333 };
      const v2Checksum = computeMetaChecksum(v2Payload);
      const v25Payload = { schemaVersion: 2.5, ash: 555, totalAshEarned: 555 };
      const v25Checksum = computeMetaChecksum(v25Payload);

      const protoCases: ReadonlyArray<{ readonly envelope: unknown; readonly expectedAsh: number }> =
        [
          {
            envelope: Object.create({
              v: META_SAVE_SCHEMA_VERSION,
              checksum: v2Checksum,
              payload: v2Payload,
            }),
            expectedAsh: 0,
          },
          {
            envelope: Object.create({
              v: 2.5,
              checksum: v25Checksum,
              payload: v25Payload,
            }),
            expectedAsh: 0,
          },
          {
            envelope: Object.assign(Object.create({ checksum: v2Checksum, payload: v2Payload }), {
              v: META_SAVE_SCHEMA_VERSION,
            }),
            expectedAsh: 0,
          },
          {
            envelope: Object.assign(Object.create({ v: META_SAVE_SCHEMA_VERSION }), {
              checksum: v2Checksum,
              payload: v2Payload,
            }),
            expectedAsh: 333,
          },
        ];
      for (const { envelope: protoEnvelope, expectedAsh } of protoCases) {
        vi.spyOn(JSON, 'parse').mockReturnValue(protoEnvelope);
        const s = createMemoryStorage({ [META_SAVE_KEY]: '{"placeholder":true}' });
        expect(inspectExternalMetaSave(s)).toEqual({ status: 'corrupted' });
        const loaded = loadMetaSave(s, { readOnly: true });
        expect(loaded.status).toBe('repaired_corrupt');
        expect(loaded.data.ash).toBe(expectedAsh);
        expect(saveMetaSave(s, nextV2Save).ok).toBe(true);
        expect(s.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBeNull();
        vi.restoreAllMocks();
      }
    });
  });

  describe('2. [P2-3] Mirrored corrupt save fast-path skips redundant mergeMonotonicMetaSave & JSON.parse', () => {
    it('loads mirrored tampered envelope (primary === backup) in 1 JSON.parse and 1 migration pass without redundant mergeMonotonicMetaSave', () => {
      const tamperedRaw = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'deadbeef',
        payload: { ash: 120, schemaVersion: META_SAVE_SCHEMA_VERSION },
      });
      const storage = createMemoryStorage({
        [META_SAVE_KEY]: tamperedRaw,
        [META_SAVE_BACKUP_KEY]: tamperedRaw,
      });

      const parseSpy = vi.spyOn(JSON, 'parse');
      const arrayFromSpy = vi.spyOn(Array, 'from');
      const loaded = loadMetaSave(storage, { readOnly: true });
      const parseCalls = parseSpy.mock.calls.length;
      const arrayFromCalls = arrayFromSpy.mock.calls.length;
      parseSpy.mockRestore();
      arrayFromSpy.mockRestore();

      expect(loaded.status).toBe('repaired_corrupt');
      expect(loaded.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
      expect(loaded.data.ash).toBe(120);
      expect(loaded.data.totalAshEarned).toBe(120);
      expect(parseCalls).toBe(1);
      // Single inspectAndMigrateMetaSave calls Array.from 2 times (turrets + cards);
      // redundant mergeMonotonicMetaSave would invoke 3 extra migrations + turret union (9 calls total).
      expect(arrayFromCalls).toBe(2);

      // Direct salvageCorruptedMetaSavePair(raw, raw) also deduplicates parse & skips mergeMonotonicMetaSave
      const directParseSpy = vi.spyOn(JSON, 'parse');
      const directArrayFromSpy = vi.spyOn(Array, 'from');
      const directMirrored = salvageCorruptedMetaSavePair(tamperedRaw, tamperedRaw);
      const directParseCalls = directParseSpy.mock.calls.length;
      const directArrayFromCalls = directArrayFromSpy.mock.calls.length;
      directParseSpy.mockRestore();
      directArrayFromSpy.mockRestore();

      const singleSide = salvageCorruptedMetaSavePair(tamperedRaw, null);
      expect(directMirrored).toEqual(singleSide);
      expect(directParseCalls).toBe(1);
      expect(directArrayFromCalls).toBe(2);
    });

    it('handles mirrored unsalvageable corrupt saves in 1 parse and preserves monotonic merge for distinct tampered primary & backup', () => {
      const unsalvageableRaw = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'deadbeef',
        payload: { unknownOnly: true },
      });
      const sUnsalvageable = createMemoryStorage({
        [META_SAVE_KEY]: unsalvageableRaw,
        [META_SAVE_BACKUP_KEY]: unsalvageableRaw,
      });
      const parseSpy = vi.spyOn(JSON, 'parse');
      const loadedUnsalvageable = loadMetaSave(sUnsalvageable, { readOnly: true });
      const parseCalls = parseSpy.mock.calls.length;
      parseSpy.mockRestore();

      expect(loadedUnsalvageable.status).toBe('repaired_corrupt');
      expect(loadedUnsalvageable.sourceVersion).toBe(0);
      expect(loadedUnsalvageable.data).toEqual(createDefaultMetaSaveData());
      expect(parseCalls).toBe(1);

      // Distinct tampered primary & backup MUST still monotonically merge both sides
      const tamperedPrimary = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'deadbeef',
        payload: {
          schemaVersion: META_SAVE_SCHEMA_VERSION,
          ash: 120,
          totalAshEarned: 120,
          unlockedTurretIds: ['ashrain'],
        },
      });
      const tamperedBackup = JSON.stringify({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'badc0ffe',
        payload: {
          schemaVersion: META_SAVE_SCHEMA_VERSION,
          ash: 90,
          totalAshEarned: 450,
          unlockedTurretIds: ['ashrain', 'ridgebreaker'],
          stats: { runsCompleted: 5, victories: 2, bestTide: 11, totalKills: 300 },
        },
      });
      const sDistinct = createMemoryStorage({
        [META_SAVE_KEY]: tamperedPrimary,
        [META_SAVE_BACKUP_KEY]: tamperedBackup,
      });
      const mergedLoaded = loadMetaSave(sDistinct, { readOnly: true });
      expect(mergedLoaded.status).toBe('repaired_corrupt');
      // main's Wave-31M primaryStrictlyStale prefers strictly newer backup ash (90) over stale primary (120)
      expect(mergedLoaded.data.ash).toBe(90);
      expect(mergedLoaded.data.totalAshEarned).toBe(450);
      expect(mergedLoaded.data.unlockedTurretIds).toContain('ridgebreaker');
      expect(mergedLoaded.data.stats.bestTide).toBe(11);
    });
  });
});

describe('Wave-7 Finding 5 [P2]: resolveUnlockedUpgradeCards & MetaProgressionStore.buildSimOptions Card Pool Guard', () => {
  const starterCardA = ALL_IMPLEMENTED_UPGRADE_CARDS.find(
    (card) => card.id === 'ballistics-trifurcate-prism',
  )!;
  const starterCardB = ALL_IMPLEMENTED_UPGRADE_CARDS.find(
    (card) => card.id === 'chassis-kill-vent',
  )!;
  const gatedColdBore = ALL_IMPLEMENTED_UPGRADE_CARDS.find(
    (card) => card.id === 'chassis-cold-bore-chamber',
  )!;
  const gatedBulwark = ALL_IMPLEMENTED_UPGRADE_CARDS.find(
    (card) => card.id === 'survival-recoil-bulwark',
  )!;

  it('skips null, undefined, sparse holes, throwing getters, missing ruleHook/draftPolicy, and inherited entries while preserving strict META_GATED_CARD_IDS filtering', () => {
    let throwingIdReads = 0;
    const throwingIdCard = {};
    Object.defineProperty(throwingIdCard, 'id', {
      enumerable: true,
      get() {
        throwingIdReads += 1;
        throw new Error('card_id_getter_boom');
      },
    });

    let throwingHookReads = 0;
    const throwingHookCard = { ...starterCardA, id: 'throwing-rule-hook-card' };
    Object.defineProperty(throwingHookCard, 'ruleHook', {
      enumerable: true,
      get() {
        throwingHookReads += 1;
        throw new Error('rule_hook_getter_boom');
      },
    });

    let toctouThrowReads = 0;
    const toctouThrowingIdCard = {
      ...starterCardA,
      get id(): string {
        toctouThrowReads += 1;
        if (toctouThrowReads === 1) {
          return 'toctou-throw-card';
        }
        throw new Error('toctou_second_id_read_boom');
      },
    };

    let toctouTypeReads = 0;
    const toctouBadTypeIdCard = {
      ...starterCardA,
      get id(): unknown {
        toctouTypeReads += 1;
        return toctouTypeReads === 1 ? 'toctou-bad-type-card' : 999;
      },
    };

    const missingRuleHookCard = {
      ...starterCardA,
      id: 'missing-rule-hook-card',
      ruleHook: undefined,
    };

    const nullEffectCard = {
      ...starterCardA,
      id: 'null-effect-card',
      ruleHook: { ...starterCardA.ruleHook, effects: [null] },
    };

    const missingDraftPolicyCard = {
      ...starterCardA,
      id: 'missing-draft-policy-card',
      draftPolicy: null,
    };

    const inheritedCard = Object.create(starterCardB);
    const futureCard: AnyUpgradeCardDef = {
      ...starterCardA,
      id: 'future-wave7-ungated-card',
      name: '未来测试卡',
    };

    // Build dirty pool with sparse holes + throwing array element getter + malformed cards + gated cards
    const dirtyPool: unknown[] = new Array(16);
    dirtyPool[0] = null;
    dirtyPool[1] = undefined;
    // index 2 intentionally left as a sparse hole
    dirtyPool[3] = throwingIdCard;
    dirtyPool[4] = throwingHookCard;
    dirtyPool[5] = toctouThrowingIdCard;
    dirtyPool[6] = toctouBadTypeIdCard;
    dirtyPool[7] = missingRuleHookCard;
    dirtyPool[8] = nullEffectCard;
    dirtyPool[9] = missingDraftPolicyCard;
    dirtyPool[10] = inheritedCard;
    let arrayElemGetterReads = 0;
    Object.defineProperty(dirtyPool, 11, {
      enumerable: true,
      get() {
        arrayElemGetterReads += 1;
        throw new Error('array_element_getter_boom');
      },
    });
    dirtyPool[12] = starterCardA;
    dirtyPool[13] = gatedColdBore;
    dirtyPool[14] = gatedBulwark;
    dirtyPool[15] = futureCard;

    // 1. Starter unlocks only: zero crash, all dirty + locked gated cards filtered out
    const starterResolved = resolveUnlockedUpgradeCards(
      STARTER_CARD_IDS,
      dirtyPool as unknown as readonly AnyUpgradeCardDef[],
    );
    expect(starterResolved).toEqual([starterCardA, futureCard]);
    expect(starterResolved[0]).toBe(starterCardA);
    expect(starterResolved[1]).toBe(futureCard);
    expect(throwingIdReads).toBe(1);
    expect(throwingHookReads).toBe(1);
    expect(toctouThrowReads).toBe(2);
    expect(toctouTypeReads).toBe(2);
    expect(arrayElemGetterReads).toBe(1);
    for (const card of starterResolved) {
      expect(META_GATED_CARD_IDS.has(card.id)).toBe(false);
    }

    // 2. Unlocking one gated card admits ONLY that gated card while keeping others locked
    toctouThrowReads = 0;
    toctouTypeReads = 0;
    const withColdBore = resolveUnlockedUpgradeCards(
      [...STARTER_CARD_IDS, gatedColdBore.id],
      dirtyPool as unknown as readonly AnyUpgradeCardDef[],
    );
    expect(withColdBore.map((c) => c.id)).toEqual([
      starterCardA.id,
      gatedColdBore.id,
      futureCard.id,
    ]);
    expect(withColdBore.map((c) => c.id)).not.toContain(gatedBulwark.id);
    expect(throwingIdReads).toBe(2);
    expect(throwingHookReads).toBe(2);
    expect(toctouThrowReads).toBe(2);
    expect(toctouTypeReads).toBe(2);
    expect(arrayElemGetterReads).toBe(2);

    // 3. Pure sparse arrays (Array(2)) & sparse arrays with prototype-inherited cards -> []
    expect(
      resolveUnlockedUpgradeCards(
        STARTER_CARD_IDS,
        new Array(2) as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).toEqual([]);
    const sparseWithProto = new Array(2);
    Object.setPrototypeOf(sparseWithProto, [starterCardA, starterCardB]);
    expect(
      resolveUnlockedUpgradeCards(
        STARTER_CARD_IDS,
        sparseWithProto as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).toEqual([]);
  });

  it('deduplicates cards by id first-come-first-served and does not let invalid cards shadow later valid cards with the same id', () => {
    const starterFirst: AnyUpgradeCardDef = { ...starterCardA, name: 'FIRST_COPY' };
    const starterSecond: AnyUpgradeCardDef = { ...starterCardA, name: 'SECOND_COPY' };
    const invalidSameIdAsB = { ...starterCardB, ruleHook: undefined };
    const gatedFirst: AnyUpgradeCardDef = { ...gatedColdBore, name: 'GATED_FIRST' };
    const gatedSecond: AnyUpgradeCardDef = { ...gatedColdBore, name: 'GATED_SECOND' };

    const pool = [
      starterFirst,
      starterSecond,
      invalidSameIdAsB,
      starterCardB,
      gatedFirst,
      gatedSecond,
    ] as unknown as readonly AnyUpgradeCardDef[];

    // Locked: keeps starterFirst (not starterSecond), keeps starterCardB (not shadowed by invalidSameIdAsB), excludes both gated duplicates
    const lockedResolved = resolveUnlockedUpgradeCards(STARTER_CARD_IDS, pool);
    expect(lockedResolved.map((c) => c.id)).toEqual([starterCardA.id, starterCardB.id]);
    expect(lockedResolved[0]).toBe(starterFirst);
    expect(lockedResolved[1]).toBe(starterCardB);

    // Unlocked: admits gatedFirst once and drops gatedSecond
    const unlockedResolved = resolveUnlockedUpgradeCards(
      [...STARTER_CARD_IDS, gatedColdBore.id],
      pool,
    );
    expect(unlockedResolved.map((c) => c.id)).toEqual([
      starterCardA.id,
      starterCardB.id,
      gatedColdBore.id,
    ]);
    expect(unlockedResolved[0]).toBe(starterFirst);
    expect(unlockedResolved[1]).toBe(starterCardB);
    expect(unlockedResolved[2]).toBe(gatedFirst);
  });

  it('handles non-array allCards, non-array or dirty unlockedCardIds, and hostile Proxies without crashing', () => {
    const validSubset: readonly AnyUpgradeCardDef[] = [starterCardA, gatedColdBore, starterCardB];

    // Non-array allCards -> []
    const nonArrayAllCards: readonly unknown[] = [
      null,
      123,
      'not-an-array',
      true,
      {},
      { length: 1, 0: starterCardA },
      new Set([starterCardA]),
    ];
    for (const badAllCards of nonArrayAllCards) {
      expect(() =>
        resolveUnlockedUpgradeCards(
          STARTER_CARD_IDS,
          badAllCards as unknown as readonly AnyUpgradeCardDef[],
        ),
      ).not.toThrow();
      expect(
        resolveUnlockedUpgradeCards(
          STARTER_CARD_IDS,
          badAllCards as unknown as readonly AnyUpgradeCardDef[],
        ),
      ).toEqual([]);
    }

    // Explicit undefined allCards falls back to default ALL_IMPLEMENTED_UPGRADE_CARDS
    expect(resolveUnlockedUpgradeCards(STARTER_CARD_IDS, undefined)).toEqual(
      resolveUnlockedUpgradeCards(STARTER_CARD_IDS),
    );

    // Non-array unlockedCardIds -> treated as empty unlock set (no crash, all gated cards stay locked)
    const nonArrayUnlockedIds: readonly unknown[] = [
      null,
      undefined,
      42,
      true,
      {},
      gatedColdBore.id, // iterable string must NOT be treated as an array of unlocked IDs
      new Set([gatedColdBore.id]),
    ];
    for (const badUnlocked of nonArrayUnlockedIds) {
      expect(() =>
        resolveUnlockedUpgradeCards(badUnlocked as unknown as readonly string[], validSubset),
      ).not.toThrow();
      expect(
        resolveUnlockedUpgradeCards(badUnlocked as unknown as readonly string[], validSubset).map(
          (c) => c.id,
        ),
      ).toEqual([starterCardA.id, starterCardB.id]);
    }

    // Dirty unlockedCardIds array with non-strings, sparse holes, and throwing element getter -> collects only valid strings
    const dirtyUnlocked: unknown[] = new Array(7);
    dirtyUnlocked[0] = null;
    dirtyUnlocked[1] = undefined;
    dirtyUnlocked[2] = 123;
    dirtyUnlocked[3] = { id: gatedBulwark.id };
    // index 4 intentionally sparse hole
    Object.defineProperty(dirtyUnlocked, 5, {
      enumerable: true,
      get() {
        throw new Error('unlocked_index_boom');
      },
    });
    dirtyUnlocked[6] = gatedColdBore.id;

    const resolvedFromDirtyUnlocked = resolveUnlockedUpgradeCards(
      dirtyUnlocked as unknown as readonly string[],
      [starterCardA, gatedColdBore, gatedBulwark],
    );
    expect(resolvedFromDirtyUnlocked.map((c) => c.id)).toEqual([
      starterCardA.id,
      gatedColdBore.id,
    ]);

    // Hostile Proxies wrapping arrays:
    // (a) throwing on length/get
    let hostileGetTrapHits = 0;
    const hostileLengthProxy = new Proxy([] as unknown[], {
      get() {
        hostileGetTrapHits += 1;
        throw new Error('proxy_get_boom');
      },
    });
    expect(() =>
      resolveUnlockedUpgradeCards(
        STARTER_CARD_IDS,
        hostileLengthProxy as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).not.toThrow();
    expect(
      resolveUnlockedUpgradeCards(
        STARTER_CARD_IDS,
        hostileLengthProxy as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).toEqual([]);
    expect(
      resolveUnlockedUpgradeCards(
        hostileLengthProxy as unknown as readonly string[],
        validSubset,
      ).map((c) => c.id),
    ).toEqual([starterCardA.id, starterCardB.id]);
    expect(hostileGetTrapHits).toBe(3);

    // (b) valid length but throwing on getOwnPropertyDescriptor (exercises hasOwnProperty.call try/catch)
    let descTrapHitsAllCards = 0;
    const hostileDescAllCardsProxy = new Proxy([starterCardA, starterCardB] as unknown[], {
      getOwnPropertyDescriptor() {
        descTrapHitsAllCards += 1;
        throw new Error('proxy_desc_boom');
      },
    });
    expect(
      resolveUnlockedUpgradeCards(
        STARTER_CARD_IDS,
        hostileDescAllCardsProxy as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).toEqual([]);
    expect(descTrapHitsAllCards).toBe(2);

    let descTrapHitsUnlocked = 0;
    const hostileDescUnlockedProxy = new Proxy([gatedColdBore.id] as unknown[], {
      getOwnPropertyDescriptor() {
        descTrapHitsUnlocked += 1;
        throw new Error('proxy_unlocked_desc_boom');
      },
    });
    expect(
      resolveUnlockedUpgradeCards(
        hostileDescUnlockedProxy as unknown as readonly string[],
        validSubset,
      ).map((c) => c.id),
    ).toEqual([starterCardA.id, starterCardB.id]);
    expect(descTrapHitsUnlocked).toBe(1);

    // Revoked Proxy (where Array.isArray itself throws TypeError)
    const revocable = Proxy.revocable([] as unknown[], {});
    revocable.revoke();
    expect(() =>
      resolveUnlockedUpgradeCards(
        STARTER_CARD_IDS,
        revocable.proxy as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).not.toThrow();
    expect(
      resolveUnlockedUpgradeCards(
        STARTER_CARD_IDS,
        revocable.proxy as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).toEqual([]);
    expect(
      resolveUnlockedUpgradeCards(
        revocable.proxy as unknown as readonly string[],
        validSubset,
      ).map((c) => c.id),
    ).toEqual([starterCardA.id, starterCardB.id]);
  });

  it('end-to-end MetaProgressionStore.buildSimOptions(dirtyCards) never crashes, filters/deduplicates deterministically, and feeds cleanly into createSimState', () => {
    const storage = createMemoryStorage();
    const store = new MetaProgressionStore(storage);

    const starterFirst: AnyUpgradeCardDef = { ...starterCardA, name: 'STORE_FIRST_A' };
    const starterDuplicate: AnyUpgradeCardDef = { ...starterCardA, name: 'STORE_DUP_A' };
    const gatedFirst: AnyUpgradeCardDef = { ...gatedColdBore, name: 'STORE_FIRST_GATED' };
    const gatedDuplicate: AnyUpgradeCardDef = { ...gatedColdBore, name: 'STORE_DUP_GATED' };
    const throwingCard = {};
    Object.defineProperty(throwingCard, 'id', {
      enumerable: true,
      get() {
        throw new Error('store_card_id_boom');
      },
    });

    const dirtyCards: unknown[] = new Array(10);
    dirtyCards[0] = null;
    dirtyCards[1] = undefined;
    // index 2 intentionally sparse hole
    dirtyCards[3] = throwingCard;
    dirtyCards[4] = { ...starterCardA, id: 'missing-rule-hook', ruleHook: undefined };
    dirtyCards[5] = starterFirst;
    dirtyCards[6] = starterDuplicate;
    dirtyCards[7] = gatedFirst;
    dirtyCards[8] = gatedDuplicate;
    dirtyCards[9] = gatedBulwark;

    // 1. Fresh store: zero crash, keeps only first valid ungated card, excludes all dirty/duplicate/locked cards
    const lockedOptsA = store.buildSimOptions(dirtyCards as unknown as readonly AnyUpgradeCardDef[]);
    const lockedOptsB = store.buildSimOptions(dirtyCards as unknown as readonly AnyUpgradeCardDef[]);
    expect(lockedOptsA).toEqual(lockedOptsB);
    expect(lockedOptsA.upgradeCards).toEqual([starterFirst]);
    expect(lockedOptsA.upgradeCards[0]).toBe(starterFirst);

    // Non-array allCards into buildSimOptions -> zero crash & empty upgradeCards
    expect(
      store.buildSimOptions(null as unknown as readonly AnyUpgradeCardDef[]).upgradeCards,
    ).toEqual([]);
    expect(
      store.buildSimOptions({} as unknown as readonly AnyUpgradeCardDef[]).upgradeCards,
    ).toEqual([]);

    // Feed buildSimOptions(dirtyCards) directly into createSimState -> zero crash & identical pool
    const simLocked = createSimState(202607, lockedOptsA);
    expect(resolveRegisteredCardPool(simLocked).map((c) => c.id)).toEqual([starterCardA.id]);

    // 2. Unlock chassis-cold-bore-chamber -> buildSimOptions admits gatedFirst once while keeping gatedBulwark locked
    store.resetForTesting({ ash: 200, totalAshEarned: 200 });
    expect(store.purchaseCard(gatedColdBore.id).ok).toBe(true);
    const unlockedOpts = store.buildSimOptions(
      dirtyCards as unknown as readonly AnyUpgradeCardDef[],
    );
    expect(unlockedOpts.upgradeCards.map((c) => c.id)).toEqual([
      starterCardA.id,
      gatedColdBore.id,
    ]);
    expect(unlockedOpts.upgradeCards[0]).toBe(starterFirst);
    expect(unlockedOpts.upgradeCards[1]).toBe(gatedFirst);

    const simUnlocked = createSimState(202607, unlockedOpts);
    expect(resolveRegisteredCardPool(simUnlocked).map((c) => c.id)).toEqual([
      starterCardA.id,
      gatedColdBore.id,
    ]);
  });
});

describe('Wave-11 P1-1 + Retro P2-6: Bounded Safe Array Iteration Against Huge Sparse Arrays & Hostile Proxy Length', () => {
  const starterCardA = ALL_IMPLEMENTED_UPGRADE_CARDS.find(
    (card) => card.id === 'ballistics-trifurcate-prism',
  )!;
  const starterCardB = ALL_IMPLEMENTED_UPGRADE_CARDS.find(
    (card) => card.id === 'chassis-kill-vent',
  )!;
  const gatedColdBore = ALL_IMPLEMENTED_UPGRADE_CARDS.find(
    (card) => card.id === 'chassis-cold-bore-chamber',
  )!;

  function createTrackedHugeLengthProxy<T>(
    target: T[],
    fakeLength: number,
  ): { readonly proxy: T[]; readonly getAccessCount: () => number } {
    let accessCount = 0;
    const proxy = new Proxy(target, {
      get(t, p, r) {
        accessCount += 1;
        if (p === 'length') {
          return fakeLength;
        }
        return Reflect.get(t, p, r);
      },
      getOwnPropertyDescriptor(t, p) {
        accessCount += 1;
        return Reflect.getOwnPropertyDescriptor(t, p);
      },
    });
    return { proxy, getAccessCount: () => accessCount };
  }

  it('bounds Proxy length scans across migrateAndSanitizeMetaSave, mergeMonotonicMetaSave, createMetaSaveEnvelope, resolveUnlockedUpgradeCards, and computeMetaMilestones, and processes sparse[200_000_000], new Array(2**32-1), and MAX_SAFE_INTEGER Proxy in < 200ms', () => {
    // Phase 1: Fast hostile-length Proxy probe (length = 100_000) verifying O(actual keys) access count (< 100)
    const migrateTurretProbe = createTrackedHugeLengthProxy(['ridgebreaker'], 100_000);
    const migrateCardProbe = createTrackedHugeLengthProxy([gatedColdBore.id], 100_000);
    const migratedFromProxy = migrateAndSanitizeMetaSave({
      ash: 120,
      unlockedTurretIds: migrateTurretProbe.proxy,
      unlockedCardIds: migrateCardProbe.proxy,
    });
    expect(migratedFromProxy.unlockedTurretIds).toContain('ridgebreaker');
    expect(migratedFromProxy.unlockedCardIds).toContain(gatedColdBore.id);
    expect(migrateTurretProbe.getAccessCount()).toBeLessThan(100);
    expect(migrateCardProbe.getAccessCount()).toBeLessThan(100);

    const mergeTurretProbe = createTrackedHugeLengthProxy(['mawbore'], 100_000);
    const mergeCardProbe = createTrackedHugeLengthProxy(['tide-glass-bounty'], 100_000);
    const mergedFromProxy = mergeMonotonicMetaSave(
      createDefaultMetaSaveData(),
      {
        ...createDefaultMetaSaveData(),
        unlockedTurretIds: mergeTurretProbe.proxy as unknown as MetaSaveData['unlockedTurretIds'],
        unlockedCardIds: mergeCardProbe.proxy,
      },
    );
    expect(mergedFromProxy.unlockedTurretIds).toContain('mawbore');
    expect(mergedFromProxy.unlockedCardIds).toContain('tide-glass-bounty');
    expect(mergeTurretProbe.getAccessCount()).toBeLessThan(100);
    expect(mergeCardProbe.getAccessCount()).toBeLessThan(100);

    const envTurretProbe = createTrackedHugeLengthProxy(['ashlance'], 100_000);
    const envCardProbe = createTrackedHugeLengthProxy([gatedColdBore.id], 100_000);
    const envFromProxy = createMetaSaveEnvelope({
      ...createDefaultMetaSaveData(),
      unlockedTurretIds: envTurretProbe.proxy as unknown as MetaSaveData['unlockedTurretIds'],
      unlockedCardIds: envCardProbe.proxy,
    });
    expect(envFromProxy.payload.unlockedTurretIds).toContain('ashlance');
    expect(envFromProxy.payload.unlockedCardIds).toContain(gatedColdBore.id);
    expect(envTurretProbe.getAccessCount()).toBeLessThan(100);
    expect(envCardProbe.getAccessCount()).toBeLessThan(100);

    const unlockedProbe = createTrackedHugeLengthProxy([gatedColdBore.id], 100_000);
    const allCardsProbe = createTrackedHugeLengthProxy(
      [starterCardA, gatedColdBore],
      100_000,
    );
    const resolvedFromProxy = resolveUnlockedUpgradeCards(
      unlockedProbe.proxy,
      allCardsProbe.proxy,
    );
    expect(resolvedFromProxy).toEqual([starterCardA, gatedColdBore]);
    expect(unlockedProbe.getAccessCount()).toBeLessThan(100);
    expect(allCardsProbe.getAccessCount()).toBeLessThan(100);

    const milestoneTurretProbe = createTrackedHugeLengthProxy(['ashrain', 'ridgebreaker'], 100_000);
    const milestoneCardProbe = createTrackedHugeLengthProxy([gatedColdBore.id], 100_000);
    const milestonesFromProxy = computeMetaMilestones({
      ...createDefaultMetaSaveData(),
      ash: 100,
      unlockedTurretIds: milestoneTurretProbe.proxy as unknown as MetaSaveData['unlockedTurretIds'],
      unlockedCardIds: milestoneCardProbe.proxy,
    });
    expect(milestonesFromProxy.unlockedTurretCount).toBe(2);
    expect(milestonesFromProxy.unlockedCardCount).toBe(1);
    expect(milestoneTurretProbe.getAccessCount()).toBeLessThan(100);
    expect(milestoneCardProbe.getAccessCount()).toBeLessThan(100);

    // Phase 2: Real huge sparse arrays (index 200_000_000), max-length empty array (2**32 - 1), and Number.MAX_SAFE_INTEGER Proxy
    const sparseTurrets: unknown[] = [];
    sparseTurrets[5_000] = 'mawbore';
    sparseTurrets[200_000_000] = 'ridgebreaker';

    const sparseCards: unknown[] = [];
    sparseCards[6_000] = 'tide-glass-bounty';
    sparseCards[200_000_000] = 'chassis-cold-bore-chamber';

    const sparseAllCards: unknown[] = [];
    const starterAFirst: AnyUpgradeCardDef = { ...starterCardA, name: 'SPARSE_FIRST_A' };
    const starterADup: AnyUpgradeCardDef = { ...starterCardA, name: 'SPARSE_DUP_A' };
    sparseAllCards[5_000] = starterAFirst;
    sparseAllCards[10_000] = gatedColdBore;
    sparseAllCards[200_000_000] = starterADup;
    sparseAllCards[200_000_001] = starterCardB;

    const hugeEmpty: unknown[] = new Array(2 ** 32 - 1);

    const proxyMaxSafeCards = new Proxy([starterCardA], {
      get(t, p, r) {
        if (p === 'length') {
          return Number.MAX_SAFE_INTEGER;
        }
        return Reflect.get(t, p, r);
      },
    });
    const proxyMaxSafeTurrets = new Proxy(['ashrain', 'tidereel'], {
      get(t, p, r) {
        if (p === 'length') {
          return Number.MAX_SAFE_INTEGER;
        }
        return Reflect.get(t, p, r);
      },
    });
    const proxyMaxSafeCardIds = new Proxy(['chassis-cold-bore-chamber'], {
      get(t, p, r) {
        if (p === 'length') {
          return Number.MAX_SAFE_INTEGER;
        }
        return Reflect.get(t, p, r);
      },
    });

    const startMs = Date.now();

    // 1. migrateAndSanitizeMetaSave
    const migratedSparse = migrateAndSanitizeMetaSave({
      ash: 150,
      unlockedTurretIds: sparseTurrets,
      unlockedCardIds: sparseCards,
    });
    expect(migratedSparse.unlockedTurretIds).toEqual(['ashrain', 'mawbore', 'ridgebreaker']);
    expect(migratedSparse.unlockedCardIds).toEqual([
      ...STARTER_CARD_IDS,
      'tide-glass-bounty',
      'chassis-cold-bore-chamber',
    ]);

    const migratedHugeEmpty = migrateAndSanitizeMetaSave({
      ash: 40,
      unlockedTurretIds: hugeEmpty,
      unlockedCardIds: hugeEmpty,
    });
    expect(migratedHugeEmpty.unlockedTurretIds).toEqual(['ashrain']);
    expect(migratedHugeEmpty.unlockedCardIds).toEqual([...STARTER_CARD_IDS]);

    const migratedMaxSafe = migrateAndSanitizeMetaSave({
      ash: 60,
      unlockedTurretIds: proxyMaxSafeTurrets,
      unlockedCardIds: proxyMaxSafeCardIds,
    });
    expect(migratedMaxSafe.unlockedTurretIds).toEqual(['ashrain', 'tidereel']);
    expect(migratedMaxSafe.unlockedCardIds).toContain('chassis-cold-bore-chamber');

    // 2. mergeMonotonicMetaSave
    const mergedSparse = mergeMonotonicMetaSave(
      {
        ...createDefaultMetaSaveData(),
        unlockedTurretIds: hugeEmpty as unknown as MetaSaveData['unlockedTurretIds'],
        unlockedCardIds: hugeEmpty as unknown as MetaSaveData['unlockedCardIds'],
      },
      {
        ...createDefaultMetaSaveData(),
        unlockedTurretIds: sparseTurrets as unknown as MetaSaveData['unlockedTurretIds'],
        unlockedCardIds: sparseCards as unknown as MetaSaveData['unlockedCardIds'],
      },
    );
    expect(mergedSparse.unlockedTurretIds).toEqual(['ashrain', 'mawbore', 'ridgebreaker']);
    expect(mergedSparse.unlockedCardIds).toContain('tide-glass-bounty');
    expect(mergedSparse.unlockedCardIds).toContain('chassis-cold-bore-chamber');

    // 3. createMetaSaveEnvelope
    const envSparse = createMetaSaveEnvelope({
      ...createDefaultMetaSaveData(),
      unlockedTurretIds: sparseTurrets as unknown as MetaSaveData['unlockedTurretIds'],
      unlockedCardIds: sparseCards as unknown as MetaSaveData['unlockedCardIds'],
    });
    expect(envSparse.checksum).toMatch(/^[0-9a-f]{8}$/);
    expect(envSparse.payload.unlockedTurretIds).toEqual(['ashrain', 'mawbore', 'ridgebreaker']);
    expect(envSparse.payload.unlockedCardIds).toContain('chassis-cold-bore-chamber');

    const envMaxSafe = createMetaSaveEnvelope({
      ...createDefaultMetaSaveData(),
      unlockedTurretIds: proxyMaxSafeTurrets as unknown as MetaSaveData['unlockedTurretIds'],
      unlockedCardIds: proxyMaxSafeCardIds as unknown as MetaSaveData['unlockedCardIds'],
    });
    expect(envMaxSafe.checksum).toMatch(/^[0-9a-f]{8}$/);
    expect(envMaxSafe.payload.unlockedTurretIds).toEqual(['ashrain', 'tidereel']);

    // 4. resolveUnlockedUpgradeCards (ascending first-come-first-served deduplication on sparse arrays + MAX_SAFE_INTEGER Proxy)
    const resolvedSparse = resolveUnlockedUpgradeCards(
      sparseCards as unknown as readonly string[],
      sparseAllCards as unknown as readonly AnyUpgradeCardDef[],
    );
    expect(resolvedSparse.map((c) => c.id)).toEqual([
      starterCardA.id,
      gatedColdBore.id,
      starterCardB.id,
    ]);
    expect(resolvedSparse[0]).toBe(starterAFirst);

    expect(
      resolveUnlockedUpgradeCards(
        hugeEmpty as unknown as readonly string[],
        hugeEmpty as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).toEqual([]);

    expect(
      resolveUnlockedUpgradeCards(
        proxyMaxSafeCardIds as unknown as readonly string[],
        proxyMaxSafeCards as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).toEqual([starterCardA]);

    // 5. computeMetaMilestones (sparse arrays, hugeEmpty, MAX_SAFE_INTEGER Proxy, and non-array/null defense)
    const milestonesSparse = computeMetaMilestones({
      ...createDefaultMetaSaveData(),
      ash: 100,
      unlockedTurretIds: sparseTurrets as unknown as MetaSaveData['unlockedTurretIds'],
      unlockedCardIds: sparseCards as unknown as MetaSaveData['unlockedCardIds'],
    });
    expect(milestonesSparse.unlockedTurretCount).toBe(2);
    expect(milestonesSparse.unlockedCardCount).toBe(2);

    const milestonesHugeEmpty = computeMetaMilestones({
      ...createDefaultMetaSaveData(),
      ash: 50,
      unlockedTurretIds: hugeEmpty as unknown as MetaSaveData['unlockedTurretIds'],
      unlockedCardIds: hugeEmpty as unknown as MetaSaveData['unlockedCardIds'],
    });
    expect(milestonesHugeEmpty.unlockedTurretCount).toBe(0);
    expect(milestonesHugeEmpty.unlockedCardCount).toBe(0);

    const milestonesMaxSafe = computeMetaMilestones({
      ...createDefaultMetaSaveData(),
      ash: 50,
      unlockedTurretIds: proxyMaxSafeTurrets as unknown as MetaSaveData['unlockedTurretIds'],
      unlockedCardIds: proxyMaxSafeCardIds as unknown as MetaSaveData['unlockedCardIds'],
    });
    expect(milestonesMaxSafe.unlockedTurretCount).toBe(2);
    expect(milestonesMaxSafe.unlockedCardCount).toBe(1);

    const milestonesNullFields = computeMetaMilestones({
      ...createDefaultMetaSaveData(),
      unlockedTurretIds: null as unknown as MetaSaveData['unlockedTurretIds'],
      unlockedCardIds: { bad: true } as unknown as MetaSaveData['unlockedCardIds'],
    });
    expect(milestonesNullFields.unlockedTurretCount).toBe(0);
    expect(milestonesNullFields.unlockedCardCount).toBe(0);

    expect(Date.now() - startMs).toBeLessThan(200);
  });

  it('exits collectValidTurrets early once all 6 canonical turrets are collected and safely handles throwing/non-array/hostile ownKeys inputs', () => {
    let readPastAllSix = 0;
    const turretsWithTailTrap: unknown[] = [...TURRET_IDS];
    Object.defineProperty(turretsWithTailTrap, TURRET_IDS.length, {
      enumerable: true,
      get() {
        readPastAllSix += 1;
        return 'ashrain';
      },
    });
    const migratedAllSix = migrateAndSanitizeMetaSave({
      unlockedTurretIds: turretsWithTailTrap,
    });
    expect(migratedAllSix.unlockedTurretIds.length).toBe(TURRET_IDS.length);
    expect(readPastAllSix).toBe(0);

    // Hostile throwing ownKeys Proxy on slow path (length > 4096) never crashes
    const throwingOwnKeysProxy = new Proxy([] as unknown[], {
      get(t, p, r) {
        if (p === 'length') {
          return 50_000;
        }
        return Reflect.get(t, p, r);
      },
      ownKeys() {
        throw new Error('hostile_own_keys_boom');
      },
    });
    expect(() =>
      migrateAndSanitizeMetaSave({
        ash: 80,
        unlockedTurretIds: throwingOwnKeysProxy,
        unlockedCardIds: throwingOwnKeysProxy,
      }),
    ).not.toThrow();
    expect(
      resolveUnlockedUpgradeCards(
        throwingOwnKeysProxy as unknown as readonly string[],
        throwingOwnKeysProxy as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).toEqual([]);
    expect(() =>
      computeMetaMilestones({
        ...createDefaultMetaSaveData(),
        unlockedTurretIds: throwingOwnKeysProxy as unknown as MetaSaveData['unlockedTurretIds'],
        unlockedCardIds: throwingOwnKeysProxy as unknown as MetaSaveData['unlockedCardIds'],
      }),
    ).not.toThrow();

    // Unsorted / non-canonical ownKeys Proxy on slow path sorts numeric indices ascending and ignores non-canonical / out-of-range keys
    const unsortedOwnKeysProxy = new Proxy([] as unknown[], {
      get(t, p, r) {
        if (p === 'length') {
          return 10_000;
        }
        if (p === '5000') {
          return 'ridgebreaker';
        }
        if (p === '10') {
          return 'mawbore';
        }
        if (p === '01' || p === '10000' || p === 'foo') {
          return 'ashlance';
        }
        return Reflect.get(t, p, r);
      },
      ownKeys() {
        return ['01', 'foo', '10000', '5000', '10', 'length'];
      },
      getOwnPropertyDescriptor(t, p) {
        if (p === '01' || p === 'foo' || p === '10000' || p === '5000' || p === '10') {
          return { enumerable: true, configurable: true, value: 'ignored' };
        }
        return Reflect.getOwnPropertyDescriptor(t, p);
      },
    });
    const migratedUnsorted = migrateAndSanitizeMetaSave({
      unlockedTurretIds: unsortedOwnKeysProxy,
    });
    expect(migratedUnsorted.unlockedTurretIds).toEqual(['ashrain', 'mawbore', 'ridgebreaker']);

    // Hostile Proxy returning 20,000 keys from ownKeys is capped at MAX_SPARSE_SCAN_KEYS (8192) element reads
    const twentyKKeys = Array.from({ length: 20_000 }, (_, i) => String(i));
    twentyKKeys.push('length');
    let floodIndexReads = 0;
    const floodOwnKeysProxy = new Proxy([] as unknown[], {
      get(t, p, r) {
        if (p === 'length') {
          return 100_000;
        }
        if (typeof p === 'string' && /^\d+$/.test(p)) {
          floodIndexReads += 1;
          return null;
        }
        return Reflect.get(t, p, r);
      },
      ownKeys() {
        return twentyKKeys;
      },
      getOwnPropertyDescriptor(t, p) {
        if (typeof p === 'string' && /^\d+$/.test(p)) {
          return { enumerable: true, configurable: true, value: null };
        }
        return Reflect.getOwnPropertyDescriptor(t, p);
      },
    });
    expect(
      resolveUnlockedUpgradeCards(
        STARTER_CARD_IDS,
        floodOwnKeysProxy as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).toEqual([]);
    expect(floodIndexReads).toBe(8192);
  });

  it('Wave-11 P2-1: enforces ECMA-262 array index/length upper bounds, caps Object.getOwnPropertyNames raw key scan without descriptor amplification, scans len=5000 dense arrays completely, and skips prototype properties on slow path', () => {
    // 1. Proxy with length: Number.MAX_SAFE_INTEGER MUST ignore out-of-ECMA-262-range & non-canonical keys
    //    ('4294967295', '4294967296', '-1', '1e5') without leaking any canonical turret IDs
    const maxSafeExpandoValues: Record<string, unknown> = {
      '0': 'tidereel',
      '4294967295': 'mawbore',
      '4294967296': 'ridgebreaker',
      '-1': 'ashlance',
      '1e5': 'cinderlob',
    };
    const maxSafeExpandoTurrets = new Proxy([] as unknown[], {
      get(t, p, r) {
        if (p === 'length') {
          return Number.MAX_SAFE_INTEGER;
        }
        if (typeof p === 'string' && Object.prototype.hasOwnProperty.call(maxSafeExpandoValues, p)) {
          return maxSafeExpandoValues[p];
        }
        return Reflect.get(t, p, r);
      },
      ownKeys() {
        return ['0', '4294967295', '4294967296', '-1', '1e5', 'length'];
      },
      getOwnPropertyDescriptor(t, p) {
        if (typeof p === 'string' && Object.prototype.hasOwnProperty.call(maxSafeExpandoValues, p)) {
          return { enumerable: true, configurable: true, value: maxSafeExpandoValues[p] };
        }
        return Reflect.getOwnPropertyDescriptor(t, p);
      },
    });
    const migratedExpando = migrateAndSanitizeMetaSave({
      ash: 50,
      unlockedTurretIds: maxSafeExpandoTurrets,
    });
    expect(migratedExpando.unlockedTurretIds).toEqual(['ashrain', 'tidereel']);
    expect(migratedExpando.unlockedTurretIds).not.toContain('mawbore');
    expect(migratedExpando.unlockedTurretIds).not.toContain('ridgebreaker');
    expect(migratedExpando.unlockedTurretIds).not.toContain('ashlance');
    expect(migratedExpando.unlockedTurretIds).not.toContain('cinderlob');

    const milestonesExpando = computeMetaMilestones({
      ...createDefaultMetaSaveData(),
      unlockedTurretIds: maxSafeExpandoTurrets as unknown as MetaSaveData['unlockedTurretIds'],
    });
    expect(milestonesExpando.unlockedTurretCount).toBe(1);

    // Closed upper bound: max valid ECMA-262 array index (0xfffffffe = 4294967294) MUST be accepted
    // while 0xffffffff (4294967295) is rejected
    const maxBoundaryValues: Record<string, unknown> = {
      '4294967294': 'cinderlob',
      '4294967295': 'mawbore',
    };
    const maxBoundaryTurrets = new Proxy([] as unknown[], {
      get(t, p, r) {
        if (p === 'length') {
          return Number.MAX_SAFE_INTEGER;
        }
        if (typeof p === 'string' && Object.prototype.hasOwnProperty.call(maxBoundaryValues, p)) {
          return maxBoundaryValues[p];
        }
        return Reflect.get(t, p, r);
      },
      ownKeys() {
        return ['4294967294', '4294967295', 'length'];
      },
      getOwnPropertyDescriptor(t, p) {
        if (typeof p === 'string' && Object.prototype.hasOwnProperty.call(maxBoundaryValues, p)) {
          return { enumerable: true, configurable: true, value: maxBoundaryValues[p] };
        }
        return Reflect.getOwnPropertyDescriptor(t, p);
      },
    });
    const migratedBoundary = migrateAndSanitizeMetaSave({
      ash: 50,
      unlockedTurretIds: maxBoundaryTurrets,
    });
    expect(migratedBoundary.unlockedTurretIds).toEqual(['ashrain', 'cinderlob']);
    expect(migratedBoundary.unlockedTurretIds).not.toContain('mawbore');

    const maxSafeExpandoCardValues: Record<string, unknown> = {
      '0': starterCardA,
      '4294967295': starterCardB,
      '4294967296': starterCardB,
      '-1': starterCardB,
      '1e5': starterCardB,
    };
    const maxSafeExpandoAllCards = new Proxy([] as unknown[], {
      get(t, p, r) {
        if (p === 'length') {
          return Number.MAX_SAFE_INTEGER;
        }
        if (
          typeof p === 'string' &&
          Object.prototype.hasOwnProperty.call(maxSafeExpandoCardValues, p)
        ) {
          return maxSafeExpandoCardValues[p];
        }
        return Reflect.get(t, p, r);
      },
      ownKeys() {
        return ['0', '4294967295', '4294967296', '-1', '1e5', 'length'];
      },
      getOwnPropertyDescriptor(t, p) {
        if (
          typeof p === 'string' &&
          Object.prototype.hasOwnProperty.call(maxSafeExpandoCardValues, p)
        ) {
          return { enumerable: true, configurable: true, value: maxSafeExpandoCardValues[p] };
        }
        return Reflect.getOwnPropertyDescriptor(t, p);
      },
    });
    expect(
      resolveUnlockedUpgradeCards(
        STARTER_CARD_IDS,
        maxSafeExpandoAllCards as unknown as readonly AnyUpgradeCardDef[],
      ).map((c) => c.id),
    ).toEqual([starterCardA.id]);

    // 2. Hostile Proxy with 20,000 non-index keys triggers ZERO getOwnPropertyDescriptor calls
    //    (Object.getOwnPropertyNames + rawKeyLimit cap) and non-enumerable own index matches fast path
    const nonIndexFloodKeys = Array.from({ length: 20_000 }, (_, i) => `expando_${i}`);
    nonIndexFloodKeys.push('length');
    let descriptorTrapCalls = 0;
    const nonIndexFloodProxy = new Proxy([] as unknown[], {
      get(t, p, r) {
        if (p === 'length') {
          return 100_000;
        }
        return Reflect.get(t, p, r);
      },
      ownKeys() {
        return nonIndexFloodKeys;
      },
      getOwnPropertyDescriptor(t, p) {
        descriptorTrapCalls += 1;
        return Reflect.getOwnPropertyDescriptor(t, p);
      },
    });
    expect(
      migrateAndSanitizeMetaSave({ unlockedTurretIds: nonIndexFloodProxy }).unlockedTurretIds,
    ).toEqual(['ashrain']);
    expect(descriptorTrapCalls).toBe(0);

    const nonEnumSlowTurrets: unknown[] = new Array(6_000);
    Object.defineProperty(nonEnumSlowTurrets, 5_000, {
      value: 'mawbore',
      enumerable: false,
      configurable: true,
    });
    expect(
      migrateAndSanitizeMetaSave({ unlockedTurretIds: nonEnumSlowTurrets }).unlockedTurretIds,
    ).toEqual(['ashrain', 'mawbore']);

    // 3. Legal dense array with len = 5000 (4096 < len <= 8192): first 4500 invalid/duplicate,
    //    index 4500 valid turret/card -> slow path scans completely without truncating at 4096
    const dense5000Turrets: unknown[] = new Array(5_000).fill('invalid-turret');
    for (let i = 0; i < 100; i += 1) {
      dense5000Turrets[i] = 'ashrain';
    }
    dense5000Turrets[4_500] = 'ridgebreaker';
    const migratedDense5000 = migrateAndSanitizeMetaSave({
      unlockedTurretIds: dense5000Turrets,
    });
    expect(migratedDense5000.unlockedTurretIds).toEqual(['ashrain', 'ridgebreaker']);

    const dense5000CardIds: unknown[] = new Array(5_000).fill('invalid-card-id');
    for (let i = 0; i < 100; i += 1) {
      dense5000CardIds[i] = STARTER_CARD_IDS[0];
    }
    dense5000CardIds[4_500] = 'tide-glass-bounty';
    const migratedDense5000Cards = migrateAndSanitizeMetaSave({
      unlockedCardIds: dense5000CardIds,
    });
    expect(migratedDense5000Cards.unlockedCardIds).toContain('tide-glass-bounty');

    const dense5000AllCards: unknown[] = new Array(5_000).fill(null);
    for (let i = 0; i < 100; i += 1) {
      dense5000AllCards[i] = starterCardA;
    }
    dense5000AllCards[4_500] = starterCardB;
    const resolvedDense5000 = resolveUnlockedUpgradeCards(
      STARTER_CARD_IDS,
      dense5000AllCards as unknown as readonly AnyUpgradeCardDef[],
    );
    expect(resolvedDense5000.map((c) => c.id)).toEqual([starterCardA.id, starterCardB.id]);

    const milestonesDense5000 = computeMetaMilestones({
      ...createDefaultMetaSaveData(),
      unlockedTurretIds: dense5000Turrets as unknown as MetaSaveData['unlockedTurretIds'],
      unlockedCardIds: dense5000CardIds as unknown as MetaSaveData['unlockedCardIds'],
    });
    expect(milestonesDense5000.unlockedTurretCount).toBe(2);
    expect(milestonesDense5000.unlockedCardCount).toBe(1);

    // 4. Slow path skips prototype properties (new Array(10_000) + Object.setPrototypeOf(..., ['ridgebreaker']))
    const protoSlowTurrets: unknown[] = new Array(10_000);
    Object.setPrototypeOf(protoSlowTurrets, ['ridgebreaker']);
    expect(protoSlowTurrets[0]).toBe('ridgebreaker');
    expect(
      migrateAndSanitizeMetaSave({ unlockedTurretIds: protoSlowTurrets }).unlockedTurretIds,
    ).toEqual(['ashrain']);

    const protoSlowCards: unknown[] = new Array(10_000);
    Object.setPrototypeOf(protoSlowCards, ['tide-glass-bounty']);
    expect(
      migrateAndSanitizeMetaSave({ unlockedCardIds: protoSlowCards }).unlockedCardIds,
    ).toEqual([...STARTER_CARD_IDS]);

    const protoSlowAllCards: unknown[] = new Array(10_000);
    Object.setPrototypeOf(protoSlowAllCards, [starterCardA]);
    expect(
      resolveUnlockedUpgradeCards(
        STARTER_CARD_IDS,
        protoSlowAllCards as unknown as readonly AnyUpgradeCardDef[],
      ),
    ).toEqual([]);

    const milestonesProtoSlow = computeMetaMilestones({
      ...createDefaultMetaSaveData(),
      unlockedTurretIds: protoSlowTurrets as unknown as MetaSaveData['unlockedTurretIds'],
      unlockedCardIds: protoSlowCards as unknown as MetaSaveData['unlockedCardIds'],
    });
    expect(milestonesProtoSlow.unlockedTurretCount).toBe(0);
    expect(milestonesProtoSlow.unlockedCardCount).toBe(0);
  });
});

describe('Wave-11 P1-2: Standard Unambiguous UTF-8 FNV-1a in computeMetaChecksum', () => {
  function legacySingleByteAsciiFnv1a(ascii: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < ascii.length; i += 1) {
      h = Math.imul(h ^ ascii.charCodeAt(i), 0x01000193) >>> 0;
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function referenceUtf8Fnv1a(text: string): string {
    const bytes = new TextEncoder().encode(text);
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i += 1) {
      h = Math.imul(h ^ bytes[i]!, 0x01000193) >>> 0;
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  it('prevents ASCII-vs-BMP and JSON-structural forgery collisions previously possible with undelimited UTF-16 byte feeding', () => {
    expect(computeMetaChecksum({ a: 'AA' })).not.toBe(computeMetaChecksum({ a: '\u4141' }));
    expect(computeMetaChecksum({ 'ash\u3a22\u2c30\u7822': '1' })).not.toBe(
      computeMetaChecksum({ ash: 0, x: '1' }),
    );

    // End-to-end envelope forgery check: checksum for spoofed BMP-key payload MUST NOT validate { ash: 0, x: '1' }
    const spoofChecksum = computeMetaChecksum({ 'ash\u3a22\u2c30\u7822': '1' });
    const forgedEnvelopeRaw = JSON.stringify({
      v: 99,
      checksum: spoofChecksum,
      payload: { ash: 0, x: '1' },
    });
    const sForged = createMemoryStorage({ [META_SAVE_KEY]: forgedEnvelopeRaw });
    expect(inspectExternalMetaSave(sForged)).toEqual({ status: 'corrupted' });
    expect(loadMetaSave(sForged, { readOnly: true }).status).toBe('repaired_corrupt');
  });

  it('produces deterministic 8-hex standard UTF-8 FNV-1a checksums across 2-byte, 3-byte, 4-byte surrogate pairs, and lone surrogates, and detects single-character tampering in verifyMetaEnvelope', () => {
    const unicodePayloads: ReadonlyArray<{
      readonly label: string;
      readonly payload: Record<string, unknown>;
      readonly tampered: Record<string, unknown>;
    }> = [
      {
        label: '2-byte Latin (é)',
        payload: { schemaVersion: 99, ash: 10, note: 'café' },
        tampered: { schemaVersion: 99, ash: 10, note: 'cafè' },
      },
      {
        label: '3-byte CJK (灰潮)',
        payload: { schemaVersion: 99, ash: 20, note: '灰潮' },
        tampered: { schemaVersion: 99, ash: 20, note: '灰烬' },
      },
      {
        label: '4-byte surrogate pair (🔥)',
        payload: { schemaVersion: 99, ash: 30, note: '🔥' },
        tampered: { schemaVersion: 99, ash: 30, note: '🚀' },
      },
      {
        label: 'lone high surrogate',
        payload: { schemaVersion: 99, ash: 40, note: '\ud83d' },
        tampered: { schemaVersion: 99, ash: 40, note: '\ud83e' },
      },
      {
        label: 'lone low surrogate',
        payload: { schemaVersion: 99, ash: 50, note: '\udd25' },
        tampered: { schemaVersion: 99, ash: 50, note: '\udd26' },
      },
    ];

    for (const entry of unicodePayloads) {
      const chk1 = computeMetaChecksum(entry.payload);
      const chk2 = computeMetaChecksum(entry.payload);
      expect(chk1).toMatch(/^[0-9a-f]{8}$/);
      expect(chk1).toBe(chk2);
      expect(chk1).toBe(referenceUtf8Fnv1a(canonicalStringify(entry.payload)));
      expect(computeMetaChecksum(entry.tampered)).not.toBe(chk1);

      // Valid envelope is accepted by verifyMetaEnvelope (via inspectExternalMetaSave & loadMetaSave)
      const validRaw = JSON.stringify({
        v: 99,
        checksum: chk1,
        payload: entry.payload,
      });
      const sValid = createMemoryStorage({ [META_SAVE_KEY]: validRaw });
      expect(inspectExternalMetaSave(sValid)).toEqual({ status: 'future_version', version: 99 });
      expect(loadMetaSave(sValid, { readOnly: true }).status).toBe('ok');

      // Single-character tampering in payload invalidates verifyMetaEnvelope
      const tamperedRaw = JSON.stringify({
        v: 99,
        checksum: chk1,
        payload: entry.tampered,
      });
      const sTampered = createMemoryStorage({ [META_SAVE_KEY]: tamperedRaw });
      expect(inspectExternalMetaSave(sTampered)).toEqual({ status: 'corrupted' });
      expect(loadMetaSave(sTampered, { readOnly: true }).status).toBe('repaired_corrupt');
    }

    // Lone high surrogate, lone low surrogate, and U+FFFD replacement character must be pairwise distinct
    const loneHighChk = computeMetaChecksum({ note: '\ud83d' });
    const loneLowChk = computeMetaChecksum({ note: '\udd25' });
    const replacementChk = computeMetaChecksum({ note: '\ufffd' });
    expect(loneHighChk).not.toBe(loneLowChk);
    expect(loneHighChk).not.toBe(replacementChk);
    expect(loneLowChk).not.toBe(replacementChk);
  });

  it('Wave-11 P2-2: encodes raw unescaped lone surrogates via 3-byte WTF-8 without colliding with U+FFFD', () => {
    function fnv1aOverBytes(bytes: readonly number[]): string {
      let h = 0x811c9dc5;
      for (let i = 0; i < bytes.length; i += 1) {
        h = Math.imul(h ^ bytes[i]!, 0x01000193) >>> 0;
      }
      return (h >>> 0).toString(16).padStart(8, '0');
    }

    function referenceWtf8Fnv1a(text: string): string {
      const bytes: number[] = [];
      for (let i = 0; i < text.length; i += 1) {
        const unit = text.charCodeAt(i);
        if (unit <= 0x7f) {
          bytes.push(unit);
        } else if (unit <= 0x7ff) {
          bytes.push(0xc0 | (unit >>> 6), 0x80 | (unit & 0x3f));
        } else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length) {
          const low = text.charCodeAt(i + 1);
          if (low >= 0xdc00 && low <= 0xdfff) {
            const cp = 0x10000 + ((unit - 0xd800) << 10) + (low - 0xdc00);
            i += 1;
            bytes.push(
              0xf0 | (cp >>> 18),
              0x80 | ((cp >>> 12) & 0x3f),
              0x80 | ((cp >>> 6) & 0x3f),
              0x80 | (cp & 0x3f),
            );
            continue;
          }
          bytes.push(0xe0 | (unit >>> 12), 0x80 | ((unit >>> 6) & 0x3f), 0x80 | (unit & 0x3f));
        } else {
          bytes.push(0xe0 | (unit >>> 12), 0x80 | ((unit >>> 6) & 0x3f), 0x80 | (unit & 0x3f));
        }
      }
      return fnv1aOverBytes(bytes);
    }

    const rawCases: ReadonlyArray<{
      readonly label: string;
      readonly rawCanonical: string;
      readonly expectedBytes: readonly number[];
    }> = [
      {
        label: 'quoted lone high surrogate U+D83D',
        rawCanonical: '"\ud83d"',
        expectedBytes: [0x22, 0xed, 0xa0, 0xbd, 0x22],
      },
      {
        label: 'trailing lone high surrogate U+D83D at end of string',
        rawCanonical: '\ud83d',
        expectedBytes: [0xed, 0xa0, 0xbd],
      },
      {
        label: 'quoted lone high surrogate U+D83E',
        rawCanonical: '"\ud83e"',
        expectedBytes: [0x22, 0xed, 0xa0, 0xbe, 0x22],
      },
      {
        label: 'quoted lone low surrogate U+DD25',
        rawCanonical: '"\udd25"',
        expectedBytes: [0x22, 0xed, 0xb4, 0xa5, 0x22],
      },
      {
        label: 'quoted U+FFFD replacement character',
        rawCanonical: '"\ufffd"',
        expectedBytes: [0x22, 0xef, 0xbf, 0xbd, 0x22],
      },
    ];

    const checksums = new Map<string, string>();
    const stringifySpy = vi.spyOn(JSON, 'stringify');
    try {
      for (const entry of rawCases) {
        stringifySpy.mockReturnValueOnce(entry.rawCanonical);
        const actual = computeMetaChecksum('wtf8-raw-surrogate-probe');
        const expectedFromRef = referenceWtf8Fnv1a(entry.rawCanonical);
        const expectedFromBytes = fnv1aOverBytes(entry.expectedBytes);
        expect(expectedFromRef).toBe(expectedFromBytes);
        expect(actual).toBe(expectedFromRef);
        checksums.set(entry.rawCanonical, actual);
      }
    } finally {
      stringifySpy.mockRestore();
    }

    // All 5 raw WTF-8 cases must be pairwise distinct and never collide with U+FFFD
    expect(new Set(checksums.values()).size).toBe(rawCases.length);
    const fffdChk = checksums.get('"\ufffd"')!;
    expect(checksums.get('"\ud83d"')).not.toBe(fffdChk);
    expect(checksums.get('\ud83d')).not.toBe(fffdChk);
    expect(checksums.get('"\ud83e"')).not.toBe(fffdChk);
    expect(checksums.get('"\udd25"')).not.toBe(fffdChk);
  });

  it('remains 100% bit-identical to legacy single-byte ASCII FNV-1a for all pure ASCII canonical payloads', () => {
    const asciiPayloads: readonly unknown[] = [
      createDefaultMetaSaveData(),
      migrateAndSanitizeMetaSave({
        ash: 420,
        totalAshEarned: 1200,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker', 'mawbore'],
        unlockedCardIds: [...STARTER_CARD_IDS, 'chassis-cold-bore-chamber'],
        bonusLevels: { hull_reinforce: 3, barrel_calibration: 2, cooling_manifold: 1, ash_salvage: 4 },
        stats: { runsCompleted: 12, victories: 4, bestTide: 20, totalKills: 3456 },
        onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      }),
      { a: 'AA', b: [0, 1, -1, true, false, null], c: 'ascii-only_0123456789!@#' },
    ];

    expect(computeMetaChecksum(asciiPayloads[0])).toBe('d1b5254a');
    for (const payload of asciiPayloads) {
      const canonical = canonicalStringify(payload);
      // Verify fixture is strictly ASCII
      for (let i = 0; i < canonical.length; i += 1) {
        expect(canonical.charCodeAt(i)).toBeLessThanOrEqual(0x7f);
      }
      expect(computeMetaChecksum(payload)).toBe(legacySingleByteAsciiFnv1a(canonical));
    }
  });
});

describe('Wave-16 / Wave-8 / Wave-17 Storage & Catalog Hardening Regression Suite', () => {
  it('1. [Wave-16 P1-1] prevents double-unwrapping verified v3/v2 envelopes with nested payload, preserves outer fields over empty inner payload, and single-reads TOCTOU Proxy payload', () => {
    // 1a. Valid checksummed v3 envelope whose payload itself contains envelope-shaped keys (`v` + nested `payload`)
    const v3InnerPayload = {
      schemaVersion: 3,
      ash: 500,
      totalAshEarned: 500,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      v: 1,
      payload: { dlcSeason: 1, ash: 0, selectedTurretId: 'ashrain' },
    };
    const v3NestedEnvRaw = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(v3InnerPayload),
      payload: v3InnerPayload,
    });

    const sV3Primary = createMemoryStorage({
      [META_SAVE_KEY]: v3NestedEnvRaw,
      [META_SAVE_BACKUP_KEY]: v3NestedEnvRaw,
    });
    const loadedV3 = loadMetaSave(sV3Primary, { readOnly: true });
    expect(loadedV3.status).toBe('ok');
    expect(loadedV3.sourceVersion).toBe(3);
    expect(loadedV3.data.ash).toBe(500);
    expect(loadedV3.data.selectedTurretId).toBe('ridgebreaker');
    expect(loadedV3.data.unlockedTurretIds).toContain('ridgebreaker');
    expect(inspectExternalMetaSave(sV3Primary)).toEqual({ status: 'future_version', version: 3 });

    // Backup failover for valid v3 envelope with nested payload
    const sV3Backup = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt',
      [META_SAVE_BACKUP_KEY]: v3NestedEnvRaw,
    });
    const recoveredV3 = loadMetaSave(sV3Backup, { readOnly: true });
    expect(recoveredV3.status).toBe('recovered_from_backup');
    expect(recoveredV3.data.ash).toBe(500);
    expect(recoveredV3.data.selectedTurretId).toBe('ridgebreaker');
    expect(recoveredV3.data.unlockedTurretIds).toContain('ridgebreaker');

    // 1b. Valid checksummed v2 envelope whose payload itself contains `checksum` + nested `payload`
    const v2InnerPayload = {
      ...createDefaultMetaSaveData(),
      ash: 500,
      totalAshEarned: 500,
      selectedTurretId: 'ridgebreaker' as const,
      unlockedTurretIds: ['ashrain', 'ridgebreaker'] as const,
      checksum: 'nested-meta-tag',
      payload: { ash: 0, note: 'nested-sub-object' },
    };
    const v2NestedEnvRaw = JSON.stringify({
      v: META_SAVE_SCHEMA_VERSION,
      checksum: computeMetaChecksum(v2InnerPayload),
      payload: v2InnerPayload,
    });

    const sV2Primary = createMemoryStorage({
      [META_SAVE_KEY]: v2NestedEnvRaw,
      [META_SAVE_BACKUP_KEY]: v2NestedEnvRaw,
    });
    const loadedV2 = loadMetaSave(sV2Primary, { readOnly: true });
    expect(loadedV2.status).toBe('ok');
    expect(loadedV2.data.ash).toBe(500);
    expect(loadedV2.data.selectedTurretId).toBe('ridgebreaker');
    expect(loadedV2.data.unlockedTurretIds).toContain('ridgebreaker');

    const extV2 = inspectExternalMetaSave(sV2Primary);
    expect(extV2.status).toBe('ok');
    if (extV2.status === 'ok') {
      expect(extV2.data.ash).toBe(500);
      expect(extV2.data.selectedTurretId).toBe('ridgebreaker');
      expect(extV2.data.unlockedTurretIds).toContain('ridgebreaker');
    }

    const sV2Backup = createMemoryStorage({
      [META_SAVE_KEY]: '{corrupt',
      [META_SAVE_BACKUP_KEY]: v2NestedEnvRaw,
    });
    const extV2Backup = inspectExternalMetaSave(sV2Backup);
    expect(extV2Backup.status).toBe('recovered_from_backup');
    if (extV2Backup.status === 'recovered_from_backup') {
      expect(extV2Backup.data.ash).toBe(500);
      expect(extV2Backup.data.selectedTurretId).toBe('ridgebreaker');
    }

    // 1c. Outer valid fields + inner empty/versioned/conflicting `payload` MUST NOT wipe outer progress
    const outerValidEmptyInner = {
      v: META_SAVE_SCHEMA_VERSION,
      checksum: 'broken-checksum',
      ash: 500,
      totalAshEarned: 500,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      payload: {},
    };
    const migratedOuter = migrateAndSanitizeMetaSave(outerValidEmptyInner);
    expect(migratedOuter.ash).toBe(500);
    expect(migratedOuter.selectedTurretId).toBe('ridgebreaker');
    expect(migratedOuter.unlockedTurretIds).toContain('ridgebreaker');

    const salvagedOuter = salvageCorruptedMetaSavePair(JSON.stringify(outerValidEmptyInner), null);
    expect(salvagedOuter.salvagedAnyField).toBe(true);
    expect(salvagedOuter.data.ash).toBe(500);
    expect(salvagedOuter.data.selectedTurretId).toBe('ridgebreaker');

    // Wave-16 R1 P1: direct migrateAndSanitizeMetaSave(v3InnerPayload / v2InnerPayload) and outer valid + inner `{ version: 1 }`
    const migratedV3Direct = migrateAndSanitizeMetaSave(v3InnerPayload);
    expect(migratedV3Direct.ash).toBe(500);
    expect(migratedV3Direct.selectedTurretId).toBe('ridgebreaker');
    expect(migratedV3Direct.unlockedTurretIds).toContain('ridgebreaker');

    const migratedV2Direct = migrateAndSanitizeMetaSave(v2InnerPayload);
    expect(migratedV2Direct.ash).toBe(500);
    expect(migratedV2Direct.selectedTurretId).toBe('ridgebreaker');
    expect(migratedV2Direct.unlockedTurretIds).toContain('ridgebreaker');

    const outerValidVersionedInner = {
      v: META_SAVE_SCHEMA_VERSION,
      checksum: 'broken-checksum',
      ash: 500,
      totalAshEarned: 500,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      payload: { version: 1, dlcSeason: 2 },
    };
    const migratedOuterVersioned = migrateAndSanitizeMetaSave(outerValidVersionedInner);
    expect(migratedOuterVersioned.ash).toBe(500);
    expect(migratedOuterVersioned.selectedTurretId).toBe('ridgebreaker');
    const salvagedOuterVersioned = salvageCorruptedMetaSavePair(
      JSON.stringify(outerValidVersionedInner),
      null,
    );
    expect(salvagedOuterVersioned.salvagedAnyField).toBe(true);
    expect(salvagedOuterVersioned.data.ash).toBe(500);
    expect(salvagedOuterVersioned.data.selectedTurretId).toBe('ridgebreaker');

    // 1d. Valid empty envelope `{ v: 2, checksum, payload: {} }` and tampered envelope with inner fields still unwrap cleanly
    const validEmptyEnv = {
      v: META_SAVE_SCHEMA_VERSION,
      checksum: computeMetaChecksum({}),
      payload: {},
    };
    expect(migrateAndSanitizeMetaSave(validEmptyEnv)).toEqual(createDefaultMetaSaveData());
    const sValidEmpty = createMemoryStorage({ [META_SAVE_KEY]: JSON.stringify(validEmptyEnv) });
    const loadedEmpty = loadMetaSave(sValidEmpty, { readOnly: true });
    expect(loadedEmpty.status).toBe('migrated');
    expect(loadedEmpty.data).toEqual(createDefaultMetaSaveData());

    const tamperedWithValidInner = {
      v: META_SAVE_SCHEMA_VERSION,
      checksum: 'tampered',
      payload: {
        ash: 320,
        totalAshEarned: 320,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      },
    };
    const salvagedInner = migrateAndSanitizeMetaSave(tamperedWithValidInner);
    expect(salvagedInner.ash).toBe(320);
    expect(salvagedInner.selectedTurretId).toBe('ridgebreaker');

    // 1e. TOCTOU Proxy: single-read `raw.payload` prevents double-read crash/wipe
    let toctouReads = 0;
    const toctouTarget: Record<string, unknown> = {
      v: META_SAVE_SCHEMA_VERSION,
      checksum: 'tampered',
      payload: {},
    };
    const toctouProxy = new Proxy(toctouTarget, {
      get(target, prop, receiver) {
        if (prop === 'payload') {
          toctouReads += 1;
          return toctouReads === 1
            ? {
                ash: 500,
                totalAshEarned: 500,
                selectedTurretId: 'ridgebreaker',
                unlockedTurretIds: ['ashrain', 'ridgebreaker'],
              }
            : null;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const migratedToctou = migrateAndSanitizeMetaSave(toctouProxy);
    expect(toctouReads).toBe(1);
    expect(migratedToctou.ash).toBe(500);
    expect(migratedToctou.selectedTurretId).toBe('ridgebreaker');
    expect(migratedToctou.unlockedTurretIds).toContain('ridgebreaker');

    // Throwing `payload` getter with valid outer fields skips reading `payload` altogether and preserves outer fields
    let throwingPayloadReads = 0;
    const throwingPayloadOuter: Record<string, unknown> = {
      v: META_SAVE_SCHEMA_VERSION,
      ash: 500,
      totalAshEarned: 500,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
    };
    Object.defineProperty(throwingPayloadOuter, 'payload', {
      enumerable: true,
      get() {
        throwingPayloadReads += 1;
        throw new Error('payload_getter_boom');
      },
    });
    const migratedThrowingPayload = migrateAndSanitizeMetaSave(throwingPayloadOuter);
    expect(throwingPayloadReads).toBe(0);
    expect(migratedThrowingPayload.ash).toBe(500);
    expect(migratedThrowingPayload.selectedTurretId).toBe('ridgebreaker');

    // Pure-envelope throwing `payload` getter, revoked Proxy `payload`, and throwing `v` getter never throw
    const pureThrowingPayloadEnv: Record<string, unknown> = {
      v: META_SAVE_SCHEMA_VERSION,
      checksum: 'tampered',
    };
    Object.defineProperty(pureThrowingPayloadEnv, 'payload', {
      enumerable: true,
      get() {
        throw new Error('pure_payload_boom');
      },
    });
    expect(migrateAndSanitizeMetaSave(pureThrowingPayloadEnv)).toEqual(createDefaultMetaSaveData());

    const revocablePayload = Proxy.revocable<Record<string, unknown>>({ ash: 500 }, {});
    revocablePayload.revoke();
    expect(
      migrateAndSanitizeMetaSave({
        v: META_SAVE_SCHEMA_VERSION,
        checksum: 'tampered',
        payload: revocablePayload.proxy,
      }),
    ).toEqual(createDefaultMetaSaveData());

    const pureThrowingVEnv: Record<string, unknown> = {
      checksum: 'tampered',
      payload: {
        ash: 320,
        totalAshEarned: 320,
        selectedTurretId: 'ridgebreaker',
        unlockedTurretIds: ['ashrain', 'ridgebreaker'],
      },
    };
    Object.defineProperty(pureThrowingVEnv, 'v', {
      enumerable: true,
      get() {
        throw new Error('pure_v_boom');
      },
    });
    const migratedThrowingV = migrateAndSanitizeMetaSave(pureThrowingVEnv);
    expect(migratedThrowingV.ash).toBe(320);
    expect(migratedThrowingV.selectedTurretId).toBe('ridgebreaker');
  });

  it('2. [Wave-16 P1-2] preserves primarySaved: true and 0 revision bump in MetaProgressionStore.syncFromStorage() after 32-slot LRU eviction and for >65KB pretty-printed v2 saves', () => {
    const baseData = migrateAndSanitizeMetaSave({
      ash: 300,
      totalAshEarned: 300,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
    });
    const canonicalRaw = JSON.stringify(createMetaSaveEnvelope(baseData));
    const prettyRaw = JSON.stringify(createMetaSaveEnvelope(baseData), null, 2);
    expect(prettyRaw).not.toBe(canonicalRaw);

    // 2a. 32-slot VERIFIED_CURRENT_SCHEMA_RAWS LRU eviction
    const backingEvict = createMemoryStorage({ [META_SAVE_KEY]: prettyRaw });
    const quotaEvictStorage: StorageLike = {
      getItem: (k) => backingEvict.getItem(k),
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
      removeItem: (k) => backingEvict.removeItem(k),
    };

    const evictStore = new MetaProgressionStore(quotaEvictStorage);
    expect(evictStore.getLoadStatus()).toBe('ok');
    expect(evictStore.getLastSaveResult()).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });

    // Evict `prettyRaw` from the 32-slot LRU cache via 35 unrelated saves
    const scratchStorage = createMemoryStorage();
    for (let i = 0; i < 35; i += 1) {
      const other = migrateAndSanitizeMetaSave({ ash: 1000 + i, totalAshEarned: 1000 + i });
      expect(saveMetaSaveWithRaw(scratchStorage, other).result.ok).toBe(true);
    }

    // Direct saveMetaSaveWithRaw: cache miss falls back to primaryValidCurrentEnvelope with 0 extra JSON.parse
    const parseSpyEvict = vi.spyOn(JSON, 'parse');
    const directEvictRes = saveMetaSaveWithRaw(quotaEvictStorage, baseData, {
      knownCurrentRaw: prettyRaw,
      skipPrimaryIfUnchanged: true,
      existingPrimaryMatchesData: true,
    });
    expect(directEvictRes.result).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });
    expect(directEvictRes.encoded).toBe(prettyRaw);
    expect(parseSpyEvict).toHaveBeenCalledTimes(1);
    parseSpyEvict.mockRestore();

    // Store steady-state retry: primarySaved stays true, 0 revision bump, 0 listener notifications
    const evictListener = vi.fn();
    evictStore.subscribe(evictListener);
    const evictRevBefore = evictStore.getRevision();
    expect(evictStore.syncFromStorage()).toBe(false);
    expect(evictStore.getLastSaveResult()).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });
    expect(evictStore.getRevision()).toBe(evictRevBefore);
    expect(evictListener).not.toHaveBeenCalled();

    // 2b. >65KB valid pretty-printed v2 save (never enters VERIFIED_CURRENT_SCHEMA_RAWS)
    const largePrettyRaw = prettyRaw.replace('{', `{\n${' '.repeat(66_000)}`);
    expect(largePrettyRaw.length).toBeGreaterThan(65_536);

    const backingLarge = createMemoryStorage({ [META_SAVE_KEY]: largePrettyRaw });
    const quotaLargeStorage: StorageLike = {
      getItem: (k) => backingLarge.getItem(k),
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
      removeItem: (k) => backingLarge.removeItem(k),
    };

    const largeStore = new MetaProgressionStore(quotaLargeStorage);
    expect(largeStore.getLoadStatus()).toBe('ok');
    expect(largeStore.getLastSaveResult()).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });

    const parseSpyLarge = vi.spyOn(JSON, 'parse');
    const directLargeRes = saveMetaSaveWithRaw(quotaLargeStorage, baseData, {
      knownCurrentRaw: largePrettyRaw,
      skipPrimaryIfUnchanged: true,
      existingPrimaryMatchesData: true,
    });
    expect(directLargeRes.result).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });
    expect(directLargeRes.encoded).toBe(largePrettyRaw);
    expect(parseSpyLarge).toHaveBeenCalledTimes(1);
    parseSpyLarge.mockRestore();

    const largeListener = vi.fn();
    largeStore.subscribe(largeListener);
    const largeRevBefore = largeStore.getRevision();
    expect(largeStore.syncFromStorage()).toBe(false);
    expect(largeStore.getLastSaveResult()).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });
    expect(largeStore.getRevision()).toBe(largeRevBefore);
    expect(largeListener).not.toHaveBeenCalled();

    // 2c. Negative security guard: tampered or future v99 knownCurrentRaw MUST still report primarySaved: false
    const futurePayload = { schemaVersion: 99, ash: 999, totalAshEarned: 999 };
    const futureRaw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(futurePayload),
      payload: futurePayload,
    });
    const tamperedRaw = prettyRaw.replace('"ash": 300', '"ash": 301');
    for (const invalidPrimary of [futureRaw, tamperedRaw]) {
      const backingInvalid = createMemoryStorage({ [META_SAVE_KEY]: invalidPrimary });
      const quotaInvalid: StorageLike = {
        getItem: (k) => backingInvalid.getItem(k),
        setItem: () => {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        },
        removeItem: (k) => backingInvalid.removeItem(k),
      };
      const res = saveMetaSaveWithRaw(quotaInvalid, baseData, {
        knownCurrentRaw: invalidPrimary,
        skipPrimaryIfUnchanged: true,
        existingPrimaryMatchesData: true,
      });
      expect(res.result).toMatchObject({
        ok: false,
        primarySaved: false,
        backupSaved: false,
      });
    }
  });

  it('3. [Wave-8 P2-1] keeps 0 JSON.parse fast path in saveMetaSaveWithRaw when knownCurrentRaw matches and future.bak already holds an archived future save', () => {
    const v99Payload = { schemaVersion: 99, ash: 999, totalAshEarned: 999, futureRelic: 'ember' };
    const v99Raw = JSON.stringify({
      v: 99,
      checksum: computeMetaChecksum(v99Payload),
      payload: v99Payload,
    });

    // 3a. Steady-state save with primary === .bak === knownCurrentRaw AND non-null future.bak
    const storage = createMemoryStorage({
      [META_SAVE_FUTURE_BACKUP_KEY]: v99Raw,
    });
    const initial = migrateAndSanitizeMetaSave({ ash: 100, totalAshEarned: 100 });
    const firstSave = saveMetaSaveWithRaw(storage, initial);
    expect(firstSave.result.ok).toBe(true);
    expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);

    const parseSpy = vi.spyOn(JSON, 'parse');
    const updated = migrateAndSanitizeMetaSave({ ash: 175, totalAshEarned: 175 });
    const secondSave = saveMetaSaveWithRaw(storage, updated, {
      knownCurrentRaw: firstSave.encoded,
    });
    expect(secondSave.result).toEqual({ ok: true, primarySaved: true, backupSaved: true });
    expect(parseSpy).toHaveBeenCalledTimes(0);
    expect(storage.getItem(META_SAVE_KEY)).toBe(secondSave.encoded);
    expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(secondSave.encoded);
    expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);

    // 3b. Distinct verified current-schema .bak (primary !== .bak, both verified) + non-null future.bak -> still 0 JSON.parse
    storage.setItem(META_SAVE_BACKUP_KEY, firstSave.encoded);
    parseSpy.mockClear();
    const thirdSave = saveMetaSaveWithRaw(
      storage,
      migrateAndSanitizeMetaSave({ ash: 220, totalAshEarned: 220 }),
      { knownCurrentRaw: secondSave.encoded },
    );
    expect(thirdSave.result).toEqual({ ok: true, primarySaved: true, backupSaved: true });
    expect(parseSpy).toHaveBeenCalledTimes(0);
    expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v99Raw);

    // 3c. Safety check: if external tab writes a higher v100 future save to primary, fast path MUST NOT trigger
    const v100Payload = { schemaVersion: 100, ash: 1200, totalAshEarned: 1200 };
    const v100Raw = JSON.stringify({
      v: 100,
      checksum: computeMetaChecksum(v100Payload),
      payload: v100Payload,
    });
    storage.setItem(META_SAVE_KEY, v100Raw);
    parseSpy.mockClear();
    const afterExternalFuture = saveMetaSaveWithRaw(
      storage,
      migrateAndSanitizeMetaSave({ ash: 260, totalAshEarned: 260 }),
      { knownCurrentRaw: thirdSave.encoded },
    );
    expect(afterExternalFuture.result.ok).toBe(true);
    expect(parseSpy).toHaveBeenCalled();
    expect(storage.getItem(META_SAVE_FUTURE_BACKUP_KEY)).toBe(v100Raw);
    parseSpy.mockRestore();

    // 3d. Safety check: SecurityError reading future.bak STILL refuses to write
    const blockedFutureStorage: StorageLike = {
      getItem: (k) => {
        if (k === META_SAVE_FUTURE_BACKUP_KEY) {
          throw new DOMException('Blocked future.bak', 'SecurityError');
        }
        return storage.getItem(k);
      },
      setItem: (k, v) => storage.setItem(k, v),
      removeItem: (k) => storage.removeItem(k),
    };
    const blockedRes = saveMetaSaveWithRaw(
      blockedFutureStorage,
      migrateAndSanitizeMetaSave({ ash: 300, totalAshEarned: 300 }),
      { knownCurrentRaw: afterExternalFuture.encoded },
    );
    expect(blockedRes.result.ok).toBe(false);
    expect(blockedRes.result.error).toContain('SecurityError');
  });

  it('4. [Wave-17 P2-3] guards computeMetaMilestones against null/undefined/non-object bonusLevels and prototype-inherited bonus levels', () => {
    const expectedTotalLevels = META_BONUSES.reduce((sum, def) => sum + def.maxLevel, 0);
    const base = { ...createDefaultMetaSaveData(), ash: 25 };

    // 4a. bonusLevels: null / undefined / non-object primitives never throw and yield bonusLevelsEarned === 0
    for (const badBonuses of [null, undefined, 42, 'invalid', true] as const) {
      const malformedState: MetaSaveData = {
        ...base,
        bonusLevels: badBonuses as unknown as MetaSaveData['bonusLevels'],
      };
      const milestones = computeMetaMilestones(malformedState);
      expect(milestones.bonusLevelsEarned).toBe(0);
      expect(milestones.bonusLevelsTotal).toBe(expectedTotalLevels);
      expect(milestones.affordableCount).toBe(META_BONUSES.length);
    }

    // 4b. Prototype-inherited bonusLevels (e.g. Object.create({ hull_reinforce: 5 })) MUST be ignored
    const inheritedBonuses = Object.create({
      hull_reinforce: 5,
      barrel_calibration: 4,
      cooling_manifold: 3,
      ash_salvage: 2,
    }) as MetaSaveData['bonusLevels'];
    const protoMilestones = computeMetaMilestones({
      ...base,
      bonusLevels: inheritedBonuses,
    });
    expect(protoMilestones.bonusLevelsEarned).toBe(0);
    expect(protoMilestones.bonusLevelsTotal).toBe(expectedTotalLevels);
    expect(protoMilestones.affordableCount).toBe(META_BONUSES.length);

    // 4c. Own properties still count while inherited siblings remain ignored
    const mixedBonuses = Object.create({
      hull_reinforce: 5,
      barrel_calibration: 4,
    }) as Record<string, number>;
    mixedBonuses.hull_reinforce = 2;
    const mixedMilestones = computeMetaMilestones({
      ...base,
      bonusLevels: mixedBonuses as unknown as MetaSaveData['bonusLevels'],
    });
    expect(mixedMilestones.bonusLevelsEarned).toBe(2);
    expect(mixedMilestones.bonusLevelsTotal).toBe(expectedTotalLevels);

    // 4d. Wave-16 R1 P2: state.bonusLevels MUST be read strictly once (TOCTOU safe) and accept null-prototype maps
    let bonusReads = 0;
    const toctouBonusState = {
      ...base,
      get bonusLevels() {
        bonusReads += 1;
        return bonusReads <= 3 ? {} : undefined;
      },
    } as unknown as MetaSaveData;
    const toctouMilestones = computeMetaMilestones(toctouBonusState);
    expect(bonusReads).toBe(1);
    expect(toctouMilestones.bonusLevelsEarned).toBe(0);

    const nullProtoBonuses = Object.create(null) as Record<string, number>;
    nullProtoBonuses.hull_reinforce = 3;
    const nullProtoMilestones = computeMetaMilestones({
      ...base,
      bonusLevels: nullProtoBonuses as unknown as MetaSaveData['bonusLevels'],
    });
    expect(nullProtoMilestones.bonusLevelsEarned).toBe(3);
  });
});

describe('Wave-20 Deep Retro Audit Fixes (#1, #5, #6)', () => {
  it('1. [Wave-20 #1 P1] unwraps envelope payload when outer only carries version/schemaVersion or invalid fields, while preserving outer valid fields with 0 payload reads and single-layer unwrap cap', () => {
    const innerPayload = {
      ash: 500,
      totalAshEarned: 500,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
    };

    // 1a. Valid checksummed envelopes with outer `schemaVersion: 2` or `version: 2` passed directly to migrateAndSanitizeMetaSave
    const envWithSchemaVersion = {
      v: META_SAVE_SCHEMA_VERSION,
      schemaVersion: META_SAVE_SCHEMA_VERSION,
      checksum: computeMetaChecksum(innerPayload),
      payload: innerPayload,
    };
    const migratedSchemaEnv = migrateAndSanitizeMetaSave(envWithSchemaVersion);
    expect(migratedSchemaEnv.ash).toBe(500);
    expect(migratedSchemaEnv.selectedTurretId).toBe('ridgebreaker');
    expect(migratedSchemaEnv.unlockedTurretIds).toContain('ridgebreaker');

    const envWithLegacyVersion = {
      v: META_SAVE_SCHEMA_VERSION,
      version: META_SAVE_SCHEMA_VERSION,
      checksum: computeMetaChecksum(innerPayload),
      payload: innerPayload,
    };
    const migratedLegacyVersionEnv = migrateAndSanitizeMetaSave(envWithLegacyVersion);
    expect(migratedLegacyVersionEnv.ash).toBe(500);
    expect(migratedLegacyVersionEnv.selectedTurretId).toBe('ridgebreaker');
    expect(migratedLegacyVersionEnv.unlockedTurretIds).toContain('ridgebreaker');

    // 1b. Corrupted envelopes with outer `version: 2` or `ash: null` salvage inner payload cleanly
    const corruptVersionEnvRaw = JSON.stringify({
      v: META_SAVE_SCHEMA_VERSION,
      version: META_SAVE_SCHEMA_VERSION,
      checksum: 'bad-checksum',
      payload: innerPayload,
    });
    const salvagedVersionEnv = salvageCorruptedMetaSavePair(corruptVersionEnvRaw, null);
    expect(salvagedVersionEnv.salvagedAnyField).toBe(true);
    expect(salvagedVersionEnv.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(salvagedVersionEnv.data.ash).toBe(500);
    expect(salvagedVersionEnv.data.selectedTurretId).toBe('ridgebreaker');
    expect(salvagedVersionEnv.data.unlockedTurretIds).toContain('ridgebreaker');

    const corruptNullAshEnvRaw = JSON.stringify({
      v: META_SAVE_SCHEMA_VERSION,
      checksum: 'bad-checksum',
      ash: null,
      payload: innerPayload,
    });
    const salvagedNullAshEnv = salvageCorruptedMetaSavePair(corruptNullAshEnvRaw, null);
    expect(salvagedNullAshEnv.salvagedAnyField).toBe(true);
    expect(salvagedNullAshEnv.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(salvagedNullAshEnv.data.ash).toBe(500);
    expect(salvagedNullAshEnv.data.selectedTurretId).toBe('ridgebreaker');
    expect(salvagedNullAshEnv.data.unlockedTurretIds).toContain('ridgebreaker');

    // Corrupted envelope with outer invalid `version` string must not drop `v: 2`; without `v` must fall back to inner schemaVersion
    const corruptInvalidOuterVerRaw = JSON.stringify({
      v: META_SAVE_SCHEMA_VERSION,
      version: 'corrupt',
      checksum: 'bad-checksum',
      payload: innerPayload,
    });
    const salvagedInvalidOuterVer = salvageCorruptedMetaSavePair(corruptInvalidOuterVerRaw, null);
    expect(salvagedInvalidOuterVer.salvagedAnyField).toBe(true);
    expect(salvagedInvalidOuterVer.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(salvagedInvalidOuterVer.data.ash).toBe(500);

    const corruptChecksumOnlyInnerVerRaw = JSON.stringify({
      checksum: 'bad-checksum',
      ash: null,
      payload: { schemaVersion: META_SAVE_SCHEMA_VERSION, ...innerPayload },
    });
    const salvagedInnerVer = salvageCorruptedMetaSavePair(corruptChecksumOnlyInnerVerRaw, null);
    expect(salvagedInnerVer.salvagedAnyField).toBe(true);
    expect(salvagedInnerVer.sourceVersion).toBe(META_SAVE_SCHEMA_VERSION);
    expect(salvagedInnerVer.data.ash).toBe(500);

    // Single-layer unwrap cap: outer `version: 2` + nested envelope inside `payload` MUST NOT double-unwrap
    const doubleNestedEnv = {
      v: META_SAVE_SCHEMA_VERSION,
      version: META_SAVE_SCHEMA_VERSION,
      checksum: 'bad-checksum',
      payload: {
        v: 1,
        checksum: 'nested-bad',
        payload: { ash: 999, totalAshEarned: 999 },
      },
    };
    expect(migrateAndSanitizeMetaSave(doubleNestedEnv).ash).toBe(0);

    // 1c. Outer `version: 2` + revoked Proxy `payload` or throwing `payload`/`v` getter never throws
    const revocablePayload = Proxy.revocable<Record<string, unknown>>(innerPayload, {});
    revocablePayload.revoke();
    expect(
      migrateAndSanitizeMetaSave({
        v: META_SAVE_SCHEMA_VERSION,
        version: META_SAVE_SCHEMA_VERSION,
        checksum: 'bad-checksum',
        payload: revocablePayload.proxy,
      }),
    ).toEqual(createDefaultMetaSaveData());

    const outerVersionThrowingPayload: Record<string, unknown> = {
      v: META_SAVE_SCHEMA_VERSION,
      version: META_SAVE_SCHEMA_VERSION,
      checksum: 'bad-checksum',
    };
    Object.defineProperty(outerVersionThrowingPayload, 'payload', {
      enumerable: true,
      get() {
        throw new Error('outer_version_payload_boom');
      },
    });
    expect(migrateAndSanitizeMetaSave(outerVersionThrowingPayload)).toEqual(
      createDefaultMetaSaveData(),
    );

    const outerVersionThrowingV: Record<string, unknown> = {
      version: META_SAVE_SCHEMA_VERSION,
      checksum: 'bad-checksum',
      payload: innerPayload,
    };
    Object.defineProperty(outerVersionThrowingV, 'v', {
      enumerable: true,
      get() {
        throw new Error('outer_version_v_boom');
      },
    });
    const migratedThrowingV = migrateAndSanitizeMetaSave(outerVersionThrowingV);
    expect(migratedThrowingV.ash).toBe(500);
    expect(migratedThrowingV.selectedTurretId).toBe('ridgebreaker');

    // 1d. Valid outer `ash: 500` + throwing `payload` getter STILL has `throwingPayloadReads === 0`
    let throwingPayloadReads = 0;
    const outerValidThrowingPayload: Record<string, unknown> = {
      v: META_SAVE_SCHEMA_VERSION,
      ash: 500,
      totalAshEarned: 500,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
    };
    Object.defineProperty(outerValidThrowingPayload, 'payload', {
      enumerable: true,
      get() {
        throwingPayloadReads += 1;
        throw new Error('should_never_read_payload');
      },
    });
    const migratedValidOuter = migrateAndSanitizeMetaSave(outerValidThrowingPayload);
    expect(throwingPayloadReads).toBe(0);
    expect(migratedValidOuter.ash).toBe(500);
    expect(migratedValidOuter.selectedTurretId).toBe('ridgebreaker');

    // 1e. Wave-20 R1 P1: pure envelope whose payload is non-object or throws on 1st read MUST NOT read payload a 2nd time
    for (const firstReadBehavior of ['null', 'throw'] as const) {
      let purePayloadReads = 0;
      const toctouPureEnv = new Proxy<Record<string, unknown>>(
        { v: META_SAVE_SCHEMA_VERSION, checksum: 'tampered', payload: null },
        {
          get(target, prop, receiver) {
            if (prop === 'payload') {
              purePayloadReads += 1;
              if (purePayloadReads === 1) {
                if (firstReadBehavior === 'throw') {
                  throw new Error('first_read_boom');
                }
                return null;
              }
              return { ash: 999, totalAshEarned: 999 };
            }
            return Reflect.get(target, prop, receiver);
          },
        },
      );
      const res = migrateAndSanitizeMetaSave(toctouPureEnv);
      expect(purePayloadReads).toBe(1);
      expect(res.ash).toBe(0);
    }

    // 1f. Additional R1 edges: raw.v = 0 + bad outer field, checksum-only + ash: null + double-nested cap, and outer rawSelectedTurretId preserved when inner payload is empty
    const v0BadOuterRaw = JSON.stringify({
      v: 0,
      checksum: 'bad',
      ash: null,
      payload: innerPayload,
    });
    const salvagedV0 = salvageCorruptedMetaSavePair(v0BadOuterRaw, null);
    expect(salvagedV0.salvagedAnyField).toBe(true);
    expect(salvagedV0.sourceVersion).toBe(0);
    expect(salvagedV0.data.ash).toBe(500);

    const checksumOnlyDoubleNestedRaw = JSON.stringify({
      checksum: 'bad',
      ash: null,
      payload: {
        v: 2,
        checksum: 'inner-bad',
        payload: { ash: 999, totalAshEarned: 999 },
      },
    });
    const salvagedDoubleCap = salvageCorruptedMetaSavePair(checksumOnlyDoubleNestedRaw, null);
    expect(salvagedDoubleCap.salvagedAnyField).toBe(false);
    expect(salvagedDoubleCap.data.ash).toBe(0);

    const outerTurretOnlyEmptyInnerRaw = JSON.stringify({
      v: META_SAVE_SCHEMA_VERSION,
      checksum: 'bad',
      selectedTurretId: 'ridgebreaker',
      payload: {},
    });
    const backupWithUnlockedRidgebreakerRaw = JSON.stringify({
      v: META_SAVE_SCHEMA_VERSION,
      checksum: 'bad',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
    });
    const salvagedTurretPair = salvageCorruptedMetaSavePair(
      outerTurretOnlyEmptyInnerRaw,
      backupWithUnlockedRidgebreakerRaw,
    );
    expect(salvagedTurretPair.salvagedAnyField).toBe(true);
    expect(salvagedTurretPair.data.selectedTurretId).toBe('ridgebreaker');
  });

  it('2. [Wave-20 #5 P2] backfills VERIFIED_CURRENT_SCHEMA_RAWS LRU in selectFutureArchivePayload so subsequent syncFromStorage / saveMetaSaveWithRaw hits 0 JSON.parse after eviction', () => {
    const baseData = migrateAndSanitizeMetaSave({
      ash: 340,
      totalAshEarned: 340,
      selectedTurretId: 'ridgebreaker',
      unlockedTurretIds: ['ashrain', 'ridgebreaker'],
    });
    const prettyRaw = JSON.stringify(createMetaSaveEnvelope(baseData), null, 2);
    const prevBackupData = migrateAndSanitizeMetaSave({
      ash: 280,
      totalAshEarned: 280,
      selectedTurretId: 'ashrain',
      unlockedTurretIds: ['ashrain'],
    });
    const distinctBackupRaw = JSON.stringify(createMetaSaveEnvelope(prevBackupData), null, 2);

    const backing = createMemoryStorage({
      [META_SAVE_KEY]: prettyRaw,
      [META_SAVE_BACKUP_KEY]: distinctBackupRaw,
    });
    const quotaStorage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
      removeItem: (k) => backing.removeItem(k),
    };

    const store = new MetaProgressionStore(quotaStorage);
    expect(store.getLoadStatus()).toBe('ok');
    expect(store.getLastSaveResult()).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });

    // Evict both `prettyRaw` and `distinctBackupRaw` from the 32-slot LRU via 35 unrelated saves
    const scratchStorage = createMemoryStorage();
    for (let i = 0; i < 35; i += 1) {
      const other = migrateAndSanitizeMetaSave({ ash: 2000 + i, totalAshEarned: 2000 + i });
      expect(saveMetaSaveWithRaw(scratchStorage, other).result.ok).toBe(true);
    }

    // 1st saveMetaSaveWithRaw() after LRU eviction: misses LRU, parses & verifies both slots, and MUST backfill LRU
    const firstParseSpy = vi.spyOn(JSON, 'parse');
    const firstRes = saveMetaSaveWithRaw(quotaStorage, baseData, {
      knownCurrentRaw: prettyRaw,
      skipPrimaryIfUnchanged: true,
      existingPrimaryMatchesData: true,
    });
    expect(firstParseSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(firstRes.result).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });
    firstParseSpy.mockRestore();

    // 2nd saveMetaSaveWithRaw() immediately after: both primary & distinct backup are now warm in LRU -> 0 JSON.parse
    const secondParseSpy = vi.spyOn(JSON, 'parse');
    const directRes = saveMetaSaveWithRaw(quotaStorage, baseData, {
      knownCurrentRaw: prettyRaw,
      skipPrimaryIfUnchanged: true,
      existingPrimaryMatchesData: true,
    });
    expect(directRes.result).toMatchObject({
      ok: false,
      primarySaved: true,
      backupSaved: false,
    });
    expect(secondParseSpy).toHaveBeenCalledTimes(0);
    // Idle syncFromStorage() also remains 0-parse O(1)
    expect(store.syncFromStorage()).toBe(false);
    expect(secondParseSpy).toHaveBeenCalledTimes(0);
    secondParseSpy.mockRestore();
  });

  it('3. [Wave-20 #6 P2] guards computeMetaMilestones against revoked Proxy bonusLevels and throwing bonus property traps while still ignoring array bonusLevels', () => {
    const expectedTotalLevels = META_BONUSES.reduce((sum, def) => sum + def.maxLevel, 0);
    const base = { ...createDefaultMetaSaveData(), ash: 25 };

    // 3a. Revoked Proxy bonusLevels never throws and yields bonusLevelsEarned === 0
    const revocableBonuses = Proxy.revocable(createDefaultMetaSaveData().bonusLevels, {});
    revocableBonuses.revoke();
    const revokedMilestones = computeMetaMilestones({
      ...base,
      bonusLevels: revocableBonuses.proxy,
    });
    expect(revokedMilestones.bonusLevelsEarned).toBe(0);
    expect(revokedMilestones.bonusLevelsTotal).toBe(expectedTotalLevels);
    expect(revokedMilestones.affordableCount).toBe(META_BONUSES.length);

    // 3b. bonusLevels with throwing property getter degrades failing keys safely without throwing
    const throwingGetterBonuses: Record<string, number> = {};
    for (const def of META_BONUSES) {
      Object.defineProperty(throwingGetterBonuses, def.id, {
        enumerable: true,
        get() {
          throw new Error(`bonus_getter_boom_${def.id}`);
        },
      });
    }
    const throwingGetterMilestones = computeMetaMilestones({
      ...base,
      bonusLevels: throwingGetterBonuses as unknown as MetaSaveData['bonusLevels'],
    });
    expect(throwingGetterMilestones.bonusLevelsEarned).toBe(0);
    expect(throwingGetterMilestones.bonusLevelsTotal).toBe(expectedTotalLevels);

    // Proxy whose `getOwnPropertyDescriptor` trap throws also never throws
    const throwingTrapBonuses = new Proxy(createDefaultMetaSaveData().bonusLevels, {
      getOwnPropertyDescriptor() {
        throw new Error('descriptor_trap_boom');
      },
    });
    const throwingTrapMilestones = computeMetaMilestones({
      ...base,
      bonusLevels: throwingTrapBonuses,
    });
    expect(throwingTrapMilestones.bonusLevelsEarned).toBe(0);
    expect(throwingTrapMilestones.bonusLevelsTotal).toBe(expectedTotalLevels);

    // Throwing state.bonusLevels getter itself never throws
    const throwingStateBonus = {
      ...base,
      get bonusLevels(): MetaSaveData['bonusLevels'] {
        throw new Error('state_bonus_levels_boom');
      },
    } as MetaSaveData;
    const throwingStateMilestones = computeMetaMilestones(throwingStateBonus);
    expect(throwingStateMilestones.bonusLevelsEarned).toBe(0);
    expect(throwingStateMilestones.bonusLevelsTotal).toBe(expectedTotalLevels);

    // 3c. Array with own bonus property (`Object.assign([], { hull_reinforce: 3 })`) MUST still be ignored
    const arrayBonuses = Object.assign([], { hull_reinforce: 3 });
    const arrayMilestones = computeMetaMilestones({
      ...base,
      bonusLevels: arrayBonuses as unknown as MetaSaveData['bonusLevels'],
    });
    expect(arrayMilestones.bonusLevelsEarned).toBe(0);
    expect(arrayMilestones.bonusLevelsTotal).toBe(expectedTotalLevels);
  });

  it('4. [Retro Audit Defect 1] fails closed without throwing canonical_stringify_budget_exceeded on oversized future envelope extra keys during load/save/archive checks', () => {
    const base = createDefaultMetaSaveData();
    const v2Data = migrateAndSanitizeMetaSave({ ...base, ash: 120, totalAshEarned: 120 });
    const v3Payload = { ...base, schemaVersion: 3, ash: 10, totalAshEarned: 10 };
    const v3Checksum = computeMetaChecksum(v3Payload);
    const oversizedFutureBak = JSON.stringify({
      v: 3,
      checksum: v3Checksum,
      payload: v3Payload,
      ext: new Array(100_001).fill(0),
    });
    const smallFutureArchive = JSON.stringify({
      v: 3,
      checksum: v3Checksum,
      payload: v3Payload,
      ext: [],
    });

    const storage = createMemoryStorage({
      [META_SAVE_KEY]: JSON.stringify(createMetaSaveEnvelope(v2Data)),
      [META_SAVE_BACKUP_KEY]: oversizedFutureBak,
      [META_SAVE_FUTURE_BACKUP_KEY]: smallFutureArchive,
    });

    expect(() => loadMetaSave(storage)).not.toThrow();
    const loaded = loadMetaSave(storage);
    expect(loaded.status).toBe('ok');
    expect(loaded.data.ash).toBe(120);
    // Conservative fail-closed: future_archive_conflict preserved, oversized backup NOT clobbered
    expect(loaded.persistResult?.ok).toBe(false);
    expect(loaded.persistResult?.error).toBe('future_archive_conflict');
    expect(storage.getItem(META_SAVE_BACKUP_KEY)).toBe(oversizedFutureBak);

    expect(() => saveMetaSave(storage, { ...v2Data, ash: 150, totalAshEarned: 150 })).not.toThrow();
    expect(() => new MetaProgressionStore(storage)).not.toThrow();
  });

  it('5. [Retro Audit Defect 4] retryPrimaryHeal() and retryBackupMirror() notify subscribers and bump revision when external sync yields loadStatusChanged === true with unchanged state', () => {
    // (a) retryPrimaryHeal() path: healthy store -> both slots corrupted -> sync arms pendingPrimaryHeal ->
    // disk changes to corrupt primary + valid .bak matching exact local state -> retryBackupMirror() (routes to retryPrimaryHeal)
    {
      const base = migrateAndSanitizeMetaSave({ ash: 180, totalAshEarned: 180 });
      const backing = createMemoryStorage();
      saveMetaSave(backing, base);
      const store = new MetaProgressionStore(backing);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(0);

      // Corrupt both keys & sync -> arms pendingPrimaryHeal while keeping lastSaveResult.ok === true
      backing.setItem(META_SAVE_KEY, '{bad1');
      backing.setItem(META_SAVE_BACKUP_KEY, '{bad1');
      store.syncFromStorage();
      expect(store.getLastSaveResult().ok).toBe(true);

      // Disk now becomes corrupt primary + valid .bak with exact same state
      backing.setItem(META_SAVE_KEY, '{bad2');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(base)));

      let notifications = 0;
      const unsub = store.subscribe(() => {
        notifications += 1;
      });
      const revBefore = store.getRevision();
      try {
        store.retryBackupMirror();
        expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
        expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
        expect(store.getRevision()).toBeGreaterThan(revBefore);
        expect(notifications).toBeGreaterThanOrEqual(1);
      } finally {
        unsub();
      }
    }

    // (b) retryBackupMirror() direct path: healthy store -> another tab writes valid primary + missing .bak ->
    // sync arms pendingBackupMirrorRaw with ok: true -> disk changes to corrupt primary + valid .bak matching local state ->
    // retryBackupMirror() MUST fire subscriber on loadStatusChanged === true!
    {
      const base = migrateAndSanitizeMetaSave({ ash: 210, totalAshEarned: 210 });
      const backing = createMemoryStorage();
      saveMetaSave(backing, base);
      const store = new MetaProgressionStore(backing);

      const updated = migrateAndSanitizeMetaSave({ ash: 240, totalAshEarned: 240 });
      backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(updated)));
      backing.removeItem(META_SAVE_BACKUP_KEY);
      expect(store.syncFromStorage()).toBe(true);
      expect(store.getLastSaveResult().ok).toBe(true);
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(0);

      backing.setItem(META_SAVE_KEY, '{bad_after_mirror_armed');
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(updated)));

      let notifications = 0;
      const unsub = store.subscribe(() => {
        notifications += 1;
      });
      const revBefore = store.getRevision();
      try {
        store.retryBackupMirror();
        expect(store.getLastRecoveredLoadStatus()).toBe('recovered_from_backup');
        expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
        expect(store.getRevision()).toBeGreaterThan(revBefore);
        expect(notifications).toBeGreaterThanOrEqual(1);
      } finally {
        unsub();
      }
    }
  });

  it('6. [Merge R1 Defect 1] flushPendingOrHealedState() bumps revision and notifies subscribers when loadStatus transitions migrated -> ok with ok:true preserved', () => {
    const backing = createMemoryStorage();
    // Legacy v0 save triggers boot migration (loadStatus === 'migrated', lastSaveResult.ok === true)
    backing.setItem(META_SAVE_KEY, JSON.stringify({ ash: 100, totalAshEarned: 100 }));
    const store = new MetaProgressionStore(backing);
    expect(store.getLoadStatus()).toBe('migrated');
    expect(store.getLastSaveResult().ok).toBe(true);

    // External storage deletes primary and writes a strictly stale valid v1 .bak ->
    // syncFromStorage() merges unchanged state (synced=false, loadStatusChanged=false, ok stays true),
    // then flushPendingOrHealedState() heals disk and flips loadStatus 'migrated' -> 'ok'.
    const staleV1 = migrateAndSanitizeMetaSave({ ash: 50, totalAshEarned: 50 });
    backing.removeItem(META_SAVE_KEY);
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify({ ...staleV1, schemaVersion: 1 }));

    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });
    const revBefore = store.getRevision();
    try {
      store.syncFromStorage();
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getRevision()).toBeGreaterThan(revBefore);
      expect(notifications).toBeGreaterThanOrEqual(1);
    } finally {
      unsub();
    }
  });

  it('7. [Merge R1 Defect 3] retryFuturePrimaryRestore() notifies subscribers and bumps revision when external sync yields loadStatusChanged === true with identical save failure flags', () => {
    const base = migrateAndSanitizeMetaSave({ ash: 180, totalAshEarned: 180 });
    const futurePayload = { ...base, schemaVersion: 3 };
    const futureRaw = JSON.stringify({
      v: 3,
      checksum: computeMetaChecksum(futurePayload),
      payload: futurePayload,
    });
    let failPrimaryWrite = true;
    const backing = createMemoryStorage();
    backing.setItem(META_SAVE_BACKUP_KEY, futureRaw);
    const guardedStorage: StorageLike = {
      getItem: (key) => backing.getItem(key),
      setItem: (key, value) => {
        if (failPrimaryWrite && key === META_SAVE_KEY) {
          throw new Error('storage_write_failed');
        }
        backing.setItem(key, value);
      },
      removeItem: (key) => backing.removeItem(key),
    };

    // Boot with missing primary + future .bak while primary writes fail -> arms pendingFuturePrimaryRestoreRaw
    // with lastSaveResult { ok: false, error: 'storage_write_failed', primarySaved: false, backupSaved: true }.
    const store = new MetaProgressionStore(guardedStorage);
    expect(store.getLoadStatus()).toBe('recovered_from_backup');
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastSaveResult().primarySaved).toBe(false);
    expect(store.getLastSaveResult().backupSaved).toBe(true);
    const seqBefore = store.getLastRecoveredLoadStatusSeq();

    // External disk now changes to corrupt primary + valid v2 .bak with identical state (ash: 180).
    // Primary writes still throw 'storage_write_failed' while .bak writes succeed ->
    // flush keeps identical { ok:false, error:'storage_write_failed', primarySaved:false, backupSaved:true },
    // so ONLY sync.loadStatusChanged === true reflects the new recovery seq!
    backing.setItem(META_SAVE_KEY, '{corrupt_primary_after_future_boot');
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(base)));

    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });
    const revBefore = store.getRevision();
    try {
      failPrimaryWrite = true;
      store.retryBackupMirror();
      expect(store.getLastRecoveredLoadStatusSeq()).toBeGreaterThan(seqBefore);
      expect(store.getRevision()).toBeGreaterThan(revBefore);
      expect(notifications).toBeGreaterThanOrEqual(1);
    } finally {
      unsub();
    }
  });

  it('8. [Supply UX Defect 1] stripping firstDefeatSupplyAsh reconciles store.lastRunSettlement (incl. reentrant syncFromStorage inside settleRun)', () => {
    // Part A: non-reentrant cross-tab sync strips firstDefeatSupplyAsh and reconciles lastRunSettlement
    {
      let blockWrites = true;
      const backing = createMemoryStorage();
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(storage);
      const initial = store.settleRun(
        { outcome: 'defeat', finalTide: 1, kills: 5 },
        { enableFirstDefeatSupply: true },
      );
      expect(initial.totalAshEarned).toBe(20);
      expect(initial.firstDefeatSupplyAsh).toBe(16);
      expect(initial.isNewBestTide).toBe(true);

      // Tab B writes existing veteran progress, then quota clears
      const veteran = migrateAndSanitizeMetaSave({
        ash: 100,
        totalAshEarned: 100,
        stats: { runsCompleted: 3, victories: 0, bestTide: 5, totalKills: 120 },
      });
      backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
      backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
      blockWrites = false;

      store.syncFromStorage();
      expect(store.getState().ash).toBe(104);
      const reconciled = store.getLastRunSettlement();
      expect(reconciled).not.toBeNull();
      expect(reconciled!.firstDefeatSupplyAsh).toBeUndefined();
      expect(reconciled!.totalAshEarned).toBe(4);
      expect(reconciled!.previousAsh).toBe(100);
      expect(reconciled!.newAshBalance).toBe(104);
      expect(reconciled!.prevBestTide).toBe(5);
      expect(reconciled!.newBestTide).toBe(5);
      expect(reconciled!.isNewBestTide).toBe(false);
    }

    // Part B: reentrant syncFromStorage() inside subscribe() during settleRun() returns reconciled settlement directly
    {
      let blockWrites = true;
      const backing = createMemoryStorage();
      const storage: StorageLike = {
        getItem: (k) => backing.getItem(k),
        setItem: (k, v) => {
          if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
          backing.setItem(k, v);
        },
        removeItem: (k) => backing.removeItem(k),
      };
      const store = new MetaProgressionStore(storage);
      let triggered = false;
      const unsub = store.subscribe(() => {
        if (triggered) return;
        triggered = true;
        const veteran = migrateAndSanitizeMetaSave({
          ash: 100,
          totalAshEarned: 100,
          stats: { runsCompleted: 3, victories: 0, bestTide: 5, totalKills: 120 },
        });
        backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
        backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
        blockWrites = false;
        store.syncFromStorage();
      });
      try {
        const returned = store.settleRun(
          { outcome: 'defeat', finalTide: 1, kills: 5 },
          { enableFirstDefeatSupply: true },
        );
        expect(store.getState().ash).toBe(104);
        expect(returned.firstDefeatSupplyAsh).toBeUndefined();
        expect(returned.totalAshEarned).toBe(4);
        expect(returned.newAshBalance).toBe(104);
        expect(returned.isNewBestTide).toBe(false);
      } finally {
        unsub();
      }
    }
  });

  it('9. [Supply UX Defect 4] un-salvageable cross-tab corruption with pending firstDefeatSupplyAsh records lastRecoveredLoadStatus=repaired_corrupt before healing to ok', () => {
    let blockWrites = true;
    const backing = createMemoryStorage();
    const storage: StorageLike = {
      getItem: (k) => backing.getItem(k),
      setItem: (k, v) => {
        if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };
    const store = new MetaProgressionStore(storage);
    const settled = store.settleRun(
      { outcome: 'defeat', finalTide: 1, kills: 5 },
      { enableFirstDefeatSupply: true },
    );
    expect(settled.firstDefeatSupplyAsh).toBe(16);
    expect(store.getState().ash).toBe(20);

    // Un-salvageable corruption in both keys + quota clears
    backing.setItem(META_SAVE_KEY, '{corrupt_primary');
    backing.setItem(META_SAVE_BACKUP_KEY, '{corrupt_backup');
    blockWrites = false;

    store.syncFromStorage();
    expect(store.getState().ash).toBe(4);
    expect(store.getLoadStatus()).toBe('ok');
    expect(store.getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
    expect(store.getLastRecoveredLoadStatusSeq()).toBeGreaterThanOrEqual(1);
  });

  it('10. [Audit 9cfc5c40 P1] unparseable mid-session corruption of a fresh store records lastRecoveredLoadStatus=repaired_corrupt and increments seq before healing to ok, while verified stores with unchanged state do not bump seq', () => {
    // (a) Fresh store -> both keys overwritten with unparseable corruption -> syncFromStorage() latches
    //     lastRecoveredLoadStatus='repaired_corrupt' & seq=1, preserved across retryBackupMirror() heal to 'ok'.
    {
      const backing = createMemoryStorage();
      const store = new MetaProgressionStore(backing);
      expect(store.getLoadStatus()).toBe('fresh');
      expect(store.getLastRecoveredLoadStatus()).toBeNull();
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(0);

      backing.setItem(META_SAVE_KEY, '{unparseable_primary');
      backing.setItem(META_SAVE_BACKUP_KEY, '{unparseable_backup');

      store.syncFromStorage();
      expect(store.getLoadStatus()).toBe('repaired_corrupt');
      expect(store.wasRepairedFromCorruption()).toBe(true);
      expect(store.getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);

      // Re-syncing the exact same unchanged corrupt bytes MUST NOT spuriously increment seq
      store.syncFromStorage();
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);

      // Healing disk via retryBackupMirror() flips loadStatus to 'ok' while preserving latched recovery metadata
      store.retryBackupMirror();
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastRecoveredLoadStatus()).toBe('repaired_corrupt');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(1);
    }

    // (b) Already verified 'ok' store with unchanged state + unparseable external corruption MUST keep seq=0
    {
      const backing = createMemoryStorage();
      const base = migrateAndSanitizeMetaSave({ ash: 120, totalAshEarned: 120 });
      saveMetaSave(backing, base);
      const store = new MetaProgressionStore(backing);
      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(0);

      backing.setItem(META_SAVE_KEY, '{unparseable_verified_primary');
      backing.setItem(META_SAVE_BACKUP_KEY, '{unparseable_verified_backup');
      store.syncFromStorage();

      expect(store.getLoadStatus()).toBe('ok');
      expect(store.getLastRecoveredLoadStatus()).toBeNull();
      expect(store.getLastRecoveredLoadStatusSeq()).toBe(0);
    }
  });

  it('11. [Audit 9cfc5c40 R2 P2] deferred firstDefeatSupplyAsh replayed under QuotaExceededError preserves firstDefeatSupplySeq so subsequent cross-tab supply strip reconciles lastRunSettlement', () => {
    let blockReads = true;
    let blockWrites = true;
    const backing = createMemoryStorage();
    const storage: StorageLike = {
      getItem: (k) => {
        if (blockReads) throw new DOMException('Denied', 'SecurityError');
        return backing.getItem(k);
      },
      setItem: (k, v) => {
        if (blockWrites) throw new DOMException('Quota', 'QuotaExceededError');
        backing.setItem(k, v);
      },
      removeItem: (k) => backing.removeItem(k),
    };

    // 1) Boot under transient SecurityError and settle Run-1 defeat with enableFirstDefeatSupply
    const store = new MetaProgressionStore(storage);
    const initial = store.settleRun(
      { outcome: 'defeat', finalTide: 1, kills: 5 },
      { enableFirstDefeatSupply: true },
    );
    expect(initial.firstDefeatSupplyAsh).toBeUndefined();

    // 2) Read error clears on empty disk while QuotaExceededError keeps writes queued ->
    //    deferred replay awards +16 firstDefeatSupplyAsh and re-queues replayedOp with firstDefeatSupplySeq
    blockReads = false;
    store.syncFromStorage();
    expect(store.getState().ash).toBe(20);
    expect(store.getLastSaveResult().ok).toBe(false);
    expect(store.getLastRunSettlement()?.firstDefeatSupplyAsh).toBe(16);
    expect(store.getLastRunSettlement()?.totalAshEarned).toBe(20);
    expect(store.getLastRunSettlement()?.isNewBestTide).toBe(true);

    // 3) Tab B writes veteran save and quota recovers -> syncFromStorage() strips supply AND reconciles lastRunSettlement
    const veteran = migrateAndSanitizeMetaSave({
      ash: 100,
      totalAshEarned: 100,
      stats: { runsCompleted: 3, victories: 0, bestTide: 5, totalKills: 120 },
    });
    backing.setItem(META_SAVE_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
    backing.setItem(META_SAVE_BACKUP_KEY, JSON.stringify(createMetaSaveEnvelope(veteran)));
    blockWrites = false;
    store.syncFromStorage();

    expect(store.getState().ash).toBe(104);
    expect(store.getLastSaveResult().ok).toBe(true);
    const reconciled = store.getLastRunSettlement();
    expect(reconciled).not.toBeNull();
    expect(reconciled?.firstDefeatSupplyAsh).toBeUndefined();
    expect(reconciled?.totalAshEarned).toBe(4);
    expect(reconciled?.previousAsh).toBe(100);
    expect(reconciled?.newAshBalance).toBe(104);
    expect(reconciled?.prevBestTide).toBe(5);
    expect(reconciled?.newBestTide).toBe(5);
    expect(reconciled?.isNewBestTide).toBe(false);
  });
});
