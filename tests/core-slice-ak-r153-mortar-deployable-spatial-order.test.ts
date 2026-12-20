import { describe, expect, it, vi } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import * as cardsExpansion from '../src/sim/cardsExpansion.ts';
import {
  DEFAULT_ASHER_SPEC,
  ROAD_TO_WORLD_SCALE,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type ArcChainEvent,
  type Asher,
  type DeployableEntity,
  type ExpansionDamageCallbacks,
  type FuelAirBlastEvent,
  type MortarDetonateEvent,
  type SimEvent,
  type SimState,
  type SlagContagionEvent,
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
  name: `SliceAK第${tide}潮`,
  isBossTide: false,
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

/**
 * Creates a deterministic delayed_mortar SimState.
 * Uses a custom mortar turret id by default so #57 (`ballistics-slag-mine-stake`) can be drafted
 * cleanly through `applyUpgradeCard` alongside #56/#36/#53 without modifying `src/data/`.
 * Pass `useCanonicalCinderlob = true` to construct canonical `cinderlob` (for non-#57 invariance
 * and direct `hasSlagMineStake` parity verification).
 */
function makeMortarSim(
  seed: number,
  cards: readonly string[],
  options?: { readonly useCanonicalCinderlob?: boolean; readonly tide?: number },
): SimState {
  const useCanonicalCinderlob = options?.useCanonicalCinderlob === true;
  const opts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
  const s = createSimState(seed, {
    ...opts,
    turretSpec: {
      ...opts.turretSpec,
      ...(useCanonicalCinderlob ? {} : { id: 'mortar-spatial-test' }),
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
    },
    maxHp: 5000,
    enableUpgrades: false,
    upgradeCards: FULL_POOL,
    tideProvider: emptyTideProvider,
  });
  s.tide = options?.tide ?? 5;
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

function makePylon(
  id: number,
  x: number,
  y: number,
  options?: { readonly relayCooldownTicks?: number; readonly remainingTicks?: number },
): DeployableEntity {
  return {
    id,
    kind: 'arc_pylon',
    x,
    y,
    radius: 18,
    permanent: false,
    remainingTicks: options?.remainingTicks ?? 600,
    maxTicks: 600,
    actionCooldownTicks: 999,
    relayCooldownTicks: options?.relayCooldownTicks ?? 0,
    hp: 0,
    maxHp: 0,
    createdAtTick: -5,
    side: 0,
  };
}

function makeSlagMine(
  id: number,
  x: number,
  y: number,
  armingCountdownTicks: number,
  options?: { readonly remainingTicks?: number },
): DeployableEntity {
  return {
    id,
    kind: 'slag_mine_stake',
    x,
    y,
    radius: 14,
    permanent: false,
    remainingTicks: options?.remainingTicks ?? 1080,
    maxTicks: 1080,
    actionCooldownTicks: armingCountdownTicks,
    relayCooldownTicks: 0,
    hp: 0,
    maxHp: 0,
    createdAtTick: -5,
    side: 0,
  };
}

interface MortarDetonationProbe {
  readonly detTick: number;
  readonly tx: number;
  readonly ty: number;
  readonly blastR: number;
}

function probeSingleMortarDetonation(
  seed: number,
  cards: readonly string[],
  aimX: number,
  aimY: number,
  useCanonicalCinderlob = false,
): MortarDetonationProbe {
  const s = makeMortarSim(seed, cards, { useCanonicalCinderlob });
  for (let t = 0; t < 120; t += 1) {
    const evs = stepSim(s, { aimX, aimY, holdFire: t === 0 });
    const det = evs.find((e): e is MortarDetonateEvent => e.type === 'mortar_detonate');
    if (det !== undefined) {
      return {
        detTick: det.tick,
        tx: det.x,
        ty: det.y,
        blastR: det.radius,
      };
    }
  }
  throw new Error('Mortar shell did not detonate within 120 ticks');
}

function fireSingleMortarToDetonation(
  state: SimState,
  aimX: number,
  aimY: number,
  detTick: number,
): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < detTick; t += 1) {
    events.push(...stepSim(state, { aimX, aimY, holdFire: t === 0 }));
  }
  return events;
}

const BOTH_CARDS = ['ballistics-arc-pylon-beacon', 'ballistics-slag-mine-stake'] as const;
const BOTH_WITH_CONTAGION = [
  'ballistics-arc-pylon-beacon',
  'ballistics-slag-mine-stake',
  'ballistics-slag-contagion',
] as const;
const BOTH_WITH_FUEL_AIR = [
  'ballistics-arc-pylon-beacon',
  'ballistics-slag-mine-stake',
  'ballistics-scorch-fuel-air',
] as const;

