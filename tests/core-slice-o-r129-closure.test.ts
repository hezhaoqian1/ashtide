import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_UPGRADE_CARDS,
  BATCH4A1_EXPANSION_CARDS,
  BATCH4B1_EXPANSION_CARDS,
  BATCH4B2_EXPANSION_CARDS,
} from '../src/data/cardsExpansion.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX,
  ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX,
  ARMOR_DEFLECT_STEEL_FLASH_HEX,
  ARMOR_DEFLECT_STEEL_STEADY_HEX,
  ArmorDeflectFxPool,
  DEFAULT_ACCESSIBILITY,
  KNOCKBACK_NORMAL_RIM_FLASH_HEX,
  KNOCKBACK_NORMAL_RIM_STEADY_HEX,
  KNOCKBACK_SKID_NORMAL_FLASH_HEX,
  KNOCKBACK_SKID_NORMAL_STEADY_HEX,
  KnockbackAfterimagePool,
  OVERHEAT_RECOVERY_CORE_FLASH_HEX,
  OVERHEAT_RECOVERY_CORE_STEADY_HEX,
  OVERHEAT_RECOVERY_CYAN_FLASH_HEX,
  OVERHEAT_RECOVERY_CYAN_STEADY_HEX,
  OverheatRecoveryFxController,
  WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX,
  WEAPON_MUZZLE_EMBER_NORMAL_HEX,
  WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX,
  drawWeaponMuzzleFlash,
  resolveArmorDeflectFlash,
  resolveOverheatRecoveryFlash,
  resolveWeaponMuzzleFlashIntensity,
  type AccessibilitySettings,
  type HitRecoilController,
  type TurretClipBounds,
} from '../src/render/index.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  TICK_RATE,
  TURRET_X,
  TURRET_Y,
  applyUpgradeCard,
  createSimState,
  hashSimState,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type EmergencyBulkheadEvent,
  type FireEvent,
  type OverheatBlastEvent,
  type SimEvent,
  type SimState,
  type ThermalShieldCapacitorEvent,
  type TideConfig,
  type TideProvider,
  type TurretHitEvent,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Headless Phaser + Recording Graphics Harness (Zero DOM / Zero Network)
// ---------------------------------------------------------------------------

