import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ASHER_SPEC,
  ROAD_LEFT,
  ROAD_RIGHT,
  createDefaultExpansionCardModifiers,
  createSimState,
  hashSimState,
  stepSim,
  type Asher,
  type SimInput,
  type SimState,
} from '../src/sim/index.ts';
import { nextRange } from '../src/sim/rng.ts';
import { computeSpawnSlotMinRatio } from '../src/sim/tide.ts';

function scriptedInputForTick(tick: number): SimInput {
  // Periodic sweeping aim across the highway plus deliberate cooling pauses
  const roadMid = (ROAD_LEFT + ROAD_RIGHT) / 2;
  const sweepSpan = (ROAD_RIGHT - ROAD_LEFT) * 0.42;
  const aimX = roadMid + Math.sin(tick * 0.045) * sweepSpan;
  const aimY = 260 + Math.cos(tick * 0.025) * 140;
  // Pause fire for 45 ticks every 240 ticks to exercise cooling rhythm
  const holdFire = tick % 240 < 195;
  return { aimX, aimY, holdFire };
}

interface RunResult {
  readonly state: SimState;
  readonly hashes: string[];
  readonly fireCount: number;
  readonly hitCount: number;
  readonly killCount: number;
}

function runScriptedSimulation(seed: number, totalTicks: number): RunResult {
  const state = createSimState(seed);
  const hashes: string[] = [hashSimState(state)];
  let fireCount = 0;
  let hitCount = 0;
  let killCount = 0;

  for (let t = 0; t < totalTicks; t += 1) {
    const baseInput = scriptedInputForTick(t);
    const input: SimInput =
      state.phase === 'upgrade' && state.upgradeChoices.length > 0
        ? { ...baseInput, selectedCardIndex: t % state.upgradeChoices.length }
        : baseInput;
    const events = stepSim(state, input);
    hashes.push(hashSimState(state));
    for (const ev of events) {
      if (ev.type === 'fire') {
        fireCount += 1;
      } else if (ev.type === 'hit') {
        hitCount += 1;
      } else if (ev.type === 'kill') {
        killCount += 1;
      }
    }
  }

  return { state, hashes, fireCount, hitCount, killCount };
}

