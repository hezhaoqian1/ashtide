import { describe, expect, it, vi } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  TURRET_X,
  applyUpgradeCard,
  createSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type AnyUpgradeCardDef,
  type Asher,
  type SimState,
  type TideConfig,
  type TideProvider,
  type TurretHitEvent,
  type VolatileAshfallBlastEvent,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Headless Phaser Scene Harness (Zero DOM / Zero Network)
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
    public removeAllListeners(): this {
      this.map.clear();
      return this;
    }
  }

  class DummyGraphics {
    public depth = 0;
    public visible = true;
    public alpha = 1;
    public clear(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillCircle(): this { return this; }
    public fillTriangle(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public fillPath(): this { return this; }
    public strokePath(): this { return this; }
    public destroy(): void {}
  }

  class DummyText {
    public text = '';
    public visible = true;
    public alpha = 1;
    public style = { color: '#ffffff', setColor: () => {} };
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public setPosition(): this { return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setStyle(): this { return this; }
    public setFontSize(): this { return this; }
    public setWordWrapWidth(): this { return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setScrollFactor(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public events = new Emitter();
    public scale = Object.assign(new Emitter(), { width: 540, height: 960, refresh: () => {} });
    public time = { now: 0 };
    public cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        width: 540,
        height: 960,
        setScroll: () => {},
        setBackgroundColor: () => {},
      },
    };
    public input = Object.assign(new Emitter(), {
      activePointer: { x: 270, y: 400, isDown: false },
      keyboard: Object.assign(new Emitter(), {
        addKey: () => ({ isDown: false, reset: () => {} }),
        on: () => {},
        off: () => {},
        resetKeys: () => {},
      }),
      mouse: { disableContextMenu: () => {} },
    });
    public game = {
      events: new Emitter(),
      canvas: null,
      renderer: { type: 2 },
    };
    public add = {
      graphics: () => new DummyGraphics(),
      text: () => new DummyText(),
      container: () => ({
        add: () => {},
        setDepth: () => {},
        setVisible: () => {},
        setPosition: () => {},
        destroy: () => {},
      }),
      rectangle: () => ({
        setOrigin: () => ({ setDepth: () => ({ setVisible: () => ({ setAlpha: () => ({}) }) }) }),
        setDepth: () => {},
        setVisible: () => {},
        setFillStyle: () => {},
        setStrokeStyle: () => {},
        setInteractive: () => ({ on: () => {} }),
        destroy: () => {},
      }),
    };
    constructor(_cfg?: unknown) {}
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    AUTO: 0,
    CANVAS: 1,
    WEBGL: 2,
    Scale: { FIT: 3, CENTER_BOTH: 1 },
    Input: { Keyboard: { KeyCodes: { SPACE: 32, SHIFT: 16, ESC: 27, R: 82, H: 72, M: 77, Q: 81, E: 69, W: 87, S: 83, ONE: 49, TWO: 50, THREE: 51, FOUR: 52 } } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

const FULL_CARD_POOL: readonly AnyUpgradeCardDef[] = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

function makeEmptyTideProvider(): TideProvider {
  return (tide: number): TideConfig => ({
    tide,
    name: `Slice S Arena ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [],
  });
}

const IDLE_INPUT = { aimX: TURRET_X, aimY: 220, holdFire: false } as const;

function createArenaState(seed: number, turretId: keyof typeof TURRET_BY_ID = 'ridgebreaker'): SimState {
  const state = createSimState(seed, {
    ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!),
    tideProvider: makeEmptyTideProvider(),
    upgradeCards: FULL_CARD_POOL,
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

// ---------------------------------------------------------------------------
// 1. [R59-CORE-1 · P1] #41 tide-volatile-ashfall breach vs #13 survival-ablative-plates Aegis
// ---------------------------------------------------------------------------

describe('Core Slice S — R59-CORE-1 / R79-4 [P1]: #41 volatile_ashfall breach honors #13 Aegis single-hit block (blocks contact+heat, separate blast still lands)', () => {
  it('1A: #13 Aegis ready blocks contact breach + breach heat (0 contact dmg, 0 heat) while separate #41 volatile breach blast still lands (scaled by #20 incomingMult)', () => {
    const state = createArenaState(5901, 'ashrain');
    expect(applyUpgradeCard(state, 'survival-ablative-plates', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-glass-bounty', FULL_CARD_POOL)).toBe(true);
    state.cardMods.aegisReady = true;
    state.hp = 100;
    state.turret.heat = 0;

    const breacher = injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      contactDamage: 10,
      turretHeatOnHit: 12,
      isVolatileAshfall: true,
    });
    // Distant anchor so tide remains in combat
    injectAsher(state, { x: TURRET_X - 90, y: 220, hp: 500, maxHp: 500, speed: 0 });

    const events = stepSim(state, IDLE_INPUT);

    const hitEvents = events.filter((e): e is TurretHitEvent => e.type === 'turret_hit');
    const blastEvents = events.filter(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret,
    );

    // R79-4: #13 Aegis blocks contact breach (10 * 1.25 = 12.5) + 12 breach heat, while separate volatile blast (26 * 1.25 = 32.5) still lands!
    expect(state.hp, '#13 Aegis blocks contact breach while 32.5 volatile breach blast lands').toBeCloseTo(67.5, 2);
    expect(state.cardMods.aegisReady, 'Aegis must be consumed by the blocked contact breach').toBe(false);
    expect(state.turret.heat, 'Aegis-blocked contact breach must apply 0 heat').toBe(0);
    expect(hitEvents, 'emits Aegis-blocked contact breach hit + separate volatile blast hit').toHaveLength(2);
    const breachEv = hitEvents.find((e) => e.attackKind === 'breach')!;
    const volHitEv = hitEvents.find((e) => e.attackKind === undefined)!;
    expect(breachEv.targetId).toBe(breacher.id);
    expect(breachEv.blockedByAegis).toBe(true);
    expect(breachEv.damage).toBe(0);
    expect(breachEv.appliedHeat).toBe(0);
    expect(volHitEv.blockedByAegis).not.toBe(true);
    expect(volHitEv.damage).toBeCloseTo(32.5, 2);
    expect(blastEvents, 'emits hitTurret=true volatile_ashfall_blast for separate volatile blast').toHaveLength(1);
    expect(blastEvents[0]!.damage).toBeCloseTo(32.5, 2);
  });

  it('1B: two #41 volatile ashers breaching on the same tick with #13 Aegis ready -> first has contact blocked (volatile 26 lands), second hits normally (10 + 26)', () => {
    const state = createArenaState(5902, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'survival-ablative-plates', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    state.cardMods.aegisReady = true;
    state.hp = 100;
    state.turret.heat = 0;

    const first = injectAsher(state, {
      x: TURRET_X - 20,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      contactDamage: 10,
      turretHeatOnHit: 8,
      isVolatileAshfall: true,
    });
    const second = injectAsher(state, {
      x: TURRET_X + 20,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      contactDamage: 10,
      turretHeatOnHit: 6,
      isVolatileAshfall: true,
    });
    injectAsher(state, { x: TURRET_X, y: 220, hp: 500, maxHp: 500, speed: 0 });

    const events = stepSim(state, IDLE_INPUT);

    // R79-4: First volatile breacher has contact (10, 8 heat) blocked by #13 while volatile blast (26) lands;
    // Second volatile breacher deals 10 contact + 26 volatile = 36 dmg, 6 heat -> 100 - 26 - 36 = 38!
    expect(state.hp).toBe(38);
    expect(state.turret.heat).toBeCloseTo(6, 5);
    const firstHits = events.filter((e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === first.id);
    const secondHits = events.filter((e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === second.id);
    const blasts = events.filter(
      (e): e is VolatileAshfallBlastEvent => e.type === 'volatile_ashfall_blast' && e.hitTurret,
    );
    expect(firstHits).toHaveLength(2);
    expect(firstHits[0]!.blockedByAegis).toBe(true);
    expect(firstHits[1]!.damage).toBe(26);
    expect(secondHits).toHaveLength(2);
    expect(blasts).toHaveLength(2);
    expect(blasts[0]!.targetId).toBe(first.id);
    expect(blasts[0]!.damage).toBe(26);
    expect(blasts[1]!.targetId).toBe(second.id);
    expect(blasts[1]!.damage).toBe(26);
  });

  it('1C: control — when #13 Aegis is on cooldown, #41 volatile breacher still settles contact + 26 volatile blast normally', () => {
    const state = createArenaState(5903, 'ridgebreaker');
    expect(applyUpgradeCard(state, 'survival-ablative-plates', FULL_CARD_POOL)).toBe(true);
    expect(applyUpgradeCard(state, 'tide-volatile-ashfall', FULL_CARD_POOL)).toBe(true);
    state.cardMods.aegisReady = false;
    state.cardMods.aegisCooldownTicks = 600;
    state.hp = 100;

    injectAsher(state, {
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 1,
      speed: 200,
      contactDamage: 10,
      isVolatileAshfall: true,
    });
    injectAsher(state, { x: TURRET_X, y: 220, hp: 500, maxHp: 500, speed: 0 });

    const events = stepSim(state, IDLE_INPUT);
    expect(state.hp).toBe(64); // 100 - 10 - 26
    expect(events.filter((e) => e.type === 'volatile_ashfall_blast' && e.hitTurret)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 2. [R131Play-1 · P2] Throttled overheat unlock preserves monotonic overheatUnlockBrightCooldownMs
//    under active delayed-spit externalOverheatUnlockSpitLockMs (T20 final strobe -> 0)
// ---------------------------------------------------------------------------

describe('Core Slice S — R131Play-1 [P2]: throttled overheat unlock preserves monotonic overheatUnlockBrightCooldownMs under delayed spit lock', () => {
  it('2A: delayed spit sets externalOverheatUnlockSpitLockMs=340 & recoveryCd=340 while overheatUnlockBrightCooldownMs=130 -> throttled overheat unlock keeps overheatUnlockBrightCooldownMs=130 (no synthetic upward jump) while staying fully throttled', () => {
    const scene = new AshtideScene() as unknown as Record<string, unknown>;
    const sim = createArenaState(13101, 'ridgebreaker');
    scene.sim = sim;
    scene.overheatUnlockBrightCooldownMs = 130;
    scene.externalOverheatUnlockSpitLockMs = 0;

    // 1. Delayed spit impact arms externalOverheatUnlockSpitLockMs=340 and overheatRecoveryFx=340
    //    without raising active overheatUnlockBrightCooldownMs (130)
    (scene.notifyCrossPoolBrightBurstOpened as (origin: string, skipSpit: boolean, isDelayedSpit: boolean, tick: number) => void)(
      'horde',
      false,
      true,
      100,
    );
    expect(scene.overheatUnlockBrightCooldownMs).toBe(130);
    expect(scene.externalOverheatUnlockSpitLockMs).toBe(340);

    // 2. Throttled overheat(entered: false) fires while externalOverheatUnlockSpitLockMs=340
    (scene.consumeSimEvents as (events: unknown[]) => void)([
      { type: 'overheat', tick: 101, entered: false },
    ]);

    expect(
      scene.overheatUnlockBrightCooldownMs,
      'R131Play-1: throttled overheat unlock must NOT jump overheatUnlockBrightCooldownMs from 130 -> 340',
    ).toBe(130);
    expect(scene.externalOverheatUnlockSpitLockMs).toBe(340);
    expect(scene.overheatUnlockReticleMs).toBe(0);
    const recFx = scene.overheatRecoveryFx as { getBrightCooldownRemainingMs: () => number; hasActiveBrightCooldown: () => boolean };
    expect(recFx.hasActiveBrightCooldown()).toBe(true);
    expect(recFx.getBrightCooldownRemainingMs()).toBe(340);
  });

  it('2B: when overheatUnlockBrightCooldownMs drained to 0 but externalOverheatUnlockSpitLockMs=200 still locks unlock, throttled unlock keeps overheatUnlockBrightCooldownMs=0 (while reverse-sync still copies 200 when externalOverheatUnlockSpitLockMs===0)', () => {
    const scene = new AshtideScene() as unknown as Record<string, unknown>;
    const sim = createArenaState(13102, 'ridgebreaker');
    scene.sim = sim;
    scene.overheatUnlockBrightCooldownMs = 0;
    scene.externalOverheatUnlockSpitLockMs = 200;
    const recFx = scene.overheatRecoveryFx as {
      notifyExternalBrightBurst: (ms: number) => void;
      getBrightCooldownRemainingMs: () => number;
      reset: (full?: boolean) => void;
    };
    recFx.notifyExternalBrightBurst(200);

    (scene.consumeSimEvents as (events: unknown[]) => void)([
      { type: 'overheat', tick: 102, entered: false },
    ]);
    expect(scene.overheatUnlockBrightCooldownMs, 'must stay 0 under externalOverheatUnlockSpitLockMs=200').toBe(0);
    expect(scene.externalOverheatUnlockSpitLockMs).toBe(200);
    expect(scene.overheatUnlockReticleMs).toBe(0);
    expect(recFx.getBrightCooldownRemainingMs()).toBe(200);

    // Control (m5-3 4B parity): when externalOverheatUnlockSpitLockMs === 0 and recoveryCd === 200,
    // reverse-sync still propagates 200 into overheatUnlockBrightCooldownMs
    scene.externalOverheatUnlockSpitLockMs = 0;
    scene.overheatUnlockBrightCooldownMs = 0;
    recFx.reset(true);
    recFx.notifyExternalBrightBurst(200);
    (scene.consumeSimEvents as (events: unknown[]) => void)([
      { type: 'overheat', tick: 103, entered: false },
    ]);
    expect(scene.overheatUnlockBrightCooldownMs, 'm5-3 4B reverse-sync preserved when external spit lock is 0').toBe(200);
  });
});
