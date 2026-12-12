import { describe, expect, it } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  ROAD_TO_WORLD_SCALE,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  getTideHpScale,
  hashSimState,
  makeAsherSpecFromDef,
  makeWardenSpec,
  stepSim,
  type Asher,
  type AsherSpec,
  type HitEvent,
  type KillEvent,
  type OverheatEvent,
  type SimAshlingDef,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
  type TurretSpec,
} from '../src/sim/index.ts';
import {
  applyEliteAffixToSpec,
  computeAshlingEffectiveHardness,
  computeScorchHexerChargeRatio,
  isHeatRangedChargingBraced,
} from '../src/sim/ashlings.ts';
import {
  hasTidebringerRuleOverride,
  resolveTidebringerPhaseSummon,
  spawnAsherFromSpec,
} from '../src/sim/tide.ts';

const SLAG_AEGIS_DEF: SimAshlingDef = {
  id: 'slag-aegis',
  name: '炉盾前卫',
  archetype: 'armored',
  hp: 34,
  shield: 190,
  shieldDamageReduction: 0.72,
  speed: 44,
  contactDamage: 11,
  attackRange: 0,
  attackCooldownSec: 1.5,
  armorHardness: 0.95,
  knockbackResist: 0.45,
  threatWeight: 2.3,
};

const SCORCH_HEXER_DEF: SimAshlingDef = {
  id: 'scorch-hexer',
  name: '炙喉热蚀',
  archetype: 'spitter',
  hp: 42,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 58,
  contactDamage: 3,
  attackRange: 540,
  attackCooldownSec: 2.65,
  turretHeatOnHit: 9,
  armorHardness: 0.18,
  knockbackResist: 0.15,
  threatWeight: 1.75,
};

const ASH_WARDER_DEF: SimAshlingDef = {
  id: 'ash-warder',
  name: '灰幕护卫',
  archetype: 'armored',
  hp: 72,
  shield: 48,
  shieldDamageReduction: 0.38,
  speed: 38,
  contactDamage: 6,
  attackRange: 0,
  attackCooldownSec: 1.6,
  bulwarkAura: { radius: 135, damageReduction: 0.32 },
  armorHardness: 0.62,
  knockbackResist: 0.4,
  threatWeight: 2.2,
};

const FLARE_SKITTER_DEF: SimAshlingDef = {
  id: 'flare-skitter',
  name: '燃爆疾虫',
  archetype: 'sprinter',
  hp: 26,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 112,
  contactDamage: 14,
  attackRange: 0,
  attackCooldownSec: 0.6,
  turretHeatOnHit: 10,
  selfDestructOnAttack: true,
  armorHardness: 0.12,
  knockbackResist: 0.1,
  threatWeight: 1.55,
};

const CINDER_BROOD_DEF: SimAshlingDef = {
  id: 'cinder-brood',
  name: '灰巢重母',
  archetype: 'splitter',
  hp: 76,
  shield: 55,
  shieldDamageReduction: 0.42,
  speed: 36,
  contactDamage: 12,
  attackRange: 0,
  attackCooldownSec: 1.5,
  splitIntoId: 'cinder-dart',
  splitCount: 2,
  armorHardness: 0.72,
  knockbackResist: 0.5,
  threatWeight: 2.6,
};

const KILN_RAM_DEF: SimAshlingDef = {
  id: 'kiln-ram',
  name: '焦炉撞角',
  archetype: 'crawler',
  hp: 260,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 26,
  contactDamage: 24,
  attackRange: 0,
  attackCooldownSec: 2.1,
  enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
  armorHardness: 0.8,
  knockbackResist: 0.92,
  threatWeight: 3.1,
};

function makePrecisionTurret(overrides: Partial<TurretSpec> = {}): TurretSpec {
  return {
    ...DEFAULT_TURRET_SPEC,
    spreadRad: 0,
    critChance: 0,
    projectileSpeed: 6000,
    fireRate: 10,
    heatPerShot: 0,
    maxHeat: 100,
    coolRate: 0,
    ...overrides,
  };
}

