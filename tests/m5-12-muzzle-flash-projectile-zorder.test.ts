import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  OVERHEAT_RECOVERY_CYAN_FLASH_HEX,
  OVERHEAT_RECOVERY_CORE_FLASH_HEX,
  type AccessibilitySettings,
  type OverheatRecoveryFxController,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  createSimState,
  stepSim,
  turretDefToSimSpec,
  type Projectile,
  type SimState,
} from '../src/sim/index.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

const DARK_BACKING_HEX = 0x0d1015;
const CHASSIS_DARK_HEX = 0x11151d;
const MORTAR_SHADOW_ALPHA = 0.42;
const TURRET_DARK_HEXES = new Set<number>([DARK_BACKING_HEX, CHASSIS_DARK_HEX]);

interface RecordedOp {
  readonly order: number;
  readonly kind: 'tri' | 'rect' | 'fillPath' | 'strokePath';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly signature: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

const { MockSceneBase, StrictWebGLSpy, StrictCanvas2DSpy } = vi.hoisted(() => {
  class MockEventEmitter {
    private readonly listeners = new Map<string, Array<{ fn: ListenerFn; once: boolean }>>();

    public on(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: false });
      this.listeners.set(event, list);
      return this;
    }

    public once(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: true });
      this.listeners.set(event, list);
      return this;
    }

    public off(event: string, fn?: ListenerFn): this {
      if (fn === undefined) {
        this.listeners.delete(event);
        return this;
      }
      const list = this.listeners.get(event);
      if (list !== undefined) {
        const next = list.filter((entry) => entry.fn !== fn);
        if (next.length === 0) this.listeners.delete(event);
        else this.listeners.set(event, next);
      }
      return this;
    }

    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) return;
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) this.listeners.delete(event);
      else this.listeners.set(event, remaining);
      for (let i = 0; i < snapshot.length; i += 1) {
        snapshot[i]!.fn(...args);
      }
    }
  }

  class MockTextureManager {
    public readonly keys = new Map<string, { width: number; height: number }>();

    public exists(key: string): boolean {
      return this.keys.has(key);
    }

    public remove(key: string): void {
      this.keys.delete(key);
    }
  }

  class StrictCanvas2DSpy {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public readonly ops: RecordedOp[] = [];
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public nanCount = 0;
    public outOfRangeAlphaCount = 0;
    protected orderCounter = 0;
    protected fillColor = 0xffffff;
    protected fillAlpha = 1;
    protected lineWidth = 1;
    protected lineColor = 0xffffff;
    protected lineAlpha = 1;
    private pathPts: Array<readonly [number, number]> = [];
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    protected checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) {
          this.nanCount += 1;
        }
      }
    }

    protected checkColorAlpha(color: number, alpha: number): void {
      this.checkFinite(color, alpha);
      if (!Number.isFinite(alpha) || alpha < -1e-6 || alpha > 1 + 1e-6) {
        this.outOfRangeAlphaCount += 1;
      }
    }

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }

    public setScrollFactor(x: number, y?: number): this {
      this.scrollFactorX = x;
      this.scrollFactorY = y ?? x;
      return this;
    }

    public clear(): this {
      this.ops.length = 0;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
      this.orderCounter = 0;
      this.pathPts = [];
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkColorAlpha(color, alpha);
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width);
      this.checkColorAlpha(color, alpha);
      this.lineWidth = width;
      this.lineColor = color;
      this.lineAlpha = alpha;
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      const minX = Math.min(x, x + w);
      const maxX = Math.max(x, x + w);
      const minY = Math.min(y, y + h);
      const maxY = Math.max(y, y + h);
      this.ops.push({
        order: this.orderCounter++,
        kind: 'rect',
        color: this.fillColor,
        alpha: this.fillAlpha,
        lineWidth: 0,
        signature: `R|${this.fillColor}|${this.fillAlpha.toFixed(5)}|${x.toFixed(3)},${y.toFixed(3)},${w.toFixed(3)},${h.toFixed(3)}`,
        minX,
        maxX,
        minY,
        maxY,
      });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }

    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }

    public arc(x: number, y: number, r: number, s: number, e: number): this {
      this.checkFinite(x, y, r, s, e);
      return this;
    }

    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public beginPath(): this {
      this.pathPts = [];
      return this;
    }

    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPts.push([x, y]);
      return this;
    }

    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPts.push([x, y]);
      return this;
    }

    public closePath(): this {
      return this;
    }

    public fillPath(): this {
      this.fillPathCalls += 1;
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      const parts: string[] = [];
      for (let i = 0; i < this.pathPts.length; i += 1) {
        const [px, py] = this.pathPts[i]!;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        parts.push(`${px.toFixed(3)},${py.toFixed(3)}`);
      }
      this.ops.push({
        order: this.orderCounter++,
        kind: 'fillPath',
        color: this.fillColor,
        alpha: this.fillAlpha,
        lineWidth: 0,
        signature: `FP|${this.fillColor}|${this.fillAlpha.toFixed(5)}|${parts.join(';')}`,
        minX: Number.isFinite(minX) ? minX : 0,
        maxX: Number.isFinite(maxX) ? maxX : 0,
        minY: Number.isFinite(minY) ? minY : 0,
        maxY: Number.isFinite(maxY) ? maxY : 0,
      });
      this.pathPts = [];
      return this;
    }

    public strokePath(): this {
      this.strokePathCalls += 1;
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      const parts: string[] = [];
      for (let i = 0; i < this.pathPts.length; i += 1) {
        const [px, py] = this.pathPts[i]!;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        parts.push(`${px.toFixed(3)},${py.toFixed(3)}`);
      }
      this.ops.push({
        order: this.orderCounter++,
        kind: 'strokePath',
        color: this.lineColor,
        alpha: this.lineAlpha,
        lineWidth: this.lineWidth,
        signature: `SP|${this.lineColor}|${this.lineAlpha.toFixed(5)}|${this.lineWidth.toFixed(2)}|${parts.join(';')}`,
        minX: Number.isFinite(minX) ? minX : 0,
        maxX: Number.isFinite(maxX) ? maxX : 0,
        minY: Number.isFinite(minY) ? minY : 0,
        maxY: Number.isFinite(maxY) ? maxY : 0,
      });
      this.pathPts = [];
      return this;
    }

    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }

    public setScale(_x: number, _y?: number): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class StrictWebGLSpy extends StrictCanvas2DSpy {
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.ops.push({
        order: this.orderCounter++,
        kind: 'tri',
        color: this.fillColor,
        alpha: this.fillAlpha,
        lineWidth: 0,
        signature: `T|${this.fillColor}|${this.fillAlpha.toFixed(5)}|${x0.toFixed(3)},${y0.toFixed(3)},${x1.toFixed(3)},${y1.toFixed(3)},${x2.toFixed(3)},${y2.toFixed(3)}`,
        minX: Math.min(x0, x1, x2),
        maxX: Math.max(x0, x1, x2),
        minY: Math.min(y0, y1, y2),
        maxY: Math.max(y0, y1, y2),
      });
      return this;
    }
  }

  class MockImage {
    public destroyed = false;
    public constructor(_x: number, _y: number, _key: string) {}
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public destroyed = false;
    public style: {
      color: string;
      fontSize: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      setStyle: (next: Record<string, unknown>) => MockText;
    };
    public frame: { source: { resolution: number } };
    public readonly context = {
      measureText: (s: string): { width: number } => ({ width: s.length * 10 }),
    };

    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      const res = typeof style.resolution === 'number' ? style.resolution : 1;
      this.frame = { source: { resolution: res } };
      this.style = {
        color: typeof style.color === 'string' ? style.color : '#ffffff',
        fontSize: typeof style.fontSize === 'string' ? style.fontSize : '16px',
        stroke: typeof style.stroke === 'string' ? style.stroke : '#000000',
        strokeThickness: typeof style.strokeThickness === 'number' ? style.strokeThickness : 0,
        resolution: res,
        setStyle: (next) => this.setStyle(next),
      };
    }

    public setResolution(res: number): this {
      this.style.resolution = res;
      return this;
    }
    public getTextMetrics(): { ascent: number; descent: number; fontSize: number } {
      return { ascent: 16, descent: 4, fontSize: 20 };
    }
    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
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
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setText(next: string): this {
      this.text = next;
      return this;
    }
    public setColor(color: string): this {
      this.style.color = color;
      return this;
    }
    public setFontSize(size: number | string): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setStroke(color: string, thickness: number): this {
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }
    public setStyle(style: Record<string, unknown>): this {
      if (typeof style.color === 'string') this.style.color = style.color;
      if (typeof style.fontSize === 'string') this.style.fontSize = style.fontSize;
      if (typeof style.stroke === 'string') this.style.stroke = style.stroke;
      if (typeof style.strokeThickness === 'number') {
        this.style.strokeThickness = style.strokeThickness;
      }
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockDomTarget {
    private readonly handlers = new Map<string, Set<ListenerFn>>();
    public addEventListener(type: string, fn: ListenerFn): void {
      let set = this.handlers.get(type);
      if (set === undefined) {
        set = new Set<ListenerFn>();
        this.handlers.set(type, set);
      }
      set.add(fn);
    }
    public removeEventListener(type: string, fn: ListenerFn): void {
      const set = this.handlers.get(type);
      if (set !== undefined) set.delete(fn);
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly scale = Object.assign(new MockEventEmitter(), {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
    });
    public readonly textures = new MockTextureManager();
    public readonly canvasTarget = new MockDomTarget();
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        rotation: 0,
        setBackgroundColor: (): void => {},
        setViewport: (): void => {},
        setOrigin: (): void => {},
        setZoom: (): void => {},
        setScroll: (x: number, y: number): void => {
          this.cameras.main.scrollX = x;
          this.cameras.main.scrollY = y;
        },
      },
    };
    public readonly add = {
      graphics: (): StrictWebGLSpy => new StrictWebGLSpy(this.textures),
      image: (x: number, y: number, key: string): MockImage => new MockImage(x, y, key),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
        new MockText(x, y, text, style),
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      mouse: { disableContextMenu: (): void => {} },
      keyboard: {
        addKey: (): MockKey => new MockKey(),
        resetKeys: (): void => {},
      },
    });
    public readonly game = { canvas: this.canvasTarget };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase, StrictWebGLSpy, StrictCanvas2DSpy };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          Q: 81,
          E: 69,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          H: 72,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
        },
      },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type WebGLSpyInst = InstanceType<typeof StrictWebGLSpy>;
