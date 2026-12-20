import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  REDLINE_ENTER_FLASH_MS,
  THROTTLE_SWITCH_FLASH_MS,
} from '../src/render/throttleRedline.ts';
import {
  CLIMAX_OUTRO_RECEDE_END_MS,
  type ClimaxVictoryOutroController,
} from '../src/render/victoryOutro.ts';
import { SETTLEMENT_ROLL_DURATION_MS } from '../src/game/settlementFlow.ts';
import {
  createSimState,
  turretDefToCreateSimOptions,
  type SimState,
} from '../src/sim/index.ts';

interface RecordedDraw {
  readonly kind: 'rect' | 'tri';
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
    public width = 84;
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
    public clearCalls = 0;
    public nanCount = 0;
    public draws: RecordedDraw[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.clearCalls += 1;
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

interface SpyGfxInst {
  clearCalls: number;
  draws: RecordedDraw[];
  nanCount: number;
  clear(): SpyGfxInst;
}

interface TextProbe {
  text: string;
  visible: boolean;
  alpha: number;
  style: { color?: string };
  setVisible(v: boolean): TextProbe;
  setAlpha(a: number): TextProbe;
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
  audioPillHovered: boolean;
  windowBlurred: boolean;
  keyboardFocusedUpgradeIndex: number;
  touchSettlementPressedTargetId: 'cta' | 'restart' | null;
  touchTracker: {
    isTouchModeActive(): boolean;
    onPointerDown(ev: {
      pointerId: number;
      x: number;
      y: number;
      wasTouch: boolean;
      nowMs: number;
    }): void;
    onPointerUp(pointerId: number, nowMs: number): void;
  };
  soundEngine: {
    playThrottleChange: ReturnType<typeof vi.fn>;
    playTideChime: ReturnType<typeof vi.fn>;
  };
  throttleSwitchFlashMs: number;
  redlineEnterFlashMs: number;
  throttleCacheSwitchMs: number;
  throttleCacheRedlineEnterMs: number;
  manualCoolEngageMs: number;
  reticleChamberReadyMs: number;
  reticleCounterplayBreakMs: number;
  reticleCounterplayBreakKind: number;
  reticleCounterplayBreakVisualActive: boolean;
  reticleCounterplayBreakCooldownMs: number;
  bannerTimerMs: number;
  bannerSubtitleText: string;
  bannerSuppressedByDebut: boolean;
  bannerLabel: TextProbe;
  bossPhaseSubLabel?: TextProbe;
  sweepCalloutTimerMs: number;
  sweepCalloutIsBossPriority: boolean;
  sweepCalloutBossKind: 'interrupt' | 'tether' | 'vent' | null;
  sweepCalloutLabel: TextProbe;
  onboardingHintMs: number;
  onboardingHintLabel: TextProbe;
  a11yToastMs: number;
  a11yToastLabel: TextProbe;
  audioPillHoverHintLabel?: TextProbe;
  showcaseInsufficientHintMs: number;
  showcaseInsufficientHintText: string;
  defenseHpTrailHoldMs: number;
  defenseHpTrailRatio: number;
  endCooldownMs: number;
  upgradeInputLockMs: number;
  armoryInputLockMs: number;
  settlementRollMs: number;
  settlementRollTickMs: number;
  settlementRollChimePlayed: boolean;
  lastPausedBackdropMode: number;
  breachFlashMs: number;
  activeBanishedPhantomCount: number;
  lastRunSettlement: { totalAshEarned: number; finalTide: number; kills: number } | null;
  climaxVictoryTriggeredThisRun: boolean;
  climaxVictoryOutro: ClimaxVictoryOutroController;
  lastSettlementClimaxAct3Active: boolean | null;
  lastSettlementClimaxReducedMotion?: boolean;
  overlayTitle: TextProbe;
  upgradeSubHint: TextProbe;
  turretShowcase: { isOpen(): boolean };
  renderInterp: { snap(sim: SimState): void };
  updateVisualEffects(rawDtMs: number, effDtMs: number, alpha: number, strobeDtMs?: number): void;
  sampleThrottleRedlineState(): {
    switchFlashAlpha: number;
    redlineEnterFlashAlpha: number;
  };
  drawBottomBarThrottleControls(
    g: SpyGfxInst,
    state: {
      hasSimThrottle: boolean;
      tier: number;
      tierLabel: string;
      turretTierColor: number;
      switchFlashAlpha: number;
    },
  ): void;
  renderHud(): void;
  renderOverlays(): void;
  renderUpgradeOverlay(g: SpyGfxInst): void;
  openArmory(lockMs?: number): void;
  openTurretShowcase(id: TurretId, mode: 'preview' | 'unlock', fromArmory?: boolean): void;
  cycleFlashAccessibility(): void;
  consumeSimEvents(events: ReadonlyArray<Record<string, unknown>>): void;
  resetSettlementOverlayCache(): void;
  events: { emit(ev: string): void };
}

const activeScenes: AshtideScene[] = [];

function mountScene(turretId: TurretId = 'ashrain'): { scene: AshtideScene; s: SceneProbe } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneProbe;
  const spec = TURRET_BY_ID[turretId];
  s.sim = createSimState(9140, turretDefToCreateSimOptions(spec));
  s.sim.phase = 'combat';
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
  };
  s.prefersReducedMotion = false;
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function blendOver(
  fg: readonly [number, number, number],
  alpha: number,
  bg: readonly [number, number, number],
): [number, number, number] {
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ];
}

