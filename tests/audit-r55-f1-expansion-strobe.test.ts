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
  TOP_ENGAGE_Y,
  TURRET_X,
  type SimEvent,
  type SimState,
  type VacuumSlipstreamLane,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 SC 2.3.1 Exact Multi-Layer Float & 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

const MAX_THROTTLED_DELTA_L = 0.09;
const SURFACE_HAZARD_STRIPE = 0xbc8025;
const WARDER_AURA_PEAK_HEX = 0x67e8f9;
const WARDER_AURA_PEAK_ALPHA = 0.14;
const BACKING_DARK_HEX = 0x0d1015;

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

class R55RecordingGraphics implements GraphicsLike {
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

interface ArcChainSlot {
  active: boolean;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  viaPylon: boolean;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface BankshotSlot {
  active: boolean;
  x: number;
  y: number;
  side: 'left' | 'right';
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface OverkillSlot {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  angle: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface EmberSlot {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  charges: number;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface FuelAirSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  bright: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface FurnaceSlot {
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

interface ResonanceSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  seed: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface CapacitorSlot {
  active: boolean;
  x: number;
  y: number;
  groundRadiusPx: number;
  seed: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface SlagMineSlot {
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

interface R55SceneAccess {
  sim: SimState;
  worldGfx: R55RecordingGraphics;
  fxGfx: R55RecordingGraphics;
  hudGfx: R55RecordingGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  muzzleFlash: { remainingMs: number };
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  expansionBrightCooldownMs: number;
  expansionBrightBurstTick: number;
  expansionBrightBurstState: boolean;
  arcChainBrightCooldownMs: number;
  bankshotBrightCooldownMs: number;
  overkillBrightCooldownMs: number;
  emberBurstBrightCooldownMs: number;
  fuelAirBrightCooldownMs: number;
  batch2bBrightCooldownMs: number;
  furnaceBlastBrightCooldownMs: number;
  resonanceCraterBrightCooldownMs: number;
  capacitorStrikeBrightCooldownMs: number;
  slagMineBlastBrightCooldownMs: number;
  vacuumLaneBrightIds: Int32Array;
  vacuumLaneBrightFlags: Uint8Array;
  vacuumLaneBrightCount: number;
  isVacuumLaneBright: (laneId: number) => boolean;
  vacuumLaneOptScratch: {
    alphaScale?: number;
    flashEnabled: boolean;
    flashIntensity: number;
  };
  arcChainFxPool: ArcChainSlot[];
  bankshotSparkFxPool: BankshotSlot[];
  overkillRingFxPool: OverkillSlot[];
  emberBurstFxPool: EmberSlot[];
  fuelAirFxPool: FuelAirSlot[];
  furnaceBlastFxPool: FurnaceSlot[];
  resonanceCraterFxPool: ResonanceSlot[];
  capacitorStrikeFxPool: CapacitorSlot[];
  slagMineBlastFxPool: SlagMineSlot[];
  renderInterp: { snap: (sim: SimState) => void };
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
  ) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  renderWorld: (alpha: number) => void;
  resetExpansionFxPools: () => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  startNewRun: (seed: number) => void;
}

const activeScenes: AshtideScene[] = [];

function mountHeadlessScene(): { scene: AshtideScene; s: R55SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as R55SceneAccess;
  s.worldGfx = new R55RecordingGraphics();
  s.fxGfx = new R55RecordingGraphics();
  s.hudGfx = new R55RecordingGraphics();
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
  s.aimY = 160;
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeFreshVacuumLane(id: number, tick: number, xOffset = 0): VacuumSlipstreamLane {
  return {
    id,
    x0: TURRET_X + xOffset,
    y0: 260,
    x1: TURRET_X + xOffset,
    y1: 560,
    halfWidthPx: 30,
    remainingTicks: 108,
    maxTicks: 108,
    createdAtTick: tick,
  };
}

function triEqual(a: RecordedTri, b: RecordedTri): boolean {
  return (
    a.color === b.color &&
    Math.abs(a.alpha - b.alpha) < 1e-6 &&
    Math.abs(a.x0 - b.x0) < 1e-4 &&
    Math.abs(a.y0 - b.y0) < 1e-4 &&
    Math.abs(a.x1 - b.x1) < 1e-4 &&
    Math.abs(a.y1 - b.y1) < 1e-4 &&
    Math.abs(a.x2 - b.x2) < 1e-4 &&
    Math.abs(a.y2 - b.y2) < 1e-4
  );
}

function extractInsertedTris(
  baseline: readonly RecordedTri[],
  seeded: readonly RecordedTri[],
): RecordedTri[] {
  let prefix = 0;
  const minLen = Math.min(baseline.length, seeded.length);
  while (prefix < minLen && triEqual(baseline[prefix]!, seeded[prefix]!)) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    triEqual(
      baseline[baseline.length - 1 - suffix]!,
      seeded[seeded.length - 1 - suffix]!,
    )
  ) {
    suffix += 1;
  }
  return seeded.slice(prefix, seeded.length - suffix);
}

function captureExpansionFxTris(
  s: R55SceneAccess,
  seedFn: () => void,
): { readonly fxTris: RecordedTri[]; readonly worldDeltaTris: RecordedTri[] } {
  s.resetExpansionFxPools();
  s.sim.vacuumLanes = [];
  s.worldGfx.clear();
  s.fxGfx.clear();
  s.renderWorld(1);
  const baseWorldTris = s.worldGfx.triangles.slice();
  const baseFxTris = s.fxGfx.triangles.slice();

  seedFn();
  s.worldGfx.clear();
  s.fxGfx.clear();
  s.renderWorld(1);

  return {
    worldDeltaTris: extractInsertedTris(baseWorldTris, s.worldGfx.triangles),
    fxTris: extractInsertedTris(baseFxTris, s.fxGfx.triangles),
  };
}

describe('[R55-F1 · P0] Unified Cross-Expansion 340ms Gate, High-Stack !bright Cap & #30 Vacuum Lane Anti-Strobe', () => {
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

  it('[R55-F1A · P0] unifies all 6 expansion bright cooldowns + #30 vacuumLanes onto one shared 340ms refractory gate (<= 2.94 Hz), blocks hitstop/cross-frame BurstTick leak, preserves same-tick onset & resets across all lifecycle hooks', () => {
    const { scene, s } = mountHeadlessScene();
    s.resetExpansionFxPools();

    // 1. Staggered cross-batch procs every 60ms (t = 0, 60, 120, 180, 240, 300ms):
    //    arc_chain -> overkill_blast -> ember_detonate -> fuel_air_blast -> furnace_blast -> capacitor_strike
    //    PLUS guardrail_bounce at t=300ms -> strictly 1 bright onset / 340ms!
    const staggered: SimEvent[] = [
      { type: 'arc_chain', tick: 200, fromX: 200, fromY: 360, toX: 340, toY: 360, viaPylon: true, damage: 24 },
      { type: 'overkill_blast', tick: 204, x: TURRET_X, y: 380, radiusPx: 54, damage: 30, hitCount: 2, angle: -Math.PI * 0.5 },
      { type: 'ember_detonate', tick: 208, x: TURRET_X, y: 400, radiusPx: 58, charges: 4, damage: 36, hitCount: 2 },
      { type: 'fuel_air_blast', tick: 212, x: TURRET_X, y: 420, radiusPx: 76, damage: 64 },
      { type: 'furnace_blast', tick: 216, x: TURRET_X, y: 440, radiusPx: 88, stacks: 5, damage: 240, hitCount: 3 },
      { type: 'capacitor_strike', tick: 220, x: TURRET_X, y: 460, radiusPx: 96, damage: 72, hopCount: 3, stunnedCount: 1 },
    ];
    for (let i = 0; i < staggered.length; i += 1) {
      if (i > 0) {
        s.updateVisualEffects(60, 60, 0, 60);
      }
      s.consumeSimEvents([staggered[i]!]);
    }
    // Also check bankshot at t = 300ms (still inside 340ms window!)
    s.consumeSimEvents([
      { type: 'guardrail_bounce', tick: 220, x: ROAD_LEFT + 2, y: 360, side: 'left' },
    ]);

    expect([
      s.arcChainFxPool[0]!.bright,
      s.overkillRingFxPool[0]!.bright,
      s.emberBurstFxPool[0]!.bright,
      s.fuelAirFxPool[0]!.bright,
      s.furnaceBlastFxPool[0]!.bright,
      s.capacitorStrikeFxPool[0]!.bright,
      s.bankshotSparkFxPool[0]!.bright,
    ]).toEqual([true, false, false, false, false, false, false]);

    // 340 - 300 = 40ms remaining on shared expansion bright refractory clock
    expect(s.expansionBrightCooldownMs).toBe(40);
    expect(s.arcChainBrightCooldownMs).toBe(40);

    // 2. Advance 20ms (total 320ms < 340ms): still throttled
    s.updateVisualEffects(20, 20, 0, 20);
    expect(s.expansionBrightCooldownMs).toBe(20);
    s.consumeSimEvents([
      { type: 'slag_mine_detonate', tick: 221, deployableId: 1, x: TURRET_X, y: 420, radiusPx: 82, damage: 80, empowered: true, hitCount: 2 },
    ]);
    expect(s.slagMineBlastFxPool[0]!.bright).toBe(false);

    // 3. Advance 20ms (total 340ms): re-arms strictly 1 bright onset
    s.updateVisualEffects(20, 20, 0, 20);
    expect(s.expansionBrightCooldownMs).toBe(0);
    s.consumeSimEvents([
      { type: 'furnace_blast', tick: 223, x: TURRET_X, y: 420, radiusPx: 88, stacks: 5, damage: 240, hitCount: 3 },
    ]);
    expect(s.furnaceBlastFxPool[1]!.bright).toBe(true);
    expect(s.expansionBrightCooldownMs).toBe(340);
    expect(s.batch2bBrightCooldownMs).toBe(340);
    expect(s.furnaceBlastBrightCooldownMs).toBe(340);

    // 4. Hitstop frame (rawDtMs=16 > 0, effDtMs=0 => controllerStrobeDtMs=0):
    //    clears expansionBrightBurstTick/State AND holds expansionBrightCooldownMs AND all legacy owner
    //    + Batch 2B sub-pool cooldowns locked at 340ms, blocking stale tick=223 cross-batch!
    s.updateVisualEffects(16, 0, 16, 16);
    expect(s.expansionBrightBurstTick).toBe(-1);
    expect(s.expansionBrightBurstState).toBe(false);
    expect(s.expansionBrightCooldownMs).toBe(340);
    expect(s.batch2bBrightCooldownMs).toBe(340);
    expect(s.furnaceBlastBrightCooldownMs).toBe(340);
    s.consumeSimEvents([
      { type: 'overkill_blast', tick: 223, x: TURRET_X, y: 380, radiusPx: 54, damage: 30, hitCount: 2, angle: -Math.PI * 0.5 },
    ]);
    expect(s.overkillRingFxPool[1]!.bright).toBe(false);

    // 4b. Finding #2 lockstep check: advance 320ms normal (20ms left), then apply 20ms hitstop (effDtMs=0).
    //     Legacy owner cooldown (batch2bBrightCooldownMs) MUST stay locked at 20ms with expansionBrightCooldownMs
    //     so hasActiveExpansionBrightOwner() CANNOT prematurely wipe expansionBrightCooldownMs = 0!
    s.updateVisualEffects(320, 320, 0, 320);
    expect([
      s.expansionBrightCooldownMs,
      s.batch2bBrightCooldownMs,
      s.furnaceBlastBrightCooldownMs,
    ]).toEqual([20, 20, 20]);
    s.updateVisualEffects(20, 0, 20, 20);
    expect([
      s.expansionBrightCooldownMs,
      s.batch2bBrightCooldownMs,
      s.furnaceBlastBrightCooldownMs,
    ]).toEqual([20, 20, 20]);
    s.consumeSimEvents([
      { type: 'overkill_blast', tick: 245, x: TURRET_X, y: 380, radiusPx: 54, damage: 30, hitCount: 2, angle: -Math.PI * 0.5 },
    ]);
    expect(s.overkillRingFxPool[2]!.bright, 'hitstop must not let owner cooldown drain and bypass shared 340ms gate').toBe(false);
    expect(s.expansionBrightCooldownMs).toBe(20);

    // 4c. Verify ALL 6 legacy owner cooldowns + 4 Batch 2B sub-pool cooldowns freeze in lockstep during hitstop (effDtMs=0)
    s.arcChainBrightCooldownMs = 150;
    s.bankshotBrightCooldownMs = 150;
    s.overkillBrightCooldownMs = 150;
    s.emberBurstBrightCooldownMs = 150;
    s.fuelAirBrightCooldownMs = 150;
    s.batch2bBrightCooldownMs = 150;
    s.furnaceBlastBrightCooldownMs = 150;
    s.resonanceCraterBrightCooldownMs = 150;
    s.capacitorStrikeBrightCooldownMs = 150;
    s.slagMineBlastBrightCooldownMs = 150;
    s.updateVisualEffects(30, 0, 30, 30);
    expect([
      s.arcChainBrightCooldownMs,
      s.bankshotBrightCooldownMs,
      s.overkillBrightCooldownMs,
      s.emberBurstBrightCooldownMs,
      s.fuelAirBrightCooldownMs,
      s.batch2bBrightCooldownMs,
      s.furnaceBlastBrightCooldownMs,
      s.resonanceCraterBrightCooldownMs,
      s.capacitorStrikeBrightCooldownMs,
      s.slagMineBlastBrightCooldownMs,
    ], 'all 6 legacy owner + 4 Batch 2B sub-pool cooldowns hold during hitstop').toEqual([
      150, 150, 150, 150, 150, 150, 150, 150, 150, 150,
    ]);

    // 5. Same-tick mixed cross-batch burst (when cooldown === 0) shares 1 simultaneous bright onset cleanly
    s.resetExpansionFxPools();
    const sameTickMixed: SimEvent[] = [
      { type: 'arc_chain', tick: 300, fromX: 200, fromY: 360, toX: 340, toY: 360, viaPylon: false, damage: 20 },
      { type: 'overkill_blast', tick: 300, x: TURRET_X, y: 380, radiusPx: 54, damage: 30, hitCount: 2, angle: -Math.PI * 0.5 },
      { type: 'ember_detonate', tick: 300, x: TURRET_X, y: 400, radiusPx: 58, charges: 3, damage: 32, hitCount: 2 },
      { type: 'fuel_air_blast', tick: 300, x: TURRET_X, y: 420, radiusPx: 76, damage: 64 },
      { type: 'furnace_blast', tick: 300, x: TURRET_X, y: 440, radiusPx: 88, stacks: 5, damage: 240, hitCount: 3 },
    ];
    s.consumeSimEvents(sameTickMixed);
    expect([
      s.arcChainFxPool[0]!.bright,
      s.overkillRingFxPool[0]!.bright,
      s.emberBurstFxPool[0]!.bright,
      s.fuelAirFxPool[0]!.bright,
      s.furnaceBlastFxPool[0]!.bright,
    ]).toEqual([true, true, true, true, true]);
    expect(s.expansionBrightCooldownMs).toBe(340);

    // 6. Live transitions preserve active 340ms cooldown ([R68-P1-1]) while clearing burst tick/state & vacuum tracking;
    //    direct resetExpansionFxPools() & shutdown zero all shared expansion bright state cleanly.
    const assertLiveTransition = (hookName: string): void => {
      expect(
        [
          s.expansionBrightCooldownMs,
          s.expansionBrightBurstTick,
          s.expansionBrightBurstState,
          s.vacuumLaneBrightCount,
        ],
        `${hookName} must preserve active 340ms expansion cooldown while clearing burst tick/state & vacuum tracking`,
      ).toEqual([340, -1, false, 0]);
    };
    const assertCleared = (hookName: string): void => {
      expect(
        [
          s.expansionBrightCooldownMs,
          s.expansionBrightBurstTick,
          s.expansionBrightBurstState,
          s.vacuumLaneBrightCount,
        ],
        `${hookName} must clear shared expansion bright state & vacuum tracking`,
      ).toEqual([0, -1, false, 0]);
    };

    s.enterUpgradePhase();
    assertLiveTransition('enterUpgradePhase');

    s.resetExpansionFxPools();
    s.consumeSimEvents(sameTickMixed);
    s.freezeEndPhaseVisuals('victory');
    assertLiveTransition('freezeEndPhaseVisuals');

    s.resetExpansionFxPools();
    s.consumeSimEvents(sameTickMixed);
    s.startNewRun(2026055);
    assertLiveTransition('startNewRun');

    s.resetExpansionFxPools();
    assertCleared('resetExpansionFxPools');

    s.consumeSimEvents(sameTickMixed);
    (scene as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
    assertCleared('shutdown');
  });

  it('[R55-F1B · P0] high-stack !entry.bright renders across all Batch 1/2A/2B expansion pools (n=6..8) and cross-pool mixed stacks stay strictly |ΔL| < 0.09 (float & 8-bit) across #181c23..#4e5460, 2x Bulwark/Warder & #bc8025', () => {
    const { s } = mountHeadlessScene();
    const allBgs = buildAllAuditBackgrounds();

    const poolCases: ReadonlyArray<{ readonly label: string; readonly seed: () => void }> = [
      {
        label: '6x #24 furnace_blast (!bright)',
        seed: () => {
          for (let i = 0; i < 6; i += 1) {
            const slot = s.furnaceBlastFxPool[i]!;
            slot.active = true;
            slot.x = TURRET_X;
            slot.y = 420;
            slot.radiusPx = 86;
            slot.stacks = 5;
            slot.seed = 240 + i;
            slot.bright = false;
            slot.lifeMs = 380;
            slot.remainingMs = 380;
          }
        },
      },
      {
        label: '6x #38 resonance_crater (!bright)',
        seed: () => {
          for (let i = 0; i < 6; i += 1) {
            const slot = s.resonanceCraterFxPool[i]!;
            slot.active = true;
            slot.x = TURRET_X;
            slot.y = 420;
            slot.radiusPx = 79;
            slot.seed = 380 + i;
            slot.bright = false;
            slot.lifeMs = 360;
            slot.remainingMs = 360;
          }
        },
      },
      {
        label: '8x #44 capacitor_strike (!bright)',
        seed: () => {
          for (let i = 0; i < 8; i += 1) {
            const slot = s.capacitorStrikeFxPool[i]!;
            slot.active = true;
            slot.x = TURRET_X;
            slot.y = 420;
            slot.groundRadiusPx = 36;
            slot.seed = 440 + i;
            slot.bright = false;
            slot.lifeMs = 280;
            slot.remainingMs = 280;
          }
        },
      },
      {
        label: '6x #57 slag_mine_detonate (!bright)',
        seed: () => {
          for (let i = 0; i < 6; i += 1) {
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
      {
        label: '6x Batch1 overkill_blast cone (!bright)',
        seed: () => {
          for (let i = 0; i < 6; i += 1) {
            const slot = s.overkillRingFxPool[i]!;
            slot.active = true;
            slot.x = TURRET_X;
            slot.y = 420;
            slot.radius = 52;
            slot.angle = -Math.PI * 0.5;
            slot.bright = false;
            slot.lifeMs = 240;
            slot.remainingMs = 240;
          }
        },
      },
      {
        label: '6x Batch1 ember_detonate 4-charges (!bright)',
        seed: () => {
          for (let i = 0; i < 6; i += 1) {
            const slot = s.emberBurstFxPool[i]!;
            slot.active = true;
            slot.x = TURRET_X;
            slot.y = 420;
            slot.radius = 58;
            slot.charges = 4;
            slot.seed = 360;
            slot.bright = false;
            slot.lifeMs = 280;
            slot.remainingMs = 280;
          }
        },
      },
      {
        label: '6x Batch2A fuel_air_blast (!bright)',
        seed: () => {
          for (let i = 0; i < 6; i += 1) {
            const slot = s.fuelAirFxPool[i]!;
            slot.active = true;
            slot.x = TURRET_X;
            slot.y = 420;
            slot.radiusPx = 74;
            slot.seed = 370;
            slot.bright = false;
            slot.lifeMs = 380;
            slot.remainingMs = 380;
          }
        },
      },
      {
        label: '24x Batch1 arc_chain viaPylon (!bright)',
        seed: () => {
          expect(s.arcChainFxPool.length).toBe(24);
          for (let i = 0; i < s.arcChainFxPool.length; i += 1) {
            const slot = s.arcChainFxPool[i]!;
            slot.active = true;
            slot.fromX = TURRET_X - 70;
            slot.fromY = 420;
            slot.toX = TURRET_X + 70;
            slot.toY = 420;
            slot.viaPylon = true;
            slot.seed = 100;
            slot.bright = false;
            slot.lifeMs = 180;
            slot.remainingMs = 180;
          }
        },
      },
      {
        label: '12x Batch1 guardrail_bounce bankshot (!bright)',
        seed: () => {
          expect(s.bankshotSparkFxPool.length).toBe(12);
          for (let i = 0; i < s.bankshotSparkFxPool.length; i += 1) {
            const slot = s.bankshotSparkFxPool[i]!;
            slot.active = true;
            slot.x = ROAD_LEFT + 2;
            slot.y = 420;
            slot.side = 'left';
            slot.seed = 290;
            slot.bright = false;
            slot.lifeMs = 200;
            slot.remainingMs = 200;
          }
        },
      },
      {
        label: 'Cross-pool mixed 9-pool + #30 vacuumLane (!bright)',
        seed: () => {
          s.expansionBrightCooldownMs = 240;
          s.sim.vacuumLanes = [makeFreshVacuumLane(901, s.sim.tick, 0)];

          const ov = s.overkillRingFxPool[0]!;
          ov.active = true; ov.x = TURRET_X; ov.y = 420; ov.radius = 54; ov.angle = -Math.PI * 0.5;
          ov.bright = false; ov.lifeMs = 240; ov.remainingMs = 240;

          const em = s.emberBurstFxPool[0]!;
          em.active = true; em.x = TURRET_X; em.y = 420; em.radius = 58; em.charges = 4; em.seed = 11;
          em.bright = false; em.lifeMs = 280; em.remainingMs = 280;

          const fa = s.fuelAirFxPool[0]!;
          fa.active = true; fa.x = TURRET_X; fa.y = 420; fa.radiusPx = 74; fa.seed = 12;
          fa.bright = false; fa.lifeMs = 380; fa.remainingMs = 380;

          const bk = s.bankshotSparkFxPool[0]!;
          bk.active = true; bk.x = TURRET_X; bk.y = 420; bk.side = 'left'; bk.seed = 18;
          bk.bright = false; bk.lifeMs = 200; bk.remainingMs = 200;

          const ac = s.arcChainFxPool[0]!;
          ac.active = true; ac.fromX = TURRET_X - 60; ac.fromY = 420; ac.toX = TURRET_X + 60; ac.toY = 420;
          ac.viaPylon = true; ac.seed = 13; ac.bright = false; ac.lifeMs = 180; ac.remainingMs = 180;

          const fu = s.furnaceBlastFxPool[0]!;
          fu.active = true; fu.x = TURRET_X; fu.y = 420; fu.radiusPx = 86; fu.stacks = 5; fu.seed = 14;
          fu.bright = false; fu.lifeMs = 380; fu.remainingMs = 380;

          const re = s.resonanceCraterFxPool[0]!;
          re.active = true; re.x = TURRET_X; re.y = 420; re.radiusPx = 80; re.seed = 15;
          re.bright = false; re.lifeMs = 360; re.remainingMs = 360;

          const ca = s.capacitorStrikeFxPool[0]!;
          ca.active = true; ca.x = TURRET_X; ca.y = 420; ca.groundRadiusPx = 36; ca.seed = 16;
          ca.bright = false; ca.lifeMs = 280; ca.remainingMs = 280;

          const sl = s.slagMineBlastFxPool[0]!;
          sl.active = true; sl.x = TURRET_X; sl.y = 420; sl.radiusPx = 84; sl.empowered = true; sl.seed = 17;
          sl.bright = false; sl.lifeMs = 260; sl.remainingMs = 260;
        },
      },
    ];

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
        const { worldDeltaTris, fxTris } = captureExpansionFxTris(s, tc.seed);
        const combinedTris = [...worldDeltaTris, ...fxTris];

        expect(s.worldGfx.strokePathCalls, `${tc.label} ${flashCfg.label}: 0 world strokePath`).toBe(0);
        expect(s.fxGfx.strokePathCalls, `${tc.label} ${flashCfg.label}: 0 fx strokePath`).toBe(0);
        expect(s.fxGfx.fillPathCalls, `${tc.label} ${flashCfg.label}: 0 fx fillPath`).toBe(0);
        expect(s.fxGfx.nanCount, `${tc.label} ${flashCfg.label}: 0 NaN`).toBe(0);
        expect(combinedTris.length, `${tc.label} ${flashCfg.label}: renders calm contour`).toBeGreaterThan(0);

        for (const tri of combinedTris) {
          expect(tri.color, `${tc.label} !bright omits 0x0d1015 backing`).not.toBe(BACKING_DARK_HEX);
          for (const px of [tri.x0, tri.x1, tri.x2]) {
            expect(px).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
            expect(px).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          }
          for (const py of [tri.y0, tri.y1, tri.y2]) {
            expect(py).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
            expect(py).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
          }
        }

        const step = tc.label.includes('bankshot') ? 0.5 : 1.0;
        const audit = measureMaxRasterDeltaL(combinedTris, allBgs, step);
        expect(
          audit.maxFloat,
          `${tc.label} ${flashCfg.label} float |ΔL|=${audit.maxFloat.toFixed(4)} < 0.09 (worst=${audit.worstLabel})`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
        expect(
          audit.max8Bit,
          `${tc.label} ${flashCfg.label} 8-bit |ΔL|=${audit.max8Bit.toFixed(4)} < 0.09 (worst=${audit.worstLabel})`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      }
    }
  });

  it('[R55-F1C · P0] rapid #30 vacuumLanes spawns every 100ms emit <= 1 bright lane / 340ms, pass alphaScale < 0.99 on throttled lanes, share the 340ms expansion gate bidirectionally, prune expired IDs zero-GC, and keep 3 concurrent throttled lanes |ΔL| < 0.09', () => {
    const { s } = mountHeadlessScene();
    const allBgs = buildAllAuditBackgrounds();
    s.resetExpansionFxPools();

    // Capture baseline worldGfx triangles with zero vacuumLanes
    s.sim.vacuumLanes = [];
    s.worldGfx.clear();
    s.renderWorld(1);
    const baseWorldTris = s.worldGfx.triangles.slice();

    // 1. Spawn lane #1 at t=0 -> MUST be bright (alphaScale === 1, dark backing + corridor + chevrons)
    s.sim.tick = 100;
    s.sim.vacuumLanes = [makeFreshVacuumLane(1, 100, 0)];
    s.worldGfx.clear();
    s.renderWorld(1);
    const lane1Tris = extractInsertedTris(baseWorldTris, s.worldGfx.triangles);
    expect(s.worldGfx.strokePathCalls).toBe(0);
    expect(s.vacuumLaneOptScratch.alphaScale, 'first fresh vacuum lane renders full bright (alphaScale=1)').toBe(1);
    expect(lane1Tris.some((t) => t.color === BACKING_DARK_HEX), 'bright lane paints 0x0d1015 rail backing').toBe(true);
    expect(s.expansionBrightCooldownMs, 'bright vacuum lane arms shared 340ms expansion gate').toBe(340);

    // 2. Rapid spawns every 100ms (t = 100, 200, 300ms): lanes #2, #3, #4 MUST ALL be throttled!
    const brightFlags: boolean[] = [true];
    for (let k = 1; k <= 3; k += 1) {
      s.updateVisualEffects(100, 100, 0, 100);
      s.sim.tick = 100 + k * 6;
      // Keep only the newly spawned lane visible to inspect its exact alphaScale & geometry
      s.sim.vacuumLanes = [makeFreshVacuumLane(1 + k, s.sim.tick, 0)];
      s.worldGfx.clear();
      s.renderWorld(1);
      const laneTris = extractInsertedTris(baseWorldTris, s.worldGfx.triangles);
      const alphaScale = s.vacuumLaneOptScratch.alphaScale ?? 1;
      expect(alphaScale, `lane #${1 + k} at t=${k * 100}ms passes throttled alphaScale < 0.99`).toBeLessThan(0.99);
      expect(laneTris.length, `throttled lane #${1 + k} still renders flanking rails`).toBeGreaterThan(0);
      expect(laneTris.some((t) => t.color === BACKING_DARK_HEX), `throttled lane #${1 + k} omits 0x0d1015 backing`).toBe(false);
      brightFlags.push(alphaScale >= 0.99);
    }
    expect(brightFlags, 'strictly 1 bright vacuum lane onset in [0..300ms]').toEqual([true, false, false, false]);
    expect(s.expansionBrightCooldownMs).toBe(40);

    // Cross-gate check: furnace_blast at t=300ms (still inside lane #1's 340ms window!) MUST be throttled
    s.consumeSimEvents([
      { type: 'furnace_blast', tick: 118, x: TURRET_X, y: 400, radiusPx: 86, stacks: 5, damage: 220, hitCount: 2 },
    ]);
    expect(s.furnaceBlastFxPool[0]!.bright, 'bright #30 vacuumLane throttles subsequent #24 furnace_blast < 340ms').toBe(false);

    // 3. Advance 40ms (total 340ms): re-arms strictly 1 bright lane (#5)
    s.updateVisualEffects(40, 40, 0, 40);
    expect(s.expansionBrightCooldownMs).toBe(0);
    s.sim.tick = 121;
    s.sim.vacuumLanes = [makeFreshVacuumLane(5, 121, 0)];
    s.worldGfx.clear();
    s.renderWorld(1);
    expect(s.vacuumLaneOptScratch.alphaScale, 'lane #5 at t=340ms recovers full bright (alphaScale=1)').toBe(1);
    expect(s.expansionBrightCooldownMs).toBe(340);

    // 4. Reverse cross-gate check: bright arc_chain at t=0 throttles fresh #30 vacuumLane at t=100ms
    s.resetExpansionFxPools();
    s.sim.vacuumLanes = [];
    s.sim.tick = 200;
    s.consumeSimEvents([
      { type: 'arc_chain', tick: 200, fromX: 200, fromY: 360, toX: 340, toY: 360, viaPylon: true, damage: 24 },
    ]);
    expect(s.arcChainFxPool[0]!.bright).toBe(true);
    s.updateVisualEffects(100, 100, 0, 100);
    s.sim.tick = 206;
    s.sim.vacuumLanes = [makeFreshVacuumLane(10, 206, 0)];
    s.worldGfx.clear();
    s.renderWorld(1);
    expect(s.vacuumLaneOptScratch.alphaScale, 'bright arc_chain throttles #30 vacuumLane 100ms later').toBeLessThan(0.99);

    // 5. Three concurrent overlapping throttled #30 vacuumLanes composite strictly |ΔL| < 0.09 (float & 8-bit)
    for (const flashCfg of [
      { label: 'Flash-OFF', flashEnabled: false, flashIntensity: 0 },
      { label: 'Flash-ON-100%', flashEnabled: true, flashIntensity: 1.0 },
    ]) {
      s.resetExpansionFxPools();
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: flashCfg.flashEnabled,
        flashIntensity: flashCfg.flashIntensity,
      };
      s.sim.vacuumLanes = [];
      s.worldGfx.clear();
      s.renderWorld(1);
      const baseWorldForFlash = s.worldGfx.triangles.slice();

      s.expansionBrightCooldownMs = 240;
      s.sim.tick = 300;
      s.sim.vacuumLanes = [
        makeFreshVacuumLane(21, 300, 0),
        makeFreshVacuumLane(22, 300, 0),
        makeFreshVacuumLane(23, 300, 0),
      ];
      s.worldGfx.clear();
      s.renderWorld(1);
      const lane3Tris = extractInsertedTris(baseWorldForFlash, s.worldGfx.triangles);
      expect(s.worldGfx.strokePathCalls, `3x throttled vacuumLanes ${flashCfg.label}: 0 strokePath`).toBe(0);
      expect(lane3Tris.length, `3x throttled vacuumLanes ${flashCfg.label}: renders calm flanking rails`).toBeGreaterThan(0);
      for (const tri of lane3Tris) {
        expect(tri.color, `3x throttled vacuumLanes ${flashCfg.label}: omits 0x0d1015 backing`).not.toBe(BACKING_DARK_HEX);
      }
      const audit = measureMaxRasterDeltaL(lane3Tris, allBgs, 1.0);
      expect(
        audit.maxFloat,
        `3x throttled vacuumLanes ${flashCfg.label} float |ΔL|=${audit.maxFloat.toFixed(4)} < 0.09 (worst=${audit.worstLabel})`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        audit.max8Bit,
        `3x throttled vacuumLanes ${flashCfg.label} 8-bit |ΔL|=${audit.max8Bit.toFixed(4)} < 0.09 (worst=${audit.worstLabel})`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    }

    // 6. Expired lane IDs are pruned zero-GC so clearing vacuumLanes drops vacuumLaneBrightCount to 0
    const idsRef = s.vacuumLaneBrightIds;
    const flagsRef = s.vacuumLaneBrightFlags;
    expect(s.vacuumLaneBrightCount).toBe(3);
    s.sim.vacuumLanes = [];
    s.renderWorld(1);
    expect(s.vacuumLaneBrightCount).toBe(0);
    expect(s.vacuumLaneBrightIds).toBe(idsRef);
    expect(s.vacuumLaneBrightFlags).toBe(flagsRef);

    // 7. Finding #1A: > MAX_VACUUM_LANES (10 concurrent lanes) fails closed without evicting lane #1
    //    and prevents multi-frame domino bright flip-flop after 340ms
    s.resetExpansionFxPools();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.sim.vacuumLanes = [];
    s.worldGfx.clear();
    s.renderWorld(1);
    const baseWorldOverflow = s.worldGfx.triangles.slice();

    s.sim.tick = 400;
    const tenLanes: VacuumSlipstreamLane[] = [];
    for (let k = 0; k < 10; k += 1) {
      // Lane #1 (id=101) sits at TURRET_X - 80; lanes #2..#10 (id=102..110) sit at TURRET_X + 80
      const xOffset = k === 0 ? -80 : 80;
      tenLanes.push({
        id: 101 + k,
        x0: TURRET_X + xOffset,
        y0: 260,
        x1: TURRET_X + xOffset,
        y1: 560,
        halfWidthPx: 20,
        remainingTicks: 108,
        maxTicks: 108,
        createdAtTick: 400,
      });
    }
    s.sim.vacuumLanes = tenLanes;
    s.worldGfx.clear();
    s.renderWorld(1);
    const tenLaneTrisFrame1 = extractInsertedTris(baseWorldOverflow, s.worldGfx.triangles);
    expect(s.vacuumLaneBrightCount, '> MAX_VACUUM_LANES caps tracked count at 8').toBe(8);
    expect(s.vacuumLaneBrightIds[0], 'lane #1 must remain pinned at slot 0 (not evicted)').toBe(101);
    expect(s.vacuumLaneBrightFlags[0], 'lane #1 must stay bright').toBe(1);
    expect(s.isVacuumLaneBright(101), 'isVacuumLaneBright(101) remains true').toBe(true);
    for (let id = 102; id <= 110; id += 1) {
      expect(s.isVacuumLaneBright(id), `lane #${id - 100} stays fail-closed throttled`).toBe(false);
    }
    expect(
      s.vacuumLaneOptScratch.alphaScale,
      'overflow lane #10 renders fail-closed throttled (alphaScale < 0.99)',
    ).toBeLessThan(0.99);
    expect(
      tenLaneTrisFrame1.some((t) => t.color === BACKING_DARK_HEX && t.x0 < TURRET_X),
      'lane #1 still paints 0x0d1015 rail backing',
    ).toBe(true);
    expect(
      tenLaneTrisFrame1.some((t) => t.color === BACKING_DARK_HEX && t.x0 > TURRET_X),
      'lanes #2..#10 omit 0x0d1015 rail backing',
    ).toBe(false);

    // Advance 340ms while all 10 lanes stay alive and render 3 consecutive frames: NO domino bright flip-flop!
    s.updateVisualEffects(340, 340, 0, 340);
    expect(s.expansionBrightCooldownMs).toBe(0);
    s.sim.tick = 420;
    for (let k = 0; k < tenLanes.length; k += 1) {
      tenLanes[k] = { ...tenLanes[k]!, remainingTicks: 88 };
    }
    for (let frame = 0; frame < 3; frame += 1) {
      s.worldGfx.clear();
      s.renderWorld(1);
      const frameTris = extractInsertedTris(baseWorldOverflow, s.worldGfx.triangles);
      expect(s.vacuumLaneBrightCount, `post-340ms frame ${frame}: count stays 8`).toBe(8);
      expect(s.vacuumLaneBrightIds[0], `post-340ms frame ${frame}: lane #1 stays pinned`).toBe(101);
      expect(s.isVacuumLaneBright(101), `post-340ms frame ${frame}: lane #1 remains bright`).toBe(true);
      for (let id = 102; id <= 110; id += 1) {
        expect(
          s.isVacuumLaneBright(id),
          `post-340ms frame ${frame}: lane #${id - 100} does not domino-flip bright`,
        ).toBe(false);
      }
      expect(
        s.vacuumLaneOptScratch.alphaScale,
        `post-340ms frame ${frame}: overflow lane #10 stays alphaScale < 0.99`,
      ).toBeLessThan(0.99);
      expect(
        frameTris.some((t) => t.color === BACKING_DARK_HEX && t.x0 > TURRET_X),
        `post-340ms frame ${frame}: zero domino 0x0d1015 backing on lanes #2..#10`,
      ).toBe(false);
    }

    // 8. Finding #1B: 2+ pre-aged lanes grant at most 1 bright lane (same pass AND subsequent frames)
    s.resetExpansionFxPools();
    s.sim.tick = 500;
    s.sim.vacuumLanes = [
      { id: 201, x0: TURRET_X - 80, y0: 260, x1: TURRET_X - 80, y1: 560, halfWidthPx: 18, remainingTicks: 50, maxTicks: 84, createdAtTick: 470 },
      { id: 202, x0: TURRET_X + 20, y0: 260, x1: TURRET_X + 20, y1: 560, halfWidthPx: 18, remainingTicks: 50, maxTicks: 84, createdAtTick: 470 },
      { id: 203, x0: TURRET_X + 80, y0: 260, x1: TURRET_X + 80, y1: 560, halfWidthPx: 18, remainingTicks: 50, maxTicks: 84, createdAtTick: 470 },
    ];
    s.worldGfx.clear();
    s.renderWorld(1);
    const preAgedTris = extractInsertedTris(baseWorldOverflow, s.worldGfx.triangles);
    expect(
      [s.isVacuumLaneBright(201), s.isVacuumLaneBright(202), s.isVacuumLaneBright(203)],
      '3 pre-aged lanes grant strictly 1 bright lane in the same pass',
    ).toEqual([true, false, false]);
    expect(
      s.vacuumLaneOptScratch.alphaScale,
      'extra pre-aged lane #203 renders throttled (alphaScale < 0.99)',
    ).toBeLessThan(0.99);
    expect(
      preAgedTris.some((t) => t.color === BACKING_DARK_HEX && t.x0 > TURRET_X),
      'extra pre-aged lanes #202/#203 omit 0x0d1015 backing',
    ).toBe(false);

    // Adding another pre-aged lane while lane #201 is still alive must ALSO stay throttled
    s.sim.vacuumLanes = [
      ...s.sim.vacuumLanes,
      { id: 204, x0: TURRET_X + 80, y0: 260, x1: TURRET_X + 80, y1: 560, halfWidthPx: 18, remainingTicks: 50, maxTicks: 84, createdAtTick: 470 },
    ];
    s.worldGfx.clear();
    s.renderWorld(1);
    expect(
      [
        s.isVacuumLaneBright(201),
        s.isVacuumLaneBright(202),
        s.isVacuumLaneBright(203),
        s.isVacuumLaneBright(204),
      ],
      'subsequent pre-aged lane while a tracked bright lane is alive stays throttled',
    ).toEqual([true, false, false, false]);
  });
});