const { MockSceneBase, RecordingGraphics } = vi.hoisted(() => {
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

  class RecordingGraphics {
    public readonly shapes: Array<{
      readonly color: number;
      readonly alpha: number;
      readonly points: ReadonlyArray<readonly [number, number]>;
    }> = [];
    public strokePathCalls = 0;
    public nonFiniteArgs = 0;
    private fillColor = 0;
    private fillAlpha = 1;
    private curPath: Array<readonly [number, number]> = [];
    public fillTriangle?: (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => RecordingGraphics;

    public constructor(mode: 'webgl' | 'canvas2d' = 'canvas2d') {
      if (mode === 'webgl') {
        this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
          this.checkFinite(x0, y0, x1, y1, x2, y2);
          this.shapes.push({
            color: this.fillColor,
            alpha: this.fillAlpha,
            points: [
              [x0, y0],
              [x1, y1],
              [x2, y2],
            ],
          });
          return this;
        };
      }
    }

    private checkFinite(...vals: number[]): void {
      for (const v of vals) {
        if (!Number.isFinite(v)) this.nonFiniteArgs += 1;
      }
    }

    public clear(): this {
      this.shapes.length = 0;
      this.strokePathCalls = 0;
      this.nonFiniteArgs = 0;
      this.curPath = [];
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public beginPath(): this {
      this.curPath = [];
      return this;
    }
    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.curPath.push([x, y]);
      return this;
    }
    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.curPath.push([x, y]);
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      if (this.curPath.length >= 3) {
        this.shapes.push({
          color: this.fillColor,
          alpha: this.fillAlpha,
          points: this.curPath.slice(),
        });
      }
      this.curPath = [];
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      this.curPath = [];
      return this;
    }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setScale(): this { return this; }
    public setVisible(): this { return this; }
    public setAlpha(): this { return this; }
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
      graphics: () => new RecordingGraphics('webgl'),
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

  return { MockSceneBase, RecordingGraphics };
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
// Scene & Sim Probe Helpers
// ---------------------------------------------------------------------------

type RecordingGraphicsInst = InstanceType<typeof RecordingGraphics>;

interface SceneSliceOProbe {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  worldGfx: RecordingGraphicsInst;
  fxGfx: RecordingGraphicsInst;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  muzzleFlashBrightCooldownMs: number;
  chainSweepBrightCooldownMs: number;
  chainSweeps: Array<{ active: boolean; bright: boolean; elapsedMs: number; lifeMs: number }>;
  sceneBrightOpenedThisFrame: boolean;
  sceneBrightBurstTick: number;
  externalSceneBrightLockMs: number;
  spitLockMs: number;
  externalExpansionBrightLockMs: number;
  expansionBrightCooldownMs: number;
  expansionBrightOwnerMask: number;
  expansionBrightBurstTick: number;
  expansionBrightBurstState: boolean;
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
  bossLawSweepBrightCooldownMs: number;
  aegisDeflectedBoltBrightCooldownMs: number;
  externalAegisDeflectedBoltBrightLockMs: number;
  bossExternalAegisImpactLockMs: number;
  overheatUnlockBrightCooldownMs: number;
  overheatRecoveryFx: OverheatRecoveryFxController;
  armorDeflectFxPool: ArmorDeflectFxPool;
  knockbackAfterimages: KnockbackAfterimagePool;
  hitRecoilController: HitRecoilController;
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
  };
  hitFlashController: {
    reset: () => void;
    globalBrightCooldownRemainingMs: number;
    trigger: (targetId: string, hardness: number, armorMitigated: boolean) => number;
    getFlashState: (
      targetId: string,
      acc: AccessibilitySettings,
    ) => { suppressedStrobe: boolean; alpha: number };
  };
  notifyCrossPoolBrightBurstOpened: (
    origin: string,
    deferHordeBrightNotify?: boolean,
    isDelayedSpitImpact?: boolean,
    burstTick?: number,
  ) => void;
  acquireExpansionBright: (poolCooldownMs: number, tick: number, ownerBit: number) => boolean;
  acquireHitImpactRingBright: (tick: number) => boolean;
  acquireSparkBright: (tick: number) => boolean;
  acquireBossFlankCueBright: (tick: number) => boolean;
  triggerAshlingShieldShatter: (
    x: number,
    y: number,
    radius: number,
    variant: 'aegis' | 'brood' | 'boss',
  ) => boolean;
  spawnChainSweep: (cluster: {
    x: number;
    y: number;
    spanRadius: number;
    tier: 'sweep' | 'collapse';
    count: number;
    isBoss: boolean;
    chainPoints: ReadonlyArray<{ readonly x: number; readonly y: number }>;
  }) => void;
  resolveEntityHitRecoilInto: (
    asher: Asher,
    baseX: number,
    baseY: number,
    out: { x: number; y: number; squashX: number; squashY: number },
  ) => void;
  resetAegisDeflectedBolts: (preserveCooldown?: boolean) => void;
  resetTransientWorldFxPools: (preserveCooldown?: boolean) => void;
  enterUpgradePhase: () => void;
  enterBossIntroPhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  openArmory: (inputLockMs?: number) => void;
  drawTurret: (
    g: RecordingGraphicsInst,
    fx: RecordingGraphicsInst,
    angle: number,
    recoil: number,
  ) => boolean;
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
const hadWindowInitially = typeof globalThis.window !== 'undefined';
const origWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');

function installMockWindow(
  mediaListeners?: Array<(ev: { readonly matches: boolean }) => void>,
): { setReducedMotionMedia: (matches: boolean) => void } {
  let matchesState = false;
  const listeners = mediaListeners ?? [];
  const winObj: Record<string, unknown> = {
    location: { search: '' },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    matchMedia: () => ({
      get matches() {
        return matchesState;
      },
      addEventListener: (_ev: string, fn: (ev: { readonly matches: boolean }) => void) => {
        listeners.push(fn);
      },
      removeEventListener: (_ev: string, fn: (ev: { readonly matches: boolean }) => void) => {
        const idx = listeners.indexOf(fn);
        if (idx >= 0) listeners.splice(idx, 1);
      },
    }),
  };
  Object.defineProperty(globalThis, 'window', {
    value: winObj,
    writable: true,
    configurable: true,
  });
  return {
    setReducedMotionMedia: (next: boolean) => {
      matchesState = next;
      for (const fn of [...listeners]) {
        fn({ matches: next });
      }
    },
  };
}

function mountScene(): {
  s: SceneSliceOProbe;
  worldGfx: RecordingGraphicsInst;
  c2dFx: RecordingGraphicsInst;
  setReducedMotionMedia: (matches: boolean) => void;
} {
  const { setReducedMotionMedia } = installMockWindow();
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneSliceOProbe;
  const worldGfx = new RecordingGraphics('webgl');
  const c2dFx = new RecordingGraphics('canvas2d');
  s.worldGfx = worldGfx;
  s.fxGfx = c2dFx;
  s.sim.phase = 'combat';
  s.sim.tide = 10;
  s.sim.tick = 700;
  s.sim.ashers = [];
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    shakeEnabled: true,
    reducedMotion: false,
  };
  return { s, worldGfx, c2dFx, setReducedMotionMedia };
}

function resetAllBrightPools(s: SceneSliceOProbe): void {
  s.ashlingShatterPool.reset();
  s.ashlingAuraCollapsePool.reset();
  s.hordeSpecialFx.reset();
  s.hitFlashController.reset();
  s.overheatRecoveryFx.clear();
  s.armorDeflectFxPool.clear();
  s.knockbackAfterimages.clear();
  s.resetAegisDeflectedBolts(false);
  s.resetTransientWorldFxPools(false);
  s.sceneBrightOpenedThisFrame = false;
  s.sceneBrightBurstTick = -1;
  s.externalSceneBrightLockMs = 0;
  s.spitLockMs = 0;
  s.externalExpansionBrightLockMs = 0;
  s.expansionBrightCooldownMs = 0;
  s.expansionBrightOwnerMask = 0;
  s.expansionBrightBurstTick = -1;
  s.expansionBrightBurstState = false;
  s.muzzleFlashBrightCooldownMs = 0;
  s.chainSweepBrightCooldownMs = 0;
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
  s.bossLawSweepBrightCooldownMs = 0;
  s.aegisDeflectedBoltBrightCooldownMs = 0;
  s.externalAegisDeflectedBoltBrightLockMs = 0;
  s.bossExternalAegisImpactLockMs = 0;
  s.overheatUnlockBrightCooldownMs = 0;
}

function makeFireEvent(tick: number): FireEvent {
  return {
    type: 'fire',
    tick,
    weaponId: 'ashrain',
    muzzleX: TURRET_X,
    muzzleY: TURRET_Y - 34,
    angle: -Math.PI / 2,
    heatRatio: 0.3,
    inRedline: false,
    delivery: 'rapid_stream',
  };
}

function makeChainCluster() {
  return {
    x: TURRET_X,
    y: 360,
    spanRadius: 48,
    tier: 'sweep' as const,
    count: 3,
    isBoss: false,
    chainPoints: [
      { x: TURRET_X - 24, y: 360 },
      { x: TURRET_X, y: 350 },
      { x: TURRET_X + 24, y: 340 },
    ],
  };
}

const FULL_60_CARDS = [
  ...ALL_UPGRADE_CARDS,
  ...BATCH4A1_EXPANSION_CARDS,
  ...BATCH4B1_EXPANSION_CARDS,
  ...BATCH4B2_EXPANSION_CARDS,
];

function makeDormantTideProvider(): TideProvider {
  const cfg: TideConfig = {
    tide: 1,
    name: 'SliceO Test Tide',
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
          speed: 0,
          radius: 14,
        },
      },
    ],
  };
  return (tide) => ({ ...cfg, tide });
}

