import type Phaser from 'phaser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  DEFAULT_DEFENSE_LINE_Y,
  PALETTE,
  computeBossVisualRadius,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  getEliteVisualMarker,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type DamageNumberItem,
  type GraphicsLike,
  type PendingImpactSlash,
} from '../src/render/index.ts';
import { PhaserDamageNumberRenderer } from '../src/render/phaserDamageNumbers.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Float & 8-Bit Contrast Helpers (bare + 1x / 2x Bulwark Aura + #bc8025)
// ---------------------------------------------------------------------------

const SURFACE_HAZARD_STRIPE = 0xbc8025;
const SURFACE_CENTER_STRIPE = 0x685434;

const DARK_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
] as const;

const AURA_FLASH_TIERS = [
  { label: 'OFF(0%)', flashEnabled: false, flashIntensity: 0 },
  { label: 'ON(1%)', flashEnabled: true, flashIntensity: 0.01 },
  { label: 'ON(50%)', flashEnabled: true, flashIntensity: 0.5 },
  { label: 'ON(100%)', flashEnabled: true, flashIntensity: 1.0 },
] as const;

const AURA_LAYERS = [
  { label: 'bare', count: 0 as const },
  { label: '1x-aura', count: 1 as const },
  { label: '2x-aura', count: 2 as const },
] as const;

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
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

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function resolveAuraBg(
  baseHex: number,
  aura: BulwarkAuraTone,
  layers: 0 | 1 | 2,
): { readonly f: RgbTuple; readonly b8: RgbTuple } {
  const fill = unpackHex(aura.fillColor);
  let f = unpackHex(baseHex);
  let b8 = unpackHex(baseHex);
  for (let i = 0; i < layers; i += 1) {
    f = blendFloat(fill, aura.fillAlpha, f);
    b8 = blend8Bit(fill, aura.fillAlpha, b8);
  }
  return { f, b8 };
}

function buildAuraPhases(): ReadonlyArray<{
  readonly label: string;
  readonly tones: readonly BulwarkAuraTone[];
}> {
  const periodMs = 1000 / BULWARK_AURA_PULSE_HZ;
  const troughMs = periodMs * 0.75;
  const peakMs = periodMs * 0.25;
  return [
    {
      label: 'aura-trough',
      tones: AURA_FLASH_TIERS.map((t) =>
        fillBulwarkAuraVisualTone(
          createBulwarkAuraToneScratch(),
          t.flashEnabled,
          t.flashIntensity,
          troughMs,
        ),
      ),
    },
    {
      label: 'aura-peak',
      tones: AURA_FLASH_TIERS.map((t) =>
        fillBulwarkAuraVisualTone(
          createBulwarkAuraToneScratch(),
          t.flashEnabled,
          t.flashIntensity,
          peakMs,
        ),
      ),
    },
  ];
}

function computeStrokeCrOverAuraMatrix(
  fgHex: number,
  fgAlpha: number,
  backing: { readonly color: number; readonly alpha: number } | null,
  auraPhases: ReadonlyArray<{ readonly label: string; readonly tones: readonly BulwarkAuraTone[] }>,
): {
  readonly minFloat: number;
  readonly min8Bit: number;
  readonly worstCaseLabel: string;
} {
  const fgRgb = unpackHex(fgHex);
  const bkRgb = backing !== null ? unpackHex(backing.color) : null;
  let minFloat = Number.POSITIVE_INFINITY;
  let min8Bit = Number.POSITIVE_INFINITY;
  let worstCaseLabel = '';

  for (const phase of auraPhases) {
    for (const surf of DARK_SURFACES) {
      for (const layer of AURA_LAYERS) {
        for (let i = 0; i < AURA_FLASH_TIERS.length; i += 1) {
          const tier = AURA_FLASH_TIERS[i]!;
          const aura = phase.tones[i]!;
          const bg = resolveAuraBg(surf.hex, aura, layer.count);
          const effBgF = bkRgb !== null && backing !== null ? blendFloat(bkRgb, backing.alpha, bg.f) : bg.f;
          const effBg8 = bkRgb !== null && backing !== null ? blend8Bit(bkRgb, backing.alpha, bg.b8) : bg.b8;
          const outF = blendFloat(fgRgb, fgAlpha, effBgF);
          const out8 = blend8Bit(fgRgb, fgAlpha, effBg8);
          const crF = contrastRatio(rgbLum(outF), rgbLum(effBgF));
          const cr8 = contrastRatio(rgbLum(out8), rgbLum(effBg8));
          if (crF < minFloat || cr8 < min8Bit) {
            if (crF < minFloat) {
              minFloat = crF;
              worstCaseLabel = `${surf.label} + ${layer.label} ${tier.label} (${phase.label})`;
            }
            if (cr8 < min8Bit) {
              min8Bit = cr8;
              if (cr8 <= minFloat) {
                worstCaseLabel = `${surf.label} + ${layer.label} ${tier.label} (${phase.label})`;
              }
            }
          }
        }
      }
    }
  }

  return { minFloat, min8Bit, worstCaseLabel };
}

function computeBackedMetricsOverSurface(
  fgHex: number,
  fgAlpha: number,
  backHex: number,
  backAlpha: number,
  surfaceHex: number,
): {
  readonly backVsBgFloat: number;
  readonly backVsBg8Bit: number;
  readonly fgVsBackFloat: number;
  readonly fgVsBack8Bit: number;
  readonly fgLumFloat: number;
  readonly fgLum8Bit: number;
} {
  const bg = unpackHex(surfaceHex);
  const bkF = blendFloat(unpackHex(backHex), backAlpha, bg);
  const bk8 = blend8Bit(unpackHex(backHex), backAlpha, bg);
  const fgF = blendFloat(unpackHex(fgHex), fgAlpha, bkF);
  const fg8 = blend8Bit(unpackHex(fgHex), fgAlpha, bk8);
  const lBg = rgbLum(bg);
  const lBkF = rgbLum(bkF);
  const lBk8 = rgbLum(bk8);
  const lFgF = rgbLum(fgF);
  const lFg8 = rgbLum(fg8);
  return {
    backVsBgFloat: contrastRatio(lBkF, lBg),
    backVsBg8Bit: contrastRatio(lBk8, lBg),
    fgVsBackFloat: contrastRatio(lFgF, lBkF),
    fgVsBack8Bit: contrastRatio(lFg8, lBk8),
    fgLumFloat: lFgF,
    fgLum8Bit: lFg8,
  };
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

interface RecordedStroke {
  readonly order: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

interface ReconstructedSegment {
  readonly firstOrder: number;
  readonly lastOrder: number;
  readonly midX: number;
  readonly midY: number;
  readonly length: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
}

function reconstructSegmentsFromTriangles(tris: readonly RecordedTri[]): ReconstructedSegment[] {
  const out: ReconstructedSegment[] = [];
  for (let i = 0; i + 1 < tris.length; i += 2) {
    const t0 = tris[i]!;
    const t1 = tris[i + 1]!;
    if (t0.color !== t1.color || Math.abs(t0.alpha - t1.alpha) > 1e-6) {
      i -= 1;
      continue;
    }
    const width = Math.hypot(t0.x2 - t0.x1, t0.y2 - t0.y1);
    const length = Math.hypot(t0.x1 - t0.x0, t0.y1 - t0.y0);
    const midX = (t0.x0 + t0.x2) * 0.5;
    const midY = (t0.y0 + t0.y2) * 0.5;
    out.push({
      firstOrder: t0.order,
      lastOrder: t1.order,
      midX,
      midY,
      length,
      width,
      color: t0.color,
      alpha: t0.alpha,
    });
  }
  return out;
}

function findMatchingBackingSegment(
  segments: readonly ReconstructedSegment[],
  fg: ReconstructedSegment,
  expectedBackColor: number,
  expectedWidthDelta: number,
): ReconstructedSegment | null {
  for (let i = 0; i < segments.length; i += 1) {
    const s = segments[i]!;
    if (
      s.color === expectedBackColor &&
      s.lastOrder < fg.firstOrder &&
      Math.hypot(s.midX - fg.midX, s.midY - fg.midY) < 0.25 &&
      Math.abs(s.length - fg.length) < 0.25 &&
      Math.abs(s.width - (fg.width + expectedWidthDelta)) < 0.15
    ) {
      return s;
    }
  }
  return null;
}

class RecordingGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public strokes: RecordedStroke[] = [];
  public fills: Array<{
    readonly order: number;
    readonly color: number;
    readonly alpha: number;
    readonly points: ReadonlyArray<readonly [number, number]>;
  }> = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  public depth = 0;
  private curPoints: Array<readonly [number, number]> = [];

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.strokes.length = 0;
    this.fills.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.curPoints = [];
    return this;
  }
  public setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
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
  public fillRect(): this {
    return this;
  }
  public strokeRect(): this {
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
    this.curPoints.push([x, y]);
    return this;
  }
  public lineTo(x: number, y: number): this {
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
      points: this.curPoints.slice(),
    });
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    this.strokes.push({
      order: this.opSeq++,
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
      points: this.curPoints.slice(),
    });
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

