import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  applyUpgradeCard,
  createDefaultCardModifiers,
  createSimState,
  hashSimState,
  onMainHitAsherExpansion,
  stepSim,
  turretDefToCreateSimOptions,
  type AnyUpgradeCardDef,
  type Asher,
  type GuardrailBounceEvent,
  type HitEvent,
  type Projectile,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TideProvider,
  type TurretSpec,
} from '../src/sim/index.ts';

const FULL_CARD_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

function makeDormantTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice AJ Dormant ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [
      {
        startDelayTicks: 999_999,
        count: 1,
        spawnIntervalTicks: 999_999,
        spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
      },
    ],
  });
}

function createArenaState(
  seed: number,
  turretId: keyof typeof TURRET_BY_ID,
  specOverrides: Partial<TurretSpec> = {},
): SimState {
  const adapted = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!);
  const state = createSimState(seed, {
    ...adapted,
    turretSpec: {
      ...adapted.turretSpec,
      spreadRad: 0,
      heatSpreadRad: 0,
      critChance: 0,
      knockback: 0,
      coolRate: 0,
      ...specOverrides,
    },
    enableUpgrades: false,
    tideProvider: makeDormantTideProvider(),
    includeExpansionCards: true,
  });
  state.phase = 'combat';
  state.tide = 5;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 50_000;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'ash-dragger',
    name: overrides.name ?? 'SliceAJTarget',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? DEFENSE_LINE_Y - 360,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius: overrides.radius ?? 16,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 5,
    hitFlashMs: 0,
    kbResist: overrides.kbResist ?? 1,
    formIndex: overrides.formIndex ?? 0,
    isBoss: overrides.isBoss ?? false,
    ...(overrides.entranceComplete !== undefined
      ? { entranceComplete: overrides.entranceComplete }
      : {}),
    ...(overrides.tidebringerId !== undefined
      ? { tidebringerId: overrides.tidebringerId }
      : {}),
    ...(overrides.shieldDamageReduction !== undefined
      ? { shieldDamageReduction: overrides.shieldDamageReduction }
      : {}),
    ...(overrides.baseHardness !== undefined ? { baseHardness: overrides.baseHardness } : {}),
  };
  state.ashers.push(asher);
  return asher;
}

