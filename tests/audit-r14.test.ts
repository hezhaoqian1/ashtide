import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BossDeathFxController,
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/index';
import type { Asher, Projectile, SimEvent, SimState } from '../src/sim/types';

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

interface RecordedTriangle {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  color: number;
  alpha: number;
}

interface RecordedPathPoint {
  x: number;
  y: number;
  width: number;
  color: number;
  alpha: number;
}

class R14MockGraphics {
  public fillCalls: Array<{ color: number; alpha: number }> = [];
  public fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
  public strokeRects: Array<{ x: number; y: number; w: number; h: number; width: number; color: number; alpha: number }> = [];
  public lineCalls: Array<{ width: number; color: number; alpha: number }> = [];
  public pathPoints: RecordedPathPoint[] = [];
  public triangles: RecordedTriangle[] = [];
  public strokePathCount = 0;
  public fillPathCount = 0;
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;

  constructor(enableFastTriangle = true) {
    if (enableFastTriangle) {
      (
        this as unknown as {
          fillTriangle: (
            x1: number,
            y1: number,
            x2: number,
            y2: number,
            x3: number,
            y3: number,
          ) => R14MockGraphics;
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
  }

  public clear(): this {
    this.fillCalls = [];
    this.fillRects = [];
    this.strokeRects = [];
    this.lineCalls = [];
    this.pathPoints = [];
    this.triangles = [];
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
  public moveTo(x: number, y: number): this {
    this.pathPoints.push({
      x,
      y,
      width: this.lastLineWidth,
      color: this.lastLineColor,
      alpha: this.lastLineAlpha,
    });
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.pathPoints.push({
      x,
      y,
      width: this.lastLineWidth,
      color: this.lastLineColor,
      alpha: this.lastLineAlpha,
    });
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

class R14MockText {
  public text: string;
  public x: number;
  public y: number;
  public depth = 0;
  public visible = true;
  public alpha = 1;
  public setTextCalls = 0;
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
    this.setTextCalls += 1;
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

class R14MockImage {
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
  worldGfx: R14MockGraphics;
  fxGfx: R14MockGraphics;
  hudGfx: R14MockGraphics;
  a11yPillsGfx: R14MockGraphics;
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
      graphics: () => new R14MockGraphics(fastWorldGfx),
      text: (x: number, y: number, text: string) => new R14MockText(x, y, text),
      image: () => new R14MockImage(),
    },
    make: {
      graphics: () => new R14MockGraphics(false),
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
    events: {
      once() {},
      off() {},
      emit() {},
    },
    game: {
      canvas: {
        addEventListener() {},
        removeEventListener() {},
      },
    },
  });

  scene.create();
  const s = scene as unknown as {
    worldGfx: R14MockGraphics;
    fxGfx: R14MockGraphics;
    hudGfx: R14MockGraphics;
    a11yPillsGfx: R14MockGraphics;
  };
  return {
    worldGfx: s.worldGfx,
    fxGfx: s.fxGfx,
    hudGfx: s.hudGfx,
    a11yPillsGfx: s.a11yPillsGfx,
  };
}

interface R14SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  visualTimeMs: number;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  throttleSwitchFlashMs: number;
  heatTrendLabel: R14MockText;
  turretTagLabel: R14MockText;
  overheatReticleLabel: R14MockText;
  worldGfx: R14MockGraphics;
  fxGfx: R14MockGraphics;
  hudGfx: R14MockGraphics;
  a11yPillsGfx: R14MockGraphics;
  particles: Array<{ active: boolean; kind: string; size: number; lifeMs: number; color: number }>;
  impactRings: Array<{ active: boolean; color: number; endRadius: number }>;
  muzzleFlash: { remainingMs: number; isRedline?: boolean };
  bossDeathFx: BossDeathFxController;
  lastBossDeathFeedback: unknown;
  bossPresentation: {
    update(inp: unknown, dtMs: number, a11y: AccessibilitySettings): unknown;
    reset(): void;
  };
  cameraShake: {
    addImpulse: (...args: unknown[]) => void;
    getActivePulseCount(): number;
  };
  soundEngine: {
    playHeatVent(isKillVent?: boolean): boolean;
    playRedlineEnter(): boolean;
    playRedlineWarnPulse(heatRatio?: number): boolean;
    playOverheatMisfireClick(): boolean;
  };
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  renderWorld(renderAlpha: number): void;
  renderHud(): void;
  drawTurret(g: R14MockGraphics, fx: R14MockGraphics, angle: number, recoil: number): void;
  drawBossDeathExplosions(fx: R14MockGraphics, flashVisible: boolean): void;
  drawBossHudAndWarning(g: R14MockGraphics): void;
}

function makeCrawler(id: number, x = 270, y = 320): Asher {
  return {
    id,
    kind: 'crawler',
    archetype: 'crawler',
    name: '爬行灰者',
    x,
    y,
    vx: 0,
    vy: 50,
    radius: 15,
    hp: 900,
    maxHp: 900,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 50,
    contactDamage: 8,
    reward: 5,
    isBoss: false,
    entranceComplete: true,
    formIndex: 0,
    hitFlashMs: 0,
  };
}

function makeProjectile(id: number, x = 270, y = 520, isCrit = false): Projectile {
  return {
    id,
    weaponId: 'autocannon',
    x,
    y,
    prevX: x,
    prevY: y + 16,
    vx: 0,
    vy: -940,
    radius: 5,
    damage: 35,
    baseDamage: 24,
    isCrit,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    lifeTicks: 120,
    hitIds: [],
  };
}

describe('R14 Audit Regressions & Redline/Danger/Overheat Feel Upgrades', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;

  beforeEach(() => {
    const winMock = {
      location: { search: '' },
      addEventListener() {},
      removeEventListener() {},
    };
    const docMock = {
      hidden: false,
      addEventListener() {},
      removeEventListener() {},
    };
    (globalThis as unknown as { window: unknown }).window = winMock;
    (globalThis as unknown as { document: unknown }).document = docMock;
  });

  afterEach(() => {
    (globalThis as unknown as { window: unknown }).window = originalWindow;
    (globalThis as unknown as { document: unknown }).document = originalDocument;
  });

  it('R14-1 [P0 #1]: continuous Net-Heat firing has 0 trend flicker, 0 false cooling arrows, and 0 playHeatVent(false) spam', () => {
    const scene = new AshtideScene();
    attachSceneMocks(scene, true);
    const s = scene as unknown as R14SceneAccess;
    s.sim.phase = 'combat';
    s.sim.ashers = [makeCrawler(101, 270, 260)];
    s.sim.turret.heat = 35;
    s.sim.turret.overheated = false;
    s.sim.turret.throttleTier = 1; // Tier 1 标准: net +5/s
    s.sim.turret.throttleLabel = '标准';
    s.aimX = 270;
    s.aimY = 260;
    s.pointerDownLeft = true;

    const ventSpy = vi.spyOn(s.soundEngine, 'playHeatVent');
    const observedSymbols: string[] = [];
    // Warm up 1 tick, then measure 120 ticks (2.0s) of sustained firing
    scene.update(100, 16.67);
    const textCallsStart = s.heatTrendLabel.setTextCalls;
    for (let i = 1; i <= 120; i += 1) {
      s.sim.ashers[0]!.hp = 900;
      s.sim.ashers[0]!.y = 260;
      s.sim.turret.heat = Math.min(s.sim.turret.heat, 65);
      scene.update(100 + i * 16.67, 16.67);
      observedSymbols.push(s.heatTrendLabel.text);
    }

    // Must never flip to false cooling '▼' while actively heating in Tier 1
    expect(observedSymbols.filter((sym) => sym === '▼')).toHaveLength(0);
    expect(observedSymbols.every((sym) => sym === '▲')).toBe(true);
    // Zero per-frame Canvas Text churn during steady Tier-1 firing
    expect(s.heatTrendLabel.setTextCalls - textCallsStart).toBeLessThanOrEqual(1);
    // Must NEVER spam playHeatVent(false) on inter-shot passive cooling ticks while holding fire
    const passiveVentCalls = ventSpy.mock.calls.filter((c) => c[0] === false);
    expect(passiveVentCalls).toHaveLength(0);

    // Tier 0 省热 (net <= -9.15/s) shows steady '▼' with zero flicker while firing
    s.sim.turret.throttleTier = 0;
    s.sim.turret.throttleLabel = '省热';
    s.sim.turret.heat = 60;
    scene.update(2200, 16.67);
    const tier0Symbols: string[] = [];
    for (let i = 1; i <= 60; i += 1) {
      s.sim.ashers[0]!.hp = 900;
      s.sim.ashers[0]!.y = 260;
      s.sim.turret.heat = Math.max(s.sim.turret.heat, 25);
      scene.update(2200 + i * 16.67, 16.67);
      tier0Symbols.push(s.heatTrendLabel.text);
    }
    expect(tier0Symbols.every((sym) => sym === '▼')).toBe(true);
    // Strict !isHoldingFire gate: playHeatVent(false) stays silent while holding fire even in Tier 0
    expect(ventSpy.mock.calls.filter((c) => c[0] === false)).toHaveLength(0);
  });

  it('R14-2 [P1 #2]: turret 4-pip throttle arc stays inside bunker (maxY <= 897, clear of 6.5px shake) over a dark 0x161920 backing arc', () => {
    const scene = new AshtideScene();
    const { worldGfx, fxGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R14SceneAccess;
    s.sim.phase = 'combat';
    s.sim.turret.throttleTier = 3;
    s.sim.turret.throttleLabel = '超频';
    s.sim.turret.heat = 40;

    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);

    // Every WebGL fast-path triangle vertex for the 4-pip throttle arc (bottom semicircle y > 865, Tier-3 color 0xf97316)
    // must clear BOTTOM_BAR_TOP_Y - 9 (897) with zero strokePath calls
    expect(worldGfx.strokePathCount).toBe(0);
    const bottomPipYs = worldGfx.triangles
      .filter((t) => t.color === 0xf97316 && Math.max(t.y1, t.y2, t.y3) > 865)
      .flatMap((t) => [t.y1, t.y2, t.y3]);
    expect(bottomPipYs.length).toBeGreaterThanOrEqual(12);
    const maxPipY = Math.max(...bottomPipYs);
    expect(maxPipY).toBeLessThanOrEqual(897);

    // Must paint unified dark 0x161920 recessed channel backing r=34 under both upper heat arc & lower 4-pip throttle arc
    const darkBackingTris = worldGfx.triangles.filter(
      (t) => t.color === 0x161920 && t.alpha >= 0.85,
    );
    expect(darkBackingTris.length).toBeGreaterThanOrEqual(24);
    // Both unlit (0x8b95a3@0.88) and Tier-3 lit (0xf97316@0.96) pips meet WCAG >= 3.0:1 over dark 0x161920 backing
    expect(contrastRatioHex(0x8b95a3, 0.88, 0x161920)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(0xf97316, 0.96, 0x161920)).toBeGreaterThanOrEqual(3.0);
  });

  it('R14-3 [P1 #3]: active redline glow halo is painted BEFORE bottom heat bar trough so interior contrast is never washed out', () => {
    const scene = new AshtideScene();
    const { hudGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R14SceneAccess;
    s.sim.phase = 'combat';
    s.sim.turret.heat = 75;
    s.sim.turret.inRedlineZone = true;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.visualTimeMs = 143;

    hudGfx.clear();
    s.renderHud();

    // Locate outer redline glow rect (color 0xfbbf24, alpha < 0.6, h >= 8) and heat bar trough (0x1f242d, h === 5)
    const glowIdx = hudGfx.fillRects.findIndex(
      (r) => r.color === 0xfbbf24 && r.alpha > 0.1 && r.alpha < 0.65 && r.h >= 8 && r.y >= 934,
    );
    const troughIdx = hudGfx.fillRects.findIndex(
      (r) => r.color === 0x1f242d && Math.abs(r.h - 5) < 0.1 && Math.abs(r.y - 939) < 0.1,
    );
    expect(glowIdx).toBeGreaterThanOrEqual(0);
    expect(troughIdx).toBeGreaterThan(glowIdx);
  });

  it('R14-4 [P1 #5a/#5b/#5c]: enforces strict lum(0%) <= lum(50%) <= lum(100%) on Boss Death Stage 3, Boss Phase Flash tail, and Throttle Switch rim', () => {
    // 5a. Boss Death Stage 3 onset (t = 410ms)
    const stage3Lums: number[] = [];
    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      const scene = new AshtideScene();
      const { fxGfx } = attachSceneMocks(scene, true);
      const s = scene as unknown as R14SceneAccess;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      s.bossDeathFx.triggerBossDeath(
        270,
        360,
        66,
        { left: 32, right: 508, top: 72, bottom: 820 },
        42,
        s.accessibility,
      );
      s.lastBossDeathFeedback = s.bossDeathFx.update(415, s.accessibility);
      fxGfx.clear();
      s.drawBossDeathExplosions(fxGfx, flashEnabled && flashIntensity > 0);
      // Peak blended luminance across Stage-3 blast fill/ring colors over asphalt #25282f
      const peakLum = Math.max(
        0,
        ...fxGfx.fillCalls.map((f) => hexRelLum(blendOverBg(f.color, f.alpha, 0x25282f))),
      );
      stage3Lums.push(peakLum);
    }
    expect(stage3Lums[0]!).toBeLessThanOrEqual(stage3Lums[1]! + 1e-6);
    expect(stage3Lums[1]!).toBeLessThanOrEqual(stage3Lums[2]! + 1e-6);

    // 5b. Boss Phase Flash tail (400ms into 420ms duration -> remRatio ~0.048)
    const phaseLums: number[] = [];
    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      const scene = new AshtideScene();
      const { hudGfx } = attachSceneMocks(scene, true);
      const s = scene as unknown as R14SceneAccess;
      s.sim.phase = 'combat';
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      const boss: Asher = {
        ...makeCrawler(990, 270, 320),
        kind: 'warden',
        radius: 44,
        hp: 780,
        maxHp: 780,
        isBoss: true,
        formIndex: 1,
        tidebringerId: 'tidebringer-ironspine',
      };
      s.sim.ashers = [boss];
      s.bossPresentation.update(
        { tide: 5, tideTick: 200, pendingSpawns: [], activeBoss: boss },
        16,
        s.accessibility,
      );
      // Drop Boss into Form 2 -> triggers 420ms phaseFlash
      boss.hp = 450;
      boss.formIndex = 2;
      s.bossPresentation.update(
        { tide: 5, tideTick: 201, pendingSpawns: [], activeBoss: boss },
        16,
        s.accessibility,
      );
      // Advance 400ms into the 420ms phaseFlash tail (20ms remaining)
      s.bossPresentation.update(
        { tide: 5, tideTick: 225, pendingSpawns: [], activeBoss: boss },
        400,
        s.accessibility,
      );
      hudGfx.clear();
      s.drawBossHudAndWarning(hudGfx);
      const edgeBorders = [
        ...hudGfx.strokeRects.filter(
          (r) => (r.color === 0xd97706 || r.color === 0xfbbf24) && r.w > 500,
        ),
        ...hudGfx.fillRects.filter(
          (r) => (r.color === 0xd97706 || r.color === 0xfbbf24) && r.w > 500 && r.h >= 3 && r.h <= 6,
        ),
      ];
      expect(edgeBorders.length).toBeGreaterThan(0);
      const lum = Math.max(
        ...edgeBorders.map((r) => hexRelLum(blendOverBg(r.color, r.alpha, 0x181a1f))),
      );
      phaseLums.push(lum);
    }
    expect(phaseLums[0]!).toBeLessThanOrEqual(phaseLums[1]! + 1e-6);
    expect(phaseLums[1]!).toBeLessThanOrEqual(phaseLums[2]! + 1e-6);

    // 5c. Bottom Throttle Switch rim at t = 175ms (tail of 180ms switch window)
    const switchLums: number[] = [];
    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      const scene = new AshtideScene();
      const { hudGfx } = attachSceneMocks(scene, true);
      const s = scene as unknown as R14SceneAccess;
      s.sim.phase = 'combat';
      s.sim.turret.throttleTier = 1;
      s.throttleSwitchFlashMs = 175;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      hudGfx.clear();
      s.renderHud();
      // Down button top border rect: x === 250, y === 917, w === 38
      const downRim = hudGfx.fillRects.find(
        (r) => r.x === 250 && r.y === 917 && r.w === 38 && r.h < 2,
      );
      expect(downRim).toBeDefined();
      switchLums.push(hexRelLum(blendOverBg(downRim!.color, downRim!.alpha, 0x181c23)));
    }
    expect(switchLums[0]!).toBeLessThanOrEqual(switchLums[1]! + 1e-6);
    expect(switchLums[1]!).toBeLessThanOrEqual(switchLums[2]! + 1e-6);
  });

  it('R14-5 [P1 #6]: overheatReticleLabel flips above reticle near lower defense line so it never collides with turretTagLabel', () => {
    const scene = new AshtideScene();
    attachSceneMocks(scene, true);
    const s = scene as unknown as R14SceneAccess;
    s.sim.phase = 'combat';
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 82;
    s.aimX = 350;
    s.aimY = 834;

    s.renderWorld(1);
    s.renderHud();
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(s.turretTagLabel.visible).toBe(true);
    // turretTagLabel box spans y = 852..872; overheatReticleLabel must flip above reticle (<= 814)
    expect(s.overheatReticleLabel.y).toBeLessThanOrEqual(814);
  });

  it('R14-6 [P1 #7]: steady HUD render emits 0 fillPath (earcut) & 0 strokePath, and drawTurret rotated rects emit 0 fillPath/strokePath', () => {
    const scene = new AshtideScene();
    const { worldGfx, fxGfx, hudGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R14SceneAccess;
    s.sim.phase = 'combat';
    s.sim.turret.heat = 76;
    s.sim.turret.inRedlineZone = true;

    // Prime a11yPillsGfx cache, then check steady frame: 0 earcut fillPath, <= 2 simple 1px HUD dividers
    s.renderHud();
    hudGfx.clear();
    s.renderHud();
    expect(hudGfx.fillPathCount).toBe(0);
    expect(hudGfx.strokePathCount).toBeLessThanOrEqual(2);

    // Turret render with fillTriangle support must emit 0 fillPath (no earcut on barrel/jacket/base/cap)
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    expect(worldGfx.fillPathCount).toBe(0);
  });

  it('R14-7 [Player #1]: entering Redline fires rising playRedlineEnter() and draws expanding turret ignition flash ring (monotonic 0% <= 50% <= 100%)', () => {
    const scene = new AshtideScene();
    const { worldGfx, fxGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R14SceneAccess;
    s.sim.phase = 'combat';
    s.sim.turret.heat = 65;
    s.sim.turret.inRedlineZone = false;
    s.updateVisualEffects(16.67, 16.67, 0);

    const enterSpy = vi.spyOn(s.soundEngine, 'playRedlineEnter');
    s.sim.turret.heat = 74;
    s.sim.turret.inRedlineZone = true;
    s.updateVisualEffects(16.67, 16.67, 0);
    expect(enterSpy).toHaveBeenCalledTimes(1);

    // Check monotonic turret entry ring luminance & WCAG >= 3.0:1 across BOTH onset (0ms) and tail (240ms, 265ms)
    const rawAccess = scene as unknown as { redlineEnterFlashMs: number };
    for (const elapsedMs of [0, 240, 265]) {
      rawAccess.redlineEnterFlashMs = elapsedMs;
      const ringLums: number[] = [];
      for (const [flashEnabled, flashIntensity] of [
        [false, 0],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
        worldGfx.clear();
        fxGfx.clear();
        s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
        const entryRingTris = fxGfx.triangles.filter(
          (t) => (t.color === 0xfde047 || t.color === 0xd99226) && t.alpha >= 0.45,
        );
        expect(entryRingTris.length, `elapsed=${elapsedMs} flash=${flashIntensity}`).toBeGreaterThan(0);
        const peakTri = entryRingTris[0]!;
        const cr = contrastRatioHex(peakTri.color, peakTri.alpha, 0x2f343e);
        expect(cr, `elapsed=${elapsedMs} flash=${flashIntensity} CR`).toBeGreaterThanOrEqual(3.0);
        ringLums.push(hexRelLum(blendOverBg(peakTri.color, peakTri.alpha, 0x2f343e)));
      }
      expect(ringLums[0]!, `elapsed=${elapsedMs} 0%<=50%`).toBeLessThanOrEqual(ringLums[1]! + 1e-6);
      expect(ringLums[1]!, `elapsed=${elapsedMs} 50%<=100%`).toBeLessThanOrEqual(ringLums[2]! + 1e-6);
    }
  });

  it('R14-8 [Player #2]: Redline projectiles render thicker fiery crimson-gold tracers, hits spawn bigger molten sparks + impact ring, and barrel glows red-orange', () => {
    const scene = new AshtideScene();
    const { worldGfx, fxGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R14SceneAccess;
    s.sim.phase = 'combat';
    s.sim.ashers = [makeCrawler(201, 270, 360)];

    // 1. Cold projectile baseline vs Redline projectile
    s.sim.turret.heat = 30;
    s.sim.turret.inRedlineZone = false;
    s.sim.projectiles = [makeProjectile(1, 270, 520, false)];
    fxGfx.clear();
    s.renderWorld(1);
    const coldCrimsonTris = fxGfx.triangles.filter((t) => t.color === 0xff451a);
    expect(coldCrimsonTris).toHaveLength(0);

    // 2. Redline projectile renders fiery crimson sheath (0xff451a) + gold core (0xfde047) with wider thickness >= 6px
    s.sim.turret.heat = 78;
    s.sim.turret.inRedlineZone = true;
    s.sim.projectiles = [makeProjectile(2, 270, 520, false)];
    fxGfx.clear();
    s.renderWorld(1);
    const hotSheathTris = fxGfx.triangles.filter((t) => t.color === 0xff451a);
    const hotCoreTris = fxGfx.triangles.filter((t) => t.color === 0xfde047);
    expect(hotSheathTris.length).toBeGreaterThanOrEqual(2);
    expect(hotCoreTris.length).toBeGreaterThanOrEqual(2);
    const sheathMinX = Math.min(...hotSheathTris.flatMap((t) => [t.x1, t.x2, t.x3]));
    const sheathMaxX = Math.max(...hotSheathTris.flatMap((t) => [t.x1, t.x2, t.x3]));
    expect(sheathMaxX - sheathMinX).toBeGreaterThanOrEqual(6.0);

    // Persists redline look even if heat drops below 70% while bullet is still in flight
    s.sim.turret.heat = 65;
    s.sim.turret.inRedlineZone = false;
    fxGfx.clear();
    s.renderWorld(1);
    expect(fxGfx.triangles.some((t) => t.color === 0xff451a)).toBe(true);

    // 3. Redline hit spawns >= 10 bigger molten sparks (size >= 4.0) + molten flare ring
    s.sim.turret.heat = 80;
    s.sim.turret.inRedlineZone = true;
    for (const p of s.particles) p.active = false;
    for (const r of s.impactRings) r.active = false;
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 40,
        targetId: 201,
        x: 270,
        y: 360,
        damage: 35,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 35,
        armorMitigated: 0,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 40,
      },
    ]);
    const activeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
    expect(activeSparks.length).toBeGreaterThanOrEqual(10);
    expect(activeSparks.every((p) => p.size >= 4.0)).toBe(true);
    expect(s.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(true);

    // 4. Redline hit impact ring (0xff6b2b) satisfies WCAG >= 3.0:1 and lum(0%) <= lum(50%) <= lum(100%) over asphalt #25282f
    const impactRingLums: number[] = [];
    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      fxGfx.clear();
      s.renderWorld(1);
      const ringTris = fxGfx.triangles.filter(
        (t) => (t.color === 0xfdba74 || t.color === 0xff6b2b || t.color === 0xd4a56a) && t.alpha >= 0.4,
      );
      expect(ringTris.length).toBeGreaterThan(0);
      const tri = ringTris[0]!;
      expect(contrastRatioHex(tri.color, tri.alpha, 0x25282f)).toBeGreaterThanOrEqual(3.0);
      impactRingLums.push(hexRelLum(blendOverBg(tri.color, tri.alpha, 0x25282f)));
    }
    expect(impactRingLums[0]!).toBeLessThanOrEqual(impactRingLums[1]! + 1e-6);
    expect(impactRingLums[1]!).toBeLessThanOrEqual(impactRingLums[2]! + 1e-6);

    // 5. Barrel draws fiery red-orange glow (0xff7c48)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    expect(fxGfx.fillCalls.some((f) => f.color === 0xff7c48)).toBe(true);

    // 6. Stale redlineProjectileIds prunes immediately once no tagged projectile remains live
    s.sim.turret.heat = 40;
    s.sim.turret.inRedlineZone = false;
    s.sim.projectiles = [makeProjectile(99, 270, 520, false)];
    s.renderWorld(1);
    const rawIds = scene as unknown as { redlineProjectileIds: Set<number> };
    expect(rawIds.redlineProjectileIds.size).toBe(0);
  });

  it('R14-9 [Player #3]: Danger >90% continuously calls playRedlineWarnPulse(heatRatio) and jitters turret locally without camera shake', () => {
    const scene = new AshtideScene();
    const { worldGfx, fxGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R14SceneAccess;
    s.sim.phase = 'combat';
    s.sim.turret.heat = 95;
    s.sim.turret.inRedlineZone = false;
    s.sim.turret.overheated = false;
    s.visualTimeMs = 137;

    const warnSpy = vi.spyOn(s.soundEngine, 'playRedlineWarnPulse');
    const shakeSpy = vi.spyOn(s.cameraShake, 'addImpulse');
    s.updateVisualEffects(16.67, 16.67, 0);
    s.updateVisualEffects(16.67, 16.67, 0);

    // Must pass live heatRatio (~0.95) continuously (not just once on rising edge)
    expect(warnSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(warnSpy.mock.calls[0]?.[0]).toBeCloseTo(0.95, 2);
    // ZERO camera shake from turret danger jitter
    expect(shakeSpy).not.toHaveBeenCalled();

    // Local turret jitter shifts turret cap LED center away from exact (270, 864) when shakeEnabled=true,
    // and snaps strictly back to (270, 864) when shakeEnabled=false
    const findLedCenter = (gfx: R14MockGraphics): { cx: number; cy: number } => {
      const bezelTris = gfx.triangles.filter((t) => t.color === 0x0f172a);
      expect(bezelTris.length).toBeGreaterThan(0);
      const xs = bezelTris.flatMap((t) => [t.x1, t.x2, t.x3]);
      const ys = bezelTris.flatMap((t) => [t.y1, t.y2, t.y3]);
      return {
        cx: (Math.min(...xs) + Math.max(...xs)) * 0.5,
        cy: (Math.min(...ys) + Math.max(...ys)) * 0.5,
      };
    };

    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: false, shakeIntensity: 0 };
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    const stillLed = findLedCenter(worldGfx);

    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1 };
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    const jitterLed = findLedCenter(worldGfx);

    const disp = Math.hypot(jitterLed.cx - stillLed.cx, jitterLed.cy - stillLed.cy);
    expect(disp).toBeGreaterThan(0.2);
    expect(disp).toBeLessThanOrEqual(2.55);

    // Outer 2.55Hz urgent danger ring satisfies WCAG >= 3.0:1 over bunker #2f343e & lum(0%) <= lum(50%) <= lum(100%) across trough/mid/peak
    for (const tMs of [0, 98, 294]) {
      s.visualTimeMs = tMs;
      const dangerRingLums: number[] = [];
      for (const [flashEnabled, flashIntensity] of [
        [false, 0],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
        worldGfx.clear();
        fxGfx.clear();
        s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
        const urgentTris = fxGfx.triangles.filter(
          (t) => t.color === 0xf87171 || t.color === 0xf47070,
        );
        expect(urgentTris.length, `tMs=${tMs} flash=${flashIntensity}`).toBeGreaterThan(0);
        const tri = urgentTris[0]!;
        expect(
          contrastRatioHex(tri.color, tri.alpha, 0x2f343e),
          `tMs=${tMs} flash=${flashIntensity} CR`,
        ).toBeGreaterThanOrEqual(3.0);
        dangerRingLums.push(hexRelLum(blendOverBg(tri.color, tri.alpha, 0x2f343e)));
      }
      expect(dangerRingLums[0]!, `tMs=${tMs} 0%<=50%`).toBeLessThanOrEqual(dangerRingLums[1]! + 1e-6);
      expect(dangerRingLums[1]!, `tMs=${tMs} 50%<=100%`).toBeLessThanOrEqual(dangerRingLums[2]! + 1e-6);
    }
  });

  it('R14-10 [Player #4]: overheat blasts pressurized steam plume (>=18 puffs), retracts jammed barrel, and triggers misfire click when trying to fire', () => {
    const scene = new AshtideScene();
    const { worldGfx, fxGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R14SceneAccess;
    s.sim.phase = 'combat';
    s.sim.ashers = [makeCrawler(301, 270, 320)];
    for (const p of s.particles) p.active = false;

    // 1. Overheat trigger blasts pressurized steam burst (>= 18 active steam particles, lifeMs >= 600)
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 100;
    s.consumeSimEvents([{ type: 'overheat', tick: 60, entered: true }]);
    const steamPuffs = s.particles.filter((p) => p.active && p.kind === 'steam');
    expect(steamPuffs.length).toBeGreaterThanOrEqual(18);
    expect(steamPuffs.some((p) => p.lifeMs >= 600)).toBe(true);

    // 2. Trying to fire while overheated (after 240ms initial jam-slam grace) triggers playOverheatMisfireClick() with 0 muzzle flash & 0 camera shake
    const misfireSpy = vi.spyOn(s.soundEngine, 'playOverheatMisfireClick');
    const shakeSpy = vi.spyOn(s.cameraShake, 'addImpulse');
    s.pointerDownLeft = true;
    s.muzzleFlash.remainingMs = 0;
    s.updateVisualEffects(260, 260, 0);
    expect(misfireSpy).toHaveBeenCalledTimes(1);
    expect(s.muzzleFlash.remainingMs).toBe(0);
    expect(shakeSpy).not.toHaveBeenCalled();

    // 3. Overheated barrel visibly retracts compared to live barrel (minY moves down by ~4.5px when aiming straight up)
    const getMinBarrelY = (overheated: boolean): number => {
      s.sim.turret.overheated = overheated;
      s.sim.turret.heat = overheated ? 100 : 20;
      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
      const tx = s.sim.turret.x;
      const barrelOutlineColor = overheated ? 0x450a0a : 0x111827;
      // Measure the inner muzzle barrel outline quads (centered within +-6.5px of turret x, excluding the outer r=34 heat arc)
      return Math.min(
        ...worldGfx.triangles
          .filter(
            (t) =>
              t.alpha >= 0.95 &&
              t.color === barrelOutlineColor &&
              Math.max(Math.abs(t.x1 - tx), Math.abs(t.x2 - tx), Math.abs(t.x3 - tx)) <= 6.5 &&
              Math.min(t.y1, t.y2, t.y3) < s.sim.turret.y - 24,
          )
          .flatMap((t) => [t.y1, t.y2, t.y3]),
      );
    };
    const liveTipY = getMinBarrelY(false);
    const jammedTipY = getMinBarrelY(true);
    expect(jammedTipY - liveTipY).toBeGreaterThanOrEqual(3.5);
  });
});
