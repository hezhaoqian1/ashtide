import { describe, expect, it } from 'vitest';
import { TURRETS, TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type SimInput,
  type SimState,
  type ThrottleTier,
} from '../src/sim/index.ts';

const ALL_TURRET_IDS = [
  'ashrain',
  'ashlance',
  'tidereel',
  'mawbore',
  'ridgebreaker',
  'cinderlob',
] as const satisfies readonly TurretId[];

interface TurretSeedCase {
  readonly id: TurretId;
  readonly seed: number;
  readonly altSeed: number;
}

const TURRET_CASES: readonly TurretSeedCase[] = [
  { id: 'ashrain', seed: 310101, altSeed: 310102 },
  { id: 'ashlance', seed: 310201, altSeed: 310202 },
  { id: 'tidereel', seed: 310301, altSeed: 310302 },
  { id: 'mawbore', seed: 310401, altSeed: 310402 },
  { id: 'ridgebreaker', seed: 310501, altSeed: 310502 },
  { id: 'cinderlob', seed: 310601, altSeed: 310602 },
] as const;

const FULL_TICKS = 3600;
const MID_BATTLE_TICK = 1800;
const HASH_SAMPLE_STRIDE = 60;
const ROUNDTRIP_SAMPLE_STRIDE = 120;
const HEX_HASH_RE = /^[0-9a-f]{8}$/;

function scriptedBaseInputForTick(tick: number): SimInput {
  const roadMid = (ROAD_LEFT + ROAD_RIGHT) / 2;
  const sweepSpan = (ROAD_RIGHT - ROAD_LEFT) * 0.4;
  const aimX = roadMid + Math.sin(tick * 0.055) * sweepSpan;
  const aimY = 480 + Math.cos(tick * 0.031) * 210;
  // Fire for 165 ticks, cool for 55 ticks every 220 ticks to exercise heating & venting rhythm
  const holdFire = tick % 220 < 165;

  // Deterministic upshift/downshift throttle cadence cycling tiers 1 -> 2 -> 3 -> 2 -> 1 -> 0 -> 1
  const cycleTick = tick % 480;
  let throttleDelta = 0;
  if (cycleTick === 60 || cycleTick === 120 || cycleTick === 420) {
    throttleDelta = 1;
  } else if (cycleTick === 210 || cycleTick === 270 || cycleTick === 330) {
    throttleDelta = -1;
  }

  return throttleDelta !== 0
    ? { aimX, aimY, holdFire, throttleDelta }
    : { aimX, aimY, holdFire };
}

function buildStepInput(state: SimState, tick: number): SimInput {
  const base = scriptedBaseInputForTick(tick);
  if (state.phase === 'upgrade' && state.upgradeChoices.length > 0) {
    return {
      ...base,
      selectedCardIndex: (tick + state.tide) % state.upgradeChoices.length,
    };
  }
  return base;
}

function createTurretSim(turretId: TurretId, seed: number): SimState {
  const def = TURRET_BY_ID[turretId];
  return createSimState(seed, {
    ...turretDefToCreateSimOptions(def),
    includeExpansionCards: true,
  });
}

function findNonFiniteIssue(state: SimState): string | null {
  if (!Number.isFinite(state.hp) || state.hp < 0) {
    return `invalid hp=${state.hp} at tick=${state.tick}`;
  }
  if (!Number.isFinite(state.maxHp) || state.maxHp <= 0) {
    return `invalid maxHp=${state.maxHp} at tick=${state.tick}`;
  }
  if (!Number.isFinite(state.elapsedMs) || !Number.isFinite(state.tideProgress)) {
    return `invalid clock/progress at tick=${state.tick}`;
  }

  const t = state.turret;
  if (
    !Number.isFinite(t.heat) ||
    t.heat < 0 ||
    !Number.isFinite(t.aimAngle) ||
    !Number.isFinite(t.fireCooldown) ||
    !Number.isFinite(t.recoil)
  ) {
    return `invalid turret state heat=${t.heat} aim=${t.aimAngle} cd=${t.fireCooldown} at tick=${state.tick}`;
  }

  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (
      !Number.isFinite(a.x) ||
      !Number.isFinite(a.y) ||
      !Number.isFinite(a.vx) ||
      !Number.isFinite(a.vy) ||
      !Number.isFinite(a.hp) ||
      !Number.isFinite(a.shield) ||
      !Number.isFinite(a.radius)
    ) {
      return `invalid asher id=${a.id} (${a.kind}) at tick=${state.tick}`;
    }
  }

  for (let i = 0; i < state.projectiles.length; i += 1) {
    const p = state.projectiles[i]!;
    if (
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.y) ||
      !Number.isFinite(p.vx) ||
      !Number.isFinite(p.vy) ||
      !Number.isFinite(p.damage) ||
      !Number.isFinite(p.radius)
    ) {
      return `invalid projectile id=${p.id} at tick=${state.tick}`;
    }
  }

  for (let i = 0; i < state.burnZones.length; i += 1) {
    const z = state.burnZones[i]!;
    if (
      !Number.isFinite(z.x) ||
      !Number.isFinite(z.y) ||
      !Number.isFinite(z.radius) ||
      !Number.isFinite(z.dps)
    ) {
      return `invalid burnZone id=${z.id} at tick=${state.tick}`;
    }
  }

  for (let i = 0; i < state.deployables.length; i += 1) {
    const d = state.deployables[i]!;
    if (
      !Number.isFinite(d.x) ||
      !Number.isFinite(d.y) ||
      !Number.isFinite(d.hp) ||
      !Number.isFinite(d.radius)
    ) {
      return `invalid deployable id=${d.id} at tick=${state.tick}`;
    }
  }

  return null;
}