function makeTestAsher(overrides: Partial<Asher> = {}): Asher {
  const maxHp = overrides.maxHp ?? overrides.hp ?? 500;
  return {
    id: overrides.id ?? 12901,
    kind: 'ash-crawler',
    name: '灰爬',
    archetype: 'crawler',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: maxHp,
    maxHp,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.1,
    baseHardness: 0.1,
    speed: 40,
    contactDamage: 10,
    reward: 1,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

const HIGHWAY_BOUNDS: TurretClipBounds = {
  minX: 48,
  maxX: 492,
  minY: 92,
  maxY: 906,
};

afterEach(() => {
  vi.restoreAllMocks();
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneSliceOProbe).events.emit('shutdown');
  }
  if (!hadWindowInitially) {
    if (origWindowDescriptor) {
      Object.defineProperty(globalThis, 'window', origWindowDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).window;
    }
  }
});

// ===========================================================================
// 1. [R129-1 · P0 · WCAG <3Hz Strobe] muzzleFlash & chainSweep Cross-Pool Lock
// ===========================================================================

describe('Core Slice O — R129-1 [P0 · WCAG <3Hz Strobe]: muzzleFlash & chainSweep bidirectional cross-pool lock', () => {
  it('1A: bright muzzleFlash immediately locks all peer pools (>=340ms) and blocks follow-up bursts at t+16ms', () => {
    const { s } = mountScene();
    resetAllBrightPools(s);

    s.consumeSimEvents([makeFireEvent(700)]);
    expect(s.muzzleFlash.bright).toBe(true);
    expect(s.muzzleFlashBrightCooldownMs).toBe(340);
    expect(s.sceneBrightOpenedThisFrame).toBe(true);

    // Every peer bright pool must immediately be locked >= 340ms
    expect(s.hitImpactRingBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.sparkBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.chainSweepBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.overheatUnlockBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBeGreaterThanOrEqual(340);
    expect(s.ashlingShatterPool.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.ashlingAuraCollapsePool.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(true);
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBeGreaterThanOrEqual(340);
    expect(s.bossFlankCueBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.bossLawSweepBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.aegisDeflectedBoltBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.externalExpansionBrightLockMs).toBeGreaterThanOrEqual(340);

    // 16ms later (tick 701): follow-up bursts on peer pools MUST be throttled
    s.updateVisualEffects(16, 16, 0, 16, 16);
    s.sim.tick = 701;
    expect(s.acquireHitImpactRingBright(701)).toBe(false);
    expect(s.acquireSparkBright(701)).toBe(false);
    expect(s.acquireExpansionBright(0, 701, 1)).toBe(false);
    expect(s.acquireBossFlankCueBright(701)).toBe(false);
    expect(s.triggerAshlingShieldShatter(270, 360, 18, 'aegis')).toBe(false);
    s.spawnChainSweep(makeChainCluster());
    expect(s.chainSweeps.find((sw) => sw.active)?.bright).toBe(false);
    s.armorDeflectFxPool.trigger({ x: 270, y: 360, impactAngle: -Math.PI / 2, hardness: 0.8 });
    expect(s.armorDeflectFxPool.getActiveSnapshots()[0]!.bright).toBe(false);
  });

  it('1B: bright chainSweep immediately locks muzzleFlash and all peer pools (>=340ms) and blocks follow-up fire at t+16ms', () => {
    const { s } = mountScene();
    resetAllBrightPools(s);

    s.sim.tick = 710;
    s.spawnChainSweep(makeChainCluster());
    expect(s.chainSweeps.find((sw) => sw.active)?.bright).toBe(true);
    expect(s.chainSweepBrightCooldownMs).toBe(340);
    expect(s.muzzleFlashBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.hitImpactRingBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.sparkBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBeGreaterThanOrEqual(340);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBeGreaterThanOrEqual(340);
    expect(s.externalExpansionBrightLockMs).toBeGreaterThanOrEqual(340);
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBeGreaterThanOrEqual(340);

    s.updateVisualEffects(16, 16, 0, 16, 16);
    s.consumeSimEvents([makeFireEvent(711)]);
    expect(s.muzzleFlash.bright, 'fire 16ms after bright chainSweep MUST be throttled').toBe(false);
    expect(s.acquireSparkBright(711), 'spark 16ms after bright chainSweep MUST be throttled').toBe(false);
  });

  it('1C: peer bright bursts lock muzzleFlash & chainSweep (>=340ms), enforce externalSceneBrightLockMs, and fail closed on NaN/-Infinity', () => {
    const { s } = mountScene();

    for (const origin of [
      'shatter',
      'collapse',
      'horde',
      'boss_flank',
      'aegis',
      'hitflash',
      'scene_fx',
      'expansion',
      'overheat',
      'armorDeflect',
      'knockback',
    ] as const) {
      resetAllBrightPools(s);
      s.notifyCrossPoolBrightBurstOpened(origin, false, false, 720);
      expect(s.muzzleFlashBrightCooldownMs, `${origin} locks muzzleFlashBrightCooldownMs >= 340`).toBeGreaterThanOrEqual(340);
      expect(s.chainSweepBrightCooldownMs, `${origin} locks chainSweepBrightCooldownMs >= 340`).toBeGreaterThanOrEqual(340);

      s.updateVisualEffects(16, 16, 0, 16, 16);
      s.sim.tick = 721;
      s.consumeSimEvents([makeFireEvent(721)]);
      expect(s.muzzleFlash.bright, `${origin} blocks bright muzzleFlash @ t+16ms`).toBe(false);
      for (const sw of s.chainSweeps) sw.active = false;
      s.spawnChainSweep(makeChainCluster());
      expect(s.chainSweeps.find((sw) => sw.active)?.bright, `${origin} blocks bright chainSweep @ t+16ms`).toBe(false);
    }

    // Even if local cooldown is manually zeroed while externalSceneBrightLockMs > 0 (different tick), gate MUST block
    resetAllBrightPools(s);
    s.notifyCrossPoolBrightBurstOpened('shatter', false, false, 730);
    s.muzzleFlashBrightCooldownMs = 0;
    s.chainSweepBrightCooldownMs = 0;
    s.sim.tick = 731;
    s.consumeSimEvents([makeFireEvent(731)]);
    expect(s.muzzleFlash.bright, 'externalSceneBrightLockMs blocks fire even if local cd === 0').toBe(false);
    for (const sw of s.chainSweeps) sw.active = false;
    s.spawnChainSweep(makeChainCluster());
    expect(s.chainSweeps.find((sw) => sw.active)?.bright, 'externalSceneBrightLockMs blocks chainSweep even if local cd === 0').toBe(false);

    // Non-finite NaN / -Infinity cooldowns MUST fail closed and self-heal to 340ms
    for (const bad of [Number.NaN, Number.NEGATIVE_INFINITY] as const) {
      resetAllBrightPools(s);
      s.muzzleFlashBrightCooldownMs = bad;
      s.chainSweepBrightCooldownMs = bad;
      s.sim.tick = 740;
      s.consumeSimEvents([makeFireEvent(740)]);
      expect(s.muzzleFlash.bright, `non-finite ${String(bad)} muzzle cd fails closed`).toBe(false);
      expect(s.muzzleFlashBrightCooldownMs, `non-finite ${String(bad)} muzzle cd heals to 340`).toBe(340);

      for (const sw of s.chainSweeps) sw.active = false;
      s.spawnChainSweep(makeChainCluster());
      expect(s.chainSweeps.find((sw) => sw.active)?.bright, `non-finite ${String(bad)} chainSweep cd fails closed`).toBe(false);
      expect(s.chainSweepBrightCooldownMs, `non-finite ${String(bad)} chainSweep cd heals to 340`).toBe(340);
    }
  });

  it('1D: rolling 1000ms WCAG 2.1 SC 2.3.1 stress test across alternating fire / chainSweep / armorDeflect / spark / expansion stays <= 3 flashes/sec', () => {
    const { s } = mountScene();
    resetAllBrightPools(s);

    const burstTimesMs: number[] = [];
    for (let step = 0; step < 90; step += 1) {
      const nowMs = step * 17;
      const tick = 800 + step;
      s.sim.tick = tick;
      let opened = false;
      const lane = step % 5;
      if (lane === 0) {
        s.consumeSimEvents([makeFireEvent(tick)]);
        opened = s.muzzleFlash.bright;
      } else if (lane === 1) {
        for (const sw of s.chainSweeps) sw.active = false;
        s.spawnChainSweep(makeChainCluster());
        opened = s.chainSweeps.find((sw) => sw.active)?.bright === true;
      } else if (lane === 2) {
        const hadCd = s.armorDeflectFxPool.getBrightCooldownRemainingMs() > 0;
        s.armorDeflectFxPool.trigger({ x: 270, y: 360, impactAngle: -Math.PI / 2, hardness: 0.7 });
        opened = !hadCd && s.armorDeflectFxPool.getBrightCooldownRemainingMs() > 0;
        if (opened) s.notifyCrossPoolBrightBurstOpened('armorDeflect', false, false, tick);
      } else if (lane === 3) {
        opened = s.acquireSparkBright(tick);
      } else {
        opened = s.acquireExpansionBright(0, tick, 1);
      }
      if (opened) burstTimesMs.push(nowMs);
      s.updateVisualEffects(17, 17, 0, 17, 17);
    }

    expect(burstTimesMs.length).toBeGreaterThanOrEqual(3);
    for (const t0 of burstTimesMs) {
      const in1000 = burstTimesMs.filter((t) => t >= t0 && t < t0 + 1000).length;
      expect(
        in1000,
        `combined 5-pool bright bursts in [${t0}, ${t0 + 1000}) must stay <= 3 (WCAG <3Hz)`,
      ).toBeLessThanOrEqual(3);
    }
  });

  it('1E: delayed-spit impact preserves active >0 muzzleFlash & chainSweep cooldowns while keeping them throttled at t=340ms via spitLockMs handoff', () => {
    const { s } = mountScene();
    resetAllBrightPools(s);
    s.muzzleFlashBrightCooldownMs = 340;
    s.chainSweepBrightCooldownMs = 340;
    s.hordeSpecialFx.triggerSpitterAttack(270, 400, 270, DEFENSE_LINE_Y, s.accessibility, 'acid');

    // 15 x 16ms = 240ms: acid spit lands ~171ms into flight -> active cooldowns must stay exact 100ms
    for (let k = 0; k < 15; k += 1) {
      s.updateVisualEffects(16, 16, 0, 16, 16);
    }
    expect(s.muzzleFlashBrightCooldownMs).toBeCloseTo(100, 4);
    expect(s.chainSweepBrightCooldownMs).toBeCloseTo(100, 4);

    // Drain remaining 100ms (t=340ms, only ~169ms post-spit-impact): spitLockMs transfers to externalSceneBrightLockMs
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.muzzleFlashBrightCooldownMs).toBe(0);
    expect(s.chainSweepBrightCooldownMs).toBe(0);
    expect(s.externalSceneBrightLockMs).toBeGreaterThan(0);

    // Both fire and chainSweep MUST stay throttled until 340ms post-spit-impact!
    s.sim.tick = 991;
    s.consumeSimEvents([makeFireEvent(991)]);
    expect(s.muzzleFlash.bright, 'muzzleFlash stays throttled at t=340ms after delayed spit impact').toBe(false);
    for (const sw of s.chainSweeps) sw.active = false;
    s.spawnChainSweep(makeChainCluster());
    expect(s.chainSweeps.find((sw) => sw.active)?.bright, 'chainSweep stays throttled at t=340ms after delayed spit impact').toBe(false);
  });
});

// ===========================================================================
// 2. [R129-2 · P1 · reducedMotion Bypass] M5 Flash Resolvers + Hit Recoil
// ===========================================================================

describe('Core Slice O — R129-2 [P1 · reducedMotion Bypass]: M5 resolvers, kinematics & hitRecoil suppression', () => {
  it('2A: all 4 pure flash resolvers return 0 under reducedMotion=true (even when flashEnabled=true, flashIntensity=1) and suppress flash hexes + armorDeflect flying kinematics', () => {
    const rmA11y: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: true,
    };

    // 1. resolveArmorDeflectFlash
    expect(resolveArmorDeflectFlash(rmA11y)).toBe(0);
    const deflectPool = new ArmorDeflectFxPool();
    deflectPool.trigger({
      x: 270,
      y: 360,
      impactAngle: -Math.PI / 2,
      hardness: 0.85,
      isCrit: true,
      armorMitigatedRatio: 0.65,
    });
    let refVerts: ReadonlyArray<ReadonlyArray<readonly [number, number]>> | null = null;
    let prevAlpha = Number.POSITIVE_INFINITY;
    for (const dt of [0, 35, 35, 35] as const) {
      if (dt > 0) deflectPool.update(dt);
      const g = new RecordingGraphics('canvas2d');
      deflectPool.render(g, HIGHWAY_BOUNDS, rmA11y);
      expect(g.shapes.length).toBeGreaterThan(0);
      expect(g.shapes.some((sh) => sh.color === ARMOR_DEFLECT_STEEL_FLASH_HEX)).toBe(false);
      expect(g.shapes.some((sh) => sh.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX)).toBe(false);
      expect(g.shapes.some((sh) => sh.color === ARMOR_DEFLECT_STEEL_STEADY_HEX)).toBe(true);
      expect(g.shapes.some((sh) => sh.color === ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX)).toBe(true);
      const verts = g.shapes.map((sh) => sh.points);
      if (refVerts === null) {
        refVerts = verts;
      } else {
        expect(verts, 'armorDeflect vertices stay stationary under reducedMotion=true').toEqual(refVerts);
      }
      const steel = g.shapes.find((sh) => sh.color === ARMOR_DEFLECT_STEEL_STEADY_HEX)!;
      expect(steel.alpha).toBeLessThan(prevAlpha);
      prevAlpha = steel.alpha;
    }

    // 2. KnockbackAfterimagePool (resolveEffectiveFlash)
    const kbPool = new KnockbackAfterimagePool();
    kbPool.recordKnockback({
      fromX: 270,
      fromY: 420,
      toX: 270,
      toY: 360,
      radius: 16,
      tick: 10,
    });
    const kbGfx = new RecordingGraphics('canvas2d');
    kbPool.render(kbGfx, HIGHWAY_BOUNDS, rmA11y);
    expect(kbGfx.shapes.length).toBeGreaterThan(0);
    expect(kbGfx.shapes.some((sh) => sh.color === KNOCKBACK_NORMAL_RIM_FLASH_HEX)).toBe(false);
    expect(kbGfx.shapes.some((sh) => sh.color === KNOCKBACK_SKID_NORMAL_FLASH_HEX)).toBe(false);
    expect(kbGfx.shapes.some((sh) => sh.color === KNOCKBACK_NORMAL_RIM_STEADY_HEX)).toBe(true);
    expect(kbGfx.shapes.some((sh) => sh.color === KNOCKBACK_SKID_NORMAL_STEADY_HEX)).toBe(true);

    // 3. resolveOverheatRecoveryFlash + OverheatRecoveryFxController
    expect(resolveOverheatRecoveryFlash(rmA11y)).toBe(0);
    const ohCtrl = new OverheatRecoveryFxController();
    ohCtrl.trigger({ x: 270, y: 820, angle: -Math.PI / 2, barrelLength: 34, recoilTier: 'medium' });
    const ohGfx = new RecordingGraphics('canvas2d');
    ohCtrl.render(ohGfx, HIGHWAY_BOUNDS, rmA11y);
    expect(ohGfx.shapes.length).toBeGreaterThan(0);
    expect(ohGfx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX)).toBe(true);
    expect(ohGfx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CORE_STEADY_HEX)).toBe(true);
    expect(ohGfx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(false);
    expect(ohGfx.shapes.filter((sh) => sh.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX).length).toBeLessThan(22);

    // 4. resolveWeaponMuzzleFlashIntensity + drawWeaponMuzzleFlash
    expect(resolveWeaponMuzzleFlashIntensity(rmA11y)).toBe(0);
    const muzzleGfx = new RecordingGraphics('canvas2d');
    drawWeaponMuzzleFlash(
      muzzleGfx,
      {
        x: 270,
        y: 800,
        angle: -Math.PI / 2,
        t: 1,
        delivery: 'rapid_stream',
        recoilTier: 'light',
        inRedline: false,
        bright: true,
        shotSeq: 1,
      },
      HIGHWAY_BOUNDS,
      rmA11y,
    );
    expect(muzzleGfx.shapes.length).toBeGreaterThan(0);
    expect(muzzleGfx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_EMBER_NORMAL_HEX)).toBe(true);
    expect(muzzleGfx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX)).toBe(false);
    expect(muzzleGfx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX)).toBe(false);
  });

  it('2B: AshtideScene suppresses hitRecoilController trigger & resolveEntityHitRecoilInto under reducedMotion and clears active recoils on OS media change', () => {
    const { s, setReducedMotionMedia } = mountScene();
    const target = makeTestAsher({ id: 29201, x: 270, y: 420 });
    s.sim.ashers = [target];
    const hitEv: SimEvent = {
      type: 'hit',
      tick: 750,
      targetId: target.id,
      x: target.x,
      y: target.y,
      angle: -Math.PI / 2,
      damage: 25,
      hpDamage: 25,
      armorMitigated: 0,
      hardness: 0.2,
      isCrit: true,
    } as unknown as SimEvent;

    // 1. Control: reducedMotion=false triggers recoil and displaces/squashes entity
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: false };
    s.prefersReducedMotion = false;
    s.consumeSimEvents([hitEv]);
    expect(s.hitRecoilController.activeCount).toBe(1);
    const outNormal = { x: 0, y: 0, squashX: 0, squashY: 0 };
    s.resolveEntityHitRecoilInto(target, 270, 420, outNormal);
    expect(outNormal.y).not.toBe(420);
    expect(outNormal.squashX !== 1 || outNormal.squashY !== 1).toBe(true);

    // 2. Flipping accessibility.reducedMotion=true immediately forces identity in resolveEntityHitRecoilInto
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: true };
    const outRm = { x: 0, y: 0, squashX: 0, squashY: 0 };
    s.resolveEntityHitRecoilInto(target, 270, 420, outRm);
    expect(outRm).toEqual({ x: 270, y: 420, squashX: 1, squashY: 1 });

    // 3. New hit under reducedMotion=true does NOT enqueue into hitRecoilController
    s.hitRecoilController.reset();
    s.consumeSimEvents([{ ...hitEv, tick: 751 } as SimEvent]);
    expect(s.hitRecoilController.activeCount).toBe(0);

    // 4. Re-enable normal motion, trigger recoil, then flip OS prefers-reduced-motion -> clears hitRecoilController!
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: false };
    s.prefersReducedMotion = false;
    s.consumeSimEvents([{ ...hitEv, tick: 752 } as SimEvent]);
    expect(s.hitRecoilController.activeCount).toBe(1);
    setReducedMotionMedia(true);
    expect(s.prefersReducedMotion).toBe(true);
    expect(s.hitRecoilController.activeCount, 'handleReducedMotionChange must clear active hit recoils').toBe(0);

    // 5. New hit under OS prefersReducedMotion=true stays skipped
    s.consumeSimEvents([{ ...hitEv, tick: 753 } as SimEvent]);
    expect(s.hitRecoilController.activeCount).toBe(0);
  });
});

