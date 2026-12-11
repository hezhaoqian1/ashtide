import { describe, expect, it } from 'vitest';
import {
  ProceduralSoundEngine,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioNodeLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
} from '../src/audio/index.ts';
import { EXPANSION_CARD_BY_ID } from '../src/data/cardsExpansion.ts';
import {
  ASHLINGS,
  FIELD_TUNINGS,
  TIDEBRINGER_BY_ID,
  TIDEBRINGER_BY_TIDE,
  TIDEBRINGERS,
  TIDES,
  TURRETS,
  UPGRADE_CARDS,
  getTidebringerPresentation,
  type TidebringerDef,
} from '../src/data/index.ts';
import {
  adaptSimEventsToRenderEvents,
  adaptSimStateToRenderSnapshot,
} from '../src/render/simAdapter.ts';
import {
  BOSS_CORRIDOR_HALF_WIDTH,
  BOSS_ENGAGE_Y,
  BOSS_WARNING_LEAD_TICKS,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  ROAD_TO_WORLD_SCALE,
  TETHER_BREAK_SHIELD_BACKFIRE_RATIO,
  TETHER_BREAK_STAGGER_TICKS,
  TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
  computeShieldTetherReduction,
  countLiveShieldTethers,
  createSimState,
  getDefaultTideConfig,
  hashSimState,
  isBossEntering,
  makeWardenSpec,
  spawnTidebringerSummons,
  stepSim,
  type Asher,
  type BossAbilityEvent,
  type BossPhaseChangeEvent,
  type BossSpawnEvent,
  type BossWarningEvent,
  type HitEvent,
  type KillEvent,
  type RunEndEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
  type TurretSpec,
} from '../src/sim/index.ts';
import {
  BARRAGE_CORE_EXPOSED_HARDNESS,
  BARRAGE_CORE_EXPOSED_SHIELD_DR,
  computeHeatFlareVentCoolAmount,
  isTidebringerBarrageCoreExposed,
  isTurretHeatFlareVentReady,
  notifySummonedEscortKilled,
} from '../src/sim/tidebringer.ts';
import { validateGameData, type GameDataBundle } from '../tools/balance/validate.ts';

function makeVeilcasterSoloTide(
  extraGroups: TideConfig['groups'] = [],
  startDelayTicks = 0,
): (tide: number) => TideConfig {
  return (tide) => ({
    tide: tide === 1 ? 10 : tide,
    name: '灰幕铸潮者单测潮',
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        spec: makeWardenSpec(10),
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks,
        laneX: [HIGHWAY_LANES[2]!],
      },
      ...extraGroups,
    ],
  });
}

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

function findBoss(state: SimState): Asher {
  const boss = state.ashers.find((a) => a.isBoss);
  if (!boss) {
    throw new Error('Expected live Tidebringer boss in state.ashers');
  }
  return boss;
}

function makeMinimalAudioCtx(): {
  readonly ctx: AudioContextLike;
  oscCount: () => number;
  advanceSec: (dt: number) => void;
} {
  let nowSec = 0;
  let createdOscs = 0;
  const makeParam = (initial = 0): AudioParamLike => ({
    value: initial,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    cancelScheduledValues() {},
  });
  const nodeBase: AudioNodeLike = {
    connect(dest) {
      return dest;
    },
    disconnect() {},
  };
  const ctx: AudioContextLike = {
    get state() {
      return 'running' as const;
    },
    get currentTime() {
      return nowSec;
    },
    sampleRate: 44100,
    destination: nodeBase,
    resume: () => Promise.resolve(),
    close: () => Promise.resolve(),
    createGain: (): GainNodeLike => ({
      ...nodeBase,
      gain: makeParam(1),
    }),
    createOscillator: (): OscillatorNodeLike => {
      createdOscs += 1;
      return {
        ...nodeBase,
        type: 'sine',
        frequency: makeParam(440),
        onended: null,
        start() {},
        stop() {},
      };
    },
    createBiquadFilter: (): BiquadFilterNodeLike => ({
      ...nodeBase,
      type: 'lowpass',
      frequency: makeParam(1000),
      Q: makeParam(1),
    }),
    createDynamicsCompressor: (): DynamicsCompressorNodeLike => ({
      ...nodeBase,
      threshold: makeParam(-14),
      knee: makeParam(18),
      ratio: makeParam(4),
      attack: makeParam(0.003),
      release: makeParam(0.15),
    }),
    createBuffer: (_channels: number, length: number, sampleRate: number): AudioBufferLike => {
      const data = new Float32Array(length);
      return {
        length,
        sampleRate,
        getChannelData: () => data,
      };
    },
    createBufferSource: (): AudioBufferSourceNodeLike => ({
      ...nodeBase,
      buffer: null,
      loop: false,
      onended: null,
      start() {},
      stop() {},
    }),
  };
  return {
    ctx,
    oscCount: () => createdOscs,
    advanceSec: (dt: number) => {
      nowSec += dt;
    },
  };
}

function cloneValidBundle(): {
  turrets: typeof TURRETS;
  cards: typeof UPGRADE_CARDS;
  ashlings: typeof ASHLINGS;
  tides: typeof TIDES;
  tunings: typeof FIELD_TUNINGS;
  tidebringers: TidebringerDef[];
} {
  return {
    turrets: TURRETS,
    cards: UPGRADE_CARDS,
    ashlings: ASHLINGS,
    tides: TIDES,
    tunings: FIELD_TUNINGS,
    tidebringers: TIDEBRINGERS.map((tb) => structuredClone(tb)),
  };
}

