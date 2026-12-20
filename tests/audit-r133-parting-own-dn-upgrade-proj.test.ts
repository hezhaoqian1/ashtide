import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type HitEvent,
  type KillEvent,
  type Projectile,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import {
  computePartingVisualOffsetX,
  type BossPresentationController,
} from '../src/render/bossPresentation.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type { DamageNumberPool } from '../src/render/damageNumbers.ts';
import type { RenderInterpolationTracker } from '../src/game/renderInterpolation.ts';

// ---------------------------------------------------------------------------
// 1. Headless AshtideScene Harness (strictly typed, zero-Phaser-DOM)
// ---------------------------------------------------------------------------

interface RecordedGfxOp {
  readonly kind: 'tri' | 'rect' | 'roundRect' | 'circle' | 'line' | 'strokeRect' | 'strokeCircle' | 'fillPath' | 'strokePath';
  readonly color: number;
  readonly alpha: number;
  readonly sig: string;
}

class SpyGraphics {
  public readonly ops: RecordedGfxOp[] = [];
  private fillColor = 0;
  private fillAlpha = 1;
  private lineColor = 0;
  private lineAlpha = 1;

  public clear(): this {
    this.ops.length = 0;
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(_w: number, color: number, alpha = 1): this {
    this.lineColor = color >>> 0;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      kind: 'rect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `rect:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)}`,
    });
    return this;
  }
  public fillRoundedRect(x: number, y: number, w: number, h: number, r: number): this {
    this.ops.push({
      kind: 'roundRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `rrect:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)},${r}`,
    });
    return this;
  }
  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.ops.push({
      kind: 'tri',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `tri:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x0.toFixed(1)},${y0.toFixed(1)},${x1.toFixed(1)},${y1.toFixed(1)},${x2.toFixed(1)},${y2.toFixed(1)}`,
    });
    return this;
  }
  public fillCircle(x: number, y: number, r: number): this {
    this.ops.push({
      kind: 'circle',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `circ:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${r.toFixed(1)}`,
    });
    return this;
  }
  public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
    this.ops.push({
      kind: 'line',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `line:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x0.toFixed(1)},${y0.toFixed(1)},${x1.toFixed(1)},${y1.toFixed(1)}`,
    });
    return this;
  }
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      kind: 'strokeRect',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `srect:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)}`,
    });
    return this;
  }
  public strokeCircle(x: number, y: number, r: number): this {
    this.ops.push({
      kind: 'strokeCircle',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `scirc:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${r.toFixed(1)}`,
    });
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
    this.ops.push({
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `fpath:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}`,
    });
    return this;
  }
  public strokePath(): this {
    this.ops.push({
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `spath:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}`,
    });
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

class Canvas2DSpyGraphics {
  public readonly ops: RecordedGfxOp[] = [];
  private fillColor = 0;
  private fillAlpha = 1;
  private lineColor = 0;
  private lineAlpha = 1;

  public clear(): this {
    this.ops.length = 0;
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(_w: number, color: number, alpha = 1): this {
    this.lineColor = color >>> 0;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      kind: 'rect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `rect:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)}`,
    });
    return this;
  }
  public fillRoundedRect(x: number, y: number, w: number, h: number, r: number): this {
    this.ops.push({
      kind: 'roundRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `rrect:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)},${r}`,
    });
    return this;
  }
  public fillCircle(x: number, y: number, r: number): this {
    this.ops.push({
      kind: 'circle',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `circ:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${r.toFixed(1)}`,
    });
    return this;
  }
  public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
    this.ops.push({
      kind: 'line',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `line:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x0.toFixed(1)},${y0.toFixed(1)},${x1.toFixed(1)},${y1.toFixed(1)}`,
    });
    return this;
  }
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      kind: 'strokeRect',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `srect:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)}`,
    });
    return this;
  }
  public strokeCircle(x: number, y: number, r: number): this {
    this.ops.push({
      kind: 'strokeCircle',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `scirc:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${r.toFixed(1)}`,
    });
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
    this.ops.push({
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `fpath:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}`,
    });
    return this;
  }
  public strokePath(): this {
    this.ops.push({
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `spath:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}`,
    });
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
    graphics: () => new SpyGraphics(),
    text: () => new MockTextObj(),
    rectangle: () => new MockSimpleObj(),
    container: () => new MockSimpleObj(),
    zone: () => new MockSimpleObj(),
    image: () => new MockSimpleObj(),
  };
}

interface LookupPosResult {
  readonly x: number;
  readonly y: number;
  readonly entityTopClearancePx?: number | undefined;
  readonly entityBottomClearancePx?: number | undefined;
  readonly entityBarHalfWidthPx?: number | undefined;
}