function srgbChannelToLinear(c255: number): number {
  const c = c255 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function relativeLuminance(rgb: readonly [number, number, number]): number {
  return (
    0.2126 * srgbChannelToLinear(rgb[0]) +
    0.7152 * srgbChannelToLinear(rgb[1]) +
    0.0722 * srgbChannelToLinear(rgb[2])
  );
}

function contrastRatio(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as SceneProbe).events.emit('shutdown');
  }
});

describe('R140-2 [P1] Elapsed Flash Cache Busting & 12 Remaining Scene Timers + Settlement Roll Sanitization', () => {
  const CORRUPT_VALUES = [
    Number.NaN,
    -50,
    Number.NEGATIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  ] as const;

  it('1. throttleSwitchFlashMs & redlineEnterFlashMs self-heal NaN/<0/±Inf to maxMs, stop HUD cache busting & stuck active border, and preserve finite finished sentinels (999/9999)', () => {
    const { scene, s } = mountScene('ashrain');

    // A) Corrupt values heal to finished maxMs on single updateVisualEffects()
    for (const bad of CORRUPT_VALUES) {
      s.throttleSwitchFlashMs = bad;
      s.redlineEnterFlashMs = bad;
      s.updateVisualEffects(16, 16, 1, 16);
      expect(s.throttleSwitchFlashMs, `throttleSwitchFlashMs(${String(bad)}) heals to ${THROTTLE_SWITCH_FLASH_MS}`).toBe(THROTTLE_SWITCH_FLASH_MS);
      expect(s.redlineEnterFlashMs, `redlineEnterFlashMs(${String(bad)}) heals to ${REDLINE_ENTER_FLASH_MS}`).toBe(REDLINE_ENTER_FLASH_MS);

      // HUD throttle state cache stabilizes (no NaN === NaN -> false thrash)
      const st = s.sampleThrottleRedlineState();
      expect(st.switchFlashAlpha).toBe(0);
      expect(st.redlineEnterFlashAlpha).toBe(0);
      expect(s.throttleCacheSwitchMs).toBe(THROTTLE_SWITCH_FLASH_MS);
      expect(s.throttleCacheRedlineEnterMs).toBe(REDLINE_ENTER_FLASH_MS);

      // Bottom-bar throttle '-' and '+' button trims use neutral 0x6a7380 (NOT stuck on active tier highlight 0x38bdf8)
      s.hudGfx.clear();
      s.drawBottomBarThrottleControls(s.hudGfx, {
        hasSimThrottle: true,
        tier: 2,
        tierLabel: '急射',
        turretTierColor: 0x38bdf8,
        switchFlashAlpha: 0,
      });
      const neutralTrims = s.hudGfx.draws.filter((d) => d.color === 0x6a7380);
      expect(neutralTrims.length, 'down/up trims must use neutral 0x6a7380 when flash is healed').toBeGreaterThanOrEqual(8);
    }

    // B) Finished sentinels (999, 9999) used by existing test fixtures preserve finished semantics & remain finite
    s.throttleSwitchFlashMs = 9999;
    s.redlineEnterFlashMs = 999;
    s.updateVisualEffects(16, 16, 1, 16);
    expect(Number.isFinite(s.throttleSwitchFlashMs)).toBe(true);
    expect(s.throttleSwitchFlashMs).toBeGreaterThanOrEqual(THROTTLE_SWITCH_FLASH_MS);
    expect(Number.isFinite(s.redlineEnterFlashMs)).toBe(true);
    expect(s.redlineEnterFlashMs).toBeGreaterThanOrEqual(REDLINE_ENTER_FLASH_MS);
    const stFinished = s.sampleThrottleRedlineState();
    expect(stFinished.switchFlashAlpha).toBe(0);
    expect(stFinished.redlineEnterFlashAlpha).toBe(0);

    // C) Direct consumer-side guards (sampleThrottleRedlineState / drawBottomBarThrottleControls / armoryOpen)
    // WITHOUT prior updateVisualEffects(): NaN must NOT poison throttleCacheSwitchMs/RedlineEnterMs,
    // and negative / -Infinity throttleSwitchFlashMs must NEVER light up tier highlight trims on '-' / '+'.
    const sampleThrottleDrawState = {
      hasSimThrottle: true,
      tier: 2,
      tierLabel: '急射',
      turretTierColor: 0x38bdf8,
      switchFlashAlpha: 0,
    };
    s.throttleSwitchFlashMs = THROTTLE_SWITCH_FLASH_MS;
    s.hudGfx.clear();
    s.drawBottomBarThrottleControls(s.hudGfx, sampleThrottleDrawState);
    const baselineTierDrawCount = s.hudGfx.draws.filter((d) => d.color === 0x38bdf8).length;
    const baselineNeutralDrawCount = s.hudGfx.draws.filter((d) => d.color === 0x6a7380).length;
    expect(baselineNeutralDrawCount).toBeGreaterThanOrEqual(8);

    // Confirm active switch flash (0ms) genuinely adds tier highlight trims (non-vacuous baseline)
    s.throttleSwitchFlashMs = 0;
    s.hudGfx.clear();
    s.drawBottomBarThrottleControls(s.hudGfx, sampleThrottleDrawState);
    expect(s.hudGfx.draws.filter((d) => d.color === 0x38bdf8).length).toBeGreaterThan(
      baselineTierDrawCount,
    );

    for (const bad of CORRUPT_VALUES) {
      s.throttleSwitchFlashMs = bad;
      s.redlineEnterFlashMs = bad;
      const directSt = s.sampleThrottleRedlineState();
      expect(directSt.switchFlashAlpha, `direct sample switchFlashAlpha(${String(bad)})`).toBe(0);
      expect(directSt.redlineEnterFlashAlpha, `direct sample redlineEnterFlashAlpha(${String(bad)})`).toBe(0);
      expect(s.throttleCacheSwitchMs, `direct cache switchMs(${String(bad)}) finite max`).toBe(THROTTLE_SWITCH_FLASH_MS);
      expect(s.throttleCacheRedlineEnterMs, `direct cache redlineEnterMs(${String(bad)}) finite max`).toBe(REDLINE_ENTER_FLASH_MS);

      s.hudGfx.clear();
      s.drawBottomBarThrottleControls(s.hudGfx, sampleThrottleDrawState);
      const tierDraws = s.hudGfx.draws.filter((d) => d.color === 0x38bdf8);
      const neutralDirectTrims = s.hudGfx.draws.filter((d) => d.color === 0x6a7380);
      expect(tierDraws.length, `direct draw must match inactive tier draw count on ${String(bad)}`).toBe(
        baselineTierDrawCount,
      );
      expect(neutralDirectTrims.length, `direct draw uses neutral 0x6a7380 on ${String(bad)}`).toBe(
        baselineNeutralDrawCount,
      );
    }

    // Armory open early-exit update() also heals corrupt throttle/redline timers without updateVisualEffects()
    s.armoryOpen = true;
    s.throttleSwitchFlashMs = Number.NEGATIVE_INFINITY;
    s.redlineEnterFlashMs = Number.NaN;
    s.lastPausedBackdropMode = 0;
    scene.update(1500, 16);
    expect(s.throttleSwitchFlashMs).toBe(THROTTLE_SWITCH_FLASH_MS);
    expect(s.redlineEnterFlashMs).toBe(REDLINE_ENTER_FLASH_MS);
    s.armoryOpen = false;

    // D) Normal forward progression 0 -> 16 -> ... -> maxMs & corrupt dtMs does not rewind/poison
    s.throttleSwitchFlashMs = 0;
    s.redlineEnterFlashMs = 0;
    s.updateVisualEffects(16, 16, 1, 16);
    expect(s.throttleSwitchFlashMs).toBe(16);
    expect(s.redlineEnterFlashMs).toBe(16);
    s.updateVisualEffects(Number.NaN, 0, 1, 0);
    expect(s.throttleSwitchFlashMs).toBe(16);
    expect(s.redlineEnterFlashMs).toBe(16);
    s.updateVisualEffects(500, 500, 1, 500);
    expect(s.throttleSwitchFlashMs).toBe(THROTTLE_SWITCH_FLASH_MS);
    expect(s.redlineEnterFlashMs).toBe(REDLINE_ENTER_FLASH_MS);
  });

  it('2. manualCoolEngageMs (cap 160), reticleChamberReadyMs (cap 75), reticleCounterplayBreakMs (cap 220) clamp over-cap & heal corrupt values without permanent cooldown lock', () => {
    const { s } = mountScene('cinderlob');
    s.sim.turret.fireCooldown = 0;

    // Over-cap 50_000 clamps BEFORE subtracting dt=16
    s.manualCoolEngageMs = 50_000;
    s.reticleChamberReadyMs = 50_000;
    s.reticleCounterplayBreakMs = 50_000;
    s.reticleCounterplayBreakKind = 1;
    s.reticleCounterplayBreakVisualActive = true;
    s.reticleCounterplayBreakCooldownMs = 340;
    s.updateVisualEffects(16, 16, 1, 16);

    expect(s.manualCoolEngageMs).toBeCloseTo(160 - 16, 4);
    expect(s.reticleChamberReadyMs).toBeCloseTo(75 - 16, 4);
    expect(s.reticleCounterplayBreakMs).toBeCloseTo(220 - 16, 4);

    // After remaining 204ms, counterplay break finishes and stops rewriting cooldown = 340
    s.updateVisualEffects(204, 204, 1, 204);
    expect(s.reticleCounterplayBreakMs).toBe(0);
    expect(s.reticleCounterplayBreakKind).toBe(0);
    expect(s.reticleCounterplayBreakVisualActive).toBe(false);
    expect(s.reticleCounterplayBreakCooldownMs).toBe(340);

    // Next frame cooldown decays cleanly instead of remaining stuck at 340
    s.updateVisualEffects(40, 40, 1, 40);
    expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(300, 4);

    // Corrupt values heal to 0
    for (const bad of CORRUPT_VALUES) {
      s.manualCoolEngageMs = bad;
      s.reticleChamberReadyMs = bad;
      s.reticleCounterplayBreakMs = bad;
      s.reticleCounterplayBreakKind = 1;
      s.updateVisualEffects(16, 16, 1, 16);
      expect(s.manualCoolEngageMs).toBe(0);
      expect(s.reticleChamberReadyMs).toBe(0);
      expect(s.reticleCounterplayBreakMs).toBe(0);
      expect(s.reticleCounterplayBreakKind).toBe(0);
    }
  });

  it('3. 5 label-bearing timers (banner, sweepCallout, onboardingHint, a11yToast in combat & Armory, showcaseInsufficientHint) clamp over-cap, preserve valid maxes, and hide stuck labels on corrupt NaN/<0/±Inf', () => {
    const { scene, s } = mountScene('ashrain');

    // A) Over-cap clamping (50_000 -> max - 16)
    s.bannerTimerMs = 50_000;
    s.bannerLabel.setVisible(true);
    s.sweepCalloutTimerMs = 50_000;
    s.sweepCalloutLabel.setVisible(true);
    s.onboardingHintMs = 50_000;
    s.onboardingHintLabel.setVisible(true);
    s.a11yToastMs = 50_000;
    s.a11yToastLabel.setVisible(true);
    s.updateVisualEffects(16, 16, 1, 16);

    expect(s.bannerTimerMs).toBeLessThanOrEqual(2200 - 16 + 1e-6);
    expect(s.bannerTimerMs).toBeGreaterThan(2100);
    expect(s.sweepCalloutTimerMs).toBeLessThanOrEqual(1200 - 16 + 1e-6);
    expect(s.sweepCalloutTimerMs).toBeGreaterThan(1100);
    expect(s.onboardingHintMs).toBeCloseTo(4200 - 16, 4);
    expect(s.a11yToastMs).toBeCloseTo(4200 - 16, 4);

    // B) Valid legal maximum durations are NEVER truncated
    s.bannerTimerMs = 2200; // Boss phase banner duration
    s.sweepCalloutTimerMs = 920; // Boss counterplay callout max in scene
    s.onboardingHintMs = 4200; // ONBOARDING_HINT_MS
    s.a11yToastMs = 4200; // BOOT_SAVE_RECOVERY_TOAST_MS
    s.updateVisualEffects(20, 20, 1, 20);
    expect(s.bannerTimerMs).toBeCloseTo(2180, 4);
    expect(s.sweepCalloutTimerMs).toBeCloseTo(900, 4);
    expect(s.onboardingHintMs).toBeCloseTo(4180, 4);
    expect(s.a11yToastMs).toBeCloseTo(4180, 4);

    // C) Corrupt NaN/<0/±Inf MUST heal to 0 AND hide visible labels immediately (never stuck on screen!)
    for (const bad of CORRUPT_VALUES) {
      s.bannerTimerMs = bad;
      s.bannerSubtitleText = '子标题';
      s.bannerSuppressedByDebut = true;
      s.bannerLabel.setVisible(true).setAlpha(1);
      s.bossPhaseSubLabel?.setVisible(true).setAlpha(1);

      s.sweepCalloutTimerMs = bad;
      s.sweepCalloutIsBossPriority = true;
      s.sweepCalloutBossKind = 'interrupt';
      s.sweepCalloutLabel.setVisible(true).setAlpha(1);

      s.onboardingHintMs = bad;
      s.onboardingHintLabel.setVisible(true).setAlpha(1);

      s.a11yToastMs = bad;
      s.a11yToastLabel.setVisible(true).setAlpha(1);

      s.updateVisualEffects(16, 16, 1, 16);

      expect(s.bannerTimerMs, `bannerTimerMs(${String(bad)}) heals to 0`).toBe(0);
      expect(s.bannerLabel.visible, `bannerLabel(${String(bad)}) hidden`).toBe(false);
      expect(s.bannerSubtitleText).toBe('');
      expect(s.bannerSuppressedByDebut).toBe(false);
      if (s.bossPhaseSubLabel) {
        expect(s.bossPhaseSubLabel.visible).toBe(false);
      }

      expect(s.sweepCalloutTimerMs, `sweepCalloutTimerMs(${String(bad)}) heals to 0`).toBe(0);
      expect(s.sweepCalloutLabel.visible, `sweepCalloutLabel(${String(bad)}) hidden`).toBe(false);
      expect(s.sweepCalloutIsBossPriority).toBe(false);
      expect(s.sweepCalloutBossKind).toBeNull();

      expect(s.onboardingHintMs, `onboardingHintMs(${String(bad)}) heals to 0`).toBe(0);
      expect(s.onboardingHintLabel.visible, `onboardingHintLabel(${String(bad)}) hidden`).toBe(false);

      expect(s.a11yToastMs, `a11yToastMs(${String(bad)}) heals to 0`).toBe(0);
      expect(s.a11yToastLabel.visible, `a11yToastLabel(${String(bad)}) hidden`).toBe(false);
    }

    // D) Armory-open branch: a11yToastMs & showcaseInsufficientHintMs clamp over-cap and clean up on corrupt values
    s.openArmory(0);
    s.openTurretShowcase('cinderlob', 'preview', true);
    expect(s.armoryOpen).toBe(true);
    expect(s.turretShowcase.isOpen()).toBe(true);

    s.a11yToastMs = 50_000;
    s.a11yToastLabel.setVisible(true);
    s.showcaseInsufficientHintMs = 50_000;
    s.showcaseInsufficientHintText = '灰烬不足';
    scene.update(1016, 16);
    expect(s.a11yToastMs).toBeCloseTo(4200 - 16, 4);
    expect(s.showcaseInsufficientHintMs).toBeCloseTo(2200 - 16, 4);

    let clockMs = 1032;
    for (const bad of CORRUPT_VALUES) {
      s.a11yToastMs = bad;
      s.a11yToastLabel.setVisible(true).setAlpha(1);
      s.showcaseInsufficientHintMs = bad;
      s.showcaseInsufficientHintText = '灰烬不足';
      scene.update(clockMs, 16);
      clockMs += 16;

      expect(s.a11yToastMs, `armory a11yToastMs(${String(bad)}) heals to 0`).toBe(0);
      expect(s.a11yToastLabel.visible, `armory a11yToastLabel(${String(bad)}) hidden`).toBe(false);
      expect(s.showcaseInsufficientHintMs, `showcaseInsufficientHintMs(${String(bad)}) heals to 0`).toBe(0);
      expect(s.showcaseInsufficientHintText, `showcaseInsufficientHintText(${String(bad)}) cleared`).toBe('');
    }
  });

  it('4. defenseHpTrailHoldMs (cap 140), endCooldownMs (cap 400), upgradeInputLockMs (cap 240), armoryInputLockMs (cap 240) clamp over-cap and heal corrupt values without input lockout', () => {
    const { scene, s } = mountScene('ashrain');

    // A) defenseHpTrailHoldMs over-cap & corrupt
    s.sim.hp = Math.floor(s.sim.maxHp * 0.5);
    s.defenseHpTrailRatio = 1;
    s.defenseHpTrailHoldMs = 50_000;
    s.updateVisualEffects(40, 40, 1, 40);
    expect(s.defenseHpTrailHoldMs).toBeCloseTo(140 - 40, 4);
    expect(s.defenseHpTrailRatio).toBe(1);

    s.updateVisualEffects(100, 100, 1, 100);
    expect(s.defenseHpTrailHoldMs).toBe(0);

    for (const bad of CORRUPT_VALUES) {
      s.defenseHpTrailRatio = 1;
      s.defenseHpTrailHoldMs = bad;
      s.updateVisualEffects(50, 50, 1, 50);
      expect(s.defenseHpTrailHoldMs, `defenseHpTrailHoldMs(${String(bad)}) heals to 0`).toBe(0);
      expect(s.defenseHpTrailRatio, `defenseHpTrailRatio drains after ${String(bad)} heal`).toBeLessThan(1);
    }

    // B) Input lock / cooldown timers over-cap clamp & corrupt heal in scene.update()
    s.endCooldownMs = 50_000;
    s.upgradeInputLockMs = 50_000;
    s.armoryInputLockMs = 50_000;
    scene.update(1016, 16);
    expect(s.endCooldownMs).toBeCloseTo(400 - 16, 4);
    expect(s.upgradeInputLockMs).toBeCloseTo(240 - 16, 4);
    expect(s.armoryInputLockMs).toBeCloseTo(240 - 16, 4);

    let t = 1032;
    for (const bad of CORRUPT_VALUES) {
      s.endCooldownMs = bad;
      s.upgradeInputLockMs = bad;
      s.armoryInputLockMs = bad;
      scene.update(t, 16);
      t += 16;
      expect(s.endCooldownMs, `endCooldownMs(${String(bad)}) heals to 0`).toBe(0);
      expect(s.upgradeInputLockMs, `upgradeInputLockMs(${String(bad)}) heals to 0`).toBe(0);
      expect(s.armoryInputLockMs, `armoryInputLockMs(${String(bad)}) heals to 0`).toBe(0);
    }
  });

  it('5. settlementRollMs, settlementRollTickMs & isSteadyPostRollSettlement self-heal corrupt values and preserve finished sentinels (2000/10000)', () => {
    const { scene, s } = mountScene('ashrain');
    s.sim.phase = 'defeat';
    s.sim.hp = s.sim.maxHp;
    s.defenseHpTrailRatio = 1;
    s.consumeSimEvents([
      { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 4, kills: 20, score: 500 },
    ]);
    s.endCooldownMs = 0;
    s.bannerTimerMs = 0;
    s.a11yToastMs = 0;
    s.breachFlashMs = 0;

    // A) Corrupt settlementRollMs heals to SETTLEMENT_ROLL_DURATION_MS & reaches steady mode 2 (0 idle world/HUD redraws)
    let clockMs = 1100;
    for (const bad of CORRUPT_VALUES) {
      s.settlementRollMs = bad;
      s.lastPausedBackdropMode = 0;
      scene.update(clockMs, 16);
      clockMs += 16;
      expect(s.settlementRollMs, `settlementRollMs(${String(bad)}) heals to ${SETTLEMENT_ROLL_DURATION_MS}`).toBe(SETTLEMENT_ROLL_DURATION_MS);
      expect(s.lastPausedBackdropMode, `settlementRollMs(${String(bad)}) reaches steady mode 2`).toBe(2);

      const worldBefore = s.worldGfx.clearCalls;
      const hudBefore = s.hudGfx.clearCalls;
      scene.update(clockMs, 16);
      clockMs += 16;
      expect(s.worldGfx.clearCalls).toBe(worldBefore);
      expect(s.hudGfx.clearCalls).toBe(hudBefore);
    }

    // B) Corrupt bannerTimerMs / a11yToastMs in settlement must NOT prevent isSteadyPostRollSettlement
    s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
    s.bannerTimerMs = Number.NaN;
    s.a11yToastMs = Number.NaN;
    s.bannerLabel.setVisible(true);
    s.a11yToastLabel.setVisible(true);
    s.lastPausedBackdropMode = 0;
    scene.update(clockMs, 16);
    clockMs += 16;
    expect(s.bannerTimerMs).toBe(0);
    expect(s.a11yToastMs).toBe(0);
    expect(s.bannerLabel.visible).toBe(false);
    expect(s.a11yToastLabel.visible).toBe(false);
    expect(s.lastPausedBackdropMode).toBe(2);

    // C) Corrupt settlementRollTickMs mid-roll sanitizes to [0, 120) and advances cleanly
    for (const badTick of [...CORRUPT_VALUES, 5000]) {
      s.settlementRollMs = 100;
      s.settlementRollTickMs = badTick;
      s.settlementRollChimePlayed = false;
      s.lastRunSettlement = { totalAshEarned: 120, finalTide: 4, kills: 20 };
      scene.update(clockMs, 16);
      clockMs += 16;
      expect(Number.isFinite(s.settlementRollTickMs), `tickMs(${String(badTick)}) is finite`).toBe(true);
      expect(s.settlementRollTickMs).toBeGreaterThanOrEqual(0);
      expect(s.settlementRollTickMs).toBeLessThan(120);
    }

    // D) Finished sentinel 2000 & 10_000 stays >= SETTLEMENT_ROLL_DURATION_MS and steady mode 2
    for (const finishedVal of [2000, 10_000]) {
      s.settlementRollMs = finishedVal;
      s.lastPausedBackdropMode = 0;
      scene.update(clockMs, 16);
      clockMs += 16;
      expect(s.settlementRollMs).toBeGreaterThanOrEqual(SETTLEMENT_ROLL_DURATION_MS);
      expect(s.lastPausedBackdropMode).toBe(2);
    }
  });
});

