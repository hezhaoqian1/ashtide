import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BossDeathFxController,
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type BossDeathRoadBounds,
  type BossPresentationController,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  getThrottleTierSpec,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (recording Graphics & Text calls)
// ---------------------------------------------------------------------------

interface DrawOp {
  op: 'rect' | 'tri' | 'strokeRect' | 'strokePath';
  color: number;
  alpha: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

const { MockSceneBase, MockGraphics } = vi.hoisted(() => {
  class Emitter {
    private readonly map = new Map<string, Array<(...args: unknown[]) => void>>();
    public on(ev: string, fn: (...args: unknown[]) => void): this {
      const list = this.map.get(ev) ?? [];
      list.push(fn);
      this.map.set(ev, list);
      return this;
    }
    public once(ev: string, fn: (...args: unknown[]) => void): this {
      return this.on(ev, fn);
    }
    public off(ev: string, fn?: (...args: unknown[]) => void): this {
      if (!fn) {
        this.map.delete(ev);
        return this;
      }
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

  class MockText {
    public text: string;
    public color: string;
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
      this.color = typeof style.color === 'string' ? style.color : '#ffffff';
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this {
      this.color = c;
      this.style.color = c;
      return this;
    }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      if (typeof s.color === 'string') this.color = s.color;
      return this;
    }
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

  class MockGraphics {
    public ops: DrawOp[] = [];
    public lastFillColor = 0;
    public lastFillAlpha = 1;
    public lastLineColor = 0;
    public lastLineAlpha = 1;
    public strokePathCount = 0;
    public pendingFillStyle = false;
    public orphanFillStyleCount = 0;
    public fillTriangle?: (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => MockGraphics;

    public constructor(enableFastTri = true) {
      if (enableFastTri) {
        this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
          this.pendingFillStyle = false;
          this.ops.push({
            op: 'tri',
            color: this.lastFillColor,
            alpha: this.lastFillAlpha,
            x: x0,
            y: y0,
            x1,
            y1,
            x2,
            y2,
          });
          return this;
        };
      }
    }

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.ops = [];
      this.strokePathCount = 0;
      this.pendingFillStyle = false;
      this.orphanFillStyleCount = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      if (this.pendingFillStyle) {
        this.orphanFillStyleCount += 1;
      }
      this.pendingFillStyle = true;
      this.lastFillColor = color;
      this.lastFillAlpha = alpha;
      return this;
    }
    public lineStyle(_width: number, color: number, alpha = 1): this {
      this.lastLineColor = color;
      this.lastLineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.pendingFillStyle = false;
      this.ops.push({
        op: 'rect',
        color: this.lastFillColor,
        alpha: this.lastFillAlpha,
        x,
        y,
        w,
        h,
      });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.ops.push({
        op: 'strokeRect',
        color: this.lastLineColor,
        alpha: this.lastLineAlpha,
        x,
        y,
        w,
        h,
      });
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCount += 1;
      this.ops.push({
        op: 'strokePath',
        color: this.lastLineColor,
        alpha: this.lastLineAlpha,
      });
      return this;
    }
    public fillPath(): this {
      this.pendingFillStyle = false;
      return this;
    }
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
      graphics: () => new MockGraphics(true),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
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

  return { MockSceneBase, MockGraphics };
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
  BOSS_RING_BACKING_COLOR,
  lerpColorMonotonic,
} from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Luminance / WCAG Helpers
// ---------------------------------------------------------------------------

const TOP_ENGAGE_Y = 74;
const SMOOTH_TIERS = [0, 0.01, 0.05, 0.25, 0.5, 0.75, 1.0] as const;
const ROAD_BOUNDS: BossDeathRoadBounds = {
  left: ROAD_LEFT,
  right: ROAD_RIGHT,
  top: TOP_ENGAGE_Y,
  bottom: DEFENSE_LINE_Y,
};

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  return (
    0.2126 * srgbToLinear((hex >>> 16) & 0xff) +
    0.7152 * srgbToLinear((hex >>> 8) & 0xff) +
    0.0722 * srgbToLinear(hex & 0xff)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function makeFlashA11y(
  fi: number,
  reducedMotion = false,
): AccessibilitySettings & { reducedMotion?: boolean } {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: Number.isFinite(fi) ? fi > 0 : true,
    flashIntensity: fi,
    reducedMotion,
  };
}

function assertMonotonicVisualSeries(params: {
  label: string;
  colors: readonly number[];
  alphas: readonly number[];
  expectedColor0: number;
  expectedColor100: number;
  expectedAlpha0: number;
  expectedAlpha100: number;
  backgrounds: readonly number[];
  maxDeltaL01?: number;
  minWcag?: number;
}): void {
  const {
    label,
    colors,
    alphas,
    expectedColor0,
    expectedColor100,
    expectedAlpha0,
    expectedAlpha100,
    backgrounds,
    maxDeltaL01 = 0.025,
    minWcag = 3.0,
  } = params;

  expect(colors[0], `${label}: exact 0% color`).toBe(expectedColor0);
  expect(colors[colors.length - 1], `${label}: exact 100% color`).toBe(expectedColor100);
  expect(alphas[0], `${label}: exact 0% alpha`).toBeCloseTo(expectedAlpha0, 5);
  expect(alphas[alphas.length - 1], `${label}: exact 100% alpha`).toBeCloseTo(expectedAlpha100, 5);

  for (let i = 1; i < alphas.length; i += 1) {
    expect(alphas[i]!, `${label}: zero alpha drop at tier[${i}]`).toBeGreaterThanOrEqual(
      alphas[i - 1]! - 1e-6,
    );
  }

  for (const bg of backgrounds) {
    const lums: number[] = [];
    for (let i = 0; i < colors.length; i += 1) {
      const c = colors[i]!;
      const a = alphas[i]!;
      const blended = blendOverBg(c, a, bg);
      const cr = wcagContrastRatio(blended, bg);
      expect(cr, `${label} vs 0x${bg.toString(16)} tier[${i}]: WCAG >= ${minWcag}:1`).toBeGreaterThanOrEqual(
        minWcag,
      );
      const l = relativeLuminance(blended);
      if (i > 0) {
        expect(l, `${label} vs 0x${bg.toString(16)} tier[${i}]: monotonic L`).toBeGreaterThanOrEqual(
          lums[i - 1]! - 1e-6,
        );
      }
      lums.push(l);
    }
    expect(
      Math.abs(lums[1]! - lums[0]!),
      `${label} vs 0x${bg.toString(16)}: |ΔL(0%->1%)| <= ${maxDeltaL01}`,
    ).toBeLessThanOrEqual(maxDeltaL01);
  }
}

// ---------------------------------------------------------------------------
// Scene Harness & Factories
// ---------------------------------------------------------------------------

interface BarrageBoltEntry {
  active: boolean;
  bossId: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  elapsedMs: number;
  lifeMs: number;
}

interface BossFlankCueEntry {
  active: boolean;
  bossId: number;
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  targetRadius: number;
  isWarder: boolean;
  cueKind: 0 | 1 | 2 | 3;
  bright: boolean;
  elapsedMs: number;
  lifeMs: number;
}

interface BossInterruptRecoilSlot {
  active: boolean;
  bossId: number;
  x: number;
  fromY: number;
  toY: number;
  radius: number;
  accentHex: number;
  elapsedMs: number;
  durationMs: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  bossPresentation: BossPresentationController;
  bossDeathFx: BossDeathFxController;
  lastBossDeathFeedback: unknown;
  worldGfx: InstanceType<typeof MockGraphics>;
  fxGfx: InstanceType<typeof MockGraphics>;
  hudGfx: InstanceType<typeof MockGraphics>;
  overlayGfx: InstanceType<typeof MockGraphics>;
  overlayTitle: { text: string; color: string; visible: boolean; alpha: number };
  settlementClimaxSubtitleLabel: { text: string; color: string; visible: boolean; alpha: number };
  climaxBannerTitleLabel: { text: string; color: string; visible: boolean; alpha: number };
  climaxBannerSubLabel: { text: string; color: string; visible: boolean; alpha: number };
  visualTimeMs: number;
  barrageBoltPool: BarrageBoltEntry[];
  bossFlankCuePool: BossFlankCueEntry[];
  bossFlankCueBrightCooldownMs: number;
  bossInterruptRecoilTrails: BossInterruptRecoilSlot[];
  bossStaggerClipScratch: { minX: number; maxX: number; minY: number; maxY: number };
  banishedAsherPhantoms: Array<{
    active: boolean;
    x: number;
    y: number;
    radius: number;
    alpha: number;
  }>;
  activeBanishedPhantomCount: number;
  climaxVictoryTriggeredThisRun: boolean;
  climaxVictoryOutro: {
    start: (isClimax: boolean, a11y: AccessibilitySettings) => void;
    update: (dtMs: number, a11y: AccessibilitySettings) => void;
    getSnapshot: () => { act: string; active: boolean; isClimax: boolean; banner: { visible: boolean; alpha: number } };
    isHoldingSettlement: () => boolean;
    reset: () => void;
  };
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  bossCacheLivingBossCount: number;
  bossCacheSimTick: number;
  bossCacheAsherLen: number;
  nonBossFlippedBarCacheValid: boolean;
  nonBossFlippedBarCacheCount: number;
  damageNumberPool: {
    readonly nonBossFlippedBarCount: number;
    readonly nonBossFlippedBarRects: Float64Array;
    setNonBossFlippedBarExclusions: (rects: Float64Array | null, count: number) => void;
  };
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  renderInterp: { snap: (sim: SimState) => void };
  spawnBarrageBoltFx: (sx: number, sy: number, tx: number, ty: number, bossId?: number) => void;
  spawnBossFlankCueFx: (
    sx: number,
    sy: number,
    tx: number,
    ty: number,
    targetRadius: number,
    isWarder: boolean,
    tick: number,
    cueKind?: 0 | 1 | 2 | 3,
    bossId?: number,
  ) => void;
  spawnBossInterruptRecoilTrail: (
    bossId: number,
    x: number,
    fromY: number,
    toY: number,
    radius: number,
    accentHex: number,
    durationMs?: number,
  ) => void;
  drawBarrageBolts: (
    fx: InstanceType<typeof MockGraphics>,
    flashVisible: boolean,
    flashIntensity: number,
  ) => boolean;
  drawBossFlankCues: (
    fx: InstanceType<typeof MockGraphics>,
    flashVisible: boolean,
    flashIntensity: number,
  ) => boolean;
  drawBossGroundLayer: (
    g: InstanceType<typeof MockGraphics>,
    asher: Asher,
    renderX: number,
    renderY: number,
    flashVisible: boolean,
    renderAlpha?: number,
    corridorLaneX?: number,
    partingIntensity?: number,
    escortCandidates?: readonly Asher[],
  ) => void;
  drawAsher: (
    g: InstanceType<typeof MockGraphics>,
    asher: Asher,
    rx?: number,
    ry?: number,
    activeCount?: number,
    lod?: string,
    skipGroundAura?: boolean,
  ) => void;
  drawBossDeathExplosions: (
    fx: InstanceType<typeof MockGraphics>,
    flashVisible: boolean,
  ) => void;
  drawBanishedAsherPhantoms: (
    fx: InstanceType<typeof MockGraphics>,
    flashVisible: boolean,
  ) => void;
  renderEndOverlay: (
    g: InstanceType<typeof MockGraphics>,
    precomputedView?: unknown,
    precomputedSaveFailed?: boolean,
    precomputedPressedTargetId?: 'cta' | 'restart' | null,
  ) => void;
  renderOverlays: () => void;
  computeEffectiveNetHeatPerSec: () => number;
  resolveActiveRuleOverrideCached: () => {
    kind: string;
    coolRateMultiplier?: number;
    heatPerShotMultiplier?: number;
  } | null;
  resetTransientWorldFxPools: (preserveCooldown?: boolean) => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  consumeSimEvents: (events: SimEvent[]) => void;
  syncDamageNumberNonBossFlippedBars: (renderAlpha?: number) => void;
  appendNonBossFlippedBarRect: (...args: unknown[]) => number;
  recordNonBossFlippedBarCache: (...args: unknown[]) => void;
  clearDamageNumberNonBossFlippedBars: () => void;
  renderWorld: (renderAlpha: number) => void;
  events: { emit: (ev: string) => void };
}

const activeScenes: AshtideScene[] = [];

function mountScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.accessibility = makeFlashA11y(1.0);
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.painShackles = [];
  s.sim.vacuumLanes = [];
  s.sim.tideState.pendingSpawns = [];
  s.sim.tideState.bossWarningEmitted = false;
  s.sim.phase = 'combat';
  s.sim.tide = 10;
  s.sim.tick = 200;
  s.sim.tideState.tideTick = 200;
  s.sim.turret.fireCooldown = 9999;
  s.pointerDownLeft = false;
  s.leftClickBuffered = false;
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.visualTimeMs = 1000;
  return { scene, s };
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 60001,
    kind: 'tidebringer-breachfang',
    name: '蚀壁冲潮者',
    archetype: 'warden',
    x: TURRET_X,
    y: 320,
    vx: 0,
    vy: 30,
    speed: 30,
    radius: 42,
    hp: 600,
    maxHp: 600,
    shield: 0,
    maxShield: 0,
    armor: 10,
    hardness: 0.72,
    contactDamage: 34,
    reward: 110,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-breachfang',
    escortAuraRadius: 0,
    ...overrides,
  };
}

function makeVeilcaster(overrides: Partial<Asher> = {}): Asher {
  return makeBoss({
    id: 60010,
    kind: 'tidebringer-veilcaster',
    name: '灰幕铸潮者',
    tidebringerId: 'tidebringer-veilcaster',
    x: TURRET_X,
    y: 260,
    radius: 40,
    hp: 820,
    maxHp: 950,
    shield: 120,
    maxShield: 120,
    formIndex: 1,
    shieldTetherReduction: 0.45,
    shieldTetherMaxLinks: 2,
    activeTetherCount: 2,
    ...overrides,
  });
}

function makeTetheredEscort(id: number, summonerBossId: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'fissure-husk',
    name: '裂隙壳',
    archetype: 'splitter',
    x,
    y,
    vx: 0,
    vy: 28,
    speed: 28,
    radius: 17,
    hp: 100,
    maxHp: 120,
    shield: 0,
    maxShield: 0,
    armor: 2,
    hardness: 0.35,
    contactDamage: 12,
    reward: 14,
    isBoss: false,
    entranceComplete: true,
    formIndex: 0,
    hitFlashMs: 0,
    summonerBossId,
  };
}

function makeTopEdgeNonBoss(id: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'ash-warder',
    name: '灰盾卫',
    archetype: 'armored',
    x,
    y,
    vx: 0,
    vy: 24,
    speed: 24,
    radius: 18,
    hp: 60,
    maxHp: 120,
    shield: 40,
    maxShield: 80,
    armor: 8,
    hardness: 0.5,
    contactDamage: 14,
    reward: 15,
    isBoss: false,
    entranceComplete: true,
    formIndex: 0,
    hitFlashMs: 0,
  };
}

