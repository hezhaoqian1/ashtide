import { describe, expect, it, vi } from 'vitest';
import {
  ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
  ArmorDeflectFxPool,
  DEFAULT_ACCESSIBILITY,
  KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS,
  KnockbackAfterimagePool,
  OVERHEAT_RECOVERY_BACKING_HEX,
  OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
  OVERHEAT_RECOVERY_CORE_FLASH_HEX,
  OVERHEAT_RECOVERY_CYAN_FLASH_HEX,
  OverheatRecoveryFxController,
  drawTurretMuzzleFlash,
  fillClippedTriangle,
  type GraphicsLike,
  type MuzzleFlashGraphicsLike,
  type TurretMuzzleFlashOptions,
} from '../src/render/index';
import { DEFENSE_LINE_Y, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, TURRET_X, TURRET_Y } from '../src/sim/constants';
import type { OverheatEvent, SimEvent } from '../src/sim/types';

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

class DualSpy {
  public readonly fills: Array<{ color: number; alpha: number }> = [];
  public readonly shapes: Array<{ color: number; alpha: number; pts: number }> = [];
  public triCount = 0;
  public polyCount = 0;
  public rectCount = 0;
  public strokePathCalls = 0;
  public maxAbsCoord = 0;
  public nonFiniteArgs = 0;
  private curColor = 0;
  private curAlpha = 1;
  private curPts = 0;
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => DualSpy;

  public constructor(mode: 'webgl' | 'canvas2d') {
    if (mode === 'webgl') {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.recordCoords(x0, y0, x1, y1, x2, y2);
        this.triCount += 1;
        this.shapes.push({ color: this.curColor, alpha: this.curAlpha, pts: 3 });
        return this;
      };
    }
  }

  private recordCoords(...vals: number[]): void {
    for (const v of vals) {
      if (!Number.isFinite(v)) {
        this.nonFiniteArgs += 1;
      } else {
        const a = Math.abs(v);
        if (a > this.maxAbsCoord) this.maxAbsCoord = a;
      }
    }
  }

  public clear(): this {
    this.fills.length = 0;
    this.shapes.length = 0;
    this.triCount = 0;
    this.polyCount = 0;
    this.rectCount = 0;
    this.strokePathCalls = 0;
    this.maxAbsCoord = 0;
    this.nonFiniteArgs = 0;
    this.curPts = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.curColor = color;
    this.curAlpha = alpha;
    this.fills.push({ color, alpha });
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.recordCoords(x, y, x + w, y + h);
    this.rectCount += 1;
    this.shapes.push({ color: this.curColor, alpha: this.curAlpha, pts: 4 });
    return this;
  }

  public beginPath(): this {
    this.curPts = 0;
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.recordCoords(x, y);
    this.curPts = 1;
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.recordCoords(x, y);
    this.curPts += 1;
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.polyCount += 1;
    this.shapes.push({ color: this.curColor, alpha: this.curAlpha, pts: this.curPts });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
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

  public strokeRect(): this {
    return this;
  }

  public destroy(): void {}
}

function makeFakeText() {
  const obj = {
    text: '',
    visible: false,
    x: 0,
    y: 0,
    width: 64,
    height: 16,
    alpha: 1,
    color: '#ffffff',
    style: {},
    setText(v: string) {
      obj.text = v;
      return obj;
    },
    setVisible(v: boolean) {
      obj.visible = v;
      return obj;
    },
    setPosition(x: number, y: number) {
      obj.x = x;
      obj.y = y;
      return obj;
    },
    setAlpha(a: number) {
      obj.alpha = a;
      return obj;
    },
    setColor(c: string) {
      obj.color = c;
      return obj;
    },
    setOrigin() {
      return obj;
    },
    setDepth() {
      return obj;
    },
    setScrollFactor() {
      return obj;
    },
    setLineSpacing() {
      return obj;
    },
    setFontSize() {
      return obj;
    },
    setScale() {
      return obj;
    },
    setAngle() {
      return obj;
    },
    setStroke() {
      return obj;
    },
    setStyle() {
      return obj;
    },
    setWordWrapWidth() {
      return obj;
    },
    setPadding() {
      return obj;
    },
    setBackgroundColor() {
      return obj;
    },
    setShadow() {
      return obj;
    },
    setAlign() {
      return obj;
    },
    destroy() {},
  };
  return obj;
}

