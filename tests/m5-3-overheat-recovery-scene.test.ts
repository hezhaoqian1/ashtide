import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  OVERHEAT_RECOVERY_BACKING_HEX,
  OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
  OVERHEAT_RECOVERY_CORE_FLASH_HEX,
  OVERHEAT_RECOVERY_CORE_STEADY_HEX,
  OVERHEAT_RECOVERY_CYAN_FLASH_HEX,
  OVERHEAT_RECOVERY_CYAN_STEADY_HEX,
  OVERHEAT_RECOVERY_DURATION_MS,
  OVERHEAT_RECOVERY_THROTTLED_ALPHA_SCALE,
  type AccessibilitySettings,
  type OverheatRecoveryFxController,
} from '../src/render/index';
import { TURRETS } from '../src/data/turrets';
import type { TurretId } from '../src/data/types';
import { ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, TURRET_X, TURRET_Y } from '../src/sim/constants';
import { hashSimState } from '../src/sim/hash';
import type { OverheatEvent, SimEvent, SimState } from '../src/sim/types';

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
  prefersReducedMotion: boolean;
  overheatRecoveryFx: OverheatRecoveryFxController;
  overheatRecoveryInputScratch: Record<string, unknown>;
  overheatUnlockReticleMs: number;
  overheatUnlockBrightCooldownMs: number;
  impactRings: Array<{ active: boolean; color: number; bright?: boolean }>;
  worldGfx: DualModeGraphicsSpy;
  fxGfx: DualModeGraphicsSpy;
  events: { emit(ev: string): void };
  consumeSimEvents(events: readonly SimEvent[]): void;
  updateVisualEffects(
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ): void;
  drawTurret(g: DualModeGraphicsSpy, fx: DualModeGraphicsSpy, angle: number, recoil: number): boolean;
  startNewRun(seed?: number): void;
  enterUpgradePhase(): void;
  freezeEndPhaseVisuals(endPhase: 'victory' | 'defeat'): void;
};

function createSceneForTurret(turretId: TurretId = 'ashrain'): {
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
    setText() {
      return this;
    },
    setColor() {
      return this;
    },
    setOrigin() {
      return this;
    },
    setDepth() {
      return this;
    },
    setScrollFactor() {
      return this;
    },
    setVisible() {
      return this;
    },
    setAlpha() {
      return this;
    },
    setPosition() {
      return this;
    },
    setScale() {
      return this;
    },
    setStyle() {
      return this;
    },
    setLineSpacing() {
      return this;
    },
    setFontSize() {
      return this;
    },
    setStroke() {
      return this;
    },
    setWordWrapWidth() {
      return this;
    },
    destroy() {},
  });
  const stubImage = () => ({
    setOrigin() {
      return this;
    },
    setDepth() {
      return this;
    },
    setScrollFactor() {
      return this;
    },
    setVisible() {
      return this;
    },
    setPosition() {
      return this;
    },
    setAlpha() {
      return this;
    },
    setScale() {
      return this;
    },
    setTexture() {
      return this;
    },
    setDisplaySize() {
      return this;
    },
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

function makeOverheatEvent(entered: boolean, tick = 20): OverheatEvent {
  return { type: 'overheat', tick, entered };
}

function polygonArea(points: ReadonlyArray<readonly [number, number]>): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[(i + 1) % points.length]!;
    sum += ax * by - bx * ay;
  }
  return Math.abs(sum) * 0.5;
}

