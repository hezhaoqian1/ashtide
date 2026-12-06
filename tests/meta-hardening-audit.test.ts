import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  META_BONUSES,
  META_SAVE_BACKUP_KEY,
  META_SAVE_FUTURE_BACKUP_KEY,
  META_SAVE_KEY,
  META_SAVE_SCHEMA_VERSION,
  MetaProgressionStore,
  canonicalStringify,
  computeMetaChecksum,
  createDefaultMetaSaveData,
  createMetaSaveEnvelope,
  getMetaBonusNextCost,
  inspectExternalMetaSave,
  loadMetaSave,
  loadMetaSaveWithRaw,
  migrateAndSanitizeMetaSave,
  saveMetaSave,
  saveMetaSaveWithRaw,
  type MetaBonusId,
  type MetaSaveData,
  type StorageLike,
} from '../src/meta/index.ts';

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