function makeSoloTide(
  groups: TideConfig['groups'],
  tide = 1,
): (t: number) => TideConfig {
  return () => ({
    tide,
    name: `Ashling Test Tide ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups,
  });
}

describe('Mainline 1: 6->12 Ashling core sim mechanics', () => {
  it('makeAsherSpecFromDef maps all 6 new Ashling defs with road-to-world scaling and optional fields', () => {
    const slagAegis = makeAsherSpecFromDef(SLAG_AEGIS_DEF);
    expect(slagAegis.maxHp).toBe(34);
    expect(slagAegis.maxShield).toBe(190);
    expect(slagAegis.shieldDamageReduction).toBe(0.72);
    expect(slagAegis.hardness).toBe(0.95);
    expect(slagAegis.kbResist).toBe(0.45);

    const scorchHexer = makeAsherSpecFromDef(SCORCH_HEXER_DEF);
    expect(scorchHexer.stopRange).toBeCloseTo(540 * ROAD_TO_WORLD_SCALE, 4);
    expect(scorchHexer.turretHeatOnHit).toBe(9);
    expect(scorchHexer.attackCooldownSec).toBe(2.65);

    const ashWarder = makeAsherSpecFromDef(ASH_WARDER_DEF);
    expect(ashWarder.bulwarkAura).toEqual({
      radius: Number((135 * ROAD_TO_WORLD_SCALE).toFixed(4)),
      damageReduction: 0.32,
    });

    const flareSkitter = makeAsherSpecFromDef(FLARE_SKITTER_DEF);
    expect(flareSkitter.turretHeatOnHit).toBe(10);
    expect(flareSkitter.selfDestructOnAttack).toBe(true);

    const cinderBrood = makeAsherSpecFromDef(CINDER_BROOD_DEF);
    expect(cinderBrood.splitIntoId).toBe('cinder-dart');
    expect(cinderBrood.splitCount).toBe(2);
    expect(cinderBrood.shieldDamageReduction).toBe(0.42);

    const kilnRam = makeAsherSpecFromDef(KILN_RAM_DEF);
    expect(kilnRam.enrage).toEqual({ hpThresholdRatio: 0.5, speedMultiplier: 2.2 });
    expect(kilnRam.kbResist).toBe(0.92);
  });

  it('turretHeatOnHit (scorch-hexer) adds heat on ranged attack, clamps to maxHeat, and triggers overheat cleanly', () => {
    const scorchSpec = makeAsherSpecFromDef(SCORCH_HEXER_DEF);
    const state = createSimState(7001, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
      tideProvider: makeSoloTide([
        {
          spec: scorchSpec,
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X],
        },
      ]),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const hexer = state.ashers[0]!;
    expect(hexer.turretHeatOnHit).toBe(9);

    // Position hexer right at its stop line and test normal +9 heat injection
    const stopY = state.world.defenseLineY - (hexer.stopRange ?? 0);
    hexer.y = stopY;
    hexer.rangedCooldownTicks = 1;
    state.turret.heat = 50;

    const evs1 = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const hitEv1 = evs1.find((e): e is TurretHitEvent => e.type === 'turret_hit');
    expect(hitEv1?.damage).toBe(3);
    expect(hitEv1?.targetId).toBe(hexer.id);
    expect(state.turret.heat).toBe(59);
    expect(state.turret.overheated).toBe(false);
    expect(state.ashers.length).toBe(1); // living ranged attacker stays on road

    // Next attack from 95 heat should clamp to 100 and trigger enterTurretOverheat
    state.turret.heat = 95;
    hexer.rangedCooldownTicks = 1;
    const evs2 = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const overheatEv = evs2.find((e): e is OverheatEvent => e.type === 'overheat');
    expect(overheatEv?.entered).toBe(true);
    expect(state.turret.heat).toBe(100);
    expect(state.turret.overheated).toBe(true);
  });

  it('selfDestructOnAttack (flare-skitter) deals breach damage + turretHeatOnHit, removes self (hp=0), and skips kill / kill_heat_vent / corpse_shrapnel', () => {
    const skitterSpec = makeAsherSpecFromDef(FLARE_SKITTER_DEF);
    const state = createSimState(7002, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
      tideProvider: makeSoloTide([
        {
          spec: skitterSpec,
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X],
        },
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'bystander', maxHp: 200, speed: 0, armor: 0 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X + 20],
        },
      ]),
    });

    const killVentCard = UPGRADE_CARDS.find((c) =>
      c.ruleHook.effects.some((eff) => eff.kind === 'kill_heat_vent'),
    );
    const shrapnelCard = UPGRADE_CARDS.find((c) =>
      c.ruleHook.effects.some((eff) => eff.kind === 'corpse_shrapnel_burst'),
    );
    expect(killVentCard).toBeDefined();
    expect(shrapnelCard).toBeDefined();
    expect(applyUpgradeCard(state, killVentCard!.id)).toBe(true);
    expect(applyUpgradeCard(state, shrapnelCard!.id)).toBe(true);
    expect(state.killHeatRefund).toBeGreaterThan(0);
    expect(state.cardMods.corpseShrapnelMaxHpRatio).toBeGreaterThan(0);

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const skitter = state.ashers.find((a) => a.kind === 'flare-skitter')!;
    const bystander = state.ashers.find((a) => a.kind === 'bystander')!;
    bystander.x = TURRET_X + 20;
    bystander.y = DEFENSE_LINE_Y - 12;

    // Place skitter 1 tick away from defense line
    skitter.y = DEFENSE_LINE_Y - 0.5;
    state.turret.heat = 40;

    const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const turretHit = evs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
    const killEv = evs.find((e): e is KillEvent => e.type === 'kill');

    expect(turretHit).toBeDefined();
    expect(turretHit?.damage).toBe(14);
    expect(state.hp).toBe(486);
    expect(state.turret.heat).toBe(50); // +10 heat, NOT reduced by kill_heat_vent
    expect(killEv).toBeUndefined();
    expect(state.kills).toBe(0);
    expect(state.tideState.killedInTide).toBe(0);
    expect(state.tideState.breachedInTide).toBe(1);
    expect(skitter.hp).toBe(0);
    expect(state.ashers.find((a) => a.id === skitter.id)).toBeUndefined();
    expect(bystander.hp).toBe(200); // corpse_shrapnel must NOT trigger
  });

  it('bulwarkAura (ash-warder) grants non-stacking max DR to nearby non-self allies and unifies with Boss escort_bulwark (clamped <= 0.75)', () => {
    const warderSpec = makeAsherSpecFromDef(ASH_WARDER_DEF);
    const strongAuraSpec: AsherSpec = {
      ...warderSpec,
      id: 'super-warder',
      bulwarkAura: { radius: 120, damageReduction: 0.9 }, // should clamp to 0.75
    };
    const state = createSimState(7003, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: makeSoloTide([
        {
          spec: warderSpec,
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X - 40],
        },
        {
          spec: warderSpec,
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X - 90],
        },
        {
          spec: makeWardenSpec(5), // Ironspine P1: escort_bulwark 0.25 DR within 105px
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X],
        },
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'ally_near', maxHp: 500, speed: 0, armor: 0 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X - 50],
        },
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'ally_far', maxHp: 500, speed: 0, armor: 0 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X + 160],
        },
        {
          spec: strongAuraSpec,
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X + 160],
        },
      ]),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const warders = state.ashers.filter((a) => a.kind === 'ash-warder');
    const boss = state.ashers.find((a) => a.isBoss)!;
    const allyNear = state.ashers.find((a) => a.kind === 'ally_near')!;
    const allyFar = state.ashers.find((a) => a.kind === 'ally_far')!;
    const superWarder = state.ashers.find((a) => a.kind === 'super-warder')!;

    boss.x = TURRET_X;
    boss.y = 320;
    boss.vy = 0;
    boss.entranceComplete = true;

    // Two warders + Boss near allyNear; warder0 (0.32) > boss (0.25), non-stacking => 0.32 DR
    // Place allyNear in front of boss (y = 390) with unobstructed line of sight from turret
    warders[0]!.x = TURRET_X - 65;
    warders[0]!.y = 360;
    warders[0]!.vy = 0;
    warders[0]!.shield = 0;
    warders[0]!.armor = 0;
    warders[1]!.x = TURRET_X - 110;
    warders[1]!.y = 320;
    warders[1]!.vy = 0;
    allyNear.x = TURRET_X - 25;
    allyNear.y = 390;

    // Place superWarder behind allyFar (y = 240) so allyFar has unobstructed line of sight
    superWarder.x = TURRET_X + 160;
    superWarder.y = 240;
    superWarder.vy = 0;
    allyFar.x = TURRET_X + 160;
    allyFar.y = 390;

    const shootTarget = (target: Asher): HitEvent => {
      state.turret.fireCooldown = 0;
      for (let t = 0; t < 15; t += 1) {
        const evs = stepSim(state, { aimX: target.x, aimY: target.y, holdFire: t === 0 });
        const hit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === target.id);
        if (hit) {
          return hit;
        }
      }
      throw new Error(`Expected hit on ${target.kind}`);
    };

    // 1. allyNear covered by BOTH warders (0.32) and Boss (0.25) -> non-stacking max(0.32, 0.25) = 0.32 => 68 dmg
    const nearHit = shootTarget(allyNear);
    expect(nearHit.damage).toBeCloseTo(68, 5);

    // 2. allyFar outside all auras -> full 100 dmg
    const farHit = shootTarget(allyFar);
    expect(farHit.damage).toBeCloseTo(100, 5);

    // 3. warder0 does NOT self-buff, but IS protected by warder1 (10px away <= 101.25px) => 68 dmg
    const warderMutualHit = shootTarget(warders[0]!);
    expect(warderMutualHit.damage).toBeCloseTo(68, 5);

    // 4. Remove warder1 and Boss -> sole warder0 gets 0% self-aura DR => full 100 dmg
    warders[1]!.hp = 0;
    boss.hp = 0;
    const warderSoloHit = shootTarget(warders[0]!);
    expect(warderSoloHit.damage).toBeCloseTo(100, 5);

    // 5. Move superWarder (0.90 raw DR) behind allyFar (dist = 40px) -> clamped to 0.75 DR => 25 dmg
    superWarder.x = allyFar.x;
    superWarder.y = allyFar.y - 40;
    const clampedHit = shootTarget(allyFar);
    expect(clampedHit.damage).toBeCloseTo(25, 5);
  });

  it('enrage (kiln-ram) doubles+ speed by 2.2x once at <= 50% HP and never stacks twice', () => {
    const ramSpec = makeAsherSpecFromDef(KILN_RAM_DEF);
    const baseSpeed = ramSpec.speed;
    expect(baseSpeed).toBeCloseTo(26 * ROAD_TO_WORLD_SCALE, 4);

    const state = createSimState(7004, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: makePrecisionTurret({ damage: 60 }),
      tideProvider: makeSoloTide([
        {
          spec: ramSpec,
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X],
        },
      ]),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const ram = state.ashers[0]!;
    ram.y = 320;
    expect(ram.enraged).toBe(false);
    expect(ram.speed).toBeCloseTo(baseSpeed, 5);

    const shootRam = () => {
      state.turret.fireCooldown = 0;
      for (let t = 0; t < 15; t += 1) {
        const evs = stepSim(state, { aimX: ram.x, aimY: ram.y, holdFire: t === 0 });
        if (evs.some((e) => e.type === 'hit' && e.targetId === ram.id)) {
          return;
        }
      }
      throw new Error('Expected hit on kiln-ram');
    };

    // Hit 1: 260 -> 200 (> 130) -> NOT enraged yet
    shootRam();
    expect(ram.hp).toBe(200);
    expect(ram.enraged).toBe(false);
    expect(ram.speed).toBeCloseTo(baseSpeed, 5);

    // Hit 2: 200 -> 140 (> 130) -> still NOT enraged
    shootRam();
    expect(ram.hp).toBe(140);
    expect(ram.enraged).toBe(false);
    expect(ram.speed).toBeCloseTo(baseSpeed, 5);

    // Hit 3: 140 -> 80 (<= 130) -> triggers enrage ONCE (2.2x speed)
    shootRam();
    expect(ram.hp).toBe(80);
    expect(ram.enraged).toBe(true);
    expect(ram.speed).toBeCloseTo(baseSpeed * 2.2, 5);
    expect(ram.vy).toBeCloseTo(baseSpeed * 2.2, 5);

    // Hit 4: 80 -> 20 -> must NOT stack 2.2x a second time
    shootRam();
    expect(ram.hp).toBe(20);
    expect(ram.enraged).toBe(true);
    expect(ram.speed).toBeCloseTo(baseSpeed * 2.2, 5);
    expect(ram.vy).toBeCloseTo(baseSpeed * 2.2, 5);
  });

  it('generic splitIntoId / splitCount spawns 2x cinder-dart on cinder-brood death and increments totalToSpawn', () => {
    const broodSpec = makeAsherSpecFromDef(CINDER_BROOD_DEF);
    const state = createSimState(7005, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: makePrecisionTurret({ damage: 500 }),
      tideProvider: makeSoloTide([
        {
          spec: broodSpec,
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [TURRET_X],
        },
      ]),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const brood = state.ashers[0]!;
    brood.y = 320;
    expect(state.tideState.totalToSpawn).toBe(1);

    let killEv: KillEvent | undefined;
    for (let t = 0; t < 15; t += 1) {
      const evs = stepSim(state, { aimX: brood.x, aimY: brood.y, holdFire: t === 0 });
      const found = evs.find((e): e is KillEvent => e.type === 'kill');
      if (found) {
        killEv = found;
        break;
      }
    }

    expect(killEv).toBeDefined();
    expect(killEv?.isSplit).toBe(true);
    expect(state.tideState.totalToSpawn).toBe(3); // 1 parent + 2 children
    expect(state.tideState.spawnedCount).toBe(3);
    const darts = state.ashers.filter((a) => a.kind === 'cinder-dart');
    expect(darts.length).toBe(2);
    expect(darts[0]!.maxHp).toBe(Math.round(17 * getTideHpScale(state.tide)));
    expect(darts[0]!.speed).toBeCloseTo(124 * ROAD_TO_WORLD_SCALE, 2);
  });

  it('hashSimState includes all new Ashling fields and remains bit-identical across replays & JSON round-trips', () => {
    const runScenario = (seed: number) => {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: makePrecisionTurret({ damage: 45, fireRate: 6 }),
        tideProvider: makeSoloTide([
          {
            spec: makeAsherSpecFromDef(SLAG_AEGIS_DEF),
            count: 2,
            spawnIntervalTicks: 12,
            startDelayTicks: 0,
            laneX: [HIGHWAY_LANES[1]!],
          },
          {
            spec: makeAsherSpecFromDef(SCORCH_HEXER_DEF),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 6,
            laneX: [HIGHWAY_LANES[0]!],
          },
          {
            spec: makeAsherSpecFromDef(ASH_WARDER_DEF),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 10,
            laneX: [HIGHWAY_LANES[2]!],
          },
          {
            spec: makeAsherSpecFromDef(FLARE_SKITTER_DEF),
            count: 2,
            spawnIntervalTicks: 15,
            startDelayTicks: 12,
            laneX: [HIGHWAY_LANES[4]!],
          },
          {
            spec: makeAsherSpecFromDef(CINDER_BROOD_DEF),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 18,
            laneX: [HIGHWAY_LANES[2]!],
          },
          {
            spec: makeAsherSpecFromDef(KILN_RAM_DEF),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 24,
            laneX: [HIGHWAY_LANES[3]!],
          },
        ]),
      });

      const hashes: string[] = [hashSimState(state)];
      for (let t = 0; t < 360 && state.phase === 'combat'; t += 1) {
        const target = state.ashers
          .filter((a) => a.hp > 0)
          .sort((a, b) => b.y - a.y)[0];
        stepSim(state, {
          aimX: target?.x ?? TURRET_X,
          aimY: target?.y ?? 260,
          holdFire: target !== undefined,
        });
        hashes.push(hashSimState(state));
      }

      const roundTripped = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(roundTripped)).toBe(hashSimState(state));
      return { state, hashes };
    };

    const runA = runScenario(20261130);
    const runB = runScenario(20261130);
    expect(runA.hashes).toEqual(runB.hashes);

    // Mutating each new Ashling field must change hashSimState
    const probe = runA.state;
    const baseHash = hashSimState(probe);
    const target = probe.ashers[0]!;
    const prevEnraged = target.enraged;
    target.enraged = !(prevEnraged === true);
    expect(hashSimState(probe)).not.toBe(baseHash);
    target.enraged = prevEnraged;

    const prevHeatOnHit = target.turretHeatOnHit;
    target.turretHeatOnHit = (prevHeatOnHit ?? 0) + 5;
    expect(hashSimState(probe)).not.toBe(baseHash);
    target.turretHeatOnHit = prevHeatOnHit;

    const prevSelfDestruct = target.selfDestructOnAttack;
    target.selfDestructOnAttack = !(prevSelfDestruct === true);
    expect(hashSimState(probe)).not.toBe(baseHash);
    target.selfDestructOnAttack = prevSelfDestruct;

    const prevAura = target.bulwarkAura;
    target.bulwarkAura = { radius: 99, damageReduction: 0.2 };
    expect(hashSimState(probe)).not.toBe(baseHash);
    target.bulwarkAura = prevAura;

    const prevEnrage = target.enrage;
    target.enrage = { hpThresholdRatio: 0.4, speedMultiplier: 1.9 };
    expect(hashSimState(probe)).not.toBe(baseHash);
    target.enrage = prevEnrage;
    expect(hashSimState(probe)).toBe(baseHash);
  });

  it('[R16-AUD-2] computeAshlingEffectiveHardness sanitizes non-finite armor/shield and clamps base callback output to [0, 1]', () => {
    const realisticComputeBaseHardness = (armor: number, shield: number): number => {
      const armorH = armor > 0 ? armor / (armor + 40) : 0;
      const shieldH = shield > 0 ? 0.5 : 0;
      return 1 - (1 - armorH) * (1 - shieldH);
    };

    // Infinity armor on shield-broken slag-aegis must NOT yield NaN or overwrite unshieldedHardness=0.15 to 1.0
    const brokenAegisInfArmor = computeAshlingEffectiveHardness(
      {
        kind: 'slag-aegis',
        tidebringerId: undefined,
        hardness: 0.95,
        baseHardness: 0.95,
        unshieldedHardness: 0.15,
        armor: Number.POSITIVE_INFINITY,
        shield: 0,
        maxShield: 190,
      },
      realisticComputeBaseHardness,
    );
    expect(Number.isFinite(brokenAegisInfArmor)).toBe(true);
    expect(brokenAegisInfArmor).toBeCloseTo(0.15, 6);

    // Infinity armor / NaN shield on standard unit with baseHardness=0.6 must NOT yield NaN
    const infArmorStandard = computeAshlingEffectiveHardness(
      {
        kind: 'ash-dragger',
        tidebringerId: undefined,
        hardness: 0.6,
        baseHardness: 0.6,
        unshieldedHardness: undefined,
        armor: Number.POSITIVE_INFINITY,
        shield: Number.POSITIVE_INFINITY,
        maxShield: 0,
      },
      realisticComputeBaseHardness,
    );
    expect(Number.isFinite(infArmorStandard)).toBe(true);
    expect(infArmorStandard).toBeCloseTo(0.45, 6);

    // NaN / out-of-range outputs from computeBaseHardness are clamped to [0, 1] on both return paths
    const nanOnUnshielded = computeAshlingEffectiveHardness(
      {
        kind: 'slag-aegis',
        tidebringerId: undefined,
        hardness: 0.95,
        baseHardness: 0.95,
        unshieldedHardness: 0.15,
        armor: 10,
        shield: 0,
        maxShield: 190,
      },
      () => Number.NaN,
    );
    expect(nanOnUnshielded).toBeCloseTo(0.15, 6);

    const overOneOnMain = computeAshlingEffectiveHardness(
      {
        kind: 'ash-dragger',
        tidebringerId: undefined,
        hardness: 0.2,
        baseHardness: undefined,
        unshieldedHardness: undefined,
        armor: 10,
        shield: 0,
        maxShield: 0,
      },
      () => 4.2,
    );
    expect(overOneOnMain).toBe(1);

    const negOnMain = computeAshlingEffectiveHardness(
      {
        kind: 'ash-dragger',
        tidebringerId: undefined,
        hardness: 0.2,
        baseHardness: undefined,
        unshieldedHardness: undefined,
        armor: -5,
        shield: -10,
        maxShield: 0,
      },
      () => -0.5,
    );
    expect(negOnMain).toBe(0);
  });

  it('[R16-AUD-3] applyEliteAffixToSpec sanitizes optional numeric fields and isHeatRangedChargingBraced rejects dead/non-finite hp', () => {
    // 1. applyEliteAffixToSpec must NOT leak NaN / Infinity / negative optional numeric fields
    const corruptedSpec: AsherSpec = {
      ...makeAsherSpecFromDef(SLAG_AEGIS_DEF),
      formIndex: Number.NaN,
      stopRange: Number.POSITIVE_INFINITY,
      escortAuraRadius: Number.NaN,
      escortDamageReduction: Number.NEGATIVE_INFINITY,
      shieldTetherReduction: Number.POSITIVE_INFINITY,
      shieldTetherMaxLinks: -3,
      chargeInterruptThresholdRatio: Number.NaN,
      splitIntoId: 'cinder-dart',
      splitCount: Number.NaN,
      attackCooldownSec: -2,
      turretHeatOnHit: Number.POSITIVE_INFINITY,
      bulwarkAura: { radius: Number.NaN, damageReduction: Number.POSITIVE_INFINITY },
      enrage: { hpThresholdRatio: -0.5, speedMultiplier: Number.NaN },
    };

    const sanitized = applyEliteAffixToSpec(corruptedSpec, 'bastion', 11);
    expect(sanitized.eliteAffix).toBe('bastion');
    expect(sanitized.formIndex).toBeUndefined();
    expect(sanitized.stopRange).toBeUndefined();
    expect(sanitized.escortAuraRadius).toBeUndefined();
    expect(sanitized.escortDamageReduction).toBeUndefined();
    expect(sanitized.shieldTetherReduction).toBeUndefined();
    expect(sanitized.shieldTetherMaxLinks).toBeUndefined();
    expect(sanitized.chargeInterruptThresholdRatio).toBeUndefined();
    expect(sanitized.splitCount).toBeUndefined();
    expect(sanitized.attackCooldownSec).toBeUndefined();
    expect(sanitized.turretHeatOnHit).toBeUndefined();
    expect(sanitized.bulwarkAura).toBeUndefined();
    expect(sanitized.enrage).toBeUndefined();

    // Valid optional numeric fields remain preserved cleanly
    const validHexer = applyEliteAffixToSpec(makeAsherSpecFromDef(SCORCH_HEXER_DEF), 'surge', 11);
    expect(validHexer.stopRange).toBeCloseTo(540 * ROAD_TO_WORLD_SCALE, 4);
    expect(validHexer.attackCooldownSec).toBe(2.65);
    expect(validHexer.turretHeatOnHit).toBe(9);

    const validWarder = applyEliteAffixToSpec(makeAsherSpecFromDef(ASH_WARDER_DEF), 'bastion', 11);
    expect(validWarder.bulwarkAura).toEqual({
      radius: Number((135 * ROAD_TO_WORLD_SCALE).toFixed(4)),
      damageReduction: 0.32,
    });

    const validRam = applyEliteAffixToSpec(makeAsherSpecFromDef(KILN_RAM_DEF), 'fission', 11);
    expect(validRam.enrage).toEqual({ hpThresholdRatio: 0.5, speedMultiplier: 2.2 });

    const validBrood = applyEliteAffixToSpec(makeAsherSpecFromDef(CINDER_BROOD_DEF), 'surge', 11);
    expect(validBrood.splitCount).toBe(2);

    // 2. isHeatRangedChargingBraced must reject dead (hp <= 0) or non-finite hp like computeScorchHexerChargeRatio
    const chargingHexer = {
      isBoss: false,
      turretHeatOnHit: 9,
      stopRange: 340,
      rangedAttackIntervalTicks: 159,
      rangedCooldownTicks: 15,
      stunTicksLeft: 0,
      y: DEFENSE_LINE_Y - 340,
    };
    expect(isHeatRangedChargingBraced(chargingHexer, DEFENSE_LINE_Y)).toBe(true);
    expect(isHeatRangedChargingBraced({ ...chargingHexer, hp: 42 }, DEFENSE_LINE_Y)).toBe(true);
    expect(isHeatRangedChargingBraced({ ...chargingHexer, hp: 0 }, DEFENSE_LINE_Y)).toBe(false);
    expect(isHeatRangedChargingBraced({ ...chargingHexer, hp: -10 }, DEFENSE_LINE_Y)).toBe(false);
    expect(isHeatRangedChargingBraced({ ...chargingHexer, hp: Number.NaN }, DEFENSE_LINE_Y)).toBe(false);
    expect(
      isHeatRangedChargingBraced({ ...chargingHexer, hp: Number.POSITIVE_INFINITY }, DEFENSE_LINE_Y),
    ).toBe(false);
  });

  it('[R19-AUD-4] makeAsherSpecFromDef sanitizes non-finite core stats and drops non-finite bulwarkAura/enrage', () => {
    const corruptedDef: SimAshlingDef = {
      id: 'corrupted-ashling',
      name: 'Corrupted',
      archetype: 'crawler',
      hp: Number.NaN,
      shield: Number.POSITIVE_INFINITY,
      speed: Number.NaN,
      threatWeight: Number.NaN,
      attackRange: Number.POSITIVE_INFINITY,
      attackCooldownSec: Number.POSITIVE_INFINITY,
      contactDamage: Number.NaN,
      armorHardness: Number.NaN,
      shieldDamageReduction: Number.POSITIVE_INFINITY,
      knockbackResist: Number.NaN,
      splitIntoId: 'ash-mite',
      splitCount: Number.POSITIVE_INFINITY,
      bulwarkAura: { radius: Number.POSITIVE_INFINITY, damageReduction: 0.4 },
      enrage: { hpThresholdRatio: Number.POSITIVE_INFINITY, speedMultiplier: 1.5 },
    };
    const spec = makeAsherSpecFromDef(corruptedDef);
    expect(Number.isFinite(spec.maxHp) && spec.maxHp >= 1).toBe(true);
    expect(Number.isFinite(spec.maxShield) && spec.maxShield >= 0).toBe(true);
    expect(Number.isFinite(spec.speed) && spec.speed >= 0).toBe(true);
    expect(Number.isFinite(spec.reward) && spec.reward >= 3).toBe(true);
    expect(Number.isFinite(spec.stopRange) && (spec.stopRange ?? 0) >= 0).toBe(true);
    expect(Number.isFinite(spec.contactDamage) && spec.contactDamage >= 0).toBe(true);
    expect(typeof spec.hardness === 'number' && Number.isFinite(spec.hardness) && spec.hardness >= 0 && spec.hardness <= 1).toBe(true);
    expect(
      typeof spec.shieldDamageReduction === 'number' &&
        Number.isFinite(spec.shieldDamageReduction) &&
        spec.shieldDamageReduction >= 0 &&
        spec.shieldDamageReduction <= 1,
    ).toBe(true);
    expect(typeof spec.kbResist === 'number' && Number.isFinite(spec.kbResist) && spec.kbResist >= 0 && spec.kbResist <= 1).toBe(true);
    expect(spec.attackCooldownSec).toBeUndefined();
    expect(spec.splitCount).toBeUndefined();
    expect(spec.bulwarkAura).toBeUndefined();
    expect(spec.enrage).toBeUndefined();

    // Ensure finite positive attackRange still rejects non-finite attackCooldownSec (not shadowed by stopRange === 0)
    const rangedBadCd = makeAsherSpecFromDef({
      ...corruptedDef,
      attackRange: 540,
      attackCooldownSec: Number.POSITIVE_INFINITY,
    });
    expect(rangedBadCd.stopRange).toBeGreaterThan(0);
    expect(rangedBadCd.attackCooldownSec).toBeUndefined();
  });

  it('[R24-AUD-1 / R24-AUD-6] guards prototype tidebringerId in tide.ts and non-finite turretHeatOnHit in computeScorchHexerChargeRatio', () => {
    const protoId = 'toString' as unknown as Asher['tidebringerId'];
    expect(() =>
      hasTidebringerRuleOverride({ isBoss: true, tidebringerId: protoId, formIndex: 1 }),
    ).not.toThrow();
    expect(
      hasTidebringerRuleOverride({ isBoss: true, tidebringerId: protoId, formIndex: 1 }),
    ).toBe(false);

    const customSummon = {
      ashlingId: 'ash-mite',
      onEnterCount: 2,
      periodicCount: 1,
      intervalSec: 8,
      maxTotalSummons: 6,
      flankOffset: 40,
    };
    expect(() =>
      resolveTidebringerPhaseSummon(protoId, { phaseIndex: 1, summon: customSummon }),
    ).not.toThrow();
    expect(
      resolveTidebringerPhaseSummon(protoId, { phaseIndex: 1, summon: customSummon }),
    ).toBe(customSummon);

    const sim = createSimState(24001);
    const protoBossSpec: AsherSpec = {
      ...DEFAULT_ASHER_SPEC,
      id: 'tidebringer-ironspine',
      isBoss: true,
      tidebringerId: protoId,
    };
    expect(() => spawnAsherFromSpec(sim, protoBossSpec, TURRET_X, [])).not.toThrow();

    // [R24-AUD-6] Non-finite turretHeatOnHit (+Infinity) must NOT treat a generic spitter as a heat spitter
    const infHeatSpitter = {
      kind: 'ember-spitter',
      archetype: 'spitter' as const,
      isBoss: false,
      turretHeatOnHit: Number.POSITIVE_INFINITY,
      stopRange: 200,
      rangedCooldownTicks: 10,
      rangedAttackIntervalTicks: 60,
      y: DEFENSE_LINE_Y - 190,
      hp: 80,
    };
    expect(isHeatRangedChargingBraced(infHeatSpitter, DEFENSE_LINE_Y)).toBe(false);
    expect(computeScorchHexerChargeRatio(infHeatSpitter, DEFENSE_LINE_Y)).toBe(0);
  });
});