type Canvas2DSpyInst = InstanceType<typeof StrictCanvas2DSpy>;

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  bright: boolean;
  highPriority?: boolean;
  spawnSeq: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  pointerDownLeft: boolean;
  aimX: number;
  aimY: number;
  breachFlashMs: number;
  redlineEnterFlashMs: number;
  overheatMisfireTwitchMs: number;
  climaxVictoryTriggeredThisRun: boolean;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  aegisDischargeFlashMs: number;
  aegisDischargeFlashBright: boolean;
  impactRings: ImpactRingSlot[];
  overheatRecoveryFx: OverheatRecoveryFxController;
  overheatUnlockBrightCooldownMs: number;
  cryoInversionHaloRatio: number;
  cryoInversionHaloStepped: boolean;
  worldGfx: WebGLSpyInst | Canvas2DSpyInst;
  fxGfx: WebGLSpyInst | Canvas2DSpyInst;
  textures: ConstructorParameters<typeof StrictCanvas2DSpy>[0];
  renderInterp: {
    captureBeforeTick: (state: SimState) => void;
    snap: (state: SimState) => void;
  };
  renderWorld: (renderAlpha?: number) => void;
  spawnBlastBand: (
    leftX: number,
    rightX: number,
    startY: number,
    endY: number,
    lifeMs: number,
    bright?: boolean,
  ) => void;
  resetExpansionFxPools: () => void;
  resetTransientWorldFxPools: () => void;
}

const CANONICAL_TURRETS: ReadonlyArray<{
  readonly turretId: TurretId;
  readonly expectedDelivery: string;
}> = [
  { turretId: 'cinderlob', expectedDelivery: 'delayed_mortar' },
  { turretId: 'tidereel', expectedDelivery: 'returning_blade' },
  { turretId: 'mawbore', expectedDelivery: 'breach_scatter' },
  { turretId: 'ridgebreaker', expectedDelivery: 'pierce_slug' },
  { turretId: 'ashlance', expectedDelivery: 'escalating_lance' },
  { turretId: 'ashrain', expectedDelivery: 'rapid_stream' },
];

const activeScenes: AshtideScene[] = [];

