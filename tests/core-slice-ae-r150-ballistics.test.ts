import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ASHER_SPEC,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type ArcChainEvent,
  type Asher,
  type BossPhaseChangeEvent,
  type HitEvent,
  type SimEvent,
  type SimState,
  type SlagMineDetonateEvent,
  type TideConfig,
} from '../src/sim/index.ts';

const FULL_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

const emptyTideProvider = (tide: number): TideConfig => ({
  tide,
  name: `SliceAE第${tide}潮`,
  isBossTide: tide === 5,
  intermissionTicks: 0,
  groups: [
    {
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 1000, speed: 0 },
      count: 0,
      spawnIntervalTicks: 10,
      startDelayTicks: 0,
      laneX: [TURRET_X],
    },
  ],
});

function makeTurretSim(
  seed: number,
  turretId: 'ridgebreaker' | 'ashlance' | 'tidereel',
  cards: readonly string[],
  tide = 5,
): SimState {
  const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
  const s = createSimState(seed, {
    ...opts,
    turretSpec: {
      ...opts.turretSpec,
      critChance: 0,
    },
    maxHp: 5000,
    enableUpgrades: false,
    upgradeCards: FULL_POOL,
    tideProvider: emptyTideProvider,
  });
  s.tide = tide;
  s.tideState.totalToSpawn = 999;
  s.tideState.pendingSpawns = [
    {
      spawnAtTick: 999_999,
      spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      laneX: TURRET_X,
    },
  ];
  for (const cardId of cards) {
    expect(applyUpgradeCard(s, cardId, FULL_POOL), `draft ${cardId}`).toBe(true);
  }
  return s;
}

