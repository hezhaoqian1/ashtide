import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BossPresentationController,
  DEFAULT_ACCESSIBILITY,
  WARNING_STEADY_ALPHA,
  type BossPendingSpawnInput,
  type BossPresentationInput,
  type BossSnapshot,
  type ClimaxVictoryOutroController,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  HIGHWAY_LANES,
  ROAD_RIGHT,
  TURRET_X,
  computeTidebringerChargeInterruptThreshold,
  createSimState,
  getActiveTidebringerRuleOverride,
  makeWardenSpec,
  stepSim,
  transitionTidebringerPhase,
  type Asher,
  type BossAbilityEvent,
  type SimEvent,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';
import {
  ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO,
  BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO,
  maybeTriggerTidebringerChargeInterrupt,
} from '../src/sim/tidebringer.ts';
import { BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO } from '../src/sim/tide.ts';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import type { TidebringerRuleOverride } from '../src/data/types.ts';

// ---------------------------------------------------------------------------
// Minimal Headless Phaser Mock (tracks consecutive identical fillStyle calls)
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
  lineWidth?: number;
}

interface FillStyleCall {
  color: number;
  alpha: number;
  opIndex: number;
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
    public fillStyleCalls: FillStyleCall[] = [];
    public redundantFillStyleCount = 0;
    public lastFillColor = Number.NaN;
    public lastFillAlpha = Number.NaN;
    public lastLineColor = 0;
    public lastLineAlpha = 1;
    public lastLineWidth = 1;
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
      this.fillStyleCalls = [];
      this.redundantFillStyleCount = 0;
      this.lastFillColor = Number.NaN;
      this.lastFillAlpha = Number.NaN;
      this.strokePathCount = 0;
      this.pendingFillStyle = false;
      this.orphanFillStyleCount = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      if (this.pendingFillStyle) {
        this.orphanFillStyleCount += 1;
      }
      if (
        this.fillStyleCalls.length > 0 &&
        this.lastFillColor === color &&
        Math.abs(this.lastFillAlpha - alpha) < 1e-9
      ) {
        this.redundantFillStyleCount += 1;
      }
      this.fillStyleCalls.push({ color, alpha, opIndex: this.ops.length });
      this.pendingFillStyle = true;
      this.lastFillColor = color;
      this.lastFillAlpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.lastLineWidth = width;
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
        lineWidth: this.lastLineWidth,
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
        lineWidth: this.lastLineWidth,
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

import { AshtideScene } from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface SceneInternals {
  sim: SimState;
  accessibility: { flashEnabled: boolean; flashIntensity: number; reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  climaxVictoryTriggeredThisRun: boolean;
  climaxVictoryOutro: ClimaxVictoryOutroController;
  lastSettlementClimaxVictory: boolean;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  frameAsherOnboardingBottomY: number;
  bossCacheLivingBossCount: number;
  bossCacheAsherIndex: number;
  bossCachePrimaryIndex: number;
  bossCacheSecondaryBoss: Asher | null;
  bossCacheSecondaryIndex: number;
  bossCacheActiveLaw: TidebringerRuleOverride | null;
  bossInputScratch: {
    activeBoss: Asher | null;
    enteringBoss: Asher | null;
    topHudBottomY: number | undefined;
  };
  sweepCalloutTimerMs: number;
  sweepCalloutIsBossPriority: boolean;
  sweepCalloutBossKind: 'interrupt' | 'tether' | 'vent' | null;
  sweepCalloutLabel: { text: string; color: string; visible: boolean; style: Record<string, unknown> };
  worldGfx: InstanceType<typeof MockGraphics>;
  visualTimeMs: number;
  soundEngine: { dispose: () => void };
  consumeSimEvents: (events: readonly SimEvent[], overheatedBeforeTick?: boolean) => boolean;
  renderOverlays: () => void;
  refreshBossCacheNow: () => void;
  isBossCacheValidForCurrentTick: () => boolean;
  syncBossPresentationSnapshot: (dtMs: number, allowWarningHorn: boolean) => void;
  resolveActiveRuleOverrideCached: () => TidebringerRuleOverride | null;
  getCombatOnboardingBannerBottomY: (bossBarVisible: boolean) => number;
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
    passMode?: 'both' | 'backing' | 'core',
  ) => void;
  showBossCounterplayCallout: (
    text: string,
    worldX: number,
    worldY: number,
    colorCss: string,
    durationMs: number,
    bossKind: 'interrupt' | 'tether' | 'vent',
  ) => void;
}

const activeScenes: AshtideScene[] = [];

function mountScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    reducedMotion: false,
  };
  return { scene, s };
}

