import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TICK_RATE,
  TOP_ENGAGE_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---- Strictly-typed mock Phaser environment (zero `any`) ----

type ListenerFn = (...args: readonly unknown[]) => void;

interface MockGraphicsOp {
  readonly op: string;
  readonly args: readonly number[];
}

const { MockSceneBase, MockDomTarget, MockCanvas2DContext } = vi.hoisted(() => {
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
        if (next.length === 0) {
          this.listeners.delete(event);
        } else {
          this.listeners.set(event, next);
        }
      }
      return this;
    }

    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) {
        return;
      }
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) {
        this.listeners.delete(event);
      } else {
        this.listeners.set(event, remaining);
      }
      for (let i = 0; i < snapshot.length; i += 1) {
        snapshot[i]!.fn(...args);
      }
    }

    public listenerCount(event: string): number {
      return this.listeners.get(event)?.length ?? 0;
    }
  }

  class MockTextureManager {
    public readonly keys = new Map<string, { width: number; height: number }>();
    public addCanvasCalls = 0;
    public generateTextureCalls = 0;

    public exists(key: string): boolean {
      return this.keys.has(key);
    }

    public addCanvas(key: string, source: { width: number; height: number }): object {
      if (this.keys.has(key)) {
        throw new Error(`Duplicate texture key: ${key}`);
      }
      this.addCanvasCalls += 1;
      this.keys.set(key, { width: source.width, height: source.height });
      return {};
    }

    public registerGenerated(key: string, width: number, height: number): void {
      this.generateTextureCalls += 1;
      this.keys.set(key, { width, height });
    }

    public remove(key: string): void {
      this.keys.delete(key);
    }
  }

  class MockBitmapFontCache {
    public readonly entries = new Map<string, unknown>();
    public addCalls = 0;

    public exists(key: string): boolean {
      return this.entries.has(key);
    }

    public add(key: string, data: unknown): this {
      this.addCalls += 1;
      this.entries.set(key, data);
      return this;
    }

    public get(key: string): unknown {
      return this.entries.get(key);
    }

    public remove(key: string): this {
      this.entries.delete(key);
      return this;
    }
  }

  class MockGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public readonly ops: MockGraphicsOp[] = [];
    public fillCircleCalls = 0;
    public strokeCircleCalls = 0;
    public arcCalls = 0;
    public fillRoundedRectCalls = 0;
    public strokeRoundedRectCalls = 0;
    public beginPathCalls = 0;
    public strokePathCalls = 0;
    public readonly generatedTextures: Array<{ key: string; width: number; height: number }> = [];
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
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
      this.fillCircleCalls = 0;
      this.strokeCircleCalls = 0;
      this.arcCalls = 0;
      this.fillRoundedRectCalls = 0;
      this.strokeRoundedRectCalls = 0;
      this.beginPathCalls = 0;
      this.strokePathCalls = 0;
      return this;
    }

    public fillStyle(_color: number, _alpha?: number): this {
      return this;
    }

    public lineStyle(_width: number, _color: number, _alpha?: number): this {
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.ops.push({ op: 'fillRect', args: [x, y, w, h] });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.ops.push({ op: 'strokeRect', args: [x, y, w, h] });
      return this;
    }

    public fillCircle(x: number, y: number, r: number): this {
      this.fillCircleCalls += 1;
      this.ops.push({ op: 'fillCircle', args: [x, y, r] });
      return this;
    }

    public strokeCircle(x: number, y: number, r: number): this {
      this.strokeCircleCalls += 1;
      this.ops.push({ op: 'strokeCircle', args: [x, y, r] });
      return this;
    }

    public arc(
      x: number,
      y: number,
      r: number,
      startAngle: number,
      endAngle: number,
      _anticlockwise?: boolean,
    ): this {
      this.arcCalls += 1;
      this.ops.push({ op: 'arc', args: [x, y, r, startAngle, endAngle] });
      return this;
    }

    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.fillRoundedRectCalls += 1;
      this.ops.push({ op: 'fillRoundedRect', args: [x, y, w, h] });
      return this;
    }

    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.strokeRoundedRectCalls += 1;
      this.ops.push({ op: 'strokeRoundedRect', args: [x, y, w, h] });
      return this;
    }

    public beginPath(): this {
      this.beginPathCalls += 1;
      this.ops.push({ op: 'beginPath', args: [] });
      return this;
    }

    public moveTo(x: number, y: number): this {
      this.ops.push({ op: 'moveTo', args: [x, y] });
      return this;
    }

    public lineTo(x: number, y: number): this {
      this.ops.push({ op: 'lineTo', args: [x, y] });
      return this;
    }

    public closePath(): this {
      this.ops.push({ op: 'closePath', args: [] });
      return this;
    }

    public fillPath(): this {
      this.ops.push({ op: 'fillPath', args: [] });
      return this;
    }

    public strokePath(): this {
      this.strokePathCalls += 1;
      this.ops.push({ op: 'strokePath', args: [] });
      return this;
    }

    public generateTexture(key: string, width = 0, height = 0): this {
      this.generatedTextures.push({ key, width, height });
      this.textures.registerGenerated(key, width, height);
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockImage {
    public readonly x: number;
    public readonly y: number;
    public readonly textureKey: string;
    public originX = 0.5;
    public originY = 0.5;
    public depth = 0;

    public constructor(x: number, y: number, textureKey: string) {
      this.x = x;
      this.y = y;
      this.textureKey = textureKey;
    }

    public setOrigin(x: number, y?: number): this {
      this.originX = x;
      this.originY = y ?? x;
      return this;
    }

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public style: { color: string; fontSize: string; stroke: string; strokeThickness: number };
    public depth = 0;
    public visible = true;
    public alpha = 1;
    public scale = 1;
    public setTextCalls = 0;
    public setColorCalls = 0;
    public setFontSizeCalls = 0;
    public setStrokeCalls = 0;
    public readonly context = {
      measureText: (s: string): { width: number } => ({ width: s.length * 10 }),
    };

    public constructor(
      x: number,
      y: number,
      text: string,
      style: { color?: string; fontSize?: string; stroke?: string; strokeThickness?: number } = {},
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = {
        color: style.color ?? '#ffffff',
        fontSize: style.fontSize ?? '16px',
        stroke: style.stroke ?? '#000000',
        strokeThickness: style.strokeThickness ?? 0,
      };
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

    public setScale(s: number): this {
      this.scale = s;
      return this;
    }

    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }

    public setText(next: string): this {
      this.setTextCalls += 1;
      this.text = next;
      return this;
    }

    public setColor(color: string): this {
      this.setColorCalls += 1;
      this.style.color = color;
      return this;
    }

    public setFontSize(size: number | string): this {
      this.setFontSizeCalls += 1;
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }

    public setStroke(color: string, thickness: number): this {
      this.setStrokeCalls += 1;
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }

    public setLineSpacing(_v: number): this {
      return this;
    }
  }

  class MockBitmapText {
    public x: number;
    public y: number;
    public readonly font: string;
    public text: string;
    public depth = 0;
    public visible = true;
    public alpha = 1;
    public scale = 1;
    public setTextCalls = 0;

    public constructor(x: number, y: number, font: string, text = '') {
      this.x = x;
      this.y = y;
      this.font = font;
      this.text = text;
    }

    public setOrigin(_x: number, _y?: number): this {
      return this;
    }

    public setDepth(d: number): this {
      this.depth = d;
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

    public setScale(s: number): this {
      this.scale = s;
      return this;
    }

    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }

    public setText(next: string): this {
      this.setTextCalls += 1;
      this.text = next;
      return this;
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
      if (set !== undefined) {
        set.delete(fn);
        if (set.size === 0) {
          this.handlers.delete(type);
        }
      }
    }

    public count(type: string): number {
      return this.handlers.get(type)?.size ?? 0;
    }

    public dispatch(type: string, eventObj?: unknown): void {
      const set = this.handlers.get(type);
      if (set === undefined) {
        return;
      }
      for (const fn of set) {
        fn(eventObj);
      }
    }
  }

  class MockCanvas2DContext {
    public font = '';
    public fillStyle = '';
    public strokeStyle = '';
    public lineWidth = 1;
    public lineJoin = 'miter';
    public lineCap = 'butt';
    public miterLimit = 10;
    public textAlign = 'start';
    public textBaseline = 'alphabetic';
    public readonly drawnGlyphs: string[] = [];

    public clearRect(_x: number, _y: number, _w: number, _h: number): void {}

    public measureText(text: string): { width: number } {
      const sizeMatch = /(\d+)px/.exec(this.font);
      const px = sizeMatch !== null ? Number(sizeMatch[1]) : 26;
      return { width: Math.round(text.length * px * 0.62) };
    }

    public strokeText(text: string, _x: number, _y: number): void {
      this.drawnGlyphs.push(`stroke:${text}`);
    }

    public fillText(text: string, _x: number, _y: number): void {
      this.drawnGlyphs.push(`fill:${text}`);
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = new MockTextureManager();
    public readonly cache = {
      bitmapFont: new MockBitmapFontCache(),
    };
    public readonly createdGraphics: MockGraphics[] = [];
    public readonly createdImages: MockImage[] = [];
    public readonly createdTexts: MockText[] = [];
    public readonly createdBitmapTexts: MockBitmapText[] = [];
    public readonly createdKeys: MockKey[] = [];
    public disableContextMenuCalls = 0;
    public scrollX = 0;
    public scrollY = 0;
    public readonly scrollHistory: Array<{ x: number; y: number }> = [];
    public readonly canvasTarget = new MockDomTarget();

    public readonly cameras = {
      main: {
        setBackgroundColor: (_c: string): void => {},
        setScroll: (x: number, y: number): void => {
          this.scrollX = x;
          this.scrollY = y;
          this.scrollHistory.push({ x, y });
        },
      },
    };

    public readonly add = {
      graphics: (): MockGraphics => {
        const g = new MockGraphics(this.textures);
        this.createdGraphics.push(g);
        return g;
      },
      image: (x: number, y: number, key: string): MockImage => {
        const img = new MockImage(x, y, key);
        this.createdImages.push(img);
        return img;
      },
      text: (
        x: number,
        y: number,
        text: string,
        style?: { color?: string; fontSize?: string; stroke?: string; strokeThickness?: number },
      ): MockText => {
        const t = new MockText(x, y, text, style);
        this.createdTexts.push(t);
        return t;
      },
      bitmapText: (x: number, y: number, font: string, text?: string): MockBitmapText => {
        if (!this.cache.bitmapFont.exists(font)) {
          throw new Error(`Invalid BitmapText key: ${font}`);
        }
        const bt = new MockBitmapText(x, y, font, text ?? '');
        this.createdBitmapTexts.push(bt);
        return bt;
      },
    };

    public readonly input = Object.assign(new MockEventEmitter(), {
      mouse: {
        disableContextMenu: (): void => {
          this.disableContextMenuCalls += 1;
        },
      },
      keyboard: {
        addKey: (_code: number): MockKey => {
          const key = new MockKey();
          this.createdKeys.push(key);
          return key;
        },
        resetKeys: (): void => {},
      },
    });

    public readonly game = {
      canvas: this.canvasTarget,
    };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase, MockDomTarget, MockCanvas2DContext };
});