interface TurretRunMetrics {
  readonly state: SimState;
  readonly sampledTicks: number[];
  readonly sampledHashes: string[];
  readonly eventDigestsByTick: string[];
  readonly fireCount: number;
  readonly hitCount: number;
  readonly killCount: number;
  readonly throttleChangeCount: number;
  readonly upgradePickCount: number;
  readonly observedTiers: Set<ThrottleTier>;
  readonly nonFiniteIssue: string | null;
}

function digestSimEvents(events: readonly unknown[]): string {
  // Deterministic 32-bit FNV-1a digest over full serialized SimEvent payload stream
  const payload = JSON.stringify(events);
  let h = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function runTurretSimulation(
  turretId: TurretId,
  seed: number,
  totalTicks: number,
  sampleStride: number,
): TurretRunMetrics {
  const state = createTurretSim(turretId, seed);
  const sampledTicks: number[] = [0];
  const sampledHashes: string[] = [hashSimState(state)];
  const eventDigestsByTick: string[] = [];
  const observedTiers = new Set<ThrottleTier>([state.turret.throttleTier]);

  let fireCount = 0;
  let hitCount = 0;
  let killCount = 0;
  let throttleChangeCount = 0;
  let upgradePickCount = 0;
  let nonFiniteIssue: string | null = findNonFiniteIssue(state);

  for (let t = 0; t < totalTicks; t += 1) {
    const input = buildStepInput(state, t);
    const events = stepSim(state, input);
    eventDigestsByTick.push(digestSimEvents(events));
    observedTiers.add(state.turret.throttleTier);

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      if (ev.type === 'fire') {
        fireCount += 1;
      } else if (ev.type === 'hit') {
        hitCount += 1;
      } else if (ev.type === 'kill') {
        killCount += 1;
      } else if (ev.type === 'throttle_change') {
        throttleChangeCount += 1;
      } else if (ev.type === 'upgrade_picked') {
        upgradePickCount += 1;
      }
    }

    if (nonFiniteIssue === null) {
      nonFiniteIssue = findNonFiniteIssue(state);
    }

    const stepNum = t + 1;
    if (stepNum % sampleStride === 0 || stepNum === totalTicks) {
      sampledTicks.push(stepNum);
      sampledHashes.push(hashSimState(state));
    }
  }

  return {
    state,
    sampledTicks,
    sampledHashes,
    eventDigestsByTick,
    fireCount,
    hitCount,
    killCount,
    throttleChangeCount,
    upgradePickCount,
    observedTiers,
    nonFiniteIssue,
  };
}

