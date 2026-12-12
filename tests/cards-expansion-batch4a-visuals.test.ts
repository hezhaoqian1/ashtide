import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BATCH4A1_CARD_BY_ID } from '../src/data/cardsExpansion.ts';
import {
  BATCH4A_CARD_EMBLEM_IDS,
  computeContrastRatio,
  computeRelativeLuminance,
  drawBatch4aCardEmblem,
  drawElectricFilament,
  drawFilamentSpawnPulse,
  drawKilnDraftWindOverlay,
  drawRailCorridorTracks,
  drawShatterBreachCone,
  drawSlagPlateBarrierCue,
  drawUpgradeCardChrome,
  isBatch4aCardEmblemId,
  type ClipBoundsRect,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  ROAD_TO_WORLD_SCALE,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  type SimEvent,
  type SimState,
  type UpgradeChoiceView,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Unit Graphics Spy (tracks fast-path triangles/rects & rejects slow paths)
// ---------------------------------------------------------------------------

interface RecordedVertex {
  readonly x: number;
  readonly y: number;
}

interface RecordedDrawOp {
  readonly kind: 'fillPath' | 'strokePath' | 'fillRect' | 'fillTriangle';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly vertices: readonly RecordedVertex[];
}

class UnitGraphicsSpy implements ProceduralGraphicsLike {
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private lineColor = 0xffffff;
  private lineAlpha = 1;
  private lineWidth = 1;
  private currentPath: RecordedVertex[] = [];

  readonly ops: RecordedDrawOp[] = [];
  readonly allVertices: RecordedVertex[] = [];
  fillStyleCalls = 0;
  fillPathCalls = 0;
  strokePathCalls = 0;
  arcCalls = 0;
  roundedRectCalls = 0;
  nanCount = 0;

  fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => unknown;

  constructor(enableFastTriangle = true) {
    if (enableFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.checkFinite(x0, y0, x1, y1, x2, y2);
        const verts: RecordedVertex[] = [
          { x: x0, y: y0 },
          { x: x1, y: y1 },
          { x: x2, y: y2 },
        ];
        this.allVertices.push(...verts);
        this.ops.push({
          kind: 'fillTriangle',
          color: this.fillColor,
          alpha: this.fillAlpha,
          lineWidth: 0,
          vertices: verts,
        });
        return this;
      };
    }
  }

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nanCount += 1;
      }
    }
  }

  fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    this.fillStyleCalls += 1;
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.checkFinite(lineWidth, color, alpha);
    this.lineWidth = lineWidth;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }

  beginPath(): this {
    this.currentPath = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.currentPath.push({ x, y });
    return this;
  }

  lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.currentPath.push({ x, y });
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.fillPathCalls += 1;
    const verts = [...this.currentPath];
    this.allVertices.push(...verts);
    this.ops.push({
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
      vertices: verts,
    });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    const verts = [...this.currentPath];
    this.allVertices.push(...verts);
    this.ops.push({
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      lineWidth: this.lineWidth,
      vertices: verts,
    });
    return this;
  }

  fillRect(x: number, y: number, width: number, height: number): this {
    this.checkFinite(x, y, width, height);
    const verts: RecordedVertex[] = [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    ];
    this.allVertices.push(...verts);
    this.ops.push({
      kind: 'fillRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
      vertices: verts,
    });
    return this;
  }

  arc(): this {
    this.arcCalls += 1;
    return this;
  }

  roundedRect(): this {
    this.roundedRectCalls += 1;
    return this;
  }
}

const HIGHWAY_BOUNDS: ClipBoundsRect = {
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: TOP_ENGAGE_Y,
  maxY: DEFENSE_LINE_Y,
};

const TURRET_BOUNDS: ClipBoundsRect = {
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: TOP_ENGAGE_Y,
  maxY: 906,
};

const FLASH_SWEEP: ReadonlyArray<{
  readonly label: string;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
}> = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
];

function assertZeroSlowPathsAndFinite(spy: UnitGraphicsSpy, expectFast = true): void {
  expect(spy.nanCount).toBe(0);
  expect(spy.arcCalls).toBe(0);
  expect(spy.roundedRectCalls).toBe(0);
  if (expectFast) {
    expect(spy.strokePathCalls).toBe(0);
    expect(spy.fillPathCalls).toBe(0);
  }
  for (const v of spy.allVertices) {
    expect(Number.isFinite(v.x)).toBe(true);
    expect(Number.isFinite(v.y)).toBe(true);
  }
  for (const op of spy.ops) {
    expect(Number.isFinite(op.color)).toBe(true);
    expect(Number.isFinite(op.alpha)).toBe(true);
  }
}

function assertVerticesWithinBounds(spy: UnitGraphicsSpy, bounds: ClipBoundsRect, eps = 0.02): void {
  for (const v of spy.allVertices) {
    expect(v.x).toBeGreaterThanOrEqual(bounds.minX - eps);
    expect(v.x).toBeLessThanOrEqual(bounds.maxX + eps);
    expect(v.y).toBeGreaterThanOrEqual(bounds.minY - eps);
    expect(v.y).toBeLessThanOrEqual(bounds.maxY + eps);
  }
}

function measureTotalLuminanceWeight(ops: readonly RecordedDrawOp[]): number {
  let sum = 0;
  for (const op of ops) {
    if (op.color === 0x0d1015) continue;
    sum += computeRelativeLuminance(op.color) * op.alpha;
  }
  return sum;
}

function measureMaxForegroundLuminance(ops: readonly RecordedDrawOp[]): number {
  let maxL = 0;
  for (const op of ops) {
    if (op.color === 0x0d1015) continue;
    const l = computeRelativeLuminance(op.color);
    if (l > maxL) maxL = l;
  }
  return maxL;
}

function measureMaxForegroundAlpha(ops: readonly RecordedDrawOp[]): number {
  let maxA = 0;
  for (const op of ops) {
    if (op.color === 0x0d1015) continue;
    if (op.alpha > maxA) maxA = op.alpha;
  }
  return maxA;
}

