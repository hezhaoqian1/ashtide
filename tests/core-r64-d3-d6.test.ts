import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import { THROTTLE_SWITCH_FLASH_MS } from '../src/render/throttleRedline.ts';
import {
  DEFAULT_ASHER_SPEC,
  DEFENSE_LINE_Y,
  TICK_RATE,
  TURRET_X,
  createSimState,
  type AsherSpec,
  type SimState,
  type TideConfig,
} from '../src/sim/index.ts';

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
    public width = 60;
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
    public currentFillColor = 0;
    public currentFillAlpha = 1;
    public recordTriangles = false;
    public strokePathCalls = 0;
    public readonly triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }> = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.triangles.length = 0;
      this.strokePathCalls = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.currentFillColor = color;
      this.currentFillAlpha = alpha;
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(
      x0 = 0,
      y0 = 0,
      x1 = 0,
      y1 = 0,
      x2 = 0,
      y2 = 0,
    ): this {
      if (this.recordTriangles) {
        this.triangles.push({
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
          color: this.currentFillColor,
          alpha: this.currentFillAlpha,
        });
      }
      return this;
    }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { this.strokePathCalls += 1; return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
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
        dispatch: (type: string, ev: unknown) => {
          for (const fn of [...(this.canvasListeners.get(type) ?? [])]) {
            fn(ev);
          }
        },
      },
    };
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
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
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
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

import {
  AshtideScene,
  computeOverheatReticleLabelY,
  type OverheatReticleLabelLayoutParams,
} from '../src/game/AshtideScene.ts';

type SceneProbe = InstanceType<typeof MockSceneBase> & {
  sim: SimState;
  aimX: number;
  aimY: number;
  armoryOpen: boolean;
  pendingThrottleDelta: number;
  lastKnownThrottleTier: number | null;
  throttleSwitchFlashMs: number;
  reticleThrottleShiftMs: number;
  reticleThrottleShiftDir: -1 | 0 | 1;
  prefersReducedMotion: boolean;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  fxGfx: {
    recordTriangles: boolean;
    strokePathCalls: number;
    clear(): void;
    triangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }>;
  };
  queueThrottleDelta(delta: number): void;
  discardPendingThrottleDelta(): void;
  resetHeldInputs(): void;
  renderWorld(alpha?: number): void;
};