function makeAsher(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return {
    kind: 'ash-dragger',
    name: '痂灰蠕者',
    archetype: 'crawler',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 0,
    radius: 12,
    hp: 600,
    maxHp: 600,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 0,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeSlagAegis(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return makeAsher({
    kind: 'slag-aegis',
    name: '炉盾前卫',
    archetype: 'armored',
    radius: 20,
    hp: 420,
    maxHp: 420,
    shield: 155,
    maxShield: 155,
    shieldDamageReduction: 0.78,
    hardness: 0.95,
    baseHardness: 0.95,
    unshieldedHardness: 0.15,
    shieldBlocksPierce: true,
    kbResist: 0.45,
    ...overrides,
  });
}

function makeIronspineBoss(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return makeAsher({
    kind: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    archetype: 'warden',
    radius: 38,
    hp: 366,
    maxHp: 560,
    shield: 0,
    maxShield: 157,
    armor: 0,
    hardness: 0.45,
    baseHardness: 0.45,
    kbResist: 0.85,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    tidebringerId: 'tidebringer-ironspine',
    summonCooldownTicks: 999,
    pressureCooldownTicks: 999,
    ...overrides,
  });
}

interface SweptSegmentSample {
  readonly tick: number;
  readonly prevX: number;
  readonly prevY: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly bladePhase?: 'outbound' | 'hover' | 'return';
}

function probeSingleShotSegments(
  seed: number,
  turretId: 'ridgebreaker' | 'ashlance' | 'tidereel',
  cards: readonly string[],
  aimX: number,
  aimY: number,
  maxTicks: number,
): {
  readonly segments: SweptSegmentSample[];
  readonly bouncePoint: { x: number; y: number; vx: number; vy: number; traveledDist: number; maxRange: number; radius: number } | null;
} {
  const s = makeTurretSim(seed, turretId, cards);
  const segments: SweptSegmentSample[] = [];
  let bouncePoint: { x: number; y: number; vx: number; vy: number; traveledDist: number; maxRange: number; radius: number } | null = null;
  for (let t = 0; t < maxTicks; t += 1) {
    const evs = stepSim(s, { aimX, aimY, holdFire: t > 0 });
    const p = s.projectiles[0];
    if (p !== undefined) {
      segments.push({
        tick: s.tick,
        prevX: p.prevX,
        prevY: p.prevY,
        x: p.x,
        y: p.y,
        radius: p.radius,
        bladePhase: p.bladePhase,
      });
      if (bouncePoint === null && evs.some((e) => e.type === 'guardrail_bounce')) {
        bouncePoint = {
          x: p.x,
          y: p.y,
          vx: p.vx,
          vy: p.vy,
          traveledDist: p.traveledDist ?? 0,
          maxRange: p.maxRange ?? 0,
          radius: p.radius,
        };
      }
    } else if (t > 2) {
      break;
    }
  }
  return { segments, bouncePoint };
}

/**
 * Places a circle of radius `targetRadius` along the swept segment `seg` so that a moving
 * projectile of `seg.radius` first touches it at exact fraction `tHit` in (0, 1).
 */
function pointAtEntryT(
  seg: SweptSegmentSample,
  targetRadius: number,
  tHit: number,
): { x: number; y: number } {
  const dx = seg.x - seg.prevX;
  const dy = seg.y - seg.prevY;
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  const combinedR = seg.radius + targetRadius;
  const entryX = seg.prevX + dx * tHit;
  const entryY = seg.prevY + dy * tHit;
  return {
    x: entryX + ux * combinedR,
    y: entryY + uy * combinedR,
  };
}

describe('Core Slice AE — R150-1 & R150-2 organic ballistics fixes', () => {
  describe('R150-1: wall-bounce pierce reservation uses accumulated polyline traveledDist', () => {
    it('does not falsely reserve on-ray Enemy B beyond true post-bounce remaining range (ridgebreaker + #28 + ricochet)', () => {
      const cards = ['ballistics-guardrail-bankshot', 'ballistics-ricochet-edge'] as const;
      const aimX = 50;
      const aimY = 588;
      const probe = probeSingleShotSegments(15011, 'ridgebreaker', cards, aimX, aimY, 80);
      expect(probe.bouncePoint).not.toBeNull();
      const bp = probe.bouncePoint!;
      const speed = Math.hypot(bp.vx, bp.vy);
      const ux = bp.vx / speed;
      const uy = bp.vy / speed;
      const remainingFromWall = bp.maxRange - bp.traveledDist;
      expect(remainingFromWall).toBeGreaterThan(600);

      // Enemy A near maxRange: entry hit leaves ~22px of true remaining polyline range
      const targetR = 12;
      const combinedR = bp.radius + targetR;
      const sHitA = remainingFromWall - 22;
      const hitAX = bp.x + ux * sHitA;
      const hitAY = bp.y + uy * sHitA;
      const posA = { x: hitAX + ux * combinedR, y: hitAY + uy * combinedR };

      // Sanity check: Euclidean distance from turret to hitA is much smaller than polyline distance
      const euclideanDistAtHit = Math.hypot(hitAX - TURRET_X, hitAY - TURRET_Y);
      expect(bp.maxRange - euclideanDistAtHit).toBeGreaterThan(150);

      // Enemy B strictly on post-bounce ray, 52px past hitA (< 78.2px ricochetWorldRadius),
      // so entry along ray is 52 - 18 = 34px > 22px true remaining range (parent MUST expire short of B!)
      const posBOnRay = { x: hitAX + ux * 52, y: hitAY + uy * 52 };
      // Control Enemy B off-ray at identical 52px distance from hitA
      const posBOffRay = { x: hitAX - uy * 52, y: hitAY + ux * 52 };

      const runCase = (bPos: { x: number; y: number }): {
        hitsOnA: HitEvent[];
        hitsOnB: HitEvent[];
        bHp: number;
        stateHash: string;
      } => {
        const s = makeTurretSim(15011, 'ridgebreaker', cards);
        const enemyA = makeAsher({ id: 101, x: posA.x, y: posA.y, radius: targetR, hp: 500, maxHp: 500 });
        const enemyB = makeAsher({ id: 102, x: bPos.x, y: bPos.y, radius: targetR, hp: 500, maxHp: 500 });
        s.ashers.push(enemyA, enemyB);
        const allEvents: SimEvent[] = [];
        for (let t = 0; t < 75; t += 1) {
          allEvents.push(...stepSim(s, { aimX, aimY, holdFire: t > 0 }));
        }
        const hits = allEvents.filter((e): e is HitEvent => e.type === 'hit');
        return {
          hitsOnA: hits.filter((h) => h.targetId === 101),
          hitsOnB: hits.filter((h) => h.targetId === 102),
          bHp: enemyB.hp,
          stateHash: hashSimState(s),
        };
      };

      const onRay = runCase(posBOnRay);
      const offRay = runCase(posBOffRay);

      expect(onRay.hitsOnA.length).toBe(1);
      expect(offRay.hitsOnA.length).toBe(1);
      expect(offRay.hitsOnB.length, 'control off-ray Enemy B hit by ricochet').toBe(1);
      expect(
        onRay.hitsOnB.length,
        'R150-1: on-ray Enemy B beyond true remaining polyline range must NOT be falsely reserved, so ricochet hits B',
      ).toBe(1);
      expect(onRay.bHp).toBeLessThan(500);
      expect(onRay.hitsOnB[0]!.damage).toBeCloseTo(offRay.hitsOnB[0]!.damage, 2);

      // Twin-run determinism
      expect(runCase(posBOnRay).stateHash).toBe(onRay.stateHash);
    });

    it('still reserves on-ray Enemy B when B IS within true remaining post-bounce polyline range (no double-hit / pierce preserved)', () => {
      const cards = ['ballistics-guardrail-bankshot', 'ballistics-ricochet-edge'] as const;
      const aimX = 50;
      const aimY = 588;
      const probe = probeSingleShotSegments(15012, 'ridgebreaker', cards, aimX, aimY, 80);
      const bp = probe.bouncePoint!;
      const speed = Math.hypot(bp.vx, bp.vy);
      const ux = bp.vx / speed;
      const uy = bp.vy / speed;
      const remainingFromWall = bp.maxRange - bp.traveledDist;

      const targetR = 12;
      const combinedR = bp.radius + targetR;
      // Leave 120px of true remaining polyline range at hitA
      const sHitA = remainingFromWall - 120;
      const hitAX = bp.x + ux * sHitA;
      const hitAY = bp.y + uy * sHitA;
      const posA = { x: hitAX + ux * combinedR, y: hitAY + uy * combinedR };
      // Enemy B is 56px ahead on-ray -> entry is 56 - 18 = 38px << 120px true remaining range -> parent WILL pierce B
      const posB = { x: hitAX + ux * 56, y: hitAY + uy * 56 };
      // Enemy C off-ray at 66px (further than B, inside 78.2px ricochet radius) -> ricochet MUST route to C instead of double-hitting B!
      const posC = { x: hitAX - uy * 66, y: hitAY + ux * 66 };

      const s = makeTurretSim(15012, 'ridgebreaker', cards);
      const enemyA = makeAsher({ id: 201, x: posA.x, y: posA.y, radius: targetR, hp: 600, maxHp: 600 });
      const enemyB = makeAsher({ id: 202, x: posB.x, y: posB.y, radius: targetR, hp: 600, maxHp: 600 });
      const enemyC = makeAsher({ id: 203, x: posC.x, y: posC.y, radius: targetR, hp: 600, maxHp: 600 });
      s.ashers.push(enemyA, enemyB, enemyC);

      const allEvents: SimEvent[] = [];
      for (let t = 0; t < 75; t += 1) {
        allEvents.push(...stepSim(s, { aimX, aimY, holdFire: t > 0 }));
      }
      const hits = allEvents.filter((e): e is HitEvent => e.type === 'hit');
      const hitsA = hits.filter((h) => h.targetId === 201);
      const hitsB = hits.filter((h) => h.targetId === 202);
      const hitsC = hits.filter((h) => h.targetId === 203);

      expect(hitsA.length).toBe(1);
      expect(hitsB.length, 'Enemy B within true remaining range is pierced ONCE by parent (not double-hit by ricochet)').toBe(1);
      expect(hitsB[0]!.piercedCount).toBe(1);
      expect(hitsC.length, 'ricochet skips reserved Enemy B and chains to off-ray Enemy C').toBe(1);
    });

    it('keeps straight (unbounced) shots bit-identical with exact range reservation', () => {
      const cards = ['ballistics-ricochet-edge'] as const;
      const runStraight = (withGuardrailCard: boolean): { hitsB: number; hash: string } => {
        const s = makeTurretSim(
          15013,
          'ridgebreaker',
          withGuardrailCard ? ['ballistics-guardrail-bankshot', ...cards] : cards,
        );
        // Straight upward shot: maxRange = 980 from TURRET_Y=860 -> expires at y=-120 (well above TOP_ENGAGE_Y=74).
        // Override maxRange via turretSpec? Use organic range and place enemies along straight ray inside road.
        const enemyA = makeAsher({ id: 301, x: TURRET_X, y: 450, radius: 12, hp: 600, maxHp: 600 });
        const enemyB = makeAsher({ id: 302, x: TURRET_X, y: 400, radius: 12, hp: 600, maxHp: 600 });
        const enemyC = makeAsher({ id: 303, x: TURRET_X + 60, y: 450, radius: 12, hp: 600, maxHp: 600 });
        s.ashers.push(enemyA, enemyB, enemyC);
        const events: SimEvent[] = [];
        for (let t = 0; t < 45; t += 1) {
          events.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
        }
        const hitsB = events.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 302).length;
        return { hitsB, hash: hashSimState(s) };
      };

      const run1 = runStraight(false);
      const run2 = runStraight(false);
      expect(run1.hitsB).toBe(1);
      expect(run1.hash).toBe(run2.hash);

      // Unbanked shot with #28 equipped also stays deterministic and reserves B cleanly
      const unbanked = runStraight(true);
      expect(unbanked.hitsB).toBe(1);
      expect(unbanked.hash).toBe(runStraight(true).hash);
    });
  });

  describe('R150-2: swept-revalidation re-checks #56 arc_pylon & #57 slag_mine_stake before falling through', () => {
    it('linear (ashlance) #56 -> Boss P2 revalidation -> #57 -> slag-aegis detonates slag mine instead of tunneling', () => {
      const cards = ['ballistics-arc-pylon-beacon', 'ballistics-slag-mine-stake'] as const;
      const probe = probeSingleShotSegments(15021, 'ashlance', cards, TURRET_X, 200, 40);
      const seg = probe.segments.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const pylonPos = pointAtEntryT(seg, 18, 0.08);
      const bossPos = pointAtEntryT(seg, 38, 0.28);
      const minePos = pointAtEntryT(seg, 14, 0.55);
      const aegisPos = pointAtEntryT(seg, 20, 0.80);

      const s = makeTurretSim(15021, 'ashlance', cards, 5);
      const boss = makeIronspineBoss({ id: 501, x: bossPos.x, y: bossPos.y, hp: 366, maxHp: 560 });
      const aegis = makeSlagAegis({ id: 502, x: aegisPos.x, y: aegisPos.y });
      s.ashers.push(boss, aegis);

      // Deploy #56 arc_pylon (armed) and #57 slag_mine_stake (arms on exact arrival tick so proximity never pre-fires)
      s.deployables.push(
        {
          id: 901,
          kind: 'arc_pylon',
          x: pylonPos.x,
          y: pylonPos.y,
          radius: 18,
          permanent: false,
          remainingTicks: 600,
          maxTicks: 600,
          actionCooldownTicks: 999,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -5,
          side: 0,
        },
        {
          id: 902,
          kind: 'slag_mine_stake',
          x: minePos.x,
          y: minePos.y,
          radius: 14,
          permanent: false,
          remainingTicks: 1080,
          maxTicks: 1080,
          actionCooldownTicks: seg.tick,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -5,
          side: 0,
        },
      );

      const allEvents: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        allEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }

      const pylonArcs = allEvents.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true,
      );
      const phaseChanges = allEvents.filter(
        (e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change',
      );
      const mineDets = allEvents.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );

      expect(pylonArcs.length, '#56 arc_pylon relays once').toBeGreaterThanOrEqual(1);
      expect(phaseChanges.length, 'Boss transitions to P2 mid-sweep').toBe(1);
      expect(
        mineDets.length,
        'R150-2 linear: #57 slag_mine_stake between Boss and slag-aegis MUST detonate on seg.tick (no tunneling)',
      ).toBe(1);
      expect(mineDets[0]!.empowered).toBe(true);
      expect(mineDets[0]!.tick).toBe(seg.tick);
      expect(s.deployables.some((d) => d.id === 902)).toBe(false);

      // Verify strict ordering: mine detonates BEFORE direct projectile hits slag-aegis
      const detIdx = allEvents.findIndex((e) => e.type === 'slag_mine_detonate');
      const aegisHitIdx = allEvents.findIndex(
        (e) => e.type === 'hit' && e.targetId === 502 && e.tick === seg.tick,
      );
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(aegisHitIdx).toBeGreaterThanOrEqual(0);
      // Note: blast hits on aegis are emitted inside detonateSlagMineStake before slag_mine_detonate event;
      // direct projectile hit on aegis must occur AFTER slag_mine_detonate!
      const directAegisHitsAfterDet = allEvents
        .slice(detIdx + 1)
        .filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 502 && e.tick === seg.tick);
      expect(directAegisHitsAfterDet.length).toBe(1);

      // Double-trigger immunity: only 1 pylon relay tick and 1 slag mine detonation
      const uniquePylonRelayTicks = new Set(pylonArcs.map((e) => e.tick));
      expect(uniquePylonRelayTicks.size).toBe(1);
    });

    it('linear (ashlance) REVERSE #57 -> Boss P2 revalidation -> #56 -> slag-aegis relays pylon instead of tunneling', () => {
      const cards = ['ballistics-arc-pylon-beacon', 'ballistics-slag-mine-stake'] as const;
      const probe = probeSingleShotSegments(15022, 'ashlance', cards, TURRET_X, 200, 40);
      const seg = probe.segments.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const minePos = pointAtEntryT(seg, 14, 0.08);
      const bossPos = pointAtEntryT(seg, 38, 0.28);
      const pylonPos = pointAtEntryT(seg, 18, 0.55);
      const aegisPos = pointAtEntryT(seg, 20, 0.80);

      const s = makeTurretSim(15022, 'ashlance', cards, 5);
      // Mine blast (84 dmg, 45% shred) pushes Boss (hp=375) below P2 threshold (364)
      const boss = makeIronspineBoss({ id: 511, x: bossPos.x, y: bossPos.y, hp: 375, maxHp: 560 });
      const aegis = makeSlagAegis({ id: 512, x: aegisPos.x, y: aegisPos.y });
      s.ashers.push(boss, aegis);

      s.deployables.push(
        {
          id: 911,
          kind: 'slag_mine_stake',
          x: minePos.x,
          y: minePos.y,
          radius: 14,
          permanent: false,
          remainingTicks: 1080,
          maxTicks: 1080,
          actionCooldownTicks: seg.tick,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -5,
          side: 0,
        },
        {
          id: 912,
          kind: 'arc_pylon',
          x: pylonPos.x,
          y: pylonPos.y,
          radius: 18,
          permanent: false,
          remainingTicks: 600,
          maxTicks: 600,
          actionCooldownTicks: 999,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -5,
          side: 0,
        },
      );

      const allEvents: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        allEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }

      const mineDets = allEvents.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );
      const phaseChanges = allEvents.filter(
        (e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change',
      );
      const pylonArcs = allEvents.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true,
      );

      expect(mineDets.length).toBe(1);
      expect(mineDets[0]!.empowered).toBe(true);
      expect(phaseChanges.length).toBe(1);
      expect(
        pylonArcs.length,
        'R150-2 reverse: #56 arc_pylon between Boss and slag-aegis MUST relay after mine-triggered revalidation',
      ).toBeGreaterThanOrEqual(1);
      expect(pylonArcs[0]!.tick).toBe(seg.tick);
    });

    it('returning_blade (tidereel) OUTBOUND #56 -> Boss P2 revalidation -> #57 -> slag-aegis detonates slag mine', () => {
      const cards = ['ballistics-arc-pylon-beacon', 'ballistics-slag-mine-stake'] as const;
      const probe = probeSingleShotSegments(15023, 'tidereel', cards, TURRET_X, 240, 120);
      const seg = probe.segments.find(
        (s) => s.bladePhase === 'outbound' && s.prevY <= 520 && s.y >= 450,
      )!;
      expect(seg).toBeDefined();

      const pylonPos = pointAtEntryT(seg, 18, 0.08);
      const bossPos = pointAtEntryT(seg, 38, 0.28);
      const minePos = pointAtEntryT(seg, 14, 0.56);
      const aegisPos = pointAtEntryT(seg, 20, 0.82);

      const s = makeTurretSim(15023, 'tidereel', cards, 5);
      const boss = makeIronspineBoss({ id: 521, x: bossPos.x, y: bossPos.y, hp: 366, maxHp: 560 });
      const aegis = makeSlagAegis({ id: 522, x: aegisPos.x, y: aegisPos.y });
      s.ashers.push(boss, aegis);

      s.deployables.push(
        {
          id: 921,
          kind: 'arc_pylon',
          x: pylonPos.x,
          y: pylonPos.y,
          radius: 18,
          permanent: false,
          remainingTicks: 600,
          maxTicks: 600,
          actionCooldownTicks: 999,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -5,
          side: 0,
        },
        {
          id: 922,
          kind: 'slag_mine_stake',
          x: minePos.x,
          y: minePos.y,
          radius: 14,
          permanent: false,
          remainingTicks: 1080,
          maxTicks: 1080,
          actionCooldownTicks: seg.tick,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -5,
          side: 0,
        },
      );

      const allEvents: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        allEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: t > 0 }));
      }

      const phaseChanges = allEvents.filter((e) => e.type === 'boss_phase_change');
      const mineDets = allEvents.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );

      expect(phaseChanges.length).toBe(1);
      expect(
        mineDets.length,
        'R150-2 tidereel outbound: #57 slag_mine_stake MUST detonate on revalidated sweep',
      ).toBe(1);
      expect(mineDets[0]!.empowered).toBe(true);
      expect(mineDets[0]!.tick).toBe(seg.tick);
      expect(s.deployables.some((d) => d.id === 922)).toBe(false);
    });

    it('returning_blade (tidereel) RETURN #56 -> Boss P2 revalidation -> #57 -> Enemy B (at pierceLeft=0) detonates slag mine', () => {
      const cards = ['ballistics-arc-pylon-beacon', 'ballistics-slag-mine-stake'] as const;
      const probe = probeSingleShotSegments(15024, 'tidereel', cards, TURRET_X, 240, 180);
      const returnSegs = probe.segments.filter((s) => s.bladePhase === 'return');
      expect(returnSegs.length).toBeGreaterThan(15);

      // Pick 3 earlier return ticks to organically spend tidereel's 3 return pierces (pierceLeft: 3 -> 0)
      // and a later return tick for [pylon -> Boss -> mine -> Enemy B].
      const preSeg1 = returnSegs[2]!;
      const preSeg2 = returnSegs[5]!;
      const preSeg3 = returnSegs[8]!;
      const targetSeg = returnSegs[13]!;

      const pylonPos = pointAtEntryT(targetSeg, 18, 0.08);
      const bossPos = pointAtEntryT(targetSeg, 38, 0.28);
      const minePos = pointAtEntryT(targetSeg, 14, 0.56);
      const enemyBPos = pointAtEntryT(targetSeg, 14, 0.82);

      const s = makeTurretSim(15024, 'tidereel', cards, 5);
      // Wait until the blade enters 'return' phase before placing return-leg entities so outbound leg is clean
      const allEvents: SimEvent[] = [];
      let placedReturnEntities = false;
      for (let t = 0; t < targetSeg.tick; t += 1) {
        if (!placedReturnEntities && s.projectiles[0]?.bladePhase === 'return') {
          placedReturnEntities = true;
          const remainingTicksToTarget = targetSeg.tick - s.tick;
          const p1 = pointAtEntryT(preSeg1, 10, 0.5);
          const p2 = pointAtEntryT(preSeg2, 10, 0.5);
          const p3 = pointAtEntryT(preSeg3, 10, 0.5);
          s.ashers.push(
            makeAsher({ id: 531, x: p1.x, y: p1.y, radius: 10, hp: 500, maxHp: 500 }),
            makeAsher({ id: 532, x: p2.x, y: p2.y, radius: 10, hp: 500, maxHp: 500 }),
            makeAsher({ id: 533, x: p3.x, y: p3.y, radius: 10, hp: 500, maxHp: 500 }),
            makeIronspineBoss({ id: 534, x: bossPos.x, y: bossPos.y, hp: 366, maxHp: 560 }),
            makeAsher({ id: 535, x: enemyBPos.x, y: enemyBPos.y, radius: 14, hp: 600, maxHp: 600 }),
          );
          s.deployables.push(
            {
              id: 931,
              kind: 'arc_pylon',
              x: pylonPos.x,
              y: pylonPos.y,
              radius: 18,
              permanent: false,
              remainingTicks: 600,
              maxTicks: 600,
              actionCooldownTicks: 999,
              relayCooldownTicks: 0,
              hp: 0,
              maxHp: 0,
              createdAtTick: s.tick - 5,
              side: 0,
            },
            {
              id: 932,
              kind: 'slag_mine_stake',
              x: minePos.x,
              y: minePos.y,
              radius: 14,
              permanent: false,
              remainingTicks: 1080,
              maxTicks: 1080,
              actionCooldownTicks: remainingTicksToTarget,
              relayCooldownTicks: 0,
              hp: 0,
              maxHp: 0,
              createdAtTick: s.tick - 5,
              side: 0,
            },
          );
        }
        allEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: t > 0 }));
      }

      expect(placedReturnEntities).toBe(true);
      const phaseChanges = allEvents.filter((e) => e.type === 'boss_phase_change');
      const mineDets = allEvents.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );
      expect(phaseChanges.length).toBe(1);
      expect(
        mineDets.length,
        'R150-2 tidereel return: #57 slag_mine_stake MUST detonate on revalidated return sweep',
      ).toBe(1);
      expect(mineDets[0]!.empowered).toBe(true);
      expect(mineDets[0]!.tick).toBe(targetSeg.tick);
      expect(s.deployables.some((d) => d.id === 932)).toBe(false);

      // Because pierceLeft was 0 when the mine detonated, the mine consumed the blade's final pierce
      // so Enemy B must NOT take a direct blade impact after slag_mine_detonate!
      const detIdx = allEvents.findIndex((e) => e.type === 'slag_mine_detonate');
      const postDetDirectHitsOnB = allEvents
        .slice(detIdx + 1)
        .filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 535 && e.tick === targetSeg.tick);
      expect(postDetDirectHitsOnB.length).toBe(0);
    });

    it('off-ray Boss charge_interrupt -> #40 shatter-breach immediate knockback displaces non-Boss Enemy A and re-checks #57 slag_mine_stake with double-trigger immunity', () => {
      const cards = [
        'ballistics-arc-pylon-beacon',
        'ballistics-slag-mine-stake',
        'ballistics-shatter-breach-charge',
      ] as const;
      const probe = probeSingleShotSegments(15025, 'ashlance', cards, TURRET_X, 200, 40);
      const seg = probe.segments.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const pylonPos = pointAtEntryT(seg, 18, 0.08);
      // Offset enemyA slightly right (dx=+10, < 16.5) and aegis slightly left (dx=-23, < 24.5)
      // so |xA - xB| = 33 > rA + rB (32): enemyA receives full 27px upward #40 knockback without bumping aegis!
      const enemyADx = 10;
      const enemyACombinedR = seg.radius + 12;
      const enemyAChord = Math.sqrt(enemyACombinedR * enemyACombinedR - enemyADx * enemyADx);
      const enemyAEntryY = seg.prevY + (seg.y - seg.prevY) * 0.24;
      const enemyAPos = { x: TURRET_X + enemyADx, y: enemyAEntryY - enemyAChord };
      const mine1Pos = pointAtEntryT(seg, 14, 0.46);
      const mine2Pos = pointAtEntryT(seg, 14, 0.58);
      const aegisDx = -23;
      const aegisCombinedR = seg.radius + 20;
      const aegisChord = Math.sqrt(aegisCombinedR * aegisCombinedR - aegisDx * aegisDx);
      const aegisEntryY = seg.prevY + (seg.y - seg.prevY) * 0.72;
      const aegisPos = { x: TURRET_X + aegisDx, y: aegisEntryY - aegisChord };

      const s = makeTurretSim(15025, 'ashlance', cards, 5);
      // Off-ray Boss slightly below-right of Enemy A in ranged_barrage telegraph:
      // #56 pylon relay triggers charge_interrupt, whose 30% maxShield backfire shatters Boss's
      // remaining shield (shrapnelDepth=0) and fires #40 shatter_breach_cone upward,
      // immediately knocking on-ray non-Boss Enemy A off seg [prevY..y]!
      const offRayBoss = makeIronspineBoss({
        id: 540,
        kind: 'tidebringer-veilcaster',
        tidebringerId: 'tidebringer-veilcaster',
        x: TURRET_X + 45,
        y: enemyAPos.y + 100,
        radius: 38,
        hp: 500,
        maxHp: 560,
        shield: 18,
        maxShield: 120,
        formIndex: 2,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 45,
        telegraphDamageTaken: 35,
        telegraphShieldDamageTaken: 0,
        chargeInterruptThresholdRatio: 0.06,
        chargeInterruptPushbackPx: 0,
      });
      // Enemy A on-ray: zero knockback resist -> 27px immediate knockback from #40 cone pushes it off seg [prevY..y]!
      const enemyA = makeAsher({
        id: 541,
        x: enemyAPos.x,
        y: enemyAPos.y,
        radius: 12,
        hp: 800,
        maxHp: 800,
        kbResist: 0,
      });
      // Enemy B (slag-aegis) behind both mines -> consumes projectile on impact
      const aegis = makeSlagAegis({ id: 542, x: aegisPos.x, y: aegisPos.y, kbResist: 1 });
      s.ashers.push(offRayBoss, enemyA, aegis);

      s.deployables.push(
        {
          id: 941,
          kind: 'arc_pylon',
          x: pylonPos.x,
          y: pylonPos.y,
          radius: 18,
          permanent: false,
          remainingTicks: 600,
          maxTicks: 600,
          actionCooldownTicks: 999,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -5,
          side: 0,
        },
        {
          id: 942,
          kind: 'slag_mine_stake',
          x: mine1Pos.x,
          y: mine1Pos.y,
          radius: 14,
          permanent: false,
          remainingTicks: 1080,
          maxTicks: 1080,
          actionCooldownTicks: seg.tick,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -5,
          side: 0,
        },
        {
          id: 943,
          kind: 'slag_mine_stake',
          x: mine2Pos.x,
          y: mine2Pos.y,
          radius: 14,
          permanent: false,
          remainingTicks: 1080,
          maxTicks: 1080,
          actionCooldownTicks: seg.tick,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -5,
          side: 0,
        },
      );

      const allEvents: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        allEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }

      expect(allEvents.some((e) => e.type === 'shatter_breach_cone')).toBe(true);
      expect(enemyA.y, 'Enemy A displaced upward off segment by #40 shatter_breach_cone').toBeLessThan(enemyAPos.y - 20);
      const mineDets = allEvents.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate' && e.empowered === true,
      );
      // Double-trigger immunity: single projectile detonates EXACTLY 1 mine (mine1 at t=0.50), leaving mine2 untouched by same projectile
      expect(
        mineDets.length,
        '#40 knockback revalidation must detonate exactly 1 armed slag mine (no tunneling, no double-trigger)',
      ).toBe(1);
      expect(mineDets[0]!.deployableId).toBe(942);
      expect(mineDets[0]!.tick).toBe(seg.tick);
      expect(s.deployables.some((d) => d.id === 942)).toBe(false);
      expect(s.deployables.some((d) => d.id === 943)).toBe(true);
    });

    it('same-target charge_interrupt pushback to larger tHit past #57 slag_mine_stake still detonates mine before Boss hit', () => {
      const cards = ['ballistics-arc-pylon-beacon', 'ballistics-slag-mine-stake'] as const;
      const probe = probeSingleShotSegments(15026, 'ashlance', cards, TURRET_X, 200, 40);
      const seg = probe.segments.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const pylonPos = pointAtEntryT(seg, 18, 0.06);
      // Boss starts at t=0.18; a 15px charge_interrupt pushback pushes Boss upward along the ray
      // to t = 0.18 + 15/24.53 = 0.79 (STILL on the swept segment, STILL candidates[k], now PAST mine at t=0.45!)
      const bossPos = pointAtEntryT(seg, 38, 0.18);
      const minePos = pointAtEntryT(seg, 14, 0.45);

      const s = makeTurretSim(15026, 'ashlance', cards, 5);
      // Use a single-hit (pierce=0) override via Boss + slag-aegis OR verify strict ordering:
      // even with pierceLeft > 0, mine at t=0.45 MUST detonate BEFORE Boss at t=0.79 is directly hit!
      const boss = makeIronspineBoss({
        id: 551,
        x: bossPos.x,
        y: bossPos.y,
        hp: 500,
        maxHp: 560,
        formIndex: 3,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 45,
        telegraphDamageTaken: 30,
        telegraphShieldDamageTaken: 0,
        chargeInterruptThresholdRatio: 0.06,
        chargeInterruptPushbackPx: 15,
      });
      s.ashers.push(boss);

      s.deployables.push(
        {
          id: 951,
          kind: 'arc_pylon',
          x: pylonPos.x,
          y: pylonPos.y,
          radius: 18,
          permanent: false,
          remainingTicks: 600,
          maxTicks: 600,
          actionCooldownTicks: 999,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -5,
          side: 0,
        },
        {
          id: 952,
          kind: 'slag_mine_stake',
          x: minePos.x,
          y: minePos.y,
          radius: 14,
          permanent: false,
          remainingTicks: 1080,
          maxTicks: 1080,
          actionCooldownTicks: seg.tick,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -5,
          side: 0,
        },
      );

      const allEvents: SimEvent[] = [];
      for (let t = 0; t < seg.tick + 3; t += 1) {
        allEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }

      expect(
        allEvents.some(
          (e) => e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
        ),
      ).toBe(true);
      const detIdx = allEvents.findIndex(
        (e) => e.type === 'slag_mine_detonate' && e.empowered === true && e.tick === seg.tick,
      );
      expect(detIdx).toBeGreaterThanOrEqual(0);
      // Direct hit on Boss (which had pierceLeft=5 -> 4 after mine) MUST occur AFTER slag_mine_detonate!
      const directBossHitsAfterDet = allEvents
        .slice(detIdx + 1)
        .filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 551 && e.tick === seg.tick);
      expect(
        directBossHitsAfterDet.length,
        'mine at t=0.45 must detonate BEFORE direct impact on charge-interrupted Boss displaced to t=0.79',
      ).toBe(1);
    });

    it('preserves mid-combat JSON round-trip determinism & bounded recheck immunity with multiple pylons and mines', () => {
      const cards = ['ballistics-arc-pylon-beacon', 'ballistics-slag-mine-stake'] as const;
      const probe = probeSingleShotSegments(15027, 'ashlance', cards, TURRET_X, 200, 40);
      const seg = probe.segments.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const pylon1Pos = pointAtEntryT(seg, 18, 0.06);
      const bossPos = pointAtEntryT(seg, 38, 0.24);
      const pylon2Pos = pointAtEntryT(seg, 18, 0.42);
      const mine1Pos = pointAtEntryT(seg, 14, 0.56);
      const mine2Pos = pointAtEntryT(seg, 14, 0.70);
      const aegisPos = pointAtEntryT(seg, 20, 0.86);

      const buildSim = (): SimState => {
        const s = makeTurretSim(15027, 'ashlance', cards, 5);
        s.ashers.push(
          makeIronspineBoss({ id: 561, x: bossPos.x, y: bossPos.y, hp: 366, maxHp: 560 }),
          makeSlagAegis({ id: 562, x: aegisPos.x, y: aegisPos.y }),
        );
        s.deployables.push(
          {
            id: 961,
            kind: 'arc_pylon',
            x: pylon1Pos.x,
            y: pylon1Pos.y,
            radius: 18,
            permanent: false,
            remainingTicks: 600,
            maxTicks: 600,
            actionCooldownTicks: 999,
            relayCooldownTicks: 0,
            hp: 0,
            maxHp: 0,
            createdAtTick: -5,
            side: 0,
          },
          {
            id: 962,
            kind: 'arc_pylon',
            x: pylon2Pos.x,
            y: pylon2Pos.y,
            radius: 18,
            permanent: false,
            remainingTicks: 600,
            maxTicks: 600,
            actionCooldownTicks: 999,
            relayCooldownTicks: 0,
            hp: 0,
            maxHp: 0,
            createdAtTick: -5,
            side: 0,
          },
          {
            id: 963,
            kind: 'slag_mine_stake',
            x: mine1Pos.x,
            y: mine1Pos.y,
            radius: 14,
            permanent: false,
            remainingTicks: 1080,
            maxTicks: 1080,
            actionCooldownTicks: seg.tick,
            relayCooldownTicks: 0,
            hp: 0,
            maxHp: 0,
            createdAtTick: -5,
            side: 0,
          },
          {
            id: 964,
            kind: 'slag_mine_stake',
            x: mine2Pos.x,
            y: mine2Pos.y,
            radius: 14,
            permanent: false,
            remainingTicks: 1080,
            maxTicks: 1080,
            actionCooldownTicks: seg.tick,
            relayCooldownTicks: 0,
            hp: 0,
            maxHp: 0,
            createdAtTick: -5,
            side: 0,
          },
        );
        return s;
      };

      const continuous = buildSim();
      const splitPoint = Math.max(2, seg.tick - 3);
      const eventsCont: SimEvent[] = [];
      let restored: SimState | null = null;
      const eventsRestored: SimEvent[] = [];

      for (let t = 0; t < seg.tick; t += 1) {
        const input = { aimX: TURRET_X, aimY: 200, holdFire: t > 0 };
        eventsCont.push(...stepSim(continuous, input));
        if (t + 1 === splitPoint) {
          restored = JSON.parse(JSON.stringify(continuous)) as SimState;
        } else if (restored !== null) {
          eventsRestored.push(...stepSim(restored, input));
        }
      }

      expect(restored).not.toBeNull();
      expect(hashSimState(restored!)).toBe(hashSimState(continuous));

      // Double-trigger immunity across 2 pylons + 2 mines on the same tick segment:
      // global pylon cooldown restricts relay to pylon1 (id 961); per-projectile mine guard restricts detonation to mine1 (id 963).
      const pylonArcs = eventsCont.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true,
      );
      const uniquePylonOrigins = new Set(pylonArcs.map((a) => `${Math.round(a.fromX)}:${Math.round(a.fromY)}`));
      expect(uniquePylonOrigins.size).toBe(1);
      const mineDets = eventsCont.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate' && e.empowered === true,
      );
      expect(mineDets.length).toBe(1);
      expect(mineDets[0]!.deployableId).toBe(963);
      expect(continuous.deployables.some((d) => d.id === 964)).toBe(true);
      expect(eventsRestored.some((e) => e.type === 'slag_mine_detonate')).toBe(true);
    });

    it('[AE-R1-1] tidereel return (vy>0, pierceLeft=0): #56 relay -> #40 pushes Boss #305 from t=0.68 to t<0.55 IN FRONT of #57 mine -> direct blade hit lands on Boss and mine does NOT prematurely detonate', () => {
      const cards = [
        'ballistics-arc-pylon-beacon',
        'ballistics-slag-mine-stake',
        'ballistics-shatter-breach-charge',
      ] as const;
      const probe = probeSingleShotSegments(15028, 'tidereel', cards, TURRET_X, 240, 180);
      const returnSegs = probe.segments.filter((s) => s.bladePhase === 'return');
      expect(returnSegs.length).toBeGreaterThan(15);

      const preSeg1 = returnSegs[2]!;
      const preSeg2 = returnSegs[5]!;
      const preSeg3 = returnSegs[8]!;
      const targetSeg = returnSegs[13]!;
      expect(targetSeg.y).toBeGreaterThan(targetSeg.prevY);

      const pylonPos = pointAtEntryT(targetSeg, 18, 0.05);
      const minePos = pointAtEntryT(targetSeg, 14, 0.55);
      const bossPos = pointAtEntryT(targetSeg, 38, 0.68);

      const s = makeTurretSim(15028, 'tidereel', cards, 5);
      const allEvents: SimEvent[] = [];
      let placedReturnEntities = false;
      let bossRef: Asher | null = null;
      for (let t = 0; t < targetSeg.tick; t += 1) {
        if (!placedReturnEntities && s.projectiles[0]?.bladePhase === 'return') {
          placedReturnEntities = true;
          const remainingTicksToTarget = targetSeg.tick - s.tick;
          const p1 = pointAtEntryT(preSeg1, 10, 0.5);
          const p2 = pointAtEntryT(preSeg2, 10, 0.5);
          const p3 = pointAtEntryT(preSeg3, 10, 0.5);
          const boss305 = makeIronspineBoss({
            id: 305,
            x: bossPos.x,
            y: bossPos.y,
            radius: 38,
            hp: 500,
            maxHp: 560,
            formIndex: 3,
            kbResist: 0.75,
          });
          bossRef = boss305;
          const offRayShieldedBoss = makeIronspineBoss({
            id: 570,
            kind: 'tidebringer-veilcaster',
            tidebringerId: 'tidebringer-veilcaster',
            x: bossPos.x,
            y: bossPos.y + 82,
            radius: 38,
            hp: 500,
            maxHp: 560,
            shield: 26,
            maxShield: 120,
            formIndex: 2,
            telegraphKind: 'ranged_barrage',
            telegraphTicksLeft: 30,
            telegraphTotalTicks: 45,
            telegraphDamageTaken: 35,
            telegraphShieldDamageTaken: 0,
            chargeInterruptThresholdRatio: 0.06,
            chargeInterruptPushbackPx: 0,
          });
          s.ashers.push(
            makeAsher({ id: 571, x: p1.x, y: p1.y, radius: 10, hp: 500, maxHp: 500 }),
            makeAsher({ id: 572, x: p2.x, y: p2.y, radius: 10, hp: 500, maxHp: 500 }),
            makeAsher({ id: 573, x: p3.x, y: p3.y, radius: 10, hp: 500, maxHp: 500 }),
            boss305,
            offRayShieldedBoss,
          );
          s.deployables.push(
            {
              id: 971,
              kind: 'arc_pylon',
              x: pylonPos.x,
              y: pylonPos.y,
              radius: 18,
              permanent: false,
              remainingTicks: 600,
              maxTicks: 600,
              actionCooldownTicks: 999,
              relayCooldownTicks: 0,
              hp: 0,
              maxHp: 0,
              createdAtTick: s.tick - 5,
              side: 0,
            },
            {
              id: 972,
              kind: 'slag_mine_stake',
              x: minePos.x,
              y: minePos.y,
              radius: 14,
              permanent: false,
              remainingTicks: 1080,
              maxTicks: 1080,
              actionCooldownTicks: remainingTicksToTarget,
              relayCooldownTicks: 0,
              hp: 0,
              maxHp: 0,
              createdAtTick: s.tick - 5,
              side: 0,
            },
          );
        }
        allEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: t > 0 }));
      }

      expect(placedReturnEntities).toBe(true);
      expect(allEvents.some((e) => e.type === 'shatter_breach_cone' && e.tick === targetSeg.tick)).toBe(true);
      expect(bossRef!.y, 'Boss #305 pushed upward strictly in front of #57 slag mine').toBeLessThan(bossPos.y - 5);

      const directBossHits = allEvents.filter(
        (e): e is HitEvent =>
          e.type === 'hit' &&
          e.targetId === 305 &&
          e.tick === targetSeg.tick &&
          e.piercedCount === 3,
      );
      const mineDets = allEvents.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate' && e.deployableId === 972,
      );

      expect(
        directBossHits.length,
        'AE-R1-1 (pierceLeft=0): direct blade hit MUST land on upward-displaced Boss #305 before #57 mine',
      ).toBe(1);
      expect(
        mineDets.length,
        'AE-R1-1 (pierceLeft=0): #57 slag mine behind displaced Boss #305 must NOT prematurely detonate',
      ).toBe(0);
      expect(s.deployables.some((d) => d.id === 972)).toBe(true);
    });

    it('[AE-R1-1] tidereel return (vy>0, pierceLeft=1): #56 relay -> #40 pushes Boss #305 in front of #57 -> direct blade hit lands FIRST and #57 detonates AFTERWARD in spatial order', () => {
      const cards = [
        'ballistics-arc-pylon-beacon',
        'ballistics-slag-mine-stake',
        'ballistics-shatter-breach-charge',
      ] as const;
      const probe = probeSingleShotSegments(15029, 'tidereel', cards, TURRET_X, 240, 180);
      const returnSegs = probe.segments.filter((s) => s.bladePhase === 'return');
      expect(returnSegs.length).toBeGreaterThan(15);

      // Spend only 2 return pierces (3 -> 1) so blade can hit displaced Boss #305 FIRST and then detonate #57 AFTERWARD
      const preSeg1 = returnSegs[2]!;
      const preSeg2 = returnSegs[5]!;
      const targetSeg = returnSegs[13]!;
      expect(targetSeg.y).toBeGreaterThan(targetSeg.prevY);

      const pylonPos = pointAtEntryT(targetSeg, 18, 0.05);
      const minePos = pointAtEntryT(targetSeg, 14, 0.55);
      const bossPos = pointAtEntryT(targetSeg, 38, 0.68);

      const s = makeTurretSim(15029, 'tidereel', cards, 5);
      const allEvents: SimEvent[] = [];
      let placedReturnEntities = false;
      let bossRef: Asher | null = null;
      for (let t = 0; t < targetSeg.tick; t += 1) {
        if (!placedReturnEntities && s.projectiles[0]?.bladePhase === 'return') {
          placedReturnEntities = true;
          const remainingTicksToTarget = targetSeg.tick - s.tick;
          const p1 = pointAtEntryT(preSeg1, 10, 0.5);
          const p2 = pointAtEntryT(preSeg2, 10, 0.5);
          const boss305 = makeIronspineBoss({
            id: 305,
            x: bossPos.x,
            y: bossPos.y,
            radius: 38,
            hp: 500,
            maxHp: 560,
            formIndex: 3,
            kbResist: 0.75,
          });
          bossRef = boss305;
          const offRayShieldedBoss = makeIronspineBoss({
            id: 580,
            kind: 'tidebringer-veilcaster',
            tidebringerId: 'tidebringer-veilcaster',
            x: bossPos.x,
            y: bossPos.y + 82,
            radius: 38,
            hp: 500,
            maxHp: 560,
            shield: 26,
            maxShield: 120,
            formIndex: 2,
            telegraphKind: 'ranged_barrage',
            telegraphTicksLeft: 30,
            telegraphTotalTicks: 45,
            telegraphDamageTaken: 35,
            telegraphShieldDamageTaken: 0,
            chargeInterruptThresholdRatio: 0.06,
            chargeInterruptPushbackPx: 0,
          });
          s.ashers.push(
            makeAsher({ id: 581, x: p1.x, y: p1.y, radius: 10, hp: 500, maxHp: 500 }),
            makeAsher({ id: 582, x: p2.x, y: p2.y, radius: 10, hp: 500, maxHp: 500 }),
            boss305,
            offRayShieldedBoss,
          );
          s.deployables.push(
            {
              id: 981,
              kind: 'arc_pylon',
              x: pylonPos.x,
              y: pylonPos.y,
              radius: 18,
              permanent: false,
              remainingTicks: 600,
              maxTicks: 600,
              actionCooldownTicks: 999,
              relayCooldownTicks: 0,
              hp: 0,
              maxHp: 0,
              createdAtTick: s.tick - 5,
              side: 0,
            },
            {
              id: 982,
              kind: 'slag_mine_stake',
              x: minePos.x,
              y: minePos.y,
              radius: 14,
              permanent: false,
              remainingTicks: 1080,
              maxTicks: 1080,
              actionCooldownTicks: remainingTicksToTarget,
              relayCooldownTicks: 0,
              hp: 0,
              maxHp: 0,
              createdAtTick: s.tick - 5,
              side: 0,
            },
          );
        }
        allEvents.push(...stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: t > 0 }));
      }

      expect(placedReturnEntities).toBe(true);
      expect(allEvents.some((e) => e.type === 'shatter_breach_cone' && e.tick === targetSeg.tick)).toBe(true);
      expect(bossRef!.y, 'Boss #305 pushed upward strictly in front of #57 slag mine').toBeLessThan(bossPos.y - 5);

      const directBossHitIdx = allEvents.findIndex(
        (e) =>
          e.type === 'hit' &&
          e.targetId === 305 &&
          e.tick === targetSeg.tick &&
          e.piercedCount === 2,
      );
      const detIdx = allEvents.findIndex(
        (e) =>
          e.type === 'slag_mine_detonate' &&
          e.deployableId === 982 &&
          e.empowered === true &&
          e.tick === targetSeg.tick,
      );

      expect(directBossHitIdx, 'direct blade hit on Boss #305 must land').toBeGreaterThanOrEqual(0);
      expect(detIdx, '#57 slag mine must still detonate with remaining pierce').toBeGreaterThanOrEqual(0);
      expect(
        directBossHitIdx,
        'AE-R1-1 (pierceLeft=1): direct blade hit on displaced Boss #305 MUST precede #57 slag mine detonation in spatial order',
      ).toBeLessThan(detIdx);
      expect(s.deployables.some((d) => d.id === 982)).toBe(false);
    });
  });
});
