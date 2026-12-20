import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  TURRET_BARREL_MORTAR_LIP_STEADY_HEX,
  TURRET_BARREL_STEEL_TRIM_STEADY_HEX,
  createBulwarkAuraToneScratch,
  drawTurretBarrelProfile,
  fillBulwarkAuraVisualTone,
  resolveTurretThermalPalette,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import { turretDefToSimSpec, type SimState } from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Constants & Reference Thermal Palette / Metal Hexes
// ---------------------------------------------------------------------------

const SPECIALIZED_TURRETS = [
  { id: 'ridgebreaker', delivery: 'pierce_slug' as const, usesBarrelSteel: true },
  { id: 'mawbore', delivery: 'breach_scatter' as const, usesBarrelSteel: true },
  { id: 'ashlance', delivery: 'escalating_lance' as const, usesBarrelSteel: false },
  { id: 'cinderlob', delivery: 'delayed_mortar' as const, usesBarrelSteel: false },
  { id: 'tidereel', delivery: 'returning_blade' as const, usesBarrelSteel: true },
] as const;

const THERMAL_REDLINE_STEADY = 0xf2a33c;
const THERMAL_REDLINE_FLASH = 0xfde047;
const THERMAL_CRITICAL_STEADY = 0xfca474;
const THERMAL_CRITICAL_FLASH = 0xffa67a;

const SHROUD_WARM_60 = 0x5f4a4e;
const SHROUD_REDLINE = 0x73423f;
const SHROUD_DANGER = 0x78413c;
const SHROUD_OVERHEATED = 0x7b3f3a;

const BARREL_STEEL_WARM_60 = 0x968f85;
const BARREL_STEEL_REDLINE_0 = 0xb3946d;
const BARREL_STEEL_DANGER_0 = 0xbd9685;
const BARREL_STEEL_OVERHEATED_0 = 0xc09784;
const BARREL_STEEL_DANGER_100 = 0xbf9788;

const CHASSIS_DARK_HEX = 0x11151d;
const CHASSIS_OUTLINE_HEX = 0x181c24;
const DARK_BACKING_HEX = 0x0d1015;
const OBSIDIAN_CONTOUR_HEX = 0x0c0f14;

const ASPHALT_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
] as const;

const SHOULDER_SURFACE = { label: '#464b56', hex: 0x464b56 } as const;

const FLASH_TIERS_8 = [
  { label: '0%', flashVisible: false, flashIntensity: 0 },
  { label: '1%', flashVisible: true, flashIntensity: 0.01 },
  { label: '5%', flashVisible: true, flashIntensity: 0.05 },
  { label: '10%', flashVisible: true, flashIntensity: 0.1 },
  { label: '25%', flashVisible: true, flashIntensity: 0.25 },
  { label: '50%', flashVisible: true, flashIntensity: 0.5 },
  { label: '75%', flashVisible: true, flashIntensity: 0.75 },
  { label: '100%', flashVisible: true, flashIntensity: 1.0 },
] as const;

const AURA_LAYERS = [
  { label: 'bare', count: 0 as const },
  { label: '1x-aura', count: 1 as const },
  { label: '2x-aura', count: 2 as const },
] as const;

const MIN_WCAG_CR = 3.05;
const MAX_SAFE_ALPHA_CEILING = 0.99;

// ---------------------------------------------------------------------------
// Recording Spies (WebGL + Canvas2D + Fast-Batch Harness)
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedPoly {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class WebGLSpyGraphics implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly forbiddenCalls: string[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  fillPathCalls = 0;
  nanCount = 0;
  depth = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  clear(): this {
    this.triangles.length = 0;
    this.forbiddenCalls.length = 0;
    this.fillStyleCalls = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.nanCount = 0;
    this.seq = 0;
    return this;
  }
  setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  setScrollFactor(): this {
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nanCount += 1;
    }
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
      this.nanCount += 1;
    }
    this.forbiddenCalls.push('fillRect');
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      this.nanCount += 1;
    }
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }
  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.fillPathCalls += 1;
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }
  strokeRect(): this {
    return this;
  }
  fillCircle(): this {
    return this;
  }
  strokeCircle(): this {
    return this;
  }
  generateTexture(): this {
    return this;
  }
  destroy(): void {}
}

class Canvas2DSpyGraphics {
  readonly polys: RecordedPoly[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  nanCount = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;
  private pts: Array<readonly [number, number]> = [];

  fillStyle(color: number, alpha = 1): this {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nanCount += 1;
    }
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  beginPath(): this {
    this.pts = [];
    return this;
  }
  moveTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) this.nanCount += 1;
    this.pts.push([x, y]);
    return this;
  }
  lineTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) this.nanCount += 1;
    this.pts.push([x, y]);
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.polys.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      points: this.pts.slice(),
    });
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

