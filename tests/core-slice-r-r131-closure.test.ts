import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  type AnyUpgradeCardDef,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId, UpgradeCardDef } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  TICK_RATE,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TideProvider,
  type TurretHitEvent,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock for AshtideScene R128 strobe tests
// ---------------------------------------------------------------------------

const { MockSceneBase } = vi.hoisted(() => {
  class Emitter {
    private readonly map = new Map<string, Array<(...args: unknown[]) => void>>();
    public on(ev: string, fn: (...args: unknown[]) => void): this {
      const list = this.map.get(ev) ?? [];
      list.push(fn);
      this.map.set(ev, list);
      return this;
    }
    public once(ev: string, fn: (...args: unknown[]) => void): this {
      return this.on(ev, fn);
    }
    public off(ev: string, fn?: (...args: unknown[]) => void): this {
      if (!fn) {
        this.map.delete(ev);
        return this;
      }
      const list = this.map.get(ev);
      if (list) this.map.set(ev, list.filter((f) => f !== fn));
      return this;
    }
    public emit(ev: string, ...args: unknown[]): boolean {
      const list = this.map.get(ev);
      if (!list) return false;
      for (const fn of [...list]) fn(...args);
      return true;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class MockText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 64;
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
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      return this;
    }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setStroke(): this { return this; }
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

  class MockGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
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
    public readonly time = { now: 1000 };
    public readonly keysByCode = new Map<number, StubKey>();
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
      graphics: () => new MockGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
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
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Sim Arena Helpers (R131-1 & R131-2)
// ---------------------------------------------------------------------------

const FULL_CARD_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
];

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice R Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

function makeSyntheticOverheatBlastCard(): UpgradeCardDef {
  return {
    id: 'test-slice-r-overheat-blast',
    name: 'Test Overheat Blast',
    category: 'chassis',
    rarity: 'rare',
    tags: ['overheat_payoff'],
    ruleHook: {
      targetRule: 'heat_cycle',
      trigger: 'on_overheat',
      ruleChangeSummary: 'Synthetic overheat blast without exclusiveGroup for R131-1 testing.',
      playstyleShift: 'Test blast on overheat entry.',
      tradeoffSummary: 'Adds extra overheat lock ticks.',
      effects: [
        {
          kind: 'overheat_blast',
          damage: 232,
          radius: 300,
          knockback: 250,
          armorShred: 0.65,
          extraLockSec: 0.55,
          heatPerShotMultiplier: 1.0,
        },
      ],
    },
    draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 1 },
  };
}

function makeSyntheticSelfBurnCard(): UpgradeCardDef {
  return {
    id: 'test-slice-r-self-burn',
    name: 'Test Manual Vent Self-Burn',
    category: 'survival',
    rarity: 'rare',
    tags: ['overheat_burn'],
    ruleHook: {
      targetRule: 'defense_response',
      trigger: 'on_overheat',
      ruleChangeSummary: 'Synthetic manual vent self-burn without exclusiveGroup for R131-1 testing.',
      playstyleShift: 'Self-burn on overheat.',
      tradeoffSummary: 'Deals 5 self-burn damage on overheat.',
      effects: [
        {
          kind: 'manual_vent_barrier',
          minPeakHeat: 55,
          coolTargetHeat: 48,
          barrierGrant: 20,
          maxBarrier: 36,
          overheatSelfDamage: 5,
          maxGrantsPerTide: 1,
        },
      ],
    },
    draftPolicy: { minTide: 1, maxStacks: 1, powerBudget: 1 },
  };
}

function createArenaState(
  seed: number,
  turretId: TurretId = 'ridgebreaker',
  extraCards: readonly AnyUpgradeCardDef[] = [],
): SimState {
  const turretDef = TURRET_BY_ID[turretId]!;
  const pool = [...FULL_CARD_POOL, ...extraCards];
  const state = createSimState(seed, {
    ...turretDefToCreateSimOptions(turretDef),
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: pool,
  });
  state.phase = 'combat';
  state.tide = 6;
  state.tideState.intermissionTicksLeft = 0;
  state.tideState.pendingSpawns = [];
  state.tideState.totalToSpawn = 999;
  state.tideState.spawnedCount = 0;
  state.ashers = [];
  state.projectiles = [];
  state.burnZones = [];
  state.turret.heat = 0;
  state.turret.overheated = false;
  state.turret.fireCooldown = 0;
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher>): Asher {
  const id = state.nextEntityId;
  state.nextEntityId += 1;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 200;
  const asher: Asher = {
    id,
    kind: overrides.kind ?? 'ashling-grunt',
    name: overrides.name ?? 'Test Asher',
    archetype: overrides.archetype ?? 'armored',
    x: overrides.x ?? TURRET_X,
    y: overrides.y ?? 420,
    vx: overrides.vx ?? 0,
    vy: overrides.vy ?? 0,
    radius: overrides.radius ?? DEFAULT_ASHER_SPEC.radius,
    hp: overrides.hp ?? maxHp,
    maxHp,
    shield: overrides.shield ?? 0,
    maxShield: overrides.maxShield ?? overrides.shield ?? 0,
    armor: overrides.armor ?? 0,
    hardness: overrides.hardness ?? 0.3,
    speed: overrides.speed ?? 0,
    contactDamage: overrides.contactDamage ?? 10,
    reward: overrides.reward ?? 10,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

const IDLE_INPUT: SimInput = {
  aimX: TURRET_X,
  aimY: 400,
  holdFire: false,
};

// ---------------------------------------------------------------------------
// 1. [R131-1 · P1] enterTurretOverheat post-defeat #54 thermal_shield_capacitor guard
// ---------------------------------------------------------------------------

describe('Core Slice R — R131-1 [P1]: enterTurretOverheat skips #54 partial lock-cut after fatal triggerOverheatBlast', () => {
  it('1A: 1-HP bulkhead-saved turret dying from nearby #41 volatile blast during triggerOverheatBlast emits 0 thermal_shield_capacitor events and leaves heat/lock untouched', () => {
    const blastCard = makeSyntheticOverheatBlastCard();
    const selfBurnCard = makeSyntheticSelfBurnCard();
    const pool: readonly AnyUpgradeCardDef[] = [...FULL_CARD_POOL, blastCard, selfBurnCard];
    const state = createArenaState(13101, 'ridgebreaker', [blastCard, selfBurnCard]);

    expect(applyUpgradeCard(state, 'survival-emergency-bulkhead', pool)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', pool)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-thermal-shield-capacitor', pool)).toBe(true);
    expect(applyUpgradeCard(state, blastCard.id, pool)).toBe(true);
    expect(applyUpgradeCard(state, selfBurnCard.id, pool)).toBe(true);

    // Partial #54 shield (< 40 cancel threshold -> enters overheat with lock-cut pending)
    state.cardMods.ventBarrierHp = 20;
    // Low HP so 5 self-burn triggers #37 Emergency Bulkhead (self-burn locks at 1 HP with 0 invuln ticks)
    state.hp = 4;
    // Near-max heat so 1 shot enters overheat
    const maxHeat = state.turret.spec.maxHeat;
    state.turret.heat = maxHeat - 1;
    state.turret.fireCooldown = 0;

    // Place a #41 Volatile Ashfall enemy inside BOTH #04 overheat blast radius and #41 near-turret hazard distance
    injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 40,
      hp: 60,
      maxHp: 60,
      speed: 0,
      isVolatileAshfall: true,
    });
    // Keep a distant enemy so the tide does not end immediately
    injectAsher(state, {
      x: TURRET_X - 80,
      y: 220,
      hp: 500,
      maxHp: 500,
      speed: 0,
    });

    const events = stepSim(state, { aimX: TURRET_X, aimY: 220, holdFire: true });

    const bulkheadEv = events.find((e) => e.type === 'emergency_bulkhead');
    const volatileEv = events.find((e) => e.type === 'volatile_ashfall_blast' && e.hitTurret);
    const defeatEv = events.find((e) => e.type === 'run_end' && e.outcome === 'defeat');
    const thermalCapEvents = events.filter((e) => e.type === 'thermal_shield_capacitor');

    expect(bulkheadEv, '#37 bulkhead must save self-burn at 1 HP with 0 invuln ticks').toBeDefined();
    expect(volatileEv, '#41 volatile enemy killed by overheat blast must blast the 1-HP turret').toBeDefined();
    expect(defeatEv, 'turret must enter terminal defeat from #41 death blast').toBeDefined();
    expect(state.phase).toBe('defeat');
    expect(state.hp).toBe(0);

    // R131-1 invariant: #54 partial lock-cut MUST NOT run or emit after defeat!
    expect(
      thermalCapEvents,
      'R131-1: zero thermal_shield_capacitor events after terminal defeat in triggerOverheatBlast',
    ).toHaveLength(0);
    expect(
      state.turret.heat,
      'R131-1: turret.heat must remain at maxHeat (not shaved post-defeat)',
    ).toBe(maxHeat);
    expect(
      state.turret.overheatCycleLockCutUsedSec,
      'R131-1: overheatCycleLockCutUsedSec must remain 0 after post-blast defeat',
    ).toBe(0);
    expect(
      state.turret.overheatExtraLockTicks,
      'R131-1: overheatExtraLockTicks must remain untouched at full extraLockTicks after post-blast defeat',
    ).toBe(Math.round(0.55 * TICK_RATE));
  });

  it('1B: direct low-HP turret (no self-burn) dying from #41 death blast during triggerOverheatBlast also skips #54 lock-cut, while surviving turret still applies #54 lock-cut', () => {
    const blastCard = makeSyntheticOverheatBlastCard();
    const pool: readonly AnyUpgradeCardDef[] = [...FULL_CARD_POOL, blastCard];

    // Case 1: Fatal (#41 deals 26 > 10 HP)
    const fatalState = createArenaState(13102, 'ridgebreaker', [blastCard]);
    expect(applyUpgradeCard(fatalState, 'tide-volatile-ashfall', pool)).toBe(true);
    expect(applyUpgradeCard(fatalState, 'survival-thermal-shield-capacitor', pool)).toBe(true);
    expect(applyUpgradeCard(fatalState, blastCard.id, pool)).toBe(true);
    fatalState.cardMods.ventBarrierHp = 20;
    fatalState.hp = 10;
    const maxHeat = fatalState.turret.spec.maxHeat;
    fatalState.turret.heat = maxHeat - 1;
    injectAsher(fatalState, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 40,
      hp: 60,
      maxHp: 60,
      speed: 0,
      isVolatileAshfall: true,
    });
    const fatalEvents = stepSim(fatalState, { aimX: TURRET_X, aimY: 220, holdFire: true });
    expect(fatalState.phase).toBe('defeat');
    expect(fatalState.hp).toBe(0);
    expect(fatalEvents.filter((e) => e.type === 'thermal_shield_capacitor')).toHaveLength(0);
    expect(fatalState.turret.heat).toBe(maxHeat);
    expect(fatalState.turret.overheatCycleLockCutUsedSec).toBe(0);

    // Case 2: Survival control (#41 deals 26 < 80 HP -> survives at 54 HP -> #54 partial lock-cut applies!)
    const surviveState = createArenaState(13102, 'ridgebreaker', [blastCard]);
    expect(applyUpgradeCard(surviveState, 'tide-volatile-ashfall', pool)).toBe(true);
    expect(applyUpgradeCard(surviveState, 'survival-thermal-shield-capacitor', pool)).toBe(true);
    expect(applyUpgradeCard(surviveState, blastCard.id, pool)).toBe(true);
    surviveState.cardMods.ventBarrierHp = 20;
    surviveState.hp = 80;
    surviveState.turret.heat = maxHeat - 1;
    injectAsher(surviveState, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 40,
      hp: 60,
      maxHp: 60,
      speed: 0,
      isVolatileAshfall: true,
    });
    injectAsher(surviveState, {
      x: TURRET_X - 80,
      y: 220,
      hp: 500,
      maxHp: 500,
      speed: 0,
    });
    const surviveEvents = stepSim(surviveState, { aimX: TURRET_X, aimY: 220, holdFire: true });
    expect(surviveState.phase).toBe('combat');
    expect(surviveState.hp).toBe(54);
    const capEvents = surviveEvents.filter((e) => e.type === 'thermal_shield_capacitor');
    expect(capEvents).toHaveLength(1);
    expect(capEvents[0]!.cancelledOverheat).toBe(false);
    expect(capEvents[0]!.lockCutSec).toBeGreaterThan(0);
    expect(surviveState.turret.overheatCycleLockCutUsedSec).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 2. [R131-2 · P1] #41 volatile_ashfall_blast breach + #15 Counter-Salvo heat refund
// ---------------------------------------------------------------------------

describe('Core Slice R — R131-2 [P1]: #41 volatile_ashfall_blast preserves #15 Counter-Salvo unspentHeatRefund at heat === 0', () => {
  it('2A: breach + #41 volatile blast with turret.heat === 0 and live counter-salvo target preserves 3.0 heat refund (no scratch clobber)', () => {
    const stateWithTarget = createArenaState(13121, 'ridgebreaker');
    expect(applyUpgradeCard(stateWithTarget, 'survival-reactive-counterbarrage', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(stateWithTarget, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    stateWithTarget.hp = 100;
    stateWithTarget.turret.heat = 0;

    // Breaching #41 Volatile Ashfall enemy carrying 10 turretHeatOnHit
    injectAsher(stateWithTarget, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      contactDamage: 10,
      turretHeatOnHit: 10,
      isVolatileAshfall: true,
    });
    // Live target in turret range so #15 counter-salvo FIRES (succeeds -> returns unspentHeatRefund=3.0)
    const salvoTarget = injectAsher(stateWithTarget, {
      x: TURRET_X,
      y: 420,
      hp: 500,
      maxHp: 500,
      speed: 0,
    });

    const events = stepSim(stateWithTarget, IDLE_INPUT);
    expect(salvoTarget.hp, '#15 counter-salvo must hit the live target').toBeLessThan(500);
    expect(stateWithTarget.cardMods.counterSalvoCooldownTicks).toBeGreaterThan(0);
    expect(events.some((e) => e.type === 'volatile_ashfall_blast' && e.hitTurret)).toBe(true);

    // R131-2: 10 raw breach heat minus 3.0 #15 refund === 7.0 (NOT 10.0!)
    expect(
      stateWithTarget.turret.heat,
      'R131-2: #15 counter-salvo 3-heat refund must reduce same-tick 10 heat-on-hit to 7 when #41 volatile blast also fires',
    ).toBeCloseTo(7, 5);

    const breachHit = events.find(
      (e): e is TurretHitEvent => e.type === 'turret_hit' && e.attackKind === 'breach',
    );
    expect(breachHit?.appliedHeat).toBeCloseTo(7, 5);
  });

  it('2B: barrier absorbs breach, then #41 volatile blast hits hull & triggers #15 counter-salvo at heat === 0 -> accumulates volResult.unspentHeatRefund (3.0, zero double-count)', () => {
    const state = createArenaState(13122, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    state.hp = 100;
    state.turret.heat = 0;
    // Exact barrier to absorb breach contactDamage=10 so Call 1 has hullDamaged=false;
    // Call 2 (#41 volatile blast = 26) then hits hull and triggers #15 counter-salvo!
    state.cardMods.ventBarrierHp = 10;

    injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      contactDamage: 10,
      turretHeatOnHit: 10,
      isVolatileAshfall: true,
    });
    const salvoTarget = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      hp: 500,
      maxHp: 500,
      speed: 0,
    });

    const events = stepSim(state, IDLE_INPUT);
    expect(salvoTarget.hp, '#15 counter-salvo triggered by #41 volatile blast must hit target').toBeLessThan(500);
    expect(state.hp).toBe(74); // 100 - 26 volatile blast
    expect(
      state.turret.heat,
      'R131-2: volResult 3-heat refund must apply exactly once (10 - 3 = 7, never 10 and never 4)',
    ).toBeCloseTo(7, 5);

    const breachHit = events.find(
      (e): e is TurretHitEvent => e.type === 'turret_hit' && e.attackKind === 'breach',
    );
    const volHit = events.find(
      (e): e is TurretHitEvent => e.type === 'turret_hit' && e.attackKind === undefined,
    );
    expect(breachHit?.appliedHeat, 'breach hit event carries net 7 appliedHeat').toBeCloseTo(7, 5);
    expect(volHit?.appliedHeat, 'volatile blast hit event must not inherit breach appliedHeat').toBeUndefined();
  });

  it('2C: #13 Aegis blocks #41 volatile breach completely (0 dmg, 0 breach heat, 0 bypass blast) while a second breaching enemy hits hull & triggers #15 3-heat refund offsetting a scorch-hexer spit', () => {
    const state = createArenaState(13123, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'survival-ablative-plates', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    state.cardMods.aegisReady = true;
    state.hp = 80;
    state.turret.heat = 0;

    // Enemy 1: #41 Volatile Ashfall with turretHeatOnHit=12 (breach + volatile blast fully blocked by #13 Aegis!)
    const volatileBreacher = injectAsher(state, {
      x: TURRET_X - 20,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      contactDamage: 10,
      turretHeatOnHit: 12,
      isVolatileAshfall: true,
    });
    // Enemy 2: Second #41 Volatile Ashfall breaching on the same tick after Aegis is consumed -> hits hull & triggers #15!
    injectAsher(state, {
      x: TURRET_X + 20,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      contactDamage: 10,
      turretHeatOnHit: 0,
      isVolatileAshfall: true,
    });
    // Enemy 3: Scorch-hexer spitter at mid-field applying 10 turretHeatOnHit on the same tick
    const spitter = injectAsher(state, {
      kind: 'scorch-hexer',
      x: TURRET_X + 40,
      y: 260,
      speed: 0,
      hp: 500,
      maxHp: 500,
      contactDamage: 5,
      stopRange: 600,
      rangedAttackIntervalTicks: 60,
      rangedCooldownTicks: 1,
      turretHeatOnHit: 10,
    });
    // Enemy 4: Closest live target in range so #15 counter-salvo deterministically shoots Enemy 4
    const salvoTarget = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      hp: 500,
      maxHp: 500,
      speed: 0,
    });

    const events = stepSim(state, IDLE_INPUT);
    expect(salvoTarget.hp).toBeLessThan(500);
    // Enemy 1 blocked completely by Aegis (0 dmg); Enemy 2 deals 10 contact + 26 volatile = 36; Enemy 3 spit deals 5 -> 80 - 36 - 5 = 39
    expect(state.hp).toBe(39);

    const aegisBreachEv = events.find(
      (e): e is TurretHitEvent =>
        e.type === 'turret_hit' && e.targetId === volatileBreacher.id && e.attackKind === 'breach',
    );
    const spitHitEv = events.find(
      (e): e is TurretHitEvent =>
        e.type === 'turret_hit' && e.targetId === spitter.id && e.attackKind === 'spit',
    );

    expect(aegisBreachEv?.blockedByAegis).toBe(true);
    expect(
      aegisBreachEv?.appliedHeat,
      'Aegis-blocked #41 breach must NOT leak its 12 heat',
    ).toBe(0);
    expect(
      spitHitEv?.appliedHeat,
      'Scorch-hexer 10 heat minus #15 3-heat refund === 7',
    ).toBeCloseTo(7, 5);
    expect(state.turret.heat).toBeCloseTo(7, 5);
  });
});

