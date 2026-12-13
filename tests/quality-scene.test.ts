import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TICK_RATE,
  TOP_ENGAGE_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  stepSim,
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

const { MockSceneBase, MockDomTarget } = vi.hoisted(() => {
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
    public generateTextureCalls = 0;

    public exists(key: string): boolean {
      return this.keys.has(key);
    }

    public registerGenerated(key: string, width: number, height: number): void {
      this.generateTextureCalls += 1;
      this.keys.set(key, { width, height });
    }

    public remove(key: string): void {
      this.keys.delete(key);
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

    public setScale(_x: number, _y?: number): this {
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
    public displayWidth = 0;
    public displayHeight = 0;
    public destroyed = false;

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

    public setDisplaySize(w: number, h: number): this {
      this.displayWidth = w;
      this.displayHeight = h;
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
    public style: {
      color: string;
      fontSize: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      setStyle: (
        next: { color?: string; fontSize?: string; stroke?: string; strokeThickness?: number },
        _update?: boolean,
      ) => MockText;
    };
    public frame: { source: { resolution: number } };
    public depth = 0;
    public visible = true;
    public alpha = 1;
    public scale = 1;
    public rotation = 0;
    public destroyed = false;
    public setTextCalls = 0;
    public setColorCalls = 0;
    public setFontSizeCalls = 0;
    public setStrokeCalls = 0;
    public setStyleCalls = 0;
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

    public setScale(s: number): this {
      this.scale = s;
      return this;
    }

    public setRotation(r: number): this {
      this.rotation = r;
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

    public setStyle(style: {
      color?: string;
      fontSize?: string;
      stroke?: string;
      strokeThickness?: number;
    }): this {
      this.setStyleCalls += 1;
      if (style.color !== undefined) {
        this.style.color = style.color;
      }
      if (style.fontSize !== undefined) {
        this.style.fontSize = style.fontSize;
      }
      if (style.stroke !== undefined) {
        this.style.stroke = style.stroke;
      }
      if (style.strokeThickness !== undefined) {
        this.style.strokeThickness = style.strokeThickness;
      }
      return this;
    }

    public setLineSpacing(_v: number): this {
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

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly scale = Object.assign(new MockEventEmitter(), {
      width: 540,
      height: 960,
    });
    public readonly textures = new MockTextureManager();
    public readonly createdGraphics: MockGraphics[] = [];
    public readonly createdImages: MockImage[] = [];
    public readonly createdTexts: MockText[] = [];
    public readonly createdKeys: MockKey[] = [];
    public disableContextMenuCalls = 0;
    public scrollX = 0;
    public scrollY = 0;
    public readonly scrollHistory: Array<{ x: number; y: number }> = [];
    public readonly canvasTarget = new MockDomTarget();

    public readonly cameras = {
      main: {
        setBackgroundColor: (_c: string): void => {},
        setViewport: (_x: number, _y: number, _w: number, _h: number): void => {},
        setOrigin: (_x: number, _y?: number): void => {},
        setZoom: (_x: number, _y?: number): void => {},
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

  return { MockSceneBase, MockDomTarget };
});

type MockSceneInstance = InstanceType<typeof MockSceneBase>;
type MockEventEmitter = MockSceneInstance['events'];
type MockTextureManager = MockSceneInstance['textures'];
type MockGraphics = MockSceneInstance['createdGraphics'][number];
type MockImage = MockSceneInstance['createdImages'][number];
type MockText = MockSceneInstance['createdTexts'][number];
type MockDomTarget = InstanceType<typeof MockDomTarget>;

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: {
      Events: {
        RESIZE: 'resize',
      },
    },
    Input: {
      Events: {
        GAME_OUT: 'gameout',
      },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          Q: 81,
          E: 69,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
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
  RenderInterpolationTracker,
  computeRenderAlpha,
  lerpAngleRad,
  lerpScalar,
} from '../src/game/renderInterpolation.ts';
import {
  AshtideScene,
  STATIC_HIGHWAY_TEXTURE_KEY,
  computeAsherBarLayout,
  formatLockSeconds,
  quantizeHudPercent,
} from '../src/game/AshtideScene.ts';
import type { ProceduralSoundEngine } from '../src/audio/index.ts';
import {
  BOSS_DEATH_MAX_CORE_GLOW_ALPHA,
  BOSS_KILL_HITSTOP_MS,
  computeBossVisualRadius,
  type AccessibilitySettings,
  type BossDeathFxController,
  type BossDeathStepFeedback,
  type DamageNumberPool,
  type HitFlashController,
  type HitstopController,
} from '../src/render/index.ts';

// Narrow structural inspection view for white-box scene verification without `any`
interface SceneTestAccess {
  sim: SimState;
  accumulatorMs: number;
  currentRenderAlpha: number;
  hitstopController: HitstopController;
  bossDeathFx: BossDeathFxController;
  lastBossDeathFeedback: BossDeathStepFeedback | null;
  bossInputScratch: {
    tide: number;
    tideTick: number;
    pendingSpawns: unknown[];
    activeBoss: Asher | null;
  };
  hitBatchView: unknown[];
  killBatchView: unknown[];
  hitBatchPool: Array<{ entityRadius: number }>;
  killBatchPool: unknown[];
  breachFlashMs: number;
  breachFlashCooldownMs: number;
  breachFlashPeakScale: number;
  renderInterp: RenderInterpolationTracker;
  visualTimeMs: number;
  aimX: number;
  aimY: number;
  accessibility: AccessibilitySettings;
  audioMuted: boolean;
  soundEngine: ProceduralSoundEngine;
  cameraShake: CameraShakeController;
  damageNumberPool: DamageNumberPool;
  worldGfx: MockGraphics;
  fxGfx: MockGraphics;
  hudGfx: MockGraphics;
  overlayGfx: MockGraphics;
  heatStatusLabel: MockText;
  overheatReticleLabel: MockText;
  audioKeyLabel: MockText;
  upgradeHeader: MockText;
  upgradeSubHint: MockText;
  a11yToastLabel: MockText;
  bannerLabel: MockText;
  sweepCalloutLabel: MockText;
  sweepCalloutTimerMs: number;
  damageAggregator: { readonly pendingCount: number };
  killClusterer: { readonly pendingCount: number };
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
  impactRings: Array<{ active: boolean; endRadius: number; alpha: number }>;
  hordeSpecialFx: {
    getActiveSpitsView(): ReadonlyArray<{
      readonly impactAlpha: number;
      readonly trailAlpha: number;
    }>;
    update(dtMs: number, a11y: AccessibilitySettings): void;
  };
  hitFlashController: HitFlashController;
  hpTrailMap: Map<number, { ratio: number; holdMs: number }>;
  events: MockEventEmitter;
  input: MockEventEmitter;
  textures: MockTextureManager;
  damageNumberRenderer: {
    baseGfx: MockGraphics;
    critGfx: MockGraphics;
    mainTexts: Array<{ obj: MockText }>;
    critBadges: Array<{ obj: MockText }>;
  };
  createdGraphics: MockGraphics[];
  createdImages: MockImage[];
  createdTexts: MockText[];
  createdKeys: Array<{ isDown: boolean; listenerCount(event: string): number }>;
  spaceKey: { isDown: boolean };
  particles: Array<{ active: boolean }>;
  syncAsherByIdIndex(): void;
  disableContextMenuCalls: number;
  scrollX: number;
  scrollY: number;
  canvasTarget: MockDomTarget;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  hasEngageableAsher(): boolean;
  computeHoldFire(): boolean;
  enterUpgradePhase(): void;
  renderWorld(renderAlpha?: number): void;
  renderHud(): void;
  renderOverlays(): void;
  drawAsher(g: MockGraphics, asher: Asher, renderX?: number, renderY?: number): void;
  startNewRun(seed: number): void;
  toggleAudioMute(): void;
  cycleShakeAccessibility(): void;
  cycleFlashAccessibility(): void;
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
let mockDocument: MockDomTarget & { hidden: boolean };
let origWindow: unknown;
let origDocument: unknown;

beforeEach(() => {
  origWindow = (globalThis as Record<string, unknown>).window;
  origDocument = (globalThis as Record<string, unknown>).document;

  mockWindow = new MockDomTarget();
  mockDocument = Object.assign(new MockDomTarget(), {
    hidden: false,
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

describe('Defect #1: Integrated DamageNumberPool + PhaserDamageNumberRenderer, top-HUD clearance & HUD throttling', () => {
  it('renders damage numbers via dev-juice DamageNumberPool with zero top-HUD clipping, zero overlaps, and clean telemetry', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    const targetTop = makeMockAsher({ id: 7, x: 270, y: 92, radius: 17 });
    const targetMid = makeMockAsher({ id: 8, x: 270, y: 260, radius: 17 });
    s.sim.ashers = [targetTop, targetMid];

    // Spawn interleaved normal, armored, and crit hits near top HUD and mid road
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 1,
        targetId: 7,
        x: 270,
        y: 92,
        damage: 24,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 24,
        armorMitigated: 0,
        hardness: 0,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 80,
      },
      {
        type: 'hit',
        tick: 1,
        targetId: 7,
        x: 270,
        y: 92,
        damage: 96,
        isCrit: true,
        shieldDamage: 0,
        hpDamage: 96,
        armorMitigated: 0,
        hardness: 0,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 80,
      },
      {
        type: 'hit',
        tick: 1,
        targetId: 8,
        x: 270,
        y: 260,
        damage: 18,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 18,
        armorMitigated: 6,
        hardness: 0.85,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 36,
      },
    ]);

    // Advance past hitstop & handoff reveal window so all spawned numbers are active
    s.updateVisualEffects(80, 0, 80);
    s.updateVisualEffects(16, 16, 0);
    s.renderWorld();

    const active = s.damageNumberPool.getActive();
    expect(active.length).toBe(3);
    expect(active.some((item) => item.tier === 'crit' && item.text === '96')).toBe(true);
    expect(active.some((item) => item.tier === 'normal' && item.text === '24')).toBe(true);
    expect(active.some((item) => item.tier === 'armored' && item.text === '18')).toBe(true);

    // Every active number (including tall crit plates with 暴击 tab) stays safely below y=66 top HUD bar
    for (let step = 0; step < 30; step += 1) {
      s.updateVisualEffects(16, 16, 0);
      for (const item of s.damageNumberPool.getActive()) {
        const topClearance = item.tier === 'crit' ? 100 : 84;
        expect(item.y).toBeGreaterThanOrEqual(topClearance);
      }
    }

    const telemetry = (mockWindow as unknown as {
      __ashtideTelemetry?: () => { damageOverlaps: number; renderAlpha: number };
    }).__ashtideTelemetry?.();
    expect(telemetry).toBeDefined();
    expect(telemetry?.damageOverlaps).toBe(0);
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
    expect(s.overheatReticleLabel.text).toBe('待冷 60%');
    // heat = 70.8 -> coolProgress = 61.07% -> still in 60% bucket -> 0 extra setText
    s.sim.turret.heat = 70.8;
    s.renderWorld();
    expect(s.overheatReticleLabel.setTextCalls).toBe(reticleCallsAt60);
    // heat = 72.0 -> coolProgress = 62.67% -> crosses into 62% bucket -> +1 setText
    s.sim.turret.heat = 72.0;
    s.renderWorld();
    expect(s.overheatReticleLabel.setTextCalls).toBe(reticleCallsAt60 + 1);
    expect(s.overheatReticleLabel.text).toBe('待冷 62%');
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

    const activeGraphics = s.createdGraphics.filter((g) => !g.destroyed);
    expect(activeGraphics.length).toBeGreaterThanOrEqual(6); // world, fx, hud, overlay + damageNumberRenderer baseGfx/critGfx
    for (const gfx of activeGraphics) {
      expect(gfx.fillCircleCalls).toBe(0);
      expect(gfx.strokeCircleCalls).toBe(0);
      expect(gfx.arcCalls).toBe(0);
      expect(gfx.fillRoundedRectCalls).toBe(0);
      expect(gfx.strokeRoundedRectCalls).toBe(0);
    }

    // Check sightline merged into a single beginPath + strokePath when road is empty
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.tideState.pendingSpawns = [];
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
    // Hit triggered 30ms ashrain normal hitstop (M1-2 turret-calibrated HitstopController) and hitFlashController flash
    expect(s.hitstopController.remainingMs).toBe(30);
    expect(s.hitFlashController.getFlashState('42').active).toBe(true);
    expect(s.hitFlashController.getFlashState('42').progress).toBe(0);

    // Advance two frames during hitstop (16ms + 14ms = 30ms exact): flash MUST remain 100% frozen (progress === 0) and camera scroll MUST be (0,0)
    scene.update(16, 16);
    expect(s.hitFlashController.getFlashState('42').progress).toBe(0);
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);

    scene.update(30, 14);
    expect(s.hitstopController.remainingMs).toBe(0);
    expect(s.hitFlashController.getFlashState('42').progress).toBe(0);
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);

    // Next frame after hitstop ends: flash begins decaying cleanly
    scene.update(46, 16);
    const afterUnfreeze = s.hitFlashController.getFlashState('42');
    expect(afterUnfreeze.active).toBe(true);
    expect(afterUnfreeze.progress).toBeGreaterThan(0);
    // And since only fire + non-crit hit occurred, camera still did NOT shake!
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);

    // Trigger high-value shake, verify active movement & accessibility scaling, then switch to upgrade -> immediately zeroes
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
    scene.update(64, 16);
    expect(Math.hypot(s.scrollX, s.scrollY)).toBeGreaterThan(0.5);
    expect(Math.hypot(s.scrollX, s.scrollY)).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);

    // Cycling shake accessibility 100% -> 50% -> 0% disables shake cleanly
    s.cycleShakeAccessibility();
    expect(s.accessibility.shakeIntensity).toBe(0.5);
    s.cycleShakeAccessibility();
    expect(s.accessibility.shakeEnabled).toBe(false);
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);
    // Restore to 100% and verify upgrade overlay zeroes shake
    s.cycleShakeAccessibility();
    s.consumeSimEvents([
      {
        type: 'overheat_blast',
        tick: 12,
        x: 270,
        y: DEFENSE_LINE_Y,
        radius: 260,
        hitCount: 3,
      },
    ]);
    s.sim.phase = 'upgrade';
    scene.update(80, 16);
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

  it('Audit Defect #5.3a: CameraShakeController ages already-started pulses and refills traumaBudgetUsed during suspended hitstop freeze', () => {
    const shake = new CameraShakeController();
    shake.trigger('kill', Math.PI / 2); // pulse1: duration 145ms
    // Start pulse1 (sampledOnce becomes true) and advance to 100ms elapsed (45ms remaining)
    const startOff = shake.sample(16, false);
    expect(Math.hypot(startOff.x, startOff.y)).toBeGreaterThan(2.0);
    shake.sample(100, false);
    expect(shake.getActivePulseCount()).toBe(1);

    // Hitstop starts and queues fresh pulse2 (sampledOnce = false, duration 145ms)
    shake.trigger('kill', -Math.PI / 2);
    expect(shake.getActivePulseCount()).toBe(2);
    const budgetBeforeFreeze = shake.getTraumaBudgetUsed();

    // 3 frozen frames of 20ms (60ms total > 45ms remaining on pulse1)
    expect(shake.sample(20, true)).toEqual({ x: 0, y: 0 });
    expect(shake.sample(20, true)).toEqual({ x: 0, y: 0 });
    expect(shake.sample(20, true)).toEqual({ x: 0, y: 0 });

    // pulse1 MUST have expired cleanly during freeze; ONLY freshly queued pulse2 remains poised!
    expect(shake.getActivePulseCount()).toBe(1);
    expect(shake.getTraumaBudgetUsed()).toBeCloseTo(
      Math.max(0, budgetBeforeFreeze - (MAX_TRAUMA_PER_SEC * 60) / 1000),
      4,
    );

    // Unfreezing delivers crisp full recoil from pulse2 alone
    const postFreeze = shake.sample(16, false);
    expect(Math.hypot(postFreeze.x, postFreeze.y)).toBeGreaterThan(1.5);
    expect(Math.hypot(postFreeze.x, postFreeze.y)).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
  });

  it('Audit Defect #5.3b: AshtideScene passes rawDt to applyCameraShake during hitstop so pre-hitstop shakes expire cleanly during freeze', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();
    // Keep simulation idle (no spontaneous hits) so we isolate pre-hitstop pulse aging
    s.sim.tideState.pendingSpawns = [];
    s.sim.ashers = [];

    // Trigger pre-hitstop pulse1 directly (e.g., from an earlier crit: 125ms duration) and advance 96ms live
    s.cameraShake.trigger('crit', Math.PI / 2);
    scene.update(16, 16); // marks sampledOnce = true
    scene.update(64, 48); // elapsedMs = 48
    scene.update(112, 48); // elapsedMs = 96 (29ms remaining on 125ms pulse1)
    expect(s.cameraShake.getActivePulseCount()).toBe(1);

    // Now a kill triggers 56ms hitstop + fresh pulse2 (145ms)
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 20,
        targetId: 99,
        kind: 'ash_crawler',
        x: 270,
        y: 350,
        radius: 17,
        angle: -Math.PI / 2,
        overkillDamage: 10,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
    ]);
    expect(s.hitstopController.remainingMs).toBe(42);
    expect(s.cameraShake.getActivePulseCount()).toBe(2);

    // Step 2 frozen frames (20ms + 20ms = 40ms > 29ms remaining on pulse1, while still frozen with 2ms left)
    scene.update(132, 20);
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);
    scene.update(152, 20);
    expect(s.scrollX).toBe(0);
    expect(s.scrollY).toBe(0);
    expect(s.hitstopController.isFrozen).toBe(true);
    // pulse1 MUST already have expired during freeze (only fresh pulse2 remains poised!)
    expect(s.cameraShake.getActivePulseCount()).toBe(1);

    // Final unfreeze frame (20ms -> 16ms freeze + 4ms live) delivers pulse2 cleanly
    scene.update(172, 20);
    expect(s.hitstopController.isFrozen).toBe(false);
    expect(Math.hypot(s.scrollX, s.scrollY)).toBeGreaterThan(1.5);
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
    s.updateVisualEffects(activeBand!.lifeMs * 0.7, activeBand!.lifeMs * 0.7, 0);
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
      expect(mockWindow.count('keydown')).toBe(1);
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

      // Seed flash controller, trail map, bossInputScratch, and hit/kill batch pools to verify shutdown cleanup
      s.hitFlashController.trigger('1', 0.5, false);
      s.hpTrailMap.set(1, { ratio: 0.8, holdMs: 50 });
      const activeBossRef = makeMockAsher({ id: 9901, isBoss: true, radius: 28.5, hp: 500, maxHp: 500 });
      s.sim.ashers = [activeBossRef];
      expect(s.sim.tideState.pendingSpawns.length).toBeGreaterThan(0);
      s.updateVisualEffects(16.67, 16.67, 0);
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 10,
          targetId: 9901,
          x: 270,
          y: 200,
          damage: 25,
          isCrit: false,
          shieldDamage: 0,
          hpDamage: 25,
          armorMitigated: 0,
          hardness: 0.9,
          piercedCount: 0,
          angle: -Math.PI / 2,
          flashMs: 40,
        },
        {
          type: 'kill',
          tick: 10,
          targetId: 9902,
          kind: 'ash-dragger',
          x: 270,
          y: 240,
          radius: 12,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 3,
        },
      ]);
      expect(s.bossInputScratch.activeBoss).toBe(activeBossRef);
      expect(s.bossInputScratch.pendingSpawns).toBe(s.sim.tideState.pendingSpawns);
      expect(s.hitBatchPool.length).toBeGreaterThan(0);
      expect(s.killBatchPool.length).toBeGreaterThan(0);

      const rendererBeforeShutdown = s.damageNumberRenderer;
      const pooledMainObjs = rendererBeforeShutdown.mainTexts.map((slot) => slot.obj);
      const pooledBadgeObjs = rendererBeforeShutdown.critBadges.map((slot) => slot.obj);
      expect(pooledMainObjs.length).toBeGreaterThan(0);
      expect(pooledBadgeObjs.length).toBeGreaterThan(0);

      // Simulate scene.restart() triggering SHUTDOWN
      s.events.emit('shutdown');

      expect(mockWindow.count('blur')).toBe(0);
      expect(mockWindow.count('pointercancel')).toBe(0);
      expect(mockWindow.count('keydown')).toBe(0);
      expect(mockDocument.count('visibilitychange')).toBe(0);
      expect(s.canvasTarget.count('contextmenu')).toBe(0);
      expect(s.events.listenerCount('shutdown')).toBe(0);
      expect(s.events.listenerCount('destroy')).toBe(0);
      expect(s.input.listenerCount('pointermove')).toBe(0);
      expect(s.input.listenerCount('pointerdown')).toBe(0);
      expect(s.input.listenerCount('pointerup')).toBe(0);
      expect(s.input.listenerCount('pointerupoutside')).toBe(0);
      expect(s.input.listenerCount('gameout')).toBe(0);
      expect(
        (mockWindow as unknown as { __ashtideTelemetry?: unknown }).__ashtideTelemetry,
      ).toBeUndefined();
      for (const key of s.createdKeys) {
        expect(key.listenerCount('down')).toBe(0);
      }

      // PhaserDamageNumberRenderer graphics & pooled Texts must be destroyed and array references cleared
      expect(rendererBeforeShutdown.baseGfx.destroyed).toBe(true);
      expect(rendererBeforeShutdown.critGfx.destroyed).toBe(true);
      expect(pooledMainObjs.every((t) => t.destroyed)).toBe(true);
      expect(pooledBadgeObjs.every((t) => t.destroyed)).toBe(true);
      expect(rendererBeforeShutdown.mainTexts.length).toBe(0);
      expect(rendererBeforeShutdown.critBadges.length).toBe(0);

      // Pools, maps, bossInputScratch, and batch pools must not retain stale SimState references (P2-3)
      expect(s.upgradeCardSlots.length).toBe(0);
      expect(s.hitFlashController.activeCount).toBe(0);
      expect(s.hpTrailMap.size).toBe(0);
      expect(s.damageNumberPool.getActive().length).toBe(0);
      expect(s.renderInterp.getTrackedAsherCount()).toBe(0);
      expect(s.bossInputScratch.pendingSpawns.length).toBe(0);
      expect(s.bossInputScratch.activeBoss).toBeNull();
      expect(s.hitBatchView.length).toBe(0);
      expect(s.killBatchView.length).toBe(0);
      expect(s.hitBatchPool.length).toBe(0);
      expect(s.killBatchPool.length).toBe(0);
    }

    // Re-entering create() directly without a prior SHUTDOWN must destroy prior renderer, display objects & NOT wipe freshly created pools or duplicate listeners
    scene.create();
    const firstRenderer = s.damageNumberRenderer;
    const firstPooledMain = firstRenderer.mainTexts.map((slot) => slot.obj);
    const firstPooledBadges = firstRenderer.critBadges.map((slot) => slot.obj);
    const firstGraphicsSnapshot = [s.worldGfx, s.fxGfx, s.hudGfx, s.overlayGfx];
    const firstImageSnapshot = s.createdImages[s.createdImages.length - 1]!;
    const firstTextStartIdx = s.createdTexts.length - (15 + 16 + 128);
    const firstHudTexts = [s.heatStatusLabel, s.overheatReticleLabel, s.audioKeyLabel, s.upgradeHeader, s.upgradeSubHint, s.a11yToastLabel];
    expect(firstTextStartIdx).toBeGreaterThanOrEqual(0);
    scene.create();
    expect(firstGraphicsSnapshot.every((g) => g.destroyed)).toBe(true);
    expect(firstImageSnapshot.destroyed).toBe(true);
    expect(firstHudTexts.every((t) => t.destroyed)).toBe(true);
    expect(firstRenderer.baseGfx.destroyed).toBe(true);
    expect(firstRenderer.critGfx.destroyed).toBe(true);
    expect(firstPooledMain.every((t) => t.destroyed)).toBe(true);
    expect(firstPooledBadges.every((t) => t.destroyed)).toBe(true);
    expect(firstRenderer.mainTexts.length).toBe(0);
    expect(firstRenderer.critBadges.length).toBe(0);
    expect(s.damageNumberRenderer.baseGfx.destroyed).toBe(false);
    expect(s.damageNumberRenderer.critGfx.destroyed).toBe(false);
    expect(s.upgradeCardSlots.length).toBe(4);
    expect(s.particles.length).toBe(220);
    expect(s.impactRings.length).toBe(24);
    expect(s.blastBands.length).toBe(6);
    expect(mockWindow.count('blur')).toBe(1);
    expect(mockWindow.count('keydown')).toBe(1);
    expect(s.canvasTarget.count('contextmenu')).toBe(1);
    expect(s.input.listenerCount('pointerdown')).toBe(1);
    expect(s.events.listenerCount('shutdown')).toBe(1);
    expect(s.events.listenerCount('destroy')).toBe(1);

    // Also verify DESTROY path cleans up identically
    const activeRendererBeforeDestroy = s.damageNumberRenderer;
    const destroyPooledMain = activeRendererBeforeDestroy.mainTexts.map((slot) => slot.obj);
    const destroyPooledBadges = activeRendererBeforeDestroy.critBadges.map((slot) => slot.obj);
    s.events.emit('destroy');
    expect(mockWindow.count('blur')).toBe(0);
    expect(mockWindow.count('pointercancel')).toBe(0);
    expect(mockWindow.count('keydown')).toBe(0);
    expect(mockDocument.count('visibilitychange')).toBe(0);
    expect(s.canvasTarget.count('contextmenu')).toBe(0);
    expect(s.events.listenerCount('shutdown')).toBe(0);
    expect(s.events.listenerCount('destroy')).toBe(0);
    expect(s.input.listenerCount('pointerdown')).toBe(0);
    expect(s.upgradeCardSlots.length).toBe(0);
    expect(activeRendererBeforeDestroy.baseGfx.destroyed).toBe(true);
    expect(activeRendererBeforeDestroy.critGfx.destroyed).toBe(true);
    expect(destroyPooledMain.every((t) => t.destroyed)).toBe(true);
    expect(destroyPooledBadges.every((t) => t.destroyed)).toBe(true);
    expect(activeRendererBeforeDestroy.mainTexts.length).toBe(0);
    expect(activeRendererBeforeDestroy.critBadges.length).toBe(0);
  });
});