// ---------------------------------------------------------------------------
// Headless Phaser Mock for AshtideScene Integration Tests
// ---------------------------------------------------------------------------

interface SceneTriangle {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface SceneRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, RecordingGraphics } = vi.hoisted(() => {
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
      for (const fn of [...set]) fn(...args);
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class RecGraphics {
    public arcCalls = 0;
    public fillRoundedRectCalls = 0;
    public strokeRoundedRectCalls = 0;
    public fillPathCalls = 0;
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public fillCircleCalls = 0;
    public strokeCircleCalls = 0;
    public nanCount = 0;
    public triangles: SceneTriangle[] = [];
    public rects: SceneRect[] = [];
    private curFillColor = 0xffffff;
    private curFillAlpha = 1;

    private checkFinite(...vals: number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i])) this.nanCount += 1;
      }
    }

    public resetStats(): void {
      this.arcCalls = 0;
      this.fillRoundedRectCalls = 0;
      this.strokeRoundedRectCalls = 0;
      this.fillPathCalls = 0;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.fillCircleCalls = 0;
      this.strokeCircleCalls = 0;
      this.nanCount = 0;
      this.triangles.length = 0;
      this.rects.length = 0;
    }

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { this.triangles.length = 0; this.rects.length = 0; return this; }
    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.curFillColor = color;
      this.curFillAlpha = alpha;
      return this;
    }
    public lineStyle(w: number, c: number, a = 1): this {
      this.checkFinite(w, c, a);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.rects.push({ x, y, w, h, color: this.curFillColor, alpha: this.curFillAlpha });
      return this;
    }
    public strokeRect(): this { this.strokeRectCalls += 1; return this; }
    public fillRoundedRect(): this { this.fillRoundedRectCalls += 1; return this; }
    public strokeRoundedRect(): this { this.strokeRoundedRectCalls += 1; return this; }
    public fillCircle(): this { this.fillCircleCalls += 1; return this; }
    public strokeCircle(): this { this.strokeCircleCalls += 1; return this; }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.triangles.push({ x0, y0, x1, y1, x2, y2, color: this.curFillColor, alpha: this.curFillAlpha });
      return this;
    }
    public arc(): this { this.arcCalls += 1; return this; }
    public fillEllipse(): this { return this; }
    public lineBetween(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(x: number, y: number): this { this.checkFinite(x, y); return this; }
    public lineTo(x: number, y: number): this { this.checkFinite(x, y); return this; }
    public closePath(): this { return this; }
    public fillPath(): this { this.fillPathCalls += 1; return this; }
    public strokePath(): this { this.strokePathCalls += 1; return this; }
    public fillPoints(): this { return this; }
    public strokePoints(): this { return this; }
    public setScale(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class RecText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 64;
    public height = 18;
    public fontSize = 14;
    public lineSpacing = 0;
    public readonly style: { color: string };
    public readonly context: { measureText: (s: string) => { width: number } };

    constructor(x: number, y: number, text: string, style?: { color?: string; fontSize?: string; lineSpacing?: number }) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { color: style?.color ?? '#ffffff' };
      if (style?.fontSize) {
        const p = Number.parseFloat(style.fontSize);
        if (Number.isFinite(p)) this.fontSize = p;
      }
      if (typeof style?.lineSpacing === 'number') this.lineSpacing = style.lineSpacing;
      this.context = {
        measureText: (s: string) => ({ width: s.length * this.fontSize * 0.7 }),
      };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setResolution(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this { this.style.color = c; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setFontSize(s: number | string): this {
      const p = typeof s === 'number' ? s : Number.parseFloat(s);
      if (Number.isFinite(p)) this.fontSize = p;
      return this;
    }
    public setLineSpacing(ls: number): this { this.lineSpacing = ls; return this; }
    public setScale(): this { return this; }
    public setStroke(): this { return this; }
    public setRotation(): this { return this; }
    public setStyle(next?: { color?: string }): this {
      if (next?.color) this.style.color = next.color;
      return this;
    }
    public destroy(): void {}
  }

  class BaseScene {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), {
      width: 540, height: 960,
      displaySize: { width: 540, height: 960 },
      parentSize: { width: 540, height: 960 },
      canvasBounds: { width: 540, height: 960 },
    });
    public readonly textures = { exists: () => false, remove: () => {} };
    public readonly cameras = {
      main: {
        width: 540, height: 960,
        setBackgroundColor: () => {}, setViewport: () => {}, setOrigin: () => {},
        setZoom: () => {}, centerOn: () => {}, setScroll: () => {},
      },
    };
    public readonly add = {
      graphics: () => new RecGraphics(),
      image: () => new StubImage(),
      text: (x: number, y: number, text: string, style?: { color?: string; fontSize?: string; lineSpacing?: number }) =>
        new RecText(x, y, text, style),
    };
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: { addKey: () => new StubKey(), resetKeys: () => {} },
    });
    public readonly game = { canvas: { addEventListener: () => {}, removeEventListener: () => {} } };
    constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase: BaseScene, RecordingGraphics: RecGraphics };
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
          SPACE: 32, R: 82, M: 77, V: 86, B: 66, H: 72, Q: 81, E: 69, ESC: 27, ENTER: 13,
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100, NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
        },
      },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type RecGfxInstance = InstanceType<typeof RecordingGraphics>;

