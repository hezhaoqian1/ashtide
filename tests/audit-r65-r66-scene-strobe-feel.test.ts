import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  computeBossVisualRadius,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  type AccessibilitySettings,
  type BossSilhouetteExtents,
  type BulwarkAuraTone,
  type DamageNumberPool,
  type EntityLodTier,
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
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 SC 2.3.1 Exact Multi-Layer Float & 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

const MAX_THROTTLED_DELTA_L = 0.09;
const SURFACE_HAZARD_STRIPE = 0xbc8025;
const SURFACE_DEEP_VOID = 0x0b0e14;
const WARDER_AURA_PEAK_HEX = 0x67e8f9;
const WARDER_AURA_PEAK_ALPHA = 0.14;

const ALL_ROAD_SURFACES = [
  { label: '#0b0e14', hex: SURFACE_DEEP_VOID },
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
  { label: '#464b56', hex: 0x464b56 },
  { label: '#4e5460', hex: 0x4e5460 },
  { label: '#bc8025', hex: SURFACE_HAZARD_STRIPE },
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
  const v0x = t.x2 - t.x0;
  const v0y = t.y2 - t.y0;
  const v1x = t.x1 - t.x0;
  const v1y = t.y1 - t.y0;
  const v2x = px - t.x0;
  const v2y = py - t.y0;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-9) {
    return false;
  }
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6;
}

function measureMaxRasterDeltaL(
  tris: readonly RecordedTri[],
  bgs: readonly BgSurface[],
  stepPx = 2.0,
): { readonly maxFloat: number; readonly max8Bit: number; readonly worstLabel: string } {
  if (tris.length === 0) {
    return { maxFloat: 0, max8Bit: 0, worstLabel: 'none' };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const t of tris) {
    minX = Math.min(minX, t.x0, t.x1, t.x2);
    maxX = Math.max(maxX, t.x0, t.x1, t.x2);
    minY = Math.min(minY, t.y0, t.y1, t.y2);
    maxY = Math.max(maxY, t.y0, t.y1, t.y2);
  }
  const samplePts: Array<{ x: number; y: number }> = [];
  for (const t of tris) {
    samplePts.push({ x: (t.x0 + t.x1 + t.x2) / 3, y: (t.y0 + t.y1 + t.y2) / 3 });
  }
  const x0 = Math.floor(minX);
  const x1 = Math.ceil(maxX);
  const y0 = Math.floor(minY);
  const y1 = Math.ceil(maxY);
  for (let y = y0 + 0.5; y <= y1; y += stepPx) {
    for (let x = x0 + 0.5; x <= x1; x += stepPx) {
      samplePts.push({ x, y });
    }
  }
  const layerSigs = new Map<string, readonly RecordedTri[]>();
  for (const pt of samplePts) {
    const hits: RecordedTri[] = [];
    for (const t of tris) {
      if (pointInTri(pt.x, pt.y, t)) {
        hits.push(t);
      }
    }
    if (hits.length === 0) continue;
    hits.sort((a, b) => a.order - b.order);
    let sig = '';
    for (const h of hits) {
      sig += `${h.color}:${h.alpha.toFixed(4)}|`;
    }
    if (!layerSigs.has(sig)) {
      layerSigs.set(sig, hits);
    }
  }
  let maxFloat = 0;
  let max8Bit = 0;
  let worstLabel = 'none';
  for (const bg of bgs) {
    const baseLumF = rgbLum(bg.f);
    const baseLum8 = rgbLum(bg.b8);
    for (const hits of layerSigs.values()) {
      let curF = bg.f;
      let cur8 = bg.b8;
      for (const h of hits) {
        const fg = unpackHex(h.color);
        curF = blendFloat(fg, h.alpha, curF);
        cur8 = blend8Bit(fg, h.alpha, cur8);
      }
      const dF = Math.abs(rgbLum(curF) - baseLumF);
      const d8 = Math.abs(rgbLum(cur8) - baseLum8);
      if (dF > maxFloat) {
        maxFloat = dF;
        worstLabel = `${bg.label} (layers=${hits.length})`;
      }
      if (d8 > max8Bit) {
        max8Bit = d8;
      }
    }
  }
  return { maxFloat, max8Bit, worstLabel };
}

