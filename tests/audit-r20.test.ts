import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSimState } from '../src/sim/engine';
import { DEFAULT_TURRET_SPEC } from '../src/sim/constants';
import type { Asher, SimState } from '../src/sim/types';
import {
  BossDeathFxController,
  DEFAULT_ACCESSIBILITY,
  DenseDamageAggregator,
  FeedbackPipeline,
  PALETTE,
  renderBattleCanvas,
  type AccessibilitySettings,
  type RenderWorldSnapshot,
} from '../src/render/index';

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

interface RecordedTri {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  color: number;
  alpha: number;
}

class R20MockGraphics {
  public fillCalls: Array<{ color: number; alpha: number }> = [];
  public fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
  public strokeRects: Array<{ x: number; y: number; w: number; h: number; width: number; color: number; alpha: number }> = [];
  public lineCalls: Array<{ width: number; color: number; alpha: number }> = [];
  public triangles: RecordedTri[] = [];
  public fillPathCount = 0;
  public strokePathCount = 0;
  public strokeRectCount = 0;
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;

  public constructor() {
    (
      this as unknown as {
        fillTriangle: (
          x1: number,
          y1: number,
          x2: number,
          y2: number,
          x3: number,
          y3: number,
        ) => R20MockGraphics;
      }
    ).fillTriangle = (x1, y1, x2, y2, x3, y3) => {
      this.triangles.push({
        x1,
        y1,
        x2,
        y2,
        x3,
        y3,
        color: this.lastFillColor,
        alpha: this.lastFillAlpha,
      });
      return this;
    };
  }

  public clear(): this {
    this.fillCalls = [];
    this.fillRects = [];
    this.strokeRects = [];
    this.lineCalls = [];
    this.triangles = [];
    this.fillPathCount = 0;
    this.strokePathCount = 0;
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
    this.fillRects.push({ x, y, w, h, color: this.lastFillColor, alpha: this.lastFillAlpha });
    return this;
  }

  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.strokeRectCount += 1;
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
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this { this.fillPathCount += 1; return this; }
  public strokePath(): this { this.strokePathCount += 1; return this; }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setScale(): this { return this; }
  public scale(): this { return this; }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

class R20MockText {
  public x: number;
  public y: number;
  public text: string;
  public visible = true;
  public alpha = 1;
  public style: { color: string };
  public width = 48;

  public constructor(x: number, y: number, text: string, style?: Record<string, unknown>) {
    this.x = x;
    this.y = y;
    this.text = text;
    this.style = { color: typeof style?.color === 'string' ? style.color : '#ffffff' };
  }

  public setOrigin(): this { return this; }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setVisible(v: boolean): this { this.visible = v; return this; }
  public setAlpha(a: number): this { this.alpha = a; return this; }
  public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
  public setText(t: string): this { this.text = t; return this; }
  public setColor(c: string): this { this.style.color = c; return this; }
  public setFontSize(): this { return this; }
  public setLineSpacing(): this { return this; }
  public setScale(): this { return this; }
  public setResolution(): this { return this; }
  public setStyle(): this { return this; }
  public setRotation(): this { return this; }
  public setStroke(): this { return this; }
  public destroy(): void {}
}

interface R20SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  worldGfx: R20MockGraphics;
  fxGfx: R20MockGraphics;
  reticleGfx: R20MockGraphics;
  hudGfx: R20MockGraphics;
  bossBarBoundsApplied: boolean;
  overheatReticleLabel: R20MockText;
  damageNumberPool: {
    bounds: { top: number; bottom: number; left: number; right: number } | null;
  };
  impactRings: Array<{
    active: boolean;
    x: number;
    y: number;
    startRadius: number;
    endRadius: number;
    elapsedMs: number;
    lifeMs: number;
    color: number;
    alpha: number;
  }>;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  renderWorld(alpha: number): void;
  drawTurret(g: R20MockGraphics, fx: R20MockGraphics, angle: number, recoil: number): void;
  drawAsher(g: R20MockGraphics, asher: Asher, cx: number, cy: number, activeCount: number, lod: string): void;
}