// ---------------------------------------------------------------------------
// 3. [R128 · P2] AshtideScene overheatUnlockBrightCooldownMs delayed-spit guard
// ---------------------------------------------------------------------------

type CrossPoolOrigin =
  | 'shatter'
  | 'collapse'
  | 'horde'
  | 'boss'
  | 'boss_flank'
  | 'boss_backwash'
  | 'boss_law'
  | 'aegis'
  | 'hitflash'
  | 'scene_fx'
  | 'expansion'
  | 'overheat'
  | 'armorDeflect'
  | 'knockback'
  | 'muzzleFlash'
  | 'chainSweep';

interface SceneSliceRProbe {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  sceneBrightOpenedThisFrame: boolean;
  sceneBrightBurstTick: number;
  externalSceneBrightLockMs: number;
  spitLockMs: number;
  externalExpansionBrightLockMs: number;
  expansionBrightCooldownMs: number;
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  muzzleFlashBrightCooldownMs: number;
  chainSweepBrightCooldownMs: number;
  bossFlankCueBrightCooldownMs: number;
  externalBossSpitBrightLockMs: number;
  coolantBackwashSweepBrightCooldownMs: number;
  bossLawSweepBrightCooldownMs: number;
  aegisDeflectedBoltBrightCooldownMs: number;
  externalAegisDeflectedBoltBrightLockMs: number;
  bossExternalAegisImpactLockMs: number;
  overheatUnlockBrightCooldownMs: number;
  externalOverheatUnlockSpitLockMs: number;
  overheatUnlockReticleMs: number;
  impactRings: Array<{ active: boolean; bright: boolean; color: number }>;
  overheatRecoveryFx: {
    clear: () => void;
    getBrightCooldownRemainingMs: () => number;
    hasActiveBrightCooldown: () => boolean;
    getSnapshot: () => { bright: boolean } | null;
  };
  armorDeflectFxPool: { clear: () => void };
  knockbackAfterimages: { clear: () => void };
  ashlingShatterPool: { reset: () => void };
  ashlingAuraCollapsePool: { reset: () => void };
  hordeSpecialFx: {
    reset: () => void;
    triggerSpitterAttack: (
      sx: number,
      sy: number,
      tx: number,
      ty: number,
      acc: AccessibilitySettings,
      variant?: 'acid' | 'scorch',
    ) => void;
  };
  hitFlashController: { reset: () => void };
  notifyCrossPoolBrightBurstOpened: (
    origin: CrossPoolOrigin,
    deferHordeBrightNotify?: boolean,
    isDelayedSpitImpact?: boolean,
    burstTick?: number,
  ) => void;
  resetAegisDeflectedBolts: (preserveCooldown?: boolean) => void;
  resetTransientWorldFxPools: (preserveCooldown?: boolean) => void;
  enterUpgradePhase: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs?: number,
    frozenDtMs?: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  events: { emit: (ev: string) => void };
}

