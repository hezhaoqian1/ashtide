import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  createBulwarkAuraToneScratch,
  drawBurnZone,
  drawTurretAimPreview,
  fillBulwarkAuraVisualTone,
  resolveBurnZoneVisualTone,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type BurnZoneSnapshot,
  type GraphicsLike,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';
import type { TurretDelivery } from '../src/data/types.ts';
import {
  DEFENSE_LINE_Y,
  FIXED_DT_MS,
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
// WCAG 1.4.11 & 1x / 2x Bulwark Aura Compositing Helpers (exact R39 formula)
// ---------------------------------------------------------------------------

const MIN_WCAG_CR = 3.05;
const MIN_LOCK_X_CR = 4.5;

const SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
] as const;

const FLASH_TIERS = [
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

function hexLum(hex: number): number {
  return rgbLum(unpackHex(hex));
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
      tones: FLASH_TIERS.map((t) =>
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
      tones: FLASH_TIERS.map((t) =>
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
  check8BitMono = true,
): void {
  expect(samples.length).toBe(FLASH_TIERS.length);
  for (const phase of auraPhases) {
    for (const surf of SURFACES) {
      for (const layer of AURA_LAYERS) {
        let prevF = -1;
        let prev8 = -1;
        let prevTier = '';
        for (let i = 0; i < FLASH_TIERS.length; i += 1) {
          const s = samples[i]!;
          const aura = phase.tones[i]!;
          const bg = resolveAuraBg(surf.hex, aura, layer.count);
          let effBgF = bg.f;
          let effBg8 = bg.b8;
          if (s.backingColor !== undefined && s.backingAlpha !== undefined) {
            const bkRgb = unpackHex(s.backingColor);
            effBgF = blendFloat(bkRgb, s.backingAlpha, effBgF);
            effBg8 = blend8Bit(bkRgb, s.backingAlpha, effBg8);
          }
          const fgRgb = unpackHex(s.color);
          const outF = blendFloat(fgRgb, s.alpha, effBgF);
          const out8 = blend8Bit(fgRgb, s.alpha, effBg8);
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
            if (check8BitMono) {
              expect(
                lOut8,
                `${name} ${surf.label} + ${layer.label} (${phase.label}) 8-bit monotonic ${prevTier}->${s.tierLabel}: ${lOut8.toFixed(6)} >= ${prev8.toFixed(6)}`,
              ).toBeGreaterThanOrEqual(prev8 - 1e-12);
            }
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

interface RecordedStroke {
  readonly order: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class R38MockGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public strokes: RecordedStroke[] = [];
  private curPoints: Array<readonly [number, number]> = [];

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.strokes.length = 0;
    this.curPoints = [];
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
  public beginPath(): this {
    this.curPoints = [];
    return this;
  }
  public moveTo(x: number, y: number): this {
    this.curPoints.push([x, y]);
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.curPoints.push([x, y]);
    return this;
  }
  public closePath(): this { return this; }
  public fillPath(): this { return this; }
  public strokePath(): this {
    this.strokes.push({
      order: this.opSeq++,
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
      points: this.curPoints.slice(),
    });
    return this;
  }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

function makeCanvas2DFallbackGraphics(): R38MockGraphics {
  const gfx = new R38MockGraphics();
  (gfx as unknown as { fillTriangle: undefined }).fillTriangle = undefined;
  return gfx;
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
    public width = 0;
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
    public setColor(c: string): this { this.style.color = c; return this; }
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

interface MockTextAccess {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
  alpha: number;
  text: string;
  setVisible: (v: boolean) => void;
  setAlpha: (a: number) => void;
  setPosition: (x: number, y: number) => void;
  setText: (t: string) => void;
}

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  elapsedMs: number;
  lifeMs: number;
  alpha: number;
  bright: boolean;
}

interface ParticleSlot {
  active: boolean;
  kind: 'spark' | 'shard' | 'steam';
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
  clipToHighway?: boolean;
}

interface R38SceneAccess {
  sim: SimState;
  worldGfx: R38MockGraphics;
  fxGfx: R38MockGraphics;
  reticleGfx: R38MockGraphics;
  hudGfx: R38MockGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  visualTimeMs: number;
  bannerTimerMs: number;
  bannerLabel: MockTextAccess;
  sweepCalloutLabel: MockTextAccess;
  sweepCalloutTimerMs: number;
  overheatReticleLabel: MockTextAccess;
  onboardingHintMs: number;
  onboardingHintLabel: MockTextAccess;
  onboardingFlow: { syncExternalProgress(progress: { completed: boolean }): boolean };
  bossPresentation: {
    getState: () => {
      bar: { visible: boolean; alpha: number };
      warning: { warningActive: boolean; bannerAlpha: number; bannerSlideOffsetY: number };
    };
  };
  impactRings: ImpactRingSlot[];
  particles: ParticleSlot[];
  preStepProjById: Map<number, unknown>;
  preStepProjectileCount: number;
  aliveIdScratch: Set<number>;
  hitProjMatchScratch: {
    inRedline: boolean | null;
    inLaw3Hot: boolean | null;
    canBePierceBlocked: boolean;
  };
  renderInterp: { snap: (sim: SimState) => void };
  renderWorld(alpha: number): void;
  renderHud(): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  showBossCounterplayCallout(
    text: string,
    worldX: number,
    worldY: number,
    colorCss: string,
    durationMs: number,
    bossKind: 'interrupt' | 'tether',
  ): void;
  relocateSweepCalloutFromPopups(popups: readonly unknown[]): void;
  getSweepCalloutHalfW?: () => number;
  enterUpgradePhase(): void;
  freezeEndPhaseVisuals(phase: 'victory' | 'defeat'): void;
  startNewRun(seed?: number): void;
  events: { emit(event: string): void };
}

function createSceneHarness(): {
  scene: AshtideScene;
  s: R38SceneAccess;
  worldGfx: R38MockGraphics;
  fxGfx: R38MockGraphics;
  reticleGfx: R38MockGraphics;
  hudGfx: R38MockGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R38SceneAccess;
  const worldGfx = new R38MockGraphics();
  const fxGfx = new R38MockGraphics();
  const reticleGfx = new R38MockGraphics();
  const hudGfx = new R38MockGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.reticleGfx = reticleGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.aimX = 270;
  s.aimY = 420;
  s.renderInterp.snap(s.sim);
  return { scene, s, worldGfx, fxGfx, reticleGfx, hudGfx };
}

function makeDummyAsher(id: number, x: number, y: number, isBoss = false): Asher {
  return {
    id,
    kind: isBoss ? 'tidebringer-ashencrown' : 'crawler',
    name: isBoss ? '灰冠潮主' : '爬行灰骸',
    archetype: isBoss ? 'armored' : 'crawler',
    x,
    y,
    vx: 0,
    vy: 20,
    speed: 20,
    radius: isBoss ? 44 : 16,
    hp: 600,
    maxHp: 600,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: isBoss ? 2 : 0.4,
    contactDamage: 10,
    reward: 10,
    isBoss,
    formIndex: isBoss ? 3 : 1,
    hitFlashMs: 0,
    enraged: false,
    tidebringerId: isBoss ? 'tidebringer-ashencrown' : undefined,
    activeTetherCount: 0,
    shieldTetherReduction: 0,
  };
}

function makeDummyProjectile(
  id: number,
  x: number,
  y: number,
  vy: number,
  inRedline: boolean,
  inLaw3Hot: boolean,
): Projectile {
  return {
    id,
    x,
    y,
    prevX: x,
    prevY: y + 10,
    vx: 0,
    vy,
    radius: 5,
    damage: 28,
    baseDamage: 28,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    lifeTicks: 3,
    isCrit: false,
    inRedline,
    inLaw3Hot,
    hitIds: [],
    delivery: 'rapid_stream',
    weaponId: 'ashrain',
  };
}

describe('R38-B Scene & Turret Contrast + Zero-GC Audit Closure (R41-J3, R40-J3, R40-J4, R40-J1/R41-J6, R36-F2, R41-J5b)', () => {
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
  // 1. [R41-J3 · P1] Overheat reticle inner lock-X cross contrast
  // -------------------------------------------------------------------------
  it('[R41-J3 · P1] overheat reticle inner lock-X draws 4.0px dark backing (0x090b10 @ 0.92) beneath lock-X strokes on BOTH WebGL and Canvas2D with >= 4.5:1 effective CR over bare + 1x/2x Bulwark aura', () => {
    const { s, fxGfx, reticleGfx, hudGfx } = createSceneHarness();
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.aimX = 270;
    s.aimY = 400;
    s.renderInterp.snap(s.sim);

    // 1A. WebGL triangle-line path (world reticle on reticleGfx)
    const webglSamples: ToneSample[] = [];
    for (const tier of FLASH_TIERS) {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: tier.flashEnabled,
        flashIntensity: tier.flashIntensity,
      };
      fxGfx.clear();
      reticleGfx.clear();
      s.renderWorld(1);

      const centerTris = reticleGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 270, cy - 400) < 6;
      });
      const backingTris = centerTris.filter(
        (t) => t.color === 0x090b10 && Math.abs(t.alpha - 0.92) < 1e-4,
      );
      const fgTris = centerTris.filter((t) => t.color !== 0x090b10);

      expect(
        backingTris.length,
        `WebGL lock-X dark backing (4 tris = 2 diagonal quads) @ ${tier.label}`,
      ).toBe(4);
      expect(fgTris.length, `WebGL lock-X foreground (4 tris) @ ${tier.label}`).toBe(4);
      expect(
        Math.max(...backingTris.map((t) => t.order)),
        `WebGL lock-X dark backing must render strictly BEFORE foreground @ ${tier.label}`,
      ).toBeLessThan(Math.min(...fgTris.map((t) => t.order)));

      // Verify backing quad thickness is ~4.0px (triangle area for length sqrt(11^2+11^2)=15.556 and width 4.0 -> area = 0.5*L*W = 31.11)
      const b0 = backingTris[0]!;
      const bArea = Math.abs(
        (b0.x1 - b0.x0) * (b0.y2 - b0.y0) - (b0.x2 - b0.x0) * (b0.y1 - b0.y0),
      ) * 0.5;
      const bWidth = (2 * bArea) / Math.hypot(11, 11);
      expect(bWidth, `WebGL lock-X backing stroke width ~4.0px @ ${tier.label}`).toBeCloseTo(4.0, 1);

      webglSamples.push({
        tierLabel: tier.label,
        color: fgTris[0]!.color,
        alpha: fgTris[0]!.alpha,
        backingColor: backingTris[0]!.color,
        backingAlpha: backingTris[0]!.alpha,
      });
    }
    assertAuraContrastAndMonotonicity(
      'overheat lock-X (WebGL)',
      webglSamples,
      auraPhases,
      MIN_LOCK_X_CR,
    );

    // 1B. Canvas2D fallback path (world reticle on reticleGfx)
    const canvasGfx = makeCanvas2DFallbackGraphics();
    s.reticleGfx = canvasGfx;
    const c2dSamples: ToneSample[] = [];
    for (const tier of FLASH_TIERS) {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: tier.flashEnabled,
        flashIntensity: tier.flashIntensity,
      };
      canvasGfx.clear();
      s.renderWorld(1);

      const lockStrokes = canvasGfx.strokes.filter(
        (st) =>
          st.points.length === 4 &&
          st.points.every(([px, py]) => Math.hypot(px - 270, py - 400) < 9),
      );
      const backStroke = lockStrokes.find(
        (st) => st.color === 0x090b10 && Math.abs(st.width - 4.0) < 1e-4 && Math.abs(st.alpha - 0.92) < 1e-4,
      );
      const fgStroke = lockStrokes.find(
        (st) => st.color !== 0x090b10 && Math.abs(st.width - 2.0) < 1e-4,
      );
      expect(backStroke, `Canvas2D lock-X 4.0px dark backing @ ${tier.label}`).toBeDefined();
      expect(fgStroke, `Canvas2D lock-X 2.0px foreground @ ${tier.label}`).toBeDefined();
      expect(backStroke!.order).toBeLessThan(fgStroke!.order);

      c2dSamples.push({
        tierLabel: tier.label,
        color: fgStroke!.color,
        alpha: fgStroke!.alpha,
        backingColor: backStroke!.color,
        backingAlpha: backStroke!.alpha,
      });
    }
    assertAuraContrastAndMonotonicity(
      'overheat lock-X (Canvas2D)',
      c2dSamples,
      auraPhases,
      MIN_LOCK_X_CR,
    );

    // 1C. HUD ghost overheat reticle over active Boss Warning banner (WebGL)
    s.reticleGfx = reticleGfx;
    s.aimX = 270;
    s.aimY = 250;
    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.bannerAlpha = 1;
    warn.bannerSlideOffsetY = 0;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    fxGfx.clear();
    reticleGfx.clear();
    hudGfx.clear();
    s.renderWorld(1);
    s.renderHud();
    const hudCenterTris = hudGfx.triangles.filter((t) => {
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      return Math.hypot(cx - 270, cy - 250) < 6;
    });
    const hudBack = hudCenterTris.filter((t) => t.color === 0x090b10 && Math.abs(t.alpha - 0.92) < 1e-4);
    const hudFg = hudCenterTris.filter((t) => t.color !== 0x090b10);
    expect(hudBack.length, 'HUD ghost lock-X uses 4.0px 0x090b10@0.92 backing').toBe(4);
    expect(hudFg.length).toBe(4);
    expect(Math.max(...hudBack.map((t) => t.order))).toBeLessThan(Math.min(...hudFg.map((t) => t.order)));

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 2. [R40-J3 · P1] Cyan tether / amber drag / crit shards contrast
  // -------------------------------------------------------------------------
  it('[R40-J3 · P1] cyan tether, amber drag, and crit shards clear >= 3.05:1 (float & 8-bit) over bare + 1x/2x Bulwark aura with strict 8-tier monotonicity', () => {
    const { s, fxGfx } = createSceneHarness();
    s.aimX = 270;
    s.aimY = 760;
    s.renderInterp.snap(s.sim);
    const shardInputs = [
      { label: 'cyan-7dd3fc', color: 0x7dd3fc },
      { label: 'cyan-38bdf8', color: 0x38bdf8 },
      { label: 'cyan-5ea3cc', color: 0x5ea3cc },
      { label: 'amber-fbbf24', color: 0xfbbf24 },
      { label: 'amber-d99226', color: 0xd99226 },
      { label: 'crit-ffd84a', color: 0xffd84a },
    ] as const;

    for (const cfg of shardInputs) {
      const samples: ToneSample[] = [];
      for (const tier of FLASH_TIERS) {
        for (const p of s.particles) p.active = false;
        for (const r of s.impactRings) r.active = false;
        const slot = s.particles[0]!;
        slot.active = true;
        slot.kind = 'shard';
        slot.x = 270;
        slot.y = 420;
        slot.vx = 0;
        slot.vy = -120;
        slot.size = 6;
        slot.color = cfg.color;
        slot.alpha = 1;
        slot.elapsedMs = 0;
        slot.lifeMs = 240;
        slot.rotation = 0;
        slot.vRot = 0;

        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        fxGfx.clear();
        s.renderWorld(1);

        const shardTris = fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.hypot(cx - 270, cy - 420) < 20;
        });
        expect(shardTris.length, `${cfg.label} @ ${tier.label} emits 2 tris`).toBe(2);
        samples.push({
          tierLabel: tier.label,
          color: shardTris[0]!.color,
          alpha: shardTris[0]!.alpha,
        });
      }

      if (cfg.label.startsWith('cyan-')) {
        expect(samples[0]!.color, `${cfg.label} Flash-OFF never leaks raw 0x38bdf8`).not.toBe(0x38bdf8);
      }
      assertAuraContrastAndMonotonicity(`shard:${cfg.label}`, samples, auraPhases, MIN_WCAG_CR);
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 3. [R40-J4 · P1] Central impactRings & spark particles contrast
  // -------------------------------------------------------------------------
  it('[R40-J4 · P1] central impactRings and spark particles clear >= 3.05:1 over bare + 1x/2x Bulwark aura, preserve 0xe0f2fe ceilings (<=0.4066 / <=0.6971) & locked Flash-OFF hues', () => {
    const { s, fxGfx } = createSceneHarness();
    s.aimX = 270;
    s.aimY = 760;
    s.renderInterp.snap(s.sim);

    // 3A. Central active impactRings (all 20 canonical ring colors)
    const ringColors = [
      0xef4444, 0xf87171, 0xfb7185, 0xdc566a,
      0xf97316, 0xb8864b, 0xfb923c, 0xf59e0b,
      0xd99226, 0xd99a24, 0xfbbf24, 0xdcb93a,
      0xfde047, 0xffe14d, 0xd4a56a, 0xff6b2b,
      0x5ea3cc, 0x38bdf8, 0x7dd3fc, 0xf8fafc,
    ] as const;

    for (const rawColor of ringColors) {
      const samples: ToneSample[] = [];
      for (const tier of FLASH_TIERS) {
        for (const p of s.particles) p.active = false;
        for (const r of s.impactRings) r.active = false;
        const ring = s.impactRings[0]!;
        ring.active = true;
        ring.bright = true;
        ring.x = 270;
        ring.y = 420;
        ring.startRadius = 18;
        ring.endRadius = 60;
        ring.color = rawColor;
        ring.alpha = rawColor === 0xf8fafc ? 0.56 : 0.22;
        ring.lifeMs = 200;
        ring.elapsedMs = 0;

        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        fxGfx.clear();
        s.renderWorld(1);

        const tri = fxGfx.triangles.find((tr) => {
          const cx = (tr.x0 + tr.x1 + tr.x2) / 3;
          const cy = (tr.y0 + tr.y1 + tr.y2) / 3;
          return Math.abs(Math.hypot(cx - 270, cy - 420) - 18) < 6;
        });
        expect(tri, `impactRing 0x${rawColor.toString(16)} @ ${tier.label}`).toBeDefined();
        samples.push({ tierLabel: tier.label, color: tri!.color, alpha: tri!.alpha });
      }

      // Flash-OFF keeps canonical ochre 0xd4a56a
      expect(samples[0]!.color).toBe(0xd4a56a);
      if (rawColor === 0xf8fafc) {
        expect(samples[samples.length - 1]!.alpha).toBeLessThanOrEqual(0.62 + 1e-6);
      }
      assertAuraContrastAndMonotonicity(
        `impactRing:0x${rawColor.toString(16)}`,
        samples,
        auraPhases,
        MIN_WCAG_CR,
      );
    }

    // 3B. Central spark particles (all 22 canonical + legacy spark colors)
    const sparkColors = [
      0xffb347, 0xf59e0b, 0xfb923c, 0xff6b2b,
      0xf87171, 0x7dd3fc, 0x5ea3cc, 0xe0f2fe,
      0xfbbf24, 0xfde047, 0xffdf5a, 0xfff3b0,
      0xffe9b0, 0xfef08a, 0xfff7ed, 0xffffff,
      0xa3e635, 0xd98632, 0xd99226, 0x94a3b8,
      0xc98a3a, 0xf47070,
    ] as const;

    for (const rawColor of sparkColors) {
      const samples: ToneSample[] = [];
      for (const tier of FLASH_TIERS) {
        for (const p of s.particles) p.active = false;
        for (const r of s.impactRings) r.active = false;
        const slot = s.particles[0]!;
        slot.active = true;
        slot.kind = 'spark';
        slot.x = 270;
        slot.y = 420;
        slot.vx = 160;
        slot.vy = -120;
        slot.size = 5;
        slot.color = rawColor;
        slot.alpha = 1;
        slot.elapsedMs = 0;
        slot.lifeMs = 240;

        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        fxGfx.clear();
        s.renderWorld(1);

        const sparkTris = fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.hypot(cx - 270, cy - 420) < 25;
        });
        expect(sparkTris.length, `spark 0x${rawColor.toString(16)} @ ${tier.label} emits 2 tris`).toBe(2);
        samples.push({
          tierLabel: tier.label,
          color: sparkTris[0]!.color,
          alpha: sparkTris[0]!.alpha,
        });
      }

      // Preserve locked Flash-OFF hues (horde-6to12-presentation: 0xd98632, audit-r15: 0xd99226, boss-visuals: 0x5ea3cc)
      if (rawColor === 0xfb923c || rawColor === 0xff6b2b || rawColor === 0xd98632) {
        expect(samples[0]!.color).toBe(0xd98632);
      }
      if (rawColor === 0xfff3b0 || rawColor === 0xffe9b0 || rawColor === 0xfbbf24 || rawColor === 0xd99226) {
        expect(samples[0]!.color).toBe(0xd99226);
      }
      if (rawColor === 0x7dd3fc || rawColor === 0x5ea3cc || rawColor === 0xe0f2fe) {
        expect(samples[0]!.color).toBe(0x5ea3cc);
      }
      // Preserve R36-F1 0xe0f2fe luminance ceilings: <= 0.4066 @ 50% and <= 0.6971 @ 100% over bare #333845
      if (rawColor === 0xe0f2fe) {
        const s50 = samples.find((x) => x.tierLabel === '50%')!;
        const s100 = samples.find((x) => x.tierLabel === '100%')!;
        const bg33 = unpackHex(0x333845);
        expect(rgbLum(blendFloat(unpackHex(s50.color), s50.alpha, bg33))).toBeLessThanOrEqual(0.4066);
        expect(rgbLum(blend8Bit(unpackHex(s50.color), s50.alpha, bg33))).toBeLessThanOrEqual(0.4066);
        expect(rgbLum(blendFloat(unpackHex(s100.color), s100.alpha, bg33))).toBeLessThanOrEqual(0.6971);
        expect(rgbLum(blend8Bit(unpackHex(s100.color), s100.alpha, bg33))).toBeLessThanOrEqual(0.6971);
      }

      assertAuraContrastAndMonotonicity(
        `spark:0x${rawColor.toString(16)}`,
        samples,
        auraPhases,
        MIN_WCAG_CR,
      );
    }

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 4. [R40-J1 · P2] + [R41-J6 · P2] Dynamic SWEEP_CALLOUT_HALF_W
  // -------------------------------------------------------------------------
  it('[R40-J1 + R41-J6 · P2] computes dynamic zero-alloc getSweepCalloutHalfW >= 65px for Boss #30 链结击破 · 余1链, clamps inside highway, and widens overheatReticleLabel dodge radius', () => {
    const { s } = createSceneHarness();

    // 4A. Zero-alloc character fallback when Phaser Text.width === 0 (headless mock)
    s.sweepCalloutLabel.width = 0;
    s.sweepCalloutLabel.setText('清扫 ×5!');
    expect(typeof s.getSweepCalloutHalfW).toBe('function');
    expect(s.getSweepCalloutHalfW!()).toBe(54);

    s.sweepCalloutLabel.setText('链结击破 · 余1链');
    const fallbackHalfW = s.getSweepCalloutHalfW!();
    expect(fallbackHalfW, 'headless fallback halfW for 链结击破 · 余1链 >= 65px').toBeGreaterThanOrEqual(65);

    // 4B. Measured Phaser width takes precedence when wider
    s.sweepCalloutLabel.width = 148;
    expect(s.getSweepCalloutHalfW!()).toBe(74);

    // 4C. Left & right highway edge clamping keeps wide callout strictly inside [ROAD_LEFT, ROAD_RIGHT]
    s.sweepCalloutLabel.width = 0;
    s.showBossCounterplayCallout('链结击破 · 余1链', ROAD_LEFT + 2, 360, '#7dd3fc', 760, 'tether');
    const leftEdge = s.sweepCalloutLabel.x - fallbackHalfW;
    expect(leftEdge, 'wide Boss callout left edge >= ROAD_LEFT').toBeGreaterThanOrEqual(ROAD_LEFT);

    s.showBossCounterplayCallout('链结击破 · 余1链', ROAD_RIGHT - 2, 360, '#7dd3fc', 760, 'tether');
    const rightEdge = s.sweepCalloutLabel.x + fallbackHalfW;
    expect(rightEdge, 'wide Boss callout right edge <= ROAD_RIGHT').toBeLessThanOrEqual(ROAD_RIGHT);

    // Also verify relocateSweepCalloutFromPopups preserves dynamic edge clamp
    s.sweepCalloutLabel.setPosition(ROAD_LEFT + 50, 360);
    s.relocateSweepCalloutFromPopups([]);
    expect(s.sweepCalloutLabel.x - fallbackHalfW).toBeGreaterThanOrEqual(ROAD_LEFT);

    // 4D. overheatReticleLabel dodges wide Boss callout even at |dx| = 106px (previously missed by static < 100px!)
    s.sweepCalloutLabel.width = 0;
    s.showBossCounterplayCallout('链结击破 · 余1链', 270, 420, '#7dd3fc', 760, 'tether');
    const calloutX = s.sweepCalloutLabel.x;
    const calloutY = s.sweepCalloutLabel.y;

    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.aimX = calloutX + 106; // 106px horizontal gap: exceeds old 100px threshold, but < 68 + 40 + 6 = 114px!
    s.aimY = calloutY - 28;  // places default overheatReticleLabel at calloutY (same row!)
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);

    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(
      Math.abs(s.overheatReticleLabel.y - calloutY),
      'overheatReticleLabel must vertically dodge wide Boss callout at dx=106px (zero overlap)',
    ).toBeGreaterThanOrEqual(22);

    s.events.emit('shutdown');
  });

  // -------------------------------------------------------------------------
  // 5. [R36-F2 · P1] Lazy preStepProjById + aliveIdScratch zero-GC
  // -------------------------------------------------------------------------
  it('[R36-F2 · P1] lazily populates preStepProjById and aliveIdScratch ONLY on ticks with hit lookups (0 Map/Set churn on 0-hit ticks) while preserving exact redline/Law3 resolution & cleanup', () => {
    const { scene, s } = createSceneHarness();

    // Seed 12 live flying projectiles on empty highway (no enemies -> zero hits)
    s.sim.ashers = [];
    s.sim.projectiles = Array.from({ length: 12 }, (_, idx) =>
      makeDummyProjectile(100 + idx, 180 + idx * 14, 520, -600, idx % 2 === 0, idx % 3 === 0),
    );
    s.sim.turret.fireCooldown = 999; // prevent new shots on 0-event ticks

    const mapSetSpy = vi.spyOn(s.preStepProjById, 'set');
    const mapClearSpy = vi.spyOn(s.preStepProjById, 'clear');
    const setAddSpy = vi.spyOn(s.aliveIdScratch, 'add');
    const setClearSpy = vi.spyOn(s.aliveIdScratch, 'clear');

    // Run 6 steady 0-hit ticks
    for (let t = 1; t <= 6; t += 1) {
      scene.update(t * FIXED_DT_MS, FIXED_DT_MS);
    }

    expect(mapSetSpy, '0-hit ticks must NOT populate preStepProjById').not.toHaveBeenCalled();
    expect(mapClearSpy, '0-hit ticks must NOT churn preStepProjById.clear()').not.toHaveBeenCalled();
    expect(setAddSpy, '0-hit ticks must NOT populate aliveIdScratch for projectiles').not.toHaveBeenCalled();
    expect(setClearSpy, '0-hit ticks must NOT churn aliveIdScratch.clear()').not.toHaveBeenCalled();
    expect(s.preStepProjById.size).toBe(0);
    expect(s.aliveIdScratch.size).toBe(0);

    // Run a fire-only tick (events.length > 0 due to 'fire', but 0 'hit' events!)
    s.sim.turret.fireCooldown = 0;
    s.aimX = 270;
    s.aimY = 300;
    (s as unknown as { pointerDownLeft: boolean }).pointerDownLeft = true;
    scene.update(7 * FIXED_DT_MS, FIXED_DT_MS);
    (s as unknown as { pointerDownLeft: boolean }).pointerDownLeft = false;

    expect(mapSetSpy, 'fire-only 0-hit tick must NOT populate preStepProjById').not.toHaveBeenCalled();
    expect(setAddSpy, 'fire-only 0-hit tick must NOT populate aliveIdScratch').not.toHaveBeenCalled();

    // Now place a Boss directly in front of a redline + Law3-hot projectile so a REAL hit occurs during scene.update()
    const boss = makeDummyAsher(900, 270, 360, true);
    s.sim.ashers = [boss];
    s.sim.projectiles = [
      makeDummyProjectile(501, 270, 395, -900, true, true), // will hit boss on next tick
      makeDummyProjectile(502, 120, 500, -600, false, false), // still alive after tick
    ];
    s.sim.turret.fireCooldown = 999;
    s.sim.turret.heat = 0; // turret is cold now; projectile's launch-time redline + Law3 flags MUST win!
    s.sim.turret.inRedlineZone = false;
    for (const r of s.impactRings) r.active = false;

    scene.update(8 * FIXED_DT_MS, FIXED_DT_MS);

    // Lazy lookup resolved launch-time inRedline === true & inLaw3Hot === true, and cleaned up after tick
    expect(s.hitProjMatchScratch.inRedline, 'launch-time redline preserved via lazy index').toBe(true);
    expect(s.hitProjMatchScratch.inLaw3Hot, 'launch-time Law3-hot preserved via lazy index').toBe(true);
    expect(s.preStepProjById.size, 'preStepProjById cleared after hit tick (no stale IDs)').toBe(0);
    expect(s.aliveIdScratch.size, 'aliveIdScratch cleared after hit tick').toBe(0);

    // Subsequent 0-hit tick again performs ZERO Map/Set churn
    mapSetSpy.mockClear();
    mapClearSpy.mockClear();
    setAddSpy.mockClear();
    setClearSpy.mockClear();
    s.sim.ashers = [];
    s.sim.projectiles = [makeDummyProjectile(601, 200, 540, -600, false, false)];
    scene.update(9 * FIXED_DT_MS, FIXED_DT_MS);
    expect(mapSetSpy).not.toHaveBeenCalled();
    expect(setAddSpy).not.toHaveBeenCalled();

    // Lifecycle resets clear & invalidate cleanly
    s.enterUpgradePhase();
    expect(s.preStepProjById.size).toBe(0);
    expect(s.preStepProjectileCount).toBe(0);
    s.freezeEndPhaseVisuals('defeat');
    expect(s.preStepProjById.size).toBe(0);
    s.startNewRun(42);
    expect(s.preStepProjById.size).toBe(0);
    s.events.emit('shutdown');
    expect(s.preStepProjById.size).toBe(0);
  });

  // -------------------------------------------------------------------------
  // 6. [R41-J5b · P2] Turret burn rim & overheat aim preview over 2x Bulwark aura
  // -------------------------------------------------------------------------
  it('[R41-J5b · P2] turret burn rim (turretVisuals) and overheat aim preview (turretAimPreview) clear >= 3.05:1 over bare + 1x/2x Bulwark aura with strict monotonicity', () => {
    // 6A. Burn zone rim & flecks via real resolveBurnZoneVisualTone + drawBurnZone
    const burnZone: BurnZoneSnapshot = {
      x: 270,
      y: 380,
      radius: 70,
      remainingTicks: 100,
      maxTicks: 156,
    };
    const rimSamples: ToneSample[] = [];
    const fleckSamples: ToneSample[] = [];
    for (const tier of FLASH_TIERS) {
      const tone = resolveBurnZoneVisualTone(
        burnZone.remainingTicks,
        burnZone.maxTicks,
        tier.flashEnabled,
        tier.flashIntensity,
        0,
      );
      rimSamples.push({ tierLabel: tier.label, color: tone.rimColor, alpha: tone.rimAlpha });
      fleckSamples.push({ tierLabel: tier.label, color: tone.fleckColor, alpha: tone.fleckAlpha });

      const g = new R38MockGraphics();
      drawBurnZone(g, burnZone, tier.flashEnabled, tier.flashIntensity, 0);
      expect(g.triangles.length).toBeGreaterThan(30);
    }
    expect(hexLum(rimSamples[0]!.color), 'BURN_RIM_STEADY lum < BURN_RIM_FLASH (0xfde047)').toBeLessThan(
      hexLum(0xfde047),
    );
    assertAuraContrastAndMonotonicity('turretVisuals:BURN_RIM', rimSamples, auraPhases, MIN_WCAG_CR);
    assertAuraContrastAndMonotonicity('turretVisuals:BURN_FLECK', fleckSamples, auraPhases, MIN_WCAG_CR);

    // 6B. Overheat aim preview across ALL 6 TurretDelivery types via real drawTurretAimPreview
    const deliveries: readonly TurretDelivery[] = [
      'delayed_mortar',
      'breach_scatter',
      'returning_blade',
      'escalating_lance',
      'pierce_slug',
      'rapid_stream',
    ];
    for (const delivery of deliveries) {
      const samples: ToneSample[] = [];
      for (const tier of FLASH_TIERS) {
        const g = new R38MockGraphics();
        const input: TurretAimPreviewInput = {
          delivery,
          turretX: TURRET_X,
          turretY: TURRET_Y,
          aimX: 270,
          aimY: 420,
          aimAngle: -Math.PI / 2,
          roadLeft: ROAD_LEFT,
          roadRight: ROAD_RIGHT,
          topEngageY: TOP_ENGAGE_Y,
          defenseLineY: DEFENSE_LINE_Y,
          heatRatio: 1,
          heatSpreadRad: 0.06,
          range: 900,
          optimalRangeMax: 270,
          blastRadius: 70,
          inRedline: false,
          overheated: true,
          flashVisible: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
          timeMs: 0,
        };
        drawTurretAimPreview(g, input);
        expect(g.triangles.length, `${delivery} overheated draws preview tris`).toBeGreaterThan(0);

        // Pick the minimum-alpha rendered triangle (worst-case contrast, e.g. breach_scatter arc @ 0.76)
        let worstTri = g.triangles[0]!;
        for (const tri of g.triangles) {
          if (tri.alpha < worstTri.alpha) {
            worstTri = tri;
          }
        }
        samples.push({
          tierLabel: tier.label,
          color: worstTri.color,
          alpha: worstTri.alpha,
        });
      }
      expect(
        hexLum(samples[0]!.color),
        `${delivery} COLOR_OVERHEAT_STEADY lum < COLOR_OVERHEAT_FLASH (0xffb48a)`,
      ).toBeLessThan(hexLum(0xffb48a));
      assertAuraContrastAndMonotonicity(
        `turretAimPreview:${delivery}:overheated`,
        samples,
        auraPhases,
        MIN_WCAG_CR,
      );
    }
  });
});
