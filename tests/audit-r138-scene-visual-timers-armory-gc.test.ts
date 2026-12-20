import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { getCardVisualMeta } from '../src/data/cardsExpansion.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  TURRET_X,
  TURRET_Y,
  createSimState,
  turretDefToCreateSimOptions,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import type {
  MetaBonusId,
  MetaCardCatalogEntry,
  MetaCatalogSnapshot,
  MetaLoadStatus,
} from '../src/meta/index.ts';
import type {
  ArmoryGuidanceInput,
  ArmoryHeaderStatusOptions,
  FormatArmoryBonusSubtextInput,
  ArmoryCardTileSubtextInput,
  SettlementFatalCause,
} from '../src/game/settlementFlow.ts';
import type { Rect } from '../src/game/armoryShowcaseRenderer.ts';

const settlementCallLog = vi.hoisted(() => ({
  headerOpts: new Set<object>(),
  guidanceInputs: new Set<object>(),
  guidanceBonusIdArrays: new Set<object>(),
  cardSubInputs: new Set<object>(),
  bonusSubInputs: new Set<object>(),
  headerCalls: 0,
  guidanceCalls: 0,
  cardSubCalls: 0,
  bonusSubCalls: 0,
  reset() {
    this.headerOpts.clear();
    this.guidanceInputs.clear();
    this.guidanceBonusIdArrays.clear();
    this.cardSubInputs.clear();
    this.bonusSubInputs.clear();
    this.headerCalls = 0;
    this.guidanceCalls = 0;
    this.cardSubCalls = 0;
    this.bonusSubCalls = 0;
  },
}));

vi.mock('../src/game/settlementFlow.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/game/settlementFlow.ts')>();
  return {
    ...actual,
    formatArmoryHeaderStatus: (
      status: MetaLoadStatus,
      options?: ArmoryHeaderStatusOptions,
    ) => {
      settlementCallLog.headerCalls += 1;
      if (options) {
        settlementCallLog.headerOpts.add(options);
      }
      return actual.formatArmoryHeaderStatus(status, options);
    },
    computeArmoryGuidanceView: (input: ArmoryGuidanceInput) => {
      settlementCallLog.guidanceCalls += 1;
      settlementCallLog.guidanceInputs.add(input);
      if (input.affordableBonusIds) {
        settlementCallLog.guidanceBonusIdArrays.add(input.affordableBonusIds);
      }
      return actual.computeArmoryGuidanceView(input);
    },
    formatArmoryCardTileSubtext: (input: ArmoryCardTileSubtextInput) => {
      settlementCallLog.cardSubCalls += 1;
      settlementCallLog.cardSubInputs.add(input);
      return actual.formatArmoryCardTileSubtext(input);
    },
    formatArmoryBonusSubtext: (input: FormatArmoryBonusSubtextInput) => {
      settlementCallLog.bonusSubCalls += 1;
      settlementCallLog.bonusSubInputs.add(input);
      return actual.formatArmoryBonusSubtext(input);
    },
  };
});

