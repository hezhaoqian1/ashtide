import { describe, expect, it, vi } from 'vitest';
import {
  BOSS_FIXED_DT_MS,
  BossPresentationController,
  WARNING_CORRIDOR_FLASH_COLOR,
  WARNING_CORRIDOR_STEADY_COLOR,
  WARNING_EDGE_FLASH_COLOR,
  WARNING_EDGE_STEADY_COLOR,
  getBossFormVisualProfile,
  type BossPendingSpawnInput,
  type BossPresentationInput,
  type BossSnapshot,
} from '../src/render/bossPresentation.ts';
import {
  TOP_ENGAGE_Y,
  computeTidebringerChargeInterruptThreshold,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

interface DrawTri {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
  alpha: number;
}

const { MockSceneBase, MockGraphics } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();
    public on(ev: string, fn: Listener): this {
      let set = this.map.get(ev);
      if (!set) {
        set = new Set();
        this.map.set(ev, set);
      }
      set.add(fn);
      return this;
    }
    public once(ev: string, fn: Listener): this {
      const wrapped: Listener = (...args: unknown[]) => {
        this.off(ev, wrapped);
        fn(...args);
      };
      return this.on(ev, wrapped);
    }
    public off(ev: string, fn?: Listener): this {
      if (!fn) {
        this.map.delete(ev);
      } else {
        this.map.get(ev)?.delete(fn);
      }
      return this;
    }
    public emit(ev: string, ...args: unknown[]): void {
      const set = this.map.get(ev);
      if (!set) return;
      for (const fn of [...set]) fn(...args);
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class MockText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 72;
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

  class MockGraphics {
    public tris: DrawTri[] = [];
    public lastFillColor = 0;
    public lastFillAlpha = 1;
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.tris = [];
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.lastFillColor = color;
      this.lastFillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.tris.push({
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.lastFillColor,
        alpha: this.lastFillAlpha,
      });
      return this;
    }
    public arc(): this { return this; }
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
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    };
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll(x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new MockGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
      image: () => new StubImage(),
    };
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) k.isDown = false;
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
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface SceneInternals {
  sim: SimState;
  worldGfx: InstanceType<typeof MockGraphics>;
  bossPresentation: BossPresentationController;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  climaxVictoryTriggeredThisRun: boolean;
  lastSettlementClimaxVictory: boolean;
  climaxVictoryOutro: { isHoldingSettlement: () => boolean };
  sweepCalloutLabel: { text: string; setText: (t: string) => void; setVisible: (v: boolean) => void };
  sweepCalloutBossKind: string | null;
  particles: Array<{ active: boolean }>;
  impactRings: Array<{ active: boolean }>;
  blastBands: Array<{ active: boolean }>;
  chainSweeps: Array<{ active: boolean }>;
  soundEngine: {
    dispose: () => void;
    playHeatVent: (isKillVent?: boolean) => boolean;
    playBossAbility: (
      abilityKind: string,
      phase: string,
      value?: number,
      backfireShieldDamage?: number,
      counterplayBreak?: boolean,
    ) => void;
  };
  capturePreStepAsherSnapshots: () => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  drawAsher: (
    g: InstanceType<typeof MockGraphics>,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'elite' | 'full' | 'swarm_lod',
  ) => void;
  renderOverlays: () => void;
  resolveBossTelegraphInterruptRatio: (asher: Asher) => number;
  isMeaningfulBarrageBackfireShield: (asher: Asher) => boolean;
}

function createTestScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.create();
  return { scene, s: scene as unknown as SceneInternals };
}

function makePending(
  spawnAtTick: number,
  tidebringerId: 'tidebringer-ironspine' | 'tidebringer-ashencrown' = 'tidebringer-ironspine',
): BossPendingSpawnInput {
  return {
    spawnAtTick,
    laneX: 270,
    spec: {
      isBoss: true,
      name: tidebringerId === 'tidebringer-ashencrown' ? '终烬执潮者' : '铁脊执潮者',
      tidebringerId,
    },
  };
}