type MockSceneInstance = InstanceType<typeof MockSceneBase>;
type MockEventEmitter = MockSceneInstance['events'];
type MockTextureManager = MockSceneInstance['textures'];
type MockBitmapFontCache = MockSceneInstance['cache']['bitmapFont'];
type MockGraphics = MockSceneInstance['createdGraphics'][number];
type MockImage = MockSceneInstance['createdImages'][number];
type MockText = MockSceneInstance['createdTexts'][number];
type MockBitmapText = MockSceneInstance['createdBitmapTexts'][number];
type MockDomTarget = InstanceType<typeof MockDomTarget>;
type MockCanvas2DContext = InstanceType<typeof MockCanvas2DContext>;

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: {
        GAME_OUT: 'gameout',
      },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          R: 82,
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
    Scenes: {
      Events: {
        SHUTDOWN: 'shutdown',
        DESTROY: 'destroy',
      },
    },
  },
}));

import {
  CameraShakeController,
  MAX_SHAKE_PX,
  MAX_TRAUMA_PER_SEC,
  SHAKE_IMPULSE_PRESETS,
} from '../src/game/cameraShake.ts';
import {
  AshtideScene,
  DAMAGE_CRIT_FONT_KEY,
  DAMAGE_NORMAL_FONT_KEY,
  STATIC_HIGHWAY_TEXTURE_KEY,
  computeAsherBarLayout,
  formatLockSeconds,
  quantizeHudPercent,
} from '../src/game/AshtideScene.ts';

