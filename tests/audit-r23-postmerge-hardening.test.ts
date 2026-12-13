import { describe, expect, it, vi } from 'vitest';
import {
  drawRingFast,
  fillClippedStyledQuadCanvas2D,
  fillClippedStyledTriangleCanvas2D,
  fillClippedStyledTriangleWebGL,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals.ts';
import {
  drawMiteredPolylineFast,
  strokePolyArc,
  strokePolyRing,
  type ProceduralGraphicsLike,
} from '../src/render/cardFaceVisuals.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import { TURRET_X } from '../src/sim/constants.ts';

vi.mock('phaser', () => {
  class MockScene {
    add: unknown;
    cameras: unknown;
    events: unknown;
    input: unknown;
    scale: unknown;
    textures: unknown;
    time: unknown;
    constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Math: {
        Clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
      },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32,
            P: 80,
            R: 82,
            M: 77,
            V: 86,
            B: 66,
            Q: 81,
            E: 69,
            H: 72,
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
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
    Scene: MockScene,
  };
});

import { AshtideScene, fillPolyDisk, strokeClosedPolyFast } from '../src/game/AshtideScene.ts';

class DualSpy {
  fillStyles = 0;
  lineStyles = 0;
  triCount = 0;
  polyCount = 0;
  strokeCount = 0;
  nonFiniteArgs = 0;
  maxLineWidth = 0;
  fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  constructor(mode: 'webgl' | 'canvas2d') {
    if (mode === 'webgl') {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        for (const v of [x0, y0, x1, y1, x2, y2]) {
          if (!Number.isFinite(v)) this.nonFiniteArgs += 1;
        }
        this.triCount += 1;
        return this;
      };
    }
  }

  clear() {
    return this;
  }
  setDepth() {
    return this;
  }
  setScrollFactor() {
    return this;
  }
  setVisible() {
    return this;
  }
  setAlpha() {
    return this;
  }
  generateTexture() {
    return this;
  }
  destroy() {}
  fillStyle(color: number, alpha = 1) {
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) this.nonFiniteArgs += 1;
    this.fillStyles += 1;
    return this;
  }
  lineStyle(width: number, color: number, alpha = 1) {
    if (!Number.isFinite(width) || !Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteArgs += 1;
    }
    if (Number.isFinite(width) && width > this.maxLineWidth) this.maxLineWidth = width;
    this.lineStyles += 1;
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number) {
    for (const v of [x, y, w, h]) {
      if (!Number.isFinite(v)) this.nonFiniteArgs += 1;
    }
    return this;
  }
  strokeRect(x: number, y: number, w: number, h: number) {
    for (const v of [x, y, w, h]) {
      if (!Number.isFinite(v)) this.nonFiniteArgs += 1;
    }
    this.strokeCount += 1;
    return this;
  }
  beginPath() {
    return this;
  }
  moveTo(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) this.nonFiniteArgs += 1;
    return this;
  }
  lineTo(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) this.nonFiniteArgs += 1;
    return this;
  }
  closePath() {
    return this;
  }
  fillPath() {
    this.polyCount += 1;
    return this;
  }
  strokePath() {
    this.strokeCount += 1;
    return this;
  }
}

function makeFakeText() {
  return {
    text: '',
    visible: true,
    x: 0,
    y: 0,
    width: 48,
    height: 16,
    style: { color: '#ffffff', stroke: '#000000' },
    setOrigin() { return this; },
    setDepth() { return this; },
    setScrollFactor() { return this; },
    setVisible(v: boolean) { this.visible = v; return this; },
    setPosition(x: number, y: number) { this.x = x; this.y = y; return this; },
    setText(t: string) { this.text = t; return this; },
    setColor(c: string) { this.style.color = c; return this; },
    setAlpha() { return this; },
    setScale() { return this; },
    setFontSize() { return this; },
    setStyle() { return this; },
    setStroke() { return this; },
    setShadow() { return this; },
    setWordWrapWidth() { return this; },
    setAlign() { return this; },
    setInteractive() { return this; },
    disableInteractive() { return this; },
    on() { return this; },
    destroy() {},
    getBounds() { return { x: this.x, y: this.y, width: this.width, height: this.height }; },
  };
}

