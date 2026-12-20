import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_CARD_BY_ID,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4A1_VISUAL_META_BY_ID,
  BATCH4B1_CARD_BY_ID,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
  EXPANSION_UPGRADE_CARDS,
  getCardVisualMeta,
} from '../src/data/cardsExpansion.ts';
import { FIELD_TUNINGS } from '../src/data/tunings.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  computeRailCorridorMutualDrExpansion,
  getKilnDraftCritMultBonusExpansion,
  getKilnDraftForcedHeatPerSecExpansion,
  getKilnDraftNonBossSpeedMultExpansion,
  hasRailCorridorMutualDrActiveExpansion,
  resolveThermalShieldOverheatBuyoutExpansion,
} from '../src/sim/cardsExpansion.ts';
import {
  DEFAULT_ASHER_SPEC,
  MAX_DEPLOYABLES,
  TURRET_X,
  applyFieldTuning,
  applyUpgradeCard,
  countEligibleUpgrades,
  createSimState,
  hashSimState,
  rollUpgradeChoices,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimInput,
  type SimState,
  type TideConfig,
  type TideProvider,
} from '../src/sim/index.ts';

const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 360, holdFire: false };

function makeStaticTideProvider(tideConfig: TideConfig): TideProvider {
  return (tide) => ({ ...tideConfig, tide });
}

function makeDormantTideConfig(): TideConfig {
  return {
    tide: 1,
    name: 'Batch4A Test Tide',
    isBossTide: false,
    intermissionTicks: 0,
    groups: [
      {
        startDelayTicks: 99_999,
        count: 1,
        spawnIntervalTicks: 60,
        spec: {
          ...DEFAULT_ASHER_SPEC,
          maxHp: 40,
          armor: 0,
          speed: 30,
          radius: 12,
          contactDamage: 8,
          reward: 5,
        },
      },
    ],
  };
}

function injectAsher(state: SimState, overrides: Partial<Asher> = {}): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 300;
  const maxShield = overrides.maxShield ?? overrides.shield ?? 0;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'ash-crawler',
    name: overrides.name ?? '灰爬者',
    archetype: overrides.archetype ?? 'crawler',
    x: overrides.x ?? 270,
    y: overrides.y ?? 340,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius: overrides.radius ?? 14,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? maxShield,
    maxShield,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 5,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function createCombatState(
  seed = 4041,
  turretId: keyof typeof TURRET_BY_ID = 'ridgebreaker',
  startTide = 5,
): SimState {
  return createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
    startTide,
    enableUpgrades: false,
    tideProvider: makeStaticTideProvider(makeDormantTideConfig()),
  });
}

function stepMany(state: SimState, ticks: number, input: SimInput = IDLE_INPUT): void {
  for (let i = 0; i < ticks; i += 1) {
    stepSim(state, input);
  }
}

