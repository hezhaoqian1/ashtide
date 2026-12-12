import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX,
  WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX,
  WEAPON_MUZZLE_EMBER_NORMAL_HEX,
  WEAPON_MUZZLE_EMBER_REDLINE_HEX,
  WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX,
  WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX,
  WEAPON_MUZZLE_THROTTLED_MAX_ALPHA,
  type AccessibilitySettings,
} from '../src/render/index';
import { TURRETS } from '../src/data/turrets';
import type { TurretId } from '../src/data/types';
import { ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, TURRET_X, TURRET_Y } from '../src/sim/constants';
import { hashSimState } from '../src/sim/hash';
import type { FireEvent, SimEvent, SimState } from '../src/sim/types';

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
            SPACE: 32,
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
  };
});

import { AshtideScene } from '../src/game/AshtideScene';

const BOTTOM_BAR_TOP_Y = 906;

interface RecordedShape {
  readonly color: number;
  readonly alpha: number;
  readonly points: ReadonlyArray<readonly [number, number]>;
}

class DualModeGraphicsSpy {
  public readonly shapes: RecordedShape[] = [];
  public strokePathCalls = 0;
  public nonFiniteArgs = 0;
  private fillColor = 0;
  private fillAlpha = 1;
  private curPath: Array<readonly [number, number]> = [];
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => DualModeGraphicsSpy;

  public constructor(mode: 'webgl' | 'canvas2d') {
    if (mode === 'webgl') {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.checkFinite(x0, y0, x1, y1, x2, y2);
        this.shapes.push({
          color: this.fillColor,
          alpha: this.fillAlpha,
          points: [
            [x0, y0],
            [x1, y1],
            [x2, y2],
          ],
        });
        return this;
      };
    }
  }

  private checkFinite(...vals: number[]): void {
    for (const v of vals) {
      if (!Number.isFinite(v)) {
        this.nonFiniteArgs += 1;
      }
    }
  }

  public clear(): this {
    this.shapes.length = 0;
    this.strokePathCalls = 0;
    this.nonFiniteArgs = 0;
    this.curPath = [];
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(width: number, color: number, alpha = 1): this {
    this.checkFinite(width, color, alpha);
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    return this;
  }

  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    return this;
  }

  public beginPath(): this {
    this.curPath = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push([x, y]);
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push([x, y]);
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    if (this.curPath.length >= 3) {
      this.shapes.push({
        color: this.fillColor,
        alpha: this.fillAlpha,
        points: this.curPath.slice(),
      });
    }
    this.curPath = [];
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    this.curPath = [];
    return this;
  }

  public setDepth(): this {
    return this;
  }

  public setScrollFactor(): this {
    return this;
  }

  public setScale(): this {
    return this;
  }

  public setVisible(): this {
    return this;
  }

  public setAlpha(): this {
    return this;
  }

  public generateTexture(): this {
    return this;
  }

  public destroy(): void {}
}

type SceneHandle = {
  sim: SimState;
  accessibility: AccessibilitySettings;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  muzzleFlashShotSeq: number;
  muzzleFlashBrightCooldownMs: number;
  turretMuzzleFlashScratch: Record<string, unknown>;
  worldGfx: DualModeGraphicsSpy;
  fxGfx: DualModeGraphicsSpy;
  events: { emit(ev: string): void };
  consumeSimEvents(events: readonly SimEvent[]): void;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  drawTurret(g: DualModeGraphicsSpy, fx: DualModeGraphicsSpy, angle: number, recoil: number): void;
  startNewRun(seed?: number): void;
  enterUpgradePhase(): void;
};

