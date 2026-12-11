import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  EMBER_SPITTER_BACKING_HEX,
  EMBER_SPITTER_BRACKET_FLASH_HEX,
  EMBER_SPITTER_BRACKET_STEADY_HEX,
  EMBER_SPITTER_IMMINENT_FLASH_HEX,
  EMBER_SPITTER_IMMINENT_RATIO,
  EMBER_SPITTER_IMMINENT_STEADY_HEX,
  EMBER_SPITTER_PULSE_HZ,
  EMBER_SPITTER_SAC_FLASH_HEX,
  EMBER_SPITTER_SAC_STEADY_HEX,
  EMBER_SPITTER_STOP_TOLERANCE_PX,
  EMBER_SPITTER_TELEGRAPH_TICKS,
  RANGED_TELEGRAPH_ASPHALT_HEX,
  RANGED_TELEGRAPH_TOP_ENGAGE_Y,
  createEmberSpitterTelegraphScratch,
  drawEmberSpitterTelegraph,
  sampleEmberSpitterTelegraphInto,
  type AccessibilitySettings,
  type AshlingVisualGraphicsLike,
  type EmberSpitterTelegraphState,
  type RangedTelegraphAsherLike,
  type TurretClipBounds,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  hashSimState,
  makeDataAsherSpec,
  spawnAsherFromSpec,
  stepSim,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---- Color & WCAG Helpers ----

function srgbChannelToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return (((r << 16) | (g << 8) | b) >>> 0);
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---- Standalone Recording Graphics (WebGL + Canvas2D) ----

interface RecordedVertex {
  readonly x: number;
  readonly y: number;
}

interface RecordedShape {
  readonly kind: 'tri' | 'path';
  readonly color: number;
  readonly alpha: number;
  readonly vertices: readonly RecordedVertex[];
}

class UnitMockGraphics implements AshlingVisualGraphicsLike {
  public readonly shapes: RecordedShape[] = [];
  public fillStyleCalls = 0;
  public strokePathCalls = 0;
  public nonFiniteCount = 0;
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  private curColor = 0;
  private curAlpha = 1;
  private curPath: RecordedVertex[] = [];

  public constructor(mode: 'webgl' | 'canvas2d') {
    if (mode === 'webgl') {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.checkFinite(x0, y0, x1, y1, x2, y2);
        this.shapes.push({
          kind: 'tri',
          color: this.curColor,
          alpha: this.curAlpha,
          vertices: [
            { x: x0, y: y0 },
            { x: x1, y: y1 },
            { x: x2, y: y2 },
          ],
        });
        return this;
      };
    }
  }

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nonFiniteCount += 1;
      }
    }
  }

  public reset(): void {
    this.shapes.length = 0;
    this.fillStyleCalls = 0;
    this.strokePathCalls = 0;
    this.nonFiniteCount = 0;
    this.curPath = [];
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.checkFinite(color, alpha);
    this.curColor = color;
    this.curAlpha = alpha;
    return this;
  }

  public lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.checkFinite(lineWidth, color, alpha);
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    return this;
  }

  public beginPath(): this {
    this.curPath = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push({ x, y });
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push({ x, y });
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    if (this.curPath.length > 0) {
      this.shapes.push({
        kind: 'path',
        color: this.curColor,
        alpha: this.curAlpha,
        vertices: [...this.curPath],
      });
    }
    this.curPath = [];
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    this.curPath = [];
    return this;
  }
}

// ---- Strictly-Typed Mock Phaser Scene Harness for AshtideScene Integration ----

const { MockSceneBase, SceneRecGraphics } = vi.hoisted(() => {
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

    public off(event: string, fn?: Listener): this {
      if (fn === undefined) {
        this.map.delete(event);
      } else {
        this.map.get(event)?.delete(fn);
      }
      return this;
    }

    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class SceneGfx {
    public strokePathCalls = 0;
    public nonFiniteCount = 0;
    public readonly shapes: RecordedShape[] = [];
    public fillTriangle?: (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => this;
    private curColor = 0xffffff;
    private curAlpha = 1;
    private curPath: RecordedVertex[] = [];

    public constructor(enableWebGL = true) {
      if (enableWebGL) {
        this.enableWebGLMode();
      }
    }

    public enableWebGLMode(): void {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.checkFinite(x0, y0, x1, y1, x2, y2);
        this.shapes.push({
          kind: 'tri',
          color: this.curColor,
          alpha: this.curAlpha,
          vertices: [
            { x: x0, y: y0 },
            { x: x1, y: y1 },
            { x: x2, y: y2 },
          ],
        });
        return this;
      };
    }

    public enableCanvas2DMode(): void {
      this.fillTriangle = undefined;
    }

    private checkFinite(...vals: number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i])) {
          this.nonFiniteCount += 1;
        }
      }
    }

    public resetStats(): void {
      this.strokePathCalls = 0;
      this.nonFiniteCount = 0;
      this.shapes.length = 0;
      this.curPath = [];
    }

    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      this.shapes.length = 0;
      this.curPath = [];
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.curColor = color;
      this.curAlpha = alpha;
      return this;
    }
    public lineStyle(lineWidth: number, color: number, alpha = 1): this {
      this.checkFinite(lineWidth, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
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
    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public arc(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
      this.checkFinite(x0, y0, x1, y1);
      return this;
    }
    public beginPath(): this {
      this.curPath = [];
      return this;
    }
    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.curPath.push({ x, y });
      return this;
    }
    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.curPath.push({ x, y });
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      if (this.curPath.length > 0) {
        this.shapes.push({
          kind: 'path',
          color: this.curColor,
          alpha: this.curAlpha,
          vertices: [...this.curPath],
        });
      }
      this.curPath = [];
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      this.curPath = [];
      return this;
    }
    public fillPoints(): this {
      return this;
    }
    public strokePoints(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class RecText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public width = 64;
    public height = 18;
    public fontSize = 14;
    public readonly style: { color: string };
    public readonly context = { measureText: (s: string) => ({ width: s.length * 10 }) };

    public constructor(x: number, y: number, text: string, style?: { color?: string }) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { color: style?.color ?? '#ffffff' };
    }
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setResolution(): this {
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
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStyle(): this {
      return this;
    }
    public destroy(): void {}
  }

  class BaseScene {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), {
      width: 540,
      height: 960,
      displaySize: { width: 540, height: 960 },
      parentSize: { width: 540, height: 960 },
      canvasBounds: { width: 540, height: 960 },
    });
    public readonly textures = { exists: () => false, remove: () => {} };
    public readonly cameras = {
      main: {
        width: 540,
        height: 960,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        centerOn: () => {},
        setScroll: () => {},
      },
    };
    public readonly add = {
      graphics: () => new SceneGfx(true),
      image: () => new StubImage(),
      text: (x: number, y: number, text: string, style?: { color?: string }) =>
        new RecText(x, y, text, style),
    };
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: { addKey: () => new StubKey(), resetKeys: () => {} },
    });
    public readonly game = {
      canvas: { addEventListener: () => {}, removeEventListener: () => {} },
    };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase: BaseScene, SceneRecGraphics: SceneGfx };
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
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          H: 72,
          Q: 81,
          E: 69,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
        },
      },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type SceneGfxInstance = InstanceType<typeof SceneRecGraphics>;

