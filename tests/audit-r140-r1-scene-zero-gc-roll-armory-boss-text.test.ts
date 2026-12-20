import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessibilitySettings } from '../src/render/config.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import type { TurretId } from '../src/data/types.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  createSimState,
  turretDefToCreateSimOptions,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import type {
  MetaBonusId,
  MetaCatalogSnapshot,
  MetaLoadStatus,
  MetaSaveData,
  RunAshSettlement,
} from '../src/meta/index.ts';
import type {
  ArmoryGuidanceInput,
  ArmoryHeaderStatusOptions,
  BuildRunSettlementViewInput,
  RunSettlementViewState,
  SettlementFatalCause,
  SettlementOutcome,
  SettlementRunRecapInput,
} from '../src/game/settlementFlow.ts';
import type { Rect } from '../src/game/armoryShowcaseRenderer.ts';

const callLog = vi.hoisted(() => ({
  computeMetaMilestonesCalls: 0,
  buildSettlementViewCalls: 0,
  headerStatusCalls: 0,
  guidanceCalls: 0,
  reset() {
    this.computeMetaMilestonesCalls = 0;
    this.buildSettlementViewCalls = 0;
    this.headerStatusCalls = 0;
    this.guidanceCalls = 0;
  },
}));

vi.mock('../src/meta/index.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/meta/index.ts')>();
  return {
    ...actual,
    computeMetaMilestones: (state: MetaSaveData, previousAsh?: number) => {
      callLog.computeMetaMilestonesCalls += 1;
      return actual.computeMetaMilestones(state, previousAsh);
    },
  };
});

vi.mock('../src/game/settlementFlow.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/settlementFlow.ts')>();
  return {
    ...actual,
    buildRunSettlementViewState: (input: BuildRunSettlementViewInput) => {
      callLog.buildSettlementViewCalls += 1;
      return actual.buildRunSettlementViewState(input);
    },
    formatArmoryHeaderStatus: (
      status: MetaLoadStatus,
      options?: ArmoryHeaderStatusOptions,
    ) => {
      callLog.headerStatusCalls += 1;
      return actual.formatArmoryHeaderStatus(status, options);
    },
    computeArmoryGuidanceView: (input: ArmoryGuidanceInput) => {
      callLog.guidanceCalls += 1;
      return actual.computeArmoryGuidanceView(input);
    },
  };
});