const activeScenes: AshtideScene[] = [];

function mountScene(): SceneSliceRProbe {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneSliceRProbe;
  s.sim.phase = 'combat';
  s.sim.tide = 10;
  s.sim.tick = 700;
  s.sim.ashers = [];
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    shakeEnabled: true,
    reducedMotion: false,
  };
  return s;
}

function resetAllBrightPools(s: SceneSliceRProbe): void {
  s.ashlingShatterPool.reset();
  s.ashlingAuraCollapsePool.reset();
  s.hordeSpecialFx.reset();
  s.hitFlashController.reset();
  s.overheatRecoveryFx.clear();
  s.armorDeflectFxPool.clear();
  s.knockbackAfterimages.clear();
  s.resetAegisDeflectedBolts(false);
  s.resetTransientWorldFxPools(false);
  s.muzzleFlashBrightCooldownMs = 0;
  s.chainSweepBrightCooldownMs = 0;
  s.bossFlankCueBrightCooldownMs = 0;
  s.coolantBackwashSweepBrightCooldownMs = 0;
  s.bossLawSweepBrightCooldownMs = 0;
  s.overheatUnlockBrightCooldownMs = 0;
  s.externalOverheatUnlockSpitLockMs = 0;
  s.overheatUnlockReticleMs = 0;
  for (const ring of s.impactRings) {
    ring.active = false;
  }
}