function createCanvas2DFallbackGraphics(): RecordingGraphics {
  const g = new RecordingGraphics();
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

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface R43SceneAccess {
  sim: SimState;
  worldGfx: RecordingGraphics;
  fxGfx: RecordingGraphics;
  hudGfx: RecordingGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  visualTimeMs: number;
  bannerTimerMs: number;
  bannerLabel: { setVisible(v: boolean): void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible(v: boolean): void };
  onboardingFlow: { syncExternalProgress(progress: { completed: boolean }): boolean };
  events: { emit(event: string): void };
  renderInterp: { snap(sim: SimState): void };
  renderWorld(alpha: number): void;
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

function createSceneHarness(): {
  readonly scene: AshtideScene;
  readonly s: R43SceneAccess;
  readonly worldGfx: RecordingGraphics;
  readonly fxGfx: RecordingGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R43SceneAccess;
  const worldGfx = new RecordingGraphics();
  const fxGfx = new RecordingGraphics();
  const hudGfx = new RecordingGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  return { scene, s, worldGfx, fxGfx };
}

function makeEliteAsher(overrides: Partial<Asher>): Asher {
  return {
    id: 4001,
    kind: 'armored',
    name: '重甲灰者',
    archetype: 'armored',
    x: 270,
    y: 340,
    vx: 0,
    vy: 30,
    radius: 22,
    hp: 240,
    maxHp: 240,
    shield: 0,
    maxShield: 0,
    armor: 16,
    hardness: 0.75,
    speed: 30,
    contactDamage: 18,
    reward: 25,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function createDamageRendererMockScene(useWebGLFastTriangle: boolean): {
  readonly scene: Phaser.Scene;
  readonly baseGfx: RecordingGraphics;
  readonly critGfx: RecordingGraphics;
} {
  const createdGfx: RecordingGraphics[] = [];
  const makeGfx = (): RecordingGraphics => {
    const g = useWebGLFastTriangle ? new RecordingGraphics() : createCanvas2DFallbackGraphics();
    createdGfx.push(g);
    return g;
  };
  const makeStubText = () => ({
    style: {
      getTextMetrics: () => ({ ascent: 16, descent: 4, fontSize: 20 }),
      setStyle: () => {},
    },
    setOrigin() { return this; },
    setDepth() { return this; },
    setVisible() { return this; },
    setPosition() { return this; },
    setRotation() { return this; },
    setScale() { return this; },
    setAlpha() { return this; },
    setText() { return this; },
    setStyle() { return this; },
    setResolution() { return this; },
    destroy() {},
  });
  const scene = {
    textures: {
      exists: () => false,
      createCanvas: () => null,
      remove: () => {},
    },
    add: {
      graphics: () => makeGfx(),
      text: () => makeStubText(),
    },
  } as unknown as Phaser.Scene;

  return {
    scene,
    get baseGfx(): RecordingGraphics {
      return createdGfx[0]!;
    },
    get critGfx(): RecordingGraphics {
      return createdGfx[1]!;
    },
  };
}

function makeCritDamageItem(overrides: Partial<DamageNumberItem> = {}): DamageNumberItem {
  return {
    id: 701,
    x: 270,
    y: 320,
    originX: 220,
    originY: 370,
    targetId: 't-701',
    comboIndex: 0,
    damage: 196,
    text: '196',
    tier: 'crit',
    ageMs: 30,
    lifetimeMs: 850,
    alpha: 1,
    scale: 1,
    fontSizePx: 28,
    color: PALETTE.damageNumber.crit,
    strokeColor: PALETTE.damageNumber.critStroke,
    tiltRad: 0,
    slashAlpha: 1,
    boxWidth: 78,
    boxHeight: 54,
    ...overrides,
  };
}

describe('R40-A: R43 Cat 5 WCAG 1.4.11 Contrast Backing Verification', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '?tide=1&seed=4301' },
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

  it('[R43-J1 · P1] backs all 8 elite corner brackets & 2 prow chevron lines with 0x0d1015@0.88 (+2.0px) on WebGL & Canvas2D so all 4 archetypes achieve >= 3.8:1 over bare/1x/2x Bulwark aura while keeping hordeVisuals.ts hex contracts untouched', () => {
    const auraPhases = buildAuraPhases();
    const { s } = createSceneHarness();

    // 1. Preserve hordeVisuals.ts hex contracts 100% unmodified
    const expectedContracts = [
      { archetype: 'warden' as const, isBoss: true, kind: 'tidebringer-ironspine', rim: 0xe6e8ec, accent: 0xf59e0b, bracketW: 2.2 },
      { archetype: 'splitter' as const, isBoss: false, kind: 'splitter', rim: 0xfbbf24, accent: 0xf97316, bracketW: 1.8 },
      { archetype: 'armored' as const, isBoss: false, kind: 'armored', rim: 0xb8c4d4, accent: 0xf59e0b, bracketW: 1.8 },
      { archetype: 'spitter' as const, isBoss: false, kind: 'spitter', rim: 0xa3e635, accent: 0xd9f99d, bracketW: 1.8 },
    ] as const;

    const scorchMarker = getEliteVisualMarker('spitter', false, 300, DEFAULT_DEFENSE_LINE_Y, undefined, 'scorch-hexer');
    expect(scorchMarker?.rimColor).toBe(0xfb923c);
    expect(scorchMarker?.accentColor).toBe(0xfef08a);

    // 2. Render each elite archetype at far-field (near-minimum bracketAlpha ~0.72) & mid-road through real AshtideScene.drawAsher
    const testPositions = [
      { label: 'far-field-min-alpha', x: 270, y: 150 },
      { label: 'mid-road', x: 270, y: 420 },
    ] as const;

    for (const c of expectedContracts) {
      const mContract = getEliteVisualMarker(c.archetype, c.isBoss, 300, DEFAULT_DEFENSE_LINE_Y, undefined, c.kind);
      expect(mContract).not.toBeNull();
      expect(mContract!.rimColor, `${c.archetype} rimColor preserved`).toBe(c.rim);
      expect(mContract!.accentColor, `${c.archetype} accentColor preserved`).toBe(c.accent);

      for (const pos of testPositions) {
        const asher = makeEliteAsher({
          archetype: c.archetype,
          isBoss: c.isBoss,
          kind: c.kind,
          formIndex: c.isBoss ? 1 : 0,
          x: pos.x,
          y: pos.y,
          radius: c.isBoss ? 34 : 20,
        });
        const marker = getEliteVisualMarker(c.archetype, c.isBoss, pos.y, DEFENSE_LINE_Y, undefined, c.kind)!;
        const expectedBracketAlpha = 0.72 + 0.26 * marker.threatUrgency;

        // 2a. WebGL fast path: ZERO strokePath, exact 0x0d1015@0.88 backing (+2.0px) painted before every colored line
        const webglGfx = new RecordingGraphics();
        s.drawAsher(webglGfx, asher, pos.x, pos.y, 1, 'elite', true);
        expect(webglGfx.strokePathCalls, `${c.archetype} (${pos.label}) WebGL emits 0 strokePath`).toBe(0);

        const allSegs = reconstructSegmentsFromTriangles(webglGfx.triangles);
        const bracketFgSegs = allSegs.filter(
          (seg) =>
            seg.color === marker.rimColor &&
            Math.abs(seg.alpha - expectedBracketAlpha) < 1e-4 &&
            Math.abs(seg.width - c.bracketW) < 0.15,
        );
        const chevronFgSegs = allSegs.filter(
          (seg) =>
            seg.color === marker.accentColor &&
            Math.abs(seg.alpha - 0.92) < 1e-4 &&
            Math.abs(seg.width - 1.8) < 0.15,
        );

        expect(bracketFgSegs.length, `${c.archetype} (${pos.label}) emits 8 corner bracket lines`).toBe(8);
        expect(chevronFgSegs.length, `${c.archetype} (${pos.label}) emits 2 prow chevron lines`).toBe(2);

        // Verify every corner bracket & prow chevron line has matching 0x0d1015 @ 0.88 (+2.0px) backing painted strictly before it
        let bracketBack: { readonly color: number; readonly alpha: number } | null = null;
        for (const fg of bracketFgSegs) {
          const bk = findMatchingBackingSegment(allSegs, fg, 0x0d1015, 2.0);
          if (bk !== null) {
            expect(bk.alpha, `${c.archetype} bracket backing alpha`).toBeCloseTo(0.88, 4);
            bracketBack = { color: bk.color, alpha: bk.alpha };
          } else {
            bracketBack = null;
            break;
          }
        }
        let chevronBack: { readonly color: number; readonly alpha: number } | null = null;
        for (const fg of chevronFgSegs) {
          const bk = findMatchingBackingSegment(allSegs, fg, 0x0d1015, 2.0);
          if (bk !== null) {
            expect(bk.alpha, `${c.archetype} prow chevron backing alpha`).toBeCloseTo(0.88, 4);
            expect(bk.width, `${c.archetype} prow chevron backing width 3.8px`).toBeCloseTo(3.8, 2);
            chevronBack = { color: bk.color, alpha: bk.alpha };
          } else {
            chevronBack = null;
            break;
          }
        }

        // Exact WCAG 1.4.11 float & 8-bit contrast check over bare + 1x/2x ON/OFF Bulwark aura (at rendered alpha AND worst-case 0.72 floor)
        const bracketRes = computeStrokeCrOverAuraMatrix(marker.rimColor, expectedBracketAlpha, bracketBack, auraPhases);
        const bracketFloorRes = computeStrokeCrOverAuraMatrix(marker.rimColor, 0.72, bracketBack, auraPhases);
        const chevronRes = computeStrokeCrOverAuraMatrix(marker.accentColor, 0.92, chevronBack, auraPhases);

        expect(bracketBack, `${c.archetype} (${pos.label}) must emit 0x0d1015@0.88 backing under all 8 corner brackets`).not.toBeNull();
        expect(chevronBack, `${c.archetype} (${pos.label}) must emit 0x0d1015@0.88 backing under both prow chevron lines`).not.toBeNull();

        expect(
          bracketRes.minFloat,
          `${c.archetype} (${pos.label}) bracket float CR=${bracketRes.minFloat.toFixed(3)} at ${bracketRes.worstCaseLabel} >= 3.8`,
        ).toBeGreaterThanOrEqual(3.8);
        expect(
          bracketRes.min8Bit,
          `${c.archetype} (${pos.label}) bracket 8-bit CR=${bracketRes.min8Bit.toFixed(3)} at ${bracketRes.worstCaseLabel} >= 3.8`,
        ).toBeGreaterThanOrEqual(3.8);
        expect(
          bracketFloorRes.minFloat,
          `${c.archetype} floor(@0.72) bracket float CR=${bracketFloorRes.minFloat.toFixed(3)} at ${bracketFloorRes.worstCaseLabel} >= 3.8`,
        ).toBeGreaterThanOrEqual(3.8);
        expect(
          bracketFloorRes.min8Bit,
          `${c.archetype} floor(@0.72) bracket 8-bit CR=${bracketFloorRes.min8Bit.toFixed(3)} at ${bracketFloorRes.worstCaseLabel} >= 3.8`,
        ).toBeGreaterThanOrEqual(3.8);
        expect(
          chevronRes.minFloat,
          `${c.archetype} (${pos.label}) prow chevron float CR=${chevronRes.minFloat.toFixed(3)} at ${chevronRes.worstCaseLabel} >= 3.8`,
        ).toBeGreaterThanOrEqual(3.8);
        expect(
          chevronRes.min8Bit,
          `${c.archetype} (${pos.label}) prow chevron 8-bit CR=${chevronRes.min8Bit.toFixed(3)} at ${chevronRes.worstCaseLabel} >= 3.8`,
        ).toBeGreaterThanOrEqual(3.8);

        // 2b. Canvas2D fallback parity:
        // - Boss (warden) keeps strokePath with dark 0x0d1015 @ 0.88 strokes strictly before foreground strokes.
        // - Non-Boss elites route through Commit 14 highway-clipped Canvas2D quads (fillThickLineFast -> fillPath),
        //   preserving 0x0d1015 @ 0.88 (+2.0px) dark backing quads strictly before foreground quads.
        const fallbackGfx = createCanvas2DFallbackGraphics();
        s.drawAsher(fallbackGfx, asher, pos.x, pos.y, 1, 'elite', true);
        if (c.isBoss) {
          const fbBracketBack = fallbackGfx.strokes.find(
            (st) => st.color === 0x0d1015 && Math.abs(st.alpha - 0.88) < 1e-4 && Math.abs(st.width - (c.bracketW + 2.0)) < 0.05,
          );
          const fbBracketFg = fallbackGfx.strokes.find(
            (st) => st.color === marker.rimColor && Math.abs(st.alpha - expectedBracketAlpha) < 1e-4 && Math.abs(st.width - c.bracketW) < 0.05,
          );
          const fbChevBack = fallbackGfx.strokes.find(
            (st) => st.color === 0x0d1015 && Math.abs(st.alpha - 0.88) < 1e-4 && Math.abs(st.width - 3.8) < 0.05 && st.points.length === 3,
          );
          const fbChevFg = fallbackGfx.strokes.find(
            (st) => st.color === marker.accentColor && Math.abs(st.alpha - 0.92) < 1e-4 && Math.abs(st.width - 1.8) < 0.05 && st.points.length === 3,
          );
          expect(fbBracketBack, `${c.archetype} Canvas2D bracket backing stroke`).toBeDefined();
          expect(fbBracketFg, `${c.archetype} Canvas2D bracket foreground stroke`).toBeDefined();
          expect(fbBracketBack!.order).toBeLessThan(fbBracketFg!.order);
          expect(fbChevBack, `${c.archetype} Canvas2D chevron backing stroke`).toBeDefined();
          expect(fbChevFg, `${c.archetype} Canvas2D chevron foreground stroke`).toBeDefined();
          expect(fbChevBack!.order).toBeLessThan(fbChevFg!.order);
        } else {
          const fbQuadSegs: ReconstructedSegment[] = fallbackGfx.fills
            .filter((f) => f.points.length === 4)
            .map((f) => {
              const p0 = f.points[0]!;
              const p1 = f.points[1]!;
              const p2 = f.points[2]!;
              return {
                firstOrder: f.order,
                lastOrder: f.order,
                midX: (p0[0] + p2[0]) * 0.5,
                midY: (p0[1] + p2[1]) * 0.5,
                length: Math.hypot(p1[0] - p0[0], p1[1] - p0[1]),
                width: Math.hypot(p2[0] - p1[0], p2[1] - p1[1]),
                color: f.color,
                alpha: f.alpha,
              };
            });
          const fbBracketFgs = fbQuadSegs.filter(
            (seg) =>
              seg.color === marker.rimColor &&
              Math.abs(seg.alpha - expectedBracketAlpha) < 1e-4 &&
              Math.abs(seg.width - c.bracketW) < 0.15,
          );
          const fbChevFgs = fbQuadSegs.filter(
            (seg) =>
              seg.color === marker.accentColor &&
              Math.abs(seg.alpha - 0.92) < 1e-4 &&
              Math.abs(seg.width - 1.8) < 0.15,
          );
          expect(fbBracketFgs.length, `${c.archetype} Canvas2D emits 8 clipped bracket quads`).toBe(8);
          expect(fbChevFgs.length, `${c.archetype} Canvas2D emits 2 clipped chevron quads`).toBe(2);
          for (const fg of fbBracketFgs) {
            const bk = findMatchingBackingSegment(fbQuadSegs, fg, 0x0d1015, 2.0);
            expect(bk, `${c.archetype} Canvas2D bracket clipped backing quad`).not.toBeNull();
            expect(bk!.alpha).toBeCloseTo(0.88, 4);
          }
          for (const fg of fbChevFgs) {
            const bk = findMatchingBackingSegment(fbQuadSegs, fg, 0x0d1015, 2.0);
            expect(bk, `${c.archetype} Canvas2D chevron clipped backing quad`).not.toBeNull();
            expect(bk!.alpha).toBeCloseTo(0.88, 4);
          }
        }
      }
    }

    // 3. Highway clip integrity: elite near left/right walls never leaks backing triangles outside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y]
    for (const wallX of [ROAD_LEFT + 6, ROAD_RIGHT - 6]) {
      const clipGfx = new RecordingGraphics();
      const edgeElite = makeEliteAsher({ archetype: 'splitter', kind: 'splitter', x: wallX, y: 260, radius: 22 });
      s.drawAsher(clipGfx, edgeElite, wallX, 260, 1, 'elite', true);
      const backTris = clipGfx.triangles.filter((t) => t.color === 0x0d1015 && Math.abs(t.alpha - 0.88) < 1e-4);
      expect(backTris.length).toBeGreaterThan(0);
      for (const tri of backTris) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
        }
        for (const vy of [tri.y0, tri.y1, tri.y2]) {
          expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-3);
          expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);
        }
      }
    }

    s.events.emit('shutdown');
  });

  it('[R43-J2 · P1] backs PhaserDamageNumberRenderer #FF6B2B crit guide tick, X-slash arms, and corner gleams with 0x0e1116@0.88*alpha (+2.0px) on WebGL & Canvas2D so all achieve >= 4.1:1 over bare/1x/2x Bulwark aura while keeping #FF6B2B intact', () => {
    expect(PALETTE.damageNumber.critAccent).toBe('#FF6B2B');
    const COLOR_STROKE = 0x0e1116;
    const COLOR_CRIT_ACCENT = 0xff6b2b;
    const COLOR_CRIT_GOLD = 0xffe066;
    const auraPhases = buildAuraPhases();

    // 1. WebGL fast path (fillTriangle present): ZERO strokePath on both baseGfx & critGfx
    for (const flashIntensity of [0, 1] as const) {
      const mock = createDamageRendererMockScene(true);
      const renderer = new PhaserDamageNumberRenderer(mock.scene, 4);
      const critItem = makeCritDamageItem({ alpha: 1, slashAlpha: 1 });
      renderer.render([critItem], [], flashIntensity);

      expect(mock.baseGfx.strokePathCalls, `baseGfx WebGL flash=${flashIntensity}: 0 strokePath`).toBe(0);
      expect(mock.critGfx.strokePathCalls, `critGfx WebGL flash=${flashIntensity}: 0 strokePath`).toBe(0);

      // 1a. baseGfx: guide tick (0xff6b2b@0.78, w=1.8), X-slash arm 1 (0xffe066@0.85, w=2.8), X-slash arm 2 (0xff6b2b@0.82, w=2.4)
      const baseSegs = reconstructSegmentsFromTriangles(mock.baseGfx.triangles);
      const guideFg = baseSegs.find(
        (seg) => seg.color === COLOR_CRIT_ACCENT && Math.abs(seg.alpha - 0.78) < 1e-4 && Math.abs(seg.width - 1.8) < 0.1,
      );
      const arm1Fg = baseSegs.find(
        (seg) => seg.color === COLOR_CRIT_GOLD && Math.abs(seg.alpha - 0.85) < 1e-4 && Math.abs(seg.width - 2.8) < 0.1,
      );
      const arm2Fg = baseSegs.find(
        (seg) => seg.color === COLOR_CRIT_ACCENT && Math.abs(seg.alpha - 0.82) < 1e-4 && Math.abs(seg.width - 2.4) < 0.1,
      );

      expect(guideFg, 'guide tick foreground rendered').toBeDefined();
      expect(arm1Fg, 'X-slash arm 1 (gold) rendered').toBeDefined();
      expect(arm2Fg, 'X-slash arm 2 (#FF6B2B) rendered').toBeDefined();

      const guideBk = findMatchingBackingSegment(baseSegs, guideFg!, COLOR_STROKE, 2.0);
      const arm1Bk = findMatchingBackingSegment(baseSegs, arm1Fg!, COLOR_STROKE, 2.0);
      const arm2Bk = findMatchingBackingSegment(baseSegs, arm2Fg!, COLOR_STROKE, 2.0);

      // Both X-slash backing arms must paint before BOTH colored X-slash arms so arm 2's backing never cuts across gold arm 1
      if (arm1Bk !== null && arm2Bk !== null) {
        expect(arm2Bk.lastOrder, 'arm 2 backing painted before arm 1 gold foreground').toBeLessThan(arm1Fg!.firstOrder);
      }

      // 1b. critGfx: top-right corner gleam (0xffe066@0.88, w=1.6) & bottom-left corner gleam (0xff6b2b@0.88, w=1.6)
      // Filter critGfx segments after the chamfered plate (6 fill tris + 16 border tris + 2 energy bar tris = 24 tris)
      const critTailTris = mock.critGfx.triangles.slice(24);
      const critTailSegs = reconstructSegmentsFromTriangles(critTailTris);
      const gleamTrFg = critTailSegs.find(
        (seg) => seg.color === COLOR_CRIT_GOLD && Math.abs(seg.alpha - 0.88) < 1e-4 && Math.abs(seg.width - 1.6) < 0.1,
      );
      const gleamBlFg = critTailSegs.find(
        (seg) => seg.color === COLOR_CRIT_ACCENT && Math.abs(seg.alpha - 0.88) < 1e-4 && Math.abs(seg.width - 1.6) < 0.1,
      );

      expect(gleamTrFg, 'top-right gold corner gleam rendered').toBeDefined();
      expect(gleamBlFg, 'bottom-left #FF6B2B corner gleam rendered').toBeDefined();

      const gleamTrBk = findMatchingBackingSegment(critTailSegs, gleamTrFg!, COLOR_STROKE, 2.0);
      const gleamBlBk = findMatchingBackingSegment(critTailSegs, gleamBlFg!, COLOR_STROKE, 2.0);

      const checks = [
        { label: 'guide-tick #FF6B2B@0.78', fg: guideFg!, bk: guideBk, minCr: 4.1 },
        { label: 'X-slash arm1 #FFE066@0.85', fg: arm1Fg!, bk: arm1Bk, minCr: 4.1 },
        { label: 'X-slash arm2 #FF6B2B@0.82', fg: arm2Fg!, bk: arm2Bk, minCr: 4.1 },
        { label: 'corner-gleam TR #FFE066@0.88', fg: gleamTrFg!, bk: gleamTrBk, minCr: 4.1 },
        { label: 'corner-gleam BL #FF6B2B@0.88', fg: gleamBlFg!, bk: gleamBlBk, minCr: 4.1 },
      ] as const;

      for (const ch of checks) {
        expect(ch.bk, `${ch.label} (flash=${flashIntensity}): missing 0x0e1116@0.88 (+2.0px) backing`).not.toBeNull();
        expect(ch.bk!.alpha, `${ch.label}: backing alpha = 0.88`).toBeCloseTo(0.88, 4);
        const res = computeStrokeCrOverAuraMatrix(
          ch.fg.color,
          ch.fg.alpha,
          ch.bk !== null ? { color: ch.bk.color, alpha: ch.bk.alpha } : null,
          auraPhases,
        );
        expect(
          res.minFloat,
          `${ch.label} float CR=${res.minFloat.toFixed(3)} at ${res.worstCaseLabel} >= ${ch.minCr}`,
        ).toBeGreaterThanOrEqual(ch.minCr);
        expect(
          res.min8Bit,
          `${ch.label} 8-bit CR=${res.min8Bit.toFixed(3)} at ${res.worstCaseLabel} >= ${ch.minCr}`,
        ).toBeGreaterThanOrEqual(ch.minCr);
      }

      // 1c. Pending frame-0 impact slashes also scale backing alpha linearly with slash.alpha
      const pending: PendingImpactSlash = {
        id: 702,
        originX: 200,
        originY: 360,
        targetX: 250,
        targetY: 310,
        alpha: 0.5,
      };
      renderer.render([], [pending], flashIntensity);
      const pendingSegs = reconstructSegmentsFromTriangles(mock.baseGfx.triangles);
      const pendingGuideFg = pendingSegs.find(
        (seg) => seg.color === COLOR_CRIT_ACCENT && Math.abs(seg.alpha - 0.5 * 0.78) < 1e-4,
      );
      expect(pendingGuideFg, 'pending slash guide tick rendered').toBeDefined();
      const pendingGuideBk = findMatchingBackingSegment(pendingSegs, pendingGuideFg!, COLOR_STROKE, 2.0);
      expect(pendingGuideBk, 'pending slash guide tick has scaled dark backing').not.toBeNull();
      expect(pendingGuideBk!.alpha).toBeCloseTo(0.5 * 0.88, 4);

      renderer.destroy();
    }

    // 2. Canvas2D fallback path (no fillTriangle): backing strokes precede foreground strokes on baseGfx & critGfx
    const fbMock = createDamageRendererMockScene(false);
    const fbRenderer = new PhaserDamageNumberRenderer(fbMock.scene, 4);
    fbRenderer.render([makeCritDamageItem({ alpha: 1, slashAlpha: 1 })], [], 0);

    const fbGuideFg = fbMock.baseGfx.strokes.find((st) => st.color === COLOR_CRIT_ACCENT && Math.abs(st.width - 1.8) < 0.05);
    const fbGuideBk = fbMock.baseGfx.strokes.find((st) => st.color === COLOR_STROKE && Math.abs(st.width - 3.8) < 0.05);
    const fbArm2Fg = fbMock.baseGfx.strokes.find((st) => st.color === COLOR_CRIT_ACCENT && Math.abs(st.width - 2.4) < 0.05);
    const fbArm2Bk = fbMock.baseGfx.strokes.find((st) => st.color === COLOR_STROKE && Math.abs(st.width - 4.4) < 0.05);
    const fbBlFg = fbMock.critGfx.strokes.find((st) => st.color === COLOR_CRIT_ACCENT && Math.abs(st.width - 1.6) < 0.05);
    const fbBlBk = fbMock.critGfx.strokes.find(
      (st) =>
        st.color === COLOR_STROKE &&
        Math.abs(st.width - 3.6) < 0.05 &&
        fbBlFg !== undefined &&
        st.order < fbBlFg.order,
    );

    expect(fbGuideFg).toBeDefined();
    expect(fbGuideBk).toBeDefined();
    expect(fbGuideBk!.order).toBeLessThan(fbGuideFg!.order);
    expect(fbGuideBk!.alpha).toBeCloseTo(0.88, 4);
    expect(fbArm2Fg).toBeDefined();
    expect(fbArm2Bk).toBeDefined();
    expect(fbArm2Bk!.order).toBeLessThan(fbArm2Fg!.order);
    expect(fbArm2Bk!.alpha).toBeCloseTo(0.88, 4);
    expect(fbBlFg).toBeDefined();
    expect(fbBlBk).toBeDefined();
    expect(fbBlBk!.order).toBeLessThan(fbBlFg!.order);
    expect(fbBlBk!.alpha).toBeCloseTo(0.88, 4);

    fbRenderer.destroy();
  });

  it('[R43-J5 · P2] raises aim sightline dark backing alpha from 0.55 to 0.85 (WebGL & Canvas2D) so back/bg >= 4.70:1 and all sightline states achieve >= 3.9:1 (float & 8-bit) over #bc8025 defense hazard stripe', () => {
    const { s, worldGfx } = createSceneHarness();
    s.aimX = 270;
    s.aimY = 360;
    s.sim.turret.aimAngle = -Math.PI / 2;
    s.renderInterp.snap(s.sim);

    const SIGHT_BACKING_HEX = 0x0d1015;
    const states = [
      {
        label: 'overheated',
        overheated: true,
        pointerDownLeft: false,
        hasLiveAsher: false,
        flashEnabled: false,
        flashIntensity: 0,
        expectedColor: 0xf87171,
        expectedAlpha: 0.78,
      },
      {
        label: 'standby',
        overheated: false,
        pointerDownLeft: false,
        hasLiveAsher: false,
        flashEnabled: false,
        flashIntensity: 0,
        expectedColor: 0x60a5fa,
        expectedAlpha: 0.72,
      },
      {
        label: 'firing-Flash-OFF',
        overheated: false,
        pointerDownLeft: true,
        hasLiveAsher: false,
        flashEnabled: false,
        flashIntensity: 0,
        expectedColor: 0xf0ba45,
        expectedAlpha: 0.58,
      },
      {
        label: 'firing-Flash-ON',
        overheated: false,
        pointerDownLeft: true,
        hasLiveAsher: false,
        flashEnabled: true,
        flashIntensity: 1.0,
        expectedColor: 0xfde047,
        expectedAlpha: 0.58,
      },
      {
        label: 'autoFire',
        overheated: false,
        pointerDownLeft: false,
        hasLiveAsher: true,
        flashEnabled: false,
        flashIntensity: 0,
        expectedColor: 0xe2e8f0,
        expectedAlpha: 0.48,
      },
    ] as const;

    for (const st of states) {
      s.sim.turret.overheated = st.overheated;
      s.sim.turret.heat = st.overheated ? s.sim.turret.spec.maxHeat : 0;
      s.pointerDownLeft = st.pointerDownLeft;
      s.sim.ashers = st.hasLiveAsher
        ? [makeEliteAsher({ id: 910, archetype: 'crawler', kind: 'crawler', x: 180, y: 300, armor: 0 })]
        : [];
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: st.flashEnabled,
        flashIntensity: st.flashIntensity,
      };

      // 1. WebGL fast path: ZERO strokePath, exact 3.2px backing & 1.5px foreground count parity, backing alpha === 0.85
      worldGfx.clear();
      s.renderWorld(1);
      expect(worldGfx.strokePathCalls, `${st.label} WebGL sightline emits 0 strokePath`).toBe(0);

      const bandTris = worldGfx.triangles.filter((tri) => {
        const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
        const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
        return Math.abs(cx - 270) < 3 && cy > 460 && cy < 740;
      });
      const backTris = bandTris.filter((tri) => tri.color === SIGHT_BACKING_HEX);
      const fgTris = bandTris.filter((tri) => tri.color !== SIGHT_BACKING_HEX);

      expect(backTris.length, `${st.label}: backing dash tris emitted`).toBeGreaterThanOrEqual(20);
      expect(fgTris.length, `${st.label}: foreground tris match backing tris`).toBe(backTris.length);

      const actualBackAlpha = backTris[0]!.alpha;
      const actualFgColor = fgTris[0]!.color;
      const actualFgAlpha = fgTris[0]!.alpha;

      expect(actualFgColor, `${st.label}: foreground hex`).toBe(st.expectedColor);
      expect(actualFgAlpha, `${st.label}: foreground alpha`).toBeCloseTo(st.expectedAlpha, 4);
      expect(actualBackAlpha, `${st.label}: backing alpha raised to 0.85`).toBeCloseTo(0.85, 4);

      const backWidth =
        Math.max(backTris[0]!.x0, backTris[0]!.x1, backTris[0]!.x2) -
        Math.min(backTris[0]!.x0, backTris[0]!.x1, backTris[0]!.x2);
      const fgWidth =
        Math.max(fgTris[0]!.x0, fgTris[0]!.x1, fgTris[0]!.x2) -
        Math.min(fgTris[0]!.x0, fgTris[0]!.x1, fgTris[0]!.x2);
      expect(backWidth, `${st.label}: backing width 3.2px`).toBeCloseTo(3.2, 2);
      expect(fgWidth, `${st.label}: foreground width 1.5px`).toBeCloseTo(1.5, 2);

      // Exact WCAG 1.4.11 float & 8-bit contrast over #bc8025 defense hazard stripe
      const mHazard = computeBackedMetricsOverSurface(
        actualFgColor,
        actualFgAlpha,
        SIGHT_BACKING_HEX,
        actualBackAlpha,
        SURFACE_HAZARD_STRIPE,
      );
      expect(
        mHazard.backVsBgFloat,
        `${st.label}: back/bg float CR=${mHazard.backVsBgFloat.toFixed(3)} over #bc8025 >= 4.70`,
      ).toBeGreaterThanOrEqual(4.7);
      expect(
        mHazard.backVsBg8Bit,
        `${st.label}: back/bg 8-bit CR=${mHazard.backVsBg8Bit.toFixed(3)} over #bc8025 >= 4.70`,
      ).toBeGreaterThanOrEqual(4.7);
      expect(
        mHazard.fgVsBackFloat,
        `${st.label}: fg/back float CR=${mHazard.fgVsBackFloat.toFixed(3)} over #bc8025 >= 3.9`,
      ).toBeGreaterThanOrEqual(3.9);
      expect(
        mHazard.fgVsBack8Bit,
        `${st.label}: fg/back 8-bit CR=${mHazard.fgVsBack8Bit.toFixed(3)} over #bc8025 >= 3.9`,
      ).toBeGreaterThanOrEqual(3.9);

      // Also stays strictly >= 4.0:1 over center ochre stripe (#685434)
      const mStripe = computeBackedMetricsOverSurface(
        actualFgColor,
        actualFgAlpha,
        SIGHT_BACKING_HEX,
        actualBackAlpha,
        SURFACE_CENTER_STRIPE,
      );
      expect(mStripe.fgVsBackFloat).toBeGreaterThanOrEqual(4.0);
      expect(mStripe.fgVsBack8Bit).toBeGreaterThanOrEqual(4.0);
    }

    // 2. Canvas2D fallback path: 3.2px 0x0d1015@0.85 backing stroke precedes 1.5px foreground stroke
    const fbWorldGfx = createCanvas2DFallbackGraphics();
    s.worldGfx = fbWorldGfx;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.pointerDownLeft = false;
    s.sim.ashers = [];
    s.renderWorld(1);

    const fbSightBack = fbWorldGfx.strokes.find(
      (st) => st.color === SIGHT_BACKING_HEX && Math.abs(st.width - 3.2) < 0.05 && Math.abs(st.alpha - 0.85) < 1e-4,
    );
    const fbSightFg = fbWorldGfx.strokes.find(
      (st) => st.color === 0x60a5fa && Math.abs(st.width - 1.5) < 0.05 && Math.abs(st.alpha - 0.72) < 1e-4,
    );
    expect(fbSightBack, 'Canvas2D sightline emits 3.2px 0x0d1015@0.85 backing stroke').toBeDefined();
    expect(fbSightFg, 'Canvas2D sightline emits 1.5px 0x60a5fa@0.72 foreground stroke').toBeDefined();
    expect(fbSightBack!.order).toBeLessThan(fbSightFg!.order);

    s.events.emit('shutdown');
  });
});