// ===========================================================================
// 3. [R129-3 · P1 · Sim Regression] triggerHitCounterSalvo at curHeat=0 & target=null
// ===========================================================================

describe('Core Slice O — R129-3 [P1 · Sim]: triggerHitCounterSalvo preserves deferred heat refund at curHeat=0 when target=null', () => {
  it('3A: out-of-range ember-spitter (+15 heat) at curHeat=0 with #15 refunds heat continuously with curHeat=0.01, arms cooldown, and keeps fireCooldown=0', () => {
    const mawOpts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const runSpitterCase = (seed: number, startHeat: number) => {
      const state = createSimState(seed, {
        ...mawOpts,
        turretSpec: { ...mawOpts.turretSpec, critChance: 0, coolRate: 0 },
        enableUpgrades: false,
        tideProvider: makeDormantTideProvider(),
      });
      state.phase = 'combat';
      expect(applyUpgradeCard(state, 'survival-reactive-counterbarrage')).toBe(true);
      const farY = TURRET_Y - ((state.turret.spec.range ?? 760) + 20);
      state.ashers.push(
        makeTestAsher({
          id: 12931,
          kind: 'ember-spitter',
          archetype: 'spitter',
          x: TURRET_X,
          y: farY,
          stopRange: DEFENSE_LINE_Y - farY,
          rangedAttackIntervalTicks: 100,
          rangedCooldownTicks: 1,
          contactDamage: 5,
          turretHeatOnHit: 15,
          hp: 300,
          maxHp: 300,
        }),
      );
      state.turret.heat = startHeat;
      state.turret.fireCooldown = 0;
      const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      const hitEv = evs.find((e): e is TurretHitEvent => e.type === 'turret_hit');
      return {
        heat: state.turret.heat,
        appliedHeat: hitEv?.appliedHeat,
        cooldownTicks: state.cardMods.counterSalvoCooldownTicks,
        fireCooldown: state.turret.fireCooldown,
        hash: hashSimState(state),
        jsonHash: hashSimState(JSON.parse(JSON.stringify(state)) as SimState),
      };
    };

    const atZero = runSpitterCase(129301, 0);
    const atTiny = runSpitterCase(129301, 0.01);
    const repeat = runSpitterCase(129301, 0);

    // Continuous across curHeat=0 vs curHeat=0.01 (difference <= 0.011, NOT 3.0!)
    expect(Math.abs(atTiny.heat - atZero.heat)).toBeLessThan(0.02);
    expect(atZero.heat).toBeCloseTo(12, 4); // 15 - 3 = 12
    expect(atZero.appliedHeat).toBeCloseTo(12, 4);
    expect(atZero.cooldownTicks).toBe(atTiny.cooldownTicks);
    expect(atZero.cooldownTicks).toBeGreaterThan(0);
    expect(atZero.fireCooldown, 'null-target counter-salvo still skips false fire stagger').toBe(0);
    expect(repeat.hash).toBe(atZero.hash);
    expect(atZero.jsonHash).toBe(atZero.hash);
  });

  it('3B: dual simultaneous 25-heat breachers at curHeat=0 refund once (never double-refund on one cooldown), while 0-heat no-op still never burns cooldown', () => {
    const dualState = createSimState(129302, {
      maxHp: 200,
      enableUpgrades: false,
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec, range: 10, fireRate: 0.01, coolRate: 0 },
      tideProvider: makeDormantTideProvider(),
    });
    dualState.phase = 'combat';
    dualState.cardMods.counterSalvoShots = 1;
    dualState.cardMods.counterSalvoHeatRefund = 15;
    dualState.cardMods.counterSalvoCooldownSec = 2.0;
    dualState.cardMods.counterSalvoFireStaggerSec = 0;
    dualState.cardMods.counterSalvoCooldownTicks = 0;
    dualState.turret.heat = 0;
    dualState.turret.fireCooldown = 10;
    dualState.ashers.push(
      makeTestAsher({
        id: 12932,
        y: DEFENSE_LINE_Y - 0.1,
        vy: 60,
        speed: 60,
        contactDamage: 8,
        turretHeatOnHit: 25,
        selfDestructOnAttack: true,
      }),
      makeTestAsher({
        id: 12933,
        x: TURRET_X + 24,
        y: DEFENSE_LINE_Y - 0.1,
        vy: 60,
        speed: 60,
        contactDamage: 8,
        turretHeatOnHit: 25,
        selfDestructOnAttack: true,
      }),
      makeTestAsher({ id: 12934, y: 120, speed: 0, hp: 500, maxHp: 500 }),
    );
    stepSim(dualState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(dualState.turret.heat, 'single 15-heat refund applied to 50 incoming heat -> 35').toBeCloseTo(35, 3);
    expect(dualState.cardMods.counterSalvoCooldownTicks, '2.0s cooldown burned once').toBe(2 * TICK_RATE);

    // True 0-heat no-op: must NOT burn cooldown
    const zeroHeatState = createSimState(129303, {
      maxHp: 200,
      enableUpgrades: false,
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec, range: 10, fireRate: 0.01, coolRate: 0 },
      tideProvider: makeDormantTideProvider(),
    });
    zeroHeatState.phase = 'combat';
    zeroHeatState.cardMods.counterSalvoShots = 1;
    zeroHeatState.cardMods.counterSalvoHeatRefund = 15;
    zeroHeatState.cardMods.counterSalvoCooldownSec = 2.0;
    zeroHeatState.cardMods.counterSalvoFireStaggerSec = 0;
    zeroHeatState.cardMods.counterSalvoCooldownTicks = 0;
    zeroHeatState.turret.heat = 0;
    zeroHeatState.turret.fireCooldown = 10;
    zeroHeatState.ashers.push(
      makeTestAsher({
        id: 12935,
        y: DEFENSE_LINE_Y - 0.1,
        vy: 60,
        speed: 60,
        contactDamage: 8,
        turretHeatOnHit: 0,
        selfDestructOnAttack: true,
      }),
      makeTestAsher({ id: 12936, y: 120, speed: 0, hp: 500, maxHp: 500 }),
    );
    stepSim(zeroHeatState, { aimX: TURRET_X, aimY: 200, holdFire: false });
    expect(zeroHeatState.turret.heat).toBe(0);
    expect(zeroHeatState.cardMods.counterSalvoCooldownTicks).toBe(0);
  });
});

