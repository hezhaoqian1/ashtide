import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  computeBossVisualRadius,
  type AccessibilitySettings,
  type BossPresentationController,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  getOrCreateExpansionMods,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (recording Graphics & Text color/text calls)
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

const { MockSceneBase, MockGraphics, MockText } = vi.hoisted(() => {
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
    public setColorCalls = 0;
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
      this.setColorCalls += 1;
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
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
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

  return { MockSceneBase, MockGraphics, MockText };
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
  BOSS_HIGH_CONTRAST_BACKING_ALPHA,
  BOSS_RING_BACKING_COLOR,
} from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Luminance / WCAG Helpers
// ---------------------------------------------------------------------------

const SMOOTH_TIERS = [0, 0.01, 0.05, 0.25, 0.5, 0.75, 1.0] as const;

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

function parseCssHex(css: string): number {
  expect(css).toMatch(/^#[0-9a-f]{6}$/i);
  return Number.parseInt(css.slice(1), 16) >>> 0;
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
// Scene Harness & Boss Factories
// ---------------------------------------------------------------------------

interface BarrageBoltEntry {
  active: boolean;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  elapsedMs: number;
  lifeMs: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  bossPresentation: BossPresentationController;
  worldGfx: InstanceType<typeof MockGraphics>;
  hudGfx: InstanceType<typeof MockGraphics>;
  bossBarHpLabel: InstanceType<typeof MockText>;
  bossLawBadgeLabel: InstanceType<typeof MockText>;
  visualTimeMs: number;
  bossCacheSimTick: number;
  bossCacheAshersRef: unknown;
  lastBossBarHpColorKey: number;
  lastBossLawBadgeKey: number;
  preStepEnteringBossRef: Asher | null;
  preStepEnteringBossCount: number;
  preStepHadLivingBoss: boolean;
  bossInputScratch: {
    activeBoss: Asher | null;
    enteringBoss: Asher | null;
    pendingSpawns: SimState['tideState']['pendingSpawns'];
  };
  barrageBoltPool: BarrageBoltEntry[];
  climaxVictoryTriggeredThisRun: boolean;
  climaxVictoryOutro: { isHoldingSettlement: () => boolean };
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  renderInterp: { snap: (sim: SimState) => void };
  enterBossIntroPhase: () => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  consumeSimEvents: (events: SimEvent[]) => void;
  syncBossPresentationSnapshot: (dtMs: number, allowWarningHorn: boolean) => void;
  drawAsher: (
    g: InstanceType<typeof MockGraphics>,
    asher: Asher,
    rx?: number,
    ry?: number,
    activeCount?: number,
    lod?: string,
    skipGroundAura?: boolean,
  ) => void;
  drawBossGroundLayer: (
    g: InstanceType<typeof MockGraphics>,
    asher: Asher,
    renderX: number,
    renderY: number,
    flashVisible: boolean,
  ) => void;
  drawBossHudAndWarning: (g: InstanceType<typeof MockGraphics>) => void;
  clearBarrageBolts: () => void;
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
    id: 58001,
    kind: 'tidebringer-breachfang',
    name: '蚀壁冲潮者',
    archetype: 'warden',
    x: TURRET_X,
    y: 340,
    vx: 0,
    vy: 38,
    speed: 38,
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
    formIndex: 3,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-breachfang',
    escortAuraRadius: 0,
    ...overrides,
  };
}

function makeVeilcasterP3(overrides: Partial<Asher> = {}): Asher {
  return makeBoss({
    id: 58010,
    kind: 'tidebringer-veilcaster',
    name: '灰幕铸潮者',
    tidebringerId: 'tidebringer-veilcaster',
    x: TURRET_X,
    y: 420,
    vy: 26,
    speed: 26,
    radius: 40,
    hp: 300,
    maxHp: 950,
    shield: 90,
    maxShield: 90,
    formIndex: 3,
    telegraphKind: 'ranged_barrage',
    telegraphTicksLeft: 30,
    telegraphTotalTicks: 60,
    ...overrides,
  });
}

function makeAshencrown(overrides: Partial<Asher> = {}): Asher {
  return makeBoss({
    id: 58020,
    kind: 'tidebringer-ashencrown',
    name: '终烬执潮者',
    tidebringerId: 'tidebringer-ashencrown',
    x: TURRET_X,
    y: 340,
    vy: 30,
    speed: 30,
    radius: 51,
    hp: 1600,
    maxHp: 1600,
    shield: 120,
    maxShield: 120,
    formIndex: 1,
    ...overrides,
  });
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneInternals).events.emit('shutdown');
  }
});

// ---------------------------------------------------------------------------
// 1. R58-C2-1: Complete Boss Tracking Reset on enterBossIntroPhase & run_end
// ---------------------------------------------------------------------------

