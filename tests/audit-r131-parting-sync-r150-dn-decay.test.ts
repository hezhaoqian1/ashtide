import type Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import {
  computePartingVisualOffsetX,
  PARTING_MAX_OFFSET_PX,
  type BossPresentationController,
} from '../src/render/bossPresentation.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type {
  DamageNumberItem,
  DamageNumberPool,
  PendingImpactSlash,
} from '../src/render/damageNumbers.ts';
import { PALETTE } from '../src/render/palette.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';
import type { RenderInterpolationTracker } from '../src/game/renderInterpolation.ts';

// ---------------------------------------------------------------------------
// 1. Headless AshtideScene Harness (strictly typed, zero-Phaser-DOM)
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
  nonBossSoftAvoidCount: number;
  readonly nonBossSoftAvoidBodies: Float64Array;
  readonly nonBossSoftAvoidTargetIds: readonly (string | null)[];
}

interface MutableBossWarningState {
  warningActive: boolean;
  warningIntensity: number;
  corridorLaneX: number;
}

interface MutableBossWalkInState {
  active: boolean;
}

interface SceneInternals {
  sim: SimState & { phase: string; ashers: Asher[] };
  readonly events: MockEventEmitter;
  readonly damageNumberPool: DamageNumberPool;
  readonly bossPresentation: BossPresentationController;
  readonly renderInterp: RenderInterpolationTracker;
  accessibility: AccessibilitySettings;
  create(): void;
  syncDamageNumberNonBossBodyAvoidance(renderAlpha: number): void;
  clearDamageNumberNonBossFlippedBars(): void;
}

async function mountScene(): Promise<SceneInternals> {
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
  const mod = await import('../src/game/AshtideScene.ts');
  const scene = new mod.AshtideScene() as unknown as SceneInternals;
  scene.create();
  scene.accessibility = { ...DEFAULT_ACCESSIBILITY };
  return scene;
}