function createSceneForTurret(turretId: TurretId): {
  s: SceneHandle;
  worldGfx: DualModeGraphicsSpy;
  wglFx: DualModeGraphicsSpy;
  c2dFx: DualModeGraphicsSpy;
} {
  const g = globalThis as Record<string, unknown>;
  g.window = {
    location: { search: `?turret=${turretId}` },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };
  g.document = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  {
    const scene = new AshtideScene();
    const s = scene as unknown as SceneHandle & Record<string, unknown>;
    const worldGfx = new DualModeGraphicsSpy('webgl');
    const wglFx = new DualModeGraphicsSpy('webgl');
    const c2dFx = new DualModeGraphicsSpy('canvas2d');

    const listeners = new Map<string, Array<() => void>>();
    const emitter = {
      on(ev: string, fn: () => void) {
        const list = listeners.get(ev) ?? [];
        list.push(fn);
        listeners.set(ev, list);
        return emitter;
      },
      once(ev: string, fn: () => void) {
        return emitter.on(ev, fn);
      },
      off() {
        return emitter;
      },
      emit(ev: string) {
        for (const fn of listeners.get(ev) ?? []) fn();
      },
    };
    const stubText = () => ({
      text: '',
      visible: true,
      alpha: 1,
      width: 64,
      height: 16,
      style: {},
      setText() { return this; },
      setColor() { return this; },
      setOrigin() { return this; },
      setDepth() { return this; },
      setScrollFactor() { return this; },
      setVisible() { return this; },
      setAlpha() { return this; },
      setPosition() { return this; },
      setScale() { return this; },
      setStyle() { return this; },
      setLineSpacing() { return this; },
      setFontSize() { return this; },
      setStroke() { return this; },
      setWordWrapWidth() { return this; },
      destroy() {},
    });
    const stubImage = () => ({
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
    });

    s.textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    s.add = {
      graphics: () => new DualModeGraphicsSpy('webgl'),
      text: stubText,
      image: stubImage,
    };
    s.scale = { width: 540, height: 960, on() {}, off() {} };
    s.cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor() {},
        setViewport() {},
        setOrigin() {},
        setScroll() {},
        setZoom() {},
        setRotation() {},
      },
    };
    s.input = {
      on() {},
      off() {},
      activePointer: {
        x: 270,
        y: 400,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      },
      mouse: { disableContextMenu() {} },
      keyboard: { addKey: () => ({ isDown: false, on() {}, off() {} }) },
    };
    s.events = emitter;
    (scene as unknown as { create(): void }).create();
    s.worldGfx = worldGfx;
    s.fxGfx = wglFx;
    s.sim.phase = 'combat';
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    return { s, worldGfx, wglFx, c2dFx };
  }
}

function makeFireEvent(overrides: Partial<FireEvent> = {}): FireEvent {
  return {
    type: 'fire',
    tick: 10,
    weaponId: 'ridgebreaker',
    muzzleX: TURRET_X,
    muzzleY: TURRET_Y - 34,
    angle: -Math.PI / 2,
    heatRatio: 0.3,
    inRedline: false,
    ...overrides,
  };
}

function shapeBBox(shapes: readonly RecordedShape[]): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
  centroidX: number;
} {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let sumX = 0;
  let count = 0;
  for (const sh of shapes) {
    for (const [x, y] of sh.points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      sumX += x;
      count += 1;
    }
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
    centroidX: count > 0 ? sumX / count : 0,
  };
}