function seedAllBossTransientFxPools(s: SceneInternals, bossId = 60001): void {
  s.spawnBarrageBoltFx(240, 260, 220, 780, bossId);
  s.spawnBarrageBoltFx(300, 260, 320, 780, bossId);
  s.bossFlankCueBrightCooldownMs = 0;
  s.spawnBossFlankCueFx(270, 260, 175, 290, 16, true, s.sim.tick, 0, bossId);
  s.spawnBossInterruptRecoilTrail(bossId, 270, 360, 260, 44, 0xfbbf24, 240);
  expect(s.barrageBoltPool.some((e) => e.active && e.bossId === bossId)).toBe(true);
  expect(s.bossFlankCuePool.some((e) => e.active && e.bossId === bossId)).toBe(true);
  expect(s.bossInterruptRecoilTrails.some((e) => e.active && e.bossId === bossId)).toBe(true);
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneInternals).events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// 1. R60-C2-1 [P1]: Boss Transient FX Pool Leaks
// ---------------------------------------------------------------------------

describe('Commit #89J R60-C2-1 [P1]: Boss Transient FX Pool Leaks', () => {
  it('1.1 resetTransientWorldFxPools clears barrageBoltPool, bossFlankCuePool, and bossInterruptRecoilTrails (respecting preserveCooldown) across upgrade/end/restart', () => {
    const { s } = mountScene();

    // Direct resetTransientWorldFxPools(true): clears all 3 pools while preserving bright cooldown
    seedAllBossTransientFxPools(s, 60101);
    s.bossFlankCueBrightCooldownMs = 220;
    s.resetTransientWorldFxPools(true);
    expect(s.barrageBoltPool.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossFlankCuePool.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossInterruptRecoilTrails.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossFlankCueBrightCooldownMs).toBe(220);

    // Direct resetTransientWorldFxPools(false): clears all 3 pools AND resets bright cooldown to 0
    seedAllBossTransientFxPools(s, 60102);
    s.bossFlankCueBrightCooldownMs = 220;
    s.resetTransientWorldFxPools(false);
    expect(s.barrageBoltPool.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossFlankCuePool.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossInterruptRecoilTrails.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossFlankCueBrightCooldownMs).toBe(0);

    // Downstream lifecycle transitions: enterUpgradePhase, freezeEndPhaseVisuals('defeat'), startNewRun
    seedAllBossTransientFxPools(s, 60103);
    s.enterUpgradePhase();
    expect(s.barrageBoltPool.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossFlankCuePool.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossInterruptRecoilTrails.filter((e) => e.active)).toHaveLength(0);

    seedAllBossTransientFxPools(s, 60104);
    s.freezeEndPhaseVisuals('defeat');
    expect(s.barrageBoltPool.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossFlankCuePool.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossInterruptRecoilTrails.filter((e) => e.active)).toHaveLength(0);

    seedAllBossTransientFxPools(s, 60105);
    s.startNewRun(42);
    expect(s.barrageBoltPool.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossFlankCuePool.filter((e) => e.active)).toHaveLength(0);
    expect(s.bossInterruptRecoilTrails.filter((e) => e.active)).toHaveLength(0);
  });

  it('1.2 case kill clears barrageBoltPool scoped to ev.targetId when ev.isBoss === true, without clearing on non-Boss kill or wiping another Boss bolts', () => {
    const { s } = mountScene();
    const bossA = 60120;
    const bossB = 60121;
    seedAllBossTransientFxPools(s, bossA);
    seedAllBossTransientFxPools(s, bossB);

    // Non-Boss kill must NOT wipe in-flight barrage bolts
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: s.sim.tick,
        targetId: 99999,
        kind: 'fissure-husk',
        x: 220,
        y: 360,
        radius: 17,
        angle: 0,
        overkillDamage: 10,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      },
    ]);
    expect(s.barrageBoltPool.filter((e) => e.active && e.bossId === bossA)).toHaveLength(2);
    expect(s.barrageBoltPool.filter((e) => e.active && e.bossId === bossB)).toHaveLength(2);

    // Boss A kill clears ONLY Boss A's barrage bolts, flank cues & recoil trails while preserving Boss B's
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: s.sim.tick,
        targetId: bossA,
        kind: 'tidebringer-veilcaster',
        x: 270,
        y: 320,
        radius: 40,
        angle: 0,
        overkillDamage: 25,
        isCrit: false,
        isBoss: true,
        isSplit: false,
        reward: 120,
      },
    ]);
    expect(s.barrageBoltPool.filter((e) => e.active && e.bossId === bossA)).toHaveLength(0);
    expect(s.bossFlankCuePool.filter((e) => e.active && e.bossId === bossA)).toHaveLength(0);
    expect(s.bossInterruptRecoilTrails.filter((e) => e.active && e.bossId === bossA)).toHaveLength(0);
    expect(s.barrageBoltPool.filter((e) => e.active && e.bossId === bossB)).toHaveLength(2);
    expect(s.bossFlankCuePool.filter((e) => e.active && e.bossId === bossB)).toHaveLength(1);
    expect(s.bossInterruptRecoilTrails.filter((e) => e.active && e.bossId === bossB)).toHaveLength(1);
  });

  it('1.3 case boss_phase_change clears barrageBoltPool scoped to ev.targetId alongside flank cues and recoil trails', () => {
    const { s } = mountScene();
    const bossA = makeVeilcaster({ id: 60130, formIndex: 2 });
    const bossB = makeVeilcaster({ id: 60131, formIndex: 1, x: 340 });
    s.sim.ashers = [bossA, bossB];
    seedAllBossTransientFxPools(s, bossA.id);
    seedAllBossTransientFxPools(s, bossB.id);

    s.consumeSimEvents([
      {
        type: 'boss_phase_change',
        tick: s.sim.tick,
        targetId: bossA.id,
        kind: bossA.kind,
        name: bossA.name,
        fromForm: 1,
        toForm: 2,
        phaseName: '灰幕齐射',
        shieldGranted: 180,
      },
    ]);

    expect(s.barrageBoltPool.filter((e) => e.active && e.bossId === bossA.id)).toHaveLength(0);
    expect(s.bossFlankCuePool.filter((e) => e.active && e.bossId === bossA.id)).toHaveLength(0);
    expect(s.bossInterruptRecoilTrails.filter((e) => e.active && e.bossId === bossA.id)).toHaveLength(0);
    expect(s.barrageBoltPool.filter((e) => e.active && e.bossId === bossB.id)).toHaveLength(2);
    expect(s.bossFlankCuePool.filter((e) => e.active && e.bossId === bossB.id)).toHaveLength(1);
    expect(s.bossInterruptRecoilTrails.filter((e) => e.active && e.bossId === bossB.id)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 2. @tide-juice R98-P2-1 [P2]: drawBossFlankCues Strict 2-Pass
// ---------------------------------------------------------------------------

describe('Commit #89J R98-P2-1 [P2]: drawBossFlankCues Strict 2-Pass', () => {
  it('2.1 draws ALL dark 0x0d1015 backings across overlapping bright flank cues strictly BEFORE any foreground geometry (0 strokePath, HUD-clipped)', () => {
    const { s } = mountScene();
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;
    s.bossFlankCueBrightCooldownMs = 0;

    // Same-tick dual bright flank cues whose arcs, heads & landing rings overlap near the center
    s.spawnBossFlankCueFx(250, 200, 310, 260, 16, true, s.sim.tick, 0, 60201);
    s.spawnBossFlankCueFx(290, 200, 230, 260, 16, false, s.sim.tick, 1, 60201);
    const active = s.bossFlankCuePool.filter((e) => e.active);
    expect(active).toHaveLength(2);
    expect(active.every((e) => e.bright)).toBe(true);
    // Advance mid-flight so headT < 0.99 (arcs + head disks + landing rings all emit)
    active[0]!.elapsedMs = 90;
    active[1]!.elapsedMs = 90;

    s.fxGfx.clear();
    const drew = s.drawBossFlankCues(s.fxGfx, true, 1.0);
    expect(drew).toBe(true);
    expect(s.fxGfx.strokePathCount).toBe(0);

    const tris = s.fxGfx.ops.filter((o) => o.op === 'tri');
    expect(tris.length).toBeGreaterThan(0);

    let lastDarkIdx = -1;
    let firstFgIdx = -1;
    for (let i = 0; i < tris.length; i += 1) {
      const t = tris[i]!;
      const minY = Math.min(t.y ?? 999, t.y1 ?? 999, t.y2 ?? 999);
      const maxY = Math.max(t.y ?? -999, t.y1 ?? -999, t.y2 ?? -999);
      const minX = Math.min(t.x ?? 999, t.x1 ?? 999, t.x2 ?? 999);
      const maxX = Math.max(t.x ?? -999, t.x1 ?? -999, t.x2 ?? -999);
      expect(minY).toBeGreaterThanOrEqual(131 - 1e-4);
      expect(maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      expect(minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      if (t.color === BOSS_RING_BACKING_COLOR) {
        lastDarkIdx = i;
      } else if (firstFgIdx < 0) {
        firstFgIdx = i;
      }
    }
    expect(lastDarkIdx, 'bright flank cues emit 0x0d1015 dark backings').toBeGreaterThan(0);
    expect(firstFgIdx, 'bright flank cues emit foreground tris').toBeGreaterThan(0);
    expect(
      lastDarkIdx,
      'strict 2-Pass: ALL 0x0d1015 backings across all active cues precede ALL foreground strokes/disks/rings',
    ).toBeLessThan(firstFgIdx);
  });

  it('2.2 skips orphaned head disk dark backing when head sits outside cueClip, and keeps mixed bright+throttled strict 2-Pass', () => {
    const { s } = mountScene();
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true; // cueClip.minY = 131
    s.bossFlankCueBrightCooldownMs = 0;

    // Craft a bright cue whose Bezier head at headT=0.5 sits at y=127.2 (3.8px above minY=131: fg r=3.2 is 100% clipped, r=4.6 would leak a dark sliver!)
    // Use sx=tx=270, sy=ty=127.2, cy=127.2 -> all Bezier points stay at y=127.2, landing ring at y=127.2 with ringR=24 clips into view while head disk is clipped out
    const slot0 = s.bossFlankCuePool[0]!;
    slot0.active = true;
    slot0.bossId = 60202;
    slot0.sx = 270;
    slot0.sy = 127.2;
    slot0.cx = 270;
    slot0.cy = 127.2;
    slot0.tx = 270;
    slot0.ty = 127.2;
    slot0.targetRadius = 16;
    slot0.isWarder = true;
    slot0.cueKind = 0;
    slot0.bright = true;
    slot0.elapsedMs = 60;
    slot0.lifeMs = 360;

    s.fxGfx.clear();
    s.drawBossFlankCues(s.fxGfx, true, 1.0);
    const tris = s.fxGfx.ops.filter((o) => o.op === 'tri');
    const darkTris = tris.filter((t) => t.color === BOSS_RING_BACKING_COLOR);
    const fgTris = tris.filter((t) => t.color !== BOSS_RING_BACKING_COLOR);
    // Landing ring emits matching dark backing & foreground segments; head disk must NOT emit an orphaned 0x0d1015 sliver near x=270,y=131
    const orphanedHeadDarkNearCenter = darkTris.filter((t) => {
      const cx = ((t.x ?? 0) + (t.x1 ?? 0) + (t.x2 ?? 0)) / 3;
      const cy = ((t.y ?? 0) + (t.y1 ?? 0) + (t.y2 ?? 0)) / 3;
      return Math.abs(cx - 270) < 6 && cy < 134;
    });
    expect(orphanedHeadDarkNearCenter).toHaveLength(0);
    expect(fgTris.length).toBeGreaterThan(0);
    expect(s.fxGfx.orphanFillStyleCount, 'flank cue head clipped above minY: 0 orphan fillStyle').toBe(0);
    expect(s.fxGfx.pendingFillStyle, 'flank cue head clipped above minY: no trailing pending fillStyle').toBe(false);

    // Exact 6-gon flat-edge clip (hy=128.0 -> |dy|=3.0 >= 3.2*sin(60°)=2.771, AABB r=3.2 passes but fg 6-gon misses!)
    slot0.sx = 270;
    slot0.sy = 128.0;
    slot0.cx = 270;
    slot0.cy = 128.0;
    slot0.tx = 270;
    slot0.ty = 128.0;
    s.fxGfx.clear();
    s.drawBossFlankCues(s.fxGfx, true, 1.0);
    const flatDarkNearHead = s.fxGfx.ops.filter((o) => {
      if (o.op !== 'tri' || o.color !== BOSS_RING_BACKING_COLOR) return false;
      const cx = ((o.x ?? 0) + (o.x1 ?? 0) + (o.x2 ?? 0)) / 3;
      const cy = ((o.y ?? 0) + (o.y1 ?? 0) + (o.y2 ?? 0)) / 3;
      return Math.abs(cx - 270) < 6 && cy < 134;
    });
    expect(flatDarkNearHead, 'exact 6-gon flat-edge guard emits 0 orphaned dark head slivers').toHaveLength(0);
    expect(s.fxGfx.orphanFillStyleCount, 'flat-edge clipped 6-gon: 0 orphan fillStyle').toBe(0);
    expect(s.fxGfx.pendingFillStyle, 'flat-edge clipped 6-gon: no trailing pending fillStyle').toBe(false);

    // Exact 6-gon corner clip (hx=ROAD_LEFT-2.6, hy=131-2.6 -> |dx|+|dy|/sqrt(3)=4.10 >= 3.2, AABB passes but fg 6-gon misses!)
    slot0.sx = ROAD_LEFT - 2.6;
    slot0.sy = 131 - 2.6;
    slot0.cx = ROAD_LEFT - 2.6;
    slot0.cy = 131 - 2.6;
    slot0.tx = ROAD_LEFT - 2.6;
    slot0.ty = 131 - 2.6;
    s.fxGfx.clear();
    s.drawBossFlankCues(s.fxGfx, true, 1.0);
    const cornerDarkNearHead = s.fxGfx.ops.filter((o) => {
      if (o.op !== 'tri' || o.color !== BOSS_RING_BACKING_COLOR) return false;
      const cx = ((o.x ?? 0) + (o.x1 ?? 0) + (o.x2 ?? 0)) / 3;
      const cy = ((o.y ?? 0) + (o.y1 ?? 0) + (o.y2 ?? 0)) / 3;
      return cx < ROAD_LEFT + 4 && cy < 135;
    });
    expect(cornerDarkNearHead, 'exact 6-gon corner guard emits 0 orphaned dark head slivers').toHaveLength(0);
    expect(s.fxGfx.orphanFillStyleCount, 'corner-clipped 6-gon: 0 orphan fillStyle').toBe(0);
    expect(s.fxGfx.pendingFillStyle, 'corner-clipped 6-gon: no trailing pending fillStyle').toBe(false);

    // Mixed bright + throttled cue: all bright dark backings precede both bright and throttled foregrounds
    const slot1 = s.bossFlankCuePool[1]!;
    slot1.active = true;
    slot1.bossId = 60202;
    slot1.sx = 270;
    slot1.sy = 260;
    slot1.cx = 220;
    slot1.cy = 240;
    slot1.tx = 200;
    slot1.ty = 300;
    slot1.targetRadius = 16;
    slot1.isWarder = false;
    slot1.cueKind = 1;
    slot1.bright = false;
    slot1.elapsedMs = 60;
    slot1.lifeMs = 360;

    slot0.sy = 260;
    slot0.cy = 240;
    slot0.ty = 300;
    slot0.tx = 320;

    s.fxGfx.clear();
    s.drawBossFlankCues(s.fxGfx, true, 1.0);
    const mixedTris = s.fxGfx.ops.filter((o) => o.op === 'tri');
    const lastMixedDark = mixedTris.reduce(
      (acc, t, idx) => (t.color === BOSS_RING_BACKING_COLOR ? idx : acc),
      -1,
    );
    const firstMixedFg = mixedTris.findIndex((t) => t.color !== BOSS_RING_BACKING_COLOR);
    expect(lastMixedDark).toBeGreaterThan(0);
    expect(firstMixedFg).toBeGreaterThan(lastMixedDark);
  });
});

// ---------------------------------------------------------------------------
// 3. R60-C3-2 [P2]: Non-Overlapping Boss 2-Pass & 0%->1% Smoothness
// ---------------------------------------------------------------------------

describe('Commit #89J R60-C3-2 [P2]: Boss 2-Pass & 0%->1% Smoothness', () => {
  it('3.1 drawBarrageBolts clips to getBossHudClipBounds (131/110/74..DEFENSE_LINE_Y) and uses strict 2-Pass across multi-bolt volleys', () => {
    const { s } = mountScene();

    // Multi-bolt volley starting inside the top Boss HUD zone (y=86) and traveling downward
    s.spawnBarrageBoltFx(240, 86, 260, 260);
    s.spawnBarrageBoltFx(300, 86, 280, 260);
    s.barrageBoltPool[0]!.elapsedMs = 60;
    s.barrageBoltPool[1]!.elapsedMs = 60;

    // A. Live Law Badge visible -> strict clip minY = 131 & strict 2-Pass order
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;
    s.fxGfx.clear();
    expect(s.drawBarrageBolts(s.fxGfx, true, 1.0)).toBe(true);
    expect(s.fxGfx.strokePathCount).toBe(0);
    const lawTris = s.fxGfx.ops.filter((o) => o.op === 'tri');
    expect(lawTris.length).toBeGreaterThan(0);

    let lastDarkIdx = -1;
    let firstBrightIdx = -1;
    for (let i = 0; i < lawTris.length; i += 1) {
      const t = lawTris[i]!;
      const minY = Math.min(t.y ?? 999, t.y1 ?? 999, t.y2 ?? 999);
      const maxY = Math.max(t.y ?? -999, t.y1 ?? -999, t.y2 ?? -999);
      expect(minY, 'barrage bolt clipped below Live Law Badge (y>=131)').toBeGreaterThanOrEqual(
        131 - 1e-4,
      );
      expect(maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
      if (t.color === BOSS_RING_BACKING_COLOR) {
        lastDarkIdx = i;
      } else if (firstBrightIdx < 0) {
        firstBrightIdx = i;
      }
    }
    expect(lastDarkIdx).toBeGreaterThan(0);
    expect(firstBrightIdx).toBeGreaterThan(lastDarkIdx);

    // B. Boss HP Bar visible (no Law Badge) -> strict clip minY = 110
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = false;
    s.fxGfx.clear();
    s.drawBarrageBolts(s.fxGfx, true, 1.0);
    const barTris = s.fxGfx.ops.filter((o) => o.op === 'tri');
    expect(barTris.length).toBeGreaterThan(0);
    for (const t of barTris) {
      const minY = Math.min(t.y ?? 999, t.y1 ?? 999, t.y2 ?? 999);
      expect(minY, 'barrage bolt clipped below Top Boss HP Bar (y>=110)').toBeGreaterThanOrEqual(
        110 - 1e-4,
      );
    }

    // C. Neither Boss HUD element active -> clips to TOP_ENGAGE_Y (74)
    s.bossBarBoundsApplied = false;
    s.bossLawBadgeVisible = false;
    s.fxGfx.clear();
    s.drawBarrageBolts(s.fxGfx, true, 1.0);
    const topTris = s.fxGfx.ops.filter((o) => o.op === 'tri');
    expect(topTris.some((t) => Math.min(t.y ?? 999, t.y1 ?? 999, t.y2 ?? 999) < 110)).toBe(true);
    for (const t of topTris) {
      const minY = Math.min(t.y ?? 999, t.y1 ?? 999, t.y2 ?? 999);
      expect(minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
    }
    expect(s.fxGfx.orphanFillStyleCount, 'barrage bolts: 0 orphan fillStyle').toBe(0);
    expect(s.fxGfx.pendingFillStyle, 'barrage bolts: no trailing pending fillStyle').toBe(false);

    // D. Exact 8-gon corner clip (hx=ROAD_LEFT-3.6, hy=131-3.6 -> AABB r=4.2 passes, but exact 8-gon misses!)
    for (const entry of s.barrageBoltPool) entry.active = false;
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true; // boltClip.minY = 131, minX = ROAD_LEFT
    const cornerX = ROAD_LEFT - 3.6;
    const cornerY = 131 - 3.6;
    s.spawnBarrageBoltFx(cornerX, cornerY, cornerX, cornerY, 60309);
    s.barrageBoltPool[0]!.elapsedMs = 60;
    s.fxGfx.clear();
    s.drawBarrageBolts(s.fxGfx, true, 1.0);
    expect(
      s.fxGfx.ops.filter((o) => o.op === 'tri'),
      'exact 8-gon corner guard emits 0 orphaned dark backing slivers when fg head disk misses boltClip',
    ).toHaveLength(0);
    expect(s.fxGfx.orphanFillStyleCount, 'corner-clipped barrage bolt: 0 orphan fillStyle').toBe(0);
    expect(s.fxGfx.pendingFillStyle, 'corner-clipped barrage bolt: no trailing pending fillStyle').toBe(false);
  });

  it('3.2 Veilcaster shield tether beams use strict 2-Pass across all links (all dark rails/diamonds/rings before any cyan fg)', () => {
    const { s } = mountScene();
    const veil = makeVeilcaster({ id: 60301, x: 270, y: 240, shieldTetherMaxLinks: 3, activeTetherCount: 3 });
    const esc1 = makeTetheredEscort(60302, veil.id, 180, 340);
    const esc2 = makeTetheredEscort(60303, veil.id, 360, 340);
    const esc3 = makeTetheredEscort(60304, veil.id, 270, 380);
    s.sim.ashers = [veil, esc1, esc2, esc3];
    s.renderInterp.snap(s.sim);
    s.accessibility = makeFlashA11y(1.0);

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, veil, veil.x, veil.y, true, 1, 0, 0, [esc1, esc2, esc3]);
    expect(s.worldGfx.strokePathCount).toBe(0);

    const tris = s.worldGfx.ops.filter((o) => o.op === 'tri');
    const isTetherDark = (c: number) => c === 0x0b1622 || c === 0x0b1220 || c === BOSS_RING_BACKING_COLOR;
    const isTetherBright = (c: number) => c === 0x7dd3fc || c === 0xe0f2fe;

    let lastDarkIdx = -1;
    let firstBrightIdx = -1;
    let darkRailCount = 0;
    let darkDiamondCount = 0;
    let darkRingCount = 0;
    for (let i = 0; i < tris.length; i += 1) {
      const t = tris[i]!;
      if (isTetherDark(t.color)) {
        lastDarkIdx = i;
        if (t.color === 0x0b1622) darkRailCount += 1;
        if (t.color === 0x0b1220) darkDiamondCount += 1;
        if (t.color === BOSS_RING_BACKING_COLOR) darkRingCount += 1;
      } else if (isTetherBright(t.color) && firstBrightIdx < 0) {
        firstBrightIdx = i;
      }
    }
    expect(darkRailCount, '3 tether links * 2 tris = 6 dark backing rail tris').toBe(6);
    expect(darkDiamondCount, '3 tether links * 2 tris = 6 midpoint diamond dark tris').toBe(6);
    expect(darkRingCount, '3 tether links * 16 tris = 48 wing emitter dark ring tris').toBe(48);
    expect(firstBrightIdx).toBeGreaterThan(0);
    expect(
      lastDarkIdx,
      'strict 2-Pass: ALL 3 links dark rails/diamonds/emitter rings precede ALL bright cyan rails/nodes/diamonds/rings',
    ).toBeLessThan(firstBrightIdx);
    expect(s.worldGfx.orphanFillStyleCount, 'unclipped Veilcaster tethers: 0 orphan fillStyle').toBe(0);
    expect(s.worldGfx.pendingFillStyle, 'unclipped Veilcaster tethers: no trailing pending fillStyle').toBe(false);

    // Top-HUD-edge clipped Veilcaster tethers (groundClip.minY = 130):
    // veil.y=100, r=40 -> startY=103.2; escA.y=140 -> midY=121.6 (far above minY=130, 2 of 3 nodes clipped);
    // escB.y=145.6 -> midY=124.4 (|dy|=5.6: fg ±4.6 diamond 100% clipped, dark ±6.8 backing WOULD leak without L1<4.6 guard!)
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;
    const topVeil = makeVeilcaster({
      id: 60305,
      x: 270,
      y: 100,
      vy: 0,
      radius: 40,
      shieldTetherMaxLinks: 2,
      activeTetherCount: 2,
    });
    const topEscA = makeTetheredEscort(60306, topVeil.id, 180, 140);
    const topEscB = makeTetheredEscort(60307, topVeil.id, 360, 145.6);
    s.sim.ashers = [topVeil, topEscA, topEscB];
    s.renderInterp.snap(s.sim);

    s.worldGfx.clear();
    s.drawBossGroundLayer(s.worldGfx, topVeil, topVeil.x, topVeil.y, true, 1, 0, 0, [topEscA, topEscB]);
    expect(s.worldGfx.strokePathCount).toBe(0);
    expect(
      s.worldGfx.orphanFillStyleCount,
      'clipped Veilcaster tethers (midpoint diamonds + nodes outside groundClip): 0 orphan fillStyle',
    ).toBe(0);
    expect(
      s.worldGfx.pendingFillStyle,
      'clipped Veilcaster tethers: no trailing pending fillStyle',
    ).toBe(false);
    const clippedTris = s.worldGfx.ops.filter((o) => o.op === 'tri');
    expect(
      clippedTris.filter((t) => t.color === 0x0b1220),
      'L1<4.6 midpoint diamond guard emits 0 orphaned 0x0b1220 dark tips when fg ±4.6 diamond is clipped above minY=130',
    ).toHaveLength(0);
    for (const t of clippedTris) {
      const minY = Math.min(t.y ?? 999, t.y1 ?? 999, t.y2 ?? 999);
      expect(minY, 'all clipped Veilcaster tether tris stay >= groundClip.minY (130)').toBeGreaterThanOrEqual(
        130 - 1e-4,
      );
    }
  });

  it('3.3 smooths phase-transition barrier ring & march-in inner barrier ring monotonically via lerpColorMonotonic (+ reducedMotion clamp)', () => {
    const { s } = mountScene();
    const backedWhite = blendOverBg(BOSS_RING_BACKING_COLOR, 0.85, 0xfffdf7);
    const backedAsphalt = blendOverBg(BOSS_RING_BACKING_COLOR, 0.85, 0x25282f);

    // A. Phase-transition barrier ring (r+9, w=3, alpha=0.85, 0xd99226 -> 0xfbbf24)
    const phaseColors: number[] = [];
    const phaseAlphas: number[] = [];
    for (const fi of SMOOTH_TIERS) {
      s.accessibility = makeFlashA11y(fi, false);
      const baseBoss = makeBoss({ id: 60311, x: 270, y: 280, phaseTransitionTicks: 0 });
      const morphBoss = makeBoss({ id: 60311, x: 270, y: 280, phaseTransitionTicks: 20 });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, baseBoss, 270, 280, 1, 'elite', true);
      const baseLen = s.worldGfx.ops.length;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, morphBoss, 270, 280, 1, 'elite', true);
      const added = s.worldGfx.ops.slice(baseLen);
      const expected = lerpColorMonotonic(0xd99226, 0xfbbf24, fi);
      const ringTri = added.find(
        (o) => o.op === 'tri' && o.color === expected && Math.abs(o.alpha - 0.85) < 1e-4,
      );
      expect(ringTri, `phase-transition ring at fi=${fi}`).toBeDefined();
      phaseColors.push(ringTri!.color);
      phaseAlphas.push(ringTri!.alpha);
    }
    assertMonotonicVisualSeries({
      label: 'Phase-transition barrier ring',
      colors: phaseColors,
      alphas: phaseAlphas,
      expectedColor0: 0xd99226,
      expectedColor100: 0xfbbf24,
      expectedAlpha0: 0.85,
      expectedAlpha100: 0.85,
      backgrounds: [backedAsphalt, backedWhite],
    });

    // reducedMotion = true clamps phase-transition barrier ring to steady 0xd99226 even at fi=1.0
    s.accessibility = makeFlashA11y(1.0, true);
    const morphRm = makeBoss({ id: 60311, x: 270, y: 280, phaseTransitionTicks: 20 });
    const baseRm = makeBoss({ id: 60311, x: 270, y: 280, phaseTransitionTicks: 0 });
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, baseRm, 270, 280, 1, 'elite', true);
    const rmBaseLen = s.worldGfx.ops.length;
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, morphRm, 270, 280, 1, 'elite', true);
    const rmMorphAdded = s.worldGfx.ops.slice(rmBaseLen);
    expect(
      rmMorphAdded.some((o) => o.op === 'tri' && o.color === 0xd99226 && Math.abs(o.alpha - 0.85) < 1e-4),
      'reducedMotion clamps phase-transition barrier ring to 0xd99226',
    ).toBe(true);

    // B. March-in inner barrier ring (r+8, w=2.6, alpha=0.78, 0x5ea9cf -> 0x7dd3fc; y=132 < engageY so isBossEntering === true)
    const marchColors: number[] = [];
    const marchAlphas: number[] = [];
    for (const fi of SMOOTH_TIERS) {
      s.accessibility = makeFlashA11y(fi, false);
      const baseBoss = makeBoss({ id: 60312, x: 270, y: 132, entranceComplete: true });
      const enterBoss = makeBoss({ id: 60312, x: 270, y: 132, entranceComplete: false });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, baseBoss, 270, 132, 1, 'elite', true);
      const baseLen = s.worldGfx.ops.length;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, enterBoss, 270, 132, 1, 'elite', true);
      const added = s.worldGfx.ops.slice(baseLen);
      const expected = lerpColorMonotonic(0x5ea9cf, 0x7dd3fc, fi);
      const innerTri = added.find(
        (o) => o.op === 'tri' && o.color === expected && Math.abs(o.alpha - 0.78) < 1e-4,
      );
      expect(innerTri, `march-in inner barrier ring at fi=${fi}`).toBeDefined();
      marchColors.push(innerTri!.color);
      marchAlphas.push(innerTri!.alpha);
    }
    assertMonotonicVisualSeries({
      label: 'March-in inner barrier ring',
      colors: marchColors,
      alphas: marchAlphas,
      expectedColor0: 0x5ea9cf,
      expectedColor100: 0x7dd3fc,
      expectedAlpha0: 0.78,
      expectedAlpha100: 0.78,
      backgrounds: [backedAsphalt, backedWhite],
    });

    // reducedMotion = true clamps march-in inner ring to steady 0x5ea9cf even at fi=1.0
    s.accessibility = makeFlashA11y(1.0, true);
    const enterRm = makeBoss({ id: 60312, x: 270, y: 132, entranceComplete: false });
    const baseEnterRm = makeBoss({ id: 60312, x: 270, y: 132, entranceComplete: true });
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, baseEnterRm, 270, 132, 1, 'elite', true);
    const rmEnterBaseLen = s.worldGfx.ops.length;
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, enterRm, 270, 132, 1, 'elite', true);
    const rmEnterAdded = s.worldGfx.ops.slice(rmEnterBaseLen);
    expect(
      rmEnterAdded.some((o) => o.op === 'tri' && o.color === 0x5ea9cf && Math.abs(o.alpha - 0.78) < 1e-4),
      'reducedMotion clamps march-in inner barrier ring to 0x5ea9cf',
    ).toBe(true);
  });

  it('3.4 smooths interrupt stagger cyan/gold/skid colors via lerpColorMonotonic and continuous ringAlpha=0.78+0.18*fi, skidAlpha=0.74+0.18*fi', () => {
    const { s } = mountScene();
    const backedWhite = blendOverBg(BOSS_RING_BACKING_COLOR, 0.85, 0xfffdf7);
    const backedAsphalt = blendOverBg(BOSS_RING_BACKING_COLOR, 0.85, 0x25282f);

    const cyanColors: number[] = [];
    const cyanAlphas: number[] = [];
    const goldColors: number[] = [];
    const goldAlphas: number[] = [];
    const skidColors: number[] = [];
    const skidAlphas: number[] = [];

    for (const fi of SMOOTH_TIERS) {
      s.accessibility = makeFlashA11y(fi, false);
      const baseBoss = makeBoss({ id: 60321, x: 270, y: 320, chargeInterruptStaggerTicks: 0 });
      const stagBoss = makeBoss({ id: 60321, x: 270, y: 320, chargeInterruptStaggerTicks: 24 });
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, baseBoss, 270, 320, 1, 'elite', true);
      const baseLen = s.worldGfx.ops.length;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, stagBoss, 270, 320, 1, 'elite', true);
      const added = s.worldGfx.ops.slice(baseLen);

      const expCyan = lerpColorMonotonic(0x5ea3cc, 0x7dd3fc, fi);
      const expGold = lerpColorMonotonic(0xd99226, 0xfbbf24, fi);
      const expSkid = lerpColorMonotonic(0x94a3b8, 0xcbd5e1, fi);
      const expRingAlpha = 0.78 + 0.18 * fi;
      const expSkidAlpha = 0.74 + 0.18 * fi;

      const cyanOp = added.find((o) => o.op === 'tri' && o.color === expCyan);
      const goldOp = added.find((o) => o.op === 'tri' && o.color === expGold);
      const skidOp = added.find((o) => o.op === 'tri' && o.color === expSkid);

      expect(cyanOp, `staggerCyan at fi=${fi}`).toBeDefined();
      expect(goldOp, `staggerGold at fi=${fi}`).toBeDefined();
      expect(skidOp, `skidColor at fi=${fi}`).toBeDefined();
      expect(cyanOp!.alpha, `ringAlpha continuous at fi=${fi}`).toBeCloseTo(expRingAlpha, 5);
      expect(goldOp!.alpha, `gold ringAlpha continuous at fi=${fi}`).toBeCloseTo(expRingAlpha, 5);
      expect(skidOp!.alpha, `skidAlpha continuous at fi=${fi}`).toBeCloseTo(expSkidAlpha, 5);

      cyanColors.push(cyanOp!.color);
      cyanAlphas.push(cyanOp!.alpha);
      goldColors.push(goldOp!.color);
      goldAlphas.push(goldOp!.alpha);
      skidColors.push(skidOp!.color);
      skidAlphas.push(skidOp!.alpha);
    }

    assertMonotonicVisualSeries({
      label: 'Interrupt stagger cyan halo',
      colors: cyanColors,
      alphas: cyanAlphas,
      expectedColor0: 0x5ea3cc,
      expectedColor100: 0x7dd3fc,
      expectedAlpha0: 0.78,
      expectedAlpha100: 0.96,
      backgrounds: [backedAsphalt, backedWhite],
    });
    assertMonotonicVisualSeries({
      label: 'Interrupt stagger gold arc/ticks',
      colors: goldColors,
      alphas: goldAlphas,
      expectedColor0: 0xd99226,
      expectedColor100: 0xfbbf24,
      expectedAlpha0: 0.78,
      expectedAlpha100: 0.96,
      backgrounds: [backedAsphalt, backedWhite],
    });
    assertMonotonicVisualSeries({
      label: 'Interrupt stagger recoil skid',
      colors: skidColors,
      alphas: skidAlphas,
      expectedColor0: 0x94a3b8,
      expectedColor100: 0xcbd5e1,
      expectedAlpha0: 0.74,
      expectedAlpha100: 0.92,
      backgrounds: [backedAsphalt, backedWhite],
    });
  });

  it('3.5 drawBossDeathExplosions shrapnel spark rays fix BOTH 0%->1% color cliff (lerpColorMonotonic) AND 0.72->0.5834 alpha inversion', () => {
    const rayColors: number[] = [];
    const rayAlphas: number[] = [];
    let blastAlphaRef = 1;

    for (const fi of SMOOTH_TIERS) {
      const { s } = mountScene();
      const a11y = makeFlashA11y(fi, false);
      s.accessibility = a11y;
      s.bossDeathFx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 202660, a11y);
      s.lastBossDeathFeedback = s.bossDeathFx.update(0, a11y);
      const blast0 = s.bossDeathFx.getActiveExplosionsView()[0]!;
      expect(blast0).toBeDefined();
      blastAlphaRef = blast0.alpha;

      s.fxGfx.clear();
      s.drawBossDeathExplosions(s.fxGfx, fi > 0);
      expect(s.fxGfx.strokePathCount).toBe(0);

      const expColor = lerpColorMonotonic(0xd4a56a, 0xfde047, fi);
      const expAlpha = blast0.alpha * (0.72 + 0.2 * fi);
      const rayOp = s.fxGfx.ops.find(
        (o) => o.op === 'tri' && o.color === expColor && Math.abs(o.alpha - expAlpha) < 1e-4,
      );
      expect(rayOp, `shrapnel spark ray at fi=${fi} (expected 0x${expColor.toString(16)} @ ${expAlpha.toFixed(4)})`).toBeDefined();
      rayColors.push(rayOp!.color);
      rayAlphas.push(rayOp!.alpha);
    }

    assertMonotonicVisualSeries({
      label: 'Boss death shrapnel spark rays',
      colors: rayColors,
      alphas: rayAlphas,
      expectedColor0: 0xd4a56a,
      expectedColor100: 0xfde047,
      expectedAlpha0: blastAlphaRef * 0.72,
      expectedAlpha100: blastAlphaRef * 0.92,
      backgrounds: [0x25282f, 0x333845],
      minWcag: 3.4,
    });
  });
});