function mountCleanScene(turretId: TurretId = 'ashrain', seed = 5120): {
  scene: AshtideScene;
  s: SceneInternals;
} {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  const spec = turretDefToSimSpec(TURRET_BY_ID[turretId]!);
  const sim = createSimState(seed, { turretSpec: spec });
  sim.phase = 'combat';
  sim.tick = 400;
  sim.ashers = [];
  sim.projectiles = [];
  sim.deployables = [];
  sim.burnZones = [];
  sim.cinderlets = [];
  sim.vacuumLanes = [];
  sim.painShackles = [];
  sim.turret.x = TURRET_X;
  sim.turret.y = TURRET_Y;
  sim.turret.aimAngle = -Math.PI * 0.5;
  sim.turret.overheated = false;
  sim.turret.heat = 0;
  sim.turret.inRedlineZone = false;
  sim.turret.throttleTier = 1;
  sim.turret.fireCooldown = 0;
  s.sim = sim;
  s.armoryOpen = false;
  s.pointerDownLeft = false;
  s.aimX = TURRET_X;
  s.aimY = 460;
  s.visualTimeMs = 240;
  s.breachFlashMs = 0;
  s.redlineEnterFlashMs = 9999;
  s.overheatMisfireTwitchMs = 0;
  s.climaxVictoryTriggeredThisRun = false;
  s.muzzleFlash.remainingMs = 0;
  s.aegisDischargeFlashMs = 0;
  s.aegisDischargeFlashBright = false;
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    shakeEnabled: false,
    shakeIntensity: 0,
    reducedMotion: false,
  };
  s.overheatRecoveryFx.clear();
  s.resetExpansionFxPools();
  s.resetTransientWorldFxPools();
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeCanvas2D(s: SceneInternals): Canvas2DSpyInst {
  const g = new StrictCanvas2DSpy(s.textures);
  expect(typeof (g as unknown as { fillTriangle?: unknown }).fillTriangle).toBe('undefined');
  return g;
}

function makeWebGL(s: SceneInternals): WebGLSpyInst {
  return new StrictWebGLSpy(s.textures);
}

function isProjectileDarkBackingOp(op: RecordedOp): boolean {
  if (op.color === DARK_BACKING_HEX) return true;
  if (op.color === CHASSIS_DARK_HEX && Math.abs(op.alpha - MORTAR_SHADOW_ALPHA) < 1e-5) {
    return true;
  }
  return false;
}

function countDarkAfterBright(
  ops: readonly RecordedOp[],
  isDark: (op: RecordedOp) => boolean,
): number {
  let seenBright = false;
  let count = 0;
  for (let i = 0; i < ops.length; i += 1) {
    if (isDark(ops[i]!)) {
      if (seenBright) count += 1;
    } else {
      seenBright = true;
    }
  }
  return count;
}

function stripBaseTail(all: readonly RecordedOp[], base: readonly RecordedOp[]): readonly RecordedOp[] {
  expect(all.length).toBeGreaterThanOrEqual(base.length);
  const split = all.length - base.length;
  const tail = all.slice(split);
  expect(tail.map((o) => o.signature)).toEqual(base.map((o) => o.signature));
  return all.slice(0, split);
}

function findLastContiguousMatchStart(
  haystack: readonly RecordedOp[],
  needle: readonly RecordedOp[],
): number {
  if (needle.length === 0 || needle.length > haystack.length) return -1;
  for (let start = 0; start <= haystack.length - needle.length; start += 1) {
    let ok = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[start + j]!.signature !== needle[j]!.signature) {
        ok = false;
        break;
      }
    }
    if (ok) return start;
  }
  return -1;
}

