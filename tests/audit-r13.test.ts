import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BossDeathFxController,
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/index';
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
            SPACE: 32,
            R: 82,
            M: 77,
            V: 86,
            B: 66,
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
  };
});

import { AshtideScene } from '../src/game/AshtideScene';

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

class R13MockGraphics {
  public fillCalls: Array<{ color: number; alpha: number }> = [];
  public fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
  public strokeRects: Array<{ x: number; y: number; w: number; h: number; width: number; color: number; alpha: number }> = [];
  public lineCalls: Array<{ width: number; color: number; alpha: number }> = [];
  public strokePathCount = 0;
  public fillPathCount = 0;
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;

  constructor(enableFastTriangle = false) {
    if (enableFastTriangle) {
      (this as unknown as { fillTriangle: () => R13MockGraphics }).fillTriangle = () => this;
    }
  }

  public clear(): this {
    this.fillCalls = [];
    this.fillRects = [];
    this.strokeRects = [];
    this.lineCalls = [];
    this.strokePathCount = 0;
    this.fillPathCount = 0;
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
    this.fillRects.push({ x, y, w, h, color: this.lastFillColor, alpha: this.lastFillAlpha });
    return this;
  }

  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.strokeRects.push({
      x,
      y,
      w,
      h,
      width: this.lastLineWidth,
      color: this.lastLineColor,
      alpha: this.lastLineAlpha,
    });
    return this;
  }

  public beginPath(): this {
    return this;
  }
  public moveTo(): this {
    return this;
  }
  public lineTo(): this {
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    this.fillPathCount += 1;
    return this;
  }
  public strokePath(): this {
    this.strokePathCount += 1;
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
  public scale(): this {
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

class R13MockText {
  public text: string;
  public x: number;
  public y: number;
  public depth = 0;
  public visible = true;
  public alpha = 1;
  public style = { color: '#ffffff', fontSize: '14px', resolution: 2 };
  public context = { measureText: (s: string) => ({ width: s.length * 8 }) };

  constructor(x: number, y: number, text: string) {
    this.x = x;
    this.y = y;
    this.text = text;
  }

  public get width(): number {
    return this.text.length * 16;
  }

  public setOrigin(): this {
    return this;
  }
  public setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  public setText(t: string): this {
    this.text = t;
    return this;
  }
  public setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  public setAlpha(a: number): this {
    this.alpha = a;
    return this;
  }
  public setColor(c: string): this {
    this.style.color = c;
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setResolution(r: number): this {
    this.style.resolution = r;
    return this;
  }
  public setFontSize(): this {
    return this;
  }
  public setStroke(): this {
    return this;
  }
  public setStyle(): this {
    return this;
  }
  public destroy(): void {}
}

class R13MockImage {
  public visible = true;
  public setOrigin(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  public setPosition(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setAlpha(): this {
    return this;
  }
  public setTexture(): this {
    return this;
  }
  public destroy(): void {}
}

function attachSceneMocks(scene: AshtideScene, fastWorldGfx = true): {
  worldGfx: R13MockGraphics;
  fxGfx: R13MockGraphics;
  hudGfx: R13MockGraphics;
  a11yPillsGfx: R13MockGraphics;
} {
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
      graphics: () => new R13MockGraphics(fastWorldGfx),
      text: (x: number, y: number, text: string) => new R13MockText(x, y, text),
      image: () => new R13MockImage(),
    },
    make: {
      graphics: () => new R13MockGraphics(false),
    },
    textures: {
      exists: (key: string) => textures.has(key),
      createCanvas: (key: string) => {
        const obj = { getContext: () => ctxMock, refresh() {} };
        textures.set(key, obj);
        return obj;
      },
      remove: (key: string) => {
        textures.delete(key);
      },
    },
    cameras: {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor() {},
        setOrigin() {
          return this;
        },
        setZoom() {
          return this;
        },
        setScroll(x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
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
    worldGfx: R13MockGraphics;
    fxGfx: R13MockGraphics;
    hudGfx: R13MockGraphics;
    a11yPillsGfx: R13MockGraphics;
  };
  return { worldGfx: s.worldGfx, fxGfx: s.fxGfx, hudGfx: s.hudGfx, a11yPillsGfx: s.a11yPillsGfx };
}

interface R13SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: R13MockGraphics;
  fxGfx: R13MockGraphics;
  hudGfx: R13MockGraphics;
  a11yPillsGfx: R13MockGraphics;
  aimX: number;
  aimY: number;
  visualTimeMs: number;
  breachFlashMs: number;
  breachFlashPeakScale: number;
  bossBarBoundsApplied: boolean;
  sweepCalloutTimerMs: number;
  overheatReticleLabel: R13MockText;
  sweepCalloutLabel: R13MockText;
  bossPresentation: import('../src/render/bossPresentation').BossPresentationController;
  bossDeathFx: BossDeathFxController;
  killClusterer: import('../src/render/killCluster').KillClusterer;
  cameraShake: {
    addImpulse(mag: number, angle?: number, dur?: number): number;
    getActivePulseCount(): number;
    reset(): void;
  };
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  showBanner(message: string, durationMs: number): void;
  syncDamageNumberTopBound(bossBarVisible: boolean): void;
  syncAsherByIdIndex(): void;
  spawnImpactRing(x: number, y: number, sr: number, er: number, color: number, life: number, alpha: number): void;
  renderWorld(alpha?: number): void;
  renderHud(): void;
  drawTurret(g: unknown, fx: unknown, angle: number, recoil: number): void;
  drawAsher(g: unknown, asher: Asher, rx?: number, ry?: number, activeCount?: number, lod?: string): void;
  drawBossHudAndWarning(g: unknown): void;
}

function makeCrawler(id: number, x = 270, y = 360): Asher {
  return {
    id,
    kind: 'ash-dragger',
    archetype: 'crawler',
    name: '灰行者',
    x,
    y,
    vx: 0,
    vy: 42,
    speed: 42,
    radius: 17,
    hp: 30,
    maxHp: 30,
    armor: 0,
    shield: 0,
    maxShield: 0,
    hardness: 0.2,
    contactDamage: 8,
    reward: 10,
    isBoss: false,
    entranceComplete: true,
    formIndex: 0,
    hitFlashMs: 0,
  };
}

function makeBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 900,
    kind: 'tidebringer-ironspine',
    archetype: 'warden',
    name: '铁脊执潮者',
    x: 270,
    y: 260,
    vx: 0,
    vy: 24,
    speed: 24,
    radius: 28.5,
    hp: 400,
    maxHp: 780,
    armor: 15,
    shield: 0,
    maxShield: 218,
    hardness: 0.45,
    contactDamage: 35,
    reward: 65,
    isBoss: true,
    entranceComplete: true,
    formIndex: 2,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-ironspine',
    escortAuraRadius: 105,
    ...overrides,
  };
}

function stubBrowserGlobals(): void {
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { search: '' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v);
        },
        removeItem: (k: string) => {
          storage.delete(k);
        },
      },
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 2,
      addEventListener() {},
      removeEventListener() {},
      matchMedia: () => ({ matches: false }),
      setTimeout,
      clearTimeout,
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      hidden: false,
      addEventListener() {},
      removeEventListener() {},
    },
  });
}

