import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SimState } from '../src/sim/types.ts';
import { TURRET_MUZZLE_LENGTH } from '../src/sim/constants.ts';
import {
  DEFAULT_ACCESSIBILITY,
  TURRET_BARREL_MORTAR_LIP_FLASH_HEX,
  TURRET_BARREL_MORTAR_LIP_STEADY_HEX,
  TURRET_BARREL_STEEL_TRIM_FLASH_HEX,
  TURRET_BARREL_STEEL_TRIM_STEADY_HEX,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';

const BARREL_CONTOUR_DARK_HEX = 0x0c0f14;
const AEGIS_BARRIER_RING_R = 28.2;
const AEGIS_BARRIER_OUTER_R = 29.3;

const directFastCounters = { quadHits: 0 };

vi.mock('../src/render/fastGraphicsBatch', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/render/fastGraphicsBatch.ts')>();
  return {
    ...actual,
    tryFillQuadFastBatch(
      gfx: unknown,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      x3: number,
      y3: number,
    ): boolean {
      const ok = actual.tryFillQuadFastBatch(gfx, x0, y0, x1, y1, x2, y2, x3, y3);
      if (ok) {
        directFastCounters.quadHits += 1;
      }
      return ok;
    },
  };
});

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

interface RecordedPoly {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

interface RecordedStroke {
  readonly order: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class WebGLSpyGraphics {
  fillColor = 0xffffff;
  fillAlpha = 1;
  lineWidth = 1;
  lineColor = 0xffffff;
  lineAlpha = 1;
  triangles: RecordedTri[] = [];
  strokePathCalls = 0;
  fillPathCalls = 0;
  nanCount = 0;
  depth = 0;
  private seq = 0;

  clear(): this {
    this.triangles.length = 0;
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
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
      this.nanCount += 1;
    }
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
  strokeRect(): this {
    return this;
  }
  fillCircle(): this {
    return this;
  }
  strokeCircle(): this {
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
    return this;
  }
  generateTexture(): this {
    return this;
  }
  destroy(): void {}
}

class Canvas2DSpyGraphics {
  fillColor = 0xffffff;
  fillAlpha = 1;
  lineWidth = 1;
  lineColor = 0xffffff;
  lineAlpha = 1;
  polys: RecordedPoly[] = [];
  strokes: RecordedStroke[] = [];
  strokePathCalls = 0;
  nanCount = 0;
  private seq = 0;
  private pts: Array<readonly [number, number]> = [];