// ---------------------------------------------------------------------------
// 4. R60-C4-1 [P2]: Eliminate Redundant 60Hz Double-Scan in renderWorld
// ---------------------------------------------------------------------------

describe('Commit #89J R60-C4-1 [P2]: Reuse valid nonBossFlippedBarCache in renderWorld without clearing exclusions', () => {
  it('4.1 skips appendNonBossFlippedBarRect, duplicate setNonBossFlippedBarExclusions & recordNonBossFlippedBarCache on same-frame cache hit WITHOUT clearing exclusions', () => {
    const { s } = mountScene();
    const topAsher1 = makeTopEdgeNonBoss(60401, 210, 96);
    const topAsher2 = makeTopEdgeNonBoss(60402, 330, 102);
    s.sim.ashers = [topAsher1, topAsher2];
    s.renderInterp.snap(s.sim);

    // Step 1: update() calls syncDamageNumberNonBossFlippedBars(renderAlpha) before renderWorld
    const renderAlpha = 0.5;
    s.syncDamageNumberNonBossFlippedBars(renderAlpha);
    expect(s.nonBossFlippedBarCacheValid).toBe(true);
    expect(s.damageNumberPool.nonBossFlippedBarCount).toBe(2);
    const expectedRects = Array.from(s.damageNumberPool.nonBossFlippedBarRects.slice(0, 8));

    // Step 2: renderWorld(renderAlpha) on the EXACT same frame key must reuse cache with 0 redundant work
    const appendSpy = vi.spyOn(s, 'appendNonBossFlippedBarRect');
    const setExclSpy = vi.spyOn(s.damageNumberPool, 'setNonBossFlippedBarExclusions');
    const recordSpy = vi.spyOn(s, 'recordNonBossFlippedBarCache');
    const clearSpy = vi.spyOn(s, 'clearDamageNumberNonBossFlippedBars');

    s.renderWorld(renderAlpha);

    expect(appendSpy, 'same-frame renderWorld skips redundant appendNonBossFlippedBarRect').toHaveBeenCalledTimes(0);
    expect(setExclSpy, 'same-frame renderWorld skips duplicate setNonBossFlippedBarExclusions').toHaveBeenCalledTimes(0);
    expect(recordSpy, 'same-frame renderWorld skips redundant recordNonBossFlippedBarCache').toHaveBeenCalledTimes(0);
    expect(clearSpy, 'same-frame renderWorld MUST NOT clear existing exclusions').toHaveBeenCalledTimes(0);

    // Exclusions remain 100% intact
    expect(s.damageNumberPool.nonBossFlippedBarCount).toBe(2);
    expect(Array.from(s.damageNumberPool.nonBossFlippedBarRects.slice(0, 8))).toEqual(expectedRects);
  });

  it('4.2 invalidates and re-collects when any cache key field changes, and still clears on non-combat phases', () => {
    const { s } = mountScene();
    const topAsher = makeTopEdgeNonBoss(60411, 240, 98);
    s.sim.ashers = [topAsher];
    s.renderInterp.snap(s.sim);

    s.syncDamageNumberNonBossFlippedBars(1);
    expect(s.damageNumberPool.nonBossFlippedBarCount).toBe(1);

    // Changing sim.tick invalidates cache -> renderWorld re-collects & records
    s.sim.tick += 1;
    const appendSpy = vi.spyOn(s, 'appendNonBossFlippedBarRect');
    const setExclSpy = vi.spyOn(s.damageNumberPool, 'setNonBossFlippedBarExclusions');
    const recordSpy = vi.spyOn(s, 'recordNonBossFlippedBarCache');

    s.renderWorld(1);
    expect(appendSpy).toHaveBeenCalledTimes(1);
    expect(setExclSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(s.damageNumberPool.nonBossFlippedBarCount).toBe(1);

    // Changing overlayMinY (bossBarBoundsApplied false -> true) invalidates cache
    appendSpy.mockClear();
    setExclSpy.mockClear();
    recordSpy.mockClear();
    s.bossBarBoundsApplied = true;
    s.renderWorld(1);
    expect(appendSpy).toHaveBeenCalledTimes(1);
    expect(setExclSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy).toHaveBeenCalledTimes(1);

    // Replacing sim.ashers reference with same length & same tick invalidates cache
    appendSpy.mockClear();
    setExclSpy.mockClear();
    recordSpy.mockClear();
    const farAsher = makeTopEdgeNonBoss(60412, 240, 500);
    s.sim.ashers = [farAsher];
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(setExclSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(s.damageNumberPool.nonBossFlippedBarCount).toBe(0);

    // Non-combat phase ('upgrade') still clears exclusions
    s.sim.ashers = [topAsher];
    s.renderInterp.snap(s.sim);
    s.syncDamageNumberNonBossFlippedBars(1);
    expect(s.damageNumberPool.nonBossFlippedBarCount).toBe(1);
    s.sim.phase = 'upgrade';
    s.renderWorld(1);
    expect(s.damageNumberPool.nonBossFlippedBarCount).toBe(0);
    expect(s.nonBossFlippedBarCacheValid).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 5. R61-C3-1 [P1]: Strict 2-Pass Stagger Halo & drawBossFlankCues 4-Field Reset
// ---------------------------------------------------------------------------

function cssHexToInt(css: string): number {
  const clean = css.trim().replace(/^#/, '');
  expect(clean, `valid 6-digit CSS hex: "${css}"`).toMatch(/^[0-9a-fA-F]{6}$/);
  return Number.parseInt(clean, 16);
}

function makeCountingAsherProxy(ashers: Asher[]): {
  proxy: Asher[];
  getReads: () => number;
  resetReads: () => void;
} {
  let reads = 0;
  const proxy = new Proxy(ashers, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) {
        reads += 1;
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  return {
    proxy,
    getReads: () => reads,
    resetReads: () => {
      reads = 0;
    },
  };
}

describe('Commit #89J-R61 R61-C3-1 [P1]: 2-Pass Stagger Halo & drawBossFlankCues Full 4-Field cueClip Reset', () => {
  it('5.1 renders staggered Boss halo in strict 2-Pass (zero 0x0d1015/0x0b0e14 dark backing after first bright fg, 0 strokePath, 0 orphan fillStyle even when clipped)', () => {
    const { s } = mountScene();
    s.accessibility = makeFlashA11y(1.0);
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true; // staggerClip.minY = 131

    for (const cfg of [
      { label: 'mid-road Breachfang (unclipped)', boss: makeBoss({ id: 61101, x: 270, y: 320, vy: 0, chargeInterruptStaggerTicks: 24 }), cy: 320 },
      { label: 'top-HUD-edge Veilcaster (clipped at minY=131)', boss: makeVeilcaster({ id: 61102, x: 270, y: 148, vy: 0, chargeInterruptStaggerTicks: 18 }), cy: 148 },
    ]) {
      const baseBoss: Asher = { ...cfg.boss, chargeInterruptStaggerTicks: 0 };
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, baseBoss, 270, cfg.cy, 1, 'elite', true);
      const baseOps = [...s.worldGfx.ops];
      const baseOrphans = s.worldGfx.orphanFillStyleCount;

      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, cfg.boss, 270, cfg.cy, 1, 'elite', true);
      expect(s.worldGfx.strokePathCount, `${cfg.label}: 0 strokePath`).toBe(0);
      const addedOrphans =
        s.worldGfx.orphanFillStyleCount + (s.worldGfx.pendingFillStyle ? 1 : 0) - baseOrphans;
      expect(addedOrphans, `${cfg.label}: 0 orphan fillStyle in stagger block`).toBe(0);

      const fullOps = s.worldGfx.ops;
      let prefixLen = 0;
      while (
        prefixLen < baseOps.length &&
        prefixLen < fullOps.length &&
        baseOps[prefixLen]!.op === fullOps[prefixLen]!.op &&
        baseOps[prefixLen]!.color === fullOps[prefixLen]!.color &&
        Math.abs(baseOps[prefixLen]!.alpha - fullOps[prefixLen]!.alpha) < 1e-6
      ) {
        prefixLen += 1;
      }
      let suffixLen = 0;
      while (
        suffixLen < baseOps.length - prefixLen &&
        suffixLen < fullOps.length - prefixLen &&
        baseOps[baseOps.length - 1 - suffixLen]!.op === fullOps[fullOps.length - 1 - suffixLen]!.op &&
        baseOps[baseOps.length - 1 - suffixLen]!.color === fullOps[fullOps.length - 1 - suffixLen]!.color &&
        Math.abs(baseOps[baseOps.length - 1 - suffixLen]!.alpha - fullOps[fullOps.length - 1 - suffixLen]!.alpha) < 1e-6
      ) {
        suffixLen += 1;
      }
      const stagOps = fullOps
        .slice(prefixLen, fullOps.length - suffixLen)
        .filter((o) => o.op === 'tri');
      expect(stagOps.length, `${cfg.label}: stagger halo emitted triangles`).toBeGreaterThan(20);

      const staggerCyan = 0x7dd3fc;
      const staggerGold = 0xfbbf24;
      const skidColor = 0xcbd5e1;
      const isBrightFg = (c: number) => c === staggerCyan || c === staggerGold || c === skidColor;
      const isDarkBack = (c: number) => c === BOSS_RING_BACKING_COLOR || c === 0x0b0e14;

      const firstBrightIdx = stagOps.findIndex((o) => isBrightFg(o.color));
      let lastDarkBackingIdx = -1;
      let lastAnyDarkIdx = -1;
      for (let i = 0; i < stagOps.length; i += 1) {
        const c = stagOps[i]!.color;
        if (c === BOSS_RING_BACKING_COLOR) {
          lastDarkBackingIdx = i;
        }
        if (isDarkBack(c)) {
          lastAnyDarkIdx = i;
        }
      }

      expect(firstBrightIdx, `${cfg.label}: bright fg emitted`).toBeGreaterThan(0);
      expect(lastDarkBackingIdx, `${cfg.label}: 0x0d1015 dark backings emitted`).toBeGreaterThan(0);
      expect(
        lastDarkBackingIdx,
        `${cfg.label}: strict 2-Pass — NO 0x0d1015 dark backing after first bright foreground draw`,
      ).toBeLessThan(firstBrightIdx);
      expect(
        lastAnyDarkIdx,
        `${cfg.label}: strict 2-Pass — ALL dark backings (0x0d1015 + 0x0b0e14 trough) precede ALL bright foregrounds`,
      ).toBeLessThan(firstBrightIdx);

      // Verify all stagger bright layers actually rendered (cyan ring/skids, gold arc/ticks, steel skids)
      expect(stagOps.some((o) => o.color === staggerCyan), `${cfg.label}: staggerCyan rendered`).toBe(true);
      expect(stagOps.some((o) => o.color === staggerGold), `${cfg.label}: staggerGold rendered`).toBe(true);
      expect(stagOps.some((o) => o.color === skidColor), `${cfg.label}: skidColor rendered`).toBe(true);
    }
  });

  it('5.2 resets ALL 4 fields of bossStaggerClipScratch in drawBossFlankCues so pre-polluted bounds never cull active bright cues and preserves strict 2-Pass', () => {
    const { s } = mountScene();
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = false; // cueClip.minY = 110
    s.bossFlankCueBrightCooldownMs = 0;

    // Pre-pollute bossStaggerClipScratch with a tiny box far away from x=100..400, y=300..500
    s.bossStaggerClipScratch.minX = 200;
    s.bossStaggerClipScratch.maxX = 220;
    s.bossStaggerClipScratch.minY = 0;
    s.bossStaggerClipScratch.maxY = 100;

    // Spawn 2 active bright flank cues spanning x=100..400, y=300..500 (strictly outside polluted scratch)
    s.spawnBossFlankCueFx(140, 320, 100, 480, 16, true, s.sim.tick, 0, 61110);
    s.spawnBossFlankCueFx(360, 320, 400, 480, 16, false, s.sim.tick, 1, 61110);
    const active = s.bossFlankCuePool.filter((e) => e.active);
    expect(active).toHaveLength(2);
    expect(active.every((e) => e.bright)).toBe(true);
    active[0]!.elapsedMs = 80;
    active[1]!.elapsedMs = 80;

    s.fxGfx.clear();
    const drew = s.drawBossFlankCues(s.fxGfx, true, 1.0);
    expect(drew).toBe(true);
    expect(s.fxGfx.strokePathCount).toBe(0);

    // Scratch clip must be fully reset to ROAD_LEFT..ROAD_RIGHT, 110..DEFENSE_LINE_Y
    expect(s.bossStaggerClipScratch.minX).toBe(ROAD_LEFT);
    expect(s.bossStaggerClipScratch.maxX).toBe(ROAD_RIGHT);
    expect(s.bossStaggerClipScratch.minY).toBe(110);
    expect(s.bossStaggerClipScratch.maxY).toBe(DEFENSE_LINE_Y);

    const tris = s.fxGfx.ops.filter((o) => o.op === 'tri');
    expect(tris.length).toBeGreaterThan(0);

    // Both left cue (x < 200, y >= 300) and right cue (x > 220, y >= 300) actually rendered
    const leftCueFg = tris.filter(
      (t) =>
        t.color !== BOSS_RING_BACKING_COLOR &&
        Math.min(t.x ?? 999, t.x1 ?? 999, t.x2 ?? 999) < 195 &&
        Math.max(t.y ?? 0, t.y1 ?? 0, t.y2 ?? 0) >= 300,
    );
    const rightCueFg = tris.filter(
      (t) =>
        t.color !== BOSS_RING_BACKING_COLOR &&
        Math.max(t.x ?? 0, t.x1 ?? 0, t.x2 ?? 0) > 225 &&
        Math.max(t.y ?? 0, t.y1 ?? 0, t.y2 ?? 0) >= 300,
    );
    expect(leftCueFg.length, 'left bright cue rendered outside stale minX/maxY').toBeGreaterThan(0);
    expect(rightCueFg.length, 'right bright cue rendered outside stale maxX/maxY').toBeGreaterThan(0);

    // Strict 2-Pass: zero dark backing after first bright fg
    let lastDarkIdx = -1;
    let firstFgIdx = -1;
    for (let i = 0; i < tris.length; i += 1) {
      if (tris[i]!.color === BOSS_RING_BACKING_COLOR) {
        lastDarkIdx = i;
      } else if (firstFgIdx < 0) {
        firstFgIdx = i;
      }
    }
    expect(lastDarkIdx).toBeGreaterThan(0);
    expect(firstFgIdx).toBeGreaterThan(lastDarkIdx);
  });
});

// ---------------------------------------------------------------------------
// 6. R61-C3-2 [P1]: Climax Victory 0% -> 1% Smooth Monotonic Flash Ramp
// ---------------------------------------------------------------------------

describe('Commit #89J-R61 R61-C3-2 [P1]: Climax Victory 0% -> 1% Smooth Flash Continuity', () => {
  it('6.1 smooths banished asher phantom outer/core color & alpha across 0% -> 1% -> 50% -> 100% with |ΔL(0%->1%)| < 0.03, |Δα(0%->1%)| < 0.02, and zero downward inversions', () => {
    const { s } = mountScene();
    const tiers = [0, 0.01, 0.05, 0.25, 0.5, 0.75, 1.0] as const;
    const phAlpha = 0.55; // Keeps outer (0.209..0.319) and core (0.242..0.396) strictly below 0.42 cap

    const outerColors: number[] = [];
    const outerAlphas: number[] = [];
    const coreColors: number[] = [];
    const coreAlphas: number[] = [];

    for (const fi of tiers) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: fi, reducedMotion: false };
      for (const ph of s.banishedAsherPhantoms) ph.active = false;
      const ph0 = s.banishedAsherPhantoms[0]!;
      ph0.active = true;
      ph0.x = 270;
      ph0.y = 380;
      ph0.radius = 22;
      ph0.alpha = phAlpha;
      s.activeBanishedPhantomCount = 1;

      s.fxGfx.clear();
      s.drawBanishedAsherPhantoms(s.fxGfx, fi > 0);
      expect(s.fxGfx.strokePathCount).toBe(0);

      // Each phantom emits 3 quads (2 tris each = 6 tris): [0..1] charred 0x2a2623, [2..3] outer ember, [4..5] core ember
      const tris = s.fxGfx.ops.filter((o) => o.op === 'tri');
      expect(tris).toHaveLength(6);
      expect(tris[0]!.color).toBe(0x2a2623);

      const outerTri = tris[2]!;
      const coreTri = tris[4]!;
      outerColors.push(outerTri.color);
      outerAlphas.push(outerTri.alpha);
      coreColors.push(coreTri.color);
      coreAlphas.push(coreTri.alpha);
    }

    // Smooth alpha ramp (|Δα(0%->1%)| < 0.02, monotonic non-decreasing, exact 0% and 100% endpoints)
    expect(outerAlphas[0]).toBeCloseTo(phAlpha * 0.38, 5);
    expect(outerAlphas[outerAlphas.length - 1]).toBeCloseTo(phAlpha * 0.58, 5);
    expect(Math.abs(outerAlphas[1]! - outerAlphas[0]!)).toBeLessThan(0.02);

    expect(coreAlphas[0]).toBeCloseTo(phAlpha * 0.44, 5);
    expect(coreAlphas[coreAlphas.length - 1]).toBeCloseTo(phAlpha * 0.72, 5);
    expect(Math.abs(coreAlphas[1]! - coreAlphas[0]!)).toBeLessThan(0.02);

    for (let i = 1; i < tiers.length; i += 1) {
      expect(outerAlphas[i]!, `outer alpha monotonic at tier[${i}]`).toBeGreaterThanOrEqual(outerAlphas[i - 1]! - 1e-6);
      expect(coreAlphas[i]!, `core alpha monotonic at tier[${i}]`).toBeGreaterThanOrEqual(coreAlphas[i - 1]! - 1e-6);
    }

    for (const bg of [0x181c23, 0x25282f]) {
      const outerLums = outerColors.map((c, i) => relativeLuminance(blendOverBg(c, outerAlphas[i]!, bg)));
      const coreLums = coreColors.map((c, i) => relativeLuminance(blendOverBg(c, coreAlphas[i]!, bg)));
      expect(Math.abs(outerLums[1]! - outerLums[0]!), `outer |ΔL(0%->1%)| vs 0x${bg.toString(16)}`).toBeLessThan(0.03);
      expect(Math.abs(coreLums[1]! - coreLums[0]!), `core |ΔL(0%->1%)| vs 0x${bg.toString(16)}`).toBeLessThan(0.03);
      for (let i = 1; i < tiers.length; i += 1) {
        expect(outerLums[i]!, `outer zero downward L inversion at tier[${i}]`).toBeGreaterThanOrEqual(outerLums[i - 1]! - 1e-6);
        expect(coreLums[i]!, `core zero downward L inversion at tier[${i}]`).toBeGreaterThanOrEqual(coreLums[i - 1]! - 1e-6);
      }
    }

    // Even direct call with flashVisible=true & flashIntensity=0 OR reducedMotion=true stays at exact 0% steady state
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0, reducedMotion: false };
    s.fxGfx.clear();
    s.drawBanishedAsherPhantoms(s.fxGfx, true);
    const zeroDirectTris = s.fxGfx.ops.filter((o) => o.op === 'tri');
    expect(zeroDirectTris[2]!.color).toBe(0xd99226);
    expect(zeroDirectTris[2]!.alpha).toBeCloseTo(phAlpha * 0.38, 5);
    expect(zeroDirectTris[4]!.color).toBe(0xd99226);
    expect(zeroDirectTris[4]!.alpha).toBeCloseTo(phAlpha * 0.44, 5);

    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: true };
    s.fxGfx.clear();
    s.drawBanishedAsherPhantoms(s.fxGfx, true);
    const rmTris = s.fxGfx.ops.filter((o) => o.op === 'tri');
    expect(rmTris[2]!.color).toBe(0xd99226);
    expect(rmTris[2]!.alpha).toBeCloseTo(phAlpha * 0.38, 5);
    expect(rmTris[4]!.color).toBe(0xd99226);
    expect(rmTris[4]!.alpha).toBeCloseTo(phAlpha * 0.44, 5);
  });

  it('6.2 smooths Climax Victory settlement inner gold border alpha, title (#e6b644->#fde047), subtitle (#d9a441->#fde68a) & Act 2 banner across 0% -> 1% -> 50% -> 100%', () => {
    const { s } = mountScene();
    s.sim.tide = 20;
    s.sim.phase = 'victory';
    s.climaxVictoryTriggeredThisRun = true;
    s.climaxVictoryOutro.reset();

    const tiers = [0, 0.01, 0.05, 0.25, 0.5, 0.75, 1.0] as const;
    const innerColors: number[] = [];
    const innerAlphas: number[] = [];
    const titleHexes: number[] = [];
    const subtitleHexes: number[] = [];

    for (const fi of tiers) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: fi, reducedMotion: false };
      s.overlayGfx.clear();
      s.renderEndOverlay(s.overlayGfx);
      expect(s.overlayGfx.strokePathCount).toBe(0);

      // Corner accent squares are 8x8 fillRects at x=46 drawn with innerGoldColor & innerGoldAlpha
      const cornerRect = s.overlayGfx.ops.find(
        (o) => o.op === 'rect' && o.x === 46 && o.w === 8 && o.h === 8,
      );
      expect(cornerRect, `climax inner gold corner accent at fi=${fi}`).toBeDefined();
      innerColors.push(cornerRect!.color);
      innerAlphas.push(cornerRect!.alpha);

      titleHexes.push(cssHexToInt(s.overlayTitle.color));
      subtitleHexes.push(cssHexToInt(s.settlementClimaxSubtitleLabel.color));
    }

    // Inner gold border & corners: smooth alpha 0.80 -> 0.88 (|Δα(0%->1%)| < 0.02) & monotonic color 0xd99226 -> 0xfde047
    expect(innerAlphas[0]).toBeCloseTo(0.8, 5);
    expect(innerAlphas[innerAlphas.length - 1]).toBeCloseTo(0.88, 5);
    expect(Math.abs(innerAlphas[1]! - innerAlphas[0]!), 'inner gold border |Δα(0%->1%)| < 0.02').toBeLessThan(0.02);
    assertMonotonicVisualSeries({
      label: 'Climax settlement inner gold border',
      colors: innerColors,
      alphas: innerAlphas,
      expectedColor0: 0xd99226,
      expectedColor100: 0xfde047,
      expectedAlpha0: 0.8,
      expectedAlpha100: 0.88,
      backgrounds: [0x161922],
      maxDeltaL01: 0.03,
      minWcag: 4.5,
    });

    // Title (#e6b644 -> #fde047): |ΔL(0%->1%)| < 0.03, zero downward L inversions, WCAG >= 4.5:1 vs #161922
    assertMonotonicVisualSeries({
      label: 'Climax settlement title',
      colors: titleHexes,
      alphas: tiers.map(() => 1),
      expectedColor0: 0xe6b644,
      expectedColor100: 0xfde047,
      expectedAlpha0: 1,
      expectedAlpha100: 1,
      backgrounds: [0x161922],
      maxDeltaL01: 0.03,
      minWcag: 4.5,
    });

    // Subtitle (#d9a441 -> #fde68a): |ΔL(0%->1%)| < 0.03, zero downward L inversions, WCAG >= 4.5:1 vs #161922
    assertMonotonicVisualSeries({
      label: 'Climax settlement subtitle',
      colors: subtitleHexes,
      alphas: tiers.map(() => 1),
      expectedColor0: 0xd9a441,
      expectedColor100: 0xfde68a,
      expectedAlpha0: 1,
      expectedAlpha100: 1,
      backgrounds: [0x161922],
      maxDeltaL01: 0.03,
      minWcag: 4.5,
    });

    // reducedMotion = true clamps Climax settlement overlay to steady 0% endpoints even when flashIntensity = 1.0
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: true };
    s.overlayGfx.clear();
    s.renderEndOverlay(s.overlayGfx);
    const rmCorner = s.overlayGfx.ops.find((o) => o.op === 'rect' && o.x === 46 && o.w === 8 && o.h === 8);
    expect(rmCorner?.color).toBe(0xd99226);
    expect(rmCorner?.alpha).toBeCloseTo(0.8, 5);
    expect(s.overlayTitle.color).toBe('#e6b644');
    expect(s.settlementClimaxSubtitleLabel.color).toBe('#d9a441');

    // Act 2 tide_recede Climax banner title (#e6b644 -> #fef08a) & subtitle (#d9a441 -> #fde68a) smooth ramp
    const act2TitleHexes: number[] = [];
    const act2SubHexes: number[] = [];
    for (const fi of tiers) {
      const a11y = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: fi, reducedMotion: false };
      s.accessibility = a11y;
      s.climaxVictoryOutro.reset();
      s.climaxVictoryOutro.start(true, a11y);
      for (let step = 0; step < 20; step += 1) {
        s.climaxVictoryOutro.update(100, a11y);
      }
      const snap = s.climaxVictoryOutro.getSnapshot();
      expect(snap.act).toBe('tide_recede');
      expect(snap.banner.visible).toBe(true);
      s.renderOverlays();
      act2TitleHexes.push(cssHexToInt(s.climaxBannerTitleLabel.color));
      act2SubHexes.push(cssHexToInt(s.climaxBannerSubLabel.color));
    }
    assertMonotonicVisualSeries({
      label: 'Climax Act 2 banner title',
      colors: act2TitleHexes,
      alphas: tiers.map(() => 1),
      expectedColor0: 0xe6b644,
      expectedColor100: 0xfef08a,
      expectedAlpha0: 1,
      expectedAlpha100: 1,
      backgrounds: [0x161922],
      maxDeltaL01: 0.03,
      minWcag: 4.5,
    });
    assertMonotonicVisualSeries({
      label: 'Climax Act 2 banner subtitle',
      colors: act2SubHexes,
      alphas: tiers.map(() => 1),
      expectedColor0: 0xd9a441,
      expectedColor100: 0xfde68a,
      expectedAlpha0: 1,
      expectedAlpha100: 1,
      backgrounds: [0x161922],
      maxDeltaL01: 0.03,
      minWcag: 4.5,
    });
  });
});