describe('Core Slice AJ: R76-3 (#47 mortar anchor bypass) & R76-4 (#28 bankshot cumulative pierce synergy)', () => {
  it('[R76-3] cinderlob swaying ±26px around isolated Tidebringer (r=42) or isolated ash-dragger triggers exact 0.80x same-spot penalty and 0 filaments, matching linear turrets', () => {
    const runIsolatedSway = (config: {
      readonly turretId: 'cinderlob' | 'ridgebreaker';
      readonly targetRadius: number;
      readonly isBoss: boolean;
      readonly swayPx: number;
      readonly volleys: number;
      readonly seed: number;
    }): {
      readonly hitDamages: number[];
      readonly filamentsSpawned: number;
      readonly lastPenalized: boolean;
      readonly lastVolleyId: number;
      readonly lastHitX: number;
      readonly lastHitY: number;
      readonly hash: string;
    } => {
      const state = createArenaState(config.seed, config.turretId, {
        damage: 100,
        heatPerShot: 0,
        burnDps: 0,
        burnDurationSec: 0,
      });
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
      const target = injectAsher(state, {
        x: TURRET_X,
        y: 420,
        radius: config.targetRadius,
        hp: 100_000,
        maxHp: 100_000,
        armor: 0,
        isBoss: config.isBoss,
        ...(config.isBoss ? { entranceComplete: true } : {}),
      });

      let fired = 0;
      let filamentsSpawned = 0;
      const hitDamages: number[] = [];

      for (let t = 0; t < 1800; t += 1) {
        const shouldFire = fired < config.volleys && state.turret.fireCooldown <= 0;
        const aimX = TURRET_X + (fired % 2 === 0 ? -config.swayPx : config.swayPx);
        const shotsBefore = state.turret.shotsFired;
        const evs = stepSim(state, {
          holdFire: shouldFire,
          aimX,
          aimY: target.y,
          throttleTier: 1,
        });
        if (state.turret.shotsFired > shotsBefore) {
          fired += 1;
        }
        for (const e of evs) {
          if (e.type === 'filament_spawn') filamentsSpawned += 1;
          // Exclude 11-dmg electric_filament pulse ticks so hitDamages tracks direct weapon impacts
          if (e.type === 'hit' && e.targetId === target.id && e.damage > 20) hitDamages.push(e.damage);
        }
        if (
          fired >= config.volleys &&
          state.projectiles.length === 0 &&
          (state.expansionMods?.filamentLastVolleyId ?? 0) >= config.volleys
        ) {
          break;
        }
      }

      return {
        hitDamages,
        filamentsSpawned,
        lastPenalized: state.expansionMods?.filamentLastVolleyPenalized === true,
        lastVolleyId: state.expansionMods?.filamentLastVolleyId ?? 0,
        lastHitX: state.expansionMods?.filamentLastHitX ?? 0,
        lastHitY: state.expansionMods?.filamentLastHitY ?? 0,
        hash: hashSimState(state),
      };
    };

    // 1. Isolated Tidebringer (r=42) with ±26px aim sway (52px > minDist=30px!)
    const bossMortarA = runIsolatedSway({
      turretId: 'cinderlob',
      targetRadius: 42,
      isBoss: true,
      swayPx: 26,
      volleys: 8,
      seed: 76301,
    });
    const bossMortarB = runIsolatedSway({
      turretId: 'cinderlob',
      targetRadius: 42,
      isBoss: true,
      swayPx: 26,
      volleys: 8,
      seed: 76301,
    });
    const bossLinear = runIsolatedSway({
      turretId: 'ridgebreaker',
      targetRadius: 42,
      isBoss: true,
      swayPx: 26,
      volleys: 8,
      seed: 76301,
    });

    expect(bossMortarA.hash, 'cinderlob isolated Boss twin-run determinism').toBe(bossMortarB.hash);
    expect(bossMortarA.lastVolleyId).toBe(8);
    expect(bossMortarA.hitDamages.length).toBe(8);
    expect(bossMortarA.filamentsSpawned, 'cinderlob ±26px sway on isolated Tidebringer must spawn 0 filaments').toBe(0);
    expect(bossMortarA.lastPenalized, 'cinderlob ±26px sway on isolated Tidebringer must set penalized=true').toBe(true);
    expect(bossMortarA.lastHitX).toBeCloseTo(TURRET_X, 1);
    expect(bossMortarA.lastHitY).toBeCloseTo(420, 1);
    expect(bossMortarA.hitDamages[0]).toBeCloseTo(100, 1);
    for (let i = 1; i < bossMortarA.hitDamages.length; i += 1) {
      expect(bossMortarA.hitDamages[i], `cinderlob Boss shot ${i + 1} must pay 0.80x same-spot penalty`).toBeCloseTo(80, 1);
    }
    // Exact parity with linear turret
    expect(bossLinear.filamentsSpawned).toBe(0);
    expect(bossLinear.lastPenalized).toBe(true);
    expect(bossLinear.hitDamages[0]).toBeCloseTo(100, 1);
    for (let i = 1; i < bossLinear.hitDamages.length; i += 1) {
      expect(bossLinear.hitDamages[i]).toBeCloseTo(80, 1);
    }

    // 2. Isolated ash-dragger (r=16) with ±26px aim sway (blastRadius=67 + 16 = 83px easily hits!)
    const draggerMortar = runIsolatedSway({
      turretId: 'cinderlob',
      targetRadius: 16,
      isBoss: false,
      swayPx: 26,
      volleys: 6,
      seed: 76302,
    });
    expect(draggerMortar.lastVolleyId).toBe(6);
    expect(draggerMortar.hitDamages.length).toBe(6);
    expect(draggerMortar.filamentsSpawned, 'cinderlob ±26px sway on isolated ash-dragger must spawn 0 filaments').toBe(0);
    expect(draggerMortar.lastPenalized).toBe(true);
    expect(draggerMortar.lastHitX).toBeCloseTo(TURRET_X, 1);
    expect(draggerMortar.hitDamages[0]).toBeCloseTo(100, 1);
    for (let i = 1; i < draggerMortar.hitDamages.length; i += 1) {
      expect(draggerMortar.hitDamages[i], `cinderlob dragger shot ${i + 1} must pay 0.80x`).toBeCloseTo(80, 1);
    }

    // 3. Direct onMainHitAsherExpansion call with isLinearOrBlade=false also anchors on preHit target center, NOT targetX/targetY
    const directState = createArenaState(76303, 'cinderlob');
    expect(applyUpgradeCard(directState, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    const directTarget = injectAsher(directState, { x: TURRET_X, y: 420, radius: 42, hp: 50_000 });
    const makeMortarProj = (id: number, volleyId: number, targetX: number): Projectile => ({
      id,
      weaponId: 'cinderlob',
      delivery: 'delayed_mortar',
      x: targetX,
      y: 420,
      prevX: targetX,
      prevY: 420,
      vx: 0,
      vy: 0,
      radius: 8,
      damage: 100,
      baseDamage: 100,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 30,
      volleyId,
      targetX,
      targetY: 420,
      blastRadius: 67,
    });
    const directEvents: SimEvent[] = [];
    onMainHitAsherExpansion(
      directState,
      directTarget,
      false,
      100,
      0,
      false,
      directEvents,
      { applyDamage: () => {} },
      0,
      false,
      false,
      false,
      false,
      makeMortarProj(9001, 1, TURRET_X - 26),
      directTarget.x,
      directTarget.y,
      100,
    );
    directState.tick += 20;
    onMainHitAsherExpansion(
      directState,
      directTarget,
      false,
      80,
      0,
      false,
      directEvents,
      { applyDamage: () => {} },
      0,
      false,
      false,
      false,
      false,
      makeMortarProj(9002, 2, TURRET_X + 26),
      directTarget.x,
      directTarget.y,
      80,
    );
    expect(directEvents.filter((e) => e.type === 'filament_spawn').length).toBe(0);
    expect(directState.expansionMods?.filamentLastVolleyPenalized).toBe(true);
    expect(directState.expansionMods?.filamentLastHitX).toBeCloseTo(TURRET_X, 1);
  });

  it('[R76-3] cinderlob genuine two-target alternating (both separated & overlapping-blast pairs) still weaves filaments at 1.00x, blocks Boss+escort ping-pong, skips empty misses & 0-dmg Boss phase-gate', () => {
    // 1. Overlapping-blast pair 60px apart (A at 240, B at 300; both inside 67+16=83px of either aim!)
    // Even though A.id < B.id, aiming at B on even volleys must anchor at epicenter B (300, 420), NOT A!
    const pairState = createArenaState(76311, 'cinderlob', {
      damage: 100,
      heatPerShot: 0,
      burnDps: 0,
      burnDurationSec: 0,
    });
    expect(applyUpgradeCard(pairState, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    const mobA = injectAsher(pairState, { x: 240, y: 420, radius: 16, hp: 100_000 });
    const mobB = injectAsher(pairState, { x: 300, y: 420, radius: 16, hp: 100_000 });

    let fired = 0;
    let filaments = 0;
    const hitA: number[] = [];
    const hitB: number[] = [];
    for (let t = 0; t < 1200; t += 1) {
      const shouldFire = fired < 6 && pairState.turret.fireCooldown <= 0;
      const aimMob = fired % 2 === 0 ? mobA : mobB;
      const shotsBefore = pairState.turret.shotsFired;
      const evs = stepSim(pairState, {
        holdFire: shouldFire,
        aimX: aimMob.x,
        aimY: aimMob.y,
        throttleTier: 1,
      });
      if (pairState.turret.shotsFired > shotsBefore) fired += 1;
      for (const e of evs) {
        if (e.type === 'filament_spawn') filaments += 1;
        // Filter out 11-dmg electric_filament pulse ticks to inspect direct mortar hits
        if (e.type === 'hit' && e.targetId === mobA.id && e.damage > 20) hitA.push(e.damage);
        if (e.type === 'hit' && e.targetId === mobB.id && e.damage > 20) hitB.push(e.damage);
      }
      if (fired >= 6 && pairState.projectiles.length === 0 && (pairState.expansionMods?.filamentLastVolleyId ?? 0) >= 6) {
        break;
      }
    }
    expect(pairState.expansionMods?.filamentLastVolleyId).toBe(6);
    expect(filaments, 'cinderlob alternating between two targets 60px apart must spawn 5 filaments').toBe(5);
    expect(pairState.expansionMods?.filamentLastVolleyPenalized).toBe(false);
    expect(hitA.length).toBe(6);
    expect(hitB.length).toBe(6);
    for (const d of [...hitA, ...hitB]) {
      expect(d, 'genuine alternating two-target mortar shots must deal full 100 dmg without false penalty').toBeCloseTo(100, 1);
    }

    // 2. Well-separated pair (140px apart, non-overlapping blasts) + empty ground miss does NOT disturb anchor
    const sepState = createArenaState(76312, 'cinderlob', {
      damage: 100,
      heatPerShot: 0,
      burnDps: 0,
      burnDurationSec: 0,
    });
    expect(applyUpgradeCard(sepState, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    const farLeft = injectAsher(sepState, { x: 180, y: 420, radius: 16, hp: 50_000 });
    const farRight = injectAsher(sepState, { x: 320, y: 420, radius: 16, hp: 50_000 });

    // Shot 1: hit farLeft; Shot 2: miss into empty ground at (250, 200); Shot 3: hit farRight
    const aimPlan = [
      { x: farLeft.x, y: farLeft.y },
      { x: 250, y: 200 },
      { x: farRight.x, y: farRight.y },
    ];
    let sepFired = 0;
    let sepFilaments = 0;
    let sawMissDetonation = false;
    for (let t = 0; t < 600; t += 1) {
      const shouldFire = sepFired < aimPlan.length && sepState.turret.fireCooldown <= 0;
      const aim = aimPlan[Math.min(sepFired, aimPlan.length - 1)]!;
      const shotsBefore = sepState.turret.shotsFired;
      const evs = stepSim(sepState, { holdFire: shouldFire, aimX: aim.x, aimY: aim.y, throttleTier: 3 });
      if (sepState.turret.shotsFired > shotsBefore) sepFired += 1;
      for (const e of evs) {
        if (e.type === 'filament_spawn') sepFilaments += 1;
        if (e.type === 'mortar_detonate' && e.hitCount === 0) sawMissDetonation = true;
      }
      if (sepFired >= aimPlan.length && sepState.projectiles.length === 0) break;
    }
    expect(sawMissDetonation).toBe(true);
    expect(sepFilaments, 'separated two-target mortar shots must spawn 1 filament despite intervening empty miss').toBe(1);
    expect(sepState.expansionMods?.filamentLastHitX).toBeCloseTo(farRight.x, 1);
    expect(sepState.expansionMods?.filamentLastHitY).toBeCloseTo(farRight.y, 1);

    // 2b. Stationary Boss (270, 420) + nearby escort (210, 420) while aiming strictly at Boss -> 0 filaments, 0.80x on V2+
    const bossEscortState = createArenaState(76314, 'cinderlob', {
      damage: 100,
      heatPerShot: 0,
      burnDps: 0,
      burnDurationSec: 0,
    });
    expect(applyUpgradeCard(bossEscortState, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    const escort = injectAsher(bossEscortState, { x: 210, y: 420, radius: 16, hp: 100_000 }); // lower ID!
    const boss = injectAsher(bossEscortState, {
      x: TURRET_X,
      y: 420,
      radius: 42,
      hp: 100_000,
      isBoss: true,
      entranceComplete: true,
    });
    let beFired = 0;
    let beFilaments = 0;
    const beBossHits: number[] = [];
    for (let t = 0; t < 600; t += 1) {
      const shouldFire = beFired < 4 && bossEscortState.turret.fireCooldown <= 0;
      const shotsBefore = bossEscortState.turret.shotsFired;
      const evs = stepSim(bossEscortState, { holdFire: shouldFire, aimX: boss.x, aimY: boss.y, throttleTier: 1 });
      if (bossEscortState.turret.shotsFired > shotsBefore) beFired += 1;
      for (const e of evs) {
        if (e.type === 'filament_spawn') beFilaments += 1;
        if (e.type === 'hit' && e.targetId === boss.id && e.damage > 20) beBossHits.push(e.damage);
      }
      if (beFired >= 4 && bossEscortState.projectiles.length === 0) break;
    }
    expect(escort.hp).toBeLessThan(100_000);
    expect(beFilaments, 'aiming steadily at Boss with nearby escort must spawn 0 filaments').toBe(0);
    expect(bossEscortState.expansionMods?.filamentLastVolleyPenalized).toBe(true);
    expect(bossEscortState.expansionMods?.filamentLastHitX).toBeCloseTo(boss.x, 1);
    expect(beBossHits[0]).toBeCloseTo(100, 1);
    expect(beBossHits[1]).toBeCloseTo(80, 1);

    // 3. Real unmodified cinderlob spread (spreadDeg=1.6, heatSpreadDeg=5.5) swaying ±26px on isolated Boss STILL pays 0.80x with 0 filaments
    //    AND mid-flight JSON round-trip right before detonation matches bit-for-bit
    const runRealSpreadMortarBoss = (splitTick: number): {
      readonly filaments: number;
      readonly penalized: boolean;
      readonly v2Damages: number[];
      readonly hash: string;
    } => {
      const adapted = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
      let s = createSimState(76313, {
        ...adapted,
        turretSpec: {
          ...adapted.turretSpec,
          damage: 100,
          critChance: 0,
          knockback: 0,
          burnDps: 0,
          burnDurationSec: 0,
          heatPerShot: 0,
          coolRate: 0,
        },
        enableUpgrades: false,
        tideProvider: makeDormantTideProvider(),
        includeExpansionCards: true,
      });
      s.phase = 'combat';
      s.tide = 5;
      s.tideState.intermissionTicksLeft = 0;
      s.tideState.totalToSpawn = 999;
      s.turret.heat = s.turret.spec.maxHeat * 0.65; // high heat -> active heatSpreadDeg!
      expect(applyUpgradeCard(s, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
      const boss = injectAsher(s, {
        x: TURRET_X,
        y: 420,
        radius: 42,
        hp: 100_000,
        isBoss: true,
        entranceComplete: true,
      });

      let vFired = 0;
      let spreadFilaments = 0;
      const v2Damages: number[] = [];
      for (let t = 0; t < 300; t += 1) {
        if (t === splitTick) {
          s = JSON.parse(JSON.stringify(s)) as SimState;
        }
        const shouldFire = vFired < 2 && s.turret.fireCooldown <= 0;
        const aimX = TURRET_X + (vFired === 0 ? -26 : 26);
        const shotsBefore = s.turret.shotsFired;
        const evs = stepSim(s, { holdFire: shouldFire, aimX, aimY: boss.y, throttleTier: 1 });
        if (s.turret.shotsFired > shotsBefore) vFired += 1;
        for (const e of evs) {
          if (e.type === 'filament_spawn') spreadFilaments += 1;
          if (e.type === 'hit' && e.targetId === boss.id && vFired === 2 && e.damage > 20) {
            v2Damages.push(e.damage);
          }
        }
        if (vFired >= 2 && s.projectiles.length === 0) break;
      }
      return {
        filaments: spreadFilaments,
        penalized: s.expansionMods?.filamentLastVolleyPenalized === true,
        v2Damages,
        hash: hashSimState(s),
      };
    };

    const spreadDirect = runRealSpreadMortarBoss(-1);
    const spreadRoundTrip = runRealSpreadMortarBoss(65);
    expect(spreadRoundTrip.hash, 'cinderlob real-spread+#47 mid-flight JSON round-trip determinism').toBe(spreadDirect.hash);
    expect(spreadDirect.filaments, 'cinderlob real-spread ±26px sway on isolated Boss must spawn 0 filaments').toBe(0);
    expect(spreadDirect.penalized).toBe(true);
    expect(spreadDirect.v2Damages.length).toBe(1);
    expect(spreadDirect.v2Damages[0]).toBeCloseTo(80, 1);

    // 4. Boss phase-gate 0-damage clamped mortar hit must NOT record a #47 filament anchor or spawn a filament
    const gateState = createArenaState(76315, 'cinderlob', {
      damage: 100,
      heatPerShot: 0,
      burnDps: 0,
      burnDurationSec: 0,
    });
    expect(applyUpgradeCard(gateState, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    // Prime previous anchor at (180, 420) so hitting Boss at (270, 420) (90px away) WOULD spawn a filament if not guarded
    gateState.expansionMods!.filamentLastHitX = 180;
    gateState.expansionMods!.filamentLastHitY = 420;
    gateState.expansionMods!.filamentLastHitTick = gateState.tick;
    gateState.expansionMods!.filamentLastVolleyId = 1;
    gateState.turret.shotsFired = 1;
    // Tidebringer Ironspine at exact Phase-1->2 threshold (65% maxHp, formIndex=1) -> hit clamps to 0 applied damage!
    const gatedBoss = injectAsher(gateState, {
      x: TURRET_X,
      y: 420,
      radius: 42,
      hp: 650,
      maxHp: 1_000,
      shield: 0,
      isBoss: true,
      formIndex: 1,
      tidebringerId: 'tidebringer-ironspine',
      entranceComplete: true,
    });
    let gateFilaments = 0;
    for (let t = 0; t < 45; t += 1) {
      const evs = stepSim(gateState, { holdFire: t === 0, aimX: gatedBoss.x, aimY: gatedBoss.y, throttleTier: 1 });
      gateFilaments += evs.filter((e) => e.type === 'filament_spawn').length;
    }
    expect(gateFilaments, '0-damage Boss phase-gate clamped mortar hit must NOT spawn a filament').toBe(0);
    expect(gateState.expansionMods?.filamentLastVolleyId, '0-damage Boss phase-gate clamped mortar hit must NOT advance filamentLastVolleyId').toBe(1);
  });

  it('[R76-4] #28 guardrail-bankshot + #29 skewer-rupture preserves cumulative pierce across wall-bounce (no 2nd 0.94x tax, ramps cleanly, applies Rupture + #45 one-shot contagion)', () => {
    // 1. Ridgebreaker: pierces E1 -> wall-bounces off right guardrail -> hits E2 -> pierces into E3
    const rbState = createArenaState(76401, 'ridgebreaker', {
      damage: 100,
      pierce: 4,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(rbState, 'ballistics-guardrail-bankshot', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(rbState, 'ballistics-skewer-rupture', FULL_CARD_POOL)).toBe(true);

    // 45-degree ray from (270, ty) to right guardrail (490, ty - 220):
    // pre-bounce E1 at (380, ty - 110); post-bounce ray goes (-1, -1) from (490, ty - 220) through (380, ty - 330) & (270, ty - 440)
    const ty = rbState.turret.y;
    const e1 = injectAsher(rbState, { x: 380, y: ty - 110, radius: 18, hp: 5_000 });
    const e2 = injectAsher(rbState, { x: 380, y: ty - 330, radius: 22, hp: 5_000 });
    const e3 = injectAsher(rbState, { x: 270, y: ty - 440, radius: 22, hp: 5_000 });

    const allEvs: SimEvent[] = [];
    let bouncedTotalPierced: number | undefined;
    let bouncedSegPierced: number | undefined;
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(rbState, {
        aimX: ROAD_RIGHT,
        aimY: ty - 220,
        holdFire: t === 0,
        throttleTier: 1,
      });
      allEvs.push(...evs);
      if (evs.some((e) => e.type === 'guardrail_bounce') && rbState.projectiles[0]) {
        bouncedSegPierced = rbState.projectiles[0]!.piercedCount;
        bouncedTotalPierced = rbState.projectiles[0]!.totalPiercedCount;
      }
    }

    expect(allEvs.filter((e): e is GuardrailBounceEvent => e.type === 'guardrail_bounce').length).toBe(1);
    expect(bouncedSegPierced, 'per-segment piercedCount still resets to 0 on guardrail bounce').toBe(0);
    expect(bouncedTotalPierced, 'cumulative totalPiercedCount must preserve pre-bounce pierce=1').toBe(1);

    const hitE1 = allEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === e1.id)!;
    const hitE2 = allEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === e2.id)!;
    const hitE3 = allEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === e3.id)!;
    expect(hitE1).toBeDefined();
    expect(hitE2).toBeDefined();
    expect(hitE3).toBeDefined();

    // E1: true 1st hit -> 0.94x skewer first-hit tax * 0.72x unbanked = 67.68, NO rupture
    expect(hitE1.damage).toBeCloseTo(100 * 0.94 * 0.72, 2);
    expect(e1.ruptureMarkTicksLeft ?? 0).toBe(0);

    // E2: post-bounce 2nd cumulative hit -> NO 0.94x tax! Gets 1.18x * 1.01x = 119.18 AND Rupture (+18%, 240t)!
    expect(hitE2.damage).toBeCloseTo(100 * 1.18 * 1.01, 2);
    expect(e2.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(180);
    expect(e2.ruptureBonusRatio).toBeCloseTo(0.18, 4);

    // E3: post-bounce 3rd cumulative hit -> Gets 1.36x * 1.01x = 137.36 AND Rupture!
    expect(hitE3.damage).toBeCloseTo(100 * (1 + 2 * 0.18) * 1.01, 2);
    expect(e3.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(180);

    // 2. Ashlance: native pierceDamageRamp (0.21) still resets per-segment on wall-bounce while #29 skewer keeps cumulative ramp
    const lanceState = createArenaState(76402, 'ashlance', {
      damage: 100,
      pierce: 4,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(lanceState, 'ballistics-guardrail-bankshot', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(lanceState, 'ballistics-skewer-rupture', FULL_CARD_POOL)).toBe(true);
    const lTy = lanceState.turret.y;
    const l1 = injectAsher(lanceState, { x: 380, y: lTy - 110, radius: 18, hp: 5_000 });
    const l2 = injectAsher(lanceState, { x: 380, y: lTy - 330, radius: 22, hp: 5_000 });
    const l3 = injectAsher(lanceState, { x: 270, y: lTy - 440, radius: 22, hp: 5_000 });
    const lEvs: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      lEvs.push(...stepSim(lanceState, { aimX: ROAD_RIGHT, aimY: lTy - 220, holdFire: t === 0, throttleTier: 1 }));
    }
    const lHit1 = lEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === l1.id)!;
    const lHit2 = lEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === l2.id)!;
    const lHit3 = lEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === l3.id)!;
    expect(lHit1.damage).toBeCloseTo(100 * 0.94 * 0.72, 2);
    // l2: nativeCappedN = 0 (segment reset), skewer cumulative = 1 (+0.18) -> 1.18 * 1.01
    expect(lHit2.damage).toBeCloseTo(100 * 1.18 * 1.01, 2);
    expect(l2.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(180);
    // l3: nativeCappedN = 1 (+0.21), skewer cumulative = 2 (+0.36) -> (1 + 0.21 + 0.36) * 1.01 = 1.57 * 1.01
    expect(lHit3.damage).toBeCloseTo(100 * (1 + 0.21 + 2 * 0.18) * 1.01, 2);
    expect(l3.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(180);

    // 3. R67-1 #45 one-shot kill contagion parity after wall-bounce: killing E2 in 1 shot spreads Rupture to neighbor
    const contState = createArenaState(76403, 'ridgebreaker', {
      damage: 100,
      pierce: 3,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(contState, 'ballistics-guardrail-bankshot', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(contState, 'ballistics-skewer-rupture', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(contState, 'ballistics-slag-contagion', FULL_CARD_POOL)).toBe(true);
    const cTy = contState.turret.y;
    injectAsher(contState, { x: 380, y: cTy - 110, radius: 18, hp: 5_000 });
    const fragileE2 = injectAsher(contState, { x: 380, y: cTy - 330, radius: 22, hp: 10, maxHp: 10 });
    const neighbor = injectAsher(contState, { x: 380 + 35, y: cTy - 330, radius: 16, hp: 5_000 });
    let sawContagion = false;
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(contState, { aimX: ROAD_RIGHT, aimY: cTy - 220, holdFire: t === 0, throttleTier: 1 });
      if (evs.some((e) => e.type === 'slag_contagion')) sawContagion = true;
    }
    expect(fragileE2.hp).toBe(0);
    expect(sawContagion, 'one-shot kill of post-bounce pierced E2 must trigger #45 slag_contagion via Rupture').toBe(true);
    expect(neighbor.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(0);
  });

  it('[R76-4] #28 guardrail-bankshot + #31 casing-bypass preserves 48% shield bypass & +25% heavy-armor shred across wall-bounce even at Tier 1 (low throttle)', () => {
    // 1. Shielded + armored E2 after pre-bounce pierce + wall-bounce at Tier 1 (isHighThrottleShot === false)
    const state = createArenaState(76411, 'ridgebreaker', {
      damage: 100,
      pierce: 3,
      heatPerShot: 0,
    });
    // Set base armor shred at 0.40 via state.cardMods.baseArmorShred
    state.cardMods.baseArmorShred = 0.4;
    expect(applyUpgradeCard(state, 'ballistics-guardrail-bankshot', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-casing-bypass', FULL_CARD_POOL)).toBe(true);

    const ty = state.turret.y;
    const e1 = injectAsher(state, { x: 380, y: ty - 110, radius: 18, hp: 5_000, armor: 0 });
    const shieldedArmoredE2 = injectAsher(state, {
      x: 380,
      y: ty - 330,
      radius: 22,
      hp: 5_000,
      maxHp: 5_000,
      shield: 500,
      maxShield: 500,
      armor: 100,
      archetype: 'armored',
    });

    const allEvs: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      allEvs.push(
        ...stepSim(state, {
          aimX: ROAD_RIGHT,
          aimY: ty - 220,
          holdFire: t === 0,
          throttleTier: 1, // Low throttle: #31 relies strictly on pierced >= 1!
        }),
      );
    }

    expect(allEvs.filter((e) => e.type === 'guardrail_bounce').length).toBe(1);
    const hitE1 = allEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === e1.id)!;
    const hitE2 = allEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === shieldedArmoredE2.id)!;
    expect(hitE1).toBeDefined();
    expect(hitE2).toBeDefined();

    // E1 is Tier 1 unpierced -> casing bypass inactive -> full unbanked 72 dmg (no 0.84x tax)
    expect(hitE1.damage).toBeCloseTo(100 * 0.72, 2);

    // E2 is post-bounce cumulative pierced=1 -> casing bypass ACTIVE!
    // Effective armorShred = 0.40 + 0.25 = 0.65 -> effectiveArmor = 100 * 0.35 = 35
    // armorMult = 50 / (50 + 35) = 50 / 85
    // afterArmor = 100 * 1.01 * (50 / 85) = 59.41176...
    // hpDamage (48% bypass) = afterArmor * 0.48 = 28.5176...
    // shieldDamage (52%) = afterArmor * 0.52 = 30.8941...
    const expectedAfterArmor =
      100 * 1.01 * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - 0.65)));
    expect(hitE2.bypassedShield, 'post-bounce pierced hit with #31 must bypass shield').toBe(true);
    expect(hitE2.hpDamage, 'post-bounce pierced hit with #31 must deal 48% shield-bypass HP damage').toBeCloseTo(
      expectedAfterArmor * 0.48,
      2,
    );
    expect(hitE2.shieldDamage).toBeCloseTo(expectedAfterArmor * 0.52, 2);
    expect(5_000 - shieldedArmoredE2.hp).toBeCloseTo(expectedAfterArmor * 0.48, 2);

    // 2. Symmetric stance check: unshielded low-hardness fodder E2 after pre-bounce pierce + wall-bounce at Tier 1 pays 0.84x unshielded tax
    const fodderState = createArenaState(76412, 'ridgebreaker', {
      damage: 100,
      pierce: 3,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(fodderState, 'ballistics-guardrail-bankshot', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(fodderState, 'ballistics-casing-bypass', FULL_CARD_POOL)).toBe(true);
    const fTy = fodderState.turret.y;
    injectAsher(fodderState, { x: 380, y: fTy - 110, radius: 18, hp: 5_000, armor: 0 });
    const fodderE2 = injectAsher(fodderState, { x: 380, y: fTy - 330, radius: 22, hp: 5_000, armor: 0, hardness: 0 });
    const fEvs: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      fEvs.push(...stepSim(fodderState, { aimX: ROAD_RIGHT, aimY: fTy - 220, holdFire: t === 0, throttleTier: 1 }));
    }
    const fHit2 = fEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === fodderE2.id)!;
    expect(fHit2.damage).toBeCloseTo(100 * 1.01 * 0.84, 2);
  });

  it('[R76-4] preserves zero-pre-bounce-hit behavior, non-wall-bounce parity, ashlance solo native ramp reset, and #05 ricochet exclusion', () => {
    // 1. Wall-bounce with 0 pre-bounce hits: totalPiercedCount stays undefined; 1st post-bounce hit pays #29 0.94x & does NOT activate #31 at Tier 1
    const zeroPreState = createArenaState(76421, 'ridgebreaker', {
      damage: 100,
      pierce: 2,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(zeroPreState, 'ballistics-guardrail-bankshot', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(zeroPreState, 'ballistics-skewer-rupture', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(zeroPreState, 'ballistics-casing-bypass', FULL_CARD_POOL)).toBe(true);

    const ty = zeroPreState.turret.y;
    const postOnly = injectAsher(zeroPreState, {
      x: 380,
      y: ty - 330,
      radius: 22,
      hp: 5_000,
      shield: 500,
      maxShield: 500,
      armor: 0,
    });
    let totalAfterCleanBounce: number | undefined = -1;
    const zeroPreEvs: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(zeroPreState, { aimX: ROAD_RIGHT, aimY: ty - 220, holdFire: t === 0, throttleTier: 1 });
      zeroPreEvs.push(...evs);
      if (evs.some((e) => e.type === 'guardrail_bounce') && zeroPreState.projectiles[0]) {
        totalAfterCleanBounce = zeroPreState.projectiles[0]!.totalPiercedCount;
      }
    }
    expect(totalAfterCleanBounce, 'clean wall-bounce with 0 pre-bounce hits leaves totalPiercedCount undefined').toBeUndefined();
    const postHit = zeroPreEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === postOnly.id)!;
    expect(postHit.damage).toBeCloseTo(100 * 0.94 * 1.01, 2);
    expect(postHit.hpDamage).toBe(0);
    expect(postHit.bypassedShield).toBeUndefined();
    expect(postOnly.ruptureMarkTicksLeft ?? 0).toBe(0);

    // 2. Non-wall-bounce straight pierce with #29 + #31 stays 100% unchanged and never sets totalPiercedCount
    const straightState = createArenaState(76422, 'ridgebreaker', {
      damage: 100,
      pierce: 2,
      heatPerShot: 0,
    });
    expect(applyUpgradeCard(straightState, 'ballistics-skewer-rupture', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(straightState, 'ballistics-casing-bypass', FULL_CARD_POOL)).toBe(true);
    const s1 = injectAsher(straightState, { x: TURRET_X, y: 650, radius: 18, hp: 5_000, shield: 500, maxShield: 500 });
    const s2 = injectAsher(straightState, { x: TURRET_X, y: 550, radius: 18, hp: 5_000, shield: 500, maxShield: 500 });
    const sEvs: SimEvent[] = [];
    let sawDefinedTotal = false;
    for (let t = 0; t < 40; t += 1) {
      sEvs.push(...stepSim(straightState, { aimX: TURRET_X, aimY: 400, holdFire: t === 0, throttleTier: 1 }));
      if (straightState.projectiles.some((p) => p.totalPiercedCount !== undefined)) {
        sawDefinedTotal = true;
      }
    }
    expect(sawDefinedTotal, 'non-wall-bounce projectile must never allocate/set totalPiercedCount').toBe(false);
    const sHit1 = sEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === s1.id)!;
    const sHit2 = sEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === s2.id)!;
    expect(sHit1.hpDamage).toBe(0);
    expect(s1.ruptureMarkTicksLeft ?? 0).toBe(0);
    expect(sHit2.bypassedShield).toBe(true);
    expect(sHit2.hpDamage).toBeCloseTo(100 * 1.18 * 0.48, 2);
    expect(s2.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(200);

    // 3. Ashlance + #28 solo (without #29/#31) still resets native pierceDamageRamp and HitEvent.piercedCount on wall-bounce
    const lanceSolo = createArenaState(76423, 'ashlance', { damage: 100, pierce: 4, heatPerShot: 0 });
    expect(applyUpgradeCard(lanceSolo, 'ballistics-guardrail-bankshot', FULL_CARD_POOL)).toBe(true);
    const lsTy = lanceSolo.turret.y;
    injectAsher(lanceSolo, { x: 380, y: lsTy - 110, radius: 18, hp: 5_000 });
    const lsE2 = injectAsher(lanceSolo, { x: 380, y: lsTy - 330, radius: 22, hp: 5_000 });
    const lsEvs: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      lsEvs.push(...stepSim(lanceSolo, { aimX: ROAD_RIGHT, aimY: lsTy - 220, holdFire: t === 0, throttleTier: 1 }));
    }
    const lsHit2 = lsEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === lsE2.id)!;
    expect(lsHit2.piercedCount).toBe(0);
    expect(lsHit2.damage).toBeCloseTo(100 * 1.01, 2);

    // 4. Inline #05 ricochet after pre-bounce pierce + #28 wall-bounce clears totalPiercedCount and excludes #29/#31
    const ricoState = createArenaState(76424, 'ridgebreaker', { damage: 100, pierce: 1, heatPerShot: 0 });
    expect(applyUpgradeCard(ricoState, 'ballistics-guardrail-bankshot', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(ricoState, 'ballistics-skewer-rupture', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(ricoState, 'ballistics-casing-bypass', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(ricoState, 'ballistics-ricochet-edge', FULL_CARD_POOL)).toBe(true);
    const rTy = ricoState.turret.y;
    injectAsher(ricoState, { x: 380, y: rTy - 110, radius: 18, hp: 5_000 });
    const postPierceLast = injectAsher(ricoState, { x: 380, y: rTy - 330, radius: 22, hp: 5_000 });
    const ricoTarget = injectAsher(ricoState, {
      x: 380 - 70,
      y: rTy - 330,
      radius: 18,
      hp: 5_000,
      shield: 500,
      maxShield: 500,
      armor: 0,
    });
    const rEvs: SimEvent[] = [];
    let sawRicochetWithTotal = false;
    for (let t = 0; t < 60; t += 1) {
      rEvs.push(...stepSim(ricoState, { aimX: ROAD_RIGHT, aimY: rTy - 220, holdFire: t === 0, throttleTier: 1 }));
      if (ricoState.projectiles.some((p) => p.isRicochetShot === true && p.totalPiercedCount !== undefined)) {
        sawRicochetWithTotal = true;
      }
    }
    expect(sawRicochetWithTotal, 'inline #05 ricochet must clear totalPiercedCount').toBe(false);
    const hitRico = rEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === ricoTarget.id)!;
    expect(hitRico).toBeDefined();
    expect(postPierceLast.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(0);
    expect(hitRico.bypassedShield, '#05 ricochet must stay excluded from #31 casing bypass').toBeUndefined();
    expect(hitRico.hpDamage).toBe(0);
    expect(ricoTarget.ruptureMarkTicksLeft ?? 0, '#05 ricochet must stay excluded from #29 rupture').toBe(0);
  });

  it('[R76-4] mid-flight JSON round-trip right after #28 wall-bounce, conditional hash sensitivity, and 98-key CardModifiers invariant', () => {
    expect(Object.keys(createDefaultCardModifiers()).length).toBe(98);

    // 1. Mid-flight JSON round-trip on the exact tick after guardrail_bounce (while totalPiercedCount=1, piercedCount=0)
    const runBankshotRoundTrip = (doRoundTripOnBounce: boolean): {
      readonly hash: string;
      readonly e2Damage: number;
      readonly e2HpDamage: number;
      readonly e2RuptureTicks: number;
      readonly bounceTick: number;
    } => {
      let state = createArenaState(76431, 'ridgebreaker', {
        damage: 100,
        pierce: 3,
        heatPerShot: 0,
      });
      expect(applyUpgradeCard(state, 'ballistics-guardrail-bankshot', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'ballistics-skewer-rupture', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'ballistics-casing-bypass', FULL_CARD_POOL)).toBe(true);

      const ty = state.turret.y;
      injectAsher(state, { x: 380, y: ty - 110, radius: 18, hp: 5_000 });
      const e2 = injectAsher(state, {
        x: 380,
        y: ty - 330,
        radius: 22,
        hp: 5_000,
        shield: 500,
        maxShield: 500,
        armor: 0,
      });
      const e2Id = e2.id;

      let bounceTick = -1;
      let e2Damage = 0;
      let e2HpDamage = 0;
      for (let t = 0; t < 60; t += 1) {
        const evs = stepSim(state, { aimX: ROAD_RIGHT, aimY: ty - 220, holdFire: t === 0, throttleTier: 1 });
        for (const e of evs) {
          if (e.type === 'guardrail_bounce') {
            bounceTick = t;
            expect(state.projectiles[0]?.piercedCount).toBe(0);
            expect(state.projectiles[0]?.totalPiercedCount).toBe(1);
            if (doRoundTripOnBounce) {
              state = JSON.parse(JSON.stringify(state)) as SimState;
            }
          }
          if (e.type === 'hit' && e.targetId === e2Id) {
            e2Damage = e.damage;
            e2HpDamage = e.hpDamage;
          }
        }
      }
      const liveE2 = state.ashers.find((a) => a.id === e2Id)!;
      return {
        hash: hashSimState(state),
        e2Damage,
        e2HpDamage,
        e2RuptureTicks: liveE2.ruptureMarkTicksLeft ?? 0,
        bounceTick,
      };
    };

    const direct = runBankshotRoundTrip(false);
    const roundTripped = runBankshotRoundTrip(true);
    expect(direct.bounceTick).toBeGreaterThanOrEqual(0);
    expect(roundTripped.hash, 'mid-flight JSON round-trip right after #28 bounce must match bit-for-bit').toBe(direct.hash);
    expect(roundTripped.e2Damage).toBeCloseTo(100 * 1.18 * 1.01, 2);
    expect(roundTripped.e2HpDamage).toBeCloseTo(100 * 1.18 * 1.01 * 0.48, 2);
    expect(roundTripped.e2RuptureTicks).toBeGreaterThan(180);

    // 2. Conditional hash sensitivity on Projectile.totalPiercedCount (0 extra bytes when undefined/0/equal, distinct when > piercedCount or non-finite)
    const hashState = createArenaState(76432, 'ridgebreaker');
    const probeProj: Projectile = {
      id: 9901,
      weaponId: 'ridgebreaker',
      x: TURRET_X,
      y: 500,
      prevX: TURRET_X,
      prevY: 520,
      vx: 0,
      vy: -1350,
      radius: 6,
      damage: 100,
      baseDamage: 100,
      isCrit: false,
      pierceLeft: 3,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [1],
      lifeTicks: 5,
      hasWallBounced: true,
    };
    hashState.projectiles.push(probeProj);

    const hUndefined = hashSimState(hashState);
    probeProj.totalPiercedCount = 0;
    expect(hashSimState(hashState), 'totalPiercedCount=0 hashes identically to undefined (zero golden drift)').toBe(hUndefined);

    probeProj.piercedCount = 2;
    probeProj.totalPiercedCount = undefined;
    const hSeg2Undef = hashSimState(hashState);
    probeProj.totalPiercedCount = 2;
    expect(hashSimState(hashState), 'totalPiercedCount===piercedCount hashes identically to undefined').toBe(hSeg2Undef);

    probeProj.piercedCount = 0;
    probeProj.totalPiercedCount = 1;
    const hTotal1 = hashSimState(hashState);
    expect(hTotal1, 'totalPiercedCount=1 (divergent from piercedCount=0) must change hash').not.toBe(hUndefined);

    probeProj.totalPiercedCount = 2;
    const hTotal2 = hashSimState(hashState);
    expect(hTotal2, 'totalPiercedCount=2 must differ from totalPiercedCount=1').not.toBe(hTotal1);
    expect(hTotal2).not.toBe(hUndefined);

    probeProj.totalPiercedCount = Number.NaN;
    const hTotalNaN = hashSimState(hashState);
    expect(hTotalNaN, 'NaN totalPiercedCount must change hash').not.toBe(hUndefined);
    expect(hTotalNaN).not.toBe(hTotal1);
  });

  it('[AJ-R1-1] Boss 0-damage phase-gate + escort in same mortar blast keeps #47 same-spot penalty and filament anchor 100% aligned (both directions, no split-brain)', () => {
    const runPhaseGateEscortCase = (config: {
      readonly seed: number;
      readonly bossHp: number;
      readonly prevAnchorX: number;
      readonly prevAnchorY: number;
    }): {
      readonly escortDamage: number;
      readonly bossDamage: number;
      readonly filamentsSpawned: number;
      readonly lastPenalized: boolean;
      readonly lastVolleyId: number;
      readonly lastHitX: number;
      readonly lastHitY: number;
    } => {
      const state = createArenaState(config.seed, 'cinderlob', {
        damage: 100,
        heatPerShot: 0,
        burnDps: 0,
        burnDurationSec: 0,
      });
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
      state.expansionMods!.filamentLastHitX = config.prevAnchorX;
      state.expansionMods!.filamentLastHitY = config.prevAnchorY;
      state.expansionMods!.filamentLastHitTick = state.tick;
      state.expansionMods!.filamentLastVolleyId = 1;
      state.turret.shotsFired = 1;

      const escort = injectAsher(state, {
        x: 215,
        y: 420,
        radius: 16,
        hp: 50_000,
        maxHp: 50_000,
        armor: 0,
      });
      const boss = injectAsher(state, {
        x: TURRET_X,
        y: 420,
        radius: 42,
        hp: config.bossHp,
        maxHp: 1_000,
        shield: 0,
        armor: 0,
        isBoss: true,
        formIndex: 1,
        tidebringerId: 'tidebringer-ironspine',
        entranceComplete: true,
      });

      let escortDamage = -1;
      let bossDamage = -1;
      let filamentsSpawned = 0;
      for (let t = 0; t < 45; t += 1) {
        const evs = stepSim(state, {
          holdFire: t === 0,
          aimX: boss.x,
          aimY: boss.y,
          throttleTier: 1,
        });
        for (const e of evs) {
          if (e.type === 'filament_spawn') filamentsSpawned += 1;
          if (e.type === 'hit' && e.targetId === escort.id && escortDamage < 0) {
            escortDamage = e.damage;
          }
          if (e.type === 'hit' && e.targetId === boss.id && bossDamage < 0) {
            bossDamage = e.damage;
          }
        }
      }
      return {
        escortDamage,
        bossDamage,
        filamentsSpawned,
        lastPenalized: state.expansionMods?.filamentLastVolleyPenalized === true,
        lastVolleyId: state.expansionMods?.filamentLastVolleyId ?? 0,
        lastHitX: state.expansionMods?.filamentLastHitX ?? 0,
        lastHitY: state.expansionMods?.filamentLastHitY ?? 0,
      };
    };

    // Direction A: Boss at exact 0-damage phase-gate floor (hp=650/1000, shield=0), prev anchor on escort (215, 420)
    // Both damage penalty AND recorded anchor must resolve to escort (215, 420): 0.80x dmg, 0 filaments, penalized=true.
    const dirA = runPhaseGateEscortCase({
      seed: 76501,
      bossHp: 650,
      prevAnchorX: 215,
      prevAnchorY: 420,
    });
    expect(dirA.bossDamage).toBe(0);
    expect(dirA.lastVolleyId).toBe(2);
    expect(dirA.filamentsSpawned).toBe(0);
    expect(dirA.lastPenalized).toBe(true);
    expect(dirA.lastHitX).toBeCloseTo(215, 1);
    expect(dirA.lastHitY).toBeCloseTo(420, 1);
    expect(dirA.escortDamage, 'Direction A: escort must pay 0.80x same-spot penalty aligned with recorded anchor').toBeCloseTo(80, 1);

    // Direction B: Boss at exact 0-damage phase-gate floor (hp=650/1000, shield=0), prev anchor on Boss (270, 420)
    // Pre-scan skips 0-damage Boss -> selects escort (215, 420) (55px away) -> 1.00x dmg, 1 filament, penalized=false.
    const dirB = runPhaseGateEscortCase({
      seed: 76502,
      bossHp: 650,
      prevAnchorX: TURRET_X,
      prevAnchorY: 420,
    });
    expect(dirB.bossDamage).toBe(0);
    expect(dirB.lastVolleyId).toBe(2);
    expect(dirB.filamentsSpawned).toBe(1);
    expect(dirB.lastPenalized).toBe(false);
    expect(dirB.lastHitX).toBeCloseTo(215, 1);
    expect(dirB.lastHitY).toBeCloseTo(420, 1);
    expect(dirB.escortDamage, 'Direction B: escort must deal full 1.00x aligned with filament spawn').toBeCloseTo(100, 1);

    // Guardrail control: Boss 1 HP ABOVE phase-gate (hp=651, shield=0) takes positive 1 HP damage -> NOT skipped!
    const aboveGate = runPhaseGateEscortCase({
      seed: 76503,
      bossHp: 651,
      prevAnchorX: TURRET_X,
      prevAnchorY: 420,
    });
    expect(aboveGate.bossDamage).toBeCloseTo(1, 3);
    expect(aboveGate.lastVolleyId).toBe(2);
    expect(aboveGate.filamentsSpawned).toBe(0);
    expect(aboveGate.lastPenalized).toBe(true);
    expect(aboveGate.lastHitX).toBeCloseTo(TURRET_X, 1);
    expect(aboveGate.escortDamage).toBeCloseTo(80, 1);
  });

  it('[AJ-R1-1] mid-blast kill and Boss phase-transition invuln of higher-ID primary target by lower-ID escort keep #47 penalty and filament anchor 100% aligned (no split-brain)', () => {
    const runMidBlastElimination = (config: {
      readonly seed: number;
      readonly mode: 'kill' | 'boss_phase_invuln';
      readonly prevAnchorX: number;
      readonly prevAnchorY: number;
    }): {
      readonly escortDamage: number;
      readonly primaryDirectHits: number;
      readonly primaryEndHp: number;
      readonly primaryInvuln: boolean;
      readonly filamentsSpawned: number;
      readonly lastPenalized: boolean;
      readonly lastVolleyId: number;
      readonly lastHitX: number;
      readonly lastHitY: number;
    } => {
      const state = createArenaState(config.seed, 'cinderlob', {
        damage: 100,
        heatPerShot: 0,
        burnDps: 0,
        burnDurationSec: 0,
      });
      expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
      expect(applyUpgradeCard(state, 'tide-storm-pylon-surge', FULL_CARD_POOL)).toBe(true);
      state.expansionMods!.filamentLastHitX = config.prevAnchorX;
      state.expansionMods!.filamentLastHitY = config.prevAnchorY;
      state.expansionMods!.filamentLastHitTick = state.tick;
      state.expansionMods!.filamentLastVolleyId = 1;
      state.turret.shotsFired = 1;

      // Lower-ID spitter escort at (215, 420): dies first in blast loop -> triggers storm_pylon_chain (30 dmg)
      const escort = injectAsher(state, {
        x: 215,
        y: 420,
        radius: 16,
        hp: 50,
        maxHp: 50,
        armor: 0,
        archetype: 'spitter',
        kind: 'ash-spitter',
      });
      // Higher-ID primary target dead-center at blast aim (270, 420): eliminated or phase-invulned by storm chain BEFORE loop reaches it
      const primary =
        config.mode === 'kill'
          ? injectAsher(state, {
              x: TURRET_X,
              y: 420,
              radius: 16,
              hp: 20,
              maxHp: 20,
              armor: 0,
            })
          : injectAsher(state, {
              x: TURRET_X,
              y: 420,
              radius: 42,
              hp: 660,
              maxHp: 1_000,
              shield: 0,
              armor: 0,
              isBoss: true,
              formIndex: 1,
              tidebringerId: 'tidebringer-ironspine',
              entranceComplete: true,
            });

      let escortDamage = -1;
      let primaryDirectHits = 0;
      let filamentsSpawned = 0;
      let primaryInvulnOnDetonation = false;
      for (let t = 0; t < 45; t += 1) {
        const evs = stepSim(state, {
          holdFire: t === 0,
          aimX: primary.x,
          aimY: primary.y,
          throttleTier: 1,
        });
        for (const e of evs) {
          if (e.type === 'filament_spawn') filamentsSpawned += 1;
          if (e.type === 'hit' && e.targetId === escort.id && escortDamage < 0) {
            escortDamage = e.damage;
          }
          if (e.type === 'hit' && e.targetId === primary.id && e.damage > 50) {
            primaryDirectHits += 1;
          }
          if (e.type === 'mortar_detonate') {
            primaryInvulnOnDetonation = (primary.phaseTransitionTicks ?? 0) > 0;
          }
        }
      }
      return {
        escortDamage,
        primaryDirectHits,
        primaryEndHp: primary.hp,
        primaryInvuln: primaryInvulnOnDetonation,
        filamentsSpawned,
        lastPenalized: state.expansionMods?.filamentLastVolleyPenalized === true,
        lastVolleyId: state.expansionMods?.filamentLastVolleyId ?? 0,
        lastHitX: state.expansionMods?.filamentLastHitX ?? 0,
        lastHitY: state.expansionMods?.filamentLastHitY ?? 0,
      };
    };

    // A. Mid-blast kill with prev anchor on primary (270, 420): escort paid 0.80x -> anchor MUST commit (270, 420), 0 filaments!
    const killSameSpot = runMidBlastElimination({
      seed: 76511,
      mode: 'kill',
      prevAnchorX: TURRET_X,
      prevAnchorY: 420,
    });
    expect(killSameSpot.primaryEndHp, 'precondition: primary killed mid-blast by lower-ID escort proc').toBe(0);
    expect(killSameSpot.primaryDirectHits, 'precondition: mortar loop skipped already-dead primary').toBe(0);
    expect(killSameSpot.escortDamage).toBeCloseTo(80, 1);
    expect(killSameSpot.lastVolleyId).toBe(2);
    expect(killSameSpot.filamentsSpawned, 'mid-blast kill of primary must NOT split-brain spawn a filament from escort').toBe(0);
    expect(killSameSpot.lastPenalized).toBe(true);
    expect(killSameSpot.lastHitX).toBeCloseTo(TURRET_X, 1);
    expect(killSameSpot.lastHitY).toBeCloseTo(420, 1);

    // B. Mid-blast kill with prev anchor on escort (215, 420): escort got 1.00x -> anchor MUST commit (270, 420), 1 filament!
    const killNewSpot = runMidBlastElimination({
      seed: 76512,
      mode: 'kill',
      prevAnchorX: 215,
      prevAnchorY: 420,
    });
    expect(killNewSpot.primaryEndHp).toBe(0);
    expect(killNewSpot.primaryDirectHits).toBe(0);
    expect(killNewSpot.escortDamage).toBeCloseTo(100, 1);
    expect(killNewSpot.lastVolleyId).toBe(2);
    expect(killNewSpot.filamentsSpawned, 'mid-blast kill of primary from distant prev anchor must spawn 1 filament').toBe(1);
    expect(killNewSpot.lastPenalized).toBe(false);
    expect(killNewSpot.lastHitX).toBeCloseTo(TURRET_X, 1);
    expect(killNewSpot.lastHitY).toBeCloseTo(420, 1);

    // C. Mid-blast Boss phase-transition invuln with prev anchor on Boss (270, 420): escort paid 0.80x -> 0 filaments, anchor=(270, 420)!
    const bossInvuln = runMidBlastElimination({
      seed: 76513,
      mode: 'boss_phase_invuln',
      prevAnchorX: TURRET_X,
      prevAnchorY: 420,
    });
    expect(bossInvuln.primaryInvuln, 'precondition: lower-ID escort proc pushed Boss into phase-transition invuln mid-blast').toBe(true);
    expect(bossInvuln.primaryDirectHits, 'precondition: mortar loop skipped phase-invuln Boss').toBe(0);
    expect(bossInvuln.escortDamage).toBeCloseTo(80, 1);
    expect(bossInvuln.lastVolleyId).toBe(2);
    expect(bossInvuln.filamentsSpawned, 'mid-blast Boss phase-transition invuln must NOT split-brain spawn a filament').toBe(0);
    expect(bossInvuln.lastPenalized).toBe(true);
    expect(bossInvuln.lastHitX).toBeCloseTo(TURRET_X, 1);
    expect(bossInvuln.lastHitY).toBeCloseTo(420, 1);
  });

  it('[AJ-R1-1] mid-blast immediate knockback of higher-ID primary target by lower-ID shielded escort (shatter-breach) commits pre-blast anchor with zero self-filament and zero split-brain', () => {
    const state = createArenaState(76521, 'cinderlob', {
      damage: 100,
      heatPerShot: 0,
      burnDps: 0,
      burnDurationSec: 0,
      knockback: 0,
    });
    expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-shatter-breach-charge', FULL_CARD_POOL)).toBe(true);

    // Prime prev anchor 5px south of primary (270, 425): within 30px same-spot window pre-blast,
    // but 32px >= 30px after shatter-breach knocks primary 27px north to (270, 393)!
    state.expansionMods!.filamentLastHitX = TURRET_X;
    state.expansionMods!.filamentLastHitY = 425;
    state.expansionMods!.filamentLastHitTick = state.tick;
    state.expansionMods!.filamentLastVolleyId = 1;
    state.turret.shotsFired = 1;

    // Lower-ID shielded escort 35px south of aim (between turret y=860 and primary y=420) -> breaks shield first!
    const shieldedEscort = injectAsher(state, {
      x: TURRET_X,
      y: 455,
      radius: 16,
      hp: 50_000,
      maxHp: 50_000,
      shield: 40,
      maxShield: 40,
      armor: 0,
      kbResist: 1,
    });
    // Higher-ID primary target dead-center at aim (270, 420), inside escort's northward 70° shatter-breach cone
    const primary = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      radius: 16,
      hp: 50_000,
      maxHp: 50_000,
      shield: 0,
      armor: 0,
      kbResist: 0,
    });

    let sawShatterCone = false;
    let filamentsSpawned = 0;
    let escortMortarDamage = -1;
    let primaryMortarDamage = -1;
    for (let t = 0; t < 45; t += 1) {
      const evs = stepSim(state, {
        holdFire: t === 0,
        aimX: TURRET_X,
        aimY: 420,
        throttleTier: 1,
      });
      for (const e of evs) {
        if (e.type === 'shatter_breach_cone') sawShatterCone = true;
        if (e.type === 'filament_spawn') filamentsSpawned += 1;
        if (e.type === 'hit' && e.targetId === shieldedEscort.id && escortMortarDamage < 0) {
          escortMortarDamage = e.damage;
        }
        // Cone deals 40 * 1.4 = 56 dmg; direct mortar hit deals 80 dmg (same-spot 0.80x)
        if (e.type === 'hit' && e.targetId === primary.id && e.damage > 70 && primaryMortarDamage < 0) {
          primaryMortarDamage = e.damage;
        }
      }
    }

    // Escort shield=40 breaks under 0.80x raw dmg=80 & #40 0.94x shield efficiency:
    // shieldIncoming = 80 * 0.94 = 75.2 -> overflowFrac = 1 - 40/75.2 -> totalDamage = 40 + 80 * (1 - 40/75.2) = 77.4468
    const expectedEscortPenalizedDamage = 40 + 80 * (1 - 40 / (80 * 0.94));
    expect(sawShatterCone, 'precondition: lower-ID shielded escort triggered shatter_breach_cone mid-blast').toBe(true);
    expect(shieldedEscort.shield).toBe(0);
    expect(primary.y, 'precondition: higher-ID primary suffered 27px immediate knockback to y=393').toBeCloseTo(393, 1);
    expect(escortMortarDamage, 'escort direct mortar damage paid 0.80x same-spot penalty').toBeCloseTo(expectedEscortPenalizedDamage, 2);
    expect(primaryMortarDamage, 'primary direct mortar damage paid 0.80x same-spot penalty').toBeCloseTo(80, 1);
    expect(state.expansionMods?.filamentLastVolleyId).toBe(2);
    expect(filamentsSpawned, 'mid-blast immediate knockback must NOT spawn a bogus self-filament').toBe(0);
    expect(state.expansionMods?.filamentLastVolleyPenalized, 'same-spot penalty flag must align with 0.80x damage').toBe(true);
    expect(state.expansionMods?.filamentLastHitX).toBeCloseTo(TURRET_X, 1);
    expect(state.expansionMods?.filamentLastHitY, 'must commit pre-blast primary Y=420, NOT post-knockback Y=393').toBeCloseTo(420, 1);
  });

  it('[AJ-R1-2] genuine cinderlob + #01 ballistics-trifurcate-prism + #47 multi-shell volley parity (stationary Boss + flank escort vs alternating targets)', () => {
    const trifurcateBase = FULL_CARD_POOL.find((c) => c.id === 'ballistics-trifurcate-prism')!;
    const unrestrictedPool: readonly AnyUpgradeCardDef[] = [
      ...FULL_CARD_POOL.filter((c) => c.id !== 'ballistics-trifurcate-prism'),
      {
        ...trifurcateBase,
        draftPolicy: {
          ...trifurcateBase.draftPolicy,
          excludedTurrets: [],
        },
      },
    ];

    // 1. Stationary Boss (270, 220; dist=640px <= 690px range) + flank escort (142, 233) hit by left shell (i=0)
    //    before center shell (i=1) hits Boss; side shells fan ±11.5° (±128px > 67+42=109px) so only center shell hits Boss.
    const steadyState = createArenaState(76531, 'cinderlob', {
      damage: 100,
      heatPerShot: 0,
      burnDps: 0,
      burnDurationSec: 0,
    });
    expect(applyUpgradeCard(steadyState, 'ballistics-trifurcate-prism', unrestrictedPool)).toBe(true);
    expect(applyUpgradeCard(steadyState, 'chassis-twin-beam-filament', unrestrictedPool)).toBe(true);
    const flankEscort = injectAsher(steadyState, {
      x: 142,
      y: 233,
      radius: 16,
      hp: 100_000,
      maxHp: 100_000,
      armor: 0,
    });
    const steadyBoss = injectAsher(steadyState, {
      x: TURRET_X,
      y: 220,
      radius: 42,
      hp: 100_000,
      maxHp: 100_000,
      armor: 0,
      isBoss: true,
      entranceComplete: true,
    });

    let steadyFired = 0;
    let maxShellsInFlight = 0;
    let steadyFilaments = 0;
    const steadyBossHits: number[] = [];
    for (let t = 0; t < 1200; t += 1) {
      const shouldFire = steadyFired < 4 && steadyState.turret.fireCooldown <= 0;
      const shotsBefore = steadyState.turret.shotsFired;
      const evs = stepSim(steadyState, {
        holdFire: shouldFire,
        aimX: steadyBoss.x,
        aimY: steadyBoss.y,
        throttleTier: 1,
      });
      if (steadyState.turret.shotsFired > shotsBefore) {
        steadyFired += 1;
        maxShellsInFlight = Math.max(maxShellsInFlight, steadyState.projectiles.length);
      }
      for (const e of evs) {
        if (e.type === 'filament_spawn') steadyFilaments += 1;
        if (e.type === 'hit' && e.targetId === steadyBoss.id && e.damage > 20) {
          steadyBossHits.push(e.damage);
        }
      }
      if (
        steadyFired >= 4 &&
        steadyState.projectiles.length === 0 &&
        (steadyState.expansionMods?.filamentLastVolleyId ?? 0) >= 4
      ) {
        break;
      }
    }

    expect(maxShellsInFlight, 'precondition: #01 trifurcate-prism spawns 3 mortar shells per volley').toBeGreaterThanOrEqual(3);
    expect(flankEscort.hp, 'precondition: left side shell hit flank escort').toBeLessThan(100_000);
    expect(steadyState.expansionMods?.filamentLastVolleyId).toBe(4);
    expect(steadyFilaments, 'stationary Boss + flank escort with #01+#47 must spawn 0 filaments').toBe(0);
    expect(steadyState.expansionMods?.filamentLastVolleyPenalized).toBe(true);
    expect(steadyState.expansionMods?.filamentLastHitX).toBeCloseTo(steadyBoss.x, 1);
    expect(steadyState.expansionMods?.filamentLastHitY).toBeCloseTo(steadyBoss.y, 1);
    expect(steadyBossHits.length).toBe(4);
    expect(steadyBossHits[0]).toBeCloseTo(42, 1);
    for (let i = 1; i < steadyBossHits.length; i += 1) {
      expect(steadyBossHits[i], `multi-shell steady Boss volley ${i + 1} must pay 0.80x same-spot penalty`).toBeCloseTo(42 * 0.8, 1);
    }

    // 2. Alternating targets (Boss at 270, 260 vs Target B at 270, 400; 140px apart in [30px, 165px] filament band) with #01 + #47
    const altState = createArenaState(76532, 'cinderlob', {
      damage: 100,
      heatPerShot: 0,
      burnDps: 0,
      burnDurationSec: 0,
    });
    expect(applyUpgradeCard(altState, 'ballistics-trifurcate-prism', unrestrictedPool)).toBe(true);
    expect(applyUpgradeCard(altState, 'chassis-twin-beam-filament', unrestrictedPool)).toBe(true);
    const targetA = injectAsher(altState, {
      x: TURRET_X,
      y: 260,
      radius: 42,
      hp: 100_000,
      maxHp: 100_000,
      armor: 0,
      isBoss: true,
      entranceComplete: true,
    });
    const targetB = injectAsher(altState, {
      x: TURRET_X,
      y: 400,
      radius: 16,
      hp: 100_000,
      maxHp: 100_000,
      armor: 0,
    });

    let altFired = 0;
    let altFilaments = 0;
    const altAimedHits: number[] = [];
    for (let t = 0; t < 1200; t += 1) {
      const shouldFire = altFired < 4 && altState.turret.fireCooldown <= 0;
      const aimTarget = altFired % 2 === 0 ? targetA : targetB;
      const shotsBefore = altState.turret.shotsFired;
      const evs = stepSim(altState, {
        holdFire: shouldFire,
        aimX: aimTarget.x,
        aimY: aimTarget.y,
        throttleTier: 1,
      });
      if (altState.turret.shotsFired > shotsBefore) altFired += 1;
      for (const e of evs) {
        if (e.type === 'filament_spawn') altFilaments += 1;
        if (e.type === 'hit' && (e.targetId === targetA.id || e.targetId === targetB.id) && e.damage > 20) {
          altAimedHits.push(e.damage);
        }
      }
      if (
        altFired >= 4 &&
        altState.projectiles.length === 0 &&
        (altState.expansionMods?.filamentLastVolleyId ?? 0) >= 4
      ) {
        break;
      }
    }

    expect(altState.expansionMods?.filamentLastVolleyId).toBe(4);
    expect(altFilaments, 'alternating Boss vs targetB with #01+#47 must spawn 3 filaments over 4 volleys').toBe(3);
    expect(altState.expansionMods?.filamentLastVolleyPenalized).toBe(false);
    expect(altAimedHits.length).toBeGreaterThanOrEqual(4);
    for (const d of altAimedHits) {
      expect(d, 'genuine alternating #01+#47 mortar hits must deal full 42 dmg without false penalty').toBeCloseTo(42, 1);
    }
  });

  it('[AJ-R1-2] double #28 guardrail wall-bounce (guardrailMaxWallBounces=2: E1 -> bounce #1 -> E2 -> bounce #2 -> E3) advances totalPiercedCount undefined -> 1 -> 2 while resetting per-segment piercedCount and keeping #29/#31 active', () => {
    const state = createArenaState(76541, 'ridgebreaker', {
      damage: 100,
      pierce: 5,
      heatPerShot: 0,
      range: 1_500,
    });
    state.cardMods.baseArmorShred = 0.4;
    expect(applyUpgradeCard(state, 'ballistics-guardrail-bankshot', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-skewer-rupture', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-casing-bypass', FULL_CARD_POOL)).toBe(true);
    state.expansionMods!.guardrailMaxWallBounces = 2;

    // Aim ray from (270, 860) to right guardrail (490, 750) (slope dy/dx = -0.5):
    // Seg 1: (270, 860) -> (490, 750) through E1 (380, 805)
    // Bounce #1 at ROAD_RIGHT (490, 750) -> Seg 2: (490, 750) -> (50, 530) through E2 (270, 640)
    // Bounce #2 at ROAD_LEFT  (50, 530)  -> Seg 3: (50, 530) -> (490, 310) through E3 (270, 420)
    const ty = state.turret.y;
    const e1 = injectAsher(state, {
      x: 380,
      y: ty - 55,
      radius: 18,
      hp: 5_000,
      maxHp: 5_000,
      armor: 0,
    });
    const e2 = injectAsher(state, {
      x: TURRET_X,
      y: ty - 220,
      radius: 22,
      hp: 5_000,
      maxHp: 5_000,
      shield: 500,
      maxShield: 500,
      armor: 100,
      archetype: 'armored',
    });
    const e3 = injectAsher(state, {
      x: TURRET_X,
      y: ty - 440,
      radius: 22,
      hp: 5_000,
      maxHp: 5_000,
      shield: 500,
      maxShield: 500,
      armor: 100,
      archetype: 'armored',
    });

    const allEvs: SimEvent[] = [];
    let preBounce1Total: number | undefined = -1;
    const bounceSnapshots: Array<{
      readonly side: 'left' | 'right';
      readonly segPierced: number;
      readonly totalPierced: number | undefined;
    }> = [];

    for (let t = 0; t < 100; t += 1) {
      const evs = stepSim(state, {
        aimX: ROAD_RIGHT,
        aimY: ty - 110,
        holdFire: t === 0,
        throttleTier: 1, // Low throttle: #31 relies strictly on cumulative pierced >= 1!
      });
      allEvs.push(...evs);
      const liveProj = state.projectiles[0];
      if (t === 0 && liveProj) {
        preBounce1Total = liveProj.totalPiercedCount;
      }
      for (const e of evs) {
        if (e.type === 'guardrail_bounce' && liveProj) {
          bounceSnapshots.push({
            side: e.side,
            segPierced: liveProj.piercedCount,
            totalPierced: liveProj.totalPiercedCount,
          });
        }
      }
      if (t > 0 && state.projectiles.length === 0) {
        break;
      }
    }

    expect(ROAD_LEFT).toBe(50);
    expect(preBounce1Total, 'pre-bounce #1 totalPiercedCount starts undefined').toBeUndefined();
    expect(bounceSnapshots.length, 'must perform exactly 2 guardrail wall bounces').toBe(2);
    expect(bounceSnapshots[0]).toEqual({ side: 'right', segPierced: 0, totalPierced: 1 });
    expect(bounceSnapshots[1]).toEqual({ side: 'left', segPierced: 0, totalPierced: 2 });

    const hitE1 = allEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === e1.id)!;
    const hitE2 = allEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === e2.id)!;
    const hitE3 = allEvs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === e3.id)!;
    expect(hitE1).toBeDefined();
    expect(hitE2).toBeDefined();
    expect(hitE3).toBeDefined();

    // Per-segment piercedCount resets to 0 on every wall bounce
    expect(hitE1.piercedCount).toBe(0);
    expect(hitE2.piercedCount).toBe(0);
    expect(hitE3.piercedCount).toBe(0);

    // E1 (pre-bounce #1, cumulative=0): #29 pays 0.94x, #28 unbanked 0.72x, no Rupture
    expect(hitE1.damage).toBeCloseTo(100 * 0.94 * 0.72, 2);
    expect(e1.ruptureMarkTicksLeft ?? 0).toBe(0);

    const armorMultWithCasingShred =
      ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + 100 * (1 - 0.65));

    // E2 (post-bounce #1, cumulative=1): #29 1.18x + Rupture, #31 48% shield bypass + +25% shred
    const expectedE2AfterArmor = 100 * 1.18 * 1.01 * armorMultWithCasingShred;
    expect(hitE2.bypassedShield).toBe(true);
    expect(hitE2.hpDamage).toBeCloseTo(expectedE2AfterArmor * 0.48, 2);
    expect(hitE2.shieldDamage).toBeCloseTo(expectedE2AfterArmor * 0.52, 2);
    expect(e2.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(180);

    // E3 (post-bounce #2, cumulative=2): #29 1.36x + Rupture, #31 48% shield bypass + +25% shred
    const expectedE3AfterArmor = 100 * (1 + 2 * 0.18) * 1.01 * armorMultWithCasingShred;
    expect(hitE3.bypassedShield).toBe(true);
    expect(hitE3.hpDamage).toBeCloseTo(expectedE3AfterArmor * 0.48, 2);
    expect(hitE3.shieldDamage).toBeCloseTo(expectedE3AfterArmor * 0.52, 2);
    expect(e3.ruptureMarkTicksLeft ?? 0).toBeGreaterThan(180);
  });
});