interface MutableBossWarningState {
  warningActive: boolean;
  warningIntensity: number;
  corridorLaneX: number;
}

interface MutableBossWalkInState {
  active: boolean;
}

interface PoolSlotInternals {
  active: boolean;
  targetId: string | null;
  x: number;
  y: number;
  originX: number;
  originY: number;
  lastTargetX: number;
  lastTargetY: number;
  entityRadius: number;
  entityTopClearancePx: number;
  entityBottomClearancePx: number;
  entityBarHalfWidthPx: number;
  boxWidth: number;
  boxHeight: number;
  revealDelayMs: number;
}

interface PoolInternals {
  readonly slots: readonly PoolSlotInternals[];
}

interface SceneInternals {
  sim: SimState & { phase: string; ashers: Asher[]; projectiles: Projectile[] };
  readonly events: MockEventEmitter;
  readonly damageNumberPool: DamageNumberPool;
  readonly bossPresentation: BossPresentationController;
  readonly renderInterp: RenderInterpolationTracker;
  accessibility: AccessibilitySettings;
  currentRenderAlpha: number;
  climaxVictoryTriggeredThisRun: boolean;
  externalExpansionBrightLockMs: number;
  muzzleFlash: { remainingMs: number; inRedline: boolean; bright: boolean };
  worldGfx: SpyGraphics | Canvas2DSpyGraphics;
  fxGfx: SpyGraphics | Canvas2DSpyGraphics;
  create(): void;
  lookupAsherPosition(targetId: string): LookupPosResult | null;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  syncDamageNumberNonBossBodyAvoidance(renderAlpha: number): void;
  syncDamageNumberNonBossFlippedBars(renderAlpha?: number): void;
  clearDamageNumberNonBossFlippedBars(): void;
  renderWorld(renderAlpha?: number): void;
  acquireExpansionBright(poolCooldownMs: number, tick: number, ownerBit: number): boolean;
  syncVacuumLaneBrightStates(
    vacuumLanes: readonly {
      id: number;
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      halfWidthPx: number;
      remainingTicks: number;
      maxTicks: number;
      createdAtTick: number;
    }[] | undefined,
  ): number;
  updateVisualEffects(
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ): void;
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
  scene.currentRenderAlpha = 1;
  return scene;
}