// ---------------------------------------------------------------------------
// 7. R61-C4-1 [P2]: Zero 60Hz sim.ashers Scan in computeEffectiveNetHeatPerSec
// ---------------------------------------------------------------------------

describe('Commit #89J-R61 R61-C4-1 [P2]: computeEffectiveNetHeatPerSec Uses Cached Boss Rule Override', () => {
  it('7.1 performs 0 element reads on 200-asher sim.ashers Proxy when 0-boss cache is synced, and preserves exact Law 1 / Law 3 Ashencrown multipliers with 0 extra scans', () => {
    const { s } = mountScene();
    s.sim.phase = 'combat';
    s.sim.tide = 20;
    s.sim.tick = 610;
    s.sim.turret.overheated = false;
    s.sim.turret.throttleTier = 2;

    // A. 200 non-Boss ashers behind counting Proxy
    const raw200: Asher[] = Array.from({ length: 200 }, (_, idx) =>
      makeTopEdgeNonBoss(61400 + idx, 95 + (idx % 10) * 38, 180 + Math.floor(idx / 10) * 24),
    );
    const tracked0 = makeCountingAsherProxy(raw200);
    s.sim.ashers = tracked0.proxy;

    // Warm boss cache on current tick -> bossCacheLivingBossCount === 0
    expect(s.resolveActiveRuleOverrideCached()).toBeNull();
    expect(s.bossCacheLivingBossCount).toBe(0);

    // Hot 60Hz call: computeEffectiveNetHeatPerSec() MUST do 0 element reads on sim.ashers!
    tracked0.resetReads();
    const baselineNetHeat = s.computeEffectiveNetHeatPerSec();
    expect(
      tracked0.getReads(),
      '0-boss synced frame: computeEffectiveNetHeatPerSec performs 0 linear reads on 200-asher sim.ashers',
    ).toBe(0);

    const spec = s.sim.turret.spec;
    const tierSpec = getThrottleTierSpec(s.sim.turret.throttleTier);
    const expectedBaseline =
      spec.fireRate * tierSpec.fireRateMult * spec.heatPerShot * tierSpec.heatPerShotMult - spec.coolRate;
    expect(baselineNetHeat).toBeCloseTo(expectedBaseline, 5);

    // B. Active Law 1 Ashencrown (formIndex=1 -> thermal_suppression, coolRateMultiplier=0.82) + 199 non-Boss ashers
    const ashencrownLaw1 = makeBoss({
      id: 61501,
      kind: 'tidebringer-ashencrown',
      name: '终烬执潮者',
      tidebringerId: 'tidebringer-ashencrown',
      formIndex: 1,
      x: TURRET_X,
      y: 260,
      hp: 1500,
      maxHp: 1500,
      entranceComplete: true,
    });
    const trackedLaw1 = makeCountingAsherProxy([...raw200.slice(0, 199), ashencrownLaw1]);
    s.sim.ashers = trackedLaw1.proxy;
    s.sim.tick = 611;

    const law1 = s.resolveActiveRuleOverrideCached();
    expect(law1?.kind).toBe('thermal_suppression');
    expect(law1?.coolRateMultiplier).toBeCloseTo(0.82, 5);
    expect(s.bossCacheLivingBossCount).toBe(1);

    trackedLaw1.resetReads();
    const law1NetHeat = s.computeEffectiveNetHeatPerSec();
    expect(
      trackedLaw1.getReads(),
      'cached 1-boss Law 1 frame: computeEffectiveNetHeatPerSec stays O(1) (<=1 indexed validation vs 200-element linear scan)',
    ).toBeLessThanOrEqual(1);
    const expectedLaw1 =
      spec.fireRate * tierSpec.fireRateMult * spec.heatPerShot * tierSpec.heatPerShotMult -
      spec.coolRate * 0.82;
    expect(law1NetHeat).toBeCloseTo(expectedLaw1, 5);
    expect(law1NetHeat - baselineNetHeat).toBeCloseTo(spec.coolRate * (1 - 0.82), 5);

    // C. Active Law 3 Ashencrown (formIndex=3 -> redline_brinkmanship, heatPerShotMultiplier=1.18) + 199 non-Boss ashers
    const ashencrownLaw3 = makeBoss({
      id: 61503,
      kind: 'tidebringer-ashencrown',
      name: '终烬执潮者',
      tidebringerId: 'tidebringer-ashencrown',
      formIndex: 3,
      x: TURRET_X,
      y: 260,
      hp: 1500,
      maxHp: 1500,
      entranceComplete: true,
    });
    const trackedLaw3 = makeCountingAsherProxy([...raw200.slice(0, 199), ashencrownLaw3]);
    s.sim.ashers = trackedLaw3.proxy;
    s.sim.tick = 612;

    const law3 = s.resolveActiveRuleOverrideCached();
    expect(law3?.kind).toBe('redline_brinkmanship');
    expect(law3?.heatPerShotMultiplier).toBeCloseTo(1.18, 5);
    expect(s.bossCacheLivingBossCount).toBe(1);

    trackedLaw3.resetReads();
    const law3NetHeat = s.computeEffectiveNetHeatPerSec();
    expect(
      trackedLaw3.getReads(),
      'cached 1-boss Law 3 frame: computeEffectiveNetHeatPerSec stays O(1) (<=1 indexed validation vs 200-element linear scan)',
    ).toBeLessThanOrEqual(1);
    const expectedLaw3 =
      spec.fireRate * tierSpec.fireRateMult * (spec.heatPerShot * tierSpec.heatPerShotMult * 1.18) -
      spec.coolRate;
    expect(law3NetHeat).toBeCloseTo(expectedLaw3, 5);
    expect(law3NetHeat - baselineNetHeat).toBeCloseTo(
      spec.fireRate * tierSpec.fireRateMult * spec.heatPerShot * tierSpec.heatPerShotMult * 0.18,
      5,
    );
  });
});
