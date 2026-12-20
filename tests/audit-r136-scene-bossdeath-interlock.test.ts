import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BOSS_DEATH_BRIGHT_COOLDOWN_MS,
  BOSS_DEATH_MAX_CORE_GLOW_ALPHA,
  MIN_SCRAP_PIECES,
  type BossDeathFxController,
  type BossDeathStepFeedback,
} from '../src/render/bossDeathFx.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import { DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS } from '../src/render/phaserDamageNumbers.ts';
import {
  TURRET_X,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Headless Phaser Scene Harness (zero-DOM, strict TS, clean shutdown)
// ---------------------------------------------------------------------------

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
    public scale = 1;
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
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(s = 1): this { this.scale = s; return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setStroke(): this { return this; }
    public setPadding(): this { return this; }
    public setAlign(): this { return this; }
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
    public setRotation(): this { return this; }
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
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(): this { return this; }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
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
    public readonly time = { now: 1000 };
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

interface BossDeathBrightInternal {
  brightCooldownMs: number;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  bossDeathFx: BossDeathFxController;
  bossDeathFxSecondary: BossDeathFxController;
  lastBossDeathFeedback: BossDeathStepFeedback | null;
  lastBossDeathFeedbackSecondary: BossDeathStepFeedback | null;
  bossDeathCompositeFlashAlpha: number;
  bdDefer: number;
  settleRunOnce: (payload: { outcome: 'victory' | 'defeat'; finalTide: number; kills: number }) => void;
  sceneBrightOpenedThisFrame: boolean;
  muzzleFlashBrightCooldownMs: number;
  chainSweepBrightCooldownMs: number;
  overheatUnlockBrightCooldownMs: number;
  bossFlankCueBrightCooldownMs: number;
  coolantBackwashSweepBrightCooldownMs: number;
  bossLawSweepBrightCooldownMs: number;
  aegisDeflectedBoltBrightCooldownMs: number;
  externalAegisDeflectedBoltBrightLockMs: number;
  externalExpansionBrightLockMs: number;
  externalSceneBrightLockMs: number;
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  ashlingShatterPool: {
    reset: (preserve?: boolean) => void;
    getBrightCooldownRemainingMs: () => number;
  };
  ashlingAuraCollapsePool: {
    reset: (preserve?: boolean) => void;
    getBrightCooldownRemainingMs: () => number;
  };
  hordeSpecialFx: {
    reset: (preserve?: boolean) => void;
    hasActiveBrightCooldown: () => boolean;
  };
  overheatRecoveryFx: {
    reset: (preserve?: boolean) => void;
    getBrightCooldownRemainingMs: () => number;
  };
  armorDeflectFxPool: {
    reset: (preserve?: boolean) => void;
    getBrightCooldownRemainingMs: () => number;
  };
  knockbackAfterimages: {
    reset: (preserve?: boolean) => void;
    brightCooldownRemainingMs: number;
  };
  hitFlashController: {
    reset: (preserve?: boolean) => void;
    globalBrightCooldownRemainingMs: number;
  };
  damageNumberPool: {
    clear: () => void;
    spawnBatch: (hits: readonly unknown[], immediate?: boolean) => void;
  };
  damageNumberRenderer: {
    clear: (preserve?: boolean) => void;
    globalBrightCooldownRemainingMs: number;
    openedBrightBurstThisFrame: boolean;
    notifyExternalBrightBurst: (ms?: number) => void;
  };
  events: { emit: (ev: string) => void };
  create: () => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  enterUpgradePhase: () => void;
  enterBossIntroPhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  openArmory: (inputLockMs?: number) => void;
  resetTransientWorldFxPools: (preserveCooldown?: boolean) => void;
  resetExpansionFxPools: (preserveCooldown?: boolean) => void;
  resetBossDeathFxState: (preserveCooldown?: boolean) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  renderWorld: (alpha: number) => void;
  notifyCrossPoolBrightBurstOpened: (
    origin: string,
    deferHordeBrightNotify?: boolean,
    isDelayedSpitImpact?: boolean,
    burstTick?: number,
    deferArmorDeflectBrightNotify?: boolean,
  ) => void;
}

const activeScenes: SceneProbe[] = [];

function mountScene(seed = 13601): SceneProbe {
  const scene = new AshtideScene() as unknown as SceneProbe;
  scene.create();
  try {
    scene.startNewRun(seed);
    scene.sim.phase = 'combat';
    scene.sim.tide = 25;
    scene.sim.ashers = [];
    scene.prefersReducedMotion = false;
    scene.accessibility = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1.0,
      shakeEnabled: true,
      shakeIntensity: 1.0,
      reducedMotion: false,
    };
  } catch (err) {
    try {
      scene.events.emit('shutdown');
    } catch {
      // isolate teardown
    }
    throw err;
  }
  activeScenes.push(scene);
  return scene;
}

function zeroAllBrightCooldowns(s: SceneProbe): void {
  s.resetTransientWorldFxPools(false);
  s.resetExpansionFxPools(false);
  s.resetBossDeathFxState(false);
  s.ashlingShatterPool.reset(false);
  s.ashlingAuraCollapsePool.reset(false);
  s.hordeSpecialFx.reset(false);
  s.overheatRecoveryFx.reset(false);
  s.armorDeflectFxPool.reset(false);
  s.knockbackAfterimages.reset(false);
  s.hitFlashController.reset(false);
  s.damageNumberRenderer.clear(false);
  s.muzzleFlashBrightCooldownMs = 0;
  s.chainSweepBrightCooldownMs = 0;
  s.overheatUnlockBrightCooldownMs = 0;
  s.bossFlankCueBrightCooldownMs = 0;
  s.coolantBackwashSweepBrightCooldownMs = 0;
  s.bossLawSweepBrightCooldownMs = 0;
  s.aegisDeflectedBoltBrightCooldownMs = 0;
  s.externalAegisDeflectedBoltBrightLockMs = 0;
  s.externalExpansionBrightLockMs = 0;
  s.externalSceneBrightLockMs = 0;
  s.hitImpactRingBrightCooldownMs = 0;
  s.sparkBrightCooldownMs = 0;
  s.sceneBrightOpenedThisFrame = false;
}

function makeBossKill(
  tick: number,
  targetId: number,
  x = TURRET_X,
  y = 340,
  kind: 'tidebringer-ironspine' | 'tidebringer-veilcaster' | 'tidebringer-breachfang' | 'tidebringer-ashencrown' = 'tidebringer-breachfang',
): SimEvent {
  return {
    type: 'kill',
    tick,
    targetId,
    kind,
    x,
    y,
    radius: 44,
    angle: -Math.PI / 2,
    overkillDamage: 20,
    isCrit: false,
    isBoss: true,
    isSplit: false,
    reward: 200,
  };
}

function makeFire(tick: number): SimEvent {
  return {
    type: 'fire',
    tick,
    weaponId: 'ashrain',
    muzzleX: TURRET_X,
    muzzleY: 820,
    angle: -Math.PI / 2,
    heatRatio: 0.3,
    inRedline: false,
    delivery: 'rapid_stream',
  };
}

function makeLethalBossHit(tick: number, targetId: number, x = TURRET_X, y = 340): SimEvent {
  return {
    type: 'hit',
    tick,
    targetId,
    x,
    y,
    damage: 120,
    hpDamage: 120,
    shieldDamage: 0,
    armorMitigated: 25,
    hardness: 0.6,
    isCrit: true,
    angle: -Math.PI / 2,
    piercedCount: 0,
  } as unknown as SimEvent;
}

function maxCountInClosed1000msWindow(timesMs: readonly number[]): number {
  let max = 0;
  for (let i = 0; i < timesMs.length; i += 1) {
    const start = timesMs[i]!;
    let count = 0;
    for (let j = i; j < timesMs.length; j += 1) {
      if (timesMs[j]! <= start + 1000 + 1e-6) {
        count += 1;
      }
    }
    if (count > max) max = count;
  }
  return max;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const scene = activeScenes.pop()!;
    scene.events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

// ===========================================================================
// Cat 1: Twin-Boss Staggered vs Same-Tick Interlock
// ===========================================================================

describe('[R136-G · Cat 1] Twin-Boss 340ms anti-strobe interlock across bossDeathFx & bossDeathFxSecondary', () => {
  it('1A. locks sibling BossDeathFx slot on Boss #1 bright death, suppresses staggered (<340ms) Boss #2 Stage-0 flash while preserving silhouette/scrap/smoke, and recovers cleanly at 340ms', () => {
    const s = mountScene(13611);
    zeroAllBrightCooldowns(s);

    // Boss #1 dies at t=0ms on slot 0 -> opens full bright Stage-0 flash & locks slot 1 to 340ms
    s.sim.tick = 100;
    s.consumeSimEvents([makeBossKill(100, 9101, 180, 310, 'tidebringer-veilcaster')]);
    expect(s.bossDeathFx.isActive()).toBe(true);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(
      s.bossDeathFxSecondary.getBrightCooldownRemainingMs(),
      'Boss #1 bright death must lock sibling bossDeathFxSecondary to 340ms',
    ).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? 0).toBeGreaterThan(0.45);
    expect(s.bossDeathFx.getActiveExplosionsView()[0]!.flashAlpha).toBeGreaterThan(0);

    // Advance 140ms (< 340ms): BOTH active slot 0 and idle slot 1 drain symmetrically 340 -> 200ms
    s.updateVisualEffects(140, 140, 0, 140, 140);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBeCloseTo(200, 4);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBeCloseTo(200, 4);

    // Boss #2 dies at t=140ms (< 340ms) on slot 1 -> MUST be calm/suppressed while preserving silhouette/scrap/smoke
    s.sim.tick = 109;
    s.consumeSimEvents([makeBossKill(109, 9102, 360, 440, 'tidebringer-breachfang')]);
    expect(s.bossDeathFxSecondary.isActive()).toBe(true);
    expect(
      s.lastBossDeathFeedbackSecondary?.coreGlowAlpha ?? -1,
      'staggered Boss #2 @140ms suppresses Stage-0 coreGlowAlpha to 0',
    ).toBe(0);
    expect(
      s.bossDeathFxSecondary.getActiveExplosionsView()[0]!.flashAlpha,
      'staggered Boss #2 @140ms suppresses Stage-0 blast flashAlpha to 0',
    ).toBe(0);
    expect(s.bossDeathFxSecondary.getActiveRingsView()[0]!.isNonFlashSilhouette).toBe(true);
    expect(s.bossDeathFxSecondary.getActiveRingsView()[0]!.color).toBe(
      s.lastBossDeathFeedbackSecondary!.nonFlashCueColor,
    );
    expect(s.bossDeathFxSecondary.getActiveScrapView().length).toBeGreaterThanOrEqual(MIN_SCRAP_PIECES);
    expect(s.bossDeathFxSecondary.getActiveSmokeView().length).toBeGreaterThanOrEqual(6);
    expect(
      s.bossDeathFxSecondary.getBrightCooldownRemainingMs(),
      'suppressed Boss #2 keeps remaining 200ms cooldown without extending to 340ms',
    ).toBeCloseTo(200, 4);

    // Drain remaining 200ms -> BOTH slots reach 0ms -> Boss #3 opens full bright again!
    s.updateVisualEffects(200, 200, 0, 200, 200);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(0);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(0);

    s.sim.tick = 125;
    s.consumeSimEvents([makeBossKill(125, 9103, 270, 360, 'tidebringer-ashencrown')]);
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? 0).toBeGreaterThan(0.45);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
  });

  it('1B. preserves simultaneous same-tick twin-Boss co-kill (0ms apart) bright visuals & <=0.62 composite cap, then locks both slots for 340ms', () => {
    const s = mountScene(13612);
    zeroAllBrightCooldowns(s);

    s.sim.tick = 200;
    s.hitImpactRingBrightCooldownMs = 340;
    s.sparkBrightCooldownMs = 340;
    s.chainSweepBrightCooldownMs = 340;
    s.consumeSimEvents([
      makeBossKill(200, 9201, 160, 290, 'tidebringer-veilcaster'),
      makeBossKill(200, 9202, 380, 470, 'tidebringer-ashencrown'),
    ]);

    expect(s.bossDeathFx.isActive()).toBe(true);
    expect(s.bossDeathFxSecondary.isActive()).toBe(true);
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? 0).toBeGreaterThan(0.3);
    expect(s.lastBossDeathFeedbackSecondary?.coreGlowAlpha ?? 0).toBeGreaterThan(0.3);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(s.muzzleFlashBrightCooldownMs, 'co-kill locks sibling pools via boss_death').toBe(340);
    s.renderWorld(1);
    expect(s.bossDeathCompositeFlashAlpha).toBeGreaterThan(0.3);
    expect(s.bossDeathCompositeFlashAlpha).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-6);

    // Follow-up kill 100ms later (3rd Boss) is strictly calm/suppressed
    s.updateVisualEffects(100, 100, 0, 100, 100);
    s.sim.tick = 206;
    s.consumeSimEvents([makeBossKill(206, 9203, 270, 380, 'tidebringer-breachfang')]);
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? -1).toBe(0);
    expect(s.bossDeathFx.getActiveExplosionsView()[0]!.flashAlpha).toBe(0);
  });

  it('1C. caps staggered twin-Boss kills every 150ms to <= 3 bright Stage-0 flashes in ANY closed 1000ms window (WCAG 2.1 SC 2.3.1)', () => {
    const s = mountScene(13613);
    zeroAllBrightCooldowns(s);

    const brightOnsetTimesMs: number[] = [];
    for (let step = 0; step < 10; step += 1) {
      const nowMs = step * 150;
      const tick = 300 + step * 9;
      s.sim.tick = tick;
      const slot0WasActive = s.bossDeathFx.isActive();
      const slot1WasActive = s.bossDeathFxSecondary.isActive();
      const expectedSlotIdx: 0 | 1 = !slot0WasActive
        ? 0
        : !slot1WasActive
          ? 1
          : s.bossDeathFxSecondary.getSequenceElapsedMs() > s.bossDeathFx.getSequenceElapsedMs()
            ? 1
            : 0;

      s.consumeSimEvents([makeBossKill(tick, 9300 + step, 180 + (step % 2) * 180, 340)]);
      const fb = expectedSlotIdx === 0 ? s.lastBossDeathFeedback : s.lastBossDeathFeedbackSecondary;
      if ((fb?.coreGlowAlpha ?? 0) > 0) {
        brightOnsetTimesMs.push(nowMs);
      }
      s.updateVisualEffects(150, 150, 0, 150, 150);
    }

    expect(brightOnsetTimesMs.length).toBeGreaterThanOrEqual(2);
    expect(brightOnsetTimesMs[0]).toBe(0);
    expect(brightOnsetTimesMs[1]!).toBeGreaterThanOrEqual(340);
    expect(
      maxCountInClosed1000msWindow(brightOnsetTimesMs),
      `rapid staggered Boss kills must emit <=3 bright flashes/1000ms (got [${brightOnsetTimesMs.join(', ')}])`,
    ).toBeLessThanOrEqual(3);
  });
});