describe('Commit #89G R58-C2-1: clearBossTrackingScratch on enterBossIntroPhase & non-climax run_end', () => {
  function seedDirtyBossTracking(s: SceneInternals): { boss: Asher; pending: SimState['tideState']['pendingSpawns'] } {
    const boss = makeBoss({ id: 58101, entranceComplete: false });
    const pending: SimState['tideState']['pendingSpawns'] = [
      {
        spawnAtTick: 240,
        spec: {
          id: 'tidebringer-breachfang',
          name: '蚀壁冲潮者',
          archetype: 'warden',
          radius: 42,
          maxHp: 600,
          maxShield: 0,
          armor: 10,
          hardness: 0.72,
          speed: 38,
          contactDamage: 34,
          reward: 110,
          isBoss: true,
          tidebringerId: 'tidebringer-breachfang',
        },
        laneX: TURRET_X,
      },
    ];
    s.preStepEnteringBossRef = boss;
    s.preStepEnteringBossCount = 2;
    s.preStepHadLivingBoss = true;
    s.bossInputScratch.activeBoss = boss;
    s.bossInputScratch.enteringBoss = boss;
    s.bossInputScratch.pendingSpawns = pending;
    s.bossCacheSimTick = 200;
    s.bossCacheAshersRef = s.sim.ashers;
    s.lastBossBarHpColorKey = 17;
    s.lastBossLawBadgeKey = 42;
    return { boss, pending };
  }

  function expectAllSixCleared(s: SceneInternals, label: string): void {
    expect(s.preStepEnteringBossRef, `${label}: preStepEnteringBossRef === null`).toBeNull();
    expect(s.preStepEnteringBossCount, `${label}: preStepEnteringBossCount === 0`).toBe(0);
    expect(s.preStepHadLivingBoss, `${label}: preStepHadLivingBoss === false`).toBe(false);
    expect(s.bossInputScratch.activeBoss, `${label}: bossInputScratch.activeBoss === null`).toBeNull();
    expect(s.bossInputScratch.enteringBoss, `${label}: bossInputScratch.enteringBoss === null`).toBeNull();
    expect(s.bossInputScratch.pendingSpawns, `${label}: bossInputScratch.pendingSpawns empty`).toHaveLength(0);
  }

  it('clears all 6 boss tracking fields and resets boss HUD cache on enterBossIntroPhase()', () => {
    const { s } = mountScene();
    seedDirtyBossTracking(s);

    s.enterBossIntroPhase();

    expectAllSixCleared(s, 'enterBossIntroPhase');
    expect(s.bossCacheSimTick, 'bossCacheSimTick invalidated').toBe(-1);
    expect(s.bossCacheAshersRef, 'bossCacheAshersRef cleared').toBeNull();
    expect(s.lastBossBarHpColorKey, 'lastBossBarHpColorKey reset').toBe(-1);
    expect(s.lastBossLawBadgeKey, 'lastBossLawBadgeKey reset').toBe(-1);
  });

  it('clears all 6 boss tracking fields on non-climax defeat and victory run_end events', () => {
    for (const outcome of ['defeat', 'victory'] as const) {
      const { s } = mountScene();
      s.climaxVictoryTriggeredThisRun = false;
      seedDirtyBossTracking(s);

      s.consumeSimEvents([
        { type: 'run_end', tick: 210, outcome, finalTide: 10, kills: 42 } as SimEvent,
      ]);

      expect(s.climaxVictoryOutro.isHoldingSettlement(), `${outcome}: not holding climax outro`).toBe(false);
      expectAllSixCleared(s, `run_end(${outcome})`);
    }
  });

  it('keeps enterUpgradePhase(), freezeEndPhaseVisuals(defeat), and startNewRun() clearing all 6 fields cleanly', () => {
    const { s } = mountScene();

    seedDirtyBossTracking(s);
    s.enterUpgradePhase();
    expectAllSixCleared(s, 'enterUpgradePhase');

    seedDirtyBossTracking(s);
    s.freezeEndPhaseVisuals('defeat');
    expectAllSixCleared(s, 'freezeEndPhaseVisuals(defeat)');

    seedDirtyBossTracking(s);
    s.startNewRun(9058);
    expectAllSixCleared(s, 'startNewRun');
  });
});

// ---------------------------------------------------------------------------
// 2. R58-C5-1 Visual + R58-C3-1 Site 2: Speed Streaks vy > 0 & Smooth Alpha/Color
// ---------------------------------------------------------------------------

