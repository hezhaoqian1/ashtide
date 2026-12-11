import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProceduralSoundEngine } from '../src/audio/soundEngine.ts';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type GraphicsLike,
  type HitFlashController,
  type KillClusterOutput,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import type { CameraShakeController } from '../src/game/cameraShake.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 SC 2.3.1 Exact Multi-Layer Float & 8-Bit Compositing Helpers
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
  step = 0.5,
  region?: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number },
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
  if (region !== undefined) {
    minX = region.minX;
    maxX = region.maxX;
    minY = region.minY;
    maxY = region.maxY;
  } else {
    for (let i = 0; i < tris.length; i += 1) {
      const t = tris[i]!;
      minX = Math.min(minX, t.x0, t.x1, t.x2);
      maxX = Math.max(maxX, t.x0, t.x1, t.x2);
      minY = Math.min(minY, t.y0, t.y1, t.y2);
      maxY = Math.max(maxY, t.y0, t.y1, t.y2);
    }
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

class R50RecordingGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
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
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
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
  bright?: boolean;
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
  xs: number[];
  ys: number[];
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
  bright?: boolean;
}

interface R50SceneAccess {
  sim: SimState;
  worldGfx: R50RecordingGraphics;
  fxGfx: R50RecordingGraphics;
  hudGfx: R50RecordingGraphics;
  accessibility: AccessibilitySettings;
  soundEngine: ProceduralSoundEngine;
  hitFlashController: HitFlashController;
  cameraShake: CameraShakeController;
  lastUpdateClockMs: number;
  breachFlashCooldownMs: number;
  redlineEnterCooldownMs: number;
  muzzleFlashBrightCooldownMs: number;
  arcChainBrightCooldownMs: number;
  arcChainBrightBurstTick: number;
  arcChainBrightBurstState: boolean;
  bankshotBrightCooldownMs: number;
  overkillBrightCooldownMs: number;
  emberBurstBrightCooldownMs: number;
  fuelAirBrightCooldownMs: number;
  hitImpactRingBrightCooldownMs: number;
  hitImpactRingBrightBurstTick: number;
  hitImpactRingBrightBurstState: boolean;
  chainSweepBrightCooldownMs: number;
  aegisDischargeBrightCooldownMs: number;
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
  hordeSpecialFx: {
    reset: () => void;
    update: (dtMs: number, a11y: AccessibilitySettings) => void;
    hasActiveBrightCooldown: () => boolean;
    triggerSpitterAttack: (
      sx: number,
      sy: number,
      tx: number,
      ty: number,
      a11y: AccessibilitySettings,
      variant?: 'acid' | 'heat',
    ) => void;
    getActiveSpitsView: () => ReadonlyArray<{ bright: boolean }>;
  };
  renderInterp: { snap: (sim: SimState) => void };
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
  ) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  dispatchKillClusters: (
    clusters: readonly KillClusterOutput[],
    flashVisible: boolean,
    suppressShake: boolean,
    coalesceIntoTick?: boolean,
  ) => void;
  acquireSparkBright: (tick: number) => boolean;
  acquireHitImpactRingBright: (tick: number) => boolean;
  resolveArcChainBright: (tick: number) => boolean;
  spawnAegisDeflectedBolt: (
    startX: number,
    startY: number,
    targetX: number,
    targetY: number,
  ) => unknown;
  updateAegisDeflectedBolts: (dtMs: number) => void;
  drawAegisDeflectedBolts: (fx: R50RecordingGraphics, flashVisible: boolean) => void;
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
  renderWorld: (alpha?: number) => void;
  resetTransientWorldFxPools: () => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (phase: 'victory' | 'defeat') => void;
  startNewRun: (seed?: number) => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createHarness(): {
  readonly scene: AshtideScene;
  readonly s: R50SceneAccess;
  readonly worldGfx: R50RecordingGraphics;
  readonly fxGfx: R50RecordingGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R50SceneAccess;
  const worldGfx = new R50RecordingGraphics();
  const fxGfx = new R50RecordingGraphics();
  const hudGfx = new R50RecordingGraphics();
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

function makeScorchHexer(id: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'scorch-hexer',
    name: '焦热术士',
    archetype: 'spitter',
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 17,
    hp: 90,
    maxHp: 90,
    shield: 0,
    maxShield: 0,
    armor: 6,
    hardness: 0.3,
    speed: 32,
    contactDamage: 12,
    reward: 12,
    hitFlashMs: 0,
    turretHeatOnHit: 16,
    stopRange: Math.max(10, DEFENSE_LINE_Y - y),
  };
}