// ===========================================================================
// Cat 2: Bidirectional Cross-Pool Interlock & Same-Tick Lethal Blow Safety
// ===========================================================================

describe('[R136-G · Cat 2] Bidirectional cross-pool interlock (boss_death <-> sibling pools & damageNumberRenderer) and same-tick lethal blow protection', () => {
  it('2A. boss_death bright burst locks ALL sibling pools & flushes damageNumberRenderer to 340ms; suppressed Boss death does NOT re-lock sibling pools', () => {
    const s = mountScene(13621);
    zeroAllBrightCooldowns(s);
    // Isolate from dispatchKillClusters scene_fx / chainSweep brights
    s.hitImpactRingBrightCooldownMs = 340;
    s.sparkBrightCooldownMs = 340;
    s.chainSweepBrightCooldownMs = 340;

    s.sim.tick = 400;
    s.consumeSimEvents([makeBossKill(400, 9401, 270, 340)]);

    expect(s.muzzleFlashBrightCooldownMs).toBe(340);
    expect(s.chainSweepBrightCooldownMs).toBe(340);
    expect(s.ashlingShatterPool.getBrightCooldownRemainingMs()).toBe(340);
    expect(s.ashlingAuraCollapsePool.getBrightCooldownRemainingMs()).toBe(340);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(true);
    expect(s.overheatUnlockBrightCooldownMs).toBe(340);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(340);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(340);
    expect(s.knockbackAfterimages.brightCooldownRemainingMs).toBe(340);
    expect(s.bossFlankCueBrightCooldownMs).toBe(340);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(340);
    expect(s.bossLawSweepBrightCooldownMs).toBe(340);
    expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(340);
    expect(s.externalAegisDeflectedBoltBrightLockMs).toBe(340);
    expect(s.hitFlashController.globalBrightCooldownRemainingMs).toBe(340);
    expect(s.externalExpansionBrightLockMs).toBe(340);
    expect(s.externalSceneBrightLockMs).toBe(340);
    expect(s.sceneBrightOpenedThisFrame).toBe(true);

    // renderWorld flushes sceneBrightOpenedThisFrame -> damageNumberRenderer (340ms)
    s.renderWorld(1);
    expect(s.damageNumberRenderer.globalBrightCooldownRemainingMs).toBe(
      DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
    );

    // Suppressed Boss death (when targetDeathSlot already on cooldown) must NOT spuriously re-lock zeroed sibling pools
    zeroAllBrightCooldowns(s);
    s.hitImpactRingBrightCooldownMs = 340;
    s.sparkBrightCooldownMs = 340;
    s.chainSweepBrightCooldownMs = 340;
    s.bossDeathFx.notifyExternalBrightBurst(220);
    s.sim.tick = 410;
    s.consumeSimEvents([makeBossKill(410, 9402, 270, 340)]);
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? -1).toBe(0);
    expect(s.muzzleFlashBrightCooldownMs, 'suppressed Boss death must not lock muzzleFlash').toBe(0);
    expect(s.bossFlankCueBrightCooldownMs, 'suppressed Boss death must not lock bossFlankCue').toBe(0);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs(), 'suppressed Boss death must not lock overheatRecoveryFx').toBe(0);
  });

  it('2B. every external cross-pool origin (incl. delayed spit & damageNumberRenderer bright burst) locks BOTH BossDeathFx slots to 340ms and suppresses Boss death <340ms later', () => {
    const s = mountScene(13622);
    const origins = [
      'shatter',
      'collapse',
      'horde',
      'boss',
      'boss_flank',
      'boss_backwash',
      'boss_law',
      'aegis',
      'hitflash',
      'scene_fx',
      'expansion',
      'overheat',
      'armorDeflect',
      'knockback',
      'muzzleFlash',
      'chainSweep',
    ] as const;

    for (const origin of origins) {
      zeroAllBrightCooldowns(s);
      s.notifyCrossPoolBrightBurstOpened(origin, false, origin === 'horde', 500);
      expect(
        s.bossDeathFx.getBrightCooldownRemainingMs(),
        `origin=${origin} locks bossDeathFx to 340ms`,
      ).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
      expect(
        s.bossDeathFxSecondary.getBrightCooldownRemainingMs(),
        `origin=${origin} locks bossDeathFxSecondary to 340ms`,
      ).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    }

    // Real end-to-end check: fire event at t=0ms locks both slots -> Boss kill 100ms later is calm
    zeroAllBrightCooldowns(s);
    s.sim.tick = 520;
    s.consumeSimEvents([makeFire(520)]);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(340);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(340);

    s.updateVisualEffects(100, 100, 0, 100, 100);
    s.sim.tick = 526;
    s.consumeSimEvents([makeBossKill(526, 9501, 270, 340)]);
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? -1).toBe(0);
    expect(s.bossDeathFx.getActiveExplosionsView()[0]!.flashAlpha).toBe(0);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBeCloseTo(240, 4);

    // Reverse path from damageNumberRenderer.openedBrightBurstThisFrame === true in renderWorld
    zeroAllBrightCooldowns(s);
    s.damageNumberPool.spawnBatch(
      [
        {
          x: TURRET_X,
          y: 360,
          damage: 180,
          isCrit: true,
          armorMitigated: false,
          isRedline: false,
          targetId: '9502',
          entityX: TURRET_X,
          entityY: 360,
          entityRadius: 20,
          revealDelayMs: 0,
        },
      ],
      true,
    );
    s.renderWorld(1);
    expect(s.damageNumberRenderer.openedBrightBurstThisFrame).toBe(true);
    expect(
      s.bossDeathFx.getBrightCooldownRemainingMs(),
      'damageNumberRenderer bright burst in renderWorld locks bossDeathFx to 340ms',
    ).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(
      s.bossDeathFxSecondary.getBrightCooldownRemainingMs(),
      'damageNumberRenderer bright burst in renderWorld locks bossDeathFxSecondary to 340ms',
    ).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
  });

  it('2C. same-tick lethal blow [fire, hit(boss), kill(boss)] does NOT self-suppress the Boss death detonation when cooldowns are 0, yet locks both slots to 340ms immediately after', () => {
    const s = mountScene(13623);
    zeroAllBrightCooldowns(s);

    const bossId = 9601;
    s.sim.tick = 600;
    s.consumeSimEvents([
      makeFire(600),
      makeLethalBossHit(600, bossId, 270, 340),
      makeBossKill(600, bossId, 270, 340),
    ]);

    expect(s.bossDeathFx.isActive()).toBe(true);
    expect(
      s.lastBossDeathFeedback?.coreGlowAlpha ?? 0,
      'Boss own lethal blow on same tick must NOT suppress Stage-0 coreGlowAlpha',
    ).toBeGreaterThan(0.45);
    expect(
      s.bossDeathFx.getActiveExplosionsView()[0]!.flashAlpha,
      'Boss own lethal blow on same tick must NOT suppress Stage-0 flashAlpha',
    ).toBeGreaterThan(0);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);

    // Contrast: if a bright hit/fire happened on a PRIOR tick 100ms earlier, Boss kill IS suppressed!
    zeroAllBrightCooldowns(s);
    s.sim.tick = 610;
    s.consumeSimEvents([makeFire(610)]);
    s.updateVisualEffects(100, 100, 0, 100, 100);
    s.sim.tick = 616;
    s.consumeSimEvents([
      makeLethalBossHit(616, 9602, 270, 340),
      makeBossKill(616, 9602, 270, 340),
    ]);
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? -1).toBe(0);
    expect(s.bossDeathFx.getActiveExplosionsView()[0]!.flashAlpha).toBe(0);
  });

  it('2D. corrupted brightCooldownMs (NaN/<0/±Inf/9999) on BossDeathFx fails closed on trigger without firing sibling lock, while -0 opens bright cleanly', () => {
    const s = mountScene(13624);
    const badValues = [
      Number.NaN,
      -50,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      9999,
    ] as const;

    for (let i = 0; i < badValues.length; i += 1) {
      const bad = badValues[i]!;
      zeroAllBrightCooldowns(s);
      s.hitImpactRingBrightCooldownMs = 340;
      s.sparkBrightCooldownMs = 340;
      s.chainSweepBrightCooldownMs = 340;
      (s.bossDeathFx as unknown as BossDeathBrightInternal).brightCooldownMs = bad;

      s.sim.tick = 700 + i;
      s.consumeSimEvents([makeBossKill(700 + i, 9700 + i, 270, 340)]);
      expect(
        s.lastBossDeathFeedback?.coreGlowAlpha ?? -1,
        `corrupt brightCooldownMs=${String(bad)} fails closed`,
      ).toBe(0);
      expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
      expect(
        s.muzzleFlashBrightCooldownMs,
        `corrupt brightCooldownMs=${String(bad)} must not spuriously fire boss_death sibling lock`,
      ).toBe(0);
    }

    // -0 opens bright cleanly
    zeroAllBrightCooldowns(s);
    (s.bossDeathFx as unknown as BossDeathBrightInternal).brightCooldownMs = -0;
    s.sim.tick = 720;
    s.consumeSimEvents([makeBossKill(720, 9720, 270, 340)]);
    expect(s.lastBossDeathFeedback?.coreGlowAlpha ?? 0).toBeGreaterThan(0.45);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
  });

  it('2E. Pass-2 early return on re-entrant run_end AND Pass-2 throw both flush lockBd() onto both slots and reset bdDefer === 0', () => {
    const s = mountScene(13625);
    zeroAllBrightCooldowns(s);

    // Case A: [fire, kill(boss), run_end] where settleRunOnce re-entrantly invokes startNewRun()
    // triggering `if (this.sim !== settledSim) { ... return false; }` inside Pass 2.
    const origSettle = s.settleRunOnce.bind(s);
    let reentered = false;
    const settleSpy = vi.spyOn(s, 'settleRunOnce').mockImplementation((payload) => {
      origSettle(payload);
      if (!reentered) {
        reentered = true;
        s.startNewRun(13626);
      }
    });

    s.sim.tick = 740;
    const ret = s.consumeSimEvents([
      makeFire(740),
      makeBossKill(740, 9740, 270, 340),
      {
        type: 'run_end',
        tick: 740,
        outcome: 'victory',
        finalTide: 20,
        kills: 200,
        score: 2000,
      },
    ]);
    settleSpy.mockRestore();

    expect(ret, 're-entrant run_end returns false early').toBe(false);
    expect(reentered).toBe(true);
    expect(s.bdDefer, 'finally resets bdDefer to 0 on early return').toBe(0);
    expect(
      s.bossDeathFx.getBrightCooldownRemainingMs(),
      'early return still flushes lockBd() onto slot 0',
    ).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(
      s.bossDeathFxSecondary.getBrightCooldownRemainingMs(),
      'early return still flushes lockBd() onto slot 1',
    ).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);

    // Confirm subsequent external notify outside consumeSimEvents is NOT bypassed by leaked bdDefer
    zeroAllBrightCooldowns(s);
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, -1);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);

    // Case B: exception thrown during Pass 2 after `fire` sets bdDefer = 2 still flushes lockBd() & resets bdDefer = 0
    zeroAllBrightCooldowns(s);
    const triggerSpy = vi.spyOn(s.bossDeathFx, 'triggerBossDeath').mockImplementationOnce(() => {
      throw new Error('synthetic-pass2-fault');
    });
    s.sim.tick = 745;
    expect(() =>
      s.consumeSimEvents([
        makeFire(745),
        makeBossKill(745, 9745, 270, 340),
      ]),
    ).toThrow('synthetic-pass2-fault');
    triggerSpy.mockRestore();

    expect(s.bdDefer, 'finally resets bdDefer to 0 after Pass-2 throw').toBe(0);
    expect(
      s.bossDeathFx.getBrightCooldownRemainingMs(),
      'Pass-2 throw after fire bright still flushes lockBd() onto slot 0',
    ).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
    expect(
      s.bossDeathFxSecondary.getBrightCooldownRemainingMs(),
      'Pass-2 throw after fire bright still flushes lockBd() onto slot 1',
    ).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
  });
});