describe('simulation determinism and state hashing', () => {
  it('produces byte-identical tick-by-tick hashes for identical seed and scripted inputs over 1800 ticks', () => {
    const TICKS = 1800;
    const runA = runScriptedSimulation(20260401, TICKS);
    const runB = runScriptedSimulation(20260401, TICKS);

    expect(runA.hashes.length).toBe(TICKS + 1);
    expect(runB.hashes.length).toBe(TICKS + 1);

    for (let i = 0; i <= TICKS; i += 1) {
      expect(runA.hashes[i]).toBe(runB.hashes[i]);
    }

    expect(runA.hashes[0]).toMatch(/^[0-9a-f]{8}$/);
    expect(runA.fireCount).toBe(runB.fireCount);
    expect(runA.hitCount).toBe(runB.hitCount);
    expect(runA.killCount).toBe(runB.killCount);

    // Guard against vacuous no-op simulation
    expect(runA.fireCount).toBeGreaterThan(20);
    expect(runA.hitCount).toBeGreaterThan(5);
    expect(runA.killCount).toBeGreaterThan(0);
    expect(runA.state.kills).toBe(runA.killCount);
    expect(runA.state.scrap).toBeGreaterThan(0);
    expect(runA.state.score).toBeGreaterThan(0);
    expect(runA.state.elapsedMs).toBe(30000);
  });

  it('diverges cleanly when given a different seed', () => {
    const TICKS = 1800;
    const runA = runScriptedSimulation(20260401, TICKS);
    const runC = runScriptedSimulation(20260402, TICKS);

    expect(runA.hashes[0]).not.toBe(runC.hashes[0]);
    expect(runA.hashes[TICKS]).not.toBe(runC.hashes[TICKS]);
  });

  it('normalizes -0 and +0 identically in hashSimState and keeps SimState JSON-serializable', () => {
    const statePos = createSimState(77);
    const stateNeg = createSimState(77);
    statePos.turret.heat = 0;
    stateNeg.turret.heat = -0;

    expect(Object.is(stateNeg.turret.heat, -0)).toBe(true);
    expect(hashSimState(statePos)).toBe(hashSimState(stateNeg));

    const roundTripped = JSON.parse(JSON.stringify(statePos)) as SimState;
    expect(hashSimState(roundTripped)).toBe(hashSimState(statePos));
  });

  it('distinguishes null vs numeric laneX in pendingSpawns and supports structuredClone with tideProviderOverride', () => {
    const customProvider = (tide: number) => ({
      tide,
      name: `克隆测试第 ${tide} 潮`,
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        {
          spec: {
            id: 'ash_crawler',
            name: '蠕行灰者',
            archetype: 'crawler' as const,
            maxHp: 20 + tide * 5,
            maxShield: 0,
            armor: 0,
            speed: 58,
            radius: 17,
            contactDamage: 12,
            reward: 10,
          },
          count: 1,
          spawnIntervalTicks: 10,
          startDelayTicks: 0,
          laneX: [270],
        },
      ],
    });

    const a = createSimState(88, { tideProvider: customProvider });
    const b = structuredClone(a);
    b.tideState.pendingSpawns = [
      {
        spawnAtTick: a.tideState.pendingSpawns[0]!.spawnAtTick,
        spec: a.tideState.pendingSpawns[0]!.spec,
        laneX: null,
      },
    ];
    const c = structuredClone(b);
    c.tideState.pendingSpawns = [
      {
        spawnAtTick: b.tideState.pendingSpawns[0]!.spawnAtTick,
        spec: b.tideState.pendingSpawns[0]!.spec,
        laneX: -1,
      },
    ];

    expect(hashSimState(b)).not.toBe(hashSimState(c));

    // Pending spawn combat fields (reward / contactDamage / radius / archetype) must affect hash
    const d = structuredClone(a);
    d.tideState.pendingSpawns = [
      {
        spawnAtTick: a.tideState.pendingSpawns[0]!.spawnAtTick,
        spec: { ...a.tideState.pendingSpawns[0]!.spec, reward: 999 },
        laneX: a.tideState.pendingSpawns[0]!.laneX,
      },
    ];
    expect(hashSimState(a)).not.toBe(hashSimState(d));

    // Continue stepping structuredClone identically when passing tideProviderOverride
    const orig = createSimState(99, { totalTides: 2, tideProvider: customProvider });
    const cloned = structuredClone(orig);
    for (let t = 0; t < 120; t += 1) {
      const input = scriptedInputForTick(t);
      stepSim(orig, input);
      stepSim(cloned, input, customProvider);
      expect(hashSimState(cloned)).toBe(hashSimState(orig));
    }
  });

  it('[R12-AUD-5] nextRange guards NaN/Infinity without mutating rngState and avoids Infinity overflow on huge [-1e308, 1e308] spans', () => {
    const nanMinCarrier = { rngState: 0x12345678 };
    const nanMinVal = nextRange(nanMinCarrier, Number.NaN, 10);
    expect(Number.isFinite(nanMinVal), '[R12-AUD-5] nextRange(NaN, 10) must return finite fallback').toBe(true);
    expect(nanMinCarrier.rngState, '[R12-AUD-5] nextRange(NaN, 10) must not mutate rngState').toBe(0x12345678);

    const nanMaxCarrier = { rngState: 0x12345678 };
    const nanMaxVal = nextRange(nanMaxCarrier, 5, Number.NaN);
    expect(nanMaxVal, '[R12-AUD-5] nextRange(5, NaN) must return finite min fallback').toBe(5);
    expect(nanMaxCarrier.rngState, '[R12-AUD-5] nextRange(5, NaN) must not mutate rngState').toBe(0x12345678);

    const infCarrier = { rngState: 0x12345678 };
    const infVal = nextRange(infCarrier, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY);
    expect(Number.isFinite(infVal), '[R12-AUD-5] nextRange(-Inf, +Inf) must return finite fallback').toBe(true);
    expect(infCarrier.rngState, '[R12-AUD-5] nextRange(-Inf, +Inf) must not mutate rngState').toBe(0x12345678);

    const hugeCarrier = { rngState: 0x87654321 };
    const hugeVal = nextRange(hugeCarrier, -1e308, 1e308);
    expect(Number.isFinite(hugeVal), '[R12-AUD-5] nextRange(-1e308, 1e308) must stay finite (no max-min Infinity overflow)').toBe(true);
    expect(hugeVal).toBeGreaterThanOrEqual(-1e308);
    expect(hugeVal).toBeLessThanOrEqual(1e308);
  });

  it('[R13-AUD-4] computeSpawnSlotMinRatio fails closed to 0 on NaN candidate coords and avoids Infinity/Infinity overflow on huge finite radii', () => {
    const makeSampleAsher = (id: number, x: number, y: number, radius: number): Asher => ({
      ...DEFAULT_ASHER_SPEC,
      id,
      kind: 'ash-dragger',
      x,
      y,
      vx: 0,
      vy: 0,
      radius,
      hp: 50,
      maxHp: 50,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 40,
      contactDamage: 10,
      reward: 5,
      isBoss: false,
      formIndex: 0,
      hitFlashMs: 0,
    });

    const normal = makeSampleAsher(1, 200, -12, 12);
    expect(
      computeSpawnSlotMinRatio([normal], Number.NaN, -12, 12),
      '[R13-AUD-4] NaN candidate X must return 0 (never +Infinity clear slot)',
    ).toBe(0);
    expect(
      computeSpawnSlotMinRatio([normal], 200, Number.NaN, 12),
      '[R13-AUD-4] NaN candidate Y must return 0',
    ).toBe(0);
    expect(
      computeSpawnSlotMinRatio([normal], 200, -12, Number.NaN),
      '[R13-AUD-4] NaN candidate radius must return 0',
    ).toBe(0);

    const huge = makeSampleAsher(2, 0, 0, 1e200);
    const hugeRatio = computeSpawnSlotMinRatio([huge], 1e160, 0, 1e200);
    expect(
      Number.isFinite(hugeRatio) && hugeRatio < 1e-30,
      '[R13-AUD-4] huge finite overlapping circles (1e200 radius, 1e160 offset) must stay finite ~5e-41 instead of Infinity',
    ).toBe(true);

    // [R15-AUD-4] finite radii whose sum overflows to +Infinity (1e308 + 1e308) must NOT be skipped as +Infinity clear
    const maxValAsher = makeSampleAsher(3, 0, 0, 1e308);
    expect(
      computeSpawnSlotMinRatio([maxValAsher], 0, 0, 1e308),
      '[R15-AUD-4] concentric 1e308 circles must return ratio 0 (not +Infinity)',
    ).toBe(0);
    const oppAsher = makeSampleAsher(4, -1e308, 0, 1e308);
    expect(
      computeSpawnSlotMinRatio([oppAsher], 1e308, 0, 1e308),
      '[R15-AUD-4] tangent 1e308 circles at -1e308 and +1e308 must return ratio 1',
    ).toBeCloseTo(1, 6);
  });

  it('[R14-AUD-2] hashSimState distinguishes NaN / +Infinity / -Infinity from 0 across integer counters & optional guarded fields', () => {
    const base = createSimState(42, { includeExpansionCards: true });
    const baseHash = hashSimState(base);

    const nanScrap = structuredClone(base);
    nanScrap.scrap = Number.NaN;
    expect(hashSimState(nanScrap), '[R14-AUD-2] scrap=NaN must not collide with scrap=0').not.toBe(baseHash);

    const infScore = structuredClone(base);
    infScore.score = Number.POSITIVE_INFINITY;
    expect(hashSimState(infScore), '[R14-AUD-2] score=+Infinity must not collide with score=0').not.toBe(baseHash);

    const negInfScore = structuredClone(base);
    negInfScore.score = Number.NEGATIVE_INFINITY;
    expect(hashSimState(negInfScore), '[R14-AUD-2] score=-Infinity must differ from +Infinity and 0').not.toBe(baseHash);
    expect(hashSimState(negInfScore)).not.toBe(hashSimState(infScore));

    const nanCease = structuredClone(base);
    nanCease.turret.ceaseFireTicks = Number.NaN;
    expect(hashSimState(nanCease), '[R14-AUD-2] ceaseFireTicks=NaN must not be omitted').not.toBe(baseHash);
    const negInfCease = structuredClone(base);
    negInfCease.turret.ceaseFireTicks = Number.NEGATIVE_INFINITY;
    expect(hashSimState(negInfCease), '[R14-AUD-2] ceaseFireTicks=-Infinity must not be omitted').not.toBe(baseHash);

    const nanForged = structuredClone(base);
    nanForged.expansionMods!.aegisForgedInTide = Number.NaN;
    expect(hashSimState(nanForged), '[R14-AUD-2] aegisForgedInTide=NaN must not be omitted').not.toBe(baseHash);
    const negInfForged = structuredClone(base);
    negInfForged.expansionMods!.aegisForgedInTide = Number.NEGATIVE_INFINITY;
    expect(hashSimState(negInfForged), '[R14-AUD-2] aegisForgedInTide=-Infinity must not be omitted').not.toBe(
      baseHash,
    );

    const nanBulkhead = structuredClone(base);
    const posInfBulkhead = structuredClone(base);
    const negInfBulkhead = structuredClone(base);
    nanBulkhead.expansionMods!.bulkheadInvulnTicksLeft = Number.NaN;
    posInfBulkhead.expansionMods!.bulkheadInvulnTicksLeft = Number.POSITIVE_INFINITY;
    negInfBulkhead.expansionMods!.bulkheadInvulnTicksLeft = Number.NEGATIVE_INFINITY;
    expect(hashSimState(nanBulkhead)).not.toBe(hashSimState(posInfBulkhead));
    expect(hashSimState(posInfBulkhead)).not.toBe(hashSimState(negInfBulkhead));
    expect(hashSimState(nanBulkhead)).not.toBe(hashSimState(negInfBulkhead));
  });
});

