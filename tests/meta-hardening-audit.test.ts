import { afterEach, describe, expect, it, vi } from 'vitest';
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
  createDefaultMetaSaveData,
  createMetaSaveEnvelope,
  getMetaBonusNextCost,
  inspectExternalMetaSave,
  loadMetaSave,
  loadMetaSaveWithRaw,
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

      // Primary has only extra card, legacy unlockedCards has known card -> legacy replaces stale primary extra
      const fallbackWins = migrateAndSanitizeMetaSave({
        unlockedCardIds: ['batch2a-slag-mortar'],
        unlockedCards: ['tide-glass-bounty'],
      });
      expect(fallbackWins.unlockedCardIds).toContain('tide-glass-bounty');
      expect(fallbackWins.unlockedCardIds).not.toContain('batch2a-slag-mortar');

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
      expect(mergedLoaded.data.ash).toBe(120);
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
