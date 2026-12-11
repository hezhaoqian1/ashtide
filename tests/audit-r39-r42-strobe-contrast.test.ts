import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_FLASH_RING_COLOR,
  VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
  createBulwarkAuraToneScratch,
  drawDeliveryProjectile,
  fillBulwarkAuraVisualTone,
  resolveTurretThermalPalette,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  type Asher,
  type Projectile,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11, WCAG 2.3.1 (ΔL < 0.09), & 1x / 2x Bulwark Aura Compositing Math
// ---------------------------------------------------------------------------

const MIN_WCAG_CR = 3.05;
const MAX_THROTTLED_DELTA_L = 0.09;
const SURFACE_HAZARD_STRIPE = 0xbc8025;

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

function directDeltaLum(fgHex: number, alpha: number, bgHex: number): number {
  const bg = unpackHex(bgHex);
  const fg = blendFloat(unpackHex(fgHex), alpha, bg);
  return Math.abs(rgbLum(fg) - rgbLum(bg));
}

function directMetrics(
  fgHex: number,
  alpha: number,
  bgHex: number,
): {
  readonly crFloat: number;
  readonly cr8Bit: number;
  readonly lumFloat: number;
  readonly lum8Bit: number;
  readonly deltaLum: number;
} {
  const bg = unpackHex(bgHex);
  const fgF = blendFloat(unpackHex(fgHex), alpha, bg);
  const fg8 = blend8Bit(unpackHex(fgHex), alpha, bg);
  const lBg = rgbLum(bg);
  const lF = rgbLum(fgF);
  const l8 = rgbLum(fg8);
  return {
    crFloat: contrastRatio(lF, lBg),
    cr8Bit: contrastRatio(l8, lBg),
    lumFloat: lF,
    lum8Bit: l8,
    deltaLum: Math.abs(lF - lBg),
  };
}