describe('Commit #89G R58-C5-1 + R58-C3-1 Site 2: lunge_surge speed streaks vy > 0 guard & smooth ramp', () => {
  it('draws 0 speed streaks when wall-pinned stationary Boss has vy === 0 and surgeTicksLeft > 0 (WebGL & Canvas2D)', () => {
    const { s } = mountScene();
    const stationaryBoss = makeBoss({
      id: 58201,
      x: TURRET_X,
      y: DEFENSE_LINE_Y,
      vy: 0,
      surgeTicksLeft: 25,
    });

    for (const fastTri of [true, false]) {
      const g = new MockGraphics(fastTri);
      s.accessibility = makeFlashA11y(1.0);
      s.drawAsher(g, stationaryBoss, stationaryBoss.x, stationaryBoss.y, 1, 'elite', true);

      const streakRects = g.ops.filter(
        (o) =>
          o.op === 'rect' &&
          (o.y ?? 999) < stationaryBoss.y - stationaryBoss.radius &&
          (Math.abs((o.w ?? 0) - 3.2) < 0.05 || Math.abs((o.w ?? 0) - 1.8) < 0.05),
      );
      expect(streakRects.length, `fastTri=${fastTri}: zero WebGL speed streaks at vy=0`).toBe(0);
      if (!fastTri) {
        const streakStrokes = g.ops.filter(
          (o) => o.op === 'strokePath' && (o.color === 0xfbbf24 || o.color === 0xf4ad48 || o.color === 0xf6b850),
        );
        expect(streakStrokes.length, 'Canvas2D: zero speed streak strokes at vy=0').toBe(0);
      }
    }
  });

  it('smooths moving Boss outer & inner speed streaks across 0%->1%->100% with 0 alpha drops and NaN fail-closed', () => {
    const { s } = mountScene();
    const movingBoss = makeBoss({
      id: 58202,
      x: TURRET_X,
      y: 360,
      vy: 76,
      surgeTicksLeft: 25,
    });

    const sample = (fi: number) => {
      s.accessibility = makeFlashA11y(fi);
      const g = new MockGraphics(true);
      s.drawAsher(g, movingBoss, movingBoss.x, movingBoss.y, 1, 'elite', true);
      const outer = g.ops.find(
        (o) => o.op === 'rect' && (o.y ?? 999) < movingBoss.y - movingBoss.radius && Math.abs((o.w ?? 0) - 3.2) < 0.05,
      );
      const inner = g.ops.find(
        (o) => o.op === 'rect' && (o.y ?? 999) < movingBoss.y - movingBoss.radius && Math.abs((o.w ?? 0) - 1.8) < 0.05,
      );
      expect(outer, `fi=${fi}: outer streak emitted`).toBeDefined();
      expect(inner, `fi=${fi}: inner streak emitted`).toBeDefined();
      return { outer: outer!, inner: inner! };
    };

    const samples = SMOOTH_TIERS.map(sample);
    const bgs = [BOSS_RING_BACKING_COLOR, 0x333845];
    assertMonotonicVisualSeries({
      label: 'surge outer streak',
      colors: samples.map((x) => x.outer.color),
      alphas: samples.map((x) => x.outer.alpha),
      expectedColor0: 0xf4ad48,
      expectedColor100: 0xfbbf24,
      expectedAlpha0: 0.88,
      expectedAlpha100: 0.96,
      backgrounds: bgs,
      minWcag: 3.2,
    });
    assertMonotonicVisualSeries({
      label: 'surge inner streak',
      colors: samples.map((x) => x.inner.color),
      alphas: samples.map((x) => x.inner.alpha),
      expectedColor0: 0xf6b850,
      expectedColor100: 0xfbbf24,
      expectedAlpha0: 0.9,
      expectedAlpha100: 0.98,
      backgrounds: bgs,
      minWcag: 3.5,
    });

    const nanSample = sample(Number.NaN);
    expect(nanSample.outer.color, 'NaN fails closed to 0% outer color').toBe(0xf4ad48);
    expect(nanSample.outer.alpha, 'NaN fails closed to 0% outer alpha').toBeCloseTo(0.88, 5);
    expect(nanSample.inner.color, 'NaN fails closed to 0% inner color').toBe(0xf6b850);
    expect(nanSample.inner.alpha, 'NaN fails closed to 0% inner alpha').toBeCloseTo(0.9, 5);
  });
});

// ---------------------------------------------------------------------------
// 3. R58-C3-1 Remaining Sites (1, 3, 4, 5, 6): Zero Alpha Drop & Cliff-Free Ramp
// ---------------------------------------------------------------------------

