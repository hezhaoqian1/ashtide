import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_X,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.3.1 Exact Multi-Layer Float & 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

const MAX_THROTTLED_DELTA_L = 0.09;
const SURFACE_HAZARD_STRIPE = 0xbc8025;
const WARDER_AURA_PEAK_HEX = 0x67e8f9;
const WARDER_AURA_PEAK_ALPHA = 0.14;

const ALL_ROAD_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
  { label: '#464b56', hex: 0x464b56 },
  { label: '#4e5460', hex: 0x4e5460 },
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

function contrastRatio(a: RgbTuple, b: RgbTuple): number {
  const la = rgbLum(a);
  const lb = rgbLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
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

function resolveAuraBg(
  baseHex: number,
  fillHex: number,
  fillAlpha: number,
  layers: 1 | 2,
): { readonly f: RgbTuple; readonly b8: RgbTuple } {
  const fill = unpackHex(fillHex);
  let f = unpackHex(baseHex);
  let b8 = unpackHex(baseHex);
  for (let i = 0; i < layers; i += 1) {
    f = blendFloat(fill, fillAlpha, f);
    b8 = blend8Bit(fill, fillAlpha, b8);
  }
  return { f, b8 };
}

interface BgSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function buildAllAuditBackgrounds(): BgSurface[] {
  const out: BgSurface[] = [];
  const auraOff: BulwarkAuraTone = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    false,
    0,
    0,
  );
  const auraOnPeak: BulwarkAuraTone = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    true,
    1.0,
    (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
  );
  for (const surf of ALL_ROAD_SURFACES) {
    out.push({ label: surf.label, f: unpackHex(surf.hex), b8: unpackHex(surf.hex) });
    for (const layers of [1, 2] as const) {
      const bgOff = resolveAuraBg(surf.hex, auraOff.fillColor, auraOff.fillAlpha, layers);
      out.push({ label: `${surf.label}+${layers}x-Bulwark-OFF`, f: bgOff.f, b8: bgOff.b8 });
      const bgPeak = resolveAuraBg(surf.hex, auraOnPeak.fillColor, auraOnPeak.fillAlpha, layers);
      out.push({ label: `${surf.label}+${layers}x-Bulwark-ON`, f: bgPeak.f, b8: bgPeak.b8 });
      const bgWarder = resolveAuraBg(surf.hex, WARDER_AURA_PEAK_HEX, WARDER_AURA_PEAK_ALPHA, layers);
      out.push({ label: `${surf.label}+${layers}x-Warder-ON`, f: bgWarder.f, b8: bgWarder.b8 });
    }
  }
  out.push({
    label: '#bc8025',
    f: unpackHex(SURFACE_HAZARD_STRIPE),
    b8: unpackHex(SURFACE_HAZARD_STRIPE),
  });
  return out;
}

function buildSlagContrastSurfaces(): BgSurface[] {
  const auraOnPeak: BulwarkAuraTone = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    true,
    1.0,
    (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
  );
  const out: BgSurface[] = [
    { label: '#333845', f: unpackHex(0x333845), b8: unpackHex(0x333845) },
    { label: '#464b56', f: unpackHex(0x464b56), b8: unpackHex(0x464b56) },
    { label: '#4e5460', f: unpackHex(0x4e5460), b8: unpackHex(0x4e5460) },
  ];
  for (const baseHex of [0x333845, 0x464b56, 0x4e5460] as const) {
    const b2 = resolveAuraBg(baseHex, auraOnPeak.fillColor, auraOnPeak.fillAlpha, 2);
    out.push({ label: `#${baseHex.toString(16)}+2x-Bulwark`, f: b2.f, b8: b2.b8 });
    const w2 = resolveAuraBg(baseHex, WARDER_AURA_PEAK_HEX, WARDER_AURA_PEAK_ALPHA, 2);
    out.push({ label: `#${baseHex.toString(16)}+2x-Warder`, f: w2.f, b8: w2.b8 });
  }
  out.push({
    label: '#bc8025',
    f: unpackHex(SURFACE_HAZARD_STRIPE),
    b8: unpackHex(SURFACE_HAZARD_STRIPE),
  });
  return out;
}

// ---------------------------------------------------------------------------
// Recording WebGL Graphics Spy & Exact Multi-Layer Raster Audit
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

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9;
  const hasPos = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9;
  return !(hasNeg && hasPos);
}