function totalArea(shapes: readonly RecordedShape[]): number {
  let sum = 0;
  for (const sh of shapes) {
    sum += polygonArea(sh.points);
  }
  return sum;
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function deltaLum(fgHex: number, alpha: number, bgHex: number): number {
  const br = (bgHex >>> 16) & 0xff;
  const bg = (bgHex >>> 8) & 0xff;
  const bb = bgHex & 0xff;
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const a = Math.max(0, Math.min(1, alpha));
  return Math.abs(
    rgbLum(fr * a + br * (1 - a), fg * a + bg * (1 - a), fb * a + bb * (1 - a)) -
      rgbLum(br, bg, bb),
  );
}

describe('[M5-3] Overheat Recovery Pneumatic Unlock FX Scene Integration', () => {
  it('1. triggers on overheat exit (entered: false), ignores overheat enter (entered: true), preserves 340ms bright cooldown across transitions, and drains once with zero double-tick', () => {
    const { s } = createSceneForTurret('ashrain');
    const scratchRef = s.overheatRecoveryInputScratch;

    expect(s.overheatRecoveryFx.isActive()).toBe(false);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(0);

    // Overheat entry (entered: true) MUST NOT trigger recovery FX
    s.consumeSimEvents([makeOverheatEvent(true, 10)]);
    expect(s.overheatRecoveryFx.isActive()).toBe(false);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(0);
    expect(s.overheatUnlockBrightCooldownMs).toBe(0);

    // Overheat exit (entered: false) in combat arms recovery FX, reticle ring, muzzle impactRing, and shared 340ms cooldown
    s.consumeSimEvents([makeOverheatEvent(false, 20)]);
    expect(s.overheatRecoveryInputScratch).toBe(scratchRef);
    expect(s.overheatRecoveryFx.isActive()).toBe(true);
    expect(s.overheatRecoveryFx.getSnapshot()!.bright).toBe(true);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(
      OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
    );
    expect(s.overheatUnlockBrightCooldownMs).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
    expect(s.overheatUnlockReticleMs).toBe(180);
    expect(s.impactRings.some((r) => r.active && r.color === 0x7dd3fc && r.bright === true)).toBe(
      true,
    );

    // Hitstop freeze (effDtMs === 0) freezes both active cue AND shared bright cooldown in lockstep
    s.updateVisualEffects(100, 0, 100, 100);
    expect(s.overheatRecoveryFx.getSnapshot()!.elapsedMs).toBe(0);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(340);
    expect(s.overheatUnlockBrightCooldownMs).toBe(340);

    // Unfrozen 100ms advances elapsedMs by 100ms AND drains bright cooldown ONCE by 100ms (zero double-tick!)
    s.updateVisualEffects(100, 100, 0, 100);
    expect(s.overheatRecoveryFx.getSnapshot()!.elapsedMs).toBeCloseTo(100, 6);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBeCloseTo(240, 6);
    expect(s.overheatUnlockBrightCooldownMs).toBeCloseTo(240, 6);

    // Re-overheat (entered: true) clears active recovery FX while PRESERVING remaining 240ms bright cooldown
    s.consumeSimEvents([makeOverheatEvent(true, 25)]);
    expect(s.overheatRecoveryFx.isActive()).toBe(false);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBeCloseTo(240, 6);
    expect(s.overheatUnlockBrightCooldownMs).toBeCloseTo(240, 6);

    // Non-combat phase / upgrade_picked / run_end batches suppress recovery FX without resetting cooldown
    s.sim.phase = 'upgrade';
    s.consumeSimEvents([makeOverheatEvent(false, 26)]);
    expect(s.overheatRecoveryFx.isActive()).toBe(false);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBeCloseTo(240, 6);

    s.sim.phase = 'combat';
    s.consumeSimEvents([
      makeOverheatEvent(false, 27),
      {
        type: 'upgrade_picked',
        tick: 27,
        tide: 1,
        draftKind: 'rule_card',
        cardId: 'rapid_bolt',
        cardName: '快机',
        choiceIndex: 0,
      },
    ]);
    expect(s.overheatRecoveryFx.isActive()).toBe(false);

    s.consumeSimEvents([
      makeOverheatEvent(false, 28),
      { type: 'run_end', tick: 28, outcome: 'victory', finalTide: 1, kills: 10, score: 100 },
    ]);
    expect(s.overheatRecoveryFx.isActive()).toBe(false);

    // Drain remaining 240ms -> reaches 0, next combat unlock re-arms bright=true
    s.sim.phase = 'combat';
    s.updateVisualEffects(240, 240, 0, 240);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(0);
    expect(s.overheatUnlockBrightCooldownMs).toBe(0);

    // Active cue expires cleanly at 260ms while 80ms bright cooldown remains
    s.consumeSimEvents([makeOverheatEvent(false, 30)]);
    expect(s.overheatRecoveryFx.isActive()).toBe(true);
    expect(s.overheatRecoveryFx.getSnapshot()!.bright).toBe(true);
    s.updateVisualEffects(OVERHEAT_RECOVERY_DURATION_MS, OVERHEAT_RECOVERY_DURATION_MS, 0, OVERHEAT_RECOVERY_DURATION_MS);
    expect(s.overheatRecoveryFx.isActive()).toBe(false);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBeCloseTo(80, 6);
    expect(s.overheatUnlockBrightCooldownMs).toBeCloseTo(80, 6);

    // Transitions (enterUpgradePhase, freezeEndPhaseVisuals, startNewRun) clear active cue & PRESERVE 340ms bright cooldown
    s.updateVisualEffects(80, 80, 0, 80);
    s.consumeSimEvents([makeOverheatEvent(false, 40)]);
    expect(s.overheatRecoveryFx.isActive()).toBe(true);
    s.sim.phase = 'upgrade';
    s.enterUpgradePhase();
    expect(s.overheatRecoveryFx.isActive()).toBe(false);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(340);
    expect(s.overheatUnlockBrightCooldownMs).toBe(340);

    // Non-combat phase drains preserved cooldown smoothly via strictStrobeDtMs even when effDtMs === 0
    s.updateVisualEffects(170, 0, 170, 170, 170);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBeCloseTo(170, 4);
    expect(s.overheatUnlockBrightCooldownMs).toBeCloseTo(170, 4);
    s.updateVisualEffects(170, 0, 170, 170, 170);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(0);
    expect(s.overheatUnlockBrightCooldownMs).toBe(0);

    s.sim.phase = 'combat';
    s.consumeSimEvents([makeOverheatEvent(false, 50)]);
    expect(s.overheatRecoveryFx.isActive()).toBe(true);
    s.freezeEndPhaseVisuals('defeat');
    expect(s.overheatRecoveryFx.isActive()).toBe(false);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(340);

    s.startNewRun(0x53a1);
    expect(s.overheatRecoveryFx.isActive()).toBe(false);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(340);
    expect(s.overheatUnlockBrightCooldownMs).toBe(340);

    // Scene shutdown clears BOTH active cue and cooldown
    s.events.emit('shutdown');
    expect(s.overheatRecoveryFx.isActive()).toBe(false);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(0);
    expect(s.overheatUnlockBrightCooldownMs).toBe(0);
  });

  it('2. renders WebGL & Canvas2D parity across all 6 canonical turrets with 0 strokePath, 0 nonFiniteArgs, strict WORLD_PROJECTILE_CLIP_BOUNDS, and immutable SimState', () => {
    const barrelByTurret = new Map<TurretId, number>();

    for (const turretDef of TURRETS) {
      const { s, worldGfx, wglFx, c2dFx } = createSceneForTurret(turretDef.id);
      const hashBefore = hashSimState(s.sim);

      s.sim.turret.aimAngle = -Math.PI * 0.5;
      s.consumeSimEvents([makeOverheatEvent(false, 15)]);
      const snap = s.overheatRecoveryFx.getSnapshot()!;
      expect(snap).not.toBeNull();
      barrelByTurret.set(turretDef.id, snap.barrelLength);

      wglFx.clear();
      const wglDrew = s.drawTurret(worldGfx, wglFx, -Math.PI * 0.5, 0);
      c2dFx.clear();
      const c2dDrew = s.drawTurret(worldGfx, c2dFx, -Math.PI * 0.5, 0);

      expect(wglDrew, `${turretDef.id} drawTurret reports drewToFx=true on WebGL`).toBe(true);
      expect(c2dDrew, `${turretDef.id} drawTurret reports drewToFx=true on Canvas2D`).toBe(true);
      expect(wglFx.strokePathCalls, `${turretDef.id} WebGL 0 strokePath`).toBe(0);
      expect(c2dFx.strokePathCalls, `${turretDef.id} Canvas2D 0 strokePath`).toBe(0);
      expect(wglFx.nonFiniteArgs, `${turretDef.id} WebGL 0 nonFiniteArgs`).toBe(0);
      expect(c2dFx.nonFiniteArgs, `${turretDef.id} Canvas2D 0 nonFiniteArgs`).toBe(0);
      expect(hashSimState(s.sim), `${turretDef.id} SimState immutable`).toBe(hashBefore);

      // All 3 bright passes emitted identically across WebGL (100 tris) and Canvas2D (50 quads)
      expect(c2dFx.shapes.filter((sh) => sh.color === OVERHEAT_RECOVERY_BACKING_HEX)).toHaveLength(
        22,
      );
      expect(
        c2dFx.shapes.filter((sh) => sh.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX),
      ).toHaveLength(22);
      expect(
        c2dFx.shapes.filter((sh) => sh.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX),
      ).toHaveLength(6);
      expect(wglFx.shapes.filter((sh) => sh.color === OVERHEAT_RECOVERY_BACKING_HEX)).toHaveLength(
        44,
      );
      expect(
        wglFx.shapes.filter((sh) => sh.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX),
      ).toHaveLength(44);
      expect(
        wglFx.shapes.filter((sh) => sh.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX),
      ).toHaveLength(12);
      expect(totalArea(wglFx.shapes)).toBeCloseTo(totalArea(c2dFx.shapes), 4);

      // Strict WORLD_PROJECTILE_CLIP_BOUNDS on EVERY vertex (zero tolerance slack)
      for (const sh of [...wglFx.shapes, ...c2dFx.shapes]) {
        for (const [vx, vy] of sh.points) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT);
          expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y);
          expect(vy).toBeLessThanOrEqual(BOTTOM_BAR_TOP_Y);
        }
      }

      // Near-edge aim + extreme coordinate near clip edge remains strictly clipped
      s.overheatRecoveryFx.clear();
      s.overheatRecoveryFx.trigger({
        x: ROAD_LEFT + 6,
        y: BOTTOM_BAR_TOP_Y - 6,
        angle: Math.PI * 0.25,
        barrelLength: snap.barrelLength,
        recoilTier: snap.recoilTier,
      });
      wglFx.clear();
      c2dFx.clear();
      s.drawTurret(worldGfx, wglFx, Math.PI * 0.25, 0);
      s.drawTurret(worldGfx, c2dFx, Math.PI * 0.25, 0);
      expect(wglFx.shapes.length).toBeGreaterThan(0);
      expect(c2dFx.shapes.length).toBeGreaterThan(0);
      expect(totalArea(wglFx.shapes)).toBeCloseTo(totalArea(c2dFx.shapes), 4);
      for (const sh of [...wglFx.shapes, ...c2dFx.shapes]) {
        for (const [vx, vy] of sh.points) {
          expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT);
          expect(vx).toBeLessThanOrEqual(ROAD_RIGHT);
          expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y);
          expect(vy).toBeLessThanOrEqual(BOTTOM_BAR_TOP_Y);
        }
      }

      s.events.emit('shutdown');
    }

    // Long-barrel turrets (ashlance, ridgebreaker) seat collar chevrons further forward than compact mortar (cinderlob)
    expect(barrelByTurret.get('ashlance')!).toBeGreaterThan(barrelByTurret.get('cinderlob')!);
    expect(barrelByTurret.get('ridgebreaker')!).toBeGreaterThan(barrelByTurret.get('cinderlob')!);
  });

  it('3. enforces Flash-OFF steady invariance, reducedMotion stationary seated lock, 340ms unbacked !bright cap (DeltaL < 0.085), and fail-closed hostile inputs', () => {
    const { s, worldGfx, wglFx, c2dFx } = createSceneForTurret('ridgebreaker');

    s.consumeSimEvents([makeOverheatEvent(false, 10)]);

    // A. Flash-OFF steady invariance across flashIntensity = 0 / 1 / 2.5 (zero white-hot 0xe0f2fe core)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    c2dFx.clear();
    s.drawTurret(worldGfx, c2dFx, -Math.PI * 0.5, 0);
    const off0Shapes = c2dFx.shapes.slice();
    expect(off0Shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX)).toBe(true);
    expect(off0Shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CORE_STEADY_HEX)).toBe(true);
    expect(off0Shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(false);

    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 2.5 };
    c2dFx.clear();
    s.drawTurret(worldGfx, c2dFx, -Math.PI * 0.5, 0);
    expect(c2dFx.shapes).toEqual(off0Shapes);

    // B. reducedMotion === true freezes snapping/expansion to bit-for-bit stationary seated geometry across time
    for (const viaPrefers of [false, true] as const) {
      s.overheatRecoveryFx.clear();
      s.overheatUnlockBrightCooldownMs = 0;
      s.prefersReducedMotion = viaPrefers;
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1,
        reducedMotion: !viaPrefers,
      };
      s.consumeSimEvents([makeOverheatEvent(false, 20)]);

      let refVerts: ReadonlyArray<ReadonlyArray<readonly [number, number]>> | null = null;
      let prevAlpha = Number.POSITIVE_INFINITY;
      for (const stepMs of [0, 60, 60, 60] as const) {
        if (stepMs > 0) {
          s.updateVisualEffects(stepMs, stepMs, 0, stepMs);
        }
        c2dFx.clear();
        s.drawTurret(worldGfx, c2dFx, -Math.PI * 0.5, 0);
        const verts = c2dFx.shapes.map((sh) => sh.points);
        if (refVerts === null) {
          refVerts = verts;
        } else {
          expect(verts).toEqual(refVerts);
        }
        const cyan = c2dFx.shapes.find((sh) => sh.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX)!;
        expect(cyan).toBeDefined();
        expect(c2dFx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(false);
        expect(cyan.alpha).toBeLessThan(prevAlpha);
        prevAlpha = cyan.alpha;
      }
    }
    s.prefersReducedMotion = false;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    // C. 340ms throttled repeat (!bright) via shared overheatUnlockBrightCooldownMs:
    // ZERO dark backing, ZERO core highlight, unbacked steady cyan <= 0.14 alpha, DeltaL < 0.085
    s.overheatRecoveryFx.clear();
    s.overheatUnlockBrightCooldownMs = 200; // Shared cooldown armed!
    s.consumeSimEvents([makeOverheatEvent(false, 40)]);
    expect(s.overheatRecoveryFx.isActive()).toBe(true);
    expect(s.overheatRecoveryFx.getSnapshot()!.bright).toBe(false);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(200);

    wglFx.clear();
    c2dFx.clear();
    s.drawTurret(worldGfx, wglFx, -Math.PI * 0.5, 0);
    s.drawTurret(worldGfx, c2dFx, -Math.PI * 0.5, 0);

    expect(c2dFx.shapes).toHaveLength(22);
    expect(wglFx.shapes).toHaveLength(44);
    expect(c2dFx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_BACKING_HEX)).toBe(false);
    expect(wglFx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_BACKING_HEX)).toBe(false);
    expect(c2dFx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX)).toBe(false);
    expect(c2dFx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(false);
    expect(c2dFx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CORE_STEADY_HEX)).toBe(false);

    const throtCyan = c2dFx.shapes.find((sh) => sh.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX)!;
    expect(throtCyan.alpha).toBeLessThanOrEqual(0.14);
    expect(throtCyan.alpha).toBeCloseTo(0.88 * OVERHEAT_RECOVERY_THROTTLED_ALPHA_SCALE, 6);
    for (const bg of [0x0f172a, 0x25282f, 0x2f343e, 0x333845, 0x374151] as const) {
      expect(deltaLum(throtCyan.color, throtCyan.alpha, bg)).toBeLessThan(0.085);
    }

    // D. Hostile dtMs & null/1e308/NaN accessibility fail closed with zero throws, zero nonFiniteArgs, zero cooldown bypass
    const cdBeforeBadDt = s.overheatRecoveryFx.getBrightCooldownRemainingMs();
    for (const badDt of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e308,
      -1e308,
      1e6 + 1,
      -16,
      0,
    ]) {
      expect(() => s.updateVisualEffects(badDt, badDt, 0, badDt, badDt)).not.toThrow();
    }
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(cdBeforeBadDt);
    expect(s.overheatUnlockBrightCooldownMs).toBe(cdBeforeBadDt);

    s.overheatRecoveryFx.clear();
    s.overheatUnlockBrightCooldownMs = 0;
    s.consumeSimEvents([makeOverheatEvent(false, 50)]);
    for (const badA11y of [
      null as unknown as AccessibilitySettings,
      undefined as unknown as AccessibilitySettings,
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.NaN },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1e308 },
      {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: 'true' as unknown as boolean,
        flashIntensity: 1,
      },
    ]) {
      s.accessibility = badA11y;
      wglFx.clear();
      c2dFx.clear();
      expect(() => s.drawTurret(worldGfx, wglFx, -Math.PI * 0.5, 0)).not.toThrow();
      expect(() => s.drawTurret(worldGfx, c2dFx, -Math.PI * 0.5, 0)).not.toThrow();
      expect(wglFx.nonFiniteArgs).toBe(0);
      expect(c2dFx.nonFiniteArgs).toBe(0);
      expect(c2dFx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(false);
    }

    // Sanity check turret center anchor coordinates
    const activeSnap = s.overheatRecoveryFx.getSnapshot()!;
    expect(activeSnap.x).toBe(TURRET_X);
    expect(activeSnap.y).toBe(TURRET_Y);

    s.events.emit('shutdown');
  });

  it('4. [M5-3 Audit P1 #1] sanitizes hostile turret coords/aimAngle, enforces bidirectional bright-cooldown sync, and recovers NaN/1e308 overheatUnlockBrightCooldownMs before decay', () => {
    const { s } = createSceneForTurret('ashrain');
    const sExt = s as unknown as {
      impactRings: Array<{ active: boolean; x: number; y: number; bright: boolean }>;
      hitImpactRingBrightCooldownMs: number;
    };

    // 4A. Hostile turret.x = NaN & aimAngle = 2e6 must still trigger overheatRecoveryFx cleanly at sanitized (TURRET_X, TURRET_Y, -PI/2)
    // and spawn only finite impactRing coords with synchronized 340ms cooldowns.
    s.overheatRecoveryFx.clear();
    s.overheatUnlockBrightCooldownMs = 0;
    s.overheatUnlockReticleMs = 0;
    sExt.hitImpactRingBrightCooldownMs = 0;
    const origX = s.sim.turret.x;
    const origY = s.sim.turret.y;
    const origAngle = s.sim.turret.aimAngle;
    s.sim.turret.x = Number.NaN;
    s.sim.turret.y = 2e6;
    s.sim.turret.aimAngle = 2e6;
    s.consumeSimEvents([makeOverheatEvent(false, 60)]);
    s.sim.turret.x = origX;
    s.sim.turret.y = origY;
    s.sim.turret.aimAngle = origAngle;

    expect(s.overheatRecoveryFx.isActive(), 'P1 #1A: sanitized fallback keeps overheatRecoveryFx active').toBe(true);
    const snapA = s.overheatRecoveryFx.getSnapshot()!;
    expect(snapA.x).toBe(TURRET_X);
    expect(snapA.y).toBe(TURRET_Y);
    expect(snapA.angle).toBeCloseTo(-Math.PI / 2, 6);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
    expect(s.overheatUnlockBrightCooldownMs).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
    for (const r of sExt.impactRings) {
      if (r.active) {
        expect(Number.isFinite(r.x), 'P1 #1A: spawned impactRing.x is finite').toBe(true);
        expect(Number.isFinite(r.y), 'P1 #1A: spawned impactRing.y is finite').toBe(true);
      }
    }

    // 4B. Reverse cooldown sync: overheatRecoveryFx holding 200ms cooldown while overheatUnlockBrightCooldownMs===0
    // must gate reticle, impactRing, and overheatRecoveryFx uniformly to throttled (!bright) and sync cooldown to 200ms.
    for (const r of sExt.impactRings) r.active = false;
    s.overheatRecoveryFx.clear();
    s.overheatRecoveryFx.notifyExternalBrightBurst(200);
    s.overheatUnlockBrightCooldownMs = 0;
    s.overheatUnlockReticleMs = 0;
    sExt.hitImpactRingBrightCooldownMs = 0;
    s.consumeSimEvents([makeOverheatEvent(false, 65)]);
    expect(s.overheatRecoveryFx.getSnapshot()!.bright, 'P1 #1B: overheatRecoveryFx stays !bright').toBe(false);
    expect(s.overheatUnlockReticleMs, 'P1 #1B: reticle unlock does not flash bright during recovery cooldown').toBe(0);
    expect(s.overheatUnlockBrightCooldownMs, 'P1 #1B: scene cooldown syncs to 200ms').toBe(200);
    const activeRingsB = sExt.impactRings.filter((r) => r.active);
    expect(activeRingsB.length).toBeGreaterThan(0);
    expect(activeRingsB.every((r) => r.bright === false), 'P1 #1B: impactRing is also throttled (!bright)').toBe(true);

    // 4C. NaN and >340 (1e308) overheatUnlockBrightCooldownMs recover & clamp BEFORE subtracting poolStrobeDecayMs (zero desync!)
    s.overheatRecoveryFx.clear();
    s.overheatUnlockBrightCooldownMs = Number.NaN;
    s.consumeSimEvents([makeOverheatEvent(false, 70)]);
    expect(s.overheatUnlockBrightCooldownMs, 'P1 #1C: NaN recovered to 340 on trigger').toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs()).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.overheatUnlockBrightCooldownMs, 'P1 #1C: scene cooldown drains identically to 240').toBe(240);
    expect(s.overheatRecoveryFx.getBrightCooldownRemainingMs(), 'P1 #1C: recovery cooldown drains identically to 240').toBe(240);

    s.overheatUnlockBrightCooldownMs = 1e308;
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(
      s.overheatUnlockBrightCooldownMs,
      'P1 #1C: finite 1e308 cooldown clamps to 340 BEFORE subtracting 100ms -> 240ms',
    ).toBe(240);

    s.events.emit('shutdown');
  });

  it('5. [M5-3 Audit P1 #2] clears overheatRecoveryFx & overheatUnlockReticleMs on openArmory / enterBossIntroPhase (preserving 340ms cooldown) and gates drawTurret to active non-overheated combat', () => {
    const { s, worldGfx, wglFx } = createSceneForTurret('ashrain');
    const sExt = s as unknown as {
      armoryOpen: boolean;
      devTurretOverride: unknown;
      openArmory(inputLockMs?: number): void;
      enterBossIntroPhase(): void;
      renderWorld(alpha: number): void;
      worldGfx: unknown;
      fxGfx: unknown;
    };

    // 5A. openArmory() clears active overheatRecoveryFx & overheatUnlockReticleMs while retaining 340ms bright cooldown
    sExt.devTurretOverride = null;
    s.overheatRecoveryFx.clear();
    s.overheatUnlockBrightCooldownMs = 0;
    s.consumeSimEvents([makeOverheatEvent(false, 80)]);
    expect(s.overheatRecoveryFx.isActive()).toBe(true);
    expect(s.overheatUnlockReticleMs).toBeGreaterThan(0);

    sExt.openArmory(0);
    expect(sExt.armoryOpen, 'P1 #2A precondition: openArmory actually opened').toBe(true);
    expect(s.overheatRecoveryFx.isActive(), 'P1 #2A: openArmory clears active overheatRecoveryFx').toBe(false);
    expect(s.overheatUnlockReticleMs, 'P1 #2A: openArmory clears overheatUnlockReticleMs').toBe(0);
    expect(
      s.overheatRecoveryFx.getBrightCooldownRemainingMs(),
      'P1 #2A: openArmory preserves 340ms bright cooldown',
    ).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
    sExt.armoryOpen = false;

    // 5B. enterBossIntroPhase() clears active overheatRecoveryFx & overheatUnlockReticleMs while retaining 340ms cooldown
    s.overheatRecoveryFx.clear();
    s.overheatUnlockBrightCooldownMs = 0;
    s.consumeSimEvents([makeOverheatEvent(false, 85)]);
    expect(s.overheatRecoveryFx.isActive()).toBe(true);
    sExt.enterBossIntroPhase();
    expect(s.overheatRecoveryFx.isActive(), 'P1 #2B: enterBossIntroPhase clears overheatRecoveryFx').toBe(false);
    expect(s.overheatUnlockReticleMs, 'P1 #2B: enterBossIntroPhase clears overheatUnlockReticleMs').toBe(0);
    expect(
      s.overheatRecoveryFx.getBrightCooldownRemainingMs(),
      'P1 #2B: enterBossIntroPhase preserves 340ms cooldown',
    ).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);

    // 5C. drawTurret render gate suppresses active overheatRecoveryFx when armoryOpen, non-combat phase, or turret.overheated
    s.overheatRecoveryFx.clear();
    s.overheatUnlockBrightCooldownMs = 0;
    s.sim.phase = 'combat';
    s.sim.turret.overheated = false;
    s.consumeSimEvents([makeOverheatEvent(false, 90)]);
    expect(s.overheatRecoveryFx.isActive()).toBe(true);

    // armoryOpen === true -> 0 recovery shapes
    sExt.armoryOpen = true;
    wglFx.clear();
    s.drawTurret(worldGfx, wglFx, -Math.PI * 0.5, 0);
    expect(
      wglFx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX || sh.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX),
      'P1 #2C: drawTurret suppresses recovery FX while armoryOpen',
    ).toBe(false);
    sExt.armoryOpen = false;

    // boss_intro / intermission -> 0 recovery shapes
    for (const nonCombatPhase of ['boss_intro', 'intermission'] as const) {
      s.sim.phase = nonCombatPhase;
      wglFx.clear();
      s.drawTurret(worldGfx, wglFx, -Math.PI * 0.5, 0);
      expect(
        wglFx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX || sh.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX),
        `P1 #2C: drawTurret suppresses recovery FX during ${nonCombatPhase}`,
      ).toBe(false);
    }
    s.sim.phase = 'combat';

    // turret.overheated === true -> 0 recovery shapes
    s.sim.turret.overheated = true;
    wglFx.clear();
    s.drawTurret(worldGfx, wglFx, -Math.PI * 0.5, 0);
    expect(
      wglFx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX || sh.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX),
      'P1 #2C: drawTurret suppresses recovery FX while turret is overheated',
    ).toBe(false);
    s.sim.turret.overheated = false;

    s.events.emit('shutdown');
  });

  it('6. [M5-3 Audit P2 #3] renders overheatRecoveryFx strictly above bright impactRings dark backing in renderWorld() with zero SimState mutation', () => {
    const { s, worldGfx, wglFx: fxOrder } = createSceneForTurret('ashrain');
    const sExt = s as unknown as {
      hitImpactRingBrightCooldownMs: number;
      breachFlashMs: number;
      renderInterp: { snap(sim: SimState): void };
      renderWorld(alpha: number): void;
      worldGfx: unknown;
      fxGfx: unknown;
    };

    s.sim.phase = 'combat';
    s.sim.turret.overheated = false;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.overheatRecoveryFx.clear();
    s.overheatUnlockBrightCooldownMs = 0;
    sExt.hitImpactRingBrightCooldownMs = 0;
    s.consumeSimEvents([makeOverheatEvent(false, 100)]);
    sExt.renderInterp.snap(s.sim);

    const hashBefore = hashSimState(s.sim);
    sExt.worldGfx = worldGfx;
    sExt.fxGfx = fxOrder;

    // 6A. Clean frame (hasPriorWorldFxOverlay=false): impactRing Pass-1 dark backing routes to worldGfx (depth 10 < fxGfx 20)
    // and Pass-2 foreground ring paints on fxGfx strictly BEFORE overheatRecoveryFx!
    sExt.breachFlashMs = 0;
    worldGfx.clear();
    fxOrder.clear();
    sExt.renderWorld(1);

    expect(hashSimState(s.sim), 'P2 #3: renderWorld never mutates SimState').toBe(hashBefore);
    expect(fxOrder.nonFiniteArgs).toBe(0);
    expect(fxOrder.strokePathCalls).toBe(0);
    expect(
      worldGfx.shapes.some((sh) => sh.color === 0x0d1015),
      'P2 #3A: clean-frame impactRing dark backing sits beneath fxGfx on worldGfx',
    ).toBe(true);
    expect(
      fxOrder.shapes.some((sh) => sh.color === 0x0d1015),
      'P2 #3A: zero 0x0d1015 ring backing on fxGfx cutting over overheatRecoveryFx',
    ).toBe(false);
    expect(
      worldGfx.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_BACKING_HEX),
      'P2 #3A: clean-frame overheatRecoveryFx dark backing sits beneath fxGfx on worldGfx (Plan-A darkAfterBright=0)',
    ).toBe(true);
    expect(
      fxOrder.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_BACKING_HEX),
      'P2 #3A: zero 0x0f172a recovery dark backing emitted after bright impactRing foreground on fxGfx',
    ).toBe(false);
    const cleanRecoveryCoreIdx = fxOrder.shapes.findIndex(
      (sh) => sh.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX,
    );
    expect(
      cleanRecoveryCoreIdx,
      'P2 #3A: overheatRecoveryFx bright core renders after impactRing foreground on fxGfx',
    ).toBeGreaterThan(0);

    // 6B. Prior-overlay frame (breachFlashMs > 0 => dark backings elevate onto fxGfx):
    // EVERY 0x0d1015 ring backing AND 0x0f172a recovery backing on fxGfx MUST finish strictly BEFORE overheatRecoveryFx foreground begins!
    sExt.breachFlashMs = 80;
    worldGfx.clear();
    fxOrder.clear();
    sExt.renderWorld(1);
    sExt.breachFlashMs = 0;

    expect(fxOrder.nonFiniteArgs).toBe(0);
    expect(fxOrder.strokePathCalls).toBe(0);
    const firstRecoveryFgIdx = fxOrder.shapes.findIndex(
      (sh) =>
        sh.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX ||
        sh.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX,
    );
    const lastRingDarkBackIdx = fxOrder.shapes.reduce(
      (acc, sh, idx) => (sh.color === 0x0d1015 ? idx : acc),
      -1,
    );
    const lastRecoveryBackIdx = fxOrder.shapes.reduce(
      (acc, sh, idx) => (sh.color === OVERHEAT_RECOVERY_BACKING_HEX ? idx : acc),
      -1,
    );
    expect(firstRecoveryFgIdx, 'P2 #3B: overheatRecoveryFx foreground shapes emitted in renderWorld').toBeGreaterThanOrEqual(0);
    expect(lastRingDarkBackIdx, 'P2 #3B: elevated bright impactRing 0x0d1015 dark backing emitted on fxGfx').toBeGreaterThanOrEqual(0);
    expect(lastRecoveryBackIdx, 'P2 #3B: elevated overheatRecoveryFx 0x0f172a dark backing emitted on fxGfx').toBeGreaterThanOrEqual(0);
    expect(
      lastRingDarkBackIdx,
      'P2 #3B: elevated bright impactRing 0x0d1015 dark backing MUST finish strictly BEFORE overheatRecoveryFx foreground begins',
    ).toBeLessThan(firstRecoveryFgIdx);
    expect(
      lastRecoveryBackIdx,
      'P2 #3B: elevated overheatRecoveryFx 0x0f172a dark backing MUST finish strictly BEFORE overheatRecoveryFx foreground begins',
    ).toBeLessThan(firstRecoveryFgIdx);

    s.events.emit('shutdown');
  });
});