function makePresInput(overrides: Partial<BossPresentationInput> = {}): BossPresentationInput {
  return {
    tide: 5,
    tideTick: 60,
    pendingSpawns: [],
    activeBoss: null,
    ...overrides,
  };
}

function makeBossSnap(overrides: Partial<BossSnapshot> = {}): BossSnapshot {
  return {
    id: 7001,
    name: '铁脊执潮者',
    tidebringerId: 'tidebringer-ironspine',
    x: 270,
    y: -44,
    radius: 44,
    hp: 560,
    maxHp: 560,
    shield: 157,
    maxShield: 157,
    formIndex: 1,
    entranceComplete: false,
    ...overrides,
  };
}

function makeBossAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 8001,
    kind: 'tidebringer-ironspine',
    tidebringerId: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    archetype: 'warden',
    x: 270,
    y: 96,
    vx: 0,
    vy: 30,
    speed: 30,
    radius: 38,
    hp: 560,
    maxHp: 560,
    shield: 150,
    maxShield: 150,
    armor: 0,
    hardness: 0.7,
    contactDamage: 30,
    reward: 65,
    isBoss: true,
    formIndex: 1,
    hitFlashMs: 0,
    entranceComplete: false,
    ...overrides,
  };
}

describe('Commit #89M1-CriticalBossGuards', () => {
  it('1. [R65-#3] prevents 1-tick Boss Warning blackout & double horn on exact tideTick === spawnAtTick boundary', () => {
    for (const tc of [
      { tide: 5, spawnAtTick: 180, lead: 120, id: 'tidebringer-ironspine' as const },
      { tide: 20, spawnAtTick: 90, lead: 90, id: 'tidebringer-ashencrown' as const },
    ]) {
      const ctrl = new BossPresentationController();
      const pending = [makePending(tc.spawnAtTick, tc.id)];

      const start = ctrl.update(
        makePresInput({ tide: tc.tide, tideTick: tc.spawnAtTick - tc.lead, pendingSpawns: pending }),
        BOSS_FIXED_DT_MS,
      );
      expect(start.warning.warningActive).toBe(true);
      expect(start.warning.justTriggeredWarningHorn).toBe(true);
      expect(start.warning.ticksUntilSpawn).toBe(tc.lead);

      const preBoundary = ctrl.update(
        makePresInput({ tide: tc.tide, tideTick: tc.spawnAtTick - 1, pendingSpawns: pending }),
        BOSS_FIXED_DT_MS,
      );
      expect(preBoundary.warning.warningActive).toBe(true);
      expect(preBoundary.warning.justTriggeredWarningHorn).toBe(false);
      expect(preBoundary.warning.ticksUntilSpawn).toBe(1);

      // Exact tideTick === spawnAtTick boundary while pending entry is still queued -> NO blackout, NO double horn
      const exactBoundary = ctrl.update(
        makePresInput({ tide: tc.tide, tideTick: tc.spawnAtTick, pendingSpawns: pending }),
        BOSS_FIXED_DT_MS,
      );
      expect(exactBoundary.warning.warningActive, `T${tc.tide} exact boundary keeps warning active`).toBe(true);
      expect(exactBoundary.warning.ticksUntilSpawn, `T${tc.tide} exact boundary ticksUntilSpawn === 0`).toBe(0);
      expect(exactBoundary.warning.warningProgress, `T${tc.tide} exact boundary warningProgress === 1`).toBe(1);
      expect(
        exactBoundary.warning.justTriggeredWarningHorn,
        `T${tc.tide} exact boundary must NOT re-trigger horn`,
      ).toBe(false);

      // Next tick: Boss spawns into walk-in -> bound to pending horn, STILL zero double horn
      const walkIn = ctrl.update(
        makePresInput({
          tide: tc.tide,
          tideTick: tc.spawnAtTick + 1,
          pendingSpawns: [],
          activeBoss: makeBossSnap({
            id: 7000 + tc.tide,
            tidebringerId: tc.id,
            y: -44,
            entranceComplete: false,
          }),
        }),
        BOSS_FIXED_DT_MS,
      );
      expect(walkIn.warning.warningActive).toBe(true);
      expect(
        walkIn.warning.justTriggeredWarningHorn,
        `T${tc.tide} walk-in after exact boundary must NOT double-trigger horn`,
      ).toBe(false);
    }
  });

  it('2. [R63-C2-2 / R64-#4] resyncs BossPresentationController.reset()/syncAccessibility() steady defaults & cleans up non-climax run_end pools', () => {
    // 2A. BossPresentationController.reset() & syncAccessibility() while hidden
    const ctrl = new BossPresentationController();
    const steadyProfile = getBossFormVisualProfile(1, false);
    const flashProfile = getBossFormVisualProfile(1, true);

    // Sync [B] 0% while warningActive=false & bar.visible=false
    const hiddenZero = ctrl.syncAccessibility({
      flashEnabled: false,
      flashIntensity: 0,
      reducedMotion: false,
    });
    expect(hiddenZero.warning.warningActive).toBe(false);
    expect(hiddenZero.bar.visible).toBe(false);
    expect(hiddenZero.warning.edgeIsSteady).toBe(true);
    expect(hiddenZero.warning.edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);
    expect(hiddenZero.warning.corridorColor).toBe(WARNING_CORRIDOR_STEADY_COLOR);
    expect(hiddenZero.bar.profile).toBe(steadyProfile);
    expect(hiddenZero.bar.phaseFlashIsSteady).toBe(true);

    // reset() MUST preserve steady defaults under [B] 0% (never revert to Flash-ON)
    ctrl.reset();
    const afterResetZero = ctrl.getState();
    expect(afterResetZero.warning.edgeIsSteady).toBe(true);
    expect(afterResetZero.warning.edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);
    expect(afterResetZero.warning.corridorColor).toBe(WARNING_CORRIDOR_STEADY_COLOR);
    expect(afterResetZero.bar.profile).toBe(steadyProfile);
    expect(afterResetZero.bar.phaseFlashIsSteady).toBe(true);

    // reducedMotion=true even with flashEnabled=true, flashIntensity=1 -> steady defaults on sync & reset
    ctrl.syncAccessibility({ flashEnabled: true, flashIntensity: 1, reducedMotion: true });
    ctrl.reset();
    const afterResetRm = ctrl.getState();
    expect(afterResetRm.warning.edgeIsSteady).toBe(true);
    expect(afterResetRm.warning.edgeColor).toBe(WARNING_EDGE_STEADY_COLOR);
    expect(afterResetRm.warning.corridorColor).toBe(WARNING_CORRIDOR_STEADY_COLOR);
    expect(afterResetRm.bar.profile).toBe(steadyProfile);
    expect(afterResetRm.bar.phaseFlashIsSteady).toBe(true);

    // Restoring Flash-ON + reducedMotion=false while hidden restores Flash-ON defaults
    const hiddenFlash = ctrl.syncAccessibility({
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    expect(hiddenFlash.warning.edgeIsSteady).toBe(false);
    expect(hiddenFlash.warning.edgeColor).toBe(WARNING_EDGE_FLASH_COLOR);
    expect(hiddenFlash.warning.corridorColor).toBe(WARNING_CORRIDOR_FLASH_COLOR);
    expect(hiddenFlash.bar.profile).toBe(flashProfile);
    expect(hiddenFlash.bar.phaseFlashIsSteady).toBe(false);

    // 2B. AshtideScene non-climax run_end clears climaxVictoryTriggeredThisRun & transient world FX pools
    const { s } = createTestScene();
    try {
      for (const outcome of ['defeat', 'victory'] as const) {
        s.sim.phase = outcome;
        s.sim.tide = 15;
        s.climaxVictoryTriggeredThisRun = outcome === 'defeat';
        if (s.particles.length === 0) s.particles.push({ active: true });
        else s.particles[0]!.active = true;
        if (s.impactRings.length === 0) s.impactRings.push({ active: true });
        else s.impactRings[0]!.active = true;
        if (s.blastBands.length === 0) s.blastBands.push({ active: true });
        else s.blastBands[0]!.active = true;
        if (s.chainSweeps.length === 0) s.chainSweeps.push({ active: true });
        else s.chainSweeps[0]!.active = true;

        s.consumeSimEvents([
          {
            type: 'run_end',
            tick: 4200,
            outcome,
            finalTide: 15,
            kills: 120,
            score: 5000,
          },
        ]);

        expect(s.climaxVictoryTriggeredThisRun, `${outcome}: clears climaxVictoryTriggeredThisRun`).toBe(false);
        expect(s.particles.some((p) => p.active), `${outcome}: clears active particles`).toBe(false);
        expect(s.impactRings.some((r) => r.active), `${outcome}: clears active impactRings`).toBe(false);
        expect(s.blastBands.some((b) => b.active), `${outcome}: clears active blastBands`).toBe(false);
        expect(s.chainSweeps.some((c) => c.active), `${outcome}: clears active chainSweeps`).toBe(false);
      }
    } finally {
      s.soundEngine.dispose();
    }
  });

  it('3. [R63-C1-1 / R64-#1] avoids walk-in bodyClip.minY 36px guillotine snap while bar.alpha fades 0..0.94 and restores 110/131 at >=0.95 or bar.visible=false', () => {
    const { s } = createTestScene();
    try {
      const enteringBoss = makeBossAsher({ y: 98, entranceComplete: false });
      const bar = s.bossPresentation.getState().bar as unknown as { visible: boolean; alpha: number };

      const minRenderedY = (): number => {
        let minY = Number.POSITIVE_INFINITY;
        for (const t of s.worldGfx.tris) {
          minY = Math.min(minY, t.y0, t.y1, t.y2);
        }
        return minY;
      };

      // During walk-in fade (alpha = 0.011, 0.5, 0.94), even when bossBarBoundsApplied=true:
      // entering Boss dorsal geometry stays clipped at TOP_ENGAGE_Y (74), NOT snapped to 110!
      for (const alpha of [0.011, 0.5, 0.94]) {
        s.bossBarBoundsApplied = true;
        s.bossLawBadgeVisible = false;
        bar.visible = true;
        bar.alpha = alpha;
        s.worldGfx.clear();
        s.drawAsher(s.worldGfx, enteringBoss, 270, 98, 1, 'elite');
        expect(s.worldGfx.tris.length).toBeGreaterThan(0);
        const yMin = minRenderedY();
        expect(yMin, `walk-in bar.alpha=${alpha} must keep dorsal verts above y=110`).toBeLessThan(100);
        expect(yMin, `walk-in bar.alpha=${alpha} stays >= TOP_ENGAGE_Y (74)`).toBeGreaterThanOrEqual(
          TOP_ENGAGE_Y - 1e-6,
        );
      }

      // Once bar.alpha >= 0.95 -> clips cleanly at 110
      s.bossBarBoundsApplied = true;
      s.bossLawBadgeVisible = false;
      bar.visible = true;
      bar.alpha = 0.95;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, enteringBoss, 270, 98, 1, 'elite');
      expect(minRenderedY(), 'bar.alpha=0.95 restores 110 clip').toBeGreaterThanOrEqual(110 - 1e-6);

      // Manual bossBarBoundsApplied=true with bar.visible=false -> keeps 110 clip
      s.bossBarBoundsApplied = true;
      s.bossLawBadgeVisible = false;
      bar.visible = false;
      bar.alpha = 0;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, enteringBoss, 270, 98, 1, 'elite');
      expect(minRenderedY(), 'manual bossBarBoundsApplied with bar.visible=false keeps 110').toBeGreaterThanOrEqual(
        110 - 1e-6,
      );

      // Law Badge visible -> keeps 131 clip
      s.bossBarBoundsApplied = true;
      s.bossLawBadgeVisible = true;
      bar.visible = true;
      bar.alpha = 1;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, makeBossAsher({ y: 120, entranceComplete: true }), 270, 120, 1, 'elite');
      expect(minRenderedY(), 'Law Badge keeps 131 clip').toBeGreaterThanOrEqual(131 - 1e-6);
    } finally {
      s.soundEngine.dispose();
    }
  });

  it('4. [R64-#2] prevents Endless T25/T30/T35 Climax Victory Outro misfire while preserving standard T20 & Endless T40 Ashencrown climax', () => {
    const { scene, s } = createTestScene();
    try {
      // Simulate killing Ashencrown on non-final Endless T20 (totalTides = 40):
      // [R67 #1] Must NOT latch climaxVictoryTriggeredThisRun on non-final Endless Boss kills!
      s.sim.totalTides = 40;
      s.sim.tide = 20;
      s.sim.phase = 'combat';
      s.consumeSimEvents([
        {
          type: 'kill',
          tick: 6000,
          targetId: 9901,
          kind: 'tidebringer-ashencrown',
          x: 270,
          y: 320,
          radius: 44,
          angle: -Math.PI * 0.5,
          overkillDamage: 10,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 220,
        },
      ]);
      expect(s.climaxVictoryTriggeredThisRun).toBe(false);

      // Even if manually latched, non-final tide_clear AND next-tide tide_start MUST clear climaxVictoryTriggeredThisRun
      s.climaxVictoryTriggeredThisRun = true;
      s.consumeSimEvents([{ type: 'tide_clear', tick: 6050, tide: 20 }]);
      expect(s.climaxVictoryTriggeredThisRun).toBe(false);

      s.climaxVictoryTriggeredThisRun = true;
      s.sim.tide = 21;
      s.consumeSimEvents([{ type: 'tide_start', tick: 6100, tide: 21, totalTides: 40, isBossTide: false }]);
      expect(s.climaxVictoryTriggeredThisRun).toBe(false);

      // Endless T25 / T30 / T35 victories must NEVER fire climax outro or isClimaxVictory
      for (const endlessTide of [25, 30, 35] as const) {
        s.sim.totalTides = 40;
        s.sim.tide = endlessTide;
        s.sim.phase = 'victory';
        s.consumeSimEvents([
          {
            type: 'run_end',
            tick: 7000 + endlessTide,
            outcome: 'victory',
            finalTide: endlessTide,
            kills: 500,
            score: 30000,
          },
        ]);
        expect(s.climaxVictoryOutro.isHoldingSettlement(), `Endless T${endlessTide} must NOT start climax outro`).toBe(
          false,
        );
        const view = scene.getRunSettlementViewState();
        expect(view?.isClimaxVictory, `Endless T${endlessTide} settlement view isClimaxVictory=false`).toBe(false);
        s.renderOverlays();
        expect(s.lastSettlementClimaxVictory, `Endless T${endlessTide} renderOverlays isClimaxVictory=false`).toBe(
          false,
        );
      }

      // Standard T20 victory (tide=20, totalTides=20) keeps isClimaxVictory=true even without latch
      s.sim.totalTides = 20;
      s.sim.tide = 20;
      s.sim.phase = 'victory';
      s.climaxVictoryTriggeredThisRun = false;
      expect(scene.getRunSettlementViewState()?.isClimaxVictory).toBe(true);
      s.renderOverlays();
      expect(s.lastSettlementClimaxVictory).toBe(true);

      // Endless T40 Ashencrown kill sets climaxVictoryTriggeredThisRun=true -> isClimaxVictory=true
      s.sim.totalTides = 40;
      s.sim.tide = 40;
      s.sim.phase = 'victory';
      s.climaxVictoryTriggeredThisRun = true;
      expect(scene.getRunSettlementViewState()?.isClimaxVictory).toBe(true);
      s.renderOverlays();
      expect(s.lastSettlementClimaxVictory).toBe(true);
    } finally {
      s.soundEngine.dispose();
    }
  });

  it('5. [R63-C2-1 / R64-#3 + R65-#2] routes Breachfang P3 & Ashencrown P3 lunge_surge callouts (破锋泄热!/破锋碎盾!/裸核反噬!), playHeatVent(true), and bare_core_backfire SFX', () => {
    const { s } = createTestScene();
    s.sim.phase = 'combat';

    const resetCallout = () => {
      s.sweepCalloutLabel.setText('');
      s.sweepCalloutLabel.setVisible(false);
      s.sweepCalloutBossKind = null;
    };

    const ventSpy = vi.spyOn(s.soundEngine, 'playHeatVent');
    const abilitySpy = vi.spyOn(s.soundEngine, 'playBossAbility');

    try {
      // A. Breachfang P3 lunge_surge interrupt with shield === 0 & counterplayBreak: true -> 破锋泄热! + playHeatVent(true)
      resetCallout();
      ventSpy.mockClear();
      const bfP3 = makeBossAsher({
        id: 8501,
        kind: 'tidebringer-breachfang',
        tidebringerId: 'tidebringer-breachfang',
        name: '蚀壁冲潮者',
        formIndex: 3,
        y: 360,
        shield: 0,
        maxShield: 168,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
      });
      s.sim.tide = 15;
      s.sim.ashers = [bfP3];
      s.capturePreStepAsherSnapshots();
      bfP3.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1001,
          targetId: bfP3.id,
          kind: bfP3.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: bfP3.x,
          y: bfP3.y,
          value: 160,
          counterplayBreak: true,
        } as SimEvent,
      ]);
      expect(s.sweepCalloutLabel.text).toBe('破锋泄热!');
      expect(ventSpy).toHaveBeenCalledWith(true);

      // B. Breachfang P3 overheated/0-heat shield backfire (backfireShieldDamage > 0, NO counterplayBreak) -> 破锋碎盾! & 0 playHeatVent
      resetCallout();
      ventSpy.mockClear();
      bfP3.shield = 168;
      bfP3.telegraphKind = 'lunge_surge';
      s.capturePreStepAsherSnapshots();
      bfP3.shield = 143;
      bfP3.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1002,
          targetId: bfP3.id,
          kind: bfP3.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: bfP3.x,
          y: bfP3.y,
          value: 160,
          backfireShieldDamage: 25,
        } as SimEvent,
      ]);
      expect(s.sweepCalloutLabel.text).toBe('破锋碎盾!');
      expect(ventSpy).toHaveBeenCalledTimes(0);

      // C. Ashencrown P3 #90B 60% shield backfire lunge interrupt -> 破锋碎盾! (NEVER 破锋泄热! or 齐射反噬!)
      resetCallout();
      ventSpy.mockClear();
      const acP3 = makeBossAsher({
        id: 8502,
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        name: '终烬执潮者',
        formIndex: 3,
        y: 360,
        shield: 540,
        maxShield: 540,
        entranceComplete: true,
        telegraphKind: 'lunge_surge',
      });
      s.sim.tide = 20;
      s.sim.ashers = [acP3];
      s.capturePreStepAsherSnapshots();
      acP3.shield = 216;
      acP3.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1003,
          targetId: acP3.id,
          kind: acP3.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: acP3.x,
          y: acP3.y,
          value: 220,
          backfireShieldDamage: 324,
        } as SimEvent,
      ]);
      expect(s.sweepCalloutLabel.text).toBe('破锋碎盾!');
      expect(ventSpy).toHaveBeenCalledTimes(0);

      // D. Ashencrown P3 #90B 14% bare-core lunge interrupt (shield === 0, counterplayBreak: true) -> 裸核反噬! + rank-2 bare_core_backfire SFX
      resetCallout();
      ventSpy.mockClear();
      abilitySpy.mockClear();
      acP3.shield = 0;
      acP3.telegraphKind = 'lunge_surge';
      s.capturePreStepAsherSnapshots();
      acP3.telegraphKind = null;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 1004,
          targetId: acP3.id,
          kind: acP3.kind,
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: acP3.x,
          y: acP3.y,
          value: 840,
          counterplayBreak: true,
        } as SimEvent,
      ]);
      expect(s.sweepCalloutLabel.text).toBe('裸核反噬!');
      expect(ventSpy).toHaveBeenCalledTimes(0);
      expect(abilitySpy).toHaveBeenCalledWith('charge_interrupt', 'trigger', 840, undefined, true);
    } finally {
      ventSpy.mockRestore();
      abilitySpy.mockRestore();
      s.soundEngine.dispose();
    }
  });

  it('6. [@tide-sys R46-2] keeps Endless T25/T35/T40 Boss interrupt-arc ratio & meaningful backfire shield in 1:1 parity with sim <=400 cap', () => {
    const { s } = createTestScene();
    try {
      // Endless T35 Breachfang P3 with huge Endless maxHp (e.g. 18000):
      // sim threshold = min(ceil(min(18000, 7200) * 0.07), 400) = min(504, 400) = 400!
      // Without fix, HUD used 18000 * 0.07 = 1260 (only 31.7% arc at 400 dmg instead of 100%!).
      s.sim.tide = 35;
      const endlessBfP3 = makeBossAsher({
        id: 8601,
        kind: 'tidebringer-breachfang',
        tidebringerId: 'tidebringer-breachfang',
        formIndex: 3,
        maxHp: 18000,
        hp: 5000,
        shield: 85, // >= max(10, 400 * 0.2 = 80), whereas uncapped minMeaningfulShield would be 1260 * 0.2 = 252!
        maxShield: 1440,
        telegraphKind: 'lunge_surge',
        telegraphDamageTaken: 200,
        telegraphShieldDamageTaken: 0,
      });
      const expectedT35Threshold = computeTidebringerChargeInterruptThreshold(18000, 0.07, true, 35);
      expect(expectedT35Threshold).toBe(400);
      expect(s.resolveBossTelegraphInterruptRatio(endlessBfP3)).toBeCloseTo(200 / expectedT35Threshold, 6);
      expect(s.isMeaningfulBarrageBackfireShield(endlessBfP3)).toBe(true);

      // Endless T40 Ashencrown P2 (no explicit chargeInterrupt -> default 0.10, capped at 400):
      s.sim.tide = 40;
      const endlessAcP2 = makeBossAsher({
        id: 8602,
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 2,
        maxHp: 25000,
        hp: 15000,
        shield: 90,
        maxShield: 2500,
        telegraphKind: 'ranged_barrage',
        telegraphDamageTaken: 300,
        telegraphShieldDamageTaken: 0,
      });
      const expectedT40Threshold = computeTidebringerChargeInterruptThreshold(25000, 0.1, false, 40);
      expect(expectedT40Threshold).toBe(400);
      expect(s.resolveBossTelegraphInterruptRatio(endlessAcP2)).toBeCloseTo(300 / expectedT40Threshold, 6);
      expect(s.isMeaningfulBarrageBackfireShield(endlessAcP2)).toBe(true);

      // Standard T20 Ashencrown P2 (maxHp=4500, ratio=0.10 -> threshold=450, uncapped):
      s.sim.tide = 20;
      const stdAcP2 = makeBossAsher({
        id: 8603,
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        formIndex: 2,
        maxHp: 4500,
        hp: 2800,
        shield: 85, // < 450 * 0.2 = 90 -> NOT meaningful on T20!
        maxShield: 450,
        telegraphKind: 'ranged_barrage',
        telegraphDamageTaken: 225,
        telegraphShieldDamageTaken: 0,
      });
      expect(s.resolveBossTelegraphInterruptRatio(stdAcP2)).toBeCloseTo(225 / 450, 6);
      expect(s.isMeaningfulBarrageBackfireShield(stdAcP2)).toBe(false);
    } finally {
      s.soundEngine.dispose();
    }
  });
});
