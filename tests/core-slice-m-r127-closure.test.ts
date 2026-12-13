import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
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
  type VacuumSlipstreamLane,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock for AshtideScene strobe tests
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
// Scene Probe Helpers (R127-1 + R124)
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
  | 'knockback';

interface SceneSliceMProbe {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  sceneBrightOpenedThisFrame: boolean;
  sceneBrightBurstTick: number;
  externalSceneBrightLockMs: number;
  spitLockMs: number;
  externalExpansionBrightLockMs: number;
  expansionBrightCooldownMs: number;
  expansionBrightOwnerMask: number;
  expansionBrightBurstTick: number;
  expansionBrightBurstState: boolean;
  arcChainBrightCooldownMs: number;
  vacuumLaneBrightCooldownMs: number;
  vacuumLaneBrightCount: number;
  vacuumLaneMaxSeenId: number;
  hitImpactRingBrightCooldownMs: number;
  hitImpactRingBrightBurstTick: number;
  hitImpactRingBrightBurstState: boolean;
  sparkBrightCooldownMs: number;
  sparkBrightBurstTick: number;
  sparkBrightBurstState: boolean;
  bossFlankCueBrightCooldownMs: number;
  externalBossSpitBrightLockMs: number;
  bossFlankCueBrightBurstTick: number;
  bossFlankCueBrightBurstState: boolean;
  coolantBackwashSweepBrightCooldownMs: number;
  coolantBackwashSweepBright: boolean;
  bossLawSweepBrightCooldownMs: number;
  bossLawSweepBright: boolean;
  aegisDeflectedBoltBrightCooldownMs: number;
  externalAegisDeflectedBoltBrightLockMs: number;
  bossExternalAegisImpactLockMs: number;
  overheatUnlockBrightCooldownMs: number;
  overheatUnlockReticleMs: number;
  overheatRecoveryFx: {
    clear: () => void;
    getBrightCooldownRemainingMs: () => number;
    hasActiveBrightCooldown: () => boolean;
  };
  armorDeflectFxPool: {
    clear: () => void;
    getBrightCooldownRemainingMs: () => number;
    trigger: (input: {
      x: number;
      y: number;
      impactAngle: number;
      hardness: number;
    }) => boolean;
    getActiveSnapshots: () => ReadonlyArray<{ bright: boolean }>;
  };
  knockbackAfterimages: {
    clear: () => void;
    brightCooldownRemainingMs: number;
    recordKnockback: (input: {
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
      radius: number;
      tick: number;
    }) => boolean;
    getActiveSnapshots: () => ReadonlyArray<{ bright: boolean }>;
  };
  ashlingShatterPool: { reset: () => void; getBrightCooldownRemainingMs: () => number };
  ashlingAuraCollapsePool: { reset: () => void; getBrightCooldownRemainingMs: () => number };
  hordeSpecialFx: {
    reset: () => void;
    hasActiveBrightCooldown: () => boolean;
    triggerSpitterAttack: (
      sx: number,
      sy: number,
      tx: number,
      ty: number,
      acc: AccessibilitySettings,
      variant?: 'acid' | 'scorch',
    ) => void;
    getActiveSpitsView: () => ReadonlyArray<{ bright: boolean; impactBright: boolean }>;
  };
  hitFlashController: {
    reset: () => void;
    globalBrightCooldownRemainingMs: number;
    trigger: (targetId: string, durationSec: number, isCrit: boolean) => number;
    getFlashState: (
      targetId: string,
      acc: AccessibilitySettings,
    ) => { suppressedStrobe: boolean; alpha: number };
  };
  notifyCrossPoolBrightBurstOpened: (
    origin: CrossPoolOrigin,
    deferHordeBrightNotify?: boolean,
    isDelayedSpitImpact?: boolean,
    burstTick?: number,
  ) => void;
  acquireExpansionBright: (poolCooldownMs: number, tick: number, ownerBit: number) => boolean;
  syncVacuumLaneBrightStates: (lanes: readonly VacuumSlipstreamLane[] | undefined) => number;
  resetVacuumLaneBrightTracking: () => void;
  isVacuumLaneBright: (laneId: number) => boolean;
  acquireHitImpactRingBright: (tick: number) => boolean;
  acquireSparkBright: (tick: number) => boolean;
  canEmitBrightSpark: (tick: number) => boolean;
  acquireBossFlankCueBright: (tick: number) => boolean;
  triggerAshlingShieldShatter: (
    x: number,
    y: number,
    radius: number,
    variant: 'aegis' | 'brood' | 'boss',
  ) => boolean;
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

function mountScene(): SceneSliceMProbe {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneSliceMProbe;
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

function resetAllBrightPools(s: SceneSliceMProbe): void {
  s.ashlingShatterPool.reset();
  s.ashlingAuraCollapsePool.reset();
  s.hordeSpecialFx.reset();
  s.hitFlashController.reset();
  s.overheatRecoveryFx.clear();
  s.armorDeflectFxPool.clear();
  s.knockbackAfterimages.clear();
  s.resetAegisDeflectedBolts(false);
  s.resetVacuumLaneBrightTracking();
  s.sceneBrightOpenedThisFrame = false;
  s.sceneBrightBurstTick = -1;
  s.externalSceneBrightLockMs = 0;
  s.spitLockMs = 0;
  s.externalExpansionBrightLockMs = 0;
  s.expansionBrightCooldownMs = 0;
  s.expansionBrightOwnerMask = 0;
  s.expansionBrightBurstTick = -1;
  s.expansionBrightBurstState = false;
  s.arcChainBrightCooldownMs = 0;
  s.vacuumLaneBrightCooldownMs = 0;
  s.hitImpactRingBrightCooldownMs = 0;
  s.hitImpactRingBrightBurstTick = -1;
  s.hitImpactRingBrightBurstState = false;
  s.sparkBrightCooldownMs = 0;
  s.sparkBrightBurstTick = -1;
  s.sparkBrightBurstState = false;
  s.bossFlankCueBrightCooldownMs = 0;
  s.externalBossSpitBrightLockMs = 0;
  s.bossFlankCueBrightBurstTick = -1;
  s.bossFlankCueBrightBurstState = false;
  s.coolantBackwashSweepBrightCooldownMs = 0;
  s.coolantBackwashSweepBright = false;
  s.bossLawSweepBrightCooldownMs = 0;
  s.bossLawSweepBright = false;
  s.aegisDeflectedBoltBrightCooldownMs = 0;
  s.externalAegisDeflectedBoltBrightLockMs = 0;
  s.bossExternalAegisImpactLockMs = 0;
  s.overheatUnlockBrightCooldownMs = 0;
  s.overheatUnlockReticleMs = 0;
}

function fireHeatFlareBackwash(s: SceneSliceMProbe, tick: number): void {
  s.consumeSimEvents([
    {
      type: 'boss_ability',
      tick,
      targetId: 127101,
      kind: 'tidebringer-ironspine',
      abilityKind: 'heat_flare',
      phase: 'trigger',
      x: TURRET_X,
      y: 260,
      value: 0,
      counterplayBreak: true,
    } as SimEvent,
  ]);
}

function fireRuleOverrideLaw(s: SceneSliceMProbe, tick: number, lawIdx = 2): void {
  s.consumeSimEvents([
    {
      type: 'boss_ability',
      tick,
      targetId: 127102,
      kind: 'tidebringer-ashencrown',
      abilityKind: 'rule_override',
      phase: 'trigger',
      x: TURRET_X,
      y: 260,
      value: lawIdx,
    } as SimEvent,
  ]);
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const scene = activeScenes.pop()!;
    (scene as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// Sim Helpers (R127-2 + R127-3)
// ---------------------------------------------------------------------------

const FULL_60_CARDS = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

const IDLE_INPUT: SimInput = { aimX: TURRET_X, aimY: 360, holdFire: false };

function makeDormantTideProvider(): TideProvider {
  const cfg: TideConfig = {
    tide: 1,
    name: 'SliceM Test Tide',
    isBossTide: false,
    intermissionTicks: 0,
    groups: [
      {
        startDelayTicks: 99_999,
        count: 1,
        spawnIntervalTicks: 60,
        spec: {
          ...DEFAULT_ASHER_SPEC,
          maxHp: 500,
          speed: 45,
          radius: 14,
        },
      },
    ],
  };
  return (tide) => ({ ...cfg, tide });
}

function createCombatState(
  seed: number,
  turretId: 'ashrain' | 'cinderlob' | 'tidereel' | 'ridgebreaker' = 'ashrain',
): SimState {
  const def = TURRET_BY_ID[turretId];
  const state = createSimState(seed, {
    ...turretDefToCreateSimOptions(def),
    startTide: 5,
    totalTides: 20,
    enableUpgrades: false,
    tideProvider: makeDormantTideProvider(),
  });
  state.phase = 'combat';
  return state;
}

function injectAsher(state: SimState, overrides: Partial<Asher>): Asher {
  const id = overrides.id ?? state.nextEntityId++;
  const maxHp = overrides.maxHp ?? overrides.hp ?? 500;
  const speed = overrides.speed ?? 48;
  const asher: Asher = {
    id,
    kind: 'ash-crawler',
    name: '灰爬',
    archetype: 'crawler',
    x: TURRET_X,
    y: 400,
    vx: 0,
    vy: speed,
    radius: 14,
    hp: maxHp,
    maxHp,
    shield: overrides.shield ?? 0,
    maxShield: overrides.maxShield ?? overrides.shield ?? 0,
    armor: 0,
    hardness: 0,
    baseHardness: 0,
    speed,
    contactDamage: 10,
    reward: 1,
    isBoss: overrides.isBoss ?? false,
    formIndex: overrides.formIndex ?? 0,
    hitFlashMs: 0,
    ...overrides,
  };
  state.ashers.push(asher);
  return asher;
}

function measureMinOverlapRatio(ashers: readonly Asher[]): number {
  let minRatio = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ashers.length; i += 1) {
    const a = ashers[i]!;
    if (a.hp <= 0) continue;
    for (let j = i + 1; j < ashers.length; j += 1) {
      const b = ashers[j]!;
      if (b.hp <= 0) continue;
      const sumR = a.radius + b.radius;
      if (sumR <= 0) continue;
      const ratio = Math.hypot(a.x - b.x, a.y - b.y) / sumR;
      if (ratio < minRatio) minRatio = ratio;
    }
  }
  return minRatio;
}

// ---------------------------------------------------------------------------
// 1. [R127-1 · P0] + [R124] Cross-Pool Strobe Interlock & Delayed-Spit Guard
// ---------------------------------------------------------------------------

describe('Core Slice M — Fix 1: [R127-1 · P0] Expansion Cross-Pool Strobe Interlock & [R124] Delayed-Spit Boss Guard', () => {
  it('1A [R127-1]: acquireExpansionBright notifies cross-pool locks (>=340ms) without self-locking same-tick expansion co-bursts and blocks 16ms follow-up bursts across all non-expansion pools', () => {
    const s = mountScene();
    resetAllBrightPools(s);

    // 1. Primary expansion bright burst opens on tick 700
    expect(s.acquireExpansionBright(0, 700, 1), 'first expansion FX opens bright').toBe(true);
    expect(
      s.externalExpansionBrightLockMs,
      'expansion origin must NOT raise externalExpansionBrightLockMs (avoids self-locking sibling pools)',
    ).toBe(0);
    expect(s.sceneBrightOpenedThisFrame).toBe(true);

    // 2. All non-expansion pools must immediately be locked >= 340ms
    expect(s.externalSceneBrightLockMs, 'expansion locks externalSceneBrightLockMs >= 340').toBeGreaterThanOrEqual(340);
    expect(s.bossFlankCueBrightCooldownMs, 'expansion locks bossFlankCue >= 340').toBeGreaterThanOrEqual(340);
    expect(
      s.coolantBackwashSweepBrightCooldownMs,
      'expansion locks coolantBackwashSweep >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(s.bossLawSweepBrightCooldownMs, 'expansion locks bossLawSweep >= 340').toBeGreaterThanOrEqual(340);
    expect(s.aegisDeflectedBoltBrightCooldownMs, 'expansion locks aegis >= 340').toBeGreaterThanOrEqual(340);
    expect(
      s.externalAegisDeflectedBoltBrightLockMs,
      'expansion locks externalAegisDeflectedBoltBrightLockMs >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.ashlingShatterPool.getBrightCooldownRemainingMs(),
      'expansion locks ashlingShatterPool >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.ashlingAuraCollapsePool.getBrightCooldownRemainingMs(),
      'expansion locks ashlingAuraCollapsePool >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown(), 'expansion locks hordeSpecialFx').toBe(true);
    expect(
      s.hitFlashController.globalBrightCooldownRemainingMs,
      'expansion locks hitFlashController >= 340',
    ).toBeGreaterThanOrEqual(340);

    // 3. Same-tick sibling expansion FX still co-bursts cleanly
    expect(
      s.acquireExpansionBright(0, 700, 2),
      'same-tick sibling expansion FX remains bright',
    ).toBe(true);

    // 4. Next frame (16ms later, tick 701): spark, hitImpactRing, hitFlash, Boss, and Shatter MUST all be throttled
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.acquireSparkBright(701), 'spark @ t+16ms after expansion MUST be blocked').toBe(false);
    expect(s.canEmitBrightSpark(701), 'canEmitBrightSpark @ t+16ms MUST be false').toBe(false);
    expect(
      s.acquireHitImpactRingBright(701),
      'hitImpactRing @ t+16ms after expansion MUST be blocked',
    ).toBe(false);
    expect(
      s.acquireBossFlankCueBright(701),
      'bossFlankCue @ t+16ms after expansion MUST be blocked',
    ).toBe(false);
    expect(
      s.triggerAshlingShieldShatter(270, 360, 18, 'aegis'),
      'ashlingShatter @ t+16ms after expansion MUST be blocked',
    ).toBe(false);
    s.hitFlashController.trigger('r127-probe', 0.2, false);
    expect(
      s.hitFlashController.getFlashState('r127-probe', s.accessibility).suppressedStrobe,
      'hitFlash @ t+16ms after expansion MUST suppress strobe',
    ).toBe(true);

    // 5. After remaining 324ms drains -> scene_fx cleanly re-arms
    s.updateVisualEffects(324, 324, 0, 324, 324);
    expect(s.externalSceneBrightLockMs).toBe(0);
    expect(s.acquireSparkBright(722), 'spark re-arms after full 340ms').toBe(true);

    // 6. Rolling 1000ms WCAG 2.3.1 cap across alternating Expansion <-> scene_fx every 17ms
    resetAllBrightPools(s);
    const burstTimesMs: number[] = [];
    for (let step = 0; step < 80; step += 1) {
      const nowMs = step * 17;
      const tick = 800 + step;
      let opened = false;
      if (step % 2 === 0) {
        opened = s.acquireExpansionBright(s.arcChainBrightCooldownMs, tick, 1);
        if (opened) {
          s.arcChainBrightCooldownMs = 340;
        }
      } else {
        opened = s.acquireSparkBright(tick);
      }
      if (opened) {
        burstTimesMs.push(nowMs);
      }
      s.updateVisualEffects(17, 17, 0, 17, 17);
    }
    expect(burstTimesMs.length).toBeGreaterThan(0);
    for (const t0 of burstTimesMs) {
      const countIn1000 = burstTimesMs.filter((t) => t >= t0 && t < t0 + 1000).length;
      expect(
        countIn1000,
        `combined Expansion + scene_fx bright bursts in [${t0}, ${t0 + 1000}) must be <= 3`,
      ).toBeLessThanOrEqual(3);
    }

    // 7. Same-tick piggyback guard: when boss_flank opens first, same-tick expansion co-burst
    //    must NOT re-enter notifyCrossPoolBrightBurstOpened('expansion') and clobber 35BU Aegis invariant
    resetAllBrightPools(s);
    expect(s.acquireBossFlankCueBright(900), 'boss_flank opens first on tick 900').toBe(true);
    expect(s.externalAegisDeflectedBoltBrightLockMs, 'boss_flank keeps externalAegisLock === 0').toBe(0);
    expect(s.acquireExpansionBright(0, 900, 1), 'same-tick expansion co-bursts with boss_flank').toBe(true);
    expect(
      s.externalAegisDeflectedBoltBrightLockMs,
      'same-tick expansion piggyback must NOT double-notify or clobber boss externalAegisLock',
    ).toBe(0);
  });

  it('1B [R127-1]: syncVacuumLaneBrightStates locks all non-expansion pools (>=340ms) on BOTH fresh-lane and pre-aged-lane bright openings', () => {
    const s = mountScene();

    // Path 1: Fresh vacuum lane (calls acquireExpansionBright internally)
    resetAllBrightPools(s);
    s.sim.tick = 750;
    const freshLane: VacuumSlipstreamLane = {
      id: 1,
      x0: 270,
      y0: 760,
      x1: 270,
      y1: 200,
      halfWidthPx: 42,
      remainingTicks: 299,
      maxTicks: 300,
      createdAtTick: 750,
    };
    s.syncVacuumLaneBrightStates([freshLane]);
    expect(s.isVacuumLaneBright(1), 'fresh vacuum lane opens bright').toBe(true);
    expect(s.externalExpansionBrightLockMs).toBe(0);
    expect(s.externalSceneBrightLockMs).toBeGreaterThanOrEqual(340);
    expect(s.bossFlankCueBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBeGreaterThanOrEqual(340);
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.acquireSparkBright(751), 'spark blocked 16ms after fresh vacuum lane').toBe(false);

    // Path 2: Pre-aged vacuum lane (bypasses acquireExpansionBright when tickDelta >= 20 & preAgedElapsedMs >= 340)
    resetAllBrightPools(s);
    s.sim.tick = 800;
    const preAgedLane: VacuumSlipstreamLane = {
      id: 2,
      x0: 270,
      y0: 760,
      x1: 270,
      y1: 200,
      halfWidthPx: 42,
      remainingTicks: 200,
      maxTicks: 300,
      createdAtTick: 100,
    };
    s.syncVacuumLaneBrightStates([preAgedLane]);
    expect(s.isVacuumLaneBright(2), 'pre-aged vacuum lane opens bright').toBe(true);
    expect(s.externalExpansionBrightLockMs, 'pre-aged lane must not self-lock expansion').toBe(0);
    expect(
      s.externalSceneBrightLockMs,
      'pre-aged vacuum lane locks externalSceneBrightLockMs >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.bossFlankCueBrightCooldownMs,
      'pre-aged vacuum lane locks bossFlankCue >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.coolantBackwashSweepBrightCooldownMs,
      'pre-aged vacuum lane locks coolantBackwashSweep >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.bossLawSweepBrightCooldownMs,
      'pre-aged vacuum lane locks bossLawSweep >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.aegisDeflectedBoltBrightCooldownMs,
      'pre-aged vacuum lane locks aegis >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.ashlingShatterPool.getBrightCooldownRemainingMs(),
      'pre-aged vacuum lane locks shatter >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.ashlingAuraCollapsePool.getBrightCooldownRemainingMs(),
      'pre-aged vacuum lane locks collapse >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown(), 'pre-aged vacuum lane locks horde').toBe(true);
    expect(
      s.hitFlashController.globalBrightCooldownRemainingMs,
      'pre-aged vacuum lane locks hitFlash >= 340',
    ).toBeGreaterThanOrEqual(340);
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.acquireHitImpactRingBright(801), 'ring blocked 16ms after pre-aged vacuum lane').toBe(false);
    expect(s.acquireSparkBright(801), 'spark blocked 16ms after pre-aged vacuum lane').toBe(false);
    expect(s.acquireBossFlankCueBright(801), 'bossFlank blocked 16ms after pre-aged vacuum lane').toBe(false);
  });

  it('1C [R124]: delayed-spit notifyCrossPoolBrightBurstOpened preserves active (>0) Boss cooldowns while still raising <=0 and healing non-finite values', () => {
    const s = mountScene();

    // Direct call with active >0 Boss cooldowns: delayed spit impact must preserve cur > 0
    resetAllBrightPools(s);
    s.bossFlankCueBrightCooldownMs = 164;
    s.coolantBackwashSweepBrightCooldownMs = 164;
    s.bossLawSweepBrightCooldownMs = 164;
    s.aegisDeflectedBoltBrightCooldownMs = 164;
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, -1);
    expect(s.bossFlankCueBrightCooldownMs, 'delayed spit preserves active bossFlankCue=164').toBe(164);
    expect(
      s.coolantBackwashSweepBrightCooldownMs,
      'delayed spit preserves active coolantBackwashSweep=164',
    ).toBe(164);
    expect(s.bossLawSweepBrightCooldownMs, 'delayed spit preserves active bossLawSweep=164').toBe(164);
    expect(s.aegisDeflectedBoltBrightCooldownMs, 'parity with aegis=164').toBe(164);

    // End-to-end 240ms spitter flight (15 x 16ms) mirrors audit-r50 & 117.1 Direction C
    resetAllBrightPools(s);
    s.bossFlankCueBrightCooldownMs = 340;
    s.coolantBackwashSweepBrightCooldownMs = 340;
    s.bossLawSweepBrightCooldownMs = 340;
    s.aegisDeflectedBoltBrightCooldownMs = 340;
    s.hordeSpecialFx.triggerSpitterAttack(270, 400, 270, DEFENSE_LINE_Y, s.accessibility, 'acid');
    for (let k = 0; k < 15; k += 1) {
      s.updateVisualEffects(16, 16, 0, 16, 16);
    }
    expect(s.bossFlankCueBrightCooldownMs, '240ms spitter flight keeps bossFlankCue=100').toBeCloseTo(100, 4);
    expect(
      s.coolantBackwashSweepBrightCooldownMs,
      '240ms spitter flight keeps coolantBackwashSweep=100',
    ).toBeCloseTo(100, 4);
    expect(s.bossLawSweepBrightCooldownMs, '240ms spitter flight keeps bossLawSweep=100').toBeCloseTo(100, 4);
    expect(s.aegisDeflectedBoltBrightCooldownMs).toBeCloseTo(100, 4);
    // Draining the remaining 100ms reaches t=340ms (only ~164ms post-spit-impact): all 3 Boss channels MUST stay throttled end-to-end
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.bossFlankCueBrightCooldownMs).toBe(0);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(0);
    expect(s.bossLawSweepBrightCooldownMs).toBe(0);
    expect(s.externalBossSpitBrightLockMs).toBeGreaterThan(0);
    expect(
      s.acquireBossFlankCueBright(991),
      'end-to-end spitter flight keeps boss_flank throttled at t=340ms',
    ).toBe(false);
    fireHeatFlareBackwash(s, 992);
    expect(
      s.coolantBackwashSweepBright,
      'end-to-end spitter flight keeps boss_backwash throttled at t=340ms',
    ).toBe(false);
    fireRuleOverrideLaw(s, 993, 2);
    expect(
      s.bossLawSweepBright,
      'end-to-end spitter flight keeps boss_law throttled at t=340ms',
    ).toBe(false);
    // Draining the remaining post-impact lock cleanly re-arms Boss bright
    const remainPostSpit = s.externalBossSpitBrightLockMs;
    s.updateVisualEffects(remainPostSpit, remainPostSpit, 0, remainPostSpit, remainPostSpit);
    expect(s.externalBossSpitBrightLockMs).toBe(0);
    expect(
      s.acquireBossFlankCueBright(994),
      'end-to-end spitter flight cleanly re-arms boss_flank after full 340ms post-impact',
    ).toBe(true);

    // Delayed spit MUST still raise <= 0 and heal NaN / -Infinity to 340ms
    resetAllBrightPools(s);
    s.bossFlankCueBrightCooldownMs = 0;
    s.coolantBackwashSweepBrightCooldownMs = Number.NaN;
    s.bossLawSweepBrightCooldownMs = Number.NEGATIVE_INFINITY;
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, -1);
    expect(s.bossFlankCueBrightCooldownMs, 'delayed spit raises 0 -> 340').toBe(340);
    expect(s.coolantBackwashSweepBrightCooldownMs, 'delayed spit heals NaN -> 340').toBe(340);
    expect(s.bossLawSweepBrightCooldownMs, 'delayed spit heals -Infinity -> 340').toBe(340);

    // Non-delayed burst (isDelayedSpitImpact=false) still raises active <340 -> 340 and preserves >340
    resetAllBrightPools(s);
    s.bossFlankCueBrightCooldownMs = 164;
    s.coolantBackwashSweepBrightCooldownMs = 164;
    s.bossLawSweepBrightCooldownMs = 480;
    s.notifyCrossPoolBrightBurstOpened('horde', false, false, 950);
    expect(s.bossFlankCueBrightCooldownMs).toBe(340);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(340);
    expect(s.bossLawSweepBrightCooldownMs).toBe(480);

    // [R124 R2 P1] Delayed spit at t=176ms (primary Boss cooldowns = 164ms) MUST still enforce
    // a FULL 340ms post-impact lock (until t=516ms) across all 3 Boss channels via externalBossSpitBrightLockMs
    resetAllBrightPools(s);
    s.bossFlankCueBrightCooldownMs = 164;
    s.coolantBackwashSweepBrightCooldownMs = 164;
    s.bossLawSweepBrightCooldownMs = 164;
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, -1);
    expect(s.bossFlankCueBrightCooldownMs, 'R61 probe: primary bossFlankCue stays 164').toBe(164);
    expect(s.coolantBackwashSweepBrightCooldownMs, 'R61 probe: primary coolantBackwashSweep stays 164').toBe(164);
    expect(s.bossLawSweepBrightCooldownMs, 'R61 probe: primary bossLawSweep stays 164').toBe(164);

    // Drain remaining 164ms (t=176ms -> t=340ms): primary cooldowns hit 0, but ONLY 164ms post-impact elapsed!
    s.updateVisualEffects(164, 164, 0, 164, 164);
    expect(s.bossFlankCueBrightCooldownMs).toBe(0);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(0);
    expect(s.bossLawSweepBrightCooldownMs).toBe(0);

    // ALL 3 Boss channels MUST stay throttled (non-bright) at t=340ms (164ms post-impact)
    expect(
      s.acquireBossFlankCueBright(1001),
      'boss_flank @ t=340ms (164ms post-spit) MUST stay throttled',
    ).toBe(false);
    fireHeatFlareBackwash(s, 1002);
    expect(
      s.coolantBackwashSweepBright,
      'boss_backwash @ t=340ms (164ms post-spit) MUST stay throttled',
    ).toBe(false);
    fireRuleOverrideLaw(s, 1003, 2);
    expect(
      s.bossLawSweepBright,
      'boss_law @ t=340ms (164ms post-spit) MUST stay throttled',
    ).toBe(false);
    expect(
      s.externalBossSpitBrightLockMs,
      'externalBossSpitBrightLockMs holds remaining 176ms at t=340ms',
    ).toBeCloseTo(176, 4);

    // Hitstop freeze (effDtMs = 0) must NOT prematurely drain externalBossSpitBrightLockMs
    s.updateVisualEffects(16, 0, 16, 16, 16);
    expect(s.externalBossSpitBrightLockMs).toBeCloseTo(176, 4);

    // preserveCooldown = true transitions (resetTransientWorldFxPools(true) & enterUpgradePhase) preserve lock
    s.resetTransientWorldFxPools(true);
    expect(s.externalBossSpitBrightLockMs).toBeCloseTo(176, 4);
    expect(
      s.acquireBossFlankCueBright(1004),
      'boss_flank stays throttled after resetTransientWorldFxPools(true)',
    ).toBe(false);
    fireHeatFlareBackwash(s, 1005);
    expect(
      s.coolantBackwashSweepBright,
      'boss_backwash stays throttled after resetTransientWorldFxPools(true)',
    ).toBe(false);
    fireRuleOverrideLaw(s, 1006, 3);
    expect(
      s.bossLawSweepBright,
      'boss_law stays throttled after resetTransientWorldFxPools(true)',
    ).toBe(false);

    s.enterUpgradePhase();
    expect(s.externalBossSpitBrightLockMs).toBeCloseTo(176, 4);
    s.sim.phase = 'combat';
    expect(
      s.acquireBossFlankCueBright(1007),
      'boss_flank stays throttled after enterUpgradePhase()',
    ).toBe(false);
    fireHeatFlareBackwash(s, 1008);
    expect(
      s.coolantBackwashSweepBright,
      'boss_backwash stays throttled after enterUpgradePhase()',
    ).toBe(false);
    fireRuleOverrideLaw(s, 1009, 1);
    expect(
      s.bossLawSweepBright,
      'boss_law stays throttled after enterUpgradePhase()',
    ).toBe(false);

    // Drain remaining 176ms -> t=516ms (full 340ms post-impact elapsed) -> all 3 Boss channels cleanly re-arm
    s.updateVisualEffects(176, 176, 0, 176, 176);
    expect(s.externalBossSpitBrightLockMs).toBe(0);
    expect(
      s.acquireBossFlankCueBright(1010),
      'boss_flank cleanly re-arms at t=516ms (340ms post-spit)',
    ).toBe(true);
    expect(
      s.externalBossSpitBrightLockMs,
      'Boss origin must NOT raise externalBossSpitBrightLockMs (preserves Boss-to-Boss 3-channel split)',
    ).toBe(0);

    // Independent re-arm verification for boss_backwash and boss_law at t=516ms
    resetAllBrightPools(s);
    s.coolantBackwashSweepBrightCooldownMs = 164;
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, -1);
    s.updateVisualEffects(164, 164, 0, 164, 164);
    fireHeatFlareBackwash(s, 1020);
    expect(s.coolantBackwashSweepBright).toBe(false);
    s.updateVisualEffects(176, 176, 0, 176, 176);
    fireHeatFlareBackwash(s, 1021);
    expect(
      s.coolantBackwashSweepBright,
      'boss_backwash cleanly re-arms at t=516ms (340ms post-spit)',
    ).toBe(true);

    resetAllBrightPools(s);
    s.bossLawSweepBrightCooldownMs = 164;
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, -1);
    s.updateVisualEffects(164, 164, 0, 164, 164);
    fireRuleOverrideLaw(s, 1030, 2);
    expect(s.bossLawSweepBright).toBe(false);
    s.updateVisualEffects(176, 176, 0, 176, 176);
    fireRuleOverrideLaw(s, 1031, 2);
    expect(
      s.bossLawSweepBright,
      'boss_law cleanly re-arms at t=516ms (340ms post-spit)',
    ).toBe(true);

    // Fail-closed NaN self-heal on all 3 Boss gates and updateVisualEffects
    resetAllBrightPools(s);
    s.externalBossSpitBrightLockMs = Number.NaN;
    expect(s.acquireBossFlankCueBright(1040), 'NaN lock blocks boss_flank fail-closed').toBe(false);
    expect(s.externalBossSpitBrightLockMs, 'boss_flank self-heals NaN lock -> 340').toBe(340);

    resetAllBrightPools(s);
    s.externalBossSpitBrightLockMs = Number.NaN;
    fireHeatFlareBackwash(s, 1041);
    expect(s.coolantBackwashSweepBright, 'NaN lock blocks boss_backwash fail-closed').toBe(false);
    expect(s.externalBossSpitBrightLockMs, 'boss_backwash self-heals NaN lock -> 340').toBe(340);

    resetAllBrightPools(s);
    s.externalBossSpitBrightLockMs = Number.NaN;
    fireRuleOverrideLaw(s, 1042, 1);
    expect(s.bossLawSweepBright, 'NaN lock blocks boss_law fail-closed').toBe(false);
    expect(s.externalBossSpitBrightLockMs, 'boss_law self-heals NaN lock -> 340').toBe(340);

    s.externalBossSpitBrightLockMs = Number.POSITIVE_INFINITY;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(s.externalBossSpitBrightLockMs, 'updateVisualEffects self-heals Infinity lock -> 340').toBe(340);

    // preserveCooldown = false zeroes externalBossSpitBrightLockMs
    s.resetTransientWorldFxPools(false);
    expect(s.externalBossSpitBrightLockMs).toBe(0);

    // shutdown zeroes externalBossSpitBrightLockMs
    s.externalBossSpitBrightLockMs = 240;
    s.events.emit('shutdown');
    expect(s.externalBossSpitBrightLockMs, 'shutdown zeroes externalBossSpitBrightLockMs').toBe(0);
  });

  it('1D [R127-1 x #501]: enforces bidirectional 340ms interlock between expansion FX and #501 dev-combat FX pools (overheatRecoveryFx, armorDeflectFxPool, knockbackAfterimages)', () => {
    const s = mountScene();

    // Direction 1: acquireExpansionBright locks overheatRecoveryFx, overheatUnlockBrightCooldownMs, armorDeflectFxPool, and knockbackAfterimages >= 340ms
    resetAllBrightPools(s);
    expect(s.acquireExpansionBright(0, 1100, 1)).toBe(true);
    expect(s.overheatUnlockBrightCooldownMs, 'expansion locks overheatUnlock >= 340').toBeGreaterThanOrEqual(340);
    expect(
      s.overheatRecoveryFx.getBrightCooldownRemainingMs(),
      'expansion locks overheatRecoveryFx >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.armorDeflectFxPool.getBrightCooldownRemainingMs(),
      'expansion locks armorDeflectFxPool >= 340',
    ).toBeGreaterThanOrEqual(340);
    expect(
      s.knockbackAfterimages.brightCooldownRemainingMs,
      'expansion locks knockbackAfterimages >= 340',
    ).toBeGreaterThanOrEqual(340);

    // 16ms later: #501 FX pools must all emit throttled (non-bright)
    s.updateVisualEffects(16, 16, 0, 16, 16);
    s.armorDeflectFxPool.trigger({ x: 270, y: 400, impactAngle: -Math.PI / 2, hardness: 0.7 });
    expect(
      s.armorDeflectFxPool.getActiveSnapshots()[0]!.bright,
      'armorDeflect @ t+16ms after expansion MUST be non-bright',
    ).toBe(false);
    s.knockbackAfterimages.recordKnockback({
      fromX: 270,
      fromY: 420,
      toX: 270,
      toY: 390,
      radius: 14,
      tick: 1101,
    });
    expect(
      s.knockbackAfterimages.getActiveSnapshots()[0]!.bright,
      'knockbackAfterimage @ t+16ms after expansion MUST be non-bright',
    ).toBe(false);
    s.sim.turret.overheated = false;
    s.consumeSimEvents([{ type: 'overheat', tick: 1101, entered: false }]);
    expect(
      s.overheatUnlockReticleMs,
      'overheat unlock reticle flash @ t+16ms after expansion MUST stay suppressed',
    ).toBe(0);

    // Pre-aged vacuum lane also locks all 3 #501 FX pools
    resetAllBrightPools(s);
    s.sim.tick = 1150;
    s.syncVacuumLaneBrightStates([
      {
        id: 11,
        x0: 270,
        y0: 760,
        x1: 270,
        y1: 200,
        halfWidthPx: 42,
        remainingTicks: 200,
        maxTicks: 300,
        createdAtTick: 100,
      },
    ]);
    expect(s.isVacuumLaneBright(11)).toBe(true);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBeGreaterThanOrEqual(340);

    // Direction 2: Each #501 origin ('overheat', 'armorDeflect', 'knockback') locks externalExpansionBrightLockMs >= 340ms and blocks acquireExpansionBright 16ms later
    for (const [idx, origin] of (['overheat', 'armorDeflect', 'knockback'] as const).entries()) {
      resetAllBrightPools(s);
      const t0 = 1200 + idx * 10;
      s.sim.tick = t0;
      s.notifyCrossPoolBrightBurstOpened(origin, false, false, t0);
      expect(
        s.externalExpansionBrightLockMs,
        `${origin} locks externalExpansionBrightLockMs >= 340`,
      ).toBeGreaterThanOrEqual(340);
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(
        s.acquireExpansionBright(0, t0 + 1, 1),
        `acquireExpansionBright @ t+16ms after ${origin} MUST be blocked`,
      ).toBe(false);
    }

    // Real overheat exit event path locks expansion >= 340ms
    resetAllBrightPools(s);
    s.sim.tick = 1250;
    s.sim.turret.overheated = false;
    s.consumeSimEvents([{ type: 'overheat', tick: 1250, entered: false }]);
    expect(
      s.externalExpansionBrightLockMs,
      'real overheat exit event locks externalExpansionBrightLockMs >= 340',
    ).toBeGreaterThanOrEqual(340);
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.acquireExpansionBright(0, 1251, 1)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. [R127-2 · P1] #60 Gravity Barricade Overlap & Pinch Deadlock Closure
// ---------------------------------------------------------------------------

describe('Core Slice M — Fix 2: [R127-2 · P1] #60 Gravity Barricade Halted Immunity & Overlap Damping', () => {
  it('2A [R127-2]: stepGravityBarricadePullExpansion skips halted scorch-hexers (vy === 0) so they never drift laterally into overlap', () => {
    const s = createCombatState(12721, 'ridgebreaker');
    s.tide = 5;
    expect(applyUpgradeCard(s, 'tide-gravity-barricade-rig', FULL_60_CARDS)).toBe(true);

    // Two halted scorch-hexers standing at y=415 inside barricade slow radius (center chute + near left wing)
    const hexA = injectAsher(s, {
      id: 127201,
      kind: 'scorch-hexer',
      name: '炙喉热蚀',
      archetype: 'spitter',
      x: 220,
      y: 415,
      radius: 16,
      hp: 800,
      maxHp: 800,
      speed: 0,
      vy: 0,
      stopRange: 405,
      rangedAttackIntervalTicks: 9999,
      rangedCooldownTicks: 9999,
    });
    const hexB = injectAsher(s, {
      id: 127202,
      kind: 'scorch-hexer',
      name: '炙喉热蚀',
      archetype: 'spitter',
      x: 260,
      y: 415,
      radius: 16,
      hp: 800,
      maxHp: 800,
      speed: 0,
      vy: 0,
      stopRange: 405,
      rangedAttackIntervalTicks: 9999,
      rangedCooldownTicks: 9999,
    });

    const startXA = hexA.x;
    const startXB = hexB.x;
    let minRatio = Number.POSITIVE_INFINITY;
    for (let t = 0; t < 120; t += 1) {
      stepSim(s, IDLE_INPUT);
      const r = measureMinOverlapRatio(s.ashers);
      if (r < minRatio) minRatio = r;
    }

    expect(hexA.x, 'halted scorch-hexer A must NOT be laterally pulled by #60').toBeCloseTo(startXA, 5);
    expect(hexB.x, 'halted scorch-hexer B must NOT be laterally pulled by #60').toBeCloseTo(startXB, 5);
    expect(minRatio, 'halted scorch-hexers maintain non-overlapping spacing >= 0.98').toBeGreaterThanOrEqual(0.98);

    // Non-finite barricade hp (NaN / +Infinity) must be treated as inactive by hasActiveGravityBarricade (P2 parity)
    for (const d of s.deployables ?? []) {
      if (d.kind === 'gravity_barricade') {
        d.hp = Number.POSITIVE_INFINITY;
      }
    }
    stepSim(s, IDLE_INPUT);
    expect(Number.isFinite(hexA.x) && Number.isFinite(hexB.x)).toBe(true);
    for (const d of s.deployables ?? []) {
      if (d.kind === 'gravity_barricade') {
        d.hp = Number.NaN;
      }
    }
    stepSim(s, IDLE_INPUT);
    expect(Number.isFinite(hexA.x) && Number.isFinite(hexB.x)).toBe(true);
  });

  it('2B [R127-2]: 12-crawler dense formation under #60 gravity-barricade-rig avoids <0.85 compression and pinch-stall deadlock over 240 ticks', () => {
    const s = createCombatState(12722, 'ridgebreaker');
    s.tide = 5;
    expect(applyUpgradeCard(s, 'tide-gravity-barricade-rig', FULL_60_CARDS)).toBe(true);

    // 12 crawlers in a 4x3 grid entering the #60 center pull chute (195..345, y=350..416)
    const startYById = new Map<number, number>();
    const cols = [210, 250, 290, 330];
    const rows = [340, 376, 412];
    let nextId = 127210;
    for (const ry of rows) {
      for (const cx of cols) {
        const a = injectAsher(s, {
          id: nextId++,
          kind: 'ash-crawler',
          x: cx,
          y: ry,
          radius: 14,
          hp: 2000,
          maxHp: 2000,
          speed: 52,
          vy: 52,
          contactDamage: 1,
        });
        startYById.set(a.id, ry);
      }
    }
    expect(measureMinOverlapRatio(s.ashers), 'initial 12-crawler grid starts separated >= 1.0').toBeGreaterThanOrEqual(1.0);

    let minRatio = Number.POSITIVE_INFINITY;
    let severeOverlapTicks = 0;
    for (let t = 0; t < 240; t += 1) {
      stepSim(s, IDLE_INPUT);
      const r = measureMinOverlapRatio(s.ashers);
      if (r < minRatio) minRatio = r;
      if (r < 0.85) severeOverlapTicks += 1;
    }

    let minAdvanceY = Number.POSITIVE_INFINITY;
    for (const a of s.ashers) {
      const sy = startYById.get(a.id);
      if (sy !== undefined) {
        const adv = a.y - sy;
        if (adv < minAdvanceY) minAdvanceY = adv;
      }
    }

    expect(
      minRatio,
      '12 crawlers under #60 must stay >= 0.85 minDist/sumR (no 0.707 compression)',
    ).toBeGreaterThanOrEqual(0.85);
    expect(severeOverlapTicks, '0 ticks with minDist/sumR < 0.85').toBe(0);
    expect(
      minAdvanceY,
      'no crawler may pinch-stall under #60 over 240 ticks (must advance >= 60px)',
    ).toBeGreaterThanOrEqual(60);
  });
});

// ---------------------------------------------------------------------------
// 3. [R127-3 · P1] Projectile critMultApplied Ricochet & #19 Parity
// ---------------------------------------------------------------------------

describe('Core Slice M — Fix 3: [R127-3 · P1] critMultApplied Ricochet Propagation & #19 Harvest Stamping', () => {
  it('3A [R127-3A]: all 4 ricochet childProj constructors preserve parent fire-time critMultApplied across #27 wind transitions', () => {
    const makeKilnRicochetState = (
      seed: number,
      turretId: 'cinderlob' | 'tidereel' | 'ashrain',
    ): SimState => {
      const s = createCombatState(seed, turretId);
      s.tide = 5;
      expect(applyUpgradeCard(s, 'tide-kiln-draft-bellows', FULL_60_CARDS)).toBe(true);
      if (turretId === 'ashrain') {
        expect(applyUpgradeCard(s, 'ballistics-ricochet-edge', FULL_60_CARDS)).toBe(true);
      } else {
        s.cardMods.ricochetBounces = 1;
        s.cardMods.ricochetSearchRadius = 200;
        s.cardMods.ricochetBouncedDamageMult = 0.86;
        s.cardMods.ricochetDirectDamageMult = 0.64;
      }
      s.turret.spec = {
        ...s.turret.spec,
        critChance: 1.0,
        spreadRad: 0,
        heatSpreadRad: 0,
      };
      s.expansionMods!.kilnDraftActiveTicks = 300;
      s.expansionMods!.kilnDraftCooldownTicks = 600;
      return s;
    };

    // --- Path 1: delayed_mortar blast ricochet (engine.ts ~9959) ---
    {
      const s = makeKilnRicochetState(12731, 'cinderlob');
      injectAsher(s, { id: 127311, x: TURRET_X, y: 500, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
      injectAsher(s, { id: 127312, x: TURRET_X + 120, y: 500, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
      stepSim(s, { aimX: TURRET_X, aimY: 500, holdFire: true, throttleTier: 1 });
      const parent = s.projectiles[0]!;
      expect(parent.delivery).toBe('delayed_mortar');
      expect(parent.isCrit).toBe(true);
      const expectedCritMult = parent.critMultApplied!;
      expect(expectedCritMult).toBeGreaterThan(1.7);
      // End wind mid-flight before detonation
      s.expansionMods!.kilnDraftActiveTicks = 0;

      let foundChild = false;
      let childCritMult: number | undefined;
      for (let t = 0; t < 120 && !foundChild; t += 1) {
        stepSim(s, IDLE_INPUT);
        const child = s.projectiles.find((p) => p.isRicochetShot === true);
        if (child !== undefined) {
          foundChild = true;
          childCritMult = child.critMultApplied;
          break;
        }
      }
      expect(foundChild, 'Path 1 must spawn a ricochet childProj').toBe(true);
      expect(childCritMult, 'Path 1 (delayed_mortar ricochet) childProj must preserve critMultApplied').toBeCloseTo(
        expectedCritMult,
        6,
      );
    }

    // --- Path 2: returning_blade outbound pierce+ricochet (engine.ts ~10234) ---
    {
      const s = makeKilnRicochetState(12732, 'tidereel');
      s.turret.spec = { ...s.turret.spec, projectileSpeed: 600, pierce: 3 };
      injectAsher(s, { id: 127321, x: TURRET_X, y: 560, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
      injectAsher(s, { id: 127322, x: TURRET_X + 110, y: 560, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
      stepSim(s, { aimX: TURRET_X, aimY: 340, holdFire: true, throttleTier: 1 });
      const parent = s.projectiles[0]!;
      expect(parent.delivery).toBe('returning_blade');
      expect(parent.isCrit).toBe(true);
      expect(parent.pierceLeft).toBeGreaterThan(0);
      expect(parent.bouncesLeft).toBeGreaterThan(0);
      const expectedCritMult = parent.critMultApplied!;
      expect(expectedCritMult).toBeGreaterThan(1.7);
      s.expansionMods!.kilnDraftActiveTicks = 0;

      let foundChild = false;
      let childCritMult: number | undefined;
      for (let t = 0; t < 60 && !foundChild; t += 1) {
        stepSim(s, IDLE_INPUT);
        const child = s.projectiles.find((p) => p.isRicochetShot === true);
        if (child !== undefined) {
          foundChild = true;
          childCritMult = child.critMultApplied;
          break;
        }
      }
      expect(foundChild, 'Path 2 must spawn a ricochet childProj').toBe(true);
      expect(
        childCritMult,
        'Path 2 (returning_blade outbound ricochet) childProj must preserve critMultApplied',
      ).toBeCloseTo(expectedCritMult, 6);
    }

    // --- Path 3: returning_blade return-leg pierce+ricochet (engine.ts ~10717) ---
    {
      const s = makeKilnRicochetState(12733, 'tidereel');
      s.turret.spec = { ...s.turret.spec, projectileSpeed: 700, pierce: 3 };
      // Fire cleanly to apex (no target on outbound), then place targets on the return flank arc
      stepSim(s, { aimX: TURRET_X, aimY: 360, holdFire: true, throttleTier: 1 });
      const parent = s.projectiles[0]!;
      expect(parent.delivery).toBe('returning_blade');
      expect(parent.isCrit).toBe(true);
      const expectedCritMult = parent.critMultApplied!;
      expect(expectedCritMult).toBeGreaterThan(1.7);
      s.expansionMods!.kilnDraftActiveTicks = 0;

      // Advance until blade enters 'return' phase
      for (let t = 0; t < 120 && parent.bladePhase !== 'return'; t += 1) {
        stepSim(s, IDLE_INPUT);
      }
      expect(parent.bladePhase, 'blade entered return phase').toBe('return');
      // Place target A directly in the blade's next return step and target B nearby for ricochet
      const nextStepX = parent.x + parent.vx * (1 / 60);
      const nextStepY = parent.y + parent.vy * (1 / 60);
      injectAsher(s, {
        id: 127331,
        x: nextStepX,
        y: nextStepY,
        radius: 26,
        hp: 5000,
        maxHp: 5000,
        speed: 0,
        vy: 0,
      });
      injectAsher(s, {
        id: 127332,
        x: nextStepX + 90,
        y: nextStepY,
        radius: 18,
        hp: 5000,
        maxHp: 5000,
        speed: 0,
        vy: 0,
      });

      let foundChild = false;
      let childCritMult: number | undefined;
      for (let t = 0; t < 30 && !foundChild; t += 1) {
        stepSim(s, IDLE_INPUT);
        const child = s.projectiles.find((p) => p.isRicochetShot === true);
        if (child !== undefined) {
          foundChild = true;
          childCritMult = child.critMultApplied;
          break;
        }
      }
      expect(foundChild, 'Path 3 must spawn a ricochet childProj').toBe(true);
      expect(
        childCritMult,
        'Path 3 (returning_blade return-leg ricochet) childProj must preserve critMultApplied',
      ).toBeCloseTo(expectedCritMult, 6);
    }

    // --- Path 4: standard projectile pierce+ricochet (engine.ts ~11085) ---
    {
      const s = makeKilnRicochetState(12734, 'ashrain');
      s.turret.spec = { ...s.turret.spec, projectileSpeed: 500, pierce: 2 };
      injectAsher(s, { id: 127341, x: TURRET_X, y: 580, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
      injectAsher(s, { id: 127342, x: TURRET_X + 55, y: 580, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });
      stepSim(s, { aimX: TURRET_X, aimY: 580, holdFire: true, throttleTier: 1 });
      const parent = s.projectiles[0]!;
      expect(parent.isCrit).toBe(true);
      expect(parent.pierceLeft).toBeGreaterThan(0);
      expect(parent.bouncesLeft).toBeGreaterThan(0);
      const expectedCritMult = parent.critMultApplied!;
      expect(expectedCritMult).toBeGreaterThan(1.7);
      s.expansionMods!.kilnDraftActiveTicks = 0;

      let foundChild = false;
      let childCritMult: number | undefined;
      for (let t = 0; t < 60 && !foundChild; t += 1) {
        stepSim(s, IDLE_INPUT);
        const child = s.projectiles.find((p) => p.isRicochetShot === true);
        if (child !== undefined) {
          foundChild = true;
          childCritMult = child.critMultApplied;
          break;
        }
      }
      expect(foundChild, 'Path 4 must spawn a ricochet childProj').toBe(true);
      expect(
        childCritMult,
        'Path 4 (standard pierce+ricochet) childProj must preserve critMultApplied',
      ).toBeCloseTo(expectedCritMult, 6);
    }
  });

  it('3B [R127-3B]: #19 tide-split-harvest (offspringCritMultPerKill > 0, WITHOUT #27) stamps fire-time critMultApplied and keeps mid-flight #42 pylon relay damage invariant across stack transitions', () => {
    const runHarvestRelay = (stacksAtFire: number, stacksAtImpact: number): {
      stamped: number | undefined;
      expectedAtFire: number;
      relayDmg: number;
    } => {
      const s = createCombatState(12735, 'ashrain');
      s.tide = 5;
      expect(applyUpgradeCard(s, 'tide-split-harvest', FULL_60_CARDS)).toBe(true);
      expect(applyUpgradeCard(s, 'ballistics-arc-pylon-beacon', FULL_60_CARDS)).toBe(true);
      expect(s.expansionMods?.hasKilnDraftBellows).not.toBe(true);
      expect(s.cardMods.offspringCritMultPerKill).toBeGreaterThan(0);
      const expectedAtFire =
        s.turret.spec.critMultiplier + stacksAtFire * s.cardMods.offspringCritMultPerKill;
      s.turret.spec = {
        ...s.turret.spec,
        critChance: 1.0,
        spreadRad: 0,
        heatSpreadRad: 0,
        projectileSpeed: 600,
      };
      s.cardMods.offspringHarvestStacks = stacksAtFire;
      s.deployables = [
        {
          id: 127351,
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
      injectAsher(s, { id: 127352, x: TURRET_X + 60, y: 520, hp: 5000, maxHp: 5000, speed: 0, vy: 0 });

      stepSim(s, { aimX: TURRET_X, aimY: 520, holdFire: true, throttleTier: 1 });
      expect(s.projectiles.length).toBeGreaterThan(0);
      const stamped = s.projectiles[0]!.critMultApplied;

      // Flip harvest stacks mid-flight before pylon relay triggers
      s.cardMods.offspringHarvestStacks = stacksAtImpact;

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
      return { stamped, expectedAtFire, relayDmg };
    };

    const control = runHarvestRelay(12, 12);
    const firedHighLandsZero = runHarvestRelay(12, 0);
    const firedZeroLandsHigh = runHarvestRelay(0, 12);

    expect(control.stamped, 'critMultApplied must be stamped when offspringCritMultPerKill > 0').toBeCloseTo(
      control.expectedAtFire,
      6,
    );
    expect(firedZeroLandsHigh.stamped, '0-stack crit still stamps base critMult').toBeCloseTo(
      firedZeroLandsHigh.expectedAtFire,
      6,
    );
    expect(control.relayDmg).toBeGreaterThan(0);
    expect(
      firedHighLandsZero.relayDmg,
      '12-stack crit detonating after stack reset to 0 must NOT leak +24% relay damage',
    ).toBeCloseTo(control.relayDmg, 4);
    expect(
      firedZeroLandsHigh.relayDmg,
      '0-stack crit detonating after gaining 12 stacks must NOT lose -19% relay damage',
    ).toBeCloseTo(control.relayDmg, 4);
  });
});
