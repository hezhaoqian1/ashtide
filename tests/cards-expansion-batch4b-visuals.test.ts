import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BATCH4B1_CARD_BY_ID,
  BATCH4B2_CARD_BY_ID,
} from '../src/data/cardsExpansion.ts';
import {
  BATCH4B_CARD_EMBLEM_IDS,
  computeContrastRatio,
  computeRelativeLuminance,
  drawArcChainBolt,
  drawBatch4bCardEmblem,
  drawGravityBarricadeBlast,
  drawGravityBarricadeUnit,
  drawThermalShieldCapacitorPulse,
  drawThermalSinkTower,
  drawUpgradeCardChrome,
  drawVolatileAshfallBlast,
  drawVolatileAshfallShellCue,
  drawWorldDeployable,
  isBatch4bCardEmblemId,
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
  type Asher,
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
  arcChainFxPool: Array<{ active: boolean; remainingMs: number; stormPylon: boolean; bright: boolean }>;
  volatileAshfallFxPool: Array<{ active: boolean; remainingMs: number; hitTurret: boolean; bright: boolean }>;
  gravityBarricadeBlastFxPool: Array<{ active: boolean; remainingMs: number; side: -1 | 1; bright: boolean }>;
  thermalShieldPulseMs: number;
  thermalShieldPulseCancelled: boolean;
  thermalShieldPulseBright: boolean;
  thermalSinkOptScratch: { flashEnabled: boolean; flashIntensity: number; timeSec: number; reducedMotion: boolean };
  gravityBarricadeOptScratch: { flashEnabled: boolean; flashIntensity: number; timeSec: number; reducedMotion: boolean };
  volatileAshfallShellOptScratch: { flashEnabled: boolean; flashIntensity: number; timeSec: number; reducedMotion: boolean };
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

function makeTestAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 1001,
    kind: 'ash-crawler',
    name: '灰者爬行体',
    archetype: 'crawler',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 120,
    maxHp: 120,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 40,
    contactDamage: 10,
    reward: 1,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Procedural Card-Face Emblems for Batch 4B (#41, #48, #54, #58, #60)
// ---------------------------------------------------------------------------

describe('Batch 4B procedural card-face emblems (#41/#48/#54/#58/#60)', () => {
  it('renders distinct, strictly bounded non-empty geometry for all 5 Batch 4B cards with zero slow WebGL paths', () => {
    expect(BATCH4B_CARD_EMBLEM_IDS).toEqual([
      'tide-volatile-ashfall',
      'tide-storm-pylon-surge',
      'survival-thermal-shield-capacitor',
      'chassis-thermal-sink-tower',
      'tide-gravity-barricade-rig',
    ]);

    const signatures = new Set<string>();
    const cx = 120;
    const cy = 80;
    const size = 22;
    const half = size * 0.5;

    for (const cardId of BATCH4B_CARD_EMBLEM_IDS) {
      expect(isBatch4bCardEmblemId(cardId)).toBe(true);

      const gFast = new UnitGraphicsSpy(true);
      const okFast = drawBatch4bCardEmblem(gFast, cardId, cx, cy, size, 0xd9cbb5);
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
      expect(drawBatch4bCardEmblem(gFallback, cardId, cx, cy, size, 0x569bc2)).toBe(true);
      expect(gFallback.ops.length).toBeGreaterThan(0);
      expect(gFallback.nanCount).toBe(0);
    }

    expect(signatures.size).toBe(5);
  });

  it('wires Batch 4B emblems cleanly inside drawUpgradeCardChrome when cardId is provided and guards invalid inputs', () => {
    const gBase = new UnitGraphicsSpy(true);
    drawUpgradeCardChrome(gBase, {
      x: 40, y: 120, w: 320, h: 164, chamfer: 10,
      archetype: 'summon', rarity: 'relic',
      isHovered: false, isFieldTuning: false, hasSynergy: false,
      flashEnabled: true, flashIntensity: 1, visualTimeMs: 0,
    });

    const gWithCard = new UnitGraphicsSpy(true);
    drawUpgradeCardChrome(gWithCard, {
      x: 40, y: 120, w: 320, h: 164, chamfer: 10,
      archetype: 'summon', rarity: 'relic',
      isHovered: false, isFieldTuning: false, hasSynergy: false,
      flashEnabled: true, flashIntensity: 1, visualTimeMs: 0,
      cardId: 'tide-gravity-barricade-rig',
    });
    assertZeroSlowPathsAndFinite(gWithCard, true);
    expect(gWithCard.ops).not.toEqual(gBase.ops);

    const gBad = new UnitGraphicsSpy(true);
    expect(drawBatch4bCardEmblem(gBad, 'unknown-card', 100, 100, 22, 0xffffff)).toBe(false);
    expect(drawBatch4bCardEmblem(gBad, 'tide-volatile-ashfall', Number.NaN, 100, 22, 0xffffff)).toBe(false);
    expect(drawBatch4bCardEmblem(gBad, 'tide-volatile-ashfall', 100, 100, 0, 0xffffff)).toBe(false);
    expect(gBad.ops).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Unit Tests: Monotonic Flash, ReducedMotion 0Hz, Clipping & WCAG Contrast
// ---------------------------------------------------------------------------

describe('Batch 4B procedural battlefield visualizers (unit redlines, RM 0Hz, flash 0->0.01->0.5->1.0, clipping)', () => {
  it('renders all 5 mechanics cleanly under reducedMotion false/true and flashIntensity 0/0.01/0.5/1.0 with zero inversions and zero NaN', () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly bounds: ClipBoundsRect;
      readonly render: (g: UnitGraphicsSpy, flashEnabled: boolean, flashIntensity: number, reducedMotion: boolean, timeSec: number) => void;
    }> = [
      {
        name: '#41 volatile ashfall shell cue',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity, reducedMotion, timeSec) =>
          drawVolatileAshfallShellCue(g, {
            x: 270, y: 400, radiusPx: 15, timeSec, flashEnabled, flashIntensity, reducedMotion, bounds: HIGHWAY_BOUNDS,
          }),
      },
      {
        name: '#41 volatile ashfall blast (remote)',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity) =>
          drawVolatileAshfallBlast(g, {
            x: 270, y: 400, radiusPx: 93.75, hitTurret: false, progress: 0.25, flashEnabled, flashIntensity, seed: 41, bounds: HIGHWAY_BOUNDS,
          }),
      },
      {
        name: '#41 volatile ashfall blast (hitTurret)',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity) =>
          drawVolatileAshfallBlast(g, {
            x: 270, y: 760, radiusPx: 93.75, hitTurret: true, progress: 0.25, flashEnabled, flashIntensity, seed: 41, bounds: HIGHWAY_BOUNDS,
          }),
      },
      {
        name: '#48 storm_pylon arc_chain bolt',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity) =>
          drawArcChainBolt(g, 180, 320, 360, 440, {
            viaPylon: false, stormPylon: true, alpha: 0.9, flashEnabled, flashIntensity, seed: 48, clipBounds: HIGHWAY_BOUNDS,
          }),
      },
      {
        name: '#54 thermal shield capacitor (cancelledOverheat=true)',
        bounds: TURRET_BOUNDS,
        render: (g, flashEnabled, flashIntensity) =>
          drawThermalShieldCapacitorPulse(g, {
            x: TURRET_X, y: TURRET_Y, radiusPx: 30, cancelledOverheat: true, progress: 0.25, flashEnabled, flashIntensity, bounds: TURRET_BOUNDS,
          }),
      },
      {
        name: '#54 thermal shield capacitor (cancelledOverheat=false)',
        bounds: TURRET_BOUNDS,
        render: (g, flashEnabled, flashIntensity) =>
          drawThermalShieldCapacitorPulse(g, {
            x: TURRET_X, y: TURRET_Y, radiusPx: 30, cancelledOverheat: false, progress: 0.25, flashEnabled, flashIntensity, bounds: TURRET_BOUNDS,
          }),
      },
      {
        name: '#58 thermal sink tower + 95u thermal aura',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity, reducedMotion, timeSec) =>
          drawThermalSinkTower(g, {
            x: 270, y: 420, radiusPx: 16, auraRadiusPx: 95 * ROAD_TO_WORLD_SCALE,
            remainingRatio: 0.72, pulseRatio: 0.5, timeSec, flashEnabled, flashIntensity, reducedMotion, bounds: HIGHWAY_BOUNDS,
          }),
      },
      {
        name: '#60 gravity barricade unit + HP/cracks + 150u funnel lines',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity, reducedMotion, timeSec) =>
          drawGravityBarricadeUnit(g, {
            x: 160, y: 480, radiusPx: 18, side: -1, hpRatio: 0.42, funnelRadiusPx: 150 * ROAD_TO_WORLD_SCALE,
            timeSec, flashEnabled, flashIntensity, reducedMotion, bounds: HIGHWAY_BOUNDS,
          }),
      },
      {
        name: '#60 gravity barricade shatter blast',
        bounds: HIGHWAY_BOUNDS,
        render: (g, flashEnabled, flashIntensity) =>
          drawGravityBarricadeBlast(g, {
            x: 160, y: 480, radiusPx: 110 * ROAD_TO_WORLD_SCALE, side: -1, progress: 0.25, flashEnabled, flashIntensity, seed: 60, bounds: HIGHWAY_BOUNDS,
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
          // Pass-0 dark backing 0x0d1015 must appear strictly before all bright Pass-1 foreground ops (translucent ground bed <= 0.26 alpha sits underneath Pass-0)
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

      // reducedMotion=true MUST freeze 0 Hz across timestamps (0s, 0.25s, 0.75s)
      const rmA = new UnitGraphicsSpy(true);
      const rmB = new UnitGraphicsSpy(true);
      c.render(rmA, true, 1.0, true, 0);
      c.render(rmB, true, 1.0, true, 0.75);
      expect(rmA.ops, `${c.name} reducedMotion 0Hz freeze`).toEqual(rmB.ops);
    }

    // Verify storm_pylon bolt uses storm-violet / electric-cyan palette distinct from default conductor bolt
    const gStorm = new UnitGraphicsSpy(true);
    const gDefault = new UnitGraphicsSpy(true);
    drawArcChainBolt(gStorm, 180, 320, 360, 440, { viaPylon: false, stormPylon: true, alpha: 1, flashEnabled: false, flashIntensity: 0, seed: 7 });
    drawArcChainBolt(gDefault, 180, 320, 360, 440, { viaPylon: false, alpha: 1, flashEnabled: false, flashIntensity: 0, seed: 7 });
    expect(gStorm.ops.some((o) => o.color === 0x9368d8)).toBe(true);
    expect(gStorm.ops.some((o) => o.color === 0x3ec8e8)).toBe(true);
    expect(gDefault.ops.some((o) => o.color === 0x9368d8)).toBe(false);

    // Verify drawWorldDeployable dispatches thermal_sink_tower & gravity_barricade cleanly
    const gDep = new UnitGraphicsSpy(true);
    drawWorldDeployable(
      gDep,
      { kind: 'thermal_sink_tower', x: 220, y: 400, radius: 16, side: 0, remainingTicks: 300, maxTicks: 720, relayCooldownTicks: 0, actionCooldownTicks: 5 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0, reducedMotion: true },
    );
    drawWorldDeployable(
      gDep,
      { kind: 'gravity_barricade', x: 160, y: 480, radius: 18, side: -1, remainingTicks: 999, maxTicks: 999, relayCooldownTicks: 0, hp: 40, maxHp: 95 },
      { flashEnabled: false, flashIntensity: 0, visualTimeMs: 0, reducedMotion: true },
    );
    assertZeroSlowPathsAndFinite(gDep, true);
    expect(gDep.ops.length).toBeGreaterThan(20);
  });

  it('clips edge-placed deployables & blasts strictly inside highway bounds and handles NaN/degenerate inputs safely', () => {
    const edgeSpy = new UnitGraphicsSpy(true);
    drawThermalSinkTower(edgeSpy, {
      x: ROAD_LEFT + 2, y: TOP_ENGAGE_Y + 2, radiusPx: 16, auraRadiusPx: 95 * ROAD_TO_WORLD_SCALE,
      remainingRatio: 0.5, timeSec: 0.25, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_BOUNDS,
    });
    drawGravityBarricadeUnit(edgeSpy, {
      x: ROAD_RIGHT - 2, y: DEFENSE_LINE_Y - 2, radiusPx: 18, side: 1, hpRatio: 0.15,
      funnelRadiusPx: 150 * ROAD_TO_WORLD_SCALE, timeSec: 0.25, flashEnabled: true, flashIntensity: 1, bounds: HIGHWAY_BOUNDS,
    });
    assertZeroSlowPathsAndFinite(edgeSpy, true);
    assertVerticesWithinBounds(edgeSpy, HIGHWAY_BOUNDS);

    // WCAG contrast of Pass-1 Flash-OFF accent colors over Pass-0 0x0d1015 >= 3.05:1
    for (const hex of [0xd84654, 0x9368d8, 0x3ec8e8, 0x46c2a2, 0xd99e42, 0xd86e34, 0x6b84d6, 0x4eb8d8, 0x7c86ea]) {
      expect(computeContrastRatio(hex, 0x0d1015)).toBeGreaterThanOrEqual(3.05);
    }

    const badSpy = new UnitGraphicsSpy(true);
    drawVolatileAshfallShellCue(badSpy, { x: Number.NaN, y: 400, radiusPx: 14, flashEnabled: false, flashIntensity: 0 });
    drawVolatileAshfallBlast(badSpy, { x: 270, y: 400, radiusPx: 0, hitTurret: false, progress: 0.5, flashEnabled: false, flashIntensity: 0 });
    drawThermalShieldCapacitorPulse(badSpy, { x: 270, y: 860, radiusPx: 30, cancelledOverheat: true, progress: 1, flashEnabled: false, flashIntensity: 0 });
    drawThermalSinkTower(badSpy, { x: 270, y: 400, radiusPx: 16, auraRadiusPx: -5, remainingRatio: 1, flashEnabled: false, flashIntensity: 0 });
    drawGravityBarricadeUnit(badSpy, { x: 160, y: 480, radiusPx: 0, side: -1, hpRatio: 1, funnelRadiusPx: 100, flashEnabled: false, flashIntensity: 0 });
    drawGravityBarricadeBlast(badSpy, { x: 160, y: 480, radiusPx: 80, side: -1, progress: Number.NaN, flashEnabled: false, flashIntensity: 0 });
    expect(badSpy.ops).toHaveLength(0);
    expect(badSpy.nanCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 3. AshtideScene Integration Tests for All 5 Batch 4B Visuals & Events
// ---------------------------------------------------------------------------

describe('Batch 4B AshtideScene battlefield & card-face visual integration', () => {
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

  it('wires #41 volatile ashfall shell cue & blast (hitTurret false/true), #48 storm_pylon arc, #54 thermal shield pulse, #58 thermal sink tower & #60 gravity barricade', () => {
    const scene = mountScene('?cards=expansion&turret=ridgebreaker');
    const s = asInternals(scene);
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.deployables = [];
    s.sim.burnZones = [];
    s.sim.cinderlets = [];
    s.sim.tideState.totalToSpawn = 999;
    s.sim.tideState.pendingSpawns = [{ spawnAtTick: 999_999, spec: { ...DEFAULT_ASHER_SPEC, maxHp: 100, speed: 0 }, laneX: TURRET_X }];
    s.sim.phase = 'combat';
    s.sim.tick = 300;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.sim.turret.fireCooldown = 999;
    s.resetExpansionFxPools();

    // #41 Crimson glowing shell cue on isVolatileAshfall === true (both Flash-OFF steady & Flash-ON)
    s.sim.ashers = [
      makeTestAsher({ id: 4101, x: TURRET_X, y: 360, isVolatileAshfall: true }),
      makeTestAsher({ id: 4102, x: TURRET_X + 60, y: 360, isVolatileAshfall: false }),
    ];
    s.accessibility.flashEnabled = false;
    s.accessibility.flashIntensity = 0;
    s.worldGfx.resetStats();
    s.renderWorld(1);
    expectSceneZeroSlowPaths(s.worldGfx);
    const volatileTris = s.worldGfx.triangles.filter((t) => t.color === 0xd84654 || t.color === 0xe86850);
    expect(volatileTris.length).toBeGreaterThan(10);
    assertSceneTrisWithinBounds(
      volatileTris,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );

    // #41 volatile_ashfall_blast (hitTurret: false & true) + #48 arc_chain (storm_pylon) + #54 thermal_shield_capacitor + #60 gravity_barricade_blast
    s.consumeSimEvents([
      { type: 'volatile_ashfall_blast', tick: 301, targetId: 4101, x: 240, y: 340, radiusPx: 93.75, damage: 140, hitCount: 3, hitTurret: false },
      { type: 'arc_chain', tick: 302, fromX: 200, fromY: 320, toX: 340, toY: 420, damage: 72, viaPylon: false, arcSource: 'storm_pylon', shredRatio: 0.55 },
      { type: 'thermal_shield_capacitor', tick: 303, barrierConsumed: 40, cancelledOverheat: true, lockCutSec: 0, resultingHeat: 55 },
      { type: 'gravity_barricade_blast', tick: 304, deployableId: 6001, side: -1, x: 160, y: 480, radiusPx: 82.5, damage: 85, hitCount: 2 },
    ]);
    expect(s.volatileAshfallFxPool[0]!.active).toBe(true);
    expect(s.volatileAshfallFxPool[0]!.hitTurret).toBe(false);
    expect(s.arcChainFxPool[0]!.active && s.arcChainFxPool[0]!.stormPylon).toBe(true);
    expect(s.thermalShieldPulseMs).toBeGreaterThan(0);
    expect(s.thermalShieldPulseCancelled).toBe(true);
    expect(s.gravityBarricadeBlastFxPool[0]!.active).toBe(true);

    // #58 thermal_sink_tower & #60 gravity_barricade deployables in renderWorld
    s.sim.deployables = [
      {
        id: 5801, kind: 'thermal_sink_tower', x: ROAD_LEFT + 34, y: 240, radius: 16,
        permanent: false, remainingTicks: 600, maxTicks: 720, actionCooldownTicks: 5, relayCooldownTicks: 0,
        hp: 0, maxHp: 0, createdAtTick: 290, side: 0,
      },
      {
        id: 6002, kind: 'gravity_barricade', x: 160, y: 480, radius: 18,
        permanent: false, remainingTicks: 999_999, maxTicks: 999_999, actionCooldownTicks: 0, relayCooldownTicks: 0,
        hp: 38, maxHp: 95, createdAtTick: 290, side: -1,
      },
    ];

    // Sweep reducedMotion false/true and flashIntensity 0/0.01/0.5/1.0
    for (const rm of [false, true]) {
      s.prefersReducedMotion = rm;
      const worldLums: number[] = [];
      for (const lvl of FLASH_SWEEP) {
        s.accessibility.flashEnabled = lvl.flashEnabled;
        s.accessibility.flashIntensity = lvl.flashIntensity;
        s.visualTimeMs = 250 / 1.35;
        s.worldGfx.resetStats();
        s.fxGfx.resetStats();
        s.renderWorld(1);
        expectSceneZeroSlowPaths(s.worldGfx);
        expectSceneZeroSlowPaths(s.fxGfx);

        if (lvl.flashIntensity === 0) {
          // Verify #58 95u thermal aura & #60 barricade + cracks + 150u funnel field clipped inside highway
          const sinkTris = s.worldGfx.triangles.filter((t) => t.color === 0xd86e34 || t.color === 0xe2823a);
          expect(sinkTris.length).toBeGreaterThan(10);
          assertSceneTrisWithinBounds(sinkTris, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y);

          const barTris = s.worldGfx.triangles.filter((t) => t.color === 0x6b84d6 || t.color === 0x4eb8d8 || t.color === 0xf09248);
          expect(barTris.length).toBeGreaterThan(10);
          assertSceneTrisWithinBounds(barTris, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y);

          // Verify #48 storm_pylon & #54 thermal_shield_capacitor render on fxGfx
          expect(s.fxGfx.triangles.some((t) => t.color === 0x9368d8 || t.color === 0x3ec8e8)).toBe(true);
          expect(s.fxGfx.triangles.some((t) => t.color === 0x46c2a2 || t.color === 0x5ec6f2)).toBe(true);
        } else {
          expect(s.worldGfx.triangles.length).toBeGreaterThan(100);
          expect(s.fxGfx.triangles.length).toBeGreaterThan(20);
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

    // Verify reducedMotion freezes timeSec at 0 on deployables & volatile shell
    s.prefersReducedMotion = true;
    s.renderWorld(1);
    expect(s.thermalSinkOptScratch.timeSec).toBe(0);
    expect(s.gravityBarricadeOptScratch.timeSec).toBe(0);
    expect(s.volatileAshfallShellOptScratch.timeSec).toBe(0);
    s.prefersReducedMotion = false;

    // Verify #41 hitTurret=true & #54 cancelledOverheat=false branches render cleanly
    s.resetExpansionFxPools();
    s.consumeSimEvents([
      { type: 'volatile_ashfall_blast', tick: 310, targetId: 4103, x: 270, y: 760, radiusPx: 93.75, damage: 22, hitCount: 0, hitTurret: true },
      { type: 'thermal_shield_capacitor', tick: 311, barrierConsumed: 20, cancelledOverheat: false, lockCutSec: 0.7, resultingHeat: 85 },
    ]);
    expect(s.volatileAshfallFxPool[0]!.hitTurret).toBe(true);
    expect(s.thermalShieldPulseCancelled).toBe(false);
    s.accessibility.flashEnabled = true;
    s.accessibility.flashIntensity = 1;
    s.fxGfx.resetStats();
    s.renderWorld(1);
    expectSceneZeroSlowPaths(s.fxGfx);
    expect(s.fxGfx.triangles.some((t) => t.color === 0xe03e4e || t.color === 0xff848e)).toBe(true);
    expect(s.fxGfx.triangles.some((t) => t.color === 0xd99e42 || t.color === 0xffe28a)).toBe(true);

    // Verify upgrade card overlay uses Batch 4B card-face emblems without slow paths or NaN
    const batch4bCards = [
      BATCH4B1_CARD_BY_ID['tide-volatile-ashfall']!,
      BATCH4B1_CARD_BY_ID['tide-storm-pylon-surge']!,
      BATCH4B1_CARD_BY_ID['survival-thermal-shield-capacitor']!,
      BATCH4B2_CARD_BY_ID['chassis-thermal-sink-tower']!,
    ];
    s.sim.phase = 'upgrade';
    s.sim.activeDraftKind = 'rule_card';
    s.sim.upgradeChoices = batch4bCards.map((c): UpgradeChoiceView => ({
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

  it('[a21ba25e #7 P1] drawThermalSinkTower does not leak 0.46/0.42 fillStyle alpha onto Pass-0 0.78..0.90 backings or 0.60..0.86 cardinal aura ticks', () => {
    const spy = new UnitGraphicsSpy(true);
    drawThermalSinkTower(spy, {
      x: 270,
      y: 420,
      radiusPx: 16,
      auraRadiusPx: 71.25,
      remainingRatio: 0.75,
      timeSec: 0,
      reducedMotion: true,
      flashEnabled: false,
      flashIntensity: 0,
      bounds: { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: DEFENSE_LINE_Y },
    });
    const backOps = spy.ops.filter((op) => op.color === 0x0d1015);
    expect(backOps.some((op) => op.alpha >= 0.89)).toBe(true); // octagonal base Pass-0 backing must be 0.90, not leaked 0.46!
    expect(backOps.some((op) => op.alpha >= 0.77 && op.alpha < 0.86)).toBe(true); // life ring / fins backing must be 0.78..0.84!
    const auraColorOps = spy.ops.filter((op) => op.color === 0xd86e34);
    expect(auraColorOps.some((op) => op.alpha >= 0.59)).toBe(true); // 4 cardinal aura ticks must be 0.60, not leaked 0.42!
  });
});
