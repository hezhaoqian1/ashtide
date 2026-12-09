import type Phaser from 'phaser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  FeedbackPipeline,
  PALETTE,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  fillClippedTriangle,
  renderBattleCanvas,
  writeExpansionAshlingHullVerts,
  type AccessibilitySettings,
  type AshlingVisualSnapshot,
  type BulwarkAuraTone,
  type GraphicsLike,
  type RenderWorldSnapshot,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & SC 2.3.1 Luminance / Contrast Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function parseCssHex(hex: string): RgbTuple {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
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

function directDeltaLumFloat(fgHex: number, alpha: number, bgHex: number): number {
  const bg = unpackHex(bgHex);
  const blended = blendFloat(unpackHex(fgHex), alpha, bg);
  return Math.abs(rgbLum(blended) - rgbLum(bg));
}

function directDeltaLum8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const bg = unpackHex(bgHex);
  const blended = blend8Bit(unpackHex(fgHex), alpha, bg);
  return Math.abs(rgbLum(blended) - rgbLum(bg));
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const DARK_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#333845', hex: 0x333845 },
] as const;

const STROBE_SURFACES = [
  { label: '#25282f', hex: 0x25282f },
  { label: '#333845', hex: 0x333845 },
  { label: '#685434', hex: 0x685434 },
] as const;

const AURA_FLASH_TIERS = [
  { label: 'OFF(0%)', flashEnabled: false, flashIntensity: 0 },
  { label: 'ON(50%)', flashEnabled: true, flashIntensity: 0.5 },
  { label: 'ON(100%)', flashEnabled: true, flashIntensity: 1.0 },
] as const;

const AURA_LAYERS = [0, 1, 2] as const;

function buildAuraTones(): readonly BulwarkAuraTone[] {
  const periodMs = 1000 / BULWARK_AURA_PULSE_HZ;
  const out: BulwarkAuraTone[] = [];
  for (const ms of [periodMs * 0.75, periodMs * 0.25]) {
    for (const tier of AURA_FLASH_TIERS) {
      out.push(
        fillBulwarkAuraVisualTone(
          createBulwarkAuraToneScratch(),
          tier.flashEnabled,
          tier.flashIntensity,
          ms,
        ),
      );
    }
  }
  return out;
}

function computeCssStrokeMinCrOverAura(
  fgCssHex: string,
  fgAlpha: number,
  bkCssHex: string | null,
  bkAlpha: number,
  auraTones: readonly BulwarkAuraTone[],
): { readonly minFloat: number; readonly min8Bit: number } {
  const fgRgb = parseCssHex(fgCssHex);
  const bkRgb = bkCssHex !== null ? parseCssHex(bkCssHex) : null;
  let minFloat = Number.POSITIVE_INFINITY;
  let min8Bit = Number.POSITIVE_INFINITY;
  for (const surf of DARK_SURFACES) {
    for (const aura of auraTones) {
      const auraRgb = unpackHex(aura.fillColor);
      for (const layers of AURA_LAYERS) {
        let bgF = unpackHex(surf.hex);
        let bg8 = unpackHex(surf.hex);
        for (let l = 0; l < layers; l += 1) {
          bgF = blendFloat(auraRgb, aura.fillAlpha, bgF);
          bg8 = blend8Bit(auraRgb, aura.fillAlpha, bg8);
        }
        const effF = bkRgb !== null ? blendFloat(bkRgb, bkAlpha, bgF) : bgF;
        const eff8 = bkRgb !== null ? blend8Bit(bkRgb, bkAlpha, bg8) : bg8;
        const outF = blendFloat(fgRgb, fgAlpha, effF);
        const out8 = blend8Bit(fgRgb, fgAlpha, eff8);
        const crF = contrastRatio(rgbLum(outF), rgbLum(effF));
        const cr8 = contrastRatio(rgbLum(out8), rgbLum(eff8));
        if (crF < minFloat) minFloat = crF;
        if (cr8 < min8Bit) min8Bit = cr8;
      }
    }
  }
  return { minFloat, min8Bit };
}

// ---------------------------------------------------------------------------
// Recording WebGL & Canvas2D Graphics Spy + Headless Phaser Harness
// ---------------------------------------------------------------------------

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

interface RecordedPathOp {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly width: number;
  readonly points: ReadonlyArray<readonly [number, number]>;
}

interface RecordedRectOp {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

class AuditGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public nanCount = 0;
  public triangles: RecordedTri[] = [];
  public rects: RecordedRectOp[] = [];
  public fills: RecordedPathOp[] = [];
  public strokes: RecordedPathOp[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  private curPoints: Array<readonly [number, number]> = [];

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nanCount += 1;
      }
    }
  }

  public clear(): this {
    this.opSeq = 0;
    this.nanCount = 0;
    this.triangles.length = 0;
    this.rects.length = 0;
    this.fills.length = 0;
    this.strokes.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.curPoints = [];
    return this;
  }

  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.checkFinite(width, color, alpha);
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.rects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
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
    this.curPoints = [];
    return this;
  }
  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPoints.push([x, y]);
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPoints.push([x, y]);
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    this.fillPathCalls += 1;
    this.fills.push({
      order: this.opSeq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      width: 0,
      points: this.curPoints.slice(),
    });
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    this.strokes.push({
      order: this.opSeq++,
      color: this.lineColor,
      alpha: this.lineAlpha,
      width: this.lineWidth,
      points: this.curPoints.slice(),
    });
    return this;
  }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