function createSceneHarness() {
  const scene = new AshtideScene();
  const s = scene as unknown as Record<string, unknown>;
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  s.events = {
    on: (ev: string, fn: (...args: unknown[]) => void) => {
      const list = listeners.get(ev) ?? [];
      list.push(fn);
      listeners.set(ev, list);
    },
    off: () => {},
    emit: (ev: string, ...args: unknown[]) => {
      for (const fn of listeners.get(ev) ?? []) fn(...args);
    },
  };
  s.textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
  s.scale = { width: 540, height: 960, on: () => {}, off: () => {} };
  s.cameras = {
    main: {
      scrollX: 0,
      scrollY: 0,
      setScroll: () => {},
      setBackgroundColor: () => {},
      setViewport: () => {},
      setOrigin: () => {},
      setZoom: () => {},
      setRotation: () => {},
    },
  };
  s.input = {
    keyboard: { addKey: () => ({ isDown: false, on: () => {}, off: () => {} }), on: () => {}, off: () => {} },
    mouse: { disableContextMenu: () => {} },
    on: () => {},
    off: () => {},
    activePointer: {
      x: TURRET_X,
      y: 300,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    },
    setDefaultCursor: () => {},
  };
  s.add = {
    graphics: () => new DualSpy('webgl'),
    text: () => makeFakeText(),
    image: () => ({
      setOrigin() { return this; },
      setDepth() { return this; },
      setScrollFactor() { return this; },
      setVisible() { return this; },
      setPosition() { return this; },
      setAlpha() { return this; },
      setScale() { return this; },
      setTexture() { return this; },
      setDisplaySize() { return this; },
      destroy() {},
    }),
    container: () => ({ setDepth() { return this; }, setVisible() { return this; }, add() { return this; }, destroy() {} }),
    rectangle: () => ({ setDepth() { return this; }, setVisible() { return this; }, setInteractive() { return this; }, on() { return this; }, destroy() {} }),
  };
  s.time = { delayedCall: () => ({ remove() {} }) };
  (scene as unknown as { create(): void }).create();
  return { scene, s };
}