function makeGrunt(id: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'ash_crawler',
    name: '蠕行灰者',
    archetype: 'crawler',
    x: TURRET_X,
    y: 420,
    vx: 0,
    vy: 50,
    speed: 50,
    radius: 17,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    kbResist: 0,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    formIndex: 1,
    hitFlashMs: 0,
    enraged: false,
    ...overrides,
  };
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 67001,
    kind: 'tidebringer-ashencrown',
    name: '灰冠主宰',
    archetype: 'warden',
    x: TURRET_X,
    y: 320,
    vx: 0,
    vy: 0,
    speed: 30,
    radius: 44,
    hp: 4000,
    maxHp: 7200,
    shield: 400,
    maxShield: 720,
    armor: 4,
    hardness: 0.25,
    kbResist: 0.85,
    contactDamage: 35,
    reward: 220,
    isBoss: true,
    tidebringerId: 'tidebringer-ashencrown',
    formIndex: 1,
    hitFlashMs: 0,
    enraged: false,
    entranceComplete: true,
    ...overrides,
  };
}

function setupPhaseBoss(
  tide: number,
  formIndex: 1 | 2 | 3,
  seed: number,
): { state: SimState; boss: Asher } {
  const tideProvider = (t: number): TideConfig => ({
    tide: t === 1 ? tide : t,
    name: `R67 T${tide} Solo`,
    isBossTide: true,
    intermissionTicks: 0,
    groups: [
      {
        spec: makeWardenSpec(tide),
        count: 1,
        spawnIntervalTicks: 1,
        startDelayTicks: 0,
        laneX: [HIGHWAY_LANES[2]!],
      },
    ],
  });
  const state = createSimState(seed, {
    totalTides: Math.max(20, tide),
    enableUpgrades: false,
    maxHp: 5000,
    tideProvider,
  });
  state.tide = tide;
  stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
  const boss = state.ashers.find((a) => a.isBoss);
  if (!boss) {
    throw new Error(`Expected Tidebringer for tide ${tide}`);
  }
  boss.x = TURRET_X;
  boss.y = 320;
  boss.entranceComplete = true;
  boss.phase1SummonTriggered = true;
  if (formIndex > 1 && boss.tidebringerId !== undefined) {
    const def = TIDEBRINGER_BY_ID[boss.tidebringerId];
    if (def) {
      transitionTidebringerPhase(state, boss, def, def.phases[formIndex - 1]!, [], {
        findBestLateralX: (baseX) => baseX,
        minClearanceToAshers: () => 50,
      });
    }
  }
  return { state, boss };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    try {
      (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
    } catch {
      // ignore teardown quirks in headless tests
    }
    try {
      (sc as unknown as SceneInternals).soundEngine.dispose();
    } catch {
      // ignore
    }
  }
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. [R67 #1 · P0 · Class 2] Endless T40 Climax Outro Latch & tide_clear Reset
// ---------------------------------------------------------------------------

describe('[R67 #1 · P0 · Class 2] Scene Endless T40 Climax Outro Latch & tide_clear Reset', () => {
  it('never latches climaxVictoryTriggeredThisRun on Endless T40/T20 (totalTides > 20), clears stale latch on non-final/Endless tide_clear, and preserves standard T20 Climax Outro', () => {
    const { scene, s } = mountScene();

    // 1A. Endless T40 (totalTides = 45): killing Ashencrown MUST NOT latch climaxVictoryTriggeredThisRun
    s.sim.totalTides = 45;
    s.sim.tide = 40;
    s.sim.phase = 'combat';
    s.climaxVictoryTriggeredThisRun = false;
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 12000,
        targetId: 40001,
        kind: 'tidebringer-ashencrown',
        x: TURRET_X,
        y: 320,
        radius: 44,
        angle: -Math.PI * 0.5,
        overkillDamage: 20,
        isCrit: false,
        isBoss: true,
        isSplit: false,
        reward: 300,
      },
      { type: 'tide_clear', tick: 12000, tide: 40 },
    ]);
    expect(s.climaxVictoryTriggeredThisRun, 'Endless T40 (totalTides=45) kill must NOT latch climax outro').toBe(
      false,
    );

    // Reaching Endless T45 victory must NOT hijack with T20 Climax Outro
    s.sim.tide = 45;
    s.sim.phase = 'victory';
    s.consumeSimEvents([
      {
        type: 'run_end',
        tick: 15000,
        outcome: 'victory',
        finalTide: 45,
        kills: 900,
        score: 88000,
      },
    ]);
    expect(s.climaxVictoryOutro.isHoldingSettlement(), 'Endless T45 victory must NOT hold settlement').toBe(
      false,
    );
    expect(scene.getRunSettlementViewState()?.isClimaxVictory).toBe(false);
    s.renderOverlays();
    expect(s.lastSettlementClimaxVictory).toBe(false);

    // 1B. Endless T20 (totalTides = 45): killing Ashencrown MUST NOT latch climaxVictoryTriggeredThisRun
    s.sim.totalTides = 45;
    s.sim.tide = 20;
    s.sim.phase = 'combat';
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 6000,
        targetId: 20001,
        kind: 'tidebringer-ashencrown',
        x: TURRET_X,
        y: 320,
        radius: 44,
        angle: -Math.PI * 0.5,
        overkillDamage: 12,
        isCrit: false,
        isBoss: true,
        isSplit: false,
        reward: 220,
      },
    ]);
    expect(s.climaxVictoryTriggeredThisRun, 'Endless T20 (totalTides=45) kill must NOT latch climax outro').toBe(
      false,
    );

    // 1C. Stale climaxVictoryTriggeredThisRun is cleared immediately by tide_clear on non-final or Endless tides
    s.sim.totalTides = 45;
    s.sim.tide = 40;
    s.sim.phase = 'combat';
    s.climaxVictoryTriggeredThisRun = true;
    s.consumeSimEvents([{ type: 'tide_clear', tick: 12001, tide: 40 }]);
    expect(s.climaxVictoryTriggeredThisRun, 'Endless T40 tide_clear must clear stale climax latch').toBe(false);

    s.sim.totalTides = 20;
    s.sim.tide = 19;
    s.sim.phase = 'combat';
    s.climaxVictoryTriggeredThisRun = true;
    s.consumeSimEvents([{ type: 'tide_clear', tick: 5900, tide: 19 }]);
    expect(s.climaxVictoryTriggeredThisRun, 'Non-final T19 tide_clear must clear stale climax latch').toBe(false);

    // 1D. Standard T20 (tide = 20, totalTides = 20) AND Endless final-tide T40 (tide = 40, totalTides = 40):
    //     kill + tide_clear + run_end in same tick MUST start Climax Outro!
    for (const finalBossTide of [20, 40] as const) {
      s.sim.totalTides = finalBossTide;
      s.sim.tide = finalBossTide;
      s.sim.phase = 'victory';
      s.climaxVictoryTriggeredThisRun = false;
      s.climaxVictoryOutro.reset();
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 6500 + finalBossTide,
          targetId: 20099 + finalBossTide,
          kind: 'tidebringer-ashencrown',
          x: TURRET_X,
          y: 320,
          radius: 44,
          angle: -Math.PI * 0.5,
          overkillDamage: 15,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 220,
        },
        { type: 'tide_clear', tick: 6500 + finalBossTide, tide: finalBossTide },
        {
          type: 'run_end',
          tick: 6500 + finalBossTide,
          outcome: 'victory',
          finalTide: finalBossTide,
          kills: 400,
          score: 24000,
        },
      ]);
      expect(
        s.climaxVictoryTriggeredThisRun,
        `Final-tide T${finalBossTide} kill + tide_clear preserves climax latch`,
      ).toBe(true);
      expect(
        s.climaxVictoryOutro.isHoldingSettlement(),
        `Final-tide T${finalBossTide} launches Climax Outro`,
      ).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. [R67 #2 · P1 · Class 1] Dual-Boss Pre-Arrival syncAccessibility Taper Snap
// ---------------------------------------------------------------------------

describe('[R67 #2 · P1 · Class 1] Dual-Boss Pre-Arrival syncAccessibility Taper Snap', () => {
  it('preserves pendingWarning walkInTaper=1 in syncAccessibility even when Boss A has entryProgress===1 and Boss B is at ticksUntilSpawn===0', () => {
    const ctrl = new BossPresentationController();
    const bossA: BossSnapshot = {
      id: 7101,
      name: '裂锋重锤',
      tidebringerId: 'tidebringer-breachfang',
      x: 200,
      y: 420,
      radius: 42,
      hp: 3000,
      maxHp: 4000,
      shield: 0,
      maxShield: 0,
      formIndex: 1,
      entranceComplete: true,
    };
    const pendingBossB: BossPendingSpawnInput = {
      spawnAtTick: 300,
      laneX: 340,
      spec: {
        name: '幕蚀织者',
        isBoss: true,
        tidebringerId: 'tidebringer-veilcaster',
      },
    };
    const input: BossPresentationInput = {
      tide: 25,
      tideTick: 300, // ticksUntilSpawn === 0 -> warningProgress === 1 while pendingWarning === true
      visualTimeMs: 5000,
      roadLeft: 54,
      roadRight: 486,
      pendingSpawns: [pendingBossB],
      activeBoss: bossA,
      enteringBoss: null,
    };

    const updated = ctrl.update(input, 16.67, {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    expect(updated.walkIn.entryProgress).toBe(1);
    expect(updated.warning.warningActive).toBe(true);
    expect(updated.warning.ticksUntilSpawn).toBe(0);
    expect(updated.warning.warningProgress).toBe(1);
    expect(updated.warning.edgePulseAlpha).toBeGreaterThan(0.15);

    // Toggling accessibility to Flash-OFF / reduced-motion MUST keep walkInTaper = 1 (steady 0.55), NOT snap to 0!
    const syncedSteady = ctrl.syncAccessibility({
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    });
    expect(
      syncedSteady.warning.edgePulseAlpha,
      'syncAccessibility Flash-OFF during Dual-Boss pendingWarning ticksUntilSpawn=0 must stay WARNING_STEADY_ALPHA (0.55)',
    ).toBeCloseTo(WARNING_STEADY_ALPHA, 6);

    const syncedFlashOn = ctrl.syncAccessibility({
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    expect(
      syncedFlashOn.warning.edgePulseAlpha,
      'syncAccessibility Flash-ON during Dual-Boss pendingWarning ticksUntilSpawn=0 must stay > 0.15',
    ).toBeGreaterThan(0.15);

    // Genuine walk-in taper (pendingWarning = false, Boss B walking in near entryProgress ~0.825) still tapers cleanly
    const enteringBossB: BossSnapshot = {
      id: 7102,
      name: '幕蚀织者',
      tidebringerId: 'tidebringer-veilcaster',
      x: 340,
      y: 120,
      radius: 40,
      hp: 3000,
      maxHp: 3000,
      shield: 300,
      maxShield: 300,
      formIndex: 1,
      entranceComplete: false,
    };
    const walkInUpdate = ctrl.update(
      {
        ...input,
        tideTick: 301,
        pendingSpawns: [],
        activeBoss: bossA,
        enteringBoss: enteringBossB,
      },
      16.67,
      { flashEnabled: false, flashIntensity: 0, reducedMotion: false },
    );
    expect(walkInUpdate.warning.warningActive).toBe(true);
    const expectedTaperAlpha = walkInUpdate.warning.edgePulseAlpha;
    const syncedWalkIn = ctrl.syncAccessibility({
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    });
    expect(syncedWalkIn.warning.edgePulseAlpha).toBeCloseTo(expectedTaperAlpha, 6);

    // Reset + !warningActive both leave lastWarningWalkInTaper clean (1)
    ctrl.reset();
    const afterReset = ctrl.update(input, 16.67, {
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    });
    expect(afterReset.warning.edgePulseAlpha).toBeCloseTo(WARNING_STEADY_ALPHA, 6);
  });
});

// ---------------------------------------------------------------------------
// 3. [R67 #5 · P1 · Class 2/5] Charge-Interrupt Spillover Smooth Effort Ramp
// ---------------------------------------------------------------------------

describe('[R67 #5 · P1 · Class 2/5] Continuous Charge-Interrupt Spillover Effort Ramp (Zero Step Cliff)', () => {
  it('eliminates +881 HP step cliff at d=323->324 (S_0=65) on T20 P3 & Endless T40 lunge_surge, preserves S_0=64->65 continuity and R41-F1 anti-exploit', () => {
    const runT20P3Lunge = (
      prevShield: number,
      dmg: number,
      seedOffset: number,
    ): { hpBackfire: number; counterplayBreak: boolean | undefined } => {
      const { state, boss } = setupPhaseBoss(20, 3, 67300 + seedOffset);
      boss.hp = 2000;
      boss.maxShield = 864;
      boss.shield = 0;
      boss.telegraphKind = 'lunge_surge';
      boss.telegraphTicksLeft = 40;
      boss.telegraphTotalTicks = 75;
      boss.telegraphDamageTaken = 0;
      boss.telegraphShieldDamageTaken = 0;
      const evs: SimEvent[] = [];
      const interrupted = maybeTriggerTidebringerChargeInterrupt(state, boss, prevShield, dmg, evs);
      expect(interrupted, `T20 P3 S_0=${prevShield} d=${dmg} should interrupt`).toBe(true);
      const intrEv = evs[0] as BossAbilityEvent;
      return {
        hpBackfire: 2000 - boss.hp,
        counterplayBreak: intrEv.counterplayBreak,
      };
    };

    // 3A. Sweep S_0 = 65 across d = 65..340: zero step cliff, monotonic, R41-F1 <= 162 -> 0 HP
    const targetShield = Math.round(864 * ASHENCROWN_LUNGE_INTERRUPT_SHIELD_BACKFIRE_RATIO); // 518
    expect(targetShield).toBe(518);
    expect(ASHENCROWN_LUNGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO).toBe(0.14);

    let prevHpBackfire = 0;
    let maxStepDelta = 0;
    for (let d = 65; d <= 340; d += 1) {
      const res = runT20P3Lunge(65, d, d);
      if (d <= 162) {
        expect(res.hpBackfire, `T20 P3 S_0=65 d=${d} <= rampStart(162) must yield 0 HP`).toBe(0);
        expect(res.counterplayBreak).toBeUndefined();
      }
      expect(res.hpBackfire, `T20 P3 S_0=65 monotonic at d=${d}`).toBeGreaterThanOrEqual(prevHpBackfire);
      const stepDelta = res.hpBackfire - prevHpBackfire;
      if (stepDelta > maxStepDelta) maxStepDelta = stepDelta;
      prevHpBackfire = res.hpBackfire;
    }
    const at323 = runT20P3Lunge(65, 323, 9323);
    const at324 = runT20P3Lunge(65, 324, 9324);
    expect(at324.hpBackfire - at323.hpBackfire, 'T20 P3 d=323->324 delta <= 6 HP').toBeLessThanOrEqual(6);
    expect(maxStepDelta, 'T20 P3 max +1 dmg delta across d=65..340 <= 6 HP').toBeLessThanOrEqual(6);
    expect(at324.hpBackfire).toBe(Math.round(7200 * 0.14 * ((518 - 65) / 518)));

    // 3B. Continuous across S_0 = 64 -> 65 at d = 324
    const s64At324 = runT20P3Lunge(64, 324, 9640);
    expect(Math.abs(s64At324.hpBackfire - at324.hpBackfire), 'S_0=64->65 at d=324 delta <= 2 HP').toBeLessThanOrEqual(
      2,
    );

    // 3C. Endless T40 Ashencrown P3 lunge_surge continuity at d = threshold - 1 -> threshold
    {
      const probe = setupPhaseBoss(40, 3, 67400);
      const thresholdT40 = computeTidebringerChargeInterruptThreshold(probe.boss.maxHp, 0.045, true, 40);
      const s0 = Math.ceil(Math.max(10, thresholdT40 * 0.2));
      const runT40 = (dmg: number): number => {
        const { state, boss } = setupPhaseBoss(40, 3, 67400 + dmg);
        const startHp = Math.max(5000, Math.round(boss.maxHp * 0.25));
        boss.hp = startHp;
        boss.shield = 0;
        boss.telegraphKind = 'lunge_surge';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 75;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, s0, dmg, evs)).toBe(true);
        return startHp - boss.hp;
      };
      const below = runT40(Math.floor(thresholdT40) - 1);
      const atThresh = runT40(Math.ceil(thresholdT40));
      const maxExpectedPerDmg = Math.ceil((probe.boss.maxHp * 0.14) / (thresholdT40 * 0.5)) + 3;
      expect(
        atThresh - below,
        `Endless T40 P3 d=${Math.floor(thresholdT40) - 1}->${Math.ceil(thresholdT40)} smooth ramp (no step cliff)`,
      ).toBeLessThanOrEqual(maxExpectedPerDmg);
      expect(below).toBeGreaterThan(0);
    }

    // 3D. T20 Ashencrown P2 ranged_barrage: R41-F1 preserved (S_0=44, d=47 -> 0 HP) AND zero cliff at d=215->216
    {
      const runT20P2Barrage = (
        prevShield: number,
        dmg: number,
        seedOffset: number,
      ): { hpBackfire: number; counterplayBreak: boolean | undefined } => {
        const { state, boss } = setupPhaseBoss(20, 2, 67500 + seedOffset);
        boss.hp = 4000;
        boss.maxShield = 720;
        boss.shield = 0;
        boss.telegraphKind = 'ranged_barrage';
        boss.telegraphTicksLeft = 40;
        boss.telegraphTotalTicks = 90;
        boss.telegraphDamageTaken = 0;
        boss.telegraphShieldDamageTaken = 0;
        const evs: SimEvent[] = [];
        expect(maybeTriggerTidebringerChargeInterrupt(state, boss, prevShield, dmg, evs)).toBe(true);
        return {
          hpBackfire: 4000 - boss.hp,
          counterplayBreak: (evs[0] as BossAbilityEvent).counterplayBreak,
        };
      };

      // R41-F1: prevShield = 44, d = 47 (< rampStart = 108) -> 0 HP & counterplayBreak = undefined
      const r41 = runT20P2Barrage(44, 47, 1);
      expect(r41.hpBackfire, 'R41-F1: prevShield=44, d=47 must grant 0 bare-core HP').toBe(0);
      expect(r41.counterplayBreak, 'R41-F1: prevShield=44, d=47 must omit counterplayBreak').toBeUndefined();

      // Smooth ramp across d = 215 -> 216 (zero +201 HP step cliff)
      const p2At215 = runT20P2Barrage(44, 215, 215);
      const p2At216 = runT20P2Barrage(44, 216, 216);
      const targetBarrageShield = Math.round(720 * BARRAGE_INTERRUPT_SHIELD_BACKFIRE_RATIO); // 216
      expect(p2At216.hpBackfire).toBe(
        Math.round(7200 * BARRAGE_INTERRUPT_BARE_CORE_HP_BACKFIRE_RATIO * ((targetBarrageShield - 44) / targetBarrageShield)),
      );
      expect(p2At216.hpBackfire - p2At215.hpBackfire, 'T20 P2 barrage d=215->216 delta <= 3 HP').toBeLessThanOrEqual(
        3,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// 4. [R67 #6 · P2 · Class 4] Dual-Boss 60Hz Cached Active Law & Secondary Boss Validation
// ---------------------------------------------------------------------------

describe('[R67 #6 · P2 · Class 4] Dual-Boss 60Hz Cached Active Law & Secondary Boss Validation', () => {
  it('caches secondary Boss & activeLaw in O(1) without scanning all ashers, and invalidates immediately on secondary Boss hp/index/formIndex/entering mutation', () => {
    const { s } = mountScene();
    s.sim.tide = 25;
    s.sim.tick = 1200;
    s.sim.phase = 'combat';

    const bossA = makeBoss({
      id: 67601,
      kind: 'tidebringer-ironspine',
      name: '铁脊碾城者',
      tidebringerId: 'tidebringer-ironspine', // no global ruleOverride
      formIndex: 1,
      x: 200,
      y: 340,
      hp: 1500,
      maxHp: 2000,
      entranceComplete: true,
    });
    const bossB = makeBoss({
      id: 67602,
      kind: 'tidebringer-ashencrown',
      name: '灰冠主宰',
      tidebringerId: 'tidebringer-ashencrown',
      formIndex: 1, // P1 has ruleOverride (heat_flare_tax / furnace rule)
      x: 340,
      y: 360,
      hp: 4000,
      maxHp: 7200,
      entranceComplete: true,
    });

    const rawAshers: Asher[] = [];
    for (let i = 0; i < 60; i += 1) rawAshers.push(makeGrunt(1000 + i));
    rawAshers.push(bossA); // index 60
    for (let i = 0; i < 60; i += 1) rawAshers.push(makeGrunt(2000 + i));
    rawAshers.push(bossB); // index 121
    for (let i = 0; i < 60; i += 1) rawAshers.push(makeGrunt(3000 + i));

    let elementReads = 0;
    const countedAshers = new Proxy(rawAshers, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && /^\d+$/.test(prop)) {
          elementReads += 1;
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    s.sim.ashers = countedAshers;

    // 4A. Populate cache once -> matches getActiveTidebringerRuleOverride(sim)
    s.refreshBossCacheNow();
    const expectedP1Law = getActiveTidebringerRuleOverride({ ashers: rawAshers });
    expect(expectedP1Law).not.toBeNull();
    expect(s.bossCacheLivingBossCount).toBe(2);
    expect(s.bossCacheAsherIndex).toBe(-1); // R37-1 multi-boss contract preserved
    expect(s.bossCachePrimaryIndex).toBe(60);
    expect(s.bossCacheSecondaryBoss).toBe(bossB);
    expect(s.bossCacheSecondaryIndex).toBe(121);
    expect(s.bossCacheActiveLaw).toBe(expectedP1Law);
    expect(s.isBossCacheValidForCurrentTick()).toBe(true);

    // 4B. 60Hz Dual-Boss syncBossPresentationSnapshot MUST be O(1) (no O(N) full-array scan of 182 ashers!)
    elementReads = 0;
    s.syncBossPresentationSnapshot(16.67, false);
    expect(
      elementReads,
      'Dual-Boss cached syncBossPresentationSnapshot must be O(1) (<= 6 index reads, not O(N)=182)',
    ).toBeLessThanOrEqual(6);
    expect(s.bossInputScratch.topHudBottomY).toBe(130);
    expect(s.resolveActiveRuleOverrideCached()).toBe(expectedP1Law);

    // 4C. Secondary Boss phase shift (formIndex 1 -> 2) on same tick MUST invalidate cache & pick up P2 law
    bossB.formIndex = 2;
    expect(s.isBossCacheValidForCurrentTick(), 'secondary Boss formIndex mutation invalidates cache').toBe(false);
    const expectedP2Law = getActiveTidebringerRuleOverride({ ashers: rawAshers });
    expect(expectedP2Law).not.toBe(expectedP1Law);
    s.syncBossPresentationSnapshot(16.67, false);
    expect(s.bossCacheActiveLaw).toBe(expectedP2Law);
    expect(s.isBossCacheValidForCurrentTick()).toBe(true);

    // 4D. Secondary Boss entering flip on same tick MUST invalidate cache
    bossB.entranceComplete = false;
    bossB.y = 40;
    expect(s.isBossCacheValidForCurrentTick(), 'secondary Boss entering mutation invalidates cache').toBe(false);
    s.syncBossPresentationSnapshot(16.67, false);
    expect(s.bossCacheActiveLaw).toBeNull();
    bossB.entranceComplete = true;
    bossB.y = 360;
    expect(s.isBossCacheValidForCurrentTick(), 'secondary Boss arrival mutation invalidates cache').toBe(false);
    s.syncBossPresentationSnapshot(16.67, false);
    expect(s.bossCacheActiveLaw).toBe(expectedP2Law);

    // 4E. Secondary Boss death (hp = 0) on same tick MUST invalidate cache
    bossB.hp = 0;
    expect(s.isBossCacheValidForCurrentTick(), 'secondary Boss hp<=0 invalidates cache').toBe(false);
    s.syncBossPresentationSnapshot(16.67, false);
    expect(s.bossCacheLivingBossCount).toBe(1);
    expect(s.bossCacheSecondaryBoss).toBeNull();
    expect(s.bossCacheSecondaryIndex).toBe(-1);
    expect(s.bossCacheActiveLaw).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 5. [@tide-ashlings 14:04 · P2 · Class 3] drawBossGroundLayer Onboarding Clip & tickStyled Fix
// ---------------------------------------------------------------------------

describe('[@tide-ashlings 14:04 · P2 · Class 3] drawBossGroundLayer Onboarding Clip & tickStyled Fix', () => {
  it('clips groundClip & auraClip strictly below onboardingBottom + 2 and emits zero duplicate fillStyle when right aura tick clips against road wall', () => {
    const { s } = mountScene();
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = false;

    // 5A. Combat onboarding banner active at bottom Y = 166 -> minY >= 168 (zero bleed onto banner)
    const auraBoss = makeBoss({
      id: 67701,
      x: TURRET_X,
      y: 205,
      escortAuraRadius: 110,
      escortDamageReduction: 0.25,
      shieldTetherReduction: 0.3,
      activeTetherCount: 1,
      shieldTetherMaxLinks: 2,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 40,
      telegraphTotalTicks: 75,
      entranceComplete: true,
    });
    const escort = makeGrunt(67702, {
      x: TURRET_X + 45,
      y: 135,
      summonerBossId: auraBoss.id,
    });
    s.sim.ashers = [auraBoss, escort];

    // Sub-case 5A-1: frameAsherOnboardingBottomY explicitly populated (166)
    s.frameAsherOnboardingBottomY = 166;
    const gClip = new MockGraphics(true);
    s.drawBossGroundLayer(gClip, auraBoss, auraBoss.x, auraBoss.y, true, 1, 0, 0, [escort], 'both');
    expect(gClip.ops.length).toBeGreaterThan(0);
    for (const op of gClip.ops) {
      if (op.op === 'rect' && op.y !== undefined) {
        expect(op.y, 'ground rect must not bleed above onboardingBottom + 2 (168)').toBeGreaterThanOrEqual(
          168 - 1e-3,
        );
      } else if (op.op === 'tri') {
        expect(op.y!, 'ground tri v0 must not bleed above 168').toBeGreaterThanOrEqual(168 - 1e-3);
        expect(op.y1!, 'ground tri v1 must not bleed above 168').toBeGreaterThanOrEqual(168 - 1e-3);
        expect(op.y2!, 'ground tri v2 must not bleed above 168').toBeGreaterThanOrEqual(168 - 1e-3);
      }
    }

    // Sub-case 5A-2: fallback when frameAsherOnboardingBottomY === -1 calls getCombatOnboardingBannerBottomY
    s.frameAsherOnboardingBottomY = -1;
    vi.spyOn(s, 'getCombatOnboardingBannerBottomY').mockReturnValue(172);
    const gFallback = new MockGraphics(true);
    s.drawBossGroundLayer(gFallback, auraBoss, auraBoss.x, auraBoss.y, true, 1, 0, 0, [escort], 'both');
    expect(gFallback.ops.length).toBeGreaterThan(0);
    for (const op of gFallback.ops) {
      if (op.op === 'rect' && op.y !== undefined) {
        expect(op.y, 'fallback onboarding clip rect >= 174').toBeGreaterThanOrEqual(174 - 1e-3);
      } else if (op.op === 'tri') {
        expect(op.y!).toBeGreaterThanOrEqual(174 - 1e-3);
        expect(op.y1!).toBeGreaterThanOrEqual(174 - 1e-3);
        expect(op.y2!).toBeGreaterThanOrEqual(174 - 1e-3);
      }
    }

    // 5B. Right-wall clipped aura tick: Pass-2 ('core') MUST NOT emit a duplicate identical fillStyle
    s.frameAsherOnboardingBottomY = 0;
    const rightWallBoss = makeBoss({
      id: 67703,
      x: ROAD_RIGHT - 12, // lx draws inside road, rx = ROAD_RIGHT + 78 clips completely out, ty & by draw!
      y: 380,
      escortAuraRadius: 90,
      escortDamageReduction: 0.25,
      entranceComplete: true,
    });
    const gTicks = new MockGraphics(true);
    s.drawBossGroundLayer(gTicks, rightWallBoss, rightWallBoss.x, rightWallBoss.y, true, 1, 0, 0, [], 'core');
    const tickRects = gTicks.ops.filter((o) => o.op === 'rect');
    expect(tickRects.length, 'lx, ty, by ticks all draw while rx clips out').toBe(3);
    expect(
      gTicks.redundantFillStyleCount,
      'clipped right-wall aura tick must emit ZERO redundant identical fillStyle calls',
    ).toBe(0);
    expect(gTicks.orphanFillStyleCount).toBe(0);

    // 5C. [@tide-core R121b-5] Breachfang P3 lunge_surge near wall/clip boundary emits zero redundant fillStyle across backStyled/railStyled/termStyled
    const lungeWallBoss = makeBoss({
      id: 67704,
      kind: 'tidebringer-breachfang',
      name: '裂锋重锤',
      tidebringerId: 'tidebringer-breachfang',
      formIndex: 3,
      x: ROAD_RIGHT - 4,
      y: DEFENSE_LINE_Y - 30,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 20,
      telegraphTotalTicks: 60,
      entranceComplete: true,
    });
    const gLungeBack = new MockGraphics(true);
    s.drawBossGroundLayer(gLungeBack, lungeWallBoss, lungeWallBoss.x, lungeWallBoss.y, true, 1, 0, 0, [], 'backing');
    expect(gLungeBack.redundantFillStyleCount, 'lunge_surge backing emits 0 redundant fillStyle').toBe(0);
    expect(gLungeBack.orphanFillStyleCount).toBe(0);
    const gLungeCore = new MockGraphics(true);
    s.drawBossGroundLayer(gLungeCore, lungeWallBoss, lungeWallBoss.x, lungeWallBoss.y, true, 1, 0, 0, [], 'core');
    expect(gLungeCore.redundantFillStyleCount, 'lunge_surge core emits 0 redundant fillStyle').toBe(0);
    expect(gLungeCore.orphanFillStyleCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 6. [R67 Low-sev · P2 · Class 2] handleReducedMotionChange 'vent' Callout Sync
// ---------------------------------------------------------------------------

describe('[R67 Low-sev · P2 · Class 2] handleReducedMotionChange vent Callout Color Sync', () => {
  it('immediately resyncs active vent sweepCalloutLabel color on live prefers-reduced-motion media query change', () => {
    let mediaMatches = false;
    const changeListeners: Array<(ev?: { readonly matches?: boolean }) => void> = [];
    const originalWindow = globalThis.window;
    const mockMediaQuery = {
      get matches() {
        return mediaMatches;
      },
      addEventListener: (_ev: string, fn: (ev?: { readonly matches?: boolean }) => void) => {
        changeListeners.push(fn);
      },
      removeEventListener: (_ev: string, fn: (ev?: { readonly matches?: boolean }) => void) => {
        const idx = changeListeners.indexOf(fn);
        if (idx >= 0) changeListeners.splice(idx, 1);
      },
    };
    const mockWin = Object.assign(Object.create(originalWindow ?? {}), {
      matchMedia: () => mockMediaQuery,
    });
    vi.stubGlobal('window', mockWin);

    try {
      const { s } = mountScene();
      expect(changeListeners.length).toBeGreaterThan(0);

      // Show active 'vent' boss counterplay callout under Flash-ON 100%, reducedMotion=false
      s.accessibility.flashEnabled = true;
      s.accessibility.flashIntensity = 1;
      s.showBossCounterplayCallout('停火泄压 -12', TURRET_X, 500, '#7dd3fc', 880, 'vent');
      expect(s.sweepCalloutTimerMs).toBeGreaterThan(0);
      expect(s.sweepCalloutBossKind).toBe('vent');
      expect(s.sweepCalloutLabel.visible).toBe(true);
      expect(s.sweepCalloutLabel.color).toBe('#7dd3fc');

      // Flip prefers-reduced-motion false -> true: MUST immediately sync vent color to steady '#9ccce3'
      mediaMatches = true;
      for (const fn of [...changeListeners]) fn({ matches: true });
      expect(s.sweepCalloutLabel.color, 'reduced-motion=true immediately clamps vent callout to #9ccce3').toBe(
        '#9ccce3',
      );

      // Flip prefers-reduced-motion true -> false (Flash-ON 100%): MUST immediately restore '#7dd3fc'
      mediaMatches = false;
      for (const fn of [...changeListeners]) fn({ matches: false });
      expect(s.sweepCalloutLabel.color, 'reduced-motion=false restores vent callout to #7dd3fc').toBe('#7dd3fc');

      // Flip with Flash-OFF: stays steady '#9ccce3'
      s.accessibility.flashEnabled = false;
      mediaMatches = true;
      for (const fn of [...changeListeners]) fn({ matches: true });
      expect(s.sweepCalloutLabel.color).toBe('#9ccce3');
      mediaMatches = false;
      for (const fn of [...changeListeners]) fn({ matches: false });
      expect(s.sweepCalloutLabel.color, 'Flash-OFF keeps vent callout steady #9ccce3 when rm returns false').toBe(
        '#9ccce3',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