function makeStaticTideProvider(
  spec: AsherSpec,
  options: { readonly count: number; readonly startDelayTicks: number },
): (tide: number) => TideConfig {
  return (tide: number) => ({
    tide,
    name: `R64-D6 第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 60,
    groups: [
      {
        spec,
        count: options.count,
        spawnIntervalTicks: 60,
        startDelayTicks: options.startDelayTicks,
        laneX: [TURRET_X],
      },
    ],
  });
}

function isCleanPoint(
  y: number,
  params: OverheatReticleLabelLayoutParams,
  upperY: number,
  requireReticleClearance: boolean,
): boolean {
  if (!Number.isFinite(y) || y < params.minY || y > upperY) {
    return false;
  }
  if (params.bossWarnVisible && y > params.warnAvoidTop && y < 298) {
    return false;
  }
  if (params.hintActive && Math.abs(y - params.hintY) < 22) {
    return false;
  }
  if (params.calloutActive && Math.abs(y - params.calloutY) < 24) {
    return false;
  }
  if (
    params.bossActive &&
    Number.isFinite(params.bossY) &&
    Number.isFinite(params.bossVisualRadius) &&
    params.bossVisualRadius > 0
  ) {
    const bossTopClearY = params.bossY - params.bossVisualRadius - 16;
    const bossBottomClearY = params.bossY + params.bossVisualRadius + 16;
    if (y > bossTopClearY && y < bossBottomClearY) {
      return false;
    }
  }
  if (requireReticleClearance && Math.abs(y - params.reticleY) < 24) {
    return false;
  }
  return true;
}

function hasAnyCleanYInRange(
  params: OverheatReticleLabelLayoutParams,
  upperY: number,
  requireReticleClearance: boolean,
): boolean {
  const candidates = [
    params.minY,
    upperY,
    params.warnAvoidTop,
    298,
    params.hintY - 22,
    params.hintY + 22,
    params.calloutY - 24,
    params.calloutY + 24,
    params.reticleY - 24,
    params.reticleY + 24,
    params.bossY - params.bossVisualRadius - 16,
    params.bossY + params.bossVisualRadius + 16,
  ];
  for (const c of candidates) {
    if (isCleanPoint(c, params, upperY, requireReticleClearance)) {
      return true;
    }
  }
  return false;
}

describe('R64-D3 [P1]: computeOverheatReticleLabelY layout & Boss/callout/warning clearance', () => {
  const baseParams: OverheatReticleLabelLayoutParams = {
    reticleX: 270,
    reticleY: 380,
    labelHalfW: 40,
    minY: 142,
    maxY: DEFENSE_LINE_Y - 6,
    bossMaxY: DEFENSE_LINE_Y - 18,
    bossWarnVisible: false,
    warnAvoidTop: 202,
    hintActive: false,
    hintY: 772,
    calloutActive: false,
    calloutX: 270,
    calloutY: 320,
    calloutHalfW: 52,
    bossActive: true,
    bossX: 270,
    bossY: 380,
    bossVisualRadius: 48,
  };

  it('closes all 3 explicit R64-D3 repro vectors with 0 reticle/warning/boss/callout overlaps', () => {
    // Repro 1: minY=142, reticleY=790, bossY=130, bossR=40, calloutActive=true, calloutY=740
    // Previously snapped to y=802 (only 12px from reticleY=790, colliding with r=18 lock-X)
    const p1: OverheatReticleLabelLayoutParams = {
      ...baseParams,
      minY: 142,
      reticleY: 790,
      bossY: 130,
      bossVisualRadius: 40,
      bossWarnVisible: false,
      calloutActive: true,
      calloutY: 740,
    };
    const y1 = computeOverheatReticleLabelY(p1);
    expect(y1).toBeGreaterThanOrEqual(p1.minY);
    expect(y1).toBeLessThanOrEqual(p1.bossMaxY);
    expect(Math.abs(y1 - p1.reticleY)).toBeGreaterThanOrEqual(24);
    expect(Math.abs(y1 - p1.calloutY)).toBeGreaterThanOrEqual(24);
    expect(y1 > p1.bossY - p1.bossVisualRadius - 16 && y1 < p1.bossY + p1.bossVisualRadius + 16).toBe(false);

    // Repro 2: minY=210, reticleY=70, bossY=730, bossR=56, bossWarnVisible=true, calloutActive=true, calloutY=320
    // Previously returned y=210 (directly inside opaque 202..298 Boss Warning plate!)
    const p2: OverheatReticleLabelLayoutParams = {
      ...baseParams,
      minY: 210,
      reticleY: 70,
      bossY: 730,
      bossVisualRadius: 56,
      bossWarnVisible: true,
      calloutActive: true,
      calloutY: 320,
    };
    const y2 = computeOverheatReticleLabelY(p2);
    expect(y2).toBeGreaterThanOrEqual(p2.minY);
    expect(y2).toBeLessThanOrEqual(p2.bossMaxY);
    expect(y2 > p2.warnAvoidTop && y2 < 298).toBe(false);
    expect(Math.abs(y2 - p2.reticleY)).toBeGreaterThanOrEqual(24);
    expect(Math.abs(y2 - p2.calloutY)).toBeGreaterThanOrEqual(24);
    expect(y2 > p2.bossY - p2.bossVisualRadius - 16 && y2 < p2.bossY + p2.bossVisualRadius + 16).toBe(false);

    // Repro 3: minY=210 (and minY=180), reticleY=190, bossY=730, bossR=56, calloutActive=true, calloutY=240
    // Previously fell into minY fallback (210 or 180), colliding with reticleY=190 (< 24px)
    for (const minY of [210, 180] as const) {
      const p3: OverheatReticleLabelLayoutParams = {
        ...baseParams,
        minY,
        reticleY: 190,
        bossY: 730,
        bossVisualRadius: 56,
        bossWarnVisible: false,
        calloutActive: true,
        calloutY: 240,
      };
      const y3 = computeOverheatReticleLabelY(p3);
      expect(y3).toBeGreaterThanOrEqual(p3.minY);
      expect(y3).toBeLessThanOrEqual(p3.bossMaxY);
      expect(Math.abs(y3 - p3.reticleY)).toBeGreaterThanOrEqual(24);
      expect(Math.abs(y3 - p3.calloutY)).toBeGreaterThanOrEqual(24);
      expect(y3 > p3.bossY - p3.bossVisualRadius - 16 && y3 < p3.bossY + p3.bossVisualRadius + 16).toBe(false);
    }
  });

  it('preserves pre-Boss >= 22px callout contract while dodging Boss Warning & reticle cleanly, and enforces >= 24px when Boss is active', () => {
    // Pre-Boss callout overlap (< 22px) dodges cleanly without hitting Boss Warning plate (202, 298) or reticle
    const preBossWarn = computeOverheatReticleLabelY({
      ...baseParams,
      bossActive: false,
      minY: 210,
      reticleY: 70,
      bossWarnVisible: true,
      warnAvoidTop: 202,
      calloutActive: true,
      calloutY: 310, // |298 - 310| = 12 < 22 -> must dodge below callout, never back into (202, 298)
    });
    expect(preBossWarn > 202 && preBossWarn < 298).toBe(false);
    expect(Math.abs(preBossWarn - 310)).toBeGreaterThanOrEqual(22);
    expect(Math.abs(preBossWarn - 70)).toBeGreaterThanOrEqual(24);

    // Pre-Boss callout below minY during Boss Warning must never clamp into opaque (202, 298) plate
    const preBossClampGuard = computeOverheatReticleLabelY({
      ...baseParams,
      bossActive: false,
      minY: 210,
      reticleY: 190,
      bossWarnVisible: true,
      warnAvoidTop: 202,
      calloutActive: true,
      calloutY: 298,
    });
    expect(preBossClampGuard > 202 && preBossClampGuard < 298).toBe(false);
    expect(Math.abs(preBossClampGuard - 298)).toBeGreaterThanOrEqual(22);
    expect(Math.abs(preBossClampGuard - 190)).toBeGreaterThanOrEqual(24);

    // Boss-active 22..23px callout proximity (|762-740|=22 and |218-240|=22) dodges locally to >= 24px without jumping to distant Boss or bounds
    const bossCallout22A = computeOverheatReticleLabelY({
      ...baseParams,
      bossActive: true,
      minY: 142,
      reticleY: 790,
      bossY: 130,
      bossVisualRadius: 40,
      calloutActive: true,
      calloutY: 740,
    });
    expect(Math.abs(bossCallout22A - 740)).toBeGreaterThanOrEqual(24);
    expect(Math.abs(bossCallout22A - 790)).toBeGreaterThanOrEqual(24);
    expect(bossCallout22A).toBeGreaterThanOrEqual(142);
    expect(bossCallout22A).toBeLessThanOrEqual(baseParams.bossMaxY);

    const bossCallout22B = computeOverheatReticleLabelY({
      ...baseParams,
      bossActive: true,
      minY: 210,
      reticleY: 190,
      bossY: 730,
      bossVisualRadius: 56,
      calloutActive: true,
      calloutY: 240,
    });
    expect(Math.abs(bossCallout22B - 240)).toBeGreaterThanOrEqual(24);
    expect(Math.abs(bossCallout22B - 190)).toBeGreaterThanOrEqual(24);
    expect(bossCallout22B).toBeGreaterThanOrEqual(210);
    expect(bossCallout22B).toBeLessThanOrEqual(baseParams.bossMaxY);
  });

  it('passes exhaustive R64-D3 verification matrix with 0 warning/boss/callout/bounds/reticle violations', () => {
    const minYs = [82, 124, 142, 180, 210] as const;
    const bossRs = [40, 56] as const;
    const calloutYs = [160, 240, 320, 400, 480, 560, 640, 720, 740] as const;

    let totalCases = 0;
    let bossWarnViolations = 0;
    let bossHullViolations = 0;
    let calloutViolations = 0;
    let boundsViolations = 0;
    let reticleViolationsWhenCleanExists = 0;
    const sampleFailures: string[] = [];

    for (const minY of minYs) {
      for (let reticleY = 70; reticleY <= 790; reticleY += 30) {
        for (let bossY = 130; bossY <= 730; bossY += 60) {
          for (const bossR of bossRs) {
            for (const bossWarnVisible of [false, true] as const) {
              for (const calloutActive of [false, true] as const) {
                const activeCalloutYs = calloutActive ? calloutYs : ([320] as const);
                for (const calloutY of activeCalloutYs) {
                  totalCases += 1;
                  const params: OverheatReticleLabelLayoutParams = {
                    ...baseParams,
                    minY,
                    reticleY,
                    bossY,
                    bossVisualRadius: bossR,
                    bossWarnVisible,
                    calloutActive,
                    calloutY,
                  };
                  const y = computeOverheatReticleLabelY(params);
                  const bossTopClearY = bossY - bossR - 16;
                  const bossBottomClearY = bossY + bossR + 16;

                  const badBounds = !Number.isFinite(y) || y < minY || y > params.maxY;
                  const badWarn = bossWarnVisible && y > params.warnAvoidTop && y < 298;
                  const badBoss = y > bossTopClearY && y < bossBottomClearY;
                  const badCallout = calloutActive && Math.abs(y - calloutY) < 24;
                  const badReticle =
                    Math.abs(y - reticleY) < 24 &&
                    hasAnyCleanYInRange(params, params.bossMaxY, true);

                  if (badBounds) boundsViolations += 1;
                  if (badWarn) bossWarnViolations += 1;
                  if (badBoss) bossHullViolations += 1;
                  if (badCallout) calloutViolations += 1;
                  if (badReticle) reticleViolationsWhenCleanExists += 1;

                  if (
                    (badBounds || badWarn || badBoss || badCallout || badReticle) &&
                    sampleFailures.length < 10
                  ) {
                    sampleFailures.push(
                      `minY=${minY} reticleY=${reticleY} bossY=${bossY} bossR=${bossR} warn=${bossWarnVisible} callout=${calloutActive ? calloutY : 'off'} -> y=${y} [bounds=${badBounds} warn=${badWarn} boss=${badBoss} callout=${badCallout} reticle=${badReticle}]`,
                    );
                  }
                }
              }
            }
          }
        }
      }
    }

    expect(totalCases).toBeGreaterThan(50000);
    expect(
      {
        boundsViolations,
        bossWarnViolations,
        bossHullViolations,
        calloutViolations,
        reticleViolationsWhenCleanExists,
        sampleFailures,
      },
      `R64-D3 matrix violations across ${totalCases} cases`,
    ).toEqual({
      boundsViolations: 0,
      bossWarnViolations: 0,
      bossHullViolations: 0,
      calloutViolations: 0,
      reticleViolationsWhenCleanExists: 0,
      sampleFailures: [],
    });
  });

  it('passes pre-Boss and Boss+onboarding-hint sweep with 0 warning/boss/callout/hint/bounds/reticle violations', () => {
    const minYs = [82, 124, 142, 180, 210] as const;
    const calloutYs = [160, 240, 320, 400, 480, 560, 640, 720, 740] as const;
    const bossYs = [130, 250, 370, 550, 730] as const;
    let violations = 0;
    const samples: string[] = [];

    for (const minY of minYs) {
      for (let reticleY = 70; reticleY <= 790; reticleY += 30) {
        for (const bossWarnVisible of [false, true] as const) {
          for (const hintActive of [false, true] as const) {
            for (const calloutActive of [false, true] as const) {
              const activeCalloutYs = calloutActive ? calloutYs : ([320] as const);
              for (const calloutY of activeCalloutYs) {
                for (const bossActive of [false, true] as const) {
                  const activeBossYs = bossActive ? bossYs : ([380] as const);
                  for (const bossY of activeBossYs) {
                    const params: OverheatReticleLabelLayoutParams = {
                      ...baseParams,
                      bossActive,
                      bossY,
                      bossVisualRadius: 56,
                      minY,
                      reticleY,
                      bossWarnVisible,
                      hintActive,
                      hintY: 772,
                      calloutActive,
                      calloutY,
                    };
                    const y = computeOverheatReticleLabelY(params);
                    const upperY = bossActive ? params.bossMaxY : params.maxY;
                    const bossTopClearY = bossY - 56 - 16;
                    const bossBottomClearY = bossY + 56 + 16;
                    const badBounds = !Number.isFinite(y) || y < minY || y > params.maxY;
                    const badWarn = bossWarnVisible && y > params.warnAvoidTop && y < 298;
                    const badBoss = bossActive && y > bossTopClearY && y < bossBottomClearY;
                    const badHint = hintActive && Math.abs(y - params.hintY) < 22;
                    const calloutClearPx = bossActive ? 24 : 22;
                    const badCallout = calloutActive && Math.abs(y - calloutY) < calloutClearPx;
                    const badReticle =
                      Math.abs(y - reticleY) < 24 &&
                      hasAnyCleanYInRange(params, upperY, true);
                    if (badBounds || badWarn || badBoss || badHint || badCallout || badReticle) {
                      violations += 1;
                      if (samples.length < 10) {
                        samples.push(
                          `minY=${minY} reticleY=${reticleY} boss=${bossActive ? bossY : 'off'} warn=${bossWarnVisible} hint=${hintActive} callout=${calloutActive ? calloutY : 'off'} -> y=${y} [bounds=${badBounds} warn=${badWarn} boss=${badBoss} hint=${badHint} callout=${badCallout} reticle=${badReticle}]`,
                        );
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    expect({ violations, samples }).toEqual({ violations: 0, samples: [] });
  });

  it('hardened fallback stays finite, in-bounds, and avoids opaque Boss Warning plate even in extreme/cramped cases', () => {
    // Cramped vertical window where Boss warning occupies (202, 298) and Boss hull occupies (304, 416)
    const cramped = computeOverheatReticleLabelY({
      ...baseParams,
      minY: 210,
      maxY: 420,
      bossMaxY: 420,
      reticleY: 360,
      bossY: 360,
      bossVisualRadius: 40,
      bossWarnVisible: true,
      warnAvoidTop: 202,
      calloutActive: true,
      calloutY: 300,
    });
    expect(Number.isFinite(cramped)).toBe(true);
    expect(cramped).toBeGreaterThanOrEqual(210);
    expect(cramped).toBeLessThanOrEqual(420);
    expect(cramped > 202 && cramped < 298).toBe(false);
    expect(cramped > 304 && cramped < 416).toBe(false);

    // Non-finite reticle/callout/warn inputs stay finite & in-bounds
    const nonFinite = computeOverheatReticleLabelY({
      ...baseParams,
      reticleY: Number.NaN,
      calloutActive: true,
      calloutY: Number.POSITIVE_INFINITY,
    });
    expect(Number.isFinite(nonFinite)).toBe(true);
    expect(nonFinite).toBeGreaterThanOrEqual(baseParams.minY);
    expect(nonFinite).toBeLessThanOrEqual(baseParams.maxY);
  });
});

describe('R64-D6 [P2]: No phantom reticle throttle-shift chevron on discarded or rejected throttle delta', () => {
  let windowListeners: Map<string, Set<(...args: unknown[]) => void>>;
  let docListeners: Map<string, Set<(...args: unknown[]) => void>>;

  beforeEach(() => {
    windowListeners = new Map();
    docListeners = new Map();
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      location: { search: '?seed=7401' },
      addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
        let set = windowListeners.get(ev);
        if (!set) {
          set = new Set();
          windowListeners.set(ev, set);
        }
        set.add(fn);
      },
      removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
        windowListeners.get(ev)?.delete(fn);
      },
    };
    (globalThis as unknown as { document: unknown }).document = {
      hidden: false,
      addEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
        let set = docListeners.get(ev);
        if (!set) {
          set = new Set();
          docListeners.set(ev, set);
        }
        set.add(fn);
      },
      removeEventListener: (ev: string, fn: (...args: unknown[]) => void) => {
        docListeners.get(ev)?.delete(fn);
      },
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function emitWindow(ev: string, payload?: unknown): void {
    for (const fn of [...(windowListeners.get(ev) ?? [])]) {
      fn(payload);
    }
  }

  function collectShiftChevronTris(s: SceneProbe, reticleX: number, reticleY: number) {
    return s.fxGfx.triangles.filter((tri) => {
      const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
      const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
      const dx = Math.abs(cx - reticleX);
      const dy = Math.abs(cy - reticleY);
      return dx >= 19 && dx <= 28 && dy <= 10;
    });
  }

  it('clears reticleThrottleShiftMs/Dir and emits 0 chevron triangles on discardPendingThrottleDelta() and resetHeldInputs() / window blur', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;

    try {
      s.sim = createSimState(7401, {
        totalTides: 5,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, startDelayTicks: 9999 },
        ),
      });
      s.sim.phase = 'combat';
      s.sim.ashers = [];
      s.sim.turret.overheated = false;
      s.sim.turret.throttleTier = 1;
      s.lastKnownThrottleTier = 1;
      s.aimX = 270;
      s.aimY = 360;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.prefersReducedMotion = false;
      s.fxGfx.recordTriangles = true;

      // 1. Direct discardPendingThrottleDelta() after queueThrottleDelta(1)
      s.queueThrottleDelta(1);
      expect(s.pendingThrottleDelta).toBe(1);
      expect(s.reticleThrottleShiftMs).toBe(160);
      expect(s.reticleThrottleShiftDir).toBe(1);

      // Confirm chevron triangles would render while armed
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(8);

      s.discardPendingThrottleDelta();
      expect(s.pendingThrottleDelta).toBe(0);
      expect(s.lastKnownThrottleTier).toBe(1);
      expect(s.reticleThrottleShiftMs).toBe(0);
      expect(s.reticleThrottleShiftDir).toBe(0);

      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(0);

      // 2. Focus blur -> resetHeldInputs() -> discardPendingThrottleDelta()
      s.keysByCode.get(87)?.emit('down', {}, { repeat: false }); // W upshift
      expect(s.pendingThrottleDelta).toBe(1);
      expect(s.reticleThrottleShiftMs).toBe(160);
      expect(s.reticleThrottleShiftDir).toBe(1);

      emitWindow('blur');
      expect(s.pendingThrottleDelta).toBe(0);
      expect(s.reticleThrottleShiftMs).toBe(0);
      expect(s.reticleThrottleShiftDir).toBe(0);

      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(0);

      // 3. Direct resetHeldInputs() on downshift
      s.queueThrottleDelta(-1);
      expect(s.pendingThrottleDelta).toBe(-1);
      expect(s.reticleThrottleShiftMs).toBe(160);
      expect(s.reticleThrottleShiftDir).toBe(-1);

      s.resetHeldInputs();
      expect(s.pendingThrottleDelta).toBe(0);
      expect(s.reticleThrottleShiftMs).toBe(0);
      expect(s.reticleThrottleShiftDir).toBe(0);

      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(0);
    } finally {
      scene.events.emit('shutdown');
    }
  });

  it('clears reticleThrottleShiftMs/Dir in post-tick rejected-delta resync when sim clamps/rejects queued shift, while preserving accepted shifts', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    const fixedDtMs = 1000 / TICK_RATE;

    try {
      s.sim = createSimState(7402, {
        totalTides: 5,
        enableUpgrades: false,
        tideProvider: makeStaticTideProvider(
          { ...DEFAULT_ASHER_SPEC, maxHp: 9999, speed: 0 },
          { count: 1, startDelayTicks: 9999 },
        ),
      });
      s.sim.phase = 'combat';
      s.sim.ashers = [];
      s.sim.turret.overheated = false;
      s.sim.turret.throttleTier = 1;
      s.aimX = 270;
      s.aimY = 360;
      s.fxGfx.recordTriangles = true;

      // Seed frame clock & lastKnownThrottleTier
      scene.update(1000, fixedDtMs);
      expect(s.lastKnownThrottleTier).toBe(1);

      // Case A: Sim clamps throttleTier at 1 (rejecting queued +1 shift -> lastKnownThrottleTier reverts from 2 to 1)
      let clampedTier = 1;
      Object.defineProperty(s.sim.turret, 'throttleTier', {
        configurable: true,
        enumerable: true,
        get: () => clampedTier,
        set: () => {
          // Sim rejects/clamps throttle change back to tier 1
        },
      });

      s.queueThrottleDelta(1);
      expect(s.pendingThrottleDelta).toBe(1);
      expect(s.lastKnownThrottleTier).toBe(2);
      expect(s.reticleThrottleShiftMs).toBe(160);
      expect(s.reticleThrottleShiftDir).toBe(1);

      scene.update(1000 + fixedDtMs, fixedDtMs);
      expect(s.pendingThrottleDelta).toBe(0);
      expect(s.lastKnownThrottleTier).toBe(1);
      expect(s.throttleSwitchFlashMs).toBe(THROTTLE_SWITCH_FLASH_MS);
      expect(s.reticleThrottleShiftMs).toBe(0);
      expect(s.reticleThrottleShiftDir).toBe(0);

      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(0);

      // Case B: Downshift -1 also rejected/clamped back to tier 1 while remaining in combat
      s.queueThrottleDelta(-1);
      expect(s.pendingThrottleDelta).toBe(-1);
      expect(s.lastKnownThrottleTier).toBe(0);
      expect(s.reticleThrottleShiftMs).toBe(160);
      expect(s.reticleThrottleShiftDir).toBe(-1);

      scene.update(1000 + fixedDtMs * 2, fixedDtMs);
      expect(s.pendingThrottleDelta).toBe(0);
      expect(s.lastKnownThrottleTier).toBe(1);
      expect(s.throttleSwitchFlashMs).toBe(THROTTLE_SWITCH_FLASH_MS);
      expect(s.reticleThrottleShiftMs).toBe(0);
      expect(s.reticleThrottleShiftDir).toBe(0);

      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(0);

      // Case C (positive control): Real accepted shift 1 -> 2 preserves armed reticle shift cue & draws 8 chevron triangles
      delete (s.sim.turret as unknown as Record<string, unknown>).throttleTier;
      s.sim.turret.throttleTier = 1;
      s.lastKnownThrottleTier = 1;
      s.queueThrottleDelta(1);
      scene.update(1000 + fixedDtMs * 3, fixedDtMs);
      expect(s.sim.turret.throttleTier).toBe(2);
      expect(s.lastKnownThrottleTier).toBe(2);
      expect(s.reticleThrottleShiftMs).toBeGreaterThan(0);
      expect(s.reticleThrottleShiftDir).toBe(1);

      s.fxGfx.clear();
      s.renderWorld(1);
      expect(collectShiftChevronTris(s, 270, 360)).toHaveLength(8);
    } finally {
      scene.events.emit('shutdown');
    }
  });
});