  clear(): this {
    this.polys.length = 0;
    this.strokes.length = 0;
    this.strokePathCalls = 0;
    this.nanCount = 0;
    this.seq = 0;
    this.pts = [];
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
      this.nanCount += 1;
    }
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
    this.strokes.push({
      order: this.seq++,
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
      points: this.pts.slice(),
    });
    return this;
  }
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

function mountAshrainScene(): {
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
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
  s.sim.turret.spec = { ...s.sim.turret.spec, delivery: 'rapid_stream', maxHeat: 100 };
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  return { s, worldGfx, fxGfx };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    activeScenes.pop()!.events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// WCAG 1.4.11 float & 8-bit luminance / contrast helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLin(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return 0.2126 * srgbToLin(rgb[0]) + 0.7152 * srgbToLin(rgb[1]) + 0.0722 * srgbToLin(rgb[2]);
}

function hexLum(hex: number): number {
  return rgbLum(unpackHex(hex));
}

function contrastHex(fg: number, bg: number): number {
  const l1 = hexLum(fg);
  const l2 = hexLum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendFloatLum(fg: number, alpha: number, bg: number): number {
  const f = unpackHex(fg);
  const b = unpackHex(bg);
  const a = Math.max(0, Math.min(1, alpha));
  return rgbLum([
    f[0] * a + b[0] * (1 - a),
    f[1] * a + b[1] * (1 - a),
    f[2] * a + b[2] * (1 - a),
  ]);
}

function blend8BitLum(fg: number, alpha: number, bg: number): number {
  const f = unpackHex(fg);
  const b = unpackHex(bg);
  const a = Math.max(0, Math.min(1, alpha));
  return rgbLum([
    Math.round(f[0] * a + b[0] * (1 - a)),
    Math.round(f[1] * a + b[1] * (1 - a)),
    Math.round(f[2] * a + b[2] * (1 - a)),
  ]);
}

function deriveTurretCenter(
  worldGfx: WebGLSpyGraphics,
  baseTx: number,
  baseTy: number,
  overheated: boolean,
): { tx: number; ty: number } {
  const capStrokeColor = overheated ? 0xfecaca : 0x0f172a;
  const capTris = worldGfx.triangles.filter((t) => {
    if (t.color !== capStrokeColor || t.alpha !== 1) return false;
    const cx = (t.x0 + t.x1 + t.x2) / 3;
    const cy = (t.y0 + t.y1 + t.y2) / 3;
    return Math.hypot(cx - baseTx, cy - baseTy) <= 22;
  });
  expect(capTris.length).toBeGreaterThanOrEqual(16);
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const t of capTris) {
    for (const [px, py] of [[t.x0, t.y0], [t.x1, t.y1], [t.x2, t.y2]] as const) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
  }
  return { tx: (minX + maxX) * 0.5, ty: (minY + maxY) * 0.5 };
}

function projectTriAlongAim(
  t: RecordedTri,
  tx: number,
  ty: number,
  angle: number,
): { minAxial: number; maxAxial: number; minSignedLat: number; maxSignedLat: number; maxAbsLat: number } {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const perpX = -sin;
  const perpY = cos;
  let minAxial = Number.POSITIVE_INFINITY;
  let maxAxial = Number.NEGATIVE_INFINITY;
  let minSignedLat = Number.POSITIVE_INFINITY;
  let maxSignedLat = Number.NEGATIVE_INFINITY;
  let maxAbsLat = 0;
  for (const [px, py] of [[t.x0, t.y0], [t.x1, t.y1], [t.x2, t.y2]] as const) {
    const dx = px - tx;
    const dy = py - ty;
    const axial = dx * cos + dy * sin;
    const lat = dx * perpX + dy * perpY;
    if (axial < minAxial) minAxial = axial;
    if (axial > maxAxial) maxAxial = axial;
    if (lat < minSignedLat) minSignedLat = lat;
    if (lat > maxSignedLat) maxSignedLat = lat;
    if (Math.abs(lat) > maxAbsLat) maxAbsLat = Math.abs(lat);
  }
  return { minAxial, maxAxial, minSignedLat, maxSignedLat, maxAbsLat };
}

function createFastBatchGraphicsHarness() {
  const vertexCapacity = 8_192;
  const buf = new ArrayBuffer(vertexCapacity * 28);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
  let totalFlushedVerts = 0;
  let nonFiniteVerts = 0;
  let strokePathCalls = 0;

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
      for (let i = 0; i < pipeline.vertexCount; i += 1) {
        const x = f32[i * 7]!;
        const y = f32[i * 7 + 1]!;
        if (!Number.isFinite(x) || !Number.isFinite(y)) nonFiniteVerts += 1;
      }
      totalFlushedVerts += pipeline.vertexCount;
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
      strokePathCalls += 1;
      gfx.commandBuffer.push(9);
      return gfx;
    },
    renderWebGL() {},
    renderCanvas() {},
    preDestroy() {},
  };

  expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);

  const flushAndStats = () => {
    totalFlushedVerts = 0;
    nonFiniteVerts = 0;
    pipeline.vertexCount = 0;
    pipeline.currentBatch = null;
    (gfx.renderWebGL as unknown as (r: unknown, s: unknown, c: unknown) => void)(renderer, gfx, camera);
    pipeline.flush();
    return {
      totalFlushedVerts,
      nonFiniteVerts,
      strokePathCalls,
      stats: getFastWebGLGraphicsBatchStats(gfx),
    };
  };

  return { gfx, flushAndStats };
}

