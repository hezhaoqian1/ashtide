import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FIXED_DT_MS,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  computeEffectiveHardness,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import { HitFlashController } from '../src/render/hitFlash.ts';
import {
  ASHLING_DEBUT_PLATE_BASE_Y,
  type AshlingDebutBannerViewState,
} from '../src/render/ashlingDebut.ts';
import {
  CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y,
  type ClimaxVictoryOutroSnapshot,
} from '../src/render/victoryOutro.ts';
import type { ThrottleRedlineState } from '../src/render/throttleRedline.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

const { MockSceneBase } = vi.hoisted(() => {
  class MockEventEmitter {
    private readonly listeners = new Map<string, Array<{ fn: ListenerFn; once: boolean }>>();

    public on(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: false });
      this.listeners.set(event, list);
      return this;
    }

    public once(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: true });
      this.listeners.set(event, list);
      return this;
    }

    public off(event: string, fn?: ListenerFn): this {
      if (fn === undefined) {
        this.listeners.delete(event);
        return this;
      }
      const list = this.listeners.get(event);
      if (list !== undefined) {
        const next = list.filter((entry) => entry.fn !== fn);
        if (next.length === 0) {
          this.listeners.delete(event);
        } else {
          this.listeners.set(event, next);
        }
      }
      return this;
    }

    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) {
        return;
      }
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) {
        this.listeners.delete(event);
      } else {
        this.listeners.set(event, remaining);
      }
      for (let i = 0; i < snapshot.length; i += 1) {
        snapshot[i]!.fn(...args);
      }
    }
  }

  class MockTextureManager {
    public readonly keys = new Map<string, { width: number; height: number }>();

    public exists(key: string): boolean {
      return this.keys.has(key);
    }

    public remove(key: string): void {
      this.keys.delete(key);
    }
  }

  class MockGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public readonly fillStyles: Array<{ color: number; alpha: number }> = [];
    public readonly fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
    public readonly fillTriangles: Array<{
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: number;
      alpha: number;
    }> = [];
    private currentColor = 0;
    private currentAlpha = 1;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }

    public setScrollFactor(x: number, y?: number): this {
      this.scrollFactorX = x;
      this.scrollFactorY = y ?? x;
      return this;
    }

    public clear(): this {
      this.fillStyles.length = 0;
      this.fillRects.length = 0;
      this.fillTriangles.length = 0;
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.currentColor = color;
      this.currentAlpha = alpha;
      this.fillStyles.push({ color, alpha });
      return this;
    }

    public lineStyle(_width: number, _color: number, _alpha = 1): this {
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.fillRects.push({ x, y, w, h, color: this.currentColor, alpha: this.currentAlpha });
      return this;
    }

    public strokeRect(_x: number, _y: number, _w: number, _h: number): this {
      return this;
    }

    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.fillTriangles.push({
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.currentColor,
        alpha: this.currentAlpha,
      });
      return this;
    }

    public fillCircle(_x: number, _y: number, _r: number): this {
      return this;
    }

    public strokeCircle(_x: number, _y: number, _r: number): this {
      return this;
    }

    public arc(_x: number, _y: number, _r: number, _s: number, _e: number): this {
      return this;
    }

    public fillRoundedRect(_x: number, _y: number, _w: number, _h: number): this {
      return this;
    }

    public strokeRoundedRect(_x: number, _y: number, _w: number, _h: number): this {
      return this;
    }

    public beginPath(): this {
      return this;
    }

    public moveTo(_x: number, _y: number): this {
      return this;
    }

    public lineTo(_x: number, _y: number): this {
      return this;
    }

    public closePath(): this {
      return this;
    }

    public fillPath(): this {
      return this;
    }

    public strokePath(): this {
      return this;
    }

    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }

    public setScale(_x: number, _y?: number): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockImage {
    public readonly x: number;
    public readonly y: number;
    public readonly textureKey: string;
    public destroyed = false;

    public constructor(x: number, y: number, textureKey: string) {
      this.x = x;
      this.y = y;
      this.textureKey = textureKey;
    }

    public setOrigin(_x: number, _y?: number): this {
      return this;
    }

    public setDepth(_d: number): this {
      return this;
    }

    public setDisplaySize(_w: number, _h: number): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public destroyed = false;
    public style: {
      color: string;
      fontSize: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      setStyle: (next: Record<string, unknown>) => MockText;
    };
    public frame: { source: { resolution: number } };
    public readonly context = {
      measureText: (s: string): { width: number } => ({ width: s.length * 10 }),
    };

    public constructor(
      x: number,
      y: number,
      text: string,
      style: {
        color?: string;
        fontSize?: string;
        stroke?: string;
        strokeThickness?: number;
        resolution?: number;
      } = {},
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      const initialRes = style.resolution ?? 1;
      this.frame = { source: { resolution: initialRes } };
      this.style = {
        color: style.color ?? '#ffffff',
        fontSize: style.fontSize ?? '16px',
        stroke: style.stroke ?? '#000000',
        strokeThickness: style.strokeThickness ?? 0,
        resolution: initialRes,
        setStyle: (next) => this.setStyle(next),
      };
    }

    public setResolution(res: number): this {
      this.style.resolution = res;
      return this;
    }

    public getTextMetrics(): { ascent: number; descent: number; fontSize: number } {
      return { ascent: 16, descent: 4, fontSize: 20 };
    }

    public setOrigin(_x: number, _y?: number): this {
      return this;
    }

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }

    public setScrollFactor(_x: number, _y?: number): this {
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

    public setScale(_s: number): this {
      return this;
    }

    public setRotation(_r: number): this {
      return this;
    }

    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }

    public setText(next: string): this {
      this.text = next;
      return this;
    }

    public setColor(color: string): this {
      this.style.color = color;
      return this;
    }

    public setFontSize(size: number | string): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }

    public setStroke(color: string, thickness: number): this {
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }

    public setStyle(style: Record<string, unknown>): this {
      if (typeof style.color === 'string') this.style.color = style.color;
      if (typeof style.fontSize === 'string') this.style.fontSize = style.fontSize;
      if (typeof style.stroke === 'string') this.style.stroke = style.stroke;
      if (typeof style.strokeThickness === 'number') this.style.strokeThickness = style.strokeThickness;
      return this;
    }

    public setLineSpacing(_v: number): this {
      return this;
    }

    public setWordWrapWidth(_w: number): this {
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockDomTarget {
    private readonly handlers = new Map<string, Set<ListenerFn>>();

    public addEventListener(type: string, fn: ListenerFn): void {
      let set = this.handlers.get(type);
      if (set === undefined) {
        set = new Set<ListenerFn>();
        this.handlers.set(type, set);
      }
      set.add(fn);
    }

    public removeEventListener(type: string, fn: ListenerFn): void {
      const set = this.handlers.get(type);
      if (set !== undefined) {
        set.delete(fn);
      }
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly scale = Object.assign(new MockEventEmitter(), {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
    });
    public readonly textures = new MockTextureManager();
    public readonly createdGraphics: MockGraphics[] = [];
    public readonly canvasTarget = new MockDomTarget();
    public readonly cameras = {
      main: {
        setBackgroundColor: (_c: string): void => {},
        setViewport: (_x: number, _y: number, _w: number, _h: number): void => {},
        setOrigin: (_x: number, _y?: number): void => {},
        setZoom: (_x: number, _y?: number): void => {},
        setScroll: (_x: number, _y: number): void => {},
      },
    };
    public readonly add = {
      graphics: (): MockGraphics => {
        const g = new MockGraphics(this.textures);
        this.createdGraphics.push(g);
        return g;
      },
      image: (x: number, y: number, key: string): MockImage => new MockImage(x, y, key),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
        new MockText(x, y, text, style),
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      mouse: { disableContextMenu: (): void => {} },
      keyboard: {
        addKey: (_code: number): MockKey => new MockKey(),
        resetKeys: (): void => {},
      },
    });
    public readonly game = { canvas: this.canvasTarget };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          Q: 81,
          E: 69,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          H: 72,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
        },
      },
    },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface MockMediaQuery {
  matches: boolean;
  addEventListener: (type: string, fn: (ev: { matches: boolean }) => void) => void;
  removeEventListener: (type: string, fn: (ev: { matches: boolean }) => void) => void;
  trigger: (nextMatches: boolean) => void;
}

