import { describe, expect, it, vi } from 'vitest';
import {
  ASHLINGS,
  FIELD_TUNINGS,
  TIDEBRINGER_BY_ID,
  TIDEBRINGERS,
  TIDES,
  TURRET_BY_ID,
  TURRETS,
  UPGRADE_CARDS,
  type TidebringerDef,
} from '../src/data/index.ts';
import {
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TURRET_X,
  createSimState,
  getDefaultTideConfig,
  hashSimState,
  isBossEntering,
  makeWardenSpec,
  stepSim,
  turretDefToSimSpec,
  type Asher,
  type BossAbilityEvent,
  type OverheatEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
  type TurretSpec,
} from '../src/sim/index.ts';
import { ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
import type { AudioContextLike, AudioParamLike } from '../src/audio/types.ts';
import { validateGameData } from '../tools/balance/validate.ts';

const { MockSceneBase } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();
    public on(event: string, fn: Listener): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }
    public once(event: string, fn: Listener): this {
      const wrapped: Listener = (...args: unknown[]) => {
        this.off(event, wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }
    public off(event: string, fn: Listener): this {
      this.map.get(event)?.delete(fn);
      return this;
    }
    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 76;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly game = {
      canvas: {
        addEventListener: (type: string, fn: Listener) => {
          let set = this.canvasListeners.get(type);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener: (type: string, fn: Listener) => {
          this.canvasListeners.get(type)?.delete(fn);
        },
      },
    };
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    };
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

function makeBossSoloTide(tideNumber: 5 | 10 | 15 | 20): (tide: number) => TideConfig {
  return (tide) => ({
    tide: tide === 1 ? tideNumber : tide,
    name: `T${tideNumber}单测潮`,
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

function findBoss(state: SimState): Asher {
  const boss = state.ashers.find((a) => a.isBoss);
  if (!boss) {
    throw new Error('Expected live Tidebringer boss in state.ashers');
  }
  return boss;
}

function spawnBossAtPhase(
  tideNumber: 5 | 15 | 20,
  targetPhase: 1 | 3,
  seed: number,
): { state: SimState; boss: Asher } {
  const state = createSimState(seed, {
    totalTides: 1,
    enableUpgrades: false,
    maxHp: 5000,
    turretSpec: makePrecisionTurret({ damage: 9999 }),
    tideProvider: makeBossSoloTide(tideNumber),
  });

  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
  const boss = findBoss(state);
  boss.x = TURRET_X;
  boss.y = 360;
  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
  state.ashers = [boss];

  if (targetPhase === 3) {
    // P1 -> P2
    for (let t = 0; t < 15 && boss.formIndex === 1; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    state.ashers = [boss];
    boss.phaseTransitionTicks = 0;
    state.turret.fireCooldown = 0;

    // P2 -> P3
    for (let t = 0; t < 15 && boss.formIndex === 2; t += 1) {
      stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
    }
    state.ashers = [boss];
    boss.phaseTransitionTicks = 0;
  }

  boss.y = 420;
  state.projectiles = [];
  state.turret.fireCooldown = 0;
  return { state, boss };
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

describe('Commit #90A [R54-C5-3] — T15 Breachfang P3 Thermal-Duel Lunge', () => {
  it('1. configures Thermal-Duel Lunge strictly on Breachfang P3 (leaving P1/P2 & T5/T10/T20 untouched)', () => {
    const bf = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
    const p1 = bf.phases[0]!;
    const p3 = bf.phases[2]!;

    expect(p3.pressure?.kind).toBe('lunge_surge');
    if (p3.pressure?.kind === 'lunge_surge') {
      expect(p3.pressure.launchTurretHeatAdd).toBe(5);
    }
    expect(p3.chargeInterrupt).toEqual({
      damageThresholdRatio: 0.07,
      staggerSec: 0.8,
      pushbackRoadUnits: 90,
      counterplayTurretHeatCool: 7,
      backfireShieldRatio: 0.15,
    });

    // Breachfang P1 untouched
    expect(p1.pressure?.kind).toBe('lunge_surge');
    if (p1.pressure?.kind === 'lunge_surge') {
      expect(p1.pressure.launchTurretHeatAdd).toBeUndefined();
    }
    expect(p1.chargeInterrupt?.counterplayTurretHeatCool).toBeUndefined();
    expect(p1.chargeInterrupt?.backfireShieldRatio).toBeUndefined();

    // T5 Ironspine, T10 Veilcaster, T20 Ashencrown untouched
    for (const id of ['tidebringer-ironspine', 'tidebringer-veilcaster', 'tidebringer-ashencrown'] as const) {
      for (const phase of TIDEBRINGER_BY_ID[id].phases) {
        if (phase.pressure?.kind === 'lunge_surge') {
          expect(phase.pressure.launchTurretHeatAdd).toBeUndefined();
        }
        expect(phase.chargeInterrupt?.counterplayTurretHeatCool).toBeUndefined();
        expect(phase.chargeInterrupt?.backfireShieldRatio).toBeUndefined();
      }
    }
  });

  it('2. adds +5 turret heat on uninterrupted Breachfang P3 lunge_surge launch, triggers overheat at >= maxHeat, and keeps already-overheated turret safely locked', () => {
    const { state, boss } = spawnBossAtPhase(15, 3, 9001);
    expect(boss.formIndex).toBe(3);

    // Case A: Normal launch at heat=35 -> heat=40 (+5)
    state.turret.heat = 35;
    state.turret.overheated = false;
    boss.pressureCooldownTicks = 1;
    let launchEv: BossAbilityEvent | undefined;
    for (let t = 0; t < 80 && !launchEv; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      launchEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
      );
    }
    expect(launchEv).toBeDefined();
    expect(state.turret.heat).toBeCloseTo(40, 5);
    expect(state.turret.overheated).toBe(false);

    // Case B: Launch at heat=96 -> heat+5 >= 100 triggers overheat cleanly
    boss.surgeTicksLeft = 0;
    boss.y = 320;
    boss.pressureCooldownTicks = 1;
    state.turret.heat = 96;
    state.turret.overheated = false;
    let overheatEv: OverheatEvent | undefined;
    let secondLaunch = false;
    for (let t = 0; t < 80 && !secondLaunch; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
        )
      ) {
        secondLaunch = true;
      }
      const oh = evs.find((e): e is OverheatEvent => e.type === 'overheat' && e.entered);
      if (oh) overheatEv = oh;
    }
    expect(secondLaunch).toBe(true);
    expect(overheatEv).toBeDefined();
    expect(state.turret.overheated).toBe(true);
    expect(state.turret.heat).toBeCloseTo(100, 5);

    // Case C: Already-overheated turret stays safely locked and gains 0 heat on launch
    boss.surgeTicksLeft = 0;
    boss.y = 300;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 2;
    boss.telegraphTotalTicks = 63;
    state.turret.overheated = true;
    state.turret.heat = 60;
    let thirdLaunch = false;
    for (let t = 0; t < 10 && !thirdLaunch; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      if (
        evs.some(
          (e) =>
            e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
        )
      ) {
        thirdLaunch = true;
      }
    }
    expect(thirdLaunch).toBe(true);
    expect(state.turret.overheated).toBe(true);
    expect(state.turret.heat).toBeLessThanOrEqual(60);
  });

  it('3. cools non-overheated turret by -7 (clamped >= 0 & syncs inRedlineZone), shatters 15% maxShield (invoking onBossShieldBroken on break), sets counterplayBreak:true, and blocks free cooling while overheated', () => {
    // 3A. Shielded interrupt: shield=168 -> 147.9 direct dmg hits shield (leaves 20.1 shield) -> 15% maxShield backfire (25) breaks remaining 20.1 shield to 0, emits backfireShieldDamage>0, fires Armor Break Salvage, and cools heat 74 -> 67 (exiting redline!)
    const { state, boss } = spawnBossAtPhase(15, 3, 9002);
    expect(boss.maxShield).toBe(168);
    boss.shield = 168;
    boss.shieldDamageReduction = 0; // direct 147.9 dmg leaves 20.1 shield so backfire breaks it to 0!
    boss.pressureCooldownTicks = 1;
    state.hp = 4000;
    state.cardMods.salvageHullHealOnBreak = 25; // verifies onBossShieldBroken callback fires!
    state.turret.heat = 74; // inside [70..90] redline
    state.turret.overheated = false;
    state.turret.inRedlineZone = true;

    for (let t = 0; t < 5 && boss.telegraphKind !== 'lunge_surge'; t += 1) {
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    }
    expect(boss.telegraphKind).toBe('lunge_surge');

    // Damage with redline (+45%): choose base damage 102 -> round2(102 * 1.45) = 147.9 >= 147 threshold, leaves ~20.1 shield -> backfire (25) shatters it to 0!
    state.turret.spec = makePrecisionTurret({ damage: 102 });
    state.turret.fireCooldown = 0;
    let intrEvA: BossAbilityEvent | undefined;
    for (let t = 0; t < 10 && !intrEvA; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      intrEvA = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      );
    }
    expect(intrEvA).toBeDefined();
    expect(intrEvA?.backfireShieldDamage).toBeGreaterThan(0);
    expect(intrEvA?.counterplayBreak).toBe(true);
    expect(boss.shield).toBe(0);
    expect(state.hp).toBe(4025); // onBossShieldBroken triggered Armor Break Salvage (+25 hull heal)
    expect(state.turret.heat).toBeCloseTo(67, 5); // 74 - 7
    expect(state.turret.inRedlineZone).toBe(false); // synced out of [70..90] redline

    // 3B. Partial shield backfire: hit 147 with shield=200 (maxShield=168) -> leaves 53 -> backfire round(168*0.15)=25 -> leaves 28 shield, backfireShieldDamage === 25!
    boss.chargeInterruptStaggerTicks = 0;
    boss.y = 420;
    boss.maxShield = 168;
    boss.shield = 200;
    boss.shieldDamageReduction = 0;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 30;
    boss.telegraphTotalTicks = 63;
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;
    state.turret.heat = 5; // clamped to 0 (5 - 7 -> 0)
    state.turret.overheated = false;
    state.turret.inRedlineZone = false;
    state.turret.spec = makePrecisionTurret({ damage: 147 });
    state.turret.fireCooldown = 0;
    let intrEvB: BossAbilityEvent | undefined;
    for (let t = 0; t < 10 && !intrEvB; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      intrEvB = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      );
    }
    expect(intrEvB).toBeDefined();
    expect(intrEvB?.backfireShieldDamage).toBe(25); // round(168 * 0.15)
    expect(intrEvB?.counterplayBreak).toBe(true);
    expect(boss.shield).toBeCloseTo(28, 5); // 200 - 147 - 25 = 28
    expect(state.turret.heat).toBe(0); // clamped at 0
    expect(state.turret.inRedlineZone).toBe(false);

    // 3C. Unshielded non-overheated interrupt: backfireShieldDamage omitted, counterplayBreak: true, cools 88 -> 81 (stays inRedlineZone = true)
    boss.chargeInterruptStaggerTicks = 0;
    boss.y = 420;
    boss.shield = 0;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 30;
    boss.telegraphTotalTicks = 63;
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;
    state.turret.heat = 88;
    state.turret.overheated = false;
    state.turret.inRedlineZone = true;
    state.turret.spec = makePrecisionTurret({ damage: 110 }); // 110 * 1.45 = 159.5 >= 147
    state.turret.fireCooldown = 0;
    let intrEvC: BossAbilityEvent | undefined;
    for (let t = 0; t < 10 && !intrEvC; t += 1) {
      const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      intrEvC = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
      );
    }
    expect(intrEvC).toBeDefined();
    expect(intrEvC?.backfireShieldDamage).toBeUndefined();
    expect(intrEvC?.counterplayBreak).toBe(true);
    expect(state.turret.heat).toBeCloseTo(81, 5); // 88 - 7
    expect(state.turret.inRedlineZone).toBe(true);

    // 3D. Already-overheated turret (in-flight projectile interrupts unshielded Boss): MUST NOT cool turret and omits counterplayBreak
    boss.chargeInterruptStaggerTicks = 0;
    boss.y = 420;
    boss.shield = 0;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 30;
    boss.telegraphTotalTicks = 63;
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;
    state.turret.overheated = true;
    state.turret.heat = 75;
    state.projectiles.push({
      id: state.nextEntityId++,
      weaponId: 'test',
      x: boss.x,
      y: boss.y + 10,
      prevX: boss.x,
      prevY: boss.y + 10,
      vx: 0,
      vy: -1800,
      radius: 5,
      damage: 150,
      baseDamage: 150,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 60,
      knockback: 0,
      delivery: 'pierce_slug',
    });
    const evsD = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const intrEvD = evsD.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
    );
    expect(intrEvD).toBeDefined();
    expect(intrEvD?.backfireShieldDamage).toBeUndefined();
    expect(intrEvD?.counterplayBreak).toBeUndefined();
    expect(state.turret.overheated).toBe(true);
    expect(state.turret.heat).toBeGreaterThanOrEqual(73); // no -7 free vent (only passive overheat decay)

    // 3E. Already-overheated turret interrupting SHIELDED Boss: still shatters 15% maxShield (25), still blocks free cooling!
    boss.chargeInterruptStaggerTicks = 0;
    boss.y = 420;
    boss.maxShield = 168;
    boss.shield = 200;
    boss.shieldDamageReduction = 0;
    boss.telegraphKind = 'lunge_surge';
    boss.telegraphTicksLeft = 30;
    boss.telegraphTotalTicks = 63;
    boss.telegraphDamageTaken = 0;
    boss.telegraphShieldDamageTaken = 0;
    state.turret.overheated = true;
    state.turret.heat = 75;
    state.projectiles.push({
      id: state.nextEntityId++,
      weaponId: 'test',
      x: boss.x,
      y: boss.y + 10,
      prevX: boss.x,
      prevY: boss.y + 10,
      vx: 0,
      vy: -1800,
      radius: 5,
      damage: 150,
      baseDamage: 150,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 60,
      knockback: 0,
      delivery: 'pierce_slug',
    });
    const evsE = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    const intrEvE = evsE.find(
      (e): e is BossAbilityEvent =>
        e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
    );
    expect(intrEvE).toBeDefined();
    expect(intrEvE?.backfireShieldDamage).toBe(25);
    expect(intrEvE?.counterplayBreak).toBeUndefined();
    expect(boss.shield).toBeCloseTo(25, 5); // 200 - 150 - 25 = 25
    expect(state.turret.overheated).toBe(true);
    expect(state.turret.heat).toBeGreaterThanOrEqual(73);
  });

  it('4. isolates Thermal-Duel mechanics: Breachfang P1, Ironspine P3, and Ashencrown P3 gain ZERO launch heat, ZERO interrupt cooling, and ZERO lunge shield backfire', () => {
    const controls = [
      { label: 'Breachfang P1', tide: 15 as const, phase: 1 as const, intrDmg: 130 },
      { label: 'Ironspine P3', tide: 5 as const, phase: 3 as const, intrDmg: 40 },
      { label: 'Ashencrown P3', tide: 20 as const, phase: 3 as const, intrDmg: 340 },
    ];

    for (const ctrl of controls) {
      // Uninterrupted launch -> 0 heat added
      const { state: sLaunch, boss: bLaunch } = spawnBossAtPhase(ctrl.tide, ctrl.phase, 9010 + ctrl.tide);
      sLaunch.turret.heat = 40;
      sLaunch.turret.overheated = false;
      bLaunch.pressureCooldownTicks = 1;
      let launched = false;
      for (let t = 0; t < 90 && !launched; t += 1) {
        const evs = stepSim(sLaunch, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (
          evs.some(
            (e) =>
              e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
          )
        ) {
          launched = true;
        }
      }
      expect(launched, `${ctrl.label}: lunge launched`).toBe(true);
      expect(sLaunch.turret.heat, `${ctrl.label}: 0 launch heat added`).toBeCloseTo(40, 5);

      // Interrupted lunge -> 0 heat cooled, 0 shield backfire, counterplayBreak omitted
      const { state: sIntr, boss: bIntr } = spawnBossAtPhase(ctrl.tide, ctrl.phase, 9020 + ctrl.tide);
      bIntr.shield = ctrl.intrDmg + 100;
      bIntr.maxShield = Math.max(bIntr.maxShield, ctrl.intrDmg + 100);
      bIntr.shieldDamageReduction = 0;
      bIntr.telegraphKind = 'lunge_surge';
      bIntr.telegraphTicksLeft = 30;
      bIntr.telegraphTotalTicks = 60;
      bIntr.telegraphDamageTaken = 0;
      bIntr.telegraphShieldDamageTaken = 0;
      sIntr.turret.heat = 40;
      sIntr.turret.overheated = false;
      sIntr.turret.spec = makePrecisionTurret({ damage: ctrl.intrDmg });
      sIntr.turret.fireCooldown = 0;

      const shieldBefore = bIntr.shield;
      let intrEv: BossAbilityEvent | undefined;
      for (let t = 0; t < 10 && !intrEv; t += 1) {
        const evs = stepSim(sIntr, { aimX: bIntr.x, aimY: bIntr.y, holdFire: t === 0 });
        intrEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'charge_interrupt' && e.phase === 'trigger',
        );
      }
      expect(intrEv, `${ctrl.label}: interrupted`).toBeDefined();
      if (ctrl.tide === 20) {
        // #90B-R62 R2 grants T20 Ashencrown P3 its own 60% lunge shield backfire while keeping ZERO Breachfang launch heat or -7 interrupt cooling
        const expectedAshencrownBackfire = Math.min(
          shieldBefore - ctrl.intrDmg,
          Math.round(bIntr.maxShield * 0.6),
        );
        expect(intrEv?.backfireShieldDamage, `${ctrl.label}: Ashencrown P3 #90B shield backfire`).toBe(
          expectedAshencrownBackfire,
        );
        expect(bIntr.shield, `${ctrl.label}: direct hit + #90B shield backfire`).toBeCloseTo(
          shieldBefore - ctrl.intrDmg - expectedAshencrownBackfire,
          5,
        );
      } else {
        expect(intrEv?.backfireShieldDamage, `${ctrl.label}: no lunge shield backfire`).toBeUndefined();
        expect(intrEv?.counterplayBreak, `${ctrl.label}: no counterplayBreak`).toBeUndefined();
        expect(bIntr.shield, `${ctrl.label}: only direct hit shield dmg`).toBeCloseTo(
          shieldBefore - ctrl.intrDmg,
          5,
        );
      }
      expect(sIntr.turret.heat, `${ctrl.label}: 0 interrupt cooling`).toBeCloseTo(40, 5);
    }
  });

  it('5. validates launchTurretHeatAdd, counterplayTurretHeatCool, and backfireShieldRatio bounds in validate.ts', () => {
    // Baseline valid
    expect(validateGameData(cloneValidBundle()).ok).toBe(true);

    // Invalid launchTurretHeatAdd: 0, -5, 41, NaN, Infinity
    for (const badHeat of [0, -5, 41, Number.NaN, Number.POSITIVE_INFINITY]) {
      const bundle = cloneValidBundle();
      const bf = bundle.tidebringers[2]!;
      const p3 = bf.phases[2]!;
      if (p3.pressure?.kind !== 'lunge_surge') throw new Error('Expected lunge_surge');
      bundle.tidebringers[2] = {
        ...bf,
        phases: [
          bf.phases[0]!,
          bf.phases[1]!,
          {
            ...p3,
            pressure: { ...p3.pressure, launchTurretHeatAdd: badHeat },
          },
        ],
      };
      const res = validateGameData(bundle);
      expect(res.ok, `launchTurretHeatAdd=${String(badHeat)} rejected`).toBe(false);
      expect(res.errors.some((e) => e.includes('launchTurretHeatAdd'))).toBe(true);
    }

    // Invalid counterplayTurretHeatCool: 0, -1, 41, NaN
    for (const badCool of [0, -1, 41, Number.NaN]) {
      const bundle = cloneValidBundle();
      const bf = bundle.tidebringers[2]!;
      const p3 = bf.phases[2]!;
      bundle.tidebringers[2] = {
        ...bf,
        phases: [
          bf.phases[0]!,
          bf.phases[1]!,
          {
            ...p3,
            chargeInterrupt: { ...p3.chargeInterrupt!, counterplayTurretHeatCool: badCool },
          },
        ],
      };
      const res = validateGameData(bundle);
      expect(res.ok, `counterplayTurretHeatCool=${String(badCool)} rejected`).toBe(false);
      expect(res.errors.some((e) => e.includes('counterplayTurretHeatCool'))).toBe(true);
    }

    // Invalid backfireShieldRatio: 0, -0.1, 0.51, NaN
    for (const badRatio of [0, -0.1, 0.51, Number.NaN]) {
      const bundle = cloneValidBundle();
      const bf = bundle.tidebringers[2]!;
      const p3 = bf.phases[2]!;
      bundle.tidebringers[2] = {
        ...bf,
        phases: [
          bf.phases[0]!,
          bf.phases[1]!,
          {
            ...p3,
            chargeInterrupt: { ...p3.chargeInterrupt!, backfireShieldRatio: badRatio },
          },
        ],
      };
      const res = validateGameData(bundle);
      expect(res.ok, `backfireShieldRatio=${String(badRatio)} rejected`).toBe(false);
      expect(res.errors.some((e) => e.includes('backfireShieldRatio'))).toBe(true);
    }

    // [90A R4 P2] ranged_barrage phases MUST reject lunge-only thermal-duel fields
    for (const field of ['counterplayTurretHeatCool', 'backfireShieldRatio'] as const) {
      const bundle = cloneValidBundle();
      const vc = bundle.tidebringers[1]!; // Veilcaster P3 has ranged_barrage + chargeInterrupt
      const vcP3 = vc.phases[2]!;
      bundle.tidebringers[1] = {
        ...vc,
        phases: [
          vc.phases[0]!,
          vc.phases[1]!,
          {
            ...vcP3,
            chargeInterrupt: {
              ...vcP3.chargeInterrupt!,
              ...(field === 'counterplayTurretHeatCool'
                ? { counterplayTurretHeatCool: 7 }
                : { backfireShieldRatio: 0.15 }),
            },
          },
        ],
      };
      const res = validateGameData(bundle);
      expect(res.ok, `ranged_barrage + ${field} must be rejected`).toBe(false);
      expect(res.errors.some((e) => e.includes(field) && e.includes('lunge_surge'))).toBe(true);
    }
  });

  it('6. routes AshtideScene callout to 破锋泄热! on Breachfang P3 lunge_surge interrupt (never 齐射反噬!) while preserving 齐射反噬! on ranged_barrage and 冲锋打断! on Breachfang P1', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as {
      sim: SimState;
      sweepCalloutLabel: { text: string; setText: (t: string) => void; setVisible: (v: boolean) => void };
      sweepCalloutBossKind: string | null;
      capturePreStepAsherSnapshots: () => void;
      consumeSimEvents: (events: readonly SimEvent[]) => boolean;
      soundEngine: {
        dispose: () => void;
        playBossAbility: (
          abilityKind: string,
          phase: string,
          value?: number,
          backfireShieldDamage?: number,
          counterplayBreak?: boolean,
        ) => void;
      };
    };
    s.sim.phase = 'combat';

    const resetCallout = () => {
      s.sweepCalloutLabel.setText('');
      s.sweepCalloutLabel.setVisible(false);
      s.sweepCalloutBossKind = null;
    };

    try {
      // A. Breachfang P3 lunge_surge interrupt with shield backfire + counterplayBreak -> 破锋泄热!
      resetCallout();
      const bfP3Shielded: Asher = {
        id: 90101,
        kind: 'tidebringer-breachfang',
        tidebringerId: 'tidebringer-breachfang',
        name: '蚀壁冲潮者',
        archetype: 'warden',
        x: 270,
        y: 380,
        vx: 0,
        vy: 0,
        speed: 36,
        radius: 49,
        hp: 500,
        maxHp: 2100,
        shield: 168,
        maxShield: 168,
        armor: 0,
        hardness: 0.68,
        contactDamage: 24,
        reward: 130,
        isBoss: true,
        formIndex: 3,
        hitFlashMs: 0,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
      };
      s.sim.tide = 15;
      s.sim.ashers = [bfP3Shielded];
      s.capturePreStepAsherSnapshots();
      bfP3Shielded.shield = 143;
      bfP3Shielded.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 500,
          targetId: bfP3Shielded.id,
          kind: bfP3Shielded.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: bfP3Shielded.x,
          y: bfP3Shielded.y,
          value: 150,
          backfireShieldDamage: 25,
          counterplayBreak: true,
        } as SimEvent,
      ]);
      expect(s.sweepCalloutLabel.text).toBe('破锋泄热!');

      // B. Breachfang P3 lunge_surge interrupt with shield === 0 & counterplayBreak: true -> 破锋泄热!
      resetCallout();
      bfP3Shielded.shield = 0;
      bfP3Shielded.telegraphKind = 'lunge_surge';
      s.capturePreStepAsherSnapshots();
      bfP3Shielded.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 520,
          targetId: bfP3Shielded.id,
          kind: bfP3Shielded.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: bfP3Shielded.x,
          y: bfP3Shielded.y,
          value: 150,
          counterplayBreak: true,
        } as SimEvent,
      ]);
      expect(s.sweepCalloutLabel.text).toBe('破锋泄热!');

      // C. Breachfang P1 lunge_surge interrupt -> keeps 冲锋打断!
      resetCallout();
      const bfP1: Asher = {
        ...bfP3Shielded,
        id: 90102,
        formIndex: 1,
        shield: 0,
        telegraphKind: 'lunge_surge',
      };
      s.sim.ashers = [bfP1];
      s.capturePreStepAsherSnapshots();
      bfP1.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 540,
          targetId: bfP1.id,
          kind: bfP1.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: bfP1.x,
          y: bfP1.y,
          value: 130,
        } as SimEvent,
      ]);
      expect(s.sweepCalloutLabel.text).toBe('冲锋打断!');

      // D. Veilcaster / Ashencrown ranged_barrage shield backfire -> STILL shows 齐射反噬!
      for (const tc of [
        { id: 90103, kind: 'tidebringer-veilcaster' as const, tide: 10 },
        { id: 90104, kind: 'tidebringer-ashencrown' as const, tide: 20 },
      ]) {
        resetCallout();
        const barrageBoss: Asher = {
          ...bfP3Shielded,
          id: tc.id,
          kind: tc.kind,
          tidebringerId: tc.kind,
          formIndex: 2,
          shield: 300,
          maxShield: 600,
          telegraphKind: 'ranged_barrage',
        };
        s.sim.tide = tc.tide;
        s.sim.ashers = [barrageBoss];
        s.capturePreStepAsherSnapshots();
        barrageBoss.shield = 120;
        barrageBoss.telegraphKind = null;
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 560,
            targetId: barrageBoss.id,
            kind: barrageBoss.kind,
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: barrageBoss.x,
            y: barrageBoss.y,
            value: 220,
            backfireShieldDamage: 180,
          } as SimEvent,
        ]);
        expect(s.sweepCalloutLabel.text, `${tc.kind} barrage backfire keeps 齐射反噬!`).toBe(
          '齐射反噬!',
        );
      }

      // E. [90A R4 P1] Fallback path (livingBoss === null && preStep === undefined):
      //    barrage shieldBackfired MUST keep 齐射反噬! (never 破锋泄热!), unshielded Breachfang P3 keeps 破锋泄热!,
      //    and overheated+unshielded Breachfang P3 falls back to 冲锋打断!.
      s.sim.ashers = [];
      s.capturePreStepAsherSnapshots(); // empties preStep snapshot map
      for (const barrageKind of ['tidebringer-veilcaster', 'tidebringer-ashencrown'] as const) {
        resetCallout();
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 580,
            targetId: 90190,
            kind: barrageKind,
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: 270,
            y: 360,
            value: 200,
            backfireShieldDamage: 160,
          } as SimEvent,
        ]);
        expect(s.sweepCalloutLabel.text, `fallback ${barrageKind} shieldBackfired keeps 齐射反噬!`).toBe(
          '齐射反噬!',
        );

        // [89K R2 P2 #2] Fallback bare-core overload (no backfireShieldDamage, counterplayBreak: true)
        // MUST route BOTH Ashencrown and Veilcaster P2 to 裸核反噬! and bare_core_backfire audio (rank 2).
        resetCallout();
        const abilityAudioSpy = vi.spyOn(s.soundEngine, 'playBossAbility');
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 585,
            targetId: 90195,
            kind: barrageKind,
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: 270,
            y: 360,
            value: 140,
            counterplayBreak: true,
          } as SimEvent,
        ]);
        expect(
          s.sweepCalloutLabel.text,
          `fallback ${barrageKind} bare-core overload routes to 裸核反噬!`,
        ).toBe('裸核反噬!');
        expect(abilityAudioSpy).toHaveBeenCalledWith(
          'charge_interrupt',
          'trigger',
          140,
          undefined,
          true,
        );
        abilityAudioSpy.mockRestore();
      }

      resetCallout();
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 590,
          targetId: 90191,
          kind: 'tidebringer-breachfang',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 360,
          value: 150,
          counterplayBreak: true,
        } as SimEvent,
      ]);
      expect(s.sweepCalloutLabel.text, 'fallback unshielded Breachfang P3 keeps 破锋泄热!').toBe(
        '破锋泄热!',
      );

      resetCallout();
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 595,
          targetId: 90192,
          kind: 'tidebringer-breachfang',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 360,
          value: 150,
        } as SimEvent,
      ]);
      expect(s.sweepCalloutLabel.text, 'fallback overheated+unshielded Breachfang P3 keeps 冲锋打断!').toBe(
        '冲锋打断!',
      );

      // F. [90A R4 P1] ProceduralSoundEngine.consumeSimEvents parity: unshielded Breachfang P3
      //    (counterplayBreak: true) MUST play standard stagger (no 'bare_core_backfire' arg),
      //    while Ashencrown & legacy kind-omitted events still play 'bare_core_backfire'.
      const makeParam = (): AudioParamLike => ({
        value: 0,
        setValueAtTime: () => undefined,
        linearRampToValueAtTime: () => undefined,
        exponentialRampToValueAtTime: () => undefined,
        cancelScheduledValues: () => undefined,
      });
      const noopNode = { connect: () => undefined, disconnect: () => undefined };
      const stubCtx: AudioContextLike = {
        state: 'running',
        currentTime: 1,
        sampleRate: 44100,
        destination: noopNode,
        resume: () => Promise.resolve(),
        close: () => Promise.resolve(),
        createGain: () => ({ ...noopNode, gain: makeParam() }),
        createDynamicsCompressor: () => ({
          ...noopNode,
          threshold: makeParam(),
          knee: makeParam(),
          ratio: makeParam(),
          attack: makeParam(),
          release: makeParam(),
        }),
        createOscillator: () => ({
          ...noopNode,
          type: 'sine',
          frequency: makeParam(),
          onended: null,
          start: () => undefined,
          stop: () => undefined,
        }),
        createBiquadFilter: () => ({
          ...noopNode,
          type: 'lowpass',
          frequency: makeParam(),
          Q: makeParam(),
        }),
        createBuffer: (_c, length, sampleRate) => ({
          length,
          sampleRate,
          getChannelData: () => new Float32Array(length),
        }),
        createBufferSource: () => ({
          ...noopNode,
          buffer: null,
          loop: false,
          onended: null,
          start: () => undefined,
          stop: () => undefined,
        }),
      };
      const audioEngine = new ProceduralSoundEngine({ contextFactory: () => stubCtx });
      audioEngine.unlock();
      try {
        const interruptSpy = vi
          .spyOn(audioEngine, 'playBossInterruptStagger')
          .mockImplementation(() => true);
        audioEngine.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 600,
            targetId: 90101,
            kind: 'tidebringer-breachfang',
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: 270,
            y: 380,
            value: 150,
            counterplayBreak: true,
          } as SimEvent,
        ]);
        expect(interruptSpy).toHaveBeenLastCalledWith();

        audioEngine.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 605,
            targetId: 90104,
            kind: 'tidebringer-ashencrown',
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: 270,
            y: 380,
            value: 250,
            counterplayBreak: true,
          } as SimEvent,
        ]);
        expect(interruptSpy).toHaveBeenLastCalledWith('bare_core_backfire');

        audioEngine.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 610,
            targetId: 90105,
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: 270,
            y: 380,
            value: 250,
            counterplayBreak: true,
          } as SimEvent,
        ]);
        expect(interruptSpy).toHaveBeenLastCalledWith('bare_core_backfire');
      } finally {
        audioEngine.dispose();
      }
    } finally {
      s.soundEngine.dispose();
    }
  });

  it('7. preserves bit-identical determinism on T15 Breachfang runs', () => {
    function runT15(seed: number): { hashes: string[]; sawP3: boolean } {
      const def = TURRET_BY_ID.ridgebreaker;
      const state = createSimState(seed, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 3000,
        baseArmorShred: def.stats.armorShred,
        turretSpec: turretDefToSimSpec(def),
        tideProvider: () => ({ ...getDefaultTideConfig(15), tide: 15, intermissionTicks: 0 }),
      });

      const hashes: string[] = [hashSimState(state)];
      let sawP3 = false;
      for (let t = 0; t < 3600 && state.phase === 'combat'; t += 1) {
        const engageable = state.ashers
          .filter(
            (a) =>
              a.hp > 0 &&
              a.y + a.radius > 74 &&
              !isBossEntering(a) &&
              (a.phaseTransitionTicks ?? 0) <= 0,
          )
          .sort((a, b) => {
            const ac = a.isBoss && a.telegraphKind === 'lunge_surge' ? 0 : 1;
            const bc = b.isBoss && b.telegraphKind === 'lunge_surge' ? 0 : 1;
            if (ac !== bc) return ac - bc;
            return b.y - a.y || a.id - b.id;
          });
        const target = engageable[0];
        const heatRatio =
          state.turret.spec.maxHeat > 0 ? state.turret.heat / state.turret.spec.maxHeat : 0;
        const throttleTier = heatRatio >= 0.88 ? 0 : heatRatio < 0.72 ? 3 : 2;
        stepSim(state, {
          aimX: target?.x ?? TURRET_X,
          aimY: target?.y ?? 250,
          holdFire: target !== undefined,
          throttleTier,
        });
        hashes.push(hashSimState(state));
        const b = state.ashers.find((a) => a.isBoss);
        if (b && b.formIndex === 3) {
          sawP3 = true;
        }
      }
      return { hashes, sawP3 };
    }

    const a = runT15(20261210);
    const b = runT15(20261210);
    expect(a.hashes).toEqual(b.hashes);
    expect(a.sawP3).toBe(true);
  });

  it('8. composes cleanly with #89F wall-pinned lunge_surge: un-interrupted wall-ram slam deals contact hit AND adds +5 turret heat, while wall interrupt cools -7 heat, shatters 15% maxShield, and pushes 90u off the wall', () => {
    // 8A. Un-interrupted wall-pinned Breachfang P3 lunge_surge: holds melee during telegraph, then
    //     executes BOTH the #89F wall-ram slam AND the +5 turret heat blast on the exact trigger tick.
    const { state, boss } = spawnBossAtPhase(15, 3, 9081);
    expect(boss.formIndex).toBe(3);
    boss.y = DEFENSE_LINE_Y;
    boss.pressureCooldownTicks = 1;
    boss.meleeAttackCooldownTicks = 1;
    state.turret.heat = 35;
    state.turret.overheated = false;
    const hpStart = state.hp;
    const hullLossStart = state.tideState.hullLossInTide ?? 0;

    const initEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      initEvs.some(
        (e) =>
          e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'telegraph',
      ),
    ).toBe(true);
    expect(
      initEvs.some(
        (e) => e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
      ),
    ).toBe(false);
    expect(boss.telegraphKind).toBe('lunge_surge');
    expect(boss.vy).toBe(0);

    let meleeDuringChannel = 0;
    let triggerEv: BossAbilityEvent | undefined;
    let triggerMeleeHit: TurretHitEvent | undefined;
    for (let t = 0; t < 80 && !triggerEv; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const trig = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
      );
      const melee = evs.find(
        (e): e is TurretHitEvent =>
          e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
      );
      if (trig) {
        triggerEv = trig;
        triggerMeleeHit = melee;
      } else if (melee) {
        meleeDuringChannel += 1;
      }
    }

    expect(meleeDuringChannel).toBe(0);
    expect(triggerEv).toBeDefined();
    expect(triggerMeleeHit).toBeDefined();
    expect(triggerMeleeHit?.damage).toBe(boss.contactDamage);
    expect(state.hp).toBe(hpStart - boss.contactDamage);
    expect(state.tideState.hullLossInTide).toBe(hullLossStart + boss.contactDamage);
    expect(boss.surgeTicksLeft).toBe(0);
    expect(boss.y).toBe(DEFENSE_LINE_Y);
    expect(boss.vy).toBe(0);
    expect(boss.kbResist).toBeCloseTo(0.86, 6);
    expect(boss.pressureCooldownTicks).toBe(Math.round(4.4 * TICK_RATE));
    expect(state.turret.heat).toBeCloseTo(40, 5); // 35 + 5
    expect(state.turret.overheated).toBe(false);

    // 8B. Wall-pinned Breachfang P3 lunge_surge at heat=96: triggers overheat AND executes wall-ram slam.
    boss.pressureCooldownTicks = 1;
    boss.meleeAttackCooldownTicks = 1;
    state.turret.heat = 96;
    state.turret.overheated = false;
    const hpBeforeOverheatRam = state.hp;
    let ohTrigger = false;
    let ohEvent: OverheatEvent | undefined;
    let ohMeleeHit: TurretHitEvent | undefined;
    for (let t = 0; t < 80 && !ohTrigger; t += 1) {
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const trig = evs.find(
        (e) =>
          e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
      );
      if (trig) {
        ohTrigger = true;
        ohEvent = evs.find((e): e is OverheatEvent => e.type === 'overheat' && e.entered);
        ohMeleeHit = evs.find(
          (e): e is TurretHitEvent =>
            e.type === 'turret_hit' && e.targetId === boss.id && e.attackKind === 'melee',
        );
      }
    }
    expect(ohTrigger).toBe(true);
    expect(ohEvent).toBeDefined();
    expect(state.turret.overheated).toBe(true);
    expect(state.turret.heat).toBeCloseTo(100, 5);
    expect(ohMeleeHit).toBeDefined();
    expect(state.hp).toBe(hpBeforeOverheatRam - boss.contactDamage);

    // 8C. Interrupted at DEFENSE_LINE_Y: 0 melee hits, cools -7 heat (exiting redline), shatters
    //     15% maxShield (25), sets counterplayBreak:true, and shoves 90u (67.5px) off the wall.
    const { state: sWallIntr, boss: bWallIntr } = spawnBossAtPhase(15, 3, 9082);
    bWallIntr.y = DEFENSE_LINE_Y;
    bWallIntr.maxShield = 168;
    bWallIntr.shield = 200;
    bWallIntr.shieldDamageReduction = 0;
    bWallIntr.pressureCooldownTicks = 1;
    bWallIntr.meleeAttackCooldownTicks = 1;
    sWallIntr.turret.heat = 74;
    sWallIntr.turret.overheated = false;
    sWallIntr.turret.inRedlineZone = true;
    const hpIntrStart = sWallIntr.hp;

    const wallTeleEvs = stepSim(sWallIntr, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(bWallIntr.telegraphKind).toBe('lunge_surge');
    expect(wallTeleEvs.some((e) => e.type === 'turret_hit' && e.targetId === bWallIntr.id)).toBe(
      false,
    );

    // Redline +45% on base 102 -> 147.9 >= 147 threshold, plus round(168 * 0.15) = 25 backfire -> 27.1 shield left
    sWallIntr.turret.spec = makePrecisionTurret({ damage: 102 });
    sWallIntr.turret.fireCooldown = 0;
    let wallIntrEv: BossAbilityEvent | undefined;
    let sawWallMelee = false;
    for (let t = 0; t < 10 && !wallIntrEv; t += 1) {
      const evs = stepSim(sWallIntr, {
        aimX: bWallIntr.x,
        aimY: bWallIntr.y,
        holdFire: t === 0,
      });
      if (evs.some((e) => e.type === 'turret_hit' && e.targetId === bWallIntr.id)) {
        sawWallMelee = true;
      }
      wallIntrEv = evs.find(
        (e): e is BossAbilityEvent =>
          e.type === 'boss_ability' &&
          e.abilityKind === 'charge_interrupt' &&
          e.phase === 'trigger',
      );
    }

    expect(wallIntrEv).toBeDefined();
    expect(wallIntrEv?.backfireShieldDamage).toBe(25);
    expect(wallIntrEv?.counterplayBreak).toBe(true);
    expect(sawWallMelee).toBe(false);
    expect(sWallIntr.hp).toBe(hpIntrStart);
    expect(sWallIntr.turret.heat).toBeCloseTo(67, 5); // 74 - 7
    expect(sWallIntr.turret.inRedlineZone).toBe(false);
    expect(bWallIntr.shield).toBeCloseTo(200 - 147.9 - 25, 2);
    expect(DEFENSE_LINE_Y - bWallIntr.y).toBeCloseTo(90 * ROAD_TO_WORLD_SCALE, 2);
    expect(bWallIntr.telegraphKind).toBeNull();
    expect(bWallIntr.surgeTicksLeft).toBe(0);
    expect(bWallIntr.chargeInterruptStaggerTicks).toBe(Math.round(0.8 * TICK_RATE));

    // 8D. [90A R4 + #89H R3] Near-wall trigger (y = DEFENSE_LINE_Y - 1, willReachWallThisTick):
    //     both launchTurretHeatAdd (+5) AND immediate single wall-ram slam fire cleanly with surgeTicksLeft=0.
    const { state: sNear, boss: bNear } = spawnBossAtPhase(15, 3, 9083);
    bNear.y = DEFENSE_LINE_Y - 1.0;
    bNear.telegraphKind = 'lunge_surge';
    bNear.telegraphTicksLeft = 1;
    bNear.telegraphTotalTicks = 63;
    bNear.pressureCooldownTicks = 0;
    bNear.meleeAttackCooldownTicks = 80;
    sNear.turret.heat = 40;
    sNear.turret.overheated = false;
    const hpNearStart = sNear.hp;
    const nearEvs = stepSim(sNear, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(
      nearEvs.some(
        (e) => e.type === 'boss_ability' && e.abilityKind === 'lunge_surge' && e.phase === 'trigger',
      ),
    ).toBe(true);
    expect(
      nearEvs.filter((e) => e.type === 'turret_hit' && e.targetId === bNear.id && e.attackKind === 'melee')
        .length,
    ).toBe(1);
    expect(sNear.hp).toBe(hpNearStart - bNear.contactDamage);
    expect(sNear.turret.heat).toBeCloseTo(45, 5); // 40 + 5
    expect(bNear.y).toBe(DEFENSE_LINE_Y);
    expect(bNear.surgeTicksLeft).toBe(0);
    expect(bNear.kbResist).toBeCloseTo(0.86, 6);
  });
});