function measureMaxRasterDeltaL(
  tris: readonly RecordedTri[],
  bgs: readonly BgSurface[],
  step = 1.0,
): {
  readonly maxFloat: number;
  readonly max8Bit: number;
  readonly maxLayers: number;
  readonly worstLabel: string;
} {
  if (tris.length === 0) {
    return { maxFloat: 0, max8Bit: 0, maxLayers: 0, worstLabel: 'none' };
  }
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < tris.length; i += 1) {
    const t = tris[i]!;
    minX = Math.min(minX, t.x0, t.x1, t.x2);
    maxX = Math.max(maxX, t.x0, t.x1, t.x2);
    minY = Math.min(minY, t.y0, t.y1, t.y2);
    maxY = Math.max(maxY, t.y0, t.y1, t.y2);
  }

  let maxFloat = 0;
  let max8Bit = 0;
  let maxLayers = 0;
  let worstLabel = '';
  const hits: RecordedTri[] = [];

  for (let y = minY + 0.13; y <= maxY; y += step) {
    for (let x = minX + 0.17; x <= maxX; x += step) {
      hits.length = 0;
      for (let i = 0; i < tris.length; i += 1) {
        if (pointInTri(x, y, tris[i]!)) {
          hits.push(tris[i]!);
        }
      }
      if (hits.length === 0) {
        continue;
      }
      if (hits.length > maxLayers) {
        maxLayers = hits.length;
      }
      for (let b = 0; b < bgs.length; b += 1) {
        const bg = bgs[b]!;
        let cf = bg.f;
        let c8 = bg.b8;
        for (let h = 0; h < hits.length; h += 1) {
          const fg = unpackHex(hits[h]!.color);
          cf = blendFloat(fg, hits[h]!.alpha, cf);
          c8 = blend8Bit(fg, hits[h]!.alpha, c8);
        }
        const dF = Math.abs(rgbLum(cf) - rgbLum(bg.f));
        const d8 = Math.abs(rgbLum(c8) - rgbLum(bg.b8));
        if (dF > maxFloat) {
          maxFloat = dF;
          worstLabel = `(${x.toFixed(1)},${y.toFixed(1)}) ${bg.label} layers=${hits.length}`;
        }
        if (d8 > max8Bit) {
          max8Bit = d8;
        }
      }
    }
  }

  return { maxFloat, max8Bit, maxLayers, worstLabel };
}

