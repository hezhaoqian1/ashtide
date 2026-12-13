import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  HitFlashController,
  type AccessibilitySettings,
  type MutableHitFlashState,
} from '../src/render/index.ts';

// ---------------------------------------------------------------------------
// Headless Phaser + WebGL Recording Graphics Mocks
// ---------------------------------------------------------------------------

type ListenerFn = (...args: readonly unknown[]) => void;

interface RecordedOp {
  readonly order: number;
  readonly kind: 'rect' | 'tri' | 'stroke' | 'fillPath' | 'strokeRect';
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, MockWebGLGraphics } = vi.hoisted(() => {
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

  class MockWebGLGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public nanCount = 0;
    public readonly ops: RecordedOp[] = [];
    private orderCounter = 0;
    private currentColor = 0;
    private currentAlpha = 1;
    private currentLineColor = 0;
    private currentLineAlpha = 1;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    private checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) {
          this.nanCount += 1;
        }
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
      this.nanCount = 0;
      this.orderCounter = 0;
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.currentColor = color;
      this.currentAlpha = alpha;
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width, color, alpha);
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.ops.push({
        order: this.orderCounter++,
        kind: 'rect',
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.ops.push({
        order: this.orderCounter++,
        kind: 'strokeRect',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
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
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.ops.push({
        order: this.orderCounter++,
        kind: 'tri',
        color: this.currentColor,
        alpha: this.currentAlpha,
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
      return this;
    }

    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      return this;
    }

    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      return this;
    }

    public closePath(): this {
      return this;
    }

    public fillPath(): this {
      this.ops.push({
        order: this.orderCounter++,
        kind: 'fillPath',
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }

    public strokePath(): this {
      this.ops.push({
        order: this.orderCounter++,
        kind: 'stroke',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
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

  class MockImage {
    public depth = 0;
    public visible = true;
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
    public setAlpha(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setTexture(): this {
      return this;
    }
    public setPosition(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public readonly style = {
      color: '#ffffff',
      fontSize: '14px',
      stroke: '#000000',
      strokeThickness: 0,
      resolution: 1,
    };

    public constructor(x: number, y: number, text: string, style?: Record<string, unknown>) {
      this.x = x;
      this.y = y;
      this.text = text;
      if (typeof style?.color === 'string') this.style.color = style.color;
      if (typeof style?.fontSize === 'string') this.style.fontSize = style.fontSize;
      if (typeof style?.stroke === 'string') this.style.stroke = style.stroke;
      if (typeof style?.strokeThickness === 'number') {
        this.style.strokeThickness = style.strokeThickness;
      }
    }

    public get width(): number {
      return Math.max(8, this.text.length * 7);
    }

    public get height(): number {
      return 16;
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
    public setResolution(r: number): this {
      this.style.resolution = r;
      return this;
    }
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setStroke(c: string, t: number): this {
      this.style.stroke = c;
      this.style.strokeThickness = t;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setStyle(next: Record<string, unknown>): this {
      if (typeof next.color === 'string') this.style.color = next.color;
      if (typeof next.fontSize === 'string') this.style.fontSize = next.fontSize;
      if (typeof next.stroke === 'string') this.style.stroke = next.stroke;
      if (typeof next.strokeThickness === 'number') {
        this.style.strokeThickness = next.strokeThickness;
      }
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setFontSize(size: string | number): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setPadding(): this {
      return this;
    }
    public setAlign(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockCamera {
    public scrollX = 0;
    public scrollY = 0;
    public width = WORLD_WIDTH;
    public height = WORLD_HEIGHT;
    public setBackgroundColor(): this {
      return this;
    }
    public setScroll(x: number, y: number): this {
      this.scrollX = x;
      this.scrollY = y;
      return this;
    }
    public setZoom(): this {
      return this;
    }
    public setViewport(): this {
      return this;
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = new MockTextureManager();
    public readonly cameras = { main: new MockCamera() };
    public readonly time = { now: 0 };
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      on: (_ev: string, _fn: ListenerFn) => {},
      off: (_ev: string, _fn: ListenerFn) => {},
    };
    public readonly game = {
      canvas: {
        addEventListener: (_ev: string, _fn: ListenerFn) => {},
        removeEventListener: (_ev: string, _fn: ListenerFn) => {},
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: WORLD_WIDTH,
          height: WORLD_HEIGHT,
        }),
      },
      renderer: { type: 2 },
    };
    public readonly input = {
      activePointer: {
        x: WORLD_WIDTH * 0.5,
        y: WORLD_HEIGHT * 0.5,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      },
      mouse: { disableContextMenu: () => {} },
      on: (_ev: string, _fn: ListenerFn) => {},
      off: (_ev: string, _fn: ListenerFn) => {},
      keyboard: {
        addKey: (_code: number) => new MockKey(),
        resetKeys: () => {},
      },
    };
    public readonly add = {
      graphics: () => new MockWebGLGraphics(this.textures),
      image: () => new MockImage(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
    };
    public constructor(_config?: unknown) {}
  }

  return { MockSceneBase, MockWebGLGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          SPACE: 32,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          Q: 81,
          E: 69,
          H: 72,
          ESC: 27,
          ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type MockWebGLGraphicsInst = InstanceType<typeof MockWebGLGraphics>;

interface TelemetryAsherSample {
  readonly id: number;
  readonly isVolatileAshfall?: boolean;
}

interface TelemetrySnapshotSample {
  readonly ashers: readonly TelemetryAsherSample[];
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  hitFlashController: HitFlashController;
  worldGfx: MockWebGLGraphicsInst;
  renderInterp: { snap: (sim: SimState) => void };
  renderWorld: (renderAlpha?: number) => void;
  events: { emit: (event: string) => void };
}

const activeScenes: AshtideScene[] = [];
const hadWindowInitially = typeof globalThis.window !== 'undefined';
const origWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');

function ensureMockWindow(): Record<string, unknown> {
  if (typeof globalThis.window === 'undefined') {
    const winObj: Record<string, unknown> = {
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    };
    Object.defineProperty(globalThis, 'window', {
      value: winObj,
      writable: true,
      configurable: true,
    });
    return winObj;
  }
  return globalThis.window as unknown as Record<string, unknown>;
}

function mountCleanScene(): { scene: AshtideScene; s: SceneInternals; win: Record<string, unknown> } {
  const win = ensureMockWindow();
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.phase = 'combat';
  s.armoryOpen = false;
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.cinderlets = [];
  s.sim.filaments = [];
  s.sim.painShackles = [];
  s.sim.vacuumLanes = [];
  s.hitFlashController.reset();
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
  };
  s.prefersReducedMotion = false;
  s.visualTimeMs = 166;
  s.renderInterp.snap(s.sim);
  return { scene, s, win };
}

function makeTestAsher(overrides?: Partial<Asher>): Asher {
  return {
    id: 601,
    kind: 'ash-dragger',
    name: 'Ash Dragger',
    archetype: 'crawler',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 30,
    radius: 18,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.1,
    speed: 30,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneInternals).events.emit('shutdown');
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
// Suite 1: [R70 #3 · P1 · RM] HitFlashController reducedMotion Fail-Closed
// ===========================================================================

describe('[R70 #3 · P1 · RM] HitFlashController.getFlashState reducedMotion suppression', () => {
  it('suppresses white flash (alpha === 0) while preserving active=true and steady nonFlashCueAlpha when reducedMotion=true && flashEnabled=true', () => {
    const cfg = DEFAULT_FEEL_CONFIG.hitFlash;
    const ctrl = new HitFlashController();
    ctrl.trigger('boss-70', 0.1, false);

    const a11yNormal: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    const a11yRm: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: true,
    };
    const a11yFlashOff: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    };

    const scratch: MutableHitFlashState = {
      active: false,
      alpha: 0,
      nonFlashCueAlpha: 0,
      progress: 1,
      durationMs: 0,
      isHardHit: false,
      suppressedStrobe: false,
    };

    for (const dt of [0, 25, 25, 25] as const) {
      if (dt > 0) {
        ctrl.update(dt);
      }

      const normal = ctrl.getFlashState('boss-70', a11yNormal);
      const rm = ctrl.getFlashState('boss-70', a11yRm);
      const rmOut = ctrl.getFlashState('boss-70', a11yRm, scratch);
      const off = ctrl.getFlashState('boss-70', a11yFlashOff);

      // Control: reducedMotion=false still flashes white normally
      expect(normal.active).toBe(true);
      expect(normal.alpha).toBeGreaterThan(0.1);
      expect(normal.nonFlashCueAlpha).toBe(0);

      // R70 #3: reducedMotion=true MUST zero white flash and match Flash-OFF nonFlashCueAlpha
      expect(rm.active).toBe(true);
      expect(rm.alpha).toBe(0);
      expect(rm.nonFlashCueAlpha).toBeCloseTo(cfg.nonFlashCueAlpha * (1 - rm.progress), 8);
      expect(rm.nonFlashCueAlpha).toBeCloseTo(off.nonFlashCueAlpha, 8);
      expect(rm.nonFlashCueAlpha).toBeGreaterThan(0.01);

      // Zero-GC scratch path parity
      expect(rmOut).toBe(scratch);
      expect(rmOut.active).toBe(true);
      expect(rmOut.alpha).toBe(0);
      expect(rmOut.nonFlashCueAlpha).toBe(rm.nonFlashCueAlpha);
    }

    // Fail-closed under reducedMotion=true with hostile / non-finite flashIntensity values
    for (const badIntensity of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -2,
      3,
      undefined,
    ]) {
      const hostile = ctrl.getFlashState('boss-70', {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: badIntensity as number,
        reducedMotion: true,
      });
      expect(hostile.active).toBe(true);
      expect(hostile.alpha).toBe(0);
      expect(Number.isFinite(hostile.nonFlashCueAlpha)).toBe(true);
      expect(hostile.nonFlashCueAlpha).toBeGreaterThan(0);
    }
  });

  it('keeps suppressedStrobe nonFlashCueAlpha strictly capped (<= 0.11) under reducedMotion=true for rapid repeats & horde saturation', () => {
    const a11yRm: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: true,
    };
    const a11yOff: AccessibilitySettings = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    };

    // Rapid <340ms repeat on single target
    const rapid = new HitFlashController();
    rapid.trigger('warden-1', 0.85, true);
    rapid.update(16);
    rapid.trigger('warden-1', 0.85, true);
    const rapidRm = rapid.getFlashState('warden-1', a11yRm);
    const rapidOff = rapid.getFlashState('warden-1', a11yOff);
    expect(rapidRm.active).toBe(true);
    expect(rapidRm.suppressedStrobe).toBe(true);
    expect(rapidRm.alpha).toBe(0);
    expect(rapidRm.nonFlashCueAlpha).toBeCloseTo(rapidOff.nonFlashCueAlpha, 8);
    expect(rapidRm.nonFlashCueAlpha).toBeLessThanOrEqual(0.11);
    expect(rapidRm.nonFlashCueAlpha).toBeGreaterThan(0.01);

    // Horde saturation (>8 concurrent bright hits)
    const horde = new HitFlashController();
    for (let i = 0; i < 10; i += 1) {
      horde.trigger(`mob-${i}`, 0.2, false);
    }
    const satRm = horde.getFlashState('mob-9', a11yRm);
    const satOff = horde.getFlashState('mob-9', a11yOff);
    expect(satRm.active).toBe(true);
    expect(satRm.suppressedStrobe).toBe(true);
    expect(satRm.alpha).toBe(0);
    expect(satRm.nonFlashCueAlpha).toBeCloseTo(satOff.nonFlashCueAlpha, 8);
    expect(satRm.nonFlashCueAlpha).toBeLessThanOrEqual(0.11);
  });

  it('emits ZERO 0xfffdf7 white hit-flash polygons in live AshtideScene.renderWorld() for both Boss and Ashlings under reducedMotion (in-game & OS prefers-reduced-motion) while preserving non-flash contour cues', () => {
    const { s } = mountCleanScene();
    const g = s.worldGfx;

    const boss = makeTestAsher({
      id: 901,
      kind: 'tidebringer',
      name: 'Tidebringer',
      archetype: 'warden',
      x: 200,
      y: 300,
      radius: 36,
      hp: 800,
      maxHp: 1000,
      isBoss: true,
      formIndex: 0,
    });
    const regular = makeTestAsher({
      id: 902,
      kind: 'ash-dragger',
      x: 340,
      y: 460,
      radius: 18,
      hp: 80,
      maxHp: 100,
      isBoss: false,
    });
    s.sim.ashers = [boss, regular];
    s.renderInterp.snap(s.sim);

    s.hitFlashController.trigger('901', 0.2, false);
    s.hitFlashController.trigger('902', 0.2, false);

    // Control: reducedMotion=false + flashEnabled=true emits white 0xfffdf7 hit flash
    s.accessibility = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    s.prefersReducedMotion = false;
    s.renderWorld(1);
    const normalWhiteOps = g.ops.filter((op) => op.color === 0xfffdf7 && op.alpha > 0.01);
    expect(normalWhiteOps.length).toBeGreaterThan(0);

    // Case A: accessibility.reducedMotion=true + flashEnabled=true -> 0 white 0xfffdf7 flash, non-flash contour drawn
    s.accessibility = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: true,
    };
    s.prefersReducedMotion = false;
    s.renderWorld(1);
    const rmA11yWhiteOps = g.ops.filter((op) => op.color === 0xfffdf7 && op.alpha > 0.01);
    expect(rmA11yWhiteOps).toHaveLength(0);
    const rmA11yCueOps = g.ops.filter(
      (op) => (op.color === 0xe6e8ec || op.color === 0x9fd4e8) && op.alpha > 0.01,
    );
    expect(rmA11yCueOps.length).toBeGreaterThan(0);

    // Case B: OS prefersReducedMotion=true + accessibility.reducedMotion=false + flashEnabled=true -> 0 white flash
    s.accessibility = {
      ...DEFAULT_ACCESSIBILITY,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    s.prefersReducedMotion = true;
    s.renderWorld(1);
    const rmOsWhiteOps = g.ops.filter((op) => op.color === 0xfffdf7 && op.alpha > 0.01);
    expect(rmOsWhiteOps).toHaveLength(0);
    const rmOsCueOps = g.ops.filter(
      (op) => (op.color === 0xe6e8ec || op.color === 0x9fd4e8) && op.alpha > 0.01,
    );
    expect(rmOsCueOps.length).toBeGreaterThan(0);
    expect(g.nanCount).toBe(0);
  });
});

// ===========================================================================
// Suite 2: [@tide-qa Batch 4 Interface] isVolatileAshfall Telemetry Export
// ===========================================================================

describe('[@tide-qa Batch 4] window.__ashtideTelemetry().ashers isVolatileAshfall export', () => {
  it('exports strict boolean isVolatileAshfall (true when a.isVolatileAshfall === true, false when false or omitted) and reflects live mutations', () => {
    const { s, win } = mountCleanScene();
    const readTel = win.__ashtideTelemetry as (() => TelemetrySnapshotSample) | undefined;
    expect(readTel).toBeTypeOf('function');

    const volatileUnit = makeTestAsher({
      id: 1101,
      kind: 'ash-dragger',
      x: 180,
      y: 340,
      isVolatileAshfall: true,
    });
    const explicitFalseUnit = makeTestAsher({
      id: 1102,
      kind: 'ash-dragger',
      x: 270,
      y: 360,
      isVolatileAshfall: false,
    });
    const omittedUnit = makeTestAsher({
      id: 1103,
      kind: 'slag-carapace',
      x: 360,
      y: 380,
    });

    s.sim.ashers = [volatileUnit, explicitFalseUnit, omittedUnit];
    s.renderInterp.snap(s.sim);

    const snap1 = readTel!();
    const byId1 = new Map(snap1.ashers.map((a) => [a.id, a]));
    expect(byId1.get(1101)!.isVolatileAshfall).toBe(true);
    expect(byId1.get(1102)!.isVolatileAshfall).toBe(false);
    expect(byId1.get(1103)!.isVolatileAshfall).toBe(false);

    // Live state transitions reflect immediately on subsequent telemetry reads
    volatileUnit.isVolatileAshfall = false;
    omittedUnit.isVolatileAshfall = true;
    const snap2 = readTel!();
    const byId2 = new Map(snap2.ashers.map((a) => [a.id, a]));
    expect(byId2.get(1101)!.isVolatileAshfall).toBe(false);
    expect(byId2.get(1103)!.isVolatileAshfall).toBe(true);
  });
});