interface SceneAccess {
  sim: SimState;
  worldGfx: SceneGfxInstance;
  fxGfx: SceneGfxInstance;
  visualTimeMs: number;
  accessibility: {
    flashEnabled: boolean;
    flashIntensity: number;
    shakeEnabled: boolean;
    shakeIntensity: number;
  };
  bossPresentation: { getState: () => { bar: { visible: boolean; alpha: number } } };
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  asherMarkerClipScratch: { minX: number; maxX: number; minY: number; maxY: number };
  renderInterp: { snap: (sim: SimState) => void };
  renderWorld: (alpha: number) => void;
  drawAsher: (
    g: SceneGfxInstance,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'swarm_lod' | 'standard' | 'elite',
    skipGroundAura?: boolean,
    squashX?: number,
    squashY?: number,
  ) => void;
}

const HIGHWAY_CLIP: TurretClipBounds = {
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: TOP_ENGAGE_Y,
  maxY: DEFENSE_LINE_Y,
};

function makeSpitterLike(overrides: Partial<RangedTelegraphAsherLike> = {}): RangedTelegraphAsherLike {
  return {
    kind: 'ember-spitter',
    isBoss: false,
    hp: 30,
    y: DEFENSE_LINE_Y - 495, // 325 (exact ember-spitter stopY)
    radius: 14,
    stopRange: 495,
    rangedAttackIntervalTicks: 81,
    rangedCooldownTicks: 20,
    ...overrides,
  };
}

function assertAllShapesStrictlyClipped(
  shapes: readonly RecordedShape[],
  bounds: TurretClipBounds,
  label: string,
): void {
  expect(shapes.length, `${label}: expected drawn shapes`).toBeGreaterThan(0);
  for (let i = 0; i < shapes.length; i += 1) {
    const shape = shapes[i]!;
    for (let v = 0; v < shape.vertices.length; v += 1) {
      const pt = shape.vertices[v]!;
      expect(Number.isFinite(pt.x), `${label} shape[${i}].v[${v}].x finite`).toBe(true);
      expect(Number.isFinite(pt.y), `${label} shape[${i}].v[${v}].y finite`).toBe(true);
      expect(pt.x, `${label} shape[${i}].v[${v}].x >= minX`).toBeGreaterThanOrEqual(bounds.minX);
      expect(pt.x, `${label} shape[${i}].v[${v}].x <= maxX`).toBeLessThanOrEqual(bounds.maxX);
      expect(pt.y, `${label} shape[${i}].v[${v}].y >= minY`).toBeGreaterThanOrEqual(bounds.minY);
      expect(pt.y, `${label} shape[${i}].v[${v}].y <= maxY`).toBeLessThanOrEqual(bounds.maxY);
    }
  }
}

// ============================================================================
// PART 1: Pure Unit Tests for src/render/rangedTelegraph.ts
// ============================================================================