describe('Tide 10 Tidebringer #2: 灰幕铸潮者 (tidebringer-veilcaster)', () => {
  it('1. spawns tidebringer-veilcaster on default Tide 10 with 2s warning, corridor parting, entrance invulnerability, and one-shot Phase 1 fissure-husk flank summons', () => {
    const def = TIDEBRINGER_BY_TIDE[10];
    expect(def).toBeDefined();
    expect(def?.id).toBe('tidebringer-veilcaster');
    expect(TIDEBRINGER_BY_ID['tidebringer-veilcaster']).toBe(def);

    const presentation = getTidebringerPresentation(def!);
    expect(presentation).toEqual({
      id: 'tidebringer-veilcaster',
      tideNumber: 10,
      name: '灰幕铸潮者',
      subtitle: '护盾织网',
      formNames: ['灰幕织盾', '交叉火力', '孤幕崩压'],
      phaseThresholds: [0.65, 0.32],
      deathTier: 'standard',
    });

    const t10 = getDefaultTideConfig(10);
    expect(t10.isBossTide).toBe(true);
    const bossGroup = t10.groups.find((g) => g.spec.isBoss);
    expect(bossGroup?.spec.id).toBe('tidebringer-veilcaster');
    expect(bossGroup?.spec.maxHp).toBe(1140); // 950 * 1.2
    expect(bossGroup?.spec.maxShield).toBe(182); // round(1140 * 0.16)
    expect(bossGroup?.spec.shieldTetherReduction).toBe(0.45);
    expect(bossGroup?.spec.shieldTetherMaxLinks).toBe(2);
    expect(bossGroup?.startDelayTicks).toBe(Math.round(3 * TICK_RATE));

    const state = createSimState(10001, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      turretSpec: makePrecisionTurret({ damage: 500 }),
      tideProvider: () => ({ ...getDefaultTideConfig(10), tide: 10, intermissionTicks: 0 }),
    });

    let warningEv: BossWarningEvent | undefined;
    let spawnEv: BossSpawnEvent | undefined;
    let corridorPartingObserved = false;

    for (let t = 0; t < 200; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const w = evs.find((e): e is BossWarningEvent => e.type === 'boss_warning');
      if (w && !warningEv) {
        warningEv = w;
      }
      const s = evs.find((e): e is BossSpawnEvent => e.type === 'boss_spawn');
      if (s && !spawnEv) {
        spawnEv = s;
        break;
      }
      if (warningEv && !spawnEv) {
        const nonBossUpper = state.ashers.filter(
          (a) => !a.isBoss && a.hp > 0 && a.y > 40 && a.y < 300,
        );
        if (
          nonBossUpper.length > 0 &&
          nonBossUpper.some((a) => Math.abs(a.x - TURRET_X) >= BOSS_CORRIDOR_HALF_WIDTH)
        ) {
          corridorPartingObserved = true;
        }
      }
    }

    expect(warningEv).toBeDefined();
    expect(warningEv?.name).toBe('灰幕铸潮者');
    expect(warningEv?.leadTicks).toBe(BOSS_WARNING_LEAD_TICKS);
    expect(corridorPartingObserved).toBe(true);

    expect(spawnEv).toBeDefined();
    expect(spawnEv?.name).toBe('灰幕铸潮者');
    expect(spawnEv?.formIndex).toBe(1);

    const boss = findBoss(state);
    expect(boss.kind).toBe('tidebringer-veilcaster');
    expect(boss.tidebringerId).toBe('tidebringer-veilcaster');
    expect(boss.radius).toBe(46);
    expect(boss.hp).toBe(1140);
    expect(boss.shield).toBe(182);
    expect(isBossEntering(boss)).toBe(true);
    expect(boss.phase1SummonTriggered).toBe(false);

    // While entering (y < BOSS_ENGAGE_Y = 148): fully invulnerable AND no Phase 1 summons yet
    let hitsWhileEntering = 0;
    let entranceFinishTick = -1;
    let phase1SummonEvs: BossAbilityEvent[] = [];

    for (let t = 0; t < 350; t += 1) {
      const wasEntering = isBossEntering(boss);
      const evs = stepSim(state, { aimX: boss.x, aimY: Math.max(80, boss.y), holdFire: wasEntering });
      for (const ev of evs) {
        if (wasEntering && ev.type === 'hit' && ev.targetId === boss.id) {
          hitsWhileEntering += 1;
        }
        if (ev.type === 'boss_ability' && ev.abilityKind === 'summon') {
          phase1SummonEvs.push(ev);
        }
      }
      if (wasEntering && !isBossEntering(boss)) {
        entranceFinishTick = state.tick;
        break;
      }
      expect(boss.summonedInPhaseCount).toBe(0);
    }

    expect(hitsWhileEntering).toBe(0);
    expect(entranceFinishTick).toBeGreaterThan(0);
    expect(boss.y).toBeGreaterThanOrEqual(BOSS_ENGAGE_Y);
    expect(boss.phase1SummonTriggered).toBe(true);

    // Phase 1 onEnterCount: 2 fissure-husk flank escorts spawned ONCE with summonerBossId === boss.id
    expect(phase1SummonEvs.length).toBe(1);
    expect(phase1SummonEvs[0]!.value).toBe(2);
    expect(boss.summonedInPhaseCount).toBe(2);
    expect(boss.activeTetherCount).toBe(2);

    const tetheredEscorts = state.ashers.filter(
      (a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id,
    );
    expect(tetheredEscorts.length).toBe(2);
    expect(tetheredEscorts.every((e) => e.kind === 'fissure-husk')).toBe(true);

    // Stepping another 60 ticks must NOT duplicate onEnterCount summons
    const extraSummons: BossAbilityEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'summon') {
          extraSummons.push(ev);
        }
      }
    }
    expect(extraSummons.length).toBe(0);
    expect(boss.summonedInPhaseCount).toBe(2);
  });

  it('2. enforces P1 shield_tether (45% unshreddable DR + 18% escort_bulwark), emits shield_tether trigger on last escort kill, restores 100% damage, and re-tethers on periodic summon', () => {
    const state = createSimState(10002, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: makeVeilcasterSoloTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'escort_outside', maxHp: 500, speed: 0, armor: 0 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[4]!],
        },
      ]),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    const outside = state.ashers.find((a) => a.kind === 'escort_outside')!;
    boss.x = TURRET_X;
    boss.y = 320;
    outside.x = TURRET_X + 180; // > 180 * 0.75 = 135px aura
    outside.y = 320;

    // Trigger entrance completion & Phase 1 onEnterCount summons (2 fissure-husk)
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(boss.entranceComplete).toBe(true);
    expect(boss.phase1SummonTriggered).toBe(true);
    const escorts = state.ashers.filter((a) => a.summonerBossId === boss.id);
    expect(escorts.length).toBe(2);
    expect(countLiveShieldTethers(state, boss)).toBe(2);
    expect(computeShieldTetherReduction(state, boss)).toBe(0.45);
    expect(boss.activeTetherCount).toBe(2);

    // Keep escorts parked cleanly inside aura (dist = 100 <= 135) and clear line of sight to boss
    const escortA = escorts[0]!;
    const escortB = escorts[1]!;
    escortA.x = TURRET_X - 100;
    escortA.y = 320;
    escortA.speed = 0;
    escortA.vy = 0;
    escortB.x = TURRET_X + 100;
    escortB.y = 320;
    escortB.speed = 0;
    escortB.vy = 0;
    boss.speed = 0;
    boss.vy = 0;

    // A. Hit boss with armorShred = 1.0 while tethered -> tether DR (45%) MUST NOT be bypassed by armorShred!
    // Shield damage should be exact 55 (100 * (1 - 0.45)) even with 100% armorShred.
    state.cardMods.baseArmorShred = 1.0;
    let tetheredShieldHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !tetheredShieldHit; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      tetheredShieldHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
    }
    expect(tetheredShieldHit).toBeDefined();
    expect(tetheredShieldHit?.shieldDamage).toBeCloseTo(55, 5);
    expect(tetheredShieldHit?.armorMitigated).toBeCloseTo(45, 5);

    // Also verify tethered HP damage when boss shield is 0 and armorShred = 1.0 -> exact 55 HP damage
    boss.shield = 0;
    const hpBeforeTethered = boss.hp;
    state.turret.fireCooldown = 0;
    let tetheredHpHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !tetheredHpHit; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      tetheredHpHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
    }
    expect(tetheredHpHit?.hpDamage).toBeCloseTo(55, 5);
    expect(boss.hp).toBeCloseTo(hpBeforeTethered - 55, 5);

    // B. Verify escort_bulwark 18% DR on nearby escort vs 0% outside aura
    escortA.shield = 0;
    escortA.hp = 200;
    escortA.maxHp = 200;
    const escortAHpBefore = escortA.hp;
    state.turret.fireCooldown = 0;
    let escortInsideHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !escortInsideHit; t += 1) {
      const evs = stepSim(state, { aimX: escortA.x, aimY: escortA.y, holdFire: t === 0 });
      escortInsideHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === escortA.id);
    }
    expect(escortInsideHit?.damage).toBeCloseTo(82, 5); // 18% escort_bulwark DR
    expect(escortA.hp).toBeCloseTo(Math.max(0, escortAHpBefore - 82), 5);

    state.turret.fireCooldown = 0;
    let outsideHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !outsideHit; t += 1) {
      const evs = stepSim(state, { aimX: outside.x, aimY: outside.y, holdFire: t === 0 });
      outsideHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === outside.id);
    }
    expect(outsideHit?.damage).toBeCloseTo(100, 5); // 0% outside aura

    // C. Kill escortA only -> activeTetherCount drops 2 -> 1, NO shield_tether break event yet, DR still 45%
    escortA.hp = 10;
    state.turret.fireCooldown = 0;
    let breakAfterFirstKill = false;
    for (let t = 0; t < 15 && escortA.hp > 0; t += 1) {
      const evs = stepSim(state, { aimX: escortA.x, aimY: escortA.y, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether')) {
        breakAfterFirstKill = true;
      }
    }
    expect(breakAfterFirstKill).toBe(false);
    expect(boss.activeTetherCount).toBe(1);
    expect(computeShieldTetherReduction(state, boss)).toBe(0.45);

    // D. Kill escortB -> activeTetherCount drops 1 -> 0, emits boss_ability(shield_tether, trigger, 0)
    escortB.shield = 0;
    escortB.hp = 10;
    state.turret.fireCooldown = 0;
    let tetherBreakEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 15 && !tetherBreakEv; t += 1) {
      const evs = stepSim(state, { aimX: escortB.x, aimY: escortB.y, holdFire: t === 0 });
      tetherBreakEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'shield_tether' && e.phase === 'trigger',
      );
    }
    expect(tetherBreakEv).toBeDefined();
    expect(tetherBreakEv?.targetId).toBe(boss.id);
    expect(tetherBreakEv?.kind).toBe('tidebringer-veilcaster');
    expect(tetherBreakEv?.value).toBe(0);
    expect(boss.activeTetherCount).toBe(0);
    expect(computeShieldTetherReduction(state, boss)).toBe(0);

    // E. Hit Veilcaster now -> exact 100% damage (100 HP) restored!
    const hpBeforeUntethered = boss.hp;
    state.turret.fireCooldown = 0;
    let untetheredHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !untetheredHit; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      untetheredHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
    }
    expect(untetheredHit?.hpDamage).toBeCloseTo(100, 5);
    expect(boss.hp).toBeCloseTo(hpBeforeUntethered - 100, 5);

    // F. Advance to Phase 1 periodic summon (11.0s = 660 ticks) -> spawns 3rd fissure-husk (maxTotalSummons = 3) and re-engages tether!
    let periodicSummonSeen = false;
    for (let t = 0; t < 700 && !periodicSummonSeen; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'summon')) {
        periodicSummonSeen = true;
      }
    }
    expect(periodicSummonSeen).toBe(true);
    expect(boss.summonedInPhaseCount).toBe(3);
    expect(boss.activeTetherCount).toBe(1);
    expect(computeShieldTetherReduction(state, boss)).toBe(0.45);
  });

  it('3. enforces Phase-Gate anti-skip clamp at 65% (741 HP) and 32% (365 HP) with transition invulnerability and clears tether on Phase 2 entry', () => {
    const state = createSimState(10003, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10_000,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeVeilcasterSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 320;
    // Complete entrance & spawn 2 tethered escorts; keep them alive to verify Phase 2 clears tether!
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(boss.activeTetherCount).toBe(2);

    // Fire 9999-damage burst at boss -> must clamp strictly at ceil(1140 * 0.65) = 741, NEVER skip Phase 2!
    let phase2Ev: BossPhaseChangeEvent | undefined;
    for (let t = 0; t < 15 && !phase2Ev; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      phase2Ev = evs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
    }

    expect(phase2Ev).toBeDefined();
    expect(phase2Ev?.fromForm).toBe(1);
    expect(phase2Ev?.toForm).toBe(2);
    expect(phase2Ev?.phaseName).toBe('交叉火力');
    expect(phase2Ev?.shieldGranted).toBe(114); // round(1140 * 0.10)
    expect(boss.hp).toBe(741); // ceil(1140 * 0.65)
    expect(boss.formIndex).toBe(2);
    expect(boss.phaseTransitionTicks).toBe(Math.round(0.45 * TICK_RATE)); // 27 ticks
    expect(boss.shieldTetherReduction).toBe(0);
    expect(boss.shieldTetherMaxLinks).toBe(0);
    expect(boss.activeTetherCount).toBe(0);
    expect(computeShieldTetherReduction(state, boss)).toBe(0);

    // Clear escorts for clean line of sight, verify invulnerability across remaining stagger ticks
    state.ashers = state.ashers.filter((a) => a.isBoss);
    for (let t = 0; t < 26; t += 1) {
      state.turret.fireCooldown = 0;
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
      expect(evs.some((e) => e.type === 'hit' && e.targetId === boss.id)).toBe(false);
      expect(boss.hp).toBe(741);
    }
    expect(boss.phaseTransitionTicks).toBe(1);

    // End stagger on next tick
    state.projectiles = [];
    stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
    expect(boss.phaseTransitionTicks).toBe(0);

    // Fire 9999-damage burst -> clamps strictly at ceil(1140 * 0.32) = 365 into Phase 3!
    state.turret.fireCooldown = 0;
    let phase3Ev: BossPhaseChangeEvent | undefined;
    for (let t = 0; t < 15 && !phase3Ev; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      phase3Ev = evs.find((e): e is BossPhaseChangeEvent => e.type === 'boss_phase_change');
    }
    expect(phase3Ev).toBeDefined();
    expect(phase3Ev?.fromForm).toBe(2);
    expect(phase3Ev?.toForm).toBe(3);
    expect(phase3Ev?.phaseName).toBe('孤幕崩压');
    expect(phase3Ev?.shieldGranted).toBe(91); // round(1140 * 0.08)
    expect(boss.hp).toBe(365); // ceil(1140 * 0.32)
    expect(boss.formIndex).toBe(3);
    expect(boss.phaseTransitionTicks).toBe(Math.round(0.5 * TICK_RATE)); // 30 ticks
  });

  it('4. executes P2 交叉火力: halts at stopRange=380 (y=535), summons ember-spitters, telegraphs ranged_barrage 0.95s -> 6 dmg, and withholds fire out of range', () => {
    const state = createSimState(10004, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeVeilcasterSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 220; // Out of barrage range: 820 - 220 = 600 > 600 * 0.75 = 450
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });

    // Trigger Phase 2
    for (let t = 0; t < 15 && boss.formIndex === 1; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(2);
    expect(boss.speed).toBe(34);
    expect(boss.stopRange).toBeCloseTo(380 * ROAD_TO_WORLD_SCALE, 5); // 285 -> stopY = 535

    // Verify 2 entry ember-spitters summoned
    const entrySpitters = state.ashers.filter(
      (a) => !a.isBoss && a.kind === 'ember-spitter' && a.summonerBossId === boss.id,
    );
    expect(entrySpitters.length).toBe(2);
    expect(boss.summonedInPhaseCount).toBe(2);

    // Remove spitters so turret_hit events come ONLY from Veilcaster's ranged_barrage
    state.ashers = state.ashers.filter((a) => a.isBoss);

    // Wait out stagger + pin Veilcaster out of range (y = 220, speed = 0) past 4.4s cooldown -> MUST NOT fire!
    boss.speed = 0;
    boss.vy = 0;
    let outOfRangeBarrageEvents = 0;
    for (let t = 0; t < 360; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'ranged_barrage') {
          outOfRangeBarrageEvents += 1;
        }
      }
    }
    expect(outOfRangeBarrageEvents).toBe(0);
    expect(state.hp).toBe(500);
    expect(boss.telegraphKind).toBeNull();

    // Now move Veilcaster just above stopY (y = 510, within 450px range) with real P2 speed (34)
    boss.y = 510;
    boss.speed = 34;
    boss.pressureCooldownTicks = 5;

    let teleTick = -1;
    let triggerTick = -1;
    let barrageTurretHit: TurretHitEvent | undefined;
    let sawRenderBarrageSnap = false;
    let sawRenderBarrageTeleEvent = false;
    let sawRenderBarrageTriggerEvent = false;
    const hpBeforeBarrage = state.hp;

    for (let t = 0; t < 200; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const rSnap = adaptSimStateToRenderSnapshot(state);
      const rEvs = adaptSimEventsToRenderEvents(evs, state);
      const rBoss = rSnap.enemies.find((e) => e.isBoss);
      if (rBoss?.telegraphKind === 'ranged_barrage') {
        sawRenderBarrageSnap = true;
      }
      for (const rev of rEvs) {
        if (rev.type === 'boss_ability' && rev.abilityKind === 'ranged_barrage') {
          if (rev.phase === 'telegraph') sawRenderBarrageTeleEvent = true;
          if (rev.phase === 'trigger') sawRenderBarrageTriggerEvent = true;
        }
      }
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'ranged_barrage') {
          if (ev.phase === 'telegraph' && teleTick < 0) {
            teleTick = ev.tick;
            expect(ev.value).toBe(3);
          } else if (ev.phase === 'trigger' && triggerTick < 0) {
            triggerTick = ev.tick;
            expect(ev.value).toBe(3);
          }
        } else if (ev.type === 'turret_hit' && ev.targetId === boss.id && !barrageTurretHit) {
          barrageTurretHit = ev;
        }
      }
      // Keep spitters from periodic summons from polluting turret_hit
      if (state.ashers.length > 1) {
        state.ashers = state.ashers.filter((a) => a.isBoss);
      }
    }

    // Halted exactly at stopY = 820 - 380 * 0.75 = 535
    expect(boss.y).toBeCloseTo(DEFENSE_LINE_Y - 380 * ROAD_TO_WORLD_SCALE, 5);
    expect(boss.vy).toBe(0);

    // Exact 0.95s (57 ticks) telegraph -> 3 * 2 = 6 hull damage, cleanly forwarded by simAdapter
    expect(teleTick).toBeGreaterThan(0);
    expect(triggerTick - teleTick).toBe(Math.round(0.95 * TICK_RATE));
    expect(sawRenderBarrageSnap).toBe(true);
    expect(sawRenderBarrageTeleEvent).toBe(true);
    expect(sawRenderBarrageTriggerEvent).toBe(true);
    expect(barrageTurretHit).toBeDefined();
    expect(barrageTurretHit?.damage).toBe(6);
    expect(state.hp).toBe(hpBeforeBarrage - 6);
    expect(state.tideState.breachedInTide).toBe(1);
    expect(state.tideState.hullLossInTide).toBe(6);

    // Verify breach/incoming damage multiplier scales ranged_barrage cleanly with 2dp precision (6 * 1.12 = 6.72)
    expect(applyUpgradeCard(state, 'tide-blood-surge')).toBe(true);
    boss.pressureCooldownTicks = 1;
    let scaledHit: TurretHitEvent | undefined;
    for (let t = 0; t < 80 && !scaledHit; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      scaledHit = evs.find((e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === boss.id);
      if (state.ashers.length > 1) {
        state.ashers = state.ashers.filter((a) => a.isBoss);
      }
    }
    expect(scaledHit?.damage).toBe(Number((6 * state.cardMods.breachDamageMultiplier).toFixed(2)));
  });

  it('5. executes P3 孤幕崩压: marches forward (stopRange=0) while firing 3x3=9 ranged_barrage on 4.2s cadence and accounts entry cinder-darts in totalToSpawn', () => {
    const state = createSimState(10005, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeVeilcasterSoloTide(),
    });

    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 450;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });

    // Advance P1 -> P2
    for (let t = 0; t < 15 && boss.formIndex === 1; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    state.ashers = state.ashers.filter((a) => a.isBoss);
    for (let t = 0; t < 30; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
    }

    // Advance P2 -> P3
    for (let t = 0; t < 15 && boss.formIndex === 2; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(3);
    expect(boss.stopRange).toBe(0);
    expect(boss.speed).toBe(34);
    expect(boss.summonedInPhaseCount).toBe(2);

    const p3Escorts = state.ashers.filter(
      (a) => !a.isBoss && a.kind === 'cinder-dart' && a.summonerBossId === boss.id,
    );
    expect(p3Escorts.length).toBe(2);

    // Park P3 escorts off to the side so they do not interfere while we inspect P3 marching + barrage cadence
    p3Escorts[0]!.x = HIGHWAY_LANES[0]!;
    p3Escorts[0]!.y = 280;
    p3Escorts[0]!.speed = 0;
    p3Escorts[0]!.vy = 0;
    p3Escorts[1]!.x = HIGHWAY_LANES[4]!;
    p3Escorts[1]!.y = 280;
    p3Escorts[1]!.speed = 0;
    p3Escorts[1]!.vy = 0;

    // Wait out 30-tick Phase 3 stagger, then march and observe 2 barrages
    boss.y = 390;
    const yStart = boss.y;
    const teleTicks: number[] = [];
    const triggerTicks: number[] = [];
    const barrageDamages: number[] = [];

    for (let t = 0; t < 760 && triggerTicks.length < 2; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const ev of evs) {
        if (ev.type === 'boss_ability' && ev.abilityKind === 'ranged_barrage') {
          if (ev.phase === 'telegraph') {
            teleTicks.push(ev.tick);
          } else if (ev.phase === 'trigger') {
            triggerTicks.push(ev.tick);
          }
        } else if (ev.type === 'turret_hit' && ev.targetId === boss.id) {
          barrageDamages.push(ev.damage);
        }
      }
    }

    // Marched steadily forward toward defense line during Phase 3 barrages
    expect(boss.y).toBeGreaterThan(yStart + 220);
    expect(triggerTicks.length).toBe(2);
    expect(triggerTicks[0]! - teleTicks[0]!).toBe(Math.round(0.85 * TICK_RATE)); // 51 ticks
    expect(teleTicks[1]! - triggerTicks[0]!).toBe(Math.round(4.2 * TICK_RATE)); // 252 ticks
    expect(barrageDamages).toEqual([9, 9]); // 3 * 3 = 9 dmg per barrage

    // Kill Veilcaster while its P3 summoned cinder-darts are still alive -> tide MUST NOT early-clear!
    let bossKilled = false;
    let clearedEarly = false;
    for (let t = 0; t < 20 && !bossKilled; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      if (evs.some((e): e is KillEvent => e.type === 'kill' && e.isBoss)) {
        bossKilled = true;
      }
      if (evs.some((e) => e.type === 'tide_clear')) {
        clearedEarly = true;
      }
    }
    expect(bossKilled).toBe(true);
    expect(clearedEarly).toBe(false);
    expect(state.phase).toBe('combat');
    expect(state.ashers.some((a) => a.id === p3Escorts[0]!.id)).toBe(true);
    expect(state.tideProgress).toBeLessThan(1);

    // Kill remaining P3 escorts -> tide now clears cleanly
    for (const esc of p3Escorts) {
      for (let t = 0; t < 20 && esc.hp > 0 && state.phase === 'combat'; t += 1) {
        stepSim(state, { aimX: esc.x, aimY: esc.y, holdFire: true });
      }
    }
    expect(state.phase).toBe('victory');
    expect(state.tideProgress).toBe(1);
  });

  it('6. preserves bit-identical determinism, hash sensitivity for all new fields, adapter forwarding, and soundEngine synthesis', () => {
    function runTide10Battle(seed: number): {
      readonly hashes: string[];
      readonly phasesSeen: number[];
      readonly abilitiesSeen: string[];
      readonly sawTetherActive: boolean;
      readonly sawSummonerLink: boolean;
    } {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 2000,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 42,
          fireRate: 9,
          pierce: 2,
          heatPerShot: 1.2,
          coolRate: 24,
        },
        tideProvider: () => ({ ...getDefaultTideConfig(10), tide: 10, intermissionTicks: 0 }),
      });

      const hashes: string[] = [hashSimState(state)];
      const phasesSeen: number[] = [];
      const abilitiesSeen: string[] = [];
      let sawTetherActive = false;
      let sawSummonerLink = false;

      for (let t = 0; t < 2400 && state.phase === 'combat'; t += 1) {
        const engageable = state.ashers
          .filter((a) => a.hp > 0 && a.y + a.radius > 74 && !isBossEntering(a) && (a.phaseTransitionTicks ?? 0) <= 0)
          .sort((a, b) => {
            // Target tethered escorts first, then closest threat / boss
            const aTethered = a.summonerBossId !== undefined ? 0 : 1;
            const bTethered = b.summonerBossId !== undefined ? 0 : 1;
            if (aTethered !== bTethered) return aTethered - bTethered;
            return b.y - a.y || a.id - b.id;
          });
        const target = engageable[0];
        const evs: readonly SimEvent[] = stepSim(state, {
          aimX: target?.x ?? TURRET_X,
          aimY: target?.y ?? 250,
          holdFire: target !== undefined,
        });
        hashes.push(hashSimState(state));

        const renderSnap = adaptSimStateToRenderSnapshot(state);
        const renderEvs = adaptSimEventsToRenderEvents(evs, state);
        const bossSnap = renderSnap.enemies.find((e) => e.isBoss);
        if (bossSnap && bossSnap.shieldTetherActive && (bossSnap.shieldTetherCount ?? 0) > 0) {
          sawTetherActive = true;
        }
        if (renderSnap.enemies.some((e) => e.summonerBossId !== undefined)) {
          sawSummonerLink = true;
        }
        for (const rev of renderEvs) {
          if (rev.type === 'boss_phase_change') {
            phasesSeen.push(rev.toForm);
          } else if (rev.type === 'boss_ability') {
            abilitiesSeen.push(`${rev.abilityKind}:${rev.phase}`);
          }
        }
      }

      // StructuredClone & JSON round-trip parity
      const cloned = structuredClone(state);
      const jsonRoundTripped = JSON.parse(JSON.stringify(state)) as SimState;
      expect(hashSimState(cloned)).toBe(hashSimState(state));
      expect(hashSimState(jsonRoundTripped)).toBe(hashSimState(state));

      return {
        hashes,
        phasesSeen,
        abilitiesSeen,
        sawTetherActive,
        sawSummonerLink,
      };
    }

    const runA = runTide10Battle(20261130);
    const runB = runTide10Battle(20261130);
    expect(runA.hashes).toEqual(runB.hashes);
    expect(runA.phasesSeen).toEqual([2, 3]);
    expect(runA.abilitiesSeen).toContain('summon:trigger');
    expect(runA.abilitiesSeen).toContain('shield_tether:trigger');
    expect(runA.sawTetherActive).toBe(true);
    expect(runA.sawSummonerLink).toBe(true);

    // Explicit hash sensitivity check on EVERY newly introduced field on PendingSpawn.spec and Asher
    const baseState = createSimState(10006, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: () => getDefaultTideConfig(10),
    });
    const basePendingHash = hashSimState(baseState);
    const bossPendingIdx = baseState.tideState.pendingSpawns.findIndex((p) => p.spec.isBoss);
    expect(bossPendingIdx).toBeGreaterThanOrEqual(0);

    const modSpecDr = structuredClone(baseState);
    modSpecDr.tideState.pendingSpawns[bossPendingIdx] = {
      ...modSpecDr.tideState.pendingSpawns[bossPendingIdx]!,
      spec: {
        ...modSpecDr.tideState.pendingSpawns[bossPendingIdx]!.spec,
        shieldTetherReduction: 0.3,
      },
    };
    expect(hashSimState(modSpecDr)).not.toBe(basePendingHash);

    const modSpecLinks = structuredClone(baseState);
    modSpecLinks.tideState.pendingSpawns[bossPendingIdx] = {
      ...modSpecLinks.tideState.pendingSpawns[bossPendingIdx]!,
      spec: {
        ...modSpecLinks.tideState.pendingSpawns[bossPendingIdx]!.spec,
        shieldTetherMaxLinks: 3,
      },
    };
    expect(hashSimState(modSpecLinks)).not.toBe(basePendingHash);

    // Spawn boss + escorts and verify all 5 new Asher fields alter hashSimState
    const liveState = createSimState(10007, {
      totalTides: 1,
      enableUpgrades: false,
      tideProvider: makeVeilcasterSoloTide(),
    });
    stepSim(liveState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const liveBoss = findBoss(liveState);
    liveBoss.y = 320;
    stepSim(liveState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const baseLiveHash = hashSimState(liveState);

    const m1 = structuredClone(liveState);
    m1.ashers.find((a) => a.isBoss)!.phase1SummonTriggered = false;
    expect(hashSimState(m1)).not.toBe(baseLiveHash);

    const m2 = structuredClone(liveState);
    m2.ashers.find((a) => a.isBoss)!.shieldTetherReduction = 0.25;
    expect(hashSimState(m2)).not.toBe(baseLiveHash);

    const m3 = structuredClone(liveState);
    m3.ashers.find((a) => a.isBoss)!.shieldTetherMaxLinks = 4;
    expect(hashSimState(m3)).not.toBe(baseLiveHash);

    const m4 = structuredClone(liveState);
    m4.ashers.find((a) => a.isBoss)!.activeTetherCount = 1;
    expect(hashSimState(m4)).not.toBe(baseLiveHash);

    const m5 = structuredClone(liveState);
    m5.ashers.find((a) => !a.isBoss)!.summonerBossId = 9999;
    expect(hashSimState(m5)).not.toBe(baseLiveHash);

    // Audio synthesis for new boss abilities
    const audioHarness = makeMinimalAudioCtx();
    const engine = new ProceduralSoundEngine({ contextFactory: () => audioHarness.ctx });
    engine.unlock();
    const beforeOscs = audioHarness.oscCount();
    expect(engine.playBossAbility('ranged_barrage', 'telegraph')).toBe(true);
    audioHarness.advanceSec(0.2);
    expect(engine.playBossAbility('ranged_barrage', 'trigger')).toBe(true);
    audioHarness.advanceSec(0.2);
    expect(engine.playBossAbility('shield_tether', 'trigger')).toBe(true);
    audioHarness.advanceSec(0.2);
    expect(engine.playBossAbility('charge_interrupt', 'trigger')).toBe(true);
    audioHarness.advanceSec(0.2);
    expect(engine.playBossAbility('rule_override', 'trigger')).toBe(true);
    expect(audioHarness.oscCount()).toBeGreaterThanOrEqual(beforeOscs + 5);
  });

  it('7. validates deathTier, shieldTether, chargeInterrupt, and ruleOverride (valid + fail-closed invalid cases)', () => {
    // Valid baseline with both real Tidebringers passes
    const baseBundle: GameDataBundle = cloneValidBundle();
    expect(validateGameData(baseBundle).ok).toBe(true);

    // Valid full configuration exercising deathTier:'climax', shieldTether, chargeInterrupt, and all 3 ruleOverride variants
    const validExtended = cloneValidBundle();
    const veil = validExtended.tidebringers[1]!;
    const iron = validExtended.tidebringers[0]!;
    validExtended.tidebringers = [
      {
        ...iron,
        deathTier: 'climax',
        phases: [
          {
            ...iron.phases[0],
            ruleOverride: {
              kind: 'thermal_suppression',
              label: '一律·熄冷压膛',
              summary: '炮台被动散热降至 72%',
              coolRateMultiplier: 0.72,
            },
          },
          {
            ...iron.phases[1],
            ruleOverride: {
              kind: 'swarm_tempo_surge',
              label: '二律·灰潮沸腾',
              summary: '全场灰者移速提升 18% 并获得 18% 护幕',
              enemySpeedMultiplier: 1.18,
              escortDamageReduction: 0.18,
            },
          },
          {
            ...iron.phases[2],
            chargeInterrupt: {
              damageThresholdRatio: 0.14,
              staggerSec: 1.2,
              pushbackRoadUnits: 60,
            },
            ruleOverride: {
              kind: 'redline_brinkmanship',
              label: '三律·红线死斗',
              summary: '单发产热 1.22 倍，半热以上增伤 25%',
              heatPerShotMultiplier: 1.22,
              heatThresholdRatio: 0.5,
              hotDamageBonusRatio: 0.25,
            },
          },
        ],
      },
      veil,
    ];
    const validRes = validateGameData(validExtended);
    expect(validRes.ok).toBe(true);
    expect(validRes.errors).toEqual([]);

    // Invalid deathTier
    const badDeathTier = cloneValidBundle();
    badDeathTier.tidebringers[1] = {
      ...veil,
      deathTier: 'mega' as TidebringerDef['deathTier'],
    };
    const deathRes = validateGameData(badDeathTier);
    expect(deathRes.ok).toBe(false);
    expect(deathRes.errors.some((e) => e.includes('deathTier'))).toBe(true);

    // Invalid shieldTether: bossDamageReduction > 0.75, non-integer maxLinks, and missing phase.summon
    const badTether = cloneValidBundle();
    badTether.tidebringers[1] = {
      ...veil,
      phases: [
        {
          ...veil.phases[0],
          summon: undefined,
          shieldTether: { bossDamageReduction: 0.9, maxLinks: 1.5 },
        },
        veil.phases[1],
        veil.phases[2],
      ],
    };
    const tetherRes = validateGameData(badTether);
    expect(tetherRes.ok).toBe(false);
    expect(tetherRes.errors.some((e) => e.includes('bossDamageReduction'))).toBe(true);
    expect(tetherRes.errors.some((e) => e.includes('maxLinks'))).toBe(true);
    expect(tetherRes.errors.some((e) => e.includes('requires phase.summon'))).toBe(true);

    // Invalid chargeInterrupt: threshold > 0.35, staggerSec <= 0, pushback < 0, and non-interruptible pressure (escort_bulwark)
    const badInterrupt = cloneValidBundle();
    badInterrupt.tidebringers[1] = {
      ...veil,
      phases: [
        {
          ...veil.phases[0],
          chargeInterrupt: {
            damageThresholdRatio: 0.5,
            staggerSec: 0,
            pushbackRoadUnits: -10,
          },
        },
        veil.phases[1],
        veil.phases[2],
      ],
    };
    const interruptRes = validateGameData(badInterrupt);
    expect(interruptRes.ok).toBe(false);
    expect(interruptRes.errors.some((e) => e.includes('damageThresholdRatio'))).toBe(true);
    expect(interruptRes.errors.some((e) => e.includes('staggerSec'))).toBe(true);
    expect(interruptRes.errors.some((e) => e.includes('pushbackRoadUnits'))).toBe(true);
    expect(interruptRes.errors.some((e) => e.includes('lunge_surge'))).toBe(true);

    // Invalid ruleOverride: forbidden clone term + out-of-bounds numbers on all 3 kinds
    const badRule = cloneValidBundle();
    badRule.tidebringers[0] = {
      ...iron,
      phases: [
        {
          ...iron.phases[0],
          ruleOverride: {
            kind: 'thermal_suppression',
            label: 'Boss 热律',
            summary: 'Wave 压制',
            coolRateMultiplier: 1.2,
          },
        },
        {
          ...iron.phases[1],
          ruleOverride: {
            kind: 'swarm_tempo_surge',
            label: '沸腾',
            summary: '加速',
            enemySpeedMultiplier: 0.9,
            escortDamageReduction: 0.8,
          },
        },
        {
          ...iron.phases[2],
          ruleOverride: {
            kind: 'redline_brinkmanship',
            label: '红线',
            summary: '过载',
            heatPerShotMultiplier: Number.NaN,
            heatThresholdRatio: 1.0,
            hotDamageBonusRatio: -0.2,
          },
        },
      ],
    };
    const ruleRes = validateGameData(badRule);
    expect(ruleRes.ok).toBe(false);
    expect(ruleRes.errors.some((e) => e.includes('forbidden clone term'))).toBe(true);
    expect(ruleRes.errors.some((e) => e.includes('coolRateMultiplier'))).toBe(true);
    expect(ruleRes.errors.some((e) => e.includes('enemySpeedMultiplier'))).toBe(true);
    expect(ruleRes.errors.some((e) => e.includes('escortDamageReduction'))).toBe(true);
    expect(ruleRes.errors.some((e) => e.includes('heatPerShotMultiplier'))).toBe(true);
    expect(ruleRes.errors.some((e) => e.includes('heatThresholdRatio'))).toBe(true);
    expect(ruleRes.errors.some((e) => e.includes('hotDamageBonusRatio'))).toBe(true);
  });

  it('8. handles mid-compaction simultaneous breach, self-destruct tether break, fatal ranged_barrage defeat, and NaN summon count safely', () => {
    // 8A. Mid-compaction simultaneous grunt breach + 1-of-2 tethered escort breach must NOT double-count surviving escort
    const breachState = createSimState(10008, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 10 }),
      tideProvider: makeVeilcasterSoloTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'breach_grunt', maxHp: 50, speed: 60, armor: 0 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[0]!],
        },
      ]),
    });
    stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(breachState);
    const grunt = breachState.ashers.find((a) => a.kind === 'breach_grunt')!;
    boss.x = TURRET_X;
    boss.y = 320;
    stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const escorts = breachState.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss.id);
    expect(escorts.length).toBe(2);
    const escortA = escorts[0]!;
    const escortB = escorts[1]!;

    // Order [grunt, escortA, escortB, boss]: grunt & escortB breach on the exact same tick while escortA survives
    grunt.y = DEFENSE_LINE_Y - 0.1;
    grunt.vy = 60;
    escortA.y = 350;
    escortA.vy = 10;
    escortB.y = DEFENSE_LINE_Y - 0.1;
    escortB.vy = 60;
    breachState.ashers = [grunt, escortA, escortB, boss];

    const evs1 = stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(boss.activeTetherCount).toBe(1);
    expect(evs1.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether')).toBe(false);

    // 8B. Last tethered escort self-destructs on ranged attack -> activeTetherCount drops 1 -> 0 & emits shield_tether break
    escortA.stopRange = 200;
    escortA.y = DEFENSE_LINE_Y - 190;
    escortA.rangedAttackIntervalTicks = 10;
    escortA.rangedCooldownTicks = 1;
    escortA.selfDestructOnAttack = true;
    const evs2 = stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(boss.activeTetherCount).toBe(0);
    expect(
      evs2.some(
        (e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether' && e.phase === 'trigger' && e.value === 0,
      ),
    ).toBe(true);

    // 8C. NaN requestedCount in spawnTidebringerSummons must return 0 without NaN state corruption
    const p1Summon = TIDEBRINGER_BY_ID['tidebringer-veilcaster'].phases[0].summon!;
    const prevSummoned = boss.summonedInPhaseCount;
    const prevTotal = breachState.tideState.totalToSpawn;
    const spawnedNan = spawnTidebringerSummons(breachState, boss, p1Summon, Number.NaN, [], {
      findBestLateralX: () => TURRET_X,
      minClearanceToAshers: () => 50,
    });
    expect(spawnedNan).toBe(0);
    expect(boss.summonedInPhaseCount).toBe(prevSummoned);
    expect(breachState.tideState.totalToSpawn).toBe(prevTotal);

    // 8D. Fatal ranged_barrage cleanly transitions to defeat, hp === 0, emits run_end(defeat), and skips further breaches/movement
    const lethalState = createSimState(10009, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeVeilcasterSoloTide([
        {
          spec: { ...DEFAULT_ASHER_SPEC, id: 'trailing_grunt', maxHp: 50, speed: 100, armor: 0 },
          count: 1,
          spawnIntervalTicks: 1,
          startDelayTicks: 0,
          laneX: [HIGHWAY_LANES[0]!],
        },
      ]),
    });
    stepSim(lethalState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const lBoss = findBoss(lethalState);
    const trailing = lethalState.ashers.find((a) => a.kind === 'trailing_grunt')!;
    lBoss.x = TURRET_X;
    lBoss.y = 450;
    stepSim(lethalState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    // Push boss to Phase 2
    for (let t = 0; t < 15 && lBoss.formIndex === 1; t += 1) {
      stepSim(lethalState, { aimX: lBoss.x, aimY: lBoss.y, holdFire: t === 0 });
    }
    lethalState.ashers = [lBoss, trailing];
    lBoss.phaseTransitionTicks = 0;
    lBoss.y = 500;
    lBoss.telegraphKind = 'ranged_barrage';
    lBoss.telegraphTicksLeft = 1;
    lBoss.telegraphTotalTicks = 57;
    trailing.y = DEFENSE_LINE_Y - 0.1;
    trailing.vy = 100;
    const trailingYBefore = trailing.y;
    lethalState.hp = 4; // 6-damage barrage is lethal

    const lethalEvs = stepSim(lethalState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(lethalState.hp).toBe(0);
    expect(lethalState.phase).toBe('defeat');
    const runEnd = lethalEvs.find((e): e is RunEndEvent => e.type === 'run_end');
    expect(runEnd?.outcome).toBe('defeat');
    // Trailing grunt must NOT advance or emit a post-mortem breach after fatal barrage
    expect(trailing.y).toBe(trailingYBefore);
    expect(lethalEvs.filter((e) => e.type === 'turret_hit').length).toBe(1);
  });

  it('9. [R23-3 / Commit #89D R57-C5-2] standoff ranged_barrage Boss (stopRange > 0) at DEFENSE_LINE_Y fires ranged_barrage without melee, and stopRange===0 P3 keeps ranged_barrage alive at DEFENSE_LINE_Y for repeatable chargeInterrupt pushback', () => {
    const state = createSimState(10023, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeVeilcasterSoloTide(),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 450;
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;
    // Push into Phase 2 (standoff stopRange > 0, ranged_barrage)
    for (let t = 0; t < 20 && boss.formIndex === 1; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(2);
    expect(boss.stopRange).toBeGreaterThan(0);

    // Park Phase 2 standoff Veilcaster directly at DEFENSE_LINE_Y (820)
    state.ashers = [boss];
    boss.phaseTransitionTicks = 0;
    boss.y = DEFENSE_LINE_Y;
    boss.vy = 0;
    boss.summonCooldownTicks = 9999;
    boss.pressureCooldownTicks = 1;

    let barrageTriggers = 0;
    let meleeHits = 0;
    for (let t = 0; t < 90; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const ev of evs) {
        if (
          ev.type === 'boss_ability' &&
          ev.abilityKind === 'ranged_barrage' &&
          ev.phase === 'trigger'
        ) {
          barrageTriggers += 1;
        }
        if (ev.type === 'turret_hit' && ev.targetId === boss.id && ev.damage === boss.contactDamage) {
          meleeHits += 1;
        }
      }
    }
    expect(meleeHits, '[R23-3] standoff stopRange>0 Boss keeps melee suppressed at wall').toBe(0);
    expect(
      barrageTriggers,
      '[R23-3] standoff stopRange>0 Boss at DEFENSE_LINE_Y must still fire ranged_barrage (no total attack deadlock)',
    ).toBeGreaterThanOrEqual(1);

    // [Commit #89D / R57-C5-2] Phase 3 (stopRange === 0, ranged_barrage with 4% chargeInterrupt + 65u pushback)
    // at DEFENSE_LINE_Y keeps initiating & completing ranged_barrage so wall-pinned Bosses stay interruptible!
    boss.hp = Math.ceil(boss.maxHp * 0.35);
    state.projectiles = [];
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 20 && boss.formIndex === 2; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(3);
    expect(boss.stopRange).toBe(0);
    state.ashers = [boss];
    boss.phaseTransitionTicks = 0;
    boss.y = DEFENSE_LINE_Y;
    boss.vy = 0;
    boss.summonCooldownTicks = 9999;
    boss.pressureCooldownTicks = 1;
    let p3BarrageTriggers = 0;
    for (let t = 0; t < 100; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      for (const ev of evs) {
        if (
          ev.type === 'boss_ability' &&
          ev.abilityKind === 'ranged_barrage' &&
          ev.phase === 'trigger'
        ) {
          p3BarrageTriggers += 1;
        }
      }
    }
    expect(
      p3BarrageTriggers,
      '[R57-C5-2] stopRange===0 Veilcaster P3 at wall keeps ranged_barrage active for repeatable 4% interrupt + 65u pushback',
    ).toBeGreaterThanOrEqual(1);
  });

  it('10. [R25A-1] non-climax Tidebringer death clears transient boss markers and unlinks surviving summoned escorts (summonerBossId === undefined)', () => {
    const state = createSimState(10025, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeVeilcasterSoloTide(),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 400;
    boss.entranceComplete = true;
    boss.phase1SummonTriggered = true;
    boss.phaseTransitionTicks = 0;

    // Advance P1 -> P2 -> P3 (Phase 3 summons 2 cinder-dart escorts linked via summonerBossId = boss.id)
    for (let t = 0; t < 20 && boss.formIndex === 1; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(2);
    boss.phaseTransitionTicks = 0;
    boss.hp = Math.ceil(boss.maxHp * 0.35);
    boss.shield = 0;
    state.projectiles = [];
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 20 && boss.formIndex === 2; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    expect(boss.formIndex).toBe(3);

    const linkedBefore = state.ashers.filter((a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id);
    expect(linkedBefore.length, 'Phase 3 must have live escorts linked to boss before death').toBeGreaterThanOrEqual(1);

    // Move escorts well off the firing line so only the Boss is killed, and finish off the Boss
    for (let i = 0; i < linkedBefore.length; i += 1) {
      linkedBefore[i]!.x = i % 2 === 0 ? 90 : 450;
      linkedBefore[i]!.y = 260;
      linkedBefore[i]!.hp = 500;
      linkedBefore[i]!.maxHp = 500;
    }
    boss.phaseTransitionTicks = 0;
    boss.hp = 1;
    boss.shield = 0;
    boss.telegraphKind = 'ranged_barrage';
    boss.telegraphTicksLeft = 30;
    boss.activeTetherCount = 1;
    state.turret.fireCooldown = 0;
    state.projectiles = [];

    for (let t = 0; t < 30 && boss.hp > 0; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
    }
    expect(boss.hp, 'Veilcaster must be killed').toBeLessThanOrEqual(0);
    expect(boss.telegraphKind, '[R25A-1] dead boss telegraphKind cleared').toBeNull();
    expect(boss.telegraphTicksLeft, '[R25A-1] dead boss telegraphTicksLeft cleared').toBe(0);
    expect(boss.activeTetherCount, '[R25A-1] dead boss activeTetherCount cleared').toBe(0);

    const aliveSurviving = linkedBefore.filter((e) => e.hp > 0);
    expect(aliveSurviving.length, 'surviving escorts remain alive after non-climax boss death').toBeGreaterThanOrEqual(1);
    for (const escort of aliveSurviving) {
      expect(
        escort.summonerBossId,
        '[R25A-1] surviving escort must NOT retain dangling summonerBossId after non-climax boss death',
      ).toBeUndefined();
    }
  });

  it('11. [R26-S1] breaching or self-destructing final tethered escort clears boss.activeTetherCount BEFORE synchronous Bulwark Slam retaliation (zero phantom -45% DR)', () => {
    // 11A. Breach path at DEFENSE_LINE_Y
    const breachState = createSimState(10026, {
      totalTides: 1,
      enableUpgrades: false,
      includeExpansionCards: true,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 10 }),
      tideProvider: makeVeilcasterSoloTide(),
    });
    breachState.tide = 10;
    expect(applyUpgradeCard(breachState, 'survival-kinetic-bulwark-slam')).toBe(true);
    stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(breachState);
    boss.x = TURRET_X;
    boss.y = 320;
    stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });

    const escorts = breachState.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss.id);
    expect(escorts.length).toBe(2);
    const finalEscort = escorts[0]!;
    // Keep only 1 final tethered fissure-husk escort and park Veilcaster inside Bulwark Slam semicircle (radius 240px)
    breachState.ashers = [finalEscort, boss];
    boss.activeTetherCount = 1;
    boss.phaseTransitionTicks = 0;
    boss.entranceComplete = true;
    boss.x = TURRET_X;
    boss.y = DEFENSE_LINE_Y - 180;
    boss.vy = 0;
    boss.shield = 0;
    boss.armor = 0;
    boss.summonCooldownTicks = 9999;

    // Pre-charge Bulwark Slam so real fissure-husk breach (contactDamage=7) crosses 14 threshold (7+7=14 -> 65 + 14*1.2 = 81.80)
    breachState.cardMods.ventBarrierHp = 24;
    breachState.expansionMods!.bulwarkAbsorbedAccum = 7;
    breachState.expansionMods!.bulwarkCooldownTicks = 0;

    finalEscort.x = TURRET_X;
    finalEscort.y = DEFENSE_LINE_Y - 0.1;
    finalEscort.vy = 60;
    finalEscort.contactDamage = 7;
    const bulwarkEff = EXPANSION_CARD_BY_ID['survival-kinetic-bulwark-slam']!.ruleHook.effects[0]!;
    expect(bulwarkEff.kind).toBe('kinetic_bulwark_slam');
    const expectedSlamDamage =
      bulwarkEff.kind === 'kinetic_bulwark_slam'
        ? bulwarkEff.baseDamage + 14 * bulwarkEff.damagePerAbsorbed
        : 50 + 14 * 1.2; // 66.80 (vs phantom -45% DR = 36.74)
    const bossHpBefore = boss.hp;

    const breachEvents = stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      breachEvents.some((e) => e.type === 'bulwark_slam'),
      '[R26-S1] breaching escort must trigger synchronous Bulwark Slam retaliation',
    ).toBe(true);
    expect(boss.activeTetherCount, '[R26-S1] activeTetherCount drops to 0 immediately on breach').toBe(0);
    const actualBreachSlamDmg = bossHpBefore - boss.hp;
    expect(
      actualBreachSlamDmg,
      '[R26-S1] Veilcaster must take full 100% un-tethered Bulwark Slam damage on final escort breach (no phantom -45% DR)',
    ).toBeCloseTo(expectedSlamDamage, 2);

    // 11B. Self-destruct ranged attack path (selfDestructOnAttack === true)
    const sdState = createSimState(10027, {
      totalTides: 1,
      enableUpgrades: false,
      includeExpansionCards: true,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ damage: 10 }),
      tideProvider: makeVeilcasterSoloTide(),
    });
    sdState.tide = 10;
    expect(applyUpgradeCard(sdState, 'survival-kinetic-bulwark-slam')).toBe(true);
    stepSim(sdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const sdBoss = findBoss(sdState);
    sdBoss.x = TURRET_X;
    sdBoss.y = 320;
    stepSim(sdState, { aimX: TURRET_X, aimY: 200, holdFire: false });

    const sdEscort = sdState.ashers.find((a) => !a.isBoss && a.summonerBossId === sdBoss.id)!;
    sdState.ashers = [sdEscort, sdBoss];
    sdBoss.activeTetherCount = 1;
    sdBoss.phaseTransitionTicks = 0;
    sdBoss.entranceComplete = true;
    sdBoss.x = TURRET_X;
    sdBoss.y = DEFENSE_LINE_Y - 180;
    sdBoss.vy = 0;
    sdBoss.shield = 0;
    sdBoss.armor = 0;
    sdBoss.summonCooldownTicks = 9999;

    sdState.cardMods.ventBarrierHp = 24;
    sdState.expansionMods!.bulwarkAbsorbedAccum = 7;
    sdState.expansionMods!.bulwarkCooldownTicks = 0;

    sdEscort.stopRange = 200;
    sdEscort.y = DEFENSE_LINE_Y - 190;
    sdEscort.rangedAttackIntervalTicks = 10;
    sdEscort.rangedCooldownTicks = 1;
    sdEscort.selfDestructOnAttack = true;
    sdEscort.contactDamage = 7;
    const sdBossHpBefore = sdBoss.hp;

    const sdEvents = stepSim(sdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      sdEvents.some((e) => e.type === 'bulwark_slam'),
      '[R26-S1] self-destructing escort must trigger synchronous Bulwark Slam retaliation',
    ).toBe(true);
    expect(sdBoss.activeTetherCount, '[R26-S1] activeTetherCount drops to 0 immediately on self-destruct').toBe(0);
    const actualSdSlamDmg = sdBossHpBefore - sdBoss.hp;
    expect(
      actualSdSlamDmg,
      '[R26-S1] Veilcaster must take full 100% un-tethered Bulwark Slam damage on final escort self-destruct (no phantom -45% DR)',
    ).toBeCloseTo(expectedSlamDamage, 2);
  });

  it('12. [Commit #70A / R33-6a] rewards player tether anchor kills with 10% single-link shield backfire (2->1) and 25% full-break shield backfire + 18t stagger (1->0), excludes breach/self-destruct/phase-unlink, and stays deterministic', () => {
    expect(TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO).toBe(0.1);
    expect(TETHER_BREAK_SHIELD_BACKFIRE_RATIO).toBe(0.25);
    expect(TETHER_BREAK_STAGGER_TICKS).toBe(18);

    // 12A. Player kills 1st anchor (2 -> 1): immediate 10% maxShield backfire, NO shield_tether event, NO stagger, DR remains 0.45
    //      Player kills 2nd anchor (1 -> 0): immediate 25% maxShield backfire + 18t stagger + backfireShieldDamage forwarded to render
    const state = createSimState(70101, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: makeVeilcasterSoloTide(),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 300;
    boss.speed = 0;
    boss.vy = 0;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(boss.entranceComplete).toBe(true);
    expect(boss.maxShield).toBe(182);
    expect(boss.shield).toBe(182);
    expect(boss.activeTetherCount).toBe(2);

    const escorts = state.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss.id);
    expect(escorts.length).toBe(2);
    const escortA = escorts[0]!;
    const escortB = escorts[1]!;
    escortA.x = TURRET_X - 110;
    escortA.y = 420;
    escortA.speed = 0;
    escortA.vy = 0;
    escortA.shield = 0;
    escortA.hp = 10;
    escortB.x = TURRET_X + 110;
    escortB.y = 420;
    escortB.speed = 0;
    escortB.vy = 0;
    escortB.shield = 0;
    escortB.hp = 10;
    boss.summonCooldownTicks = 9999;

    const expectedSingleBackfire = Math.round(boss.maxShield * TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO); // 18
    const expectedBreakBackfire = Math.round(boss.maxShield * TETHER_BREAK_SHIELD_BACKFIRE_RATIO); // 46
    expect(expectedSingleBackfire).toBe(18);
    expect(expectedBreakBackfire).toBe(46);

    // Kill 1st anchor (2 -> 1)
    let firstKillTetherEv = false;
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && escortA.hp > 0; t += 1) {
      const evs = stepSim(state, { aimX: escortA.x, aimY: escortA.y, holdFire: t === 0 });
      if (evs.some((e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether')) {
        firstKillTetherEv = true;
      }
    }
    expect(escortA.hp).toBeLessThanOrEqual(0);
    expect(firstKillTetherEv, 'single-link kill (2->1) must NOT emit shield_tether event').toBe(false);
    expect(boss.activeTetherCount).toBe(1);
    expect(computeShieldTetherReduction(state, boss)).toBe(0.45);
    expect(boss.shield, 'killing 1st anchor immediately shatters 10% maxShield (18)').toBe(182 - 18);
    expect(boss.chargeInterruptStaggerTicks ?? 0, 'single-link kill does not trigger stagger').toBe(0);

    // Kill 2nd anchor (1 -> 0)
    let fullBreakEv: BossAbilityEvent | undefined;
    let forwardedBackfire: number | undefined;
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && !fullBreakEv; t += 1) {
      const evs = stepSim(state, { aimX: escortB.x, aimY: escortB.y, holdFire: t === 0 });
      fullBreakEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.targetId === boss.id,
      );
      if (fullBreakEv) {
        const renderEvs = adaptSimEventsToRenderEvents(evs, state);
        const renderTether = renderEvs.find(
          (e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether' && e.phase === 'trigger',
        );
        if (renderTether && renderTether.type === 'boss_ability') {
          forwardedBackfire = renderTether.backfireShieldDamage;
        }
      }
    }
    expect(fullBreakEv).toBeDefined();
    expect(fullBreakEv?.value).toBe(0);
    expect(fullBreakEv?.backfireShieldDamage).toBe(46);
    expect(forwardedBackfire).toBe(46);
    expect(boss.activeTetherCount).toBe(0);
    expect(computeShieldTetherReduction(state, boss)).toBe(0);
    expect(boss.shield, 'killing final anchor shatters 25% maxShield (46)').toBe(182 - 18 - 46);
    expect(boss.chargeInterruptStaggerTicks, 'full tether break grants 18t stagger').toBe(18);

    // Boss stays halted while staggered and remains damageable (non-invulnerable)
    boss.speed = 26;
    const bossYAtBreak = boss.y;
    const shieldBeforePunish = boss.shield;
    state.turret.fireCooldown = 0;
    let punishHit: HitEvent | undefined;
    for (let t = 0; t < 15 && !punishHit; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      punishHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === boss.id);
    }
    expect(punishHit).toBeDefined();
    expect(boss.shield).toBeLessThan(shieldBeforePunish);
    expect(boss.y).toBe(bossYAtBreak);

    // 12B. Low-shield clamp & zero-shield omission (still grants 18t stagger when shield === 0)
    boss.chargeInterruptStaggerTicks = 0;
    boss.shield = 12;
    boss.summonCooldownTicks = 1;
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const thirdAnchor = state.ashers.find((a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id)!;
    expect(thirdAnchor).toBeDefined();
    expect(boss.activeTetherCount).toBe(1);
    thirdAnchor.x = TURRET_X - 100;
    thirdAnchor.y = 420;
    thirdAnchor.speed = 0;
    thirdAnchor.vy = 0;
    thirdAnchor.shield = 0;
    thirdAnchor.hp = 10;
    let clampedBreakEv: BossAbilityEvent | undefined;
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && !clampedBreakEv; t += 1) {
      const evs = stepSim(state, { aimX: thirdAnchor.x, aimY: thirdAnchor.y, holdFire: t === 0 });
      clampedBreakEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
    }
    expect(boss.shield).toBe(0);
    expect(clampedBreakEv?.backfireShieldDamage).toBe(12);
    expect(boss.chargeInterruptStaggerTicks).toBe(18);

    // Zero shield: player kill still triggers 18t stagger, omits backfireShieldDamage
    const zeroState = createSimState(70102, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: makeVeilcasterSoloTide(),
    });
    stepSim(zeroState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const zeroBoss = findBoss(zeroState);
    zeroBoss.x = TURRET_X;
    zeroBoss.y = 300;
    zeroBoss.speed = 0;
    zeroBoss.vy = 0;
    stepSim(zeroState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const zeroEscorts = zeroState.ashers.filter((a) => !a.isBoss && a.summonerBossId === zeroBoss.id);
    zeroState.ashers = [zeroBoss, zeroEscorts[0]!];
    zeroBoss.activeTetherCount = 1;
    zeroBoss.shield = 0;
    zeroEscorts[0]!.x = TURRET_X - 100;
    zeroEscorts[0]!.y = 420;
    zeroEscorts[0]!.speed = 0;
    zeroEscorts[0]!.vy = 0;
    zeroEscorts[0]!.shield = 0;
    zeroEscorts[0]!.hp = 10;
    let zeroShieldBreakEv: BossAbilityEvent | undefined;
    zeroState.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && !zeroShieldBreakEv; t += 1) {
      const evs = stepSim(zeroState, {
        aimX: zeroEscorts[0]!.x,
        aimY: zeroEscorts[0]!.y,
        holdFire: t === 0,
      });
      zeroShieldBreakEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
    }
    expect(zeroShieldBreakEv).toBeDefined();
    expect(zeroShieldBreakEv?.backfireShieldDamage).toBeUndefined();
    expect(zeroBoss.chargeInterruptStaggerTicks).toBe(18);

    // 12C. Negative guards: escort wall breach & self-destruct MUST NOT trigger backfire or stagger
    const breachState = createSimState(70103, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: makeVeilcasterSoloTide(),
    });
    stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const bBoss = findBoss(breachState);
    bBoss.x = TURRET_X;
    bBoss.y = 300;
    bBoss.speed = 0;
    bBoss.vy = 0;
    stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    bBoss.summonCooldownTicks = 9999;
    const bEscorts = breachState.ashers.filter((a) => !a.isBoss && a.summonerBossId === bBoss.id);
    expect(bEscorts.length).toBe(2);
    const shieldBeforeBreach = bBoss.shield;
    // First escort breaches defenseLineY (2 -> 1): no single-link backfire!
    bEscorts[0]!.y = DEFENSE_LINE_Y - 0.1;
    bEscorts[0]!.vy = 60;
    bEscorts[1]!.y = 360;
    bEscorts[1]!.speed = 0;
    bEscorts[1]!.vy = 0;
    stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(bBoss.activeTetherCount).toBe(1);
    expect(bBoss.shield, 'wall breach (2->1) must NOT shatter boss shield').toBe(shieldBeforeBreach);
    expect(bBoss.chargeInterruptStaggerTicks ?? 0).toBe(0);

    // Second escort breaches defenseLineY (1 -> 0): emits shield_tether(0) without backfire or stagger!
    bEscorts[1]!.y = DEFENSE_LINE_Y - 0.1;
    bEscorts[1]!.vy = 60;
    const breachFinalEvs = stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const breachTetherEv = breachFinalEvs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' &&
        e.abilityKind === 'shield_tether' &&
        e.phase === 'trigger' &&
        e.value === 0,
    );
    expect(breachTetherEv).toBeDefined();
    expect(breachTetherEv?.backfireShieldDamage).toBeUndefined();
    expect(bBoss.activeTetherCount).toBe(0);
    expect(bBoss.shield, 'wall breach (1->0) must NOT shatter boss shield').toBe(shieldBeforeBreach);
    expect(bBoss.chargeInterruptStaggerTicks ?? 0, 'wall breach must NOT stagger boss').toBe(0);

    // Self-destruct on ranged attack (1 -> 0): no backfire or stagger!
    const sdState = createSimState(70104, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: makeVeilcasterSoloTide(),
    });
    stepSim(sdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const sdBoss = findBoss(sdState);
    sdBoss.x = TURRET_X;
    sdBoss.y = 300;
    sdBoss.speed = 0;
    sdBoss.vy = 0;
    stepSim(sdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    sdBoss.summonCooldownTicks = 9999;
    const sdEscort = sdState.ashers.find((a) => !a.isBoss && a.summonerBossId === sdBoss.id)!;
    sdState.ashers = [sdBoss, sdEscort];
    sdBoss.activeTetherCount = 1;
    const shieldBeforeSd = sdBoss.shield;
    sdEscort.stopRange = 200;
    sdEscort.y = DEFENSE_LINE_Y - 190;
    sdEscort.rangedAttackIntervalTicks = 10;
    sdEscort.rangedCooldownTicks = 1;
    sdEscort.selfDestructOnAttack = true;
    const sdEvs = stepSim(sdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const sdTetherEv = sdEvs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' &&
        e.abilityKind === 'shield_tether' &&
        e.phase === 'trigger' &&
        e.value === 0,
    );
    expect(sdTetherEv).toBeDefined();
    expect(sdTetherEv?.backfireShieldDamage).toBeUndefined();
    expect(sdBoss.shield, 'self-destruct (1->0) must NOT shatter boss shield').toBe(shieldBeforeSd);
    expect(sdBoss.chargeInterruptStaggerTicks ?? 0, 'self-destruct must NOT stagger boss').toBe(0);

    // 12D. Negative guard: P1 -> P2 phase transition unlink MUST NOT trigger backfire or stagger
    const phaseState = createSimState(70105, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 9999 }),
      tideProvider: makeVeilcasterSoloTide(),
    });
    stepSim(phaseState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const pBoss = findBoss(phaseState);
    pBoss.x = TURRET_X;
    pBoss.y = 320;
    stepSim(phaseState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(pBoss.activeTetherCount).toBe(2);
    let phaseUnlinkEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 15 && pBoss.formIndex === 1; t += 1) {
      const evs = stepSim(phaseState, { aimX: pBoss.x, aimY: pBoss.y, holdFire: t === 0 });
      const tb = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      if (tb) {
        phaseUnlinkEv = tb;
      }
    }
    expect(pBoss.formIndex).toBe(2);
    expect(pBoss.shield, 'P2 transition shield (114) must remain untouched by tether backfire').toBe(114);
    expect(pBoss.chargeInterruptStaggerTicks ?? 0).toBe(0);
    expect(phaseUnlinkEv).toBeDefined();
    expect(phaseUnlinkEv?.backfireShieldDamage).toBeUndefined();

    // 12E. Negative guard: killing anchor while Boss is in phaseTransitionTicks > 0 does NOT backfire or stagger
    const invulnState = createSimState(70106, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: makeVeilcasterSoloTide(),
    });
    stepSim(invulnState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const iBoss = findBoss(invulnState);
    iBoss.x = TURRET_X;
    iBoss.y = 300;
    iBoss.speed = 0;
    iBoss.vy = 0;
    stepSim(invulnState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const iEscort = invulnState.ashers.find((a) => !a.isBoss && a.summonerBossId === iBoss.id)!;
    invulnState.ashers = [iBoss, iEscort];
    iBoss.activeTetherCount = 1;
    iBoss.phaseTransitionTicks = 20;
    const shieldWhileTrans = iBoss.shield;
    iEscort.x = TURRET_X - 100;
    iEscort.y = 420;
    iEscort.speed = 0;
    iEscort.vy = 0;
    iEscort.shield = 0;
    iEscort.hp = 10;
    let transBreakEv: BossAbilityEvent | undefined;
    invulnState.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && iEscort.hp > 0; t += 1) {
      const evs = stepSim(invulnState, { aimX: iEscort.x, aimY: iEscort.y, holdFire: t === 0 });
      const tb = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      if (tb) {
        transBreakEv = tb;
      }
    }
    expect(iEscort.hp).toBeLessThanOrEqual(0);
    expect(iBoss.activeTetherCount).toBe(0);
    expect(iBoss.shield).toBe(shieldWhileTrans);
    expect(iBoss.chargeInterruptStaggerTicks ?? 0).toBe(0);
    expect(transBreakEv?.backfireShieldDamage).toBeUndefined();

    // 12F. Twin-run determinism & mid-stagger JSON round-trip bit-identical hash parity
    const runTetherBreakScenario = (roundTripMidStagger: boolean): string[] => {
      let s = createSimState(70107, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: makeVeilcasterSoloTide(),
      });
      stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      let b = findBoss(s);
      b.x = TURRET_X;
      b.y = 300;
      b.speed = 26;
      stepSim(s, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const escs = s.ashers.filter((a) => !a.isBoss && a.summonerBossId === b.id);
      escs[0]!.x = TURRET_X - 100;
      escs[0]!.y = 420;
      escs[0]!.speed = 0;
      escs[0]!.vy = 0;
      escs[0]!.shield = 0;
      escs[0]!.hp = 10;
      escs[1]!.x = TURRET_X + 100;
      escs[1]!.y = 420;
      escs[1]!.speed = 0;
      escs[1]!.vy = 0;
      escs[1]!.shield = 0;
      escs[1]!.hp = 10;
      const hashes: string[] = [hashSimState(s)];
      let didRoundTrip = false;
      for (let t = 0; t < 60; t += 1) {
        const liveAnchor = s.ashers.find((a) => !a.isBoss && a.hp > 0 && a.summonerBossId === b.id);
        stepSim(s, {
          aimX: liveAnchor?.x ?? b.x,
          aimY: liveAnchor?.y ?? b.y,
          holdFire: liveAnchor !== undefined,
        });
        hashes.push(hashSimState(s));
        b = findBoss(s);
        if (roundTripMidStagger && !didRoundTrip && (b.chargeInterruptStaggerTicks ?? 0) > 0) {
          didRoundTrip = true;
          const beforeHash = hashSimState(s);
          s = JSON.parse(JSON.stringify(s)) as SimState;
          b = findBoss(s);
          expect(hashSimState(s)).toBe(beforeHash);
        }
      }
      expect(didRoundTrip).toBe(roundTripMidStagger);
      return hashes;
    };

    const hashesA = runTetherBreakScenario(false);
    const hashesB = runTetherBreakScenario(false);
    const hashesRT = runTetherBreakScenario(true);
    expect(hashesA).toEqual(hashesB);
    expect(hashesRT).toEqual(hashesA);
  });

  it('13. [R35-C2-2] invokes optional onBossShieldBroken hook in notifySummonedEscortKilled strictly when single-link or full-break tether backfire shatters remaining Boss shield', () => {
    function setupTwoLinkBoss(seed: number, shield: number, maxShield = 300): {
      state: SimState;
      boss: Asher;
      escorts: Asher[];
    } {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: makeVeilcasterSoloTide(),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.x = TURRET_X;
      boss.y = 300;
      boss.speed = 0;
      boss.vy = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const escorts = state.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss.id);
      expect(escorts.length).toBe(2);
      boss.maxShield = maxShield;
      boss.shield = shield;
      boss.activeTetherCount = 2;
      boss.phaseTransitionTicks = 0;
      return { state, boss, escorts };
    }

    function pushEscortKillEvent(state: SimState, escort: Asher, events: SimEvent[]): void {
      events.push({
        type: 'kill',
        tick: state.tick,
        targetId: escort.id,
        kind: escort.kind,
        x: escort.x,
        y: escort.y,
        radius: escort.radius,
        angle: -Math.PI / 2,
        overkillDamage: 5,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: escort.reward,
      });
    }

    // 13A. Single-link kill (2 -> 1) that shatters remaining shield (25 <= 10% of 300 = 30): invokes hook exactly once
    {
      const { state, boss, escorts } = setupTwoLinkBoss(74101, 25, 300);
      const events: SimEvent[] = [];
      escorts[0]!.hp = 0;
      pushEscortKillEvent(state, escorts[0]!, events);
      const brokenCalls: Array<{ bossId: number; shieldAtCall: number; tetherCountAtCall: number }> = [];
      notifySummonedEscortKilled(state, escorts[0]!, events, (cbState, cbBoss, cbEvents) => {
        expect(cbState).toBe(state);
        expect(cbBoss).toBe(boss);
        expect(cbEvents).toBe(events);
        brokenCalls.push({
          bossId: cbBoss.id,
          shieldAtCall: cbBoss.shield,
          tetherCountAtCall: cbBoss.activeTetherCount ?? -1,
        });
      });
      expect(boss.shield).toBe(0);
      expect(boss.activeTetherCount).toBe(1);
      expect(brokenCalls).toEqual([{ bossId: boss.id, shieldAtCall: 0, tetherCountAtCall: 1 }]);
    }

    // 13B. Full-break kill (1 -> 0) that shatters remaining shield (60 <= 25% of 300 = 75): invokes hook exactly once after shield_tether event
    {
      const { state, boss, escorts } = setupTwoLinkBoss(74102, 60, 300);
      state.ashers = [boss, escorts[0]!];
      boss.activeTetherCount = 1;
      const events: SimEvent[] = [];
      escorts[0]!.hp = 0;
      pushEscortKillEvent(state, escorts[0]!, events);
      const brokenCalls: Array<{ shieldAtCall: number; hadTetherEventAlready: boolean; staggerAtCall: number }> = [];
      notifySummonedEscortKilled(state, escorts[0]!, events, (cbState, cbBoss, cbEvents) => {
        expect(cbState).toBe(state);
        expect(cbBoss).toBe(boss);
        expect(cbEvents).toBe(events);
        const hasTetherEv = cbEvents.some(
          (e) => e.type === 'boss_ability' && e.abilityKind === 'shield_tether' && e.phase === 'trigger',
        );
        brokenCalls.push({
          shieldAtCall: cbBoss.shield,
          hadTetherEventAlready: hasTetherEv,
          staggerAtCall: cbBoss.chargeInterruptStaggerTicks ?? 0,
        });
      });
      expect(boss.shield).toBe(0);
      expect(boss.activeTetherCount).toBe(0);
      expect(boss.chargeInterruptStaggerTicks).toBe(TETHER_BREAK_STAGGER_TICKS);
      expect(brokenCalls).toEqual([
        {
          shieldAtCall: 0,
          hadTetherEventAlready: true,
          staggerAtCall: TETHER_BREAK_STAGGER_TICKS,
        },
      ]);
      const tetherEv = events.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'shield_tether' && e.phase === 'trigger',
      );
      expect(tetherEv?.backfireShieldDamage).toBe(60);
    }

    // 13C. Negative guard: boss.shield === 0 already (both 2->1 and 1->0) MUST NOT invoke hook
    {
      const { state, boss, escorts } = setupTwoLinkBoss(74103, 0, 300);
      let calls = 0;
      const evs1: SimEvent[] = [];
      escorts[0]!.hp = 0;
      pushEscortKillEvent(state, escorts[0]!, evs1);
      notifySummonedEscortKilled(state, escorts[0]!, evs1, () => {
        calls += 1;
      });
      expect(boss.activeTetherCount).toBe(1);
      expect(calls).toBe(0);

      const evs2: SimEvent[] = [];
      escorts[1]!.hp = 0;
      pushEscortKillEvent(state, escorts[1]!, evs2);
      notifySummonedEscortKilled(state, escorts[1]!, evs2, () => {
        calls += 1;
      });
      expect(boss.activeTetherCount).toBe(0);
      expect(calls).toBe(0);
    }

    // 13D. Negative guard: shield survives backfire (boss.shield > 0 after both 2->1 and 1->0) MUST NOT invoke hook
    {
      const { state, boss, escorts } = setupTwoLinkBoss(74104, 200, 300);
      let calls = 0;
      const evs1: SimEvent[] = [];
      escorts[0]!.hp = 0;
      pushEscortKillEvent(state, escorts[0]!, evs1);
      notifySummonedEscortKilled(state, escorts[0]!, evs1, () => {
        calls += 1;
      });
      expect(boss.shield).toBe(170); // 200 - 30
      expect(calls).toBe(0);

      const evs2: SimEvent[] = [];
      escorts[1]!.hp = 0;
      pushEscortKillEvent(state, escorts[1]!, evs2);
      notifySummonedEscortKilled(state, escorts[1]!, evs2, () => {
        calls += 1;
      });
      expect(boss.shield).toBe(95); // 170 - 75
      expect(calls).toBe(0);
    }

    // 13E. Negative guard: escort breached/unlinked without player kill (no matching kill event) MUST NOT invoke hook
    {
      const { state, boss, escorts } = setupTwoLinkBoss(74105, 10, 300);
      let calls = 0;
      const evs1: SimEvent[] = [];
      escorts[0]!.hp = 0; // no kill event -> breach / non-player loss
      notifySummonedEscortKilled(state, escorts[0]!, evs1, () => {
        calls += 1;
      });
      expect(boss.activeTetherCount).toBe(1);
      expect(boss.shield).toBe(10);
      expect(calls).toBe(0);

      const evs2: SimEvent[] = [];
      escorts[1]!.hp = 0; // no kill event -> breach / non-player loss
      notifySummonedEscortKilled(state, escorts[1]!, evs2, () => {
        calls += 1;
      });
      expect(boss.activeTetherCount).toBe(0);
      expect(boss.shield).toBe(10);
      expect(calls).toBe(0);
    }

    // 13F. Backward-compatibility: omitting 4th parameter works identically with zero errors
    {
      const { state, boss, escorts } = setupTwoLinkBoss(74106, 20, 300);
      const evs: SimEvent[] = [];
      escorts[0]!.hp = 0;
      pushEscortKillEvent(state, escorts[0]!, evs);
      notifySummonedEscortKilled(state, escorts[0]!, evs);
      expect(boss.shield).toBe(0);
      expect(boss.activeTetherCount).toBe(1);
    }
  });

  it('14. [Commit #75A / R65-D1 + Commit #75C / R36-C2-2] emits counterplayBreak: true strictly on genuine player final-anchor tether break, explicit counterplayBreak: false on all non-player value=0 breaks, and omits it on value>0 creation/relock', () => {
    // 14A. Tether creation (value > 0) never sets counterplayBreak
    const state = createSimState(75101, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 5000,
      turretSpec: makePrecisionTurret({ damage: 100 }),
      tideProvider: makeVeilcasterSoloTide(),
    });
    stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const boss = findBoss(state);
    boss.x = TURRET_X;
    boss.y = 300;
    boss.speed = 0;
    boss.vy = 0;
    const enterEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const createTetherEv = enterEvs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' &&
        e.abilityKind === 'shield_tether' &&
        e.phase === 'trigger' &&
        e.value > 0,
    );
    expect(createTetherEv).toBeDefined();
    expect(createTetherEv?.value).toBe(2);
    expect(createTetherEv?.counterplayBreak).toBeUndefined();

    // 14B. Genuine player kill of final anchor (with shield > 0) emits counterplayBreak: true
    const escorts = state.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss.id);
    expect(escorts.length).toBe(2);
    boss.summonCooldownTicks = 9999;
    const [escortA, escortB] = [escorts[0]!, escorts[1]!];
    for (const [idx, esc] of [escortA, escortB].entries()) {
      esc.x = idx === 0 ? TURRET_X - 110 : TURRET_X + 110;
      esc.y = 420;
      esc.speed = 0;
      esc.vy = 0;
      esc.shield = 0;
      esc.hp = 10;
    }
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && escortA.hp > 0; t += 1) {
      stepSim(state, { aimX: escortA.x, aimY: escortA.y, holdFire: t === 0 });
    }
    expect(boss.activeTetherCount).toBe(1);

    let shieldedBreakEv: BossAbilityEvent | undefined;
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && !shieldedBreakEv; t += 1) {
      const evs = stepSim(state, { aimX: escortB.x, aimY: escortB.y, holdFire: t === 0 });
      shieldedBreakEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
    }
    expect(shieldedBreakEv).toBeDefined();
    expect(shieldedBreakEv?.counterplayBreak).toBe(true);
    expect(shieldedBreakEv?.backfireShieldDamage).toBeGreaterThan(0);

    // 14C. Genuine player kill of final anchor when boss.shield === 0 STILL emits counterplayBreak: true
    boss.chargeInterruptStaggerTicks = 0;
    boss.shield = 0;
    boss.summonCooldownTicks = 1;
    const resummonEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const relockEv = resummonEvs.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' &&
        e.abilityKind === 'shield_tether' &&
        e.phase === 'trigger' &&
        e.value > 0,
    );
    expect(relockEv).toBeDefined();
    expect(relockEv?.counterplayBreak).toBeUndefined();

    const thirdAnchor = state.ashers.find((a) => !a.isBoss && a.hp > 0 && a.summonerBossId === boss.id)!;
    thirdAnchor.x = TURRET_X - 100;
    thirdAnchor.y = 420;
    thirdAnchor.speed = 0;
    thirdAnchor.vy = 0;
    thirdAnchor.shield = 0;
    thirdAnchor.hp = 10;
    let unshieldedBreakEv: BossAbilityEvent | undefined;
    state.turret.fireCooldown = 0;
    for (let t = 0; t < 15 && !unshieldedBreakEv; t += 1) {
      const evs = stepSim(state, { aimX: thirdAnchor.x, aimY: thirdAnchor.y, holdFire: t === 0 });
      unshieldedBreakEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
    }
    expect(unshieldedBreakEv).toBeDefined();
    expect(unshieldedBreakEv?.backfireShieldDamage).toBeUndefined();
    expect(unshieldedBreakEv?.counterplayBreak).toBe(true);

    // 14D. Wall breach absorbed by #14 Aegis ON THE EXACT SAME TICK as an unrelated fodder kill -> counterplayBreak MUST be explicit false
    {
      const breachState = createSimState(75102, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: makeVeilcasterSoloTide([
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'unrelated_fodder', maxHp: 50, speed: 0, armor: 0 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [HIGHWAY_LANES[0]!],
          },
        ]),
      });
      stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const bBoss = findBoss(breachState);
      const fodder = breachState.ashers.find((a) => a.kind === 'unrelated_fodder')!;
      bBoss.x = TURRET_X;
      bBoss.y = 300;
      bBoss.speed = 0;
      bBoss.vy = 0;
      stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      bBoss.summonCooldownTicks = 9999;

      const bEscort = breachState.ashers.find((a) => !a.isBoss && a.summonerBossId === bBoss.id)!;
      breachState.ashers = [bBoss, bEscort, fodder];
      bBoss.activeTetherCount = 1;
      // Arm Aegis so the breaching escort is absorbed with 0 hull loss
      breachState.cardMods.aegisRechargeSec = 10;
      breachState.cardMods.aegisReady = true;
      breachState.cardMods.aegisCooldownTicks = 0;

      // Place unrelated fodder right inside a 1-tick burn zone so it dies on the exact same tick bEscort breaches
      fodder.x = HIGHWAY_LANES[0]!;
      fodder.y = 400;
      fodder.hp = 1;
      fodder.shield = 0;
      breachState.burnZones.push({
        id: 999001,
        x: fodder.x,
        y: fodder.y,
        radius: 60,
        dps: 600,
        remainingTicks: 10,
        maxTicks: 10,
      });

      bEscort.x = TURRET_X;
      bEscort.y = DEFENSE_LINE_Y - 0.1;
      bEscort.vy = 60;

      const evs = stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(breachState.cardMods.aegisReady).toBe(false);
      expect(evs.some((e) => e.type === 'turret_hit')).toBe(false);
      expect(evs.some((e) => e.type === 'kill' && e.targetId === fodder.id)).toBe(true);
      const breachTetherEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      expect(breachTetherEv).toBeDefined();
      expect(breachTetherEv?.counterplayBreak).toBe(false);
    }

    // 14D-2. Wall breach absorbed by ventBarrierHp (#16/#49/#50 shield absorb) on same tick as unrelated fodder kill -> counterplayBreak: false
    {
      const shieldAbsorbState = createSimState(75106, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: makeVeilcasterSoloTide([
          {
            spec: { ...DEFAULT_ASHER_SPEC, id: 'unrelated_fodder_2', maxHp: 50, speed: 0, armor: 0 },
            count: 1,
            spawnIntervalTicks: 1,
            startDelayTicks: 0,
            laneX: [HIGHWAY_LANES[0]!],
          },
        ]),
      });
      stepSim(shieldAbsorbState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const sBoss = findBoss(shieldAbsorbState);
      const fodder2 = shieldAbsorbState.ashers.find((a) => a.kind === 'unrelated_fodder_2')!;
      sBoss.x = TURRET_X;
      sBoss.y = 300;
      sBoss.speed = 0;
      sBoss.vy = 0;
      stepSim(shieldAbsorbState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      sBoss.summonCooldownTicks = 9999;

      const sEscort = shieldAbsorbState.ashers.find((a) => !a.isBoss && a.summonerBossId === sBoss.id)!;
      shieldAbsorbState.ashers = [sBoss, sEscort, fodder2];
      sBoss.activeTetherCount = 1;
      shieldAbsorbState.cardMods.ventBarrierHp = 50;

      fodder2.x = HIGHWAY_LANES[0]!;
      fodder2.y = 400;
      fodder2.hp = 1;
      fodder2.shield = 0;
      shieldAbsorbState.burnZones.push({
        id: 999002,
        x: fodder2.x,
        y: fodder2.y,
        radius: 60,
        dps: 600,
        remainingTicks: 10,
        maxTicks: 10,
      });

      sEscort.x = TURRET_X;
      sEscort.y = DEFENSE_LINE_Y - 0.1;
      sEscort.vy = 60;
      const hpBefore = shieldAbsorbState.hp;

      const evs = stepSim(shieldAbsorbState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(shieldAbsorbState.hp).toBe(hpBefore);
      expect(evs.some((e) => e.type === 'kill' && e.targetId === fodder2.id)).toBe(true);
      const absorbTetherEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      expect(absorbTetherEv).toBeDefined();
      expect(absorbTetherEv?.counterplayBreak).toBe(false);
    }

    // 14E. Self-destruct ranged attack (1 -> 0) emits explicit counterplayBreak: false
    {
      const sdState = createSimState(75103, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: makeVeilcasterSoloTide(),
      });
      stepSim(sdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const sdBoss = findBoss(sdState);
      sdBoss.x = TURRET_X;
      sdBoss.y = 300;
      sdBoss.speed = 0;
      sdBoss.vy = 0;
      stepSim(sdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      sdBoss.summonCooldownTicks = 9999;
      const sdEscort = sdState.ashers.find((a) => !a.isBoss && a.summonerBossId === sdBoss.id)!;
      sdState.ashers = [sdBoss, sdEscort];
      sdBoss.activeTetherCount = 1;
      sdEscort.stopRange = 200;
      sdEscort.y = DEFENSE_LINE_Y - 190;
      sdEscort.rangedAttackIntervalTicks = 10;
      sdEscort.rangedCooldownTicks = 1;
      sdEscort.selfDestructOnAttack = true;
      const sdEvs = stepSim(sdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const sdTetherEv = sdEvs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      expect(sdTetherEv).toBeDefined();
      expect(sdTetherEv?.counterplayBreak).toBe(false);
    }

    // 14F. Phase-change P1 -> P2 auto-unlink emits explicit counterplayBreak: false
    {
      const phaseState = createSimState(75104, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 9999 }),
        tideProvider: makeVeilcasterSoloTide(),
      });
      stepSim(phaseState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const pBoss = findBoss(phaseState);
      pBoss.x = TURRET_X;
      pBoss.y = 320;
      stepSim(phaseState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(pBoss.activeTetherCount).toBe(2);
      let phaseUnlinkEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 15 && pBoss.formIndex === 1; t += 1) {
        const evs = stepSim(phaseState, { aimX: pBoss.x, aimY: pBoss.y, holdFire: t === 0 });
        phaseUnlinkEv =
          phaseUnlinkEv ??
          evs.find(
            (e): e is BossAbilityEvent =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'shield_tether' &&
              e.phase === 'trigger' &&
              e.value === 0,
          );
      }
      expect(pBoss.formIndex).toBe(2);
      expect(phaseUnlinkEv).toBeDefined();
      expect(phaseUnlinkEv?.counterplayBreak).toBe(false);
    }

    // 14G. Anchor killed while Boss is in phaseTransitionTicks > 0 emits explicit counterplayBreak: false
    {
      const invulnState = createSimState(75105, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: makeVeilcasterSoloTide(),
      });
      stepSim(invulnState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const iBoss = findBoss(invulnState);
      iBoss.x = TURRET_X;
      iBoss.y = 300;
      iBoss.speed = 0;
      iBoss.vy = 0;
      stepSim(invulnState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const iEscort = invulnState.ashers.find((a) => !a.isBoss && a.summonerBossId === iBoss.id)!;
      invulnState.ashers = [iBoss, iEscort];
      iBoss.activeTetherCount = 1;
      iBoss.phaseTransitionTicks = 20;
      iEscort.x = TURRET_X - 100;
      iEscort.y = 420;
      iEscort.speed = 0;
      iEscort.vy = 0;
      iEscort.shield = 0;
      iEscort.hp = 10;
      let transBreakEv: BossAbilityEvent | undefined;
      invulnState.turret.fireCooldown = 0;
      for (let t = 0; t < 15 && iEscort.hp > 0; t += 1) {
        const evs = stepSim(invulnState, { aimX: iEscort.x, aimY: iEscort.y, holdFire: t === 0 });
        transBreakEv =
          transBreakEv ??
          evs.find(
            (e): e is BossAbilityEvent =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'shield_tether' &&
              e.phase === 'trigger' &&
              e.value === 0,
          );
      }
      expect(transBreakEv).toBeDefined();
      expect(transBreakEv?.counterplayBreak).toBe(false);
    }

    // 14H. Passive syncTidebringerShieldTetherCount drop (activeTetherCount > 0 -> 0 with no live linked escorts) emits explicit counterplayBreak: false
    {
      const syncState = createSimState(75107, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: makeVeilcasterSoloTide(),
      });
      stepSim(syncState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const syncBoss = findBoss(syncState);
      syncBoss.x = TURRET_X;
      syncBoss.y = 300;
      syncBoss.speed = 0;
      syncBoss.vy = 0;
      stepSim(syncState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      syncBoss.summonCooldownTicks = 9999;
      expect(syncBoss.activeTetherCount).toBe(2);
      // Remove escorts silently without notifySummonedEscortKilled so stepTidebringerAbilities -> syncTidebringerShieldTetherCount emits value: 0
      syncState.ashers = [syncBoss];
      const syncEvs = stepSim(syncState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const syncBreakEv = syncEvs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      expect(syncBreakEv).toBeDefined();
      expect(syncBreakEv?.counterplayBreak).toBe(false);
    }
  });

  it('15. [Commit #75A / R65-D5] clears all active telegraph & surge residue (and restores barrage core-exposed phase defense stats) on player tether-break stagger, while leaving unrelated telegraph state untouched on non-player breach or single-link kill', () => {
    // 15A. Player kills final anchor via stepSim while Boss holds active telegraph + surge residue -> 18t stagger clears ALL residue
    {
      const state = createSimState(75201, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: makeVeilcasterSoloTide(),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.x = TURRET_X;
      boss.y = 300;
      boss.speed = 0;
      boss.vy = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      boss.summonCooldownTicks = 9999;

      const escorts = state.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss.id);
      expect(escorts.length).toBe(2);
      const [escortA, escortB] = [escorts[0]!, escorts[1]!];
      for (const [idx, esc] of [escortA, escortB].entries()) {
        esc.x = idx === 0 ? TURRET_X - 110 : TURRET_X + 110;
        esc.y = 420;
        esc.speed = 0;
        esc.vy = 0;
        esc.shield = 0;
        esc.hp = 10;
      }

      // Seed synthetic active telegraph + surge state on Boss
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 36;
      boss.telegraphTotalTicks = 60;
      boss.telegraphDamageTaken = 85;
      boss.telegraphShieldDamageTaken = 20;
      boss.surgeTicksLeft = 24;

      // Single-link kill (2 -> 1) does NOT apply stagger or clear active telegraph/surge
      state.turret.fireCooldown = 0;
      for (let t = 0; t < 15 && escortA.hp > 0; t += 1) {
        stepSim(state, { aimX: escortA.x, aimY: escortA.y, holdFire: t === 0 });
      }
      expect(boss.activeTetherCount).toBe(1);
      expect(boss.chargeInterruptStaggerTicks ?? 0).toBe(0);
      expect(boss.telegraphKind).toBe('lunge_surge');
      expect(boss.telegraphTicksLeft).toBe(36);
      expect(boss.telegraphTotalTicks).toBe(60);
      expect(boss.telegraphDamageTaken).toBe(85);
      expect(boss.telegraphShieldDamageTaken).toBe(20);
      expect(boss.surgeTicksLeft).toBe(24);

      // Final anchor kill (1 -> 0) applies 18t stagger AND immediately clears ALL telegraph & surge residue
      let breakEv: BossAbilityEvent | undefined;
      state.turret.fireCooldown = 0;
      for (let t = 0; t < 15 && !breakEv; t += 1) {
        const evs = stepSim(state, { aimX: escortB.x, aimY: escortB.y, holdFire: t === 0 });
        breakEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' &&
            e.abilityKind === 'shield_tether' &&
            e.phase === 'trigger' &&
            e.value === 0,
        );
      }
      expect(breakEv?.counterplayBreak).toBe(true);
      expect(boss.activeTetherCount).toBe(0);
      expect(boss.chargeInterruptStaggerTicks).toBe(TETHER_BREAK_STAGGER_TICKS);
      expect(boss.telegraphKind).toBeNull();
      expect(boss.telegraphTicksLeft).toBe(0);
      expect(boss.telegraphTotalTicks).toBe(0);
      expect(boss.telegraphDamageTaken).toBe(0);
      expect(boss.telegraphShieldDamageTaken).toBe(0);
      expect(boss.surgeTicksLeft).toBe(0);
    }

    // 15B. ranged_barrage telegraph on core-exposure Boss (tidebringer-ashencrown P2) restores phase defense stats cleanly on player tether-break stagger
    {
      const crownState = createSimState(75202, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: () => ({
          tide: 20,
          name: '终烬执潮者链结残余单测潮',
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: makeWardenSpec(20),
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[2]!],
            },
            {
              spec: { ...DEFAULT_ASHER_SPEC, id: 'synthetic_anchor', maxHp: 100, speed: 0, armor: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[1]!],
            },
          ],
        }),
      });
      stepSim(crownState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const crownBoss = findBoss(crownState);
      const anchor = crownState.ashers.find((a) => a.kind === 'synthetic_anchor')!;
      const p2 = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1]!;

      crownBoss.entranceComplete = true;
      crownBoss.y = 320;
      crownBoss.formIndex = 2;
      crownBoss.phaseTransitionTicks = 0;
      crownBoss.shieldTetherReduction = 0.45;
      crownBoss.shieldTetherMaxLinks = 2;
      crownBoss.activeTetherCount = 1;
      anchor.summonerBossId = crownBoss.id;
      anchor.y = 420;

      // Active ranged_barrage core-exposed state + surge residue
      crownBoss.telegraphKind = 'ranged_barrage';
      crownBoss.telegraphTicksLeft = 45;
      crownBoss.telegraphTotalTicks = 75;
      crownBoss.telegraphDamageTaken = 140;
      crownBoss.telegraphShieldDamageTaken = 35;
      crownBoss.surgeTicksLeft = 12;
      crownBoss.hardness = BARRAGE_CORE_EXPOSED_HARDNESS;
      crownBoss.shieldDamageReduction = BARRAGE_CORE_EXPOSED_SHIELD_DR;
      expect(crownBoss.shield).toBeGreaterThan(0);
      expect(isTidebringerBarrageCoreExposed(crownBoss)).toBe(true);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, shield: 1 })).toBe(true);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, shield: 720 })).toBe(true);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, shield: 0 })).toBe(false);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, shield: -1 })).toBe(false);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, shield: Number.NaN })).toBe(false);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, shield: Number.POSITIVE_INFINITY })).toBe(false);
      expect(
        isTidebringerBarrageCoreExposed({ ...crownBoss, hardness: BARRAGE_CORE_EXPOSED_HARDNESS + 5e-7 }),
      ).toBe(true);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, hardness: p2.armorHardness })).toBe(false);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, hp: 0 })).toBe(false);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, isBoss: false })).toBe(false);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, telegraphKind: 'lunge_surge' })).toBe(false);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, tidebringerId: 'tidebringer-veilcaster' })).toBe(false);
      expect(isTidebringerBarrageCoreExposed({ ...crownBoss, hardness: Number.NaN })).toBe(false);

      // Player kills final anchor -> stagger clears telegraph/surge AND restores P2 armorHardness (0.38) & shieldDamageReduction (0.24)
      anchor.hp = 0;
      const events: SimEvent[] = [
        {
          type: 'kill',
          tick: crownState.tick,
          targetId: anchor.id,
          kind: anchor.kind,
          x: anchor.x,
          y: anchor.y,
          radius: anchor.radius,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: anchor.reward,
        },
      ];
      notifySummonedEscortKilled(crownState, anchor, events);

      const breakEv = events.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      expect(breakEv?.counterplayBreak).toBe(true);
      expect(crownBoss.chargeInterruptStaggerTicks).toBe(TETHER_BREAK_STAGGER_TICKS);
      expect(crownBoss.telegraphKind).toBeNull();
      expect(crownBoss.telegraphTicksLeft).toBe(0);
      expect(crownBoss.telegraphTotalTicks).toBe(0);
      expect(crownBoss.telegraphDamageTaken).toBe(0);
      expect(crownBoss.telegraphShieldDamageTaken).toBe(0);
      expect(crownBoss.surgeTicksLeft).toBe(0);
      expect(crownBoss.hardness).toBe(p2.armorHardness);
      expect(crownBoss.baseHardness).toBe(p2.armorHardness);
      expect(crownBoss.shieldDamageReduction).toBe(p2.shieldDamageReduction);
      expect(isTidebringerBarrageCoreExposed(crownBoss)).toBe(false);
    }

    // 15C. Negative guard: non-player breach does NOT apply stagger or clear unrelated telegraph / surge / core-exposed stats
    {
      const breachState = createSimState(75203, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: makeVeilcasterSoloTide(),
      });
      stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const bBoss = findBoss(breachState);
      bBoss.x = TURRET_X;
      bBoss.y = 300;
      bBoss.speed = 0;
      bBoss.vy = 0;
      stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      bBoss.summonCooldownTicks = 9999;

      const bEscort = breachState.ashers.find((a) => !a.isBoss && a.summonerBossId === bBoss.id)!;
      breachState.ashers = [bBoss, bEscort];
      bBoss.activeTetherCount = 1;
      bBoss.telegraphKind = 'ranged_barrage';
      bBoss.telegraphTicksLeft = 40;
      bBoss.telegraphTotalTicks = 60;
      bBoss.telegraphDamageTaken = 50;
      bBoss.telegraphShieldDamageTaken = 15;
      bBoss.surgeTicksLeft = 18;
      bBoss.hardness = BARRAGE_CORE_EXPOSED_HARDNESS;
      bBoss.shieldDamageReduction = BARRAGE_CORE_EXPOSED_SHIELD_DR;

      bEscort.x = TURRET_X;
      bEscort.y = DEFENSE_LINE_Y - 0.1;
      bEscort.vy = 60;

      const evs = stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const breachTetherEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      expect(breachTetherEv).toBeDefined();
      expect(breachTetherEv?.counterplayBreak).toBe(false);
      expect(bBoss.activeTetherCount).toBe(0);
      expect(bBoss.chargeInterruptStaggerTicks ?? 0).toBe(0);
      expect(bBoss.telegraphKind).toBe('ranged_barrage');
      expect(bBoss.telegraphTicksLeft).toBe(40);
      expect(bBoss.telegraphTotalTicks).toBe(60);
      expect(bBoss.telegraphDamageTaken).toBe(50);
      expect(bBoss.telegraphShieldDamageTaken).toBe(15);
      expect(bBoss.surgeTicksLeft).toBe(18);
      expect(bBoss.hardness).toBe(BARRAGE_CORE_EXPOSED_HARDNESS);
      expect(bBoss.shieldDamageReduction).toBe(BARRAGE_CORE_EXPOSED_SHIELD_DR);
      expect(isTidebringerBarrageCoreExposed(bBoss)).toBe(false);
    }

    // 15D. Non-player unlink on core-exposure Boss (tidebringer-ashencrown P2) also preserves telegraph, surge & exposed defense stats
    {
      const crownBreachState = createSimState(75204, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: () => ({
          tide: 20,
          name: '终烬执潮者非玩家断链保护单测潮',
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: makeWardenSpec(20),
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[2]!],
            },
            {
              spec: { ...DEFAULT_ASHER_SPEC, id: 'synthetic_anchor_breach', maxHp: 100, speed: 0, armor: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[1]!],
            },
          ],
        }),
      });
      stepSim(crownBreachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const crownBoss = findBoss(crownBreachState);
      const anchor = crownBreachState.ashers.find((a) => a.kind === 'synthetic_anchor_breach')!;
      crownBoss.entranceComplete = true;
      crownBoss.y = 320;
      crownBoss.formIndex = 2;
      crownBoss.phaseTransitionTicks = 0;
      crownBoss.shieldTetherReduction = 0.45;
      crownBoss.shieldTetherMaxLinks = 2;
      crownBoss.activeTetherCount = 1;
      anchor.summonerBossId = crownBoss.id;
      anchor.y = 420;

      crownBoss.telegraphKind = 'ranged_barrage';
      crownBoss.telegraphTicksLeft = 45;
      crownBoss.telegraphTotalTicks = 75;
      crownBoss.telegraphDamageTaken = 140;
      crownBoss.telegraphShieldDamageTaken = 35;
      crownBoss.surgeTicksLeft = 12;
      crownBoss.hardness = BARRAGE_CORE_EXPOSED_HARDNESS;
      crownBoss.shieldDamageReduction = BARRAGE_CORE_EXPOSED_SHIELD_DR;
      expect(isTidebringerBarrageCoreExposed(crownBoss)).toBe(true);

      // Non-player removal (no matching kill event)
      anchor.hp = 0;
      const nonPlayerEvents: SimEvent[] = [];
      notifySummonedEscortKilled(crownBreachState, anchor, nonPlayerEvents);

      const unlinkEv = nonPlayerEvents.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      expect(unlinkEv).toBeDefined();
      expect(unlinkEv?.counterplayBreak).toBe(false);
      expect(crownBoss.activeTetherCount).toBe(0);
      expect(crownBoss.chargeInterruptStaggerTicks ?? 0).toBe(0);
      expect(crownBoss.telegraphKind).toBe('ranged_barrage');
      expect(crownBoss.telegraphTicksLeft).toBe(45);
      expect(crownBoss.telegraphTotalTicks).toBe(75);
      expect(crownBoss.telegraphDamageTaken).toBe(140);
      expect(crownBoss.telegraphShieldDamageTaken).toBe(35);
      expect(crownBoss.surgeTicksLeft).toBe(12);
      expect(crownBoss.hardness).toBe(BARRAGE_CORE_EXPOSED_HARDNESS);
      expect(crownBoss.shieldDamageReduction).toBe(BARRAGE_CORE_EXPOSED_SHIELD_DR);
      expect(isTidebringerBarrageCoreExposed(crownBoss)).toBe(true);
    }
  });

  it('16. [Commit #76 / R67-D3] resets pressureCooldownTicks, velocity & surge kbResist when tether-break stagger interrupts active lunge_surge or ranged_barrage, while preserving non-telegraph Veilcaster P1 state bit-identically', () => {
    // 16A. Interrupting an active lunge_surge (telegraphKind=null, surgeTicksLeft=30, kbResist=0.95, vx=12, vy=80, pressureCooldownTicks=0)
    //      via player final-anchor tether break zeroes vx/vy, restores phase knockbackResist (0.75), and resets pressureCooldownTicks to full interval (270t).
    {
      const ironState = createSimState(76101, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: () => ({
          tide: 5,
          name: '铁脊执潮者冲锋断链单测潮',
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: makeWardenSpec(5),
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[2]!],
            },
            {
              spec: { ...DEFAULT_ASHER_SPEC, id: 'synthetic_surge_anchor', maxHp: 100, speed: 0, armor: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[1]!],
            },
          ],
        }),
      });
      stepSim(ironState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const ironBoss = findBoss(ironState);
      const anchor = ironState.ashers.find((a) => a.kind === 'synthetic_surge_anchor')!;
      const p3 = TIDEBRINGER_BY_ID['tidebringer-ironspine'].phases[2]!;
      expect(p3.pressure?.kind).toBe('lunge_surge');
      const expectedCooldown = Math.round(
        (p3.pressure?.kind === 'lunge_surge' ? p3.pressure.intervalSec : 0) * TICK_RATE,
      );
      expect(expectedCooldown).toBe(Math.round(4.5 * TICK_RATE));

      ironBoss.entranceComplete = true;
      ironBoss.y = 320;
      ironBoss.formIndex = 3;
      ironBoss.phaseTransitionTicks = 0;
      ironBoss.shieldTetherReduction = 0.45;
      ironBoss.shieldTetherMaxLinks = 2;
      ironBoss.activeTetherCount = 1;
      anchor.summonerBossId = ironBoss.id;
      anchor.y = 420;

      // Seed active lunge_surge (mid-lunge: telegraphKind is null, surgeTicksLeft > 0, elevated surge kbResist & velocity, 0 cooldown)
      ironBoss.telegraphKind = null;
      ironBoss.telegraphTicksLeft = 0;
      ironBoss.telegraphTotalTicks = 0;
      ironBoss.surgeTicksLeft = 30;
      ironBoss.kbResist = 0.95;
      ironBoss.vx = 12;
      ironBoss.vy = 80;
      ironBoss.pressureCooldownTicks = 0;

      anchor.hp = 0;
      const events: SimEvent[] = [
        {
          type: 'kill',
          tick: ironState.tick,
          targetId: anchor.id,
          kind: anchor.kind,
          x: anchor.x,
          y: anchor.y,
          radius: anchor.radius,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: anchor.reward,
        },
      ];
      notifySummonedEscortKilled(ironState, anchor, events);

      const breakEv = events.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      expect(breakEv?.counterplayBreak).toBe(true);
      expect(ironBoss.activeTetherCount).toBe(0);
      expect(ironBoss.chargeInterruptStaggerTicks).toBe(TETHER_BREAK_STAGGER_TICKS);
      expect(ironBoss.surgeTicksLeft).toBe(0);
      expect(ironBoss.vx).toBe(0);
      expect(ironBoss.vy).toBe(0);
      expect(ironBoss.kbResist).toBe(p3.knockbackResist);
      expect(ironBoss.pressureCooldownTicks).toBe(expectedCooldown);

      // Stepping past the 18t stagger must NOT immediately restart lunge_surge on tick 1 after stagger
      ironState.ashers = [ironBoss];
      for (let t = 0; t < TETHER_BREAK_STAGGER_TICKS + 2; t += 1) {
        stepSim(ironState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(ironBoss.chargeInterruptStaggerTicks ?? 0).toBe(0);
      expect(ironBoss.telegraphKind).toBeNull();
      expect(ironBoss.pressureCooldownTicks).toBeGreaterThan(expectedCooldown - 5);
    }

    // 16B. Interrupting an active ranged_barrage telegraph resets pressureCooldownTicks & zeroes vx/vy while restoring phase defense stats
    {
      const crownState = createSimState(76102, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: () => ({
          tide: 20,
          name: '终烬执潮者齐射断链单测潮',
          isBossTide: true,
          intermissionTicks: 0,
          groups: [
            {
              spec: makeWardenSpec(20),
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[2]!],
            },
            {
              spec: { ...DEFAULT_ASHER_SPEC, id: 'synthetic_barrage_anchor', maxHp: 100, speed: 0, armor: 0 },
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [HIGHWAY_LANES[1]!],
            },
          ],
        }),
      });
      stepSim(crownState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const crownBoss = findBoss(crownState);
      const anchor = crownState.ashers.find((a) => a.kind === 'synthetic_barrage_anchor')!;
      const p2 = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1]!;
      expect(p2.pressure?.kind).toBe('ranged_barrage');
      const expectedBarrageCd = Math.round(
        (p2.pressure?.kind === 'ranged_barrage' ? p2.pressure.intervalSec : 0) * TICK_RATE,
      );
      expect(expectedBarrageCd).toBe(Math.round(6.2 * TICK_RATE));

      crownBoss.entranceComplete = true;
      crownBoss.y = 320;
      crownBoss.formIndex = 2;
      crownBoss.phaseTransitionTicks = 0;
      crownBoss.shieldTetherReduction = 0.45;
      crownBoss.shieldTetherMaxLinks = 2;
      crownBoss.activeTetherCount = 1;
      anchor.summonerBossId = crownBoss.id;
      anchor.y = 420;

      crownBoss.telegraphKind = 'ranged_barrage';
      crownBoss.telegraphTicksLeft = 40;
      crownBoss.telegraphTotalTicks = 75;
      crownBoss.telegraphDamageTaken = 90;
      crownBoss.telegraphShieldDamageTaken = 25;
      crownBoss.surgeTicksLeft = 0;
      crownBoss.hardness = BARRAGE_CORE_EXPOSED_HARDNESS;
      crownBoss.shieldDamageReduction = BARRAGE_CORE_EXPOSED_SHIELD_DR;
      crownBoss.kbResist = 0.95;
      crownBoss.vx = -9;
      crownBoss.vy = 42;
      crownBoss.pressureCooldownTicks = 0;

      anchor.hp = 0;
      const events: SimEvent[] = [
        {
          type: 'kill',
          tick: crownState.tick,
          targetId: anchor.id,
          kind: anchor.kind,
          x: anchor.x,
          y: anchor.y,
          radius: anchor.radius,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: anchor.reward,
        },
      ];
      notifySummonedEscortKilled(crownState, anchor, events);

      const breakEv = events.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      expect(breakEv?.counterplayBreak).toBe(true);
      expect(crownBoss.chargeInterruptStaggerTicks).toBe(TETHER_BREAK_STAGGER_TICKS);
      expect(crownBoss.telegraphKind).toBeNull();
      expect(crownBoss.telegraphTicksLeft).toBe(0);
      expect(crownBoss.telegraphTotalTicks).toBe(0);
      expect(crownBoss.telegraphDamageTaken).toBe(0);
      expect(crownBoss.telegraphShieldDamageTaken).toBe(0);
      expect(crownBoss.surgeTicksLeft).toBe(0);
      expect(crownBoss.vx).toBe(0);
      expect(crownBoss.vy).toBe(0);
      expect(crownBoss.kbResist).toBe(p2.knockbackResist);
      expect(crownBoss.pressureCooldownTicks).toBe(expectedBarrageCd);
      expect(crownBoss.hardness).toBe(p2.armorHardness);
      expect(crownBoss.baseHardness).toBe(p2.armorHardness);
      expect(crownBoss.shieldDamageReduction).toBe(p2.shieldDamageReduction);
      expect(isTidebringerBarrageCoreExposed(crownBoss)).toBe(false);
    }

    // 16B-2. [Commit #80B / #79B] Single-link tether backfire shield shatter (prevCount=2 -> nextCount=1)
    //        in notifySummonedEscortKilled restores barrage core-exposed phase defense stats BEFORE
    //        invoking onBossShieldBroken without canceling the active ranged_barrage telegraph.
    {
      const p2 = TIDEBRINGER_BY_ID['tidebringer-ashencrown'].phases[1]!;
      const setupDualAnchorCrown = (seed: number, shield: number, telegraphKind: Asher['telegraphKind']) => {
        const crownState = createSimState(seed, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 5000,
          turretSpec: makePrecisionTurret({ damage: 100 }),
          tideProvider: () => ({
            tide: 20,
            name: '终烬执潮者单链破盾还原单测潮',
            isBossTide: true,
            intermissionTicks: 0,
            groups: [
              {
                spec: makeWardenSpec(20),
                count: 1,
                spawnIntervalTicks: 1,
                startDelayTicks: 0,
                laneX: [HIGHWAY_LANES[2]!],
              },
              {
                spec: {
                  ...DEFAULT_ASHER_SPEC,
                  id: 'synthetic_single_link_anchor',
                  maxHp: 100,
                  speed: 0,
                  armor: 0,
                },
                count: 2,
                spawnIntervalTicks: 1,
                startDelayTicks: 0,
                laneX: [HIGHWAY_LANES[1]!, HIGHWAY_LANES[3]!],
              },
            ],
          }),
        });
        stepSim(crownState, { aimX: TURRET_X, aimY: 200, holdFire: false });
        stepSim(crownState, { aimX: TURRET_X, aimY: 200, holdFire: false });
        const crownBoss = findBoss(crownState);
        const anchors = crownState.ashers.filter((a) => a.kind === 'synthetic_single_link_anchor');
        expect(anchors.length).toBe(2);
        const [firstAnchor, secondAnchor] = anchors as [Asher, Asher];

        crownBoss.entranceComplete = true;
        crownBoss.y = 320;
        crownBoss.formIndex = 2;
        crownBoss.phaseTransitionTicks = 0;
        crownBoss.chargeInterruptStaggerTicks = 0;
        crownBoss.shieldTetherReduction = 0.45;
        crownBoss.shieldTetherMaxLinks = 2;
        crownBoss.activeTetherCount = 2;
        crownBoss.maxShield = 720;
        crownBoss.shield = shield;
        firstAnchor.summonerBossId = crownBoss.id;
        firstAnchor.y = 420;
        secondAnchor.summonerBossId = crownBoss.id;
        secondAnchor.y = 420;
        crownBoss.telegraphKind = telegraphKind;
        crownBoss.telegraphTicksLeft = telegraphKind !== null ? 40 : 0;
        crownBoss.telegraphTotalTicks = telegraphKind !== null ? 75 : 0;
        return { crownState, crownBoss, firstAnchor, secondAnchor };
      };

      const makeAnchorKillEvent = (tick: number, anchor: Asher): SimEvent => ({
        type: 'kill',
        tick,
        targetId: anchor.id,
        kind: anchor.kind,
        x: anchor.x,
        y: anchor.y,
        radius: anchor.radius,
        angle: -Math.PI / 2,
        overkillDamage: 5,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: anchor.reward,
      });

      const singleBackfire = Math.round(720 * TETHER_SINGLE_LINK_SHIELD_BACKFIRE_RATIO);
      expect(singleBackfire).toBe(72);

      // Case 1 (Positive + callback ordering): shield === singleBackfire shatters on 1st link kill (nextCount=1),
      // keeps ranged_barrage active, and restores hardness/baseHardness/shieldDamageReduction BEFORE onBossShieldBroken.
      {
        const { crownState, crownBoss, firstAnchor } = setupDualAnchorCrown(
          80201,
          singleBackfire,
          'ranged_barrage',
        );
        crownBoss.hardness = BARRAGE_CORE_EXPOSED_HARDNESS;
        crownBoss.baseHardness = 0.05;
        crownBoss.shieldDamageReduction = BARRAGE_CORE_EXPOSED_SHIELD_DR;
        expect(isTidebringerBarrageCoreExposed(crownBoss)).toBe(true);

        firstAnchor.hp = 0;
        const events: SimEvent[] = [makeAnchorKillEvent(crownState.tick, firstAnchor)];
        let callbackCalls = 0;
        let seenInsideCallback: {
          shield: number;
          activeTetherCount: number | undefined;
          telegraphKind: Asher['telegraphKind'];
          telegraphTicksLeft: number | undefined;
          hardness: number;
          baseHardness: number | undefined;
          shieldDamageReduction: number | undefined;
          coreExposed: boolean;
        } | null = null;

        notifySummonedEscortKilled(crownState, firstAnchor, events, (_cbState, cbBoss) => {
          callbackCalls += 1;
          seenInsideCallback = {
            shield: cbBoss.shield,
            activeTetherCount: cbBoss.activeTetherCount,
            telegraphKind: cbBoss.telegraphKind,
            telegraphTicksLeft: cbBoss.telegraphTicksLeft,
            hardness: cbBoss.hardness,
            baseHardness: cbBoss.baseHardness,
            shieldDamageReduction: cbBoss.shieldDamageReduction,
            coreExposed: isTidebringerBarrageCoreExposed(cbBoss),
          };
        });

        expect(callbackCalls).toBe(1);
        expect(seenInsideCallback).toEqual({
          shield: 0,
          activeTetherCount: 1,
          telegraphKind: 'ranged_barrage',
          telegraphTicksLeft: 40,
          hardness: p2.armorHardness,
          baseHardness: p2.armorHardness,
          shieldDamageReduction: p2.shieldDamageReduction,
          coreExposed: false,
        });
        expect(crownBoss.shield).toBe(0);
        expect(crownBoss.activeTetherCount).toBe(1);
        expect(crownBoss.telegraphKind).toBe('ranged_barrage');
        expect(crownBoss.telegraphTicksLeft).toBe(40);
        expect(crownBoss.chargeInterruptStaggerTicks).toBe(0);
        expect(crownBoss.hardness).toBe(p2.armorHardness);
        expect(crownBoss.baseHardness).toBe(p2.armorHardness);
        expect(crownBoss.shieldDamageReduction).toBe(p2.shieldDamageReduction);
        expect(isTidebringerBarrageCoreExposed(crownBoss)).toBe(false);
      }

      // Case 2 (Negative Control A — shield survives at singleBackfire + 1): stays core-exposed, 0 callback calls.
      {
        const { crownState, crownBoss, firstAnchor } = setupDualAnchorCrown(
          80202,
          singleBackfire + 1,
          'ranged_barrage',
        );
        crownBoss.hardness = BARRAGE_CORE_EXPOSED_HARDNESS;
        crownBoss.baseHardness = p2.armorHardness;
        crownBoss.shieldDamageReduction = BARRAGE_CORE_EXPOSED_SHIELD_DR;
        expect(isTidebringerBarrageCoreExposed(crownBoss)).toBe(true);

        firstAnchor.hp = 0;
        const events: SimEvent[] = [makeAnchorKillEvent(crownState.tick, firstAnchor)];
        let callbackCalls = 0;
        notifySummonedEscortKilled(crownState, firstAnchor, events, () => {
          callbackCalls += 1;
        });

        expect(callbackCalls).toBe(0);
        expect(crownBoss.activeTetherCount).toBe(1);
        expect(crownBoss.shield).toBe(1);
        expect(crownBoss.telegraphKind).toBe('ranged_barrage');
        expect(crownBoss.hardness).toBe(BARRAGE_CORE_EXPOSED_HARDNESS);
        expect(crownBoss.shieldDamageReduction).toBe(BARRAGE_CORE_EXPOSED_SHIELD_DR);
        expect(isTidebringerBarrageCoreExposed(crownBoss)).toBe(true);
      }

      // Case 3 (Negative Control B — non-player kill, events = []): shield & core exposure unchanged, 0 callback calls.
      {
        const { crownState, crownBoss, firstAnchor } = setupDualAnchorCrown(
          80203,
          singleBackfire,
          'ranged_barrage',
        );
        crownBoss.hardness = BARRAGE_CORE_EXPOSED_HARDNESS;
        crownBoss.baseHardness = p2.armorHardness;
        crownBoss.shieldDamageReduction = BARRAGE_CORE_EXPOSED_SHIELD_DR;
        expect(isTidebringerBarrageCoreExposed(crownBoss)).toBe(true);

        firstAnchor.hp = 0;
        const events: SimEvent[] = [];
        let callbackCalls = 0;
        notifySummonedEscortKilled(crownState, firstAnchor, events, () => {
          callbackCalls += 1;
        });

        expect(callbackCalls).toBe(0);
        expect(crownBoss.activeTetherCount).toBe(1);
        expect(crownBoss.shield).toBe(singleBackfire);
        expect(crownBoss.telegraphKind).toBe('ranged_barrage');
        expect(crownBoss.hardness).toBe(BARRAGE_CORE_EXPOSED_HARDNESS);
        expect(crownBoss.shieldDamageReduction).toBe(BARRAGE_CORE_EXPOSED_SHIELD_DR);
        expect(isTidebringerBarrageCoreExposed(crownBoss)).toBe(true);
      }

      // Case 4 (Negative Control C — non-ranged_barrage telegraph): custom hardness preserved, onBossShieldBroken still fires.
      {
        const { crownState, crownBoss, firstAnchor } = setupDualAnchorCrown(
          80204,
          singleBackfire,
          'lunge_surge',
        );
        const customHardness = 0.19;
        const customShieldDr = 0.11;
        crownBoss.hardness = customHardness;
        crownBoss.baseHardness = customHardness;
        crownBoss.shieldDamageReduction = customShieldDr;

        firstAnchor.hp = 0;
        const events: SimEvent[] = [makeAnchorKillEvent(crownState.tick, firstAnchor)];
        let callbackCalls = 0;
        let hardnessInCallback = -1;
        notifySummonedEscortKilled(crownState, firstAnchor, events, (_cbState, cbBoss) => {
          callbackCalls += 1;
          hardnessInCallback = cbBoss.hardness;
        });

        expect(callbackCalls).toBe(1);
        expect(crownBoss.activeTetherCount).toBe(1);
        expect(crownBoss.shield).toBe(0);
        expect(crownBoss.telegraphKind).toBe('lunge_surge');
        expect(hardnessInCallback).toBe(customHardness);
        expect(crownBoss.hardness).toBe(customHardness);
        expect(crownBoss.baseHardness).toBe(customHardness);
        expect(crownBoss.shieldDamageReduction).toBe(customShieldDr);
      }
    }

    // 16C. Non-telegraph / non-surge Veilcaster P1 tether break (wasActiveTelegraphOrSurge === false)
    //      preserves vx/vy, kbResist, and pressureCooldownTicks bit-identically (golden hash invariance).
    {
      const veilState = createSimState(76103, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({ damage: 100 }),
        tideProvider: makeVeilcasterSoloTide(),
      });
      stepSim(veilState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(veilState);
      boss.x = TURRET_X;
      boss.y = 300;
      stepSim(veilState, { aimX: TURRET_X, aimY: 200, holdFire: false });

      const escorts = veilState.ashers.filter((a) => !a.isBoss && a.summonerBossId === boss.id);
      expect(escorts.length).toBe(2);
      const finalAnchor = escorts[0]!;
      veilState.ashers = [boss, finalAnchor];
      boss.activeTetherCount = 1;

      // Ensure no active telegraph or surge; plant sentinel vx/vy/kbResist/pressureCooldownTicks
      boss.telegraphKind = null;
      boss.telegraphTicksLeft = 0;
      boss.surgeTicksLeft = 0;
      boss.vx = 7;
      boss.vy = 26;
      boss.kbResist = 0.63;
      boss.pressureCooldownTicks = 17;

      finalAnchor.hp = 0;
      const events: SimEvent[] = [
        {
          type: 'kill',
          tick: veilState.tick,
          targetId: finalAnchor.id,
          kind: finalAnchor.kind,
          x: finalAnchor.x,
          y: finalAnchor.y,
          radius: finalAnchor.radius,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: finalAnchor.reward,
        },
      ];
      notifySummonedEscortKilled(veilState, finalAnchor, events);

      const breakEv = events.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'shield_tether' &&
          e.phase === 'trigger' &&
          e.value === 0,
      );
      expect(breakEv?.counterplayBreak).toBe(true);
      expect(boss.activeTetherCount).toBe(0);
      expect(boss.chargeInterruptStaggerTicks).toBe(TETHER_BREAK_STAGGER_TICKS);
      expect(boss.vx).toBe(7);
      expect(boss.vy).toBe(26);
      expect(boss.kbResist).toBe(0.63);
      expect(boss.pressureCooldownTicks).toBe(17);
    }
  });

  it('17. [Commit #78C / R38-10 + Commit #79B / R39-F1] awards -12 vent-deflect on T5 Ironspine P2 & T15 Breachfang P2 (+16 heat_flare), preserves low-heat cease-fire immunity & monotonicity, guards overheated/unfired/active-recoil/active-cooldown states, clamps low heat at 0, and stays deterministic', () => {
    expect(computeHeatFlareVentCoolAmount(16)).toBe(12);

    const makePhase2HeatFlareState = (
      seed: number,
      tideNumber: 5 | 15,
      turretOverrides: Partial<TurretSpec> = {},
    ) => {
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 5000,
        turretSpec: makePrecisionTurret({
          damage: 1,
          fireRate: 5,
          heatPerShot: 10,
          coolRate: 0,
          maxHeat: 100,
          ...turretOverrides,
        }),
        tideProvider: (tide) => ({
          tide: tide === 1 ? tideNumber : tide,
          name: tideNumber === 5 ? '铁脊泄压单测潮' : '蚀壁泄压单测潮',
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
        }),
      });
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = findBoss(state);
      boss.entranceComplete = true;
      boss.x = TURRET_X;
      boss.y = 420;
      boss.formIndex = 2;
      boss.phaseTransitionTicks = 0;
      boss.summonCooldownTicks = 9999;
      boss.pressureCooldownTicks = 9999;
      state.ashers = [boss];
      return { state, boss };
    };

    // 1. Both T5 Ironspine P2 & T15 Breachfang P2 (+16 flare):
    //    Disciplined cease-fire on warm barrel -> value: 0, counterplayBreak: true, -12 heat vent!
    for (const tideNumber of [5, 15] as const) {
      const { state, boss } = makePhase2HeatFlareState(78200 + tideNumber, tideNumber, {
        coolRate: 0,
        heatPerShot: 15,
      });
      // Real stepSim firing: build heat organically, then release holdFire before flare detonates
      for (let t = 0; t < 35 && state.turret.shotsFired < 3; t += 1) {
        stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
      }
      expect(state.turret.shotsFired).toBeGreaterThanOrEqual(3);
      const warmHeat = state.turret.heat;
      expect(warmHeat).toBeGreaterThanOrEqual(45);

      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 20;
      boss.telegraphTotalTicks = 54;

      let flareEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 25 && !flareEv; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
        flareEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
        );
      }

      expect(flareEv, `T${tideNumber} P2 heat_flare trigger event must fire`).toBeDefined();
      expect(flareEv?.value).toBe(0);
      expect(flareEv?.counterplayBreak).toBe(true);
      expect(state.turret.heat).toBeCloseTo(warmHeat - 12, 5);
      expect(state.turret.overheated).toBe(false);

      // End-to-end active holdFire through detonation -> NO vent-deflect, takes full +16 spike
      const activeRun = makePhase2HeatFlareState(78250 + tideNumber, tideNumber, {
        coolRate: 0,
        heatPerShot: 10,
      });
      activeRun.state.turret.heat = 40;
      activeRun.state.turret.fireCooldown = 0;
      activeRun.boss.telegraphKind = 'heat_flare';
      activeRun.boss.telegraphTicksLeft = 1;
      activeRun.boss.telegraphTotalTicks = 54;
      const activeEvs = stepSim(activeRun.state, {
        aimX: activeRun.boss.x,
        aimY: activeRun.boss.y,
        holdFire: true,
      });
      const activeFlare = activeEvs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(activeFlare?.value).toBe(16);
      expect(activeFlare?.counterplayBreak).toBe(false);
      expect(activeRun.state.turret.heat).toBeCloseTo(40 + 10 + 16, 5);
    }

    // 2. Partial-heat clamp: heat=5 < 12 vent -> drops cleanly to exact 0 (never negative)
    {
      const { state, boss } = makePhase2HeatFlareState(78210, 5);
      state.turret.shotsFired = 2;
      state.turret.heat = 5;
      state.turret.recoil = 0;
      state.turret.fireCooldown = 0;
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
      const flareEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(flareEv?.value).toBe(0);
      expect(flareEv?.counterplayBreak).toBe(true);
      expect(state.turret.heat).toBe(0);
    }

    // 2B. [Commit #79B / R39-F1] Low-heat disciplined cease-fire immunity & strict monotonicity:
    //     During 0.9s (54-tick) heat_flare telegraph, turrets passively cool ~18-21 heat.
    //     A barrel with shotsFired > 0 that cools all the way to heat === 0 during cease-fire MUST still
    //     vent-deflect (value: 0, counterplayBreak: true, endHeat === 0) instead of being inverted-penalized +16!
    {
      for (const tideNumber of [5, 15] as const) {
        const runCeaseFireFromHeat = (initialHeat: number, coolRate: number) => {
          const { state, boss } = makePhase2HeatFlareState(79100 + tideNumber * 10 + initialHeat, tideNumber, {
            coolRate,
            heatPerShot: 10,
          });
          state.turret.shotsFired = 4;
          state.turret.heat = initialHeat;
          state.turret.recoil = 0;
          state.turret.fireCooldown = 0;
          boss.telegraphKind = 'heat_flare';
          boss.telegraphTicksLeft = 54;
          boss.telegraphTotalTicks = 54;
          let flareEv: BossAbilityEvent | undefined;
          for (let t = 0; t < 60 && !flareEv; t += 1) {
            const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
            flareEv = evs.find(
              (e): e is BossAbilityEvent =>
                e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
            );
          }
          return { endHeat: state.turret.heat, flareEv };
        };

        // Zero passive cool monotonicity: heat0=0 -> 0 <= heat0=10 -> 0 <= heat0=25 -> 13
        const noCool0 = runCeaseFireFromHeat(0, 0);
        const noCool10 = runCeaseFireFromHeat(10, 0);
        const noCool25 = runCeaseFireFromHeat(25, 0);
        expect(noCool0.flareEv?.value, `T${tideNumber} heat0=0 vent-deflects`).toBe(0);
        expect(noCool0.flareEv?.counterplayBreak, `T${tideNumber} heat0=0 counterplayBreak`).toBe(true);
        expect(noCool0.endHeat).toBe(0);
        expect(noCool10.flareEv?.value).toBe(0);
        expect(noCool10.flareEv?.counterplayBreak).toBe(true);
        expect(noCool10.endHeat).toBe(0);
        expect(noCool25.flareEv?.value).toBe(0);
        expect(noCool25.flareEv?.counterplayBreak).toBe(true);
        expect(noCool25.endHeat).toBeCloseTo(13, 5);
        expect(noCool0.endHeat).toBeLessThanOrEqual(noCool10.endHeat);
        expect(noCool10.endHeat).toBeLessThanOrEqual(noCool25.endHeat);

        // Realistic passive cooling (coolRate=20 -> 18 heat cooled over 0.9s telegraph):
        // heat0=10 cools naturally to 0 before detonation and MUST end at 0 (<= heat0=25 & heat0=40)
        const realCool10 = runCeaseFireFromHeat(10, 20);
        const realCool25 = runCeaseFireFromHeat(25, 20);
        const realCool40 = runCeaseFireFromHeat(40, 20);
        expect(realCool10.flareEv?.value, `T${tideNumber} realistic cool heat0=10 stays immune`).toBe(0);
        expect(realCool10.flareEv?.counterplayBreak).toBe(true);
        expect(realCool10.endHeat).toBe(0);
        expect(realCool25.flareEv?.counterplayBreak).toBe(true);
        expect(realCool25.endHeat).toBe(0);
        expect(realCool40.flareEv?.counterplayBreak).toBe(true);
        expect(realCool40.endHeat).toBeCloseTo(10, 4);
        expect(realCool10.endHeat).toBeLessThanOrEqual(realCool25.endHeat);
        expect(realCool25.endHeat).toBeLessThanOrEqual(realCool40.endHeat);
      }
    }

    // 3. Exhaustive negative guards on T15 Breachfang P2 (+16):
    //    overheated / shotsFired===0 / recoil>0 / fireCooldown>0 MUST NOT vent-deflect!
    const guardCases: ReadonlyArray<{
      readonly label: string;
      readonly setup: (s: SimState) => void;
      readonly expectedHeatAfter: number;
    }> = [
      {
        label: 'overheated turret',
        setup: (s) => {
          s.turret.overheated = true;
          s.turret.shotsFired = 5;
          s.turret.heat = 60;
          s.turret.recoil = 0;
          s.turret.fireCooldown = 0;
        },
        expectedHeatAfter: 60, // overheated ignores +16 flare; coolRate/overheatCoolRate=0 in setup below
      },
      {
        label: 'unfired turret (shotsFired === 0)',
        setup: (s) => {
          s.turret.overheated = false;
          s.turret.shotsFired = 0;
          s.turret.heat = 30;
          s.turret.recoil = 0;
          s.turret.fireCooldown = 0;
        },
        expectedHeatAfter: 46,
      },
      {
        label: 'active recoil (recoil > 0 after stepSim decay)',
        setup: (s) => {
          s.turret.overheated = false;
          s.turret.shotsFired = 5;
          s.turret.heat = 30;
          s.turret.recoil = 0.5; // stays > 0 after single FIXED_DT * 9 = 0.15 decay
          s.turret.fireCooldown = 0;
        },
        expectedHeatAfter: 46,
      },
      {
        label: 'active shot cooldown (fireCooldown > 0 after stepSim decay)',
        setup: (s) => {
          s.turret.overheated = false;
          s.turret.shotsFired = 5;
          s.turret.heat = 30;
          s.turret.recoil = 0;
          s.turret.fireCooldown = 0.25; // stays > 0 after single FIXED_DT decay
        },
        expectedHeatAfter: 46,
      },
    ];

    for (let idx = 0; idx < guardCases.length; idx += 1) {
      const tc = guardCases[idx]!;
      const { state, boss } = makePhase2HeatFlareState(78220 + idx, 15, {
        coolRate: 0,
        overheatCoolRate: 0,
      });
      tc.setup(state);
      expect(isTurretHeatFlareVentReady(state.turret), `${tc.label} must not be vent-ready`).toBe(false);
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;

      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: false });
      const flareEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(flareEv?.value, `${tc.label} must emit full value=16`).toBe(16);
      expect(flareEv?.counterplayBreak, `${tc.label} must emit counterplayBreak=false`).toBe(false);
      expect(state.turret.heat, `${tc.label} post-flare heat`).toBeCloseTo(tc.expectedHeatAfter, 5);
    }

    // 3B. [Commit #78C R2 P1] Greedy holdFire:true through the exact overheat-unlock tick MUST NOT vent-deflect!
    //     Covers BOTH Path 1 (natural stepTurret unlock) and Path 2 (mid-tick kill_heat_vent unlock).
    {
      // Path 1: Natural overheat unlock via cooling on the exact heat_flare detonation tick
      const { state, boss } = makePhase2HeatFlareState(78250, 15, {
        maxHeat: 100,
        coolRate: 20,
        overheatCoolRate: 60,
        heatPerShot: 10,
      });
      state.turret.shotsFired = 12;
      state.turret.overheated = true;
      state.turret.overheatExtraLockTicks = 0;
      state.turret.fireCooldown = 0;
      state.turret.recoil = 0;
      // unlockThreshold = 25; 1 tick of overheatCoolRate=60 cools 1.0 -> 25.5 crosses <= 25 on this exact tick!
      state.turret.heat = 25.5;
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;

      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
      const unlockEv = evs.find((e) => e.type === 'overheat' && !e.entered);
      const flareEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(unlockEv, 'Path 1 natural overheat unlock emits overheat(entered:false) on this tick').toBeDefined();
      expect(flareEv?.value, 'Path 1 greedy holdFire on unlock tick takes full value=16').toBe(16);
      expect(flareEv?.counterplayBreak, 'Path 1 greedy holdFire on unlock tick does NOT vent-deflect').toBe(false);
      expect(state.turret.heat, 'Path 1 heat spikes +16 instead of venting -12').toBeCloseTo(24.5 + 16, 4);
    }

    {
      // Path 2: Mid-tick kill_heat_vent unlocks overheat right before stepTidebringerAbilities detonates heat_flare
      const { state, boss } = makePhase2HeatFlareState(78251, 15, {
        maxHeat: 100,
        coolRate: 0,
        overheatCoolRate: 60,
        heatPerShot: 10,
      });
      state.cardMods.killOverheatCutSec = 0.5;
      state.turret.shotsFired = 12;
      state.turret.overheated = true;
      state.turret.overheatExtraLockTicks = 0;
      state.turret.fireCooldown = 0;
      state.turret.recoil = 0;
      // stepTurret cools 28 -> 27 (> 25 unlockThreshold, stays overheated); projectile kill then cuts 0.5s * 60 = 30 -> unlocks at 25 mid-tick!
      state.turret.heat = 28;
      const doomedFodder = {
        ...boss,
        id: 978251,
        kind: 'ash-dragger',
        name: '余灰行者',
        archetype: 'crawler' as const,
        x: 200,
        y: 320,
        vx: 0,
        vy: 30,
        speed: 30,
        radius: 14,
        hp: 5,
        maxHp: 20,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        isBoss: false,
        formIndex: 0,
        tidebringerId: undefined,
        telegraphKind: null,
        telegraphTicksLeft: 0,
        telegraphTotalTicks: 0,
      };
      state.ashers.push(doomedFodder);
      state.projectiles.push({
        id: 978252,
        weaponId: state.turret.spec.id,
        x: doomedFodder.x,
        y: doomedFodder.y,
        prevX: doomedFodder.x,
        prevY: doomedFodder.y + 4,
        vx: 0,
        vy: -240,
        radius: 12,
        damage: 50,
        baseDamage: 50,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 5,
      });
      boss.telegraphKind = 'heat_flare';
      boss.telegraphTicksLeft = 1;
      boss.telegraphTotalTicks = 54;

      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: true });
      const unlockEv = evs.find((e) => e.type === 'overheat' && !e.entered);
      const flareEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
      );
      expect(unlockEv, 'Path 2 kill_heat_vent emits overheat(entered:false) mid-tick').toBeDefined();
      expect(flareEv?.value, 'Path 2 greedy holdFire on kill-vent unlock tick takes full value=16').toBe(16);
      expect(flareEv?.counterplayBreak, 'Path 2 greedy holdFire on kill-vent unlock tick does NOT vent-deflect').toBe(false);
      expect(state.turret.heat, 'Path 2 heat spikes +16 instead of venting -12').toBeGreaterThan(25);
    }

    // 4. Twin-run determinism across Breachfang P2 vent-deflect
    const runTwin = (): string[] => {
      const { state, boss } = makePhase2HeatFlareState(78299, 15, {
        coolRate: 14,
        heatPerShot: 14,
      });
      const hashes: string[] = [];
      for (let t = 0; t < 40; t += 1) {
        if (t === 15) {
          boss.telegraphKind = 'heat_flare';
          boss.telegraphTicksLeft = 16;
          boss.telegraphTotalTicks = 54;
        }
        stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t < 15 });
        hashes.push(hashSimState(state));
      }
      return hashes;
    };
    expect(runTwin()).toEqual(runTwin());
  });
});