function fireOverheatUnlock(s: SceneSliceRProbe, tick: number): {
  readonly recoveryBright: boolean;
  readonly reticleMs: number;
  readonly exitRingBright: boolean;
} {
  for (const ring of s.impactRings) {
    ring.active = false;
  }
  s.sim.tick = tick;
  s.consumeSimEvents([{ type: 'overheat', tick, entered: false }]);
  const snap = s.overheatRecoveryFx.getSnapshot();
  const exitRing = s.impactRings.find((r) => r.active && r.color === 0x7dd3fc);
  return {
    recoveryBright: snap?.bright === true,
    reticleMs: s.overheatUnlockReticleMs,
    exitRingBright: exitRing?.bright === true,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

describe('Core Slice R — R128 [P2]: overheatUnlockBrightCooldownMs delayed-spit monotonic guard & strict 340ms suppression', () => {
  it('3A: delayed spit preserves active (>0) overheatUnlockBrightCooldownMs while enforcing strict 340ms post-impact overheat unlock suppression end-to-end', () => {
    const s = mountScene();
    resetAllBrightPools(s);

    // Direct call with active >0 cooldown: delayed spit impact MUST preserve cur = 164 (NOT overwrite to 340!)
    s.overheatUnlockBrightCooldownMs = 164;
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, -1);
    expect(
      s.overheatUnlockBrightCooldownMs,
      'R128: delayed spit preserves active finite overheatUnlockBrightCooldownMs=164',
    ).toBe(164);
    expect(
      s.externalOverheatUnlockSpitLockMs,
      'R128: companion externalOverheatUnlockSpitLockMs raised to 340ms on delayed spit',
    ).toBe(340);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(340);

    // End-to-end 240ms spitter flight (15 x 16ms): spit impacts ~171ms into flight
    resetAllBrightPools(s);
    s.overheatUnlockBrightCooldownMs = 340;
    s.hordeSpecialFx.triggerSpitterAttack(270, 400, 270, DEFENSE_LINE_Y, s.accessibility, 'acid');
    for (let k = 0; k < 15; k += 1) {
      s.updateVisualEffects(16, 16, 0, 16, 16);
    }
    expect(
      s.overheatUnlockBrightCooldownMs,
      'R128: 240ms spitter flight keeps monotonic overheatUnlockBrightCooldownMs=100',
    ).toBeCloseTo(100, 4);
    expect(s.externalOverheatUnlockSpitLockMs).toBeGreaterThan(240);

    // Drain remaining 100ms -> reaches t=340ms (~169ms post-spit-impact): overheat unlock MUST stay throttled!
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.overheatUnlockBrightCooldownMs).toBe(0);
    expect(s.externalOverheatUnlockSpitLockMs).toBeGreaterThan(0);

    const throttled = fireOverheatUnlock(s, 991);
    expect(throttled.recoveryBright, 'overheatRecoveryFx stays throttled at t=340ms post-spit').toBe(false);
    expect(throttled.reticleMs, 'overheatUnlockReticleMs stays 0 when throttled post-spit').toBe(0);
    expect(throttled.exitRingBright, 'overheat exit impact ring stays non-bright at t=340ms post-spit').toBe(false);

    // Drain remaining post-impact lock -> full 340ms post-impact elapsed -> cleanly re-arms!
    const remainPostSpit = s.externalOverheatUnlockSpitLockMs;
    s.updateVisualEffects(remainPostSpit, remainPostSpit, 0, remainPostSpit, remainPostSpit);
    expect(s.externalOverheatUnlockSpitLockMs).toBe(0);
    expect(s.overheatUnlockBrightCooldownMs).toBe(0);
    const rearmed = fireOverheatUnlock(s, 992);
    expect(rearmed.recoveryBright, 'overheatRecoveryFx cleanly re-arms after full 340ms post-spit').toBe(true);
    expect(rearmed.reticleMs).toBeGreaterThan(0);
    expect(rearmed.exitRingBright).toBe(true);
    expect(
      s.externalOverheatUnlockSpitLockMs,
      'overheat origin must NOT raise externalOverheatUnlockSpitLockMs',
    ).toBe(0);
  });

  it('3B: delayed spit still raises <=0 and heals non-finite overheatUnlockBrightCooldownMs, while non-delayed burst raises <340 -> 340', () => {
    const s = mountScene();

    resetAllBrightPools(s);
    s.overheatUnlockBrightCooldownMs = 0;
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, -1);
    expect(s.overheatUnlockBrightCooldownMs, 'delayed spit raises 0 -> 340').toBe(340);
    expect(s.externalOverheatUnlockSpitLockMs).toBe(340);

    resetAllBrightPools(s);
    s.overheatUnlockBrightCooldownMs = Number.NaN;
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, -1);
    expect(s.overheatUnlockBrightCooldownMs, 'delayed spit heals NaN -> 340').toBe(340);

    resetAllBrightPools(s);
    s.overheatUnlockBrightCooldownMs = Number.NEGATIVE_INFINITY;
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, -1);
    expect(s.overheatUnlockBrightCooldownMs, 'delayed spit heals -Infinity -> 340').toBe(340);

    // Non-delayed burst still raises active 164 -> 340 without arming spit-only lock
    resetAllBrightPools(s);
    s.overheatUnlockBrightCooldownMs = 164;
    s.notifyCrossPoolBrightBurstOpened('horde', false, false, 950);
    expect(s.overheatUnlockBrightCooldownMs, 'non-delayed burst raises 164 -> 340').toBe(340);
    expect(s.externalOverheatUnlockSpitLockMs, 'non-delayed burst keeps spit lock === 0').toBe(0);
  });

  it('3C: externalOverheatUnlockSpitLockMs freezes on hitstop, survives preserveCooldown=true / enterUpgradePhase, heals NaN/Infinity fail-closed, and clears on preserveCooldown=false & shutdown', () => {
    const s = mountScene();
    resetAllBrightPools(s);

    // Delayed spit at t=176ms (primary overheatUnlockBrightCooldownMs = 164ms)
    s.overheatUnlockBrightCooldownMs = 164;
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, -1);
    expect(s.overheatUnlockBrightCooldownMs).toBe(164);
    expect(s.externalOverheatUnlockSpitLockMs).toBe(340);

    // Drain 164ms -> t=340ms: primary hits 0, companion holds 176ms
    s.updateVisualEffects(164, 164, 0, 164, 164);
    expect(s.overheatUnlockBrightCooldownMs).toBe(0);
    expect(s.externalOverheatUnlockSpitLockMs).toBeCloseTo(176, 4);

    // Hitstop freeze (effDtMs = 0) must NOT prematurely drain externalOverheatUnlockSpitLockMs
    s.updateVisualEffects(16, 0, 16, 16, 16);
    expect(s.externalOverheatUnlockSpitLockMs).toBeCloseTo(176, 4);

    // preserveCooldown = true transitions preserve companion lock
    s.resetTransientWorldFxPools(true);
    expect(s.externalOverheatUnlockSpitLockMs).toBeCloseTo(176, 4);

    s.enterUpgradePhase();
    expect(s.externalOverheatUnlockSpitLockMs).toBeCloseTo(176, 4);
    s.sim.phase = 'combat';

    // Even if overheatRecoveryFx is independently cleared, companion lock STILL gates overheat unlock fail-closed
    s.overheatRecoveryFx.clear();
    const blockedByCompanion = fireOverheatUnlock(s, 1001);
    expect(blockedByCompanion.recoveryBright).toBe(false);
    expect(blockedByCompanion.reticleMs).toBe(0);
    expect(blockedByCompanion.exitRingBright).toBe(false);

    // Drain remaining 176ms -> t=516ms -> cleanly re-arms
    s.updateVisualEffects(176, 176, 0, 176, 176);
    expect(s.externalOverheatUnlockSpitLockMs).toBe(0);
    expect(s.overheatUnlockBrightCooldownMs).toBe(0);
    const rearmed = fireOverheatUnlock(s, 1002);
    expect(rearmed.recoveryBright).toBe(true);
    expect(rearmed.reticleMs).toBeGreaterThan(0);
    expect(rearmed.exitRingBright).toBe(true);

    // Fail-closed NaN self-heal on overheat unlock gate (even when primary & controller are 0)
    resetAllBrightPools(s);
    s.externalOverheatUnlockSpitLockMs = Number.NaN;
    const nanBlocked = fireOverheatUnlock(s, 1003);
    expect(nanBlocked.recoveryBright, 'NaN companion lock blocks overheatRecoveryFx fail-closed').toBe(false);
    expect(nanBlocked.reticleMs, 'NaN companion lock keeps reticleMs === 0').toBe(0);
    expect(nanBlocked.exitRingBright, 'NaN companion lock blocks exit impact ring fail-closed').toBe(false);
    expect(s.externalOverheatUnlockSpitLockMs, 'overheat gate self-heals NaN -> 340').toBe(340);

    // Fail-closed Infinity self-heal in updateVisualEffects(0, 0, 0, 0, 0)
    s.externalOverheatUnlockSpitLockMs = Number.POSITIVE_INFINITY;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(s.externalOverheatUnlockSpitLockMs, 'updateVisualEffects self-heals Infinity -> 340').toBe(340);

    // preserveCooldown = false zeroes companion lock
    s.resetTransientWorldFxPools(false);
    expect(s.externalOverheatUnlockSpitLockMs).toBe(0);

    // shutdown zeroes companion lock
    s.externalOverheatUnlockSpitLockMs = 240;
    s.events.emit('shutdown');
    expect(s.externalOverheatUnlockSpitLockMs, 'shutdown zeroes externalOverheatUnlockSpitLockMs').toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. [R2 Blocker 1 · P1] Non-reentrant #15 triggerHitCounterSalvo via #41
// ---------------------------------------------------------------------------

describe('Core Slice R R2 — Blocker 1 [P1]: #15 triggerHitCounterSalvo re-entrancy guard against #41 applyExpansionExternalTurretDamage', () => {
  it('4A (Repro 1a): heat === 0, breacher A + near-turret volatile B + distant target C -> only 3.0 heat refunded (heat === 7, appliedHeat === 7) and C untouched (0 double-fire)', () => {
    const state = createArenaState(13201, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    state.hp = 100;
    state.turret.heat = 0;

    // Breacher A crosses defense line with 10 contactDamage + 10 turretHeatOnHit
    injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      contactDamage: 10,
      turretHeatOnHit: 10,
    });
    // Near-turret #41 Volatile Ashfall B (closest target -> killed by outer #15 counter-salvo)
    const volatileB = injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 40,
      hp: 40,
      maxHp: 40,
      speed: 0,
      isVolatileAshfall: true,
    });
    // Distant live target C (must remain untouched; must NOT be double-fired on by re-entrant #15)
    const targetC = injectAsher(state, {
      x: TURRET_X,
      y: 420,
      hp: 500,
      maxHp: 500,
      speed: 0,
    });

    const events = stepSim(state, IDLE_INPUT);

    expect(volatileB.hp, 'outer #15 salvo kills near-turret volatile B').toBeLessThanOrEqual(0);
    expect(events.some((e) => e.type === 'volatile_ashfall_blast' && e.hitTurret)).toBe(true);
    expect(state.hp, '10 breach + 26 volatile blast = 36 dmg -> 64 HP').toBe(64);
    expect(state.cardMods.counterSalvoCooldownTicks).toBeGreaterThan(0);

    // Non-reentrant invariant: ONLY 3.0 heat refunded (10 - 3 = 7, NOT 10 - 6 = 4) and 0 double-fire on C
    expect(
      state.turret.heat,
      'Repro 1a: only 3.0 heat refunded (10 - 3 = 7, never 4)',
    ).toBeCloseTo(7, 5);
    const breachHit = events.find(
      (e): e is TurretHitEvent => e.type === 'turret_hit' && e.attackKind === 'breach',
    );
    expect(breachHit?.appliedHeat, 'Repro 1a: breachHit.appliedHeat === 7').toBeCloseTo(7, 5);
    expect(targetC.hp, 'Repro 1a: distant target C must be untouched (no re-entrant double-fire)').toBe(500);
    expect(
      events.filter((e) => e.type === 'hit' && e.targetId === targetC.id),
      'Repro 1a: zero hit events on target C',
    ).toHaveLength(0);
  });

  it('4B (Repro 1b): heat === 5, breacher A + near-turret volatile B (no target C) -> only 3.0 heat refunded (not 6.0)', () => {
    const state = createArenaState(13202, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    // Freeze passive cooling so heat stays exact at 5.0 entering stepAshersAndBreaches
    state.turret.spec = { ...state.turret.spec, coolRate: 0 };
    state.hp = 100;
    state.turret.heat = 5;

    // Breacher A applies 10 heat-on-hit
    injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      contactDamage: 10,
      turretHeatOnHit: 10,
    });
    // Near-turret volatile B killed by outer #15 salvo -> blasts turret while heat is 2
    const volatileB = injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 40,
      hp: 40,
      maxHp: 40,
      speed: 0,
      isVolatileAshfall: true,
    });
    // Unengageable enemy above TOP_ENGAGE_Y keeps tide active without being a valid #15 target C
    injectAsher(state, {
      x: TURRET_X,
      y: 10,
      hp: 500,
      maxHp: 500,
      speed: 0,
    });

    const events = stepSim(state, IDLE_INPUT);

    expect(volatileB.hp).toBeLessThanOrEqual(0);
    expect(events.some((e) => e.type === 'volatile_ashfall_blast' && e.hitTurret)).toBe(true);
    // 5.0 initial - 3.0 single refund + 10.0 breach heat === 12.0 (re-entrant bug refunds 6.0 -> 9.0!)
    expect(
      state.turret.heat,
      'Repro 1b: 5 - 3 + 10 = 12 (only 3.0 refunded, never 6.0 -> 9)',
    ).toBeCloseTo(12, 5);
    const breachHit = events.find(
      (e): e is TurretHitEvent => e.type === 'turret_hit' && e.attackKind === 'breach',
    );
    expect(breachHit?.appliedHeat, 'Repro 1b: full 10 breach heat applied when 3.0 already refunded directly').toBeCloseTo(10, 5);
  });

  it('4C (Repro 1c): ricochetBounces = 2, tanky t1 + near-turret volatile volB -> t1 hit ONCE (not 3x), counterSalvoVisitedScratch not clobbered', () => {
    const state = createArenaState(13203, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'ballistics-ricochet-edge', FULL_CARD_POOL)).toBe(true);
    state.cardMods.ricochetBounces = 2;
    state.hp = 100;
    state.turret.heat = 0;

    // Breacher A triggers outer #15 counter-salvo
    injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      contactDamage: 10,
    });
    // Closest target t1 (dist 70px from turret) takes direct shot
    const t1 = injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 30,
      hp: 1000,
      maxHp: 1000,
      speed: 0,
    });
    // Near-turret volatile volB (dist 36px from t1 <= 78.2px ricochet radius, dist 50px from defenseLineY)
    // killed on ricochet hop 0 -> blasts turret -> must NOT re-enter triggerHitCounterSalvo or wipe visited scratch!
    const volB = injectAsher(state, {
      x: TURRET_X + 30,
      y: DEFENSE_LINE_Y - 50,
      hp: 20,
      maxHp: 20,
      speed: 0,
      isVolatileAshfall: true,
    });

    const events = stepSim(state, IDLE_INPUT);

    expect(volB.hp, 'ricochet hop 0 kills volatile volB').toBeLessThanOrEqual(0);
    expect(events.some((e) => e.type === 'volatile_ashfall_blast' && e.hitTurret)).toBe(true);
    const t1Hits = events.filter((e) => e.type === 'hit' && e.targetId === t1.id);
    expect(
      t1Hits,
      'Repro 1c: t1 must be hit ONCE in 1-shot counter-salvo (never 3x from re-entrant scratch clobber)',
    ).toHaveLength(1);
  });

  it('4D (Control): non-salvo normal projectile kill of near-turret volatile STILL triggers #15 cleanly', () => {
    const state = createArenaState(13204, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    // High speed single-hit slug (pierce 0) kills volB directly without touching offset targetC
    state.turret.spec = { ...state.turret.spec, projectileSpeed: 20_000, pierce: 0, coolRate: 0 };
    state.hp = 100;
    state.turret.heat = 10;

    const volB = injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 40,
      hp: 40,
      maxHp: 40,
      speed: 0,
      isVolatileAshfall: true,
    });
    const targetC = injectAsher(state, {
      x: TURRET_X + 80,
      y: 420,
      hp: 500,
      maxHp: 500,
      speed: 0,
    });

    const events = stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: true });

    expect(volB.hp, 'normal projectile kills near-turret volatile B').toBeLessThanOrEqual(0);
    expect(events.some((e) => e.type === 'volatile_ashfall_blast' && e.hitTurret)).toBe(true);
    expect(state.hp, '#41 volatile blast deals 26 dmg -> 74 HP').toBe(74);
    expect(targetC.hp, 'Control: #15 counter-salvo STILL fires at target C on non-salvo volatile kill').toBeLessThan(500);
    expect(state.cardMods.counterSalvoCooldownTicks).toBeGreaterThan(0);
    expect(
      events.filter((e) => e.type === 'hit' && e.targetId === targetC.id),
      'Control: target C takes 1 counter-salvo hit',
    ).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 5. [R2 Blocker 2 · P2] Halt stepProjectilesAndDamage after 0-HP defeat in enterTurretOverheat