function createCanvas2DAuditGraphics(): AuditGraphics {
  const g = new AuditGraphics();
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
    public width = 60;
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
    public setColor(): this { return this; }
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
    public setRotation(): this { return this; }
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
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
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
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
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
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import {
  AshtideScene,
  drawPolyArcFast,
  drawPrecomputedRingFast,
  fillPolyDisk,
  strokePolyArc,
} from '../src/game/AshtideScene.ts';

interface AuditSceneAccess {
  sim: SimState;
  visualTimeMs: number;
  worldGfx: AuditGraphics;
  fxGfx: AuditGraphics;
  hudGfx: AuditGraphics;
  accessibility: AccessibilitySettings;
  hordeSpecialFx: {
    isActive(): boolean;
    hasActiveBrightCooldown(): boolean;
    triggerSplitterRupture(x: number, y: number, radius: number, accessibility?: AccessibilitySettings, splitCount?: number): void;
    triggerVolatileDetonation(x: number, y: number, radius: number, accessibility?: AccessibilitySettings, heatAdded?: number): void;
    triggerSpitterAttack(
      sourceX: number,
      sourceY: number,
      targetX: number,
      targetY: number,
      accessibility?: AccessibilitySettings,
      variant?: 'acid' | 'heat',
    ): void;
    getActiveSpitsView(): readonly {
      readonly sourceX: number;
      readonly sourceY: number;
      readonly targetX: number;
      readonly targetY: number;
      readonly variant: 'acid' | 'heat';
      readonly muzzleAlpha: number;
      readonly trailAlpha: number;
      readonly impactAlpha: number;
      readonly coreColor: number;
      readonly bright: boolean;
    }[];
    getActiveSplitsView(): readonly { readonly bright: boolean }[];
    getActiveVolatileDetonationsView(): readonly { readonly bright: boolean }[];
    update(dtMs: number, accessibility?: AccessibilitySettings): void;
    syncAccessibility(accessibility?: AccessibilitySettings): void;
    reset(): void;
  };
  chainSweeps: Array<{
    active: boolean;
    tier: 'sweep' | 'collapse';
    x: number;
    y: number;
    spanRadius: number;
    ringAlpha: number;
    pointCount: number;
    xs: Float64Array;
    ys: Float64Array;
    elapsedMs: number;
    lifeMs: number;
    bright?: boolean;
  }>;
  overkillRingFxPool: Array<{ active: boolean; bright: boolean; remainingMs: number; lifeMs: number }>;
  emberBurstFxPool: Array<{ active: boolean; bright: boolean; remainingMs: number; lifeMs: number }>;
  fuelAirFxPool: Array<{ active: boolean; bright: boolean; remainingMs: number; lifeMs: number }>;
  events: { emit(event: string): void };
  consumeSimEvents(events: readonly SimEvent[]): void;
  renderWorld(alpha: number): void;
  drawHordeSpecialFx(fx: Phaser.GameObjects.Graphics, flashVisible: boolean): void;
  drawAsher(
    g: GraphicsLike,
    asher: Asher,
    renderX: number,
    renderY: number,
    activeCount: number,
    lodTier: 'elite' | 'standard' | 'swarm_lod',
    skipGroundAura?: boolean,
  ): void;
}

function createHarness(): {
  readonly scene: AshtideScene;
  readonly s: AuditSceneAccess;
  readonly worldGfx: AuditGraphics;
  readonly fxGfx: AuditGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as AuditSceneAccess;
  const worldGfx = new AuditGraphics();
  const fxGfx = new AuditGraphics();
  const hudGfx = new AuditGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  return { scene, s, worldGfx, fxGfx };
}

function makeBossAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 7001,
    kind: 'tidebringer-ironspine',
    name: '铁脊潮主',
    archetype: 'warden',
    x: 270,
    y: 360,
    radius: 32,
    speed: 22,
    hp: 1000,
    maxHp: 1000,
    shield: 0,
    maxShield: 0,
    armor: 6,
    contactDamage: 20,
    reward: 100,
    isBoss: true,
    formIndex: 1,
    entranceComplete: true,
    hitFlashTicks: 0,
    slowTicks: 0,
    slowFactor: 1,
    attackCooldownTicks: 0,
    enraged: false,
    ...overrides,
  } as Asher;
}

