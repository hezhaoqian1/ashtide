import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID, UPGRADE_CARDS } from '../src/data/index';
import type { TurretDef } from '../src/data/types';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/index';
import { createSimState, DEFAULT_TURRET_SPEC, stepSim } from '../src/sim/index';
import type { Asher, Projectile, SimEvent, SimState, TurretSpec } from '../src/sim/types';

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
  order: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  color: number;
  alpha: number;
}

class R15MockGraphics {
  public fillCalls: Array<{ order: number; color: number; alpha: number }> = [];
  public fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
  public strokeRects: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    width: number;
    color: number;
    alpha: number;
  }> = [];
  public lineCalls: Array<{ width: number; color: number; alpha: number }> = [];
  public triangles: RecordedTriangle[] = [];
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;
  private drawSeq = 0;

  constructor() {
    (
      this as unknown as {
        fillTriangle: (
          x1: number,
          y1: number,
          x2: number,
          y2: number,
          x3: number,
          y3: number,
        ) => R15MockGraphics;
      }
    ).fillTriangle = (x1, y1, x2, y2, x3, y3) => {
      this.drawSeq += 1;
      this.triangles.push({
        order: this.drawSeq,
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
    this.drawSeq = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.lastFillColor = color;
    this.lastFillAlpha = alpha;
    this.drawSeq += 1;
    this.fillCalls.push({ order: this.drawSeq, color, alpha });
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
    return this;
  }
  public strokePath(): this {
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

class R15MockText {
  public x: number;
  public y: number;
  public text: string;
  public fontSize: number;
  public lineSpacing: number;
  public visible = true;
  public alpha = 1;
  public color = '#ffffff';
  public style: { color: string };
  public width = 48;
  public wrapCallback?: (text: string, textObj: R15MockText) => string;
  public context: { measureText: (s: string) => { width: number } };

  public constructor(x: number, y: number, text: string, style?: Record<string, unknown>) {
    this.x = x;
    this.y = y;
    this.text = text;
    this.color = typeof style?.color === 'string' ? style.color : '#ffffff';
    this.style = { color: this.color };
    const rawFs = typeof style?.fontSize === 'string' ? parseFloat(style.fontSize) : 14;
    this.fontSize = Number.isFinite(rawFs) ? rawFs : 14;
    this.lineSpacing = typeof style?.lineSpacing === 'number' ? style.lineSpacing : 0;
    const ww = style?.wordWrap as { callback?: (t: string, o: R15MockText) => string } | undefined;
    this.wrapCallback = ww?.callback;
    // Realistic CJK / ASCII canvas metric stub scaled by current fontSize
    this.context = {
      measureText: (s: string) => {
        let px = 0;
        for (const ch of s) {
          px += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? this.fontSize : this.fontSize * 0.56;
        }
        return { width: px };
      },
    };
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
    this.fontSize = typeof size === 'string' ? parseFloat(size) : size;
    return this;
  }
  public setLineSpacing(sp: number): this {
    this.lineSpacing = sp;
    return this;
  }
  public setStroke(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public destroy(): void {}
}

function attachSceneMocks(scene: AshtideScene) {
  const makeKey = () => ({ isDown: false, on: vi.fn(), off: vi.fn() });
  const stub = scene as unknown as Record<string, unknown>;
  stub.add = {
    graphics: () => new R15MockGraphics(),
    text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
      new R15MockText(x, y, text, style),
    image: () => ({
      setOrigin: vi.fn().mockReturnThis(),
      setDepth: vi.fn().mockReturnThis(),
      setDisplaySize: vi.fn().mockReturnThis(),
      setVisible: vi.fn().mockReturnThis(),
      destroy: vi.fn(),
    }),
  };
  stub.make = { graphics: () => new R15MockGraphics() };
  stub.textures = { exists: () => false, remove: vi.fn() };
  stub.cameras = {
    main: {
      setBackgroundColor: vi.fn(),
      setScroll: vi.fn(),
      scrollX: 0,
      scrollY: 0,
      width: 540,
      height: 960,
    },
  };
  stub.scale = {
    width: 540,
    height: 960,
    on: vi.fn(),
    off: vi.fn(),
  };
  stub.input = {
    on: vi.fn(),
    off: vi.fn(),
    mouse: { disableContextMenu: vi.fn() },
    keyboard: {
      addKey: () => makeKey(),
      on: vi.fn(),
      off: vi.fn(),
    },
  };
  stub.events = { on: vi.fn(), once: vi.fn(), off: vi.fn() };
  scene.create();
  const gfxs = scene as unknown as {
    worldGfx: R15MockGraphics;
    fxGfx: R15MockGraphics;
    hudGfx: R15MockGraphics;
    overlayGfx: R15MockGraphics;
  };
  return {
    worldGfx: gfxs.worldGfx,
    fxGfx: gfxs.fxGfx,
    hudGfx: gfxs.hudGfx,
    overlayGfx: gfxs.overlayGfx,
  };
}

function toTurretSpec(def: TurretDef): TurretSpec {
  const s = def.stats;
  return {
    ...DEFAULT_TURRET_SPEC,
    id: def.id,
    name: def.name,
    fireRate: s.fireRate,
    damage: s.damage,
    critChance: s.critChance,
    critMultiplier: s.critMultiplier,
    projectileSpeed: s.projectileSpeed,
    projectileRadius: 5,
    spreadRad: (s.spreadDeg * Math.PI) / 180,
    projectileCount: s.projectileCount,
    pierce: s.pierce,
    maxHeat: 100,
    heatPerShot: s.heatPerShot,
    coolRate: s.coolPerSec,
    overheatCoolRate: s.overheatLockSec > 0 ? 75 / s.overheatLockSec : 46,
    overheatUnlockRatio: 0.25,
  };
}

interface R15SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  redlineEnterFlashMs: number;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  heatTrendLabel: R15MockText;
  smoothedHeatDeltaPerSec: number;
  redlineProjectileIds: Set<number>;
  hadRedlineProjectileInFlight: boolean;
  upgradeCardSlots: Array<{
    badgeText: R15MockText;
    categoryText: R15MockText;
    titleText: R15MockText;
    summaryText: R15MockText;
  }>;
  particles: Array<{
    active: boolean;
    kind: 'spark' | 'shard' | 'steam';
    x: number;
    y: number;
    vx: number;
    vy: number;
    size: number;
    color: number;
    alpha: number;
    elapsedMs: number;
    lifeMs: number;
  }>;
  impactRings: Array<{ active: boolean; color: number }>;
  soundEngine: {
    playRedlineEnter(): boolean;
    playHeatVent(isKillVent?: boolean): boolean;
  };
  updateVisualEffects(rawDtMs: number, worldDtMs: number, activeHitstopMs: number): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  syncRedlineProjectiles(redlineBoostNow: boolean): void;
  recordSimHeatStep(
    heatBefore: number,
    wasOverheated: boolean,
    phaseBefore: SimState['phase'],
    hadKillEvent: boolean,
    isHoldingFire?: boolean,
    killVentRefunded?: boolean,
  ): void;
  renderWorld(renderAlpha: number): void;
  renderHud(): void;
  renderOverlays(): void;
  drawTurret(g: R15MockGraphics, fx: R15MockGraphics, aimAngle: number, recoil: number): void;
  getUpgradeCardLayout(choiceCount: number): {
    compact: boolean;
    cardH: number;
    startY: number;
    gap: number;
    summaryOffsetY: number;
    summaryFontSize: number;
    summaryLineSpacing: number;
  };
}

function makeAsher(id: number, x: number, y: number): Asher {
  return {
    id,
    kind: 'crawler',
    archetype: 'crawler',
    name: '爬行灰者',
    x,
    y,
    vx: 0,
    vy: 20,
    radius: 15,
    hp: 900,
    maxHp: 900,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 20,
    contactDamage: 8,
    reward: 5,
    isBoss: false,
    entranceComplete: true,
    formIndex: 0,
    hitFlashMs: 0,
  };
}

function makeProjectile(
  id: number,
  x: number,
  y: number,
  isCrit = false,
  opts?: { inRedline?: boolean; bouncedCount?: number },
): Projectile {
  return {
    id,
    weaponId: 'autocannon',
    x,
    y,
    prevX: x,
    prevY: y + 10,
    vx: 0,
    vy: -900,
    radius: 5,
    damage: 28,
    baseDamage: 24,
    isCrit,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: opts?.bouncedCount ?? 0,
    lifeTicks: 120,
    hitIds: [],
    inRedline: opts?.inRedline,
  };
}

describe('R15 Retroactive 5-Category Quality Audit Regressions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      location: { search: '' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      localStorage: {
        getItem: vi.fn(() => null),
        setItem: vi.fn(),
      },
      innerWidth: 540,
      innerHeight: 960,
      devicePixelRatio: 1,
    });
    vi.stubGlobal('document', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      visibilityState: 'visible',
      hidden: false,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('R15-1 [P1 闪白]: Net-Heat climb on autocannon & ashrain never strobes redlineEnterFlashMs at 70%/90% boundaries (<= 1 flash per climb, < 3 Hz)', () => {
    const specs: readonly TurretSpec[] = [DEFAULT_TURRET_SPEC, toTurretSpec(TURRET_BY_ID.ashrain)];
    for (const spec of specs) {
      const scene = new AshtideScene();
      attachSceneMocks(scene);
      const s = scene as unknown as R15SceneAccess;
      s.sim = createSimState(1501, { turretSpec: spec });
      s.sim.phase = 'combat';
      s.sim.ashers = [makeAsher(501, 270, 260)];
      s.sim.turret.throttleTier = 2; // 急射 climbs through 70% -> 90% -> overheat
      s.sim.turret.heat = spec.maxHeat * 0.62;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.overheated = false;

      const enterSpy = vi.spyOn(s.soundEngine, 'playRedlineEnter');
      const flashStartTicks: number[] = [];

      // Climb from 62% through 70% and 90% all the way to overheat
      for (let t = 0; t < 240; t += 1) {
        s.sim.ashers[0]!.hp = 900;
        s.sim.ashers[0]!.y = 260;
        stepSim(s.sim, { aimX: 270, aimY: 260, holdFire: true, throttleTier: 2 });
        s.updateVisualEffects(16.67, 16.67, 0);
        if (s.redlineEnterFlashMs === 0) {
          flashStartTicks.push(t);
        }
        if (s.sim.turret.overheated) {
          break;
        }
      }

      // Must ignite ONCE on upward 70% crossing, NEVER strobe across 70% or 90% boundaries
      expect(flashStartTicks.length).toBe(1);
      expect(enterSpy).toHaveBeenCalledTimes(1);

      // Dropping down from >90% danger back into 89% redline must NOT re-trigger upward ignition flash
      s.sim.turret.overheated = false;
      s.sim.turret.heat = spec.maxHeat * 0.93;
      s.sim.turret.inRedlineZone = false;
      s.updateVisualEffects(900, 900, 0); // advance past any cooldown
      s.sim.turret.heat = spec.maxHeat * 0.88;
      s.sim.turret.inRedlineZone = true;
      s.updateVisualEffects(16.67, 16.67, 0);
      expect(s.redlineEnterFlashMs).toBeGreaterThan(0);
      expect(enterSpy).toHaveBeenCalledTimes(1);

      // Even rapid manual oscillation around 70% must be cooldown-clamped (< 3 Hz WCAG: <= 2 per 1000ms)
      let oscillationsTriggered = 0;
      for (let step = 0; step < 10; step += 1) {
        s.sim.turret.heat = spec.maxHeat * 0.66;
        s.sim.turret.inRedlineZone = false;
        s.updateVisualEffects(50, 50, 0);
        s.sim.turret.heat = spec.maxHeat * 0.74;
        s.sim.turret.inRedlineZone = true;
        s.updateVisualEffects(50, 50, 0);
        if (s.redlineEnterFlashMs === 0) {
          oscillationsTriggered += 1;
        }
      }
      expect(oscillationsTriggered).toBeLessThanOrEqual(2);
    }
  });

  it('R15-2 [P2 闪白]: Flash-OFF [B] tones down redline crit projectile core (no 0xfffbeb) and mid-flight 0xfff3b0/0xffe9b0 sparks', () => {
    const scene = new AshtideScene();
    const { fxGfx } = attachSceneMocks(scene);
    const s = scene as unknown as R15SceneAccess;
    s.sim.phase = 'combat';
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };

    // Redline crit projectile in Flash-OFF must NOT emit near-white 0xfffbeb core
    s.sim.projectiles = [makeProjectile(77, 270, 500, true, { inRedline: true })];

    // Already-spawned mid-flight warm-white sparks (e.g., player toggled [B] mid-flight)
    const p0 = s.particles[0]!;
    const p1 = s.particles[1]!;
    p0.active = true;
    p0.kind = 'spark';
    p0.x = 260;
    p0.y = 420;
    p0.vx = 120;
    p0.vy = -80;
    p0.size = 4.5;
    p0.color = 0xfff3b0;
    p0.alpha = 1;
    p0.elapsedMs = 40;
    p0.lifeMs = 200;

    p1.active = true;
    p1.kind = 'spark';
    p1.x = 280;
    p1.y = 420;
    p1.vx = -120;
    p1.vy = -80;
    p1.size = 4.5;
    p1.color = 0xffe9b0;
    p1.alpha = 1;
    p1.elapsedMs = 40;
    p1.lifeMs = 200;

    fxGfx.clear();
    s.renderWorld(1);

    expect(fxGfx.triangles.some((t) => t.color === 0xfffbeb)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0xfff3b0 || t.color === 0xffe9b0)).toBe(false);
    expect(fxGfx.triangles.some((t) => t.color === 0xd99226)).toBe(true);
  });

  it('R15-3 [P1 文字裁切]: all 20 upgrade cards (incl. 106-char 碎壳殉爆) fit cleanly inside 3-card & 4-card compact bounds with >= 6px bottom padding', () => {
    const scene = new AshtideScene();
    attachSceneMocks(scene);
    const s = scene as unknown as R15SceneAccess;
    s.sim.phase = 'upgrade';

    const shrapnel = UPGRADE_CARDS.find((c) => c.id === 'ballistics-shrapnel-deathburst')!;
    expect(shrapnel).toBeDefined();

    for (const modeCount of [3, 4] as const) {
      const layout = s.getUpgradeCardLayout(modeCount);
      // Last card must remain well above BOTTOM_BAR_TOP_Y = 906
      const lastCardBottom =
        layout.startY + (modeCount - 1) * (layout.cardH + layout.gap) + layout.cardH;
      expect(lastCardBottom).toBeLessThanOrEqual(860);

      for (const card of UPGRADE_CARDS) {
        s.sim.upgradeChoices = Array.from({ length: modeCount }, () => ({
          id: card.id,
          name: card.name,
          category: '弹道附加',
          summary: card.ruleHook.ruleChangeSummary,
        }));
        s.renderOverlays();

        const summaryText = s.upgradeCardSlots[0]!.summaryText;
        const displayedSummary = summaryText.text || card.ruleHook.ruleChangeSummary;
        const wrapped = summaryText.wrapCallback
          ? summaryText.wrapCallback(displayedSummary, summaryText)
          : displayedSummary;
        const lineCount = wrapped.split('\n').length;
        // Conservative real Canvas CJK line height (1.25 * fontSize) + Phaser lineSpacing
        const renderedHeight =
          lineCount * (summaryText.fontSize * 1.25) + Math.max(0, lineCount - 1) * summaryText.lineSpacing;
        const availableHeight = layout.cardH - layout.summaryOffsetY;
        expect(lineCount, `mode=${modeCount} card=${card.id} stays <= 2 lines`).toBeLessThanOrEqual(2);
        expect(
          availableHeight - renderedHeight,
          `mode=${modeCount} card=${card.id} lines=${lineCount} fs=${summaryText.fontSize} ls=${summaryText.lineSpacing} h=${renderedHeight.toFixed(1)} avail=${availableHeight}`,
        ).toBeGreaterThanOrEqual(6);
      }
    }
  });

  it('R15-4 [P1 颜色对比 + WebGL深度]: barrelHotAura draws on worldGfx BEFORE jacket with radial start >= 14, and barrelGlow starts >= 15 over pure 0x11151d slot', () => {
    const scene = new AshtideScene();
    const { worldGfx, fxGfx } = attachSceneMocks(scene);
    const s = scene as unknown as R15SceneAccess;
    s.sim.phase = 'combat';
    s.sim.turret.heat = 82;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.overheated = false;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    worldGfx.clear();
    fxGfx.clear();
    // Aim straight UP (-PI/2) so radial distance from turret center (tx, ty) is (ty - y)
    const tx = s.sim.turret.x;
    const ty = s.sim.turret.y;
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);

    // 1. barrelHotAura (0xff4d1f / 0xd95326) must NOT be drawn on fxGfx (depth 20) on top of turret cap & vent slot
    expect(fxGfx.fillCalls.some((f) => f.color === 0xff4d1f || f.color === 0xd95326)).toBe(false);

    // 2. barrelHotAura MUST be drawn on worldGfx BEFORE the cooling jacket & recessed 0x11151d vent slot
    const auraTris = worldGfx.triangles.filter((t) => t.color === 0xff4d1f || t.color === 0xd95326);
    const slotTris = worldGfx.triangles.filter((t) => t.color === 0x11151d);
    expect(auraTris.length).toBeGreaterThanOrEqual(2);
    expect(slotTris.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...auraTris.map((t) => t.order))).toBeLessThan(
      Math.min(...slotTris.map((t) => t.order)),
    );

    // 3. Radial start of barrelHotAura (>= 14) and barrelGlow (>= 15) must stay outside the r=15 armored cap
    const maxAuraY = Math.max(...auraTris.flatMap((t) => [t.y1, t.y2, t.y3]));
    expect(ty - maxAuraY).toBeGreaterThanOrEqual(13.5);

    const glowTris = fxGfx.triangles.filter(
      (t) => t.color === 0xff7c48 || t.color === 0xf77f4e || t.color === 0xf97316,
    );
    expect(glowTris.length).toBeGreaterThanOrEqual(2);
    const maxGlowY = Math.max(...glowTris.flatMap((t) => [t.y1, t.y2, t.y3]));
    expect(ty - maxGlowY).toBeGreaterThanOrEqual(14.5);
    // And turret cap center (tx, ty) has zero fxGfx aura triangles covering it
    expect(
      fxGfx.triangles.some(
        (t) =>
          (t.color === 0xff4d1f || t.color === 0xd95326) &&
          Math.min(t.x1, t.x2, t.x3) <= tx &&
          Math.max(t.x1, t.x2, t.x3) >= tx,
      ),
    ).toBe(false);
  });

  it('R15-5 [P2 颜色对比]: Flash-OFF [B] defense-line breach strip & HUD breach rim meet WCAG >= 3.0:1 even on ranged-spitter (0.42) & repeat (0.28) breaches with monotonic luminance', () => {
    for (const peakScale of [0.28, 0.32, 0.42, 1.0] as const) {
      const worldStripLums: number[] = [];
      const hudInnerRimLums: number[] = [];

      for (const [flashEnabled, flashIntensity] of [
        [false, 0],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        const scene = new AshtideScene();
        const { fxGfx, hudGfx } = attachSceneMocks(scene);
        const s = scene as unknown as R15SceneAccess;
        s.sim.phase = 'combat';
        s.breachFlashTotalMs = 190;
        s.breachFlashMs = 190;
        s.breachFlashPeakScale = peakScale;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };

        fxGfx.clear();
        hudGfx.clear();
        s.renderWorld(1);
        s.renderHud();

        // World defense-line strip (0xf46060 in Flash-OFF, 0xfb923c in Flash-ON) vs asphalt #25282f
        const stripRect = fxGfx.fillRects.find((c) => c.color === 0xf46060 || c.color === 0xfb923c);
        expect(stripRect).toBeDefined();
        expect(contrastRatioHex(stripRect!.color, stripRect!.alpha, 0x25282f)).toBeGreaterThanOrEqual(3.0);
        worldStripLums.push(hexRelLum(blendOverBg(stripRect!.color, stripRect!.alpha, 0x25282f)));

        // HUD viewport breach cue: Flash-OFF keeps 0xf87171 <= 0.45 (existing contract) AND provides a >= 3.0:1 high-contrast inner rim
        const redFrame = hudGfx.fillRects.find((c) => c.color === 0xf87171);
        expect(redFrame).toBeDefined();
        if (!flashEnabled && peakScale <= 0.42) {
          expect(redFrame!.alpha).toBeLessThanOrEqual(0.45);
        }
        const crispRim = hudGfx.fillRects.find((c) => c.color === 0xfca5a5);
        expect(crispRim).toBeDefined();
        expect(contrastRatioHex(crispRim!.color, crispRim!.alpha, 0x181a1f)).toBeGreaterThanOrEqual(3.0);
        hudInnerRimLums.push(hexRelLum(blendOverBg(crispRim!.color, crispRim!.alpha, 0x181a1f)));
      }

      expect(worldStripLums[0]!).toBeLessThanOrEqual(worldStripLums[1]! + 1e-6);
      expect(worldStripLums[1]!).toBeLessThanOrEqual(worldStripLums[2]! + 1e-6);
      expect(hudInnerRimLums[0]!).toBeLessThanOrEqual(hudInnerRimLums[1]! + 1e-6);
      expect(hudInnerRimLums[1]!).toBeLessThanOrEqual(hudInnerRimLums[2]! + 1e-6);
    }
  });

  it('R15-6 [P1 同步逻辑]: pre-shot Projectile.inRedline & FireEvent.inRedline match redline hit sparks & bounced projectiles without post-shot mis-tagging', () => {
    const scene = new AshtideScene();
    const { fxGfx } = attachSceneMocks(scene);
    const s = scene as unknown as R15SceneAccess;
    s.sim.phase = 'combat';

    // Case A: Shot fired BEFORE redline (ev.inRedline = false) that pushed turret heat into redline (71%)
    // and hit on the same tick must NOT trigger redline molten impact ring
    s.sim.turret.heat = 71;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.overheated = false;
    s.redlineProjectileIds.clear();
    s.hadRedlineProjectileInFlight = false;
    for (const r of s.impactRings) r.active = false;
    s.consumeSimEvents([
      {
        type: 'fire',
        tick: 10,
        weaponId: 'autocannon',
        muzzleX: 270,
        muzzleY: 820,
        angle: -Math.PI / 2,
        heatRatio: 0.71,
        inRedline: false,
      },
      {
        type: 'hit',
        tick: 10,
        targetId: 901,
        x: 270,
        y: 380,
        damage: 28,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 28,
        armorMitigated: 0,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 40,
      },
    ]);
    expect(s.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(false);

    // Case B: Authoritative pre-shot projectile (p.inRedline = true) fired at 89% pushing heat to 92% (danger)
    // still marks hadRedlineProjectileInFlight across stepSim and triggers redline hit sparks/ring even when redlineProjectileIds is empty
    const sceneB = new AshtideScene();
    attachSceneMocks(sceneB);
    const sB = sceneB as unknown as R15SceneAccess;
    const spec = DEFAULT_TURRET_SPEC;
    sB.sim = createSimState(1506, { turretSpec: spec });
    sB.sim.phase = 'combat';
    sB.sim.turret.heat = spec.maxHeat * 0.895;
    sB.sim.turret.inRedlineZone = true;
    sB.sim.turret.throttleTier = 2;
    sB.sim.turret.fireCooldown = 0;
    sB.redlineProjectileIds.clear();
    sB.sim.projectiles = [makeProjectile(301, 270, 500, false, { inRedline: true })];
    sB.sim.ashers = [makeAsher(302, 270, 480)];
    // Force update tick so AshtideScene runs its stepSim loop with authoritative p.inRedline
    sceneB.update(100, 16.67);
    expect(sB.hadRedlineProjectileInFlight).toBe(true);
    expect(sB.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(true);

    // Case C: Bounced child projectile (bouncedCount > 0, inRedline undefined) must NOT inherit redline tag when turret enters redline later
    s.sim.turret.heat = 78;
    s.sim.turret.inRedlineZone = true;
    s.redlineProjectileIds.clear();
    const bouncedChild = makeProjectile(405, 270, 450, false, { bouncedCount: 1 });
    s.sim.projectiles = [bouncedChild];
    fxGfx.clear();
    s.renderWorld(1);
    expect(s.redlineProjectileIds.has(405)).toBe(false);
  });

  it('R15-7 [P1 同步逻辑]: recordSimHeatStep mirrors cardMods (濒死狂振 at 20% HP on Tier 0 省热 shows ▲ rising, never inverted ▼)', () => {
    const scene = new AshtideScene();
    attachSceneMocks(scene);
    const s = scene as unknown as R15SceneAccess;
    const spec = DEFAULT_TURRET_SPEC;
    s.sim = createSimState(1507, { turretSpec: spec });
    s.sim.phase = 'combat';
    s.sim.maxHp = 100;
    s.sim.hp = 20; // 80% missing HP -> 8 * 10%
    // 濒死狂振: +17% fireRate & +7% heatPerShot per 10% missing HP => actual Tier 0 net heat = +6.61/s!
    s.sim.cardMods.missingHpFireRatePer10Pct = 0.17;
    s.sim.cardMods.missingHpHeatPer10Pct = 0.07;
    s.sim.turret.throttleTier = 0; // 省热 (base -9.86/s without cardMods, +6.61/s WITH cardMods)
    s.sim.turret.heat = 40;
    s.sim.turret.overheated = false;
    s.sim.turret.fireCooldown = 0;
    s.sim.ashers = [makeAsher(701, 270, 260)];

    const ventSpy = vi.spyOn(s.soundEngine, 'playHeatVent');
    for (let t = 0; t < 40; t += 1) {
      s.sim.ashers[0]!.hp = 900;
      const before = s.sim.turret.heat;
      const evs = stepSim(s.sim, { aimX: 270, aimY: 260, holdFire: true, throttleTier: 0 });
      s.recordSimHeatStep(before, false, 'combat', evs.some((e) => e.type === 'kill'), true, false);
    }
    s.renderHud();

    // Actual turret heat climbed significantly; trend tracker must reflect positive net rate & '▲', NEVER '▼'
    expect(s.sim.turret.heat).toBeGreaterThan(42);
    expect(s.smoothedHeatDeltaPerSec).toBeGreaterThan(4);
    expect(s.heatTrendLabel.text).toBe('▲');
    expect(ventSpy.mock.calls.filter((c) => c[0] === false)).toHaveLength(0);
  });
});