// ---------------------------------------------------------------------------

describe('Core Slice R R2 — Blocker 2 [P2]: 0-HP defeat during enterTurretOverheat halts stepProjectilesAndDamage and preserves defeat event ordering', () => {
  it('5A: 10-HP turret firing straight up (projectileSpeed=20000) into overheat dies to #41 volatile blast -> farEnemy at y=650 stays alive (hp===50, kills===1, clean event ordering)', () => {
    const shortBlastCard: UpgradeCardDef = {
      ...makeSyntheticOverheatBlastCard(),
      id: 'test-slice-r-r2-short-overheat-blast',
      ruleHook: {
        ...makeSyntheticOverheatBlastCard().ruleHook,
        effects: [
          {
            kind: 'overheat_blast',
            damage: 232,
            radius: 150, // 150 * 0.75 = 112.5px -> reaches y=707.5; farEnemy at y=650 is strictly outside blast!
            knockback: 250,
            armorShred: 0.65,
            extraLockSec: 0.55,
            heatPerShotMultiplier: 1.0,
          },
        ],
      },
    };
    const pool: readonly AnyUpgradeCardDef[] = [...FULL_CARD_POOL, shortBlastCard];
    const state = createArenaState(13211, 'ridgebreaker', [shortBlastCard]);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', pool)).toBe(true);
    expect(applyUpgradeCard(state, shortBlastCard.id, pool)).toBe(true);

    state.turret.spec = { ...state.turret.spec, projectileSpeed: 20_000 };
    state.hp = 10;
    state.turret.heat = state.turret.spec.maxHeat - 1;
    state.turret.fireCooldown = 0;

    // t=1: near-turret volatile inside both overheat blast and #41 near-turret radius
    const nearVolatile = injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 40,
      hp: 50,
      maxHp: 50,
      reward: 10,
      speed: 0,
      isVolatileAshfall: true,
    });
    // t=2: farEnemy at y=650 directly in straight-up projectile sweep [493, 826], outside blast
    const farEnemy = injectAsher(state, {
      x: TURRET_X,
      y: 650,
      hp: 50,
      maxHp: 50,
      reward: 25,
      speed: 0,
    });

    const events = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });

    expect(nearVolatile.hp).toBeLessThanOrEqual(0);
    expect(state.hp).toBe(0);
    expect(state.phase).toBe('defeat');

    // Blocker 2 core assertions: stepProjectilesAndDamage MUST NOT run at 0 HP!
    expect(farEnemy.hp, 'farEnemy t=2 at y=650 must stay alive at 50 HP').toBe(50);
    expect(state.kills, 'kills must be 1 (only t=1, never t=2)').toBe(1);
    expect(state.score, 'score must equal t=1 reward*10 (100) and exclude farEnemy t=2 (250)').toBe(100);

    const lethalHitIdx = events.findIndex(
      (e) => e.type === 'turret_hit' && e.remainingHp === 0,
    );
    const volatileBlastIdx = events.findIndex(
      (e) => e.type === 'volatile_ashfall_blast' && e.hitTurret,
    );
    const overheatBlastIdx = events.findIndex((e) => e.type === 'overheat_blast');
    const defeatIdx = events.findIndex(
      (e) => e.type === 'run_end' && e.outcome === 'defeat',
    );

    expect(lethalHitIdx).toBeGreaterThanOrEqual(0);
    expect(volatileBlastIdx).toBeGreaterThan(lethalHitIdx);
    expect(overheatBlastIdx).toBeGreaterThan(volatileBlastIdx);
    expect(defeatIdx).toBeGreaterThan(overheatBlastIdx);
    expect(events.filter((e) => e.type === 'run_end')).toHaveLength(1);
    expect(state.summary?.kills).toBe(1);
    expect(state.summary?.score).toBe(100);

    const postLethalFarEvents = events
      .slice(lethalHitIdx + 1)
      .filter((e) => (e.type === 'hit' || e.type === 'kill') && e.targetId === farEnemy.id);
    expect(
      postLethalFarEvents,
      'zero hit/kill events for farEnemy t=2 after turret_hit(remainingHp=0)',
    ).toHaveLength(0);
  });

  it('5B: real #04 chassis-overheat-blast (radius=300) + farEnemy at y=550 also halts stepProjectilesAndDamage at 0 HP', () => {
    const state = createArenaState(13212, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'chassis-overheat-blast', FULL_CARD_POOL)).toBe(true);

    state.turret.spec = { ...state.turret.spec, projectileSpeed: 20_000 };
    state.hp = 10;
    state.turret.heat = state.turret.spec.maxHeat - 1;
    state.turret.fireCooldown = 0;

    injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 40,
      hp: 50,
      maxHp: 50,
      reward: 10,
      speed: 0,
      isVolatileAshfall: true,
    });
    // Outside #04 worldRadius (300 * 0.75 = 225px -> y=595) but inside 20000px/s single-tick sweep [493, 826]
    const farEnemy = injectAsher(state, {
      x: TURRET_X,
      y: 550,
      hp: 50,
      maxHp: 50,
      reward: 25,
      speed: 0,
    });

    const events = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });

    expect(state.hp).toBe(0);
    expect(state.phase).toBe('defeat');
    expect(farEnemy.hp).toBe(50);
    expect(state.kills).toBe(1);
    expect(state.score).toBe(100);
    expect(
      events.filter((e) => (e.type === 'hit' || e.type === 'kill') && e.targetId === farEnemy.id),
    ).toHaveLength(0);
    const volatileBlastIdx = events.findIndex((e) => e.type === 'volatile_ashfall_blast' && e.hitTurret);
    const overheatBlastIdx = events.findIndex((e) => e.type === 'overheat_blast');
    const defeatIdx = events.findIndex((e) => e.type === 'run_end' && e.outcome === 'defeat');
    expect(defeatIdx).toBeGreaterThan(overheatBlastIdx);
    expect(overheatBlastIdx).toBeGreaterThan(volatileBlastIdx);
  });
});