interface RecordedDraw {
  readonly kind: 'rect' | 'tri';
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const { MockSceneBase, SpyGraphics } = vi.hoisted(() => {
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
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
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
    public nanCount = 0;
    public draws: RecordedDraw[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.draws.length = 0;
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
      this.draws.push({ kind: 'rect', color: this.color, alpha: this.alpha, x, y, w, h });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillCircle(x: number, y: number, r: number): this {
      this.checkNums(x, y, r);
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkNums(x, y, r);
      return this;
    }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
      this.checkNums(x0, y0, x1, y1, x2, y2, this.alpha);
      const minX = Math.min(x0, x1, x2);
      const minY = Math.min(y0, y1, y2);
      this.draws.push({
        kind: 'tri',
        color: this.color,
        alpha: this.alpha,
        x: minX,
        y: minY,
        w: Math.max(x0, x1, x2) - minX,
        h: Math.max(y0, y1, y2) - minY,
      });
      return this;
    }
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

  return { MockSceneBase, SpyGraphics };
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
  computeArmoryGuidanceView as realComputeArmoryGuidanceView,
  formatArmoryBonusSubtext as realFormatArmoryBonusSubtext,
  formatArmoryCardTileSubtext as realFormatArmoryCardTileSubtext,
  formatArmoryHeaderStatus as realFormatArmoryHeaderStatus,
} from '../src/game/settlementFlow.ts';

interface SpyGfxInst {
  draws: RecordedDraw[];
  nanCount: number;
  clear(): SpyGfxInst;
}

interface TextSlotProbe {
  titleText: { text: string; visible: boolean };
  subText: { text: string; visible: boolean };
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  worldGfx: SpyGfxInst;
  fxGfx: SpyGfxInst;
  hudGfx: SpyGfxInst;
  overlayGfx: SpyGfxInst;
  armoryOpen: boolean;
  armoryNotice: string;
  lastFatalTurretHit: SettlementFatalCause | null;
  metaStore: {
    addAsh?: (amount: number) => void;
    getSave?: () => { ash: number };
    getCatalogSnapshot: () => MetaCatalogSnapshot;
    getLastSaveResult: () => { ok: boolean; errorKind?: string };
  };
  getMetaStore(): {
    getCatalogSnapshot: () => MetaCatalogSnapshot;
    getLastSaveResult: () => { ok: boolean; errorKind?: string };
  };
  metaStoreRevision: number;
  lastArmoryOverlayPulseFrame: number;
  lastArmoryOverlayLockedPulseFrame: number;
  armoryHeaderAsh: { text: string };
  armoryNoticeLabel: { text: string };
  armoryCardSlots: TextSlotProbe[];
  armoryBonusSlots: TextSlotProbe[];
  armoryUnlockableCardsScratch?: MetaCardCatalogEntry[];
  armoryAffordableBonusIdsScratch: MetaBonusId[];
  aegisDischargeFlashMs: number;
  aegisDischargeFlashBright: boolean;
  bossLawSweepMs: number;
  bossLawSweepBright: boolean;
  bossLawSweepLawKind: 1 | 2 | 3;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    inDangerZone?: boolean;
    bright: boolean;
  };
  coolantBackwashSweepTimerMs: number;
  coolantBackwashSweepTotalMs: number;
  coolantBackwashSweepBright: boolean;
  overheatUnlockReticleMs: number;
  reticleThrottleShiftMs: number;
  reticleThrottleShiftDir: -1 | 0 | 1;
  reticleHitConfirmMs: number;
  reticleHitConfirmTotalMs: number;
  reticleHitConfirmKind: 0 | 1 | 2 | 3 | 4 | 5;
  weldDroneLeftPulseMs: number;
  weldDroneRightPulseMs: number;
  weldDroneOptScratch: { weldPulse: number };
  kilnDraftWindPulseMs: number;
  kilnDraftWindPulseBright: boolean;
  thermalShieldPulseMs: number;
  thermalShieldPulseBright: boolean;
  armoryUnlockPulseMs: number;
  armoryUnlockPulseRect: Rect | null;
  armoryUnlockPulseDeferredInShowcase: boolean;
  armoryLockedPulseMs: number;
  armoryLockedPulseRect: Rect | null;
  showcaseLockedPulseMs: number;
  showcaseSwitchPulseMs: number;
  showcaseSwitchPulseDir: -1 | 0 | 1;
  thermalBrinkAudioCooldownMs: number;
  chamberReadyAudioCooldownMs: number;
  renderInterp: { snap(sim: SimState): void };
  turretShowcase: { isOpen(): boolean };
  updateVisualEffects(rawDtMs: number, effDtMs: number, alpha: number, strobeDtMs?: number): void;
  renderWorld(alpha: number): void;
  renderHud(): void;
  renderOverlays(): void;
  renderArmoryOverlay(g: SpyGfxInst): void;
  drawTurret(g: SpyGfxInst, fx: SpyGfxInst, angle: number, recoil: number, alpha?: number, hasPrior?: boolean): boolean;
  drawBossHudAndWarning(g: SpyGfxInst): void;
  syncBossPresentationSnapshot(dtMs: number, force?: boolean): void;
  renderWeldDrone(
    g: SpyGfxInst,
    x: number,
    y: number,
    radiusPx: number,
    side: -1 | 0 | 1,
    targetX: number,
    targetY: number,
    tier0Boosted: boolean,
    flashVisible: boolean,
    worldFlashIntensity: number,
  ): void;
  openArmory(lockMs?: number): void;
  openTurretShowcase(id: TurretId, mode: 'preview' | 'unlock', fromArmory?: boolean): void;
  resetArmoryOverlayCache(): void;
  formatBonusPerLevel(entry: MetaCatalogSnapshot['bonuses'][number]): string;
  formatBonusValue(entry: MetaCatalogSnapshot['bonuses'][number]): string;
  getSelectedArmoryTurretId(fallback: TurretId): TurretId;
  isMetaSaveFailed(): boolean;
  isMetaFutureVersionConflict(): boolean;
  isMetaPersistenceDisabled(): boolean;
  hasMidRunLoadoutChanged(): boolean;
  isActiveMidRunProgress(): boolean;
  findSurvivingSettlementBoss(): unknown;
  latchedBootSaveStatus: MetaLoadStatus | null;
}

const activeScenes: AshtideScene[] = [];

function mountScene(turretId: TurretId = 'ashrain'): { scene: AshtideScene; s: SceneProbe } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneProbe;
  const spec = TURRET_BY_ID[turretId];
  s.sim = createSimState(9138, turretDefToCreateSimOptions(spec));
  s.sim.phase = 'combat';
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
  s.prefersReducedMotion = false;
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeAshencrown(formIndex: 1 | 2 | 3): Asher {
  return {
    id: 9001,
    kind: 'tidebringer-ashencrown',
    name: '终烬执潮者',
    archetype: 'warden',
    tidebringerId: 'tidebringer-ashencrown',
    isBoss: true,
    entranceComplete: true,
    formIndex,
    x: TURRET_X,
    y: 260,
    vx: 0,
    vy: 18,
    speed: 18,
    radius: 44,
    hp: 3600,
    maxHp: 5000,
    shield: 400,
    maxShield: 800,
    armor: 14,
    hardness: 0.78,
    contactDamage: 40,
    reward: 300,
    hitFlashMs: 0,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    sc.events.emit('shutdown');
  }
  settlementCallLog.reset();
});

