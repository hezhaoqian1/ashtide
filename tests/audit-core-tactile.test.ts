import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CARD_BY_ID, UPGRADE_CARDS } from '../src/data/cards.ts';
import { EXPANSION_UPGRADE_CARDS } from '../src/data/cardsExpansion.ts';
import { ASHLING_BY_ID } from '../src/data/enemies.ts';
import { EXPANSION_ASHLING_BY_ID } from '../src/data/ashlingsExpansion.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { FIELD_TUNING_BY_ID } from '../src/data/tunings.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { CardEffect, FieldTuningEffect, UpgradeCardDef } from '../src/data/types.ts';
import { SHAKE_IMPULSE_PRESETS } from '../src/game/cameraShake.ts';
import { TOUCH_COOL_PAD_RECT } from '../src/game/touchControls.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import type { HitFlashController } from '../src/render/hitFlash.ts';
import * as cardsExpansion from '../src/sim/cardsExpansion.ts';
import {
  ALL_IMPLEMENTED_UPGRADE_CARDS,
  ARMOR_MITIGATION_SCALE,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  ROAD_TO_WORLD_SCALE,
  SCORCH_HEXER_TELEGRAPH_TICKS,
  TICK_RATE,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
  applyFieldTuning,
  applyUpgradeCard,
  beginTide,
  createSimState,
  fastForwardSimToTide,
  hashSimState,
  makeAsherSpecFromDef,
  makeTidebringerSpec,
  normalizeHp,
  rollUpgradeChoices,
  stepSim,
  stepTideSpawner,
  turretDefToCreateSimOptions,
  type Asher,
  type AsherSpec,
  type HitEvent,
  type KillEvent,
  type OverheatBlastEvent,
  type SimAshlingDef,
  type SimEvent,
  type SimInput,
  type SimState,
  type TideConfig,
  type TurretHitEvent,
} from '../src/sim/index.ts';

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
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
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
    public currentFillColor = 0;
    public currentFillAlpha = 1;
    public recordTriangles = false;
    public readonly triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }> = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.triangles.length = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.currentFillColor = color;
      this.currentFillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(
      x0 = 0,
      y0 = 0,
      x1 = 0,
      y1 = 0,
      x2 = 0,
      y2 = 0,
    ): this {
      if (this.recordTriangles) {
        this.triangles.push({
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
          color: this.currentFillColor,
          alpha: this.currentFillAlpha,
        });
      }
      return this;
    }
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
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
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
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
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
            k = new StubKey();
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

vi.mock('../src/sim/cardsExpansion.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/sim/cardsExpansion.ts')>();
  return { ...actual };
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

import { AshtideScene, lerpColorMonotonic } from '../src/game/AshtideScene.ts';

function getCardEffect<K extends CardEffect['kind']>(
  cardId: string,
  kind: K,
): Extract<CardEffect, { readonly kind: K }> {
  const card = CARD_BY_ID[cardId];
  if (!card) {
    throw new Error(`Missing card ${cardId}`);
  }
  const found = card.ruleHook.effects.find(
    (e): e is Extract<CardEffect, { readonly kind: K }> => e.kind === kind,
  );
  if (!found) {
    throw new Error(`Missing effect ${kind} on card ${cardId}`);
  }
  return found;
}

function getFieldTuningEffect<K extends FieldTuningEffect['kind']>(
  tuningId: string,
  kind: K,
): Extract<FieldTuningEffect, { readonly kind: K }> {
  const tuning = FIELD_TUNING_BY_ID[tuningId];
  if (!tuning) {
    throw new Error(`Missing field tuning ${tuningId}`);
  }
  if (tuning.effect.kind !== kind) {
    throw new Error(
      `Expected field tuning ${tuningId} effect ${kind}, got ${tuning.effect.kind}`,
    );
  }
  return tuning.effect as Extract<FieldTuningEffect, { readonly kind: K }>;
}

