import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { RunAshSettlement, StorageLike } from '../src/meta/index.ts';
import {
  SETTLEMENT_ROLL_DURATION_MS,
  buildRunSettlementViewState,
  computeSettlementRollDisplay,
} from '../src/game/settlementFlow.ts';
import type { createSimState } from '../src/sim/index.ts';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

// ---- Lightweight Phaser mock tracking fillRect, fillPath, fillRoundedRect, setText churn & key listeners ----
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
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(...args);
      }
    }

    public listenerCount(event: string): number {
      return this.map.get(event)?.size ?? 0;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public fillRects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      color: number;
      alpha: number;
    }> = [];
    public clearCalls = 0;
    public totalFillRectCalls = 0;
    public fillPathCalls = 0;
    public fillRoundedRectCalls = 0;
    public strokeRoundedRectCalls = 0;
    public fillCircleCalls = 0;
    public arcCalls = 0;
    private fillColor = 0;
    private fillAlpha = 1;

    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      this.clearCalls += 1;
      this.fillRects.length = 0;
      this.fillPathCalls = 0;
      this.fillRoundedRectCalls = 0;
      this.strokeRoundedRectCalls = 0;
      this.fillCircleCalls = 0;
      this.arcCalls = 0;
      return this;
    }
    public fillStyle(color = 0, alpha = 1): this {
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.totalFillRectCalls += 1;
      this.fillRects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillRoundedRect(): this {
      this.fillRoundedRectCalls += 1;
      return this;
    }
    public strokeRoundedRect(): this {
      this.strokeRoundedRectCalls += 1;
      return this;
    }
    public fillCircle(): this {
      this.fillCircleCalls += 1;
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public arc(): this {
      this.arcCalls += 1;
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public lineBetween(): this {
      return this;
    }
    public beginPath(): this {
      return this;
    }
    public moveTo(): this {
      return this;
    }
    public lineTo(): this {
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      return this;
    }
    public strokePath(): this {
      return this;
    }
    public fillPoints(): this {
      return this;
    }
    public strokePoints(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 80;
    public fontSizePx = 14;
    public lineSpacing = 0;
    public setTextCalls = 0;
    public readonly style: { color: string };

    public constructor(
      x: number,
      y: number,
      text: string,
      style?: { color?: string; fontSize?: string; lineSpacing?: number },
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { color: style?.color ?? '#ffffff' };
      if (style?.fontSize) {
        const parsed = Number.parseFloat(style.fontSize);
        if (Number.isFinite(parsed)) {
          this.fontSizePx = parsed;
        }
      }
      if (typeof style?.lineSpacing === 'number') {
        this.lineSpacing = style.lineSpacing;
      }
    }

    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setText(t: string): this {
      this.setTextCalls += 1;
      this.text = t;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setFontSize(size: number | string): this {
      const parsed = typeof size === 'number' ? size : Number.parseFloat(size);
      if (Number.isFinite(parsed)) {
        this.fontSizePx = parsed;
      }
      return this;
    }
    public setLineSpacing(v: number): this {
      this.lineSpacing = v;
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStyle(next?: { color?: string }): this {
      if (next?.color) {
        this.style.color = next.color;
      }
      return this;
    }
    public destroy(): void {}
  }

  class BaseScene {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly createdKeys: StubKey[] = [];
    public readonly scale = Object.assign(new Emitter(), {
      width: 540,
      height: 960,
      displaySize: { width: 540, height: 960 },
      parentSize: { width: 540, height: 960 },
      canvasBounds: { width: 540, height: 960 },
    });
    public readonly textures = {
      exists: () => false,
      remove: () => {},
    };
    public readonly cameras = {
      main: {
        width: 540,
        height: 960,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        centerOn: () => {},
        setScroll: () => {},
      },
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      image: () => new StubImage(),
      text: (
        x: number,
        y: number,
        text: string,
        style?: { color?: string; fontSize?: string; lineSpacing?: number },
      ) => new StubText(x, y, text, style),
    };
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: {
        addKey: (code: number): StubKey => {
          const k = new StubKey();
          this.keysByCode.set(code, k);
          this.createdKeys.push(k);
          return k;
        },
        resetKeys: () => {},
      },
    });
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase: BaseScene };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          H: 72,
          Q: 81,
          E: 69,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
        },
      },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function hexRelLum(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >> 16) & 0xff) * a + ((bgHex >> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >> 8) & 0xff) * a + ((bgHex >> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return (r << 16) | (g << 8) | b;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function cssHexToInt(css: string): number {
  return Number.parseInt(css.replace(/^#/, ''), 16);
}

type SceneTestAccess = InstanceType<typeof MockSceneBase> & {
  sim: ReturnType<typeof createSimState>;
  armoryOpen: boolean;
  armoryInputLockMs: number;
  settlementRollMs: number;
  endCooldownMs: number;
  suppressLeftFireUntilRelease: boolean;
  onboardingHintLabel: { text: string; visible: boolean; y: number; style: { color: string } };
  armoryPillLabel: { text: string; visible: boolean; depth: number; style: { color: string } };
  armoryNoticeLabel: { text: string; visible: boolean };
  overlayTitle: { text: string; visible: boolean; setTextCalls: number };
  overlayStats: { text: string; visible: boolean; setTextCalls: number };
  settlementCtaLabel: { text: string; visible: boolean; setTextCalls: number; style: { color: string } };
  overlayHint: { text: string; visible: boolean; setTextCalls: number; style: { color: string } };
  armoryLaunchLabel: { text: string; visible: boolean; style: { color: string } };
  hudGfx: {
    fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>;
    fillRoundedRectCalls: number;
    strokeRoundedRectCalls: number;
  };
  overlayGfx: {
    clearCalls: number;
    totalFillRectCalls: number;
    fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>;
    fillPathCalls: number;
    fillRoundedRectCalls: number;
    strokeRoundedRectCalls: number;
    fillCircleCalls: number;
    arcCalls: number;
  };
  consumeSimEvents(events: readonly unknown[]): boolean;
  renderHud(): void;
  renderOverlays(): void;
};

describe('Pure settlement presentation contract (src/game/settlementFlow.ts)', () => {
  const sampleSettlement: RunAshSettlement = {
    outcome: 'defeat',
    finalTide: 8,
    kills: 120,
    tideAsh: 90,
    killAsh: 18,
    victoryBonusAsh: 0,
    salvageLevel: 0,
    salvageMultiplier: 1,
    totalAshEarned: 108,
    previousAsh: 50,
    newAshBalance: 158,
    isNewBestTide: true,
    prevBestTide: 4,
    newBestTide: 8,
  };

  it('rolls tide, kills, ashEarned, and ashBalance monotonically from t=0ms -> mid-roll -> exact finals at t>=900ms', () => {
    const r0 = computeSettlementRollDisplay(sampleSettlement, 8, 120, 0, SETTLEMENT_ROLL_DURATION_MS);
    expect(r0.complete).toBe(false);
    expect(r0.linearProgress).toBe(0);
    expect(r0.easedProgress).toBe(0);
    expect(r0.tideReached).toBe(0);
    expect(r0.kills).toBe(0);
    expect(r0.ashEarned).toBe(0);
    expect(r0.ashBalance).toBe(50);

    const rMid = computeSettlementRollDisplay(
      sampleSettlement,
      8,
      120,
      450,
      SETTLEMENT_ROLL_DURATION_MS,
    );
    expect(rMid.complete).toBe(false);
    expect(rMid.linearProgress).toBeCloseTo(0.5, 6);
    expect(rMid.easedProgress).toBeCloseTo(0.75, 6);
    expect(rMid.tideReached).toBeGreaterThan(0);
    expect(rMid.tideReached).toBeLessThan(8);
    expect(rMid.kills).toBeGreaterThan(0);
    expect(rMid.kills).toBeLessThan(120);
    expect(rMid.ashEarned).toBeGreaterThan(0);
    expect(rMid.ashEarned).toBeLessThan(108);
    expect(rMid.ashBalance).toBeGreaterThan(50);
    expect(rMid.ashBalance).toBeLessThan(158);

    // Monotonic sweep across 0..1200ms with zero overshoot
    let prev = r0;
    for (let t = 50; t <= 1200; t += 50) {
      const cur = computeSettlementRollDisplay(
        sampleSettlement,
        8,
        120,
        t,
        SETTLEMENT_ROLL_DURATION_MS,
      );
      expect(cur.tideReached).toBeGreaterThanOrEqual(prev.tideReached);
      expect(cur.tideReached).toBeLessThanOrEqual(8);
      expect(cur.kills).toBeGreaterThanOrEqual(prev.kills);
      expect(cur.kills).toBeLessThanOrEqual(120);
      expect(cur.ashEarned).toBeGreaterThanOrEqual(prev.ashEarned);
      expect(cur.ashEarned).toBeLessThanOrEqual(108);
      expect(cur.ashBalance).toBeGreaterThanOrEqual(prev.ashBalance);
      expect(cur.ashBalance).toBeLessThanOrEqual(158);
      prev = cur;
    }

    const rDone = computeSettlementRollDisplay(
      sampleSettlement,
      8,
      120,
      SETTLEMENT_ROLL_DURATION_MS,
      SETTLEMENT_ROLL_DURATION_MS,
    );
    expect(rDone.complete).toBe(true);
    expect(rDone.tideReached).toBe(8);
    expect(rDone.kills).toBe(120);
    expect(rDone.ashEarned).toBe(108);
    expect(rDone.ashBalance).toBe(158);
  });

  it('handles null settlement, zero duration, negative/NaN inputs, and buildRunSettlementViewState cleanly', () => {
    const nullRoll = computeSettlementRollDisplay(null, 5, 42, Number.NaN, 900);
    expect(nullRoll.complete).toBe(false);
    expect(nullRoll.tideReached).toBe(0);
    expect(nullRoll.kills).toBe(0);
    expect(nullRoll.ashEarned).toBe(0);
    expect(nullRoll.ashBalance).toBe(0);

    const instantRoll = computeSettlementRollDisplay(sampleSettlement, 8, 120, 0, 0);
    expect(instantRoll.complete).toBe(true);
    expect(instantRoll.tideReached).toBe(8);
    expect(instantRoll.kills).toBe(120);
    expect(instantRoll.ashEarned).toBe(108);
    expect(instantRoll.ashBalance).toBe(158);

    const view = buildRunSettlementViewState({
      active: true,
      isStressMode: false,
      outcome: 'victory',
      tideReached: 20,
      kills: 200,
      scrap: 900,
      score: 4200,
      runDurationMs: 120_000,
      settlement: { ...sampleSettlement, outcome: 'victory', finalTide: 20, kills: 200 },
      elapsedMs: 900,
    });
    expect(view.titleText).toBe('二十潮全清');
    expect(view.primaryCtaLabel).toBe('前往军械库');
    expect(view.secondaryHintText).toContain('[H] 军械库');
    expect(view.roll.complete).toBe(true);
  });
});

describe('Director Priority #1: Opening [H] Armory hint -> Rolling Settlement -> Armory -> "出击" loop', () => {
  const origWindow = (globalThis as Record<string, unknown>).window;
  const origDocument = (globalThis as Record<string, unknown>).document;

  beforeEach(() => {
    const memStorage = createMemoryStorage();
    (globalThis as Record<string, unknown>).window = {
      location: { search: '' },
      localStorage: memStorage,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as Record<string, unknown>).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    if (origWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = origWindow;
    }
    if (origDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = origDocument;
    }
  });

  function leftClick(s: SceneTestAccess, x: number, y: number): void {
    s.input.emit('pointerdown', {
      x,
      y,
      button: 0,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
  }

  function advanceMs(scene: AshtideScene, totalMs: number, stepMs = 50): void {
    let remaining = totalMs;
    let clock = 100;
    while (remaining > 0) {
      const dt = Math.min(stepMs, remaining);
      clock += dt;
      scene.update(clock, dt);
      remaining -= dt;
    }
  }

  it('1. Opening screen visibly displays "[H] 军械库" on both onboardingHintLabel and armoryPillLabel with WCAG >= 3.0:1 contrast', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // Immediately visible after create() -> startNewRun()
    expect(s.onboardingHintLabel.visible).toBe(true);
    expect(s.onboardingHintLabel.text).toContain('[H] 军械库');
    expect(s.armoryPillLabel.visible).toBe(true);
    expect(s.armoryPillLabel.text).toBe('[H] 军械库');
    expect(s.armoryPillLabel.depth).toBe(45);

    // Render opening HUD frame and verify WCAG 1.4.11 >= 3.0:1 borders & >= 4.5:1 text contrast
    s.renderHud();
    expect(s.hudGfx.fillRoundedRectCalls).toBe(0);
    expect(s.hudGfx.strokeRoundedRectCalls).toBe(0);

    const armoryPillBg = s.hudGfx.fillRects.find(
      (r) => r.x === 14 && r.y === 852 && r.w === 94 && r.h === 28 && r.color === 0x161a22,
    );
    const armoryPillBorder = s.hudGfx.fillRects.find(
      (r) => r.x === 14 && r.y === 852 && r.w === 94 && r.h <= 2 && r.color === 0xe89b3c,
    );
    expect(armoryPillBg).toBeDefined();
    expect(armoryPillBorder).toBeDefined();
    expect(contrastRatioHex(armoryPillBorder!.color, armoryPillBorder!.alpha, 0x25282f)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(armoryPillBorder!.color, armoryPillBorder!.alpha, 0x161a22)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(cssHexToInt(s.armoryPillLabel.style.color), 1, 0x161a22)).toBeGreaterThanOrEqual(4.5);

    const onboardingBorder = s.hudGfx.fillRects.find(
      (r) => r.y === 762 && r.w === 236 && r.h <= 2 && r.color === 0x758090,
    );
    expect(onboardingBorder).toBeDefined();
    expect(contrastRatioHex(onboardingBorder!.color, onboardingBorder!.alpha, 0x25282f)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(cssHexToInt(s.onboardingHintLabel.style.color), 1, 0x0d1015)).toBeGreaterThanOrEqual(4.5);

    // Clicking the opening [H] 军械库 pill enters Armory directly
    leftClick(s, 60, 866);
    expect(s.armoryOpen).toBe(true);

    s.events.emit('shutdown');
  });

  it('2. Both defeat and victory show rolling Settlement counters (t=0ms low -> t=450ms mid -> t>=900ms exact final) with zero post-roll text churn and WCAG >= 3.0:1 CTA', () => {
    const cases: ReadonlyArray<{
      readonly outcome: 'defeat' | 'victory';
      readonly finalTide: number;
      readonly kills: number;
      readonly priorAsh: number;
      readonly expectedEarned: number;
      readonly expectedTitle: string;
    }> = [
      {
        outcome: 'defeat',
        finalTide: 8,
        kills: 100,
        priorAsh: 60,
        // defeat tideAsh = (8-1)*4 + 4 = 32; killAsh = floor(100*0.04) = 4; total = 36
        expectedEarned: 36,
        expectedTitle: '防线失守',
      },
      {
        outcome: 'victory',
        finalTide: 20,
        kills: 200,
        priorAsh: 40,
        // victory tideAsh = 20*5 = 100; killAsh = floor(200*0.04) = 8; victoryBonus = 75; total = 183
        expectedEarned: 183,
        expectedTitle: '二十潮全清',
      },
    ];

    for (const tc of cases) {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: tc.priorAsh });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.sim.phase = tc.outcome;
      s.consumeSimEvents([
        {
          type: 'run_end',
          tick: 700,
          outcome: tc.outcome,
          finalTide: tc.finalTide,
          kills: tc.kills,
          score: 3200,
        },
      ]);

      // t = 0ms: starts low (0 tide, 0 kills, +0 ash, previousAsh balance)
      s.renderOverlays();
      const v0 = scene.getRunSettlementViewState();
      expect(v0).not.toBeNull();
      expect(v0!.active).toBe(true);
      expect(v0!.roll.complete).toBe(false);
      expect(v0!.roll.tideReached).toBe(0);
      expect(v0!.roll.kills).toBe(0);
      expect(v0!.roll.ashEarned).toBe(0);
      expect(v0!.roll.ashBalance).toBe(tc.priorAsh);
      expect(s.overlayTitle.text).toBe(tc.expectedTitle);
      expect(s.overlayStats.text).toContain('抵达潮次：第 0 潮');
      expect(s.overlayStats.text).toContain('击杀灰者：0');
      expect(s.overlayStats.text).toContain(`灰烬收益：+0（累计 ${tc.priorAsh}）`);
      expect(s.settlementCtaLabel.visible).toBe(true);

      // Verify zero earcut / fillRoundedRect / strokeRoundedRect / circle / arc on Settlement overlay
      expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.fillPathCalls).toBe(0);
      expect(s.overlayGfx.fillCircleCalls).toBe(0);
      expect(s.overlayGfx.arcCalls).toBe(0);

      // Verify WCAG 1.4.11 >= 3.0:1 & text >= 4.5:1 on Settlement CTA button
      const ctaFill = s.overlayGfx.fillRects.find(
        (r) => r.x === 100 && r.y === 556 && r.w === 340 && r.h === 48 && r.color === 0xf59e0b,
      );
      const ctaBorder = s.overlayGfx.fillRects.find(
        (r) => r.x === 100 && r.y === 556 && r.w === 340 && r.h <= 2 && r.color === 0xfef3c7,
      );
      expect(ctaFill).toBeDefined();
      expect(ctaBorder).toBeDefined();
      expect(contrastRatioHex(ctaFill!.color, ctaFill!.alpha, 0x161922)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatioHex(ctaBorder!.color, ctaBorder!.alpha, 0x161922)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatioHex(cssHexToInt(s.settlementCtaLabel.style.color), 1, ctaFill!.color)).toBeGreaterThanOrEqual(4.5);

      // t = 450ms: mid-roll strictly between start and final values
      advanceMs(scene, 450, 50);
      const vMid = scene.getRunSettlementViewState()!;
      expect(vMid.roll.complete).toBe(false);
      expect(vMid.roll.tideReached).toBeGreaterThan(0);
      expect(vMid.roll.tideReached).toBeLessThan(tc.finalTide);
      expect(vMid.roll.kills).toBeGreaterThan(0);
      expect(vMid.roll.kills).toBeLessThan(tc.kills);
      expect(vMid.roll.ashEarned).toBeGreaterThan(0);
      expect(vMid.roll.ashEarned).toBeLessThan(tc.expectedEarned);
      expect(vMid.roll.ashBalance).toBeGreaterThan(tc.priorAsh);
      expect(vMid.roll.ashBalance).toBeLessThan(tc.priorAsh + tc.expectedEarned);
      expect(s.overlayStats.text).toContain(`抵达潮次：第 ${vMid.roll.tideReached} 潮`);
      expect(s.overlayStats.text).toContain(`击杀灰者：${vMid.roll.kills}`);
      expect(s.overlayStats.text).toContain(
        `灰烬收益：+${vMid.roll.ashEarned}（累计 ${vMid.roll.ashBalance}）`,
      );

      // t >= 900ms: exact final tide/kills/ashEarned/ashBalanceAfter
      advanceMs(scene, 450, 50);
      const expectedBal = tc.priorAsh + tc.expectedEarned;
      const vFinal = scene.getRunSettlementViewState()!;
      expect(vFinal.roll.complete).toBe(true);
      expect(vFinal.roll.tideReached).toBe(tc.finalTide);
      expect(vFinal.roll.kills).toBe(tc.kills);
      expect(vFinal.roll.ashEarned).toBe(tc.expectedEarned);
      expect(vFinal.roll.ashBalance).toBe(expectedBal);
      expect(s.overlayStats.text).toContain(`抵达潮次：第 ${tc.finalTide} 潮`);
      expect(s.overlayStats.text).toContain(`击杀灰者：${tc.kills}`);
      expect(s.overlayStats.text).toContain(
        `灰烬收益：+${tc.expectedEarned}（累计 ${expectedBal}）`,
      );

      // Post-roll steady frames must cause ZERO setText calls AND ZERO overlayGfx redraws (P2-2)
      const callsTitle = s.overlayTitle.setTextCalls;
      const callsStats = s.overlayStats.setTextCalls;
      const callsCta = s.settlementCtaLabel.setTextCalls;
      const callsHint = s.overlayHint.setTextCalls;
      const clearCallsBeforeSteady = s.overlayGfx.clearCalls;
      const fillRectCallsBeforeSteady = s.overlayGfx.totalFillRectCalls;
      advanceMs(scene, 1000, 50);
      expect(s.overlayTitle.setTextCalls).toBe(callsTitle);
      expect(s.overlayStats.setTextCalls).toBe(callsStats);
      expect(s.settlementCtaLabel.setTextCalls).toBe(callsCta);
      expect(s.overlayHint.setTextCalls).toBe(callsHint);
      expect(s.overlayGfx.clearCalls).toBe(clearCallsBeforeSteady);
      expect(s.overlayGfx.totalFillRectCalls).toBe(fillRectCallsBeforeSteady);

      s.events.emit('shutdown');
    }
  });

  it('3. Clicking Settlement CTA/canvas (including mid-roll) or pressing Enter/Space/H enters Armory directly instead of skipping Armory', () => {
    const enterActions: ReadonlyArray<{
      readonly label: string;
      readonly advanceBeforeMs: number;
      readonly trigger: (s: SceneTestAccess) => void;
    }> = [
      {
        label: 'click primary CTA mid-roll (450ms)',
        advanceBeforeMs: 450,
        trigger: (s) => leftClick(s, 270, 580),
      },
      {
        label: 'click canvas outside CTA after roll (900ms)',
        advanceBeforeMs: 900,
        trigger: (s) => leftClick(s, 270, 160),
      },
      {
        label: 'press Enter key after endCooldownMs (350ms)',
        advanceBeforeMs: 350,
        trigger: (s) => s.keysByCode.get(13)?.emit('down', {}, { repeat: false }),
      },
      {
        label: 'press Space key after endCooldownMs (350ms)',
        advanceBeforeMs: 350,
        trigger: (s) => s.keysByCode.get(32)?.emit('down', {}, { repeat: false }),
      },
      {
        label: 'press H key immediately (100ms)',
        advanceBeforeMs: 100,
        trigger: (s) => s.keysByCode.get(72)?.emit('down', {}, { repeat: false }),
      },
    ];

    for (const action of enterActions) {
      const scene = new AshtideScene();
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      // Space during combat must NOT open Armory
      s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen, `${action.label}: Space during combat`).toBe(false);

      // End run on defeat
      const simBeforeEnd = s.sim;
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 400, outcome: 'defeat', finalTide: 6, kills: 70, score: 1200 },
      ]);
      advanceMs(scene, action.advanceBeforeMs, 50);

      // Accessibility [M] pill click on Settlement must NOT enter Armory
      leftClick(s, 404, 933);
      expect(s.armoryOpen, `${action.label}: [M] pill stays on Settlement`).toBe(false);

      // OS key-repeat on Enter/Space must be ignored
      s.keysByCode.get(13)?.emit('down', {}, { repeat: true });
      s.keysByCode.get(32)?.emit('down', {}, { repeat: true });
      expect(s.armoryOpen, `${action.label}: ignores key repeat`).toBe(false);

      // Perform actual transition action
      action.trigger(s);
      expect(s.armoryOpen, `${action.label}: enters Armory`).toBe(true);
      expect(s.sim, `${action.label}: does NOT skip Armory by restarting immediately`).toBe(simBeforeEnd);
      expect(s.settlementRollMs, `${action.label}: snaps roll to completion`).toBe(SETTLEMENT_ROLL_DURATION_MS);

      // Render Armory frame: Settlement texts hidden, Armory launch button visible & earcut-free
      scene.update(1500, 16.67);
      expect(s.overlayTitle.visible).toBe(false);
      expect(s.overlayStats.visible).toBe(false);
      expect(s.settlementCtaLabel.visible).toBe(false);
      expect(s.overlayHint.visible).toBe(false);
      expect(s.armoryPillLabel.visible).toBe(false);
      expect(s.armoryLaunchLabel.visible).toBe(true);
      expect(s.overlayGfx.fillRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.strokeRoundedRectCalls).toBe(0);
      expect(s.overlayGfx.fillPathCalls).toBe(0);

      s.events.emit('shutdown');
    }
  });

  it('4. Armory primary launch button text is exact "出击" (WCAG >= 3.0:1) and clicking it or pressing Enter/Space launches a fresh run with new loadout', () => {
    const launchMethods: ReadonlyArray<{
      readonly label: string;
      readonly trigger: (s: SceneTestAccess) => void;
      readonly expectSuppressFire: boolean;
    }> = [
      {
        label: 'click "出击" button',
        trigger: (s) => leftClick(s, 270, 812),
        expectSuppressFire: true,
      },
      {
        label: 'press Enter key',
        trigger: (s) => s.keysByCode.get(13)?.emit('down', {}, { repeat: false }),
        expectSuppressFire: false,
      },
      {
        label: 'press Space key',
        trigger: (s) => s.keysByCode.get(32)?.emit('down', {}, { repeat: false }),
        expectSuppressFire: false,
      },
    ];

    for (const method of launchMethods) {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: 200 });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      // End run -> wait past 300ms endCooldownMs -> enter Armory via Enter
      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 5, kills: 60, score: 900 },
      ]);
      advanceMs(scene, 350, 50);
      s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
      expect(s.armoryOpen).toBe(true);

      // Advance past 240ms Settlement->Armory entry input lock before clicking upgrades / launching
      advanceMs(scene, 250, 50);
      expect(s.armoryInputLockMs).toBe(0);

      s.renderOverlays();
      expect(s.armoryLaunchLabel.text).toBe('出击');
      expect(s.armoryLaunchLabel.visible).toBe(true);
      // P2-1: Context-accurate notice copy when entering Armory from Settlement
      expect(s.armoryNoticeLabel.text).toContain('[Enter / Space / H] 出击');

      // Verify WCAG 1.4.11 >= 3.0:1 & text >= 4.5:1 on Armory "出击" button
      const launchFill = s.overlayGfx.fillRects.find(
        (r) => r.x === 90 && r.y === 788 && r.w === 360 && r.h === 48 && r.color === 0xf59e0b,
      );
      const launchBorder = s.overlayGfx.fillRects.find(
        (r) => r.x === 90 && r.y === 788 && r.w === 360 && r.h <= 2 && r.color === 0xfef3c7,
      );
      expect(launchFill).toBeDefined();
      expect(launchBorder).toBeDefined();
      expect(contrastRatioHex(launchFill!.color, launchFill!.alpha, 0x11151d)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatioHex(launchBorder!.color, launchBorder!.alpha, 0x11151d)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatioHex(cssHexToInt(s.armoryLaunchLabel.style.color), 1, launchFill!.color)).toBeGreaterThanOrEqual(4.5);

      // Buy & equip ridgebreaker (key [2], cost 80) AND buy hull_reinforce Lv.1 (click slot 0 at x=120, y=640, cost 40)
      s.keysByCode.get(50)?.emit('down', {}, { repeat: false });
      leftClick(s, 120, 640);
      expect(scene.getMetaStore().getState().selectedTurretId).toBe('ridgebreaker');
      expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(1);

      const simBeforeLaunch = s.sim;
      method.trigger(s);

      expect(s.armoryOpen, `${method.label}: closes Armory`).toBe(false);
      expect(s.sim, `${method.label}: creates fresh SimState`).not.toBe(simBeforeLaunch);
      expect(s.sim.phase, `${method.label}: launches into combat`).toBe('combat');
      expect(s.settlementRollMs, `${method.label}: resets settlementRollMs`).toBe(0);
      expect(s.sim.turret.spec.id, `${method.label}: applies equipped turret`).toBe('ridgebreaker');
      expect(s.sim.maxHp, `${method.label}: applies hull_reinforce +6 bonus`).toBe(
        TURRET_BY_ID.ridgebreaker.hull.maxHp + 6,
      );
      expect(s.suppressLeftFireUntilRelease).toBe(method.expectSuppressFire);

      s.events.emit('shutdown');
    }
  });

  it('5. Keeps [R] quick-restart in normal mode and immediate click-to-restart in ?stress=50 mode, and cleans up all key listeners on shutdown', () => {
    // 5a. Normal mode: [R] quick-restarts from Settlement without opening Armory
    const normalScene = new AshtideScene();
    normalScene.create();
    const ns = normalScene as unknown as SceneTestAccess;

    for (const outcome of ['defeat', 'victory'] as const) {
      const simBefore = ns.sim;
      ns.sim.phase = outcome;
      ns.consumeSimEvents([
        { type: 'run_end', tick: 500, outcome, finalTide: 10, kills: 90, score: 1500 },
      ]);
      advanceMs(normalScene, 450, 50);
      expect(ns.settlementRollMs).toBe(450);

      ns.keysByCode.get(82)?.emit('down', {}, { repeat: false });
      expect(ns.armoryOpen).toBe(false);
      expect(ns.sim).not.toBe(simBefore);
      expect(ns.sim.phase).toBe('combat');
      expect(ns.settlementRollMs).toBe(0);
    }

    ns.events.emit('shutdown');
    expect(ns.settlementRollMs).toBe(0);
    for (const key of ns.createdKeys) {
      expect(key.listenerCount('down')).toBe(0);
    }

    // 5b. Stress mode (?stress=50): bypasses Armory & restarts immediately on click or [R]
    const win = (globalThis as Record<string, unknown>).window as {
      location: { search: string };
    };
    win.location.search = '?stress=50';

    const stressScene = new AshtideScene();
    stressScene.create();
    const ss = stressScene as unknown as SceneTestAccess;

    expect(ss.onboardingHintLabel.visible).toBe(false);
    expect(ss.armoryPillLabel.visible).toBe(false);

    const stressSimBefore = ss.sim;
    ss.sim.phase = 'defeat';
    ss.consumeSimEvents([
      { type: 'run_end', tick: 200, outcome: 'defeat', finalTide: 1, kills: 50, score: 500 },
    ]);
    ss.endCooldownMs = 0;
    ss.renderOverlays();

    expect(ss.settlementCtaLabel.visible).toBe(false);
    expect(ss.overlayHint.text).toBe('点击画布或按 R 立即重开');

    // Enter/Space/H must NOT open Armory in stress mode
    ss.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    ss.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    ss.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(ss.armoryOpen).toBe(false);

    // Canvas click restarts stress mode immediately
    leftClick(ss, 270, 500);
    expect(ss.armoryOpen).toBe(false);
    expect(ss.sim).not.toBe(stressSimBefore);
    expect(ss.sim.phase).toBe('combat');
    expect(ss.sim.ashers.length).toBe(50);

    // [R] also restarts stress mode immediately
    const stressSimAfterClick = ss.sim;
    ss.sim.phase = 'victory';
    ss.keysByCode.get(82)?.emit('down', {}, { repeat: false });
    expect(ss.armoryOpen).toBe(false);
    expect(ss.sim).not.toBe(stressSimAfterClick);
    expect(ss.sim.phase).toBe('combat');

    ss.events.emit('shutdown');
  });

  it('6. [P1-1, P1-2, P2-1] Enforces 300ms post-death endCooldownMs on Space/Enter/click, 240ms Settlement->Armory entry lock against double-click/double-tap, and context-accurate Armory notice', () => {
    const scene = new AshtideScene();
    scene.getMetaStore().resetForTesting({ ash: 200 });
    scene.create();
    const s = scene as unknown as SceneTestAccess;

    // P2-1 mid-combat check: [H] in combat opens immediately (armoryInputLockMs === 0) with [H] 返回 notice
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(0);
    s.renderOverlays();
    expect(s.armoryNoticeLabel.text).toContain('[H] 返回');
    // Close back to combat
    s.keysByCode.get(72)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);

    // Trigger defeat -> endCooldownMs = 300
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 300, outcome: 'defeat', finalTide: 5, kills: 60, score: 900 },
    ]);
    expect(s.endCooldownMs).toBe(300);

    // P1-2: Space, Enter, and canvas/CTA clicks during endCooldownMs > 0 (t=0ms and t=200ms) MUST stay on Settlement
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    leftClick(s, 270, 580);
    expect(s.armoryOpen).toBe(false);

    advanceMs(scene, 200, 50);
    expect(s.endCooldownMs).toBe(100);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    leftClick(s, 270, 580);
    expect(s.armoryOpen).toBe(false);

    // Advance past 300ms -> click CTA to enter Armory -> sets armoryInputLockMs = 240
    advanceMs(scene, 150, 50);
    expect(s.endCooldownMs).toBe(0);
    const simBeforeArmory = s.sim;
    leftClick(s, 270, 580);
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(240);

    const ashOnEntry = scene.getMetaStore().getState().ash;
    const bonusLvOnEntry = scene.getMetaStore().getState().bonusLevels.hull_reinforce;

    // P1-1: Rapid double-click on lower canvas ("出击" at 270,812) and bonus slot (120,640),
    // plus rapid double-tap Space / Enter / Esc during 240ms lock MUST NOT spend Ash or skip Armory
    leftClick(s, 120, 640);
    leftClick(s, 270, 812);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    s.keysByCode.get(27)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBeforeArmory);
    expect(scene.getMetaStore().getState().ash).toBe(ashOnEntry);
    expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(bonusLvOnEntry);

    // Advance 150ms (still 90ms locked): still blocked
    advanceMs(scene, 150, 50);
    expect(s.armoryInputLockMs).toBe(90);
    leftClick(s, 270, 812);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simBeforeArmory);

    // Advance remaining 100ms (>= 240ms total): lock expires, bonus purchase & Space/click launch succeed cleanly
    advanceMs(scene, 100, 50);
    expect(s.armoryInputLockMs).toBe(0);
    leftClick(s, 120, 640);
    expect(scene.getMetaStore().getState().bonusLevels.hull_reinforce).toBe(bonusLvOnEntry + 1);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simBeforeArmory);
    expect(s.sim.phase).toBe('combat');

    // Also test rapid double-tap Space/Enter entry path itself
    const simRun2 = s.sim;
    s.sim.phase = 'victory';
    s.consumeSimEvents([
      { type: 'run_end', tick: 900, outcome: 'victory', finalTide: 20, kills: 150, score: 3000 },
    ]);
    advanceMs(scene, 350, 50);
    // Double-tap Space rapidly: 1st opens Armory, 2nd is swallowed by 240ms lock
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.armoryInputLockMs).toBe(240);
    s.keysByCode.get(32)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(true);
    expect(s.sim).toBe(simRun2);

    // After 250ms, Enter launches fresh run
    advanceMs(scene, 250, 50);
    s.keysByCode.get(13)?.emit('down', {}, { repeat: false });
    expect(s.armoryOpen).toBe(false);
    expect(s.sim).not.toBe(simRun2);
    expect(s.sim.phase).toBe('combat');
    expect(s.armoryInputLockMs).toBe(0);

    s.events.emit('shutdown');
  });

  it('7. [P2-3] Renders Tide-1 0-kill / 0-ash defeat cleanly through AshtideScene.renderOverlays() with prior Ash preserved and zero NaN', () => {
    for (const priorAsh of [75, 0] as const) {
      const scene = new AshtideScene();
      scene.getMetaStore().resetForTesting({ ash: priorAsh });
      scene.create();
      const s = scene as unknown as SceneTestAccess;

      s.sim.phase = 'defeat';
      s.consumeSimEvents([
        { type: 'run_end', tick: 60, outcome: 'defeat', finalTide: 1, kills: 0, score: 0 },
      ]);
      expect(scene.getMetaStore().getState().ash).toBe(priorAsh);

      // t = 0ms
      s.renderOverlays();
      expect(s.overlayTitle.text).toBe('防线失守');
      expect(s.overlayStats.text).toContain('抵达潮次：第 0 潮');
      expect(s.overlayStats.text).toContain('击杀灰者：0');
      expect(s.overlayStats.text).toContain(`灰烬收益：+0（累计 ${priorAsh}）`);
      expect(s.overlayStats.text).not.toMatch(/NaN|Infinity|undefined/);

      // t = 450ms (mid-roll)
      advanceMs(scene, 450, 50);
      expect(s.overlayStats.text).toContain(`灰烬收益：+0（累计 ${priorAsh}）`);
      expect(s.overlayStats.text).not.toMatch(/NaN|Infinity|undefined/);

      // t >= 900ms (complete)
      advanceMs(scene, 450, 50);
      const view = scene.getRunSettlementViewState()!;
      expect(view.roll.complete).toBe(true);
      expect(view.roll.tideReached).toBe(1);
      expect(view.roll.kills).toBe(0);
      expect(view.roll.ashEarned).toBe(0);
      expect(view.roll.ashBalance).toBe(priorAsh);
      expect(s.overlayStats.text).toContain('抵达潮次：第 1 潮');
      expect(s.overlayStats.text).toContain('击杀灰者：0');
      expect(s.overlayStats.text).toContain(`灰烬收益：+0（累计 ${priorAsh}）`);
      expect(s.overlayStats.text).not.toMatch(/NaN|Infinity|undefined/);

      // Post-roll steady frames skip redraw cleanly
      const clearsBefore = s.overlayGfx.clearCalls;
      advanceMs(scene, 500, 50);
      expect(s.overlayGfx.clearCalls).toBe(clearsBefore);

      s.events.emit('shutdown');
    }
  });
});