describe('M2-1 rangedTelegraph unit tests', () => {
  it('activates ONLY in the genuine 0.55s (1..33 ticks) pre-spit window and escalates monotonically', () => {
    const scratch = createEmberSpitterTelegraphScratch();

    // Above 33 ticks: inactive
    for (const cd of [81, 60, 41, 34, 33.01]) {
      const state = sampleEmberSpitterTelegraphInto(
        makeSpitterLike({ rangedCooldownTicks: cd }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(state.active, `cd=${cd}`).toBe(false);
      expect(state.chargeRatio).toBe(0);
      expect(state.imminent).toBe(false);
      expect(state.ticksRemaining).toBe(0);
    }

    // <= 0 ticks: inactive
    for (const cd of [0, -1, -33]) {
      const state = sampleEmberSpitterTelegraphInto(
        makeSpitterLike({ rangedCooldownTicks: cd }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(state.active, `cd=${cd}`).toBe(false);
    }

    // Active window 33..1: strictly monotonic chargeRatio 0 -> 1, imminent in final ~0.15s (cd <= 9)
    let prevCharge = -1;
    let imminentStartCd = -1;
    for (let cd = EMBER_SPITTER_TELEGRAPH_TICKS; cd >= 1; cd -= 1) {
      const state = sampleEmberSpitterTelegraphInto(
        makeSpitterLike({ rangedCooldownTicks: cd }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(state.active, `cd=${cd}`).toBe(true);
      expect(state.ticksRemaining).toBe(cd);
      expect(state.chargeRatio).toBeGreaterThan(prevCharge);
      expect(state.chargeRatio).toBeGreaterThanOrEqual(0);
      expect(state.chargeRatio).toBeLessThanOrEqual(1);
      if (state.imminent && imminentStartCd === -1) {
        imminentStartCd = cd;
      }
      if (state.chargeRatio >= EMBER_SPITTER_IMMINENT_RATIO) {
        expect(state.imminent, `cd=${cd} chargeRatio >= imminent threshold`).toBe(true);
      } else {
        expect(state.imminent, `cd=${cd} chargeRatio < imminent threshold`).toBe(false);
      }
      if (imminentStartCd !== -1) {
        expect(state.imminent, `cd=${cd} stays imminent`).toBe(true);
      }
      prevCharge = state.chargeRatio;
    }
    expect(prevCharge).toBe(1);
    expect(imminentStartCd).toBe(9); // 9 / 60 = 0.15s imminent lock-on

    // Short interval <= 33 clamps window cleanly, including interval === 1
    const short1 = sampleEmberSpitterTelegraphInto(
      makeSpitterLike({ rangedAttackIntervalTicks: 1, rangedCooldownTicks: 1 }),
      DEFENSE_LINE_Y,
      scratch,
    );
    expect(short1.active).toBe(true);
    expect(short1.chargeRatio).toBe(1);
    expect(short1.imminent).toBe(true);

    const short10Out = sampleEmberSpitterTelegraphInto(
      makeSpitterLike({ rangedAttackIntervalTicks: 10, rangedCooldownTicks: 11 }),
      DEFENSE_LINE_Y,
      scratch,
    );
    expect(short10Out.active).toBe(false);
  });

  it('cancels immediately on knockback out of stopRange, death, stagger/freeze, non-spitter, Boss, or out-of-corridor', () => {
    const scratch = createEmberSpitterTelegraphScratch();
    const stopY = DEFENSE_LINE_Y - 495;

    // Seed active state first so we prove scratch resets cleanly
    const active = sampleEmberSpitterTelegraphInto(
      makeSpitterLike({ y: stopY, rangedCooldownTicks: 5 }),
      DEFENSE_LINE_Y,
      scratch,
    );
    expect(active.active).toBe(true);
    expect(active.imminent).toBe(true);

    // Subtle knockback (even 0.1px or 1.5px behind stopY, matching engine.ts 1e-6 tolerance) immediately cancels
    for (const kbPx of [0.01, 0.5, 1.5, 24]) {
      const kbState = sampleEmberSpitterTelegraphInto(
        makeSpitterLike({ y: stopY - kbPx, rangedCooldownTicks: 5 }),
        DEFENSE_LINE_Y,
        scratch,
      );
      expect(kbState.active, `knockback ${kbPx}px`).toBe(false);
      expect(kbState.chargeRatio).toBe(0);
      expect(kbState.imminent).toBe(false);
      expect(kbState.ticksRemaining).toBe(0);
    }

    // Floating-point jitter within EMBER_SPITTER_STOP_TOLERANCE_PX remains active
    expect(
      sampleEmberSpitterTelegraphInto(
        makeSpitterLike({ y: stopY - EMBER_SPITTER_STOP_TOLERANCE_PX * 0.5, rangedCooldownTicks: 10 }),
        DEFENSE_LINE_Y,
        scratch,
      ).active,
    ).toBe(true);

    // Death
    expect(
      sampleEmberSpitterTelegraphInto(makeSpitterLike({ hp: 0 }), DEFENSE_LINE_Y, scratch).active,
    ).toBe(false);
    expect(
      sampleEmberSpitterTelegraphInto(makeSpitterLike({ hp: -5 }), DEFENSE_LINE_Y, scratch).active,
    ).toBe(false);

    // Freeze / stagger / phase transition (matching engine.ts:14275)
    expect(
      sampleEmberSpitterTelegraphInto(
        makeSpitterLike({ chargeInterruptStaggerTicks: 12 }),
        DEFENSE_LINE_Y,
        scratch,
      ).active,
    ).toBe(false);
    expect(
      sampleEmberSpitterTelegraphInto(
        makeSpitterLike({ phaseTransitionTicks: 8 }),
        DEFENSE_LINE_Y,
        scratch,
      ).active,
    ).toBe(false);
    expect(
      sampleEmberSpitterTelegraphInto(
        makeSpitterLike({ chargeInterruptStaggerTicks: Number.NaN }),
        DEFENSE_LINE_Y,
        scratch,
      ).active,
    ).toBe(false);

    // Non-spitter & scorch-hexer & Boss
    for (const kind of ['ash-dragger', 'cinder-dart', 'slag-carapace', 'scorch-hexer', 'ash-warder']) {
      expect(
        sampleEmberSpitterTelegraphInto(makeSpitterLike({ kind }), DEFENSE_LINE_Y, scratch).active,
        `kind=${kind}`,
      ).toBe(false);
    }
    expect(
      sampleEmberSpitterTelegraphInto(makeSpitterLike({ isBoss: true }), DEFENSE_LINE_Y, scratch).active,
    ).toBe(false);

    // Above TOP_ENGAGE_Y or at/past defenseLineY
    expect(
      sampleEmberSpitterTelegraphInto(
        makeSpitterLike({ y: RANGED_TELEGRAPH_TOP_ENGAGE_Y - 14, radius: 14, stopRange: 760 }),
        DEFENSE_LINE_Y,
        scratch,
      ).active,
    ).toBe(false);
    expect(
      sampleEmberSpitterTelegraphInto(
        makeSpitterLike({ y: DEFENSE_LINE_Y }),
        DEFENSE_LINE_Y,
        scratch,
      ).active,
    ).toBe(false);

    // Read-only invariant: frozen asher never throws or mutates
    const frozenAsher = Object.freeze(makeSpitterLike({ rangedCooldownTicks: 8 }));
    const frozenOut = sampleEmberSpitterTelegraphInto(frozenAsher, DEFENSE_LINE_Y, scratch);
    expect(frozenOut.active).toBe(true);
    expect(frozenOut.imminent).toBe(true);
  });

  it('emits 0 strokePath calls and strictly clips all 4 highway edges + Boss HP Bar (114) / Law Badge (134) on both WebGL and Canvas2D', () => {
    const imminentState: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.95,
      imminent: true,
      ticksRemaining: 2,
    };

    const edgeCases: ReadonlyArray<{
      readonly name: string;
      readonly cx: number;
      readonly cy: number;
      readonly bounds: TurretClipBounds;
    }> = [
      { name: 'left-edge', cx: ROAD_LEFT + 2, cy: 325, bounds: HIGHWAY_CLIP },
      { name: 'right-edge', cx: ROAD_RIGHT - 2, cy: 325, bounds: HIGHWAY_CLIP },
      { name: 'top-engage-edge', cx: 270, cy: TOP_ENGAGE_Y + 2, bounds: HIGHWAY_CLIP },
      { name: 'bottom-defense-edge', cx: 270, cy: DEFENSE_LINE_Y - 4, bounds: HIGHWAY_CLIP },
      {
        name: 'boss-hp-bar-114',
        cx: 270,
        cy: 114,
        bounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: 114, maxY: DEFENSE_LINE_Y },
      },
      {
        name: 'boss-law-badge-134',
        cx: 270,
        cy: 134,
        bounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: 134, maxY: DEFENSE_LINE_Y },
      },
    ];

    for (const mode of ['webgl', 'canvas2d'] as const) {
      const gfx = new UnitMockGraphics(mode);
      for (const tc of edgeCases) {
        gfx.reset();
        drawEmberSpitterTelegraph(gfx, tc.cx, tc.cy, 14, imminentState, 250, tc.bounds, DEFAULT_ACCESSIBILITY);
        expect(gfx.strokePathCalls, `${mode}/${tc.name} strokePath`).toBe(0);
        expect(gfx.nonFiniteCount, `${mode}/${tc.name} nonFinite`).toBe(0);
        assertAllShapesStrictlyClipped(gfx.shapes, tc.bounds, `${mode}/${tc.name}`);
      }

      // Completely outside bounds -> 0 primitives emitted
      gfx.reset();
      drawEmberSpitterTelegraph(gfx, 270, 20, 14, imminentState, 250, HIGHWAY_CLIP, DEFAULT_ACCESSIBILITY);
      expect(gfx.shapes.length, `${mode} fully-outside`).toBe(0);
      expect(gfx.strokePathCalls).toBe(0);
    }
  });

  it('contracts brackets monotonically from early charge to imminent and adds downward jet tip only when imminent', () => {
    const gfx = new UnitMockGraphics('webgl');
    const measureBracketMeanDist = (chargeRatio: number, imminent: boolean): { dist: number; hasTip: boolean } => {
      gfx.reset();
      drawEmberSpitterTelegraph(
        gfx,
        270,
        325,
        14,
        { active: true, chargeRatio, imminent, ticksRemaining: Math.max(1, Math.round((1 - chargeRatio) * 32) + 1) },
        0,
        HIGHWAY_CLIP,
        { shakeEnabled: false, shakeIntensity: 0, flashEnabled: false, flashIntensity: 0 },
      );
      const bracketTris = gfx.shapes.filter((s) => s.color === EMBER_SPITTER_BRACKET_STEADY_HEX);
      expect(bracketTris.length).toBe(8); // 4 brackets * 2 tris
      let sumDist = 0;
      let count = 0;
      for (const tri of bracketTris) {
        for (const v of tri.vertices) {
          sumDist += Math.hypot(v.x - 270, v.y - 325);
          count += 1;
        }
      }
      const tipTris = gfx.shapes.filter((s) => s.color === EMBER_SPITTER_IMMINENT_STEADY_HEX);
      return { dist: sumDist / count, hasTip: tipTris.length > 0 };
    };

    const early = measureBracketMeanDist(0.0, false);
    const mid = measureBracketMeanDist(0.5, false);
    const late = measureBracketMeanDist(0.95, true);

    expect(early.hasTip).toBe(false);
    expect(mid.hasTip).toBe(false);
    expect(late.hasTip).toBe(true);
    expect(early.dist).toBeGreaterThan(mid.dist);
    expect(mid.dist).toBeGreaterThan(late.dist);
  });

  it('meets WCAG 1.4.11 (>= 3.0:1 vs #25282f), strict 8-tier luminance monotonicity, and NaN/Infinity fail-closed', () => {
    const tiers: readonly AccessibilitySettings[] = [
      { shakeEnabled: false, shakeIntensity: 0, flashEnabled: false, flashIntensity: 1.0 },
      { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.0 },
      { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.15 },
      { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.3 },
      { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.5 },
      { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.7 },
      { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 0.85 },
      { shakeEnabled: false, shakeIntensity: 0, flashEnabled: true, flashIntensity: 1.0 },
    ];

    const state: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.9,
      imminent: true,
      ticksRemaining: 4,
    };

    // Extract foreground pass (bracket, sac, imminent) color & alpha by exact order of non-backing fills
    const samplePassTones = (acc: AccessibilitySettings, timeMs = 300) => {
      const g = new UnitMockGraphics('webgl');
      drawEmberSpitterTelegraph(g, 270, 325, 14, state, timeMs, HIGHWAY_CLIP, acc);
      const fgUnique: Array<{ color: number; alpha: number }> = [];
      for (const s of g.shapes) {
        if (s.color === EMBER_SPITTER_BACKING_HEX) {
          continue;
        }
        const prev = fgUnique[fgUnique.length - 1];
        if (!prev || prev.color !== s.color || prev.alpha !== s.alpha) {
          fgUnique.push({ color: s.color, alpha: s.alpha });
        }
      }
      expect(fgUnique.length).toBe(3); // [bracket, sac, imminent]
      return fgUnique as [
        { color: number; alpha: number },
        { color: number; alpha: number },
        { color: number; alpha: number },
      ];
    };

    const prevRawLum = [-1, -1, -1];
    const prevBlendLum = [-1, -1, -1];
    const passLabels = ['bracket', 'sac', 'imminent'] as const;

    for (let tIdx = 0; tIdx < tiers.length; tIdx += 1) {
      const tones = samplePassTones(tiers[tIdx]!);
      for (let p = 0; p < 3; p += 1) {
        const { color, alpha } = tones[p]!;
        const rawCr = wcagContrastRatio(color, RANGED_TELEGRAPH_ASPHALT_HEX);
        const blendedHex = blendOverBg(color, alpha, RANGED_TELEGRAPH_ASPHALT_HEX);
        const blendCr = wcagContrastRatio(blendedHex, RANGED_TELEGRAPH_ASPHALT_HEX);
        expect(rawCr, `tier ${tIdx} ${passLabels[p]} raw CR`).toBeGreaterThanOrEqual(3.0);
        expect(blendCr, `tier ${tIdx} ${passLabels[p]} blended CR`).toBeGreaterThanOrEqual(3.0);

        const rawL = relativeLuminance(color);
        const blendL = relativeLuminance(blendedHex);
        if (tIdx <= 1) {
          // Tier 0 (flashEnabled:false) and Tier 1 (flashIntensity:0) are equal steady baseline
          if (tIdx === 1) {
            expect(rawL).toBe(prevRawLum[p]);
            expect(blendL).toBe(prevBlendLum[p]);
          }
        } else {
          expect(rawL, `tier ${tIdx} ${passLabels[p]} raw luminance strictly > prev`).toBeGreaterThan(
            prevRawLum[p]!,
          );
          expect(blendL, `tier ${tIdx} ${passLabels[p]} blended luminance strictly > prev`).toBeGreaterThan(
            prevBlendLum[p]!,
          );
        }
        prevRawLum[p] = rawL;
        prevBlendLum[p] = blendL;
      }
    }

    // Exported palette endpoints match exact steady/flash constants
    const offTones = samplePassTones(tiers[0]!);
    expect(offTones[0].color).toBe(EMBER_SPITTER_BRACKET_STEADY_HEX);
    expect(offTones[1].color).toBe(EMBER_SPITTER_SAC_STEADY_HEX);
    expect(offTones[2].color).toBe(EMBER_SPITTER_IMMINENT_STEADY_HEX);

    const onTones = samplePassTones(tiers[7]!);
    expect(onTones[0].color).toBe(EMBER_SPITTER_BRACKET_FLASH_HEX);
    expect(onTones[1].color).toBe(EMBER_SPITTER_SAC_FLASH_HEX);
    expect(onTones[2].color).toBe(EMBER_SPITTER_IMMINENT_FLASH_HEX);

    // Steady luminance AND geometry invariance over time when Flash-OFF (zero luminance OR breathing strobing)
    const offAt0 = samplePassTones(tiers[0]!, 0);
    const offAt166 = samplePassTones(tiers[0]!, 166);
    const offAt333 = samplePassTones(tiers[0]!, 333);
    expect(offAt166).toEqual(offAt0);
    expect(offAt333).toEqual(offAt0);

    for (const mode of ['webgl', 'canvas2d'] as const) {
      const gA = new UnitMockGraphics(mode);
      const gB = new UnitMockGraphics(mode);
      drawEmberSpitterTelegraph(gA, 270, 325, 14, state, 0, HIGHWAY_CLIP, tiers[0]!);
      drawEmberSpitterTelegraph(gB, 270, 325, 14, state, 166, HIGHWAY_CLIP, tiers[0]!);
      expect(
        gB.shapes,
        `[Audit R10 P1-1] ${mode} Flash-OFF geometry & vertices must be strictly time-invariant (no 1.5Hz sac breathing)`,
      ).toEqual(gA.shapes);
    }

    // NaN / ±Infinity / negative / extreme huge finite (1e308, Number.MAX_VALUE) flashIntensity fail-closed identically to Flash-OFF steady fallback
    for (const badIntensity of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -0.5,
      1e308,
      Number.MAX_VALUE,
    ]) {
      const failClosed = samplePassTones({
        shakeEnabled: false,
        shakeIntensity: 0,
        flashEnabled: true,
        flashIntensity: badIntensity,
      });
      expect(failClosed, `[Audit R10 P1-2] badIntensity=${String(badIntensity)}`).toEqual(offTones);
    }
  });

  it('keeps continuous sac breathing pulse strictly below 2.0 Hz (WCAG 2.1 SC 2.3.1)', () => {
    expect(EMBER_SPITTER_PULSE_HZ).toBeGreaterThan(0);
    expect(EMBER_SPITTER_PULSE_HZ).toBeLessThan(2.0);

    const state: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.6,
      imminent: false,
      ticksRemaining: 14,
    };
    const gfx = new UnitMockGraphics('webgl');
    const widths: number[] = [];
    // Sample 2.0 seconds at 10ms resolution (200 samples)
    for (let ms = 0; ms <= 2000; ms += 10) {
      gfx.reset();
      drawEmberSpitterTelegraph(gfx, 270, 325, 14, state, ms, HIGHWAY_CLIP, DEFAULT_ACCESSIBILITY);
      const sacTris = gfx.shapes.filter((s) => s.color === EMBER_SPITTER_SAC_FLASH_HEX);
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      for (const tri of sacTris) {
        for (const v of tri.vertices) {
          if (v.x < minX) minX = v.x;
          if (v.x > maxX) maxX = v.x;
        }
      }
      widths.push(maxX - minX);
    }

    // Count local maxima across 2.0 seconds: 1.5 Hz produces exactly 3 peaks in 2s (< 4 peaks for 2.0 Hz)
    let peaks = 0;
    for (let i = 1; i < widths.length - 1; i += 1) {
      if (widths[i]! > widths[i - 1]! && widths[i]! >= widths[i + 1]!) {
        peaks += 1;
      }
    }
    const measuredHz = peaks / 2.0;
    expect(measuredHz).toBeGreaterThan(0.5);
    expect(measuredHz).toBeLessThan(2.0);
  });

  it('[Audit R13-NEW-3] scales sacPulseScale smoothly across flashIntensity 0 -> 0.01 -> 1.0 and fails closed on |visualTimeMs| > 1e12', () => {
    const state: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.9,
      imminent: true,
      ticksRemaining: 4,
    };

    // Peak phase of 1.5Hz sine wave: sin(0.1666667 * 2*pi * 1.5) === sin(pi/2) === 1.0 => pulse01 === 1.0
    const peakTimeMs = 1000 / (4 * EMBER_SPITTER_PULSE_HZ);

    const measureSacWidth = (mode: 'webgl' | 'canvas2d', flashIntensity: number): number => {
      const g = new UnitMockGraphics(mode);
      drawEmberSpitterTelegraph(g, 270, 325, 14, state, peakTimeMs, HIGHWAY_CLIP, {
        shakeEnabled: false,
        shakeIntensity: 0,
        flashEnabled: flashIntensity > 0,
        flashIntensity,
      });
      // Extract the 2nd non-backing foreground pass (sac octagon) cleanly regardless of interpolated hex color
      const passes: Array<{ color: number; shapes: RecordedShape[] }> = [];
      for (const s of g.shapes) {
        if (s.color === EMBER_SPITTER_BACKING_HEX) {
          continue;
        }
        const prev = passes[passes.length - 1];
        if (!prev || prev.color !== s.color) {
          passes.push({ color: s.color, shapes: [s] });
        } else {
          prev.shapes.push(s);
        }
      }
      expect(passes.length).toBe(3); // [bracket, sac, imminent]
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      for (const sh of passes[1]!.shapes) {
        for (const v of sh.vertices) {
          if (v.x < minX) minX = v.x;
          if (v.x > maxX) maxX = v.x;
        }
      }
      return maxX - minX;
    };

    for (const mode of ['webgl', 'canvas2d'] as const) {
      const levels = [0, 0.01, 0.25, 0.5, 0.75, 1.0] as const;
      const widths = levels.map((lvl) => measureSacWidth(mode, lvl));

      // Must be strictly monotonic without jumping to 100% swell at flashIntensity = 0.01
      for (let i = 1; i < widths.length; i += 1) {
        expect(
          widths[i]!,
          `${mode} sac width at flashIntensity=${levels[i]} > ${levels[i - 1]}`,
        ).toBeGreaterThan(widths[i - 1]!);
      }
      const fullDelta = widths[widths.length - 1]! - widths[0]!;
      expect(fullDelta).toBeGreaterThan(0);
      const tinyRatio = (widths[1]! - widths[0]!) / fullDelta;
      const halfRatio = (widths[3]! - widths[0]!) / fullDelta;
      expect(
        tinyRatio,
        `${mode} flashIntensity=0.01 sac swell ratio must stay ~1% (not jump to 100%)`,
      ).toBeCloseTo(0.01, 3);
      expect(halfRatio, `${mode} flashIntensity=0.50 sac swell ratio must sit at ~50%`).toBeCloseTo(
        0.5,
        3,
      );

      // Extreme |visualTimeMs| > 1e12 must fail closed deterministically to safeTimeSec = 0 (matching visualTimeMs = 0)
      const gZero = new UnitMockGraphics(mode);
      drawEmberSpitterTelegraph(gZero, 270, 325, 14, state, 0, HIGHWAY_CLIP, DEFAULT_ACCESSIBILITY);

      for (const extremeTime of [
        1e12 + 167,
        -(1e12 + 167),
        1e15 + 167,
        1e308,
        -1e308,
        Number.MAX_VALUE,
        -Number.MAX_VALUE,
      ]) {
        const gExt = new UnitMockGraphics(mode);
        drawEmberSpitterTelegraph(
          gExt,
          270,
          325,
          14,
          state,
          extremeTime,
          HIGHWAY_CLIP,
          DEFAULT_ACCESSIBILITY,
        );
        expect(gExt.nonFiniteCount, `${mode} visualTimeMs=${extremeTime} nonFinite`).toBe(0);
        expect(gExt.strokePathCalls, `${mode} visualTimeMs=${extremeTime} strokePath`).toBe(0);
        expect(
          gExt.shapes,
          `${mode} visualTimeMs=${extremeTime} must fail closed identically to visualTimeMs=0`,
        ).toEqual(gZero.shapes);
      }

      // Boundary |visualTimeMs| <= 1e12 still renders safely with 0 NaN
      const gBoundary = new UnitMockGraphics(mode);
      drawEmberSpitterTelegraph(gBoundary, 270, 325, 14, state, 1e12, HIGHWAY_CLIP, DEFAULT_ACCESSIBILITY);
      expect(gBoundary.shapes.length).toBeGreaterThan(0);
      expect(gBoundary.nonFiniteCount).toBe(0);
    }
  });

  it('guards NaN, ±Infinity, negative, and huge finite (1e308 / MAX_VALUE) inputs cleanly with 0 draw calls and 0 NaN vertices', () => {
    const scratch = createEmberSpitterTelegraphScratch();
    const badNumbers = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e308,
      -1e308,
      Number.MAX_VALUE,
      -Number.MAX_VALUE,
    ];

    for (const bad of badNumbers) {
      expect(sampleEmberSpitterTelegraphInto(makeSpitterLike({ hp: bad }), DEFENSE_LINE_Y, scratch).active).toBe(false);
      expect(sampleEmberSpitterTelegraphInto(makeSpitterLike({ y: bad }), DEFENSE_LINE_Y, scratch).active).toBe(false);
      expect(sampleEmberSpitterTelegraphInto(makeSpitterLike({ radius: bad }), DEFENSE_LINE_Y, scratch).active).toBe(false);
      expect(sampleEmberSpitterTelegraphInto(makeSpitterLike({ stopRange: bad }), DEFENSE_LINE_Y, scratch).active).toBe(false);
      expect(
        sampleEmberSpitterTelegraphInto(makeSpitterLike({ rangedAttackIntervalTicks: bad }), DEFENSE_LINE_Y, scratch).active,
      ).toBe(false);
      expect(
        sampleEmberSpitterTelegraphInto(makeSpitterLike({ rangedCooldownTicks: bad }), DEFENSE_LINE_Y, scratch).active,
      ).toBe(false);
      expect(sampleEmberSpitterTelegraphInto(makeSpitterLike(), bad, scratch).active).toBe(false);
      expect(sampleEmberSpitterTelegraphInto(makeSpitterLike(), DEFENSE_LINE_Y, scratch, bad).active).toBe(false);
    }

    const activeState: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.9,
      imminent: true,
      ticksRemaining: 3,
    };

    for (const mode of ['webgl', 'canvas2d'] as const) {
      const gfx = new UnitMockGraphics(mode);
      for (const bad of badNumbers) {
        gfx.reset();
        drawEmberSpitterTelegraph(gfx, bad, 325, 14, activeState, 100, HIGHWAY_CLIP);
        drawEmberSpitterTelegraph(gfx, 270, bad, 14, activeState, 100, HIGHWAY_CLIP);
        drawEmberSpitterTelegraph(gfx, 270, 325, bad, activeState, 100, HIGHWAY_CLIP);
        drawEmberSpitterTelegraph(gfx, 270, 325, 14, activeState, 100, {
          minX: bad,
          maxX: 490,
          minY: 74,
          maxY: 820,
        });
        expect(gfx.shapes.length, `${mode} bad=${String(bad)} emits 0`).toBe(0);
        expect(gfx.nonFiniteCount, `${mode} bad=${String(bad)} finite`).toBe(0);
        expect(gfx.strokePathCalls).toBe(0);
      }

      // Negative/zero radius and inverted clipBounds
      gfx.reset();
      drawEmberSpitterTelegraph(gfx, 270, 325, 0, activeState, 100, HIGHWAY_CLIP);
      drawEmberSpitterTelegraph(gfx, 270, 325, -14, activeState, 100, HIGHWAY_CLIP);
      drawEmberSpitterTelegraph(gfx, 270, 325, 14, activeState, 100, {
        minX: 490,
        maxX: 50,
        minY: 74,
        maxY: 820,
      });
      drawEmberSpitterTelegraph(gfx, 270, 325, 14, activeState, 100, {
        minX: 50,
        maxX: 490,
        minY: 820,
        maxY: 74,
      });
      expect(gfx.shapes.length).toBe(0);
      expect(gfx.nonFiniteCount).toBe(0);

      // Huge / NaN visualTimeMs and NaN chargeRatio still draw safely with 0 NaN vertices
      gfx.reset();
      drawEmberSpitterTelegraph(
        gfx,
        270,
        325,
        14,
        { active: true, chargeRatio: Number.NaN, imminent: true, ticksRemaining: Number.NaN },
        Number.MAX_VALUE,
        HIGHWAY_CLIP,
      );
      drawEmberSpitterTelegraph(gfx, 270, 325, 14, activeState, Number.NaN, HIGHWAY_CLIP);
      drawEmberSpitterTelegraph(gfx, 270, 325, 14, activeState, Number.POSITIVE_INFINITY, HIGHWAY_CLIP);
      expect(gfx.shapes.length).toBeGreaterThan(0);
      expect(gfx.nonFiniteCount).toBe(0);
      expect(gfx.strokePathCalls).toBe(0);

      // [Audit R10 P2-1] null/undefined graphics fails closed without throwing, and huge chargeRatio=1e308 fails closed to charge=0 (not fail-open to 1.0)
      expect(() =>
        drawEmberSpitterTelegraph(
          null as unknown as UnitMockGraphics,
          270,
          325,
          14,
          activeState,
          100,
          HIGHWAY_CLIP,
        ),
      ).not.toThrow();

      const gZero = new UnitMockGraphics(mode);
      const gHugeCharge = new UnitMockGraphics(mode);
      drawEmberSpitterTelegraph(
        gZero,
        270,
        325,
        14,
        { active: true, chargeRatio: 0, imminent: false, ticksRemaining: 33 },
        100,
        HIGHWAY_CLIP,
      );
      drawEmberSpitterTelegraph(
        gHugeCharge,
        270,
        325,
        14,
        { active: true, chargeRatio: 1e308, imminent: false, ticksRemaining: 33 },
        100,
        HIGHWAY_CLIP,
      );
      expect(
        gHugeCharge.shapes,
        `[Audit R10 P2-1] ${mode} chargeRatio=1e308 must fail closed to charge=0`,
      ).toEqual(gZero.shapes);

      // [Audit R10 P2-1] extreme negative stagger/phase ticks (-1e308) rejected by sampleEmberSpitterTelegraphInto
      const extremeTickOut = createEmberSpitterTelegraphScratch();
      const spitterBase = {
        kind: 'ember-spitter',
        isBoss: false,
        hp: 40,
        y: 350,
        radius: 14,
        stopRange: 470,
        rangedAttackIntervalTicks: 90,
        rangedCooldownTicks: 10,
      };
      expect(
        sampleEmberSpitterTelegraphInto(
          { ...spitterBase, chargeInterruptStaggerTicks: -1e308 },
          820,
          extremeTickOut,
        ).active,
        '[Audit R10 P2-1] chargeInterruptStaggerTicks=-1e308 fails closed',
      ).toBe(false);
      expect(
        sampleEmberSpitterTelegraphInto(
          { ...spitterBase, phaseTransitionTicks: -1e308 },
          820,
          extremeTickOut,
        ).active,
        '[Audit R10 P2-1] phaseTransitionTicks=-1e308 fails closed',
      ).toBe(false);
    }
  });

  it('[Audit R16-3 & R16-2] emits 0 orphan fillStyle calls when clipped empty and renders 100% isomorphic WebGL/Canvas2D output straddling maxX=1e6 at x=999_998', () => {
    const imminentState: EmberSpitterTelegraphState = {
      active: true,
      chargeRatio: 0.9,
      imminent: true,
      ticksRemaining: 5,
    };
    const computeShapesArea = (shapes: readonly RecordedShape[]): number => {
      let total = 0;
      for (const s of shapes) {
        const verts = s.vertices;
        if (verts.length < 3) continue;
        const p0 = verts[0]!;
        let area2 = 0;
        for (let i = 1; i < verts.length - 1; i += 1) {
          const a = verts[i]!;
          const b = verts[i + 1]!;
          area2 += (a.x - p0.x) * (b.y - p0.y) - (a.y - p0.y) * (b.x - p0.x);
        }
        total += Math.abs(area2) * 0.5;
      }
      return total;
    };

    // [R16-3a] Coarse AABB overlaps clipBounds (cx=15, r=16, minX=50), yet every primitive clips empty:
    // MUST emit 0 shapes AND 0 orphan fillStyle() calls on both WebGL and Canvas2D.
    for (const mode of ['webgl', 'canvas2d'] as const) {
      const gfx = new UnitMockGraphics(mode);
      drawEmberSpitterTelegraph(
        gfx,
        15,
        420,
        16,
        imminentState,
        0,
        { minX: 50, maxX: 490, minY: 74, maxY: 820 },
        DEFAULT_ACCESSIBILITY,
      );
      expect(gfx.shapes, `${mode} clipped-empty emits 0 shapes`).toHaveLength(0);
      expect(gfx.fillStyleCalls, `${mode} clipped-empty emits 0 orphan fillStyle calls`).toBe(0);
      expect(gfx.strokePathCalls).toBe(0);
      expect(gfx.nonFiniteCount).toBe(0);
    }

    // [R16-3b] Partial clip where only the downward imminent jet tip crosses minY=74:
    // brackets & acid sac clip empty above minY=74 -> only the 2 imminent passes commit fillStyle (not 6).
    for (const mode of ['webgl', 'canvas2d'] as const) {
      const gfx = new UnitMockGraphics(mode);
      drawEmberSpitterTelegraph(
        gfx,
        270,
        55,
        16,
        imminentState,
        0,
        { minX: 50, maxX: 490, minY: 74, maxY: 820 },
        DEFAULT_ACCESSIBILITY,
      );
      expect(gfx.shapes.length, `${mode} partial clip emits imminent tip`).toBeGreaterThan(0);
      expect(gfx.fillStyleCalls, `${mode} partial clip skips clipped-empty passes`).toBe(2);
      expect(gfx.strokePathCalls).toBe(0);
      expect(gfx.nonFiniteCount).toBe(0);
    }

    // [R16-2] High-coordinate boundary parity: clipBounds up to 1e6 with x=999_998 straddling maxX=1_000_000.
    // Shared Sutherland-Hodgman clipper guarantees 100% WebGL/Canvas2D isomorphism with zero vertex drops.
    const highBounds: TurretClipBounds = {
      minX: 999_900,
      maxX: 1_000_000,
      minY: 74,
      maxY: 820,
    };
    const wgHigh = new UnitMockGraphics('webgl');
    const c2dHigh = new UnitMockGraphics('canvas2d');
    drawEmberSpitterTelegraph(wgHigh, 999_998, 420, 16, imminentState, 0, highBounds, DEFAULT_ACCESSIBILITY);
    drawEmberSpitterTelegraph(c2dHigh, 999_998, 420, 16, imminentState, 0, highBounds, DEFAULT_ACCESSIBILITY);

    expect(wgHigh.shapes.length).toBeGreaterThan(0);
    expect(c2dHigh.shapes.length).toBeGreaterThan(0);
    expect(wgHigh.fillStyleCalls).toBe(6);
    expect(c2dHigh.fillStyleCalls).toBe(wgHigh.fillStyleCalls);
    expect(wgHigh.strokePathCalls).toBe(0);
    expect(c2dHigh.strokePathCalls).toBe(0);
    expect(wgHigh.nonFiniteCount).toBe(0);
    expect(c2dHigh.nonFiniteCount).toBe(0);

    assertAllShapesStrictlyClipped(wgHigh.shapes, highBounds, 'webgl/high-1e6');
    assertAllShapesStrictlyClipped(c2dHigh.shapes, highBounds, 'canvas2d/high-1e6');

    let wgMaxX = Number.NEGATIVE_INFINITY;
    let c2dMaxX = Number.NEGATIVE_INFINITY;
    for (const sh of wgHigh.shapes) {
      for (const v of sh.vertices) {
        if (v.x > wgMaxX) wgMaxX = v.x;
      }
    }
    for (const sh of c2dHigh.shapes) {
      for (const v of sh.vertices) {
        if (v.x > c2dMaxX) c2dMaxX = v.x;
      }
    }
    expect(wgMaxX).toBeCloseTo(1_000_000, 6);
    expect(c2dMaxX).toBeCloseTo(1_000_000, 6);
    expect(computeShapesArea(c2dHigh.shapes)).toBeCloseTo(computeShapesArea(wgHigh.shapes), 3);

    for (const hex of [
      EMBER_SPITTER_BACKING_HEX,
      EMBER_SPITTER_BRACKET_FLASH_HEX,
      EMBER_SPITTER_SAC_FLASH_HEX,
      EMBER_SPITTER_IMMINENT_FLASH_HEX,
    ]) {
      const wgLayer = wgHigh.shapes.filter((s) => s.color === hex);
      const c2dLayer = c2dHigh.shapes.filter((s) => s.color === hex);
      expect(wgLayer.length, `wg layer 0x${hex.toString(16)}`).toBeGreaterThan(0);
      expect(c2dLayer.length, `c2d layer 0x${hex.toString(16)}`).toBeGreaterThan(0);
      expect(computeShapesArea(c2dLayer), `area parity 0x${hex.toString(16)}`).toBeCloseTo(
        computeShapesArea(wgLayer),
        3,
      );
    }

    // Beyond 1e6 bounds/coords still fail closed with 0 fillStyleCalls
    const wgOver = new UnitMockGraphics('webgl');
    drawEmberSpitterTelegraph(wgOver, 1_000_001, 420, 16, imminentState, 0, highBounds, DEFAULT_ACCESSIBILITY);
    drawEmberSpitterTelegraph(
      wgOver,
      999_998,
      420,
      16,
      imminentState,
      0,
      { ...highBounds, maxX: 1_000_001 },
      DEFAULT_ACCESSIBILITY,
    );
    expect(wgOver.shapes).toHaveLength(0);
    expect(wgOver.fillStyleCalls).toBe(0);
  });

  it('maintains strict module isolation (zero Phaser/DOM/nondeterministic APIs, zero strokePath, zero forbidden naming)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/rangedTelegraph.ts'), 'utf8');
    expect(src).not.toMatch(/\bphaser\b/i);
    expect(src).not.toMatch(/\bwindow\b/);
    expect(src).not.toMatch(/\bdocument\b/);
    expect(src).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(src).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(src).not.toMatch(/\bperformance\s*\.\s*now\b/);
    expect(src).not.toMatch(/\.strokePath\s*\(/);
    expect(src).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i);
    expect(src).not.toMatch(/\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/);
  });
});

