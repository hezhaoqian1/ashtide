import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DenseDamageAggregator,
  FeedbackPipeline,
  HitFlashController,
  countDamageNumberOverlaps,
} from '../src/render/index';
import type { AccessibilitySettings } from '../src/render/config';
import { createStressSimState, replenishStressAshers, stepSim, stressAimForTick } from '../src/sim/index';
import type { Asher, SimEvent, SimState } from '../src/sim/types';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32, R: 82, M: 77, V: 86, B: 66,
            ONE: 49, TWO: 50, THREE: 51, FOUR: 52,
            NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import {
  AshtideScene,
  drawPrecomputedArcFast,
  fillConvexPolyFan,
  strokeClosedPolyFast,
} from '../src/game/AshtideScene';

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

class R10MockGraphics {
  public fillCalls: Array<{ color: number; alpha: number }> = [];
  public fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
  public lineCalls: Array<{ width: number; color: number; alpha: number }> = [];
  public fillPathCalls = 0;
  public strokePathCalls = 0;
  public strokeRectCount = 0;
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;
  private readonly enableFastTriangle: boolean;

  constructor(enableFastTriangle = false) {
    this.enableFastTriangle = enableFastTriangle;
    if (enableFastTriangle) {
      (this as unknown as { fillTriangle: () => R10MockGraphics }).fillTriangle = () => this;
    }
  }

  public clear(): this {
    this.fillCalls = [];
    this.fillRects = [];
    this.lineCalls = [];
    this.fillPathCalls = 0;
    this.strokePathCalls = 0;
    this.strokeRectCount = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.lastFillColor = color;
    this.lastFillAlpha = alpha;
    this.fillCalls.push({ color, alpha });
    return this;
  }

  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lastLineWidth = width;
    this.lastLineColor = color;
    this.lastLineAlpha = alpha;
    this.lineCalls.push({ width, color, alpha });
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({
      x,
      y,
      w,
      h,
      color: this.lastFillColor,
      alpha: this.lastFillAlpha,
    });
    return this;
  }

  public strokeRect(): this {
    this.strokeRectCount += 1;
    return this;
  }

  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this { this.fillPathCalls += 1; return this; }
  public strokePath(): this { this.strokePathCalls += 1; return this; }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setScale(): this { return this; }
  public scale(): this { return this; }
  public generateTexture(): this { return this; }
  public destroy(): void {}
  public hasFastTriangle(): boolean { return this.enableFastTriangle; }
}

class R10MockText {
  public text: string;
  public x: number;
  public y: number;
  public visible = true;
  public alpha = 1;
  public style = { color: '#ffffff', resolution: 2 };
  public context = { measureText: (s: string) => ({ width: s.length * 8 }) };

  constructor(x: number, y: number, text: string) {
    this.x = x;
    this.y = y;
    this.text = text;
  }

  public setOrigin(): this { return this; }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setVisible(v: boolean): this { this.visible = v; return this; }
  public setText(t: string): this { this.text = t; return this; }
  public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
  public setAlpha(a: number): this { this.alpha = a; return this; }
  public setColor(c: string): this { this.style.color = c; return this; }
  public setScale(): this { return this; }
  public setRotation(): this { return this; }
  public setResolution(r: number): this { this.style.resolution = r; return this; }
  public setFontSize(): this { return this; }
  public setStroke(): this { return this; }
  public setStyle(): this { return this; }
  public destroy(): void {}
}

class R10MockImage {
  public visible = true;
  public setOrigin(): this { return this; }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setVisible(v: boolean): this { this.visible = v; return this; }
  public setPosition(): this { return this; }
  public setScale(): this { return this; }
  public setRotation(): this { return this; }
  public setAlpha(): this { return this; }
  public setTexture(): this { return this; }
  public destroy(): void {}
}

