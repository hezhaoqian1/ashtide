import { describe, expect, it } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  getBossEngageY,
  hashSimState,
  stepSim,
  type Asher,
} from '../src/sim/index.ts';
import { ALL_IMPLEMENTED_UPGRADE_CARDS } from '../src/sim/upgrades.ts';
import { BATCH3A_EXPANSION_CARDS, BATCH3B_EXPANSION_CARDS } from '../src/data/cardsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';

function makeBoss(
  id: number,
  tidebringerId: 'tidebringer-ironspine' | 'tidebringer-veilcaster' | 'tidebringer-ashencrown',
  overrides: Partial<Asher> = {},
): Asher {
  const def = TIDEBRINGER_BY_ID[tidebringerId]!;
  const p1 = def.phases[0]!;
  const p1Speed = p1.speed;
  const maxHp = def.baseHp;
  const maxShield = Math.round(maxHp * p1.shieldGrantRatio);
  return {
    id,
    kind: def.id,
    name: def.name,
    archetype: 'armored',
    isBoss: true,
    tidebringerId: def.id,
    formIndex: 1,
    entranceComplete: false,
    phase1SummonTriggered: false,
    x: TURRET_X,
    y: 120,
    vx: 0,
    vy: p1Speed,
    speed: p1Speed,
    radius: def.bodyRadius,
    hp: maxHp,
    maxHp,
    shield: maxShield,
    maxShield,
    hardness: p1.armorHardness,
    armor: p1.armorHardness,
    kbResist: p1.knockbackResist,
    contactDamage: def.contactDamage,
    reward: def.reward,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeNonBoss(id: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'ash-dragger',
    name: '拖灰',
    archetype: 'crawler',
    isBoss: false,
    formIndex: 0,
    x: TURRET_X,
    y: 260,
    vx: 0,
    vy: 28,
    speed: 28,
    radius: 14,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    hardness: 0,
    armor: 0,
    kbResist: 0,
    contactDamage: 8,
    reward: 5,
    hitFlashMs: 0,
    ...overrides,
  };
}

describe('Core #151 Slice A: R46-C1-1, R46-C2-1 & R47-C4-3', () => {
  it('[R46-C1-1a · P1] entering Boss flanked symmetrically by stunned units never freezes above bossEngageY', () => {
    const state = createSimState(151001, { enableUpgrades: false, maxHp: 5000 });
    state.phase = 'combat';
    state.tide = 5;
    state.tideState.pendingSpawns = [];

    const boss = makeBoss(5001, 'tidebringer-ironspine', {
      x: TURRET_X,
      y: 136,
      entranceComplete: false,
      phase1SummonTriggered: false,
    });
    const engageY = getBossEngageY(boss);
    expect(boss.y).toBeLessThan(engageY);

    // Place a tight full-road stunned wall directly below the entering Boss so outward shunting hits the guardrails
    // and both sides block (previously caused shunting to stall and clamp tb.y <= preTbY forever above engageY).
    const wall: Asher[] = [];
    for (let x = ROAD_LEFT + 18; x <= ROAD_RIGHT - 18; x += 22) {
      wall.push(
        makeNonBoss(5002 + wall.length, {
          x,
          y: boss.y + 34,
          vx: 0,
          vy: 0,
          radius: 18,
          stunTicksLeft: 180,
        }),
      );
    }
    state.ashers = [boss, ...wall];

    const yBefore = boss.y;
    stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(boss.y, 'entering Boss must not be vertically braked by stunned wall').toBeGreaterThan(yBefore + 0.5);

    for (let t = 0; t < 39; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
    }
    expect(boss.entranceComplete, 'entering Boss must reach engageY despite stunned wall').toBe(true);
    expect(boss.y).toBeGreaterThanOrEqual(engageY);
  });

  it('[R46-C1-1b · P1] Boss arriving at bossEngageY against a stunned blocker is never rolled back below bossEngageY', () => {
    const state = createSimState(151002, { enableUpgrades: false, maxHp: 5000 });
    state.phase = 'combat';
    state.tide = 20;
    state.tideState.pendingSpawns = [];

    const boss = makeBoss(5101, 'tidebringer-ashencrown', {
      x: TURRET_X,
      entranceComplete: false,
      phase1SummonTriggered: false,
    });
    const engageY = getBossEngageY(boss);
    // Start 0.05px above engageY so this exact tick crosses into engageY
    boss.y = engageY - 0.05;

    // Place a dense wall of stunned units directly below engageY to force maximum vertical brake pressure
    const blockers: Asher[] = [];
    for (let k = 0; k < 5; k += 1) {
      blockers.push(
        makeNonBoss(5110 + k, {
          x: TURRET_X + (k - 2) * 28,
          y: engageY + 34,
          vx: 0,
          vy: 0,
          radius: 15,
          stunTicksLeft: 120,
        }),
      );
    }
    state.ashers = [boss, ...blockers];

    stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
    expect(boss.entranceComplete).toBe(true);
    expect(boss.y, 'reached Boss must never be rolled back behind top Boss HUD / Live Law Badge').toBeGreaterThanOrEqual(
      engageY,
    );

    // Step 10 more ticks while still facing stunned blockers: must stay >= engageY
    for (let t = 0; t < 10; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      expect(boss.y).toBeGreaterThanOrEqual(engageY);
    }
  });

  it('[R46-C2-1a · P1] arrival-tick mid-loop counter-salvo cannot damage Veilcaster before Phase-1 tethers exist', () => {
    // Subcase A: Tide 10 Veilcaster arrival tick + index j>i breach triggering #11 counter-salvo
    const s10 = createSimState(151010, { enableUpgrades: false, maxHp: 5000 });
    s10.phase = 'combat';
    s10.tide = 10;
    s10.tideState.pendingSpawns = [];
    expect(applyUpgradeCard(s10, 'survival-reactive-counterbarrage', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);

    const veilcaster = makeBoss(6001, 'tidebringer-veilcaster', {
      x: TURRET_X,
      entranceComplete: false,
      phase1SummonTriggered: false,
    });
    const vcEngageY = getBossEngageY(veilcaster);
    veilcaster.y = vcEngageY - 0.15;
    const vcStartHp = veilcaster.hp;
    const vcStartShield = veilcaster.shield;

    // Breacher at index 1 > 0 hits defenseLineY on the EXACT same tick veilcaster reaches vcEngageY
    const breacher = makeNonBoss(6002, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y,
      vy: 40,
      speed: 40,
      contactDamage: 12,
    });
    s10.ashers = [veilcaster, breacher];

    stepSim(s10, { aimX: TURRET_X, aimY: vcEngageY, holdFire: false });
    expect(veilcaster.entranceComplete, 'Veilcaster completes entrance on arrival tick').toBe(true);
    expect(veilcaster.phase1SummonTriggered, 'Phase-1 fissure-husk tether escorts spawned on same tick').toBe(true);
    expect(
      veilcaster.hp + veilcaster.shield,
      'mid-loop counter-salvo must NOT hit Veilcaster before its Phase-1 tether escorts exist',
    ).toBe(vcStartHp + vcStartShield);
  });

  it('[R46-C2-1b · P1] arrival-tick end-of-loop overheat_blast cannot damage Ashencrown before Phase-1 Law 1 sync', () => {
    // Subcase B: Tide 20 Ashencrown arrival tick + index j>i heat breach triggering #04 overheat_blast
    const s20 = createSimState(151020, { enableUpgrades: false, maxHp: 5000 });
    s20.phase = 'combat';
    s20.tide = 20;
    s20.tideState.pendingSpawns = [];
    expect(applyUpgradeCard(s20, 'chassis-overheat-blast', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
    s20.cardMods.overheatBlastRadius = 900;
    s20.turret.heat = s20.turret.spec.maxHeat - 1;
    s20.turret.overheated = false;

    const ashencrown = makeBoss(6101, 'tidebringer-ashencrown', {
      x: TURRET_X,
      entranceComplete: false,
      phase1SummonTriggered: false,
      // Give low enough HP near 66% threshold so an unprotected overheat_blast would smash phase gate prematurely
      hp: Math.ceil(TIDEBRINGER_BY_ID['tidebringer-ashencrown']!.baseHp * 0.67),
      shield: 0,
    });
    const acEngageY = getBossEngageY(ashencrown);
    ashencrown.y = acEngageY - 0.15;
    const acStartHp = ashencrown.hp;

    const heatBreacher = makeNonBoss(6102, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y,
      vy: 40,
      speed: 40,
      contactDamage: 8,
      turretHeatOnHit: 25,
    });
    s20.ashers = [ashencrown, heatBreacher];

    const evs20 = stepSim(s20, { aimX: TURRET_X, aimY: acEngageY, holdFire: false });
    expect(ashencrown.entranceComplete).toBe(true);
    expect(ashencrown.phase1SummonTriggered).toBe(true);
    expect(
      evs20.some((e) => e.type === 'boss_ability' && e.abilityKind === 'rule_override'),
      'Ashencrown must emit Law 1 rule_override cleanly on arrival tick',
    ).toBe(true);
    expect(
      ashencrown.hp,
      'end-of-loop overheat_blast must NOT damage Ashencrown before Phase-1 Law 1 sync',
    ).toBe(acStartHp);
  });

  it('[R46-C2-1c · P1] arrival-tick #45 Slag Contagion from a counter-salvo kill neither debuffs arriving Boss nor burns cooldown before Phase-1 sync', () => {
    const s = createSimState(151025, { enableUpgrades: false, maxHp: 5000 });
    s.phase = 'combat';
    s.tide = 10;
    s.tideState.pendingSpawns = [];
    const full50Pool = [
      ...ALL_IMPLEMENTED_UPGRADE_CARDS,
      ...BATCH3A_EXPANSION_CARDS,
      ...BATCH3B_EXPANSION_CARDS,
    ];
    expect(applyUpgradeCard(s, 'survival-reactive-counterbarrage', full50Pool)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-gravity-tether', full50Pool)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion', full50Pool)).toBe(true);

    const veilcaster = makeBoss(6201, 'tidebringer-veilcaster', {
      x: TURRET_X,
      entranceComplete: false,
      phase1SummonTriggered: false,
    });
    const vcEngageY = getBossEngageY(veilcaster);
    veilcaster.y = vcEngageY - 0.15;

    // Debuffed 1-HP neighbor within #45 contagion radius of the arriving Boss, closer to the turret than Veilcaster
    // so mid-loop #11 counter-salvo picks & kills it on the exact arrival tick.
    const victim = makeNonBoss(6202, {
      x: TURRET_X,
      y: vcEngageY + 45,
      vy: 0,
      speed: 0,
      hp: 1,
      maxHp: 20,
      snareTicksLeft: 90,
      snareSpeedMult: 0.65,
      ruptureMarkTicksLeft: 180,
      ruptureBonusRatio: 0.18,
      scorchBurnTicksLeft: 120,
      scorchBurnDps: 20,
    });

    const breacher = makeNonBoss(6203, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y,
      vy: 40,
      speed: 40,
      contactDamage: 12,
    });
    s.ashers = [veilcaster, victim, breacher];

    const evs = stepSim(s, { aimX: TURRET_X, aimY: vcEngageY, holdFire: false });
    expect(veilcaster.entranceComplete).toBe(true);
    expect(veilcaster.phase1SummonTriggered).toBe(true);
    // Victim was killed by counter-salvo
    expect(evs.some((e) => e.type === 'kill' && e.targetId === 6202)).toBe(true);
    // Arriving Boss must NOT have received any #45 Slag Contagion debuffs or phantom contagion events
    expect(veilcaster.snareTicksLeft ?? 0, 'arriving Boss must not be snared by #45 before Phase-1 sync').toBe(0);
    expect(veilcaster.ruptureMarkTicksLeft ?? 0, 'arriving Boss must not be ruptured by #45 before Phase-1 sync').toBe(0);
    expect(veilcaster.scorchBurnTicksLeft ?? 0, 'arriving Boss must not be burned by #45 before Phase-1 sync').toBe(0);
    expect(
      evs.some((e) => e.type === 'slag_contagion'),
      'must not emit phantom slag_contagion targeting arriving Boss',
    ).toBe(false);
    expect(
      s.expansionMods?.slagContagionCooldownTicksLeft ?? 0,
      'must not burn #45 contagion cooldown on arriving Boss',
    ).toBe(0);
  });

  it('[R47-C4-3 · P2] fission kill sets isSplit in-place (true & false cap paths) and dense 160-mover traffic brake sweep stays bit-identical & overlap-free', () => {
    // 1. Fission kill produces killEvent.isSplit === true
    const sFiss = createSimState(151030, { enableUpgrades: false, maxHp: 5000 });
    sFiss.phase = 'combat';
    sFiss.tide = 11;
    sFiss.tideState.pendingSpawns = [];
    const fissionMite = makeNonBoss(7001, {
      kind: 'ash-mite',
      name: '裂灰幼体',
      x: TURRET_X,
      y: 380,
      vx: 0,
      vy: 0,
      speed: 0,
      radius: 10,
      hp: 5,
      maxHp: 20,
      eliteAffix: 'fission',
    });
    sFiss.ashers = [fissionMite];
    sFiss.turret.spec = {
      ...sFiss.turret.spec,
      damage: 50,
      projectileSpeed: 60_000,
      spreadRad: 0,
    };
    sFiss.turret.fireCooldown = 0;
    const fEvs = stepSim(sFiss, { aimX: TURRET_X, aimY: 380, holdFire: true });
    const kEv = fEvs.find((e) => e.type === 'kill' && e.targetId === 7001);
    expect(kEv).toBeDefined();
    expect(kEv?.type === 'kill' ? kEv.isSplit : false).toBe(true);

    // 1b. Native splitter blocked by MAX_TOTAL_ASHERS cap mutates killEvent.isSplit = false in-place
    const sNoSplit = createSimState(151032, { enableUpgrades: false, maxHp: 5000 });
    sNoSplit.phase = 'combat';
    sNoSplit.tide = 12;
    sNoSplit.tideState.pendingSpawns = [];
    const capFillers: Asher[] = [];
    for (let i = 0; i < 240; i += 1) {
      capFillers.push(
        makeNonBoss(7500 + i, {
          x: ROAD_LEFT + 30 + (i % 10) * 35,
          y: 100 + Math.floor(i / 10) * 20,
          vy: 0,
          speed: 0,
          hp: 500,
          maxHp: 500,
        }),
      );
    }
    const cappedSplitter = makeNonBoss(7002, {
      kind: 'fissure-husk',
      name: '裂壳',
      archetype: 'splitter',
      splitIntoId: 'ash-mite',
      splitCount: 2,
      x: TURRET_X,
      y: 700,
      vx: 0,
      vy: 0,
      speed: 0,
      radius: 14,
      hp: 5,
      maxHp: 30,
    });
    sNoSplit.ashers = [...capFillers, cappedSplitter];
    sNoSplit.turret.spec = {
      ...sNoSplit.turret.spec,
      damage: 50,
      projectileSpeed: 60_000,
      spreadRad: 0,
    };
    sNoSplit.turret.fireCooldown = 0;
    const nsEvs = stepSim(sNoSplit, { aimX: TURRET_X, aimY: 700, holdFire: true });
    const nsKill = nsEvs.find((e) => e.type === 'kill' && e.targetId === 7002);
    expect(nsKill).toBeDefined();
    expect(nsKill?.type === 'kill' ? nsKill.isSplit : true).toBe(false);

    // 2. Dense 160-mover mixed-speed + offscreen-staged scenario exercises movingLen > 32 Shell sort
    const runDense = (seed: number): string => {
      const st = createSimState(seed, { enableUpgrades: false, maxHp: 5000 });
      st.phase = 'combat';
      st.tide = 12;
      st.tideState.pendingSpawns = [];
      const units: Asher[] = [];
      for (let i = 0; i < 160; i += 1) {
        const col = i % 10;
        const row = Math.floor(i / 10);
        const isOff = i >= 145;
        units.push(
          makeNonBoss(8000 + i, {
            x: ROAD_LEFT + 24 + ((col * 41 + row * 17) % Math.floor(ROAD_RIGHT - ROAD_LEFT - 48)),
            y: isOff ? -18 + (i - 145) * 1.1 : 60 + row * 32 + ((i * 7) % 13),
            vy: 24 + (i % 5) * 14,
            speed: 24 + (i % 5) * 14,
            radius: i % 4 === 0 ? 15 : 11,
            offscreenStaged: isOff ? true : undefined,
          }),
        );
      }
      st.ashers = units;
      for (let t = 0; t < 20; t += 1) {
        stepSim(st, { aimX: TURRET_X, aimY: 400, holdFire: false });
        for (let aIdx = 0; aIdx < st.ashers.length; aIdx += 1) {
          const a = st.ashers[aIdx]!;
          expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
          expect(a.x).toBeGreaterThanOrEqual(ROAD_LEFT + a.radius - 1e-6);
          expect(a.x).toBeLessThanOrEqual(ROAD_RIGHT - a.radius + 1e-6);
          if (a.y > 10) {
            for (let bIdx = aIdx + 1; bIdx < st.ashers.length; bIdx += 1) {
              const b = st.ashers[bIdx]!;
              if (b.y <= 10) continue;
              const sumR = a.radius + b.radius;
              const dist = Math.hypot(a.x - b.x, a.y - b.y);
              expect(dist).toBeGreaterThanOrEqual(sumR * 0.55 - 1e-4);
            }
          }
        }
      }
      return hashSimState(st);
    };

    const h1 = runDense(151031);
    const h2 = runDense(151031);
    expect(h1).toBe(h2);
  });
});
