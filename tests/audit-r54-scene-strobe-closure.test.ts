import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  type AccessibilitySettings,
  type BossDeathFxController,
  type BossPresentationController,
  type BulwarkAuraTone,
  type GraphicsLike,
  type KillClusterOutput,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  type Asher,
  type Projectile,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import type { CameraShakeController } from '../src/game/cameraShake.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 SC 2.3.1 & SC 1.4.11 Exact Float & 8-Bit Compositing Helpers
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

function contrastRatioRgb(a: RgbTuple, b: RgbTuple): number {
  const la = rgbLum(a);
  const lb = rgbLum(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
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

interface RecordedFillStyle {
  readonly order: number;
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

class R54RecordingGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public fillStyles: RecordedFillStyle[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.fillStyles.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    return this;
  }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyles.push({ order: this.opSeq++, color, alpha });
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

interface ParticleSlot {
  active: boolean;
  kind: 'spark' | 'shard' | 'steam';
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
  bright: boolean;
}

interface ChainSweepSlot {
  active: boolean;
  tier: 'sweep' | 'collapse';
  x: number;
  y: number;
  spanRadius: number;
  ringAlpha: number;
  bright: boolean;
  pointCount: number;
  xs: Float64Array;
  ys: Float64Array;
  elapsedMs: number;
  lifeMs: number;
}

interface AegisDeflectedBoltSlot {
  active: boolean;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  elapsedMs: number;
  durationMs: number;
  bright: boolean;
}

interface R54SceneAccess {
  sim: SimState;
  worldGfx: R54RecordingGraphics;
  fxGfx: R54RecordingGraphics;
  hudGfx: R54RecordingGraphics;
  accessibility: AccessibilitySettings;
  cameraShake: CameraShakeController;
  bossDeathFx: BossDeathFxController;
  bossPresentation: BossPresentationController;
  lastUpdateClockMs: number;
  heavyFireShakeCooldownMs: number;
  overheatMisfireCooldownMs: number;
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  hitImpactRingBrightCooldownMs: number;
  chainSweepBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  sparkBrightBurstTick: number;
  sparkBrightBurstState: boolean;
  aegisDeflectedBoltBrightCooldownMs: number;
  aegisDeflectedBolts: AegisDeflectedBoltSlot[];
  aegisDeflectedBoltActiveCount: number;
  particles: ParticleSlot[];
  impactRings: ImpactRingSlot[];
  chainSweeps: ChainSweepSlot[];
  muzzleFlash: { remainingMs: number };
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  aimX: number;
  aimY: number;
  renderInterp: { snap: (sim: SimState) => void };
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
  ) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  acquireSparkBright: (tick: number) => boolean;
  canEmitBrightSpark: (tick: number) => boolean;
  spawnAegisDeflectedBolt: (
    startX: number,
    startY: number,
    targetX: number,
    targetY: number,
  ) => boolean;
  updateAegisDeflectedBolts: (dtMs: number) => void;
  drawAegisDeflectedBolts: (fx: R54RecordingGraphics, flashVisible: boolean) => void;
  spawnImpactRing: (
    x: number,
    y: number,
    startRadius: number,
    endRadius: number,
    color: number,
    lifeMs: number,
    alpha?: number,
    bright?: boolean,
  ) => void;
  spawnChainSweep: (cluster: KillClusterOutput) => void;
  renderWorld: (alpha?: number) => void;
  resetTransientWorldFxPools: () => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createHarness(): {
  readonly scene: AshtideScene;
  readonly s: R54SceneAccess;
  readonly worldGfx: R54RecordingGraphics;
  readonly fxGfx: R54RecordingGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R54SceneAccess;
  const worldGfx = new R54RecordingGraphics();
  const fxGfx = new R54RecordingGraphics();
  const hudGfx = new R54RecordingGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.tideState.pendingSpawns = [];
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.muzzleFlash.remainingMs = 0;
  s.aimX = TURRET_X;
  s.aimY = 180;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.renderInterp.snap(s.sim);
  return { scene, s, worldGfx, fxGfx };
}

function makeStationaryBoss(id: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'ash-colossus',
    name: '焚脊巨像',
    archetype: 'armored',
    isBoss: true,
    formIndex: 1,
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 32,
    hp: 9000,
    maxHp: 9000,
    shield: 0,
    maxShield: 0,
    armor: 12,
    hardness: 0.4,
    speed: 0,
    contactDamage: 30,
    reward: 250,
    hitFlashMs: 0,
  };
}

function makeKillCluster(x: number, y: number): KillClusterOutput {
  return {
    tier: 'collapse',
    count: 5,
    x,
    y,
    spanRadius: 48,
    angle: -Math.PI / 2,
    hasCrit: true,
    isBoss: false,
    particleBudget: 12,
    ringCount: 1,
    ringRadius: 54,
    ringAlpha: 0.56,
    colorHex: 0xf59e0b,
    shakePower: 0,
    calloutText: null,
    chainPointCount: 3,
    chainPointsX: [x - 36, x, x + 36, 0, 0, 0],
    chainPointsY: [y - 12, y + 6, y - 8, 0, 0, 0],
  };
}

function makeRapidStreamProjectile(
  id: number,
  x: number,
  y: number,
  overrides: Partial<Projectile> = {},
): Projectile {
  return {
    id,
    x,
    y,
    prevX: x,
    prevY: y + 10,
    vx: 0,
    vy: -620,
    radius: 5,
    damage: 18,
    baseDamage: 18,
    isCrit: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 60,
    delivery: 'rapid_stream',
    weaponId: 'ashrain',
    inRedline: false,
    isDeployableShot: false,
    ...overrides,
  };
}

describe('R54 Scene Anti-Strobe & Inline Rapid-Stream Contrast Closure', () => {
  const allAuditBgs = buildAllAuditBackgrounds();

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // -------------------------------------------------------------------------
  // 1. [R54-D1 · P0] aegisDeflectedBolts Hard-Cap Active !bright <= 2
  // -------------------------------------------------------------------------
  it('1. [R54-D1 · P0] caps concurrent active !bright aegisDeflectedBolts <= 2, evicts oldest !bright without touching bright slots, and keeps 5-spit burst |ΔL| < 0.09', () => {
    const { s, fxGfx } = createHarness();
    try {
      s.resetTransientWorldFxPools();

      // Spawn 1 bright bolt (arms 340ms cooldown) then 5 staggered !bright bolts (16ms apart)
      expect(s.spawnAegisDeflectedBolt(180, 380, 270, DEFENSE_LINE_Y)).toBe(true);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(340);

      const staggeredStartXs = [210, 230, 250, 270, 290] as const;
      for (let i = 0; i < staggeredStartXs.length; i += 1) {
        s.updateVisualEffects(16, 16, 0, 16);
        expect(s.spawnAegisDeflectedBolt(staggeredStartXs[i]!, 420, 270, DEFENSE_LINE_Y)).toBe(true);

        const activeSlots = s.aegisDeflectedBolts.filter((b) => b.active);
        const activeBright = activeSlots.filter((b) => b.bright === true);
        const activeThrottled = activeSlots.filter((b) => b.bright === false);

        expect(activeBright.length, `bright bolt preserved at step ${i}`).toBe(1);
        expect(activeBright[0]!.startX, 'original bright bolt never evicted').toBe(180);
        expect(
          activeThrottled.length,
          `concurrent active !bright aegisDeflectedBolts capped <= 2 at step ${i}`,
        ).toBeLessThanOrEqual(2);
        expect(s.aegisDeflectedBoltActiveCount).toBe(activeSlots.length);
      }

      // Newest 2 staggered !bright bolts (270 and 290) survived while older !bright bolts were evicted
      const survivingThrottledXs = s.aegisDeflectedBolts
        .filter((b) => b.active && b.bright === false)
        .map((b) => b.startX)
        .sort((a, b) => a - b);
      expect(survivingThrottledXs).toEqual([270, 290]);

      // Pure 5-spit co-located !bright burst (cooldown armed) -> raster audit |ΔL| < 0.09
      s.resetTransientWorldFxPools();
      for (const b of s.aegisDeflectedBolts) {
        b.active = false;
        b.elapsedMs = 0;
        b.bright = true;
      }
      s.aegisDeflectedBoltActiveCount = 0;
      s.aegisDeflectedBoltBrightCooldownMs = 300;
      for (let k = 0; k < 5; k += 1) {
        s.spawnAegisDeflectedBolt(270, 420, 270, DEFENSE_LINE_Y);
      }
      const burstThrottled = s.aegisDeflectedBolts.filter((b) => b.active && b.bright === false);
      expect(burstThrottled.length, '5 same-tick !bright deflected bolts cap to exact 2').toBe(2);
      expect(s.aegisDeflectedBoltActiveCount).toBe(2);

      for (const elapsedMs of [20, 120, 175, 240] as const) {
        for (const b of burstThrottled) {
          b.elapsedMs = elapsedMs;
        }
        fxGfx.clear();
        s.drawAegisDeflectedBolts(fxGfx, true);
        expect(fxGfx.strokePathCalls).toBe(0);
        const raster = measureMaxRasterDeltaL(fxGfx.triangles, allAuditBgs, 0.5);
        expect(raster.maxLayers, `5-spit !bright burst layers <= 2 at t=${elapsedMs}ms`).toBeLessThanOrEqual(2);
        expect(
          raster.maxFloat,
          `5-spit !bright burst float |ΔL|=${raster.maxFloat.toFixed(4)} (${raster.worstLabel}) < 0.09`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
        expect(
          raster.max8Bit,
          `5-spit !bright burst 8-bit |ΔL|=${raster.max8Bit.toFixed(4)} (${raster.worstLabel}) < 0.09`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  // -------------------------------------------------------------------------
  // 2. [R54-D1 · P0] + [R53-P2-7] impactRings Hard-Cap Active !bright <= 2
  // -------------------------------------------------------------------------
  it('2. [R54-D1 + R53-P2-7] caps concurrent active !bright impactRings <= 2 across 5-pellet redline scatter & staggered bursts, preserves bright rings, and holds |ΔL| < 0.09', () => {
    const { s, fxGfx } = createHarness();
    try {
      // 2A. Exact R53-P2-7 scenario: sparkBright open (cap=7) while hitImpactRingBrightCooldownMs > 0
      s.resetTransientWorldFxPools();
      s.sparkBrightCooldownMs = 0;
      s.hitImpactRingBrightCooldownMs = 200;
      s.sim.tick = 50;
      s.sim.turret.overheated = false;
      s.sim.turret.inRedlineZone = true;

      const fivePelletRedlineHits: SimEvent[] = [];
      for (let i = 0; i < 5; i += 1) {
        fivePelletRedlineHits.push({
          type: 'hit',
          tick: 50,
          targetId: 500 + i,
          x: 270,
          y: 420,
          damage: 28,
          hpDamage: 28,
          shieldDamage: 0,
          armorMitigated: 0,
          hardness: 0.2,
          flashMs: 55,
          isCrit: true,
          angle: -Math.PI / 2,
          piercedCount: 0,
        });
      }
      s.consumeSimEvents(fivePelletRedlineHits);

      const scatterThrottledRings = s.impactRings.filter((r) => r.active && r.bright === false);
      expect(
        scatterThrottledRings.length,
        '5-pellet same-tick redline scatter with !ringBright caps active !bright rings to <= 2',
      ).toBe(2);

      // Raster-audit the co-located !bright impact rings (clear particles so ring geometry is isolated)
      for (const p of s.particles) p.active = false;
      fxGfx.clear();
      s.renderWorld(1);
      expect(fxGfx.strokePathCalls).toBe(0);
      const ringTris = fxGfx.triangles.filter((t) => t.color === 0xd4a56a);
      const ringRaster = measureMaxRasterDeltaL(ringTris, allAuditBgs, 0.5);
      expect(ringRaster.maxLayers, 'co-located !bright impactRings max 2x overlap').toBeLessThanOrEqual(2);
      expect(
        ringRaster.maxFloat,
        `5-pellet !bright impactRings float |ΔL|=${ringRaster.maxFloat.toFixed(4)} (${ringRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        ringRaster.max8Bit,
        `5-pellet !bright impactRings 8-bit |ΔL|=${ringRaster.max8Bit.toFixed(4)} (${ringRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);

      // 2B. Bright ring preservation + oldest !bright eviction across staggered spawns
      s.resetTransientWorldFxPools();
      s.spawnImpactRing(180, 320, 8, 40, 0xfbbf24, 260, 0.85, true);
      const staggeredXs = [210, 230, 250, 270, 290] as const;
      for (let i = 0; i < staggeredXs.length; i += 1) {
        s.updateVisualEffects(16, 16, 0, 16);
        s.spawnImpactRing(staggeredXs[i]!, 420, 6, 26, 0xff6b2b, 180, 0.72, false);
        const activeBright = s.impactRings.filter((r) => r.active && r.bright === true);
        const activeThrottled = s.impactRings.filter((r) => r.active && r.bright === false);
        expect(activeBright.length, `bright impactRing preserved at step ${i}`).toBe(1);
        expect(activeBright[0]!.x).toBe(180);
        expect(activeThrottled.length, `active !bright impactRings <= 2 at step ${i}`).toBeLessThanOrEqual(2);
      }
      const survivingXs = s.impactRings
        .filter((r) => r.active && r.bright === false)
        .map((r) => r.x)
        .sort((a, b) => a - b);
      expect(survivingXs, 'oldest !bright impactRings evicted; newest 2 survive').toEqual([270, 290]);
    } finally {
      s.events.emit('shutdown');
    }
  });

  // -------------------------------------------------------------------------
  // 3. [R54-D1 · P0] + [R53-P1-3] chainSweeps Hard-Cap Active !bright <= 2
  // -------------------------------------------------------------------------
  it('3. [R54-D1 + R53-P1-3] caps concurrent active !bright chainSweeps <= 2, preserves bright sweep, evicts oldest !bright, and keeps 5-sweep burst |ΔL| < 0.09', () => {
    const { s, fxGfx } = createHarness();
    try {
      s.resetTransientWorldFxPools();
      s.chainSweepBrightCooldownMs = 0;

      // 1 bright sweep (arms 340ms cooldown) + 5 staggered !bright sweeps (20ms apart)
      s.spawnChainSweep(makeKillCluster(180, 360));
      expect(s.chainSweepBrightCooldownMs).toBe(340);

      const staggeredXs = [210, 230, 250, 270, 290] as const;
      for (let i = 0; i < staggeredXs.length; i += 1) {
        s.updateVisualEffects(20, 20, 0, 20);
        s.spawnChainSweep(makeKillCluster(staggeredXs[i]!, 420));
        const activeBright = s.chainSweeps.filter((sw) => sw.active && sw.bright === true);
        const activeThrottled = s.chainSweeps.filter((sw) => sw.active && sw.bright === false);
        expect(activeBright.length, `bright chainSweep preserved at step ${i}`).toBe(1);
        expect(activeBright[0]!.x).toBe(180);
        expect(activeThrottled.length, `active !bright chainSweeps <= 2 at step ${i}`).toBeLessThanOrEqual(2);
      }
      const survivingXs = s.chainSweeps
        .filter((sw) => sw.active && sw.bright === false)
        .map((sw) => sw.x)
        .sort((a, b) => a - b);
      expect(survivingXs, 'oldest !bright chainSweeps evicted; newest 2 survive').toEqual([270, 290]);

      // 5 co-located !bright collapse sweeps near #bc8025 defense stripe -> raster audit |ΔL| < 0.09
      s.resetTransientWorldFxPools();
      s.chainSweepBrightCooldownMs = 300;
      for (let k = 0; k < 5; k += 1) {
        s.spawnChainSweep(makeKillCluster(270, DEFENSE_LINE_Y - 12));
      }
      const activeBurst = s.chainSweeps.filter((sw) => sw.active && sw.bright === false);
      expect(activeBurst.length, '5 same-tick !bright chainSweeps cap to exact 2').toBe(2);

      fxGfx.clear();
      s.renderWorld(1);
      expect(fxGfx.strokePathCalls).toBe(0);
      const sweepTris = fxGfx.triangles.filter((t) => t.color === 0xb6c5d6 || t.color === 0x1f242d);
      expect(sweepTris.length).toBeGreaterThan(0);
      const sweepRaster = measureMaxRasterDeltaL(sweepTris, allAuditBgs, 0.5);
      expect(
        sweepRaster.maxFloat,
        `5-sweep !bright burst float |ΔL|=${sweepRaster.maxFloat.toFixed(4)} (${sweepRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        sweepRaster.max8Bit,
        `5-sweep !bright burst 8-bit |ΔL|=${sweepRaster.max8Bit.toFixed(4)} (${sweepRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    } finally {
      s.events.emit('shutdown');
    }
  });

  // -------------------------------------------------------------------------
  // 4. [R54-D2a · P1] bossDeathFx & bossPresentation Wall-Clock Strobe Cap
  // -------------------------------------------------------------------------
  it('4. [R54-D2a · P1] passes wall-clock-capped controllerStrobeDtMs to bossDeathFx.update and bossPresentation.update (preventing 25Hz spoofed secondary blasts)', () => {
    const { scene, s } = createHarness();
    try {
      const boss = makeStationaryBoss(5401, 270, 260);
      s.sim.ashers = [boss];
      s.sim.turret.fireCooldown = 9999;

      // Seed active BossDeathFx (stages at 0, 135, 265, 410ms)
      s.bossDeathFx.triggerBossDeath(
        270,
        320,
        40,
        { left: ROAD_LEFT, right: ROAD_RIGHT, top: TOP_ENGAGE_Y, bottom: DEFENSE_LINE_Y },
        5454,
        s.accessibility,
      );
      expect(s.bossDeathFx.isActive()).toBe(true);

      // Establish monotonic clock baseline at t = 1000ms
      scene.update(1000, 16);
      const elapsedAfterBaseline = s.bossDeathFx.getSequenceElapsedMs();

      const deathUpdateSpy = vi.spyOn(s.bossDeathFx, 'update');
      const presUpdateSpy = vi.spyOn(s.bossPresentation, 'update');

      // Attack: 9 frames advancing real wall clock by 16ms/frame (144ms total) while spoofing delta = 50ms (450ms claimed)
      for (let k = 1; k <= 9; k += 1) {
        s.sim.turret.fireCooldown = 9999;
        scene.update(1000 + k * 16, 50);
      }

      expect(deathUpdateSpy).toHaveBeenCalledTimes(9);
      for (const call of deathUpdateSpy.mock.calls) {
        expect(call[0], 'bossDeathFx.update must receive wall-capped dt=16 (not spoofed 50)').toBe(16);
      }
      expect(presUpdateSpy).toHaveBeenCalledTimes(9);
      for (const call of presUpdateSpy.mock.calls) {
        expect(call[1], 'bossPresentation.update must receive wall-capped dt=16 (not spoofed 50)').toBe(16);
      }

      // Elapsed sequence time must advance by 9 * 16 = 144ms (NOT 450ms -> stages 2@265ms & 3@410ms must NOT have fired!)
      const elapsedDelta = s.bossDeathFx.getSequenceElapsedMs() - elapsedAfterBaseline;
      expect(elapsedDelta, 'bossDeathFx elapsed advances strictly by wall-clock 144ms').toBeCloseTo(144, 4);
      expect(
        s.bossDeathFx.getSequenceElapsedMs(),
        '265ms & 410ms secondary blasts must remain unfired after 144ms wall time',
      ).toBeLessThan(265);

      // Victory paused-effDt branch (effDtMs === 0): rawDt=50 with wall-clock strobeCooldownDtMs=16 must advance by 16ms
      deathUpdateSpy.mockClear();
      s.sim.phase = 'victory';
      const elapsedBeforeVictoryStep = s.bossDeathFx.getSequenceElapsedMs();
      s.updateVisualEffects(50, 0, 0, 16);
      expect(deathUpdateSpy).toHaveBeenCalledTimes(1);
      expect(deathUpdateSpy.mock.calls[0]![0], 'victory effDt=0 branch caps rawDt=50 to safeStrobeDt=16').toBe(16);
      expect(s.bossDeathFx.getSequenceElapsedMs() - elapsedBeforeVictoryStep).toBeCloseTo(16, 4);

      // Default 3-arg victory call (boss-visuals-audit compatibility) still advances smoothly by rawDt=16
      const elapsedBefore3Arg = s.bossDeathFx.getSequenceElapsedMs();
      s.updateVisualEffects(16, 0, 0);
      expect(s.bossDeathFx.getSequenceElapsedMs() - elapsedBefore3Arg).toBeCloseTo(16, 4);

      deathUpdateSpy.mockRestore();
      presUpdateSpy.mockRestore();
    } finally {
      s.events.emit('shutdown');
    }
  });

  // -------------------------------------------------------------------------
  // 5. [R54-D2b · P1] acquireSparkBright / canEmitBrightSpark Multi-Tick Gate
  // -------------------------------------------------------------------------
  it('5. [R54-D2b · P1] shares sparkBright on same tick T while rejecting distinct ticks T+1 / T+2 inside a multi-tick 50ms frame', () => {
    const { s } = createHarness();
    try {
      s.resetTransientWorldFxPools();
      expect(s.sparkBrightCooldownMs).toBe(0);

      // Tick 100 acquires bright burst and shares cleanly within tick 100
      expect(s.canEmitBrightSpark(100)).toBe(true);
      expect(s.acquireSparkBright(100)).toBe(true);
      expect(s.sparkBrightCooldownMs).toBe(340);
      expect(s.canEmitBrightSpark(100), 'same tick 100 still shares bright burst').toBe(true);
      expect(s.acquireSparkBright(100), 'same tick 100 still acquires bright burst').toBe(true);

      // Tick 101 & 102 in SAME 50ms frame (sparkBrightCooldownMs still === 340) MUST NOT bypass cooldown!
      expect(
        s.canEmitBrightSpark(101),
        'distinct tick T+1 in same 50ms frame must NOT pass canEmitBrightSpark',
      ).toBe(false);
      expect(
        s.acquireSparkBright(101),
        'distinct tick T+1 in same 50ms frame must NOT acquire bright sparks',
      ).toBe(false);
      expect(s.canEmitBrightSpark(102)).toBe(false);
      expect(s.acquireSparkBright(102)).toBe(false);

      // End-to-end consumeSimEvents multi-tick verification (tick 200 bright, tick 201 throttled in same frame)
      s.resetTransientWorldFxPools();
      s.sim.tick = 200;
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 200,
          targetId: 2001,
          x: 270,
          y: 420,
          damage: 20,
          hpDamage: 20,
          shieldDamage: 0,
          armorMitigated: 0,
          hardness: 0.2,
          flashMs: 50,
          isCrit: false,
          angle: -Math.PI / 2,
          piercedCount: 0,
        },
      ]);
      const tick200Sparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(tick200Sparks.length).toBeGreaterThanOrEqual(6);
      expect(tick200Sparks.every((p) => p.bright === true)).toBe(true);

      // Clear particles, immediately consume tick 201 WITHOUT updateVisualEffects (simulating 2nd sim substep in 50ms frame)
      for (const p of s.particles) p.active = false;
      s.sim.tick = 201;
      s.consumeSimEvents([
        {
          type: 'hit',
          tick: 201,
          targetId: 2002,
          x: 270,
          y: 420,
          damage: 20,
          hpDamage: 20,
          shieldDamage: 0,
          armorMitigated: 0,
          hardness: 0.2,
          flashMs: 50,
          isCrit: false,
          angle: -Math.PI / 2,
          piercedCount: 0,
        },
      ]);
      const tick201Sparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(tick201Sparks.length, 'tick 201 emits throttled 2 sparks (not 6 bright)').toBe(2);
      expect(
        tick201Sparks.every((p) => p.bright === false),
        'tick 201 sparks must all be bright===false inside 340ms cooldown',
      ).toBe(true);
    } finally {
      s.events.emit('shutdown');
    }
  });

  // -------------------------------------------------------------------------
  // 6. [R53-P2-5 · P2] heavyFireShakeCooldownMs & overheatMisfireCooldownMs Wall-Clock Cap
  // -------------------------------------------------------------------------
  it('6. [R53-P2-5 · P2] drains heavyFireShakeCooldownMs and overheatMisfireCooldownMs using wall-clock controllerStrobeDtMs instead of spoofed effDtMs', () => {
    const { scene, s } = createHarness();
    try {
      // Keep stationary target alive & turret genuinely overheated (heat === maxHeat) so sim stays in 'combat'
      s.sim.ashers = [makeStationaryBoss(5402, 270, 220)];
      s.sim.turret.fireCooldown = 9999;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat;
      s.sim.turret.overheated = true;
      s.pointerDownLeft = false;
      s.leftClickBuffered = false;

      // Establish baseline at t = 1000ms
      scene.update(1000, 16);
      expect(s.lastUpdateClockMs).toBe(1000);

      // Arm heavyFireShakeCooldownMs (450ms) & overheatMisfireCooldownMs (240ms)
      s.heavyFireShakeCooldownMs = 450;
      s.overheatMisfireCooldownMs = 240;

      // 10 spoofed frames: wall=16ms/frame (160ms total), delta=50ms/frame (500ms claimed -> would zero both!)
      for (let k = 1; k <= 10; k += 1) {
        s.sim.turret.fireCooldown = 9999;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat;
        s.sim.turret.overheated = true;
        scene.update(1000 + k * 16, 50);
      }
      expect(s.heavyFireShakeCooldownMs, 'heavyFireShakeCooldownMs drains by 160ms wall time, not 500ms').toBeCloseTo(290, 4);
      expect(s.overheatMisfireCooldownMs, 'overheatMisfireCooldownMs drains by 160ms wall time, not 500ms').toBeCloseTo(80, 4);
    } finally {
      s.events.emit('shutdown');
    }
  });

  // -------------------------------------------------------------------------
  // 7. [R53-P2-6 · P2] Non-Monotonic Backwards Time Fail-Closed Guard
  // -------------------------------------------------------------------------
  it('7. [R53-P2-6 · P2] fails closed (wallSafeDt=0) on backwards time without lowering lastUpdateClockMs while preserving equal-timestamp synthetic fallback', () => {
    const { scene, s } = createHarness();
    try {
      s.sim.ashers = [makeStationaryBoss(5403, 270, 220)];
      s.sim.turret.fireCooldown = 9999;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat;
      s.sim.turret.overheated = true;
      s.pointerDownLeft = false;
      s.leftClickBuffered = false;

      scene.update(2000, 16);
      expect(s.lastUpdateClockMs).toBe(2000);

      s.sparkBrightCooldownMs = 340;
      s.hitImpactRingBrightCooldownMs = 340;
      s.heavyFireShakeCooldownMs = 450;
      s.overheatMisfireCooldownMs = 240;
      s.cameraShake.reset();
      s.cameraShake.addImpulse(4.0, Math.PI / 2, 200);
      const shakeSampleSpy = vi.spyOn(s.cameraShake, 'sample');

      // Backwards jump 2000 -> 1800 with delta=50
      s.sim.turret.fireCooldown = 9999;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat;
      s.sim.turret.overheated = true;
      scene.update(1800, 50);
      expect(s.lastUpdateClockMs, 'backwards time must NOT lower lastUpdateClockMs watermark').toBe(2000);
      expect(s.sparkBrightCooldownMs, 'backwards time fails closed: 0ms cooldown drain').toBe(340);
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);
      expect(s.heavyFireShakeCooldownMs).toBe(450);
      expect(s.overheatMisfireCooldownMs).toBe(240);
      expect(shakeSampleSpy.mock.calls[0]![0], 'backwards time passes wallSafeDt=0 to cameraShake').toBe(0);

      // Second backwards-relative timestamp 1950 (still < 2000 watermark!) MUST STILL fail closed!
      s.sim.turret.fireCooldown = 9999;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat;
      s.sim.turret.overheated = true;
      scene.update(1950, 50);
      expect(s.lastUpdateClockMs).toBe(2000);
      expect(s.sparkBrightCooldownMs, '1950 < 2000 high-water mark still fails closed').toBe(340);
      expect(shakeSampleSpy.mock.calls[1]![0]).toBe(0);

      // Preserve intentional synthetic equal-timestamp fallback (time === lastUpdateClockMs === 2000)
      s.sim.turret.fireCooldown = 9999;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat;
      s.sim.turret.overheated = true;
      scene.update(2000, 25);
      expect(s.lastUpdateClockMs).toBe(2000);
      expect(s.sparkBrightCooldownMs, 'equal synthetic time=2000 preserves rawDt=25 fallback').toBe(315);

      // Forward progress above watermark resumes normal wall-clock capping
      s.sim.turret.fireCooldown = 9999;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat;
      s.sim.turret.overheated = true;
      scene.update(2016, 50);
      expect(s.lastUpdateClockMs).toBe(2016);
      expect(s.sparkBrightCooldownMs, 'forward time 2000->2016 caps delta=50 to wallSafeDt=16').toBe(299);

      shakeSampleSpy.mockRestore();
    } finally {
      s.events.emit('shutdown');
    }
  });

  // -------------------------------------------------------------------------
  // 8. [R53-P2-4 · P2] Live Inline rapid_stream Dark Contrast Backing
  // -------------------------------------------------------------------------
  it('8. [R53-P2-4 · P2] renders batched zero-stroke 0x0d1015 @ 0.85 (+2.0px) dark backing under normal, crit, bounced, and deployable inline rapid_stream bolts for Flash-OFF CR >= 4.0:1', () => {
    const { s, fxGfx } = createHarness();
    try {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

      const warder2x = resolveAuraBg(0x4e5460, WARDER_AURA_PEAK_HEX, WARDER_AURA_PEAK_ALPHA, 2);
      const hazardBg = { f: unpackHex(SURFACE_HAZARD_STRIPE), b8: unpackHex(SURFACE_HAZARD_STRIPE) };
      const darkAsphaltBg = { f: unpackHex(0x181c23), b8: unpackHex(0x181c23) };

      const cases: ReadonlyArray<{
        readonly label: string;
        readonly proj: Projectile;
        readonly expectedOuterHex: number;
        readonly expectedCoreHex: number;
        readonly expectedOuterWidth: number;
        readonly expectedBackingPad: number;
        readonly expectedBackingAlpha: number;
      }> = [
        {
          label: 'normal',
          proj: makeRapidStreamProjectile(1, 270, 420),
          expectedOuterHex: 0xfbbf24,
          expectedCoreHex: 0xd9cbb5,
          expectedOuterWidth: 4,
          expectedBackingPad: 2.0,
          expectedBackingAlpha: 0.85,
        },
        {
          label: 'normal+crit',
          proj: makeRapidStreamProjectile(2, 270, 420, { isCrit: true }),
          expectedOuterHex: 0xfbbf24,
          expectedCoreHex: 0xeab308,
          expectedOuterWidth: 6,
          expectedBackingPad: 2.0,
          expectedBackingAlpha: 0.85,
        },
        {
          label: 'bounced',
          proj: makeRapidStreamProjectile(3, 270, 420, { bouncedCount: 1 }),
          expectedOuterHex: 0x68c4e4,
          expectedCoreHex: 0x7dd3fc,
          expectedOuterWidth: 5.5,
          expectedBackingPad: 2.0,
          expectedBackingAlpha: 0.85,
        },
        {
          label: 'deployable',
          proj: makeRapidStreamProjectile(4, 270, 420, { isDeployableShot: true }),
          expectedOuterHex: 0x34b8a3,
          expectedCoreHex: 0x63c7b5,
          expectedOuterWidth: 4.4,
          expectedBackingPad: 2.0,
          expectedBackingAlpha: 0.85,
        },
        {
          label: 'redline',
          proj: makeRapidStreamProjectile(5, 270, 420, { inRedline: true }),
          expectedOuterHex: 0xe85a2b,
          expectedCoreHex: 0xf59e0b,
          expectedOuterWidth: 6.6,
          expectedBackingPad: 2.4,
          expectedBackingAlpha: 0.9,
        },
      ];

      for (const tc of cases) {
        s.sim.projectiles = [tc.proj];
        s.renderInterp.snap(s.sim);
        fxGfx.clear();
        s.renderWorld(1);

        expect(fxGfx.strokePathCalls, `${tc.label}: zero strokePath calls`).toBe(0);

        // Filter triangles near the projectile at (270, 420)
        const boltTris = fxGfx.triangles.filter((t) => {
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return cy >= 370 && cy <= 465;
        });
        const backingTris = boltTris.filter((t) => t.color === BACKING_DARK_HEX);
        const outerTris = boltTris.filter((t) => t.color === tc.expectedOuterHex);
        const coreTris = boltTris.filter((t) => t.color === tc.expectedCoreHex);

        expect(backingTris.length, `${tc.label}: emits 2 dark 0x0d1015 backing tris`).toBe(2);
        expect(outerTris.length, `${tc.label}: emits 2 outer tris`).toBe(2);
        expect(coreTris.length, `${tc.label}: emits 2 core tris`).toBe(2);

        expect(backingTris[0]!.alpha, `${tc.label}: backing alpha`).toBeCloseTo(tc.expectedBackingAlpha, 4);

        // Painter's order: dark backing strictly BEFORE outer and core
        const maxBackOrder = Math.max(...backingTris.map((t) => t.order));
        const minFgOrder = Math.min(...outerTris.map((t) => t.order), ...coreTris.map((t) => t.order));
        expect(maxBackOrder, `${tc.label}: dark backing precedes foreground`).toBeLessThan(minFgOrder);

        // Measure exact horizontal width of vertical bolt backing quad == outerWidth + pad
        const backMinX = Math.min(...backingTris.flatMap((t) => [t.x0, t.x1, t.x2]));
        const backMaxX = Math.max(...backingTris.flatMap((t) => [t.x0, t.x1, t.x2]));
        expect(backMaxX - backMinX, `${tc.label}: backing width == outerWidth + pad`).toBeCloseTo(
          tc.expectedOuterWidth + tc.expectedBackingPad,
          3,
        );

        // Verify exact WCAG 1.4.11 Flash-OFF contrast (float & 8-bit) over #4e5460 + 2x Warder & #bc8025
        const outerAlpha = outerTris[0]!.alpha;
        const coreAlpha = coreTris[0]!.alpha;
        const backAlpha = backingTris[0]!.alpha;
        const backRgb = unpackHex(BACKING_DARK_HEX);
        const outerRgb = unpackHex(tc.expectedOuterHex);
        const coreRgb = unpackHex(tc.expectedCoreHex);

        for (const [bgLabel, bg] of [
          ['#4e5460+2xWarder', warder2x],
          ['#bc8025', hazardBg],
        ] as const) {
          const backCompF = blendFloat(backRgb, backAlpha, bg.f);
          const outerCompF = blendFloat(outerRgb, outerAlpha, backCompF);
          const coreCompF = blendFloat(coreRgb, coreAlpha, outerCompF);

          const backComp8 = blend8Bit(backRgb, backAlpha, bg.b8);
          const outerComp8 = blend8Bit(outerRgb, outerAlpha, backComp8);
          const coreComp8 = blend8Bit(coreRgb, coreAlpha, outerComp8);

          expect(
            contrastRatioRgb(backCompF, bg.f),
            `${tc.label} backing vs ${bgLabel} float CR > 3.05:1`,
          ).toBeGreaterThanOrEqual(3.5);
          expect(
            contrastRatioRgb(backComp8, bg.b8),
            `${tc.label} backing vs ${bgLabel} 8-bit CR > 3.05:1`,
          ).toBeGreaterThanOrEqual(3.5);

          const minOuterCr = tc.label === 'redline' ? 3.8 : 4.0;
          expect(
            contrastRatioRgb(outerCompF, backCompF),
            `${tc.label} outer vs backing over ${bgLabel} float CR >= ${minOuterCr}:1`,
          ).toBeGreaterThanOrEqual(minOuterCr);
          expect(
            contrastRatioRgb(outerComp8, backComp8),
            `${tc.label} outer vs backing over ${bgLabel} 8-bit CR >= ${minOuterCr}:1`,
          ).toBeGreaterThanOrEqual(minOuterCr);

          expect(
            contrastRatioRgb(coreCompF, backCompF),
            `${tc.label} core vs backing over ${bgLabel} float CR >= 4.0:1`,
          ).toBeGreaterThanOrEqual(4.0);
          expect(
            contrastRatioRgb(coreComp8, backComp8),
            `${tc.label} core vs backing over ${bgLabel} 8-bit CR >= 4.0:1`,
          ).toBeGreaterThanOrEqual(4.0);
        }

        // Also preserve high contrast over darkest asphalt #181c23
        const backDarkF = blendFloat(backRgb, backAlpha, darkAsphaltBg.f);
        const coreDarkF = blendFloat(coreRgb, coreAlpha, blendFloat(outerRgb, outerAlpha, backDarkF));
        expect(
          contrastRatioRgb(coreDarkF, darkAsphaltBg.f),
          `${tc.label} core vs #181c23 float CR >= 4.0:1`,
        ).toBeGreaterThanOrEqual(4.0);
      }

      // Multi-bolt batching: 4 concurrent non-redline/bounced/deployable rapid_stream bolts share 1 batched backing pass
      s.sim.projectiles = [
        makeRapidStreamProjectile(11, 210, 420),
        makeRapidStreamProjectile(12, 250, 420, { isCrit: true }),
        makeRapidStreamProjectile(13, 290, 420, { bouncedCount: 1 }),
        makeRapidStreamProjectile(14, 330, 420, { isDeployableShot: true }),
      ];
      s.renderInterp.snap(s.sim);
      fxGfx.clear();
      s.renderWorld(1);

      const multiTris = fxGfx.triangles.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= 370 && cy <= 465;
      });
      const multiBackTris = multiTris.filter((t) => t.color === BACKING_DARK_HEX);
      const multiFgTris = multiTris.filter((t) => t.color !== BACKING_DARK_HEX);
      expect(multiBackTris.length, '4 bolts emit 8 dark backing tris').toBe(8);
      expect(multiFgTris.length, '4 bolts emit 16 foreground tris').toBe(16);

      const lastBackOrder = Math.max(...multiBackTris.map((t) => t.order));
      const firstFgOrder = Math.min(...multiFgTris.map((t) => t.order));
      expect(
        lastBackOrder,
        'all 4 inline rapid_stream dark backings batch strictly BEFORE all foreground outer/core passes',
      ).toBeLessThan(firstFgOrder);

      // Single batched fillStyle(0x0d1015, 0.85) call for all 4 bolts inside projectile draw window
      const firstBackOrder = Math.min(...multiBackTris.map((t) => t.order));
      const backingFillCalls = fxGfx.fillStyles.filter(
        (fs) =>
          fs.color === BACKING_DARK_HEX &&
          Math.abs(fs.alpha - 0.85) < 1e-6 &&
          fs.order >= firstBackOrder - 2 &&
          fs.order <= lastBackOrder,
      );
      expect(
        backingFillCalls.length,
        'batched Pass 1 calls fillStyle(0x0d1015, 0.85) exactly once for all 4 inline rapid_stream bolts',
      ).toBe(1);
    } finally {
      s.events.emit('shutdown');
    }
  });
});