function createFastBatchHarness(forceFillTriangleFallback = false) {
  const vertexCapacity = 8_192;
  const buf = new ArrayBuffer(vertexCapacity * 28);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
  const flushed: Array<{ f32: Float32Array; u32: Uint32Array; vertexCount: number }> = [];

  const pipeline = {
    vertexViewF32: f32,
    vertexViewU32: u32,
    vertexCapacity,
    vertexCount: 0,
    currentBatch: null as { start: number; count: number } | null,
    currentUnit: 0,
    topology: 4,
    currentShader: {
      vertexComponentCount: 7,
      vertexSize: 28,
      attributes: [
        { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
        { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
        { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
        { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
        { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
      ],
    },
    shouldFlush(amount = 0) {
      return pipeline.vertexCount + amount > vertexCapacity;
    },
    setTexture2D() {
      pipeline.currentBatch = { start: pipeline.vertexCount, count: 0 };
      pipeline.currentUnit = 0;
      return 0;
    },
    flush() {
      if (pipeline.vertexCount > 0) {
        const words = pipeline.vertexCount * 7;
        flushed.push({
          f32: new Float32Array(f32.slice(0, words)),
          u32: new Uint32Array(u32.slice(0, words)),
          vertexCount: pipeline.vertexCount,
        });
      }
      pipeline.vertexCount = 0;
      pipeline.currentBatch = null;
    },
  };

  const renderer = {
    pipelines: {
      set: () => pipeline,
      preBatch: () => {},
      postBatch: () => {},
    },
  };

  const camera = {
    alpha: 1,
    scrollX: 0,
    scrollY: 0,
    matrix: { matrix: [1, 0, 0, 1, 0, 0] },
    addToRenderList: () => {},
  };

  const counters = { strokePathCalls: 0 };
  const gfx = {
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    alpha: 1,
    scrollFactorX: 1,
    scrollFactorY: 1,
    pipeline,
    defaultFillColor: -1,
    defaultFillAlpha: 1,
    defaultStrokeColor: -1,
    defaultStrokeAlpha: 1,
    defaultStrokeWidth: 1,
    _lineWidth: 1,
    commandBuffer: [] as Array<number | boolean>,
    clear() {
      gfx.commandBuffer.length = 0;
      return gfx;
    },
    fillStyle(c: number, a = 1) {
      gfx.commandBuffer.push(7, c, a);
      return gfx;
    },
    lineStyle(w: number, c: number, a = 1) {
      gfx.commandBuffer.push(6, w, c, a);
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      gfx.commandBuffer.push(10, x0, y0, x1, y1, x2, y2);
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      gfx.commandBuffer.push(3, x, y, w, h);
      return gfx;
    },
    beginPath() {
      gfx.commandBuffer.push(1);
      return gfx;
    },
    moveTo(x: number, y: number) {
      gfx.commandBuffer.push(5, x, y);
      return gfx;
    },
    lineTo(x: number, y: number) {
      gfx.commandBuffer.push(4, x, y);
      return gfx;
    },
    closePath() {
      gfx.commandBuffer.push(2);
      return gfx;
    },
    fillPath() {
      gfx.commandBuffer.push(8);
      return gfx;
    },
    strokePath() {
      counters.strokePathCalls += 1;
      gfx.commandBuffer.push(9);
      return gfx;
    },
    renderWebGL() {},
    renderCanvas() {},
    preDestroy() {},
  };

  expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);

  if (forceFillTriangleFallback) {
    const installedFillTriangle = gfx.fillTriangle;
    gfx.fillTriangle = function fallbackFillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) {
      return installedFillTriangle.call(gfx, x0, y0, x1, y1, x2, y2) as typeof gfx;
    };
  }

  const render = () => {
    flushed.length = 0;
    pipeline.vertexCount = 0;
    pipeline.currentBatch = null;
    (gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(renderer, gfx, camera);
    pipeline.flush();
    let total = 0;
    for (const c of flushed) total += c.vertexCount;
    const outF32 = new Float32Array(total * 7);
    const outU32 = new Uint32Array(total * 7);
    let off = 0;
    for (const c of flushed) {
      outF32.set(c.f32, off);
      outU32.set(c.u32, off);
      off += c.vertexCount * 7;
    }
    return { f32: outF32, u32: outU32, vertexCount: total };
  };

  return { gfx, counters, render };
}

// ---------------------------------------------------------------------------
// Phaser Mock for Live AshtideScene.drawTurret() Integration Tests
// ---------------------------------------------------------------------------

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

interface SceneInternals {
  sim: SimState;
  worldGfx: WebGLSpyGraphics;
  fxGfx: WebGLSpyGraphics;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  visualTimeMs: number;
  muzzleFlash: { remainingMs: number; totalMs: number };
  aegisDischargeFlashMs: number;
  aegisDischargeFlashBright: boolean;
  redlineEnterFlashMs: number;
  events: { emit(ev: string): void };
  create(): void;
  drawTurret(g: unknown, fx: unknown, renderAngle: number, renderRecoil: number): boolean;
}

const activeScenes: SceneInternals[] = [];

function mountTurretScene(turretId: (typeof SPECIALIZED_TURRETS)[number]['id']): {
  s: SceneInternals;
  worldGfx: WebGLSpyGraphics;
  fxGfx: WebGLSpyGraphics;
} {
  const scene = new AshtideScene();
  const s = scene as unknown as SceneInternals;
  s.create();
  activeScenes.push(s);
  const worldGfx = new WebGLSpyGraphics();
  const fxGfx = new WebGLSpyGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.burnZones = [];
  s.muzzleFlash.remainingMs = 0;
  s.aegisDischargeFlashMs = 0;
  s.aegisDischargeFlashBright = false;
  s.redlineEnterFlashMs = 9999;
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: false,
    flashIntensity: 0,
    reducedMotion: false,
  };
  const def = TURRET_BY_ID[turretId];
  s.sim.turret.spec = { ...turretDefToSimSpec(def), maxHeat: 100 };
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.redlineMinRatio = 0.7;
  s.sim.turret.redlineMaxRatio = 0.9;
  return { s, worldGfx, fxGfx };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    activeScenes.pop()!.events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 0x / 1x / 2x Bulwark Aura Compositing Math (Float & 8-Bit)
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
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

function buildAuraPhases(): readonly { readonly label: string; readonly timeMs: number }[] {
  const periodMs = 1000 / BULWARK_AURA_PULSE_HZ;
  return [
    { label: 'aura-trough', timeMs: periodMs * 0.75 },
    { label: 'aura-peak', timeMs: periodMs * 0.25 },
  ];
}

function minInwardPolygonDistance(
  verts: readonly (readonly [number, number])[],
  px: number,
  py: number,
): number {
  let area2 = 0;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    area2 += ax * by - ay * bx;
  }
  const sign = area2 >= 0 ? 1 : -1;
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    const len = Math.hypot(bx - ax, by - ay);
    const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const dist = (sign * cross) / len;
    if (dist < minDist) minDist = dist;
  }
  return minDist;
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
}

function minTriangleNormalClearance(backing: RecordedTri, fg: RecordedTri): number {
  const bkVerts: readonly (readonly [number, number])[] = [
    [backing.x0, backing.y0],
    [backing.x1, backing.y1],
    [backing.x2, backing.y2],
  ];
  return Math.min(
    minInwardPolygonDistance(bkVerts, fg.x0, fg.y0),
    minInwardPolygonDistance(bkVerts, fg.x1, fg.y1),
    minInwardPolygonDistance(bkVerts, fg.x2, fg.y2),
  );
}

// ---------------------------------------------------------------------------
// M5-19 Test Suite
// ---------------------------------------------------------------------------

describe('M5-19: 5 Specialized Turrets inDangerZone Barrel Visual Parity', () => {
  it('1. resolveTurretThermalPalette promotes inDangerZone=true to WCAG-certified THERMAL_CRITICAL while preserving 100% bit-exact backward compatibility when omitted or false', () => {
    // 1A. Default / false backward compatibility across every thermal regime & Flash tier
    // [R53B #1 P1] Legacy 5-arg omitted (undefined) preserves h > 0.90 && !inRedline critical fallback,
    // while explicit inDangerZone=false honors authoritative caller state (e.g. widened redlineMaxRatio=0.95 + #26 suppressed redline).
    const regimes = [
      { label: 'cool', heat: 0.15, inRedline: false, overheated: false },
      { label: 'warm', heat: 0.6, inRedline: false, overheated: false },
      { label: 'redline-mid', heat: 0.8, inRedline: true, overheated: false },
      { label: 'redline-edge', heat: 0.9, inRedline: true, overheated: false },
      { label: 'redline-widened', heat: 0.94, inRedline: true, overheated: false },
      { label: 'non-redline-edge90', heat: 0.9, inRedline: false, overheated: false },
      { label: 'overheated', heat: 1.0, inRedline: false, overheated: true },
    ] as const;

    for (const r of regimes) {
      for (const tier of FLASH_TIERS_8) {
        const omitted = resolveTurretThermalPalette(
          r.heat,
          r.inRedline,
          tier.flashVisible,
          tier.flashIntensity,
          r.overheated,
        );
        const explicitFalse = resolveTurretThermalPalette(
          r.heat,
          r.inRedline,
          tier.flashVisible,
          tier.flashIntensity,
          r.overheated,
          false,
        );
        expect(explicitFalse, `${r.label}@${tier.label} explicit false == omitted`).toEqual(omitted);
        expect(omitted.alpha).toBeLessThan(MAX_SAFE_ALPHA_CEILING);
        expect(omitted.accentAlpha).toBeLessThan(MAX_SAFE_ALPHA_CEILING);
      }
    }

    // [R53B #1 P1] Above 0.90 with inRedline=false & overheated=false:
    // - legacy 5-arg omitted (undefined) promotes to THERMAL_CRITICAL (backward compat),
    // - explicit inDangerZone=false stays THERMAL_WARM (0xf2a844 @ 0% flash, alpha 0.78) so widened redline + #26 never split-brains!
    const legacyCrit92 = resolveTurretThermalPalette(0.92, false, false, 0, false);
    const explicitSafe92 = resolveTurretThermalPalette(0.92, false, false, 0, false, false);
    const warmRef = resolveTurretThermalPalette(0.6, false, false, 0, false, false);
    expect(legacyCrit92.color, 'R53B-1 legacy omitted 0.92 promotes to THERMAL_CRITICAL').toBe(THERMAL_CRITICAL_STEADY);
    expect(explicitSafe92, 'R53B-1 explicit inDangerZone=false at 0.92 stays THERMAL_WARM').toEqual(warmRef);

    // 1B. inDangerZone=true inside redline (h=0.90 and widened h=0.94) promotes to THERMAL_CRITICAL
    for (const heat of [0.9, 0.94] as const) {
      for (const tier of FLASH_TIERS_8) {
        const redlineOnly = resolveTurretThermalPalette(
          heat,
          true,
          tier.flashVisible,
          tier.flashIntensity,
          false,
          false,
        );
        const dangerTone = resolveTurretThermalPalette(
          heat,
          true,
          tier.flashVisible,
          tier.flashIntensity,
          false,
          true,
        );
        const overheatedTone = resolveTurretThermalPalette(
          1.0,
          false,
          tier.flashVisible,
          tier.flashIntensity,
          true,
          false,
        );

        expect(dangerTone, `h=${heat}@${tier.label} matches THERMAL_CRITICAL`).toEqual(overheatedTone);
        expect(dangerTone.color, `h=${heat}@${tier.label} shifts away from redline gold`).not.toBe(
          redlineOnly.color,
        );
        expect(dangerTone.alpha).toBeGreaterThanOrEqual(0.84 - 1e-9);
        expect(dangerTone.alpha).toBeLessThanOrEqual(0.96 + 1e-9);
        expect(dangerTone.alpha).toBeLessThan(MAX_SAFE_ALPHA_CEILING);
        expect(dangerTone.accentAlpha).toBeGreaterThanOrEqual(0.78 - 1e-9);
        expect(dangerTone.accentAlpha).toBeLessThanOrEqual(0.94 + 1e-9);
        expect(dangerTone.accentAlpha).toBeLessThan(MAX_SAFE_ALPHA_CEILING);
      }
    }

    // Exact endpoint hexes at 0% and 100% Flash
    const d0 = resolveTurretThermalPalette(0.94, true, false, 0, false, true);
    expect(d0).toEqual({
      color: THERMAL_CRITICAL_STEADY,
      alpha: 0.84,
      accentColor: THERMAL_REDLINE_STEADY,
      accentAlpha: 0.78,
    });
    const d100 = resolveTurretThermalPalette(0.94, true, true, 1.0, false, true);
    expect(d100).toEqual({
      color: THERMAL_CRITICAL_FLASH,
      alpha: 0.96,
      accentColor: THERMAL_REDLINE_FLASH,
      accentAlpha: 0.94,
    });

    // 1C. Malformed non-boolean runtime inDangerZone fails closed to false
    const baseline = resolveTurretThermalPalette(0.9, true, false, 0, false, false);
    for (const bad of [undefined, null, Number.NaN, 1, 'true', {}] as const) {
      const actual = resolveTurretThermalPalette(
        0.9,
        true,
        false,
        0,
        false,
        bad as unknown as boolean,
      );
      expect(actual, `malformed inDangerZone=${String(bad)} fails closed`).toEqual(baseline);
    }

    // 1D. [R40 #1 P2] Direct API priority & extreme heat: overheated=true && inDangerZone=true keeps critical tone;
    // heatRatio=0 or NaN with inDangerZone=true does not downgrade below danger critical palette.
    const ovBoth0 = resolveTurretThermalPalette(0.94, false, false, 0, true, true);
    const ovOnly0 = resolveTurretThermalPalette(0.94, false, false, 0, true, false);
    expect(ovBoth0, 'overheated=true && inDangerZone=true matches overheated palette @0%').toEqual(ovOnly0);
    for (const edgeHeat of [0, Number.NaN] as const) {
      const edgeDanger = resolveTurretThermalPalette(edgeHeat, false, false, 0, false, true);
      expect(edgeDanger, `heatRatio=${String(edgeHeat)} with inDangerZone=true stays critical`).toEqual(d0);
    }
  });

  it('2. drawTurretBarrelProfile enforces strict 4-tier thermal metal progression (warm < redline < danger < overheated) and zero silhouette drift across all 6 deliveries', () => {
    const cx = 270;
    const cy = 855;
    const angle = -Math.PI * 0.5;
    const recoil = 2;

    // R-channel of shroudMetal strictly ascends across the 4 thermal tiers
    const rWarm = (SHROUD_WARM_60 >>> 16) & 0xff;
    const rRedline = (SHROUD_REDLINE >>> 16) & 0xff;
    const rDanger = (SHROUD_DANGER >>> 16) & 0xff;
    const rOverheated = (SHROUD_OVERHEATED >>> 16) & 0xff;
    expect(rWarm).toBeLessThan(rRedline);
    expect(rRedline).toBeLessThan(rDanger);
    expect(rDanger).toBeLessThan(rOverheated);

    // R-channel of barrelSteel strictly ascends across the 4 thermal tiers
    const bsWarmR = (BARREL_STEEL_WARM_60 >>> 16) & 0xff;
    const bsRedlineR = (BARREL_STEEL_REDLINE_0 >>> 16) & 0xff;
    const bsDangerR = (BARREL_STEEL_DANGER_0 >>> 16) & 0xff;
    const bsOverheatedR = (BARREL_STEEL_OVERHEATED_0 >>> 16) & 0xff;
    expect(bsWarmR).toBeLessThan(bsRedlineR);
    expect(bsRedlineR).toBeLessThan(bsDangerR);
    expect(bsDangerR).toBeLessThan(bsOverheatedR);

    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      const gOmitted = new WebGLSpyGraphics();
      const gFalse = new WebGLSpyGraphics();
      const gWarm = new WebGLSpyGraphics();
      const gRedline = new WebGLSpyGraphics();
      const gDanger = new WebGLSpyGraphics();
      const gOverheated = new WebGLSpyGraphics();

      drawTurretBarrelProfile(gOmitted, cx, cy, angle, recoil, delivery, 0.9, true, false, 0, false);
      drawTurretBarrelProfile(
        gFalse,
        cx,
        cy,
        angle,
        recoil,
        delivery,
        0.9,
        true,
        false,
        0,
        false,
        undefined,
        false,
      );
      drawTurretBarrelProfile(
        gWarm,
        cx,
        cy,
        angle,
        recoil,
        delivery,
        0.6,
        false,
        false,
        0,
        false,
        undefined,
        false,
      );
      drawTurretBarrelProfile(
        gRedline,
        cx,
        cy,
        angle,
        recoil,
        delivery,
        0.9,
        true,
        false,
        0,
        false,
        undefined,
        false,
      );
      drawTurretBarrelProfile(
        gDanger,
        cx,
        cy,
        angle,
        recoil,
        delivery,
        0.9,
        true,
        false,
        0,
        false,
        undefined,
        true,
      );
      drawTurretBarrelProfile(
        gOverheated,
        cx,
        cy,
        angle,
        recoil,
        delivery,
        1.0,
        false,
        false,
        0,
        true,
        undefined,
        false,
      );

      // [Audit R56 #1 P1] Omitted inDangerZone (undefined) at heat=0.95, inRedline=false MUST match
      // explicit inDangerZone=true triangle-for-triangle (shroudMetal, barrelSteel & critical louvers — zero split-brain!)
      const gOmittedCrit = new WebGLSpyGraphics();
      const gExplicitCrit = new WebGLSpyGraphics();
      drawTurretBarrelProfile(gOmittedCrit, cx, cy, angle, recoil, delivery, 0.95, false, false, 0, false);
      drawTurretBarrelProfile(gExplicitCrit, cx, cy, angle, recoil, delivery, 0.95, false, false, 0, false, undefined, true);
      expect(gOmittedCrit.triangles, `${delivery} R56-1 omitted inDangerZone @0.95 === explicit true`).toEqual(
        gExplicitCrit.triangles,
      );

      // 100% bit-identical output when inDangerZone is omitted vs false
      expect(gFalse.triangles, `${delivery}: omitted == explicit false`).toEqual(gOmitted.triangles);
      expect(gDanger.strokePathCalls, `${delivery}: 0 strokePath`).toBe(0);
      expect(gDanger.forbiddenCalls, `${delivery}: 0 forbidden calls`).toEqual([]);
      expect(gDanger.nanCount, `${delivery}: 0 NaNs`).toBe(0);

      // Exact geometry parity (vertex count & every triangle vertex coordinate identical)
      expect(gDanger.triangles.length, `${delivery}: same tri count`).toBe(gRedline.triangles.length);
      for (let i = 0; i < gDanger.triangles.length; i += 1) {
        const a = gRedline.triangles[i]!;
        const b = gDanger.triangles[i]!;
        expect([b.x0, b.y0, b.x1, b.y1, b.x2, b.y2]).toEqual([a.x0, a.y0, a.x1, a.y1, a.x2, a.y2]);
      }

      // Every delivery emits shroudMetal in all 4 distinct ordered hexes
      const hasColor = (spy: WebGLSpyGraphics, hex: number) =>
        spy.triangles.some((t) => t.color === hex);
      expect(hasColor(gWarm, SHROUD_WARM_60), `${delivery}: warm shroudMetal`).toBe(true);
      expect(hasColor(gRedline, SHROUD_REDLINE), `${delivery}: redline shroudMetal`).toBe(true);
      expect(hasColor(gDanger, SHROUD_DANGER), `${delivery}: danger shroudMetal`).toBe(true);
      expect(hasColor(gOverheated, SHROUD_OVERHEATED), `${delivery}: overheated shroudMetal`).toBe(true);
      expect(hasColor(gDanger, SHROUD_REDLINE), `${delivery}: danger no longer uses redline shroud`).toBe(
        false,
      );
      expect(hasColor(gDanger, SHROUD_OVERHEATED), `${delivery}: danger distinct from overheated shroud`).toBe(
        false,
      );

      // Thermal emissive upgrade: redline -> critical in danger zone
      expect(
        gRedline.triangles.some((t) => t.color === THERMAL_REDLINE_STEADY && Math.abs(t.alpha - 0.8) < 1e-6),
        `${delivery}: redline emits THERMAL_REDLINE`,
      ).toBe(true);
      expect(
        gDanger.triangles.some((t) => t.color === THERMAL_CRITICAL_STEADY && Math.abs(t.alpha - 0.84) < 1e-6),
        `${delivery}: danger emits THERMAL_CRITICAL`,
      ).toBe(true);

      // Deliveries that paint barrelSteel show exact warm -> redline -> danger -> overheated progression
      const usesBarrelSteel =
        delivery === 'rapid_stream' ||
        delivery === 'pierce_slug' ||
        delivery === 'breach_scatter' ||
        delivery === 'returning_blade';
      if (usesBarrelSteel) {
        expect(hasColor(gWarm, BARREL_STEEL_WARM_60), `${delivery}: warm barrelSteel`).toBe(true);
        expect(hasColor(gRedline, BARREL_STEEL_REDLINE_0), `${delivery}: redline barrelSteel`).toBe(true);
        expect(hasColor(gDanger, BARREL_STEEL_DANGER_0), `${delivery}: danger barrelSteel`).toBe(true);
        expect(hasColor(gOverheated, BARREL_STEEL_OVERHEATED_0), `${delivery}: overheated barrelSteel`).toBe(
          true,
        );
      }

      // Check Flash=100% alpha ceiling (< 0.99) on all thermal triangles
      const gDanger100 = new WebGLSpyGraphics();
      drawTurretBarrelProfile(
        gDanger100,
        cx,
        cy,
        angle,
        recoil,
        delivery,
        0.94,
        true,
        true,
        1.0,
        false,
        undefined,
        true,
      );
      const thermalTris100 = gDanger100.triangles.filter(
        (t) => t.color === THERMAL_CRITICAL_FLASH || t.color === THERMAL_REDLINE_FLASH,
      );
      expect(thermalTris100.length, `${delivery}: emits flash thermal tris`).toBeGreaterThan(0);
      for (const t of thermalTris100) {
        expect(t.alpha, `${delivery}: thermal alpha <= 0.96 < 0.99`).toBeLessThanOrEqual(0.96 + 1e-9);
        expect(t.alpha, `${delivery}: thermal alpha < 0.99`).toBeLessThan(MAX_SAFE_ALPHA_CEILING);
      }
      if (usesBarrelSteel) {
        expect(
          gDanger100.triangles.some((t) => t.color === BARREL_STEEL_DANGER_100),
          `${delivery}: danger@100% barrelSteel`,
        ).toBe(true);
      }

      // [R40 #1 P2] Direct API priority lock: overheated=true && inDangerZone=true MUST match overheated=true && inDangerZone=false bit-for-bit
      const gOverheatedBoth = new WebGLSpyGraphics();
      drawTurretBarrelProfile(
        gOverheatedBoth,
        cx,
        cy,
        angle,
        recoil,
        delivery,
        1.0,
        false,
        false,
        0,
        true,
        undefined,
        true,
      );
      expect(
        gOverheatedBoth.triangles,
        `${delivery}: overheated=true strictly overrides inDangerZone=true (SHROUD_OVERHEATED / BARREL_STEEL_OVERHEATED)`,
      ).toEqual(gOverheated.triangles);
      expect(
        gOverheatedBoth.triangles.some((t) => t.color === SHROUD_DANGER),
        `${delivery}: overheated=true && inDangerZone=true must NOT regress to SHROUD_DANGER`,
      ).toBe(false);

      // [R40 #1 P2] drawTurretBarrelProfile malformed non-boolean 13th arg fails closed to false
      for (const bad of [undefined, null, Number.NaN, 1, 'true', {}] as const) {
        const gBad = new WebGLSpyGraphics();
        drawTurretBarrelProfile(
          gBad,
          cx,
          cy,
          angle,
          recoil,
          delivery,
          0.9,
          true,
          false,
          0,
          false,
          undefined,
          bad as unknown as boolean,
        );
        expect(gBad.triangles, `${delivery}: malformed inDangerZone=${String(bad)} fails closed`).toEqual(
          gFalse.triangles,
        );
      }

      // [R40 #1 P2] inDangerZone=true with heatRatio=0 or NaN never downgrades or emits NaN
      for (const edgeHeat of [0, Number.NaN] as const) {
        const gEdge = new WebGLSpyGraphics();
        drawTurretBarrelProfile(
          gEdge,
          cx,
          cy,
          angle,
          recoil,
          delivery,
          edgeHeat,
          false,
          false,
          0,
          false,
          undefined,
          true,
        );
        expect(gEdge.nanCount, `${delivery}: heat=${String(edgeHeat)} danger 0 NaN`).toBe(0);
        expect(hasColor(gEdge, SHROUD_DANGER), `${delivery}: heat=${String(edgeHeat)} danger shroud`).toBe(true);
        expect(
          gEdge.triangles.some((t) => t.color === THERMAL_CRITICAL_STEADY),
          `${delivery}: heat=${String(edgeHeat)} danger critical emissive`,
        ).toBe(true);
      }

      // [Audit R41 RECENT-3 P2] Non-boolean truthy overheated & inRedline strictly fail closed (=== true)
      const gDangerClean = new WebGLSpyGraphics();
      drawTurretBarrelProfile(gDangerClean, cx, cy, angle, recoil, delivery, 0.94, false, false, 0, false, undefined, true);
      const gColdClean = new WebGLSpyGraphics();
      drawTurretBarrelProfile(gColdClean, cx, cy, angle, recoil, delivery, 0.2, false, false, 0, false, undefined, false);
      for (const badBool of [1, 'true', {}] as const) {
        const gBadOver = new WebGLSpyGraphics();
        drawTurretBarrelProfile(
          gBadOver,
          cx,
          cy,
          angle,
          recoil,
          delivery,
          0.94,
          false,
          false,
          0,
          badBool as unknown as boolean,
          undefined,
          true,
        );
        expect(
          gBadOver.triangles,
          `${delivery}: malformed overheated=${String(badBool)} fails closed to inDangerZone=true`,
        ).toEqual(gDangerClean.triangles);

        const gBadRed = new WebGLSpyGraphics();
        drawTurretBarrelProfile(
          gBadRed,
          cx,
          cy,
          angle,
          recoil,
          delivery,
          0.2,
          badBool as unknown as boolean,
          false,
          0,
          false,
          undefined,
          false,
        );
        expect(
          gBadRed.triangles,
          `${delivery}: malformed inRedline=${String(badBool)} fails closed to cold`,
        ).toEqual(gColdClean.triangles);

        const palBadRed = resolveTurretThermalPalette(
          0.2,
          badBool as unknown as boolean,
          false,
          0,
          false,
          false,
        );
        const palCold = resolveTurretThermalPalette(0.2, false, false, 0, false, false);
        expect(
          palBadRed,
          `${delivery}: resolveTurretThermalPalette malformed inRedline=${String(badBool)} fails closed`,
        ).toEqual(palCold);

        const palBadOver = resolveTurretThermalPalette(
          0.2,
          false,
          false,
          0,
          badBool as unknown as boolean,
          false,
        );
        expect(
          palBadOver,
          `${delivery}: resolveTurretThermalPalette malformed overheated=${String(badBool)} fails closed`,
        ).toEqual(palCold);
      }
    }
  });

  it('3. Live AshtideScene.drawTurret() propagates redlineState.inDangerZone to all 5 specialized turrets at h=0.90, widened redlineMaxRatio=0.94, and keeps sub-threshold & overheated distinct', () => {
    for (const spec of SPECIALIZED_TURRETS) {
      const { s, worldGfx, fxGfx } = mountTurretScene(spec.id);

      const renderAt = (opts: {
        heat: number;
        inRedlineZone: boolean;
        redlineMaxRatio: number;
        overheated: boolean;
      }) => {
        worldGfx.clear();
        fxGfx.clear();
        s.sim.turret.heat = opts.heat;
        s.sim.turret.inRedlineZone = opts.inRedlineZone;
        s.sim.turret.redlineMaxRatio = opts.redlineMaxRatio;
        s.sim.turret.overheated = opts.overheated;
        s.visualTimeMs += 16;
        s.drawTurret(worldGfx, fxGfx, -Math.PI * 0.5, 0);
        expect(worldGfx.strokePathCalls, `${spec.id}: 0 worldGfx strokePath`).toBe(0);
        expect(fxGfx.strokePathCalls, `${spec.id}: 0 fxGfx strokePath`).toBe(0);
        expect(worldGfx.nanCount, `${spec.id}: 0 worldGfx NaNs`).toBe(0);
        expect(fxGfx.nanCount, `${spec.id}: 0 fxGfx NaNs`).toBe(0);
        return worldGfx.triangles.slice();
      };

      // Case A: Safe redline (h=0.80, max=0.90) -> inDangerZone=false -> redline shroud & gold thermal
      const trisRedline = renderAt({
        heat: 80,
        inRedlineZone: true,
        redlineMaxRatio: 0.9,
        overheated: false,
      });
      expect(
        trisRedline.some((t) => t.color === SHROUD_REDLINE),
        `${spec.id} safe redline h=80: uses redline shroud 0x73423f`,
      ).toBe(true);
      expect(
        trisRedline.some((t) => t.color === SHROUD_DANGER),
        `${spec.id} safe redline h=80: does NOT use danger shroud`,
      ).toBe(false);
      expect(
        trisRedline.some((t) => t.color === THERMAL_CRITICAL_STEADY),
        `${spec.id} safe redline h=80: does NOT emit critical thermal`,
      ).toBe(false);

      // Case B: [R160-4 Option A] Standard redline top edge (h=0.90, max=0.90) stays redline (inDangerZone=false);
      // strictly past 0.90 (h=90.1) switches cleanly to danger shroud & THERMAL_CRITICAL!
      const trisAt90 = renderAt({
        heat: 90,
        inRedlineZone: true,
        redlineMaxRatio: 0.9,
        overheated: false,
      });
      expect(
        trisAt90.some((t) => t.color === SHROUD_REDLINE),
        `${spec.id} h=90 exact boundary stays in redline shroud`,
      ).toBe(true);
      expect(
        trisAt90.some((t) => t.color === SHROUD_DANGER),
        `${spec.id} h=90 exact boundary does NOT enter danger shroud`,
      ).toBe(false);

      const trisEdge90 = renderAt({
        heat: 90.1,
        inRedlineZone: false,
        redlineMaxRatio: 0.9,
        overheated: false,
      });
      expect(
        trisEdge90.some((t) => t.color === SHROUD_DANGER),
        `${spec.id} h=90.1 past edge: switches to danger shroud 0x78413c`,
      ).toBe(true);
      expect(
        trisEdge90.some((t) => t.color === THERMAL_CRITICAL_STEADY && Math.abs(t.alpha - 0.84) < 1e-6),
        `${spec.id} h=90.1 past edge: switches barrel thermal to THERMAL_CRITICAL 0xfca474`,
      ).toBe(true);
      if (spec.usesBarrelSteel) {
        expect(
          trisEdge90.some((t) => t.color === BARREL_STEEL_DANGER_0),
          `${spec.id} h=90.1 past edge: switches barrelSteel to danger 0xbd9685`,
        ).toBe(true);
      }

      // Case C: [R160-4 Option A] Widened redline (redlineMaxRatio=0.94): exact h=94 stays redline; h=94.1 enters danger!
      const trisWidenedAt94 = renderAt({
        heat: 94,
        inRedlineZone: true,
        redlineMaxRatio: 0.94,
        overheated: false,
      });
      expect(
        trisWidenedAt94.some((t) => t.color === SHROUD_REDLINE),
        `${spec.id} widened h=94==max=94 stays in redline shroud`,
      ).toBe(true);
      expect(
        trisWidenedAt94.some((t) => t.color === SHROUD_DANGER),
        `${spec.id} widened h=94==max=94 does NOT enter danger shroud`,
      ).toBe(false);

      const trisWidened94 = renderAt({
        heat: 94.1,
        inRedlineZone: false,
        redlineMaxRatio: 0.94,
        overheated: false,
      });
      expect(
        trisWidened94.some((t) => t.color === SHROUD_DANGER),
        `${spec.id} widened h=94.1>max=94: switches to danger shroud 0x78413c`,
      ).toBe(true);
      expect(
        trisWidened94.some((t) => t.color === THERMAL_CRITICAL_STEADY && Math.abs(t.alpha - 0.84) < 1e-6),
        `${spec.id} widened h=94.1>max=94: switches barrel thermal to THERMAL_CRITICAL`,
      ).toBe(true);

      // Case D: Widened redline sub-threshold (redlineMaxRatio=0.94, h=0.91 < 0.94, inRedlineZone=true) -> inDangerZone=false!
      const trisWidenedSub = renderAt({
        heat: 91,
        inRedlineZone: true,
        redlineMaxRatio: 0.94,
        overheated: false,
      });
      expect(
        trisWidenedSub.some((t) => t.color === SHROUD_REDLINE),
        `${spec.id} widened h=91<max=94: stays in redline shroud`,
      ).toBe(true);
      expect(
        trisWidenedSub.some((t) => t.color === SHROUD_DANGER),
        `${spec.id} widened h=91<max=94: does NOT prematurely enter danger shroud`,
      ).toBe(false);

      // Case D2: [R53B #1 P1] Widened redline + #26 suppressed redline (redlineMaxRatio=0.95, inRedlineZone=false, h=0.92 <= 0.95):
      // AshtideScene passes explicit inDangerZone=false -> all 5 specialized barrels stay warm (ZERO SHROUD_DANGER, ZERO THERMAL_CRITICAL)!
      const trisWidenedSuppressed = renderAt({
        heat: 92,
        inRedlineZone: false,
        redlineMaxRatio: 0.95,
        overheated: false,
      });
      expect(
        trisWidenedSuppressed.some((t) => t.color === SHROUD_DANGER),
        `${spec.id} R53B-1 widened+suppressed h=92<=max=95: zero SHROUD_DANGER`,
      ).toBe(false);
      expect(
        trisWidenedSuppressed.some((t) => t.color === THERMAL_CRITICAL_STEADY),
        `${spec.id} R53B-1 widened+suppressed h=92<=max=95: zero THERMAL_CRITICAL_STEADY (no split-brain)`,
      ).toBe(false);

      // Case E: Overheated (h=1.0, overheated=true) -> overheated shroud 0x7b3f3a (strictly distinct from danger 0x78413c)
      const trisOverheated = renderAt({
        heat: 100,
        inRedlineZone: false,
        redlineMaxRatio: 0.9,
        overheated: true,
      });
      expect(
        trisOverheated.some((t) => t.color === SHROUD_OVERHEATED),
        `${spec.id} overheated: uses overheated shroud 0x7b3f3a`,
      ).toBe(true);
      expect(
        trisOverheated.some((t) => t.color === SHROUD_DANGER),
        `${spec.id} overheated: does NOT fall back to danger shroud`,
      ).toBe(false);
    }
  });

  it('4. WCAG 1.4.11 (>= 3.05:1 float & 8-bit) over #181c23..#333845 x {0/1/2x Bulwark aura} & #464b56 bare + 101-step Flash 0-inversion invariance + R77/R90 2-Pass checks under inDangerZone=true', () => {
    const auraPhases = buildAuraPhases();

    // 4A. 101-step Flash (0%..100%) across thermal.color, thermal.accentColor, barrelSteel & shroudMetal under inDangerZone=true
    const dangerTones101 = Array.from({ length: 101 }, (_, step) => {
      const fi = step / 100;
      const tone = resolveTurretThermalPalette(0.94, true, step > 0, fi, false, true);
      expect(tone.alpha).toBeLessThan(MAX_SAFE_ALPHA_CEILING);
      expect(tone.accentAlpha).toBeLessThan(MAX_SAFE_ALPHA_CEILING);
      return { step, fi, tone };
    });

    // Extract actual barrelSteel & shroudMetal emitted by drawTurretBarrelProfile across all 101 steps (pierce_slug uses both)
    const barrelSteel101: number[] = [];
    const shroudMetal101: number[] = [];
    for (let step = 0; step <= 100; step += 1) {
      const g = new WebGLSpyGraphics();
      drawTurretBarrelProfile(
        g,
        270,
        855,
        -Math.PI * 0.5,
        0,
        'pierce_slug',
        0.94,
        true,
        step > 0,
        step / 100,
        false,
        undefined,
        true,
      );
      const shroudTri = g.triangles.find((t) => t.color === SHROUD_DANGER);
      expect(shroudTri, `step=${step}: emits danger shroudMetal`).toBeDefined();
      shroudMetal101.push(shroudTri!.color);
      // Long twin rail bars (index after breech block): find triangle whose color is neither chassis dark/shadow/outline/trim/mid/thermal/shroud
      const known = new Set([
        CHASSIS_DARK_HEX,
        CHASSIS_OUTLINE_HEX,
        DARK_BACKING_HEX,
        OBSIDIAN_CONTOUR_HEX,
        0x2b3038,
        0x5d6775,
        SHROUD_DANGER,
        dangerTones101[step]!.tone.color,
        dangerTones101[step]!.tone.accentColor,
      ]);
      // Machined steel trim & crown lip also change with Flash; rail bars come strictly BEFORE cross-bridges (first 12 tris of pierce_slug)
      // Breech shadow (4 tris) + breech shroud (4 tris) + left rail outline (2 tris) + left rail fill (2 tris) -> index 10..11 is barrelSteel!
      const railFillTri = g.triangles[10]!;
      expect(known.has(railFillTri.color), `step=${step}: railFillTri is barrelSteel`).toBe(false);
      barrelSteel101.push(railFillTri.color);
    }

    // Channel monotonicity & 0 float/8-bit luminance inversions across all 101 steps on every surface x {bare, 1x, 2x Bulwark}
    const assert101Sweep = (
      label: string,
      samples: readonly { readonly color: number; readonly alpha: number }[],
      minMainCr: number,
    ) => {
      const firstRgb = unpackHex(samples[0]!.color);
      const lastRgb = unpackHex(samples[100]!.color);
      expect(firstRgb[0], `${label} R steady <= flash`).toBeLessThanOrEqual(lastRgb[0]);
      expect(firstRgb[1], `${label} G steady <= flash`).toBeLessThanOrEqual(lastRgb[1]);
      expect(firstRgb[2], `${label} B steady <= flash`).toBeLessThanOrEqual(lastRgb[2]);

      for (const phase of auraPhases) {
        for (const surf of [...ASPHALT_SURFACES, SHOULDER_SURFACE]) {
          for (const layer of AURA_LAYERS) {
            const isShoulderAura = surf.hex === SHOULDER_SURFACE.hex && layer.count > 0;
            const reqCr = isShoulderAura ? 0 : minMainCr;
            let prevF = -1;
            let prev8 = -1;

            for (let step = 0; step <= 100; step += 1) {
              const s = samples[step]!;
              const aura = fillBulwarkAuraVisualTone(
                createBulwarkAuraToneScratch(),
                step > 0,
                step / 100,
                phase.timeMs,
              );
              const bg = resolveAuraBg(surf.hex, aura, layer.count);
              const fg = unpackHex(s.color);
              const outF = blendFloat(fg, s.alpha, bg.f);
              const out8 = blend8Bit(fg, s.alpha, bg.b8);
              const lOutF = rgbLum(outF);
              const lBgF = rgbLum(bg.f);
              const lOut8 = rgbLum(out8);
              const lBg8 = rgbLum(bg.b8);

              if (reqCr > 0) {
                expect(
                  contrastRatio(lOutF, lBgF),
                  `${label} step=${step} over ${surf.label}+${layer.label} (${phase.label}) float CR >= ${reqCr}`,
                ).toBeGreaterThanOrEqual(reqCr);
                expect(
                  contrastRatio(lOut8, lBg8),
                  `${label} step=${step} over ${surf.label}+${layer.label} (${phase.label}) 8-bit CR >= ${reqCr}`,
                ).toBeGreaterThanOrEqual(reqCr);
              }

              if (prevF >= 0) {
                expect(
                  lOutF,
                  `${label} ${surf.label}+${layer.label} (${phase.label}) float 0-inversion ${step - 1}->${step}`,
                ).toBeGreaterThanOrEqual(prevF - 1e-12);
                expect(
                  lOut8,
                  `${label} ${surf.label}+${layer.label} (${phase.label}) 8-bit 0-inversion ${step - 1}->${step}`,
                ).toBeGreaterThanOrEqual(prev8 - 1e-12);
              }
              prevF = lOutF;
              prev8 = lOut8;
            }
          }
        }
      }
    };

    assert101Sweep(
      'danger:thermal.color',
      dangerTones101.map((x) => ({ color: x.tone.color, alpha: x.tone.alpha })),
      MIN_WCAG_CR,
    );
    assert101Sweep(
      'danger:thermal.accentColor',
      dangerTones101.map((x) => ({ color: x.tone.accentColor, alpha: x.tone.accentAlpha })),
      MIN_WCAG_CR,
    );

    // barrelSteel (opaque metallic rail painted inside 0x181c24 outline): 101-step channel & luminance 0-inversion
    // + WCAG >= 3.05:1 over all bare asphalt & shoulder surfaces + >= 6.0:1 over its immediate 0x181c24 outline
    {
      const bsFirst = unpackHex(barrelSteel101[0]!);
      const bsLast = unpackHex(barrelSteel101[100]!);
      expect(bsFirst[0], 'danger:barrelSteel R steady <= flash').toBeLessThanOrEqual(bsLast[0]);
      expect(bsFirst[1], 'danger:barrelSteel G steady <= flash').toBeLessThanOrEqual(bsLast[1]);
      expect(bsFirst[2], 'danger:barrelSteel B steady <= flash').toBeLessThanOrEqual(bsLast[2]);

      let prevBsLum = -1;
      for (let step = 0; step <= 100; step += 1) {
        const bsLum = rgbLum(unpackHex(barrelSteel101[step]!));
        if (prevBsLum >= 0) {
          expect(bsLum, `danger:barrelSteel 0-inversion ${step - 1}->${step}`).toBeGreaterThanOrEqual(
            prevBsLum - 1e-12,
          );
        }
        prevBsLum = bsLum;
        for (const surf of [...ASPHALT_SURFACES, SHOULDER_SURFACE]) {
          expect(
            contrastRatio(bsLum, rgbLum(unpackHex(surf.hex))),
            `danger:barrelSteel step=${step} over ${surf.label} CR >= 3.05`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
        }
        for (const outlineHex of [CHASSIS_OUTLINE_HEX, DARK_BACKING_HEX, OBSIDIAN_CONTOUR_HEX] as const) {
          expect(
            contrastRatio(bsLum, rgbLum(unpackHex(outlineHex))),
            `danger:barrelSteel step=${step} over 0x${outlineHex.toString(16)} CR >= 6.0`,
          ).toBeGreaterThanOrEqual(6.0);
        }
      }
    }

    // shroudMetal stays constant across all 101 steps (0 inversions) & preserves >= 3.05:1 contrast with machined trim / crown lip
    expect(new Set(shroudMetal101).size).toBe(1);
    const shroudLum = rgbLum(unpackHex(SHROUD_DANGER));
    expect(
      contrastRatio(rgbLum(unpackHex(TURRET_BARREL_STEEL_TRIM_STEADY_HEX)), shroudLum),
      'steelTrim vs danger shroudMetal CR >= 3.05',
    ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
    expect(
      contrastRatio(rgbLum(unpackHex(TURRET_BARREL_MORTAR_LIP_STEADY_HEX)), shroudLum),
      'crownLip vs danger shroudMetal CR >= 3.05',
    ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

    // [R40 #2 P2] Verify barrelSteel & SHROUD_DANGER across all 4 barrelSteel-using deliveries across Flash 0/25/50/75/100%
    for (const delivery of ['rapid_stream', 'pierce_slug', 'breach_scatter', 'returning_blade'] as const) {
      for (const step of [0, 25, 50, 75, 100] as const) {
        const gCheck = new WebGLSpyGraphics();
        drawTurretBarrelProfile(
          gCheck,
          270,
          855,
          -Math.PI * 0.5,
          0,
          delivery,
          0.94,
          true,
          step > 0,
          step / 100,
          false,
          undefined,
          true,
        );
        expect(
          gCheck.triangles.some((t) => t.color === SHROUD_DANGER),
          `${delivery}@${step}% emits SHROUD_DANGER`,
        ).toBe(true);
        expect(
          gCheck.triangles.some((t) => t.color === barrelSteel101[step]!),
          `${delivery}@${step}% emits exact barrelSteel 0x${barrelSteel101[step]!.toString(16)}`,
        ).toBe(true);
      }
    }

    // [R40 #2 P2] Dark recessed channels (0x11151d, 0x181c24, 0x0d1015, 0x0c0f14) under thermal.color & thermal.accentColor >= 4.8:1 across ALL 101 Flash steps
    for (const bgHex of [CHASSIS_DARK_HEX, CHASSIS_OUTLINE_HEX, DARK_BACKING_HEX, OBSIDIAN_CONTOUR_HEX] as const) {
      const bgRgb = unpackHex(bgHex);
      const bgLum = rgbLum(bgRgb);
      for (let step = 0; step <= 100; step += 1) {
        const tone = dangerTones101[step]!.tone;
        for (const [k, hex, alpha] of [
          ['color', tone.color, tone.alpha],
          ['accentColor', tone.accentColor, tone.accentAlpha],
        ] as const) {
          expect(
            contrastRatio(rgbLum(blendFloat(unpackHex(hex), alpha, bgRgb)), bgLum),
            `danger ${k}@${step}% vs 0x${bgHex.toString(16)} float CR >= 4.8`,
          ).toBeGreaterThanOrEqual(4.8);
          expect(
            contrastRatio(rgbLum(blend8Bit(unpackHex(hex), alpha, bgRgb)), bgLum),
            `danger ${k}@${step}% vs 0x${bgHex.toString(16)} 8-bit CR >= 4.8`,
          ).toBeGreaterThanOrEqual(4.8);
        }
      }
    }

    // [R40 #2 P2] Centroid-underlay scan (audit-r21 parity) across ALL 6 deliveries under inDangerZone=true at Flash 0% and 100%:
    // Every emitted thermal emissive triangle MUST sit over dark recessed channel / backing (CR >= 4.8:1 vs topmost opaque underlay) with 0% later opaque occlusion.
    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      for (const [fLabel, flashOn, flashVal] of [
        ['0%', false, 0],
        ['100%', true, 1.0],
      ] as const) {
        const gScan = new WebGLSpyGraphics();
        drawTurretBarrelProfile(
          gScan,
          270,
          840,
          -Math.PI * 0.5,
          0,
          delivery,
          0.94,
          true,
          flashOn,
          flashVal,
          false,
          undefined,
          true,
        );
        const tone = resolveTurretThermalPalette(0.94, true, flashOn, flashVal, false, true);
        let checkedEmissives = 0;
        for (let i = 0; i < gScan.triangles.length; i += 1) {
          const tri = gScan.triangles[i]!;
          const isColor = tri.color === tone.color && Math.abs(tri.alpha - tone.alpha) < 1e-6;
          const isAccent = tri.color === tone.accentColor && Math.abs(tri.alpha - tone.accentAlpha) < 1e-6;
          if (!isColor && !isAccent) continue;
          const mx = (tri.x0 + tri.x1 + tri.x2) / 3;
          const my = (tri.y0 + tri.y1 + tri.y2) / 3;
          let underlayHex: number | null = null;
          for (let j = i - 1; j >= 0; j -= 1) {
            const bg = gScan.triangles[j]!;
            if (bg.alpha >= 0.99 && pointInTri(mx, my, bg)) {
              underlayHex = bg.color;
              break;
            }
          }
          expect(
            underlayHex,
            `${delivery}@${fLabel} tri #${i} thermal emissive must have dark recessed underlay`,
          ).not.toBeNull();
          const bgRgb = unpackHex(underlayHex!);
          const cr = contrastRatio(rgbLum(blendFloat(unpackHex(tri.color), tri.alpha, bgRgb)), rgbLum(bgRgb));
          expect(
            cr,
            `${delivery}@${fLabel} tri #${i} over actual underlay 0x${underlayHex!.toString(16)} CR >= 4.8`,
          ).toBeGreaterThanOrEqual(4.8);
          // 0% occlusion by later opaque structural triangles (except intentional seated disc over mid-cradle rail guides on returning_blade & capacitor rings over spine on escalating_lance)
          for (let j = i + 1; j < gScan.triangles.length; j += 1) {
            const over = gScan.triangles[j]!;
            if (over.alpha >= 0.99 && pointInTri(mx, my, over)) {
              const isExpectedLanceRing = delivery === 'escalating_lance' && isAccent;
              const isExpectedSeatedBladeDisc =
                delivery === 'returning_blade' &&
                Math.abs(mx - 270) >= 6.0 &&
                (over.color === CHASSIS_OUTLINE_HEX || over.color === 0x9aa4b2 || over.color === DARK_BACKING_HEX);
              if (!isExpectedLanceRing && !isExpectedSeatedBladeDisc) {
                throw new Error(
                  `${delivery}@${fLabel} thermal emissive tri #${i} occluded by later opaque tri #${j} (0x${over.color.toString(16)})`,
                );
              }
            }
          }
          checkedEmissives += 1;
        }
        expect(checkedEmissives, `${delivery}@${fLabel} inspected danger thermal emissives`).toBeGreaterThan(0);
      }
    }

    // 4B. [R40 #1 P2] R77 2-Pass returning_blade teeth & escalating_lance spearhead backing clearance + R90 2-Pass checks under inDangerZone=true
    const gBlade = new WebGLSpyGraphics();
    drawTurretBarrelProfile(
      gBlade,
      270,
      840,
      -Math.PI * 0.5,
      0,
      'returning_blade',
      0.94,
      true,
      true,
      1.0,
      false,
      undefined,
      true,
    );
    const discY = 840 - (4 + 21.5);
    const fgTeeth = gBlade.triangles.filter((t) => {
      if (t.color !== THERMAL_CRITICAL_FLASH || Math.abs(t.alpha - 0.96) > 1e-6) {
        return false;
      }
      const maxR = Math.max(
        Math.hypot(t.x0 - 270, t.y0 - discY),
        Math.hypot(t.x1 - 270, t.y1 - discY),
        Math.hypot(t.x2 - 270, t.y2 - discY),
      );
      const centR = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 270, (t.y0 + t.y1 + t.y2) / 3 - discY);
      return maxR >= 9.8 && maxR <= 10.8 && centR >= 7.0 && centR <= 9.5;
    });
    const toothBackings = gBlade.triangles.filter(
      (t) =>
        t.color === DARK_BACKING_HEX &&
        t.alpha === 1 &&
        Math.max(
          Math.hypot(t.x0 - 270, t.y0 - discY),
          Math.hypot(t.x1 - 270, t.y1 - discY),
          Math.hypot(t.x2 - 270, t.y2 - discY),
        ) >= 11.0,
    );
    expect(fgTeeth.length).toBe(4);
    expect(toothBackings.length).toBe(4);
    for (const fg of fgTeeth) {
      let bestClearance = Number.NEGATIVE_INFINITY;
      let bestOrder = Number.POSITIVE_INFINITY;
      for (const bk of toothBackings) {
        const c = minTriangleNormalClearance(bk, fg);
        if (c > bestClearance) {
          bestClearance = c;
          bestOrder = bk.order;
        }
      }
      expect(bestOrder, '2-Pass backing strictly precedes danger tooth').toBeLessThan(fg.order);
      expect(bestClearance, '2-Pass backing clearance >= 1.19px').toBeGreaterThanOrEqual(1.19);
    }

    // R90 returning_blade fork prongs: 0x0c0f14 obsidian contour strictly precedes steelTrim/crownLip & inner glowing guide strips
    const prongObsidian = gBlade.triangles.filter((t) => t.color === OBSIDIAN_CONTOUR_HEX);
    const guideTris = gBlade.triangles.filter(
      (t) =>
        t.color === THERMAL_CRITICAL_FLASH &&
        Math.abs(t.alpha - 0.96) < 1e-6 &&
        Math.abs((t.x0 + t.x1 + t.x2) / 3 - 270) >= 6.0,
    );
    expect(prongObsidian.length, 'returning_blade fork prong 0x0c0f14 backings').toBeGreaterThanOrEqual(4);
    expect(guideTris.length, 'returning_blade inner danger rail guide strips').toBeGreaterThanOrEqual(4);
    expect(
      Math.max(...prongObsidian.map((t) => t.order)),
      'returning_blade fork obsidian contour strictly precedes danger rail guides',
    ).toBeLessThan(Math.min(...guideTris.map((t) => t.order)));

    // R78 escalating_lance spearhead 2-Pass 0x0d1015 backing >= 1.19px clearance under inDangerZone=true
    const gLance = new WebGLSpyGraphics();
    drawTurretBarrelProfile(
      gLance,
      270,
      840,
      -Math.PI * 0.5,
      0,
      'escalating_lance',
      0.94,
      true,
      true,
      1.0,
      false,
      undefined,
      true,
    );
    const spearFg = gLance.triangles[gLance.triangles.length - 1]!;
    const spearBk = gLance.triangles[gLance.triangles.length - 2]!;
    expect(spearBk.color, 'escalating_lance spearhead backing is 0x0d1015').toBe(DARK_BACKING_HEX);
    expect(spearFg.color, 'escalating_lance spearhead fg is THERMAL_CRITICAL_FLASH').toBe(THERMAL_CRITICAL_FLASH);
    expect(spearBk.order, 'escalating_lance spearhead backing precedes fg').toBeLessThan(spearFg.order);
    expect(
      minTriangleNormalClearance(spearBk, spearFg),
      'escalating_lance spearhead backing clearance >= 1.19px',
    ).toBeGreaterThanOrEqual(1.19);

    // R90 rapid_stream: 3 ventilated heat louvers + forward tracer rail (8 tris total) sit over 0x11151d with 0% occlusion
    const gRapid = new WebGLSpyGraphics();
    drawTurretBarrelProfile(
      gRapid,
      270,
      840,
      -Math.PI * 0.5,
      0,
      'rapid_stream',
      0.94,
      true,
      true,
      1.0,
      false,
      undefined,
      true,
    );
    const rapidThermalTris = gRapid.triangles.filter(
      (t) => t.color === THERMAL_CRITICAL_FLASH && Math.abs(t.alpha - 0.96) < 1e-6,
    );
    expect(rapidThermalTris.length, 'rapid_stream 3 louvers (6 tris) + tracer rail (2 tris) = 8').toBe(8);
  });

  it('5. clipBounds + inDangerZone=true, WebGL fast-batch parity, Canvas2D fallback parity, Flash fail-closed hardening & zero-GC allocations across all 6 deliveries', () => {
    const cx = 270;
    const cy = 855;
    const clip: TurretClipBounds = { minX: 262, maxX: 278, minY: 816, maxY: 846 };
    const disjointClip: TurretClipBounds = { minX: 10, maxX: 40, minY: 10, maxY: 40 };
    const invalidClip: TurretClipBounds = { minX: 200, maxX: 100, minY: 10, maxY: 40 };

    for (const delivery of TURRET_DELIVERIES as readonly TurretDelivery[]) {
      // 5A. WebGL fast-batch vs reference fillTriangle exact float32/u32 buffer parity
      const fast = createFastBatchHarness(false);
      const ref = createFastBatchHarness(true);
      drawTurretBarrelProfile(
        fast.gfx as unknown as GraphicsLike,
        cx,
        cy,
        -Math.PI * 0.5,
        2,
        delivery,
        0.94,
        true,
        true,
        0.85,
        false,
        undefined,
        true,
      );
      drawTurretBarrelProfile(
        ref.gfx as unknown as GraphicsLike,
        cx,
        cy,
        -Math.PI * 0.5,
        2,
        delivery,
        0.94,
        true,
        true,
        0.85,
        false,
        undefined,
        true,
      );
      expect(getFastWebGLGraphicsBatchStats(fast.gfx)!.hasLegacySeg).toBe(false);
      expect(fast.counters.strokePathCalls).toBe(0);
      const fastBuf = fast.render();
      const refBuf = ref.render();
      expect(fastBuf.vertexCount).toBeGreaterThan(0);
      expect(Array.from(fastBuf.f32)).toEqual(Array.from(refBuf.f32));
      expect(Array.from(fastBuf.u32)).toEqual(Array.from(refBuf.u32));

      // 5B. Canvas2D fallback parity (0 strokePath, exact polygon count & danger colors)
      const wgl = new WebGLSpyGraphics();
      const c2d = new Canvas2DSpyGraphics();
      drawTurretBarrelProfile(wgl, cx, cy, -Math.PI * 0.5, 2, delivery, 0.94, true, true, 1.0, false, undefined, true);
      drawTurretBarrelProfile(
        c2d as unknown as GraphicsLike,
        cx,
        cy,
        -Math.PI * 0.5,
        2,
        delivery,
        0.94,
        true,
        true,
        1.0,
        false,
        undefined,
        true,
      );
      expect(c2d.strokePathCalls).toBe(0);
      expect(c2d.nanCount).toBe(0);
      expect(c2d.polys.length).toBe(wgl.triangles.length);
      expect(c2d.polys.some((p) => p.color === SHROUD_DANGER)).toBe(true);
      expect(c2d.polys.some((p) => p.color === THERMAL_CRITICAL_FLASH)).toBe(true);

      // 5C. Straddling clipBounds (param 12) + inDangerZone=true (param 13) strictly clamps all vertices
      const wglClip = new WebGLSpyGraphics();
      const c2dClip = new Canvas2DSpyGraphics();
      drawTurretBarrelProfile(wglClip, cx, cy, -Math.PI * 0.5, 0, delivery, 0.94, true, true, 1.0, false, clip, true);
      drawTurretBarrelProfile(
        c2dClip as unknown as GraphicsLike,
        cx,
        cy,
        -Math.PI * 0.5,
        0,
        delivery,
        0.94,
        true,
        true,
        1.0,
        false,
        clip,
        true,
      );
      expect(wglClip.triangles.length).toBeGreaterThan(0);
      expect(c2dClip.polys.length).toBeGreaterThan(0);
      for (const t of wglClip.triangles) {
        for (const x of [t.x0, t.x1, t.x2]) {
          expect(x).toBeGreaterThanOrEqual(clip.minX - 1e-6);
          expect(x).toBeLessThanOrEqual(clip.maxX + 1e-6);
        }
        for (const y of [t.y0, t.y1, t.y2]) {
          expect(y).toBeGreaterThanOrEqual(clip.minY - 1e-6);
          expect(y).toBeLessThanOrEqual(clip.maxY + 1e-6);
        }
      }
      for (const poly of c2dClip.polys) {
        for (const [x, y] of poly.points) {
          expect(x).toBeGreaterThanOrEqual(clip.minX - 1e-6);
          expect(x).toBeLessThanOrEqual(clip.maxX + 1e-6);
          expect(y).toBeGreaterThanOrEqual(clip.minY - 1e-6);
          expect(y).toBeLessThanOrEqual(clip.maxY + 1e-6);
        }
      }

      // 5D. Disjoint / invalid / null clipBounds with inDangerZone=true emit 0 primitives & 0 orphan fillStyle
      const orphanSpy = new WebGLSpyGraphics();
      drawTurretBarrelProfile(orphanSpy, cx, cy, -Math.PI * 0.5, 0, delivery, 0.94, true, true, 1.0, false, disjointClip, true);
      drawTurretBarrelProfile(orphanSpy, cx, cy, -Math.PI * 0.5, 0, delivery, 0.94, true, true, 1.0, false, invalidClip, true);
      drawTurretBarrelProfile(
        orphanSpy,
        cx,
        cy,
        -Math.PI * 0.5,
        0,
        delivery,
        0.94,
        true,
        true,
        1.0,
        false,
        null as unknown as TurretClipBounds,
        true,
      );
      expect(orphanSpy.triangles.length).toBe(0);
      expect(orphanSpy.fillStyleCalls).toBe(0);
    }

    // 5E. Bad Flash inputs fail closed to exact Flash-OFF parity; finite > 1 clamps cleanly to 1.0
    const offSpy = new WebGLSpyGraphics();
    const maxSpy = new WebGLSpyGraphics();
    drawTurretBarrelProfile(offSpy, cx, cy, -Math.PI * 0.5, 0, 'pierce_slug', 0.94, true, false, 0, false, undefined, true);
    drawTurretBarrelProfile(maxSpy, cx, cy, -Math.PI * 0.5, 0, 'pierce_slug', 0.94, true, true, 1.0, false, undefined, true);
    for (const badFlash of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5, 1e308] as const) {
      const badSpy = new WebGLSpyGraphics();
      drawTurretBarrelProfile(badSpy, cx, cy, -Math.PI * 0.5, 0, 'pierce_slug', 0.94, true, true, badFlash, false, undefined, true);
      expect(badSpy.triangles, `badFlash=${String(badFlash)} fails closed to Flash-OFF`).toEqual(offSpy.triangles);
    }
    const clampSpy = new WebGLSpyGraphics();
    drawTurretBarrelProfile(clampSpy, cx, cy, -Math.PI * 0.5, 0, 'pierce_slug', 0.94, true, true, 2.5, false, undefined, true);
    expect(clampSpy.triangles, 'finite > 1 clamps to 1.0').toEqual(maxSpy.triangles);

    // 5F. Zero per-frame Array allocations across 60 frames with inDangerZone=true
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    try {
      const hot = createFastBatchHarness(false);
      for (let f = 0; f < 60; f += 1) {
        hot.gfx.clear();
        const delivery = TURRET_DELIVERIES[f % TURRET_DELIVERIES.length]!;
        drawTurretBarrelProfile(
          hot.gfx as unknown as GraphicsLike,
          cx,
          cy,
          -Math.PI * 0.5 + ((f % 5) - 2) * 0.1,
          f % 4,
          delivery,
          0.94,
          true,
          true,
          (f % 11) / 10,
          false,
          undefined,
          true,
        );
      }
      expect(filterSpy).not.toHaveBeenCalled();
      expect(mapSpy).not.toHaveBeenCalled();
      expect(sliceSpy).not.toHaveBeenCalled();
    } finally {
      filterSpy.mockRestore();
      mapSpy.mockRestore();
      sliceSpy.mockRestore();
    }
  });
});