function assertCanvas2DClipped(g: AuditGraphics, label: string, minY = TOP_ENGAGE_Y): void {
  const eps = 1e-4;
  expect(g.nanCount, `${label}: zero NaN emissions`).toBe(0);
  for (const fill of g.fills) {
    for (const [px, py] of fill.points) {
      expect(px, `${label}: fill x=${px} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
      expect(px, `${label}: fill x=${px} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + eps);
      expect(py, `${label}: fill y=${py} >= minY`).toBeGreaterThanOrEqual(minY - eps);
      expect(py, `${label}: fill y=${py} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
    }
  }
  for (const stroke of g.strokes) {
    const pad = stroke.width * 0.5;
    for (const [px, py] of stroke.points) {
      expect(px - pad, `${label}: stroke x-pad=${px - pad} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
      expect(px + pad, `${label}: stroke x+pad=${px + pad} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + eps);
      expect(py - pad, `${label}: stroke y-pad=${py - pad} >= minY`).toBeGreaterThanOrEqual(minY - eps);
      expect(py + pad, `${label}: stroke y+pad=${py + pad} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
    }
  }
  for (const rc of g.rects) {
    expect(rc.x, `${label}: rect x >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - eps);
    expect(rc.x + rc.w, `${label}: rect right <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + eps);
    expect(rc.y, `${label}: rect y >= minY`).toBeGreaterThanOrEqual(minY - eps);
    expect(rc.y + rc.h, `${label}: rect bottom <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + eps);
  }
}

// ---------------------------------------------------------------------------
// Canvas2D Spy for renderBattleCanvas (P1-3)
// ---------------------------------------------------------------------------

interface RecordedCanvasStroke {
  readonly order: number;
  readonly color: string;
  readonly alpha: number;
  readonly lineWidth: number;
  readonly points: readonly (readonly [number, number])[];
}

function createCanvas2DRenderSpy(): {
  readonly ctx: CanvasRenderingContext2D;
  readonly strokes: RecordedCanvasStroke[];
} {
  const strokes: RecordedCanvasStroke[] = [];
  let seq = 0;
  let state = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
  };
  const stack: Array<typeof state> = [];
  let curPts: Array<readonly [number, number]> = [];

  const stub = {
    get fillStyle() { return state.fillStyle; },
    set fillStyle(v: string) { state.fillStyle = v; },
    get strokeStyle() { return state.strokeStyle; },
    set strokeStyle(v: string) { state.strokeStyle = v; },
    get globalAlpha() { return state.globalAlpha; },
    set globalAlpha(v: number) { state.globalAlpha = v; },
    get lineWidth() { return state.lineWidth; },
    set lineWidth(v: number) { state.lineWidth = v; },
    get lineCap() { return state.lineCap; },
    set lineCap(v: string) { state.lineCap = v; },
    get lineJoin() { return state.lineJoin; },
    set lineJoin(v: string) { state.lineJoin = v; },
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() { stack.push({ ...state }); },
    restore() {
      const prev = stack.pop();
      if (prev) state = prev;
    },
    translate() {},
    rotate() {},
    scale() {},
    setLineDash() {},
    beginPath() { curPts = []; },
    closePath() {},
    moveTo(x: number, y: number) { curPts.push([x, y]); },
    lineTo(x: number, y: number) { curPts.push([x, y]); },
    quadraticCurveTo(_cpx: number, _cpy: number, x: number, y: number) { curPts.push([x, y]); },
    arc() {},
    ellipse() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    strokeText() {},
    fill() {},
    stroke() {
      strokes.push({
        order: seq++,
        color: state.strokeStyle,
        alpha: state.globalAlpha,
        lineWidth: state.lineWidth,
        points: curPts.slice(),
      });
    },
  };
  return { ctx: stub as unknown as CanvasRenderingContext2D, strokes };
}

describe('Art Quality Audit Fixes (P0-1, P0-2, P1-1, P1-2, P1-3, P1-4)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '?tide=1&seed=5101' },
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
  });

  // -------------------------------------------------------------------------
  // P0-1: hordeSpecialFx bright cooldown drains while idle after burst expires
  // -------------------------------------------------------------------------
  it('[P0-1] drains HORDE_BRIGHT_COOLDOWN_MS while idle after splitter (280ms) and volatile (320ms) visuals expire so the 2nd isolated burst stays bright=true', () => {
    const { scene, s } = createHarness();
    let nowMs = 1000;

    // 1. Splitter rupture (280ms life < 340ms bright cooldown)
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerSplitterRupture(270, 320, 18, s.accessibility, 3);
    expect(s.hordeSpecialFx.getActiveSplitsView()[0]?.bright).toBe(true);

    // Advance 18 x 16ms = 288ms: visual expires (isActive=false), cooldown remains (~52ms > 0)
    for (let i = 0; i < 18; i += 1) {
      nowMs += 16;
      scene.update(nowMs, 16);
    }
    expect(s.hordeSpecialFx.isActive()).toBe(false);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(true);

    // Advance idle frames for > 1s (64 x 16ms = 1024ms)
    for (let i = 0; i < 64; i += 1) {
      nowMs += 16;
      scene.update(nowMs, 16);
    }
    expect(s.hordeSpecialFx.hasActiveBrightCooldown(), 'splitter bright cooldown must drain when idle').toBe(false);

    // 2nd isolated splitter rupture MUST get bright=true
    s.hordeSpecialFx.triggerSplitterRupture(270, 340, 18, s.accessibility, 3);
    expect(s.hordeSpecialFx.getActiveSplitsView()[0]?.bright, '2nd isolated splitter must be bright').toBe(true);

    // 2. Volatile detonation (320ms life < 340ms bright cooldown)
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerVolatileDetonation(250, 360, 18, s.accessibility, 12);
    expect(s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]?.bright).toBe(true);

    // Advance 20 x 16ms = 320ms: visual expires, 20ms cooldown remains
    for (let i = 0; i < 20; i += 1) {
      nowMs += 16;
      scene.update(nowMs, 16);
    }
    expect(s.hordeSpecialFx.isActive()).toBe(false);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(true);

    // Advance idle frames for > 1s
    for (let i = 0; i < 64; i += 1) {
      nowMs += 16;
      scene.update(nowMs, 16);
    }
    expect(s.hordeSpecialFx.hasActiveBrightCooldown(), 'volatile bright cooldown must drain when idle').toBe(false);

    // 2nd isolated volatile detonation MUST get bright=true
    s.hordeSpecialFx.triggerVolatileDetonation(250, 380, 18, s.accessibility, 12);
    expect(s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]?.bright, '2nd isolated volatile must be bright').toBe(true);

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // P0-2: #35 / #36 / #37 throttled repeats set alphaScale = 0.28 (ΔL < 0.09)
  // -------------------------------------------------------------------------
  it('[P0-2] applies alphaScale=0.28 to throttled (!bright) #35 overkill, #36 ember, and #37 fuel-air bursts so ΔL < 0.09 over #25282f, #333845, and #685434', () => {
    const { scene, s, fxGfx } = createHarness();
    let nowMs = 100;

    const testCases: ReadonlyArray<{
      readonly label: string;
      readonly event: SimEvent;
      readonly getPool: () => Array<{ active: boolean; bright: boolean }>;
      readonly expectedSteadyColor: number;
    }> = [
      {
        label: '#35 overkill_blast',
        event: { type: 'overkill_blast', tick: 10, x: 260, y: 360, radiusPx: 54, damage: 30, hitCount: 2, angle: -Math.PI * 0.5 },
        getPool: () => s.overkillRingFxPool,
        expectedSteadyColor: 0xf88c92,
      },
      {
        label: '#36 ember_detonate',
        event: { type: 'ember_detonate', tick: 10, x: 280, y: 340, radiusPx: 58, charges: 3, damage: 32, hitCount: 2 },
        getPool: () => s.emberBurstFxPool,
        expectedSteadyColor: 0xf88c92,
      },
      {
        label: '#37 fuel_air_blast',
        event: { type: 'fuel_air_blast', tick: 10, x: 270, y: 310, radiusPx: 76, damage: 60 },
        getPool: () => s.fuelAirFxPool,
        expectedSteadyColor: 0xf69248,
      },
    ];

    const triKey = (t: RecordedTri): string =>
      `${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.x2.toFixed(2)},${t.y2.toFixed(2)},${t.color},${t.alpha.toFixed(4)}`;
    const extractAddedTris = (base: readonly RecordedTri[], cur: readonly RecordedTri[]): RecordedTri[] => {
      const counts = new Map<string, number>();
      for (const t of base) {
        const k = triKey(t);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      const added: RecordedTri[] = [];
      for (const t of cur) {
        const k = triKey(t);
        const rem = counts.get(k) ?? 0;
        if (rem > 0) {
          counts.set(k, rem - 1);
        } else {
          added.push(t);
        }
      }
      return added;
    };

    for (const tc of testCases) {
      // Clear all 3 pools before isolating this pool
      s.sim.ashers = [];
      s.sim.projectiles = [];
      for (const e of s.overkillRingFxPool) e.active = false;
      for (const e of s.emberBurstFxPool) e.active = false;
      for (const e of s.fuelAirFxPool) e.active = false;

      // Baseline empty fxGfx
      fxGfx.clear();
      s.renderWorld(1);
      const baseTris1 = fxGfx.triangles.slice();

      // Burst 1 -> bright = true (alphaScale = 1.0)
      s.consumeSimEvents([tc.event]);
      expect(tc.getPool().find((e) => e.active)?.bright, `${tc.label} burst 1 bright`).toBe(true);
      fxGfx.clear();
      s.renderWorld(1);
      const brightTris = extractAddedTris(baseTris1, fxGfx.triangles);
      expect(brightTris.length, `${tc.label} bright emits triangles`).toBeGreaterThan(0);
      const maxBrightAlpha = Math.max(...brightTris.map((t) => t.alpha));
      expect(maxBrightAlpha, `${tc.label} bright renders at unattenuated alphaScale=1`).toBeGreaterThan(0.85);

      // Advance 120ms (< 340ms cooldown), clear sim entities & burst 1, trigger throttled burst 2
      for (let i = 0; i < 6; i += 1) {
        nowMs += 20;
        scene.update(nowMs, 20);
      }
      s.sim.ashers = [];
      s.sim.projectiles = [];
      for (const e of s.overkillRingFxPool) e.active = false;
      for (const e of s.emberBurstFxPool) e.active = false;
      for (const e of s.fuelAirFxPool) e.active = false;
      fxGfx.clear();
      s.renderWorld(1);
      const baseTris2 = fxGfx.triangles.slice();

      s.consumeSimEvents([tc.event]);
      const throttledEntry = tc.getPool().find((e) => e.active);
      expect(throttledEntry?.bright, `${tc.label} burst 2 throttled bright=false`).toBe(false);

      fxGfx.clear();
      s.renderWorld(1);
      const throttledTris = extractAddedTris(baseTris2, fxGfx.triangles);
      expect(throttledTris.length, `${tc.label} throttled emits triangles`).toBeGreaterThan(0);
      expect(
        throttledTris.some((t) => t.color === tc.expectedSteadyColor),
        `${tc.label} throttled uses steady Flash-OFF color`,
      ).toBe(true);

      for (const tri of throttledTris) {
        for (const surf of STROBE_SURFACES) {
          const dlF = directDeltaLumFloat(tri.color, tri.alpha, surf.hex);
          const dl8 = directDeltaLum8Bit(tri.color, tri.alpha, surf.hex);
          expect(
            dlF,
            `${tc.label} throttled color=0x${tri.color.toString(16)} @ alpha=${tri.alpha.toFixed(4)} float ΔL=${dlF.toFixed(4)} over ${surf.label} must be < 0.09`,
          ).toBeLessThan(0.09);
          expect(
            dl8,
            `${tc.label} throttled color=0x${tri.color.toString(16)} @ alpha=${tri.alpha.toFixed(4)} 8-bit ΔL=${dl8.toFixed(4)} over ${surf.label} must be < 0.09`,
          ).toBeLessThan(0.09);
        }
      }
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // P1-1: Throttled scorch-hexer heat bolts skip boostHeatBoltAlpha & never darken diamond
  // -------------------------------------------------------------------------
  it('[P1-1] skips boostHeatBoltAlpha and never darkens the impact diamond on throttled (!bright) scorch-hexer heat bolts', () => {
    const { s, fxGfx } = createHarness();

    // Emit bolt 1 (bright=true) at far-left so its geometry doesn't overlap bolt 2
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerSpitterAttack(110, 180, 110, 260, s.accessibility, 'heat');
    // Immediately emit bolt 2 (throttled bright=false) at right side
    s.hordeSpecialFx.triggerSpitterAttack(390, 420, 390, 560, s.accessibility, 'heat');

    const spits0 = s.hordeSpecialFx.getActiveSpitsView();
    const brightBolt = spits0.find((b) => b.bright);
    const throttledBolt = spits0.find((b) => !b.bright);
    expect(brightBolt).toBeDefined();
    expect(throttledBolt).toBeDefined();

    // 1. Check muzzle & trail at t=0 (throttled bolt around x=390)
    fxGfx.clear();
    s.drawHordeSpecialFx(fxGfx as unknown as Phaser.GameObjects.Graphics, true);
    const throttledMuzzleTrailTris = fxGfx.triangles.filter((t) => {
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      return cx > 340 && t.color !== 0x0d1015;
    });
    expect(throttledMuzzleTrailTris.length).toBeGreaterThan(0);
    for (const tri of throttledMuzzleTrailTris) {
      expect(
        tri.alpha,
        `throttled heat bolt muzzle/trail alpha=${tri.alpha.toFixed(4)} must NOT be boosted above 0.25`,
      ).toBeLessThanOrEqual(0.25);
    }

    // 2. Advance to impact start (~180ms -> bolt.impactAlpha peaks at 0.24 for throttled bolt)
    s.hordeSpecialFx.update(180, s.accessibility);

    // Measure throttled impact diamond at Flash-OFF (0%) vs Flash-ON (100%) at the exact same elapsedMs
    const measureDiamond = (flashEnabled: boolean, flashIntensity: number) => {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      s.hordeSpecialFx.syncAccessibility(s.accessibility);
      fxGfx.clear();
      s.drawHordeSpecialFx(fxGfx as unknown as Phaser.GameObjects.Graphics, flashEnabled && flashIntensity > 0);
      // Diamond segments are around target (390, 560) with color 0xeab34c or 0xd99226 or 0xfef08a
      const diamondTris = fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return (
          Math.abs(cx - 390) < 30 &&
          Math.abs(cy - 560) < 30 &&
          t.color !== 0x0d1015 &&
          t.color !== 0xe8aa48 &&
          t.color !== 0xfdba74
        );
      });
      return diamondTris;
    };

    const offDiamond = measureDiamond(false, 0);
    const onDiamond = measureDiamond(true, 1.0);
    expect(offDiamond.length, 'throttled heat bolt impact diamond rendered at Flash-OFF').toBeGreaterThan(0);
    expect(onDiamond.length, 'throttled heat bolt impact diamond rendered at Flash-ON 100%').toBeGreaterThan(0);

    // Must NOT darken to 0xd99226 at Flash-ON 100%
    expect(onDiamond[0]!.color, 'throttled heat bolt diamond at Flash-ON 100% must stay 0xeab34c, not darkened 0xd99226').toBe(0xeab34c);
    expect(offDiamond[0]!.color).toBe(0xeab34c);

    // Luminance at Flash-ON 100% must be >= Flash-OFF 0%
    const offLum = rgbLum(blendFloat(unpackHex(offDiamond[0]!.color), offDiamond[0]!.alpha, unpackHex(0x685434)));
    const onLum = rgbLum(blendFloat(unpackHex(onDiamond[0]!.color), onDiamond[0]!.alpha, unpackHex(0x685434)));
    expect(onLum).toBeGreaterThanOrEqual(offLum - 1e-9);

    // Impact diamond alpha must NOT be boosted, and ΔL < 0.09 across #25282f, #333845, #685434
    for (const tri of onDiamond) {
      expect(tri.alpha, `throttled diamond alpha=${tri.alpha.toFixed(4)} <= 0.25`).toBeLessThanOrEqual(0.25);
      for (const surf of STROBE_SURFACES) {
        const dlF = directDeltaLumFloat(tri.color, tri.alpha, surf.hex);
        const dl8 = directDeltaLum8Bit(tri.color, tri.alpha, surf.hex);
        expect(dlF, `throttled diamond float ΔL=${dlF.toFixed(4)} < 0.09 over ${surf.label}`).toBeLessThan(0.09);
        expect(dl8, `throttled diamond 8-bit ΔL=${dl8.toFixed(4)} < 0.09 over ${surf.label}`).toBeLessThan(0.09);
      }
    }

    // Confirm bright bolt (x=110, y=260) STILL gets boosted impact alpha & bright diamond at Flash-ON 100%
    const brightDiamond = fxGfx.triangles.filter((t) => {
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      return Math.abs(cx - 110) < 30 && Math.abs(cy - 260) < 30 && t.color === 0xfef08a;
    });
    expect(brightDiamond.length, 'bright heat bolt still renders incandescent 0xfef08a diamond').toBeGreaterThan(0);

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // P1-2: All 5 Canvas2D highway clip leaks closed with WebGL parity
  // -------------------------------------------------------------------------
  it('[P1-2] closes all 5 Canvas2D highway clip leaks (Ashencrown spires, Breachfang molten pincers + inner fang parity, chainSweeps, bossHullNeedsClip, bracketNeedsClip)', () => {
    const { s } = createHarness();

    // (a) Ashencrown 3 dorsal spires clipped strictly to highway bounds on Canvas2D
    const gAshen = createCanvas2DAuditGraphics();
    const ashenBoss = makeBossAsher({
      kind: 'tidebringer-ashencrown',
      tidebringerId: 'tidebringer-ashencrown',
      formIndex: 3,
      x: ROAD_LEFT + 30,
      y: TOP_ENGAGE_Y + 30, // crownLift=1.44*r (~63px) pokes ~33px above TOP_ENGAGE_Y!
      radius: 32,
    });
    s.drawAsher(gAshen, ashenBoss, ashenBoss.x, ashenBoss.y, 1, 'elite', true);
    expect(gAshen.fills.length, 'Ashencrown Canvas2D emits clipped polygons').toBeGreaterThan(0);
    assertCanvas2DClipped(gAshen, 'Ashencrown Canvas2D top-left corner');

    // (b) Breachfang molten pincer fangs clipped on Canvas2D AND renders inner molten fang (fangInnerColor)
    const gBreach = createCanvas2DAuditGraphics();
    const breachBoss = makeBossAsher({
      kind: 'tidebringer-breachfang',
      tidebringerId: 'tidebringer-breachfang',
      formIndex: 2,
      x: ROAD_RIGHT - 35,
      y: DEFENSE_LINE_Y - 30, // fangTipY = cy + 1.30*r (~57px) pokes ~27px below DEFENSE_LINE_Y!
      radius: 32,
    });
    s.drawAsher(gBreach, breachBoss, breachBoss.x, breachBoss.y, 1, 'elite', true);
    assertCanvas2DClipped(gBreach, 'Breachfang Canvas2D bottom-right corner');

    // Verify inner molten fang color (Form 2 Flash-ON: 0xffedd5 @ 0.88) rendered on Canvas2D inside road too
    const gBreachMid = createCanvas2DAuditGraphics();
    const breachMid = makeBossAsher({
      kind: 'tidebringer-breachfang',
      tidebringerId: 'tidebringer-breachfang',
      formIndex: 2,
      x: 270,
      y: 400,
      radius: 32,
    });
    s.drawAsher(gBreachMid, breachMid, 270, 400, 1, 'elite', true);
    const innerFangFills = gBreachMid.fills.filter(
      (f) => f.color === 0xffedd5 && Math.abs(f.alpha - 0.88) < 1e-4,
    );
    expect(
      innerFangFills.length,
      'Breachfang Canvas2D must render BOTH inner molten fang triangles (fangInnerColor @ 0.88)',
    ).toBe(2);

    // (c) chainSweeps Canvas2D fallback clips strictly inside highway bounds
    const gSweep = createCanvas2DAuditGraphics();
    s.fxGfx = gSweep;
    for (const sw of s.chainSweeps) sw.active = false;
    const sw = s.chainSweeps[0]!;
    sw.active = true;
    sw.tier = 'collapse';
    sw.x = ROAD_LEFT + 12;
    sw.y = TOP_ENGAGE_Y + 12;
    sw.spanRadius = 70;
    sw.ringAlpha = 0.88;
    sw.pointCount = 3;
    sw.xs[0] = ROAD_LEFT - 14;
    sw.ys[0] = TOP_ENGAGE_Y - 12;
    sw.xs[1] = ROAD_LEFT + 22;
    sw.ys[1] = TOP_ENGAGE_Y + 24;
    sw.xs[2] = ROAD_RIGHT + 14;
    sw.ys[2] = DEFENSE_LINE_Y + 12;
    sw.elapsedMs = 20;
    sw.lifeMs = 260;
    sw.bright = true;
    s.renderWorld(1);
    expect(gSweep.fills.length, 'edge chainSweep Canvas2D emits clipped polygons').toBeGreaterThan(0);
    assertCanvas2DClipped(gSweep, 'chainSweeps Canvas2D straddling highway');
    sw.active = false;

    // (d) bossHullNeedsClip covers 1.12*r .. 1.18*r Boss hull protrusions when cx/cy is strictly inside the
    // old-vs-new regression band: (r + hullStrokeWidth = 46.5) < dist < (bossHullExtent = 57.8) for r = 44.
    // Ironspine bottom mandible extends to cy + 1.18*44 = cy + 51.92; at y = DEFENSE_LINE_Y - 49 (49 > 46.5),
    // old bossHullNeedsClip was FALSE (unclipped 2.5px strokePath), whereas new bossHullNeedsClip is TRUE.
    const gHullEdge = createCanvas2DAuditGraphics();
    const edgeIronspine = makeBossAsher({
      kind: 'tidebringer-ironspine',
      formIndex: 1,
      x: 270,
      y: DEFENSE_LINE_Y - 49,
      radius: 44,
    });
    s.drawAsher(gHullEdge, edgeIronspine, edgeIronspine.x, edgeIronspine.y, 1, 'elite', true);
    assertCanvas2DClipped(gHullEdge, 'Ironspine Canvas2D bossHullNeedsClip mandible near DEFENSE_LINE_Y');
    expect(
      gHullEdge.strokes.filter((st) => Math.abs(st.width - 2.5) < 1e-4).length,
      'Ironspine near DEFENSE_LINE_Y takes clipped hull path (0 unclipped 2.5px hull strokes)',
    ).toBe(0);

    // Ashencrown 1.12*r side wing at x = ROAD_LEFT + 47.0 (cx ≈ ROAD_LEFT + 47.67 > 46.5 old FALSE, < 57.8 new TRUE)
    const gAshenHullSide = createCanvas2DAuditGraphics();
    const edgeAshenSide = makeBossAsher({
      kind: 'tidebringer-ashencrown',
      tidebringerId: 'tidebringer-ashencrown',
      formIndex: 1,
      x: ROAD_LEFT + 47.0,
      y: 400,
      radius: 44,
    });
    s.drawAsher(gAshenHullSide, edgeAshenSide, edgeAshenSide.x, edgeAshenSide.y, 1, 'elite', true);
    assertCanvas2DClipped(gAshenHullSide, 'Ashencrown Canvas2D bossHullNeedsClip 1.12r side near ROAD_LEFT');
    expect(
      gAshenHullSide.strokes.filter((st) => Math.abs(st.width - 2.5) < 1e-4).length,
      'Ashencrown near ROAD_LEFT takes clipped hull path (0 unclipped 2.5px hull strokes)',
    ).toBe(0);

    // (e) bracketNeedsClip includes stroke half-width / miter pad (Math.max(bracketBackW * 0.5, 2.2) = 2.2px)
    // For Warden r=44, ringRadiusScale=1.28 -> ringR=56.32, b=ringR*0.96=54.0672.
    // Place x = ROAD_LEFT + 54.2 (cx ≈ ROAD_LEFT + 54.87 -> cx - b ≈ ROAD_LEFT + 0.80 >= ROAD_LEFT old FALSE,
    // but cx - b - 2.2 < ROAD_LEFT new TRUE).
    const gBracketEdge = createCanvas2DAuditGraphics();
    const edgeBracketBoss = makeBossAsher({
      kind: 'tidebringer-ironspine',
      formIndex: 1,
      x: ROAD_LEFT + 54.2,
      y: 400,
      radius: 44,
    });
    s.drawAsher(gBracketEdge, edgeBracketBoss, edgeBracketBoss.x, edgeBracketBoss.y, 1, 'elite', true);
    assertCanvas2DClipped(gBracketEdge, 'Warden Canvas2D bracketNeedsClip half-width pad near ROAD_LEFT');
    expect(
      gBracketEdge.strokes.filter((st) => Math.abs(st.width - 4.2) < 1e-4).length,
      'Warden near ROAD_LEFT takes clipped bracket path (0 unclipped 4.2px bracket backing strokes)',
    ).toBe(0);

    // Top-prow chevron backing stroke (3.8px) sharp miter apex near TOP_ENGAGE_Y:
    // y = TOP_ENGAGE_Y + 57.0 -> cy - 1.28*44 = TOP_ENGAGE_Y + 0.68 >= TOP_ENGAGE_Y (old FALSE),
    // cy - 1.28*44 - 2.2 < TOP_ENGAGE_Y (new TRUE).
    const gChevronEdge = createCanvas2DAuditGraphics();
    const edgeChevronBoss = makeBossAsher({
      kind: 'tidebringer-ironspine',
      formIndex: 1,
      x: 270,
      y: TOP_ENGAGE_Y + 57.0,
      radius: 44,
    });
    s.drawAsher(gChevronEdge, edgeChevronBoss, edgeChevronBoss.x, edgeChevronBoss.y, 1, 'elite', true);
    assertCanvas2DClipped(gChevronEdge, 'Warden Canvas2D bracketNeedsClip top-prow chevron miter pad near TOP_ENGAGE_Y');
    expect(
      gChevronEdge.strokes.filter((st) => Math.abs(st.width - 3.8) < 1e-4).length,
      'Warden near TOP_ENGAGE_Y takes clipped chevron path (0 unclipped 3.8px chevron backing strokes)',
    ).toBe(0);

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // P1-3: canvasRenderer.ts crit guide line, X-slash arms & corner gleams dark backing
  // -------------------------------------------------------------------------
  it('[P1-3] paints PALETTE.damageNumber.stroke dark backing (+2.0px, 0.88*alpha) before Canvas2D crit guide line, both X-slash arms (both backings first), and both corner gleams with WCAG CR >= 3.0:1 over 1x/2x Bulwark aura', () => {
    const auraTones = buildAuraTones();
    const pipe = new FeedbackPipeline({
      seed: 5103,
      accessibility: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 },
    });
    // Spawn a crit damage number anchored to an entity so origin offset > 6px immediately at peak frame-0 (slashAlpha = 1.0, alpha = 1.0)
    pipe.damageNumbers.spawn({
      x: 240,
      y: 340,
      damage: 145,
      isCrit: true,
      armorMitigated: false,
      entityX: 240,
      entityY: 360,
      entityRadius: 20,
      revealDelayMs: 0,
    });
    const active = pipe.damageNumbers.getActive();
    expect(active.length).toBeGreaterThanOrEqual(1);
    const critItem = active[0]!;
    expect(critItem.tier).toBe('crit');
    expect(critItem.alpha).toBeCloseTo(1, 4);
    expect(critItem.slashAlpha).toBeCloseTo(1, 4);
    expect(Math.hypot(critItem.x - critItem.originX, critItem.y - critItem.originY)).toBeGreaterThan(6);

    const spy = createCanvas2DRenderSpy();
    const snapshot: RenderWorldSnapshot = {
      tick: 20,
      elapsedMs: 320,
      width: 540,
      height: 960,
      road: { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' },
      turret: {
        x: 270,
        y: 860,
        aimAngle: -Math.PI / 2,
        hp: 100,
        maxHp: 100,
        heat: 10,
        maxHeat: 100,
        overheated: false,
        weaponId: 'autocannon',
      },
      enemies: [],
      projectiles: [],
      tide: 1,
      totalTides: 20,
      kills: 0,
      tideProgress: 0.2,
      phase: 'combat',
    };
    renderBattleCanvas(spy.ctx, snapshot, pipe, {
      showAimReticle: false,
      showMinimalHud: false,
    });

    const backHex = PALETTE.damageNumber.stroke.toUpperCase();
    const accentHex = PALETTE.damageNumber.critAccent.toUpperCase();
    const goldHex = PALETTE.damageNumber.critGold.toUpperCase();
    const slashAlpha = critItem.slashAlpha * critItem.alpha;
    const drawAlpha = critItem.alpha;

    const matchSeg = (
      a: RecordedCanvasStroke,
      b: RecordedCanvasStroke,
    ): boolean => {
      if (a.points.length !== 2 || b.points.length !== 2) return false;
      return (
        Math.hypot(a.points[0]![0] - b.points[0]![0], a.points[0]![1] - b.points[0]![1]) < 1e-3 &&
        Math.hypot(a.points[1]![0] - b.points[1]![0], a.points[1]![1] - b.points[1]![1]) < 1e-3
      );
    };

    // 1. Crit guide line (w=1.8, critAccent) & its dark backing (w=3.8, stroke, slashAlpha*0.88)
    const guideFg = spy.strokes.find(
      (st) => st.color.toUpperCase() === accentHex && Math.abs(st.lineWidth - 1.8) < 0.05 && st.points.length === 2,
    );
    expect(guideFg, 'crit guide line foreground must be rendered').toBeDefined();
    const guideBk = spy.strokes.find(
      (st) =>
        st.color.toUpperCase() === backHex &&
        Math.abs(st.lineWidth - 3.8) < 0.05 &&
        st.order < guideFg!.order &&
        matchSeg(st, guideFg!),
    );
    expect(guideBk, 'crit guide line dark backing (w=3.8, stroke) must paint before foreground').toBeDefined();
    expect(guideBk!.alpha).toBeCloseTo(slashAlpha * 0.88, 3);

    // 2. X-slash arms (arm1 gold w=2.8, arm2 accent w=2.2) & both backings painted strictly before BOTH colored arms
    const arm1Fg = spy.strokes.find(
      (st) => st.color.toUpperCase() === goldHex && Math.abs(st.lineWidth - 2.8) < 0.05 && st.points.length === 2,
    );
    const arm2Fg = spy.strokes.find(
      (st) => st.color.toUpperCase() === accentHex && Math.abs(st.lineWidth - 2.2) < 0.05 && st.points.length === 2,
    );
    expect(arm1Fg, 'X-slash arm 1 (gold) rendered').toBeDefined();
    expect(arm2Fg, 'X-slash arm 2 (accent) rendered').toBeDefined();

    const arm1Bk = spy.strokes.find(
      (st) =>
        st.color.toUpperCase() === backHex &&
        Math.abs(st.lineWidth - 4.8) < 0.05 &&
        st.order < arm1Fg!.order &&
        matchSeg(st, arm1Fg!),
    );
    const arm2Bk = spy.strokes.find(
      (st) =>
        st.color.toUpperCase() === backHex &&
        Math.abs(st.lineWidth - 4.2) < 0.05 &&
        st.order < arm2Fg!.order &&
        matchSeg(st, arm2Fg!),
    );
    expect(arm1Bk, 'X-slash arm 1 backing (w=4.8) painted before arm 1').toBeDefined();
    expect(arm2Bk, 'X-slash arm 2 backing (w=4.2) painted before arm 2').toBeDefined();
    expect(arm2Bk!.order, 'arm 2 backing painted BEFORE arm 1 gold foreground').toBeLessThan(arm1Fg!.order);
    expect(arm1Bk!.alpha).toBeCloseTo(slashAlpha * 0.88, 3);
    expect(arm2Bk!.alpha).toBeCloseTo(slashAlpha * 0.88, 3);

    // 3. Both diagonal corner gleams (w=1.6, gold & accent) & dark backings (w=3.6, 0.88 * drawAlpha)
    const gleamTrFg = spy.strokes.find(
      (st) => st.color.toUpperCase() === goldHex && Math.abs(st.lineWidth - 1.6) < 0.05 && st.points.length === 2,
    );
    const gleamBlFg = spy.strokes.find(
      (st) => st.color.toUpperCase() === accentHex && Math.abs(st.lineWidth - 1.6) < 0.05 && st.points.length === 2,
    );
    expect(gleamTrFg, 'top-right gold corner gleam rendered').toBeDefined();
    expect(gleamBlFg, 'bottom-left accent corner gleam rendered').toBeDefined();

    const gleamTrBk = spy.strokes.find(
      (st) =>
        st.color.toUpperCase() === backHex &&
        Math.abs(st.lineWidth - 3.6) < 0.05 &&
        st.order < gleamTrFg!.order &&
        matchSeg(st, gleamTrFg!),
    );
    const gleamBlBk = spy.strokes.find(
      (st) =>
        st.color.toUpperCase() === backHex &&
        Math.abs(st.lineWidth - 3.6) < 0.05 &&
        st.order < gleamBlFg!.order &&
        matchSeg(st, gleamBlFg!),
    );
    expect(gleamTrBk, 'top-right gleam dark backing (w=3.6) painted before gleam').toBeDefined();
    expect(gleamBlBk, 'bottom-left gleam dark backing (w=3.6) painted before gleam').toBeDefined();
    expect(gleamTrBk!.alpha).toBeCloseTo(drawAlpha * 0.88, 3);
    expect(gleamBlBk!.alpha).toBeCloseTo(drawAlpha * 0.88, 3);

    // 4. WCAG CR >= 3.0:1 (float & 8-bit) over bare + 1x + 2x Bulwark aura for all 5 strokes
    const backedPairs = [
      { label: 'crit guide line', fg: guideFg!, bk: guideBk! },
      { label: 'X-slash arm 1', fg: arm1Fg!, bk: arm1Bk! },
      { label: 'X-slash arm 2', fg: arm2Fg!, bk: arm2Bk! },
      { label: 'corner gleam TR', fg: gleamTrFg!, bk: gleamTrBk! },
      { label: 'corner gleam BL', fg: gleamBlFg!, bk: gleamBlBk! },
    ] as const;
    for (const pair of backedPairs) {
      const res = computeCssStrokeMinCrOverAura(
        pair.fg.color,
        pair.fg.alpha,
        pair.bk.color,
        pair.bk.alpha,
        auraTones,
      );
      expect(res.minFloat, `${pair.label} float CR=${res.minFloat.toFixed(3)} >= 3.0`).toBeGreaterThanOrEqual(3.0);
      expect(res.min8Bit, `${pair.label} 8-bit CR=${res.min8Bit.toFixed(3)} >= 3.0`).toBeGreaterThanOrEqual(3.0);
    }
  });

  // -------------------------------------------------------------------------
  // P1-4: NaN / Infinity / short-buffer boundary hardening
  // -------------------------------------------------------------------------
  it('[P1-4] guards strokePolyArc, drawPolyArcFast, fillClippedTriangle, and writeExpansionAshlingHullVerts against NaN, Infinity, inverted bounds, and short output buffers', () => {
    // (a) strokePolyArc & drawPolyArcFast: NaN, Infinity, huge segs (clamped <= 128), zero/neg radius
    const gArc = new AuditGraphics();
    const gArcC2d = createCanvas2DAuditGraphics();
    const badArcInputs: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
      [Number.NaN, 200, 20, 0, Math.PI, 8],
      [200, Number.NaN, 20, 0, Math.PI, 8],
      [200, 200, Number.NaN, 0, Math.PI, 8],
      [200, 200, 20, Number.NaN, Math.PI, 8],
      [200, 200, 20, 0, Number.POSITIVE_INFINITY, 8],
      [200, 200, 20, 0, Math.PI, Number.POSITIVE_INFINITY],
      [200, 200, 20, 0, Math.PI, Number.NaN],
      [200, 200, -10, 0, Math.PI, 8],
      [Number.POSITIVE_INFINITY, 200, 20, 0, Math.PI, 8],
    ];
    for (const [cx, cy, r, sA, eA, segs] of badArcInputs) {
      strokePolyArc(gArcC2d as unknown as Phaser.GameObjects.Graphics, cx, cy, r, sA, eA, segs);
      drawPolyArcFast(gArc as unknown as Phaser.GameObjects.Graphics, cx, cy, r, sA, eA, segs, 2, 0xfbbf24, 0.9);
    }
    drawPolyArcFast(gArc as unknown as Phaser.GameObjects.Graphics, 200, 200, 20, 0, Math.PI, 8, Number.NaN, 0xfbbf24, 0.9);
    drawPolyArcFast(gArc as unknown as Phaser.GameObjects.Graphics, 200, 200, 20, 0, Math.PI, 8, 2, 0xfbbf24, Number.POSITIVE_INFINITY);
    drawPolyArcFast(gArc as unknown as Phaser.GameObjects.Graphics, 200, 200, 20, 0, Math.PI, 8, 2, 0xfbbf24, 0.9, {
      minX: Number.NEGATIVE_INFINITY,
      maxX: 490,
      minY: 74,
      maxY: 820,
    });
    expect(gArc.triangles.length, 'drawPolyArcFast emits 0 tris on non-finite args').toBe(0);
    expect(gArc.nanCount, 'drawPolyArcFast emits 0 NaN').toBe(0);
    expect(gArcC2d.strokes.length, 'strokePolyArc emits 0 strokes on non-finite args').toBe(0);
    expect(gArcC2d.nanCount, 'strokePolyArc emits 0 NaN').toBe(0);

    // Clamp huge finite segs (e.g. 50000) to <= 128 segments (<= 256 tris / <= 129 path points)
    gArc.clear();
    drawPolyArcFast(gArc as unknown as Phaser.GameObjects.Graphics, 200, 200, 20, 0, Math.PI, 50000, 2, 0xfbbf24, 0.9);
    expect(gArc.triangles.length).toBe(256); // 128 segs * 2 tris
    gArcC2d.clear();
    strokePolyArc(gArcC2d as unknown as Phaser.GameObjects.Graphics, 200, 200, 20, 0, Math.PI, 50000);
    expect(gArcC2d.strokes.length).toBe(1);
    expect(gArcC2d.strokes[0]!.points.length).toBe(129); // 1 moveTo + 128 lineTo

    // (b) fillClippedTriangle: NaN / Infinity / inverted clip bounds
    const gTri = new AuditGraphics();
    fillClippedTriangle(gTri, Number.NaN, 100, 120, 100, 110, 130, 50, 490, 74, 820);
    fillClippedTriangle(gTri, 100, Number.POSITIVE_INFINITY, 120, 100, 110, 130, 50, 490, 74, 820);
    fillClippedTriangle(gTri, 100, 100, 120, 100, 110, 130, Number.NaN, 490, 74, 820);
    fillClippedTriangle(gTri, 100, 100, 120, 100, 110, 130, 50, Number.POSITIVE_INFINITY, 74, 820);
    fillClippedTriangle(gTri, 100, 100, 120, 100, 110, 130, 490, 50, 74, 820); // inverted X
    fillClippedTriangle(gTri, 100, 100, 120, 100, 110, 130, 50, 490, 820, 74); // inverted Y
    expect(gTri.triangles.length, 'fillClippedTriangle emits 0 tris for NaN/Inf/inverted bounds').toBe(0);
    expect(gTri.nanCount, 'fillClippedTriangle emits 0 NaN').toBe(0);

    // (c) writeExpansionAshlingHullVerts: NaN/Inf/r<=0 + short Float64Array for all 4 species (incl. shielded & unshielded slag-aegis)
    const speciesSnapshots: ReadonlyArray<{
      readonly label: string;
      readonly snap: AshlingVisualSnapshot;
      readonly minLen: number;
    }> = [
      { label: 'flare-skitter', snap: { kind: 'flare-skitter', shield: 0, maxShield: 0 }, minLen: 16 },
      { label: 'ash-warder', snap: { kind: 'ash-warder', shield: 0, maxShield: 0 }, minLen: 16 },
      { label: 'scorch-hexer', snap: { kind: 'scorch-hexer', shield: 0, maxShield: 0 }, minLen: 22 },
      { label: 'slag-aegis (shielded)', snap: { kind: 'slag-aegis', shield: 40, maxShield: 40 }, minLen: 12 },
      { label: 'slag-aegis (unshielded)', snap: { kind: 'slag-aegis', shield: 0, maxShield: 40 }, minLen: 16 },
    ];
    const fullBuf = new Float64Array(24);
    for (const sp of speciesSnapshots) {
      expect(writeExpansionAshlingHullVerts(sp.snap, Number.NaN, 200, 18, 0, fullBuf), `${sp.label} NaN cx`).toBe(0);
      expect(writeExpansionAshlingHullVerts(sp.snap, 200, Number.POSITIVE_INFINITY, 18, 0, fullBuf), `${sp.label} Inf cy`).toBe(0);
      expect(writeExpansionAshlingHullVerts(sp.snap, 200, 200, 0, 0, fullBuf), `${sp.label} r=0`).toBe(0);
      expect(writeExpansionAshlingHullVerts(sp.snap, 200, 200, -5, 0, fullBuf), `${sp.label} r<0`).toBe(0);
      expect(writeExpansionAshlingHullVerts(sp.snap, 200, 200, Number.NaN, 0, fullBuf), `${sp.label} NaN r`).toBe(0);

      const shortBuf = new Float64Array(sp.minLen - 2);
      shortBuf.fill(-999);
      expect(
        writeExpansionAshlingHullVerts(sp.snap, 200, 200, 18, 0, shortBuf),
        `${sp.label} rejects buffer shorter than ${sp.minLen}`,
      ).toBe(0);
      expect(shortBuf[0], `${sp.label} leaves short buffer untouched`).toBe(-999);
    }
  });

  // -------------------------------------------------------------------------
  // R2 P1-4: getUnitCircleTable segs clamping & drawPolyArcFast boundR clip guard
  // -------------------------------------------------------------------------
  it('[R2 P1-4] clamps getUnitCircleTable segs <= 128 in drawPrecomputedRingFast & fillPolyDisk and uses boundR=max(innerR,outerR) in drawPolyArcFast clipping', () => {
    const g = new AuditGraphics();

    // 1. drawPrecomputedRingFast with huge segs=50000 must clamp to <= 128 segs (<= 256 triangles)
    drawPrecomputedRingFast(
      g as unknown as Phaser.GameObjects.Graphics,
      200,
      200,
      20,
      50000,
      2,
      0xfbbf24,
      0.9,
    );
    expect(g.triangles.length, 'drawPrecomputedRingFast(segs=50000) must emit <= 256 triangles').toBeLessThanOrEqual(256);
    expect(g.triangles.length).toBe(256);
    expect(g.nanCount).toBe(0);

    // 2. fillPolyDisk with huge segs=50000 must clamp to <= 128 segs (<= 126 triangles)
    g.clear();
    fillPolyDisk(
      g as unknown as Phaser.GameObjects.Graphics,
      200,
      200,
      20,
      50000,
    );
    expect(g.triangles.length, 'fillPolyDisk(segs=50000) must emit <= 256 triangles').toBeLessThanOrEqual(256);
    expect(g.triangles.length).toBe(126);
    expect(g.nanCount).toBe(0);

    // 3. drawPolyArcFast with tiny r=0.2, lineW=0.2 (outerR=0.3 < innerR=0.5) near ROAD_LEFT clip edge:
    //    cx = ROAD_LEFT + 0.4 -> cx - outerR = ROAD_LEFT + 0.1 >= ROAD_LEFT (old useClip=FALSE!),
    //    but innerR=0.5 reaches ROAD_LEFT - 0.1 unless boundR = max(innerR, outerR) is used!
    g.clear();
    const clip = {
      minX: ROAD_LEFT,
      maxX: ROAD_RIGHT,
      minY: TOP_ENGAGE_Y,
      maxY: DEFENSE_LINE_Y,
    };
    drawPolyArcFast(
      g as unknown as Phaser.GameObjects.Graphics,
      ROAD_LEFT + 0.4,
      200,
      0.2,
      0,
      Math.PI * 2,
      12,
      0.2,
      0xfbbf24,
      0.9,
      clip,
    );
    expect(g.triangles.length).toBeGreaterThan(0);
    for (const tri of g.triangles) {
      expect(tri.x0, 'drawPolyArcFast boundR clip x0 >= ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(tri.x1, 'drawPolyArcFast boundR clip x1 >= ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(tri.x2, 'drawPolyArcFast boundR clip x2 >= ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
    }
  });

  // -------------------------------------------------------------------------
  // R2 P2-1 / P2-2: Canvas2D chevron 4.6px miter pad & surgeActive half-width clip + empty strokePath guard
  // -------------------------------------------------------------------------
  it('[R2 P2-1 / P2-2] clips Warden top-prow chevron sharp miter at TOP_ENGAGE_Y + 1.28*44 + 3.0 and insets Canvas2D surgeActive streaks by half-width while skipping empty strokePath', () => {
    const { s } = createHarness();
    s.visualTimeMs = 0;

    // 1. Warden top-prow chevron at y = TOP_ENGAGE_Y + 1.28*44 + 3.0:
    //    3.8px sharp miter apex protrudes 4.40px above cy - 1.28*r (> old 2.2px bracketPad),
    //    so bracketNeedsClip MUST trigger the clipped path (0 unclipped 3.8px chevron backing strokes).
    const gChev = createCanvas2DAuditGraphics();
    const miterBoss = makeBossAsher({
      id: 0,
      kind: 'tidebringer-ironspine',
      formIndex: 1,
      x: 270,
      y: TOP_ENGAGE_Y + 1.28 * 44 + 3.0,
      radius: 44,
    });
    s.drawAsher(gChev, miterBoss, miterBoss.x, miterBoss.y, 1, 'elite', true);
    expect(
      gChev.strokes.filter((st) => Math.abs(st.width - 3.8) < 1e-4).length,
      'chevron sharp miter at TOP_ENGAGE_Y + 1.28*44 + 3.0 must trigger clipped path (0 unclipped 3.8px strokes)',
    ).toBe(0);

    // 2. Canvas2D surgeActive speed streaks near ROAD_LEFT:
    //    outer streak at cx - 0.72*44 = ROAD_LEFT + 0.5 has width 3.2 (halfW=1.6 -> bleeds 1.1px past ROAD_LEFT if not inset!).
    const gSurgeEdge = createCanvas2DAuditGraphics();
    const surgeEdgeBoss = makeBossAsher({
      id: 0,
      kind: 'tidebringer-ironspine',
      formIndex: 3,
      x: ROAD_LEFT + 44 * 0.72 + 0.5,
      y: 360,
      radius: 44,
      surgeTicksLeft: 12,
    });
    s.drawAsher(gSurgeEdge, surgeEdgeBoss, surgeEdgeBoss.x, surgeEdgeBoss.y, 1, 'elite', true);
    assertCanvas2DClipped(gSurgeEdge, 'Canvas2D surgeActive near ROAD_LEFT half-width clip');
    expect(
      gSurgeEdge.strokes.some((st) => st.points.length === 0),
      'Canvas2D surgeActive near ROAD_LEFT must emit 0 empty strokePath calls',
    ).toBe(false);

    // 3. Canvas2D surgeActive fully above TOP_ENGAGE_Y (all streaks clipped out):
    //    must emit 0 empty strokePath() calls!
    const gSurgeTop = createCanvas2DAuditGraphics();
    const surgeTopBoss = makeBossAsher({
      id: 0,
      kind: 'tidebringer-ironspine',
      formIndex: 3,
      x: 270,
      y: TOP_ENGAGE_Y + 12,
      radius: 44,
      surgeTicksLeft: 12,
    });
    s.drawAsher(gSurgeTop, surgeTopBoss, surgeTopBoss.x, surgeTopBoss.y, 1, 'elite', true);
    expect(
      gSurgeTop.strokes.filter((st) => st.points.length === 0).length,
      'Canvas2D surgeActive with all streaks clipped out must emit 0 empty strokePath() calls',
    ).toBe(0);

    s.events.emit('shutdown');
  });
});
