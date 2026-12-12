import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ASHLINGS,
  FIELD_TUNINGS,
  TIDEBRINGERS,
  TIDEBRINGER_BY_ID,
  TIDEBRINGER_BY_TIDE,
  TIDES,
  TURRETS,
  UPGRADE_CARDS,
} from '../src/data/index.ts';
import { EXPANSION_ASHLINGS } from '../src/data/ashlingsExpansion.ts';
import { TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES } from '../src/data/tidebringers.ts';
import {
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  FIXED_DT,
  HIGHWAY_LANES,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  createSimState,
  hashSimState,
  isBossEntering,
  makeDataAsherSpec,
  makeWardenSpec,
  maybeTriggerTidebringerChargeInterrupt,
  resolveTidebringerPhaseSummon,
  spawnAsherFromSpec,
  stepSim,
  stepTidebringerAbilities,
  transitionTidebringerPhase,
  type Asher,
  type BossAbilityEvent,
  type HitEvent,
  type KillEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';
import {
  ASHENCROWN_HEAT_FLARE_VENT_BACKFIRE_RATIO,
  ASHENCROWN_HEAT_FLARE_VENT_PUSHBACK_ROAD_UNITS,
  ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
  ASHENCROWN_P1_EXHAUSTED_ADVANCE_SPEED_ROAD,
  ASHENCROWN_P2_ESCORT_KILL_BACKFIRE_RATIO,
  ASHENCROWN_P2_SWARM_ESCORT_KILL_BACKFIRE_RATIO,
  ASHENCROWN_P2_SWARM_SURGE_COUNT,
  ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS,
  ASHENCROWN_P2_SWARM_SURGE_FLANK_OFFSET,
  ASHENCROWN_P3_ESCORT_KILL_BACKFIRE_RATIO,
  BARRAGE_CORE_EXPOSED_HARDNESS,
  BARRAGE_CORE_EXPOSED_SHIELD_DR,
  ENDLESS_CHARGE_INTERRUPT_DAMAGE_CAP,
  ENDLESS_CHARGE_INTERRUPT_HP_CAP,
  computeTidebringerChargeInterruptThreshold,
  notifySummonedEscortKilled,
} from '../src/sim/tidebringer.ts';
import { validateGameData } from '../tools/balance/validate.ts';

const IDLE_INPUT = { aimX: TURRET_X, aimY: 200, holdFire: false } as const;

function makePrecisionTurret(overrides: Partial<TurretSpec> = {}): TurretSpec {
  return {
    ...DEFAULT_TURRET_SPEC,
    spreadRad: 0,
    critChance: 0,
    projectileSpeed: 6000,
    fireRate: 60,
    heatPerShot: 0,
    maxHeat: 100,
    coolRate: 0,
    knockback: 0,
    ...overrides,
  };
}

function makeEscortKillEvent(tick: number, targetId: number, kind: string): KillEvent {
  return {
    type: 'kill',
    tick,
    targetId,
    kind,
    x: 200,
    y: 350,
    radius: 16,
    angle: 0,
    reward: 10,
    isBoss: false,
    overkillDamage: 0,
    isCrit: false,
    isSplit: false,
  };
}

function makeSoloBossTide(tideNumber: 5 | 15 | 20): (tide: number) => TideConfig {
  return (tide) => ({
    tide: tide === 1 ? tideNumber : tide,
    name: `R59 T${tideNumber} 节奏验证潮`,
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        spec: makeWardenSpec(tideNumber),
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [HIGHWAY_LANES[2]!],
      },
    ],
  });
}

function findBoss(state: SimState): Asher {
  const boss = state.ashers.find((a) => a.isBoss);
  if (!boss) {
    throw new Error('Expected live Tidebringer boss in state.ashers');
  }
  return boss;
}