describe('Fixed-timestep render interpolation & zero accumulator truncation', () => {
  it('computes clamped render alpha, safe NaN/huge-angle scalar & angle lerp, and tick-1 muzzle/ricochet projectile interpolation', () => {
    expect(computeRenderAlpha(0, 16.6667)).toBe(0);
    expect(computeRenderAlpha(8.33335, 16.6667)).toBeCloseTo(0.5, 4);
    expect(computeRenderAlpha(16.6667, 16.6667)).toBe(1);
    expect(computeRenderAlpha(25, 16.6667)).toBe(1);
    expect(computeRenderAlpha(-5, 16.6667)).toBe(0);
    expect(computeRenderAlpha(Number.NaN, 16.6667)).toBe(1);

    expect(lerpScalar(100, 110, 0.25)).toBeCloseTo(102.5, 6);
    expect(lerpScalar(100, 110, Number.NaN)).toBe(110);
    expect(lerpScalar(Number.NaN, 110, 0.5)).toBe(110);
    expect(lerpAngleRad(Math.PI - 0.1, -Math.PI + 0.1, 0.5)).toBeCloseTo(Math.PI, 4);
    expect(lerpAngleRad(-Math.PI + 0.1, Math.PI - 0.1, 0.5)).toBeCloseTo(-Math.PI, 4);
    expect(Number.isFinite(lerpAngleRad(0, 1.2, Number.NaN))).toBe(true);
    expect(lerpAngleRad(0, 1.2, Number.NaN)).toBeCloseTo(1.2, 6);
    // Huge finite angle must complete in O(1) without infinite loop or NaN
    expect(Number.isFinite(lerpAngleRad(0, 1e16, 0.5))).toBe(true);

    // Tick-1 newly fired projectile: sim sets prevY=turret.y (860), y=muzzleY + vy*FIXED_DT (826 - 940/60)
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();
    const tracker = new RenderInterpolationTracker();
    tracker.captureBeforeTick(s.sim);

    const stepDist = 940 / 60;
    const newlyFired = {
      id: 9001,
      weaponId: 'autocannon',
      x: 270,
      y: 826 - stepDist,
      prevX: 270,
      prevY: 860, // turret center (34px behind muzzle!)
      vx: 0,
      vy: -940,
      radius: 4,
      damage: 24,
      baseDamage: 24,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 1,
    };
    const out = { x: 0, y: 0 };
    // At alpha=0, bolt MUST start cleanly at exact muzzle (y=826), NEVER behind muzzle at turret center (860)
    tracker.getProjectilePos(newlyFired, 0, out);
    expect(out.x).toBeCloseTo(270, 5);
    expect(out.y).toBeCloseTo(826, 5);
    // At alpha=0.5, bolt travels exact 0.5 * stepDist (1x speed, matching tick 2)
    tracker.getProjectilePos(newlyFired, 0.5, out);
    expect(out.y).toBeCloseTo(826 - stepDist * 0.5, 5);

    // Tick-1 point-blank ricochet (bouncedCount > 0): stays anchored at bounce point prevX/prevY rather than projecting backwards
    const tick1Bounce = {
      ...newlyFired,
      id: 9002,
      x: 310,
      y: 780,
      prevX: 270,
      prevY: 800,
      vx: 940,
      vy: -200,
      bouncedCount: 1,
    };
    tracker.getProjectilePos(tick1Bounce, 0, out);
    expect(out.x).toBeCloseTo(270, 5);
    expect(out.y).toBeCloseTo(800, 5);
    tracker.getProjectilePos(tick1Bounce, 0.5, out);
    expect(out.x).toBeCloseTo(290, 5);
    expect(out.y).toBeCloseTo(790, 5);
  });

  it('keeps rendered y strictly constant during hitstop freeze, resumes continuously on unfreeze, and snaps cleanly across run resets', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    const telemetryFn = (mockWindow as unknown as {
      __ashtideTelemetry?: () => {
        renderAlpha: number;
        ashers: ReadonlyArray<{ id: number; y: number; simY: number }>;
      };
    }).__ashtideTelemetry!;

    s.spaceKey.isDown = true;
    s.sim.tideState.pendingSpawns = [];
    s.sim.ashers = [makeMockAsher({ id: 1, x: 270, y: 200, vx: 0, vy: 60, speed: 60 })];
    s.renderInterp.snap(s.sim);

    // Advance 1.5 ticks (25ms): tick 1 moves simY 200 -> 201, remainder = 8.3333ms (alpha = 0.5) -> rendered y = 200.5
    scene.update(25, 25);
    const beforeFreeze = telemetryFn().ashers.find((a) => a.id === 1)!;
    expect(beforeFreeze.simY).toBeCloseTo(201, 4);
    expect(beforeFreeze.y).toBeCloseTo(200.5, 3);

    // Trigger 32ms hitstop and advance two 14ms frozen frames: rendered y MUST stay strictly frozen at 200.5
    s.hitstopController.trigger('normal');
    scene.update(39, 14);
    const frozen1 = telemetryFn().ashers.find((a) => a.id === 1)!;
    expect(frozen1.y).toBeCloseTo(beforeFreeze.y, 6);

    scene.update(53, 14);
    const frozen2 = telemetryFn().ashers.find((a) => a.id === 1)!;
    expect(frozen2.y).toBeCloseTo(beforeFreeze.y, 6);

    // Unfreeze with 14ms frame (2ms left of freeze -> 12ms effDt): advances proportionally by 60 * 0.012 = +0.72px to 201.22
    scene.update(67, 14);
    const afterUnfreeze = telemetryFn().ashers.find((a) => a.id === 1)!;
    expect(afterUnfreeze.y).toBeCloseTo(beforeFreeze.y + 60 * 0.012, 3);

    // Restart run via startNewRun: renderInterp.snap() clears old ID #1 (y=201) so new ID #1 never trails from prior run
    s.startNewRun(20261130);
    s.sim.tideState.pendingSpawns = [];
    s.sim.ashers = [makeMockAsher({ id: 1, x: 270, y: 120, vx: 0, vy: 60, speed: 60 })];
    const snapped = { x: 0, y: 0 };
    // Even before any new tick, old y=201 is gone (back-projected from 120, NOT lerped from 201!)
    s.renderInterp.getAsherPos(s.sim.ashers[0]!, 0, snapped);
    expect(snapped.y).toBeCloseTo(119, 4);
    expect(Math.abs(snapped.y - 201)).toBeGreaterThan(70);
  });

  it('produces near-zero per-frame displacement CV at both 59.94Hz and 144Hz and never truncates accumulatorMs on hitstop', () => {
    const measureSimulatedHz = (targetHz: number): {
      cv: number;
      zeroFrames: number;
      doubleJumpFrames: number;
      meanDy: number;
    } => {
      const scene = new AshtideScene();
      const s = asAccess(scene);
      scene.create();

      // Hold space so turret never fires; place a single constant-speed crawler (vy = 58 px/s) on center lane
      s.spaceKey.isDown = true;
      s.sim.tideState.pendingSpawns = [];
      const crawler = makeMockAsher({ id: 501, x: 270, y: 120, vx: 0, vy: 58, speed: 58 });
      s.sim.ashers = [crawler];
      s.renderInterp.snap(s.sim);

      const stepMs = 1000 / targetHz;
      const ys: number[] = [];
      const totalFrames = Math.round(targetHz * 3.0);
      const telemetryFn = (mockWindow as unknown as {
        __ashtideTelemetry?: () => { ashers: ReadonlyArray<{ id: number; y: number }> };
      }).__ashtideTelemetry!;

      let now = 0;
      for (let f = 0; f < totalFrames; f += 1) {
        now += stepMs;
        scene.update(now, stepMs);
        const snap = telemetryFn();
        const a = snap.ashers.find((e) => e.id === 501);
        if (a !== undefined && f >= 5) {
          ys.push(a.y);
        }
      }

      const dys: number[] = [];
      for (let i = 1; i < ys.length; i += 1) {
        dys.push(ys[i]! - ys[i - 1]!);
      }
      const mean = dys.reduce((acc, v) => acc + v, 0) / dys.length;
      const variance = dys.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / dys.length;
      const std = Math.sqrt(variance);
      return {
        cv: std / mean,
        zeroFrames: dys.filter((d) => Math.abs(d) < 0.05).length,
        doubleJumpFrames: dys.filter((d) => d > mean * 1.6).length,
        meanDy: mean,
      };
    };

    const res60 = measureSimulatedHz(59.94);
    expect(res60.meanDy).toBeCloseTo(58 / 59.94, 3);
    expect(res60.cv).toBeLessThan(0.001);
    expect(res60.zeroFrames).toBe(0);
    expect(res60.doubleJumpFrames).toBe(0);

    const res144 = measureSimulatedHz(144);
    expect(res144.meanDy).toBeCloseTo(58 / 144, 3);
    expect(res144.cv).toBeLessThan(0.001);
    expect(res144.zeroFrames).toBe(0);
    expect(res144.doubleJumpFrames).toBe(0);

    // Verify hitstop trigger NEVER truncates fractional accumulatorMs (legacy line 352 bug)
    const hitScene = new AshtideScene();
    const hs = asAccess(hitScene);
    hitScene.create();
    hs.sim.tideState.pendingSpawns = [];
    // Place an enemy right in front of turret muzzle (muzzle y=826, bullet moves ~15.7px/tick -> hits y=805 on tick 1)
    hs.sim.ashers = [
      makeMockAsher({ id: 777, x: 270, y: 805, vy: 0, speed: 0, hp: 200, maxHp: 200 }),
    ];
    hs.aimX = 270;
    hs.aimY = 300;
    hs.accumulatorMs = 15.0; // + 16.0ms = 31.0ms -> 1 tick consumes 16.6667ms -> leaves ~14.3333ms (> FIXED_DT_MS * 0.5!)
    hitScene.update(16, 16);
    expect(hs.hitstopController.isFrozen).toBe(true);
    // Legacy bug clamped this down to 8.3333ms; fixed code preserves the exact ~14.3333ms remainder
    expect(hs.accumulatorMs).toBeCloseTo(31.0 - 1000 / 60, 4);

    // Slow frame (50ms) triggering hitstop on tick 1 clamps whole-tick backlog to FIXED_DT_MS so unfreeze never lurches 3-4 ticks
    const slowScene = new AshtideScene();
    const ss = asAccess(slowScene);
    slowScene.create();
    ss.sim.tideState.pendingSpawns = [];
    ss.sim.ashers = [
      makeMockAsher({ id: 778, x: 270, y: 805, vy: 0, speed: 0, hp: 200, maxHp: 200 }),
    ];
    ss.aimX = 270;
    ss.aimY = 300;
    ss.accumulatorMs = 15.0; // + 50ms = 65ms -> tick 1 consumes 16.6667ms -> raw backlog 48.3333ms clamped to FIXED_DT_MS (16.6667ms)
    slowScene.update(50, 50);
    expect(ss.hitstopController.isFrozen).toBe(true);
    expect(ss.accumulatorMs).toBeCloseTo(1000 / 60, 4);
  });
});

