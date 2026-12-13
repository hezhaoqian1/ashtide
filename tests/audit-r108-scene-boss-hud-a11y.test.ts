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
import { TOUCH_AUDIO_PILL_LEFT_X } from '../src/game/touchControls.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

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

interface RecordedDrawOp {
  readonly order: number;
  readonly kind: 'rect' | 'tri' | 'fillPath' | 'strokePath' | 'strokeRect';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth?: number;
  readonly x?: number;
  readonly y?: number;
  readonly w?: number;
  readonly h?: number;
  readonly cx?: number;
  readonly cy?: number;
  readonly minX?: number;
  readonly maxX?: number;
  readonly minY?: number;
  readonly maxY?: number;
}

const BOTTOM_BAR_TOP_Y = 906;
const MODAL_BOTTOM_COMBAT_VEIL_WIDTH = TOUCH_AUDIO_PILL_LEFT_X - 8;

const { MockSceneBase, MockGraphics, MockCanvas2DGraphics } = vi.hoisted(() => {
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
    public readonly fillRects: RecordedRect[] = [];
    public readonly drawOps: RecordedDrawOp[] = [];
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public fillPathCalls = 0;
    public nanCount = 0;
    public outOfRangeAlphaCount = 0;
    protected orderCounter = 0;
    protected currentColor = 0;
    protected currentAlpha = 1;
    protected currentLineWidth = 1;
    protected currentLineColor = 0;
    protected currentLineAlpha = 1;
    private pathPtsX: number[] = [];
    private pathPtsY: number[] = [];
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

    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }

    public clear(): this {
      this.fillRects.length = 0;
      this.drawOps.length = 0;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.fillPathCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
      this.orderCounter = 0;
      this.pathPtsX.length = 0;
      this.pathPtsY.length = 0;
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
      this.fillRects.push({
        order,
        x,
        y,
        w,
        h,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      this.drawOps.push({
        order,
        kind: 'rect',
        color: this.currentColor,
        alpha: this.currentAlpha,
        x,
        y,
        w,
        h,
        cx: x + w * 0.5,
        cy: y + h * 0.5,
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
      this.drawOps.push({
        order: this.orderCounter++,
        kind: 'strokeRect',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        lineWidth: this.currentLineWidth,
        x,
        y,
        w,
        h,
        cx: x + w * 0.5,
        cy: y + h * 0.5,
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
      this.pathPtsX.length = 0;
      this.pathPtsY.length = 0;
      return this;
    }

    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPtsX.push(x);
      this.pathPtsY.push(y);
      return this;
    }

    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPtsX.push(x);
      this.pathPtsY.push(y);
      return this;
    }

    public closePath(): this {
      return this;
    }

    private pathBounds(): {
      cx?: number;
      cy?: number;
      minX?: number;
      maxX?: number;
      minY?: number;
      maxY?: number;
    } {
      const n = this.pathPtsX.length;
      if (n === 0) return {};
      let sx = 0;
      let sy = 0;
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (let i = 0; i < n; i += 1) {
        const px = this.pathPtsX[i]!;
        const py = this.pathPtsY[i]!;
        sx += px;
        sy += py;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      return { cx: sx / n, cy: sy / n, minX, maxX, minY, maxY };
    }

    public fillPath(): this {
      this.fillPathCalls += 1;
      const b = this.pathBounds();
      this.drawOps.push({
        order: this.orderCounter++,
        kind: 'fillPath',
        color: this.currentColor,
        alpha: this.currentAlpha,
        ...b,
      });
      return this;
    }

    public strokePath(): this {
      this.strokePathCalls += 1;
      const b = this.pathBounds();
      this.drawOps.push({
        order: this.orderCounter++,
        kind: 'strokePath',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        lineWidth: this.currentLineWidth,
        ...b,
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

  class MockGraphics extends MockCanvas2DGraphics {
    public readonly triangles: RecordedTri[] = [];

    public override clear(): this {
      super.clear();
      this.triangles.length = 0;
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
      const order = this.orderCounter++;
      this.triangles.push({
        order,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      this.drawOps.push({
        order,
        kind: 'tri',
        color: this.currentColor,
        alpha: this.currentAlpha,
        cx: (x0 + x1 + x2) / 3,
        cy: (y0 + y1 + y2) / 3,
        minX: Math.min(x0, x1, x2),
        maxX: Math.max(x0, x1, x2),
        minY: Math.min(y0, y1, y2),
        maxY: Math.max(y0, y1, y2),
      });
      return this;
    }
  }

  class MockImage {
    public x: number;
    public y: number;
    public textureKey: string;
    public visible = true;
    public destroyed = false;
    public constructor(x: number, y: number, key: string) {
      this.x = x;
      this.y = y;
      this.textureKey = key;
    }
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
    public setTexture(key: string): this {
      this.textureKey = key;
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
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
    public readonly createdGraphics: MockGraphics[] = [];
    public readonly createdImages: MockImage[] = [];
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
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
        new MockText(x, y, text, style),
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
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

  return { MockSceneBase, MockGraphics, MockCanvas2DGraphics };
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

type MockGraphicsInst = InstanceType<typeof MockGraphics>;
type MockCanvas2DGraphicsInst = InstanceType<typeof MockCanvas2DGraphics>;

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  audioMuted: boolean;
  musicEnabled: boolean;
  musicVolume: number;
  audioPillHovered: boolean;
  a11yToastMs: number;
  windowBlurred: boolean;
  armoryOpen: boolean;
  keyboardFocusedUpgradeIndex: number;
  visualTimeMs: number;
  hudGfx: MockGraphicsInst;
  overlayGfx: MockGraphicsInst;
  a11yPillsGfx: MockGraphicsInst;
  a11yPillsImage: { textureKey: string; visible: boolean } | null;
  lastA11yPillsKey: number;
  a11yToastLabel: { text: string; visible: boolean };
  audioKeyLabel: { style: { color: string }; visible: boolean };
  shakeKeyLabel: { style: { color: string }; visible: boolean };
  flashKeyLabel: { style: { color: string }; visible: boolean };
  audioPillHoverHintLabel: { text: string; visible: boolean };
  renderHud: () => void;
  drawModalBottomCombatVeil: (
    g: MockGraphicsInst | MockCanvas2DGraphicsInst,
    alphaScale?: number,
  ) => void;
  resolveAccessibilityTier: (enabled: boolean, intensity: number) => 0 | 1 | 2;
  formatAccessibilityLevel: (enabled: boolean, intensity: number) => string;
  computeAccessibilityPillsKey: () => number;
  syncAccessibilityIconPills: () => void;
  drawAccessibilityIconPills: (
    g: MockGraphicsInst | MockCanvas2DGraphicsInst,
    offsetX?: number,
    offsetY?: number,
  ) => void;
  syncAccessibilityKeyColors: () => void;
  syncAudioPillHoverHint: () => void;
  toggleMusicMute: () => void;
  cycleShakeAccessibility: () => void;
  cycleFlashAccessibility: () => void;
}

const activeScenes: AshtideScene[] = [];

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('destroy');
  }
});

function mountCleanScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    shakeEnabled: true,
    shakeIntensity: 1,
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
  };
  s.audioMuted = false;
  s.musicEnabled = true;
  s.musicVolume = 0.6;
  return { scene, s };
}

function makeCanvas2DGraphics(scene: AshtideScene): MockCanvas2DGraphicsInst {
  const textures = (
    scene as unknown as { textures: ConstructorParameters<typeof MockCanvas2DGraphics>[0] }
  ).textures;
  return new MockCanvas2DGraphics(textures);
}

function countDarkAfterBright(
  ops: readonly RecordedDrawOp[],
  darkHexes: ReadonlySet<number>,
): number {
  let seenBright = false;
  let violations = 0;
  for (let i = 0; i < ops.length; i += 1) {
    const isDark = darkHexes.has(ops[i]!.color);
    if (isDark) {
      if (seenBright) violations += 1;
    } else {
      seenBright = true;
    }
  }
  return violations;
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 10801,
    kind: 'tidebringer-ironspine',
    name: '铁脊主宰',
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
    tidebringerId: 'tidebringer-ironspine',
    escortAuraRadius: 0,
    ...overrides,
  };
}

describe('[R108-R3 · #63O-5A R3 + Top-3 #3] HUD #22 2-Pass Clamp, A11y Fail-Closed & Modal Scrim Dock Seam', () => {
  // -------------------------------------------------------------------------
  // Item 1 [R108-P1-2b]: Bottom HUD #22 Redline Governor Pass-1 Hoist + unlockedBarW Clamp
  // -------------------------------------------------------------------------
  describe('Item 1 [R108-P1-2b]: Bottom HUD #22 Redline Governor Pass-1 hoist & unlockedBarW clamp', () => {
    it('2A: hoists #22 governor deadzone (0x5c1922/0x3b1018) to Pass-1 (darkAfterBright === 0 incl. chevron fillTriangle) and clamps 0x64748b trim, heatFill & heat_flare surge to govLockX even at heatRatio=1.0 & projRatio=1.0 (WebGL + Canvas2D)', () => {
      const { scene, s } = mountCleanScene();
      const em = getOrCreateExpansionMods(s.sim);
      em.hasRedlineGovernor = true;
      em.redlineGovForcedOverheatRatio = 0.9;

      const heatBarX = 18;
      const heatBarY = 939;
      const heatBarW = 206;
      const heatBarH = 5;
      const govLockX = heatBarX + heatBarW * 0.9; // 203.4

      const flareBoss = makeBoss({
        id: 10851,
        kind: 'tidebringer-breachfang',
        tidebringerId: 'tidebringer-breachfang',
        formIndex: 2,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 20,
        telegraphTotalTicks: 54,
      });
      s.sim.ashers = [flareBoss];
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
      s.sim.turret.inRedlineZone = true;
      s.sim.turret.overheated = false;
      s.sim.turret.shotsFired = 0; // triggers surge projection branch (not vent-ready)
      s.visualTimeMs = 180;

      const HEAT_GAUGE_DARK_HEXES = new Set<number>([
        0x1f242d,
        0x5c3a0f,
        0x2e261a,
        0x1b4258,
        0x152c3b,
        0x5c1922,
        0x3b1018,
      ]);

      const checkHudHeatGauge = (
        gfx: MockGraphicsInst | MockCanvas2DGraphicsInst,
        tag: string,
        isWebGL: boolean,
        expectCapTick: boolean,
      ) => {
        // Use (o.x ?? o.cx ?? 0) & (o.y ?? o.cy ?? 0) so the downward warning chevron fillTriangle is included!
        const gaugeOps = gfx.drawOps.filter((o) => {
          const ox = o.x ?? o.cx ?? 0;
          const oy = o.y ?? o.cy ?? 0;
          return ox >= 14 && ox <= 228 && oy >= 932 && oy <= 948;
        });
        const troughIdx = gaugeOps.findIndex((o) => o.color === 0x1f242d);
        expect(troughIdx, `${tag}: heat bar trough present`).toBeGreaterThanOrEqual(0);
        const postTroughOps = gaugeOps.slice(troughIdx);

        if (isWebGL) {
          expect(
            postTroughOps.some((o) => o.kind === 'tri'),
            `${tag}: warning chevron fillTriangle must be captured in postTroughOps`,
          ).toBe(true);
        }

        const govFrameIdx = postTroughOps.findIndex((o) => o.color === 0x5c1922);
        const govCoreIdx = postTroughOps.findIndex((o) => o.color === 0x3b1018);
        const slateTrimIdx = postTroughOps.findIndex((o) => o.color === 0x64748b);
        expect(govFrameIdx, `${tag}: 0x5c1922 governor frame emitted`).toBeGreaterThan(0);
        expect(govCoreIdx, `${tag}: 0x3b1018 governor core emitted`).toBeGreaterThan(govFrameIdx);
        expect(slateTrimIdx, `${tag}: 0x64748b slate trim emitted`).toBeGreaterThan(govCoreIdx);

        expect(
          countDarkAfterBright(postTroughOps, HEAT_GAUGE_DARK_HEXES),
          `${tag}: bottom heat gauge strict 2-Pass darkAfterBright === 0`,
        ).toBe(0);

        // Zero bright 0x64748b slate trim rects may enter x > govLockX + 0.5
        const slateTrimRects = postTroughOps.filter(
          (o) => o.kind === 'rect' && o.color === 0x64748b,
        );
        expect(slateTrimRects.length, `${tag}: slate trim drawn`).toBeGreaterThanOrEqual(4);
        for (const r of slateTrimRects) {
          expect(
            (r.x ?? 0) + (r.w ?? 0),
            `${tag}: 0x64748b slate trim must stop at govLockX (${govLockX})`,
          ).toBeLessThanOrEqual(govLockX + 0.5);
        }

        // Zero heatFill or heat_flare surge rects (y===939, h===5, non-trough, non-dark-deadzone) may enter x > govLockX + 0.5
        const barFillAndSurgeRects = postTroughOps.filter(
          (o) =>
            o.kind === 'rect' &&
            Math.abs((o.y ?? -1) - heatBarY) < 0.05 &&
            Math.abs((o.h ?? -1) - heatBarH) < 0.05 &&
            !HEAT_GAUGE_DARK_HEXES.has(o.color),
        );
        for (const r of barFillAndSurgeRects) {
          expect(
            (r.x ?? 0) + (r.w ?? 0),
            `${tag}: heatFill/surge rect (0x${r.color.toString(16)}) must not enter locked deadzone > govLockX`,
          ).toBeLessThanOrEqual(govLockX + 0.5);
        }

        // When heat_flare projects >= govLockRatio, red capX overheat-warning tick MUST still draw at govLockX!
        if (expectCapTick) {
          const capTick = postTroughOps.find(
            (o) =>
              o.kind === 'rect' &&
              Math.abs((o.w ?? 0) - 2.4) < 0.1 &&
              Math.abs((o.h ?? 0) - (heatBarH + 5)) < 0.1 &&
              Math.abs((o.cx ?? 0) - govLockX) < 0.25,
          );
          expect(capTick, `${tag}: red capX overheat-warning tick draws at govLockX`).toBeDefined();
        }

        // Pass-2 hazard hatches still draw cleanly inside the locked deadzone
        const hatchRects = postTroughOps.filter(
          (o) =>
            o.kind === 'rect' &&
            (o.x ?? 0) > govLockX &&
            Math.abs((o.w ?? 0) - 2) < 0.1 &&
            Math.abs((o.h ?? 0) - (heatBarH - 1)) < 0.1,
        );
        expect(hatchRects.length, `${tag}: Pass-2 hazard hatches present`).toBeGreaterThanOrEqual(2);
      };

      const configs = [
        { label: 'Flash-OFF 0%', flashEnabled: false, flashIntensity: 0, reducedMotion: false, cryo: false, cap: 0.9, heat: 78, overheated: false, expectCapTick: true },
        { label: 'Flash-ON 100%', flashEnabled: true, flashIntensity: 1, reducedMotion: false, cryo: false, cap: 0.9, heat: 78, overheated: false, expectCapTick: true },
        { label: 'RM=true', flashEnabled: true, flashIntensity: 1, reducedMotion: true, cryo: false, cap: 0.9, heat: 78, overheated: false, expectCapTick: true },
        { label: 'Cryo #26 + #22', flashEnabled: true, flashIntensity: 1, reducedMotion: false, cryo: true, cap: 0.9, heat: 28, overheated: false, expectCapTick: false },
        { label: 'NaN cap fallback', flashEnabled: true, flashIntensity: 1, reducedMotion: false, cryo: false, cap: Number.NaN, heat: 78, overheated: false, expectCapTick: true },
        { label: 'heatRatio=1.0 overheated clamp', flashEnabled: true, flashIntensity: 1, reducedMotion: false, cryo: false, cap: 0.9, heat: 100, overheated: true, expectCapTick: false },
        { label: 'heatRatio=0.92 + heat_flare projRatio=1.0 clamp', flashEnabled: true, flashIntensity: 1, reducedMotion: false, cryo: false, cap: 0.9, heat: 92, overheated: false, expectCapTick: true },
      ] as const;

      for (const cfg of configs) {
        em.hasCryoInversion = cfg.cryo;
        em.redlineGovForcedOverheatRatio = cfg.cap;
        s.sim.turret.heat = cfg.heat;
        s.sim.turret.overheated = cfg.overheated;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: cfg.flashEnabled,
          flashIntensity: cfg.flashIntensity,
          reducedMotion: cfg.reducedMotion,
        };

        // WebGL fast path
        s.hudGfx.clear();
        s.renderHud();
        expect(s.hudGfx.strokePathCalls, `${cfg.label} WebGL: 0 strokePath`).toBe(0);
        expect(s.hudGfx.nanCount, `${cfg.label} WebGL: 0 NaN`).toBe(0);
        checkHudHeatGauge(s.hudGfx, `${cfg.label} WebGL`, true, cfg.expectCapTick);

        // Canvas2D fallback path
        const origHud = s.hudGfx;
        const c2dHud = makeCanvas2DGraphics(scene);
        s.hudGfx = c2dHud as unknown as MockGraphicsInst;
        try {
          s.renderHud();
          expect(c2dHud.nanCount, `${cfg.label} Canvas2D: 0 NaN`).toBe(0);
          checkHudHeatGauge(c2dHud, `${cfg.label} Canvas2D`, false, cfg.expectCapTick);
        } finally {
          s.hudGfx = origHud;
        }
      }
    });
  });

  // -------------------------------------------------------------------------
  // Item 2 [R108-P1-3]: #346 Accessibility Pills, Keycaps, Hover Hint & Toast Fail-Closed
  // -------------------------------------------------------------------------
  describe('Item 2 [R108-P1-3]: Accessibility Pills, Keycaps, Hover Hint & Toast NaN/±Infinity fail-closed parity', () => {
    it('3A: resolveAccessibilityTier, formatAccessibilityLevel (incl. >1 clamping), computeAccessibilityPillsKey, drawAccessibilityIconPills, keycaps, hover hint & cycle methods fail closed on NaN / ±Infinity / <=0', () => {
      const { scene, s } = mountCleanScene();

      // Direct unit checks on resolveAccessibilityTier & formatAccessibilityLevel
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5, 0]) {
        expect(s.resolveAccessibilityTier(true, bad), `tier(true, ${String(bad)})`).toBe(0);
        expect(s.resolveAccessibilityTier(false, bad), `tier(false, ${String(bad)})`).toBe(0);
        expect(s.formatAccessibilityLevel(true, bad), `format(true, ${String(bad)})`).toBe('关');
        expect(s.formatAccessibilityLevel(false, bad), `format(false, ${String(bad)})`).toBe('关');
      }
      // Positive finite controls & >1 clamping
      expect(s.resolveAccessibilityTier(true, 0.5)).toBe(1);
      expect(s.resolveAccessibilityTier(true, 0.75)).toBe(2);
      expect(s.resolveAccessibilityTier(true, 1.0)).toBe(2);
      expect(s.formatAccessibilityLevel(true, 0.5)).toBe('50%');
      expect(s.formatAccessibilityLevel(true, 1.0)).toBe('100%');
      expect(s.formatAccessibilityLevel(true, 2.5)).toBe('100%');
      expect(s.formatAccessibilityLevel(false, 1.0)).toBe('关');

      // Non-finite shakeIntensity, flashIntensity, and musicVolume MUST agree across key, baked texture, Canvas2D draw, keycaps, and hover hint!
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        s.audioMuted = false;
        s.musicEnabled = true;
        s.musicVolume = bad;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          shakeEnabled: true,
          shakeIntensity: bad,
          flashEnabled: true,
          flashIntensity: bad,
        };
        s.audioPillHovered = true;
        s.a11yToastMs = 0;
        s.windowBlurred = false;
        s.armoryOpen = false;
        s.keyboardFocusedUpgradeIndex = -1;

        // Expected key: bgmMutedOnly=1 (bit 6 -> 64), touch=0, audioMuted=0, shakeTier=0, flashTier=0 => 64
        expect(
          s.computeAccessibilityPillsKey(),
          `bad=${String(bad)}: computeAccessibilityPillsKey encodes bgmMutedOnly=1, shakeTier=0, flashTier=0`,
        ).toBe(1 << 6);

        // Baked WebGL pill texture key matches 64
        s.lastA11yPillsKey = -1;
        s.syncAccessibilityIconPills();
        expect(s.a11yPillsImage?.textureKey, `bad=${String(bad)}: baked WebGL key`).toBe(
          'ashtide-a11y-pills-v1-64',
        );

        // Direct drawAccessibilityIconPills (Canvas2D / graphics) emits BGM-muted orange dot (0xf2a649),
        // BOTH red slash lines (0xf25c2a) for shake=0 & flash=0, and 0 NaN
        const c2d = makeCanvas2DGraphics(scene);
        s.drawAccessibilityIconPills(c2d, 0, 0);
        expect(c2d.nanCount, `bad=${String(bad)}: 0 NaN`).toBe(0);
        expect(
          c2d.drawOps.some((o) => o.kind === 'fillPath' && o.color === 0xf2a649),
          `bad=${String(bad)}: BGM-muted indicator dot drawn`,
        ).toBe(true);
        const redSlashes = c2d.drawOps.filter(
          (o) => o.kind === 'strokePath' && o.color === 0xf25c2a,
        );
        expect(redSlashes.length, `bad=${String(bad)}: 2 tier-0 slashes (shake + flash)`).toBe(2);

        // Keycap colors agree 100%: audio=#f2a649 (BGM muted), shake=#8490a3 (off), flash=#8490a3 (off)
        s.syncAccessibilityKeyColors();
        expect(s.audioKeyLabel.style.color, `bad=${String(bad)}: audio keycap`).toBe('#f2a649');
        expect(s.shakeKeyLabel.style.color, `bad=${String(bad)}: shake keycap`).toBe('#8490a3');
        expect(s.flashKeyLabel.style.color, `bad=${String(bad)}: flash keycap`).toBe('#8490a3');

        // Hover hint agrees 100% (BGM muted hint '右键 开音乐', not active '右键 关音乐')
        s.syncAudioPillHoverHint();
        expect(s.audioPillHoverHintLabel.visible).toBe(true);
        expect(s.audioPillHoverHintLabel.text).toContain('右键 开音乐');

        // Cycling shake & flash from NaN/±Inf treats tier 0 -> cycles cleanly to 100%, NEVER emits 'NaN%'
        s.cycleShakeAccessibility();
        expect(s.accessibility.shakeEnabled).toBe(true);
        expect(s.accessibility.shakeIntensity).toBe(1);
        expect(s.a11yToastLabel.text).toBe('震屏 100%');
        expect(s.a11yToastLabel.text).not.toContain('NaN');

        s.cycleFlashAccessibility();
        expect(s.accessibility.flashEnabled).toBe(true);
        expect(s.accessibility.flashIntensity).toBe(1);
        expect(s.a11yToastLabel.text).toBe('闪白 100%');
        expect(s.a11yToastLabel.text).not.toContain('NaN');

        // toggleMusicMute from non-finite volume restores DEFAULT_MUSIC_VOLUME cleanly
        s.musicEnabled = true;
        s.musicVolume = bad;
        s.toggleMusicMute();
        expect(s.musicEnabled).toBe(true);
        expect(Number.isFinite(s.musicVolume) && s.musicVolume > 0).toBe(true);
      }
    });
  });

  // -------------------------------------------------------------------------
  // Item 3 [Top-3 #3]: drawModalBottomCombatVeil Industrial Dock Seam & Uniform Top Rule
  // -------------------------------------------------------------------------
  describe('Item 3 [Top-3 #3]: drawModalBottomCombatVeil industrial dock frame & uniform y=906 top rule', () => {
    it('5A: frames x=MODAL_BOTTOM_COMBAT_VEIL_WIDTH dock seam with strict 2-Pass bevel + separator + uniform y=906 top rule matching hudGfx, preserves single 32D fillRect, and fails closed on alphaScale=0 / NaN / ±Infinity (WebGL + Canvas2D)', () => {
      const { scene, s } = mountCleanScene();
      const VEIL_DARK_HEXES = new Set<number>([0x07090d, 0x0b0f17]);

      // Read hudGfx's bottom bar y=906 top border rule color for exact luminance parity
      s.hudGfx.clear();
      s.renderHud();
      const hudTopRule = s.hudGfx.fillRects.find(
        (r) =>
          r.x === 0 &&
          r.y === BOTTOM_BAR_TOP_Y &&
          r.w === WORLD_WIDTH &&
          r.h === 1,
      );
      expect(hudTopRule, 'hudGfx draws 1px bottom bar top border rule at y=906').toBeDefined();
      const expectedTopRuleColor = hudTopRule!.color;

      // 1. Fail-closed on alphaScale = 0, negative, NaN, ±Infinity (WebGL + Canvas2D)
      for (const badScale of [0, -0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        s.overlayGfx.clear();
        s.drawModalBottomCombatVeil(s.overlayGfx, badScale);
        expect(s.overlayGfx.drawOps.length, `WebGL alphaScale=${String(badScale)}: 0 ops`).toBe(0);
        expect(s.overlayGfx.nanCount, `WebGL alphaScale=${String(badScale)}: 0 NaN`).toBe(0);

        const c2dBad = makeCanvas2DGraphics(scene);
        s.drawModalBottomCombatVeil(c2dBad, badScale);
        expect(c2dBad.drawOps.length, `Canvas2D alphaScale=${String(badScale)}: 0 ops`).toBe(0);
        expect(c2dBad.nanCount, `Canvas2D alphaScale=${String(badScale)}: 0 NaN`).toBe(0);
      }

      // 2. Active scales (1.0 full modal & 0.5 Climax Act 3 mid-fade) on BOTH WebGL and Canvas2D
      for (const scale of [1, 0.5] as const) {
        // WebGL fast path
        s.overlayGfx.clear();
        s.drawModalBottomCombatVeil(s.overlayGfx, scale);
        expect(s.overlayGfx.strokePathCalls, `WebGL scale=${scale}: 0 strokePath`).toBe(0);
        expect(s.overlayGfx.fillPathCalls, `WebGL scale=${scale}: 0 fillPath`).toBe(0);
        expect(s.overlayGfx.strokeRectCalls, `WebGL scale=${scale}: 0 strokeRect`).toBe(0);
        expect(s.overlayGfx.nanCount, `WebGL scale=${scale}: 0 NaN`).toBe(0);

        // 32D single bottom combat veil fillRect invariant preserved bit-for-bit
        expect(s.overlayGfx.fillRects.length, `WebGL scale=${scale}: exact 1 fillRect`).toBe(1);
        const veilRect = s.overlayGfx.fillRects[0]!;
        expect(veilRect.x).toBe(0);
        expect(veilRect.y).toBe(BOTTOM_BAR_TOP_Y);
        expect(veilRect.w).toBe(MODAL_BOTTOM_COMBAT_VEIL_WIDTH);
        expect(veilRect.h).toBe(WORLD_HEIGHT - BOTTOM_BAR_TOP_Y);
        expect(veilRect.color).toBe(0x07090d);
        expect(veilRect.alpha).toBeCloseTo(0.84 * scale, 5);

        // Strict 2-Pass: dark veil & 0x0b0f17 inner bevel strictly BEFORE bright 0x334155 dock separator & y=906 top rule
        expect(
          countDarkAfterBright(s.overlayGfx.drawOps, VEIL_DARK_HEXES),
          `WebGL scale=${scale}: strict 2-Pass darkAfterBright === 0`,
        ).toBe(0);

        // 1px dark inner bevel at x = MODAL_BOTTOM_COMBAT_VEIL_WIDTH - 2 .. -1, y = 907..960
        const bevelOps = s.overlayGfx.drawOps.filter((o) => o.color === 0x0b0f17);
        expect(bevelOps.length, `WebGL scale=${scale}: dark inner bevel drawn`).toBe(2);
        expect(bevelOps[0]!.alpha).toBeCloseTo(0.85 * scale, 5);
        expect(Math.min(...bevelOps.map((o) => o.minX ?? 0))).toBe(MODAL_BOTTOM_COMBAT_VEIL_WIDTH - 2);
        expect(Math.max(...bevelOps.map((o) => o.maxX ?? 0))).toBe(MODAL_BOTTOM_COMBAT_VEIL_WIDTH - 1);
        expect(Math.min(...bevelOps.map((o) => o.minY ?? 0))).toBe(BOTTOM_BAR_TOP_Y + 1);
        expect(Math.max(...bevelOps.map((o) => o.maxY ?? 0))).toBe(WORLD_HEIGHT);

        // 1px vertical industrial dock separator at x = MODAL_BOTTOM_COMBAT_VEIL_WIDTH - 1 .. MODAL_BOTTOM_COMBAT_VEIL_WIDTH, y = 907..960
        const sepOps = s.overlayGfx.drawOps.filter((o) => o.color === 0x334155);
        expect(sepOps.length, `WebGL scale=${scale}: vertical dock separator drawn`).toBe(2);
        expect(sepOps[0]!.alpha).toBeCloseTo(0.78 * scale, 5);
        expect(Math.min(...sepOps.map((o) => o.minX ?? 0))).toBe(MODAL_BOTTOM_COMBAT_VEIL_WIDTH - 1);
        expect(Math.max(...sepOps.map((o) => o.maxX ?? 0))).toBe(MODAL_BOTTOM_COMBAT_VEIL_WIDTH);
        expect(Math.min(...sepOps.map((o) => o.minY ?? 0))).toBe(BOTTOM_BAR_TOP_Y + 1);
        expect(Math.max(...sepOps.map((o) => o.maxY ?? 0))).toBe(WORLD_HEIGHT);

        // 1px uniform top border rule at y = 906..907, x = 0..MODAL_BOTTOM_COMBAT_VEIL_WIDTH matching hudGfx top rule color
        const topRuleOps = s.overlayGfx.drawOps.filter((o) => o.color === expectedTopRuleColor);
        expect(topRuleOps.length, `WebGL scale=${scale}: uniform y=906 top rule drawn`).toBe(2);
        expect(topRuleOps[0]!.alpha).toBeCloseTo(scale, 5);
        expect(Math.min(...topRuleOps.map((o) => o.minX ?? 0))).toBe(0);
        expect(Math.max(...topRuleOps.map((o) => o.maxX ?? 0))).toBe(MODAL_BOTTOM_COMBAT_VEIL_WIDTH);
        expect(Math.min(...topRuleOps.map((o) => o.minY ?? 0))).toBe(BOTTOM_BAR_TOP_Y);
        expect(Math.max(...topRuleOps.map((o) => o.maxY ?? 0))).toBe(BOTTOM_BAR_TOP_Y + 1);

        // Zero primitives spill past MODAL_BOTTOM_COMBAT_VEIL_WIDTH or above BOTTOM_BAR_TOP_Y
        for (const op of s.overlayGfx.drawOps) {
          expect(op.maxX ?? 0, `WebGL scale=${scale}: stays <= veil right edge`).toBeLessThanOrEqual(
            MODAL_BOTTOM_COMBAT_VEIL_WIDTH + 1e-6,
          );
          expect(op.minY ?? 0, `WebGL scale=${scale}: stays >= BOTTOM_BAR_TOP_Y`).toBeGreaterThanOrEqual(
            BOTTOM_BAR_TOP_Y - 1e-6,
          );
        }

        // Canvas2D fallback parity
        const c2d = makeCanvas2DGraphics(scene);
        s.drawModalBottomCombatVeil(c2d, scale);
        expect(c2d.strokePathCalls, `Canvas2D scale=${scale}: 0 strokePath`).toBe(0);
        expect(c2d.fillPathCalls, `Canvas2D scale=${scale}: 0 fillPath`).toBe(0);
        expect(c2d.nanCount, `Canvas2D scale=${scale}: 0 NaN`).toBe(0);
        expect(
          countDarkAfterBright(c2d.drawOps, VEIL_DARK_HEXES),
          `Canvas2D scale=${scale}: strict 2-Pass darkAfterBright === 0`,
        ).toBe(0);
        expect(
          c2d.fillRects.some(
            (r) =>
              r.color === 0x0b0f17 &&
              r.x === MODAL_BOTTOM_COMBAT_VEIL_WIDTH - 2 &&
              r.w === 1 &&
              r.y === BOTTOM_BAR_TOP_Y + 1 &&
              Math.abs(r.alpha - 0.85 * scale) < 1e-5,
          ),
          `Canvas2D scale=${scale}: dark inner bevel`,
        ).toBe(true);
        expect(
          c2d.fillRects.some(
            (r) =>
              r.color === 0x334155 &&
              r.x === MODAL_BOTTOM_COMBAT_VEIL_WIDTH - 1 &&
              r.w === 1 &&
              r.y === BOTTOM_BAR_TOP_Y + 1 &&
              Math.abs(r.alpha - 0.78 * scale) < 1e-5,
          ),
          `Canvas2D scale=${scale}: vertical dock separator`,
        ).toBe(true);
        expect(
          c2d.fillRects.some(
            (r) =>
              r.color === expectedTopRuleColor &&
              r.x === 0 &&
              r.w === MODAL_BOTTOM_COMBAT_VEIL_WIDTH &&
              r.y === BOTTOM_BAR_TOP_Y &&
              r.h === 1 &&
              Math.abs(r.alpha - scale) < 1e-5,
          ),
          `Canvas2D scale=${scale}: uniform y=906 top rule`,
        ).toBe(true);
      }
    });
  });
});