// ===========================================================================
// 4. [R129-4 · P1 · Sim] enterTurretOverheat Bulkhead Survival Parity
// ===========================================================================

describe('Core Slice O — R129-4 [P1 · Sim]: enterTurretOverheat executes overheat blast, extra lock & partial #54 lock-cut when savedByBulkhead', () => {
  it('4A: #16 lethal self-burn intercepted by #53 bulkhead still runs partial #54 thermal_shield_capacitor lock-cut and reduces heat cleanly', () => {
    const state = createSimState(129401, {
      maxHp: 100,
      startTide: 12,
      totalTides: 20,
      enableUpgrades: false,
      turretSpec: {
        ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec,
        maxHeat: 100,
        heatPerShot: 25,
        coolRate: 0,
        overheatCoolRate: 20,
        overheatUnlockRatio: 0.2,
      },
      tideProvider: makeDormantTideProvider(),
    });
    state.phase = 'combat';
    expect(applyUpgradeCard(state, 'survival-emergency-bulkhead', FULL_60_CARDS)).toBe(true);
    expect(applyUpgradeCard(state, 'survival-thermal-shield-capacitor', FULL_60_CARDS)).toBe(true);
    state.cardMods.hasManualVentBarrier = true;
    state.cardMods.ventBarrierOverheatSelfDamage = 5;

    // Partial #54 shield (< cancelThreshold 40) + lethal low HP so self-burn triggers #53 bulkhead
    state.cardMods.ventBarrierHp = 20;
    state.hp = 4;
    state.turret.heat = 95;
    state.turret.fireCooldown = 0;

    const farAnchor = makeTestAsher({ id: 12942, x: TURRET_X, y: 150, hp: 500, maxHp: 500 });
    state.ashers.push(farAnchor);

    const evs = stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: true });

    expect(state.phase).toBe('combat');
    expect(state.hp).toBe(1);
    expect(state.turret.overheated).toBe(true);
    expect(state.cardMods.ventBarrierHp).toBe(0);
    expect(evs.some((e): e is EmergencyBulkheadEvent => e.type === 'emergency_bulkhead' && e.remainingHp === 1)).toBe(true);

    // Partial #54 thermal_shield_capacitor lock-cut MUST execute for the already-consumed 20 shield
    const capEv = evs.find((e): e is ThermalShieldCapacitorEvent => e.type === 'thermal_shield_capacitor');
    expect(capEv, 'partial #54 thermal_shield_capacitor event MUST fire when savedByBulkhead').toBeDefined();
    expect(capEv!.cancelledOverheat).toBe(false);
    expect(capEv!.barrierConsumed).toBe(20);
    expect(capEv!.lockCutSec).toBeGreaterThan(0);
    expect(state.turret.overheatCycleLockCutUsedSec).toBeGreaterThan(0);
    expect(state.turret.heat, 'partial #54 lock-cut shaves turret heat below maxHeat=100').toBeLessThan(100);
  });

  it('4B: #16 + #53 with overheatExtraLockSec/overheatBlastDamage executes triggerOverheatBlast when savedByBulkhead, whereas true defeat skips blast & #54', () => {
    // 1. Saved by bulkhead with overheat blast + extra lock configured -> MUST execute blast & set overheatExtraLockTicks
    const saved = createSimState(129402, {
      maxHp: 100,
      startTide: 12,
      totalTides: 20,
      enableUpgrades: false,
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec, maxHeat: 100, heatPerShot: 25, coolRate: 0 },
      tideProvider: makeDormantTideProvider(),
    });
    saved.phase = 'combat';
    expect(applyUpgradeCard(saved, 'survival-emergency-purge-shield', FULL_60_CARDS)).toBe(true);
    expect(applyUpgradeCard(saved, 'survival-emergency-bulkhead', FULL_60_CARDS)).toBe(true);
    saved.cardMods.overheatExtraLockSec = 0.55;
    saved.cardMods.overheatBlastDamage = 120;
    saved.cardMods.overheatBlastRadius = 260;
    saved.hp = 4;
    saved.turret.heat = 95;
    saved.turret.fireCooldown = 0;
    const closeEnemy = makeTestAsher({ id: 12941, x: TURRET_X, y: DEFENSE_LINE_Y - 40, hp: 500, maxHp: 500 });
    saved.ashers.push(closeEnemy, makeTestAsher({ id: 12943, x: TURRET_X, y: 150, hp: 500, maxHp: 500 }));
    const expectedExtraTicks = Math.round(saved.cardMods.overheatExtraLockSec * TICK_RATE);
    expect(expectedExtraTicks).toBeGreaterThan(0);
    const savedEvs = stepSim(saved, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(saved.hp).toBe(1);
    expect(saved.turret.overheated).toBe(true);
    expect(saved.turret.overheatExtraLockTicks).toBe(expectedExtraTicks);
    expect(savedEvs.some((e): e is OverheatBlastEvent => e.type === 'overheat_blast')).toBe(true);
    expect(closeEnemy.hp).toBeLessThan(500);

    // 2. True defeat (no bulkhead) -> skips overheat_blast & thermal_shield_capacitor
    const dead = createSimState(129403, {
      maxHp: 100,
      startTide: 12,
      totalTides: 20,
      enableUpgrades: false,
      turretSpec: { ...turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec, maxHeat: 100, heatPerShot: 25, coolRate: 0 },
      tideProvider: makeDormantTideProvider(),
    });
    dead.phase = 'combat';
    expect(applyUpgradeCard(dead, 'survival-thermal-shield-capacitor', FULL_60_CARDS)).toBe(true);
    dead.cardMods.hasManualVentBarrier = true;
    dead.cardMods.ventBarrierOverheatSelfDamage = 5;
    dead.cardMods.overheatExtraLockSec = 0.55;
    dead.cardMods.overheatBlastDamage = 120;
    dead.cardMods.overheatBlastRadius = 260;
    dead.cardMods.ventBarrierHp = 20;
    dead.hp = 4;
    dead.turret.heat = 95;
    dead.turret.fireCooldown = 0;
    dead.ashers.push(makeTestAsher({ id: 12944, x: TURRET_X, y: DEFENSE_LINE_Y - 40, hp: 500, maxHp: 500 }));
    const deadEvs = stepSim(dead, { aimX: TURRET_X, aimY: 200, holdFire: true });
    expect(dead.phase).toBe('defeat');
    expect(dead.hp).toBe(0);
    expect(deadEvs.some((e) => e.type === 'overheat_blast')).toBe(false);
    expect(deadEvs.some((e) => e.type === 'thermal_shield_capacitor')).toBe(false);
  });
});