// Narrow structural inspection view for white-box scene verification without `any`
interface SceneTestAccess {
  sim: SimState;
  hitstopMs: number;
  visualTimeMs: number;
  aimX: number;
  aimY: number;
  cameraShake: CameraShakeController;
  worldGfx: MockGraphics;
  fxGfx: MockGraphics;
  hudGfx: MockGraphics;
  overlayGfx: MockGraphics;
  heatStatusLabel: MockText;
  overheatReticleLabel: MockText;
  damageNormalPool: Array<{
    text: MockBitmapText;
    active: boolean;
    elapsedMs: number;
    durationMs: number;
    startX: number;
    startY: number;
    vx: number;
    risePx: number;
    isCrit: boolean;
  }>;
  damageCritPool: Array<{
    text: MockBitmapText;
    active: boolean;
    elapsedMs: number;
    durationMs: number;
    startX: number;
    startY: number;
    vx: number;
    risePx: number;
    isCrit: boolean;
  }>;
  upgradeCardSlots: unknown[];
  blastBands: Array<{
    active: boolean;
    startY: number;
    endY: number;
    leftX: number;
    rightX: number;
    elapsedMs: number;
    lifeMs: number;
  }>;
  impactRings: Array<{ active: boolean; endRadius: number }>;
  visualFlashMap: Map<number, { remainingMs: number; totalMs: number; isCrit: boolean }>;
  lastAsherBounds: Map<number, { x: number; y: number; radius: number }>;
  hitNumberStreak: Map<number, { count: number; lastTimeMs: number }>;
  hpTrailMap: Map<number, { ratio: number; holdMs: number }>;
  events: MockEventEmitter;
  input: MockEventEmitter;
  textures: MockTextureManager;
  cache: { bitmapFont: MockBitmapFontCache };
  createdGraphics: MockGraphics[];
  createdImages: MockImage[];
  createdTexts: MockText[];
  createdBitmapTexts: MockBitmapText[];
  createdKeys: Array<{ listenerCount(event: string): number }>;
  particles: Array<{ active: boolean }>;
  disableContextMenuCalls: number;
  scrollX: number;
  scrollY: number;
  canvasTarget: MockDomTarget;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  spawnDamageNumber(
    targetId: number,
    fallbackX: number,
    fallbackY: number,
    damage: number,
    isCrit: boolean,
  ): void;
  updateVisualEffects(dtMs: number, freezeHitFlash?: boolean): void;
  renderWorld(): void;
  renderHud(): void;
  renderOverlays(): void;
  drawAsher(g: MockGraphics, asher: Asher): void;
}

function asAccess(scene: AshtideScene): SceneTestAccess {
  return scene as unknown as SceneTestAccess;
}

function makeMockAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 101,
    kind: 'ash_crawler',
    name: '蠕行灰者',
    archetype: 'crawler',
    x: 270,
    y: 200,
    vx: 0,
    vy: 58,
    radius: 17,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 58,
    contactDamage: 12,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

let mockWindow: MockDomTarget;
let mockDocument: MockDomTarget & {
  hidden: boolean;
  createElement: (tag: string) => {
    width: number;
    height: number;
    getContext: (kind: string) => MockCanvas2DContext | null;
  };
};
let origWindow: unknown;
let origDocument: unknown;

beforeEach(() => {
  origWindow = (globalThis as Record<string, unknown>).window;
  origDocument = (globalThis as Record<string, unknown>).document;

  mockWindow = new MockDomTarget();
  mockDocument = Object.assign(new MockDomTarget(), {
    hidden: false,
    createElement: (_tag: string) => ({
      width: 0,
      height: 0,
      getContext: (kind: string): MockCanvas2DContext | null =>
        kind === '2d' ? new MockCanvas2DContext() : null,
    }),
  });

  (globalThis as Record<string, unknown>).window = mockWindow;
  (globalThis as Record<string, unknown>).document = mockDocument;
});

afterEach(() => {
  if (origWindow === undefined) {
    delete (globalThis as Record<string, unknown>).window;
  } else {
    (globalThis as Record<string, unknown>).window = origWindow;
  }
  if (origDocument === undefined) {
    delete (globalThis as Record<string, unknown>).document;
  } else {
    (globalThis as Record<string, unknown>).document = origDocument;
  }
});