// ===========================================================================
// Cat 3: Idle, Active, Hitstop & Non-Combat Cooldown Decay (Zero Double-Tick)
// ===========================================================================

describe('[R136-G · Cat 3] updateVisualEffects cooldown decay across active/idle/hitstop/non-combat frames', () => {
  it('3A. ticks active slot 0 and idle slot 1 exactly ONCE per combat frame (zero double-tick, including completion frame) and ticks both idle slots cleanly', () => {
    const s = mountScene(13631);
    zeroAllBrightCooldowns(s);

    // Boss #1 active on slot 0, slot 1 idle, both at 340ms
    s.sim.tick = 800;
    s.consumeSimEvents([makeBossKill(800, 9801, 270, 340)]);
    expect(s.bossDeathFx.isActive()).toBe(true);
    expect(s.bossDeathFxSecondary.isActive()).toBe(false);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(340);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(340);

    // Step 100ms in combat: BOTH must drop by exact 100ms -> 240ms (NEVER 140ms double-tick!)
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBeCloseTo(240, 4);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBeCloseTo(240, 4);

    // Advance slot 0 near completion (~2550ms total), arm fresh 340ms lock right before completion frame
    for (let i = 0; i < 24; i += 1) {
      s.updateVisualEffects(100, 100, 0, 100, 100);
    }
    expect(s.bossDeathFx.isActive()).toBe(true);
    s.bossDeathFx.notifyExternalBrightBurst(340);
    s.bossDeathFxSecondary.notifyExternalBrightBurst(340);
    // 100ms step finishes slot 0 (isActive transitions true -> false on this exact frame)
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.bossDeathFx.isActive()).toBe(false);
    expect(
      s.bossDeathFx.getBrightCooldownRemainingMs(),
      'completion frame must NOT double-tick slot 0 (340 - 100 = 240, not 140)',
    ).toBeCloseTo(240, 4);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBeCloseTo(240, 4);

    // Both idle now: next 240ms drains both cleanly to 0
    s.updateVisualEffects(240, 240, 0, 240, 240);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(0);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(0);
  });

  it('3B. ticks BOTH active and idle slots during combat hitstop freeze (effDtMs=0) without advancing sequenceElapsedMs, and heals corrupt values even at dt=0', () => {
    const s = mountScene(13632);
    zeroAllBrightCooldowns(s);

    s.sim.tick = 820;
    s.consumeSimEvents([makeBossKill(820, 9821, 270, 340)]);
    const elapsedBefore = s.bossDeathFx.getSequenceElapsedMs();

    // Hitstop freeze frame (effDtMs=0, rawDtMs=100, safeStrobeDtMs=100)
    s.updateVisualEffects(100, 0, 100, 100, 100);
    expect(s.bossDeathFx.getSequenceElapsedMs()).toBe(elapsedBefore);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBeCloseTo(240, 4);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBeCloseTo(240, 4);

    // Zero strobe dt holds valid cooldowns while healing corrupt NaN to 340
    (s.bossDeathFxSecondary as unknown as BossDeathBrightInternal).brightCooldownMs = Number.NaN;
    s.updateVisualEffects(16, 0, 16, 0, 0);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBeCloseTo(240, 4);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(BOSS_DEATH_BRIGHT_COOLDOWN_MS);
  });

  it('3C. drains preserved BossDeathFx cooldowns during upgrade/defeat/victory on valid strictStrobeDtMs (incl. effDtMs=0) while failing closed on bad strictStrobeDtMs', () => {
    const s = mountScene(13633);
    for (const phase of ['upgrade', 'defeat', 'victory'] as const) {
      zeroAllBrightCooldowns(s);
      s.bossDeathFx.notifyExternalBrightBurst(340);
      s.bossDeathFxSecondary.notifyExternalBrightBurst(340);
      s.sim.phase = phase;

      for (const badDt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -40]) {
        s.updateVisualEffects(100, 0, 100, 100, badDt);
        expect(
          s.bossDeathFx.getBrightCooldownRemainingMs(),
          `${phase} bad strictStrobeDtMs=${String(badDt)} fails closed`,
        ).toBe(340);
        expect(
          s.bossDeathFxSecondary.getBrightCooldownRemainingMs(),
          `${phase} secondary bad strictStrobeDtMs=${String(badDt)} fails closed`,
        ).toBe(340);
      }

      // Valid wall-clock decay drains cleanly even with effDtMs=0
      s.updateVisualEffects(170, 0, 170, 170, 170);
      expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBeCloseTo(170, 4);
      expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBeCloseTo(170, 4);

      s.updateVisualEffects(170, 0, 170, 170, 170);
      expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(0);
      expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(0);
    }

    // Active bossDeathFx during phase === 'victory' across BOTH effDtMs=0 and effDtMs=100:
    // bad strictStrobeDtMs must fail closed at 340ms; valid strictStrobeDtMs drains cleanly with 0 double-tick.
    for (const effDt of [0, 100] as const) {
      zeroAllBrightCooldowns(s);
      s.sim.phase = 'combat';
      s.sim.tick = 820 + effDt;
      s.consumeSimEvents([makeBossKill(820 + effDt, 9820 + effDt, 270, 340)]);
      expect(s.bossDeathFx.isActive()).toBe(true);
      expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(340);
      expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(340);

      s.sim.phase = 'victory';
      for (const badDt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -40]) {
        s.updateVisualEffects(100, effDt, 100 - effDt, 100, badDt);
        expect(
          s.bossDeathFx.getBrightCooldownRemainingMs(),
          `active victory effDt=${effDt} bad strictStrobeDtMs=${String(badDt)} fails closed on slot 0`,
        ).toBe(340);
        expect(
          s.bossDeathFxSecondary.getBrightCooldownRemainingMs(),
          `active victory effDt=${effDt} bad strictStrobeDtMs=${String(badDt)} fails closed on slot 1`,
        ).toBe(340);
      }

      // Valid strictStrobeDtMs=100 drains exactly 100ms (zero double-tick) on BOTH active slot 0 and idle slot 1
      s.updateVisualEffects(100, effDt, 100 - effDt, 100, 100);
      expect(
        s.bossDeathFx.getBrightCooldownRemainingMs(),
        `active victory effDt=${effDt} valid strictStrobeDtMs=100 drains slot 0 to 240`,
      ).toBeCloseTo(240, 4);
      expect(
        s.bossDeathFxSecondary.getBrightCooldownRemainingMs(),
        `active victory effDt=${effDt} valid strictStrobeDtMs=100 drains slot 1 to 240`,
      ).toBeCloseTo(240, 4);
    }
  });
});