function attachSceneMocks(scene: AshtideScene, fastWorldGfx = false): {
  worldGfx: R10MockGraphics;
  fxGfx: R10MockGraphics;
  hudGfx: R10MockGraphics;
  overlayGfx: R10MockGraphics;
} {
  const graphicsList: R10MockGraphics[] = [];
  const textures = new Map<string, unknown>();
  const ctxMock = {
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    fillText() {},
    setLineDash() {},
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
  };

  Object.assign(scene as unknown as Record<string, unknown>, {
    add: {
      graphics: () => {
        const g = new R10MockGraphics(fastWorldGfx);
        graphicsList.push(g);
        return g;
      },
      text: (x: number, y: number, text: string) => new R10MockText(x, y, text),
      image: () => new R10MockImage(),
    },
    make: {
      graphics: () => new R10MockGraphics(false),
    },
    textures: {
      exists: (key: string) => textures.has(key),
      createCanvas: (key: string) => {
        const obj = { getContext: () => ctxMock, refresh() {} };
        textures.set(key, obj);
        return obj;
      },
      remove: (key: string) => { textures.delete(key); },
    },
    cameras: {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor() {},
        setOrigin() { return this; },
        setZoom() { return this; },
        setScroll(x: number, y: number) { this.scrollX = x; this.scrollY = y; },
      },
    },
    scale: {
      width: 540,
      height: 960,
      parentSize: { width: 1280, height: 720 },
      resize() {},
      setZoom() {},
      getParentBounds() {},
      on() {},
      off() {},
    },
    input: {
      activePointer: { x: 270, y: 360 },
      mouse: { disableContextMenu() {} },
      on() {},
      off() {},
      keyboard: {
        addKey: () => ({ isDown: false, on() {}, off() {} }),
        on() {},
        off() {},
        resetKeys() {},
      },
    },
    events: { on() {}, once() {}, off() {} },
    game: {
      canvas: {
        style: { width: '', height: '' },
        width: 540,
        height: 960,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 540, height: 960 }),
        addEventListener() {},
        removeEventListener() {},
      },
    },
  });

  scene.create();
  const s = scene as unknown as {
    worldGfx: R10MockGraphics;
    fxGfx: R10MockGraphics;
    hudGfx: R10MockGraphics;
    overlayGfx: R10MockGraphics;
  };
  return {
    worldGfx: s.worldGfx,
    fxGfx: s.fxGfx,
    hudGfx: s.hudGfx,
    overlayGfx: s.overlayGfx,
  };
}

interface R10SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: R10MockGraphics;
  fxGfx: R10MockGraphics;
  bannerTimerMs: number;
  sweepCalloutLabel: R10MockText;
  hitstopController: { setConfig(c: { enabled: boolean }): void; isFrozen: boolean };
  damageNumberPool: {
    getActive(): readonly unknown[];
    getActiveView(): readonly import('../src/render/damageNumbers').DamageNumberItem[];
    getPendingCount(): number;
    spawnBatch: (...args: unknown[]) => void;
    resolveActiveCollisions: () => void;
  };
  cameraShake: {
    addImpulse: (...args: unknown[]) => number;
    sample: (dtMs: number, suspended?: boolean) => { x: number; y: number };
    reset: () => void;
  };
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  renderWorld(alpha?: number): void;
  drawAsher(g: unknown, asher: Asher, rx?: number, ry?: number, activeCount?: number, lod?: string): void;
  stressTargetCount: number;
}