describe('Defect #3: CameraShakeController anti-motion-sickness & budget contract', () => {
  it('enforces exact preset magnitudes, MAX_SHAKE_PX cap, and directional damped impulse without circular rotation', () => {
    expect(MAX_SHAKE_PX).toBe(6.5);
    expect(SHAKE_IMPULSE_PRESETS.crit.magnitude).toBe(2.2);
    expect(SHAKE_IMPULSE_PRESETS.kill.magnitude).toBe(3.0);
    expect(SHAKE_IMPULSE_PRESETS.crit_kill.magnitude).toBe(4.2);
    expect(SHAKE_IMPULSE_PRESETS.overheat.magnitude).toBe(2.0);
    expect(SHAKE_IMPULSE_PRESETS.boss_spawn.magnitude).toBe(4.5);
    expect(SHAKE_IMPULSE_PRESETS.turret_hit.magnitude).toBe(5.8);
    expect(SHAKE_IMPULSE_PRESETS.overheat_blast.magnitude).toBe(6.5);

    const shake = new CameraShakeController();
    shake.trigger('crit', 0); // strictly along +X axis

    const samples: Array<{ x: number; y: number }> = [];
    for (let t = 0; t <= 240; t += 16) {
      const off = shake.sample(t === 0 ? 0 : 16, false);
      samples.push(off);
      expect(Math.hypot(off.x, off.y)).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
      // Primary axis dominates; orthogonal component stays tiny (linear recoil, never circular Lissajous)
      if (Math.abs(off.x) > 0.05) {
        expect(Math.abs(off.y)).toBeLessThanOrEqual(Math.abs(off.x) * 0.2 + 1e-6);
      }
    }

    // Verify zero angular momentum (cross product between consecutive vectors is ~0, not spinning!)
    for (let i = 1; i < samples.length; i += 1) {
      const prev = samples[i - 1]!;
      const curr = samples[i]!;
      const cross = Math.abs(prev.x * curr.y - prev.y * curr.x);
      expect(cross).toBeLessThan(1e-4);
    }

    // Must settle cleanly to exact zero within 220ms
    const settled = shake.sample(16, false);
    expect(settled).toEqual({ x: 0, y: 0 });
    expect(shake.getActivePulseCount()).toBe(0);
  });

  it('compresses rapid high-frequency kills via 1-second trauma budget and never exceeds MAX_SHAKE_PX', () => {
    const shake = new CameraShakeController();
    const applied: number[] = [];

    for (let i = 0; i < 16; i += 1) {
      const amp = shake.trigger('kill', -Math.PI / 2);
      applied.push(amp);
      const off = shake.sample(25, false);
      expect(Math.hypot(off.x, off.y)).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
    }

    expect(applied[0]!).toBeCloseTo(3.0, 2);
    // Later rapid kills within the same second are compressed dramatically
    expect(applied[applied.length - 1]!).toBeLessThan(applied[0]! * 0.4);
    expect(shake.getTraumaBudgetUsed()).toBeLessThanOrEqual(MAX_TRAUMA_PER_SEC + 1e-6);

    // After 1 second of calm, budget recovers cleanly
    shake.sample(1100, false);
    expect(shake.getTraumaBudgetUsed()).toBe(0);
    expect(shake.trigger('kill', -Math.PI / 2)).toBeCloseTo(3.0, 2);
  });

  it('returns strict {x:0, y:0} when suspended (hitstop/upgrade/end) and clears immediately on reset()', () => {
    const shake = new CameraShakeController();
    shake.trigger('overheat_blast', Math.PI / 2);

    // Suspended frames MUST emit exact zero without burning out the impulse during hitstop
    expect(shake.sample(16, true)).toEqual({ x: 0, y: 0 });
    expect(shake.sample(24, true)).toEqual({ x: 0, y: 0 });

    // Resuming after hitstop still delivers the crisp damped punch
    const postHitstop = shake.sample(0, false);
    expect(Math.hypot(postHitstop.x, postHitstop.y)).toBeGreaterThan(2.5);
    expect(Math.hypot(postHitstop.x, postHitstop.y)).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);

    // reset() zeroes immediately
    shake.reset();
    expect(shake.sample(16, false)).toEqual({ x: 0, y: 0 });
    expect(shake.getActivePulseCount()).toBe(0);
    expect(shake.getTraumaBudgetUsed()).toBe(0);
  });

  it('handles non-finite and negative inputs defensively without NaN', () => {
    const shake = new CameraShakeController();
    expect(shake.addImpulse(Number.NaN, 0)).toBe(0);
    expect(shake.addImpulse(-3, 0)).toBe(0);
    expect(shake.addImpulse(0, Number.POSITIVE_INFINITY)).toBe(0);
    expect(shake.sample(Number.NaN, false)).toEqual({ x: 0, y: 0 });
    expect(shake.sample(-50, false)).toEqual({ x: 0, y: 0 });
    shake.addImpulse(50, Number.NaN, 9999);
    const out = shake.sample(0, false);
    expect(Number.isFinite(out.x)).toBe(true);
    expect(Number.isFinite(out.y)).toBe(true);
    expect(Math.hypot(out.x, out.y)).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
  });

  it('delivers full peak recoil on first unsuspended 16ms/27ms frame without zero-crossing blind spot, while expiring on large dt', () => {
    const shake60 = new CameraShakeController();
    shake60.trigger('overheat_blast', Math.PI / 2);
    const first60 = shake60.sample(16.67, false);
    expect(Math.hypot(first60.x, first60.y)).toBeCloseTo(6.5, 2);

    const shakeHitch = new CameraShakeController();
    shakeHitch.trigger('overheat_blast', Math.PI / 2);
    // 27ms previously landed right on cos(58 * 0.027) ≈ 0 (zero-crossing blind spot)
    const first27 = shakeHitch.sample(27, false);
    expect(Math.hypot(first27.x, first27.y)).toBeCloseTo(6.5, 2);

    // Next frame advances cleanly along damped cosine and settles within duration
    const second = shakeHitch.sample(16, false);
    expect(Math.hypot(second.x, second.y)).toBeLessThan(6.5);

    // Large dt >= durationMs still expires immediately
    const shakeSkip = new CameraShakeController();
    shakeSkip.trigger('kill', Math.PI / 2);
    expect(shakeSkip.sample(1100, false)).toEqual({ x: 0, y: 0 });
    expect(shakeSkip.getActivePulseCount()).toBe(0);
  });
});

