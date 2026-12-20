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
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type ArcChainEvent,
  type Asher,
  type BossAbilityEvent,
  type DeployableEntity,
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
  name: `SliceAH第${tide}潮`,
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
  pierce: number,
  tide = 5,
): SimState {
  const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
  const s = createSimState(seed, {
    ...opts,
    turretSpec: {
      ...opts.turretSpec,
      pierce,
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
    hp: 500,
    maxHp: 500,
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

function makeIronspineBoss(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return makeAsher({
    kind: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    archetype: 'warden',
    radius: 38,
    hp: 500,
    maxHp: 560,
    shield: 0,
    maxShield: 157,
    armor: 0,
    hardness: 0.45,
    baseHardness: 0.45,
    kbResist: 0.85,
    isBoss: true,
    entranceComplete: true,
    formIndex: 3,
    tidebringerId: 'tidebringer-ironspine',
    summonCooldownTicks: 999,
    pressureCooldownTicks: 999,
    ...overrides,
  });
}

function makePylon(id: number, x: number, y: number, createdAtTick = -5): DeployableEntity {
  return {
    id,
    kind: 'arc_pylon',
    x,
    y,
    radius: 18,
    permanent: false,
    remainingTicks: 600,
    maxTicks: 600,
    actionCooldownTicks: 999,
    relayCooldownTicks: 0,
    hp: 0,
    maxHp: 0,
    createdAtTick,
    side: 0,
  };
}

function makeSlagMine(
  id: number,
  x: number,
  y: number,
  armingCountdownTicks: number,
  createdAtTick = -5,
): DeployableEntity {
  return {
    id,
    kind: 'slag_mine_stake',
    x,
    y,
    radius: 14,
    permanent: false,
    remainingTicks: 1080,
    maxTicks: 1080,
    actionCooldownTicks: armingCountdownTicks,
    relayCooldownTicks: 0,
    hp: 0,
    maxHp: 0,
    createdAtTick,
    side: 0,
  };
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
  pierce: number,
  aimX: number,
  aimY: number,
  maxTicks: number,
): SweptSegmentSample[] {
  const s = makeTurretSim(seed, turretId, cards, pierce);
  const segments: SweptSegmentSample[] = [];
  for (let t = 0; t < maxTicks; t += 1) {
    stepSim(s, { aimX, aimY, holdFire: t > 0 });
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
    } else if (t > 2) {
      break;
    }
  }
  return segments;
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

const BOTH_CARDS = ['ballistics-arc-pylon-beacon', 'ballistics-slag-mine-stake'] as const;

describe('Core Slice AH — R152-1 spatial tHit ordering between #56 arc_pylon and #57 slag_mine_stake', () => {
  describe('1. Linear post-loop (ashlance, pierce=0, #57 t=0.20 < #56 t=0.80)', () => {
    it('consumes 0-pierce shot at #57 first without phantom-triggering #56 or burning relay cooldown', () => {
      const segs = probeSingleShotSegments(15201, 'ashlance', BOTH_CARDS, 0, TURRET_X, 200, 40);
      const seg = segs.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const minePos = pointAtEntryT(seg, 14, 0.2);
      const pylonPos = pointAtEntryT(seg, 18, 0.8);

      const s = makeTurretSim(15201, 'ashlance', BOTH_CARDS, 0);
      // Off-ray enemy inside #56 relay radius (120px) so #56 WOULD trigger if checked first
      const offRayEnemy = makeAsher({
        id: 101,
        x: pylonPos.x + 70,
        y: pylonPos.y,
        hp: 500,
        maxHp: 500,
      });
      s.ashers.push(offRayEnemy);
      const pylon = makePylon(901, pylonPos.x, pylonPos.y);
      const mine = makeSlagMine(902, minePos.x, minePos.y, seg.tick);
      s.deployables.push(pylon, mine);

      const events: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        events.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }

      const mineDets = events.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );
      const pylonArcs = events.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true,
      );

      expect(mineDets.length).toBe(1);
      expect(mineDets[0]!.empowered).toBe(true);
      expect(mineDets[0]!.tick).toBe(seg.tick);
      expect(pylonArcs.length, '#56 behind #57 must NOT phantom-trigger on 0-pierce linear post-loop').toBe(0);
      expect(pylon.relayCooldownTicks, 'local pylon relay cooldown must remain 0').toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks, 'global pylon relay cooldown must remain 0').toBe(0);
      expect(s.deployables.some((d) => d.id === 902)).toBe(false);
    });
  });

  describe('2. Linear pre-hit (ashlance, pierce=0, #57 t=0.15 < #56 t=0.65 < enemy t=0.95)', () => {
    it('consumes 0-pierce shot at #57 in pre-hit loop without phantom-triggering #56 or hitting enemy', () => {
      const segs = probeSingleShotSegments(15202, 'ashlance', BOTH_CARDS, 0, TURRET_X, 200, 40);
      const seg = segs.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const minePos = pointAtEntryT(seg, 14, 0.15);
      const pylonPos = pointAtEntryT(seg, 18, 0.65);
      const enemyPos = pointAtEntryT(seg, 12, 0.95);

      const s = makeTurretSim(15202, 'ashlance', BOTH_CARDS, 0);
      const enemy = makeAsher({ id: 201, x: enemyPos.x, y: enemyPos.y, hp: 500, maxHp: 500 });
      s.ashers.push(enemy);
      const pylon = makePylon(911, pylonPos.x, pylonPos.y);
      const mine = makeSlagMine(912, minePos.x, minePos.y, seg.tick);
      s.deployables.push(pylon, mine);

      const events: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        events.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }

      const mineDets = events.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );
      const pylonArcs = events.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true,
      );
      const detIdx = events.findIndex((e) => e.type === 'slag_mine_detonate');
      const postDetDirectHits = events
        .slice(detIdx + 1)
        .filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 201 && e.tick === seg.tick);

      expect(mineDets.length).toBe(1);
      expect(mineDets[0]!.empowered).toBe(true);
      expect(pylonArcs.length, '#56 behind #57 must NOT phantom-trigger in linear pre-hit loop').toBe(0);
      expect(postDetDirectHits.length, '0-pierce shot consumed by #57 must not hit enemy at t=0.95').toBe(0);
      expect(pylon.relayCooldownTicks).toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
    });
  });

  describe('3. Linear piercing (ridgebreaker, pierce=1, #57 t=0.15 < #56 t=0.85)', () => {
    it('kills 10 HP target with #57 first and preserves empty-pylon protection (pylonRelayCd === 0)', () => {
      const segs = probeSingleShotSegments(15203, 'ridgebreaker', BOTH_CARDS, 1, TURRET_X, 200, 40);
      const seg = segs.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const minePos = pointAtEntryT(seg, 14, 0.15);
      const pylonPos = pointAtEntryT(seg, 18, 0.85);

      const s = makeTurretSim(15203, 'ridgebreaker', BOTH_CARDS, 1);
      // Off-ray 10 HP target inside BOTH #57 empowered blast (86.25px) and #56 relay (120px)
      const fragileEnemy = makeAsher({
        id: 301,
        x: minePos.x + 55,
        y: (minePos.y + pylonPos.y) * 0.5,
        hp: 10,
        maxHp: 10,
      });
      s.ashers.push(fragileEnemy);
      const pylon = makePylon(921, pylonPos.x, pylonPos.y);
      const mine = makeSlagMine(922, minePos.x, minePos.y, seg.tick);
      s.deployables.push(pylon, mine);

      const events: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        events.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }

      const mineDets = events.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );
      const pylonArcs = events.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true,
      );

      expect(mineDets.length).toBe(1);
      expect(fragileEnemy.hp).toBe(0);
      expect(pylonArcs.length, '#57 blast kills only target before #56 is reached -> 0 arc_chain').toBe(0);
      expect(pylon.relayCooldownTicks, 'empty-pylon protection must keep local cooldown at 0').toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks, 'global relay cooldown must remain 0').toBe(0);
    });

    it('triggers #57 strictly BEFORE #56 when a 500 HP enemy survives in both ranges (post-loop & pre-hit)', () => {
      const segs = probeSingleShotSegments(15204, 'ridgebreaker', BOTH_CARDS, 1, TURRET_X, 200, 40);
      const seg = segs.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      // A. Post-loop variant (off-ray 500 HP enemy)
      const minePos = pointAtEntryT(seg, 14, 0.15);
      const pylonPos = pointAtEntryT(seg, 18, 0.85);
      const sPost = makeTurretSim(15204, 'ridgebreaker', BOTH_CARDS, 1);
      const tankOffRay = makeAsher({
        id: 311,
        x: minePos.x + 55,
        y: (minePos.y + pylonPos.y) * 0.5,
        hp: 500,
        maxHp: 500,
      });
      sPost.ashers.push(tankOffRay);
      sPost.deployables.push(
        makePylon(923, pylonPos.x, pylonPos.y),
        makeSlagMine(924, minePos.x, minePos.y, seg.tick),
      );

      const postEvents: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        postEvents.push(...stepSim(sPost, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }
      const postDetIdx = postEvents.findIndex((e) => e.type === 'slag_mine_detonate');
      const postArcIdx = postEvents.findIndex(
        (e) => e.type === 'arc_chain' && e.viaPylon === true,
      );
      expect(postDetIdx).toBeGreaterThanOrEqual(0);
      expect(postArcIdx).toBeGreaterThanOrEqual(0);
      expect(postDetIdx, 'post-loop: slag_mine_detonate MUST precede arc_chain').toBeLessThan(postArcIdx);

      // B. Pre-hit variant (on-ray 500 HP enemy at t=0.95 behind #56 at t=0.65)
      const pylonPrePos = pointAtEntryT(seg, 18, 0.65);
      const enemyPrePos = pointAtEntryT(seg, 12, 0.95);
      const sPre = makeTurretSim(15204, 'ridgebreaker', BOTH_CARDS, 1);
      sPre.ashers.push(
        makeAsher({ id: 312, x: enemyPrePos.x, y: enemyPrePos.y, hp: 500, maxHp: 500 }),
      );
      sPre.deployables.push(
        makePylon(925, pylonPrePos.x, pylonPrePos.y),
        makeSlagMine(926, minePos.x, minePos.y, seg.tick),
      );

      const preEvents: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        preEvents.push(...stepSim(sPre, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }
      const preDetIdx = preEvents.findIndex((e) => e.type === 'slag_mine_detonate');
      const preArcIdx = preEvents.findIndex(
        (e) => e.type === 'arc_chain' && e.viaPylon === true,
      );
      const directHitIdx = preEvents.findIndex(
        (e, idx) => idx > preArcIdx && e.type === 'hit' && e.targetId === 312 && e.tick === seg.tick,
      );
      expect(preDetIdx).toBeGreaterThanOrEqual(0);
      expect(preArcIdx).toBeGreaterThanOrEqual(0);
      expect(preDetIdx, 'pre-hit: slag_mine_detonate MUST precede arc_chain').toBeLessThan(preArcIdx);
      expect(directHitIdx, 'pre-hit: direct impact on enemy at t=0.95 lands AFTER both #57 and #56').toBeGreaterThan(preArcIdx);
    });
  });

  describe('4. tidereel outbound pre-hit, post-loop, and piercing spatial order', () => {
    it('outbound post-loop (pierce=0, #57 t=0.15 < #56 t=0.65) consumes blade at #57 with 0 arc_chain', () => {
      const segs = probeSingleShotSegments(15205, 'tidereel', BOTH_CARDS, 0, TURRET_X, 240, 120);
      const seg = segs.find((s) => s.bladePhase === 'outbound' && s.prevY <= 520 && s.y >= 450)!;
      expect(seg).toBeDefined();

      const minePos = pointAtEntryT(seg, 14, 0.15);
      const pylonPos = pointAtEntryT(seg, 18, 0.65);

      const s = makeTurretSim(15205, 'tidereel', BOTH_CARDS, 0);
      s.ashers.push(makeAsher({ id: 401, x: pylonPos.x + 65, y: pylonPos.y, hp: 500, maxHp: 500 }));
      const pylon = makePylon(931, pylonPos.x, pylonPos.y);
      const mine = makeSlagMine(932, minePos.x, minePos.y, seg.tick);
      s.deployables.push(pylon, mine);

      const events: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        events.push(...stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: t > 0 }));
      }

      expect(events.filter((e) => e.type === 'slag_mine_detonate').length).toBe(1);
      expect(events.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(0);
      expect(pylon.relayCooldownTicks).toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
      expect(s.projectiles[0]!.pierceLeft).toBe(-1);
    });

    it('outbound pre-hit (pierce=0, #57 t=0.15 < #56 t=0.65 < enemy t=0.95) consumes blade at #57 with 0 arc_chain & 0 direct hit', () => {
      const segs = probeSingleShotSegments(15206, 'tidereel', BOTH_CARDS, 0, TURRET_X, 240, 120);
      const seg = segs.find((s) => s.bladePhase === 'outbound' && s.prevY <= 520 && s.y >= 450)!;
      expect(seg).toBeDefined();

      const minePos = pointAtEntryT(seg, 14, 0.15);
      const pylonPos = pointAtEntryT(seg, 18, 0.65);
      const enemyPos = pointAtEntryT(seg, 12, 0.95);

      const s = makeTurretSim(15206, 'tidereel', BOTH_CARDS, 0);
      s.ashers.push(makeAsher({ id: 402, x: enemyPos.x, y: enemyPos.y, hp: 500, maxHp: 500 }));
      const pylon = makePylon(933, pylonPos.x, pylonPos.y);
      const mine = makeSlagMine(934, minePos.x, minePos.y, seg.tick);
      s.deployables.push(pylon, mine);

      const events: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        events.push(...stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: t > 0 }));
      }

      const detIdx = events.findIndex((e) => e.type === 'slag_mine_detonate');
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(events.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(0);
      expect(
        events
          .slice(detIdx + 1)
          .filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 402 && e.tick === seg.tick).length,
      ).toBe(0);
      expect(pylon.relayCooldownTicks).toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
    });

    it('outbound piercing (pierce=1, #57 t=0.15 < #56 t=0.65) preserves empty-pylon protection on kill & exact spatial order on survival', () => {
      const segs = probeSingleShotSegments(15207, 'tidereel', BOTH_CARDS, 1, TURRET_X, 240, 120);
      const seg = segs.find((s) => s.bladePhase === 'outbound' && s.prevY <= 520 && s.y >= 450)!;
      expect(seg).toBeDefined();

      const minePos = pointAtEntryT(seg, 14, 0.15);
      const pylonPos = pointAtEntryT(seg, 18, 0.65);

      // Variant A: 10 HP enemy killed by #57 -> pylon stays unused
      const sKill = makeTurretSim(15207, 'tidereel', BOTH_CARDS, 1);
      const fragile = makeAsher({ id: 403, x: minePos.x + 55, y: minePos.y, hp: 10, maxHp: 10 });
      const pylonA = makePylon(935, pylonPos.x, pylonPos.y);
      sKill.ashers.push(fragile);
      sKill.deployables.push(pylonA, makeSlagMine(936, minePos.x, minePos.y, seg.tick));
      const evKill: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        evKill.push(...stepSim(sKill, { aimX: TURRET_X, aimY: 240, holdFire: t > 0 }));
      }
      expect(fragile.hp).toBe(0);
      expect(evKill.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(0);
      expect(pylonA.relayCooldownTicks).toBe(0);
      expect(sKill.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);

      // Variant B: 500 HP surviving enemy -> slag_mine_detonate strictly BEFORE arc_chain
      const sSurv = makeTurretSim(15207, 'tidereel', BOTH_CARDS, 1);
      sSurv.ashers.push(makeAsher({ id: 404, x: minePos.x + 55, y: minePos.y, hp: 500, maxHp: 500 }));
      sSurv.deployables.push(
        makePylon(937, pylonPos.x, pylonPos.y),
        makeSlagMine(938, minePos.x, minePos.y, seg.tick),
      );
      const evSurv: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        evSurv.push(...stepSim(sSurv, { aimX: TURRET_X, aimY: 240, holdFire: t > 0 }));
      }
      const detIdx = evSurv.findIndex((e) => e.type === 'slag_mine_detonate');
      const arcIdx = evSurv.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(arcIdx).toBeGreaterThanOrEqual(0);
      expect(detIdx).toBeLessThan(arcIdx);
    });
  });

  describe('5. tidereel return pre-hit, post-loop, piercing, and hover spatial order', () => {
    function runTidereelReturnScenario(
      seed: number,
      pierce: number,
      setup: (s: SimState, targetSeg: SweptSegmentSample, remainingTicksToTarget: number) => void,
    ): { state: SimState; events: SimEvent[]; targetSeg: SweptSegmentSample } {
      const segs = probeSingleShotSegments(seed, 'tidereel', BOTH_CARDS, pierce, TURRET_X, 240, 200);
      const returnSegs = segs.filter((s) => s.bladePhase === 'return');
      expect(returnSegs.length).toBeGreaterThan(15);
      const targetSeg = returnSegs[10]!;

      const s = makeTurretSim(seed, 'tidereel', BOTH_CARDS, pierce);
      const events: SimEvent[] = [];
      let placed = false;
      for (let t = 0; t < targetSeg.tick; t += 1) {
        if (!placed && s.projectiles[0]?.bladePhase === 'return') {
          placed = true;
          setup(s, targetSeg, targetSeg.tick - s.tick);
        }
        events.push(...stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: t > 0 }));
      }
      expect(placed).toBe(true);
      return { state: s, events, targetSeg };
    }

    it('return post-loop (pierce=0, #57 t=0.15 < #56 t=0.65) consumes blade at #57 with 0 arc_chain', () => {
      let pylonRef: DeployableEntity | null = null;
      const { state, events } = runTidereelReturnScenario(15208, 0, (s, seg, remTicks) => {
        const minePos = pointAtEntryT(seg, 14, 0.15);
        const pylonPos = pointAtEntryT(seg, 18, 0.65);
        s.ashers.push(makeAsher({ id: 501, x: pylonPos.x + 65, y: pylonPos.y, hp: 500, maxHp: 500 }));
        pylonRef = makePylon(941, pylonPos.x, pylonPos.y, s.tick - 5);
        s.deployables.push(pylonRef, makeSlagMine(942, minePos.x, minePos.y, remTicks, s.tick - 5));
      });

      expect(events.filter((e) => e.type === 'slag_mine_detonate').length).toBe(1);
      expect(events.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(0);
      expect(pylonRef!.relayCooldownTicks).toBe(0);
      expect(state.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
      expect(state.projectiles[0]!.pierceLeft).toBe(-1);
    });

    it('return pre-hit (pierce=0, #57 t=0.15 < #56 t=0.65 < enemy t=0.95) consumes blade at #57 with 0 arc_chain & 0 direct hit', () => {
      let pylonRef: DeployableEntity | null = null;
      const { state, events, targetSeg } = runTidereelReturnScenario(15209, 0, (s, seg, remTicks) => {
        const minePos = pointAtEntryT(seg, 14, 0.15);
        const pylonPos = pointAtEntryT(seg, 18, 0.65);
        const enemyPos = pointAtEntryT(seg, 12, 0.95);
        s.ashers.push(makeAsher({ id: 502, x: enemyPos.x, y: enemyPos.y, hp: 500, maxHp: 500 }));
        pylonRef = makePylon(943, pylonPos.x, pylonPos.y, s.tick - 5);
        s.deployables.push(pylonRef, makeSlagMine(944, minePos.x, minePos.y, remTicks, s.tick - 5));
      });

      const detIdx = events.findIndex((e) => e.type === 'slag_mine_detonate');
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(events.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(0);
      expect(
        events
          .slice(detIdx + 1)
          .filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 502 && e.tick === targetSeg.tick).length,
      ).toBe(0);
      expect(pylonRef!.relayCooldownTicks).toBe(0);
      expect(state.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
    });

    it('return piercing (pierce=1, #57 t=0.15 < #56 t=0.65) preserves empty-pylon protection on kill & exact spatial order on survival', () => {
      let pylonKillRef: DeployableEntity | null = null;
      let fragileRef: Asher | null = null;
      const killRun = runTidereelReturnScenario(15210, 1, (s, seg, remTicks) => {
        const minePos = pointAtEntryT(seg, 14, 0.15);
        const pylonPos = pointAtEntryT(seg, 18, 0.65);
        fragileRef = makeAsher({ id: 503, x: minePos.x + 55, y: minePos.y, hp: 10, maxHp: 10 });
        pylonKillRef = makePylon(945, pylonPos.x, pylonPos.y, s.tick - 5);
        s.ashers.push(fragileRef);
        s.deployables.push(pylonKillRef, makeSlagMine(946, minePos.x, minePos.y, remTicks, s.tick - 5));
      });
      expect(fragileRef!.hp).toBe(0);
      expect(killRun.events.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(0);
      expect(pylonKillRef!.relayCooldownTicks).toBe(0);
      expect(killRun.state.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);

      const survRun = runTidereelReturnScenario(15211, 1, (s, seg, remTicks) => {
        const minePos = pointAtEntryT(seg, 14, 0.15);
        const pylonPos = pointAtEntryT(seg, 18, 0.65);
        s.ashers.push(makeAsher({ id: 504, x: minePos.x + 55, y: minePos.y, hp: 500, maxHp: 500 }));
        s.deployables.push(
          makePylon(947, pylonPos.x, pylonPos.y, s.tick - 5),
          makeSlagMine(948, minePos.x, minePos.y, remTicks, s.tick - 5),
        );
      });
      const detIdx = survRun.events.findIndex((e) => e.type === 'slag_mine_detonate');
      const arcIdx = survRun.events.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(arcIdx).toBeGreaterThanOrEqual(0);
      expect(detIdx).toBeLessThan(arcIdx);
    });

    it('hover (pierce=0): closer #57 mine consumes hovering blade before farther #56 pylon', () => {
      const segs = probeSingleShotSegments(15212, 'tidereel', BOTH_CARDS, 0, TURRET_X, 240, 120);
      const hoverSeg = segs.find((s) => s.bladePhase === 'hover')!;
      expect(hoverSeg).toBeDefined();

      const s = makeTurretSim(15212, 'tidereel', BOTH_CARDS, 0);
      let pylonRef: DeployableEntity | null = null;
      const events: SimEvent[] = [];
      let placed = false;
      for (let t = 0; t < hoverSeg.tick + 2; t += 1) {
        if (!placed && s.projectiles[0]?.bladePhase === 'hover') {
          placed = true;
          const bx = s.projectiles[0]!.x;
          const by = s.projectiles[0]!.y;
          // #57 at distance 8px from hover center (< #56 at distance 30px; hoverRadius = 26, combinedR_pylon = 44)
          pylonRef = makePylon(949, bx + 30, by, s.tick - 5);
          s.ashers.push(makeAsher({ id: 505, x: bx + 90, y: by, hp: 500, maxHp: 500 }));
          s.deployables.push(pylonRef, makeSlagMine(950, bx - 8, by, 1, s.tick - 5));
        }
        events.push(...stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: t > 0 }));
      }
      expect(placed).toBe(true);
      expect(events.filter((e) => e.type === 'slag_mine_detonate').length).toBe(1);
      expect(events.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(0);
      expect(pylonRef!.relayCooldownTicks).toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
    });
  });

  describe('6. False pre-hit Boss charge_interrupt / revalidation prevention', () => {
    it('does not falsely trigger Boss charge_interrupt from #56 at t=0.65 when #57 at t=0.15 consumes 0-pierce shot', () => {
      const segs = probeSingleShotSegments(15213, 'ashlance', BOTH_CARDS, 0, TURRET_X, 200, 40);
      const seg = segs.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const minePos = pointAtEntryT(seg, 14, 0.15);
      const pylonPos = pointAtEntryT(seg, 18, 0.65);
      const enemyPos = pointAtEntryT(seg, 12, 0.95);

      const s = makeTurretSim(15213, 'ashlance', BOTH_CARDS, 0, 5);
      const onRayEnemy = makeAsher({ id: 601, x: enemyPos.x, y: enemyPos.y, hp: 500, maxHp: 500 });
      // Place charging Boss strictly OUTSIDE #57 empowered blast (86.25 + 38 = 124.25px)
      // and strictly INSIDE #56 relay radius (120 + 38 = 158px) so ONLY #56 could interrupt it!
      const bossStartX = pylonPos.x + 95;
      const bossStartY = pylonPos.y - 95;
      expect(Math.hypot(bossStartX - pylonPos.x, bossStartY - pylonPos.y)).toBeLessThan(120 + 38);
      expect(Math.hypot(bossStartX - minePos.x, bossStartY - minePos.y)).toBeGreaterThan(86.25 + 38);

      const boss = makeIronspineBoss({
        id: 602,
        x: bossStartX,
        y: bossStartY,
        hp: 500,
        maxHp: 560,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 45,
        telegraphDamageTaken: 33,
        telegraphShieldDamageTaken: 0,
        chargeInterruptThresholdRatio: 0.06,
        chargeInterruptPushbackPx: 24,
      });
      s.ashers.push(onRayEnemy, boss);
      const pylon = makePylon(951, pylonPos.x, pylonPos.y);
      const mine = makeSlagMine(952, minePos.x, minePos.y, seg.tick);
      s.deployables.push(pylon, mine);

      const events: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        events.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }

      const interrupts = events.filter(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      );
      const pylonArcs = events.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true,
      );

      expect(events.filter((e) => e.type === 'slag_mine_detonate').length).toBe(1);
      expect(pylonArcs.length, '#56 behind #57 must not fire on 0-pierce shot').toBe(0);
      expect(interrupts.length, 'no false Boss charge_interrupt from dead bullet').toBe(0);
      expect(boss.y, 'Boss must not receive false charge_interrupt pushback').toBeCloseTo(bossStartY, 6);
      expect(pylon.relayCooldownTicks).toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
    });
  });

  describe('7. Regression guards & determinism', () => {
    it('#56 t=0.15 < #57 t=0.65 still triggers #56 first and then #57 afterward (even on pierce=0)', () => {
      const segs = probeSingleShotSegments(15214, 'ashlance', BOTH_CARDS, 0, TURRET_X, 200, 40);
      const seg = segs.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const pylonPos = pointAtEntryT(seg, 18, 0.15);
      const minePos = pointAtEntryT(seg, 14, 0.65);

      const s = makeTurretSim(15214, 'ashlance', BOTH_CARDS, 0);
      s.ashers.push(makeAsher({ id: 701, x: pylonPos.x + 65, y: pylonPos.y, hp: 500, maxHp: 500 }));
      s.deployables.push(
        makePylon(961, pylonPos.x, pylonPos.y),
        makeSlagMine(962, minePos.x, minePos.y, seg.tick),
      );

      const events: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        events.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }

      const arcIdx = events.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      const detIdx = events.findIndex((e) => e.type === 'slag_mine_detonate');
      expect(arcIdx).toBeGreaterThanOrEqual(0);
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(arcIdx, '#56 at t=0.15 MUST still fire strictly BEFORE #57 at t=0.65').toBeLessThan(detIdx);
    });

    it('empty #56 pylon at t=0.10 does NOT block #57 at t=0.50 (and respects second occupied #56 at t=0.85)', () => {
      const segs = probeSingleShotSegments(15215, 'ashlance', BOTH_CARDS, 0, TURRET_X, 200, 40);
      const seg = segs.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const emptyPylonPos = pointAtEntryT(seg, 18, 0.1);
      const minePos = pointAtEntryT(seg, 14, 0.5);
      const occupiedPylonPos = pointAtEntryT(seg, 18, 0.85);

      // A. Only empty #56 at t=0.10 and #57 at t=0.50 (enemy far outside relay range)
      const sEmptyOnly = makeTurretSim(15215, 'ashlance', BOTH_CARDS, 0);
      const emptyPylonA = makePylon(971, emptyPylonPos.x, emptyPylonPos.y);
      sEmptyOnly.deployables.push(emptyPylonA, makeSlagMine(972, minePos.x, minePos.y, seg.tick));
      const evA: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        evA.push(...stepSim(sEmptyOnly, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }
      expect(evA.filter((e) => e.type === 'slag_mine_detonate').length).toBe(1);
      expect(evA.filter((e) => e.type === 'arc_chain').length).toBe(0);
      expect(emptyPylonA.relayCooldownTicks).toBe(0);

      // B. Empty #56 at t=0.10, #57 at t=0.50, occupied #56 at t=0.85 with pierce=0:
      // empty pylon is skipped, #57 at 0.50 consumes shot -> occupied pylon at 0.85 must NOT fire!
      const sZero = makeTurretSim(15215, 'ashlance', BOTH_CARDS, 0);
      const emptyPylonB = makePylon(973, emptyPylonPos.x, emptyPylonPos.y);
      const occupiedPylonB = makePylon(974, occupiedPylonPos.x, occupiedPylonPos.y);
      // Enemy inside occupiedPylonB (120+12=132px) but strictly OUTSIDE emptyPylonB (120+12=132px)
      // emptyPylonPos.y - occupiedPylonPos.y ~= 18px, so place enemy above occupiedPylonB at y - 122
      const enemyForOccupied = makeAsher({
        id: 702,
        x: occupiedPylonPos.x,
        y: occupiedPylonPos.y - 122,
        hp: 500,
        maxHp: 500,
      });
      expect(Math.hypot(enemyForOccupied.x - occupiedPylonPos.x, enemyForOccupied.y - occupiedPylonPos.y)).toBeLessThan(132);
      expect(Math.hypot(enemyForOccupied.x - emptyPylonPos.x, enemyForOccupied.y - emptyPylonPos.y)).toBeGreaterThan(132);
      sZero.ashers.push(enemyForOccupied);
      sZero.deployables.push(
        emptyPylonB,
        makeSlagMine(975, minePos.x, minePos.y, seg.tick),
        occupiedPylonB,
      );
      const evB: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        evB.push(...stepSim(sZero, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }
      expect(evB.filter((e) => e.type === 'slag_mine_detonate').length).toBe(1);
      expect(evB.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(0);
      expect(occupiedPylonB.relayCooldownTicks).toBe(0);
      expect(sZero.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);

      // C. Same layout with pierce=1: empty #56 skipped, #57 detonates FIRST, then occupied #56 fires SECOND!
      const sPierce = makeTurretSim(15215, 'ashlance', BOTH_CARDS, 1);
      sPierce.ashers.push(
        makeAsher({
          id: 703,
          x: occupiedPylonPos.x,
          y: occupiedPylonPos.y - 122,
          hp: 500,
          maxHp: 500,
        }),
      );
      sPierce.deployables.push(
        makePylon(976, emptyPylonPos.x, emptyPylonPos.y),
        makeSlagMine(977, minePos.x, minePos.y, seg.tick),
        makePylon(978, occupiedPylonPos.x, occupiedPylonPos.y),
      );
      const evC: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        evC.push(...stepSim(sPierce, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }
      const detIdxC = evC.findIndex((e) => e.type === 'slag_mine_detonate');
      const arcIdxC = evC.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      expect(detIdxC).toBeGreaterThanOrEqual(0);
      expect(arcIdxC).toBeGreaterThanOrEqual(0);
      expect(detIdxC).toBeLessThan(arcIdxC);
    });

    it('exact tie tMine === tPylon preserves pylon-first backward compatibility', () => {
      const segs = probeSingleShotSegments(15216, 'ashlance', BOTH_CARDS, 0, TURRET_X, 200, 40);
      const seg = segs.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      // Exact same entry tHit = 0.40 for both circles
      const pylonPos = pointAtEntryT(seg, 18, 0.4);
      const minePos = pointAtEntryT(seg, 14, 0.4);

      const s = makeTurretSim(15216, 'ashlance', BOTH_CARDS, 0);
      s.ashers.push(makeAsher({ id: 704, x: pylonPos.x + 65, y: pylonPos.y, hp: 500, maxHp: 500 }));
      s.deployables.push(
        makeSlagMine(981, minePos.x, minePos.y, seg.tick),
        makePylon(982, pylonPos.x, pylonPos.y),
      );

      const events: SimEvent[] = [];
      for (let t = 0; t < seg.tick; t += 1) {
        events.push(...stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: t > 0 }));
      }

      const arcIdx = events.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      const detIdx = events.findIndex((e) => e.type === 'slag_mine_detonate');
      expect(arcIdx).toBeGreaterThanOrEqual(0);
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(arcIdx, 'exact tMine === tPylon tie keeps pylon first').toBeLessThan(detIdx);
    });

    it('symmetric [AE-R1-1] reverse revalidation: #57 at t=0.05 -> #40 pushes Boss IN FRONT of #56 at t=0.55 on tidereel return -> direct hit lands and #56 behind Boss does NOT fire', () => {
      const cards = [
        'ballistics-arc-pylon-beacon',
        'ballistics-slag-mine-stake',
        'ballistics-shatter-breach-charge',
      ] as const;
      const segs = probeSingleShotSegments(15217, 'tidereel', cards, 1, TURRET_X, 240, 200);
      const returnSegs = segs.filter((s) => s.bladePhase === 'return');
      expect(returnSegs.length).toBeGreaterThan(15);
      const targetSeg = returnSegs[10]!;
      expect(targetSeg.y).toBeGreaterThan(targetSeg.prevY);

      const minePos = pointAtEntryT(targetSeg, 14, 0.05);
      const pylonPos = pointAtEntryT(targetSeg, 18, 0.55);
      const bossPos = pointAtEntryT(targetSeg, 38, 0.68);

      const s = makeTurretSim(15217, 'tidereel', cards, 1, 5);
      const events: SimEvent[] = [];
      let placed = false;
      let bossRef: Asher | null = null;
      let pylonRef: DeployableEntity | null = null;
      for (let t = 0; t < targetSeg.tick; t += 1) {
        if (!placed && s.projectiles[0]?.bladePhase === 'return') {
          placed = true;
          const remTicks = targetSeg.tick - s.tick;
          // Boss #305 starts at t=0.68 (behind #56 at t=0.55); #57 blast shatters off-ray shielded unit's shield
          // firing #40 shatter_breach_cone upward, pushing Boss #305 upward (smaller y -> smaller tHit < 0.55!)
          // strictly in front of #56 pylon! Since pierceLeft went 1 -> 0 at #57, direct blade hit on Boss #305
          // consumes the blade (pierceLeft: 0 -> -1) so #56 behind Boss #305 must NOT fire!
          const boss305 = makeIronspineBoss({
            id: 705,
            x: bossPos.x,
            y: bossPos.y,
            radius: 38,
            hp: 500,
            maxHp: 560,
            formIndex: 3,
            kbResist: 0.75,
          });
          bossRef = boss305;
          // Off-ray charging shielded Boss inside #57 empowered blast (86.25 + 38 = 124.25px), below Boss #705:
          // #57 detonation triggers charge_interrupt whose 30% maxShield backfire (shrapnelDepth=0) shatters
          // its shield and fires #40 shatter_breach_cone upward, pushing Boss #705 upward (smaller y -> t < 0.55)
          // strictly in front of #56 pylon!
          const offRayShieldedBoss = makeIronspineBoss({
            id: 706,
            kind: 'tidebringer-veilcaster',
            tidebringerId: 'tidebringer-veilcaster',
            x: bossPos.x,
            y: bossPos.y + 72,
            radius: 38,
            hp: 500,
            maxHp: 560,
            shield: 95,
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
          expect(Math.hypot(offRayShieldedBoss.x - minePos.x, offRayShieldedBoss.y - minePos.y)).toBeLessThan(86.25 + 38);
          pylonRef = makePylon(985, pylonPos.x, pylonPos.y, s.tick - 5);
          s.ashers.push(boss305, offRayShieldedBoss);
          s.deployables.push(
            pylonRef,
            makeSlagMine(986, minePos.x, minePos.y, remTicks, s.tick - 5),
          );
        }
        events.push(...stepSim(s, { aimX: TURRET_X, aimY: 240, holdFire: t > 0 }));
      }

      expect(placed).toBe(true);
      expect(events.some((e) => e.type === 'shatter_breach_cone' && e.tick === targetSeg.tick)).toBe(true);
      expect(bossRef!.y, 'Boss pushed upward in front of #56').toBeLessThan(bossPos.y - 5);
      expect(events.filter((e) => e.type === 'slag_mine_detonate').length).toBe(1);
      expect(
        events.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length,
        '#56 behind displaced Boss must NOT fire after #57->#40 revalidation puts Boss in front of #56',
      ).toBe(0);
      expect(pylonRef!.relayCooldownTicks).toBe(0);
      expect(
        events.filter((e): e is HitEvent => e.type === 'hit' && e.targetId === 705 && e.tick === targetSeg.tick)
          .length,
      ).toBeGreaterThanOrEqual(1);
    });

    it('preserves twin-run determinism and mid-flight JSON round-trip determinism', () => {
      const segs = probeSingleShotSegments(15218, 'ridgebreaker', BOTH_CARDS, 1, TURRET_X, 200, 40);
      const seg = segs.find((s) => s.prevY <= 520 && s.y >= 440)!;
      expect(seg).toBeDefined();

      const minePos = pointAtEntryT(seg, 14, 0.15);
      const pylonPos = pointAtEntryT(seg, 18, 0.85);

      const buildSim = (): SimState => {
        const s = makeTurretSim(15218, 'ridgebreaker', BOTH_CARDS, 1);
        s.ashers.push(
          makeAsher({
            id: 710,
            x: minePos.x + 55,
            y: (minePos.y + pylonPos.y) * 0.5,
            hp: 500,
            maxHp: 500,
          }),
        );
        s.deployables.push(
          makePylon(991, pylonPos.x, pylonPos.y),
          makeSlagMine(992, minePos.x, minePos.y, seg.tick),
        );
        return s;
      };

      const run1 = buildSim();
      const run2 = buildSim();
      const splitTick = Math.max(2, seg.tick - 3);
      let restored: SimState | null = null;
      const ev1: SimEvent[] = [];
      const ev2: SimEvent[] = [];
      const evRestored: SimEvent[] = [];

      for (let t = 0; t < seg.tick + 2; t += 1) {
        const input = { aimX: TURRET_X, aimY: 200, holdFire: t > 0 };
        ev1.push(...stepSim(run1, input));
        ev2.push(...stepSim(run2, input));
        if (t + 1 === splitTick) {
          restored = JSON.parse(JSON.stringify(run1)) as SimState;
        } else if (restored !== null) {
          evRestored.push(...stepSim(restored, input));
        }
      }

      expect(restored).not.toBeNull();
      expect(hashSimState(run2)).toBe(hashSimState(run1));
      expect(hashSimState(restored!)).toBe(hashSimState(run1));
      expect(ev2).toEqual(ev1);
      expect(evRestored.some((e) => e.type === 'slag_mine_detonate')).toBe(true);
      expect(evRestored.some((e) => e.type === 'arc_chain' && e.viaPylon === true)).toBe(true);
    });
  });
});