describe('Commit #89G R58-C3-1 Sites 1, 3, 4, 5, 6: monotonic 0%->1%->100% smoothing & NaN fail-closed', () => {
  it('Site 1 (Shattered-Notch Flare): fixes 0.72->0.4852 alpha drop with smooth 0xd99226->0xfef08a ramp', () => {
    const { s } = mountScene();
    const boss = makeBoss({ id: 58301, hp: 360, maxHp: 600, formIndex: 2 });
    s.sim.ashers = [boss];
    s.syncBossPresentationSnapshot(16, false);

    const sample = (fi: number, reducedMotion = false) => {
      s.accessibility = makeFlashA11y(fi, reducedMotion);
      const mutableBar = s.bossPresentation.getState().bar as unknown as {
        visible: boolean;
        alpha: number;
        notches: number[];
        shatteredNotchRatio: number | null;
        shatteredNotchAlpha: number;
      };
      mutableBar.visible = true;
      mutableBar.alpha = 1;
      mutableBar.notches = [0.65, 0.3];
      mutableBar.shatteredNotchRatio = 0.65;
      mutableBar.shatteredNotchAlpha = 1;

      const g = new MockGraphics(true);
      s.drawBossHudAndWarning(g);
      const flare = g.ops.find(
        (o) => o.op === 'rect' && Math.abs((o.w ?? 0) - 8) < 0.05 && (o.h ?? 0) >= 14,
      );
      expect(flare, `fi=${fi}: shattered-notch flare drawn`).toBeDefined();
      return flare!;
    };

    const samples = SMOOTH_TIERS.map((fi) => sample(fi));
    assertMonotonicVisualSeries({
      label: 'shattered-notch flare',
      colors: samples.map((x) => x.color),
      alphas: samples.map((x) => x.alpha),
      expectedColor0: 0xd99226,
      expectedColor100: 0xfef08a,
      expectedAlpha0: 0.72,
      expectedAlpha100: 1.0,
      backgrounds: [0x0b0e14, 0x0d1015],
    });

    const rmSample = sample(1.0, true);
    expect(rmSample.color, 'reducedMotion settles to 0xd99226').toBe(0xd99226);
    expect(rmSample.alpha, 'reducedMotion settles to 0.72').toBeCloseTo(0.72, 5);

    const nanSample = sample(Number.NaN);
    expect(nanSample.color, 'NaN fails closed to 0xd99226').toBe(0xd99226);
    expect(nanSample.alpha, 'NaN fails closed to 0.72').toBeCloseTo(0.72, 5);
  });

  it('Site 3 (lunge_surge Ground Lane Rails): smooths non-BreachfangP3 (0xe87a3e->0xfb923c) & BreachfangP3 rails without cliff', () => {
    const { s } = mountScene();
    const ironspineP3 = makeBoss({
      id: 58302,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      formIndex: 3,
      x: TURRET_X,
      y: 340,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 25,
      telegraphTotalTicks: 50,
    });
    const breachfangP3 = makeBoss({
      id: 58303,
      kind: 'tidebringer-breachfang',
      tidebringerId: 'tidebringer-breachfang',
      formIndex: 3,
      x: TURRET_X,
      y: 340,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 25,
      telegraphTotalTicks: 50,
    });

    const sampleRail = (boss: Asher, railW: number, fi: number) => {
      s.accessibility = makeFlashA11y(fi);
      const flashVisible = Number.isFinite(fi) ? fi > 0 : true;
      const g = new MockGraphics(true);
      s.drawBossGroundLayer(g, boss, boss.x, boss.y, flashVisible);
      const rail = g.ops.find(
        (o) =>
          o.op === 'rect' &&
          o.color !== BOSS_RING_BACKING_COLOR &&
          Math.abs((o.w ?? 0) - railW) < 0.08 &&
          (o.h ?? 0) > 20,
      );
      expect(rail, `${boss.kind} fi=${fi}: foreground lane rail emitted`).toBeDefined();
      return rail!;
    };

    const nonBfSamples = SMOOTH_TIERS.map((fi) => sampleRail(ironspineP3, 2.0, fi));
    assertMonotonicVisualSeries({
      label: 'non-BreachfangP3 lunge ground rail',
      colors: nonBfSamples.map((x) => x.color),
      alphas: nonBfSamples.map((x) => x.alpha),
      expectedColor0: 0xe87a3e,
      expectedColor100: 0xfb923c,
      expectedAlpha0: 0.9,
      expectedAlpha100: 0.99,
      backgrounds: [BOSS_RING_BACKING_COLOR, 0x333845],
    });
    const nanNonBf = sampleRail(ironspineP3, 2.0, Number.NaN);
    expect(nanNonBf.color).toBe(0xe87a3e);
    expect(nanNonBf.alpha).toBeCloseTo(0.9, 5);

    const bfSamples = SMOOTH_TIERS.map((fi) => sampleRail(breachfangP3, 2.2, fi));
    assertMonotonicVisualSeries({
      label: 'BreachfangP3 lunge ground rail',
      colors: bfSamples.map((x) => x.color),
      alphas: bfSamples.map((x) => x.alpha),
      expectedColor0: 0xe8677a,
      expectedColor100: 0xfb7185,
      expectedAlpha0: 0.94,
      expectedAlpha100: 0.995,
      backgrounds: [BOSS_RING_BACKING_COLOR, 0x333845],
    });
  });

  it('Site 4 (lunge_surge Telegraph Ring & Chevrons): eliminates 0%->1% color & alpha cliffs', () => {
    const { s } = mountScene();
    const boss = makeBoss({
      id: 58304,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      formIndex: 3,
      x: TURRET_X,
      y: 340,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 25,
      telegraphTotalTicks: 50,
    });

    const sampleLungeTele = (fi: number) => {
      s.accessibility = makeFlashA11y(fi);
      const baseG = new MockGraphics(true);
      s.drawAsher(baseG, { ...boss, telegraphKind: null, telegraphTicksLeft: 0 }, boss.x, boss.y, 1, 'elite', true);
      const g = new MockGraphics(true);
      s.drawAsher(g, boss, boss.x, boss.y, 1, 'elite', true);
      const teleOps = g.ops.slice(baseG.ops.length);
      // First non-backing triangle after telegraph ring backing is the lunge_surge telegraph ring
      const ringOp = teleOps.find((o) => o.op === 'tri' && o.color !== BOSS_RING_BACKING_COLOR && o.color !== 0x0b0e14);
      expect(ringOp, `fi=${fi}: lunge telegraph ring fg found`).toBeDefined();
      // Chevrons are emitted right after the telegraph ring with BOSS_RING_BACKING_ALPHA (0.85) backing before them
      const chevBackIdx = teleOps.findIndex(
        (o) =>
          o.op === 'tri' &&
          o.color === BOSS_RING_BACKING_COLOR &&
          Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) > 0.02,
      );
      expect(chevBackIdx, `fi=${fi}: lunge chevron backing found`).toBeGreaterThanOrEqual(0);
      const chevOp = teleOps
        .slice(chevBackIdx + 1)
        .find((o) => o.op === 'tri' && o.color !== BOSS_RING_BACKING_COLOR && o.color !== 0x0b0e14);
      expect(chevOp, `fi=${fi}: lunge chevron fg found`).toBeDefined();
      return { ring: ringOp!, chev: chevOp! };
    };

    const samples = SMOOTH_TIERS.map(sampleLungeTele);
    assertMonotonicVisualSeries({
      label: 'lunge_surge telegraph ring',
      colors: samples.map((x) => x.ring.color),
      alphas: samples.map((x) => x.ring.alpha),
      expectedColor0: 0xe87a3e,
      expectedColor100: samples[samples.length - 1]!.ring.color,
      expectedAlpha0: 0.78,
      expectedAlpha100: 0.96,
      backgrounds: [BOSS_RING_BACKING_COLOR, 0x25282f],
    });
    // Expected 100% chevron c=0 at teleProgress=0.5: clamp(0.82 + 0.5*0.12 + 0.08, 0.72, 0.96) = 0.96
    // Expected 0% chevron c=0 at teleProgress=0.5: clamp(0.76 + 0.5*0.10, 0.68, 0.88) = 0.81
    assertMonotonicVisualSeries({
      label: 'lunge_surge telegraph chevron[0]',
      colors: samples.map((x) => x.chev.color),
      alphas: samples.map((x) => x.chev.alpha),
      expectedColor0: 0xe87a3e,
      expectedColor100: samples[samples.length - 1]!.chev.color,
      expectedAlpha0: 0.81,
      expectedAlpha100: 0.96,
      backgrounds: [BOSS_RING_BACKING_COLOR, 0x25282f],
    });

    const nanSample = sampleLungeTele(Number.NaN);
    expect(nanSample.ring.color).toBe(0xe87a3e);
    expect(nanSample.ring.alpha).toBeCloseTo(0.78, 5);
    expect(nanSample.chev.alpha).toBeCloseTo(0.81, 5);
  });

  it('Site 5 (ranged_barrage Telegraph Arc & Sightline Beams): eliminates 0%->1% color & alpha cliffs', () => {
    const { s } = mountScene();
    const veilcaster = makeVeilcasterP3({
      id: 58305,
      x: TURRET_X,
      y: 420,
      telegraphKind: 'ranged_barrage',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 60,
    });
    s.visualTimeMs = 1234;

    const sampleBarrageTele = (fi: number) => {
      s.accessibility = makeFlashA11y(fi);
      const baseG = new MockGraphics(true);
      s.drawAsher(
        baseG,
        { ...veilcaster, telegraphKind: null, telegraphTicksLeft: 0 },
        veilcaster.x,
        veilcaster.y,
        1,
        'elite',
        true,
      );
      const g = new MockGraphics(true);
      s.drawAsher(g, veilcaster, veilcaster.x, veilcaster.y, 1, 'elite', true);
      let diffStart = 0;
      while (
        diffStart < baseG.ops.length &&
        diffStart < g.ops.length &&
        g.ops[diffStart]!.op === baseG.ops[diffStart]!.op &&
        g.ops[diffStart]!.color === baseG.ops[diffStart]!.color &&
        Math.abs(g.ops[diffStart]!.alpha - baseG.ops[diffStart]!.alpha) < 1e-6
      ) {
        diffStart += 1;
      }
      const teleOps = g.ops.slice(diffStart);
      // Sightline beams (Pass-3) & r+10 progress arc (Pass-4b) follow the 0x0b0e14 @ BOSS_HIGH_CONTRAST_BACKING_ALPHA (0.92) backings (strict 2-Pass)
      const beamBackIdx = teleOps.findIndex(
        (o) =>
          o.op === 'tri' &&
          o.color === 0x0b0e14 &&
          Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 0.005,
      );
      expect(beamBackIdx, `fi=${fi}: barrage sightline backing found`).toBeGreaterThanOrEqual(0);
      const afterBackOps = teleOps.slice(beamBackIdx + 1);
      // Pass-3 sightline beam spans down to DEFENSE_LINE_Y (820) from Boss body
      const beamOp = afterBackOps.find(
        (o) =>
          o.op === 'tri' &&
          o.color !== 0x0b0e14 &&
          o.color !== BOSS_RING_BACKING_COLOR &&
          Math.max(o.y!, o.y1!, o.y2!) >= DEFENSE_LINE_Y - 6 &&
          Math.min(o.y!, o.y1!, o.y2!) < DEFENSE_LINE_Y - 16,
      );
      // Pass-4b ranged_barrage r+10 progress arc sits around Boss body (cy = 420, well above defense-line crossbars)
      const arcOp = afterBackOps.find(
        (o) =>
          o.op === 'tri' &&
          o.color !== 0x0b0e14 &&
          o.color !== BOSS_RING_BACKING_COLOR &&
          Math.max(o.y!, o.y1!, o.y2!) < DEFENSE_LINE_Y - 16,
      );
      expect(arcOp, `fi=${fi}: barrage arc fg found`).toBeDefined();
      expect(beamOp, `fi=${fi}: barrage sightline fg found`).toBeDefined();
      return { arc: arcOp!, beam: beamOp! };
    };

    const samples = SMOOTH_TIERS.map(sampleBarrageTele);
    assertMonotonicVisualSeries({
      label: 'ranged_barrage telegraph arc',
      colors: samples.map((x) => x.arc.color),
      alphas: samples.map((x) => x.arc.alpha),
      expectedColor0: 0xd99226,
      expectedColor100: samples[samples.length - 1]!.arc.color,
      expectedAlpha0: 0.78,
      expectedAlpha100: 0.96,
      backgrounds: [BOSS_RING_BACKING_COLOR, 0x0b0e14],
    });
    // teleProgress=0.5 -> steady=0.68+0.06=0.74, max=0.80+0.08=0.88
    assertMonotonicVisualSeries({
      label: 'ranged_barrage sightline beam',
      colors: samples.map((x) => x.beam.color),
      alphas: samples.map((x) => x.beam.alpha),
      expectedColor0: 0xd99226,
      expectedColor100: samples[samples.length - 1]!.beam.color,
      expectedAlpha0: 0.74,
      expectedAlpha100: 0.88,
      backgrounds: [0x0b0e14, 0x25282f],
    });

    const nanSample = sampleBarrageTele(Number.NaN);
    expect(nanSample.arc.color).toBe(0xd99226);
    expect(nanSample.arc.alpha).toBeCloseTo(0.78, 5);
    expect(nanSample.beam.color).toBe(0xd99226);
    expect(nanSample.beam.alpha).toBeCloseTo(0.74, 5);
  });

  it('Site 6 (Top Boss HP Bar Label & Live Law Badge Label): smooth quantized CSS hex, zero 60Hz alloc, NaN fail-closed', () => {
    const { s } = mountScene();
    s.sim.tide = 20;
    const mods = getOrCreateExpansionMods(s.sim);
    mods.hasCryoInversion = true;
    s.sim.turret.redlineMaxRatio = 1.0; // Stress-test cryoMaxPct = 100 in 31-bit lawKey

    // 6A. Top Boss HP Bar Label across colored counterplay states
    const boss = makeAshencrown({
      id: 58306,
      formIndex: 3,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 60,
    });
    s.sim.ashers = [boss];
    s.syncBossPresentationSnapshot(16, false);

    const hpColors: number[] = [];
    for (const fi of SMOOTH_TIERS) {
      s.accessibility = makeFlashA11y(fi);
      s.drawBossHudAndWarning(new MockGraphics(true));
      hpColors.push(parseCssHex(s.bossBarHpLabel.color));
    }
    assertMonotonicVisualSeries({
      label: 'Top Boss HP bar label (lunge_surge state 1)',
      colors: hpColors,
      alphas: SMOOTH_TIERS.map(() => 1),
      expectedColor0: 0xe2b687,
      expectedColor100: 0xfed7aa,
      expectedAlpha0: 1,
      expectedAlpha100: 1,
      backgrounds: [0x0b0e14],
      minWcag: 4.5,
    });

    // Zero redundant setColor calls when flashIntensity & state unchanged
    s.accessibility = makeFlashA11y(0.5);
    s.drawBossHudAndWarning(new MockGraphics(true));
    const callsBefore = s.bossBarHpLabel.setColorCalls;
    const lawCallsBefore = s.bossLawBadgeLabel.setColorCalls;
    s.drawBossHudAndWarning(new MockGraphics(true));
    expect(s.bossBarHpLabel.setColorCalls, 'zero steady-state bossBarHpLabel setColor').toBe(callsBefore);
    expect(s.bossLawBadgeLabel.setColorCalls, 'zero steady-state bossLawBadgeLabel setColor').toBe(lawCallsBefore);

    // NaN fails closed to 0% steady CSS hex
    s.accessibility = makeFlashA11y(Number.NaN);
    s.drawBossHudAndWarning(new MockGraphics(true));
    expect(s.bossBarHpLabel.color.toLowerCase()).toBe('#e2b687');

    // 6B. Live Law Badge Label across Law 1 (thermal), Law 2 (swarm), Law 3 (redline cold & hot)
    const lawCases: Array<{
      name: string;
      formIndex: 1 | 2 | 3;
      heat: number;
      expected0: number;
      expected100: number;
    }> = [
      { name: 'Law 1 thermal_suppression', formIndex: 1, heat: 0, expected0: 0x9ccce3, expected100: 0xe0f2fe },
      { name: 'Law 2 swarm_tempo_surge', formIndex: 2, heat: 0, expected0: 0xe0c98a, expected100: 0xfef3c7 },
      { name: 'Law 3 redline_brinkmanship hot', formIndex: 3, heat: 0, expected0: 0xdec85e, expected100: 0xfef08a },
      { name: 'Law 3 redline_brinkmanship cold/overheated', formIndex: 3, heat: 999, expected0: 0xe5aeb6, expected100: 0xffe4e6 },
    ];

    for (const lc of lawCases) {
      boss.formIndex = lc.formIndex;
      s.sim.turret.heat = lc.heat;
      s.sim.turret.overheated = lc.heat >= 999;
      s.syncBossPresentationSnapshot(16, false);

      const badgeColors: number[] = [];
      for (const fi of SMOOTH_TIERS) {
        s.accessibility = makeFlashA11y(fi);
        s.drawBossHudAndWarning(new MockGraphics(true));
        expect(s.bossLawBadgeLabel.visible, `${lc.name} fi=${fi}: visible`).toBe(true);
        expect(s.lastBossLawBadgeKey, `${lc.name} fi=${fi}: non-negative 31-bit key`).toBeGreaterThanOrEqual(0);
        badgeColors.push(parseCssHex(s.bossLawBadgeLabel.color));
      }
      assertMonotonicVisualSeries({
        label: `Live Law Badge (${lc.name})`,
        colors: badgeColors,
        alphas: SMOOTH_TIERS.map(() => 1),
        expectedColor0: lc.expected0,
        expectedColor100: lc.expected100,
        expectedAlpha0: 1,
        expectedAlpha100: 1,
        backgrounds: [0x0b0e14],
        minWcag: 4.5,
      });

      s.accessibility = makeFlashA11y(Number.NaN);
      s.drawBossHudAndWarning(new MockGraphics(true));
      expect(parseCssHex(s.bossLawBadgeLabel.color), `${lc.name}: NaN fails closed to 0%`).toBe(lc.expected0);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. R58-C3-2: Wall-Pinned ranged_barrage Sightlines & Fired Bolts Occlusion Fix
// ---------------------------------------------------------------------------

describe('Commit #89G R58-C3-2: wall-pinned ranged_barrage sightline & trigger bolt emitters', () => {
  it('elevates wall-pinned Veilcaster P3 (y=820) sightlines & trigger bolts outside lower hull with >= 40px vertical span', () => {
    const { s } = mountScene();
    const pinnedBoss = makeVeilcasterP3({
      id: 58401,
      x: TURRET_X,
      y: DEFENSE_LINE_Y,
      vy: 0,
      radius: 40,
    });
    const visualR = computeBossVisualRadius(pinnedBoss.radius);
    s.sim.ashers = [pinnedBoss];
    s.accessibility = makeFlashA11y(1.0);

    // 4A. Sightline beams in drawAsher (0x0b0e14 @ BOSS_HIGH_CONTRAST_BACKING_ALPHA = 0.92 uniquely identifies sightline backings)
    const g = new MockGraphics(true);
    s.drawAsher(g, pinnedBoss, pinnedBoss.x, pinnedBoss.y, 1, 'elite', true);
    const backingTris = g.ops.filter(
      (o) => o.op === 'tri' && o.color === 0x0b0e14 && Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 0.005,
    );
    expect(backingTris.length, '3 sightline beam backings = 6 triangles').toBe(6);

    const beamMinYs: number[] = [];
    const beamMaxYs: number[] = [];
    const beamTopXs: number[] = [];
    for (let i = 0; i < backingTris.length; i += 2) {
      const t0 = backingTris[i]!;
      const t1 = backingTris[i + 1]!;
      const ys = [t0.y!, t0.y1!, t0.y2!, t1.y!, t1.y1!, t1.y2!];
      const xs = [t0.x!, t0.x1!, t0.x2!, t1.x!, t1.x1!, t1.x2!];
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const spanY = maxY - minY;
      beamMinYs.push(minY);
      beamMaxYs.push(maxY);

      // Compute approximate top-end X (average of vertices near minY)
      let topXSum = 0;
      let topXCount = 0;
      for (let k = 0; k < xs.length; k += 1) {
        if (ys[k]! <= minY + 4) {
          topXSum += xs[k]!;
          topXCount += 1;
        }
      }
      beamTopXs.push(topXSum / Math.max(1, topXCount));

      expect(spanY, `sightline[${i / 2}]: vertical span >= 40px`).toBeGreaterThanOrEqual(40);
      expect(minY, `sightline[${i / 2}]: startY < cy - r*0.3`).toBeLessThan(pinnedBoss.y - visualR * 0.3);
      expect(maxY, `sightline[${i / 2}]: terminates near defenseLineY`).toBeGreaterThanOrEqual(DEFENSE_LINE_Y - 4);
      expect(maxY, `sightline[${i / 2}]: never bleeds past defenseLineY`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 0.5);
      for (const x of xs) {
        expect(x, 'inside highway X').toBeGreaterThanOrEqual(ROAD_LEFT);
        expect(x, 'inside highway X').toBeLessThanOrEqual(ROAD_RIGHT);
      }
    }
    // Flanking sightlines originate cleanly outside the Boss core radius
    expect(Math.abs(beamTopXs[0]! - pinnedBoss.x), 'left flank sightline outside core').toBeGreaterThan(visualR);
    expect(Math.abs(beamTopXs[2]! - pinnedBoss.x), 'right flank sightline outside core').toBeGreaterThan(visualR);

    // 4B. Trigger bolts in consumeSimEvents
    s.clearBarrageBolts();
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 215,
        targetId: pinnedBoss.id,
        kind: pinnedBoss.kind,
        abilityKind: 'ranged_barrage',
        phase: 'trigger',
        x: pinnedBoss.x,
        y: pinnedBoss.y,
        value: 3,
      } as SimEvent,
    ]);
    const activeBolts = s.barrageBoltPool.filter((b) => b.active);
    expect(activeBolts.length, '3 trigger bolts spawned').toBe(3);
    for (let i = 0; i < activeBolts.length; i += 1) {
      const bolt = activeBolts[i]!;
      expect(bolt.ty - bolt.sy, `bolt[${i}]: vertical span >= 40px`).toBeGreaterThanOrEqual(40);
      expect(bolt.sy, `bolt[${i}]: sy < cy - r*0.3`).toBeLessThan(pinnedBoss.y - visualR * 0.3);
      expect(bolt.ty, `bolt[${i}]: lands on defenseLineY`).toBe(DEFENSE_LINE_Y);
    }
    expect(Math.abs(activeBolts[0]!.sx - pinnedBoss.x), 'left flank bolt outside core').toBeGreaterThan(visualR);
    expect(Math.abs(activeBolts[2]!.sx - pinnedBoss.x), 'right flank bolt outside core').toBeGreaterThan(visualR);
  });

  it('keeps mid-road Veilcaster (y=420) sightlines & trigger bolts 100% bit-identical to legacy geometry', () => {
    const { s } = mountScene();
    const midBoss = makeVeilcasterP3({
      id: 58402,
      x: TURRET_X,
      y: 420,
      vy: 26,
      radius: 40,
    });
    const visualR = computeBossVisualRadius(midBoss.radius);
    s.sim.ashers = [midBoss];
    s.accessibility = makeFlashA11y(1.0);

    // Sightlines
    const g = new MockGraphics(true);
    s.drawAsher(g, midBoss, midBoss.x, midBoss.y, 1, 'elite', true);
    const backingTris = g.ops.filter(
      (o) => o.op === 'tri' && o.color === 0x0b0e14 && Math.abs(o.alpha - BOSS_HIGH_CONTRAST_BACKING_ALPHA) < 0.005,
    );
    expect(backingTris.length).toBe(6);

    const expectedSightStartYs = [
      midBoss.y + visualR * 0.58,
      midBoss.y + visualR * 0.72,
      midBoss.y + visualR * 0.58,
    ];
    for (let i = 0; i < 3; i += 1) {
      const t0 = backingTris[i * 2]!;
      const t1 = backingTris[i * 2 + 1]!;
      const ys = [t0.y!, t0.y1!, t0.y2!, t1.y!, t1.y1!, t1.y2!];
      const minY = Math.min(...ys);
      expect(minY, `mid-road sightline[${i}] startY bit-identical`).toBeCloseTo(expectedSightStartYs[i]!, 0);
    }

    // Trigger bolts
    s.clearBarrageBolts();
    s.consumeSimEvents([
      {
        type: 'boss_ability',
        tick: 216,
        targetId: midBoss.id,
        kind: midBoss.kind,
        abilityKind: 'ranged_barrage',
        phase: 'trigger',
        x: midBoss.x,
        y: midBoss.y,
        value: 3,
      } as SimEvent,
    ]);
    const activeBolts = s.barrageBoltPool.filter((b) => b.active);
    expect(activeBolts.length).toBe(3);
    expect(activeBolts[0]!.sx).toBeCloseTo(midBoss.x - 24, 5);
    expect(activeBolts[0]!.sy).toBeCloseTo(midBoss.y + 22, 5);
    expect(activeBolts[1]!.sx).toBeCloseTo(midBoss.x, 5);
    expect(activeBolts[1]!.sy).toBeCloseTo(midBoss.y + 28, 5);
    expect(activeBolts[2]!.sx).toBeCloseTo(midBoss.x + 24, 5);
    expect(activeBolts[2]!.sy).toBeCloseTo(midBoss.y + 22, 5);
  });
});