describe('Defect #1: BitmapFont damage pools, zero runtime style switching, top-bar clamp & HUD throttling', () => {
  it('bakes two BitmapFonts once, splits damage pools 36+16 with zero style switching, and survives restart without duplicate registration', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    expect(s.textures.exists(DAMAGE_NORMAL_FONT_KEY)).toBe(true);
    expect(s.textures.exists(DAMAGE_CRIT_FONT_KEY)).toBe(true);
    expect(s.cache.bitmapFont.exists(DAMAGE_NORMAL_FONT_KEY)).toBe(true);
    expect(s.cache.bitmapFont.exists(DAMAGE_CRIT_FONT_KEY)).toBe(true);
    expect(s.damageNormalPool.length).toBe(36);
    expect(s.damageCritPool.length).toBe(16);

    // Every normal slot uses normal font at depth 35; every crit slot uses crit font at depth 37
    for (const slot of s.damageNormalPool) {
      expect(slot.text.font).toBe(DAMAGE_NORMAL_FONT_KEY);
      expect(slot.text.depth).toBe(35);
    }
    for (const slot of s.damageCritPool) {
      expect(slot.text.font).toBe(DAMAGE_CRIT_FONT_KEY);
      expect(slot.text.depth).toBe(37);
    }

    const canvasAddCountBeforeRestart = s.textures.addCanvasCalls;
    const fontAddCountBeforeRestart = s.cache.bitmapFont.addCalls;

    // Interleaved normal & crit spawns never mutate font/color/stroke
    for (let i = 0; i < 45; i += 1) {
      s.spawnDamageNumber(1, 270, 260, i % 3 === 0 ? 96 : 24, i % 3 === 0);
    }
    expect(s.damageNormalPool.some((slot) => slot.active && slot.text.text === '24')).toBe(true);
    expect(s.damageCritPool.some((slot) => slot.active && slot.text.text === '96!')).toBe(true);

    // Restarting scene reuses existing BitmapFonts without re-adding
    s.events.emit('shutdown');
    scene.create();
    expect(s.textures.addCanvasCalls).toBe(canvasAddCountBeforeRestart);
    expect(s.cache.bitmapFont.addCalls).toBe(fontAddCountBeforeRestart);

    // Verify baked glyph xAdvance provides > 0.5 * strokeWidth separation so neighbor strokes never bite into prior glyph fill
    interface FontCacheInspect {
      readonly data: {
        readonly chars: Record<number, { readonly xAdvance: number; readonly width: number }>;
      };
    }
    const critEntry = s.cache.bitmapFont.get(DAMAGE_CRIT_FONT_KEY) as FontCacheInspect;
    const digit4 = critEntry.data.chars['4'.charCodeAt(0)]!;
    // Mock measureText('4') at 40px = Math.round(40 * 0.62) = 25; 7px stroke half = 3.5 -> xAdvance must be >= 29
    expect(digit4.xAdvance).toBeGreaterThanOrEqual(29);

    // Non-finite damage safely formats as '0' instead of 'NaN'
    s.spawnDamageNumber(555, 270, 300, Number.NaN, false);
    expect(s.damageNormalPool.some((slot) => slot.active && slot.text.text === '0')).toBe(true);
  });

  it('gracefully registers fallback BitmapFonts when canvas.getContext(2d) returns null', () => {
    mockDocument.createElement = (_tag: string) => ({
      width: 0,
      height: 0,
      getContext: (): MockCanvas2DContext | null => null,
    });

    const scene = new AshtideScene();
    const s = asAccess(scene);
    expect(() => scene.create()).not.toThrow();
    expect(s.textures.exists(DAMAGE_NORMAL_FONT_KEY)).toBe(true);
    expect(s.textures.exists(DAMAGE_CRIT_FONT_KEY)).toBe(true);
    expect(s.cache.bitmapFont.exists(DAMAGE_NORMAL_FONT_KEY)).toBe(true);
    expect(s.cache.bitmapFont.exists(DAMAGE_CRIT_FONT_KEY)).toBe(true);
    expect(s.damageNormalPool.length).toBe(36);
    expect(s.damageCritPool.length).toBe(16);
  });

  it('clamps floating damage safely below top HUD bar (normal >= 84, crit >= 94) and prevents vertical catch-up / top-wall overlap', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    // Spawn near top of road (y = 82) for both normal and crit
    s.spawnDamageNumber(7, 270, 82, 24, false);
    s.spawnDamageNumber(8, 270, 82, 88, true);

    for (let step = 0; step < 35; step += 1) {
      s.updateVisualEffects(16, false);
      for (const slot of s.damageNormalPool) {
        if (slot.active) {
          expect(slot.text.y).toBeGreaterThanOrEqual(84);
        }
      }
      for (const slot of s.damageCritPool) {
        if (slot.active) {
          expect(slot.text.y).toBeGreaterThanOrEqual(94);
        }
      }
    }

    // Top-wall pile-up check: hit #1 pinned at top clamp; hit #2 spawned near same anchor must fan out horizontally instead of rising directly onto hit #1
    const topScene = new AshtideScene();
    const ts = asAccess(topScene);
    topScene.create();
    ts.spawnDamageNumber(30, 270, 86, 24, false);
    const top1 = ts.damageNormalPool.find((slot) => slot.active)!;
    ts.visualTimeMs += 120;
    ts.updateVisualEffects(120, false);
    ts.spawnDamageNumber(31, 270, 112, 24, false);
    const top2 = ts.damageNormalPool.find((slot) => slot.active && slot !== top1)!;
    ts.visualTimeMs += 180;
    ts.updateVisualEffects(180, false);
    const topDx = Math.abs(top2.text.x - top1.text.x);
    const topDy = Math.abs(top2.text.y - top1.text.y);
    expect(topDx >= 46 || topDy >= 28).toBe(true);

    // Overlap check: spawn hit #1, advance 300ms (past legacy 240ms window, still < 520 * 0.85 = 442ms)
    const scene2 = new AshtideScene();
    const s2 = asAccess(scene2);
    scene2.create();

    s2.spawnDamageNumber(99, 270, 320, 24, false);
    const firstSlot = s2.damageNormalPool.find((slot) => slot.active)!;
    s2.visualTimeMs += 300;
    s2.updateVisualEffects(300, false);
    expect(firstSlot.active).toBe(true);
    const firstX = firstSlot.text.x;
    const firstY = firstSlot.text.y;

    // Spawn second hit right where the risen first slot currently sits
    s2.spawnDamageNumber(100, firstX, firstY, 48, true);
    const secondSlot = s2.damageCritPool.find((slot) => slot.active)!;
    const dx = Math.abs(secondSlot.text.x - firstX);
    const dy = Math.abs(secondSlot.text.y - firstY);
    expect(dx >= 56 || dy >= 36).toBe(true);
  });

  it('quantizes heat/overheat HUD percentages in 2% steps and avoids 0.0s lock readout on final frames', () => {
    expect(quantizeHudPercent(0)).toBe(0);
    expect(quantizeHudPercent(100)).toBe(100);
    expect(quantizeHudPercent(50.4)).toBe(50);
    expect(quantizeHudPercent(51.9)).toBe(50);
    expect(quantizeHudPercent(52.0)).toBe(52);
    expect(formatLockSeconds(1)).toBe('0.1');
    expect(formatLockSeconds(2)).toBe('0.1');
    expect(formatLockSeconds(60)).toBe('1.0');

    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    s.renderHud();
    const initialCalls = s.heatStatusLabel.setTextCalls;
    // Small fractional changes within the same 2% bucket should NOT rebuild Canvas2D text
    s.sim.turret.heat = 40.0;
    s.renderHud();
    const callsAt40 = s.heatStatusLabel.setTextCalls;
    expect(callsAt40).toBe(initialCalls + 1);

    s.sim.turret.heat = 40.6;
    s.renderHud();
    s.sim.turret.heat = 41.4;
    s.renderHud();
    expect(s.heatStatusLabel.setTextCalls).toBe(callsAt40);

    // Crossing into 42% triggers a single update
    s.sim.turret.heat = 42.1;
    s.renderHud();
    expect(s.heatStatusLabel.setTextCalls).toBe(callsAt40 + 1);

    // Final 1 tick of overheat extra lock displays 0.1s, never 0.0s
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 60;
    s.sim.turret.overheatExtraLockTicks = 1;
    s.renderHud();
    s.renderWorld();
    expect(s.heatStatusLabel.text).toContain('0.1s');
    expect(s.heatStatusLabel.text).not.toContain('0.0s');
    expect(s.overheatReticleLabel.text).toContain('0.1s');
    expect(s.overheatReticleLabel.text).not.toContain('0.0s');

    // Overheat reticle percentage is also throttled in 2% steps
    s.sim.turret.overheatExtraLockTicks = 0;
    // unlockRatio = 0.25 -> coolProgress = (heat/100 - 0.25) / 0.75
    // heat = 70 -> coolProgress = 60.0%
    s.sim.turret.heat = 70.0;
    s.renderWorld();
    const reticleCallsAt60 = s.overheatReticleLabel.setTextCalls;
    expect(s.overheatReticleLabel.text).toBe('过热 60%');
    // heat = 70.8 -> coolProgress = 61.07% -> still in 60% bucket -> 0 extra setText
    s.sim.turret.heat = 70.8;
    s.renderWorld();
    expect(s.overheatReticleLabel.setTextCalls).toBe(reticleCallsAt60);
    // heat = 72.0 -> coolProgress = 62.67% -> crosses into 62% bucket -> +1 setText
    s.sim.turret.heat = 72.0;
    s.renderWorld();
    expect(s.overheatReticleLabel.setTextCalls).toBe(reticleCallsAt60 + 1);
    expect(s.overheatReticleLabel.text).toBe('过热 62%');
  });
});