describe('R13 Retroactive Strict 5-Category Quality Audit Regressions', () => {
  beforeEach(() => {
    stubBrowserGlobals();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('R13-1: updateVisualEffects (killClusterer.flushReady / bossDeathFx) and stepSim coalesce into at most ONE cameraShake.addImpulse per rendered frame', () => {
    const scene = new AshtideScene();
    attachSceneMocks(scene, true);
    const s = scene as unknown as R13SceneAccess;

    s.sim.phase = 'combat';
    s.sim.ashers = Array.from({ length: 20 }, (_, i) => makeCrawler(701 + i, 140 + (i % 5) * 60, 260 + Math.floor(i / 5) * 32));
    s.syncAsherByIdIndex();
    s.cameraShake.reset();

    // Seed a 3-kill delayed cluster whose 55ms window is almost ready to flush inside updateVisualEffects
    s.killClusterer.push({ kind: 'ash-dragger', x: 220, y: 300, radius: 17, angle: -Math.PI / 2, overkillDamage: 5, isCrit: false, isBoss: false });
    s.killClusterer.push({ kind: 'ash-dragger', x: 245, y: 305, radius: 17, angle: -Math.PI / 2, overkillDamage: 5, isCrit: false, isBoss: false });
    s.killClusterer.push({ kind: 'ash-dragger', x: 270, y: 310, radius: 17, angle: -Math.PI / 2, overkillDamage: 5, isCrit: false, isBoss: false });
    s.killClusterer.flushReady(50, {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
    });

    // Inject a same-frame crit_kill event during the sim tick on this exact same rendered frame
    const origConsume = s.consumeSimEvents.bind(s);
    vi.spyOn(s, 'consumeSimEvents').mockImplementation(() =>
      origConsume([
        {
          type: 'kill',
          tick: 500,
          targetId: 701,
          kind: 'ash-dragger',
          x: 270,
          y: 360,
          radius: 17,
          angle: -Math.PI / 2,
          overkillDamage: 12,
          isCrit: true,
          isBoss: false,
          isSplit: false,
          reward: 10,
        },
      ]),
    );

    const impulseSpy = vi.spyOn(s.cameraShake, 'addImpulse');
    scene.update(1000, 17);

    // Must coalesce killClusterer flush + same-frame sim event into at most 1 addImpulse call per rendered frame
    expect(impulseSpy.mock.calls.length).toBeLessThanOrEqual(1);
    expect(s.cameraShake.getActivePulseCount()).toBeLessThanOrEqual(1);
  });

  it('R13-2: HUD overheat border, HUD breach frame, world breach strip & turret overheat halo enforce lum(0%) <= lum(50%) <= lum(100%) + WCAG >= 3.0:1, and Boss warning suppresses redundant overheat side bands', () => {
    const sampleCueLums = (
      flashEnabled: boolean,
      flashIntensity: number,
      breachPeakScale = 1,
    ) => {
      const scene = new AshtideScene();
      const { fxGfx, hudGfx } = attachSceneMocks(scene, false);
      const s = scene as unknown as R13SceneAccess;
      s.sim.phase = 'combat';
      s.sim.turret.overheated = true;
      s.sim.turret.heat = 100;
      s.breachFlashMs = 260;
      s.breachFlashPeakScale = breachPeakScale;
      s.visualTimeMs = 0; // sine midpoint / trough check
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };

      fxGfx.clear();
      hudGfx.clear();
      s.renderWorld(1);
      s.renderHud();

      // HUD overheat frame (x=1 or x=2.5) and breach frame (x=1 or x=3)
      const overheatFrame = hudGfx.strokeRects.find((r) => (r.x === 1 || r.x === 2.5) && r.w > 500 && r.h > 900);
      const breachFrames = hudGfx.strokeRects.filter((r) => (r.x === 1 || r.x === 3) && r.w > 500 && r.h > 900);
      const breachFrame = breachFrames[0];
      expect(overheatFrame).toBeDefined();
      expect(breachFrame).toBeDefined();

      // World defense-line breach accent line (width === 3 on fxGfx)
      const worldBreachLine = fxGfx.lineCalls.find((l) => l.width === 3);
      expect(worldBreachLine).toBeDefined();

      // Turret overheat halo ring (width 2.2 or 2.5 on fxGfx)
      const turretHalo = fxGfx.lineCalls.find((l) => l.width === 2.2 || l.width === 2.5);
      expect(turretHalo).toBeDefined();

      return {
        overheatLum: hexRelLum(blendOverBg(overheatFrame!.color, overheatFrame!.alpha, 0x181a1f)),
        overheatCr: contrastRatioHex(overheatFrame!.color, overheatFrame!.alpha, 0x181a1f),
        breachLum: hexRelLum(blendOverBg(breachFrame!.color, breachFrame!.alpha, 0x181a1f)),
        breachCr: contrastRatioHex(breachFrame!.color, breachFrame!.alpha, 0x181a1f),
        worldBreachLum: hexRelLum(blendOverBg(worldBreachLine!.color, worldBreachLine!.alpha, 0x16181d)),
        worldBreachCr: contrastRatioHex(worldBreachLine!.color, worldBreachLine!.alpha, 0x25282f),
        turretHaloLum: hexRelLum(blendOverBg(turretHalo!.color, turretHalo!.alpha, 0x2f343e)),
        turretHaloCr: contrastRatioHex(turretHalo!.color, turretHalo!.alpha, 0x2f343e),
      };
    };

    const r0 = sampleCueLums(false, 0, 1);
    const r50 = sampleCueLums(true, 0.5, 1);
    const r100 = sampleCueLums(true, 1.0, 1);

    // Also verify anti-strobe repeat breaches (breachFlashPeakScale = 0.32) scale Flash-OFF down cleanly (P1-5)
    // and never invert 0% > 50%/100% while Flash-ON stays WCAG >= 3.0:1
    const rep0 = sampleCueLums(false, 0, 0.32);
    const rep50 = sampleCueLums(true, 0.5, 0.32);
    const rep100 = sampleCueLums(true, 1.0, 0.32);
    expect(rep50.breachCr).toBeGreaterThanOrEqual(3.0);
    expect(rep100.breachCr).toBeGreaterThanOrEqual(3.0);
    expect(rep0.breachLum).toBeLessThanOrEqual(rep50.breachLum + 1e-6);
    expect(rep50.breachLum).toBeLessThanOrEqual(rep100.breachLum + 1e-6);

    // Every cue meets WCAG >= 3.0:1 across 0%/50%/100% and never inverts 0% > 50% or 50% > 100%
    for (const r of [r0, r50, r100]) {
      expect(r.overheatCr).toBeGreaterThanOrEqual(3.0);
      expect(r.breachCr).toBeGreaterThanOrEqual(3.0);
      expect(r.worldBreachCr).toBeGreaterThanOrEqual(3.0);
      expect(r.turretHaloCr).toBeGreaterThanOrEqual(3.0);
    }
    expect(r0.overheatLum).toBeLessThanOrEqual(r50.overheatLum + 1e-6);
    expect(r50.overheatLum).toBeLessThanOrEqual(r100.overheatLum + 1e-6);
    expect(r0.breachLum).toBeLessThanOrEqual(r50.breachLum + 1e-6);
    expect(r50.breachLum).toBeLessThanOrEqual(r100.breachLum + 1e-6);
    expect(r0.worldBreachLum).toBeLessThanOrEqual(r50.worldBreachLum + 1e-6);
    expect(r50.worldBreachLum).toBeLessThanOrEqual(r100.worldBreachLum + 1e-6);
    expect(r0.turretHaloLum).toBeLessThanOrEqual(r50.turretHaloLum + 1e-6);
    expect(r50.turretHaloLum).toBeLessThanOrEqual(r100.turretHaloLum + 1e-6);

    // Simultaneous overheat + Boss warning must NOT stack two full-height saturated red side bands
    const comboScene = new AshtideScene();
    const { hudGfx } = attachSceneMocks(comboScene, true);
    const sc = comboScene as unknown as R13SceneAccess;
    sc.sim.phase = 'combat';
    sc.sim.tide = 5;
    sc.sim.turret.overheated = true;
    sc.sim.turret.heat = 100;
    sc.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    sc.bossPresentation.update(
      {
        tide: 5,
        tideTick: 120,
        pendingSpawns: [
          {
            spawnAtTick: 180,
            laneX: 270,
            spec: {
              isBoss: true,
              name: '铁脊执潮者',
              tidebringerId: 'tidebringer-ironspine',
            },
          },
        ],
        activeBoss: null,
      },
      250,
      sc.accessibility,
    );
    expect(sc.bossPresentation.getState().warning.warningActive).toBe(true);
    hudGfx.clear();
    sc.renderHud();

    // Count tall left-edge red vignette bands (x === 0, w >= 14, h > 700, color === 0xef4444)
    const tallLeftRedBands = hudGfx.fillRects.filter(
      (r) => r.x === 0 && r.w >= 14 && r.h > 700 && r.color === 0xef4444,
    );
    let combinedAlpha = 0;
    for (const b of tallLeftRedBands) {
      combinedAlpha = 1 - (1 - combinedAlpha) * (1 - b.alpha);
    }
    expect(tallLeftRedBands.length).toBeLessThanOrEqual(1);
    expect(combinedAlpha).toBeLessThanOrEqual(0.36);
  });

  it('R13-3: impactRings, bossDeathFx shock rings, and Boss Form 2 core enforce strict lum(0%) <= lum(50%) <= lum(100%)', () => {
    // 1. impactRings (normal kill + Boss lunge_surge)
    const sampleRing = (color: number, alpha: number, flashEnabled: boolean, flashIntensity: number) => {
      const scene = new AshtideScene();
      const { fxGfx } = attachSceneMocks(scene, false);
      const s = scene as unknown as R13SceneAccess;
      s.sim.phase = 'combat';
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      s.spawnImpactRing(270, 360, 12, 48, color, 240, alpha);
      fxGfx.clear();
      s.renderWorld(1);
      const ringLine = fxGfx.lineCalls.find((l) => l.width >= 3.5);
      expect(ringLine).toBeDefined();
      return {
        lum: hexRelLum(blendOverBg(ringLine!.color, ringLine!.alpha, 0x25282f)),
        cr: contrastRatioHex(ringLine!.color, ringLine!.alpha, 0x25282f),
      };
    };

    for (const [col, a] of [
      [0xf8fafc, 0.56],
      [0xef4444, 0.72],
      [0xf97316, 0.72],
    ] as const) {
      const r0 = sampleRing(col, a, false, 0);
      const r50 = sampleRing(col, a, true, 0.5);
      const r100 = sampleRing(col, a, true, 1.0);
      expect(r0.cr).toBeGreaterThanOrEqual(3.0);
      expect(r50.cr).toBeGreaterThanOrEqual(3.0);
      expect(r100.cr).toBeGreaterThanOrEqual(3.0);
      expect(r0.lum).toBeLessThanOrEqual(r50.lum + 1e-6);
      expect(r50.lum).toBeLessThanOrEqual(r100.lum + 1e-6);
    }

    // 2. BossDeathFxController shock rings across onset AND late decay (progress 0.05..0.80, Stage 0 & Stage 1)
    const sampleBossRing = (flashEnabled: boolean, flashIntensity: number, elapsedMs: number) => {
      const ctrl = new BossDeathFxController();
      const a11y = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      ctrl.triggerBossDeath(
        270,
        260,
        44,
        { left: 50, right: 490, top: 74, bottom: 820 },
        12345,
        a11y,
      );
      ctrl.update(elapsedMs, a11y);
      const rings = ctrl.getActiveRingsView();
      return rings.map((ring) => ({
        lum: hexRelLum(blendOverBg(ring.color, ring.alpha, 0x25282f)),
        cr: contrastRatioHex(ring.color, ring.alpha, 0x25282f),
      }));
    };
    const brOnset0 = sampleBossRing(false, 0, 16)[0]!;
    const brOnset50 = sampleBossRing(true, 0.5, 16)[0]!;
    const brOnset100 = sampleBossRing(true, 1.0, 16)[0]!;
    expect(brOnset0.cr).toBeGreaterThanOrEqual(3.0);
    expect(brOnset0.lum).toBeLessThanOrEqual(brOnset50.lum + 1e-6);
    expect(brOnset50.lum).toBeLessThanOrEqual(brOnset100.lum + 1e-6);
    // Late decay monotonicity (progress >= 0.6 across Stage 0 + Stage 1 rings)
    for (const dt of [220, 320]) {
      const l0 = sampleBossRing(false, 0, dt);
      const l50 = sampleBossRing(true, 0.5, dt);
      const l100 = sampleBossRing(true, 1.0, dt);
      expect(l0.length).toBeGreaterThan(0);
      for (let i = 0; i < l0.length; i += 1) {
        expect(l0[i]!.lum).toBeLessThanOrEqual(l50[i]!.lum + 1e-6);
        expect(l50[i]!.lum).toBeLessThanOrEqual(l100[i]!.lum + 1e-6);
      }
    }

    // 3. Boss Form 2 core pulse at sine trough must never dip below 0% steady alpha
    const sampleBossCoreAlpha = (flashEnabled: boolean, flashIntensity: number) => {
      const scene = new AshtideScene();
      const { worldGfx } = attachSceneMocks(scene, true);
      const s = scene as unknown as R13SceneAccess;
      const boss = makeBoss({ id: 900, formIndex: 2 });
      // Pick visualTimeMs hitting Math.sin(...) === -1 (trough)
      const radPerMs = (Math.PI * 2 * 1.83) / 1000;
      const k = Math.ceil((900 + Math.PI * 0.5) / (Math.PI * 2));
      s.visualTimeMs = (k * Math.PI * 2 - Math.PI * 0.5 - 900) / radPerMs;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      worldGfx.clear();
      s.drawAsher(worldGfx, boss, boss.x, boss.y, 1, 'elite');
      const coreFill = worldGfx.fillCalls.find((c) => c.color === 0xf97316);
      expect(coreFill).toBeDefined();
      return coreFill!.alpha;
    };
    const c0 = sampleBossCoreAlpha(false, 0);
    const c50 = sampleBossCoreAlpha(true, 0.5);
    const c100 = sampleBossCoreAlpha(true, 1.0);
    expect(c0).toBeLessThanOrEqual(c50 + 1e-6);
    expect(c50).toBeLessThanOrEqual(c100 + 1e-6);
  });

  it('R13-4: overheatReticleLabel stays above crit depth (>39) and clears active bossWarning banner (y=216..284); active sweepCalloutLabel repositions clear of bossWarning and bannerPlate', () => {
    const scene = new AshtideScene();
    attachSceneMocks(scene, true);
    const s = scene as unknown as R13SceneAccess;

    // 1. overheatReticleLabel depth must sit above crit numbers (depth 39)
    expect(s.overheatReticleLabel.depth).toBeGreaterThan(39);

    // 2. Active bossWarning banner (y=216..284) pushes overheatReticleLabel out of [202, 298]
    s.sim.phase = 'combat';
    s.sim.tide = 5;
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 100;
    s.aimX = 270;
    s.aimY = 220;
    s.bossPresentation.update(
      {
        tide: 5,
        tideTick: 120,
        pendingSpawns: [
          {
            spawnAtTick: 180,
            laneX: 270,
            spec: {
              isBoss: true,
              name: '铁脊执潮者',
              tidebringerId: 'tidebringer-ironspine',
            },
          },
        ],
        activeBoss: null,
      },
      250,
      s.accessibility,
    );
    expect(s.bossPresentation.getState().warning.warningActive).toBe(true);
    expect(s.bossPresentation.getState().warning.bannerAlpha).toBeGreaterThan(0.5);
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    const insideBossWarn = s.overheatReticleLabel.y > 202 && s.overheatReticleLabel.y < 298;
    expect(insideBossWarn).toBe(false);

    // 3. Active sweepCalloutLabel spawned at y=240 gets pushed below bossWarning (>= 298) when renderHud runs
    s.sweepCalloutTimerMs = 500;
    s.sweepCalloutLabel.setPosition(270, 240);
    s.sweepCalloutLabel.setVisible(true);
    s.renderHud();
    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(298);

    // 4. Active sweepCalloutLabel at y=140 gets pushed below bannerPlate when showBanner fires with Boss bar active
    s.bossPresentation.reset();
    s.syncDamageNumberTopBound(true);
    s.sweepCalloutTimerMs = 500;
    s.sweepCalloutLabel.setPosition(270, 140);
    s.sweepCalloutLabel.setVisible(true);
    s.showBanner('铁脊执潮者 · 形态二：裂脊召潮', 2200);
    expect(s.sweepCalloutLabel.y).toBeGreaterThanOrEqual(167);
  });

  it('R13-5: sim tick does not rebuild asherByIdMap twice, and static accessibility icon pills avoid per-frame fillPath/strokePath on unchanged HUD frames', () => {
    const scene = new AshtideScene();
    const { hudGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R13SceneAccess;
    s.sim.phase = 'combat';
    s.sim.ashers = Array.from({ length: 20 }, (_, i) => makeCrawler(801 + i));

    // 1. One sim tick in scene.update() must call syncAsherByIdIndex at most once
    const syncSpy = vi.spyOn(s, 'syncAsherByIdIndex');
    scene.update(1000, 17);
    expect(syncSpy.mock.calls.length).toBeLessThanOrEqual(1);

    // 2. Repeated renderHud() calls with unchanged a11y state must NOT re-triangulate the 3 static a11y pills
    s.renderHud();
    hudGfx.clear();
    s.a11yPillsGfx.clear();
    s.renderHud();
    expect(hudGfx.fillPathCount).toBeLessThanOrEqual(3);
    expect(hudGfx.strokePathCount).toBeLessThanOrEqual(4);
    expect(s.a11yPillsGfx.fillPathCount).toBe(0);
    expect(s.a11yPillsGfx.strokePathCount).toBe(0);
  });

  it('R13-6: barrel thermal glow draws over a dark recessed vent slot and achieves blended WCAG >= 3.0:1 across redline, danger, and overheat for 0%/50%/100% flash', () => {
    const scenarios: ReadonlyArray<{ label: string; heat: number; overheated: boolean }> = [
      { label: 'redline-80', heat: 80, overheated: false },
      { label: 'danger-95', heat: 95, overheated: false },
      { label: 'overheat-100', heat: 100, overheated: true },
    ];

    for (const sc of scenarios) {
      const lums: number[] = [];
      for (const [flashEnabled, flashIntensity] of [
        [false, 0],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        const scene = new AshtideScene();
        const { worldGfx, fxGfx } = attachSceneMocks(scene, true);
        const s = scene as unknown as R13SceneAccess;
        s.sim.phase = 'combat';
        s.sim.turret.heat = sc.heat;
        s.sim.turret.overheated = sc.overheated;
        s.sim.turret.inRedlineZone = !sc.overheated && sc.heat >= 70 && sc.heat <= 90;
        s.visualTimeMs = 143;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };

        worldGfx.clear();
        fxGfx.clear();
        s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);

        // Must paint a dark recessed thermal vent slot (0x11151d) on worldGfx beneath the barrel glow
        const ventSlotFill = worldGfx.fillCalls.find((c) => c.color === 0x11151d && c.alpha >= 0.95);
        expect(ventSlotFill, `${sc.label} recessed vent slot`).toBeDefined();

        // Find the barrel thermal glow fill on fxGfx (last fillCall on fxGfx from drawTurret)
        const glowFill = fxGfx.fillCalls[fxGfx.fillCalls.length - 1];
        expect(glowFill, `${sc.label} glow fill`).toBeDefined();

        const underlyingBg = ventSlotFill!.color;
        const cr = contrastRatioHex(glowFill!.color, glowFill!.alpha, underlyingBg);
        const lum = hexRelLum(blendOverBg(glowFill!.color, glowFill!.alpha, underlyingBg));
        expect(cr, `${sc.label} flash=${flashIntensity} CR`).toBeGreaterThanOrEqual(3.0);
        lums.push(lum);
      }
      expect(lums[0]!, `${sc.label} 0% <= 50%`).toBeLessThanOrEqual(lums[1]! + 1e-6);
      expect(lums[1]!, `${sc.label} 50% <= 100%`).toBeLessThanOrEqual(lums[2]! + 1e-6);
    }
  });
});