interface SceneInternals {
  sim: SimState;
  worldGfx: RecGfxInstance;
  fxGfx: RecGfxInstance;
  hudGfx: RecGfxInstance;
  overlayGfx: RecGfxInstance;
  armoryOpen: boolean;
  visualTimeMs: number;
  prefersReducedMotion: boolean;
  accessibility: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
    reducedMotion?: boolean;
  };
  kilnDraftWindPulseMs: number;
  kilnDraftWindPulseBright: boolean;
  shatterBreachFxPool: Array<{ active: boolean; remainingMs: number; dirAngle: number; lengthPx: number; bright: boolean }>;
  filamentSpawnFxPool: Array<{ active: boolean; remainingMs: number; x1: number; y1: number; x2: number; y2: number; bright: boolean }>;
  kilnDraftOptScratch: { flashEnabled: boolean; flashIntensity: number; timeSec: number; reducedMotion: boolean };
  railCorridorOptScratch: { leftRailX: number; rightRailX: number; mutualActive: boolean; flashEnabled: boolean; flashIntensity: number };
  electricFilamentOptScratch: { flashEnabled: boolean; flashIntensity: number; timeSec: number; reducedMotion: boolean };
  slagPlateOptScratch: { flashEnabled: boolean; flashIntensity: number; timeSec: number; reducedMotion: boolean; barrierRatio: number };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  resetExpansionFxPools: () => void;
  renderWorld: (renderAlpha?: number) => void;
  renderOverlays: () => void;
}

function asInternals(scene: AshtideScene): SceneInternals {
  return scene as unknown as SceneInternals;
}

function mountScene(search = '?cards=expansion&turret=ridgebreaker'): AshtideScene {
  const listeners = new Map<string, Set<(event?: Event) => void>>();
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      location: { search },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, v); },
        removeItem: (k: string) => { storage.delete(k); },
      },
      addEventListener: (type: string, fn: (event?: Event) => void) => {
        let s = listeners.get(type);
        if (!s) { s = new Set(); listeners.set(type, s); }
        s.add(fn);
      },
      removeEventListener: (type: string, fn: (event?: Event) => void) => {
        listeners.get(type)?.delete(fn);
      },
      devicePixelRatio: 2,
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: { hidden: false, visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} },
  });
  const scene = new AshtideScene();
  scene.create();
  return scene;
}

function expectSceneZeroSlowPaths(gfx: RecGfxInstance): void {
  expect(gfx.nanCount).toBe(0);
  expect(gfx.arcCalls).toBe(0);
  expect(gfx.fillRoundedRectCalls).toBe(0);
  expect(gfx.strokeRoundedRectCalls).toBe(0);
  expect(gfx.fillPathCalls).toBe(0);
  expect(gfx.strokePathCalls).toBe(0);
  expect(gfx.strokeRectCalls).toBe(0);
  expect(gfx.fillCircleCalls).toBe(0);
  expect(gfx.strokeCircleCalls).toBe(0);
}

function assertSceneTrisWithinBounds(tris: readonly SceneTriangle[], minX: number, maxX: number, minY: number, maxY: number): void {
  for (const t of tris) {
    for (const px of [t.x0, t.x1, t.x2]) {
      expect(px).toBeGreaterThanOrEqual(minX - 0.02);
      expect(px).toBeLessThanOrEqual(maxX + 0.02);
    }
    for (const py of [t.y0, t.y1, t.y2]) {
      expect(py).toBeGreaterThanOrEqual(minY - 0.02);
      expect(py).toBeLessThanOrEqual(maxY + 0.02);
    }
  }
}

// ---------------------------------------------------------------------------
// 1. Procedural Card-Face Emblems for Batch 4A (#27, #34, #40, #47, #51)
// ---------------------------------------------------------------------------