function createSceneHarness() {
  const g = globalThis as Record<string, unknown>;
  g.window = {
    location: { search: '' },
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
  const s = scene as unknown as Record<string, unknown>;
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  s.events = {
    on: (ev: string, fn: (...args: unknown[]) => void) => {
      const list = listeners.get(ev) ?? [];
      list.push(fn);
      listeners.set(ev, list);
    },
    once: (ev: string, fn: (...args: unknown[]) => void) => {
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

describe('Audit R22 — Strict Red-Team Findings (#1..#8) Repro & Closure', () => {
  it('[P1 #1] drawTurretMuzzleFlash Canvas2D preserves MAX_SAFE_TURRET_CLIP_VERTEX (1_020_000) headroom parity with WebGL near ±1e6', () => {
    const opts: TurretMuzzleFlashOptions = {
      x: 999_995,
      y: 500,
      angle: 0,
      progress: 1,
      scale: 1,
      delivery: 'rapid_stream',
      inRedline: false,
      bright: true,
      flashVisible: true,
      flashIntensity: 1,
      clipBounds: { minX: 999_900, maxX: 1_000_000, minY: 0, maxY: 1000 },
    };
    const wgl = new DualSpy('webgl');
    const c2d = new DualSpy('canvas2d');
    drawTurretMuzzleFlash(wgl as unknown as MuzzleFlashGraphicsLike, opts);
    drawTurretMuzzleFlash(c2d as unknown as MuzzleFlashGraphicsLike, opts);
    expect(wgl.triCount).toBeGreaterThan(0);
    expect(c2d.polyCount, 'Canvas2D must clip & draw near ±1e6 with same 1_020_000 headroom as WebGL').toBeGreaterThan(0);
    expect(c2d.maxAbsCoord).toBeLessThanOrEqual(1_000_000);
    expect(c2d.nonFiniteArgs).toBe(0);
  });

  it('[P1 #3] enforces bidirectional 340ms WCAG 2.1 SC 2.3.1 cross-pool bright interlocks across overheatRecoveryFx, armorDeflectFxPool, knockbackAfterimages, and peer pools', () => {
    // 3A. Standalone pool notifyExternalBrightBurst APIs
    const deflectPool = new ArmorDeflectFxPool();
    expect(typeof deflectPool.notifyExternalBrightBurst).toBe('function');
    deflectPool.notifyExternalBrightBurst(340);
    expect(deflectPool.getBrightCooldownRemainingMs()).toBe(ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS);
    deflectPool.trigger({ x: 270, y: 400, impactAngle: -Math.PI / 2, hardness: 0.7 });
    expect(deflectPool.getActiveSnapshots()[0]!.bright).toBe(false);

    const kbPool = new KnockbackAfterimagePool();
    expect(typeof kbPool.notifyExternalBrightBurst).toBe('function');
    kbPool.notifyExternalBrightBurst(340);
    expect(kbPool.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
    kbPool.recordKnockback({
      fromX: 270,
      fromY: 420,
      toX: 270,
      toY: 390,
      radius: 14,
      tick: 10,
    });
    expect(kbPool.getActiveSnapshots()[0]!.bright).toBe(false);

    // 3B. Scene-level bidirectional interlocks
    const { s } = createSceneHarness();
    const sAny = s as Record<string, unknown>;
    const notifyPeer = (sAny.notifyCrossPoolBrightBurstOpened as (
      origin: string,
    ) => void).bind(s);
    const overheatFx = sAny.overheatRecoveryFx as OverheatRecoveryFxController;
    const armorDeflect = sAny.armorDeflectFxPool as ArmorDeflectFxPool;
    const knockback = sAny.knockbackAfterimages as KnockbackAfterimagePool;
    const hordeFx = sAny.hordeSpecialFx as { getBrightCooldownRemainingMs?(): number; notifyExternalBrightBurst(ms: number): void };

    // Peer shatter burst must lock overheatRecoveryFx, overheatUnlockBrightCooldownMs, armorDeflectFxPool, and knockbackAfterimages
    overheatFx.clear();
    armorDeflect.clear();
    knockback.clear();
    sAny.overheatUnlockBrightCooldownMs = 0;
    notifyPeer('shatter');
    expect(overheatFx.getBrightCooldownRemainingMs()).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
    expect(sAny.overheatUnlockBrightCooldownMs).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
    expect(armorDeflect.getBrightCooldownRemainingMs()).toBe(ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS);
    expect(knockback.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);

    // Conversely, bright overheat exit must lock peer pools (e.g., bossLawSweepBrightCooldownMs, armorDeflectFxPool, knockbackAfterimages, aegisDeflectedBoltBrightCooldownMs)
    overheatFx.clear();
    armorDeflect.clear();
    knockback.clear();
    sAny.overheatUnlockBrightCooldownMs = 0;
    sAny.bossLawSweepBrightCooldownMs = 0;
    sAny.aegisDeflectedBoltBrightCooldownMs = 0;
    sAny.hitImpactRingBrightCooldownMs = 0;
    const sim = sAny.sim as { phase: string; turret: { overheated: boolean } };
    sim.phase = 'combat';
    sim.turret.overheated = false;
    const ev: OverheatEvent = { type: 'overheat', tick: 200, entered: false };
    (sAny.consumeSimEvents as (events: readonly SimEvent[]) => void)([ev]);
    expect(sAny.bossLawSweepBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(sAny.aegisDeflectedBoltBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(armorDeflect.getBrightCooldownRemainingMs()).toBe(ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS);
    expect(knockback.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);

    // Conversely, bright armorDeflect trigger in consumeSimEvents must lock peer pools (including overheatRecoveryFx & knockbackAfterimages & bossLawSweepBrightCooldownMs)
    overheatFx.clear();
    armorDeflect.clear();
    knockback.clear();
    sAny.overheatUnlockBrightCooldownMs = 0;
    sAny.bossLawSweepBrightCooldownMs = 0;
    sAny.sceneBrightOpenedThisFrame = false;
    (sAny.consumeSimEvents as (events: readonly SimEvent[]) => void)([
      {
        type: 'hit',
        tick: 210,
        targetId: 999,
        x: 270,
        y: 360,
        angle: -Math.PI / 2,
        damage: 12,
        armorMitigated: 18,
        hardness: 0.7,
        isCrit: false,
      } as unknown as SimEvent,
    ]);
    expect(armorDeflect.getBrightCooldownRemainingMs()).toBe(ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS);
    expect(sAny.bossLawSweepBrightCooldownMs).toBeGreaterThanOrEqual(340);
    expect(overheatFx.getBrightCooldownRemainingMs()).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
    expect(knockback.brightCooldownRemainingMs).toBe(KNOCKBACK_BRIGHT_FLASH_COOLDOWN_MS);
    expect(sAny.sceneBrightOpenedThisFrame).toBe(true);
    expect(hordeFx).toBeDefined();

    (sAny.events as { emit(ev: string): void }).emit('shutdown');
  });

  it('[P2 #4] partial Canvas2D fxGfx missing beginPath/moveTo/lineTo does not throw on breachFlash or chainSweeps in renderWorld()', () => {
    const { s } = createSceneHarness();
    const sAny = s as Record<string, unknown>;
    const sim = sAny.sim as { phase: string };
    sim.phase = 'combat';
    sAny.breachFlashMs = 120;
    const sweeps = sAny.chainSweeps as Array<Record<string, unknown>>;
    sweeps[0] = {
      active: true,
      elapsedMs: 10,
      lifeMs: 240,
      tier: 'collapse',
      x: 270,
      y: 350,
      spanRadius: 48,
      ringAlpha: 0.9,
      bright: true,
      pointCount: 3,
      xs: [240, 270, 300],
      ys: [320, 350, 380],
    };
    sweeps[1] = {
      active: true,
      elapsedMs: 10,
      lifeMs: 240,
      tier: 'chain',
      x: 260,
      y: 340,
      spanRadius: 42,
      ringAlpha: 0.6,
      bright: false,
      pointCount: 2,
      xs: [240, 290],
      ys: [330, 360],
    };

    const partialFx = {
      clear() {
        return this;
      },
      fillStyle() {
        return this;
      },
      fillRect() {
        return this;
      },
      lineStyle() {
        return this;
      },
      strokePath() {
        return this;
      },
      // Intentionally omits beginPath, moveTo, lineTo, fillTriangle
    };
    sAny.fxGfx = partialFx;
    sAny.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    expect(() => (sAny.renderWorld as (a: number) => void)(1)).not.toThrow();

    // Also test chainSweeps bright + throttled without breachFlash
    sAny.breachFlashMs = 0;
    expect(() => (sAny.renderWorld as (a: number) => void)(1)).not.toThrow();

    sAny.breachFlashMs = 120;
    sAny.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    expect(() => (sAny.renderWorld as (a: number) => void)(1)).not.toThrow();

    (sAny.events as { emit(ev: string): void }).emit('shutdown');
  });

  it('[P2 #5] rejects post-clip zero-area corner slivers in fillClippedTriangle & drawTurretMuzzleFlash with 0 orphan fillStyle and 0 draws on WebGL & Canvas2D', () => {
    const wgl = new DualSpy('webgl');
    const c2d = new DualSpy('canvas2d');
    // Triangle grazing corner (50, 74) with post-clip area 0.5e-24
    fillClippedTriangle(
      wgl as unknown as GraphicsLike,
      40,
      84 + 1e-12,
      60,
      64 + 1e-12,
      40,
      64,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    fillClippedTriangle(
      c2d as unknown as GraphicsLike,
      40,
      84 + 1e-12,
      60,
      64 + 1e-12,
      40,
      64,
      ROAD_LEFT,
      ROAD_RIGHT,
      TOP_ENGAGE_Y,
      DEFENSE_LINE_Y,
    );
    expect(wgl.triCount).toBe(0);
    expect(c2d.polyCount).toBe(0);
  });

  it('[P2 #6] bounds scale and backingPadPx in unclipped drawTurretMuzzleFlash so GPU Float32 coordinates never overflow', () => {
    const spyHugeScale = new DualSpy('webgl');
    drawTurretMuzzleFlash(spyHugeScale as unknown as MuzzleFlashGraphicsLike, {
      x: 270,
      y: 800,
      angle: 0,
      progress: 1,
      scale: 1e39,
      delivery: 'rapid_stream',
      inRedline: false,
      bright: true,
      flashVisible: true,
      flashIntensity: 1,
    });
    expect(spyHugeScale.triCount).toBe(0);
    expect(spyHugeScale.fills.length).toBe(0);

    const spyHugePad = new DualSpy('webgl');
    drawTurretMuzzleFlash(spyHugePad as unknown as MuzzleFlashGraphicsLike, {
      x: 270,
      y: 800,
      angle: 0,
      progress: 1,
      scale: 1,
      delivery: 'rapid_stream',
      inRedline: false,
      bright: true,
      flashVisible: true,
      flashIntensity: 1,
      passMode: 'backing',
      backingPadPx: 1e39,
    });
    expect(spyHugePad.triCount).toBe(0);
    expect(spyHugePad.fills.length).toBe(0);
  });

  it('[P2 #7] guards visualTimeMs=NaN/+Infinity against defeating sampleThrottleRedlineState memoization and Boss HP text throttle', () => {
    const { s } = createSceneHarness();
    const sAny = s as Record<string, unknown>;
    const sampleThrottle = (sAny.sampleThrottleRedlineState as () => unknown).bind(s);

    // NaN visualTimeMs must normalize to 0 so throttleCacheVisualTimeMs stays finite (0 === 0 hits cache)
    sAny.visualTimeMs = Number.NaN;
    sampleThrottle();
    expect(Number.isFinite(sAny.throttleCacheVisualTimeMs as number)).toBe(true);
    expect(sAny.throttleCacheVisualTimeMs).toBe(0);

    // +Infinity visualTimeMs must never poison lastBossBarHpTextUpdateMs when bar is visible & updating
    sAny.visualTimeMs = Number.POSITIVE_INFINITY;
    sAny.lastBossBarHpTextUpdateMs = 1000;
    sAny.lastBossBarHpCeil = 950;
    const sim = sAny.sim as {
      phase: string;
      ashers: Array<Record<string, unknown>>;
    };
    sim.phase = 'combat';
    sim.ashers.push({
      id: 777,
      kind: 'tidebringer-ironspine',
      name: '执潮者·铁脊',
      archetype: 'warden',
      x: TURRET_X,
      y: 220,
      vx: 0,
      vy: 20,
      radius: 48,
      hp: 900,
      maxHp: 1000,
      shield: 0,
      maxShield: 0,
      armor: 0,
      hardness: 0,
      speed: 20,
      contactDamage: 10,
      reward: 100,
      isBoss: true,
      formIndex: 0,
      entranceComplete: true,
      hitFlashMs: 0,
    });
    const bar = (
      sAny.bossPresentation as {
        getState(): {
          bar: { visible: boolean; alpha: number; hpCurrent: number; hpMax: number; hpRatio: number };
        };
      }
    ).getState().bar;
    bar.visible = true;
    bar.alpha = 1;
    bar.hpCurrent = 900;
    bar.hpMax = 1000;
    bar.hpRatio = 0.9;
    const hudSpy = new DualSpy('webgl');
    sAny.hudGfx = hudSpy;
    (sAny.drawBossHudAndWarning as (g: unknown) => void)(hudSpy);
    expect(sAny.lastBossBarHpTextUpdateMs).toBe(0);
    expect(sAny.lastBossBarHpCeil).toBe(900);

    // Pre-poisoned +Infinity lastBossBarHpTextUpdateMs must not permanently block subsequent numeric updates
    sAny.lastBossBarHpTextUpdateMs = Number.POSITIVE_INFINITY;
    sAny.visualTimeMs = 1200;
    bar.hpCurrent = 850;
    bar.hpRatio = 0.85;
    (sAny.drawBossHudAndWarning as (g: unknown) => void)(hudSpy);
    expect(sAny.lastBossBarHpTextUpdateMs).toBe(1200);
    expect(sAny.lastBossBarHpCeil).toBe(850);

    (sAny.events as { emit(ev: string): void }).emit('shutdown');
  });

  it('[P2 #8] Plan-A Z-order: OverheatRecoveryFxController supports passMode and renderWorld emits 0x0f172a backing strictly BEFORE bright impactRings & muzzleFlash foregrounds', () => {
    // 8A. Controller passMode API
    const ctrl = new OverheatRecoveryFxController();
    ctrl.trigger({ x: TURRET_X, y: TURRET_Y, angle: -Math.PI / 2, barrelLength: 34, recoilTier: 'medium' });
    const spyBack = new DualSpy('webgl');
    ctrl.render(
      spyBack as unknown as GraphicsLike,
      { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: 906 },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 },
      'backing',
    );
    expect(spyBack.shapes.length).toBeGreaterThan(0);
    expect(spyBack.shapes.every((sh) => sh.color === OVERHEAT_RECOVERY_BACKING_HEX)).toBe(true);

    const spyFg = new DualSpy('webgl');
    ctrl.render(
      spyFg as unknown as GraphicsLike,
      { minX: ROAD_LEFT, maxX: ROAD_RIGHT, minY: TOP_ENGAGE_Y, maxY: 906 },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 },
      'foreground',
    );
    expect(spyFg.shapes.length).toBeGreaterThan(0);
    expect(spyFg.shapes.some((sh) => sh.color === OVERHEAT_RECOVERY_BACKING_HEX)).toBe(false);
    expect(
      spyFg.shapes.some(
        (sh) =>
          sh.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX ||
          sh.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX,
      ),
    ).toBe(true);

    // 8B. Scene renderWorld with concurrent overheat recovery + impact ring + muzzle flash:
    // ZERO 0x0f172a dark backing after ANY bright impact ring or muzzle flash foreground on fxGfx!
    const { s } = createSceneHarness();
    const sAny = s as Record<string, unknown>;
    const sim = sAny.sim as { phase: string; turret: { overheated: boolean } };
    sim.phase = 'combat';
    sim.turret.overheated = false;
    sAny.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    (sAny.overheatRecoveryFx as OverheatRecoveryFxController).clear();
    sAny.overheatUnlockBrightCooldownMs = 0;
    sAny.hitImpactRingBrightCooldownMs = 0;
    (sAny.consumeSimEvents as (events: readonly SimEvent[]) => void)([
      { type: 'overheat', tick: 300, entered: false } as OverheatEvent,
    ]);
    // Also arm a concurrent bright muzzleFlash
    sAny.muzzleFlash = {
      x: TURRET_X,
      y: TURRET_Y - 34,
      angle: -Math.PI / 2,
      remainingMs: 60,
      totalMs: 70,
      inRedline: false,
      bright: true,
    };
    const wglWorld = new DualSpy('webgl');
    const wglFx = new DualSpy('webgl');
    sAny.worldGfx = wglWorld;
    sAny.fxGfx = wglFx;
    sAny.breachFlashMs = 0;
    (sAny.renderWorld as (a: number) => void)(1);

    const lastBackingOnFx = wglFx.shapes.reduce(
      (acc, sh, idx) => (sh.color === OVERHEAT_RECOVERY_BACKING_HEX ? idx : acc),
      -1,
    );
    const firstBrightForegroundOnFx = wglFx.shapes.findIndex(
      (sh) =>
        sh.color === 0x7dd3fc ||
        sh.color === 0xf59e0b ||
        sh.color === 0xffffff ||
        sh.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX ||
        sh.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX,
    );
    expect(firstBrightForegroundOnFx).toBeGreaterThanOrEqual(0);
    expect(
      lastBackingOnFx,
      '0x0f172a overheatRecoveryFx backing must be elevated onto fxGfx during concurrent bright muzzleFlash',
    ).toBeGreaterThanOrEqual(0);
    expect(
      lastBackingOnFx,
      '0x0f172a overheatRecoveryFx backing on fxGfx MUST finish strictly BEFORE bright foregrounds',
    ).toBeLessThan(firstBrightForegroundOnFx);

    (sAny.events as { emit(ev: string): void }).emit('shutdown');
  });
});