function createMockMatchMedia(initialReducedMotion: boolean): {
  query: MockMediaQuery;
  matchMedia: (q: string) => MockMediaQuery;
} {
  const listeners = new Set<(ev: { matches: boolean }) => void>();
  const query: MockMediaQuery = {
    matches: initialReducedMotion,
    addEventListener: (_type, fn) => {
      listeners.add(fn);
    },
    removeEventListener: (_type, fn) => {
      listeners.delete(fn);
    },
    trigger: (nextMatches: boolean) => {
      query.matches = nextMatches;
      for (const fn of listeners) {
        fn({ matches: nextMatches });
      }
    },
  };
  return {
    query,
    matchMedia: (q: string) => {
      if (q.includes('prefers-reduced-motion')) {
        return query;
      }
      return {
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
        trigger: () => {},
      };
    },
  };
}

interface SceneInternals {
  sim: SimState;
  accumulatorMs: number;
  currentRenderAlpha: number;
  visualTimeMs: number;
  bannerTimerMs: number;
  prefersReducedMotion: boolean;
  climaxVictoryTriggeredThisRun: boolean;
  stressTargetCount: number;
  pendingDebutFallbackKind: string;
  accessibility: {
    flashEnabled: boolean;
    flashIntensity: number;
    shakeEnabled: boolean;
    shakeIntensity: number;
    reducedMotion?: boolean;
  };
  ashlingDebutBanner: {
    getViewState: () => AshlingDebutBannerViewState;
    reset: () => void;
  };
  climaxVictoryOutro: {
    getSnapshot: () => ClimaxVictoryOutroSnapshot;
  };
  climaxCrestInputScratch: {
    reducedMotion?: boolean;
  };
  hudGfx: {
    fillStyles: Array<{ color: number; alpha: number }>;
    fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>;
    clear: () => void;
  };
  worldGfx: {
    fillStyles: Array<{ color: number; alpha: number }>;
    fillTriangles: Array<{ x0: number; y0: number; color: number; alpha: number }>;
    fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>;
    clear: () => void;
  };
  overlayGfx: {
    fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }>;
    clear: () => void;
  };
  events: { emit: (ev: string) => void };
  checkAshlingDebutEmergence: () => void;
  drawAshlingDebutBanner: (g: unknown) => void;
  sampleThrottleRedlineState: () => ThrottleRedlineState;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (rawDtMs: number, effDtMs: number) => void;
  renderWorld: (alpha: number) => void;
  renderOverlays: () => void;
  lastSettlementOverlayKey?: string;
}