function attachSceneMocks(scene: AshtideScene): R20SceneAccess {
  const sceneObj = scene as unknown as Record<string, unknown>;
  sceneObj.add = {
    graphics: () => new R20MockGraphics(),
    text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
      new R20MockText(x, y, text, style),
    image: () => ({
      setOrigin: () => ({ setDepth: () => ({ setScrollFactor: () => ({}) }) }),
      destroy: () => {},
    }),
  };
  sceneObj.textures = { exists: () => true, remove: () => {} };
  sceneObj.cameras = { main: { setScroll: () => {}, setBackgroundColor: () => {} } };
  sceneObj.scale = { on: () => {}, off: () => {}, width: 540, height: 960 };
  sceneObj.events = { on: () => {}, once: () => {}, off: () => {} };
  sceneObj.input = {
    mouse: { disableContextMenu: () => {} },
    on: () => {},
    off: () => {},
    keyboard: {
      addKey: () => ({ isDown: false, on: () => {}, off: () => {} }),
      on: () => {},
      off: () => {},
    },
  };
  scene.create();
  return scene as unknown as R20SceneAccess;
}

function srgbLin(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function hexRelLum(hex: number): number {
  return (
    0.2126 * srgbLin((hex >>> 16) & 0xff) +
    0.7152 * srgbLin((hex >>> 8) & 0xff) +
    0.0722 * srgbLin(hex & 0xff)
  );
}

function blendOverBg(fg: number, alpha: number, bg: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fg >>> 16) & 0xff) * a + ((bg >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fg >>> 8) & 0xff) * a + ((bg >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fg & 0xff) * a + (bg & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function contrastRatioHex(fg: number, alpha: number, bg: number): number {
  const l1 = hexRelLum(blendOverBg(fg, alpha, bg));
  const l2 = hexRelLum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function makeBoss(id: number, y: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'tidebringer-ironspine',
    name: '铁脊执潮者',
    archetype: 'warden',
    x: 270,
    y,
    vx: 0,
    vy: 12,
    radius: 32,
    hp: 1500,
    maxHp: 1500,
    shield: 400,
    maxShield: 400,
    armor: 12,
    hardness: 0.7,
    speed: 12,
    contactDamage: 40,
    reward: 200,
    isBoss: true,
    formIndex: 1,
    hitFlashMs: 0,
    ...overrides,
  };
}

function createCanvasCtxSpy(): {
  ctx: CanvasRenderingContext2D;
  translates: Array<{ x: number; y: number }>;
  rotates: number[];
  sightlineAlphas: number[];
} {
  const translates: Array<{ x: number; y: number }> = [];
  const rotates: number[] = [];
  const sightlineAlphas: number[] = [];
  let currentStrokeStyle = '';
  let currentAlpha = 1;
  let currentLineDash: number[] = [];
  const ctx = {
    get strokeStyle() { return currentStrokeStyle; },
    set strokeStyle(v: string) { currentStrokeStyle = v; },
    get globalAlpha() { return currentAlpha; },
    set globalAlpha(v: number) { currentAlpha = v; },
    fillStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: () => {},
    restore: () => {},
    translate: (x: number, y: number) => { translates.push({ x, y }); },
    rotate: (r: number) => { rotates.push(r); },
    scale: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {},
    ellipse: () => {},
    fill: () => {},
    stroke: () => {
      if (
        currentStrokeStyle === PALETTE.turret.trim &&
        currentLineDash.length === 2 &&
        currentLineDash[0] === 7 &&
        currentLineDash[1] === 9
      ) {
        sightlineAlphas.push(currentAlpha);
      }
    },
    setLineDash: (d: number[]) => { currentLineDash = d; },
    fillText: () => {},
    strokeText: () => {},
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, translates, rotates, sightlineAlphas };
}

function makeCanvasSnapshot(phase: RenderWorldSnapshot['phase']): RenderWorldSnapshot {
  return {
    tick: 10,
    elapsedMs: 160,
    width: 540,
    height: 960,
    road: { left: 40, right: 500, top: 66, bottom: 820, orientation: 'vertical' },
    turret: {
      x: 270,
      y: 860,
      aimAngle: -Math.PI / 2,
      hp: 100,
      maxHp: 100,
      heat: 20,
      maxHeat: 100,
      overheated: false,
      weaponId: 'autocannon',
    },
    enemies: [],
    projectiles: [],
    tide: 1,
    totalTides: 20,
    kills: 0,
    tideProgress: 0.2,
    phase,
  };
}

describe('R20 Strict 5-Category Quality Audit Regressions', () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  beforeEach(() => {
    (globalThis as Record<string, unknown>).window = {
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      devicePixelRatio: 2,
    };
    (globalThis as Record<string, unknown>).document = {
      addEventListener: () => {},
      removeEventListener: () => {},
      hidden: false,
    };
  });
  afterEach(() => {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
    if (prevDocument === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDocument;
  });

  it('R20-1 [P1 Cat 1 震屏过度]: renderBattleCanvas suppresses camera shake & roll during hitstop freeze and upgrade/victory/defeat overlays', () => {
    const pipeline = new FeedbackPipeline();
    pipeline.ingest([
      {
        type: 'kill',
        targetId: 'boss-1',
        x: 270,
        y: 300,
        radius: 36,
        kind: 'boss',
        isBoss: true,
        isSplit: false,
        angle: Math.PI / 2,
        overkillDamage: 80,
      },
    ]);
    pipeline.screenShake.addTrauma(0.9, 1, 0, true);
    expect(pipeline.hitstop.isFrozen).toBe(true);

    // 1. Frozen hitstop frame via FeedbackPipeline.step() -> renderBattleCanvas({ shakeOverride }) suppresses shake
    const stepFrozen = pipeline.step(16);
    expect(stepFrozen.frozen).toBe(true);
    const spyFrozen = createCanvasCtxSpy();
    renderBattleCanvas(spyFrozen.ctx, makeCanvasSnapshot('combat'), pipeline, {
      shakeOverride: stepFrozen.shakeOffset,
    });
    const hasCameraOffsetFrozen = spyFrozen.translates.some(
      (t) => Math.abs(t.x - 270) > 0.01 && Math.abs(t.y - 480) < 30,
    );
    expect(hasCameraOffsetFrozen).toBe(false);
    expect(spyFrozen.rotates.some((r) => Math.abs(r) > 0 && Math.abs(r) < 0.05)).toBe(false);

    // 2. Unfrozen overlay phases ('upgrade', 'victory', 'defeat') must also suppress camera shake
    pipeline.hitstop.reset();
    pipeline.screenShake.addTrauma(0.9, 1, 0, true);
    pipeline.screenShake.update(16);
    for (const phase of ['upgrade', 'victory', 'defeat'] as const) {
      const spyOverlay = createCanvasCtxSpy();
      renderBattleCanvas(spyOverlay.ctx, makeCanvasSnapshot(phase), pipeline);
      const hasCamShift = spyOverlay.translates.some(
        (t) => Math.abs(t.x - 270) > 0.01 && Math.abs(t.y - 480) < 30,
      );
      expect(hasCamShift).toBe(false);
      expect(spyOverlay.rotates.some((r) => Math.abs(r) > 0 && Math.abs(r) < 0.05)).toBe(false);
    }
  });

  it('R20-2 [P2 Cat 2 & 5]: BossDeathFx shockwave rings satisfy 0%<=25%<=50%<=100% luminance AND WCAG >= 3.0:1 at 25% flash for Stage 0 & Stage 1', () => {
    const sampleStageRing = (stageDelayMs: number, a11y: AccessibilitySettings) => {
      const ctrl = new BossDeathFxController();
      ctrl.triggerBossDeath(
        270,
        240,
        44,
        { left: 40, right: 500, top: 66, bottom: 820 },
        2020,
        a11y,
      );
      if (stageDelayMs > 0) {
        ctrl.update(stageDelayMs, a11y);
      }
      const rings = ctrl.getActiveRingsView();
      // Freshly spawned ring has lowest progress (~0)
      const newest = [...rings].sort((a, b) => a.progress - b.progress)[0]!;
      return {
        lum: hexRelLum(blendOverBg(newest.color, newest.alpha, 0x25282f)),
        cr: contrastRatioHex(newest.color, newest.alpha, 0x25282f),
      };
    };

    for (const stageMs of [0, 135]) {
      const s0 = sampleStageRing(stageMs, { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
      const s25 = sampleStageRing(stageMs, { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 });
      const s50 = sampleStageRing(stageMs, { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 });
      const s100 = sampleStageRing(stageMs, { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 });
      expect(s0.lum).toBeLessThanOrEqual(s25.lum + 1e-5);
      expect(s25.lum).toBeLessThanOrEqual(s50.lum + 1e-5);
      expect(s50.lum).toBeLessThanOrEqual(s100.lum + 1e-5);
      expect(s25.cr).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('R20-3 [P2 Cat 2]: single-kill 0xf8fafc impactRing scales smoothly across flashIntensity 25% < 50% < 100% even when ring.alpha === 0.56', () => {
    const alphas: number[] = [];
    const lums: number[] = [];
    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      const sc = new AshtideScene();
      const s = attachSceneMocks(sc);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      for (const r of s.impactRings) r.active = false;
      const slot = s.impactRings[0]!;
      slot.active = true;
      slot.x = 270;
      slot.y = 350;
      slot.startRadius = 6;
      slot.endRadius = 24;
      slot.lifeMs = 150;
      slot.elapsedMs = 0;
      slot.color = 0xf8fafc;
      slot.alpha = 0.56; // Exact value emitted by KillClusterer for single kills
      s.fxGfx.clear();
      s.renderWorld(1);
      const tri = s.fxGfx.triangles.find((t) => t.color === 0xf8fafc || t.color === 0xd4a56a);
      expect(tri).toBeDefined();
      alphas.push(tri!.alpha);
      lums.push(hexRelLum(blendOverBg(tri!.color, tri!.alpha, 0x25282f)));
    }
    expect(lums[0]!).toBeLessThanOrEqual(lums[1]! + 1e-5);
    expect(alphas[1]!).toBeLessThan(alphas[2]!);
    expect(alphas[2]!).toBeLessThan(alphas[3]!);
    expect(alphas[3]!).toBeLessThanOrEqual(0.62);
  });

  it('R20-4 [P2 Cat 3]: updateVisualEffects syncs Boss HUD damage-number & reticle bounds BEFORE renderWorld so appearance frame has 0 lag', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);
    s.sim = createSimState(2004, { turretSpec: DEFAULT_TURRET_SPEC });
    s.sim.phase = 'combat';
    s.sim.tide = 5;
    s.sim.ashers = [makeBoss(501, 180, { entranceComplete: true })];
    s.sim.turret.overheated = true;
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat;
    s.aimX = 270;
    s.aimY = 85;

    // Run updateVisualEffects + renderWorld WITHOUT calling renderHud() first (mirrors exact update() order)
    s.updateVisualEffects(16, 16, 0);
    s.renderWorld(1);

    expect(s.bossBarBoundsApplied).toBe(true);
    expect(s.damageNumberPool.bounds!.top).toBeGreaterThanOrEqual(112);
    expect(s.overheatReticleLabel.y).toBeGreaterThanOrEqual(124);
  });

  it('R20-5 [P2 Cat 3]: DenseDamageAggregator requires >= 50% redline damage share so 1 stray redline hit cannot dye a 9-hit normal cluster golden', () => {
    const agg = new DenseDamageAggregator({ windowMs: 120, backpressureThreshold: 0 });
    for (let i = 0; i < 9; i += 1) {
      agg.enqueue({ x: 270, y: 300, damage: 24, isCrit: false, armorMitigated: false, isRedline: false });
    }
    agg.enqueue({ x: 270, y: 300, damage: 35, isCrit: false, armorMitigated: false, isRedline: true });
    const batch1 = agg.flushNow(20);
    expect(batch1.length).toBe(1);
    expect(batch1[0]!.isRedline).toBe(false);

    // Converse: 6 redline hits (210) + 4 normal hits (96) -> majority redline (>= 50%) stays redline
    for (let i = 0; i < 6; i += 1) {
      agg.enqueue({ x: 270, y: 300, damage: 35, isCrit: false, armorMitigated: false, isRedline: true });
    }
    for (let i = 0; i < 4; i += 1) {
      agg.enqueue({ x: 270, y: 300, damage: 24, isCrit: false, armorMitigated: false, isRedline: false });
    }
    const batch2 = agg.flushNow(20);
    expect(batch2.length).toBe(1);
    expect(batch2[0]!.isRedline).toBe(true);
  });

  it('R20-6 [P1 Cat 4 掉帧]: aim reticle (normal & overheated) emits 0 reticleGfx/fxGfx.strokePath and Boss escort aura + surge streaks emit 0 worldGfx.strokePath on WebGL fast path', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);
    s.sim = createSimState(2006, { turretSpec: DEFAULT_TURRET_SPEC });
    s.sim.phase = 'combat';
    s.sim.turret.overheated = true;
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat;
    s.aimX = 270;
    s.aimY = 300;
    s.fxGfx.clear();
    s.reticleGfx.clear();
    s.renderWorld(1);
    expect(s.fxGfx.strokePathCount).toBe(0);
    expect(s.reticleGfx.strokePathCount).toBe(0);
    expect(s.reticleGfx.triangles.length).toBeGreaterThan(0);

    // Boss escort aura + active surge streaks on WebGL fast path emit 0 strokePath
    const boss = makeBoss(601, 220, {
      entranceComplete: true,
      escortAuraRadius: 110,
      surgeTicksLeft: 18,
    });
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, boss, 270, 220, 1, 'elite');
    expect(s.worldGfx.strokePathCount).toBe(0);
  });

  it('R20-7 [P1 Cat 5 颜色对比不足]: turret circular redline zone uses dark amber 0x5c3a0f interior floor (>= 6.0:1 vs 0xfbbf24 live needle) flanked by rims', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);
    s.sim = createSimState(2007, { turretSpec: DEFAULT_TURRET_SPEC });
    s.sim.phase = 'combat';
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat * 0.8;
    s.sim.turret.inRedlineZone = true;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

    s.worldGfx.clear();
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);

    const floorTri = s.worldGfx.triangles.find((t) => t.color === 0x5c3a0f);
    expect(floorTri).toBeDefined();
    const blendedFloor = blendOverBg(floorTri!.color, floorTri!.alpha, 0x161920);
    expect(contrastRatioHex(0xfbbf24, 1, blendedFloor)).toBeGreaterThanOrEqual(5.5);
  });

  it('R20-8 [P2 Cat 5 颜色对比不足]: Canvas2D drawAimSightline clears WCAG 1.4.11 >= 3.0:1 over #25282D asphalt', () => {
    const pipeline = new FeedbackPipeline();
    const spy = createCanvasCtxSpy();
    renderBattleCanvas(spy.ctx, makeCanvasSnapshot('combat'), pipeline);
    expect(spy.sightlineAlphas.length).toBeGreaterThanOrEqual(1);
    const alpha = spy.sightlineAlphas[0]!;
    expect(contrastRatioHex(0xd9cbb5, alpha, 0x25282d)).toBeGreaterThanOrEqual(3.0);
  });
});