describe('[M5-5] Ashrain (rapid_stream) Live-Combat Barrel Readability', () => {
  it('renders dark-backed slotted muzzle-brake shroud + amber crown lip protruding past r=28.2 Aegis barrier across rest/recoil/danger/overheat while preserving exact 2-tri 0x11151d slot & paint order', () => {
    const { s, worldGfx, fxGfx } = mountAshrainScene();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };

    const scenarios: ReadonlyArray<{
      readonly label: string;
      readonly recoil: number;
      readonly heatRatio: number;
      readonly overheated: boolean;
      readonly ventBarrierHp: number;
      readonly expectSlot: boolean;
      readonly expectClearsAegisOuter: boolean;
      readonly expectCoolingRibs: boolean;
    }> = [
      { label: 'calm rest (no barrier)', recoil: 0, heatRatio: 0.1, overheated: false, ventBarrierHp: 0, expectSlot: false, expectClearsAegisOuter: true, expectCoolingRibs: true },
      { label: 'calm rest + Aegis barrier', recoil: 0, heatRatio: 0.1, overheated: false, ventBarrierHp: 36, expectSlot: false, expectClearsAegisOuter: true, expectCoolingRibs: true },
      { label: 'redline rest + Aegis barrier', recoil: 0, heatRatio: 0.84, overheated: false, ventBarrierHp: 36, expectSlot: true, expectClearsAegisOuter: true, expectCoolingRibs: true },
      { label: 'redline moderate recoil + Aegis barrier', recoil: 0.5, heatRatio: 0.84, overheated: false, ventBarrierHp: 36, expectSlot: true, expectClearsAegisOuter: true, expectCoolingRibs: true },
      { label: 'redline full recoil + Aegis barrier', recoil: 1.0, heatRatio: 0.84, overheated: false, ventBarrierHp: 36, expectSlot: true, expectClearsAegisOuter: true, expectCoolingRibs: true },
      { label: 'danger full recoil + Aegis barrier', recoil: 1.0, heatRatio: 0.94, overheated: false, ventBarrierHp: 36, expectSlot: true, expectClearsAegisOuter: true, expectCoolingRibs: true },
      { label: 'overheat rest + Aegis barrier', recoil: 0, heatRatio: 1.0, overheated: true, ventBarrierHp: 36, expectSlot: true, expectClearsAegisOuter: true, expectCoolingRibs: true },
      { label: 'overheat full recoil + Aegis barrier', recoil: 1.0, heatRatio: 1.0, overheated: true, ventBarrierHp: 36, expectSlot: true, expectClearsAegisOuter: false, expectCoolingRibs: false },
    ];

    const aimAngle = -Math.PI / 2;
    const baseTx = s.sim.turret.x;
    const baseTy = s.sim.turret.y;

    for (const sc of scenarios) {
      s.sim.turret.overheated = sc.overheated;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * sc.heatRatio;
      s.sim.turret.inRedlineZone = sc.heatRatio >= 0.7 && !sc.overheated;
      s.sim.cardMods.ventBarrierMax = 36;
      s.sim.cardMods.ventBarrierHp = sc.ventBarrierHp;

      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, aimAngle, sc.recoil);

      expect(worldGfx.strokePathCalls, `${sc.label}: 0 WebGL strokePath`).toBe(0);
      expect(fxGfx.strokePathCalls, `${sc.label}: 0 fxGfx strokePath`).toBe(0);
      expect(worldGfx.nanCount + fxGfx.nanCount, `${sc.label}: 0 NaN`).toBe(0);

      const { tx, ty } = deriveTurretCenter(worldGfx, baseTx, baseTy, sc.overheated);
      const totalRetract = sc.recoil * 7.5 + (sc.overheated ? 4.5 : 0);
      const barrelEnd = TURRET_MUZZLE_LENGTH - totalRetract;

      // Muzzle-brake shroud components
      const darkTris = worldGfx.triangles.filter((t) => t.color === BARREL_CONTOUR_DARK_HEX && t.alpha === 1);
      const steelTris = worldGfx.triangles.filter((t) => t.color === TURRET_BARREL_STEEL_TRIM_FLASH_HEX && t.alpha === 1);
      const lipTris = worldGfx.triangles.filter((t) => t.color === TURRET_BARREL_MORTAR_LIP_FLASH_HEX && t.alpha === 1);

      expect(lipTris.length, `${sc.label}: amber crown lip emitted (2 tris)`).toBe(2);
      const lipProj = lipTris.map((t) => projectTriAlongAim(t, tx, ty, aimAngle));
      const lipMaxAxial = Math.max(...lipProj.map((p) => p.maxAxial));
      const lipMaxLat = Math.max(...lipProj.map((p) => p.maxAbsLat));
      expect(lipMaxAxial, `${sc.label}: amber crown lip reaches barrelEnd + 3.9`).toBeCloseTo(barrelEnd + 3.9, 1);
      expect(lipMaxLat, `${sc.label}: amber crown lip maxLat <= 5.9`).toBeLessThanOrEqual(5.9);

      // Protruding shroud dark backing (2 tris) + twin exhaust notches (4 tris)
      const shroudDarkTris = darkTris.filter((t) => projectTriAlongAim(t, tx, ty, aimAngle).maxAxial > barrelEnd);
      expect(shroudDarkTris.length, `${sc.label}: muzzle shroud backing + twin notches = 6 tris`).toBe(6);
      const shroudMaxAxial = Math.max(...shroudDarkTris.map((t) => projectTriAlongAim(t, tx, ty, aimAngle).maxAxial));
      const shroudMaxLat = Math.max(...shroudDarkTris.map((t) => projectTriAlongAim(t, tx, ty, aimAngle).maxAbsLat));
      expect(shroudMaxAxial, `${sc.label}: shroud tip reaches barrelEnd + 4.8`).toBeCloseTo(barrelEnd + 4.8, 1);
      expect(shroudMaxLat, `${sc.label}: shroud maxLat <= 5.85`).toBeLessThanOrEqual(5.85);

      // Muzzle-brake steel collar (2 tris)
      const shroudSteelTris = steelTris.filter((t) => projectTriAlongAim(t, tx, ty, aimAngle).maxAxial > barrelEnd);
      expect(shroudSteelTris.length, `${sc.label}: muzzle brake steel collar = 2 tris`).toBe(2);

      // Aegis r=28.2 barrier clearance check
      if (sc.expectClearsAegisOuter) {
        expect(
          shroudMaxAxial,
          `${sc.label}: shroud tip (${shroudMaxAxial.toFixed(2)}) protrudes cleanly past r=${AEGIS_BARRIER_OUTER_R} Aegis barrier outer rim`,
        ).toBeGreaterThan(AEGIS_BARRIER_OUTER_R + 1.5);
        expect(
          lipMaxAxial,
          `${sc.label}: amber crown lip (${lipMaxAxial.toFixed(2)}) protrudes cleanly past r=${AEGIS_BARRIER_RING_R} Aegis barrier`,
        ).toBeGreaterThan(AEGIS_BARRIER_RING_R + 1.5);
      }

      // Layer ordering inside muzzle shroud: backing < steel collar < side notches < amber crown lip
      const shroudBackOrders = shroudDarkTris
        .filter((t) => projectTriAlongAim(t, tx, ty, aimAngle).maxAxial > barrelEnd + 3.0)
        .map((t) => t.order);
      const notchOrders = shroudDarkTris
        .filter((t) => projectTriAlongAim(t, tx, ty, aimAngle).maxAxial <= barrelEnd + 3.0)
        .map((t) => t.order);
      const shroudSteelOrders = shroudSteelTris.map((t) => t.order);
      const lipOrders = lipTris.map((t) => t.order);
      expect(shroudBackOrders.length).toBe(2);
      expect(notchOrders.length).toBe(4);
      expect(Math.max(...shroudBackOrders)).toBeLessThan(Math.min(...shroudSteelOrders));
      expect(Math.max(...shroudSteelOrders)).toBeLessThan(Math.min(...notchOrders));
      expect(Math.max(...notchOrders)).toBeLessThan(Math.min(...lipOrders));

      // Verify twin cooling ribs stay strictly outside |lat| > 5.0 and strictly inside jacket flanks (|lat| <= 8.5)
      const ribDarkTris = darkTris.filter((t) => projectTriAlongAim(t, tx, ty, aimAngle).maxAxial <= barrelEnd);
      const ribSteelTris = steelTris.filter((t) => projectTriAlongAim(t, tx, ty, aimAngle).maxAxial <= barrelEnd);
      if (sc.expectCoolingRibs) {
        expect(ribDarkTris.length, `${sc.label}: twin dark cooling-rib backings = 4 tris`).toBe(4);
        expect(ribSteelTris.length, `${sc.label}: twin bright cooling-rib steel rails = 4 tris`).toBe(4);

        const leftSteel = ribSteelTris.filter((t) => projectTriAlongAim(t, tx, ty, aimAngle).maxSignedLat < 0);
        const rightSteel = ribSteelTris.filter((t) => projectTriAlongAim(t, tx, ty, aimAngle).minSignedLat > 0);
        expect(leftSteel.length, `${sc.label}: left cooling rib = 2 tris`).toBe(2);
        expect(rightSteel.length, `${sc.label}: right cooling rib = 2 tris`).toBe(2);

        for (const rt of [...ribDarkTris, ...ribSteelTris]) {
          const p = projectTriAlongAim(rt, tx, ty, aimAngle);
          const minAbsLat = Math.min(Math.abs(p.minSignedLat), Math.abs(p.maxSignedLat));
          expect(minAbsLat, `${sc.label}: rib clears slotHalfW=5.0`).toBeGreaterThan(5.0 + 0.5);
          expect(p.maxAbsLat, `${sc.label}: rib stays inside jacket halfW=8.5`).toBeLessThanOrEqual(8.5);
          expect(p.minAxial, `${sc.label}: rib clears r=16 turret cap`).toBeGreaterThanOrEqual(16.49);
          expect(p.maxAxial, `${sc.label}: rib stays inside jacket front barrelEnd-9`).toBeLessThanOrEqual(barrelEnd - 8.99);
          expect(p.maxAxial, `${sc.label}: rib has positive non-inverted axial length`).toBeGreaterThan(p.minAxial);
        }

        // Steel ribs strictly inside lat ±[6.2 .. 7.9] and symmetric left vs right
        const leftLats = leftSteel.map((t) => projectTriAlongAim(t, tx, ty, aimAngle));
        const rightLats = rightSteel.map((t) => projectTriAlongAim(t, tx, ty, aimAngle));
        expect(Math.min(...leftLats.map((p) => p.minSignedLat))).toBeCloseTo(-7.9, 2);
        expect(Math.max(...leftLats.map((p) => p.maxSignedLat))).toBeCloseTo(-6.2, 2);
        expect(Math.min(...rightLats.map((p) => p.minSignedLat))).toBeCloseTo(6.2, 2);
        expect(Math.max(...rightLats.map((p) => p.maxSignedLat))).toBeCloseTo(7.9, 2);
      } else {
        // Extreme overheat full recoil retracts jacket behind r=16 cap -> zero degenerate rib quads
        expect(ribDarkTris.length, `${sc.label}: retracted jacket skips cooling-rib backings`).toBe(0);
        expect(ribSteelTris.length, `${sc.label}: retracted jacket skips cooling-rib steel`).toBe(0);
      }

      // Verify exact R13/R15/R16/R28-2 0x11151d recessed slot & fxGfx barrelGlow contract
      const slotIndices: number[] = [];
      for (let i = 0; i < worldGfx.triangles.length; i += 1) {
        const t = worldGfx.triangles[i]!;
        if (t.color === 0x11151d && t.alpha === 1) {
          slotIndices.push(i);
        }
      }
      if (sc.expectSlot) {
        expect(slotIndices.length, `${sc.label}: exact 2-tri 0x11151d thermal vent slot`).toBe(2);
        const firstSlotIdx = slotIndices[0]!;
        const slotMinAxial = Math.min(
          ...slotIndices.map((idx) => projectTriAlongAim(worldGfx.triangles[idx]!, tx, ty, aimAngle).minAxial),
        );
        const slotMaxAxial = Math.max(
          ...slotIndices.map((idx) => projectTriAlongAim(worldGfx.triangles[idx]!, tx, ty, aimAngle).maxAxial),
        );
        expect(slotMinAxial, `${sc.label}: 0x11151d slot clears r=16 turret cap`).toBeGreaterThanOrEqual(15.9);

        // Every protruding muzzle triangle + all new barrel trim/contour triangles MUST precede firstSlotIdx
        for (let i = 0; i < worldGfx.triangles.length; i += 1) {
          const t = worldGfx.triangles[i]!;
          const p = projectTriAlongAim(t, tx, ty, aimAngle);
          if (p.maxAxial > slotMaxAxial + 0.5 && p.maxAbsLat <= 6.0 && t.color !== 0x11151d) {
            expect(i, `${sc.label}: protruding muzzle tri #${i} before 0x11151d slot #${firstSlotIdx}`).toBeLessThan(firstSlotIdx);
          }
        }
        expect(Math.max(...lipTris.map((t) => t.order))).toBeLessThan(worldGfx.triangles[firstSlotIdx]!.order);

        // fxGfx barrelGlow (2 tris) sits 100% inside 0x11151d slot & has 0% overlap with cooling ribs
        const glowTris = fxGfx.triangles.filter((t) => {
          const p = projectTriAlongAim(t, tx, ty, aimAngle);
          return p.maxAbsLat > 2.5 && p.maxAbsLat < 4.5 && p.minAxial >= 10 && p.maxAxial <= 30 && t.color !== 0x11151d;
        });
        expect(glowTris.length, `${sc.label}: barrelGlow 2 tris on fxGfx`).toBe(2);
        for (const gt of glowTris) {
          const gp = projectTriAlongAim(gt, tx, ty, aimAngle);
          expect(gp.minAxial).toBeGreaterThanOrEqual(slotMinAxial + 0.5);
          expect(gp.maxAxial).toBeLessThanOrEqual(slotMaxAxial - 0.5);
          expect(gp.maxAbsLat).toBeLessThanOrEqual(4.5);
        }
      } else {
        expect(slotIndices.length, `${sc.label}: calm heat emits 0 thermal vent slot tris`).toBe(0);
      }

      // Never emit opaque 0x0d1015 on barrel so #49 aegisDischarge isolated-idle 96-tri worldGfx contract stays intact
      expect(
        worldGfx.triangles.filter((t) => t.color === 0x0d1015 && t.alpha === 1).length,
        `${sc.label}: barrel never emits opaque 0x0d1015 on worldGfx`,
      ).toBe(0);
    }

    // Explicit #49 aegisDischarge isolated cool/idle 96-tri 0x0d1015 worldGfx contract preservation check
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.sim.turret.inRedlineZone = false;
    s.sim.turret.throttleTier = 0;
    s.sim.cardMods.ventBarrierHp = 0;
    s.aegisDischargeFlashMs = 220;
    s.aegisDischargeFlashBright = true;
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, aimAngle, 0);
    expect(worldGfx.triangles.filter((t) => t.color === 0x0d1015).length).toBe(96);
    expect(fxGfx.triangles.length).toBe(96);
  });

  it('enforces WCAG 1.4.11 >= 5.7:1 / >= 10.6:1 contrast, strict 6-tier [B] Flash monotonicity, Flash-OFF time invariance, reducedMotion steady fallback & non-finite fail-closed', () => {
    const { s, worldGfx, fxGfx } = mountAshrainScene();
    s.sim.turret.heat = 82;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.overheated = false;
    s.sim.cardMods.ventBarrierMax = 36;
    s.sim.cardMods.ventBarrierHp = 36;

    // 1. Static WCAG 1.4.11 contrast floor verification on steady palettes
    expect(contrastHex(TURRET_BARREL_STEEL_TRIM_STEADY_HEX, 0x374151)).toBeGreaterThanOrEqual(5.7);
    expect(contrastHex(TURRET_BARREL_STEEL_TRIM_STEADY_HEX, 0x25282f)).toBeGreaterThanOrEqual(8.2);
    expect(contrastHex(TURRET_BARREL_STEEL_TRIM_STEADY_HEX, 0x0d1015)).toBeGreaterThanOrEqual(10.6);
    expect(contrastHex(TURRET_BARREL_STEEL_TRIM_STEADY_HEX, BARREL_CONTOUR_DARK_HEX)).toBeGreaterThanOrEqual(10.7);

    expect(contrastHex(TURRET_BARREL_MORTAR_LIP_STEADY_HEX, 0x374151)).toBeGreaterThanOrEqual(6.0);
    expect(contrastHex(TURRET_BARREL_MORTAR_LIP_STEADY_HEX, 0x25282f)).toBeGreaterThanOrEqual(8.7);
    expect(contrastHex(TURRET_BARREL_MORTAR_LIP_STEADY_HEX, 0x0d1015)).toBeGreaterThanOrEqual(11.2);
    expect(contrastHex(TURRET_BARREL_MORTAR_LIP_STEADY_HEX, BARREL_CONTOUR_DARK_HEX)).toBeGreaterThanOrEqual(11.3);

    // 2. Strict 6-tier [B] Flash monotonicity (OFF / 0% / 25% / 50% / 75% / 100%)
    const tiers = [
      { label: 'OFF', flashEnabled: false, flashIntensity: 0 },
      { label: '0%', flashEnabled: true, flashIntensity: 0 },
      { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
      { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    const sampled: Array<{ label: string; steelColor: number; lipColor: number }> = [];
    for (const tier of tiers) {
      s.prefersReducedMotion = false;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: tier.flashEnabled,
        flashIntensity: tier.flashIntensity,
        reducedMotion: false,
      };
      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);

      const { tx, ty } = deriveTurretCenter(worldGfx, s.sim.turret.x, s.sim.turret.y, false);
      // Locate cooling-rib steel tri (|lat| in [6.2, 7.9], color !== dark contour) & amber crown lip (maxAxial ~ 37.9)
      const ribSteelTri = worldGfx.triangles.find((t) => {
        if (t.color === BARREL_CONTOUR_DARK_HEX || t.alpha !== 1) return false;
        const p = projectTriAlongAim(t, tx, ty, -Math.PI / 2);
        return p.minSignedLat >= 6.1 && p.maxSignedLat <= 8.0 && p.minAxial >= 16.5 && p.maxAxial <= 25.1;
      });
      const lipTri = worldGfx.triangles.find((t) => {
        if (t.color === BARREL_CONTOUR_DARK_HEX || t.alpha !== 1) return false;
        const p = projectTriAlongAim(t, tx, ty, -Math.PI / 2);
        return p.minAxial >= TURRET_MUZZLE_LENGTH + 2.2 && p.maxAxial <= TURRET_MUZZLE_LENGTH + 4.0 && p.maxAbsLat <= 4.9;
      });
      expect(ribSteelTri, `${tier.label}: steel trim tri found`).toBeDefined();
      expect(lipTri, `${tier.label}: amber crown lip tri found`).toBeDefined();
      sampled.push({ label: tier.label, steelColor: ribSteelTri!.color, lipColor: lipTri!.color });
    }

    expect(sampled[0]!.steelColor).toBe(TURRET_BARREL_STEEL_TRIM_STEADY_HEX);
    expect(sampled[1]!.steelColor).toBe(TURRET_BARREL_STEEL_TRIM_STEADY_HEX);
    expect(sampled[5]!.steelColor).toBe(TURRET_BARREL_STEEL_TRIM_FLASH_HEX);

    expect(sampled[0]!.lipColor).toBe(TURRET_BARREL_MORTAR_LIP_STEADY_HEX);
    expect(sampled[1]!.lipColor).toBe(TURRET_BARREL_MORTAR_LIP_STEADY_HEX);
    expect(sampled[5]!.lipColor).toBe(TURRET_BARREL_MORTAR_LIP_FLASH_HEX);

    const bgs = [BARREL_CONTOUR_DARK_HEX, 0x0d1015, 0x1f242d, 0x25282f, 0x374151] as const;
    for (let i = 1; i < sampled.length; i += 1) {
      const prev = sampled[i - 1]!;
      const cur = sampled[i]!;
      expect(hexLum(cur.steelColor), `steel raw lum ${prev.label}->${cur.label}`).toBeGreaterThanOrEqual(hexLum(prev.steelColor));
      expect(hexLum(cur.lipColor), `lip raw lum ${prev.label}->${cur.label}`).toBeGreaterThanOrEqual(hexLum(prev.lipColor));
      for (const bg of bgs) {
        expect(blendFloatLum(cur.steelColor, 1, bg)).toBeGreaterThanOrEqual(blendFloatLum(prev.steelColor, 1, bg));
        expect(blend8BitLum(cur.steelColor, 1, bg)).toBeGreaterThanOrEqual(blend8BitLum(prev.steelColor, 1, bg));
        expect(blendFloatLum(cur.lipColor, 1, bg)).toBeGreaterThanOrEqual(blendFloatLum(prev.lipColor, 1, bg));
        expect(blend8BitLum(cur.lipColor, 1, bg)).toBeGreaterThanOrEqual(blend8BitLum(prev.lipColor, 1, bg));
      }
    }
    expect(hexLum(sampled[5]!.steelColor)).toBeGreaterThan(hexLum(sampled[0]!.steelColor));
    expect(hexLum(sampled[5]!.lipColor)).toBeGreaterThan(hexLum(sampled[0]!.lipColor));

    // 3. Flash-OFF 100% time invariance across calm & overheated states
    for (const overheated of [false, true]) {
      s.sim.turret.overheated = overheated;
      s.sim.turret.heat = overheated ? 100 : 82;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
      let baselineColors: number[] | null = null;
      for (const tMs of [0, 137, 412, 889, 2500, 9999]) {
        s.visualTimeMs = tMs;
        worldGfx.clear();
        fxGfx.clear();
        s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
        const barrelTris = worldGfx.triangles.filter(
          (t) =>
            t.color === BARREL_CONTOUR_DARK_HEX ||
            t.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX ||
            t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX,
        );
        expect(barrelTris.length, `overheated=${overheated} t=${tMs}: exact 18 new barrel tris`).toBe(18);
        const signature = barrelTris.map((t) => t.color);
        if (baselineColors === null) baselineColors = signature;
        else expect(signature).toEqual(baselineColors);
      }
    }

    // 4. reducedMotion === true (both accessibility & OS prefersReducedMotion) locks strictly to steady palettes
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 82;
    for (const rmMode of [
      { label: 'accessibility.reducedMotion', a11yRm: true, osRm: false },
      { label: 'prefersReducedMotion', a11yRm: false, osRm: true },
    ] as const) {
      s.prefersReducedMotion = rmMode.osRm;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: rmMode.a11yRm };
      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
      expect(
        worldGfx.triangles.filter((t) => t.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX).length,
        `${rmMode.label}: steel trim locked steady (6 tris)`,
      ).toBe(6);
      expect(
        worldGfx.triangles.filter((t) => t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX).length,
        `${rmMode.label}: crown lip locked steady (2 tris)`,
      ).toBe(2);
      expect(
        worldGfx.triangles.filter((t) => t.color === TURRET_BARREL_STEEL_TRIM_FLASH_HEX).length,
        `${rmMode.label}: 0 flash steel tris`,
      ).toBe(0);
      expect(
        worldGfx.triangles.filter((t) => t.color === TURRET_BARREL_MORTAR_LIP_FLASH_HEX).length,
        `${rmMode.label}: 0 flash lip tris`,
      ).toBe(0);
    }

    // 5. Non-finite flashIntensity fails closed to steady palettes with 0 NaN
    s.prefersReducedMotion = false;
    for (const badFi of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: badFi, reducedMotion: false };
      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
      expect(worldGfx.nanCount + fxGfx.nanCount).toBe(0);
      expect(worldGfx.triangles.filter((t) => t.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX).length).toBe(6);
      expect(worldGfx.triangles.filter((t) => t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX).length).toBe(2);
    }
  });

  it('routes WebGL 100% through tryFillQuadFastBatch / SEG_FAST (0 strokePath, 0 SEG_LEGACY, 0 NaN), keeps Canvas2D fillPath parity, handles arbitrary angles, and never throws on partial Graphics', () => {
    const { s } = mountAshrainScene();
    s.sim.turret.heat = 82;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.overheated = false;
    s.sim.cardMods.ventBarrierMax = 36;
    s.sim.cardMods.ventBarrierHp = 36;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5, reducedMotion: false };

    // 1. WebGL fast-batch SEG_FAST verification
    const fastWorld = createFastBatchGraphicsHarness();
    const fastFx = createFastBatchGraphicsHarness();
    directFastCounters.quadHits = 0;
    s.drawTurret(fastWorld.gfx, fastFx.gfx, -Math.PI / 2, 0);
    const wRes = fastWorld.flushAndStats();
    const fRes = fastFx.flushAndStats();

    expect(directFastCounters.quadHits, 'barrel ribs/shroud/notches/lip route directly through tryFillQuadFastBatch').toBeGreaterThanOrEqual(9);
    expect(wRes.strokePathCalls).toBe(0);
    expect(fRes.strokePathCalls).toBe(0);
    expect(wRes.nonFiniteVerts + fRes.nonFiniteVerts).toBe(0);
    expect(wRes.stats?.hasLegacySeg).toBe(false);
    expect(wRes.stats?.legacyCmdCount).toBe(0);
    expect(wRes.stats?.hasFastSeg).toBe(true);
    expect(fRes.stats?.hasLegacySeg).toBe(false);
    expect(fRes.stats?.legacyCmdCount).toBe(0);
    expect(wRes.totalFlushedVerts).toBeGreaterThan(0);

    // 2. Canvas2D fallback parity (0 strokePath on new ribs/shroud/notches/lip, exact 9 closed fillPath quads)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
    const c2dWorld = new Canvas2DSpyGraphics();
    const c2dFx = new Canvas2DSpyGraphics();
    s.drawTurret(c2dWorld, c2dFx, -Math.PI / 2, 0);
    expect(c2dWorld.nanCount + c2dFx.nanCount).toBe(0);

    const c2dDarkPolys = c2dWorld.polys.filter((p) => p.color === BARREL_CONTOUR_DARK_HEX && p.alpha === 1);
    const c2dSteelPolys = c2dWorld.polys.filter((p) => p.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX && p.alpha === 1);
    const c2dLipPolys = c2dWorld.polys.filter((p) => p.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX && p.alpha === 1);
    expect(c2dDarkPolys.length, 'Canvas2D: 2 rib backings + 1 shroud backing + 2 exhaust notches = 5 quads').toBe(5);
    expect(c2dSteelPolys.length, 'Canvas2D: 2 rib steel rails + 1 shroud steel collar = 3 quads').toBe(3);
    expect(c2dLipPolys.length, 'Canvas2D: 1 amber crown lip quad').toBe(1);
    for (const poly of [...c2dDarkPolys, ...c2dSteelPolys, ...c2dLipPolys]) {
      expect(poly.points.length).toBe(4);
    }
    // Zero strokePath calls using our new barrel trim / contour / crown lip colors
    const badStrokes = c2dWorld.strokes.filter(
      (st) =>
        st.color === BARREL_CONTOUR_DARK_HEX ||
        st.color === TURRET_BARREL_STEEL_TRIM_STEADY_HEX ||
        st.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX,
    );
    expect(badStrokes.length, 'Canvas2D emits 0 strokePath for new ribs/shroud/notches/lip').toBe(0);

    // 3. Multi-angle rotational invariance (exact axial reach & lateral envelope across aiming arcs)
    const rotWorld = new WebGLSpyGraphics();
    const rotFx = new WebGLSpyGraphics();
    for (const angle of [-Math.PI / 2, -Math.PI / 3, (-2 * Math.PI) / 3, -0.35, -Math.PI + 0.35]) {
      rotWorld.clear();
      rotFx.clear();
      s.drawTurret(rotWorld, rotFx, angle, 0);
      expect(rotWorld.nanCount + rotFx.nanCount, `angle=${angle.toFixed(2)}: 0 NaN`).toBe(0);
      const { tx, ty } = deriveTurretCenter(rotWorld, s.sim.turret.x, s.sim.turret.y, false);
      const lipTris = rotWorld.triangles.filter((t) => t.color === TURRET_BARREL_MORTAR_LIP_STEADY_HEX);
      expect(lipTris.length).toBe(2);
      const maxAxial = Math.max(...lipTris.map((t) => projectTriAlongAim(t, tx, ty, angle).maxAxial));
      const maxLat = Math.max(...lipTris.map((t) => projectTriAlongAim(t, tx, ty, angle).maxAbsLat));
      expect(maxAxial).toBeCloseTo(TURRET_MUZZLE_LENGTH + 3.9, 1);
      expect(maxLat).toBeCloseTo(4.8, 1);
    }

    // 4. Partial Graphics objects (missing fillTriangle / missing Canvas2D path methods) never throw
    const partialGraphicsList: ReadonlyArray<Record<string, unknown>> = [
      { fillStyle: () => {}, lineStyle: () => {} },
      { fillStyle: () => {}, lineStyle: () => {}, beginPath: () => {}, moveTo: () => {} },
      { fillStyle: () => {}, lineStyle: () => {}, fillRect: () => {} },
    ];
    for (const partialGfx of partialGraphicsList) {
      expect(() => s.drawTurret(partialGfx, partialGfx, -Math.PI / 2, 0)).not.toThrow();
    }
  });
});
