import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveBossAudioProfile } from '../src/audio/types.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  type AccessibilitySettings,
  type EntityLodTier,
} from '../src/render/index.ts';
import { getOrCreateExpansionMods } from '../src/sim/cardsExpansion.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

type RgbTuple = readonly [number, number, number];

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function rgbLum(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function hexToRgb(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function blendOverRgb(fgHex: number, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  const [fr, fg, fb] = hexToRgb(fgHex);
  const [br, bgc, bb] = bg;
  return [
    fr * a + br * (1 - a),
    fg * a + bgc * (1 - a),
    fb * a + bb * (1 - a),
  ];
}

function contrastRatioRgb(fg: RgbTuple, bg: RgbTuple): number {
  const lFg = rgbLum(fg[0], fg[1], fg[2]);
  const lBg = rgbLum(bg[0], bg[1], bg[2]);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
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

interface RecordedStrokeSegment {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedFillPoly {
  readonly order: number;
  readonly points: readonly { readonly x: number; readonly y: number }[];
  readonly color: number;
  readonly alpha: number;
}

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

class SpotCheckGraphics {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public rects: RecordedRect[] = [];
  public strokeSegments: RecordedStrokeSegment[] = [];
  public fillPolys: RecordedFillPoly[] = [];
  public strokePathCalls = 0;
  private pathPoints: Array<{ x: number; y: number }> = [];
  private penX = 0;
  private penY = 0;
  private subSegments: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.rects.length = 0;
    this.strokeSegments.length = 0;
    this.fillPolys.length = 0;
    this.strokePathCalls = 0;
    this.pathPoints.length = 0;
    this.subSegments.length = 0;
    return this;
  }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x = 0, y = 0, w = 0, h = 0): this {
    this.rects.push({
      order: this.opSeq++,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  public strokeRect(): this { return this; }
  public fillCircle(): this { return this; }
  public strokeCircle(): this { return this; }
  public fillRoundedRect(): this { return this; }
  public strokeRoundedRect(): this { return this; }
  public fillEllipse(): this { return this; }
  public lineBetween(): this { return this; }
  public arc(): this { return this; }
  public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({
      order: this.opSeq++,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  public beginPath(): this {
    this.pathPoints = [];
    this.subSegments = [];
    return this;
  }
  public moveTo(x: number, y: number): this {
    this.penX = x;
    this.penY = y;
    this.pathPoints.push({ x, y });
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.subSegments.push({ x0: this.penX, y0: this.penY, x1: x, y1: y });
    this.penX = x;
    this.penY = y;
    this.pathPoints.push({ x, y });
    return this;
  }
  public closePath(): this { return this; }
  public fillPath(): this {
    if (this.pathPoints.length > 0) {
      this.fillPolys.push({
        order: this.opSeq++,
        points: this.pathPoints.slice(),
        color: this.fillColor,
        alpha: this.fillAlpha,
      });
    }
    this.pathPoints = [];
    this.subSegments = [];
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    const order = this.opSeq++;
    for (const seg of this.subSegments) {
      this.strokeSegments.push({
        order,
        x0: seg.x0,
        y0: seg.y0,
        x1: seg.x1,
        y1: seg.y1,
        width: this.lineWidth,
        color: this.lineColor,
        alpha: this.lineAlpha,
      });
    }
    this.pathPoints = [];
    this.subSegments = [];
    return this;
  }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

function makeCanvas2DGraphics(): SpotCheckGraphics {
  const g = new SpotCheckGraphics();
  (g as unknown as { fillTriangle: undefined }).fillTriangle = undefined;
  return g;
}

const { MockSceneBase } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();
    public on(event: string, fn: Listener): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }
    public once(event: string, fn: Listener): this {
      const wrapped: Listener = (...args: unknown[]) => {
        this.off(event, wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }
    public off(event: string, fn: Listener): this {
      this.map.get(event)?.delete(fn);
      return this;
    }
    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 64;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setStroke(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillEllipse(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly inputEmitter = new Emitter();
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string) => new StubText(x, y, text),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => this.inputEmitter.on(ev, fn),
      off: (ev: string, fn: Listener) => this.inputEmitter.off(ev, fn),
      emit: (ev: string, ...args: unknown[]) => this.inputEmitter.emit(ev, ...args),
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
        },
      },
    };
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100, NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  visualTimeMs: number;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  armoryOpen: boolean;
  armoryInputLockMs: number;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  pillPointerCaptured: boolean;
  suppressLeftFireUntilRelease: boolean;
  activePointerIds: Set<number>;
  touchIdentifierToPointerId: Map<number, number>;
  touchA11yPillDownPointerId: number | null;
  touchThrottleDownPointerId: number | null;
  touchTracker: {
    isAimPointerActive(): boolean;
    hasActiveTouchPointer(): boolean;
    isUiPointerCaptured(id: number): boolean;
    isPointerSuppressed(id: number): boolean;
    beginModalSession(nowMs: number): void;
  };
  bossDeathFx: {
    triggerBossDeath(
      x: number,
      y: number,
      radius: number,
      bounds: { left: number; right: number; top: number; bottom: number },
      seed: number,
      a11y: AccessibilitySettings,
    ): void;
    syncAccessibility(a11y: AccessibilitySettings): unknown;
    getActiveExplosionsView(): readonly {
      readonly x: number;
      readonly y: number;
      readonly radius: number;
      readonly alpha: number;
      readonly sparkCount: number;
      readonly sparkSeedAngle: number;
    }[];
  };
  lastBossDeathFeedback: unknown;
  bossPresentation: { reset(): void };
  soundEngine: {
    playBossWarningHorn(bossHint?: string | number): boolean;
  };
  input: { emit(ev: string, ...args: unknown[]): void };
  events: { emit(ev: string, ...args: unknown[]): void };
  hudGfx: SpotCheckGraphics;
  drawBossDeathExplosions(fx: SpotCheckGraphics, flashVisible: boolean): void;
  drawTurret(g: SpotCheckGraphics, fx: SpotCheckGraphics, renderAngle: number, renderRecoil: number): void;
  renderHud(): void;
  getActiveBossHeatFlareAdd(): number;
  drawAsher(
    g: SpotCheckGraphics,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: EntityLodTier,
    skipGroundAura?: boolean,
  ): void;
  updateVisualEffects(rawDtMs: number, effDtMs: number, hitstopFreezeMs?: number): void;
  openArmory(inputLockMs?: number): void;
  closeArmoryResumeRun(fromPointerClick?: boolean): void;
}

interface PointerStub {
  id: number;
  x: number;
  y: number;
  button: number;
  wasTouch: boolean;
  wasCanceled: boolean;
  identifier?: number;
  pointerType: string;
  isDown: boolean;
  leftButtonDown: () => boolean;
  rightButtonDown: () => boolean;
}

function makePointer(
  id: number,
  x: number,
  y: number,
  wasTouch: boolean,
  isDown: boolean,
  touchIdentifier?: number,
): PointerStub {
  return {
    id,
    x,
    y,
    button: 0,
    wasTouch,
    wasCanceled: false,
    ...(touchIdentifier !== undefined ? { identifier: touchIdentifier } : {}),
    pointerType: wasTouch ? 'touch' : 'mouse',
    isDown,
    leftButtonDown: () => isDown,
    rightButtonDown: () => false,
  };
}

function makeBreachfangBoss(overrides: Partial<Asher> = {}): Asher {
  const def = TIDEBRINGER_BY_ID['tidebringer-breachfang'];
  return {
    id: 7001,
    kind: 'tidebringer-breachfang',
    name: def.name,
    archetype: 'warden',
    tidebringerId: 'tidebringer-breachfang',
    x: 270,
    y: 360,
    vx: 0,
    vy: 0,
    radius: def.bodyRadius,
    hp: 3000,
    maxHp: 3000,
    armor: 20,
    hardness: 1,
    shield: 0,
    maxShield: 0,
    speed: 24,
    contactDamage: 30,
    reward: 200,
    isBoss: true,
    formIndex: 2,
    hitFlashMs: 0,
    entranceComplete: true,
    telegraphKind: 'heat_flare',
    telegraphTicksLeft: 30,
    telegraphTotalTicks: 54,
    ...overrides,
  };
}

/** Extracts exact thickness & length of a thick-line quad emitted by fillThickLineFast (2 triangles). */
function quadMetricsFromTriPair(
  t0: RecordedTri,
  t1: RecordedTri,
): { readonly width: number; readonly length: number; readonly cx: number; readonly cy: number } {
  const d01 = Math.hypot(t0.x1 - t0.x0, t0.y1 - t0.y0);
  const d12 = Math.hypot(t0.x2 - t0.x1, t0.y2 - t0.y1);
  const width = Math.min(d01, d12);
  const length = Math.max(d01, d12);
  const cx = (t0.x0 + t0.x1 + t0.x2 + t1.x2) * 0.25;
  const cy = (t0.y0 + t0.y1 + t0.y2 + t1.y2) * 0.25;
  return { width, length, cx, cy };
}

describe('Spot-Check Recent Stack Audit Fixes (#3, #4, #5, #6)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, v); },
        removeItem: (k: string) => { storage.delete(k); },
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('[Spot-Check #3] Boss Death Explosion 10 radial spark rays dark 0x0d1015 backing (WebGL + Canvas2D)', () => {
    it('paints 4.0px 0x0d1015 @ clamp(b.alpha*0.80,0,0.80) backing before every 2.2px ray on WebGL (0 strokePath) and Canvas2D with WCAG CR >= 3.0:1 over #685434 and strict Flash monotonicity', () => {
      const CENTERLINE_HEX = 0x685434;
      const ASPHALT_HEX = 0x25282f;
      const tiers = [
        { label: '0% OFF', flashEnabled: false, flashIntensity: 0 },
        { label: '50% ON', flashEnabled: true, flashIntensity: 0.5 },
        { label: '100% ON', flashEnabled: true, flashIntensity: 1.0 },
      ] as const;

      let prevLumCenterline = -1;
      let prevLumAsphalt = -1;

      for (const tier of tiers) {
        const scene = new AshtideScene();
        scene.create();
        const s = scene as unknown as SceneProbe;
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        s.accessibility = a11y;
        s.bossDeathFx.triggerBossDeath(
          270,
          360,
          44,
          { left: ROAD_LEFT, right: ROAD_RIGHT, top: TOP_ENGAGE_Y, bottom: DEFENSE_LINE_Y },
          1337,
          a11y,
        );
        s.lastBossDeathFeedback = s.bossDeathFx.syncAccessibility(a11y);

        const blasts = s.bossDeathFx.getActiveExplosionsView();
        expect(blasts.length).toBeGreaterThanOrEqual(1);
        const blast = blasts[0]!;
        const expectedRayCount = Math.min(10, blast.sparkCount);
        expect(expectedRayCount).toBeGreaterThanOrEqual(8);
        const expectedBackingAlpha = Math.max(0, Math.min(0.8, blast.alpha * 0.8));
        const expectedRayColor = tier.flashEnabled && tier.flashIntensity > 0 ? 0xfde047 : 0xd4a56a;
        const expectedRayAlpha =
          blast.alpha *
          (tier.flashEnabled && tier.flashIntensity > 0
            ? 0.58 + 0.34 * tier.flashIntensity
            : 0.72);

        // --- A. WebGL path ---
        const webglFx = new SpotCheckGraphics();
        s.drawBossDeathExplosions(webglFx, tier.flashEnabled && tier.flashIntensity > 0);
        expect(webglFx.strokePathCalls, `WebGL ${tier.label} emits 0 strokePath`).toBe(0);

        // Identify the 2.2px foreground ray quads & 4.0px dark backing ray quads by exact geometry
        const expectedRayLen = blast.radius * (1.18 - 0.45);
        const fgRayPairs: Array<{ t0: RecordedTri; t1: RecordedTri; cx: number; cy: number }> = [];
        const darkBackingRayPairs: Array<{ t0: RecordedTri; t1: RecordedTri; cx: number; cy: number }> = [];
        for (let i = 0; i + 1 < webglFx.triangles.length; i += 1) {
          const t0 = webglFx.triangles[i]!;
          const t1 = webglFx.triangles[i + 1]!;
          if (t0.color !== t1.color || Math.abs(t0.alpha - t1.alpha) > 1e-4) {
            continue;
          }
          // Verify shared diagonal (t0.p0 === t1.p0 && t0.p2 === t1.p1) emitted by fillThickLineFast
          if (
            Math.abs(t0.x0 - t1.x0) > 1e-3 ||
            Math.abs(t0.y0 - t1.y0) > 1e-3 ||
            Math.abs(t0.x2 - t1.x1) > 1e-3 ||
            Math.abs(t0.y2 - t1.y1) > 1e-3
          ) {
            continue;
          }
          const m = quadMetricsFromTriPair(t0, t1);
          if (Math.abs(m.length - expectedRayLen) > 0.35) {
            continue;
          }
          if (
            t0.color === expectedRayColor &&
            Math.abs(t0.alpha - expectedRayAlpha) < 1e-4 &&
            Math.abs(m.width - 2.2) < 0.08
          ) {
            fgRayPairs.push({ t0, t1, cx: m.cx, cy: m.cy });
            i += 1;
          } else if (
            t0.color === 0x0d1015 &&
            Math.abs(t0.alpha - expectedBackingAlpha) < 1e-4 &&
            Math.abs(m.width - 4.0) < 0.08
          ) {
            darkBackingRayPairs.push({ t0, t1, cx: m.cx, cy: m.cy });
            i += 1;
          }
        }
        expect(fgRayPairs.length, `WebGL ${tier.label}: 2.2px radial spark ray count`).toBe(expectedRayCount);
        expect(
          darkBackingRayPairs.length,
          `WebGL ${tier.label}: every radial spark ray must have a 4.0px 0x0d1015 backing segment`,
        ).toBe(expectedRayCount);
        for (const fg of fgRayPairs) {
          const matched = darkBackingRayPairs.find(
            (bk) => Math.hypot(bk.cx - fg.cx, bk.cy - fg.cy) < 0.25 && bk.t1.order < fg.t0.order,
          );
          expect(
            matched,
            `WebGL ${tier.label}: foreground ray at (${fg.cx.toFixed(1)}, ${fg.cy.toFixed(1)}) has matching 4.0px dark backing painted strictly before it`,
          ).toBeDefined();
        }

        // --- B. Canvas2D path ---
        const c2dFx = makeCanvas2DGraphics();
        s.drawBossDeathExplosions(c2dFx, tier.flashEnabled && tier.flashIntensity > 0);
        const c2dBackingSegs = c2dFx.strokeSegments.filter(
          (seg) =>
            seg.color === 0x0d1015 &&
            Math.abs(seg.width - 4.0) < 0.05 &&
            Math.abs(seg.alpha - expectedBackingAlpha) < 1e-4,
        );
        const c2dRaySegs = c2dFx.strokeSegments.filter(
          (seg) =>
            seg.color === expectedRayColor &&
            Math.abs(seg.width - 2.2) < 0.05 &&
            Math.abs(seg.alpha - expectedRayAlpha) < 1e-4,
        );
        expect(
          c2dBackingSegs.length,
          `Canvas2D ${tier.label}: 4.0px 0x0d1015 backing stroke under all ${expectedRayCount} spark rays`,
        ).toBe(expectedRayCount);
        expect(c2dRaySegs.length, `Canvas2D ${tier.label}: 2.2px foreground rays`).toBe(expectedRayCount);
        expect(
          c2dBackingSegs[c2dBackingSegs.length - 1]!.order,
          `Canvas2D ${tier.label}: dark backing pass precedes foreground ray pass`,
        ).toBeLessThan(c2dRaySegs[0]!.order);

        // --- C. WCAG CR >= 3.0:1 over dark-backed #685434 centerline & strict Flash monotonicity ---
        const backedCenterline = blendOverRgb(0x0d1015, expectedBackingAlpha, hexToRgb(CENTERLINE_HEX));
        const rayOverBackedCenterline = blendOverRgb(expectedRayColor, expectedRayAlpha, backedCenterline);
        const crBacked = contrastRatioRgb(rayOverBackedCenterline, backedCenterline);
        expect(
          crBacked,
          `${tier.label}: backed spark ray WCAG CR >= 3.0:1 over #685434 centerline`,
        ).toBeGreaterThanOrEqual(3.0);

        const lumCenterline = rgbLum(
          rayOverBackedCenterline[0],
          rayOverBackedCenterline[1],
          rayOverBackedCenterline[2],
        );
        const rayOverBackedAsphalt = blendOverRgb(
          expectedRayColor,
          expectedRayAlpha,
          blendOverRgb(0x0d1015, expectedBackingAlpha, hexToRgb(ASPHALT_HEX)),
        );
        const lumAsphalt = rgbLum(
          rayOverBackedAsphalt[0],
          rayOverBackedAsphalt[1],
          rayOverBackedAsphalt[2],
        );
        if (prevLumCenterline >= 0) {
          expect(lumCenterline, `${tier.label}: strictly monotonic over backed #685434`).toBeGreaterThan(prevLumCenterline);
          expect(lumAsphalt, `${tier.label}: strictly monotonic over backed #25282f`).toBeGreaterThan(prevLumAsphalt);
        }
        prevLumCenterline = lumCenterline;
        prevLumAsphalt = lumAsphalt;

        s.events.emit('shutdown');
      }
    });

    it('[Audit F4] clips 100% of WebGL vertices AND Canvas2D radial ray stroke ink (±width*0.5) strictly inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y] for edge Boss deaths', () => {
      const edgeSpots = [
        { label: 'top-left edge (55, 95)', x: 55, y: 95 },
        { label: 'bottom-right edge (485, 805)', x: 485, y: 805 },
      ] as const;
      const flashModes = [
        { label: 'Flash ON', flashEnabled: true, flashIntensity: 1.0 },
        { label: 'Flash OFF', flashEnabled: false, flashIntensity: 0 },
      ] as const;

      for (const spot of edgeSpots) {
        for (const mode of flashModes) {
          const scene = new AshtideScene();
          scene.create();
          const s = scene as unknown as SceneProbe;
          const a11y: AccessibilitySettings = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: mode.flashEnabled,
            flashIntensity: mode.flashIntensity,
          };
          s.accessibility = a11y;
          s.bossDeathFx.triggerBossDeath(
            spot.x,
            spot.y,
            44,
            { left: ROAD_LEFT, right: ROAD_RIGHT, top: TOP_ENGAGE_Y, bottom: DEFENSE_LINE_Y },
            2026,
            a11y,
          );
          s.lastBossDeathFeedback = s.bossDeathFx.syncAccessibility(a11y);

          const flashVisible = mode.flashEnabled && mode.flashIntensity > 0;

          // WebGL: 100% of vertices strictly inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y]
          const webglFx = new SpotCheckGraphics();
          s.drawBossDeathExplosions(webglFx, flashVisible);
          expect(webglFx.strokePathCalls, `WebGL ${spot.label} ${mode.label}: 0 strokePath`).toBe(0);
          expect(webglFx.triangles.length, `WebGL ${spot.label} ${mode.label}: non-empty geometry`).toBeGreaterThan(0);
          for (const t of webglFx.triangles) {
            for (const x of [t.x0, t.x1, t.x2]) {
              expect(x, `WebGL ${spot.label} ${mode.label} x>=ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
              expect(x, `WebGL ${spot.label} ${mode.label} x<=ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
            }
            for (const y of [t.y0, t.y1, t.y2]) {
              expect(y, `WebGL ${spot.label} ${mode.label} y>=TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
              expect(y, `WebGL ${spot.label} ${mode.label} y<=DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
            }
          }

          // Canvas2D: 100% of stroke endpoints expanded by ±width*0.5 AND Pass 1 strictly backed by Pass 0 (exact same clipped endpoints!)
          const c2dFx = makeCanvas2DGraphics();
          s.drawBossDeathExplosions(c2dFx, flashVisible);
          const backingSegs = c2dFx.strokeSegments.filter((seg) => Math.abs(seg.width - 4.0) < 0.01);
          const fgSegs = c2dFx.strokeSegments.filter((seg) => Math.abs(seg.width - 2.2) < 0.01);
          expect(backingSegs.length, `Canvas2D ${spot.label} ${mode.label}: emits backing rays`).toBeGreaterThan(0);
          expect(fgSegs.length, `Canvas2D ${spot.label} ${mode.label}: 1:1 Pass 1 backed by Pass 0`).toBe(backingSegs.length);
          for (let i = 0; i < fgSegs.length; i += 1) {
            const bk = backingSegs[i]!;
            const fg = fgSegs[i]!;
            expect(fg.x0, `R1 P2-2 ${spot.label} fg.x0 matches backing`).toBeCloseTo(bk.x0, 5);
            expect(fg.y0, `R1 P2-2 ${spot.label} fg.y0 matches backing`).toBeCloseTo(bk.y0, 5);
            expect(fg.x1, `R1 P2-2 ${spot.label} fg.x1 matches backing`).toBeCloseTo(bk.x1, 5);
            expect(fg.y1, `R1 P2-2 ${spot.label} fg.y1 matches backing`).toBeCloseTo(bk.y1, 5);
          }
          for (const seg of c2dFx.strokeSegments) {
            const halfW = seg.width * 0.5;
            expect(
              Math.min(seg.x0, seg.x1) - halfW,
              `Canvas2D ${spot.label} ${mode.label} w=${seg.width} minX-halfW>=ROAD_LEFT`,
            ).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
            expect(
              Math.max(seg.x0, seg.x1) + halfW,
              `Canvas2D ${spot.label} ${mode.label} w=${seg.width} maxX+halfW<=ROAD_RIGHT`,
            ).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
            expect(
              Math.min(seg.y0, seg.y1) - halfW,
              `Canvas2D ${spot.label} ${mode.label} w=${seg.width} minY-halfW>=TOP_ENGAGE_Y`,
            ).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
            expect(
              Math.max(seg.y0, seg.y1) + halfW,
              `Canvas2D ${spot.label} ${mode.label} w=${seg.width} maxY+halfW<=DEFENSE_LINE_Y`,
            ).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
          }
          for (const poly of c2dFx.fillPolys) {
            for (const pt of poly.points) {
              expect(pt.x, `Canvas2D poly ${spot.label} x>=ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
              expect(pt.x, `Canvas2D poly ${spot.label} x<=ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
              expect(pt.y, `Canvas2D poly ${spot.label} y>=TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
              expect(pt.y, `Canvas2D poly ${spot.label} y<=DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
            }
          }

          s.events.emit('shutdown');
        }
      }

      // Non-finite blast center (b.x/b.y = NaN) must skip cleanly on Canvas2D without emitting NaN stroke endpoints
      const nanScene = new AshtideScene();
      nanScene.create();
      const sNan = nanScene as unknown as SceneProbe;
      const nanA11y: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      sNan.accessibility = nanA11y;
      sNan.bossDeathFx.triggerBossDeath(
        270,
        360,
        44,
        { left: ROAD_LEFT, right: ROAD_RIGHT, top: TOP_ENGAGE_Y, bottom: DEFENSE_LINE_Y },
        2026,
        nanA11y,
      );
      sNan.lastBossDeathFeedback = sNan.bossDeathFx.syncAccessibility(nanA11y);
      const nanBlast = sNan.bossDeathFx.getActiveExplosionsView()[0] as unknown as { x: number; y: number };
      const origBx = nanBlast.x;
      const c2dNanFx = makeCanvas2DGraphics();
      try {
        nanBlast.x = Number.NaN;
        sNan.drawBossDeathExplosions(c2dNanFx, true);
      } finally {
        nanBlast.x = origBx;
        sNan.events.emit('shutdown');
      }
      const nanRaySegs = c2dNanFx.strokeSegments.filter(
        (seg) => Math.abs(seg.width - 4.0) < 0.01 || Math.abs(seg.width - 2.2) < 0.01,
      );
      expect(
        nanRaySegs.length,
        'R2 P2-4: non-finite Boss death explosion center must emit 0 Canvas2D radial ray strokes',
      ).toBe(0);
      for (const seg of c2dNanFx.strokeSegments) {
        expect(
          Number.isFinite(seg.x0) && Number.isFinite(seg.y0) && Number.isFinite(seg.x1) && Number.isFinite(seg.y1),
          'R2 P2-4: no Canvas2D stroke may emit NaN coordinates',
        ).toBe(true);
      }
    });
  });

  describe('[Spot-Check #4] Boss-side heat_flare danger ring parity & Top Boss HP Bar / Law Badge clipping', () => {
    it('(a) triggers danger ring when hasRedlineGovernor=true with undefined/NaN forced ratio (sim default 0.90) at heat=76 + flare=16 -> 92% >= 90%', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const bfP2 = makeBreachfangBoss({ x: 270, y: 380 });
      s.sim.phase = 'combat';
      s.sim.ashers = [bfP2];
      s.sim.turret.overheated = false;
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
      s.sim.turret.heat = 76; // 76 + 16 = 92% >= 90% governor default, < 100% normal cap
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

      for (const ratioVal of [undefined, Number.NaN]) {
        const em = getOrCreateExpansionMods(s.sim);
        em.hasRedlineGovernor = true;
        (em as { redlineGovForcedOverheatRatio?: number }).redlineGovForcedOverheatRatio = ratioVal;

        const g = new SpotCheckGraphics();
        s.drawAsher(g, bfP2, bfP2.x, bfP2.y, 1, 'elite');
        expect(g.strokePathCalls).toBe(0);
        const coralTris = g.triangles.filter((t) => t.color === 0xff9494);
        expect(
          coralTris.length,
          `redlineGovForcedOverheatRatio=${String(ratioVal)} must default to 0.90 and trigger danger ring at 92%`,
        ).toBeGreaterThanOrEqual(44);
      }

      s.events.emit('shutdown');
    });

    it('(b) bails out cleanly when maxHeat <= 0 or heat is NaN, and falls back to 100 when maxHeat is NaN', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const bfP2 = makeBreachfangBoss({ x: 270, y: 380 });
      s.sim.phase = 'combat';
      s.sim.ashers = [bfP2];
      s.sim.turret.overheated = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

      // maxHeat = 0 at heat = 0 must NOT trigger danger ring
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 0 };
      s.sim.turret.heat = 0;
      const gZero = new SpotCheckGraphics();
      s.drawAsher(gZero, bfP2, bfP2.x, bfP2.y, 1, 'elite');
      expect(
        gZero.triangles.filter((t) => t.color === 0xff9494).length,
        'maxHeat=0 at heat=0 must NOT render overheat danger ring',
      ).toBe(0);

      // maxHeat = -10 at heat = 0 must NOT trigger danger ring
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: -10 };
      s.sim.turret.heat = 0;
      const gNeg = new SpotCheckGraphics();
      s.drawAsher(gNeg, bfP2, bfP2.x, bfP2.y, 1, 'elite');
      expect(
        gNeg.triangles.filter((t) => t.color === 0xff9494).length,
        'maxHeat=-10 must NOT render overheat danger ring',
      ).toBe(0);

      // heat = NaN at maxHeat = 100 must NOT trigger danger ring
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
      s.sim.turret.heat = Number.NaN;
      const gNanHeat = new SpotCheckGraphics();
      s.drawAsher(gNanHeat, bfP2, bfP2.x, bfP2.y, 1, 'elite');
      expect(
        gNanHeat.triangles.filter((t) => t.color === 0xff9494).length,
        'heat=NaN must NOT render overheat danger ring',
      ).toBe(0);

      // maxHeat = NaN falls back to DEFAULT_TURRET_SPEC.maxHeat (100)
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: Number.NaN };
      s.sim.turret.heat = 88;
      const gNanMaxHigh = new SpotCheckGraphics();
      s.drawAsher(gNanMaxHigh, bfP2, bfP2.x, bfP2.y, 1, 'elite');
      expect(
        gNanMaxHigh.triangles.filter((t) => t.color === 0xff9494).length,
        'maxHeat=NaN fallback (100) triggers at heat=88 + flare=16',
      ).toBeGreaterThanOrEqual(44);

      s.sim.turret.heat = 40;
      const gNanMaxLow = new SpotCheckGraphics();
      s.drawAsher(gNanMaxLow, bfP2, bfP2.x, bfP2.y, 1, 'elite');
      expect(
        gNanMaxLow.triangles.filter((t) => t.color === 0xff9494).length,
        'maxHeat=NaN fallback (100) stays quiet at heat=40 + flare=16',
      ).toBe(0);

      s.events.emit('shutdown');
    });

    it('(c) clips danger ring & chevron vertices strictly >= 131 with Law Badge and >= 110 with Boss HP Bar at Boss y=152 (WebGL & Canvas2D)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const bfP2 = makeBreachfangBoss({ x: 270, y: 152, chargeInterruptStaggerTicks: 0 });
      s.sim.phase = 'combat';
      s.sim.ashers = [bfP2];
      s.sim.turret.overheated = false;
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
      s.sim.turret.heat = 90;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

      for (const cfg of [
        { label: 'Law Badge visible (minY=131)', bossBar: true, lawBadge: true, minY: 131 },
        { label: 'Boss HP Bar only (minY=110)', bossBar: true, lawBadge: false, minY: 110 },
      ]) {
        s.bossBarBoundsApplied = cfg.bossBar;
        s.bossLawBadgeVisible = cfg.lawBadge;

        // WebGL
        const webglG = new SpotCheckGraphics();
        s.drawAsher(webglG, bfP2, bfP2.x, bfP2.y, 1, 'elite');
        expect(webglG.strokePathCalls).toBe(0);
        const dangerTris = webglG.triangles.filter(
          (t) =>
            t.color === 0xff9494 ||
            (t.color === 0x0d1015 && Math.abs(t.alpha - 0.88) < 1e-4),
        );
        expect(dangerTris.length, `WebGL ${cfg.label} emits danger geometry`).toBeGreaterThan(20);
        for (const t of dangerTris) {
          expect(Math.min(t.y0, t.y1, t.y2), `WebGL ${cfg.label}: danger vertex >= ${cfg.minY}`).toBeGreaterThanOrEqual(cfg.minY - 1e-4);
        }

        // Canvas2D
        const c2dG = makeCanvas2DGraphics();
        s.drawAsher(c2dG, bfP2, bfP2.x, bfP2.y, 1, 'elite');
        const dangerPolys = c2dG.fillPolys.filter(
          (p) =>
            p.color === 0xff9494 ||
            (p.color === 0x0d1015 && Math.abs(p.alpha - 0.88) < 1e-4),
        );
        expect(dangerPolys.length, `Canvas2D ${cfg.label} emits danger polys`).toBeGreaterThan(10);
        for (const p of dangerPolys) {
          for (const pt of p.points) {
            expect(pt.y, `Canvas2D ${cfg.label}: danger poly vertex >= ${cfg.minY}`).toBeGreaterThanOrEqual(cfg.minY - 1e-4);
          }
        }
      }

      s.events.emit('shutdown');
    });
  });

  describe('[Spot-Check #5] releaseDroppedTouchPointer & A11y/Throttle pill !isDown cleanup', () => {
    it('(a) clears suppressLeftFireUntilRelease on dropped Armory pointerup so combat aim+fire works immediately after closeArmoryResumeRun(false)', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.sim.phase = 'combat';

      // Open Armory and touch inside Armory -> sets suppressLeftFireUntilRelease = true
      s.openArmory(0);
      expect(s.armoryOpen).toBe(true);
      s.input.emit('pointerdown', makePointer(11, 270, 420, true, true, 501));
      expect(s.suppressLeftFireUntilRelease).toBe(true);
      expect(s.activePointerIds.has(11)).toBe(true);

      // Browser drops pointerup and sends pointermove with isDown=false while Armory is open
      s.input.emit('pointermove', makePointer(11, 270, 420, true, false, 501));
      expect(s.activePointerIds.has(11)).toBe(false);
      expect(s.touchIdentifierToPointerId.has(501)).toBe(false);
      expect(
        s.suppressLeftFireUntilRelease,
        'releaseDroppedTouchPointer must clear suppressLeftFireUntilRelease when no touch/aim pointer remains',
      ).toBe(false);
      expect(s.pillPointerCaptured).toBe(false);

      // Close Armory via [H] / closeArmoryResumeRun(false) -> combat aim+fire works immediately
      s.closeArmoryResumeRun(false);
      expect(s.armoryOpen).toBe(false);
      expect(s.suppressLeftFireUntilRelease).toBe(false);
      s.input.emit('pointerdown', makePointer(12, 270, 480, true, true, 502));
      expect(s.touchTracker.isAimPointerActive()).toBe(true);
      expect(s.pointerDownLeft).toBe(true);
      s.input.emit('pointermove', makePointer(12, 280, 460, true, true, 502));
      expect(s.pointerDownLeft).toBe(true);
      s.input.emit('pointerup', makePointer(12, 280, 460, true, false, 502));

      // Multi-touch / modal-suppressed safety [P2-1]: a suppressed or held pointer still in activePointerIds
      // MUST NOT be prematurely unlocked when a different dropped touch pointer clears
      s.openArmory(0);
      s.activePointerIds.add(90); // e.g., held mouse button or beginModalSession()-suppressed pointer
      s.pillPointerCaptured = true;
      s.input.emit('pointerdown', makePointer(13, 270, 420, true, true, 503));
      expect(s.suppressLeftFireUntilRelease).toBe(true);
      s.input.emit('pointermove', makePointer(13, 270, 420, true, false, 503));
      expect(s.activePointerIds.has(13)).toBe(false);
      expect(s.activePointerIds.has(90)).toBe(true);
      expect(
        s.suppressLeftFireUntilRelease,
        'suppressLeftFireUntilRelease stays true while another pointer remains in activePointerIds',
      ).toBe(true);
      expect(
        s.pillPointerCaptured,
        'pillPointerCaptured stays true while another pointer remains in activePointerIds',
      ).toBe(true);
      s.activePointerIds.delete(90);

      s.events.emit('shutdown');
    });

    it('(b) A11y pill !isDown cleans activePointerIds & touchIdentifierToPointerId, and preserves pillPointerCaptured while a 2nd touch finger is held', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.sim.phase = 'combat';

      // Single finger on FLASH_PILL (509, 933) drops pointerup
      s.input.emit('pointerdown', makePointer(21, 509, 933, true, true, 601));
      expect(s.touchA11yPillDownPointerId).toBe(21);
      expect(s.activePointerIds.has(21)).toBe(true);
      expect(s.touchIdentifierToPointerId.get(601)).toBe(21);
      expect(s.pillPointerCaptured).toBe(true);

      s.input.emit('pointermove', makePointer(21, 509, 933, true, false, 601));
      expect(s.touchA11yPillDownPointerId).toBeNull();
      expect(s.activePointerIds.has(21), 'A11y pill !isDown removes pointerId from activePointerIds').toBe(false);
      expect(s.touchIdentifierToPointerId.has(601), 'A11y pill !isDown removes touchId mapping').toBe(false);
      expect(s.pillPointerCaptured).toBe(false);

      // Multi-touch: Finger #1 holds Top HUD (200, 30), Finger #2 touches FLASH_PILL (509, 933) then drops pointerup
      s.input.emit('pointerdown', makePointer(22, 200, 30, true, true, 602));
      s.input.emit('pointerdown', makePointer(23, 509, 933, true, true, 603));
      expect(s.touchA11yPillDownPointerId).toBe(23);
      expect(s.pillPointerCaptured).toBe(true);

      s.input.emit('pointermove', makePointer(23, 509, 933, true, false, 603));
      expect(s.touchA11yPillDownPointerId).toBeNull();
      expect(s.activePointerIds.has(23)).toBe(false);
      expect(s.touchIdentifierToPointerId.has(603)).toBe(false);
      expect(s.activePointerIds.has(22), '2nd finger remains tracked').toBe(true);
      expect(s.touchTracker.hasActiveTouchPointer(), '2nd touch finger still active').toBe(true);
      expect(
        s.pillPointerCaptured,
        'pillPointerCaptured stays true while 2nd touch finger is held',
      ).toBe(true);

      s.events.emit('shutdown');
    });

    it('(c) Throttle pill !isDown cleans activePointerIds & touchIdentifierToPointerId, and preserves pillPointerCaptured while a 2nd touch finger is held', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.sim.phase = 'combat';

      const throttleDownX = DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.x + DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.w * 0.5;
      const throttleDownY = DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.y + DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.h * 0.5;

      // Single finger on Throttle [-] drops pointerup
      s.input.emit('pointerdown', makePointer(31, throttleDownX, throttleDownY, true, true, 701));
      expect(s.touchThrottleDownPointerId).toBe(31);
      expect(s.activePointerIds.has(31)).toBe(true);
      expect(s.touchIdentifierToPointerId.get(701)).toBe(31);
      expect(s.pillPointerCaptured).toBe(true);

      s.input.emit('pointermove', makePointer(31, throttleDownX, throttleDownY, true, false, 701));
      expect(s.touchThrottleDownPointerId).toBeNull();
      expect(s.activePointerIds.has(31), 'Throttle pill !isDown removes pointerId from activePointerIds').toBe(false);
      expect(s.touchIdentifierToPointerId.has(701), 'Throttle pill !isDown removes touchId mapping').toBe(false);
      expect(s.pillPointerCaptured).toBe(false);

      // Multi-touch: Finger #1 holds Top HUD (200, 30), Finger #2 touches Throttle [-] then drops pointerup
      s.input.emit('pointerdown', makePointer(32, 200, 30, true, true, 702));
      s.input.emit('pointerdown', makePointer(33, throttleDownX, throttleDownY, true, true, 703));
      expect(s.touchThrottleDownPointerId).toBe(33);
      expect(s.pillPointerCaptured).toBe(true);

      s.input.emit('pointermove', makePointer(33, throttleDownX, throttleDownY, true, false, 703));
      expect(s.touchThrottleDownPointerId).toBeNull();
      expect(s.activePointerIds.has(33)).toBe(false);
      expect(s.touchIdentifierToPointerId.has(703)).toBe(false);
      expect(s.activePointerIds.has(32), '2nd finger remains tracked').toBe(true);
      expect(s.touchTracker.hasActiveTouchPointer(), '2nd touch finger still active').toBe(true);
      expect(
        s.pillPointerCaptured,
        'pillPointerCaptured stays true while 2nd touch finger is held',
      ).toBe(true);

      s.events.emit('shutdown');
    });
  });

  describe('[Spot-Check #6] Scene fallback playBossWarningHorn passes pending Boss identity instead of hardcoded sim.tide', () => {
    it('passes pending Tidebringer identity (tidebringerId / name) when custom Boss spawns on non-canonical tide 5, and falls back to sim.tide for generic Boss', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const hornSpy = vi.spyOn(s.soundEngine, 'playBossWarningHorn').mockReturnValue(true);

      // Case 1: Custom tidebringer-breachfang pending on Tide 5 (non-canonical tide!)
      s.bossPresentation.reset();
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.sim.ashers = [];
      s.sim.tideState.tideTick = 100;
      s.sim.tideState.bossWarningEmitted = false;
      s.sim.tideState.pendingSpawns = [
        {
          spawnAtTick: 160,
          laneX: 270,
          spec: {
            id: 'tidebringer-breachfang',
            name: '蚀壁冲潮者',
            archetype: 'warden',
            tidebringerId: 'tidebringer-breachfang',
            maxHp: 3000,
            maxShield: 0,
            armor: 20,
            speed: 24,
            radius: 49,
            contactDamage: 30,
            reward: 200,
            isBoss: true,
          },
        },
      ];
      s.updateVisualEffects(16, 16, 0);
      expect(hornSpy).toHaveBeenCalledTimes(1);
      const arg1 = hornSpy.mock.calls[0]![0];
      expect(arg1, 'must pass Boss identity, NOT hardcoded tide 5').not.toBe(5);
      expect(resolveBossAudioProfile(arg1), 'identity resolves to Breachfang abyss_drone').toBe('abyss_drone');

      // Case 2: Custom Boss with no tidebringerId, only Chinese name '蚀壁冲潮者', on Tide 5
      hornSpy.mockClear();
      s.bossPresentation.reset();
      s.sim.tide = 5;
      s.sim.tideState.tideTick = 100;
      s.sim.tideState.bossWarningEmitted = false;
      s.sim.tideState.pendingSpawns = [
        {
          spawnAtTick: 160,
          laneX: 270,
          spec: {
            id: 'custom-breach',
            name: '蚀壁冲潮者',
            archetype: 'warden',
            maxHp: 3000,
            maxShield: 0,
            armor: 20,
            speed: 24,
            radius: 49,
            contactDamage: 30,
            reward: 200,
            isBoss: true,
          },
        },
      ];
      s.updateVisualEffects(16, 16, 0);
      expect(hornSpy).toHaveBeenCalledTimes(1);
      const arg2 = hornSpy.mock.calls[0]![0];
      expect(arg2).toBe('蚀壁冲潮者');
      expect(resolveBossAudioProfile(arg2)).toBe('abyss_drone');

      // Case 3: Generic unnamed Boss ('执潮者') on Tide 15 -> falls back cleanly to sim.tide (15 -> abyss_drone)
      hornSpy.mockClear();
      s.bossPresentation.reset();
      s.sim.tide = 15;
      s.sim.tideState.tideTick = 100;
      s.sim.tideState.bossWarningEmitted = false;
      s.sim.tideState.pendingSpawns = [
        {
          spawnAtTick: 160,
          laneX: 270,
          spec: {
            id: 'generic-boss',
            name: '执潮者',
            archetype: 'warden',
            maxHp: 3000,
            maxShield: 0,
            armor: 20,
            speed: 24,
            radius: 49,
            contactDamage: 30,
            reward: 200,
            isBoss: true,
          },
        },
      ];
      s.updateVisualEffects(16, 16, 0);
      expect(hornSpy).toHaveBeenCalledTimes(1);
      expect(hornSpy.mock.calls[0]![0]).toBe(15);
      expect(resolveBossAudioProfile(hornSpy.mock.calls[0]![0])).toBe('abyss_drone');

      s.events.emit('shutdown');
    });

    it('[R1 P1-1 / P2-2] falls back to sim.tide for non-Tidebringer WARDEN_NAMES while honoring explicit Ironspine on non-canonical tides and non-finite tideTick', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const hornSpy = vi.spyOn(s.soundEngine, 'playBossWarningHorn').mockReturnValue(true);

      const fallbackCases = [
        { name: '烬渊执潮者', tide: 25, expectedProfile: 'finale_brass_choir' as const },
        { name: '焦铁执潮者', tide: 10, expectedProfile: 'molten_siren' as const },
        { name: '蚀骨执潮者', tide: 15, expectedProfile: 'abyss_drone' as const },
      ];
      for (const tc of fallbackCases) {
        hornSpy.mockClear();
        s.bossPresentation.reset();
        s.sim.phase = 'combat';
        s.sim.tide = tc.tide;
        s.sim.ashers = [];
        s.sim.tideState.tideTick = 100;
        s.sim.tideState.bossWarningEmitted = false;
        s.sim.tideState.pendingSpawns = [
          {
            spawnAtTick: 160,
            laneX: 270,
            spec: {
              id: `warden-${tc.tide}`,
              name: tc.name,
              archetype: 'warden',
              maxHp: 3000,
              maxShield: 0,
              armor: 20,
              speed: 24,
              radius: 44,
              contactDamage: 30,
              reward: 200,
              isBoss: true,
            },
          },
        ];
        s.updateVisualEffects(16, 16, 0);
        expect(hornSpy).toHaveBeenCalledTimes(1);
        const arg = hornSpy.mock.calls[0]![0];
        expect(arg, `${tc.name} on Tide ${tc.tide} must fall back to sim.tide`).toBe(tc.tide);
        expect(
          resolveBossAudioProfile(arg),
          `${tc.name} on Tide ${tc.tide} must resolve to ${tc.expectedProfile}`,
        ).toBe(tc.expectedProfile);
      }

      // Explicit Ironspine (by tidebringerId OR Chinese name) on Tide 15 MUST override Tide 15 and resolve to ironspine_horn
      for (const ironCase of [
        { label: 'tidebringer-ironspine', tidebringerId: 'tidebringer-ironspine' as const, name: '铁脊执潮者' },
        { label: '铁脊执潮者 (no id)', tidebringerId: undefined, name: '铁脊执潮者' },
      ]) {
        hornSpy.mockClear();
        s.bossPresentation.reset();
        s.sim.phase = 'combat';
        s.sim.tide = 15;
        s.sim.ashers = [];
        s.sim.tideState.tideTick = Number.NaN; // also exercises [P2-2] non-finite tideTick sanitization (treats as 0)
        s.sim.tideState.bossWarningEmitted = false;
        s.sim.tideState.pendingSpawns = [
          {
            spawnAtTick: 60,
            laneX: 270,
            spec: {
              id: 'ironspine-override',
              name: ironCase.name,
              archetype: 'warden',
              ...(ironCase.tidebringerId !== undefined ? { tidebringerId: ironCase.tidebringerId } : {}),
              maxHp: 3000,
              maxShield: 0,
              armor: 20,
              speed: 24,
              radius: 44,
              contactDamage: 30,
              reward: 200,
              isBoss: true,
            },
          },
        ];
        s.updateVisualEffects(16, 16, 0);
        expect(hornSpy).toHaveBeenCalledTimes(1);
        const arg = hornSpy.mock.calls[0]![0];
        expect(arg, `${ironCase.label} on Tide 15 must NOT fall back to 15`).not.toBe(15);
        expect(
          resolveBossAudioProfile(arg),
          `${ironCase.label} on Tide 15 must resolve to ironspine_horn`,
        ).toBe('ironspine_horn');
      }

      s.events.emit('shutdown');
    });

    it('[Post-Merge P2-1] honors incomingSpec.id and activeBoss.kind when tidebringerId is omitted and name is custom', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const hornSpy = vi.spyOn(s.soundEngine, 'playBossWarningHorn').mockReturnValue(true);

      // 1. pendingSpawns incomingSpec.id = 'tidebringer-breachfang' on non-canonical Tide 5 with custom name
      s.bossPresentation.reset();
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.sim.ashers = [];
      s.sim.tideState.tideTick = 100;
      s.sim.tideState.bossWarningEmitted = false;
      s.sim.tideState.pendingSpawns = [
        {
          spawnAtTick: 160,
          laneX: 270,
          spec: {
            id: 'tidebringer-breachfang',
            name: '自定义裂牙巨兽',
            archetype: 'warden',
            maxHp: 3000,
            maxShield: 0,
            armor: 20,
            speed: 24,
            radius: 44,
            contactDamage: 30,
            reward: 200,
            isBoss: true,
          },
        },
      ];
      s.updateVisualEffects(16, 16, 0);
      expect(hornSpy).toHaveBeenCalledTimes(1);
      expect(hornSpy.mock.calls[0]![0]).toBe('tidebringer-breachfang');
      expect(resolveBossAudioProfile(hornSpy.mock.calls[0]![0])).toBe('abyss_drone');

      // 2. activeBoss walk-in branch: activeBoss.kind = 'tidebringer-veilcaster' on Tide 5 without tidebringerId
      hornSpy.mockClear();
      s.bossPresentation.reset();
      s.sim.phase = 'combat';
      s.sim.tide = 5;
      s.sim.tideState.tideTick = 200;
      s.sim.tideState.bossWarningEmitted = false;
      s.sim.tideState.pendingSpawns = [];
      s.sim.ashers = [
        makeBreachfangBoss({
          kind: 'tidebringer-veilcaster',
          name: '自定义帷幕巨兽',
          tidebringerId: undefined,
          entranceComplete: false,
          y: 120,
        }),
      ];
      s.updateVisualEffects(16, 16, 0);
      expect(hornSpy).toHaveBeenCalledTimes(1);
      expect(hornSpy.mock.calls[0]![0]).toBe('tidebringer-veilcaster');
      expect(resolveBossAudioProfile(hornSpy.mock.calls[0]![0])).toBe('molten_siren');

      s.events.emit('shutdown');
    });
  });

  describe('[Post-Merge Audit Follow-Up P1-1 & P1-2]', () => {
    it('[P1-1] combat/HUD/drag-off dropped touches clean activePointerIds without ghosting releaseDroppedTouchPointer or clobbering multi-touch pillPointerCaptured', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      s.sim.phase = 'combat';

      // Scenario A: Touch down on FLASH_PILL (509, 933), drag off > 28px while down, then browser drops pointerup
      s.input.emit('pointerdown', makePointer(41, 509, 933, true, true, 801));
      expect(s.activePointerIds.has(41)).toBe(true);
      s.input.emit('pointermove', makePointer(41, 430, 860, true, true, 801));
      expect(s.touchA11yPillDownPointerId).toBeNull();
      s.input.emit('pointermove', makePointer(41, 430, 860, true, false, 801));
      expect(s.activePointerIds.has(41), 'drag-off dropped touch must be removed from activePointerIds').toBe(false);
      expect(s.touchIdentifierToPointerId.has(801), 'drag-off dropped touch must clear touchId mapping').toBe(false);
      expect(s.pillPointerCaptured).toBe(false);

      // Opening Armory afterward and dropping pointerup must STILL clear suppressLeftFireUntilRelease cleanly
      s.openArmory(0);
      s.input.emit('pointerdown', makePointer(42, 270, 420, true, true, 802));
      expect(s.suppressLeftFireUntilRelease).toBe(true);
      s.input.emit('pointermove', makePointer(42, 270, 420, true, false, 802));
      expect(s.suppressLeftFireUntilRelease, 'no ghost activePointerIds should block Armory dropped-touch recovery').toBe(false);
      s.closeArmoryResumeRun(false);

      // Scenario B: Multi-touch — Finger #1 holds Top HUD (200, 30), Finger #2 drags off FLASH_PILL and drops pointerup
      s.input.emit('pointerdown', makePointer(43, 200, 30, true, true, 803));
      s.input.emit('pointerdown', makePointer(44, 509, 933, true, true, 804));
      s.input.emit('pointermove', makePointer(44, 430, 860, true, true, 804));
      s.input.emit('pointermove', makePointer(44, 430, 860, true, false, 804));
      expect(s.activePointerIds.has(44)).toBe(false);
      expect(s.activePointerIds.has(43)).toBe(true);
      expect(
        s.pillPointerCaptured,
        'Finger #2 drag-off dropped touch must NOT clobber pillPointerCaptured while Finger #1 holds Top HUD',
      ).toBe(true);
      s.input.emit('pointermove', makePointer(43, 200, 30, true, false, 803));
      expect(s.activePointerIds.has(43)).toBe(false);
      expect(s.pillPointerCaptured).toBe(false);

      s.events.emit('shutdown');

      // Scenario C (Stack Audit P1-2): Ghost dropped mouse pointer in Armory / Upgrade / Settlement modals
      // MUST be cleaned by non-touch hover (!isDown) so it does not block subsequent dropped-touch recovery!
      const sceneC = new AshtideScene();
      sceneC.create();
      const sC = sceneC as unknown as SceneProbe;
      sC.sim.phase = 'combat';
      sC.openArmory(0);
      sC.input.emit('pointerdown', makePointer(0, 270, 420, false, true));
      expect(sC.activePointerIds.has(0)).toBe(true);
      // Browser drops mouse pointerup; subsequent mouse hover in open Armory cleans activePointerIds(0),
      // touchTracker UI-capture, AND suppressLeftFireUntilRelease so closing Armory with Esc/H never freezes RMB aim!
      sC.input.emit('pointermove', makePointer(0, 275, 425, false, false));
      expect(sC.activePointerIds.has(0), 'Stack Audit P1-2: Armory mouse hover (!isDown) cleans ghost mouse id').toBe(false);
      expect(sC.touchTracker.isUiPointerCaptured(0), 'R2 P1-1: Armory mouse hover cleans touchTracker uiCapturedPointerIds(0)').toBe(false);
      expect(sC.suppressLeftFireUntilRelease, 'R2 P1-1: Armory mouse hover clears suppressLeftFireUntilRelease').toBe(false);
      // Closing Armory via keyboard (H/Esc) and holding RMB to cool+track must still update aim smoothly
      sC.closeArmoryResumeRun(false);
      sC.aimX = 200;
      sC.aimY = 400;
      const makeRmbPointer = (x: number, y: number, isDown: boolean, rightDown: boolean) => ({
        id: 0,
        x,
        y,
        isDown,
        wasTouch: false,
        pointerType: 'mouse',
        button: 2,
        leftButtonDown: () => false,
        rightButtonDown: () => rightDown,
        leftButtonReleased: () => false,
        rightButtonReleased: () => !rightDown,
        event: { pointerType: 'mouse', pointerId: 1, buttons: rightDown ? 2 : 0 },
      });
      sC.input.emit('pointerdown', makeRmbPointer(260, 360, true, true));
      sC.input.emit('pointermove', makeRmbPointer(310, 320, true, true));
      expect(sC.aimX, 'R2 P1-1: RMB hold drag after Armory dropped-mouse hover must not freeze aimX').toBe(310);
      expect(sC.aimY, 'R2 P1-1: RMB hold drag after Armory dropped-mouse hover must not freeze aimY').toBe(320);
      sC.input.emit('pointerup', makeRmbPointer(310, 320, false, false));

      // Upgrade modal: mouse held into Upgrade (beginModalSession suppresses id=0) -> dropped pointerup + mouse hover clears suppression!
      sC.input.emit('pointerdown', makePointer(0, 270, 420, false, true));
      sC.sim.phase = 'upgrade';
      sC.touchTracker.beginModalSession(1000);
      expect(sC.touchTracker.isPointerSuppressed(0)).toBe(true);
      sC.input.emit('pointermove', makePointer(0, 270, 420, false, false));
      expect(sC.activePointerIds.has(0), 'Stack Audit P1-2: Upgrade mouse hover (!isDown) cleans ghost mouse id').toBe(false);
      expect(sC.touchTracker.isPointerSuppressed(0), 'R2 P1-1: Upgrade mouse hover clears suppressedPointerIds(0)').toBe(false);
      expect(sC.suppressLeftFireUntilRelease, 'R2 P1-1: Upgrade mouse hover clears suppressLeftFireUntilRelease').toBe(false);

      // Re-open Armory and verify touch dropped-pointer recovery still works after mouse ghost cleanup
      sC.sim.phase = 'combat';
      sC.openArmory(0);
      sC.input.emit('pointerdown', makePointer(45, 270, 420, true, true, 805));
      expect(sC.suppressLeftFireUntilRelease).toBe(true);
      sC.input.emit('pointermove', makePointer(45, 270, 420, true, false, 805));
      expect(sC.suppressLeftFireUntilRelease, 'Stack Audit P1-2: ghost mouse does not block Armory dropped-touch recovery').toBe(false);
      sC.closeArmoryResumeRun(false);

      sC.sim.phase = 'defeat';
      sC.activePointerIds.add(0);
      sC.input.emit('pointermove', makePointer(0, 270, 420, false, false));
      expect(sC.activePointerIds.has(0), 'Stack Audit P1-2: Settlement mouse hover (!isDown) cleans ghost mouse id').toBe(false);

      sC.events.emit('shutdown');
    });

    it('[P1-2] renderHud and drawTurret heat_flare previews share #22 Redline Governor 0.90 default, maxHeat<=0/NaN guards, and safe getActiveBossHeatFlareAdd lookup', () => {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneProbe;
      const hudSpy = new SpotCheckGraphics();
      s.hudGfx = hudSpy;
      const bfP2 = makeBreachfangBoss({ x: 270, y: 380 });
      s.sim.phase = 'combat';
      s.sim.ashers = [bfP2];
      s.sim.turret.overheated = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

      // (a) #22 Redline Governor with undefined / NaN forced ratio defaults to 0.90 -> 76 + 16 = 92% draws coral cap marker in renderHud
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
      s.sim.turret.heat = 76;
      for (const ratioVal of [undefined, Number.NaN]) {
        const em = getOrCreateExpansionMods(s.sim);
        em.hasRedlineGovernor = true;
        (em as { redlineGovForcedOverheatRatio?: number }).redlineGovForcedOverheatRatio = ratioVal;

        s.hudGfx.clear();
        s.renderHud();
        const capRects = s.hudGfx.rects.filter(
          (r) => r.color === 0xf4685e && Math.abs(r.w - 2.4) < 0.01,
        );
        expect(
          capRects.length,
          `renderHud with redlineGovForcedOverheatRatio=${String(ratioVal)} must draw coral overheat cap marker at 92%`,
        ).toBeGreaterThanOrEqual(1);
      }

      // (b) maxHeat <= 0 or heat = NaN must draw 0 amber heat_flare surge & 0 coral cap in BOTH renderHud and drawTurret
      const emReset = getOrCreateExpansionMods(s.sim);
      emReset.hasRedlineGovernor = false;
      for (const bad of [
        { maxHeat: 0, heat: 0 },
        { maxHeat: -10, heat: 0 },
        { maxHeat: 100, heat: Number.NaN },
      ]) {
        s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: bad.maxHeat };
        s.sim.turret.heat = bad.heat;

        s.hudGfx.clear();
        s.renderHud();
        const hudSurge = s.hudGfx.rects.filter(
          (r) => r.y >= 934 && r.y <= 944 && (r.color === 0xf59e0b || r.color === 0xf4685e),
        );
        expect(hudSurge.length, `renderHud bad=(${bad.maxHeat},${bad.heat}) must draw 0 surge/cap`).toBe(0);

        const gT = new SpotCheckGraphics();
        const fxT = new SpotCheckGraphics();
        s.drawTurret(gT, fxT, -Math.PI / 2, 0);
        const turretSurge = gT.triangles.filter((t) => t.color === 0xf59e0b || t.color === 0xf4685e);
        expect(turretSurge.length, `drawTurret bad=(${bad.maxHeat},${bad.heat}) must draw 0 surge/cap`).toBe(0);
      }

      // (c) maxHeat = NaN falls back to 100 so heat=88 + flare=16 -> 104% draws amber surge + coral cap in BOTH renderHud and drawTurret
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: Number.NaN };
      s.sim.turret.heat = 88;
      s.hudGfx.clear();
      s.renderHud();
      expect(
        s.hudGfx.rects.some((r) => r.y >= 934 && r.y <= 944 && r.color === 0xf59e0b),
        'renderHud maxHeat=NaN fallback surge',
      ).toBe(true);
      expect(
        s.hudGfx.rects.some(
          (r) => r.y >= 934 && r.y <= 944 && r.color === 0xf4685e && Math.abs(r.w - 2.4) < 0.01,
        ),
        'renderHud maxHeat=NaN fallback cap',
      ).toBe(true);

      const gNan = new SpotCheckGraphics();
      const fxNan = new SpotCheckGraphics();
      s.drawTurret(gNan, fxNan, -Math.PI / 2, 0);
      expect(gNan.triangles.some((t) => t.color === 0xf59e0b), 'drawTurret maxHeat=NaN fallback surge').toBe(true);
      expect(gNan.triangles.some((t) => t.color === 0xf4685e), 'drawTurret maxHeat=NaN fallback cap').toBe(true);

      // (d) Stack Audit P1-3: truly discriminating getActiveBossHeatFlareAdd checks:
      // (d1) Ashencrown phases[0] has heat_flare=8 -> NaN / 0 / +Infinity formIndex MUST sanitize to phase 1 (8, NOT fallback 18!)
      for (const badForm of [Number.NaN, 0, Number.POSITIVE_INFINITY]) {
        s.sim.ashers = [
          makeBreachfangBoss({
            kind: 'tidebringer-ashencrown',
            tidebringerId: 'tidebringer-ashencrown',
            formIndex: badForm,
          }),
        ];
        expect(
          s.getActiveBossHeatFlareAdd(),
          `Stack Audit P1-3(d1): Ashencrown formIndex=${String(badForm)} must sanitize to phase 1 heat_flare=8`,
        ).toBe(8);
      }
      // (d2) Inherited prototype property with malicious phases[].turretHeatAdd=99 MUST be ignored via hasOwnProperty (-> 18)
      const protoKey = '__auditProtoHeatFlareTest__';
      Object.defineProperty(Object.prototype, protoKey, {
        value: { phases: [{ pressure: { kind: 'heat_flare', turretHeatAdd: 99 } }] },
        configurable: true,
        writable: true,
      });
      try {
        s.sim.ashers = [
          makeBreachfangBoss({
            tidebringerId: protoKey as unknown as Asher['tidebringerId'],
            formIndex: 1,
          }),
        ];
        expect(
          s.getActiveBossHeatFlareAdd(),
          'Stack Audit P1-3(d2): inherited prototype key must NOT hijack TIDEBRINGER_BY_ID lookup',
        ).toBe(18);
      } finally {
        delete (Object.prototype as Record<string, unknown>)[protoKey];
      }

      // (e) Stack Audit P2-2: near-full heat (99.2/100) heat_flare surge rect MUST stay strictly inside [heatBarX, heatBarX + heatBarW] (18..224)
      s.sim.ashers = [bfP2];
      s.sim.turret.spec = { ...s.sim.turret.spec, maxHeat: 100 };
      s.sim.turret.heat = 99.2;
      s.hudGfx.clear();
      s.renderHud();
      const nearFullSurges = s.hudGfx.rects.filter(
        (r) => r.y >= 934 && r.y <= 944 && r.color === 0xf59e0b,
      );
      expect(nearFullSurges.length, 'near-full heat emits amber surge rect').toBe(1);
      const surgeRect = nearFullSurges[0]!;
      expect(surgeRect.x, 'Stack Audit P2-2: surgeX >= heatBarX (18)').toBeGreaterThanOrEqual(18 - 1e-6);
      expect(surgeRect.x + surgeRect.w, 'Stack Audit P2-2: surgeX + surgeW <= heatBarX + heatBarW (224)').toBeLessThanOrEqual(224 + 1e-6);

      s.events.emit('shutdown');
    });
  });
});