describe('M3-1 all-6-turret multi-seed 3600-tick combat determinism & mid-battle JSON roundtrip', () => {
  it('covers every canonical turret in TURRETS without omissions', () => {
    const canonicalIds = TURRETS.map((def) => def.id).sort();
    const testedIds = [...ALL_TURRET_IDS].sort();
    expect(canonicalIds).toEqual(testedIds);
    expect(TURRET_CASES.map((c) => c.id)).toEqual(ALL_TURRET_IDS);
  });

  for (const testCase of TURRET_CASES) {
    it(`keeps ${testCase.id} (seed ${testCase.seed}) bit-identical over ${FULL_TICKS} ticks with realistic aim, cooling, throttle, and upgrades`, () => {
      const runA = runTurretSimulation(
        testCase.id,
        testCase.seed,
        FULL_TICKS,
        HASH_SAMPLE_STRIDE,
      );
      const runB = runTurretSimulation(
        testCase.id,
        testCase.seed,
        FULL_TICKS,
        HASH_SAMPLE_STRIDE,
      );

      expect(runA.nonFiniteIssue).toBeNull();
      expect(runB.nonFiniteIssue).toBeNull();

      // Tick-by-tick sampled hash parity & full SimEvent payload stream digest parity (all 3600 ticks)
      expect(runA.sampledTicks.length).toBe(FULL_TICKS / HASH_SAMPLE_STRIDE + 1);
      expect(runA.sampledTicks[runA.sampledTicks.length - 1]).toBe(FULL_TICKS);
      expect(runA.sampledHashes).toEqual(runB.sampledHashes);
      expect(runA.eventDigestsByTick).toEqual(runB.eventDigestsByTick);

      // Valid 8-hex FNV hashes
      const initialHash = runA.sampledHashes[0]!;
      const finalHash = runA.sampledHashes[runA.sampledHashes.length - 1]!;
      expect(initialHash).toMatch(HEX_HASH_RE);
      expect(finalHash).toMatch(HEX_HASH_RE);

      // Scalar & event count parity
      expect(runA.state.kills).toBe(runB.state.kills);
      expect(runA.state.scrap).toBe(runB.state.scrap);
      expect(runA.state.score).toBe(runB.state.score);
      expect(runA.state.tide).toBe(runB.state.tide);
      expect(runA.state.hp).toBe(runB.state.hp);
      expect(runA.state.turret.heat).toBe(runB.state.turret.heat);
      expect(runA.state.phase).toBe(runB.state.phase);
      expect(runA.fireCount).toBe(runB.fireCount);
      expect(runA.hitCount).toBe(runB.hitCount);
      expect(runA.killCount).toBe(runB.killCount);
      expect(runA.throttleChangeCount).toBe(runB.throttleChangeCount);
      expect(runA.upgradePickCount).toBe(runB.upgradePickCount);

      // Anti-vacuous combat engagement guards
      expect(runA.state.turret.spec.id).toBe(testCase.id);
      expect(runA.state.tick).toBe(FULL_TICKS);
      expect(runA.state.elapsedMs).toBe(60000);
      expect(runA.fireCount).toBeGreaterThan(20);
      expect(runA.hitCount).toBeGreaterThan(15);
      expect(runA.killCount).toBeGreaterThan(10);
      expect(runA.state.kills).toBe(runA.killCount);
      expect(runA.state.score).toBeGreaterThan(0);
      expect(runA.state.scrap).toBeGreaterThan(0);
      expect(runA.state.tide).toBeGreaterThanOrEqual(2);
      expect(runA.upgradePickCount).toBeGreaterThanOrEqual(1);
      expect(runA.throttleChangeCount).toBeGreaterThanOrEqual(10);
      expect(runA.observedTiers.size).toBe(4);
    });

    it(`preserves mid-battle JSON serialization roundtrip parity for ${testCase.id} across ticks ${MID_BATTLE_TICK}..${FULL_TICKS}`, () => {
      const orig = createTurretSim(testCase.id, testCase.seed);

      let firstHalfFires = 0;
      let firstHalfHits = 0;
      for (let t = 0; t < MID_BATTLE_TICK; t += 1) {
        const input = buildStepInput(orig, t);
        const events = stepSim(orig, input);
        for (let i = 0; i < events.length; i += 1) {
          const ev = events[i]!;
          if (ev.type === 'fire') {
            firstHalfFires += 1;
          } else if (ev.type === 'hit') {
            firstHalfHits += 1;
          }
        }
      }

      // Guard that combat was actively running mid-battle at the snapshot tick
      expect(firstHalfFires).toBeGreaterThan(10);
      expect(firstHalfHits).toBeGreaterThan(5);
      expect(orig.phase).toBe('combat');
      expect(orig.hp).toBeGreaterThan(0);
      expect(orig.ashers.length).toBeGreaterThan(0);

      const snapshotHash = hashSimState(orig);
      expect(snapshotHash).toMatch(HEX_HASH_RE);

      const restored = JSON.parse(JSON.stringify(orig)) as SimState;
      expect(hashSimState(restored)).toBe(snapshotHash);

      let secondHalfFires = 0;
      let secondHalfThrottleChanges = 0;
      let secondHalfUpgrades = 0;

      for (let t = MID_BATTLE_TICK; t < FULL_TICKS; t += 1) {
        const origInput = buildStepInput(orig, t);
        const restoredInput = buildStepInput(restored, t);
        expect(restoredInput).toEqual(origInput);

        const origEvents = stepSim(orig, origInput);
        const restoredEvents = stepSim(restored, restoredInput);
        expect(restoredEvents).toEqual(origEvents);

        for (let i = 0; i < origEvents.length; i += 1) {
          const ev = origEvents[i]!;
          if (ev.type === 'fire') {
            secondHalfFires += 1;
          } else if (ev.type === 'throttle_change') {
            secondHalfThrottleChanges += 1;
          } else if (ev.type === 'upgrade_picked') {
            secondHalfUpgrades += 1;
          }
        }

        const stepNum = t + 1;
        if (stepNum % ROUNDTRIP_SAMPLE_STRIDE === 0 || stepNum === FULL_TICKS) {
          expect(hashSimState(restored)).toBe(hashSimState(orig));
        }
      }

      // Ensure second half continued active combat, throttle shifts, and post-roundtrip upgrades
      expect(secondHalfFires).toBeGreaterThan(10);
      expect(secondHalfThrottleChanges).toBeGreaterThan(0);
      expect(secondHalfUpgrades).toBeGreaterThan(0);

      // Final parity assertions at tick 3600
      expect(hashSimState(restored)).toBe(hashSimState(orig));
      expect(restored.kills).toBe(orig.kills);
      expect(restored.scrap).toBe(orig.scrap);
      expect(restored.score).toBe(orig.score);
      expect(restored.tide).toBe(orig.tide);
      expect(restored.hp).toBe(orig.hp);
      expect(restored.turret.heat).toBe(orig.turret.heat);
      expect(restored.appliedUpgrades).toEqual(orig.appliedUpgrades);
      expect(restored.ownedTuningCounts).toEqual(orig.ownedTuningCounts);
      expect(restored.ashers.length).toBe(orig.ashers.length);
      expect(restored.projectiles.length).toBe(orig.projectiles.length);
      expect(restored.burnZones.length).toBe(orig.burnZones.length);
      expect(findNonFiniteIssue(restored)).toBeNull();
    });
  }

  it('diverges cleanly across distinct seeds per turret and produces valid distinct 8-hex hashes across all 6 turrets', () => {
    const finalHashesByTurret = new Set<string>();
    const sameSeedHashes = new Set<string>();
    const SHARED_SEED = 424242;
    const SHORT_DIVERGENCE_TICKS = 600;

    for (const testCase of TURRET_CASES) {
      const runPrimary = runTurretSimulation(
        testCase.id,
        testCase.seed,
        FULL_TICKS,
        FULL_TICKS,
      );
      const runAlt = runTurretSimulation(
        testCase.id,
        testCase.altSeed,
        FULL_TICKS,
        FULL_TICKS,
      );

      const primaryInit = runPrimary.sampledHashes[0]!;
      const primaryFinal = runPrimary.sampledHashes[runPrimary.sampledHashes.length - 1]!;
      const altInit = runAlt.sampledHashes[0]!;
      const altFinal = runAlt.sampledHashes[runAlt.sampledHashes.length - 1]!;

      expect(primaryInit).toMatch(HEX_HASH_RE);
      expect(primaryFinal).toMatch(HEX_HASH_RE);
      expect(altInit).toMatch(HEX_HASH_RE);
      expect(altFinal).toMatch(HEX_HASH_RE);

      // Seed sensitivity: different seed for same turret diverges at t=0 and t=3600
      expect(primaryInit).not.toBe(altInit);
      expect(primaryFinal).not.toBe(altFinal);

      // Standalone repeat parity (no cross-test shared mutable cache)
      const repeatPrimary = runTurretSimulation(
        testCase.id,
        testCase.seed,
        FULL_TICKS,
        FULL_TICKS,
      );
      expect(repeatPrimary.sampledHashes[repeatPrimary.sampledHashes.length - 1]).toBe(primaryFinal);
      finalHashesByTurret.add(primaryFinal);

      // Cross-turret divergence even under an identical seed
      const sameSeedRun = runTurretSimulation(
        testCase.id,
        SHARED_SEED,
        SHORT_DIVERGENCE_TICKS,
        SHORT_DIVERGENCE_TICKS,
      );
      const sharedFinal = sameSeedRun.sampledHashes[sameSeedRun.sampledHashes.length - 1]!;
      expect(sharedFinal).toMatch(HEX_HASH_RE);
      sameSeedHashes.add(sharedFinal);
    }

    expect(finalHashesByTurret.size).toBe(ALL_TURRET_IDS.length);
    expect(sameSeedHashes.size).toBe(ALL_TURRET_IDS.length);
  });
});
