import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSimState } from '../src/sim/engine';
import { DEFAULT_TURRET_SPEC } from '../src/sim/constants';
import { UPGRADE_CARDS } from '../src/data/cards';
import type { Asher, Projectile, SimEvent, SimState } from '../src/sim/types';
import {
  BossDeathFxController,
  BossPresentationController,
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  HitFlashController,
  HitstopController,
  ScreenShakeController,
  type AccessibilitySettings,
  type HitstopStepResult,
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

class R18MockGraphics {
  public fillCalls: Array<{ color: number; alpha: number }> = [];
  public fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
  public strokeRects: Array<{ x: number; y: number; w: number; h: number; width: number; color: number; alpha: number }> = [];
  public lineCalls: Array<{ width: number; color: number; alpha: number }> = [];
  public triangles: RecordedTri[] = [];
  public fillPathCount = 0;
  public strokePathCount = 0;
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
        ) => R18MockGraphics;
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

class R18MockText {
  public x: number;
  public y: number;
  public text: string;
  public fontSize: number;
  public lineSpacing = 0;
  public visible = true;
  public alpha = 1;
  public color: string;
  public style: { color: string };
  public width = 48;

  public constructor(x: number, y: number, text: string, style?: Record<string, unknown>) {
    this.x = x;
    this.y = y;
    this.text = text;
    const rawFs = typeof style?.fontSize === 'string' ? parseFloat(style.fontSize) : 14;
    this.fontSize = Number.isFinite(rawFs) ? rawFs : 14;
    this.color = typeof style?.color === 'string' ? style.color : '#ffffff';
    this.style = { color: this.color };
  }

  public measureWidthPx(): number {
    let px = 0;
    for (const ch of this.text) {
      px += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? this.fontSize : this.fontSize * 0.58;
    }
    return px;
  }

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
  public setAlpha(a: number): this {
    this.alpha = a;
    return this;
  }
  public setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  public setText(t: string): this {
    this.text = t;
    return this;
  }
  public setColor(c: string): this {
    this.color = c;
    this.style.color = c;
    return this;
  }
  public setFontSize(size: number | string): this {
    const parsed = typeof size === 'number' ? size : parseFloat(size);
    if (Number.isFinite(parsed)) {
      this.fontSize = parsed;
    }
    return this;
  }
  public setLineSpacing(spacing: number): this {
    this.lineSpacing = spacing;
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setResolution(): this {
    return this;
  }
  public setStyle(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setStroke(): this {
    return this;
  }
  public destroy(): void {}
}

interface R18SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  visualTimeMs: number;
  worldGfx: R18MockGraphics;
  fxGfx: R18MockGraphics;
  hudGfx: R18MockGraphics;
  overlayGfx: R18MockGraphics;
  hitstopController: HitstopController;
  bossPresentation: BossPresentationController;
  bossDeathFx: BossDeathFxController;
  lastBossDeathFeedback: ReturnType<BossDeathFxController['syncAccessibility']> | null;
  damageNumberPool: {
    getActiveView(): ReadonlyArray<{ damage: number; color: string; tier: string; x: number; y: number }>;
    spawn(params: {
      x: number;
      y: number;
      damage: number;
      isCrit?: boolean;
      armorMitigated?: boolean;
    }): { y: number };
  };
  damageNumberTopBound: number;
  particles: Array<{ active: boolean; kind: string; color: number; alpha?: number }>;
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
  overheatMisfireTwitchMs: number;
  overheatMisfireCooldownMs: number;
  heatStatusLabel: R18MockText;
  bossBarNameLabel: R18MockText;
  bossBarHpLabel: R18MockText;
  bossBarFormLabel: R18MockText;
  upgradeCardSlots: Array<{ summaryText: R18MockText }>;
  drawTurret(g: R18MockGraphics, fx: R18MockGraphics, angle: number, recoil: number): void;
  drawAsher(g: R18MockGraphics, asher: Asher, cx: number, cy: number, activeCount: number, lod: string): void;
  drawBossHudAndWarning(g: R18MockGraphics): void;
  drawBossDeathExplosions(fx: R18MockGraphics, flashVisible: boolean): void;
  renderWorld(alpha: number): void;
  renderHud(): void;
  renderOverlays(): void;
  handlePointerDown?: (pointer: {
    leftButtonDown(): boolean;
    rightButtonDown(): boolean;
    x: number;
    y: number;
  }) => void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  startNewRun(seed?: number): void;
}

function attachSceneMocks(scene: AshtideScene) {
  const gfxList: R18MockGraphics[] = [];
  let pointerDownCb:
    | ((pointer: {
        leftButtonDown(): boolean;
        rightButtonDown(): boolean;
        x: number;
        y: number;
      }) => void)
    | undefined;
  const sceneObj = scene as unknown as Record<string, unknown>;
  sceneObj.add = {
    graphics: () => {
      const g = new R18MockGraphics();
      gfxList.push(g);
      return g;
    },
    text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
      new R18MockText(x, y, text, style),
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
    on: (ev: string, fn: unknown) => {
      if (ev === 'pointerdown' && typeof fn === 'function') {
        pointerDownCb = fn as typeof pointerDownCb;
      }
    },
    off: () => {},
    keyboard: {
      addKey: () => ({ isDown: false, on: () => {}, off: () => {} }),
      on: () => {},
      off: () => {},
    },
  };
  scene.create();
  const access = scene as unknown as R18SceneAccess;
  access.handlePointerDown = pointerDownCb;
  return access;
}

function srgbLin(c: number): number {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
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

function makeAsher(id: number, x: number, y: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'ash-crawler',
    name: '灰行者',
    archetype: 'crawler',
    x,
    y,
    vx: 0,
    vy: 20,
    radius: 17,
    hp: 200,
    maxHp: 200,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 20,
    contactDamage: 10,
    reward: 6,
    isBoss: false,
    formIndex: 1,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeProjectile(
  id: number,
  x: number,
  y: number,
  overrides: Partial<Projectile> = {},
): Projectile {
  return {
    id,
    weaponId: DEFAULT_TURRET_SPEC.id,
    x,
    y,
    prevX: x,
    prevY: y + 12,
    vx: 0,
    vy: -960,
    radius: 4,
    damage: 24,
    baseDamage: 24,
    isCrit: false,
    inRedline: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 60,
    ...overrides,
  };
}

const ROAD_BOUNDS = { left: 50, right: 490, top: 66, bottom: 820 };

describe('R18 Strict 5-Category Quality Audit + Live Screenshot Regressions', () => {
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
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
    if (prevDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
  });
  it('R18-1 [Live Screenshot P1]: attributes Redline molten-gold damage numbers & hit rings per actual hitting projectile (never falsely dyes non-redline 24 hits)', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);
    s.sim = createSimState(1801, { turretSpec: DEFAULT_TURRET_SPEC });
    s.sim.phase = 'combat';
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat * 0.8;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.overheated = false;
    s.sim.turret.fireCooldown = 999; // prevent firing a new shot on this tick

    // Projectile 101 was fired BEFORE redline (inRedline: false, dmg 24) and is about to strike Asher 501 at y=200.
    // Projectile 102 was fired INSIDE redline (inRedline: true, dmg 35) and just left the muzzle at y=760.
    const oldNormalProj = makeProjectile(101, 220, 210, {
      damage: 24,
      baseDamage: 24,
      inRedline: false,
      vy: -960,
    });
    const freshRedlineProj = makeProjectile(102, 320, 760, {
      damage: 35,
      baseDamage: 24,
      inRedline: true,
      vy: -960,
    });
    s.sim.projectiles = [oldNormalProj, freshRedlineProj];
    s.sim.ashers = [makeAsher(501, 220, 200, { hp: 200, maxHp: 200 })];

    for (const r of s.impactRings) r.active = false;
    scene.update(100, 16.67);
    // Advance past 40ms handoff reveal delay so damage numbers are visible in getActiveView()
    scene.update(120, 20);
    scene.update(140, 20);
    scene.update(160, 20);

    // The 24-damage normal hit from projectile 101 must NOT be dyed molten-gold #ffd685 and must NOT spawn a 0xff6b2b redline ring
    const normalNums = s.damageNumberPool.getActiveView().filter((d) => d.tier === 'normal');
    expect(normalNums.length).toBeGreaterThanOrEqual(1);
    expect(normalNums[0]!.color).not.toBe('#ffd685');
    expect(s.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(false);

    // Conversely, once turret cools below redline (50%), projectile 102 (inRedline: true, dmg 35) striking Asher 502 MUST stay molten-gold #ffd685
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat * 0.5;
    s.sim.turret.inRedlineZone = false;
    freshRedlineProj.x = 320;
    freshRedlineProj.y = 210;
    freshRedlineProj.prevX = 320;
    freshRedlineProj.prevY = 226;
    s.sim.ashers = [makeAsher(502, 320, 200, { hp: 200, maxHp: 200 })];
    for (const r of s.impactRings) r.active = false;
    scene.update(180, 16.67);
    scene.update(200, 20);
    scene.update(220, 20);
    scene.update(240, 20);

    const redlineNums = s.damageNumberPool
      .getActiveView()
      .filter((d) => d.tier === 'normal' && d.color === '#ffd685');
    expect(redlineNums.length).toBeGreaterThanOrEqual(1);
    expect(s.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(true);

    // Also verify a stale still-flying piercing redline shot far up-road with hitIds:[501] does NOT hijack a new non-redline shot hitting Asher 501
    const stalePiercer = makeProjectile(103, 220, 80, {
      prevX: 220,
      prevY: 96,
      damage: 35,
      inRedline: true,
      pierceLeft: 2,
      hitIds: [501],
    });
    const newNormalProj = makeProjectile(104, 220, 210, {
      damage: 24,
      baseDamage: 24,
      inRedline: false,
      vy: -960,
    });
    s.sim.projectiles = [stalePiercer, newNormalProj];
    s.sim.ashers = [makeAsher(501, 220, 200, { hp: 200, maxHp: 200 })];
    for (const r of s.impactRings) r.active = false;
    scene.update(260, 16.67);
    expect(s.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(false);
  });

  it('R18-2 [P1-1 Cat 1 震屏过度]: terminal hitstop freeze frame suppresses turret jitter/misfire twitch & click-during-freeze misfire', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);
    s.sim = createSimState(1802, { turretSpec: DEFAULT_TURRET_SPEC });
    s.sim.phase = 'combat';
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat * 0.95; // Danger zone jitter active
    s.sim.turret.overheated = false;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1 };

    // Trigger 32ms crit hitstop: frame 1 consumes 16ms, frame 2 consumes exact remaining 16ms (terminal frozen frame!)
    s.visualTimeMs = 17; // non-zero jitter phase so sin(11Hz*t) != 0
    expect(s.hitstopController.trigger('crit')).toBe(true);
    scene.update(100, 16);
    s.worldGfx.clear();
    scene.update(116, 16); // hitstopStep.frozen === true, effDt === 0, freezeRemainingMs just reached 0

    // Measure turret armored cap centroid from worldGfx triangles (color 0x64748b near turret y>800) — must sit at EXACT turret.x/turret.y with 0 jitter!
    const baseTris = s.worldGfx.triangles.filter((t) => t.color === 0x64748b && t.y1 > 800);
    expect(baseTris.length).toBeGreaterThan(0);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const t of baseTris) {
      minX = Math.min(minX, t.x1, t.x2, t.x3);
      maxX = Math.max(maxX, t.x1, t.x2, t.x3);
      minY = Math.min(minY, t.y1, t.y2, t.y3);
      maxY = Math.max(maxY, t.y1, t.y2, t.y3);
    }
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    expect(Math.abs(cx - s.sim.turret.x)).toBeLessThan(0.05);
    expect(Math.abs(cy - s.sim.turret.y)).toBeLessThan(0.05);

    // Click during active hitstop freeze while overheated must NOT trigger misfire twitch
    s.sim.turret.overheated = true;
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat;
    s.overheatMisfireTwitchMs = 0;
    s.overheatMisfireCooldownMs = 0;
    expect(s.hitstopController.trigger('boss_kill')).toBe(true);
    expect(s.handlePointerDown).toBeDefined();
    s.handlePointerDown!({
      leftButtonDown: () => true,
      rightButtonDown: () => false,
      x: 270,
      y: 400,
    });
    expect(s.overheatMisfireTwitchMs).toBe(0);
  });

  it('R18-3 [P1-2 Cat 2 闪白刺眼]: Boss death nonFlashCue uses single-envelope decay (zero 7.3Hz re-spikes) & 0% <= 50% <= 100% across 0..560ms', () => {
    const fxOff = new BossDeathFxController();
    const offA11y: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    const halfA11y: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };
    const fullA11y: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

    fxOff.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 1803, offA11y);
    let prevCue = Number.POSITIVE_INFINITY;
    for (let t = 0; t <= 700; t += 15) {
      const fb = fxOff.update(t === 0 ? 0 : 15, offA11y);
      // Strictly non-increasing single envelope (zero re-spikes at 135/265/410ms!)
      expect(fb.nonFlashCueAlpha).toBeLessThanOrEqual(prevCue + 1e-6);
      prevCue = fb.nonFlashCueAlpha;
      if (t >= 560) {
        expect(fb.nonFlashCueAlpha).toBe(0);
      }
    }

    // Rendered core cue luminance in AshtideScene.drawBossDeathExplosions stays monotonic at 135, 265, 350, 410ms
    const sampleCoreLum = (a11y: AccessibilitySettings, targetMs: number): number => {
      const sc = new AshtideScene();
      const s = attachSceneMocks(sc);
      s.accessibility = a11y;
      s.bossDeathFx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 1803, a11y);
      let fb = s.bossDeathFx.syncAccessibility(a11y);
      for (let elapsed = 0; elapsed < targetMs; elapsed += 15) {
        fb = s.bossDeathFx.update(Math.min(15, targetMs - elapsed), a11y);
      }
      s.lastBossDeathFeedback = fb;
      s.fxGfx.clear();
      s.drawBossDeathExplosions(s.fxGfx, a11y.flashEnabled && a11y.flashIntensity > 0);
      if (a11y.flashEnabled && a11y.flashIntensity > 0) {
        const glowTri = s.fxGfx.triangles.find((tr) => tr.color === 0xfef08a);
        return glowTri ? hexRelLum(blendOverBg(glowTri.color, glowTri.alpha, 0x25282f)) : hexRelLum(0x25282f);
      }
      // Step 3 non-flash cue ring at radius ~= fb.nonFlashCueRadius * 0.85 has width 3.2 (color 0xd4a56a)
      // Check against fb.nonFlashCueAlpha directly mapped through scene formula
      if (fb.nonFlashCueAlpha <= 0.01) {
        return hexRelLum(0x25282f);
      }
      const a = Math.min(0.62, fb.nonFlashCueAlpha * (0.62 / 0.72));
      return hexRelLum(blendOverBg(fb.nonFlashCueColor, a, 0x25282f));
    };

    for (const ms of [0, 135, 265, 350, 370, 380, 410, 560]) {
      const l0 = sampleCoreLum(offA11y, ms);
      const l50 = sampleCoreLum(halfA11y, ms);
      const l100 = sampleCoreLum(fullA11y, ms);
      expect(l0).toBeLessThanOrEqual(l50 + 1e-4);
      expect(l50).toBeLessThanOrEqual(l100 + 1e-4);
    }
  });

  it('R18-4 [P1-3 Cat 2 闪白刺眼]: Boss warning banner rails/border have 0% <= 50% <= 100%, zero 0xfde047 Flash-OFF leak, and monotonic walk-in taper cutoff', () => {
    const sampleBanner = (a11y: AccessibilitySettings) => {
      const sc = new AshtideScene();
      const s = attachSceneMocks(sc);
      s.accessibility = a11y;
      const w = s.bossPresentation.getState().warning;
      w.warningActive = true;
      w.warningProgress = 0.5;
      w.warningIntensity = 0.8;
      w.bannerAlpha = 1;
      w.bannerSlideOffsetY = 0;
      w.edgePulseAlpha = a11y.flashEnabled ? 0.4 * a11y.flashIntensity : 0.55;
      w.edgeColor = a11y.flashEnabled ? 0xef4444 : 0xd97706;
      w.edgeIsSteady = !a11y.flashEnabled;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      const railRect = s.hudGfx.fillRects.find((r) => r.x === 56 && r.y === 216 && r.h === 4);
      const borderStroke =
        s.hudGfx.strokeRects.find((r) => r.x === 57 && r.y === 217) ??
        s.hudGfx.fillRects.find((r) => r.x === 57 && r.y === 217 && r.h <= 2);
      return { railRect, borderStroke, strokeRects: s.hudGfx.strokeRects };
    };

    const b0 = sampleBanner({ ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
    const b50 = sampleBanner({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 });
    const b100 = sampleBanner({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 });

    expect(b0.railRect).toBeDefined();
    expect(b50.railRect).toBeDefined();
    expect(b100.railRect).toBeDefined();
    expect(b0.borderStroke).toBeDefined();
    expect(b50.borderStroke).toBeDefined();
    expect(b100.borderStroke).toBeDefined();

    // Zero neon yellow 0xfde047 leak in Flash-OFF
    expect(b0.borderStroke!.color).not.toBe(0xfde047);

    // Rail luminance monotonic 0% <= 50% <= 100% & WCAG >= 3.0:1 over #11070a plate
    const plate = 0x11070a;
    const rLum0 = hexRelLum(blendOverBg(b0.railRect!.color, b0.railRect!.alpha, plate));
    const rLum50 = hexRelLum(blendOverBg(b50.railRect!.color, b50.railRect!.alpha, plate));
    const rLum100 = hexRelLum(blendOverBg(b100.railRect!.color, b100.railRect!.alpha, plate));
    expect(contrastRatioHex(b0.railRect!.color, b0.railRect!.alpha, plate)).toBeGreaterThanOrEqual(3.0);
    expect(rLum0).toBeLessThanOrEqual(rLum50 + 1e-6);
    expect(rLum50).toBeLessThanOrEqual(rLum100 + 1e-6);

    // Border stroke luminance monotonic 0% <= 50% <= 100%
    const sLum0 = hexRelLum(blendOverBg(b0.borderStroke!.color, b0.borderStroke!.alpha, plate));
    const sLum50 = hexRelLum(blendOverBg(b50.borderStroke!.color, b50.borderStroke!.alpha, plate));
    const sLum100 = hexRelLum(blendOverBg(b100.borderStroke!.color, b100.borderStroke!.alpha, plate));
    expect(sLum0).toBeLessThanOrEqual(sLum50 + 1e-6);
    expect(sLum50).toBeLessThanOrEqual(sLum100 + 1e-6);

    // Walk-in taper cutoff at warningIntensity = 0.08: 50% must NOT be culled while 0% still draws
    const sampleWalkInEdge = (a11y: AccessibilitySettings) => {
      const sc = new AshtideScene();
      const s = attachSceneMocks(sc);
      s.accessibility = a11y;
      const w = s.bossPresentation.getState().warning;
      w.warningActive = true;
      w.warningProgress = 1;
      w.warningIntensity = 0.08;
      w.bannerAlpha = 0;
      w.edgePulseAlpha = a11y.flashEnabled ? 0.18 * a11y.flashIntensity * 0.08 : 0.55 * 0.08;
      w.edgeColor = a11y.flashEnabled ? 0xef4444 : 0xd97706;
      w.edgeIsSteady = !a11y.flashEnabled;
      s.hudGfx.clear();
      s.drawBossHudAndWarning(s.hudGfx);
      const edge =
        s.hudGfx.strokeRects.find((r) => r.w > 500 && r.h > 700) ??
        s.hudGfx.fillRects.find((r) => r.x === 2 && r.y === 68 && r.w > 500 && r.h <= 5);
      return edge ? hexRelLum(blendOverBg(edge.color, edge.alpha, 0x181a1f)) : hexRelLum(0x181a1f);
    };
    const w0 = sampleWalkInEdge({ ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
    const w50 = sampleWalkInEdge({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 });
    const w100 = sampleWalkInEdge({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 });
    expect(w0).toBeLessThanOrEqual(w50 + 1e-6);
    expect(w50).toBeLessThanOrEqual(w100 + 1e-6);
  });

  it('R18-5 [P1-5 Cat 3 数字重叠看不清]: damageNumberPool clears opaque Boss warning banner plate (y=216..284) during 2.0s pre-arrival combat', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);
    const w = s.bossPresentation.getState().warning;
    w.warningActive = true;
    w.bannerAlpha = 0.95;
    w.bannerSlideOffsetY = 0;
    s.hudGfx.clear();
    s.drawBossHudAndWarning(s.hudGfx);

    // Opaque Boss warning plate covers y = 216..284 at depth 40; damage number top bound must clear y >= 290
    expect(s.damageNumberTopBound).toBeGreaterThanOrEqual(290);
    const spawned = s.damageNumberPool.spawn({ x: 270, y: 240, damage: 24 });
    expect(spawned.y).toBeGreaterThanOrEqual(290);

    // 1-arg syncDamageNumberTopBound (e.g. from banner expiry / showBanner) must preserve active Boss warning clearance
    (s as unknown as { syncDamageNumberTopBound(v: boolean): void }).syncDamageNumberTopBound(false);
    expect(s.damageNumberTopBound).toBeGreaterThanOrEqual(290);

    // Once warning banner clears, top bound restores cleanly below HUD
    w.warningActive = false;
    w.bannerAlpha = 0;
    s.drawBossHudAndWarning(s.hudGfx);
    expect(s.damageNumberTopBound).toBeLessThan(130);
  });

  it('R18-6 [P1-6 Cat 4 掉帧]: victory/defeat end overlay caches static draws (0 fillPath/strokePath on 2nd frame) & clears on restart', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);
    s.sim.phase = 'defeat';
    s.renderOverlays();
    const firstFrameRects = s.overlayGfx.fillRects.length;
    expect(firstFrameRects + s.overlayGfx.fillPathCount).toBeGreaterThanOrEqual(1);

    // 2nd unchanged frame on static defeat overlay must emit ZERO fillRect / fillPath / strokePath redraws
    s.overlayGfx.fillPathCount = 0;
    s.overlayGfx.strokePathCount = 0;
    s.renderOverlays();
    expect(s.overlayGfx.fillRects.length).toBe(firstFrameRects);
    expect(s.overlayGfx.fillPathCount).toBe(0);
    expect(s.overlayGfx.strokePathCount).toBe(0);

    // Starting a new run must clear stale overlay graphics and invalidate cache
    s.startNewRun(1806);
    expect(s.overlayGfx.fillRects.length).toBe(0);

    // Transitioning upgrade -> combat with identical tide/remainingAshers must NOT keep stale upgrade HUD text
    s.sim.phase = 'combat';
    s.renderHud();
    s.sim.phase = 'upgrade';
    s.renderHud();
    s.sim.phase = 'combat';
    s.renderHud();
    const tideText = (s as unknown as { tideLabel: R18MockText }).tideLabel.text;
    expect(tideText).toContain('第');
    expect(tideText).not.toContain('肃清');
  });

  it('R18-7 [P1-7 Cat 4 掉帧]: HitstopController.advanceInto reuses caller scratch with zero per-frame allocation', () => {
    const hs = new HitstopController();
    const scratch: { frozen: boolean; freezeRemainingMs: number; effectiveDtMs: number } = {
      frozen: false,
      freezeRemainingMs: 0,
      effectiveDtMs: 0,
    };
    const r1: HitstopStepResult = hs.advanceInto(16, scratch);
    expect(r1).toBe(scratch);
    expect(r1.frozen).toBe(false);
    expect(r1.effectiveDtMs).toBe(16);

    hs.trigger('crit');
    const r2 = hs.advanceInto(16, scratch);
    expect(r2).toBe(scratch);
    expect(r2.frozen).toBe(true);
    expect(r2.effectiveDtMs).toBe(0);
  });

  it('R18-8 [P1-8 Cat 5 颜色对比不足]: standard/elite LOD Armored visors and Crawler eyes meet WCAG 1.4.11 >= 3.0:1 against hull fill', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);

    // Armored standard LOD
    const armored = makeAsher(801, 270, 300, {
      kind: 'slag-brute',
      archetype: 'armored',
      radius: 22,
      armor: 10,
    });
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, armored, 270, 300, 10, 'standard');
    const armoredVisor = s.worldGfx.fillRects.find(
      (r) => r.y > 300 && r.h >= 3.5 && r.color !== 0x94a3b8 && r.color !== 0xfecaca,
    );
    expect(armoredVisor).toBeDefined();
    expect(contrastRatioHex(armoredVisor!.color, armoredVisor!.alpha, 0x475569)).toBeGreaterThanOrEqual(3.0);

    // Crawler standard LOD
    const crawler = makeAsher(802, 270, 300, {
      kind: 'ash-crawler',
      archetype: 'crawler',
      radius: 17,
    });
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, crawler, 270, 300, 10, 'standard');
    const crawlerEye = s.worldGfx.fillRects.find(
      (r) => r.y > 300 && r.color !== 0xffffff && r.color !== 0x94a3b8,
    );
    expect(crawlerEye).toBeDefined();
    expect(contrastRatioHex(crawlerEye!.color, crawlerEye!.alpha, 0x4e5460)).toBeGreaterThanOrEqual(3.0);
  });

  it('R18-9 [P2-1 Cat 1 震屏过度]: ScreenShakeController default config keeps stacked heavy trauma strictly <= 6.5px ceiling', () => {
    expect(DEFAULT_FEEL_CONFIG.screenShake.normalMaxOffsetPx).toBeLessThanOrEqual(5.5);
    expect(DEFAULT_FEEL_CONFIG.screenShake.heavyMaxOffsetPx).toBeLessThanOrEqual(6.5);

    const shake = new ScreenShakeController();
    shake.addTrauma(0.9, 0, 1, true);
    shake.addTrauma(0.9, 0, 1, true);
    let maxDist = 0;
    for (let i = 0; i < 40; i += 1) {
      shake.update(8);
      const sample = shake.sample(DEFAULT_ACCESSIBILITY);
      maxDist = Math.max(maxDist, Math.hypot(sample.offsetX, sample.offsetY));
    }
    expect(maxDist).toBeLessThanOrEqual(6.5 + 1e-6);
  });

  it('R18-10 [P2-2 + P2-3 Cat 2 闪白刺眼]: impactRings late-lifetime 0%<=50%<=100%, bossDeathFx smoke embers, and hitFlash suppressed strobe monotonicity', () => {
    // 1. impactRings late-lifetime monotonicity at t = 0.5, 0.75, 0.9 for 0xff6b2b & 0xef4444
    for (const ringColor of [0xff6b2b, 0xef4444]) {
      for (const t of [0.5, 0.75, 0.9]) {
        const lums: number[] = [];
        for (const [flashEnabled, flashIntensity] of [
          [false, 0],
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
          slot.endRadius = 32;
          slot.lifeMs = 200;
          slot.elapsedMs = 200 * t;
          slot.color = ringColor;
          slot.alpha = 0.72;
          s.fxGfx.clear();
          s.renderWorld(1);
          const tri = s.fxGfx.triangles.find(
            (tr) =>
              tr.color === ringColor ||
              tr.color === 0xfca5a5 ||
              tr.color === 0xfdba74 ||
              tr.color === 0xf87171 ||
              tr.color === 0xd4a56a,
          );
          expect(tri).toBeDefined();
          lums.push(hexRelLum(blendOverBg(tri!.color, tri!.alpha, 0x25282f)));
        }
        expect(lums[0]!).toBeLessThanOrEqual(lums[1]! + 1e-5);
        expect(lums[1]!).toBeLessThanOrEqual(lums[2]! + 1e-5);
      }
    }

    // 2. BossDeathFxController standalone smoke embers monotonic 0% <= 50% <= 100%
    const sampleSmokeEmberLum = (a11y: AccessibilitySettings) => {
      const fx = new BossDeathFxController();
      fx.triggerBossDeath(270, 380, 44, ROAD_BOUNDS, 1810, a11y);
      fx.update(16, a11y);
      const puff = fx.getActiveSmokeView()[0]!;
      return hexRelLum(blendOverBg(puff.emberColor, puff.emberAlpha, 0x25282f));
    };
    const e0 = sampleSmokeEmberLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
    const e50 = sampleSmokeEmberLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 });
    const e100 = sampleSmokeEmberLum({ ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 });
    expect(e0).toBeLessThanOrEqual(e50 + 1e-5);
    expect(e50).toBeLessThanOrEqual(e100 + 1e-5);

    // 3. HitFlashController suppressed-strobe nonFlashCueAlpha must NOT drop below Flash-OFF baseline
    const hf = new HitFlashController();
    hf.trigger('e1', 0.2, false);
    hf.update(16);
    hf.trigger('e1', 0.2, false); // rapid repeat -> suppressedStrobe = true
    const stOff = hf.getFlashState('e1', { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
    const st50 = hf.getFlashState('e1', { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 });
    expect(st50.nonFlashCueAlpha).toBeGreaterThanOrEqual(stOff.nonFlashCueAlpha - 1e-6);
  });

  it('R18-11 [P2-4 Cat 3 + P2-5 Cat 5]: long 4-card compact layout, 6-char turret lock text, Tier-4 Boss HP bar clearance, & warm spark WCAG >= 3.0:1', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);

    // 1. 4-card compact overlay renders real cards cleanly at crisp 13px <= 2 lines,
    //    and still steps down to <= 11px for extra-dense >= 135 CJK fallback text without clipping
    const longCard = UPGRADE_CARDS.find((c) => c.id === 'survival-reactive-counterbarrage')!;
    expect(longCard).toBeDefined();
    s.sim.phase = 'upgrade';
    s.sim.upgradeChoices = [
      { id: longCard.id, name: longCard.name, category: '生存', summary: longCard.ruleHook.ruleChangeSummary, kind: 'rule_card' },
      { id: 'c2', name: '测试卡二', category: '弹道附加', summary: '测试说明', kind: 'rule_card' },
      { id: 'c3', name: '测试卡三', category: '炮体改造', summary: '测试说明', kind: 'rule_card' },
      { id: 'c4', name: '测试卡四', category: '潮汐', summary: '测试说明', kind: 'rule_card' },
    ];
    s.renderOverlays();
    const slot0Summary = s.upgradeCardSlots[0]!.summaryText;
    expect(slot0Summary.fontSize).toBe(13);

    // Extra-dense unmapped >= 135 CJK fallback summary still steps down to <= 11px inside cardH = 144
    s.sim.upgradeChoices = [
      { id: 'synthetic-dense-r18', name: longCard.name, category: '生存', summary: longCard.ruleHook.ruleChangeSummary, kind: 'rule_card' },
      { id: 'c2', name: '测试卡二', category: '弹道附加', summary: '测试说明', kind: 'rule_card' },
      { id: 'c3', name: '测试卡三', category: '炮体改造', summary: '测试说明', kind: 'rule_card' },
      { id: 'c4', name: '测试卡四', category: '潮汐', summary: '测试说明', kind: 'rule_card' },
    ];
    s.renderOverlays();
    expect(slot0Summary.fontSize).toBeLessThanOrEqual(11);

    // 2. 6-char turret name in overheat lock mode stays strictly clear of throttle '-' button at x = 250
    s.sim.phase = 'combat';
    s.sim.turret.spec = { ...DEFAULT_TURRET_SPEC, name: '骤雨转管机炮' };
    s.sim.turret.overheated = true;
    s.sim.turret.overheatExtraLockTicks = 132; // 2.2s
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.renderHud();
    expect(s.heatStatusLabel.x + s.heatStatusLabel.measureWidthPx()).toBeLessThan(248);

    // 3. Tier-4 Boss display name + 5-digit HP + shield maintains >= 12px clearance on Boss bar header
    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.alpha = 1;
    bar.displayName = '终末执潮者 · 灰烬君王';
    bar.hpCurrent = 12000;
    bar.hpMax = 12000;
    bar.shieldCurrent = 3360;
    bar.shieldMax = 3360;
    s.drawBossHudAndWarning(s.hudGfx);
    const nameRight = s.bossBarNameLabel.x + s.bossBarNameLabel.measureWidthPx();
    const hpLeft = s.bossBarHpLabel.x - s.bossBarHpLabel.measureWidthPx() * 0.5;
    expect(hpLeft - nameRight).toBeGreaterThanOrEqual(12);

    // 4. Redline hit sparks & overheat blast sparks meet WCAG 1.4.11 >= 3.0:1 at 0% & 50% over #25282f asphalt
    s.sim.turret.overheated = false;
    s.sim.turret.inRedlineZone = true;
    for (const p of s.particles) p.active = false;
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 50,
        targetId: 901,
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
      {
        type: 'overheat_blast',
        tick: 50,
        x: 270,
        y: 800,
        radius: 160,
        hitCount: 3,
      },
    ]);
    const activeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
    expect(activeSparks.length).toBeGreaterThan(0);
    for (const sp of activeSparks) {
      expect(contrastRatioHex(sp.color, 0.65, 0x25282f)).toBeGreaterThanOrEqual(3.0);
    }
  });
});
