import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_TOTAL_MS,
  type AshlingDebutBannerController,
  type AshlingDebutBannerViewState,
} from '../src/render/ashlingDebut.ts';
import type { BossPresentationController, BossPresentationState } from '../src/render/bossPresentation.ts';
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
    public width = 128;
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
    public nanCount = 0;
    public rects: RecordedRect[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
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

interface SpyGfxInst {
  nanCount: number;
  rects: RecordedRect[];
  clear(): SpyGfxInst;
}

interface TextProbe {
  text: string;
  alpha: number;
  visible: boolean;
  setVisible(v: boolean): TextProbe;
  setAlpha(a: number): TextProbe;
}

interface SceneProbe {
  events: { emit(ev: string): void };
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  bannerTimerMs: number;
  bannerSuppressedByDebut: boolean;
  bossBarBoundsApplied: boolean;
  hudGfx: SpyGfxInst;
  bannerLabel: TextProbe;
  bossPhaseSubLabel?: TextProbe;
  ashlingDebutBanner: AshlingDebutBannerController;
  bossPresentation: BossPresentationController;
  showBanner(message: string, durationMs: number, subtitle?: string): void;
  getBannerPlateBottomY(): number;
  drawAshlingDebutBanner(g: SpyGfxInst): void;
  drawBannerPlate(g: SpyGfxInst): void;
  syncDamageNumberTopBound(
    bossBarVisible: boolean,
    bossWarningPlateBottomY?: number,
    bossLawBadgeVisible?: boolean,
  ): void;
  updateVisualEffects(rawDtMs: number, effDtMs: number, alpha: number, strobeDtMs?: number): void;
  renderHud(): void;
}

const mountedScenes: SceneProbe[] = [];

function mountScene(turretId: TurretId = 'ashrain'): { scene: AshtideScene; s: SceneProbe } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneProbe;
  const spec = TURRET_BY_ID[turretId];
  s.sim = createSimState(20261221, turretDefToCreateSimOptions(spec));
  s.sim.phase = 'combat';
  s.sim.tide = 7;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.armoryOpen = false;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false };
  s.prefersReducedMotion = false;
  mountedScenes.push(s);
  return { scene, s };
}

