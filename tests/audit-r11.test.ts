import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BossDeathFxController,
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  computeBossVisualRadius,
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

class R11MockGraphics {
  public fillCalls: Array<{ color: number; alpha: number }> = [];
  public fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
  public strokeRects: Array<{ x: number; y: number; w: number; h: number; width: number; color: number; alpha: number }> = [];
  public lineCalls: Array<{ width: number; color: number; alpha: number }> = [];
  public pathPoints: Array<{ op: 'moveTo' | 'lineTo'; x: number; y: number }> = [];
  public fillTriangleCount = 0;
  public nanCount = 0;
  public strokePathCount = 0;
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;

  constructor(enableFastTriangle = false) {
    if (enableFastTriangle) {
      (this as unknown as {
        fillTriangle: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => R11MockGraphics;
      }).fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        if (
          !Number.isFinite(x0) ||
          !Number.isFinite(y0) ||
          !Number.isFinite(x1) ||
          !Number.isFinite(y1) ||
          !Number.isFinite(x2) ||
          !Number.isFinite(y2)
        ) {
          this.nanCount += 1;
        }
        this.fillTriangleCount += 1;
        return this;
      };
    }
  }

  public clear(): this {
    this.fillCalls = [];
    this.fillRects = [];
    this.strokeRects = [];
    this.lineCalls = [];
    this.pathPoints = [];
    this.fillTriangleCount = 0;
    this.nanCount = 0;
    this.strokePathCount = 0;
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

  public beginPath(): this { return this; }
  public moveTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.nanCount += 1;
    }
    this.pathPoints.push({ op: 'moveTo', x, y });
    return this;
  }
  public lineTo(x: number, y: number): this {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.nanCount += 1;
    }
    this.pathPoints.push({ op: 'lineTo', x, y });
    return this;
  }
  public closePath(): this { return this; }
  public fillPath(): this { return this; }
  public strokePath(): this {
    this.strokePathCount += 1;
    return this;
  }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setScale(): this { return this; }
  public scale(): this { return this; }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

class R11MockText {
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

class R11MockImage {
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
  worldGfx: R11MockGraphics;
  fxGfx: R11MockGraphics;
  hudGfx: R11MockGraphics;
  overlayGfx: R11MockGraphics;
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
      graphics: () => new R11MockGraphics(fastWorldGfx),
      text: (x: number, y: number, text: string) => new R11MockText(x, y, text),
      image: () => new R11MockImage(),
    },
    make: {
      graphics: () => new R11MockGraphics(false),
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
    worldGfx: R11MockGraphics;
    fxGfx: R11MockGraphics;
    hudGfx: R11MockGraphics;
    overlayGfx: R11MockGraphics;
  };
  return {
    worldGfx: s.worldGfx,
    fxGfx: s.fxGfx,
    hudGfx: s.hudGfx,
    overlayGfx: s.overlayGfx,
  };
}

interface R11SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: R11MockGraphics;
  fxGfx: R11MockGraphics;
  hudGfx: R11MockGraphics;
  aimX: number;
  aimY: number;
  visualTimeMs: number;
  bossBarBoundsApplied: boolean;
  overheatReticleLabel: R11MockText;
  sweepCalloutLabel: R11MockText;
  bossDeathFx: BossDeathFxController;
  bossPresentation: import('../src/render/bossPresentation').BossPresentationController;
  damageNumberPool: DamageNumberPool;
  cameraShake: {
    addImpulse: (...args: unknown[]) => number;
    getActivePulseCount: () => number;
  };
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  renderWorld(alpha?: number): void;
  renderHud(): void;
  drawAsher(g: unknown, asher: Asher, rx?: number, ry?: number, activeCount?: number, lod?: string): void;
  drawTurret(g: unknown, fx: unknown, aimAngle: number, recoilOffset: number): void;
  drawBossWarningCorridor(g: unknown, laneX: number, alpha: number, color: number, chevronPhase: number): void;
  drawBossDeathExplosions(fx: unknown, flashVisible: boolean): void;
  drawBossHudAndWarning(g: unknown): void;
  sampleThrottleRedlineState(): unknown;
}

function makeIronspineBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 888,
    kind: 'tidebringer-ironspine',
    archetype: 'warden',
    name: '铁脊执潮者',
    x: 270,
    y: 148,
    vx: 0,
    vy: 30,
    speed: 30,
    radius: 28.5,
    hp: 780,
    maxHp: 780,
    armor: 15,
    shield: 218,
    maxShield: 218,
    hardness: 0.9,
    contactDamage: 35,
    reward: 65,
    isBoss: true,
    entranceComplete: true,
    formIndex: 1,
    hitFlashMs: 0,
    tidebringerId: 'tidebringer-ironspine',
    escortAuraRadius: 105,
    ...overrides,
  };
}

describe('R11 5-category audit regressions (R11-1 through R11-6)', () => {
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

  it('[R11-1] fires exactly ONE primary camera shake impulse across paired crit hit + Boss kill + unfreeze frame (single authority)', () => {
    const scene = new AshtideScene();
    attachSceneMocks(scene, false);
    const s = scene as unknown as R11SceneAccess;
    const addSpy = vi.spyOn(s.cameraShake, 'addImpulse');

    // Paired crit hit + Boss kill matching exact stepSim emission on a critical killing blow
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 4500,
        targetId: 888,
        damage: 96,
        shieldDamage: 0,
        hpDamage: 96,
        armorMitigated: 0,
        hardness: 0.9,
        flashMs: 36,
        isCrit: true,
        x: 270,
        y: 340,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
      {
        type: 'kill',
        tick: 4500,
        targetId: 888,
        kind: 'tidebringer-ironspine',
        x: 270,
        y: 340,
        radius: 28.5,
        angle: -Math.PI / 2,
        overkillDamage: 15,
        isCrit: true,
        isBoss: true,
        isSplit: false,
        reward: 65,
      },
    ]);
    // First unfreeze tick after 115ms boss-kill hitstop
    s.updateVisualEffects(16.67, 16.67, 0);

    expect(addSpy).toHaveBeenCalledTimes(1);
    expect(s.cameraShake.getActivePulseCount()).toBe(1);
  });

  it('[R11-2] renders Boss death non-flash cue ring, scales spark rays by flashIntensity, avoids 0%>50% core inversion & caps stacked core opacity <= 0.62', () => {
    // 1. Non-flash Boss death must populate nonFlashCueRadius > 2 and draw cue ring (not dead code)
    const sceneOff = new AshtideScene();
    const { fxGfx: fxOff } = attachSceneMocks(sceneOff, false);
    const sOff = sceneOff as unknown as R11SceneAccess;
    sOff.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    sOff.bossDeathFx.triggerBossDeath(270, 360, 44, { left: 50, right: 490, top: 66, bottom: 820 }, 111);
    sOff.updateVisualEffects(16, 16, 0);
    fxOff.clear();
    sOff.drawBossDeathExplosions(fxOff, false);
    // Stage 0 spawns 1 shock ring + 1 non-flash silhouette cue ring (lineWidth 3.2) => >= 2 ring lineStyle calls with 0xd4a56a
    const cueRingLine = fxOff.lineCalls.find(
      (l) => l.color === 0xd4a56a && Math.abs(l.width - 3.2) < 0.05,
    );
    expect(cueRingLine).toBeDefined();

    // 2. Spark rays at flashIntensity=0.5 must be dimmer than flashIntensity=1.0
    const measureBlastDraw = (a11y: AccessibilitySettings) => {
      const sc = new AshtideScene();
      const { fxGfx } = attachSceneMocks(sc, false);
      const acc = sc as unknown as R11SceneAccess;
      acc.accessibility = a11y;
      acc.bossDeathFx.triggerBossDeath(270, 360, 44, { left: 50, right: 490, top: 66, bottom: 820 }, 111);
      acc.updateVisualEffects(16, 16, 0);
      fxGfx.clear();
      acc.drawBossDeathExplosions(fxGfx, a11y.flashEnabled && a11y.flashIntensity > 0);
      const rayAlpha =
        fxGfx.lineCalls.find((l) => Math.abs(l.width - 2.2) < 0.05)?.alpha ?? 0;
      const coreFills = fxGfx.fillCalls.filter(
        (f) => f.color === 0xffb454 || f.color === 0xfef08a,
      );
      let combinedCoreOpacity = 0;
      for (const f of coreFills) {
        combinedCoreOpacity = 1 - (1 - combinedCoreOpacity) * (1 - f.alpha);
      }
      return { rayAlpha, combinedCoreOpacity };
    };
    const full = measureBlastDraw({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 });
    const half = measureBlastDraw({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 });

    expect(half.rayAlpha).toBeLessThan(full.rayAlpha - 0.15);
    expect(full.combinedCoreOpacity).toBeLessThanOrEqual(0.62 + 1e-6);

    // 3. Boss smoke embers must stay monotonic 0% <= 50% <= 100% with zero double-scaling
    const measureEmberLum = (a11y: AccessibilitySettings) => {
      const sc = new AshtideScene();
      const { worldGfx } = attachSceneMocks(sc, false);
      const acc = sc as unknown as R11SceneAccess & {
        drawBossScrapDebrisAndSmoke(g: unknown, flashVisible: boolean): void;
      };
      acc.accessibility = a11y;
      acc.bossDeathFx.triggerBossDeath(270, 360, 44, { left: 50, right: 490, top: 66, bottom: 820 }, 111, a11y);
      acc.updateVisualEffects(16, 16, 0);
      worldGfx.clear();
      acc.drawBossScrapDebrisAndSmoke(worldGfx, a11y.flashEnabled && a11y.flashIntensity > 0);
      const ember = worldGfx.fillCalls.find(
        (f) => f.color === 0xa8743c || f.color === 0xfbbf24 || f.color === 0xff8a3d || f.color === 0xf97316,
      );
      return ember ? hexRelLum(blendOverBg(ember.color, ember.alpha, 0x25282f)) : 0;
    };
    const emberOff = measureEmberLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
    const ember50 = measureEmberLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 });
    const ember100 = measureEmberLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 });
    expect(emberOff).toBeGreaterThan(0);
    expect(ember50).toBeGreaterThanOrEqual(emberOff);
    expect(ember100).toBeGreaterThanOrEqual(ember50);
  });

  it('[R11-3] prevents 0%>50% brightness inversion across onset & trough/mid/peak pulse angles, enforces >= 3.0:1 phase borders, and removes walk-in & corridor hard-snaps', () => {
    const asphalt = 0x25282f;
    const measureWarningBorder = (
      a11y: AccessibilitySettings,
      visualTimeMs: number,
      tideTick = 100,
    ) => {
      const sc = new AshtideScene();
      const { hudGfx } = attachSceneMocks(sc, false);
      const acc = sc as unknown as R11SceneAccess;
      acc.accessibility = a11y;
      acc.sim.tide = 5;
      acc.sim.tideState.tideTick = tideTick;
      acc.sim.tideState.pendingSpawns = [
        {
          spawnAtTick: 180,
          laneX: 270,
          spec: {
            id: 'tidebringer-ironspine',
            archetype: 'warden',
            name: '铁脊执潮者',
            maxHp: 780,
            armor: 15,
            maxShield: 218,
            hardness: 0.9,
            speed: 30,
            radius: 28.5,
            contactDamage: 35,
            reward: 65,
            isBoss: true,
            tidebringerId: 'tidebringer-ironspine',
          },
        },
      ];
      acc.bossPresentation.update(
        {
          tide: 5,
          tideTick,
          pendingSpawns: acc.sim.tideState.pendingSpawns,
          activeBoss: null,
          visualTimeMs,
        },
        16,
        a11y,
      );
      hudGfx.clear();
      acc.drawBossHudAndWarning(hudGfx);
      const border = hudGfx.strokeRects.find((r) => r.w > 500 && r.h > 700);
      return border
        ? {
            lum: hexRelLum(blendOverBg(border.color, border.alpha, asphalt)),
            cr: contrastRatioHex(border.color, border.alpha, asphalt),
          }
        : { lum: 0, cr: 0 };
    };

    // Check both warning onset (tideTick=60 -> ticksUntilSpawn=120, warningProgress=0) and mid-warning (tideTick=100)
    // across trough (454.5ms), mid (0ms), and peak (151.5ms) of the 1.65 Hz cycle
    for (const tideTick of [60, 100]) {
      for (const sampleMs of [454.5, 0, 151.5]) {
        const off = measureWarningBorder({ ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 }, sampleMs, tideTick);
        const half = measureWarningBorder({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 }, sampleMs, tideTick);
        const full = measureWarningBorder({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 }, sampleMs, tideTick);
        expect(off.cr).toBeGreaterThanOrEqual(3.0);
        expect(half.cr).toBeGreaterThanOrEqual(3.0);
        expect(full.cr).toBeGreaterThanOrEqual(3.0);
        expect(half.lum).toBeGreaterThanOrEqual(off.lum);
        expect(full.lum).toBeGreaterThanOrEqual(half.lum);
      }
    }

    // Phase-switch border must meet >= 3.0:1 WCAG and remain monotonic 0% < 50% < 100% over asphalt
    const measurePhaseBorder = (a11y: AccessibilitySettings) => {
      const sc = new AshtideScene();
      const { hudGfx } = attachSceneMocks(sc, false);
      const acc = sc as unknown as R11SceneAccess;
      acc.accessibility = a11y;
      const boss = makeIronspineBoss({ y: 220, formIndex: 2, hp: 500 });
      acc.sim.ashers = [boss];
      acc.bossPresentation.update(
        { tide: 5, tideTick: 300, pendingSpawns: [], activeBoss: boss },
        16,
        a11y,
      );
      acc.bossPresentation.onPhaseChange(1, 2, a11y);
      hudGfx.clear();
      acc.drawBossHudAndWarning(hudGfx);
      const border = hudGfx.strokeRects.find((r) => r.w > 500 && r.h > 700);
      return border
        ? {
            lum: hexRelLum(blendOverBg(border.color, border.alpha, asphalt)),
            cr: contrastRatioHex(border.color, border.alpha, asphalt),
          }
        : { lum: 0, cr: 0 };
    };
    const phaseOff = measurePhaseBorder({ ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
    const phase50 = measurePhaseBorder({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 });
    const phase100 = measurePhaseBorder({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 });
    expect(phaseOff.cr).toBeGreaterThanOrEqual(3.0);
    expect(phase50.cr).toBeGreaterThanOrEqual(3.0);
    expect(phase100.cr).toBeGreaterThanOrEqual(3.0);
    expect(phase50.lum).toBeGreaterThan(phaseOff.lum);
    expect(phase100.lum).toBeGreaterThan(phase50.lum);

    // Walk-in tail taper (warningProgress = 1): edgePulseAlpha = 0.02 & warningIntensity = 0.04 must fade smoothly (< 0.15)
    const scTail = new AshtideScene();
    const { hudGfx: hudTail, worldGfx: worldTail } = attachSceneMocks(scTail, false);
    const accTail = scTail as unknown as R11SceneAccess;
    const warnRef = accTail.bossPresentation.getState().warning;
    warnRef.warningActive = true;
    warnRef.warningProgress = 1;
    warnRef.warningIntensity = 0.04;
    warnRef.edgePulseAlpha = 0.02;
    warnRef.edgeColor = 0xef4444;
    warnRef.edgeIsSteady = false;
    hudTail.clear();
    accTail.drawBossHudAndWarning(hudTail);
    const tailBorder = hudTail.strokeRects.find((r) => r.w > 500 && r.h > 700);
    expect(tailBorder?.alpha ?? 0).toBeLessThan(0.15);

    // Corridor walk-in exit taper: alpha = 0.02 must smoothly fade below 0.10 instead of hard-snapping at 0.74
    worldTail.clear();
    accTail.drawBossWarningCorridor(worldTail, 270, 0.02, 0xf97316, 0.25);
    const tailCorridor = worldTail.lineCalls.filter((l) => l.color === 0xf97316);
    expect(tailCorridor.length).toBeGreaterThanOrEqual(2);
    for (const l of tailCorridor) {
      expect(l.alpha).toBeLessThan(0.1);
    }
  });

  it('[R11-4] anchors Boss damage numbers to 44px visual radius, re-clamps active popups on setBounds, and clears Top Boss bar for overheat reticle', () => {
    // 1. Boss hit anchors to visual radius 44px instead of raw sim 28.5px
    const scene = new AshtideScene();
    attachSceneMocks(scene, false);
    const s = scene as unknown as R11SceneAccess;
    const boss = makeIronspineBoss({ y: 260 });
    s.sim.ashers = [boss];
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 200,
        targetId: boss.id,
        damage: 48,
        shieldDamage: 0,
        hpDamage: 48,
        armorMitigated: 0,
        hardness: 0.9,
        flashMs: 36,
        isCrit: true,
        x: 270,
        y: 260,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
    ]);
    // Advance reveal delay so crit popup is readable
    s.damageNumberPool.advancePendingReveals(200);
    const items = s.damageNumberPool.getActive();
    expect(items.length).toBeGreaterThanOrEqual(1);
    const bossVisualR = computeBossVisualRadius(boss.radius);
    expect(items[0]!.originY).toBeLessThanOrEqual(boss.y - bossVisualR + 1e-6);

    // 2. DamageNumberPool.setBounds re-clamps already-active popups below new Top Boss HP bar bound (top=118)
    const pool = new DamageNumberPool(
      { handoffEnabled: false },
      42,
      { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' },
    );
    pool.spawn({ x: 270, y: 92, damage: 24, isCrit: false, armorMitigated: false });
    pool.setBounds({ left: 50, right: 490, top: 118, bottom: 820, orientation: 'vertical' });
    expect(pool.getActive()[0]!.y).toBeGreaterThanOrEqual(118 + 20);

    // 3. Overheat reticle label clears Top Boss HP bar when bossBarBoundsApplied is true
    s.bossBarBoundsApplied = true;
    s.sim.turret.overheated = true;
    s.aimX = 270;
    s.aimY = 80;
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(s.overheatReticleLabel.y).toBeGreaterThanOrEqual(120);
  });

  it('[R11-5] eliminates Boss crown strokePath on WebGL fast path across Forms 1-3 and avoids redundant per-frame throttle state recomputation', () => {
    // 1. Ironspine Boss Forms 1, 2, and 3 must emit 0 strokePath calls when fillTriangle fast path is available
    const scene = new AshtideScene();
    const { worldGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R11SceneAccess;
    const bossF1 = makeIronspineBoss({ y: 260, formIndex: 1, escortAuraRadius: 0 });
    worldGfx.clear();
    s.drawAsher(worldGfx, bossF1, 270, 260, 1, 'elite');
    expect(worldGfx.strokePathCount, 'Form 1 Ironspine WebGL must emit 0 strokePath calls').toBe(0);
    expect(worldGfx.fillTriangleCount, 'Form 1 Ironspine WebGL emits hull, crown & dorsal spine triangles').toBeGreaterThan(20);
    expect(worldGfx.nanCount, 'Form 1 Ironspine WebGL emits 0 NaN').toBe(0);

    const bossF2 = makeIronspineBoss({ y: 260, formIndex: 2, escortAuraRadius: 0 });
    worldGfx.clear();
    s.drawAsher(worldGfx, bossF2, 270, 260, 1, 'elite');
    expect(worldGfx.strokePathCount, 'Form 2 Ironspine WebGL must emit 0 strokePath calls').toBe(0);
    expect(worldGfx.fillTriangleCount).toBeGreaterThan(20);
    expect(worldGfx.nanCount).toBe(0);

    const bossF3 = makeIronspineBoss({ y: 260, formIndex: 3, escortAuraRadius: 0 });
    worldGfx.clear();
    s.drawAsher(worldGfx, bossF3, 270, 260, 1, 'elite');
    expect(worldGfx.strokePathCount, 'Form 3 Ironspine WebGL must emit 0 strokePath calls').toBe(0);
    expect(worldGfx.fillTriangleCount).toBeGreaterThan(20);
    expect(worldGfx.nanCount).toBe(0);

    // 1b. Canvas2D fallback records finite moveTo/lineTo coordinates for Form 1 Ironspine
    const sceneC2d = new AshtideScene();
    const { worldGfx: c2dWorldGfx } = attachSceneMocks(sceneC2d, false);
    const sC2d = sceneC2d as unknown as R11SceneAccess;
    c2dWorldGfx.clear();
    sC2d.drawAsher(c2dWorldGfx, bossF1, 270, 260, 1, 'elite');
    expect(c2dWorldGfx.pathPoints.length, 'Form 1 Ironspine Canvas2D records moveTo/lineTo coords').toBeGreaterThan(10);
    expect(c2dWorldGfx.nanCount, 'Form 1 Ironspine Canvas2D emits 0 NaN coords').toBe(0);

    // 2. sampleThrottleRedlineState caches within same frame and invalidates when optional sim fields change
    const turretRec = s.sim.turret as unknown as Record<string, unknown>;
    turretRec.throttleTier = 2;
    turretRec.inRedlineZone = false;
    turretRec.redlineDamageBonus = 0.28;
    const snapA = s.sampleThrottleRedlineState() as { inRedlineZone: boolean; redlineBadgeText: string };
    expect(snapA.inRedlineZone).toBe(false);
    expect(snapA.redlineBadgeText).toBe('');

    turretRec.inRedlineZone = true;
    turretRec.redlineDamageBonus = 0.32;
    const snapB = s.sampleThrottleRedlineState() as { inRedlineZone: boolean; redlineBadgeText: string };
    expect(snapB.inRedlineZone).toBe(true);
    expect(snapB.redlineBadgeText).toBe('红线 +32%');
  });

  it('[R11-6] guarantees WCAG 1.4.11 >= 3.0:1 contrast on Boss warning corridor and throttle/redline UI controls', () => {
    const asphalt = 0x25282f;
    const scene = new AshtideScene();
    const { worldGfx, hudGfx } = attachSceneMocks(scene, false);
    const s = scene as unknown as R11SceneAccess;

    // 1. Boss warning corridor rails & chevrons at onset (alpha = 0.35) must meet >= 3.0:1 over asphalt
    worldGfx.clear();
    s.drawBossWarningCorridor(worldGfx, 270, 0.35, 0xf97316, 0.25);
    const corridorLines = worldGfx.lineCalls.filter((l) => l.color === 0xf97316 || l.color === 0xf59e0b || l.color === 0xfbbf24);
    expect(corridorLines.length).toBeGreaterThanOrEqual(4);
    for (const l of corridorLines) {
      expect(contrastRatioHex(l.color, l.alpha, asphalt)).toBeGreaterThanOrEqual(3.0);
    }

    // 2. Bottom-bar throttle controls when sim exposes throttleTier=0: disabled border & unlit pips >= 3.0:1
    Object.assign(s.sim.turret as unknown as Record<string, unknown>, {
      throttleTier: 0,
      throttleLabel: '省热',
      inRedlineZone: true,
    });
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    hudGfx.clear();
    s.renderHud();
    // Unlit pip fills inside badge (x in 290..332, w=7, h=4) must meet >= 3.0:1 over #141820
    const badgePips = hudGfx.fillRects.filter(
      (r) => r.x >= 290 && r.x <= 332 && Math.abs(r.w - 7) < 0.1 && Math.abs(r.h - 4) < 0.1,
    );
    expect(badgePips.length).toBe(4);
    for (const pip of badgePips) {
      expect(contrastRatioHex(pip.color, pip.alpha, 0x141820)).toBeGreaterThanOrEqual(3.0);
    }

    // 3. Turret non-flash steady redline arc & unlit throttle pips >= 3.0:1
    worldGfx.clear();
    s.drawTurret(worldGfx, s.fxGfx, -Math.PI / 2, 0);
    const steadyRedlineArc = worldGfx.lineCalls.find(
      (l) => l.color === 0xd99226 && Math.abs(l.width - 6.5) < 0.1,
    );
    expect(steadyRedlineArc).toBeDefined();
    expect(contrastRatioHex(steadyRedlineArc!.color, steadyRedlineArc!.alpha, 0x22262e)).toBeGreaterThanOrEqual(3.0);

    const unlitTurretPips = worldGfx.lineCalls.filter((l) => Math.abs(l.width - 2.2) < 0.05);
    expect(unlitTurretPips.length).toBe(3);
    for (const pip of unlitTurretPips) {
      expect(contrastRatioHex(pip.color, pip.alpha, 0x2f343e)).toBeGreaterThanOrEqual(3.0);
    }
  });
});