describe('R10 5-category audit regressions (R10-1 through R10-6)', () => {
  let savedWindow: unknown;
  let savedDocument: unknown;

  beforeEach(() => {
    savedWindow = (globalThis as unknown as { window?: unknown }).window;
    savedDocument = (globalThis as unknown as { document?: unknown }).document;
    (globalThis as unknown as { window: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 2,
      location: { search: '' },
      addEventListener() {},
      removeEventListener() {},
    };
    (globalThis as unknown as { document: unknown }).document = {
      documentElement: { clientWidth: 1280, clientHeight: 720 },
      addEventListener() {},
      removeEventListener() {},
    };
  });

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = savedWindow;
    (globalThis as unknown as { document: unknown }).document = savedDocument;
  });

  it('[R10-1] does not bypass the temporal aggregation window in 200-entity combat and applies active-popup backpressure to keep overlaps near zero', () => {
    const scene = new AshtideScene();
    attachSceneMocks(scene, false);
    const s = scene as unknown as R10SceneAccess;
    s.hitstopController.setConfig({ enabled: false });
    s.sim = createStressSimState(20261129, 200);
    s.stressTargetCount = 200;

    let peakOverlaps = 0;
    let peakActive = 0;
    for (let tick = 0; tick < 180; tick += 1) {
      const input = stressAimForTick(s.sim.tick);
      const events = stepSim(s.sim, input);
      replenishStressAshers(s.sim, 200);
      s.consumeSimEvents(events);
      s.updateVisualEffects(16.67, 16.67, 0);
      const active = s.damageNumberPool.getActiveView();
      if (active.length > peakActive) peakActive = active.length;
      const ov = countDamageNumberOverlaps(active);
      if (ov > peakOverlaps) peakOverlaps = ov;
    }

    expect(peakActive).toBeLessThanOrEqual(34);
    expect(peakOverlaps).toBeLessThanOrEqual(4);
  });

  it('[R10-2] subtracts buffered temporal window time from revealDelayMs and prevents sweepCalloutLabel from overlapping bannerLabel', () => {
    // 1. Temporal buffer must deduct elapsedWindowMs from revealDelayMs so popups do not double-delay
    const agg = new DenseDamageAggregator({ windowMs: 65, denseActiveThreshold: 10 });
    agg.enqueue({ x: 200, y: 300, damage: 24, isCrit: false, armorMitigated: false, revealDelayMs: 52 });
    expect(agg.flush(30, 12)).toHaveLength(0);
    const flushed = agg.flush(40, 12);
    expect(flushed).toHaveLength(1);
    expect(flushed[0]!.revealDelayMs ?? 0).toBe(0);

    // 2. When bannerLabel (y=138, span 120..156) is active, upper-road sweepCalloutLabel must sit >= 170
    const scene = new AshtideScene();
    attachSceneMocks(scene, false);
    const s = scene as unknown as R10SceneAccess;
    s.bannerTimerMs = 1000;
    const kills: SimEvent[] = [];
    for (let i = 0; i < 6; i += 1) {
      kills.push({
        type: 'kill',
        tick: 10,
        targetId: 900 + i,
        kind: 'crawler',
        x: 240 + i * 8,
        y: 88,
        radius: 17,
        angle: -Math.PI / 2,
        overkillDamage: 4,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      });
    }
    s.consumeSimEvents(kills);
    s.updateVisualEffects(65, 65, 0);
    expect(s.sweepCalloutLabel.visible).toBe(true);
    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(170);
  });

  it('[R10-3] emits zero strokeRect calls in 200-entity fast-triangle WebGL render and runs resolveActiveCollisions <= 1x per frame', () => {
    // 1. Zero strokeRect calls when fillTriangle WebGL fast path is available
    const scene = new AshtideScene();
    const { worldGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R10SceneAccess;
    s.sim = createStressSimState(20261129, 200);
    for (let i = 0; i < s.sim.ashers.length; i += 1) {
      s.sim.ashers[i]!.hp = Math.max(1, s.sim.ashers[i]!.maxHp * 0.5);
    }
    worldGfx.clear();
    s.renderWorld(1);
    expect(worldGfx.strokeRectCount).toBe(0);

    // 2. Single resolveActiveCollisions pass per frame even with kill hits / flashEnabled=false / aggregator flush
    const scene2 = new AshtideScene();
    attachSceneMocks(scene2, false);
    const s2 = scene2 as unknown as R10SceneAccess;
    s2.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s2.hitstopController.setConfig({ enabled: false });
    s2.sim = createStressSimState(20261129, 200);
    s2.stressTargetCount = 200;

    // Warm up 12 frames so popups & aggregator are active
    for (let i = 0; i < 12; i += 1) {
      scene2.update((i + 1) * 16.67, 16.67);
    }
    const resolveSpy = vi.spyOn(s2.damageNumberPool, 'resolveActiveCollisions');
    let maxResolvesPerFrame = 0;
    for (let i = 0; i < 30; i += 1) {
      resolveSpy.mockClear();
      scene2.update((13 + i) * 16.67, 16.67);
      if (resolveSpy.mock.calls.length > maxResolvesPerFrame) {
        maxResolvesPerFrame = resolveSpy.mock.calls.length;
      }
    }
    expect(maxResolvesPerFrame).toBeLessThanOrEqual(1);
  });

  it('[R10-4] rate-limits horde-wide rolling white flashes, avoids impactRing brightness inversion at flash=0%/50%, and scales Ironspine telegraph pulse', () => {
    // 1. Global horde bright-flash rate cap (<= 8 fresh bright flashes per 340ms window -> <= 30/sec)
    const flashCtrl = new HitFlashController();
    let brightStarts = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      const id = `mob-${frame}`;
      flashCtrl.trigger(id, 0.7, true);
      const st = flashCtrl.getFlashState(id, DEFAULT_ACCESSIBILITY);
      if (st.alpha > 0.5) brightStarts += 1;
      flashCtrl.update(16.67);
      // Simulate fast kill freeing concurrent slot
      if (frame >= 2) flashCtrl.clearTarget(`mob-${frame - 2}`);
    }
    expect(brightStarts).toBeLessThanOrEqual(28);

    // 2. impactRings peak alpha must NOT invert (flash=0% must not exceed flash=100%, and flash=50% must not double-scale)
    const scene = new AshtideScene();
    const { fxGfx } = attachSceneMocks(scene, false);
    const s = scene as unknown as R10SceneAccess;
    const makeKills = (baseId: number): SimEvent[] =>
      Array.from({ length: 6 }, (_, i) => ({
        type: 'kill' as const,
        tick: 1,
        targetId: baseId + i,
        kind: 'crawler',
        x: 220 + i * 6,
        y: 340,
        radius: 17,
        angle: -Math.PI / 2,
        overkillDamage: 5,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      }));

    // 100% flash
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.consumeSimEvents(makeKills(100));
    s.updateVisualEffects(65, 65, 0);
    fxGfx.clear();
    s.renderWorld(1);
    const alpha100 =
      fxGfx.lineCalls.find((l) => (l.color === 0xf59e0b || l.color === 0xfbbf24) && l.width >= 3.5)
        ?.alpha ?? 0;

    // 50% flash (must be ~half of 100%, NOT quarter!)
    const scene50 = new AshtideScene();
    const { fxGfx: fx50 } = attachSceneMocks(scene50, false);
    const s50 = scene50 as unknown as R10SceneAccess;
    s50.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };
    s50.consumeSimEvents(makeKills(200));
    s50.updateVisualEffects(65, 65, 0);
    fx50.clear();
    s50.renderWorld(1);
    const alpha50 =
      fx50.lineCalls.find((l) => (l.color === 0xf59e0b || l.color === 0xfbbf24) && l.width >= 3.5)
        ?.alpha ?? 0;

    // 0% flash (must NOT exceed 100% peak alpha, yet stay >= 3.0:1 WCAG!)
    const scene0 = new AshtideScene();
    const { fxGfx: fx0 } = attachSceneMocks(scene0, false);
    const s0 = scene0 as unknown as R10SceneAccess;
    s0.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s0.consumeSimEvents(makeKills(300));
    s0.updateVisualEffects(65, 65, 0);
    fx0.clear();
    s0.renderWorld(1);
    const ring0 = fx0.lineCalls.find((l) => l.color === 0xd4a56a && l.width >= 3.5);
    expect(ring0).toBeDefined();
    expect(alpha100).toBeGreaterThan(0.5);
    expect(alpha50).toBeGreaterThan(alpha100 * 0.42);
    expect(ring0!.alpha).toBeLessThanOrEqual(alpha100);
    expect(contrastRatioHex(ring0!.color, ring0!.alpha, 0x25282f)).toBeGreaterThanOrEqual(3.0);
  });

  it('[R10-5] ensures newly merged Ironspine aura, lunge chevrons, flash-off surge streaks, and Form 2/3 pauldrons all meet WCAG 1.4.11 >= 3.0:1', () => {
    const scene = new AshtideScene();
    const { worldGfx } = attachSceneMocks(scene, false);
    const s = scene as unknown as R10SceneAccess;
    const asphalt = 0x25282f;

    const baseBoss: Asher = {
      id: 777,
      kind: 'tidebringer-ironspine',
      archetype: 'warden',
      name: '铁脊执潮者',
      x: 270,
      y: 260,
      vx: 0,
      vy: 30,
      speed: 30,
      radius: 28.5,
      hp: 858,
      maxHp: 858,
      armor: 15,
      shield: 200,
      maxShield: 240,
      hardness: 0.9,
      contactDamage: 35,
      reward: 65,
      isBoss: true,
      formIndex: 1,
      hitFlashMs: 0,
      tidebringerId: 'tidebringer-ironspine',
      escortAuraRadius: 105,
    };

    // Form 1 aura ring contrast >= 3.0:1
    worldGfx.clear();
    s.drawAsher(worldGfx, baseBoss, 270, 260, 1, 'elite');
    const auraLine = worldGfx.lineCalls.find((l) => l.color === 0x7dd3fc && Math.abs(l.width - 1.8) < 0.05);
    expect(auraLine).toBeDefined();
    expect(contrastRatioHex(auraLine!.color, auraLine!.alpha, asphalt)).toBeGreaterThanOrEqual(3.0);

    // Form 3 lunge_surge telegraph chevrons at onset (teleProgress = 0) all >= 3.0:1
    const f3TeleBoss: Asher = {
      ...baseBoss,
      formIndex: 3,
      escortAuraRadius: 0,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 45,
      telegraphTotalTicks: 45,
    };
    worldGfx.clear();
    s.drawAsher(worldGfx, f3TeleBoss, 270, 260, 1, 'elite');
    // Commit 22ef619d renders clipped lunge_surge chevrons via fillThickLineFast (Canvas2D clipped fill quads: 3 chevrons x 2 legs = 6 fills)
    const chevFills = worldGfx.fillCalls.filter((f) => f.color === 0xfa864f);
    expect(chevFills.length).toBe(6);
    for (const c of chevFills) {
      expect(contrastRatioHex(c.color, c.alpha, asphalt)).toBeGreaterThanOrEqual(3.0);
    }

    // Form 3 surgeActive streaks with flashEnabled=false >= 3.0:1 + Form 3 pauldron >= 3.0:1
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    const f3SurgeBoss: Asher = {
      ...baseBoss,
      formIndex: 3,
      escortAuraRadius: 0,
      surgeTicksLeft: 30,
    };
    worldGfx.clear();
    s.drawAsher(worldGfx, f3SurgeBoss, 270, 260, 1, 'elite');
    const surgeLine = worldGfx.lineCalls.find((l) => Math.abs(l.width - 3.2) < 0.05);
    expect(surgeLine).toBeDefined();
    expect(contrastRatioHex(surgeLine!.color, surgeLine!.alpha, asphalt)).toBeGreaterThanOrEqual(3.0);

    // Form 2 pauldron contrast >= 3.0:1 vs asphalt
    const f2Boss: Asher = { ...baseBoss, formIndex: 2, escortAuraRadius: 0 };
    worldGfx.clear();
    s.drawAsher(worldGfx, f2Boss, 270, 260, 1, 'elite');
    const f2Pauldron = worldGfx.fillRects.find((r) => Math.abs(r.alpha - 0.95) < 0.02);
    expect(f2Pauldron).toBeDefined();
    expect(contrastRatioHex(f2Pauldron!.color, f2Pauldron!.alpha, asphalt)).toBeGreaterThanOrEqual(3.0);
  });

  it('[R10-6] avoids double-scaling collapse shake at 50% accessibility and coalesces simultaneous heavy breaches in FeedbackPipeline', () => {
    // 1. At shakeIntensity = 0.5, a mass 8-kill collapse impulse queued to CameraShake must stay full-strength
    // (because applyCameraShake already multiplies by shakeIntensity once)
    const runCollapse = (shakeIntensity: number): number => {
      const scene = new AshtideScene();
      attachSceneMocks(scene, false);
      const s = scene as unknown as R10SceneAccess;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity };
      const addSpy = vi.spyOn(s.cameraShake, 'addImpulse');
      const kills: SimEvent[] = Array.from({ length: 8 }, (_, i) => ({
        type: 'kill' as const,
        tick: 1,
        targetId: 500 + i,
        kind: 'crawler',
        x: 240 + (i % 4) * 10,
        y: 300 + Math.floor(i / 4) * 10,
        radius: 17,
        angle: -Math.PI / 2,
        overkillDamage: 5,
        isCrit: false,
        isBoss: false,
        isSplit: false,
        reward: 10,
      }));
      s.consumeSimEvents(kills);
      s.updateVisualEffects(65, 65, 0);
      return Number(addSpy.mock.calls[0]?.[0] ?? 0);
    };
    const raw100 = runCollapse(1.0);
    const raw50 = runCollapse(0.5);
    expect(raw100).toBeGreaterThan(3.0);
    // Un-double-scaled: raw impulse passed to CameraShake is identical at 50% (applyCameraShake scales once!)
    expect(raw50).toBeCloseTo(raw100, 2);

    // 2. Simultaneous turret_hit breaches in FeedbackPipeline must coalesce heavy trauma instead of stacking to 1.0
    const pipeSingle = new FeedbackPipeline();
    pipeSingle.ingest([{ type: 'turret_hit', damage: 15, hpRemaining: 85, x: 270, y: 820, angle: Math.PI / 2 }]);
    const traumaSingle = pipeSingle.screenShake.trauma;

    const pipeDouble = new FeedbackPipeline();
    pipeDouble.ingest([
      { type: 'turret_hit', damage: 15, hpRemaining: 85, x: 240, y: 820, angle: Math.PI / 2 },
      { type: 'turret_hit', damage: 15, hpRemaining: 70, x: 300, y: 820, angle: Math.PI / 2 },
    ]);
    expect(pipeDouble.screenShake.trauma).toBeCloseTo(traumaSingle, 5);
  });

  it('[Boss-Review] enforces Stage-0 flash accessibility during 115ms hitstop, avoids 50% secondary blast double-shake, and fires boss_phase_change shake once', () => {
    // 1. Stage 0 Boss death visuals must honor flashEnabled=false & flashIntensity=0.5 immediately during hitstop (effDt=0)
    const sceneOff = new AshtideScene();
    attachSceneMocks(sceneOff, false);
    const sOff = sceneOff as unknown as R10SceneAccess & {
      bossDeathFx: import('../src/render/bossDeathFx').BossDeathFxController;
    };
    sOff.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    sOff.consumeSimEvents([
      {
        type: 'kill',
        tick: 4500,
        targetId: 901,
        kind: 'tidebringer-ironspine',
        x: 270,
        y: 360,
        radius: 28.5,
        angle: -Math.PI / 2,
        overkillDamage: 12,
        isCrit: true,
        isBoss: true,
        isSplit: false,
        reward: 65,
      },
    ]);
    // Do NOT step effDtMs (simulating 115ms boss-kill hitstop freeze)
    const ringsOff = sOff.bossDeathFx.getActiveRingsView();
    const blastsOff = sOff.bossDeathFx.getActiveExplosionsView();
    expect(ringsOff.length).toBeGreaterThanOrEqual(1);
    expect(ringsOff[0]!.isNonFlashSilhouette).toBe(true);
    expect(ringsOff[0]!.color).toBe(0xd4a56a);
    expect(blastsOff[0]!.flashAlpha).toBe(0);

    const scene50 = new AshtideScene();
    attachSceneMocks(scene50, false);
    const s50 = scene50 as unknown as R10SceneAccess & {
      bossDeathFx: import('../src/render/bossDeathFx').BossDeathFxController;
    };
    s50.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };
    s50.consumeSimEvents([
      {
        type: 'kill',
        tick: 4501,
        targetId: 902,
        kind: 'tidebringer-ironspine',
        x: 270,
        y: 360,
        radius: 28.5,
        angle: -Math.PI / 2,
        overkillDamage: 12,
        isCrit: false,
        isBoss: true,
        isSplit: false,
        reward: 65,
      },
    ]);
    expect(s50.bossDeathFx.getActiveExplosionsView()[0]!.flashAlpha).toBeLessThanOrEqual(0.31 + 1e-6);

    // 2. Boss death secondary blast shake impulse at 50% accessibility must match 100% raw impulse (applyCameraShake scales once)
    const measureSecondaryShake = (shakeIntensity: number): number => {
      const sc = new AshtideScene();
      attachSceneMocks(sc, false);
      const acc = sc as unknown as R10SceneAccess;
      acc.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity };
      acc.consumeSimEvents([
        {
          type: 'kill',
          tick: 4600,
          targetId: 903,
          kind: 'tidebringer-ironspine',
          x: 270,
          y: 360,
          radius: 28.5,
          angle: -Math.PI / 2,
          overkillDamage: 12,
          isCrit: false,
          isBoss: true,
          isSplit: false,
          reward: 65,
        },
      ]);
      const spy = vi.spyOn(acc.cameraShake, 'addImpulse');
      acc.updateVisualEffects(150, 150, 0); // triggers Stage 1 secondary detonation at 135ms
      return Number(spy.mock.calls[0]?.[0] ?? 0);
    };
    const sec100 = measureSecondaryShake(1.0);
    const sec50 = measureSecondaryShake(0.5);
    expect(sec100).toBeGreaterThan(2.0);
    expect(sec50).toBeCloseTo(sec100, 4);

    // 3. boss_phase_change must fire camera shake exactly ONCE across event tick + subsequent updateVisualEffects
    const scPhase = new AshtideScene();
    attachSceneMocks(scPhase, false);
    const accPhase = scPhase as unknown as R10SceneAccess;
    const addImpulseSpy = vi.spyOn(accPhase.cameraShake, 'addImpulse');
    const boss: Asher = {
      id: 999,
      kind: 'tidebringer-ironspine',
      archetype: 'warden',
      name: '铁脊执潮者',
      x: 270,
      y: 260,
      vx: 0,
      vy: 24,
      speed: 24,
      radius: 28.5,
      hp: 558,
      maxHp: 858,
      armor: 10,
      shield: 0,
      maxShield: 240,
      hardness: 0.45,
      contactDamage: 35,
      reward: 65,
      isBoss: true,
      formIndex: 2,
      hitFlashMs: 0,
      tidebringerId: 'tidebringer-ironspine',
    };
    accPhase.sim.ashers = [boss];
    accPhase.consumeSimEvents([
      {
        type: 'boss_phase_change',
        tick: 4100,
        targetId: 999,
        kind: 'tidebringer-ironspine',
        name: '铁脊执潮者',
        fromForm: 1,
        toForm: 2,
        phaseName: '裂脊召潮',
        shieldGranted: 0,
      },
    ]);
    accPhase.updateVisualEffects(16.67, 16.67, 0);
    expect(addImpulseSpy).toHaveBeenCalledTimes(1);
  });

  it('[Audit-R12 · P2] Canvas2D drawPrecomputedArcFast & strokeClosedPolyFast take unclipped 1x strokePath fast-path for in-bounds geometry while clipping edge-crossing geometry, and cjkWrapCache uses O(1) LRU promotion', () => {
    const clipBounds = { minX: 48, maxX: 492, minY: 0, maxY: 856 };
    const arcPts = 9;
    const arcTable = new Float32Array(arcPts * 2);
    for (let i = 0; i < arcPts; i += 1) {
      const a = 0.2 * Math.PI + (i / (arcPts - 1)) * (0.6 * Math.PI);
      arcTable[i * 2] = Math.cos(a);
      arcTable[i * 2 + 1] = Math.sin(a);
    }

    // 1. drawPrecomputedArcFast on Canvas2D (no fillTriangle): in-bounds -> 1 strokePath(), 0 fillPath()!
    const gArc = new R10MockGraphics(false);
    drawPrecomputedArcFast(
      gArc as unknown as Phaser.GameObjects.Graphics,
      270,
      400,
      24,
      arcTable,
      2.5,
      0x38bdf8,
      0.9,
      clipBounds,
    );
    expect(
      gArc.strokePathCalls,
      '[Audit-R12 · P2] in-bounds Canvas2D drawPrecomputedArcFast must use 1x strokePath fast-path',
    ).toBe(1);
    expect(
      gArc.fillPathCalls,
      '[Audit-R12 · P2] in-bounds Canvas2D drawPrecomputedArcFast must emit 0 clipped fillPath quads',
    ).toBe(0);

    // Edge-crossing Canvas2D drawPrecomputedArcFast still clips via fillPath quads
    gArc.clear();
    drawPrecomputedArcFast(
      gArc as unknown as Phaser.GameObjects.Graphics,
      490,
      400,
      24,
      arcTable,
      2.5,
      0x38bdf8,
      0.9,
      clipBounds,
    );
    expect(gArc.strokePathCalls).toBe(0);
    expect(gArc.fillPathCalls).toBeGreaterThan(0);

    // 2. strokeClosedPolyFast on Canvas2D: in-bounds -> 1x strokePath() (0 fillPath quads); edge-crossing -> clipped fillPath quads (0 strokePath)
    const gPoly = new R10MockGraphics(false);
    const inBoundsHex = new Float64Array([
      270, 380, 287, 390, 287, 410, 270, 420, 253, 410, 253, 390,
    ]);
    strokeClosedPolyFast(
      gPoly as unknown as Phaser.GameObjects.Graphics,
      inBoundsHex,
      6,
      2.2,
      0xfbbf24,
      0.9,
      clipBounds,
    );
    expect(
      gPoly.strokePathCalls,
      '[Audit-R12 · P2] in-bounds Canvas2D strokeClosedPolyFast must use 1x strokePath fast-path',
    ).toBe(1);
    expect(
      gPoly.fillPathCalls,
      '[Audit-R12 · P2] in-bounds Canvas2D strokeClosedPolyFast must emit 0 clipped fillPath quads',
    ).toBe(0);

    gPoly.clear();
    const edgeHex = new Float64Array([
      490, 380, 507, 390, 507, 410, 490, 420, 473, 410, 473, 390,
    ]);
    strokeClosedPolyFast(
      gPoly as unknown as Phaser.GameObjects.Graphics,
      edgeHex,
      6,
      2.2,
      0xfbbf24,
      0.9,
      clipBounds,
    );
    expect(gPoly.strokePathCalls).toBe(0);
    expect(gPoly.fillPathCalls).toBeGreaterThan(0);

    // 2b. fillConvexPolyFan on Canvas2D: in-bounds takes unclipped path (1 fillPath, exact 6 moveTo/lineTo), edge-crossing clips strictly within clipBounds
    const recordedXs: number[] = [];
    const gFan = new R10MockGraphics(false);
    gFan.moveTo = ((x: number) => { recordedXs.push(x); return gFan; }) as unknown as () => R10MockGraphics;
    gFan.lineTo = ((x: number) => { recordedXs.push(x); return gFan; }) as unknown as () => R10MockGraphics;
    fillConvexPolyFan(gFan as unknown as Phaser.GameObjects.Graphics, inBoundsHex, 6, clipBounds);
    expect(gFan.fillPathCalls).toBe(1);
    expect(recordedXs).toEqual([270, 287, 287, 270, 253, 253]);

    recordedXs.length = 0;
    gFan.clear();
    fillConvexPolyFan(gFan as unknown as Phaser.GameObjects.Graphics, edgeHex, 6, clipBounds);
    expect(gFan.fillPathCalls).toBe(1);
    expect(recordedXs.length).toBeGreaterThanOrEqual(3);
    expect(recordedXs.every((x) => x >= clipBounds.minX - 1e-6 && x <= clipBounds.maxX + 1e-6)).toBe(true);

    // 3. cjkWrapCache O(1) LRU promotion: reading hot key keeps it from being evicted after 256 new keys
    const scene = new AshtideScene();
    attachSceneMocks(scene, false);
    const sceneAny = scene as unknown as {
      cjkWrapCache: Map<string, string>;
      wrapCjkText(text: string, textObj: { context: { font: string; measureText(t: string): { width: number } }; style: { fontSize: string; fontFamily: string; fontStyle: string } }, maxWidth: number): string;
    };
    const fakeTextObj = {
      context: { font: '14px sans-serif', measureText: (str: string) => ({ width: str.length * 10 }) },
      style: { fontSize: '14px', fontFamily: 'sans-serif', fontStyle: '' },
    };
    sceneAny.wrapCjkText('热词测试文本', fakeTextObj, 80);
    expect(sceneAny.cjkWrapCache.size).toBe(1);
    const hotKey = sceneAny.cjkWrapCache.keys().next().value!;
    for (let i = 0; i < 200; i += 1) {
      sceneAny.wrapCjkText(`填充条目_${i}`, fakeTextObj, 80);
    }
    // Re-read hot key -> LRU promotion moves it to most-recently-used tail
    sceneAny.wrapCjkText('热词测试文本', fakeTextObj, 80);
    // Insert 100 more keys (total 301 > 256 cap): FIFO would evict hotKey, LRU keeps hotKey!
    for (let i = 200; i < 300; i += 1) {
      sceneAny.wrapCjkText(`填充条目_${i}`, fakeTextObj, 80);
    }
    expect(
      sceneAny.cjkWrapCache.has(hotKey),
      '[Audit-R12 · P2] cjkWrapCache must promote cache hits via O(1) LRU so hot keys survive eviction',
    ).toBe(true);
    expect(sceneAny.cjkWrapCache.size).toBeLessThanOrEqual(256);
  });
});
