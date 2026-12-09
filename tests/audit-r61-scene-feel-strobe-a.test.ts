import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  computeBossVisualRadius,
  computeBossWalkInRenderY,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  type AccessibilitySettings,
  type BossSilhouetteExtents,
  type BulwarkAuraTone,
  type DamageNumberItem,
  type DamageNumberPool,
  type DamageNumberSpawnParams,
  type GraphicsLike,
  type PendingImpactSlash,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  FIXED_DT_MS,
  TURRET_X,
  TURRET_Y,
  type Asher,
  type SimEvent,
  type SimState,
  type VacuumSlipstreamLane,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 SC 2.3.1 & SC 1.4.11 Exact Multi-Layer Float & 8-Bit Audit Helpers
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

class R61RecordingGraphics implements GraphicsLike {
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

interface QuenchSlot {
  active: boolean;
  x: number;
  y: number;
  angle: number;
  rangePx: number;
  halfAngleRad: number;
  bright?: boolean;
  seed: number;
  remainingMs: number;
  lifeMs: number;
}

interface BulwarkSlot {
  active: boolean;
  x: number;
  y: number;
  radiusPx: number;
  bright?: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface FuelAirSlot {
  active: boolean;
  bright: boolean;
  remainingMs: number;
}

interface ArcChainSlot {
  active: boolean;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  viaPylon: boolean;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface R61SceneAccess {
  sim: SimState;
  time: { now: number };
  worldGfx: R61RecordingGraphics;
  fxGfx: R61RecordingGraphics;
  hudGfx: R61RecordingGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  armoryOpen: boolean;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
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
  hitstopController: {
    trigger: (kind: 'crit' | 'boss_kill' | 'phase_break') => boolean;
    reset: () => void;
    isFrozen: boolean;
  };
  frameDamageNumberStrobeDtMs?: number;
  damageNumberPool: DamageNumberPool;
  damageNumberRenderer: {
    render: (
      items: readonly DamageNumberItem[],
      pendingSlashes?: readonly PendingImpactSlash[],
      flashIntensity?: number,
      dtMs?: number,
    ) => void;
    clear: () => void;
    globalBrightCdMs?: number;
    lastSceneTimeNow?: number;
  };
  soundEngine: {
    playBossTetherBreak: () => boolean;
    consumeSimEvents: (events: readonly SimEvent[]) => void;
  };
  suppressedTetherBreakAudioEventsScratch?: SimEvent[];
  damageAggregator: {
    enqueue: (hit: DamageNumberSpawnParams) => boolean;
    clear: () => void;
  };
  lookupAsherPosition: (targetId: string) => {
    readonly x: number;
    readonly y: number;
    readonly entityTopClearancePx?: number | undefined;
    readonly entityBottomClearancePx?: number | undefined;
    readonly entityBarHalfWidthPx?: number | undefined;
  } | null;
  expansionBrightCooldownMs: number;
  expansionBrightBurstTick: number;
  expansionBrightBurstState: boolean;
  expansionBrightOwnerMask: number;
  vacuumLaneBrightCooldownMs: number;
  vacuumLaneBrightCount: number;
  vacuumLaneMaxSeenId?: number;
  isVacuumLaneBright: (laneId: number) => boolean;
  resetVacuumLaneBrightTracking: () => void;
  arcChainBrightCooldownMs: number;
  aegisDischargeFlashMs: number;
  aegisDischargeBrightCooldownMs: number;
  aegisDischargeFlashBright: boolean;
  quenchConeBrightCooldownMs?: number;
  bulwarkSlamBrightCooldownMs?: number;
  sparkBrightCooldownMs: number;
  quenchConeFxPool: QuenchSlot[];
  bulwarkSlamFxPool: BulwarkSlot[];
  fuelAirFxPool: FuelAirSlot[];
  arcChainFxPool: ArcChainSlot[];
  quenchOptScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    alphaScale?: number;
    seed: number;
  };
  bulwarkOptScratch: {
    flashEnabled: boolean;
    flashIntensity: number;
    alphaScale?: number;
  };
  renderInterp: {
    snap: (sim: SimState) => void;
    captureBeforeTick: (sim: SimState) => void;
  };
  capturePreStepAsherSnapshots: () => void;
  syncDamageNumberBossSilhouette: (renderAlpha?: number, activeBossOverride?: Asher | null) => void;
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
  events: { emit: (ev: string) => void };
}

const activeScenes: AshtideScene[] = [];

function mountHeadlessScene(): { scene: AshtideScene; s: R61SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as R61SceneAccess;
  s.worldGfx = new R61RecordingGraphics();
  s.fxGfx = new R61RecordingGraphics();
  s.hudGfx = new R61RecordingGraphics();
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

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 1001,
    kind: 'ash-dragger',
    name: '灰烬拖行者',
    archetype: 'crawler',
    isBoss: false,
    x: TURRET_X,
    y: 400,
    vx: 0,
    vy: 0,
    radius: 12,
    hp: 60,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.1,
    speed: 40,
    contactDamage: 8,
    reward: 5,
    formIndex: 0,
    hitFlashMs: 0,
    entranceComplete: true,
    ...overrides,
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

describe('[R61-Scene-Feel-Strobe-BatchA] 6-item strobe closure, Flash-OFF contrast & live feel wiring', () => {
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

  // -------------------------------------------------------------------------
  // 1. [R59-D2 · P1] syncVacuumLaneBrightStates: monotonic watermark + pre-aged cooldown arm
  // -------------------------------------------------------------------------
  it('1. [R59-D2 · P1] prevents >8 overflow vacuum lanes from promoting false->true after slot expiry and immediately arms 340ms cooldown on pre-aged bright grant', () => {
    const { s } = mountHeadlessScene();
    s.resetExpansionFxPools();
    s.sim.tick = 400;

    // 1A. Spawn 10 concurrent vacuum lanes (ids 101..110). Lane 101 is bright; 102..110 are throttled (109, 110 overflow > 8 table slots).
    const tenLanes: VacuumSlipstreamLane[] = [];
    for (let k = 0; k < 10; k += 1) {
      tenLanes.push({
        id: 101 + k,
        x0: TURRET_X + (k === 0 ? -80 : 80),
        y0: 260,
        x1: TURRET_X + (k === 0 ? -80 : 80),
        y1: 560,
        halfWidthPx: 20,
        remainingTicks: 108,
        maxTicks: 108,
        createdAtTick: 400,
      });
    }
    s.sim.vacuumLanes = tenLanes;
    s.renderWorld(1);
    expect(s.isVacuumLaneBright(101)).toBe(true);
    expect(s.isVacuumLaneBright(109)).toBe(false);
    expect(s.isVacuumLaneBright(110)).toBe(false);
    expect(s.vacuumLaneMaxSeenId, 'watermark advances across overflow lanes to 110').toBe(110);

    // Expire cooldown (>= 340ms) AND expire lane 101 & 102 so table slots open up for overflow lanes 109 & 110!
    s.updateVisualEffects(340, 340, 0, 340);
    expect(s.expansionBrightCooldownMs).toBe(0);
    s.sim.tick = 421;
    s.sim.vacuumLanes = tenLanes.slice(2).map((l) => ({ ...l, remainingTicks: 87 }));
    s.renderWorld(1);
    expect(
      s.isVacuumLaneBright(109),
      'overflow lane 109 (id <= maxSeenId=110) MUST stay false permanently after slot expiry',
    ).toBe(false);
    expect(
      s.isVacuumLaneBright(110),
      'overflow lane 110 (id <= maxSeenId=110) MUST stay false permanently after slot expiry',
    ).toBe(false);

    // Expire another slot and spawn brand-new lane 111 (> maxSeenId=110) -> MAY acquire bright cleanly
    s.sim.vacuumLanes = [
      ...s.sim.vacuumLanes.slice(1),
      {
        id: 111,
        x0: TURRET_X - 40,
        y0: 260,
        x1: TURRET_X - 40,
        y1: 560,
        halfWidthPx: 20,
        remainingTicks: 108,
        maxTicks: 108,
        createdAtTick: 421,
      },
    ];
    s.renderWorld(1);
    expect(s.isVacuumLaneBright(111), 'brand-new lane 111 (> maxSeenId) acquires bright').toBe(true);
    expect(s.vacuumLaneMaxSeenId).toBe(111);

    // resetVacuumLaneBrightTracking resets watermark back to 0
    s.resetVacuumLaneBrightTracking();
    expect(s.vacuumLaneMaxSeenId).toBe(0);

    // 1B. Pre-aged bright grant MUST immediately arm 340ms shared & vacuum cooldowns + owner bit + burst state
    //     so another expansion FX or fresh vacuum lane CANNOT fire full-bright 1 tick (16.67ms) later!
    s.resetExpansionFxPools();
    s.sim.tick = 500;
    s.sim.vacuumLanes = [
      {
        id: 201,
        x0: TURRET_X - 80,
        y0: 260,
        x1: TURRET_X - 80,
        y1: 560,
        halfWidthPx: 18,
        remainingTicks: 50,
        maxTicks: 84,
        createdAtTick: 470,
      },
    ];
    s.renderWorld(1);
    expect(s.isVacuumLaneBright(201), 'pre-aged lane 201 granted bright').toBe(true);
    expect(s.expansionBrightCooldownMs, 'pre-aged bright lane immediately arms 340ms shared gate').toBe(340);
    expect(s.vacuumLaneBrightCooldownMs, 'pre-aged bright lane immediately arms 340ms vacuum gate').toBe(340);
    expect(s.expansionBrightOwnerMask, 'pre-aged bright lane sets EXPANSION_OWNER_VACUUM owner bit').not.toBe(0);

    // 1 tick (16.67ms) later: neither an expansion FX nor a new vacuum lane may fire bright!
    s.updateVisualEffects(16.67, 16.67, 0, 16.67);
    s.sim.tick = 501;
    s.consumeSimEvents([
      { type: 'fuel_air_blast', tick: 501, x: TURRET_X, y: 400, radiusPx: 80, damage: 100 },
    ]);
    expect(
      s.fuelAirFxPool[0]!.bright,
      'expansion FX 1 tick (16.67ms) after pre-aged bright vacuum lane MUST be throttled',
    ).toBe(false);

    s.sim.vacuumLanes = [
      {
        id: 202,
        x0: TURRET_X + 60,
        y0: 260,
        x1: TURRET_X + 60,
        y1: 560,
        halfWidthPx: 18,
        remainingTicks: 108,
        maxTicks: 108,
        createdAtTick: 501,
      },
    ];
    s.renderWorld(1);
    expect(
      s.isVacuumLaneBright(202),
      'fresh vacuum lane 1 tick after pre-aged bright lane MUST be throttled',
    ).toBe(false);
  });

  // -------------------------------------------------------------------------
  // 2. [R60-F1 · P0] + [R58-F1 · P0] Unify #49 shield_discharge, #23 quench_cone, #50 bulwark_slam
  // -------------------------------------------------------------------------
  it('2. [R60-F1 + R58-F1 · P0] unifies #49/#23/#50 onto acquireExpansionBright + controllerStrobeDtMs hitstop lockstep, passes alphaScale, and holds stacked throttled |ΔL| < 0.09', () => {
    const { s } = mountHeadlessScene();
    const allBgs = buildAllAuditBackgrounds();

    // 2A. Cross-gating: #49 shield_discharge bright throttles #23 quench_cone & #50 bulwark_slam & fuel_air_blast within 340ms
    s.resetExpansionFxPools();
    s.consumeSimEvents([
      { type: 'shield_discharge', tick: 100, shieldSpent: 20, shieldRemaining: 30 },
    ]);
    expect(s.aegisDischargeFlashBright).toBe(true);
    expect(s.expansionBrightCooldownMs, '#49 arms shared 340ms expansion gate').toBe(340);
    expect(s.aegisDischargeBrightCooldownMs).toBe(340);

    s.updateVisualEffects(60, 60, 0, 60);
    s.consumeSimEvents([
      {
        type: 'quench_cone',
        tick: 104,
        x: TURRET_X,
        y: TURRET_Y,
        angle: -Math.PI * 0.5,
        rangePx: 255,
        halfAngleRad: 0.21,
        ventedHeat: 25,
        hitCount: 2,
      },
      {
        type: 'bulwark_slam',
        tick: 105,
        x: TURRET_X,
        y: DEFENSE_LINE_Y,
        radiusPx: 220,
        damage: 90,
        hitCount: 3,
      },
    ]);
    expect(s.quenchConeFxPool[0]!.bright, '#23 quench_cone throttled inside #49 340ms window').toBe(false);
    expect(s.bulwarkSlamFxPool[0]!.bright, '#50 bulwark_slam throttled inside #49 340ms window').toBe(false);

    // 2B. Reverse cross-gating: #23 quench_cone bright arms shared gate & throttles #49 and #50
    s.resetExpansionFxPools();
    s.consumeSimEvents([
      {
        type: 'quench_cone',
        tick: 200,
        x: TURRET_X,
        y: TURRET_Y,
        angle: -Math.PI * 0.5,
        rangePx: 255,
        halfAngleRad: 0.21,
        ventedHeat: 25,
        hitCount: 2,
      },
    ]);
    expect(s.quenchConeFxPool[0]!.bright).toBe(true);
    expect(s.expansionBrightCooldownMs, '#23 arms shared 340ms gate').toBe(340);
    expect(s.quenchConeBrightCooldownMs).toBe(340);
    s.updateVisualEffects(60, 60, 0, 60);
    s.consumeSimEvents([
      { type: 'shield_discharge', tick: 204, shieldSpent: 15, shieldRemaining: 20 },
      { type: 'bulwark_slam', tick: 205, x: TURRET_X, y: DEFENSE_LINE_Y, radiusPx: 220, damage: 90, hitCount: 3 },
    ]);
    expect(s.aegisDischargeFlashBright, '#49 throttled inside #23 340ms window').toBe(false);
    expect(s.bulwarkSlamFxPool[0]!.bright, '#50 throttled inside #23 340ms window').toBe(false);

    // 2C. #50 bulwark_slam bright arms shared gate & throttles #23 and #49
    s.resetExpansionFxPools();
    s.consumeSimEvents([
      { type: 'bulwark_slam', tick: 300, x: TURRET_X, y: DEFENSE_LINE_Y, radiusPx: 220, damage: 90, hitCount: 3 },
    ]);
    expect(s.bulwarkSlamFxPool[0]!.bright).toBe(true);
    expect(s.expansionBrightCooldownMs, '#50 arms shared 340ms gate').toBe(340);
    expect(s.bulwarkSlamBrightCooldownMs).toBe(340);

    // 2D. Hitstop lockstep: aegisDischargeBrightCooldownMs, quenchConeBrightCooldownMs, bulwarkSlamBrightCooldownMs
    //     MUST drain on controllerStrobeDtMs (0 during hitstop effDtMs=0), NOT safeStrobeDtMs!
    s.resetExpansionFxPools();
    s.consumeSimEvents([
      { type: 'shield_discharge', tick: 400, shieldSpent: 20, shieldRemaining: 30 },
    ]);
    s.updateVisualEffects(320, 320, 0, 320);
    expect(s.expansionBrightCooldownMs).toBe(20);
    expect(s.aegisDischargeBrightCooldownMs).toBe(20);
    // Hitstop frame (effDtMs=0, safeStrobeDtMs=20): aegisDischargeBrightCooldownMs MUST stay 20 (never drop to 0!)
    s.updateVisualEffects(20, 0, 20, 20);
    expect(s.aegisDischargeBrightCooldownMs, '#49 cooldown locked during hitstop').toBe(20);
    expect(s.expansionBrightCooldownMs, 'shared gate locked during hitstop').toBe(20);
    // Subsequent #23 during hitstop must stay throttled (hasActiveExpansionBrightOwner sees aegis still 20ms > 0)
    s.consumeSimEvents([
      {
        type: 'quench_cone',
        tick: 401,
        x: TURRET_X,
        y: TURRET_Y,
        angle: -Math.PI * 0.5,
        rangePx: 255,
        halfAngleRad: 0.21,
        ventedHeat: 25,
        hitCount: 2,
      },
    ]);
    expect(s.quenchConeFxPool[0]!.bright, 'hitstop must not let #49 leak owner check').toBe(false);

    // 2E. Throttled rendering: passes alphaScale <= 0.14 on #23 & #50, scales #49 alpha <= 0.14 * inv,
    //     omits 0x0d1015 dark backing, zero strokePath, and composite |ΔL| < 0.09 (float & 8-bit)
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
      s.fxGfx.clear();
      s.renderWorld(1);
      const baseFxTris = s.fxGfx.triangles.slice();

      // Arm cooldown via external owner so #49, #23, #50 all spawn throttled simultaneously
      s.expansionBrightCooldownMs = 260;
      s.consumeSimEvents([
        { type: 'shield_discharge', tick: 500, shieldSpent: 20, shieldRemaining: 30 },
        {
          type: 'quench_cone',
          tick: 501,
          x: TURRET_X,
          y: DEFENSE_LINE_Y,
          angle: -Math.PI * 0.5,
          rangePx: 240,
          halfAngleRad: 0.24,
          ventedHeat: 25,
          hitCount: 2,
        },
        {
          type: 'bulwark_slam',
          tick: 502,
          x: TURRET_X,
          y: DEFENSE_LINE_Y,
          radiusPx: 220,
          damage: 90,
          hitCount: 3,
        },
      ]);
      expect(s.aegisDischargeFlashBright).toBe(false);
      expect(s.quenchConeFxPool[0]!.bright).toBe(false);
      expect(s.bulwarkSlamFxPool[0]!.bright).toBe(false);

      s.fxGfx.clear();
      s.renderWorld(1);
      const fxTris = extractInsertedTris(baseFxTris, s.fxGfx.triangles);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(fxTris.length, `${flashCfg.label}: throttled #49+#23+#50 emit calm triangles`).toBeGreaterThan(0);
      expect(s.quenchOptScratch.alphaScale, '#23 passes throttled alphaScale <= 0.14/3').toBeLessThanOrEqual(0.14 / 3 + 1e-6);
      expect(s.bulwarkOptScratch.alphaScale, '#50 passes throttled alphaScale <= 0.14/3').toBeLessThanOrEqual(0.14 / 3 + 1e-6);
      for (const tri of fxTris) {
        expect(tri.color, `${flashCfg.label}: throttled #49+#23+#50 omit 0x0d1015 dark backing`).not.toBe(BACKING_DARK_HEX);
      }
      const audit = measureMaxRasterDeltaL(fxTris, allBgs, 2.0);
      expect(
        audit.maxFloat,
        `${flashCfg.label} stacked throttled #49+#23+#50 float |ΔL|=${audit.maxFloat.toFixed(4)} < 0.09 (${audit.worstLabel})`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(
        audit.max8Bit,
        `${flashCfg.label} stacked throttled #49+#23+#50 8-bit |ΔL|=${audit.max8Bit.toFixed(4)} < 0.09 (${audit.worstLabel})`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    }

    // 2F. [R68-P1-1] Live enterUpgradePhase preserves active cooldowns while direct resetExpansionFxPools clears them
    s.quenchConeBrightCooldownMs = 200;
    s.bulwarkSlamBrightCooldownMs = 200;
    s.enterUpgradePhase();
    expect(s.quenchConeBrightCooldownMs).toBe(200);
    expect(s.bulwarkSlamBrightCooldownMs).toBe(200);
    s.resetExpansionFxPools();
    expect(s.quenchConeBrightCooldownMs).toBe(0);
    expect(s.bulwarkSlamBrightCooldownMs).toBe(0);
  });

  // -------------------------------------------------------------------------
  // 3. [R60-F2 · P1] + [R56-F2 · P1] PhaserDamageNumberRenderer dtMs + Fail-Closed Clock
  // -------------------------------------------------------------------------
  it('3. [R60-F2 + R56-F2 · P1] passes authoritative frameDamageNumberStrobeDtMs (<=50ms hitch, 0 on hitstop/armory/repeat-render) and fails closed on time=0/NaN/negative with visualTimeMs += wallSafeDt', () => {
    const { scene, s } = mountHeadlessScene();
    const renderSpy = vi.spyOn(s.damageNumberRenderer, 'render');

    // Establish baseline positive monotonic clock at t=1000ms
    s.time.now = 1000;
    scene.update(1000, 16);
    expect(s.lastUpdateClockMs).toBe(1000);
    expect(renderSpy).toHaveBeenCalled();
    expect(renderSpy.mock.calls[0]![3], 'normal frame passes 4th arg dtMs=16').toBe(16);

    // 3A. 400ms hitch: scene.time.now jumps +400ms & delta=400 -> 4th arg MUST be clamped <= 50ms (MAX_FRAME_DELTA_MS),
    //     and visualTimeMs MUST advance by wallSafeDt (50ms), NEVER raw 400ms!
    renderSpy.mockClear();
    const visBeforeHitch = s.visualTimeMs;
    s.time.now = 1400;
    scene.update(1400, 400);
    expect(renderSpy.mock.calls[0]![3], '400ms hitch caps damageNumberRenderer dtMs to 50ms').toBe(50);
    expect(s.visualTimeMs - visBeforeHitch, '400ms hitch advances visualTimeMs by clamped 50ms').toBe(50);

    // 3B. Hitstop freeze while scene.time.now jumps +500ms -> 4th arg dtMs MUST be 0!
    renderSpy.mockClear();
    s.hitstopController.trigger('boss_kill');
    s.time.now = 1900;
    scene.update(1416, 16);
    expect(renderSpy.mock.calls[0]![3], 'hitstop frozen passes dtMs=0 to damageNumberRenderer').toBe(0);
    s.hitstopController.reset();

    // 3C. Armory pause while scene.time.now jumps +500ms -> 4th arg dtMs MUST be 0!
    renderSpy.mockClear();
    s.armoryOpen = true;
    s.time.now = 2400;
    scene.update(1432, 16);
    if (renderSpy.mock.calls.length > 0) {
      expect(renderSpy.mock.calls[0]![3], 'armoryOpen passes dtMs=0').toBe(0);
    }
    s.armoryOpen = false;

    // 3D. Repeated renderWorld(1) inside same frame must NOT double-drain (2nd call receives dtMs=0)
    renderSpy.mockClear();
    scene.update(1448, 16);
    expect(renderSpy.mock.calls[0]![3]).toBe(16);
    s.renderWorld(1);
    expect(renderSpy.mock.calls[1]![3], 'repeated renderWorld in same frame passes dtMs=0').toBe(0);

    // 3E. [R56-F2] Once lastUpdateClockMs > 0 (1448), time === 0, NaN, negative, Infinity ALL fail closed (wallSafeDt=0)!
    const clockWatermark = s.lastUpdateClockMs;
    expect(clockWatermark).toBe(1448);
    for (const badTime of [0, Number.NaN, -50, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      s.sparkBrightCooldownMs = 340;
      const visBefore = s.visualTimeMs;
      renderSpy.mockClear();
      scene.update(badTime, 40);
      expect(s.lastUpdateClockMs, `badTime=${String(badTime)} keeps watermark=${clockWatermark}`).toBe(clockWatermark);
      expect(s.sparkBrightCooldownMs, `badTime=${String(badTime)} fails closed (0ms cooldown drain)`).toBe(340);
      expect(s.visualTimeMs, `badTime=${String(badTime)} freezes visualTimeMs`).toBe(visBefore);
      expect(renderSpy.mock.calls[0]![3], `badTime=${String(badTime)} passes dtMs=0`).toBe(0);
    }

    // 3F. Spoofed delta (wall=+16ms, delta=50ms): visualTimeMs advances by wallSafeDt=16, NOT rawDt=50!
    const visBeforeSpoof = s.visualTimeMs;
    scene.update(1464, 50);
    expect(s.visualTimeMs - visBeforeSpoof, 'spoofed delta advances visualTimeMs by wallSafeDt=16 only').toBe(16);

    // 3G. [R64-F1] startNewRun calls damageNumberRenderer.clear() (NOT render) and zeroes frameDamageNumberStrobeDtMs
    const clearSpy = vi.spyOn(s.damageNumberRenderer, 'clear');
    renderSpy.mockClear();
    s.frameDamageNumberStrobeDtMs = 24;
    s.startNewRun(20261206);
    expect(clearSpy, 'startNewRun calls damageNumberRenderer.clear()').toHaveBeenCalledTimes(1);
    expect(renderSpy, 'startNewRun does not call damageNumberRenderer.render()').not.toHaveBeenCalled();
    expect(s.frameDamageNumberStrobeDtMs, 'startNewRun zeroes frameDamageNumberStrobeDtMs').toBe(0);
    clearSpy.mockRestore();
    renderSpy.mockRestore();
  });

  // -------------------------------------------------------------------------
  // 4. [R61-F2 · P1] Flash-OFF Tether-Snap Arc Bolt Full Contrast & Cooldown Arm
  // -------------------------------------------------------------------------
  it('4. [R61-F2 · P1] grants bright=true on first Flash-OFF Boss shield tether snap (CR >= 3.05:1 & arms 340ms cooldown) while throttling 2nd rapid snap', () => {
    const { s } = mountHeadlessScene();
    const allBgs = buildAllAuditBackgrounds();
    s.resetExpansionFxPools();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

    const boss = makeAsher({
      id: 6100,
      kind: 'tidebringer-veilcaster',
      tidebringerId: 'tidebringer-veilcaster',
      archetype: 'warden',
      isBoss: true,
      x: TURRET_X,
      y: 260,
      radius: 26,
      hp: 2000,
      maxHp: 2000,
      formIndex: 1,
      activeTetherCount: 2,
      shieldTetherReduction: 0.45,
    });
    const escort1 = makeAsher({
      id: 6101,
      kind: 'ash-dragger',
      x: TURRET_X - 80,
      y: 340,
      radius: 14,
      hp: 50,
      maxHp: 50,
      summonerBossId: boss.id,
    });
    const escort2 = makeAsher({
      id: 6102,
      kind: 'ash-dragger',
      x: TURRET_X + 80,
      y: 340,
      radius: 14,
      hp: 50,
      maxHp: 50,
      summonerBossId: boss.id,
    });

    // Capture baseline fxGfx
    s.sim.ashers = [boss, escort1, escort2];
    s.renderInterp.snap(s.sim);
    s.fxGfx.clear();
    s.renderWorld(1);
    const baseFxTris = s.fxGfx.triangles.slice();

    // Snap #1 under Flash-OFF: escort1 killed, boss activeTetherCount 2 -> 1
    s.sim.tick = 150;
    s.capturePreStepAsherSnapshots();
    boss.activeTetherCount = 1;
    s.sim.ashers = [boss, escort2];
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 150,
        targetId: escort1.id,
        kind: escort1.kind,
        isBoss: false,
        x: escort1.x,
        y: escort1.y,
        radius: escort1.radius,
        isSplit: false,
        reward: 5,
        overkillDamage: 10,
        angle: -Math.PI / 2,
        isCrit: false,
      },
    ]);

    const snapArc1 = s.arcChainFxPool.find((e) => e.active);
    expect(snapArc1, 'first Flash-OFF tether snap spawns arc bolt').toBeDefined();
    expect(snapArc1!.bright, 'first Flash-OFF tether snap MUST have bright=true').toBe(true);
    expect(s.arcChainBrightCooldownMs, 'first Flash-OFF tether snap arms 340ms arc cooldown').toBe(340);
    expect(s.expansionBrightCooldownMs, 'first Flash-OFF tether snap arms 340ms shared gate').toBe(340);

    // Render Flash-OFF arc bolt and verify high contrast (>= 3.05:1 with dark backing, NOT 0.14 throttled alpha)
    s.fxGfx.clear();
    s.renderWorld(1);
    const snapTris = extractInsertedTris(baseFxTris, s.fxGfx.triangles);
    expect(snapTris.some((t) => t.color === BACKING_DARK_HEX), 'Flash-OFF bright tether snap paints dark backing').toBe(true);
    const brightestBoltTri = snapTris
      .filter((t) => t.color !== BACKING_DARK_HEX)
      .reduce<RecordedTri | null>((best, t) => (!best || t.alpha > best.alpha ? t : best), null);
    expect(brightestBoltTri).not.toBeNull();
    expect(brightestBoltTri!.alpha, 'Flash-OFF tether snap renders at full Flash-OFF alpha (> 0.5), not 0.14').toBeGreaterThan(0.5);
    const darkBackedCr = contrastRatioRgb(unpackHex(brightestBoltTri!.color), unpackHex(BACKING_DARK_HEX));
    expect(darkBackedCr, `Flash-OFF tether snap contrast=${darkBackedCr.toFixed(2)}:1 >= 3.05:1`).toBeGreaterThanOrEqual(3.05);
    expect(allBgs.length).toBeGreaterThan(0);

    // Snap #2 60ms later (< 340ms): MUST throttle bright=false
    s.updateVisualEffects(60, 60, 0, 60);
    s.sim.tick = 154;
    s.capturePreStepAsherSnapshots();
    boss.activeTetherCount = 0;
    s.sim.ashers = [boss];
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 154,
        targetId: escort2.id,
        kind: escort2.kind,
        isBoss: false,
        x: escort2.x,
        y: escort2.y,
        radius: escort2.radius,
        isSplit: false,
        reward: 5,
        overkillDamage: 10,
        angle: -Math.PI / 2,
        isCrit: false,
      },
    ]);
    const activeArcs = s.arcChainFxPool.filter((e) => e.active);
    const snapArc2 = activeArcs.find((e) => e !== snapArc1);
    expect(snapArc2, 'second rapid Flash-OFF tether snap spawns throttled arc').toBeDefined();
    expect(snapArc2!.bright, 'second rapid Flash-OFF tether snap within 340ms stays bright=false').toBe(false);
  });