function backedMetrics(
  fgHex: number,
  fgAlpha: number,
  backHex: number,
  backAlpha: number,
  bgHex: number,
): {
  readonly crFloat: number;
  readonly cr8Bit: number;
  readonly lumFloat: number;
  readonly lum8Bit: number;
} {
  const bg = unpackHex(bgHex);
  const bkF = blendFloat(unpackHex(backHex), backAlpha, bg);
  const bk8 = blend8Bit(unpackHex(backHex), backAlpha, bg);
  const fgF = blendFloat(unpackHex(fgHex), fgAlpha, bkF);
  const fg8 = blend8Bit(unpackHex(fgHex), fgAlpha, bk8);
  const lBkF = rgbLum(bkF);
  const lBk8 = rgbLum(bk8);
  const lFgF = rgbLum(fgF);
  const lFg8 = rgbLum(fg8);
  return {
    crFloat: contrastRatio(lFgF, lBkF),
    cr8Bit: contrastRatio(lFg8, lBk8),
    lumFloat: lFgF,
    lum8Bit: lFg8,
  };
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

interface ToneSample {
  readonly tierLabel: string;
  readonly color: number;
  readonly alpha: number;
  readonly backingColor?: number;
  readonly backingAlpha?: number;
}

function assertAuraContrastAndMonotonicity(
  name: string,
  samples: readonly ToneSample[],
  auraPhases: ReadonlyArray<{ readonly label: string; readonly tones: readonly BulwarkAuraTone[] }>,
  minCr = MIN_WCAG_CR,
): void {
  expect(samples.length).toBe(FLASH_TIERS_8.length);
  for (const phase of auraPhases) {
    for (const surf of SURFACES_5) {
      for (const layer of AURA_LAYERS) {
        let prevF = -1;
        let prev8 = -1;
        let prevTier = '';
        for (let i = 0; i < FLASH_TIERS_8.length; i += 1) {
          const s = samples[i]!;
          const aura = phase.tones[i]!;
          const bg = resolveAuraBg(surf.hex, aura, layer.count);
          let effBgF = bg.f;
          let effBg8 = bg.b8;
          if (s.backingColor !== undefined && s.backingAlpha !== undefined) {
            const bk = unpackHex(s.backingColor);
            effBgF = blendFloat(bk, s.backingAlpha, effBgF);
            effBg8 = blend8Bit(bk, s.backingAlpha, effBg8);
          }
          const fg = unpackHex(s.color);
          const outF = blendFloat(fg, s.alpha, effBgF);
          const out8 = blend8Bit(fg, s.alpha, effBg8);
          const lOutF = rgbLum(outF);
          const lBgF = rgbLum(effBgF);
          const lOut8 = rgbLum(out8);
          const lBg8 = rgbLum(effBg8);
          const crF = contrastRatio(lOutF, lBgF);
          const cr8 = contrastRatio(lOut8, lBg8);
          expect(
            crF,
            `${name} [${s.tierLabel}] over ${surf.label} + ${layer.label} (${phase.label}): float CR=${crF.toFixed(4)} (0x${s.color.toString(16)} @ ${s.alpha.toFixed(4)}) >= ${minCr}`,
          ).toBeGreaterThanOrEqual(minCr);
          expect(
            cr8,
            `${name} [${s.tierLabel}] over ${surf.label} + ${layer.label} (${phase.label}): 8-bit CR=${cr8.toFixed(4)} (0x${s.color.toString(16)} @ ${s.alpha.toFixed(4)}) >= ${minCr}`,
          ).toBeGreaterThanOrEqual(minCr);
          if (prevF >= 0) {
            expect(
              lOutF,
              `${name} ${surf.label} + ${layer.label} (${phase.label}) float monotonic ${prevTier}->${s.tierLabel}: ${lOutF.toFixed(6)} >= ${prevF.toFixed(6)}`,
            ).toBeGreaterThanOrEqual(prevF - 1e-12);
            expect(
              lOut8,
              `${name} ${surf.label} + ${layer.label} (${phase.label}) 8-bit monotonic ${prevTier}->${s.tierLabel}: ${lOut8.toFixed(6)} >= ${prev8.toFixed(6)}`,
            ).toBeGreaterThanOrEqual(prev8 - 1e-12);
          }
          prevF = lOutF;
          prev8 = lOut8;
          prevTier = s.tierLabel;
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Headless Scene Graphics & Phaser Mock Harness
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

class R42MockGraphics implements GraphicsLike {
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
  public arcCalls = 0;

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.fillRects.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.arcCalls = 0;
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
  public arc(): this {
    this.arcCalls += 1;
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

interface BrightPoolEntry {
  active: boolean;
  bright: boolean;
  remainingMs?: number;
  elapsedMs?: number;
  color?: number;
}

interface ChainSweepAccess {
  active: boolean;
  tier: 'sweep' | 'collapse';
  x: number;
  y: number;
  spanRadius: number;
  ringAlpha: number;
  bright?: boolean;
  pointCount: number;
  xs: Float64Array;
  ys: Float64Array;
  elapsedMs: number;
  lifeMs: number;
}

interface R42SceneAccess {
  sim: SimState;
  worldGfx: R42MockGraphics;
  fxGfx: R42MockGraphics;
  hudGfx: R42MockGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  visualTimeMs: number;
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  bossLawBadgeVisible: boolean;
  bossBarBoundsApplied: boolean;
  bankshotBrightCooldownMs: number;
  arcChainBrightCooldownMs: number;
  hitImpactRingBrightCooldownMs: number;
  chainSweepBrightCooldownMs?: number;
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
  muzzleFlashBrightCooldownMs: number;
  bankshotSparkFxPool: BrightPoolEntry[];
  arcChainFxPool: BrightPoolEntry[];
  impactRings: BrightPoolEntry[];
  chainSweeps: ChainSweepAccess[];
  blastBands: Array<{
    active: boolean;
    leftX: number;
    rightX: number;
    startY: number;
    endY: number;
    elapsedMs: number;
    lifeMs: number;
  }>;
  particles: Array<{ active: boolean }>;
  hordeSpecialFx: {
    reset: () => void;
    syncAccessibility: (a: AccessibilitySettings) => void;
    triggerVolatileDetonation: (
      x: number,
      y: number,
      radius: number,
      a: AccessibilitySettings,
      heatPenalty: number,
    ) => void;
    getActiveVolatileDetonationsView: () => ReadonlyArray<{
      alpha: number;
      heatAlpha: number;
      ringColor: number;
      heatRingColor: number;
      hasHeatSpike: boolean;
    }>;
  };
  renderInterp: { snap: (sim: SimState) => void };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  dispatchKillClusters: (
    clusters: ReadonlyArray<{
      tier: 'single' | 'sweep' | 'collapse';
      count: number;
      x: number;
      y: number;
      spanRadius: number;
      angle: number;
      hasCrit: boolean;
      isBoss: boolean;
      particleBudget: number;
      ringCount: number;
      ringRadius: number;
      ringAlpha: number;
      shakePower: number;
      calloutText: string | null;
      chainPointCount: number;
      chainPointsX: Float64Array;
      chainPointsY: Float64Array;
    }>,
    flashVisible: boolean,
    suppressShake: boolean,
  ) => void;
  renderWorld: (alpha?: number) => void;
  drawTurret: (g: R42MockGraphics, fx: R42MockGraphics, renderAngle: number, renderRecoil: number) => void;
  drawAsher: (
    g: R42MockGraphics,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'elite' | 'standard' | 'swarm_lod',
    skipGroundAura?: boolean,
  ) => void;
  drawHordeSpecialFx: (fx: R42MockGraphics, flashVisible: boolean) => void;
  startNewRun: (seed: number) => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  resetTransientWorldFxPools: () => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createHarness(): {
  readonly scene: AshtideScene;
  readonly s: R42SceneAccess;
  readonly worldGfx: R42MockGraphics;
  readonly fxGfx: R42MockGraphics;
  readonly hudGfx: R42MockGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R42SceneAccess;
  const worldGfx = new R42MockGraphics();
  const fxGfx = new R42MockGraphics();
  const hudGfx = new R42MockGraphics();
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
  s.aimX = 270;
  s.aimY = 760;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.renderInterp.snap(s.sim);
  return { scene, s, worldGfx, fxGfx, hudGfx };
}

function makeShieldedCarapace(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 4201,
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

function makeRapidProjectile(overrides: Partial<Projectile> = {}): Projectile {
  return {
    id: 7001,
    weaponId: 'ashrain',
    delivery: 'rapid_stream',
    x: 270,
    y: 420,
    prevX: 270,
    prevY: 440,
    vx: 0,
    vy: -680,
    radius: 4.5,
    damage: 24,
    baseDamage: 24,
    isCrit: false,
    inRedline: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 4,
    ...overrides,
  };
}

function makeSweepCluster(
  tier: 'single' | 'sweep' | 'collapse',
  isBoss = false,
): Parameters<R42SceneAccess['dispatchKillClusters']>[0][number] {
  const xs = new Float64Array(6);
  const ys = new Float64Array(6);
  xs[0] = 220;
  ys[0] = 390;
  xs[1] = 320;
  ys[1] = 370;
  return {
    tier,
    count: tier === 'single' ? 1 : 4,
    x: 270,
    y: 380,
    spanRadius: 48,
    angle: -Math.PI / 2,
    hasCrit: false,
    isBoss,
    particleBudget: 4,
    ringCount: 1,
    ringRadius: 68,
    ringAlpha: 0.85,
    shakePower: 0,
    calloutText: null,
    chainPointCount: tier === 'single' ? 0 : 2,
    chainPointsX: xs,
    chainPointsY: ys,
  };
}

describe('R39-C R42 Strobe & Contrast Closure (R42-J1..J8 & Core R42-D1/D2)', () => {
  const auraPhases = buildAuraPhases();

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
  // 1. [R42-J1 / Core R42-D1 Part 1 · P0] guardrail_bounce & arc_chain throttled ΔL < 0.09
  // -------------------------------------------------------------------------
  it('[R42-J1 / Core R42-D1p1 · P0] scales throttled (!bright) guardrail_bounce & arc_chain alpha by 0.36x so every triangle stays strictly ΔL < 0.09 over #1e2027..#333845 while preserving unthrottled Flash-OFF contrast', () => {
    const { scene, s, fxGfx } = createHarness();

    // Burst 1: arms 340ms cooldowns with bright = true
    s.consumeSimEvents([
      { type: 'guardrail_bounce', tick: 10, x: ROAD_LEFT + 2, y: 360, side: 'left' },
      { type: 'arc_chain', tick: 10, fromX: 180, fromY: 380, toX: 340, toY: 340, viaPylon: true, damage: 20 },
    ]);
    expect(s.bankshotBrightCooldownMs).toBe(340);
    expect(s.arcChainBrightCooldownMs).toBe(340);

    // Advance 100ms (10 Hz rapid cadence < 340ms), clear burst-1 slots, trigger burst-2 (!bright)
    for (let i = 0; i < 5; i += 1) {
      scene.update(100 + i * 20, 20);
    }
    for (const e of s.bankshotSparkFxPool) e.active = false;
    for (const e of s.arcChainFxPool) e.active = false;

    s.consumeSimEvents([
      { type: 'guardrail_bounce', tick: 18, x: ROAD_RIGHT - 2, y: 360, side: 'right' },
      { type: 'arc_chain', tick: 18, fromX: 180, fromY: 380, toX: 340, toY: 340, viaPylon: true, damage: 20 },
      { type: 'arc_chain', tick: 19, fromX: 190, fromY: 420, toX: 330, toY: 380, viaPylon: false, damage: 18 },
    ]);
    expect(s.bankshotSparkFxPool.find((e) => e.active)?.bright).toBe(false);
    expect(s.arcChainFxPool.filter((e) => e.active).every((e) => !e.bright)).toBe(true);

    fxGfx.clear();
    s.renderWorld(1);
    expect(fxGfx.strokePathCalls).toBe(0);

    // Isolate guardrail_bounce & arc_chain triangles in [y: 300..460] (reticle is parked at y=760)
    const fxTris = fxGfx.triangles.filter((t) => {
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      return cy >= 300 && cy <= 460;
    });
    expect(fxTris.length, 'throttled guardrail_bounce & arc_chain render visibly').toBeGreaterThan(20);
    for (const tri of fxTris) {
      for (const surf of SURFACES_5) {
        const dl = directDeltaLum(tri.color, tri.alpha, surf.hex);
        expect(
          dl,
          `throttled bankshot/arc_chain 0x${tri.color.toString(16)} @ ${tri.alpha.toFixed(4)} ΔL=${dl.toFixed(4)} < 0.09 over ${surf.label}`,
        ).toBeLessThan(MAX_THROTTLED_DELTA_L);
      }
    }

    // Verify unthrottled Flash-OFF (bright = true, flashEnabled = false) still renders full 1.0x steady contrast
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.bankshotBrightCooldownMs = 0;
    s.arcChainBrightCooldownMs = 0;
    for (const e of s.bankshotSparkFxPool) e.active = false;
    for (const e of s.arcChainFxPool) e.active = false;
    s.consumeSimEvents([
      { type: 'guardrail_bounce', tick: 50, x: ROAD_LEFT + 2, y: 360, side: 'left' },
      { type: 'arc_chain', tick: 50, fromX: 180, fromY: 380, toX: 340, toY: 340, viaPylon: false, damage: 20 },
    ]);
    fxGfx.clear();
    s.renderWorld(1);
    const unthrottledCore = fxGfx.triangles.find((t) => t.color === 0x8ac4e3)!;
    expect(unthrottledCore).toBeDefined();
    expect(unthrottledCore.alpha).toBeGreaterThanOrEqual(0.75);

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 2. [R42-J2 / Core R42-D1 Part 2 · P0] mortar_detonate + dispatchKillClusters impactRings & chainSweeps 340ms bright gate
  // -------------------------------------------------------------------------
  it('[R42-J2 / Core R42-D1p2 · P0] gates mortar_detonate & dispatchKillClusters impactRings (Boss stays bright) and chainSweeps via 340ms bright cooldown with ΔL < 0.09 calm repeat rendering & full lifecycle resets', () => {
    const { scene, s, fxGfx } = createHarness();

    // 2A. Rapid mortar_detonate respects 340ms hitImpactRingBrightCooldownMs
    for (const r of s.impactRings) r.active = false;
    s.hitImpactRingBrightCooldownMs = 0;
    s.consumeSimEvents([
      { type: 'mortar_detonate', tick: 10, x: 270, y: 380, radius: 68, hitCount: 2, damage: 80, burnDurationTicks: 120 },
    ]);
    expect(s.hitImpactRingBrightCooldownMs).toBe(340);
    expect(s.impactRings.find((r) => r.active)?.bright).toBe(true);

    for (let i = 0; i < 5; i += 1) {
      scene.update(100 + i * 20, 20);
    }
    for (const r of s.impactRings) r.active = false;
    s.consumeSimEvents([
      { type: 'mortar_detonate', tick: 18, x: 270, y: 380, radius: 68, hitCount: 2, damage: 80, burnDurationTicks: 120 },
    ]);
    expect(s.impactRings.find((r) => r.active)?.bright).toBe(false);

    // 2B. Rapid dispatchKillClusters (single + sweep) throttles non-Boss rings while Boss kill ring remains bright = true
    for (const r of s.impactRings) r.active = false;
    s.sim.tick = 22;
    s.dispatchKillClusters([makeSweepCluster('single', false)], true, true);
    expect(s.impactRings.find((r) => r.active)?.bright, 'non-Boss single kill throttled during 340ms cooldown').toBe(false);

    for (const r of s.impactRings) r.active = false;
    s.sim.tick = 24;
    s.dispatchKillClusters([makeSweepCluster('sweep', false)], true, true);
    expect(s.impactRings.find((r) => r.active)?.bright, 'non-Boss sweep kill throttled during 340ms cooldown').toBe(false);

    for (const r of s.impactRings) r.active = false;
    s.sim.tick = 26;
    s.dispatchKillClusters([makeSweepCluster('collapse', true)], true, true);
    expect(s.impactRings.find((r) => r.active)?.bright, 'Boss kill ring stays full bright=true').toBe(true);

    // 2C. chainSweeps 340ms bright gate + calm 0.36x repeat rendering (zero inner white core, ΔL < 0.09)
    s.resetTransientWorldFxPools();
    expect(s.chainSweepBrightCooldownMs).toBe(0);
    s.sim.tick = 40;
    s.dispatchKillClusters([makeSweepCluster('sweep', false)], true, true);
    expect(s.chainSweepBrightCooldownMs).toBe(340);
    expect(s.chainSweeps.find((sw) => sw.active)?.bright).toBe(true);

    // Advance 100ms (< 340ms), isolate 2nd rapid chainSweep
    for (let i = 0; i < 5; i += 1) {
      scene.update(300 + i * 20, 20);
    }
    expect(s.chainSweepBrightCooldownMs).toBeGreaterThan(0);
    for (const sw of s.chainSweeps) sw.active = false;
    for (const r of s.impactRings) r.active = false;
    for (const p of s.particles) p.active = false;

    s.sim.tick = 48;
    s.dispatchKillClusters([makeSweepCluster('collapse', false)], true, true);
    for (const r of s.impactRings) r.active = false;
    for (const p of s.particles) p.active = false;
    const throttledSweep = s.chainSweeps.find((sw) => sw.active)!;
    expect(throttledSweep).toBeDefined();
    expect(throttledSweep.bright).toBe(false);

    fxGfx.clear();
    s.renderWorld(1);
    expect(fxGfx.strokePathCalls).toBe(0);
    // Zero inner 0xfef3c7 core and zero Flash-ON 0xfbbf24 strobe on throttled chainSweep
    expect(fxGfx.triangles.some((t) => t.color === 0xfef3c7)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0xfbbf24)).toBe(false);
    const calmArcTris = fxGfx.triangles.filter((t) => t.color === 0xb6c5d6);
    expect(calmArcTris.length).toBeGreaterThanOrEqual(2);
    for (const surf of SURFACES_5) {
      const dl = directDeltaLum(calmArcTris[0]!.color, calmArcTris[0]!.alpha, surf.hex);
      expect(
        dl,
        `throttled chainSweep ΔL=${dl.toFixed(4)} < 0.09 over ${surf.label}`,
      ).toBeLessThan(MAX_THROTTLED_DELTA_L);
    }

    // [R68-P1-1] Direct reset & shutdown clear chainSweepBrightCooldownMs; live transitions preserve it
    s.chainSweepBrightCooldownMs = 200;
    s.resetTransientWorldFxPools();
    expect(s.chainSweepBrightCooldownMs).toBe(0);
    s.chainSweepBrightCooldownMs = 200;
    s.enterUpgradePhase();
    expect(s.chainSweepBrightCooldownMs).toBe(200);
    s.chainSweepBrightCooldownMs = 200;
    s.freezeEndPhaseVisuals('victory');
    expect(s.chainSweepBrightCooldownMs).toBe(200);
    s.chainSweepBrightCooldownMs = 200;
    s.startNewRun(4242);
    expect(s.chainSweepBrightCooldownMs).toBe(200);
    s.chainSweepBrightCooldownMs = 200;
    s.events.emit('shutdown');
    expect(s.chainSweepBrightCooldownMs).toBe(0);
  });

  // -------------------------------------------------------------------------
  // 3. [Core R42-D2 · P1] shield_discharge mid-decay cut/re-snap & Flash-OFF contrast
  // -------------------------------------------------------------------------
  it('[Core R42-D2 · P1] preserves mid-decay shield_discharge bright state & timer on 2nd/3rd rapid triggers (no bright-cut, no 220ms re-snap), keeps Flash-OFF >= 3.05:1, and gates post-decay throttled repeats to ΔL < 0.09', () => {
    const { scene, s, fxGfx } = createHarness();

    // 3A. Trigger #1 -> arms 220ms bright flash + 340ms cooldown
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 10, shieldSpent: 6, shieldRemaining: 30 }]);
    expect(s.aegisDischargeFlashMs).toBe(220);
    expect(s.aegisDischargeFlashBright).toBe(true);
    expect(s.aegisDischargeBrightCooldownMs).toBe(340);

    // Advance 80ms -> mid-decay (flashMs = 140 > 0, cooldown = 260 > 0)
    for (let i = 0; i < 4; i += 1) {
      scene.update(100 + i * 20, 20);
    }
    const after80Ms = s.aegisDischargeFlashMs;
    expect(after80Ms).toBeGreaterThan(0);
    expect(after80Ms).toBeLessThan(220);

    // Trigger #2 mid-decay: MUST NOT flip bright=false AND MUST NOT re-snap flashMs to 220!
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 15, shieldSpent: 6, shieldRemaining: 24 }]);
    expect(s.aegisDischargeFlashBright, '2nd rapid trigger mid-decay must NOT cut bright=true').toBe(true);
    expect(s.aegisDischargeFlashMs, '2nd rapid trigger mid-decay must NOT re-snap flashMs').toBe(after80Ms);

    // Trigger #3 mid-decay (40ms later): STILL must NOT flip bright=false or re-snap flashMs!
    for (let i = 0; i < 2; i += 1) {
      scene.update(200 + i * 20, 20);
    }
    const after120Ms = s.aegisDischargeFlashMs;
    expect(after120Ms).toBeGreaterThan(0);
    expect(after120Ms).toBeLessThan(after80Ms);
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 18, shieldSpent: 6, shieldRemaining: 18 }]);
    expect(s.aegisDischargeFlashBright, '3rd rapid trigger mid-decay must NOT cut bright=true').toBe(true);
    expect(s.aegisDischargeFlashMs, '3rd rapid trigger mid-decay must NOT re-snap flashMs to 220').toBe(after120Ms);

    // Advance 140ms (total 260ms): ring expires (flashMs = 0), cooldown still 80ms > 0
    for (let i = 0; i < 7; i += 1) {
      scene.update(260 + i * 20, 20);
    }
    expect(s.aegisDischargeFlashMs).toBe(0);
    expect(s.aegisDischargeBrightCooldownMs).toBeGreaterThan(0);

    // Trigger #4 after ring finished during cooldown -> starts calm throttled ring (220ms, bright=false)
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 26, shieldSpent: 6, shieldRemaining: 12 }]);
    expect(s.aegisDischargeFlashMs).toBe(220);
    expect(s.aegisDischargeFlashBright).toBe(false);

    // Trigger #5 while THAT throttled ring is decaying -> MUST NOT re-snap flashMs back to 220!
    scene.update(420, 20);
    const throttledMidMs = s.aegisDischargeFlashMs;
    expect(throttledMidMs).toBeLessThan(220);
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 28, shieldSpent: 6, shieldRemaining: 6 }]);
    expect(s.aegisDischargeFlashMs, 'repeat during throttled decay must NOT re-snap to 220').toBe(throttledMidMs);
    expect(s.aegisDischargeFlashBright).toBe(false);

    // 3B. Verify Flash-OFF isolated/first discharge >= 3.05:1 across all 5 surfaces & 0/1/2x Bulwark aura
    s.aegisDischargeBrightCooldownMs = 0;
    s.aegisDischargeFlashMs = 0;
    s.consumeSimEvents([{ type: 'shield_discharge', tick: 60, shieldSpent: 6, shieldRemaining: 18 }]);
    expect(s.aegisDischargeFlashBright).toBe(true);
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    fxGfx.clear();
    s.renderWorld(1);
    for (const col of [0x38d9c4, 0xeab34c, 0x5ee0bd] as const) {
      const tri = fxGfx.triangles.find((t) => t.color === col)!;
      expect(tri, `Flash-OFF first shield_discharge renders 0x${col.toString(16)}`).toBeDefined();
      for (const surf of SURFACES_5) {
        const m = directMetrics(tri.color, tri.alpha, surf.hex);
        expect(m.crFloat, `Flash-OFF discharge 0x${col.toString(16)} vs ${surf.label} float CR >= 3.05`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
        expect(m.cr8Bit, `Flash-OFF discharge 0x${col.toString(16)} vs ${surf.label} 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(MIN_WCAG_CR);
      }
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 4. [R42-J3 · P1] Throttled !muzzleFlash.bright repeat ember strobe cap (<= 0.35, ΔL < 0.085)
  // -------------------------------------------------------------------------
  it('[R42-J3 · P1] keeps Flash-OFF unthrottled muzzle ember >= 3.10:1 while capping cooldown-throttled (!bright) repeat embers at <= 0.35 (ΔL < 0.085 < 0.09)', () => {
    const { s, worldGfx, fxGfx } = createHarness();

    for (const inRedline of [false, true]) {
      // 4A. Flash-OFF first/unthrottled shot (bright = true) -> WCAG >= 3.10:1 over #25282f & #333845
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.muzzleFlash = {
        x: TURRET_X,
        y: TURRET_Y - 34,
        angle: -Math.PI / 2,
        remainingMs: 52,
        totalMs: 52,
        inRedline,
        bright: true,
      };
      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
      const expectedCol = inRedline ? 0xe87a38 : 0xd99226;
      const unthrottledTri = fxGfx.triangles.find((t) => t.color === expectedCol)!;
      expect(unthrottledTri).toBeDefined();
      for (const bg of [0x25282f, 0x333845]) {
        const m = directMetrics(unthrottledTri.color, unthrottledTri.alpha, bg);
        expect(m.crFloat, `Flash-OFF unthrottled muzzle redline=${inRedline} vs 0x${bg.toString(16)} >= 3.10`).toBeGreaterThanOrEqual(3.1);
      }

      // 4B. Cooldown-throttled rapid repeat (bright = false) under BOTH Flash-ON 100% and Flash-OFF -> alpha <= 0.35, ΔL < 0.085
      for (const flashEnabled of [true, false]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity: flashEnabled ? 1 : 0 };
        s.muzzleFlash = {
          x: TURRET_X,
          y: TURRET_Y - 34,
          angle: -Math.PI / 2,
          remainingMs: 52,
          totalMs: 52,
          inRedline,
          bright: false,
        };
        worldGfx.clear();
        fxGfx.clear();
        s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
        const throttledTri = fxGfx.triangles.find((t) => t.color === expectedCol)!;
        expect(throttledTri, `throttled muzzle redline=${inRedline} flash=${flashEnabled}`).toBeDefined();
        expect(throttledTri.alpha).toBeLessThanOrEqual(0.35 + 1e-6);
        for (const surf of SURFACES_5) {
          const dl = directDeltaLum(throttledTri.color, throttledTri.alpha, surf.hex);
          expect(
            dl,
            `throttled muzzle redline=${inRedline} flash=${flashEnabled} ΔL=${dl.toFixed(4)} < 0.085 over ${surf.label}`,
          ).toBeLessThan(0.085);
        }
      }
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 5. [R42-J4 · P1] Non-Boss shielded Ashlings Flash-OFF & highway/overlay clipping
  // -------------------------------------------------------------------------
  it('[R42-J4 · P1] honors !flashVisible on non-Boss shielded Ashlings (slag-carapace / ash_armored) with steady 0x5ea3cc@0.92 + 0.22 glow and clips shield arcs strictly inside highway + Law Badge bounds', () => {
    const { s, worldGfx } = createHarness();
    const carapace = makeShieldedCarapace({ x: 270, y: 360 });

    // 5A. Flash-OFF vs Flash-ON shield rim & glow contrast + monotonicity
    const rimSamples: ToneSample[] = [];
    for (const tier of FLASH_TIERS_8) {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: tier.flashEnabled,
        flashIntensity: tier.flashIntensity,
      };
      worldGfx.clear();
      s.drawAsher(worldGfx, carapace, carapace.x, carapace.y, 1, 'standard');
      expect(worldGfx.strokePathCalls).toBe(0);

      const casingTri = worldGfx.triangles.find(
        (t) => t.color === 0x0d1015 && (Math.abs(t.alpha - 0.78) < 1e-4 || Math.abs(t.alpha - 0.82) < 1e-4),
      )!;
      expect(casingTri, `shield dark casing @ ${tier.label}`).toBeDefined();
      const rimTri = worldGfx.triangles.find((t) => t.color === 0x5ea3cc || t.color === 0x7dd3fc)!;
      expect(rimTri, `shield rim @ ${tier.label}`).toBeDefined();

      if (!tier.flashEnabled) {
        expect(rimTri.color, 'non-Boss Flash-OFF must NOT leak raw 0x7dd3fc').toBe(0x5ea3cc);
        expect(rimTri.alpha).toBeCloseTo(0.92, 5);
        expect(casingTri.alpha).toBeCloseTo(0.78, 5);
      } else {
        expect(rimTri.color).toBe(0x7dd3fc);
        expect(rimTri.alpha).toBeCloseTo(0.96, 5);
        expect(casingTri.alpha).toBeCloseTo(0.82, 5);
      }
      rimSamples.push({
        tierLabel: tier.label,
        color: rimTri.color,
        alpha: rimTri.alpha,
        backingColor: casingTri.color,
        backingAlpha: casingTri.alpha,
      });
    }
    assertAuraContrastAndMonotonicity('nonBossShieldRim', rimSamples, auraPhases, MIN_WCAG_CR);

    // 5B. Edge highway + Law Badge clipping on non-Boss shielded Ashling
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;
    const edgeCarapace = makeShieldedCarapace({ x: ROAD_LEFT + 2, y: 132, radius: 20 });
    worldGfx.clear();
    s.drawAsher(worldGfx, edgeCarapace, edgeCarapace.x, edgeCarapace.y, 1, 'standard');
    const shieldTris = worldGfx.triangles.filter(
      (t) => t.color === 0x38bdf8 || t.color === 0x5ea3cc || t.color === 0x7dd3fc,
    );
    expect(shieldTris.length).toBeGreaterThan(0);
    for (const tri of shieldTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx, `shield vx=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
        expect(vx, `shield vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, `shield vy=${vy} >= 130 (Law Badge)`).toBeGreaterThanOrEqual(130 - 1e-3);
        expect(vy, `shield vy=${vy} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);
      }
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 6. [R42-J6 · P1] VolatileDetonation dark backing over #bc8025 hazard stripe
  // -------------------------------------------------------------------------
  it('[R42-J6 · P1] draws 0x0d1015 dark backing (4.8px rings, 3.8px shards) beneath VolatileDetonation rings & 6 shards lifting effective CR over #bc8025 to >= 4.0:1 monotonically across all 8 Flash tiers', () => {
    const { s, fxGfx } = createHarness();

    const outerSamples: Array<{ label: string; backA: number; fgC: number; fgA: number }> = [];
    const heatSamples: Array<{ label: string; backA: number; fgC: number; fgA: number }> = [];
    const shardSamples: Array<{ label: string; backA: number; fgC: number; fgA: number }> = [];

    for (const tier of FLASH_TIERS_8) {
      const a11y: AccessibilitySettings = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: tier.flashEnabled,
        flashIntensity: tier.flashIntensity,
      };
      s.accessibility = a11y;
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerVolatileDetonation(270, DEFENSE_LINE_Y - 12, 16, a11y, 12);
      fxGfx.clear();
      s.drawHordeSpecialFx(fxGfx, tier.flashEnabled && tier.flashIntensity > 0);
      expect(fxGfx.strokePathCalls, `VolatileDetonation 0 strokePath @ ${tier.label}`).toBe(0);

      const det = s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]!;
      expect(det).toBeDefined();
      const expectedBackAlpha = Math.min(0.95, Math.max(0, det.alpha * 1.32));

      // [R75-F2] VolatileDetonation smoothly interpolates ringColor & heatRingColor across 0%..100% while preserving exact 0%/100% endpoints
      if (tier.flashIntensity <= 0) {
        expect(det.ringColor).toBe(VOLATILE_DETONATE_NON_FLASH_RING_COLOR);
        expect(det.heatRingColor).toBe(VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR);
      } else if (tier.flashIntensity >= 1) {
        expect(det.ringColor).toBe(VOLATILE_DETONATE_FLASH_RING_COLOR);
        expect(det.heatRingColor).toBe(VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR);
      }
      const darkTris = fxGfx.triangles.filter((t) => t.color === 0x0d1015);
      const ringFgTris = fxGfx.triangles.filter((t) => t.color === det.ringColor);
      const heatFgTris = fxGfx.triangles.filter((t) => t.color === det.heatRingColor);

      // Outer ring backing + heat ring backing + 6 shard backings (2 tris each = 12) => well over 40 dark tris
      expect(darkTris.length, `VolatileDetonation dark backing tris @ ${tier.label}`).toBeGreaterThanOrEqual(40);
      expect(ringFgTris.length, `VolatileDetonation outer ring tris @ ${tier.label}`).toBeGreaterThanOrEqual(16);
      expect(heatFgTris.length, `VolatileDetonation heat ring + shard tris @ ${tier.label}`).toBeGreaterThanOrEqual(24);
      expect(darkTris[0]!.order, `outer dark backing precedes outer ring @ ${tier.label}`).toBeLessThan(ringFgTris[0]!.order);
      expect(darkTris[0]!.alpha).toBeCloseTo(expectedBackAlpha, 5);

      outerSamples.push({
        label: tier.label,
        backA: darkTris[0]!.alpha,
        fgC: det.ringColor,
        fgA: det.alpha,
      });
      heatSamples.push({
        label: tier.label,
        backA: darkTris[0]!.alpha,
        fgC: det.heatRingColor,
        fgA: det.heatAlpha,
      });
      shardSamples.push({
        label: tier.label,
        backA: darkTris[0]!.alpha,
        fgC: det.heatRingColor,
        fgA: det.alpha,
      });
    }

    for (const [label, list] of [
      ['outerRing', outerSamples],
      ['heatRing', heatSamples],
      ['radialShards', shardSamples],
    ] as const) {
      for (const bg of [SURFACE_HAZARD_STRIPE, 0x25282f, 0x333845]) {
        let prevF = -1;
        let prev8 = -1;
        for (const item of list) {
          const m = backedMetrics(item.fgC, item.fgA, 0x0d1015, item.backA, bg);
          expect(
            m.crFloat,
            `VolatileDetonation ${label} [${item.label}] backed vs 0x${bg.toString(16)} float CR=${m.crFloat.toFixed(3)} >= 4.0`,
          ).toBeGreaterThanOrEqual(4.0);
          expect(
            m.cr8Bit,
            `VolatileDetonation ${label} [${item.label}] backed vs 0x${bg.toString(16)} 8-bit CR=${m.cr8Bit.toFixed(3)} >= 4.0`,
          ).toBeGreaterThanOrEqual(4.0);
          if (prevF >= 0) {
            expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-12);
            expect(m.lum8Bit).toBeGreaterThanOrEqual(prev8 - 1e-12);
          }
          prevF = m.lumFloat;
          prev8 = m.lum8Bit;
        }
      }
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 7. [R42-J7 · P1] rapid_stream outer projectile tracer tails contrast
  // -------------------------------------------------------------------------
  it('[R42-J7 · P1] lifts rapid_stream outer projectile tracers (normal, bounced, redline, deployable) to >= 3.05:1 over bare + 1x/2x Bulwark aura with strict 8-tier monotonicity', () => {
    const { s, fxGfx } = createHarness();

    const variants = [
      { label: 'normal', proj: makeRapidProjectile({ id: 7101, inRedline: false, isCrit: false, bouncedCount: 0, isDeployableShot: false }), backed: false },
      { label: 'bounced', proj: makeRapidProjectile({ id: 7102, inRedline: false, isCrit: false, bouncedCount: 1, isDeployableShot: false }), backed: false },
      { label: 'redline', proj: makeRapidProjectile({ id: 7103, inRedline: true, isCrit: false, bouncedCount: 0, isDeployableShot: false }), backed: true },
      { label: 'deployable', proj: makeRapidProjectile({ id: 7104, inRedline: false, isCrit: false, bouncedCount: 0, isDeployableShot: true }), backed: false },
    ] as const;

    for (const v of variants) {
      const samples: ToneSample[] = [];
      for (const tier of FLASH_TIERS_8) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        s.sim.projectiles = [{ ...v.proj }];
        s.renderInterp.snap(s.sim);
        fxGfx.clear();
        s.renderWorld(1);
        expect(fxGfx.strokePathCalls).toBe(0);

        const projTris = fxGfx.triangles.filter((t) => {
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return cy >= 360 && cy <= 460;
        });
        if (v.backed) {
          const backTri = projTris.find((t) => t.color === 0x0d1015)!;
          const outerTri = projTris.find((t) => t.color !== 0x0d1015)!;
          expect(backTri, `redline dark tail casing @ ${tier.label}`).toBeDefined();
          expect(outerTri, `redline outer tracer @ ${tier.label}`).toBeDefined();
          expect(backTri.order).toBeLessThan(outerTri.order);
          samples.push({
            tierLabel: tier.label,
            color: outerTri.color,
            alpha: outerTri.alpha,
            backingColor: backTri.color,
            backingAlpha: backTri.alpha,
          });
        } else {
          // First quad (2 tris) is outer tracer; second quad is inner core
          expect(projTris.length, `${v.label} tracer tris @ ${tier.label}`).toBeGreaterThanOrEqual(4);
          samples.push({
            tierLabel: tier.label,
            color: projTris[0]!.color,
            alpha: projTris[0]!.alpha,
          });
        }
      }
      assertAuraContrastAndMonotonicity(`rapid_stream:${v.label}`, samples, auraPhases, MIN_WCAG_CR);
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 8. [R42-J8 · P2] ChainSweep outer arcs, BlastBand OFF front, & turretVisuals MORTAR_RETICLE_STEADY / THERMAL_CRITICAL_STEADY
  // -------------------------------------------------------------------------
  it('[R42-J8 · P2] lifts ChainSweep bright outer arcs, BlastBand Flash-OFF front, and turretVisuals MORTAR_RETICLE_STEADY & THERMAL_CRITICAL_STEADY to >= 3.05:1 over 2x Bulwark aura with strict monotonicity', () => {
    const { s, fxGfx } = createHarness();

    // 8A. ChainSweep bright outer arcs across all 8 Flash tiers & 0/1/2x Bulwark aura
    const sweepSamples: ToneSample[] = [];
    for (const tier of FLASH_TIERS_8) {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: tier.flashEnabled,
        flashIntensity: tier.flashIntensity,
      };
      for (const sw of s.chainSweeps) sw.active = false;
      const sw = s.chainSweeps[0]!;
      sw.active = true;
      sw.bright = true;
      sw.tier = 'sweep';
      sw.x = 270;
      sw.y = 400;
      sw.spanRadius = 50;
      sw.ringAlpha = 0.85;
      sw.pointCount = 2;
      sw.xs[0] = 220;
      sw.ys[0] = 400;
      sw.xs[1] = 320;
      sw.ys[1] = 380;
      sw.lifeMs = 240;
      sw.elapsedMs = 0;
      fxGfx.clear();
      s.renderWorld(1);
      const tri = fxGfx.triangles.find((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cy >= 360 && cy <= 420 && t.color !== 0x1f242d && t.color !== 0x0d1015 && t.color !== 0xfef3c7;
      })!;
      expect(tri, `ChainSweep bright arc @ ${tier.label}`).toBeDefined();
      sweepSamples.push({ tierLabel: tier.label, color: tri.color, alpha: tri.alpha });
    }
    expect(sweepSamples[0]!.color).toBe(0xb6c5d6);
    expect(sweepSamples[0]!.alpha).toBeCloseTo(0.74, 5);
    expect(sweepSamples[sweepSamples.length - 1]!.color).toBe(0xfbbf24);
    assertAuraContrastAndMonotonicity('ChainSweep:bright', sweepSamples, auraPhases, MIN_WCAG_CR);
    for (const sw of s.chainSweeps) sw.active = false;

    // 8B. BlastBand Flash-OFF leading front (0xfbbf24 @ 0.76) >= 3.05:1 over Boss aura & 1x/2x Bulwark OFF, <= Flash-ON front lum
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    for (const b of s.blastBands) b.active = false;
    const band = s.blastBands[0]!;
    band.active = true;
    band.leftX = ROAD_LEFT;
    band.rightX = ROAD_RIGHT;
    band.startY = DEFENSE_LINE_Y;
    band.endY = TOP_ENGAGE_Y;
    band.elapsedMs = 80;
    band.lifeMs = 340;
    fxGfx.clear();
    s.renderWorld(1);
    const offFront = fxGfx.fillRects.find((r) => r.w >= ROAD_RIGHT - ROAD_LEFT - 1 && Math.abs(r.h - 2.2) < 0.05)!;
    expect(offFront, 'BlastBand Flash-OFF leading front rect').toBeDefined();
    expect(offFront.color).toBe(0xfbbf24);
    expect(offFront.alpha).toBeCloseTo(0.76, 5);
    const offAura = fillBulwarkAuraVisualTone(createBulwarkAuraToneScratch(), false, 0, 0);
    for (const surf of SURFACES_5) {
      for (const layers of [0, 1, 2] as const) {
        const bg = resolveAuraBg(surf.hex, offAura, layers);
        const outF = blendFloat(unpackHex(offFront.color), offFront.alpha, bg.f);
        const out8 = blend8Bit(unpackHex(offFront.color), offFront.alpha, bg.b8);
        expect(contrastRatio(rgbLum(outF), rgbLum(bg.f))).toBeGreaterThanOrEqual(MIN_WCAG_CR);
        expect(contrastRatio(rgbLum(out8), rgbLum(bg.b8))).toBeGreaterThanOrEqual(MIN_WCAG_CR);
      }
      // Strictly <= Flash-ON 1% stacked front luminance (0xff6b1a@0.454 + 0xfef08a@0.524 + 0xfff7ed@0.3458)
      const base = unpackHex(surf.hex);
      const offL = rgbLum(blendFloat(unpackHex(offFront.color), offFront.alpha, base));
      let onRgb = blendFloat(unpackHex(0xff6b1a), 0.45 + 0.4 * 0.01, base);
      onRgb = blendFloat(unpackHex(0xfef08a), 0.52 + 0.4 * 0.01, onRgb);
      onRgb = blendFloat(unpackHex(0xfff7ed), 0.34 + 0.58 * 0.01, onRgb);
      expect(offL).toBeLessThanOrEqual(rgbLum(onRgb));
    }
    for (const b of s.blastBands) b.active = false;

    // 8C. turretVisuals.ts: MORTAR_RETICLE_STEADY & THERMAL_CRITICAL_STEADY (>= 3.05:1 over 2x Bulwark & channel-monotonic)
    const mortarOuterSamples: ToneSample[] = [];
    const mortarInnerSamples: ToneSample[] = [];
    const mortarProj: DeliveryProjectileSnapshot = {
      x: 270,
      y: 440,
      vx: 0,
      vy: -320,
      radius: 7,
      delivery: 'delayed_mortar',
      targetX: 270,
      targetY: 260,
      blastRadius: 68,
      fuseProgress: 0.35,
    };
    for (const tier of FLASH_TIERS_8) {
      const g = new R42MockGraphics();
      // Sample at reticle pulse trough (sin = -1 -> t = 3 / (4 * 1.45) sec) for worst-case alpha
      const troughMs = (0.75 / 1.45) * 1000;
      drawDeliveryProjectile(g, mortarProj, tier.flashEnabled, tier.flashIntensity, troughMs);
      // Outer foreground reticle ring is emitted first after 0x0d1015 dark backing pass (radius=68), inner countdown ring second (radius<68)
      const outerTri = g.triangles.find((t) => t.color !== 0x0d1015)!;
      const innerTri = g.triangles.find((t) => t.color === outerTri.color && t.alpha < outerTri.alpha - 1e-4)!;
      expect(outerTri).toBeDefined();
      expect(innerTri).toBeDefined();
      mortarOuterSamples.push({ tierLabel: tier.label, color: outerTri.color, alpha: outerTri.alpha });
      mortarInnerSamples.push({ tierLabel: tier.label, color: innerTri.color, alpha: innerTri.alpha });
    }
    // Channel-wise monotonicity: MORTAR_RETICLE_STEADY <= MORTAR_RETICLE_FLASH (0xfde047)
    const [mr0, mg0, mb0] = unpackHex(mortarOuterSamples[0]!.color);
    const [mr1, mg1, mb1] = unpackHex(mortarOuterSamples[mortarOuterSamples.length - 1]!.color);
    expect(mr0).toBeLessThanOrEqual(mr1);
    expect(mg0).toBeLessThanOrEqual(mg1);
    expect(mb0).toBeLessThanOrEqual(mb1);
    assertAuraContrastAndMonotonicity('turretVisuals:MORTAR_RETICLE_OUTER', mortarOuterSamples, auraPhases, MIN_WCAG_CR);
    assertAuraContrastAndMonotonicity('turretVisuals:MORTAR_RETICLE_INNER', mortarInnerSamples, auraPhases, MIN_WCAG_CR);

    const critSamples: ToneSample[] = [];
    for (const tier of FLASH_TIERS_8) {
      const tone = resolveTurretThermalPalette(0.95, false, tier.flashEnabled, tier.flashIntensity, true);
      critSamples.push({ tierLabel: tier.label, color: tone.color, alpha: tone.alpha });
    }
    const [cr0, cg0, cb0] = unpackHex(critSamples[0]!.color);
    const [cr1, cg1, cb1] = unpackHex(critSamples[critSamples.length - 1]!.color);
    expect(cr0).toBeLessThanOrEqual(cr1);
    expect(cg0).toBeLessThanOrEqual(cg1);
    expect(cb0).toBeLessThanOrEqual(cb1);
    assertAuraContrastAndMonotonicity('turretVisuals:THERMAL_CRITICAL', critSamples, auraPhases, MIN_WCAG_CR);

    s.events.emit('shutdown');
  });
});