function makeNanFromBits(highUint32: number, lowUint32: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setUint32(0, lowUint32, true);
  view.setUint32(4, highUint32, true);
  return view.getFloat64(0, true);
}

describe('Wave-8 hashSimState hardening', () => {
  it('canonicalizes distinct NaN payloads and signs to identical deterministic hashes', () => {
    const negQuietNan = makeNanFromBits(0xfff80000, 0x00000000);
    const payloadNan = makeNanFromBits(0x7ff80000, 0x00000001);
    const canonicalNan = Number.NaN;

    expect(Number.isNaN(negQuietNan)).toBe(true);
    expect(Number.isNaN(payloadNan)).toBe(true);

    const healthy = createSimState(301);
    const stateNegNan = structuredClone(healthy);
    const statePayloadNan = structuredClone(healthy);
    const stateCanonicalNan = structuredClone(healthy);

    stateNegNan.turret.heat = negQuietNan;
    statePayloadNan.turret.heat = payloadNan;
    stateCanonicalNan.turret.heat = canonicalNan;

    const hashNeg = hashSimState(stateNegNan);
    const hashPayload = hashSimState(statePayloadNan);
    const hashCanonical = hashSimState(stateCanonicalNan);

    expect(hashNeg).toBe(hashPayload);
    expect(hashPayload).toBe(hashCanonical);
    expect(hashCanonical).not.toBe(hashSimState(healthy));
  });

  it('detects NaN and unexpected negative values in conditional guards without drifting healthy states', () => {
    const base = createSimState(302);
    const midX = (ROAD_LEFT + ROAD_RIGHT) / 2;
    for (let t = 0; t < 300 && (base.ashers.length === 0 || base.projectiles.length === 0); t += 1) {
      stepSim(base, { aimX: midX, aimY: 240, holdFire: true });
    }
    expect(base.ashers.length).toBeGreaterThan(0);
    expect(base.projectiles.length).toBeGreaterThan(0);

    base.expansionMods ??= createDefaultExpansionCardModifiers();
    const healthyHash = hashSimState(base);

    // Explicit healthy defaults (0 / -1) must keep zero golden-hash drift
    const healthyExplicit = structuredClone(base);
    const emHealthy = healthyExplicit.expansionMods!;
    emHealthy.aegisMaxShieldForgedPerTide = 0;
    emHealthy.aegisForgedInTide = 0;
    emHealthy.bulwarkRebuiltInTide = 0;
    healthyExplicit.projectiles[0]!.emberPlantsCount = 0;
    healthyExplicit.projectiles[0]!.emberVolleyId = 0;
    healthyExplicit.ashers[0]!.lastPainShackleTransferTick = -1;
    healthyExplicit.ashers[0]!.lastPainShackleSourceTick = -1;
    expect(hashSimState(healthyExplicit)).toBe(healthyHash);

    // Each guarded field corrupted with NaN, ±Infinity, -1, or < -1 must stay distinct from healthyHash
    // and pairwise distinct from valid values (e.g., 0 vs NaN, NaN vs ±Infinity), while different NaN
    // bit payloads still canonicalize to the exact same hash.
    const negPayloadNan = makeNanFromBits(0xfff80000, 0x00000001);
    const customPayloadNan = makeNanFromBits(0x7ff8abcd, 0x12345678);
    expect(Number.isNaN(negPayloadNan)).toBe(true);
    expect(Number.isNaN(customPayloadNan)).toBe(true);

    const expansionGuardKeys = [
      'aegisMaxShieldForgedPerTide',
      'aegisForgedInTide',
      'bulwarkRebuiltInTide',
    ] as const;
    for (const key of expansionGuardKeys) {
      const seen = new Set<string>([healthyHash]);
      for (const value of [-1, 1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const mutated = structuredClone(base);
        mutated.expansionMods![key] = value;
        const hash = hashSimState(mutated);
        expect(seen.has(hash), `${key}=${String(value)} must be distinct`).toBe(false);
        seen.add(hash);
      }
      const nanA = structuredClone(base);
      const nanB = structuredClone(base);
      nanA.expansionMods![key] = negPayloadNan;
      nanB.expansionMods![key] = customPayloadNan;
      expect(hashSimState(nanA), `${key} NaN payload canonicalization`).toBe(hashSimState(nanB));
    }

    const projectileGuardKeys = ['emberPlantsCount', 'emberVolleyId'] as const;
    for (const key of projectileGuardKeys) {
      const seen = new Set<string>([healthyHash]);
      for (const value of [-1, 1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const mutated = structuredClone(base);
        mutated.projectiles[0]![key] = value;
        const hash = hashSimState(mutated);
        expect(seen.has(hash), `${key}=${String(value)} must be distinct`).toBe(false);
        seen.add(hash);
      }
      const nanA = structuredClone(base);
      const nanB = structuredClone(base);
      nanA.projectiles[0]![key] = negPayloadNan;
      nanB.projectiles[0]![key] = customPayloadNan;
      expect(hashSimState(nanA), `${key} NaN payload canonicalization`).toBe(hashSimState(nanB));
    }

    const asherGuardKeys = [
      'lastPainShackleTransferTick',
      'lastPainShackleSourceTick',
    ] as const;
    for (const key of asherGuardKeys) {
      const seen = new Set<string>([healthyHash]);
      for (const value of [
        0,
        -2,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ]) {
        const mutated = structuredClone(base);
        mutated.ashers[0]![key] = value;
        const hash = hashSimState(mutated);
        expect(seen.has(hash), `${key}=${String(value)} must be distinct`).toBe(false);
        seen.add(hash);
      }
      const nanA = structuredClone(base);
      const nanB = structuredClone(base);
      nanA.ashers[0]![key] = negPayloadNan;
      nanB.ashers[0]![key] = customPayloadNan;
      expect(hashSimState(nanA), `${key} NaN payload canonicalization`).toBe(hashSimState(nanB));
    }
  });

  it('handles undefined summary, ownedTuningCounts, and laneX safely with zero drift against null/empty defaults', () => {
    const base = createSimState(303);
    expect(base.summary).toBeNull();
    expect(base.tideState.pendingSpawns.length).toBeGreaterThan(0);

    const baseHash = hashSimState(base);

    // summary: undefined must not throw and must match summary: null
    const stateSummaryUndef = structuredClone(base);
    Reflect.set(stateSummaryUndef, 'summary', undefined);
    expect(() => hashSimState(stateSummaryUndef)).not.toThrow();
    expect(hashSimState(stateSummaryUndef)).toBe(baseHash);

    // ownedTuningCounts: undefined or null must not throw and must match empty {}
    const stateTuningUndef = structuredClone(base);
    Reflect.set(stateTuningUndef, 'ownedTuningCounts', undefined);
    expect(() => hashSimState(stateTuningUndef)).not.toThrow();
    expect(hashSimState(stateTuningUndef)).toBe(baseHash);

    const stateTuningNull = structuredClone(base);
    Reflect.set(stateTuningNull, 'ownedTuningCounts', null);
    expect(() => hashSimState(stateTuningNull)).not.toThrow();
    expect(hashSimState(stateTuningNull)).toBe(baseHash);

    // expansionMods: null must not throw and must match undefined / default ExpansionCardModifiers
    const stateExpansionNull = structuredClone(base);
    Reflect.set(stateExpansionNull, 'expansionMods', null);
    expect(() => hashSimState(stateExpansionNull)).not.toThrow();
    expect(hashSimState(stateExpansionNull)).toBe(baseHash);
    const stateExpansionUndef = structuredClone(base);
    Reflect.set(stateExpansionUndef, 'expansionMods', undefined);
    expect(hashSimState(stateExpansionNull)).toBe(hashSimState(stateExpansionUndef));

    // ownedTuningCounts sorting remains deterministic regardless of key insertion order
    const stateTuningOrderA = structuredClone(base);
    stateTuningOrderA.ownedTuningCounts = { beta: 2, alpha: 1 };
    const stateTuningOrderB = structuredClone(base);
    stateTuningOrderB.ownedTuningCounts = { alpha: 1, beta: 2 };
    expect(hashSimState(stateTuningOrderA)).toBe(hashSimState(stateTuningOrderB));
    expect(hashSimState(stateTuningOrderA)).not.toBe(baseHash);

    // laneX: undefined must not throw and must match laneX: null
    const stateLaneNull = structuredClone(base);
    stateLaneNull.tideState.pendingSpawns[0] = {
      ...stateLaneNull.tideState.pendingSpawns[0]!,
      laneX: null,
    };
    const stateLaneUndef = structuredClone(stateLaneNull);
    const pendingClone = { ...stateLaneUndef.tideState.pendingSpawns[0]! };
    Reflect.set(pendingClone, 'laneX', undefined);
    stateLaneUndef.tideState.pendingSpawns[0] = pendingClone;
    expect(() => hashSimState(stateLaneUndef)).not.toThrow();
    expect(hashSimState(stateLaneUndef)).toBe(hashSimState(stateLaneNull));

    // Optional/legacy missing arrays match empty arrays without throwing
    const stateMissingArrays = structuredClone(base);
    Reflect.set(stateMissingArrays, 'burnZones', undefined);
    Reflect.set(stateMissingArrays, 'deployables', undefined);
    Reflect.set(stateMissingArrays, 'painShackles', undefined);
    expect(() => hashSimState(stateMissingArrays)).not.toThrow();
    expect(hashSimState(stateMissingArrays)).toBe(baseHash);
  });

  it('distinguishes NaN and ±Infinity from 0 in uint32 fields (tick, rngState) and canonicalizes NaN payloads (Retro P2-7)', () => {
    const base = createSimState(304);
    expect(base.tick).toBe(0);

    const negPayloadNan = makeNanFromBits(0xfff80000, 0x00000001);
    const customPayloadNan = makeNanFromBits(0x7ff8abcd, 0x12345678);

    for (const field of ['tick', 'rngState'] as const) {
      const zeroState = structuredClone(base);
      zeroState[field] = 0;
      const zeroHash = hashSimState(zeroState);

      const seen = new Set<string>([zeroHash]);
      for (const value of [
        1,
        0xffffffff,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ]) {
        const mutated = structuredClone(zeroState);
        mutated[field] = value;
        const hash = hashSimState(mutated);
        expect(seen.has(hash), `${field}=${String(value)} must be distinct`).toBe(false);
        seen.add(hash);
      }

      const nanA = structuredClone(zeroState);
      const nanB = structuredClone(zeroState);
      nanA[field] = negPayloadNan;
      nanB[field] = customPayloadNan;
      expect(hashSimState(nanA), `${field} NaN payload canonicalization`).toBe(hashSimState(nanB));
    }
  });

  it('Wave-13 P1-3: distinguishes fractional, negative, and out-of-range finite numbers in uint32/int32 state fields without folding collisions', () => {
    const base = createSimState(305);
    // uint32 fields: tick & rngState
    for (const field of ['tick', 'rngState'] as const) {
      const zeroState = structuredClone(base);
      zeroState[field] = 0;
      const oneState = structuredClone(base);
      oneState[field] = 1;
      const maxU32State = structuredClone(base);
      maxU32State[field] = 0xffffffff;

      const seen = new Set<string>([
        hashSimState(zeroState),
        hashSimState(oneState),
        hashSimState(maxU32State),
      ]);
      expect(seen.size).toBe(3);

      // Fractional (1.5 -> would fold to 1), negative (-1 -> would fold to 0xffffffff),
      // and >= 2^32 (0x100000000 -> would fold to 0, 0x100000001 -> would fold to 1)
      for (const value of [1.5, -1, 0x1_0000_0000, 0x1_0000_0001]) {
        const mutated = structuredClone(zeroState);
        mutated[field] = value;
        const hash = hashSimState(mutated);
        expect(seen.has(hash), `${field}=${String(value)} must not collide with folded uint32`).toBe(
          false,
        );
        seen.add(hash);
      }
    }

    // int32 field: kills (and negative boundary -0x80000000 / 0x7fffffff)
    const killsZero = structuredClone(base);
    killsZero.kills = 0;
    const killsOne = structuredClone(base);
    killsOne.kills = 1;
    const killsMinI32 = structuredClone(base);
    killsMinI32.kills = -0x80000000;
    const killsMaxI32 = structuredClone(base);
    killsMaxI32.kills = 0x7fffffff;

    const seenInt = new Set<string>([
      hashSimState(killsZero),
      hashSimState(killsOne),
      hashSimState(killsMinI32),
      hashSimState(killsMaxI32),
    ]);
    expect(seenInt.size).toBe(4);

    // 1.5 -> would fold to 1; 0x80000000 -> would fold to -0x80000000;
    // -0x80000001 -> would fold to 0x7fffffff; 0x100000000 -> would fold to 0
    for (const value of [1.5, 0x80000000, -0x80000001, 0x1_0000_0000]) {
      const mutated = structuredClone(killsZero);
      mutated.kills = value;
      const hash = hashSimState(mutated);
      expect(seenInt.has(hash), `kills=${String(value)} must not collide with folded int32`).toBe(
        false,
      );
      seenInt.add(hash);
    }
  });
});
