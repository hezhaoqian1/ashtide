import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  type AccessibilitySettings,
  type BulwarkAuraTone,
} from '../src/render/index.ts';
import {
  ROAD_LEFT,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

interface RecordedTri {
  readonly order: number;
  readonly styleSeq: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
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
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 76;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public scale = 1;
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
    public setScale(s = 1): this { this.scale = s; return this; }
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

  class RecordingGraphics {
    public depth = 0;
    public curFillColor = 0;
    public curFillAlpha = 1;
    public styleSeq = 0;
    public seq = 0;
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public fillPathCalls = 0;
    public triangles: RecordedTri[] = [];
    public fillOrderEvents: Array<{ readonly order: number; readonly color: number; readonly alpha: number }> = [];

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.seq = 0;
      this.styleSeq = 0;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.fillPathCalls = 0;
      this.triangles.length = 0;
      this.fillOrderEvents.length = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.styleSeq += 1;
      this.curFillColor = color;
      this.curFillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this {
      this.strokeRectCalls += 1;
      return this;
    }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.triangles.push({
        order: this.seq++,
        styleSeq: this.styleSeq,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
      });
      return this;
    }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      this.fillOrderEvents.push({
        order: this.seq++,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
      });
      return this;
    }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly time = { now: 1000 };
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    };
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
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
      graphics: () => new RecordingGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    };
  }

  return { MockSceneBase, RecordingGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import {
  AshtideScene,
  computeUltraWhiteSparkAlphaScale,
  lerpColorMonotonic,
  linearToSrgbByte,
} from '../src/game/AshtideScene.ts';

type RecordingGfx = InstanceType<typeof RecordingGraphics>;

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  rotation: number;
  vRot: number;
  kind: 'spark' | 'shard' | 'steam';
  clipToHighway?: boolean;
  bright?: boolean;
}

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  bright?: boolean;
}

interface ChainSweepSlot {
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
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  armoryOpen: boolean;
  worldGfx: RecordingGfx;
  fxGfx: RecordingGfx;
  particles: ParticleSlot[];
  impactRings: ImpactRingSlot[];
  chainSweeps: ChainSweepSlot[];
  muzzleFlash: { remainingMs: number };
  breachFlashMs: number;
  create: () => void;
  startNewRun: (seed?: number) => void;
  resetTransientWorldFxPools: () => void;
  renderWorld: (alpha: number) => void;
  drawAsher: (
    g: RecordingGfx,
    asher: Asher,
    x: number,
    y: number,
    activeCount: number,
    lodTier: 'elite' | 'standard' | 'swarm_lod',
    skipGroundAura: boolean,
  ) => void;
  events: { emit: (event: string) => void };
}

type Rgb = readonly [number, number, number];

const BACKING_DARK_HEX = 0x0d1015;
const MIN_WCAG_CR = 3.05;
const MAX_SMOOTH_01_DELTA = 0.03;

const ROAD_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
] as const;

const FLASH_TIERS_8 = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '99%', flashEnabled: true, flashIntensity: 0.99 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

function unpackHex(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function relLum(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: Rgb, alpha: number, bg: Rgb): Rgb {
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

function resolveBulwarkBg(
  baseHex: number,
  aura: BulwarkAuraTone,
  layers: 0 | 1 | 2,
): { readonly f: Rgb; readonly b8: Rgb } {
  const fill = unpackHex(aura.fillColor);
  let f = unpackHex(baseHex);
  let b8 = unpackHex(baseHex);
  for (let i = 0; i < layers; i += 1) {
    f = blendFloat(fill, aura.fillAlpha, f);
    b8 = blend8Bit(fill, aura.fillAlpha, b8);
  }
  return { f, b8 };
}

function getBulwarkTone(flashEnabled: boolean, flashIntensity: number, peak: boolean): BulwarkAuraTone {
  const periodMs = 1000 / BULWARK_AURA_PULSE_HZ;
  const sampleMs = peak ? periodMs * 0.25 : periodMs * 0.75;
  return fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    flashEnabled,
    flashIntensity,
    sampleMs,
  );
}

function pointInTriangle(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
}

function measureQuadWidth(tris: readonly RecordedTri[]): number {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const t of tris) {
    minX = Math.min(minX, t.x0, t.x1, t.x2);
    maxX = Math.max(maxX, t.x0, t.x1, t.x2);
    minY = Math.min(minY, t.y0, t.y1, t.y2);
    maxY = Math.max(maxY, t.y0, t.y1, t.y2);
  }
  return Math.min(maxX - minX, maxY - minY);
}

function measureMaxRasterDeltaL(
  tris: readonly RecordedTri[],
  bgs: ReadonlyArray<{ readonly label: string; readonly rgb: Rgb }>,
  step = 1.0,
): { readonly maxFloat: number; readonly max8Bit: number; readonly worstLabel: string } {
  if (tris.length === 0) {
    return { maxFloat: 0, max8Bit: 0, worstLabel: 'none' };
  }
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const t of tris) {
    minX = Math.min(minX, t.x0, t.x1, t.x2);
    maxX = Math.max(maxX, t.x0, t.x1, t.x2);
    minY = Math.min(minY, t.y0, t.y1, t.y2);
    maxY = Math.max(maxY, t.y0, t.y1, t.y2);
  }
  let maxFloat = 0;
  let max8Bit = 0;
  let worstLabel = 'none';
  for (let py = minY + 0.25; py <= maxY; py += step) {
    for (let px = minX + 0.25; px <= maxX; px += step) {
      const seenStyle = new Set<number>();
      const hits: RecordedTri[] = [];
      for (const t of tris) {
        if (!seenStyle.has(t.styleSeq) && pointInTriangle(px, py, t)) {
          seenStyle.add(t.styleSeq);
          hits.push(t);
        }
      }
      if (hits.length === 0) continue;
      hits.sort((a, b) => a.order - b.order);
      for (const bg of bgs) {
        let fRgb: Rgb = bg.rgb;
        let qRgb: Rgb = [Math.round(bg.rgb[0]), Math.round(bg.rgb[1]), Math.round(bg.rgb[2])];
        const baseF = relLum(fRgb);
        const base8 = relLum(qRgb);
        for (const h of hits) {
          const fg = unpackHex(h.color);
          fRgb = blendFloat(fg, h.alpha, fRgb);
          qRgb = blend8Bit(fg, h.alpha, qRgb);
        }
        const dF = Math.abs(relLum(fRgb) - baseF);
        const d8 = Math.abs(relLum(qRgb) - base8);
        if (dF > maxFloat) {
          maxFloat = dF;
          worstLabel = bg.label;
        }
        if (d8 > max8Bit) {
          max8Bit = d8;
        }
      }
    }
  }
  return { maxFloat, max8Bit, worstLabel };
}

const activeScenes: SceneProbe[] = [];

function createTestScene(seed = 77001): SceneProbe {
  const scene = new AshtideScene() as unknown as SceneProbe;
  scene.create();
  scene.startNewRun(seed);
  scene.sim.phase = 'combat';
  scene.sim.ashers.length = 0;
  scene.sim.turret.heat = 0;
  scene.sim.turret.overheated = false;
  scene.sim.turret.inRedlineZone = false;
  scene.armoryOpen = false;
  scene.muzzleFlash.remainingMs = 0;
  scene.breachFlashMs = 0;
  scene.resetTransientWorldFxPools();
  activeScenes.push(scene);
  return scene;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const s = activeScenes.pop()!;
    try {
      s.events.emit('shutdown');
    } catch {
      // ignore teardown noise
    }
  }
});