describe('Defect #2: Static highway baking & zero 101-seg arc/circle/roundedRect Graphics calls per frame', () => {
  it('bakes static highway texture once, destroys tmpGfx, reuses on restart, and emits zero expensive arc/circle/roundedRect calls in combat/overlay frames', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    expect(s.textures.exists(STATIC_HIGHWAY_TEXTURE_KEY)).toBe(true);
    expect(s.textures.generateTextureCalls).toBe(1);
    const highwayImg = s.createdImages.find((img) => img.textureKey === STATIC_HIGHWAY_TEXTURE_KEY);
    expect(highwayImg).toBeDefined();
    expect(highwayImg?.x).toBe(0);
    expect(highwayImg?.y).toBe(0);
    expect(highwayImg?.originX).toBe(0);
    expect(highwayImg?.originY).toBe(0);
    expect(highwayImg?.depth).toBe(0);
    // The temporary graphics used to bake the static highway must be destroyed
    expect(s.createdGraphics.some((g) => g.destroyed && g.generatedTextures.length === 1)).toBe(true);

    // Populate active battlefield with all visual elements (Boss with shield, sprinter, armored, crawler, projectiles, overheated turret, steam, impact rings)
    s.sim.ashers = [
      makeMockAsher({ id: 1, archetype: 'warden', isBoss: true, radius: 28, y: 180, shield: 120, maxShield: 120 }),
      makeMockAsher({ id: 2, archetype: 'sprinter', radius: 14, x: 140, y: 260 }),
      makeMockAsher({ id: 3, archetype: 'armored', radius: 20, x: 380, y: 310, armor: 15 }),
      makeMockAsher({ id: 4, archetype: 'crawler', radius: 17, x: 220, y: 360 }),
    ];
    s.sim.projectiles = [
      {
        id: 50,
        weaponId: 'autocannon',
        x: 270,
        y: 520,
        prevX: 270,
        prevY: 540,
        vx: 0,
        vy: -940,
        radius: 5,
        damage: 24,
        baseDamage: 24,
        isCrit: true,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 10,
      },
    ];
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 72;
    s.consumeSimEvents([
      {
        type: 'overheat',
        tick: 10,
        entered: true,
      },
      {
        type: 'kill',
        tick: 10,
        targetId: 999,
        kind: 'ash_crawler',
        x: 250,
        y: 400,
        radius: 17,
        angle: -Math.PI / 2,
        overkillDamage: 5,
        isCrit: true,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
    ]);

    s.renderWorld();
    s.renderHud();

    for (const gfx of [s.worldGfx, s.fxGfx, s.hudGfx]) {
      expect(gfx.fillCircleCalls).toBe(0);
      expect(gfx.strokeCircleCalls).toBe(0);
      expect(gfx.arcCalls).toBe(0);
      expect(gfx.fillRoundedRectCalls).toBe(0);
      expect(gfx.strokeRoundedRectCalls).toBe(0);
    }

    // Check sightline merged into a single beginPath + strokePath when road is empty
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.renderWorld();
    // worldGfx only draws sightline (1 path) + turret (swivel base disk + ring + 2 barrel rects + cap disk + ring + LED disk + heat trough arc = 8 paths)
    // Legacy unmerged sightline alone was 21 paths (total ~29+). Merged must be well below 15.
    expect(s.worldGfx.beginPathCalls).toBeLessThan(15);

    // Upgrade & End overlays also avoid 101-seg roundedRect allocations
    s.sim.phase = 'upgrade';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '强化1', category: '炮体改造', summary: '测试效果' },
      { id: 'c2', name: '强化2', category: '弹道附加', summary: '测试效果' },
      { id: 'c3', name: '强化3', category: '生存', summary: '测试效果' },
      { id: 'c4', name: '强化4', category: '潮汐', summary: '测试效果' },
    ];
    s.renderOverlays();
    expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
    expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);

    // Verify asymmetric 8px accent stripe preserves full rTL=8 corner (starts at UPGRADE_CARD_X+8 = 56, NOT clamped to 52)
    // and no rounded rect path emits a duplicate closing vertex right before closePath()
    const ops = s.overlayGfx.ops;
    let accentStripeCount = 0;
    let pathStart: readonly number[] | null = null;
    let prevPt: readonly number[] | null = null;
    for (let i = 0; i < ops.length; i += 1) {
      const op = ops[i]!;
      if (op.op === 'moveTo') {
        pathStart = op.args;
        prevPt = op.args;
      } else if (op.op === 'lineTo') {
        if (prevPt !== null) {
          const segLen = Math.hypot(op.args[0]! - prevPt[0]!, op.args[1]! - prevPt[1]!);
          expect(segLen).toBeGreaterThan(1e-5);
        }
        prevPt = op.args;
      } else if (op.op === 'closePath' && pathStart !== null && prevPt !== null) {
        const closeLen = Math.hypot(pathStart[0]! - prevPt[0]!, pathStart[1]! - prevPt[1]!);
        expect(closeLen).toBeGreaterThan(1e-5);
        // Card left stripe has moveTo(56, cardY) and immediately descends along x=56 (width 8, tl=8, tr=0)
        if (Math.abs(pathStart[0]! - 56) < 1e-4 && ops[i - 1]?.op === 'lineTo') {
          accentStripeCount += 1;
        }
      }
    }
    expect(accentStripeCount).toBeGreaterThanOrEqual(4);

    // Restart reuses baked static highway texture
    s.events.emit('shutdown');
    scene.create();
    expect(s.textures.generateTextureCalls).toBe(1);
  });
});

