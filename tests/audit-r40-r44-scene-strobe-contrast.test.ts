import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACID_SPIT_TRAVEL_MS,
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_FLASH_RING_COLOR,
  VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
  createBulwarkAuraToneScratch,
  createVolatileCoreToneScratch,
  fillBulwarkAuraVisualTone,
  fillVolatileCoreVisualTone,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  TURRET_X,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.3.1 Exact Multi-Layer Float & 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

const MAX_THROTTLED_DELTA_L = 0.09;
const SURFACE_HAZARD_STRIPE = 0xbc8025;
const SPIT_IMPACT_ONSET_MS = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms

const SURFACES_5 = [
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
  { label: '10%', flashEnabled: true, flashIntensity: 0.1 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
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

function lerpHex(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const [r1, g1, b1] = unpackHex(a);
  const [r2, g2, b2] = unpackHex(b);
  return (
    ((Math.round(r1 + (r2 - r1) * k) << 16) |
      (Math.round(g1 + (g2 - g1) * k) << 8) |
      Math.round(b1 + (b2 - b1) * k)) >>>
    0
  );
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
      tones: FLASH_TIERS_8.map((t) =>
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
      tones: FLASH_TIERS_8.map((t) =>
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

interface BgSurface {
  readonly label: string;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function buildStrobeBackgrounds(includeBulwark: boolean, includeHazard: boolean): BgSurface[] {
  const out: BgSurface[] = [];
  const auraOff = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 0);
  const auraOnPeak = fillBulwarkAuraVisualTone(
    createBulwarkAuraToneScratch(),
    true,
    1.0,
    (1000 / BULWARK_AURA_PULSE_HZ) * 0.25,
  );
  for (const surf of SURFACES_5) {
    out.push({ label: surf.label, f: unpackHex(surf.hex), b8: unpackHex(surf.hex) });
    if (includeBulwark) {
      for (const layers of [1, 2] as const) {
        const bgOff = resolveAuraBg(surf.hex, auraOff, layers);
        out.push({ label: `${surf.label}+${layers}x-OFF`, f: bgOff.f, b8: bgOff.b8 });
        const bgPeak = resolveAuraBg(surf.hex, auraOnPeak, layers);
        out.push({ label: `${surf.label}+${layers}x-ON-peak`, f: bgPeak.f, b8: bgPeak.b8 });
      }
    }
  }
  if (includeHazard) {
    out.push({
      label: '#bc8025',
      f: unpackHex(SURFACE_HAZARD_STRIPE),
      b8: unpackHex(SURFACE_HAZARD_STRIPE),
    });
  }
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

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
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
  step = 0.5,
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

class R44RecordingGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public fillRects: RecordedRect[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.fillRects.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    return this;
  }
  public setDepth(): this {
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
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({
      order: this.opSeq++,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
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
    return this;
  }
  public moveTo(): this {
    return this;
  }
  public lineTo(): this {
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    this.fillPathCalls += 1;
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
  public generateTexture(): this {
    return this;
  }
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

import {
  AshtideScene,
  lerpColorMonotonic,
  resolveMonotonicAlphaT,
} from '../src/game/AshtideScene.ts';

interface PoolEntry {
  active: boolean;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface R44SceneAccess {
  sim: SimState;
  worldGfx: R44RecordingGraphics;
  fxGfx: R44RecordingGraphics;
  hudGfx: R44RecordingGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  visualTimeMs: number;
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  activeLaw2TempoSurge: boolean;
  overkillRingFxPool: PoolEntry[];
  emberBurstFxPool: PoolEntry[];
  fuelAirFxPool: PoolEntry[];
  bankshotSparkFxPool: PoolEntry[];
  arcChainFxPool: PoolEntry[];
  overkillBrightCooldownMs: number;
  emberBurstBrightCooldownMs: number;
  fuelAirBrightCooldownMs: number;
  bankshotBrightCooldownMs: number;
  arcChainBrightCooldownMs: number;
  aegisDischargeFlashMs: number;
  aegisDischargeBrightCooldownMs: number;
  aegisDischargeFlashBright: boolean;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  hordeSpecialFx: {
    reset: () => void;
    isActive: () => boolean;
    hasActiveBrightCooldown: () => boolean;
    update: (dtMs: number, a11y: AccessibilitySettings) => void;
    triggerSpitterAttack: (
      sx: number,
      sy: number,
      tx: number,
      ty: number,
      a11y: AccessibilitySettings,
      variant?: 'acid' | 'heat',
    ) => void;
    triggerSplitterRupture: (
      x: number,
      y: number,
      radius: number,
      a11y: AccessibilitySettings,
      splitCount?: number,
    ) => void;
    triggerVolatileDetonation: (
      x: number,
      y: number,
      radius: number,
      a11y: AccessibilitySettings,
      heatAdded?: number,
    ) => void;
    getActiveSpitsView: () => ReadonlyArray<{ bright: boolean; trailAlpha: number; impactAlpha: number }>;
    getActiveSplitsView: () => ReadonlyArray<{ bright: boolean; alpha: number }>;
    getActiveVolatileDetonationsView: () => ReadonlyArray<{
      bright: boolean;
      alpha: number;
      heatAlpha: number;
      ringColor: number;
      heatRingColor: number;
    }>;
  };
  renderInterp: { snap: (sim: SimState) => void };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  renderWorld: (alpha?: number) => void;
  drawTurret: (g: R44RecordingGraphics, fx: R44RecordingGraphics, renderAngle: number, renderRecoil: number) => void;
  drawAsher: (
    g: R44RecordingGraphics,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'elite' | 'standard' | 'swarm_lod',
    skipGroundAura?: boolean,
  ) => void;
  drawHordeSpecialFx: (fx: R44RecordingGraphics, flashVisible: boolean) => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createHarness(): {
  readonly scene: AshtideScene;
  readonly s: R44SceneAccess;
  readonly worldGfx: R44RecordingGraphics;
  readonly fxGfx: R44RecordingGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R44SceneAccess;
  const worldGfx = new R44RecordingGraphics();
  const fxGfx = new R44RecordingGraphics();
  const hudGfx = new R44RecordingGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.muzzleFlash.remainingMs = 0;
  s.aegisDischargeFlashMs = 0;
  s.aegisDischargeBrightCooldownMs = 0;
  s.aegisDischargeFlashBright = false;
  s.aimX = 270;
  s.aimY = 760;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.renderInterp.snap(s.sim);
  return { scene, s, worldGfx, fxGfx };
}

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 4401,
    kind: 'slag-carapace',
    name: '熔甲重灰',
    archetype: 'armored',
    x: 270,
    y: 360,
    vx: 0,
    vy: 24,
    radius: 20,
    hp: 180,
    maxHp: 180,
    shield: 120,
    maxShield: 120,
    armor: 3,
    hardness: 0.9,
    speed: 36,
    contactDamage: 16,
    reward: 18,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    enraged: false,
    ...overrides,
  };
}

describe('R40-D Closure: AshtideScene R44 Strobe & Contrast Verification (7 Items)', () => {
  const auraPhases = buildAuraPhases();
  const highwayStrobeBgs = buildStrobeBackgrounds(true, true);
  const turretStrobeBgs = buildStrobeBackgrounds(false, true);

  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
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
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // 1. [R44-D2 / R42-D1 Part 1 · P1] overkillRingFxPool, emberBurstFxPool, fuelAirFxPool alphaScale
  // -------------------------------------------------------------------------
  it('1. [R44-D2 / R42-D1 Part 1 · P1] passes safe alphaScale on !entry.bright for overkillRingFxPool, emberBurstFxPool, and fuelAirFxPool so single & multi-layer rasterized ΔL < 0.09 while bright===true stays 1.0x unchanged', () => {
    const { scene, s, fxGfx } = createHarness();

    // Burst 1: arms 340ms cooldowns with bright = true
    s.consumeSimEvents([
      { type: 'overkill_blast', tick: 10, x: 270, y: 360, radiusPx: 48.75, damage: 45, hitCount: 2, angle: -Math.PI / 2 },
      { type: 'ember_detonate', tick: 10, x: 270, y: 360, radiusPx: 58, charges: 4, damage: 60, hitCount: 3 },
      { type: 'fuel_air_blast', tick: 10, x: 270, y: 360, radiusPx: 72, damage: 90, hitCount: 4 },
    ]);
    expect(s.overkillBrightCooldownMs).toBe(340);
    expect(s.emberBurstBrightCooldownMs).toBe(340);
    expect(s.fuelAirBrightCooldownMs).toBe(340);

    // Advance 100ms (< 340ms) and clear burst-1 slots
    for (let i = 0; i < 5; i += 1) {
      scene.update(100 + i * 20, 20);
    }
    for (const e of s.overkillRingFxPool) e.active = false;
    for (const e of s.emberBurstFxPool) e.active = false;
    for (const e of s.fuelAirFxPool) e.active = false;

    const testCases: ReadonlyArray<{
      readonly label: string;
      readonly event: SimEvent;
      readonly pool: () => PoolEntry[];
    }> = [
      {
        label: 'overkill(directional-cone)',
        event: { type: 'overkill_blast', tick: 20, x: 270, y: 360, radiusPx: 48.75, damage: 45, hitCount: 2, angle: -Math.PI / 2 },
        pool: () => s.overkillRingFxPool,
      },
      {
        label: 'overkill(full-ring)',
        event: { type: 'overkill_blast', tick: 21, x: 270, y: 360, radiusPx: 48.75, damage: 45, hitCount: 2 },
        pool: () => s.overkillRingFxPool,
      },
      {
        label: 'emberBurst(4-charges)',
        event: { type: 'ember_detonate', tick: 22, x: 270, y: 360, radiusPx: 58, charges: 4, damage: 60, hitCount: 3 },
        pool: () => s.emberBurstFxPool,
      },
      {
        label: 'fuelAir(thermobaric)',
        event: { type: 'fuel_air_blast', tick: 23, x: 270, y: 360, radiusPx: 72, damage: 90, hitCount: 4 },
        pool: () => s.fuelAirFxPool,
      },
    ];

    for (const tc of testCases) {
      for (const e of s.overkillRingFxPool) e.active = false;
      for (const e of s.emberBurstFxPool) e.active = false;
      for (const e of s.fuelAirFxPool) e.active = false;

      // Keep cooldown armed so every case triggers a genuine throttled (!bright) entry at progress=0
      s.overkillBrightCooldownMs = 240;
      s.emberBurstBrightCooldownMs = 240;
      s.fuelAirBrightCooldownMs = 240;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

      s.consumeSimEvents([tc.event]);
      const activeEntry = tc.pool().find((e) => e.active)!;
      expect(activeEntry, `${tc.label} active`).toBeDefined();
      expect(activeEntry.bright, `${tc.label} throttled (!bright)`).toBe(false);

      fxGfx.clear();
      s.renderWorld(1);
      expect(fxGfx.strokePathCalls, `${tc.label} 0 strokePath`).toBe(0);

      const fxTris = fxGfx.triangles.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= 260 && cy <= 460;
      });
      expect(fxTris.length, `${tc.label} renders visible triangles`).toBeGreaterThan(16);

      // [R86-F2] Softly visible (>= 0.03) while capped <= 0.050 so #FFFDF7 hit-flash surface stays 1x |ΔL| < 0.045 (< 0.09)
      const peakAlpha = fxTris.reduce((m, t) => Math.max(m, t.alpha), 0);
      expect(peakAlpha, `${tc.label} peak alpha remains softly visible (>= 0.03)`).toBeGreaterThanOrEqual(0.03);
      expect(peakAlpha, `${tc.label} peak alpha capped <= 0.050 for #FFFDF7 anti-strobe`).toBeLessThanOrEqual(0.050 + 1e-9);

      // Exact single + multi-layer rasterized ΔL < 0.09 across #181c23..#333845 + 0/1/2x Bulwark + #bc8025
      const raster = measureMaxRasterDeltaL(fxTris, highwayStrobeBgs, 0.6);
      expect(
        raster.maxFloat,
        `${tc.label} throttled max float ΔL=${raster.maxFloat.toFixed(4)} (${raster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        raster.max8Bit,
        `${tc.label} throttled max 8-bit ΔL=${raster.max8Bit.toFixed(4)} (${raster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);

      // Verify bright === true (alphaScale = 1) stays 100% unchanged (full onset alpha >= 0.88)
      for (const e of tc.pool()) e.active = false;
      s.overkillBrightCooldownMs = 0;
      s.emberBurstBrightCooldownMs = 0;
      s.fuelAirBrightCooldownMs = 0;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.consumeSimEvents([tc.event]);
      expect(tc.pool().find((e) => e.active)?.bright).toBe(true);
      fxGfx.clear();
      s.renderWorld(1);
      const brightTris = fxGfx.triangles.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= 260 && cy <= 460;
      });
      const brightPeakAlpha = brightTris.reduce((m, t) => Math.max(m, t.alpha), 0);
      expect(brightPeakAlpha, `${tc.label} bright===true keeps alphaScale=1 (>= 0.88)`).toBeGreaterThanOrEqual(0.88);
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 2. [R44-J1 · P0] bankshot & arc_chain throttled multi-layer overlap ΔL < 0.09
  // -------------------------------------------------------------------------
  it('2. [R44-J1 · P0] caps throttled (!bright) bankshot 6-layer origin and arc_chain 3/4-layer overlaps strictly to ΔL < 0.09 (float & 8-bit) over #181c23..#333845 + 0/1/2x Bulwark', () => {
    const { s, fxGfx } = createHarness();

    // 2A. Throttled guardrail_bounce (6-layer spark fan origin)
    s.bankshotBrightCooldownMs = 240;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.consumeSimEvents([
      { type: 'guardrail_bounce', tick: 12, x: ROAD_LEFT + 2, y: 360, side: 'left' },
    ]);
    expect(s.bankshotSparkFxPool.find((e) => e.active)?.bright).toBe(false);
    fxGfx.clear();
    s.renderWorld(1);
    expect(fxGfx.strokePathCalls).toBe(0);
    const bankTris = fxGfx.triangles.filter((t) => {
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      return cy >= 320 && cy <= 400;
    });
    expect(bankTris.length).toBeGreaterThanOrEqual(10);
    const bankRaster = measureMaxRasterDeltaL(bankTris, highwayStrobeBgs, 0.35);
    expect(bankRaster.maxLayers, 'bankshot origin actually overlaps 6 layers').toBeGreaterThanOrEqual(6);
    expect(
      bankRaster.maxFloat,
      `throttled bankshot 6-layer origin float ΔL=${bankRaster.maxFloat.toFixed(4)} (${bankRaster.worstLabel}) < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(
      bankRaster.max8Bit,
      `throttled bankshot 6-layer origin 8-bit ΔL=${bankRaster.max8Bit.toFixed(4)} (${bankRaster.worstLabel}) < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    for (const e of s.bankshotSparkFxPool) e.active = false;

    // 2B. Throttled arc_chain (both viaPylon=true and viaPylon=false: 3-layer endpoint + 4-layer zigzag joints)
    for (const viaPylon of [true, false] as const) {
      for (const e of s.arcChainFxPool) e.active = false;
      s.arcChainBrightCooldownMs = 240;
      s.consumeSimEvents([
        { type: 'arc_chain', tick: 15, fromX: 180, fromY: 380, toX: 340, toY: 340, viaPylon, damage: 22 },
      ]);
      expect(s.arcChainFxPool.find((e) => e.active)?.bright).toBe(false);
      fxGfx.clear();
      s.renderWorld(1);
      expect(fxGfx.strokePathCalls).toBe(0);
      const arcTris = fxGfx.triangles.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= 300 && cy <= 420;
      });
      expect(arcTris.length).toBeGreaterThanOrEqual(16);
      const arcRaster = measureMaxRasterDeltaL(arcTris, highwayStrobeBgs, 0.5);
      expect(arcRaster.maxLayers, `arc_chain(viaPylon=${viaPylon}) overlaps >= 3 layers`).toBeGreaterThanOrEqual(3);
      expect(
        arcRaster.maxFloat,
        `throttled arc_chain(viaPylon=${viaPylon}) multi-layer float ΔL=${arcRaster.maxFloat.toFixed(4)} (${arcRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        arcRaster.max8Bit,
        `throttled arc_chain(viaPylon=${viaPylon}) multi-layer 8-bit ΔL=${arcRaster.max8Bit.toFixed(4)} (${arcRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 3. [R44-J2 · P1] shield_discharge throttled single-ring ΔL < 0.09
  // -------------------------------------------------------------------------
  it('3. [R44-J2 · P1] gates innerGold & muzzleTeal rings behind aegisDischargeFlashBright so throttled repeats render ONLY single calm outerTeal ring (ΔL <= 0.082 < 0.09) while bright===true keeps all 3 rings unchanged', () => {
    const { s, worldGfx, fxGfx } = createHarness();

    // 3A. Unthrottled (bright === true): all 3 rings render (outerTeal, innerGold, muzzleTeal)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.aegisDischargeBrightCooldownMs = 0;
    s.aegisDischargeFlashMs = 0;
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 10, shieldSpent: 6, shieldRemaining: 30 }]);
    expect(s.aegisDischargeFlashBright).toBe(true);
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    expect(fxGfx.strokePathCalls).toBe(0);
    expect(fxGfx.triangles.some((t) => t.color === 0x38d9c4)).toBe(true);
    expect(fxGfx.triangles.some((t) => t.color === 0xeab34c)).toBe(true);
    expect(fxGfx.triangles.some((t) => t.color === 0x5ee0bd)).toBe(true);

    // 3B. Cooldown-throttled (!bright): ONLY single outerTeal ring @ 0.31 * fade, ZERO innerGold / muzzleTeal
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.aegisDischargeFlashMs = 0;
    s.aegisDischargeBrightCooldownMs = 120;
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 25, shieldSpent: 6, shieldRemaining: 24 }]);
    expect(s.aegisDischargeFlashBright).toBe(false);
    expect(s.aegisDischargeFlashMs).toBe(220);

    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    expect(fxGfx.strokePathCalls).toBe(0);
    expect(fxGfx.triangles.some((t) => t.color === 0xeab34c || t.color === 0xfde047), 'zero innerGold on !bright').toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0x5ee0bd || t.color === 0x99f6e4), 'zero muzzleTeal on !bright').toBe(false);
    const outerTris = fxGfx.triangles.filter((t) => t.color === 0x38d9c4);
    expect(outerTris.length, 'single 20-seg outerTeal ring = 40 tris').toBe(40);
    // [R60-F1] stricter throttled outerAlphaBase cap (0.26 -> 0.14 * expansionThrottledInv)
    expect(outerTris[0]!.alpha).toBeCloseTo(0.14, 5);

    const raster = measureMaxRasterDeltaL(outerTris, turretStrobeBgs, 0.5);
    expect(raster.maxLayers, 'zero overlapping rings on throttled shield_discharge').toBe(1);
    expect(
      raster.maxFloat,
      `throttled shield_discharge single-ring float ΔL=${raster.maxFloat.toFixed(4)} < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    expect(
      raster.max8Bit,
      `throttled shield_discharge single-ring 8-bit ΔL=${raster.max8Bit.toFixed(4)} < 0.09`,
    ).toBeLessThan(MAX_THROTTLED_DELTA_L);

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 4. [R44-J3 Part B · P1] hordeSpecialFx idle cooldown drain & !bright dark-backing gate
  // -------------------------------------------------------------------------
  it('4. [R44-J3 Part B · P1] drains idle hordeSpecialFx bright cooldowns in AshtideScene.update() after 280ms/320ms slot expiry and gates 0x0d1015 dark backings in drawHordeSpecialFx behind bright===true', () => {
    const { scene, s, fxGfx } = createHarness();
    const flashOn100: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.accessibility = flashOn100;

    // 4A. Idle cooldown drain after 280ms splitter expiry (60ms cd remaining) & 320ms volatile expiry (20ms cd remaining)
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerSplitterRupture(270, 360, 16, flashOn100, 3);
    expect(s.hordeSpecialFx.getActiveSplitsView()[0]!.bright).toBe(true);
    // Advance 280ms via real AshtideScene.update (14 frames * 20ms)
    for (let i = 0; i < 14; i += 1) {
      scene.update(100 + i * 20, 20);
    }
    expect(s.hordeSpecialFx.isActive(), 'split slot expired at 280ms').toBe(false);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown(), '60ms bright cooldown remains at 280ms').toBe(true);
    // Advance remaining 60ms while !isActive() via real AshtideScene.update
    for (let i = 0; i < 3; i += 1) {
      scene.update(400 + i * 20, 20);
    }
    expect(s.hordeSpecialFx.hasActiveBrightCooldown(), 'idle update drained remaining 60ms split cooldown').toBe(false);
    s.hordeSpecialFx.triggerSplitterRupture(270, 360, 16, flashOn100, 3);
    expect(s.hordeSpecialFx.getActiveSplitsView()[0]!.bright, 'next split after 340ms is bright').toBe(true);

    // Same proof for 320ms volatile detonation (20ms idle tail)
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerVolatileDetonation(270, 360, 16, flashOn100, 12);
    for (let i = 0; i < 16; i += 1) {
      scene.update(500 + i * 20, 20);
    }
    expect(s.hordeSpecialFx.isActive(), 'volatile slot expired at 320ms').toBe(false);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown(), '20ms bright cooldown remains at 320ms').toBe(true);
    scene.update(840, 20);
    expect(s.hordeSpecialFx.hasActiveBrightCooldown(), 'idle update drained remaining 20ms volatile cooldown').toBe(false);
    s.hordeSpecialFx.triggerVolatileDetonation(270, 360, 16, flashOn100, 12);
    expect(s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]!.bright, 'next volatile after 340ms is bright').toBe(true);

    // 4B. drawHordeSpecialFx dark-backing gate on !bright vs bright over #bc8025 defense-line hazard stripe
    for (const variant of ['acid', 'heat'] as const) {
      s.hordeSpecialFx.reset();
      // Trigger bright #1, advance 220ms, trigger throttled #2, advance 180ms so #1 expires (400ms) and #2 is at impact onset (180ms >= 171ms)!
      s.hordeSpecialFx.triggerSpitterAttack(240, 200, 270, DEFENSE_LINE_Y - 2, flashOn100, variant);
      s.hordeSpecialFx.update(220, flashOn100);
      s.hordeSpecialFx.triggerSpitterAttack(280, 200, 270, DEFENSE_LINE_Y - 2, flashOn100, variant);
      s.hordeSpecialFx.update(180, flashOn100);
      const activeSpits = s.hordeSpecialFx.getActiveSpitsView();
      expect(activeSpits.length, `${variant} spit #1 expired, only throttled #2 remains`).toBe(1);
      expect(activeSpits[0]!.bright).toBe(false);
      expect(activeSpits[0]!.trailAlpha).toBeGreaterThan(0.05);
      expect(activeSpits[0]!.impactAlpha).toBeGreaterThan(0.05);

      fxGfx.clear();
      s.drawHordeSpecialFx(fxGfx, true);
      expect(fxGfx.strokePathCalls).toBe(0);
      expect(
        fxGfx.triangles.filter((t) => t.color === 0x0d1015).length,
        `throttled !bright ${variant} spit (trail + impact) must emit ZERO 0x0d1015 dark-backing tris`,
      ).toBe(0);
      expect(fxGfx.triangles.length, `throttled !bright ${variant} spit draws single unbacked trail (2 tris)`).toBe(2);
      for (const tri of fxGfx.triangles) {
        const bg = unpackHex(SURFACE_HAZARD_STRIPE);
        const dlF = Math.abs(rgbLum(blendFloat(unpackHex(tri.color), tri.alpha, bg)) - rgbLum(bg));
        const dl8 = Math.abs(rgbLum(blend8Bit(unpackHex(tri.color), tri.alpha, bg)) - rgbLum(bg));
        expect(dlF, `throttled ${variant} spit over #bc8025 float |ΔL|=${dlF.toFixed(4)} < 0.09`).toBeLessThan(MAX_THROTTLED_DELTA_L);
        expect(dl8, `throttled ${variant} spit over #bc8025 8-bit |ΔL|=${dl8.toFixed(4)} < 0.09`).toBeLessThan(MAX_THROTTLED_DELTA_L);
      }

      // Contrast: unthrottled bright===true spit keeps full 0x0d1015 dark backing (>= 4.80:1 over #bc8025)
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(240, 200, 270, DEFENSE_LINE_Y - 2, flashOn100, variant);
      s.hordeSpecialFx.update(SPIT_IMPACT_ONSET_MS, flashOn100);
      expect(s.hordeSpecialFx.getActiveSpitsView()[0]!.bright).toBe(true);
      fxGfx.clear();
      s.drawHordeSpecialFx(fxGfx, true);
      const brightDarkTris = fxGfx.triangles.filter((t) => t.color === 0x0d1015);
      // Trail backing (2 tris) + highway-clipped impact ring backing at y=818 (>= 16 tris)
      expect(brightDarkTris.length, `bright ${variant} spit keeps 0x0d1015 trail + impact backing`).toBeGreaterThanOrEqual(18);
      const brightFgTri = fxGfx.triangles.find((t) => t.color !== 0x0d1015)!;
      const hazBgSpit = unpackHex(SURFACE_HAZARD_STRIPE);
      const bkSpitF = blendFloat(unpackHex(0x0d1015), brightDarkTris[0]!.alpha, hazBgSpit);
      const fgSpitF = blendFloat(unpackHex(brightFgTri.color), brightFgTri.alpha, bkSpitF);
      expect(contrastRatio(rgbLum(fgSpitF), rgbLum(bkSpitF))).toBeGreaterThanOrEqual(4.8);
    }

    // Volatile detonation: trigger bright #1, advance 200ms, trigger throttled #2, advance 120ms (#1 expires at 320ms, #2 at 120ms is active & !bright)
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerVolatileDetonation(240, DEFENSE_LINE_Y - 4, 16, flashOn100, 12);
    s.hordeSpecialFx.update(200, flashOn100);
    s.hordeSpecialFx.triggerVolatileDetonation(270, DEFENSE_LINE_Y - 4, 16, flashOn100, 12);
    s.hordeSpecialFx.update(120, flashOn100);
    const activeVols = s.hordeSpecialFx.getActiveVolatileDetonationsView();
    expect(activeVols.length, 'volatile #1 expired, only throttled #2 remains').toBe(1);
    expect(activeVols[0]!.bright).toBe(false);
    fxGfx.clear();
    s.drawHordeSpecialFx(fxGfx, true);
    expect(fxGfx.strokePathCalls).toBe(0);
    expect(
      fxGfx.triangles.filter((t) => t.color === 0x0d1015).length,
      'throttled !bright volatile detonation (outer ring, heat ring, 6 shards) emits ZERO 0x0d1015 dark-backing tris',
    ).toBe(0);
    expect(fxGfx.triangles.length, 'throttled !bright volatile renders single clipped primary ring visibly').toBeGreaterThanOrEqual(16);
    for (const tri of fxGfx.triangles) {
      const bg = unpackHex(SURFACE_HAZARD_STRIPE);
      const dlF = Math.abs(rgbLum(blendFloat(unpackHex(tri.color), tri.alpha, bg)) - rgbLum(bg));
      const dl8 = Math.abs(rgbLum(blend8Bit(unpackHex(tri.color), tri.alpha, bg)) - rgbLum(bg));
      expect(dlF, `throttled volatile over #bc8025 float |ΔL|=${dlF.toFixed(4)} < 0.09`).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(dl8, `throttled volatile over #bc8025 8-bit |ΔL|=${dl8.toFixed(4)} < 0.09`).toBeLessThan(MAX_THROTTLED_DELTA_L);
    }

    // Bright volatile detonation keeps full 0x0d1015 backing (>= 4.80:1 over #bc8025)
    s.hordeSpecialFx.reset();
    s.hordeSpecialFx.triggerVolatileDetonation(270, DEFENSE_LINE_Y - 4, 16, flashOn100, 12);
    fxGfx.clear();
    s.drawHordeSpecialFx(fxGfx, true);
    const brightVolDark = fxGfx.triangles.filter((t) => t.color === 0x0d1015);
    const brightVolFg = fxGfx.triangles.find(
      (t) =>
        t.color === 0xfba83c ||
        t.color === 0xd99226 ||
        t.color === VOLATILE_DETONATE_FLASH_RING_COLOR ||
        t.color === VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
    )!;
    expect(brightVolDark.length).toBeGreaterThanOrEqual(40);
    expect(brightVolDark[0]!.order).toBeLessThan(brightVolFg.order);
    const hazBg = unpackHex(SURFACE_HAZARD_STRIPE);
    const bkF = blendFloat(unpackHex(0x0d1015), brightVolDark[0]!.alpha, hazBg);
    const fgF = blendFloat(unpackHex(brightVolFg.color), brightVolFg.alpha, bkF);
    expect(contrastRatio(rgbLum(fgF), rgbLum(bkF))).toBeGreaterThanOrEqual(4.8);
    expect(
      fxGfx.triangles.some(
        (t) =>
          t.color === 0xd9a838 ||
          t.color === VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR ||
          t.color === VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR,
      ),
    ).toBe(true);

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 5. [R44-J4 · P1] muzzleFlash dark backing + redline Flash-ON lift & non-Boss shielded asher dark casing
  // -------------------------------------------------------------------------
  it('5. [R44-J4 · P1] adds 0x0d1015 dark backing on bright muzzleFlash (none on !bright), lifts redline Flash-ON outerColor monotonically, and gives non-Boss shielded ashers 0x0d1015 dark casing while leaving Boss isWarden untouched', () => {
    const { s, worldGfx, fxGfx } = createHarness();

    // 5A. muzzleFlash bright===true across 8 Flash tiers (normal & redline)
    for (const inRedline of [false, true] as const) {
      const samples: Array<{
        readonly label: string;
        readonly backAlpha: number;
        readonly fgColor: number;
        readonly fgAlpha: number;
      }> = [];

      for (const tier of FLASH_TIERS_8) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        s.muzzleFlash = {
          x: TURRET_X,
          y: DEFENSE_LINE_Y - 1,
          angle: -Math.PI / 2,
          remainingMs: 52,
          totalMs: 52,
          inRedline,
          bright: true,
        };
        worldGfx.clear();
        fxGfx.clear();
        s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
        expect(fxGfx.strokePathCalls).toBe(0);

        const darkTris = fxGfx.triangles.filter((t) => t.color === 0x0d1015);
        expect(darkTris.length, `bright muzzle redline=${inRedline} @ ${tier.label} draws 0x0d1015 backing`).toBeGreaterThanOrEqual(2);
        const muzzleBackT = tier.flashEnabled
          ? inRedline
            ? tier.flashIntensity
            : resolveMonotonicAlphaT(0xd99226, 0xf59e0b, tier.flashIntensity)
          : 0;
        const expectedBackAlpha = 0.88 + 0.02 * muzzleBackT;
        expect(darkTris[0]!.alpha).toBeCloseTo(expectedBackAlpha, 5);

        const expectedFgColor = tier.flashEnabled
          ? inRedline
            ? lerpHex(0xe87a38, 0xff8c3a, tier.flashIntensity)
            : lerpColorMonotonic(0xd99226, 0xf59e0b, tier.flashIntensity)
          : inRedline
            ? 0xe87a38
            : 0xd99226;
        if (inRedline && tier.flashEnabled) {
          expect(fxGfx.triangles.some((t) => t.color === 0xff6b2b), 'no legacy raw 0xff6b2b on Flash-ON redline').toBe(false);
        }
        const fgTris = fxGfx.triangles.filter((t) => t.color === expectedFgColor);
        expect(fgTris.length, `bright muzzle fg 0x${expectedFgColor.toString(16)} @ ${tier.label}`).toBeGreaterThanOrEqual(2);
        expect(darkTris[0]!.order, 'dark backing drawn strictly BEFORE foreground').toBeLessThan(fgTris[0]!.order);

        // Verify +2px geometric pad of backing beyond foreground bbox
        const bbox = (arr: readonly RecordedTri[]) => ({
          minX: Math.min(...arr.flatMap((t) => [t.x0, t.x1, t.x2])),
          maxX: Math.max(...arr.flatMap((t) => [t.x0, t.x1, t.x2])),
          minY: Math.min(...arr.flatMap((t) => [t.y0, t.y1, t.y2])),
          maxY: Math.max(...arr.flatMap((t) => [t.y0, t.y1, t.y2])),
        });
        const dkBox = bbox(darkTris);
        const fgBox = bbox(fgTris);
        expect(dkBox.minX).toBeLessThanOrEqual(fgBox.minX - 1.9);
        expect(dkBox.maxX).toBeGreaterThanOrEqual(fgBox.maxX + 1.9);
        expect(dkBox.minY).toBeLessThanOrEqual(fgBox.minY - 1.9);
        expect(dkBox.maxY).toBeGreaterThanOrEqual(fgBox.maxY + 1.9);

        samples.push({
          label: tier.label,
          backAlpha: darkTris[0]!.alpha,
          fgColor: fgTris[0]!.color,
          fgAlpha: fgTris[0]!.alpha,
        });
      }

      // Check CR >= 3.2:1 over #bc8025 AND #181c23..#333845 + 0/1/2x Bulwark + 8-tier float & 8-bit monotonicity
      for (const surf of [...SURFACES_5, { label: '#bc8025', hex: SURFACE_HAZARD_STRIPE }]) {
        const isDark = surf.hex !== SURFACE_HAZARD_STRIPE;
        const layerList = isDark ? AURA_LAYERS : ([{ label: 'bare', count: 0 as const }] as const);
        for (const phase of auraPhases) {
          for (const layer of layerList) {
            let prevF = -1;
            let prev8 = -1;
            for (let i = 0; i < FLASH_TIERS_8.length; i += 1) {
              const sm = samples[i]!;
              const bg = layer.count > 0
                ? resolveAuraBg(surf.hex, phase.tones[i]!, layer.count)
                : { f: unpackHex(surf.hex), b8: unpackHex(surf.hex) };
              const bkF = blendFloat(unpackHex(0x0d1015), sm.backAlpha, bg.f);
              const bk8 = blend8Bit(unpackHex(0x0d1015), sm.backAlpha, bg.b8);
              const outF = blendFloat(unpackHex(sm.fgColor), sm.fgAlpha, bkF);
              const out8 = blend8Bit(unpackHex(sm.fgColor), sm.fgAlpha, bk8);
              const crF = contrastRatio(rgbLum(outF), rgbLum(bkF));
              const cr8 = contrastRatio(rgbLum(out8), rgbLum(bk8));
              expect(
                crF,
                `muzzle redline=${inRedline} [${sm.label}] over ${surf.label}+${layer.label} float CR=${crF.toFixed(3)} >= 3.2`,
              ).toBeGreaterThanOrEqual(3.2);
              expect(
                cr8,
                `muzzle redline=${inRedline} [${sm.label}] over ${surf.label}+${layer.label} 8-bit CR=${cr8.toFixed(3)} >= 3.2`,
              ).toBeGreaterThanOrEqual(3.2);
              if (surf.hex === SURFACE_HAZARD_STRIPE) {
                expect(contrastRatio(rgbLum(bkF), rgbLum(bg.f))).toBeGreaterThanOrEqual(3.2);
              }
              if (prevF >= 0) {
                expect(rgbLum(outF)).toBeGreaterThanOrEqual(prevF - 1e-12);
                expect(rgbLum(out8)).toBeGreaterThanOrEqual(prev8 - 1e-12);
              }
              prevF = rgbLum(outF);
              prev8 = rgbLum(out8);
            }
          }
        }
      }

      // CRITICAL: Throttled !muzzleFlash.bright MUST NOT draw any 0x0d1015 dark backing & stays ΔL < 0.085 over ALL surfaces incl #bc8025
      for (const flashEnabled of [true, false]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity: flashEnabled ? 1.0 : 0 };
        s.muzzleFlash = {
          x: TURRET_X,
          y: DEFENSE_LINE_Y - 1,
          angle: -Math.PI / 2,
          remainingMs: 52,
          totalMs: 52,
          inRedline,
          bright: false,
        };
        worldGfx.clear();
        fxGfx.clear();
        s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
        expect(
          fxGfx.triangles.filter((t) => t.color === 0x0d1015).length,
          `throttled !bright muzzle redline=${inRedline} flash=${flashEnabled} emits ZERO dark backing`,
        ).toBe(0);
        const emberCol = inRedline ? 0xe87a38 : 0xd99226;
        const emberTris = fxGfx.triangles.filter((t) => t.color === emberCol);
        expect(emberTris.length, '10-gon convex fan ember disk = 8 tris').toBe(8);
        expect(emberTris[0]!.alpha).toBeCloseTo(0.14, 5);
        for (const bgSurf of turretStrobeBgs) {
          const dlF = Math.abs(rgbLum(blendFloat(unpackHex(emberCol), emberTris[0]!.alpha, bgSurf.f)) - rgbLum(bgSurf.f));
          const dl8 = Math.abs(rgbLum(blend8Bit(unpackHex(emberCol), emberTris[0]!.alpha, bgSurf.b8)) - rgbLum(bgSurf.b8));
          expect(dlF, `throttled muzzle over ${bgSurf.label} float ΔL=${dlF.toFixed(4)} < 0.085`).toBeLessThan(0.085);
          expect(dl8, `throttled muzzle over ${bgSurf.label} 8-bit ΔL=${dl8.toFixed(4)} < 0.085`).toBeLessThan(0.085);
        }
      }
    }

    // 5B. Non-Boss shielded asher dark casing (0x0d1015 @ 0.78/0.82, width 4.6) vs Boss isWarden untouched (0x38bdf8 @ 0.22/0.30)
    const nonBossShielded = makeAsher({ id: 4410, isBoss: false, archetype: 'armored', shield: 100, maxShield: 100 });
    const shieldSamples: Array<{ label: string; backA: number; rimC: number; rimA: number }> = [];
    for (const tier of FLASH_TIERS_8) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
      worldGfx.clear();
      s.drawAsher(worldGfx, nonBossShielded, 270, 360, 1, 'standard', true);
      expect(worldGfx.strokePathCalls).toBe(0);

      // Zero translucent 0x38bdf8 outer halo on non-Boss
      expect(
        worldGfx.triangles.some((t) => t.color === 0x38bdf8),
        `non-Boss shielded asher @ ${tier.label} must NOT draw legacy 0x38bdf8 halo`,
      ).toBe(false);

      const expectedBackAlpha = tier.flashEnabled ? 0.82 : 0.78;
      const casingTris = worldGfx.triangles.filter(
        (t) => t.color === 0x0d1015 && Math.abs(t.alpha - expectedBackAlpha) < 1e-4,
      );
      const rimCol = tier.flashEnabled ? 0x7dd3fc : 0x5ea3cc;
      const rimAlpha = tier.flashEnabled ? 0.96 : 0.92;
      const rimTris = worldGfx.triangles.filter(
        (t) => t.color === rimCol && Math.abs(t.alpha - rimAlpha) < 1e-4,
      );
      expect(casingTris.length, `non-Boss 6-seg dark casing = 12 tris @ ${tier.label}`).toBe(12);
      expect(rimTris.length, `non-Boss 6-seg shield rim = 12 tris @ ${tier.label}`).toBe(12);
      expect(casingTris[0]!.order).toBeLessThan(rimTris[0]!.order);

      // Verify casing quad width ~ 4.6px
      const t0 = casingTris[0]!;
      const t1 = casingTris[1]!;
      const edgeW = Math.min(
        Math.hypot(t0.x2 - t0.x1, t0.y2 - t0.y1),
        Math.hypot(t1.x2 - t1.x1, t1.y2 - t1.y1),
      );
      expect(edgeW).toBeCloseTo(4.6, 1);

      shieldSamples.push({ label: tier.label, backA: expectedBackAlpha, rimC: rimCol, rimA: rimAlpha });
    }
    for (const phase of auraPhases) {
      for (const surf of SURFACES_5) {
        for (const layer of AURA_LAYERS) {
          let prevF = -1;
          let prev8 = -1;
          for (let i = 0; i < FLASH_TIERS_8.length; i += 1) {
            const sm = shieldSamples[i]!;
            const bg = resolveAuraBg(surf.hex, phase.tones[i]!, layer.count);
            const bkF = blendFloat(unpackHex(0x0d1015), sm.backA, bg.f);
            const bk8 = blend8Bit(unpackHex(0x0d1015), sm.backA, bg.b8);
            const outF = blendFloat(unpackHex(sm.rimC), sm.rimA, bkF);
            const out8 = blend8Bit(unpackHex(sm.rimC), sm.rimA, bk8);
            expect(contrastRatio(rgbLum(outF), rgbLum(bkF))).toBeGreaterThanOrEqual(4.88);
            expect(contrastRatio(rgbLum(out8), rgbLum(bk8))).toBeGreaterThanOrEqual(4.88);
            if (prevF >= 0) {
              expect(rgbLum(outF)).toBeGreaterThanOrEqual(prevF - 1e-12);
              expect(rgbLum(out8)).toBeGreaterThanOrEqual(prev8 - 1e-12);
            }
            prevF = rgbLum(outF);
            prev8 = rgbLum(out8);
          }
        }
      }
    }

    // Boss isWarden MUST remain 100% untouched (keeps 0x38bdf8 @ 0.22 / 0.30 outer halo)
    const bossShielded = makeAsher({
      id: 4411,
      kind: 'tidebringer-ironspine',
      archetype: 'warden',
      isBoss: true,
      tidebringerId: 'tidebringer-ironspine',
      radius: 42,
      hp: 2000,
      maxHp: 2000,
      shield: 400,
      maxShield: 400,
    });
    for (const [flashEnabled, expectedHaloA] of [
      [false, 0.22],
      [true, 0.3],
    ] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity: flashEnabled ? 1 : 0 };
      worldGfx.clear();
      s.drawAsher(worldGfx, bossShielded, 270, 300, 1, 'elite', true);
      const bossHaloTris = worldGfx.triangles.filter(
        (t) => t.color === 0x38bdf8 && Math.abs(t.alpha - expectedHaloA) < 1e-4,
      );
      expect(bossHaloTris.length, `Boss isWarden keeps 0x38bdf8 @ ${expectedHaloA} untouched`).toBe(20);
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 6. [R44-J5 Scene Part · P1] Non-Boss swarm_tempo_surge rim & enemy overhead shield bar rim
  // -------------------------------------------------------------------------
  it('6. [R44-J5 Scene Part · P1] lifts non-Boss swarm_tempo_surge rim (0xf2a824->0xfbbf24 @ 0.86..0.96, channel-monotonic) and enemy overhead shield bar rim (0x7dd3fc @ 0.94) to >= 3.10:1 over 0/1/2x Bulwark while keeping Boss lunge_surge untouched', () => {
    const { s, worldGfx } = createHarness();
    const grunt = makeAsher({ id: 4420, kind: 'crawler', archetype: 'crawler', radius: 14, shield: 0, maxShield: 0 });
    s.activeLaw2TempoSurge = true;

    for (const lodTier of ['standard', 'swarm_lod'] as const) {
      const samples: Array<{ label: string; color: number; alpha: number }> = [];
      for (const tier of FLASH_TIERS_8) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
        worldGfx.clear();
        s.drawAsher(worldGfx, grunt, 270, 360, lodTier === 'swarm_lod' ? 80 : 1, lodTier, true);
        expect(worldGfx.strokePathCalls).toBe(0);

        const expectedColor = tier.flashEnabled ? lerpHex(0xf2a824, 0xfbbf24, tier.flashIntensity) : 0xf2a824;
        const expectedAlpha = 0.86 + 0.1 * (tier.flashEnabled ? tier.flashIntensity : 0);
        const lawTris = worldGfx.triangles.filter(
          (t) => t.color === expectedColor && Math.abs(t.alpha - expectedAlpha) < 1e-4,
        );
        expect(
          lawTris.length,
          `swarm_tempo_surge (${lodTier}) @ ${tier.label} emits 0x${expectedColor.toString(16)} @ ${expectedAlpha.toFixed(3)}`,
        ).toBeGreaterThanOrEqual(4);
        samples.push({ label: tier.label, color: lawTris[0]!.color, alpha: lawTris[0]!.alpha });
      }

      // Strict RGB channel-monotonicity: steady 0xf2a824 <= peak 0xfbbf24 across all 3 channels
      const [r0, g0, b0] = unpackHex(samples[0]!.color);
      const [r1, g1, b1] = unpackHex(samples[samples.length - 1]!.color);
      expect(r0).toBeLessThanOrEqual(r1);
      expect(g0).toBeLessThanOrEqual(g1);
      expect(b0).toBeLessThanOrEqual(b1);

      for (const phase of auraPhases) {
        for (const surf of SURFACES_5) {
          for (const layer of AURA_LAYERS) {
            let prevF = -1;
            let prev8 = -1;
            for (let i = 0; i < FLASH_TIERS_8.length; i += 1) {
              const sm = samples[i]!;
              const bg = resolveAuraBg(surf.hex, phase.tones[i]!, layer.count);
              const outF = blendFloat(unpackHex(sm.color), sm.alpha, bg.f);
              const out8 = blend8Bit(unpackHex(sm.color), sm.alpha, bg.b8);
              expect(contrastRatio(rgbLum(outF), rgbLum(bg.f))).toBeGreaterThanOrEqual(3.1);
              expect(contrastRatio(rgbLum(out8), rgbLum(bg.b8))).toBeGreaterThanOrEqual(3.1);
              if (prevF >= 0) {
                expect(rgbLum(outF)).toBeGreaterThanOrEqual(prevF - 1e-12);
                expect(rgbLum(out8)).toBeGreaterThanOrEqual(prev8 - 1e-12);
              }
              prevF = rgbLum(outF);
              prev8 = rgbLum(out8);
            }
          }
        }
      }
    }
    s.activeLaw2TempoSurge = false;

    // Boss lunge_surge at line 18401 MUST stay untouched (Flash-OFF 0xd99226 @ 0.68)
    const surgingBoss = makeAsher({
      id: 4421,
      kind: 'tidebringer-ironspine',
      archetype: 'warden',
      isBoss: true,
      tidebringerId: 'tidebringer-ironspine',
      radius: 42,
      hp: 2000,
      maxHp: 2000,
      shield: 0,
      maxShield: 0,
      surgeTicksLeft: 30,
    });
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    worldGfx.clear();
    s.drawAsher(worldGfx, surgingBoss, 270, 300, 1, 'elite', true);
    expect(
      worldGfx.fillRects.some((r) => r.color === 0xf4ad48 && Math.abs(r.alpha - 0.88) < 1e-4) ||
        worldGfx.triangles.some((t) => t.color === 0xf4ad48 && Math.abs(t.alpha - 0.88) < 1e-4),
      'Boss isWarden lunge_surge matches Commit #43 [R44-J5 Boss] 0xf4ad48 @ 0.88',
    ).toBe(true);

    // 6B. Enemy overhead shield bar outer rim (35D-Vis 7becc3e: Flash-OFF 0x5ea3cc @ 0.92 -> Flash-ON 0x7dd3fc @ 1.0, dark-backed by 0x0d1015 @ 0.84, >= 3.05:1 over 0/1/2x Bulwark & strictly Flash-monotonic)
    const shieldedEnemy = makeAsher({ id: 4422, isBoss: false, shield: 80, maxShield: 120, hp: 120, maxHp: 180 });
    const rimSamples: Array<{ label: string; color: number; alpha: number }> = [];
    for (const tier of FLASH_TIERS_8) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
      worldGfx.clear();
      s.drawAsher(worldGfx, shieldedEnemy, 270, 360, 1, 'standard', true);
      const effFlash = tier.flashEnabled ? tier.flashIntensity : 0;
      const expectedRimColor = effFlash > 0 ? lerpHex(0x5ea3cc, 0x7dd3fc, effFlash) : 0x5ea3cc;
      const expectedRimAlpha = 0.92 + 0.08 * effFlash;
      const rimRect = worldGfx.fillRects.find(
        (rc) =>
          rc.color === expectedRimColor &&
          Math.abs(rc.alpha - expectedRimAlpha) < 1e-4 &&
          Math.abs(rc.h - 6) < 0.05,
      );
      expect(
        rimRect,
        `enemy overhead shield bar outer rim @ ${tier.label} renders 0x${expectedRimColor.toString(16)} @ ${expectedRimAlpha.toFixed(2)}`,
      ).toBeDefined();
      const hasDarkBacking =
        worldGfx.triangles.some((t) => t.color === 0x0d1015 && Math.abs(t.alpha - 0.84) < 1e-4) ||
        worldGfx.fillRects.some((rc) => rc.color === 0x0d1015 && Math.abs(rc.alpha - 0.84) < 1e-4);
      expect(hasDarkBacking, `enemy overhead shield bar @ ${tier.label} includes 0x0d1015 @ 0.84 dark backing`).toBe(true);
      if (!tier.flashEnabled) {
        expect(
          worldGfx.fillRects.some((rc) => rc.color === 0x5ea3cc && Math.abs(rc.alpha - 0.85) < 1e-4),
          'legacy 0x5ea3cc @ 0.85 shield bar rim removed',
        ).toBe(false);
        expect(rgbLum(unpackHex(rimRect!.color)), 'Flash-OFF shield bar rim L <= 0.55').toBeLessThanOrEqual(0.55);
      }
      rimSamples.push({ label: tier.label, color: rimRect!.color, alpha: rimRect!.alpha });
    }
    const shieldBkRgb = unpackHex(0x0d1015);
    for (const phase of auraPhases) {
      for (const surf of SURFACES_5) {
        for (const layer of AURA_LAYERS) {
          let prevF = -1;
          let prev8 = -1;
          for (let i = 0; i < FLASH_TIERS_8.length; i += 1) {
            const sm = rimSamples[i]!;
            const bg = resolveAuraBg(surf.hex, phase.tones[i]!, layer.count);
            const effBgF = blendFloat(shieldBkRgb, 0.84, bg.f);
            const effBg8 = blend8Bit(shieldBkRgb, 0.84, bg.b8);
            const outF = blendFloat(unpackHex(sm.color), sm.alpha, effBgF);
            const out8 = blend8Bit(unpackHex(sm.color), sm.alpha, effBg8);
            expect(contrastRatio(rgbLum(outF), rgbLum(effBgF))).toBeGreaterThanOrEqual(3.05);
            expect(contrastRatio(rgbLum(out8), rgbLum(effBg8))).toBeGreaterThanOrEqual(3.05);
            if (prevF >= 0) {
              expect(rgbLum(outF)).toBeGreaterThanOrEqual(prevF - 1e-12);
              expect(rgbLum(out8)).toBeGreaterThanOrEqual(prev8 - 1e-12);
            }
            prevF = rgbLum(outF);
            prev8 = rgbLum(out8);
          }
          expect(prevF).toBeGreaterThan(
            rgbLum(
              blendFloat(
                unpackHex(rimSamples[0]!.color),
                rimSamples[0]!.alpha,
                blendFloat(shieldBkRgb, 0.84, resolveAuraBg(surf.hex, phase.tones[0]!, layer.count).f),
              ),
            ),
          );
        }
      }
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 7. [R44-J6 Scene Part · P2] Volatile core dark backing disk radius (coreBaseR + 2.6 > coreBaseR + 2.35)
  // -------------------------------------------------------------------------
  it('7. [R44-J6 Scene Part · P2] widens non-Boss volatile core dark backing disk radius to coreBaseR + 2.6 so the coreBaseR + 2.35 outer ring sits 100% inside the dark backing disk', () => {
    const { s, worldGfx } = createHarness();
    const volatileAsher = makeAsher({
      id: 4430,
      kind: 'cinder-dart',
      archetype: 'sprinter',
      radius: 16,
      hp: 80,
      maxHp: 80,
      shield: 0,
      maxShield: 0,
      selfDestructOnAttack: true,
    });

    for (const tier of [FLASH_TIERS_8[0]!, FLASH_TIERS_8[7]!] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: tier.flashEnabled, flashIntensity: tier.flashIntensity };
      s.visualTimeMs = 0;
      worldGfx.clear();
      s.drawAsher(worldGfx, volatileAsher, 270, 360, 1, 'standard', true);
      expect(worldGfx.strokePathCalls).toBe(0);

      const vTone = fillVolatileCoreVisualTone(
        createVolatileCoreToneScratch(),
        tier.flashEnabled,
        tier.flashIntensity,
        0,
      );
      const coreBaseR = Math.max(3.6, volatileAsher.radius * 0.36) * vTone.pulseScale;
      const expectedBackR = coreBaseR + 2.6;
      const expectedRingOuterEdgeR = coreBaseR + 1.6 + 1.5 * 0.5; // coreBaseR + 2.35

      const backTris = worldGfx.triangles.filter(
        (t) => t.color === 0x1b1412 && Math.abs(t.alpha - 0.94) < 1e-4,
      );
      expect(backTris.length, `volatile 8-gon convex fan dark backing disk = 6 tris @ ${tier.label}`).toBe(6);

      // Compute exact octagon center from bounding box midpoint and max vertex radius
      const backXs = backTris.flatMap((t) => [t.x0, t.x1, t.x2]);
      const backYs = backTris.flatMap((t) => [t.y0, t.y1, t.y2]);
      const centerX = (Math.min(...backXs) + Math.max(...backXs)) * 0.5;
      const centerY = (Math.min(...backYs) + Math.max(...backYs)) * 0.5;
      let maxBackR = 0;
      for (const t of backTris) {
        maxBackR = Math.max(
          maxBackR,
          Math.hypot(t.x0 - centerX, t.y0 - centerY),
          Math.hypot(t.x1 - centerX, t.y1 - centerY),
          Math.hypot(t.x2 - centerX, t.y2 - centerY),
        );
      }

      const outerRingTris = worldGfx.triangles.filter(
        (t) => t.color === vTone.outerColor && Math.abs(t.alpha - vTone.outerAlpha) < 1e-4,
      );
      let maxRingR = 0;
      for (const t of outerRingTris) {
        maxRingR = Math.max(
          maxRingR,
          Math.hypot(t.x0 - centerX, t.y0 - centerY),
          Math.hypot(t.x1 - centerX, t.y1 - centerY),
          Math.hypot(t.x2 - centerX, t.y2 - centerY),
        );
      }

      expect(backTris[0]!.order).toBeLessThan(outerRingTris[0]!.order);
      expect(maxBackR, `backing radius ${maxBackR.toFixed(3)} == coreBaseR + 2.6`).toBeCloseTo(expectedBackR, 2);
      expect(maxRingR, `outer ring outer edge ${maxRingR.toFixed(3)} == coreBaseR + 2.35`).toBeCloseTo(expectedRingOuterEdgeR, 2);
      expect(maxBackR, 'dark backing radius strictly exceeds outer ring outer edge').toBeGreaterThan(maxRingR);
    }

    s.events.emit('shutdown');
  });
});