  // -------------------------------------------------------------------------
  // 5. Non-Boss Bar Clearances (incl. slag-aegis wide 1.22x shield bar) & Boss Silhouette Extents
  // -------------------------------------------------------------------------
  it('5. wires exact non-Boss bar clearances (slag-aegis wide shield bar overhead & flipped-below, Boss undefined) into enqueue + lookupAsherPosition and Boss silhouette extents zero-GC', () => {
    const { s } = mountHeadlessScene();
    const enqueueSpy = vi.spyOn(s.damageAggregator, 'enqueue');

    // 5A. Living slag-aegis (r=20, hp=42, shield=155 -> isGlassCoreHeavyShield, 1.22x wide shield bar) overhead at y=400
    const aegis = makeAsher({
      id: 7001,
      kind: 'slag-aegis',
      archetype: 'armored',
      x: TURRET_X,
      y: 400,
      radius: 20,
      hp: 40,
      maxHp: 42,
      shield: 155,
      maxShield: 155,
    });
    const dragger = makeAsher({
      id: 7002,
      kind: 'ash-dragger',
      archetype: 'crawler',
      x: TURRET_X - 80,
      y: 400,
      radius: 12,
      hp: 40,
      maxHp: 60,
      shield: 0,
      maxShield: 0,
    });
    const boss = makeAsher({
      id: 7003,
      kind: 'tidebringer-ashencrown',
      tidebringerId: 'tidebringer-ashencrown',
      archetype: 'warden',
      isBoss: true,
      x: TURRET_X,
      y: 260,
      radius: 26,
      hp: 3000,
      maxHp: 3000,
      formIndex: 3,
    });
    s.sim.ashers = [boss, aegis, dragger];
    s.renderInterp.snap(s.sim);

    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 120,
        targetId: aegis.id,
        x: aegis.x,
        y: aegis.y,
        damage: 18,
        hpDamage: 0,
        shieldDamage: 18,
        armorMitigated: 0,
        isCrit: false,
        angle: -Math.PI / 2,
        hardness: 0.95,
        flashMs: 40,
        piercedCount: 0,
      },
      {
        type: 'hit',
        tick: 120,
        targetId: dragger.id,
        x: dragger.x,
        y: dragger.y,
        damage: 20,
        hpDamage: 20,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: false,
        angle: -Math.PI / 2,
        hardness: 0.1,
        flashMs: 40,
        piercedCount: 0,
      },
      {
        type: 'hit',
        tick: 120,
        targetId: boss.id,
        x: boss.x,
        y: boss.y,
        damage: 50,
        hpDamage: 50,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: false,
        angle: -Math.PI / 2,
        hardness: 0.2,
        flashMs: 40,
        piercedCount: 0,
      },
    ]);

    expect(enqueueSpy).toHaveBeenCalledTimes(3);
    const aegisHit = enqueueSpy.mock.calls[0]![0];
    const draggerHit = enqueueSpy.mock.calls[1]![0];
    const bossHit = enqueueSpy.mock.calls[2]![0];

    // slag-aegis overhead: barY = y-20-15, shY = barY-6.5, backing top = shY-2 -> 23.5 -> ceil 24px;
    // barW = max(36, 45)=45, shW = round(45*1.22)=55, halfW + 2.5 backing = 30px (>= 29px)
    expect(aegisHit.entityTopClearancePx, 'slag-aegis overhead topClearancePx=24').toBe(24);
    expect(aegisHit.entityBottomClearancePx, 'slag-aegis overhead bottomClearancePx=0').toBe(0);
    expect(aegisHit.entityBarHalfWidthPx, 'slag-aegis wide 1.22x shield barHalfWidthPx >= 29').toBeGreaterThanOrEqual(29);

    // ash-dragger unshielded overhead: barY = y-12-15, rim top = barY-1.5 -> 16.5 -> ceil 17px
    expect(draggerHit.entityTopClearancePx, 'ash-dragger overhead topClearancePx=17').toBe(17);
    expect(draggerHit.entityBottomClearancePx).toBe(0);
    expect(draggerHit.entityBarHalfWidthPx, 'ash-dragger barHalfWidthPx=20').toBe(20);

    // Boss (r >= 30) MUST pass undefined for all 3 clearance fields!
    expect(bossHit.entityTopClearancePx).toBeUndefined();
    expect(bossHit.entityBottomClearancePx).toBeUndefined();
    expect(bossHit.entityBarHalfWidthPx).toBeUndefined();

    // 5B. lookupAsherPosition (used by syncTargetPositions) returns exact clearances zero-GC and tracks flip-below & shield-break!
    const lookupRef1 = s.lookupAsherPosition(String(aegis.id));
    expect(lookupRef1).not.toBeNull();
    expect(lookupRef1!.entityTopClearancePx).toBe(24);
    expect(lookupRef1!.entityBottomClearancePx).toBe(0);
    expect(lookupRef1!.entityBarHalfWidthPx).toBeGreaterThanOrEqual(29);

    // Move slag-aegis near top HUD (y=92) so its bar flips below -> top=0, bot>=27, barHalfW>=29 (reusing exact same scratch object!)
    aegis.y = 92;
    s.renderInterp.snap(s.sim);
    const lookupRef2 = s.lookupAsherPosition(String(aegis.id));
    expect(lookupRef2, 'lookupAsherPosition reuses zero-GC scratch object').toBe(lookupRef1);
    expect(lookupRef2!.entityTopClearancePx, 'flipped-below slag-aegis topClearancePx=0').toBe(0);
    expect(lookupRef2!.entityBottomClearancePx, 'flipped-below slag-aegis bottomClearancePx>=27').toBeGreaterThanOrEqual(27);
    expect(lookupRef2!.entityBarHalfWidthPx).toBeGreaterThanOrEqual(29);

    // Break slag-aegis shield at y=400 -> top drops from 24 to 17, barHalfW drops below 20
    aegis.y = 400;
    aegis.shield = 0;
    s.renderInterp.snap(s.sim);
    const lookupBroken = s.lookupAsherPosition(String(aegis.id));
    expect(lookupBroken!.entityTopClearancePx).toBe(17);
    expect(lookupBroken!.entityBarHalfWidthPx).toBeLessThan(20);

    // 5B-R2. Exact drawAsher parity for shieldTopPad / TOP_ENGAGE_Y + 1, computeAsherBelowBarOffset,
    //        hasDarkShieldBacking (!isWarden), glass-core heavy shield, and Swarm-LOD clearances:
    aegis.shield = 155;
    // (i) slag-aegis (r=20, shield>0, no Boss HUD) at y=114 -> overheadTopEdge=71.5 < TOP_ENGAGE_Y+1 (75) -> flipped below!
    s.bossBarBoundsApplied = false;
    s.bossLawBadgeVisible = false;
    aegis.y = 114;
    s.renderInterp.snap(s.sim);
    const aegisFlipBand = s.lookupAsherPosition(String(aegis.id));
    expect(aegisFlipBand!.entityTopClearancePx, 'slag-aegis y=114 flips below under TOP_ENGAGE_Y+1=75').toBe(0);
    expect(aegisFlipBand!.entityBottomClearancePx, 'slag-aegis y=114 flipped-below botClear=27').toBe(27);
    expect(aegisFlipBand!.entityBarHalfWidthPx).toBe(30);

    // At y=118 (overheadTopEdge=75.5 >= 75) -> overhead
    aegis.y = 118;
    s.renderInterp.snap(s.sim);
    const aegisAboveBand = s.lookupAsherPosition(String(aegis.id));
    expect(aegisAboveBand!.entityTopClearancePx, 'slag-aegis y=118 stays overhead').toBe(24);
    expect(aegisAboveBand!.entityBottomClearancePx).toBe(0);

    // (ii) Under Boss HUD (110 + shieldTopPad = 111): y=153 (overheadTopEdge=110.5 < 111) flips below; y=154 stays overhead
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = false;
    aegis.y = 153;
    s.renderInterp.snap(s.sim);
    const aegisBossHudFlip = s.lookupAsherPosition(String(aegis.id));
    expect(aegisBossHudFlip!.entityTopClearancePx, 'slag-aegis y=153 flips below under Boss HUD 110+1=111').toBe(0);
    expect(aegisBossHudFlip!.entityBottomClearancePx, 'slag-aegis y=153 flipped-below botClear=27').toBe(27);
    aegis.y = 154;
    s.renderInterp.snap(s.sim);
    const aegisBossHudAbove = s.lookupAsherPosition(String(aegis.id));
    expect(aegisBossHudAbove!.entityTopClearancePx, 'slag-aegis y=154 stays overhead under Boss HUD 110+1=111').toBe(24);
    expect(aegisBossHudAbove!.entityBottomClearancePx).toBe(0);

    // (iii) Under bossLawBadgeVisible (131 + shieldTopPad = 132): y=174 (overheadTopEdge=131.5 < 132) flips below; y=175 stays overhead
    s.bossLawBadgeVisible = true;
    aegis.y = 174;
    s.renderInterp.snap(s.sim);
    const aegisLawFlip = s.lookupAsherPosition(String(aegis.id));
    expect(aegisLawFlip!.entityTopClearancePx, 'slag-aegis y=174 flips below under Law Badge 131+1=132').toBe(0);
    expect(aegisLawFlip!.entityBottomClearancePx, 'slag-aegis y=174 flipped-below botClear=27').toBe(27);
    aegis.y = 175;
    s.renderInterp.snap(s.sim);
    const aegisLawAbove = s.lookupAsherPosition(String(aegis.id));
    expect(aegisLawAbove!.entityTopClearancePx, 'slag-aegis y=175 stays overhead under Law Badge 131+1=132').toBe(24);
    expect(aegisLawAbove!.entityBottomClearancePx).toBe(0);
    s.bossBarBoundsApplied = false;
    s.bossLawBadgeVisible = false;

    // (iv) T11+ bastion-affixed kiln-ram (r=18, shield>0): flipped-below botClear=34 & overhead dark-backing topClear=24, barHalfW=23
    const bastionRam = makeAsher({
      id: 7007,
      kind: 'kiln-ram',
      archetype: 'crawler',
      eliteAffix: 'bastion',
      x: TURRET_X - 40,
      y: 100,
      radius: 18,
      hp: 200,
      maxHp: 200,
      shield: 100,
      maxShield: 100,
    });
    // (v) T11+ bastion-affixed scorch-hexer (r=14, shield>0): flipped-below botClear=29 & overhead dark-backing topClear=24, barHalfW=21
    const bastionHexer = makeAsher({
      id: 7008,
      kind: 'scorch-hexer',
      archetype: 'spitter',
      eliteAffix: 'bastion',
      x: TURRET_X + 40,
      y: 100,
      radius: 14,
      hp: 120,
      maxHp: 120,
      shield: 60,
      maxShield: 60,
    });
    // (vi) Glass-core heavy-shield ash-warder (r=16, maxShield >= maxHp*3): flipped-below offset=14 -> botClear=28
    const heavyWarder = makeAsher({
      id: 7009,
      kind: 'ash-warder',
      archetype: 'armored',
      x: TURRET_X + 90,
      y: 100,
      radius: 16,
      hp: 40,
      maxHp: 40,
      shield: 140,
      maxShield: 140,
    });
    s.sim.ashers = [boss, aegis, dragger, bastionRam, bastionHexer, heavyWarder];
    s.renderInterp.snap(s.sim);

    const ramBelow = s.lookupAsherPosition(String(bastionRam.id));
    expect(ramBelow!.entityTopClearancePx, 'bastion kiln-ram flipped-below topClear=0').toBe(0);
    expect(ramBelow!.entityBottomClearancePx, 'bastion kiln-ram flipped-below botClear=34').toBe(34);
    expect(ramBelow!.entityBarHalfWidthPx, 'bastion kiln-ram barHalfW=23 (dark backing +2.5)').toBe(23);

    bastionRam.y = 400;
    s.renderInterp.snap(s.sim);
    const ramOverhead = s.lookupAsherPosition(String(bastionRam.id));
    expect(ramOverhead!.entityTopClearancePx, 'bastion kiln-ram overhead topClear=24 (dark backing shY-2)').toBe(24);
    expect(ramOverhead!.entityBottomClearancePx).toBe(0);
    expect(ramOverhead!.entityBarHalfWidthPx, 'bastion kiln-ram overhead barHalfW=23').toBe(23);

    const hexerBelow = s.lookupAsherPosition(String(bastionHexer.id));
    expect(hexerBelow!.entityTopClearancePx, 'bastion scorch-hexer flipped-below topClear=0').toBe(0);
    expect(hexerBelow!.entityBottomClearancePx, 'bastion scorch-hexer flipped-below botClear=29').toBe(29);
    expect(hexerBelow!.entityBarHalfWidthPx, 'bastion scorch-hexer barHalfW=21 (dark backing +2.5)').toBe(21);

    bastionHexer.y = 400;
    s.renderInterp.snap(s.sim);
    const hexerOverhead = s.lookupAsherPosition(String(bastionHexer.id));
    expect(hexerOverhead!.entityTopClearancePx, 'bastion scorch-hexer overhead topClear=24').toBe(24);
    expect(hexerOverhead!.entityBottomClearancePx).toBe(0);
    expect(hexerOverhead!.entityBarHalfWidthPx, 'bastion scorch-hexer overhead barHalfW=21').toBe(21);

    const warderBelow = s.lookupAsherPosition(String(heavyWarder.id));
    expect(warderBelow!.entityTopClearancePx).toBe(0);
    expect(warderBelow!.entityBottomClearancePx, 'glass-core heavy-shield ash-warder flipped-below botClear=28').toBe(28);

    // (vii) Swarm-LOD parity (>36 active crawlers): overhead (barH=4, barW=28 -> top=17, halfW=16) and flipped-below under Law Badge (y=152 -> bot=14)
    const swarmList: Asher[] = [boss];
    for (let k = 0; k < 40; k += 1) {
      swarmList.push(
        makeAsher({
          id: 7100 + k,
          kind: 'ash-dragger',
          archetype: 'crawler',
          x: TURRET_X - 100 + (k % 8) * 25,
          y: k === 0 ? 300 : 280,
          radius: 12,
          hp: 40,
          maxHp: 60,
        }),
      );
    }
    s.sim.ashers = swarmList;
    s.renderInterp.snap(s.sim);
    const swarmOverhead = s.lookupAsherPosition('7100');
    expect(swarmOverhead!.entityTopClearancePx, 'swarm_lod overhead topClear=17').toBe(17);
    expect(swarmOverhead!.entityBottomClearancePx).toBe(0);
    expect(swarmOverhead!.entityBarHalfWidthPx, 'swarm_lod barHalfW=16').toBe(16);

    s.bossLawBadgeVisible = true;
    swarmList[1]!.y = 152;
    s.renderInterp.snap(s.sim);
    const swarmFlipped = s.lookupAsherPosition('7100');
    expect(swarmFlipped!.entityTopClearancePx, 'swarm_lod flipped-below topClear=0').toBe(0);
    expect(swarmFlipped!.entityBottomClearancePx, 'swarm_lod flipped-below botClear=14 (barH=4, offset=8)').toBe(14);
    expect(swarmFlipped!.entityBarHalfWidthPx).toBe(16);
    s.bossLawBadgeVisible = false;
    s.sim.ashers = [boss, aegis, dragger];
    s.renderInterp.snap(s.sim);

    // Boss lookup returns undefined for all 3 clearance fields
    const bossLookup = s.lookupAsherPosition(String(boss.id));
    expect(bossLookup).not.toBeNull();
    expect(bossLookup!.entityTopClearancePx).toBeUndefined();
    expect(bossLookup!.entityBottomClearancePx).toBeUndefined();
    expect(bossLookup!.entityBarHalfWidthPx).toBeUndefined();

    // 5C. [R57-F2] syncDamageNumberBossSilhouette passes pre-allocated zero-GC bossSilhouetteExtentsScratch
    //     matching actual rendered Boss hull/wings/crown/fangs across all 4 Tidebringers!
    const setSilSpy = vi.spyOn(s.damageNumberPool, 'setBossSilhouetteExclusion');
    const visualR = computeBossVisualRadius(boss.radius);

    // Ashencrown Form 3: pauldrons/keel clamped >= r+18 ([R66-F4] Form 2/3 astral rings), 3-petal crown 1.44r
    s.syncDamageNumberBossSilhouette(1, boss);
    const extRef1 = setSilSpy.mock.calls[0]![3] as BossSilhouetteExtents | undefined;
    expect(extRef1, 'syncDamageNumberBossSilhouette passes 4th arg extents').toBeDefined();
    expect(extRef1!.halfWidth).toBeCloseTo(Math.max(visualR * 1.14, visualR + 18), 3);
    expect(extRef1!.topExtent).toBeCloseTo(Math.max(visualR * 1.44, visualR + 18), 3);
    expect(extRef1!.bottomExtent).toBeCloseTo(Math.max(visualR * 1.14, visualR + 18), 3);

    // Veilcaster Form 2: prism wings 1.62r, crest 1.24r, prow 1.04r (same zero-GC scratch reference!)
    const veil = makeAsher({
      id: 7004,
      kind: 'tidebringer-veilcaster',
      tidebringerId: 'tidebringer-veilcaster',
      archetype: 'warden',
      isBoss: true,
      x: TURRET_X,
      y: 260,
      radius: 26,
      hp: 3000,
      maxHp: 3000,
      formIndex: 2,
    });
    s.sim.ashers = [veil];
    s.renderInterp.snap(s.sim);
    s.syncDamageNumberBossSilhouette(1, veil);
    const extRef2 = setSilSpy.mock.calls[1]![3] as BossSilhouetteExtents | undefined;
    expect(extRef2, 'bossSilhouetteExtentsScratch is reused zero-GC across calls').toBe(extRef1);
    expect(extRef2!.halfWidth).toBeCloseTo(visualR * 1.62, 3);
    expect(extRef2!.topExtent).toBeCloseTo(visualR * 1.24, 3);
    expect(extRef2!.bottomExtent).toBeCloseTo(visualR * 1.04, 3);

    // Breachfang Form 3: shoulder plates 1.14r, booster vents 1.06r, molten fangs 1.38r
    const breach = makeAsher({
      id: 7005,
      kind: 'tidebringer-breachfang',
      tidebringerId: 'tidebringer-breachfang',
      archetype: 'warden',
      isBoss: true,
      x: TURRET_X,
      y: 260,
      radius: 26,
      hp: 3000,
      maxHp: 3000,
      formIndex: 3,
    });
    s.sim.ashers = [breach];
    s.renderInterp.snap(s.sim);
    s.syncDamageNumberBossSilhouette(1, breach);
    const extRef3 = setSilSpy.mock.calls[2]![3] as BossSilhouetteExtents | undefined;
    expect(extRef3).toBe(extRef1);
    expect(extRef3!.halfWidth).toBeCloseTo(visualR * 1.14, 3);
    expect(extRef3!.topExtent).toBeCloseTo(visualR * 1.06, 3);
    expect(extRef3!.bottomExtent).toBeCloseTo(visualR * 1.38, 3);

    // Ironspine Form 3: hull 1.08r, flared molten crown 1.28r, mandible prow 1.18r
    const iron = makeAsher({
      id: 7006,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      archetype: 'warden',
      isBoss: true,
      x: TURRET_X,
      y: 260,
      radius: 26,
      hp: 3000,
      maxHp: 3000,
      formIndex: 3,
    });
    s.sim.ashers = [iron];
    s.renderInterp.snap(s.sim);
    s.syncDamageNumberBossSilhouette(1, iron);
    const extRef4 = setSilSpy.mock.calls[3]![3] as BossSilhouetteExtents | undefined;
    expect(extRef4).toBe(extRef1);
    expect(extRef4!.halfWidth).toBeCloseTo(visualR * 1.08, 3);
    expect(extRef4!.topExtent).toBeCloseTo(visualR * 1.28, 3);
    expect(extRef4!.bottomExtent).toBeCloseTo(visualR * 1.18, 3);

    enqueueSpy.mockRestore();
    setSilSpy.mockRestore();
  });

  // -------------------------------------------------------------------------
  // 6. [R60-F4 Part A · P1] consumeSimEvents uses computeRenderAlpha(accumulatorMs, FIXED_DT_MS), not 1
  // -------------------------------------------------------------------------
  it('6. [R60-F4 Part A · P1] syncs Boss silhouette in consumeSimEvents at computeRenderAlpha(accumulatorMs, FIXED_DT_MS) so immediate hits never thrash forward to alpha=1 then backward to alpha<1', () => {
    const { s } = mountHeadlessScene();
    const boss = makeAsher({
      id: 8001,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      archetype: 'warden',
      isBoss: true,
      x: TURRET_X,
      y: 260,
      radius: 26,
      hp: 2500,
      maxHp: 2500,
      formIndex: 1,
    });
    const escort = makeAsher({
      id: 8002,
      kind: 'ash-dragger',
      x: TURRET_X - 70,
      y: 280,
      radius: 12,
      hp: 80,
      maxHp: 80,
    });
    s.sim.ashers = [boss, escort];
    s.renderInterp.snap(s.sim);

    // Simulate a Boss moving 20px downward during the tick: prev.y = 260, curr.y = 280
    s.renderInterp.captureBeforeTick(s.sim);
    boss.y = 280;
    // Half-tick remaining accumulator -> upcoming rendered pose is alpha = 0.5 (y = 270), NOT alpha = 1 (y = 280)!
    s.accumulatorMs = FIXED_DT_MS * 0.5;
    s.currentRenderAlpha = 0.5;

    const visualR = computeBossVisualRadius(boss.radius);
    const expectedAlphaHalfY = computeBossWalkInRenderY(270, visualR).renderY;
    const wrongAlphaOneY = computeBossWalkInRenderY(280, visualR).renderY;
    expect(Math.abs(wrongAlphaOneY - expectedAlphaHalfY)).toBeGreaterThan(5);

    const setSilSpy = vi.spyOn(s.damageNumberPool, 'setBossSilhouetteExclusion');
    s.damageNumberPool.clear();
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 210,
        targetId: escort.id,
        x: escort.x,
        y: escort.y,
        damage: 25,
        hpDamage: 25,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: false,
        angle: -Math.PI / 2,
        hardness: 0.1,
        flashMs: 40,
        piercedCount: 0,
      },
    ]);
    // Follow up with the same frame's post-tick sync & renderWorld(0.5)
    s.syncDamageNumberBossSilhouette(0.5);
    s.renderWorld(0.5);

    expect(setSilSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    for (let idx = 0; idx < setSilSpy.mock.calls.length; idx += 1) {
      const yArg = setSilSpy.mock.calls[idx]![1];
      expect(
        yArg,
        `call #${idx} Boss silhouette Y (${yArg.toFixed(2)}) must stay at alpha=0.5 pose (${expectedAlphaHalfY.toFixed(2)}), NEVER thrash to alpha=1 (${wrongAlphaOneY.toFixed(2)})`,
      ).toBeCloseTo(expectedAlphaHalfY, 3);
    }
    setSilSpy.mockRestore();
  });

  // -------------------------------------------------------------------------
  // 7. [R64-F1 · P1] startNewRun / restartRun clears damageNumberRenderer state cleanly
  // -------------------------------------------------------------------------
  it('7. [R64-F1 · P1] resets lastSceneTimeNow, globalBrightCdMs, and frameDamageNumberStrobeDtMs via damageNumberRenderer.clear() on run restart', () => {
    const { s } = mountHeadlessScene();
    const clearSpy = vi.spyOn(s.damageNumberRenderer, 'clear');
    const renderSpy = vi.spyOn(s.damageNumberRenderer, 'render');

    // Simulate active combat state from prior run: elevated scene clock watermark, active 340ms bright cooldown, pending frame dt
    s.time.now = 8400;
    s.damageNumberRenderer.lastSceneTimeNow = 8400;
    s.damageNumberRenderer.globalBrightCdMs = 340;
    s.frameDamageNumberStrobeDtMs = 33;

    s.startNewRun(20261207);

    expect(clearSpy, 'run restart invokes damageNumberRenderer.clear()').toHaveBeenCalledTimes(1);
    expect(renderSpy, 'run restart must not invoke render([]) instead of clear()').not.toHaveBeenCalled();
    expect(s.frameDamageNumberStrobeDtMs, 'frameDamageNumberStrobeDtMs resets to 0').toBe(0);
    expect(s.damageNumberRenderer.globalBrightCdMs, '[R68-P1-1] globalBrightCdMs preserved across run restart').toBe(340);
    expect(
      Number.isNaN(s.damageNumberRenderer.lastSceneTimeNow),
      'lastSceneTimeNow resets to NaN so stale high-water clock never leaks into next run',
    ).toBe(true);
    s.damageNumberRenderer.clear();
    expect(s.damageNumberRenderer.globalBrightCdMs, 'direct clear() zeroes globalBrightCdMs').toBe(0);

    clearSpy.mockRestore();
    renderSpy.mockRestore();
  });

  // -------------------------------------------------------------------------
  // 8. [R64-F2 / @tide-core R64-D2 · P1] suppressedTetherBreakAudioEventsScratch zero-GC audio parity
  // -------------------------------------------------------------------------
  it('8. [R64-F2 / @tide-core R64-D2 · P1] skips suppressed shield_tether(0) events before soundEngine.consumeSimEvents so Aegis-absorbed, volatile, non-summoned-kill, and phase-change breaches call playBossTetherBreak 0 times', () => {
    const { s } = mountHeadlessScene();
    const soundInternals = s.soundEngine as unknown as {
      canSynthesize: () => boolean;
      playBossTetherBreak: () => boolean;
      playBossPhaseChange: () => boolean;
      playBossAbility: () => boolean;
      playTurretHit: () => boolean;
      playKill: () => boolean;
      playWarderBarrierCollapse: () => boolean;
      playMultiKillSweep: () => boolean;
      playFlareSkitterDetonate: () => boolean;
      playVolatileDetonate: () => boolean;
      playBarrierDeflect: () => boolean;
    };
    const synthSpy = vi.spyOn(soundInternals, 'canSynthesize').mockReturnValue(true);
    const breakSpy = vi.spyOn(soundInternals, 'playBossTetherBreak').mockReturnValue(true);
    vi.spyOn(soundInternals, 'playBossPhaseChange').mockReturnValue(true);
    vi.spyOn(soundInternals, 'playBossAbility').mockReturnValue(true);
    vi.spyOn(soundInternals, 'playTurretHit').mockReturnValue(true);
    vi.spyOn(soundInternals, 'playKill').mockReturnValue(true);
    vi.spyOn(soundInternals, 'playWarderBarrierCollapse').mockReturnValue(true);
    vi.spyOn(soundInternals, 'playMultiKillSweep').mockReturnValue(true);
    vi.spyOn(soundInternals, 'playFlareSkitterDetonate').mockReturnValue(true);
    vi.spyOn(soundInternals, 'playVolatileDetonate').mockReturnValue(true);
    vi.spyOn(soundInternals, 'playBarrierDeflect').mockReturnValue(true);

    const makeBoss = (id: number): Asher =>
      makeAsher({
        id,
        kind: 'tidebringer-veilcaster',
        tidebringerId: 'tidebringer-veilcaster',
        archetype: 'warden',
        isBoss: true,
        x: TURRET_X,
        y: 260,
        radius: 26,
        hp: 2400,
        maxHp: 2400,
        formIndex: 1,
        activeTetherCount: 1,
        shieldTetherReduction: 0.45,
      });

    // 8A. #14 Aegis absorbed breach (blockedByAegis: true, damage: 0) + shield_tether(trigger, 0) -> 0 playBossTetherBreak calls
    const bossA = makeBoss(9100);
    const volatileEscortA = makeAsher({
      id: 9101,
      kind: 'flare-skitter',
      x: TURRET_X - 40,
      y: DEFENSE_LINE_Y - 4,
      radius: 14,
      hp: 40,
      maxHp: 40,
      summonerBossId: bossA.id,
      selfDestructOnAttack: true,
      turretHeatOnHit: 18,
    });
    s.sim.ashers = [bossA, volatileEscortA];
    s.renderInterp.snap(s.sim);
    s.sim.tick = 200;
    s.capturePreStepAsherSnapshots();
    bossA.activeTetherCount = 0;
    s.sim.ashers = [bossA];
    breakSpy.mockClear();
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 200,
        targetId: volatileEscortA.id,
        damage: 0,
        remainingHp: s.sim.hp,
        sourceX: volatileEscortA.x,
        sourceY: DEFENSE_LINE_Y,
        attackKind: 'breach',
        blockedByAegis: true,
      },
      {
        type: 'boss_ability',
        tick: 200,
        targetId: bossA.id,
        kind: bossA.kind,
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: bossA.x,
        y: bossA.y,
        value: 0,
      },
    ]);
    expect(
      breakSpy,
      '8A: #14 Aegis absorbed breach (blockedByAegis: true) + shield_tether(0) MUST call playBossTetherBreak 0 times',
    ).toHaveBeenCalledTimes(0);
    expect(s.suppressedTetherBreakAudioEventsScratch?.length ?? -1).toBe(0);

    // 8B. #14 Aegis absorbed regular escort breach (no turret_hit emitted, escort vanishes) + shield_tether(0) -> 0 calls
    const bossB = makeBoss(9200);
    const regularEscortB = makeAsher({
      id: 9201,
      kind: 'ash-warder',
      x: TURRET_X + 35,
      y: DEFENSE_LINE_Y - 4,
      radius: 15,
      hp: 60,
      maxHp: 60,
      summonerBossId: bossB.id,
    });
    s.sim.ashers = [bossB, regularEscortB];
    s.renderInterp.snap(s.sim);
    s.sim.tick = 210;
    s.capturePreStepAsherSnapshots();
    bossB.activeTetherCount = 0;
    s.sim.ashers = [bossB];
    breakSpy.mockClear();
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 210,
        targetId: bossB.id,
        kind: bossB.kind,
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: bossB.x,
        y: bossB.y,
        value: 0,
      },
    ]);
    expect(
      breakSpy,
      '8B: #14 Aegis absorbed regular escort breach (vanished without turret_hit) MUST call playBossTetherBreak 0 times',
    ).toHaveBeenCalledTimes(0);
    expect(s.suppressedTetherBreakAudioEventsScratch?.length ?? -1).toBe(0);

    // 8C. Volatile escort breach (non-Aegis self-destruct turret_hit filtered by handledTurretHitAudioEventsScratch) + shield_tether(0) -> 0 calls
    const bossC = makeBoss(9300);
    const volatileEscortC = makeAsher({
      id: 9301,
      kind: 'flare-skitter',
      x: TURRET_X,
      y: DEFENSE_LINE_Y - 4,
      radius: 14,
      hp: 40,
      maxHp: 40,
      summonerBossId: bossC.id,
      selfDestructOnAttack: true,
      turretHeatOnHit: 18,
    });
    s.sim.ashers = [bossC, volatileEscortC];
    s.renderInterp.snap(s.sim);
    s.sim.tick = 220;
    s.capturePreStepAsherSnapshots();
    bossC.activeTetherCount = 0;
    s.sim.ashers = [bossC];
    breakSpy.mockClear();
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 220,
        targetId: volatileEscortC.id,
        damage: 10,
        remainingHp: Math.max(1, s.sim.hp - 10),
        sourceX: volatileEscortC.x,
        sourceY: DEFENSE_LINE_Y,
        attackKind: 'breach',
      },
      {
        type: 'boss_ability',
        tick: 220,
        targetId: bossC.id,
        kind: bossC.kind,
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: bossC.x,
        y: bossC.y,
        value: 0,
      },
    ]);
    expect(
      breakSpy,
      '8C: volatile escort breach + shield_tether(0) MUST call playBossTetherBreak 0 times',
    ).toHaveBeenCalledTimes(0);

    // 8D. Non-summoned kill on same tick as summoned escort breach -> 0 playBossTetherBreak calls
    const bossD = makeBoss(9400);
    const summonedEscortD = makeAsher({
      id: 9401,
      kind: 'ash-warder',
      x: TURRET_X - 20,
      y: DEFENSE_LINE_Y - 4,
      radius: 15,
      hp: 50,
      maxHp: 50,
      summonerBossId: bossD.id,
    });
    const unrelatedCrawlerD = makeAsher({
      id: 9402,
      kind: 'ash-dragger',
      x: TURRET_X + 70,
      y: 420,
      radius: 12,
      hp: 20,
      maxHp: 20,
    });
    s.sim.ashers = [bossD, summonedEscortD, unrelatedCrawlerD];
    s.renderInterp.snap(s.sim);
    s.sim.tick = 230;
    s.capturePreStepAsherSnapshots();
    bossD.activeTetherCount = 0;
    s.sim.ashers = [bossD];
    breakSpy.mockClear();
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 230,
        targetId: unrelatedCrawlerD.id,
        kind: unrelatedCrawlerD.kind,
        isBoss: false,
        x: unrelatedCrawlerD.x,
        y: unrelatedCrawlerD.y,
        radius: unrelatedCrawlerD.radius,
        isSplit: false,
        reward: 5,
        overkillDamage: 8,
        angle: -Math.PI / 2,
        isCrit: false,
      },
      {
        type: 'turret_hit',
        tick: 230,
        targetId: summonedEscortD.id,
        damage: 8,
        remainingHp: Math.max(1, s.sim.hp - 8),
        sourceX: summonedEscortD.x,
        sourceY: DEFENSE_LINE_Y,
        attackKind: 'breach',
      },
      {
        type: 'boss_ability',
        tick: 230,
        targetId: bossD.id,
        kind: bossD.kind,
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: bossD.x,
        y: bossD.y,
        value: 0,
      },
    ]);
    expect(
      breakSpy,
      '8D: non-summoned kill + summoned escort breach MUST call playBossTetherBreak 0 times',
    ).toHaveBeenCalledTimes(0);

    // 8E. Phase-change auto-unlink + shield_tether(0) -> 0 playBossTetherBreak calls
    const bossE = makeBoss(9500);
    const escortE = makeAsher({
      id: 9501,
      kind: 'ash-warder',
      x: TURRET_X,
      y: 340,
      radius: 15,
      hp: 50,
      maxHp: 50,
      summonerBossId: bossE.id,
    });
    s.sim.ashers = [bossE, escortE];
    s.renderInterp.snap(s.sim);
    s.sim.tick = 240;
    s.capturePreStepAsherSnapshots();
    bossE.activeTetherCount = 0;
    s.sim.ashers = [bossE];
    breakSpy.mockClear();
    s.consumeSimEvents([
      {
        type: 'boss_phase_change',
        tick: 240,
        targetId: bossE.id,
        kind: bossE.kind,
        name: bossE.name,
        fromForm: 1,
        toForm: 2,
        phaseName: '二阶',
        shieldGranted: 0,
      },
      {
        type: 'boss_ability',
        tick: 240,
        targetId: bossE.id,
        kind: bossE.kind,
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: bossE.x,
        y: bossE.y,
        value: 0,
      },
    ]);
    expect(
      breakSpy,
      '8E: phase-change auto-unlink + shield_tether(0) MUST call playBossTetherBreak 0 times',
    ).toHaveBeenCalledTimes(0);

    // 8F. Control: true counterplay kill of summoned escort + shield_tether(0) -> calls playBossTetherBreak 1 time!
    const bossF = makeBoss(9600);
    const escortF = makeAsher({
      id: 9601,
      kind: 'ash-warder',
      x: TURRET_X - 50,
      y: 350,
      radius: 15,
      hp: 50,
      maxHp: 50,
      summonerBossId: bossF.id,
    });
    s.sim.ashers = [bossF, escortF];
    s.renderInterp.snap(s.sim);
    s.sim.tick = 250;
    s.capturePreStepAsherSnapshots();
    bossF.activeTetherCount = 0;
    s.sim.ashers = [bossF];
    breakSpy.mockClear();
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 250,
        targetId: escortF.id,
        kind: escortF.kind,
        isBoss: false,
        x: escortF.x,
        y: escortF.y,
        radius: escortF.radius,
        isSplit: false,
        reward: 5,
        overkillDamage: 12,
        angle: -Math.PI / 2,
        isCrit: false,
      },
      {
        type: 'boss_ability',
        tick: 250,
        targetId: bossF.id,
        kind: bossF.kind,
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: bossF.x,
        y: bossF.y,
        value: 0,
      },
    ]);
    expect(
      breakSpy,
      '8F: true counterplay kill of summoned escort + shield_tether(0) MUST call playBossTetherBreak 1 time',
    ).toHaveBeenCalledTimes(1);

    breakSpy.mockRestore();
    synthSpy.mockRestore();
  });
});