describe('Defect #3 (Scene integration): No shake on fire/non-crit hit, zero shake in hitstop/overlay, hitstop preserves hit flash', () => {
  it('does not shake on fire or non-crit hit, freezes hit flash and camera during hitstop, and zeroes shake on upgrade/end', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    // Regular fire and non-crit hit must produce zero shake
    s.consumeSimEvents([
      {
        type: 'fire',
        tick: 1,
        weaponId: 'autocannon',
        muzzleX: 270,
        muzzleY: 826,
        angle: -Math.PI / 2,
        heatRatio: 0.1,
      },
      {
        type: 'hit',
        tick: 1,
        targetId: 42,
        x: 270,
        y: 300,
        damage: 24,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 24,
        armorMitigated: 0,
        hardness: 0.5,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 36,
      },
    ]);
    // Hit triggered 40ms hitstop and 36ms armored flash
    expect(s.hitstopMs).toBe(40);
    expect(s.visualFlashMap.get(42)?.remainingMs).toBe(36);

    // Advance two frames during hitstop (16ms + 16ms = 32ms): flash MUST remain 100% full (36ms) and camera scroll MUST be (0,0)
    scene.update(16, 16);
    expect(s.visualFlashMap.get(42)?.remainingMs).toBe(36);
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);

    scene.update(32, 16);
    expect(s.visualFlashMap.get(42)?.remainingMs).toBe(36);
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);

    // Final hitstop frame (remaining 8ms -> 0): flash STILL frozen at 36ms!
    scene.update(48, 16);
    expect(s.hitstopMs).toBe(0);
    expect(s.visualFlashMap.get(42)?.remainingMs).toBe(36);
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);

    // Next frame after hitstop ends: flash begins decaying cleanly
    scene.update(64, 16);
    expect(s.visualFlashMap.get(42)?.remainingMs).toBeCloseTo(20, 1);
    // And since only fire + non-crit hit occurred, camera still did NOT shake!
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);

    // Trigger high-value shake, verify active movement, then switch to upgrade -> immediately zeroes
    s.consumeSimEvents([
      {
        type: 'overheat_blast',
        tick: 10,
        x: 270,
        y: DEFENSE_LINE_Y,
        radius: 260,
        hitCount: 3,
      },
    ]);
    scene.update(80, 16);
    expect(Math.hypot(s.scrollX, s.scrollY)).toBeGreaterThan(0.5);
    expect(Math.hypot(s.scrollX, s.scrollY)).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);

    s.sim.phase = 'upgrade';
    scene.update(96, 16);
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);
  });

  it('coalesces same-tick crit+kill and overheat+overheat_blast+kills into a single strongest directional pulse', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    // Single crit kill emits both hit(isCrit=true) and kill(isCrit=true) in one tick -> must only trigger ONE crit_kill (4.2) pulse
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 5,
        targetId: 10,
        x: 270,
        y: 300,
        damage: 80,
        isCrit: true,
        shieldDamage: 0,
        hpDamage: 80,
        armorMitigated: 0,
        hardness: 0,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 80,
      },
      {
        type: 'kill',
        tick: 5,
        targetId: 10,
        kind: 'ash_crawler',
        x: 270,
        y: 300,
        radius: 17,
        angle: -Math.PI / 2,
        overkillDamage: 20,
        isCrit: true,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
    ]);
    expect(s.cameraShake.getActivePulseCount()).toBe(1);
    expect(s.cameraShake.getTraumaBudgetUsed()).toBeCloseTo(4.2, 2);

    // Overheat + overheat_blast + multi-kill in one tick -> coalesces to ONE overheat_blast (6.5) pulse
    s.cameraShake.reset();
    s.consumeSimEvents([
      { type: 'overheat', tick: 6, entered: true },
      {
        type: 'kill',
        tick: 6,
        targetId: 11,
        kind: 'ash_crawler',
        x: 100,
        y: 650,
        radius: 17,
        angle: -Math.PI / 2,
        overkillDamage: 10,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
      {
        type: 'overheat_blast',
        tick: 6,
        x: 270,
        y: DEFENSE_LINE_Y,
        radius: 260,
        hitCount: 4,
      },
    ]);
    expect(s.cameraShake.getActivePulseCount()).toBe(1);
    expect(s.cameraShake.getTraumaBudgetUsed()).toBeCloseTo(6.5, 2);
  });
});

describe('Defect #6: overheat_blast full-road-width horizontal blast band alignment', () => {
  it('spawns a full-width [ROAD_LEFT, ROAD_RIGHT] BlastBandEffect reaching exact sim top edge Math.max(TOP_ENGAGE_Y, ev.y - ev.radius)', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    const blastRadius = 260;
    s.consumeSimEvents([
      {
        type: 'overheat_blast',
        tick: 20,
        x: 270,
        y: DEFENSE_LINE_Y,
        radius: blastRadius,
        hitCount: 5,
      },
    ]);

    const activeBand = s.blastBands.find((b) => b.active);
    expect(activeBand).toBeDefined();
    expect(activeBand?.leftX).toBe(ROAD_LEFT);
    expect(activeBand?.rightX).toBe(ROAD_RIGHT);
    expect(activeBand?.startY).toBe(DEFENSE_LINE_Y);
    expect(activeBand?.endY).toBe(Math.max(TOP_ENGAGE_Y, DEFENSE_LINE_Y - blastRadius));
    // Must not spawn misleading large circular rings for overheat_blast
    expect(s.impactRings.some((r) => r.active && r.endRadius >= blastRadius * 0.5)).toBe(false);

    // Advance band to peak arrival and render: verify full-road-width fillRect & leading line at exact endY
    s.updateVisualEffects(activeBand!.lifeMs * 0.7, false);
    s.renderWorld();
    const fullWidthRects = s.fxGfx.ops.filter(
      (o) =>
        o.op === 'fillRect' &&
        o.args[0] === ROAD_LEFT &&
        o.args[2] === ROAD_RIGHT - ROAD_LEFT,
    );
    expect(fullWidthRects.length).toBeGreaterThanOrEqual(2);

    // Huge blast radius clamps top edge strictly to TOP_ENGAGE_Y
    s.consumeSimEvents([
      {
        type: 'overheat_blast',
        tick: 21,
        x: 270,
        y: DEFENSE_LINE_Y,
        radius: 2000,
        hitCount: 10,
      },
    ]);
    const clampedBand = s.blastBands.find((b) => b.active && b.endY === TOP_ENGAGE_Y);
    expect(clampedBand).toBeDefined();
  });
});

describe('Defect #10: Boss & entering asher HP/shield bars never clipped behind top HUD bar (y=0..66)', () => {
  it('places emerging Boss and top-entering asher HP/shield bars below the body with top edge >= 70, switching to overhead once clear', () => {
    // Boss (r = 28) with shield emerging from top HUD bar
    for (const bossY of [40, 55, 74, 100, 120]) {
      const layout = computeAsherBarLayout(bossY, 28, true, true);
      expect(layout.visible).toBe(true);
      expect(layout.flippedBelow).toBe(true);
      expect(layout.topEdge).toBeGreaterThanOrEqual(70);
      expect(layout.shY).not.toBeNull();
      expect(layout.shY! - 1).toBeGreaterThanOrEqual(70);
      expect(layout.barY - 1.5).toBeGreaterThanOrEqual(70);
      // Positioned cleanly below Boss body (not occluding Boss center)
      expect(layout.barY).toBeGreaterThanOrEqual(bossY + 28 + 8);
    }

    // Boss unshielded emerging at y = 50 -> exact below formula asher.y + r + 8
    const bossNoShield = computeAsherBarLayout(50, 28, true, false);
    expect(bossNoShield.visible).toBe(true);
    expect(bossNoShield.flippedBelow).toBe(true);
    expect(bossNoShield.barY).toBe(50 + 28 + 8);
    expect(bossNoShield.topEdge).toBeGreaterThanOrEqual(70);

    // Boss clear of top bar (y = 140) -> standard overhead placement
    const bossClear = computeAsherBarLayout(140, 28, true, true);
    expect(bossClear.visible).toBe(true);
    expect(bossClear.flippedBelow).toBe(false);
    expect(bossClear.barY).toBe(140 - 28 - 20);
    expect(bossClear.topEdge).toBeGreaterThanOrEqual(70);

    // Regular crawler (r = 17) entering top at y = 60 -> flipped below, >= 70
    const crawlerTop = computeAsherBarLayout(60, 17, false, false);
    expect(crawlerTop.visible).toBe(true);
    expect(crawlerTop.flippedBelow).toBe(true);
    expect(crawlerTop.topEdge).toBeGreaterThanOrEqual(70);

    // Offscreen newly spawned Boss (y = -28, r = 28) hidden behind top HUD -> does not draw floating ghost bar
    const bossHidden = computeAsherBarLayout(-28, 28, true, true);
    expect(bossHidden.visible).toBe(false);
    expect(bossHidden.topEdge).toBeGreaterThanOrEqual(70);

    // Verify drawAsher actually draws every bar rect strictly at y >= 70 for emerging Boss
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();
    const boss = makeMockAsher({
      id: 77,
      archetype: 'warden',
      isBoss: true,
      radius: 28,
      x: 270,
      y: 52,
      hp: 500,
      maxHp: 500,
      shield: 200,
      maxShield: 200,
    });
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, boss);
    // Bar backing rects have width = barW + 3 = max(36, 28*2.25) + 3 = 66
    const barRects = s.worldGfx.ops.filter(
      (o) => o.op === 'fillRect' && o.args[2]! >= 60,
    );
    expect(barRects.length).toBeGreaterThanOrEqual(4);
    for (const rect of barRects) {
      expect(rect.args[1]!).toBeGreaterThanOrEqual(70);
    }
  });
});