function makeStaticTideProvider(
  spec: AsherSpec,
  options: {
    readonly count?: number;
    readonly laneX?: readonly number[] | null;
    readonly startDelayTicks?: number;
    readonly spawnIntervalTicks?: number;
    readonly intermissionTicks?: number;
  } = {},
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `TactileAudit 第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: options.intermissionTicks ?? 60,
    groups: [
      {
        spec,
        count: options.count ?? 1,
        spawnIntervalTicks: options.spawnIntervalTicks ?? 1,
        startDelayTicks: options.startDelayTicks ?? 0,
        ...(options.laneX !== null ? { laneX: options.laneX ?? [TURRET_X] } : {}),
      },
    ],
  });
}

function makeTestAsher(overrides: Partial<Asher> & { readonly id: number }): Asher {
  return {
    kind: 'ash-dragger',
    name: '痂灰蠕者',
    archetype: 'crawler',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 300,
    maxHp: 300,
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

function isNormalized2dp(value: number): boolean {
  return Number.isFinite(value) && value === Math.round(value * 100) / 100 && !Object.is(value, -0);
}

describe('Core Tactile & Card-Rule Parity Audit Batch', () => {
  describe('1. #16 紧急泄压罩 (manual_vent_barrier) cap parity, per-tide grant limit, persistence & intermission vent', () => {
    it('keeps ventBarrierMax pick-order independent via Math.max (never double-stacks 96+96=192)', () => {
      const canonical = CARD_BY_ID['survival-emergency-purge-shield']!;
      const canonicalEff = getCardEffect('survival-emergency-purge-shield', 'manual_vent_barrier');

      const cardA: UpgradeCardDef = {
        ...canonical,
        id: 'synth-vent-cap-a',
        ruleHook: {
          ...canonical.ruleHook,
          effects: [{ ...canonicalEff, maxBarrier: 96, barrierGrant: 20 }],
        },
        draftPolicy: { ...canonical.draftPolicy, exclusiveGroup: undefined },
      };
      const cardB: UpgradeCardDef = {
        ...canonical,
        id: 'synth-vent-cap-b',
        ruleHook: {
          ...canonical.ruleHook,
          effects: [{ ...canonicalEff, maxBarrier: 60, barrierGrant: 15 }],
        },
        draftPolicy: { ...canonical.draftPolicy, exclusiveGroup: undefined },
      };
      const cardC: UpgradeCardDef = {
        ...canonical,
        id: 'synth-vent-cap-c',
        ruleHook: {
          ...canonical.ruleHook,
          effects: [{ ...canonicalEff, maxBarrier: 96, barrierGrant: 20 }],
        },
        draftPolicy: { ...canonical.draftPolicy, exclusiveGroup: undefined },
      };

      const orderAB = createSimState(5101, {
        enableUpgrades: false,
        upgradeCards: [cardA, cardB],
      });
      expect(applyUpgradeCard(orderAB, 'synth-vent-cap-a')).toBe(true);
      expect(applyUpgradeCard(orderAB, 'synth-vent-cap-b')).toBe(true);

      const orderBA = createSimState(5101, {
        enableUpgrades: false,
        upgradeCards: [cardA, cardB],
      });
      expect(applyUpgradeCard(orderBA, 'synth-vent-cap-b')).toBe(true);
      expect(applyUpgradeCard(orderBA, 'synth-vent-cap-a')).toBe(true);

      expect(orderAB.cardMods.ventBarrierMax).toBe(96);
      expect(orderBA.cardMods.ventBarrierMax).toBe(96);

      // Two identical 96-cap barrier cards must still cap at 96 (never double-stack to 192)
      const twinCap = createSimState(5102, {
        enableUpgrades: false,
        upgradeCards: [cardA, cardC],
      });
      expect(applyUpgradeCard(twinCap, 'synth-vent-cap-a')).toBe(true);
      expect(applyUpgradeCard(twinCap, 'synth-vent-cap-c')).toBe(true);
      expect(twinCap.cardMods.ventBarrierMax).toBe(96);
    });

    it('enforces maxGrantsPerTide (1/tide), persists ventBarrierHp across tides (clamped to maxBarrier), resets quota each tide, and wipes on overheat', () => {
      const eff = getCardEffect('survival-emergency-purge-shield', 'manual_vent_barrier');
      expect(eff.maxGrantsPerTide).toBe(1);
      expect(eff.maxBarrier).toBeGreaterThan(0);
      expect(eff.barrierGrant).toBeGreaterThan(0);
      const ventCoolTicks = Math.max(20, Math.ceil(eff.minPeakHeat + 5 - eff.coolTargetHeat) + 2);
      const expectedTide1Barrier = Math.min(eff.maxBarrier, eff.barrierGrant);
      const expectedTide2Barrier = Math.min(
        eff.maxBarrier,
        Number((expectedTide1Barrier + eff.barrierGrant).toFixed(2)),
      );

      const state = createSimState(5103, {
        maxHp: 100,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          heatPerShot: 25,
          coolRate: 60, // 1 heat/tick
          overheatCoolRate: 0,
          fireRate: 60,
          maxHeat: 100,
          critChance: 0,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, laneX: [105] },
        ),
      });
      expect(applyUpgradeCard(state, 'survival-emergency-purge-shield')).toBe(true);

      // Tide 1 Grant #1: heat peaks >= minPeakHeat, then manual vent cools <= coolTargetHeat -> +barrierGrant
      state.turret.heat = eff.minPeakHeat - 20;
      state.turret.fireCooldown = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(state.cardMods.ventBarrierArmed).toBe(true);
      for (let t = 0; t < ventCoolTicks; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(state.cardMods.ventBarrierHp).toBe(expectedTide1Barrier);
      expect(state.cardMods.ventBarrierArmed).toBe(false);

      // Tide 1 Grant #2 attempt: MUST be blocked by maxGrantsPerTide = 1!
      state.turret.heat = eff.minPeakHeat - 20;
      state.turret.fireCooldown = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(state.cardMods.ventBarrierArmed).toBe(false);
      for (let t = 0; t < ventCoolTicks; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(state.cardMods.ventBarrierHp).toBe(expectedTide1Barrier);

      // Tide 2 transition: ventBarrierHp PERSISTS across tides, armed resets, per-tide quota resets!
      beginTide(state, 2, []);
      expect(state.cardMods.ventBarrierHp).toBe(expectedTide1Barrier);
      expect(state.cardMods.ventBarrierArmed).toBe(false);

      // Tide 2 Grant #1: stacks barrierGrant + barrierGrant (clamped strictly to maxBarrier)
      state.turret.heat = eff.minPeakHeat - 20;
      state.turret.fireCooldown = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(state.cardMods.ventBarrierArmed).toBe(true);
      for (let t = 0; t < ventCoolTicks; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(state.cardMods.ventBarrierHp).toBe(expectedTide2Barrier);

      // If 2 grants have not yet reached maxBarrier under live SSOT, advance tides until maxBarrier cap is exercised
      let expectedBarrier = expectedTide2Barrier;
      let nextTide = 3;
      while (expectedBarrier < eff.maxBarrier) {
        beginTide(state, nextTide, []);
        expect(state.cardMods.ventBarrierHp).toBe(expectedBarrier);
        state.turret.heat = eff.minPeakHeat - 20;
        state.turret.fireCooldown = 0;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
        expect(state.cardMods.ventBarrierArmed).toBe(true);
        for (let t = 0; t < ventCoolTicks; t += 1) {
          stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        }
        expectedBarrier = Math.min(
          eff.maxBarrier,
          Number((expectedBarrier + eff.barrierGrant).toFixed(2)),
        );
        expect(state.cardMods.ventBarrierHp).toBe(expectedBarrier);
        nextTide += 1;
      }
      expect(state.cardMods.ventBarrierHp).toBe(eff.maxBarrier);

      // Overheat STILL wipes accumulated barrier to 0 and inflicts self-burn
      state.turret.heat = 90;
      state.turret.fireCooldown = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(state.turret.overheated).toBe(true);
      expect(state.cardMods.ventBarrierHp).toBe(0);
      expect(state.hp).toBe(Number((100 - eff.overheatSelfDamage).toFixed(2)));
    });

    it('awards armed manual_vent_barrier during intermission cooldown and on post-clear upgrade cool-down', () => {
      const eff = getCardEffect('survival-emergency-purge-shield', 'manual_vent_barrier');

      // Case A: enableUpgrades: false, tide clears into intermission while armed -> cools <= 48% during intermission -> grants & persists into Tide 2!
      const intermissionState = createSimState(5104, {
        totalTides: 2,
        maxHp: 100,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 200,
          spreadRad: 0,
          projectileSpeed: 2400,
          heatPerShot: 25,
          coolRate: 30,
          maxHeat: 100,
          critChance: 0,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
          { count: 1, laneX: [TURRET_X], intermissionTicks: 90 },
        ),
      });
      expect(applyUpgradeCard(intermissionState, 'survival-emergency-purge-shield')).toBe(true);

      // Spawn the lone enemy and move into corridor
      stepSim(intermissionState, { aimX: TURRET_X, aimY: 400, holdFire: false });
      intermissionState.ashers[0]!.y = 400;

      // Fire killing shot from heat = 45 -> peaks at 70% (>= 55%, armed!) and kills enemy on same/next tick -> enters intermission
      intermissionState.turret.heat = 45;
      intermissionState.turret.fireCooldown = 0;
      let sawIntermissionGrant = false;
      for (let t = 0; t < 150 && intermissionState.tide === 1; t += 1) {
        stepSim(intermissionState, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
        if (
          intermissionState.phase === 'intermission' &&
          intermissionState.cardMods.ventBarrierHp === eff.barrierGrant
        ) {
          sawIntermissionGrant = true;
        }
      }
      expect(sawIntermissionGrant).toBe(true);
      expect(intermissionState.tide).toBe(2);
      expect(intermissionState.cardMods.ventBarrierHp).toBe(eff.barrierGrant); // persisted into Tide 2!

      // Case B: enableUpgrades: true, high heat (88%) doesn't finish cooling during short POST_CLEAR_PAUSE_TICKS before upgrade modal ->
      // picking an upgrade cools barrel to 0 and awards the armed Tide 1 barrier into Tide 2!
      const draftState = createSimState(5105, {
        totalTides: 2,
        maxHp: 100,
        enableUpgrades: true,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 200,
          spreadRad: 0,
          projectileSpeed: 2400,
          heatPerShot: 10,
          coolRate: 15,
          maxHeat: 100,
          critChance: 0,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
          { count: 1, laneX: [TURRET_X], intermissionTicks: 36 },
        ),
      });
      expect(applyUpgradeCard(draftState, 'survival-emergency-purge-shield')).toBe(true);

      stepSim(draftState, { aimX: TURRET_X, aimY: 400, holdFire: false });
      draftState.ashers[0]!.y = 400;
      draftState.turret.heat = 78; // 78 + 10 = 88% (armed, still > 48% after 36 ticks of 15*1.6=24/s -> 88 - 14.4 = 73.6%)
      draftState.turret.fireCooldown = 0;
      for (let t = 0; t < 100 && draftState.phase !== 'upgrade'; t += 1) {
        stepSim(draftState, { aimX: TURRET_X, aimY: 400, holdFire: t === 0 });
      }
      expect(draftState.phase).toBe('upgrade');
      expect(draftState.cardMods.ventBarrierArmed).toBe(true);
      expect(draftState.cardMods.ventBarrierHp).toBe(0);

      // Pick choice 0 -> barrel resets to 0 heat, awarding Tide 1's armed barrier and carrying it into Tide 2!
      stepSim(draftState, { aimX: TURRET_X, aimY: 400, holdFire: false, selectedCardIndex: 0 });
      expect(draftState.phase).toBe('combat');
      expect(draftState.tide).toBe(2);
      expect(draftState.cardMods.ventBarrierHp).toBe(eff.barrierGrant);
      expect(draftState.cardMods.ventBarrierArmed).toBe(false);
    });
  });

  describe('2. dev-sys@fb4dcdc CardEffect parity (maxRepairPerTide + counterCooldownSec/counterDamageMultiplier)', () => {
    it('enforces hold_fire_field_repair maxRepairPerTide (18 HP/tide) across multiple hold streaks and resets quota on next tide', () => {
      const eff = getCardEffect('survival-recoil-bulwark', 'hold_fire_field_repair');
      expect(eff.maxRepairPerTide).toBe(18);
      const delayTicks = Math.round(eff.holdDelaySec * TICK_RATE);

      const state = createSimState(5201, {
        totalTides: 2,
        maxHp: 100,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 10,
          critChance: 0,
          heatPerShot: 5,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 1, laneX: [TURRET_X] },
        ),
      });
      expect(applyUpgradeCard(state, 'survival-recoil-bulwark')).toBe(true);

      // Spawn engageable enemy, fire 1 off-lane shot to satisfy engaged guard, and drop turret HP to 40
      stepSim(state, { aimX: 105, aimY: 400, holdFire: true });
      state.ashers[0]!.y = 400;
      state.hp = 40;
      state.cardMods.fieldRepairHoldTicks = 0;

      // Hold fire for delay + 5 full seconds (uncapped would be 34 HP -> 74); MUST cap at 40 + 18 = 58!
      for (let t = 0; t < delayTicks + TICK_RATE * 5; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(state.hp).toBe(40 + eff.maxRepairPerTide!); // exact 58!

      // Firing a shot resets hold streak, then holding another 4s in the SAME tide MUST still heal 0!
      stepSim(state, { aimX: 105, aimY: 400, holdFire: true });
      for (let t = 0; t < delayTicks + TICK_RATE * 4; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(state.hp).toBe(58);

      // Tide 2 transition resets per-tide repair quota -> 1.0s heals exact 6.8 HP, and total Tide 2 caps at +18 HP (76)
      state.ashers.length = 0;
      beginTide(
        state,
        2,
        [],
        makeStaticTideProvider({ ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 }, { count: 1, laneX: [TURRET_X] }),
      );
      stepSim(state, { aimX: 105, aimY: 400, holdFire: true });
      state.ashers[0]!.y = 400;
      state.cardMods.fieldRepairHoldTicks = 0;
      state.turret.fireCooldown = 0;

      for (let t = 0; t < delayTicks + TICK_RATE; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(state.hp).toBe(64.8); // 58 + 6.8 exact!

      for (let t = 0; t < TICK_RATE * 4; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(state.hp).toBe(58 + eff.maxRepairPerTide!); // exact 76!
    });

    it('enforces canonical survival-reactive-counterbarrage counterCooldownSec (0.70s = 42 ticks) and counterDamageMultiplier (0.68x)', () => {
      const eff = getCardEffect('survival-reactive-counterbarrage', 'hit_triggered_counter_salvo');
      const expectedCdTicks = Math.round((eff.counterCooldownSec ?? 0) * TICK_RATE);
      expect(expectedCdTicks).toBe(42);
      expect(eff.counterDamageMultiplier).toBe(0.68);

      const state = createSimState(5202, {
        maxHp: 300,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 100,
          critChance: 0,
          coolRate: 0,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);

      const spitter = makeTestAsher({
        id: 5201,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 260,
        stopRange: 260,
        rangedAttackIntervalTicks: 10,
        rangedCooldownTicks: 1,
        contactDamage: 5,
        hp: 1000,
        maxHp: 1000,
      });
      state.ashers.push(spitter);

      // Tick 1: triggers counter-salvo for exact 68 dmg and starts 42-tick cooldown
      const evs1 = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const hits1 = evs1.filter((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true);
      expect(hits1.length).toBe(1);
      expect(hits1[0]!.damage).toBeCloseTo(68, 4);
      expect(state.cardMods.counterSalvoCooldownTicks).toBe(expectedCdTicks);

      // Ticks 2..42 (41 ticks): hits on ticks 11, 21, 31, 41 MUST NOT trigger counter-salvo!
      let midCounterHits = 0;
      for (let t = 0; t < expectedCdTicks - 1; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        midCounterHits += evs.filter((e) => e.type === 'hit' && e.isCounterSalvo === true).length;
      }
      expect(midCounterHits).toBe(0);
      expect(spitter.hp).toBeCloseTo(1000 - 68, 4);

      // Tick 43 (exact 42nd tick after Hit 1): cooldown hits 0 -> next spit triggers counter-salvo again!
      spitter.rangedCooldownTicks = 1;
      const evs2 = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const hits2 = evs2.filter((e): e is HitEvent => e.type === 'hit' && e.isCounterSalvo === true);
      expect(hits2.length).toBe(1);
      expect(spitter.hp).toBeCloseTo(1000 - 136, 4);
    });
  });

  describe('3. #17 破甲熔炉 (armor_break_salvage_surge) pulse radius includes other.radius', () => {
    it('strips shield on large elites (slag-aegis r=20) and Tidebringers (r=44..51) whose visible body overlaps pulseRadius, while excluding targets outside pulseRadius + other.radius', () => {
      const eff = getCardEffect('tide-armor-salvage-bounty', 'armor_break_salvage_surge');
      const pulseWorldR = eff.pulseRadius * ROAD_TO_WORLD_SCALE; // 160 * 0.75 = 120px

      const state = createSimState(5301, {
        maxHp: 100,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 80,
          critChance: 0,
          projectileSpeed: 2400,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
          { count: 0 },
        ),
      });
      state.tide = 4; // upcoming 5 >= minTide 5
      expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty')).toBe(true);

      const aegisSpec = makeAsherSpecFromDef(EXPANSION_ASHLING_BY_ID['slag-aegis']!, 1);
      expect(aegisSpec.radius).toBe(20);
      const bossSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-veilcaster']!, 1);
      expect(bossSpec.radius).toBeGreaterThanOrEqual(44);

      const primary = makeTestAsher({
        id: 5301,
        kind: 'slag-carapace',
        archetype: 'armored',
        x: TURRET_X,
        y: 440,
        radius: 20,
        hp: 300,
        maxHp: 300,
        shield: 50,
        maxShield: 100,
      });
      // Center distance 135px: > 120px center-to-center, but <= 120 + 20 = 140px (visible body overlaps ring!)
      const overlappingAegis = makeTestAsher({
        id: 5302,
        kind: aegisSpec.id,
        name: aegisSpec.name,
        archetype: 'armored',
        x: TURRET_X + (pulseWorldR + 15), // 135px
        y: 440,
        radius: aegisSpec.radius, // 20px
        hp: 300,
        maxHp: 300,
        shield: 100,
        maxShield: 100,
      });
      // Center distance 158px: > 120px center-to-center, but <= 120 + 46 = 166px (Tidebringer overlaps ring!)
      const overlappingBoss = makeTestAsher({
        id: 5303,
        kind: bossSpec.id,
        name: bossSpec.name,
        archetype: 'warden',
        x: TURRET_X - (pulseWorldR + 38), // 158px left
        y: 440,
        radius: bossSpec.radius, // 46px
        hp: 1000,
        maxHp: 1000,
        shield: 200,
        maxShield: 200,
        isBoss: true,
        formIndex: 1,
        entranceComplete: true,
        tidebringerId: bossSpec.tidebringerId,
        phaseTransitionTicks: 0,
      });
      // Center distance 145px: > 120 + 20 = 140px -> MUST stay untouched!
      const outsideAegis = makeTestAsher({
        id: 5304,
        kind: aegisSpec.id,
        name: aegisSpec.name,
        archetype: 'armored',
        x: TURRET_X,
        y: 440 - (pulseWorldR + 25), // 145px above
        radius: aegisSpec.radius, // 20px
        hp: 300,
        maxHp: 300,
        shield: 100,
        maxShield: 100,
      });

      state.ashers.push(primary, overlappingAegis, overlappingBoss, outsideAegis);
      state.hp = 80;

      for (let t = 0; t < 15 && primary.shield > 0; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 440, holdFire: t === 0 });
      }
      expect(primary.shield).toBe(0);
      expect(state.hp).toBe(80 + eff.hullHealOnBreak);
      expect(overlappingAegis.shield).toBeCloseTo(100 * (1 - eff.nearbyShieldStripRatio), 4);
      expect(overlappingBoss.shield).toBeCloseTo(200 * (1 - eff.nearbyShieldStripRatio), 4);
      expect(outsideAegis.shield).toBe(100);
    });
  });

  describe('4. mawbore same-tick split-offspring protection', () => {
    it('prevents remaining pellets of a mawbore shotgun blast from vaporizing freshly split fissure-husk & cinder-brood offspring on the split tick, while making them immediately targetable on tick + 1', () => {
      const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);

      const testSplitterSurvival = (
        seed: number,
        splitterDef: typeof ASHLING_BY_ID[string],
        expectedChildKind: string,
        expectedChildCount: number,
      ) => {
        const splitterSpec = makeAsherSpecFromDef(splitterDef, 1);
        const state = createSimState(seed, {
          ...mawOpts,
          turretSpec: {
            ...mawOpts.turretSpec,
            critChance: 0,
            spreadRad: 0.04, // tight cone so all 5 pellets sweep directly through the splitter & split zone on the same tick!
            heatSpreadRad: 0,
          },
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 0 },
          ),
        });

        // Keep an off-lane anchor so tide stays in combat
        const anchor = makeTestAsher({ id: 5499, x: 90, y: 260, hp: 9999, maxHp: 9999 });
        const splitter = makeTestAsher({
          id: 5401,
          kind: splitterSpec.id,
          name: splitterSpec.name,
          archetype: 'splitter',
          x: TURRET_X,
          y: TURRET_Y - 120, // close range so all 5 pellets overlap the split area on the exact kill tick
          radius: splitterSpec.radius,
          hp: 40, // killed by pellet #1 (56 dmg), leaving pellets #2..#5 sweeping the exact same space on the same tick!
          maxHp: splitterSpec.maxHp,
          splitIntoId: splitterSpec.splitIntoId,
          splitCount: splitterSpec.splitCount,
        });
        state.ashers.push(splitter, anchor);

        let splitTick = -1;
        let killEventsOnSplitTick: KillEvent[] = [];
        for (let t = 0; t < 20; t += 1) {
          const evs = stepSim(state, { aimX: splitter.x, aimY: splitter.y, holdFire: t === 0 });
          const kills = evs.filter((e): e is KillEvent => e.type === 'kill');
          if (kills.some((k) => k.targetId === splitter.id)) {
            splitTick = state.tick;
            killEventsOnSplitTick = kills;
            break;
          }
        }

        expect(splitTick).toBeGreaterThan(0);
        // On the exact split tick, ONLY the splitter parent dies — zero freshly split offspring are silently vaporized!
        expect(killEventsOnSplitTick.length).toBe(1);
        expect(killEventsOnSplitTick[0]!.targetId).toBe(splitter.id);

        const offspring = state.ashers.filter((a) => a.isOffspring === true);
        expect(offspring.length).toBe(expectedChildCount);
        for (const child of offspring) {
          expect(child.kind).toBe(expectedChildKind);
          expect(child.hp).toBe(child.maxHp);
        }

        // On the VERY NEXT tick (splitTick + 1), offspring MUST be immediately targetable!
        const firstChild = offspring[0]!;
        state.projectiles.length = 0;
        state.turret.spec = {
          ...state.turret.spec,
          projectileCount: 1,
          spreadRad: 0,
          projectileSpeed: 20_000, // reaches offspring within the single tick splitTick + 1
          damage: 200,
        };
        state.turret.fireCooldown = 0;
        const nextTickEvs = stepSim(state, {
          aimX: firstChild.x,
          aimY: firstChild.y,
          holdFire: true,
        });
        expect(state.tick).toBe(splitTick + 1);
        expect(
          nextTickEvs.some((e) => e.type === 'hit' && e.targetId === firstChild.id),
        ).toBe(true);
        expect(
          nextTickEvs.some((e) => e.type === 'kill' && e.targetId === firstChild.id),
        ).toBe(true);
      };

      const cinderBroodDef = {
        id: 'cinder-brood',
        name: '灰巢重母',
        archetype: 'splitter' as const,
        hp: 76,
        shield: 0,
        shieldDamageReduction: 0,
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
      testSplitterSurvival(5401, ASHLING_BY_ID['fissure-husk']!, 'ash-mite', 3);
      testSplitterSurvival(5402, cinderBroodDef, 'cinder-dart', 2);
    });
  });

  describe('5. sim.hp floating-point precision normalization (2dp, clamped [0, maxHp])', () => {
    it('keeps state.hp exact to 2 decimal places across hold_fire_field_repair with zero IEEE-754 drift', () => {
      const eff = getCardEffect('survival-recoil-bulwark', 'hold_fire_field_repair');
      const delayTicks = Math.round(eff.holdDelaySec * TICK_RATE);

      const state = createSimState(5501, {
        maxHp: 100,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 1, laneX: [TURRET_X] },
        ),
      });
      expect(applyUpgradeCard(state, 'survival-recoil-bulwark')).toBe(true);

      stepSim(state, { aimX: 105, aimY: 400, holdFire: true });
      state.ashers[0]!.y = 400;
      state.hp = 15.1;
      state.cardMods.fieldRepairHoldTicks = 0;
      state.turret.fireCooldown = 0;

      for (let t = 0; t < delayTicks + TICK_RATE * 2; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
        expect(isNormalized2dp(state.hp)).toBe(true);
        expect(state.hp).toBeGreaterThanOrEqual(0);
        expect(state.hp).toBeLessThanOrEqual(state.maxHp);
      }
      // After exact 2.0s of 6.8 HP/s welding -> 15.1 + 13.6 = 28.7 exact (no 28.699999999999996!)
      expect(state.hp).toBe(28.7);
    });

    it('normalizes state.hp across armor_break_salvage_surge, tide_clear repair, overheatSelfDamage, and breach damage without phantom residue', () => {
      const salvageEff = getCardEffect('tide-armor-salvage-bounty', 'armor_break_salvage_surge');
      expect(salvageEff.hullHealOnBreak).toBeGreaterThan(0);

      const state = createSimState(5502, {
        totalTides: 2,
        maxHp: 100,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          damage: 100,
          spreadRad: 0,
          projectileSpeed: 2400,
          heatPerShot: 50,
          coolRate: 0,
          critChance: 0,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 20, speed: 0 },
          { count: 0, intermissionTicks: 0 },
        ),
      });
      state.tide = 4;
      expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty')).toBe(true);
      expect(applyUpgradeCard(state, 'survival-emergency-purge-shield')).toBe(true);

      // 1. Seed classic R19 IEEE-754 noise: 15.099999999999985 + hullHealOnBreak (armor_break_salvage_surge) -> exact clean 2dp!
      state.hp = 15.099999999999985;
      const shielded = makeTestAsher({
        id: 5510,
        kind: 'slag-carapace',
        archetype: 'armored',
        x: TURRET_X,
        y: 440,
        hp: 300,
        maxHp: 300,
        shield: 40,
        maxShield: 40,
      });
      state.ashers.push(shielded);
      for (let t = 0; t < 15 && shielded.shield > 0; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 440, holdFire: t === 0 });
      }
      expect(shielded.shield).toBe(0);
      expect(state.hp).toBe(
        Number(Math.min(state.maxHp, 15.1 + salvageEff.hullHealOnBreak).toFixed(2)),
      );
      expect(isNormalized2dp(state.hp)).toBe(true);

      // 2. Seed R19 IEEE-754 noise before tide_clear repair: 15.099999999999985 + 10 -> exact 25.1!
      state.hp = 15.099999999999985;
      state.ashers.length = 0;
      state.tideState.pendingSpawns.length = 0;
      state.totalTides = 10;
      stepSim(state, { aimX: TURRET_X, aimY: 400, holdFire: false });
      expect(state.hp).toBe(25.1);
      expect(isNormalized2dp(state.hp)).toBe(true);

      // 3. Repeated 0.1 breach hits from 0.3 HP -> 0.2 -> 0.1 -> exact 0 (defeat, no phantom 2.77e-17!)
      const residueState = createSimState(5503, {
        maxHp: 100,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
          { count: 0 },
        ),
      });
      residueState.hp = 0.3;
      const microSpitter = makeTestAsher({
        id: 5520,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 240,
        stopRange: 240,
        rangedAttackIntervalTicks: 1,
        rangedCooldownTicks: 1,
        contactDamage: 0.1,
      });
      residueState.ashers.push(microSpitter);

      stepSim(residueState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(residueState.hp).toBe(0.2);
      stepSim(residueState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(residueState.hp).toBe(0.1);
      stepSim(residueState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(residueState.hp).toBe(0);
      expect(residueState.phase).toBe('defeat');
    });
  });

  describe('6. Legacy-snapshot hash parity & determinism for new optional fields', () => {
    it('hashes undefined identically to 0 for all new optional tracking fields and remains deterministic across JSON round-trip', () => {
      const stateA = createSimState(5601, {
        totalTides: 3,
        maxHp: 100,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 },
          { count: 1, laneX: [TURRET_X] },
        ),
      });
      expect(applyUpgradeCard(stateA, 'survival-emergency-purge-shield')).toBe(true);
      expect(applyUpgradeCard(stateA, 'survival-recoil-bulwark')).toBe(true);

      const legacySnap = structuredClone(stateA) as SimState;
      const explicitZeroSnap = structuredClone(stateA) as SimState;

      // Clear optional fields on legacySnap, set explicit 0 on explicitZeroSnap
      const legacyCm = legacySnap.cardMods as unknown as Record<string, unknown>;
      const zeroCm = explicitZeroSnap.cardMods as unknown as Record<string, unknown>;
      for (const key of [
        'fieldRepairMaxPerTide',
        'fieldRepairUsedInTide',
        'ventBarrierMaxGrantsPerTide',
        'ventBarrierGrantsInTide',
      ]) {
        delete legacyCm[key];
        zeroCm[key] = 0;
      }
      expect(hashSimState(legacySnap)).toBe(hashSimState(explicitZeroSnap));

      // Each new optional field MUST affect hashSimState when mutated to non-zero
      for (const key of [
        'fieldRepairMaxPerTide',
        'fieldRepairUsedInTide',
        'ventBarrierMaxGrantsPerTide',
        'ventBarrierGrantsInTide',
      ]) {
        const probe = structuredClone(explicitZeroSnap) as SimState;
        (probe.cardMods as unknown as Record<string, unknown>)[key] = 7;
        expect(hashSimState(probe), `hashSimState must include cardMods.${key}`).not.toBe(
          hashSimState(explicitZeroSnap),
        );
      }

      // Asher.offspringSpawnTick: undefined === 0 in hashSimState, non-zero diverges
      const asherLegacy = structuredClone(explicitZeroSnap) as SimState;
      const asherZero = structuredClone(explicitZeroSnap) as SimState;
      const asherNonZero = structuredClone(explicitZeroSnap) as SimState;
      const baseAsher = makeTestAsher({ id: 5699, isOffspring: true });
      const zeroAsher = makeTestAsher({ id: 5699, isOffspring: true });
      (zeroAsher as unknown as Record<string, unknown>).offspringSpawnTick = 0;
      const nonZeroAsher = makeTestAsher({ id: 5699, isOffspring: true });
      (nonZeroAsher as unknown as Record<string, unknown>).offspringSpawnTick = 12;
      asherLegacy.ashers.push(baseAsher);
      asherZero.ashers.push(zeroAsher);
      asherNonZero.ashers.push(nonZeroAsher);

      expect(hashSimState(asherLegacy)).toBe(hashSimState(asherZero));
      expect(hashSimState(asherNonZero)).not.toBe(hashSimState(asherZero));

      // Twin deterministic run + JSON round-trip check
      const runTrace = () => {
        const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
        const s = createSimState(5602, {
          ...mawOpts,
          totalTides: 2,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            makeAsherSpecFromDef(ASHLING_BY_ID['fissure-husk']!, 1),
            { count: 2, laneX: [TURRET_X, TURRET_X + 30], spawnIntervalTicks: 15, intermissionTicks: 30 },
          ),
        });
        expect(applyUpgradeCard(s, 'survival-emergency-purge-shield')).toBe(true);
        expect(applyUpgradeCard(s, 'survival-recoil-bulwark')).toBe(true);
        const hashes: string[] = [];
        for (let t = 0; t < 180 && s.phase !== 'victory' && s.phase !== 'defeat'; t += 1) {
          const input: SimInput = { aimX: TURRET_X, aimY: 420, holdFire: t % 50 < 20 };
          stepSim(s, input);
          hashes.push(hashSimState(s));
        }
        return { hashes, state: s };
      };

      const traceA = runTrace();
      const traceB = runTrace();
      expect(traceA.hashes).toEqual(traceB.hashes);
      expect(hashSimState(JSON.parse(JSON.stringify(traceA.state)) as SimState)).toBe(
        hashSimState(traceA.state),
      );
    });
  });

  describe('7. #14 静默自修 (hold_fire_field_repair) opener idle guard (hasFiredInTide || breachedInTide > 0)', () => {
    it('blocks opener AFK healing at tick 0 on long-range turrets (ridgebreaker) and close-range turrets (mawbore) until turret fires or takes hull damage', () => {
      const eff = getCardEffect('survival-recoil-bulwark', 'hold_fire_field_repair');
      const delayTicks = Math.round(eff.holdDelaySec * TICK_RATE);

      // A. Ridgebreaker (optimalRangeMax === range === 980): enemy right in range, 0 shots & 0 hull damage -> MUST heal 0!
      const ridgeOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker);
      const ridgeState = createSimState(5701, {
        ...ridgeOpts,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(ridgeState, 'survival-recoil-bulwark')).toBe(true);
      ridgeState.hp = 50;
      ridgeState.ashers.push(
        makeTestAsher({ id: 5710, x: TURRET_X, y: 400, hp: 5000, maxHp: 5000 }),
      );

      for (let t = 0; t < delayTicks + TICK_RATE * 2; t += 1) {
        stepSim(ridgeState, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(ridgeState.turret.shotsFired).toBe(0);
      expect(ridgeState.tideState.breachedInTide).toBe(0);
      expect(ridgeState.cardMods.fieldRepairHoldTicks).toBe(0);
      expect(ridgeState.hp).toBe(50);

      // Taking hull damage (breachedInTide > 0) WITHOUT firing unlocks field repair!
      const spitter = makeTestAsher({
        id: 5711,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 105,
        y: DEFENSE_LINE_Y - 260,
        stopRange: 260,
        rangedAttackIntervalTicks: 600,
        rangedCooldownTicks: 1,
        contactDamage: 5,
        hp: 5000,
        maxHp: 5000,
      });
      ridgeState.ashers.push(spitter);
      stepSim(ridgeState, { aimX: TURRET_X, aimY: 400, holdFire: false }); // takes 5 hull dmg -> hp = 45, breachedInTide = 1
      expect(ridgeState.hp).toBe(45);
      expect(ridgeState.tideState.breachedInTide).toBe(1);
      expect(ridgeState.turret.shotsFired).toBe(0);
      ridgeState.cardMods.fieldRepairHoldTicks = 0;

      for (let t = 0; t < delayTicks + TICK_RATE; t += 1) {
        stepSim(ridgeState, { aimX: TURRET_X, aimY: 400, holdFire: false });
      }
      expect(ridgeState.hp).toBe(51.8); // 45 + 6.8 exact!

      // B. Mawbore even inside optimalRangeMax (dist = 200 <= 220): 0 shots & 0 hull damage -> MUST heal 0 until fired!
      const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
      const mawState = createSimState(5702, {
        ...mawOpts,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(mawState, 'survival-recoil-bulwark')).toBe(true);
      mawState.hp = 60;
      mawState.ashers.push(
        makeTestAsher({ id: 5720, x: TURRET_X, y: TURRET_Y - 200, hp: 5000, maxHp: 5000 }),
      );

      for (let t = 0; t < delayTicks + TICK_RATE * 2; t += 1) {
        stepSim(mawState, { aimX: TURRET_X, aimY: 600, holdFire: false });
      }
      expect(mawState.cardMods.fieldRepairHoldTicks).toBe(0);
      expect(mawState.hp).toBe(60);

      // Firing 1 off-lane shot sets hasFiredInTide = true -> holding fire once ready heals +6.8 HP in 1.0s!
      stepSim(mawState, { aimX: 60, aimY: 700, holdFire: true });
      expect(mawState.tideState.hasFiredInTide).toBe(true);
      mawState.turret.fireCooldown = 0;
      for (let t = 0; t < delayTicks + TICK_RATE; t += 1) {
        stepSim(mawState, { aimX: TURRET_X, aimY: 600, holdFire: false });
      }
      expect(mawState.hp).toBe(66.8);
    });
  });

  describe('8. #02 杀烬急冷 (kill_heat_vent) no overheat double-deduction', () => {
    it('applies ONLY overheatLockCutSec (0.15s) per kill while overheated without also subtracting rawKillRefund (3.0 heat)', () => {
      const ventEff = getCardEffect('chassis-kill-vent', 'kill_heat_vent');
      const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);

      // A. Base overheat lock on mawbore (overheatCoolRate = 6.70/s): 1 kill shaves EXACT 0.15s (~1.005 heat), NOT 0.60s (~4.005 heat)!
      const state = createSimState(5801, {
        ...mawOpts,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(state, 'chassis-kill-vent')).toBe(true);
      const ohCoolRate = state.turret.spec.overheatCoolRate; // ~6.70
      const baseCoolSec = (state.turret.spec.maxHeat * (1 - state.turret.spec.overheatUnlockRatio)) / ohCoolRate;

      state.ashers.push(
        makeTestAsher({ id: 5810, x: TURRET_X, y: 740, hp: 10, maxHp: 10 }),
        makeTestAsher({ id: 5811, x: 105, y: 300, hp: 5000, maxHp: 5000 }),
      );
      state.projectiles.push({
        id: state.nextEntityId++,
        weaponId: state.turret.spec.id,
        x: TURRET_X,
        y: 770,
        prevX: TURRET_X,
        prevY: 770,
        vx: 0,
        vy: -3600,
        radius: 5,
        damage: 100,
        baseDamage: 100,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
      });

      state.turret.overheated = true;
      state.turret.heat = 100;
      state.turret.overheatExtraLockTicks = 0;
      state.turret.overheatCycleInitialLockSec = baseCoolSec;
      state.turret.overheatCycleLockCutUsedSec = 0;

      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(state.kills).toBe(1);
      expect(state.turret.overheated).toBe(true);
      // Lock cut MUST be exact 0.15s (NOT 0.15 + 3.0/6.70 = 0.60s!)
      expect(state.turret.overheatCycleLockCutUsedSec).toBeCloseTo(ventEff.overheatLockCutSec, 4);
      const expectedHeatAfterOneTick = 100 - ohCoolRate / TICK_RATE - ohCoolRate * ventEff.overheatLockCutSec;
      expect(state.turret.heat).toBeCloseTo(expectedHeatAfterOneTick, 3);

      // B. Overheat with extraLockTicks > 0: 1 kill shaves ONLY cutTicks off extraLockTicks and leaves heat untouched at 100!
      const ashrainExtraOpts = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain);
      const extraState = createSimState(5802, {
        ...ashrainExtraOpts,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(extraState, 'chassis-kill-vent')).toBe(true);
      expect(applyUpgradeCard(extraState, 'chassis-overheat-blast')).toBe(true);
      extraState.ashers.push(
        makeTestAsher({ id: 5820, x: TURRET_X, y: 740, hp: 10, maxHp: 10 }),
        makeTestAsher({ id: 5821, x: 105, y: 300, hp: 5000, maxHp: 5000 }),
      );
      extraState.projectiles.push({
        id: extraState.nextEntityId++,
        weaponId: extraState.turret.spec.id,
        x: TURRET_X,
        y: 770,
        prevX: TURRET_X,
        prevY: 770,
        vx: 0,
        vy: -3600,
        radius: 5,
        damage: 100,
        baseDamage: 100,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
      });

      const initialExtra = 50;
      extraState.turret.overheated = true;
      extraState.turret.heat = 100;
      extraState.turret.overheatExtraLockTicks = initialExtra;
      extraState.turret.overheatCycleInitialLockSec = baseCoolSec + initialExtra / TICK_RATE;
      extraState.turret.overheatCycleLockCutUsedSec = 0;

      stepSim(extraState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(extraState.kills).toBe(1);
      const expectedCutTicks = Math.round(ventEff.overheatLockCutSec * TICK_RATE); // 9
      // 1 passive tick decrement + 9 cut ticks = 40 remaining
      expect(extraState.turret.overheatExtraLockTicks).toBe(initialExtra - 1 - expectedCutTicks);
      // Heat MUST remain 100 (NO extra 3.0 rawKillRefund deduction while overheated!)
      expect(extraState.turret.heat).toBe(100);
      expect(extraState.turret.overheatCycleLockCutUsedSec).toBeCloseTo(
        expectedCutTicks / TICK_RATE,
        4,
      );
    });
  });

  describe('9. [C4-S9 · P2] 散热扩容 (cooling_capacity) overheat lock parity', () => {
    it('proportionally scales spec.overheatCoolRate with maxHeat so stacking 5x tuning-cooling-fins on mawbore & ashrain never lengthens overheat lock ticks', () => {
      const runOverheatCycle = (
        turretId: 'mawbore' | 'ashrain',
        coolingStacks: number,
        seed: number,
      ) => {
        const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
        const state = createSimState(seed, {
          ...opts,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 99999, speed: 0 },
            { count: 1, laneX: [105] },
          ),
        });
        for (let s = 0; s < coolingStacks; s += 1) {
          expect(applyFieldTuning(state, 'tuning-cooling-fins')).toBe(true);
        }

        // Put turret just below overheat so 1 off-lane shot enters overheat cleanly via real stepSim
        state.turret.heat = state.turret.spec.maxHeat - state.turret.spec.heatPerShot * 0.5;
        state.turret.fireCooldown = 0;
        const enterEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
        expect(enterEvs.some((e) => e.type === 'overheat' && e.entered)).toBe(true);
        expect(state.turret.overheated).toBe(true);
        const initialLockSec = state.turret.overheatCycleInitialLockSec;

        let lockTicks = 0;
        for (let t = 0; t < 1000 && state.turret.overheated; t += 1) {
          stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
          lockTicks += 1;
        }
        expect(state.turret.overheated).toBe(false);
        return {
          maxHeat: state.turret.spec.maxHeat,
          overheatCoolRate: state.turret.spec.overheatCoolRate,
          initialLockSec,
          lockTicks,
        };
      };

      const coolingTuning = FIELD_TUNING_BY_ID['tuning-cooling-fins'];
      expect(coolingTuning).toBeDefined();
      const capBonusPerStack =
        coolingTuning!.effect.kind === 'cooling_capacity'
          ? coolingTuning!.effect.heatCapacityBonus
          : 0;
      expect(capBonusPerStack).toBeGreaterThan(0);

      // Mawbore: 11.2s base overheat lock (overheatCoolRate scales proportionally with maxHeat across 5 stacks)
      const mawBase = runOverheatCycle('mawbore', 0, 5901);
      const maw5 = runOverheatCycle('mawbore', 5, 5902);
      const expectedMaw5Max = Number((mawBase.maxHeat + 5 * capBonusPerStack).toFixed(2));
      const expectedScale = expectedMaw5Max / mawBase.maxHeat;
      expect(maw5.maxHeat).toBe(expectedMaw5Max);
      expect(maw5.overheatCoolRate).toBeCloseTo(mawBase.overheatCoolRate * expectedScale, 4);
      expect(mawBase.initialLockSec).toBeDefined();
      expect(maw5.initialLockSec).toBeCloseTo(mawBase.initialLockSec!, 4);
      expect(maw5.lockTicks).toBeLessThanOrEqual(mawBase.lockTicks);
      expect(maw5.lockTicks).toBe(mawBase.lockTicks);

      // Ashrain: 5.2s base overheat lock (overheatCoolRate scales proportionally across 5 stacks, 4dp exactness)
      const ashBase = runOverheatCycle('ashrain', 0, 5903);
      const ash5 = runOverheatCycle('ashrain', 5, 5904);
      const expectedAsh5Max = Number((ashBase.maxHeat + 5 * capBonusPerStack).toFixed(2));
      expect(ash5.maxHeat).toBe(expectedAsh5Max);
      expect(ash5.overheatCoolRate).toBeCloseTo(
        ashBase.overheatCoolRate * (expectedAsh5Max / ashBase.maxHeat),
        4,
      );
      expect(ashBase.initialLockSec).toBeDefined();
      expect(ash5.initialLockSec).toBeCloseTo(ashBase.initialLockSec!, 4);
      expect(ash5.lockTicks).toBe(ashBase.lockTicks);

      // Edge case: overheatCoolRate === 0 remains 0 while maxHeat still increases
      const zeroRateState = createSimState(5905, {
        enableUpgrades: false,
        turretSpec: { ...DEFAULT_TURRET_SPEC, maxHeat: 100, overheatCoolRate: 0 },
      });
      expect(applyFieldTuning(zeroRateState, 'tuning-cooling-fins')).toBe(true);
      expect(zeroRateState.turret.spec.maxHeat).toBe(Number((100 + capBonusPerStack).toFixed(2)));
      expect(zeroRateState.turret.spec.overheatCoolRate).toBe(0);
    });
  });

  describe('10. [C4-S5 · P1] 熔芯泄爆 (overheat_blast) fixed SSOT armor shred', () => {
    it('uses fixed SSOT overheatBlastArmorShred (+ activeTideArmorShredBonus) without adding turret baseArmorShred', () => {
      const blastEff = getCardEffect('chassis-overheat-blast', 'overheat_blast');
      const blastShred = blastEff.armorShred;
      expect(blastEff.damage).toBeGreaterThan(0);
      expect(blastShred).toBeGreaterThan(0);
      expect(blastShred).toBeLessThan(1);
      const slagEff = getFieldTuningEffect('tuning-slag-coating', 'armor_penetration');
      expect(slagEff.armorShredBonus).toBeGreaterThan(0);
      const wagerEff = getCardEffect('tide-blood-surge', 'tide_rush_wager');
      expect(wagerEff.cleanClearNextTideArmorShredBonus).toBeGreaterThan(0);
      const armoredHp = Math.max(500, Math.ceil(blastEff.damage * 2));

      const triggerBlastOnArmored = (
        turretId: 'ridgebreaker' | 'ashrain',
        seed: number,
        options: { readonly slagStacks?: number; readonly activeTideShred?: number } = {},
      ) => {
        const opts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
        const state = createSimState(seed, {
          ...opts,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 0 },
          ),
        });
        expect(applyUpgradeCard(state, 'chassis-overheat-blast')).toBe(true);
        for (let i = 0; i < (options.slagStacks ?? 0); i += 1) {
          expect(applyFieldTuning(state, 'tuning-slag-coating')).toBe(true);
        }
        if (options.activeTideShred !== undefined) {
          state.cardMods.activeTideArmorShredBonus = options.activeTideShred;
        }

        const armored = makeTestAsher({
          id: 6001,
          kind: 'slag-carapace',
          archetype: 'armored',
          x: 105, // off center lane so trigger shot aimed at TURRET_X misses it
          y: DEFENSE_LINE_Y - 100,
          radius: 20,
          hp: armoredHp,
          maxHp: armoredHp,
          armor: 100,
          hardness: 0,
        });
        state.ashers.push(armored);

        state.turret.heat = state.turret.spec.maxHeat - state.turret.spec.heatPerShot * 0.5;
        state.turret.fireCooldown = 0;
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 120, holdFire: true });
        expect(evs.some((e): e is OverheatBlastEvent => e.type === 'overheat_blast')).toBe(true);
        const blastHit = evs.find((e): e is HitEvent => e.type === 'hit' && e.targetId === armored.id);
        expect(blastHit).toBeDefined();
        return {
          damage: blastHit!.damage,
          hpLost: armoredHp - armored.hp,
          baseArmorShred: state.cardMods.baseArmorShred,
        };
      };

      // ridgebreaker baseArmorShred + 2x tuning-slag-coating strictly exceeds ashrain baseArmorShred.
      // Old bug added baseArmorShred onto overheatBlastArmorShred, inflating blast damage on high-shred turrets.
      const slagStacks = 2;
      const ridge = triggerBlastOnArmored('ridgebreaker', 6001, { slagStacks });
      const ash = triggerBlastOnArmored('ashrain', 6002);
      const expectedRidgeBaseShred = Math.min(
        1,
        TURRET_BY_ID.ridgebreaker.stats.armorShred + slagStacks * slagEff.armorShredBonus,
      );
      const expectedAshBaseShred = Math.min(1, TURRET_BY_ID.ashrain.stats.armorShred);
      expect(ridge.baseArmorShred).toBeCloseTo(expectedRidgeBaseShred, 4);
      expect(ash.baseArmorShred).toBeCloseTo(expectedAshBaseShred, 4);
      expect(ridge.baseArmorShred).toBeGreaterThan(ash.baseArmorShred);

      const expectedEffArmor = 100 * (1 - blastShred);
      const expectedDmg =
        blastEff.damage * (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + expectedEffArmor));
      expect(ridge.damage).toBeCloseTo(expectedDmg, 3);
      expect(ash.damage).toBeCloseTo(expectedDmg, 3);
      expect(ridge.damage).toBeCloseTo(ash.damage, 6);
      const buggyAdditiveEffArmor = 100 * (1 - Math.min(1, blastShred + ridge.baseArmorShred));
      const buggyAdditiveDmg =
        blastEff.damage *
        (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + buggyAdditiveEffArmor));
      expect(ridge.damage).toBeLessThan(buggyAdditiveDmg);
      expect(ridge.damage).toBeLessThan(blastEff.damage);

      // Active tide overdrive shred (tide-blood-surge) STILL stacks onto blastShred (clamped <= 1.0)!
      const activeTideShred = wagerEff.cleanClearNextTideArmorShredBonus;
      const overdrive = triggerBlastOnArmored('ridgebreaker', 6003, { activeTideShred });
      const expectedOverdriveShred = Math.min(1, blastShred + activeTideShred);
      const expectedOverdriveEffArmor = 100 * (1 - expectedOverdriveShred);
      const expectedOverdriveDmg =
        blastEff.damage *
        (ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + expectedOverdriveEffArmor));
      expect(overdrive.damage).toBeCloseTo(expectedOverdriveDmg, 3);
      expect(overdrive.damage).toBeGreaterThan(ridge.damage);
    });
  });

  describe('11. [C4-S4 · P1] Breach damage multiplier 2dp precision (spit, melee breach, boss barrage)', () => {
    it('preserves 2-decimal precision under tide-blood-surge (canonical SSOT) and 1.12x fractional breach multipliers across spit, melee breach, and Veilcaster barrage', () => {
      const wagerEff = getCardEffect('tide-blood-surge', 'tide_rush_wager');
      const canonicalMult = wagerEff.breachDamageTakenMultiplier;
      expect(canonicalMult).toBeGreaterThan(1);

      // Verify canonical card (e.g. 1.25x: 2->2.5, 3->3.75) AND explicit 1.12x sub-half rounding case (2->2.24, 3->3.36, 4->4.48)
      const canonicalState = createSimState(6100, {
        maxHp: 100,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(canonicalState, 'tide-blood-surge')).toBe(true);
      expect(canonicalState.cardMods.breachDamageMultiplier).toBe(canonicalMult);
      const canonicalAnchor = makeTestAsher({ id: 6198, x: 90, y: 260, hp: 9999, maxHp: 9999 });
      canonicalState.ashers.push(
        canonicalAnchor,
        makeTestAsher({
          id: 6197,
          kind: 'ember-spitter',
          archetype: 'spitter',
          x: TURRET_X,
          y: DEFENSE_LINE_Y - 260,
          stopRange: 260,
          rangedAttackIntervalTicks: 600,
          rangedCooldownTicks: 1,
          contactDamage: ASHLING_BY_ID['ember-spitter']!.contactDamage,
        }),
      );
      const canonSpitEvs = stepSim(canonicalState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const canonSpitHit = canonSpitEvs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
      const expectedCanonSpit = Number((ASHLING_BY_ID['ember-spitter']!.contactDamage * canonicalMult).toFixed(2));
      expect(canonSpitHit?.damage).toBe(expectedCanonSpit);
      expect(canonicalState.hp).toBe(Number((100 - expectedCanonSpit).toFixed(2)));

      // Sites 1 & 2 with 1.12x fractional multiplier (would round to 0 bonus under Math.round):
      // ranged spit (2 -> 2.24) + melee breach (3 -> 3.36, 4 -> 4.48)
      const state = createSimState(6101, {
        maxHp: 100,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(state, 'tide-blood-surge')).toBe(true);
      state.cardMods.breachDamageMultiplier = 1.12;

      const anchor = makeTestAsher({ id: 6199, x: 90, y: 260, hp: 9999, maxHp: 9999 });
      const spitterDef = ASHLING_BY_ID['ember-spitter']!;
      const miteDef = ASHLING_BY_ID['ash-mite']!;
      const dartDef = ASHLING_BY_ID['cinder-dart']!;
      expect(spitterDef.contactDamage).toBe(2);
      expect(miteDef.contactDamage).toBe(3);
      expect(dartDef.contactDamage).toBe(4);

      const spitter = makeTestAsher({
        id: 6101,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 260,
        stopRange: 260,
        rangedAttackIntervalTicks: 600,
        rangedCooldownTicks: 1,
        contactDamage: spitterDef.contactDamage,
      });
      state.ashers.push(anchor, spitter);

      const spitEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const spitHit = spitEvs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
      expect(spitHit?.damage).toBe(2.24);
      expect(state.hp).toBe(97.76);
      expect(state.tideState.hullLossInTide).toBe(2.24);
      expect(isNormalized2dp(state.hp)).toBe(true);

      // Melee breach: ash-mite (3 * 1.12 = 3.36)
      state.ashers.push(
        makeTestAsher({
          id: 6102,
          kind: 'ash-mite',
          archetype: 'sprinter',
          x: TURRET_X - 40,
          y: DEFENSE_LINE_Y - 0.1,
          speed: 90,
          vy: 90,
          contactDamage: miteDef.contactDamage,
        }),
      );
      const miteEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const miteHit = miteEvs.find(
        (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === 6102,
      );
      expect(miteHit?.damage).toBe(3.36);
      expect(state.hp).toBe(94.4); // 97.76 - 3.36 = 94.40 exact
      expect(isNormalized2dp(state.hp)).toBe(true);

      // Melee breach: cinder-dart (4 * 1.12 = 4.48)
      state.ashers.push(
        makeTestAsher({
          id: 6103,
          kind: 'cinder-dart',
          archetype: 'sprinter',
          x: TURRET_X + 40,
          y: DEFENSE_LINE_Y - 0.1,
          speed: 120,
          vy: 120,
          contactDamage: dartDef.contactDamage,
        }),
      );
      const dartEvs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const dartHit = dartEvs.find(
        (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === 6103,
      );
      expect(dartHit?.damage).toBe(4.48);
      expect(state.hp).toBe(89.92); // 94.40 - 4.48 = 89.92 exact
      expect(state.tideState.hullLossInTide).toBe(10.08);
      expect(isNormalized2dp(state.hp)).toBe(true);

      // Site 3: Boss ranged barrage (Veilcaster P2 barrage raw 6 * 1.12 = 6.72, NOT rounded to 7!)
      const veilSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-veilcaster']!, 1);
      const bossState = createSimState(6102, {
        totalTides: 1,
        maxHp: 500,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 9999,
          critChance: 0,
          projectileSpeed: 2400,
        },
        tideProvider: () => ({
          tide: 1,
          name: 'Veilcaster Barrage 2dp Test',
          isBossTide: true,
          intermissionTicks: 60,
          groups: [
            {
              spec: veilSpec,
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X],
            },
          ],
        }),
      });
      expect(applyUpgradeCard(bossState, 'tide-blood-surge')).toBe(true);
      bossState.cardMods.breachDamageMultiplier = 1.12;

      stepSim(bossState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const boss = bossState.ashers.find((a) => a.isBoss)!;
      boss.y = 450;
      boss.entranceComplete = true;
      // Transition P1 -> P2
      for (let t = 0; t < 15 && boss.formIndex === 1; t += 1) {
        stepSim(bossState, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
      }
      expect(boss.formIndex).toBe(2);
      boss.phaseTransitionTicks = 0;
      boss.y = DEFENSE_LINE_Y - (boss.stopRange ?? 0);
      boss.vy = 0;
      boss.pressureCooldownTicks = 1;

      let barrageHit: TurretHitEvent | undefined;
      for (let t = 0; t < 80 && !barrageHit; t += 1) {
        const evs = stepSim(bossState, { aimX: TURRET_X, aimY: 200, holdFire: false });
        barrageHit = evs.find(
          (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === boss.id,
        );
        if (bossState.ashers.length > 1) {
          bossState.ashers = bossState.ashers.filter((a) => a.isBoss);
        }
      }
      expect(barrageHit).toBeDefined();
      expect(barrageHit!.damage).toBe(6.72);
      expect(bossState.hp).toBe(493.28);
      expect(isNormalized2dp(bossState.hp)).toBe(true);
    });
  });

  describe('12. [R30-3 · P2] Unconditional clampRangedReentryCooldown in asher.y < stopY branch', () => {
    it('clamps scorch-hexer rangedCooldownTicks >= 39 immediately while behind stopY so nudging onto stopY before next tick cannot ambush-fire', () => {
      const scorchDef: SimAshlingDef = {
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
      const scorchSpec = makeAsherSpecFromDef(scorchDef);
      const state = createSimState(6201, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: { ...DEFAULT_TURRET_SPEC, maxHeat: 100, coolRate: 0 },
        tideProvider: makeStaticTideProvider(scorchSpec, { count: 1, laneX: [TURRET_X] }),
      });

      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const hexer = state.ashers[0]!;
      const stopY = state.world.defenseLineY - hexer.stopRange!;

      // Reproduce knockback to stopY - 2 with rangedCooldownTicks = 1:
      // hexer's own movement (~0.725px/tick) does NOT reach stopY on this tick!
      hexer.y = stopY - 2;
      hexer.vy = hexer.speed;
      hexer.rangedCooldownTicks = 1;

      const evsBehind = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(evsBehind.some((e) => e.type === 'turret_hit')).toBe(false);
      expect(hexer.y).toBeLessThan(stopY);
      // MUST already be clamped >= 39 while behind stopY!
      expect(hexer.rangedCooldownTicks).toBeGreaterThanOrEqual(SCORCH_HEXER_TELEGRAPH_TICKS);

      // Simulate separateMovingAshers pushing hexer onto stopY before the next tick
      hexer.y = stopY;

      // Next tick enters asher.y >= stopY directly: MUST NOT ambush-fire immediately; enforces full 39-tick telegraph!
      let firedAtTick = -1;
      for (let t = 1; t <= 45; t += 1) {
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (evs.some((e) => e.type === 'turret_hit')) {
          firedAtTick = t;
          break;
        }
      }
      expect(firedAtTick).toBe(SCORCH_HEXER_TELEGRAPH_TICKS);

      // Real in-engine separateMovingAshers push: hexer starts 1.0px behind stopY (own move is 0.725px < 1.0px),
      // and an overlapping partner behind it causes separateMovingAshers to push hexer onto >= stopY on that exact tick!
      const crowdState = createSimState(6203, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        turretSpec: { ...DEFAULT_TURRET_SPEC, maxHeat: 100, coolRate: 0 },
        tideProvider: makeStaticTideProvider(scorchSpec, { count: 1, laneX: [TURRET_X] }),
      });
      stepSim(crowdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const crowdHexer = crowdState.ashers[0]!;
      const crowdStopY = crowdState.world.defenseLineY - crowdHexer.stopRange!;
      crowdHexer.y = crowdStopY - 1.0;
      crowdHexer.vy = crowdHexer.speed;
      crowdHexer.rangedCooldownTicks = 1;
      crowdState.ashers.push(
        makeTestAsher({
          id: 6290,
          kind: 'ash-dragger',
          x: TURRET_X,
          y: crowdStopY - 10,
          radius: 16,
          speed: 46,
          vy: 46,
          hp: 500,
          maxHp: 500,
        }),
      );
      const pushEvs = stepSim(crowdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(pushEvs.some((e) => e.type === 'turret_hit')).toBe(false);
      expect(crowdHexer.y).toBeGreaterThanOrEqual(crowdStopY);
      expect(crowdHexer.rangedCooldownTicks).toBeGreaterThanOrEqual(SCORCH_HEXER_TELEGRAPH_TICKS);
      let crowdFiredAtTick = -1;
      for (let t = 1; t <= 45; t += 1) {
        const evs = stepSim(crowdState, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (evs.some((e) => e.type === 'turret_hit' && e.targetId === crowdHexer.id)) {
          crowdFiredAtTick = t;
          break;
        }
      }
      expect(crowdFiredAtTick).toBe(SCORCH_HEXER_TELEGRAPH_TICKS);

      // Regression guard: ember-spitter (no turretHeatOnHit) behind stopY keeps its original cooldown
      const spitterSpec = makeAsherSpecFromDef(ASHLING_BY_ID['ember-spitter']!, 1);
      const spitterState = createSimState(6202, {
        totalTides: 1,
        enableUpgrades: false,
        maxHp: 500,
        tideProvider: makeStaticTideProvider(spitterSpec, { count: 1, laneX: [TURRET_X] }),
      });
      stepSim(spitterState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const spitter = spitterState.ashers[0]!;
      const spitterStopY = spitterState.world.defenseLineY - spitter.stopRange!;
      spitter.y = spitterStopY - 10;
      spitter.vy = spitter.speed;
      spitter.rangedCooldownTicks = 5;
      stepSim(spitterState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(spitter.y).toBeLessThan(spitterStopY);
      expect(spitter.rangedCooldownTicks).toBe(5);
    });
  });

  describe('13. Defensive edge-case guards (isOffspringInSpawnGrace + normalizeHp sub-cent sliver)', () => {
    it('rejects non-finite offspringSpawnTick (Infinity / NaN) so corrupted snapshots cannot grant permanent immunity', () => {
      const state = createSimState(6301, {
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 200,
          critChance: 0,
          projectileSpeed: 20_000,
          pierce: 2,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 0 },
        ),
      });

      const anchor = makeTestAsher({ id: 6399, x: 90, y: 260, hp: 9999, maxHp: 9999 });
      const infOffspring = makeTestAsher({
        id: 6301,
        kind: 'ash-mite',
        isOffspring: true,
        offspringSpawnTick: Number.POSITIVE_INFINITY,
        x: TURRET_X,
        y: 620,
        hp: 20,
        maxHp: 20,
      });
      const nanOffspring = makeTestAsher({
        id: 6302,
        kind: 'ash-mite',
        isOffspring: true,
        offspringSpawnTick: Number.NaN,
        x: TURRET_X,
        y: 560,
        hp: 20,
        maxHp: 20,
      });
      const finiteGraceOffspring = makeTestAsher({
        id: 6303,
        kind: 'ash-mite',
        isOffspring: true,
        offspringSpawnTick: state.tick + 1, // exact tick of the next stepSim call -> protected!
        x: TURRET_X,
        y: 520,
        hp: 20,
        maxHp: 20,
      });
      state.ashers.push(anchor, infOffspring, nanOffspring, finiteGraceOffspring);

      const evs = stepSim(state, { aimX: TURRET_X, aimY: 520, holdFire: true });
      expect(evs.some((e) => e.type === 'kill' && e.targetId === infOffspring.id)).toBe(true);
      expect(evs.some((e) => e.type === 'kill' && e.targetId === nanOffspring.id)).toBe(true);
      expect(evs.some((e) => e.type === 'hit' && e.targetId === finiteGraceOffspring.id)).toBe(
        false,
      );
      expect(finiteGraceOffspring.hp).toBe(20);
    });

    it('preserves positive surviving HP slivers (0.004 -> 0.01) in normalizeHp while still zeroing <= 1e-9 IEEE-754 phantom residue', () => {
      // Sub-cent positive slivers MUST survive at 0.01 instead of silently rounding to fatal 0
      expect(normalizeHp(0.004, 100)).toBe(0.01);
      expect(normalizeHp(0.0001, 100)).toBe(0.01);

      // IEEE-754 phantom residue (<= 1e-9) and exact zero MUST stay clean 0 (never -0)
      expect(normalizeHp(0.3 - 0.1 - 0.1 - 0.1, 100)).toBe(0);
      expect(normalizeHp(1e-12, 100)).toBe(0);
      expect(normalizeHp(0, 100)).toBe(0);
      expect(Object.is(normalizeHp(-0, 100), -0)).toBe(false);

      // Real stepSim check: turret with 1.004 HP taking 1.0 breach damage survives at 0.01 HP (combat, NOT defeat!)
      const state = createSimState(6302, {
        maxHp: 100,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 0 },
        ),
      });
      state.hp = 1.004;
      state.ashers.push(
        makeTestAsher({ id: 6398, x: 90, y: 260, hp: 9999, maxHp: 9999 }),
        makeTestAsher({
          id: 6310,
          kind: 'ember-spitter',
          archetype: 'spitter',
          x: TURRET_X,
          y: DEFENSE_LINE_Y - 240,
          stopRange: 240,
          rangedAttackIntervalTicks: 600,
          rangedCooldownTicks: 1,
          contactDamage: 1,
        }),
      );
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(state.hp).toBe(0.01);
      expect(state.phase).toBe('combat');
    });
  });

  describe('14. [R32-D2] Barrier-absorbed attack feedback, boss melee/barrage shake gate & silent-breach render cleanup', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    interface SceneR32Probe {
      sim: SimState;
      pointerDownLeft: boolean;
      breachFlashMs: number;
      breachFlashCooldownMs: number;
      defenseHpTrailHoldMs: number;
      tickPendingShakeMag: number;
      tickPendingShakeDurationMs: number;
      hitFlashController: HitFlashController;
      idStringCache: Map<number, string>;
      hpTrailMap: Map<number, { ratio: number; holdMs: number }>;
      particles: Array<{ active: boolean; kind: string }>;
      impactRings: Array<{ active: boolean }>;
      soundEngine: {
        playTurretHit: () => void;
        canSynthesize: () => boolean;
        consumeSimEvents: (events: readonly SimEvent[]) => void;
      };
      getEntityIdKey: (id: number) => string;
      consumeSimEvents: (events: readonly SimEvent[]) => boolean;
    }

    const createR32Scene = (search = '?seed=6405') => {
      vi.stubGlobal('window', {
        devicePixelRatio: 1,
        location: { search },
        addEventListener: () => {},
        removeEventListener: () => {},
      });
      vi.stubGlobal('document', {
        hidden: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      });
      const scene = new AshtideScene();
      scene.create();
      return { scene, s: scene as unknown as SceneR32Probe };
    };

    it('emits turret_hit (damage: 0, attackKind: barrage) when ventBarrierHp fully absorbs Veilcaster 3x2 barrage', () => {
      const veilSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-veilcaster']!, 1);
      const veilState = createSimState(6401, {
        totalTides: 1,
        maxHp: 500,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 9999,
          critChance: 0,
          projectileSpeed: 2400,
        },
        tideProvider: () => ({
          tide: 1,
          name: 'R32-D2 Veilcaster Barrier Test',
          isBossTide: true,
          intermissionTicks: 60,
          groups: [
            {
              spec: veilSpec,
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X],
            },
          ],
        }),
      });
      stepSim(veilState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const veilBoss = veilState.ashers.find((a) => a.isBoss)!;
      veilBoss.y = 450;
      veilBoss.entranceComplete = true;
      for (let t = 0; t < 15 && veilBoss.formIndex === 1; t += 1) {
        stepSim(veilState, { aimX: veilBoss.x, aimY: veilBoss.y, holdFire: t === 0 });
      }
      expect(veilBoss.formIndex).toBe(2);
      veilState.ashers = [veilBoss];
      veilBoss.phaseTransitionTicks = 0;
      veilBoss.y = DEFENSE_LINE_Y - (veilBoss.stopRange ?? 0);
      veilBoss.vy = 0;
      veilBoss.pressureCooldownTicks = 1;
      veilState.cardMods.ventBarrierHp = 10;
      veilState.cardMods.counterSalvoShots = 1;
      veilState.cardMods.counterSalvoDamageMult = 1;
      veilState.cardMods.counterSalvoCooldownTicks = 0;

      let veilBarrierEv: TurretHitEvent | undefined;
      let sawVeilBarrageTrigger = false;
      let sawVeilCounterSalvo = false;
      for (let t = 0; t < 80 && !sawVeilBarrageTrigger; t += 1) {
        const evs = stepSim(veilState, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (
          evs.some(
            (e) =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'ranged_barrage' &&
              e.phase === 'trigger',
          )
        ) {
          sawVeilBarrageTrigger = true;
          veilBarrierEv = evs.find(
            (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === veilBoss.id,
          );
          sawVeilCounterSalvo = evs.some((e) => e.type === 'hit' && e.isCounterSalvo === true);
        }
        if (veilState.ashers.length > 1) {
          veilState.ashers = veilState.ashers.filter((a) => a.isBoss);
        }
      }
      expect(sawVeilBarrageTrigger).toBe(true);
      expect(veilState.hp).toBe(500);
      expect(veilState.cardMods.ventBarrierHp).toBe(4);
      expect(veilState.tideState.breachedInTide).toBe(0);
      expect(veilState.tideState.hullLossInTide ?? 0).toBe(0);
      expect(sawVeilCounterSalvo).toBe(false);
      expect(veilBarrierEv).toBeDefined();
      expect(veilBarrierEv?.damage).toBe(0);
      expect(veilBarrierEv?.attackKind).toBe('barrage');
      expect(veilBarrierEv?.remainingHp).toBe(500);
    });

    it('emits turret_hit (damage: 0, attackKind: barrage) when Aegis blocks 1 bolt of Ashencrown 4x3 barrage and ventBarrierHp absorbs the remaining 3 bolts', () => {
      const crownSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-ashencrown']!, 1);
      const crownState = createSimState(6402, {
        totalTides: 1,
        maxHp: 500,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 99999,
          critChance: 0,
          projectileSpeed: 2400,
        },
        tideProvider: () => ({
          tide: 20,
          name: 'R32-D2 Ashencrown Aegis+Barrier Test',
          isBossTide: true,
          intermissionTicks: 60,
          groups: [
            {
              spec: crownSpec,
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X],
            },
          ],
        }),
      });
      stepSim(crownState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const crownBoss = crownState.ashers.find((a) => a.isBoss)!;
      crownBoss.x = TURRET_X;
      crownBoss.y = 320;
      crownBoss.entranceComplete = true;
      crownBoss.phase1SummonTriggered = true;
      crownBoss.shield = 0;
      for (let t = 0; t < 15 && crownBoss.formIndex < 2; t += 1) {
        stepSim(crownState, { aimX: crownBoss.x, aimY: crownBoss.y, holdFire: t === 0 });
      }
      expect(crownBoss.formIndex).toBe(2);
      crownState.ashers = [crownBoss];
      crownBoss.phaseTransitionTicks = 0;
      crownBoss.y = 500;
      crownBoss.pressureCooldownTicks = 1;
      crownState.cardMods.aegisRechargeSec = 8.5;
      crownState.cardMods.aegisReady = true;
      crownState.cardMods.aegisCooldownTicks = 0;
      crownState.cardMods.ventBarrierHp = 12;
      crownState.cardMods.counterSalvoShots = 1;
      crownState.cardMods.counterSalvoDamageMult = 1;
      crownState.cardMods.counterSalvoCooldownTicks = 0;

      let crownBarrierEv: TurretHitEvent | undefined;
      let sawCrownBarrageTrigger = false;
      let sawCrownCounterSalvo = false;
      for (let t = 0; t < 80 && !sawCrownBarrageTrigger; t += 1) {
        const evs = stepSim(crownState, { aimX: TURRET_X, aimY: 200, holdFire: false });
        if (
          evs.some(
            (e) =>
              e.type === 'boss_ability' &&
              e.abilityKind === 'ranged_barrage' &&
              e.phase === 'trigger',
          )
        ) {
          sawCrownBarrageTrigger = true;
          crownBarrierEv = evs.find(
            (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === crownBoss.id,
          );
          sawCrownCounterSalvo = evs.some((e) => e.type === 'hit' && e.isCounterSalvo === true);
        }
        if (crownState.ashers.length > 1) {
          crownState.ashers = crownState.ashers.filter((a) => a.isBoss);
        }
      }
      expect(sawCrownBarrageTrigger).toBe(true);
      expect(crownState.hp).toBe(500);
      expect(crownState.cardMods.aegisReady).toBe(false);
      expect(crownState.cardMods.ventBarrierHp).toBe(3); // 12 - 9 absorbed after Aegis blocked 1 of 4 bolts
      expect(crownState.tideState.breachedInTide).toBe(0);
      expect(sawCrownCounterSalvo).toBe(false);
      expect(crownBarrierEv).toBeDefined();
      expect(crownBarrierEv?.damage).toBe(0);
      expect(crownBarrierEv?.attackKind).toBe('barrage');
      expect(crownBarrierEv?.remainingHp).toBe(500);
    });

    it('emits turret_hit (damage: 0, attackKind: melee) when ventBarrierHp fully absorbs Ironspine Boss melee strike', () => {
      const ironSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-ironspine']!, 1);
      const meleeState = createSimState(6403, {
        totalTides: 1,
        maxHp: 500,
        enableUpgrades: false,
        tideProvider: () => ({
          tide: 5,
          name: 'R32-D2 Ironspine Melee Barrier Test',
          isBossTide: true,
          intermissionTicks: 60,
          groups: [
            {
              spec: ironSpec,
              count: 1,
              spawnIntervalTicks: 1,
              startDelayTicks: 0,
              laneX: [TURRET_X],
            },
          ],
        }),
      });
      stepSim(meleeState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const ironBoss = meleeState.ashers.find((a) => a.isBoss)!;
      ironBoss.entranceComplete = true;
      ironBoss.phaseTransitionTicks = 0;
      ironBoss.stopRange = 0;
      ironBoss.y = DEFENSE_LINE_Y;
      ironBoss.vy = 0;
      ironBoss.meleeAttackCooldownTicks = 1;
      const meleeDmg = ironBoss.contactDamage;
      expect(meleeDmg).toBeGreaterThan(0);
      meleeState.cardMods.ventBarrierHp = meleeDmg + 10;
      meleeState.cardMods.counterSalvoShots = 1;
      meleeState.cardMods.counterSalvoDamageMult = 1;
      meleeState.cardMods.counterSalvoCooldownTicks = 0;

      const meleeEvs = stepSim(meleeState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(meleeState.hp).toBe(500);
      expect(meleeState.cardMods.ventBarrierHp).toBe(10);
      expect(meleeState.tideState.breachedInTide).toBe(0);
      expect(meleeEvs.some((e) => e.type === 'hit' && e.isCounterSalvo === true)).toBe(false);
      const meleeHitEv = meleeEvs.find(
        (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === ironBoss.id,
      );
      expect(meleeHitEv).toBeDefined();
      expect(meleeHitEv?.damage).toBe(0);
      expect(meleeHitEv?.attackKind).toBe('melee');
    });

    it('emits turret_hit (damage: 0, attackKind: breach) for ventBarrierHp-absorbed slag-aegis breach while strictly preserving Aegis zero-event contract', () => {
      const aegisSpec = makeAsherSpecFromDef(EXPANSION_ASHLING_BY_ID['slag-aegis']!, 1);
      const draggerSpec = makeAsherSpecFromDef(ASHLING_BY_ID['ash-dragger']!, 1);
      const breachState = createSimState(6404, {
        totalTides: 1,
        maxHp: 500,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 0 },
        ),
      });
      const anchor = makeTestAsher({ id: 6490, x: 90, y: 260, hp: 9999, maxHp: 9999 });
      const slagAegis = makeTestAsher({
        id: 6491,
        kind: aegisSpec.id,
        name: aegisSpec.name,
        archetype: 'armored',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 0.5,
        radius: aegisSpec.radius,
        speed: aegisSpec.speed,
        vy: aegisSpec.speed,
        hp: aegisSpec.maxHp,
        maxHp: aegisSpec.maxHp,
        shield: aegisSpec.maxShield ?? 0,
        maxShield: aegisSpec.maxShield ?? 0,
        contactDamage: aegisSpec.contactDamage,
      });
      breachState.ashers.push(anchor, slagAegis);
      breachState.cardMods.ventBarrierHp = aegisSpec.contactDamage + 9;
      breachState.cardMods.counterSalvoShots = 1;
      breachState.cardMods.counterSalvoDamageMult = 1;
      breachState.cardMods.counterSalvoCooldownTicks = 0;

      const breachEvs = stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(breachState.hp).toBe(500);
      expect(breachState.cardMods.ventBarrierHp).toBe(9);
      expect(breachState.tideState.breachedInTide).toBe(0);
      expect(breachState.ashers.some((a) => a.id === slagAegis.id)).toBe(false);
      expect(breachEvs.some((e) => e.type === 'hit' && e.isCounterSalvo === true)).toBe(false);
      const breachHitEv = breachEvs.find(
        (e): e is TurretHitEvent => e.type === 'turret_hit' && e.targetId === slagAegis.id,
      );
      expect(breachHitEv).toBeDefined();
      expect(breachHitEv?.damage).toBe(0);
      expect(breachHitEv?.attackKind).toBe('breach');

      // CRITICAL INVARIANT: Single-hit aegisReady blocking non-volatile ash-dragger
      // MUST still emit ZERO turret_hit events and leave ventBarrierHp untouched!
      breachState.cardMods.aegisRechargeSec = 10;
      breachState.cardMods.aegisReady = true;
      breachState.cardMods.aegisCooldownTicks = 0;
      const blockedDragger = makeTestAsher({
        id: 6492,
        kind: draggerSpec.id,
        name: draggerSpec.name,
        x: TURRET_X + 30,
        y: DEFENSE_LINE_Y - 0.5,
        speed: draggerSpec.speed,
        vy: draggerSpec.speed,
        contactDamage: draggerSpec.contactDamage,
      });
      breachState.ashers.push(blockedDragger);
      const aegisDraggerEvs = stepSim(breachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(breachState.cardMods.aegisReady).toBe(false);
      expect(breachState.cardMods.ventBarrierHp).toBe(9);
      expect(breachState.ashers.some((a) => a.id === blockedDragger.id)).toBe(false);
      expect(aegisDraggerEvs.some((e) => e.type === 'turret_hit')).toBe(false);
    });

    it('gates AshtideScene boss melee & barrage shake on dealtHullDamage while keeping impact rings/sparks and suppressing zero-damage hull klaxon', () => {
      const { scene, s } = createR32Scene('?seed=6405');
      const canSynthSpy = vi.spyOn(s.soundEngine, 'canSynthesize').mockReturnValue(true);
      const playTurretHitSpy = vi.spyOn(s.soundEngine, 'playTurretHit').mockImplementation(() => {});
      const audioEventsSpy = vi.spyOn(s.soundEngine, 'consumeSimEvents');

      try {
        const bossId = 7401;
        s.sim.ashers = [
          makeTestAsher({
            id: bossId,
            kind: 'tidebringer-ironspine',
            name: '铁脊执潮者',
            archetype: 'warden',
            x: TURRET_X,
            y: DEFENSE_LINE_Y,
            radius: 44,
            hp: 1000,
            maxHp: 1000,
            isBoss: true,
            formIndex: 1,
            tidebringerId: 'tidebringer-ironspine',
          }),
        ];
        for (const p of s.particles) p.active = false;
        for (const r of s.impactRings) r.active = false;
        s.breachFlashMs = 0;
        s.breachFlashCooldownMs = 0;
        s.defenseHpTrailHoldMs = 0;
        playTurretHitSpy.mockClear();
        audioEventsSpy.mockClear();

        // Boss melee (damage: 0 -> barrier absorbed): 2.1px / 130ms shake, rings + sparks, 0 hull klaxon, 0 red flash
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 10,
            targetId: bossId,
            damage: 0,
            remainingHp: s.sim.hp,
            sourceX: TURRET_X,
            sourceY: DEFENSE_LINE_Y,
            attackKind: 'melee',
          },
        ]);
        expect(s.tickPendingShakeMag).toBeCloseTo(2.1, 5);
        expect(s.tickPendingShakeMag).toBeLessThan(SHAKE_IMPULSE_PRESETS.turret_hit.magnitude);
        expect(s.tickPendingShakeDurationMs).toBe(130);
        expect(s.breachFlashMs).toBe(0);
        expect(s.defenseHpTrailHoldMs).toBe(0);
        expect(audioEventsSpy).toHaveBeenCalledWith([]);
        expect(playTurretHitSpy).not.toHaveBeenCalled();
        expect(s.impactRings.some((r) => r.active)).toBe(true);
        expect(s.particles.filter((p) => p.active).length).toBeGreaterThanOrEqual(10);

        // Boss melee (damage: 24 -> hull hit): full turret_hit preset (5.8px / 205ms), red flash & hull klaxon
        playTurretHitSpy.mockClear();
        audioEventsSpy.mockClear();
        s.breachFlashMs = 0;
        s.breachFlashCooldownMs = 0;
        s.defenseHpTrailHoldMs = 0;
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 11,
            targetId: bossId,
            damage: 24,
            remainingHp: Math.max(1, s.sim.hp - 24),
            sourceX: TURRET_X,
            sourceY: DEFENSE_LINE_Y,
            attackKind: 'melee',
          },
        ]);
        expect(s.tickPendingShakeMag).toBeCloseTo(SHAKE_IMPULSE_PRESETS.turret_hit.magnitude, 5);
        expect(s.tickPendingShakeDurationMs).toBe(SHAKE_IMPULSE_PRESETS.turret_hit.durationMs);
        expect(s.breachFlashMs).toBeGreaterThan(0);
        expect(s.defenseHpTrailHoldMs).toBeGreaterThan(0);
        expect(playTurretHitSpy).toHaveBeenCalledTimes(1);

        // Boss barrage (damage: 0 -> barrier absorbed): lighter 1.8px / 130ms shake, 3-lane rings + sparks, 0 hull klaxon
        for (const p of s.particles) p.active = false;
        for (const r of s.impactRings) r.active = false;
        s.breachFlashMs = 0;
        s.breachFlashCooldownMs = 0;
        s.defenseHpTrailHoldMs = 0;
        playTurretHitSpy.mockClear();
        audioEventsSpy.mockClear();

        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 12,
            targetId: bossId,
            damage: 0,
            remainingHp: s.sim.hp,
            sourceX: TURRET_X,
            sourceY: 420,
            attackKind: 'barrage',
          },
        ]);
        expect(s.tickPendingShakeMag).toBeCloseTo(1.8, 5);
        expect(s.tickPendingShakeDurationMs).toBe(130);
        expect(s.breachFlashMs).toBe(0);
        expect(s.defenseHpTrailHoldMs).toBe(0);
        expect(audioEventsSpy).toHaveBeenCalledWith([]);
        expect(playTurretHitSpy).not.toHaveBeenCalled();
        expect(s.impactRings.filter((r) => r.active).length).toBeGreaterThanOrEqual(3);
        expect(s.particles.filter((p) => p.active).length).toBeGreaterThanOrEqual(12);

        // Boss barrage (damage: 6 -> hull hit): 2.8px / 150ms shake, red flash & hull klaxon
        playTurretHitSpy.mockClear();
        audioEventsSpy.mockClear();
        s.breachFlashMs = 0;
        s.breachFlashCooldownMs = 0;
        s.defenseHpTrailHoldMs = 0;
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 13,
            targetId: bossId,
            damage: 6,
            remainingHp: Math.max(1, s.sim.hp - 6),
            sourceX: TURRET_X,
            sourceY: 420,
            attackKind: 'barrage',
          },
        ]);
        expect(s.tickPendingShakeMag).toBeCloseTo(2.8, 5);
        expect(s.tickPendingShakeDurationMs).toBe(150);
        expect(s.breachFlashMs).toBeGreaterThan(0);
        expect(playTurretHitSpy).toHaveBeenCalledTimes(1);
      } finally {
        canSynthSpy.mockRestore();
        audioEventsSpy.mockRestore();
        playTurretHitSpy.mockRestore();
        scene.events.emit('shutdown');
      }
    });

    it('shatters barrier-absorbed slag-aegis breach and cleans hitFlashController/idStringCache/hpTrailMap immediately', () => {
      const { scene, s } = createR32Scene('?seed=6406');
      const canSynthSpy = vi.spyOn(s.soundEngine, 'canSynthesize').mockReturnValue(true);
      const playTurretHitSpy = vi.spyOn(s.soundEngine, 'playTurretHit').mockImplementation(() => {});
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        const aegisSpec = makeAsherSpecFromDef(EXPANSION_ASHLING_BY_ID['slag-aegis']!, 1);
        s.pointerDownLeft = false;
        s.sim = createSimState(6406, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 500,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 0 },
          ),
        });
        const keepAliveAnchor = makeTestAsher({ id: 7490, x: 90, y: 260, hp: 9999, maxHp: 9999 });
        const barrierBreacher = makeTestAsher({
          id: 7491,
          kind: aegisSpec.id,
          name: aegisSpec.name,
          archetype: 'armored',
          x: TURRET_X,
          y: DEFENSE_LINE_Y - 0.5,
          radius: aegisSpec.radius,
          speed: aegisSpec.speed,
          vy: aegisSpec.speed,
          hp: aegisSpec.maxHp,
          maxHp: aegisSpec.maxHp,
          shield: aegisSpec.maxShield ?? 0,
          maxShield: aegisSpec.maxShield ?? 0,
          contactDamage: aegisSpec.contactDamage,
        });
        s.sim.ashers.push(keepAliveAnchor, barrierBreacher);
        s.sim.cardMods.ventBarrierHp = aegisSpec.contactDamage + 9;
        s.idStringCache.clear();
        s.hpTrailMap.clear();
        s.hitFlashController.reset();
        const barrierKey = s.getEntityIdKey(barrierBreacher.id);
        s.hitFlashController.trigger(barrierKey, 0.95, true);
        s.hpTrailMap.set(barrierBreacher.id, { ratio: 1, holdMs: 220 });
        for (const p of s.particles) p.active = false;
        s.breachFlashMs = 0;
        s.breachFlashCooldownMs = 0;
        s.defenseHpTrailHoldMs = 0;
        playTurretHitSpy.mockClear();

        scene.update(100, fixedDtMs);
        expect(s.sim.hp).toBe(500);
        expect(s.sim.cardMods.ventBarrierHp).toBe(9);
        expect(s.sim.ashers.some((a) => a.id === barrierBreacher.id)).toBe(false);
        expect(s.breachFlashMs).toBe(0);
        expect(s.defenseHpTrailHoldMs).toBe(0);
        expect(playTurretHitSpy).not.toHaveBeenCalled();
        expect(s.particles.filter((p) => p.active && p.kind === 'shard').length).toBeGreaterThanOrEqual(
          10,
        );
        expect(s.hitFlashController.getFlashState(barrierKey).active).toBe(false);
        expect(s.idStringCache.has(barrierBreacher.id)).toBe(false);
        expect(s.hpTrailMap.has(barrierBreacher.id)).toBe(false);
      } finally {
        canSynthSpy.mockRestore();
        playTurretHitSpy.mockRestore();
        scene.events.emit('shutdown');
      }
    });

    it('immediately prunes hitFlashController/idStringCache/hpTrailMap on Aegis-blocked non-volatile ash-dragger breach without altering the Aegis zero-event sim contract', () => {
      const { scene, s } = createR32Scene('?seed=6407');
      const canSynthSpy = vi.spyOn(s.soundEngine, 'canSynthesize').mockReturnValue(true);
      const playTurretHitSpy = vi.spyOn(s.soundEngine, 'playTurretHit').mockImplementation(() => {});
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        const draggerSpec = makeAsherSpecFromDef(ASHLING_BY_ID['ash-dragger']!, 1);
        s.pointerDownLeft = false;
        s.sim = createSimState(6407, {
          totalTides: 1,
          enableUpgrades: false,
          maxHp: 500,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 0 },
          ),
        });
        const keepAliveAnchor = makeTestAsher({ id: 7490, x: 90, y: 260, hp: 9999, maxHp: 9999 });
        const aegisBreacher = makeTestAsher({
          id: 7492,
          kind: draggerSpec.id,
          name: draggerSpec.name,
          x: TURRET_X + 20,
          y: DEFENSE_LINE_Y - 0.5,
          speed: draggerSpec.speed,
          vy: draggerSpec.speed,
          contactDamage: draggerSpec.contactDamage,
        });
        s.sim.ashers.push(keepAliveAnchor, aegisBreacher);
        s.sim.cardMods.aegisRechargeSec = 10;
        s.sim.cardMods.aegisReady = true;
        s.sim.cardMods.aegisCooldownTicks = 0;
        s.sim.cardMods.ventBarrierHp = 9;
        // Keep anchor uncached in idStringCache so idStringCache.size (1) === liveAsherCount (1) after breach!
        s.idStringCache.clear();
        s.hpTrailMap.clear();
        s.hitFlashController.reset();
        const aegisDraggerKey = s.getEntityIdKey(aegisBreacher.id);
        s.hitFlashController.trigger(aegisDraggerKey, 0.1, false);
        s.hpTrailMap.set(aegisBreacher.id, { ratio: 0.8, holdMs: 200 });
        playTurretHitSpy.mockClear();

        scene.update(120, fixedDtMs);
        expect(s.sim.hp).toBe(500);
        expect(s.sim.cardMods.aegisReady).toBe(false);
        expect(s.sim.cardMods.ventBarrierHp).toBe(9);
        expect(s.sim.ashers.some((a) => a.id === aegisBreacher.id)).toBe(false);
        expect(s.sim.lastEvents.some((e) => e.type === 'turret_hit')).toBe(false);
        expect(playTurretHitSpy).not.toHaveBeenCalled();
        expect(s.hpTrailMap.has(aegisBreacher.id)).toBe(false);
        expect(s.idStringCache.has(aegisBreacher.id)).toBe(false);
        expect(s.hitFlashController.getFlashState(aegisDraggerKey).active).toBe(false);
      } finally {
        canSynthSpy.mockRestore();
        playTurretHitSpy.mockRestore();
        scene.events.emit('shutdown');
      }
    });
  });

  describe('[R34-D5] Zero-GC hoisted projExpansionCallbacks in stepProjectilesAndDamageBody', () => {
    function runBatch1All10Scenario(
      turretId: 'ridgebreaker' | 'cinderlob' | 'tidereel',
      seed: number,
    ): {
      readonly hash: string;
      readonly kills: number;
      readonly appliedCount: number;
      readonly eventTypes: Readonly<Record<string, number>>;
      readonly eventLog: readonly string[];
    } {
      const draggerSpec = makeAsherSpecFromDef(ASHLING_BY_ID['ash-dragger']!, 2);
      const huskSpec = makeAsherSpecFromDef(ASHLING_BY_ID['fissure-husk']!, 2);
      const state = createSimState(seed, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID[turretId]),
        totalTides: 10,
        enableUpgrades: false,
        includeExpansionCards: true,
        maxHp: 500,
        tideProvider: (tide) => ({
          tide,
          name: 'R34-D5',
          isBossTide: false,
          intermissionTicks: 0,
          groups: [
            {
              spec: huskSpec,
              count: 12,
              spawnIntervalTicks: 10,
              startDelayTicks: 0,
              laneX: [210, 270, 330],
            },
            {
              spec: draggerSpec,
              count: 28,
              spawnIntervalTicks: 6,
              startDelayTicks: 2,
              laneX: [170, 220, 270, 320, 370],
            },
          ],
        }),
      });
      state.tide = 10;
      let appliedCount = 0;
      const batch1Cards = EXPANSION_UPGRADE_CARDS.slice(0, 10);
      for (const card of batch1Cards) {
        if (applyUpgradeCard(state, card.id, ALL_IMPLEMENTED_UPGRADE_CARDS)) {
          appliedCount += 1;
        }
      }
      const eventTypes: Record<string, number> = {};
      const eventLog: string[] = [];
      for (let t = 0; t < 480; t += 1) {
        let target: Asher | null = null;
        for (const a of state.ashers) {
          if (a.hp > 0 && a.y > 85 && (target === null || a.y > target.y)) {
            target = a;
          }
        }
        const aimWall = t % 50 >= 20 && t % 50 < 28;
        const aimX = aimWall ? state.world.roadRight - 2 : (target ? target.x : TURRET_X);
        const aimY = aimWall ? 520 : (target ? target.y : 220);
        const throttleDelta = t % 40 === 10 ? 1 : t % 40 === 25 ? -1 : 0;
        const evs = stepSim(state, { aimX, aimY, holdFire: t % 60 < 52, throttleDelta });
        for (const e of evs) {
          eventTypes[e.type] = (eventTypes[e.type] ?? 0) + 1;
          eventLog.push(`${e.tick}:${e.type}`);
        }
      }
      return {
        hash: hashSimState(state),
        kills: state.kills,
        appliedCount,
        eventTypes,
        eventLog,
      };
    }

    it('reuses a single module-scoped ExpansionDamageCallbacks identity across ticks and deliveries with zero per-tick object/closure allocation', () => {
      // A. Runtime reference-identity proof across multiple ticks & delivery types (ballistic, mortar, returning_blade)
      const hitCbSpy = vi.spyOn(cardsExpansion, 'onMainHitAsherExpansion');
      const pylonCbSpy = vi.spyOn(cardsExpansion, 'checkProjectilePylonRelayExpansion');
      const mortarCbSpy = vi.spyOn(cardsExpansion, 'checkMortarPylonRelayExpansion');
      const killedCbSpy = vi.spyOn(cardsExpansion, 'onAsherKilledExpansion');
      try {
        runBatch1All10Scenario('ridgebreaker', 34051);
        runBatch1All10Scenario('cinderlob', 34052);
        runBatch1All10Scenario('tidereel', 34053);

        // Exclude non-projectile kills (e.g. deployables / burn zones using DEFAULT_EXPANSION_CALLBACKS)
        // by verifying all callbacks passed directly by stepProjectilesAndDamageBody share ONE object identity.
        const projDirectCbs: cardsExpansion.ExpansionDamageCallbacks[] = [
          ...hitCbSpy.mock.calls.map((c) => c[7]),
          ...pylonCbSpy.mock.calls.map((c) => c[3]),
          ...mortarCbSpy.mock.calls.map((c) => c[6]),
        ];
        expect(hitCbSpy.mock.calls.length).toBeGreaterThan(20);
        expect(pylonCbSpy.mock.calls.length).toBeGreaterThan(20);
        expect(mortarCbSpy.mock.calls.length).toBeGreaterThan(3);
        expect(killedCbSpy.mock.calls.length).toBeGreaterThan(20);

        const uniqueCbObjects = new Set(projDirectCbs);
        expect(uniqueCbObjects.size).toBe(1);
        const first = projDirectCbs[0]!;
        for (const cb of projDirectCbs) {
          expect(cb).toBe(first);
          expect(cb.applyDamage).toBe(first.applyDamage);
          expect(cb.queueKnockback).toBe(first.queueKnockback);
          expect(cb.applyImmediateKnockback).toBe(first.applyImmediateKnockback);
          expect(cb.markAsherKilled).toBe(first.markAsherKilled);
          expect(cb.syncGridAdditions).toBe(first.syncGridAdditions);
        }
        // Kills occurring inside stepProjectilesAndDamageBody must also receive that exact hoisted object
        // (never a newly allocated per-tick callback object).
        const projKillCbs = killedCbSpy.mock.calls
          .map((c) => c[6])
          .filter((cb) => cb.queueKnockback !== undefined);
        expect(projKillCbs.length).toBeGreaterThan(20);
        for (const cb of projKillCbs) {
          expect(cb).toBe(first);
        }
      } finally {
        hitCbSpy.mockRestore();
        pylonCbSpy.mockRestore();
        mortarCbSpy.mockRestore();
        killedCbSpy.mockRestore();
      }

      // B. Static source verification: stepProjectilesAndDamageBody must not allocate a per-tick callbacks object literal
      const engineSrc = readFileSync(resolve(process.cwd(), 'src/sim/engine.ts'), 'utf8');
      const bodyStart = engineSrc.indexOf('function stepProjectilesAndDamageBody(');
      const bodyEnd = engineSrc.indexOf('function canStationaryLateralSeparate(', bodyStart + 1);
      expect(bodyStart).toBeGreaterThan(-1);
      expect(bodyEnd).toBeGreaterThan(bodyStart);
      const bodySrc = engineSrc.slice(bodyStart, bodyEnd);
      expect(bodySrc).not.toMatch(/const\s+projExpansionCallbacks\s*:\s*ExpansionDamageCallbacks\s*=\s*\{/);
      expect(bodySrc).toContain('PROJ_EXPANSION_CALLBACKS');

      const wrapperStart = engineSrc.indexOf('function stepProjectilesAndDamage(');
      const wrapperEnd = engineSrc.indexOf('function stepProjectilesAndDamageBody(', wrapperStart + 1);
      expect(wrapperStart).toBeGreaterThan(-1);
      expect(wrapperEnd).toBeGreaterThan(wrapperStart);
      const wrapperSrc = engineSrc.slice(wrapperStart, wrapperEnd);
      expect(wrapperSrc).toContain('projExpStateScratch');
      expect(wrapperSrc).toContain('projExpEventsScratch');
      expect(wrapperSrc).toContain('projExpAnyAsherKilled');
      expect(wrapperSrc).toContain('projExpPendingCandidateRevalidate');
      expect(wrapperSrc).toContain('finally');
    });

    it('preserves bit-identical determinism across all 10 Batch 1 expansion cards and recovers cleanly after a mid-tick exception', () => {
      // Twin-replay bit-identical determinism across Batch 1 cards (decoupled from Batch 1 balance hashes)
      const r1 = runBatch1All10Scenario('ridgebreaker', 34051);
      const r2 = runBatch1All10Scenario('ridgebreaker', 34051);
      expect(r1.appliedCount).toBe(9);
      expect(r1.eventTypes.guardrail_bounce ?? 0).toBeGreaterThan(0);
      expect(r1.eventTypes.arc_chain ?? 0).toBeGreaterThan(0);
      expect(r1.eventTypes.overkill_blast ?? 0).toBeGreaterThan(0);
      expect(r1.eventTypes.ember_detonate ?? 0).toBeGreaterThan(0);
      expect(r1.eventTypes.shield_discharge ?? 0).toBeGreaterThan(0);
      expect(r1.eventTypes.deployable_spawn ?? 0).toBeGreaterThan(0);
      expect(r1.hash).toMatch(/^[0-9a-f]{8}$/);
      expect(r2.hash).toBe(r1.hash);
      expect(r2.eventLog).toEqual(r1.eventLog);

      const c1 = runBatch1All10Scenario('cinderlob', 34052);
      const c2 = runBatch1All10Scenario('cinderlob', 34052);
      expect(c1.eventTypes.mortar_detonate ?? 0).toBeGreaterThan(0);
      expect(c1.eventTypes.arc_chain ?? 0).toBeGreaterThan(0);
      expect(c1.hash).toMatch(/^[0-9a-f]{8}$/);
      expect(c2.hash).toBe(c1.hash);
      expect(c2.eventLog).toEqual(c1.eventLog);

      const t1 = runBatch1All10Scenario('tidereel', 34053);
      const t2 = runBatch1All10Scenario('tidereel', 34053);
      expect(t1.eventTypes.arc_chain ?? 0).toBeGreaterThan(0);
      expect(t1.eventTypes.overkill_blast ?? 0).toBeGreaterThan(0);
      expect(t1.hash).toMatch(/^[0-9a-f]{8}$/);
      expect(t2.hash).toBe(t1.hash);
      expect(t2.eventLog).toEqual(t1.eventLog);

      // Exception safety: a throw inside stepProjectilesAndDamageBody must restore scratch state via finally
      const boomSpy = vi
        .spyOn(cardsExpansion, 'onMainHitAsherExpansion')
        .mockImplementationOnce(() => {
          throw new Error('synthetic mid-tick expansion throw');
        });
      try {
        expect(() => runBatch1All10Scenario('ridgebreaker', 34051)).toThrow(
          'synthetic mid-tick expansion throw',
        );
      } finally {
        boomSpy.mockRestore();
      }

      // Immediately after the thrown tick, a fresh run must remain 100% bit-identical (zero leaked scratch flags/refs)
      const afterThrow = runBatch1All10Scenario('ridgebreaker', 34051);
      expect(afterThrow.hash).toBe(r1.hash);
      expect(afterThrow.eventLog).toEqual(r1.eventLog);
    });
  });

  describe('15. [Core Tactile Feel] 120ms Shot-Input Buffer, Quick-Tap Overheat Misfire & Cool-Ready Muzzle Ring', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    interface SceneTactileProbe {
      sim: SimState;
      accessibility: AccessibilitySettings;
      armoryOpen: boolean;
      pointerDownLeft: boolean;
      pointerDownRight: boolean;
      leftClickBuffered: boolean;
      leftClickBufferMs: number;
      overheatMisfireTapMs: number;
      overheatMisfireCooldownMs: number;
      overheatMisfireTwitchMs: number;
      tickPendingShakeMag: number;
      spaceKey: { isDown: boolean; emit: (ev: string, ...args: unknown[]) => void };
      input: { emit: (ev: string, ...args: unknown[]) => void };
      cameraShake: { addImpulse: (...args: unknown[]) => void };
      fxGfx: {
        clear: () => void;
        recordTriangles: boolean;
        triangles: Array<{
          x0: number;
          y0: number;
          x1: number;
          y1: number;
          x2: number;
          y2: number;
          color: number;
          alpha: number;
        }>;
      };
      particles: Array<{ active: boolean; kind: string }>;
      impactRings: Array<{
        active: boolean;
        x: number;
        y: number;
        startRadius: number;
        endRadius: number;
        color: number;
        alpha: number;
        lifeMs: number;
        elapsedMs: number;
      }>;
      soundEngine: {
        canSynthesize: () => boolean;
        playOverheat: (entered: boolean) => boolean;
        playOverheatMisfireClick: () => boolean;
      };
      consumeSimEvents: (events: readonly SimEvent[]) => boolean;
      renderWorld: (alpha: number) => void;
      openArmory: (inputLockMs?: number) => void;
      startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
      enterUpgradePhase: () => void;
      freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
    }

    const createTactileScene = (search = '?seed=6501') => {
      const windowListeners = new Map<string, Set<(...args: unknown[]) => void>>();
      vi.stubGlobal('window', {
        devicePixelRatio: 1,
        location: { search },
        addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
          let set = windowListeners.get(ev);
          if (!set) {
            set = new Set();
            windowListeners.set(ev, set);
          }
          set.add(fn);
        },
        removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
          windowListeners.get(ev)?.delete(fn);
        },
      });
      vi.stubGlobal('document', {
        hidden: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      });
      const emitWindow = (ev: string, ...args: unknown[]) => {
        for (const fn of windowListeners.get(ev) ?? []) {
          fn(...args);
        }
      };
      const scene = new AshtideScene();
      scene.create();
      return { scene, s: scene as unknown as SceneTactileProbe, emitWindow };
    };

    const makeMousePointer = (
      x: number,
      y: number,
      button: 0 | 2,
      leftDown: boolean,
      rightDown = false,
      wasCanceled = false,
    ) => ({
      id: 0,
      x,
      y,
      button,
      wasTouch: false,
      wasCanceled,
      pointerType: 'mouse',
      isDown: leftDown || rightDown,
      leftButtonDown: () => leftDown,
      rightButtonDown: () => rightDown,
    });

    const makeTouchPointer = (
      id: number,
      x: number,
      y: number,
      isDown: boolean,
      wasCanceled = false,
    ) => ({
      id,
      x,
      y,
      button: 0,
      wasTouch: true,
      wasCanceled,
      pointerType: 'touch',
      isDown,
      leftButtonDown: () => isDown,
      rightButtonDown: () => false,
    });

    it('buffers late-reload taps <= 120ms across heavy cannons (ridgebreaker/cinderlob/mawbore/ashlance/tidereel), consumes after 1 shot on rapid ashrain, expires > 120ms taps, and clears cleanly across all cancels/phases', () => {
      const { scene, s, emitWindow } = createTactileScene('?seed=6501');
      const fixedDtMs = 1000 / TICK_RATE;

      const makeSilentCombatSim = (
        turretId: 'ridgebreaker' | 'cinderlob' | 'mawbore' | 'ashlance' | 'tidereel' | 'ashrain',
        seed: number,
      ) => {
        const def = TURRET_BY_ID[turretId]!;
        const sim = createSimState(seed, {
          ...turretDefToCreateSimOptions(def),
          totalTides: 1,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 1, startDelayTicks: 9999 },
          ),
        });
        sim.phase = 'combat';
        sim.ashers = [];
        sim.turret.heat = 0;
        sim.turret.overheated = false;
        sim.turret.shotsFired = 0;
        return sim;
      };

      try {
        let nowMs = 100;

        // 1. Heavy cannons: quick tap 80ms before fireCooldown hits 0 fires EXACTLY 1 shot on Tick 5 (83.33ms) and consumes buffer
        const heavyIds = ['ridgebreaker', 'cinderlob', 'mawbore', 'ashlance', 'tidereel'] as const;
        for (let idx = 0; idx < heavyIds.length; idx += 1) {
          const turretId = heavyIds[idx]!;
          s.sim = makeSilentCombatSim(turretId, 6501 + idx);
          s.sim.turret.fireCooldown = 0.08; // 80ms -> ready on Tick 5 (83.33ms)

          s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true));
          s.input.emit('pointerup', makeMousePointer(270, 400, 0, false));
          expect(s.pointerDownLeft).toBe(false);
          expect(s.leftClickBuffered, `${turretId}: buffer armed`).toBe(true);

          for (let i = 0; i < 4; i += 1) {
            nowMs += fixedDtMs;
            scene.update(nowMs, fixedDtMs);
            expect(s.sim.turret.shotsFired, `${turretId} tick ${i + 1}`).toBe(0);
            expect(s.leftClickBuffered, `${turretId} tick ${i + 1} armed`).toBe(true);
          }

          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
          expect(s.sim.turret.shotsFired, `${turretId} ready tick fires`).toBe(1);
          expect(s.leftClickBuffered, `${turretId} consumed immediately`).toBe(false);

          // Advance past a full reload cycle (900ms > cinderlob 862ms): MUST stay at exactly 1 shot (never 2!)
          for (let i = 0; i < 54; i += 1) {
            nowMs += fixedDtMs;
            scene.update(nowMs, fixedDtMs);
          }
          expect(s.sim.turret.shotsFired, `${turretId} single tap never fires 2 shots`).toBe(1);
        }

        // 2. Rapid cannon (ashrain, 112ms < 120ms cycle): single tap fires exactly 1 shot and never spills into a 2nd shot
        s.sim = makeSilentCombatSim('ashrain', 6510);
        s.sim.turret.fireCooldown = 0;
        s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 400, 0, false));
        for (let i = 0; i < 15; i += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
        }
        expect(s.sim.turret.shotsFired).toBe(1);
        expect(s.leftClickBuffered).toBe(false);

        // 3. Quick tap > 120ms (135ms) before ready expires cleanly without firing
        s.sim = makeSilentCombatSim('ridgebreaker', 6511);
        s.sim.turret.fireCooldown = 0.135;
        s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 400, 0, false));
        expect(s.leftClickBuffered).toBe(true);
        for (let i = 0; i < 12; i += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
        }
        expect(s.sim.turret.shotsFired).toBe(0);
        expect(s.leftClickBuffered).toBe(false);

        // Helper to arm a 50ms-before-ready tap on ridgebreaker
        const armTap = () => {
          s.sim = makeSilentCombatSim('ridgebreaker', 6512);
          s.sim.turret.fireCooldown = 0.05;
          s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true));
          s.input.emit('pointerup', makeMousePointer(270, 400, 0, false));
          expect(s.leftClickBuffered).toBe(true);
        };
        const assertNoSurpriseFire = (label: string) => {
          expect(s.leftClickBuffered, `${label}: buffer cleared`).toBe(false);
          for (let i = 0; i < 6; i += 1) {
            nowMs += fixedDtMs;
            scene.update(nowMs, fixedDtMs);
          }
          expect(s.sim.turret.shotsFired, `${label}: 0 surprise shots`).toBe(0);
        };

        // 4a. RMB cool-pause cancels armed buffer
        armTap();
        s.input.emit('pointerdown', makeMousePointer(270, 400, 2, false, true));
        s.input.emit('pointerup', makeMousePointer(270, 400, 2, false, false));
        assertNoSurpriseFire('RMB cool-pause');

        // 4b. Touch Cool Pad cancels armed buffer
        s.sim = makeSilentCombatSim('ridgebreaker', 6513);
        s.sim.turret.fireCooldown = 0.05;
        s.input.emit('pointerdown', makeTouchPointer(1, 270, 400, true));
        s.input.emit('pointerup', makeTouchPointer(1, 270, 400, false));
        expect(s.leftClickBuffered).toBe(true);
        const coolX = TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w * 0.5;
        const coolY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;
        s.input.emit('pointerdown', makeTouchPointer(2, coolX, coolY, true));
        s.input.emit('pointerup', makeTouchPointer(2, coolX, coolY, false));
        assertNoSurpriseFire('Touch Cool Pad');

        // 4c. Touch off-road (Top HUD band, Bottom bar band, out-of-canvas) clears armed buffer
        for (const [label, ox, oy] of [
          ['Touch Top HUD', 270, 24],
          ['Touch Bottom Bar', 180, 935],
          ['Touch Out-of-Canvas', -12, 400],
        ] as const) {
          s.sim = makeSilentCombatSim('ridgebreaker', 6514);
          s.sim.turret.fireCooldown = 0.05;
          s.input.emit('pointerdown', makeTouchPointer(10, 270, 400, true));
          s.input.emit('pointerup', makeTouchPointer(10, 270, 400, false));
          expect(s.leftClickBuffered, `${label}: armed before off-road`).toBe(true);
          s.input.emit('pointerdown', makeTouchPointer(11, ox, oy, true));
          s.input.emit('pointerup', makeTouchPointer(11, ox, oy, false));
          assertNoSurpriseFire(label);
        }

        // 4d. pointerupoutside, pointercancel, window blur, and [Space] cool-pause all clear armed buffer
        s.sim = makeSilentCombatSim('ridgebreaker', 6515);
        s.sim.turret.fireCooldown = 0.05;
        s.input.emit('pointerdown', makeTouchPointer(20, 270, 400, true));
        s.input.emit('pointerupoutside', makeTouchPointer(20, 270, 400, false));
        assertNoSurpriseFire('pointerupoutside');

        s.sim = makeSilentCombatSim('ridgebreaker', 6516);
        s.sim.turret.fireCooldown = 0.05;
        s.input.emit('pointerdown', makeTouchPointer(21, 270, 400, true));
        s.input.emit('pointercancel', makeTouchPointer(21, 270, 400, false, true));
        assertNoSurpriseFire('pointercancel');

        // Re-exit touch mode cleanly via blur -> resetHeldInputs
        s.sim = makeSilentCombatSim('ridgebreaker', 6517);
        s.sim.turret.fireCooldown = 0.05;
        s.input.emit('pointerdown', makeTouchPointer(22, 270, 400, true));
        s.input.emit('pointerup', makeTouchPointer(22, 270, 400, false));
        expect(s.leftClickBuffered).toBe(true);
        emitWindow('blur');
        assertNoSurpriseFire('window blur');

        // Re-arm in desktop mode and test [Space] keydown, Overheat entry, Armory open, Upgrade, End phases, Restart, and Intermission
        s.sim = makeSilentCombatSim('ridgebreaker', 6518);
        s.sim.turret.fireCooldown = 0.05;
        s.input.emit('pointerdown', makeTouchPointer(23, 270, 400, true));
        s.input.emit('pointerup', makeTouchPointer(23, 270, 400, false));
        expect(s.leftClickBuffered).toBe(true);
        s.spaceKey.isDown = true;
        s.spaceKey.emit('down', s.spaceKey, { repeat: false });
        s.spaceKey.isDown = false;
        assertNoSurpriseFire('Space cool-pause');

        // Overheat entry (e.g. Boss heat_flare without firing) clears armed buffer immediately
        s.sim = makeSilentCombatSim('ridgebreaker', 6519);
        s.sim.turret.fireCooldown = 0.05;
        s.input.emit('pointerdown', makeTouchPointer(24, 270, 400, true));
        s.input.emit('pointerup', makeTouchPointer(24, 270, 400, false));
        expect(s.leftClickBuffered).toBe(true);
        s.sim.turret.overheated = true;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat;
        s.consumeSimEvents([{ type: 'overheat', tick: 50, entered: true }]);
        expect(s.leftClickBuffered).toBe(false);

        // Intermission tap MUST NOT arm shot buffer or fire when combat begins 2 ticks later
        s.sim = makeSilentCombatSim('ridgebreaker', 6520);
        s.sim.phase = 'intermission';
        s.sim.turret.fireCooldown = 0;
        s.input.emit('pointerdown', makeTouchPointer(25, 270, 400, true));
        s.input.emit('pointerup', makeTouchPointer(25, 270, 400, false));
        expect(s.leftClickBuffered).toBe(false);
        s.sim.phase = 'combat';
        assertNoSurpriseFire('intermission->combat');

        // Armory open, upgrade phase, victory/defeat, and startNewRun all clear buffer cleanly
        s.sim = makeSilentCombatSim('ridgebreaker', 6521);
        s.sim.turret.fireCooldown = 0.05;
        s.input.emit('pointerdown', makeTouchPointer(26, 270, 400, true));
        s.input.emit('pointerup', makeTouchPointer(26, 270, 400, false));
        expect(s.leftClickBuffered).toBe(true);
        s.openArmory(0);
        expect(s.armoryOpen).toBe(true);
        expect(s.leftClickBuffered).toBe(false);
        s.armoryOpen = false;

        s.sim = makeSilentCombatSim('ridgebreaker', 6522);
        s.sim.turret.fireCooldown = 0.05;
        s.input.emit('pointerdown', makeTouchPointer(27, 270, 400, true));
        s.input.emit('pointerup', makeTouchPointer(27, 270, 400, false));
        expect(s.leftClickBuffered).toBe(true);
        s.enterUpgradePhase();
        expect(s.leftClickBuffered).toBe(false);

        s.sim = makeSilentCombatSim('ridgebreaker', 6523);
        s.sim.turret.fireCooldown = 0.05;
        s.input.emit('pointerdown', makeTouchPointer(28, 270, 400, true));
        s.input.emit('pointerup', makeTouchPointer(28, 270, 400, false));
        expect(s.leftClickBuffered).toBe(true);
        s.freezeEndPhaseVisuals('defeat');
        expect(s.leftClickBuffered).toBe(false);

        s.sim = makeSilentCombatSim('ridgebreaker', 6524);
        s.sim.turret.fireCooldown = 0.05;
        s.input.emit('pointerdown', makeTouchPointer(29, 270, 400, true));
        s.input.emit('pointerup', makeTouchPointer(29, 270, 400, false));
        expect(s.leftClickBuffered).toBe(true);
        s.startNewRun(6525);
        expect(s.leftClickBuffered).toBe(false);
      } finally {
        scene.events.emit('shutdown');
      }
    });

    it('triggers crisp rate-limited misfire cue on quick LMB taps while overheated (incl. jam-slam grace), never spams or shakes on rapid mashing, never surprise-fires on unlock, and emits 0 misfires on hands-free auto-fire', () => {
      const { scene, s } = createTactileScene('?seed=6502');
      const misfireSpy = vi.spyOn(s.soundEngine, 'playOverheatMisfireClick');
      const shakeSpy = vi.spyOn(s.cameraShake, 'addImpulse');
      const fixedDtMs = 1000 / TICK_RATE;

      try {
        const makeOverheatedSim = (seed: number, extraLockTicks = 240) => {
          const sim = createSimState(seed, {
            totalTides: 1,
            enableUpgrades: false,
            tideProvider: makeStaticTideProvider(
              { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
              { count: 1, startDelayTicks: 9999 },
            ),
          });
          sim.phase = 'combat';
          sim.ashers = [];
          sim.turret.overheated = true;
          sim.turret.heat = sim.turret.spec.maxHeat;
          sim.turret.overheatExtraLockTicks = extraLockTicks;
          sim.turret.shotsFired = 0;
          return sim;
        };

        s.sim = makeOverheatedSim(6502);

        // Part A: Quick tap when misfire cooldown is 0 -> exact 1 crisp misfire click, barrel twitch, steam puff, 0 shake, shot buffer stays false
        for (const p of s.particles) p.active = false;
        s.overheatMisfireCooldownMs = 0;
        s.overheatMisfireTwitchMs = 0;
        misfireSpy.mockClear();
        shakeSpy.mockClear();

        s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 400, 0, false));
        let nowMs = 100;
        scene.update(nowMs, fixedDtMs);
        expect(misfireSpy).toHaveBeenCalledTimes(1);
        expect(shakeSpy).not.toHaveBeenCalled();
        expect(s.overheatMisfireTwitchMs).toBeGreaterThan(0);
        expect(s.particles.filter((p) => p.active && p.kind === 'steam').length).toBeGreaterThanOrEqual(
          2,
        );
        expect(s.leftClickBuffered).toBe(false);
        for (let i = 0; i < 24; i += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
        }
        expect(misfireSpy).toHaveBeenCalledTimes(1);

        // Part B: Quick tap released before update() while 40ms remain on jam-slam grace cooldown ->
        // stepSim must NOT wipe the overheat tap before updateVisualEffects fires misfire on Frame 3!
        for (const p of s.particles) p.active = false;
        s.overheatMisfireCooldownMs = 40;
        s.overheatMisfireTwitchMs = 0;
        misfireSpy.mockClear();
        shakeSpy.mockClear();

        s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 400, 0, false));
        expect(s.pointerDownLeft).toBe(false);
        expect(s.leftClickBuffered).toBe(false); // shot buffer MUST stay false while overheated!
        expect(s.overheatMisfireTapMs).toBeGreaterThan(0);
        expect(misfireSpy).toHaveBeenCalledTimes(0);

        // Frame 1 (40 -> 23.33ms) & Frame 2 (23.33 -> 6.67ms): still cooling, overheat tap preserved
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(misfireSpy).toHaveBeenCalledTimes(0);
        expect(s.overheatMisfireTapMs).toBeGreaterThan(0);

        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(misfireSpy).toHaveBeenCalledTimes(0);
        expect(s.overheatMisfireTapMs).toBeGreaterThan(0);

        // Frame 3 (6.67 -> 0ms): misfire fires ONCE and consumes the one-shot quick tap!
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(misfireSpy).toHaveBeenCalledTimes(1);
        expect(shakeSpy).not.toHaveBeenCalled();
        expect(s.overheatMisfireTwitchMs).toBeGreaterThan(0);
        expect(s.particles.filter((p) => p.active && p.kind === 'steam').length).toBeGreaterThanOrEqual(
          2,
        );
        expect(s.overheatMisfireTapMs).toBe(0);

        // Subsequent frames (> 340ms cadence) emit zero repeat clicks from that single quick tap
        for (let i = 0; i < 24; i += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
        }
        expect(misfireSpy).toHaveBeenCalledTimes(1);

        // Part C: Frantic rapid mashing (20 quick taps across 600ms) stays rate-limited (<= 2 clicks) with 0 camera shake
        s.overheatMisfireCooldownMs = 0;
        misfireSpy.mockClear();
        shakeSpy.mockClear();
        for (let frame = 0; frame < 36; frame += 1) {
          if (frame % 2 === 0) {
            s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true));
            s.input.emit('pointerup', makeMousePointer(270, 400, 0, false));
          }
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
        }
        expect(misfireSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
        expect(misfireSpy.mock.calls.length).toBeLessThanOrEqual(2);
        expect(shakeSpy).not.toHaveBeenCalled();

        // Part D: RMB cool-pause suppresses overheat misfire click cleanly
        s.overheatMisfireCooldownMs = 0;
        misfireSpy.mockClear();
        s.input.emit('pointerdown', makeMousePointer(270, 400, 2, false, true));
        s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true, true));
        s.input.emit('pointerup', makeMousePointer(270, 400, 0, false, true));
        s.input.emit('pointerup', makeMousePointer(270, 400, 2, false, false));
        nowMs += fixedDtMs;
        scene.update(nowMs, fixedDtMs);
        expect(misfireSpy).toHaveBeenCalledTimes(0);

        // Part E: Quick tap while overheated when overheat unlocks 2 ticks later MUST NOT surprise-fire a shot or delayed misfire!
        s.sim = makeOverheatedSim(6503, 0);
        const unlockThreshold =
          s.sim.turret.spec.maxHeat * s.sim.turret.spec.overheatUnlockRatio;
        s.sim.turret.heat = unlockThreshold + (s.sim.turret.spec.overheatCoolRate / TICK_RATE) * 1.5;
        s.overheatMisfireCooldownMs = 180;
        misfireSpy.mockClear();

        s.input.emit('pointerdown', makeMousePointer(270, 400, 0, true));
        s.input.emit('pointerup', makeMousePointer(270, 400, 0, false));
        expect(s.leftClickBuffered).toBe(false);
        for (let i = 0; i < 6; i += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
        }
        expect(s.sim.turret.overheated).toBe(false);
        expect(s.sim.turret.shotsFired).toBe(0);
        expect(misfireSpy).toHaveBeenCalledTimes(0);

        // Part F: Hands-free auto-fire (engageable asher on road, zero LMB input) triggers 0 misfires
        s.sim = makeOverheatedSim(6504, 240);
        for (const p of s.particles) p.active = false;
        s.sim.ashers = [makeTestAsher({ id: 7501, x: TURRET_X, y: 320, hp: 9999, maxHp: 9999 })];
        s.pointerDownLeft = false;
        s.leftClickBuffered = false;
        s.overheatMisfireCooldownMs = 0;
        s.overheatMisfireTwitchMs = 0;
        misfireSpy.mockClear();

        for (let i = 0; i < 6; i += 1) {
          nowMs += fixedDtMs;
          scene.update(nowMs, fixedDtMs);
        }
        expect(misfireSpy).toHaveBeenCalledTimes(0);
        expect(s.overheatMisfireTwitchMs).toBe(0);
      } finally {
        misfireSpy.mockRestore();
        shakeSpy.mockRestore();
        scene.events.emit('shutdown');
      }
    });

    it('snaps a zero-shake, zero-GC, WCAG >= 3.0:1 monotonic cool-ready cyan muzzle ring + unlock chime on exact combat overheat clear, and suppresses ring on upgrade/run_end', () => {
      const { scene, s } = createTactileScene('?seed=6503');
      const shakeSpy = vi.spyOn(s.cameraShake, 'addImpulse');
      const canSynthSpy = vi.spyOn(s.soundEngine, 'canSynthesize').mockReturnValue(true);
      const unlockChimeSpy = vi.spyOn(s.soundEngine, 'playOverheat').mockReturnValue(true);
      const fixedDtMs = 1000 / TICK_RATE;

      const srgbToLin = (c: number) => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      const blendedLum8 = (fgHex: number, alpha: number, bgHex: number) => {
        const a = Math.max(0, Math.min(1, alpha));
        const r = Math.round(((fgHex >>> 16) & 255) * a + ((bgHex >>> 16) & 255) * (1 - a));
        const g = Math.round(((fgHex >>> 8) & 255) * a + ((bgHex >>> 8) & 255) * (1 - a));
        const b = Math.round((fgHex & 255) * a + (bgHex & 255) * (1 - a));
        return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
      };
      const blendedLumFloat = (fgHex: number, alpha: number, bgHex: number) => {
        const a = Math.max(0, Math.min(1, alpha));
        const r = ((fgHex >>> 16) & 255) * a + ((bgHex >>> 16) & 255) * (1 - a);
        const g = ((fgHex >>> 8) & 255) * a + ((bgHex >>> 8) & 255) * (1 - a);
        const b = (fgHex & 255) * a + (bgHex & 255) * (1 - a);
        return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
      };
      const contrast8 = (fgHex: number, alpha: number, bgHex: number) => {
        const l1 = blendedLum8(fgHex, alpha, bgHex);
        const l2 = blendedLum8(bgHex, 1, bgHex);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };

      try {
        // 1. Live combat tick overheat unlock (wasOverheated -> !overheated): exact-frame 0x7dd3fc muzzle ring, playOverheat(false), 0 shake, zero GC slot reuse
        s.sim = createSimState(6505, {
          totalTides: 1,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
            { count: 1, startDelayTicks: 9999 },
          ),
        });
        s.sim.phase = 'combat';
        s.sim.ashers = [];
        s.sim.turret.overheated = true;
        s.sim.turret.overheatExtraLockTicks = 0;
        const unlockThreshold =
          s.sim.turret.spec.maxHeat * s.sim.turret.spec.overheatUnlockRatio;
        s.sim.turret.heat = unlockThreshold + 0.05;
        s.sim.turret.aimAngle = -Math.PI / 2;
        s.overheatMisfireCooldownMs = 180;
        s.overheatMisfireTwitchMs = 75;
        const ringSlotRefsBefore = s.impactRings.slice();
        for (const r of s.impactRings) r.active = false;
        shakeSpy.mockClear();
        unlockChimeSpy.mockClear();

        scene.update(100, fixedDtMs);

        expect(s.sim.turret.overheated).toBe(false);
        expect(s.overheatMisfireCooldownMs).toBe(0);
        expect(s.overheatMisfireTwitchMs).toBe(0);
        expect(s.tickPendingShakeMag).toBe(0);
        expect(shakeSpy).not.toHaveBeenCalled();
        expect(unlockChimeSpy).toHaveBeenCalledWith(false);
        // Zero GC: pre-allocated impactRings pool slots reused in place
        expect(s.impactRings.length).toBe(ringSlotRefsBefore.length);
        for (let i = 0; i < ringSlotRefsBefore.length; i += 1) {
          expect(s.impactRings[i]).toBe(ringSlotRefsBefore[i]);
        }

        const combatRings = s.impactRings.filter((r) => r.active);
        expect(combatRings.length).toBe(1);
        const ring = combatRings[0]!;
        expect(ring.color).toBe(0x7dd3fc);
        expect(ring.startRadius).toBe(6);
        expect(ring.endRadius).toBe(30);
        expect(ring.lifeMs).toBe(190);
        expect(ring.alpha).toBeCloseTo(0.72, 5);
        expect(ring.x).toBeCloseTo(TURRET_X, 3);
        expect(ring.y).toBeCloseTo(TURRET_Y - TURRET_MUZZLE_LENGTH, 3);

        // 2. Rendered WCAG >= 3.0:1 & strict float + 8-bit luminance monotonicity across Flash OFF..100% over #25282f & #2f343e
        s.fxGfx.recordTriangles = true;
        ring.elapsedMs = 0;
        const flashLevels = [
          { flashEnabled: false, flashIntensity: 0 },
          { flashEnabled: true, flashIntensity: 0.01 },
          { flashEnabled: true, flashIntensity: 0.05 },
          { flashEnabled: true, flashIntensity: 0.25 },
          { flashEnabled: true, flashIntensity: 0.5 },
          { flashEnabled: true, flashIntensity: 1.0 },
        ] as const;

        for (const bgHex of [0x25282f, 0x2f343e] as const) {
          let prevLum8 = -1;
          let prevLumF = -1;
          for (const lvl of flashLevels) {
            s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...lvl };
            s.fxGfx.clear();
            s.renderWorld(1);
            const fi = lvl.flashEnabled ? lvl.flashIntensity : 0;
            const expectedColor =
              fi > 0 ? lerpColorMonotonic(0xd4a56a, 0x7dd3fc, fi) : 0xd4a56a;
            const ringTri = s.fxGfx.triangles.find((tri) => {
              const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
              const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
              return tri.color === expectedColor && Math.hypot(cx - ring.x, cy - ring.y) <= 20;
            });
            expect(ringTri, `ring rendered @ flash=${lvl.flashIntensity}`).toBeDefined();
            const cr = contrast8(ringTri!.color, ringTri!.alpha, bgHex);
            expect(
              cr,
              `CR >= 3.0 over #${bgHex.toString(16)} @ flash=${lvl.flashIntensity}`,
            ).toBeGreaterThanOrEqual(3.0);
            const l8 = blendedLum8(ringTri!.color, ringTri!.alpha, bgHex);
            const lF = blendedLumFloat(ringTri!.color, ringTri!.alpha, bgHex);
            if (lvl.flashIntensity === 0.01 && prevLumF >= 0) {
              expect(lF - prevLumF, 'zero 0%->1% flash cliff').toBeLessThanOrEqual(0.01);
            }
            expect(l8).toBeGreaterThanOrEqual(prevLum8 - 1e-9);
            expect(lF).toBeGreaterThanOrEqual(prevLumF - 1e-9);
            prevLum8 = l8;
            prevLumF = lF;
          }
        }
        s.fxGfx.recordTriangles = false;

        // 3a. Direct upgrade-phase overheat unlock -> clears misfire timers, spawns 0 rings & 0 shake
        for (const r of s.impactRings) r.active = false;
        s.sim.phase = 'upgrade';
        s.overheatMisfireCooldownMs = 120;
        s.overheatMisfireTwitchMs = 50;
        shakeSpy.mockClear();

        s.consumeSimEvents([{ type: 'overheat', tick: 210, entered: false }]);
        expect(s.overheatMisfireCooldownMs).toBe(0);
        expect(s.overheatMisfireTwitchMs).toBe(0);
        expect(s.impactRings.some((r) => r.active)).toBe(false);
        expect(s.tickPendingShakeMag).toBe(0);
        expect(shakeSpy).not.toHaveBeenCalled();

        // 3b. Upgrade-card pick batch (phase already 'combat', batch includes upgrade_picked) -> 0 rings!
        for (const r of s.impactRings) r.active = false;
        s.sim.phase = 'combat';
        s.consumeSimEvents([
          { type: 'overheat', tick: 211, entered: false },
          {
            type: 'upgrade_picked',
            tick: 211,
            tide: 1,
            draftKind: 'rule_card',
            cardId: 'rapid_bolt',
            cardName: '快机',
            choiceIndex: 0,
          },
        ]);
        expect(s.impactRings.some((r) => r.active)).toBe(false);
        expect(s.tickPendingShakeMag).toBe(0);
        expect(shakeSpy).not.toHaveBeenCalled();

        // 3c. Run-end batch (overheat unlock + run_end on final kill) -> 0 rings!
        for (const r of s.impactRings) r.active = false;
        s.sim.phase = 'combat';
        s.consumeSimEvents([
          { type: 'overheat', tick: 212, entered: false },
          { type: 'run_end', tick: 212, outcome: 'victory', finalTide: 1, kills: 10, score: 100 },
        ]);
        expect(s.impactRings.some((r) => r.active)).toBe(false);
        expect(s.tickPendingShakeMag).toBe(0);
        expect(shakeSpy).not.toHaveBeenCalled();
      } finally {
        shakeSpy.mockRestore();
        canSynthSpy.mockRestore();
        unlockChimeSpy.mockRestore();
        scene.events.emit('shutdown');
      }
    });
  });

  describe('16. [R35-D1 & R35-D3 · P1] Draft offer memory in fastForwardSimToTide/stepTideSpawner & full-barrier manual_vent_barrier charge guard', () => {
    it('[R35-D1] records lastOfferedRuleCardIds & consecutiveNoExpansionDrafts during fastForwardSimToTide (startTide: 10), prevents back-to-back repeats & cold streaks, and keeps baseline 20-card pool untouched', () => {
      const expansionIds = new Set(EXPANSION_UPGRADE_CARDS.map((c) => c.id));

      // A. Full 30-card expansion pool via startTide: 10 and explicit fastForwardSimToTide(..., 10)
      for (const seed of [35101, 35102, 35103, 35104]) {
        const jumpState = createSimState(seed, {
          startTide: 10,
          enableUpgrades: true,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        const manualState = createSimState(seed, {
          enableUpgrades: true,
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });
        fastForwardSimToTide(manualState, 10, {
          upgradeCards: ALL_IMPLEMENTED_UPGRADE_CARDS,
        });

        expect(hashSimState(jumpState)).toBe(hashSimState(manualState));
        expect(jumpState.expansionMods).toBeDefined();
        const lastOffered = jumpState.expansionMods!.lastOfferedRuleCardIds;
        expect(lastOffered.length).toBeGreaterThanOrEqual(3);

        const lastHadExpansion = lastOffered.some((id) => expansionIds.has(id));
        if (lastHadExpansion) {
          expect(jumpState.expansionMods!.consecutiveNoExpansionDrafts).toBe(0);
        } else {
          expect(jumpState.expansionMods!.consecutiveNoExpansionDrafts).toBeGreaterThanOrEqual(1);
        }

        // Next rule-card draft on Tide 10 entry must avoid back-to-back repeats of Tide 9's offered cards
        // (and guarantee an expansion card whenever Tide 9 was a dry draft).
        const nextChoices = rollUpgradeChoices(jumpState, 3, ALL_IMPLEMENTED_UPGRADE_CARDS);
        expect(nextChoices).toHaveLength(3);
        const recentSet = new Set(lastOffered);
        for (const ch of nextChoices) {
          expect(
            recentSet.has(ch.id),
            `seed=${seed}: Tide 10 draft must not repeat Tide 9 offered card ${ch.id}`,
          ).toBe(false);
        }
        if (!lastHadExpansion) {
          expect(
            nextChoices.some((ch) => expansionIds.has(ch.id)),
            `seed=${seed}: dry Tide 9 draft must force >=1 expansion card in Tide 10 draft`,
          ).toBe(true);
        }
      }

      // B. Deterministic anti-drought proof: custom pool with 8 baseline cards + 1 expansion card
      // Find a seed whose Tide 1 draft rolls 3 baseline cards (0 expansion), then verify fastForwardSimToTide(_, 2)
      // records consecutiveNoExpansionDrafts === 1 and forces the expansion card in the very next rule-card draft.
      const singleExpCard = EXPANSION_UPGRADE_CARDS[0]!;
      const controlledPool = [...UPGRADE_CARDS.slice(0, 8), singleExpCard];
      let drySeed = -1;
      for (let seed = 35200; seed < 35300; seed += 1) {
        const probe = createSimState(seed, {
          enableUpgrades: true,
          upgradeCards: controlledPool,
        });
        const firstRoll = rollUpgradeChoices(probe, 3, controlledPool);
        if (firstRoll.length === 3 && firstRoll.every((c) => c.id !== singleExpCard.id)) {
          drySeed = seed;
          break;
        }
      }
      expect(drySeed).toBeGreaterThan(0);

      const ffDry = createSimState(drySeed, {
        enableUpgrades: true,
        upgradeCards: controlledPool,
      });
      fastForwardSimToTide(ffDry, 2, { upgradeCards: controlledPool });
      expect(ffDry.expansionMods).toBeDefined();
      expect(ffDry.expansionMods!.lastOfferedRuleCardIds).toHaveLength(3);
      expect(ffDry.expansionMods!.consecutiveNoExpansionDrafts).toBe(1);

      const followUp = rollUpgradeChoices(ffDry, 3, controlledPool);
      expect(followUp).toHaveLength(3);
      expect(followUp.some((c) => c.id === singleExpCard.id)).toBe(true);
      const recentTide1 = new Set(ffDry.expansionMods!.lastOfferedRuleCardIds);
      for (const ch of followUp) {
        expect(recentTide1.has(ch.id)).toBe(false);
      }

      // C. Pure baseline 20-card pool invariance: fastForwardSimToTide must NOT allocate expansionMods
      const baselineJump = createSimState(35199, {
        startTide: 10,
        enableUpgrades: true,
      });
      expect(baselineJump.expansionMods).toBeUndefined();
    });

    it('[R35-D1] records offered rule cards on direct stepTideSpawner calls (both immediate & intermission branches) without double-counting in stepSim and leaves baseline 20-card pool untouched', () => {
      const singleExpCard = EXPANSION_UPGRADE_CARDS[0]!;
      const controlledPool = [...UPGRADE_CARDS.slice(0, 8), singleExpCard];

      // Find a seed that produces a 0-expansion Tide 1 offer so dry-streak increment is directly observable (+1, never +2)
      let drySeed = -1;
      for (let seed = 35400; seed < 35500; seed += 1) {
        const probe = createSimState(seed, {
          enableUpgrades: true,
          upgradeCards: controlledPool,
        });
        const firstRoll = rollUpgradeChoices(probe, 3, controlledPool);
        if (firstRoll.length === 3 && firstRoll.every((c) => c.id !== singleExpCard.id)) {
          drySeed = seed;
          break;
        }
      }
      expect(drySeed).toBeGreaterThan(0);

      // 1. Direct stepTideSpawner (immediate combat -> upgrade branch, intermissionTicks === 0)
      const immediateProvider = makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
        { count: 0, intermissionTicks: 0 },
      );
      const directImmediate = createSimState(drySeed, {
        totalTides: 3,
        enableUpgrades: true,
        upgradeCards: controlledPool,
        tideProvider: immediateProvider,
      });
      stepTideSpawner(directImmediate, [], immediateProvider, controlledPool);
      expect(directImmediate.phase).toBe('upgrade');
      expect(directImmediate.activeDraftKind).toBe('rule_card');
      expect(directImmediate.upgradeChoices).toHaveLength(3);
      expect(directImmediate.expansionMods).toBeDefined();
      expect(directImmediate.expansionMods!.lastOfferedRuleCardIds).toEqual(
        directImmediate.upgradeChoices.map((c) => c.id),
      );
      expect(directImmediate.expansionMods!.consecutiveNoExpansionDrafts).toBe(1);

      // 2. Direct stepTideSpawner (intermission -> upgrade branch, intermissionTicks > 0)
      const intermissionProvider = makeStaticTideProvider(
        { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
        { count: 0, intermissionTicks: 2 },
      );
      const directIntermission = createSimState(drySeed, {
        totalTides: 3,
        enableUpgrades: true,
        upgradeCards: controlledPool,
        tideProvider: intermissionProvider,
      });
      stepTideSpawner(directIntermission, [], intermissionProvider, controlledPool);
      expect(directIntermission.phase).toBe('intermission');
      stepTideSpawner(directIntermission, [], intermissionProvider, controlledPool);
      stepTideSpawner(directIntermission, [], intermissionProvider, controlledPool);
      expect(directIntermission.phase).toBe('upgrade');
      expect(directIntermission.activeDraftKind).toBe('rule_card');
      expect(directIntermission.upgradeChoices).toHaveLength(3);
      expect(directIntermission.expansionMods).toBeDefined();
      expect(directIntermission.expansionMods!.lastOfferedRuleCardIds).toEqual(
        directIntermission.upgradeChoices.map((c) => c.id),
      );
      expect(directIntermission.expansionMods!.consecutiveNoExpansionDrafts).toBe(1);

      // 3. stepSim MUST NOT double-record (dry streak increments by exactly 1, NOT 2!)
      const viaStepSim = createSimState(drySeed, {
        totalTides: 3,
        enableUpgrades: true,
        upgradeCards: controlledPool,
        tideProvider: immediateProvider,
      });
      stepSim(viaStepSim, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(viaStepSim.phase).toBe('upgrade');
      expect(viaStepSim.activeDraftKind).toBe('rule_card');
      expect(viaStepSim.expansionMods!.lastOfferedRuleCardIds).toEqual(
        viaStepSim.upgradeChoices.map((c) => c.id),
      );
      expect(viaStepSim.expansionMods!.consecutiveNoExpansionDrafts).toBe(1);

      // 4. Pure baseline 20-card pool via direct stepTideSpawner (both branches): expansionMods stays undefined
      const baseImmediate = createSimState(drySeed, {
        totalTides: 3,
        enableUpgrades: true,
        tideProvider: immediateProvider,
      });
      stepTideSpawner(baseImmediate, [], immediateProvider);
      expect(baseImmediate.phase).toBe('upgrade');
      expect(baseImmediate.expansionMods).toBeUndefined();

      const baseIntermission = createSimState(drySeed, {
        totalTides: 3,
        enableUpgrades: true,
        tideProvider: intermissionProvider,
      });
      stepTideSpawner(baseIntermission, [], intermissionProvider);
      stepTideSpawner(baseIntermission, [], intermissionProvider);
      stepTideSpawner(baseIntermission, [], intermissionProvider);
      expect(baseIntermission.phase).toBe('upgrade');
      expect(baseIntermission.expansionMods).toBeUndefined();
    });

    it('[R35-D3] does not burn ventBarrierGrantsInTide when cooling down at full barrier (+0 shield), preserves armed reset, and still grants once barrier is chipped', () => {
      const eff = getCardEffect('survival-emergency-purge-shield', 'manual_vent_barrier');
      expect(eff.maxGrantsPerTide).toBe(1);
      expect(eff.maxBarrier).toBeGreaterThan(0);
      expect(eff.barrierGrant).toBeGreaterThan(0);
      const ventCoolTicks = Math.max(20, Math.ceil(eff.minPeakHeat + 5 - eff.coolTargetHeat) + 2);
      const chip1 = Math.max(
        1,
        Math.min(15, Math.floor(Math.min(eff.maxBarrier, eff.barrierGrant) * 0.75)),
      );
      const chip2 = Math.max(
        1,
        Math.min(12, Math.floor(Math.min(eff.maxBarrier, eff.barrierGrant) * 0.6)),
      );
      const expectedAfterChip1 = Number((eff.maxBarrier - chip1).toFixed(2));
      const expectedAfterRefill1 = Math.min(
        eff.maxBarrier,
        Number((expectedAfterChip1 + eff.barrierGrant).toFixed(2)),
      );
      const expectedAfterChip2 = Number((eff.maxBarrier - chip2).toFixed(2));
      const expectedAfterRefill2 = Math.min(
        eff.maxBarrier,
        Number((expectedAfterChip2 + eff.barrierGrant).toFixed(2)),
      );

      const state = createSimState(35301, {
        totalTides: 3,
        maxHp: 100,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          heatPerShot: 25,
          coolRate: 60, // 1 heat/tick
          overheatCoolRate: 0,
          fireRate: 60,
          maxHeat: 100,
          critChance: 0,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, laneX: [105] },
        ),
      });
      expect(applyUpgradeCard(state, 'survival-emergency-purge-shield')).toBe(true);

      // Start Tide 1 already at full barrier (e.g. carried over from prior tides)
      state.cardMods.ventBarrierHp = eff.maxBarrier;
      state.cardMods.ventBarrierGrantsInTide = 0;

      // Cycle 1 & Cycle 2 at FULL barrier: arm via peak heat, cool <= coolTargetHeat
      // -> ventBarrierArmed must reset to false, ventBarrierHp stays at maxBarrier, and 0 grants are burned!
      for (let cycle = 0; cycle < 2; cycle += 1) {
        state.turret.heat = eff.minPeakHeat - 20;
        state.turret.fireCooldown = 0;
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
        expect(state.cardMods.ventBarrierArmed).toBe(true);

        for (let t = 0; t < ventCoolTicks; t += 1) {
          stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        }
        expect(state.cardMods.ventBarrierArmed).toBe(false);
        expect(state.cardMods.ventBarrierHp).toBe(eff.maxBarrier);
        expect(state.cardMods.ventBarrierGrantsInTide).toBe(0);
      }

      // Now an enemy spitter chips chip1 damage off the barrier, hull remains untouched (100)
      const spitter = makeTestAsher({
        id: 35310,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 105,
        y: DEFENSE_LINE_Y - 240,
        hp: 9999,
        maxHp: 9999,
        stopRange: 240,
        rangedAttackIntervalTicks: 600,
        rangedCooldownTicks: 1,
        contactDamage: chip1,
      });
      state.ashers.push(spitter);
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(state.cardMods.ventBarrierHp).toBe(expectedAfterChip1);
      expect(state.hp).toBe(100);

      // Next manual vent MUST grant shield immediately (clamped to maxBarrier) and consume 1 grant charge!
      state.turret.heat = eff.minPeakHeat - 20;
      state.turret.fireCooldown = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(state.cardMods.ventBarrierArmed).toBe(true);
      for (let t = 0; t < ventCoolTicks; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(state.cardMods.ventBarrierArmed).toBe(false);
      expect(state.cardMods.ventBarrierHp).toBe(expectedAfterRefill1);
      expect(state.cardMods.ventBarrierGrantsInTide).toBe(1);

      // Second chip in same tide -> maxGrantsPerTide (1) MUST block another grant!
      spitter.rangedCooldownTicks = 1;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(state.cardMods.ventBarrierHp).toBe(expectedAfterChip1);

      state.turret.heat = eff.minPeakHeat - 20;
      state.turret.fireCooldown = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(state.cardMods.ventBarrierArmed).toBe(false);
      for (let t = 0; t < ventCoolTicks; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(state.cardMods.ventBarrierHp).toBe(expectedAfterChip1);
      expect(state.cardMods.ventBarrierGrantsInTide).toBe(1);

      // Mid-cool chip on Tide 2: start Tide 2 at full barrier, arm at peak heat while full,
      // get chipped BEFORE cooling completes -> cool-down finishes and immediately grants barrierGrant clamped to maxBarrier!
      beginTide(state, 2, []);
      state.cardMods.ventBarrierHp = eff.maxBarrier;
      expect(state.cardMods.ventBarrierGrantsInTide).toBe(0);

      state.turret.heat = eff.minPeakHeat - 20;
      state.turret.fireCooldown = 0;
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });
      expect(state.cardMods.ventBarrierArmed).toBe(true);

      // Chip barrier while heat is still above coolTargetHeat
      const midCoolSpitter = makeTestAsher({
        id: 35311,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 105,
        y: DEFENSE_LINE_Y - 240,
        hp: 9999,
        maxHp: 9999,
        stopRange: 240,
        rangedAttackIntervalTicks: 600,
        rangedCooldownTicks: 1,
        contactDamage: chip2,
      });
      state.ashers.push(midCoolSpitter);
      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(state.cardMods.ventBarrierHp).toBe(expectedAfterChip2);
      expect(state.cardMods.ventBarrierArmed).toBe(true);

      for (let t = 0; t < ventCoolTicks; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      }
      expect(state.cardMods.ventBarrierArmed).toBe(false);
      expect(state.cardMods.ventBarrierHp).toBe(expectedAfterRefill2);
      expect(state.cardMods.ventBarrierGrantsInTide).toBe(1);
    });
  });

  describe('17. [C4-2 & tide-sys 21:25] Overheat lock-cut decoupling & core card-rule parity (#02/#16/#15)', () => {
    it('[C4-2] decouples #02 kill_heat_vent overheatLockCutSec from killHeatRefundBudget/overheatCoolRate so tidereel reaches full 50% maxLockCutRatio while non-overheat refund stays capped & overheat_blast stays excluded', () => {
      const ventEff = getCardEffect('chassis-kill-vent', 'kill_heat_vent');
      const tidereelOpts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
      const maxPerSec = ventEff.maxHeatRefundPerSec ?? 10;

      // A. tidereel (overheatLockSec = 1.50s, overheatCoolRate = 50/s):
      //    With killHeatRefundBudget = 0 AND with full budget, 8 non-blast kills during overheat MUST shave the full
      //    50% maxLockCutRatio (0.75s = 37.5 heat) instead of being throttled by budget/overheatCoolRate (~27.8% max),
      //    MUST NOT drain killHeatRefundBudget, and MUST unlock in <= 47 ticks (0.78s) while never exceeding 50% cut!
      const runTidereelClutch = (initialBudget: number, seed: number) => {
        const state = createSimState(seed, {
          ...tidereelOpts,
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
            { count: 0 },
          ),
        });
        expect(applyUpgradeCard(state, 'chassis-kill-vent')).toBe(true);
        const ohCoolRate = state.turret.spec.overheatCoolRate; // 50/s
        const baseCoolSec =
          (state.turret.spec.maxHeat * (1 - state.turret.spec.overheatUnlockRatio)) / ohCoolRate;
        expect(baseCoolSec).toBeCloseTo(1.5, 4);

        // Place 8 fragile mites along center lane + 1 anchor far away so tide stays active
        for (let k = 0; k < 8; k += 1) {
          state.ashers.push(
            makeTestAsher({
              id: 17000 + k,
              kind: 'ash-mite',
              archetype: 'sprinter',
              x: TURRET_X,
              y: 740 - k * 4,
              radius: 10,
              hp: 10,
              maxHp: 10,
            }),
          );
        }
        state.ashers.push(
          makeTestAsher({ id: 17099, x: 105, y: 260, hp: 5000, maxHp: 5000 }),
        );
        // Simulate an already-in-flight returning blade / sweeping projectile launched before overheat
        state.projectiles.push({
          id: state.nextEntityId++,
          weaponId: state.turret.spec.id,
          x: TURRET_X,
          y: 760,
          prevX: TURRET_X,
          prevY: 760,
          vx: 0,
          vy: -6000,
          radius: 8,
          damage: 100,
          baseDamage: 100,
          isCrit: false,
          pierceLeft: 20,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [],
          lifeTicks: 0,
        });

        state.turret.overheated = true;
        state.turret.heat = 100;
        state.turret.overheatExtraLockTicks = 0;
        state.turret.overheatCycleInitialLockSec = baseCoolSec;
        state.turret.overheatCycleLockCutUsedSec = 0;
        state.cardMods.killHeatRefundBudget = initialBudget;

        stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        const cutAfterKillTick = state.turret.overheatCycleLockCutUsedSec ?? 0;
        const heatAfterKillTick = state.turret.heat;
        const overheatedAfterKillTick = state.turret.overheated;
        const budgetAfterKillTick = state.cardMods.killHeatRefundBudget;

        let ticksToUnlock = 1;
        while (state.turret.overheated && ticksToUnlock < 120) {
          stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
          ticksToUnlock += 1;
        }
        return {
          kills: state.kills,
          cutAfterKillTick,
          heatAfterKillTick,
          overheatedAfterKillTick,
          budgetAfterKillTick,
          ticksToUnlock,
          overheatedAtEnd: state.turret.overheated,
          hash: hashSimState(state),
          jsonHash: hashSimState(JSON.parse(JSON.stringify(state)) as SimState),
        };
      };

      const zeroBudgetR1 = runTidereelClutch(0, 17101);
      const zeroBudgetR2 = runTidereelClutch(0, 17101);
      const fullBudget = runTidereelClutch(maxPerSec, 17102);

      // Both 0-budget and full-budget MUST hit the exact 50% (0.75s) lock-cut cap (NOT ~0.003s / ~0.20s!)
      expect(zeroBudgetR1.kills).toBe(8);
      expect(zeroBudgetR1.overheatedAfterKillTick).toBe(true);
      expect(zeroBudgetR1.cutAfterKillTick).toBeCloseTo(1.5 * ventEff.maxLockCutRatio!, 4); // 0.75s
      expect(zeroBudgetR1.heatAfterKillTick).toBeCloseTo(100 - 50 / TICK_RATE - 37.5, 3);
      expect(zeroBudgetR1.overheatedAtEnd).toBe(false);
      // 1.5s * 50% = 0.75s = 45 ticks remaining (unlocked at tick 45..46, far faster than old ~65 ticks / 27.8% cap!)
      expect(zeroBudgetR1.ticksToUnlock).toBeLessThanOrEqual(47);
      expect(zeroBudgetR1.ticksToUnlock).toBeGreaterThanOrEqual(45);
      // Overheated lock-cut MUST NOT drain killHeatRefundBudget (refills 1 tick from 0, stays capped at maxPerSec from full)
      expect(zeroBudgetR1.budgetAfterKillTick).toBeCloseTo(maxPerSec / TICK_RATE, 4);
      expect(fullBudget.cutAfterKillTick).toBeCloseTo(0.75, 4);
      expect(fullBudget.budgetAfterKillTick).toBeCloseTo(maxPerSec, 4);
      // Determinism R1 === R2 + JSON round-trip
      expect(zeroBudgetR2.hash).toBe(zeroBudgetR1.hash);
      expect(zeroBudgetR1.jsonHash).toBe(zeroBudgetR1.hash);

      // B. Non-overheat heatRefund STILL strictly obeys maxHeatRefundPerSec (10.0/s) leaky bucket
      const normalState = createSimState(17103, {
        ...tidereelOpts,
        turretSpec: { ...tidereelOpts.turretSpec, coolRate: 0 },
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(normalState, 'chassis-kill-vent')).toBe(true);
      for (let k = 0; k < 8; k += 1) {
        normalState.ashers.push(
          makeTestAsher({ id: 17200 + k, x: TURRET_X, y: 740 - k * 4, radius: 10, hp: 10, maxHp: 10 }),
        );
      }
      normalState.ashers.push(makeTestAsher({ id: 17299, x: 105, y: 260, hp: 5000, maxHp: 5000 }));
      normalState.projectiles.push({
        id: normalState.nextEntityId++,
        weaponId: normalState.turret.spec.id,
        x: TURRET_X,
        y: 760,
        prevX: TURRET_X,
        prevY: 760,
        vx: 0,
        vy: -6000,
        radius: 8,
        damage: 100,
        baseDamage: 100,
        isCrit: false,
        pierceLeft: 20,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 0,
      });
      normalState.turret.heat = 60;
      normalState.turret.overheated = false;
      normalState.cardMods.killHeatRefundBudget = maxPerSec;
      stepSim(normalState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(normalState.kills).toBe(8);
      // 8 * 4.4 = 35.2 uncapped, MUST be strictly capped at maxPerSec (10.0) & drain budget to 0!
      expect(normalState.turret.heat).toBeCloseTo(60 - maxPerSec, 3);
      expect(normalState.cardMods.killHeatRefundBudget).toBeCloseTo(0, 4);

      // C. overheat_blast kills remain strictly excluded from overheat lock-cut even after decoupling
      const blastState = createSimState(17104, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 5000, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(blastState, 'chassis-kill-vent')).toBe(true);
      expect(applyUpgradeCard(blastState, 'chassis-overheat-blast')).toBe(true);
      for (let k = 0; k < 4; k += 1) {
        blastState.ashers.push(
          makeTestAsher({ id: 17300 + k, x: 120 + k * 50, y: 740, radius: 12, hp: 10, maxHp: 10 }),
        );
      }
      blastState.ashers.push(makeTestAsher({ id: 17399, x: 435, y: 200, hp: 5000, maxHp: 5000 }));
      blastState.turret.heat = 99;
      blastState.turret.fireCooldown = 0;
      const blastEvs = stepSim(blastState, { aimX: 435, aimY: 200, holdFire: true, throttleTier: 3 });
      expect(blastEvs.some((e) => e.type === 'overheat_blast')).toBe(true);
      expect(blastState.kills).toBe(4);
      expect(blastState.turret.overheated).toBe(true);
      expect(blastState.turret.overheatCycleLockCutUsedSec).toBe(0);
      expect(blastState.turret.heat).toBe(100);
    });

    it('[tide-sys 21:25 #16 / dev-cards@04f7efb] resolves cleared-tide manual_vent_barrier under pre-upgrade ventBarrierMax before applying upgrade (preserves #16 grant with additive #50 start shield, blocks cap-leak, preserves rollback & maxHeat>0 guard)', () => {
      const purgeEff = getCardEffect('survival-emergency-purge-shield', 'manual_vent_barrier');
      const canonicalPurge = CARD_BY_ID['survival-emergency-purge-shield']!;
      expect(purgeEff.maxBarrier).toBeGreaterThan(0);
      expect(purgeEff.barrierGrant).toBeGreaterThan(0);
      const bulwarkCard = EXPANSION_UPGRADE_CARDS.find(
        (c) => c.id === 'survival-kinetic-bulwark-slam',
      )!;
      const bulwarkEff = bulwarkCard.ruleHook.effects.find(
        (
          e,
        ): e is Extract<
          (typeof bulwarkCard.ruleHook.effects)[number],
          { readonly kind: 'kinetic_bulwark_slam' }
        > => e.kind === 'kinetic_bulwark_slam',
      );
      expect(bulwarkEff).toBeDefined();
      const bulwarkStartShield = bulwarkEff!.tideStartShield;
      const bulwarkMinMaxBarrier = bulwarkEff!.minMaxBarrier;
      expect(bulwarkStartShield).toBeGreaterThan(0);
      expect(bulwarkMinMaxBarrier).toBeGreaterThan(0);
      const expectedCombinedMax = Math.max(purgeEff.maxBarrier, bulwarkMinMaxBarrier);
      const expectedClearedGrant = Math.min(purgeEff.maxBarrier, purgeEff.barrierGrant);
      const expectedZeroBarrier = Math.min(
        expectedCombinedMax,
        Number((expectedClearedGrant + bulwarkStartShield).toFixed(2)),
      );
      const expectedFullBarrier = Math.min(
        expectedCombinedMax,
        Number((purgeEff.maxBarrier + bulwarkStartShield).toFixed(2)),
      );

      // A. Picking canonical #50 破罩反震壁 while #16 is armed:
      //    Cleared-tide cool-down resolves FIRST under cleared tide's ventBarrierMax, BEFORE prePickBarrierHp
      //    is captured for 04f7efb's additive newlyDraftedBarrierBonus!
      const runBulwarkPick = (initialBarrierHp: number, seed: number) => {
        const state = createSimState(seed, {
          totalTides: 5,
          maxHp: 120,
          enableUpgrades: true,
          includeExpansionCards: true,
          turretSpec: { ...DEFAULT_TURRET_SPEC, maxHeat: 100, coolRate: 20 },
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
            { count: 1, laneX: [TURRET_X], intermissionTicks: 36 },
          ),
        });
        expect(applyUpgradeCard(state, 'survival-emergency-purge-shield', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
        state.tide = 3; // upcomingTide = 4 >= #50 minTide (3)
        state.phase = 'upgrade';
        state.activeDraftKind = 'rule_card';
        state.turret.heat = 70;
        state.turret.overheated = false;
        state.cardMods.ventBarrierHp = initialBarrierHp;
        state.cardMods.ventBarrierArmed = true;
        state.cardMods.ventBarrierGrantsInTide = 0;
        state.upgradeChoices = [
          {
            id: 'survival-kinetic-bulwark-slam',
            name: '破罩反震壁',
            category: 'survival',
            summary: 'test',
            kind: 'rule_card',
          },
        ];
        stepSim(
          state,
          { aimX: TURRET_X, aimY: 200, holdFire: false, selectedCardIndex: 0 },
          undefined,
          ALL_IMPLEMENTED_UPGRADE_CARDS,
        );
        return {
          tide: state.tide,
          ventBarrierHp: state.cardMods.ventBarrierHp,
          ventBarrierMax: state.cardMods.ventBarrierMax,
          ventBarrierArmed: state.cardMods.ventBarrierArmed,
          hash: hashSimState(state),
          jsonHash: hashSimState(JSON.parse(JSON.stringify(state)) as SimState),
        };
      };

      const bulwarkZeroR1 = runBulwarkPick(0, 17201);
      const bulwarkZeroR2 = runBulwarkPick(0, 17201);
      expect(bulwarkZeroR1.tide).toBe(4);
      // Cleared-tide #16 grant + newly drafted #50 start shield (proves prePickBarrierHp does NOT wipe #16's grant!)
      expect(bulwarkZeroR1.ventBarrierHp).toBe(expectedZeroBarrier);
      expect(bulwarkZeroR1.ventBarrierHp).toBeGreaterThan(bulwarkStartShield);
      expect(bulwarkZeroR1.ventBarrierMax).toBe(expectedCombinedMax);
      expect(bulwarkZeroR1.ventBarrierArmed).toBe(false);
      expect(bulwarkZeroR2.hash).toBe(bulwarkZeroR1.hash);
      expect(bulwarkZeroR1.jsonHash).toBe(bulwarkZeroR1.hash);

      // Sub-check: #16 armed at full maxBarrier drafting #50 stays capped at maxBarrier pre-draft + #50 bonus clamped to combinedMax
      // (matching cards-expansion-audit-p0.test.ts)
      const bulwarkFullR1 = runBulwarkPick(purgeEff.maxBarrier, 17205);
      const bulwarkFullR2 = runBulwarkPick(purgeEff.maxBarrier, 17205);
      expect(bulwarkFullR1.tide).toBe(4);
      expect(bulwarkFullR1.ventBarrierHp).toBe(expectedFullBarrier);
      expect(bulwarkFullR1.ventBarrierMax).toBe(expectedCombinedMax);
      expect(bulwarkFullR1.ventBarrierArmed).toBe(false);
      expect(bulwarkFullR2.hash).toBe(bulwarkFullR1.hash);
      expect(bulwarkFullR1.jsonHash).toBe(bulwarkFullR1.hash);

      // B. Full-barrier #16 (maxBarrier/maxBarrier, armed) + cap-raising upgrade (no draft bonus):
      //    Cleared-tide barrier was ALREADY FULL -> MUST grant +0 (stay exact purgeEff.maxBarrier, NOT leak to raisedCap)!
      const raisedCap = purgeEff.maxBarrier + 12;
      const capRaiseCard: UpgradeCardDef = {
        ...canonicalPurge,
        id: 'synth-cap-raise-48',
        ruleHook: {
          ...canonicalPurge.ruleHook,
          effects: [{ ...purgeEff, barrierGrant: 0, maxBarrier: raisedCap }],
        },
        draftPolicy: { ...canonicalPurge.draftPolicy, exclusiveGroup: undefined },
      };
      const fullCapState = createSimState(17202, {
        totalTides: 2,
        maxHp: 120,
        enableUpgrades: true,
        upgradeCards: [canonicalPurge, capRaiseCard],
        turretSpec: { ...DEFAULT_TURRET_SPEC, maxHeat: 100, coolRate: 20 },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
          { count: 1, laneX: [TURRET_X] },
        ),
      });
      expect(applyUpgradeCard(fullCapState, 'survival-emergency-purge-shield')).toBe(true);
      fullCapState.phase = 'upgrade';
      fullCapState.activeDraftKind = 'rule_card';
      fullCapState.turret.heat = 70;
      fullCapState.turret.overheated = false;
      fullCapState.cardMods.ventBarrierHp = purgeEff.maxBarrier; // FULL!
      fullCapState.cardMods.ventBarrierArmed = true;
      fullCapState.cardMods.ventBarrierGrantsInTide = 0;
      fullCapState.upgradeChoices = [
        {
          id: 'synth-cap-raise-48',
          name: '扩罩测试',
          category: 'survival',
          summary: 'test',
          kind: 'rule_card',
        },
      ];
      stepSim(
        fullCapState,
        { aimX: TURRET_X, aimY: 200, holdFire: false, selectedCardIndex: 0 },
        undefined,
        [canonicalPurge, capRaiseCard],
      );
      expect(fullCapState.tide).toBe(2);
      expect(fullCapState.cardMods.ventBarrierMax).toBe(raisedCap);
      expect(fullCapState.cardMods.ventBarrierHp).toBe(purgeEff.maxBarrier); // exact pre-upgrade cap, NOT raisedCap!

      // C. Rejected upgrade (!applied) MUST cleanly roll back barrier state; maxHeat <= 0 MUST NOT grant
      const rollbackState = createSimState(17203, {
        totalTides: 2,
        maxHp: 120,
        enableUpgrades: true,
        turretSpec: { ...DEFAULT_TURRET_SPEC, maxHeat: 100, coolRate: 20 },
      });
      expect(applyUpgradeCard(rollbackState, 'survival-emergency-purge-shield')).toBe(true);
      rollbackState.phase = 'upgrade';
      rollbackState.activeDraftKind = 'rule_card';
      rollbackState.cardMods.ventBarrierHp = 0;
      rollbackState.cardMods.ventBarrierArmed = true;
      rollbackState.cardMods.ventBarrierGrantsInTide = 0;
      // Already owns maxStacks: 1 card -> applyUpgradeCard returns false!
      rollbackState.upgradeChoices = [
        {
          id: 'survival-emergency-purge-shield',
          name: '紧急泄压罩',
          category: 'survival',
          summary: 'dup',
          kind: 'rule_card',
        },
      ];
      const beforeHash = hashSimState(rollbackState);
      stepSim(rollbackState, { aimX: TURRET_X, aimY: 200, holdFire: false, selectedCardIndex: 0 });
      expect(rollbackState.phase).toBe('upgrade');
      expect(rollbackState.cardMods.ventBarrierHp).toBe(0);
      expect(rollbackState.cardMods.ventBarrierArmed).toBe(true);
      expect(rollbackState.cardMods.ventBarrierGrantsInTide).toBe(0);
      expect(hashSimState(rollbackState)).toBe(beforeHash);

      const zeroMaxHeatState = createSimState(17204, {
        totalTides: 2,
        maxHp: 120,
        enableUpgrades: true,
        turretSpec: { ...DEFAULT_TURRET_SPEC, maxHeat: 0, coolRate: 20 },
      });
      expect(applyUpgradeCard(zeroMaxHeatState, 'survival-emergency-purge-shield')).toBe(true);
      zeroMaxHeatState.phase = 'upgrade';
      zeroMaxHeatState.activeDraftKind = 'field_tuning';
      zeroMaxHeatState.cardMods.ventBarrierHp = 0;
      zeroMaxHeatState.cardMods.ventBarrierArmed = true;
      zeroMaxHeatState.cardMods.ventBarrierGrantsInTide = 0;
      zeroMaxHeatState.upgradeChoices = [
        {
          id: 'tuning-barrel-rifling',
          name: '膛线精校',
          category: 'tuning',
          summary: 'test',
          kind: 'field_tuning',
        },
      ];
      stepSim(zeroMaxHeatState, { aimX: TURRET_X, aimY: 200, holdFire: false, selectedCardIndex: 0 });
      expect(zeroMaxHeatState.tide).toBe(2);
      expect(zeroMaxHeatState.cardMods.ventBarrierHp).toBe(0);
    });

    it('[tide-sys 21:25 #15] skips fireStaggerSec (0.55s) on survival-reactive-counterbarrage when target === null (out-of-range spitter or lone melee breacher), while preserving stagger when a counter-shot fires & heat refund on hit', () => {
      const eff = getCardEffect('survival-reactive-counterbarrage', 'hit_triggered_counter_salvo');
      const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);

      // A. Out-of-range living spitter (target === null, 0 counter-shots fired)
      const runOutOfRange = (seed: number) => {
        const state = createSimState(seed, {
          ...mawOpts,
          turretSpec: { ...mawOpts.turretSpec, critChance: 0, coolRate: 0 },
          enableUpgrades: false,
          tideProvider: makeStaticTideProvider(
            { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
            { count: 0 },
          ),
        });
        expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);
        const farSpitterY = TURRET_Y - ((state.turret.spec.range ?? 760) + 20); // 860 - 780 = 80 > TOP_ENGAGE_Y, out of 760 range
        const farSpitter = makeTestAsher({
          id: 17501,
          kind: 'ember-spitter',
          archetype: 'spitter',
          x: TURRET_X,
          y: farSpitterY,
          stopRange: DEFENSE_LINE_Y - farSpitterY,
          rangedAttackIntervalTicks: 100,
          rangedCooldownTicks: 1,
          contactDamage: 5,
          hp: 300,
          maxHp: 300,
        });
        state.ashers.push(farSpitter);
        state.turret.heat = 40;
        state.turret.fireCooldown = 0;
        state.cardMods.fieldRepairHoldTicks = 25;

        const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
        return {
          counterHits: evs.filter((e) => e.type === 'hit' && e.isCounterSalvo === true).length,
          fireCooldown: state.turret.fireCooldown,
          heat: state.turret.heat,
          fieldRepairHoldTicks: state.cardMods.fieldRepairHoldTicks,
          spitterHp: farSpitter.hp,
          hash: hashSimState(state),
          jsonHash: hashSimState(JSON.parse(JSON.stringify(state)) as SimState),
        };
      };

      const oorR1 = runOutOfRange(17501);
      const oorR2 = runOutOfRange(17501);
      expect(oorR1.counterHits).toBe(0);
      expect(oorR1.spitterHp).toBe(300);
      // MUST NOT stagger main gun by 0.55s when 0 counter-shots fired!
      expect(oorR1.fireCooldown).toBe(0);
      // Heat refund on hit remains intact (contract parity with rule-cards-batch2.test.ts)
      expect(oorR1.heat).toBeCloseTo(40 - eff.heatRefundOnHit, 4);
      expect(oorR2.hash).toBe(oorR1.hash);
      expect(oorR1.jsonHash).toBe(oorR1.hash);

      // B. Lone melee breacher despawning with NO other enemies in range (target === null)
      const soloBreachState = createSimState(17502, {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker),
        turretSpec: {
          ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec,
          critChance: 0,
          coolRate: 0,
        },
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(soloBreachState, 'survival-reactive-counterbarrage')).toBe(true);
      soloBreachState.ashers.push(
        makeTestAsher({
          id: 17510,
          x: TURRET_X,
          y: DEFENSE_LINE_Y - 0.5,
          vy: 120,
          speed: 120,
          contactDamage: 10,
          hp: 40,
          maxHp: 40,
        }),
      );
      soloBreachState.turret.heat = 40;
      soloBreachState.turret.fireCooldown = 0;
      const soloEvs = stepSim(soloBreachState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(soloEvs.some((e) => e.type === 'hit' && e.isCounterSalvo === true)).toBe(false);
      expect(soloBreachState.turret.fireCooldown).toBe(0);

      // C. Positive control: in-range target DOES fire counter-shot and DOES apply exact fireStaggerSec (0.55s)
      const inRangeState = createSimState(17503, {
        ...mawOpts,
        turretSpec: { ...mawOpts.turretSpec, critChance: 0, coolRate: 0 },
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 999, speed: 0 },
          { count: 0 },
        ),
      });
      expect(applyUpgradeCard(inRangeState, 'survival-reactive-counterbarrage')).toBe(true);
      inRangeState.ashers.push(
        makeTestAsher({
          id: 17520,
          kind: 'ember-spitter',
          archetype: 'spitter',
          x: TURRET_X,
          y: DEFENSE_LINE_Y - 260,
          stopRange: 260,
          rangedAttackIntervalTicks: 100,
          rangedCooldownTicks: 1,
          contactDamage: 5,
          hp: 500,
          maxHp: 500,
        }),
      );
      inRangeState.turret.fireCooldown = 0;
      const inRangeEvs = stepSim(inRangeState, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(inRangeEvs.filter((e) => e.type === 'hit' && e.isCounterSalvo === true).length).toBe(1);
      expect(inRangeState.turret.fireCooldown).toBeCloseTo(eff.fireStaggerSec, 4);
    });
  });

  describe('18. [R42-D3 · P1] Boss ranged_barrage 30% maxShield backfire triggers #17 tide-armor-salvage-bounty', () => {
    function makeAshencrownP2(
      id: number,
      overrides: Partial<Asher> = {},
    ): Asher {
      const def = TIDEBRINGER_BY_ID['tidebringer-ashencrown']!;
      const bossSpec = makeTidebringerSpec(def, 1);
      return makeTestAsher({
        id,
        kind: def.id,
        name: def.name,
        archetype: 'warden',
        x: TURRET_X,
        y: 460,
        radius: bossSpec.radius,
        speed: 0,
        hp: 4000,
        maxHp: 7200,
        shield: 250,
        maxShield: 720,
        armor: 0,
        shieldDamageReduction: 0,
        isBoss: true,
        formIndex: 2,
        entranceComplete: true,
        phase1SummonTriggered: true,
        tidebringerId: def.id,
        phaseTransitionTicks: 0,
        summonCooldownTicks: 999,
        pressureCooldownTicks: 999,
        chargeInterruptThresholdRatio: 0.05,
        telegraphKind: 'ranged_barrage',
        telegraphDamageTaken: 300,
        telegraphTicksLeft: 30,
        telegraphTotalTicks: 75,
        ...overrides,
      });
    }

    function makeSalvageTestState(seed: number): SimState {
      const state = createSimState(seed, {
        maxHp: 120,
        enableUpgrades: false,
        turretSpec: {
          ...DEFAULT_TURRET_SPEC,
          spreadRad: 0,
          damage: 100,
          pierce: 1,
          critChance: 0,
          coolRate: 0,
          projectileSpeed: 2400,
        },
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 50, speed: 0 },
          { count: 0 },
        ),
      });
      state.tide = 20;
      state.hp = 80;
      return state;
    }

    it('(A) triggers #17 SSOT hull heal & nearby shield-strip pulse when ranged_barrage backfire shatters remaining Boss shield', () => {
      const eff = getCardEffect('tide-armor-salvage-bounty', 'armor_break_salvage_surge');
      const nearbyOffsetX = Math.min(100, Math.floor(eff.pulseRadius * ROAD_TO_WORLD_SCALE * 0.75));
      const runCase = (seed: number) => {
        const state = makeSalvageTestState(seed);
        expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);

        const boss = makeAshencrownP2(42301);
        const nearbyCarapace = makeTestAsher({
          id: 42302,
          kind: 'slag-carapace',
          archetype: 'armored',
          x: TURRET_X + nearbyOffsetX,
          y: 460,
          radius: 16,
          speed: 0,
          hp: 300,
          maxHp: 300,
          shield: 155,
          maxShield: 155,
        });
        state.ashers.push(boss, nearbyCarapace);

        let interruptEvents = 0;
        let hitEvents = 0;
        for (let t = 0; t < 20 && hitEvents === 0; t += 1) {
          const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
          for (const ev of evs) {
            if (ev.type === 'hit' && ev.targetId === boss.id) {
              hitEvents += 1;
            }
            if (
              ev.type === 'boss_ability' &&
              ev.targetId === boss.id &&
              ev.abilityKind === 'charge_interrupt'
            ) {
              interruptEvents += 1;
            }
          }
        }

        return {
          hitEvents,
          interruptEvents,
          bossShield: boss.shield,
          hp: state.hp,
          nearbyShield: nearbyCarapace.shield,
          hash: hashSimState(state),
          jsonHash: hashSimState(JSON.parse(JSON.stringify(state)) as SimState),
        };
      };

      const r1 = runCase(42301);
      const r2 = runCase(42301);
      expect(r1.hitEvents).toBe(1);
      expect(r1.interruptEvents).toBe(1);
      // Direct 100 dmg leaves shield=150 > 0, then 30% maxShield (-216) backfire drops shield to 0
      expect(r1.bossShield).toBe(0);
      // #17 MUST heal turret by hullHealOnBreak and strip nearby slag-carapace by nearbyShieldStripRatio
      expect(r1.hp).toBe(Number((80 + eff.hullHealOnBreak).toFixed(2)));
      expect(r1.nearbyShield).toBeCloseTo(155 * (1 - eff.nearbyShieldStripRatio), 4);
      expect(r2.hash).toBe(r1.hash);
      expect(r1.jsonHash).toBe(r1.hash);
    });

    it('(B) suppresses #17 backfire salvage trigger when isShieldBreakSuppressedExpansion (#31 ballistics-casing-bypass) is active', () => {
      const state = makeSalvageTestState(42311);
      expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);
      // Bidirectional draft conflict blocks drafting #31 when #17 is already active
      expect(applyUpgradeCard(state, 'ballistics-casing-bypass', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(false);
      // Verify defense-in-depth runtime suppression guard directly
      const em = cardsExpansion.getOrCreateExpansionMods(state);
      em.hasCasingBypass = true;
      em.casingSuppressShieldBreak = true;
      expect(cardsExpansion.isShieldBreakSuppressedExpansion(state)).toBe(true);

      const boss = makeAshencrownP2(42311);
      const nearbyCarapace = makeTestAsher({
        id: 42312,
        kind: 'slag-carapace',
        archetype: 'armored',
        x: TURRET_X + 100,
        y: 460,
        radius: 16,
        speed: 0,
        hp: 300,
        maxHp: 300,
        shield: 155,
        maxShield: 155,
      });
      state.ashers.push(boss, nearbyCarapace);

      let interruptEvents = 0;
      let hitEvents = 0;
      for (let t = 0; t < 20 && hitEvents === 0; t += 1) {
        const evs = stepSim(state, {
          aimX: boss.x,
          aimY: boss.y,
          holdFire: t === 0,
          throttleTier: 0,
        });
        for (const ev of evs) {
          if (ev.type === 'hit' && ev.targetId === boss.id) {
            hitEvents += 1;
          }
          if (
            ev.type === 'boss_ability' &&
            ev.targetId === boss.id &&
            ev.abilityKind === 'charge_interrupt'
          ) {
            interruptEvents += 1;
          }
        }
      }

      expect(hitEvents).toBe(1);
      expect(interruptEvents).toBe(1);
      expect(boss.shield).toBe(0);
      // #31 suppresses all shield-break triggers, including backfire shatter
      expect(state.hp).toBe(80);
      expect(nearbyCarapace.shield).toBe(155);
    });

    it('(C) triggers #17 exactly ONCE when direct bullet already broke Boss shield before ranged_barrage interrupt', () => {
      const eff = getCardEffect('tide-armor-salvage-bounty', 'armor_break_salvage_surge');
      const nearbyOffsetX = Math.min(100, Math.floor(eff.pulseRadius * ROAD_TO_WORLD_SCALE * 0.75));
      const state = makeSalvageTestState(42321);
      expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);

      // shield=80 < 100 direct dmg -> direct bullet breaks shield (shieldBroken=true, preInterruptShield=0)
      const boss = makeAshencrownP2(42321, { shield: 80 });
      const nearbyCarapace = makeTestAsher({
        id: 42322,
        kind: 'slag-carapace',
        archetype: 'armored',
        x: TURRET_X + nearbyOffsetX,
        y: 460,
        radius: 16,
        speed: 0,
        hp: 300,
        maxHp: 300,
        shield: 155,
        maxShield: 155,
      });
      state.ashers.push(boss, nearbyCarapace);

      let interruptEvents = 0;
      let hitEvents = 0;
      for (let t = 0; t < 20 && hitEvents === 0; t += 1) {
        const evs = stepSim(state, { aimX: boss.x, aimY: boss.y, holdFire: t === 0 });
        for (const ev of evs) {
          if (ev.type === 'hit' && ev.targetId === boss.id) {
            hitEvents += 1;
          }
          if (
            ev.type === 'boss_ability' &&
            ev.targetId === boss.id &&
            ev.abilityKind === 'charge_interrupt'
          ) {
            interruptEvents += 1;
          }
        }
      }

      expect(hitEvents).toBe(1);
      expect(interruptEvents).toBe(1);
      expect(boss.shield).toBe(0);
      // Must fire ONCE (+hullHealOnBreak, single stripRatio), NOT twice!
      expect(state.hp).toBe(Number((80 + eff.hullHealOnBreak).toFixed(2)));
      expect(nearbyCarapace.shield).toBeCloseTo(155 * (1 - eff.nearbyShieldStripRatio), 4);
    });

    it('(D) chains salvage cleanly with bounded depth when Boss A strip interrupts Boss B backfire shield-break (zero infinite recursion)', () => {
      const eff = getCardEffect('tide-armor-salvage-bounty', 'armor_break_salvage_surge');
      expect(eff.nearbyShieldStripRatio).toBeGreaterThan(0);
      expect(eff.nearbyShieldStripRatio).toBeLessThan(1);
      expect(eff.pulseRadius).toBeGreaterThan(0);
      const state = makeSalvageTestState(42331);
      expect(applyUpgradeCard(state, 'tide-armor-salvage-bounty', ALL_IMPLEMENTED_UPGRADE_CARDS)).toBe(true);

      // Derive chain Boss shield & pre-accumulated telegraph damage from live SSOT nearbyShieldStripRatio
      // so Boss A's salvage strip pushes Boss B over the 360 interrupt threshold while leaving remaining shield
      // in (0, 216] for the 30% maxShield backfire to shatter cleanly (independent of stripRatio balance tuning).
      const interruptThreshold = Math.round(7200 * 0.05); // 360
      const backfireShieldDmg = Math.round(720 * 0.3); // 216
      const bossChainShield = Math.min(
        300,
        Math.floor((backfireShieldDmg * 0.85) / (1 - eff.nearbyShieldStripRatio)),
      );
      const stripDmgOnChainBoss = bossChainShield * eff.nearbyShieldStripRatio;
      const chainTelegraphDamage = Math.max(
        0,
        Math.ceil(interruptThreshold - stripDmgOnChainBoss * 0.8),
      );
      expect(chainTelegraphDamage).toBeLessThan(interruptThreshold);
      expect(chainTelegraphDamage + stripDmgOnChainBoss).toBeGreaterThanOrEqual(interruptThreshold);
      expect(bossChainShield * (1 - eff.nearbyShieldStripRatio)).toBeGreaterThan(0);
      expect(bossChainShield * (1 - eff.nearbyShieldStripRatio)).toBeLessThanOrEqual(
        backfireShieldDmg,
      );

      // Derive pulse spacing from live SSOT pulseRadius so Boss B is strictly inside A's pulse,
      // while Boss C & nearBossBCarapace are strictly outside A's pulse yet strictly inside B's pulse.
      const pulseWorldR = eff.pulseRadius * ROAD_TO_WORLD_SCALE;
      const bossSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-ashencrown']!, 1);
      const bossHitReach = pulseWorldR + bossSpec.radius;
      const bossStepX = Math.round(bossHitReach * 0.65);
      const carapaceRadius = 16;
      const carapaceReach = pulseWorldR + carapaceRadius;
      const carapaceDx = Math.round(carapaceReach * 0.65);
      const carapaceDy = Math.round(carapaceReach * 0.45);

      const bossA = makeAshencrownP2(42331, {
        x: TURRET_X - bossStepX,
        y: 460,
        shield: 250,
        telegraphDamageTaken: 300,
      });
      const bossB = makeAshencrownP2(42332, {
        x: TURRET_X,
        y: 460,
        shield: bossChainShield,
        telegraphDamageTaken: chainTelegraphDamage,
      });
      const bossC = makeAshencrownP2(42333, {
        x: TURRET_X + bossStepX,
        y: 460,
        shield: bossChainShield,
        telegraphDamageTaken: chainTelegraphDamage,
      });
      const nearBossBCarapace = makeTestAsher({
        id: 42334,
        kind: 'slag-carapace',
        archetype: 'armored',
        x: bossB.x + carapaceDx,
        y: bossB.y + carapaceDy,
        radius: carapaceRadius,
        speed: 0,
        hp: 300,
        maxHp: 300,
        shield: 100,
        maxShield: 100,
      });
      state.ashers.push(bossA, bossB, bossC, nearBossBCarapace);

      const interruptedBossIds = new Set<number>();
      let hitEvents = 0;
      for (let t = 0; t < 25 && hitEvents === 0; t += 1) {
        const evs = stepSim(state, { aimX: bossA.x, aimY: bossA.y, holdFire: t === 0 });
        for (const ev of evs) {
          if (ev.type === 'hit' && ev.targetId === bossA.id) {
            hitEvents += 1;
          }
          if (ev.type === 'boss_ability' && ev.abilityKind === 'charge_interrupt') {
            interruptedBossIds.add(ev.targetId);
          }
        }
      }

      expect(hitEvents).toBe(1);
      expect(interruptedBossIds.has(bossA.id)).toBe(true);
      expect(interruptedBossIds.has(bossB.id)).toBe(true);
      expect(interruptedBossIds.has(bossC.id)).toBe(true);
      expect(bossA.shield).toBe(0);
      expect(bossB.shield).toBe(0);
      expect(bossC.shield).toBe(0);
      // Boss A salvage (+hullHealOnBreak) -> strips Boss B (interrupts -> backfire 0) -> Boss B chained salvage (+hullHealOnBreak, depth=1)
      // -> strips nearBossBCarapace and Boss C (interrupts -> backfire 0), depth-bounded so Boss C does NOT chain a 3rd heal.
      expect(state.hp).toBe(Number((80 + eff.hullHealOnBreak * 2).toFixed(2)));
      expect(nearBossBCarapace.shield).toBeCloseTo(100 * (1 - eff.nearbyShieldStripRatio), 4);
    });
  });
});