describe('Batch 4A procedural card-face emblems (#27/#34/#40/#47/#51)', () => {
  it('renders distinct, strictly bounded non-empty geometry for all 5 Batch 4A cards with zero slow WebGL paths', () => {
    expect(BATCH4A_CARD_EMBLEM_IDS).toEqual([
      'tide-kiln-draft-bellows',
      'tide-rail-corridor-protocol',
      'ballistics-shatter-breach-charge',
      'chassis-twin-beam-filament',
      'survival-slag-plate-converter',
    ]);

    const signatures = new Set<string>();
    const cx = 120;
    const cy = 80;
    const size = 22;
    const half = size * 0.5;

    for (const cardId of BATCH4A_CARD_EMBLEM_IDS) {
      expect(isBatch4aCardEmblemId(cardId)).toBe(true);

      const gFast = new UnitGraphicsSpy(true);
      const okFast = drawBatch4aCardEmblem(gFast, cardId, cx, cy, size, 0xd9cbb5);
      expect(okFast).toBe(true);
      expect(gFast.ops.length).toBeGreaterThan(0);
      assertZeroSlowPathsAndFinite(gFast, true);
      for (const v of gFast.allVertices) {
        expect(v.x).toBeGreaterThanOrEqual(cx - half - 0.01);
        expect(v.x).toBeLessThanOrEqual(cx + half + 0.01);
        expect(v.y).toBeGreaterThanOrEqual(cy - half - 0.01);
        expect(v.y).toBeLessThanOrEqual(cy + half + 0.01);
      }

      const sig = JSON.stringify(gFast.ops.map((o) => [o.kind, o.vertices.length]));
      signatures.add(sig);

      // Canvas2D fallback path (fillTriangle absent) also succeeds cleanly
      const gFallback = new UnitGraphicsSpy(false);
      expect(drawBatch4aCardEmblem(gFallback, cardId, cx, cy, size, 0x569bc2)).toBe(true);
      expect(gFallback.ops.length).toBeGreaterThan(0);
      expect(gFallback.nanCount).toBe(0);
    }

    expect(signatures.size).toBe(5);
  });

  it('wires Batch 4A emblems cleanly inside drawUpgradeCardChrome when cardId is provided and guards invalid inputs', () => {
    const gBase = new UnitGraphicsSpy(true);
    drawUpgradeCardChrome(gBase, {
      x: 40, y: 120, w: 320, h: 164, chamfer: 10,
      archetype: 'chain', rarity: 'relic',
      isHovered: false, isFieldTuning: false, hasSynergy: false,
      flashEnabled: true, flashIntensity: 1, visualTimeMs: 0,
    });

    const gWithCard = new UnitGraphicsSpy(true);
    drawUpgradeCardChrome(gWithCard, {
      x: 40, y: 120, w: 320, h: 164, chamfer: 10,
      archetype: 'chain', rarity: 'relic',
      isHovered: false, isFieldTuning: false, hasSynergy: false,
      flashEnabled: true, flashIntensity: 1, visualTimeMs: 0,
      cardId: 'chassis-twin-beam-filament',
    });
    assertZeroSlowPathsAndFinite(gWithCard, true);
    expect(gWithCard.ops).not.toEqual(gBase.ops);

    const gBad = new UnitGraphicsSpy(true);
    expect(drawBatch4aCardEmblem(gBad, 'unknown-card', 100, 100, 22, 0xffffff)).toBe(false);
    expect(drawBatch4aCardEmblem(gBad, 'tide-kiln-draft-bellows', Number.NaN, 100, 22, 0xffffff)).toBe(false);
    expect(drawBatch4aCardEmblem(gBad, 'tide-kiln-draft-bellows', 100, 100, 0, 0xffffff)).toBe(false);
    expect(gBad.ops).toHaveLength(0);
    expect(gBad.fillStyleCalls).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Unit Tests: Monotonic Flash, ReducedMotion 0Hz, Clipping & WCAG Contrast
// ---------------------------------------------------------------------------

describe('Batch 4A procedural battlefield visualizers (unit redlines, RM 0Hz, flash 0->0.01->0.5->1.0, clipping)', () => {
  it('renders all 5 mechanics cleanly under reducedMotion false/true and flashIntensity 0/0.01/0.5/1.0 with zero inversions and zero NaN', () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly bounds: ClipBoundsRect;
      readonly render: (g: UnitGraphicsSpy, flashEnabled: boolean, flashIntensity: number, reducedMotion: boolean, timeSec: number) => void;
    }> = [
      {
        name: '#27 kiln draft wind overlay',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity, reducedMotion, timeSec) =>
          drawKilnDraftWindOverlay(g, {
            active: true, leftX: ROAD_LEFT, rightX: ROAD_RIGHT, topY: TOP_ENGAGE_Y, bottomY: DEFENSE_LINE_Y,
            activeRatio: 0.72, onsetProgress: 0.35, timeSec, flashEnabled, flashIntensity, reducedMotion, bounds: HIGHWAY_BOUNDS,
          }),
      },
      {
        name: '#34 rail corridor tracks',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity) =>
          drawRailCorridorTracks(g, {
            leftRailX: 175, rightRailX: 365, topY: TOP_ENGAGE_Y, bottomY: DEFENSE_LINE_Y,
            halfJitterPx: 23, mutualActive: true, flashEnabled, flashIntensity, bounds: HIGHWAY_BOUNDS,
          }),
      },
      {
        name: '#40 shatter breach cone',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity) =>
          drawShatterBreachCone(g, {
            x: 270, y: 460, dirAngle: -Math.PI * 0.5, lengthPx: 170 * ROAD_TO_WORLD_SCALE,
            halfAngleRad: (27.5 * Math.PI) / 180, progress: 0.25, flashEnabled, flashIntensity, seed: 40, bounds: HIGHWAY_BOUNDS,
          }),
      },
      {
        name: '#47 electric filament wire',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity, reducedMotion, timeSec) =>
          drawElectricFilament(g, {
            x1: 185, y1: 420, x2: 345, y2: 360, remainingRatio: 0.75,
            timeSec, seed: 47, flashEnabled, flashIntensity, reducedMotion, bounds: HIGHWAY_BOUNDS,
          }),
      },
      {
        name: '#47 filament spawn pulse',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity) =>
          drawFilamentSpawnPulse(g, {
            x1: 185, y1: 420, x2: 345, y2: 360, progress: 0.25,
            flashEnabled, flashIntensity, bounds: HIGHWAY_BOUNDS,
          }),
      },
      {
        name: '#51 slag plate barrier cue',
        bounds: TURRET_BOUNDS,
        render: (g, flashEnabled, flashIntensity, reducedMotion, timeSec) =>
          drawSlagPlateBarrierCue(g, {
            x: TURRET_X, y: TURRET_Y, radiusPx: 32.5, barrierRatio: 0.80, defenseLineY: DEFENSE_LINE_Y,
            timeSec, flashEnabled, flashIntensity, reducedMotion, bounds: TURRET_BOUNDS,
          }),
      },
    ];

    for (const c of cases) {
      for (const reducedMotion of [false, true]) {
        const lums: number[] = [];
        const maxAlphas: number[] = [];
        for (const lvl of FLASH_SWEEP) {
          const spy = new UnitGraphicsSpy(true);
          c.render(spy, lvl.flashEnabled, lvl.flashIntensity, reducedMotion, 0.25);
          expect(spy.ops.length, `${c.name} (rm=${reducedMotion}, flash=${lvl.label})`).toBeGreaterThan(0);
          assertZeroSlowPathsAndFinite(spy, true);
          assertVerticesWithinBounds(spy, c.bounds);

          if (!lvl.flashEnabled) {
            expect(measureMaxForegroundLuminance(spy.ops), `${c.name} Flash-OFF rawL < 0.55`).toBeLessThan(0.55);
          }
          // Pass-0 dark backing 0x0d1015 must appear strictly before all bright Pass-1 foreground ops
          const firstBackIdx = spy.ops.findIndex((op) => op.color === 0x0d1015);
          const firstBrightFgIdx = spy.ops.findIndex(
            (op) => op.color !== 0x0d1015 && op.alpha > 0.27,
          );
          expect(firstBackIdx, `${c.name} emits Pass-0 0x0d1015 dark backing`).toBeGreaterThanOrEqual(0);
          expect(firstBrightFgIdx, `${c.name} emits bright Pass-1 foreground`).toBeGreaterThanOrEqual(0);
          expect(firstBackIdx, `${c.name} Pass-0 precedes Pass-1`).toBeLessThan(firstBrightFgIdx);

          lums.push(measureTotalLuminanceWeight(spy.ops));
          maxAlphas.push(measureMaxForegroundAlpha(spy.ops));
        }

        // Monotonic non-decreasing luminance & alpha across 0% -> 1% -> 50% -> 100%
        for (let i = 1; i < lums.length; i += 1) {
          expect(lums[i]!, `${c.name} lum monotonic ${FLASH_SWEEP[i - 1]!.label}->${FLASH_SWEEP[i]!.label}`).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
          expect(maxAlphas[i]!, `${c.name} alpha monotonic ${FLASH_SWEEP[i - 1]!.label}->${FLASH_SWEEP[i]!.label}`).toBeGreaterThanOrEqual(maxAlphas[i - 1]! - 1e-6);
        }
        expect(lums[3]!, `${c.name} 100% > 0%`).toBeGreaterThan(lums[0]!);
      }

      // reducedMotion=true MUST freeze 0 Hz across timestamps (0s vs 0.75s)
      const rmA = new UnitGraphicsSpy(true);
      const rmB = new UnitGraphicsSpy(true);
      c.render(rmA, true, 1.0, true, 0);
      c.render(rmB, true, 1.0, true, 0.75);
      expect(rmA.ops, `${c.name} reducedMotion 0Hz freeze`).toEqual(rmB.ops);
    }

    // Verify throttled alphaScale=0.24 strobe-safe contours emit zero dark backing & zero slow paths
    const throtSpy = new UnitGraphicsSpy(true);
    drawShatterBreachCone(throtSpy, {
      x: 270, y: 400, dirAngle: -Math.PI * 0.5, lengthPx: 120, halfAngleRad: 0.48,
      progress: 0.25, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_BOUNDS, alphaScale: 0.24,
    });
    drawFilamentSpawnPulse(throtSpy, {
      x1: 185, y1: 420, x2: 345, y2: 360, progress: 0.25,
      flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_BOUNDS, alphaScale: 0.24,
    });
    assertZeroSlowPathsAndFinite(throtSpy, true);
    assertVerticesWithinBounds(throtSpy, HIGHWAY_BOUNDS);
    expect(throtSpy.ops.some((o) => o.color === 0x0d1015)).toBe(false);
    expect(measureMaxForegroundAlpha(throtSpy.ops)).toBeLessThanOrEqual(0.06);
  });

  it('clips edge-placed visuals strictly inside highway bounds, emits zero orphan fillStyle when outside clip, and passes WCAG/NaN checks', () => {
    const edgeSpy = new UnitGraphicsSpy(true);
    drawShatterBreachCone(edgeSpy, {
      x: ROAD_LEFT + 6, y: TOP_ENGAGE_Y + 8, dirAngle: -Math.PI * 0.75, lengthPx: 170 * ROAD_TO_WORLD_SCALE,
      halfAngleRad: 0.52, progress: 0.2, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_BOUNDS,
    });
    drawElectricFilament(edgeSpy, {
      x1: ROAD_LEFT - 40, y1: 300, x2: ROAD_RIGHT + 40, y2: 360, remainingRatio: 0.6,
      timeSec: 0.25, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_BOUNDS,
    });
    assertZeroSlowPathsAndFinite(edgeSpy, true);
    assertVerticesWithinBounds(edgeSpy, HIGHWAY_BOUNDS);
    expect(edgeSpy.ops.length).toBeGreaterThan(0);

    // Fully out-of-bounds filament / rails must emit 0 ops AND 0 orphan fillStyle calls
    const offscreenSpy = new UnitGraphicsSpy(true);
    drawElectricFilament(offscreenSpy, {
      x1: ROAD_RIGHT + 20, y1: 200, x2: ROAD_RIGHT + 120, y2: 350, remainingRatio: 0.8,
      flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_BOUNDS,
    });
    drawRailCorridorTracks(offscreenSpy, {
      leftRailX: ROAD_LEFT - 80, rightRailX: ROAD_LEFT - 40, topY: TOP_ENGAGE_Y, bottomY: DEFENSE_LINE_Y,
      flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_BOUNDS,
    });
    expect(offscreenSpy.ops).toHaveLength(0);
    expect(offscreenSpy.fillStyleCalls).toBe(0);

    // WCAG contrast of Pass-1 Flash-OFF accent colors over Pass-0 0x0d1015 >= 3.05:1
    for (const hex of [0xd97a2e, 0xe48e38, 0x6e8fa8, 0x5c6878, 0xe49238, 0x4cc4dc, 0x3ec8e8, 0xe89c38, 0xd88e3e, 0x4cc4c8]) {
      expect(computeContrastRatio(hex, 0x0d1015)).toBeGreaterThanOrEqual(3.05);
    }

    // Degenerate / NaN / inactive inputs emit 0 ops and 0 fillStyle calls
    const badSpy = new UnitGraphicsSpy(true);
    drawKilnDraftWindOverlay(badSpy, { active: false, leftX: ROAD_LEFT, rightX: ROAD_RIGHT, topY: TOP_ENGAGE_Y, bottomY: DEFENSE_LINE_Y, activeRatio: 1, flashEnabled: false, flashIntensity: 0 });
    drawKilnDraftWindOverlay(badSpy, { active: true, leftX: Number.NaN, rightX: ROAD_RIGHT, topY: TOP_ENGAGE_Y, bottomY: DEFENSE_LINE_Y, activeRatio: 1, flashEnabled: false, flashIntensity: 0 });
    drawRailCorridorTracks(badSpy, { leftRailX: Number.NaN, rightRailX: 365, topY: TOP_ENGAGE_Y, bottomY: DEFENSE_LINE_Y, flashEnabled: false, flashIntensity: 0 });
    drawShatterBreachCone(badSpy, { x: 270, y: 400, dirAngle: Number.NaN, lengthPx: 100, halfAngleRad: 0.4, progress: 0.2, flashEnabled: false, flashIntensity: 0 });
    drawElectricFilament(badSpy, { x1: 185, y1: 420, x2: 345, y2: 360, remainingRatio: 0, flashEnabled: false, flashIntensity: 0 });
    drawFilamentSpawnPulse(badSpy, { x1: 185, y1: 420, x2: 345, y2: 360, progress: Number.NaN, flashEnabled: false, flashIntensity: 0 });
    drawSlagPlateBarrierCue(badSpy, { x: TURRET_X, y: TURRET_Y, radiusPx: 32, barrierRatio: 0, flashEnabled: false, flashIntensity: 0 });
    expect(badSpy.ops).toHaveLength(0);
    expect(badSpy.fillStyleCalls).toBe(0);
    expect(badSpy.nanCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 3. AshtideScene Integration Tests for All 5 Batch 4A Visuals & Events
// ---------------------------------------------------------------------------

describe('Batch 4A AshtideScene battlefield & card-face visual integration', () => {
  let savedWindow: unknown;
  let savedDocument: unknown;

  beforeEach(() => {
    savedWindow = (globalThis as { window?: unknown }).window;
    savedDocument = (globalThis as { document?: unknown }).document;
  });

  afterEach(() => {
    if (savedWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = savedWindow;
    }
    if (savedDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = savedDocument;
    }
  });

  it('wires #27 kiln draft wind, #34 rail corridor tracks, #40 shatter breach cone, #47 filaments & #51 slag plate barrier cue', () => {
    const scene = mountScene('?cards=expansion&turret=ridgebreaker');
    const s = asInternals(scene);
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.deployables = [];
    s.sim.burnZones = [];
    s.sim.cinderlets = [];
    s.sim.filaments = [];
    s.sim.tideState.totalToSpawn = 999;
    s.sim.tideState.pendingSpawns = [{ spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 }, laneX: TURRET_X }];
    s.sim.phase = 'combat';
    s.sim.tick = 300;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.sim.turret.fireCooldown = 999;
    s.resetExpansionFxPools();

    // Enable #27, #34, #51 state flags + #47 live filament
    const em = s.sim.expansionMods!;
    em.hasKilnDraftBellows = true;
    em.kilnDraftActiveTicks = 180;
    em.kilnDraftDurationTicks = 270;
    em.hasRailCorridorProtocol = true;
    em.railCorridorLeftX = 175;
    em.railCorridorRightX = 365;
    em.railCorridorHalfJitterPx = 23;
    em.hasSlagPlateConverter = true;
    s.sim.cardMods.ventBarrierHp = 32;
    s.sim.cardMods.ventBarrierMax = 75;
    s.sim.filaments = [
      {
        id: 4701,
        x1: 185,
        y1: 380,
        x2: 345,
        y2: 330,
        remainingTicks: 70,
        maxTicks: 96,
        pulseCooldownTicks: 5,
        createdAtTick: 274,
      },
    ];

    // Emit #27 kiln_draft_wind, #40 shatter_breach_cone, #47 filament_spawn events
    s.consumeSimEvents([
      { type: 'kiln_draft_wind', tick: 300, active: true, durationTicks: 270 },
      {
        type: 'shatter_breach_cone',
        tick: 301,
        targetId: 4001,
        x: 270,
        y: 440,
        dirAngle: -Math.PI * 0.5,
        lengthPx: 170 * ROAD_TO_WORLD_SCALE,
        halfAngleRad: (27.5 * Math.PI) / 180,
        damage: 85,
        hitCount: 2,
      },
      {
        type: 'filament_spawn',
        tick: 302,
        filamentId: 4701,
        x1: 185,
        y1: 380,
        x2: 345,
        y2: 330,
        durationTicks: 96,
      },
    ]);
    expect(s.kilnDraftWindPulseMs).toBeGreaterThan(0);
    expect(s.shatterBreachFxPool[0]!.active).toBe(true);
    expect(s.filamentSpawnFxPool[0]!.active).toBe(true);

    // Sweep reducedMotion false/true and flashIntensity 0/0.01/0.5/1.0
    for (const rm of [false, true]) {
      s.prefersReducedMotion = rm;
      const worldLums: number[] = [];
      for (const lvl of FLASH_SWEEP) {
        s.accessibility.flashEnabled = lvl.flashEnabled;
        s.accessibility.flashIntensity = lvl.flashIntensity;
        s.visualTimeMs = 250 / 1.4;
        s.worldGfx.resetStats();
        s.fxGfx.resetStats();
        s.renderWorld(1);
        expectSceneZeroSlowPaths(s.worldGfx);
        expectSceneZeroSlowPaths(s.fxGfx);

        if (lvl.flashIntensity === 0) {
          // #27 kiln draft amber wind chevrons
          const windTris = s.worldGfx.triangles.filter((t) => t.color === 0xd97a2e || t.color === 0xe48e38);
          expect(windTris.length).toBeGreaterThan(8);
          assertSceneTrisWithinBounds(windTris, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y);

          // #34 twin industrial rail tracks
          const railTris = s.worldGfx.triangles.filter((t) => t.color === 0x6e8fa8 || t.color === 0x5c6878);
          expect(railTris.length).toBeGreaterThan(8);
          assertSceneTrisWithinBounds(railTris, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y);

          // #47 live filament wire
          const filTris = s.worldGfx.triangles.filter((t) => t.color === 0x3ec8e8 || t.color === 0xe89c38);
          expect(filTris.length).toBeGreaterThan(4);
          assertSceneTrisWithinBounds(filTris, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y);

          // #51 slag-plate barrier sheen & cooling cue around turret/defense line
          const slagTris = s.worldGfx.triangles.filter((t) => t.color === 0xd88e3e || t.color === 0x4cc4c8);
          expect(slagTris.length).toBeGreaterThan(4);
          assertSceneTrisWithinBounds(slagTris, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, 906);

          // #40 shatter breach cone + #47 filament spawn pulse on fxGfx
          expect(s.fxGfx.triangles.some((t) => t.color === 0xe49238 || t.color === 0x4cc4dc)).toBe(true);
          expect(s.fxGfx.triangles.some((t) => t.color === 0x3ec8e8 || t.color === 0xe89c38)).toBe(true);
          assertSceneTrisWithinBounds(
            s.fxGfx.triangles.filter((t) => t.color === 0xe49238 || t.color === 0x4cc4dc || t.color === 0x3ec8e8),
            ROAD_LEFT,
            ROAD_RIGHT,
            TOP_ENGAGE_Y,
            DEFENSE_LINE_Y,
          );
        }

        const lum = s.worldGfx.triangles.reduce(
          (acc, t) => (t.color === 0x0d1015 ? acc : acc + computeRelativeLuminance(t.color) * t.alpha),
          0,
        );
        worldLums.push(lum);
      }
      for (let i = 1; i < worldLums.length; i += 1) {
        expect(worldLums[i]!).toBeGreaterThanOrEqual(worldLums[i - 1]! - 1e-4);
      }
      expect(worldLums[3]!).toBeGreaterThan(worldLums[0]!);
    }

    // Verify reducedMotion freezes timeSec at 0 on world overlays & turret cue
    s.prefersReducedMotion = true;
    s.renderWorld(1);
    expect(s.kilnDraftOptScratch.timeSec).toBe(0);
    expect(s.electricFilamentOptScratch.timeSec).toBe(0);
    expect(s.slagPlateOptScratch.timeSec).toBe(0);
    s.prefersReducedMotion = false;

    // Verify #51 disappears when ventBarrierHp === 0 & #27 clears when kiln_draft_wind active=false + ticks=0
    s.sim.cardMods.ventBarrierHp = 0;
    em.kilnDraftActiveTicks = 0;
    s.consumeSimEvents([{ type: 'kiln_draft_wind', tick: 305, active: false, durationTicks: 0 }]);
    expect(s.kilnDraftWindPulseMs).toBe(0);
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    s.worldGfx.resetStats();
    s.renderWorld(1);
    expect(s.worldGfx.triangles.some((t) => t.color === 0xd88e3e || t.color === 0x4cc4c8)).toBe(false);
    expect(s.worldGfx.triangles.some((t) => t.color === 0xd97a2e || t.color === 0xe48e38)).toBe(false);

    // Verify upgrade card overlay uses Batch 4A card-face emblems without slow paths or NaN
    const batch4aCards = [
      BATCH4A1_CARD_BY_ID['tide-kiln-draft-bellows']!,
      BATCH4A1_CARD_BY_ID['tide-rail-corridor-protocol']!,
      BATCH4A1_CARD_BY_ID['ballistics-shatter-breach-charge']!,
      BATCH4A1_CARD_BY_ID['chassis-twin-beam-filament']!,
    ];
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = batch4aCards.map((c): UpgradeChoiceView => ({
      id: c.id,
      name: c.name,
      category: '改造',
      summary: c.ruleHook.ruleChangeSummary,
      kind: 'rule_card',
      archetype: c.archetype,
      rarity: c.rarity,
      oneLiner: c.oneLiner,
    }));
    s.overlayGfx.resetStats();
    s.renderOverlays();
    expectSceneZeroSlowPaths(s.overlayGfx);
    expect(s.overlayGfx.triangles.length).toBeGreaterThan(20);

    scene.events.emit('shutdown');
  });

  it('[30f2208f #3/#4 P1 & #5/#6 P2] closes left-clipped wash fillStyle leak, live #34 mutualActive + Pass-0 backing, RM/Flash-OFF onsetBoost gate, and spawn-pulse border artifact', () => {
    // #3 P1: Left edge wash clipped out -> right wash MUST still emit explicit wash fillStyle (0x6e3210, alpha <= 0.14), never inherit stale fillStyle!
    const spyWash = new UnitGraphicsSpy(true);
    spyWash.fillStyle(0xff00ff, 1.0); // stale bright color & full alpha
    drawKilnDraftWindOverlay(spyWash, {
      active: true,
      leftX: ROAD_LEFT,
      rightX: ROAD_RIGHT,
      topY: TOP_ENGAGE_Y,
      bottomY: DEFENSE_LINE_Y,
      activeRatio: 0.8,
      onsetProgress: 0,
      timeSec: 0,
      reducedMotion: true,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: { minX: ROAD_LEFT + 60, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y },
    });
    expect(spyWash.ops.some((t) => t.color === 0xff00ff)).toBe(false);
    expect(spyWash.ops.some((t) => t.color === 0x6e3210 && t.alpha <= 0.141)).toBe(true);

    // #5 P2: Direct drawKilnDraftWindOverlay under reducedMotion: true or flashEnabled: false MUST ignore onsetProgress
    const spyRm0 = new UnitGraphicsSpy(true);
    const spyRmHalf = new UnitGraphicsSpy(true);
    const baseKilnOpts = {
      active: true,
      leftX: ROAD_LEFT,
      rightX: ROAD_RIGHT,
      topY: TOP_ENGAGE_Y,
      bottomY: DEFENSE_LINE_Y,
      activeRatio: 0.8,
      timeSec: 0,
      reducedMotion: true,
      flashEnabled: true,
      flashIntensity: 1,
      bounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y },
    };
    drawKilnDraftWindOverlay(spyRm0, { ...baseKilnOpts, onsetProgress: 0 });
    drawKilnDraftWindOverlay(spyRmHalf, { ...baseKilnOpts, onsetProgress: 0.5 });
    expect(spyRmHalf.ops).toEqual(spyRm0.ops);

    // #4 P1 (unit): drawRailCorridorTracks with mutualActive: true emits Pass-0 0x0d1015 dark backing before mutualColor
    const spyMut = new UnitGraphicsSpy(true);
    drawRailCorridorTracks(spyMut, {
      leftRailX: 175,
      rightRailX: 365,
      topY: TOP_ENGAGE_Y,
      bottomY: DEFENSE_LINE_Y,
      halfJitterPx: 23,
      mutualActive: true,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y },
    });
    const mutTris = spyMut.ops.filter((t) => t.color === 0xd49c48);
    expect(mutTris.length).toBeGreaterThan(0);
    const firstMutIdx = spyMut.ops.findIndex((t) => t.color === 0xd49c48);
    const darkAtMutPos = spyMut.ops
      .slice(0, firstMutIdx)
      .some((t) => t.color === 0x0d1015 && t.vertices.length >= 3 && Math.abs((t.vertices[0]!.x + t.vertices[1]!.x + t.vertices[2]!.x) / 3 - (175 + 23 * 0.56 + 3)) < 6);
    expect(darkAtMutPos).toBe(true);

    // #4 P1 (scene): AshtideScene computes live rc.mutualActive = true when opposite-rail non-Boss pair exists within yBand
    const scene = mountScene('?cards=expansion&turret=ridgebreaker');
    const s = asInternals(scene);
    s.sim.phase = 'combat';
    s.sim.tick = 100;
    const emMut = s.sim.expansionMods!;
    emMut.hasRailCorridorProtocol = true;
    emMut.railCorridorLeftX = 175;
    emMut.railCorridorRightX = 365;
    emMut.railCorridorYBandPx = 60;
    s.sim.ashers = [
      { id: 1, kind: 'ash-dragger', name: 'a', archetype: 'crawler', x: 175, y: 380, vx: 0, vy: 20, radius: 12, hp: 100, maxHp: 100, shield: 0, maxShield: 0, armor: 0, hardness: 0, speed: 20, contactDamage: 10, reward: 5, isBoss: false, formIndex: 0, hitFlashMs: 0 },
      { id: 2, kind: 'ash-dragger', name: 'b', archetype: 'crawler', x: 365, y: 390, vx: 0, vy: 20, radius: 12, hp: 100, maxHp: 100, shield: 0, maxShield: 0, armor: 0, hardness: 0, speed: 20, contactDamage: 10, reward: 5, isBoss: false, formIndex: 0, hitFlashMs: 0 },
    ];
    s.worldGfx.resetStats();
    s.renderWorld(1);
    expect(s.railCorridorOptScratch.mutualActive).toBe(true);
    scene.events.emit('shutdown');

    // #6 P2: drawFilamentSpawnPulse MUST NOT fabricate endpoint burst diamonds on clip border when both endpoints lie outside clip bounds
    const spyPulse = new UnitGraphicsSpy(true);
    drawFilamentSpawnPulse(spyPulse, {
      x1: ROAD_LEFT - 80,
      y1: 380,
      x2: ROAD_RIGHT + 80,
      y2: 380,
      progress: 0.25,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y },
    });
    expect(spyPulse.ops.some((t) => t.color === 0x3ec8e8)).toBe(true); // clipped center beam drawn
    expect(spyPulse.ops.some((t) => t.color === 0xe89c38)).toBe(false); // ZERO fabricated amber border diamonds!
  });

  it('[f284f719 #6 P1 & #7 P2] AshtideScene computeEffectiveNetHeatPerSec reflects #27 ambient heat & #58 sink cooling, and drawRailCorridorTracks defaults halfJitterPx=12', () => {
    // #7 P2: drawRailCorridorTracks default halfJitterPx === 12 (gaugeHalf = clamp(12*0.56, 7, 15) = 7, NOT 23*0.56 = 12.88!)
    const spyDef = new UnitGraphicsSpy(true);
    drawRailCorridorTracks(spyDef, {
      leftRailX: 175,
      rightRailX: 365,
      topY: 120,
      bottomY: 780,
      mutualActive: false,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y },
    });
    const leftRailXs = spyDef.ops
      .filter((t) => t.color === 0x6e8fa8 && t.vertices.length >= 3)
      .map((t) => (t.vertices[0]!.x + t.vertices[1]!.x + t.vertices[2]!.x) / 3)
      .filter((x) => x < 240);
    expect(leftRailXs.length).toBeGreaterThan(0);
    const maxOffsetFromCenter = Math.max(...leftRailXs.map((x) => Math.abs(x - 175)));
    expect(maxOffsetFromCenter).toBeLessThan(9.5); // 7 + half-thickness (~1.1) < 9.5 (old 23 gave ~12.88!)

    // #6 P1: AshtideScene.computeEffectiveNetHeatPerSec reflects #27 (+6.0/s) and #58 thermal sink cooling!
    const scene = mountScene('?cards=expansion&turret=ridgebreaker');
    const s = asInternals(scene) as unknown as {
      sim: ReturnType<typeof asInternals>['sim'];
      computeEffectiveNetHeatPerSec: () => number;
    };
    s.sim.phase = 'combat';
    const baseNet = s.computeEffectiveNetHeatPerSec();
    s.sim.expansionMods!.hasKilnDraftBellows = true;
    s.sim.expansionMods!.kilnDraftActiveTicks = 180;
    s.sim.expansionMods!.kilnDraftForcedHeatPerSec = 6.0;
    const withKiln = s.computeEffectiveNetHeatPerSec();
    expect(withKiln - baseNet).toBeCloseTo(6.0, 2);
    s.sim.expansionMods!.kilnDraftActiveTicks = 0;

    s.sim.expansionMods!.hasThermalSinkTower = true;
    s.sim.expansionMods!.thermalSinkBonusCoolPerSecPerTower = 1.2;
    s.sim.expansionMods!.thermalSinkMaxActiveTowers = 2;
    s.sim.deployables.push({
      id: 9901, kind: 'thermal_sink_tower', x: 270, y: 600, radius: 16,
      permanent: false, remainingTicks: 600, maxTicks: 720, actionCooldownTicks: 15,
      relayCooldownTicks: 0, hp: 0, maxHp: 0, createdAtTick: 1, side: 0,
    });
    const withTower = s.computeEffectiveNetHeatPerSec();
    expect(baseNet - withTower).toBeCloseTo(1.2, 2);
    scene.events.emit('shutdown');
  });
});
