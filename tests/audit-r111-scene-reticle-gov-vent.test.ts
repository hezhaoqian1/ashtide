import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import { getOrCreateExpansionMods } from '../src/sim/cardsExpansion.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/index.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

interface RecordedOp {
  readonly order: number;
  readonly kind: 'rect' | 'tri' | 'stroke' | 'fillPath' | 'strokeRect';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth?: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

const RETICLE_DARK_HEXES = new Set<number>([0x090b10, 0x0d1015, 0x11151d]);
const VENT_BACKING_HEX = 0x0d1015;
const VENT_CYAN_HEXES = new Set<number>([0x5ea3cc, 0x7dd3fc, 0xbae6fd]);
const HEAT_GAUGE_DARK_HEXES = new Set<number>([
  0x1f242d,
  0x5c3a0f,
  0x2e261a,
  0x1b4258,
  0x152c3b,
  0x5c1922,
  0x3b1018,
]);

function countDarkAfterBright(
  ops: readonly RecordedOp[],
  darkHexes: ReadonlySet<number>,
): {
  readonly darkCount: number;
  readonly brightCount: number;
  readonly darkAfterBright: number;
} {
  let seenBright = false;
  let darkCount = 0;
  let brightCount = 0;
  let darkAfterBright = 0;
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (darkHexes.has(op.color)) {
      darkCount += 1;
      if (seenBright) {
        darkAfterBright += 1;
      }
    } else {
      brightCount += 1;
      seenBright = true;
    }
  }
  return { darkCount, brightCount, darkAfterBright };
}

function opCenterX(op: RecordedOp): number {
  return (op.minX + op.maxX) * 0.5;
}

function opCenterY(op: RecordedOp): number {
  return (op.minY + op.maxY) * 0.5;
}

const { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics } = vi.hoisted(() => {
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

  class MockCanvas2DGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public visible = true;
    public destroyed = false;
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public fillPathCalls = 0;
    public nanCount = 0;
    public outOfRangeAlphaCount = 0;
    public readonly ops: RecordedOp[] = [];
    protected orderCounter = 0;
    protected currentColor = 0;
    protected currentAlpha = 1;
    protected currentLineWidth = 1;
    protected currentLineColor = 0;
    protected currentLineAlpha = 1;
    private pathMinX = Number.POSITIVE_INFINITY;
    private pathMaxX = Number.NEGATIVE_INFINITY;
    private pathMinY = Number.POSITIVE_INFINITY;
    private pathMaxY = Number.NEGATIVE_INFINITY;
    private pathPoints = 0;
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

    private resetPath(): void {
      this.pathMinX = Number.POSITIVE_INFINITY;
      this.pathMaxX = Number.NEGATIVE_INFINITY;
      this.pathMinY = Number.POSITIVE_INFINITY;
      this.pathMaxY = Number.NEGATIVE_INFINITY;
      this.pathPoints = 0;
    }

    private pushPt(x: number, y: number): void {
      this.checkFinite(x, y);
      if (x < this.pathMinX) this.pathMinX = x;
      if (x > this.pathMaxX) this.pathMaxX = x;
      if (y < this.pathMinY) this.pathMinY = y;
      if (y > this.pathMaxY) this.pathMaxY = y;
      this.pathPoints += 1;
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

    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }

    public clear(): this {
      this.ops.length = 0;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.fillPathCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
      this.orderCounter = 0;
      this.resetPath();
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkColorAlpha(color, alpha);
      this.currentColor = color;
      this.currentAlpha = alpha;
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width);
      this.checkColorAlpha(color, alpha);
      this.currentLineWidth = width;
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      const order = this.orderCounter++;
      this.ops.push({
        order,
        kind: 'rect',
        color: this.currentColor,
        alpha: this.currentAlpha,
        minX: Math.min(x, x + w),
        maxX: Math.max(x, x + w),
        minY: Math.min(y, y + h),
        maxY: Math.max(y, y + h),
      });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.strokeRectCalls += 1;
      const order = this.orderCounter++;
      this.ops.push({
        order,
        kind: 'strokeRect',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        lineWidth: this.currentLineWidth,
        minX: Math.min(x, x + w),
        maxX: Math.max(x, x + w),
        minY: Math.min(y, y + h),
        maxY: Math.max(y, y + h),
      });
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
      this.resetPath();
      return this;
    }

    public moveTo(x: number, y: number): this {
      this.pushPt(x, y);
      return this;
    }

    public lineTo(x: number, y: number): this {
      this.pushPt(x, y);
      return this;
    }

    public closePath(): this {
      return this;
    }

    public fillPath(): this {
      this.fillPathCalls += 1;
      const order = this.orderCounter++;
      this.ops.push({
        order,
        kind: 'fillPath',
        color: this.currentColor,
        alpha: this.currentAlpha,
        minX: this.pathPoints > 0 ? this.pathMinX : 0,
        maxX: this.pathPoints > 0 ? this.pathMaxX : 0,
        minY: this.pathPoints > 0 ? this.pathMinY : 0,
        maxY: this.pathPoints > 0 ? this.pathMaxY : 0,
      });
      return this;
    }

    public strokePath(): this {
      this.strokePathCalls += 1;
      const order = this.orderCounter++;
      this.ops.push({
        order,
        kind: 'stroke',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        lineWidth: this.currentLineWidth,
        minX: this.pathPoints > 0 ? this.pathMinX : 0,
        maxX: this.pathPoints > 0 ? this.pathMaxX : 0,
        minY: this.pathPoints > 0 ? this.pathMinY : 0,
        maxY: this.pathPoints > 0 ? this.pathMaxY : 0,
      });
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

  class MockWebGLGraphics extends MockCanvas2DGraphics {
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      const order = this.orderCounter++;
      this.ops.push({
        order,
        kind: 'tri',
        color: this.currentColor,
        alpha: this.currentAlpha,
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
    public setOrigin(_x: number, _y?: number): this {
      return this;
    }
    public setDepth(_d: number): this {
      return this;
    }
    public setScrollFactor(_x: number, _y?: number): this {
      return this;
    }
    public setDisplaySize(_w: number, _h: number): this {
      return this;
    }
    public setTexture(_key: string): this {
      return this;
    }
    public setVisible(_v: boolean): this {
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

    public constructor(
      x: number,
      y: number,
      text: string,
      style: {
        color?: string;
        fontSize?: string;
        stroke?: string;
        strokeThickness?: number;
        resolution?: number;
      } = {},
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      const initialRes = style.resolution ?? 1;
      this.frame = { source: { resolution: initialRes } };
      this.style = {
        color: style.color ?? '#ffffff',
        fontSize: style.fontSize ?? '16px',
        stroke: style.stroke ?? '#000000',
        strokeThickness: style.strokeThickness ?? 0,
        resolution: initialRes,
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
    public setOrigin(_x: number, _y?: number): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(_x: number, _y?: number): this {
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
    public setScale(_s: number): this {
      return this;
    }
    public setRotation(_r: number): this {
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
    public setLineSpacing(_v: number): this {
      return this;
    }
    public setWordWrapWidth(_w: number): this {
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
    public readonly time = { now: 1000 };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        rotation: 0,
        setBackgroundColor: (_c: string): void => {},
        setViewport: (_x: number, _y: number, _w: number, _h: number): void => {},
        setOrigin: (_x: number, _y?: number): void => {},
        setZoom: (_x: number, _y?: number): void => {},
        setScroll: (x: number, y: number): void => {
          this.cameras.main.scrollX = x;
          this.cameras.main.scrollY = y;
        },
      },
    };
    public readonly add = {
      graphics: (): MockWebGLGraphics => new MockWebGLGraphics(this.textures),
      image: (x: number, y: number, key: string): MockImage => new MockImage(x, y, key),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
        new MockText(x, y, text, style),
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      activePointer: { x: 270, y: 360, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: (): void => {} },
      keyboard: {
        addKey: (_code: number): MockKey => new MockKey(),
        resetKeys: (): void => {},
      },
    });
    public readonly game = { canvas: this.canvasTarget, renderer: { type: 2 } };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics };
});

vi.mock('phaser', () => ({
  default: {
    CANVAS: 1,
    WEBGL: 2,
    HEADLESS: 3,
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

type MockWebGLGraphicsInst = InstanceType<typeof MockWebGLGraphics>;
type MockCanvas2DGraphicsInst = InstanceType<typeof MockCanvas2DGraphics>;
type AnyMockGfx = MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  aimX: number;
  aimY: number;
  visualTimeMs: number;
  overheatUnlockReticleMs: number;
  heatFlareHudTagHoldCode: number;
  heatFlareHudTagHoldMs: number;
  heatFlareHudTagBossId: number;
  worldGfx: AnyMockGfx;
  fxGfx: AnyMockGfx;
  hudGfx: AnyMockGfx;
  textures: ConstructorParameters<typeof MockCanvas2DGraphics>[0];
  renderInterp: { snap: (sim: SimState) => void };
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
}

const activeScenes: AshtideScene[] = [];

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('destroy');
  }
});

function mountCleanScene(): SceneInternals {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.aimX = 270;
  s.aimY = 360;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: true,
    shakeIntensity: 1,
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
  };
  s.renderInterp.snap(s.sim);
  return s;
}

function makeWebGL(s: SceneInternals): MockWebGLGraphicsInst {
  return new MockWebGLGraphics(s.textures);
}

function makeCanvas2D(s: SceneInternals): MockCanvas2DGraphicsInst {
  return new MockCanvas2DGraphics(s.textures);
}

function makeHeatFlareBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 11101,
    kind: 'tidebringer-breachfang',
    name: '裂齿主宰',
    archetype: 'warden',
    x: TURRET_X,
    y: 340,
    vx: 0,
    vy: 0,
    speed: 24,
    radius: 44,
    hp: 1800,
    maxHp: 2400,
    shield: 0,
    maxShield: 0,
    armor: 8,
    hardness: 0.65,
    contactDamage: 35,
    reward: 180,
    isBoss: true,
    entranceComplete: true,
    formIndex: 2,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-breachfang',
    escortAuraRadius: 0,
    telegraphKind: 'heat_flare',
    telegraphTicksLeft: 24,
    telegraphTotalTicks: 54,
    ...overrides,
  };
}

describe('[Commit #63O-8 · R111] Reticle Canvas2D Unlock Backing Dedup & #22 Governor Vent-Deflect Deadzone Clamp', () => {
  describe('[R111-P2-1] Canvas2D overheatUnlockDraw Pass-1 dark backing emitted exactly once', () => {
    it('emits 0x090b10 @ 0.86 * unlockFade strokePolyRing exactly once in Pass-1 before Pass-2 bright cyan ring across unlockFade=1.0/0.5 and reducedMotion=false/true with 0 darkAfterBright', () => {
      const OVERHEAT_UNLOCK_MS = 180;
      const s = mountCleanScene();
      const c2dWorld = makeCanvas2D(s);
      const c2dFx = makeCanvas2D(s);
      s.worldGfx = c2dWorld;
      s.fxGfx = c2dFx;

      s.sim.phase = 'combat';
      s.armoryOpen = false;
      s.sim.turret.overheated = false;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.45;
      s.sim.turret.inRedlineZone = false;
      s.renderInterp.snap(s.sim);

      // unlockFade = 1 - progress^2 => progress = 0 -> fade=1.0; progress = SQRT1_2 -> fade=0.5
      const fadeCases = [
        { label: 'unlockFade=1.0', targetFade: 1.0, progress: 0 },
        { label: 'unlockFade=0.5', targetFade: 0.5, progress: Math.SQRT1_2 },
      ] as const;

      for (const reducedMotion of [false, true] as const) {
        s.prefersReducedMotion = false;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: true,
          flashIntensity: 1.0,
          reducedMotion,
        };

        for (const fc of fadeCases) {
          s.overheatUnlockReticleMs = OVERHEAT_UNLOCK_MS * (1 - fc.progress);
          const expectedBackAlpha = 0.86 * fc.targetFade;
          const snapEase = 1 - (1 - fc.progress) * (1 - fc.progress);
          const expectedRingR = reducedMotion ? 13 : 18 - 7.5 * snapEase;
          const expectedBrightColor = reducedMotion ? 0x5ea3cc : 0x7dd3fc;
          const expectedBrightAlpha = (reducedMotion ? 0.84 : 0.98) * fc.targetFade;

          c2dWorld.clear();
          c2dFx.clear();
          s.renderWorld(1);

          expect(c2dFx.nanCount, `${fc.label}/rm=${reducedMotion}: 0 NaN`).toBe(0);
          expect(
            c2dFx.outOfRangeAlphaCount,
            `${fc.label}/rm=${reducedMotion}: 0 out-of-range alpha`,
          ).toBe(0);

          const reticleOps = c2dFx.ops.filter(
            (op) => Math.hypot(opCenterX(op) - 270, opCenterY(op) - 360) <= 45,
          );

          const stats = countDarkAfterBright(reticleOps, RETICLE_DARK_HEXES);
          expect(stats.darkCount, `${fc.label}/rm=${reducedMotion}: Pass-1 dark ops present`).toBeGreaterThan(0);
          expect(stats.brightCount, `${fc.label}/rm=${reducedMotion}: Pass-2 bright ops present`).toBeGreaterThan(0);
          expect(
            stats.darkAfterBright,
            `${fc.label}/rm=${reducedMotion}: strict 0 darkAfterBright`,
          ).toBe(0);

          // Exact-once Pass-1 dark backing ring (lineWidth=4.2, color=0x090b10, alpha=0.86*unlockFade)
          const unlockDarkRings = reticleOps.filter(
            (op) =>
              op.kind === 'stroke' &&
              op.color === 0x090b10 &&
              Math.abs((op.lineWidth ?? 0) - 4.2) < 1e-4 &&
              Math.abs(op.alpha - expectedBackAlpha) < 1e-4,
          );
          expect(
            unlockDarkRings.length,
            `${fc.label}/rm=${reducedMotion}: Pass-1 overheatUnlockDraw dark backing emitted EXACTLY ONCE (no double-composite)`,
          ).toBe(1);

          const darkRadius = (unlockDarkRings[0]!.maxX - unlockDarkRings[0]!.minX) * 0.5;
          expect(
            darkRadius,
            `${fc.label}/rm=${reducedMotion}: Pass-1 unlock dark backing radius matches unlockRingR`,
          ).toBeCloseTo(expectedRingR, 2);

          // Exact-once Pass-2 bright cyan unlock ring strictly AFTER Pass-1 dark backing
          const unlockBrightRings = reticleOps.filter(
            (op) =>
              op.kind === 'stroke' &&
              op.color === expectedBrightColor &&
              Math.abs((op.lineWidth ?? 0) - 2.0) < 1e-4 &&
              Math.abs(op.alpha - expectedBrightAlpha) < 1e-4,
          );
          expect(
            unlockBrightRings.length,
            `${fc.label}/rm=${reducedMotion}: Pass-2 bright cyan unlock ring emitted exactly once`,
          ).toBe(1);
          expect(
            unlockDarkRings[0]!.order,
            `${fc.label}/rm=${reducedMotion}: Pass-1 dark backing strictly precedes Pass-2 bright cyan ring`,
          ).toBeLessThan(unlockBrightRings[0]!.order);
        }
      }
    });
  });

  describe('[R111-P2-2] #22 Redline Governor locked deadzone clamp on Boss heat_flare vent-deflect preview', () => {
    it('clamps vent-deflect Pass-1 dark backings (0x0d1015) and Pass-2 cyan foregrounds <= govLockX at heatRatio=0.90 & 0.95 with 0 darkAfterBright (WebGL + Canvas2D) and preserves exact geometry when #22 is inactive', () => {
      const heatBarX = 18;
      const heatBarY = 939;
      const heatBarW = 206;
      const heatBarH = 5;
      const govLockRatio = 0.9;
      const govLockX = heatBarX + heatBarW * govLockRatio; // 203.4

      const s = mountCleanScene();
      const em = getOrCreateExpansionMods(s.sim);
      const flareBoss = makeHeatFlareBoss();
      s.sim.ashers = [flareBoss];
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
      s.sim.turret.overheated = false;
      s.sim.turret.shotsFired = 8;
      s.sim.turret.recoil = 0;
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.ceaseFireTicks = 12;
      s.sim.turret.inRedlineZone = true;
      s.visualTimeMs = 180;

      const extractVentOps = (gfx: AnyMockGfx) => {
        const darkBackings = gfx.ops.filter(
          (op) =>
            op.kind === 'rect' &&
            op.color === VENT_BACKING_HEX &&
            Math.abs(op.alpha - 0.92) < 1e-4 &&
            op.minY >= 935 &&
            op.minY <= 940 &&
            op.minX >= 14 &&
            op.maxX <= 230,
        );
        const cyanForegrounds = gfx.ops.filter(
          (op) =>
            op.kind === 'rect' &&
            VENT_CYAN_HEXES.has(op.color) &&
            op.minY >= 935 &&
            op.minY <= 940 &&
            op.minX >= 14 &&
            op.maxX <= 230 &&
            (Math.abs(op.maxY - op.minY - heatBarH) < 0.05 ||
              Math.abs(op.maxY - op.minY - (heatBarH + 5)) < 0.05),
        );
        const combined = [...darkBackings, ...cyanForegrounds].sort((a, b) => a.order - b.order);
        return { darkBackings, cyanForegrounds, combined };
      };

      const renderOnBackend = (backend: 'webgl' | 'canvas2d'): AnyMockGfx => {
        s.heatFlareHudTagHoldCode = 0;
        s.heatFlareHudTagHoldMs = 0;
        s.heatFlareHudTagBossId = -1;
        const gfx: AnyMockGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        s.hudGfx = gfx;
        s.renderHud();
        expect(gfx.nanCount, `${backend}: 0 NaN`).toBe(0);
        expect(gfx.outOfRangeAlphaCount, `${backend}: 0 out-of-range alpha`).toBe(0);
        if (backend === 'webgl') {
          expect(gfx.strokePathCalls, `${backend}: 0 strokePath`).toBe(0);
          expect(gfx.fillPathCalls, `${backend}: 0 fillPath`).toBe(0);
          expect(gfx.strokeRectCalls, `${backend}: 0 strokeRect`).toBe(0);
        }
        return gfx;
      };

      // 1. Active #22 Redline Governor (hasHudGovLock = true): ZERO bleed past govLockX + 0.01
      em.hasRedlineGovernor = true;
      em.redlineGovForcedOverheatRatio = govLockRatio;

      const flashModes = [
        { label: 'Flash-OFF 0%', flashEnabled: false, flashIntensity: 0, reducedMotion: false },
        { label: 'Flash-ON 100%', flashEnabled: true, flashIntensity: 1, reducedMotion: false },
        { label: 'RM=true', flashEnabled: true, flashIntensity: 1, reducedMotion: true },
      ] as const;

      for (const backend of ['webgl', 'canvas2d'] as const) {
        for (const mode of flashModes) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: mode.flashEnabled,
            flashIntensity: mode.flashIntensity,
            reducedMotion: mode.reducedMotion,
          };

          for (const heatRatio of [0.9, 0.95] as const) {
            const tag = `${backend}/${mode.label}/gov=true/heat=${heatRatio}`;
            s.sim.turret.heat = 100 * heatRatio;
            const gfx = renderOnBackend(backend);

            const { darkBackings, cyanForegrounds, combined } = extractVentOps(gfx);
            expect(darkBackings.length, `${tag}: exact 2 vent dark backing rects`).toBe(2);
            expect(cyanForegrounds.length, `${tag}: exact 2 vent cyan foreground rects`).toBe(2);

            for (const op of darkBackings) {
              expect(op.maxX, `${tag}: dark backing width > 0`).toBeGreaterThan(op.minX);
              expect(
                op.maxX,
                `${tag}: 0x0d1015 dark backing must NOT bleed past govLockX (${govLockX})`,
              ).toBeLessThanOrEqual(govLockX + 0.01);
            }
            for (const op of cyanForegrounds) {
              expect(op.maxX, `${tag}: cyan foreground width > 0`).toBeGreaterThan(op.minX);
              expect(
                op.maxX,
                `${tag}: cyan foreground (0x${op.color.toString(16)}) must NOT bleed past govLockX (${govLockX})`,
              ).toBeLessThanOrEqual(govLockX + 0.01);
            }

            // Strict 2-Pass on vent-deflect overlay: both dark backings strictly before both cyan foregrounds
            const ventPassStats = countDarkAfterBright(combined, new Set<number>([VENT_BACKING_HEX]));
            expect(ventPassStats.darkAfterBright, `${tag}: vent preview darkAfterBright === 0`).toBe(0);
            expect(
              Math.max(...darkBackings.map((o) => o.order)),
              `${tag}: vent dark backings precede cyan foregrounds`,
            ).toBeLessThan(Math.min(...cyanForegrounds.map((o) => o.order)));

            // Base heat gauge Pass-1 (#22 deadzone + trough) also stays strict 2-Pass
            const gaugeOps = gfx.ops.filter((o) => {
              const cx = opCenterX(o);
              const cy = opCenterY(o);
              return cx >= 14 && cx <= 228 && cy >= 932 && cy <= 948 && o.color !== VENT_BACKING_HEX;
            });
            const troughIdx = gaugeOps.findIndex((o) => o.color === 0x1f242d);
            expect(troughIdx, `${tag}: heat trough present`).toBeGreaterThanOrEqual(0);
            expect(
              countDarkAfterBright(gaugeOps.slice(troughIdx), HEAT_GAUGE_DARK_HEXES).darkAfterBright,
              `${tag}: base heat gauge darkAfterBright === 0`,
            ).toBe(0);
          }
        }
      }

      // 2. Positive control: #22 inactive (hasHudGovLock = false) renders vent-deflect cleanly with exact unclamped geometry
      em.hasRedlineGovernor = false;
      em.redlineGovForcedOverheatRatio = 1;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: false,
      };

      for (const backend of ['webgl', 'canvas2d'] as const) {
        for (const heatRatio of [0.9, 0.95] as const) {
          const tag = `${backend}/gov=false/heat=${heatRatio}`;
          s.sim.turret.heat = 100 * heatRatio;
          const gfx = renderOnBackend(backend);

          const { darkBackings, cyanForegrounds, combined } = extractVentOps(gfx);
          expect(darkBackings.length, `${tag}: exact 2 vent dark backing rects`).toBe(2);
          expect(cyanForegrounds.length, `${tag}: exact 2 vent cyan foreground rects`).toBe(2);

          const expectedEndX = heatBarX + heatBarW * heatRatio;
          const ventBarFg = cyanForegrounds.find(
            (o) => Math.abs(o.minY - heatBarY) < 0.05 && Math.abs(o.maxY - o.minY - heatBarH) < 0.05,
          );
          const ventBarBack = darkBackings.find(
            (o) => Math.abs(o.minY - (heatBarY - 1)) < 0.05 && Math.abs(o.maxY - o.minY - (heatBarH + 2)) < 0.05,
          );
          const ventTickBack = darkBackings.find(
            (o) => Math.abs(o.minY - (heatBarY - 3)) < 0.05 && Math.abs(o.maxY - o.minY - (heatBarH + 6)) < 0.05,
          );
          const ventTickFg = cyanForegrounds.find(
            (o) => Math.abs(o.minY - (heatBarY - 2.5)) < 0.05 && Math.abs(o.maxY - o.minY - (heatBarH + 5)) < 0.05,
          );

          expect(ventBarFg, `${tag}: cyan vent bar drawn`).toBeDefined();
          expect(ventBarBack, `${tag}: dark vent bar backing drawn`).toBeDefined();
          expect(ventTickBack, `${tag}: dark vent tick backing drawn`).toBeDefined();
          expect(ventTickFg, `${tag}: cyan vent tick drawn`).toBeDefined();

          expect(ventBarFg!.maxX, `${tag}: unclamped cyan vent bar ends at heatBarX + heatBarW * heatRatio`).toBeCloseTo(
            expectedEndX,
            3,
          );
          expect(
            ventBarBack!.maxX,
            `${tag}: unclamped dark vent bar backing retains +1px right border`,
          ).toBeCloseTo(expectedEndX + 1, 3);
          expect(ventTickBack!.maxX - ventTickBack!.minX, `${tag}: unclamped dark tick backing width === 4`).toBeCloseTo(
            4,
            3,
          );
          expect(ventTickFg!.maxX - ventTickFg!.minX, `${tag}: unclamped cyan tick width === 2`).toBeCloseTo(2, 3);

          expect(
            countDarkAfterBright(combined, new Set<number>([VENT_BACKING_HEX])).darkAfterBright,
            `${tag}: strict 2-Pass darkAfterBright === 0`,
          ).toBe(0);
        }

        // Sub-pixel skip guard: ventEndX <= heatBarX + 0.5 emits 0 vent rects and 0 NaN
        s.sim.turret.heat = 0.2;
        const skipGfx = renderOnBackend(backend);
        const skipVent = extractVentOps(skipGfx);
        expect(skipVent.darkBackings.length, `${backend}/skip-guard: 0 vent dark backings`).toBe(0);
        expect(skipVent.cyanForegrounds.length, `${backend}/skip-guard: 0 vent cyan foregrounds`).toBe(0);
      }
    });
  });
});