describe('[R138-3 · P1] Bounded & Finite Visual Flash, Pulse, and Audio-Cadence Timers', () => {
  it('1. heals non-finite / negative and caps over-cap combat flash timers (aegis, bossLawSweep, breachFlash, muzzleFlash, coolantBackwashSweep) + render guards', () => {
    const { s } = mountScene();
    s.sim.ashers = [makeAshencrown(2)];
    s.sim.tide = 20;
    s.renderInterp.snap(s.sim);
    s.syncBossPresentationSnapshot(16.67, false);
    const corruptVals = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -25] as const;

    // 1A. Non-finite / negative immediately heal to 0 & clear companion flags (both normal dt=16 and frozen effDt=0)
    for (const bad of corruptVals) {
      for (const effDt of [16, 0] as const) {
        s.aegisDischargeFlashMs = bad;
        s.aegisDischargeFlashBright = true;
        s.bossLawSweepMs = bad;
        s.bossLawSweepBright = true;
        s.breachFlashMs = bad;
        s.muzzleFlash.totalMs = 52;
        s.muzzleFlash.remainingMs = bad;
        s.coolantBackwashSweepTotalMs = 420;
        s.coolantBackwashSweepTimerMs = bad;
        s.coolantBackwashSweepBright = true;

        s.updateVisualEffects(16, effDt, 1, 16);

        expect(s.aegisDischargeFlashMs, `aegis bad=${bad} effDt=${effDt}`).toBe(0);
        expect(s.aegisDischargeFlashBright, `aegisBright cleared bad=${bad} effDt=${effDt}`).toBe(false);
        expect(s.bossLawSweepMs, `bossLaw bad=${bad} effDt=${effDt}`).toBe(0);
        expect(s.bossLawSweepBright, `bossLawBright cleared bad=${bad} effDt=${effDt}`).toBe(false);
        expect(s.breachFlashMs, `breach bad=${bad} effDt=${effDt}`).toBe(0);
        expect(s.muzzleFlash.remainingMs, `muzzle bad=${bad} effDt=${effDt}`).toBe(0);
        expect(s.coolantBackwashSweepTimerMs, `backwash timer bad=${bad} effDt=${effDt}`).toBe(0);
        expect(s.coolantBackwashSweepTotalMs, `backwash total bad=${bad} effDt=${effDt}`).toBe(0);
        expect(s.coolantBackwashSweepBright, `backwash bright bad=${bad} effDt=${effDt}`).toBe(false);
      }
    }

    // 1B. Corrupt muzzleFlash.totalMs heals to 52 and zeros remainingMs; over-cap totalMs clamps to 52
    for (const badTotal of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -10] as const) {
      s.muzzleFlash.totalMs = badTotal;
      s.muzzleFlash.remainingMs = 40;
      s.updateVisualEffects(16, 16, 1, 16);
      expect(s.muzzleFlash.totalMs, `muzzle badTotal=${badTotal}`).toBe(52);
      expect(s.muzzleFlash.remainingMs, `muzzle remaining zeroed badTotal=${badTotal}`).toBe(0);
    }

    // 1C. Over-cap finite values (999_999) clamp to exact max constants and decay cleanly to 0
    s.aegisDischargeFlashMs = 999_999;
    s.aegisDischargeFlashBright = true;
    s.bossLawSweepMs = 999_999;
    s.bossLawSweepBright = true;
    s.breachFlashMs = 999_999;
    s.muzzleFlash.totalMs = 999_999;
    s.muzzleFlash.remainingMs = 999_999;
    s.coolantBackwashSweepTotalMs = 999_999;
    s.coolantBackwashSweepTimerMs = 999_999;
    s.coolantBackwashSweepBright = true;

    s.updateVisualEffects(16, 16, 1, 16);

    expect(s.aegisDischargeFlashMs).toBe(220 - 16);
    expect(s.bossLawSweepMs).toBe(480 - 16);
    expect(s.breachFlashMs).toBe(260 - 16);
    expect(s.muzzleFlash.totalMs).toBe(52);
    expect(s.muzzleFlash.remainingMs).toBe(52 - 16);
    expect(s.coolantBackwashSweepTotalMs).toBe(420);
    expect(s.coolantBackwashSweepTimerMs).toBe(420 - 16);

    // Step 30 more 16ms frames (480ms total -> all must hit 0 and clear flags)
    for (let i = 0; i < 30; i += 1) {
      s.updateVisualEffects(16, 16, 1, 16);
    }
    expect(s.aegisDischargeFlashMs).toBe(0);
    expect(s.aegisDischargeFlashBright).toBe(false);
    expect(s.bossLawSweepMs).toBe(0);
    expect(s.bossLawSweepBright).toBe(false);
    expect(s.breachFlashMs).toBe(0);
    expect(s.muzzleFlash.remainingMs).toBe(0);
    expect(s.coolantBackwashSweepTimerMs).toBe(0);
    expect(s.coolantBackwashSweepTotalMs).toBe(0);
    expect(s.coolantBackwashSweepBright).toBe(false);

    // 1D. Direct render guards WITHOUT prior updateVisualEffects: positive control draws sweep; +Infinity / NaN must draw 0 stuck flashes & 0 NaN
    s.bossLawSweepMs = 240;
    s.bossLawSweepBright = true;
    s.bossLawSweepLawKind = 1;
    s.hudGfx.clear();
    s.drawBossHudAndWarning(s.hudGfx);
    expect(
      s.hudGfx.draws.some(
        (d) => d.kind === 'rect' && d.y === 110 && d.h === 18 && d.x >= 56 - 1e-4 && d.w > 0.5 && d.w < 420,
      ),
      'positive control: valid bossLawSweepMs=240 renders Live Law sweep band',
    ).toBe(true);

    for (const nonFinite of [Number.POSITIVE_INFINITY, Number.NaN] as const) {
      s.aegisDischargeFlashMs = nonFinite;
      s.aegisDischargeFlashBright = true;
      s.breachFlashMs = nonFinite;
      s.breachFlashTotalMs = 260;
      s.breachFlashPeakScale = 1;
      s.muzzleFlash.remainingMs = nonFinite;
      s.muzzleFlash.totalMs = 52;
      s.muzzleFlash.bright = true;
      s.bossLawSweepMs = nonFinite;
      s.bossLawSweepBright = true;
      s.bossLawSweepLawKind = 1;

      s.worldGfx.clear();
      s.fxGfx.clear();
      s.hudGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0, 1, false);
      s.drawBossHudAndWarning(s.hudGfx);

      expect(s.worldGfx.nanCount + s.fxGfx.nanCount + s.hudGfx.nanCount, `render nonFinite=${nonFinite}: 0 NaN`).toBe(0);
      expect(
        s.fxGfx.draws.some((d) => d.color === 0x38d9c4 || d.color === 0x7efce8 || d.color === 0xeab34c),
        `render nonFinite=${nonFinite}: 0 stuck aegis discharge rings`,
      ).toBe(false);
      expect(
        s.hudGfx.draws.some(
          (d) => d.kind === 'rect' && d.y === 110 && d.h === 18 && d.x >= 56 - 1e-4 && d.w > 0.5 && d.w < 420,
        ),
        `render nonFinite=${nonFinite}: 0 stuck bossLawSweep band`,
      ).toBe(false);
    }
  });

  it('2. heals non-finite / negative and caps over-cap reticle & expansion pulse timers (overheatUnlock, throttleShift, hitConfirm, weldDrone, kilnDraft, thermalShield) + render guards', () => {
    const { s } = mountScene();
    const corruptVals = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -15] as const;

    for (const bad of corruptVals) {
      s.overheatUnlockReticleMs = bad;
      s.reticleThrottleShiftMs = bad;
      s.reticleThrottleShiftDir = 1;
      s.reticleHitConfirmMs = bad;
      s.reticleHitConfirmKind = 5;
      s.weldDroneLeftPulseMs = bad;
      s.weldDroneRightPulseMs = bad;
      s.kilnDraftWindPulseMs = bad;
      s.kilnDraftWindPulseBright = true;
      s.thermalShieldPulseMs = bad;
      s.thermalShieldPulseBright = true;

      s.updateVisualEffects(16, 16, 1, 16);

      expect(s.overheatUnlockReticleMs, `overheatUnlock bad=${bad}`).toBe(0);
      expect(s.reticleThrottleShiftMs, `throttleShift bad=${bad}`).toBe(0);
      expect(s.reticleThrottleShiftDir, `throttleShiftDir cleared bad=${bad}`).toBe(0);
      expect(s.reticleHitConfirmMs, `hitConfirm bad=${bad}`).toBe(0);
      expect(s.reticleHitConfirmKind, `hitConfirmKind cleared bad=${bad}`).toBe(0);
      expect(s.weldDroneLeftPulseMs, `weldLeft bad=${bad}`).toBe(0);
      expect(s.weldDroneRightPulseMs, `weldRight bad=${bad}`).toBe(0);
      expect(s.kilnDraftWindPulseMs, `kilnDraft bad=${bad}`).toBe(0);
      expect(s.kilnDraftWindPulseBright, `kilnDraftBright cleared bad=${bad}`).toBe(false);
      expect(s.thermalShieldPulseMs, `thermalShield bad=${bad}`).toBe(0);
      expect(s.thermalShieldPulseBright, `thermalShieldBright cleared bad=${bad}`).toBe(false);
    }

    // Over-cap 999_999 clamps to exact constants (180, 160, 145, 420, 420, 420, 420)
    s.overheatUnlockReticleMs = 999_999;
    s.reticleThrottleShiftMs = 999_999;
    s.reticleThrottleShiftDir = -1;
    s.reticleHitConfirmMs = 999_999;
    s.reticleHitConfirmKind = 4;
    s.weldDroneLeftPulseMs = 999_999;
    s.weldDroneRightPulseMs = 999_999;
    s.kilnDraftWindPulseMs = 999_999;
    s.kilnDraftWindPulseBright = true;
    s.thermalShieldPulseMs = 999_999;
    s.thermalShieldPulseBright = true;

    s.updateVisualEffects(16, 16, 1, 16);

    expect(s.overheatUnlockReticleMs).toBe(180 - 16);
    expect(s.reticleThrottleShiftMs).toBe(160 - 16);
    expect(s.reticleHitConfirmMs).toBe(145 - 16);
    expect(s.weldDroneLeftPulseMs).toBe(420 - 16);
    expect(s.weldDroneRightPulseMs).toBe(420 - 16);
    expect(s.kilnDraftWindPulseMs).toBe(420 - 16);
    expect(s.thermalShieldPulseMs).toBe(420 - 16);

    for (let i = 0; i < 27; i += 1) {
      s.updateVisualEffects(16, 16, 1, 16);
    }
    expect(s.overheatUnlockReticleMs).toBe(0);
    expect(s.reticleThrottleShiftMs).toBe(0);
    expect(s.reticleThrottleShiftDir).toBe(0);
    expect(s.reticleHitConfirmMs).toBe(0);
    expect(s.reticleHitConfirmKind).toBe(0);
    expect(s.weldDroneLeftPulseMs).toBe(0);
    expect(s.weldDroneRightPulseMs).toBe(0);
    expect(s.kilnDraftWindPulseMs).toBe(0);
    expect(s.kilnDraftWindPulseBright).toBe(false);
    expect(s.thermalShieldPulseMs).toBe(0);
    expect(s.thermalShieldPulseBright).toBe(false);

    // Direct render guards for thermalShieldPulseMs, kilnDraftWindPulseMs, weldDrone pulses, and overheatUnlockReticleMs
    for (const nonFinite of [Number.POSITIVE_INFINITY, Number.NaN] as const) {
      s.thermalShieldPulseMs = nonFinite;
      s.thermalShieldPulseBright = true;
      s.overheatUnlockReticleMs = nonFinite;
      s.kilnDraftWindPulseMs = nonFinite;
      s.kilnDraftWindPulseBright = true;
      s.weldDroneLeftPulseMs = nonFinite;
      s.weldDroneRightPulseMs = nonFinite;

      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.worldGfx.nanCount + s.fxGfx.nanCount, `renderWorld nonFinite=${nonFinite}: 0 NaN`).toBe(0);
      expect(
        s.fxGfx.draws.some((d) => d.color === 0x5ea3cc || d.color === 0x7dd3fc),
        `renderWorld nonFinite=${nonFinite}: 0 overheatUnlock cyan rings`,
      ).toBe(false);

      const baselineTurretFx = new SpyGraphics();
      const baselineTurretWorld = new SpyGraphics();
      s.thermalShieldPulseMs = 0;
      s.drawTurret(baselineTurretWorld, baselineTurretFx, -Math.PI / 2, 0, 1, false);
      const baseCount = baselineTurretFx.draws.length;

      const badTurretFx = new SpyGraphics();
      const badTurretWorld = new SpyGraphics();
      s.thermalShieldPulseMs = nonFinite;
      s.drawTurret(badTurretWorld, badTurretFx, -Math.PI / 2, 0, 1, false);
      expect(badTurretFx.nanCount, `thermalShield nonFinite=${nonFinite}: 0 NaN`).toBe(0);
      expect(badTurretFx.draws.length, `thermalShield nonFinite=${nonFinite}: draws 0 capacitor pulse`).toBe(baseCount);

      const weldGfx = new SpyGraphics();
      s.renderWeldDrone(weldGfx, 96, 826, 12, -1, TURRET_X, TURRET_Y, false, true, 1);
      expect(weldGfx.nanCount, `weldDrone nonFinite=${nonFinite}: 0 NaN`).toBe(0);
      expect(s.weldDroneOptScratch.weldPulse, `weldDrone nonFinite=${nonFinite}: pulse clamped to 0`).toBe(0);
    }
  });

  it('3. heals non-finite / negative and caps over-cap Armory & Showcase UI pulse timers + cache-key & render guards', () => {
    const { scene, s } = mountScene();
    const dummyRect: Rect = { x: 40, y: 180, w: 220, h: 56 };
    let now = 2000;
    scene.update(now, 16);
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);

    // 3A. Armory pulse render & cache-key guard BEFORE update() with +Infinity / NaN
    for (const nonFinite of [Number.POSITIVE_INFINITY, Number.NaN] as const) {
      s.resetArmoryOverlayCache();
      s.armoryUnlockPulseMs = nonFinite;
      s.armoryUnlockPulseRect = dummyRect;
      s.armoryLockedPulseMs = nonFinite;
      s.armoryLockedPulseRect = dummyRect;
      s.overlayGfx.clear();
      s.renderOverlays();
      expect(s.overlayGfx.nanCount, `armory render nonFinite=${nonFinite}: 0 NaN`).toBe(0);
      expect(
        s.lastArmoryOverlayPulseFrame,
        `armory pulseFrame fails closed to 0 for ${nonFinite}`,
      ).toBe(0);
      expect(
        s.lastArmoryOverlayLockedPulseFrame,
        `armory lockedPulseFrame fails closed to 0 for ${nonFinite}`,
      ).toBe(0);
    }

    // 3B. Armory update() heals NaN/+Infinity/-15 -> 0 and clears rects; caps 999_999 to 420 / 360
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -15] as const) {
      s.armoryUnlockPulseMs = bad;
      s.armoryUnlockPulseRect = dummyRect;
      s.armoryUnlockPulseDeferredInShowcase = true;
      s.armoryLockedPulseMs = bad;
      s.armoryLockedPulseRect = dummyRect;
      now += 16;
      scene.update(now, 16);
      expect(s.armoryUnlockPulseMs, `armoryUnlock bad=${bad}`).toBe(0);
      expect(s.armoryUnlockPulseRect, `armoryUnlockRect cleared bad=${bad}`).toBeNull();
      expect(s.armoryUnlockPulseDeferredInShowcase, `armoryUnlockDeferred cleared bad=${bad}`).toBe(false);
      expect(s.armoryLockedPulseMs, `armoryLocked bad=${bad}`).toBe(0);
      expect(s.armoryLockedPulseRect, `armoryLockedRect cleared bad=${bad}`).toBeNull();
    }

    s.armoryUnlockPulseMs = 999_999;
    s.armoryUnlockPulseRect = dummyRect;
    s.armoryLockedPulseMs = 999_999;
    s.armoryLockedPulseRect = dummyRect;
    now += 16;
    scene.update(now, 16);
    expect(s.armoryUnlockPulseMs).toBe(420 - 16);
    expect(s.armoryLockedPulseMs).toBe(360 - 16);

    for (let i = 0; i < 27; i += 1) {
      now += 16;
      scene.update(now, 16);
    }
    expect(s.armoryUnlockPulseMs).toBe(0);
    expect(s.armoryUnlockPulseRect).toBeNull();
    expect(s.armoryLockedPulseMs).toBe(0);
    expect(s.armoryLockedPulseRect).toBeNull();

    // 3C. Showcase UI pulse timers: non-finite render guard + update() heal & cap (360 / 220)
    s.openTurretShowcase('ashrain', 'preview', true);
    expect(s.turretShowcase.isOpen()).toBe(true);

    for (const nonFinite of [Number.POSITIVE_INFINITY, Number.NaN] as const) {
      s.showcaseLockedPulseMs = nonFinite;
      s.showcaseSwitchPulseMs = nonFinite;
      s.showcaseSwitchPulseDir = 1;
      s.overlayGfx.clear();
      s.renderOverlays();
      expect(s.overlayGfx.nanCount, `showcase render nonFinite=${nonFinite}: 0 NaN`).toBe(0);
    }

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -12] as const) {
      s.showcaseLockedPulseMs = bad;
      s.showcaseSwitchPulseMs = bad;
      s.showcaseSwitchPulseDir = -1;
      now += 16;
      scene.update(now, 16);
      expect(s.showcaseLockedPulseMs, `showcaseLocked bad=${bad}`).toBe(0);
      expect(s.showcaseSwitchPulseMs, `showcaseSwitch bad=${bad}`).toBe(0);
      expect(s.showcaseSwitchPulseDir, `showcaseSwitchDir cleared bad=${bad}`).toBe(0);
    }

    s.showcaseLockedPulseMs = 999_999;
    s.showcaseSwitchPulseMs = 999_999;
    s.showcaseSwitchPulseDir = 1;
    now += 16;
    scene.update(now, 16);
    expect(s.showcaseLockedPulseMs).toBe(360 - 16);
    expect(s.showcaseSwitchPulseMs).toBe(220 - 16);

    for (let i = 0; i < 23; i += 1) {
      now += 16;
      scene.update(now, 16);
    }
    expect(s.showcaseLockedPulseMs).toBe(0);
    expect(s.showcaseSwitchPulseMs).toBe(0);
    expect(s.showcaseSwitchPulseDir).toBe(0);
  });

  it('4. heals non-finite / negative and caps over-cap audio cadence timers (thermalBrinkAudioCooldownMs=850, chamberReadyAudioCooldownMs=260) in BOTH combat & Armory', () => {
    const { scene, s } = mountScene('ridgebreaker');

    // 4A. Combat updateVisualEffects
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -10] as const) {
      s.thermalBrinkAudioCooldownMs = bad;
      s.chamberReadyAudioCooldownMs = bad;
      s.updateVisualEffects(16, 16, 1, 16);
      expect(s.thermalBrinkAudioCooldownMs, `combat thermalBrink bad=${bad}`).toBe(0);
      expect(s.chamberReadyAudioCooldownMs, `combat chamberReady bad=${bad}`).toBe(0);
    }

    s.thermalBrinkAudioCooldownMs = 999_999;
    s.chamberReadyAudioCooldownMs = 999_999;
    s.updateVisualEffects(16, 16, 1, 16);
    expect(s.thermalBrinkAudioCooldownMs).toBe(850 - 16);
    expect(s.chamberReadyAudioCooldownMs).toBe(260 - 16);

    // 4B. Armory update()
    let now = 3000;
    scene.update(now, 16);
    s.openArmory(0);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -10] as const) {
      s.thermalBrinkAudioCooldownMs = bad;
      s.chamberReadyAudioCooldownMs = bad;
      now += 16;
      scene.update(now, 16);
      expect(s.thermalBrinkAudioCooldownMs, `armory thermalBrink bad=${bad}`).toBe(0);
      expect(s.chamberReadyAudioCooldownMs, `armory chamberReady bad=${bad}`).toBe(0);
    }

    s.thermalBrinkAudioCooldownMs = 999_999;
    s.chamberReadyAudioCooldownMs = 999_999;
    now += 20;
    scene.update(now, 20);
    expect(s.thermalBrinkAudioCooldownMs).toBe(850 - 20);
    expect(s.chamberReadyAudioCooldownMs).toBe(260 - 20);

    // Valid in-range values still decay cleanly and ignore backwards clock
    s.thermalBrinkAudioCooldownMs = 600;
    s.chamberReadyAudioCooldownMs = 200;
    now += 40;
    scene.update(now, 40);
    expect(s.thermalBrinkAudioCooldownMs).toBe(560);
    expect(s.chamberReadyAudioCooldownMs).toBe(160);
    // Backwards clock does not accelerate decay
    scene.update(now - 30, 40);
    expect(s.thermalBrinkAudioCooldownMs).toBe(560);
    expect(s.chamberReadyAudioCooldownMs).toBe(160);
  });
});