describe('Audit R23 — Post-Merge Hardening Findings (#1..#4) Repro & Closure', () => {
  it('[P1 #1] ashlingVisuals drawRingFast, fillClippedStyledTriangleWebGL/Canvas2D & clipScratchPoly4Edges fail closed on huge radii, NaN vertices, and null/partial Graphics', () => {
    const unit4 = new Float32Array([1, 0, 0, 1, -1, 0, 0, -1]);
    const unit3 = new Float32Array([1, 0, 0.70710677, -0.70710677, 0, -1]);

    // 1A. Unclipped huge r / width -> outerR = Infinity -> must emit 0 draws & 0 fillStyle on WebGL and Canvas2D
    const wglUnclipped = new DualSpy('webgl');
    const c2dUnclipped = new DualSpy('canvas2d');
    expect(
      drawRingFast(
        wglUnclipped as unknown as AshlingVisualGraphicsLike,
        100,
        100,
        1.5e308,
        unit4,
        1e308,
        0xffffff,
        1,
      ),
    ).toBe(false);
    expect(
      drawRingFast(
        c2dUnclipped as unknown as AshlingVisualGraphicsLike,
        100,
        100,
        1.5e308,
        unit4,
        1e308,
        0xffffff,
        1,
      ),
    ).toBe(false);
    expect(wglUnclipped.fillStyles + wglUnclipped.triCount + wglUnclipped.nonFiniteArgs).toBe(0);
    expect(c2dUnclipped.fillStyles + c2dUnclipped.polyCount + c2dUnclipped.nonFiniteArgs).toBe(0);

    // 1B. Clipped huge negative cx + huge r/width -> fail-open NaN chain in clipScratchPoly4Edges must be blocked
    const wglClipped = new DualSpy('webgl');
    expect(
      drawRingFast(
        wglClipped as unknown as AshlingVisualGraphicsLike,
        -1e308,
        100,
        1.5e308,
        unit3,
        1e308,
        0xffffff,
        1,
        { minX: 0, maxX: 540, minY: 0, maxY: 960 },
      ),
    ).toBe(false);
    expect(wglClipped.fillStyles + wglClipped.triCount + wglClipped.nonFiniteArgs).toBe(0);

    // 1C. Direct fillClippedStyledTriangleWebGL with NaN vertex or null Graphics must fail closed without throwing
    const wglNan = new DualSpy('webgl');
    expect(
      fillClippedStyledTriangleWebGL(
        wglNan as unknown as AshlingVisualGraphicsLike & {
          fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): unknown;
        },
        0,
        0,
        100,
        0,
        50,
        Number.NaN,
        0,
        540,
        0,
        960,
        0xffffff,
        1,
        false,
      ),
    ).toBe(false);
    expect(wglNan.fillStyles + wglNan.triCount + wglNan.nonFiniteArgs).toBe(0);

    expect(() =>
      fillClippedStyledTriangleWebGL(
        null as unknown as AshlingVisualGraphicsLike & {
          fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): unknown;
        },
        10,
        10,
        20,
        10,
        15,
        20,
        0,
        100,
        0,
        100,
        0xffffff,
        1,
        false,
      ),
    ).not.toThrow();

    // 1D. Partial Canvas2D Graphics missing beginPath/moveTo/lineTo must not throw in fillClippedStyledTriangleCanvas2D
    const partialGfx = { fillStyle() {} } as unknown as AshlingVisualGraphicsLike;
    expect(() =>
      fillClippedStyledTriangleCanvas2D(
        partialGfx,
        10,
        10,
        20,
        10,
        15,
        20,
        0,
        100,
        0,
        100,
        0xffffff,
        1,
        false,
      ),
    ).not.toThrow();
    expect(
      fillClippedStyledTriangleCanvas2D(
        partialGfx,
        10,
        10,
        20,
        10,
        15,
        20,
        0,
        100,
        0,
        100,
        0xffffff,
        1,
        false,
      ),
    ).toBe(false);
  });

  it('[P2 #2] ashlingVisuals shifted-origin polygonArea2 avoids near-1e6 cancellation and in-bounds collinear shapes emit 0 orphan fillStyle', () => {
    const eps = 2 ** -14;
    const x0 = 999_900;
    const y0 = 999_900 - eps;
    const x1 = 999_902;
    const y1 = 999_902 + eps;
    const x2 = 999_904;
    const y2 = 999_904 + 3 * eps;

    // 2A. Exact collinear triangle near 1e6 clipped at minX=999901 (catastrophic cancellation in unshifted polygonArea2)
    const wglClip = new DualSpy('webgl');
    const c2dClip = new DualSpy('canvas2d');
    expect(
      fillClippedStyledTriangleWebGL(
        wglClip as unknown as AshlingVisualGraphicsLike & {
          fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): unknown;
        },
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        999_901,
        999_905,
        999_900,
        999_905,
        0xffffff,
        1,
        false,
      ),
    ).toBe(false);
    expect(wglClip.fillStyles + wglClip.triCount).toBe(0);

    expect(
      fillClippedStyledTriangleCanvas2D(
        c2dClip as unknown as AshlingVisualGraphicsLike,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        999_901,
        999_905,
        999_900,
        999_905,
        0xffffff,
        1,
        false,
      ),
    ).toBe(false);
    expect(c2dClip.fillStyles + c2dClip.polyCount).toBe(0);

    // 2B. Strictly in-bounds zero-area collinear triangle & quad emit 0 orphan fillStyle & 0 draws
    const wglIn = new DualSpy('webgl');
    const c2dTriIn = new DualSpy('canvas2d');
    const c2dQuadIn = new DualSpy('canvas2d');
    expect(
      fillClippedStyledTriangleWebGL(
        wglIn as unknown as AshlingVisualGraphicsLike & {
          fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): unknown;
        },
        10,
        10,
        20,
        20,
        30,
        30,
        0,
        100,
        0,
        100,
        0xffffff,
        1,
        false,
      ),
    ).toBe(false);
    expect(wglIn.fillStyles + wglIn.triCount).toBe(0);

    expect(
      fillClippedStyledTriangleCanvas2D(
        c2dTriIn as unknown as AshlingVisualGraphicsLike,
        10,
        10,
        20,
        20,
        30,
        30,
        0,
        100,
        0,
        100,
        0xffffff,
        1,
        false,
      ),
    ).toBe(false);
    expect(c2dTriIn.fillStyles + c2dTriIn.polyCount).toBe(0);

    expect(
      fillClippedStyledQuadCanvas2D(
        c2dQuadIn as unknown as AshlingVisualGraphicsLike,
        10,
        10,
        20,
        20,
        30,
        30,
        40,
        40,
        0,
        100,
        0,
        100,
        0xffffff,
        1,
        false,
      ),
    ).toBe(false);
    expect(c2dQuadIn.fillStyles + c2dQuadIn.polyCount).toBe(0);
  });

  it('[P2 #3] AshtideScene partial Canvas2D Graphics missing lineStyle/strokePath/strokeRect never throws on reticle overlays, sightline, blastBands, or HUD borders', () => {
    const { s } = createSceneHarness();
    const sAny = s as Record<string, unknown>;
    const sim = sAny.sim as {
      phase: string;
      turret: { overheated: boolean; heat: number; overheatCooldownTicks: number };
    };
    sim.phase = 'combat';
    sim.turret.overheated = false;
    sAny.armoryOpen = false;
    sAny.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    const minimalPartialGfx = {
      clear() { return this; },
      fillStyle() { return this; },
      fillRect() { return this; },
      setDepth() { return this; },
      setScrollFactor() { return this; },
      setVisible() { return this; },
      setAlpha() { return this; },
      // Intentionally omits lineStyle, beginPath, moveTo, lineTo, strokePath, strokeRect, fillTriangle
    };

    // Arm ALL 4 Canvas2D reticle overlay branches + blastBands + sightline + HUD breach/overheat borders
    sAny.reticleThrottleShiftMs = 120;
    sAny.reticleThrottleShiftDir = 1;
    sAny.pointerDownRight = true;
    sAny.manualCoolEngageMs = 80;
    sAny.reticleCounterplayBreakMs = 120;
    sAny.reticleCounterplayBreakKind = 1;
    sAny.reticleCounterplayBreakCooldownMs = 0;
    sAny.overheatUnlockReticleMs = 140;
    sAny.breachFlashMs = 150;
    sAny.breachFlashTotalMs = 300;
    sAny.breachFlashPeakScale = 1;
    const blastBands = sAny.blastBands as Array<Record<string, unknown>>;
    blastBands.push({
      active: true,
      leftX: 70,
      rightX: 470,
      startY: 500,
      endY: 200,
      elapsedMs: 40,
      lifeMs: 240,
      bright: true,
    });

    // Sanity proof: with full Canvas2D spies, all armed branches are genuinely live and emit strokes
    const fullWorldC2d = new DualSpy('canvas2d');
    const fullFxC2d = new DualSpy('canvas2d');
    const fullHudC2d = new DualSpy('canvas2d');
    sAny.worldGfx = fullWorldC2d;
    sAny.fxGfx = fullFxC2d;
    sAny.hudGfx = fullHudC2d;
    (sAny.renderWorld as (a: number) => void)(1);
    expect(sAny.reticleCounterplayBreakVisualActive).toBe(true);
    expect(fullWorldC2d.strokeCount).toBeGreaterThan(0);
    expect(fullFxC2d.strokeCount).toBeGreaterThan(0);
    sim.turret.overheated = true;
    (sAny.renderHud as () => void)();
    expect(fullHudC2d.strokeCount).toBeGreaterThan(0);

    // Now swap to partial Canvas2D Graphics missing all stroke/path methods -> must never throw
    // Include redline heat (80/100) + inRedlineZone=true so drawTurret hasRedlineGlowArc Canvas2D fallback is actively exercised (#R2-1)
    sim.turret.overheated = false;
    sim.turret.heat = 80;
    (sim.turret as { inRedlineZone?: boolean }).inRedlineZone = true;
    const redlineSample = (
      sAny.sampleThrottleRedlineState as () => { inRedlineZone: boolean; redlineGlowAlpha: number }
    )();
    expect(redlineSample.inRedlineZone).toBe(true);
    expect(redlineSample.redlineGlowAlpha).toBeGreaterThan(0.01);
    sAny.worldGfx = minimalPartialGfx;
    sAny.fxGfx = minimalPartialGfx;
    sAny.hudGfx = minimalPartialGfx;

    expect(() => (sAny.renderWorld as (a: number) => void)(1)).not.toThrow();

    // Exercise drawPrecomputedSweepArcFast full-circle frac=1 on Canvas2D Graphics without closePath (#R2-2)
    const strokeNoCloseGfx = {
      clear() { return this; },
      fillStyle() { return this; },
      fillRect() { return this; },
      lineStyle() { return this; },
      beginPath() { return this; },
      moveTo() { return this; },
      lineTo() { return this; },
      strokePath() { return this; },
      fillPath() { return this; },
      setDepth() { return this; },
      setScrollFactor() { return this; },
      setVisible() { return this; },
      setAlpha() { return this; },
      // Intentionally omits closePath and fillTriangle
    };
    sim.turret.heat = 100;
    sAny.fxGfx = strokeNoCloseGfx;
    expect(() => (sAny.renderWorld as (a: number) => void)(1)).not.toThrow();

    // Direct helper tests for strokeClosedPolyFast & fillPolyDisk on partial Canvas2D Graphics (#R2-2)
    expect(() =>
      strokeClosedPolyFast(
        minimalPartialGfx as unknown as Parameters<typeof strokeClosedPolyFast>[0],
        new Float64Array([0, 0, 10, 0, 5, 10]),
        3,
        2,
        0xffffff,
        1,
      ),
    ).not.toThrow();
    expect(() =>
      strokeClosedPolyFast(
        strokeNoCloseGfx as unknown as Parameters<typeof strokeClosedPolyFast>[0],
        new Float64Array([0, 0, 10, 0, 5, 10]),
        3,
        2,
        0xffffff,
        1,
      ),
    ).not.toThrow();
    expect(() =>
      fillPolyDisk(
        strokeNoCloseGfx as unknown as Parameters<typeof fillPolyDisk>[0],
        100,
        100,
        16,
        8,
      ),
    ).not.toThrow();

    // Trigger HUD breach & overheat Canvas2D strokeRect fallbacks
    sim.turret.overheated = true;
    sAny.fxGfx = minimalPartialGfx;
    expect(() => (sAny.renderWorld as (a: number) => void)(1)).not.toThrow();
    expect(() => (sAny.renderHud as () => void)()).not.toThrow();

    (sAny.events as { emit(ev: string): void }).emit('shutdown');
  });

  it('[P2 #4] cardFaceVisuals bounds extreme lineWidth across WebGL/Canvas2D in strokePolyRing/strokePolyArc and guards null/invalid inputs in drawMiteredPolylineFast', () => {
    // 4A. strokePolyRing & strokePolyArc with lineWidth=1e308 must emit 0 calls on BOTH WebGL and Canvas2D
    const wglRing = new DualSpy('webgl');
    const c2dRing = new DualSpy('canvas2d');
    strokePolyRing(wglRing as unknown as ProceduralGraphicsLike, 100, 100, 20, 8, 1e308, 0xffffff, 1);
    strokePolyRing(c2dRing as unknown as ProceduralGraphicsLike, 100, 100, 20, 8, 1e308, 0xffffff, 1);
    expect(wglRing.fillStyles + wglRing.triCount + wglRing.lineStyles + wglRing.strokeCount).toBe(0);
    expect(
      c2dRing.fillStyles + c2dRing.triCount + c2dRing.lineStyles + c2dRing.strokeCount,
      'Canvas2D strokePolyRing must fail closed on lineWidth=1e308 just like WebGL',
    ).toBe(0);

    const wglArc = new DualSpy('webgl');
    const c2dArc = new DualSpy('canvas2d');
    strokePolyArc(
      wglArc as unknown as ProceduralGraphicsLike,
      100,
      100,
      20,
      0,
      Math.PI,
      8,
      1e308,
      0xffffff,
      1,
    );
    strokePolyArc(
      c2dArc as unknown as ProceduralGraphicsLike,
      100,
      100,
      20,
      0,
      Math.PI,
      8,
      1e308,
      0xffffff,
      1,
    );
    expect(wglArc.fillStyles + wglArc.triCount + wglArc.lineStyles + wglArc.strokeCount).toBe(0);
    expect(
      c2dArc.fillStyles + c2dArc.triCount + c2dArc.lineStyles + c2dArc.strokeCount,
      'Canvas2D strokePolyArc must fail closed on lineWidth=1e308 just like WebGL',
    ).toBe(0);

    // 4B. drawMiteredPolylineFast with null Graphics or extreme width/coord must not throw and must fail closed
    expect(() =>
      drawMiteredPolylineFast(
        null as unknown as ProceduralGraphicsLike,
        new Float64Array([0, 0, 10, 0]),
        2,
        2,
        0xffffff,
        1,
      ),
    ).not.toThrow();

    const c2dLine = new DualSpy('canvas2d');
    drawMiteredPolylineFast(
      c2dLine as unknown as ProceduralGraphicsLike,
      new Float64Array([0, 0, 10, 0]),
      2,
      1e308,
      0xffffff,
      1,
    );
    expect(c2dLine.lineStyles + c2dLine.strokeCount).toBe(0);

    const wglLine = new DualSpy('webgl');
    drawMiteredPolylineFast(
      wglLine as unknown as ProceduralGraphicsLike,
      new Float64Array([0, 0, 1e308, 0]),
      2,
      2,
      0xffffff,
      1,
    );
    expect(wglLine.fillStyles + wglLine.triCount + wglLine.nonFiniteArgs).toBe(0);
  });
});