class R51RecordingGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  public nanCount = 0;

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.nanCount = 0;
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
  public fillRect(): this { return this; }
  public strokeRect(): this { return this; }
  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    if (
      !Number.isFinite(x0) || !Number.isFinite(y0) ||
      !Number.isFinite(x1) || !Number.isFinite(y1) ||
      !Number.isFinite(x2) || !Number.isFinite(y2)
    ) {
      this.nanCount += 1;
    }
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
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this {
    this.fillPathCalls += 1;
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

// ---------------------------------------------------------------------------
// Headless Phaser Scene Harness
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
    public width = 64;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public style: Record<string, unknown>;
    public setTextCalls = 0;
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
    public setText(t: string): this {
      this.setTextCalls += 1;
      this.text = t;
      return this;
    }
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

interface Batch2bFurnaceSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  stacks: number;
  seed: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface Batch2bResonanceSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  seed: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface Batch2bCapacitorSlot {
  active: boolean;
  x: number;
  y: number;
  groundRadiusPx: number;
  seed: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface Batch2bSlagMineSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  empowered: boolean;
  seed: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface TrackedText {
  text: string;
  setTextCalls: number;
  setText: (t: string) => TrackedText;
}

interface R51SceneAccess {
  sim: SimState;
  worldGfx: R51RecordingGraphics;
  fxGfx: R51RecordingGraphics;
  hudGfx: R51RecordingGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  muzzleFlash: { remainingMs: number };
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  tideLabel: TrackedText;
  remainLabel: TrackedText;
  lastIntermissionTide: number;
  lastIntermissionTenths: number;
  batch2bBrightCooldownMs: number;
  batch2bBrightBurstTick: number;
  batch2bBrightBurstState: boolean;
  furnaceBlastBrightCooldownMs: number;
  resonanceCraterBrightCooldownMs: number;
  capacitorStrikeBrightCooldownMs: number;
  slagMineBlastBrightCooldownMs: number;
  furnaceBlastFxPool: Batch2bFurnaceSlot[];
  resonanceCraterFxPool: Batch2bResonanceSlot[];
  capacitorStrikeFxPool: Batch2bCapacitorSlot[];
  slagMineBlastFxPool: Batch2bSlagMineSlot[];
  midTickDisplacedIds: Int32Array;
  midTickDisplacedCount: number;
  hitSecondaryFlagsScratch: Uint8Array;
  renderInterp: { snap: (sim: SimState) => void };
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
  ) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
  setTextIfChanged: (label: unknown, next: string) => void;
  resetHudThrottleCache: () => void;
  resetExpansionFxPools: () => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  startNewRun: (seed: number) => void;
}

const activeScenes: AshtideScene[] = [];

function mountHeadlessScene(): { scene: AshtideScene; s: R51SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as R51SceneAccess;
  s.worldGfx = new R51RecordingGraphics();
  s.fxGfx = new R51RecordingGraphics();
  s.hudGfx = new R51RecordingGraphics();
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.painShackles = [];
  s.sim.vacuumLanes = [];
  s.sim.tideState.pendingSpawns = [];
  s.sim.phase = 'combat';
  s.sim.tick = 100;
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.muzzleFlash.remainingMs = 0;
  s.aimX = TURRET_X;
  s.aimY = 180;
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function clearBatch2bPools(s: R51SceneAccess): void {
  s.resetExpansionFxPools();
}

function captureBatch2bFxTris(s: R51SceneAccess, seedFn: () => void): RecordedTri[] {
  clearBatch2bPools(s);
  s.fxGfx.clear();
  s.renderWorld(1);
  const baselineCount = s.fxGfx.triangles.length;

  seedFn();
  s.fxGfx.clear();
  s.renderWorld(1);
  // Batch 2B FX pools render strictly before the reticle/HUD tail at the end of renderWorld(1)
  const extraCount = Math.max(0, s.fxGfx.triangles.length - baselineCount);
  return s.fxGfx.triangles.slice(0, extraCount);
}

describe('R51 Batch 2B Scene Strobe, #57 Contrast & Intermission HUD Zero-GC Audit', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '?cards=expansion&turret=ridgebreaker' },
      addEventListener: () => {},
      removeEventListener: () => {},
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    while (activeScenes.length > 0) {
      const sc = activeScenes.pop()!;
      (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('[R51-J1A · P0] cross-pool 340ms shared gate throttles staggered #24->#38->#44->#57 every 80ms to strictly 1 bright onset / 340ms (<=2.94Hz), closes cross-frame BurstTick leak, and resets across all 5 lifecycle hooks', () => {
    const { scene, s } = mountHeadlessScene();
    clearBatch2bPools(s);

    // 1. Staggered triggers across all 4 Batch 2B pools every 80ms (t = 0, 80, 160, 240ms) -> ONLY first onset is bright!
    const staggered: SimEvent[] = [
      { type: 'furnace_blast', tick: 200, x: TURRET_X, y: 360, radiusPx: 90, stacks: 5, damage: 290, hitCount: 2 },
      { type: 'resonance_crater', tick: 205, x: TURRET_X, y: 380, radiusPx: 80, damage: 110, hitCount: 2 },
      { type: 'capacitor_strike', tick: 210, x: TURRET_X, y: 400, radiusPx: 96, damage: 72, hopCount: 3, stunnedCount: 1 },
      { type: 'slag_mine_detonate', tick: 215, deployableId: 1, x: TURRET_X, y: 420, radiusPx: 84, damage: 82, empowered: true, hitCount: 2 },
    ];
    for (let i = 0; i < staggered.length; i += 1) {
      if (i > 0) {
        s.updateVisualEffects(80, 80, 0, 80);
      }
      s.consumeSimEvents([staggered[i]!]);
    }

    expect([
      s.furnaceBlastFxPool[0]!.bright,
      s.resonanceCraterFxPool[0]!.bright,
      s.capacitorStrikeFxPool[0]!.bright,
      s.slagMineBlastFxPool[0]!.bright,
    ]).toEqual([true, false, false, false]);
    // 340 - 240 = 100ms remaining on shared cooldown
    expect(s.batch2bBrightCooldownMs).toBe(100);
    expect(s.furnaceBlastBrightCooldownMs).toBe(100);

    // 2. Advance 80ms more (total 320ms < 340ms) -> still throttled!
    s.updateVisualEffects(80, 80, 0, 80);
    s.consumeSimEvents([
      { type: 'resonance_crater', tick: 220, x: TURRET_X, y: 380, radiusPx: 80, damage: 110, hitCount: 2 },
    ]);
    expect(s.resonanceCraterFxPool[1]!.bright).toBe(false);
    expect(s.batch2bBrightCooldownMs).toBe(20);

    // 3. Advance 20ms more (total 340ms) -> re-arms strictly 1 bright onset (<= 2.94 Hz)
    s.updateVisualEffects(20, 20, 0, 20);
    expect(s.batch2bBrightCooldownMs).toBe(0);
    s.consumeSimEvents([
      { type: 'capacitor_strike', tick: 222, x: TURRET_X, y: 400, radiusPx: 96, damage: 72, hopCount: 3, stunnedCount: 1 },
    ]);
    expect(s.capacitorStrikeFxPool[1]!.bright).toBe(true);
    expect(s.batch2bBrightCooldownMs).toBe(340);
    expect(s.capacitorStrikeBrightCooldownMs).toBe(340);

    // 4. Cross-frame same-tick BurstTick leak check:
    // After tick 222 triggered bright on #44, advancing rawDtMs=16>0 clears batch2bBrightBurstTick/State
    // so a subsequent #57 on the SAME tick=222 next frame MUST be throttled (bright === false).
    s.updateVisualEffects(16, 0, 16, 16);
    expect(s.batch2bBrightBurstTick).toBe(-1);
    expect(s.batch2bBrightBurstState).toBe(false);
    s.consumeSimEvents([
      { type: 'slag_mine_detonate', tick: 222, deployableId: 2, x: TURRET_X, y: 420, radiusPx: 84, damage: 82, empowered: true, hitCount: 2 },
    ]);
    expect(s.slagMineBlastFxPool[1]!.bright).toBe(false);

    // 5. Same-tick multi-card burst (all cooldowns 0) shares 1 simultaneous bright onset & updates per-pool cooldowns
    clearBatch2bPools(s);
    const sameTickEvents: SimEvent[] = [
      { type: 'furnace_blast', tick: 300, x: TURRET_X, y: 360, radiusPx: 90, stacks: 5, damage: 290, hitCount: 2 },
      { type: 'resonance_crater', tick: 300, x: TURRET_X, y: 380, radiusPx: 80, damage: 110, hitCount: 2 },
      { type: 'capacitor_strike', tick: 300, x: TURRET_X, y: 400, radiusPx: 96, damage: 72, hopCount: 3, stunnedCount: 1 },
      { type: 'slag_mine_detonate', tick: 300, deployableId: 3, x: TURRET_X, y: 420, radiusPx: 84, damage: 82, empowered: true, hitCount: 2 },
    ];
    s.consumeSimEvents(sameTickEvents);
    expect([
      s.furnaceBlastFxPool[0]!.bright,
      s.resonanceCraterFxPool[0]!.bright,
      s.capacitorStrikeFxPool[0]!.bright,
      s.slagMineBlastFxPool[0]!.bright,
    ]).toEqual([true, true, true, true]);
    expect([
      s.batch2bBrightCooldownMs,
      s.furnaceBlastBrightCooldownMs,
      s.resonanceCraterBrightCooldownMs,
      s.capacitorStrikeBrightCooldownMs,
      s.slagMineBlastBrightCooldownMs,
    ]).toEqual([340, 340, 340, 340, 340]);

    // 6. [R68-P1-1] Live transitions preserve active 340ms cooldowns while clearing burst state;
    //    direct resetExpansionFxPools() & shutdown zero all Batch 2B strobe state cleanly.
    const assertLiveTransition = (hookName: string): void => {
      expect(
        [
          s.batch2bBrightCooldownMs,
          s.batch2bBrightBurstTick,
          s.batch2bBrightBurstState,
          s.furnaceBlastBrightCooldownMs,
          s.resonanceCraterBrightCooldownMs,
          s.capacitorStrikeBrightCooldownMs,
          s.slagMineBlastBrightCooldownMs,
        ],
        `${hookName} must preserve active 340ms Batch 2B cooldowns while clearing burst state`,
      ).toEqual([340, -1, false, 340, 340, 340, 340]);
    };
    const assertCleared = (hookName: string): void => {
      expect(
        [
          s.batch2bBrightCooldownMs,
          s.batch2bBrightBurstTick,
          s.batch2bBrightBurstState,
          s.furnaceBlastBrightCooldownMs,
          s.resonanceCraterBrightCooldownMs,
          s.capacitorStrikeBrightCooldownMs,
          s.slagMineBlastBrightCooldownMs,
        ],
        `${hookName} must clear shared + per-pool Batch 2B strobe state`,
      ).toEqual([0, -1, false, 0, 0, 0, 0]);
    };

    s.enterUpgradePhase();
    assertLiveTransition('enterUpgradePhase');

    s.resetExpansionFxPools();
    s.consumeSimEvents(sameTickEvents);
    s.freezeEndPhaseVisuals('victory');
    assertLiveTransition('freezeEndPhaseVisuals');

    s.resetExpansionFxPools();
    s.consumeSimEvents(sameTickEvents);
    s.startNewRun(2026051);
    assertLiveTransition('startNewRun');

    s.resetExpansionFxPools();
    assertCleared('resetExpansionFxPools');

    s.consumeSimEvents(sameTickEvents);
    (scene as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
    assertCleared('shutdown');
  });

  it('[R51-J1B · P0] !entry.bright on all 4 Batch 2B pools (#24/#38/#44/#57) renders single calm unbacked ring with 2x overlapping |ΔL| < 0.09 (float & 8-bit) over all surfaces', () => {
    const { s } = mountHeadlessScene();
    const allBgs = buildAllAuditBackgrounds();

    const poolCases = [
      {
        label: '#24 furnace_blast',
        seedTwoThrottled: () => {
          for (let i = 0; i < 2; i += 1) {
            const slot = s.furnaceBlastFxPool[i]!;
            slot.active = true;
            slot.x = TURRET_X;
            slot.y = 420;
            slot.radiusPx = 86;
            slot.stacks = 5;
            slot.seed = 240 + i;
            slot.bright = false;
            slot.lifeMs = 340;
            slot.remainingMs = 340;
          }
        },
      },
      {
        label: '#38 resonance_crater',
        seedTwoThrottled: () => {
          for (let i = 0; i < 2; i += 1) {
            const slot = s.resonanceCraterFxPool[i]!;
            slot.active = true;
            slot.x = TURRET_X;
            slot.y = 420;
            slot.radiusPx = 79;
            slot.seed = 380 + i;
            slot.bright = false;
            slot.lifeMs = 340;
            slot.remainingMs = 340;
          }
        },
      },
      {
        label: '#44 capacitor_strike',
        seedTwoThrottled: () => {
          for (let i = 0; i < 2; i += 1) {
            const slot = s.capacitorStrikeFxPool[i]!;
            slot.active = true;
            slot.x = TURRET_X;
            slot.y = 420;
            slot.groundRadiusPx = 36;
            slot.seed = 440 + i;
            slot.bright = false;
            slot.lifeMs = 240;
            slot.remainingMs = 240;
          }
        },
      },
      {
        label: '#57 slag_mine_detonate (empowered)',
        seedTwoThrottled: () => {
          for (let i = 0; i < 2; i += 1) {
            const slot = s.slagMineBlastFxPool[i]!;
            slot.active = true;
            slot.x = TURRET_X;
            slot.y = 420;
            slot.radiusPx = 84;
            slot.empowered = true;
            slot.seed = 570 + i;
            slot.bright = false;
            slot.lifeMs = 260;
            slot.remainingMs = 260;
          }
        },
      },
    ] as const;

    for (const tc of poolCases) {
      for (const flashCfg of [
        { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 0 },
        { label: 'Flash-ON-100%', flashEnabled: true, flashIntensity: 1.0 },
      ]) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: flashCfg.flashEnabled,
          flashIntensity: flashCfg.flashIntensity,
        };
        const tris = captureBatch2bFxTris(s, tc.seedTwoThrottled);

        expect(s.fxGfx.strokePathCalls, `${tc.label} ${flashCfg.label}: 0 strokePath`).toBe(0);
        expect(s.fxGfx.fillPathCalls, `${tc.label} ${flashCfg.label}: 0 fillPath`).toBe(0);
        expect(s.fxGfx.nanCount, `${tc.label} ${flashCfg.label}: 0 NaN`).toBe(0);
        expect(tris.length, `${tc.label} ${flashCfg.label}: draws calm ring`).toBeGreaterThan(0);

        for (const tri of tris) {
          expect(tri.color, `${tc.label} !bright omits 0x0d1015 backing`).not.toBe(0x0d1015);
          expect(tri.alpha, `${tc.label} !bright alpha <= 0.14`).toBeLessThanOrEqual(0.14 + 1e-6);
          for (const px of [tri.x0, tri.x1, tri.x2]) {
            expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
            expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          }
          for (const py of [tri.y0, tri.y1, tri.y2]) {
            expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
            expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
          }
        }

        const audit = measureMaxRasterDeltaL(tris, allBgs, 1.0);
        expect(audit.maxLayers, `${tc.label} 2x overlapping calm rings -> maxLayers <= 2`).toBeLessThanOrEqual(2);
        expect(
          audit.maxFloat,
          `${tc.label} ${flashCfg.label} 2x float |ΔL| < 0.09 (worst=${audit.worstLabel})`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
        expect(
          audit.max8Bit,
          `${tc.label} ${flashCfg.label} 2x 8-bit |ΔL| < 0.09 (worst=${audit.worstLabel})`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      }
    }

    // Cross-pool 2x throttled overlap (#44 electric-cyan + #57 amber at identical center & radius) -> |ΔL| < 0.09
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    const crossTris = captureBatch2bFxTris(s, () => {
      const cap = s.capacitorStrikeFxPool[0]!;
      cap.active = true; cap.x = TURRET_X; cap.y = 420; cap.groundRadiusPx = 60;
      cap.seed = 44; cap.bright = false; cap.lifeMs = 240; cap.remainingMs = 240;
      const slag = s.slagMineBlastFxPool[0]!;
      slag.active = true; slag.x = TURRET_X; slag.y = 420; slag.radiusPx = 81.4;
      slag.empowered = false; slag.seed = 57; slag.bright = false; slag.lifeMs = 260; slag.remainingMs = 260;
    });
    const crossAudit = measureMaxRasterDeltaL(crossTris, allBgs, 1.0);
    expect(crossAudit.maxLayers).toBeLessThanOrEqual(2);
    expect(crossAudit.maxFloat).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(crossAudit.max8Bit).toBeLessThan(MAX_THROTTLED_DELTA_L);
  });

  it('[R51-J1C · P0] bright #57 slagMineBlastFxPool paints 0x0d1015 dark backing (+2.0px, 0.78*fade, WebGL fillTriangle) strictly beneath outer ring, empowered inner ring & sparks achieving WCAG >= 3.05:1 (>= 4.5:1 with backing) across #333845/#464b56/2x Bulwark/Warder/#bc8025', () => {
    const { s } = mountHeadlessScene();
    const contrastSurfaces = buildSlagContrastSurfaces();

    const renderSlagBright = (
      flashEnabled: boolean,
      flashIntensity: number,
      tProgress: number,
      empowered: boolean,
    ): RecordedTri[] => {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      const tris = captureBatch2bFxTris(s, () => {
        const slot = s.slagMineBlastFxPool[0]!;
        slot.active = true;
        slot.x = TURRET_X;
        slot.y = 440;
        slot.radiusPx = 86;
        slot.empowered = empowered;
        slot.seed = 77;
        slot.bright = true;
        slot.lifeMs = 260;
        slot.remainingMs = 260 * (1 - tProgress);
      });
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.fillPathCalls).toBe(0);
      expect(s.fxGfx.nanCount).toBe(0);
      return tris;
    };

    const trisOffT0 = renderSlagBright(false, 0, 0, true);
    const trisOnT0 = renderSlagBright(true, 1.0, 0, true);
    const trisOffT25 = renderSlagBright(false, 0, 0.25, true);

    for (const [label, tris, fade, minBackedCr] of [
      ['Flash-OFF t=0', trisOffT0, 1.0, 4.5],
      ['Flash-ON t=0', trisOnT0, 1.0, 4.5],
      ['Flash-OFF t=0.25', trisOffT25, 0.75, 3.05],
    ] as const) {
      const darkTris = tris.filter((t) => t.color === 0x0d1015);
      const fgTris = tris.filter((t) => t.color !== 0x0d1015);
      // Outer ring (12*2=24) + empowered inner ring (10*2=20) + 6 sparks (6*2=12) = 56 dark backing tris!
      expect(darkTris.length, `${label}: dark backing covers outer ring + inner ring + 6 sparks`).toBeGreaterThanOrEqual(56);
      expect(fgTris.length, `${label}: foreground draws outer ring + inner ring + 6 sparks`).toBeGreaterThanOrEqual(56);

      // Every dark backing tri has alpha = 0.78 * fade and strictly lower draw order than every foreground tri
      const maxDarkOrder = Math.max(...darkTris.map((t) => t.order));
      const minFgOrder = Math.min(...fgTris.map((t) => t.order));
      expect(maxDarkOrder, `${label}: all 0x0d1015 backing painted strictly beneath foreground`).toBeLessThan(minFgOrder);
      for (const dt of darkTris) {
        expect(dt.alpha).toBeCloseTo(0.78 * fade, 4);
      }

      // Verify distinct foreground cues (outer ring, empowered inner ring, radial sparks) all meet WCAG CR over 0x0d1015 backing
      const fgEntries = new Map<string, { color: number; alpha: number }>();
      for (const ft of fgTris) {
        fgEntries.set(`${ft.color.toString(16)}@${ft.alpha.toFixed(4)}`, { color: ft.color, alpha: ft.alpha });
      }
      expect(fgEntries.size, `${label}: outer + inner + spark distinct hues`).toBeGreaterThanOrEqual(3);

      for (const [cueKey, cue] of fgEntries) {
        for (const surf of contrastSurfaces) {
          const backedF = blendFloat(unpackHex(0x0d1015), 0.78 * fade, surf.f);
          const fgOverBackedF = blendFloat(unpackHex(cue.color), cue.alpha, backedF);
          const crF = contrastRatio(fgOverBackedF, backedF);

          const backed8 = blend8Bit(unpackHex(0x0d1015), 0.78 * fade, surf.b8);
          const fgOverBacked8 = blend8Bit(unpackHex(cue.color), cue.alpha, backed8);
          const cr8 = contrastRatio(fgOverBacked8, backed8);

          expect(crF, `${label} ${cueKey} float CR vs backed ${surf.label}`).toBeGreaterThanOrEqual(minBackedCr);
          expect(cr8, `${label} ${cueKey} 8-bit CR vs backed ${surf.label}`).toBeGreaterThanOrEqual(minBackedCr);
        }
      }
    }

    // Flash-ON must be strictly brighter than Flash-OFF
    const lumSum = (tris: readonly RecordedTri[]): number =>
      tris.reduce((acc, t) => acc + rgbLum(unpackHex(t.color)) * t.alpha, 0);
    expect(lumSum(trisOnT0)).toBeGreaterThan(lumSum(trisOffT0));

    // Spatial verification: every foreground triangle centroid lands directly on top of a 0x0d1015 dark backing triangle
    const darkOffT0 = trisOffT0.filter((t) => t.color === 0x0d1015);
    const fgOffT0 = trisOffT0.filter((t) => t.color !== 0x0d1015);
    for (const ft of fgOffT0) {
      const cx = (ft.x0 + ft.x1 + ft.x2) / 3;
      const cy = (ft.y0 + ft.y1 + ft.y2) / 3;
      const hasDarkUnder = darkOffT0.some((dt) => pointInTri(cx, cy, dt));
      expect(hasDarkUnder, `fg tri centroid (${cx.toFixed(1)},${cy.toFixed(1)}) must sit over 0x0d1015 backing`).toBe(true);
    }

    // Non-empowered bright #57 also paints dark backing strictly beneath outer ring + 4 sparks
    const trisNonEmp = renderSlagBright(false, 0, 0, false);
    const nonEmpDark = trisNonEmp.filter((t) => t.color === 0x0d1015);
    const nonEmpFg = trisNonEmp.filter((t) => t.color !== 0x0d1015);
    expect(nonEmpDark.length).toBeGreaterThanOrEqual(32);
    expect(Math.max(...nonEmpDark.map((t) => t.order))).toBeLessThan(Math.min(...nonEmpFg.map((t) => t.order)));
  });

  it('[R51-J5 · P2 / R51-REV-1 · P1] renderHud() skips redundant intermission .setText() / string allocs on unchanged tide & tenths, resets cleanly across phase exit/re-entry & resetHudThrottleCache(), and Batch 2B pre-scan preserves Cinderlob mortar_detonate Pass-1 hit pairing across slag_mine_detonate & resonance_crater', () => {
    const { s } = mountHeadlessScene();

    // 1. Intermission HUD zero-GC throttle check
    s.sim.phase = 'intermission';
    s.sim.tide = 1;
    s.sim.totalTides = 5;
    s.sim.tideState.pendingUpgradeAfterClear = false;
    s.sim.tideState.intermissionTicksLeft = TICK_RATE * 3; // 180 ticks -> 30 tenths -> 3.0s

    const setTextIfChangedSpy = vi.spyOn(s, 'setTextIfChanged');
    s.tideLabel.setTextCalls = 0;
    s.remainLabel.setTextCalls = 0;

    // First frame in intermission updates both labels
    s.renderHud();
    expect(s.tideLabel.text).toBe('潮间休整 · 3.0s');
    expect(s.remainLabel.text).toBe('下一潮：第 2 / 5 潮');
    expect(s.tideLabel.setTextCalls).toBe(1);
    expect(s.remainLabel.setTextCalls).toBe(1);
    expect(s.lastIntermissionTide).toBe(1);
    expect(s.lastIntermissionTenths).toBe(30);

    // Subsequent unchanged ticks (180, 179, 178 -> Math.round((t/60)*10) === 30) MUST perform ZERO setText & ZERO setTextIfChanged on tideLabel/remainLabel!
    setTextIfChangedSpy.mockClear();
    s.tideLabel.setTextCalls = 0;
    s.remainLabel.setTextCalls = 0;
    for (const ticksLeft of [180, 179, 178]) {
      s.sim.tideState.intermissionTicksLeft = ticksLeft;
      s.renderHud();
    }
    expect(s.tideLabel.setTextCalls).toBe(0);
    expect(s.remainLabel.setTextCalls).toBe(0);
    const tideRemainCalls = setTextIfChangedSpy.mock.calls.filter(
      ([lbl]) => lbl === s.tideLabel || lbl === s.remainLabel,
    );
    expect(tideRemainCalls.length).toBe(0);

    // Crossing to next tenth (176 ticks -> 29 tenths -> 2.9s) updates once
    s.sim.tideState.intermissionTicksLeft = 176;
    s.renderHud();
    expect(s.tideLabel.text).toBe('潮间休整 · 2.9s');
    expect(s.tideLabel.setTextCalls).toBe(1);

    // Exiting intermission (combat) resets cache cleanly; re-entering intermission with same tide & tenths re-applies text
    s.sim.phase = 'combat';
    s.renderHud();
    expect(s.lastIntermissionTide).toBe(-1);
    expect(s.lastIntermissionTenths).toBe(-1);
    expect(s.tideLabel.text).toBe('第 1 / 5 潮');

    s.sim.phase = 'intermission';
    s.sim.tideState.intermissionTicksLeft = 176;
    s.tideLabel.setTextCalls = 0;
    s.renderHud();
    expect(s.tideLabel.text).toBe('潮间休整 · 2.9s');
    expect(s.tideLabel.setTextCalls).toBe(1);

    // pendingUpgradeAfterClear sub-branch caches cleanly and toggles back without stale state
    s.sim.tideState.pendingUpgradeAfterClear = true;
    s.tideLabel.setTextCalls = 0;
    s.renderHud();
    expect(s.tideLabel.text).toBe('第 1 潮 肃清！');
    expect(s.tideLabel.setTextCalls).toBe(1);
    s.tideLabel.setTextCalls = 0;
    s.renderHud();
    expect(s.tideLabel.setTextCalls).toBe(0);
    s.sim.tideState.pendingUpgradeAfterClear = false;
    s.renderHud();
    expect(s.tideLabel.text).toBe('潮间休整 · 2.9s');
    expect(s.tideLabel.setTextCalls).toBe(1);

    // resetHudThrottleCache() clears intermission cache fields
    s.resetHudThrottleCache();
    expect(s.lastIntermissionTide).toBe(-1);
    expect(s.lastIntermissionTenths).toBe(-1);

    // 2. [R51-REV-1 · P1] Cinderlob (delayed_mortar) + #57 slag_mine_stake / #38 resonance_crater Pass-1 pairing:
    // Secondary Batch 2B detonations triggered mid-mortar-loop MUST NOT advance lastSectionBoundaryIdx,
    // otherwise the trailing mortar_detonate cannot pair its own hit (hitSecondaryFlagsScratch[mortarHitIdx] === 2).
    s.sim.phase = 'combat';
    s.midTickDisplacedCount = 0;
    const mortarHitIdx = 0;
    const slagHitIdx = 1;
    const cinderlobSlagEvents: SimEvent[] = [
      {
        type: 'hit',
        tick: 400,
        targetId: 9001,
        x: TURRET_X - 14,
        y: 410,
        angle: -Math.PI / 2,
        damage: 95,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 95,
        armorMitigated: 0,
        hardness: 0,
        piercedCount: 0,
        flashMs: 80,
      },
      {
        type: 'hit',
        tick: 400,
        targetId: 9002,
        x: TURRET_X + 20,
        y: 416,
        angle: 0,
        damage: 55,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 55,
        armorMitigated: 0,
        hardness: 0,
        piercedCount: 0,
        flashMs: 80,
      },
      {
        type: 'slag_mine_detonate',
        tick: 400,
        deployableId: 57,
        x: TURRET_X,
        y: 416,
        radiusPx: 78,
        damage: 55,
        empowered: true,
        hitCount: 1,
        eventSpan: 1,
      },
      {
        type: 'mortar_detonate',
        tick: 400,
        x: TURRET_X,
        y: 410,
        radius: 90,
        damage: 95,
        burnDurationTicks: 180,
        hitCount: 1,
      },
    ];
    s.consumeSimEvents(cinderlobSlagEvents);
    expect(
      s.hitSecondaryFlagsScratch[slagHitIdx],
      'slag_mine_detonate hit must be flagged secondary (1)',
    ).toBe(1);
    expect(
      s.hitSecondaryFlagsScratch[mortarHitIdx],
      'Cinderlob mortar hit must remain paired with trailing mortar_detonate (2)',
    ).toBe(2);
    let displaced9002 = false;
    for (let k = 0; k < s.midTickDisplacedCount; k += 1) {
      if (s.midTickDisplacedIds[k] === 9002) {
        displaced9002 = true;
      }
    }
    expect(displaced9002, 'empowered slag_mine_detonate must still record target 9002 displacement').toBe(true);

    // Same invariant for Cinderlob triggering #38 resonance_crater before mortar_detonate is pushed
    s.midTickDisplacedCount = 0;
    const cinderlobCraterEvents: SimEvent[] = [
      {
        type: 'hit',
        tick: 401,
        targetId: 9101,
        x: TURRET_X - 12,
        y: 390,
        angle: -Math.PI / 2,
        damage: 95,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 95,
        armorMitigated: 0,
        hardness: 0,
        piercedCount: 0,
        flashMs: 80,
      },
      {
        type: 'hit',
        tick: 401,
        targetId: 9102,
        x: TURRET_X + 18,
        y: 390,
        angle: 0,
        damage: 48,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 48,
        armorMitigated: 0,
        hardness: 0,
        piercedCount: 0,
        flashMs: 80,
      },
      {
        type: 'resonance_crater',
        tick: 401,
        x: TURRET_X,
        y: 390,
        radiusPx: 84,
        damage: 48,
        hitCount: 1,
        eventSpan: 1,
      },
      {
        type: 'mortar_detonate',
        tick: 401,
        x: TURRET_X,
        y: 390,
        radius: 90,
        damage: 95,
        burnDurationTicks: 180,
        hitCount: 1,
      },
    ];
    s.consumeSimEvents(cinderlobCraterEvents);
    expect(
      s.hitSecondaryFlagsScratch[1],
      'resonance_crater hit must be flagged secondary (1)',
    ).toBe(1);
    expect(
      s.hitSecondaryFlagsScratch[0],
      'Cinderlob mortar hit must remain paired with trailing mortar_detonate (2) after resonance_crater',
    ).toBe(2);
  });
});