// ============================================================================
// PART 2: Real AshtideScene Integration Tests
// ============================================================================

describe('M2-1 AshtideScene read-only ember-spitter telegraph integration', () => {
  let scene: AshtideScene;
  let s: SceneAccess;

  beforeEach(() => {
    vi.stubGlobal('document', {
      addEventListener: () => {},
      removeEventListener: () => {},
      hidden: false,
    });
    vi.stubGlobal('window', {
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      devicePixelRatio: 1,
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
    });
    scene = new AshtideScene();
    scene.create();
    s = scene as unknown as SceneAccess;
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.tideState.pendingSpawns = [];
    s.sim.tideState.totalToSpawn = 1;
    s.sim.tideState.spawnedCount = 1;
    s.sim.phase = 'combat';
    s.visualTimeMs = 400;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function hasTelegraphBracketShape(shapes: readonly RecordedShape[]): boolean {
    return shapes.some(
      (sh) =>
        sh.color === EMBER_SPITTER_BRACKET_FLASH_HEX ||
        sh.color === EMBER_SPITTER_BRACKET_STEADY_HEX,
    );
  }

  function hasTelegraphImminentTip(shapes: readonly RecordedShape[]): boolean {
    return shapes.some(
      (sh) =>
        sh.color === EMBER_SPITTER_IMMINENT_FLASH_HEX ||
        sh.color === EMBER_SPITTER_IMMINENT_STEADY_HEX,
    );
  }

  it('activates ONLY in the genuine final 0.55s (33 ticks) before live sim spit, extinguishes on fire & knockback, and never mutates SimState', () => {
    const spec = makeDataAsherSpec('ember-spitter', 1);
    const spawnEvents: SimEvent[] = [];
    const spitter = spawnAsherFromSpec(s.sim, spec, 270, spawnEvents);
    const stopY = s.sim.world.defenseLineY - (spitter.stopRange ?? 495);
    expect(stopY).toBeCloseTo(325, 2);

    const idleInput = { aimX: 270, aimY: 400, holdFire: false };
    let sawMarchingFrame = false;
    let sawHaltedPreWindowFrame = false;
    let firstTelegraphCd = -1;
    let sawImminentFrame = false;
    let spitOccurred = false;

    for (let tick = 0; tick < 260; tick += 1) {
      const events: readonly SimEvent[] = stepSim(s.sim, idleInput);
      const hashBefore = hashSimState(s.sim);
      s.renderInterp.snap(s.sim);
      s.worldGfx.resetStats();
      s.renderWorld(1);
      const hashAfter = hashSimState(s.sim);
      expect(hashAfter, `tick ${tick} read-only SimState hash`).toBe(hashBefore);
      expect(s.worldGfx.strokePathCalls, `tick ${tick} WebGL strokePath`).toBe(0);
      expect(s.worldGfx.nonFiniteCount, `tick ${tick} nonFinite`).toBe(0);

      const hasTelegraph = hasTelegraphBracketShape(s.worldGfx.shapes);
      const cd = spitter.rangedCooldownTicks ?? 0;

      if (events.some((ev) => ev.type === 'turret_hit' && ev.attackKind === 'spit')) {
        spitOccurred = true;
        // Immediately after spitting, cooldown resets to 81 (> 33) -> telegraph MUST extinguish
        expect(cd).toBeGreaterThan(EMBER_SPITTER_TELEGRAPH_TICKS);
        expect(hasTelegraph, 'telegraph extinguishes on spit tick').toBe(false);
        break;
      }

      if (spitter.y < stopY - EMBER_SPITTER_STOP_TOLERANCE_PX) {
        sawMarchingFrame = true;
        expect(hasTelegraph, `tick ${tick} marching y=${spitter.y}`).toBe(false);
      } else if (cd > EMBER_SPITTER_TELEGRAPH_TICKS) {
        sawHaltedPreWindowFrame = true;
        expect(hasTelegraph, `tick ${tick} halted cd=${cd} > 33`).toBe(false);
      } else if (cd >= 1 && cd <= EMBER_SPITTER_TELEGRAPH_TICKS) {
        if (firstTelegraphCd === -1) {
          firstTelegraphCd = cd;
        }
        expect(hasTelegraph, `tick ${tick} active window cd=${cd}`).toBe(true);
        if (cd <= 9 && hasTelegraphImminentTip(s.worldGfx.shapes)) {
          sawImminentFrame = true;
        }
      }
    }

    expect(sawMarchingFrame).toBe(true);
    expect(sawHaltedPreWindowFrame).toBe(true);
    expect(firstTelegraphCd).toBe(EMBER_SPITTER_TELEGRAPH_TICKS);
    expect(sawImminentFrame).toBe(true);
    expect(spitOccurred).toBe(true);

    // Knockback cancellation mid-telegraph inside live renderWorld
    spitter.y = stopY;
    spitter.vy = 0;
    spitter.rangedCooldownTicks = 6;
    s.renderInterp.snap(s.sim);
    s.worldGfx.resetStats();
    s.renderWorld(1);
    expect(hasTelegraphBracketShape(s.worldGfx.shapes)).toBe(true);

    // Push back out of stopRange (even 1.5px knockback) -> cancels immediately
    spitter.y = stopY - 1.5;
    s.renderInterp.snap(s.sim);
    s.worldGfx.resetStats();
    s.renderWorld(1);
    expect(hasTelegraphBracketShape(s.worldGfx.shapes)).toBe(false);

    // Return to firing line & stagger -> cancels immediately
    spitter.y = stopY;
    spitter.chargeInterruptStaggerTicks = 12;
    s.renderInterp.snap(s.sim);
    s.worldGfx.resetStats();
    s.renderWorld(1);
    expect(hasTelegraphBracketShape(s.worldGfx.shapes)).toBe(false);
  });

  it('respects asherMarkerClipScratch top HUD clearance (Boss HP Bar 114 & Law Badge 134) with 0 strokePath on both WebGL and Canvas2D', () => {
    const spec = makeDataAsherSpec('ember-spitter', 1);

    const hudModes: ReadonlyArray<{
      readonly label: string;
      readonly barVisible: boolean;
      readonly lawVisible: boolean;
      readonly expectedMinY: number;
    }> = [
      { label: 'boss-hp-bar-114', barVisible: true, lawVisible: false, expectedMinY: 114 },
      { label: 'boss-law-badge-134', barVisible: true, lawVisible: true, expectedMinY: 134 },
    ];

    for (const renderMode of ['webgl', 'canvas2d'] as const) {
      if (renderMode === 'webgl') {
        s.worldGfx.enableWebGLMode();
      } else {
        s.worldGfx.enableCanvas2DMode();
      }

      for (const hud of hudModes) {
        // Place spitter right across the top HUD boundary so unclipped brackets would cross minY
        s.sim.ashers = [];
        const spawnEvents: SimEvent[] = [];
        const activeSpitter = spawnAsherFromSpec(s.sim, spec, 270, spawnEvents);
        activeSpitter.stopRange = s.sim.world.defenseLineY - hud.expectedMinY; // stopY === expectedMinY
        activeSpitter.y = hud.expectedMinY;
        activeSpitter.vy = 0;
        activeSpitter.rangedCooldownTicks = 4; // imminent!

        const inactiveSpitter: Asher = {
          ...activeSpitter,
          rangedCooldownTicks: 60,
        };

        // Configure Boss HUD state via real bossPresentation + bossLawBadgeVisible + renderWorld sync
        const bossPresState = s.bossPresentation.getState();
        bossPresState.bar.visible = hud.barVisible;
        bossPresState.bar.alpha = hud.barVisible ? 1 : 0;
        s.bossBarBoundsApplied = hud.barVisible;
        s.bossLawBadgeVisible = hud.lawVisible;

        // Run renderWorld once with inactive spitter to sync asherMarkerClipScratch cleanly
        s.sim.ashers = [inactiveSpitter];
        s.renderInterp.snap(s.sim);
        s.worldGfx.resetStats();
        s.renderWorld(1);
        expect(s.asherMarkerClipScratch.minY, `${renderMode}/${hud.label} clipScratch.minY`).toBe(
          hud.expectedMinY,
        );
        const baselineCount = s.worldGfx.shapes.length;
        const baselineStrokePathCalls = s.worldGfx.strokePathCalls;
        if (renderMode === 'webgl') {
          expect(baselineStrokePathCalls).toBe(0);
        }
        expect(hasTelegraphBracketShape(s.worldGfx.shapes)).toBe(false);

        // Now draw active vs inactive directly via drawAsher on the exact same coords to isolate telegraph shapes
        s.worldGfx.resetStats();
        s.drawAsher(s.worldGfx, inactiveSpitter, 270, hud.expectedMinY, 1, 'elite', false, 1, 1);
        const inactiveDrawCount = s.worldGfx.shapes.length;
        expect(s.worldGfx.strokePathCalls, `${renderMode}/${hud.label} inactive strokePath`).toBe(0);

        s.worldGfx.resetStats();
        s.drawAsher(s.worldGfx, activeSpitter, 270, hud.expectedMinY, 1, 'elite', false, 1, 1);
        expect(s.worldGfx.strokePathCalls, `${renderMode}/${hud.label} active strokePath`).toBe(0);
        expect(s.worldGfx.nonFiniteCount, `${renderMode}/${hud.label} nonFinite`).toBe(0);

        // Also run full renderWorld with active spitter to verify end-to-end 0 added strokePath & telegraph presence
        const telegraphShapesFromDrawAsher = s.worldGfx.shapes.slice(inactiveDrawCount);
        expect(telegraphShapesFromDrawAsher.length).toBeGreaterThan(0);
        assertAllShapesStrictlyClipped(
          telegraphShapesFromDrawAsher,
          {
            minX: ROAD_LEFT,
            maxX: ROAD_RIGHT,
            minY: hud.expectedMinY,
            maxY: DEFENSE_LINE_Y,
          },
          `${renderMode}/${hud.label}`,
        );

        s.sim.ashers = [activeSpitter];
        s.renderInterp.snap(s.sim);
        s.worldGfx.resetStats();
        s.renderWorld(1);
        expect(s.worldGfx.shapes.length).toBeGreaterThan(baselineCount);
        expect(hasTelegraphBracketShape(s.worldGfx.shapes)).toBe(true);
        expect(
          s.worldGfx.strokePathCalls,
          `${renderMode}/${hud.label} renderWorld strokePath delta`,
        ).toBe(renderMode === 'webgl' ? 0 : baselineStrokePathCalls);
        expect(s.worldGfx.nonFiniteCount).toBe(0);
      }
    }
  });

  it('does not emit ember-spitter telegraph on scorch-hexer or non-spitter ashers', () => {
    const hexerSpec = makeDataAsherSpec('scorch-hexer', 1);
    const spawnEvents: SimEvent[] = [];
    const hexer = spawnAsherFromSpec(s.sim, hexerSpec, 270, spawnEvents);
    hexer.y = s.sim.world.defenseLineY - (hexer.stopRange ?? 420);
    hexer.vy = 0;
    hexer.rangedCooldownTicks = 5;

    s.worldGfx.resetStats();
    s.drawAsher(s.worldGfx, hexer, 270, hexer.y, 1, 'elite', false, 1, 1);
    expect(hasTelegraphBracketShape(s.worldGfx.shapes)).toBe(false);
    expect(s.worldGfx.strokePathCalls).toBe(0);
  });
});