function makeSyntheticProjectile(
  id: number,
  overrides: Partial<Projectile> & Pick<Projectile, 'x' | 'y'>,
): Projectile {
  return {
    id,
    weaponId: 'ashrain',
    delivery: 'rapid_stream',
    prevX: overrides.prevX ?? overrides.x,
    prevY: overrides.prevY ?? overrides.y,
    vx: 0,
    vy: -820,
    radius: 5,
    damage: 25,
    baseDamage: 25,
    isCrit: false,
    inRedline: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 40,
    ...overrides,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

describe('[M5-12] drawTurret / drawTurretMuzzleFlash strictly before projectiles on fxGfx (WebGL + Canvas2D)', () => {
  it('1. All 6 canonical turrets (normal/redline, bright/throttled, Flash 0%/100%, renderAlpha 0/0.5/1, WebGL + Canvas2D): ALL muzzleFlash ops emit strictly BEFORE ALL tick-0 projectile backings & cores', () => {
    for (const { turretId, expectedDelivery } of CANONICAL_TURRETS) {
      const { s } = mountCleanScene(turretId, 5120 + turretId.length);
      expect(s.sim.turret.spec.delivery).toBe(expectedDelivery);

      // Fire an authentic tick-0 volley from stepSim with renderInterp.captureBeforeTick(sim)
      s.sim.projectiles = [];
      s.sim.ashers = [];
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.recoil = 0;
      s.renderInterp.captureBeforeTick(s.sim);
      const fireEvents = stepSim(s.sim, { aimX: TURRET_X, aimY: 460, holdFire: true });
      const liveProjectiles = s.sim.projectiles.slice();
      expect(liveProjectiles.length, `${turretId}: stepSim fires >= 1 real projectile`).toBeGreaterThanOrEqual(1);
      expect(liveProjectiles[0]!.delivery, `${turretId}: live delivery matches`).toBe(expectedDelivery);
      const fireEv = fireEvents.find((ev) => ev.type === 'fire');
      expect(fireEv, `${turretId}: stepSim emits fire event`).toBeDefined();
      s.sim.ashers = [];

      const muzzleX = fireEv && fireEv.type === 'fire' ? fireEv.muzzleX : TURRET_X;
      const muzzleY = fireEv && fireEv.type === 'fire' ? fireEv.muzzleY : TURRET_Y - TURRET_MUZZLE_LENGTH;
      const muzzleAngle = fireEv && fireEv.type === 'fire' ? fireEv.angle : -Math.PI * 0.5;

      const cases: ReadonlyArray<{
        readonly label: string;
        readonly inRedline: boolean;
        readonly bright: boolean;
        readonly flashEnabled: boolean;
        readonly flashIntensity: number;
        readonly renderAlpha: number;
      }> = [
        { label: 'normal/bright/flash100/a0', inRedline: false, bright: true, flashEnabled: true, flashIntensity: 1.0, renderAlpha: 0 },
        { label: 'redline/bright/flash100/a0.5', inRedline: true, bright: true, flashEnabled: true, flashIntensity: 1.0, renderAlpha: 0.5 },
        { label: 'normal/bright/flash0/a1', inRedline: false, bright: true, flashEnabled: false, flashIntensity: 0, renderAlpha: 1.0 },
        { label: 'redline/throttled/flash100/a0', inRedline: true, bright: false, flashEnabled: true, flashIntensity: 1.0, renderAlpha: 0 },
      ];

      for (const tc of cases) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tc.flashEnabled,
          flashIntensity: tc.flashIntensity,
          shakeEnabled: false,
          shakeIntensity: 0,
          reducedMotion: false,
        };
        // Keep turret heat at 0 so drawTurret only emits muzzleFlash on fxGfx for exact 1:1 isolation
        s.sim.turret.heat = 0;
        s.sim.turret.inRedlineZone = false;
        s.sim.turret.overheated = false;
        s.redlineEnterFlashMs = 9999;
        s.aegisDischargeFlashMs = 0;
        for (const p of liveProjectiles) {
          p.inRedline = tc.inRedline;
        }

        for (const backend of ['webgl', 'canvas2d'] as const) {
          const worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
          const fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
          s.worldGfx = worldGfx;
          s.fxGfx = fxGfx;
          const tag = `${turretId} [${tc.label}] (${backend})`;

          // Frame 0: Baseline (neither muzzleFlash nor projectiles -> trailing reticle only)
          s.muzzleFlash.remainingMs = 0;
          s.sim.projectiles = [];
          s.renderWorld(tc.renderAlpha);
          const baseOps = fxGfx.ops.slice();

          // Frame 1: Muzzle flash ONLY
          s.muzzleFlash = {
            x: muzzleX,
            y: muzzleY,
            angle: muzzleAngle,
            remainingMs: 52,
            totalMs: 52,
            inRedline: tc.inRedline,
            bright: tc.bright,
          };
          s.sim.projectiles = [];
          s.renderWorld(tc.renderAlpha);
          expect(fxGfx.nanCount, `${tag} muzzle-only 0 NaN`).toBe(0);
          expect(fxGfx.outOfRangeAlphaCount, `${tag} muzzle-only alpha in [0,1]`).toBe(0);
          if (backend === 'webgl') {
            expect(fxGfx.strokePathCalls, `${tag} muzzle-only WebGL 0 strokePath`).toBe(0);
            expect(fxGfx.fillPathCalls, `${tag} muzzle-only WebGL 0 fillPath`).toBe(0);
          }
          const soloMuzzleOps = stripBaseTail(fxGfx.ops, baseOps);
          expect(soloMuzzleOps.length, `${tag}: muzzleFlash emitted non-zero ops`).toBeGreaterThan(0);
          expect(
            soloMuzzleOps.filter((o) => o.kind === 'strokePath').length,
            `${tag}: muzzleFlash emits 0 strokePath`,
          ).toBe(0);

          // Frame 2: Projectiles ONLY
          s.muzzleFlash.remainingMs = 0;
          s.sim.projectiles = liveProjectiles;
          s.renderWorld(tc.renderAlpha);
          expect(fxGfx.nanCount, `${tag} proj-only 0 NaN`).toBe(0);
          if (backend === 'webgl') {
            expect(fxGfx.strokePathCalls, `${tag} proj-only WebGL 0 strokePath`).toBe(0);
          }
          const soloProjOps = stripBaseTail(fxGfx.ops, baseOps);
          expect(soloProjOps.length, `${tag}: projectiles emitted non-zero ops`).toBeGreaterThan(0);

          // Frame 3: COMBINED live tick-0 frame (muzzleFlash + projectiles simultaneously active)
          s.muzzleFlash = {
            x: muzzleX,
            y: muzzleY,
            angle: muzzleAngle,
            remainingMs: 52,
            totalMs: 52,
            inRedline: tc.inRedline,
            bright: tc.bright,
          };
          s.sim.projectiles = liveProjectiles;
          s.renderWorld(tc.renderAlpha);
          expect(fxGfx.nanCount, `${tag} combined 0 NaN`).toBe(0);
          expect(fxGfx.outOfRangeAlphaCount, `${tag} combined alpha in [0,1]`).toBe(0);
          if (backend === 'webgl') {
            expect(fxGfx.strokePathCalls, `${tag} combined WebGL 0 strokePath`).toBe(0);
            expect(fxGfx.fillPathCalls, `${tag} combined WebGL 0 fillPath`).toBe(0);
          }

          const combinedPrefix = stripBaseTail(fxGfx.ops, baseOps);
          expect(
            combinedPrefix.length,
            `${tag}: combined fxGfx op count equals muzzle + projectiles`,
          ).toBe(soloMuzzleOps.length + soloProjOps.length);

          // Locate exact contiguous spans of muzzleFlash and projectiles inside combinedPrefix
          const muzzleStart = findLastContiguousMatchStart(combinedPrefix, soloMuzzleOps);
          const projStart = findLastContiguousMatchStart(combinedPrefix, soloProjOps);
          expect(muzzleStart, `${tag}: exact muzzleFlash span found in combined frame`).toBeGreaterThanOrEqual(0);
          expect(projStart, `${tag}: exact projectile span found in combined frame`).toBeGreaterThanOrEqual(0);

          const muzzleOps = combinedPrefix.slice(muzzleStart, muzzleStart + soloMuzzleOps.length);
          const projOps = combinedPrefix.slice(projStart, projStart + soloProjOps.length);
          const maxMuzzleOrder = Math.max(...muzzleOps.map((o) => o.order));
          const minProjOrder = Math.min(...projOps.map((o) => o.order));

          // CORE M5-12 INVARIANT: ALL muzzleFlash primitives MUST emit strictly BEFORE ALL projectile primitives!
          expect(
            maxMuzzleOrder,
            `${tag}: max(muzzleFlash.order)=${maxMuzzleOrder} MUST be < min(projectile.order)=${minProjOrder}`,
          ).toBeLessThan(minProjOrder);
          expect(muzzleStart, `${tag}: muzzleFlash starts at index 0`).toBe(0);
          expect(projStart, `${tag}: projectiles begin immediately after muzzleFlash`).toBe(soloMuzzleOps.length);

          // Internal 2-Pass checks:
          if (tc.bright) {
            const muzzleDark = muzzleOps.filter((o) => o.color === DARK_BACKING_HEX);
            const muzzleBright = muzzleOps.filter((o) => o.color !== DARK_BACKING_HEX);
            expect(muzzleDark.length, `${tag}: bright muzzleFlash has dark backing`).toBeGreaterThan(0);
            expect(muzzleBright.length, `${tag}: bright muzzleFlash has bright plume`).toBeGreaterThan(0);
            expect(
              countDarkAfterBright(muzzleOps, (o) => o.color === DARK_BACKING_HEX),
              `${tag}: bright muzzleFlash darkAfterBright === 0`,
            ).toBe(0);
          } else {
            expect(
              muzzleOps.some((o) => o.color === DARK_BACKING_HEX),
              `${tag}: throttled !bright muzzleFlash stays unbacked`,
            ).toBe(false);
          }

          const projDark = projOps.filter(isProjectileDarkBackingOp);
          const projBright = projOps.filter((o) => !isProjectileDarkBackingOp(o));
          expect(projDark.length, `${tag}: projectile emits Pass-1 dark backing`).toBeGreaterThan(0);
          expect(projBright.length, `${tag}: projectile emits Pass-2/3 bright core`).toBeGreaterThan(0);
          expect(
            Math.max(...projDark.map((o) => o.order)),
            `${tag}: max(projBk.order) < min(projFg.order)`,
          ).toBeLessThan(Math.min(...projBright.map((o) => o.order)));
          expect(
            countDarkAfterBright(projOps, isProjectileDarkBackingOp),
            `${tag}: projectile pool darkAfterBright === 0`,
          ).toBe(0);
        }
      }
    }
  });

  it('2. Concurrent turret status rings + muzzleFlash + #49 aegisDischarge + ALL-6 interleaved projectiles preserve BOTH drawTurret Plan-A 2-Pass (Combo C) AND projectile pool 2-Pass simultaneously (WebGL + Canvas2D)', () => {
    const { s } = mountCleanScene('ashrain', 5122);
    const interleavedAll6: Projectile[] = [
      makeSyntheticProjectile(1, { weaponId: 'ashrain', delivery: 'rapid_stream', x: 266, y: 520, vx: 0, vy: -820, inRedline: true, isCrit: true }),
      makeSyntheticProjectile(2, {
        weaponId: 'cinderlob',
        delivery: 'delayed_mortar',
        x: 270,
        y: 516,
        vx: 10,
        vy: -340,
        radius: 7,
        targetX: 270,
        targetY: 340,
        blastRadius: 68,
        mortarProgress: 0.42,
      }),
      makeSyntheticProjectile(3, { weaponId: 'ridgebreaker', delivery: 'pierce_slug', x: 268, y: 510, vx: -20, vy: -940, radius: 6, inRedline: true }),
      makeSyntheticProjectile(4, { weaponId: 'mawbore', delivery: 'breach_scatter', x: 272, y: 514, vx: 60, vy: -700, radius: 6 }),
      makeSyntheticProjectile(5, { weaponId: 'ashlance', delivery: 'escalating_lance', x: 269, y: 512, vx: 0, vy: -920, radius: 6, piercedCount: 3, inRedline: true }),
      makeSyntheticProjectile(6, { weaponId: 'tidereel', delivery: 'returning_blade', x: 271, y: 515, vx: 0, vy: -320, radius: 13, bladePhase: 'outbound' }),
    ];

    for (const inRedline of [false, true] as const) {
      const muzzleCoreColor = inRedline ? 0xfde047 : 0xffffff;
      for (const backend of ['webgl', 'canvas2d'] as const) {
        const worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        const fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        s.worldGfx = worldGfx;
        s.fxGfx = fxGfx;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 1.0,
          shakeEnabled: false,
          shakeIntensity: 0,
          reducedMotion: false,
        };
        const tag = `concurrent-comboC rl=${inRedline} (${backend})`;

        // Baseline: cool turret, no muzzleFlash, no #49, no projectiles -> reticle only
        s.sim.turret.heat = 0;
        s.sim.turret.inRedlineZone = false;
        s.sim.turret.throttleTier = 0;
        s.redlineEnterFlashMs = 9999;
        s.muzzleFlash.remainingMs = 0;
        s.aegisDischargeFlashMs = 0;
        s.sim.projectiles = [];
        s.renderWorld(1);
        const baseOps = fxGfx.ops.slice();

        // Projectiles-only baseline
        s.sim.projectiles = interleavedAll6;
        s.renderWorld(1);
        const soloProjOps = stripBaseTail(fxGfx.ops, baseOps);
        expect(soloProjOps.length, `${tag}: all-6 projectiles emit ops`).toBeGreaterThan(20);

        // Full concurrent frame: danger >=90% + overdrive T3 + redlineEnter + barrelGlow + muzzleFlash + #49 + all-6 projectiles!
        s.sim.turret.overheated = false;
        s.sim.turret.inRedlineZone = false;
        s.sim.turret.throttleTier = 3;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.95;
        s.redlineEnterFlashMs = 80;
        s.muzzleFlash = {
          x: TURRET_X,
          y: TURRET_Y - TURRET_MUZZLE_LENGTH,
          angle: -Math.PI * 0.5,
          remainingMs: 52,
          totalMs: 52,
          inRedline,
          bright: true,
        };
        s.aegisDischargeFlashMs = 220;
        s.aegisDischargeFlashBright = true;

        // Turret-only reference (drawTurret FX + hot combat reticle at aimY=460)
        s.sim.projectiles = [];
        s.renderWorld(1);
        const turretOnlyFull = fxGfx.ops.slice();
        const hotReticleOps = turretOnlyFull.filter((o) => o.maxY < 600);
        const soloTurretFxOps = stripBaseTail(turretOnlyFull, hotReticleOps);
        expect(hotReticleOps.length, `${tag}: trailing hot combat reticle emitted`).toBeGreaterThan(0);
        expect(
          soloTurretFxOps.length,
          `${tag}: drawTurret emits full FX stack`,
        ).toBeGreaterThanOrEqual(backend === 'webgl' ? 200 : 12);

        // Combined frame (turret FX + all-6 projectiles + trailing hot reticle)
        s.sim.projectiles = interleavedAll6;
        s.renderWorld(1);
        expect(fxGfx.nanCount + worldGfx.nanCount, `${tag}: 0 NaN`).toBe(0);
        if (backend === 'webgl') {
          expect(fxGfx.strokePathCalls + worldGfx.strokePathCalls, `${tag}: WebGL 0 strokePath`).toBe(0);
        }
        const combinedPrefix = stripBaseTail(fxGfx.ops, hotReticleOps);
        expect(combinedPrefix.length, `${tag}: combined count = turretFx + proj`).toBe(
          soloTurretFxOps.length + soloProjOps.length,
        );

        const turretStart = findLastContiguousMatchStart(combinedPrefix, soloTurretFxOps);
        const projStart = findLastContiguousMatchStart(combinedPrefix, soloProjOps);
        expect(turretStart, `${tag}: exact drawTurret FX span found`).toBeGreaterThanOrEqual(0);
        expect(projStart, `${tag}: exact projectile span found`).toBeGreaterThanOrEqual(0);
        const turretFxOps = combinedPrefix.slice(turretStart, turretStart + soloTurretFxOps.length);
        const projOps = combinedPrefix.slice(projStart, projStart + soloProjOps.length);
        expect(
          Math.max(...turretFxOps.map((o) => o.order)),
          `${tag}: max(drawTurretFx.order) MUST be < min(projectile.order)`,
        ).toBeLessThan(Math.min(...projOps.map((o) => o.order)));
        expect(turretStart, `${tag}: drawTurret FX begins at index 0`).toBe(0);
        expect(projStart, `${tag}: projectiles begin strictly after drawTurret FX`).toBe(soloTurretFxOps.length);

        // Inside drawTurret FX: Combo C Plan-A 2-Pass contract!
        const muzzleCoreOps = turretFxOps.filter(
          (o) => o.color === muzzleCoreColor && (o.minY + o.maxY) * 0.5 < TURRET_Y - 25,
        );
        expect(muzzleCoreOps.length, `${tag}: muzzleFlash core emitted`).toBeGreaterThan(0);
        const lastMuzzleCoreOrder = Math.max(...muzzleCoreOps.map((o) => o.order));

        const aegisBackAfterMuzzle = turretFxOps.filter(
          (o) =>
            o.color === DARK_BACKING_HEX &&
            Math.abs(o.alpha - 0.88) < 1e-4 &&
            o.order > lastMuzzleCoreOrder,
        );
        expect(
          aegisBackAfterMuzzle.length,
          `${tag}: #49 dark backings emit strictly AFTER muzzleFlash`,
        ).toBe(backend === 'webgl' ? 96 : 3);

        const firstAegisOrder = Math.min(...aegisBackAfterMuzzle.map((o) => o.order));
        const preAegisOps = turretFxOps.filter((o) => o.order < firstAegisOrder);
        const aegisOps = turretFxOps.filter((o) => o.order >= firstAegisOrder);
        expect(
          countDarkAfterBright(preAegisOps, (o) => TURRET_DARK_HEXES.has(o.color)),
          `${tag}: pre-#49 partition (status rings + barrelGlow + muzzleFlash) darkAfterBright === 0`,
        ).toBe(0);
        expect(
          countDarkAfterBright(aegisOps, (o) => TURRET_DARK_HEXES.has(o.color)),
          `${tag}: #49 self-contained 2-Pass darkAfterBright === 0`,
        ).toBe(0);

        // Inside projectile pool: strict 2-Pass across all 6 deliveries!
        const projDark = projOps.filter(isProjectileDarkBackingOp);
        const projBright = projOps.filter((o) => !isProjectileDarkBackingOp(o));
        expect(projDark.length, `${tag}: all-6 projectiles Pass-1 dark backings`).toBeGreaterThan(0);
        expect(projBright.length, `${tag}: all-6 projectiles Pass-2/3 bright cores`).toBeGreaterThan(0);
        expect(Math.max(...projDark.map((o) => o.order))).toBeLessThan(
          Math.min(...projBright.map((o) => o.order)),
        );
        expect(
          countDarkAfterBright(projOps, isProjectileDarkBackingOp),
          `${tag}: all-6 projectiles darkAfterBright === 0`,
        ).toBe(0);
      }
    }
  });

  it('3. suppressClimaxOutroProjectiles (phase=victory && climaxVictoryTriggeredThisRun) still draws turret normally while suppressing projectiles (WebGL + Canvas2D)', () => {
    const { s } = mountCleanScene('cinderlob', 5123);
    const mortarProj = makeSyntheticProjectile(301, {
      weaponId: 'cinderlob',
      delivery: 'delayed_mortar',
      x: TURRET_X,
      y: 560,
      vx: 0,
      vy: -320,
      radius: 7,
      targetX: TURRET_X,
      targetY: 380,
      blastRadius: 68,
      mortarProgress: 0.45,
    });

    for (const backend of ['webgl', 'canvas2d'] as const) {
      const worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
      const fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
      s.worldGfx = worldGfx;
      s.fxGfx = fxGfx;
      s.sim.phase = 'victory';
      s.climaxVictoryTriggeredThisRun = true;
      s.muzzleFlash.remainingMs = 0;

      // Empty victory baseline
      s.sim.projectiles = [];
      s.renderWorld(1);
      const baseWorldSigs = worldGfx.ops.map((o) => o.signature);
      const baseFxSigs = fxGfx.ops.map((o) => o.signature);
      expect(baseWorldSigs.length, `${backend}: turret & world drawn in victory outro`).toBeGreaterThan(10);

      // With frozen projectile in sim.projectiles during climax victory outro:
      // worldGfx (incl. turret) identical, fxGfx identical (0 projectile ops leaked!)
      s.sim.projectiles = [mortarProj];
      s.renderWorld(1);
      expect(worldGfx.ops.map((o) => o.signature), `${backend}: turret still renders normally on worldGfx`).toEqual(
        baseWorldSigs,
      );
      expect(fxGfx.ops.map((o) => o.signature), `${backend}: projectiles 100% suppressed on fxGfx`).toEqual(
        baseFxSigs,
      );

      // Positive control: climaxVictoryTriggeredThisRun = false renders projectiles normally
      s.climaxVictoryTriggeredThisRun = false;
      s.renderWorld(1);
      expect(
        fxGfx.ops.length,
        `${backend}: non-climax victory control renders projectile ops`,
      ).toBeGreaterThan(baseFxSigs.length);
    }
  });

  it('4. Full renderWorld FX stack (blastBands -> drawTurret -> projectiles -> impactRings -> overheatRecoveryFx), hasPriorWorldFxOverlay elevation, and worldGfx invariance', () => {
    const { s } = mountCleanScene('cinderlob', 5124);
    const mortarProj = makeSyntheticProjectile(401, {
      weaponId: 'cinderlob',
      delivery: 'delayed_mortar',
      x: TURRET_X,
      y: 640,
      vx: 0,
      vy: -320,
      radius: 7,
      targetX: TURRET_X,
      targetY: 420,
      blastRadius: 64,
      mortarProgress: 0.35,
    });

    const armImpactRing = (): void => {
      for (const r of s.impactRings) r.active = false;
      const ring = s.impactRings[0]!;
      ring.active = true;
      ring.bright = true;
      ring.x = 180;
      ring.y = 360;
      ring.startRadius = 22;
      ring.endRadius = 56;
      ring.color = 0xfbbf24;
      ring.alpha = 0.96;
      ring.elapsedMs = 0;
      ring.lifeMs = 240;
      ring.spawnSeq = 1;
    };

    const armOverheatRecovery = (): void => {
      s.overheatRecoveryFx.clear();
      s.overheatUnlockBrightCooldownMs = 0;
      s.overheatRecoveryFx.trigger({
        x: TURRET_X,
        y: TURRET_Y,
        angle: -Math.PI * 0.5,
        barrelLength: TURRET_MUZZLE_LENGTH,
        recoilTier: 'heavy',
      });
    };

    // 4A. Full stack on the SAME live frame (WebGL + Canvas2D):
    // blastBands < drawTurret (muzzleFlash < #49) < projectiles < impactRings < deferred overheatRecoveryFx fg
    for (const backend of ['webgl', 'canvas2d'] as const) {
      const worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
      const fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
      s.worldGfx = worldGfx;
      s.fxGfx = fxGfx;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1.0,
        shakeEnabled: false,
        shakeIntensity: 0,
        reducedMotion: false,
      };
      s.resetTransientWorldFxPools();
      s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, 260, DEFENSE_LINE_Y, 340, true);
      s.muzzleFlash = {
        x: TURRET_X,
        y: TURRET_Y - TURRET_MUZZLE_LENGTH,
        angle: -Math.PI * 0.5,
        remainingMs: 52,
        totalMs: 52,
        inRedline: false,
        bright: true,
      };
      s.aegisDischargeFlashMs = 220;
      s.aegisDischargeFlashBright = true;
      s.sim.projectiles = [mortarProj];
      armImpactRing();
      armOverheatRecovery();

      s.renderWorld(1);
      expect(fxGfx.nanCount + worldGfx.nanCount, `4A (${backend}): 0 NaN`).toBe(0);
      if (backend === 'webgl') {
        expect(fxGfx.strokePathCalls + worldGfx.strokePathCalls, `4A (${backend}): 0 strokePath`).toBe(0);
      }

      // BlastBand leading front / curtain rects span full road width
      const blastBandOps = fxGfx.ops.filter((o) => o.maxX - o.minX >= ROAD_RIGHT - ROAD_LEFT - 1);
      expect(blastBandOps.length, `4A (${backend}): blastBand emitted`).toBeGreaterThanOrEqual(3);
      const maxBlastOrder = Math.max(...blastBandOps.map((o) => o.order));

      // Muzzle flash pure-white core near muzzle tip (y around 806)
      const muzzleCoreOps = fxGfx.ops.filter(
        (o) => o.color === 0xffffff && o.minY > 740 && o.maxY < 860,
      );
      expect(muzzleCoreOps.length, `4A (${backend}): muzzleFlash core emitted`).toBeGreaterThan(0);
      const minMuzzleCoreOrder = Math.min(...muzzleCoreOps.map((o) => o.order));
      const maxMuzzleCoreOrder = Math.max(...muzzleCoreOps.map((o) => o.order));

      // #49 aegisDischarge bright teal outer ring (0x7efce8)
      const aegisFgOps = fxGfx.ops.filter((o) => o.color === 0x7efce8);
      expect(aegisFgOps.length, `4A (${backend}): #49 bright outer ring emitted`).toBeGreaterThan(0);
      const minAegisFgOrder = Math.min(...aegisFgOps.map((o) => o.order));
      const maxAegisFgOrder = Math.max(...aegisFgOps.map((o) => o.order));

      // Cinderlob delayed_mortar ground shadow (0x11151d @ 0.42) & shell foreground around y=640
      const mortarShadowOps = fxGfx.ops.filter(
        (o) => o.color === CHASSIS_DARK_HEX && Math.abs(o.alpha - MORTAR_SHADOW_ALPHA) < 1e-5,
      );
      expect(mortarShadowOps.length, `4A (${backend}): mortar shadow emitted`).toBeGreaterThan(0);
      const minMortarShadowOrder = Math.min(...mortarShadowOps.map((o) => o.order));
      const mortarFgOps = fxGfx.ops.filter(
        (o) =>
          o.order > minMortarShadowOrder &&
          !isProjectileDarkBackingOp(o) &&
          o.minY >= 580 &&
          o.maxY <= 690 &&
          o.minX >= TURRET_X - 40 &&
          o.maxX <= TURRET_X + 40,
      );
      expect(mortarFgOps.length, `4A (${backend}): mortar shell fg emitted`).toBeGreaterThan(0);
      const maxMortarFgOrder = Math.max(...mortarFgOps.map((o) => o.order));

      // Impact ring centered at (180, 360), radius 22 (elevated onto fxGfx: 0x0d1015 backing + bright fg)
      const ringOps = fxGfx.ops.filter(
        (o) =>
          o.minX >= 145 &&
          o.maxX <= 215 &&
          o.minY >= 325 &&
          o.maxY <= 395 &&
          o.maxX - o.minX < 80,
      );
      const ringDarkOps = ringOps.filter((o) => o.color === DARK_BACKING_HEX);
      const ringBrightOps = ringOps.filter((o) => o.color !== DARK_BACKING_HEX);
      expect(ringDarkOps.length, `4A (${backend}): elevated impactRing Pass-1 dark backing`).toBeGreaterThan(0);
      expect(ringBrightOps.length, `4A (${backend}): impactRing Pass-2 bright fg`).toBeGreaterThan(0);
      const minRingDarkOrder = Math.min(...ringDarkOps.map((o) => o.order));
      const maxRingDarkOrder = Math.max(...ringDarkOps.map((o) => o.order));
      const minRingBrightOrder = Math.min(...ringBrightOps.map((o) => o.order));
      const maxRingBrightOrder = Math.max(...ringBrightOps.map((o) => o.order));

      // Deferred overheatRecoveryFx foreground (cyan/core flashes around turret collar)
      const recoveryFgOps = fxGfx.ops.filter(
        (o) =>
          o.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX ||
          o.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX,
      );
      expect(recoveryFgOps.length, `4A (${backend}): deferred overheatRecoveryFx fg emitted`).toBeGreaterThan(0);
      const minRecoveryFgOrder = Math.min(...recoveryFgOps.map((o) => o.order));

      // Verify exact end-to-end layering chain:
      expect(maxBlastOrder, `4A (${backend}): blastBands < muzzleFlash`).toBeLessThan(minMuzzleCoreOrder);
      expect(maxMuzzleCoreOrder, `4A (${backend}): muzzleFlash < #49 aegisDischarge`).toBeLessThan(minAegisFgOrder);
      expect(maxAegisFgOrder, `4A (${backend}): #49 aegisDischarge < projectiles`).toBeLessThan(minMortarShadowOrder);
      expect(maxMortarFgOrder, `4A (${backend}): projectiles < impactRings`).toBeLessThan(minRingDarkOrder);
      expect(maxRingDarkOrder, `4A (${backend}): impactRings Pass-1 < Pass-2`).toBeLessThan(minRingBrightOrder);
      expect(maxRingBrightOrder, `4A (${backend}): impactRings < deferred overheatRecoveryFx fg`).toBeLessThan(
        minRecoveryFgOrder,
      );
    }

    // 4B. hasPriorWorldFxOverlay accuracy on WebGL:
    // (i) ONLY drawTurret muzzleFlash active -> impactRing dark backing elevates onto fxGfx AFTER muzzleFlash (0 buried on worldGfx)
    const wglWorld = makeWebGL(s);
    const wglFx = makeWebGL(s);
    s.worldGfx = wglWorld;
    s.fxGfx = wglFx;
    s.resetTransientWorldFxPools();
    s.overheatRecoveryFx.clear();
    s.breachFlashMs = 0;
    s.aegisDischargeFlashMs = 0;
    s.sim.projectiles = [];
    s.muzzleFlash = {
      x: TURRET_X,
      y: TURRET_Y - TURRET_MUZZLE_LENGTH,
      angle: -Math.PI * 0.5,
      remainingMs: 52,
      totalMs: 52,
      inRedline: false,
      bright: true,
    };
    armImpactRing();
    s.renderWorld(1);
    const worldRingBackB = wglWorld.ops.filter(
      (o) => o.color === DARK_BACKING_HEX && o.minX >= 145 && o.maxX <= 215 && o.minY >= 325 && o.maxY <= 395,
    );
    const fxRingBackB = wglFx.ops.filter(
      (o) => o.color === DARK_BACKING_HEX && o.minX >= 145 && o.maxX <= 215 && o.minY >= 325 && o.maxY <= 395,
    );
    const muzzleOpsB = wglFx.ops.filter((o) => o.color === 0xffffff && o.minY > 740 && o.maxY < 860);
    expect(worldRingBackB.length, '4B(i): 0 ring backing buried on worldGfx when drawTurret drew muzzleFlash').toBe(0);
    expect(fxRingBackB.length, '4B(i): impactRing backing elevated onto fxGfx').toBeGreaterThanOrEqual(28);
    expect(Math.min(...fxRingBackB.map((o) => o.order))).toBeGreaterThan(
      Math.max(...muzzleOpsB.map((o) => o.order)),
    );

    // (ii) ONLY projectiles active (cool turret, muzzleFlash off) -> impactRing dark backing elevates onto fxGfx AFTER projectiles
    s.muzzleFlash.remainingMs = 0;
    s.sim.projectiles = [mortarProj];
    s.renderWorld(1);
    const worldRingBackC = wglWorld.ops.filter(
      (o) => o.color === DARK_BACKING_HEX && o.minX >= 145 && o.maxX <= 215 && o.minY >= 325 && o.maxY <= 395,
    );
    const fxRingBackC = wglFx.ops.filter(
      (o) => o.color === DARK_BACKING_HEX && o.minX >= 145 && o.maxX <= 215 && o.minY >= 325 && o.maxY <= 395,
    );
    const mortarShadowC = wglFx.ops.filter(
      (o) => o.color === CHASSIS_DARK_HEX && Math.abs(o.alpha - MORTAR_SHADOW_ALPHA) < 1e-5,
    );
    expect(worldRingBackC.length, '4B(ii): 0 ring backing buried on worldGfx when projectiles drew to fx').toBe(0);
    expect(fxRingBackC.length, '4B(ii): impactRing backing elevated onto fxGfx').toBeGreaterThanOrEqual(28);
    expect(Math.min(...fxRingBackC.map((o) => o.order))).toBeGreaterThan(
      Math.max(...mortarShadowC.map((o) => o.order)),
    );

    // (iii) Calm frame (no blastBands, cool turret, no muzzleFlash, no projectiles) -> impactRing backing stays on worldGfx (depth 10)
    s.sim.projectiles = [];
    s.renderWorld(1);
    const worldRingBackCalm = wglWorld.ops.filter(
      (o) => o.color === DARK_BACKING_HEX && o.minX >= 145 && o.maxX <= 215 && o.minY >= 325 && o.maxY <= 395,
    );
    const fxRingBackCalm = wglFx.ops.filter(
      (o) => o.color === DARK_BACKING_HEX && o.minX >= 145 && o.maxX <= 215 && o.minY >= 325 && o.maxY <= 395,
    );
    expect(worldRingBackCalm.length, '4B(iii): calm-frame impactRing backing stays on worldGfx').toBeGreaterThanOrEqual(28);
    expect(fxRingBackCalm.length, '4B(iii): calm-frame 0 impactRing backing on fxGfx').toBe(0);

    // 4C. worldGfx (g, depth 10) draw order is 100% invariant with/without projectiles & blastBands
    // (even with #26 drawCryoInversionHalo & #32 drawChokeBoreFocusCones enabled)
    s.resetTransientWorldFxPools();
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.2;
    s.cryoInversionHaloRatio = 1;
    s.cryoInversionHaloStepped = true;
    if (s.sim.expansionMods) {
      s.sim.expansionMods.hasCryoInversion = true;
      s.sim.expansionMods.hasChokeBoreSabot = true;
      s.sim.expansionMods.chokeBoreSpreadMult = 0.2;
    }
    s.muzzleFlash.remainingMs = 0;
    s.sim.projectiles = [];
    s.renderWorld(1);
    const worldWithoutFx = wglWorld.ops.map((o) => o.signature);
    expect(worldWithoutFx.length, '4C: worldGfx draws cryo halo + choke bore + turret').toBeGreaterThan(40);

    s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, 260, DEFENSE_LINE_Y, 340, true);
    s.sim.projectiles = [mortarProj];
    s.renderWorld(1);
    const worldWithFx = wglWorld.ops.map((o) => o.signature);
    expect(worldWithFx, '4C: worldGfx (g) draw order is 100% bit-identical with blastBands + projectiles').toEqual(
      worldWithoutFx,
    );
  });
});