function makeTestAsher(overrides: Partial<Asher> & { id: number }): Asher {
  return {
    kind: 'ash-crawler',
    name: '灰爬者',
    archetype: 'crawler',
    x: 275,
    y: 260,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 80,
    maxHp: 100,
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

function makeTestHitEvent(overrides: Partial<HitEvent> & { targetId: number }): HitEvent {
  return {
    type: 'hit',
    tick: 400,
    x: 275,
    y: 260,
    damage: 28,
    isCrit: false,
    shieldDamage: 0,
    hpDamage: 28,
    armorMitigated: 0,
    hardness: 0,
    piercedCount: 0,
    angle: -Math.PI * 0.5,
    flashMs: 80,
    ...overrides,
  };
}

function makeTestKillEvent(overrides: Partial<KillEvent> & { targetId: number }): KillEvent {
  return {
    type: 'kill',
    tick: 400,
    kind: 'ash-crawler',
    x: 275,
    y: 260,
    radius: 14,
    angle: -Math.PI * 0.5,
    overkillDamage: 4,
    isCrit: true,
    isBoss: false,
    isSplit: false,
    reward: 1,
    ...overrides,
  };
}

function makeSyntheticProjectile(id: number, overrides: Partial<Projectile> = {}): Projectile {
  return {
    id,
    weaponId: 'ashrain',
    delivery: 'rapid_stream',
    x: 259,
    y: 158,
    prevX: 259,
    prevY: 176,
    vx: 0,
    vy: -680,
    radius: 4,
    damage: 24,
    baseDamage: 24,
    isCrit: false,
    inRedline: true,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 30,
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

function boxesOverlap(
  ax0: number,
  ay0: number,
  ax1: number,
  ay1: number,
  bx0: number,
  by0: number,
  bx1: number,
  by1: number,
): boolean {
  return ax0 < bx1 && ax1 > bx0 && ay0 < by1 && ay1 > by0;
}

// ---------------------------------------------------------------------------
// Suite 1: R133-3 [P1] Part A — lookupAsherPosition Parting Alignment & O(1) Cache
// ---------------------------------------------------------------------------

describe('[R133-3 · P1 · Part A] lookupAsherPosition aligns non-Boss X & wall-clamped entityBarHalfWidthPx with Boss-warning parting in O(1)/zero-GC', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1A. shifts non-Boss lookupAsherPosition X to 275 + 57.65 = 332.65 and updates wall-clamped entityBarHalfWidthPx while leaving Boss unshifted', async () => {
    const s = await mountScene();
    try {
      const roadLeft = s.sim.world.roadLeft;
      const roadRight = s.sim.world.roadRight;
      const centerGrunt = makeTestAsher({
        id: 501,
        x: 275,
        y: 260,
        radius: 14,
        hp: 65,
        maxHp: 100,
      });
      const wallAdjacentGrunt = makeTestAsher({
        id: 502,
        x: 442,
        y: 260,
        radius: 15,
        hp: 60,
        maxHp: 100,
      });
      const activeBoss = makeTestAsher({
        id: 503,
        kind: 'tidebringer-ironspine',
        archetype: 'warden',
        isBoss: true,
        x: 270,
        y: 260,
        radius: 36,
        hp: 5000,
        maxHp: 5000,
      });

      s.sim.phase = 'combat';
      s.sim.tick = 400;
      s.sim.ashers = [centerGrunt, wallAdjacentGrunt, activeBoss];
      s.renderInterp.snap(s.sim);
      s.currentRenderAlpha = 1;

      // Baseline (parting inactive)
      configureBossPartingState(s, false, 0, 270);
      const baseCenter = s.lookupAsherPosition('501');
      expect(baseCenter).not.toBeNull();
      expect(baseCenter!.x).toBe(275);
      expect(baseCenter!.y).toBe(260);
      const baseWall = s.lookupAsherPosition('502');
      expect(baseWall).not.toBeNull();
      expect(baseWall!.x).toBe(442);
      const unpartedWallBarHalfW = baseWall!.entityBarHalfWidthPx!;
      expect(unpartedWallBarHalfW).toBe(20);

      // Active parting centered at corridorLaneX = 270, warningIntensity = 1.0
      configureBossPartingState(s, true, 1.0, 270);
      const expectedCenterDx = computePartingVisualOffsetX(
        275,
        260,
        false,
        270,
        1.0,
        roadLeft,
        roadRight,
        14,
      );
      expect(expectedCenterDx).toBeCloseTo(57.65, 2);
      const partedCenter = s.lookupAsherPosition('501');
      expect(partedCenter).not.toBeNull();
      expect(partedCenter!.x, 'center grunt parted X = 275 + 57.65 = 332.65').toBeCloseTo(
        275 + expectedCenterDx,
        5,
      );
      expect(partedCenter!.y).toBe(260);

      // Boss is never displaced by corridor parting
      const bossPos = s.lookupAsherPosition('503');
      expect(bossPos).not.toBeNull();
      expect(bossPos!.x).toBe(270);

      // Right-lane corridor parting pushes wallAdjacentGrunt (x=442) right against ROAD_RIGHT wall,
      // clamping its overhead HP bar leftward and increasing entityBarHalfWidthPx!
      configureBossPartingState(s, true, 1.0, 430);
      const expectedWallDx = computePartingVisualOffsetX(
        442,
        260,
        false,
        430,
        1.0,
        roadLeft,
        roadRight,
        15,
      );
      expect(expectedWallDx).toBeGreaterThan(25);
      const partedWallX = 442 + expectedWallDx;
      const partedWall = s.lookupAsherPosition('502');
      expect(partedWall).not.toBeNull();
      expect(partedWall!.x).toBeCloseTo(partedWallX, 5);
      const barW = Math.max(36, 15 * 2.25);
      const clampedHpX = Math.max(ROAD_LEFT + 2, Math.min(ROAD_RIGHT - barW - 2, partedWallX - barW * 0.5));
      const expectedPartedBarHalfW = Math.ceil(
        Math.max(partedWallX - (clampedHpX - 1.5), clampedHpX + barW + 1.5 - partedWallX),
      );
      expect(expectedPartedBarHalfW).toBeGreaterThan(unpartedWallBarHalfW);
      expect(
        partedWall!.entityBarHalfWidthPx,
        'wall-clamped entityBarHalfWidthPx reflects parted X',
      ).toBe(expectedPartedBarHalfW);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('1B. returns bit-identical unparted X when warningIntensity=0, Boss corridor is active, or sim is a partial mock', async () => {
    const s = await mountScene();
    try {
      const grunt = makeTestAsher({
        id: 511,
        x: 275,
        y: 260,
        radius: 14,
        hp: 65,
        maxHp: 100,
      });
      s.sim.phase = 'combat';
      s.sim.tick = 410;
      s.sim.ashers = [grunt];
      s.renderInterp.snap(s.sim);
      s.currentRenderAlpha = 1;

      const { warning, walkIn } = configureBossPartingState(s, true, 1.0, 270);
      const parted = s.lookupAsherPosition('511');
      expect(parted).not.toBeNull();
      expect(parted!.x).toBeGreaterThan(330);

      // warningIntensity = 0 -> bit-identical unparted X
      warning.warningIntensity = 0;
      expect(s.lookupAsherPosition('511')!.x).toBe(275);

      // Re-enable, then bossWarningTicksLeft > 0 -> unparted
      warning.warningIntensity = 1.0;
      expect(s.lookupAsherPosition('511')!.x).toBeGreaterThan(330);
      s.sim.tideState.bossWarningTicksLeft = 45;
      expect(s.lookupAsherPosition('511')!.x).toBe(275);
      s.sim.tideState.bossWarningTicksLeft = 0;

      // bossWarningEmitted = true -> unparted
      s.sim.tideState.bossWarningEmitted = true;
      expect(s.lookupAsherPosition('511')!.x).toBe(275);
      s.sim.tideState.bossWarningEmitted = false;

      // bossWarningName non-empty -> unparted
      s.sim.tideState.bossWarningName = '铁脊领主';
      expect(s.lookupAsherPosition('511')!.x).toBe(275);
      s.sim.tideState.bossWarningName = '';

      // walkIn.active = true -> unparted
      walkIn.active = true;
      expect(s.lookupAsherPosition('511')!.x).toBe(275);
      walkIn.active = false;

      // Entering Boss present in sim.ashers -> isBossCorridorActive() === true -> unparted
      const enteringBoss = makeTestAsher({
        id: 599,
        kind: 'tidebringer-ironspine',
        archetype: 'warden',
        isBoss: true,
        x: 270,
        y: TOP_ENGAGE_Y - 30,
        radius: 28,
        hp: 4000,
        maxHp: 4000,
      });
      s.sim.ashers = [grunt, enteringBoss];
      s.renderInterp.snap(s.sim);
      expect(s.lookupAsherPosition('511')!.x).toBe(275);

      // Remove entering Boss -> parting resumes cleanly
      s.sim.ashers = [grunt];
      s.renderInterp.snap(s.sim);
      expect(s.lookupAsherPosition('511')!.x).toBeGreaterThan(330);

      // Non-finite corridorLaneX never produces NaN
      warning.corridorLaneX = Number.NaN;
      expect(Number.isFinite(s.lookupAsherPosition('511')!.x)).toBe(true);

      // Partial mock sim omitting tideState and roadLeft/roadRight does not throw and returns exact unparted X
      const partialGrunt = makeTestAsher({ id: 512, x: 240, y: 260, radius: 14 });
      s.sim = {
        phase: 'combat',
        tick: 411,
        kills: 0,
        ashers: [partialGrunt],
        world: { defenseLineY: 820 },
      } as unknown as SimState & { phase: string; ashers: Asher[]; projectiles: Projectile[] };
      expect(() => s.lookupAsherPosition('512')).not.toThrow();
      expect(s.lookupAsherPosition('512')!.x).toBe(240);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('1C. caches isBossCorridorActive per (ashersRef, tick, activeCount) for O(1) zero-GC lookupAsherPosition and invalidates cleanly on state change', async () => {
    const s = await mountScene();
    try {
      const roadLeft = s.sim.world.roadLeft;
      const roadRight = s.sim.world.roadRight;
      const horde: Asher[] = [];
      for (let i = 0; i < 80; i += 1) {
        horde.push(
          makeTestAsher({
            id: 700 + i,
            x: 275,
            y: 260,
            radius: 14,
            hp: 60,
            maxHp: 100,
          }),
        );
      }
      const tracked = makeCountingAsherProxy(horde);
      s.sim.phase = 'combat';
      s.sim.tick = 420;
      s.sim.ashers = tracked.proxy;
      s.renderInterp.snap(s.sim);
      s.currentRenderAlpha = 1;
      const { warning } = configureBossPartingState(s, true, 1.0, 270);

      const expectedFullX =
        275 + computePartingVisualOffsetX(275, 260, false, 270, 1.0, roadLeft, roadRight, 14);

      // Cold lookup populates index + corridor cache
      const firstRef = s.lookupAsherPosition('700');
      expect(firstRef).not.toBeNull();
      expect(firstRef!.x).toBeCloseTo(expectedFullX, 5);

      // 20 subsequent lookups on same tick: zero-GC same scratch ref, strictly O(1) element reads (never 20 * 80 = 1600)
      tracked.resetReads();
      for (let i = 0; i < 20; i += 1) {
        const res = s.lookupAsherPosition(String(700 + i));
        expect(res, `lookup[${i}] reuses zero-GC scratch object`).toBe(firstRef);
        expect(res!.x).toBeCloseTo(expectedFullX, 5);
      }
      expect(
        tracked.getReads(),
        'O(1) cached corridor check: 20 lookups across 80 ashers never rescan the 80-element array',
      ).toBeLessThanOrEqual(65);

      // Changing warningIntensity or corridorLaneX on same tick immediately updates parted X
      warning.warningIntensity = 0.5;
      const expectedHalfX =
        275 + computePartingVisualOffsetX(275, 260, false, 270, 0.5, roadLeft, roadRight, 14);
      expect(s.lookupAsherPosition('700')!.x).toBeCloseTo(expectedHalfX, 5);

      warning.corridorLaneX = 290;
      const expectedShiftedLaneX =
        275 + computePartingVisualOffsetX(275, 260, false, 290, 0.5, roadLeft, roadRight, 14);
      expect(s.lookupAsherPosition('700')!.x).toBeCloseTo(expectedShiftedLaneX, 5);
      expect(expectedShiftedLaneX).toBeLessThan(275);
    } finally {
      s.events.emit('shutdown');
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 2: R133-3 [P1] Part B — consumeSimEvents Parted Own-DN Spawn & Body Clearance
// ---------------------------------------------------------------------------

describe('[R133-3 · P1 · Part B] consumeSimEvents anchors non-Boss own damage numbers to parted visual X and keeps them clear of rendered body & HP bar', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('2A. spawns parted non-Boss hit popup anchored to ~332.65 (not detached at 275) and holds clear of parted body + overhead HP bar across syncTargetPositions + update frames', async () => {
    const s = await mountScene();
    try {
      const roadLeft = s.sim.world.roadLeft;
      const roadRight = s.sim.world.roadRight;
      const target = makeTestAsher({
        id: 601,
        x: 275,
        y: 280,
        radius: 14,
        hp: 72,
        maxHp: 100,
      });
      s.sim.phase = 'combat';
      s.sim.tick = 500;
      s.sim.ashers = [target];
      s.renderInterp.snap(s.sim);
      s.currentRenderAlpha = 1;
      configureBossPartingState(s, true, 1.0, 270);

      const expectedDx = computePartingVisualOffsetX(
        275,
        280,
        false,
        270,
        1.0,
        roadLeft,
        roadRight,
        14,
      );
      const partedX = 275 + expectedDx;
      expect(partedX).toBeCloseTo(332.65, 2);

      // Hit event carries unparted sim coordinates (ev.x = 275, ev.y = 280)
      const hitEv = makeTestHitEvent({
        tick: 500,
        targetId: 601,
        x: 275,
        y: 280,
        damage: 28,
        hpDamage: 28,
        isCrit: false,
      });
      s.consumeSimEvents([hitEv]);

      // Advance past any brief handoff reveal delay so popup is actively visible
      const poolInternals = s.damageNumberPool as unknown as PoolInternals;
      const activeSlot = poolInternals.slots.find((sl) => sl.active && sl.targetId === '601');
      expect(activeSlot, 'own damage number spawned for parted target 601').toBeDefined();
      expect(
        activeSlot!.lastTargetX,
        'spawned slot.lastTargetX anchored to parted visual X (~332.65), not unparted 275',
      ).toBeCloseTo(partedX, 4);
      expect(
        Math.abs(activeSlot!.x - partedX),
        'popup X anchored near parted visual X (~332.65), not detached 58px away at 275',
      ).toBeLessThan(Math.abs(activeSlot!.x - 275));

      const lookupAtParted = s.lookupAsherPosition('601')!;
      const bodyHalfX = Math.max(target.radius + 2, lookupAtParted.entityBarHalfWidthPx ?? 0);
      const bodyTopR = target.radius + Math.max(2, lookupAtParted.entityTopClearancePx ?? 0);
      const bodyBotR = target.radius + Math.max(2, lookupAtParted.entityBottomClearancePx ?? 0);

      // Simulate 15 frames of syncTargetPositions + pool update while enemy marches downward under parting
      for (let frame = 0; frame < 15; frame += 1) {
        s.sim.tick += 1;
        target.y += 1.0;
        s.renderInterp.snap(s.sim);
        s.syncDamageNumberNonBossFlippedBars(1);
        s.syncDamageNumberNonBossBodyAvoidance(1);
        s.damageNumberPool.syncTargetPositions(s.lookupAsherPosition);
        s.damageNumberPool.update(16.67);

        const active = s.damageNumberPool.getActive();
        const item = active.find((it) => it.targetId === '601');
        if (item !== undefined) {
          const curPartedX =
            target.x +
            computePartingVisualOffsetX(
              target.x,
              target.y,
              false,
              270,
              1.0,
              roadLeft,
              roadRight,
              target.radius,
            );
          expect(
            activeSlot!.lastTargetX,
            `frame ${frame}: lastTargetX tracks parted X`,
          ).toBeCloseTo(curPartedX, 4);

          const dnLeft = item.x - item.boxWidth * 0.5;
          const dnRight = item.x + item.boxWidth * 0.5;
          const dnTop = item.y - item.boxHeight * 0.5;
          const dnBottom = item.y + item.boxHeight * 0.5;

          const entLeft = curPartedX - bodyHalfX;
          const entRight = curPartedX + bodyHalfX;
          const entTop = target.y - bodyTopR;
          const entBottom = target.y + bodyBotR;

          expect(
            boxesOverlap(dnLeft, dnTop, dnRight, dnBottom, entLeft, entTop, entRight, entBottom),
            `frame ${frame}: popup [${dnLeft.toFixed(1)}..${dnRight.toFixed(1)}, ${dnTop.toFixed(1)}..${dnBottom.toFixed(1)}] must NOT overlap parted enemy body+HP bar [${entLeft.toFixed(1)}..${entRight.toFixed(1)}, ${entTop.toFixed(1)}..${entBottom.toFixed(1)}]`,
          ).toBe(false);
        }
      }
      expect(s.damageNumberPool.getActive().length).toBeGreaterThan(0);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('2B. aligns wall-clamped entityBarHalfWidthPx, lethal hit popups, crit/armored hits under parting, and stays bit-identical when parting is inactive', async () => {
    const s = await mountScene();
    try {
      const roadLeft = s.sim.world.roadLeft;
      const roadRight = s.sim.world.roadRight;

      // Case 1: Wall-adjacent parted non-Boss receives crit hit -> parted lastTargetX & wall-clamped entityBarHalfWidthPx
      const wallTarget = makeTestAsher({
        id: 611,
        x: 442,
        y: 260,
        radius: 15,
        hp: 50,
        maxHp: 100,
      });
      s.sim.phase = 'combat';
      s.sim.tick = 520;
      s.sim.ashers = [wallTarget];
      s.renderInterp.snap(s.sim);
      s.currentRenderAlpha = 1;
      configureBossPartingState(s, true, 1.0, 430);

      const wallPartedX =
        442 + computePartingVisualOffsetX(442, 260, false, 430, 1.0, roadLeft, roadRight, 15);
      const expectedBarHalfW = s.lookupAsherPosition('611')!.entityBarHalfWidthPx!;
      expect(expectedBarHalfW).toBeGreaterThan(20);

      s.consumeSimEvents([
        makeTestHitEvent({
          tick: 520,
          targetId: 611,
          x: 442,
          y: 260,
          damage: 64,
          hpDamage: 64,
          isCrit: true,
        }),
      ]);
      const poolInternals = s.damageNumberPool as unknown as PoolInternals;
      const wallSlot = poolInternals.slots.find((sl) => sl.active && sl.targetId === '611');
      expect(wallSlot).toBeDefined();
      expect(wallSlot!.lastTargetX).toBeCloseTo(wallPartedX, 4);
      expect(wallSlot!.entityBarHalfWidthPx).toBe(expectedBarHalfW);

      // Case 2: Lethal hit (kill + hit on same tick, removed from sim.ashers) still anchors to parted X
      s.damageNumberPool.clear();
      s.sim.tick = 521;
      s.sim.ashers = [];
      configureBossPartingState(s, true, 1.0, 270);
      const lethalPartedX =
        275 + computePartingVisualOffsetX(275, 290, false, 270, 1.0, roadLeft, roadRight, 14);
      s.consumeSimEvents([
        makeTestKillEvent({
          tick: 521,
          targetId: 612,
          x: 275,
          y: 290,
          radius: 14,
          isBoss: false,
          isCrit: true,
        }),
        makeTestHitEvent({
          tick: 521,
          targetId: 612,
          x: 275,
          y: 290,
          damage: 95,
          hpDamage: 95,
          isCrit: true,
        }),
      ]);
      const lethalSlot = poolInternals.slots.find((sl) => sl.active && sl.targetId === '612');
      expect(lethalSlot).toBeDefined();
      expect(lethalSlot!.lastTargetX).toBeCloseTo(lethalPartedX, 4);

      // Case 3: Parting inactive (warningIntensity = 0) -> bit-identical unparted anchor (275)
      s.damageNumberPool.clear();
      const unpartedTarget = makeTestAsher({
        id: 613,
        x: 275,
        y: 280,
        radius: 14,
        hp: 70,
        maxHp: 100,
      });
      s.sim.tick = 522;
      s.sim.ashers = [unpartedTarget];
      s.renderInterp.snap(s.sim);
      configureBossPartingState(s, false, 0, 270);

      s.consumeSimEvents([
        makeTestHitEvent({
          tick: 522,
          targetId: 613,
          x: 275,
          y: 280,
          damage: 22,
          hpDamage: 22,
          armorMitigated: 8,
        }),
      ]);
      const unpartedSlot = poolInternals.slots.find((sl) => sl.active && sl.targetId === '613');
      expect(unpartedSlot).toBeDefined();
      expect(unpartedSlot!.lastTargetX).toBe(275);
    } finally {
      s.events.emit('shutdown');
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 3: Live 16783 Upgrade Modal Frozen-Projectile Suppression
// ---------------------------------------------------------------------------

describe('[Upgrade Modal Cleanliness] renderWorld suppresses frozen mid-flight world projectiles during sim.phase === "upgrade"', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('3A. emits ZERO projectile triangles/strokes on fxGfx when sim.phase === "upgrade" (WebGL + Canvas2D) while preserving combat & victory controls', async () => {
    const s = await mountScene();
    try {
      const rapidTracer = makeSyntheticProjectile(901, {
        delivery: 'rapid_stream',
        x: 259,
        y: 158,
        prevX: 259,
        prevY: 176,
        vx: 0,
        vy: -680,
        inRedline: true,
        isCrit: true,
      });
      const mortarShell = makeSyntheticProjectile(902, {
        weaponId: 'cinderlob',
        delivery: 'delayed_mortar',
        x: 270,
        y: 360,
        prevX: 270,
        prevY: 380,
        vx: 0,
        vy: -320,
        radius: 7,
        targetX: 270,
        targetY: 220,
        blastRadius: 68,
        mortarProgress: 0.45,
      });

      s.sim.ashers = [];
      s.sim.tick = 600;
      s.muzzleFlash.remainingMs = 0;
      s.climaxVictoryTriggeredThisRun = false;

      for (const backend of ['webgl', 'canvas2d'] as const) {
        const worldGfx = backend === 'webgl' ? new SpyGraphics() : new Canvas2DSpyGraphics();
        const fxGfx = backend === 'webgl' ? new SpyGraphics() : new Canvas2DSpyGraphics();
        s.worldGfx = worldGfx;
        s.fxGfx = fxGfx;

        // 1. Upgrade modal baseline with empty projectiles
        s.sim.phase = 'upgrade';
        s.sim.projectiles = [];
        s.renderInterp.snap(s.sim);
        s.renderWorld(1);
        const upgradeBaseWorldSigs = worldGfx.ops.map((o) => o.sig);
        const upgradeBaseFxSigs = fxGfx.ops.map((o) => o.sig);

        // 2. Upgrade modal with frozen mid-flight projectiles -> 0 extra fxGfx ops (0 leaked tracer/mortar draws!)
        s.sim.projectiles = [rapidTracer, mortarShell];
        s.renderInterp.snap(s.sim);
        s.renderWorld(1);
        expect(
          fxGfx.ops.map((o) => o.sig),
          `${backend}: phase="upgrade" must emit ZERO projectile triangles/rects/strokes on fxGfx`,
        ).toEqual(upgradeBaseFxSigs);
        expect(
          worldGfx.ops.map((o) => o.sig),
          `${backend}: phase="upgrade" keeps worldGfx unchanged`,
        ).toEqual(upgradeBaseWorldSigs);

        // 3. Positive control: sim.phase === 'combat' renders projectiles identically!
        s.sim.phase = 'combat';
        s.sim.projectiles = [];
        s.renderInterp.snap(s.sim);
        s.renderWorld(1);
        const combatBaseFxLen = fxGfx.ops.length;

        s.sim.projectiles = [rapidTracer, mortarShell];
        s.renderInterp.snap(s.sim);
        s.renderWorld(1);
        expect(
          fxGfx.ops.length,
          `${backend}: phase="combat" positive control renders projectile geometry on fxGfx`,
        ).toBeGreaterThan(combatBaseFxLen);

        // 4. Climax victory outro regression check: suppressed when climaxVictoryTriggeredThisRun=true, drawn when false
        s.sim.phase = 'victory';
        s.climaxVictoryTriggeredThisRun = true;
        s.sim.projectiles = [];
        s.renderInterp.snap(s.sim);
        s.renderWorld(1);
        const victoryBaseFxSigs = fxGfx.ops.map((o) => o.sig);

        s.sim.projectiles = [rapidTracer, mortarShell];
        s.renderInterp.snap(s.sim);
        s.renderWorld(1);
        expect(
          fxGfx.ops.map((o) => o.sig),
          `${backend}: climax victory outro still suppresses projectiles`,
        ).toEqual(victoryBaseFxSigs);

        s.climaxVictoryTriggeredThisRun = false;
        s.renderWorld(1);
        expect(
          fxGfx.ops.length,
          `${backend}: non-climax victory still renders projectiles`,
        ).toBeGreaterThan(victoryBaseFxSigs.length);
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('7. preserves externalExpansionBrightLockJustHealed across zero-decay frames, clears it on >340 clamp / 0 normalize, and keeps pre-aged syncVacuumLaneBrightStates in parity', async () => {
    const s = await mountScene();
    try {
      s.sim.phase = 'combat';
      s.sim.tick = 100;

      // (a) NaN healed by acquireExpansionBright + zero-decay frame (0ms / bad dt) still holds 340 on first decaying 16ms frame, then decays to 324 on next 16ms frame
      s.externalExpansionBrightLockMs = Number.NaN;
      expect(s.acquireExpansionBright(0, 100, 1)).toBe(false);
      expect(s.externalExpansionBrightLockMs).toBe(340);

      s.updateVisualEffects(0, 0, 0, 0, 0);
      expect(s.externalExpansionBrightLockMs, 'zero-decay frame preserves 340').toBe(340);
      s.updateVisualEffects(16, 16, 0, 16, 0);
      expect(s.externalExpansionBrightLockMs, 'strictStrobeDtMs=0 frame does not burn justHealed').toBe(340);
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.externalExpansionBrightLockMs, 'first real decaying 16ms frame holds 340 (core-r76:1112)').toBe(340);
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.externalExpansionBrightLockMs, 'second real decaying 16ms frame decays 340 -> 324').toBeCloseTo(324, 5);

      // (b) NaN heal followed by over-cap 9999 clamp in acquireExpansionBright clears justHealed so updateVisualEffects(100) decays to 240
      s.externalExpansionBrightLockMs = Number.NaN;
      expect(s.acquireExpansionBright(0, 101, 1)).toBe(false);
      s.externalExpansionBrightLockMs = 9999;
      expect(s.acquireExpansionBright(0, 102, 1)).toBe(false);
      expect(s.externalExpansionBrightLockMs).toBe(340);
      s.updateVisualEffects(100, 100, 0, 100, 100);
      expect(s.externalExpansionBrightLockMs, 'over-cap clamp clears justHealed -> decays to 240').toBeCloseTo(240, 5);

      // (c) Pre-aged syncVacuumLaneBrightStates NaN heal matches exact same hold/decay & 9999-clear contract
      s.externalExpansionBrightLockMs = Number.NaN;
      s.sim.tick = 150;
      s.syncVacuumLaneBrightStates([
        {
          id: 9901,
          x0: TURRET_X,
          y0: 200,
          x1: TURRET_X,
          y1: 600,
          halfWidthPx: 40,
          remainingTicks: 30,
          maxTicks: 60,
          createdAtTick: 120,
        },
      ]);
      expect(s.externalExpansionBrightLockMs, 'pre-aged vacuum lane heals NaN -> 340').toBe(340);
      s.updateVisualEffects(0, 0, 0, 0, 0);
      expect(s.externalExpansionBrightLockMs).toBe(340);
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.externalExpansionBrightLockMs, 'pre-aged vacuum lane holds 340 on first decaying frame').toBe(340);
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.externalExpansionBrightLockMs, 'pre-aged vacuum lane decays to 324 on second frame').toBeCloseTo(324, 5);

      // Over-cap 9999 via pre-aged vacuum lane clears justHealed -> decays to 240
      s.externalExpansionBrightLockMs = Number.NaN;
      s.acquireExpansionBright(0, 151, 1);
      s.externalExpansionBrightLockMs = 9999;
      s.syncVacuumLaneBrightStates([
        {
          id: 9902,
          x0: TURRET_X,
          y0: 200,
          x1: TURRET_X,
          y1: 600,
          halfWidthPx: 40,
          remainingTicks: 30,
          maxTicks: 60,
          createdAtTick: 120,
        },
      ]);
      s.updateVisualEffects(100, 100, 0, 100, 100);
      expect(s.externalExpansionBrightLockMs, 'pre-aged vacuum lane over-cap clamp clears justHealed -> 240').toBeCloseTo(240, 5);
    } finally {
      s.events.emit('shutdown');
    }
  });
});
