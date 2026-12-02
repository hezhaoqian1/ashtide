import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Projectile, SimEvent, SimState } from '../src/sim/types.ts';
import { DEFENSE_LINE_Y, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y } from '../src/sim/constants.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type DamageNumberPool,
} from '../src/render/index.ts';

interface RecordedTri {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
  alpha: number;
}

interface RecordedFillRect {
  x: number;
  y: number;
  w: number;
  h: number;
  color: number;
  alpha: number;
}

interface RecordedStrokeRect {
  x: number;
  y: number;
  w: number;
  h: number;
  width: number;
  color: number;
  alpha: number;
}

class R25SceneMockGraphics {
  fillColor = 0xffffff;
  fillAlpha = 1;
  lineWidth = 1;
  lineColor = 0xffffff;
  lineAlpha = 1;
  triangles: RecordedTri[] = [];
  fillRects: RecordedFillRect[] = [];
  strokeRects: RecordedStrokeRect[] = [];
  strokeRectCalls = 0;
  depth = 0;

  constructor(enableFastTriangle = true) {
    if (enableFastTriangle) {
      (
        this as unknown as {
          fillTriangle: (
            x0: number,
            y0: number,
            x1: number,
            y1: number,
            x2: number,
            y2: number,
          ) => R25SceneMockGraphics;
        }
      ).fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.triangles.push({
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
          color: this.fillColor,
          alpha: this.fillAlpha,
        });
        return this;
      };
    }
  }

  clear(): this {
    this.triangles.length = 0;
    this.fillRects.length = 0;
    this.strokeRects.length = 0;
    this.strokeRectCalls = 0;
    return this;
  }
  setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  setScrollFactor(): this {
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  strokeRect(x: number, y: number, w: number, h: number): this {
    this.strokeRectCalls += 1;
    this.strokeRects.push({
      x,
      y,
      w,
      h,
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
    });
    return this;
  }
  fillCircle(): this {
    return this;
  }
  strokeCircle(): this {
    return this;
  }
  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    return this;
  }
  strokePath(): this {
    return this;
  }
  generateTexture(): this {
    return this;
  }
  destroy(): void {}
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
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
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
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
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
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function relativeLuminanceHex(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverHex(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >>> 16) & 0xff;
  const bg = (bgHex >>> 8) & 0xff;
  const bb = bgHex & 0xff;
  const r = Math.round(fr * a + br * (1 - a));
  const g = Math.round(fg * a + bg * (1 - a));
  const b = Math.round(fb * a + bb * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrast(fgHex: number, alpha: number, bgHex: number): number {
  const blended = blendOverHex(fgHex, alpha, bgHex);
  const l1 = relativeLuminanceHex(blended);
  const l2 = relativeLuminanceHex(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const ASPHALT_HEX = 0x25282f;
const BOSS_BAR_BG_HEX = 0x0b0e14;

interface MockLabelAccess {
  x: number;
  y: number;
  text: string;
  visible: boolean;
  alpha: number;
  setPosition(x: number, y: number): unknown;
  setVisible(v: boolean): unknown;
}

interface BossPresentationStateAccess {
  warning: {
    warningActive: boolean;
    warningProgress: number;
    warningIntensity: number;
    bannerAlpha: number;
    bannerSlideOffsetY: number;
    bannerTitle: string;
    bannerSubtitle: string;
    edgePulseAlpha: number;
    edgeColor: number;
    edgeIsSteady: boolean;
  };
  bar: {
    visible: boolean;
    alpha: number;
    x: number;
    width: number;
    panelY: number;
    panelHeight: number;
    hpRatio: number;
    hpTrailRatio: number;
    shieldRatio: number;
    hpCurrent: number;
    hpMax: number;
    shieldCurrent: number;
    formIndex: number;
    formLabel: string;
    displayName: string;
    notches: number[];
    shatteredNotchRatio: number | null;
    shatteredNotchAlpha: number;
    phaseBarFlashT: number;
    phaseFlashAlpha: number;
    phaseFlashIsSteady: boolean;
    profile: {
      barTrim: number;
      barFill: number;
    };
  };
}

interface R25SceneAccess {
  sim: SimState;
  worldGfx: R25SceneMockGraphics;
  fxGfx: R25SceneMockGraphics;
  hudGfx: R25SceneMockGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  particles: Array<{ active: boolean; kind: string }>;
  impactRings: Array<{
    active: boolean;
    x: number;
    y: number;
    startRadius: number;
    endRadius: number;
    color: number;
    elapsedMs: number;
    lifeMs: number;
    alpha: number;
  }>;
  muzzleFlash: { remainingMs: number };
  damageNumberPool: DamageNumberPool;
  sweepCalloutLabel: MockLabelAccess;
  sweepCalloutTimerMs: number;
  bossPresentation: {
    getState(): BossPresentationStateAccess;
  };
  renderWorld(alpha: number): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  drawBossHudAndWarning(g: R25SceneMockGraphics): void;
}

function createSceneHarness(hudFastTriangle = true) {
  const scene = new AshtideScene();
  const s = scene as unknown as R25SceneAccess;
  const worldGfx = new R25SceneMockGraphics(true);
  const fxGfx = new R25SceneMockGraphics(true);
  const hudGfx = new R25SceneMockGraphics(hudFastTriangle);
  scene.create();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  return { scene, s, worldGfx, fxGfx, hudGfx };
}

function countSweepOverlaps(
  calloutX: number,
  calloutY: number,
  popups: readonly { x: number; y: number; boxWidth: number; boxHeight: number; alpha: number }[],
): number {
  let overlaps = 0;
  for (const p of popups) {
    if (p.alpha <= 0.02) continue;
    const reqX = 54 + p.boxWidth * 0.5;
    const reqY = 14 + p.boxHeight * 0.5;
    if (Math.abs(calloutX - p.x) < reqX && Math.abs(calloutY - p.y) < reqY) {
      overlaps += 1;
    }
  }
  return overlaps;
}

describe('R25 Scene Audit Regressions (R25-4, R25-5, R25-6, R25-7)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('[R25-4 · P2] Boss Warning defensive clamp calls relocateSweepCalloutFromPopups so sweepCalloutLabel avoids active popups at (270, 298)', () => {
    const { s, hudGfx } = createSceneHarness();

    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.bannerAlpha = 1;
    warn.bannerSlideOffsetY = 0;

    s.damageNumberPool.clear();
    const spawned = s.damageNumberPool.spawn({
      x: 270,
      y: 298,
      damage: 165,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r25-4-popup',
    });
    expect(Math.abs(spawned.x - 270)).toBeLessThan(12);
    expect(Math.abs(spawned.y - 298)).toBeLessThan(12);

    s.sweepCalloutTimerMs = 500;
    s.sweepCalloutLabel.setPosition(270, 220);
    s.sweepCalloutLabel.setVisible(true);

    hudGfx.clear();
    s.drawBossHudAndWarning(hudGfx);

    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(298);
    expect(
      countSweepOverlaps(
        s.sweepCalloutLabel.x,
        s.sweepCalloutLabel.y,
        s.damageNumberPool.getActiveView(),
      ),
    ).toBe(0);
  });

  it('[R25-5 · P1] mortar_detonate ring spawned while Flash-OFF preserves WCAG >= 3.0:1 & monotonic luminance across 0%/5%/10%/15%/25%/50%/100% when toggled to Flash-ON', () => {
    const { s, fxGfx } = createSceneHarness();
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.turret.overheated = false;
    s.muzzleFlash.remainingMs = 0;
    s.aimX = 270;
    s.aimY = 760;
    s.particles.length = 0;
    for (const r of s.impactRings) {
      r.active = false;
    }

    // Spawn mortar_detonate ring while Flash-OFF
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.consumeSimEvents([
      {
        type: 'mortar_detonate',
        tick: 25,
        x: 270,
        y: 420,
        radius: 70,
        damage: 45,
        burnDurationTicks: 156,
        hitCount: 2,
      },
    ]);
    // Pin line 4835: mortar_detonate must store unconditional 0xff6b2b rather than baking Flash-OFF 0xd4a56a
    expect(s.impactRings.find((r) => r.active)?.color).toBe(0xff6b2b);

    // Isolate the impact ring on fxGfx by deactivating detonation spark particles
    for (const p of s.particles) {
      p.active = false;
    }

    const levels = [
      { label: '0%', flashEnabled: false, flashIntensity: 0 },
      { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
      { label: '10%', flashEnabled: true, flashIntensity: 0.1 },
      { label: '15%', flashEnabled: true, flashIntensity: 0.15 },
      { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    const lums: number[] = [];
    const crs: number[] = [];
    for (let idx = 0; idx < levels.length; idx += 1) {
      const lvl = levels[idx]!;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: lvl.flashEnabled,
        flashIntensity: lvl.flashIntensity,
      };
      fxGfx.clear();
      s.renderWorld(1);

      const ringTris = fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 270, cy - 420) < 35;
      });
      expect(ringTris.length).toBeGreaterThanOrEqual(28);
      const sample = ringTris[0]!;
      if (idx === 0) {
        // Flash-OFF steady look remains canonical ochre 0xd4a56a @ 0.78 (>= 3.20:1 even over 2x Bulwark aura)
        expect(sample.color).toBe(0xd4a56a);
        expect(sample.alpha).toBeCloseTo(0.78, 3);
      }
      const cr = wcagContrast(sample.color, sample.alpha, ASPHALT_HEX);
      const lum = relativeLuminanceHex(blendOverHex(sample.color, sample.alpha, ASPHALT_HEX));
      crs.push(cr);
      lums.push(lum);
      expect(cr, `mortar ring WCAG CR at ${lvl.label}`).toBeGreaterThanOrEqual(3.0);
    }

    for (let i = 1; i < lums.length; i += 1) {
      expect(
        lums[i]!,
        `mortar ring luminance ${levels[i]!.label} (${lums[i]!.toFixed(4)}) >= ${levels[i - 1]!.label} (${lums[i - 1]!.toFixed(4)})`,
      ).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
    }

    // Also verify render-loop defensive remap for any externally spawned 0xd4a56a ring toggled to Flash-ON
    for (const r of s.impactRings) {
      r.active = false;
    }
    s.impactRings.push({
      active: true,
      x: 270,
      y: 420,
      startRadius: 15.4,
      endRadius: 70,
      color: 0xd4a56a,
      elapsedMs: 0,
      lifeMs: 280,
      alpha: 0.88,
    });
    const extLums: number[] = [];
    for (const lvl of levels) {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: lvl.flashEnabled,
        flashIntensity: lvl.flashIntensity,
      };
      fxGfx.clear();
      s.renderWorld(1);
      const ringTris = fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 270, cy - 420) < 35;
      });
      expect(ringTris.length).toBeGreaterThanOrEqual(28);
      const sample = ringTris[0]!;
      expect(wcagContrast(sample.color, sample.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      extLums.push(relativeLuminanceHex(blendOverHex(sample.color, sample.alpha, ASPHALT_HEX)));
    }
    for (let i = 1; i < extLums.length; i += 1) {
      expect(extLums[i]!).toBeGreaterThanOrEqual(extLums[i - 1]! - 1e-6);
    }
  });

  it('[R25-6 · P2] Boss HP bar shattered-notch flare is monotonic & WCAG >= 3.0:1 across 0%/5%/10%/25%/50%/100% over #0b0e14', () => {
    const { s, hudGfx } = createSceneHarness();

    const state = s.bossPresentation.getState();
    state.warning.warningActive = false;
    state.warning.bannerAlpha = 0;

    const bar = state.bar;
    bar.visible = true;
    bar.alpha = 1;
    bar.notches = [0.65, 0.3];
    bar.shatteredNotchRatio = 0.65;
    bar.shatteredNotchAlpha = 1;
    bar.phaseFlashAlpha = 0;

    const expectedX = bar.x + bar.width * 0.65 - 4;
    const expectedY = bar.panelY + 24 - 4;

    const levels = [
      { label: '0%', flashEnabled: false, flashIntensity: 0 },
      { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
      { label: '10%', flashEnabled: true, flashIntensity: 0.1 },
      { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    const lums: number[] = [];
    for (let idx = 0; idx < levels.length; idx += 1) {
      const lvl = levels[idx]!;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: lvl.flashEnabled,
        flashIntensity: lvl.flashIntensity,
      };
      hudGfx.clear();
      s.drawBossHudAndWarning(hudGfx);

      const flare = hudGfx.fillRects.find(
        (r) =>
          Math.abs(r.x - expectedX) < 0.01 &&
          Math.abs(r.y - expectedY) < 0.01 &&
          r.w === 8 &&
          r.h === 20,
      );
      expect(flare, `shattered-notch flare rect at ${lvl.label}`).toBeDefined();
      if (idx === 0) {
        expect(flare!.color).toBe(0xd99226);
        expect(flare!.alpha).toBeCloseTo(0.72, 3);
      } else {
        expect(flare!.color).toBe(0xfef08a);
      }
      const cr = wcagContrast(flare!.color, flare!.alpha, BOSS_BAR_BG_HEX);
      const lum = relativeLuminanceHex(blendOverHex(flare!.color, flare!.alpha, BOSS_BAR_BG_HEX));
      expect(cr, `shattered-notch CR at ${lvl.label}`).toBeGreaterThanOrEqual(3.0);
      lums.push(lum);
    }

    for (let i = 1; i < lums.length; i += 1) {
      expect(
        lums[i]!,
        `shattered-notch luminance ${levels[i]!.label} (${lums[i]!.toFixed(4)}) >= ${levels[i - 1]!.label} (${lums[i - 1]!.toFixed(4)})`,
      ).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
    }
  });

  it('[R25-7 · P1] drawBossHudAndWarning emits zero strokeRect calls on WebGL fast-path Graphics across all 4 warning/phase states while preserving strokeRect fallback on headless Graphics', () => {
    const configureState = (
      s: R25SceneAccess,
      mode: 'warn_off' | 'warn_on' | 'phase_off' | 'phase_on',
    ) => {
      const { warning, bar } = s.bossPresentation.getState();
      if (mode === 'warn_off' || mode === 'warn_on') {
        const isOn = mode === 'warn_on';
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: isOn,
          flashIntensity: isOn ? 1 : 0,
        };
        warning.warningActive = true;
        warning.warningProgress = 0.5;
        warning.warningIntensity = 0.8;
        warning.edgePulseAlpha = isOn ? 0.4 : 0.55;
        warning.edgeColor = isOn ? 0xef4444 : 0xd97706;
        warning.edgeIsSteady = !isOn;
        warning.bannerAlpha = 1;
        warning.bannerSlideOffsetY = 0;
        bar.visible = false;
        bar.alpha = 0;
        bar.phaseFlashAlpha = 0;
      } else {
        const isOn = mode === 'phase_on';
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: isOn,
          flashIntensity: isOn ? 1 : 0,
        };
        warning.warningActive = false;
        warning.warningIntensity = 0;
        warning.edgePulseAlpha = 0;
        warning.bannerAlpha = 0;
        bar.visible = true;
        bar.alpha = 1;
        bar.phaseFlashAlpha = 0.8;
        bar.phaseFlashIsSteady = !isOn;
      }
    };

    // 1. WebGL-like Graphics spy WITH fillTriangle -> 0 strokeRect calls & crisp drawRectTrimFast fillRect borders
    const { s: webglScene, hudGfx: webglHud } = createSceneHarness(true);
    expect(typeof (webglHud as unknown as { fillTriangle?: unknown }).fillTriangle).toBe('function');

    // (a) Warning Flash-OFF
    configureState(webglScene, 'warn_off');
    webglHud.clear();
    webglScene.drawBossHudAndWarning(webglHud);
    expect(webglHud.strokeRectCalls).toBe(0);
    expect(webglHud.fillRects.some((r) => r.x === 2 && r.y === 68 && r.w === 536 && r.h === 3 && r.color === 0xd97706)).toBe(true);
    expect(webglHud.fillRects.some((r) => r.x === 57 && r.y === 217 && r.w === 426 && r.h === 1.5 && r.color === 0xd99226)).toBe(true);

    // (b) Warning Flash-ON
    configureState(webglScene, 'warn_on');
    webglHud.clear();
    webglScene.drawBossHudAndWarning(webglHud);
    expect(webglHud.strokeRectCalls).toBe(0);
    expect(webglHud.fillRects.some((r) => r.x === 2 && r.y === 68 && r.w === 536 && r.h === 4 && r.color === 0xf87171)).toBe(true);
    expect(webglHud.fillRects.some((r) => r.x === 57 && r.y === 217 && r.w === 426 && r.h === 1.5 && r.color === 0xfde047)).toBe(true);

    // (c) Boss Phase Flash-OFF
    configureState(webglScene, 'phase_off');
    const panelY = webglScene.bossPresentation.getState().bar.panelY;
    webglHud.clear();
    webglScene.drawBossHudAndWarning(webglHud);
    expect(webglHud.strokeRectCalls).toBe(0);
    expect(webglHud.fillRects.some((r) => r.x === 50 && r.y === panelY - 2 && r.w === 440 && r.h === 3 && r.color === 0xd97706)).toBe(true);
    expect(webglHud.fillRects.some((r) => r.x === 2 && r.y === 68 && r.w === 536 && r.h === 3 && r.color === 0xd97706)).toBe(true);

    // (d) Boss Phase Flash-ON
    configureState(webglScene, 'phase_on');
    webglHud.clear();
    webglScene.drawBossHudAndWarning(webglHud);
    expect(webglHud.strokeRectCalls).toBe(0);
    expect(webglHud.fillRects.some((r) => r.x === 3 && r.y === 69 && r.w === 534 && r.h === 5 && r.color === 0xfbbf24)).toBe(true);

    // 2. Headless Graphics spy WITHOUT fillTriangle -> gracefully falls back to strokeRect
    const { s: fallbackScene, hudGfx: fallbackHud } = createSceneHarness(false);
    expect(typeof (fallbackHud as unknown as { fillTriangle?: unknown }).fillTriangle).toBe('undefined');

    const expectedFallbackCounts = [
      ['warn_off', 2],
      ['warn_on', 2],
      ['phase_off', 2],
      ['phase_on', 1],
    ] as const;

    for (const [mode, expectedCount] of expectedFallbackCounts) {
      configureState(fallbackScene, mode);
      fallbackHud.clear();
      fallbackScene.drawBossHudAndWarning(fallbackHud);
      expect(fallbackHud.strokeRectCalls, `fallback strokeRect count in ${mode}`).toBe(expectedCount);
    }
  });

  it('[R25-8 Scene Wiring] renderWorld clips active edge burnZones and in-flight delayed_mortar reticles inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y] while preserving non-mortar barrel-exit visibility', () => {
    const { s, worldGfx, fxGfx } = createSceneHarness(true);
    s.sim.ashers = [];
    s.sim.turret.overheated = false;
    s.muzzleFlash.remainingMs = 0;
    s.aimX = 270;
    s.aimY = 760;
    s.particles.length = 0;
    for (const r of s.impactRings) {
      r.active = false;
    }

    // Record baseline triangles with empty burnZones & projectiles so we isolate ONLY burnZone & projectile geometry
    s.sim.burnZones = [];
    s.sim.projectiles = [];
    worldGfx.clear();
    fxGfx.clear();
    s.renderWorld(1);
    const triKey = (t: RecordedTri) =>
      `${t.color}:${t.x0.toFixed(3)},${t.y0.toFixed(3)},${t.x1.toFixed(3)},${t.y1.toFixed(3)},${t.x2.toFixed(3)},${t.y2.toFixed(3)}`;
    const baseWorldKeys = new Set(worldGfx.triangles.map(triKey));
    const baseFxKeys = new Set(fxGfx.triangles.map(triKey));

    // 1. Edge/corner burnZones (left wall, right wall, top lane, bottom defense line) + edge delayed_mortar projectile
    s.sim.burnZones = [
      { id: 1, x: ROAD_LEFT, y: 300, radius: 70, dps: 18, remainingTicks: 90, maxTicks: 156 },
      { id: 2, x: ROAD_RIGHT, y: 300, radius: 70, dps: 18, remainingTicks: 90, maxTicks: 156 },
      { id: 3, x: 270, y: TOP_ENGAGE_Y + 6, radius: 70, dps: 18, remainingTicks: 90, maxTicks: 156 },
      { id: 4, x: 270, y: DEFENSE_LINE_Y - 12, radius: 70, dps: 18, remainingTicks: 90, maxTicks: 156 },
    ];
    const edgeMortar: Projectile = {
      id: 501,
      weaponId: 'cinderlob',
      delivery: 'delayed_mortar',
      x: 160,
      y: 520,
      prevX: 165,
      prevY: 540,
      vx: -90,
      vy: -320,
      radius: 8,
      damage: 45,
      baseDamage: 45,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 30,
      inRedline: false,
      targetX: ROAD_LEFT,
      targetY: 300,
      blastRadius: 70,
      mortarProgress: 0.45,
      fuseRemainingTicks: 16,
      fuseTicks: 30,
    };
    const lowEdgeMortar: Projectile = {
      ...edgeMortar,
      id: 502,
      targetX: ROAD_RIGHT,
      targetY: DEFENSE_LINE_Y - 12,
    };
    s.sim.projectiles = [edgeMortar, lowEdgeMortar];

    worldGfx.clear();
    fxGfx.clear();
    s.renderWorld(1);

    // Inspect ONLY burnZone triangles on worldGfx (strictly inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y])
    const burnTris = worldGfx.triangles.filter((t) => !baseWorldKeys.has(triKey(t)));
    expect(burnTris.length).toBeGreaterThan(80);
    for (const tri of burnTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
      }
    }

    // Inspect ONLY mortar reticle + shell triangles on fxGfx
    const mortarTris = fxGfx.triangles.filter((t) => !baseFxKeys.has(triKey(t)));
    expect(mortarTris.length).toBeGreaterThan(20);
    for (const tri of mortarTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-6);
        expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
      }
    }

    // 2. Non-mortar barrel-exit projectile below DEFENSE_LINE_Y (y = 842) remains visible (not clipped at 820)
    s.sim.burnZones = [];
    const barrelExitSlug: Projectile = {
      id: 503,
      weaponId: 'ridgebreaker',
      delivery: 'pierce_slug',
      x: 270,
      y: 842,
      prevX: 270,
      prevY: 856,
      vx: 0,
      vy: -700,
      radius: 6,
      damage: 40,
      baseDamage: 40,
      isCrit: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 30,
      inRedline: false,
    };
    s.sim.projectiles = [barrelExitSlug];
    fxGfx.clear();
    s.renderWorld(1);

    const exitTris = fxGfx.triangles.filter(
      (t) => !baseFxKeys.has(triKey(t)) && (t.y0 + t.y1 + t.y2) / 3 > DEFENSE_LINE_Y,
    );
    expect(exitTris.length).toBeGreaterThanOrEqual(2);
    for (const tri of exitTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-6);
        expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy).toBeLessThanOrEqual(906 + 1e-6);
      }
    }
  });
});