// ===========================================================================
// Cat 4: Phase/Transition Preservation vs Full Teardown
// ===========================================================================

describe('[R136-G · Cat 4] resetBossDeathFxState(preserveCooldown) across live transitions vs full teardown', () => {
  it('4A. live transitions clear active Boss death animations while preserving 340ms bright cooldown on BOTH slots', () => {
    const s = mountScene(13641);
    const liveTransitions: ReadonlyArray<{ readonly name: string; readonly run: () => void }> = [
      { name: 'enterUpgradePhase', run: () => s.enterUpgradePhase() },
      { name: 'freezeEndPhaseVisuals(defeat)', run: () => s.freezeEndPhaseVisuals('defeat') },
      { name: 'enterBossIntroPhase', run: () => s.enterBossIntroPhase() },
      { name: 'startNewRun', run: () => s.startNewRun(13642) },
      {
        name: 'openArmory',
        run: () => {
          s.sim.phase = 'combat';
          s.openArmory();
          s.armoryOpen = false;
        },
      },
      {
        name: 'tide_start(tide=6)',
        run: () => {
          s.sim.phase = 'combat';
          s.consumeSimEvents([
            { type: 'tide_start', tick: 900, tide: 6, totalTides: 20, isBossTide: false },
          ]);
        },
      },
      {
        name: 'run_end(defeat)',
        run: () => {
          s.sim.phase = 'combat';
          s.consumeSimEvents([
            {
              type: 'run_end',
              tick: 910,
              outcome: 'defeat',
              finalTide: 6,
              kills: 40,
              score: 1200,
              scrap: 10,
              elapsedMs: 15_000,
            } as SimEvent,
          ]);
        },
      },
    ];

    for (const tr of liveTransitions) {
      zeroAllBrightCooldowns(s);
      s.sim.phase = 'combat';
      s.sim.tick = 920;
      s.consumeSimEvents([makeBossKill(920, 9901, 270, 340)]);
      expect(s.bossDeathFx.isActive()).toBe(true);
      s.updateVisualEffects(100, 100, 0, 100, 100); // 340 -> 240ms on both slots

      tr.run();

      expect(s.bossDeathFx.isActive(), `${tr.name}: clears active slot 0`).toBe(false);
      expect(s.bossDeathFxSecondary.isActive(), `${tr.name}: clears active slot 1`).toBe(false);
      expect(s.lastBossDeathFeedback, `${tr.name}: nulls lastBossDeathFeedback`).toBeNull();
      expect(s.lastBossDeathFeedbackSecondary, `${tr.name}: nulls lastBossDeathFeedbackSecondary`).toBeNull();
      expect(s.bossDeathCompositeFlashAlpha, `${tr.name}: zeros compositeFlashAlpha`).toBe(0);
      expect(
        s.bossDeathFx.getBrightCooldownRemainingMs(),
        `${tr.name}: preserves slot 0 cooldown (240ms)`,
      ).toBeCloseTo(240, 4);
      expect(
        s.bossDeathFxSecondary.getBrightCooldownRemainingMs(),
        `${tr.name}: preserves slot 1 cooldown (240ms)`,
      ).toBeCloseTo(240, 4);
    }
  });

  it('4B. direct resetBossDeathFxState() / resetBossDeathFxState(false) and shutdown teardown zero BOTH slots cleanly without leaking into post-shutdown create()->startNewRun()', () => {
    const s = mountScene(13645);
    zeroAllBrightCooldowns(s);

    // Direct default resetBossDeathFxState() zeros both slots
    s.bossDeathFx.notifyExternalBrightBurst(280);
    s.bossDeathFxSecondary.notifyExternalBrightBurst(280);
    s.resetBossDeathFxState();
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(0);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(0);

    // Explicit preserveCooldown=true preserves, explicit false zeros
    s.bossDeathFx.notifyExternalBrightBurst(260);
    s.bossDeathFxSecondary.notifyExternalBrightBurst(260);
    s.resetBossDeathFxState(true);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(260);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(260);
    s.resetBossDeathFxState(false);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(0);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(0);

    // Shutdown teardown zeros both slots and does NOT leak into subsequent create() -> startNewRun()
    s.bossDeathFx.notifyExternalBrightBurst(340);
    s.bossDeathFxSecondary.notifyExternalBrightBurst(340);
    s.events.emit('shutdown');
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(0);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(0);

    s.create();
    s.startNewRun(13646);
    expect(s.bossDeathFx.getBrightCooldownRemainingMs()).toBe(0);
    expect(s.bossDeathFxSecondary.getBrightCooldownRemainingMs()).toBe(0);
  });
});