describe('Batch 4A Staged Cards (#27, #34, #40, #47, #51)', () => {
  it('stays staged out of live 50-card pool while passing all copy redlines', () => {
    expect(EXPANSION_UPGRADE_CARDS.length).toBe(30);
    expect(ALL_UPGRADE_CARDS.length).toBe(50);
    expect(BATCH4A1_EXPANSION_CARDS.map((c) => c.id)).toEqual([
      'tide-kiln-draft-bellows',
      'tide-rail-corridor-protocol',
      'ballistics-shatter-breach-charge',
      'chassis-twin-beam-filament',
      'survival-slag-plate-converter',
    ]);
    const devCopyRe = /\bDPS\b|路距|距内|px|\d+u\b|叠成|拉满|白嫖|翻车|不讲理|护甲穿透|燃烧弹|脉冲|激光|暴走/i;
    for (const card of BATCH4A1_EXPANSION_CARDS) {
      expect(ALL_UPGRADE_CARDS.some((c) => c.id === card.id)).toBe(false);
      expect(card.oneLiner.length).toBeLessThanOrEqual(28);
      expect(card.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
      const meta = BATCH4A1_VISUAL_META_BY_ID[card.id];
      expect(meta).toBeDefined();
      expect(getCardVisualMeta(card.id)).toBe(meta);
      expect(meta!.cardSummary.length).toBeLessThanOrEqual(25);
      expect(/\d/.test(meta!.cardSummary)).toBe(false);
      expect(meta!.detailSummary.length).toBeLessThanOrEqual(165);
      expect(devCopyRe.test(meta!.detailSummary)).toBe(false);
      expect(devCopyRe.test(meta!.cardSummary)).toBe(false);
    }
  });

  it('preserves baseline 20-card determinism and hash bit-for-bit when Batch 4A is unowned', () => {
    const a = createSimState(4049, { enableUpgrades: false });
    const b = createSimState(4049, { enableUpgrades: false });
    for (let t = 0; t < 180; t += 1) {
      const input: SimInput = { holdFire: t % 6 < 4, aimX: 270, aimY: 300, throttleTier: 1 };
      stepSim(a, input);
      stepSim(b, input);
    }
    expect(hashSimState(a)).toBe(hashSimState(b));
    expect(a.filaments).toBeUndefined();
    expect(a.expansionMods).toBeUndefined();
  });

  it('#27 灰窑鼓风潮: triggers 5.5s kiln wind after 9.0s, injects +3.5/s ambient heat alongside passive cooling, boosts non-Boss speed 1.05x, applies scorch burn & +0.90 crit mult', () => {
    const state = createCombatState(4027, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    const em = state.expansionMods!;
    expect(em.hasKilnDraftBellows).toBe(true);
    expect(em.kilnDraftCooldownTicks).toBe(540);
    expect(em.kilnDraftActiveTicks).toBe(0);

    // Run 539 calm ticks: wind not active yet
    stepMany(state, 539);
    expect(em.kilnDraftActiveTicks).toBe(0);
    expect(state.turret.heat).toBe(0);

    // Tick 540 activates kiln wind (330 ticks = 5.50s)
    const startEvs = stepSim(state, IDLE_INPUT);
    expect(startEvs.some((e) => e.type === 'kiln_draft_wind' && e.active === true && e.durationTicks === 330)).toBe(true);
    expect(em.kilnDraftActiveTicks).toBe(330);

    // Place a non-Boss crawler and a Boss to verify 1.05x speed ONLY affects non-Boss
    const crawler = injectAsher(state, { x: 180, y: 200, speed: 60, vy: 60, hp: 500, maxHp: 500 });
    const boss = injectAsher(state, { x: 360, y: 200, speed: 60, vy: 60, hp: 5000, maxHp: 5000, isBoss: true, entranceComplete: true });
    const crawlerY0 = crawler.y;
    const bossY0 = boss.y;

    // Idle at 0 heat during kiln wind stays at 0 (no phantom 0.1 heat floor when coolRate > 3.5)
    stepMany(state, 30);
    expect(state.turret.heat).toBe(0);

    // At 50 heat idle during kiln wind, +3.5/s ambient heat offsets passive cooling cleanly over 60 ticks (1.0s)
    const coolRate = state.turret.spec.coolRate;
    state.turret.heat = 50;
    stepMany(state, 60);
    expect(state.turret.heat).toBeCloseTo(50 - (coolRate - 3.5), 4);

    // With suppressed cooling (coolRate=2 < 3.5), ambient wind actively raises heat at +1.5/s
    const savedCoolRate = state.turret.spec.coolRate;
    state.turret.spec = { ...state.turret.spec, coolRate: 2 };
    const heatBeforeSuppressed = state.turret.heat;
    stepMany(state, 30);
    expect(state.turret.heat - heatBeforeSuppressed).toBeCloseTo(0.75, 4);
    state.turret.spec = { ...state.turret.spec, coolRate: savedCoolRate };

    expect(crawler.y - crawlerY0).toBeCloseTo(120 * (60 * 1.05) / 60, 2);
    expect(boss.y - bossY0).toBeCloseTo(120 * 60 / 60, 2);

    // Fire during active kiln wind at hitTarget -> applies 3.00s 42 dps (50% shred) scorch burn & +0.90 crit mult
    const hitTarget = injectAsher(state, { x: 270, y: 360, speed: 0, vy: 0, hp: 600, maxHp: 600, armor: 0 });
    state.turret.spec = { ...state.turret.spec, critChance: 1.0, critMultiplier: 1.5, damage: 20, spreadRad: 0 };
    let sawCritDmg = 0;
    for (let t = 0; t < 20; t += 1) {
      const evs = stepSim(state, { holdFire: true, aimX: hitTarget.x, aimY: hitTarget.y, throttleTier: 1 });
      for (const e of evs) {
        if (e.type === 'hit' && e.targetId === hitTarget.id && e.isCrit) {
          sawCritDmg = e.damage;
        }
      }
      if (sawCritDmg > 0) break;
    }
    // Base critMultiplier 1.5 + #27 0.90 = 2.40x -> 20 * 2.40 = 48 damage!
    expect(sawCritDmg).toBeCloseTo(48, 1);
    expect(hitTarget.scorchBurnTicksLeft ?? 0).toBeGreaterThan(160);
    expect(hitTarget.scorchBurnDps).toBeCloseTo(42, 2);
    expect(hitTarget.scorchBurnArmorShred).toBeCloseTo(0.5, 4);

    // Verify scorch burn ticks down HP even WITHOUT #45 slag-contagion owned
    const hpAfterHit = hitTarget.hp;
    stepMany(state, 60);
    expect(hitTarget.hp).toBeLessThan(hpAfterHit - 36);

    // Finish remaining wind ticks and verify wind turns off cleanly
    let sawEnd = false;
    for (let t = 0; t < 200; t += 1) {
      const evs = stepSim(state, IDLE_INPUT);
      if (evs.some((e) => e.type === 'kiln_draft_wind' && e.active === false)) {
        sawEnd = true;
        break;
      }
    }
    expect(sawEnd).toBe(true);
    expect(em.kilnDraftActiveTicks).toBe(0);
    expect(em.kilnDraftCooldownTicks).toBe(540);
  });

  it('#34 铁轨双渠令: compresses non-Boss spawns onto left/right rails (175±12 / 365±12) and applies 12% mutual DR only when opposite rail has live peer within 48u (36px)', () => {
    const tideWithSwarm: TideConfig = {
      tide: 1,
      name: 'Rail Test',
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        {
          startDelayTicks: 0,
          count: 16,
          spawnIntervalTicks: 9,
          spec: {
            ...DEFAULT_ASHER_SPEC,
            maxHp: 100,
            armor: 0,
            speed: 45,
            radius: 12,
            contactDamage: 8,
            reward: 5,
          },
        },
      ],
    };
    const state = createSimState(4034, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      startTide: 5,
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(tideWithSwarm),
    });
    expect(applyUpgradeCard(state, 'tide-rail-corridor-protocol', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    const seenSpawnX = new Map<number, number>();
    for (let t = 0; t < 180; t += 1) {
      stepSim(state, IDLE_INPUT);
      for (const a of state.ashers) {
        if (!seenSpawnX.has(a.id)) {
          seenSpawnX.set(a.id, a.x);
        }
      }
    }
    expect(seenSpawnX.size).toBeGreaterThanOrEqual(12);
    let leftCount = 0;
    let rightCount = 0;
    for (const spawnX of seenSpawnX.values()) {
      const inLeft = spawnX >= 175 - 12 - 1e-6 && spawnX <= 175 + 12 + 1e-6;
      const inRight = spawnX >= 365 - 12 - 1e-6 && spawnX <= 365 + 12 + 1e-6;
      expect(inLeft || inRight).toBe(true);
      if (inLeft) leftCount += 1;
      if (inRight) rightCount += 1;
    }
    expect(leftCount).toBeGreaterThan(0);
    expect(rightCount).toBeGreaterThan(0);

    // Test mutual 12% DR vs broken DR when opposite rail peer is > 36px away
    const drState = createCombatState(4035, 'ridgebreaker');
    expect(applyUpgradeCard(drState, 'tide-rail-corridor-protocol', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    drState.turret.spec = { ...drState.turret.spec, damage: 100, critChance: 0, spreadRad: 0, fireRate: 2 };
    const leftMob = injectAsher(drState, { x: 175, y: 360, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    const rightPeer = injectAsher(drState, { x: 365, y: 390, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });

    let pairedDmg = 0;
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(drState, { holdFire: true, aimX: leftMob.x, aimY: leftMob.y, throttleTier: 1 });
      const hit = evs.find((e) => e.type === 'hit' && e.targetId === leftMob.id);
      if (hit && hit.type === 'hit') {
        pairedDmg = hit.damage;
        break;
      }
    }
    expect(pairedDmg).toBeCloseTo(88, 1);

    // Move opposite rail peer outside 36px band -> DR disappears, full 100 damage!
    rightPeer.y = 480;
    drState.turret.fireCooldown = 0;
    let soloDmg = 0;
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(drState, { holdFire: true, aimX: leftMob.x, aimY: leftMob.y, throttleTier: 1 });
      const hit = evs.find((e) => e.type === 'hit' && e.targetId === leftMob.id);
      if (hit && hit.type === 'hit') {
        soloDmg = hit.damage;
        break;
      }
    }
    expect(soloDmg).toBeCloseTo(100, 1);
  });

  it('#40 破盾定向装药: reduces shield damage efficiency to 94% and blasts a 70° 210u cone behind broken shield without recursion', () => {
    const state = createCombatState(4040, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'ballistics-shatter-breach-charge', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    state.turret.spec = { ...state.turret.spec, damage: 100, critChance: 0, spreadRad: 0, pierce: 0, knockback: 0 };

    const frontShielded = injectAsher(state, {
      x: 270, y: 420, hp: 300, maxHp: 300, shield: 100, maxShield: 100, armor: 0, speed: 0, vy: 0,
    });
    const behindTarget = injectAsher(state, {
      x: 270, y: 340, hp: 300, maxHp: 300, shield: 100, maxShield: 100, armor: 0, speed: 0, vy: 0,
    });
    const sideTarget = injectAsher(state, {
      x: 370, y: 420, hp: 300, maxHp: 300, shield: 0, maxShield: 0, armor: 0, speed: 0, vy: 0,
    });

    // Shot 1: takes 94 shield dmg (no break yet)
    let shot1Hit = false;
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(state, { holdFire: true, aimX: frontShielded.x, aimY: frontShielded.y, throttleTier: 1 });
      if (evs.some((e) => e.type === 'hit' && e.targetId === frontShielded.id)) {
        shot1Hit = true;
        break;
      }
    }
    expect(shot1Hit).toBe(true);
    expect(frontShielded.shield).toBeCloseTo(6, 1);
    expect(behindTarget.shield).toBe(100);

    // Shot 2: shatters remaining 6 shield -> triggers shatter_breach_cone (140 dmg), breaks behindTarget's shield -> ZERO recursion!
    behindTarget.shield = 20;
    const farBehind = injectAsher(state, { x: 270, y: 220, hp: 300, maxHp: 300, speed: 0, vy: 0 });
    const behindYBefore = behindTarget.y;
    let coneEvents = 0;
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(state, { holdFire: true, aimX: frontShielded.x, aimY: frontShielded.y, throttleTier: 1 });
      for (const e of evs) {
        if (e.type === 'shatter_breach_cone') {
          coneEvents += 1;
          expect(e.damage).toBeCloseTo(140, 1);
          expect(e.hitCount).toBe(1);
        }
      }
      if (coneEvents > 0) break;
    }
    expect(coneEvents).toBe(1);
    expect(behindTarget.shield).toBe(0);
    expect(behindTarget.hp).toBeLessThan(300);
    expect(behindTarget.y).toBeLessThan(behindYBefore);
    expect(sideTarget.hp).toBe(300);
    expect(farBehind.hp).toBe(300);
  });

  it('#47 跨发弧丝: penalizes same-spot (<40u) follow-up to 80%, stretches electric filament on spaced volleys (40–220u), slows & zaps without stacking overlaps', () => {
    const state = createCombatState(4047, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    state.turret.spec = { ...state.turret.spec, damage: 50, critChance: 0, spreadRad: 0, fireRate: 2, pierce: 0 };

    const leftMob = injectAsher(state, { x: 180, y: 400, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0, kbResist: 1 });
    const midMob = injectAsher(state, { x: 240, y: 400, hp: 500, maxHp: 500, armor: 0, speed: 60, vy: 60, kbResist: 0 });
    const rightMob = injectAsher(state, { x: 300, y: 400, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0, kbResist: 1 });

    let v1Dmg = 0;
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(state, { holdFire: true, aimX: leftMob.x, aimY: leftMob.y, throttleTier: 1 });
      const h = evs.find((e) => e.type === 'hit' && e.targetId === leftMob.id);
      if (h && h.type === 'hit') { v1Dmg = h.damage; break; }
    }
    expect(v1Dmg).toBeCloseTo(50, 1);

    state.turret.fireCooldown = 0;
    let v2Dmg = 0;
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(state, { holdFire: true, aimX: leftMob.x, aimY: leftMob.y, throttleTier: 1 });
      const h = evs.find((e) => e.type === 'hit' && e.targetId === leftMob.id);
      if (h && h.type === 'hit') { v2Dmg = h.damage; break; }
    }
    expect(v2Dmg).toBeCloseTo(40, 1);
    expect(state.filaments?.length ?? 0).toBe(0);

    state.turret.fireCooldown = 0;
    let spawnedFilament = false;
    let v3Dmg = 0;
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(state, { holdFire: true, aimX: rightMob.x, aimY: rightMob.y, throttleTier: 1 });
      if (evs.some((e) => e.type === 'filament_spawn')) spawnedFilament = true;
      const h = evs.find((e) => e.type === 'hit' && e.targetId === rightMob.id);
      if (h && h.type === 'hit') { v3Dmg = h.damage; break; }
    }
    expect(v3Dmg).toBeCloseTo(50, 1);
    expect(spawnedFilament).toBe(true);
    expect(state.filaments?.length).toBe(1);

    midMob.y = 400;
    const midHpBefore = midMob.hp;
    stepMany(state, 3);
    expect(midHpBefore - midMob.hp).toBeCloseTo(11, 1);
    expect(midMob.filamentSlowTicksLeft ?? 0).toBeGreaterThan(0);

    state.filaments!.push({
      id: state.nextEntityId++,
      x1: 180, y1: 400, x2: 300, y2: 400,
      remainingTicks: 96, maxTicks: 96, pulseCooldownTicks: 1, createdAtTick: state.tick - 1,
    });
    const hpAfterFirstZap = midMob.hp;
    stepMany(state, 5);
    expect(midMob.hp).toBe(hpAfterFirstZap);
  });

  it('#51 熔壳铸盾炉: converts tide-clear & card heals at 1.8x into cross-tide barrier (cap 75% maxHp, 48/tide), boosts shielded cooling +12%, halves tuning heal', () => {
    const oneMobTide: TideConfig = {
      tide: 1,
      name: 'SlagPlate Tide',
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        {
          startDelayTicks: 0,
          count: 1,
          spawnIntervalTicks: 60,
          spec: {
            ...DEFAULT_ASHER_SPEC,
            maxHp: 10,
            armor: 0,
            speed: 30,
            radius: 12,
            contactDamage: 8,
            reward: 5,
          },
        },
      ],
    };
    const state = createSimState(4051, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      startTide: 5,
      maxHp: 100,
      clearHealAmount: 0,
      enableUpgrades: false,
      tideProvider: makeStaticTideProvider(oneMobTide),
    });
    expect(applyUpgradeCard(state, 'survival-slag-plate-converter', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    expect(state.cardMods.ventBarrierMax).toBeGreaterThanOrEqual(75);

    // Damage hull to 60/100 and apply #17 armor-break salvage (3 HP heal -> 5.4 barrier, 0 HP healed!)
    state.hp = 60;
    expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty')).toBe(true);
    const shieldedMob = injectAsher(state, { x: 270, y: 400, hp: 50, maxHp: 50, shield: 10, maxShield: 10, speed: 0, vy: 0 });
    state.turret.spec = { ...state.turret.spec, damage: 40, critChance: 0, spreadRad: 0 };
    for (let t = 0; t < 25; t += 1) {
      stepSim(state, { holdFire: true, aimX: shieldedMob.x, aimY: shieldedMob.y, throttleTier: 1 });
      if (shieldedMob.shield <= 0) break;
    }
    expect(state.hp).toBe(60);
    expect(state.cardMods.ventBarrierHp).toBeCloseTo(5.4, 2);

    // Shielded cooling bonus (+12% passive cooling while ventBarrierHp > 0)
    const coolBaseline = createCombatState(4052, 'ridgebreaker');
    const coolSlag = createCombatState(4052, 'ridgebreaker');
    applyUpgradeCard(coolSlag, 'survival-slag-plate-converter', BATCH4A1_EXPANSION_CARDS);
    coolBaseline.turret.heat = 50;
    coolSlag.turret.heat = 50;
    coolSlag.cardMods.ventBarrierHp = 20;
    stepMany(coolBaseline, 60);
    stepMany(coolSlag, 60);
    const baseCooled = 50 - coolBaseline.turret.heat;
    const slagCooled = 50 - coolSlag.turret.heat;
    expect(slagCooled / baseCooled).toBeCloseTo(1.06, 2);

    // Field tuning hull_repair heals at 50% only
    const hullRepairTuning = FIELD_TUNINGS.find((t) => t.effect.kind === 'hull_repair')!;
    expect(hullRepairTuning).toBeDefined();
    const expectedHalf =
      hullRepairTuning.effect.kind === 'hull_repair' ? hullRepairTuning.effect.instantRepair * 0.5 : 0;
    const hpBeforeTuning = state.hp;
    expect(applyFieldTuning(state, hullRepairTuning.id)).toBe(true);
    expect(state.hp - hpBeforeTuning).toBeCloseTo(expectedHalf, 2);

    // Clear tide 5 -> tide-clear auto repair converts at 1.8x & persists into Tide 6!
    const hpBeforeClear = state.hp;
    const barBeforeClear = state.cardMods.ventBarrierHp;
    for (let t = 0; t < 240; t += 1) {
      stepSim(state, { holdFire: true, aimX: state.ashers[0]?.x ?? 270, aimY: state.ashers[0]?.y ?? 200, throttleTier: 1 });
      if (state.tide >= 6) break;
    }
    expect(state.tide).toBe(6);
    expect(state.hp).toBe(hpBeforeClear);
    expect(state.cardMods.ventBarrierHp).toBeGreaterThan(barBeforeClear + 10);
    expect(state.expansionMods!.slagPlateBarrierConvertedInTide).toBe(0);
  });

  it('maintains deterministic JSON round-trip and identical hashSimState across all 5 Batch 4A cards', () => {
    const runWithAll = (roundTripAt: number): string => {
      const s = createCombatState(4099, 'ridgebreaker');
      for (const card of BATCH4A1_EXPANSION_CARDS) {
        applyUpgradeCard(s, card.id, BATCH4A1_EXPANSION_CARDS);
      }
      injectAsher(s, { x: 175, y: 380, hp: 500, maxHp: 500, shield: 80, maxShield: 80, speed: 20, vy: 20 });
      injectAsher(s, { x: 365, y: 390, hp: 500, maxHp: 500, shield: 80, maxShield: 80, speed: 20, vy: 20 });
      let cur = s;
      for (let t = 0; t < 180; t += 1) {
        if (t === roundTripAt) {
          cur = JSON.parse(JSON.stringify(cur)) as SimState;
        }
        const target = cur.ashers[t % Math.max(1, cur.ashers.length)];
        stepSim(cur, {
          holdFire: true,
          aimX: target?.x ?? 270,
          aimY: target?.y ?? 350,
          throttleTier: 1,
        });
      }
      return hashSimState(cur);
    };
    const hDirect = runWithAll(-1);
    const hRoundTrip = runWithAll(90);
    expect(hRoundTrip).toBe(hDirect);
  });

  it('[a21ba25e #1 P0 & #2 P1] #40 compacts cone kills during projectile sweep, excludes non-regular sources from 86% shield penalty, and fires on Boss tether shield break', () => {
    const state = createCombatState(4101, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'ballistics-shatter-breach-charge', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    state.turret.spec = { ...state.turret.spec, damage: 100, critChance: 0, spreadRad: 0, pierce: 0, knockback: 0 };

    // Front target survives shield break (hp=500, shield=50); behind target dies from #40 cone (hp=40, shield=0)
    const front = injectAsher(state, { x: 270, y: 420, hp: 500, maxHp: 500, shield: 50, maxShield: 100, armor: 0, speed: 0, vy: 0 });
    const fragileBehind = injectAsher(state, { x: 270, y: 340, hp: 40, maxHp: 40, shield: 0, maxShield: 0, armor: 0, speed: 0, vy: 0 });
    let sawCone = false;
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(state, { holdFire: true, aimX: front.x, aimY: front.y, throttleTier: 1 });
      if (evs.some((e) => e.type === 'shatter_breach_cone')) {
        sawCone = true;
        break;
      }
    }
    expect(sawCone).toBe(true);
    // P0 check: killed corpse MUST be compacted immediately out of state.ashers!
    expect(state.ashers.some((a) => a.id === fragileBehind.id)).toBe(false);
    expect(state.ashers.every((a) => a.hp > 0)).toBe(true);

    // P1 check: non-regular sources (e.g. #40's own shatter_breach_cone and BurnZone DoT) MUST NOT suffer the 86% shield penalty!
    const state2 = createCombatState(4102, 'ridgebreaker');
    expect(applyUpgradeCard(state2, 'ballistics-shatter-breach-charge', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    state2.turret.spec = { ...state2.turret.spec, damage: 100, critChance: 0, spreadRad: 0, pierce: 0, knockback: 0 };
    const front2 = injectAsher(state2, { x: 270, y: 420, hp: 500, maxHp: 500, shield: 50, maxShield: 100, armor: 0, speed: 0, vy: 0 });
    const shieldedBehind = injectAsher(state2, { x: 270, y: 340, hp: 500, maxHp: 500, shield: 200, maxShield: 200, armor: 0, speed: 0, vy: 0 });
    for (let t = 0; t < 25; t += 1) {
      const evs = stepSim(state2, { holdFire: true, aimX: front2.x, aimY: front2.y, throttleTier: 1 });
      if (evs.some((e) => e.type === 'shatter_breach_cone')) break;
    }
    // Cone damage = 140 -> full 140 shield damage (NOT 140 * 0.94 = 131.6)!
    expect(200 - shieldedBehind.shield).toBeCloseTo(140, 1);

    // P1 check: BurnZone DoT also deals full 100% shield damage (not 86%)
    const state3 = createCombatState(4103, 'ridgebreaker');
    expect(applyUpgradeCard(state3, 'ballistics-shatter-breach-charge', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    const burnMob = injectAsher(state3, { x: 270, y: 360, hp: 500, maxHp: 500, shield: 200, maxShield: 200, armor: 0, speed: 0, vy: 0 });
    state3.burnZones.push({ id: 9991, x: 270, y: 360, radius: 60, dps: 60, armorShred: 0, remainingTicks: 60, maxTicks: 60, createdAtTick: 0 });
    stepMany(state3, 60);
    expect(200 - burnMob.shield).toBeCloseTo(60, 1);

    // P1 check: killing a Boss tether escort that collapses the Boss's shield MUST also fire #40 shatter_breach_cone!
    const state4 = createCombatState(4110, 'ridgebreaker');
    expect(applyUpgradeCard(state4, 'ballistics-shatter-breach-charge', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    state4.turret.spec = { ...state4.turret.spec, damage: 500, critChance: 0, spreadRad: 0, projectileSpeed: 30_000, pierce: 0, knockback: 0 };
    const boss = injectAsher(state4, {
      x: 270, y: 340, hp: 3000, maxHp: 3000, shield: 25, maxShield: 120,
      isBoss: true, entranceComplete: true, tidebringerId: 'tidebringer-ironspine',
      activeTetherCount: 1, shieldTetherReduction: 0.35,
      speed: 0, vy: 0,
    });
    const escort = injectAsher(state4, {
      x: 340, y: 420, hp: 20, maxHp: 20, shield: 0, maxShield: 0,
      speed: 0, vy: 0, summonerBossId: boss.id,
    });
    const behindBoss = injectAsher(state4, { x: 270, y: 260, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    const evsTether = stepSim(state4, { holdFire: true, aimX: escort.x, aimY: escort.y, throttleTier: 1 });
    expect(boss.shield).toBe(0);
    expect(evsTether.some((e) => e.type === 'shatter_breach_cone' && e.targetId === boss.id)).toBe(true);
    expect(behindBoss.hp).toBeLessThan(500);
  });

  it('[a21ba25e #3 P1 / R82-1] #27 scorch burn stays synchronized on the final wind tick and deduplicates with BurnZones to Math.max(zoneDps, scorchDps)', () => {
    const state = createCombatState(4104, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'tide-kiln-draft-bellows', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    const kilnEff = BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows']!.ruleHook.effects[0]!;
    expect(kilnEff.kind).toBe('kiln_draft_bellows_tide');
    const kilnBurnDps = kilnEff.kind === 'kiln_draft_bellows_tide' ? kilnEff.burnDps : 0;
    // Activate kiln wind with 1 tick left to verify final-tick fire + impact sync
    state.expansionMods!.kilnDraftCooldownTicks = 0;
    state.expansionMods!.kilnDraftActiveTicks = 1;
    state.turret.spec = { ...state.turret.spec, damage: 20, critChance: 0, spreadRad: 0, projectileSpeed: 50_000, knockback: 0 };
    const mob = injectAsher(state, { x: 270, y: 360, hp: 600, maxHp: 600, armor: 0, speed: 0, vy: 0 });
    // Fire on final wind tick (instant hit projectile): MUST apply #27 scorch burn on impact!
    stepSim(state, { holdFire: true, aimX: mob.x, aimY: mob.y, throttleTier: 1 });
    expect(mob.scorchBurnTicksLeft ?? 0).toBeGreaterThan(100);
    expect(mob.scorchBurnFromZone).toBeUndefined();

    // Place a 30 DPS BurnZone right on mob: total burn DPS MUST deduplicate to Math.max(30, kilnBurnDps), NOT stack additively!
    const zoneDps = 30;
    state.burnZones.push({ id: 9992, x: mob.x, y: mob.y, radius: 60, dps: zoneDps, armorShred: 0, remainingTicks: 60, maxTicks: 60, createdAtTick: state.tick });
    const hpBefore = mob.hp;
    stepMany(state, 60);
    expect(hpBefore - mob.hp).toBeCloseTo(Math.max(zoneDps, kilnBurnDps), 3);
  });

  it('[a21ba25e #4 P1] #47 evaluates same-spot penalty per hit against previous volley anchor (no multi-pellet leak), links tidereel return pass, and #45 contagion spreads filament slow', () => {
    const state = createCombatState(4105, 'mawbore');
    expect(applyUpgradeCard(state, 'chassis-twin-beam-filament', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    state.turret.spec = { ...state.turret.spec, damage: 50, critChance: 0, spreadRad: 0.111, heatSpreadRad: 0, projectileCount: 2, projectileSpeed: 30_000, knockback: 0, optimalRangeMax: 2000, farRangeDamageMult: 1 };
    // Prime previous volley anchor (volley #1) at (270, 500); advance shotsFired so next volley is #2
    state.turret.shotsFired = 1;
    state.expansionMods!.filamentLastHitX = 270;
    state.expansionMods!.filamentLastHitY = 500;
    state.expansionMods!.filamentLastHitTick = state.tick;
    state.expansionMods!.filamentLastVolleyId = 1;

    // Two targets in the next volley: one AT the previous anchor (270, 500 -> same-spot 0.80x) and one FAR (350, 500 -> 80px away, 1.00x)
    const sameSpotMob = injectAsher(state, { x: 270, y: 500, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0, radius: 22 });
    const farMob = injectAsher(state, { x: 350, y: 500, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0, radius: 22 });
    // Aim between them so the two pellets hit both mobs in the same volley
    const evs = stepSim(state, { holdFire: true, aimX: 310, aimY: 500, throttleTier: 1 });
    const sameHit = evs.find((e) => e.type === 'hit' && e.targetId === sameSpotMob.id);
    const farHit = evs.find((e) => e.type === 'hit' && e.targetId === farMob.id);
    expect(sameHit && sameHit.type === 'hit' ? sameHit.damage : 0).toBeCloseTo(40, 1);
    expect(farHit && farHit.type === 'hit' ? farHit.damage : 0).toBeCloseTo(50, 1);

    // tidereel return pass that is the first hit of Volley 1 still anchors and stretches a filament to Volley 2 (without 1-shot self-link!)
    const reelState = createCombatState(4109, 'tidereel');
    expect(applyUpgradeCard(reelState, 'chassis-twin-beam-filament', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    reelState.turret.spec = { ...reelState.turret.spec, damage: 40, critChance: 0, spreadRad: 0, knockback: 0 };
    let injectedReturnMob = false;
    let firedVolley2 = false;
    let sawReelFilament = false;
    for (let t = 0; t < 240; t += 1) {
      const blade = reelState.projectiles[0];
      if (!injectedReturnMob && blade && blade.bladePhase === 'return') {
        injectAsher(reelState, { x: 270, y: 630, hp: 600, maxHp: 600, armor: 0, speed: 0, vy: 0, radius: 22 });
        injectedReturnMob = true;
      }
      const shouldFireV2 = injectedReturnMob && !firedVolley2 && (reelState.expansionMods?.filamentLastVolleyId ?? 0) > 0 && reelState.turret.fireCooldown <= 0;
      if (shouldFireV2) {
        injectAsher(reelState, { x: 350, y: 540, hp: 600, maxHp: 600, armor: 0, speed: 0, vy: 0, radius: 22 });
        firedVolley2 = true;
      }
      const rEvs = stepSim(reelState, {
        holdFire: t === 0 || shouldFireV2,
        aimX: shouldFireV2 ? 350 : 270,
        aimY: shouldFireV2 ? 540 : 480,
        throttleTier: 1,
      });
      if (rEvs.some((e) => e.type === 'filament_spawn')) {
        sawReelFilament = true;
        break;
      }
    }
    expect(injectedReturnMob).toBe(true);
    expect(firedVolley2).toBe(true);
    expect(sawReelFilament).toBe(true);

    // #45 contagion spreads #47 filamentSlowTicksLeft on kill
    const contState = createCombatState(4106, 'ridgebreaker');
    expect(applyUpgradeCard(contState, 'chassis-twin-beam-filament', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    expect(applyUpgradeCard(contState, 'ballistics-slag-contagion', [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS])).toBe(true);
    contState.turret.spec = { ...contState.turret.spec, damage: 200, critChance: 0, spreadRad: 0, projectileSpeed: 30_000, pierce: 0, knockback: 0 };
    const dying = injectAsher(contState, { x: 270, y: 400, hp: 10, maxHp: 100, speed: 0, vy: 0, filamentSlowTicksLeft: 20, filamentSlowSpeedMult: 0.75 });
    const neighbor = injectAsher(contState, { x: 300, y: 400, hp: 500, maxHp: 500, speed: 0, vy: 0 });
    stepSim(contState, { holdFire: true, aimX: dying.x, aimY: dying.y, throttleTier: 1 });
    expect(neighbor.filamentSlowTicksLeft ?? 0).toBeGreaterThan(0);
  });

  it('[a21ba25e #5 P1] #34 mutual DR requires real dual-rail horizontal separation (>= 60px) so center-stacked mobs do not retain 22% DR', () => {
    const state = createCombatState(4107, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'tide-rail-corridor-protocol', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    state.turret.spec = { ...state.turret.spec, damage: 100, critChance: 0, spreadRad: 0, projectileSpeed: 30_000, pierce: 0, knockback: 0 };
    // Funneled shoulder-to-shoulder at center (x=268 and x=272 -> dx=4px < 60px) MUST NOT get 22% dual-rail DR!
    const leftCenter = injectAsher(state, { x: 268, y: 380, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    injectAsher(state, { x: 272, y: 380, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    const evs = stepSim(state, { holdFire: true, aimX: leftCenter.x, aimY: leftCenter.y, throttleTier: 1 });
    const h = evs.find((e) => e.type === 'hit' && e.targetId === leftCenter.id);
    expect(h && h.type === 'hit' ? h.damage : 0).toBeCloseTo(100, 1);
  });

  it('[a21ba25e #6 P1] #51 conflicts with #16/#49/#50 barrier engines and does not let #14 farm barrier at full hull HP', () => {
    const pool = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS];
    for (const conflictId of ['survival-emergency-purge-shield', 'survival-aegis-discharge', 'survival-kinetic-bulwark-slam']) {
      const s = createCombatState(4108, 'ridgebreaker');
      expect(applyUpgradeCard(s, 'survival-slag-plate-converter', pool)).toBe(true);
      expect(applyUpgradeCard(s, conflictId, pool)).toBe(false);
    }
    // #14 field repair MUST NOT farm barrier when hull HP is already full (100/100)
    const fullHp = createCombatState(4109, 'ridgebreaker');
    expect(applyUpgradeCard(fullHp, 'survival-slag-plate-converter', pool)).toBe(true);
    expect(applyUpgradeCard(fullHp, 'survival-recoil-bulwark', pool)).toBe(true);
    injectAsher(fullHp, { x: 270, y: 400, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
    stepSim(fullHp, { holdFire: true, aimX: 270, aimY: 400, throttleTier: 1 }); // arm hasFiredInTide
    fullHp.cardMods.ventBarrierHp = 0;
    fullHp.hp = fullHp.maxHp;
    stepMany(fullHp, 180);
    expect(fullHp.cardMods.ventBarrierHp).toBe(0);

    // When hull IS damaged (80/100), #14 converts to 1.8x barrier (0 HP healed!)
    fullHp.hp = fullHp.maxHp - 20;
    fullHp.cardMods.fieldRepairHoldTicks = 0;
    stepMany(fullHp, 180);
    expect(fullHp.hp).toBe(fullHp.maxHp - 20);
    expect(fullHp.cardMods.ventBarrierHp).toBeGreaterThan(2);
  });

  it('[30f2208f #1 P1] #45 2-hop zone burn contagion preserves BurnZone deduplication (no 2x BurnZone DPS) and keeps scorchBurnFromZone undefined when #27 is unowned', () => {
    const state = createCombatState(4201, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'ballistics-ember-detonator', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-slag-contagion', ALL_UPGRADE_CARDS)).toBe(true);
    state.turret.spec = { ...state.turret.spec, damage: 200, critChance: 0, spreadRad: 0, projectileSpeed: 30_000, pierce: 0, knockback: 0 };

    // Hop 1: A dies inside a 30 DPS BurnZone -> spreads zone burn to B outside the zone
    const mobA = injectAsher(state, { x: 200, y: 400, hp: 10, maxHp: 100, armor: 0, speed: 0, vy: 0 });
    injectAsher(state, { x: 260, y: 400, hp: 10, maxHp: 100, armor: 0, speed: 0, vy: 0 });
    const mobC = injectAsher(state, { x: 320, y: 400, hp: 600, maxHp: 600, armor: 0, speed: 0, vy: 0 });
    state.burnZones.push({ id: 8801, x: 200, y: 400, radius: 30, dps: 30, armorShred: 0, remainingTicks: 120, maxTicks: 120, createdAtTick: 0 });
    state.burnZones.push({ id: 8802, x: 320, y: 400, radius: 30, dps: 30, armorShred: 0, remainingTicks: 120, maxTicks: 120, createdAtTick: 0 });

    // Kill A (hop 1 spreads to B, blight kills B -> hop 2 spreads to C inside BurnZone #8802!)
    stepSim(state, { holdFire: true, aimX: mobA.x, aimY: mobA.y, throttleTier: 1 });
    expect(mobC.scorchBurnTicksLeft ?? 0).toBeGreaterThan(0);
    // Pre-Batch-4 build without #27 MUST NOT pollute scorchBurnFromZone (keeps hash & dedup invariant)
    expect(mobC.scorchBurnFromZone).toBeUndefined();
    // Over 60 ticks inside 30 DPS BurnZone, C MUST take ~30 damage (deduped), NOT ~60 (2x BurnZone double-dip)!
    const hpBefore = mobC.hp;
    stepMany(state, 60);
    expect(hpBefore - mobC.hp).toBeLessThan(36);
    expect(hpBefore - mobC.hp).toBeGreaterThan(24);
  });

  it('[30f2208f #7 P2] #40 excludes native overheat blast & corpse shrapnel from 94% shield penalty, #54 lists #51 conflict, and #27 copy clarifies 10.0s calm interval', () => {
    // 1. Native overheat blast (#04) MUST deal full 100% shield damage (not 94%) when #40 is owned
    const ohState = createCombatState(4202, 'ridgebreaker');
    expect(applyUpgradeCard(ohState, 'chassis-overheat-blast', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(ohState, 'ballistics-shatter-breach-charge', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    const shMob = injectAsher(ohState, { x: 270, y: 740, hp: 500, maxHp: 500, shield: 300, maxShield: 300, armor: 0, speed: 0, vy: 0 });
    ohState.turret.heat = ohState.turret.spec.maxHeat - 1;
    stepSim(ohState, { holdFire: true, aimX: 120, aimY: 200, throttleTier: 3 });
    const ohBlastDmg = ohState.cardMods.overheatBlastDamage;
    expect(300 - shMob.shield).toBeCloseTo(ohBlastDmg, 1);

    // 2. Native corpse shrapnel (#10) MUST deal full 100% shield damage (not 94%)
    const shrapState = createCombatState(4203, 'ridgebreaker');
    expect(applyUpgradeCard(shrapState, 'ballistics-shrapnel-deathburst', ALL_UPGRADE_CARDS)).toBe(true);
    expect(applyUpgradeCard(shrapState, 'ballistics-shatter-breach-charge', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    shrapState.turret.spec = { ...shrapState.turret.spec, damage: 100, critChance: 0, spreadRad: 0, projectileSpeed: 30_000, pierce: 0, knockback: 0 };
    const dyingMob = injectAsher(shrapState, { x: 270, y: 400, hp: 10, maxHp: 400, armor: 0, speed: 0, vy: 0 });
    const nearbyShield = injectAsher(shrapState, { x: 295, y: 400, hp: 500, maxHp: 500, shield: 300, maxShield: 300, armor: 0, speed: 0, vy: 0 });
    stepSim(shrapState, { holdFire: true, aimX: dyingMob.x, aimY: dyingMob.y, throttleTier: 1 });
    const expectedShrap = 400 * shrapState.cardMods.corpseShrapnelMaxHpRatio;
    expect(300 - nearbyShield.shield).toBeCloseTo(expectedShrap, 1);

    // 3. #54 copy documents conflict with #51 熔壳铸盾炉, and #27 copy clarifies 9.0s interval
    const card27 = BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows']!;
    expect(card27.ruleHook.ruleChangeSummary).toContain('间隔 9.0 秒');
    expect(getCardVisualMeta(card27.id)!.detailSummary).toContain('间隔 9 秒');
    expect(getCardVisualMeta('survival-thermal-shield-capacitor')!.detailSummary).toContain('熔壳铸盾炉');
  });

  it('[f284f719 #1 P0 / #2 P0 / #6 P1 / #7 P2] closes #27 burn-source leak, #22+#58+#51 cooling lock & Tier-1 net-heat positive, #25 wind parity, and conflict/copy guards', () => {
    const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, ...BATCH4B1_EXPANSION_CARDS, ...BATCH4B2_EXPANSION_CARDS];

    // #1 [P0]: #27 kiln-draft-bellows applies scorchBurn DoT (NOT BurnZone) -> MUST NOT unlock #37 scorch-fuel-air on non-cinderlob!
    const burnGateState = createCombatState(4301, 'ridgebreaker');
    burnGateState.tide = 5;
    expect(applyUpgradeCard(burnGateState, 'tide-kiln-draft-bellows', fullPool)).toBe(true);
    expect(applyUpgradeCard(burnGateState, 'ballistics-scorch-fuel-air', fullPool)).toBe(false);
    // #27 MUST still unlock #45 slag-contagion as a status source
    expect(applyUpgradeCard(burnGateState, 'ballistics-slag-contagion', fullPool)).toBe(true);

    // #2 [P0]: #22 Redline locks passive cooling strictly to base coolRate (blocks BOTH #58 flat cool AND #51 >1x boost!)
    const lockState = createCombatState(4302, 'tidereel');
    expect(applyUpgradeCard(lockState, 'chassis-redline-governor', fullPool)).toBe(true);
    expect(applyUpgradeCard(lockState, 'chassis-thermal-sink-tower', fullPool)).toBe(true);
    expect(applyUpgradeCard(lockState, 'survival-slag-plate-converter', fullPool)).toBe(true);
    lockState.cardMods.ventBarrierMax = 80;
    lockState.cardMods.ventBarrierHp = 50;
    // Deploy 2 thermal sink towers
    for (let k = 0; k < 2; k += 1) {
      lockState.expansionMods!.thermalSinkCooldownTicks = 0;
      lockState.turret.heat = lockState.turret.spec.maxHeat * 0.78;
      stepSim(lockState, IDLE_INPUT);
    }
    expect(lockState.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(2);
    // Inside Redline (0.78 * maxHeat): passive cooling MUST equal base coolRate (20.2 / 60), NOT (20.2 + 3.0) * 1.12 / 60!
    const baseCool = lockState.turret.spec.coolRate;
    const redlineHeat = lockState.turret.spec.maxHeat * 0.78;
    lockState.turret.heat = redlineHeat;
    stepSim(lockState, IDLE_INPUT);
    expect(redlineHeat - lockState.turret.heat).toBeCloseTo(baseCool / 60, 4);

    // #2 [P0]: Even WITHOUT #22, #58 (2 towers) + #51 (shielded) MUST stay strictly Net-Heat Positive at bare Tier-1 across ALL 6 turrets!
    for (const tid of ['ridgebreaker', 'ashrain', 'cinderlob', 'mawbore', 'ashlance', 'tidereel'] as const) {
      const s = createCombatState(4310, tid);
      expect(applyUpgradeCard(s, 'chassis-thermal-sink-tower', fullPool)).toBe(true);
      expect(applyUpgradeCard(s, 'survival-slag-plate-converter', fullPool)).toBe(true);
      s.cardMods.ventBarrierMax = 80;
      s.cardMods.ventBarrierHp = 50;
      for (let k = 0; k < 2; k += 1) {
        s.expansionMods!.thermalSinkCooldownTicks = 0;
        s.turret.heat = s.turret.spec.maxHeat * 0.78;
        stepSim(s, IDLE_INPUT);
      }
      const h0 = s.turret.spec.maxHeat * 0.5;
      s.turret.heat = h0;
      stepSim(s, IDLE_INPUT);
      const effectiveCoolPerSec = (h0 - s.turret.heat) * 60;
      const tier1HeatPerSec = s.turret.spec.fireRate * s.turret.spec.heatPerShot;
      expect(tier1HeatPerSec - effectiveCoolPerSec, `${tid} #58(2)+#51 bare Tier-1 net heat must be > 0`).toBeGreaterThan(0.2);
    }

    // #6 [P1]: #25 slag-bleed-cooler scorch band DPS during #27 kiln wind MUST NOT silently drop by -9 DPS
    const sNoWind = createCombatState(4320, 'ridgebreaker');
    const sWithWind = createCombatState(4320, 'ridgebreaker');
    expect(applyUpgradeCard(sNoWind, 'chassis-slag-bleed-cooler', fullPool)).toBe(true);
    expect(applyUpgradeCard(sWithWind, 'chassis-slag-bleed-cooler', fullPool)).toBe(true);
    expect(applyUpgradeCard(sWithWind, 'tide-kiln-draft-bellows', fullPool)).toBe(true);
    const m1 = injectAsher(sNoWind, { x: 270, y: 740, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    const m2 = injectAsher(sWithWind, { x: 270, y: 740, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    sNoWind.turret.heat = 60;
    sWithWind.turret.heat = 60;
    sWithWind.expansionMods!.kilnDraftCooldownTicks = 0;
    sWithWind.expansionMods!.kilnDraftActiveTicks = 300;
    stepMany(sNoWind, 60);
    stepMany(sWithWind, 60);
    expect(500 - m2.hp).toBeCloseTo(500 - m1.hp, 1);

    // #7 [P2] / [Sys-0924 #3]: #34 drops corridor_geometry (allows #01+#34) while keeping #18 conflict, #54 symmetric #51 conflict, #41 Boss cap copy
    const card34 = BATCH4A1_CARD_BY_ID['tide-rail-corridor-protocol']!;
    expect(card34.draftPolicy.exclusiveGroup).toBeUndefined();
    expect(card34.draftPolicy.conflictsWithCardIds).toContain('tide-narrow-choke');
    const card54 = BATCH4B1_CARD_BY_ID['survival-thermal-shield-capacitor']!;
    expect(card54.draftPolicy.conflictsWithCardIds).toContain('survival-slag-plate-converter');
    const card41 = BATCH4B1_CARD_BY_ID['tide-volatile-ashfall']!;
    expect(card41.ruleHook.ruleChangeSummary).toContain('2 倍');
    expect(getCardVisualMeta(card41.id)!.detailSummary).toContain('2 倍');
  });

  it('[f284f719-R2 #1 P0] #51+#17 charges exact partial converted raw heal (not full allowedHeal) against #314 maxHealPerTide=12', () => {
    const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, ...BATCH4B1_EXPANSION_CARDS, ...BATCH4B2_EXPANSION_CARDS];
    const s = createCombatState(4401, 'ridgebreaker');
    s.tide = 5;
    s.maxHp = 100;
    s.hp = 100;
    expect(applyUpgradeCard(s, 'survival-slag-plate-converter', fullPool)).toBe(true);
    expect(applyUpgradeCard(s, 'tide-armor-salvage-bounty', fullPool)).toBe(true);
    // Barrier cap = 75 (0.75 * 100), room = 0.9 -> convMult 1.8 consumes 0.5 raw heal (NOT 3.0!)
    s.cardMods.ventBarrierMax = 75;
    s.cardMods.ventBarrierHp = 74.1;
    s.cardMods.salvageHullHealUsedInTide = 0;
    s.turret.spec = { ...s.turret.spec, damage: 60, critChance: 0, spreadRad: 0, heatSpreadRad: 0 };
    injectAsher(s, { id: 94401, x: TURRET_X, y: 600, hp: 500, maxHp: 500, shield: 10, maxShield: 10, armor: 0, speed: 0, vy: 0 });
    stepMany(s, 30, { aimX: TURRET_X, aimY: 600, holdFire: true });
    expect(s.cardMods.ventBarrierHp).toBeCloseTo(75, 2);
    expect(s.cardMods.salvageHullHealUsedInTide).toBeCloseTo(0.5, 2);
    // Drain barrier and break 4 more shields -> remaining 11.5 raw budget yields 20.7 barrier (not truncated at 9.0 -> 16.2!)
    s.cardMods.ventBarrierHp = 0;
    s.ashers.length = 0;
    for (let k = 0; k < 4; k += 1) {
      s.ashers.length = 0;
      injectAsher(s, { id: 94410 + k, x: TURRET_X, y: 600, hp: 500, maxHp: 500, shield: 10, maxShield: 10, armor: 0, speed: 0, vy: 0 });
      stepMany(s, 35, { aimX: TURRET_X, aimY: 600, holdFire: true });
    }
    expect(s.cardMods.salvageHullHealUsedInTide).toBeCloseTo(12, 2);
    expect(s.cardMods.ventBarrierHp).toBeCloseTo(20.7, 2);
  });

  it('[f284f719-R2 #2 P1] #60 barricade slow stays continuous across tick boundary (no 1-tick blink) and triggers #45 slag contagion', () => {
    const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, ...BATCH4B1_EXPANSION_CARDS, ...BATCH4B2_EXPANSION_CARDS];
    const s = createCombatState(4402, 'ridgebreaker');
    s.tide = 5;
    expect(applyUpgradeCard(s, 'tide-gravity-barricade-rig', fullPool)).toBe(true);
    // Grant a status source (#27) so #45 is eligible, without applying any other status to the victim
    expect(applyUpgradeCard(s, 'tide-kiln-draft-bellows', fullPool)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-contagion', fullPool)).toBe(true);
    // Place victim inside left barricade (160, 480) slow aura & a neighbor 50px away outside slow aura check via HP drop
    const victim = injectAsher(s, { id: 94421, x: 160, y: 440, hp: 10, maxHp: 100, armor: 0, speed: 0, vy: 0 });
    const neighbor = injectAsher(s, { id: 94422, x: 215, y: 440, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    // Step 1 idle tick so barricade field marks victim (must be >= 2 ticks so next tick's stepExpansionTickTimers leaves >= 1!)
    stepSim(s, IDLE_INPUT);
    expect(victim.barricadeSlowTicksLeft ?? 0).toBeGreaterThanOrEqual(2);
    // On the very next tick, kill victim via scorch-free lethal shot in stepTurret (BEFORE stepDeployablesExpansion runs!)
    // Use non-zero burnZone or direct shot: fire from turret at victim so stepTurret fires before stepDeployablesExpansion
    s.turret.spec = { ...s.turret.spec, projectileSpeed: 20_000, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0 };
    let sawContagion = false;
    for (let t = 0; t < 4; t += 1) {
      const evs = stepSim(s, { aimX: victim.x, aimY: victim.y, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'slag_contagion')) sawContagion = true;
    }
    expect(sawContagion, '#60-slowed victim death must trigger #45 slag_contagion').toBe(true);
    expect(neighbor.hp).toBeLessThan(500);
    expect(neighbor.barricadeSlowTicksLeft ?? 0).toBeGreaterThan(0);
  });

  it('[f284f719-R2 #3 P1] post-#333 onboarding T3 lookup resolves Batch 4 cards & T1 demotes #54/#51 traps', () => {
    const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, ...BATCH4B1_EXPANSION_CARDS, ...BATCH4B2_EXPANSION_CARDS];
    // Part A: Player owns staged #54 as their sole rule card; rolling T3 onboarding draft against live 50-card pool (missing #54!)
    // MUST still recognize #54 via lookupAnyKnownCardDef and include a #54 synergy or shield-archetype anchor in every seed!
    const shieldOrSynergyIds = new Set(
      ALL_UPGRADE_CARDS.filter((c) => {
        const meta = getCardVisualMeta(c.id);
        return meta?.archetype === 'shield' || (meta?.synergyPartnerIds.includes('survival-thermal-shield-capacitor') ?? false);
      }).map((c) => c.id),
    );
    for (let seed = 4430; seed < 4450; seed += 1) {
      const s = createSimState(seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
        enableUpgrades: true,
        enableOnboardingT3Draft: true,
        upgradeCards: ALL_UPGRADE_CARDS,
        tideProvider: makeStaticTideProvider(makeDormantTideConfig()),
      });
      s.tide = 3;
      s.phase = 'intermission';
      expect(applyUpgradeCard(s, 'survival-thermal-shield-capacitor', fullPool)).toBe(true);
      const choices = rollUpgradeChoices(s, 3, ALL_UPGRADE_CARDS);
      expect(choices.length).toBe(3);
      expect(
        choices.some((c) => shieldOrSynergyIds.has(c.id)),
        `seed ${seed} T3 onboarding draft for #54 must include a shield/synergy anchor, got ${choices.map((c) => c.id).join(',')}`,
      ).toBe(true);
    }

    // Part B: T1 onboarding draft with 3 non-bucket minTide:1 safe cards + #54 MUST demote #54 to trapRemainder (0 picks when >=3 safe exist)
    const safeMinTide1 = [
      ALL_UPGRADE_CARDS.find((c) => c.id === 'chassis-cold-bore-chamber')!,
      ALL_UPGRADE_CARDS.find((c) => c.id === 'ballistics-gravity-tether')!,
      ALL_UPGRADE_CARDS.find((c) => c.id === 'ballistics-overkill-concussion')!,
      BATCH4B1_CARD_BY_ID['survival-thermal-shield-capacitor']!,
    ];
    for (let seed = 4460; seed < 4480; seed += 1) {
      const s = createSimState(seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
        enableUpgrades: true,
        enableOnboardingT1Draft: true,
        upgradeCards: safeMinTide1,
        tideProvider: makeStaticTideProvider(makeDormantTideConfig()),
      });
      s.tide = 1;
      s.phase = 'intermission';
      const choices = rollUpgradeChoices(s, 3, safeMinTide1);
      expect(choices.map((c) => c.id)).not.toContain('survival-thermal-shield-capacitor');
    }
  });

  it('[f284f719-R2 #4 P1] #07 hover detailSummary includes Law 3 (+50%) and docs/CARDS.md matches all 10 Batch 4 V3 oneLiners & specs', () => {
    const meta07 = getCardVisualMeta('chassis-cold-bore-chamber')!;
    expect(meta07.detailSummary).toContain('终烬三律 +50%');
    expect(meta07.detailSummary.length).toBeLessThanOrEqual(165);

    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const allB4 = [...BATCH4A1_EXPANSION_CARDS, ...BATCH4B1_EXPANSION_CARDS, ...BATCH4B2_EXPANSION_CARDS];
    for (const card of allB4) {
      expect(doc, `docs/CARDS.md must contain exact V3 oneLiner for ${card.id}`).toContain(card.oneLiner);
    }
    const sec27 = doc.slice(doc.indexOf('#### #27 `tide-kiln-draft-bellows`'), doc.indexOf('### 2.2'));
    const sec58 = doc.slice(doc.indexOf('#### #58 `chassis-thermal-sink-tower`'), doc.indexOf('#### #59'));
    expect(sec27).not.toContain('DPS');
    expect(sec58).not.toContain('DPS');
  });

  it('[f284f719-R2 #5 P2] #55 shoulder lead-intercept accounts for #27 kiln wind speed & #47 does not retain stale expired filamentSlowSpeedMult', () => {
    const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, ...BATCH4B1_EXPANSION_CARDS, ...BATCH4B2_EXPANSION_CARDS];
    // Part A: #55 shoulder autocannon lead intercept with #27 wind active (+8% non-boss speed) leads further down-road
    const mk55 = (windActive: boolean) => {
      const s = createCombatState(4490, 'ridgebreaker');
      s.tide = 5;
      expect(applyUpgradeCard(s, 'chassis-shoulder-autocannon', fullPool)).toBe(true);
      expect(applyUpgradeCard(s, 'tide-kiln-draft-bellows', fullPool)).toBe(true);
      s.expansionMods!.shoulderAmmoCharges = 6;
      s.expansionMods!.kilnDraftActiveTicks = windActive ? 240 : 0;
      s.expansionMods!.kilnDraftCooldownTicks = 600;
      injectAsher(s, { id: 94491, x: 270, y: 560, hp: 500, maxHp: 500, speed: 150, vy: 150 });
      // Step 1 tick at throttle 0 (ceasefire/0-tier triggers shoulder autocannons!)
      stepSim(s, { aimX: 270, aimY: 560, holdFire: false, throttleTier: 0 });
      const proj = s.projectiles.find((p) => p.weaponId === 'shoulder_autocannon');
      expect(proj).toBeDefined();
      return proj!;
    };
    const pNoWind = mk55(false);
    const pWithWind = mk55(true);
    expect(pWithWind.vy).toBeGreaterThan(pNoWind.vy);

    // Part B: #47 stale expired filamentSlowSpeedMult (0.25 with ticksLeft=0) MUST reset to 0.75 on fresh filament pulse
    const s47 = createCombatState(4495, 'ridgebreaker');
    s47.tide = 5;
    expect(applyUpgradeCard(s47, 'chassis-twin-beam-filament', fullPool)).toBe(true);
    const staleVictim = injectAsher(s47, { id: 94495, x: 270, y: 400, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    staleVictim.filamentSlowTicksLeft = 0;
    staleVictim.filamentSlowSpeedMult = 0.25;
    s47.filaments = [
      { id: 94499, x1: 220, y1: 400, x2: 320, y2: 400, remainingTicks: 90, maxTicks: 96, pulseCooldownTicks: 1, createdAtTick: -1 },
    ];
    stepSim(s47, IDLE_INPUT);
    expect(staleVictim.filamentSlowTicksLeft).toBeGreaterThan(0);
    expect(staleVictim.filamentSlowSpeedMult).toBeCloseTo(0.75, 4);
  });

  it('[R37 Audit P1-1/P1-2/P2-4] hardens #27, #47, #60, #54 & #21 runtime timers/counters against NaN/Infinity/fractional fail-open', () => {
    const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, ...BATCH4B1_EXPANSION_CARDS, ...BATCH4B2_EXPANSION_CARDS];

    // 1) [P1-1] #27 kiln_draft_bellows: NaN / +Infinity / fractional (0,1) fail closed & no permanent lockout or spam
    const s27 = createCombatState(47001, 'ridgebreaker');
    s27.tide = 5;
    expect(applyUpgradeCard(s27, 'tide-kiln-draft-bellows', fullPool)).toBe(true);
    // NaN activeTicks must NOT fail open in getters!
    s27.expansionMods!.kilnDraftActiveTicks = Number.NaN;
    s27.expansionMods!.kilnDraftCooldownTicks = 600;
    const heatBeforeNan = s27.turret.heat;
    s27.turret.heat = 50;
    expect(getKilnDraftForcedHeatPerSecExpansion(s27), '#27 NaN activeTicks must fail closed (0 forced heat)').toBe(0);
    expect(getKilnDraftNonBossSpeedMultExpansion(s27), '#27 NaN activeTicks must fail closed (1x speed)').toBe(1);
    expect(getKilnDraftCritMultBonusExpansion(s27), '#27 NaN activeTicks must fail closed (0 crit bonus)').toBe(0);
    s27.turret.heat = heatBeforeNan;
    // Fractional 0.5, NaN, and +Infinity activeTicks during active wind (kilnDraftCooldownTicks === 0)
    // must ALL fail closed to 0 AND restore calm cooldown (> 0) without launching a fresh 300-tick kiln wind!
    for (const badActive of [0.5, Number.NaN, Number.POSITIVE_INFINITY] as const) {
      s27.expansionMods!.kilnDraftActiveTicks = badActive;
      s27.expansionMods!.kilnDraftCooldownTicks = 0;
      expect(
        getKilnDraftForcedHeatPerSecExpansion(s27),
        `#27 activeTicks=${String(badActive)} must fail closed (0 forced heat)`,
      ).toBe(0);
      const badEvs = stepSim(s27, IDLE_INPUT).filter((e) => e.type === 'kiln_draft_wind' && e.active === true);
      expect(badEvs.length, `#27 activeTicks=${String(badActive)} with cd=0 must NOT launch a fresh kiln wind`).toBe(0);
      expect(
        s27.expansionMods!.kilnDraftActiveTicks,
        `#27 activeTicks=${String(badActive)} with cd=0 must collapse to 0`,
      ).toBe(0);
      expect(
        s27.expansionMods!.kilnDraftCooldownTicks!,
        `#27 activeTicks=${String(badActive)} with cd=0 must restore calm cooldown > 0`,
      ).toBeGreaterThan(0);
    }
    // +Infinity cooldownTicks must clamp finitely (no permanent lockout)
    s27.expansionMods!.kilnDraftCooldownTicks = Number.POSITIVE_INFINITY;
    stepSim(s27, IDLE_INPUT);
    expect(Number.isFinite(s27.expansionMods!.kilnDraftCooldownTicks)).toBe(true);
    expect(s27.expansionMods!.kilnDraftCooldownTicks!).toBeLessThan(60 * 60);
    // NaN durationTicks at cooldown=1 must fall back to finite 330 ticks (5.5s, no NaN spam)
    s27.expansionMods!.kilnDraftActiveTicks = 0;
    s27.expansionMods!.kilnDraftCooldownTicks = 1;
    s27.expansionMods!.kilnDraftDurationTicks = Number.NaN;
    const windEvs = stepSim(s27, IDLE_INPUT).filter((e) => e.type === 'kiln_draft_wind');
    expect(windEvs.length).toBe(1);
    expect(Number.isFinite(s27.expansionMods!.kilnDraftActiveTicks)).toBe(true);
    expect(s27.expansionMods!.kilnDraftActiveTicks!).toBe(330);

    // 2) [P1-2] #47 twin_beam_filament: NaN/+Infinity filaments expire (not immortal), NaN window fails closed, NaN/Inf slow recovers
    const s47 = createCombatState(47002, 'ridgebreaker');
    s47.tide = 5;
    expect(applyUpgradeCard(s47, 'chassis-twin-beam-filament', fullPool)).toBe(true);
    s47.filaments = [
      { id: 47021, x1: 220, y1: 400, x2: 320, y2: 400, remainingTicks: Number.NaN, maxTicks: 96, pulseCooldownTicks: 1, createdAtTick: -1 },
      { id: 47022, x1: 220, y1: 440, x2: 320, y2: 440, remainingTicks: Number.POSITIVE_INFINITY, maxTicks: 96, pulseCooldownTicks: 1, createdAtTick: -1 },
    ];
    stepSim(s47, IDLE_INPUT);
    expect(s47.filaments!.length, '#47 NaN/+Infinity remainingTicks filaments must expire immediately (not immortal)').toBe(0);

    s47.tick = 600;
    s47.turret.spec = { ...s47.turret.spec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    s47.expansionMods!.filamentLastHitTick = 0;
    s47.expansionMods!.filamentLastHitX = 270;
    s47.expansionMods!.filamentLastHitY = 400;
    s47.expansionMods!.filamentWindowTicks = Number.NaN;
    const sameSpotTarget = injectAsher(s47, { id: 47024, x: 270, y: 400, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    for (let t = 0; t < 20 && sameSpotTarget.hp === 500; t += 1) {
      stepSim(s47, { aimX: 270, aimY: 400, holdFire: t === 0, throttleTier: 1 });
    }
    expect(
      500 - sameSpotTarget.hp,
      '#47 NaN filamentWindowTicks at dt=600 must fall back to default 72t (full 100 dmg, not permanent 0.80x=80 penalty)',
    ).toBeCloseTo(100, 1);
    s47.ashers.length = 0;
    s47.projectiles.length = 0;

    const fTarget = injectAsher(s47, { id: 47025, x: 270, y: 400, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    fTarget.filamentSlowTicksLeft = Number.NaN;
    s47.expansionMods!.filamentPulseIntervalTicks = Number.POSITIVE_INFINITY;
    s47.filaments = [
      { id: 47026, x1: 220, y1: 400, x2: 320, y2: 400, remainingTicks: 60, maxTicks: 96, pulseCooldownTicks: 1, createdAtTick: -1 },
    ];
    stepSim(s47, IDLE_INPUT);
    expect(Number.isFinite(fTarget.filamentSlowTicksLeft)).toBe(true);
    expect(fTarget.filamentSlowTicksLeft!).toBeGreaterThan(0);

    // 3) [P1-3 core] #21 gearshift_surge: +Infinity expireTicks fails closed (not infinite surge)
    const s21 = createCombatState(47003, 'ridgebreaker');
    s21.tide = 5;
    expect(applyUpgradeCard(s21, 'chassis-gearshift-surge', fullPool)).toBe(true);
    s21.expansionMods!.gearshiftSurgeActive = true;
    s21.expansionMods!.gearshiftSurgeExpireTicks = Number.POSITIVE_INFINITY;
    s21.expansionMods!.gearshiftSurgeWindowTicks = Number.POSITIVE_INFINITY;
    stepSim(s21, IDLE_INPUT);
    expect(s21.expansionMods!.gearshiftSurgeActive, '#21 +Infinity surge timers must fail closed').toBe(false);
    expect(s21.expansionMods!.gearshiftSurgeExpireTicks).toBe(0);

    // 4) [P2-4] #60 gravity_barricade & #54 thermal_shield_capacitor NaN/+Infinity guards
    const s60 = createCombatState(47004, 'ridgebreaker');
    s60.tide = 5;
    expect(applyUpgradeCard(s60, 'tide-gravity-barricade-rig', fullPool)).toBe(true);
    const barTarget = injectAsher(s60, { id: 47041, x: 270, y: 500, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    barTarget.barricadeSlowTicksLeft = Number.NaN;
    s60.deployables = [
      { id: 47042, kind: 'gravity_barricade', x: 270, y: 500, radius: 22, hp: Number.NaN, maxHp: 100, side: -1, remainingTicks: -1, maxTicks: -1, actionCooldownTicks: 0, relayCooldownTicks: 0, createdAtTick: -1, permanent: true },
      { id: 47043, kind: 'gravity_barricade', x: 270, y: 500, radius: 22, hp: 100, maxHp: 100, side: 1, remainingTicks: -1, maxTicks: -1, actionCooldownTicks: 0, relayCooldownTicks: 0, createdAtTick: -1, permanent: true },
    ];
    // Separate non-detonating side (+1) rebuild clamp check so side -1 detonation cannot mask +Infinity
    s60.expansionMods!.gravityBarricadeRightRebuildTicks = Number.POSITIVE_INFINITY;
    stepSim(s60, IDLE_INPUT);
    expect(s60.deployables!.some((d) => d.id === 47042), '#60 NaN hp ghost barricade must detonate & be removed').toBe(false);
    expect(Number.isFinite(barTarget.barricadeSlowTicksLeft) && barTarget.barricadeSlowTicksLeft! >= 2).toBe(true);
    expect(Number.isFinite(s60.expansionMods!.gravityBarricadeRightRebuildTicks)).toBe(true);
    expect(
      s60.expansionMods!.gravityBarricadeRightRebuildTicks!,
      '#60 +Infinity right rebuild timer must clamp finitely (< 60*60) via stepGravityBarricadeRebuilds',
    ).toBeLessThan(60 * 60);

    const s54 = createCombatState(47005, 'ridgebreaker');
    s54.tide = 5;
    expect(applyUpgradeCard(s54, 'survival-thermal-shield-capacitor', fullPool)).toBe(true);
    // Inject engageable asher + fresh thermalShieldLastFireTick so stepThermalShieldCapacitorRecharge reaches intervalTicks/timerTicks!
    injectAsher(s54, { id: 47051, x: 270, y: 400, hp: 500, maxHp: 500, armor: 0, speed: 0, vy: 0 });
    s54.expansionMods!.thermalShieldLastFireTick = s54.tick;
    s54.cardMods.ventBarrierHp = 0;
    s54.expansionMods!.thermalShieldIntervalTicks = Number.NaN;
    s54.expansionMods!.thermalShieldTimerTicks = Number.NaN;
    stepSim(s54, IDLE_INPUT);
    expect(s54.cardMods.ventBarrierHp, '#54 NaN interval/timer must NOT grant free instant +10 barrier on tick 1').toBe(0);
    expect(s54.expansionMods!.thermalShieldTimerTicks, '#54 NaN timerTicks must normalize to 0 and advance to 1').toBe(1);
    s54.cardMods.ventBarrierHp = 50;
    s54.expansionMods!.thermalShieldMaxCancelsPerTide = Number.POSITIVE_INFINITY;
    s54.expansionMods!.thermalShieldCancelsUsedInTide = 2;
    const buyoutRes = resolveThermalShieldOverheatBuyoutExpansion(s54);
    expect(buyoutRes.cancelled, '#54 +Infinity maxCancelsPerTide must fall back to finite cap (2) and NOT bypass 2/tide limit').toBe(false);
  });

  it('[Sys-0924 #1/#2/#3] #58 scales overheatCoolRate & conflicts #04, #51 locks cryo-redline & conflicts #26, #34 co-drafts #01, and #54/#58/#51 list full conflict names', () => {
    const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, ...BATCH4B1_EXPANSION_CARDS, ...BATCH4B2_EXPANSION_CARDS];

    // #1 [P0/P1]: #58 scales overheatCoolRate proportionally with maxHeat across all 6 turrets (0% free overheat lock reduction) & conflicts with #04
    for (const tid of ['ridgebreaker', 'ashrain', 'cinderlob', 'mawbore', 'ashlance', 'tidereel'] as const) {
      const s58 = createCombatState(4501, tid);
      s58.tide = 5;
      const baseRatio = s58.turret.spec.maxHeat / s58.turret.spec.overheatCoolRate;
      expect(applyUpgradeCard(s58, 'chassis-thermal-sink-tower', fullPool)).toBe(true);
      const afterRatio = s58.turret.spec.maxHeat / s58.turret.spec.overheatCoolRate;
      expect(afterRatio, `${tid} #58 overheat lock ratio must remain unchanged`).toBeCloseTo(baseRatio, 3);
      expect(applyUpgradeCard(s58, 'chassis-overheat-blast', fullPool)).toBe(false);
    }
    const card58 = BATCH4B2_EXPANSION_CARDS.find((c) => c.id === 'chassis-thermal-sink-tower')!;
    const meta58 = getCardVisualMeta(card58.id)!;
    expect(card58.draftPolicy.conflictsWithCardIds).toContain('chassis-overheat-blast');
    expect(card58.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta58.detailSummary.length).toBeLessThanOrEqual(165);
    for (const name of ['逆温淬冷芯', '熔芯泄爆']) {
      expect(card58.ruleHook.ruleChangeSummary).toContain(name);
      expect(meta58.detailSummary).toContain(name);
    }

    // #2 [P1]: #51 conflicts with #26 AND suppresses >1x shielded cooling inside #26 cryo redline; drops redundant 濒死 phrase
    const s51 = createCombatState(4502, 'ridgebreaker');
    s51.tide = 5;
    expect(applyUpgradeCard(s51, 'survival-slag-plate-converter', fullPool)).toBe(true);
    expect(applyUpgradeCard(s51, 'chassis-cryo-inversion-core', fullPool)).toBe(false);
    // Synthetic defense-in-depth: even if #26 flags are present on #51 state, cryo redline [10%, 35%] suppresses shieldedCoolMultiplier > 1
    s51.expansionMods!.hasCryoInversion = true;
    s51.turret.redlineMinRatio = 0.1;
    s51.turret.redlineMaxRatio = 0.35;
    s51.cardMods.ventBarrierMax = 80;
    s51.cardMods.ventBarrierHp = 50;
    const cryoHeat = s51.turret.spec.maxHeat * 0.22;
    s51.turret.heat = cryoHeat;
    stepSim(s51, IDLE_INPUT);
    expect(cryoHeat - s51.turret.heat).toBeCloseTo(s51.turret.spec.coolRate / 60, 4);
    const card51 = BATCH4A1_CARD_BY_ID['survival-slag-plate-converter']!;
    const meta51 = getCardVisualMeta(card51.id)!;
    expect(card51.draftPolicy.conflictsWithCardIds).toContain('chassis-cryo-inversion-core');
    expect(card51.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta51.detailSummary.length).toBeLessThanOrEqual(165);
    expect(card51.ruleHook.ruleChangeSummary).not.toContain('计入濒死有效生命');
    expect(meta51.detailSummary).not.toContain('计入濒死有效生命');
    for (const name of ['紧急泄压罩', '蓄盾重轰', '破罩反震壁', '吸热稳盾槽', '焊修机蜂坞', '濒死狂振', '逆温淬冷芯']) {
      expect(card51.ruleHook.ruleChangeSummary).toContain(name);
      expect(meta51.detailSummary).toContain(name);
    }

    // #3 [P1/P2]: #34 allows #01 trifurcate co-draft while blocking #18 narrow-choke; #54 lists all 8 full conflict names
    const s34 = createCombatState(4503, 'ridgebreaker');
    s34.tide = 5;
    expect(applyUpgradeCard(s34, 'ballistics-trifurcate-prism', fullPool)).toBe(true);
    expect(applyUpgradeCard(s34, 'tide-rail-corridor-protocol', fullPool)).toBe(true);
    expect(applyUpgradeCard(s34, 'tide-narrow-choke', fullPool)).toBe(false);

    const card54 = BATCH4B1_CARD_BY_ID['survival-thermal-shield-capacitor']!;
    const meta54 = getCardVisualMeta(card54.id)!;
    expect(card54.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta54.detailSummary.length).toBeLessThanOrEqual(165);
    for (const name of ['熔芯泄爆', '紧急泄压罩', '窑压蓄爆膛', '蓄盾重轰', '破罩反震壁', '焊修机蜂坞', '熔壳铸盾炉', '逆温淬冷芯']) {
      expect(card54.ruleHook.ruleChangeSummary, `#54 ruleChangeSummary missing ${name}`).toContain(name);
      expect(meta54.detailSummary, `#54 detailSummary missing ${name}`).toContain(name);
    }
  });

  it('[f284f719-R4 #1 P0] #54 + #02 share one unified overheat lock-cut ledger (cannot stack up to 82.5% past 50%/65% caps)', () => {
    const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, ...BATCH4B1_EXPANSION_CARDS, ...BATCH4B2_EXPANSION_CARDS];
    const runStackCase = (barrierHp: number, cancelsUsed: number) => {
      const s = createCombatState(4601, 'ridgebreaker');
      s.tide = 5;
      expect(applyUpgradeCard(s, 'survival-thermal-shield-capacitor', fullPool)).toBe(true);
      expect(applyUpgradeCard(s, 'chassis-kill-vent', fullPool)).toBe(true);
      s.expansionMods!.thermalShieldCancelsUsedInTide = cancelsUsed;
      s.cardMods.ventBarrierMax = 80;
      s.cardMods.ventBarrierHp = barrierHp;
      s.turret.heat = s.turret.spec.maxHeat - 1;
      const expectedTotalLockSec =
        (s.turret.spec.maxHeat * (1 - s.turret.spec.overheatUnlockRatio)) / s.turret.spec.overheatCoolRate;
      const enterEvs = stepSim(s, { aimX: TURRET_X, aimY: 400, holdFire: true, throttleTier: 2 });
      expect(s.turret.overheated).toBe(true);
      const capEv = enterEvs.find((e) => e.type === 'thermal_shield_capacitor');
      expect(capEv && capEv.type === 'thermal_shield_capacitor' ? capEv.cancelledOverheat : true).toBe(false);
      // Ledger invariant: initial lock stays at full un-shaved duration, and #54 cut is charged to overheatCycleLockCutUsedSec!
      expect(s.turret.overheatCycleInitialLockSec).toBeCloseTo(expectedTotalLockSec, 3);
      expect(s.turret.overheatCycleLockCutUsedSec ?? 0).toBeGreaterThan(1.0);
      // Trigger 4 residual burn-zone kills while overheated so #02 fires 4 times
      s.burnZones.push({ id: 9901, x: 250, y: 400, radius: 200, dps: 500, remainingTicks: 60, maxTicks: 60, createdAtTick: -10 });
      for (let i = 0; i < 4; i += 1) {
        injectAsher(s, { x: 200 + i * 35, y: 400, hp: 1, maxHp: 100, speed: 0, vy: 0 });
      }
      stepSim(s, IDLE_INPUT);
      // Combined cut ratio charged to the unified ledger must NOT exceed max(50% #02 cap, #54 partial cut <= 65%)
      const usedRatio = (s.turret.overheatCycleLockCutUsedSec ?? 0) / expectedTotalLockSec;
      return { usedRatio, initialLockSec: s.turret.overheatCycleInitialLockSec ?? 0 };
    };
    // Case A: 39 barrier (< 40 cancel threshold): #54 shaves 32.2%, #02 may top up only to unified 50% cap (NOT 66.1%!)
    const caseA = runStackCase(39, 0);
    expect(caseA.usedRatio).toBeLessThanOrEqual(0.501);
    // Case B: 60 barrier after 2/2 cancels spent: #54 shaves 49.5%, #02 may top up only 0.5% to 50% cap (NOT 74.8%!)
    const caseB = runStackCase(60, 2);
    expect(caseB.usedRatio).toBeLessThanOrEqual(0.501);
  });

  it('[f284f719-R4 #2 P1] #47 keys strictly by volleyId so tidereel return pass never self-penalizes -20% on Shot 1 or spawns a 1-shot filament', () => {
    // Repro A: Single shot at Boss — BOTH outbound and return pass must deal 1.0x (no -20% self-sabotage!)
    const sA = createCombatState(4602, 'tidereel');
    expect(applyUpgradeCard(sA, 'chassis-twin-beam-filament', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    sA.turret.spec = { ...sA.turret.spec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    const boss = injectAsher(sA, { x: TURRET_X, y: 420, hp: 5000, maxHp: 5000, armor: 0, speed: 0, vy: 0, radius: 34, isBoss: true, entranceComplete: true });
    const hits: number[] = [];
    for (let t = 0; t < 180; t += 1) {
      const evs = stepSim(sA, { aimX: boss.x, aimY: boss.y, holdFire: t === 0, throttleTier: 1 });
      for (const e of evs) {
        if (e.type === 'hit' && e.targetId === boss.id) hits.push(e.damage);
      }
      if (hits.length >= 2) break;
    }
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits[0]).toBeCloseTo(100, 1);
    expect(hits[1], 'tidereel Shot 1 return pass must keep full 1.4x (140) and NOT self-penalize to 0.80x (112)').toBeCloseTo(140, 1);

    // Repro B: Single shot hitting Enemy A outbound and Enemy B on return (110px apart) must NOT spawn a 1-shot filament!
    const sB = createCombatState(4603, 'tidereel');
    expect(applyUpgradeCard(sB, 'chassis-twin-beam-filament', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    sB.turret.spec = { ...sB.turret.spec, damage: 40, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0 };
    const mobA = injectAsher(sB, { x: TURRET_X, y: 520, hp: 25, maxHp: 25, armor: 0, speed: 0, vy: 0, radius: 20 });
    let injectedReturnMob = false;
    let oneShotFilaments = 0;
    for (let t = 0; t < 180; t += 1) {
      const evs = stepSim(sB, { aimX: mobA.x, aimY: mobA.y, holdFire: t === 0, throttleTier: 1 });
      const blade = sB.projectiles[0];
      if (!injectedReturnMob && blade && blade.bladePhase === 'return') {
        injectAsher(sB, { x: TURRET_X, y: 630, hp: 600, maxHp: 600, armor: 0, speed: 0, vy: 0, radius: 22 });
        injectedReturnMob = true;
      }
      oneShotFilaments += evs.filter((e) => e.type === 'filament_spawn').length;
    }
    expect(injectedReturnMob).toBe(true);
    expect(oneShotFilaments, 'single tidereel shot must NEVER spawn a filament between its own outbound & return passes').toBe(0);
  });

  it('[f284f719-R4 #3 P1] #57 slag-mine-stake never evicts #58 thermal-sink-towers or #56 arc-pylons when highway deployables are full', () => {
    const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, ...BATCH4B1_EXPANSION_CARDS, ...BATCH4B2_EXPANSION_CARDS];
    const s = createCombatState(4604, 'ridgebreaker');
    s.tide = 5;
    expect(applyUpgradeCard(s, 'tide-gravity-barricade-rig', fullPool)).toBe(true);
    expect(applyUpgradeCard(s, 'chassis-thermal-sink-tower', fullPool)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon', fullPool)).toBe(true);
    expect(applyUpgradeCard(s, 'ballistics-slag-mine-stake', fullPool)).toBe(true);
    // Fill all MAX_DEPLOYABLES highway slots: 2 barricades + 2 thermal sink towers + remaining arc pylons (0 stakes)
    expect(s.deployables.filter((d) => d.kind === 'gravity_barricade').length).toBe(2);
    s.deployables.push(
      { id: 9701, kind: 'thermal_sink_tower', x: 180, y: 380, radius: 16, permanent: false, remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 1, side: 0 },
      { id: 9702, kind: 'thermal_sink_tower', x: 360, y: 380, radius: 16, permanent: false, remainingTicks: 600, maxTicks: 600, actionCooldownTicks: 0, relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 2, side: 0 },
    );
    const pylonFillCount = Math.max(2, MAX_DEPLOYABLES - 4);
    for (let k = 0; k < pylonFillCount; k += 1) {
      s.deployables.push({
        id: 9703 + k,
        kind: 'arc_pylon',
        x: 120 + (k % 5) * 65,
        y: 440 + Math.floor(k / 5) * 40,
        radius: 18,
        permanent: false,
        remainingTicks: 600,
        maxTicks: 600,
        actionCooldownTicks: 90,
        relayCooldownTicks: 0,
        hp: 0,
        maxHp: 0,
        createdAtTick: 3 + k,
        side: 0,
      });
    }
    // Fire past #57's 3.5s spawn timer while keeping heat low so #58 doesn't spawn
    for (let t = 0; t < 260; t += 1) {
      s.turret.heat = 0;
      stepSim(s, { aimX: TURRET_X, aimY: 360, holdFire: t % 15 === 0, throttleTier: 1 });
    }
    expect(s.deployables.filter((d) => d.kind === 'thermal_sink_tower').length).toBe(2);
    expect(s.deployables.filter((d) => d.kind === 'arc_pylon').length).toBe(pylonFillCount);
    expect(s.deployables.filter((d) => d.kind === 'slag_mine_stake').length).toBe(0);
  });

  it('[f284f719-R4 #4 P2] #54 thermal-shield-capacitor hover detailSummary restores 盾计濒死有效生命 within 165-char cap', () => {
    const meta54 = getCardVisualMeta('survival-thermal-shield-capacitor')!;
    expect(meta54.detailSummary).toContain('濒死');
    expect(meta54.detailSummary.length).toBeLessThanOrEqual(165);
    for (const name of ['熔芯泄爆', '紧急泄压罩', '窑压蓄爆膛', '蓄盾重轰', '破罩反震壁', '焊修机蜂坞', '熔壳铸盾炉', '逆温淬冷芯']) {
      expect(meta54.detailSummary).toContain(name);
    }
  });

  it('[f284f719-R5 #1 P0] Boss Heat-Flare vent backfire triggers #17 + #40, and #17 salvage-pulse Boss interrupt shield-break triggers #40', () => {
    const fullPool = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS, ...BATCH4B1_EXPANSION_CARDS, ...BATCH4B2_EXPANSION_CARDS];
    // Part A: Ashencrown P1 Heat-Flare counterplay vent backfire shatters shield -> MUST fire BOTH #17 salvage & #40 shatter cone!
    const sA = createCombatState(4701, 'ridgebreaker');
    sA.tide = 20;
    sA.maxHp = 116;
    sA.hp = 80;
    expect(applyUpgradeCard(sA, 'tide-armor-salvage-bounty', fullPool)).toBe(true);
    expect(applyUpgradeCard(sA, 'ballistics-shatter-breach-charge', fullPool)).toBe(true);
    const ashencrown = injectAsher(sA, {
      x: TURRET_X,
      y: 360,
      hp: 3000,
      maxHp: 3000,
      shield: 20,
      maxShield: 200,
      radius: 34,
      speed: 0,
      vy: 0,
      isBoss: true,
      tidebringerId: 'tidebringer-ashencrown',
      formIndex: 1,
      entranceComplete: true,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 1,
      telegraphTotalTicks: 60,
      pressureCooldownTicks: 0,
    });
    const behindBoss = injectAsher(sA, { x: TURRET_X, y: 220, hp: 500, maxHp: 500, speed: 0, vy: 0 });
    sA.turret.shotsFired = 1;
    sA.turret.heat = 50;
    sA.turret.ceaseFireTicks = 30;
    const evsA = stepSim(sA, { aimX: TURRET_X, aimY: 360, holdFire: false, throttleTier: 0 });
    expect(ashencrown.shield).toBe(0);
    expect(evsA.some((e) => e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.counterplayBreak === true)).toBe(true);
    expect(sA.hp, '#17 salvage heal must fire on Ashencrown heat_flare vent backfire shield break').toBeGreaterThan(80);
    expect(evsA.some((e) => e.type === 'shatter_breach_cone'), '#40 cone must fire on Ashencrown heat_flare vent backfire shield break').toBe(true);
    expect(behindBoss.hp).toBeLessThan(500);

    // Part B: #17 salvage pulse interrupting a charging Boss and breaking its shield MUST also trigger #40 on the Boss!
    const sB = createCombatState(4702, 'ridgebreaker');
    sB.tide = 15;
    sB.turret.spec = { ...sB.turret.spec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, pierce: 0, projectileSpeed: 30_000, knockback: 0 };
    expect(applyUpgradeCard(sB, 'tide-armor-salvage-bounty', fullPool)).toBe(true);
    expect(applyUpgradeCard(sB, 'ballistics-shatter-breach-charge', fullPool)).toBe(true);
    const escort = injectAsher(sB, { x: TURRET_X, y: 460, hp: 500, maxHp: 500, shield: 10, maxShield: 100, speed: 0, vy: 0 });
    const chargingBoss = injectAsher(sB, {
      x: TURRET_X + 85,
      y: 480,
      hp: 4000,
      maxHp: 4000,
      shield: 40,
      maxShield: 400,
      radius: 34,
      speed: 0,
      vy: 0,
      isBoss: true,
      tidebringerId: 'tidebringer-breachfang',
      formIndex: 3,
      entranceComplete: true,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 60,
      telegraphDamageTaken: 9999,
      telegraphShieldDamageTaken: 9999,
    });
    const evsB = stepSim(sB, { aimX: escort.x, aimY: escort.y, holdFire: true, throttleTier: 1 });
    expect(escort.shield).toBe(0);
    expect(chargingBoss.shield).toBe(0);
    const cones = evsB.filter((e) => e.type === 'shatter_breach_cone');
    expect(cones.length, 'both escort break AND #17-salvage Boss interrupt break must fire #40 shatter_breach_cone').toBe(2);
  });

  it('[f284f719-R5 #2 P1] #47 monotonic volleyId blocks tidereel V1/V2 return ping-pong duplicate filaments & false 0.80x penalty', () => {
    const s = createCombatState(4703, 'tidereel');
    expect(applyUpgradeCard(s, 'chassis-twin-beam-filament', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    s.turret.spec = { ...s.turret.spec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, fireRate: 3.0 };
    // Two spaced targets at y=260 (100px = 133u apart): fire Volley 1 at A, then Volley 2 at B BEFORE Volley 1 returns!
    const mobA = injectAsher(s, { x: TURRET_X - 50, y: 260, hp: 5000, maxHp: 5000, speed: 0, vy: 0, radius: 22 });
    const mobB = injectAsher(s, { x: TURRET_X + 50, y: 260, hp: 5000, maxHp: 5000, speed: 0, vy: 0, radius: 22 });
    let spawnedCount = 0;
    let sawV1Outbound = false;
    let firedV2 = false;
    for (let t = 0; t < 240; t += 1) {
      if (!sawV1Outbound && (s.expansionMods?.filamentLastVolleyId ?? 0) === 1) sawV1Outbound = true;
      const fireV2Now = sawV1Outbound && !firedV2 && s.turret.fireCooldown <= 0;
      if (fireV2Now) firedV2 = true;
      const evs = stepSim(s, {
        aimX: fireV2Now ? mobB.x : mobA.x,
        aimY: mobA.y,
        holdFire: t === 0 || fireV2Now,
        throttleTier: 1,
      });
      spawnedCount += evs.filter((e) => e.type === 'filament_spawn').length;
    }
    expect(firedV2).toBe(true);
    // Exactly 1 filament (V1 -> V2), NEVER 2-3 ping-pong duplicates when V1 & V2 return blades arrive!
    expect(spawnedCount, '2 tidereel volleys must spawn exactly 1 filament (zero return ping-pong duplicates)').toBe(1);
    expect(s.expansionMods?.filamentLastVolleyId).toBe(2);

    // Out-of-order older volley (V1 arriving after V2 anchored at same spot) must NEVER receive false 0.80x penalty against future V2!
    const sP = createCombatState(4704, 'tidereel');
    expect(applyUpgradeCard(sP, 'chassis-twin-beam-filament', BATCH4A1_EXPANSION_CARDS)).toBe(true);
    sP.turret.spec = { ...sP.turret.spec, damage: 100, critChance: 0, spreadRad: 0, heatSpreadRad: 0, knockback: 0, fireRate: 3.0 };
    const boss = injectAsher(sP, { x: TURRET_X, y: 260, hp: 9000, maxHp: 9000, speed: 0, vy: 0, radius: 34, isBoss: true, entranceComplete: true });
    let firedSecond = false;
    const hitLog: { tick: number; dmg: number }[] = [];
    for (let t = 0; t < 200; t += 1) {
      const fireSecond = !firedSecond && (sP.expansionMods?.filamentLastVolleyId ?? 0) === 1 && sP.turret.fireCooldown <= 0;
      if (fireSecond) firedSecond = true;
      const evs = stepSim(sP, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 || fireSecond, throttleTier: 1 });
      for (const e of evs) {
        if (e.type === 'hit' && e.targetId === boss.id) hitLog.push({ tick: sP.tick, dmg: e.damage });
      }
    }
    expect(firedSecond).toBe(true);
    // Expected 4 hits: V1 outbound (100), V2 outbound (80), V1 return (140 - NEVER penalized by future V2 to 112!), V2 return (112)
    expect(hitLog.length).toBeGreaterThanOrEqual(4);
    expect(hitLog[0]!.dmg).toBeCloseTo(100, 1);
    expect(hitLog[1]!.dmg).toBeCloseTo(80, 1);
    expect(hitLog[2]!.dmg, 'V1 return blade must keep full 140 (never penalized against future V2)').toBeCloseTo(140, 1);
  });

  it('[f284f719-R5 #3 P1] #45 slag-contagion discloses 0.2s barricade slow carryover & docs/CARDS.md includes Batch 4 status sources (#27/#47/#60)', () => {
    const card45 = ALL_UPGRADE_CARDS.find((c) => c.id === 'ballistics-slag-contagion')!;
    const meta45 = getCardVisualMeta('ballistics-slag-contagion')!;
    expect(card45.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta45.detailSummary.length).toBeLessThanOrEqual(165);
    expect(card45.ruleHook.ruleChangeSummary).toContain('磁阻');
    expect(meta45.detailSummary).toContain('磁阻');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const sec45 = doc.slice(doc.indexOf('#### #45 `ballistics-slag-contagion`'), doc.indexOf('#### #46'));
    expect(sec45).toContain('#27');
    expect(sec45).toContain('#47');
    expect(sec45).toContain('#60');
    expect(sec45).toContain('0.20 秒');
  });

  it('[f284f719-R5 #4 P2] #24 furnace-overpressure displays 225 radius in-game & completes conflict list (#25/#26) in copy and docs/CARDS.md', () => {
    const card24 = ALL_UPGRADE_CARDS.find((c) => c.id === 'chassis-furnace-overpressure')!;
    const meta24 = getCardVisualMeta('chassis-furnace-overpressure')!;
    expect(card24.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(meta24.detailSummary.length).toBeLessThanOrEqual(165);
    expect(card24.ruleHook.ruleChangeSummary).toContain('225');
    expect(meta24.detailSummary).toContain('225');
    expect(card24.ruleHook.tradeoffSummary).toContain('逆温淬冷芯');
    expect(card24.ruleHook.tradeoffSummary).toContain('沥渣导热管');
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const sec24 = doc.slice(doc.indexOf('#### #24 `chassis-furnace-overpressure`'), doc.indexOf('#### #25'));
    expect(sec24).toContain('225 路距');
    expect(sec24).toContain('#25');
    expect(sec24).toContain('#26');
  });

  it('[328a8c79-R6 #2 P1] #60 gravity-barricade-rig unlocks #45 slag-contagion in live sim drafts (while #27 stays out of #37 BurnZone gate)', () => {
    const card45 = ALL_UPGRADE_CARDS.find((c) => c.id === 'ballistics-slag-contagion')!;
    const card37 = ALL_UPGRADE_CARDS.find((c) => c.id === 'ballistics-scorch-fuel-air')!;
    const full60 = [
      ...ALL_UPGRADE_CARDS,
      ...BATCH4A1_EXPANSION_CARDS,
      ...BATCH4B1_EXPANSION_CARDS,
      ...BATCH4B2_EXPANSION_CARDS,
    ];
    expect(card45).toBeDefined();
    expect(card37).toBeDefined();

    // Baseline ashrain at tide 3 has 0 status sources -> #45 ineligible
    const baseSim = createSimState(604501, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      upgradeCards: full60,
      tideProvider: makeStaticTideProvider(makeDormantTideConfig()),
    });
    baseSim.tide = 3;
    expect(countEligibleUpgrades(baseSim, [card45])).toBe(0);

    // #60 alone unlocks #45 in live sim drafts
    const sim60 = createSimState(604502, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      upgradeCards: full60,
      tideProvider: makeStaticTideProvider(makeDormantTideConfig()),
    });
    sim60.tide = 3;
    expect(applyUpgradeCard(sim60, 'tide-gravity-barricade-rig')).toBe(true);
    expect(countEligibleUpgrades(sim60, [card45])).toBe(1);

    // #27 unlocks #45 (status source) but MUST NOT unlock #37 (BurnZone-only gate)
    const sim27 = createSimState(604503, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain),
      upgradeCards: full60,
      tideProvider: makeStaticTideProvider(makeDormantTideConfig()),
    });
    sim27.tide = 3;
    expect(applyUpgradeCard(sim27, 'tide-kiln-draft-bellows')).toBe(true);
    expect(countEligibleUpgrades(sim27, [card45])).toBe(1);
    expect(countEligibleUpgrades(sim27, [card37])).toBe(0);

    // #47 unlocks #45 on ridgebreaker
    const sim47 = createSimState(604504, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
      upgradeCards: full60,
      tideProvider: makeStaticTideProvider(makeDormantTideConfig()),
    });
    sim47.tide = 3;
    expect(applyUpgradeCard(sim47, 'chassis-twin-beam-filament')).toBe(true);
    expect(countEligibleUpgrades(sim47, [card45])).toBe(1);
  });

  it('[ac5a7078-R6 #3 P0] #27 kiln-draft-bellows activates the <=8.0x crit-inclusive anti-nuke soft-cap guardrail when paired solely with baseline damage cards (#09/#12)', () => {
    const full60 = [
      ...ALL_UPGRADE_CARDS,
      ...BATCH4A1_EXPANSION_CARDS,
      ...BATCH4B1_EXPANSION_CARDS,
      ...BATCH4B2_EXPANSION_CARDS,
    ];
    const sim = createSimState(278001, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
      upgradeCards: full60,
      tideProvider: makeStaticTideProvider(makeDormantTideConfig()),
    });
    sim.tide = 5;
    // 100% legal 3-card build: baseline #09 Alternating Barrels (even shot) + #12 Sniper Horizon + Batch 4 #27 Kiln Draft wind
    expect(applyUpgradeCard(sim, 'chassis-alternating-barrels', full60)).toBe(true);
    expect(applyUpgradeCard(sim, 'ballistics-sniper-horizon', full60)).toBe(true);
    expect(applyUpgradeCard(sim, 'tide-kiln-draft-bellows', full60)).toBe(true);
    sim.turret.spec = { ...sim.turret.spec, critChance: 1.0, spreadRad: 0, heatSpreadRad: 0 };
    sim.expansionMods!.kilnDraftActiveTicks = 180;
    sim.turret.heat = sim.turret.spec.maxHeat * 0.89; // redline 1.45x
    sim.turret.shotsFired = 1; // next shot is #09 even power shot
    sim.phase = 'combat';
    sim.tideState.totalToSpawn = 999;
    sim.tideState.pendingSpawns = [
      { spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 }, laneX: TURRET_X },
    ];
    sim.ashers = [1, 2, 3, 4, 5].map((id, i) => ({
      id: 27800 + id,
      kind: 'ash-dragger',
      name: '痂灰蠕者',
      archetype: 'crawler',
      x: TURRET_X,
      y: 580 - i * 110,
      vx: 0,
      vy: 0,
      radius: 16,
      hp: 50000,
      maxHp: 50000,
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
    }));
    let peakHitDmg = 0;
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 120, holdFire: t === 0, throttleTier: 3 });
      for (const e of evs) {
        if (e.type === 'hit' && e.damage > peakHitDmg) {
          peakHitDmg = e.damage;
        }
      }
    }
    const baseDmg = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance).turretSpec.damage;
    expect(peakHitDmg).toBeGreaterThan(baseDmg * 6.5);
    // Strict anti-nuke guardrail: total crit damage with #27 MUST stay <= 8.0x uninflated base damage (pre-fix leaks to 8.45x!)
    expect(peakHitDmg).toBeLessThanOrEqual(baseDmg * 8.0 + 1e-6);
  });

  it('[B4-PreFlipTune] #27 tuned +0.90 critMultiplierBonus still strictly obeys <=8.0x anti-nuke guardrail on ashlance+#09+#12+#27', () => {
    const card27 = BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows']!;
    const eff27 = card27.ruleHook.effects[0]!;
    expect(eff27.kind).toBe('kiln_draft_bellows_tide');
    if (eff27.kind === 'kiln_draft_bellows_tide') {
      expect(eff27.critMultiplierBonus).toBeCloseTo(0.90, 6);
    }
    const full60 = [
      ...ALL_UPGRADE_CARDS,
      ...BATCH4A1_EXPANSION_CARDS,
      ...BATCH4B1_EXPANSION_CARDS,
      ...BATCH4B2_EXPANSION_CARDS,
    ];
    const sim = createSimState(279001, {
      ...turretDefToCreateSimOptions(TURRET_BY_ID.ashlance),
      upgradeCards: full60,
      tideProvider: makeStaticTideProvider(makeDormantTideConfig()),
    });
    sim.tide = 5;
    expect(applyUpgradeCard(sim, 'chassis-alternating-barrels', full60)).toBe(true);
    expect(applyUpgradeCard(sim, 'ballistics-sniper-horizon', full60)).toBe(true);
    expect(applyUpgradeCard(sim, 'tide-kiln-draft-bellows', full60)).toBe(true);
    sim.turret.spec = { ...sim.turret.spec, critChance: 1.0, spreadRad: 0, heatSpreadRad: 0 };
    sim.expansionMods!.kilnDraftActiveTicks = 330;
    expect(getKilnDraftCritMultBonusExpansion(sim)).toBeCloseTo(0.90, 6);
    sim.turret.heat = sim.turret.spec.maxHeat * 0.89;
    sim.turret.shotsFired = 1;
    sim.phase = 'combat';
    sim.tideState.totalToSpawn = 999;
    sim.tideState.pendingSpawns = [
      { spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 }, laneX: TURRET_X },
    ];
    sim.ashers = [1, 2, 3, 4, 5].map((id, i) => ({
      id: 27900 + id,
      kind: 'ash-dragger',
      name: '痂灰蠕者',
      archetype: 'crawler',
      x: TURRET_X,
      y: 580 - i * 110,
      vx: 0,
      vy: 0,
      radius: 16,
      hp: 50000,
      maxHp: 50000,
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
    }));
    let peakHitDmg = 0;
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(sim, { aimX: TURRET_X, aimY: 120, holdFire: t === 0, throttleTier: 3 });
      for (const e of evs) {
        if (e.type === 'hit' && e.damage > peakHitDmg) {
          peakHitDmg = e.damage;
        }
      }
    }
    const baseDmg = turretDefToCreateSimOptions(TURRET_BY_ID.ashlance).turretSpec.damage;
    expect(peakHitDmg).toBeGreaterThan(baseDmg * 7.0);
    expect(peakHitDmg).toBeLessThanOrEqual(baseDmg * 8.0 + 1e-6);
  });

  it('[54847481-R7 #1 P1] #27 in-flight crit projectiles preserve fire-time critMultApplied across wind transitions (relay, soft-cap & mortar)', () => {
    const full60 = [
      ...ALL_UPGRADE_CARDS,
      ...BATCH4A1_EXPANSION_CARDS,
      ...BATCH4B1_EXPANSION_CARDS,
      ...BATCH4B2_EXPANSION_CARDS,
    ];
    const runRelayScenario = (windAtFire: boolean, windAtImpact: boolean): number => {
      const s = createCombatState(71001, 'ashrain');
      s.tide = 5;
      expect(applyUpgradeCard(s, 'tide-kiln-draft-bellows', full60)).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon', full60)).toBe(true);
      s.turret.spec = { ...s.turret.spec, critChance: 1.0, spreadRad: 0, heatSpreadRad: 0, projectileSpeed: 600 };
      s.expansionMods!.kilnDraftActiveTicks = windAtFire ? 200 : 0;
      s.expansionMods!.kilnDraftCooldownTicks = 600;
      // Place an arc pylon 200px ahead of turret & target asher within relay radius (120px)
      s.deployables = [
        {
          id: 97101,
          kind: 'arc_pylon',
          x: TURRET_X,
          y: 520,
          radius: 18,
          permanent: false,
          remainingTicks: 600,
          maxTicks: 600,
          actionCooldownTicks: 999,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -1,
          side: 0,
        },
      ];
      injectAsher(s, { id: 97102, x: TURRET_X + 60, y: 520, hp: 5000, maxHp: 5000, armor: 0, speed: 0, vy: 0 });
      // Tick 0: fire guaranteed crit projectile under windAtFire
      stepSim(s, { aimX: TURRET_X, aimY: 520, holdFire: true, throttleTier: 1 });
      expect(s.projectiles.length).toBeGreaterThan(0);
      // Flip wind state while projectile is mid-flight!
      s.expansionMods!.kilnDraftActiveTicks = windAtImpact ? 200 : 0;
      s.expansionMods!.kilnDraftCooldownTicks = 600;
      let relayDmg = 0;
      for (let t = 0; t < 40 && relayDmg === 0; t += 1) {
        const evs = stepSim(s, IDLE_INPUT);
        for (const e of evs) {
          if (e.type === 'arc_chain' && e.viaPylon) {
            relayDmg = e.damage;
            break;
          }
        }
      }
      return relayDmg;
    };

    const controlDmg = runRelayScenario(true, true);
    const firedInWindLandsPostWind = runRelayScenario(true, false);
    const firedPreWindLandsInWind = runRelayScenario(false, true);
    expect(controlDmg).toBeGreaterThan(0);
    // Pre-fix leaks +45% (12.18 vs 8.40) when wind ends mid-flight and nerfs -31% (5.79 vs 8.40) when wind starts mid-flight!
    expect(firedInWindLandsPostWind).toBeCloseTo(controlDmg, 4);
    expect(firedPreWindLandsInWind).toBeCloseTo(controlDmg, 4);

    // Also verify delayed_mortar fired in wind and detonating post-wind relays with fire-time critMultApplied (no +45% leak)
    const runMortarRelay = (windAtImpact: boolean): number => {
      const m = createCombatState(71002, 'cinderlob');
      m.tide = 5;
      expect(applyUpgradeCard(m, 'tide-kiln-draft-bellows', full60)).toBe(true);
      expect(applyUpgradeCard(m, 'ballistics-arc-pylon-beacon', full60)).toBe(true);
      m.turret.spec = { ...m.turret.spec, critChance: 1.0, spreadRad: 0, heatSpreadRad: 0 };
      m.expansionMods!.kilnDraftActiveTicks = 200;
      m.expansionMods!.kilnDraftCooldownTicks = 600;
      m.deployables = [
        {
          id: 97111,
          kind: 'arc_pylon',
          x: TURRET_X,
          y: 480,
          radius: 18,
          permanent: false,
          remainingTicks: 600,
          maxTicks: 600,
          actionCooldownTicks: 999,
          relayCooldownTicks: 0,
          hp: 0,
          maxHp: 0,
          createdAtTick: -1,
          side: 0,
        },
      ];
      injectAsher(m, { id: 97112, x: TURRET_X + 70, y: 480, hp: 5000, maxHp: 5000, armor: 0, speed: 0, vy: 0 });
      stepSim(m, { aimX: TURRET_X, aimY: 480, holdFire: true, throttleTier: 1 });
      m.expansionMods!.kilnDraftActiveTicks = windAtImpact ? 200 : 0;
      m.expansionMods!.kilnDraftCooldownTicks = 600;
      let dmg = 0;
      for (let t = 0; t < 80 && dmg === 0; t += 1) {
        const evs = stepSim(m, IDLE_INPUT);
        for (const e of evs) {
          if (e.type === 'arc_chain' && e.viaPylon) {
            dmg = e.damage;
            break;
          }
        }
      }
      return dmg;
    };
    const mortarControl = runMortarRelay(true);
    const mortarCrossWind = runMortarRelay(false);
    expect(mortarControl).toBeGreaterThan(0);
    expect(mortarCrossWind).toBeCloseTo(mortarControl, 4);
  });

  it('[54847481-R7 #2 P1] #54 overheat buyout spends only 40 threshold so banking 60 barrier makes cancel #2 genuinely reachable in one tide', () => {
    const full60 = [
      ...ALL_UPGRADE_CARDS,
      ...BATCH4A1_EXPANSION_CARDS,
      ...BATCH4B1_EXPANSION_CARDS,
      ...BATCH4B2_EXPANSION_CARDS,
    ];
    const s = createCombatState(72001, 'ridgebreaker');
    s.tide = 4;
    expect(applyUpgradeCard(s, 'survival-thermal-shield-capacitor', full60)).toBe(true);
    // Banked 60 barrier from carryover with 0 regen used yet this tide
    s.cardMods.ventBarrierHp = 60;
    s.expansionMods!.thermalShieldRegenUsedInTide = 0;
    s.expansionMods!.thermalShieldCancelsUsedInTide = 0;

    // Cancel #1 spends ONLY 40 threshold, preserving 20 overflow barrier!
    const b1 = resolveThermalShieldOverheatBuyoutExpansion(s);
    expect(b1.cancelled).toBe(true);
    expect(b1.consumed).toBe(40);
    expect(s.cardMods.ventBarrierHp).toBe(20);
    expect(s.expansionMods!.thermalShieldCancelsUsedInTide).toBe(1);

    // Remaining per-tide regen (30) easily lifts 20 -> 40 (+20 regen <= 30 cap), making Cancel #2 genuinely reachable!
    const maxAchievableForCancel2 = s.cardMods.ventBarrierHp + (30 - (s.expansionMods!.thermalShieldRegenUsedInTide ?? 0));
    expect(maxAchievableForCancel2).toBeGreaterThanOrEqual(40);
    s.cardMods.ventBarrierHp = 40;
    s.expansionMods!.thermalShieldRegenUsedInTide = 20;
    const b2 = resolveThermalShieldOverheatBuyoutExpansion(s);
    expect(b2.cancelled).toBe(true);
    expect(b2.consumed).toBe(40);
    expect(s.cardMods.ventBarrierHp).toBe(0);
    expect(s.expansionMods!.thermalShieldCancelsUsedInTide).toBe(2);

    // Cancel #3 exceeds maxOverheatCancelsPerTide=2 -> drains full barrier for partial lock trim
    s.cardMods.ventBarrierHp = 50;
    const b3 = resolveThermalShieldOverheatBuyoutExpansion(s);
    expect(b3.cancelled).toBe(false);
    expect(b3.consumed).toBe(50);
    expect(s.cardMods.ventBarrierHp).toBe(0);

    const card54 = BATCH4B1_CARD_BY_ID['survival-thermal-shield-capacitor']!;
    expect(card54.ruleHook.ruleChangeSummary).toContain('余盾保留');
    expect(getCardVisualMeta('survival-thermal-shield-capacitor')!.detailSummary).toContain('余盾保留');
    expect(card54.ruleHook.ruleChangeSummary.length).toBeLessThanOrEqual(192);
    expect(getCardVisualMeta('survival-thermal-shield-capacitor')!.detailSummary.length).toBeLessThanOrEqual(165);
  });

  it('[54847481-R7 #3 P1] #27 kiln-draft-bellows conflicts mutually with #59 weld-drone-bay in both draft orders', () => {
    const full60 = [
      ...ALL_UPGRADE_CARDS,
      ...BATCH4A1_EXPANSION_CARDS,
      ...BATCH4B1_EXPANSION_CARDS,
      ...BATCH4B2_EXPANSION_CARDS,
    ];
    const sA = createCombatState(73001, 'ridgebreaker');
    sA.tide = 5;
    expect(applyUpgradeCard(sA, 'survival-weld-drone-bay', full60)).toBe(true);
    expect(applyUpgradeCard(sA, 'tide-kiln-draft-bellows', full60)).toBe(false);

    const sB = createCombatState(73002, 'ridgebreaker');
    sB.tide = 5;
    expect(applyUpgradeCard(sB, 'tide-kiln-draft-bellows', full60)).toBe(true);
    expect(applyUpgradeCard(sB, 'survival-weld-drone-bay', full60)).toBe(false);

    const card27 = BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows']!;
    expect(card27.ruleHook.ruleChangeSummary).toContain('焊修机蜂坞');
    expect(getCardVisualMeta('tide-kiln-draft-bellows')!.detailSummary).toContain('焊修机蜂坞');
  });

  it('[54847481-R7 #4 P1] #60 gravity-barricade-rig funnels #34 dual-rail ashers INTO wing barricades so BOTH chew-down and 12% mutual DR stay genuinely active', () => {
    const full60 = [
      ...ALL_UPGRADE_CARDS,
      ...BATCH4A1_EXPANSION_CARDS,
      ...BATCH4B1_EXPANSION_CARDS,
      ...BATCH4B2_EXPANSION_CARDS,
    ];
    const s = createCombatState(74001, 'ridgebreaker');
    s.tide = 5;
    expect(applyUpgradeCard(s, 'tide-gravity-barricade-rig', full60)).toBe(true);
    expect(applyUpgradeCard(s, 'tide-rail-corridor-protocol', full60)).toBe(true);
    // Spawn rail ashers at the exact innermost edge of #34 rails (175+12=187 left, 365-12=353 right), above barricades y=420
    const aL = injectAsher(s, { id: 97401, x: 187, y: 420, hp: 1000, maxHp: 1000, speed: 42, vy: 42, contactDamage: 30 });
    const aR = injectAsher(s, { id: 97402, x: 353, y: 420, hp: 1000, maxHp: 1000, speed: 42, vy: 42, contactDamage: 30 });
    expect(computeRailCorridorMutualDrExpansion(s, aL)).toBeCloseTo(0.12, 6);

    const barsBefore = s.deployables.filter((d) => d.kind === 'gravity_barricade');
    expect(barsBefore.length).toBe(2);
    const leftBar = barsBefore.find((d) => d.side === -1)!;
    const rightBar = barsBefore.find((d) => d.side === 1)!;
    const leftHpBefore = leftBar.hp;
    const rightHpBefore = rightBar.hp;

    // Step 150 ticks (2.5s): pre-fix yanked BOTH to x=270 (gap 1.5px -> DR=0, barricades immortal at 85 HP!).
    // Post-fix: BOTH funnel outward into their wing barricades (160 & 380), keeping gap >= 60px (DR=0.12) AND chewing barricades!
    for (let t = 0; t < 150; t += 1) {
      stepSim(s, IDLE_INPUT);
    }
    expect(Math.abs(aR.x - aL.x), '#34 dual-rail gap must remain >= 60px (not collapsed to centerX=270)').toBeGreaterThanOrEqual(180);
    expect(computeRailCorridorMutualDrExpansion(s, aL), '#34 12% mutual DR must stay active').toBeCloseTo(0.12, 6);
    expect(leftBar.hp, 'left wing barricade must take chew damage from #34 left rail').toBeLessThan(leftHpBefore);
    expect(rightBar.hp, 'right wing barricade must take chew damage from #34 right rail').toBeLessThan(rightHpBefore);
  });

  it('[54847481-R7 #5 P1] #34 removes O(N^2) AshtideScene rail loop and preserves exact mutual-DR parity under same-tick mutation', () => {
    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    expect(sceneSrc.includes('for (let j = i + 1; j < railAshers.length; j += 1)'), 'AshtideScene O(N^2) rail loop removed').toBe(false);
    expect(sceneSrc.includes('hasRailCorridorMutualDrActiveExpansion(this.sim)'), 'AshtideScene uses O(N) helper').toBe(true);
    // Verify computeRailCorridorMutualDrExpansion responds immediately to same-tick direct mutation
    const full60 = [...ALL_UPGRADE_CARDS, ...BATCH4A1_EXPANSION_CARDS];
    const s = createCombatState(75001, 'ridgebreaker');
    s.tide = 5;
    expect(applyUpgradeCard(s, 'tide-rail-corridor-protocol', full60)).toBe(true);
    const aL = injectAsher(s, { id: 97501, x: 175, y: 420, hp: 500, maxHp: 500, speed: 0, vy: 0 });
    const aR = injectAsher(s, { id: 97502, x: 365, y: 420, hp: 500, maxHp: 500, speed: 0, vy: 0 });
    expect(computeRailCorridorMutualDrExpansion(s, aL)).toBeCloseTo(0.12, 6);
    expect(hasRailCorridorMutualDrActiveExpansion(s)).toBe(true);
    aR.x = 220; // direct same-tick mutation puts both on left rail
    expect(computeRailCorridorMutualDrExpansion(s, aL)).toBe(0);
    expect(hasRailCorridorMutualDrActiveExpansion(s)).toBe(false);

    // 150-trial randomized fuzz parity against naive O(N^2) oracle (including single-rail 100 ashers, bosses, NaN, boundary |dx|=60 & |dy|=yBand)
    let seed = 0x54847481;
    const rng = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const centerX = (s.world.roadLeft + s.world.roadRight) * 0.5;
    const yBand = s.expansionMods!.railCorridorYBandPx ?? 36;
    for (let trial = 0; trial < 150; trial += 1) {
      const count = trial === 0 ? 100 : Math.floor(rng() * 35);
      s.ashers = [];
      for (let i = 0; i < count; i += 1) {
        const singleRail = trial === 0 || trial % 5 === 0;
        const x = singleRail ? 175 + (rng() - 0.5) * 40 : 60 + rng() * 420;
        const y = 100 + rng() * 680;
        s.ashers.push({
          ...aL,
          id: 98000 + trial * 200 + i,
          x: trial === 1 && i === 0 ? Number.NaN : x,
          y,
          hp: rng() < 0.08 ? 0 : 100,
          isBoss: rng() < 0.08,
          phaseTransitionTicks: rng() < 0.06 ? 5 : 0,
        });
      }
      // Naive O(N^2) oracle
      let oracleAny = false;
      for (let i = 0; i < s.ashers.length && !oracleAny; i += 1) {
        const a = s.ashers[i]!;
        if (a.hp <= 0 || a.isBoss || (a.phaseTransitionTicks ?? 0) > 0 || a.y + a.radius <= 116 || !Number.isFinite(a.x)) continue;
        for (let j = i + 1; j < s.ashers.length; j += 1) {
          const b = s.ashers[j]!;
          if (b.hp <= 0 || b.isBoss || (b.phaseTransitionTicks ?? 0) > 0 || b.y + b.radius <= 116 || !Number.isFinite(b.x)) continue;
          if ((a.x < centerX) !== (b.x < centerX) && Math.abs(a.x - b.x) >= 60 - 1e-9 && Math.abs(a.y - b.y) <= yBand + 1e-9) {
            oracleAny = true;
            break;
          }
        }
      }
      expect(hasRailCorridorMutualDrActiveExpansion(s), `trial=${trial} n=${count}`).toBe(oracleAny);
    }
  });

  it('[54847481-R7 #6 P2] closes stale fallback/copy/docs regressions (#27 330t scene fallback, docs #37 +5% & #59 non-conflict, #31 heat cardSummary)', () => {
    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    expect(sceneSrc.includes('KILN_DRAFT_DEFAULT_DURATION_TICKS = 330'), 'AshtideScene #27 fallback = 330t').toBe(true);
    const doc = readFileSync(resolve(process.cwd(), 'docs/CARDS.md'), 'utf8');
    const row6 = doc.split('\n').find((line) => line.includes('焦海油气连环炸')) ?? '';
    expect(row6).toContain('产热 +5%');
    expect(row6).not.toContain('产热 +8%');
    const row8 = doc.split('\n').find((line) => line.includes('零暴铸盾工程阵')) ?? '';
    expect(row8).not.toContain('#51 熔壳铸盾炉');
    const meta31 = getCardVisualMeta('ballistics-casing-bypass')!;
    expect(meta31.cardSummary).toContain('热');
    expect(meta31.cardSummary.length).toBeLessThanOrEqual(25);
    expect(meta31.cardSummary).not.toMatch(/\d/);
  });
});