describe('R77 Scene Impact Feel & 0%->1% Smoothness Closure (R77-F1a..e + R72-F6)', () => {
  // -------------------------------------------------------------------------
  // 1. [R77-F1a · P0 + R72-F6] Combat Hit Sparks
  // -------------------------------------------------------------------------
  describe('1. [R77-F1a + R72-F6] Combat hit sparks smooth 0%->1% interpolation, monotonicity & 2-Pass +1.8px dark backing', () => {
    it('smoothly interpolates all combat spark hues across 0%->1%..100% (|ΔL(0%->1%)| < 0.03), preserves exact 0%/100% endpoints, R8-2 50%<=0.64, R36-F1 0xe0f2fe ceilings & WCAG >= 3.05:1', () => {
      const s = createTestScene(77101);
      const sparkCases = [
        { raw: 0xa3e635, offHex: 0x94a3b8, onHex: 0xa3e635, offAlpha: 0.85, onAlpha: 1.0 },
        { raw: 0x94a3b8, offHex: 0x94a3b8, onHex: 0xa3e635, offAlpha: 0.85, onAlpha: 1.0 },
        { raw: 0xffb347, offHex: 0xc98a3a, onHex: 0xffb347, offAlpha: 0.95, onAlpha: 1.0 },
        { raw: 0xf59e0b, offHex: 0xc98a3a, onHex: 0xfbbf24, offAlpha: 0.95, onAlpha: 1.0 },
        { raw: 0xfbbf24, offHex: 0xd99226, onHex: 0xfbbf24, offAlpha: 0.87, onAlpha: 0.94 },
        { raw: 0xfde047, offHex: 0xd99226, onHex: 0xfde047, offAlpha: 0.87, onAlpha: 0.94 },
        { raw: 0xfff3b0, offHex: 0xd99226, onHex: 0xfff3b0, offAlpha: 0.87, onAlpha: 0.94 },
        { raw: 0xfef08a, offHex: 0xd99226, onHex: 0xfef08a, offAlpha: 0.87, onAlpha: 0.67, isUltraWhite: true },
        { raw: 0xfff7ed, offHex: 0xd99226, onHex: 0xfff7ed, offAlpha: 0.87, onAlpha: 0.67, isUltraWhite: true },
        { raw: 0xffffff, offHex: 0xd99226, onHex: 0xffffff, offAlpha: 0.87, onAlpha: 0.67, isUltraWhite: true },
        { raw: 0xe0f2fe, offHex: 0x5ea3cc, onHex: 0xd0ecfc, offAlpha: 0.9, onAlpha: 0.91, isIceCyan: true },
        { raw: 0x7dd3fc, offHex: 0x5ea3cc, onHex: 0x7dd3fc, offAlpha: 0.9, onAlpha: 1.0 },
        { raw: 0xfb923c, offHex: 0xd98632, onHex: 0xfdba74, offAlpha: 0.93, onAlpha: 1.0 },
        { raw: 0xf87171, offHex: 0xf47070, onHex: 0xfca5a5, offAlpha: 0.94, onAlpha: 1.0 },
      ] as const;

      for (const cfg of sparkCases) {
        const samples: Array<{
          label: string;
          flashEnabled: boolean;
          flashIntensity: number;
          fgColor: number;
          fgAlpha: number;
          backAlpha: number;
        }> = [];

        for (const tier of FLASH_TIERS_8) {
          s.resetTransientWorldFxPools();
          const p = s.particles[0]!;
          p.active = true;
          p.kind = 'spark';
          p.bright = true;
          p.x = 190;
          p.y = 420;
          p.vx = 0;
          p.vy = -180;
          p.size = 5;
          p.color = cfg.raw;
          p.alpha = 1;
          p.elapsedMs = 0;
          p.lifeMs = 240;

          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.renderWorld(1);
          expect(s.worldGfx.strokePathCalls).toBe(0);
          expect(s.fxGfx.strokePathCalls).toBe(0);
          expect(s.fxGfx.strokeRectCalls).toBe(0);
          expect(s.fxGfx.fillPathCalls).toBe(0);

          const backTris = s.worldGfx.triangles.filter((t) => {
            if (t.color !== BACKING_DARK_HEX) return false;
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.hypot(cx - 190, cy - 420) < 25;
          });
          const fgTris = s.fxGfx.triangles.filter((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.hypot(cx - 190, cy - 420) < 25;
          });
          expect(backTris.length, `spark 0x${cfg.raw.toString(16)} @ ${tier.label} emits 2 backing tris on worldGfx`).toBe(2);
          expect(fgTris.length, `spark 0x${cfg.raw.toString(16)} @ ${tier.label} emits 2 fg tris on fxGfx`).toBe(2);

          samples.push({
            label: tier.label,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
            fgColor: fgTris[0]!.color,
            fgAlpha: fgTris[0]!.alpha,
            backAlpha: backTris[0]!.alpha,
          });
        }

        // Exact 0% and 100% endpoint preservation
        expect(samples[0]!.fgColor, `spark 0x${cfg.raw.toString(16)} 0% color`).toBe(cfg.offHex);
        expect(samples[0]!.fgAlpha, `spark 0x${cfg.raw.toString(16)} 0% alpha`).toBeCloseTo(cfg.offAlpha, 5);
        expect(samples[samples.length - 1]!.fgColor, `spark 0x${cfg.raw.toString(16)} 100% color`).toBe(cfg.onHex);
        expect(samples[samples.length - 1]!.fgAlpha, `spark 0x${cfg.raw.toString(16)} 100% alpha`).toBeCloseTo(cfg.onAlpha, 5);

        // R8-2 ultra-white 50% <= 0.64 cap
        if ('isUltraWhite' in cfg && cfg.isUltraWhite) {
          const s50 = samples.find((x) => x.label === '50%')!;
          expect(s50.fgAlpha, `spark 0x${cfg.raw.toString(16)} R8-2 50% cap <= 0.64`).toBeLessThanOrEqual(0.64 + 1e-6);
        }

        // R36-F1 0xe0f2fe luminance ceilings
        if ('isIceCyan' in cfg && cfg.isIceCyan) {
          const s50 = samples.find((x) => x.label === '50%')!;
          const s100 = samples.find((x) => x.label === '100%')!;
          const bg33 = unpackHex(0x333845);
          expect(relLum(blendFloat(unpackHex(s50.fgColor), s50.fgAlpha, bg33))).toBeLessThanOrEqual(0.4066);
          expect(relLum(blend8Bit(unpackHex(s50.fgColor), s50.fgAlpha, bg33))).toBeLessThanOrEqual(0.4066);
          expect(relLum(blendFloat(unpackHex(s100.fgColor), s100.fgAlpha, bg33))).toBeLessThanOrEqual(0.6971);
          expect(relLum(blend8Bit(unpackHex(s100.fgColor), s100.fgAlpha, bg33))).toBeLessThanOrEqual(0.6971);
        }

        // Smooth 0%->1% |ΔL| < 0.03, strict 8-tier monotonicity (backed & bare) + WCAG >= 3.05:1 over #bc8025 & 2x Bulwark
        for (const surf of [...ROAD_SURFACES, { label: '#bc8025', hex: 0xbc8025 }]) {
          const layerOpts: ReadonlyArray<0 | 2> = surf.hex === 0xbc8025 ? [0] : [0, 2];
          for (const layers of layerOpts) {
            let prevBackedF = -1;
            let prevBacked8 = -1;
            let prevBareF = -1;
            let prevBare8 = -1;
            for (let i = 0; i < samples.length; i += 1) {
              const sm = samples[i]!;
              const aura = getBulwarkTone(sm.flashEnabled, sm.flashIntensity, true);
              const bg = resolveBulwarkBg(surf.hex, aura, layers);
              const bkF = blendFloat(unpackHex(BACKING_DARK_HEX), sm.backAlpha, bg.f);
              const bk8 = blend8Bit(unpackHex(BACKING_DARK_HEX), sm.backAlpha, bg.b8);
              const fgRgb = unpackHex(sm.fgColor);
              const backedF = relLum(blendFloat(fgRgb, sm.fgAlpha, bkF));
              const backed8 = relLum(blend8Bit(fgRgb, sm.fgAlpha, bk8));
              const bareF = relLum(blendFloat(fgRgb, sm.fgAlpha, bg.f));
              const bare8 = relLum(blend8Bit(fgRgb, sm.fgAlpha, bg.b8));

              // WCAG >= 3.05:1 over dark backing (including #bc8025 hazard stripe & 2x Bulwark)
              expect(
                contrastRatio(backedF, relLum(bkF)),
                `spark 0x${cfg.raw.toString(16)} @ ${sm.label} backed float CR over ${surf.label} L${layers}`,
              ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
              expect(
                contrastRatio(backed8, relLum(bk8)),
                `spark 0x${cfg.raw.toString(16)} @ ${sm.label} backed 8-bit CR over ${surf.label} L${layers}`,
              ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

              // Also bare CR >= 3.05:1 over road + 2x Bulwark
              if (surf.hex !== 0xbc8025) {
                expect(
                  contrastRatio(bareF, relLum(bg.f)),
                  `spark 0x${cfg.raw.toString(16)} @ ${sm.label} bare float CR over ${surf.label} L${layers}`,
                ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
                expect(
                  contrastRatio(bare8, relLum(bg.b8)),
                  `spark 0x${cfg.raw.toString(16)} @ ${sm.label} bare 8-bit CR over ${surf.label} L${layers}`,
                ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
              }

              // Smooth 0% -> 1% and 99% -> 100% |ΔL| < 0.03
              if (i === 1 || i === samples.length - 1) {
                const edgeLabel = i === 1 ? '0%->1%' : '99%->100%';
                expect(
                  Math.abs(backedF - prevBackedF),
                  `spark 0x${cfg.raw.toString(16)} ${edgeLabel} backed float |ΔL| over ${surf.label} L${layers}`,
                ).toBeLessThan(MAX_SMOOTH_01_DELTA);
                expect(
                  Math.abs(backed8 - prevBacked8),
                  `spark 0x${cfg.raw.toString(16)} ${edgeLabel} backed 8-bit |ΔL| over ${surf.label} L${layers}`,
                ).toBeLessThan(MAX_SMOOTH_01_DELTA);
                if (surf.hex !== 0xbc8025) {
                  expect(
                    Math.abs(bareF - prevBareF),
                    `spark 0x${cfg.raw.toString(16)} ${edgeLabel} bare float |ΔL| over ${surf.label} L${layers}`,
                  ).toBeLessThan(MAX_SMOOTH_01_DELTA);
                  expect(
                    Math.abs(bare8 - prevBare8),
                    `spark 0x${cfg.raw.toString(16)} ${edgeLabel} bare 8-bit |ΔL| over ${surf.label} L${layers}`,
                  ).toBeLessThan(MAX_SMOOTH_01_DELTA);
                }
              }

              // Strict 8-tier monotonicity (zero bare-8-bit exemption at 100%)
              if (prevBackedF >= 0) {
                expect(
                  backedF,
                  `spark 0x${cfg.raw.toString(16)} backed float ${samples[i - 1]!.label}->${sm.label} over ${surf.label} L${layers}`,
                ).toBeGreaterThanOrEqual(prevBackedF - 1e-9);
                expect(
                  backed8,
                  `spark 0x${cfg.raw.toString(16)} backed 8-bit ${samples[i - 1]!.label}->${sm.label} over ${surf.label} L${layers}`,
                ).toBeGreaterThanOrEqual(prevBacked8 - 1e-9);
                if (surf.hex !== 0xbc8025) {
                  expect(
                    bareF,
                    `spark 0x${cfg.raw.toString(16)} bare float ${samples[i - 1]!.label}->${sm.label} over ${surf.label} L${layers}`,
                  ).toBeGreaterThanOrEqual(prevBareF - 1e-9);
                  expect(
                    bare8,
                    `spark 0x${cfg.raw.toString(16)} bare 8-bit ${samples[i - 1]!.label}->${sm.label} over ${surf.label} L${layers}`,
                  ).toBeGreaterThanOrEqual(prevBare8 - 1e-9);
                }
              }
              prevBackedF = backedF;
              prevBacked8 = backed8;
              prevBareF = bareF;
              prevBare8 = bare8;
            }
          }
        }
      }
    });

    it('enforces 1% fine-step (0..100%) zero raw, float & 8-bit luminance inversion on ultra-white & decreasing-channel sparks across #181c23 & #333845 (bare & backed + 2x Bulwark)', () => {
      const s = createTestScene(77102);
      const fineColors = [0xffffff, 0xfff7ed, 0xfef08a, 0xfbbf24, 0xf59e0b, 0xa3e635] as const;
      const fineSurfs = [
        { label: '#181c23', hex: 0x181c23 },
        { label: '#333845', hex: 0x333845 },
      ] as const;
      const backRgb = unpackHex(BACKING_DARK_HEX);

      for (const raw of fineColors) {
        let prevRaw = -1;
        const prev = new Map<string, { f: number; b8: number }>();
        for (let pct = 0; pct <= 100; pct += 1) {
          const fi = pct / 100;
          s.resetTransientWorldFxPools();
          const p = s.particles[0]!;
          p.active = true;
          p.kind = 'spark';
          p.bright = true;
          p.x = 190;
          p.y = 420;
          p.vx = 0;
          p.vy = -180;
          p.size = 5;
          p.color = raw;
          p.alpha = 1;
          p.elapsedMs = 0;
          p.lifeMs = 240;

          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: pct > 0,
            flashIntensity: fi,
          };
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.renderWorld(1);

          const backTri = s.worldGfx.triangles.find((t) => {
            if (t.color !== BACKING_DARK_HEX) return false;
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.hypot(cx - 190, cy - 420) < 25;
          })!;
          const fgTri = s.fxGfx.triangles.find((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.hypot(cx - 190, cy - 420) < 25;
          })!;
          expect(backTri).toBeDefined();
          expect(fgTri).toBeDefined();

          const fgRgb = unpackHex(fgTri.color);
          const rawLum = relLum(fgRgb);
          if (prevRaw >= 0) {
            expect(rawLum, `spark 0x${raw.toString(16)} fine ${pct - 1}%->${pct}% raw`).toBeGreaterThanOrEqual(
              prevRaw - 1e-9,
            );
          }
          prevRaw = rawLum;

          const aura = getBulwarkTone(pct > 0, fi, true);
          for (const surf of fineSurfs) {
            for (const layers of [0, 2] as const) {
              const bg = resolveBulwarkBg(surf.hex, aura, layers);
              const bkF = blendFloat(backRgb, backTri.alpha, bg.f);
              const bk8 = blend8Bit(backRgb, backTri.alpha, bg.b8);
              const bareKey = `${surf.label}:L${layers}:bare`;
              const bkKey = `${surf.label}:L${layers}:backed`;
              const bareF = relLum(blendFloat(fgRgb, fgTri.alpha, bg.f));
              const bare8 = relLum(blend8Bit(fgRgb, fgTri.alpha, bg.b8));
              const lBkF = relLum(blendFloat(fgRgb, fgTri.alpha, bkF));
              const lBk8 = relLum(blend8Bit(fgRgb, fgTri.alpha, bk8));

              const pBare = prev.get(bareKey);
              if (pBare !== undefined) {
                expect(bareF, `spark 0x${raw.toString(16)} fine ${pct - 1}%->${pct}% ${bareKey} float`).toBeGreaterThanOrEqual(
                  pBare.f - 1e-9,
                );
                expect(bare8, `spark 0x${raw.toString(16)} fine ${pct - 1}%->${pct}% ${bareKey} 8-bit`).toBeGreaterThanOrEqual(
                  pBare.b8 - 1e-9,
                );
                if (pct === 1 || pct === 100) {
                  expect(Math.abs(bareF - pBare.f), `spark 0x${raw.toString(16)} ${pct - 1}%->${pct}% ${bareKey} float |ΔL|`).toBeLessThan(
                    MAX_SMOOTH_01_DELTA,
                  );
                  expect(Math.abs(bare8 - pBare.b8), `spark 0x${raw.toString(16)} ${pct - 1}%->${pct}% ${bareKey} 8-bit |ΔL|`).toBeLessThan(
                    MAX_SMOOTH_01_DELTA,
                  );
                }
              }
              prev.set(bareKey, { f: bareF, b8: bare8 });

              const pBk = prev.get(bkKey);
              if (pBk !== undefined) {
                expect(lBkF, `spark 0x${raw.toString(16)} fine ${pct - 1}%->${pct}% ${bkKey} float`).toBeGreaterThanOrEqual(
                  pBk.f - 1e-9,
                );
                expect(lBk8, `spark 0x${raw.toString(16)} fine ${pct - 1}%->${pct}% ${bkKey} 8-bit`).toBeGreaterThanOrEqual(
                  pBk.b8 - 1e-9,
                );
                if (pct === 1 || pct === 100) {
                  expect(Math.abs(lBkF - pBk.f), `spark 0x${raw.toString(16)} ${pct - 1}%->${pct}% ${bkKey} float |ΔL|`).toBeLessThan(
                    MAX_SMOOTH_01_DELTA,
                  );
                  expect(Math.abs(lBk8 - pBk.b8), `spark 0x${raw.toString(16)} ${pct - 1}%->${pct}% ${bkKey} 8-bit |ΔL|`).toBeLessThan(
                    MAX_SMOOTH_01_DELTA,
                  );
                }
              }
              prev.set(bkKey, { f: lBkF, b8: lBk8 });
            }
          }
        }
      }
    });

    it('renders strict 2-Pass +1.8px 0x0d1015 dark contour backing on multiple bright sparks (max(backingOrder) < min(foregroundOrder)) while keeping throttled !sparkBright sparks unbacked & |ΔL| < 0.09', () => {
      const s = createTestScene(77103);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

      // Spawn 4 overlapping bright sparks
      s.resetTransientWorldFxPools();
      const colors = [0xfef08a, 0xa3e635, 0xfb923c, 0x7dd3fc] as const;
      for (let i = 0; i < colors.length; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.kind = 'spark';
        p.bright = true;
        p.x = 190;
        p.y = 420;
        p.vx = 0;
        p.vy = -180;
        p.size = 5;
        p.color = colors[i]!;
        p.alpha = 1;
        p.elapsedMs = 0;
        p.lifeMs = 240;
      }
      // A. WebGL path: Pass 1 paints ALL bright spark backings at end of worldGfx (depth 10 < fxGfx depth 20)
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.worldGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.worldGfx.depth).toBeLessThan(s.fxGfx.depth);

      const backTris = s.worldGfx.triangles.filter((t) => {
        if (t.color !== BACKING_DARK_HEX) return false;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 190, cy - 420) < 25;
      });
      const fgTris = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 190, cy - 420) < 25;
      });
      expect(backTris.length).toBe(colors.length * 2);
      expect(fgTris.length).toBe(colors.length * 2);

      // Backing sits at the tail of worldGfx (strictly after road/hazard/auras/ashers) and strictly below fxGfx (depth 10 < 20)
      const nonBackWorldTris = s.worldGfx.triangles.filter((t) => !backTris.includes(t));
      if (nonBackWorldTris.length > 0) {
        const maxWorldOrder = Math.max(...nonBackWorldTris.map((t) => t.order));
        const minBackOrder = Math.min(...backTris.map((t) => t.order));
        expect(minBackOrder, 'Pass 1 spark backing renders after all worldGfx road/ashers').toBeGreaterThan(maxWorldOrder);
      }

      // Verify +1.8px contour width (3.8px backing vs 2.0px foreground)
      const backW = measureQuadWidth(backTris.slice(0, 2));
      const fgW = measureQuadWidth(fgTris.slice(0, 2));
      expect(backW - fgW).toBeCloseTo(1.8, 2);
      expect(backTris[0]!.alpha).toBeCloseTo(0.88, 5);

      // B. Canvas2D fallback path (no fillTriangle on worldGfx): Pass 1 & Pass 2 both on fx with max(backingOrder) < min(foregroundOrder)
      const origWorldGfx = s.worldGfx;
      const canvasWorldGfx = new RecordingGraphics();
      (canvasWorldGfx as unknown as { fillTriangle: undefined }).fillTriangle = undefined;
      s.worldGfx = canvasWorldGfx;
      try {
        s.fxGfx.clear();
        s.renderWorld(1);
        const fxRegionTris = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.hypot(cx - 190, cy - 420) < 25;
        });
        const fxBackTris = fxRegionTris.filter((t) => t.color === BACKING_DARK_HEX);
        const fxFgTris = fxRegionTris.filter((t) => t.color !== BACKING_DARK_HEX);
        expect(fxBackTris.length).toBe(colors.length * 2);
        expect(fxFgTris.length).toBe(colors.length * 2);
        expect(
          Math.max(...fxBackTris.map((t) => t.order)),
          'Canvas2D fallback Pass 1 dark backing strictly completes before Pass 2 foreground sparks',
        ).toBeLessThan(Math.min(...fxFgTris.map((t) => t.order)));
      } finally {
        s.worldGfx = origWorldGfx;
      }

      // C. Throttled !sparkBright sparks stay strictly unbacked on BOTH worldGfx & fxGfx & calm (|ΔL| < 0.09 even 8x stacked)
      s.resetTransientWorldFxPools();
      const sparkX = ROAD_LEFT + 64;
      const sparkY = 420;
      for (let k = 0; k < 8; k += 1) {
        const p = s.particles[k]!;
        p.active = true;
        p.kind = 'spark';
        p.bright = false;
        p.x = sparkX;
        p.y = sparkY;
        p.vx = 0;
        p.vy = -200;
        p.size = 4.5;
        p.alpha = 1;
        p.color = 0xfff7ed;
        p.elapsedMs = 0;
        p.lifeMs = 200;
      }
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const throttledWorldBackTris = s.worldGfx.triangles.filter((t) => {
        if (t.color !== BACKING_DARK_HEX) return false;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - sparkX, cy - sparkY) < 28;
      });
      const throttledTris = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - sparkX, cy - sparkY) < 28;
      });
      expect(throttledWorldBackTris.length, '!sparkBright must emit 0 dark backing tris on worldGfx').toBe(0);
      expect(throttledTris.length).toBe(16);
      expect(throttledTris.some((t) => t.color === BACKING_DARK_HEX)).toBe(false);
      const raster = measureMaxRasterDeltaL(throttledTris, [
        { label: '#181c23', rgb: unpackHex(0x181c23) },
        { label: '#333845', rgb: unpackHex(0x333845) },
        { label: '#bc8025', rgb: unpackHex(0xbc8025) },
      ]);
      expect(raster.maxFloat).toBeLessThan(0.09);
      expect(raster.max8Bit).toBeLessThan(0.09);
    });
  });

  // -------------------------------------------------------------------------
  // 2. [R77-F1b · P0] Kill/Mortar Impact Rings
  // -------------------------------------------------------------------------
  describe('2. [R77-F1b] Kill/mortar impactRings smooth 0%->1% color, alpha & decay interpolation', () => {
    it('eliminates 0%->1% binary jump across all canonical ring hues (incl. 0xf8fafc R20-3 <= 0.62) with strict 8-tier + 1% fine-step monotonicity', () => {
      const s = createTestScene(77201);
      const ringCases = [
        { raw: 0xef4444, onHex: 0xfca5a5, initAlpha: 0.22, onAlpha: 0.98 },
        { raw: 0xfb7185, onHex: 0xfda4af, initAlpha: 0.22, onAlpha: 0.98 },
        { raw: 0xff6b2b, onHex: 0xfdba74, initAlpha: 0.22, onAlpha: 0.96 },
        { raw: 0xfbbf24, onHex: 0xfbbf24, initAlpha: 0.22, onAlpha: 0.96 },
        { raw: 0xfde047, onHex: 0xfde047, initAlpha: 0.22, onAlpha: 0.88 },
        { raw: 0x7dd3fc, onHex: 0x7dd3fc, initAlpha: 0.22, onAlpha: 0.96 },
        { raw: 0xf8fafc, onHex: 0xf8fafc, initAlpha: 0.56, onAlpha: 0.62, isSingleKillWhite: true },
      ] as const;

      for (const cfg of ringCases) {
        for (const elapsedFrac of [0, 0.5] as const) {
          const samples: Array<{
            label: string;
            flashEnabled: boolean;
            flashIntensity: number;
            color: number;
            alpha: number;
          }> = [];

          for (const tier of FLASH_TIERS_8) {
            s.resetTransientWorldFxPools();
            const ring = s.impactRings[0]!;
            ring.active = true;
            ring.bright = true;
            ring.x = 270;
            ring.y = 420;
            ring.startRadius = 18;
            ring.endRadius = 60;
            ring.color = cfg.raw;
            ring.alpha = cfg.initAlpha;
            ring.lifeMs = 200;
            ring.elapsedMs = 200 * elapsedFrac;

            s.accessibility = {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: tier.flashEnabled,
              flashIntensity: tier.flashIntensity,
            };
            s.worldGfx.clear();
            s.fxGfx.clear();
            s.renderWorld(1);
            expect(s.fxGfx.strokePathCalls).toBe(0);

            const easeOut = 1 - (1 - elapsedFrac) * (1 - elapsedFrac);
            const expectedR = 18 + (60 - 18) * easeOut;
            const ringTri = s.fxGfx.triangles.find((tr) => {
              const cx = (tr.x0 + tr.x1 + tr.x2) / 3;
              const cy = (tr.y0 + tr.y1 + tr.y2) / 3;
              return Math.abs(Math.hypot(cx - 270, cy - 420) - expectedR) < 6;
            });
            expect(ringTri, `ring 0x${cfg.raw.toString(16)} t=${elapsedFrac} @ ${tier.label}`).toBeDefined();
            samples.push({
              label: tier.label,
              flashEnabled: tier.flashEnabled,
              flashIntensity: tier.flashIntensity,
              color: ringTri!.color,
              alpha: ringTri!.alpha,
            });
          }

          // Exact 0% and 100% endpoints (including decay exponent 1.15 -> 1.0)
          const expectedOffAlpha = Math.pow(1 - elapsedFrac, 1.15) * 0.78;
          const expectedOnAlpha = (1 - elapsedFrac) * cfg.onAlpha;
          expect(samples[0]!.color).toBe(0xd4a56a);
          expect(samples[0]!.alpha).toBeCloseTo(expectedOffAlpha, 5);
          expect(samples[samples.length - 1]!.color).toBe(cfg.onHex);
          expect(samples[samples.length - 1]!.alpha).toBeCloseTo(expectedOnAlpha, 5);

          if ('isSingleKillWhite' in cfg && cfg.isSingleKillWhite && elapsedFrac === 0) {
            const a25 = samples.find((x) => x.label === '25%')!.alpha;
            const a50 = samples.find((x) => x.label === '50%')!.alpha;
            const a100 = samples.find((x) => x.label === '100%')!.alpha;
            expect(a25).toBeLessThan(a50);
            expect(a50).toBeLessThan(a100);
            expect(a100).toBeLessThanOrEqual(0.62 + 1e-6);
          }

          const backAlpha = 0.88 * (1 - elapsedFrac);
          for (const surf of ROAD_SURFACES) {
            for (const layers of [0, 2] as const) {
              let prevBkF = -1;
              let prevBk8 = -1;
              let prevBareF = -1;
              let prevBare8 = -1;
              for (let i = 0; i < samples.length; i += 1) {
                const sm = samples[i]!;
                const aura = getBulwarkTone(sm.flashEnabled, sm.flashIntensity, true);
                const bg = resolveBulwarkBg(surf.hex, aura, layers);
                const bkF = blendFloat(unpackHex(BACKING_DARK_HEX), backAlpha, bg.f);
                const bk8 = blend8Bit(unpackHex(BACKING_DARK_HEX), backAlpha, bg.b8);
                const fg = unpackHex(sm.color);
                const lBkF = relLum(blendFloat(fg, sm.alpha, bkF));
                const lBk8 = relLum(blend8Bit(fg, sm.alpha, bk8));
                const lBareF = relLum(blendFloat(fg, sm.alpha, bg.f));
                const lBare8 = relLum(blend8Bit(fg, sm.alpha, bg.b8));

                if (elapsedFrac === 0) {
                  expect(contrastRatio(lBkF, relLum(bkF))).toBeGreaterThanOrEqual(MIN_WCAG_CR);
                  expect(contrastRatio(lBk8, relLum(bk8))).toBeGreaterThanOrEqual(MIN_WCAG_CR);
                  expect(contrastRatio(lBareF, relLum(bg.f))).toBeGreaterThanOrEqual(MIN_WCAG_CR);
                  expect(contrastRatio(lBare8, relLum(bg.b8))).toBeGreaterThanOrEqual(MIN_WCAG_CR);
                }

                if (i === 1 || i === samples.length - 1) {
                  const edgeLabel = i === 1 ? '0%->1%' : '99%->100%';
                  expect(
                    Math.abs(lBkF - prevBkF),
                    `ring 0x${cfg.raw.toString(16)} t=${elapsedFrac} ${edgeLabel} backed float |ΔL|`,
                  ).toBeLessThan(MAX_SMOOTH_01_DELTA);
                  expect(
                    Math.abs(lBk8 - prevBk8),
                    `ring 0x${cfg.raw.toString(16)} t=${elapsedFrac} ${edgeLabel} backed 8-bit |ΔL|`,
                  ).toBeLessThan(MAX_SMOOTH_01_DELTA);
                  expect(
                    Math.abs(lBareF - prevBareF),
                    `ring 0x${cfg.raw.toString(16)} t=${elapsedFrac} ${edgeLabel} bare float |ΔL|`,
                  ).toBeLessThan(MAX_SMOOTH_01_DELTA);
                  expect(
                    Math.abs(lBare8 - prevBare8),
                    `ring 0x${cfg.raw.toString(16)} t=${elapsedFrac} ${edgeLabel} bare 8-bit |ΔL|`,
                  ).toBeLessThan(MAX_SMOOTH_01_DELTA);
                }

                if (prevBkF >= 0) {
                  expect(
                    lBkF,
                    `ring 0x${cfg.raw.toString(16)} t=${elapsedFrac} backed float ${samples[i - 1]!.label}->${sm.label}`,
                  ).toBeGreaterThanOrEqual(prevBkF - 1e-9);
                  expect(
                    lBk8,
                    `ring 0x${cfg.raw.toString(16)} t=${elapsedFrac} backed 8-bit ${samples[i - 1]!.label}->${sm.label}`,
                  ).toBeGreaterThanOrEqual(prevBk8 - 1e-9);
                  expect(
                    lBareF,
                    `ring 0x${cfg.raw.toString(16)} t=${elapsedFrac} bare float ${samples[i - 1]!.label}->${sm.label}`,
                  ).toBeGreaterThanOrEqual(prevBareF - 1e-9);
                  expect(
                    lBare8,
                    `ring 0x${cfg.raw.toString(16)} t=${elapsedFrac} bare 8-bit ${samples[i - 1]!.label}->${sm.label}`,
                  ).toBeGreaterThanOrEqual(prevBare8 - 1e-9);
                }
                prevBkF = lBkF;
                prevBk8 = lBk8;
                prevBareF = lBareF;
                prevBare8 = lBare8;
              }
            }
          }
        }
      }

      // 1% fine-step (0..100%) zero float & 8-bit inversion for 0xd4a56a -> 0xf8fafc, 0x7dd3fc, 0xfde047, 0xfbbf24, 0x8ec5df, 0xfda4af at t=0 & t=0.5 across #181c23 & #333845 (bare & backed + 2x Bulwark)
      const fineRingSurfs = [
        { label: '#181c23', hex: 0x181c23 },
        { label: '#333845', hex: 0x333845 },
      ] as const;
      const ringBackRgb = unpackHex(BACKING_DARK_HEX);
      for (const raw of [0xf8fafc, 0x7dd3fc, 0xfde047, 0xfbbf24, 0x8ec5df, 0xfb7185] as const) {
        for (const elapsedFrac of [0, 0.5] as const) {
          const easeOut = 1 - (1 - elapsedFrac) * (1 - elapsedFrac);
          const expectedR = 18 + (60 - 18) * easeOut;
          const backAlpha = 0.88 * (1 - elapsedFrac);
          let prevRaw = -1;
          const prev = new Map<string, { f: number; b8: number }>();

          for (let pct = 0; pct <= 100; pct += 1) {
            const fi = pct / 100;
            s.resetTransientWorldFxPools();
            const ring = s.impactRings[0]!;
            ring.active = true;
            ring.bright = true;
            ring.x = 270;
            ring.y = 420;
            ring.startRadius = 18;
            ring.endRadius = 60;
            ring.color = raw;
            ring.alpha = raw === 0xf8fafc ? 0.56 : 0.22;
            ring.lifeMs = 200;
            ring.elapsedMs = 200 * elapsedFrac;

            s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: pct > 0, flashIntensity: fi };
            s.fxGfx.clear();
            s.renderWorld(1);
            const ringTri = s.fxGfx.triangles.find((tr) => {
              const cx = (tr.x0 + tr.x1 + tr.x2) / 3;
              const cy = (tr.y0 + tr.y1 + tr.y2) / 3;
              return Math.abs(Math.hypot(cx - 270, cy - 420) - expectedR) < 6;
            })!;
            expect(ringTri, `ring 0x${raw.toString(16)} t=${elapsedFrac} @ ${pct}%`).toBeDefined();

            const fg = unpackHex(ringTri.color);
            const rawLum = relLum(fg);
            if (prevRaw >= 0) {
              expect(rawLum, `ring 0x${raw.toString(16)} t=${elapsedFrac} fine ${pct - 1}%->${pct}% raw`).toBeGreaterThanOrEqual(
                prevRaw - 1e-9,
              );
            }
            prevRaw = rawLum;

            const aura = getBulwarkTone(pct > 0, fi, true);
            for (const surf of fineRingSurfs) {
              for (const layers of [0, 2] as const) {
                const bg = resolveBulwarkBg(surf.hex, aura, layers);
                const bkF = blendFloat(ringBackRgb, backAlpha, bg.f);
                const bk8 = blend8Bit(ringBackRgb, backAlpha, bg.b8);
                const bareKey = `${surf.label}:L${layers}:bare`;
                const bkKey = `${surf.label}:L${layers}:backed`;
                const lBareF = relLum(blendFloat(fg, ringTri.alpha, bg.f));
                const lBare8 = relLum(blend8Bit(fg, ringTri.alpha, bg.b8));
                const lBkF = relLum(blendFloat(fg, ringTri.alpha, bkF));
                const lBk8 = relLum(blend8Bit(fg, ringTri.alpha, bk8));

                const pBare = prev.get(bareKey);
                if (pBare !== undefined) {
                  expect(lBareF, `ring 0x${raw.toString(16)} t=${elapsedFrac} fine ${pct - 1}%->${pct}% ${bareKey} float`).toBeGreaterThanOrEqual(
                    pBare.f - 1e-9,
                  );
                  expect(lBare8, `ring 0x${raw.toString(16)} t=${elapsedFrac} fine ${pct - 1}%->${pct}% ${bareKey} 8-bit`).toBeGreaterThanOrEqual(
                    pBare.b8 - 1e-9,
                  );
                  if (pct === 1 || pct === 100) {
                    expect(Math.abs(lBareF - pBare.f)).toBeLessThan(MAX_SMOOTH_01_DELTA);
                    expect(Math.abs(lBare8 - pBare.b8)).toBeLessThan(MAX_SMOOTH_01_DELTA);
                  }
                }
                prev.set(bareKey, { f: lBareF, b8: lBare8 });

                const pBk = prev.get(bkKey);
                if (pBk !== undefined) {
                  expect(lBkF, `ring 0x${raw.toString(16)} t=${elapsedFrac} fine ${pct - 1}%->${pct}% ${bkKey} float`).toBeGreaterThanOrEqual(
                    pBk.f - 1e-9,
                  );
                  expect(lBk8, `ring 0x${raw.toString(16)} t=${elapsedFrac} fine ${pct - 1}%->${pct}% ${bkKey} 8-bit`).toBeGreaterThanOrEqual(
                    pBk.b8 - 1e-9,
                  );
                  if (pct === 1 || pct === 100) {
                    expect(Math.abs(lBkF - pBk.f)).toBeLessThan(MAX_SMOOTH_01_DELTA);
                    expect(Math.abs(lBk8 - pBk.b8)).toBeLessThan(MAX_SMOOTH_01_DELTA);
                  }
                }
                prev.set(bkKey, { f: lBkF, b8: lBk8 });
              }
            }
          }
        }
      }
    });
  });

  // -------------------------------------------------------------------------
  // 3. [R77-F1c · P0] Chain Sweeps
  // -------------------------------------------------------------------------
  describe('3. [R77-F1c] Chain sweep outer arcs smooth 0xb6c5d6->0xfbbf24 interpolation & 1% monotonicity', () => {
    it('smoothly interpolates outerColor & outerAlpha across 0%->1%..100% (|ΔL(0%->1%)| < 0.03), preserves exact endpoints, strict 8-tier + 1% fine-step monotonicity & WCAG >= 3.05:1', () => {
      const s = createTestScene(77301);

      for (const fade of [1.0, 0.5] as const) {
        const samples: Array<{
          label: string;
          flashEnabled: boolean;
          flashIntensity: number;
          color: number;
          alpha: number;
          innerAlpha: number;
        }> = [];

        for (const tier of FLASH_TIERS_8) {
          s.resetTransientWorldFxPools();
          const sw = s.chainSweeps[0]!;
          sw.active = true;
          sw.bright = true;
          sw.tier = 'sweep';
          sw.x = TURRET_X;
          sw.y = 400;
          sw.spanRadius = 50;
          sw.ringAlpha = 0.86;
          sw.pointCount = 2;
          sw.xs[0] = 220;
          sw.ys[0] = 400;
          sw.xs[1] = 320;
          sw.ys[1] = 380;
          sw.lifeMs = 240;
          sw.elapsedMs = Math.round((1 - fade) * 240);

          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          s.fxGfx.clear();
          s.renderWorld(1);
          expect(s.fxGfx.strokePathCalls).toBe(0);

          const arcTris = s.fxGfx.triangles.filter((t) => {
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return (
              cy >= 340 &&
              cy <= 440 &&
              t.color !== 0x1f242d &&
              t.color !== BACKING_DARK_HEX &&
              t.color !== 0xfef3c7
            );
          });
          const innerTri = s.fxGfx.triangles.find((t) => {
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return cy >= 340 && cy <= 440 && t.color === 0xfef3c7;
          });
          expect(arcTris.length, `chainSweep fade=${fade} @ ${tier.label}`).toBe(2);
          samples.push({
            label: tier.label,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
            color: arcTris[0]!.color,
            alpha: arcTris[0]!.alpha,
            innerAlpha: innerTri?.alpha ?? 0,
          });
        }

        // Exact 0% and 100% endpoints
        expect(samples[0]!.color).toBe(0xb6c5d6);
        expect(samples[0]!.alpha).toBeCloseTo(0.74 * fade, 5);
        expect(samples[samples.length - 1]!.color).toBe(0xfbbf24);
        expect(samples[samples.length - 1]!.alpha).toBeCloseTo(0.96 * fade, 5);

        const backAlpha = 0.88 * fade;
        for (const surf of ROAD_SURFACES) {
          for (const layers of [0, 2] as const) {
            let prevBkF = -1;
            let prevBk8 = -1;
            let prevCompF = -1;
            for (let i = 0; i < samples.length; i += 1) {
              const sm = samples[i]!;
              const aura = getBulwarkTone(sm.flashEnabled, sm.flashIntensity, true);
              const bg = resolveBulwarkBg(surf.hex, aura, layers);
              const bkF = blendFloat(unpackHex(BACKING_DARK_HEX), backAlpha, bg.f);
              const bk8 = blend8Bit(unpackHex(BACKING_DARK_HEX), backAlpha, bg.b8);
              const fg = unpackHex(sm.color);
              const outF = blendFloat(fg, sm.alpha, bkF);
              const out8 = blend8Bit(fg, sm.alpha, bk8);
              const lBkF = relLum(outF);
              const lBk8 = relLum(out8);
              const compF =
                sm.innerAlpha > 0
                  ? relLum(blendFloat(unpackHex(0xfef3c7), sm.innerAlpha, outF))
                  : lBkF;

              if (fade === 1.0) {
                expect(contrastRatio(lBkF, relLum(bkF))).toBeGreaterThanOrEqual(MIN_WCAG_CR);
                expect(contrastRatio(lBk8, relLum(bk8))).toBeGreaterThanOrEqual(MIN_WCAG_CR);
              }
              if (i === 1) {
                expect(Math.abs(lBkF - prevBkF), `chainSweep fade=${fade} 0%->1% outer float |ΔL|`).toBeLessThan(MAX_SMOOTH_01_DELTA);
                expect(Math.abs(lBk8 - prevBk8), `chainSweep fade=${fade} 0%->1% outer 8-bit |ΔL|`).toBeLessThan(MAX_SMOOTH_01_DELTA);
                expect(Math.abs(compF - prevCompF), `chainSweep fade=${fade} 0%->1% full composite |ΔL|`).toBeLessThan(MAX_SMOOTH_01_DELTA);
              }
              if (prevBkF >= 0) {
                expect(lBkF, `chainSweep fade=${fade} backed float ${samples[i - 1]!.label}->${sm.label}`).toBeGreaterThanOrEqual(prevBkF - 1e-9);
                expect(lBk8, `chainSweep fade=${fade} backed 8-bit ${samples[i - 1]!.label}->${sm.label}`).toBeGreaterThanOrEqual(prevBk8 - 1e-9);
                expect(compF, `chainSweep fade=${fade} full composite ${samples[i - 1]!.label}->${sm.label}`).toBeGreaterThanOrEqual(prevCompF - 1e-9);
              }
              prevBkF = lBkF;
              prevBk8 = lBk8;
              prevCompF = compF;
            }
          }
        }
      }

      // 1% fine-step (0..100%) zero raw, float & 8-bit inversion at fade=1.0 & fade=0.25 across #181c23 & #333845 (bare & backed + 2x Bulwark)
      const fineSweepSurfs = [
        { label: '#181c23', hex: 0x181c23 },
        { label: '#333845', hex: 0x333845 },
      ] as const;
      const sweepBackRgb = unpackHex(BACKING_DARK_HEX);
      for (const fade of [1.0, 0.25] as const) {
        let prevRaw = -1;
        const prev = new Map<string, { f: number; b8: number }>();
        for (let pct = 0; pct <= 100; pct += 1) {
          const fi = pct / 100;
          s.resetTransientWorldFxPools();
          const sw = s.chainSweeps[0]!;
          sw.active = true;
          sw.bright = true;
          sw.tier = 'sweep';
          sw.x = TURRET_X;
          sw.y = 400;
          sw.spanRadius = 50;
          sw.ringAlpha = 0.86;
          sw.pointCount = 2;
          sw.xs[0] = 220;
          sw.ys[0] = 400;
          sw.xs[1] = 320;
          sw.ys[1] = 380;
          sw.lifeMs = 240;
          sw.elapsedMs = Math.round((1 - fade) * 240);

          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: pct > 0, flashIntensity: fi };
          s.fxGfx.clear();
          s.renderWorld(1);
          const arcTri = s.fxGfx.triangles.find((t) => {
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return (
              cy >= 340 &&
              cy <= 440 &&
              t.color !== 0x1f242d &&
              t.color !== BACKING_DARK_HEX &&
              t.color !== 0xfef3c7
            );
          })!;
          expect(arcTri, `chainSweep fade=${fade} @ ${pct}%`).toBeDefined();

          const fg = unpackHex(arcTri.color);
          const rawLum = relLum(fg);
          if (prevRaw >= 0) {
            expect(rawLum, `chainSweep fade=${fade} fine ${pct - 1}%->${pct}% raw`).toBeGreaterThanOrEqual(
              prevRaw - 1e-9,
            );
          }
          prevRaw = rawLum;

          const aura = getBulwarkTone(pct > 0, fi, true);
          for (const surf of fineSweepSurfs) {
            for (const layers of [0, 2] as const) {
              const bg = resolveBulwarkBg(surf.hex, aura, layers);
              const bkF = blendFloat(sweepBackRgb, 0.88 * fade, bg.f);
              const bk8 = blend8Bit(sweepBackRgb, 0.88 * fade, bg.b8);
              const bareKey = `${surf.label}:L${layers}:bare`;
              const bkKey = `${surf.label}:L${layers}:backed`;
              const lBareF = relLum(blendFloat(fg, arcTri.alpha, bg.f));
              const lBare8 = relLum(blend8Bit(fg, arcTri.alpha, bg.b8));
              const lBkF = relLum(blendFloat(fg, arcTri.alpha, bkF));
              const lBk8 = relLum(blend8Bit(fg, arcTri.alpha, bk8));

              const pBare = prev.get(bareKey);
              if (pBare !== undefined) {
                expect(lBareF, `chainSweep fade=${fade} fine ${pct - 1}%->${pct}% ${bareKey} float`).toBeGreaterThanOrEqual(
                  pBare.f - 1e-9,
                );
                expect(lBare8, `chainSweep fade=${fade} fine ${pct - 1}%->${pct}% ${bareKey} 8-bit`).toBeGreaterThanOrEqual(
                  pBare.b8 - 1e-9,
                );
                if (pct === 1 || pct === 100) {
                  expect(Math.abs(lBareF - pBare.f)).toBeLessThan(MAX_SMOOTH_01_DELTA);
                  expect(Math.abs(lBare8 - pBare.b8)).toBeLessThan(MAX_SMOOTH_01_DELTA);
                }
              }
              prev.set(bareKey, { f: lBareF, b8: lBare8 });

              const pBk = prev.get(bkKey);
              if (pBk !== undefined) {
                expect(lBkF, `chainSweep fade=${fade} fine ${pct - 1}%->${pct}% ${bkKey} float`).toBeGreaterThanOrEqual(
                  pBk.f - 1e-9,
                );
                expect(lBk8, `chainSweep fade=${fade} fine ${pct - 1}%->${pct}% ${bkKey} 8-bit`).toBeGreaterThanOrEqual(
                  pBk.b8 - 1e-9,
                );
                if (pct === 1 || pct === 100) {
                  expect(Math.abs(lBkF - pBk.f)).toBeLessThan(MAX_SMOOTH_01_DELTA);
                  expect(Math.abs(lBk8 - pBk.b8)).toBeLessThan(MAX_SMOOTH_01_DELTA);
                }
              }
              prev.set(bkKey, { f: lBkF, b8: lBk8 });
            }
          }
        }
      }
    });
  });

  // -------------------------------------------------------------------------
  // 4. [R77-F1d · P0] Overheat Venting Steam
  // -------------------------------------------------------------------------
  describe('4. [R77-F1d] Overheat venting steam smooth 0%->1% color, alpha & inner radius interpolation', () => {
    it('smoothly interpolates regular steam & soot puffs across 0%->1%..100% (|ΔL(0%->1%)| < 0.03), exact 0%/100% endpoints & zero float/8-bit inversion across 1% fine steps', () => {
      const s = createTestScene(77401);
      const steamCases = [
        { label: 'vent-steam', rawColor: 0xe2e8f0, innerOnColor: 0xf8fafc, innerOnAlpha: 0.4 },
        { label: 'soot-puff', rawColor: 0xa1aebf, innerOnColor: 0xa1aebf, innerOnAlpha: 0.32 },
      ] as const;

      for (const cfg of steamCases) {
        const samples: Array<{
          label: string;
          outerColor: number;
          outerAlpha: number;
          innerColor: number;
          innerAlpha: number;
          innerRadius: number;
        }> = [];

        for (const tier of FLASH_TIERS_8) {
          s.resetTransientWorldFxPools();
          const p = s.particles[0]!;
          p.active = true;
          p.kind = 'steam';
          p.x = 270;
          p.y = 420;
          p.vx = 0;
          p.vy = -40;
          p.size = 10;
          p.color = cfg.rawColor;
          p.alpha = 1;
          p.elapsedMs = 0;
          p.lifeMs = 600;

          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          s.fxGfx.clear();
          s.renderWorld(1);
          expect(s.fxGfx.strokePathCalls).toBe(0);

          const steamTris = s.fxGfx.triangles.filter((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.hypot(cx - 270, cy - 420) < 25;
          });
          // Outer 16-sided convex fan = 14 tris, inner 12-sided convex fan = 10 tris
          expect(steamTris.length, `${cfg.label} @ ${tier.label} emits 14+10 tris`).toBe(24);
          const outerTri = steamTris[0]!;
          const innerTris = steamTris.slice(14, 24);
          const innerTri = innerTris[0]!;
          const innerMaxX = Math.max(...innerTris.flatMap((t) => [t.x0, t.x1, t.x2]));
          const innerMinX = Math.min(...innerTris.flatMap((t) => [t.x0, t.x1, t.x2]));
          const innerRadius = (innerMaxX - innerMinX) * 0.5;

          samples.push({
            label: tier.label,
            outerColor: outerTri.color,
            outerAlpha: outerTri.alpha,
            innerColor: innerTri.color,
            innerAlpha: innerTri.alpha,
            innerRadius,
          });
        }

        // Exact 0% and 100% endpoints
        const s0 = samples[0]!;
        const s100 = samples[samples.length - 1]!;
        expect(s0.outerColor).toBe(0x94a3b8);
        expect(s0.outerAlpha).toBeCloseTo(0.28, 5);
        expect(s0.innerColor).toBe(0x94a3b8);
        expect(s0.innerAlpha).toBeCloseTo(0.18, 5);
        expect(s0.innerRadius).toBeCloseTo(6.0, 2);

        expect(s100.outerColor).toBe(cfg.rawColor);
        expect(s100.outerAlpha).toBeCloseTo(0.54, 5);
        expect(s100.innerColor).toBe(cfg.innerOnColor);
        expect(s100.innerAlpha).toBeCloseTo(cfg.innerOnAlpha, 5);
        expect(s100.innerRadius).toBeCloseTo(6.4, 2);

        // Smooth 0%->1% |ΔL| < 0.03 & strict 8-tier monotonicity (outer + stacked composite)
        for (const surf of ROAD_SURFACES) {
          let prevF = -1;
          let prev8 = -1;
          for (let i = 0; i < samples.length; i += 1) {
            const sm = samples[i]!;
            const bg = unpackHex(surf.hex);
            const midF = blendFloat(unpackHex(sm.outerColor), sm.outerAlpha, bg);
            const outF = blendFloat(unpackHex(sm.innerColor), sm.innerAlpha, midF);
            const mid8 = blend8Bit(unpackHex(sm.outerColor), sm.outerAlpha, bg);
            const out8 = blend8Bit(unpackHex(sm.innerColor), sm.innerAlpha, mid8);
            const lf = relLum(outF);
            const l8 = relLum(out8);
            if (i === 1 || i === samples.length - 1) {
              const edgeLabel = i === 1 ? '0%->1%' : '99%->100%';
              expect(Math.abs(lf - prevF), `${cfg.label} ${edgeLabel} float |ΔL| over ${surf.label}`).toBeLessThan(MAX_SMOOTH_01_DELTA);
              expect(Math.abs(l8 - prev8), `${cfg.label} ${edgeLabel} 8-bit |ΔL| over ${surf.label}`).toBeLessThan(MAX_SMOOTH_01_DELTA);
            }
            if (prevF >= 0) {
              expect(lf, `${cfg.label} float ${samples[i - 1]!.label}->${sm.label}`).toBeGreaterThanOrEqual(prevF - 1e-9);
              expect(l8, `${cfg.label} 8-bit ${samples[i - 1]!.label}->${sm.label}`).toBeGreaterThanOrEqual(prev8 - 1e-9);
            }
            prevF = lf;
            prev8 = l8;
          }
        }

        // 1% fine-step (0..100%) zero float & 8-bit inversion across #181c23 & #333845 (bare & 2x Bulwark)
        const fineSteamSurfs = [
          { label: '#181c23', hex: 0x181c23 },
          { label: '#333845', hex: 0x333845 },
        ] as const;
        const prevFine = new Map<string, { f: number; b8: number }>();
        for (let pct = 0; pct <= 100; pct += 1) {
          const fi = pct / 100;
          s.resetTransientWorldFxPools();
          const p = s.particles[0]!;
          p.active = true;
          p.kind = 'steam';
          p.x = 270;
          p.y = 420;
          p.vx = 0;
          p.vy = -40;
          p.size = 10;
          p.color = cfg.rawColor;
          p.alpha = 1;
          p.elapsedMs = 0;
          p.lifeMs = 600;

          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: pct > 0, flashIntensity: fi };
          s.fxGfx.clear();
          s.renderWorld(1);
          const steamTris = s.fxGfx.triangles.filter((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.hypot(cx - 270, cy - 420) < 25;
          });
          expect(steamTris.length).toBe(24);
          const outerTri = steamTris[0]!;
          const innerTri = steamTris[14]!;
          const outerRgb = unpackHex(outerTri.color);
          const innerRgb = unpackHex(innerTri.color);
          const aura = getBulwarkTone(pct > 0, fi, true);
          for (const surf of fineSteamSurfs) {
            for (const layers of [0, 2] as const) {
              const key = `${surf.label}:L${layers}`;
              const bg = resolveBulwarkBg(surf.hex, aura, layers);
              const lf = relLum(blendFloat(innerRgb, innerTri.alpha, blendFloat(outerRgb, outerTri.alpha, bg.f)));
              const l8 = relLum(blend8Bit(innerRgb, innerTri.alpha, blend8Bit(outerRgb, outerTri.alpha, bg.b8)));
              const prev = prevFine.get(key);
              if (prev !== undefined) {
                expect(lf, `${cfg.label} fine ${pct - 1}%->${pct}% ${key} float`).toBeGreaterThanOrEqual(prev.f - 1e-9);
                expect(l8, `${cfg.label} fine ${pct - 1}%->${pct}% ${key} 8-bit`).toBeGreaterThanOrEqual(prev.b8 - 1e-9);
                if (pct === 1 || pct === 100) {
                  expect(Math.abs(lf - prev.f)).toBeLessThan(MAX_SMOOTH_01_DELTA);
                  expect(Math.abs(l8 - prev.b8)).toBeLessThan(MAX_SMOOTH_01_DELTA);
                }
              }
              prevFine.set(key, { f: lf, b8: l8 });
            }
          }
        }
      }
    });
  });

  // -------------------------------------------------------------------------
  // 5. [R77-F1e · P0] Ember-Spitter Sac Core
  // -------------------------------------------------------------------------
  describe('5. [R77-F1e] Ember-spitter dorsal sac core smooth 0%->1% interpolation & WCAG >= 3.05:1', () => {
    it('smoothly interpolates non-Boss ember-spitter sac core 0xa3e635->0xd9f99d @ 0.95 with |ΔL(0%->1%)| < 0.03, strict 1% fine-step float & 8-bit monotonicity & WCAG >= 3.05:1', () => {
      const s = createTestScene(77501);
      const spitter: Asher = {
        id: 77501,
        kind: 'ember-spitter',
        name: '余烬吐酸者',
        archetype: 'spitter',
        x: 270,
        y: 360,
        vx: 0,
        vy: 0,
        radius: 14,
        hp: 32,
        maxHp: 32,
        shield: 0,
        maxShield: 0,
        armor: 0,
        hardness: 0,
        speed: 48,
        contactDamage: 4,
        reward: 8,
        isBoss: false,
        formIndex: 0,
        hitFlashMs: 0,
        stopRange: 495,
        turretHeatOnHit: 0,
      };

      const carapaceRgb = unpackHex(0x263329);
      const sacOuterF = blendFloat(unpackHex(0x84cc16), 0.92, carapaceRgb);
      const sacOuter8 = blend8Bit(unpackHex(0x84cc16), 0.92, carapaceRgb);
      const carapaceLum = relLum(carapaceRgb);

      let prevF = -1;
      let prev8 = -1;
      let color0 = 0;
      let color100 = 0;

      for (let pct = 0; pct <= 100; pct += 1) {
        const fi = pct / 100;
        const flashEnabled = pct > 0;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled,
          flashIntensity: fi,
        };
        const g = new RecordingGraphics();
        s.drawAsher(g, spitter, 270, 360, 1, 'standard', false);
        expect(g.strokePathCalls).toBe(0);

        // Locate the 6-sided sac core disk drawn at (270, 360 - 14 * 0.18) with alpha=0.95
        const coreCenterY = 360 - 14 * 0.18;
        const coreTris = g.triangles.filter((t) => {
          if (Math.abs(t.alpha - 0.95) > 1e-4) return false;
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.hypot(cx - 270, cy - coreCenterY) < 4;
        });
        expect(coreTris.length, `ember-spitter sac core @ ${pct}% emits 4 fan tris`).toBe(4);

        const coreColor = coreTris[0]!.color;
        if (pct === 0) color0 = coreColor;
        if (pct === 100) color100 = coreColor;

        const fg = unpackHex(coreColor);
        const lf = relLum(blendFloat(fg, 0.95, sacOuterF));
        const l8 = relLum(blend8Bit(fg, 0.95, sacOuter8));

        // WCAG >= 3.05:1 against dark dorsal carapace 0x263329
        expect(contrastRatio(lf, carapaceLum), `spitter sac core @ ${pct}% float CR vs carapace`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
        expect(contrastRatio(l8, carapaceLum), `spitter sac core @ ${pct}% 8-bit CR vs carapace`).toBeGreaterThanOrEqual(MIN_WCAG_CR);

        if (pct === 1) {
          expect(Math.abs(lf - prevF), 'ember-spitter sac core 0%->1% float |ΔL|').toBeLessThan(MAX_SMOOTH_01_DELTA);
          expect(Math.abs(l8 - prev8), 'ember-spitter sac core 0%->1% 8-bit |ΔL|').toBeLessThan(MAX_SMOOTH_01_DELTA);
        }
        if (prevF >= 0) {
          expect(lf, `ember-spitter sac core float ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prevF - 1e-9);
          expect(l8, `ember-spitter sac core 8-bit ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prev8 - 1e-9);
        }
        prevF = lf;
        prev8 = l8;
      }

      expect(color0).toBe(0xa3e635);
      expect(color100).toBe(0xd9f99d);
    });
  });

  // -------------------------------------------------------------------------
  // 6. [R77-R2] Non-Finite (NaN / ±Infinity) & Raw 1% Monotonic Helper Guards
  // -------------------------------------------------------------------------
  describe('6. [R77-R2] Non-finite helper guards & standalone 1% raw luminance monotonicity', () => {
    it('safely guards NaN / ±Infinity in lerpColorMonotonic, linearToSrgbByte, and computeUltraWhiteSparkAlphaScale', () => {
      // lerpColorMonotonic non-finite guards -> c1 >>> 0
      expect(lerpColorMonotonic(0xd4a56a, 0xfbbf24, Number.NaN)).toBe(0xd4a56a);
      expect(lerpColorMonotonic(0xd4a56a, 0xfbbf24, Number.POSITIVE_INFINITY)).toBe(0xd4a56a);
      expect(lerpColorMonotonic(0xd4a56a, 0xfbbf24, Number.NEGATIVE_INFINITY)).toBe(0xd4a56a);
      expect(lerpColorMonotonic(0xb6c5d6, Number.NaN, 0.5)).toBe(0xb6c5d6);
      expect(lerpColorMonotonic(Number.NaN, 0xfbbf24, 0.5)).toBe(0);
      expect(lerpColorMonotonic(0xb6c5d6, 0xfbbf24, -0.5)).toBe(0xb6c5d6);
      expect(lerpColorMonotonic(0xb6c5d6, 0xfbbf24, 1.5)).toBe(0xfbbf24);

      // linearToSrgbByte non-finite & boundary guards -> 0..255
      expect(linearToSrgbByte(Number.NaN)).toBe(0);
      expect(linearToSrgbByte(Number.POSITIVE_INFINITY)).toBe(0);
      expect(linearToSrgbByte(Number.NEGATIVE_INFINITY)).toBe(0);
      expect(linearToSrgbByte(-0.1)).toBe(0);
      expect(linearToSrgbByte(0)).toBe(0);
      expect(linearToSrgbByte(1)).toBe(255);
      expect(linearToSrgbByte(1.5)).toBe(255);

      // computeUltraWhiteSparkAlphaScale non-finite & endpoint guards -> 0.87 / 0.64 / 0.67
      expect(computeUltraWhiteSparkAlphaScale(0xffffff, 0xd99226, Number.NaN)).toBe(0.87);
      expect(computeUltraWhiteSparkAlphaScale(0xffffff, 0xd99226, Number.POSITIVE_INFINITY)).toBe(0.87);
      expect(computeUltraWhiteSparkAlphaScale(0xffffff, 0xd99226, Number.NEGATIVE_INFINITY)).toBe(0.87);
      expect(computeUltraWhiteSparkAlphaScale(Number.NaN, 0xd99226, 0.25)).toBe(0.87);
      expect(computeUltraWhiteSparkAlphaScale(0xffffff, Number.NaN, 0.25)).toBe(0.87);
      expect(computeUltraWhiteSparkAlphaScale(0xffffff, 0xd99226, 0)).toBeCloseTo(0.87, 6);
      expect(computeUltraWhiteSparkAlphaScale(0xffffff, 0xffffff, 0.5)).toBeCloseTo(0.64, 6);
      expect(computeUltraWhiteSparkAlphaScale(0xffffff, 0xffffff, 1)).toBeCloseTo(0.67, 6);
    });

    it('guarantees zero 1%-step raw luminance inversions in lerpColorMonotonic across all runtime pairs', () => {
      const runtimePairs: ReadonlyArray<readonly [string, number, number]> = [
        ['acid spark', 0x94a3b8, 0xa3e635],
        ['amber spark', 0xc98a3a, 0xfbbf24],
        ['bright gold spark', 0xd99226, 0xfbbf24],
        ['chainSweep outer', 0xb6c5d6, 0xfbbf24],
        ['impactRing gold', 0xd4a56a, 0xfbbf24],
        ['impactRing yellow', 0xd4a56a, 0xfde047],
        ['impactRing cyan', 0xd4a56a, 0x7dd3fc],
        ['impactRing rose', 0xd4a56a, 0xfda4af],
        ['impactRing vent muted', 0xd4a56a, 0x8ec5df],
        ['impactRing vent bright', 0xd4a56a, 0xbae6fd],
        ['impactRing orange', 0xd4a56a, 0xfdba74],
      ];
      for (const [label, c1, c2] of runtimePairs) {
        expect(lerpColorMonotonic(c1, c2, 0), `${label} @ 0%`).toBe(c1);
        expect(lerpColorMonotonic(c1, c2, 1), `${label} @ 100%`).toBe(c2);
        let prevLum = -1;
        for (let pct = 0; pct <= 100; pct += 1) {
          const hex = lerpColorMonotonic(c1, c2, pct / 100);
          const l = relLum(unpackHex(hex));
          if (prevLum >= 0) {
            expect(l, `${label} raw lum ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(prevLum - 1e-12);
          }
          prevLum = l;
        }
      }
    });
  });
});
