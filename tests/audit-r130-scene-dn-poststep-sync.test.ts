import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type { DamageNumberPool } from '../src/render/damageNumbers.ts';
import type { HitstopController } from '../src/render/hitstop.ts';
import type { RenderInterpolationTracker } from '../src/game/renderInterpolation.ts';

// ---------------------------------------------------------------------------
// Headless Scene Harness (strictly typed, zero-Phaser-DOM)
// ---------------------------------------------------------------------------

class NoopGraphics {
  public clear(): this {
    return this;
  }
  public fillStyle(): this {
    return this;
  }
  public lineStyle(): this {
    return this;
  }
  public fillRect(): this {
    return this;
  }
  public fillRoundedRect(): this {
    return this;
  }
  public fillTriangle(): this {
    return this;
  }
  public fillCircle(): this {
    return this;
  }
  public lineBetween(): this {
    return this;
  }
  public strokeRect(): this {
    return this;
  }
  public strokeCircle(): this {
    return this;
  }
  public beginPath(): this {
    return this;
  }
  public moveTo(): this {
    return this;
  }
  public lineTo(): this {
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    return this;
  }
  public strokePath(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setVisible(): this {
    return this;
  }
  public setAlpha(): this {
    return this;
  }
  public setBlendMode(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setTint(): this {
    return this;
  }
  public setPadding(): this {
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

class MockEventEmitter {
  private readonly listeners = new Map<string, Array<() => void>>();

  public on(ev: string, fn: () => void): this {
    const list = this.listeners.get(ev) ?? [];
    list.push(fn);
    this.listeners.set(ev, list);
    return this;
  }

  public once(ev: string, fn: () => void): this {
    return this.on(ev, fn);
  }

  public off(): this {
    return this;
  }

  public emit(ev: string): boolean {
    const list = this.listeners.get(ev);
    if (!list) {
      return false;
    }
    for (const fn of list) {
      fn();
    }
    return list.length > 0;
  }

  public removeAllListeners(): this {
    this.listeners.clear();
    return this;
  }
}

class MockTextObj {
  public text = '';
  public x = 0;
  public y = 0;
  public visible = true;
  public alpha = 1;
  public width = 64;
  public height = 18;
  public readonly style: Record<string, unknown> = {};

  public setOrigin(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  public setAlpha(a: number): this {
    this.alpha = a;
    return this;
  }
  public setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setTint(): this {
    return this;
  }
  public setPadding(): this {
    return this;
  }
  public setText(t: string): this {
    this.text = t;
    return this;
  }
  public setColor(): this {
    return this;
  }
  public setStyle(): this {
    return this;
  }
  public setResolution(): this {
    return this;
  }
  public setWordWrapWidth(): this {
    return this;
  }
  public setAlign(): this {
    return this;
  }
  public setLineSpacing(): this {
    return this;
  }
  public setFontSize(): this {
    return this;
  }
  public setStroke(): this {
    return this;
  }
  public setInteractive(): this {
    return this;
  }
  public disableInteractive(): this {
    return this;
  }
  public on(): this {
    return this;
  }
  public off(): this {
    return this;
  }
  public destroy(): void {}
}

class MockSimpleObj {
  public visible = true;
  public setOrigin(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  public setAlpha(): this {
    return this;
  }
  public setPosition(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setTint(): this {
    return this;
  }
  public setPadding(): this {
    return this;
  }
  public setSize(): this {
    return this;
  }
  public setTexture(): this {
    return this;
  }
  public setDisplaySize(): this {
    return this;
  }
  public setInteractive(): this {
    return this;
  }
  public disableInteractive(): this {
    return this;
  }
  public on(): this {
    return this;
  }
  public off(): this {
    return this;
  }
  public destroy(): void {}
}

class MockSceneBase {
  public readonly events = new MockEventEmitter();
  public readonly scale = {
    width: WORLD_WIDTH,
    height: WORLD_HEIGHT,
    on() {},
    off() {},
    refresh() {},
  };
  public readonly cameras = {
    main: {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      scrollX: 0,
      scrollY: 0,
      setViewport() {},
      setOrigin() {},
      setScroll(x: number, y: number) {
        this.scrollX = x;
        this.scrollY = y;
      },
      setBackgroundColor() {},
      setZoom() {},
      setRotation() {},
    },
  };
  public readonly time = { now: 0 };
  public readonly textures = {
    exists: () => false,
    addCanvas: () => null,
    remove() {},
  };
  public readonly game = {
    renderer: null,
    loop: { actualFps: 60 },
    events: new MockEventEmitter(),
    canvas: {
      style: { cursor: 'default', touchAction: 'none' },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: WORLD_WIDTH, height: WORLD_HEIGHT }),
    },
  };
  public readonly input = {
    activePointer: {
      x: TURRET_X,
      y: 400,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    },
    mouse: { disableContextMenu() {} },
    keyboard: {
      addKey: () => ({ isDown: false, on() {}, off() {} }),
      on() {},
      off() {},
      removeAllListeners() {},
    },
    on() {},
    off() {},
  };
  public readonly add = {
    graphics: () => new NoopGraphics(),
    text: () => new MockTextObj(),
    rectangle: () => new MockSimpleObj(),
    container: () => new MockSimpleObj(),
    zone: () => new MockSimpleObj(),
    image: () => new MockSimpleObj(),
  };
}

interface PoolInternals {
  bossSilhouetteActive: boolean;
  bossSilhouetteX: number;
  bossSilhouetteY: number;
  nonBossFlippedBarCount: number;
  nonBossSoftAvoidCount: number;
  readonly nonBossSoftAvoidBodies: Float64Array;
  readonly nonBossSoftAvoidTargetIds: readonly (string | null)[];
}

interface SceneInternals {
  readonly sim: SimState & { phase: string; ashers: Asher[] };
  readonly events: MockEventEmitter;
  readonly damageNumberPool: DamageNumberPool;
  readonly hitstopController: HitstopController;
  readonly renderInterp: RenderInterpolationTracker;
  accessibility: AccessibilitySettings;
  accumulatorMs: number;
  currentRenderAlpha: number;
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  create(): void;
  update(time: number, delta: number): void;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  renderWorld(alpha?: number): void;
  syncDamageNumberBossSilhouette(renderAlpha?: number, activeBossOverride?: Asher | null): void;
  syncDamageNumberNonBossFlippedBars(renderAlpha?: number): void;
  syncDamageNumberNonBossBodyAvoidance(renderAlpha: number): void;
  clearDamageNumberNonBossFlippedBars(): void;
}

async function importSceneModule() {
  vi.resetModules();
  vi.doMock('phaser', () => ({
    default: {
      Scene: MockSceneBase,
      Scenes: {
        Events: {
          PAUSE: 'pause',
          SLEEP: 'sleep',
          SHUTDOWN: 'shutdown',
          DESTROY: 'destroy',
          RESUME: 'resume',
        },
      },
      Core: {
        Events: {
          BLUR: 'blur',
          HIDDEN: 'hidden',
          FOCUS: 'focus',
          VISIBLE: 'visible',
        },
      },
      Scale: { FIT: 1, CENTER_BOTH: 1, Events: { RESIZE: 'resize' } },
      Input: {
        Events: {
          GAME_OUT: 'gameout',
          POINTER_DOWN: 'pointerdown',
          POINTER_UP: 'pointerup',
          POINTER_MOVE: 'pointermove',
        },
        Keyboard: {
          KeyCodes: {
            SPACE: 32,
            R: 82,
            P: 80,
            ESC: 27,
            ONE: 49,
            TWO: 50,
            THREE: 51,
            M: 77,
            F: 70,
            H: 72,
            A: 65,
            D: 68,
            LEFT: 37,
            RIGHT: 39,
            TAB: 9,
            ENTER: 13,
            UP: 38,
            DOWN: 40,
            W: 87,
            S: 83,
            E: 69,
            Q: 81,
          },
        },
      },
      Math: { Clamp: (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)) },
    },
    Scene: MockSceneBase,
  }));
  return import('../src/game/AshtideScene.ts');
}

function makeTestAsher(overrides: Partial<Asher> & { id: number }): Asher {
  const base: Asher = {
    kind: 'ash-crawler',
    name: '灰爬者',
    archetype: 'crawler',
    x: 220,
    y: 260,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 9999,
    maxHp: 9999,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 60,
    contactDamage: 5,
    reward: 1,
    isBoss: false,
    formIndex: 1,
    hitFlashMs: 0,
    enraged: false,
    ...overrides,
  };
  return base;
}

function makeTestBoss(overrides: Partial<Asher> & { id: number }): Asher {
  return makeTestAsher({
    kind: 'tidebringer-ironspine',
    tidebringerId: 'tidebringer-ironspine',
    name: '铁脊领主',
    archetype: 'warden',
    isBoss: true,
    formIndex: 1,
    entranceComplete: true,
    x: TURRET_X,
    y: 280,
    radius: 36,
    hp: 4000,
    maxHp: 4000,
    speed: 18,
    ...overrides,
  });
}

function getPoolInternals(pool: DamageNumberPool): PoolInternals {
  return pool as unknown as PoolInternals;
}

async function createInitializedScene(): Promise<{
  readonly scene: SceneInternals;
  readonly cleanup: () => void;
}> {
  const g = globalThis as Record<string, unknown>;
  const hadWin = Object.prototype.hasOwnProperty.call(g, 'window');
  const prevWin = g['window'];
  const hadDoc = Object.prototype.hasOwnProperty.call(g, 'document');
  const prevDoc = g['document'];
  g['window'] = {
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };
  g['document'] = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const mod = await importSceneModule();
  const instance = new mod.AshtideScene();
  const scene = instance as unknown as SceneInternals;
  scene.create();
  scene.sim.phase = 'combat';
  scene.sim.tideState.pendingSpawns.length = 0;
  scene.sim.tideState.bossWarningTicksLeft = 0;
  scene.sim.projectiles.length = 0;
  scene.sim.turret.fireCooldown = 9999;
  scene.pointerDownLeft = false;
  scene.leftClickBuffered = false;
  scene.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    shakeEnabled: true,
    shakeIntensity: 1,
    reducedMotion: false,
  } satisfies AccessibilitySettings;

  const cleanup = () => {
    scene.events.emit('shutdown');
    if (hadWin) {
      g['window'] = prevWin;
    } else {
      delete g['window'];
    }
    if (hadDoc) {
      g['document'] = prevDoc;
    } else {
      delete g['document'];
    }
  };

  return { scene, cleanup };
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. R130-2 [P1] Post-step syncDamageNumberNonBossBodyAvoidance
// ---------------------------------------------------------------------------

describe('[R130-2 · P1] Post-step syncDamageNumberNonBossBodyAvoidance refreshes non-Boss bodies & telegraphs after stepSim before renderWorld', () => {
  it('1.1 calls syncDamageNumberNonBossBodyAvoidance(currentRenderAlpha) post-step on a non-spawn combat tick with fresh enemy coordinates & newly activated telegraph, zero-GC', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const defY = scene.sim.world.defenseLineY;
      const fastSprinter = makeTestAsher({
        id: 13001,
        kind: 'ash-sprinter',
        archetype: 'sprinter',
        x: 200,
        y: 240,
        radius: 13,
        speed: 360, // 6px per 60Hz tick
      });
      const spitterStopRange = 180;
      const spitter = makeTestAsher({
        id: 13002,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 310,
        y: defY - spitterStopRange,
        radius: 15,
        speed: 40,
        stopRange: spitterStopRange,
        rangedAttackIntervalTicks: 120,
        // 34 ticks > EMBER_SPITTER_TELEGRAPH_TICKS (33) pre-step -> becomes <= 33 post-step!
        rangedCooldownTicks: 34,
      });

      scene.sim.tick = 500;
      scene.sim.ashers = [fastSprinter, spitter];
      scene.renderInterp.snap(scene.sim);
      scene.accumulatorMs = 0;
      scene.currentRenderAlpha = 0;
      scene.damageNumberPool.clear();

      // Establish baseline clock without stepping sim
      scene.update(1000, 0);

      // Spawn 1 active popup (no new hits will spawn on the tested tick)
      scene.damageNumberPool.spawn({
        targetId: '13001',
        x: 200,
        y: 220,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        entityX: 200,
        entityY: 240,
        entityRadius: 13,
      });
      expect(scene.damageNumberPool.getActiveCount()).toBe(1);

      const avoidCalls: Array<{
        readonly tick: number;
        readonly alpha: number;
        readonly stage: 'beforeRender' | 'afterRender';
      }> = [];
      const setAvoidSnapshots: Array<{
        readonly tick: number;
        readonly bufRef: unknown;
        readonly idsRef: unknown;
        readonly entries: ReadonlyArray<{
          readonly x: number;
          readonly y: number;
          readonly r: number;
          readonly id: string | null;
        }>;
      }> = [];
      let renderWorldEntered = false;
      let poolStateAtRenderWorld: {
        readonly sprinterY: number;
        readonly telegraphCount: number;
      } | null = null;

      const origSyncAvoid = scene.syncDamageNumberNonBossBodyAvoidance.bind(scene);
      vi.spyOn(scene, 'syncDamageNumberNonBossBodyAvoidance').mockImplementation((alpha: number) => {
        avoidCalls.push({
          tick: scene.sim.tick,
          alpha,
          stage: renderWorldEntered ? 'afterRender' : 'beforeRender',
        });
        origSyncAvoid(alpha);
      });

      const origSetAvoid = scene.damageNumberPool.setNonBossBodyAvoidance.bind(scene.damageNumberPool);
      vi.spyOn(scene.damageNumberPool, 'setNonBossBodyAvoidance').mockImplementation(
        (buf, count, ids) => {
          const entries: Array<{ x: number; y: number; r: number; id: string | null }> = [];
          if (buf && count > 0) {
            for (let i = 0; i < count; i += 1) {
              entries.push({
                x: buf[i * 3]!,
                y: buf[i * 3 + 1]!,
                r: buf[i * 3 + 2]!,
                id: ids ? (ids[i] ?? null) : null,
              });
            }
          }
          setAvoidSnapshots.push({
            tick: scene.sim.tick,
            bufRef: buf,
            idsRef: ids,
            entries,
          });
          origSetAvoid(buf, count, ids);
        },
      );

      const origRenderWorld = scene.renderWorld.bind(scene);
      vi.spyOn(scene, 'renderWorld').mockImplementation((alpha?: number) => {
        renderWorldEntered = true;
        const poolInt = getPoolInternals(scene.damageNumberPool);
        let sprinterY = Number.NaN;
        let telegraphCount = 0;
        for (let i = 0; i < poolInt.nonBossSoftAvoidCount; i += 1) {
          const id = poolInt.nonBossSoftAvoidTargetIds[i] ?? null;
          if (id === '13001') {
            sprinterY = poolInt.nonBossSoftAvoidBodies[i * 3 + 1]!;
          } else if (id === null) {
            telegraphCount += 1;
          }
        }
        poolStateAtRenderWorld = { sprinterY, telegraphCount };
        origRenderWorld(alpha);
      });

      // Advance 25ms (~1.5 fixed ticks -> 1 stepSim tick + fractional currentRenderAlpha ~0.5)
      scene.sim.turret.fireCooldown = 9999;
      scene.update(1025, 25);

      expect(scene.sim.tick, 'stepSim advanced sim.tick by 1').toBe(501);
      expect(scene.currentRenderAlpha, 'fractional post-step renderAlpha > 0.4').toBeGreaterThan(0.4);

      const preStepCalls = avoidCalls.filter((c) => c.tick === 500 && c.stage === 'beforeRender');
      const postStepCalls = avoidCalls.filter((c) => c.tick === 501 && c.stage === 'beforeRender');
      expect(preStepCalls.length, 'pre-step updateVisualEffects synced avoidance at tick 500').toBe(1);
      expect(
        postStepCalls.length,
        'post-step block MUST call syncDamageNumberNonBossBodyAvoidance(currentRenderAlpha) at tick 501 before renderWorld',
      ).toBe(1);
      expect(postStepCalls[0]!.alpha).toBeCloseTo(scene.currentRenderAlpha, 6);

      // Pre-step snapshot had old sprinter y=240 and 0 telegraphs; post-step snapshot has moved sprinter & newly activated spitter telegraph
      expect(setAvoidSnapshots.length).toBeGreaterThanOrEqual(2);
      const preSnap = setAvoidSnapshots[0]!;
      const postSnap = setAvoidSnapshots[setAvoidSnapshots.length - 1]!;
      expect(preSnap.tick).toBe(500);
      expect(postSnap.tick).toBe(501);
      expect(
        preSnap.entries.filter((e) => e.id === null).length,
        'pre-step tick 500 had 0 active telegraphs',
      ).toBe(0);
      expect(
        postSnap.entries.filter((e) => e.id === null).length,
        'post-step tick 501 includes newly activated ember-spitter telegraph (targetId=null)',
      ).toBe(1);

      const expectedPostSprinterPos = scene.renderInterp.getAsherPos(
        fastSprinter,
        scene.currentRenderAlpha,
        { x: 0, y: 0 },
      );
      expect(expectedPostSprinterPos.y, 'fast sprinter moved visibly post-step').toBeGreaterThan(
        242,
      );
      const preSprinterEntry = preSnap.entries.find((e) => e.id === '13001');
      const postSprinterEntry = postSnap.entries.find((e) => e.id === '13001');
      expect(preSprinterEntry).toBeDefined();
      expect(postSprinterEntry).toBeDefined();
      expect(postSprinterEntry!.y).toBeGreaterThan(preSprinterEntry!.y + 2);
      expect(postSprinterEntry!.y).toBeCloseTo(expectedPostSprinterPos.y, 4);

      // Pool state observed inside renderWorld MUST already match fresh post-step coordinates & telegraph
      expect(poolStateAtRenderWorld).not.toBeNull();
      expect(poolStateAtRenderWorld!.sprinterY).toBeCloseTo(expectedPostSprinterPos.y, 4);
      expect(poolStateAtRenderWorld!.telegraphCount).toBe(1);

      // Zero-GC: scratch buffer & targetIds references reused identically across calls
      expect(postSnap.bufRef).toBe(preSnap.bufRef);
      expect(postSnap.idsRef).toBe(preSnap.idsRef);
    } finally {
      cleanup();
    }
  });

  it('1.2 syncs syncDamageNumberNonBossBodyAvoidance post-step for pending-only delayed crits (active=0, pending=1) and makes 0 calls when active=0 && pending=0', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const sprinter = makeTestAsher({
        id: 13011,
        kind: 'ash-sprinter',
        archetype: 'sprinter',
        x: 240,
        y: 250,
        radius: 13,
        speed: 300,
      });
      scene.sim.tick = 600;
      scene.sim.ashers = [sprinter];
      scene.renderInterp.snap(scene.sim);
      scene.accumulatorMs = 0;
      scene.currentRenderAlpha = 0;
      scene.damageNumberPool.clear();
      scene.update(1000, 0);

      // Part A: Empty pool (active=0 && pending=0) -> 0 calls to non-Boss avoidance & flipped bars
      const origAvoid = scene.syncDamageNumberNonBossBodyAvoidance.bind(scene);
      const avoidSpy = vi.spyOn(scene, 'syncDamageNumberNonBossBodyAvoidance');
      const flippedSpy = vi.spyOn(scene, 'syncDamageNumberNonBossFlippedBars');
      scene.sim.turret.fireCooldown = 9999;
      scene.update(1025, 25);
      expect(scene.sim.tick).toBe(601);
      expect(
        avoidSpy,
        'empty pool (active=0 && pending=0) MUST make 0 syncDamageNumberNonBossBodyAvoidance calls',
      ).toHaveBeenCalledTimes(0);
      expect(
        flippedSpy,
        'empty pool (active=0 && pending=0) MUST make 0 syncDamageNumberNonBossFlippedBars calls',
      ).toHaveBeenCalledTimes(0);

      // Part B: Pending-only delayed crit (active=0, pending=1) -> post-step sync MUST run!
      avoidSpy.mockClear();
      flippedSpy.mockClear();
      scene.damageNumberPool.spawn({
        targetId: '13011',
        x: 240,
        y: 230,
        damage: 140,
        isCrit: true,
        armorMitigated: false,
        revealDelayMs: 60,
        entityX: 240,
        entityY: sprinter.y,
        entityRadius: 13,
      });
      expect(scene.damageNumberPool.getActiveCount()).toBe(0);
      expect(scene.damageNumberPool.getPendingCount()).toBe(1);

      const postStepTicks: number[] = [];
      avoidSpy.mockImplementation((alpha: number) => {
        postStepTicks.push(scene.sim.tick);
        origAvoid(alpha);
      });

      scene.sim.turret.fireCooldown = 9999;
      scene.update(1050, 25);
      expect(scene.sim.tick).toBeGreaterThan(601);
      expect(
        postStepTicks.includes(scene.sim.tick),
        'pending-only crit (active=0, pending=1) MUST receive post-step syncDamageNumberNonBossBodyAvoidance',
      ).toBe(true);
    } finally {
      cleanup();
    }
  });

  it('1.3 refreshes post-step syncDamageNumberNonBossBodyAvoidance on sub-tick fractional renderAlpha frames (ticksRan=0, effDt>0)', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const sprinter = makeTestAsher({
        id: 13021,
        kind: 'ash-sprinter',
        archetype: 'sprinter',
        x: 210,
        y: 260,
        radius: 13,
        speed: 360,
      });
      scene.sim.tick = 700;
      scene.sim.ashers = [sprinter];
      scene.renderInterp.snap(scene.sim);
      // Simulate prior tick movement so renderInterp has distinct prevY (260) and currY (272)
      scene.renderInterp.captureBeforeTick(scene.sim);
      sprinter.y = 272;
      scene.accumulatorMs = 0;
      scene.currentRenderAlpha = 0;
      scene.damageNumberPool.clear();
      scene.update(1000, 0);

      scene.damageNumberPool.spawn({
        targetId: '13021',
        x: 210,
        y: 240,
        damage: 30,
        isCrit: false,
        armorMitigated: false,
        entityX: 210,
        entityY: 272,
        entityRadius: 13,
      });

      const alphas: number[] = [];
      const origAvoid = scene.syncDamageNumberNonBossBodyAvoidance.bind(scene);
      vi.spyOn(scene, 'syncDamageNumberNonBossBodyAvoidance').mockImplementation((alpha: number) => {
        alphas.push(alpha);
        origAvoid(alpha);
      });

      // 8ms sub-tick frame: ticksRan === 0, accumulatorMs 0 -> 8, currentRenderAlpha 0 -> ~0.48
      scene.sim.turret.fireCooldown = 9999;
      scene.update(1008, 8);
      expect(scene.sim.tick, 'sub-tick frame did not step sim.tick').toBe(700);
      expect(scene.currentRenderAlpha).toBeGreaterThan(0.4);
      expect(alphas.length, 'synced pre-step (alpha=0) and post-step (alpha~0.48)').toBe(2);
      expect(alphas[0]).toBeCloseTo(0, 6);
      expect(alphas[1]).toBeCloseTo(scene.currentRenderAlpha, 6);

      const poolInt = getPoolInternals(scene.damageNumberPool);
      const expectedY = 260 + (272 - 260) * scene.currentRenderAlpha;
      expect(poolInt.nonBossSoftAvoidBodies[1]).toBeCloseTo(expectedY, 4);
    } finally {
      cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// 2. R130-2 [P1] Hitstop freeze frame advancePendingReveals avoidance sync
// ---------------------------------------------------------------------------

describe('[R130-2 · P1] Hitstop freeze frames (frozenDtMs > 0, effDtMs === 0) sync all 3 exclusion/avoidance layers BEFORE advancePendingReveals', () => {
  it('2.1 syncs BossSilhouette, NonBossFlippedBars, and NonBossBodyAvoidance BEFORE advancePendingReveals when pending > 0 during pure hitstop freeze', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const defY = scene.sim.world.defenseLineY;
      const boss = makeTestBoss({
        id: 13101,
        x: TURRET_X,
        y: 260,
        radius: 36,
      });
      const topCrawler = makeTestAsher({
        id: 13102,
        x: 165,
        y: TOP_ENGAGE_Y - 2,
        radius: 11,
        hp: 25,
        maxHp: 60,
        shield: 20,
        maxShield: 20,
      });
      const spitter = makeTestAsher({
        id: 13103,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 340,
        y: defY - 180,
        radius: 15,
        stopRange: 180,
        rangedAttackIntervalTicks: 120,
        rangedCooldownTicks: 12, // active telegraph
      });

      scene.sim.tick = 800;
      scene.sim.ashers = [boss, topCrawler, spitter];
      scene.renderInterp.snap(scene.sim);
      scene.currentRenderAlpha = 0.75;
      scene.damageNumberPool.clear();
      scene.damageNumberPool.clearBossSilhouetteExclusion();
      scene.clearDamageNumberNonBossFlippedBars();

      // Spawn a delayed crit waiting to reveal during hitstop freeze (pending=1, active=0)
      scene.damageNumberPool.spawn({
        targetId: '13103',
        x: 340,
        y: spitter.y - 10,
        damage: 215,
        isCrit: true,
        armorMitigated: false,
        revealDelayMs: 14,
        entityX: 340,
        entityY: spitter.y,
        entityRadius: 15,
      });
      expect(scene.damageNumberPool.getActiveCount()).toBe(0);
      expect(scene.damageNumberPool.getPendingCount()).toBe(1);

      const poolInt = getPoolInternals(scene.damageNumberPool);
      expect(poolInt.bossSilhouetteActive).toBe(false);
      expect(poolInt.nonBossFlippedBarCount).toBe(0);
      expect(poolInt.nonBossSoftAvoidCount).toBe(0);

      const order: string[] = [];
      const alphas: number[] = [];

      const origBoss = scene.syncDamageNumberBossSilhouette.bind(scene);
      vi.spyOn(scene, 'syncDamageNumberBossSilhouette').mockImplementation((alpha, override) => {
        order.push('bossSilhouette');
        alphas.push(alpha ?? scene.currentRenderAlpha);
        origBoss(alpha, override);
      });

      const origFlipped = scene.syncDamageNumberNonBossFlippedBars.bind(scene);
      vi.spyOn(scene, 'syncDamageNumberNonBossFlippedBars').mockImplementation((alpha) => {
        order.push('flippedBars');
        alphas.push(alpha ?? scene.currentRenderAlpha);
        origFlipped(alpha);
      });

      const origBody = scene.syncDamageNumberNonBossBodyAvoidance.bind(scene);
      vi.spyOn(scene, 'syncDamageNumberNonBossBodyAvoidance').mockImplementation((alpha) => {
        order.push('bodyAvoidance');
        alphas.push(alpha);
        origBody(alpha);
      });

      const origAdvance = scene.damageNumberPool.advancePendingReveals.bind(scene.damageNumberPool);
      vi.spyOn(scene.damageNumberPool, 'advancePendingReveals').mockImplementation((dtMs) => {
        order.push('advancePendingReveals');
        origAdvance(dtMs);
      });

      // Pure hitstop freeze frame: rawDt=16, effDt=0, frozenDt=16
      scene.updateVisualEffects(16, 0, 16);

      const bossIdx = order.indexOf('bossSilhouette');
      const flippedIdx = order.indexOf('flippedBars');
      const bodyIdx = order.indexOf('bodyAvoidance');
      const revealIdx = order.indexOf('advancePendingReveals');

      expect(bossIdx, 'syncDamageNumberBossSilhouette must run during hitstop reveal').toBeGreaterThanOrEqual(0);
      expect(flippedIdx, 'syncDamageNumberNonBossFlippedBars must run during hitstop reveal').toBeGreaterThanOrEqual(0);
      expect(bodyIdx, 'syncDamageNumberNonBossBodyAvoidance must run during hitstop reveal').toBeGreaterThanOrEqual(0);
      expect(revealIdx, 'advancePendingReveals must run').toBeGreaterThanOrEqual(0);

      expect(bossIdx, 'BossSilhouette must sync BEFORE advancePendingReveals').toBeLessThan(revealIdx);
      expect(flippedIdx, 'NonBossFlippedBars must sync BEFORE advancePendingReveals').toBeLessThan(revealIdx);
      expect(bodyIdx, 'NonBossBodyAvoidance must sync BEFORE advancePendingReveals').toBeLessThan(revealIdx);

      for (const a of alphas) {
        expect(a).toBeCloseTo(0.75, 6);
      }

      // Pending crit revealed AND pool now holds live Boss silhouette, flipped bar, and non-Boss body+telegraph avoidance!
      expect(scene.damageNumberPool.getPendingCount()).toBe(0);
      expect(scene.damageNumberPool.getActiveCount()).toBe(1);
      expect(poolInt.bossSilhouetteActive, 'Boss silhouette synced before reveal').toBe(true);
      expect(poolInt.nonBossFlippedBarCount, 'flipped bar synced before reveal').toBeGreaterThanOrEqual(1);
      expect(poolInt.nonBossSoftAvoidCount, 'non-Boss bodies + spitter telegraph synced before reveal').toBeGreaterThanOrEqual(3);
    } finally {
      cleanup();
    }
  });

  it('2.2 runs full scene.update() hitstop freeze frame with 0 sync calls when pending === 0 (empty or active-only), and avoids double-sync on unfreeze boundary (frozenDtMs > 0 && effDtMs > 0)', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const crawler = makeTestAsher({ id: 13111, x: 240, y: 260, radius: 14, speed: 60 });
      scene.sim.tick = 820;
      scene.sim.ashers = [crawler];
      scene.renderInterp.snap(scene.sim);
      scene.damageNumberPool.clear();

      const bossSpy = vi.spyOn(scene, 'syncDamageNumberBossSilhouette');
      const flippedSpy = vi.spyOn(scene, 'syncDamageNumberNonBossFlippedBars');
      const bodySpy = vi.spyOn(scene, 'syncDamageNumberNonBossBodyAvoidance');
      const origAdvance = scene.damageNumberPool.advancePendingReveals.bind(scene.damageNumberPool);
      let bossCallsBeforeReveal = 0;
      vi.spyOn(scene.damageNumberPool, 'advancePendingReveals').mockImplementation((dtMs) => {
        bossCallsBeforeReveal = bossSpy.mock.calls.length;
        origAdvance(dtMs);
      });

      // Case A: empty pool (active=0, pending=0) on pure hitstop freeze -> 0 pre-reveal sync calls
      scene.updateVisualEffects(16, 0, 16);
      expect(bossCallsBeforeReveal, 'empty pool makes 0 BossSilhouette calls before advancePendingReveals').toBe(0);
      expect(flippedSpy).toHaveBeenCalledTimes(0);
      expect(bodySpy).toHaveBeenCalledTimes(0);

      // Case B: active-only popup (active=1, pending=0) on pure hitstop freeze -> 0 pre-reveal sync calls (preserves R37-1 hitstop 0-read budget)
      bossSpy.mockClear();
      bossCallsBeforeReveal = -1;
      scene.damageNumberPool.spawn({
        targetId: '13111',
        x: 240,
        y: 240,
        damage: 35,
        isCrit: false,
        armorMitigated: false,
        entityX: 240,
        entityY: 260,
        entityRadius: 14,
      });
      expect(scene.damageNumberPool.getActiveCount()).toBe(1);
      expect(scene.damageNumberPool.getPendingCount()).toBe(0);

      scene.updateVisualEffects(16, 0, 16);
      expect(bossCallsBeforeReveal, 'active-only hitstop makes 0 BossSilhouette calls before advancePendingReveals').toBe(0);
      expect(flippedSpy).toHaveBeenCalledTimes(0);
      expect(bodySpy).toHaveBeenCalledTimes(0);

      // Case C: unfreeze boundary (frozenDtMs > 0 && effDtMs > 0) with pending crit -> 0 calls before advancePendingReveals, 1 call before damageNumberPool.update
      bossSpy.mockClear();
      flippedSpy.mockClear();
      bodySpy.mockClear();
      bossCallsBeforeReveal = -1;
      const origPoolUpdate = scene.damageNumberPool.update.bind(scene.damageNumberPool);
      let bossCallsBeforePoolUpdate = 0;
      const poolUpdateSpy = vi.spyOn(scene.damageNumberPool, 'update').mockImplementation((dtMs) => {
        bossCallsBeforePoolUpdate = bossSpy.mock.calls.length;
        origPoolUpdate(dtMs);
      });
      scene.damageNumberPool.clear();
      scene.damageNumberPool.spawn({
        targetId: '13111',
        x: 240,
        y: 240,
        damage: 160,
        isCrit: true,
        armorMitigated: false,
        revealDelayMs: 8,
        entityX: 240,
        entityY: 260,
        entityRadius: 14,
      });
      scene.updateVisualEffects(16, 6, 10);
      expect(bossCallsBeforeReveal, 'unfreeze boundary skips redundant pre-reveal BossSilhouette sync').toBe(0);
      expect(bossCallsBeforePoolUpdate, 'unfreeze boundary syncs BossSilhouette once before damageNumberPool.update').toBe(1);
      expect(flippedSpy, 'unfreeze boundary syncs NonBossFlippedBars once').toHaveBeenCalledTimes(1);
      expect(bodySpy, 'unfreeze boundary syncs NonBossBodyAvoidance once').toHaveBeenCalledTimes(1);
      poolUpdateSpy.mockRestore();

      // Case D: Full scene.update() during active hitstopController freeze with pending crit
      bossSpy.mockClear();
      flippedSpy.mockClear();
      bodySpy.mockClear();
      scene.damageNumberPool.clear();
      scene.damageNumberPool.clearBossSilhouetteExclusion();
      scene.clearDamageNumberNonBossFlippedBars();
      scene.update(1000, 0);
      scene.hitstopController.reset();
      expect(scene.hitstopController.trigger('crit', 40)).toBe(true);
      scene.damageNumberPool.spawn({
        targetId: '13111',
        x: 240,
        y: 240,
        damage: 185,
        isCrit: true,
        armorMitigated: false,
        revealDelayMs: 12,
        entityX: 240,
        entityY: 260,
        entityRadius: 14,
      });
      bossSpy.mockClear();
      flippedSpy.mockClear();
      bodySpy.mockClear();
      bossCallsBeforeReveal = -1;

      // 16ms frame is completely frozen (remaining 40 -> 24ms, effDt=0, frozenDt=16ms)
      scene.sim.turret.fireCooldown = 9999;
      scene.update(1016, 16);
      expect(scene.damageNumberPool.getPendingCount(), 'crit revealed during hitstop frame').toBe(0);
      expect(scene.damageNumberPool.getActiveCount()).toBe(1);
      expect(bossCallsBeforeReveal, 'hitstop freeze frame synced BossSilhouette before advancePendingReveals').toBe(1);
      expect(flippedSpy).toHaveBeenCalledTimes(1);
      expect(bodySpy).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// 3. R130-2 [P1] Pre-update syncDamageNumberBossSilhouette before damageNumberPool.update(effDtMs)
// ---------------------------------------------------------------------------

describe('[R130-2 · P1] Pre-update (effDtMs > 0) syncs BossSilhouette BEFORE damageNumberPool.update(effDtMs)', () => {
  it('3.1 calls syncDamageNumberBossSilhouette(currentRenderAlpha) alongside FlippedBars & BodyAvoidance BEFORE damageNumberPool.update(effDtMs) when active > 0 or pending > 0, and skips when empty', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const boss = makeTestBoss({
        id: 13201,
        x: TURRET_X,
        y: 270,
        radius: 36,
      });
      const crawler = makeTestAsher({
        id: 13202,
        x: 180,
        y: 260,
        radius: 14,
      });
      scene.sim.tick = 900;
      scene.sim.ashers = [boss, crawler];
      scene.renderInterp.snap(scene.sim);
      scene.currentRenderAlpha = 0.6;
      scene.damageNumberPool.clear();
      scene.damageNumberPool.clearBossSilhouetteExclusion();

      // Part A: Empty pool (active=0 && pending=0) -> 0 pre-update sync calls before damageNumberPool.update(effDtMs)
      const emptyBossSpy = vi.spyOn(scene, 'syncDamageNumberBossSilhouette');
      const emptyFlippedSpy = vi.spyOn(scene, 'syncDamageNumberNonBossFlippedBars');
      const emptyBodySpy = vi.spyOn(scene, 'syncDamageNumberNonBossBodyAvoidance');
      const origEmptyUpdate = scene.damageNumberPool.update.bind(scene.damageNumberPool);
      let emptyBossCallsBeforeUpdate = -1;
      const emptyUpdateSpy = vi.spyOn(scene.damageNumberPool, 'update').mockImplementation((dtMs) => {
        emptyBossCallsBeforeUpdate = emptyBossSpy.mock.calls.length;
        origEmptyUpdate(dtMs);
      });
      scene.updateVisualEffects(16, 16, 0);
      expect(
        emptyBossCallsBeforeUpdate,
        'empty pool skips BossSilhouette pre-update sync before damageNumberPool.update',
      ).toBe(0);
      expect(emptyFlippedSpy, 'empty pool skips FlippedBars pre-update sync').toHaveBeenCalledTimes(0);
      expect(emptyBodySpy, 'empty pool skips BodyAvoidance pre-update sync').toHaveBeenCalledTimes(0);
      emptyUpdateSpy.mockRestore();
      emptyBossSpy.mockRestore();
      emptyFlippedSpy.mockRestore();
      emptyBodySpy.mockRestore();

      // Part B: Active popup (active=1, pending=0) -> BossSilhouette synced BEFORE damageNumberPool.update(effDtMs)
      scene.damageNumberPool.clearBossSilhouetteExclusion();
      scene.damageNumberPool.spawn({
        targetId: '13202',
        x: TURRET_X,
        y: 350,
        damage: 55,
        isCrit: false,
        armorMitigated: false,
        entityX: 180,
        entityY: 260,
        entityRadius: 14,
      });
      expect(scene.damageNumberPool.getActiveCount()).toBe(1);

      const order: string[] = [];
      let bossActiveAtPoolUpdate = false;
      let bossYAtPoolUpdate = Number.NaN;
      let bossSyncAlpha = Number.NaN;

      const origBoss = scene.syncDamageNumberBossSilhouette.bind(scene);
      vi.spyOn(scene, 'syncDamageNumberBossSilhouette').mockImplementation((alpha, override) => {
        order.push('bossSilhouette');
        bossSyncAlpha = alpha ?? scene.currentRenderAlpha;
        origBoss(alpha, override);
      });

      const origFlipped = scene.syncDamageNumberNonBossFlippedBars.bind(scene);
      vi.spyOn(scene, 'syncDamageNumberNonBossFlippedBars').mockImplementation((alpha) => {
        order.push('flippedBars');
        origFlipped(alpha);
      });

      const origBody = scene.syncDamageNumberNonBossBodyAvoidance.bind(scene);
      vi.spyOn(scene, 'syncDamageNumberNonBossBodyAvoidance').mockImplementation((alpha) => {
        order.push('bodyAvoidance');
        origBody(alpha);
      });

      const origUpdate = scene.damageNumberPool.update.bind(scene.damageNumberPool);
      vi.spyOn(scene.damageNumberPool, 'update').mockImplementation((dtMs) => {
        order.push('poolUpdate');
        const poolInt = getPoolInternals(scene.damageNumberPool);
        bossActiveAtPoolUpdate = poolInt.bossSilhouetteActive;
        bossYAtPoolUpdate = poolInt.bossSilhouetteY;
        origUpdate(dtMs);
      });

      scene.updateVisualEffects(16.67, 16.67, 0);

      const bossIdx = order.indexOf('bossSilhouette');
      const flippedIdx = order.indexOf('flippedBars');
      const bodyIdx = order.indexOf('bodyAvoidance');
      const updateIdx = order.indexOf('poolUpdate');

      expect(bossIdx, 'syncDamageNumberBossSilhouette must run in pre-update effDtMs > 0 block').toBeGreaterThanOrEqual(0);
      expect(flippedIdx).toBeGreaterThanOrEqual(0);
      expect(bodyIdx).toBeGreaterThanOrEqual(0);
      expect(updateIdx).toBeGreaterThanOrEqual(0);

      expect(bossIdx, 'BossSilhouette must sync BEFORE damageNumberPool.update(effDtMs)').toBeLessThan(updateIdx);
      expect(flippedIdx, 'NonBossFlippedBars must sync BEFORE damageNumberPool.update(effDtMs)').toBeLessThan(updateIdx);
      expect(bodyIdx, 'NonBossBodyAvoidance must sync BEFORE damageNumberPool.update(effDtMs)').toBeLessThan(updateIdx);
      expect(bossSyncAlpha).toBeCloseTo(0.6, 6);
      expect(
        bossActiveAtPoolUpdate,
        'damageNumberPool.update(effDtMs) MUST observe active BossSilhouette exclusion for holdSlotOutsideBossSilhouette',
      ).toBe(true);
      expect(bossYAtPoolUpdate).toBeCloseTo(270, 2);

      // Part C: Pending-only popup (active=0, pending=1) -> BossSilhouette ALSO syncs BEFORE damageNumberPool.update(effDtMs)
      order.length = 0;
      bossActiveAtPoolUpdate = false;
      scene.damageNumberPool.clear();
      scene.damageNumberPool.clearBossSilhouetteExclusion();
      scene.damageNumberPool.spawn({
        targetId: '13202',
        x: 180,
        y: 250,
        damage: 190,
        isCrit: true,
        armorMitigated: false,
        revealDelayMs: 30,
        entityX: 180,
        entityY: 260,
        entityRadius: 14,
      });
      expect(scene.damageNumberPool.getActiveCount()).toBe(0);
      expect(scene.damageNumberPool.getPendingCount()).toBe(1);

      scene.updateVisualEffects(16.67, 16.67, 0);
      expect(order.indexOf('bossSilhouette')).toBeGreaterThanOrEqual(0);
      expect(order.indexOf('bossSilhouette')).toBeLessThan(order.indexOf('poolUpdate'));
      expect(bossActiveAtPoolUpdate).toBe(true);
    } finally {
      cleanup();
    }
  });

  it('3.2 fails closed in upgrade/defeat phases by clearing nonBossSoftAvoidCount with 0 sim.ashers element reads', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const rawAshers = [
        makeTestAsher({ id: 13211, x: 200, y: 260, radius: 14 }),
        makeTestAsher({ id: 13212, x: 300, y: 280, radius: 14 }),
      ];
      let reads = 0;
      const proxyAshers = new Proxy(rawAshers, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) {
            reads += 1;
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      scene.sim.tick = 920;
      scene.sim.ashers = proxyAshers;
      scene.renderInterp.snap(scene.sim);
      scene.syncDamageNumberNonBossBodyAvoidance(1);
      const poolInt = getPoolInternals(scene.damageNumberPool);
      expect(poolInt.nonBossSoftAvoidCount).toBe(2);

      scene.sim.phase = 'upgrade';
      reads = 0;
      scene.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInt.nonBossSoftAvoidCount, 'upgrade clears non-Boss avoidance').toBe(0);
      expect(reads, 'upgrade fail-closed performs 0 sim.ashers element reads').toBe(0);

      scene.sim.phase = 'combat';
      scene.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInt.nonBossSoftAvoidCount).toBe(2);

      scene.sim.phase = 'defeat';
      reads = 0;
      scene.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInt.nonBossSoftAvoidCount, 'defeat clears non-Boss avoidance').toBe(0);
      expect(reads, 'defeat fail-closed performs 0 sim.ashers element reads').toBe(0);
    } finally {
      cleanup();
    }
  });
});