describe('WebAudio SFX bridge, [M] mute pill, and two-tier draft UI distinction', () => {
  it('unlocks audio on first gesture, toggles mute via [M] pill without triggering combat/card picks, suppresses simultaneous tide_start chime on upgrade_picked, and disposes cleanly', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    const unlockSpy = vi.spyOn(s.soundEngine, 'unlock');
    const consumeSpy = vi.spyOn(s.soundEngine, 'consumeSimEvents');
    const disposeSpy = vi.spyOn(s.soundEngine, 'dispose');

    // First non-repeat keydown unlocks WebAudio; key-repeat events (e.g. holding Space) must be ignored
    mockWindow.dispatch('keydown', { repeat: true });
    mockWindow.dispatch('keydown', { repeat: true });
    expect(unlockSpy).toHaveBeenCalledTimes(0);
    mockWindow.dispatch('keydown', { repeat: false });
    expect(unlockSpy).toHaveBeenCalledTimes(1);
    mockWindow.dispatch('keydown', { repeat: true });
    expect(unlockSpy).toHaveBeenCalledTimes(1);

    // Clicking [M] pill (x=404, y=933) toggles mute cleanly and shows toast without firing or selecting cards
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'field_tuning';
    s.sim.upgradeChoices = [
      {
        id: 'tuning-barrel-rifling',
        name: '膛线精校',
        category: '野战整备',
        summary: '炮弹基础伤害永久 +3%。',
        kind: 'field_tuning',
      },
      {
        id: 'tuning-feed-servo',
        name: '供弹伺服',
        category: '野战整备',
        summary: '自动开火射速永久 +3.5%。',
        kind: 'field_tuning',
      },
      {
        id: 'tuning-cooling-fins',
        name: '散热扩容',
        category: '野战整备',
        summary: '散热速率永久 +3.5%，热量上限提高 +3 点。',
        kind: 'field_tuning',
      },
    ];
    s.renderOverlays();
    expect(s.upgradeHeader.text).toContain('野战整备');
    expect(s.upgradeHeader.style.color).toBe('#5eead4');
    expect(s.upgradeSubHint.text).toContain('野战整备');

    // Switch to rule_card draft and verify distinct golden header
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = [
      {
        id: 'ballistics-trifurcate-prism',
        name: '三棱折裂',
        category: '弹道附加',
        summary: '每次开火将弹道折射为 3 束 12° 扇面齐射。',
        kind: 'rule_card',
      },
      {
        id: 'chassis-kill-vent',
        name: '杀烬急冷',
        category: '炮体改造',
        summary: '每击杀 1 名灰者立刻排出 10 点热量。',
        kind: 'rule_card',
      },
      {
        id: 'survival-redline-adrenaline',
        name: '濒死狂振',
        category: '生存',
        summary: '炮体每损失 10% 耐久，射速提高 21%。',
        kind: 'rule_card',
      },
    ];
    s.renderOverlays();
    expect(s.upgradeHeader.text).toContain('规则改写');
    expect(s.upgradeHeader.style.color).toBe('#fef3c7');

    // Click [M] pill while in upgrade overlay -> mutes audio, keeps upgrade phase intact
    s.input.emit('pointerdown', {
      x: 404,
      y: 933,
      button: 0,
      wasTouch: false,
      rightButtonDown: () => false,
      leftButtonDown: () => true,
    });
    expect(s.audioMuted).toBe(true);
    expect(s.soundEngine.getSettings().muted).toBe(true);
    expect(s.audioKeyLabel.style.color).toBe('#8490a3');
    expect(s.a11yToastLabel.text).toBe('音效 静音');
    expect(s.sim.phase).toBe('upgrade');

    // Toggle back on
    s.toggleAudioMute();
    expect(s.audioMuted).toBe(false);
    expect(s.soundEngine.getSettings().muted).toBe(false);
    expect(s.audioKeyLabel.style.color).toBe('#9fb0c2');
    expect(s.a11yToastLabel.text).toBe('音效 开启');

    // Normal combat event batch forwards directly to soundEngine
    const fireBatch: readonly SimEvent[] = [
      {
        type: 'fire',
        tick: 10,
        weaponId: 'autocannon',
        muzzleX: 270,
        muzzleY: 826,
        angle: -Math.PI / 2,
        heatRatio: 0.2,
      },
    ];
    s.consumeSimEvents(fireBatch);
    expect(consumeSpy).toHaveBeenLastCalledWith(fireBatch);

    // Simultaneous upgrade_picked + tide_start dispatches metadata-rich playUpgradeSelect once
    // and suppresses both tide_start (no overlapping tide chime) and generic upgrade_picked (no double-fire)
    const upgradeSelectSpy = vi.spyOn(s.soundEngine, 'playUpgradeSelect');
    const pickBatch: readonly SimEvent[] = [
      {
        type: 'upgrade_picked',
        tick: 11,
        tide: 1,
        cardId: 'chassis-kill-vent',
        cardName: '杀烬急冷',
        choiceIndex: 1,
        draftKind: 'rule_card',
      },
      {
        type: 'tide_start',
        tick: 11,
        tide: 2,
        totalTides: 20,
        isBossTide: false,
      },
    ];
    s.consumeSimEvents(pickBatch);
    expect(upgradeSelectSpy).toHaveBeenCalledTimes(1);
    expect(upgradeSelectSpy).toHaveBeenCalledWith({
      draftKind: 'rule_card',
      rarity: 'common',
      category: '炮体改造',
    });
    const forwardedBatch = consumeSpy.mock.calls[consumeSpy.mock.calls.length - 1]?.[0];
    expect(forwardedBatch?.map((e) => e.type)).toEqual([]);

    // Telemetry exposes audio snapshot + activeDraftKind
    const telemetryFn = (mockWindow as unknown as {
      __ashtideTelemetry?: () => {
        activeDraftKind: string | null;
        audio: { settings: { muted: boolean } };
      };
    }).__ashtideTelemetry!;
    expect(telemetryFn().activeDraftKind).toBe('rule_card');
    expect(telemetryFn().audio.settings.muted).toBe(false);

    // Shutdown disposes soundEngine
    s.events.emit('shutdown');
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });

  it('renders all 3 Tide 5 Ironspine Warden forms, aura, telegraphs, surge streaks, and banners with zero expensive Phaser arc/circle calls', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = asAccess(scene);

    // Trigger boss_spawn & boss_phase_change banners
    s.consumeSimEvents([
      {
        type: 'boss_spawn',
        tick: 181,
        bossId: 900,
        name: '铁脊执潮者',
        formIndex: 1,
        x: 270,
        y: 260,
      },
    ]);
    expect(s.bannerLabel.text).toBe('执潮者现身 · 铁脊执潮者');

    const baseBoss: Asher = {
      id: 900,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      x: 270,
      y: 340,
      vx: 0,
      vy: 30,
      radius: 28.5,
      hp: 858,
      maxHp: 858,
      shield: 240,
      maxShield: 240,
      armor: 0,
      hardness: 0.9,
      speed: 30,
      contactDamage: 35,
      reward: 65,
      isBoss: true,
      formIndex: 1,
      hitFlashMs: 0,
      tidebringerId: 'tidebringer-ironspine',
      escortAuraRadius: 105,
      escortDamageReduction: 0.25,
      phaseTransitionTicks: 0,
      telegraphKind: null,
      telegraphTicksLeft: 0,
      telegraphTotalTicks: 0,
      surgeTicksLeft: 0,
    };

    const formStates: readonly Partial<Asher>[] = [
      { formIndex: 1, escortAuraRadius: 105, shield: 240, maxShield: 240 },
      {
        formIndex: 2,
        escortAuraRadius: 0,
        shield: 0,
        maxShield: 0,
        phaseTransitionTicks: 12,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 27,
        telegraphTotalTicks: 54,
      },
      {
        formIndex: 3,
        escortAuraRadius: 0,
        shield: 120,
        maxShield: 120,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 20,
        telegraphTotalTicks: 45,
      },
      {
        formIndex: 3,
        escortAuraRadius: 0,
        shield: 120,
        maxShield: 120,
        telegraphKind: null,
        surgeTicksLeft: 30,
      },
    ];

    for (const override of formStates) {
      s.sim.ashers = [{ ...baseBoss, ...override }];
      s.renderWorld(1);
      expect(s.worldGfx.arcCalls).toBe(0);
      expect(s.worldGfx.fillCircleCalls).toBe(0);
      expect(s.worldGfx.strokeCircleCalls).toBe(0);
      expect(s.worldGfx.fillRoundedRectCalls).toBe(0);
      expect(s.worldGfx.strokeRoundedRectCalls).toBe(0);
      expect(s.fxGfx.arcCalls).toBe(0);
      expect(s.fxGfx.fillCircleCalls).toBe(0);
      expect(s.fxGfx.strokeCircleCalls).toBe(0);
    }

    s.consumeSimEvents([
      {
        type: 'boss_phase_change',
        tick: 400,
        targetId: 900,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        fromForm: 1,
        toForm: 2,
        phaseName: '裂脊召潮',
        shieldGranted: 0,
      },
    ]);
    expect(s.bannerLabel.text).toBe('铁脊执潮者 · 形态二：裂脊召潮');

    s.consumeSimEvents([
      {
        type: 'boss_phase_change',
        tick: 700,
        targetId: 900,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        fromForm: 2,
        toForm: 3,
        phaseName: '灼核碾线',
        shieldGranted: 120,
      },
      {
        type: 'boss_ability',
        tick: 760,
        targetId: 900,
        kind: 'tidebringer-ironspine',
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: 270,
        y: 490,
        value: 18,
      },
    ]);
    expect(s.bannerLabel.text).toBe('铁脊执潮者 · 形态三：灼核碾线');
    s.renderWorld(1);
    expect(s.fxGfx.arcCalls).toBe(0);

    s.events.emit('shutdown');
  });

  it('[Audit BUG 2 P1] ignores entering and phase-transitioning invulnerable bosses in auto-fire hasEngageableAsher and renders an entry invulnerability barrier ring', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    const enteringBoss = makeMockAsher({
      id: 950,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      tidebringerId: 'tidebringer-ironspine',
      isBoss: true,
      entranceComplete: false,
      formIndex: 1,
      x: 270,
      y: 90, // below TOP_ENGAGE_Y (74) so y + r > 74, but still < BOSS_ENGAGE_Y (148)
      radius: 28.5,
      hp: 858,
      maxHp: 858,
      phaseTransitionTicks: 0,
    });
    s.sim.phase = 'combat';
    s.sim.ashers = [enteringBoss];

    // Auto-fire must NOT waste volleys/heat on an invulnerable entering boss
    expect(s.hasEngageableAsher()).toBe(false);
    expect(s.computeHoldFire()).toBe(false);

    // Draw entering boss vs engaged boss: entering boss must draw an unmistakable entry barrier ring
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, enteringBoss, enteringBoss.x, enteringBoss.y);
    const enteringOps = s.worldGfx.ops.length;

    const engagedBoss: Asher = { ...enteringBoss, entranceComplete: true, y: 200 };
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, engagedBoss, engagedBoss.x, engagedBoss.y);
    const engagedOps = s.worldGfx.ops.length;
    expect(enteringOps).toBeGreaterThan(engagedOps);

    // Engaged boss IS engageable
    s.sim.ashers = [engagedBoss];
    expect(s.hasEngageableAsher()).toBe(true);
    expect(s.computeHoldFire()).toBe(true);

    // Phase-transitioning invulnerable boss is NOT engageable for auto-fire
    s.sim.ashers = [{ ...engagedBoss, phaseTransitionTicks: 30 }];
    expect(s.hasEngageableAsher()).toBe(false);
    expect(s.computeHoldFire()).toBe(false);

    s.events.emit('shutdown');
  });

  it('[Audit BUG 4 P2] clears deferred damageAggregator and killClusterer buffers on upgrade and run_end so stale popups/callouts never leak onto overlays', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    // Seed 14 active popups so damageAggregator holds incoming hits in its 65ms temporal buffer
    for (let i = 0; i < 14; i += 1) {
      s.damageNumberPool.spawn({
        x: 120 + (i % 5) * 60,
        y: 200 + Math.floor(i / 5) * 60,
        damage: 25,
        isCrit: false,
        armorMitigated: false,
      });
    }

    // Consume a tide-clearing 6-kill volley (2-7 kills deferred in killClusterer 55ms window, hits deferred in damageAggregator)
    const clearingEvents: SimEvent[] = [];
    for (let k = 0; k < 6; k += 1) {
      clearingEvents.push(
        {
          type: 'hit',
          tick: 500,
          targetId: 700 + k,
          damage: 40,
          shieldDamage: 0,
          hpDamage: 40,
          armorMitigated: 0,
          hardness: 0.2,
          flashMs: 65,
          isCrit: true,
          x: 200 + k * 24,
          y: 320,
          angle: -Math.PI / 2,
          piercedCount: k,
        },
        {
          type: 'kill',
          tick: 500,
          targetId: 700 + k,
          kind: 'ash_crawler',
          x: 200 + k * 24,
          y: 320,
          radius: 17,
          angle: -Math.PI / 2,
          overkillDamage: 8,
          isCrit: true,
          isBoss: false,
          isSplit: false,
          reward: 10,
        },
      );
    }
    s.consumeSimEvents(clearingEvents);
    expect(s.damageAggregator.pendingCount).toBeGreaterThan(0);
    expect(s.killClusterer.pendingCount).toBe(6);

    // Transition to upgrade phase: deferred buffers must be cleared immediately & stay silent across subsequent frames
    s.sim.phase = 'upgrade';
    s.enterUpgradePhase();
    expect(s.damageAggregator.pendingCount).toBe(0);
    expect(s.killClusterer.pendingCount).toBe(0);
    const activeAfterEnter = s.damageNumberPool.getActiveCount();
    const pendingAfterEnter = s.damageNumberPool.getPendingCount();

    for (let f = 0; f < 10; f += 1) {
      s.updateVisualEffects(16.67, 16.67, 0);
    }
    expect(s.sweepCalloutLabel.visible).toBe(false);
    expect(s.sweepCalloutTimerMs).toBe(0);
    expect(s.damageNumberPool.getActiveCount() + s.damageNumberPool.getPendingCount()).toBeLessThanOrEqual(
      activeAfterEnter + pendingAfterEnter,
    );

    // Repeat for run_end -> defeat transition
    s.sim.phase = 'combat';
    for (let i = 0; i < 14; i += 1) {
      s.damageNumberPool.spawn({
        x: 120 + (i % 5) * 60,
        y: 220 + Math.floor(i / 5) * 60,
        damage: 25,
        isCrit: false,
        armorMitigated: false,
      });
    }
    s.consumeSimEvents([
      ...clearingEvents,
      { type: 'run_end', tick: 501, outcome: 'defeat', finalTide: 5, kills: 50, score: 5000 },
    ]);
    s.sim.phase = 'defeat';
    for (let f = 0; f < 10; f += 1) {
      s.updateVisualEffects(16.67, 16.67, 0);
    }
    expect(s.damageAggregator.pendingCount).toBe(0);
    expect(s.killClusterer.pendingCount).toBe(0);
    expect(s.sweepCalloutLabel.visible).toBe(false);

    s.events.emit('shutdown');
  });

  it('keeps 1:1 sim positions during Boss walk-in (no visual-parting snap on Boss spawn) and preserves living ember-spitter state on ranged turret_hit', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    // --- P1-1: Boss spawn frame (bossWarningTicksLeft === 0, bossWarningEmitted === false, Boss entering at y = 20) ---
    s.sim.tide = 5;
    s.sim.phase = 'combat';
    s.sim.tideState.bossWarningTicksLeft = 0;
    s.sim.tideState.bossWarningEmitted = false;
    s.sim.tideState.pendingSpawns = [];
    const enteringBoss: Asher = {
      id: 500,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      x: 270,
      y: 20,
      vx: 0,
      vy: 57,
      radius: 28.5,
      hp: 780,
      maxHp: 780,
      shield: 218,
      maxShield: 218,
      armor: 0,
      speed: 30,
      contactDamage: 35,
      reward: 65,
      isBoss: true,
      formIndex: 1,
      entranceComplete: false,
      hitFlashMs: 0,
      kbResist: 0.85,
      hardness: 0.9,
      shieldDamageReduction: 0.48,
      stopRange: 0,
      rangedCooldownTicks: 0,
      rangedAttackIntervalTicks: 0,
      escortAuraRadius: 140,
      escortDamageReduction: 0.25,
    };
    const midGrunt: Asher = {
      id: 501,
      kind: 'ash-dragger',
      name: '拖灰者',
      archetype: 'crawler',
      x: 290,
      y: 560,
      vx: 0,
      vy: 30,
      radius: 12,
      hp: 30,
      maxHp: 30,
      shield: 0,
      maxShield: 0,
      armor: 0,
      speed: 30,
      contactDamage: 8,
      reward: 3,
      isBoss: false,
      formIndex: 1,
      hitFlashMs: 0,
      kbResist: 0,
      hardness: 0.25,
      shieldDamageReduction: 0,
      stopRange: 0,
      rangedCooldownTicks: 0,
      rangedAttackIntervalTicks: 0,
      escortAuraRadius: 0,
      escortDamageReduction: 0,
    };
    s.sim.ashers = [enteringBoss, midGrunt];
    s.renderInterp.snap(s.sim);
    s.updateVisualEffects(16.67, 16.67, 0);

    const drawSpy = vi.spyOn(s, 'drawAsher');
    s.renderWorld(1);
    const gruntCall = drawSpy.mock.calls.find((call) => call[1].id === 501);
    expect(gruntCall).toBeDefined();
    expect(gruntCall?.[2]).toBeCloseTo(290, 4);

    // Also verify zero visual-offset blip across the 4px [148..152] walk-in taper
    // where entranceComplete === true & isBossCorridorActive === false yet walkIn.active === true
    drawSpy.mockClear();
    enteringBoss.y = 150;
    enteringBoss.entranceComplete = true;
    s.renderInterp.snap(s.sim);
    s.updateVisualEffects(16.67, 16.67, 0);
    s.renderWorld(1);
    const taperGruntCall = drawSpy.mock.calls.find((call) => call[1].id === 501);
    expect(taperGruntCall).toBeDefined();
    expect(taperGruntCall?.[2]).toBeCloseTo(290, 4);
    drawSpy.mockRestore();

    // --- P1-2: Living ember-spitter ranged turret_hit must NOT clear flash/hpTrail or emit kill shatter ---
    const livingSpitter: Asher = {
      ...midGrunt,
      id: 777,
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: 240,
      y: 325,
      radius: 14,
      stopRange: 495,
      rangedAttackIntervalTicks: 150,
    };
    s.sim.ashers = [livingSpitter];
    s.syncAsherByIdIndex();
    s.hitFlashController.trigger('777', 60, false);
    s.hpTrailMap.set(777, { ratio: 0.75, holdMs: 220 });
    for (const p of s.particles) {
      p.active = false;
    }
    for (const r of s.impactRings) {
      r.active = false;
    }
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 0.5 };

    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 120,
        targetId: 777,
        damage: 4,
        remainingHp: 96,
        sourceX: 240,
        sourceY: 325,
      },
    ]);
    expect(s.hitFlashController.getFlashState('777').active).toBe(true);
    expect(s.hpTrailMap.has(777)).toBe(true);
    // Ranged shot should emit a small muzzle cue rather than a 14-particle kill shatter,
    // and route the traveling acid bolt & single-scaled arrival splash through hordeSpecialFx
    const activeAfterSpit = s.particles.filter((p) => p.active).length;
    expect(activeAfterSpit).toBeLessThan(10);
    expect(s.impactRings.find((r) => r.active)).toBeUndefined();
    const spitBolt = s.hordeSpecialFx.getActiveSpitsView()[0];
    expect(spitBolt).toBeDefined();
    expect(spitBolt?.trailAlpha).toBeGreaterThan(0.5);
    s.hordeSpecialFx.update(180, s.accessibility);
    expect(s.hordeSpecialFx.getActiveSpitsView()[0]?.impactAlpha).toBeGreaterThan(0.45);

    // Breached (removed) asher emitting turret_hit STILL cleans up state and emits full shatter
    // [R65-F1]: living ember-spitter droplet sparks on tick 120 arm shared 340ms sparkBrightCooldownMs,
    // so advance visual cooldowns past 340ms before verifying an isolated breach shatter burst.
    s.updateVisualEffects(340, 340, 0);
    s.hitFlashController.trigger('888', 60, false);
    s.hpTrailMap.set(888, { ratio: 0.5, holdMs: 220 });
    for (const p of s.particles) {
      p.active = false;
    }
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 121,
        targetId: 888,
        damage: 8,
        remainingHp: 88,
        sourceX: 270,
        sourceY: DEFENSE_LINE_Y,
      },
    ]);
    expect(s.hitFlashController.getFlashState('888').active).toBe(false);
    expect(s.hpTrailMap.has(888)).toBe(false);
    expect(s.particles.filter((p) => p.active).length).toBeGreaterThanOrEqual(10);

    // --- P2-1: Non-flash Boss death central cue ring still renders when flashEnabled === false ---
    s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 122,
        targetId: 500,
        kind: 'tidebringer-ironspine',
        x: 270,
        y: 260,
        radius: 28.5,
        angle: -Math.PI / 2,
        overkillDamage: 20,
        isCrit: false,
        isBoss: true,
        isSplit: false,
        reward: 65,
      },
    ]);
    s.updateVisualEffects(16.67, 16.67, 0);
    const lineSpy = vi.spyOn(s.fxGfx, 'lineStyle');
    s.renderWorld(1);
    const drewNonFlashCue = lineSpy.mock.calls.some(
      (args) => args[0] === 3.2 && args[1] === 0xd4a56a,
    );
    expect(drewNonFlashCue).toBe(true);
    lineSpy.mockRestore();

    s.events.emit('shutdown');
  });

  it('[Audit P1-3 + P2-1 + P2-2] caps rendered Boss death composite flash alpha <= 0.62, triggers 115ms boss_kill hitstop, and resets/gates bossDeathFx across upgrade and run_end', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    s.sim.phase = 'combat';
    s.sim.ashers = [];
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };

    const bossKillEvent: SimEvent = {
      type: 'kill',
      tick: 300,
      targetId: 900,
      kind: 'tidebringer-ironspine',
      x: 270,
      y: 280,
      radius: 28.5,
      angle: -Math.PI / 2,
      overkillDamage: 40,
      isCrit: false,
      isBoss: true,
      isSplit: false,
      reward: 65,
    };

    s.consumeSimEvents([bossKillEvent]);
    // P2-1: Boss kill hitstop must run full 115ms (not silently clamped to 60ms)
    expect(s.hitstopController.remainingMs).toBe(BOSS_KILL_HITSTOP_MS);
    expect(s.bossDeathFx.isActive()).toBe(true);

    // P1-3: Sample drawBossDeathExplosions across 0..600ms and verify composite rendered bright flash alpha <= 0.62
    const flashColors = new Set([0xfef08a, 0xffb454, 0xff8a3d, 0xff9438, 0xff9e44]);
    const fillSpy = vi.spyOn(s.fxGfx, 'fillStyle');
    let maxRenderedComposite = 0;
    for (let t = 0; t <= 600; t += 16) {
      s.updateVisualEffects(t === 0 ? 0 : 16, t === 0 ? 0 : 16, 0);
      fillSpy.mockClear();
      s.renderWorld(1);
      let transmittance = 1;
      for (const [color, alpha] of fillSpy.mock.calls) {
        if (flashColors.has(color) && typeof alpha === 'number' && alpha > 0) {
          transmittance *= 1 - alpha;
        }
      }
      const composite = 1 - transmittance;
      if (composite > maxRenderedComposite) {
        maxRenderedComposite = composite;
      }
    }
    fillSpy.mockRestore();
    expect(maxRenderedComposite).toBeGreaterThan(0.45);
    expect(maxRenderedComposite).toBeLessThanOrEqual(BOSS_DEATH_MAX_CORE_GLOW_ALPHA + 1e-6);

    // P2-2: Entering Tide 5 upgrade overlay must immediately clear bossDeathFx and keep it silent
    s.consumeSimEvents([bossKillEvent]);
    s.updateVisualEffects(16, 16, 0);
    expect(s.bossDeathFx.isActive()).toBe(true);
    expect(s.lastBossDeathFeedback).not.toBeNull();

    s.sim.phase = 'upgrade';
    s.enterUpgradePhase();
    expect(s.bossDeathFx.isActive()).toBe(false);
    expect(s.lastBossDeathFeedback).toBeNull();

    // Even if bossDeathFx were still active while phase is 'upgrade', updateVisualEffects must gate it off
    s.bossDeathFx.triggerBossDeath(
      270,
      280,
      44,
      { left: ROAD_LEFT, right: ROAD_RIGHT, top: TOP_ENGAGE_Y, bottom: DEFENSE_LINE_Y },
      123,
      s.accessibility,
    );
    const elapsedBeforeUpgradeTick = s.bossDeathFx.getSequenceElapsedMs();
    s.updateVisualEffects(100, 100, 0);
    expect(s.bossDeathFx.getSequenceElapsedMs()).toBe(elapsedBeforeUpgradeTick);
    expect(s.lastBossDeathFeedback).toBeNull();

    // P2-2: run_end (defeat / victory) must immediately clear bossDeathFx and lastBossDeathFeedback
    s.sim.phase = 'combat';
    s.consumeSimEvents([bossKillEvent]);
    s.updateVisualEffects(16, 16, 0);
    expect(s.bossDeathFx.isActive()).toBe(true);

    s.consumeSimEvents([
      { type: 'run_end', tick: 301, outcome: 'defeat', finalTide: 5, kills: 40, score: 4000 },
    ]);
    s.sim.phase = 'defeat';
    expect(s.bossDeathFx.isActive()).toBe(false);
    expect(s.lastBossDeathFeedback).toBeNull();
    s.updateVisualEffects(50, 50, 0);
    expect(s.bossDeathFx.isActive()).toBe(false);
    expect(s.lastBossDeathFeedback).toBeNull();

    s.events.emit('shutdown');
  });

  it('[Audit P2-4] uses lighter shake (< 3.0px) and capped flash (<= 0.45) for living ranged ember-spitter turret_hit vs full breach shake (> 3.5px), and anchors Boss damage popups to visual radius', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    s.sim.phase = 'combat';
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
    };

    const livingSpitter = makeMockAsher({
      id: 777,
      kind: 'ember-spitter',
      archetype: 'spitter',
      x: 240,
      y: 340,
      radius: 14,
      stopRange: 495,
      rangedAttackIntervalTicks: 150,
    });
    s.sim.ashers = [livingSpitter];
    s.syncAsherByIdIndex();
    s.cameraShake.reset();
    s.breachFlashMs = 0;
    s.breachFlashCooldownMs = 0;
    s.breachFlashPeakScale = 1;

    // 1. Living ember-spitter ranged turret_hit -> lighter shake (< 3.0px) & lighter breach flash (<= 0.45)
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 200,
        targetId: 777,
        damage: 4,
        remainingHp: 96,
        sourceX: 240,
        sourceY: 340,
      },
    ]);
    const spitterOffset = s.cameraShake.sample(0, false);
    const spitterShakeMag = Math.hypot(spitterOffset.x, spitterOffset.y);
    expect(spitterShakeMag).toBeGreaterThan(1.0);
    expect(spitterShakeMag).toBeLessThan(3.0);
    expect(s.breachFlashMs).toBeGreaterThan(0);
    expect(s.breachFlashPeakScale).toBeLessThanOrEqual(0.45);
    expect(s.breachFlashCooldownMs).toBe(550);

    // 2. Physical breached enemy (removed from sim) turret_hit -> strong breach shake (> 3.5px) & full breach flash (1.0)
    s.cameraShake.reset();
    s.breachFlashMs = 0;
    s.breachFlashCooldownMs = 0;
    s.breachFlashPeakScale = 1;
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 240,
        targetId: 888,
        damage: 12,
        remainingHp: 84,
        sourceX: 270,
        sourceY: DEFENSE_LINE_Y,
      },
    ]);
    const breachOffset = s.cameraShake.sample(0, false);
    const breachShakeMag = Math.hypot(breachOffset.x, breachOffset.y);
    expect(breachShakeMag).toBeGreaterThan(3.5);
    expect(breachShakeMag).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);
    expect(s.breachFlashPeakScale).toBe(1);

    // 3. Boss hit damage popup must anchor to computeBossVisualRadius(boss.radius) (44px) rather than raw sim radius (28.5px)
    const boss = makeMockAsher({
      id: 950,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      archetype: 'warden',
      x: 270,
      y: 340,
      radius: 28.5,
      hp: 800,
      maxHp: 800,
      isBoss: true,
    });
    s.sim.ashers = [boss];
    s.syncAsherByIdIndex();
    s.damageNumberPool.clear();
    const spawnBatchSpy = vi.spyOn(s.damageNumberPool, 'spawnBatch');
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 250,
        targetId: 950,
        x: 270,
        y: 350,
        damage: 36,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 36,
        armorMitigated: 0,
        hardness: 0.9,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 40,
      },
    ]);
    const expectedBossVisualR = computeBossVisualRadius(boss.radius);
    expect(expectedBossVisualR).toBeGreaterThan(boss.radius);
    expect(spawnBatchSpy).toHaveBeenCalled();
    const firstSpawnBatch = spawnBatchSpy.mock.calls[0]?.[0];
    expect(firstSpawnBatch?.[0]?.entityRadius).toBe(expectedBossVisualR);
    spawnBatchSpy.mockRestore();

    s.events.emit('shutdown');
  });

  it('[Audit P1-5, P1-8, P2-2] keeps breachFlashMs <= 2 off->on transitions/s with Flash-OFF scaling, triggers redline audio without hasSimThrottle, seeds throttle tier silently, captures throttle pill clicks, and clears bossInputScratch on upgrade', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    // --- P1-5: 5 staggered breaches in 1s must trigger <= 2 off->on transitions (<= 3 Hz) ---
    const hitTimes = [0, 270, 440, 610, 880];
    let hitIdx = 0;
    let offToOnTransitions = 0;
    let prevOn = false;
    const rawAccess = scene as unknown as {
      breachFlashMs: number;
      breachFlashPeakScale: number;
      pointerDownLeft: boolean;
      lastKnownThrottleTier: number | null;
      bossInputScratch: { pendingSpawns: unknown[]; activeBoss: unknown };
    };
    for (let ms = 0; ms <= 1000; ms += 10) {
      if (hitIdx < hitTimes.length && ms >= hitTimes[hitIdx]!) {
        s.consumeSimEvents([
          {
            type: 'turret_hit',
            tick: 10 + hitIdx,
            targetId: 900 + hitIdx,
            damage: 8,
            remainingHp: 92 - hitIdx * 8,
            sourceX: 270,
            sourceY: DEFENSE_LINE_Y,
          },
        ]);
        hitIdx += 1;
      }
      const nowOn = rawAccess.breachFlashMs > 0;
      if (nowOn && !prevOn) {
        offToOnTransitions += 1;
      }
      prevOn = nowOn;
      s.updateVisualEffects(10, 10, 0);
    }
    expect(offToOnTransitions).toBeLessThanOrEqual(2);

    // Flash-OFF border alpha must respect breachFlashPeakScale (never brighter than Flash-ON)
    s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
    rawAccess.breachFlashMs = 190;
    rawAccess.breachFlashPeakScale = 0.42;
    const hudLineSpy = vi.spyOn(s.hudGfx, 'lineStyle');
    s.renderHud();
    const offBorderCall = hudLineSpy.mock.calls.find((c) => c[1] === 0xf87171);
    expect(offBorderCall).toBeDefined();
    expect(offBorderCall?.[2]).toBeLessThanOrEqual(0.45);
    hudLineSpy.mockRestore();

    // --- P1-8: playRedlineEnter fires upon entering redline, first tier observation seeds silently, and [-] pill queues downshift without firing ---
    const redlineSpy = vi.spyOn(s.soundEngine, 'playRedlineEnter');
    const throttleSfxSpy = vi.spyOn(s.soundEngine, 'playThrottleChange');
    s.sim.phase = 'combat';
    // Fresh observation when starting at tier 2 seeds silently without playing a spurious click
    rawAccess.lastKnownThrottleTier = null;
    s.sim.turret.throttleTier = 2;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
    s.sim.turret.overheated = false;
    s.sim.turret.inRedlineZone = true;
    s.updateVisualEffects(16.67, 16.67, 0);
    expect(redlineSpy).toHaveBeenCalledTimes(1);
    expect(throttleSfxSpy).toHaveBeenCalledTimes(0);

    // Clicking [-] button (center x=264, y=933) captures click (no accidental fire) AND queues a downshift
    // Dispatching through soundEngine.consumeSimEvents must fire playThrottleChange EXACTLY ONCE (no duplicate call)
    const consumeAudioSpy = vi.spyOn(s.soundEngine, 'consumeSimEvents');
    rawAccess.pointerDownLeft = false;
    s.input.emit('pointerdown', {
      x: 264,
      y: 933,
      button: 0,
      wasTouch: false,
      rightButtonDown: () => false,
      leftButtonDown: () => true,
    });
    expect(rawAccess.pointerDownLeft).toBe(false);
    scene.update(100, 16.67);
    expect(s.sim.turret.throttleTier).toBe(1);
    const forwardedThrottleEvents = consumeAudioSpy.mock.calls
      .flatMap((c) => c[0])
      .filter((e) => e.type === 'throttle_change');
    expect(forwardedThrottleEvents).toHaveLength(1);
    expect(forwardedThrottleEvents[0]).toMatchObject({ type: 'throttle_change', tier: 1, prevTier: 2 });
    // Direct call in consumeSimEvents was removed, so unlocked audio plays exactly once via soundEngine.consumeSimEvents
    expect(throttleSfxSpy).toHaveBeenCalledTimes(0);
    consumeAudioSpy.mockRestore();
    redlineSpy.mockRestore();
    throttleSfxSpy.mockRestore();

    // --- P2-2: enterUpgradePhase clears bossInputScratch ---
    rawAccess.bossInputScratch.pendingSpawns = [{}];
    rawAccess.bossInputScratch.activeBoss = {};
    s.sim.phase = 'upgrade';
    s.enterUpgradePhase();
    expect(rawAccess.bossInputScratch.pendingSpawns).toHaveLength(0);
    expect(rawAccess.bossInputScratch.activeBoss).toBeNull();

    s.events.emit('shutdown');
  });

  it('[Audit P1-2] immediately syncs Flash-OFF [B] onto BossDeathFx & Boss warning/phase edge vignettes during 115ms hitstop freeze (effDt=0)', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();
    const raw = scene as unknown as {
      bossDeathFx: {
        isActive: () => boolean;
        getActiveRingsView: () => ReadonlyArray<{ isNonFlashSilhouette: boolean }>;
        getActiveSmokeView: () => ReadonlyArray<{ emberAlpha: number }>;
      };
      bossPresentation: {
        getState: () => {
          warning: { warningActive: boolean; edgePulseAlpha: number; edgeIsSteady: boolean };
          bar: { visible: boolean; phaseFlashAlpha: number; phaseFlashIsSteady: boolean };
        };
      };
      lastBossDeathFeedback: { coreGlowAlpha: number; nonFlashCueAlpha: number } | null;
      drawBossHudAndWarning: (g: unknown) => void;
    };

    // 1. Trigger Boss kill under Flash-ON -> 115ms hitstop freeze; feedback must be populated immediately!
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 50,
        targetId: 901,
        kind: 'warden',
        x: 270,
        y: 360,
        radius: 44,
        angle: -Math.PI / 2,
        overkillDamage: 40,
        isCrit: false,
        isBoss: true,
        isSplit: false,
        reward: 120,
      },
    ]);
    expect(raw.bossDeathFx.isActive()).toBe(true);
    expect(raw.lastBossDeathFeedback).not.toBeNull();
    expect(raw.lastBossDeathFeedback!.coreGlowAlpha).toBeGreaterThan(0);

    // Toggle Flash-OFF mid-hitstop (effDtMs = 0) -> rings, smoke & feedback must immediately switch to non-flash!
    s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
    s.updateVisualEffects(16.67, 0, 16.67);
    const rings = raw.bossDeathFx.getActiveRingsView();
    expect(rings.length).toBeGreaterThan(0);
    expect(rings.every((r) => r.isNonFlashSilhouette)).toBe(true);
    const smoke = raw.bossDeathFx.getActiveSmokeView();
    expect(smoke.every((p) => p.emberAlpha <= 0.42 + 1e-6)).toBe(true);
    expect(raw.lastBossDeathFeedback!.coreGlowAlpha).toBe(0);
    expect(raw.lastBossDeathFeedback!.nonFlashCueAlpha).toBeGreaterThan(0);

    // 2. Boss warning / phase-change edge vignettes must also switch to steady border when [B] toggled during hitstop
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
    s.sim.tide = 5;
    s.sim.tideState.tideTick = 90;
    s.sim.tideState.pendingSpawns = [
      {
        spawnAtTick: 180,
        laneX: 270,
        spec: {
          id: 'tidebringer-ironspine',
          name: '铁脊执潮者',
          archetype: 'warden',
          maxHp: 780,
          maxShield: 240,
          armor: 18,
          speed: 38,
          radius: 44,
          contactDamage: 50,
          reward: 120,
          isBoss: true,
          formIndex: 1,
          tidebringerId: 'tidebringer-ironspine',
        },
      },
    ];
    s.updateVisualEffects(16.67, 16.67, 0);
    expect(raw.bossPresentation.getState().warning.edgeIsSteady).toBe(false);

    s.accessibility = { ...s.accessibility, flashEnabled: false, flashIntensity: 0 };
    s.updateVisualEffects(16.67, 0, 16.67);
    expect(raw.bossPresentation.getState().warning.edgeIsSteady).toBe(true);

    s.events.emit('shutdown');
  });

  it('wires heatTrendLabel, thermal turret LED bezel, turretTagLabel activation, and non-spammy playHeatVent audio cues cleanly', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    const raw = scene as unknown as {
      heatTrendLabel: MockText;
      turretTagLabel: MockText;
      recordSimHeatStep(
        heatBefore: number,
        wasOverheated: boolean,
        phaseBefore: string,
        hadKillEvent: boolean,
      ): void;
      resetHeatTrendTracker(): void;
    };
    const ventSpy = vi.spyOn(s.soundEngine, 'playHeatVent');

    // 1. Cold idle: heatTrendLabel remains hidden while turretTagLabel displays active sim throttle tier
    s.sim.phase = 'combat';
    s.sim.turret.heat = 0;
    s.sim.turret.overheated = false;
    s.updateVisualEffects(16.67, 16.67, 0);
    s.renderHud();
    expect(raw.heatTrendLabel.visible).toBe(false);
    expect(raw.turretTagLabel.visible).toBe(true);
    expect(raw.turretTagLabel.text).toBe('标准');

    // 2. Heating into redline (80%): shows rising trend symbol '▲' and dark LED bezel + gold thermal LED
    for (let step = 0; step < 12; step += 1) {
      const before = 60 + step * 1.6;
      s.sim.turret.heat = before + 1.6;
      s.sim.turret.inRedlineZone = s.sim.turret.heat >= 70 && s.sim.turret.heat <= 90;
      raw.recordSimHeatStep(before, false, 'combat', false);
    }
    s.renderHud();
    expect(raw.heatTrendLabel.visible).toBe(true);
    expect(raw.heatTrendLabel.text).toBe('▲');

    const worldFillSpy = vi.spyOn(s.worldGfx, 'fillStyle');
    s.renderWorld(1);
    expect(worldFillSpy.mock.calls.some((c) => c[0] === 0x0f172a && c[1] === 1)).toBe(true);
    expect(worldFillSpy.mock.calls.some((c) => c[0] === 0xfde047 && c[1] === 1)).toBe(true);
    worldFillSpy.mockRestore();

    // 3. Real combat [Space] cooling at -34/s across 30 ticks (with interleaved 120Hz 0-tick render frames):
    //    must trigger playHeatVent(false) EXACTLY ONCE on rising edge and NEVER misclassify as kill-vent
    s.sim.killHeatRefund = 0;
    ventSpy.mockClear();
    let heat = 80;
    for (let t = 0; t < 30; t += 1) {
      const before = heat;
      heat -= 34 / 60;
      s.sim.turret.heat = heat;
      raw.recordSimHeatStep(before, false, 'combat', false);
      // Interleave 0-tick 120Hz visual frame — must NOT reset rising-edge latch
      s.updateVisualEffects(8.33, 8.33, 0);
    }
    expect(ventSpy).toHaveBeenCalledTimes(1);
    expect(ventSpy).toHaveBeenCalledWith(false);

    // 4. Intermission automatic cooling at -54.4/s must NOT play any vent cue
    ventSpy.mockClear();
    s.sim.phase = 'intermission';
    s.sim.turret.heat = 59.1;
    raw.recordSimHeatStep(60, false, 'intermission', false);
    expect(ventSpy).toHaveBeenCalledTimes(0);

    // 5. Overheat unlock (wasOverheated true -> false at -46/s) must NOT false-fire playHeatVent
    ventSpy.mockClear();
    s.sim.phase = 'combat';
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 24.7;
    raw.recordSimHeatStep(25.5, true, 'combat', false);
    expect(ventSpy).toHaveBeenCalledTimes(0);

    // 6. Real kill with active killHeatRefund > 0 lowering heat triggers playHeatVent(true)
    ventSpy.mockClear();
    s.sim.killHeatRefund = 4;
    s.sim.turret.heat = 66;
    raw.recordSimHeatStep(70, false, 'combat', true);
    expect(ventSpy).toHaveBeenCalledTimes(1);
    expect(ventSpy).toHaveBeenCalledWith(true);

    // 7. Upgrade -> combat reset clears smoothed heat delta & hides heatTrendLabel at 0% cold start (zero false '▼')
    s.sim.phase = 'upgrade';
    s.updateVisualEffects(16.67, 16.67, 0);
    s.sim.phase = 'combat';
    s.sim.turret.heat = 0;
    raw.resetHeatTrendTracker();
    s.renderHud();
    expect(raw.heatTrendLabel.visible).toBe(false);

    // 8. Exposing throttleTier activates turretTagLabel with cached tier + trend string
    s.sim.turret.throttleTier = 2;
    s.renderHud();
    expect(raw.turretTagLabel.visible).toBe(true);
    expect(raw.turretTagLabel.text.startsWith('急射')).toBe(true);

    ventSpy.mockRestore();
    s.events.emit('shutdown');
  });

  it('aligns Net-Heat continuous-cooling trend/vent audio, redline molten tracers, wheel accumulator, Q/E repeat guard, and overheat locked click', () => {
    const scene = new AshtideScene();
    const s = asAccess(scene);
    scene.create();

    const raw = scene as unknown as {
      heatTrendLabel: MockText;
      turretTagLabel: MockText;
      recordSimHeatStep(
        heatBefore: number,
        wasOverheated: boolean,
        phaseBefore: string,
        hadKillEvent: boolean,
        isHoldingFire?: boolean,
      ): void;
      resetHeatTrendTracker(): void;
      pointerDownLeft: boolean;
    };
    const ventSpy = vi.spyOn(s.soundEngine, 'playHeatVent');
    const lockClickSpy = vi.spyOn(s.soundEngine, 'playOverheatMisfireClick');

    // 1. Live Net-Heat Tier 1 firing (+5/s net with continuous -16/s passive cool between shots):
    //    must NEVER misfire playHeatVent(false) between bullets and must stabilize on '▲' without flicker
    s.sim.phase = 'combat';
    s.sim.turret.throttleTier = 1;
    s.sim.turret.heat = 40;
    s.sim.turret.overheated = false;
    s.sim.turret.fireCooldown = 0;
    raw.resetHeatTrendTracker();
    for (let t = 0; t < 60; t += 1) {
      const before = s.sim.turret.heat;
      const evs = stepSim(s.sim, { aimX: 270, aimY: 300, holdFire: true, throttleTier: 1 });
      const hadKill = evs.some((e) => e.type === 'kill');
      raw.recordSimHeatStep(before, false, 'combat', hadKill, true);
      if (t >= 35) {
        s.renderHud();
        expect(raw.heatTrendLabel.text).toBe('▲');
      }
    }
    expect(ventSpy).toHaveBeenCalledTimes(0);

    // 2. Switching down to Tier 0 (省热, net -9.86/s) while hot & holding fire:
    //    stabilizes on '▼' ('省热 ▼') and keeps playHeatVent(false) strictly silent while holding fire (R14-1)
    s.sim.turret.heat = 78;
    s.sim.turret.throttleTier = 0;
    raw.resetHeatTrendTracker();
    ventSpy.mockClear();
    for (let t = 0; t < 60; t += 1) {
      const before = s.sim.turret.heat;
      const evs = stepSim(s.sim, { aimX: 270, aimY: 300, holdFire: true, throttleTier: 0 });
      const hadKill = evs.some((e) => e.type === 'kill');
      raw.recordSimHeatStep(before, false, 'combat', hadKill, true);
    }
    s.renderHud();
    expect(raw.heatTrendLabel.text).toBe('▼');
    expect(raw.turretTagLabel.text).toBe('省热 ▼');
    expect(ventSpy).toHaveBeenCalledTimes(0);

    // 2b. [CodeReviewer P1] Releasing fire ([Space] cooling) after 35 ticks of hot Tier-3 firing MUST immediately flip
    //     trend arrow to '▼' on tick 1 without a 23-tick (~383ms) stale heating ring lag!
    s.sim.turret.heat = 20;
    s.sim.turret.throttleTier = 3;
    s.sim.turret.overheated = false;
    raw.resetHeatTrendTracker();
    ventSpy.mockClear();
    for (let t = 0; t < 35; t += 1) {
      const before = s.sim.turret.heat;
      s.sim.turret.heat = Math.min(75, before + 0.8);
      raw.recordSimHeatStep(before, false, 'combat', false, true);
    }
    s.renderHud();
    expect(raw.heatTrendLabel.text).toBe('▲');
    // Now press [Space] (isHoldingFire = false) for 1 tick of passive cooling (-16/60)
    const heatAtRelease = s.sim.turret.heat;
    s.sim.turret.heat = Math.max(0, heatAtRelease - s.sim.turret.spec.coolRate / 60);
    raw.recordSimHeatStep(heatAtRelease, false, 'combat', false, false);
    s.renderHud();
    expect(raw.heatTrendLabel.text).toBe('▼');
    expect(ventSpy).toHaveBeenCalledWith(false);

    // 3. Exhausted kill_heat_vent budget during normal passive cooling must NOT false-trigger playHeatVent(true)
    ventSpy.mockClear();
    s.sim.killHeatRefund = 2.5;
    const beforePassive = 60;
    s.sim.turret.heat = beforePassive - s.sim.turret.spec.coolRate / 60;
    raw.recordSimHeatStep(beforePassive, false, 'combat', true, true);
    expect(ventSpy).not.toHaveBeenCalledWith(true);

    // 4. Redline projectile renders distinct fiery orange-red + molten-gold tracer (0xff451a outer + 0xfde047 core)
    s.sim.projectiles = [
      {
        id: 777,
        weaponId: 'autocannon',
        x: 270,
        y: 520,
        prevX: 270,
        prevY: 540,
        vx: 0,
        vy: -760,
        radius: 4.5,
        damage: 25,
        baseDamage: 25,
        isCrit: false,
        inRedline: true,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 2,
      },
    ];
    const fxFillSpy = vi.spyOn(s.fxGfx, 'fillStyle');
    const fxLineSpy = vi.spyOn(s.fxGfx, 'lineStyle');
    s.renderWorld(1);
    const hasStyle = (color: number, alpha: number) =>
      fxFillSpy.mock.calls.some((c) => c[0] === color && Math.abs((c[1] ?? 0) - alpha) < 0.02) ||
      fxLineSpy.mock.calls.some((c) => c[1] === color && Math.abs((c[2] ?? 0) - alpha) < 0.02);
    expect(hasStyle(0xff451a, 0.86)).toBe(true);
    expect(hasStyle(0xfde047, 0.98)).toBe(true);
    fxFillSpy.mockRestore();
    fxLineSpy.mockRestore();

    // 5. Wheel accumulator ignores tiny trackpad jitter (< 32px) until threshold, fires immediately on notched click,
    //    and Q/E ignore OS key-repeat events
    s.sim.turret.throttleTier = 1;
    const canvas = (scene as unknown as { game: { canvas: { dispatch: (type: string, ev: unknown) => void } } }).game.canvas;
    const mkWheel = (deltaY: number, deltaMode = 0) => ({
      deltaY,
      deltaMode,
      preventDefault: vi.fn(),
    });
    // Tiny trackpad micro-ticks (3 x -8 = -24 < 32) do not prematurely jump tier
    canvas.dispatch('wheel', mkWheel(-8));
    canvas.dispatch('wheel', mkWheel(-8));
    canvas.dispatch('wheel', mkWheel(-8));
    scene.update(100, 16.67);
    expect(s.sim.turret.throttleTier).toBe(1);
    // Crossing threshold (-10 -> total -34 >= 32) shifts cleanly by +1
    canvas.dispatch('wheel', mkWheel(-10));
    scene.update(120, 16.67);
    expect(s.sim.turret.throttleTier).toBe(2);
    // Standard notched wheel click (+120) immediately shifts down by 1 (and never skips 2)
    canvas.dispatch('wheel', mkWheel(120));
    scene.update(140, 16.67);
    expect(s.sim.turret.throttleTier).toBe(1);

    // OS key-repeat on E is ignored; fresh E shifts +1 (E is the last key registered in bindInput)
    const createdKeys = (scene as unknown as { createdKeys: Array<{ emit: (ev: string, ...args: unknown[]) => void }> }).createdKeys;
    const keyE = createdKeys[createdKeys.length - 1];
    keyE?.emit('down', keyE, { repeat: true });
    scene.update(160, 16.67);
    expect(s.sim.turret.throttleTier).toBe(1);
    keyE?.emit('down', keyE, { repeat: false });
    scene.update(180, 16.67);
    expect(s.sim.turret.throttleTier).toBe(2);

    // 6. Fresh combat click while overheated triggers single-dispatch playOverheatMisfireClick() with zero next-frame double click
    s.sim.phase = 'combat';
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 100;
    s.input.emit('pointerdown', {
      x: 270,
      y: 400,
      button: 0,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    expect(lockClickSpy).toHaveBeenCalledTimes(1);
    scene.update(200, 16.67);
    expect(lockClickSpy).toHaveBeenCalledTimes(1);

    // 7. Pre-shot FireEvent.inRedline syncs muzzleFlash.inRedline across boundary crossings & NaN heat never poisons smoothedHeatDeltaPerSec
    s.sim.turret.overheated = false;
    s.consumeSimEvents([
      {
        type: 'fire',
        tick: 800,
        weaponId: 'autocannon',
        muzzleX: 270,
        muzzleY: 820,
        angle: -Math.PI / 2,
        heatRatio: 0.94,
        inRedline: true,
      },
    ]);
    expect((scene as unknown as { muzzleFlash: { inRedline: boolean } }).muzzleFlash.inRedline).toBe(true);
    s.consumeSimEvents([
      {
        type: 'fire',
        tick: 801,
        weaponId: 'autocannon',
        muzzleX: 270,
        muzzleY: 820,
        angle: -Math.PI / 2,
        heatRatio: 0.72,
        inRedline: false,
      },
    ]);
    expect((scene as unknown as { muzzleFlash: { inRedline: boolean } }).muzzleFlash.inRedline).toBe(false);

    s.sim.turret.heat = Number.NaN;
    raw.recordSimHeatStep(Number.POSITIVE_INFINITY, false, 'combat', false, false);
    expect(Number.isFinite((scene as unknown as { smoothedHeatDeltaPerSec: number }).smoothedHeatDeltaPerSec)).toBe(true);
    s.sim.turret.heat = 50;

    ventSpy.mockRestore();
    lockClickSpy.mockRestore();
    s.events.emit('shutdown');
  });

  it('[Audit Finding 3.2 P2] keeps live kill impactRings >= 3.0:1 WCAG & monotonic (0% <= 50% <= 100%) when toggling [B] ON mid-lifetime', () => {
    const srgbToLin = (c: number): number => {
      const n = c / 255;
      return n <= 0.04045 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
    };
    const relLum = (hex: number): number =>
      0.2126 * srgbToLin((hex >> 16) & 0xff) +
      0.7152 * srgbToLin((hex >> 8) & 0xff) +
      0.0722 * srgbToLin(hex & 0xff);
    const blend = (fg: number, a: number, bg: number): number => {
      const cl = Math.max(0, Math.min(1, a));
      const r = Math.round(((fg >> 16) & 0xff) * cl + ((bg >> 16) & 0xff) * (1 - cl));
      const g = Math.round(((fg >> 8) & 0xff) * cl + ((bg >> 8) & 0xff) * (1 - cl));
      const b = Math.round((fg & 0xff) * cl + (bg & 0xff) * (1 - cl));
      return (r << 16) | (g << 8) | b;
    };
    const contrast = (fg: number, a: number, bg: number): number => {
      const l1 = relLum(blend(fg, a, bg));
      const l2 = relLum(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as {
      sim: SimState;
      fxGfx: MockGraphics & { lineCalls?: Array<{ color: number; alpha: number }> };
      accessibility: AccessibilitySettings;
      impactRings: Array<{
        active: boolean;
        x: number;
        y: number;
        startRadius: number;
        endRadius: number;
        color: number;
        alpha: number;
        elapsedMs: number;
        lifeMs: number;
      }>;
      consumeSimEvents: (events: readonly SimEvent[]) => boolean;
      renderWorld: (alpha: number) => void;
      events: MockEventEmitter;
    };

    // Spawn a single-kill impact ring while [B] Flash is OFF (cluster.ringAlpha = 0.22!)
    s.sim.phase = 'combat';
    const baseAcc = { ...s.accessibility };
    s.accessibility = { ...baseAcc, flashEnabled: false, flashIntensity: 0 };
    s.impactRings.forEach((r) => {
      r.active = false;
    });
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 120,
        targetId: 901,
        kind: 'ash-dragger',
        x: 270,
        y: 420,
        radius: 14,
        angle: -Math.PI / 2,
        overkillDamage: 4,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 8,
      },
    ]);
    const liveRing = s.impactRings.find((r) => r.active);
    expect(liveRing).toBeDefined();
    liveRing!.elapsedMs = 0;

    // Sample rendered ring color & alpha at 0%, 50%, 100% while the SAME ring stays alive
    const fxRaw = s.fxGfx as unknown as {
      fillStyle: (c: number, a?: number) => unknown;
      lineStyle: (w: number, c: number, a?: number) => unknown;
      clear: () => unknown;
    };
    const captured: Array<{ color: number; alpha: number }> = [];
    const origFillStyle = fxRaw.fillStyle.bind(fxRaw);
    const origLineStyle = fxRaw.lineStyle.bind(fxRaw);
    const sampleAt = (flashEnabled: boolean, flashIntensity: number) => {
      captured.length = 0;
      s.accessibility = { ...baseAcc, flashEnabled, flashIntensity };
      fxRaw.fillStyle = (color: number, alpha = 1) => {
        captured.push({ color, alpha });
        return origFillStyle(color, alpha);
      };
      fxRaw.lineStyle = (width: number, color: number, alpha = 1) => {
        captured.push({ color, alpha });
        return origLineStyle(width, color, alpha);
      };
      s.renderWorld(1);
      fxRaw.fillStyle = origFillStyle;
      fxRaw.lineStyle = origLineStyle;
      // Find the ring draw call (0xd4a56a in Flash-OFF, or remapped Flash-ON color)
      const mappedFlashColor =
        liveRing!.color === 0xef4444 || liveRing!.color === 0xf87171
          ? 0xfca5a5
          : liveRing!.color === 0xf97316 ||
              liveRing!.color === 0xb8864b ||
              liveRing!.color === 0xff6b2b ||
              liveRing!.color === 0xd4a56a ||
              liveRing!.color === 0xfb923c
            ? 0xfdba74
            : liveRing!.color === 0xd99226 || liveRing!.color === 0xf59e0b
              ? 0xfbbf24
              : liveRing!.color;
      // [Commit #44 / #161] Foreground ring smoothly interpolates 0xd4a56a -> mappedFlashColor
      // across flashIntensity in [0, 1] strictly above Pass-1 dark backing (last 0x0d1015 on fxGfx).
      // Note: single-kill 0xf8fafc rings taper alpha down to 0.61 at 25%..50%, so pick the immediate Pass-2 fill!
      let lastBackingIdx = -1;
      for (let i = captured.length - 1; i >= 0; i -= 1) {
        if (captured[i]!.color === 0x0d1015) {
          lastBackingIdx = i;
          break;
        }
      }
      const hit =
        !flashEnabled || flashIntensity <= 0
          ? captured.find((c, idx) => idx > lastBackingIdx && c.color === 0xd4a56a)
          : flashIntensity >= 1
            ? captured.find((c, idx) => idx > lastBackingIdx && c.color === mappedFlashColor)
            : captured.find((c, idx) => idx > lastBackingIdx && c.color !== 0x0d1015);
      expect(hit).toBeDefined();
      return hit!;
    };

    const bg = 0x25282f;
    // Test the live kill ring AND all remapped/warm-dark colors (0xb8864b, 0xd99226, 0xff6b2b, 0xef4444)
    // across continuous low non-zero flashIntensity (0.05), 50%, and 100%.
    const testColors = [liveRing!.color, 0xb8864b, 0xd99226, 0xff6b2b, 0xef4444];
    for (const col of testColors) {
      liveRing!.color = col;
      liveRing!.alpha = 0.22;
      liveRing!.elapsedMs = 0;

      const r0 = sampleAt(false, 0);
      const r05 = sampleAt(true, 0.05);
      const r50 = sampleAt(true, 0.5);
      const r100 = sampleAt(true, 1.0);

      expect(contrast(r0.color, r0.alpha, bg)).toBeGreaterThanOrEqual(3.0);
      expect(contrast(r05.color, r05.alpha, bg)).toBeGreaterThanOrEqual(3.0);
      expect(contrast(r50.color, r50.alpha, bg)).toBeGreaterThanOrEqual(3.0);
      expect(contrast(r100.color, r100.alpha, bg)).toBeGreaterThanOrEqual(3.0);
      const lum0 = relLum(blend(r0.color, r0.alpha, bg));
      const lum05 = relLum(blend(r05.color, r05.alpha, bg));
      const lum50 = relLum(blend(r50.color, r50.alpha, bg));
      const lum100 = relLum(blend(r100.color, r100.alpha, bg));
      expect(lum0).toBeLessThanOrEqual(lum05 + 1e-6);
      expect(lum05).toBeLessThanOrEqual(lum50 + 1e-6);
      expect(lum50).toBeLessThanOrEqual(lum100 + 1e-6);
    }

    s.events.emit('shutdown');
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
