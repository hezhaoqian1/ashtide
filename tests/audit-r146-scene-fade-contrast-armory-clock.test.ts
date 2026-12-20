import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  createSimState,
  turretDefToCreateSimOptions,
  type SimState,
} from '../src/sim/index.ts';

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
    public width = 96;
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
    public fillPathCount = 0;
    public strokePathCount = 0;
    public rects: RecordedRect[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.clearCount += 1;
      this.rects.length = 0;
      this.nanCount = 0;
      this.fillPathCount = 0;
      this.strokePathCount = 0;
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
    public strokePath(): this {
      this.strokePathCount += 1;
      return this;
    }
    public fillPath(): this {
      this.fillPathCount += 1;
      return this;
    }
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
import { COMBAT_A11Y_TOAST_Y } from '../src/game/onboardingTouchRenderer.ts';

interface SpyGfxInst {
  clearCount: number;
  nanCount: number;
  fillPathCount: number;
  strokePathCount: number;
  rects: RecordedRect[];
  clear(): SpyGfxInst;
}

interface TextProbe {
  text: string;
  x: number;
  y: number;
  alpha: number;
  visible: boolean;
  style: Record<string, unknown>;
  setVisible(v: boolean): TextProbe;
  setAlpha(a: number): TextProbe;
}

interface SceneProbe {
  events: { emit(ev: string): void };
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  audioPillHovered: boolean;
  windowBlurred: boolean;
  visualTimeMs: number;
  lastUpdateClockMs: number;
  bannerTimerMs: number;
  bannerSubtitleText: string;
  damageNumberTopBound: number;
  onboardingHintMs: number;
  a11yToastMs: number;
  sweepCalloutTimerMs: number;
  sweepCalloutIsBossPriority: boolean;
  sweepCalloutBossKind: 'interrupt' | 'tether' | 'vent' | null;
  lowHpWarningScratch: { active: boolean };
  hudGfx: SpyGfxInst;
  bannerLabel: TextProbe;
  bossPhaseSubLabel?: TextProbe;
  onboardingHintLabel: TextProbe;
  a11yToastLabel: TextProbe;
  audioPillHoverHintLabel?: TextProbe;
  sweepCalloutLabel: TextProbe;
  showBanner(message: string, durationMs: number, subtitle?: string): void;
  showA11yToast(message: string, durationMs?: number): void;
  syncA11yToastPosition(): void;
  getBannerPlateBottomY(): number;
  drawBannerPlate(g: SpyGfxInst): void;
  updateVisualEffects(rawDtMs: number, effDtMs: number, alpha: number, strobeDtMs?: number): void;
  renderHud(): void;
  resolveSafeVisualTimeMs(): number;
  openArmory(lockMs?: number): void;
  closeArmoryResumeRun(): void;
}

const mountedScenes: SceneProbe[] = [];

function mountScene(turretId: TurretId = 'ashrain'): { scene: AshtideScene; s: SceneProbe } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneProbe;
  const spec = TURRET_BY_ID[turretId];
  s.sim = createSimState(20261220, turretDefToCreateSimOptions(spec));
  s.sim.phase = 'combat';
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.armoryOpen = false;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
  s.prefersReducedMotion = false;
  mountedScenes.push(s);
  return { scene, s };
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    mountedScenes.pop()!.events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

const clamp01 = (v: number): number => (Number.isNaN(v) || v < 0 ? 0 : v > 1 ? 1 : v);
const expectedFadeLabelAlpha = (a: number): number => {
  const c = clamp01(a);
  return c <= 0 ? 0 : c >= 1 ? 1 : Math.min(1, Math.max(c, Math.sqrt(c) * 1.12));
};

type Rgb = readonly [number, number, number];
function parseHexColor(color: number | string): Rgb {
  const n =
    typeof color === 'number'
      ? color & 0xffffff
      : Number.parseInt(color.replace(/^#/, ''), 16) & 0xffffff;
  return [(n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function blendOver(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = clamp01(alpha);
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function relativeLuminance(rgb: Rgb): number {
  const ch = (c: number): number => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(rgb[0]) + 0.7152 * ch(rgb[1]) + 0.0722 * ch(rgb[2]);
}

function contrastRatio(c1: Rgb, c2: Rgb): number {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('[R146-2 · P2] Regular / Card / Boss Phase Banner Fade-Out WCAG 1.4.3 Contrast & <= 0.02 Plate-Less Ghost Closure', () => {
  it('lifts bannerLabel & bossPhaseSubLabel via resolveFadeLabelAlpha while keeping plate 0x0c0e13 at raw 0.86*plateAlpha and guaranteeing >= 4.5:1 at fade=0.58', () => {
    const { s } = mountScene();
    s.showBanner('铁脊执潮者 · 形态二：裂脊召潮', 2200, '热浪脉冲：注意降温节奏');

    const roadBg = parseHexColor(0x25282f);
    const slateBg = parseHexColor(0x475569);
    const sampleTimers = [10, 88, 175, 203, 280, 350, 1000] as const;
    let prevLabelAlpha = -1;

    for (const ms of sampleTimers) {
      const rawFade = ms < 350 ? ms / 350 : 1;
      const expectedLabel = expectedFadeLabelAlpha(rawFade);

      // Path A: updateVisualEffects + drawBannerPlate
      s.bannerTimerMs = ms;
      s.updateVisualEffects(0, 0, 1, 0);
      s.hudGfx.clear();
      s.drawBannerPlate(s.hudGfx);

      expect(s.bannerLabel.visible, `ms=${ms}: bannerLabel visible`).toBe(true);
      expect(s.bossPhaseSubLabel?.visible, `ms=${ms}: bossPhaseSubLabel visible`).toBe(true);
      expect(s.bannerLabel.alpha, `ms=${ms}: bannerLabel lifted alpha`).toBeCloseTo(expectedLabel, 6);
      expect(s.bossPhaseSubLabel!.alpha, `ms=${ms}: bossPhaseSubLabel lifted alpha`).toBeCloseTo(
        expectedLabel,
        6,
      );
      expect(s.bannerLabel.alpha, `ms=${ms}: monotonic`).toBeGreaterThanOrEqual(prevLabelAlpha);
      prevLabelAlpha = s.bannerLabel.alpha;

      // Plate 0x0c0e13 MUST keep raw 0.86 * rawFade (NOT lifted!)
      const plate = s.hudGfx.rects.find((r) => r.color === 0x0c0e13 && r.h === 54);
      expect(plate, `ms=${ms}: 54px plate exists`).toBeDefined();
      expect(plate!.alpha, `ms=${ms}: plate retains raw 0.86*rawFade`).toBeCloseTo(0.86 * rawFade, 6);

      // Trim rects MUST keep raw 0.92 * rawFade (NOT lifted!)
      const trims = s.hudGfx.rects.filter((r) => (r.color === 0x94a3b8 || r.color === 0xf59e0b));
      expect(trims.length, `ms=${ms}: 4 trim bars`).toBe(4);
      for (const tr of trims) {
        expect(tr.alpha, `ms=${ms}: trim retains raw 0.92*rawFade`).toBeCloseTo(0.92 * rawFade, 6);
      }
      expect(s.hudGfx.nanCount, `ms=${ms}: 0 NaN`).toBe(0);
      expect(s.hudGfx.strokePathCount, `ms=${ms}: 0 strokePath`).toBe(0);

      // Path B: direct drawBannerPlate without prior updateVisualEffects
      s.bannerTimerMs = ms;
      s.bannerLabel.setAlpha(1);
      s.bossPhaseSubLabel!.setAlpha(1);
      s.hudGfx.clear();
      s.drawBannerPlate(s.hudGfx);
      const plateDirect = s.hudGfx.rects.find((r) => r.color === 0x0c0e13 && r.h === 54);
      expect(plateDirect!.alpha, `ms=${ms} direct: plate retains raw 0.86*rawFade`).toBeCloseTo(
        0.86 * rawFade,
        6,
      );
      expect(s.bannerLabel.alpha, `ms=${ms} direct: bannerLabel lifted`).toBeCloseTo(expectedLabel, 6);
      expect(s.bossPhaseSubLabel!.alpha, `ms=${ms} direct: bossPhaseSubLabel lifted`).toBeCloseTo(
        expectedLabel,
        6,
      );

      if (ms === 203) {
        // Check WCAG 1.4.3 AA >= 4.5:1 for BOTH Flash-OFF (#e5c87b) and Flash-ON (#fde68a) + title (#fef3c7)
        for (const flashEnabled of [false, true] as const) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled,
            flashIntensity: flashEnabled ? 1 : 0,
            reducedMotion: false,
          };
          s.hudGfx.clear();
          s.drawBannerPlate(s.hudGfx);
          const titleHex = String(s.bannerLabel.style.color ?? '#fef3c7');
          const subHex = String(s.bossPhaseSubLabel!.style.color ?? '#e5c87b');
          expect(subHex).toBe(flashEnabled ? '#fde68a' : '#e5c87b');
          for (const [bgName, bg] of [['road', roadBg], ['slate', slateBg]] as const) {
            const compositedPlate = blendOver(parseHexColor(0x0c0e13), 0.86 * rawFade, bg);
            const titleCr = contrastRatio(
              blendOver(parseHexColor(titleHex), s.bannerLabel.alpha, compositedPlate),
              compositedPlate,
            );
            const subCr = contrastRatio(
              blendOver(parseHexColor(subHex), s.bossPhaseSubLabel!.alpha, compositedPlate),
              compositedPlate,
            );
            expect(
              titleCr,
              `a=0.58 flash=${String(flashEnabled)} ${bgName}: bannerLabel CR >= 4.5`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(
              subCr,
              `a=0.58 flash=${String(flashEnabled)} ${bgName}: bossPhaseSubLabel CR >= 4.5`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      }

      if (ms >= 350) {
        expect(s.bannerLabel.alpha).toBe(1);
        expect(s.bossPhaseSubLabel!.alpha).toBe(1);
      }
    }
  });

  it('synchronously hides bannerLabel & bossPhaseSubLabel when rawFade <= 0.02 (0 plate-less ghost frames) and stays safe when bannerTimerMs === 0', () => {
    const { s } = mountScene();
    s.showBanner('第 5 潮 来袭', 1400, '新武装生效 · 壁垒补强 Lv.1');

    // A) rawFade <= 0.02 (ms <= 7) hides BOTH labels in drawBannerPlate AND updateVisualEffects
    for (const lowMs of [7, 5, 1] as const) {
      s.bannerTimerMs = lowMs;
      s.bannerLabel.setVisible(true).setAlpha(1);
      s.bossPhaseSubLabel!.setVisible(true).setAlpha(1);
      s.hudGfx.clear();
      s.drawBannerPlate(s.hudGfx);

      expect(s.bannerLabel.visible, `drawBannerPlate ms=${lowMs}: bannerLabel hidden`).toBe(false);
      expect(s.bossPhaseSubLabel!.visible, `drawBannerPlate ms=${lowMs}: bossPhaseSubLabel hidden`).toBe(
        false,
      );
      expect(
        s.hudGfx.rects.filter((r) => r.color === 0x0c0e13),
        `drawBannerPlate ms=${lowMs}: 0 plate rects`,
      ).toHaveLength(0);
      expect(s.getBannerPlateBottomY(), `ms=${lowMs}: getBannerPlateBottomY === 0`).toBe(0);

      // Same invariant through updateVisualEffects (also restores damageNumberTopBound immediately on single-line banner)
      s.bannerSubtitleText = '';
      s.bannerTimerMs = lowMs;
      s.bannerLabel.setVisible(true).setAlpha(1);
      s.bossPhaseSubLabel!.setVisible(true).setAlpha(1);
      s.updateVisualEffects(0, 0, 1, 0);
      expect(s.bannerLabel.visible, `updateVisualEffects ms=${lowMs}: bannerLabel hidden`).toBe(false);
      expect(
        s.bossPhaseSubLabel!.visible,
        `updateVisualEffects ms=${lowMs}: bossPhaseSubLabel hidden`,
      ).toBe(false);
      expect(
        s.damageNumberTopBound,
        `updateVisualEffects ms=${lowMs}: damageNumberTopBound released below banner`,
      ).toBeLessThan(100);
      s.bannerSubtitleText = '新武装生效 · 壁垒补强 Lv.1';
    }

    // B) Stale bannerLabel.alpha <= 0.02 with bannerTimerMs > 0 also hides BOTH labels (no orphan bannerLabel)
    s.bannerTimerMs = 1200;
    s.bannerLabel.setVisible(true).setAlpha(0.015);
    s.bossPhaseSubLabel!.setVisible(true).setAlpha(1);
    s.hudGfx.clear();
    s.drawBannerPlate(s.hudGfx);
    expect(s.bannerLabel.visible, 'stale alpha<=0.02 hides bannerLabel').toBe(false);
    expect(s.bossPhaseSubLabel!.visible, 'stale alpha<=0.02 hides bossPhaseSubLabel').toBe(false);
    expect(s.hudGfx.rects.filter((r) => r.color === 0x0c0e13)).toHaveLength(0);

    // C) Safe compatibility when bannerTimerMs === 0 even if bannerLabel.alpha is set directly to 1
    s.bannerTimerMs = 0;
    s.bannerLabel.setAlpha(1);
    s.bossPhaseSubLabel!.setVisible(true);
    s.hudGfx.clear();
    s.drawBannerPlate(s.hudGfx);
    expect(s.bossPhaseSubLabel!.visible).toBe(false);
    expect(s.hudGfx.rects.filter((r) => r.color === 0x0c0e13)).toHaveLength(0);
    expect(s.hudGfx.nanCount).toBe(0);
  });
});

describe('[R146-3 · P2] Desktop First-Run Defense-Line Micro-Hint (onboardingHintLabel) 800ms Fade-Out Contrast', () => {
  it('lifts onboardingHintLabel alpha in both updateVisualEffects & renderHud while keeping pure fillRect backdrop at raw 0.86*hintFade and hiding <= 0.02', () => {
    const { s } = mountScene();
    const roadBg = parseHexColor(0x25282f);
    const slateBg = parseHexColor(0x475569);

    // A) hintFade <= 0.02 (ms <= 16) hides both label and y=762 pill backdrop
    for (const lowMs of [16, 10, 1] as const) {
      s.onboardingHintMs = lowMs;
      s.onboardingHintLabel.setVisible(true).setAlpha(1);
      s.updateVisualEffects(0, 0, 1, 0);
      expect(s.onboardingHintLabel.visible, `updateVisualEffects ms=${lowMs}: hidden`).toBe(false);

      s.onboardingHintMs = lowMs;
      s.onboardingHintLabel.setVisible(true).setAlpha(1);
      s.hudGfx.clear();
      s.renderHud();
      expect(s.onboardingHintLabel.visible, `renderHud ms=${lowMs}: hidden`).toBe(false);
      expect(
        s.hudGfx.rects.filter((r) => r.y === 762 && r.h === 20 && r.color === 0x0d1015),
        `renderHud ms=${lowMs}: 0 pill backdrop rects`,
      ).toHaveLength(0);
    }

    // B) Fade progression across 24ms..4200ms
    const samples = [24, 200, 400, 640, 800, 4200] as const;
    let prevAlpha = -1;

    for (const ms of samples) {
      const hintFade = ms < 800 ? ms / 800 : 1;
      const expectedAlpha = expectedFadeLabelAlpha(hintFade);

      s.onboardingHintMs = ms;
      s.updateVisualEffects(0, 0, 1, 0);
      expect(s.onboardingHintLabel.visible, `update ms=${ms}: visible`).toBe(true);
      expect(s.onboardingHintLabel.alpha, `update ms=${ms}: lifted alpha`).toBeCloseTo(
        expectedAlpha,
        6,
      );

      // Reset alpha to verify renderHud() independently applies resolveFadeLabelAlpha(hintFade)
      s.onboardingHintLabel.setAlpha(0.1);
      s.hudGfx.clear();
      s.renderHud();
      expect(s.onboardingHintLabel.visible, `renderHud ms=${ms}: visible`).toBe(true);
      expect(s.onboardingHintLabel.alpha, `renderHud ms=${ms}: lifted alpha`).toBeCloseTo(
        expectedAlpha,
        6,
      );
      expect(s.onboardingHintLabel.alpha, `ms=${ms}: monotonic`).toBeGreaterThanOrEqual(prevAlpha);
      prevAlpha = s.onboardingHintLabel.alpha;

      const pillBg = s.hudGfx.rects.find(
        (r) => r.y === 762 && r.h === 20 && r.color === 0x0d1015,
      );
      const pillTrim = s.hudGfx.rects.find(
        (r) => r.y === 762 && r.h <= 2 && r.color === 0x758090,
      );
      expect(pillBg, `ms=${ms}: pill backdrop drawn`).toBeDefined();
      expect(pillTrim, `ms=${ms}: pill border drawn`).toBeDefined();
      expect(pillBg!.alpha, `ms=${ms}: backdrop raw 0.86*hintFade`).toBeCloseTo(0.86 * hintFade, 6);
      expect(pillTrim!.alpha, `ms=${ms}: border raw 0.96*hintFade`).toBeCloseTo(0.96 * hintFade, 6);
      expect(s.hudGfx.fillPathCount, `ms=${ms}: 0 fillPath`).toBe(0);
      expect(s.hudGfx.strokePathCount, `ms=${ms}: 0 strokePath`).toBe(0);
      expect(s.hudGfx.nanCount, `ms=${ms}: 0 NaN`).toBe(0);

      if (ms === 400) {
        const fgHex = String(s.onboardingHintLabel.style.color ?? '#e2e8f0');
        for (const [bgName, bg] of [['road', roadBg], ['slate', slateBg]] as const) {
          const compPlate = blendOver(parseHexColor(0x0d1015), 0.86 * hintFade, bg);
          const cr = contrastRatio(
            blendOver(parseHexColor(fgHex), s.onboardingHintLabel.alpha, compPlate),
            compPlate,
          );
          expect(cr, `hintFade=0.50 ${bgName}: WCAG >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
        }
      }
      if (ms >= 800) {
        expect(s.onboardingHintLabel.alpha).toBe(1);
      }
    }
  });
});

describe('[R146-4 · P2] a11yToastLabel Dark Backing Plate & a11yToastLabel / sweepCalloutLabel Fade-Out Contrast', () => {
  it('adds dark rgba(13, 16, 21, 0.9) backing + {x:6,y:2} padding on a11yToastLabel while locking strokeThickness===2 and canonical Y coordinates', () => {
    const { s } = mountScene();
    expect(s.a11yToastLabel.style.color).toBe('#f4efe6');
    expect(s.a11yToastLabel.style.stroke).toBe('#0d1015');
    expect(s.a11yToastLabel.style.strokeThickness).toBe(2);
    expect(s.a11yToastLabel.style.backgroundColor).toBe('rgba(13, 16, 21, 0.9)');
    expect(s.a11yToastLabel.style.padding).toEqual({ x: 6, y: 2 });

    // Canonical Y positions preserved across combat / upgrade / armory
    s.armoryOpen = false;
    s.sim.phase = 'combat';
    s.syncA11yToastPosition();
    expect(s.a11yToastLabel.y).toBe(COMBAT_A11Y_TOAST_Y);

    s.sim.phase = 'upgrade';
    s.syncA11yToastPosition();
    expect(s.a11yToastLabel.y).toBe(118);

    s.armoryOpen = true;
    s.syncA11yToastPosition();
    expect(s.a11yToastLabel.y).toBe(894);

    // WCAG 1.4.3 AA over bright slate 0x475569 and bright 0x64748b at full alpha and fade=0.50
    for (const brightHex of [0x475569, 0x64748b] as const) {
      const bg = parseHexColor(brightHex);
      const plateFull = blendOver(parseHexColor(0x0d1015), 0.9, bg);
      expect(contrastRatio(parseHexColor('#f4efe6'), plateFull)).toBeGreaterThanOrEqual(4.5);

      const lifted50 = expectedFadeLabelAlpha(0.5);
      const plate50 = blendOver(parseHexColor(0x0d1015), 0.9 * lifted50, bg);
      const fg50 = blendOver(parseHexColor('#f4efe6'), lifted50, plate50);
      expect(contrastRatio(fg50, plate50)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('applies resolveFadeLabelAlpha & <= 0.02 hiding on a11yToastLabel in both combat and Armory, and still restores audioPillHoverHintLabel at 0ms', () => {
    const { scene, s } = mountScene();
    const samples = [9, 75, 150, 240, 300, 1200] as const;

    // 1. Combat branch (updateVisualEffects)
    s.armoryOpen = false;
    s.showA11yToast('音频：已静音', 1200);
    let prevCombat = -1;
    for (const ms of samples) {
      const fade = ms < 300 ? ms / 300 : 1;
      s.a11yToastMs = ms;
      s.a11yToastLabel.setVisible(true);
      s.updateVisualEffects(0, 0, 1, 0);
      expect(s.a11yToastLabel.visible, `combat ms=${ms}: visible`).toBe(true);
      expect(s.a11yToastLabel.alpha, `combat ms=${ms}: lifted alpha`).toBeCloseTo(
        expectedFadeLabelAlpha(fade),
        6,
      );
      expect(s.a11yToastLabel.alpha).toBeGreaterThanOrEqual(prevCombat);
      prevCombat = s.a11yToastLabel.alpha;
    }

    // Combat fade <= 0.02 hides toast, then decaying to 0 restores hovered audio pill hint!
    s.audioPillHovered = true;
    s.windowBlurred = false;
    s.a11yToastMs = 6;
    s.a11yToastLabel.setVisible(true).setAlpha(1);
    s.updateVisualEffects(0, 0, 1, 0);
    expect(s.a11yToastLabel.visible, 'combat fade=0.02 hides toast').toBe(false);
    s.updateVisualEffects(16, 16, 1, 16);
    expect(s.a11yToastMs).toBe(0);
    expect(s.a11yToastLabel.visible).toBe(false);
    expect(
      s.audioPillHoverHintLabel?.visible,
      'combat: hover hint restores cleanly when toast finishes after <=0.02 hide',
    ).toBe(true);

    // 2. Armory branch (scene.update while armoryOpen=true)
    s.openArmory(0);
    s.showA11yToast('闪烁：50%', 1200);
    let clock = 2000;
    let prevArmory = -1;
    for (const ms of samples) {
      const fade = ms < 300 ? ms / 300 : 1;
      // Add 16ms so post-decay remaining time equals `ms`
      s.a11yToastMs = ms + 16;
      s.a11yToastLabel.setVisible(true);
      s.lastUpdateClockMs = clock - 16;
      scene.update(clock, 16);
      clock += 16;
      expect(s.a11yToastMs, `armory ms=${ms}`).toBeCloseTo(ms, 4);
      expect(s.a11yToastLabel.visible, `armory ms=${ms}: visible`).toBe(true);
      expect(s.a11yToastLabel.alpha, `armory ms=${ms}: lifted alpha`).toBeCloseTo(
        expectedFadeLabelAlpha(fade),
        6,
      );
      expect(s.a11yToastLabel.alpha).toBeGreaterThanOrEqual(prevArmory);
      prevArmory = s.a11yToastLabel.alpha;
    }

    // Armory fade <= 0.02 hides toast, then decaying to 0 restores hovered audio pill hint!
    s.audioPillHovered = true;
    s.windowBlurred = false;
    s.audioPillHoverHintLabel?.setVisible(false);
    s.a11yToastMs = 21; // 21 - 16 = 5ms -> fade = 5/300 <= 0.02
    s.a11yToastLabel.setVisible(true).setAlpha(1);
    scene.update(clock, 16);
    clock += 16;
    expect(s.a11yToastMs).toBeCloseTo(5, 4);
    expect(s.a11yToastLabel.visible, 'armory fade<=0.02 hides toast').toBe(false);
    scene.update(clock, 16);
    expect(s.a11yToastMs).toBe(0);
    expect(
      s.audioPillHoverHintLabel?.visible,
      'armory: hover hint restores cleanly when toast finishes after <=0.02 hide',
    ).toBe(true);
  });

  it('applies resolveFadeLabelAlpha & <= 0.02 hiding on sweepCalloutLabel and clears boss priority state at 0ms', () => {
    const { s } = mountScene();
    const roadBg = parseHexColor(0x25282f);
    const samples = [7.2, 60, 120, 192, 240, 620] as const;
    let prevAlpha = -1;

    for (const ms of samples) {
      const fade = ms < 240 ? ms / 240 : 1;
      s.sweepCalloutTimerMs = ms;
      s.sweepCalloutLabel.setVisible(true).setAlpha(1);
      s.updateVisualEffects(0, 0, 1, 0);
      expect(s.sweepCalloutLabel.visible, `sweep ms=${ms}: visible`).toBe(true);
      expect(s.sweepCalloutLabel.alpha, `sweep ms=${ms}: lifted alpha`).toBeCloseTo(
        expectedFadeLabelAlpha(fade),
        6,
      );
      expect(s.sweepCalloutLabel.alpha).toBeGreaterThanOrEqual(prevAlpha);
      prevAlpha = s.sweepCalloutLabel.alpha;

      if (ms === 120) {
        for (const colorHex of ['#fde68a', '#7dd3fc', '#9ccce3', '#e0c98a'] as const) {
          const cr = contrastRatio(
            blendOver(parseHexColor(colorHex), s.sweepCalloutLabel.alpha, roadBg),
            roadBg,
          );
          expect(cr, `sweep fade=0.50 ${colorHex} over road >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }

    // fade <= 0.02 (ms <= 4.8) hides label immediately, and decaying to 0 still resets boss flags
    s.sweepCalloutTimerMs = 4.8;
    s.sweepCalloutIsBossPriority = true;
    s.sweepCalloutBossKind = 'interrupt';
    s.sweepCalloutLabel.setVisible(true).setAlpha(1);
    s.updateVisualEffects(0, 0, 1, 0);
    expect(s.sweepCalloutLabel.visible, 'sweep fade=0.02 hides label').toBe(false);

    s.updateVisualEffects(16, 16, 1, 16);
    expect(s.sweepCalloutTimerMs).toBe(0);
    expect(s.sweepCalloutLabel.visible).toBe(false);
    expect(s.sweepCalloutIsBossPriority).toBe(false);
    expect(s.sweepCalloutBossKind).toBeNull();
  });
});

describe('[R146-5 · P2] visualTimeMs Armory-Open Self-Healing & resolveSafeVisualTimeMs() Negative Unification', () => {
  it('self-heals corrupt visualTimeMs to 0 while armoryOpen===true without advancing valid frozen timestamps, then resumes advancing on close', () => {
    const { scene, s } = mountScene();
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);

    // 1. Valid timestamps in [0, 1e12] stay strictly frozen while Armory is open
    let clock = 1000;
    for (const validVt of [0, 1234.5, 1e12] as const) {
      s.visualTimeMs = validVt;
      s.lastUpdateClockMs = clock - 16;
      scene.update(clock, 16);
      clock += 16;
      expect(s.visualTimeMs, `armory freezes valid visualTimeMs=${validVt}`).toBe(validVt);
    }

    // 2. Corrupt timestamps (NaN, ±Infinity, negative, > 1e12) self-heal to 0 in a single frame and stay 0
    for (const badVt of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -50,
      -0.001,
      1e15,
    ] as const) {
      s.visualTimeMs = badVt;
      s.lastUpdateClockMs = clock - 16;
      scene.update(clock, 16);
      clock += 16;
      expect(s.visualTimeMs, `armory heals ${String(badVt)} -> 0`).toBe(0);

      // Stays frozen at 0 on the next Armory frame
      scene.update(clock, 16);
      clock += 16;
      expect(s.visualTimeMs, `armory stays frozen at 0 after ${String(badVt)}`).toBe(0);
    }

    // 3. Closing Armory resumes advancing cleanly from 0
    s.closeArmoryResumeRun();
    expect(s.armoryOpen).toBe(false);
    s.lastUpdateClockMs = clock - 16;
    scene.update(clock, 16);
    expect(s.visualTimeMs).toBe(16);
  });

  it('keeps resolveSafeVisualTimeMs() finite-bounded (|t| <= 1e12, preserving locked ashlings-expansion 90.1 negative-clock test) and preserves renderHud() low-HP pass-through lock', () => {
    const { s } = mountScene();

    // Non-finite and |t| > 1e12 sanitize to 0
    for (const bad of [
      -1e15,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e15,
    ] as const) {
      s.visualTimeMs = bad;
      expect(s.resolveSafeVisualTimeMs(), `resolveSafeVisualTimeMs(${String(bad)}) === 0`).toBe(0);
    }

    // Valid [-1e12, 1e12] pass through bit-exact (compatible with pre-existing direct drawAsher negative-clock test)
    for (const valid of [-1e12, -50, 0, 42.5, 12345.5, 1e12] as const) {
      s.visualTimeMs = valid;
      expect(s.resolveSafeVisualTimeMs(), `resolveSafeVisualTimeMs(${valid})`).toBe(valid);
    }

    // Lock preservation (audit-r101): renderHud() still passes raw this.visualTimeMs into lowHpInput so visualTimeMs=NaN fails closed
    s.sim.phase = 'combat';
    s.sim.hp = 10;
    s.sim.maxHp = 100;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.visualTimeMs = Number.NaN;
    s.hudGfx.clear();
    s.renderHud();
    expect(s.lowHpWarningScratch.active).toBe(false);
    expect(s.hudGfx.nanCount).toBe(0);
  });
});