function setupBossPhaseState(
  tideNumber: 5 | 15 | 20,
  phaseIndex: 1 | 2 | 3,
  seed: number,
  turretDamage = 120,
): { state: SimState; boss: Asher } {
  const state = createSimState(seed, {
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 2000,
    turretSpec: makePrecisionTurret({ damage: turretDamage }),
    tideProvider: makeSoloBossTide(tideNumber),
  });
  stepSim(state, IDLE_INPUT);
  const boss = findBoss(state);
  boss.x = TURRET_X;
  boss.y = 400;
  boss.entranceComplete = true;
  boss.phase1SummonTriggered = true;
  const def = TIDEBRINGER_BY_ID[boss.tidebringerId!];
  if (phaseIndex > 1) {
    transitionTidebringerPhase(state, boss, def, def.phases[phaseIndex - 1]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
  }
  state.ashers = [boss];
  boss.phaseTransitionTicks = 0;
  boss.chargeInterruptStaggerTicks = 0;
  boss.summonCooldownTicks = 9999;
  boss.pressureCooldownTicks = 9999;
  boss.meleeAttackCooldownTicks = 9999;
  return { state, boss };
}

describe('Commit #90B-R62 — T20 Ashencrown Climax Pacing, R62-C5-1 Swarm Law Synergy & R62-C2-1 P3 Surge Momentum', () => {
  it('1. preserves golden-hash-locked T20 baseHp/thresholds & P2 ash-warder entry, updates P2/P3 telegraph & P3 surge speedMultiplier, pairs P2 fissure-husk swarm surge, and passes validateGameData cleanly', () => {
    const def = TIDEBRINGER_BY_TIDE[20];
    expect(def).toBeDefined();
    expect(def?.id).toBe('tidebringer-ashencrown');
    expect(def?.baseHp).toBe(4500);
    expect(def?.phases.map((p) => p.hpThresholdRatio)).toEqual([1, 0.66, 0.33]);
    expect(def?.phases[0].summon?.ashlingId).toBe('ember-spitter');
    expect(def?.phases[0].summon?.maxTotalSummons).toBe(2);

    const p2Summon = resolveTidebringerPhaseSummon(def!.id, def!.phases[1]);
    expect(p2Summon).toEqual({
      ashlingId: 'ash-warder',
      onEnterCount: 1,
      periodicCount: 1,
      intervalSec: 11.5,
      maxTotalSummons: 4,
      flankOffset: 104,
    });
    expect(ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS).toBe(60);
    expect(ASHENCROWN_P2_SWARM_SURGE_COUNT).toBe(2);
    expect(ASHENCROWN_P2_SWARM_SURGE_FLANK_OFFSET).toBe(92);
    expect(ASHENCROWN_P2_SWARM_ESCORT_KILL_BACKFIRE_RATIO).toBe(0.05);

    expect(def?.phases[1].pressure?.kind).toBe('ranged_barrage');
    if (def?.phases[1].pressure?.kind === 'ranged_barrage') {
      expect(def.phases[1].pressure.telegraphSec).toBe(1.5);
    }
    expect(def?.phases[2].pressure?.kind).toBe('lunge_surge');
    if (def?.phases[2].pressure?.kind === 'lunge_surge') {
      expect(def.phases[2].pressure.telegraphSec).toBe(1.25);
      expect(def.phases[2].pressure.speedMultiplier).toBe(3.0);
    }

    const res = validateGameData({
      turrets: TURRETS,
      cards: UPGRADE_CARDS,
      ashlings: ASHLINGS,
      expansionAshlings: EXPANSION_ASHLINGS,
      tides: TIDES,
      tunings: FIELD_TUNINGS,
      tidebringers: TIDEBRINGERS,
      tidebringerExpansionSummonOverrides: TIDEBRINGER_EXPANSION_SUMMON_OVERRIDES,
    });
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);

    const bossesDoc = readFileSync(resolve(process.cwd(), 'docs/BOSSES.md'), 'utf8');
    expect(bossesDoc).toContain('Commit #90B');
    expect(bossesDoc).toContain('1.50s');
    expect(bossesDoc).toContain('1.25s');
    expect(bossesDoc).toContain('3.00×');
    expect(bossesDoc).toContain('R63-C5-1');
  });

  it('2. throttles T20 Ashencrown P1 exhausted-standoff speed to 16u/s siege pace while keeping T15 Breachfang P2 untouched', () => {
    const { state: s20, boss: b20 } = setupBossPhaseState(20, 1, 59101, 1);
    const p1StopWorld = 400 * ROAD_TO_WORLD_SCALE;
    b20.y = DEFENSE_LINE_Y - p1StopWorld;
    b20.stopRange = p1StopWorld;
    b20.summonedInPhaseCount = 2;
    expect(b20.speed).toBeCloseTo(38, 4);

    stepSim(s20, IDLE_INPUT);
    expect(b20.stopRange).toBe(0);
    expect(b20.speed).toBeCloseTo(
      ASHENCROWN_P1_EXHAUSTED_ADVANCE_SPEED_ROAD * ROAD_TO_WORLD_SCALE,
      4,
    );

    // Phase 2 transition cleanly restores P2 speed (32) and stopRange (340 * 0.75 = 255)
    const def20 = TIDEBRINGER_BY_ID['tidebringer-ashencrown'];
    transitionTidebringerPhase(s20, b20, def20, def20.phases[1], [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    expect(b20.speed).toBeCloseTo(32, 4);
    expect(b20.stopRange).toBeCloseTo(340 * ROAD_TO_WORLD_SCALE, 4);

    // Negative control: T15 Breachfang P2 exhausted standoff preserves its own speed (36)
    const { state: s15, boss: b15 } = setupBossPhaseState(15, 2, 59102, 1);
    b15.y = DEFENSE_LINE_Y - 320 * ROAD_TO_WORLD_SCALE;
    b15.stopRange = 320 * ROAD_TO_WORLD_SCALE;
    b15.summonedInPhaseCount = 5;
    stepSim(s15, IDLE_INPUT);
    expect(b15.stopRange).toBe(0);
    expect(b15.speed).toBeCloseTo(36, 4);
  });

  it('3. applies Law 1 heat_flare vent furnace backfire (shield->HP clamped at P2 floor) and siege-only 48u pushback', () => {
    // A. Standoff (stopRange > 0): drains 288 shield + 288 HP (total 8% of 7200 = 576), zero upward pushback
    const { state: sStand, boss: bStand } = setupBossPhaseState(20, 1, 59201, 1);
    bStand.y = 320;
    bStand.hp = 7200;
    bStand.shield = 288;
    bStand.stopRange = 400 * ROAD_TO_WORLD_SCALE;
    sStand.turret.shotsFired = 3;
    sStand.turret.heat = 40;
    sStand.turret.recoil = 0;
    sStand.turret.fireCooldown = 0;
    bStand.telegraphKind = 'heat_flare';
    bStand.telegraphTicksLeft = 1;
    bStand.telegraphTotalTicks = 54;

    const yStandBefore = bStand.y;
    const evsStand = stepSim(sStand, IDLE_INPUT);
    const flareStand = evsStand.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
    );
    expect(flareStand?.counterplayBreak).toBe(true);
    expect(flareStand?.value).toBe(0);
    const expectedBackfire = Math.round(7200 * ASHENCROWN_HEAT_FLARE_VENT_BACKFIRE_RATIO); // 576
    expect(bStand.shield).toBe(0);
    expect(bStand.hp).toBe(7200 - (expectedBackfire - 288)); // 6912
    expect(bStand.y).toBeGreaterThan(yStandBefore); // moved downward normally, zero standoff pushback

    // B. Advancing siege (stopRange === 0) near P2 gate: clamps strictly at ceil(7200*0.66)+1 = 4753 and pushes back 48u (36px)
    const { state: sAdv, boss: bAdv } = setupBossPhaseState(20, 1, 59202, 1);
    const p2Floor = Math.ceil(7200 * 0.66) + 1; // 4753
    bAdv.y = 700;
    bAdv.stopRange = 0;
    bAdv.speed = ASHENCROWN_P1_EXHAUSTED_ADVANCE_SPEED_ROAD * ROAD_TO_WORLD_SCALE;
    bAdv.hp = p2Floor + 120;
    bAdv.shield = 0;
    sAdv.turret.shotsFired = 3;
    sAdv.turret.heat = 40;
    sAdv.turret.recoil = 0;
    sAdv.turret.fireCooldown = 0;
    bAdv.telegraphKind = 'heat_flare';
    bAdv.telegraphTicksLeft = 1;
    bAdv.telegraphTotalTicks = 54;

    stepSim(sAdv, IDLE_INPUT);
    expect(bAdv.hp).toBe(p2Floor);
    expect(bAdv.formIndex).toBe(1);
    const expectedPushPx = ASHENCROWN_HEAT_FLARE_VENT_PUSHBACK_ROAD_UNITS * ROAD_TO_WORLD_SCALE; // 36
    expect(bAdv.y).toBeCloseTo(700 - expectedPushPx + bAdv.speed / TICK_RATE, 4);

    // C. Negative control: active-firing (counterplayBreak: false) inflicts 0 backfire and 0 pushback
    const { state: sFail, boss: bFail } = setupBossPhaseState(20, 1, 59203, 1);
    bFail.x = 420;
    bFail.y = 700;
    bFail.stopRange = 0;
    bFail.hp = 7200;
    bFail.shield = 288;
    sFail.turret.heat = 40;
    sFail.turret.fireCooldown = 0;
    bFail.telegraphKind = 'heat_flare';
    bFail.telegraphTicksLeft = 1;
    bFail.telegraphTotalTicks = 54;

    const evsFail = stepSim(sFail, { aimX: 50, aimY: 200, holdFire: true });
    const flareFail = evsFail.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
    );
    expect(flareFail?.counterplayBreak).toBe(false);
    expect(bFail.hp).toBe(7200);
    expect(bFail.shield).toBe(288);
    expect(bFail.y).toBeGreaterThan(700);

    // D. Advancing siege near top HUD: pushback floor clamps strictly to 140 + safeRadius (Commit #89K clearance)
    const { state: sTop, boss: bTop } = setupBossPhaseState(20, 1, 59204, 1);
    bTop.y = 200;
    bTop.stopRange = 0;
    bTop.speed = ASHENCROWN_P1_EXHAUSTED_ADVANCE_SPEED_ROAD * ROAD_TO_WORLD_SCALE;
    bTop.hp = 7200;
    bTop.shield = 0;
    sTop.turret.shotsFired = 3;
    sTop.turret.heat = 40;
    sTop.turret.recoil = 0;
    sTop.turret.fireCooldown = 0;
    bTop.telegraphKind = 'heat_flare';
    bTop.telegraphTicksLeft = 1;
    bTop.telegraphTotalTicks = 54;

    stepSim(sTop, IDLE_INPUT);
    const minBossY = 140 + bTop.radius;
    expect(bTop.y).toBeCloseTo(minBossY + bTop.speed / TICK_RATE, 4);

    // E. Vent-deflect shattering Ashencrown P1's shield invokes callbacks.onBossShieldBroken once with boss
    const { state: sHook, boss: bHook } = setupBossPhaseState(20, 1, 59205, 1);
    bHook.y = 320;
    bHook.hp = 7200;
    bHook.shield = 288;
    bHook.stopRange = 400 * ROAD_TO_WORLD_SCALE;
    sHook.turret.shotsFired = 3;
    sHook.turret.heat = 40;
    sHook.turret.recoil = 0;
    sHook.turret.fireCooldown = 0;
    bHook.telegraphKind = 'heat_flare';
    bHook.telegraphTicksLeft = 1;
    bHook.telegraphTotalTicks = 54;
    const onBossShieldBroken = vi.fn();
    const hookEvents: SimEvent[] = [];
    stepTidebringerAbilities(sHook, hookEvents, {
      applyTurretHeatFlare: vi.fn(),
      applyRangedBarrageDamage: vi.fn(),
      onBossShieldBroken,
      summonHelpers: {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      },
    });
    expect(bHook.shield).toBe(0);
    expect(bHook.hp).toBe(7200 - (expectedBackfire - 288));
    expect(onBossShieldBroken).toHaveBeenCalledTimes(1);
    expect(onBossShieldBroken).toHaveBeenCalledWith(sHook, bHook, hookEvents);
    const hookFlareEv = hookEvents.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
    );
    expect(hookFlareEv?.counterplayBreak).toBe(true);

    // Negative control: partial shield drain (shield stays > 0) does NOT invoke onBossShieldBroken
    bHook.shield = expectedBackfire + 100;
    bHook.telegraphKind = 'heat_flare';
    bHook.telegraphTicksLeft = 1;
    bHook.telegraphTotalTicks = 54;
    onBossShieldBroken.mockClear();
    stepTidebringerAbilities(sHook, [], {
      applyTurretHeatFlare: vi.fn(),
      applyRangedBarrageDamage: vi.fn(),
      onBossShieldBroken,
      summonHelpers: {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      },
    });
    expect(bHook.shield).toBe(100);
    expect(onBossShieldBroken).not.toHaveBeenCalled();

    // F. 48u siege pushback relocates a trailing non-Boss unit cleanly with zero core overlap
    const { state: sRecoil, boss: bRecoil } = setupBossPhaseState(20, 1, 59206, 1);
    bRecoil.x = TURRET_X;
    bRecoil.y = 700;
    bRecoil.stopRange = 0;
    bRecoil.speed = ASHENCROWN_P1_EXHAUSTED_ADVANCE_SPEED_ROAD * ROAD_TO_WORLD_SCALE;
    bRecoil.hp = 7200;
    bRecoil.shield = 0;
    const trailingSpec = makeDataAsherSpec('fissure-husk', 1);
    const trailingInitY = 700 - (bRecoil.radius + trailingSpec.radius + 4);
    const trailing = spawnAsherFromSpec(sRecoil, trailingSpec, TURRET_X, [], trailingInitY);
    trailing.x = TURRET_X;
    trailing.y = trailingInitY;
    trailing.speed = 0;
    trailing.vy = 0;
    expect(Math.hypot(trailing.x - bRecoil.x, trailing.y - bRecoil.y)).toBeGreaterThanOrEqual(
      bRecoil.radius + trailing.radius,
    );
    expect(Math.abs(700 - expectedPushPx - trailing.y)).toBeLessThan(
      bRecoil.radius + trailing.radius,
    );
    sRecoil.turret.shotsFired = 3;
    sRecoil.turret.heat = 40;
    sRecoil.turret.recoil = 0;
    sRecoil.turret.fireCooldown = 0;
    bRecoil.telegraphKind = 'heat_flare';
    bRecoil.telegraphTicksLeft = 1;
    bRecoil.telegraphTotalTicks = 54;

    stepSim(sRecoil, IDLE_INPUT);
    expect(bRecoil.y).toBeCloseTo(700 - expectedPushPx + bRecoil.speed / TICK_RATE, 4);
    const recoilSeparation = Math.hypot(trailing.x - bRecoil.x, trailing.y - bRecoil.y);
    expect(
      trailing.x !== TURRET_X || trailing.y !== trailingInitY,
      '48u heat_flare siege pushback must relocate trailing non-Boss unit out of Boss recoil path',
    ).toBe(true);
    expect(
      recoilSeparation,
      '48u heat_flare siege pushback must clear trailing non-Boss unit to >= 0.95*(r1+r2) (zero core overlap)',
    ).toBeGreaterThanOrEqual((bRecoil.radius + trailing.radius) * 0.95);
  });

  it('4. applies Law 2/3 player-killed summoned escort resonance backlash (shield->HP, phase-gated, zero breach/P1/T15 bleed)', () => {
    // A. T20 P2 summoned #9 ash-warder commander killed by player: 12% of 7200 = 864 drains 720 shield + 144 HP, fires onBossShieldBroken
    const { state: s2, boss: b2 } = setupBossPhaseState(20, 2, 59301, 5000);
    b2.hp = 4752;
    b2.shield = 720;
    const escortId = s2.nextEntityId++;
    let shieldBreakCallbacks = 0;
    const fakeEvents = [makeEscortKillEvent(s2.tick, escortId, 'ash-warder')];
    notifySummonedEscortKilled(
      s2,
      { id: escortId, kind: 'ash-warder', isBoss: false, summonerBossId: b2.id },
      fakeEvents,
      () => {
        shieldBreakCallbacks += 1;
      },
    );
    const expectedP2Backlash = Math.round(7200 * ASHENCROWN_P2_ESCORT_KILL_BACKFIRE_RATIO); // 864
    expect(b2.shield).toBe(0);
    expect(b2.hp).toBe(4752 - (expectedP2Backlash - 720)); // 4608
    expect(shieldBreakCallbacks).toBe(1);

    // A2. T20 P2 paired fissure-husk splitter killed by player: 5% of 7200 = 360 swarm backlash
    const swarmEscortId = s2.nextEntityId++;
    const swarmKillEvs = [makeEscortKillEvent(s2.tick, swarmEscortId, 'fissure-husk')];
    const hpBeforeSwarmKill = b2.hp;
    notifySummonedEscortKilled(
      s2,
      { id: swarmEscortId, kind: 'fissure-husk', isBoss: false, summonerBossId: b2.id },
      swarmKillEvs,
    );
    const expectedP2SwarmBacklash = Math.round(
      7200 * ASHENCROWN_P2_SWARM_ESCORT_KILL_BACKFIRE_RATIO,
    ); // 360
    expect(b2.hp).toBe(hpBeforeSwarmKill - expectedP2SwarmBacklash);

    // Phase-gate floor protection in P2: clamps strictly at ceil(7200*0.33)+1 = 2377
    const p3Floor = Math.ceil(7200 * 0.33) + 1;
    b2.hp = p3Floor + 50;
    b2.shield = 0;
    notifySummonedEscortKilled(
      s2,
      { id: escortId, isBoss: false, summonerBossId: b2.id },
      fakeEvents,
    );
    expect(b2.hp).toBe(p3Floor);

    // Negative control: wall breach / non-player death (empty events) deals 0 backlash
    b2.hp = 4000;
    b2.shield = 200;
    notifySummonedEscortKilled(s2, { id: escortId, isBoss: false, summonerBossId: b2.id }, []);
    expect(b2.hp).toBe(4000);
    expect(b2.shield).toBe(200);

    // B. T20 P3 summoned flare-skitter killed by player: 7% of 7200 = 504, clamped strictly >= 1 HP
    const { state: s3, boss: b3 } = setupBossPhaseState(20, 3, 59302, 5000);
    b3.hp = 2376;
    b3.shield = 0;
    const skitterId = s3.nextEntityId++;
    const skitterKillEvs = [makeEscortKillEvent(s3.tick, skitterId, 'flare-skitter')];
    notifySummonedEscortKilled(
      s3,
      { id: skitterId, isBoss: false, summonerBossId: b3.id },
      skitterKillEvs,
    );
    const expectedP3Backlash = Math.round(7200 * ASHENCROWN_P3_ESCORT_KILL_BACKFIRE_RATIO); // 504
    expect(b3.hp).toBe(2376 - expectedP3Backlash);
    b3.hp = 120;
    notifySummonedEscortKilled(
      s3,
      { id: skitterId, isBoss: false, summonerBossId: b3.id },
      skitterKillEvs,
    );
    expect(b3.hp).toBe(1);

    // C. Negative controls: T20 P1 ember-spitter & T15 Breachfang P2 flare-skitter trigger 0 backlash
    const { state: s1, boss: b1 } = setupBossPhaseState(20, 1, 59303, 5000);
    b1.hp = 7200;
    b1.shield = 288;
    const p1EscortId = s1.nextEntityId++;
    notifySummonedEscortKilled(
      s1,
      { id: p1EscortId, isBoss: false, summonerBossId: b1.id },
      [makeEscortKillEvent(s1.tick, p1EscortId, 'ember-spitter')],
    );
    expect(b1.hp).toBe(7200);
    expect(b1.shield).toBe(288);

    const { state: s15, boss: b15 } = setupBossPhaseState(15, 2, 59304, 5000);
    b15.hp = 1365;
    b15.shield = 105;
    const t15EscortId = s15.nextEntityId++;
    notifySummonedEscortKilled(
      s15,
      { id: t15EscortId, isBoss: false, summonerBossId: b15.id },
      [makeEscortKillEvent(s15.tick, t15EscortId, 'flare-skitter')],
    );
    expect(b15.hp).toBe(1365);
    expect(b15.shield).toBe(105);

    // D. Breaking P2 shield via escort backlash DURING an active ranged_barrage telegraph restores
    //    phase defense stats (hardness: 0.38, shieldDamageReduction: 0.24), clears barrageCoreExposure*Delta,
    //    and invokes onBossShieldBroken
    const { state: sBarrage, boss: bBarrage } = setupBossPhaseState(20, 2, 59305, 1);
    bBarrage.y = 400;
    bBarrage.hp = 4752;
    bBarrage.shield = 720;
    bBarrage.pressureCooldownTicks = 1;
    stepSim(sBarrage, IDLE_INPUT);
    expect(bBarrage.telegraphKind).toBe('ranged_barrage');
    expect(bBarrage.hardness).toBeCloseTo(BARRAGE_CORE_EXPOSED_HARDNESS, 6);
    expect(bBarrage.shieldDamageReduction).toBeCloseTo(BARRAGE_CORE_EXPOSED_SHIELD_DR, 6);
    expect(bBarrage.barrageCoreExposureHardnessDelta).toBeCloseTo(
      0.38 - BARRAGE_CORE_EXPOSED_HARDNESS,
      6,
    );
    expect(bBarrage.barrageCoreExposureShieldDrDelta).toBeCloseTo(
      0.24 - BARRAGE_CORE_EXPOSED_SHIELD_DR,
      6,
    );

    const barrageShieldBreakCb = vi.fn();
    const barrageEscortId = sBarrage.nextEntityId++;
    const barrageKillEvs = [makeEscortKillEvent(sBarrage.tick, barrageEscortId, 'ash-warder')];
    notifySummonedEscortKilled(
      sBarrage,
      { id: barrageEscortId, kind: 'ash-warder', isBoss: false, summonerBossId: bBarrage.id },
      barrageKillEvs,
      barrageShieldBreakCb,
    );
    expect(bBarrage.shield).toBe(0);
    expect(bBarrage.hp).toBe(4752 - (expectedP2Backlash - 720));
    expect(bBarrage.hardness).toBeCloseTo(0.38, 6);
    expect(bBarrage.shieldDamageReduction).toBeCloseTo(0.24, 6);
    expect(bBarrage.barrageCoreExposureHardnessDelta).toBeUndefined();
    expect(bBarrage.barrageCoreExposureShieldDrDelta).toBeUndefined();
    expect(barrageShieldBreakCb).toHaveBeenCalledTimes(1);
    expect(barrageShieldBreakCb).toHaveBeenCalledWith(sBarrage, bBarrage, barrageKillEvs);

    // E. Negative guards: phaseTransitionTicks > 0 and isBossEntering deal 0 backlash
    const guardCb = vi.fn();
    b2.hp = 4000;
    b2.shield = 200;
    b2.phaseTransitionTicks = 10;
    const ptEscortId = s2.nextEntityId++;
    notifySummonedEscortKilled(
      s2,
      { id: ptEscortId, kind: 'ash-warder', isBoss: false, summonerBossId: b2.id },
      [makeEscortKillEvent(s2.tick, ptEscortId, 'ash-warder')],
      guardCb,
    );
    expect(b2.hp).toBe(4000);
    expect(b2.shield).toBe(200);
    expect(guardCb).not.toHaveBeenCalled();

    b2.phaseTransitionTicks = 0;
    b2.entranceComplete = false;
    b2.y = 50;
    expect(isBossEntering(b2)).toBe(true);
    const enteringEscortId = s2.nextEntityId++;
    notifySummonedEscortKilled(
      s2,
      { id: enteringEscortId, kind: 'ash-warder', isBoss: false, summonerBossId: b2.id },
      [makeEscortKillEvent(s2.tick, enteringEscortId, 'ash-warder')],
      guardCb,
    );
    expect(b2.hp).toBe(4000);
    expect(b2.shield).toBe(200);
    expect(guardCb).not.toHaveBeenCalled();
  });

  it('5. applies Law 3 lunge_surge charge-interrupt shield (60%) and bare-core HP (14%, floor>=1) backfire without conflicting with #90A R4 Breachfang P3 or T5 Ironspine P3', () => {
    // A. Shielded T20 P3 lunge_surge interrupt -> 60% of 864 = 518 shield backfire (420 * 0.78 = 327.6 -> 536.4 > 518 left!), 0 heat cool
    const { state: sSh, boss: bSh } = setupBossPhaseState(20, 3, 59401, 420);
    bSh.hp = 2376;
    bSh.shield = 864;
    bSh.maxShield = 864;
    bSh.y = 500;
    bSh.pressureCooldownTicks = 1;
    sSh.turret.heat = 40;
    stepSim(sSh, IDLE_INPUT);
    expect(bSh.telegraphKind).toBe('lunge_surge');
    const shieldAfterTeleStart = bSh.shield;
    let shIntrEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 15 && !shIntrEv; t += 1) {
      const evs = stepSim(sSh, { aimX: bSh.x, aimY: bSh.y, holdFire: t === 0 });
      shIntrEv ??= evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      );
    }
    expect(shIntrEv).toBeDefined();
    const expectedShieldBackfire = Math.round(
      864 * ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
    ); // 518
    expect(shIntrEv?.backfireShieldDamage).toBe(expectedShieldBackfire);
    expect(bSh.shield).toBeCloseTo(shieldAfterTeleStart - 420 * 0.78 - expectedShieldBackfire, 2);
    expect(sSh.turret.heat).toBeCloseTo(40, 5); // Zero Breachfang-style interrupt heat cooling

    // B. Bare-core T20 P3 lunge_surge interrupt -> 14% of 7200 = 1008 HP backfire, clamped >= 1
    const runBareCoreScenario = (seed: number): { hash: string; hpAfter: number; cb?: boolean } => {
      const { state, boss } = setupBossPhaseState(20, 3, seed, 450);
      boss.hp = 2000;
      boss.shield = 0;
      boss.y = 500;
      boss.pressureCooldownTicks = 1;
      stepSim(state, IDLE_INPUT);
      expect(boss.telegraphKind).toBe('lunge_surge');
      let intrEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 15 && !intrEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        intrEv ??= evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'charge_interrupt' &&
            e.phase === 'trigger',
        );
      }
      expect(intrEv).toBeDefined();
      const expectedCoreBackfire = Math.round(
        7200 * ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
      ); // 1008
      expect(boss.hp).toBeLessThanOrEqual(2000 - 324 - expectedCoreBackfire + 5);
      expect(boss.hp).toBeGreaterThanOrEqual(1);
      const h = hashSimState(state);
      const rt = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(rt)).toBe(h);
      return { hash: h, hpAfter: boss.hp, cb: intrEv?.counterplayBreak };
    };

    const runA = runBareCoreScenario(59402);
    const runB = runBareCoreScenario(59402);
    expect(runA.hash).toBe(runB.hash);
    expect(runA.hpAfter).toBe(runB.hpAfter);
    expect(runA.cb).toBe(true);

    // C. Harmonization with #90A R4 Breachfang P3: keeps its own 15% shield backfire & -7 heat cool (ZERO 60%/14% Ashencrown bleed!)
    const { state: s15, boss: b15 } = setupBossPhaseState(15, 3, 59403, 147);
    b15.hp = 630;
    b15.maxShield = 168;
    b15.shield = 200;
    b15.shieldDamageReduction = 0;
    b15.y = 500;
    b15.pressureCooldownTicks = 1;
    s15.turret.heat = 40;
    stepSim(s15, IDLE_INPUT);
    let t15IntrEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 15 && !t15IntrEv; t += 1) {
      const evs = stepSim(s15, { aimX: b15.x, aimY: b15.y, holdFire: t === 0 });
      t15IntrEv ??= evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      );
    }
    expect(t15IntrEv).toBeDefined();
    expect(t15IntrEv?.backfireShieldDamage).toBe(Math.round(168 * 0.15)); // 25 (NOT 60%!)
    expect(t15IntrEv?.counterplayBreak).toBe(true); // cooled -7 turret heat via #90A R4
    expect(s15.turret.heat).toBeCloseTo(33, 5);
    expect(b15.hp).toBe(630); // zero HP backfire

    // D. Unshielded T15 Breachfang P3 & T5 Ironspine P3 receive ZERO bare-core HP backfire
    const { state: s15Bare, boss: b15Bare } = setupBossPhaseState(15, 3, 59404, 220);
    b15Bare.hp = 630;
    b15Bare.shield = 0;
    b15Bare.y = 500;
    b15Bare.pressureCooldownTicks = 1;
    s15Bare.turret.heat = 0;
    stepSim(s15Bare, IDLE_INPUT);
    let t15BareIntr: BossAbilityEvent | undefined;
    for (let t = 0; t < 15 && !t15BareIntr; t += 1) {
      const evs = stepSim(s15Bare, { aimX: b15Bare.x, aimY: b15Bare.y, holdFire: t === 0 });
      t15BareIntr ??= evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      );
    }
    expect(t15BareIntr).toBeDefined();
    expect(t15BareIntr?.backfireShieldDamage).toBeUndefined();
    expect(t15BareIntr?.counterplayBreak).toBeUndefined();
    expect(b15Bare.hp).toBeCloseTo(630 - 220, 2); // direct hit only, zero 14% Ashencrown bare-core bleed!

    // E. P3 lunge_surge bare-core edge guards: minHpFloor=1 clamp, same-hit shield-break mutual exclusion,
    //    sub-0.5 dust omits counterplayBreak, and NaN prevShield / shield fail-closed
    const { state: sEdge, boss: bEdge } = setupBossPhaseState(20, 3, 59405, 100);
    const primeP3Lunge = (hp: number, shield: number): void => {
      bEdge.hp = hp;
      bEdge.shield = shield;
      bEdge.maxShield = 864;
      bEdge.telegraphKind = 'lunge_surge';
      bEdge.telegraphTicksLeft = 40;
      bEdge.telegraphTotalTicks = 75;
      bEdge.telegraphDamageTaken = 0;
      bEdge.telegraphShieldDamageTaken = 0;
    };

    // E1. Low-HP bare-core clamp strictly at minHpFloor = 1 (hp = 400 -> 1)
    primeP3Lunge(400, 0);
    const evFloor: SimEvent[] = [];
    expect(maybeTriggerTidebringerChargeInterrupt(sEdge, bEdge, 0, 324, evFloor)).toBe(true);
    expect(bEdge.hp).toBe(1);
    const floorEv = evFloor[0] as BossAbilityEvent;
    expect(floorEv.counterplayBreak).toBe(true);
    expect(floorEv.value).toBe(Math.round(324 + 399));

    // E2. [FiveClassAudit_R66 Finding #3] Meaningful same-hit shield-break at full threshold (350 >= 324):
    //     prevShield=200 < targetShieldBackfire=518 spills proportionally ((518-200)/518 * 1008 = 619 HP),
    //     while prevShield >= 518 (600 -> 0) deals 0 bare-core HP backfire
    primeP3Lunge(2000, 0);
    const evSameHit: SimEvent[] = [];
    expect(maybeTriggerTidebringerChargeInterrupt(sEdge, bEdge, 200, 350, evSameHit)).toBe(true);
    const expectedSpill200 = Math.round(
      7200 * ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO * (1 - 200 / 518),
    ); // 619
    expect(bEdge.hp).toBe(2000 - expectedSpill200);
    expect((evSameHit[0] as BossAbilityEvent).backfireShieldDamage).toBeUndefined();
    expect((evSameHit[0] as BossAbilityEvent).counterplayBreak).toBe(true);

    primeP3Lunge(2000, 0);
    const evFullBreak: SimEvent[] = [];
    expect(maybeTriggerTidebringerChargeInterrupt(sEdge, bEdge, 600, 600, evFullBreak)).toBe(true);
    expect(bEdge.hp).toBe(2000);
    expect((evFullBreak[0] as BossAbilityEvent).backfireShieldDamage).toBeUndefined();
    expect((evFullBreak[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

    // E3. Sub-0.5 dust (hp = 1.4 -> 1) clamps to 1 and omits counterplayBreak (roundedBackfireHp === 0)
    primeP3Lunge(1.4, 0);
    const evDust: SimEvent[] = [];
    expect(maybeTriggerTidebringerChargeInterrupt(sEdge, bEdge, 0, 324, evDust)).toBe(true);
    expect(bEdge.hp).toBe(1);
    expect((evDust[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

    // E4. NaN prevShield and NaN asher.shield fail-closed (0 bare-core HP backfire)
    primeP3Lunge(2000, 0);
    const evNanPrev: SimEvent[] = [];
    expect(maybeTriggerTidebringerChargeInterrupt(sEdge, bEdge, Number.NaN, 324, evNanPrev)).toBe(
      true,
    );
    expect(bEdge.hp).toBe(2000);
    expect((evNanPrev[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

    primeP3Lunge(2000, Number.NaN);
    const evNanCur: SimEvent[] = [];
    expect(maybeTriggerTidebringerChargeInterrupt(sEdge, bEdge, 0, 324, evNanCur)).toBe(true);
    expect(bEdge.hp).toBe(2000);
    expect((evNanCur[0] as BossAbilityEvent).counterplayBreak).toBeUndefined();

    // F. 60% shield backfire shattering P3's shield invokes onBossShieldBroken AND triggers #17 salvage in stepSim
    primeP3Lunge(2000, 400);
    const p3ShieldBreakCb = vi.fn();
    const evDirectBreak: SimEvent[] = [];
    expect(
      maybeTriggerTidebringerChargeInterrupt(
        sEdge,
        bEdge,
        750,
        350,
        evDirectBreak,
        undefined,
        p3ShieldBreakCb,
      ),
    ).toBe(true);
    expect(bEdge.shield).toBe(0);
    expect((evDirectBreak[0] as BossAbilityEvent).backfireShieldDamage).toBe(400);
    expect(p3ShieldBreakCb).toHaveBeenCalledTimes(1);
    expect(p3ShieldBreakCb).toHaveBeenCalledWith(sEdge, bEdge, evDirectBreak);

    const { state: sSalv, boss: bSalv } = setupBossPhaseState(20, 3, 59406, 420);
    bSalv.hp = 2376;
    bSalv.maxShield = 864;
    bSalv.shield = 700; // 420 * 0.78 = 327.6 -> 372.4 remaining (> 0), 60% backfire (518) shatters 372.4 -> 0!
    bSalv.y = 500;
    bSalv.pressureCooldownTicks = 1;
    sSalv.hp = 150;
    sSalv.turret.heat = 0;
    sSalv.turret.overheated = false;
    sSalv.cardMods.salvageHullHealOnBreak = 3;
    sSalv.cardMods.salvagePulseRadius = 215;
    sSalv.cardMods.salvageNearbyShieldStripRatio = 0.62;
    const nearbyEscort = spawnAsherFromSpec(
      sSalv,
      makeDataAsherSpec('fissure-husk', 1),
      bSalv.x + 80,
      [],
      bSalv.y,
    );
    nearbyEscort.x = bSalv.x + 80;
    nearbyEscort.y = bSalv.y;
    nearbyEscort.maxShield = 100;
    nearbyEscort.shield = 100;
    nearbyEscort.speed = 0;
    nearbyEscort.vy = 0;
    stepSim(sSalv, IDLE_INPUT);
    expect(bSalv.telegraphKind).toBe('lunge_surge');
    let salvIntrEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 15 && !salvIntrEv; t += 1) {
      const evs = stepSim(sSalv, { aimX: bSalv.x, aimY: bSalv.y, holdFire: t === 0 });
      salvIntrEv ??= evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      );
    }
    expect(salvIntrEv).toBeDefined();
    expect(salvIntrEv?.backfireShieldDamage).toBe(372);
    expect(bSalv.shield).toBe(0);
    expect(sSalv.hp).toBe(153); // #17 hull heal (+3 HP) triggered by 60% shield backfire break
    expect(nearbyEscort.shield).toBeCloseTo(38, 1); // #17 62% nearby shield strip pulse
  });

  it('6. [R62-C5-1] entering T20 Ashencrown P2 on an empty road deploys #9 ash-warder commander on entry and surges twin Law-2-eligible fissure-husk splitters 1.0s later (+15% speed, 15% Law-2 / 32% non-stacking Bulwark DR, 12%/5% backlash, split ash-mite DR with 0 double backlash)', () => {
    const { state, boss } = setupBossPhaseState(20, 1, 62501, 15_000);
    boss.x = TURRET_X;
    boss.y = 320;
    boss.shield = 0;
    state.ashers = [boss];

    // Push into Phase 2 on an empty road -> bit-identical P2 entry spawns 1 #9 ash-warder commander immediately
    let enteredP2 = false;
    for (let t = 0; t < 15 && !enteredP2; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      enteredP2 = evs.some((e) => e.type === 'boss_phase_change' && e.toForm === 2);
    }
    expect(enteredP2).toBe(true);
    expect(boss.formIndex).toBe(2);

    const entryWarders = state.ashers.filter(
      (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id && a.kind === 'ash-warder',
    );
    expect(
      entryWarders.length,
      '[R62-C5-1] P2 entry preserves bit-identical #9 ash-warder commander deploy',
    ).toBe(1);
    const warder = entryWarders[0]!;
    expect(warder.bulwarkAura?.damageReduction).toBeCloseTo(0.32, 4);

    // Pause boss barrage, wait out transition stagger, and advance 1.0s (60 ticks) into the summon cycle
    boss.phaseTransitionTicks = 0;
    boss.pressureCooldownTicks = 9999;
    warder.speed = 0;
    warder.vy = 0;
    warder.x = TURRET_X - 180;
    warder.y = 260;
    for (let t = 0; t < ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS; t += 1) {
      stepSim(state, IDLE_INPUT);
    }

    const surgedHusks = state.ashers.filter(
      (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id && a.kind === 'fissure-husk',
    );
    expect(
      surgedHusks.length,
      '[R62-C5-1] 1.0s into P2 summon cycle must surge 2 Law-2-eligible fissure-husk splitters on empty road',
    ).toBe(ASHENCROWN_P2_SWARM_SURGE_COUNT);
    expect(
      boss.summonedInPhaseCount,
      '[R62-C5-1] twin fissure-husk surge must preserve summonedInPhaseCount === 1 immediately after tick 60',
    ).toBe(1);

    // Tick 61: NO double-trigger on the tick immediately following swarmSurgeTick
    stepSim(state, IDLE_INPUT);
    const husksAfterTick61 = state.ashers.filter(
      (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id && a.kind === 'fissure-husk',
    );
    expect(
      husksAfterTick61.length,
      '[R62-C5-1] tick 61 must NOT double-trigger twin fissure-husk surge',
    ).toBe(ASHENCROWN_P2_SWARM_SURGE_COUNT);
    expect(boss.summonedInPhaseCount).toBe(1);
    for (const husk of surgedHusks) {
      expect(
        husk.bulwarkAura,
        '[R62-C5-1] surged fissure-husk escorts must have bulwarkAura===undefined so Law 2 15% DR & warder 32% Bulwark apply',
      ).toBeUndefined();
    }

    // Isolate one fissure-husk away from ash-warder aura -> verify Law 2 +15% speed & exact 15% DR (85 dmg from 100)
    boss.summonCooldownTicks = 9999;
    const targetEscort = surgedHusks[0]!;
    targetEscort.x = TURRET_X + 150;
    targetEscort.y = 420;
    targetEscort.hp = 500;
    targetEscort.maxHp = 500;
    targetEscort.shield = 0;
    targetEscort.hardness = 0;
    targetEscort.vy = targetEscort.speed;

    const yBefore = targetEscort.y;
    stepSim(state, IDLE_INPUT);
    expect(
      targetEscort.y - yBefore,
      '[R62-C5-1] surged fissure-husk moves at 1.15x Law 2 speed',
    ).toBeCloseTo(targetEscort.speed * 1.15 * FIXED_DT, 4);

    targetEscort.speed = 0;
    targetEscort.vy = 0;
    state.turret.spec = makePrecisionTurret({ damage: 100 });
    state.turret.fireCooldown = 0;
    let escortHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !escortHit; t += 1) {
      const evs = stepSim(state, { aimX: targetEscort.x, aimY: targetEscort.y, holdFire: t === 0 });
      escortHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === targetEscort.id);
    }
    expect(escortHit).toBeDefined();
    expect(
      escortHit?.hpDamage,
      '[R62-C5-1] isolated fissure-husk MUST genuinely receive Law 2 15% DR (85 dmg from 100)',
    ).toBeCloseTo(85, 4);

    // Move #9 ash-warder within Bulwark aura range -> non-stacking max(32%, 15%) = 32% DR (68 dmg from 100)
    warder.x = targetEscort.x - 40;
    warder.y = targetEscort.y;
    state.turret.fireCooldown = 0;
    let auraHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !auraHit; t += 1) {
      const evs = stepSim(state, { aimX: targetEscort.x, aimY: targetEscort.y, holdFire: t === 0 });
      auraHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === targetEscort.id);
    }
    expect(
      auraHit?.hpDamage,
      '[R62-C5-1] fissure-husk inside #9 ash-warder aura receives non-stacking 32% Bulwark DR (68 dmg from 100)',
    ).toBeCloseTo(68, 4);

    // Kill the #9 ash-warder commander -> triggers 12% backlash (864 -> 720 shield + 144 HP)
    boss.hp = 4752;
    boss.shield = 720;
    warder.shield = 0;
    warder.hp = 40;
    state.turret.spec = makePrecisionTurret({ damage: 200 });
    state.turret.fireCooldown = 0;
    let warderKilled = false;
    for (let t = 0; t < 15 && !warderKilled; t += 1) {
      const evs = stepSim(state, { aimX: warder.x, aimY: warder.y, holdFire: t === 0 });
      warderKilled = evs.some((e) => e.type === 'kill' && e.targetId === warder.id);
    }
    expect(warderKilled).toBe(true);
    const expectedCommanderBacklash = Math.round(7200 * ASHENCROWN_P2_ESCORT_KILL_BACKFIRE_RATIO); // 864
    expect(boss.shield).toBe(0);
    expect(boss.hp).toBe(4752 - (expectedCommanderBacklash - 720));

    // Kill the surged fissure-husk -> triggers 5% swarm backlash (360 HP) AND spawns ash-mite offspring
    // whose bulwarkAura===undefined & receive Law 2 15% DR, and killing an offspring deals 0 extra boss backlash!
    const bossHpBeforeHuskKill = boss.hp;
    targetEscort.hp = 50;
    state.turret.spec = makePrecisionTurret({ damage: 200 });
    state.turret.fireCooldown = 0;
    let escortKilled = false;
    for (let t = 0; t < 15 && !escortKilled; t += 1) {
      const evs = stepSim(state, { aimX: targetEscort.x, aimY: targetEscort.y, holdFire: t === 0 });
      escortKilled = evs.some((e) => e.type === 'kill' && e.targetId === targetEscort.id);
    }
    expect(escortKilled).toBe(true);
    const expectedSwarmBacklash = Math.round(
      7200 * ASHENCROWN_P2_SWARM_ESCORT_KILL_BACKFIRE_RATIO,
    ); // 360
    expect(boss.hp).toBe(bossHpBeforeHuskKill - expectedSwarmBacklash);

    const mites = state.ashers.filter((a) => !a.isBoss && a.hp > 0 && a.kind === 'ash-mite');
    expect(mites.length).toBeGreaterThanOrEqual(2);
    const mite = mites[0]!;
    expect(mite.bulwarkAura).toBeUndefined();
    expect(mite.summonerBossId).toBeUndefined();
    mite.hp = 200;
    mite.maxHp = 200;
    mite.hardness = 0;
    mite.speed = 0;
    mite.vy = 0;
    state.turret.spec = makePrecisionTurret({ damage: 100 });
    state.turret.fireCooldown = 0;
    let miteHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !miteHit; t += 1) {
      const evs = stepSim(state, { aimX: mite.x, aimY: mite.y, holdFire: t === 0 });
      miteHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === mite.id);
    }
    expect(
      miteHit?.hpDamage,
      '[R62-C5-1] split ash-mite offspring also genuinely receives Law 2 15% DR (85 dmg from 100)',
    ).toBeCloseTo(85, 4);

    // Killing the split ash-mite MUST NOT double-trigger P2 escort-kill backlash on Ashencrown
    const bossHpBeforeMiteKill = boss.hp;
    mite.hp = 10;
    state.turret.fireCooldown = 0;
    let miteKilled = false;
    for (let t = 0; t < 15 && !miteKilled; t += 1) {
      const evs = stepSim(state, { aimX: mite.x, aimY: mite.y, holdFire: t === 0 });
      miteKilled = evs.some((e) => e.type === 'kill' && e.targetId === mite.id);
    }
    expect(miteKilled).toBe(true);
    expect(boss.hp).toBe(bossHpBeforeMiteKill);

    // [R62-C5-1] try/finally restores summonedInPhaseCount even if summonHelpers throws during surge
    const fullP2SummonTicks = Math.round(11.5 * TICK_RATE);
    const p2SwarmSurgeTick = fullP2SummonTicks - ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS;
    boss.summonedInPhaseCount = 2;
    boss.summonCooldownTicks = p2SwarmSurgeTick + 1;
    expect(() =>
      stepTidebringerAbilities(state, [], {
        applyTurretHeatFlare: vi.fn(),
        applyRangedBarrageDamage: vi.fn(),
        summonHelpers: {
          findBestLateralX: () => {
            throw new Error('simulated placement failure');
          },
          minClearanceToAshers: () => 50,
        },
      }),
    ).toThrow('simulated placement failure');
    expect(boss.summonedInPhaseCount).toBe(2);

    // [Commit #89L3 / R65-#4] 4th ash-warder at cap (4) arms its final 1.0s-later twin fissure-husk surge,
    // fires ONCE, and terminates cleanly with zero looping thereafter
    boss.summonedInPhaseCount = 3;
    boss.summonCooldownTicks = 1;
    boss.pressureCooldownTicks = 9999;
    const wardersBeforeCap = state.ashers.filter(
      (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id && a.kind === 'ash-warder',
    ).length;
    const husksBeforeCap = state.ashers.filter(
      (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id && a.kind === 'fissure-husk',
    ).length;

    stepSim(state, IDLE_INPUT);
    expect(boss.summonedInPhaseCount).toBe(4);
    expect(boss.summonCooldownTicks).toBe(ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS);
    expect(
      state.ashers.filter(
        (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id && a.kind === 'ash-warder',
      ).length,
    ).toBe(wardersBeforeCap + 1);

    for (let t = 0; t < ASHENCROWN_P2_SWARM_SURGE_DELAY_TICKS + 5; t += 1) {
      stepSim(state, IDLE_INPUT);
    }
    expect(boss.summonedInPhaseCount).toBe(4);
    expect(boss.summonCooldownTicks).toBe(0);
    expect(
      state.ashers.filter(
        (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id && a.kind === 'ash-warder',
      ).length,
    ).toBe(wardersBeforeCap + 1);
    expect(
      state.ashers.filter(
        (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id && a.kind === 'fissure-husk',
      ).length,
    ).toBe(husksBeforeCap + ASHENCROWN_P2_SWARM_SURGE_COUNT);

    // After the 4th surge finishes (summonCooldownTicks === 0), advancing another full cycle spawns ZERO extra units
    const spawnedCountAfterFinalSurge = state.tideState.spawnedCount;
    let extraSummonEvents = 0;
    for (let t = 0; t < fullP2SummonTicks; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'summon' && ev.targetId === boss.id) {
          extraSummonEvents += 1;
        }
      }
    }
    expect(boss.summonedInPhaseCount).toBe(4);
    expect(boss.summonCooldownTicks).toBe(0);
    expect(extraSummonEvents).toBe(0);
    expect(state.tideState.spawnedCount).toBe(spawnedCountAfterFinalSurge);
  });

  it('7. [R62-C2-1] T20 Ashencrown P3 uninterrupted clear-lane lunge_surge moves decisively (>= 38px, 14*3.0=42px) with twin-run determinism', () => {
    const runLunge = (seed: number): { displacement: number; hash: string } => {
      const { state, boss } = setupBossPhaseState(20, 3, seed, 1);
      boss.x = TURRET_X;
      boss.y = 400;
      boss.pressureCooldownTicks = 1;
      boss.meleeAttackCooldownTicks = 9999;

      // Step until lunge_surge triggers (1 tick cooldown + 75 ticks telegraph)
      let triggerTick = -1;
      let yAtTriggerStart = boss.y;
      for (let t = 0; t < 95 && triggerTick < 0; t += 1) {
        yAtTriggerStart = boss.y;
        const evs = stepSim(state, IDLE_INPUT);
        const trig = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
        );
        if (trig) {
          triggerTick = trig.tick;
        }
      }
      expect(triggerTick).toBeGreaterThan(0);
      expect(boss.vy).toBeCloseTo(14 * 3.0, 4);

      // Step remaining 59 ticks of the 60-tick (1.0s) surge
      for (let t = 0; t < 59; t += 1) {
        stepSim(state, IDLE_INPUT);
      }
      expect(boss.surgeTicksLeft).toBe(0);
      const displacement = boss.y - yAtTriggerStart;
      const hash = hashSimState(state);
      const rt = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(rt)).toBe(hash);
      return { displacement, hash };
    };

    const a = runLunge(62201);
    const b = runLunge(62201);
    expect(a.hash).toBe(b.hash);
    expect(
      a.displacement,
      '[R62-C2-1] Ashencrown P3 uninterrupted 1.0s lunge_surge must move decisively (>= 38px)',
    ).toBeGreaterThanOrEqual(38);
    expect(a.displacement).toBeCloseTo(42, 1);
  });

  it('8. [@tide-sys R46-2] caps Endless (tide > 20) chargeInterrupt thresholds at min(min(maxHp, 7200)*ratio, 400) while keeping T1..T20 exact', () => {
    // 8A. Pure SSOT parity: T1..T20 untouched, Endless T25..T100 anchored & capped <= 400
    expect(ENDLESS_CHARGE_INTERRUPT_HP_CAP).toBe(7200);
    expect(ENDLESS_CHARGE_INTERRUPT_DAMAGE_CAP).toBe(400);
    expect(computeTidebringerChargeInterruptThreshold(560, 0.06, true, 5)).toBe(34);
    expect(computeTidebringerChargeInterruptThreshold(2100, 0.07, true, 15)).toBe(147);
    expect(computeTidebringerChargeInterruptThreshold(7200, 0.03, true, 20)).toBe(216);
    expect(computeTidebringerChargeInterruptThreshold(7200, 0.045, true, 20)).toBe(324);

    // Endless T25 Ironspine P3 (8160 HP, 6% -> 432 capped to 400), T30 Veilcaster P3 (11865 HP, 4% -> 288),
    // T35 Breachfang P3 (16940 HP, 7% -> 504 capped to 400), T40 Ashencrown P2/P3 (23091 HP -> 216/324), T100 capped <= 400
    expect(computeTidebringerChargeInterruptThreshold(8160, 0.06, true, 25)).toBe(400);
    expect(computeTidebringerChargeInterruptThreshold(11865, 0.04, true, 30)).toBe(288);
    expect(computeTidebringerChargeInterruptThreshold(16940, 0.07, true, 35)).toBe(400);
    expect(computeTidebringerChargeInterruptThreshold(23091, 0.03, true, 40)).toBe(216);
    expect(computeTidebringerChargeInterruptThreshold(23091, 0.045, true, 40)).toBe(324);
    expect(computeTidebringerChargeInterruptThreshold(500_000, 0.07, true, 100)).toBe(400);
    // Non-finite inputs fail safely
    expect(computeTidebringerChargeInterruptThreshold(Number.NaN, Number.NaN, true, 35)).toBe(1);

    // 8B. Live Endless T35 Breachfang P3 (#90A thermal-duel lunge): 399 damage does NOT break, 400 breaks & vents -7 heat!
    const t35State = createSimState(46235, {
      totalTides: 35,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: () => ({
        tide: 35,
        name: 'R46-2-T35-Breachfang',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: makeWardenSpec(35),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [HIGHWAY_LANES[2]!],
          },
        ],
      }),
    });
    t35State.tide = 35;
    stepSim(t35State, IDLE_INPUT);
    const t35Boss = t35State.ashers.find((a) => a.isBoss)!;
    expect(t35Boss.tidebringerId).toBe('tidebringer-breachfang');
    expect(t35Boss.maxHp).toBe(16940);
    t35Boss.entranceComplete = true;
    t35Boss.phase1SummonTriggered = true;
    t35Boss.x = TURRET_X;
    t35Boss.y = 420;
    const bfDef = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
    transitionTidebringerPhase(t35State, t35Boss, bfDef, bfDef.phases[2]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    t35Boss.phaseTransitionTicks = 0;
    t35Boss.shield = 0; // Test pure damage-threshold break (unshielded)
    t35Boss.telegraphKind = 'lunge_surge';
    t35Boss.telegraphTicksLeft = 40;
    t35Boss.telegraphTotalTicks = 63;
    t35Boss.telegraphDamageTaken = 0;
    t35Boss.telegraphShieldDamageTaken = 0;
    t35State.turret.overheated = false;
    t35State.turret.heat = 60;

    // 399 dmg (< 400 cap) must NOT interrupt
    const evs399: SimEvent[] = [];
    expect(maybeTriggerTidebringerChargeInterrupt(t35State, t35Boss, 0, 399, evs399)).toBe(false);
    expect(evs399).toHaveLength(0);
    // +1 dmg (= 400 cap, well below un-capped 16940*0.07 = 1186!) MUST interrupt & vent -7 heat!
    const evs400: SimEvent[] = [];
    expect(maybeTriggerTidebringerChargeInterrupt(t35State, t35Boss, 0, 1, evs400)).toBe(true);
    expect(t35State.turret.heat).toBeCloseTo(53, 5);
    const ciEv = evs400.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
    );
    expect(ciEv?.counterplayBreak).toBe(true);

    // 8C. Live Endless T25 Ironspine P3 (8160 HP): 399 dmg fails, 400 dmg breaks (NOT 8160*0.06 = 490)
    const t25State = createSimState(46225, {
      totalTides: 25,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: () => ({
        tide: 25,
        name: 'R46-2-T25-Ironspine',
        isBossTide: true,
        intermissionTicks: 0,
        groups: [
          {
            spec: makeWardenSpec(25),
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [HIGHWAY_LANES[2]!],
          },
        ],
      }),
    });
    t25State.tide = 25;
    stepSim(t25State, IDLE_INPUT);
    const t25Boss = t25State.ashers.find((a) => a.isBoss)!;
    expect(t25Boss.tidebringerId).toBe('tidebringer-ironspine');
    expect(t25Boss.maxHp).toBe(8160);
    t25Boss.entranceComplete = true;
    t25Boss.phase1SummonTriggered = true;
    t25Boss.x = TURRET_X;
    t25Boss.y = 420;
    const ironDef = TIDEBRINGER_BY_ID['tidebringer-ironspine'];
    transitionTidebringerPhase(t25State, t25Boss, ironDef, ironDef.phases[2]!, [], {
      findBestLateralX: (baseX) => baseX,
      minClearanceToAshers: () => 50,
    });
    t25Boss.phaseTransitionTicks = 0;
    t25Boss.shield = 0;
    t25Boss.telegraphKind = 'lunge_surge';
    t25Boss.telegraphTicksLeft = 40;
    t25Boss.telegraphTotalTicks = 60;
    t25Boss.telegraphDamageTaken = 0;
    t25Boss.telegraphShieldDamageTaken = 0;
    expect(maybeTriggerTidebringerChargeInterrupt(t25State, t25Boss, 0, 399, [])).toBe(false);
    expect(maybeTriggerTidebringerChargeInterrupt(t25State, t25Boss, 0, 1, [])).toBe(true);
  });
});