function makeEmberSpitter(id: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'ember-spitter',
    name: '烬液喷手',
    archetype: 'spitter',
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 0,
    radius: 16,
    hp: 70,
    maxHp: 70,
    shield: 0,
    maxShield: 0,
    armor: 4,
    hardness: 0.25,
    speed: 36,
    contactDamage: 10,
    reward: 9,
    hitFlashMs: 0,
    stopRange: Math.max(10, DEFENSE_LINE_Y - y),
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

describe('R50 Scene Anti-Strobe Closure (R48-J1, R49-J1, R49-J2, R50-J1, R50-J2)', () => {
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
  // 1. [R48-J1 · P0] Monotonic Wall-Clock Defense-in-Depth Cap
  // -------------------------------------------------------------------------
  it('1. [R48-J1 · P0] caps strobe cooldowns, hitFlashController, hordeSpecialFx, and cameraShake to monotonic wall-clock delta while preserving synthetic-timestamp fallbacks', () => {
    const freshScene = new AshtideScene();
    const freshAccess = freshScene as unknown as R50SceneAccess;
    expect(freshAccess.lastUpdateClockMs, 'constructor initializes lastUpdateClockMs to -1').toBe(-1);

    const { scene, s } = createHarness();
    try {
      expect(s.lastUpdateClockMs, 'post-create lastUpdateClockMs starts at -1').toBe(-1);

      // Keep one distant stationary asher alive so sim stays in 'combat' across the 15 frames
      s.sim.ashers = [
        {
          ...makeEmberSpitter(4801, 270, 200),
          speed: 0,
          rangedCooldownTicks: 99999,
          rangedAttackIntervalTicks: 99999,
        },
      ];

      // Establish monotonic clock baseline at t = 1000ms
      s.sim.turret.fireCooldown = 9999;
      scene.update(1000, 16);
      expect(s.lastUpdateClockMs).toBe(1000);

      // Arm every combat anti-strobe cooldown + controllers + camera shake
      s.breachFlashCooldownMs = 550;
      s.redlineEnterCooldownMs = 750;
      s.muzzleFlashBrightCooldownMs = 340;
      s.arcChainBrightCooldownMs = 340;
      s.bankshotBrightCooldownMs = 340;
      s.overkillBrightCooldownMs = 340;
      s.emberBurstBrightCooldownMs = 340;
      s.fuelAirBrightCooldownMs = 340;
      s.hitImpactRingBrightCooldownMs = 340;
      s.chainSweepBrightCooldownMs = 340;
      s.aegisDischargeBrightCooldownMs = 340;
      s.sparkBrightCooldownMs = 340;
      s.aegisDeflectedBoltBrightCooldownMs = 340;

      s.hitFlashController.reset();
      const firstFlashDur = s.hitFlashController.trigger('r48-target', 0.2, false);
      expect(firstFlashDur).toBeGreaterThan(0);

      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(270, 400, 270, DEFENSE_LINE_Y, s.accessibility, 'acid');
      expect(s.hordeSpecialFx.hasActiveBrightCooldown()).toBe(true);

      s.cameraShake.reset();
      s.cameraShake.addImpulse(4.5, Math.PI / 2, 220);
      const shakeSampleSpy = vi.spyOn(s.cameraShake, 'sample');

      // Attack: advance real wall-clock time by only 16ms/frame for 15 frames (240ms total < 340ms)
      // while spoofing delta = 50ms/frame (750ms claimed -> would drain every 340ms cooldown > 2x!).
      for (let k = 1; k <= 15; k += 1) {
        s.sim.turret.fireCooldown = 9999;
        scene.update(1000 + k * 16, 50);
      }

      // All cooldowns must drain by 15 * 16 = 240ms, NEVER 750ms!
      expect(s.lastUpdateClockMs).toBe(1240);
      expect(s.breachFlashCooldownMs).toBeCloseTo(310, 4);
      expect(s.redlineEnterCooldownMs).toBeCloseTo(510, 4);
      expect(s.muzzleFlashBrightCooldownMs).toBeCloseTo(100, 4);
      expect(s.arcChainBrightCooldownMs).toBeCloseTo(100, 4);
      expect(s.bankshotBrightCooldownMs).toBeCloseTo(100, 4);
      expect(s.overkillBrightCooldownMs).toBeCloseTo(100, 4);
      expect(s.emberBurstBrightCooldownMs).toBeCloseTo(100, 4);
      expect(s.fuelAirBrightCooldownMs).toBeCloseTo(100, 4);
      expect(s.hitImpactRingBrightCooldownMs).toBeCloseTo(100, 4);
      expect(s.chainSweepBrightCooldownMs).toBeCloseTo(100, 4);
      expect(s.aegisDischargeBrightCooldownMs).toBeCloseTo(100, 4);
      expect(s.sparkBrightCooldownMs).toBeCloseTo(100, 4);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBeCloseTo(100, 4);

      // hitFlashController & hordeSpecialFx must still be inside their 340ms bright cooldown (only 240ms wall time elapsed)
      s.hitFlashController.trigger('r48-target', 0.2, false);
      const retriggerFlash = s.hitFlashController.getFlashState('r48-target', s.accessibility);
      expect(
        retriggerFlash.suppressedStrobe,
        'hitFlashController must suppress strobe on re-trigger at 240ms wall time (< 340ms)',
      ).toBe(true);
      expect(
        retriggerFlash.alpha,
        'hitFlashController suppressed alpha stays <= 0.09',
      ).toBeLessThanOrEqual(0.091);
      expect(
        s.hordeSpecialFx.hasActiveBrightCooldown(),
        'hordeSpecialFx must still hold bright cooldown at 240ms wall time (< 340ms)',
      ).toBe(true);

      // applyCameraShake must have received wallSafeDt = 16ms (not spoofed 50ms) on every frame
      expect(shakeSampleSpy).toHaveBeenCalledTimes(15);
      for (const call of shakeSampleSpy.mock.calls) {
        expect(call[0], 'applyCameraShake dtMs capped to wallSafeDt=16').toBe(16);
      }
      shakeSampleSpy.mockRestore();

      // [R56-F2 · P1]: once monotonic clock > 0, time = 0 fails closed (wallSafeDt = 0);
      // fresh time = 0 before any positive clock is established still falls back to rawDt.
      s.sparkBrightCooldownMs = 340;
      scene.update(0, 40);
      expect(s.sparkBrightCooldownMs, 'time=0 fails closed once lastUpdateClockMs > 0').toBe(340);
      s.lastUpdateClockMs = -1;
      scene.update(0, 40);
      expect(s.sparkBrightCooldownMs, 'fresh time=0 before positive clock falls back to rawDt=40').toBe(300);

      // Synthetic fallback 2: repeated identical timestamp falls back to rawDt
      s.sparkBrightCooldownMs = 340;
      scene.update(5000, 25);
      scene.update(5000, 25);
      expect(s.sparkBrightCooldownMs, 'repeated time=5000 falls back to rawDt=25 each frame').toBe(290);

      // Scene cleanup/shutdown resets lastUpdateClockMs back to -1
      s.events.emit('shutdown');
      expect(s.lastUpdateClockMs, 'shutdown resets lastUpdateClockMs to -1').toBe(-1);
    } finally {
      s.events.emit('shutdown');
    }
  });

  // -------------------------------------------------------------------------
  // 2. [R49-J1 · P0] #14 Aegis Deflected Bolts 340ms Anti-Strobe & Single Deflection Ring
  // -------------------------------------------------------------------------
  it('2. [R49-J1 · P0] gates AegisDeflectedBolt at 340ms, keeps 2x-stacked !bright bolts unbacked <= 0.14 with |ΔL| < 0.09, and skips duplicate barrier-deflect ring on blockedByAegis', () => {
    const { scene, s, fxGfx } = createHarness();
    try {
      const hexer = makeScorchHexer(5001, 270, 420);
      s.sim.ashers = [hexer];
      const barrierSfxSpy = vi.spyOn(s.soundEngine, 'playBarrierDeflect');

      // 2A. First blockedByAegis spit: arms 340ms cooldown, spawns 1 bright AegisDeflectedBolt,
      //     plays barrier deflect SFX, and skips duplicate emitBarrierDeflectFeedback ring!
      s.resetTransientWorldFxPools();
      s.sim.tick = 20;
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 20,
          targetId: hexer.id,
          damage: 0,
          remainingHp: s.sim.hp,
          sourceX: hexer.x,
          sourceY: hexer.y,
          attackKind: 'spit',
          blockedByAegis: true,
        },
      ]);

      expect(s.aegisDeflectedBoltActiveCount).toBe(1);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(340);
      const firstBolt = s.aegisDeflectedBolts.find((b) => b.active)!;
      expect(firstBolt).toBeDefined();
      expect(firstBolt.bright).toBe(true);
      expect(barrierSfxSpy).toHaveBeenCalledTimes(1);

      // Must NOT spawn a duplicate emitBarrierDeflectFeedback ring (endRadius === 44) at defenseLineY
      const duplicateBarrierRings = s.impactRings.filter(
        (r) => r.active && Math.abs(r.y - DEFENSE_LINE_Y) < 1 && r.endRadius === 44,
      );
      expect(
        duplicateBarrierRings.length,
        'blockedByAegis ranged spit must NOT emit duplicate barrier impactRing alongside AegisDeflectedBolt',
      ).toBe(0);

      // Control: non-Aegis ventBarrierHp ranged spit (blockedByAegis undefined) STILL emits barrier deflect ring
      s.resetTransientWorldFxPools();
      s.sim.tick = 21;
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 21,
          targetId: hexer.id,
          damage: 0,
          remainingHp: s.sim.hp,
          sourceX: hexer.x,
          sourceY: hexer.y,
          attackKind: 'spit',
        },
      ]);
      expect(
        s.impactRings.filter((r) => r.active && Math.abs(r.y - DEFENSE_LINE_Y) < 1 && r.endRadius === 44).length,
        'ventBarrierHp non-Aegis spit preserves barrier deflect ring',
      ).toBe(1);

      // 2B. Advance 100ms (< 340ms), spawn TWO co-located !bright AegisDeflectedBolts -> must NOT re-arm cooldown
      s.resetTransientWorldFxPools();
      s.aegisDeflectedBoltBrightCooldownMs = 340;
      for (const b of s.aegisDeflectedBolts) {
        b.active = false;
        b.elapsedMs = 0;
      }
      s.aegisDeflectedBoltActiveCount = 0;
      s.updateVisualEffects(100, 100, 0, 100);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(240);

      s.spawnAegisDeflectedBolt(270, 420, 270, DEFENSE_LINE_Y);
      s.spawnAegisDeflectedBolt(270, 420, 270, DEFENSE_LINE_Y);
      expect(s.aegisDeflectedBoltBrightCooldownMs, 'throttled bolts must NOT extend cooldown').toBe(240);
      const throttledBolts = s.aegisDeflectedBolts.filter((b) => b.active);
      expect(throttledBolts.length).toBe(2);
      expect(throttledBolts.every((b) => b.bright === false)).toBe(true);

      // Raster-audit 2x-stacked !bright bolts across muzzle/travel/impact-onset/post-arrival timestamps
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      const sampleElapsedList = [20, 120, 175, 240] as const;
      for (const elapsedMs of sampleElapsedList) {
        for (const b of throttledBolts) {
          b.elapsedMs = elapsedMs;
        }
        fxGfx.clear();
        s.drawAegisDeflectedBolts(fxGfx, true);
        expect(fxGfx.strokePathCalls).toBe(0);
        expect(fxGfx.triangles.length, `!bright bolts draw subtle geometry at t=${elapsedMs}ms`).toBeGreaterThan(0);

        for (const tri of fxGfx.triangles) {
          expect(tri.color, `!bright must skip 0x0d1015 dark backing at t=${elapsedMs}ms`).not.toBe(0x0d1015);
          expect(
            tri.color === 0xfb923c || tri.color === 0x7dd3fc,
            `!bright must stay muted (no bright flash hue 0x${tri.color.toString(16)}) at t=${elapsedMs}ms`,
          ).toBe(false);
          expect(
            tri.alpha,
            `!bright tri alpha <= 0.14 at t=${elapsedMs}ms`,
          ).toBeLessThanOrEqual(0.14 + 1e-6);
        }

        // At t=20ms (inside 140ms muzzle window), must NOT draw muzzle ring at (startX=270, startY=420)
        if (elapsedMs === 20) {
          const muzzleRingTris = fxGfx.triangles.filter((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return Math.abs(cx - 270) > 4 && Math.abs(cy - 420) < 25;
          });
          expect(muzzleRingTris.length, '!bright skips muzzle ring').toBe(0);
        }

        const raster = measureMaxRasterDeltaL(fxGfx.triangles, allAuditBgs, 0.5);
        expect(
          raster.maxFloat,
          `2x-stacked !bright AegisDeflectedBolt t=${elapsedMs}ms float |ΔL|=${raster.maxFloat.toFixed(4)} (${raster.worstLabel}) < 0.09`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
        expect(
          raster.max8Bit,
          `2x-stacked !bright AegisDeflectedBolt t=${elapsedMs}ms 8-bit |ΔL|=${raster.max8Bit.toFixed(4)} (${raster.worstLabel}) < 0.09`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      }

      // 2C. Drain remaining 240ms cooldown -> next bolt re-arms bright = true & 340ms
      s.updateVisualEffects(250, 250, 0, 250);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(0);
      for (const b of s.aegisDeflectedBolts) b.active = false;
      s.aegisDeflectedBoltActiveCount = 0;
      s.spawnAegisDeflectedBolt(270, 420, 270, DEFENSE_LINE_Y);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(340);
      expect(s.aegisDeflectedBolts.find((b) => b.active)?.bright).toBe(true);

      // 2D. [R68-P1-1] Direct reset & shutdown zero cooldown; live transitions preserve active cooldown
      s.aegisDeflectedBoltBrightCooldownMs = 200;
      s.resetTransientWorldFxPools();
      expect(s.aegisDeflectedBoltBrightCooldownMs, 'resetTransientWorldFxPools clears cooldown').toBe(0);
      s.aegisDeflectedBoltBrightCooldownMs = 200;
      s.enterUpgradePhase();
      expect(s.aegisDeflectedBoltBrightCooldownMs, 'enterUpgradePhase preserves cooldown').toBe(200);
      s.aegisDeflectedBoltBrightCooldownMs = 200;
      s.freezeEndPhaseVisuals('victory');
      expect(s.aegisDeflectedBoltBrightCooldownMs, 'freezeEndPhaseVisuals preserves cooldown').toBe(200);
      s.aegisDeflectedBoltBrightCooldownMs = 200;
      s.startNewRun(5050);
      expect(s.aegisDeflectedBoltBrightCooldownMs, 'startNewRun preserves cooldown').toBe(200);
      s.aegisDeflectedBoltBrightCooldownMs = 200;
      s.events.emit('shutdown');
      expect(s.aegisDeflectedBoltBrightCooldownMs, 'shutdown clears cooldown').toBe(0);

      // Keep unused scene lint-clean
      expect(scene).toBeDefined();
      barrierSfxSpy.mockRestore();
    } finally {
      s.events.emit('shutdown');
    }
  });

  // -------------------------------------------------------------------------
  // 3. [R50-J1 · P1] + [R50-J2 · P2] Cross-Frame BurstTick Leak & Same-Tick !sparkBright Stacking
  // -------------------------------------------------------------------------
  it('3. [R50-J1 + R50-J2] clears cross-frame BurstTick state when rawDtMs > 0 and caps same-tick !sparkBright bursts <= 2 & spitter droplets to 2 symmetric rays', () => {
    const { s, fxGfx } = createHarness();
    try {
      // --- 3A. Cross-frame BurstTick leak prevention (R50-J1) ---
      s.resetTransientWorldFxPools();
      s.sim.tick = 42;
      expect(s.acquireSparkBright(42)).toBe(true);
      expect(s.acquireHitImpactRingBright(42)).toBe(true);
      expect(s.resolveArcChainBright(42)).toBe(true);
      expect(s.sparkBrightBurstTick).toBe(42);
      expect(s.sparkBrightBurstState).toBe(true);
      expect(s.hitImpactRingBrightBurstTick).toBe(42);
      expect(s.hitImpactRingBrightBurstState).toBe(true);
      expect(s.arcChainBrightBurstTick).toBe(42);
      expect(s.arcChainBrightBurstState).toBe(true);

      // Frame N+1 (16.67ms later) runs updateVisualEffects BEFORE sim advances (stale sim.tick === 42!)
      s.updateVisualEffects(16.67, 16.67, 0, 16.67);
      expect(s.sparkBrightBurstTick, 'rawDtMs>0 clears sparkBrightBurstTick').toBe(-1);
      expect(s.sparkBrightBurstState, 'rawDtMs>0 clears sparkBrightBurstState').toBe(false);
      expect(s.hitImpactRingBrightBurstTick, 'rawDtMs>0 clears hitImpactRingBrightBurstTick').toBe(-1);
      expect(s.hitImpactRingBrightBurstState, 'rawDtMs>0 clears hitImpactRingBrightBurstState').toBe(false);
      expect(s.arcChainBrightBurstTick, 'rawDtMs>0 clears arcChainBrightBurstTick').toBe(-1);
      expect(s.arcChainBrightBurstState, 'rawDtMs>0 clears arcChainBrightBurstState').toBe(false);

      // Stale tick=42 kill-cluster flush & arc-chain on Frame N+1 MUST NOT re-fire full-bright 16.67ms later!
      for (const p of s.particles) p.active = false;
      for (const r of s.impactRings) r.active = false;
      expect(s.resolveArcChainBright(42), 'stale tick=42 arc chain throttled on Frame N+1').toBe(false);
      s.dispatchKillClusters([makeKillCluster(270, 420)], true, true);
      const flushedSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(flushedSparks.length).toBeGreaterThan(0);
      expect(
        flushedSparks.every((p) => p.bright === false),
        'Frame N+1 killClusterer flush with stale sim.tick=42 must emit bright===false sparks',
      ).toBe(true);
      const flushedRings = s.impactRings.filter((r) => r.active);
      expect(flushedRings.length).toBeGreaterThan(0);
      expect(
        flushedRings.every((r) => r.bright === false),
        'Frame N+1 killClusterer flush with stale sim.tick=42 must emit bright===false impactRings',
      ).toBe(true);

      // --- 3B. Same-tick !sparkBright burst cap <= 2 for hit sparks (R50-J2) ---
      s.resetTransientWorldFxPools();
      s.sparkBrightCooldownMs = 200;
      s.hitImpactRingBrightCooldownMs = 200;
      s.sim.tick = 70;
      const coLocatedHits: SimEvent[] = [];
      for (let h = 0; h < 7; h += 1) {
        coLocatedHits.push({
          type: 'hit',
          tick: 70,
          targetId: 700 + h,
          x: 270,
          y: 420,
          damage: 25,
          hpDamage: 25,
          shieldDamage: 0,
          armorMitigated: 0,
          hardness: 0.2,
          flashMs: 60,
          isCrit: true,
          angle: -Math.PI / 2,
          piercedCount: 0,
        });
      }
      s.consumeSimEvents(coLocatedHits);
      const throttledHitSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(
        throttledHitSparks.length,
        '7 same-tick !sparkBright hits cap to <= 2 bursts (<= 4 sparks)',
      ).toBeLessThanOrEqual(4);
      expect(throttledHitSparks.length).toBeGreaterThanOrEqual(2);
      expect(throttledHitSparks.every((p) => p.bright === false)).toBe(true);

      for (const r of s.impactRings) r.active = false;
      fxGfx.clear();
      s.renderWorld(1);
      const hitSparkTris = fxGfx.triangles.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= 360 && cy <= 480;
      });
      const hitSparkRaster = measureMaxRasterDeltaL(hitSparkTris, allAuditBgs, 0.5);
      expect(hitSparkRaster.maxLayers, 'same-tick !sparkBright hit sparks max 2x overlap').toBeLessThanOrEqual(2);
      expect(
        hitSparkRaster.maxFloat,
        `!sparkBright hit sparks float |ΔL|=${hitSparkRaster.maxFloat.toFixed(4)} (${hitSparkRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        hitSparkRaster.max8Bit,
        `!sparkBright hit sparks 8-bit |ΔL|=${hitSparkRaster.max8Bit.toFixed(4)} (${hitSparkRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);

      // --- 3C. Same-tick !sparkBright burst cap <= 2 for barrier-deflect sparks (R50-J2) ---
      s.resetTransientWorldFxPools();
      s.sparkBrightCooldownMs = 200;
      s.hitImpactRingBrightCooldownMs = 200;
      s.sim.tick = 71;
      const coLocatedDeflects: SimEvent[] = [];
      for (let d = 0; d < 4; d += 1) {
        coLocatedDeflects.push({
          type: 'turret_hit',
          tick: 71,
          targetId: 800 + d,
          damage: 0,
          remainingHp: s.sim.hp,
          sourceX: 270,
          sourceY: DEFENSE_LINE_Y - 2,
          attackKind: 'breach',
        });
      }
      s.consumeSimEvents(coLocatedDeflects);
      const throttledDeflectSparks = s.particles.filter(
        (p) => p.active && p.kind === 'spark' && Math.abs(p.y - (DEFENSE_LINE_Y - 2)) < 1,
      );
      expect(
        throttledDeflectSparks.length,
        '4 same-tick !sparkBright barrier deflects cap to <= 2 bursts (<= 4 sparks)',
      ).toBeLessThanOrEqual(4);
      expect(throttledDeflectSparks.length).toBeGreaterThanOrEqual(2);
      expect(throttledDeflectSparks.every((p) => p.bright === false)).toBe(true);

      for (const r of s.impactRings) r.active = false;
      for (const p of s.particles) {
        if (p.kind !== 'spark') p.active = false;
      }
      fxGfx.clear();
      s.renderWorld(1);
      const deflectSparkTris = fxGfx.triangles.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= DEFENSE_LINE_Y - 60 && cy <= DEFENSE_LINE_Y + 40;
      });
      const deflectSparkRaster = measureMaxRasterDeltaL(deflectSparkTris, allAuditBgs, 0.5);
      expect(deflectSparkRaster.maxLayers, 'same-tick !sparkBright barrier sparks max 2x overlap').toBeLessThanOrEqual(2);
      expect(
        deflectSparkRaster.maxFloat,
        `!sparkBright barrier sparks float |ΔL|=${deflectSparkRaster.maxFloat.toFixed(4)} (${deflectSparkRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        deflectSparkRaster.max8Bit,
        `!sparkBright barrier sparks 8-bit |ΔL|=${deflectSparkRaster.max8Bit.toFixed(4)} (${deflectSparkRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);

      // --- 3D. Throttled spitter muzzle droplets drop from 4 to 2 symmetric rays (R50-J2) ---
      s.resetTransientWorldFxPools();
      s.sparkBrightCooldownMs = 200;
      s.hitImpactRingBrightCooldownMs = 200;
      s.sim.tick = 72;
      const spitter1 = makeEmberSpitter(901, 270, 420);
      const spitter2 = makeEmberSpitter(902, 270, 420);
      s.sim.ashers = [spitter1, spitter2];
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 72,
          targetId: spitter1.id,
          damage: 10,
          remainingHp: s.sim.hp - 10,
          sourceX: 270,
          sourceY: 420,
          attackKind: 'spit',
        },
      ]);
      const singleSpitterDroplets = s.particles.filter(
        (p) => p.active && p.kind === 'spark' && Math.abs(p.y - 428) < 1,
      );
      expect(
        singleSpitterDroplets.length,
        'throttled spitter emits 2 symmetric muzzle droplets (not 4)',
      ).toBe(2);
      expect(singleSpitterDroplets.every((p) => p.bright === false)).toBe(true);
      const ang0 = Math.atan2(singleSpitterDroplets[0]!.vy, singleSpitterDroplets[0]!.vx);
      const ang1 = Math.atan2(singleSpitterDroplets[1]!.vy, singleSpitterDroplets[1]!.vx);
      expect(Math.abs(ang0 + ang1 - Math.PI), '2 throttled muzzle droplets are symmetric around downward PI/2').toBeLessThan(1e-3);

      // Even 2 co-located throttled spitters stay max 2x overlap with |ΔL| < 0.09
      s.consumeSimEvents([
        {
          type: 'turret_hit',
          tick: 72,
          targetId: spitter2.id,
          damage: 10,
          remainingHp: s.sim.hp - 20,
          sourceX: 270,
          sourceY: 420,
          attackKind: 'spit',
        },
      ]);
      s.hordeSpecialFx.reset();
      for (const r of s.impactRings) r.active = false;
      fxGfx.clear();
      s.renderWorld(1);
      const dropletTris = fxGfx.triangles.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= 410 && cy <= 480;
      });
      const dropletRaster = measureMaxRasterDeltaL(dropletTris, allAuditBgs, 0.5);
      expect(dropletRaster.maxLayers, '2x co-located throttled spitter droplets max 2x overlap').toBeLessThanOrEqual(2);
      expect(
        dropletRaster.maxFloat,
        `2x throttled spitter droplets float |ΔL|=${dropletRaster.maxFloat.toFixed(4)} (${dropletRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        dropletRaster.max8Bit,
        `2x throttled spitter droplets 8-bit |ΔL|=${dropletRaster.max8Bit.toFixed(4)} (${dropletRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    } finally {
      s.events.emit('shutdown');
    }
  });

  // -------------------------------------------------------------------------
  // 4. [R49-J2 · P1] 2x-Stacked !ringBright Impact Rings & !sweepBright Chain Sweeps
  // -------------------------------------------------------------------------
  it('4. [R49-J2 · P1] lowers !ringBright alpha to 0.15 and !sweepBright chord/cloud alphas to 0.14/0.10 so 2x-stacked renders stay |ΔL| < 0.09 float & 8-bit', () => {
    const { s, fxGfx } = createHarness();
    try {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

      // 4A. 2x-stacked !ringBright impact rings at identical (270, 420)
      s.resetTransientWorldFxPools();
      s.spawnImpactRing(270, 420, 10, 44, 0xff6b2b, 200, 0.85, false);
      s.spawnImpactRing(270, 420, 10, 44, 0xff6b2b, 200, 0.85, false);

      fxGfx.clear();
      s.renderWorld(1);
      expect(fxGfx.strokePathCalls).toBe(0);
      const ringTris = fxGfx.triangles.filter((t) => t.color === 0xd4a56a);
      expect(ringTris.length, '2x !ringBright rings render full annular quads').toBeGreaterThanOrEqual(40);
      for (const tri of ringTris) {
        expect(tri.alpha, '!ringBright alpha lowered to <= 0.15').toBeLessThanOrEqual(0.15 + 1e-6);
      }

      const ringRaster = measureMaxRasterDeltaL(ringTris, allAuditBgs, 0.5);
      expect(ringRaster.maxLayers, '2x co-located !ringBright rings overlap at 2 layers').toBe(2);
      expect(
        ringRaster.maxFloat,
        `2x-stacked !ringBright float |ΔL|=${ringRaster.maxFloat.toFixed(4)} (${ringRaster.worstLabel}) <= 0.075 < 0.09`,
      ).toBeLessThanOrEqual(0.075);
      expect(
        ringRaster.max8Bit,
        `2x-stacked !ringBright 8-bit |ΔL|=${ringRaster.max8Bit.toFixed(4)} (${ringRaster.worstLabel}) <= 0.075 < 0.09`,
      ).toBeLessThanOrEqual(0.075);

      // 4B. 2x-stacked !sweepBright chain sweeps (ash cloud + chord) at identical coordinates near #bc8025 defense stripe
      s.resetTransientWorldFxPools();
      for (let idx = 0; idx < 2; idx += 1) {
        const sw = s.chainSweeps[idx]!;
        sw.active = true;
        sw.tier = 'collapse';
        sw.x = 270;
        sw.y = DEFENSE_LINE_Y - 12;
        sw.spanRadius = 50;
        sw.ringAlpha = 0.56;
        sw.bright = false;
        sw.pointCount = 3;
        sw.xs[0] = 210;
        sw.ys[0] = DEFENSE_LINE_Y - 30;
        sw.xs[1] = 270;
        sw.ys[1] = DEFENSE_LINE_Y - 12;
        sw.xs[2] = 330;
        sw.ys[2] = DEFENSE_LINE_Y - 30;
        sw.elapsedMs = 0;
        sw.lifeMs = 320;
      }

      fxGfx.clear();
      s.renderWorld(1);
      expect(fxGfx.strokePathCalls).toBe(0);

      const chordTris = fxGfx.triangles.filter((t) => t.color === 0xb6c5d6);
      const cloudTris = fxGfx.triangles.filter((t) => t.color === 0x1f242d);
      expect(chordTris.length, '2x !sweepBright chords emit 4 tris total (2 per sweep)').toBe(4);
      expect(cloudTris.length, '2x !sweepBright clouds emit 24 tris total (12 per sweep)').toBeGreaterThanOrEqual(20);
      for (const tri of chordTris) {
        expect(tri.alpha, '!sweepBright chord alpha lowered to <= 0.14').toBeLessThanOrEqual(0.14 + 1e-6);
      }
      for (const tri of cloudTris) {
        expect(tri.alpha, '!sweepBright ash cloud alpha lowered to <= 0.10').toBeLessThanOrEqual(0.10 + 1e-6);
      }

      const chordRaster = measureMaxRasterDeltaL(chordTris, allAuditBgs, 0.5);
      expect(
        chordRaster.maxFloat,
        `2x-stacked !sweepBright chord float |ΔL|=${chordRaster.maxFloat.toFixed(4)} (${chordRaster.worstLabel}) <= 0.078 < 0.09`,
      ).toBeLessThanOrEqual(0.078);
      expect(
        chordRaster.max8Bit,
        `2x-stacked !sweepBright chord 8-bit |ΔL|=${chordRaster.max8Bit.toFixed(4)} (${chordRaster.worstLabel}) <= 0.078 < 0.09`,
      ).toBeLessThanOrEqual(0.078);

      const cloudRaster = measureMaxRasterDeltaL(cloudTris, allAuditBgs, 0.5);
      expect(
        cloudRaster.maxFloat,
        `2x-stacked !sweepBright cloud float |ΔL|=${cloudRaster.maxFloat.toFixed(4)} (${cloudRaster.worstLabel}) <= 0.077 < 0.09`,
      ).toBeLessThanOrEqual(0.077);
      expect(
        cloudRaster.max8Bit,
        `2x-stacked !sweepBright cloud 8-bit |ΔL|=${cloudRaster.max8Bit.toFixed(4)} (${cloudRaster.worstLabel}) <= 0.077 < 0.09`,
      ).toBeLessThanOrEqual(0.077);

      const combinedSweepTris = fxGfx.triangles.filter((t) => t.color === 0xb6c5d6 || t.color === 0x1f242d);
      const combinedRaster = measureMaxRasterDeltaL(combinedSweepTris, allAuditBgs, 0.5);
      expect(
        combinedRaster.maxFloat,
        `2x-stacked !sweepBright cloud+chord float |ΔL|=${combinedRaster.maxFloat.toFixed(4)} (${combinedRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        combinedRaster.max8Bit,
        `2x-stacked !sweepBright cloud+chord 8-bit |ΔL|=${combinedRaster.max8Bit.toFixed(4)} (${combinedRaster.worstLabel}) < 0.09`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);

      // Confirm clipped strictly inside highway bounds
      for (const t of combinedSweepTris) {
        expect(Math.min(t.x0, t.x1, t.x2)).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
        expect(Math.max(t.x0, t.x1, t.x2)).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
        expect(Math.min(t.y0, t.y1, t.y2)).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-3);
      }
    } finally {
      s.events.emit('shutdown');
    }
  });
});
