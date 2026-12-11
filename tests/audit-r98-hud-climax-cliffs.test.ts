import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WORLD_HEIGHT,
  WORLD_WIDTH,
  getOrCreateExpansionMods,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import {
  CLIMAX_OUTRO_BANNER_SUBTITLE,
  CLIMAX_OUTRO_BANNER_TITLE,
  DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  type AccessibilitySettings,
  type BossPresentationState,
  type ClimaxFlashAccessibility,
  type ClimaxVictoryOutroController,
} from '../src/render/index.ts';

type ListenerFn = (...args: readonly unknown[]) => void;
type RgbTuple = readonly [number, number, number];

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function cssHexToInt(css: string): number {
  expect(css).toMatch(/^#[0-9a-f]{6}$/i);
  return Number.parseInt(css.slice(1), 16);
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function hexLum(hex: number): number {
  return rgbLum(unpackHex(hex));
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const bg = unpackHex(bgHex);
  const comp = blendFloat(unpackHex(fgHex), alpha, bg);
  const l1 = rgbLum(comp);
  const l2 = rgbLum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const { MockSceneBase, MockGraphics, MockText } = vi.hoisted(() => {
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
      if (list === undefined) return;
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

  class MockGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public clearCalls = 0;
    public readonly fillRects: RecordedRect[] = [];
    public readonly triangles: RecordedTri[] = [];
    public nanCount = 0;
    private orderCounter = 0;
    private currentColor = 0;
    private currentAlpha = 1;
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
      this.clearCalls += 1;
      this.fillRects.length = 0;
      this.triangles.length = 0;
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
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.fillRects.push({
        order: this.orderCounter++,
        x,
        y,
        w,
        h,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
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
      this.triangles.push({
        order: this.orderCounter++,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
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

    public moveTo(_x: number, _y: number): this {
      return this;
    }

    public lineTo(_x: number, _y: number): this {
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
    public readonly x: number;
    public readonly y: number;
    public readonly textureKey: string;
    public destroyed = false;

    public constructor(x: number, y: number, textureKey: string) {
      this.x = x;
      this.y = y;
      this.textureKey = textureKey;
    }

    public setOrigin(_x: number, _y?: number): this {
      return this;
    }

    public setDepth(_d: number): this {
      return this;
    }

    public setDisplaySize(_w: number, _h: number): this {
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
    public width = 60;
    public destroyed = false;
    public setColorCalls = 0;
    public setTextCalls = 0;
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
      this.setTextCalls += 1;
      this.text = next;
      this.width = next.length * 10;
      return this;
    }

    public setColor(color: string): this {
      this.setColorCalls += 1;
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
      if (typeof style.strokeThickness === 'number') this.style.strokeThickness = style.strokeThickness;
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
    public readonly createdGraphics: MockGraphics[] = [];
    public readonly canvasTarget = new MockDomTarget();
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: (_c: string): void => {},
        setViewport: (_x: number, _y: number, _w: number, _h: number): void => {},
        setOrigin: (_x: number, _y?: number): void => {},
        setZoom: (_x: number, _y?: number): void => {},
        setScroll: (_x: number, _y: number): void => {},
      },
    };
    public readonly add = {
      graphics: (): MockGraphics => {
        const g = new MockGraphics(this.textures);
        this.createdGraphics.push(g);
        return g;
      },
      image: (x: number, y: number, key: string): MockImage => new MockImage(x, y, key),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
        new MockText(x, y, text, style),
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      mouse: { disableContextMenu: (): void => {} },
      keyboard: {
        addKey: (_code: number): MockKey => new MockKey(),
        resetKeys: (): void => {},
      },
    });
    public readonly game = { canvas: this.canvasTarget };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase, MockGraphics, MockText };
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

type MockGraphicsInst = InstanceType<typeof MockGraphics>;
type MockTextInst = InstanceType<typeof MockText>;

type MutableAccessibilitySettings = {
  -readonly [K in keyof AccessibilitySettings]: AccessibilitySettings[K];
};

interface SceneInternals {
  sim: SimState;
  accessibility: MutableAccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  armoryOpen: boolean;
  hudGfx: MockGraphicsInst;
  overlayGfx: MockGraphicsInst;
  throttleSwitchFlashMs: number;
  touchThrottleDownPointerId: number | null;
  touchThrottleDownDir: 'down' | 'up' | 'cycle' | null;
  bannerTimerMs: number;
  bannerSubtitleText: string;
  bannerLabel: MockTextInst;
  bossPhaseSubLabel?: MockTextInst;
  overlayTitle: MockTextInst;
  settlementClimaxSubtitleLabel: MockTextInst;
  climaxBannerTitleLabel: MockTextInst;
  climaxBannerSubLabel: MockTextInst;
  climaxVictoryOutro: ClimaxVictoryOutroController;
  climaxVictoryTriggeredThisRun: boolean;
  settlementRollMs: number;
  endCooldownMs: number;
  lastReticleValid: boolean;
  lastReticleX: number;
  lastReticleY: number;
  lastReticleColor: number;
  lastReticleRecoilKickPx: number;
  bossPresentation: {
    getState: () => BossPresentationState;
    update: (
      input: {
        tide: number;
        tideTick: number;
        pendingSpawns: readonly [];
        activeBoss: Asher | null;
        visualTimeMs: number;
      },
      dtMs: number,
      a11y: AccessibilitySettings,
    ) => BossPresentationState;
  };
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  renderHud: () => void;
  renderOverlays: () => void;
  drawBannerPlate: (g: MockGraphicsInst) => void;
  showBanner: (message: string, durationMs: number, subtitle?: string) => void;
  resetExpansionFxPools: () => void;
  clearHeatFlareHudTagHold: () => void;
}

const activeScenes: AshtideScene[] = [];

function mountCleanScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.cinderlets = [];
  s.sim.vacuumLanes = [];
  s.sim.painShackles = [];
  s.sim.phase = 'combat';
  s.sim.tick = 400;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.fireCooldown = 999;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.bannerTimerMs = 0;
  s.throttleSwitchFlashMs = 9999;
  s.resetExpansionFxPools();
  return { scene, s };
}

function makeBossHeatFlare(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 7001,
    kind: 'ashencrown_boss',
    name: '灰冠主宰',
    archetype: 'boss',
    x: 270,
    y: 260,
    vx: 0,
    vy: 0,
    radius: 36,
    hp: 900,
    maxHp: 1200,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 20,
    contactDamage: 10,
    reward: 80,
    isBoss: true,
    telegraphKind: 'heat_flare',
    telegraphTicksLeft: 30,
    telegraphTotalTicks: 60,
    phaseTransitionTicks: 0,
    chargeInterruptStaggerTicks: 0,
    ...overrides,
  } as unknown as Asher;
}

function countHexToStringCalls(fn: () => void): number {
  let radix16Calls = 0;
  const origToString = Number.prototype.toString;
  const spy = vi.spyOn(Number.prototype, 'toString').mockImplementation(function (
    this: number,
    radix?: number,
  ): string {
    if (radix === 16) {
      radix16Calls += 1;
    }
    return origToString.call(this, radix);
  });
  try {
    fn();
  } finally {
    spy.mockRestore();
  }
  return radix16Calls;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    sc.events.emit('shutdown');
  }
});

describe('[R98-P1-5] Throttle center badge 1%->2% cliff & bottom bar switchRimAlpha 0%->1% smoothness', () => {
  it('eliminates throttle center badge 1%->2% (+0.3126 ΔL) border cliff and down/up switchRimAlpha 0%->1% cliff across all 101 steps + RM=true', () => {
    const { s } = mountCleanScene();
    const layout = DEFAULT_THROTTLE_CONTROLS_LAYOUT;
    s.sim.turret.throttleTier = 2; // Both '-' (down) and '+' (up) enabled; tierColor = 0xfbbf24
    s.throttleSwitchFlashMs = 0; // Peak switchFlashAlpha = 0.65 * fi
    s.touchThrottleDownPointerId = null;
    s.touchThrottleDownDir = null;

    const findBadgeTopTrim = (): RecordedRect => {
      const r = s.hudGfx.fillRects.find(
        (rc) =>
          Math.abs(rc.x - layout.badge.x) < 1e-4 &&
          Math.abs(rc.y - layout.badge.y) < 1e-4 &&
          Math.abs(rc.w - layout.badge.w) < 1e-4 &&
          Math.abs(rc.h - 1.2) < 1e-4,
      );
      expect(r, 'center badge top trim rect').toBeDefined();
      return r!;
    };

    const findBadgeInnerGlow = (): RecordedRect | undefined =>
      s.hudGfx.fillRects.find(
        (rc) =>
          Math.abs(rc.x - layout.badge.x) < 1e-4 &&
          Math.abs(rc.y - layout.badge.y) < 1e-4 &&
          Math.abs(rc.w - layout.badge.w) < 1e-4 &&
          Math.abs(rc.h - layout.badge.h) < 1e-4 &&
          rc.color === 0xfbbf24,
      );

    const findDownTopTrim = (): RecordedRect => {
      const r = s.hudGfx.fillRects.find(
        (rc) =>
          Math.abs(rc.x - layout.down.x) < 1e-4 &&
          Math.abs(rc.y - layout.down.y) < 1e-4 &&
          Math.abs(rc.w - layout.down.w) < 1e-4 &&
          Math.abs(rc.h - 1.2) < 1e-4,
      );
      expect(r, 'down button top trim rect').toBeDefined();
      return r!;
    };

    const findUpTopTrim = (): RecordedRect => {
      const r = s.hudGfx.fillRects.find(
        (rc) =>
          Math.abs(rc.x - layout.up.x) < 1e-4 &&
          Math.abs(rc.y - layout.up.y) < 1e-4 &&
          Math.abs(rc.w - layout.up.w) < 1e-4 &&
          Math.abs(rc.h - 1.2) < 1e-4,
      );
      expect(r, 'up button top trim rect').toBeDefined();
      return r!;
    };

    // Baseline: Flash-OFF and RM=true (with Flash=100%) must match 0% exactly
    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 1;
    s.renderHud();
    const offBadgeAlpha = findBadgeTopTrim().alpha;
    const offBadgeGlow = findBadgeInnerGlow();
    const offDownAlpha = findDownTopTrim().alpha;
    const offUpAlpha = findUpTopTrim().alpha;
    expect(offBadgeAlpha).toBeCloseTo(0.78, 6);
    expect(offBadgeGlow).toBeUndefined();
    expect(offDownAlpha).toBeCloseTo(0.82, 6);
    expect(offUpAlpha).toBeCloseTo(0.82, 6);

    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    s.renderHud();
    expect(findBadgeTopTrim().alpha).toBeCloseTo(0.78, 6);
    expect(findBadgeInnerGlow()).toBeUndefined();
    expect(findDownTopTrim().alpha).toBeCloseTo(0.82, 6);
    expect(findUpTopTrim().alpha).toBeCloseTo(0.82, 6);

    // Full 101-step sweep (0%..100%) with RM=false
    s.prefersReducedMotion = false;
    const badgeBg = unpackHex(0x141820);
    const downBg = unpackHex(0x181c23);
    const tierRgb = unpackHex(0xfbbf24);

    let prevBadgeAlpha = -1;
    let prevBadgeLumF = -1;
    let prevBadgeLum8 = -1;
    let prevRimAlpha = -1;
    let prevRimLumF = -1;
    let prevGlowAlpha = -1;

    for (let step = 0; step <= 100; step += 1) {
      s.accessibility.flashEnabled = step > 0;
      s.accessibility.flashIntensity = step / 100;
      s.renderHud();
      expect(s.hudGfx.nanCount, `badge sweep hudGfx nanCount @${step}%`).toBe(0);

      const badgeTrim = findBadgeTopTrim();
      const badgeGlow = findBadgeInnerGlow();
      const downTrim = findDownTopTrim();
      const upTrim = findUpTopTrim();

      expect(downTrim.alpha).toBeCloseTo(upTrim.alpha, 6);
      const expectedBadgeAlpha = 0.78 + 0.22 * (step / 100);
      const expectedRimAlpha = 0.82 + 0.18 * (step / 100);
      expect(badgeTrim.alpha, `badge border alpha @${step}%`).toBeCloseTo(expectedBadgeAlpha, 6);
      expect(downTrim.alpha, `switchRimAlpha @${step}%`).toBeCloseTo(expectedRimAlpha, 6);

      if (step === 0) {
        expect(badgeGlow, 'badge inner highlight absent at 0%').toBeUndefined();
      } else {
        expect(badgeGlow, `badge inner highlight drawn at ${step}%`).toBeDefined();
        expect(badgeGlow!.alpha, `badge inner glow alpha @${step}%`).toBeCloseTo(
          0.65 * (step / 100) * 0.32,
          6,
        );
      }

      const glowAlpha = badgeGlow ? badgeGlow.alpha : 0;
      const badgeLumF = rgbLum(blendFloat(tierRgb, badgeTrim.alpha, badgeBg));
      const badgeLum8 = rgbLum(blend8Bit(tierRgb, badgeTrim.alpha, badgeBg));
      const rimLumF = rgbLum(blendFloat(tierRgb, downTrim.alpha, downBg));

      if (prevBadgeAlpha >= 0) {
        expect(badgeTrim.alpha, `badge alpha monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
          prevBadgeAlpha - 1e-12,
        );
        expect(badgeLumF, `badge float lum monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
          prevBadgeLumF - 1e-12,
        );
        expect(badgeLum8, `badge 8-bit lum monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
          prevBadgeLum8 - 1e-12,
        );
        expect(badgeLumF - prevBadgeLumF, `badge no cliff ${step - 1}%->${step}%`).toBeLessThan(0.01);
        expect(glowAlpha, `badge glow monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
          prevGlowAlpha - 1e-12,
        );

        expect(downTrim.alpha, `switchRimAlpha monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
          prevRimAlpha - 1e-12,
        );
        expect(downTrim.alpha - prevRimAlpha, `switchRimAlpha no cliff ${step - 1}%->${step}%`).toBeLessThan(
          0.005,
        );
        expect(rimLumF, `switchRim float lum monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
          prevRimLumF - 1e-12,
        );
      }

      prevBadgeAlpha = badgeTrim.alpha;
      prevBadgeLumF = badgeLumF;
      prevBadgeLum8 = badgeLum8;
      prevRimAlpha = downTrim.alpha;
      prevRimLumF = rimLumF;
      prevGlowAlpha = glowAlpha;
    }

    // Pressed center badge still locks border alpha to 1.0 even at 0%
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    s.touchThrottleDownPointerId = 1;
    s.touchThrottleDownDir = 'cycle';
    s.renderHud();
    const pressedBadgeTrim = s.hudGfx.fillRects.find(
      (rc) =>
        Math.abs(rc.x - layout.badge.x) < 1e-4 &&
        Math.abs(rc.y - layout.badge.y) < 1e-4 &&
        Math.abs(rc.w - layout.badge.w) < 1e-4 &&
        Math.abs(rc.h - 2) < 1e-4,
    );
    expect(pressedBadgeTrim?.alpha).toBe(1);
  });
});

describe('[R98-P1-5] 7 HUD hot paths gated by getEffectiveUiFlashIntensity() & bossPhaseSubLabel 21-step LUT', () => {
  it('gates all 7 HUD flash paths to exact Flash-OFF baseline under reducedMotion=true (even when flashEnabled=true, flashIntensity=1)', () => {
    const { s } = mountCleanScene();
    const em = getOrCreateExpansionMods(s.sim);

    // 1. Top-right ventBarrierHp cyan shield strip & end-cap
    s.sim.cardMods.ventBarrierMax = 36;
    s.sim.cardMods.ventBarrierHp = 24;
    const captureShield = () => {
      s.renderHud();
      return s.hudGfx.fillRects
        .filter(
          (r) =>
            r.x >= 239 &&
            r.x <= 525 &&
            r.y >= 52 &&
            r.y <= 61 &&
            r.color !== 0x1f242d &&
            r.color !== 0xd9cbb5 &&
            r.color !== 0x64748b &&
            r.color !== 0xe89b3c &&
            r.color !== 0xf25c2a,
        )
        .map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, color: r.color, alpha: r.alpha }));
    };

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    const shieldOff = captureShield();
    expect(shieldOff.length).toBe(3);
    expect(shieldOff[0]!.color).toBe(0x2dd4bf);
    expect(shieldOff[0]!.alpha).toBeCloseTo(0.9, 6);
    expect(shieldOff[2]!.color).toBe(0x45d6c1);
    expect(shieldOff[2]!.alpha).toBeCloseTo(0.92, 6);

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureShield(), 'Site 1: ventBarrierHp brightens at 100% when RM=false').not.toEqual(
      shieldOff,
    );

    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureShield(), 'Site 1: ventBarrierHp RM=true == Flash-OFF').toEqual(shieldOff);
    s.sim.cardMods.ventBarrierHp = 0;

    // 2A. Heat bar Boss heat_flare vent-ready preview strip & tick
    const flareBoss = makeBossHeatFlare();
    s.sim.ashers = [flareBoss];
    s.sim.tick += 1;
    s.clearHeatFlareHudTagHold();
    s.sim.turret.shotsFired = 5;
    s.sim.turret.recoil = 0;
    s.sim.turret.fireCooldown = 0;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.6;
    s.sim.turret.overheated = false;
    s.visualTimeMs = 150;
    const captureHeatBarOverlay = () => {
      s.renderHud();
      return s.hudGfx.fillRects
        .filter((r) => r.x >= 14 && r.x <= 228 && r.y >= 933 && r.y <= 948)
        .map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, color: r.color, alpha: r.alpha }));
    };

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    const ventOff = captureHeatBarOverlay();
    expect(ventOff.some((r) => r.color === 0x5ea3cc && Math.abs(r.alpha - 0.86) < 1e-6)).toBe(true);
    expect(ventOff.some((r) => r.color === 0x7dd3fc && Math.abs(r.alpha - 0.9) < 1e-6)).toBe(true);

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureHeatBarOverlay(), 'Site 2A: heat_flare vent brightens when RM=false').not.toEqual(
      ventOff,
    );

    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureHeatBarOverlay(), 'Site 2A: heat_flare vent RM=true == Flash-OFF').toEqual(ventOff);

    // 2B. Heat bar Boss heat_flare surge preview strip & overheat cap tick
    s.clearHeatFlareHudTagHold();
    s.sim.turret.recoil = 0.5;
    s.sim.turret.fireCooldown = 10;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.88; // 88 + 18 >= 100 cap
    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    const surgeOff = captureHeatBarOverlay();
    expect(surgeOff.some((r) => r.color === 0xf59e0b && Math.abs(r.alpha - 0.86) < 1e-6)).toBe(true);
    expect(surgeOff.some((r) => r.color === 0xf4685e && Math.abs(r.alpha - 0.9) < 1e-6)).toBe(true);

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(
      captureHeatBarOverlay(),
      'Site 2B: heat_flare surge+cap brightens when RM=false',
    ).not.toEqual(surgeOff);

    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureHeatBarOverlay(), 'Site 2B: heat_flare surge+cap RM=true == Flash-OFF').toEqual(
      surgeOff,
    );
    s.sim.ashers = [];
    s.sim.tick += 1;
    s.clearHeatFlareHudTagHold();

    // 3. Heat bar #22 Redline Governor locked deadzone rails, hatches & 90% stop marker
    em.hasRedlineGovernor = true;
    em.redlineGovForcedOverheatRatio = 0.9;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.4;
    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    const govOff = captureHeatBarOverlay();
    expect(govOff.some((r) => r.color === 0xf26d6d && Math.abs(r.alpha - 0.9) < 1e-6)).toBe(true);
    expect(govOff.some((r) => r.color === 0xf48446 && Math.abs(r.alpha - 0.9) < 1e-6)).toBe(true);
    expect(govOff.some((r) => r.color === 0xf4685e && Math.abs(r.alpha - 0.92) < 1e-6)).toBe(true);

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureHeatBarOverlay(), 'Site 3: #22 redline governor brightens when RM=false').not.toEqual(
      govOff,
    );

    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureHeatBarOverlay(), 'Site 3: #22 redline governor RM=true == Flash-OFF').toEqual(govOff);
    em.hasRedlineGovernor = false;

    // 4. #24 Furnace Overpressure & #44 Capacitor Strike 5-pip HUD strips
    em.hasFurnaceOverpressure = true;
    em.furnaceStacks = 4;
    em.furnaceOverpressureArmed = true;
    em.hasCapacitorStrike = true;
    em.capacitorChargeCount = 3;
    em.capacitorCooldownTicks = 0;
    const capturePipPocket = () => {
      s.renderHud();
      return s.hudGfx.fillRects
        .filter((r) => r.x >= 130 && r.x + r.w <= 216 && r.y >= 840 && r.y + r.h <= 890)
        .map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, color: r.color, alpha: r.alpha }));
    };

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    const pipOff = capturePipPocket();
    expect(pipOff.length).toBeGreaterThan(10);

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    const pipOn = capturePipPocket();
    expect(pipOn, 'Site 4: #24/#44 pip strips differ between 0% and 100% when RM=false').not.toEqual(
      pipOff,
    );

    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(capturePipPocket(), 'Site 4: #24/#44 pip strips RM=true == Flash-OFF').toEqual(pipOff);
    em.hasFurnaceOverpressure = false;
    em.hasCapacitorStrike = false;

    // 5. Boss warning HUD ghost reticle overheat lock cross
    s.bossPresentation.update(
      {
        tide: 5,
        tideTick: 10,
        pendingSpawns: [],
        activeBoss: null,
        visualTimeMs: 200,
      },
      16,
      s.accessibility,
    );
    const warnState = s.bossPresentation.getState().warning as {
      warningActive: boolean;
      bannerAlpha: number;
      bannerSlideOffsetY: number;
    };
    warnState.warningActive = true;
    warnState.bannerAlpha = 1;
    warnState.bannerSlideOffsetY = 0;
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
    s.lastReticleValid = true;
    s.lastReticleX = 270;
    s.lastReticleY = 250; // Inside Boss warning box y=216..284
    s.lastReticleColor = 0xef4444;
    s.lastReticleRecoilKickPx = 0;
    const captureGhostCrossTris = () => {
      s.renderHud();
      return s.hudGfx.triangles
        .filter((t) => t.color === 0xe66a6a || t.color === 0xff7a7a)
        .map((t) => ({ color: t.color, alpha: t.alpha }));
    };

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    const crossOff = captureGhostCrossTris();
    expect(crossOff.length).toBeGreaterThan(0);
    expect(crossOff.every((t) => t.color === 0xe66a6a && Math.abs(t.alpha - 0.86) < 1e-6)).toBe(true);

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(
      captureGhostCrossTris(),
      'Site 5: ghost reticle lock cross brightens when RM=false',
    ).not.toEqual(crossOff);

    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureGhostCrossTris(), 'Site 5: ghost reticle lock cross RM=true == Flash-OFF').toEqual(
      crossOff,
    );
    warnState.warningActive = false;
    warnState.bannerAlpha = 0;
    s.sim.turret.overheated = false;

    // 6. drawBannerPlate bossPhaseSubLabel RM=true parity
    s.showBanner('主宰转阶段', 2000, '律令重构 · 停火泄压');
    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    s.drawBannerPlate(s.hudGfx);
    expect(s.bossPhaseSubLabel?.style.color).toBe('#e5c87b');

    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    s.drawBannerPlate(s.hudGfx);
    expect(s.bossPhaseSubLabel?.style.color, 'Site 6: bossPhaseSubLabel RM=true == #e5c87b').toBe(
      '#e5c87b',
    );
    s.bannerTimerMs = 0;

    // 7. Bottom bar #21 Gearshift surge & stale-tax bars RM=true parity
    em.hasGearshiftSurge = true;
    em.gearshiftMinShots = 1;
    em.gearshiftMaxShots = 4;
    em.gearshiftSurgeActive = true;
    em.gearshiftSurgeExpireTicks = 60;
    em.gearshiftSurgeWindowTicks = 40;
    em.gearshiftSurgeShotsUsed = 1;
    em.gearshiftSurgeOriginTier = 1; // Offensive surge
    const layout = DEFAULT_THROTTLE_CONTROLS_LAYOUT;
    const captureGearshift = () => {
      s.renderHud();
      return s.hudGfx.fillRects
        .filter(
          (r) =>
            (r.x >= layout.up.x + layout.up.w && r.x <= layout.up.x + layout.up.w + 12) ||
            (Math.abs(r.y - (layout.badge.y - 5.5)) < 1 && r.w >= layout.badge.w - 22),
        )
        .map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, color: r.color, alpha: r.alpha }));
    };

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    const gsSurgeOff = captureGearshift();
    expect(gsSurgeOff.some((r) => r.color === 0x22b8cf && Math.abs(r.alpha - 0.88) < 1e-6)).toBe(true);
    expect(gsSurgeOff.some((r) => r.color === 0xd9a438 && Math.abs(r.alpha - 0.88) < 1e-6)).toBe(true);

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureGearshift(), 'Site 7A: #21 surge bar brightens when RM=false').not.toEqual(
      gsSurgeOff,
    );

    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureGearshift(), 'Site 7A: #21 surge bar RM=true == Flash-OFF').toEqual(gsSurgeOff);

    // #21 stale-tax bar
    em.gearshiftSurgeActive = false;
    em.gearshiftStaleThresholdTicks = 100;
    em.sameTierFiringTicks = 140;
    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    const gsStaleOff = captureGearshift();
    expect(gsStaleOff.some((r) => r.color === 0xd94832 && Math.abs(r.alpha - 0.86) < 1e-6)).toBe(true);
    expect(gsStaleOff.some((r) => r.color === 0xd97324 && Math.abs(r.alpha - 0.86) < 1e-6)).toBe(true);

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureGearshift(), 'Site 7B: #21 stale-tax bar brightens when RM=false').not.toEqual(
      gsStaleOff,
    );

    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    expect(captureGearshift(), 'Site 7B: #21 stale-tax bar RM=true == Flash-OFF').toEqual(gsStaleOff);
    expect(s.hudGfx.nanCount, '7 HUD sites hudGfx nanCount').toBe(0);
  });

  it('smooths drawBannerPlate bossPhaseSubLabel (#e5c87b -> #fde68a) across 101 steps via 21-step frozen LUT with 0 inversions and 0 60Hz string allocations', () => {
    const { s } = mountCleanScene();
    s.showBanner('主宰转阶段', 2000, '律令重构 · 停火泄压');
    s.prefersReducedMotion = false;

    const distinctColors = new Set<string>();
    let prevLum = -1;

    const radix16Calls = countHexToStringCalls(() => {
      for (let step = 0; step <= 100; step += 1) {
        s.accessibility.flashEnabled = step > 0;
        s.accessibility.flashIntensity = step / 100;
        s.drawBannerPlate(s.hudGfx);
        expect(s.hudGfx.nanCount, `bossPhaseSubLabel hudGfx nanCount @${step}%`).toBe(0);

        const css = s.bossPhaseSubLabel!.style.color;
        distinctColors.add(css);
        if (step === 0) expect(css).toBe('#e5c87b');
        if (step === 100) expect(css).toBe('#fde68a');

        const hex = cssHexToInt(css);
        const lum = hexLum(hex);
        expect(contrastRatioHex(hex, 1, 0x0c0e13), `bossPhaseSubLabel WCAG @${step}%`).toBeGreaterThanOrEqual(
          4.5,
        );
        if (prevLum >= 0) {
          expect(lum, `bossPhaseSubLabel monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
            prevLum - 1e-12,
          );
          expect(lum - prevLum, `bossPhaseSubLabel no cliff ${step - 1}%->${step}%`).toBeLessThan(0.03);
        }
        prevLum = lum;
      }
    });

    expect(radix16Calls, 'zero 60Hz Number.prototype.toString(16) heap string alloc').toBe(0);
    expect(distinctColors.size, '21-step precomputed frozen LUT').toBeLessThanOrEqual(21);
    expect(distinctColors.size, 'multi-step ramp (not binary 2-color jump)').toBeGreaterThanOrEqual(15);

    // Steady 60Hz frames at 50% trigger 0 setColor calls
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 0.5;
    s.drawBannerPlate(s.hudGfx);
    const baselineSetColorCalls = s.bossPhaseSubLabel!.setColorCalls;
    for (let frame = 0; frame < 60; frame += 1) {
      s.drawBannerPlate(s.hudGfx);
    }
    expect(s.bossPhaseSubLabel!.setColorCalls).toBe(baselineSetColorCalls);
  });
});

describe('[R98-P1-4] T20 Climax outro banner & settlement card 101-step monotonic smoothness, zero 75%->76% inversion, and zero 60Hz GC', () => {
  it('smooths Act 2 climaxBannerTitleLabel (#e6b644 -> #fef08a) & climaxBannerSubLabel (#d9a441 -> #fde68a) across 101 steps with 0 inversions, RM=true gating, and 0 60Hz GC', () => {
    const { s } = mountCleanScene();
    s.sim.tide = 20;
    s.sim.phase = 'victory';
    s.climaxVictoryTriggeredThisRun = true;

    const a11yInit: ClimaxFlashAccessibility = {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    s.climaxVictoryOutro.start(true, a11yInit);
    // Advance into Act 2 tide_recede ceremonial banner hold (1850..3100ms)
    for (let i = 0; i < 6; i += 1) {
      s.climaxVictoryOutro.update(400, a11yInit);
    }
    const snap = s.climaxVictoryOutro.getSnapshot();
    expect(snap.act).toBe('tide_recede');
    expect(snap.banner.visible).toBe(true);
    expect(snap.banner.alpha).toBeGreaterThan(0.5);
    expect(snap.banner.title).toBe(CLIMAX_OUTRO_BANNER_TITLE);
    expect(snap.banner.subtitle).toBe(CLIMAX_OUTRO_BANNER_SUBTITLE);

    // RM=true parity check
    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    s.renderOverlays();
    expect(s.climaxBannerTitleLabel.style.color).toBe('#e6b644');
    expect(s.climaxBannerSubLabel.style.color).toBe('#d9a441');

    // Full 101-step sweep with zero 60Hz hex formatting allocations
    s.prefersReducedMotion = false;
    const titleColors = new Set<string>();
    const subColors = new Set<string>();
    let prevTitleLum = -1;
    let prevSubLum = -1;

    const radix16Calls = countHexToStringCalls(() => {
      for (let step = 0; step <= 100; step += 1) {
        s.accessibility.flashEnabled = step > 0;
        s.accessibility.flashIntensity = step / 100;
        s.renderOverlays();
        expect(s.overlayGfx.nanCount, `Act2 overlayGfx nanCount @${step}%`).toBe(0);

        const titleCss = s.climaxBannerTitleLabel.style.color;
        const subCss = s.climaxBannerSubLabel.style.color;
        titleColors.add(titleCss);
        subColors.add(subCss);

        if (step === 0) {
          expect(titleCss).toBe('#e6b644');
          expect(subCss).toBe('#d9a441');
        }
        if (step === 100) {
          expect(titleCss).toBe('#fef08a');
          expect(subCss).toBe('#fde68a');
        }

        const titleHex = cssHexToInt(titleCss);
        const subHex = cssHexToInt(subCss);
        const titleLum = hexLum(titleHex);
        const subLum = hexLum(subHex);

        expect(contrastRatioHex(titleHex, 1, 0x0d1017), `climaxBannerTitle WCAG @${step}%`).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(contrastRatioHex(subHex, 1, 0x0d1017), `climaxBannerSub WCAG @${step}%`).toBeGreaterThanOrEqual(
          4.5,
        );

        if (prevTitleLum >= 0) {
          expect(titleLum, `climaxBannerTitle monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
            prevTitleLum - 1e-12,
          );
          expect(titleLum - prevTitleLum, `climaxBannerTitle no cliff ${step - 1}%->${step}%`).toBeLessThan(
            0.03,
          );
          expect(subLum, `climaxBannerSub monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
            prevSubLum - 1e-12,
          );
          expect(subLum - prevSubLum, `climaxBannerSub no cliff ${step - 1}%->${step}%`).toBeLessThan(0.03);
        }

        prevTitleLum = titleLum;
        prevSubLum = subLum;
      }
    });

    expect(radix16Calls, 'zero 60Hz Number.prototype.toString(16) alloc on climax banner').toBe(0);
    expect(titleColors.size).toBeLessThanOrEqual(21);
    expect(titleColors.size).toBeGreaterThanOrEqual(15);
    expect(subColors.size).toBeLessThanOrEqual(21);
    expect(subColors.size).toBeGreaterThanOrEqual(15);

    // Steady 60Hz frames at 50% trigger 0 setColor calls
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 0.5;
    s.renderOverlays();
    const baseTitleSet = s.climaxBannerTitleLabel.setColorCalls;
    const baseSubSet = s.climaxBannerSubLabel.setColorCalls;
    for (let f = 0; f < 60; f += 1) {
      s.renderOverlays();
    }
    expect(s.climaxBannerTitleLabel.setColorCalls).toBe(baseTitleSet);
    expect(s.climaxBannerSubLabel.setColorCalls).toBe(baseSubSet);
  });

  it('smooths Act 3 climax settlement overlayTitle, settlementClimaxSubtitleLabel, innerGoldAlpha, and outerBorderColor (fixing 75%->76% B8 inversion) across all 101 steps + RM=true', () => {
    const { s } = mountCleanScene();
    s.sim.tide = 20;
    s.sim.phase = 'victory';
    s.climaxVictoryTriggeredThisRun = true;
    s.consumeSimEvents([
      { type: 'run_end', tick: 1800, outcome: 'victory', finalTide: 20, kills: 260, score: 9200 },
    ]);
    // Skip Act 1/2 hold cleanly to Act 3 full-alpha settlement
    s.climaxVictoryOutro.skipToSettlement();
    s.climaxVictoryOutro.update(500, { flashEnabled: true, flashIntensity: 1, reducedMotion: false });
    const outroSnap = s.climaxVictoryOutro.getSnapshot();
    expect(outroSnap.active, 'Act 3 climax outro active').toBe(true);
    expect(outroSnap.act, 'Act 3 climax outro in settlement act').toBe('settlement');
    s.settlementRollMs = 2000;
    s.endCooldownMs = 0;

    const findOuterTopBorder = (): RecordedRect => {
      const r = s.overlayGfx.fillRects.find(
        (rc) => rc.x === 46 && rc.w === WORLD_WIDTH - 92 && rc.h === 2 && Math.abs(rc.alpha - 0.95) < 1e-4,
      );
      expect(r, 'settlement card outer top border').toBeDefined();
      return r!;
    };

    const findInnerGoldTopBorder = (): RecordedRect => {
      const r = s.overlayGfx.fillRects.find(
        (rc) => rc.x === 51 && rc.w === WORLD_WIDTH - 102 && Math.abs(rc.h - 1.5) < 1e-4,
      );
      expect(r, 'settlement card inner gold top border').toBeDefined();
      return r!;
    };

    const findInnerCorner = (): RecordedRect => {
      const r = s.overlayGfx.fillRects.find((rc) => rc.x === 46 && rc.w === 8 && rc.h === 8);
      expect(r, 'settlement card inner gold corner accent').toBeDefined();
      return r!;
    };

    // RM=true parity check
    s.prefersReducedMotion = true;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    s.renderOverlays();
    expect(s.overlayTitle.style.color).toBe('#e6b644');
    expect(s.settlementClimaxSubtitleLabel.style.color).toBe('#d9a441');
    expect(findOuterTopBorder().color).toBe(0xd99226);
    expect(findInnerGoldTopBorder().color).toBe(0xd99226);
    expect(findInnerGoldTopBorder().alpha).toBeCloseTo(0.8, 6);
    expect(findInnerCorner().alpha).toBeCloseTo(0.8, 6);

    // Full 101-step sweep with zero 60Hz hex formatting allocations
    s.prefersReducedMotion = false;
    const cardBg = unpackHex(0x161922);
    const veilBg = unpackHex(0x07090d);

    const titleColors = new Set<string>();
    const subColors = new Set<string>();

    let prevTitleLum = -1;
    let prevSubLum = -1;
    let prevInnerAlpha = -1;
    let prevInnerLumF = -1;
    let prevInnerLum8 = -1;
    let prevOuterLumRaw = -1;
    let prevOuterLumCardF = -1;
    let prevOuterLumCard8 = -1;
    let prevOuterLumVeilF = -1;
    let prevOuterLumVeil8 = -1;
    let outer75Hex = 0;
    let outer76Hex = 0;

    const radix16Calls = countHexToStringCalls(() => {
      for (let step = 0; step <= 100; step += 1) {
        s.accessibility.flashEnabled = step > 0;
        s.accessibility.flashIntensity = step / 100;
        s.renderOverlays();
        expect(s.overlayGfx.nanCount, `Act3 overlayGfx nanCount @${step}%`).toBe(0);

        const titleCss = s.overlayTitle.style.color;
        const subCss = s.settlementClimaxSubtitleLabel.style.color;
        const outerRect = findOuterTopBorder();
        const innerRect = findInnerGoldTopBorder();
        const cornerRect = findInnerCorner();

        titleColors.add(titleCss);
        subColors.add(subCss);

        if (step === 0) {
          expect(titleCss).toBe('#e6b644');
          expect(subCss).toBe('#d9a441');
          expect(outerRect.color).toBe(0xd99226);
          expect(innerRect.color).toBe(0xd99226);
          expect(innerRect.alpha).toBeCloseTo(0.8, 6);
        }
        if (step === 100) {
          expect(titleCss).toBe('#fde047');
          expect(subCss).toBe('#fde68a');
          expect(outerRect.color).toBe(0xfbbf24);
          expect(innerRect.color).toBe(0xfde047);
          expect(innerRect.alpha).toBeCloseTo(0.88, 6);
        }
        if (step === 75) outer75Hex = outerRect.color;
        if (step === 76) outer76Hex = outerRect.color;

        const expectedInnerAlpha = 0.8 + 0.08 * (step / 100);
        expect(innerRect.alpha, `innerGoldAlpha @${step}%`).toBeCloseTo(expectedInnerAlpha, 6);
        expect(cornerRect.alpha, `innerCornerAlpha @${step}%`).toBeCloseTo(expectedInnerAlpha, 6);

        const titleHex = cssHexToInt(titleCss);
        const subHex = cssHexToInt(subCss);
        const titleLum = hexLum(titleHex);
        const subLum = hexLum(subHex);
        expect(contrastRatioHex(titleHex, 1, 0x161922), `overlayTitle WCAG @${step}%`).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(
          contrastRatioHex(subHex, 1, 0x161922),
          `settlementClimaxSubtitle WCAG @${step}%`,
        ).toBeGreaterThanOrEqual(4.5);

        const innerRgb = unpackHex(innerRect.color);
        const innerLumF = rgbLum(blendFloat(innerRgb, innerRect.alpha, cardBg));
        const innerLum8 = rgbLum(blend8Bit(innerRgb, innerRect.alpha, cardBg));

        const outerRgb = unpackHex(outerRect.color);
        const outerLumRaw = rgbLum(outerRgb);
        const outerLumCardF = rgbLum(blendFloat(outerRgb, outerRect.alpha, cardBg));
        const outerLumCard8 = rgbLum(blend8Bit(outerRgb, outerRect.alpha, cardBg));
        const outerLumVeilF = rgbLum(blendFloat(outerRgb, outerRect.alpha, veilBg));
        const outerLumVeil8 = rgbLum(blend8Bit(outerRgb, outerRect.alpha, veilBg));

        if (prevTitleLum >= 0) {
          expect(titleLum, `overlayTitle monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
            prevTitleLum - 1e-12,
          );
          expect(titleLum - prevTitleLum, `overlayTitle no cliff ${step - 1}%->${step}%`).toBeLessThan(0.03);

          expect(subLum, `settlementSubtitle monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
            prevSubLum - 1e-12,
          );
          expect(subLum - prevSubLum, `settlementSubtitle no cliff ${step - 1}%->${step}%`).toBeLessThan(
            0.03,
          );

          expect(innerRect.alpha, `innerGoldAlpha monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
            prevInnerAlpha - 1e-12,
          );
          expect(innerRect.alpha - prevInnerAlpha, `innerGoldAlpha no cliff ${step - 1}%->${step}%`).toBeLessThan(
            0.002,
          );
          expect(innerLumF, `innerGold float lum monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
            prevInnerLumF - 1e-12,
          );
          expect(innerLum8, `innerGold 8-bit lum monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
            prevInnerLum8 - 1e-12,
          );

          expect(outerLumRaw, `outerBorder raw lum monotonic ${step - 1}%->${step}%`).toBeGreaterThanOrEqual(
            prevOuterLumRaw - 1e-12,
          );
          expect(
            outerLumCardF,
            `outerBorder card float lum monotonic ${step - 1}%->${step}%`,
          ).toBeGreaterThanOrEqual(prevOuterLumCardF - 1e-12);
          expect(
            outerLumCard8,
            `outerBorder card 8-bit lum monotonic ${step - 1}%->${step}%`,
          ).toBeGreaterThanOrEqual(prevOuterLumCard8 - 1e-12);
          expect(
            outerLumVeilF,
            `outerBorder veil float lum monotonic ${step - 1}%->${step}%`,
          ).toBeGreaterThanOrEqual(prevOuterLumVeilF - 1e-12);
          expect(
            outerLumVeil8,
            `outerBorder veil 8-bit lum monotonic ${step - 1}%->${step}%`,
          ).toBeGreaterThanOrEqual(prevOuterLumVeil8 - 1e-12);
          expect(
            outerLumRaw - prevOuterLumRaw,
            `outerBorder no cliff ${step - 1}%->${step}%`,
          ).toBeLessThan(0.03);
        }

        prevTitleLum = titleLum;
        prevSubLum = subLum;
        prevInnerAlpha = innerRect.alpha;
        prevInnerLumF = innerLumF;
        prevInnerLum8 = innerLum8;
        prevOuterLumRaw = outerLumRaw;
        prevOuterLumCardF = outerLumCardF;
        prevOuterLumCard8 = outerLumCard8;
        prevOuterLumVeilF = outerLumVeilF;
        prevOuterLumVeil8 = outerLumVeil8;
      }
    });

    // Explicitly verify 75% -> 76% outer border luminance never inverts
    expect(hexLum(outer76Hex), 'outerBorder 75%->76% no B8 inversion').toBeGreaterThanOrEqual(
      hexLum(outer75Hex) - 1e-12,
    );
    expect(radix16Calls, 'zero 60Hz Number.prototype.toString(16) alloc on settlement card').toBe(0);
    expect(titleColors.size).toBeLessThanOrEqual(21);
    expect(titleColors.size).toBeGreaterThanOrEqual(15);
    expect(subColors.size).toBeLessThanOrEqual(21);
    expect(subColors.size).toBeGreaterThanOrEqual(15);

    // Steady 60Hz frames at 50% trigger 0 setColor calls (real Act 3 redraw path)
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 0.5;
    s.renderOverlays();
    const baseTitleSet = s.overlayTitle.setColorCalls;
    const baseSubSet = s.settlementClimaxSubtitleLabel.setColorCalls;
    for (let f = 0; f < 60; f += 1) {
      s.renderOverlays();
    }
    expect(s.overlayTitle.setColorCalls).toBe(baseTitleSet);
    expect(s.settlementClimaxSubtitleLabel.setColorCalls).toBe(baseSubSet);
    expect(s.overlayGfx.nanCount, 'zero NaN draws on overlayGfx').toBe(0);
  });

  it('fails closed on NaN/±Infinity/negative flashIntensity (exact 0% steady baseline) and clamps >1 to exact 100% across all 4 LUTs, HUD paths, throttle badge, and Act 3 settlement with 0 NaN draws', () => {
    const { s } = mountCleanScene();
    const failClosedValues = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -0.5,
    ] as const;

    // 1. HUD hot paths + throttle center badge + drawBannerPlate bossPhaseSubLabel
    s.sim.phase = 'combat';
    s.sim.turret.heat = 75;
    s.sim.turret.inRedlineZone = true;
    s.sim.cardMods.ventBarrierHp = 35;
    s.throttleSwitchFlashMs = 0;
    s.showBanner('执潮者阶段切换', 2000, '灰潮律令已激活');

    const em = s.sim.expansionMods!;
    em.hasGearshiftSurge = true;
    em.gearshiftMinShots = 1;
    em.gearshiftMaxShots = 4;
    em.gearshiftSurgeActive = true;
    em.gearshiftSurgeExpireTicks = 60;
    em.gearshiftSurgeWindowTicks = 40;
    em.gearshiftSurgeShotsUsed = 1;
    em.gearshiftSurgeOriginTier = 1;

    const layout = DEFAULT_THROTTLE_CONTROLS_LAYOUT;
    const captureHud = (flashEnabled: boolean, flashIntensity: number) => {
      s.prefersReducedMotion = false;
      s.accessibility.flashEnabled = flashEnabled;
      s.accessibility.flashIntensity = flashIntensity;
      s.hudGfx.clear();
      s.renderHud();
      s.drawBannerPlate(s.hudGfx);
      expect(s.hudGfx.nanCount, `hudGfx nanCount @fi=${String(flashIntensity)}`).toBe(0);
      // Scope HUD rect equality to #63C-2C's own getEffectiveUiFlashIntensity() surfaces
      // (top HP bar ventBarrierHp cyan shield, #21 gearshift surge bar, and throttle down/up switchRimAlpha borders)
      const shieldRects = s.hudGfx.fillRects
        .filter((r) => r.x >= 239 && r.x <= 525 && r.y >= 52 && r.y <= 61)
        .map((r) => ({
          x: Number(r.x.toFixed(3)),
          y: Number(r.y.toFixed(3)),
          w: Number(r.w.toFixed(3)),
          h: Number(r.h.toFixed(3)),
          color: r.color,
          alpha: Number(r.alpha.toFixed(6)),
        }));
      const uiFiRects = s.hudGfx.fillRects
        .filter(
          (r) =>
            (r.x >= 239 && r.x <= 525 && r.y >= 52 && r.y <= 61) ||
            (r.x >= layout.up.x + layout.up.w && r.x <= layout.up.x + layout.up.w + 12) ||
            (Math.abs(r.y - (layout.badge.y - 5.5)) < 1 && r.w >= layout.badge.w - 22) ||
            (r.x === layout.down.x && r.y === layout.down.y && r.h <= 1.5) ||
            (r.x === layout.up.x && r.y === layout.up.y && r.h <= 1.5),
        )
        .map((r) => ({
          x: Number(r.x.toFixed(3)),
          y: Number(r.y.toFixed(3)),
          w: Number(r.w.toFixed(3)),
          h: Number(r.h.toFixed(3)),
          color: r.color,
          alpha: Number(r.alpha.toFixed(6)),
        }));
      const badgeBorderRects = s.hudGfx.fillRects
        .filter((r) => r.x === layout.badge.x && r.y === layout.badge.y && r.h <= 1.5)
        .map((r) => ({ color: r.color, alpha: Number(r.alpha.toFixed(6)) }));
      const badgeInnerGlow = s.hudGfx.fillRects.find(
        (r) =>
          Math.abs(r.x - layout.badge.x) < 1e-4 &&
          Math.abs(r.y - layout.badge.y) < 1e-4 &&
          Math.abs(r.w - layout.badge.w) < 1e-4 &&
          Math.abs(r.h - layout.badge.h) < 1e-4 &&
          r.color !== 0x141820 &&
          r.color !== 0x1e2634,
      );
      return {
        shieldRects,
        uiFiRects,
        badgeBorderRects,
        badgeInnerGlow,
        bossSubCss: s.bossPhaseSubLabel?.style.color ?? '',
      };
    };

    const hudZero = captureHud(false, 0);
    const hudFull = captureHud(true, 1);
    expect(hudZero.bossSubCss).toBe('#e5c87b');
    expect(hudFull.bossSubCss).toBe('#fde68a');
    expect(hudZero.shieldRects.length, 'top ventBarrierHp cyan shield matched >= 3 rects').toBeGreaterThanOrEqual(3);
    expect(hudZero.shieldRects, 'top ventBarrierHp brightens at 100%').not.toEqual(hudFull.shieldRects);
    expect(hudZero.uiFiRects.length).toBeGreaterThan(0);
    expect(hudZero.uiFiRects).not.toEqual(hudFull.uiFiRects);
    expect(hudZero.badgeInnerGlow).toBeUndefined();
    expect(hudFull.badgeInnerGlow).toBeDefined();

    for (const badFi of failClosedValues) {
      const sample = captureHud(true, badFi);
      expect(sample.bossSubCss, `bossPhaseSubLabel fail-closed @${String(badFi)}`).toBe('#e5c87b');
      expect(sample.shieldRects, `top ventBarrierHp fail-closed @${String(badFi)}`).toEqual(
        hudZero.shieldRects,
      );
      expect(sample.uiFiRects, `HUD uiFi rects fail-closed @${String(badFi)}`).toEqual(
        hudZero.uiFiRects,
      );
      expect(sample.badgeBorderRects, `throttle badge border fail-closed @${String(badFi)}`).toEqual(
        hudZero.badgeBorderRects,
      );
      expect(sample.badgeInnerGlow, `throttle badge inner glow suppressed @${String(badFi)}`).toBeUndefined();
    }
    const hudOver = captureHud(true, 1.5);
    expect(hudOver.bossSubCss, 'bossPhaseSubLabel clamped @1.5').toBe('#fde68a');
    expect(hudOver.shieldRects, 'top ventBarrierHp clamped @1.5').toEqual(hudFull.shieldRects);
    expect(hudOver.uiFiRects, 'HUD uiFi rects clamped @1.5').toEqual(hudFull.uiFiRects);
    expect(hudOver.badgeBorderRects, 'throttle badge border clamped @1.5').toEqual(
      hudFull.badgeBorderRects,
    );
    expect(hudOver.badgeInnerGlow?.alpha, 'throttle badge inner glow clamped @1.5').toBeCloseTo(
      hudFull.badgeInnerGlow!.alpha,
      6,
    );

    // 2. Act 2 climax banner LUT fail-closed & >1 clamp
    s.sim.tide = 20;
    s.sim.phase = 'victory';
    s.climaxVictoryTriggeredThisRun = true;
    const a11yInit: ClimaxFlashAccessibility = {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    };
    s.climaxVictoryOutro.start(true, a11yInit);
    for (let i = 0; i < 6; i += 1) {
      s.climaxVictoryOutro.update(400, a11yInit);
    }
    expect(s.climaxVictoryOutro.getSnapshot().act).toBe('tide_recede');

    for (const badFi of failClosedValues) {
      s.prefersReducedMotion = false;
      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = badFi;
      s.renderOverlays();
      expect(s.overlayGfx.nanCount, `Act2 overlayGfx nanCount @${String(badFi)}`).toBe(0);
      expect(s.climaxBannerTitleLabel.style.color, `Act2 title @${String(badFi)}`).toBe('#e6b644');
      expect(s.climaxBannerSubLabel.style.color, `Act2 sub @${String(badFi)}`).toBe('#d9a441');
    }
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1.5;
    s.renderOverlays();
    expect(s.overlayGfx.nanCount, 'Act2 overlayGfx nanCount @1.5').toBe(0);
    expect(s.climaxBannerTitleLabel.style.color, 'Act2 title clamped @1.5').toBe('#fef08a');
    expect(s.climaxBannerSubLabel.style.color, 'Act2 sub clamped @1.5').toBe('#fde68a');

    // 3. Act 3 settlement LUT + outer/inner gold borders fail-closed & >1 clamp
    s.consumeSimEvents([
      { type: 'run_end', tick: 1800, outcome: 'victory', finalTide: 20, kills: 260, score: 9200 },
    ]);
    s.climaxVictoryOutro.skipToSettlement();
    s.climaxVictoryOutro.update(500, a11yInit);
    expect(s.climaxVictoryOutro.getSnapshot().active).toBe(true);
    expect(s.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
    s.settlementRollMs = 2000;
    s.endCooldownMs = 0;

    const getSettlementEdges = () => {
      const outer = s.overlayGfx.fillRects.find(
        (rc) => rc.x === 46 && rc.w === WORLD_WIDTH - 92 && rc.h === 2 && Math.abs(rc.alpha - 0.95) < 1e-4,
      );
      const inner = s.overlayGfx.fillRects.find(
        (rc) => rc.x === 51 && rc.w === WORLD_WIDTH - 102 && Math.abs(rc.h - 1.5) < 1e-4,
      );
      expect(outer).toBeDefined();
      expect(inner).toBeDefined();
      return { outer: outer!, inner: inner! };
    };

    for (const badFi of failClosedValues) {
      s.prefersReducedMotion = false;
      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = badFi;
      s.renderOverlays();
      expect(s.overlayGfx.nanCount, `Act3 overlayGfx nanCount @${String(badFi)}`).toBe(0);
      expect(s.overlayTitle.style.color, `Act3 title @${String(badFi)}`).toBe('#e6b644');
      expect(s.settlementClimaxSubtitleLabel.style.color, `Act3 sub @${String(badFi)}`).toBe('#d9a441');
      const edges = getSettlementEdges();
      expect(edges.outer.color, `Act3 outer @${String(badFi)}`).toBe(0xd99226);
      expect(edges.inner.color, `Act3 inner @${String(badFi)}`).toBe(0xd99226);
      expect(edges.inner.alpha, `Act3 innerAlpha @${String(badFi)}`).toBeCloseTo(0.8, 6);
    }

    s.prefersReducedMotion = false;
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1.5;
    s.renderOverlays();
    expect(s.overlayGfx.nanCount, 'Act3 overlayGfx nanCount @1.5').toBe(0);
    expect(s.overlayTitle.style.color, 'Act3 title clamped @1.5').toBe('#fde047');
    expect(s.settlementClimaxSubtitleLabel.style.color, 'Act3 sub clamped @1.5').toBe('#fde68a');
    const overEdges = getSettlementEdges();
    expect(overEdges.outer.color, 'Act3 outer clamped @1.5').toBe(0xfbbf24);
    expect(overEdges.inner.color, 'Act3 inner clamped @1.5').toBe(0xfde047);
    expect(overEdges.inner.alpha, 'Act3 innerAlpha clamped @1.5').toBeCloseTo(0.88, 6);
  });
});