function makeTestAsher(overrides: Partial<Asher> & { id: number; kind: string }): Asher {
  return {
    name: overrides.kind,
    archetype: overrides.isBoss ? 'armored' : 'crawler',
    formIndex: 0,
    x: TURRET_X,
    y: 200,
    vx: 0,
    vy: 30,
    radius: 14,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 30,
    contactDamage: 8,
    reward: 5,
    isBoss: false,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeScene(initialReducedMotion: boolean): {
  scene: AshtideScene;
  s: SceneInternals;
  mediaQuery: MockMediaQuery;
} {
  const { query, matchMedia } = createMockMatchMedia(initialReducedMotion);
  const winObj = ((globalThis.window as unknown as Record<string, unknown> | undefined) ??
    {}) as Record<string, unknown>;
  winObj.matchMedia = matchMedia;
  winObj.addEventListener = winObj.addEventListener ?? (() => {});
  winObj.removeEventListener = winObj.removeEventListener ?? (() => {});
  winObj.location = winObj.location ?? { search: '', href: 'http://localhost:16782/' };
  winObj.devicePixelRatio = 1;
  (globalThis as unknown as { window: Record<string, unknown> }).window = winObj;

  const scene = new AshtideScene();
  scene.create();
  return { scene, s: scene as unknown as SceneInternals, mediaQuery: query };
}

describe('Core #178: R90-D2, R93-3, R96-3, R96-4, R56-4/7 & R50-C3-2', () => {
  const scenesToShutdown: SceneInternals[] = [];

  beforeEach(() => {
    scenesToShutdown.length = 0;
  });

  afterEach(() => {
    for (const s of scenesToShutdown) {
      s.events.emit('shutdown');
    }
    scenesToShutdown.length = 0;
  });

  it('[R90-D2 · P1] propagates prefers-reduced-motion to ashlingDebutBanner & climaxVictoryOutro/crest on boot, updates, draw, and live matchMedia toggle', () => {
    // Part A: Boot with OS prefers-reduced-motion: reduce
    const { s, mediaQuery } = makeScene(true);
    scenesToShutdown.push(s);

    s.sim.phase = 'combat';
    s.sim.tide = 6;
    s.bannerTimerMs = 0;
    s.sim.ashers.push(
      makeTestAsher({
        id: 7001,
        kind: 'slag-aegis',
        x: 270,
        y: 160,
        radius: 18,
        shield: 40,
        maxShield: 40,
        armor: 1,
        hardness: 0.5,
        reward: 12,
      }),
    );
    s.checkAshlingDebutEmergence();
    const debutBootView = s.ashlingDebutBanner.getViewState();
    expect(debutBootView.active).toBe(true);
    expect(debutBootView.slideOffsetY).toBe(0);
    expect(debutBootView.plateY).toBe(ASHLING_DEBUT_PLATE_BASE_Y);

    // Draw plate must also pass reducedMotion=true so steadyAccentHex is rendered even with flash ON
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
    s.hudGfx.clear();
    s.drawAshlingDebutBanner(s.hudGfx);
    const barFill = s.hudGfx.fillRects.find((r) => r.w === 5 && r.h === debutBootView.plateHeight);
    expect(barFill).toBeDefined();
    expect(barFill!.color).toBe(debutBootView.steadyAccentHex);

    // Part B: Climax victory outro under reducedMotion=true
    s.sim.phase = 'victory';
    s.sim.tide = 20;
    s.climaxVictoryTriggeredThisRun = true;
    s.stressTargetCount = 0;
    s.consumeSimEvents([{ type: 'run_end', tick: 600, outcome: 'victory', finalTide: 20, kills: 100, score: 10000 }]);
    expect(s.climaxVictoryOutro.getSnapshot().active).toBe(true);
    expect(s.climaxVictoryOutro.getSnapshot().reducedMotion).toBe(true);

    // Advance into Act 2 (tide_recede @ 2100ms): curtainBottomY must remain pinned at bottom (820)
    for (let step = 0; step < 30; step += 1) {
      s.updateVisualEffects(70, 70);
    }
    const act2Snap = s.climaxVictoryOutro.getSnapshot();
    expect(act2Snap.act).toBe('tide_recede');
    expect(act2Snap.reducedMotion).toBe(true);
    expect(act2Snap.curtainBottomY).toBe(CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y);

    // Advance to Act 3 settlement & render crest -> climaxCrestInputScratch.reducedMotion === true
    for (let step = 0; step < 25; step += 1) {
      s.updateVisualEffects(70, 70);
    }
    s.renderOverlays();
    expect(s.climaxCrestInputScratch.reducedMotion).toBe(true);

    // Part C: Live matchMedia toggle (false -> true) mid-debut & mid-climax immediately freezes motion
    const { s: sLive, mediaQuery: liveMq } = makeScene(false);
    scenesToShutdown.push(sLive);
    sLive.sim.phase = 'combat';
    sLive.sim.tide = 6;
    sLive.bannerTimerMs = 0;
    sLive.pendingDebutFallbackKind = 'slag-aegis';
    sLive.checkAshlingDebutEmergence();
    expect(sLive.ashlingDebutBanner.getViewState().slideOffsetY).toBeLessThan(0);
    liveMq.trigger(true);
    expect(sLive.ashlingDebutBanner.getViewState().slideOffsetY).toBe(0);
    expect(sLive.ashlingDebutBanner.getViewState().plateY).toBe(ASHLING_DEBUT_PLATE_BASE_Y);

    // Live toggle on active climax outro (false -> true) updates snapshot immediately
    liveMq.trigger(false);
    sLive.sim.phase = 'victory';
    sLive.sim.tide = 20;
    sLive.climaxVictoryTriggeredThisRun = true;
    sLive.consumeSimEvents([{ type: 'run_end', tick: 900, outcome: 'victory', finalTide: 20, kills: 100, score: 10000 }]);
    expect(sLive.climaxVictoryOutro.getSnapshot().reducedMotion).toBe(false);
    liveMq.trigger(true);
    expect(sLive.climaxVictoryOutro.getSnapshot().reducedMotion).toBe(true);
    // Unused reference check
    expect(mediaQuery.matches).toBe(true);
  });

  it('[R93-3 · P1] sampleThrottleRedlineState forwards reducedMotion and invalidates cache on same visualTimeMs', () => {
    const { s, mediaQuery } = makeScene(false);
    scenesToShutdown.push(s);

    s.sim.phase = 'combat';
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.throttleTier = 3;
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
    // Peak of 1.75Hz redline pulse & 1.4Hz overdrive shimmer
    s.visualTimeMs = 143;

    const pulsing = s.sampleThrottleRedlineState();
    expect(pulsing.inRedlineZone).toBe(true);
    expect(pulsing.redlineGlowAlpha).toBeGreaterThan(0.19);
    expect(pulsing.overdriveShimmerAlpha).toBeGreaterThan(0);

    // Toggle OS prefers-reduced-motion ON at the EXACT SAME visualTimeMs (cache key must miss!)
    mediaQuery.trigger(true);
    const frozen = s.sampleThrottleRedlineState();
    // REDLINE_GLOW_BASE_ALPHA = 0.18, OVERDRIVE_SHIMMER_BASE_ALPHA = 0.1 (steady, zero oscillation!)
    expect(frozen.redlineGlowAlpha).toBeCloseTo(0.18, 4);
    expect(frozen.overdriveShimmerAlpha).toBeCloseTo(0.1, 4);
    expect(frozen.dangerUrgentPulseAlpha).toBe(0);
    // Advance visualTimeMs to trough (~429ms): must remain strictly constant under reducedMotion
    s.visualTimeMs = 429;
    const frozenLater = s.sampleThrottleRedlineState();
    expect(frozenLater.redlineGlowAlpha).toBeCloseTo(0.18, 4);
    expect(frozenLater.overdriveShimmerAlpha).toBeCloseTo(0.1, 4);
  });

  it('[R96-4 · P1] freezes #12 kiln-ram enraged speed-wake & generic enraged vents under OS prefers-reduced-motion with flash ON', () => {
    const { s } = makeScene(true);
    scenesToShutdown.push(s);

    s.sim.phase = 'combat';
    s.accessibility = { ...s.accessibility, flashEnabled: true, flashIntensity: 1 };
    s.sim.ashers.length = 0;
    s.sim.ashers.push(
      makeTestAsher({
        id: 8001,
        kind: 'kiln-ram',
        x: 200,
        y: 360,
        vy: 50,
        radius: 17,
        hp: 40,
        maxHp: 100,
        armor: 0.4,
        hardness: 0.4,
        speed: 50,
        contactDamage: 10,
        reward: 15,
        enraged: true,
      }),
      makeTestAsher({
        id: 8002,
        kind: 'ash-dragger',
        x: 340,
        y: 360,
        vy: 40,
        radius: 14,
        hp: 30,
        maxHp: 80,
        speed: 40,
        reward: 10,
        enraged: true,
      }),
    );

    const sampleAt = (tMs: number) => {
      s.visualTimeMs = tMs;
      s.worldGfx.clear();
      s.renderWorld(1);
      // Capture yellow enraged wake triangles (0xfde047) & generic crimson vent alphas
      const wakeAlphas = s.worldGfx.fillTriangles
        .filter((tr) => tr.color === 0xfde047)
        .map((tr) => tr.alpha);
      const ventAlphas = s.worldGfx.fillStyles
        .filter((st) => st.color === 0xf97316 || st.color === 0xfb923c || st.color === 0xef4444)
        .map((st) => st.alpha);
      return { wakeAlphas, ventAlphas };
    };

    // 1.75Hz peak (~143ms) vs trough (~429ms)
    const peak = sampleAt(143);
    const trough = sampleAt(429);
    expect(peak.wakeAlphas.length).toBeGreaterThan(0);
    expect(peak.wakeAlphas).toEqual(trough.wakeAlphas);
    expect(peak.ventAlphas.length).toBeGreaterThan(0);
    expect(peak.ventAlphas).toEqual(trough.ventAlphas);
  });

  it('[@tide-qa R56-4 · P1] exposes live turret.ventBarrierHp scalar on window.__ashtideTelemetry()', () => {
    const { s } = makeScene(false);
    scenesToShutdown.push(s);

    const readTel = globalThis.window.__ashtideTelemetry;
    expect(readTel).toBeTypeOf('function');

    s.sim.cardMods.ventBarrierHp = 24;
    expect(readTel!().turret.ventBarrierHp).toBe(24);

    s.sim.cardMods.ventBarrierHp = 0;
    expect(readTel!().turret.ventBarrierHp).toBe(0);
  });

  it('[@tide-qa R56-7 · P2] steps exact 3 fixed ticks on a 50ms frame (FIXED_DT_MS - 1e-9) with non-negative accumulatorMs', () => {
    const { scene, s } = makeScene(false);
    scenesToShutdown.push(s);

    s.sim.phase = 'combat';
    s.accumulatorMs = 0;
    const tickBefore = s.sim.tick;

    // 50ms === 3 * (1000 / 60), where IEEE-754 leaves 50 - 2 * FIXED_DT_MS = 16.666666666666664 < FIXED_DT_MS
    scene.update(1000, 50);

    expect(s.sim.tick - tickBefore).toBe(3);
    expect(s.accumulatorMs).toBeGreaterThanOrEqual(0);
    expect(s.accumulatorMs).toBeLessThan(1e-9);
    expect(s.currentRenderAlpha).toBeGreaterThanOrEqual(0);
    expect(FIXED_DT_MS).toBeCloseTo(1000 / 60, 10);
  });

  it('[@tide-boss R50-C3-2 · P2] HitFlashController.reset(true) unconditionally locks externalBurstLockedAtMs on same-tick own burst', () => {
    const ctrl = new HitFlashController();
    ctrl.update(100);
    ctrl.trigger('enemy-1', 0.2, false);

    const COOLDOWN_MS = 340;
    expect(ctrl.isBrightBurstActiveThisTick).toBe(true);
    expect(ctrl.isGlobalBurstLocked).toBe(false);
    expect(ctrl.globalBrightCooldownRemainingMs).toBe(COOLDOWN_MS);

    // Same-tick reset(true) preserving 340ms anti-strobe cooldown
    ctrl.reset(true);
    expect(ctrl.globalBrightCooldownRemainingMs).toBe(COOLDOWN_MS);
    expect(ctrl.isBrightBurstActiveThisTick).toBe(false);
    expect(ctrl.isGlobalBurstLocked).toBe(true);

    // Immediate trigger on reset tick must remain strobe-suppressed
    ctrl.trigger('enemy-2', 0.2, false);
    const suppressedState = ctrl.getFlashState('enemy-2', {
      flashEnabled: true,
      flashIntensity: 1,
      shakeEnabled: true,
      shakeIntensity: 1,
    });
    expect(suppressedState.suppressedStrobe).toBe(true);

    // After full 340ms cooldown expires, fresh bright burst resumes cleanly
    ctrl.update(COOLDOWN_MS);
    ctrl.trigger('enemy-3', 0.2, false);
    const freshState = ctrl.getFlashState('enemy-3', {
      flashEnabled: true,
      flashIntensity: 1,
      shakeEnabled: true,
      shakeIntensity: 1,
    });
    expect(freshState.suppressedStrobe).toBe(false);
    expect(ctrl.isBrightBurstActiveThisTick).toBe(true);
  });

  it('[@tide-qa R58-3 · P1] exposes live SSOT effectiveHardness and hasNegativeStatus on window.__ashtideTelemetry().ashers', () => {
    const { s } = makeScene(false);
    scenesToShutdown.push(s);

    const readTel = globalThis.window.__ashtideTelemetry;
    expect(readTel).toBeTypeOf('function');

    // 1. effectiveHardness SSOT across soft mob, shielded vs broken #7 slag-aegis, shredded armor, and Tidebringer boss
    const softMob = makeTestAsher({
      id: 9001,
      kind: 'ash-runner',
      armor: 0,
      shield: 0,
      maxShield: 0,
      hardness: 0.9, // stale field — non-boss SSOT must compute live from armor/shield
    });
    const shieldedAegis = makeTestAsher({
      id: 9002,
      kind: 'slag-aegis',
      armor: 0,
      shield: 40,
      maxShield: 40,
      hardness: 0.95,
      unshieldedHardness: 0.15,
    });
    const brokenAegis = makeTestAsher({
      id: 9003,
      kind: 'slag-aegis',
      armor: 0,
      shield: 0,
      maxShield: 40,
      hardness: 0.95,
      unshieldedHardness: 0.15,
    });
    const brokenArmoredAegis = makeTestAsher({
      id: 9006,
      kind: 'slag-aegis',
      armor: 12,
      shield: 0,
      maxShield: 40,
      hardness: 0.95,
      unshieldedHardness: 0.15,
    });
    const armoredMob = makeTestAsher({
      id: 9004,
      kind: 'ash-armored',
      armor: 25,
      shield: 0,
      maxShield: 0,
      hardness: 0.1,
    });
    const boss = makeTestAsher({
      id: 9005,
      kind: 'ironspine',
      isBoss: true,
      tidebringerId: 'tidebringer-ironspine',
      armor: 30,
      shield: 0,
      maxShield: 100,
      hardness: 0.08, // exposed barrage core hardness on Tidebringer
    });

    s.sim.ashers.length = 0;
    s.sim.ashers.push(softMob, shieldedAegis, brokenAegis, brokenArmoredAegis, armoredMob, boss);
    s.sim.burnZones = [];

    const snap1 = readTel!();
    const byId1 = new Map(snap1.ashers.map((a) => [a.id, a]));

    expect(byId1.get(9001)!.effectiveHardness).toBe(0);
    expect(byId1.get(9002)!.effectiveHardness).toBeGreaterThanOrEqual(0.4);
    expect(byId1.get(9003)!.effectiveHardness).toBeCloseTo(0.15, 6);
    expect(byId1.get(9006)!.effectiveHardness).toBe(computeEffectiveHardness(brokenArmoredAegis));
    expect(byId1.get(9006)!.effectiveHardness).toBeGreaterThan(0.15);
    expect(byId1.get(9006)!.effectiveHardness).toBeLessThan(0.4);
    expect(byId1.get(9004)!.effectiveHardness).toBeGreaterThanOrEqual(0.4);
    expect(byId1.get(9005)!.effectiveHardness).toBeCloseTo(0.08, 6);
    for (const mob of [softMob, shieldedAegis, brokenAegis, brokenArmoredAegis, armoredMob, boss]) {
      expect(byId1.get(mob.id)!.effectiveHardness).toBe(computeEffectiveHardness(mob));
    }

    // Live armor/shield mutation reflects immediately on next telemetry read
    shieldedAegis.shield = 0;
    armoredMob.armor = 0;
    boss.hardness = 0.72;
    const snap2 = readTel!();
    const byId2 = new Map(snap2.ashers.map((a) => [a.id, a]));
    expect(byId2.get(9002)!.effectiveHardness).toBeCloseTo(0.15, 6);
    expect(byId2.get(9004)!.effectiveHardness).toBe(0);
    expect(byId2.get(9005)!.effectiveHardness).toBeCloseTo(0.72, 6);

    // 2. hasNegativeStatus SSOT across clean baseline and all 9 #45 contagion status sources
    const target = makeTestAsher({ id: 9100, kind: 'ash-dragger', x: 260, y: 340, radius: 14 });
    s.sim.ashers.length = 0;
    s.sim.ashers.push(target);
    s.sim.burnZones = [];
    expect(readTel!().ashers[0]!.hasNegativeStatus).toBe(false);

    const statusFields: Array<keyof Asher> = [
      'snareTicksLeft',
      'quenchSlowTicksLeft',
      'slagBleedSlowTicksLeft',
      'ruptureMarkTicksLeft',
      'scorchBurnTicksLeft',
      'arcAnchorTicksLeft',
      'emberChargeCount',
      'shredResonanceTicksLeft',
    ];
    for (const field of statusFields) {
      (target as unknown as Record<string, number>)[field] = 1;
      expect(readTel!().ashers[0]!.hasNegativeStatus, `status ${String(field)}=1`).toBe(true);
      (target as unknown as Record<string, number>)[field] = 0;
      expect(readTel!().ashers[0]!.hasNegativeStatus, `status ${String(field)}=0`).toBe(false);
    }

    // Active burnZone containment (and expired / zero-dps / out-of-range exclusion)
    s.sim.burnZones = [
      { id: 1, x: 260, y: 340, radius: 30, dps: 20, remainingTicks: 30, maxTicks: 30, armorShred: 0.35 },
    ];
    expect(readTel!().ashers[0]!.hasNegativeStatus).toBe(true);

    s.sim.burnZones = [
      { id: 2, x: 260, y: 340, radius: 30, dps: 20, remainingTicks: 0, maxTicks: 30, armorShred: 0.35 },
      { id: 3, x: 260, y: 340, radius: 30, dps: 0, remainingTicks: 30, maxTicks: 30, armorShred: 0.35 },
      { id: 4, x: 400, y: 340, radius: 30, dps: 20, remainingTicks: 30, maxTicks: 30, armorShred: 0.35 },
    ];
    expect(readTel!().ashers[0]!.hasNegativeStatus).toBe(false);
  });
});
