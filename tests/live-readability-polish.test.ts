import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASHLING_DEBUT_BACKDROP_HEX,
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE,
  ASHLING_DEBUT_PLATE_BASE_Y,
  ASHLING_DEBUT_PLATE_HEIGHT,
  ASHLING_DEBUT_PLATE_MARGIN_X,
  ASHLING_DEBUT_REDUCED_MOTION_OVERLAP_BACKDROP_SCALE,
  AshlingDebutBannerController,
  drawAshlingDebutBannerPlate,
  type AshlingDebutBannerViewState,
  type AshlingDebutGraphicsLike,
} from '../src/render/ashlingDebut.ts';
import * as ashlingDebutModule from '../src/render/ashlingDebut.ts';
import { DEFAULT_ACCESSIBILITY, DEFAULT_FEEL_CONFIG, type AccessibilitySettings } from '../src/render/config.ts';
import { resolveCrispDamageNumberAlpha } from '../src/render/phaserDamageNumbers.ts';
import {
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 sRGB Relative Luminance & Alpha-Compositing Helpers
// ---------------------------------------------------------------------------

const PEAK_HIT_FLASH_HEX = 0xfffdf7;
const HP_TROUGH_HEX = 0x0c0e13;
const BOSS_TROUGH_HEX = 0x0b0e14;
const DEBUT_CUE_TEXT_HEX = 0xe2e8f0;
const DEBUT_TITLE_TEXT_HEX = 0xf8fafc;

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexRelLum(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---------------------------------------------------------------------------
// Recording Graphics & Headless Phaser Scene Harness
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedTri {
  readonly vertices: readonly { readonly x: number; readonly y: number }[];
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, MockRecordingGraphics } = vi.hoisted(() => {
  class MockEventEmitter {
    public on() { return this; }
    public once() { return this; }
    public off() { return this; }
    public emit() { return false; }
    public removeAllListeners() { return this; }
  }

  class MockRecordingGraphics implements AshlingDebutGraphicsLike {
    public depth = 0;
    public visible = true;
    public readonly rects: RecordedRect[] = [];
    public readonly tris: RecordedTri[] = [];
    public strokePathCalls = 0;
    public nonFiniteArgs = 0;
    private fillColor = 0xffffff;
    private fillAlpha = 1;

    public clear() {
      this.rects.length = 0;
      this.tris.length = 0;
      this.strokePathCalls = 0;
      this.nonFiniteArgs = 0;
      return this;
    }
    public setDepth(d: number) { this.depth = d; return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public fillStyle(color: number, alpha = 1) {
      if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
        this.nonFiniteArgs += 1;
      }
      this.fillColor = color >>> 0;
      this.fillAlpha = alpha;
      return this;
    }
    public lineStyle() { return this; }
    public fillRect(x: number, y: number, w: number, h: number) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
        this.nonFiniteArgs += 1;
      }
      this.rects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
      return this;
    }
    public fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      if (
        !Number.isFinite(x0) ||
        !Number.isFinite(y0) ||
        !Number.isFinite(x1) ||
        !Number.isFinite(y1) ||
        !Number.isFinite(x2) ||
        !Number.isFinite(y2)
      ) {
        this.nonFiniteArgs += 1;
      }
      this.tris.push({
        vertices: [{ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x2, y: y2 }],
        color: this.fillColor,
        alpha: this.fillAlpha,
      });
      return this;
    }
    public beginPath() { return this; }
    public moveTo() { return this; }
    public lineTo() { return this; }
    public closePath() { return this; }
    public fillPath() { return this; }
    public strokePath() {
      this.strokePathCalls += 1;
      return this;
    }
    public strokeRect() { return this; }
    public fillCircle() { return this; }
    public strokeCircle() { return this; }
    public destroy() {}
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public width = 64;
    public height = 18;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin() { return this; }
    public setDepth(d: number) { this.depth = d; return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public setAlpha(a: number) { this.alpha = a; return this; }
    public setPosition(x: number, y: number) { this.x = x; this.y = y; return this; }
    public setScale() { return this; }
    public setRotation() { return this; }
    public setResolution() { return this; }
    public setText(t: string) { this.text = t; return this; }
    public setStyle(st: Record<string, unknown>) { Object.assign(this.style, st); return this; }
    public setColor(c: string) { this.style.color = c; return this; }
    public setWordWrapWidth() { return this; }
    public setAlign() { return this; }
    public setLineSpacing() { return this; }
    public setInteractive() { return this; }
    public disableInteractive() { return this; }
    public on() { return this; }
    public off() { return this; }
    public destroy() {}
  }

  class MockSimpleObj {
    public visible = true;
    public setOrigin() { return this; }
    public setDepth() { return this; }
    public setScrollFactor() { return this; }
    public setVisible(v: boolean) { this.visible = v; return this; }
    public setAlpha() { return this; }
    public setPosition() { return this; }
    public setScale() { return this; }
    public setSize() { return this; }
    public setInteractive() { return this; }
    public disableInteractive() { return this; }
    public on() { return this; }
    public off() { return this; }
    public destroy() {}
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      on() {},
      off() {},
      refresh() {},
    };
    public readonly cameras = {
      main: {
        width: WORLD_WIDTH,
        height: WORLD_HEIGHT,
        setViewport() {},
        setScroll() {},
        setBackgroundColor() {},
        setZoom() {},
      },
    };
    public readonly time = { now: 0 };
    public readonly textures = { exists: () => true, remove() {} };
    public readonly game = {
      renderer: null,
      loop: { actualFps: 60 },
      events: new MockEventEmitter(),
      canvas: {
        style: { cursor: 'default', touchAction: 'none' },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: WORLD_WIDTH, height: WORLD_HEIGHT }),
      },
    };
    public readonly input = Object.assign(new MockEventEmitter(), {
      keyboard: Object.assign(new MockEventEmitter(), {
        addKey: () => ({ isDown: false, on() {} }),
        createCursorKeys: () => ({}),
      }),
      activePointer: {
        x: TURRET_X,
        y: 360,
        worldX: TURRET_X,
        worldY: 360,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
        pointerType: 'mouse',
      },
      mouse: { disableContextMenu() {} },
      setDefaultCursor() {},
      addPointer() {},
    });
    public readonly add = {
      graphics: () => new MockRecordingGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(x, y, text, style),
      image: () => new MockSimpleObj(),
      zone: () => new MockSimpleObj(),
    };
    public readonly make = {
      graphics: () => new MockRecordingGraphics(),
    };
  }

  return { MockSceneBase, MockRecordingGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { PAUSE: 'pause', SLEEP: 'sleep', SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Core: { Events: { BLUR: 'blur', HIDDEN: 'hidden', PAUSE: 'pause', RESUME: 'resume', VISIBLE: 'visible' } },
    Geom: {
      Rectangle: class {
        public x: number;
        public y: number;
        public width: number;
        public height: number;
        public constructor(x: number, y: number, w: number, h: number) {
          this.x = x;
          this.y = y;
          this.width = w;
          this.height = h;
        }
        public static Contains(
          rect: { x: number; y: number; width: number; height: number },
          px: number,
          py: number,
        ): boolean {
          return px >= rect.x && px <= rect.x + rect.width && py >= rect.y && py <= rect.y + rect.height;
        }
      },
    },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: { KeyCodes: { SPACE: 32, R: 82, ESC: 27, ONE: 49, TWO: 50, THREE: 51, P: 80 } },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface StubTextProbe {
  x: number;
  y: number;
  text: string;
  visible: boolean;
  alpha: number;
  width: number;
  style: Record<string, unknown>;
}

interface SceneInternals {
  create(): void;
  shutdown(): void;
  sim: SimState;
  accessibility: AccessibilitySettings;
  armoryOpen: boolean;
  bannerTimerMs: number;
  worldGfx: InstanceType<typeof MockRecordingGraphics>;
  hudGfx: InstanceType<typeof MockRecordingGraphics>;
  hpTrailMap: Map<number, { ratio: number; holdMs: number }>;
  ashlingDebutBanner: AshlingDebutBannerController;
  ashlingDebutTitleLabel: StubTextProbe;
  ashlingDebutCueLabel: StubTextProbe;
  debutBannerBackdropDuck: number;
  renderInterp: { snap(sim: SimState): void };
  updateAshlingDebutBackdropDuck(rawDtMs: number, renderAlpha: number): void;
  drawAshlingDebutBanner(g: InstanceType<typeof MockRecordingGraphics>): void;
  renderWorld(alpha?: number): void;
}

const mountedScenes: SceneInternals[] = [];

function mountScene(): SceneInternals {
  const s = new AshtideScene() as unknown as SceneInternals;
  s.create();
  s.sim.phase = 'combat';
  s.armoryOpen = false;
  s.bannerTimerMs = 0;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
  mountedScenes.push(s);
  return s;
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    const s = mountedScenes.pop()!;
    try {
      s.shutdown();
    } catch {
      // ignore teardown errors
    }
  }
});

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 701,
    kind: 'ash-mite',
    name: '灰虱',
    archetype: 'crawler',
    x: 270,
    y: 340,
    vx: 0,
    vy: 40,
    radius: 14,
    hp: 2,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 40,
    contactDamage: 8,
    reward: 5,
    isBoss: false,
    formIndex: 1,
    hitFlashMs: 0,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Flaw #1: Eliminate muddy-brown late-fade damage-number ghosts (592.5..596ms)