interface RecordedRect {
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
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
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 76;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public scale = 1;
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
    public setScale(s = 1): this { this.scale = s; return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      return this;
    }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setPadding(): this { return this; }
    public setFixedSize(): this { return this; }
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
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class SpyGraphics {
    public color = 0;
    public alpha = 1;
    public clearCount = 0;
    public nanCount = 0;
    public rects: RecordedRect[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.clearCount += 1;
      this.rects.length = 0;
      this.nanCount = 0;
      return this;
    }
    private checkNums(...nums: number[]): void {
      for (let i = 0; i < nums.length; i += 1) {
        if (!Number.isFinite(nums[i]!)) {
          this.nanCount += 1;
        }
      }
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkNums(color, alpha);
      this.color = color;
      this.alpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkNums(width, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h, this.alpha);
      this.rects.push({ color: this.color, alpha: this.alpha, x, y, w, h });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(): this { return this; }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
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
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly time = { now: 1000 };
    public readonly game = {
      canvas: {
        addEventListener: (type: string, fn: Listener) => {
          let set = this.canvasListeners.get(type);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener: (type: string, fn: Listener) => {
          this.canvasListeners.get(type)?.delete(fn);
        },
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
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new SpyGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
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
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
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
import {
  SETTLEMENT_ROLL_DURATION_MS,
  buildRunSettlementViewState as actualBuildRunSettlementViewState,
  computeArmoryGuidanceView as actualComputeArmoryGuidanceView,
  formatArmoryHeaderStatus as actualFormatArmoryHeaderStatus,
} from '../src/game/settlementFlow.ts';
import {
  MetaProgressionStore,
  computeMetaMilestones as actualComputeMetaMilestones,
} from '../src/meta/index.ts';

interface SpyGfxInst {
  clearCount: number;
  nanCount: number;
  rects: RecordedRect[];
  clear(): SpyGfxInst;
}

interface TextProbe {
  text: string;
  alpha: number;
  visible: boolean;
  style: Record<string, unknown>;
}

interface SceneProbe {
  events: { emit(ev: string): void };
  sim: SimState;
  metaStore: MetaProgressionStore | null;
  accessibility: AccessibilitySettings;
  hudGfx: SpyGfxInst;
  overlayGfx: SpyGfxInst;
  armoryOpen: boolean;
  armoryNotice: string;
  armoryUnlockPulseMs: number;
  armoryUnlockPulseRect: Rect | null;
  armoryLockedPulseMs: number;
  armoryLockedPulseRect: Rect | null;
  settlementRollMs: number;
  lastRunSettlement: RunAshSettlement | null;
  lastFatalTurretHit: SettlementFatalCause | null;
  metaStoreRevision: number;
  latchedBootSaveStatus: MetaLoadStatus | null;
  armoryHeaderStatusCacheHits?: number;
  armoryGuidanceCacheHits?: number;
  sc?: { ms: unknown };
  ac?: { h: unknown; g: unknown };
  touchTracker: {
    isTouchModeActive(): boolean;
    onPointerDown(ev: { pointerId: number; wasTouch: boolean; nowMs: number }): void;
  };
  bossPresentation: {
    getState(): {
      bar: {
        visible: boolean;
        alpha: number;
        panelY: number;
        panelHeight: number;
        x: number;
        width: number;
        hpCurrent: number;
        hpMax: number;
        hpRatio: number;
        hpTrailRatio: number;
        shieldCurrent: number;
        shieldRatio: number;
        displayName: string;
        formLabel: string;
        formIndex: number;
        phaseFlashAlpha: number;
        phaseBarFlashT: number;
        justShiftedPhase: boolean;
        profile: { barTrim: number; barFill: number };
      };
    };
  };
  overlayTitle: TextProbe;
  overlayStats: TextProbe;
  overlayHint: TextProbe;
  settlementBreakdownLabel: TextProbe;
  settlementNewBestLabel: TextProbe;
  settlementMilestoneLabel: TextProbe;
  settlementCtaLabel: TextProbe;
  settlementQuickRestartLabel: TextProbe;
  settlementRecapHeadlineLabel: TextProbe;
  settlementRecapBuildLabel: TextProbe;
  armoryHeaderAsh: TextProbe;
  armoryNoticeLabel: TextProbe;
  armorySectionTurrets: TextProbe;
  armorySectionCards: TextProbe;
  armorySectionBonuses: TextProbe;
  armoryBonusSlots: ReadonlyArray<{ titleText: TextProbe; subText: TextProbe }>;
  bossBarNameLabel: TextProbe;
  bossBarFormLabel: TextProbe;
  bossBarHpLabel: TextProbe;
  getMetaStore(): MetaProgressionStore;
  openArmory(lockMs?: number): void;
  closeArmoryResumeRun(): void;
  renderOverlays(): void;
  renderEndOverlay(
    g: SpyGfxInst,
    precomputedView?: RunSettlementViewState | null,
    precomputedSaveFailed?: boolean,
    precomputedPressedTargetId?: 'cta' | 'restart' | null,
    precomputedFutureVersionConflict?: boolean,
  ): void;
  buildCurrentSettlementRecapInput(outcome: SettlementOutcome): SettlementRunRecapInput;
  resetSettlementOverlayCache(): void;
  resetArmoryOverlayCache(): void;
  drawBossHudAndWarning(g: SpyGfxInst): void;
  isMetaSaveFailed(): boolean;
  isMetaFutureVersionConflict(): boolean;
  isMetaPersistenceDisabled(): boolean;
  hasMidRunLoadoutChanged(): boolean;
  isActiveMidRunProgress(): boolean;
  findSurvivingSettlementBoss(): Asher | null;
}

const activeScenes: AshtideScene[] = [];

function createMemoryStorage(): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
} {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function mountScene(turretId: TurretId = 'ashrain'): { scene: AshtideScene; s: SceneProbe } {
  const scene = new AshtideScene();
  const s = scene as unknown as SceneProbe;
  s.metaStore = new MetaProgressionStore(createMemoryStorage());
  scene.create();
  activeScenes.push(scene);
  s.sim = createSimState(14001, turretDefToCreateSimOptions(TURRET_BY_ID[turretId]));
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
  return { scene, s };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function parseHexColor(color: string | number): readonly [number, number, number] {
  if (typeof color === 'number') {
    return [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff];
  }
  const clean = color.replace(/^#/, '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function blendOver(
  fg: readonly [number, number, number],
  alpha: number,
  bg: readonly [number, number, number],
): readonly [number, number, number] {
  const inv = 1 - alpha;
  return [
    fg[0] * alpha + bg[0] * inv,
    fg[1] * alpha + bg[1] * inv,
    fg[2] * alpha + bg[2] * inv,
  ];
}

function relativeLuminance(rgb: readonly [number, number, number]): number {
  const toLin = (c: number): number => {
    const s = clamp(c / 255, 0, 1);
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLin(rgb[0]) + 0.7152 * toLin(rgb[1]) + 0.0722 * toLin(rgb[2]);
}

function contrastRatio(
  rgbA: readonly [number, number, number],
  rgbB: readonly [number, number, number],
): number {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneProbe).events.emit('shutdown');
  }
  vi.restoreAllMocks();
  callLog.reset();
});

describe('[R140-1 · P1] Settlement 45-Frame Rolling Zero-Rebuild Cache & Bit-Exact Oracle', () => {
  it('computes milestones, recap input, and settlement view ONLY ONCE across 44 rolling frames (0..880ms), stays bit-exact through threshold crossing & completion, and invalidates immediately on mutations', () => {
    const { s } = mountScene('ashrain');
    const store = s.getMetaStore();
    store.resetForTesting();

    const settlement = store.settleRun({
      outcome: 'defeat',
      finalTide: 7,
      kills: 84,
    });
    expect(settlement.previousAsh).toBe(0);
    expect(settlement.totalAshEarned).toBeGreaterThanOrEqual(25);
    expect(settlement.newAshBalance).toBe(settlement.totalAshEarned);

    s.sim.phase = 'defeat';
    s.sim.tide = 7;
    s.sim.kills = 84;
    s.sim.scrap = 320;
    s.sim.score = 4850;
    s.sim.elapsedMs = 142_300;
    s.sim.appliedUpgrades = ['ballistics-high-velocity-bore', 'chassis-cold-bore-chamber'];
    s.sim.ownedTuningCounts = { 'tuning-hull-patch': 2 };
    s.sim.summary = {
      outcome: 'defeat',
      finalTide: 7,
      kills: 84,
      scrap: 320,
      score: 4850,
      elapsedMs: 142_300,
    };
    s.lastRunSettlement = settlement;
    s.lastFatalTurretHit = {
      enemyKind: 'spitter',
      isBoss: false,
      attackKind: 'spit',
    };
    s.resetSettlementOverlayCache();

    const recapInputSpy = vi.spyOn(s, 'buildCurrentSettlementRecapInput');
    const capturedViews: Array<{ readonly rollMs: number; readonly view: RunSettlementViewState }> = [];
    const origRenderEndOverlay = s.renderEndOverlay.bind(s);
    vi.spyOn(s, 'renderEndOverlay').mockImplementation((g, view, saveFailed, pressedId, futureConflict) => {
      if (view) {
        capturedViews.push({
          rollMs: s.settlementRollMs,
          view: {
            ...view,
            roll: { ...view.roll },
          },
        });
      }
      origRenderEndOverlay(g, view, saveFailed, pressedId, futureConflict);
    });

    callLog.reset();
    recapInputSpy.mockClear();

    const freshMetaState = store.getState();
    const freshMilestones = actualComputeMetaMilestones(freshMetaState, settlement.previousAsh);
    callLog.reset();
    // Verify test scenario crosses nextCheapestUnlock cost mid-roll (0 -> >=20 Ash)
    expect(freshMilestones.nextCheapestUnlock).not.toBeNull();
    expect(freshMilestones.nextCheapestUnlock!.cost).toBeGreaterThan(0);
    expect(settlement.newAshBalance).toBeGreaterThanOrEqual(freshMilestones.nextCheapestUnlock!.cost);

    // Step 44 rolling frames: 0ms, 20ms, 40ms, ..., 880ms (all rollComplete === false)
    for (let frame = 0; frame < 44; frame += 1) {
      const rollMs = frame * 20;
      s.settlementRollMs = rollMs;
      s.renderOverlays();

      const buildCallsBeforeOracle = callLog.buildSettlementViewCalls;
      const oracle = actualBuildRunSettlementViewState({
        active: true,
        isStressMode: false,
        outcome: 'defeat',
        isClimaxVictory: false,
        saveFailed: false,
        futureVersionConflict: false,
        tideReached: 7,
        kills: 84,
        scrap: 320,
        score: 4850,
        runDurationMs: 142_300,
        settlement,
        milestones: freshMilestones,
        fallbackAshBalance: freshMetaState.ash,
        liveAshBalance: freshMetaState.ash,
        elapsedMs: rollMs,
        durationMs: SETTLEMENT_ROLL_DURATION_MS,
        isTouchMode: false,
        recapInput: {
          outcome: 'defeat',
          turretId: 'ashrain',
          appliedCardIds: s.sim.appliedUpgrades,
          ownedTuningCounts: s.sim.ownedTuningCounts,
          survivingBoss: null,
          fatalCause: s.lastFatalTurretHit,
        },
      });
      callLog.buildSettlementViewCalls = buildCallsBeforeOracle;

      const expectedStats = `抵达潮次：第 ${oracle.roll.tideReached} 潮\n击杀灰者：${oracle.roll.kills}\n回收废料：${oracle.scrap}   得分：${oracle.score}\n坚守时长：142.3 秒\n灰烬收益：+${oracle.roll.ashEarned}（累计 ${oracle.roll.ashBalance}）`;
      expect(s.overlayStats.text, `frame=${frame} (${rollMs}ms): overlayStats`).toBe(expectedStats);
      expect(s.settlementMilestoneLabel.text, `frame=${frame} (${rollMs}ms): unlockTeaserText`).toBe(
        oracle.unlockTeaserText,
      );
      expect(s.settlementBreakdownLabel.text, `frame=${frame} (${rollMs}ms): breakdown`).toBe(
        oracle.ashBreakdownText,
      );
      expect(s.settlementRecapHeadlineLabel.text, `frame=${frame} (${rollMs}ms): recap headline`).toBe(
        oracle.recap!.headlineText,
      );
      expect(s.settlementRecapBuildLabel.text, `frame=${frame} (${rollMs}ms): recap build`).toBe(
        oracle.recap!.buildLineText,
      );

      // Latest view passed to renderEndOverlay matches oracle on every single field when drawn on this frame
      const latest = capturedViews[capturedViews.length - 1];
      if (latest && latest.rollMs === rollMs) {
        expect(latest.view.roll, `frame=${frame} (${rollMs}ms): roll snapshot`).toEqual(oracle.roll);
        expect(latest.view.unlockTeaserText, `frame=${frame}: view unlockTeaserText`).toBe(
          oracle.unlockTeaserText,
        );
        expect(latest.view.unlockProgressRatio, `frame=${frame}: view unlockProgressRatio`).toBeCloseTo(
          oracle.unlockProgressRatio,
          10,
        );
        expect(latest.view.hasAffordableUnlock, `frame=${frame}: hasAffordableUnlock`).toBe(
          oracle.hasAffordableUnlock,
        );
        expect(latest.view.elapsedMs, `frame=${frame}: elapsedMs`).toBe(oracle.elapsedMs);
        expect(latest.view.recap, `frame=${frame}: recap`).toEqual(oracle.recap);
      }
    }

    // Must have actually redrawn many rolling frames (>= 25 distinct tick frames)
    expect(capturedViews.length).toBeGreaterThanOrEqual(25);
    // Strictly 1 call each during the entire 44-frame rolling animation!
    expect(
      callLog.computeMetaMilestonesCalls,
      'computeMetaMilestones called only ONCE across 44 rolling frames',
    ).toBe(1);
    expect(
      recapInputSpy.mock.calls.length,
      'buildCurrentSettlementRecapInput called only ONCE across 44 rolling frames',
    ).toBe(1);
    expect(
      callLog.buildSettlementViewCalls,
      'buildRunSettlementViewState called only ONCE across 44 rolling frames',
    ).toBe(1);

    // Frame 45: rollComplete jumps false -> true at 900ms, followed by 5 settled frames (920..1000ms)
    for (let step = 0; step < 6; step += 1) {
      s.settlementRollMs = 900 + step * 20;
      s.renderOverlays();
    }
    // Milestones cache STILL hits at completion frame (total stays 1!), while completion transition triggers 1 full view refresh
    expect(callLog.computeMetaMilestonesCalls, 'milestones cache hits across completion frame').toBe(1);
    expect(
      callLog.buildSettlementViewCalls,
      'exact 1 completion-jump rebuild then 0 post-complete rebuilds',
    ).toBe(2);
    expect(
      recapInputSpy.mock.calls.length,
      'exact 1 completion-jump recap rebuild then 0 post-complete rebuilds',
    ).toBe(2);
    expect(s.overlayStats.text).toContain(`击杀灰者：84`);
    expect(s.overlayStats.text).toContain(`累计 ${settlement.newAshBalance}`);

    // Invalidation 1: metaStoreRevision + store upgrade immediately invalidates milestones & view caches
    const upgradesBefore = callLog.computeMetaMilestonesCalls;
    const viewsBefore = callLog.buildSettlementViewCalls;
    const bonusRes = store.purchaseBonus('hull_reinforce');
    expect(bonusRes.ok).toBe(true);
    s.renderOverlays();
    expect(callLog.computeMetaMilestonesCalls).toBe(upgradesBefore + 1);
    expect(callLog.buildSettlementViewCalls).toBe(viewsBefore + 1);
    expect(s.overlayStats.text).toContain(`累计 ${store.getState().ash}`);

    // Invalidation 2: saveFailed toggle immediately invalidates and updates warning text
    const origGetLastSaveResult = store.getLastSaveResult.bind(store);
    store.getLastSaveResult = () => ({ ok: false, error: 'quota' });
    s.metaStoreRevision += 1;
    const viewsBeforeSaveFail = callLog.buildSettlementViewCalls;
    s.renderOverlays();
    expect(callLog.buildSettlementViewCalls).toBe(viewsBeforeSaveFail + 1);
    expect(s.settlementBreakdownLabel.text).toContain('存档写入失败');
    store.getLastSaveResult = origGetLastSaveResult;
    s.metaStoreRevision += 1;

    // Invalidation 3: phase change ('defeat' -> 'victory') immediately invalidates
    s.sim.phase = 'victory';
    const viewsBeforePhase = callLog.buildSettlementViewCalls;
    s.renderOverlays();
    expect(callLog.buildSettlementViewCalls).toBe(viewsBeforePhase + 1);
    expect(s.overlayTitle.text).toBe('二十潮全清');

    // Invalidation 4: resetSettlementOverlayCache() immediately invalidates both milestones & view caches
    const msBeforeReset = callLog.computeMetaMilestonesCalls;
    const viewsBeforeReset = callLog.buildSettlementViewCalls;
    s.resetSettlementOverlayCache();
    expect(s.sc?.ms).toBeNull();
    s.renderOverlays();
    expect(callLog.computeMetaMilestonesCalls).toBe(msBeforeReset + 1);
    expect(callLog.buildSettlementViewCalls).toBe(viewsBeforeReset + 1);

    // Cleanup via shutdown clears cached settlement references
    s.events.emit('shutdown');
    expect(s.sc?.ms).toBeNull();
  });
});

describe('[R140-1 · P1] Armory 60Hz Pulse Zero-Recompute Cache for HeaderStatus & Guidance', () => {
  it('hits cached headerStatus & guidance across 30 unlock-pulse + 15 locked-pulse 60Hz frames, and invalidates bit-exact on every key input change', () => {
    const { s } = mountScene('ashrain');
    const store = s.getMetaStore();
    store.resetForTesting();
    // Seed 45+ Ash so Lv.1 bonuses are affordable and defeat recommendation is active
    store.settleRun({ outcome: 'defeat', finalTide: 8, kills: 90 });

    s.sim.phase = 'defeat';
    s.lastFatalTurretHit = { isSelfBurn: true, isBoss: false };
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);
    s.resetArmoryOverlayCache();

    callLog.reset();
    s.overlayGfx.clearCount = 0;

    const pulseRect: Rect = { x: 40, y: 180, w: 220, h: 56 };
    // 30 frames of 60Hz unlock pulse redraws
    for (let frame = 0; frame < 30; frame += 1) {
      s.armoryUnlockPulseMs = Math.max(1, 420 - frame * 14);
      s.armoryUnlockPulseRect = pulseRect;
      s.renderOverlays();
    }
    // 15 frames of 60Hz locked pulse redraws (with flash enabled)
    s.armoryUnlockPulseMs = 0;
    s.armoryUnlockPulseRect = null;
    for (let frame = 0; frame < 15; frame += 1) {
      s.armoryLockedPulseMs = Math.max(1, 360 - frame * 20);
      s.armoryLockedPulseRect = pulseRect;
      s.renderOverlays();
    }

    // Confirm overlay actually redrew on the pulse frames (not skipped by outer cache!)
    expect(s.overlayGfx.clearCount).toBeGreaterThanOrEqual(40);
    // Strictly 1 call each on Frame 0; 0 recomputations across all subsequent 60Hz pulse frames!
    expect(
      callLog.headerStatusCalls,
      'formatArmoryHeaderStatus called only ONCE across 45 pulse frames',
    ).toBe(1);
    expect(
      callLog.guidanceCalls,
      'computeArmoryGuidanceView called only ONCE across 45 pulse frames',
    ).toBe(1);
    expect(s.armoryHeaderStatusCacheHits ?? 0).toBeGreaterThanOrEqual(39);
    expect(s.armoryGuidanceCacheHits ?? 0).toBeGreaterThanOrEqual(39);

    const assertMatchesFreshOracle = (label: string): void => {
      const savedHeaderCalls = callLog.headerStatusCalls;
      const savedGuidanceCalls = callLog.guidanceCalls;
      const snap = store.getCatalogSnapshot();
      const saveFailed = s.isMetaSaveFailed();
      const futureConflict = s.isMetaFutureVersionConflict();
      const expectedHeader = actualFormatArmoryHeaderStatus(snap.loadStatus, {
        saveFailed,
        futureVersionConflict: futureConflict,
        latchedBootStatus: s.latchedBootSaveStatus,
      });
      expect(s.armoryHeaderAsh.text, `${label}: header text`).toBe(
        `灰烬 ${snap.ash} · ${expectedHeader.label}`,
      );
      expect(s.armoryHeaderAsh.style.color, `${label}: header color`).toBe(expectedHeader.color);

      const isFromEndScreen = s.sim.phase === 'victory' || s.sim.phase === 'defeat';
      const isDefeatScreen = s.sim.phase === 'defeat';
      const affordableTurrets = snap.turrets.filter((t) => !t.unlocked && t.canAfford).length;
      const affordableCards = snap.cards.filter((c) => !c.starter && !c.unlocked && c.canAfford).length;
      const affordableBonusIds: MetaBonusId[] = snap.bonuses
        .filter((b) => !b.isMaxed && b.canAfford)
        .map((b) => b.id);
      const expectedGuidance = actualComputeArmoryGuidanceView({
        affordableTurrets,
        affordableCards,
        affordableBonuses: affordableBonusIds.length,
        isTouchMode: s.touchTracker.isTouchModeActive(),
        isFromEndScreen,
        midRunChanged: !isFromEndScreen && s.hasMidRunLoadoutChanged(),
        activeMidRunProgress: s.isActiveMidRunProgress(),
        saveFailed,
        devCardsReadOnly: s.isMetaPersistenceDisabled(),
        futureVersionConflict: futureConflict,
        nextCheapestUnlock: snap.milestones.nextCheapestUnlock,
        hasLockedTurret: snap.milestones.nextLockedTurret !== null,
        lastDefeatCause: isDefeatScreen ? s.lastFatalTurretHit : null,
        lastDefeatHadBoss: isDefeatScreen && s.findSurvivingSettlementBoss() !== null,
        affordableBonusIds,
      });
      callLog.headerStatusCalls = savedHeaderCalls;
      callLog.guidanceCalls = savedGuidanceCalls;
      if (s.armoryNotice.length === 0) {
        expect(s.armoryNoticeLabel.text, `${label}: guidance notice`).toBe(
          expectedGuidance.defaultNotice,
        );
      }
      expect(s.armorySectionTurrets.text, `${label}: turrets header`).toBe(
        expectedGuidance.turretsHeaderText,
      );
      expect(s.armorySectionCards.text, `${label}: cards header`).toBe(
        expectedGuidance.cardsHeaderText,
      );
      expect(s.armorySectionBonuses.text, `${label}: bonuses header`).toBe(
        expectedGuidance.bonusesHeaderText,
      );
    };

    assertMatchesFreshOracle('post-pulse baseline');

    // Invalidation A: change lastFatalTurretHit (self-burn -> spit -> switches recommended bonus cooling_manifold -> barrel_calibration)
    const guidanceBeforeCause = callLog.guidanceCalls;
    s.lastFatalTurretHit = { enemyKind: 'spitter', isBoss: false, attackKind: 'spit' };
    s.renderOverlays();
    expect(callLog.guidanceCalls).toBe(guidanceBeforeCause + 1);
    assertMatchesFreshOracle('fatal cause selfBurn -> spit');

    // Invalidation B: surviving boss enters defeat scene
    const guidanceBeforeBoss = callLog.guidanceCalls;
    s.lastFatalTurretHit = null;
    s.sim.ashers.push({
      id: 99,
      kind: 'tidebringer-ironspine',
      tidebringerId: 'tidebringer-ironspine',
      isBoss: true,
      hp: 200,
      maxHp: 560,
      shield: 0,
      maxShield: 120,
      formIndex: 1,
    } as unknown as Asher);
    s.renderOverlays();
    expect(callLog.guidanceCalls).toBe(guidanceBeforeBoss + 1);
    assertMatchesFreshOracle('surviving boss present');
    s.sim.ashers.length = 0;

    // Invalidation C: touch mode toggle
    const guidanceBeforeTouch = callLog.guidanceCalls;
    s.touchTracker.onPointerDown({ pointerId: 1, wasTouch: true, nowMs: 20_000 });
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    s.renderOverlays();
    expect(callLog.guidanceCalls).toBe(guidanceBeforeTouch + 1);
    assertMatchesFreshOracle('touch mode enabled');

    // Invalidation D: saveFailed toggle
    const origGetLastSaveResult = store.getLastSaveResult.bind(store);
    const headerBeforeSaveFail = callLog.headerStatusCalls;
    const guidanceBeforeSaveFail = callLog.guidanceCalls;
    store.getLastSaveResult = () => ({ ok: false, error: 'quota' });
    s.metaStoreRevision += 1;
    s.renderOverlays();
    expect(callLog.headerStatusCalls).toBe(headerBeforeSaveFail + 1);
    expect(callLog.guidanceCalls).toBe(guidanceBeforeSaveFail + 1);
    assertMatchesFreshOracle('saveFailed=true');

    // Invalidation E: futureVersionConflict toggle
    const headerBeforeFuture = callLog.headerStatusCalls;
    const guidanceBeforeFuture = callLog.guidanceCalls;
    store.getLastSaveResult = () => ({ ok: false, error: 'future_version_conflict' });
    s.metaStoreRevision += 1;
    s.renderOverlays();
    expect(callLog.headerStatusCalls).toBe(headerBeforeFuture + 1);
    expect(callLog.guidanceCalls).toBe(guidanceBeforeFuture + 1);
    assertMatchesFreshOracle('futureVersionConflict=true');

    // Restore normal save result
    store.getLastSaveResult = origGetLastSaveResult;
    s.metaStoreRevision += 1;
    s.renderOverlays();

    // Invalidation F: affordableBonusIds sequence change with identical count (1 -> 1, different ID)
    const origGetCatalogSnapshot = store.getCatalogSnapshot.bind(store);
    const baseSnap = origGetCatalogSnapshot();
    const makeSingleBonusSnap = (targetId: MetaBonusId): MetaCatalogSnapshot => ({
      ...baseSnap,
      ash: 20,
      bonuses: baseSnap.bonuses.map((b) => ({
        ...b,
        level: 0,
        isMaxed: false,
        canAfford: b.id === targetId,
        nextCost: b.id === targetId ? 20 : 80,
      })),
    });
    s.lastFatalTurretHit = { isSelfBurn: true, isBoss: false };
    store.getCatalogSnapshot = () => makeSingleBonusSnap('cooling_manifold');
    s.metaStoreRevision += 1;
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('散热歧管');

    const guidanceBeforeSeqSwap = callLog.guidanceCalls;
    store.getCatalogSnapshot = () => makeSingleBonusSnap('hull_reinforce');
    s.metaStoreRevision += 1;
    s.renderOverlays();
    expect(callLog.guidanceCalls).toBe(guidanceBeforeSeqSwap + 1);
    expect(s.armoryNoticeLabel.text).toContain('壁垒补强');

    // Restore snapshot & test real store upgrade (Ash & affordable set change)
    store.getCatalogSnapshot = origGetCatalogSnapshot;
    const headerBeforeUpgrade = callLog.headerStatusCalls;
    const guidanceBeforeUpgrade = callLog.guidanceCalls;
    const upg = store.purchaseBonus('hull_reinforce');
    expect(upg.ok).toBe(true);
    s.renderOverlays();
    expect(callLog.headerStatusCalls).toBe(headerBeforeUpgrade + 1);
    expect(callLog.guidanceCalls).toBe(guidanceBeforeUpgrade + 1);
    assertMatchesFreshOracle('after upgradeBonus');

    // Invalidation G: close & reopen Armory invalidates caches cleanly
    const headerBeforeReopen = callLog.headerStatusCalls;
    const guidanceBeforeReopen = callLog.guidanceCalls;
    s.closeArmoryResumeRun();
    s.renderOverlays();
    expect(s.ac?.h).toBeNull();
    expect(s.ac?.g).toBeNull();
    s.openArmory(0);
    s.renderOverlays();
    expect(callLog.headerStatusCalls).toBe(headerBeforeReopen + 1);
    expect(callLog.guidanceCalls).toBe(guidanceBeforeReopen + 1);

    // Cleanup via shutdown clears cached Armory derived state
    s.events.emit('shutdown');
    expect(s.ac?.h).toBeNull();
    expect(s.ac?.g).toBeNull();
  });
});

describe('[R140 · @tide-qa P2] Top Boss HP Bar Walk-In Text Contrast Floor', () => {
  it('applies smooth monotonic clamp(sqrt(a)*1.12, a, 1) to bossBarName/Form/Hp labels while keeping panel backdrop 0x0b0e14 at raw alpha a and achieving WCAG AA+ contrast at a=0.58', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'combat';

    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.panelY = 66;
    bar.panelHeight = 42;
    bar.x = 62;
    bar.width = 416;
    bar.hpCurrent = 560;
    bar.hpMax = 560;
    bar.hpRatio = 1;
    bar.hpTrailRatio = 1;
    bar.shieldCurrent = 0;
    bar.shieldRatio = 0;
    bar.displayName = '执潮者·铁脊';
    bar.formLabel = 'Ⅰ 铁脊坚壁';
    bar.formIndex = 1;
    bar.phaseFlashAlpha = 0;
    bar.phaseBarFlashT = 0;
    bar.justShiftedPhase = false;
    bar.profile = { barTrim: 0xd97706, barFill: 0xef4444 };

    const sampleAlphas = [0.02, 0.25, 0.58, 0.8, 1.0] as const;
    let prevLabelAlpha = -1;

    for (const a of sampleAlphas) {
      bar.alpha = a;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);

      const expectedLabelAlpha = clamp(Math.sqrt(a) * 1.12, a, 1);
      expect(s.bossBarNameLabel.visible, `a=${a}: name visible`).toBe(true);
      expect(s.bossBarFormLabel.visible, `a=${a}: form visible`).toBe(true);
      expect(s.bossBarHpLabel.visible, `a=${a}: hp visible`).toBe(true);
      expect(s.bossBarNameLabel.alpha, `a=${a}: name alpha`).toBeCloseTo(expectedLabelAlpha, 6);
      expect(s.bossBarFormLabel.alpha, `a=${a}: form alpha`).toBeCloseTo(expectedLabelAlpha, 6);
      expect(s.bossBarHpLabel.alpha, `a=${a}: hp alpha`).toBeCloseTo(expectedLabelAlpha, 6);
      expect(s.bossBarNameLabel.alpha, `a=${a}: monotonic`).toBeGreaterThanOrEqual(prevLabelAlpha);
      prevLabelAlpha = s.bossBarNameLabel.alpha;

      // Panel backdrop 0x0b0e14 MUST strictly keep raw alpha `a` (never occludes walk-in Boss silhouette)
      const panelBackdrop = s.hudGfx.rects.find(
        (r) => r.color === 0x0b0e14 && r.x === 52 && r.y === bar.panelY && r.w === 436 && r.h === bar.panelHeight,
      );
      expect(panelBackdrop, `a=${a}: panel backdrop rect exists`).toBeDefined();
      expect(panelBackdrop!.alpha, `a=${a}: panel backdrop strictly keeps raw a`).toBeCloseTo(a, 6);

      // Header strip 0x151b26 MUST strictly keep raw 0.9 * a
      const headerStrip = s.hudGfx.rects.find(
        (r) => r.color === 0x151b26 && r.x === 56 && r.y === bar.panelY + 2 && r.w === 428,
      );
      expect(headerStrip, `a=${a}: header strip exists`).toBeDefined();
      expect(headerStrip!.alpha, `a=${a}: header strip strictly keeps 0.9*a`).toBeCloseTo(0.9 * a, 6);

      if (a === 0.58) {
        // @tide-qa P2 acceptance threshold: >= 0.85 at mid walk-in a=0.58
        expect(s.bossBarNameLabel.alpha).toBeGreaterThanOrEqual(0.85);
        expect(s.bossBarFormLabel.alpha).toBeGreaterThanOrEqual(0.85);
        expect(s.bossBarHpLabel.alpha).toBeGreaterThanOrEqual(0.85);

        // Composited WCAG contrast over translucent panel header on bright slate highlight (0x475569)
        const sceneBehind = parseHexColor(0x475569);
        const compositedPanel = blendOver(parseHexColor(0x0b0e14), a, sceneBehind);
        const compositedHeader = blendOver(parseHexColor(0x151b26), 0.9 * a, compositedPanel);

        const nameColor = String(s.bossBarNameLabel.style.color ?? '#f8fafc');
        const hpColor = String(s.bossBarHpLabel.style.color ?? '#f4efe6');
        const formColor = String(s.bossBarFormLabel.style.color ?? '#f8fafc');

        const nameCrNew = contrastRatio(
          blendOver(parseHexColor(nameColor), s.bossBarNameLabel.alpha, compositedHeader),
          compositedHeader,
        );
        const hpCrNew = contrastRatio(
          blendOver(parseHexColor(hpColor), s.bossBarHpLabel.alpha, compositedHeader),
          compositedHeader,
        );
        const formCrNew = contrastRatio(
          blendOver(parseHexColor(formColor), s.bossBarFormLabel.alpha, compositedHeader),
          compositedHeader,
        );
        const nameCrOld = contrastRatio(
          blendOver(parseHexColor(nameColor), a, compositedHeader),
          compositedHeader,
        );

        expect(nameCrNew, 'a=0.58 name composited WCAG contrast >= 7.0:1').toBeGreaterThanOrEqual(7.0);
        expect(hpCrNew, 'a=0.58 hp composited WCAG contrast >= 7.0:1').toBeGreaterThanOrEqual(7.0);
        expect(formCrNew, 'a=0.58 form composited WCAG contrast >= 5.5:1').toBeGreaterThanOrEqual(5.5);
        expect(nameCrNew - nameCrOld, 'significant WCAG contrast lift over linear a=0.58').toBeGreaterThanOrEqual(3.5);
      }

      if (a === 1.0) {
        expect(s.bossBarNameLabel.alpha).toBe(1);
        expect(s.bossBarFormLabel.alpha).toBe(1);
        expect(s.bossBarHpLabel.alpha).toBe(1);
      }
    }

    // At bar.alpha = 0 (<= 0.01), all labels hide cleanly (0 sudden flash)
    bar.alpha = 0;
    s.hudGfx.clear();
    s.drawBossHudAndWarning(s.hudGfx);
    expect(s.bossBarNameLabel.visible).toBe(false);
    expect(s.bossBarFormLabel.visible).toBe(false);
    expect(s.bossBarHpLabel.visible).toBe(false);
  });
});