function makeTestAsher(overrides: Partial<Asher> & { id: number }): Asher {
  return {
    kind: 'ash-crawler',
    name: '灰爬者',
    archetype: 'crawler',
    x: 260,
    y: 300,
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
}

function makeCountingAsherProxy(arr: Asher[]): {
  proxy: Asher[];
  getReads: () => number;
  resetReads: () => void;
} {
  let reads = 0;
  const proxy = new Proxy(arr, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) {
        reads += 1;
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  return {
    proxy,
    getReads: () => reads,
    resetReads: () => {
      reads = 0;
    },
  };
}

function configureBossPartingState(
  scene: SceneInternals,
  warningActive: boolean,
  warningIntensity: number,
  corridorLaneX: number,
): {
  warning: MutableBossWarningState;
  walkIn: MutableBossWalkInState;
} {
  const bossState = scene.bossPresentation.getState() as unknown as {
    warning: MutableBossWarningState;
    walkIn: MutableBossWalkInState;
  };
  bossState.warning.warningActive = warningActive;
  bossState.warning.warningIntensity = warningIntensity;
  bossState.warning.corridorLaneX = corridorLaneX;
  bossState.walkIn.active = false;
  scene.sim.tideState.bossWarningTicksLeft = 0;
  scene.sim.tideState.bossWarningEmitted = false;
  scene.sim.tideState.bossWarningName = '';
  return bossState;
}

// ---------------------------------------------------------------------------
// 2. PhaserDamageNumberRenderer Harness (for R150-4)
// ---------------------------------------------------------------------------

interface DnInternals {
  globalBrightCdMs: number;
  pendingExternalBrightCdMs: number;
  critSlashBrightCdMs: number;
  normalBaselineBrightCdMs: number;
}

function makeNormalItem(id: number, ageMs = 0): DamageNumberItem {
  return {
    id,
    text: '24',
    damage: 24,
    tier: 'normal',
    x: 270,
    y: 360,
    originX: 270,
    originY: 360,
    scale: 1,
    alpha: 1,
    fontSizePx: 22,
    tiltRad: 0,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    ageMs,
    lifetimeMs: 650,
    targetId: null,
    comboIndex: 0,
    boxWidth: 36,
    boxHeight: 24,
    slashAlpha: 0,
  };
}

function makePendingSlash(id: number): PendingImpactSlash {
  return {
    id,
    originX: 240,
    originY: 380,
    targetX: 290,
    targetY: 330,
    alpha: 1,
  };
}

function makePhaserDnHarness(initialTimeNow = 1000) {
  const timeObj = { now: initialTimeNow };
  const baseDraws: Array<{ color: number; alpha: number }> = [];
  let curColor = 0;
  let curAlpha = 1;

  const makeGfx = (trackBase: boolean) => ({
    clear() {
      if (trackBase) {
        baseDraws.length = 0;
      }
      return this;
    },
    setDepth() {
      return this;
    },
    setScrollFactor() {
      return this;
    },
    fillStyle(color: number, alpha = 1) {
      curColor = color >>> 0;
      curAlpha = alpha;
      return this;
    },
    fillTriangle() {
      if (trackBase) {
        baseDraws.push({ color: curColor, alpha: curAlpha });
      }
      return this;
    },
    fillRect() {
      if (trackBase) {
        baseDraws.push({ color: curColor, alpha: curAlpha });
      }
      return this;
    },
    destroy() {},
  });

  let gfxIndex = 0;
  const scene = {
    time: timeObj,
    game: { renderer: null },
    add: {
      graphics: () => {
        const idx = gfxIndex;
        gfxIndex += 1;
        return makeGfx(idx === 0);
      },
      text: (x: number, y: number, text: string) => ({
        x,
        y,
        text,
        visible: false,
        alpha: 1,
        depth: 0,
        style: {},
        setOrigin() {
          return this;
        },
        setDepth() {
          return this;
        },
        setScrollFactor() {
          return this;
        },
        setVisible(v: boolean) {
          this.visible = v;
          return this;
        },
        setAlpha(a: number) {
          this.alpha = a;
          return this;
        },
        setPosition(nx: number, ny: number) {
          this.x = nx;
          this.y = ny;
          return this;
        },
        setRotation() {
          return this;
        },
        setScale() {
          return this;
        },
        setText(t: string) {
          this.text = t;
          return this;
        },
        setStyle() {
          return this;
        },
        setResolution() {
          return this;
        },
        setPadding() {
          return this;
        },
        destroy() {},
      }),
    },
  } as unknown as Phaser.Scene;

  return { scene, timeObj, baseDraws };
}

// ---------------------------------------------------------------------------
// Suite 1: R131-5 [P2] — Non-Boss Body & Telegraph Parting Sync
// ---------------------------------------------------------------------------

describe('[R131-5 · P2] syncDamageNumberNonBossBodyAvoidance aligns enemy bodies & telegraphs with Boss-warning corridor parting', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1A. shifts enemy body AND ranged/volatile telegraph X coordinates by computePartingVisualOffsetX (up to ±58px) during Boss-warning parting', async () => {
    const s = await mountScene();
    try {
      const defY = s.sim.world.defenseLineY;
      const roadLeft = s.sim.world.roadLeft;
      const roadRight = s.sim.world.roadRight;
      const corridorLaneX = 270;
      const intensity = 1.0;

      const crawlerCenter = makeTestAsher({
        id: 201,
        kind: 'ash-crawler',
        archetype: 'crawler',
        x: 270,
        y: 300,
        radius: 14,
      });
      const spitter = makeTestAsher({
        id: 202,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 282,
        y: 420,
        radius: 15,
        stopRange: defY - 420,
        rangedAttackIntervalTicks: 90,
        rangedCooldownTicks: 12,
      });
      const hexer = makeTestAsher({
        id: 203,
        kind: 'scorch-hexer',
        archetype: 'spitter',
        x: 256,
        y: 440,
        radius: 15,
        stopRange: defY - 440,
        rangedAttackIntervalTicks: 90,
        rangedCooldownTicks: 12,
        turretHeatOnHit: 10,
      });
      const volatileUnit = makeTestAsher({
        id: 204,
        kind: 'flare-skitter',
        archetype: 'sprinter',
        selfDestructOnAttack: true,
        x: 284,
        y: Math.min(defY - 90, 660),
        radius: 14,
        speed: 220,
      });

      s.sim.phase = 'combat';
      s.sim.tick = 400;
      s.sim.ashers = [crawlerCenter, spitter, hexer, volatileUnit];
      s.renderInterp.snap(s.sim);
      configureBossPartingState(s, true, intensity, corridorLaneX);

      s.syncDamageNumberNonBossBodyAvoidance(1);

      const poolInternals = s.damageNumberPool as unknown as PoolInternals;
      expect(poolInternals.nonBossSoftAvoidCount, '4 bodies + 3 active telegraphs = 7').toBe(7);

      const units = [crawlerCenter, spitter, hexer, volatileUnit];
      const expectedOffsets = units.map((u) =>
        computePartingVisualOffsetX(
          u.x,
          u.y,
          false,
          corridorLaneX,
          intensity,
          roadLeft,
          roadRight,
          u.radius,
        ),
      );
      expect(
        Math.abs(expectedOffsets[0]!),
        'center-lane non-Boss body hits full ±58px parting displacement',
      ).toBeCloseTo(PARTING_MAX_OFFSET_PX, 4);
      expect(expectedOffsets[1]!, 'right-of-corridor spitter parts right').toBeGreaterThan(30);
      expect(expectedOffsets[2]!, 'left-of-corridor hexer parts left').toBeLessThan(-30);
      expect(expectedOffsets[3]!, 'upper-lower volatile still has non-zero parting offset').toBeGreaterThan(5);

      // Indices 0..3: enemy bodies (non-null entity targetId keys)
      for (let i = 0; i < units.length; i += 1) {
        const u = units[i]!;
        const actualX = poolInternals.nonBossSoftAvoidBodies[i * 3]!;
        const actualY = poolInternals.nonBossSoftAvoidBodies[i * 3 + 1]!;
        const actualR = poolInternals.nonBossSoftAvoidBodies[i * 3 + 2]!;
        expect(actualX, `body[${i}] id=${u.id} X shifted by parting`).toBeCloseTo(
          u.x + expectedOffsets[i]!,
          5,
        );
        expect(actualY, `body[${i}] id=${u.id} Y preserved`).toBeCloseTo(u.y, 5);
        expect(actualR, `body[${i}] id=${u.id} radius preserved (+2px hull rim pad)`).toBeCloseTo(
          u.radius + 2,
          5,
        );
        expect(poolInternals.nonBossSoftAvoidTargetIds[i]).toBe(String(u.id));
      }

      // Indices 4..6: ranged (spitter, hexer) & volatile telegraph danger circles (targetId = null)
      const teleUnits = [spitter, hexer, volatileUnit];
      const teleOffsets = [expectedOffsets[1]!, expectedOffsets[2]!, expectedOffsets[3]!];
      for (let t = 0; t < teleUnits.length; t += 1) {
        const idx = 4 + t;
        const u = teleUnits[t]!;
        const actualX = poolInternals.nonBossSoftAvoidBodies[idx * 3]!;
        const actualY = poolInternals.nonBossSoftAvoidBodies[idx * 3 + 1]!;
        expect(actualX, `telegraph[${t}] kind=${u.kind} X shifted by parting`).toBeCloseTo(
          u.x + teleOffsets[t]!,
          5,
        );
        expect(actualY, `telegraph[${t}] kind=${u.kind} Y preserved`).toBeCloseTo(u.y, 5);
        expect(poolInternals.nonBossSoftAvoidTargetIds[idx]).toBeNull();
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('1B. invalidates cache on same tick/alpha when warningIntensity or corridorLaneX changes, and hits cache with 0 array reads when unchanged', async () => {
    const s = await mountScene();
    try {
      const defY = s.sim.world.defenseLineY;
      const roadLeft = s.sim.world.roadLeft;
      const roadRight = s.sim.world.roadRight;
      const spitter = makeTestAsher({
        id: 301,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 280,
        y: 410,
        radius: 15,
        stopRange: defY - 410,
        rangedAttackIntervalTicks: 90,
        rangedCooldownTicks: 10,
      });
      const tracked = makeCountingAsherProxy([spitter]);
      s.sim.phase = 'combat';
      s.sim.tick = 500;
      s.sim.ashers = tracked.proxy;
      s.renderInterp.snap(s.sim);

      const { warning } = configureBossPartingState(s, true, 1.0, 270);
      const setSpy = vi.spyOn(s.damageNumberPool, 'setNonBossBodyAvoidance');
      const poolInternals = s.damageNumberPool as unknown as PoolInternals;

      // Cold sync
      tracked.resetReads();
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(setSpy).toHaveBeenCalledTimes(1);
      expect(tracked.getReads()).toBeGreaterThan(0);
      const xAtFull = poolInternals.nonBossSoftAvoidBodies[0]!;
      const teleXAtFull = poolInternals.nonBossSoftAvoidBodies[3]!;
      expect(xAtFull).toBeCloseTo(
        spitter.x + computePartingVisualOffsetX(spitter.x, spitter.y, false, 270, 1.0, roadLeft, roadRight, spitter.radius),
        5,
      );
      expect(teleXAtFull).toBeCloseTo(xAtFull, 5);

      // Repeat call on same tick/alpha/intensity/laneX -> strict cache hit (0 reads, 0 pool calls)
      tracked.resetReads();
      setSpy.mockClear();
      s.syncDamageNumberNonBossBodyAvoidance(1);
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(tracked.getReads(), 'cache hit performs 0 sim.ashers element reads').toBe(0);
      expect(setSpy, 'cache hit performs 0 setNonBossBodyAvoidance writes').toHaveBeenCalledTimes(0);

      // Same tick/alpha, warningIntensity changes 1.0 -> 0.4 -> cache MUST invalidate
      warning.warningIntensity = 0.4;
      tracked.resetReads();
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(setSpy, 'warningIntensity change invalidates cache').toHaveBeenCalledTimes(1);
      expect(tracked.getReads()).toBeGreaterThan(0);
      const expectedAt04 =
        spitter.x + computePartingVisualOffsetX(spitter.x, spitter.y, false, 270, 0.4, roadLeft, roadRight, spitter.radius);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!).toBeCloseTo(expectedAt04, 5);
      expect(poolInternals.nonBossSoftAvoidBodies[3]!).toBeCloseTo(expectedAt04, 5);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!).not.toBeCloseTo(xAtFull, 1);

      // Same tick/alpha/intensity, corridorLaneX changes 270 -> 210 -> cache MUST invalidate
      warning.corridorLaneX = 210;
      setSpy.mockClear();
      tracked.resetReads();
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(setSpy, 'corridorLaneX change invalidates cache').toHaveBeenCalledTimes(1);
      const expectedAtLane210 =
        spitter.x + computePartingVisualOffsetX(spitter.x, spitter.y, false, 210, 0.4, roadLeft, roadRight, spitter.radius);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!).toBeCloseTo(expectedAtLane210, 5);
      expect(poolInternals.nonBossSoftAvoidBodies[3]!).toBeCloseTo(expectedAtLane210, 5);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!).not.toBeCloseTo(expectedAt04, 1);

      // Subsequent repeat with new lane -> cache hits cleanly again
      setSpy.mockClear();
      tracked.resetReads();
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(tracked.getReads()).toBe(0);
      expect(setSpy).toHaveBeenCalledTimes(0);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('1C. clears parting cleanly on corridor-active transitions, non-combat early exits, clearDamageNumberNonBossFlippedBars(), and partial mock sim', async () => {
    const s = await mountScene();
    try {
      const defY = s.sim.world.defenseLineY;
      const spitter = makeTestAsher({
        id: 401,
        kind: 'ember-spitter',
        archetype: 'spitter',
        x: 274,
        y: 400,
        radius: 15,
        stopRange: defY - 400,
        rangedAttackIntervalTicks: 90,
        rangedCooldownTicks: 8,
      });
      s.sim.phase = 'combat';
      s.sim.tick = 600;
      s.sim.ashers = [spitter];
      s.renderInterp.snap(s.sim);
      const { warning, walkIn } = configureBossPartingState(s, true, 1.0, 270);
      const poolInternals = s.damageNumberPool as unknown as PoolInternals;

      // Active parting shifts X well right of 274
      s.syncDamageNumberNonBossBodyAvoidance(1);
      const partedX = poolInternals.nonBossSoftAvoidBodies[0]!;
      expect(partedX - spitter.x).toBeGreaterThan(40);
      expect(poolInternals.nonBossSoftAvoidBodies[3]!).toBeCloseTo(partedX, 5);

      // Corridor-active transition #1: tideState.bossWarningTicksLeft > 0 on SAME tick/alpha -> unshifted!
      s.sim.tideState.bossWarningTicksLeft = 60;
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!, 'bossWarningTicksLeft>0 clears parting on body').toBeCloseTo(
        spitter.x,
        5,
      );
      expect(poolInternals.nonBossSoftAvoidBodies[3]!, 'bossWarningTicksLeft>0 clears parting on telegraph').toBeCloseTo(
        spitter.x,
        5,
      );

      // Re-enable parting, then transition #1b: bossWarningEmitted / bossWarningName on SAME tick -> unshifted!
      s.sim.tideState.bossWarningTicksLeft = 0;
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!).toBeCloseTo(partedX, 5);
      s.sim.tideState.bossWarningEmitted = true;
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!, 'bossWarningEmitted clears parting').toBeCloseTo(spitter.x, 5);
      s.sim.tideState.bossWarningEmitted = false;
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!).toBeCloseTo(partedX, 5);
      s.sim.tideState.bossWarningName = '铁脊领主';
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!, 'bossWarningName clears parting').toBeCloseTo(spitter.x, 5);
      s.sim.tideState.bossWarningName = '';

      // Re-enable parting, then transition #2: boss walkIn.active = true on SAME tick/alpha -> unshifted!
      s.sim.tideState.bossWarningTicksLeft = 0;
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!).toBeCloseTo(partedX, 5);
      walkIn.active = true;
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!, 'walkIn.active clears parting').toBeCloseTo(spitter.x, 5);

      // Re-enable parting, then transition #3: entering Boss present in sim.ashers -> isBossCorridorActive() clears parting
      walkIn.active = false;
      const enteringBoss = makeTestAsher({
        id: 499,
        kind: 'tidebringer-ironspine',
        archetype: 'warden',
        isBoss: true,
        x: 270,
        y: TOP_ENGAGE_Y - 30,
        radius: 28,
      });
      s.sim.ashers = [spitter, enteringBoss];
      s.renderInterp.snap(s.sim);
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(
        poolInternals.nonBossSoftAvoidBodies[0]!,
        'entering boss makes isBossCorridorActive true -> unshifted',
      ).toBeCloseTo(spitter.x, 5);

      // Remove entering boss -> parting resumes
      s.sim.ashers = [spitter];
      s.renderInterp.snap(s.sim);
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!).toBeCloseTo(partedX, 5);

      // Non-combat transition clears avoidance AND invalidates parting cache
      s.sim.phase = 'upgrade';
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInternals.nonBossSoftAvoidCount).toBe(0);

      // Returning to combat on SAME tick/alpha must recompute (not hit stale cache!)
      s.sim.phase = 'combat';
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(poolInternals.nonBossSoftAvoidCount).toBe(2);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!).toBeCloseTo(partedX, 5);

      // clearDamageNumberNonBossFlippedBars() invalidates parting cache too
      const setSpy = vi.spyOn(s.damageNumberPool, 'setNonBossBodyAvoidance');
      s.clearDamageNumberNonBossFlippedBars();
      expect(poolInternals.nonBossSoftAvoidCount).toBe(0);
      setSpy.mockClear();
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(setSpy, 'resync after clearDamageNumberNonBossFlippedBars recomputes').toHaveBeenCalledTimes(1);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!).toBeCloseTo(partedX, 5);

      // Non-finite corridorLaneX never produces NaN coordinate in dst
      warning.corridorLaneX = Number.NaN;
      s.syncDamageNumberNonBossBodyAvoidance(1);
      expect(Number.isFinite(poolInternals.nonBossSoftAvoidBodies[0]!)).toBe(true);
      expect(Number.isFinite(poolInternals.nonBossSoftAvoidBodies[3]!)).toBe(true);

      // Partial mock sim (omitting tideState & world) fails safe without throwing
      const partialSim = {
        phase: 'combat',
        tick: 601,
        ashers: [makeTestAsher({ id: 405, x: 240, y: 260, radius: 14 })],
      } as unknown as SimState & { phase: string; ashers: Asher[] };
      s.sim = partialSim;
      expect(() => s.syncDamageNumberNonBossBodyAvoidance(1)).not.toThrow();
      expect(poolInternals.nonBossSoftAvoidCount).toBe(1);
      expect(poolInternals.nonBossSoftAvoidBodies[0]!).toBeCloseTo(240, 5);
    } finally {
      s.events.emit('shutdown');
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 2: R150-4 [P2] — PhaserDamageNumberRenderer.decayBrightCooldowns(dtMs)
// ---------------------------------------------------------------------------

describe('[R150-4 · P2] PhaserDamageNumberRenderer.decayBrightCooldowns clamps over-ceiling values, heals <0 & ±Infinity fail-closed, normalizes -0, and preserves core-r68 NaN semantics', () => {
  it('2A. clamps over-ceiling finite values (1e9, 9999) to 340ms BEFORE subtracting dtMs across all 4 channels so they drain cleanly to 0 in 340ms', () => {
    const h = makePhaserDnHarness(1000);
    const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
    const internals = renderer as unknown as DnInternals;

    // All 4 channels massively over ceiling
    internals.globalBrightCdMs = 1e9;
    internals.pendingExternalBrightCdMs = 9999;
    internals.critSlashBrightCdMs = 1e9;
    internals.normalBaselineBrightCdMs = 9999;

    renderer.decayBrightCooldowns(16);
    expect(internals.pendingExternalBrightCdMs).toBe(0);
    expect(internals.globalBrightCdMs, 'globalBrightCdMs clamped 1e9 -> 340 before -16').toBeCloseTo(
      DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 16,
      6,
    );
    expect(internals.critSlashBrightCdMs, 'critSlashBrightCdMs clamped 1e9 -> 340 before -16').toBeCloseTo(
      DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 16,
      6,
    );
    expect(
      internals.normalBaselineBrightCdMs,
      'normalBaselineBrightCdMs clamped 9999 -> 340 before -16',
    ).toBeCloseTo(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 16, 6);

    // Remaining 324ms drains every channel cleanly to 0 (total = 340ms)
    renderer.decayBrightCooldowns(324);
    expect(internals.globalBrightCdMs).toBe(0);
    expect(internals.critSlashBrightCdMs).toBe(0);
    expect(internals.normalBaselineBrightCdMs).toBe(0);

    // Next render opens bright burst cleanly (not permanently wedged!)
    renderer.render([makeNormalItem(1, 0)], [], 1, 0);
    expect(renderer.openedBrightBurstThisFrame).toBe(true);
    expect(h.baseDraws.length).toBeGreaterThan(0);

    // Over-ceiling pendingExternalBrightCdMs over 0 and over NaN globalBrightCdMs
    internals.globalBrightCdMs = 0;
    internals.pendingExternalBrightCdMs = 1e9;
    renderer.decayBrightCooldowns(50);
    expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 50, 6);
    expect(internals.pendingExternalBrightCdMs).toBe(0);
    renderer.decayBrightCooldowns(290);
    expect(renderer.globalBrightCooldownRemainingMs).toBe(0);

    internals.globalBrightCdMs = Number.NaN;
    internals.pendingExternalBrightCdMs = 9999;
    renderer.decayBrightCooldowns(50);
    expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS - 50, 6);
    expect(internals.pendingExternalBrightCdMs).toBe(0);

    renderer.destroy();
  });

  it('2B. fails CLOSED on <0 and ±Infinity across all 4 channels (heals to 340ms WITHOUT subtracting dtMs, blocks immediate render(), and recovers cleanly in 340ms)', () => {
    const failClosedValues = [-1, -50, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const;

    for (const badVal of failClosedValues) {
      // (a) globalBrightCdMs corrupted -> heals to 340 even when dtMs=400, blocks immediate render()
      {
        const h = makePhaserDnHarness(1000);
        const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
        const internals = renderer as unknown as DnInternals;

        internals.globalBrightCdMs = badVal;
        internals.pendingExternalBrightCdMs = 0;
        renderer.decayBrightCooldowns(400);
        expect(
          internals.globalBrightCdMs,
          `globalBrightCdMs=${String(badVal)} heals fail-closed to 340 without draining dt=400`,
        ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(internals.pendingExternalBrightCdMs).toBe(0);

        renderer.render([makeNormalItem(10, 0)], [], 1, 0);
        expect(
          renderer.openedBrightBurstThisFrame,
          `globalBrightCdMs=${String(badVal)} blocks immediate render()`,
        ).toBe(false);
        expect(h.baseDraws.length).toBe(0);

        // Recovers cleanly after 340ms
        renderer.decayBrightCooldowns(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(internals.globalBrightCdMs).toBe(0);
        renderer.render([makeNormalItem(11, 0)], [], 1, 0);
        expect(renderer.openedBrightBurstThisFrame).toBe(true);
        renderer.destroy();
      }

      // (b) pendingExternalBrightCdMs corrupted (over global=0, global=200, and global=NaN) -> fails closed to 340!
      for (const baseGlobal of [0, 200, Number.NaN] as const) {
        const h = makePhaserDnHarness(1000);
        const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
        const internals = renderer as unknown as DnInternals;

        internals.globalBrightCdMs = baseGlobal;
        internals.pendingExternalBrightCdMs = badVal;
        renderer.decayBrightCooldowns(400);
        expect(
          internals.globalBrightCdMs,
          `pending=${String(badVal)} with global=${String(baseGlobal)} heals fail-closed to 340`,
        ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(internals.pendingExternalBrightCdMs).toBe(0);

        renderer.render([makeNormalItem(20, 0)], [], 1, 0);
        expect(renderer.openedBrightBurstThisFrame).toBe(false);
        expect(h.baseDraws.length).toBe(0);

        renderer.decayBrightCooldowns(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        renderer.render([makeNormalItem(21, 0)], [], 1, 0);
        expect(renderer.openedBrightBurstThisFrame).toBe(true);
        renderer.destroy();
      }

      // (c) critSlashBrightCdMs corrupted -> heals fail-closed to 340 without subtracting dt=400
      {
        const h = makePhaserDnHarness(1000);
        const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
        const internals = renderer as unknown as DnInternals;

        internals.critSlashBrightCdMs = badVal;
        renderer.decayBrightCooldowns(400);
        expect(
          internals.critSlashBrightCdMs,
          `critSlashBrightCdMs=${String(badVal)} heals fail-closed to 340`,
        ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        renderer.render([], [makePendingSlash(30)], 1, 0);
        expect(renderer.openedBrightBurstThisFrame).toBe(false);
        expect(h.baseDraws.length).toBe(0);

        renderer.decayBrightCooldowns(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(internals.critSlashBrightCdMs).toBe(0);
        renderer.render([], [makePendingSlash(31)], 1, 0);
        expect(renderer.openedBrightBurstThisFrame).toBe(true);
        expect(h.baseDraws.length).toBeGreaterThan(0);
        renderer.destroy();
      }

      // (d) normalBaselineBrightCdMs corrupted -> heals fail-closed to 340 without subtracting dt=400
      {
        const h = makePhaserDnHarness(1000);
        const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
        const internals = renderer as unknown as DnInternals;

        internals.normalBaselineBrightCdMs = badVal;
        renderer.decayBrightCooldowns(400);
        expect(
          internals.normalBaselineBrightCdMs,
          `normalBaselineBrightCdMs=${String(badVal)} heals fail-closed to 340`,
        ).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        renderer.render([makeNormalItem(40, 0)], [], 1, 0);
        expect(renderer.openedBrightBurstThisFrame).toBe(false);
        expect(h.baseDraws.length).toBe(0);

        renderer.decayBrightCooldowns(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(internals.normalBaselineBrightCdMs).toBe(0);
        renderer.render([makeNormalItem(41, 0)], [], 1, 0);
        expect(renderer.openedBrightBurstThisFrame).toBe(true);
        expect(h.baseDraws.length).toBeGreaterThan(0);
        renderer.destroy();
      }
    }
  });

  it('2C. normalizes -0 to +0 across all 4 channels, preserves core-r68 NaN semantics verbatim, and keeps safeDt <= 0 no-op', () => {
    const h = makePhaserDnHarness(1000);
    const renderer = new PhaserDamageNumberRenderer(h.scene, 8, 4, 2);
    const internals = renderer as unknown as DnInternals;

    // -0 normalization across all 4 channels
    internals.globalBrightCdMs = -0;
    internals.pendingExternalBrightCdMs = -0;
    internals.critSlashBrightCdMs = -0;
    internals.normalBaselineBrightCdMs = -0;
    renderer.decayBrightCooldowns(16);
    expect(Object.is(internals.globalBrightCdMs, 0), 'globalBrightCdMs normalized to +0').toBe(true);
    expect(Object.is(internals.pendingExternalBrightCdMs, 0), 'pendingExternalBrightCdMs normalized to +0').toBe(true);
    expect(Object.is(internals.critSlashBrightCdMs, 0), 'critSlashBrightCdMs normalized to +0').toBe(true);
    expect(Object.is(internals.normalBaselineBrightCdMs, 0), 'normalBaselineBrightCdMs normalized to +0').toBe(true);

    // Locked core-r68 NaN semantics preserved verbatim
    internals.globalBrightCdMs = Number.NaN;
    internals.pendingExternalBrightCdMs = 200;
    renderer.decayBrightCooldowns(50);
    expect(renderer.globalBrightCooldownRemainingMs).toBeCloseTo(150, 4);
    expect(internals.pendingExternalBrightCdMs).toBe(0);

    internals.globalBrightCdMs = Number.NaN;
    internals.pendingExternalBrightCdMs = Number.NaN;
    internals.critSlashBrightCdMs = Number.NaN;
    internals.normalBaselineBrightCdMs = Number.NaN;
    renderer.decayBrightCooldowns(50);
    expect(renderer.globalBrightCooldownRemainingMs).toBe(0);
    expect(internals.critSlashBrightCdMs).toBe(0);
    expect(internals.normalBaselineBrightCdMs).toBe(0);
    expect(internals.pendingExternalBrightCdMs).toBe(0);

    // safeDt <= 0 preserves active cooldown (no drain)
    internals.globalBrightCdMs = DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS;
    for (const nonPositiveDt of [0, -16, Number.NaN, 1e308] as const) {
      renderer.decayBrightCooldowns(nonPositiveDt);
      expect(internals.globalBrightCdMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
    }

    // Road bounds sanity (keeps imported constants verified)
    expect(ROAD_RIGHT).toBeGreaterThan(ROAD_LEFT);
    expect(DEFENSE_LINE_Y).toBeGreaterThan(TOP_ENGAGE_Y);

    renderer.destroy();
  });
});