// ---------------------------------------------------------------------------
// P1-3: Boss Telegraph Visual Grammar & Dark-Backed Readability Unification
// ---------------------------------------------------------------------------

const SURFACE_BULWARK_2X = 0x416674;
const TELEGRAPH_BACKING_HEX = 0x0d1015;
const TELEGRAPH_SURFACES = [
  { label: '#685434-centerline', hex: SURFACE_CENTER_STRIPE },
  { label: '#bc8025-hazard', hex: SURFACE_HAZARD_STRIPE },
  { label: '#416674-2x-bulwark', hex: SURFACE_BULWARK_2X },
  { label: '#25282f-asphalt', hex: 0x25282f },
] as const;

const SEVEN_FLASH_TIERS = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

function lerpHexRef(c1: number, c2: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const r1 = (c1 >> 16) & 0xff;
  const g1 = (c1 >> 8) & 0xff;
  const b1 = c1 & 0xff;
  const r2 = (c2 >> 16) & 0xff;
  const g2 = (c2 >> 8) & 0xff;
  const b2 = c2 & 0xff;
  return (
    (Math.round(r1 + (r2 - r1) * k) << 16) |
    (Math.round(g1 + (g2 - g1) * k) << 8) |
    Math.round(b1 + (b2 - b1) * k)
  );
}