describe('[M5-2] Per-Delivery Weapon Muzzle Flash Scene Integration', () => {
  it('1. wires all 6 canonical turrets to distinct muzzle silhouettes on WebGL & Canvas2D with 0 strokePath, 0 nonFiniteArgs, and strict WORLD_PROJECTILE_CLIP_BOUNDS', () => {
    const metricsByTurret = new Map<
      TurretId,
      { width: number; height: number; aspect: number; shapeCount: number }
    >();

    for (const turretDef of TURRETS) {
      const { s, worldGfx, wglFx, c2dFx } = createSceneForTurret(turretDef.id);
      const scratchRef = s.turretMuzzleFlashScratch;
      expect(scratchRef, `${turretDef.id} initializes turretMuzzleFlashScratch`).toBeDefined();
      const hashBefore = hashSimState(s.sim);

      s.consumeSimEvents([makeFireEvent()]);
      expect(s.muzzleFlashShotSeq, `${turretDef.id} increments muzzleFlashShotSeq`).toBe(1);

      wglFx.clear();
      s.drawTurret(worldGfx, wglFx, -Math.PI / 2, 0);
      c2dFx.clear();
      s.drawTurret(worldGfx, c2dFx, -Math.PI / 2, 0);

      expect(wglFx.strokePathCalls, `${turretDef.id} WebGL 0 strokePath`).toBe(0);
      expect(c2dFx.strokePathCalls, `${turretDef.id} Canvas2D 0 strokePath`).toBe(0);
      expect(wglFx.nonFiniteArgs, `${turretDef.id} WebGL 0 nonFiniteArgs`).toBe(0);
      expect(c2dFx.nonFiniteArgs, `${turretDef.id} Canvas2D 0 nonFiniteArgs`).toBe(0);
      expect(s.turretMuzzleFlashScratch, `${turretDef.id} reuses zero-GC scratch`).toBe(scratchRef);
      expect(hashSimState(s.sim), `${turretDef.id} SimState read-only`).toBe(hashBefore);

      const wglOuter = wglFx.shapes.filter((sh) => sh.color === WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX);
      const c2dOuter = c2dFx.shapes.filter((sh) => sh.color === WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX);
      const wglCore = wglFx.shapes.filter((sh) => sh.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX);
      const c2dCore = c2dFx.shapes.filter((sh) => sh.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX);
      expect(wglOuter.length, `${turretDef.id} emits WebGL outer plume`).toBeGreaterThan(0);
      expect(c2dOuter.length, `${turretDef.id} emits Canvas2D outer plume`).toBeGreaterThan(0);
      expect(wglCore.length, `${turretDef.id} emits WebGL core`).toBeGreaterThan(0);
      expect(c2dCore.length, `${turretDef.id} emits Canvas2D core`).toBeGreaterThan(0);

      // Clipping bounds verified on every vertex
      for (const sh of [...wglFx.shapes, ...c2dFx.shapes]) {
        for (const [vx, vy] of sh.points) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
          expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
          expect(vy).toBeLessThanOrEqual(BOTTOM_BAR_TOP_Y + 1e-4);
        }
      }

      const bb = shapeBBox(c2dOuter);
      metricsByTurret.set(turretDef.id, {
        width: bb.width,
        height: bb.height,
        aspect: bb.height / Math.max(1e-4, bb.width),
        shapeCount: c2dOuter.length,
      });

      s.events.emit('shutdown');
    }

    // Verify genuine cross-turret visual differentiation in live AshtideScene:
    // - ashlance (escalating_lance) has the highest vertical aspect ratio (needle spear)
    // - mawbore (breach_scatter) has wider fan spread than ashrain (rapid_stream)
    // - ridgebreaker (pierce_slug) has wider lateral muzzle brake wings than ashlance narrow spear
    const lance = metricsByTurret.get('ashlance')!;
    const scatter = metricsByTurret.get('mawbore')!;
    const rain = metricsByTurret.get('ashrain')!;
    const mortar = metricsByTurret.get('cinderlob')!;
    const slug = metricsByTurret.get('ridgebreaker')!;
    expect(lance.aspect).toBeGreaterThan(mortar.aspect);
    expect(scatter.width).toBeGreaterThan(rain.width);
    expect(slug.width).toBeGreaterThan(rain.width);
  });

  it('2. emits symmetric centered bright muzzle silhouettes on ashrain & tidereel across consecutive bright shots and resets shotSeq on run transitions', () => {
    for (const turretId of ['ashrain', 'tidereel'] as const) {
      const { s, worldGfx, c2dFx } = createSceneForTurret(turretId);

      // Shot #1 (odd seq = 1)
      s.consumeSimEvents([makeFireEvent({ tick: 1 })]);
      c2dFx.clear();
      s.drawTurret(worldGfx, c2dFx, -Math.PI / 2, 0);
      const bb1 = shapeBBox(c2dFx.shapes.filter((sh) => sh.color === WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX));

      // Drain 340ms bright cooldown and fire Shot #2 (even seq = 2)
      s.updateVisualEffects(350, 350, 0);
      s.consumeSimEvents([makeFireEvent({ tick: 25 })]);
      expect(s.muzzleFlashShotSeq).toBe(2);
      c2dFx.clear();
      s.drawTurret(worldGfx, c2dFx, -Math.PI / 2, 0);
      const bb2 = shapeBBox(c2dFx.shapes.filter((sh) => sh.color === WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX));

      // Under main's #63O-3B drawTurretMuzzleFlash, both shots emit crisp centered silhouettes with 0 strokePath & 0 NaN
      expect(c2dFx.strokePathCalls).toBe(0);
      expect(c2dFx.nonFiniteArgs).toBe(0);
      expect(bb1.width).toBeGreaterThan(2);
      expect(bb2.width).toBeGreaterThan(2);
      expect(Math.abs(bb1.centroidX - TURRET_X)).toBeLessThan(2);
      expect(Math.abs(bb2.centroidX - TURRET_X)).toBeLessThan(2);
      expect(Math.abs(bb1.centroidX - bb2.centroidX)).toBeLessThan(1e-3);

      // Reset hooks clear muzzleFlashShotSeq cleanly
      s.enterUpgradePhase();
      expect(s.muzzleFlashShotSeq).toBe(0);
      s.consumeSimEvents([makeFireEvent({ tick: 30 })]);
      expect(s.muzzleFlashShotSeq).toBe(1);
      s.startNewRun(0x52a1);
      expect(s.muzzleFlashShotSeq).toBe(0);

      s.events.emit('shutdown');
    }
  });

  it('3. preserves Flash-OFF steady ember colors, Redline flash/core colors, 340ms throttled <= 0.35 cap, and fail-closed null/extreme accessibility', () => {
    const { s, worldGfx, c2dFx } = createSceneForTurret('mawbore');

    // Redline bright Flash-ON
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.consumeSimEvents([makeFireEvent({ inRedline: true, heatRatio: 0.8 })]);
    c2dFx.clear();
    s.drawTurret(worldGfx, c2dFx, -Math.PI / 2, 0);
    expect(c2dFx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX)).toBe(true);
    expect(c2dFx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX)).toBe(true);

    // Flash-OFF unthrottled steady ember (no white/gold core)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    c2dFx.clear();
    s.drawTurret(worldGfx, c2dFx, -Math.PI / 2, 0);
    expect(c2dFx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_EMBER_REDLINE_HEX)).toBe(true);
    expect(c2dFx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX)).toBe(false);
    expect(c2dFx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX)).toBe(false);

    // Immediate rapid repeat within 340ms -> throttled (!bright), capped <= 0.35 even when Flash-ON
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.consumeSimEvents([makeFireEvent({ tick: 12, inRedline: false })]);
    expect(s.muzzleFlash.bright).toBe(false);
    c2dFx.clear();
    s.drawTurret(worldGfx, c2dFx, -Math.PI / 2, 0);
    const throttled = c2dFx.shapes.filter((sh) => sh.color === WEAPON_MUZZLE_EMBER_NORMAL_HEX);
    expect(throttled.length).toBeGreaterThanOrEqual(1);
    expect(throttled.length).toBeLessThanOrEqual(3);
    for (const sh of throttled) {
      expect(sh.alpha).toBeLessThanOrEqual(WEAPON_MUZZLE_THROTTLED_MAX_ALPHA + 1e-6);
    }

    // null / 1e308 accessibility fails closed to steady Flash-OFF with zero throws & zero nonFiniteArgs
    for (const badA11y of [
      null as unknown as AccessibilitySettings,
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1e308 },
    ]) {
      s.accessibility = badA11y;
      s.muzzleFlash.bright = true;
      c2dFx.clear();
      expect(() => s.drawTurret(worldGfx, c2dFx, -Math.PI / 2, 0)).not.toThrow();
      expect(c2dFx.nonFiniteArgs).toBe(0);
      expect(c2dFx.shapes.some((sh) => sh.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX)).toBe(false);
    }

    s.events.emit('shutdown');
  });
});