// ===========================================================================
// 5. [R129-5 · P2 · MuzzleFlash RemainingMs Leak] Transitions + drawTurret Gate
// ===========================================================================

describe('Core Slice O — R129-5 [P2]: muzzleFlash.remainingMs lifecycle cleanup & drawTurret combat/armory gate', () => {
  it('5A: clears muzzleFlash.remainingMs on enterUpgradePhase, freezeEndPhaseVisuals, enterBossIntroPhase, openArmory, and shutdown', () => {
    const { s } = mountScene();
    const armMuzzle = (tick: number) => {
      s.sim.phase = 'combat';
      s.armoryOpen = false;
      s.muzzleFlashBrightCooldownMs = 0;
      s.consumeSimEvents([makeFireEvent(tick)]);
      expect(s.muzzleFlash.remainingMs).toBeGreaterThan(0);
    };

    armMuzzle(901);
    s.enterUpgradePhase();
    expect(s.muzzleFlash.remainingMs, 'enterUpgradePhase clears muzzleFlash.remainingMs').toBe(0);

    armMuzzle(902);
    s.freezeEndPhaseVisuals('victory');
    expect(s.muzzleFlash.remainingMs, 'freezeEndPhaseVisuals(victory) clears muzzleFlash.remainingMs').toBe(0);

    armMuzzle(903);
    s.freezeEndPhaseVisuals('defeat');
    expect(s.muzzleFlash.remainingMs, 'freezeEndPhaseVisuals(defeat) clears muzzleFlash.remainingMs').toBe(0);

    armMuzzle(904);
    s.enterBossIntroPhase();
    expect(s.muzzleFlash.remainingMs, 'enterBossIntroPhase clears muzzleFlash.remainingMs').toBe(0);

    armMuzzle(905);
    s.openArmory();
    expect(s.muzzleFlash.remainingMs, 'openArmory clears muzzleFlash.remainingMs').toBe(0);

    armMuzzle(906);
    s.events.emit('shutdown');
    expect(s.muzzleFlash.remainingMs, 'shutdown clears muzzleFlash.remainingMs').toBe(0);
  });

  it('5B: drawTurret suppresses muzzleFlash whenever sim.phase !== combat or armoryOpen === true', () => {
    const { s, worldGfx, c2dFx } = mountScene();
    s.consumeSimEvents([makeFireEvent(910)]);
    expect(s.muzzleFlash.remainingMs).toBeGreaterThan(0);

    // Control: combat + !armoryOpen draws muzzle flash
    c2dFx.clear();
    s.drawTurret(worldGfx, c2dFx, -Math.PI / 2, 0);
    expect(c2dFx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX)).toBe(true);

    // Non-combat phases MUST suppress muzzle flash even if remainingMs > 0
    for (const phase of ['upgrade', 'victory', 'defeat', 'intermission'] as const) {
      s.sim.phase = phase;
      s.armoryOpen = false;
      s.muzzleFlash.remainingMs = 52;
      c2dFx.clear();
      s.drawTurret(worldGfx, c2dFx, -Math.PI / 2, 0);
      expect(
        c2dFx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX),
        `phase=${phase} must NOT draw muzzleFlash`,
      ).toBe(false);
    }

    // Armory open during combat MUST suppress muzzle flash even if remainingMs > 0
    s.sim.phase = 'combat';
    s.armoryOpen = true;
    s.muzzleFlash.remainingMs = 52;
    c2dFx.clear();
    s.drawTurret(worldGfx, c2dFx, -Math.PI / 2, 0);
    expect(
      c2dFx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX),
      'armoryOpen=true must NOT draw muzzleFlash',
    ).toBe(false);
  });
});