function makeBossAsherForTelegraph(overrides: Partial<Asher>): Asher {
  return {
    id: 5101,
    kind: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    archetype: 'warden',
    x: 270,
    y: 260,
    vx: 0,
    vy: 28,
    radius: 38,
    hp: 900,
    maxHp: 900,
    shield: 0,
    maxShield: 0,
    armor: 14,
    hardness: 0.85,
    speed: 28,
    contactDamage: 34,
    reward: 90,
    isBoss: true,
    entranceComplete: true,
    formIndex: 3,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-ironspine',
    escortAuraRadius: 0,
    ...overrides,
  };
}

describe('P1-3: Boss Telegraph Visual Grammar & Dark-Backed Readability Unification', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '?tide=5&seed=5103' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v);
        },
        removeItem: (k: string) => {
          storage.delete(k);
        },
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

  it('[P1-3.1] backs all 3 lunge_surge downward chevrons with 5.0px 0x0d1015@0.86 (WebGL 0 strokePath & miter-free inset Canvas2D), smooths chargeColor by teleFlashIntensity, achieves >= 4.0:1 over #685434/#bc8025/#416674 & strict 7-tier float/8-bit monotonicity', () => {
    const auraPhases = buildAuraPhases();
    const { s } = createSceneHarness();

    // 1. WebGL fast path across teleProgress = 0, 0.5, 1.0 and all 7 Flash tiers
    for (const [ticksLeft, totalTicks] of [
      [50, 50],
      [25, 50],
      [0, 50],
    ] as const) {
      const teleProgress = 1 - ticksLeft / totalTicks;
      const expectedFlashColor = lerpHexRef(0xfb923c, 0xf87171, 0.35 + teleProgress * 0.65);
      const prevLumByChevronSurface = new Map<string, { f: number; b8: number }>();

      let color0 = 0;
      let color1 = 0;
      let color100 = 0;

      for (const tier of SEVEN_FLASH_TIERS) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        s.visualTimeMs = 180;
        const boss = makeBossAsherForTelegraph({
          x: 270,
          y: 260,
          radius: 38,
          formIndex: 3,
          telegraphKind: 'lunge_surge',
          telegraphTicksLeft: ticksLeft,
          telegraphTotalTicks: totalTicks,
        });
        const r = computeBossVisualRadius(boss.radius);
        const interruptArcR = r + 24;

        const webglGfx = new RecordingGraphics();
        s.drawAsher(webglGfx, boss, boss.x, boss.y, 1, 'elite', true);
        expect(webglGfx.strokePathCalls, `lunge_surge prog=${teleProgress} ${tier.label}: 0 WebGL strokePath`).toBe(0);

        const expectedColor =
          tier.flashIntensity > 0 ? lerpHexRef(0xe87a3e, expectedFlashColor, tier.flashIntensity) : 0xe87a3e;
        if (tier.flashIntensity === 0) color0 = expectedColor;
        if (tier.flashIntensity === 0.01) color1 = expectedColor;
        if (tier.flashIntensity === 1.0) color100 = expectedColor;

        const allSegs = reconstructSegmentsFromTriangles(webglGfx.triangles);
        const chevFgSegs = allSegs.filter(
          (seg) =>
            seg.color === expectedColor &&
            Math.abs(seg.width - 2.8) < 0.15 &&
            seg.midY >= boss.y + interruptArcR + 8,
        );
        expect(
          chevFgSegs.length,
          `lunge_surge prog=${teleProgress} ${tier.label}: 3 chevrons x 2 arms = 6 foreground segments`,
        ).toBe(6);

        // Verify paired 5.0px 0x0d1015@0.86 backing painted strictly BEFORE both foreground arms of every chevron
        for (let c = 0; c < 3; c += 1) {
          const cyChev = boss.y + interruptArcR + 18 + c * 18;
          const armFgs = chevFgSegs.filter((seg) => Math.abs(seg.midY - (cyChev - 2)) < 2.0);
          expect(armFgs.length, `prog=${teleProgress} ${tier.label} chevron ${c}: 2 fg arms`).toBe(2);
          const armBks = armFgs.map((fg) => findMatchingBackingSegment(allSegs, fg, TELEGRAPH_BACKING_HEX, 2.2));
          for (const bk of armBks) {
            expect(bk, `prog=${teleProgress} ${tier.label} chevron ${c}: missing 5.0px 0x0d1015 backing`).not.toBeNull();
            expect(bk!.width).toBeCloseTo(5.0, 2);
            expect(bk!.alpha).toBeCloseTo(0.86, 4);
          }
          // Both backing arms must paint before BOTH foreground arms (zero apex self-occlusion)
          const maxBackOrder = Math.max(armBks[0]!.lastOrder, armBks[1]!.lastOrder);
          const minFgOrder = Math.min(armFgs[0]!.firstOrder, armFgs[1]!.firstOrder);
          expect(maxBackOrder, `chevron ${c}: both backing arms precede both fg arms`).toBeLessThan(minFgOrder);

          const fg = armFgs[0]!;
          const bk = armBks[0]!;

          // WCAG CR >= 4.0:1 (float & 8-bit) over #685434, #bc8025, #416674, #25282f + 7-tier monotonicity
          for (const surf of TELEGRAPH_SURFACES) {
            const m = computeBackedMetricsOverSurface(fg.color, fg.alpha, bk.color, bk.alpha, surf.hex);
            expect(
              m.fgVsBackFloat,
              `lunge c=${c} prog=${teleProgress} ${tier.label} ${surf.label} float CR=${m.fgVsBackFloat.toFixed(3)} >= 4.0`,
            ).toBeGreaterThanOrEqual(4.0);
            expect(
              m.fgVsBack8Bit,
              `lunge c=${c} prog=${teleProgress} ${tier.label} ${surf.label} 8-bit CR=${m.fgVsBack8Bit.toFixed(3)} >= 4.0`,
            ).toBeGreaterThanOrEqual(4.0);
            if (surf.hex === SURFACE_HAZARD_STRIPE) {
              expect(m.backVsBgFloat).toBeGreaterThanOrEqual(4.5);
              expect(m.backVsBg8Bit).toBeGreaterThanOrEqual(4.5);
            }
            const key = `${c}:${surf.label}`;
            const prev = prevLumByChevronSurface.get(key);
            if (prev !== undefined) {
              expect(
                m.fgLumFloat,
                `lunge c=${c} prog=${teleProgress} ${surf.label} float lum monotonic at ${tier.label}`,
              ).toBeGreaterThanOrEqual(prev.f - 1e-9);
              expect(
                m.fgLum8Bit,
                `lunge c=${c} prog=${teleProgress} ${surf.label} 8-bit lum monotonic at ${tier.label}`,
              ).toBeGreaterThanOrEqual(prev.b8 - 1e-9);
            }
            prevLumByChevronSurface.set(key, { f: m.fgLumFloat, b8: m.fgLum8Bit });
          }

          // Bare + 1x/2x Bulwark aura matrix check
          const auraRes = computeStrokeCrOverAuraMatrix(
            fg.color,
            fg.alpha,
            { color: bk.color, alpha: bk.alpha },
            auraPhases,
          );
          expect(auraRes.minFloat).toBeGreaterThanOrEqual(4.0);
          expect(auraRes.min8Bit).toBeGreaterThanOrEqual(4.0);
        }
      }

      // Smooth interpolation check: 1% color sits strictly near 0% (0xe87a3e), NOT jumping to 100% flash color
      expect(color0).toBe(0xe87a3e);
      expect(color100).toBe(expectedFlashColor);
      const rDiff01 = Math.abs(((color1 >> 16) & 0xff) - ((color0 >> 16) & 0xff));
      const gDiff01 = Math.abs(((color1 >> 8) & 0xff) - ((color0 >> 8) & 0xff));
      const bDiff01 = Math.abs((color1 & 0xff) - (color0 & 0xff));
      expect(rDiff01).toBeLessThanOrEqual(2);
      expect(gDiff01).toBeLessThanOrEqual(2);
      expect(bDiff01).toBeLessThanOrEqual(2);
    }

    // 2. Flash-OFF strictly time-invariant across visualTimeMs
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    const offSnapshots: Array<{ color: number; alpha: number }> = [];
    for (const tMs of [0, 140, 273, 546]) {
      s.visualTimeMs = tMs;
      const g = new RecordingGraphics();
      const b = makeBossAsherForTelegraph({
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 25,
        telegraphTotalTicks: 50,
      });
      s.drawAsher(g, b, b.x, b.y, 1, 'elite', true);
      const seg = reconstructSegmentsFromTriangles(g.triangles).find(
        (segItem) => segItem.color === 0xe87a3e && Math.abs(segItem.width - 2.8) < 0.15,
      );
      expect(seg).toBeDefined();
      offSnapshots.push({ color: seg!.color, alpha: seg!.alpha });
    }
    for (let i = 1; i < offSnapshots.length; i += 1) {
      expect(offSnapshots[i]!.color).toBe(offSnapshots[0]!.color);
      expect(offSnapshots[i]!.alpha).toBe(offSnapshots[0]!.alpha);
    }

    // 3. Canvas2D fallback: separate 2-point miter-free segments, backing before foreground, inset clip by 2.5px, zero overhang
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    const c2dMid = createCanvas2DFallbackGraphics();
    const midBoss = makeBossAsherForTelegraph({
      x: 270,
      y: 260,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 25,
      telegraphTotalTicks: 50,
    });
    s.drawAsher(c2dMid, midBoss, 270, 260, 1, 'elite', true);
    const midBackStrokes = c2dMid.strokes.filter(
      (st) => st.color === TELEGRAPH_BACKING_HEX && Math.abs(st.width - 5.0) < 0.05 && Math.abs(st.alpha - 0.86) < 1e-4,
    );
    const midFgStrokes = c2dMid.strokes.filter(
      (st) => Math.abs(st.width - 2.8) < 0.05 && st.color !== TELEGRAPH_BACKING_HEX,
    );
    expect(midBackStrokes.length, 'Canvas2D mid-road emits 6 miter-free 5.0px backing arms').toBe(6);
    expect(midFgStrokes.length, 'Canvas2D mid-road emits 6 miter-free 2.8px foreground arms').toBe(6);
    for (const st of [...midBackStrokes, ...midFgStrokes]) {
      expect(st.points.length, 'Canvas2D chevron arm must be a 2-point miter-free segment').toBe(2);
    }
    for (let c = 0; c < 3; c += 1) {
      const b0 = midBackStrokes[c * 2]!;
      const b1 = midBackStrokes[c * 2 + 1]!;
      const f0 = midFgStrokes[c * 2]!;
      const f1 = midFgStrokes[c * 2 + 1]!;
      expect(Math.max(b0.order, b1.order), `Canvas2D chevron ${c}: both backing arms precede both fg arms`).toBeLessThan(
        Math.min(f0.order, f1.order),
      );
    }

    // Wall-hugging & defense-line stress: strict inset clip [ROAD_LEFT+2.5, ROAD_RIGHT-2.5] x [TOP_ENGAGE_Y+2.5, DEFENSE_LINE_Y-2.5]
    // Note: y=720 places chevron c=1 at topY=810..tipY=822, directly exercising Liang-Barsky bottom-edge clipping at DEFENSE_LINE_Y-2.5=817.5
    for (const pos of [
      { label: 'left-wall', x: ROAD_LEFT + 12, y: 260 },
      { label: 'right-wall', x: ROAD_RIGHT - 12, y: 260 },
      { label: 'near-defense-line', x: 270, y: 720 },
    ] as const) {
      const c2dClip = createCanvas2DFallbackGraphics();
      const wallBoss = makeBossAsherForTelegraph({
        x: pos.x,
        y: pos.y,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 25,
        telegraphTotalTicks: 50,
      });
      s.drawAsher(c2dClip, wallBoss, pos.x, pos.y, 1, 'elite', true);
      const bkArms = c2dClip.strokes.filter(
        (st) => st.color === TELEGRAPH_BACKING_HEX && Math.abs(st.width - 5.0) < 0.05 && Math.abs(st.alpha - 0.86) < 1e-4,
      );
      const fgArms = c2dClip.strokes.filter(
        (st) => Math.abs(st.width - 2.8) < 0.05 && st.color !== TELEGRAPH_BACKING_HEX,
      );
      expect(bkArms.length, `Canvas2D ${pos.label}: clipped backing arms > 0`).toBeGreaterThan(0);
      expect(fgArms.length, `Canvas2D ${pos.label}: foreground arm count matches backing (zero unbacked overhang)`).toBe(
        bkArms.length,
      );
      for (let i = 0; i < fgArms.length; i += 1) {
        const bk = bkArms[i]!;
        const fg = fgArms[i]!;
        expect(bk.points.length).toBe(2);
        expect(fg.points.length).toBe(2);
        expect(bk.order).toBeLessThan(fg.order);
        for (let p = 0; p < 2; p += 1) {
          // Exact endpoint parity between backing & foreground (zero unbacked overhang)
          expect(fg.points[p]![0]).toBeCloseTo(bk.points[p]![0], 5);
          expect(fg.points[p]![1]).toBeCloseTo(bk.points[p]![1], 5);
          // Inset by backingHalfW = 2.5 so even the 5.0px backing stroke never exits WORLD_HIGHWAY_CLIP_BOUNDS
          expect(bk.points[p]![0]).toBeGreaterThanOrEqual(ROAD_LEFT + 2.5 - 1e-4);
          expect(bk.points[p]![0]).toBeLessThanOrEqual(ROAD_RIGHT - 2.5 + 1e-4);
          expect(bk.points[p]![1]).toBeGreaterThanOrEqual(TOP_ENGAGE_Y + 2.5 - 1e-4);
          expect(bk.points[p]![1]).toBeLessThanOrEqual(DEFENSE_LINE_Y - 2.5 + 1e-4);
        }
      }
      if (pos.label === 'near-defense-line') {
        const maxClampedY = Math.max(...bkArms.flatMap((arm) => arm.points.map((pt) => pt[1])));
        expect(maxClampedY, 'Canvas2D near-defense-line must directly hit bottom Liang-Barsky clip at DEFENSE_LINE_Y - 2.5').toBeCloseTo(
          DEFENSE_LINE_Y - 2.5,
          3,
        );
      }
    }

    // Non-finite lungeDefY boundary guard on BOTH Canvas2D and WebGL (must skip cleanly instead of emitting NaN or unclipped strokes)
    const mutableWorld = s.sim.world as { defenseLineY: number };
    const origDefenseLineY = mutableWorld.defenseLineY;
    const c2dNan = createCanvas2DFallbackGraphics();
    const wgNanDef = new RecordingGraphics();
    try {
      mutableWorld.defenseLineY = Number.NaN;
      s.drawAsher(c2dNan, midBoss, 270, 260, 1, 'elite', true);
      s.drawAsher(wgNanDef, midBoss, 270, 260, 1, 'elite', true);
    } finally {
      mutableWorld.defenseLineY = origDefenseLineY;
    }
    const nanChevArms = c2dNan.strokes.filter(
      (st) => (Math.abs(st.width - 5.0) < 0.05 && st.color === TELEGRAPH_BACKING_HEX) || Math.abs(st.width - 2.8) < 0.05,
    );
    expect(nanChevArms.length, 'Non-finite defenseLineY must not emit Canvas2D chevron strokes').toBe(0);
    const wgNanChevBacks = reconstructSegmentsFromTriangles(wgNanDef.triangles).filter(
      (seg) => seg.color === TELEGRAPH_BACKING_HEX && Math.abs(seg.width - 5.0) < 0.15,
    );
    expect(wgNanChevBacks.length, 'R2 P1-4: Non-finite defenseLineY must not emit WebGL chevron triangles').toBe(0);

    // Custom tighter defenseLineY (< 820) MUST clip WebGL chevrons just like Canvas2D (no bleed past lungeDefY)
    const wgCustomDef = new RecordingGraphics();
    try {
      mutableWorld.defenseLineY = 760;
      const customDefBoss = makeBossAsherForTelegraph({
        x: 270,
        y: 660,
        telegraphKind: 'lunge_surge',
        telegraphTicksLeft: 25,
        telegraphTotalTicks: 50,
      });
      s.drawAsher(wgCustomDef, customDefBoss, 270, 660, 1, 'elite', true);
    } finally {
      mutableWorld.defenseLineY = origDefenseLineY;
    }
    const wgCustomChevTris = wgCustomDef.triangles.filter(
      (t) => t.color === TELEGRAPH_BACKING_HEX && Math.abs(t.alpha - 0.86) < 1e-4,
    );
    expect(wgCustomChevTris.length, 'WebGL custom defenseLineY=760 emits clipped chevron backing tris').toBeGreaterThan(0);
    for (const tri of wgCustomChevTris) {
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, 'R2 P1-4: WebGL lunge_surge chevron must stay <= custom defenseLineY (760)').toBeLessThanOrEqual(760 + 1e-4);
      }
    }

    // Non-finite telegraphTicksLeft / telegraphTotalTicks must sanitize teleProgress to finite [0, 1] (zero NaN alpha on Canvas2D!)
    for (const badTele of [
      { telegraphTicksLeft: Number.NaN, telegraphTotalTicks: 50 },
      { telegraphTicksLeft: Number.POSITIVE_INFINITY, telegraphTotalTicks: Number.POSITIVE_INFINITY },
    ]) {
      const c2dBadTele = createCanvas2DFallbackGraphics();
      const badBoss = makeBossAsherForTelegraph({
        x: 270,
        y: 260,
        telegraphKind: 'lunge_surge',
        ...badTele,
      });
      s.drawAsher(c2dBadTele, badBoss, 270, 260, 1, 'elite', true);
      for (const st of c2dBadTele.strokes) {
        expect(Number.isFinite(st.alpha), 'R2 P1-4: Canvas2D lunge_surge stroke alpha must always be finite').toBe(true);
      }
    }

    s.events.emit('shutdown');
  });

  it('[P1-3.2] backs ranged_barrage defense-line lock-on crossbars with +2.2px 0x0d1015@0.86 before both H & V segments (WebGL 0 strokePath & Canvas2D clipped <= y=820), CR >= 4.0:1 over #bc8025/#685434/#416674 & strict 7-tier monotonicity', () => {
    const auraPhases = buildAuraPhases();
    const { s } = createSceneHarness();

    const pulseTimesMs = [
      (Math.PI * 1.5) / 0.0115, // trough (phase=0)
      (Math.PI * 0.5) / 0.0115, // peak (phase=1)
    ] as const;

    for (const [ticksLeft, totalTicks] of [
      [50, 50],
      [25, 50],
      [0, 50],
    ] as const) {
      for (const visualTimeMs of pulseTimesMs) {
        const prevLumBySurface = new Map<string, { f: number; b8: number }>();

        for (const tier of SEVEN_FLASH_TIERS) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          s.visualTimeMs = visualTimeMs;

          const veil = makeBossAsherForTelegraph({
            id: 5201,
            kind: 'tidebringer-veilcaster',
            name: '灰幕铸潮者',
            tidebringerId: 'tidebringer-veilcaster',
            formIndex: 2,
            x: 270,
            y: 260,
            radius: 40,
            telegraphKind: 'ranged_barrage',
            telegraphTicksLeft: ticksLeft,
            telegraphTotalTicks: totalTicks,
          });

          const webglGfx = new RecordingGraphics();
          s.drawAsher(webglGfx, veil, 270, 260, 1, 'elite', true);
          expect(webglGfx.strokePathCalls, `ranged_barrage ${tier.label}: 0 WebGL strokePath`).toBe(0);

          const allSegs = reconstructSegmentsFromTriangles(webglGfx.triangles);
          const horizFgs = allSegs.filter(
            (seg) =>
              seg.color !== TELEGRAPH_BACKING_HEX &&
              seg.color !== 0x0b0e14 &&
              Math.abs(seg.width - 2.6) < 0.15 &&
              Math.abs(seg.midY - (DEFENSE_LINE_Y - 2.4)) < 0.5,
          );
          const vertFgs = allSegs.filter(
            (seg) =>
              seg.color !== TELEGRAPH_BACKING_HEX &&
              seg.color !== 0x0b0e14 &&
              Math.abs(seg.width - 2.2) < 0.15 &&
              Math.abs(seg.midY - (DEFENSE_LINE_Y - 6)) < 0.5,
          );
          expect(horizFgs.length, `ranged_barrage ${tier.label}: 3 horizontal lock-on bars`).toBe(3);
          expect(vertFgs.length, `ranged_barrage ${tier.label}: 3 vertical lock-on bars`).toBe(3);

          // Every crossbar H & V foreground bar has matching +2.2px 0x0d1015@0.86 backing painted before BOTH foreground bars
          for (let i = 0; i < 3; i += 1) {
            const hFg = horizFgs[i]!;
            const vFg = vertFgs[i]!;
            const hBk = findMatchingBackingSegment(allSegs, hFg, TELEGRAPH_BACKING_HEX, 2.2);
            const vBk = findMatchingBackingSegment(allSegs, vFg, TELEGRAPH_BACKING_HEX, 2.2);
            expect(hBk, `barrage ${i} horizontal 4.8px backing`).not.toBeNull();
            expect(vBk, `barrage ${i} vertical 4.4px backing`).not.toBeNull();
            expect(hBk!.alpha).toBeCloseTo(0.86, 4);
            expect(vBk!.alpha).toBeCloseTo(0.86, 4);
            expect(Math.max(hBk!.lastOrder, vBk!.lastOrder)).toBeLessThan(Math.min(hFg.firstOrder, vFg.firstOrder));
          }

          // Strict highway clip: zero bleed past DEFENSE_LINE_Y = 820 on all backing & foreground crossbar tris
          const crossbarTris = webglGfx.triangles.filter(
            (t) => Math.max(t.y0, t.y1, t.y2) >= DEFENSE_LINE_Y - 13,
          );
          expect(crossbarTris.length).toBeGreaterThanOrEqual(24);
          for (const tri of crossbarTris) {
            for (const vy of [tri.y0, tri.y1, tri.y2]) {
              expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
              expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
            }
            for (const vx of [tri.x0, tri.x1, tri.x2]) {
              expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
              expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
            }
          }

          // WCAG CR >= 4.0:1 (float & 8-bit) over #bc8025, #685434, #416674, #25282f + 7-tier monotonicity
          const fgSample = horizFgs[0]!;
          for (const surf of TELEGRAPH_SURFACES) {
            const m = computeBackedMetricsOverSurface(
              fgSample.color,
              fgSample.alpha,
              TELEGRAPH_BACKING_HEX,
              0.86,
              surf.hex,
            );
            expect(
              m.fgVsBackFloat,
              `barrage ${tier.label} ${surf.label} float CR=${m.fgVsBackFloat.toFixed(3)} >= 4.0`,
            ).toBeGreaterThanOrEqual(4.0);
            expect(
              m.fgVsBack8Bit,
              `barrage ${tier.label} ${surf.label} 8-bit CR=${m.fgVsBack8Bit.toFixed(3)} >= 4.0`,
            ).toBeGreaterThanOrEqual(4.0);
            if (surf.hex === SURFACE_HAZARD_STRIPE) {
              expect(m.backVsBgFloat).toBeGreaterThanOrEqual(4.5);
              expect(m.backVsBg8Bit).toBeGreaterThanOrEqual(4.5);
            }
            const prev = prevLumBySurface.get(surf.label);
            if (prev !== undefined) {
              expect(m.fgLumFloat).toBeGreaterThanOrEqual(prev.f - 1e-9);
              expect(m.fgLum8Bit).toBeGreaterThanOrEqual(prev.b8 - 1e-9);
            }
            prevLumBySurface.set(surf.label, { f: m.fgLumFloat, b8: m.fgLum8Bit });
          }

          const auraRes = computeStrokeCrOverAuraMatrix(
            fgSample.color,
            fgSample.alpha,
            { color: TELEGRAPH_BACKING_HEX, alpha: 0.86 },
            auraPhases,
          );
          expect(auraRes.minFloat).toBeGreaterThanOrEqual(4.0);
          expect(auraRes.min8Bit).toBeGreaterThanOrEqual(4.0);
        }
      }
    }

    // Flash-OFF strictly time-invariant
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    const offBarrageSamples: Array<{ color: number; alpha: number }> = [];
    for (const tMs of [0, 150, 320]) {
      s.visualTimeMs = tMs;
      const g = new RecordingGraphics();
      const veil = makeBossAsherForTelegraph({
        kind: 'tidebringer-veilcaster',
        tidebringerId: 'tidebringer-veilcaster',
        formIndex: 2,
        telegraphKind: 'ranged_barrage',
        telegraphTicksLeft: 25,
        telegraphTotalTicks: 50,
      });
      s.drawAsher(g, veil, 270, 260, 1, 'elite', true);
      const seg = reconstructSegmentsFromTriangles(g.triangles).find(
        (segItem) => segItem.color === 0xd99226 && Math.abs(segItem.width - 2.6) < 0.15,
      );
      expect(seg).toBeDefined();
      offBarrageSamples.push({ color: seg!.color, alpha: seg!.alpha });
    }
    for (let i = 1; i < offBarrageSamples.length; i += 1) {
      expect(offBarrageSamples[i]!.color).toBe(offBarrageSamples[0]!.color);
      expect(offBarrageSamples[i]!.alpha).toBe(offBarrageSamples[0]!.alpha);
    }

    // Canvas2D fallback parity: clipped backing quads strictly before foreground quads, zero bleed past y=820
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    const c2dGfx = createCanvas2DFallbackGraphics();
    const veilC2d = makeBossAsherForTelegraph({
      kind: 'tidebringer-veilcaster',
      tidebringerId: 'tidebringer-veilcaster',
      formIndex: 2,
      telegraphKind: 'ranged_barrage',
      telegraphTicksLeft: 25,
      telegraphTotalTicks: 50,
    });
    s.drawAsher(c2dGfx, veilC2d, 270, 260, 1, 'elite', true);
    const crossbarFills = c2dGfx.fills.filter((f) =>
      f.points.every((pt) => pt[1] >= DEFENSE_LINE_Y - 13 && pt[1] <= DEFENSE_LINE_Y + 1e-4),
    );
    const c2dBk = crossbarFills.filter(
      (f) => f.color === TELEGRAPH_BACKING_HEX && Math.abs(f.alpha - 0.86) < 1e-4,
    );
    const c2dFg = crossbarFills.filter((f) => f.color === 0xd99226);
    expect(c2dBk.length, 'Canvas2D emits 6 clipped dark backing crossbar quads (3 H + 3 V)').toBe(6);
    expect(c2dFg.length, 'Canvas2D emits 6 clipped amber foreground crossbar quads (3 H + 3 V)').toBe(6);
    for (let i = 0; i < 3; i += 1) {
      expect(Math.max(c2dBk[i * 2]!.order, c2dBk[i * 2 + 1]!.order)).toBeLessThan(
        Math.min(c2dFg[i * 2]!.order, c2dFg[i * 2 + 1]!.order),
      );
    }
    for (const fill of [...c2dBk, ...c2dFg]) {
      for (const pt of fill.points) {
        expect(pt[0]).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(pt[0]).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
        expect(pt[1]).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(pt[1]).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    }

    s.events.emit('shutdown');
  });

  it('[P1-3.3] backs heat_flare shrinking convergence ring with 4.8px 0x0d1015@0.86 before 2.5px warnColor ring (WebGL 0 strokePath & Canvas2D highway-clipped), CR >= 4.0:1 over #685434/#bc8025/#416674 & strict 7-tier float/8-bit monotonicity', () => {
    const auraPhases = buildAuraPhases();
    const { s } = createSceneHarness();
    s.sim.turret.heat = 0; // Keep overheat danger ring quiet so we isolate the shrinking convergence ring

    const pulseTimesMs = [
      (Math.PI * 1.5) / 0.0115, // trough (phase=0)
      0, // midpoint (phase=0.5)
      (Math.PI * 0.5) / 0.0115, // peak (phase=1)
    ] as const;

    for (const [ticksLeft, totalTicks] of [
      [54, 54],
      [27, 54],
      [0, 54],
    ] as const) {
      const teleProgress = 1 - ticksLeft / totalTicks;
      for (const visualTimeMs of pulseTimesMs) {
        const prevLumBySurface = new Map<string, { f: number; b8: number }>();

        for (const tier of SEVEN_FLASH_TIERS) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          s.visualTimeMs = visualTimeMs;

          const boss = makeBossAsherForTelegraph({
            id: 5301,
            formIndex: 2,
            x: 270,
            y: 340,
            radius: 38,
            telegraphKind: 'heat_flare',
            telegraphTicksLeft: ticksLeft,
            telegraphTotalTicks: totalTicks,
          });
          const r = computeBossVisualRadius(boss.radius);
          const expectedRingR = r + 12 + (1 - teleProgress) * 18;

          const webglGfx = new RecordingGraphics();
          s.drawAsher(webglGfx, boss, boss.x, boss.y, 1, 'elite', true);
          expect(webglGfx.strokePathCalls, `heat_flare prog=${teleProgress} ${tier.label}: 0 WebGL strokePath`).toBe(0);

          const expectedPhase = 0.5 + 0.5 * Math.sin(visualTimeMs * 0.0115);
          const expectedPulse = tier.flashIntensity > 0 ? expectedPhase * tier.flashIntensity : 0;
          const expectedWarnColor = lerpHexRef(
            0xf5a224,
            0xfde047,
            Math.max(0, Math.min(1, teleProgress * 0.3 + expectedPulse * 0.65)),
          );
          const expectedRingAlpha = Math.max(
            0.7,
            Math.min(0.96, 0.7 + teleProgress * 0.16 + tier.flashIntensity * (0.05 + 0.05 * expectedPhase)),
          );

          // Isolate shrinking ring backing (0x0d1015 @ 0.86, 40 tris at ringR) and compute exact stride-shifted ring center
          const ringBackTris = webglGfx.triangles.filter((t) => {
            if (t.color !== TELEGRAPH_BACKING_HEX || Math.abs(t.alpha - 0.86) > 1e-4) return false;
            const d = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - boss.x, (t.y0 + t.y1 + t.y2) / 3 - boss.y);
            return Math.abs(d - expectedRingR) <= 4.0;
          });
          expect(ringBackTris.length, `heat_flare prog=${teleProgress} ${tier.label}: 40 backing ring tris`).toBe(40);

          let ringSumX = 0;
          let ringSumY = 0;
          for (const t of ringBackTris) {
            ringSumX += t.x0 + t.x1 + t.x2;
            ringSumY += t.y0 + t.y1 + t.y2;
          }
          const ringCx = ringSumX / (ringBackTris.length * 3);
          const ringCy = ringSumY / (ringBackTris.length * 3);

          const ringFgTris = webglGfx.triangles.filter((t) => {
            if (t.color !== expectedWarnColor || Math.abs(t.alpha - expectedRingAlpha) > 1e-4) return false;
            const d = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - ringCx, (t.y0 + t.y1 + t.y2) / 3 - ringCy);
            return Math.abs(d - expectedRingR) <= 1.6;
          });
          expect(ringFgTris.length, `heat_flare prog=${teleProgress} ${tier.label}: 40 foreground ring tris`).toBe(40);

          // Exact radial thickness check: 4.8px backing vs 2.5px foreground around rendered ring center
          const measureRingWidth = (tris: readonly RecordedTri[]): number => {
            let minR = Number.POSITIVE_INFINITY;
            let maxR = Number.NEGATIVE_INFINITY;
            for (const t of tris) {
              for (const [vx, vy] of [
                [t.x0, t.y0],
                [t.x1, t.y1],
                [t.x2, t.y2],
              ] as const) {
                const d = Math.hypot(vx - ringCx, vy - ringCy);
                if (d < minR) minR = d;
                if (d > maxR) maxR = d;
              }
            }
            return maxR - minR;
          };
          expect(measureRingWidth(ringBackTris)).toBeCloseTo(4.8, 2);
          expect(measureRingWidth(ringFgTris)).toBeCloseTo(2.5, 2);

          // Strict draw order: ALL 40 backing ring tris paint strictly BEFORE ALL 40 foreground ring tris
          const maxBackOrder = Math.max(...ringBackTris.map((t) => t.order));
          const minFgOrder = Math.min(...ringFgTris.map((t) => t.order));
          expect(maxBackOrder, 'heat_flare ring backing painted strictly before foreground ring').toBeLessThan(minFgOrder);

          const fgSample = ringFgTris[0]!;
          const bkSample = ringBackTris[0]!;
          for (const surf of TELEGRAPH_SURFACES) {
            const m = computeBackedMetricsOverSurface(
              fgSample.color,
              fgSample.alpha,
              bkSample.color,
              bkSample.alpha,
              surf.hex,
            );
            expect(
              m.fgVsBackFloat,
              `heat_flare prog=${teleProgress} ${tier.label} ${surf.label} float CR=${m.fgVsBackFloat.toFixed(3)} >= 4.0`,
            ).toBeGreaterThanOrEqual(4.0);
            expect(
              m.fgVsBack8Bit,
              `heat_flare prog=${teleProgress} ${tier.label} ${surf.label} 8-bit CR=${m.fgVsBack8Bit.toFixed(3)} >= 4.0`,
            ).toBeGreaterThanOrEqual(4.0);
            if (surf.hex === SURFACE_HAZARD_STRIPE) {
              expect(m.backVsBgFloat).toBeGreaterThanOrEqual(4.5);
              expect(m.backVsBg8Bit).toBeGreaterThanOrEqual(4.5);
            }
            const prev = prevLumBySurface.get(surf.label);
            if (prev !== undefined) {
              expect(
                m.fgLumFloat,
                `heat_flare prog=${teleProgress} ${surf.label} float lum monotonic at ${tier.label}`,
              ).toBeGreaterThanOrEqual(prev.f - 1e-9);
              expect(
                m.fgLum8Bit,
                `heat_flare prog=${teleProgress} ${surf.label} 8-bit lum monotonic at ${tier.label}`,
              ).toBeGreaterThanOrEqual(prev.b8 - 1e-9);
            }
            prevLumBySurface.set(surf.label, { f: m.fgLumFloat, b8: m.fgLum8Bit });
          }

          const auraRes = computeStrokeCrOverAuraMatrix(
            fgSample.color,
            fgSample.alpha,
            { color: bkSample.color, alpha: bkSample.alpha },
            auraPhases,
          );
          expect(auraRes.minFloat).toBeGreaterThanOrEqual(4.0);
          expect(auraRes.min8Bit).toBeGreaterThanOrEqual(4.0);
        }
      }
    }

    // Flash-OFF strictly time-invariant across trough / mid / peak
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    const offRingSamples: Array<{ color: number; alpha: number }> = [];
    for (const tMs of pulseTimesMs) {
      s.visualTimeMs = tMs;
      const g = new RecordingGraphics();
      const b = makeBossAsherForTelegraph({
        formIndex: 2,
        x: 270,
        y: 340,
        telegraphKind: 'heat_flare',
        telegraphTicksLeft: 54,
        telegraphTotalTicks: 54,
      });
      const r = computeBossVisualRadius(b.radius);
      const ringR = r + 30;
      s.drawAsher(g, b, 270, 340, 1, 'elite', true);
      const fgTri = g.triangles.find((t) => {
        if (t.color === TELEGRAPH_BACKING_HEX) return false;
        const d = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 270, (t.y0 + t.y1 + t.y2) / 3 - 340);
        return Math.abs(d - ringR) <= 2.5;
      });
      expect(fgTri).toBeDefined();
      offRingSamples.push({ color: fgTri!.color, alpha: fgTri!.alpha });
    }
    for (let i = 1; i < offRingSamples.length; i += 1) {
      expect(offRingSamples[i]!.color).toBe(offRingSamples[0]!.color);
      expect(offRingSamples[i]!.alpha).toBe(offRingSamples[0]!.alpha);
    }

    // Highway clip verification (WebGL & Canvas2D) near defense line (y=780) and mid-road Canvas2D unclipped draw order
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    const nearWallBoss = makeBossAsherForTelegraph({
      formIndex: 2,
      x: 270,
      y: 780,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 48,
      telegraphTotalTicks: 54,
    });
    const wgClip = new RecordingGraphics();
    s.drawAsher(wgClip, nearWallBoss, 270, 780, 1, 'elite', true);
    expect(wgClip.strokePathCalls).toBe(0);
    const wgClipBacks = wgClip.triangles.filter(
      (t) => t.color === TELEGRAPH_BACKING_HEX && Math.abs(t.alpha - 0.86) < 1e-4,
    );
    expect(wgClipBacks.length).toBeGreaterThan(10);
    for (const t of wgClipBacks) {
      for (const vx of [t.x0, t.x1, t.x2]) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      }
      for (const vy of [t.y0, t.y1, t.y2]) {
        expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    }

    // Canvas2D clipped (near wall y=780)
    const c2dClip = createCanvas2DFallbackGraphics();
    s.drawAsher(c2dClip, nearWallBoss, 270, 780, 1, 'elite', true);
    const c2dClipBacks = c2dClip.fills.filter(
      (f) => f.color === TELEGRAPH_BACKING_HEX && Math.abs(f.alpha - 0.86) < 1e-4,
    );
    expect(c2dClipBacks.length).toBeGreaterThan(6);
    for (const f of c2dClipBacks) {
      for (const pt of f.points) {
        expect(pt[0]).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
        expect(pt[0]).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
        expect(pt[1]).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
        expect(pt[1]).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      }
    }

    // Canvas2D unclipped (mid-road y=340): 4.8px 0x0d1015@0.86 stroke precedes 2.5px warnColor stroke
    const c2dMid = createCanvas2DFallbackGraphics();
    const midFlareBoss = makeBossAsherForTelegraph({
      formIndex: 2,
      x: 270,
      y: 340,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 48,
      telegraphTotalTicks: 54,
    });
    s.drawAsher(c2dMid, midFlareBoss, 270, 340, 1, 'elite', true);
    const midExpectedWarn = lerpHexRef(0xf5a224, 0xfde047, (1 - 48 / 54) * 0.3);
    const c2dRingBack = c2dMid.strokes.find(
      (st) => st.color === TELEGRAPH_BACKING_HEX && Math.abs(st.width - 4.8) < 0.05 && Math.abs(st.alpha - 0.86) < 1e-4,
    );
    const c2dRingFg = c2dMid.strokes.find(
      (st) => st.color === midExpectedWarn && Math.abs(st.width - 2.5) < 0.05,
    );
    expect(c2dRingBack, 'Canvas2D unclipped heat_flare ring emits 4.8px 0x0d1015@0.86 backing stroke').toBeDefined();
    expect(c2dRingFg, 'Canvas2D unclipped heat_flare ring emits 2.5px foreground stroke').toBeDefined();
    expect(c2dRingBack!.order).toBeLessThan(c2dRingFg!.order);

    s.events.emit('shutdown');
  });
});