describe('Defect #8: Scene SHUTDOWN/DESTROY lifecycle cleanup without listener or reference leaks', () => {
  it('replaces disableContextMenu with removable canvas listener, deduplicates SHUTDOWN/DESTROY, and clears all pools and maps across repeated restarts', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);

    for (let cycle = 0; cycle < 5; cycle += 1) {
      scene.create();

      // Never uses Phaser's leaky anonymous disableContextMenu()
      expect(s.disableContextMenuCalls).toBe(0);

      // Exactly 1 listener of each DOM type, scene lifecycle event, and Phaser input event while active
      expect(mockWindow.count('blur')).toBe(1);
      expect(mockWindow.count('pointercancel')).toBe(1);
      expect(mockDocument.count('visibilitychange')).toBe(1);
      expect(s.canvasTarget.count('contextmenu')).toBe(1);
      expect(s.events.listenerCount('shutdown')).toBe(1);
      expect(s.events.listenerCount('destroy')).toBe(1);
      expect(s.input.listenerCount('pointermove')).toBe(1);
      expect(s.input.listenerCount('pointerdown')).toBe(1);
      expect(s.input.listenerCount('pointerup')).toBe(1);
      expect(s.input.listenerCount('pointerupoutside')).toBe(1);
      expect(s.input.listenerCount('gameout')).toBe(1);

      // Verify canvas contextmenu calls preventDefault()
      let prevented = false;
      s.canvasTarget.dispatch('contextmenu', {
        preventDefault: () => {
          prevented = true;
        },
      });
      expect(prevented).toBe(true);

      // Seed maps so we verify they are actually cleared on shutdown
      s.visualFlashMap.set(1, { remainingMs: 50, totalMs: 50, isCrit: false });
      s.lastAsherBounds.set(1, { x: 100, y: 100, radius: 17 });
      s.hitNumberStreak.set(1, { count: 2, lastTimeMs: 10 });
      s.hpTrailMap.set(1, { ratio: 0.8, holdMs: 50 });

      // Simulate scene.restart() triggering SHUTDOWN
      s.events.emit('shutdown');

      expect(mockWindow.count('blur')).toBe(0);
      expect(mockWindow.count('pointercancel')).toBe(0);
      expect(mockDocument.count('visibilitychange')).toBe(0);
      expect(s.canvasTarget.count('contextmenu')).toBe(0);
      expect(s.events.listenerCount('shutdown')).toBe(0);
      expect(s.events.listenerCount('destroy')).toBe(0);
      expect(s.input.listenerCount('pointermove')).toBe(0);
      expect(s.input.listenerCount('pointerdown')).toBe(0);
      expect(s.input.listenerCount('pointerup')).toBe(0);
      expect(s.input.listenerCount('pointerupoutside')).toBe(0);
      expect(s.input.listenerCount('gameout')).toBe(0);
      for (const key of s.createdKeys) {
        expect(key.listenerCount('down')).toBe(0);
      }

      // Pools and maps must not retain destroyed references
      expect(s.damageNormalPool.length).toBe(0);
      expect(s.damageCritPool.length).toBe(0);
      expect(s.upgradeCardSlots.length).toBe(0);
      expect(s.visualFlashMap.size).toBe(0);
      expect(s.lastAsherBounds.size).toBe(0);
      expect(s.hitNumberStreak.size).toBe(0);
      expect(s.hpTrailMap.size).toBe(0);
    }

    // Re-entering create() directly without a prior SHUTDOWN must NOT wipe freshly created pools or duplicate listeners
    scene.create();
    scene.create();
    expect(s.damageNormalPool.length).toBe(36);
    expect(s.damageCritPool.length).toBe(16);
    expect(s.upgradeCardSlots.length).toBe(4);
    expect(s.particles.length).toBe(220);
    expect(s.impactRings.length).toBe(24);
    expect(s.blastBands.length).toBe(6);
    expect(mockWindow.count('blur')).toBe(1);
    expect(s.canvasTarget.count('contextmenu')).toBe(1);
    expect(s.input.listenerCount('pointerdown')).toBe(1);
    expect(s.events.listenerCount('shutdown')).toBe(1);
    expect(s.events.listenerCount('destroy')).toBe(1);

    // Also verify DESTROY path cleans up identically
    s.events.emit('destroy');
    expect(mockWindow.count('blur')).toBe(0);
    expect(mockWindow.count('pointercancel')).toBe(0);
    expect(mockDocument.count('visibilitychange')).toBe(0);
    expect(s.canvasTarget.count('contextmenu')).toBe(0);
    expect(s.events.listenerCount('shutdown')).toBe(0);
    expect(s.events.listenerCount('destroy')).toBe(0);
    expect(s.input.listenerCount('pointerdown')).toBe(0);
    expect(s.damageNormalPool.length).toBe(0);
    expect(s.damageCritPool.length).toBe(0);
    expect(s.upgradeCardSlots.length).toBe(0);
  });
});

// Keep imported constants referenced cleanly for compile verification
describe('World constants sanity', () => {
  it('matches expected Ashtide portrait playfield dimensions', () => {
    expect(WORLD_WIDTH).toBe(540);
    expect(WORLD_HEIGHT).toBe(960);
    expect(TICK_RATE).toBe(60);
  });
});