describe('[R138-4B · P2] Zero-GC renderArmoryOverlay() 60Hz Scratch Structs', () => {
  it('reuses a single hoisted scratch struct per helper + armoryUnlockableCardsScratch across 60 consecutive 60Hz frames with zero stale-field bleed', () => {
    const { s } = mountScene();
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);

    // Verify hoisted unlockable-cards scratch exists on scene instance
    expect(Array.isArray(s.armoryUnlockableCardsScratch)).toBe(true);
    const unlockableRef = s.armoryUnlockableCardsScratch;
    const bonusIdsRef = s.armoryAffordableBonusIdsScratch;

    settlementCallLog.reset();

    // Render 60 consecutive 60Hz frames simulating active armoryUnlockPulseMs animation
    const pulseRect: Rect = { x: 40, y: 180, w: 220, h: 56 };
    for (let frame = 0; frame < 60; frame += 1) {
      s.armoryUnlockPulseMs = Math.max(1, 420 - frame * 7);
      s.armoryUnlockPulseRect = pulseRect;
      s.overlayGfx.clear();
      s.renderArmoryOverlay(s.overlayGfx);
    }

    expect(settlementCallLog.headerCalls).toBe(60);
    expect(settlementCallLog.guidanceCalls).toBe(60);
    expect(settlementCallLog.cardSubCalls).toBeGreaterThanOrEqual(60);
    expect(settlementCallLog.bonusSubCalls).toBe(60 * 4);

    // Single reusable scratch object per helper across all 60 frames & all card/bonus loop iterations!
    expect(settlementCallLog.headerOpts.size, 'formatArmoryHeaderStatus reuses 1 scratch options object').toBe(1);
    expect(settlementCallLog.guidanceInputs.size, 'computeArmoryGuidanceView reuses 1 scratch input object').toBe(1);
    expect(
      settlementCallLog.guidanceBonusIdArrays.size,
      'computeArmoryGuidanceView reuses 1 affordableBonusIds scratch array',
    ).toBe(1);
    expect(
      settlementCallLog.guidanceBonusIdArrays.has(bonusIdsRef),
      'affordableBonusIds scratch matches armoryAffordableBonusIdsScratch',
    ).toBe(true);
    expect(
      settlementCallLog.cardSubInputs.size,
      'formatArmoryCardTileSubtext reuses 1 scratch input object across all card slots & frames',
    ).toBe(1);
    expect(
      settlementCallLog.bonusSubInputs.size,
      'formatArmoryBonusSubtext reuses 1 scratch input object across all bonus slots & frames',
    ).toBe(1);
    expect(s.armoryUnlockableCardsScratch).toBe(unlockableRef);

    // Verify zero stale-field bleed between defeat + save-error state and calm combat mid-run state
    const store = s.getMetaStore();
    const origGetLastSaveResult = store.getLastSaveResult.bind(store);
    const origGetCatalogSnapshot = store.getCatalogSnapshot.bind(store);

    // Frame A: Defeat with saveFailed=true, self-burn fatal cause, and 500 Ash affordable bonuses
    const baseSnapshot = origGetCatalogSnapshot();
    const richSnapshot: MetaCatalogSnapshot = {
      ...baseSnapshot,
      ash: 500,
      bonuses: baseSnapshot.bonuses.map((b) => ({
        ...b,
        level: 0,
        isMaxed: false,
        canAfford: true,
        nextCost: 20,
      })),
    };
    store.getCatalogSnapshot = () => richSnapshot;
    store.getLastSaveResult = () => ({ ok: false, errorKind: 'quota' });
    s.metaStoreRevision += 1;
    s.sim.phase = 'defeat';
    s.lastFatalTurretHit = { isSelfBurn: true, isBoss: false };
    s.armoryNotice = '';
    s.renderArmoryOverlay(s.overlayGfx);
    expect(s.armoryHeaderAsh.text).toContain('保存失败');

    // Frame B: Defeat with saveFailed=false -> recommended bonus tag appears on cooling_manifold only (no bleed to other bonus tiles!)
    store.getLastSaveResult = () => ({ ok: true });
    s.metaStoreRevision += 1;
    s.renderArmoryOverlay(s.overlayGfx);
    expect(s.armoryHeaderAsh.text).not.toContain('保存失败');
    const coolingIdx = richSnapshot.bonuses.findIndex((b) => b.id === 'cooling_manifold');
    expect(coolingIdx).toBeGreaterThanOrEqual(0);
    expect(s.armoryBonusSlots[coolingIdx]!.subText.text).toContain('★推荐');
    for (let i = 0; i < richSnapshot.bonuses.length; i += 1) {
      if (i !== coolingIdx) {
        expect(
          s.armoryBonusSlots[i]!.subText.text,
          `bonus slot ${i} has no stale recommendedReasonTag bleed`,
        ).not.toContain('★推荐');
      }
    }

    // Frame C: Switch back to combat phase with default snapshot -> verify ALL header, guidance, card & bonus texts match fresh calls bit-for-bit
    store.getCatalogSnapshot = origGetCatalogSnapshot;
    store.getLastSaveResult = origGetLastSaveResult;
    s.metaStoreRevision += 1;
    s.sim.phase = 'combat';
    s.lastFatalTurretHit = null;
    s.armoryNotice = '';
    s.renderArmoryOverlay(s.overlayGfx);

    const freshSnapshot = origGetCatalogSnapshot();
    const expectedHeader = realFormatArmoryHeaderStatus(freshSnapshot.loadStatus, {
      saveFailed: s.isMetaSaveFailed(),
      futureVersionConflict: s.isMetaFutureVersionConflict(),
      latchedBootStatus: s.latchedBootSaveStatus,
    });
    expect(s.armoryHeaderAsh.text).toBe(`灰烬 ${freshSnapshot.ash} · ${expectedHeader.label}`);

    const expectedUnlockable = freshSnapshot.cards.filter((c) => !c.starter);
    expect(s.armoryUnlockableCardsScratch?.length).toBe(expectedUnlockable.length);
    const selectedTurretId = s.getSelectedArmoryTurretId(freshSnapshot.selectedTurretId);
    for (let i = 0; i < expectedUnlockable.length && i < s.armoryCardSlots.length; i += 1) {
      const entry = expectedUnlockable[i]!;
      const expectedCardSub = realFormatArmoryCardTileSubtext({
        id: entry.id,
        cost: entry.cost,
        unlocked: entry.unlocked,
        summary: getCardVisualMeta(entry.id)?.cardSummary ?? entry.summary,
        excludedTurrets: entry.def.draftPolicy.excludedTurrets,
        selectedTurretId,
      });
      expect(
        s.armoryCardSlots[i]!.subText.text,
        `card slot ${i} (${entry.id}) matches fresh call with zero stale excludedTurrets bleed`,
      ).toBe(expectedCardSub);
    }

    const expectedGuidance = realComputeArmoryGuidanceView({
      affordableTurrets: freshSnapshot.turrets.filter((t) => !t.unlocked && t.canAfford).length,
      affordableCards: expectedUnlockable.filter((c) => !c.unlocked && c.canAfford).length,
      affordableBonuses: freshSnapshot.bonuses.filter((b) => !b.isMaxed && b.canAfford).length,
      isTouchMode: false,
      isFromEndScreen: false,
      midRunChanged: s.hasMidRunLoadoutChanged(),
      activeMidRunProgress: s.isActiveMidRunProgress(),
      saveFailed: s.isMetaSaveFailed(),
      devCardsReadOnly: s.isMetaPersistenceDisabled(),
      nextCheapestUnlock: freshSnapshot.milestones.nextCheapestUnlock,
      hasLockedTurret: freshSnapshot.milestones.nextLockedTurret !== null,
      futureVersionConflict: s.isMetaFutureVersionConflict(),
      lastDefeatCause: null,
      lastDefeatHadBoss: false,
      affordableBonusIds: freshSnapshot.bonuses.filter((b) => !b.isMaxed && b.canAfford).map((b) => b.id),
    });
    expect(s.armoryNoticeLabel.text).toBe(expectedGuidance.defaultNotice);

    for (let i = 0; i < freshSnapshot.bonuses.length && i < s.armoryBonusSlots.length; i += 1) {
      const entry = freshSnapshot.bonuses[i]!;
      const expectedBonusSub = realFormatArmoryBonusSubtext({
        isMaxed: entry.isMaxed,
        level: entry.level,
        nextCost: entry.nextCost,
        perLevelText: s.formatBonusPerLevel(entry),
        currentValueText: s.formatBonusValue(entry),
        recommendedReasonTag: null,
      });
      expect(
        s.armoryBonusSlots[i]!.subText.text,
        `bonus slot ${i} (${entry.id}) matches fresh call with zero stale bleed`,
      ).toBe(expectedBonusSub);
    }
  });
});