class R65RecordingGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public strokePathCalls = 0;
  public readonly triangles: RecordedTri[] = [];
  private seq = 0;

  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public clear(): this {
    this.triangles.length = 0;
    this.strokePathCalls = 0;
    this.seq = 0;
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(): this { return this; }
  public fillRect(x: number, y: number, w: number, h: number): this {
    if (this.fillAlpha <= 0 || w <= 0 || h <= 0) return this;
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }
  public strokeRect(): this { return this; }
  public fillTriangle(
    x0: number, y0: number, x1: number, y1: number, x2: number, y2: number,
  ): this {
    if (this.fillAlpha <= 0) return this;
    this.seq += 1;
    this.triangles.push({
      order: this.seq,
      x0, y0, x1, y1, x2, y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
  public fillPath(): this { return this; }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

// ---------------------------------------------------------------------------
// Headless Phaser Scene Mock
// ---------------------------------------------------------------------------

const { MockSceneBase } = vi.hoisted(() => {
  class Emitter {
    private readonly map = new Map<string, Array<(...args: unknown[]) => void>>();
    public on(ev: string, fn: (...args: unknown[]) => void): this {
      const list = this.map.get(ev) ?? [];
      list.push(fn);
      this.map.set(ev, list);
      return this;
    }
    public once(ev: string, fn: (...args: unknown[]) => void): this { return this.on(ev, fn); }
    public off(ev: string, fn?: (...args: unknown[]) => void): this {
      if (!fn) { this.map.delete(ev); return this; }
      const list = this.map.get(ev);
      if (list) this.map.set(ev, list.filter((f) => f !== fn));
      return this;
    }
    public emit(ev: string, ...args: unknown[]): boolean {
      const list = this.map.get(ev);
      if (!list) return false;
      for (const fn of [...list]) fn(...args);
      return true;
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
    public readonly time = { now: 1000 };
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
  xs: number[];
  ys: number[];
  elapsedMs: number;
  lifeMs: number;
  bright?: boolean;
}

interface ExpansionPoolEntry {
  active: boolean;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
  x?: number;
  y?: number;
  fromX?: number;
  fromY?: number;
}

interface R65SceneAccess {
  sim: SimState;
  time: { now: number };
  cameras: { main: { scrollX: number; scrollY: number; setScroll: (x: number, y: number) => void } };
  worldGfx: R65RecordingGraphics;
  fxGfx: R65RecordingGraphics;
  hudGfx: R65RecordingGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  armoryOpen: boolean;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  activeLaw2TempoSurge: boolean;
  accumulatorMs: number;
  currentRenderAlpha: number;
  visualTimeMs: number;
  lastUpdateClockMs: number;
  muzzleFlash: { remainingMs: number };
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  particles: ParticleSlot[];
  impactRings: ImpactRingSlot[];
  chainSweeps: ChainSweepSlot[];
  sparkBrightCooldownMs: number;
  sparkBrightBurstTick: number;
  sparkBrightBurstState: boolean;
  hitImpactRingBrightCooldownMs: number;
  hitImpactRingBrightBurstTick: number;
  hitImpactRingBrightBurstState: boolean;
  pendingFrameShakeMag: number;
  pendingFrameShakeAngle: number;
  pendingFrameShakeDurationMs: number;
  pendingFrameShakeSuppressed: boolean;
  pendingFrameShakeFromBossDeath: boolean;
  cameraShake: {
    trigger: (kind: string, angle?: number) => number;
    addImpulse: (mag: number, angle?: number, dur?: number) => number;
    reset: () => void;
  };
  damageNumberPool: DamageNumberPool;
  renderInterp: {
    snap: (sim: SimState) => void;
    captureBeforeTick: (sim: SimState) => void;
  };
  lookupAsherPosition: (targetId: string) => {
    readonly x: number;
    readonly y: number;
    readonly entityTopClearancePx?: number | undefined;
    readonly entityBottomClearancePx?: number | undefined;
    readonly entityBarHalfWidthPx?: number | undefined;
  } | null;
  writeNonBossBarClearances: (
    asher: Asher | null,
    renderY: number,
    out: {
      entityTopClearancePx?: number | undefined;
      entityBottomClearancePx?: number | undefined;
      entityBarHalfWidthPx?: number | undefined;
    },
  ) => void;
  drawAsher: (
    g: GraphicsLike,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: EntityLodTier,
    skipGroundAura?: boolean,
  ) => void;
  syncDamageNumberBossSilhouette: (renderAlpha?: number, activeBossOverride?: Asher | null) => void;
  emitKillShatter: (
    x: number,
    y: number,
    radius: number,
    angle: number,
    isCrit: boolean,
    maxParticles?: number,
    tick?: number,
  ) => void;
  emitAshCollapsePlume: (cluster: KillClusterOutput, flashVisible: boolean) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  renderWorld: (alpha: number) => void;
  arcChainFxPool: ExpansionPoolEntry[];
  bankshotSparkFxPool: ExpansionPoolEntry[];
  overkillRingFxPool: ExpansionPoolEntry[];
  emberBurstFxPool: ExpansionPoolEntry[];
  quenchConeFxPool: ExpansionPoolEntry[];
  fuelAirFxPool: ExpansionPoolEntry[];
  bulwarkSlamFxPool: ExpansionPoolEntry[];
  bulwarkSlamFxCursor: number;
  furnaceBlastFxPool: ExpansionPoolEntry[];
  resonanceCraterFxPool: ExpansionPoolEntry[];
  capacitorStrikeFxPool: ExpansionPoolEntry[];
  slagMineBlastFxPool: ExpansionPoolEntry[];
  spawnArcChainFx: (
    fromX: number, fromY: number, toX: number, toY: number,
    viaPylon: boolean, tick: number, bright: boolean,
  ) => void;
  spawnBankshotSparkFx: (
    x: number, y: number, side: 'left' | 'right', tick: number, bright?: boolean,
  ) => void;
  spawnOverkillRingFx: (
    x: number, y: number, radiusPx: number, angle?: number, bright?: boolean,
  ) => void;
  spawnEmberBurstFx: (
    x: number, y: number, radiusPx: number, charges: number, tick: number, bright?: boolean,
  ) => void;
  spawnQuenchConeFx: (
    x: number, y: number, angle: number, rangePx: number, halfAngleRad: number,
    tick: number, bright?: boolean,
  ) => void;
  spawnFuelAirFx: (
    x: number, y: number, radiusPx: number, tick: number, bright?: boolean,
  ) => void;
  spawnBulwarkSlamFx: (
    x: number, y: number, radiusPx: number, bright?: boolean,
  ) => void;
  spawnFurnaceBlastFx: (
    x: number, y: number, radiusPx: number, stacks: number, tick: number, bright: boolean,
  ) => void;
  spawnResonanceCraterFx: (
    x: number, y: number, radiusPx: number, tick: number, bright: boolean,
  ) => void;
  spawnCapacitorStrikeFx: (
    x: number, y: number, radiusPx: number, tick: number, bright: boolean,
  ) => void;
  spawnSlagMineBlastFx: (
    x: number, y: number, radiusPx: number, empowered: boolean, tick: number, bright: boolean,
  ) => void;
  events: { emit: (ev: string) => void };
}

const activeScenes: AshtideScene[] = [];

function mountHeadlessScene(): { scene: AshtideScene; s: R65SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as R65SceneAccess;
  s.worldGfx = new R65RecordingGraphics();
  s.fxGfx = new R65RecordingGraphics();
  s.hudGfx = new R65RecordingGraphics();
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
  s.sim.turret.fireCooldown = 9999;
  s.pointerDownLeft = false;
  s.leftClickBuffered = false;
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

function clearAllParticles(s: R65SceneAccess): void {
  for (let i = 0; i < s.particles.length; i += 1) {
    s.particles[i]!.active = false;
  }
  for (let i = 0; i < s.impactRings.length; i += 1) {
    s.impactRings[i]!.active = false;
  }
  for (let i = 0; i < s.chainSweeps.length; i += 1) {
    s.chainSweeps[i]!.active = false;
  }
}

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 2001,
    kind: 'kiln-ram',
    name: '焦炉撞角',
    archetype: 'crawler',
    isBoss: false,
    x: TURRET_X,
    y: 320,
    vx: 0,
    vy: 0,
    radius: 18,
    hp: 90,
    maxHp: 220,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.8,
    speed: 70,
    contactDamage: 24,
    reward: 12,
    formIndex: 0,
    hitFlashMs: 0,
    entranceComplete: true,
    ...overrides,
  };
}

function makeCollapseCluster(x: number, y: number): KillClusterOutput {
  return {
    tier: 'collapse',
    count: 6,
    x,
    y,
    spanRadius: 56,
    angle: Math.PI * 0.5,
    hasCrit: true,
    isBoss: false,
    particleBudget: 16,
    ringCount: 1,
    ringRadius: 72,
    ringAlpha: 0.56,
    shakePower: 0.45,
    calloutText: null,
    colorHex: 0xf59e0b,
    chainPointCount: 3,
    chainPointsX: [x - 24, x, x + 24],
    chainPointsY: [y - 12, y + 6, y - 10],
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    activeScenes.pop()!.events.emit('shutdown');
  }
});

describe('R65-R66 Scene Strobe & Feel Audit Fixes', () => {
  const allBgs = buildAllAuditBackgrounds();

  // -------------------------------------------------------------------------
  // Defect 1: [R65-F1 · P0] shard bursts + overheat / overheat_blast gating
  // -------------------------------------------------------------------------
  describe('[R65-F1 · P0] shard kill bursts & overheat/overheat_blast anti-strobe gating', () => {
    it('gates emitKillShatter & emitAshCollapsePlume shards via acquireSparkBright (<= 4 throttled, muted 0x94a3b8, stacked |ΔL| < 0.09) while keeping bright shards crisp', () => {
      const { s } = mountHeadlessScene();
      clearAllParticles(s);
      s.sparkBrightCooldownMs = 0;
      s.sparkBrightBurstTick = -1;
      s.sparkBrightBurstState = false;
      s.sim.tick = 200;

      // 1. First emitKillShatter on fresh cooldown emits full bright crit shards (18) & arms cooldown
      s.emitKillShatter(TURRET_X, 400, 16, Math.PI * 0.5, true);
      const firstShards = s.particles.filter((p) => p.active && p.kind === 'shard');
      expect(firstShards.length).toBe(18);
      expect(firstShards.every((p) => p.bright === true)).toBe(true);
      expect(s.sparkBrightCooldownMs).toBeGreaterThanOrEqual(340);

      // Verify bright crit shard stays visually crisp in Flash-ON (0xffd84a @ 1.0) & Flash-OFF (0xc98a3a @ 0.95)
      clearAllParticles(s);
      const brightSlot = s.particles[0]!;
      brightSlot.active = true;
      brightSlot.kind = 'shard';
      brightSlot.bright = true;
      brightSlot.x = TURRET_X;
      brightSlot.y = 400;
      brightSlot.size = 8;
      brightSlot.rotation = 0;
      brightSlot.alpha = 1;
      brightSlot.color = 0xffd84a;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.fxGfx.clear();
      s.renderWorld(1);
      const brightOnTris = s.fxGfx.triangles.filter((t) => t.color === 0xffd84a);
      expect(brightOnTris.length).toBe(2);
      expect(brightOnTris[0]!.alpha).toBeCloseTo(1.0, 5);

      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.fxGfx.clear();
      s.renderWorld(1);
      const brightOffTris = s.fxGfx.triangles.filter((t) => t.color === 0xc98a3a);
      expect(brightOffTris.length).toBe(2);
      expect(brightOffTris[0]!.alpha).toBeCloseTo(0.95, 5);

      // 2. Rapid next-tick emitKillShatter within < 340ms cooldown MUST cap to <= 4 throttled shards (bright=false)
      clearAllParticles(s);
      s.sim.tick = 201;
      s.emitKillShatter(TURRET_X, 400, 16, Math.PI * 0.5, true);
      const throttledKillShards = s.particles.filter((p) => p.active && p.kind === 'shard');
      expect(throttledKillShards.length).toBeGreaterThan(0);
      expect(throttledKillShards.length).toBeLessThanOrEqual(4);
      expect(throttledKillShards.every((p) => p.bright === false)).toBe(true);

      // 3. Rapid next-tick emitAshCollapsePlume within < 340ms cooldown MUST cap shards <= 4 (bright=false)
      clearAllParticles(s);
      s.sim.tick = 202;
      s.emitAshCollapsePlume(makeCollapseCluster(TURRET_X, 380), true);
      const plumeShards = s.particles.filter((p) => p.active && p.kind === 'shard');
      const plumeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(plumeShards.length).toBeGreaterThan(0);
      expect(plumeShards.length).toBeLessThanOrEqual(4);
      expect(plumeShards.every((p) => p.bright === false)).toBe(true);
      expect(plumeSparks.length).toBeLessThanOrEqual(2);
      expect(plumeSparks.every((p) => p.bright === false)).toBe(true);

      // 4. Same-tick sharing in emitAshCollapsePlume when cooldown is ready: both embers & shards are bright
      clearAllParticles(s);
      s.sparkBrightCooldownMs = 0;
      s.sim.tick = 240;
      s.emitAshCollapsePlume(makeCollapseCluster(TURRET_X, 380), true);
      const brightPlumeShards = s.particles.filter((p) => p.active && p.kind === 'shard');
      const brightPlumeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(brightPlumeShards.length).toBeGreaterThan(4);
      expect(brightPlumeShards.every((p) => p.bright === true)).toBe(true);
      expect(brightPlumeSparks.every((p) => p.bright === true)).toBe(true);

      // 5. Render 4x stacked overlapping !p.bright shards in BOTH Flash-ON & Flash-OFF:
      //    must render muted 0x94a3b8 @ <= min(0.05, 0.20 / activeThrottledShards) with exact |ΔL| < 0.09
      const testX = ROAD_LEFT + 64;
      const testY = 400;
      for (const mode of [
        { label: 'Flash-ON 100%', flashEnabled: true, flashIntensity: 1.0 },
        { label: 'Flash-OFF 0%', flashEnabled: false, flashIntensity: 0 },
      ]) {
        clearAllParticles(s);
        for (let k = 0; k < 4; k += 1) {
          const p = s.particles[k]!;
          p.active = true;
          p.kind = 'shard';
          p.bright = false;
          p.x = testX;
          p.y = testY;
          p.size = 10;
          p.rotation = 0;
          p.alpha = 1;
          p.color = 0xffd84a;
        }
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: mode.flashEnabled,
          flashIntensity: mode.flashIntensity,
        };
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        const shardTris = s.fxGfx.triangles.filter(
          (t) =>
            Math.min(t.x0, t.x1, t.x2) >= testX - 20 &&
            Math.max(t.x0, t.x1, t.x2) <= testX + 20 &&
            Math.min(t.y0, t.y1, t.y2) >= testY - 20 &&
            Math.max(t.y0, t.y1, t.y2) <= testY + 20,
        );
        expect(shardTris.length).toBe(8);
        for (const tri of shardTris) {
          expect(tri.color, `${mode.label}: muted shard hex`).toBe(0x94a3b8);
          expect(tri.alpha, `${mode.label}: throttled shard alpha cap`).toBeLessThanOrEqual(0.05 + 1e-6);
        }
        const deltaL = measureMaxRasterDeltaL(shardTris, allBgs, 2.0);
        expect(deltaL.maxFloat, `${mode.label} float ΔL (${deltaL.worstLabel})`).toBeLessThan(MAX_THROTTLED_DELTA_L);
        expect(deltaL.max8Bit, `${mode.label} 8-bit ΔL (${deltaL.worstLabel})`).toBeLessThan(MAX_THROTTLED_DELTA_L);
      }
    });

    it('gates overheat_blast sparks via acquireSparkBright (<= 4 bright=false) and overheat exit ring via acquireHitImpactRingBright', () => {
      const { s } = mountHeadlessScene();
      clearAllParticles(s);
      s.sparkBrightCooldownMs = 0;
      s.sparkBrightBurstTick = -1;
      s.hitImpactRingBrightCooldownMs = 0;
      s.hitImpactRingBrightBurstTick = -1;

      // First overheat_blast on tick 300 -> 20 bright sparks
      s.sim.tick = 300;
      s.consumeSimEvents([
        { type: 'overheat_blast', tick: 300, x: TURRET_X, y: DEFENSE_LINE_Y - 20, radius: 180, hitCount: 3 },
      ]);
      const firstBlastSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(firstBlastSparks.length).toBe(20);
      expect(firstBlastSparks.every((p) => p.bright === true)).toBe(true);
      expect(s.sparkBrightCooldownMs).toBeGreaterThanOrEqual(340);

      // Rapid second overheat_blast on tick 301 within < 340ms -> capped <= 4 sparks, all bright=false
      clearAllParticles(s);
      s.sim.tick = 301;
      s.consumeSimEvents([
        { type: 'overheat_blast', tick: 301, x: TURRET_X, y: DEFENSE_LINE_Y - 20, radius: 180, hitCount: 3 },
      ]);
      const throttledBlastSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(throttledBlastSparks.length).toBeGreaterThan(0);
      expect(throttledBlastSparks.length).toBeLessThanOrEqual(4);
      expect(throttledBlastSparks.every((p) => p.bright === false)).toBe(true);

      // First overheat exit on tick 310 -> bright impact ring & arms hitImpactRingBrightCooldownMs
      clearAllParticles(s);
      s.sim.tick = 310;
      s.consumeSimEvents([{ type: 'overheat', tick: 310, entered: false }]);
      const firstExitRings = s.impactRings.filter((r) => r.active);
      expect(firstExitRings.length).toBe(1);
      expect(firstExitRings[0]!.bright).toBe(true);
      expect(s.hitImpactRingBrightCooldownMs).toBeGreaterThanOrEqual(340);

      // Rapid second overheat exit on tick 311 within < 340ms -> throttled impact ring (bright=false)
      clearAllParticles(s);
      s.sim.tick = 311;
      s.consumeSimEvents([{ type: 'overheat', tick: 311, entered: false }]);
      const throttledExitRings = s.impactRings.filter((r) => r.active);
      expect(throttledExitRings.length).toBe(1);
      expect(throttledExitRings[0]!.bright).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Defect 2: [R65-F2 · P0] cross-tick !sparkBright stack + !sweepBright 0.08
  // -------------------------------------------------------------------------
  describe('[R65-F2 · P0] cross-tick !sparkBright stack cap & !sweepBright 0.08 ash cloud', () => {
    it('caps drawn throttled sparks per frame (<= 8) and scales alpha by 0.14 / drawnThrottledSparks so 6x-12x same-angle stacks stay |ΔL| < 0.09', () => {
      const { s } = mountHeadlessScene();
      const colors = [0xfff7ed, 0xfbbf24, 0xfb923c, 0x94a3b8, 0xf87171, 0x7dd3fc] as const;
      const sparkX = ROAD_LEFT + 64;
      const sparkY = 420;

      for (const stackCount of [6, 12] as const) {
        clearAllParticles(s);
        for (let k = 0; k < stackCount; k += 1) {
          const p = s.particles[k]!;
          p.active = true;
          p.kind = 'spark';
          p.bright = false;
          p.x = sparkX;
          p.y = sparkY;
          p.vx = 0;
          p.vy = -220;
          p.size = 4.5;
          p.alpha = 1;
          p.color = colors[k % colors.length]!;
        }
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.fxGfx.clear();
        s.renderWorld(1);

        const sparkTris = s.fxGfx.triangles.filter(
          (t) =>
            Math.min(t.x0, t.x1, t.x2) >= sparkX - 24 &&
            Math.max(t.x0, t.x1, t.x2) <= sparkX + 24 &&
            Math.min(t.y0, t.y1, t.y2) >= sparkY - 36 &&
            Math.max(t.y0, t.y1, t.y2) <= sparkY + 24,
        );
        const expectedDrawn = Math.min(stackCount, 8);
        // Each spark is a single thick-line quad = 2 triangles
        expect(sparkTris.length).toBe(expectedDrawn * 2);
        const expectedAlpha = 0.14 / expectedDrawn;
        for (const tri of sparkTris) {
          expect(tri.alpha).toBeCloseTo(expectedAlpha, 6);
        }
        const deltaL = measureMaxRasterDeltaL(sparkTris, allBgs, 1.0);
        expect(
          deltaL.maxFloat,
          `stack=${stackCount} float ΔL (${deltaL.worstLabel})`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
        expect(
          deltaL.max8Bit,
          `stack=${stackCount} 8-bit ΔL (${deltaL.worstLabel})`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      }
    });

    it('reduces !sweepBright ash cloud alpha to 0.08 so 2x stacked over #bc8025 + 2x BulwarkON/WarderON stays |ΔL| < 0.09', () => {
      const { s } = mountHeadlessScene();
      clearAllParticles(s);

      // Populate 2 stacked throttled (!bright) chain sweeps at the exact same center (pointCount=0 isolates the ash cloud disks)
      for (let k = 0; k < 2; k += 1) {
        const sw = s.chainSweeps[k]!;
        sw.active = true;
        sw.tier = 'collapse';
        sw.x = TURRET_X;
        sw.y = DEFENSE_LINE_Y - 12;
        sw.spanRadius = 56;
        sw.ringAlpha = 0.56;
        sw.pointCount = 0;
        sw.elapsedMs = 0;
        sw.lifeMs = 320;
        sw.bright = false;
      }

      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.fxGfx.clear();
      s.renderWorld(1);

      const cloudTris = s.fxGfx.triangles.filter((t) => t.color === 0x1f242d);
      expect(cloudTris.length).toBeGreaterThanOrEqual(20);
      for (const tri of cloudTris) {
        expect(tri.alpha).toBeLessThanOrEqual(0.08 + 1e-6);
      }

      const hazardAndAuraBgs = allBgs.filter((bg) => bg.label.startsWith('#bc8025'));
      const deltaL = measureMaxRasterDeltaL(cloudTris, hazardAndAuraBgs, 4.0);
      expect(deltaL.maxFloat, `2x cloud float ΔL (${deltaL.worstLabel})`).toBeLessThan(
        MAX_THROTTLED_DELTA_L,
      );
      expect(deltaL.max8Bit, `2x cloud 8-bit ΔL (${deltaL.worstLabel})`).toBeLessThan(
        MAX_THROTTLED_DELTA_L,
      );
    });
  });

  // -------------------------------------------------------------------------
  // Defect 3: [R66-F1 · P1] wallSafeDt <= 0 camera shake fail-closed centering
  // -------------------------------------------------------------------------
  describe('[R66-F1 · P1] update(time) fail-closed wallSafeDt <= 0 camera shake centering', () => {
    it('centers camera scroll to (0, 0) and gates addImpulse whenever wallSafeDt <= 0 (backwards/negative/NaN/zero clock)', () => {
      const { scene, s } = mountHeadlessScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1.0 };
      s.lastUpdateClockMs = 0;
      s.cameraShake.reset();

      // Keep a live distant enemy so sim remains in 'combat' across all 40 frames
      s.sim.ashers = [makeAsher({ id: 9000, kind: 'ash-dragger', x: TURRET_X, y: 260, speed: 1, hp: 500, maxHp: 500 })];
      s.renderInterp.snap(s.sim);

      // Establish positive monotonic clock and active heavy recoil
      s.cameraShake.trigger('overheat_blast', Math.PI * 0.5);
      scene.update(1000, 16);
      const initialDisp = Math.hypot(s.cameras.main.scrollX, s.cameras.main.scrollY);
      expect(initialDisp).toBeGreaterThan(1.0);

      // Drive 40 frames of invalid/backwards timestamps (> 640ms wall time if unfrozen):
      // camera MUST cleanly center to (0, 0) instead of freezing off-center!
      const badTimes = [980, 950, -25, Number.NaN, 0, 999];
      for (let i = 0; i < 40; i += 1) {
        scene.update(badTimes[i % badTimes.length]!, 16);
        expect(s.cameras.main.scrollX, `frame ${i} scrollX centered`).toBe(0);
        expect(s.cameras.main.scrollY, `frame ${i} scrollY centered`).toBe(0);
      }

      // Fresh calm camera + real breach event on a backwards timestamp MUST NOT inject shake impulse
      s.sim.phase = 'combat';
      s.cameraShake.reset();
      s.cameras.main.setScroll(0, 0);
      s.lastUpdateClockMs = 2000;
      s.accumulatorMs = 0;
      s.sim.hp = 100;
      s.sim.maxHp = 100;
      const breacher = makeAsher({
        id: 9001,
        kind: 'ash-dragger',
        x: TURRET_X,
        y: DEFENSE_LINE_Y - 0.5,
        radius: 12,
        speed: 120,
        contactDamage: 5,
        hp: 40,
        maxHp: 40,
      });
      const anchor = makeAsher({
        id: 9002,
        kind: 'ash-dragger',
        x: TURRET_X - 40,
        y: 260,
        speed: 1,
        hp: 500,
        maxHp: 500,
      });
      s.sim.ashers = [breacher, anchor];
      s.renderInterp.snap(s.sim);
      scene.update(1900, 20); // backwards -> wallSafeDt = 0 while sim steps breach -> pendingFrameShakeMag = 5.8
      expect(s.sim.hp).toBeLessThan(100);
      expect(s.cameras.main.scrollX).toBe(0);
      expect(s.cameras.main.scrollY).toBe(0);

      // Next valid positive monotonic frame with no new events MUST remain calm (0, 0) because addImpulse was gated!
      scene.update(2016, 16);
      expect(s.cameras.main.scrollX).toBe(0);
      expect(s.cameras.main.scrollY).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // Defect 4: [R66-F4 · P1] Enraged #12 chevrons + T20/T10 Boss silhouettes
  // -------------------------------------------------------------------------
  describe('[R66-F4 · P1] Enraged #12 overhead chevron clearance & T20/T10 boss silhouette extents', () => {
    it('extends writeNonBossBarClearances topClear & barHalfW to clear rendered enraged #12 chevrons with 0 overlap (both overhead & flippedBelow)', () => {
      const { s } = mountHeadlessScene();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.bossBarBoundsApplied = false;
      s.bossLawBadgeVisible = false;

      const cases = [
        { label: 'overhead-bar mid-road (y=400)', y: 400, law2: false, expectOverhead: true },
        { label: 'overhead-bar near-top (y=135)', y: 135, law2: false, expectOverhead: true },
        { label: 'flipped-below near-top (y=122, no Law2)', y: 122, law2: false, expectOverhead: false },
        { label: 'flipped-below near-top (y=122, with Law2)', y: 122, law2: true, expectOverhead: false },
      ] as const;

      for (const tc of cases) {
        s.activeLaw2TempoSurge = tc.law2;
        const ram = makeAsher({
          id: 4100,
          kind: 'kiln-ram',
          radius: 18,
          x: TURRET_X,
          y: tc.y,
          hp: 90,
          maxHp: 220,
          enraged: true,
          enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
        });
        s.sim.ashers = [ram];
        s.renderInterp.snap(s.sim);

        // Measure exact rendered bounding box of the enraged chevrons (Pass-1 dark contour backing + Pass-2 yellow) on the real 'elite' path
        const g = new R65RecordingGraphics();
        s.drawAsher(g, ram, ram.x, ram.y, s.sim.ashers.length, undefined, true);
        const chevTris = g.triangles.filter(
          (t) =>
            (t.color === 0xfde047 && Math.min(t.y0, t.y1, t.y2) < ram.y - ram.radius - 4) ||
            (t.color === 0x0d1015 &&
              t.alpha >= 0.75 &&
              Math.min(t.y0, t.y1, t.y2) < ram.y - ram.radius - 8),
        );
        expect(chevTris.length, `${tc.label}: enraged chevrons + backing rendered`).toBeGreaterThanOrEqual(8);
        let chevMinY = Infinity;
        let chevMaxY = -Infinity;
        let chevMinX = Infinity;
        let chevMaxX = -Infinity;
        for (const t of chevTris) {
          chevMinY = Math.min(chevMinY, t.y0, t.y1, t.y2);
          chevMaxY = Math.max(chevMaxY, t.y0, t.y1, t.y2);
          chevMinX = Math.min(chevMinX, t.x0, t.x1, t.x2);
          chevMaxX = Math.max(chevMaxX, t.x0, t.x1, t.x2);
        }
        if (tc.expectOverhead) {
          // On the real 'elite' overhead-bar path, chevrons sit above the overhead HP bar (topEdge - 7.5 - 14.5 = ram.y - r - 38.5)
          expect(
            chevMinY,
            `${tc.label}: overhead-bar path renders chevrons above overhead HP bar`,
          ).toBeLessThan(ram.y - ram.radius - 30);
        }

        const out: {
          entityTopClearancePx?: number;
          entityBottomClearancePx?: number;
          entityBarHalfWidthPx?: number;
        } = {};
        s.writeNonBossBarClearances(ram, ram.y, out);

        expect(out.entityTopClearancePx, `${tc.label}: topClear defined`).toBeDefined();
        expect(out.entityBarHalfWidthPx, `${tc.label}: barHalfW defined`).toBeDefined();
        if (tc.expectOverhead) {
          expect(out.entityBottomClearancePx, `${tc.label}: overhead bar has botClear=0`).toBe(0);
        } else {
          expect(
            out.entityBottomClearancePx,
            `${tc.label}: flipped-below bar has botClear>0`,
          ).toBeGreaterThan(0);
        }
        const protectedTopY = ram.y - ram.radius - out.entityTopClearancePx!;
        expect(
          protectedTopY,
          `${tc.label}: protectedTopY (${protectedTopY}) <= chevMinY (${chevMinY.toFixed(2)})`,
        ).toBeLessThanOrEqual(chevMinY);
        expect(out.entityBarHalfWidthPx!).toBeGreaterThanOrEqual(Math.ceil(ram.radius * 0.68 + 2));

        // Verify real DamageNumberPool places popups with ZERO overlap against actual chevron raster box
        s.damageNumberPool.clear();
        s.damageNumberPool.setBounds({
          left: ROAD_LEFT + 8,
          right: ROAD_RIGHT - 8,
          top: TOP_ENGAGE_Y - 8,
          bottom: DEFENSE_LINE_Y - 12,
        });
        for (let hit = 0; hit < 4; hit += 1) {
          s.damageNumberPool.spawn({
            x: ram.x,
            y: ram.y,
            damage: 45 + hit * 10,
            isCrit: hit === 0,
            armorMitigated: false,
            targetId: String(ram.id),
            entityX: ram.x,
            entityY: ram.y,
            entityRadius: ram.radius,
            entityTopClearancePx: out.entityTopClearancePx,
            entityBottomClearancePx: out.entityBottomClearancePx,
            entityBarHalfWidthPx: out.entityBarHalfWidthPx,
          });
        }
        s.damageNumberPool.syncTargetPositions(s.lookupAsherPosition);
        s.damageNumberPool.update(16);
        const activeNums = s.damageNumberPool.getActive();
        expect(activeNums.length).toBeGreaterThan(0);
        for (const item of activeNums) {
          const nMinX = item.x - item.boxWidth * 0.5;
          const nMaxX = item.x + item.boxWidth * 0.5;
          const nMinY = item.y - item.boxHeight * 0.5;
          const nMaxY = item.y + item.boxHeight * 0.5;
          const overlapsChev =
            nMaxX > chevMinX && nMinX < chevMaxX && nMaxY > chevMinY && nMinY < chevMaxY;
          expect(
            overlapsChev,
            `${tc.label}: damage number (${nMinX.toFixed(1)}..${nMaxX.toFixed(1)}, ${nMinY.toFixed(1)}..${nMaxY.toFixed(1)}) must not overlap chevrons (${chevMinX.toFixed(1)}..${chevMaxX.toFixed(1)}, ${chevMinY.toFixed(1)}..${chevMaxY.toFixed(1)})`,
          ).toBe(false);
        }
      }
    });

    it('clamps T20 Ashencrown (F1 r+14 / F2-F3 r+18) and T10 Veilcaster active tether halo (r+18) in syncDamageNumberBossSilhouette', () => {
      const { s } = mountHeadlessScene();
      const spy = vi.spyOn(s.damageNumberPool, 'setBossSilhouetteExclusion');

      // 1. T20 Ashencrown across Forms 1, 2, 3
      for (const formIndex of [1, 2, 3] as const) {
        spy.mockClear();
        const ashencrown = makeAsher({
          id: 5000 + formIndex,
          kind: 'tidebringer-ashencrown',
          tidebringerId: 'tidebringer-ashencrown',
          archetype: 'warden',
          isBoss: true,
          radius: 46,
          x: TURRET_X,
          y: 260,
          hp: 2000,
          maxHp: 3000,
          formIndex,
        });
        s.sim.ashers = [ashencrown];
        s.renderInterp.snap(s.sim);
        s.syncDamageNumberBossSilhouette(1, ashencrown);

        expect(spy).toHaveBeenCalledTimes(1);
        const visR = computeBossVisualRadius(ashencrown.radius);
        const expectedRingExt = formIndex >= 2 ? visR + 18 : visR + 14;
        const ext = spy.mock.calls[0]![3] as BossSilhouetteExtents;
        expect(ext.halfWidth, `Ashencrown F${formIndex} halfWidth`).toBeGreaterThanOrEqual(
          expectedRingExt,
        );
        expect(ext.bottomExtent, `Ashencrown F${formIndex} bottomExtent`).toBeGreaterThanOrEqual(
          expectedRingExt,
        );
        expect(ext.topExtent, `Ashencrown F${formIndex} topExtent`).toBeGreaterThanOrEqual(
          expectedRingExt,
        );
      }

      // 2. T10 Veilcaster with active tether halo vs broken tether
      const veilcasterActive = makeAsher({
        id: 5101,
        kind: 'tidebringer-veilcaster',
        tidebringerId: 'tidebringer-veilcaster',
        archetype: 'warden',
        isBoss: true,
        radius: 44,
        x: TURRET_X,
        y: 260,
        hp: 1500,
        maxHp: 2000,
        formIndex: 1,
        shieldTetherReduction: 0.5,
        activeTetherCount: 2,
        shieldTetherMaxLinks: 2,
        phaseTransitionTicks: 0,
        entranceComplete: true,
      });
      spy.mockClear();
      s.sim.ashers = [veilcasterActive];
      s.renderInterp.snap(s.sim);
      s.syncDamageNumberBossSilhouette(1, veilcasterActive);

      expect(spy).toHaveBeenCalledTimes(1);
      const veilVisR = computeBossVisualRadius(veilcasterActive.radius);
      const activeExt = spy.mock.calls[0]![3] as BossSilhouetteExtents;
      expect(activeExt.bottomExtent, 'Veilcaster active tether bottomExtent').toBeGreaterThanOrEqual(
        veilVisR + 18,
      );
      expect(activeExt.topExtent, 'Veilcaster active tether topExtent').toBeGreaterThanOrEqual(
        veilVisR + 18,
      );
      expect(activeExt.halfWidth, 'Veilcaster active tether halfWidth').toBeGreaterThanOrEqual(
        veilVisR + 18,
      );

      // Broken tether returns to compact base bottomExtent
      const veilcasterBroken: Asher = { ...veilcasterActive, activeTetherCount: 0 };
      spy.mockClear();
      s.sim.ashers = [veilcasterBroken];
      s.renderInterp.snap(s.sim);
      s.syncDamageNumberBossSilhouette(1, veilcasterBroken);
      const brokenExt = spy.mock.calls[0]![3] as BossSilhouetteExtents;
      expect(brokenExt.bottomExtent).toBeCloseTo(veilVisR * 1.04, 5);
    });
  });

  // -------------------------------------------------------------------------
  // Defect 5: [R66-F5 · P2] Expansion FX pools preserve active bright entries
  // -------------------------------------------------------------------------
  describe('[R66-F5 · P2] Expansion FX pools preserve active bright === true slots under dim saturation', () => {
    it('never evicts an active bright === true slot when flooded with !bright entries across all 11 expansion FX pools', () => {
      const { s } = mountHeadlessScene();

      const cases: ReadonlyArray<{
        readonly name: string;
        readonly pool: () => ExpansionPoolEntry[];
        readonly spawn: (x: number, bright: boolean, tick: number) => void;
        readonly readSentinel: (e: ExpansionPoolEntry) => number;
      }> = [
        {
          name: 'arcChainFxPool',
          pool: () => s.arcChainFxPool,
          spawn: (x, bright, tick) => s.spawnArcChainFx(x, 300, x + 20, 320, false, tick, bright),
          readSentinel: (e) => e.fromX ?? -1,
        },
        {
          name: 'bankshotSparkFxPool',
          pool: () => s.bankshotSparkFxPool,
          spawn: (x, bright, tick) => s.spawnBankshotSparkFx(x, 300, 'left', tick, bright),
          readSentinel: (e) => e.x ?? -1,
        },
        {
          name: 'overkillRingFxPool',
          pool: () => s.overkillRingFxPool,
          spawn: (x, bright) => s.spawnOverkillRingFx(x, 300, 48, 0, bright),
          readSentinel: (e) => e.x ?? -1,
        },
        {
          name: 'emberBurstFxPool',
          pool: () => s.emberBurstFxPool,
          spawn: (x, bright, tick) => s.spawnEmberBurstFx(x, 300, 56, 2, tick, bright),
          readSentinel: (e) => e.x ?? -1,
        },
        {
          name: 'quenchConeFxPool',
          pool: () => s.quenchConeFxPool,
          spawn: (x, bright, tick) => s.spawnQuenchConeFx(x, 700, -Math.PI * 0.5, 240, 0.2, tick, bright),
          readSentinel: (e) => e.x ?? -1,
        },
        {
          name: 'fuelAirFxPool',
          pool: () => s.fuelAirFxPool,
          spawn: (x, bright, tick) => s.spawnFuelAirFx(x, 360, 72, tick, bright),
          readSentinel: (e) => e.x ?? -1,
        },
        {
          name: 'bulwarkSlamFxPool',
          pool: () => s.bulwarkSlamFxPool,
          spawn: (x, bright) => s.spawnBulwarkSlamFx(x, DEFENSE_LINE_Y, 220, bright),
          readSentinel: (e) => e.x ?? -1,
        },
        {
          name: 'furnaceBlastFxPool',
          pool: () => s.furnaceBlastFxPool,
          spawn: (x, bright, tick) => s.spawnFurnaceBlastFx(x, 360, 68, 2, tick, bright),
          readSentinel: (e) => e.x ?? -1,
        },
        {
          name: 'resonanceCraterFxPool',
          pool: () => s.resonanceCraterFxPool,
          spawn: (x, bright, tick) => s.spawnResonanceCraterFx(x, 360, 64, tick, bright),
          readSentinel: (e) => e.x ?? -1,
        },
        {
          name: 'capacitorStrikeFxPool',
          pool: () => s.capacitorStrikeFxPool,
          spawn: (x, bright, tick) => s.spawnCapacitorStrikeFx(x, 360, 96, tick, bright),
          readSentinel: (e) => e.x ?? -1,
        },
        {
          name: 'slagMineBlastFxPool',
          pool: () => s.slagMineBlastFxPool,
          spawn: (x, bright, tick) => s.spawnSlagMineBlastFx(x, 360, 72, false, tick, bright),
          readSentinel: (e) => e.x ?? -1,
        },
      ];

      for (const tc of cases) {
        const pool = tc.pool();
        for (let i = 0; i < pool.length; i += 1) {
          pool[i]!.active = false;
        }
        const brightSentinelX = 333.25;
        tc.spawn(brightSentinelX, true, 100);

        // Age slightly & flood with 3x pool capacity of dim entries so cursor wraps multiple times
        const floodCount = pool.length * 3;
        for (let k = 0; k < floodCount; k += 1) {
          for (let i = 0; i < pool.length; i += 1) {
            if (pool[i]!.active && pool[i]!.remainingMs > 20) {
              pool[i]!.remainingMs -= 2;
            }
          }
          tc.spawn(150 + k, false, 101 + k);
        }

        const preserved = pool.find(
          (e) => e.active && e.bright === true && tc.readSentinel(e) === brightSentinelX,
        );
        expect(
          preserved,
          `${tc.name} (cap=${pool.length}): bright slot must survive ${floodCount}x dim saturation`,
        ).toBeDefined();

        // Also confirm oldest dim entry (lowest remainingMs) is recycled first on full pool
        const dimEntries = pool.filter((e) => e.active && !e.bright);
        expect(dimEntries.length).toBe(pool.length - 1);
        if (dimEntries.length >= 2) {
          const oldestDim = dimEntries[0]!;
          const newerDim = dimEntries[1]!;
          oldestDim.remainingMs = 5;
          newerDim.remainingMs = 150;
          const oldestMarker = 444.75;
          tc.spawn(oldestMarker, false, 999);
          expect(tc.readSentinel(oldestDim), `${tc.name}: oldest dim slot recycled first`).toBe(
            oldestMarker,
          );
          expect(preserved!.active && preserved!.bright).toBe(true);
        }
      }
    });

    it('evicts the lowest-remainingMs slot (not cursor % len) for incomingBright === true after dim wrap AND for !incomingBright when all slots are bright', () => {
      const { s } = mountHeadlessScene();
      const pool = s.bulwarkSlamFxPool;
      expect(pool.length).toBe(3);

      // Case 1: Slot 0 bright=true rem=400, Slot 1 bright=false rem=50, Slot 2 bright=false rem=20, cursor=0
      pool[0]!.active = true;
      pool[0]!.bright = true;
      pool[0]!.remainingMs = 400;
      pool[0]!.x = 200;
      pool[1]!.active = true;
      pool[1]!.bright = false;
      pool[1]!.remainingMs = 50;
      pool[1]!.x = 210;
      pool[2]!.active = true;
      pool[2]!.bright = false;
      pool[2]!.remainingMs = 20;
      pool[2]!.x = 220;
      s.bulwarkSlamFxCursor = 0;

      // Dim spawn recycles Slot 2 (remainingMs -> 420) and advances cursor to (2 + 1) % 3 = 0
      s.spawnBulwarkSlamFx(250, DEFENSE_LINE_Y, 220, false);
      expect(pool[2]!.x).toBe(250);
      expect(pool[2]!.remainingMs).toBe(420);
      expect(pool[2]!.bright).toBe(false);
      expect(s.bulwarkSlamFxCursor).toBe(0);

      // Next incomingBright === true spawn MUST evict Slot 1 (remainingMs=50), NOT fresh Slot 0 (bright=true, remainingMs=400)
      s.spawnBulwarkSlamFx(260, DEFENSE_LINE_Y, 220, true);
      expect(pool[0]!.x, 'fresh bright Slot 0 must NOT be evicted by cursor wrap').toBe(200);
      expect(pool[0]!.bright).toBe(true);
      expect(pool[0]!.remainingMs).toBe(400);
      expect(pool[1]!.x, 'oldest Slot 1 (rem=50) must be evicted').toBe(260);
      expect(pool[1]!.bright).toBe(true);
      expect(pool[1]!.remainingMs).toBe(420);
      expect(pool[2]!.x).toBe(250);

      // Case 2: All slots bright === true, cursor = 0 -> !incomingBright must evict lowest remainingMs (Slot 1), not cursor % len (Slot 0)
      pool[0]!.active = true;
      pool[0]!.bright = true;
      pool[0]!.remainingMs = 400;
      pool[0]!.x = 300;
      pool[1]!.active = true;
      pool[1]!.bright = true;
      pool[1]!.remainingMs = 25;
      pool[1]!.x = 310;
      pool[2]!.active = true;
      pool[2]!.bright = true;
      pool[2]!.remainingMs = 180;
      pool[2]!.x = 320;
      s.bulwarkSlamFxCursor = 0;

      s.spawnBulwarkSlamFx(350, DEFENSE_LINE_Y, 220, false);
      expect(pool[0]!.x, 'fresh bright Slot 0 must NOT be evicted when all slots are bright').toBe(
        300,
      );
      expect(pool[0]!.remainingMs).toBe(400);
      expect(pool[1]!.x, 'lowest-remainingMs bright Slot 1 (rem=25) must be evicted').toBe(350);
      expect(pool[1]!.bright).toBe(false);
      expect(pool[1]!.remainingMs).toBe(420);
      expect(pool[2]!.x).toBe(320);
      expect(pool[2]!.remainingMs).toBe(180);
    });
  });
});