// ---------------------------------------------------------------------------

describe('[Live Readability Polish · Flaw #1] Non-crit damage-number late-fade ghost elimination', () => {
  it('lifts p=580/680 to >= 0.37, honors normAt87 in [0.312, 0.32), snaps 592.5ms & 596ms ghosts to 0, and keeps crit untouched', () => {
    const normalFadeStart = DEFAULT_FEEL_CONFIG.damageNumbers.fadeOutStartRatio; // 0.71
    const critFadeStart = Math.min(1, normalFadeStart + 0.03); // 0.74

    // 1. Hold window stays 1.0
    expect(resolveCrispDamageNumberAlpha(1, 680 * normalFadeStart, 680, 'normal')).toBe(1);
    expect(resolveCrispDamageNumberAlpha(1, 540 * normalFadeStart, 540, 'armored')).toBe(1);

    // 2. Mid-tail p=580/680 (0.8529): noticeably crisper (~0.376 >= 0.37, < rawAlpha)
    const p580 = 580 / 680;
    const raw580 = (1 - p580) / (1 - normalFadeStart);
    const alpha580 = resolveCrispDamageNumberAlpha(raw580, 580, 680, 'normal');
    expect(alpha580, 'p=580/680 lifted to ~0.376 (>= 0.37)').toBeGreaterThanOrEqual(0.37);
    expect(alpha580, 'p=580/680 stays steeper than linear rawAlpha').toBeLessThan(raw580);

    // 3. Exact p=0.8700 (591.6ms): shaped=0.4483^1.44 = 0.3147 in [0.312, 0.32) AND < rawAlpha
    //    Honors audit-r111:896 ([0.16, 0.32)), commit-65 ([0.26, 0.32)), audit-r108:1088 (< rawAlpha)
    const raw87 = (1 - 0.87) / (1 - normalFadeStart);
    const normAt87 = resolveCrispDamageNumberAlpha(raw87, 680 * 0.87, 680, 'normal');
    expect(normAt87).toBeGreaterThanOrEqual(0.312);
    expect(normAt87).toBeLessThan(0.32);
    expect(normAt87).toBeLessThan(raw87);

    // 4. Exact captured ghost frames: T3 #88 @ 592.5ms & T1 #13 @ 596ms & p=0.872 -> ALL snap to 0!
    for (const [label, ageMs] of [
      ['T3 #88 @ 592.5/680ms', 592.5],
      ['p=0.872 (593ms)', 680 * 0.872],
      ['T1 #13 @ 596/680ms', 596],
    ] as const) {
      const p = ageMs / 680;
      const raw = (1 - p) / (1 - normalFadeStart);
      expect(
        resolveCrispDamageNumberAlpha(raw, ageMs, 680, 'normal'),
        `normal ${label} snaps cleanly to 0`,
      ).toBe(0);
      expect(
        resolveCrispDamageNumberAlpha(raw, 540 * p, 540, 'armored'),
        `armored ${label} snaps cleanly to 0`,
      ).toBe(0);
    }

    // 5. Fine 0.1%-step monotonicity: ZERO visible muddy values in (0, 0.312) for non-crit
    for (const tier of ['normal', 'armored'] as const) {
      let prev = 1;
      for (let i = 0; i <= 1000; i += 1) {
        const p = i / 1000;
        const raw = p <= normalFadeStart ? 1 : Math.max(0, (1 - p) / (1 - normalFadeStart));
        const a = resolveCrispDamageNumberAlpha(raw, 680 * p, 680, tier);
        expect(a).toBeLessThanOrEqual(prev + 1e-12);
        if (a > 0 && p > normalFadeStart) {
          expect(a, `${tier} @ ${(p * 100).toFixed(1)}% never lingers below 0.312`).toBeGreaterThanOrEqual(0.312);
          expect(a).toBeLessThan(raw);
        }
        prev = a;
      }
    }

    // 6. Crit curve (exp 0.85 / cutoff 0.32) remains 100% untouched
    const rawCrit83 = (1 - 0.83) / (1 - critFadeStart);
    const crit83 = resolveCrispDamageNumberAlpha(rawCrit83, 720 * 0.83, 720, 'crit');
    expect(crit83).toBeCloseTo(Math.pow(rawCrit83, 1.85), 8);
    expect(crit83).toBeGreaterThanOrEqual(0.32);
    const rawCrit87 = (1 - 0.87) / (1 - critFadeStart);
    expect(resolveCrispDamageNumberAlpha(rawCrit87, 720 * 0.87, 720, 'crit')).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Flaw #2: Debut Banner Chinese subtitle legibility during smoked-glass duck=1
// ---------------------------------------------------------------------------

describe('[Live Readability Polish · Flaw #2] Debut Banner localized text-row backing strips & crisp text stroke/shadow under duck=1', () => {
  it('2A. exports pure zero-GC drawAshlingDebutTextBackingStrips & computeDebutBannerTextBackingAlpha achieving >= 8:1 over #fffdf7 when duck=1 while keeping duck=0 & plate contract untouched', () => {
    type AlphaFn = (duck: number, viewAlpha: number, reducedMotion: boolean) => number;
    type StripDrawer = (
      g: AshlingDebutGraphicsLike,
      view: AshlingDebutBannerViewState,
      worldWidth: number,
      duck: number,
      reducedMotion: boolean,
      titleMeasuredWidth?: number,
      cueMeasuredWidth?: number,
    ) => void;

    const mod = ashlingDebutModule as {
      readonly computeDebutBannerTextBackingAlpha?: AlphaFn;
      readonly drawAshlingDebutTextBackingStrips?: StripDrawer;
    };
    expect(mod.computeDebutBannerTextBackingAlpha, 'computeDebutBannerTextBackingAlpha exported').toBeTypeOf('function');
    expect(mod.drawAshlingDebutTextBackingStrips, 'drawAshlingDebutTextBackingStrips exported').toBeTypeOf('function');

    const computeAlpha = mod.computeDebutBannerTextBackingAlpha!;
    const drawStrips = mod.drawAshlingDebutTextBackingStrips!;

    const ctrl = new AshlingDebutBannerController();
    expect(ctrl.onEarlySpeciesEngaged(1, 'cinder-dart', false, false)).toBe(true);
    ctrl.update(ASHLING_DEBUT_FADE_IN_MS);
    const view = ctrl.getViewState();
    expect(view.active).toBe(true);

    // 1. duck <= 0 emits 0 rects (100% parity when lane is clear)
    expect(computeAlpha(0, 1, false)).toBe(0);
    expect(computeAlpha(0, 1, true)).toBe(0);
    const gClear = new MockRecordingGraphics();
    drawStrips(gClear, view, WORLD_WIDTH, 0, false, 140, 210);
    expect(gClear.rects).toHaveLength(0);
    expect(gClear.strokePathCalls).toBe(0);

    // 2. duck = 1 (normal) emits exactly 2 localized dark backing strips in ASHLING_DEBUT_BACKDROP_HEX
    const gDuck = new MockRecordingGraphics();
    drawStrips(gDuck, view, WORLD_WIDTH, 1, false, 140, 210);
    expect(gDuck.strokePathCalls).toBe(0);
    expect(gDuck.nonFiniteArgs).toBe(0);
    expect(gDuck.rects).toHaveLength(2);

    const boxX = ASHLING_DEBUT_PLATE_MARGIN_X; // 56
    const boxW = WORLD_WIDTH - ASHLING_DEBUT_PLATE_MARGIN_X * 2; // 428
    const boxY = ASHLING_DEBUT_PLATE_BASE_Y; // 74
    const boxH = ASHLING_DEBUT_PLATE_HEIGHT; // 46

    for (const strip of gDuck.rects) {
      expect(strip.color).toBe(ASHLING_DEBUT_BACKDROP_HEX);
      // Strictly clear of left 5px accent bar, right 2px cap, and top/bottom 1.5px borders
      expect(strip.x).toBeGreaterThanOrEqual(boxX + 6);
      expect(strip.x + strip.w).toBeLessThanOrEqual(boxX + boxW - 3);
      expect(strip.y).toBeGreaterThan(boxY + 1.5);
      expect(strip.y + strip.h).toBeLessThan(boxY + boxH - 1.5);
      // Compact localized row pills (NOT full 46px plate height & leave right open smoked glass!)
      expect(strip.h).toBeLessThan(22);
      expect(strip.w).toBeLessThan(boxW - 80);

      // Combined opacity of smoked-glass outer panel (0.342) + localized strip over #fffdf7 peak hit-flash
      const outerAlpha = 0.9 * ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE;
      const combinedAlpha = 1 - (1 - outerAlpha) * (1 - strip.alpha);
      const effectiveBg = blendOverBg(ASHLING_DEBUT_BACKDROP_HEX, combinedAlpha, PEAK_HIT_FLASH_HEX);
      const cueContrast = contrastRatioHex(DEBUT_CUE_TEXT_HEX, 0.92, effectiveBg);
      const titleContrast = contrastRatioHex(DEBUT_TITLE_TEXT_HEX, 0.92, effectiveBg);
      expect(cueContrast, 'Chinese subtitle contrast >= 8.0:1 over #fffdf7 hit-flash').toBeGreaterThanOrEqual(8.0);
      expect(titleContrast, 'Banner title contrast >= 8.0:1 over #fffdf7 hit-flash').toBeGreaterThanOrEqual(8.0);
    }

    // Strips remain vertically separated with an open smoked-glass slit between Title & Cue rows
    expect(gDuck.rects[0]!.y + gDuck.rects[0]!.h).toBeLessThan(gDuck.rects[1]!.y);

    // 3. Reduced-motion snaps to rock-steady strip alpha across any duck > 0 with >= 8.0:1 contrast
    const rmAlphaQuarter = computeAlpha(0.25, 1, true);
    const rmAlphaFull = computeAlpha(1, 1, true);
    expect(rmAlphaQuarter).toBeGreaterThan(0);
    expect(rmAlphaQuarter).toBeCloseTo(rmAlphaFull, 8);
    const rmOuter = 0.9 * ASHLING_DEBUT_REDUCED_MOTION_OVERLAP_BACKDROP_SCALE;
    const rmCombined = 1 - (1 - rmOuter) * (1 - rmAlphaFull);
    const rmBg = blendOverBg(ASHLING_DEBUT_BACKDROP_HEX, rmCombined, PEAK_HIT_FLASH_HEX);
    expect(contrastRatioHex(DEBUT_CUE_TEXT_HEX, 0.92, rmBg)).toBeGreaterThanOrEqual(8.0);

    // 4. Fail-closed on NaN / Infinity / negative / inactive inputs
    const gBad = new MockRecordingGraphics();
    drawStrips(gBad, view, WORLD_WIDTH, Number.NaN, false);
    drawStrips(gBad, view, WORLD_WIDTH, -0.5, false);
    drawStrips(gBad, view, WORLD_WIDTH, Number.POSITIVE_INFINITY, false);
    drawStrips(gBad, { ...view, active: false }, WORLD_WIDTH, 1, false);
    drawStrips(gBad, { ...view, alpha: Number.NaN }, WORLD_WIDTH, 1, false);
    drawStrips(gBad, { ...view, plateY: Number.NaN }, WORLD_WIDTH, 1, false);
    expect(gBad.rects).toHaveLength(0);
    expect(gBad.nonFiniteArgs).toBe(0);

    // 5. Existing drawAshlingDebutBannerPlate 5-rect contract remains untouched
    const gPlate = new MockRecordingGraphics();
    drawAshlingDebutBannerPlate(gPlate, view, WORLD_WIDTH, false, 0, {
      reducedMotion: false,
      backdropAlphaScale: ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE,
    });
    expect(gPlate.rects).toHaveLength(5);

    // 6. R2 P2-1 & P2-2 hardening: strict boolean reducedMotion === true, non-string title/cue fail-closed, empty cue emits 0 orphan strip
    for (const truthyRm of ['false', 1, {}] as const) {
      expect(
        computeAlpha(0.25, 1, truthyRm as unknown as boolean),
        `reducedMotion=${String(truthyRm)} must not snap to RM alpha`,
      ).toBeCloseTo(computeAlpha(0.25, 1, false), 8);

      const gSlideRef = new MockRecordingGraphics();
      const gSlideBad = new MockRecordingGraphics();
      const slideView = { ...view, plateY: 68, slideOffsetY: -6 };
      drawStrips(gSlideRef, slideView, WORLD_WIDTH, 1, false, 140, 210);
      drawStrips(gSlideBad, slideView, WORLD_WIDTH, 1, truthyRm as unknown as boolean, 140, 210);
      expect(gSlideBad.rects, `reducedMotion=${String(truthyRm)} matches false geometry/alpha`).toEqual(
        gSlideRef.rects,
      );
      for (const r of gSlideBad.rects) {
        expect(r.y + r.h, 'strip stays inside sliding plate bottom (68 + 46 = 114)').toBeLessThan(114);
      }
    }

    const gUndefText = new MockRecordingGraphics();
    expect(() =>
      drawStrips(
        gUndefText,
        {
          ...view,
          title: undefined as unknown as string,
          cue: null as unknown as string,
        },
        WORLD_WIDTH,
        1,
        false,
        140,
        64,
      ),
    ).not.toThrow();
    expect(gUndefText.rects, 'undefined/null title & cue emit 0 strips even with non-zero measured widths').toHaveLength(0);

    const gEmptyCue = new MockRecordingGraphics();
    drawStrips(gEmptyCue, { ...view, cue: '' }, WORLD_WIDTH, 1, false, 140, 64);
    expect(gEmptyCue.rects, 'empty cue emits only 1 strip (for title) and 0 orphan cue strip').toHaveLength(1);
  });

  it('2B. AshtideScene upgrades Debut Banner label strokeThickness >= 4 with #05070b hard shadow, draws localized backing strips ONLY when duck > 0, and preserves smoked-glass enemy visibility & pure-render idempotency', () => {
    const s = mountScene();

    // 1. Upgraded thick dark stroke + crisp #05070b drop shadow (preserving audit-r114 color/stroke locks)
    for (const label of [s.ashlingDebutTitleLabel, s.ashlingDebutCueLabel] as const) {
      expect(label.style.stroke).toBe('#090b10');
      expect(Number(label.style.strokeThickness)).toBeGreaterThanOrEqual(4);
      const shadow = label.style.shadow as Record<string, unknown> | undefined;
      expect(shadow, 'debut banner label must configure crisp hard dark drop-shadow').toBeDefined();
      expect(shadow!.color).toBe('#05070b');
      expect(shadow!.blur).toBe(0);
      expect(shadow!.stroke).toBe(true);
      expect(shadow!.fill).toBe(true);
    }

    // Trigger T1 early-tide Chinese debut banner ('危险灰者 · 掠灰疾足' / '高速突袭血薄无甲 · 抢先点杀防偷线')
    expect(s.ashlingDebutBanner.onEarlySpeciesEngaged(1, 'cinder-dart', false, false)).toBe(true);
    s.ashlingDebutBanner.update(ASHLING_DEBUT_FADE_IN_MS);

    // 2. duck = 0: strictly 5 plate rects, 0 extra localized text backing strips
    s.debutBannerBackdropDuck = 0;
    s.hudGfx.clear();
    s.drawAshlingDebutBanner(s.hudGfx);
    expect(s.hudGfx.strokePathCalls).toBe(0);
    expect(s.hudGfx.rects).toHaveLength(5);
    expect(s.hudGfx.rects[0]!.alpha).toBeCloseTo(0.9, 6);

    // 3. Enemy overlapping y=96 triggers smoked-glass duck=1 -> outer backdrop ducks to 0.342,
    //    enemy bodyClip renders un-sliced in [74, 120), AND 2 localized dark strips protect Chinese text!
    const overlappingEnemy = makeAsher({ id: 702, x: 270, y: 96, radius: 14, hp: 30, maxHp: 60 });
    s.sim.ashers = [overlappingEnemy];
    s.renderInterp.snap(s.sim);
    s.updateAshlingDebutBackdropDuck(140, 1);
    expect(s.debutBannerBackdropDuck).toBeCloseTo(1, 5);

    s.hudGfx.clear();
    s.drawAshlingDebutBanner(s.hudGfx);
    expect(s.hudGfx.strokePathCalls).toBe(0);
    expect(s.hudGfx.nonFiniteArgs).toBe(0);

    // Outer smoked-glass backdrop rect stays translucent at 0.342
    const outerBackdrop = s.hudGfx.rects.find(
      (r) => r.color === ASHLING_DEBUT_BACKDROP_HEX && r.h === ASHLING_DEBUT_PLATE_HEIGHT && r.w >= 400,
    );
    expect(outerBackdrop).toBeDefined();
    expect(outerBackdrop!.alpha).toBeCloseTo(0.9 * ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE, 5);

    // Exactly 2 localized dark text-row backing strips covering title (y=88) and cue (y=107)
    const localizedStrips = s.hudGfx.rects.filter(
      (r) => r.color === ASHLING_DEBUT_BACKDROP_HEX && r.h < ASHLING_DEBUT_PLATE_HEIGHT,
    );
    expect(localizedStrips).toHaveLength(2);
    const titleStrip = localizedStrips[0]!;
    const cueStrip = localizedStrips[1]!;

    // Title strip strictly encloses title row y=boxY+14 (88), cue strip encloses cue row y=boxY+33 (107)
    expect(s.ashlingDebutTitleLabel.y).toBeGreaterThan(titleStrip.y);
    expect(s.ashlingDebutTitleLabel.y).toBeLessThan(titleStrip.y + titleStrip.h);
    expect(s.ashlingDebutCueLabel.y).toBeGreaterThan(cueStrip.y);
    expect(s.ashlingDebutCueLabel.y).toBeLessThan(cueStrip.y + cueStrip.h);

    // Combined contrast over #fffdf7 peak hit-flash clears >= 8.0:1 for Chinese subtitle
    const combinedCueAlpha = 1 - (1 - outerBackdrop!.alpha) * (1 - cueStrip.alpha);
    const effCueBg = blendOverBg(ASHLING_DEBUT_BACKDROP_HEX, combinedCueAlpha, PEAK_HIT_FLASH_HEX);
    expect(contrastRatioHex(DEBUT_CUE_TEXT_HEX, s.ashlingDebutCueLabel.alpha, effCueBg)).toBeGreaterThanOrEqual(8.0);

    // Right side of the smoked-glass panel stays open (enemy visibility preserved!)
    expect(cueStrip.x + cueStrip.w).toBeLessThan(outerBackdrop!.x + outerBackdrop!.w - 60);

    // Pure-render idempotency
    const firstSnapshot = [...s.hudGfx.rects];
    const duckBefore = s.debutBannerBackdropDuck;
    s.hudGfx.clear();
    s.drawAshlingDebutBanner(s.hudGfx);
    expect(s.hudGfx.rects).toEqual(firstSnapshot);
    expect(s.debutBannerBackdropDuck).toBe(duckBefore);

    // Enemy hull still renders un-sliced behind smoked glass in [TOP_ENGAGE_Y, 120)
    s.worldGfx.clear();
    s.renderWorld(1);
    const enemyHullBehindBanner = s.worldGfx.tris.filter((t) =>
      t.vertices.some((v) => v.x >= 250 && v.x <= 290 && v.y >= TOP_ENGAGE_Y && v.y < 119.5),
    );
    expect(enemyHullBehindBanner.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Flaw #3: Calm blinding pure-white HP damage-drain trail on near-dead non-Boss enemies
// ---------------------------------------------------------------------------

describe('[Live Readability Polish · Flaw #3] Calm warm bone-amber HP damage-drain trail on non-Boss enemies', () => {
  it('3A. renders non-Boss near-dead (2/60 HP) & mid-HP damage-drain trails in warm bone-amber (not #ffffff) with L in [0.60, 0.74] and WCAG >= 6.0:1 over dark trough', () => {
    const s = mountScene();
    const nearDead = makeAsher({ id: 801, x: 210, y: 360, radius: 14, hp: 2, maxHp: 60 });
    const midHp = makeAsher({ id: 802, x: 330, y: 420, radius: 14, hp: 40, maxHp: 100 });
    s.sim.ashers = [nearDead, midHp];
    s.renderInterp.snap(s.sim);
    s.hpTrailMap.set(nearDead.id, { ratio: 0.85, holdMs: 120 });
    s.hpTrailMap.set(midHp.id, { ratio: 0.9, holdMs: 120 });

    s.worldGfx.clear();
    s.renderWorld(1);

    const hpFillColors = new Set([0xf43f5e, 0xf97316, 0xfacc15]);

    for (const [label, unit, expectedFill] of [
      ['near-dead 2/60 HP', nearDead, 0xfacc15],
      ['mid-HP 40/100 HP', midHp, 0xf97316],
    ] as const) {
      // Locate this unit's HP bar trough rect (color 0x0c0e13, h === 6, near unit.x)
      const troughIdx = s.worldGfx.rects.findIndex(
        (r) =>
          r.color === HP_TROUGH_HEX &&
          r.h === 6 &&
          r.w >= 35 &&
          Math.abs(r.x + r.w * 0.5 - unit.x) < 6,
      );
      expect(troughIdx, `${label}: HP bar trough must be drawn`).toBeGreaterThanOrEqual(0);
      const trough = s.worldGfx.rects[troughIdx]!;

      // Immediately after trough comes the damage-drain trail rect, then the current HP fill rect
      const barRects = s.worldGfx.rects.slice(troughIdx + 1, troughIdx + 4).filter(
        (r) => Math.abs(r.y - trough.y) < 0.01 && Math.abs(r.h - trough.h) < 0.01 && Math.abs(r.x - trough.x) < 0.01,
      );
      expect(barRects.length, `${label}: must draw both trail and HP fill rects`).toBeGreaterThanOrEqual(2);

      const trailRect = barRects[0]!;
      const fillRect = barRects[1]!;
      expect(fillRect.color, `${label}: HP fill color intact`).toBe(expectedFill);
      expect(trailRect.w, `${label}: trail extends beyond current HP fill`).toBeGreaterThan(fillRect.w);

      // NEVER blinding pure white #ffffff!
      expect(trailRect.color, `${label}: non-Boss trail must NOT be blinding 0xffffff`).not.toBe(0xffffff);
      expect(hpFillColors.has(trailRect.color), `${label}: trail distinct from HP fill colors`).toBe(false);

      // Warm bone-amber luminance calmed strictly below glaring white (L in [0.60, 0.74]) & alpha <= 0.86
      const solidLum = hexRelLum(trailRect.color);
      expect(solidLum, `${label}: solid luminance in warm bone-amber band [0.60, 0.74]`).toBeGreaterThanOrEqual(0.6);
      expect(solidLum, `${label}: solid luminance calmed strictly below 0.74`).toBeLessThanOrEqual(0.74);
      expect(trailRect.alpha).toBeLessThanOrEqual(0.86);
      expect(trailRect.alpha).toBeGreaterThanOrEqual(0.75);

      // WCAG >= 6.0:1 readability over dark HP bar trough (#0c0e13 and #0b0e14)
      expect(contrastRatioHex(trailRect.color, trailRect.alpha, HP_TROUGH_HEX)).toBeGreaterThanOrEqual(6.0);
      expect(contrastRatioHex(trailRect.color, trailRect.alpha, BOSS_TROUGH_HEX)).toBeGreaterThanOrEqual(6.0);
    }
  });

  it('3B. calms non-Boss warden trails, preserves Boss overhead fallback trail contract, and emits 0 trail rect when converged', () => {
    const s = mountScene();

    // 1. Non-Boss warden (uses the isWarden branch) must ALSO calm its damage-drain trail
    const nonBossWarden = makeAsher({
      id: 811,
      kind: 'slag-aegis',
      archetype: 'warden',
      isBoss: false,
      x: 200,
      y: 380,
      radius: 18,
      hp: 3,
      maxHp: 120,
    });
    // 2. Converged non-Boss unit (trail === hp) emits NO trail rect
    const convergedUnit = makeAsher({
      id: 812,
      kind: 'ash-mite',
      archetype: 'crawler',
      isBoss: false,
      x: 340,
      y: 380,
      radius: 14,
      hp: 30,
      maxHp: 60,
    });
    // 3. Boss overhead fallback (when Boss HUD bar is NOT active) keeps existing 0xffffff @ 0.90 contract
    const fallbackBoss = makeAsher({
      id: 813,
      kind: 'ashen-boss',
      archetype: 'warden',
      isBoss: true,
      x: 270,
      y: 520,
      radius: 34,
      hp: 150,
      maxHp: 500,
    });

    s.sim.ashers = [nonBossWarden, convergedUnit, fallbackBoss];
    s.renderInterp.snap(s.sim);
    s.hpTrailMap.set(nonBossWarden.id, { ratio: 0.8, holdMs: 120 });
    s.hpTrailMap.set(convergedUnit.id, { ratio: 0.5, holdMs: 0 });
    s.hpTrailMap.set(fallbackBoss.id, { ratio: 0.8, holdMs: 120 });

    s.worldGfx.clear();
    s.renderWorld(1);

    // Non-Boss warden trail: calmed warm bone-amber, NOT 0xffffff
    const wardenTroughIdx = s.worldGfx.rects.findIndex(
      (r) => r.color === HP_TROUGH_HEX && r.h === 6 && Math.abs(r.x + r.w * 0.5 - nonBossWarden.x) < 6,
    );
    expect(wardenTroughIdx).toBeGreaterThanOrEqual(0);
    const wardenTrough = s.worldGfx.rects[wardenTroughIdx]!;
    const wardenBarRects = s.worldGfx.rects.slice(wardenTroughIdx + 1, wardenTroughIdx + 4).filter(
      (r) => Math.abs(r.y - wardenTrough.y) < 0.01 && Math.abs(r.h - wardenTrough.h) < 0.01,
    );
    expect(wardenBarRects.length).toBeGreaterThanOrEqual(2);
    expect(wardenBarRects[0]!.color).not.toBe(0xffffff);
    expect(hexRelLum(wardenBarRects[0]!.color)).toBeLessThanOrEqual(0.74);
    expect(contrastRatioHex(wardenBarRects[0]!.color, wardenBarRects[0]!.alpha, HP_TROUGH_HEX)).toBeGreaterThanOrEqual(6.0);

    // Converged non-Boss unit: only 1 fill rect (no trail rect)
    const convTroughIdx = s.worldGfx.rects.findIndex(
      (r) => r.color === HP_TROUGH_HEX && r.h === 6 && Math.abs(r.x + r.w * 0.5 - convergedUnit.x) < 6,
    );
    expect(convTroughIdx).toBeGreaterThanOrEqual(0);
    const convTrough = s.worldGfx.rects[convTroughIdx]!;
    const convBarRects = s.worldGfx.rects.slice(convTroughIdx + 1, convTroughIdx + 3).filter(
      (r) => Math.abs(r.y - convTrough.y) < 0.01 && Math.abs(r.h - convTrough.h) < 0.01 && Math.abs(r.x - convTrough.x) < 0.01,
    );
    expect(convBarRects).toHaveLength(1);
    expect(convBarRects[0]!.color).toBe(0xf97316);

    // Boss overhead fallback bar (h === 8) keeps existing 0xffffff @ 0.90 untouched
    const bossTroughIdx = s.worldGfx.rects.findIndex(
      (r) => r.color === HP_TROUGH_HEX && r.h === 8 && Math.abs(r.x + r.w * 0.5 - fallbackBoss.x) < 6,
    );
    expect(bossTroughIdx).toBeGreaterThanOrEqual(0);
    const bossTrough = s.worldGfx.rects[bossTroughIdx]!;
    const bossTrailRect = s.worldGfx.rects[bossTroughIdx + 1]!;
    expect(Math.abs(bossTrailRect.y - bossTrough.y)).toBeLessThan(0.01);
    expect(bossTrailRect.color).toBe(0xffffff);
    expect(bossTrailRect.alpha).toBeCloseTo(0.9, 6);
  });
});