describe('R140-4 [P2] WCAG 1.4.3 upgradeSubHint lockout contrast', () => {
  it('uses alpha 0.76 during upgradeInputLockMs > 0 (meeting WCAG 1.4.3 AA >= 4.5:1 on worst-case translucent backdrop) and 0.95 once unlocked', () => {
    const { s } = mountScene('ashrain');
    s.sim.phase = 'upgrade';
    s.sim.upgradeChoices = [
      { id: 'c0', name: '热锋', category: '炮体改造', summary: '伤害 +15%', description: '伤害 +15%', kind: 'card' },
      { id: 'c1', name: '冷芯', category: '散热循环', summary: '散热 +15%', description: '散热 +15%', kind: 'card' },
      { id: 'c2', name: '焦核', category: '火力增益', summary: '射速 +15%', description: '射速 +15%', kind: 'card' },
    ] as unknown as SimState['upgradeChoices'];

    // Locked state: alpha MUST be 0.76 (visually dimmed vs 0.95, yet WCAG 1.4.3 compliant)
    s.upgradeInputLockMs = 240;
    s.renderUpgradeOverlay(s.overlayGfx);
    expect(s.upgradeSubHint.visible).toBe(true);
    expect(s.upgradeSubHint.alpha).toBeCloseTo(0.76, 6);

    // Unlocked state: alpha returns to 0.95
    s.upgradeInputLockMs = 0;
    s.renderUpgradeOverlay(s.overlayGfx);
    expect(s.upgradeSubHint.alpha).toBeCloseTo(0.95, 6);

    // Verify exact WCAG 2.1 contrast math for both #cbd5e1 (normal) and #fde68a (highlighted)
    // over 0x07090d @ 0.80 composited atop pure dark (0x07090d), mid-bright combat wash (0x808080), and worst-case white (0xffffff)
    const overlayTint = hexToRgb('#07090d');
    const bgDark = overlayTint;
    const bgMid = blendOver(overlayTint, 0.8, hexToRgb('#808080'));
    const bgWorstWhite = blendOver(overlayTint, 0.8, hexToRgb('#ffffff'));

    for (const fgHex of ['#cbd5e1', '#fde68a'] as const) {
      const fgRgb = hexToRgb(fgHex);
      const lockedDark = contrastRatio(blendOver(fgRgb, 0.76, bgDark), bgDark);
      const lockedMid = contrastRatio(blendOver(fgRgb, 0.76, bgMid), bgMid);
      const lockedWorst = contrastRatio(blendOver(fgRgb, 0.76, bgWorstWhite), bgWorstWhite);

      expect(lockedDark, `${fgHex} @ 0.76 on dark backdrop >= 7.82:1`).toBeGreaterThanOrEqual(7.82);
      expect(lockedMid, `${fgHex} @ 0.76 on mid combat backdrop >= 5.39:1`).toBeGreaterThanOrEqual(5.39);
      expect(lockedWorst, `${fgHex} @ 0.76 on worst-case white backdrop >= 4.5:1 AA`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('R140-5 [P2] T20 Climax Act 3 reducedMotion static-frame overlay caching', () => {
  function setupClimaxVictoryAct3(
    scene: AshtideScene,
    s: SceneProbe,
    reducedMotion: boolean,
    advanceIntoAct3Ms: number,
  ): number {
    s.accessibility = { ...s.accessibility, reducedMotion };
    s.prefersReducedMotion = false;
    s.sim.tide = 20;
    s.sim.totalTides = 20;
    s.sim.phase = 'victory';
    s.sim.hp = s.sim.maxHp;
    s.defenseHpTrailRatio = 1;
    s.climaxVictoryTriggeredThisRun = true;
    s.consumeSimEvents([
      { type: 'run_end', tick: 2000, outcome: 'victory', finalTide: 20, kills: 120, score: 9999 },
    ]);
    s.climaxVictoryOutro.start(true, {
      flashEnabled: s.accessibility.flashEnabled,
      flashIntensity: s.accessibility.flashIntensity,
      reducedMotion,
    });
    // Advance past Act 1 + Act 2 (3500ms) into Act 3
    let rem = CLIMAX_OUTRO_RECEDE_END_MS + advanceIntoAct3Ms;
    while (rem > 0) {
      const step = Math.min(rem, 50);
      s.climaxVictoryOutro.update(step, {
        flashEnabled: s.accessibility.flashEnabled,
        flashIntensity: s.accessibility.flashIntensity,
        reducedMotion,
      });
      rem -= step;
    }
    s.endCooldownMs = 0;
    s.bannerTimerMs = 0;
    s.a11yToastMs = 0;
    s.breachFlashMs = 0;
    s.activeBanishedPhantomCount = 0;
    s.settlementRollMs = SETTLEMENT_ROLL_DURATION_MS;
    const t = 5000;
    scene.update(t, 16);
    return t + 16;
  }

  it('caches settled Act 3 overlay at 0Hz under reducedMotion=true, still redraws during fade-in & final 1.0 frame, and immediately redraws on live RM toggle / Flash toggle / touch press / mid-roll', () => {
    const { scene, s } = mountScene('ashrain');

    // 1. Mid-fade-in (80ms into 220ms Act 3 fade): settlementBackdropAlpha < 1 -> MUST redraw every frame
    let t = setupClimaxVictoryAct3(scene, s, true, 80);
    expect(s.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
    expect(s.climaxVictoryOutro.getSnapshot().settlementBackdropAlpha).toBeLessThan(1 - 1e-4);

    const clearsMidFade = s.overlayGfx.clearCalls;
    scene.update(t, 16);
    t += 16;
    expect(s.overlayGfx.clearCalls, 'Act 3 fade-in MUST redraw while alpha < 1').toBe(clearsMidFade + 1);
    const alphaBeforeSettle = s.overlayTitle.alpha;
    expect(alphaBeforeSettle).toBeLessThan(1);

    // 2. Step across fade completion (>= 220ms total in Act 3): MUST draw final alpha=1.0 frame, THEN cache at 0Hz!
    while (s.climaxVictoryOutro.getSnapshot().settlementBackdropAlpha < 1 - 1e-4) {
      scene.update(t, 50);
      t += 50;
    }
    expect(s.climaxVictoryOutro.getSnapshot().settlementBackdropAlpha).toBeGreaterThanOrEqual(1 - 1e-4);
    expect(s.climaxVictoryOutro.getSnapshot().crestAlpha).toBeGreaterThanOrEqual(1 - 1e-4);
    expect(s.overlayTitle.alpha, 'Final settled Act 3 frame MUST render at full alpha=1').toBeCloseTo(1, 5);

    const settledClears = s.overlayGfx.clearCalls;
    for (let i = 0; i < 10; i += 1) {
      scene.update(t, 16);
      t += 16;
    }
    expect(
      s.overlayGfx.clearCalls,
      'Settled T20 Climax Act 3 under reducedMotion=true MUST incur 0 overlayGfx.clear() calls across idle frames',
    ).toBe(settledClears);

    // 3. Live toggle reducedMotion -> false: MUST immediately resume 60Hz redraw on VERY NEXT frame!
    s.accessibility = { ...s.accessibility, reducedMotion: false };
    scene.update(t, 16);
    t += 16;
    expect(s.overlayGfx.clearCalls, 'Live RM false immediately redraws frame 1').toBe(settledClears + 1);
    scene.update(t, 16);
    t += 16;
    expect(s.overlayGfx.clearCalls, 'Animated Act 3 (RM=false) continues 60Hz redraw on frame 2').toBe(settledClears + 2);

    // 4. Live toggle reducedMotion -> true: MUST draw ONCE in static RM layout, then return to 0Hz cache!
    const beforeRmReEnable = s.overlayGfx.clearCalls;
    s.accessibility = { ...s.accessibility, reducedMotion: true };
    scene.update(t, 16);
    t += 16;
    expect(s.overlayGfx.clearCalls, 'Live RM true redraws once into static layout').toBe(beforeRmReEnable + 1);
    const afterStaticSnap = s.overlayGfx.clearCalls;
    for (let i = 0; i < 6; i += 1) {
      scene.update(t, 16);
      t += 16;
    }
    expect(s.overlayGfx.clearCalls, 'After RM re-enable static snap, 0 idle redraws').toBe(afterStaticSnap);

    // 4b. Flash toggle while RM=true settled Act 3 updates flashKey/redraws once if needed, then stays 0Hz cached
    s.cycleFlashAccessibility();
    scene.update(t, 16);
    t += 16;
    const afterFlashToggle = s.overlayGfx.clearCalls;
    for (let i = 0; i < 4; i += 1) {
      scene.update(t, 16);
      t += 16;
    }
    expect(s.overlayGfx.clearCalls, 'After Flash toggle in static RM=true Act 3, 0 idle redraws').toBe(afterFlashToggle);

    // 5. Touch button press during cached static Act 3 MUST immediately redraw once, then stay cached
    s.touchTracker.onPointerDown({ pointerId: 1, x: 270, y: 480, wasTouch: true, nowMs: t });
    s.touchTracker.onPointerUp(1, t);
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    scene.update(t, 16); // sync touch mode layout once
    t += 16;
    const beforeTouchPress = s.overlayGfx.clearCalls;
    s.touchSettlementPressedTargetId = 'cta';
    scene.update(t, 16);
    t += 16;
    expect(s.overlayGfx.clearCalls, 'Touch press immediately redraws cached static Act 3').toBe(beforeTouchPress + 1);
    const afterTouchPress = s.overlayGfx.clearCalls;
    scene.update(t, 16);
    t += 16;
    expect(s.overlayGfx.clearCalls, 'Subsequent frame while press held stays cached').toBe(afterTouchPress);
    s.touchSettlementPressedTargetId = null;
    scene.update(t, 16);
    t += 16;
    expect(s.overlayGfx.clearCalls, 'Touch press release immediately redraws once').toBe(afterTouchPress + 1);

    // 6. Mid-roll progression during static Act 3 MUST redraw when rolled counts advance
    s.settlementRollMs = 100;
    const beforeMidRoll = s.overlayGfx.clearCalls;
    scene.update(t, 50);
    t += 50;
    expect(s.overlayGfx.clearCalls, 'Mid-roll count update redraws immediately').toBe(beforeMidRoll + 1);

    // 7. resetSettlementOverlayCache() resets cached climax flags cleanly
    s.resetSettlementOverlayCache();
    expect(s.lastSettlementClimaxAct3Active).toBeNull();
    expect(s.lastSettlementClimaxReducedMotion).toBe(false);
  });
});