describe('Core Slice AK — R153-4 delayed_mortar #56 arc_pylon vs #57 slag_mine_stake radial distSq spatial ordering', () => {
  describe('1. Armed #57 closer to mortar (tx, ty) than #56', () => {
    it('fires #57 BEFORE #56, clearing the lone fragile target and preserving #56 relay cooldown (empty-pylon protection)', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15301, BOTH_CARDS, aimX, aimY);

      const s = makeMortarSim(15301, BOTH_CARDS);
      // #57 at mortar epicenter (distSq = 0); #56 near outer blast rim (dist = 60px, distSq = 3600)
      const mine = makeSlagMine(901, probe.tx, probe.ty, probe.detTick);
      const pylon = makePylon(902, probe.tx + 60, probe.ty);
      // Lone 15 HP target at tx + 82: strictly outside mortar blast (67 + 12 = 79),
      // inside #57 empowered blast (86.25 + 12 = 98.25) AND inside #56 relay radius (120 + 12 = 132)
      const fragile = makeAsher({
        id: 101,
        x: probe.tx + 82,
        y: probe.ty,
        hp: 15,
        maxHp: 15,
      });
      expect(Math.hypot(fragile.x - probe.tx, fragile.y - probe.ty)).toBeGreaterThan(
        probe.blastR + fragile.radius,
      );
      s.ashers.push(fragile);
      s.deployables.push(pylon, mine);

      const events = fireSingleMortarToDetonation(s, aimX, aimY, probe.detTick);
      const mineDets = events.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );
      const pylonArcs = events.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true,
      );

      expect(mineDets.length).toBe(1);
      expect(mineDets[0]!.empowered).toBe(true);
      expect(mineDets[0]!.hitCount).toBe(1);
      expect(fragile.hp).toBe(0);
      expect(
        pylonArcs.length,
        'closer #57 kills lone target first -> farther #56 must NOT fire',
      ).toBe(0);
      expect(pylon.relayCooldownTicks, 'empty-pylon protection keeps local cooldown at 0').toBe(0);
      expect(
        s.expansionMods!.pylonGlobalRelayCooldownTicks,
        'empty-pylon protection keeps global relay cooldown at 0',
      ).toBe(0);
    });

    it('preserves #57 -> #53 slag_contagion kill credit and #56 empty-pylon cooldown when #57 is closer', () => {
      const aimX = TURRET_X;
      const aimY = 390;
      const probe = probeSingleMortarDetonation(15302, BOTH_WITH_CONTAGION, aimX, aimY);

      const s = makeMortarSim(15302, BOTH_WITH_CONTAGION);
      // #57 at (tx, ty + 15) [distSq = 225]; #56 at (tx, ty - 50) [distSq = 2500]
      const mine = makeSlagMine(911, probe.tx, probe.ty + 15, probe.detTick);
      const pylon = makePylon(912, probe.tx, probe.ty - 50);
      // Fragile 15 HP target at (tx, ty + 80):
      // - dist to mortar = 80 > 67 + 12 (untouched by mortar direct blast)
      // - dist to #57 = 65 <= 71.25 + 12 (inside #57 blast AND #57 fresh burn zone!)
      // - dist to #56 = 130 <= 120 + 12 (inside #56 relay radius so #56 WOULD steal kill if checked first!)
      const fragile = makeAsher({
        id: 111,
        x: probe.tx,
        y: probe.ty + 80,
        hp: 15,
        maxHp: 15,
      });
      // Surviving bystander at (tx, ty + 155):
      // - dist to fragile = 75 <= 82.5 + 12 (receives #53 slag_contagion from fragile!)
      // - dist to #56 = 205 > 132 (outside #56 relay radius!)
      // - dist to #57 = 140 > 98.25 (outside #57 blast!)
      // - dist to mortar = 155 > 79 (outside mortar direct blast!)
      const bystander = makeAsher({
        id: 112,
        x: probe.tx,
        y: probe.ty + 155,
        hp: 500,
        maxHp: 500,
      });
      s.ashers.push(fragile, bystander);
      s.deployables.push(pylon, mine);

      const events = fireSingleMortarToDetonation(s, aimX, aimY, probe.detTick);
      const mineDets = events.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );
      const contagions = events.filter(
        (e): e is SlagContagionEvent => e.type === 'slag_contagion',
      );
      const pylonArcs = events.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true,
      );

      expect(mineDets.length).toBe(1);
      expect(mineDets[0]!.hitCount).toBe(1);
      expect(fragile.hp).toBe(0);
      expect(
        contagions.length,
        'closer #57 kill + burn zone MUST trigger #53 slag_contagion',
      ).toBe(1);
      expect(bystander.hp, 'bystander must take #53 slag_contagion blight damage').toBeLessThan(500);
      expect(pylonArcs.length, 'farther #56 must NOT steal kill or fire').toBe(0);
      expect(pylon.relayCooldownTicks).toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
    });

    it('emits slag_mine_detonate strictly BEFORE arc_chain when a surviving 500 HP target sits in both radii (custom mortar & canonical cinderlob)', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15303, BOTH_CARDS, aimX, aimY);

      for (const useCanonicalCinderlob of [false, true] as const) {
        const cards = useCanonicalCinderlob
          ? (['ballistics-arc-pylon-beacon'] as const)
          : BOTH_CARDS;
        const s = makeMortarSim(15303, cards, { useCanonicalCinderlob });
        if (useCanonicalCinderlob) {
          s.expansionMods!.hasSlagMineStake = true;
        }
        const mine = makeSlagMine(921, probe.tx, probe.ty, probe.detTick);
        const pylon = makePylon(922, probe.tx + 60, probe.ty);
        const tank = makeAsher({
          id: 121,
          x: probe.tx + 82,
          y: probe.ty,
          hp: 500,
          maxHp: 500,
        });
        s.ashers.push(tank);
        s.deployables.push(pylon, mine);

        const events = fireSingleMortarToDetonation(s, aimX, aimY, probe.detTick);
        const detIdx = events.findIndex((e) => e.type === 'slag_mine_detonate');
        const arcIdx = events.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);

        expect(detIdx).toBeGreaterThanOrEqual(0);
        expect(arcIdx).toBeGreaterThanOrEqual(0);
        expect(
          detIdx,
          `useCanonicalCinderlob=${useCanonicalCinderlob}: slag_mine_detonate MUST precede arc_chain`,
        ).toBeLessThan(arcIdx);
      }
    });
  });

  describe('2. Ready #56 closer to mortar (tx, ty) than #57', () => {
    it('fires #56 strictly BEFORE #57 on surviving target and lets closer #56 claim lone fragile target', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15304, BOTH_CARDS, aimX, aimY);

      // A. Surviving 500 HP target -> arc_chain precedes slag_mine_detonate
      const sSurv = makeMortarSim(15304, BOTH_CARDS);
      const pylonA = makePylon(931, probe.tx, probe.ty); // distSq = 0
      const mineA = makeSlagMine(932, probe.tx + 60, probe.ty, probe.detTick); // distSq = 3600
      sSurv.ashers.push(makeAsher({ id: 201, x: probe.tx + 82, y: probe.ty, hp: 500, maxHp: 500 }));
      sSurv.deployables.push(mineA, pylonA);

      const evSurv = fireSingleMortarToDetonation(sSurv, aimX, aimY, probe.detTick);
      const arcIdx = evSurv.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      const detIdx = evSurv.findIndex((e) => e.type === 'slag_mine_detonate');
      expect(arcIdx).toBeGreaterThanOrEqual(0);
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(arcIdx, 'closer #56 MUST fire before farther #57').toBeLessThan(detIdx);

      // B. Lone 15 HP target -> closer #56 claims kill and enters relay cooldown; #57 still detonates
      const sFragile = makeMortarSim(15304, BOTH_CARDS);
      const pylonB = makePylon(933, probe.tx, probe.ty);
      const mineB = makeSlagMine(934, probe.tx + 60, probe.ty, probe.detTick);
      const fragile = makeAsher({ id: 202, x: probe.tx + 82, y: probe.ty, hp: 15, maxHp: 15 });
      sFragile.ashers.push(fragile);
      sFragile.deployables.push(mineB, pylonB);

      const evFragile = fireSingleMortarToDetonation(sFragile, aimX, aimY, probe.detTick);
      const detB = evFragile.find(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );
      expect(evFragile.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(1);
      const expectedPylonCd = sFragile.expansionMods!.pylonRelayCooldownDurationTicks!;
      expect(expectedPylonCd).toBeGreaterThan(0);
      expect(pylonB.relayCooldownTicks).toBe(expectedPylonCd);
      expect(sFragile.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(expectedPylonCd);
      expect(detB).toBeDefined();
      expect(detB!.hitCount).toBe(0);
    });
  });

  describe('3. Exact distSq tie -> tie-breaks #56 first (matching Core Slice AH)', () => {
    it('fires #56 BEFORE #57 on exact distSq equality even when #57 appears first in deployables', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15305, BOTH_CARDS, aimX, aimY);

      const s = makeMortarSim(15305, BOTH_CARDS);
      // Both at exact radial distance 30px (distSq = 900)
      const mine = makeSlagMine(941, probe.tx - 30, probe.ty, probe.detTick);
      const pylon = makePylon(942, probe.tx + 30, probe.ty);
      s.ashers.push(makeAsher({ id: 301, x: probe.tx, y: probe.ty + 85, hp: 500, maxHp: 500 }));
      s.deployables.push(mine, pylon);

      const events = fireSingleMortarToDetonation(s, aimX, aimY, probe.detTick);
      const arcIdx = events.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      const detIdx = events.findIndex((e) => e.type === 'slag_mine_detonate');

      expect(arcIdx).toBeGreaterThanOrEqual(0);
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(arcIdx, 'exact distSq tie MUST tie-break #56 first').toBeLessThan(detIdx);
    });
  });

  describe('4. #57 closer + #36 scorch_fuel_air_blast active', () => {
    it('runs #36 BEFORE #57 (respecting !triggeredFuelAir with 0 burnZones left) AND #57 BEFORE #56', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15306, BOTH_WITH_FUEL_AIR, aimX, aimY);

      const s = makeMortarSim(15306, BOTH_WITH_FUEL_AIR);
      // Pre-existing armed burn zone overlapping mortar epicenter
      s.burnZones.push({
        id: 801,
        x: probe.tx,
        y: probe.ty,
        radius: 52.5,
        dps: 14,
        armorShred: 0.5,
        remainingTicks: 100,
        maxTicks: 100,
        createdAtTick: -50,
      });
      // #57 at distSq = 0; #56 at dist = 55px (distSq = 3025 <= (63.65 + 18)^2)
      const mine = makeSlagMine(951, probe.tx, probe.ty, probe.detTick);
      const pylon = makePylon(952, probe.tx + 55, probe.ty);
      // Surviving 1000 HP target at tx + 80:
      // - outside mortar direct blast (63.65 + 12 = 75.65)
      // - inside #36 fuel-air blast (52.5 * 1.45 + 12 = 88.125)
      // - inside #57 empowered blast (86.25 + 12 = 98.25)
      // - inside #56 relay radius (120 + 12 = 132)
      const tank = makeAsher({
        id: 401,
        x: probe.tx + 80,
        y: probe.ty,
        hp: 1000,
        maxHp: 1000,
      });
      s.ashers.push(tank);
      s.deployables.push(pylon, mine);

      const events = fireSingleMortarToDetonation(s, aimX, aimY, probe.detTick);
      const fuelAirIdx = events.findIndex((e) => e.type === 'fuel_air_blast');
      const mineIdx = events.findIndex((e) => e.type === 'slag_mine_detonate');
      const arcIdx = events.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      const mortarDet = events.find(
        (e): e is MortarDetonateEvent => e.type === 'mortar_detonate',
      );

      expect(fuelAirIdx).toBeGreaterThanOrEqual(0);
      expect(mineIdx).toBeGreaterThanOrEqual(0);
      expect(arcIdx).toBeGreaterThanOrEqual(0);
      expect(fuelAirIdx, '#36 MUST run before #57').toBeLessThan(mineIdx);
      expect(mineIdx, 'closer #57 MUST still run before farther #56').toBeLessThan(arcIdx);
      expect(mortarDet?.burnDurationTicks, 'mortar must suppress new burn zone when #36 triggers').toBe(0);
      expect(
        s.burnZones.length,
        '!triggeredFuelAir must prevent both #57 and mortar from leaving a fresh burn zone',
      ).toBe(0);
    });

    it('never self-detonates #57 fresh burn zone with #36 (even with fuelAirArmingGraceTicks=0) and still runs #57 before #56', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15307, BOTH_WITH_FUEL_AIR, aimX, aimY);

      const s = makeMortarSim(15307, BOTH_WITH_FUEL_AIR);
      // Force graceTicks = 0 to prove #36 strictly precedes #57 (if #36 ran after #57, it would self-detonate!)
      s.expansionMods!.fuelAirArmingGraceTicks = 0;
      const mine = makeSlagMine(953, probe.tx, probe.ty, probe.detTick);
      const pylon = makePylon(954, probe.tx + 55, probe.ty);
      const tank = makeAsher({
        id: 402,
        x: probe.tx + 80,
        y: probe.ty,
        hp: 1000,
        maxHp: 1000,
      });
      s.ashers.push(tank);
      s.deployables.push(pylon, mine);

      const events = fireSingleMortarToDetonation(s, aimX, aimY, probe.detTick);
      const fuelAirs = events.filter(
        (e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast',
      );
      const mineIdx = events.findIndex((e) => e.type === 'slag_mine_detonate');
      const arcIdx = events.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);

      expect(fuelAirs.length, '#36 must NEVER self-detonate #57 fresh burn zone').toBe(0);
      expect(mineIdx).toBeGreaterThanOrEqual(0);
      expect(arcIdx).toBeGreaterThanOrEqual(0);
      expect(mineIdx, 'closer #57 MUST precede farther #56').toBeLessThan(arcIdx);
      // Both #57 burn zone and mortar burn zone survive because triggeredFuelAir === false
      expect(s.burnZones.length).toBe(2);
    });

    it('when #36 kills lone fragile enemy on pre-existing burn zone, #57 respects !triggeredFuelAir and farther #56 preserves relay cooldown', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15308, BOTH_WITH_FUEL_AIR, aimX, aimY);

      const s = makeMortarSim(15308, BOTH_WITH_FUEL_AIR);
      s.burnZones.push({
        id: 802,
        x: probe.tx,
        y: probe.ty,
        radius: 52.5,
        dps: 14,
        armorShred: 0.5,
        remainingTicks: 100,
        maxTicks: 100,
        createdAtTick: -50,
      });
      const mine = makeSlagMine(955, probe.tx, probe.ty, probe.detTick);
      const pylon = makePylon(956, probe.tx + 55, probe.ty);
      const fragile = makeAsher({
        id: 403,
        x: probe.tx + 80,
        y: probe.ty,
        hp: 15,
        maxHp: 15,
      });
      s.ashers.push(fragile);
      s.deployables.push(pylon, mine);

      const events = fireSingleMortarToDetonation(s, aimX, aimY, probe.detTick);
      const fuelAirs = events.filter(
        (e): e is FuelAirBlastEvent => e.type === 'fuel_air_blast',
      );
      const mineDets = events.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );
      const pylonArcs = events.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true,
      );

      expect(fuelAirs.length).toBe(1);
      expect(mineDets.length).toBe(1);
      expect(pylonArcs.length).toBe(0);
      expect(pylon.relayCooldownTicks).toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
      expect(s.burnZones.length).toBe(0);
    });
  });

  describe('5. Closer #57 NOT armed or inactive -> falls back to #56 first', () => {
    it('unarmed closer #57 (actionCooldownTicks > 0 at detTick) is skipped and #56 fires before a farther armed #57', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15309, BOTH_CARDS, aimX, aimY);

      const s = makeMortarSim(15309, BOTH_CARDS);
      // Unarmed #57 at distSq = 0 (still 5 ticks of arming left at detonation!)
      const unarmedCloserMine = makeSlagMine(961, probe.tx, probe.ty, probe.detTick + 5);
      // Ready #56 at dist = 30px (distSq = 900)
      const pylon = makePylon(962, probe.tx + 30, probe.ty);
      // Armed #57 at dist = 60px (distSq = 3600 > 900)
      const armedFartherMine = makeSlagMine(963, probe.tx + 60, probe.ty, probe.detTick);
      s.ashers.push(makeAsher({ id: 501, x: probe.tx + 82, y: probe.ty, hp: 500, maxHp: 500 }));
      s.deployables.push(unarmedCloserMine, pylon, armedFartherMine);

      const events = fireSingleMortarToDetonation(s, aimX, aimY, probe.detTick);
      const arcIdx = events.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      const detIdx = events.findIndex((e) => e.type === 'slag_mine_detonate');
      const detEv = events[detIdx] as SlagMineDetonateEvent | undefined;

      expect(arcIdx).toBeGreaterThanOrEqual(0);
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(
        arcIdx,
        'unarmed closer #57 must NOT cause farther #57 to cut in front of #56',
      ).toBeLessThan(detIdx);
      expect(detEv?.deployableId).toBe(963);
      expect(s.deployables.some((d) => d.id === 961)).toBe(true);
    });

    it('inactive hasSlagMineStake=false ignores closer stake and fires #56 normally', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15310, ['ballistics-arc-pylon-beacon'], aimX, aimY);

      const s = makeMortarSim(15310, ['ballistics-arc-pylon-beacon']);
      expect(s.expansionMods!.hasSlagMineStake).toBe(false);
      const strayMine = makeSlagMine(964, probe.tx, probe.ty, probe.detTick);
      const pylon = makePylon(965, probe.tx + 55, probe.ty);
      s.ashers.push(makeAsher({ id: 502, x: probe.tx + 82, y: probe.ty, hp: 500, maxHp: 500 }));
      s.deployables.push(strayMine, pylon);

      const events = fireSingleMortarToDetonation(s, aimX, aimY, probe.detTick);
      expect(events.filter((e) => e.type === 'slag_mine_detonate').length).toBe(0);
      expect(events.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(1);
    });
  });

  describe('6. Empty-pylon protection & multi-pylon spatial ordering', () => {
    it('closer #56 with 0 eligible enemies stays off cooldown while farther #57 still detonates', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15311, BOTH_CARDS, aimX, aimY);

      const s = makeMortarSim(15311, BOTH_CARDS);
      const emptyPylon = makePylon(971, probe.tx, probe.ty); // distSq = 0
      const mine = makeSlagMine(972, probe.tx + 55, probe.ty, probe.detTick); // distSq = 3025
      // Enemy strictly outside emptyPylon relay (120 + 12 = 132) and strictly inside mine blast (86.25 + 12 = 98.25):
      // tx + 136 -> dist from pylon = 136 > 132; dist from mine = 81 <= 98.25!
      const target = makeAsher({ id: 601, x: probe.tx + 136, y: probe.ty, hp: 500, maxHp: 500 });
      s.ashers.push(target);
      s.deployables.push(emptyPylon, mine);

      const events = fireSingleMortarToDetonation(s, aimX, aimY, probe.detTick);
      const mineDets = events.filter(
        (e): e is SlagMineDetonateEvent => e.type === 'slag_mine_detonate',
      );
      const pylonArcs = events.filter(
        (e): e is ArcChainEvent => e.type === 'arc_chain' && e.viaPylon === true,
      );

      expect(pylonArcs.length).toBe(0);
      expect(emptyPylon.relayCooldownTicks).toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
      expect(mineDets.length).toBe(1);
      expect(mineDets[0]!.hitCount).toBe(1);
      expect(target.hp).toBeLessThan(500);
    });

    it('closer empty #56 #1 (dist=15) does NOT shadow armed #57 (dist=25) behind farther occupied #56 #2 (dist=55)', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15312, BOTH_CARDS, aimX, aimY);

      // Variant A: lone fragile target -> #57 (dist=25) kills it before occupied #56 #2 (dist=55), preserving cooldown!
      // - emptyPylonA at (tx - 15, ty) [dist=15]: dist to fragile (tx + 120, ty) = 135 > 132 -> empty!
      // - mineA at (tx + 25, ty) [dist=25]: dist to fragile = 95 <= 98.25 -> inside #57 empowered blast!
      // - occupiedPylonA at (tx + 55, ty) [dist=55]: dist to fragile = 65 <= 132 -> inside #56 #2 relay!
      // - mortar at (tx, ty): dist to fragile = 120 > 79 -> outside mortar direct blast!
      const sKill = makeMortarSim(15312, BOTH_CARDS);
      const emptyPylonA = makePylon(973, probe.tx - 15, probe.ty);
      const mineA = makeSlagMine(974, probe.tx + 25, probe.ty, probe.detTick);
      const occupiedPylonA = makePylon(975, probe.tx + 55, probe.ty);
      const fragile = makeAsher({ id: 602, x: probe.tx + 120, y: probe.ty, hp: 15, maxHp: 15 });
      const pylonRelayReachPx =
        sKill.expansionMods!.pylonRelayRadiusRoadUnits * ROAD_TO_WORLD_SCALE + fragile.radius;
      const mineEmpoweredBlastReachPx =
        sKill.expansionMods!.slagMineEmpoweredBlastRoadUnits! * ROAD_TO_WORLD_SCALE +
        fragile.radius;
      expect(pylonRelayReachPx).toBeGreaterThan(fragile.radius);
      expect(mineEmpoweredBlastReachPx).toBeGreaterThan(fragile.radius);
      expect(Math.hypot(fragile.x - emptyPylonA.x, fragile.y - emptyPylonA.y)).toBeGreaterThan(
        pylonRelayReachPx,
      );
      expect(Math.hypot(fragile.x - mineA.x, fragile.y - mineA.y)).toBeLessThanOrEqual(
        mineEmpoweredBlastReachPx,
      );
      expect(
        Math.hypot(fragile.x - occupiedPylonA.x, fragile.y - occupiedPylonA.y),
      ).toBeLessThanOrEqual(pylonRelayReachPx);
      sKill.ashers.push(fragile);
      sKill.deployables.push(emptyPylonA, occupiedPylonA, mineA);

      const evKill = fireSingleMortarToDetonation(sKill, aimX, aimY, probe.detTick);
      expect(evKill.filter((e) => e.type === 'slag_mine_detonate').length).toBe(1);
      expect(fragile.hp).toBe(0);
      expect(evKill.filter((e) => e.type === 'arc_chain' && e.viaPylon === true).length).toBe(0);
      expect(occupiedPylonA.relayCooldownTicks).toBe(0);
      expect(sKill.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);

      // Variant B: surviving 500 HP target -> #57 (dist=25) strictly precedes occupied #56 #2 (dist=55)
      const sSurv = makeMortarSim(15312, BOTH_CARDS);
      sSurv.ashers.push(makeAsher({ id: 603, x: probe.tx + 120, y: probe.ty, hp: 500, maxHp: 500 }));
      sSurv.deployables.push(
        makePylon(976, probe.tx - 15, probe.ty),
        makePylon(977, probe.tx + 55, probe.ty),
        makeSlagMine(978, probe.tx + 25, probe.ty, probe.detTick),
      );
      const evSurv = fireSingleMortarToDetonation(sSurv, aimX, aimY, probe.detTick);
      const detIdx = evSurv.findIndex((e) => e.type === 'slag_mine_detonate');
      const arcIdx = evSurv.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(arcIdx).toBeGreaterThanOrEqual(0);
      expect(detIdx, '#57 at dist=25 MUST precede occupied #56 at dist=55').toBeLessThan(arcIdx);
    });

    it('closer #56 #1 on local relayCooldownTicks > 0 does NOT shadow armed #57 ahead of farther ready #56 #2', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15313, BOTH_CARDS, aimX, aimY);

      const s = makeMortarSim(15313, BOTH_CARDS);
      const coolingPylon = makePylon(981, probe.tx, probe.ty, {
        relayCooldownTicks: probe.detTick + 20,
      });
      const mine = makeSlagMine(982, probe.tx + 20, probe.ty, probe.detTick);
      const readyPylon = makePylon(983, probe.tx + 55, probe.ty);
      s.ashers.push(makeAsher({ id: 604, x: probe.tx + 82, y: probe.ty, hp: 500, maxHp: 500 }));
      s.deployables.push(coolingPylon, readyPylon, mine);

      const events = fireSingleMortarToDetonation(s, aimX, aimY, probe.detTick);
      const detIdx = events.findIndex((e) => e.type === 'slag_mine_detonate');
      const arcIdx = events.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      expect(detIdx).toBeGreaterThanOrEqual(0);
      expect(arcIdx).toBeGreaterThanOrEqual(0);
      expect(detIdx).toBeLessThan(arcIdx);
    });
  });

  describe('7. Non-#57 fast-path, zero-GC callbacks, & determinism invariance', () => {
    it('preserves canonical cinderlob non-#57 mortar fast-path behavior and single hoisted PROJ_EXPANSION_CALLBACKS identity', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const cards = ['ballistics-arc-pylon-beacon', 'ballistics-scorch-fuel-air'] as const;
      const probe = probeSingleMortarDetonation(15314, cards, aimX, aimY, true);

      const pylonSpy = vi.spyOn(cardsExpansion, 'checkMortarPylonRelayExpansion');
      const fuelAirSpy = vi.spyOn(cardsExpansion, 'checkMortarFuelAirDetonationExpansion');
      const mineSpy = vi.spyOn(cardsExpansion, 'checkMortarSlagMineDetonationExpansion');
      try {
        const buildCanonical = (): SimState => {
          const s = makeMortarSim(15314, cards, { useCanonicalCinderlob: true });
          s.burnZones.push({
            id: 810,
            x: probe.tx,
            y: probe.ty,
            radius: 52.5,
            dps: 14,
            armorShred: 0.5,
            remainingTicks: 100,
            maxTicks: 100,
            createdAtTick: -50,
          });
          s.deployables.push(makePylon(990, probe.tx + 40, probe.ty));
          s.ashers.push(makeAsher({ id: 701, x: probe.tx + 80, y: probe.ty, hp: 500, maxHp: 500 }));
          return s;
        };

        const runA = buildCanonical();
        const runB = buildCanonical();
        const evA = fireSingleMortarToDetonation(runA, aimX, aimY, probe.detTick);
        const evB = fireSingleMortarToDetonation(runB, aimX, aimY, probe.detTick);

        expect(hashSimState(runB)).toBe(hashSimState(runA));
        expect(evB).toEqual(evA);

        const arcIdx = evA.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
        const faIdx = evA.findIndex((e) => e.type === 'fuel_air_blast');
        expect(arcIdx).toBeGreaterThanOrEqual(0);
        expect(faIdx).toBeGreaterThanOrEqual(0);
        expect(arcIdx, 'non-#57 canonical cinderlob preserves exact #56 -> #36 order').toBeLessThan(faIdx);

        // Zero-GC callback object identity proof across all three mortar hooks
        expect(pylonSpy.mock.calls.length).toBe(2);
        expect(fuelAirSpy.mock.calls.length).toBe(2);
        expect(mineSpy.mock.calls.length).toBe(2);
        const cb0 = pylonSpy.mock.calls[0]![6];
        expect(pylonSpy.mock.calls[1]![6]).toBe(cb0);
        expect(fuelAirSpy.mock.calls[0]![5]).toBe(cb0);
        expect(fuelAirSpy.mock.calls[1]![5]).toBe(cb0);
        expect(mineSpy.mock.calls[0]![5]).toBe(cb0);
        expect(mineSpy.mock.calls[1]![5]).toBe(cb0);
      } finally {
        pylonSpy.mockRestore();
        fuelAirSpy.mockRestore();
        mineSpy.mockRestore();
      }
    });

    it('preserves twin-run determinism and mid-flight JSON round-trip determinism on mine-first mortar detonation', () => {
      const aimX = TURRET_X;
      const aimY = 400;
      const probe = probeSingleMortarDetonation(15315, BOTH_WITH_FUEL_AIR, aimX, aimY);

      const buildSim = (): SimState => {
        const s = makeMortarSim(15315, BOTH_WITH_FUEL_AIR);
        s.burnZones.push({
          id: 811,
          x: probe.tx,
          y: probe.ty,
          radius: 52.5,
          dps: 14,
          armorShred: 0.5,
          remainingTicks: 100,
          maxTicks: 100,
          createdAtTick: -50,
        });
        s.deployables.push(
          makePylon(991, probe.tx + 55, probe.ty),
          makeSlagMine(992, probe.tx, probe.ty, probe.detTick),
        );
        s.ashers.push(makeAsher({ id: 702, x: probe.tx + 80, y: probe.ty, hp: 1000, maxHp: 1000 }));
        return s;
      };

      const run1 = buildSim();
      const run2 = buildSim();
      const splitTick = Math.max(2, Math.floor(probe.detTick / 2));
      let restored: SimState | null = null;
      const ev1: SimEvent[] = [];
      const ev2: SimEvent[] = [];
      const evRestored: SimEvent[] = [];

      for (let t = 0; t < probe.detTick + 2; t += 1) {
        const input = { aimX, aimY, holdFire: t === 0 };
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
      const faIdx = evRestored.findIndex((e) => e.type === 'fuel_air_blast');
      const mineIdx = evRestored.findIndex((e) => e.type === 'slag_mine_detonate');
      const arcIdx = evRestored.findIndex((e) => e.type === 'arc_chain' && e.viaPylon === true);
      expect(faIdx).toBeGreaterThanOrEqual(0);
      expect(mineIdx).toBeGreaterThan(faIdx);
      expect(arcIdx).toBeGreaterThan(mineIdx);
    });

    it('peekEarliestMortarPylonDistSqExpansion and peekEarliestMortarSlagMineDistSqExpansion match exact check predicates and fail closed on NaN/Infinity/empty/expired inputs', () => {
      const s = makeMortarSim(15316, BOTH_CARDS);
      const tx = TURRET_X;
      const ty = 400;
      const blastR = 67;

      // Empty pylon returns +Infinity (exact empty-pylon parity with checkMortarPylonRelayExpansion)
      const pylon = makePylon(995, tx + 20, ty);
      const mine = makeSlagMine(996, tx + 10, ty, 0);
      s.deployables.push(pylon, mine);
      expect(cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, ty, blastR)).toBe(
        Number.POSITIVE_INFINITY,
      );
      expect(cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, blastR)).toBe(100);

      // Adding an engageable enemy in pylon relay radius makes pylon eligible with exact distSq = 400
      s.ashers.push(makeAsher({ id: 703, x: tx + 50, y: ty, hp: 500, maxHp: 500 }));
      expect(cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, ty, blastR)).toBe(400);

      // Boundary reach parity: blastR + d.radius (67 + 14 = 81 for mine; 67 + 18 = 85 for pylon)
      mine.x = tx + 81;
      pylon.x = tx + 85;
      expect(cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, blastR)).toBe(81 * 81);
      expect(cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, ty, blastR)).toBe(85 * 85);

      mine.x = tx + 81.01;
      pylon.x = tx + 85.01;
      expect(cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, blastR)).toBe(
        Number.POSITIVE_INFINITY,
      );
      expect(cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, ty, blastR)).toBe(
        Number.POSITIVE_INFINITY,
      );

      // NaN / Infinity / negative blastRadius / negative or non-finite d.radius fail closed on BOTH peek* and checkMortar*
      mine.x = tx;
      pylon.x = tx;
      const applyDamageSpy = vi.fn();
      const checkCallbacks: ExpansionDamageCallbacks = { applyDamage: applyDamageSpy };
      const checkEvents: SimEvent[] = [];
      for (const badVal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        expect(cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, badVal, ty, blastR)).toBe(
          Number.POSITIVE_INFINITY,
        );
        expect(cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, badVal, blastR)).toBe(
          Number.POSITIVE_INFINITY,
        );
        expect(cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, badVal)).toBe(
          Number.POSITIVE_INFINITY,
        );
        expect(cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, ty, badVal)).toBe(
          Number.POSITIVE_INFINITY,
        );

        cardsExpansion.checkMortarSlagMineDetonationExpansion(
          s,
          badVal,
          ty,
          blastR,
          checkEvents,
          checkCallbacks,
        );
        cardsExpansion.checkMortarSlagMineDetonationExpansion(
          s,
          tx,
          badVal,
          blastR,
          checkEvents,
          checkCallbacks,
        );
        cardsExpansion.checkMortarSlagMineDetonationExpansion(
          s,
          tx,
          ty,
          badVal,
          checkEvents,
          checkCallbacks,
        );
        cardsExpansion.checkMortarPylonRelayExpansion(
          s,
          badVal,
          ty,
          blastR,
          100,
          checkEvents,
          checkCallbacks,
        );
        cardsExpansion.checkMortarPylonRelayExpansion(
          s,
          tx,
          badVal,
          blastR,
          100,
          checkEvents,
          checkCallbacks,
        );
        cardsExpansion.checkMortarPylonRelayExpansion(
          s,
          tx,
          ty,
          badVal,
          100,
          checkEvents,
          checkCallbacks,
        );
      }

      for (const negBlastR of [-1, -10, -15, -20]) {
        expect(
          cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, negBlastR),
          `peekSlagMine blastRadius=${negBlastR} must fail closed`,
        ).toBe(Number.POSITIVE_INFINITY);
        expect(
          cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, ty, negBlastR),
          `peekPylon blastRadius=${negBlastR} must fail closed`,
        ).toBe(Number.POSITIVE_INFINITY);
        cardsExpansion.checkMortarSlagMineDetonationExpansion(
          s,
          tx,
          ty,
          negBlastR,
          checkEvents,
          checkCallbacks,
        );
        cardsExpansion.checkMortarPylonRelayExpansion(
          s,
          tx,
          ty,
          negBlastR,
          100,
          checkEvents,
          checkCallbacks,
        );
      }
      expect(checkEvents.length, 'negative/non-finite inputs must emit 0 events').toBe(0);
      expect(applyDamageSpy, 'negative/non-finite inputs must not deal damage').not.toHaveBeenCalled();
      expect(pylon.relayCooldownTicks).toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
      expect(mine.remainingTicks).toBeGreaterThan(0);
      expect(s.deployables.includes(mine)).toBe(true);

      // Negative and non-finite deployable d.radius fail closed on BOTH peek* and checkMortar*
      const origMineRadius = mine.radius;
      const origPylonRadius = pylon.radius;
      for (const badRadius of [
        -1,
        -10,
        -15,
        -20,
        Number.NaN,
        Number.NEGATIVE_INFINITY,
        Number.POSITIVE_INFINITY,
      ]) {
        mine.radius = badRadius;
        pylon.radius = badRadius;
        expect(
          cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, blastR),
          `peekSlagMine d.radius=${badRadius} must fail closed`,
        ).toBe(Number.POSITIVE_INFINITY);
        expect(
          cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, ty, blastR),
          `peekPylon d.radius=${badRadius} must fail closed`,
        ).toBe(Number.POSITIVE_INFINITY);
        cardsExpansion.checkMortarSlagMineDetonationExpansion(
          s,
          tx,
          ty,
          blastR,
          checkEvents,
          checkCallbacks,
        );
        cardsExpansion.checkMortarPylonRelayExpansion(
          s,
          tx,
          ty,
          blastR,
          100,
          checkEvents,
          checkCallbacks,
        );
      }
      expect(checkEvents.length, 'bad d.radius must emit 0 events').toBe(0);
      expect(applyDamageSpy, 'bad d.radius must not deal damage').not.toHaveBeenCalled();
      expect(pylon.relayCooldownTicks).toBe(0);
      expect(s.expansionMods!.pylonGlobalRelayCooldownTicks).toBe(0);
      expect(mine.remainingTicks).toBeGreaterThan(0);
      expect(s.deployables.includes(mine)).toBe(true);

      // Zero-radius boundary (blastRadius=0, d.radius=0 at exact epicenter) remains eligible
      mine.radius = 0;
      pylon.radius = 0;
      expect(cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, 0)).toBe(0);
      expect(cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, ty, 0)).toBe(0);
      mine.radius = origMineRadius;
      pylon.radius = origPylonRadius;

      // Non-vacuity check: restored valid state still resolves distSq = 0
      expect(cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, blastR)).toBe(0);
      expect(cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, ty, blastR)).toBe(0);

      // Corrupt closer deployable with d.radius = -1 is skipped without poisoning valid farther deployable
      const badMine = makeSlagMine(997, tx, ty, 0);
      badMine.radius = -1;
      const badPylon = makePylon(998, tx, ty);
      badPylon.radius = -1;
      mine.x = tx + 20;
      pylon.x = tx + 25;
      s.deployables.push(badMine, badPylon);
      expect(cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, blastR)).toBe(400);
      expect(cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, ty, blastR)).toBe(625);
      s.deployables.pop();
      s.deployables.pop();
      mine.x = tx;
      pylon.x = tx;

      // NaN / expired stake counters fail closed
      mine.actionCooldownTicks = Number.NaN;
      expect(cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, blastR)).toBe(
        Number.POSITIVE_INFINITY,
      );
      mine.actionCooldownTicks = 0;
      mine.remainingTicks = Number.NaN;
      expect(cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, blastR)).toBe(
        Number.POSITIVE_INFINITY,
      );
      mine.remainingTicks = 0;
      expect(cardsExpansion.peekEarliestMortarSlagMineDistSqExpansion(s, tx, ty, blastR)).toBe(
        Number.POSITIVE_INFINITY,
      );

      // NaN pylon global cooldown fails closed
      s.expansionMods!.pylonGlobalRelayCooldownTicks = Number.NaN;
      expect(cardsExpansion.peekEarliestMortarPylonDistSqExpansion(s, tx, ty, blastR)).toBe(
        Number.POSITIVE_INFINITY,
      );
    });
  });
});