function mockBossBarOnly(s: SceneProbe): void {
  const baseState = s.bossPresentation.getState();
  const bossBarState: BossPresentationState = {
    warning: {
      ...baseState.warning,
      warningActive: false,
      bannerAlpha: 0,
    },
    walkIn: { ...baseState.walkIn },
    bar: {
      ...baseState.bar,
      visible: true,
      alpha: 1,
    },
  };
  vi.spyOn(s.bossPresentation, 'getState').mockReturnValue(bossBarState);
  s.bossBarBoundsApplied = true;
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

describe('[R168-5 · P2] Debut Banner Restoration & Suppression <= 0.02 Cutoff Parity (bannerTimerMs > 7)', () => {
  it('Branch 1 (Boss HP bar only exit): does NOT leak bannerLabel or trigger syncDamageNumberTopBound for bannerTimerMs in {1, 5, 7} or invalid inputs, and DOES restore for {8, 200}', () => {
    const { s } = mountScene();
    mockBossBarOnly(s);

    // 1. Cutoff & fail-closed timers MUST stay hidden with zero spurious syncDamageNumberTopBound
    for (const ms of [1, 5, 7, Number.NaN, Number.POSITIVE_INFINITY] as const) {
      s.showBanner('第 7 潮 来袭', 1400);
      s.bannerTimerMs = ms;
      s.bannerLabel.setVisible(false).setAlpha(1);
      s.bossPhaseSubLabel?.setVisible(false);
      s.bannerSuppressedByDebut = true;

      const visSpy = vi.spyOn(s.bannerLabel, 'setVisible');
      const boundSpy = vi.spyOn(s, 'syncDamageNumberTopBound');

      s.hudGfx.clear();
      s.drawAshlingDebutBanner(s.hudGfx);

      expect(s.bannerLabel.visible, `bossBar ms=${String(ms)}: bannerLabel stays hidden`).toBe(false);
      expect(visSpy, `bossBar ms=${String(ms)}: never calls bannerLabel.setVisible(true)`).not.toHaveBeenCalledWith(true);
      expect(boundSpy, `bossBar ms=${String(ms)}: zero spurious syncDamageNumberTopBound`).not.toHaveBeenCalled();
      expect(s.bannerSuppressedByDebut, `bossBar ms=${String(ms)}: clears bannerSuppressedByDebut`).toBe(false);
      expect(s.getBannerPlateBottomY(), `bossBar ms=${String(ms)}: plate bottom === 0`).toBe(0);

      visSpy.mockRestore();
      boundSpy.mockRestore();
    }

    // 2. Stale bannerLabel.alpha <= 0.02 even at bannerTimerMs = 200 MUST NOT restore
    s.showBanner('第 7 潮 来袭', 1400);
    s.bannerTimerMs = 200;
    s.bannerLabel.setVisible(false).setAlpha(0.015);
    s.bannerSuppressedByDebut = true;
    const staleVisSpy = vi.spyOn(s.bannerLabel, 'setVisible');
    const staleBoundSpy = vi.spyOn(s, 'syncDamageNumberTopBound');
    s.hudGfx.clear();
    s.drawAshlingDebutBanner(s.hudGfx);
    expect(s.bannerLabel.visible).toBe(false);
    expect(staleVisSpy).not.toHaveBeenCalledWith(true);
    expect(staleBoundSpy).not.toHaveBeenCalled();
    expect(s.bannerSuppressedByDebut).toBe(false);
    staleVisSpy.mockRestore();
    staleBoundSpy.mockRestore();

    // 3. Above cutoff (bannerTimerMs = 8 and 200) MUST restore bannerLabel and syncDamageNumberTopBound
    for (const ms of [8, 200] as const) {
      s.showBanner('第 7 潮 来袭', 1400);
      s.bannerTimerMs = ms;
      s.bannerLabel.setVisible(false).setAlpha(expectedFadeLabelAlpha(ms / 350));
      s.bannerSuppressedByDebut = true;

      const visSpy = vi.spyOn(s.bannerLabel, 'setVisible');
      const boundSpy = vi.spyOn(s, 'syncDamageNumberTopBound');

      s.hudGfx.clear();
      s.drawAshlingDebutBanner(s.hudGfx);

      expect(s.bannerLabel.visible, `bossBar ms=${ms}: restores bannerLabel`).toBe(true);
      expect(visSpy, `bossBar ms=${ms}: setVisible(true) called once`).toHaveBeenCalledTimes(1);
      expect(visSpy).toHaveBeenCalledWith(true);
      expect(boundSpy, `bossBar ms=${ms}: syncDamageNumberTopBound called once`).toHaveBeenCalledTimes(1);
      expect(s.bannerSuppressedByDebut, `bossBar ms=${ms}: clears bannerSuppressedByDebut`).toBe(false);
      expect(s.getBannerPlateBottomY(), `bossBar ms=${ms}: plate bottom > 0`).toBeGreaterThan(0);

      visSpy.mockRestore();
      boundSpy.mockRestore();
    }
  });

  it('Branch 2 (!viewRenderable exit — inactive & alpha<=0.01): does NOT leak bannerLabel or trigger syncDamageNumberTopBound for bannerTimerMs in {1, 5, 7}, and DOES restore for {8, 200}', () => {
    const { s } = mountScene();
    expect(s.ashlingDebutBanner.onSpeciesEngaged(7, 'scorch-hexer', false)).toBe(true);
    s.ashlingDebutBanner.update(ASHLING_DEBUT_FADE_IN_MS);
    const activeBase: AshlingDebutBannerViewState = { ...s.ashlingDebutBanner.getViewState() };

    const nonRenderableViews: ReadonlyArray<readonly [string, AshlingDebutBannerViewState]> = [
      ['inactive', { ...activeBase, active: false, alpha: 0 }],
      ['alpha-cutoff', { ...activeBase, active: true, alpha: 0.01 }],
    ];

    let currentView: AshlingDebutBannerViewState = nonRenderableViews[0]![1];
    vi.spyOn(s.ashlingDebutBanner, 'getViewState').mockImplementation(() => currentView);

    for (const [label, view] of nonRenderableViews) {
      currentView = view;

      for (const ms of [1, 5, 7, Number.NaN, Number.POSITIVE_INFINITY] as const) {
        s.showBanner('第 7 潮 肃清！', 600);
        s.bannerTimerMs = ms;
        s.bannerLabel.setVisible(false).setAlpha(1);
        s.bossPhaseSubLabel?.setVisible(false);
        s.bannerSuppressedByDebut = true;

        const visSpy = vi.spyOn(s.bannerLabel, 'setVisible');
        const boundSpy = vi.spyOn(s, 'syncDamageNumberTopBound');

        s.hudGfx.clear();
        s.drawAshlingDebutBanner(s.hudGfx);

        expect(s.bannerLabel.visible, `${label} ms=${String(ms)}: bannerLabel stays hidden`).toBe(false);
        expect(visSpy, `${label} ms=${String(ms)}: never calls setVisible(true)`).not.toHaveBeenCalledWith(true);
        expect(boundSpy, `${label} ms=${String(ms)}: zero spurious syncDamageNumberTopBound`).not.toHaveBeenCalled();
        expect(s.bannerSuppressedByDebut, `${label} ms=${String(ms)}: clears flag`).toBe(false);
        expect(s.getBannerPlateBottomY(), `${label} ms=${String(ms)}: plate bottom === 0`).toBe(0);

        visSpy.mockRestore();
        boundSpy.mockRestore();
      }

      for (const ms of [8, 200] as const) {
        s.showBanner('第 7 潮 肃清！', 600);
        s.bannerTimerMs = ms;
        s.bannerLabel.setVisible(false).setAlpha(expectedFadeLabelAlpha(ms / 350));
        s.bannerSuppressedByDebut = true;

        const visSpy = vi.spyOn(s.bannerLabel, 'setVisible');
        const boundSpy = vi.spyOn(s, 'syncDamageNumberTopBound');

        s.hudGfx.clear();
        s.drawAshlingDebutBanner(s.hudGfx);

        expect(s.bannerLabel.visible, `${label} ms=${ms}: restores bannerLabel`).toBe(true);
        expect(visSpy, `${label} ms=${ms}: setVisible(true) called once`).toHaveBeenCalledTimes(1);
        expect(visSpy).toHaveBeenCalledWith(true);
        expect(boundSpy, `${label} ms=${ms}: syncDamageNumberTopBound called once`).toHaveBeenCalledTimes(1);
        expect(s.bannerSuppressedByDebut, `${label} ms=${ms}: clears flag`).toBe(false);
        expect(s.getBannerPlateBottomY(), `${label} ms=${ms}: plate bottom > 0`).toBeGreaterThan(0);

        visSpy.mockRestore();
        boundSpy.mockRestore();
      }
    }
  });

  it('Branch 3 (active renderable Debut suppression): hides visible bannerLabel without arming bannerSuppressedByDebut when bannerTimerMs <= 7, and arms suppression when > 7', () => {
    const { s } = mountScene();
    expect(s.ashlingDebutBanner.onSpeciesEngaged(7, 'scorch-hexer', false)).toBe(true);
    s.ashlingDebutBanner.update(ASHLING_DEBUT_FADE_IN_MS);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(true);
    expect(s.ashlingDebutBanner.getViewState().alpha).toBeGreaterThan(0.5);

    for (const ms of [1, 5, 7] as const) {
      s.showBanner('第 7 潮 来袭', 1400, '子标题');
      s.bannerTimerMs = ms;
      s.bannerLabel.setVisible(true).setAlpha(1);
      s.bossPhaseSubLabel?.setVisible(true).setAlpha(1);
      s.bannerSuppressedByDebut = false;

      s.hudGfx.clear();
      s.drawAshlingDebutBanner(s.hudGfx);

      expect(s.bannerLabel.visible, `active debut ms=${ms}: hides stale bannerLabel`).toBe(false);
      expect(s.bossPhaseSubLabel?.visible, `active debut ms=${ms}: hides subLabel`).toBe(false);
      expect(s.bannerSuppressedByDebut, `active debut ms=${ms}: does NOT arm bannerSuppressedByDebut`).toBe(false);
    }

    for (const ms of [8, 200] as const) {
      s.showBanner('第 7 潮 来袭', 1400, '子标题');
      s.bannerTimerMs = ms;
      s.bannerLabel.setVisible(true).setAlpha(expectedFadeLabelAlpha(ms / 350));
      s.bossPhaseSubLabel?.setVisible(true);
      s.bannerSuppressedByDebut = false;

      s.hudGfx.clear();
      s.drawAshlingDebutBanner(s.hudGfx);

      expect(s.bannerLabel.visible, `active debut ms=${ms}: suppresses bannerLabel`).toBe(false);
      expect(s.bossPhaseSubLabel?.visible, `active debut ms=${ms}: suppresses subLabel`).toBe(false);
      expect(s.bannerSuppressedByDebut, `active debut ms=${ms}: arms bannerSuppressedByDebut`).toBe(true);
    }
  });

  it('Full renderHud() in 0 < bannerTimerMs <= 7 has zero setVisible(true -> false) thrashing and zero spurious syncDamageNumberTopBound on both Boss-bar-only and !viewRenderable paths', () => {
    for (const mode of ['non-renderable', 'boss-bar-only'] as const) {
      const { s } = mountScene();
      if (mode === 'boss-bar-only') {
        mockBossBarOnly(s);
      } else {
        s.ashlingDebutBanner.reset();
      }

      // Cutoff band (1, 5, 7): strictly ZERO setVisible(true) calls and ZERO syncDamageNumberTopBound calls
      for (const ms of [1, 5, 7] as const) {
        s.showBanner('铁脊执潮者 · 形态二', 2000, '热浪脉冲');
        s.bannerTimerMs = ms;
        s.bannerLabel.setVisible(false).setAlpha(1);
        s.bossPhaseSubLabel?.setVisible(false).setAlpha(1);
        s.bannerSuppressedByDebut = true;

        const visHistory: boolean[] = [];
        const origSetVis = s.bannerLabel.setVisible.bind(s.bannerLabel);
        const visSpy = vi.spyOn(s.bannerLabel, 'setVisible').mockImplementation((v: boolean) => {
          visHistory.push(v);
          return origSetVis(v);
        });
        const boundSpy = vi.spyOn(s, 'syncDamageNumberTopBound');

        s.hudGfx.clear();
        s.renderHud();

        const bannerBoundCalls = boundSpy.mock.calls.filter((args) => args.length === 1);
        expect(visHistory, `${mode} renderHud ms=${ms}: zero setVisible(true) thrashing`).not.toContain(true);
        expect(bannerBoundCalls, `${mode} renderHud ms=${ms}: zero spurious banner syncDamageNumberTopBound`).toHaveLength(0);
        expect(s.bannerLabel.visible, `${mode} renderHud ms=${ms}: bannerLabel hidden`).toBe(false);
        expect(s.bossPhaseSubLabel?.visible, `${mode} renderHud ms=${ms}: subLabel hidden`).toBe(false);
        expect(s.bannerSuppressedByDebut, `${mode} renderHud ms=${ms}: flag cleared`).toBe(false);
        expect(
          s.hudGfx.rects.filter((r) => r.color === 0x0c0e13),
          `${mode} renderHud ms=${ms}: 0 routine plate rects`,
        ).toHaveLength(0);
        expect(s.hudGfx.nanCount).toBe(0);

        visSpy.mockRestore();
        boundSpy.mockRestore();
      }

      // Above cutoff (8, 200): restores bannerLabel once without thrashing back to false, and renders plate
      for (const ms of [8, 200] as const) {
        s.showBanner('铁脊执潮者 · 形态二', 2000, '热浪脉冲');
        s.bannerTimerMs = ms;
        s.bannerLabel.setVisible(false).setAlpha(1);
        s.bossPhaseSubLabel?.setVisible(false).setAlpha(1);
        s.bannerSuppressedByDebut = true;

        const visHistory: boolean[] = [];
        const origSetVis = s.bannerLabel.setVisible.bind(s.bannerLabel);
        const visSpy = vi.spyOn(s.bannerLabel, 'setVisible').mockImplementation((v: boolean) => {
          visHistory.push(v);
          return origSetVis(v);
        });
        const boundSpy = vi.spyOn(s, 'syncDamageNumberTopBound');

        s.hudGfx.clear();
        s.renderHud();

        const bannerBoundCalls = boundSpy.mock.calls.filter((args) => args.length === 1);
        expect(visHistory, `${mode} renderHud ms=${ms}: single setVisible(true)`).toEqual([true]);
        expect(bannerBoundCalls, `${mode} renderHud ms=${ms}: single banner syncDamageNumberTopBound`).toHaveLength(1);
        expect(s.bannerLabel.visible, `${mode} renderHud ms=${ms}: bannerLabel visible`).toBe(true);
        expect(s.bossPhaseSubLabel?.visible, `${mode} renderHud ms=${ms}: subLabel visible`).toBe(true);
        expect(s.bannerLabel.alpha, `${mode} renderHud ms=${ms}: lifted alpha`).toBeCloseTo(
          expectedFadeLabelAlpha(ms / 350),
          6,
        );
        const plate = s.hudGfx.rects.find((r) => r.color === 0x0c0e13 && r.h === 54);
        expect(plate, `${mode} renderHud ms=${ms}: 54px plate drawn`).toBeDefined();
        expect(plate!.alpha, `${mode} renderHud ms=${ms}: plate raw 0.86*plateAlpha`).toBeCloseTo(
          0.86 * (ms / 350),
          6,
        );
        expect(s.bannerSuppressedByDebut).toBe(false);
        expect(s.hudGfx.nanCount).toBe(0);

        visSpy.mockRestore();
        boundSpy.mockRestore();
      }
    }
  });

  it('updateVisualEffects() parity: debut completion & post-debut cleanup respect bannerTimerMs > 7 without flashing bannerLabel into (0, 7]', () => {
    const { s } = mountScene();

    // A) Debut finishes on the exact frame bannerTimerMs decays into {1, 5, 7}
    for (const targetMs of [1, 5, 7] as const) {
      s.ashlingDebutBanner.reset();
      expect(s.ashlingDebutBanner.onSpeciesEngaged(7, 'scorch-hexer', false)).toBe(true);
      s.ashlingDebutBanner.update(ASHLING_DEBUT_TOTAL_MS - 10);
      expect(s.ashlingDebutBanner.getViewState().active).toBe(true);

      s.showBanner('第 7 潮 来袭', 1400);
      s.bannerTimerMs = targetMs + 16;
      s.bannerLabel.setVisible(false).setAlpha(1);
      s.bannerSuppressedByDebut = true;

      const visSpy = vi.spyOn(s.bannerLabel, 'setVisible');
      s.updateVisualEffects(16, 16, 1, 16);

      expect(s.ashlingDebutBanner.getViewState().active, `debutEnd->${targetMs}: debut finished`).toBe(false);
      expect(s.bannerTimerMs, `debutEnd->${targetMs}: bannerTimerMs decayed`).toBeCloseTo(targetMs, 6);
      expect(s.bannerLabel.visible, `debutEnd->${targetMs}: bannerLabel stays hidden`).toBe(false);
      expect(visSpy, `debutEnd->${targetMs}: zero setVisible(true)`).not.toHaveBeenCalledWith(true);
      expect(s.bannerSuppressedByDebut, `debutEnd->${targetMs}: clears flag`).toBe(false);

      // Follow-up renderHud() must also have zero setVisible(true) thrashing
      visSpy.mockClear();
      s.hudGfx.clear();
      s.renderHud();
      expect(visSpy, `debutEnd->${targetMs} renderHud: zero setVisible(true)`).not.toHaveBeenCalledWith(true);
      expect(s.bannerLabel.visible).toBe(false);
      visSpy.mockRestore();
    }

    // B) !debutWasActive with bannerSuppressedByDebut=true at bannerTimerMs in {1, 5, 7}
    s.ashlingDebutBanner.reset();
    for (const ms of [1, 5, 7] as const) {
      s.showBanner('第 7 潮 来袭', 1400);
      s.bannerTimerMs = ms;
      s.bannerLabel.setVisible(false).setAlpha(1);
      s.bannerSuppressedByDebut = true;

      const visSpy = vi.spyOn(s.bannerLabel, 'setVisible');
      const boundSpy = vi.spyOn(s, 'syncDamageNumberTopBound');

      s.updateVisualEffects(0, 0, 1, 0);

      const bannerBoundCalls = boundSpy.mock.calls.filter((args) => args.length === 1);
      expect(s.bannerLabel.visible, `inactiveDebut ms=${ms}: stays hidden`).toBe(false);
      expect(visSpy, `inactiveDebut ms=${ms}: zero setVisible(true)`).not.toHaveBeenCalledWith(true);
      expect(bannerBoundCalls, `inactiveDebut ms=${ms}: zero spurious banner syncDamageNumberTopBound`).toHaveLength(0);
      expect(s.bannerSuppressedByDebut, `inactiveDebut ms=${ms}: clears flag`).toBe(false);

      visSpy.mockRestore();
      boundSpy.mockRestore();
    }

    // C) Debut finishes while remaining bannerTimerMs stays in {8, 200} -> restores bannerLabel cleanly
    for (const targetMs of [8, 200] as const) {
      s.ashlingDebutBanner.reset();
      expect(s.ashlingDebutBanner.onSpeciesEngaged(7, 'scorch-hexer', false)).toBe(true);
      s.ashlingDebutBanner.update(ASHLING_DEBUT_TOTAL_MS - 10);

      s.showBanner('第 7 潮 来袭', 1400);
      s.bannerTimerMs = targetMs + 16;
      s.bannerLabel.setVisible(false).setAlpha(1);
      s.bannerSuppressedByDebut = true;

      s.updateVisualEffects(16, 16, 1, 16);

      expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
      expect(s.bannerTimerMs).toBeCloseTo(targetMs, 6);
      expect(s.bannerLabel.visible, `debutEnd->${targetMs}: restores bannerLabel`).toBe(true);
      expect(s.bannerSuppressedByDebut).toBe(false);
      expect(s.getBannerPlateBottomY(), `debutEnd->${targetMs}: plate bottom > 0`).toBeGreaterThan(0);
    }
  });
});
